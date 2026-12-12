// 수집기: 서울시 Open API → 정리 → 서버에 보고 → 쌓인 알림을 웹 푸시로 발송
// GitHub Actions에서 10분마다 실행 (.github/workflows/collect.yml)
// 필요한 환경변수(GitHub 비밀값 3개): SEOUL_API_KEY, CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID
import webpush from 'web-push';
import { slim } from '../public/core.js';
import { derive, siteUrl } from './keys.mjs';

const E = process.env;
const BASE = (E.SEOUL_API_BASE || 'http://openapi.seoul.go.kr:8088').replace(/\/$/, '');
// 서비스명/소분류. 2026-12 확인: 테니스장은 체육시설(Sport) 338건, 캠핑장은 공간시설(Institution) 29건
const SOURCES = (E.SOURCES || 'ListPublicReservationSport/테니스장,ListPublicReservationInstitution/캠핑장').split(',').map(s => s.trim()).filter(Boolean);
const PAGE = 1000;
const need = (k) => { if (!E[k]) { console.error(`환경변수 ${k} 가 없어요`); process.exit(2); } return E[k]; };

async function getJSON(url, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const t = await r.text();
      // 오류는 json을 요청해도 XML로 올 때가 있다
      if (t.trimStart().startsWith('<')) { const c = /<CODE>([^<]+)/.exec(t)?.[1], m = /<MESSAGE>(?:<!\[CDATA\[)?([^<\]]+)/.exec(t)?.[1]; return { RESULT: { CODE: c || 'XML', MESSAGE: m || '' } }; }
      return JSON.parse(t);
    } catch (e) {
      if (i >= tries) throw e;
      await new Promise(r => setTimeout(r, 2000 * i));
    }
  }
}

export async function fetchAll(key, base = BASE, sources = SOURCES) {
  const out = new Map();
  for (const src of sources) {
    const [svc, sub = ''] = src.split('/');
    let total = Infinity;
    for (let start = 1; start <= total; start += PAGE) {
      const url = `${base}/${encodeURIComponent(key)}/json/${svc}/${start}/${start + PAGE - 1}/${encodeURIComponent(sub)}`;
      const j = await getJSON(url);
      const body = j[svc];
      const code = body?.RESULT?.CODE || j?.RESULT?.CODE;
      if (code === 'INFO-200') break;                       // 데이터 없음
      if (!body || code !== 'INFO-000') throw new Error(`${svc}: ${code} ${body?.RESULT?.MESSAGE || j?.RESULT?.MESSAGE || ''}`);
      total = +body.list_total_count || 0;
      for (const r of body.row || []) { const s = slim(r); if (s) out.set(s.id, s); }
    }
  }
  return [...out.values()];
}

async function call(site, token, path, opt = {}) {
  const r = await fetch(site + path, { ...opt, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok && r.status !== 409) throw new Error(`${path} ${r.status} ${JSON.stringify(j)}`);
  return j;
}

export async function drain(site, token, send = webpush.sendNotification, rounds = 5) {
  let sent = 0, gone = 0, failed = 0;
  for (let n = 0; n < rounds; n++) {
    const { items } = await call(site, token, '/api/outbox?limit=200');
    if (!items?.length) break;
    const ack = { done: [], failed: [], gone: [] };
    const now = Date.now();
    await Promise.all(items.map(async (it) => {
      const payload = JSON.stringify({ title: it.title, body: it.body, url: it.url, tag: it.tag });
      try {
        await send({ endpoint: it.endpoint, keys: { p256dh: it.p256dh, auth: it.auth } }, payload,
          { TTL: Math.max(60, Math.min(86400, Math.round((it.exp - now) / 1000))), urgency: 'high', topic: it.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || undefined });
        ack.done.push(it.oid); sent++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) { if (!ack.gone.includes(it.sub)) { ack.gone.push(it.sub); gone++; } }
        else { ack.failed.push(it.oid); failed++; console.warn('push 실패', e.statusCode || '', String(e.body || e.message).slice(0, 200)); }
      }
    }));
    await call(site, token, '/api/outbox/ack', { method: 'POST', body: JSON.stringify(ack) });
    if (ack.done.length === 0) break;
  }
  return { sent, gone, failed };
}

const KIND = { idea: '건의', bug: '오류', data: '정보 틀림', etc: '기타' };
const quiet = (t) => String(t).replace(/@/g, '@\u200b');   // 공개 이슈에서 누군가를 호출하지 않게

export function issueOf(it) {
  const label = KIND[it.kind] || '기타';
  const first = it.body.split('\n')[0].trim();
  const title = `[${label}] ${quiet(first.length > 60 ? first.slice(0, 60) + '…' : first)}`;
  const when = new Date(it.created + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  const body = [
    it.body.split('\n').map(l => '> ' + quiet(l)).join('\n'),
    '',
    it.ctx ? `- 보낸 화면: ${quiet(it.ctx)}` : null,
    `- 받은 시각: ${when} (한국 시간)`,
    `- 답장 요청: ${it.reply ? '있음 (연락처는 비공개로 보관 · 접수번호 ' + it.id + ')' : '없음'}`,
    '',
    '_사이트의 건의 창으로 들어온 글입니다. 반영하면 이 이슈를 닫아 주세요._'
  ].filter(x => x !== null).join('\n');
  return { title, body, labels: ['건의함', label] };
}

// 사이트로 들어온 건의를 GitHub 이슈로 옮긴다. 실패해도 수집에는 영향 없음
export async function syncFeedback(site, token, gh = E.GITHUB_TOKEN, repo = E.GITHUB_REPOSITORY) {
  if (!gh || !repo) return { skipped: true };
  const { items } = await call(site, token, '/api/feedback/pending');
  const issues = {};
  for (const it of items || []) {
    const issue = issueOf(it);
    const post = (b) => fetch(`https://api.github.com/repos/${repo}/issues`, {
      method: 'POST', body: JSON.stringify(b),
      headers: { authorization: `Bearer ${gh}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'court-alert' }
    });
    let r = await post(issue);
    if (r.status === 422 || r.status === 403) r = await post({ title: issue.title, body: issue.body });   // 라벨 권한이 없을 때
    if (!r.ok) { console.warn('이슈 등록 실패', r.status, (await r.text()).slice(0, 200)); break; }
    issues[it.id] = (await r.json()).number;
  }
  if (Object.keys(issues).length) await call(site, token, '/api/feedback/synced', { method: 'POST', body: JSON.stringify({ issues }) });
  return { synced: Object.keys(issues).length };
}

async function main() {
  const k = derive(need('CLOUDFLARE_API_TOKEN'));
  const site = await siteUrl(E.CLOUDFLARE_API_TOKEN, need('CLOUDFLARE_ACCOUNT_ID')), token = k.ingest;
  webpush.setVapidDetails(site, k.vapidPublic, k.vapidPrivate);
  const t0 = Date.now();
  let rows;
  try { rows = await fetchAll(need('SEOUL_API_KEY')); }
  catch (e) { console.error('서울시 API 실패:', e.message); }
  if (rows) {
    const by = rows.reduce((a, s) => (a[s.cat] = (a[s.cat] || 0) + 1, a), {});
    console.log(`받음: ${rows.length}건`, by, `${Date.now() - t0}ms`);
    const r = await call(site, token, '/api/ingest', { method: 'POST', body: JSON.stringify({ fetchedAt: t0, rows }) });
    console.log('반영:', r);
  } else {
    console.log('저장된 목록으로 오픈 직전 알림만 확인:', await call(site, token, '/api/ingest', { method: 'POST', body: JSON.stringify({ tick: true }) }));
  }
  // API가 실패해도 이미 쌓인 알림(오픈 직전 등)은 보낸다
  console.log('발송:', await drain(site, token));
  try { console.log('건의함:', await syncFeedback(site, token)); } catch (e) { console.warn('건의함 동기화 실패:', e.message); }
  if (!rows) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e); process.exit(1); });
