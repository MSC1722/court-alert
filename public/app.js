import { normFilter, matches, km, isOpen, isClosed, isFull, encodeFilter, ics } from './core.js?v=6';

const AREAS = '강남구 강동구 강북구 강서구 관악구 광진구 구로구 금천구 노원구 도봉구 동대문구 동작구 마포구 서대문구 서초구 성동구 성북구 송파구 양천구 영등포구 용산구 은평구 종로구 중구 중랑구'.split(' ');
const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => localStorage.setItem(k, JSON.stringify(v)) };
const WD = '일월화수목금토';
const kd = (t) => new Date(t + 9 * 3600e3);                       // 한국 시각 Date(UTC 필드로 읽음)
const hm = (t) => { const d = kd(t); return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };
const md = (t) => { const d = kd(t); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${WD[d.getUTCDay()]})`; };
const dayKey = (t) => { const d = kd(t); return `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`; };
const dayLabel = (t) => { const n = Date.now(); if (dayKey(t) === dayKey(n)) return '오늘'; if (dayKey(t) === dayKey(n + 86400e3)) return '내일'; const d = kd(t); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${WD[d.getUTCDay()]}요일`; };

let DATA = { rows: [], meta: null, reopen30: {} };
// 표준시: 서버 시각과 이 기기 시계의 차이(ms). 폰 시계가 몇 초 틀려도 정확한 오픈 시각을 보여 주려고
let skew = 0;
const now = () => Date.now() + skew;
async function syncTime() {
  let best = null;
  for (let i = 0; i < 3; i++) {
    try {
      const t0 = Date.now(); const { now: srv } = await fetch('/api/time', { cache: 'no-store' }).then(r => r.json()); const t1 = Date.now();
      if (!best || t1 - t0 < best.rtt) best = { rtt: t1 - t0, skew: srv + (t1 - t0) / 2 - t1 };
    } catch { }
  }
  if (best) skew = best.skew;
}
const hms = (t) => { const d = kd(t); return [d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()].map(n => String(n).padStart(2, '0')).join(':'); };
const YEYAK = 'https://yeyak.seoul.go.kr/web/main.do';
let here = LS.get('here', null);
let stars = new Set(LS.get('stars', []));
let sub = LS.get('sub', null);
let showFac = 15;

// 서울시 이름 정리: "난지한강공원>난지캠핑장" → "난지캠핑장", 연도 꼬리표 제거
const place = (s) => (s.place.split('>').pop() || s.place).trim();
const short = (s) => (s.name.split(place(s)).join(' ').replace(/한강공원/g, ' ').replace(/(^|[\s_\-(])(20)?2\d년[_\s]?/g, '$1').replace(/[-_]\s*$/, '').replace(/\(\s*\)/g, '').replace(/-\s+/g, ' ').replace(/\s{2,}/g, ' ').trim()) || s.name;
const stCls = (s) => isOpen(s) ? 'open' : isFull(s) ? 'full' : /중지/.test(s.status) ? 'stop' : isClosed(s) ? 'full' : 'wait';
const st = (s) => `<span class="st ${stCls(s)}">${esc(s.status || '상태 없음')}</span>`;
const starBtn = (id) => `<button class="star" type="button" data-id="${esc(id)}" aria-pressed="${stars.has(id)}" aria-label="${stars.has(id) ? '별표 빼기' : '별표하기'}">${stars.has(id) ? '★' : '☆'}</button>`;

const mini = (s, opts = {}) => `<div class="mini">${opts.cal && s.rb > Date.now() ? `<button type="button" data-act="cal" data-id="${esc(s.id)}">캘린더</button>` : ''}${s.x && s.y ? `<a href="https://map.kakao.com/link/map/${encodeURIComponent(place(s))},${s.y},${s.x}" target="_blank" rel="noopener">지도</a>` : ''}<button type="button" data-act="share" data-id="${esc(s.id)}">공유</button><button type="button" data-act="wrong" data-id="${esc(s.id)}">정보 틀림</button></div>`;
const byId = (id) => DATA.rows.find(r => r.id === id);
async function shareIt(title, text, url) {
  if (navigator.share) { try { await navigator.share({ title, text, url }); return '보냈어요'; } catch (e) { if (e.name === 'AbortError') return ''; } }
  await navigator.clipboard?.writeText(`${text}\n${url}`).catch(() => {});
  return '복사했어요';
}
function shareSvc(s) {
  const when = s.rb > Date.now() ? `${md(s.rb)} ${hm(s.rb)} 접수 시작` : isOpen(s) ? '지금 접수중' : s.status;
  return shareIt('오픈콜', `[${when}] ${place(s)} (${s.area})\n${short(s)}\n예약: ${s.url}`, `${location.origin}/?q=${encodeURIComponent(place(s))}`);
}
function calOne(s) {
  const blob = new Blob([ics([s], Date.now(), location.hostname)], { type: 'text/calendar' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${place(s)}-접수.ics`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function flash(btn, t) { if (!t) return; const o = btn.textContent; btn.textContent = t; setTimeout(() => btn.textContent = o, 1500); }

// ---------- 내 코트 ----------
function renderMine() {
  const mine = [...stars].map(byId).filter(Boolean).sort((a, b) => (isOpen(b) - isOpen(a)) || place(a).localeCompare(place(b), 'ko'));
  $('#mine').hidden = !mine.length;
  $('#mine-n').textContent = mine.length ? `${mine.length}개` : '';
  $('#mine-body').innerHTML = mine.map(s => `<div class="row"><span>${st(s)}</span><div class="t"><b>${esc(place(s))}</b><span>${esc(s.area)} · ${esc(short(s))}${s.rb > Date.now() ? ` · <em>${md(s.rb)} ${hm(s.rb)} 접수</em>` : s.re > Date.now() ? ` · ${md(s.re)}까지` : ''}</span>${mini(s, { cal: true })}</div><div class="act"><a class="go" href="${esc(s.url)}" target="_blank" rel="noopener">예약</a>${starBtn(s.id)}</div></div>`).join('');
}

// ---------- 지역 고르기 ----------
$('#where').innerHTML = `<option value="all">서울 전체</option><optgroup label="내 주변"><option value="near:3">내 주변 3km</option><option value="near:5">내 주변 5km</option><option value="near:10">내 주변 10km</option></optgroup><optgroup label="구">${AREAS.map(a => `<option value="${a}">${a}</option>`).join('')}</optgroup>`;

function readUI() {
  const w = $('#where').value;
  const f = normFilter({
    cats: $$('input[name=cat]:checked').map(i => i.value),
    areas: AREAS.includes(w) ? [w] : [],
    near: w.startsWith('near:') && here ? { x: here.x, y: here.y, km: +w.slice(5) } : null,
    day: $('input[name=day]:checked').value, night: $('#night').checked, free: $('#free').checked,
    ids: $('#star-only').checked ? [...stars] : []
  });
  if (!$$('input[name=cat]:checked').length) f.cats = ['tennis', 'camp'];
  return { f, w };
}
function writeUI(f, w) {
  $$('input[name=cat]').forEach(i => i.checked = f.cats.includes(i.value));
  $('#where').value = w && [...$('#where').options].some(o => o.value === w) ? w : 'all';
  $(`input[name=day][value="${f.day}"]`).checked = true;
  $('#night').checked = f.night; $('#free').checked = f.free;
  $('#star-only').checked = f.ids.length > 0;
}
function describe(f) {
  const p = [f.cats.length === 2 ? '테니스·캠핑' : f.cats[0] === 'camp' ? '캠핑장' : '테니스장'];
  p.push(f.areas[0] || (f.near ? `내 주변 ${f.near.km}km` : '서울 전체'));
  if (f.day) p.push(f.day === 'weekday' ? '평일' : '주말');
  if (f.night) p.push('밤 9시 이후'); if (f.free) p.push('무료');
  return f.ids.length ? `별표한 ${f.ids.length}곳만 알려드려요.` : `${p.join(' · ')} 조건으로 알려드려요.`;
}

// ---------- 다음 접수 ----------
let nextAt = 0;
function renderNext(list) {
  const now = Date.now() + skew;
  const up = list.filter(s => s.rb > now - 10 * 60e3 && !isClosed(s)).sort((a, b) => a.rb - b.rb);
  if (!up.length) { nextAt = 0; $('#prep').hidden = true; $('#prep').dataset.mode = ''; $('#next-body').innerHTML = '<p class="muted">지금 조건에서는 예정된 접수가 없어요. 아래에서 접수중인 곳을 보세요.</p>'; return; }
  const first = up[0], same = up.filter(s => s.rb === first.rb && place(s) === place(first));
  nextAt = first.rb; nextUrl = first.url;
  const later = []; const seen = new Set([`${first.rb}|${place(first)}`]);
  for (const s of up) { const k = `${s.rb}|${place(s)}`; if (!seen.has(k)) { seen.add(k); later.push(s); } if (later.length === 3) break; }
  $('#next-body').innerHTML = `<div class="nx">
    <div class="clock"><small>${md(first.rb)}</small>${hm(first.rb)}</div>
    <div class="what"><b>${esc(place(first))}</b><span>${esc(first.area)} · ${esc(short(first))}${same.length > 1 ? ` 외 ${same.length - 1}개` : ''} · <a href="${esc(first.url)}" target="_blank" rel="noopener">예약 페이지</a></span></div>
    <div class="left" id="left"></div></div>
    ${later.length ? `<ul class="nx-more">${later.map(s => `<li><time>${md(s.rb)} ${hm(s.rb)}</time>${esc(place(s))}</li>`).join('')}</ul>` : ''}`;
  tick();
}
function tick() {
  const el = $('#left'); if (!el || !nextAt) return;
  const s = Math.max(0, Math.ceil((nextAt - now()) / 1000));
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
  el.textContent = s === 0 ? '지금 열렸어요' : d ? `${d}일 ${h}시간 ${m}분 남음` : h ? `${h}시간 ${m}분 ${String(sec).padStart(2, '0')}초 남음` : `${m}분 ${String(sec).padStart(2, '0')}초 남음`;
  // 15분 전부터 준비 안내, 열린 뒤 10분까지 바로가기
  const left = nextAt - now(), pr = $('#prep');
  const mode = left <= 0 && left > -10 * 60e3 ? 'go' : left > 0 && left <= 15 * 60e3 ? 'ready' : '';
  if (pr.dataset.mode !== mode) {
    pr.dataset.mode = mode; pr.hidden = !mode;
    if (mode === 'ready') pr.innerHTML = `<b>곧 열려요. 지금 해 둘 것</b><ol><li>서울시 예약 사이트에 미리 로그인해 두세요. 열릴 때 로그인하면 늦어요.</li><li>예약 페이지를 열어 두고 위 시계가 <time class="num">${hm(nextAt)}:00</time>이 되면 새로고침하세요.</li><li>결제 수단을 미리 정해 두세요. 결제 전에 자리가 넘어갈 수 있어요.</li></ol><div class="links"><a href="${YEYAK}" target="_blank" rel="noopener">서울시 예약 로그인</a><a href="${esc(nextUrl)}" target="_blank" rel="noopener">예약 페이지 열기</a></div>`;
    if (mode === 'go') pr.innerHTML = `<b>접수가 열렸어요</b><div class="links"><a class="hotlink" href="${esc(nextUrl)}" target="_blank" rel="noopener">예약 페이지로 바로 가기</a></div>`;
  }
}
let nextUrl = '';
setInterval(() => { $('#now').textContent = hms(now()); tick(); }, 250);

// ---------- 목록 ----------
function renderSoon(list) {
  const now = Date.now();
  const up = list.filter(s => s.rb > now && !isClosed(s)).sort((a, b) => a.rb - b.rb || place(a).localeCompare(place(b)));
  const groups = []; const idx = new Map();
  for (const s of up) { const k = `${s.rb}|${place(s)}`; if (!idx.has(k)) { idx.set(k, groups.length); groups.push([]); } groups[idx.get(k)].push(s); }
  $('#soon-n').textContent = up.length ? `${up.length}건` : '';
  if (!groups.length) { $('#soon-body').innerHTML = '<p class="empty">예정된 접수가 없어요.</p>'; return; }
  let out = '', last = '';
  for (const g of groups.slice(0, 30)) {
    const s = g[0], dk = dayKey(s.rb);
    if (dk !== last) { out += `<div class="day${dayLabel(s.rb) === '오늘' ? ' today' : ''}">${dayLabel(s.rb)}</div>`; last = dk; }
    const names = g.map(short), shown = names.slice(0, 3).join(' · ') + (names.length > 3 ? ` 외 ${names.length - 3}개` : '');
    out += `<div class="row"><time>${hm(s.rb)}</time><div class="t"><b>${esc(place(s))}</b><span>${esc(s.area)} · ${esc(shown)}</span>${mini(s, { cal: true })}</div>
      <div class="act"><a class="go" href="${esc(s.url)}" target="_blank" rel="noopener">예약 페이지</a>${g.length === 1 ? starBtn(s.id) : ''}</div></div>`;
  }
  $('#soon-body').innerHTML = out;
}

function renderReopen(list) {
  const hot = list.filter(s => DATA.reopen30[s.id]).sort((a, b) => DATA.reopen30[b.id] - DATA.reopen30[a.id]).slice(0, 8);
  $('#reopen').hidden = !hot.length;
  $('#reopen-n').textContent = hot.length ? `${hot.length}곳` : '';
  $('#reopen-body').innerHTML = hot.map(s => `<div class="row"><span class="hot">${DATA.reopen30[s.id]}회</span><div class="t"><b>${esc(place(s))}</b><span>${esc(s.area)} · ${esc(short(s))}</span><em>${st(s)}</em></div><div class="act"><a class="go" href="${esc(s.url)}" target="_blank" rel="noopener">예약 페이지</a>${starBtn(s.id)}</div></div>`).join('');
}

function renderFacilities(list, f) {
  const by = new Map();
  for (const s of list) { const k = `${s.area}|${place(s)}`; if (!by.has(k)) by.set(k, []); by.get(k).push(s); }
  const facs = [...by.values()].map(g => ({ g, open: g.filter(isOpen).length, first: g[0] }));
  if (f.near && here) facs.sort((a, b) => km(here.x, here.y, a.first.x || 0, a.first.y || 0) - km(here.x, here.y, b.first.x || 0, b.first.y || 0));
  else facs.sort((a, b) => b.open - a.open || a.first.area.localeCompare(b.first.area));
  $('#open-n').textContent = `${facs.length}곳 · ${list.length}개 회차`;
  if (!facs.length) { $('#open-body').innerHTML = '<p class="empty">조건에 맞는 곳이 없어요. 지역이나 요일을 넓혀 보세요.</p>'; return; }
  const hours = (g) => { const a = g.map(s => s.vmin).filter(Boolean).sort(), b = g.map(s => s.vmax).filter(Boolean).sort(); return a.length ? `${a[0]}–${b[b.length - 1]}` : ''; };
  $('#open-body').innerHTML = facs.slice(0, showFac).map(({ g, open, first }) => {
    const dist = here && first.x && f.near ? ` · ${km(here.x, here.y, first.x, first.y).toFixed(1)}km` : '';
    const pay = [...new Set(g.map(s => s.pay.replace(/\(.*\)/, '')))].join('/');
    const svcs = g.slice().sort((a, b) => (isOpen(b) - isOpen(a)) || short(a).localeCompare(short(b), 'ko'));
    return `<details class="fac"><summary><b>${esc(place(first))}</b><span class="sub">${esc(first.area)}${dist} · ${esc(hours(g))} · ${esc(pay)}</span>
      <span class="meter" title="접수중 ${open} / 전체 ${g.length}"><i><u style="width:${Math.round(open / g.length * 100)}%"></u></i>접수중 ${open}/${g.length}</span></summary>
      <div class="facbar">${mini(first)}</div><ul class="svc">${svcs.map(s => `<li><div>${esc(short(s))}<div class="meta2">${st(s)}${s.re && s.re > Date.now() ? ` · ${md(s.re)}까지` : ''}${s.vmin ? ` · ${esc(s.vmin)}–${esc(s.vmax)}` : ''}${DATA.reopen30[s.id] ? ` · <span class="hot">빈자리 ${DATA.reopen30[s.id]}회</span>` : ''}</div></div>
        <div class="act"><a class="go" href="${esc(s.url)}" target="_blank" rel="noopener">예약</a>${starBtn(s.id)}</div></li>`).join('')}</ul></details>`;
  }).join('') + (facs.length > showFac ? `<button class="more" type="button" id="more">${facs.length - showFac}곳 더 보기</button>` : '');
}

function render() {
  const { f } = readUI();
  const q = $('#q').value.trim().toLowerCase();
  const list = DATA.rows.filter(s => matches(s, { ...f, ids: [] }) && (!q || `${s.name} ${s.place} ${s.area}`.toLowerCase().includes(q)));
  if (!DATA.rows.length) { $('#next-body').innerHTML = '<p class="muted">아직 서울시 데이터를 받지 못했어요. 잠시 뒤 다시 열어 주세요.</p>'; return; }
  renderNext(list); renderMine(); renderSoon(list); renderReopen(list); renderFacilities(list, f); writeURL();
  $('#scope').hidden = stars.size === 0; $('#star-n').textContent = stars.size;
  $('#al-summary').textContent = describe(f);
  const path = `${location.host}/cal.ics?f=${encodeFilter(f)}`;
  $('#cal-apple').href = `webcal://${path}`;
  $('#cal-google').href = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent('webcal://' + path)}`;
  $('#cal-copy').dataset.url = `https://${path}`;
}

// ---------- 조건을 주소에 ----------
function writeURL() {
  const { f, w } = readUI(), q = $('#q').value.trim(), u = new URLSearchParams();
  if (f.cats.length === 1) u.set('c', f.cats[0]);
  if (w !== 'all') u.set('w', w);
  if (f.day) u.set('d', f.day); if (f.night) u.set('n', '1'); if (f.free) u.set('fr', '1'); if (q) u.set('q', q);
  const str = u.toString(); history.replaceState(null, '', str ? `?${str}` : location.pathname);
}
function readURL() {
  const u = new URLSearchParams(location.search); if (![...u.keys()].length) return false;
  const c = u.get('c'); $$('input[name=cat]').forEach(i => i.checked = !c || i.value === c);
  const w = u.get('w'); if (w && [...$('#where').options].some(o => o.value === w)) $('#where').value = w;
  const d = u.get('d') || ''; const r = $(`input[name=day][value="${d}"]`); if (r) r.checked = true;
  $('#night').checked = u.get('n') === '1'; $('#free').checked = u.get('fr') === '1'; $('#q').value = (u.get('q') || '').slice(0, 40);
  return true;
}

// ---------- 푸시 ----------
const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const b64 = (s) => { const p = '='.repeat((4 - s.length % 4) % 4), r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, c => c.charCodeAt(0)); };
const msg = (t, ok) => { $('#push-msg').className = 'msg' + (ok ? ' ok' : ''); $('#push-msg').textContent = t; };

function pushUI() {
  $('#push-on').hidden = !!sub; $('#push-state').hidden = !sub;
  if (sub) $('#push-state').innerHTML = '알림 켜짐. 조건을 바꾸면 바로 반영돼요. <button type="button" id="push-test">시험 알림</button> · <button type="button" id="push-off">끄기</button>';
  $('#ios-hint').hidden = !(isIOS && !standalone && !sub);
  $('#dock').classList.toggle('on', !!sub); $('#dock-btn').textContent = sub ? '알림 켜짐' : '알림 켜기';
}
async function pushOn() {
  msg('');
  if (!canPush) { $('#alerts').scrollIntoView({ behavior: 'smooth' }); return msg(isIOS ? '아이폰은 홈 화면에 추가한 뒤 그 아이콘으로 열어야 켤 수 있어요. 캘린더는 바로 돼요.' : '이 브라우저는 알림을 못 받아요. 캘린더에 넣기를 써 주세요.'); }
  const btn = $('#push-on'); btn.disabled = true;
  try {
    if (await Notification.requestPermission() !== 'granted') return msg('알림이 막혀 있어요. 브라우저 설정에서 이 사이트 알림을 허용해 주세요.');
    const { vapid } = await fetch('/api/config').then(r => r.json());
    if (!vapid) return msg('알림 서버 준비 중이에요. 캘린더를 먼저 써 주세요.');
    const reg = await navigator.serviceWorker.ready;
    const ps = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(vapid) });
    const r = await fetch('/api/subs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sub: ps.toJSON(), filter: readUI().f }) });
    const j = await r.json();
    if (!r.ok) return msg(j.error || '알림을 켜지 못했어요.');
    sub = { id: j.id, token: j.token }; LS.set('sub', sub);
    reg.showNotification('오픈콜 알림이 켜졌어요', { body: describe(readUI().f), icon: '/icon-192.png', tag: 'hello' });
    pushUI();
  } catch (e) { msg('알림을 켜지 못했어요. 잠시 뒤 다시 해 주세요.'); console.error(e); }
  finally { btn.disabled = false; }
}
async function pushOff() {
  try {
    if (sub) await fetch(`/api/subs/${sub.id}`, { method: 'DELETE', headers: { 'x-token': sub.token } });
    const reg = await navigator.serviceWorker.ready; const ps = await reg.pushManager.getSubscription(); if (ps) await ps.unsubscribe();
  } catch (e) { console.error(e); }
  sub = null; localStorage.removeItem('sub'); pushUI(); msg('알림을 끄고 저장된 정보도 지웠어요.', true);
}
let saveT;
function saveFilter() {
  const { f, w } = readUI();
  LS.set('filter', { f, w });
  if (!sub) return;
  clearTimeout(saveT);
  saveT = setTimeout(async () => {
    const r = await fetch(`/api/subs/${sub.id}`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-token': sub.token }, body: JSON.stringify({ filter: f }) }).catch(() => null);
    if (r && r.status === 404) { sub = null; localStorage.removeItem('sub'); pushUI(); msg('알림이 꺼져 있었어요. 다시 켜 주세요.'); }
  }, 800);
}

// ---------- 이벤트 ----------
$('#bar').addEventListener('change', (e) => {
  if (e.target.id === 'where' && e.target.value.startsWith('near:') && !here) {
    $('#fresh').innerHTML = '<i class="dot"></i>위치 확인 중';
    navigator.geolocation?.getCurrentPosition(p => {
      here = { x: +p.coords.longitude.toFixed(3), y: +p.coords.latitude.toFixed(3) }; LS.set('here', here); load(); saveFilter();
    }, () => { msg('위치 권한이 없어서 내 주변을 쓸 수 없어요. 구를 골라 주세요.'); $('#where').value = 'all'; load(); }, { timeout: 10000, maximumAge: 600000 });
  }
  showFac = 15; render(); saveFilter();
});
$('#q').addEventListener('input', () => { showFac = 15; render(); });
$('#star-only').addEventListener('change', () => { render(); saveFilter(); });
document.addEventListener('click', async (e) => {
  const s = e.target.closest('.star');
  if (s) {
    const id = s.dataset.id; stars.has(id) ? stars.delete(id) : stars.add(id); LS.set('stars', [...stars]);
    if (!stars.size) $('#star-only').checked = false;
    const open = $$('.fac[open] b').map(b => b.textContent); render();
    $$('.fac').forEach(d => { if (open.includes(d.querySelector('b').textContent)) d.open = true; }); saveFilter();
  }
  const act = e.target.closest('[data-act]');
  if (act) { const sv = byId(act.dataset.id); if (sv) { if (act.dataset.act === 'cal') calOne(sv); else if (act.dataset.act === 'wrong') tellAbout(sv); else flash(act, await shareSvc(sv)); } }
  if (e.target.id === 'view-share') flash(e.target, await shareIt('오픈콜', `서울 공공 ${describe(readUI().f).replace(' 조건으로 알려드려요.', '')} 접수 시간표`, location.href));
  if (e.target.id === 'push-test') { const reg = await navigator.serviceWorker.ready; reg.showNotification('시험 알림', { body: '이렇게 와요. 실제 알림은 조건에 맞는 곳이 열릴 때 와요.', icon: '/icon-192.png', tag: 'test' }); }
  if (e.target.id === 'more') { showFac += 30; render(); }
  if (e.target.id === 'push-off') pushOff();
  if (e.target.id === 'dock-btn') { if (sub) $('#alerts').scrollIntoView({ behavior: 'smooth' }); else pushOn(); }
  if (e.target.id === 'cal-copy') { await navigator.clipboard?.writeText(e.target.dataset.url).catch(() => {}); e.target.textContent = '복사됨'; setTimeout(() => e.target.textContent = '주소 복사', 1500); }
});
$('#push-on').addEventListener('click', pushOn);

// ---------- 건의함 ----------
let tellCtx = '';
function setCtx(t) {
  tellCtx = t; const c = $('#tell-ctx'); c.hidden = !t; c.querySelector('span').textContent = t ? '대상: ' + t : '';
}
function tellAbout(s) {
  $('#tell-form').kind.value = 'data';
  setCtx(`${place(s)} · ${short(s)} (${s.id})`.slice(0, 200));
  $('#tell').scrollIntoView({ behavior: 'smooth', block: 'start' });
  setTimeout(() => $('#tell-body').focus({ preventScroll: true }), 400);
}
$('#tell-ctx-x').addEventListener('click', () => setCtx(''));
$('#tell-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, m = $('#tell-msg'), b = $('#tell-send');
  const say = (t, err) => { m.textContent = t; m.className = err ? 'err' : ''; };
  const body = f.body.value.trim();
  if (body.length < 5) { say('내용을 5자 이상 적어 주세요.', true); f.body.focus(); return; }
  b.disabled = true; say('보내는 중…');
  try {
    const r = await fetch('/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: f.kind.value, body, contact: f.contact.value.trim(), website: f.website.value, ctx: tellCtx || `${location.pathname}${location.search}`.slice(0, 200) }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || '보내지 못했어요. 잠시 뒤 다시 해 주세요.');
    f.body.value = ''; setCtx('');
    say(f.contact.value ? '받았어요. 답장이 필요하면 적어 주신 메일로 연락드릴게요.' : '받았어요. 공개 목록에 10분 안에 올라가요.');
  } catch (err) { say(err.message, true); }
  finally { b.disabled = false; }
});

// ---------- 시작 ----------
const saved = LS.get('filter', null);
if (!readURL() && saved?.f) writeUI(normFilter(saved.f), saved.w);
syncTime().then(() => render());
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');
pushUI();
const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? '방금' : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.floor(m / 60)}시간 전` : `${Math.floor(m / 1440)}일 전`; };
async function load() {
  try {
    DATA = await fetch('/api/data').then(r => r.json());
    const m = DATA.meta, stale = m && Date.now() - m.fetchedAt > 3 * 3600e3;
    $('#fresh').className = 'sync' + (stale ? ' stale' : '');
    $('#fresh').innerHTML = m ? `<i class="dot"></i>서울시 데이터 ${ago(m.fetchedAt)} 확인${stale ? ' · 늦어지는 중' : ''}` : '<i class="dot"></i>데이터 준비 중';
  } catch { $('#fresh').innerHTML = '<i class="dot"></i>불러오지 못했어요'; }
  render();
}
load();
setInterval(load, 5 * 60e3);
