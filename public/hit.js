// 방문 단계 기록: 어디까지 쓰고 나가는지 보기 위한 숫자만 센다.
// 쿠키·IP·입력 내용은 보내지 않는다. 한 번 들어온 동안(탭 하나) 같은 단계는 한 번만 센다.
// 쓰는 곳: 오픈콜(data-site="oc"), 비행보상(data-site="bb", 다른 주소에서 이 파일을 불러감)
(() => {
  const me = document.currentScript;
  const site = (me && me.dataset.site) || 'oc';
  const api = (me && me.src ? new URL(me.src).origin : location.origin) + '/api/hit';
  if (navigator.webdriver || /bot|crawl|spider|preview|lighthouse/i.test(navigator.userAgent)) return;
  const ss = (() => { try { return sessionStorage; } catch { return null; } })();
  const ls = (() => { try { return localStorage; } catch { return null; } })();
  const K = 'tk-' + site;
  let st; try { st = JSON.parse(ss?.getItem(K) || 'null'); } catch { st = null; }
  const fresh = !st;
  if (fresh) {
    // 어디서 왔나: ?from=카페이름 이 있으면 그것, 없으면 앞 페이지 도메인
    const u = new URLSearchParams(location.search);
    let src = (u.get('from') || u.get('utm_source') || '').toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 30);
    if (src) src = 'from:' + src;
    else { try { const h = new URL(document.referrer).hostname.replace(/^www\.|^m\./, ''); if (h && h !== location.hostname) src = h; } catch {} }
    if (!src && (matchMedia('(display-mode: standalone)').matches || navigator.standalone)) src = '홈화면앱';
    st = { src: src || '직접', done: {} };
  }
  const q = [];
  let timer, pv = true;
  const flush = () => {
    clearTimeout(timer);
    if (!q.length && !pv) return;
    const body = JSON.stringify({ s: site, src: st.src, p: pv ? location.pathname : undefined, e: q.splice(0) });
    pv = false;
    try { navigator.sendBeacon ? navigator.sendBeacon(api, body) : fetch(api, { method: 'POST', body, keepalive: true }); } catch {}
  };
  const tk = (step) => {
    if (!/^[a-z0-9_]{1,24}$/.test(step) || st.done[step]) return;
    st.done[step] = 1; try { ss?.setItem(K, JSON.stringify(st)); } catch {}
    q.push(step); clearTimeout(timer); timer = setTimeout(flush, 800);
  };
  window.tk = tk;
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });

  // 페이지 보기 수는 매번, 방문은 처음 한 번
  if (fresh) {
    tk('visit');
    const seen = ls?.getItem('tk-seen-' + site);
    if (!seen) { tk('new_visitor'); try { ls?.setItem('tk-seen-' + site, '1'); } catch {} }
  }
  timer = setTimeout(flush, 800);

  // 공통: 30초 이상 머묾, 스크롤 깊이
  setTimeout(() => document.visibilityState === 'visible' && tk('stay30'), 30000);
  addEventListener('scroll', () => {
    const r = (scrollY + innerHeight) / document.documentElement.scrollHeight;
    if (r > 0.5) tk('scroll50'); if (r > 0.9) tk('scroll90');
  }, { passive: true });

  const $ = (s) => document.querySelector(s);
  const on = (type, sel, step) => document.addEventListener(type, (e) => { const t = e.target.closest?.(sel); if (t) tk(typeof step === 'function' ? step(t) : step); }, true);
  // 숨김이 풀리면(화면에 나타나면) 기록
  const shown = (sel, step) => { const el = $(sel); if (!el) return; new MutationObserver(() => { if (!el.hidden) tk(step); }).observe(el, { attributes: true, attributeFilter: ['hidden'] }); };
  // 글자가 생기면 기록 (오류 문구 등)
  const texted = (sel, fn) => { const el = $(sel); if (!el) return; new MutationObserver(() => { const s = fn(el.textContent.trim(), el); if (s) tk(s); }).observe(el, { childList: true, characterData: true, subtree: true }); };
  // 랜딩 페이지 버튼: <a data-tk="lp_cta">
  on('click', '[data-tk]', (t) => t.dataset.tk);

  const setup = () => {
    if (site === 'oc') {
      on('change', '#bar', 'filter'); on('input', '#q', 'filter');
      on('click', '#push-on, #dock-btn', 'push_try');
      shown('#push-state', 'push_ok');
      texted('#push-msg', (t, el) => t && !el.classList.contains('ok') ? 'push_fail' : '');
      on('click', 'a[href*="yeyak.seoul.go.kr"]', 'book');
      on('click', '#cal-apple, #cal-google, #cal-copy', 'calendar');
      on('click', '#view-share, [data-share], .share', 'share');
      on('submit', '#tell-form', 'feedback');
    }
    if (site === 'bb') {
      on('click', 'a[href="#now"]', 'now_open');
      on('click', '#nowGo', 'now_go');
      texted('#nowErr', (t) => t ? 'now_err' : '');
      shown('#nowOut', 'now_ok');
      on('click', '#nHub button, #nNext', 'now_step');
      on('click', '#nCopy, #nBig', 'now_staff');
      on('click', '#nFlights a, #nStays a, #nStayLinks a', 'now_link');
      on('click', '#nShare', 'now_share');
      on('click', '#nToClaim', 'now_to_claim');
      on('click', 'a[href="#f"]', 'claim_open');
      on('click', '#f', 'claim_start'); on('input', '#f', 'claim_start');
      texted('#wPos', (t) => { const m = /^(\d+)/.exec(t); if (m && +m[1] > 1) { tk('claim_start'); return 'w' + m[1]; } return ''; });
      texted('#err', (t) => { if (!t) return ''; const m = /^(\d+)/.exec($('#wPos')?.textContent || ''); return 'claim_err' + (m ? m[1] : ''); });
      shown('#result', 'result');
      on('click', '#summary a[href="#letter"]', 'letter_open');
      on('input', '#lf', 'letter_fill');
      on('click', '#copy, #dl, #print', 'letter_out');
      on('click', '#claimLinks a', 'claim_link');
      on('click', '#ics', 'sent_reminder');
      on('click', '#install', 'install');
      on('submit', '#fbForm', 'feedback');
      on('click', 'a[href^="/guide/"], a[href^="guide/"]', 'guide_click');
    }
  };
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', setup) : setup();
})();
