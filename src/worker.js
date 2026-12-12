// 공공 코트·캠핑장 알림 서버 (Cloudflare Workers + D1, 무료 요금제 기준)
// 무거운 일(서울시 API 받기, 푸시 암호화·발송)은 GitHub Actions(tools/collect.mjs)가 하고,
// 이 서버는 구독 저장, 변화 판정, 화면용 데이터, 캘린더만 맡는다.
import { normFilter, matches, diff, message, ics, decodeFilter, validSub } from '../public/core.js';
import { hit, stats, landing, sitemap, robots } from './pages.js';

const json = (d, s = 200, h = {}) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...h } });
const rid = (n) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map(b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join(''); };
const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');

async function getState(env, k) { const r = await env.DB.prepare('SELECT v FROM state WHERE k=?').bind(k).first(); return r ? JSON.parse(r.v) : null; }
const setState = (env, k, v) => env.DB.prepare('INSERT INTO state(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').bind(k, JSON.stringify(v));

function authed(req, env) {
  const t = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
  return env.INGEST_TOKEN && t.length >= 24 && t === env.INGEST_TOKEN;
}

async function ingest(env, body, now) {
  const prev = await getState(env, 'snap');
  // tick: 서울시 API가 실패했을 때 저장된 목록으로 '곧 접수 시작' 알림만 만든다
  const tick = !!body.tick;
  const rows = tick ? (prev || []) : Array.isArray(body.rows) ? body.rows.filter(r => r && typeof r.id === 'string' && typeof r.cat === 'string') : [];
  // 서울시 API가 일부만 돌려준 경우 기존 목록을 지우지 않는다 (잘못된 "새 일정" 알림 방지)
  if (prev && rows.length < prev.length * 0.6 && !body.force) return { ok: false, why: 'too_few', got: rows.length, had: prev.length };
  const evs = diff(prev, rows, now);
  const fresh = [];
  for (let i = 0; i < evs.length; i += 50) {
    const part = evs.slice(i, i + 50);
    const res = await env.DB.batch(part.map(e => env.DB.prepare('INSERT OR IGNORE INTO events(id,key,kind,at) VALUES(?,?,?,?)').bind(e.id, e.key, e.kind, now)));
    res.forEach((r, j) => { if (r.meta.changes) fresh.push(part[j]); });
  }
  let queued = 0;
  if (fresh.length) {
    const byId = new Map(rows.map(s => [s.id, s]));
    const { results: subs } = await env.DB.prepare('SELECT id, filter FROM subs').all();
    const stmts = [];
    for (const sub of subs) {
      const f = normFilter(JSON.parse(sub.filter));
      const hits = fresh.filter(e => matches(byId.get(e.id), f));
      // 한 번에 너무 많이 오면 묶어서 1개로
      if (hits.length > 3) {
        const kinds = { soon: '곧 접수 시작', new: '새 일정', reopen: '다시 접수중' };
        const sum = Object.entries(hits.reduce((a, e) => (a[e.kind] = (a[e.kind] || 0) + 1, a), {})).map(([k, n]) => `${kinds[k]} ${n}곳`).join(', ');
        stmts.push(env.DB.prepare('INSERT INTO outbox(sub,title,body,url,tag,exp,at) VALUES(?,?,?,?,?,?,?)').bind(sub.id, `조건에 맞는 곳 ${hits.length}곳`, sum + '\n눌러서 목록 보기', '/#list', 'sum', now + 3 * 3600e3, now));
      } else for (const e of hits) {
        const s = byId.get(e.id), m = message(e, s);
        stmts.push(env.DB.prepare('INSERT INTO outbox(sub,title,body,url,tag,exp,at) VALUES(?,?,?,?,?,?,?)').bind(sub.id, m.title, m.body, s.url, `${e.kind}:${s.id}`, e.kind === 'soon' ? s.rb : now + 3 * 3600e3, now));
      }
    }
    for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
    queued = stmts.length;
  }
  await env.DB.batch([
    ...(tick ? [] : [setState(env, 'snap', rows)]),
    ...(tick ? [] : [setState(env, 'meta', { fetchedAt: +body.fetchedAt || now, ingestedAt: now, count: rows.length, source: '서울 열린데이터광장 공공서비스예약 정보' })]),
    env.DB.prepare('DELETE FROM events WHERE at < ?').bind(now - 60 * 86400e3),
    env.DB.prepare('DELETE FROM outbox WHERE exp < ? OR tries >= 3').bind(now),
    env.DB.prepare('DELETE FROM hit_steps WHERE day < ?').bind(new Date(now - 400 * 86400e3).toISOString().slice(0, 10)),
    env.DB.prepare('DELETE FROM hit_pages WHERE day < ?').bind(new Date(now - 400 * 86400e3).toISOString().slice(0, 10))
  ]);
  return { ok: true, count: rows.length, events: evs.length, fresh: fresh.length, queued };
}

async function data(env) {
  const [snap, meta, hist] = await Promise.all([
    getState(env, 'snap'), getState(env, 'meta'),
    env.DB.prepare("SELECT id, COUNT(*) n FROM events WHERE kind='reopen' AND at > ? GROUP BY id").bind(Date.now() - 30 * 86400e3).all()
  ]);
  return { meta: meta || null, rows: snap || [], reopen30: Object.fromEntries(hist.results.map(r => [r.id, r.n])) };
}

async function api(req, env, url) {
  const p = url.pathname, m = req.method, now = Date.now();

  if (m === 'GET' && p === '/api/data') {
    const cache = caches.default, key = new Request(url.origin + '/api/data');
    const hit = await cache.match(key);
    if (hit) return hit;
    const res = json(await data(env), 200, { 'cache-control': 'public, max-age=60' });
    await cache.put(key, res.clone());
    return res;
  }
  if (m === 'POST' && p === '/api/hit') return hit(req, env, url);
  if (m === 'GET' && p === '/api/time') return json({ now: Date.now() });
  if (m === 'GET' && p === '/api/config') return json({ vapid: env.VAPID_PUBLIC_KEY || '' });

  if (m === 'POST' && p === '/api/subs') {
    const b = await req.json().catch(() => ({}));
    if (!validSub(b.sub)) return json({ error: '알림 주소가 올바르지 않아요.' }, 400);
    const f = normFilter(b.filter);
    const { n } = await env.DB.prepare('SELECT COUNT(*) n FROM subs').first();
    const ex = await env.DB.prepare('SELECT id FROM subs WHERE endpoint=?').bind(b.sub.endpoint).first();
    if (!ex && n >= (+env.MAX_SUBS || 5000)) return json({ error: '지금은 구독자가 가득 찼어요. 캘린더 구독을 이용해 주세요.' }, 503);
    const id = ex?.id || rid(16), token = rid(24);
    await env.DB.prepare(`INSERT INTO subs(id,token,endpoint,p256dh,auth,filter,created) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(endpoint) DO UPDATE SET token=excluded.token, p256dh=excluded.p256dh, auth=excluded.auth, filter=excluded.filter`)
      .bind(id, await sha(token), b.sub.endpoint, b.sub.keys.p256dh, b.sub.keys.auth, JSON.stringify(f), now).run();
    return json({ id, token, filter: f });
  }
  const sm = /^\/api\/subs\/([a-z0-9]{16})$/.exec(p);
  if (sm && (m === 'PUT' || m === 'DELETE' || m === 'GET')) {
    const row = await env.DB.prepare('SELECT token, filter FROM subs WHERE id=?').bind(sm[1]).first();
    if (!row || row.token !== await sha(req.headers.get('x-token') || '')) return json({ error: '구독을 찾을 수 없어요.' }, 404);
    if (m === 'GET') return json({ filter: JSON.parse(row.filter) });
    if (m === 'DELETE') { await env.DB.batch([env.DB.prepare('DELETE FROM subs WHERE id=?').bind(sm[1]), env.DB.prepare('DELETE FROM outbox WHERE sub=?').bind(sm[1])]); return json({ ok: true }); }
    const b = await req.json().catch(() => ({}));
    const f = normFilter(b.filter);
    await env.DB.prepare('UPDATE subs SET filter=? WHERE id=?').bind(JSON.stringify(f), sm[1]).run();
    return json({ filter: f });
  }

  // 건의사항: 저장만 하고, 수집기가 GitHub 이슈로 옮긴다. 연락처는 공개하지 않는다
  if (m === 'POST' && p === '/api/feedback') {
    const b = await req.json().catch(() => ({}));
    if (b.website) return json({ ok: true });                         // 숨은 칸을 채운 로봇
    const kind = ['idea', 'bug', 'data', 'etc'].includes(b.kind) ? b.kind : 'etc';
    const body = String(b.body ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, 1500);
    const ctx = String(b.ctx ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200);
    const contact = String(b.contact ?? '').trim().slice(0, 100);
    if (body.length < 5) return json({ error: '내용을 5자 이상 적어 주세요.' }, 400);
    if (contact && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) return json({ error: '이메일 형식을 확인해 주세요.' }, 400);
    const day = new Date(now).toISOString().slice(0, 10);
    const iph = (await sha(`${req.headers.get('cf-connecting-ip') || ''}|${day}|${env.INGEST_TOKEN || ''}`)).slice(0, 16);
    const [mine, all] = await Promise.all([
      env.DB.prepare('SELECT COUNT(*) n FROM feedback WHERE iph=? AND created > ?').bind(iph, now - 3600e3).first(),
      env.DB.prepare('SELECT COUNT(*) n FROM feedback WHERE created > ?').bind(now - 86400e3).first()
    ]);
    if (mine.n >= 5 || all.n >= 300) return json({ error: '잠시 뒤 다시 보내 주세요.' }, 429);
    const r = await env.DB.prepare('INSERT INTO feedback(kind,body,ctx,contact,iph,created) VALUES(?,?,?,?,?,?)').bind(kind, body, ctx, contact, iph, now).run();
    return json({ ok: true, id: r.meta.last_row_id });
  }

  // 아래는 수집기(GitHub Actions) 전용
  if (p.startsWith('/api/ingest') || p.startsWith('/api/outbox') || p.startsWith('/api/feedback/')) {
    if (!authed(req, env)) return json({ error: 'unauthorized' }, 401);
    if (m === 'POST' && p === '/api/ingest') {
      const r = await ingest(env, await req.json(), now);
      return json(r, r.ok ? 200 : 409);
    }
    if (m === 'GET' && p === '/api/feedback/pending') {
      await env.DB.batch([   // 이메일은 6개월, 도배 방지용 값은 이틀만 보관
        env.DB.prepare("UPDATE feedback SET contact='' WHERE contact != '' AND created < ?").bind(now - 180 * 86400e3),
        env.DB.prepare("UPDATE feedback SET iph='' WHERE iph != '' AND created < ?").bind(now - 2 * 86400e3)
      ]);
      const { results } = await env.DB.prepare("SELECT id, kind, body, ctx, contact != '' AS reply, created FROM feedback WHERE issue IS NULL ORDER BY id LIMIT 20").all();
      return json({ items: results });
    }
    if (m === 'POST' && p === '/api/feedback/synced') {
      const b = await req.json().catch(() => ({}));
      const st = Object.entries(b.issues || {}).slice(0, 50).map(([id, n]) => env.DB.prepare('UPDATE feedback SET issue=? WHERE id=?').bind(+n, +id));
      if (st.length) await env.DB.batch(st);
      return json({ ok: true });
    }
    if (m === 'GET' && p === '/api/outbox') {
      const lim = Math.min(500, +url.searchParams.get('limit') || 200);
      const { results } = await env.DB.prepare(`SELECT o.oid, o.title, o.body, o.url, o.tag, o.exp, s.id sub, s.endpoint, s.p256dh, s.auth
        FROM outbox o JOIN subs s ON s.id=o.sub WHERE o.exp >= ? ORDER BY o.oid LIMIT ?`).bind(now, lim).all();
      return json({ items: results });
    }
    if (m === 'POST' && p === '/api/outbox/ack') {
      const b = await req.json().catch(() => ({}));
      const ids = (a) => (Array.isArray(a) ? a : []).slice(0, 1000);
      const st = [];
      for (const o of ids(b.done)) st.push(env.DB.prepare('DELETE FROM outbox WHERE oid=?').bind(+o));
      for (const o of ids(b.failed)) st.push(env.DB.prepare('UPDATE outbox SET tries=tries+1 WHERE oid=?').bind(+o));
      for (const s of ids(b.gone)) st.push(env.DB.prepare('DELETE FROM subs WHERE id=?').bind(String(s)), env.DB.prepare('DELETE FROM outbox WHERE sub=?').bind(String(s)));
      for (let i = 0; i < st.length; i += 100) await env.DB.batch(st.slice(i, i + 100));
      return json({ ok: true });
    }
  }
  return json({ error: 'not found' }, 404);
}

async function calendar(env, url) {
  const f = normFilter(decodeFilter(url.searchParams.get('f') || ''));
  const snap = (await getState(env, 'snap')) || [];
  const body = ics(snap.filter(s => matches(s, f)), Date.now(), url.hostname);
  return new Response(body, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'public, max-age=900' } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith('/api/')) return await api(req, env, url);
      if (url.pathname === '/cal.ics') return await calendar(env, url);
      if (url.pathname === '/stats') return await stats(env, url);
      if (url.pathname === '/robots.txt') return robots(url);
      if (url.pathname === '/sitemap.xml' || url.pathname === '/camp' || url.pathname.startsWith('/tennis')) {
        const snap = (await getState(env, 'snap')) || [];
        if (url.pathname === '/sitemap.xml') return sitemap(url, snap);
        const res = await landing(env, url, snap, await getState(env, 'meta'));
        if (res) return res;
      }
    } catch (e) {
      console.error(e);
      return json({ error: '잠시 후 다시 시도해 주세요.' }, 500);
    }
    return env.ASSETS.fetch(req);
  },
  // GitHub 예약 실행이 밀리거나 멈추면 Cloudflare가 수집을 깨운다(토큰이 있을 때만).
  // 수집이 9분 안에 돌았으면 아무것도 하지 않으니, GitHub 예약이 살아나도 두 번 돌지 않는다.
  async scheduled(event, env, ctx) {
    if (!env.GH_DISPATCH_TOKEN) return;
    const meta = await getState(env, 'meta');
    const last = Math.max(meta?.ingestedAt || 0, (await getState(env, 'kick')) || 0);
    if (Date.now() - last < 9 * 60e3) return;
    await setState(env, 'kick', Date.now()).run();
    const r = await fetch(`https://api.github.com/repos/${env.GH_REPO || 'MSC1722/court-alert'}/actions/workflows/collect.yml/dispatches`, {
      method: 'POST', body: JSON.stringify({ ref: 'main' }),
      headers: { authorization: `Bearer ${env.GH_DISPATCH_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'court-alert', 'content-type': 'application/json' }
    });
    if (!r.ok) console.error('수집 깨우기 실패', r.status, (await r.text()).slice(0, 200));
  }
};
