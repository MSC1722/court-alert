import { CATS, normFilter, matches, fmt, km, isOpen, isClosed, encodeFilter } from './core.js';

const AREAS = '강남구 강동구 강북구 강서구 관악구 광진구 구로구 금천구 노원구 도봉구 동대문구 동작구 마포구 서대문구 서초구 성동구 성북구 송파구 양천구 영등포구 용산구 은평구 종로구 중구 중랑구'.split(' ');
const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => localStorage.setItem(k, JSON.stringify(v)) };

let DATA = { rows: [], meta: null, reopen30: {} };
let here = LS.get('here', null);          // {x,y} 이 기기에만 저장
let stars = new Set(LS.get('stars', []));
let sub = LS.get('sub', null);            // {id, token}

$('#areas-box').innerHTML = AREAS.map(a => `<label><input type="checkbox" name="area" value="${a}"><span>${a}</span></label>`).join('');

// ---------- 조건 ----------
function readUI() {
  const where = $('input[name=where]:checked').value;
  const f = {
    cats: $$('input[name=cat]:checked').map(i => i.value),
    areas: where === 'areas' ? $$('input[name=area]:checked').map(i => i.value) : [],
    near: where === 'near' && here ? { x: here.x, y: here.y, km: +$('#km').value } : null,
    day: $('input[name=day]:checked').value, night: $('#night').checked, free: $('#free').checked,
    ids: $('#star-only').checked ? [...stars] : []
  };
  return { f: normFilter(f), where };
}
function writeUI(f, where) {
  $$('input[name=cat]').forEach(i => i.checked = f.cats.includes(i.value));
  $(`input[name=where][value=${where || 'all'}]`).checked = true;
  $$('input[name=area]').forEach(i => i.checked = f.areas.includes(i.value));
  if (f.near) $('#km').value = String(f.near.km);
  $(`input[name=day][value="${f.day}"]`).checked = true;
  $('#night').checked = f.night; $('#free').checked = f.free;
  $('#star-only').checked = f.ids.length > 0;
}

// ---------- 목록 ----------
const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? '방금' : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.floor(m / 60)}시간 전` : `${Math.floor(m / 1440)}일 전`; };
const until = (t) => { const m = Math.round((t - Date.now()) / 60000); return m < 60 ? `${m}분 뒤` : m < 1440 ? `${Math.floor(m / 60)}시간 ${m % 60}분 뒤` : `${Math.floor(m / 1440)}일 뒤`; };

function item(s, f) {
  const dist = here && s.x ? ` · ${km(here.x, here.y, s.x, s.y).toFixed(1)}km` : '';
  const st = isOpen(s) ? 'open' : isClosed(s) ? 'closed' : 'wait';
  const when = s.rb && s.rb > Date.now() ? `<b>${fmt(s.rb)}</b> 접수 시작 <span class="soon">${until(s.rb)}</span>`
    : s.re && s.re > Date.now() ? `접수 마감 ${fmt(s.re)}` : '';
  const r30 = DATA.reopen30[s.id] ? `<span class="tag hot" title="최근 30일 동안 마감 후 다시 접수중이 된 횟수">최근 30일 재오픈 ${DATA.reopen30[s.id]}회</span>` : '';
  const starred = stars.has(s.id);
  return `<li class="item">
    <div class="top"><span class="st ${st}">${esc(s.status || '상태 없음')}</span><span class="tag">${CATS[s.cat]}</span>${s.day !== 'any' ? `<span class="tag">${s.day === 'weekday' ? '평일' : '주말'}</span>` : ''}${s.night ? '<span class="tag">야간</span>' : ''}<span class="tag">${esc(s.pay)}</span>${r30}</div>
    <h3>${esc(s.name)}</h3>
    <p class="meta">${esc(s.area)} · ${esc(s.place)}${dist}${s.vmin ? ` · 운영 ${esc(s.vmin)}~${esc(s.vmax)}` : ''}</p>
    ${when ? `<p class="when">${when}</p>` : ''}
    <div class="acts"><a class="btn small" href="${esc(s.url)}" target="_blank" rel="noopener">예약 페이지</a>
    <button class="star" data-id="${esc(s.id)}" aria-pressed="${starred}" aria-label="${starred ? '별표 빼기' : '별표하기'}">${starred ? '★' : '☆'}</button></div>
  </li>`;
}

function render() {
  const { f } = readUI();
  const q = $('#q').value.trim().toLowerCase();
  const all = DATA.rows.filter(s => matches(s, { ...f, ids: [] }) && (!q || `${s.name} ${s.place} ${s.area}`.toLowerCase().includes(q)));
  const now = Date.now();
  const soon = all.filter(s => s.rb && s.rb > now && !isClosed(s)).sort((a, b) => a.rb - b.rb);
  const open = all.filter(s => isOpen(s) && !(s.rb > now)).sort((a, b) => (a.re || 9e15) - (b.re || 9e15));
  const rest = all.filter(s => !soon.includes(s) && !open.includes(s));
  if (f.near && here) for (const g of [open, rest]) g.sort((a, b) => km(here.x, here.y, a.x || 0, a.y || 0) - km(here.x, here.y, b.x || 0, b.y || 0));
  $('#count').textContent = `${all.length}곳`;
  const sec = (t, list, n = 60) => list.length ? `<h3 class="gh">${t} <small>${list.length}</small></h3><ul class="items">${list.slice(0, n).map(s => item(s, f)).join('')}</ul>${list.length > n ? `<p class="note">${list.length - n}곳 더 있어요. 조건을 좁혀 보세요.</p>` : ''}` : '';
  $('#groups').innerHTML = !DATA.rows.length ? '<p class="empty">아직 데이터가 없어요. 잠시 후 다시 열어 주세요.</p>'
    : all.length ? sec('곧 접수 시작', soon) + sec('지금 접수중', open) + sec('마감·기타', rest, 20)
    : '<p class="empty">조건에 맞는 곳이 없어요. 지역이나 요일 조건을 넓혀 보세요.</p>';
  $('#scope').hidden = stars.size === 0;
  $('#star-n').textContent = stars.size;
  updateCal(f);
}

function updateCal(f) {
  const path = `${location.host}/cal.ics?f=${encodeFilter(f)}`;
  $('#cal-apple').href = `webcal://${path}`;
  $('#cal-google').href = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent('webcal://' + path)}`;
  $('#cal-copy').dataset.url = `https://${path}`;
}

// ---------- 푸시 ----------
const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const b64 = (s) => { const p = '='.repeat((4 - s.length % 4) % 4), r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, c => c.charCodeAt(0)); };
const msg = (t, cls = 'bad') => { $('#push-msg').className = t ? cls : ''; $('#push-msg').textContent = t; };

function pushUI() {
  $('#push-on').hidden = !!sub;
  $('#push-state').hidden = !sub;
  if (sub) $('#push-state').innerHTML = '알림이 켜져 있어요. 조건을 바꾸면 자동 저장돼요. <button class="link" id="push-off">알림 끄기</button>';
  $('#ios-hint').hidden = !(isIOS && !standalone && !sub);
}

async function pushOn() {
  msg('');
  if (!canPush) return msg(isIOS ? '아이폰은 홈 화면에 추가한 뒤 그 아이콘으로 열어야 알림을 켤 수 있어요. 아래 캘린더로 받기는 바로 쓸 수 있어요.' : '이 브라우저는 알림을 지원하지 않아요. 캘린더로 받기를 이용해 주세요.');
  const btn = $('#push-on'); btn.disabled = true;
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return msg('알림이 허용되지 않았어요. 브라우저 설정에서 이 사이트의 알림을 허용해 주세요.');
    const { vapid } = await fetch('/api/config').then(r => r.json());
    if (!vapid) return msg('알림 서버 준비 중이에요. 캘린더로 받기를 먼저 이용해 주세요.');
    const reg = await navigator.serviceWorker.ready;
    const ps = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(vapid) });
    const r = await fetch('/api/subs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sub: ps.toJSON(), filter: readUI().f }) });
    const j = await r.json();
    if (!r.ok) return msg(j.error || '알림을 켜지 못했어요.');
    sub = { id: j.id, token: j.token }; LS.set('sub', sub);
    reg.showNotification('오픈콜 알림이 켜졌어요', { body: '조건에 맞는 곳이 열리면 이렇게 알려드릴게요.', icon: '/icon-192.png', tag: 'hello' });
    pushUI();
  } catch (e) { msg('알림을 켜지 못했어요. 잠시 후 다시 시도해 주세요.'); console.error(e); }
  finally { btn.disabled = false; }
}

async function pushOff() {
  try {
    if (sub) await fetch(`/api/subs/${sub.id}`, { method: 'DELETE', headers: { 'x-token': sub.token } });
    const reg = await navigator.serviceWorker.ready; const ps = await reg.pushManager.getSubscription(); if (ps) await ps.unsubscribe();
  } catch (e) { console.error(e); }
  sub = null; localStorage.removeItem('sub'); pushUI(); msg('알림을 껐고 저장된 알림 주소도 지웠어요.', 'ok');
}

let saveT;
function saveFilter() {
  const { f, where } = readUI();
  LS.set('filter', { f, where });
  if (!sub) return;
  clearTimeout(saveT);
  saveT = setTimeout(async () => {
    const r = await fetch(`/api/subs/${sub.id}`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-token': sub.token }, body: JSON.stringify({ filter: f }) }).catch(() => null);
    if (r && r.status === 404) { sub = null; localStorage.removeItem('sub'); pushUI(); msg('알림이 꺼져 있었어요. 다시 켜 주세요.'); }
  }, 800);
}

// ---------- 이벤트 ----------
document.addEventListener('change', async (e) => {
  if (e.target.name === 'where') {
    $('#near-box').hidden = e.target.value !== 'near'; $('#areas-box').hidden = e.target.value !== 'areas';
    if (e.target.value === 'near' && !here) {
      $('#near-note').textContent = '위치를 확인하는 중…';
      navigator.geolocation?.getCurrentPosition(p => {
        here = { x: +p.coords.longitude.toFixed(3), y: +p.coords.latitude.toFixed(3) }; LS.set('here', here);
        $('#near-note').textContent = '위치는 이 기기에서만 쓰고, 알림을 켜면 1km 단위로 줄여서 저장해요.'; render(); saveFilter();
      }, () => { $('#near-note').textContent = '위치 권한이 없어 쓸 수 없어요. 구 고르기를 이용해 주세요.'; }, { timeout: 10000, maximumAge: 600000 });
    }
  }
  if (e.target.closest('.filters') || e.target.id === 'star-only') { render(); saveFilter(); }
});
$('#q').addEventListener('input', render);
document.addEventListener('click', async (e) => {
  const st = e.target.closest('.star');
  if (st) { const id = st.dataset.id; stars.has(id) ? stars.delete(id) : stars.add(id); LS.set('stars', [...stars]); if (!stars.size) $('#star-only').checked = false; render(); saveFilter(); }
  if (e.target.id === 'push-off') pushOff();
  if (e.target.id === 'cal-copy') { await navigator.clipboard?.writeText(e.target.dataset.url).catch(() => {}); e.target.textContent = '복사했어요'; setTimeout(() => e.target.textContent = '주소 복사', 1500); }
});
$('#push-on').addEventListener('click', pushOn);

// ---------- 시작 ----------
const saved = LS.get('filter', null);
if (saved) { writeUI(normFilter(saved.f), saved.where); $('#near-box').hidden = saved.where !== 'near'; $('#areas-box').hidden = saved.where !== 'areas'; }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');
pushUI();
async function load() {
  try {
    DATA = await fetch('/api/data').then(r => r.json());
    const m = DATA.meta, n = DATA.rows.reduce((a, s) => (a[s.cat] = (a[s.cat] || 0) + 1, a), {});
    const stale = m && Date.now() - m.fetchedAt > 3 * 3600e3;
    $('#fresh').className = 'fresh' + (stale ? ' stale' : '');
    $('#fresh').textContent = m ? `서울시 데이터 마지막 확인 ${ago(m.fetchedAt)} · 테니스장 ${n.tennis || 0}건 · 캠핑장 ${n.camp || 0}건${stale ? ' · 확인이 늦어지고 있어요' : ''}` : '아직 서울시 데이터를 받지 못했어요.';
  } catch { $('#fresh').textContent = '데이터를 불러오지 못했어요. 새로고침해 주세요.'; }
  render();
}
load();
setInterval(load, 5 * 60e3);
