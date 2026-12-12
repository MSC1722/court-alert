// 가짜 서울시 Open API (시험용). STATE 파일의 단계에 따라 데이터가 바뀐다
import http from 'node:http';
import fs from 'node:fs';
const pad = (n) => String(n).padStart(2, '0');
const kstStr = (t) => { const d = new Date(t + 9 * 3600e3); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00.0`; };
const base = (i, o) => ({ GUBUN: '자체', SVCID: `S2612${String(i).padStart(14, '0')}`, MAXCLASSNM: '체육시설', MINCLASSNM: '테니스장', SVCSTATNM: '접수중',
  SVCNM: `테니스장${i}(평일)-2026년 테스트공원`, PAYATNM: '유료', PLACENM: `테스트공원>테니스장${i}`, USETGTINFO: ' 제한없음',
  SVCURL: `https://yeyak.seoul.go.kr/web/reservation/selectReservView.do?rsv_svc_id=S2612${String(i).padStart(14, '0')}`,
  X: String(127.1 + i * 0.001), Y: String(37.5 + i * 0.001), SVCOPNBGNDT: '2026-01-01 00:00:00.0', SVCOPNENDDT: '2027-12-31 00:00:00.0',
  RCPTBGNDT: kstStr(Date.now() - 86400e3), RCPTENDDT: kstStr(Date.now() + 20 * 86400e3), AREANM: '송파구', IMGURL: '', DTLCONT: 'x'.repeat(3000), TELNO: '02-000-0000',
  V_MIN: '06:00', V_MAX: '22:00', REVSTDDAYNM: '이용일', REVSTDDAY: '1', ...o });
export function rows(stage) {
  const r = [];
  for (let i = 1; i <= 30; i++) r.push(base(i, i % 3 === 0 ? { SVCNM: `테니스장${i}(토/일/공휴일)-2026년 테스트공원`, AREANM: '마포구', V_MAX: '18:00', PAYATNM: '무료' } : {}));
  r.push(base(90, { MINCLASSNM: '축구장', SVCNM: '축구장 (걸러져야 함)' }));
  r.push(base(5, {})); // 중복 id
  const camp = base(50, { MAXCLASSNM: '공간시설', MINCLASSNM: '캠핑장', SVCNM: '난지 테스트 캠핑장 1월', AREANM: '마포구' });
  r[1].SVCSTATNM = stage === 1 ? '예약마감' : '접수중';                       // 2번: 재오픈
  r[3].RCPTBGNDT = kstStr(Date.now() + (stage === 1 ? 5 : 0.5) * 3600e3); r[3].SVCSTATNM = '안내중'; // 4번: 곧 시작
  if (stage === 2) r.push(base(31, { SVCNM: '[평일] 새로 올라온 31번 코트' }));                // 31번: 새 일정
  return { sport: r, inst: [camp] };
}
export function serve(port, stateFile) {
  return http.createServer((req, res) => {
    const stage = +fs.readFileSync(stateFile, 'utf8');
    const [, key, , svc, s, e, sub] = req.url.split('/').map(decodeURIComponent);
    const d = rows(stage);
    const all = svc === 'ListPublicReservationSport' ? d.sport : svc === 'ListPublicReservationInstitution' ? d.inst : null;
    res.setHeader('content-type', 'application/json');
    if (key !== 'TESTKEY') { res.setHeader('content-type', 'text/xml'); return res.end('<RESULT><CODE>INFO-100</CODE><MESSAGE><![CDATA[인증키가 유효하지 않습니다.]]></MESSAGE></RESULT>'); }
    if (!all) return res.end(JSON.stringify({ RESULT: { CODE: 'ERROR-500', MESSAGE: 'x' } }));
    const fl = sub ? all.filter(r => r.MINCLASSNM === sub) : all;
    const page = fl.slice(+s - 1, +e);
    if (!page.length) return res.end(JSON.stringify({ [svc]: { list_total_count: fl.length, RESULT: { CODE: 'INFO-200', MESSAGE: '해당하는 데이터가 없습니다.' } } }));
    res.end(JSON.stringify({ [svc]: { list_total_count: fl.length, RESULT: { CODE: 'INFO-000', MESSAGE: '정상 처리되었습니다' }, row: page } }));
  }).listen(port);
}
