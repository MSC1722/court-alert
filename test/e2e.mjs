// 전체 흐름 시험: 가짜 서울시 API → 수집 → 서버 반영 → 변화 → 푸시 암호화 → 받는 쪽에서 복호화
// 실행: wrangler dev 를 8787에 띄운 뒤 node test/e2e.mjs
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import webpush from 'web-push';
import ece from 'http_ece';
import { serve } from './fake-seoul.mjs';
import { fetchAll, drain } from '../tools/collect.mjs';

const SITE = 'http://127.0.0.1:8787', TOKEN = 'local-test-token-0123456789abcdef';
const vapid = JSON.parse(fs.readFileSync('/tmp/vapid.json', 'utf8'));
webpush.setVapidDetails('mailto:test@example.com', vapid.publicKey, vapid.privateKey);
const STATE = '/tmp/fake-stage'; fs.writeFileSync(STATE, '1');
const srv = serve(8899, STATE);
const BASE = 'http://127.0.0.1:8899';
const post = (p, b, h = {}) => fetch(SITE + p, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b) });
const auth = { authorization: `Bearer ${TOKEN}` };

// 받는 사람 둘: 키를 직접 만들어 복호화로 확인
function user(name) {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const authSecret = crypto.randomBytes(16);
  return { name, ecdh, authSecret, sub: { endpoint: `https://fcm.googleapis.com/fcm/send/${name}-${crypto.randomBytes(8).toString('hex')}`, keys: { p256dh: ecdh.getPublicKey('base64url'), auth: authSecret.toString('base64url') } }, inbox: [] };
}
const songpa = user('songpa'), mapo = user('mapo'), gone = user('gone');
const users = [songpa, mapo, gone];

// 1) 잘못된 키 → 실패해야 함
await assert.rejects(fetchAll('WRONG', BASE), /INFO-100/);
// 2) 1단계 수집
const r1 = await fetchAll('TESTKEY', BASE);
assert.equal(r1.filter(s => s.cat === 'camp').length, 1);
assert.equal(r1.length, 31, '테니스 30 + 캠핑 1, 축구·중복 제외');
// 소분류로 걸러 받으므로 축구장은 요청 단계에서 빠진다
let j = await (await post('/api/ingest', { fetchedAt: Date.now(), rows: r1 }, auth)).json();
console.log('1단계', j);
assert.equal(j.fresh, 0, '처음엔 곧 시작(5시간 뒤)도 없음');
// 인증 없으면 거절
assert.equal((await post('/api/ingest', { rows: [] })).status, 401);
// 3) 구독
const ids = {};
for (const [u, f] of [[songpa, { cats: ['tennis'], areas: ['송파구'] }], [mapo, { cats: ['tennis', 'camp'], areas: ['마포구'], day: 'weekend' }], [gone, { cats: ['tennis'] }]]) {
  const res = await post('/api/subs', { sub: u.sub, filter: f }); const b = await res.json();
  assert.equal(res.status, 200, JSON.stringify(b)); ids[u.name] = b;
}
assert.equal((await post('/api/subs', { sub: { ...songpa.sub, endpoint: 'https://evil.example/x' }, filter: {} })).status, 400);
// 토큰 없이 수정 불가
assert.equal((await fetch(`${SITE}/api/subs/${ids.mapo.id}`, { method: 'PUT', headers: { 'x-token': 'nope' }, body: '{}' })).status, 404);
// 4) 일부만 온 응답은 거부
assert.equal((await post('/api/ingest', { rows: r1.slice(0, 5) }, auth)).status, 409);
// 5) 2단계: 새 일정(31), 재오픈(2), 곧 시작(4)
fs.writeFileSync(STATE, '2');
const r2 = await fetchAll('TESTKEY', BASE);
j = await (await post('/api/ingest', { fetchedAt: Date.now(), rows: r2 }, auth)).json();
console.log('2단계', j);
assert.equal(j.fresh, 3);
// 같은 데이터를 다시 넣어도 중복 알림 없음
j = await (await post('/api/ingest', { fetchedAt: Date.now(), rows: r2 }, auth)).json();
assert.equal(j.fresh, 0); assert.equal(j.queued, 0);
// 6) 발송: web-push 로 실제 암호화한 요청을 만들고 받는 쪽 키로 풀어 본다
const byEndpoint = new Map(users.map(u => [u.sub.endpoint, u]));
async function send(sub, payload, opts) {
  const u = byEndpoint.get(sub.endpoint);
  if (u === gone) { const e = new Error('gone'); e.statusCode = 410; throw e; }
  const d = webpush.generateRequestDetails(sub, payload, opts);
  assert.equal(d.headers['Content-Encoding'], 'aes128gcm');
  assert.match(d.headers.Authorization, /^vapid t=/);
  const plain = ece.decrypt(d.body, { version: 'aes128gcm', privateKey: u.ecdh, authSecret: u.authSecret });
  u.inbox.push(JSON.parse(plain.toString()));
}
const out = await drain(SITE, TOKEN, send);
console.log('발송', out);
for (const u of users) console.log(u.name, u.inbox.map(m => `${m.title} | ${m.body.replace(/\n/g, ' / ')}`));
assert.equal(songpa.inbox.length, 3, '송파: 새 일정+재오픈+곧 시작');
assert.equal(mapo.inbox.length, 0, '마포 주말: 해당 없음');
assert.equal(out.gone, 1);
// 사라진 구독은 지워져야 함 → 다시 넣어도 큐 없음
j = await (await fetch(`${SITE}/api/outbox`, { headers: auth })).json();
assert.equal(j.items.length, 0);
// 7) 화면용 데이터와 캘린더
const data = await (await fetch(`${SITE}/api/data`)).json();
assert.equal(data.rows.length, 32); assert.equal(Object.values(data.reopen30)[0], 1);
const { encodeFilter, normFilter } = await import('../public/core.js');
const cal = await (await fetch(`${SITE}/cal.ics?f=${encodeFilter(normFilter({ areas: ['송파구'] }))}`)).text();
assert.match(cal, /BEGIN:VEVENT/); assert.ok(!/마포/.test(cal));
// 8) 구독 해지
assert.equal((await fetch(`${SITE}/api/subs/${ids.songpa.id}`, { method: 'DELETE', headers: { 'x-token': ids.songpa.token } })).status, 200);
srv.close();
console.log('\n전체 흐름 통과');
