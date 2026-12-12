// 화면과 서버가 함께 쓰는 규칙: 원본 정리, 조건 맞추기, 변화 찾기, 캘린더 만들기
export const CATS = { tennis: '테니스장', camp: '캠핑장' };
const CAMP = /캠핑|야영|글램핑|카라반|오토캠/;
const TENNIS = /테니스/;

// 서울시 날짜 "2026-12-14 10:00:00.0" (한국 시각) → epoch ms
export function kst(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(s || ''));
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], m[4] - 9, +m[5]) : null;
}
export const fmt = (t) => {
  if (!t) return '';
  const d = new Date(t + 9 * 3600e3);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${'일월화수목금토'[d.getUTCDay()]}) ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
};

export function category(r) {
  const s = `${r.MINCLASSNM || ''} ${r.SVCNM || ''}`;
  if (CAMP.test(s)) return 'camp';
  if (TENNIS.test(r.MINCLASSNM || '') || TENNIS.test(r.SVCNM || '')) return 'tennis';
  return null;
}

// 이름에 붙은 [평일] [주말] 같은 표시로 요일 구분. 모르면 'any'
export function dayKind(name) {
  const wk = /평일|주중|월~금|월-금/.test(name), we = /주말|토요일|일요일|공휴일|토·일|토,일|토\/일/.test(name);
  return wk && !we ? 'weekday' : we && !wk ? 'weekend' : 'any';
}
const hour = (v) => { const m = /^(\d{1,2}):?(\d{2})?/.exec(String(v || '').trim()); return m ? +m[1] + (+m[2] || 0) / 60 : null; };

export function slim(r) {
  const cat = category(r);
  if (!cat || !r.SVCID) return null;
  const name = String(r.SVCNM || '').replace(/^[\s○●◎■□▶]+/, '').trim();
  const vmax = hour(r.V_MAX);
  return {
    id: String(r.SVCID), cat, name,
    place: String(r.PLACENM || '').trim(), area: String(r.AREANM || '').trim(),
    status: String(r.SVCSTATNM || '').trim(), pay: String(r.PAYATNM || '').trim(),
    url: /^https:\/\/yeyak\.seoul\.go\.kr\//.test(r.SVCURL || '') ? r.SVCURL : `https://yeyak.seoul.go.kr/web/reservation/selectReservView.do?rsv_svc_id=${encodeURIComponent(r.SVCID)}`,
    x: +r.X || null, y: +r.Y || null,
    rb: kst(r.RCPTBGNDT), re: kst(r.RCPTENDDT), ob: kst(r.SVCOPNBGNDT), oe: kst(r.SVCOPNENDDT),
    vmin: String(r.V_MIN || '').trim(), vmax: String(r.V_MAX || '').trim(),
    night: (vmax != null && vmax >= 21) || /야간/.test(name), day: dayKind(name),
    tel: String(r.TELNO || '').trim(), target: String(r.USETGTINFO || '').trim(),
    cancel: r.REVSTDDAYNM ? `${r.REVSTDDAYNM} ${r.REVSTDDAY}일 전까지` : ''
  };
}

export const isOpen = (s) => /접수중/.test(s.status);
export const isClosed = (s) => /마감|종료|중지/.test(s.status);
export const isFull = (s) => /예약마감/.test(s.status);   // 접수 기간 중 자리가 다 참

export function km(a, b, c, d) {
  const R = 6371, r = Math.PI / 180, x = (c - a) * r * Math.cos(((b + d) / 2) * r), y = (d - b) * r;
  return Math.sqrt(x * x + y * y) * R;
}

// 조건: { cats:['tennis'], areas:['송파구'], near:{x,y,km}, day:'weekday'|'weekend'|'', night:bool, free:bool, ids:[] }
export function normFilter(f) {
  f = f && typeof f === 'object' ? f : {};
  const cats = (Array.isArray(f.cats) ? f.cats : []).filter(c => c in CATS);
  const areas = (Array.isArray(f.areas) ? f.areas : []).map(a => String(a).slice(0, 10)).filter(a => /^[가-힣]{1,5}구$/.test(a)).slice(0, 25);
  const ids = (Array.isArray(f.ids) ? f.ids : []).map(String).filter(i => /^[A-Z0-9]{5,30}$/.test(i)).slice(0, 50);
  let near = null;
  if (f.near && isFinite(f.near.x) && isFinite(f.near.y) && isFinite(f.near.km)) {
    // 위치는 약 1km 단위로만 저장
    near = { x: Math.round(f.near.x * 100) / 100, y: Math.round(f.near.y * 100) / 100, km: Math.min(30, Math.max(1, Math.round(+f.near.km))) };
  }
  return { cats: cats.length ? cats : ['tennis'], areas, near, day: ['weekday', 'weekend'].includes(f.day) ? f.day : '', night: !!f.night, free: !!f.free, ids };
}

export function matches(s, f) {
  if (f.ids.length) return f.ids.includes(s.id);
  if (!f.cats.includes(s.cat)) return false;
  if (f.areas.length && !f.areas.includes(s.area)) return false;
  if (f.near && (!s.x || !s.y || km(f.near.x, f.near.y, s.x, s.y) > f.near.km)) return false;
  if (f.day && s.day !== 'any' && s.day !== f.day) return false;
  if (f.night && !s.night) return false;
  if (f.free && !/무료/.test(s.pay)) return false;
  return true;
}

// 이전 목록과 새 목록을 비교해 알릴 일을 찾는다
// new: 새로 올라온 일정 / reopen: 마감됐다가 다시 접수중 / soon: 1시간 안에 접수 시작
export function diff(prev, next, now, soonMs = 60 * 60e3) {
  const old = new Map((prev || []).map(s => [s.id, s]));
  const ev = [];
  for (const s of next) {
    const p = old.get(s.id);
    if (prev && !p && !isClosed(s) && (!s.re || s.re > now)) ev.push({ kind: 'new', id: s.id, key: 'new' });
    if (p && isFull(p) && isOpen(s)) ev.push({ kind: 'reopen', id: s.id, key: `reopen:${now - (now % 600e3)}` });
    if (s.rb && s.rb > now && s.rb - now <= soonMs && !isClosed(s)) ev.push({ kind: 'soon', id: s.id, key: `soon:${s.rb}` });
  }
  return ev;
}

export function message(e, s) {
  const where = `${s.area} ${s.name}`.trim();
  if (e.kind === 'soon') return { title: `${fmt(s.rb).split(' ')[1]} 접수 시작`, body: `${where}\n${fmt(s.rb)}에 열려요. 미리 로그인해 두세요.` };
  if (e.kind === 'reopen') return { title: '빈자리가 생겼어요', body: `${where}\n예약마감에서 접수중으로 바뀌었어요. 먼저 잡는 사람이 임자예요.` };
  const now = Date.now();
  const when = s.rb && s.rb > now ? `접수 시작 ${fmt(s.rb)}` : isOpen(s) ? `지금 접수중${s.re ? ` · 마감 ${fmt(s.re)}` : ''}` : '일정은 예약 페이지에서 확인하세요';
  return { title: '새 예약 일정이 올라왔어요', body: `${where}\n${when}` };
}

// 접수 시작 일정을 캘린더(.ics)로. 10분 전, 1일 전 알림 포함
export function ics(list, now, host) {
  const esc = (t) => String(t).replace(/[\\;,]/g, m => '\\' + m).replace(/\r?\n/g, '\\n');
  const dt = (t) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const fold = (l) => { const out = []; let cur = ''; for (const ch of l) { if (new TextEncoder().encode(cur + ch).length > 73) { out.push(cur); cur = ' ' + ch; } else cur += ch; } out.push(cur); return out.join('\r\n'); };
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//court-alert//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:공공 코트·캠핑장 접수 시작', 'X-WR-TIMEZONE:Asia/Seoul', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  for (const s of list) {
    if (!s.rb || s.rb < now - 2 * 86400e3) continue;
    lines.push('BEGIN:VEVENT', `UID:${s.id}-${s.rb}@${host}`, `DTSTAMP:${dt(now)}`, `DTSTART:${dt(s.rb)}`, `DTEND:${dt(s.rb + 30 * 60e3)}`,
      `SUMMARY:${esc(`[접수] ${s.area} ${s.name}`)}`,
      `DESCRIPTION:${esc(`${s.place}\n상태: ${s.status} (서울시 데이터 기준)\n예약: ${s.url}`)}`,
      `URL:${s.url}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:곧 접수 시작', 'TRIGGER:-PT10M', 'END:VALARM',
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:내일 접수 시작', 'TRIGGER:-P1D', 'END:VALARM',
      'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

// 조건을 주소에 담기 (캘린더 구독용, 서버에 저장하지 않음)
export const encodeFilter = (f) => btoa(unescape(encodeURIComponent(JSON.stringify(f)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const decodeFilter = (s) => { try { return JSON.parse(decodeURIComponent(escape(atob(String(s).replace(/-/g, '+').replace(/_/g, '/'))))); } catch { return {}; } };

// 푸시 주소는 알려진 브라우저 푸시 서버만 받는다
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /\.notify\.windows\.com$/];
const b64u = /^[A-Za-z0-9_-]+=*$/;
export function validSub(sub) {
  if (!sub || typeof sub !== 'object' || typeof sub.endpoint !== 'string' || sub.endpoint.length > 1000) return false;
  let u; try { u = new URL(sub.endpoint); } catch { return false; }
  if (u.protocol !== 'https:' || !PUSH_HOSTS.some(r => r.test(u.hostname))) return false;
  const k = sub.keys || {};
  return typeof k.p256dh === 'string' && typeof k.auth === 'string' && b64u.test(k.p256dh) && b64u.test(k.auth) && k.p256dh.length >= 80 && k.p256dh.length <= 100 && k.auth.length >= 16 && k.auth.length <= 30;
}

