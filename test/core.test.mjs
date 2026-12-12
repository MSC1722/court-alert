import test from 'node:test';
import assert from 'node:assert/strict';
import { kst, slim, normFilter, matches, diff, ics, encodeFilter, decodeFilter, validSub, dayKind } from '../public/core.js';
import { rows } from './fake-seoul.mjs';

test('한국 시각 변환', () => {
  assert.equal(new Date(kst('2026-12-14 10:00:00.0')).toISOString(), '2026-12-14T01:00:00.000Z');
  assert.equal(kst(''), null);
});
test('종류·요일 분류', () => {
  const d = rows(1);
  const s = d.sport.map(slim).filter(Boolean);
  assert.ok(!s.some(x => /축구/.test(x.name)), '축구장은 빠져야 함');
  assert.equal(slim(d.inst[0]).cat, 'camp');
  assert.equal(dayKind('[평일] 코트'), 'weekday');
  assert.equal(dayKind('주말 코트'), 'weekend');
  assert.equal(dayKind('코트'), 'any');
  assert.equal(slim({ SVCID: 'X1', MINCLASSNM: '테니스장', SVCURL: 'https://evil.com/' }).url.startsWith('https://yeyak.seoul.go.kr/'), true);
});
test('조건 맞추기', () => {
  const s = rows(1).sport.map(slim).filter(Boolean);
  const f = normFilter({ cats: ['tennis'], areas: ['마포구'], day: 'weekend', free: true });
  assert.ok(s.filter(x => matches(x, f)).length > 0);
  assert.ok(s.filter(x => matches(x, f)).every(x => x.area === '마포구'));
  assert.equal(s.filter(x => matches(x, normFilter({ night: true }))).every(x => x.night), true);
  assert.deepEqual(normFilter({ areas: ['<script>', '송파구'], cats: ['x'] }).areas, ['송파구']);
  assert.deepEqual(normFilter({ cats: ['x'] }).cats, ['tennis']);
  const n = normFilter({ near: { x: 127.12345, y: 37.56789, km: 100 } }).near;
  assert.deepEqual(n, { x: 127.12, y: 37.57, km: 30 });
});
test('실제 이름 형식 (2026-12 서울시 데이터)', () => {
  const cases = { '12월계남테니스실내A코트(평일야간/주말)': 'any', '삼청테니스장 코트이용(주중야간) 19:00~21:00': 'weekday', '선우공원테니스장 B코트 주말,공휴일': 'weekend',
    '테니스장1(토/일/공휴일)-2026년 응봉공원(대현산배수지)': 'weekend', '27년_동작테니스장 / 평일 / 낮 8시~18시  / 2번코트': 'weekday', '보라매테니스장 3번코트 야간': 'any' };
  for (const [n, d] of Object.entries(cases)) assert.equal(dayKind(n), d, n);
  assert.equal(slim({ SVCID: 'S1', MINCLASSNM: '테니스장', SVCNM: '보라매테니스장 3번코트 야간', V_MAX: '18:00' }).night, true);
  assert.equal(slim({ SVCID: 'S2', MINCLASSNM: '캠핑장', SVCNM: '1월 글램핑존 (4인용) 27년 한강공원 난지캠핑장' }).cat, 'camp');
});
test('일시중지에서 풀린 건 빈자리 알림이 아님', () => {
  const a = [{ id: 'A', status: '예약일시중지' }, { id: 'B', status: '예약마감' }], b = [{ id: 'A', status: '접수중' }, { id: 'B', status: '접수중' }];
  assert.deepEqual(diff(a, b, Date.now()).map(e => e.kind + e.id), ['reopenB']);
});
test('변화 찾기: 새 일정, 재오픈, 곧 시작', () => {
  const now = Date.now();
  const a = rows(1).sport.map(slim).filter(Boolean), b = rows(2).sport.map(slim).filter(Boolean);
  assert.equal(diff(null, a, now).filter(e => e.kind !== 'soon').length, 0, '처음엔 새 일정 알림 없음');
  const ev = diff(a, b, now);
  const kinds = ev.map(e => `${e.kind}:${e.id.slice(-2)}`).sort();
  assert.deepEqual(kinds, ['new:31', 'reopen:02', 'soon:04']);
});
test('캘린더', () => {
  const s = rows(2).sport.map(slim).filter(Boolean);
  const t = ics(s.slice(0, 5), Date.now(), 'example.com');
  assert.match(t, /BEGIN:VCALENDAR\r\n/);
  assert.match(t, /TRIGGER:-PT10M/);
  assert.ok(t.split('\r\n').every(l => new TextEncoder().encode(l).length <= 75), '줄 길이 75바이트 이하');
});
test('조건 주소 인코딩', () => {
  const f = normFilter({ areas: ['송파구'], day: 'weekday' });
  assert.deepEqual(normFilter(decodeFilter(encodeFilter(f))), f);
  assert.deepEqual(decodeFilter('%%%'), {});
});
test('푸시 주소 검사', () => {
  const keys = { p256dh: 'B' + 'A'.repeat(86), auth: 'A'.repeat(22) };
  assert.ok(validSub({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys }));
  assert.ok(!validSub({ endpoint: 'https://evil.com/x', keys }));
  assert.ok(!validSub({ endpoint: 'http://fcm.googleapis.com/x', keys }));
});
