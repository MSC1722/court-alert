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
  if (!rows) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e); process.exit(1); });
