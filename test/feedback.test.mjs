import test from 'node:test';
import assert from 'node:assert/strict';
import { issueOf } from '../tools/collect.mjs';

test('건의 이슈: 연락처 비공개, 멘션 막기, 라벨', () => {
  const i = issueOf({ id: 3, kind: 'data', body: '주소가 틀려요 @someone\n둘째 줄', ctx: '잠실 (S1)', reply: 1, created: Date.UTC(2026, 11, 12, 3, 0) });
  assert.equal(i.title, '[정보 틀림] 주소가 틀려요 @​someone');
  assert.match(i.body, /^> 주소가 틀려요/);
  assert.match(i.body, /> 둘째 줄/);
  assert.match(i.body, /2026-12-12 12:00/);
  assert.match(i.body, /답장 요청: 있음/);
  assert.doesNotMatch(i.body, /@someone/);
  assert.deepEqual(i.labels, ['건의함', '정보 틀림']);
  assert.ok(issueOf({ id: 1, kind: 'x', body: 'a'.repeat(100), ctx: '', reply: 0, created: 0 }).title.endsWith('…'));
});
