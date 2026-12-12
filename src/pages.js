// 검색으로 들어오는 사람을 위한 페이지(캠핑장, 구별 테니스장), 사이트맵, 방문 단계 기록과 통계 화면
import { fmt, isOpen, isFull } from '../public/core.js';

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kstDay = (t = Date.now()) => new Date(t + 9 * 3600e3).toISOString().slice(0, 10);
const html = (body, status = 200, cache = 'public, max-age=600') => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': cache } });

// ---------- 방문 단계 기록 ----------
const SITES = { oc: null, bb: 'bihaeng-bosang.pages.dev' };
export async function hit(req, env, url) {
  if (/bot|crawl|spider|preview/i.test(req.headers.get('user-agent') || '')) return new Response(null, { status: 204 });
  let b; try { b = JSON.parse((await req.text()).slice(0, 2000)); } catch { return new Response(null, { status: 400 }); }
  const site = b && Object.hasOwn(SITES, b.s) ? b.s : null;
  if (!site) return new Response(null, { status: 400 });
  // 다른 사이트 이름으로 마구 보내는 것 막기: 보낸 곳 주소 확인
  const origin = (() => { try { return new URL(req.headers.get('origin') || req.headers.get('referer') || '').hostname; } catch { return ''; } })();
  const want = SITES[site] || url.hostname;
  if (origin && origin !== want && !/^(localhost|127\.0\.0\.1)$/.test(origin)) return new Response(null, { status: 403 });
  const day = kstDay();
  const src = /^[\w.:가-힣-]{1,40}$/.test(b.src || '') ? b.src : '기타';
  const steps = (Array.isArray(b.e) ? b.e : []).filter((s) => /^[a-z0-9_]{1,24}$/.test(s)).slice(0, 12);
  const st = steps.map((s) => env.DB.prepare('INSERT INTO hit_steps(day,site,step,src,n) VALUES(?,?,?,?,1) ON CONFLICT(day,site,step,src) DO UPDATE SET n=n+1').bind(day, site, s, src));
  if (typeof b.p === 'string') {
    let p = b.p.slice(0, 80); try { p = decodeURIComponent(p); } catch {}
    if (!/^\/[\w\-./가-힣]*$/.test(p)) p = '/기타';
    st.push(env.DB.prepare('INSERT INTO hit_pages(day,site,path,n) VALUES(?,?,?,1) ON CONFLICT(day,site,path) DO UPDATE SET n=n+1').bind(day, site, p));
  }
  if (st.length) await env.DB.batch(st);
  return new Response(null, { status: 204, headers: { 'access-control-allow-origin': '*' } });
}

// ---------- 통계 화면 ----------
const NAMES = {
  visit: '들어옴', new_visitor: '처음 온 사람', stay30: '30초 넘게 머묾', scroll50: '화면 절반까지 내림', scroll90: '끝까지 내림',
  filter: '조건 바꿈', push_try: '알림 켜기 누름', push_ok: '알림 켜기 성공', push_fail: '알림 켜기 실패', book: '예약 페이지로 감',
  calendar: '캘린더 넣기 누름', share: '공유 누름', feedback: '건의 보냄', lp_cta: '안내 페이지에서 알림 버튼 누름',
  now_open: '"공항에 있어요" 누름', now_go: '"지금 할 일 보기" 누름', now_err: '공항 입력 오류', now_ok: '할 일 화면 나옴', now_step: '할 일 항목 넘겨 봄',
  now_staff: '직원용 요청문 씀', now_link: '대체편·숙소 링크 누름', now_share: '가족에게 보냄', now_to_claim: '공항→청구로 이어감',
  claim_open: '"이미 도착했어요" 누름', claim_start: '계산 입력 시작', w2: '2단계(여정)', w3: '3단계(지연 시간)', w4: '4단계(사유·운임)',
  claim_err1: '1단계 입력 오류', claim_err2: '2단계 입력 오류', claim_err3: '3단계 입력 오류', claim_err4: '4단계 입력 오류',
  result: '보상 결과 봄', letter_open: '"청구서 만들기" 누름', letter_fill: '청구서 칸 채우기 시작', letter_out: '청구서 복사·저장·인쇄',
  claim_link: '항공사 청구 링크 누름', sent_reminder: '답장 기한 달력에 넣음', install: '홈 화면에 추가', guide_click: '안내 글 누름'
};
const FUNNELS = {
  oc: [['알림까지 가는 길', ['visit', 'stay30', 'filter', 'push_try', 'push_ok']], ['예약하러 가는 길', ['visit', 'book']]],
  bb: [['보상 청구 흐름', ['visit', 'claim_start', 'w2', 'w3', 'w4', 'result', 'letter_fill', 'letter_out', 'sent_reminder']],
    ['공항 모드 흐름', ['visit', 'now_go', 'now_ok', 'now_step', 'now_staff']]]
};
const GOAL = { oc: 'push_ok', bb: 'result' };
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);

export async function stats(env, url) {
  const site = url.searchParams.get('s') === 'bb' ? 'bb' : 'oc';
  const days = [1, 7, 30, 90].includes(+url.searchParams.get('d')) ? +url.searchParams.get('d') : 7;
  const since = kstDay(Date.now() - (days - 1) * 86400e3);
  const q = (sql, ...a) => env.DB.prepare(sql).bind(...a).all().then((r) => r.results);
  const [steps, bySrc, daily, pages] = await Promise.all([
    q('SELECT step, SUM(n) n FROM hit_steps WHERE site=? AND day>=? GROUP BY step', site, since),
    q("SELECT src, SUM(CASE WHEN step='visit' THEN n ELSE 0 END) v, SUM(CASE WHEN step=? THEN n ELSE 0 END) g, SUM(CASE WHEN step='stay30' THEN n ELSE 0 END) s FROM hit_steps WHERE site=? AND day>=? GROUP BY src ORDER BY v DESC LIMIT 30", GOAL[site], site, since),
    q("SELECT day, SUM(CASE WHEN step='visit' THEN n ELSE 0 END) v, SUM(CASE WHEN step='new_visitor' THEN n ELSE 0 END) nv, SUM(CASE WHEN step=? THEN n ELSE 0 END) g FROM hit_steps WHERE site=? AND day>=? GROUP BY day ORDER BY day DESC", GOAL[site], site, since),
    q('SELECT path, SUM(n) n FROM hit_pages WHERE site=? AND day>=? GROUP BY path ORDER BY n DESC LIMIT 20', site, since)
  ]);
  const S = Object.fromEntries(steps.map((r) => [r.step, r.n]));
  const visits = S.visit || 0;
  let subs = null;
  if (site === 'oc') subs = await env.DB.prepare('SELECT COUNT(*) n, SUM(CASE WHEN created > ? THEN 1 ELSE 0 END) recent FROM subs').bind(Date.now() - days * 86400e3).first();

  const funnel = ([title, list]) => {
    let worst = null;
    const rows = list.map((k, i) => {
      const n = S[k] || 0, prev = i ? S[list[i - 1]] || 0 : n;
      const keep = i ? Math.min(100, pct(n, prev)) : 100, drop = i ? Math.max(0, 100 - keep) : 0;
      if (i && prev >= 5 && (!worst || drop > worst.drop)) worst = { k, drop, from: list[i - 1] };
      return { k, n, keep, drop, ofAll: pct(n, visits) };
    });
    return `<section class="fn"><h2>${esc(title)}</h2>
      ${worst ? `<p class="worst">가장 많이 빠지는 곳: <b>${esc(NAMES[worst.from] || worst.from)} → ${esc(NAMES[worst.k] || worst.k)}</b>, 여기서 ${worst.drop}%가 나가요.</p>` : '<p class="muted">아직 숫자가 적어요. 한 단계에 5명 넘게 모이면 어디서 빠지는지 표시해요.</p>'}
      <table><thead><tr><th>단계</th><th class="r">사람</th><th class="r">처음 대비</th><th class="r">바로 앞 대비</th><th class="r">여기서 나감</th></tr></thead><tbody>
      ${rows.map((r, i) => `<tr${worst && worst.k === r.k ? ' class="bad"' : ''}><td>${i + 1}. ${esc(NAMES[r.k] || r.k)}<div class="barw"><i style="width:${Math.min(100, r.ofAll)}%"></i></div></td><td class="r num">${r.n}</td><td class="r num">${r.ofAll}%</td><td class="r num">${i ? r.keep + '%' : ''}</td><td class="r num">${i ? r.drop + '%' : ''}</td></tr>`).join('')}
      </tbody></table></section>`;
  };
  const others = Object.keys(S).filter((k) => !FUNNELS[site].some(([, l]) => l.includes(k))).sort((a, b) => S[b] - S[a]);
  const tab = (s, d, label) => `<a href="?s=${s}&d=${d}"${s === site && d === days ? ' aria-current="page"' : ''}>${label}</a>`;
  const body = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>방문 통계 · ${site === 'oc' ? '오픈콜' : '비행보상'}</title><link rel="stylesheet" href="/style.css?v=6">
<style>main{max-width:860px;padding-bottom:60px}h1{font-size:22px;margin:18px 0 4px}.tabs{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0}.tabs a{border:1px solid var(--ink);border-radius:4px;padding:5px 10px;color:var(--ink);text-decoration:none;font-size:14px}.tabs a[aria-current]{background:var(--ink);color:#fff}
.kpi{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:14px 0}.kpi div{background:#fff;border:1px solid var(--line);border-radius:6px;padding:10px 12px}.kpi b{display:block;font-size:26px;font-variant-numeric:tabular-nums}.kpi span{font-size:13px;color:var(--mute)}
table{width:100%;border-collapse:collapse;background:#fff;font-size:14px}th,td{border-bottom:1px solid var(--line2);padding:7px 8px;text-align:left;vertical-align:top}th{font-size:12px;color:var(--mute);font-weight:600}.r{text-align:right}tr.bad td{background:#fff1ec}
.barw{height:5px;background:var(--line2);border-radius:3px;margin-top:4px}.barw i{display:block;height:100%;background:var(--court);border-radius:3px}h2{font-size:17px;margin:26px 0 6px}.worst{color:var(--clay);margin:4px 0 8px}.note{font-size:13px;color:var(--mute)}</style></head>
<body><main><h1>방문 통계</h1><p class="note">한 번 들어온 것(탭 하나)을 한 명으로 세요. 같은 사람이 다른 날 다시 오면 또 세요. 이름·IP·입력 내용은 모으지 않아요. 날짜는 한국 시각.</p>
<nav class="tabs">${tab('oc', days, '오픈콜')}${tab('bb', days, '비행보상')}</nav>
<nav class="tabs">${tab(site, 1, '오늘')}${tab(site, 7, '7일')}${tab(site, 30, '30일')}${tab(site, 90, '90일')}</nav>
<div class="kpi"><div><b>${visits}</b><span>들어온 사람</span></div><div><b>${pct(S.new_visitor || 0, visits)}%</b><span>처음 온 사람 비율</span></div><div><b>${pct(visits - (S.stay30 || 0), visits)}%</b><span>30초 안에 나간 비율</span></div>
<div><b>${S[GOAL[site]] || 0}</b><span>${esc(NAMES[GOAL[site]])}</span></div>${subs ? `<div><b>${subs.n}</b><span>지금 알림 받는 사람 (기간 중 새로 ${subs.recent || 0})</span></div>` : ''}</div>
${FUNNELS[site].map(funnel).join('')}
<h2>어디서 왔나</h2><p class="note">카페·블로그에 올리는 링크 끝에 <code>?from=이름</code>을 붙이면 (예: <code>?from=campcafe</code>) 여기 따로 나와요.</p>
<table><thead><tr><th>들어온 곳</th><th class="r">사람</th><th class="r">30초 넘게 머묾</th><th class="r">${esc(NAMES[GOAL[site]])}</th></tr></thead><tbody>
${bySrc.map((r) => `<tr><td>${esc(r.src)}</td><td class="r num">${r.v}</td><td class="r num">${pct(r.s, r.v)}%</td><td class="r num">${r.g} (${pct(r.g, r.v)}%)</td></tr>`).join('') || '<tr><td colspan="4" class="muted">아직 없어요</td></tr>'}</tbody></table>
<h2>날짜별</h2><table><thead><tr><th>날짜</th><th class="r">들어온 사람</th><th class="r">처음 온 사람</th><th class="r">${esc(NAMES[GOAL[site]])}</th></tr></thead><tbody>
${daily.map((r) => `<tr><td>${r.day}</td><td class="r num">${r.v}</td><td class="r num">${r.nv}</td><td class="r num">${r.g}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">아직 없어요</td></tr>'}</tbody></table>
<h2>많이 본 페이지</h2><table><thead><tr><th>주소</th><th class="r">본 횟수</th></tr></thead><tbody>
${pages.map((r) => `<tr><td>${esc(r.path)}</td><td class="r num">${r.n}</td></tr>`).join('') || '<tr><td colspan="2" class="muted">아직 없어요</td></tr>'}</tbody></table>
<h2>그 밖의 행동</h2><table><thead><tr><th>행동</th><th class="r">사람</th><th class="r">들어온 사람 대비</th></tr></thead><tbody>
${others.map((k) => `<tr><td>${esc(NAMES[k] || k)}</td><td class="r num">${S[k]}</td><td class="r num">${pct(S[k], visits)}%</td></tr>`).join('') || '<tr><td colspan="3" class="muted">아직 없어요</td></tr>'}</tbody></table>
</main></body></html>`;
  return html(body, 200, 'no-store');
}

// ---------- 검색용 페이지 ----------
const statusTag = (s) => `<span class="stt ${isOpen(s) ? 'on' : isFull(s) ? 'full' : 'off'}">${esc(s.status || '-')}</span>`;
function shell(url, { title, desc, path, h1, lead, body }) {
  const canon = url.origin + path;
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${esc(canon)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="오픈콜"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${esc(canon)}"><meta property="og:image" content="${url.origin}/og.png"><meta property="og:locale" content="ko_KR"><meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#f4f4f0"><meta name="color-scheme" content="only light"><link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/icon-180.png">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"><link rel="stylesheet" href="/style.css?v=6">
<style>.lp{max-width:860px}.lp h1{font-size:clamp(22px,4vw,30px);margin:10px 0 6px;letter-spacing:-.03em}.lp .lead{color:var(--mute);margin:0 0 16px}.lp h2{font-size:18px;margin:28px 0 8px}
.cta{display:inline-block;background:var(--ink);color:#fff;text-decoration:none;font-weight:700;border-radius:6px;padding:12px 18px;margin:6px 0 4px}.cta.alt{background:#fff;color:var(--ink);border:1px solid var(--ink)}
.lp table{width:100%;border-collapse:collapse;background:#fff;font-size:14px}.lp th,.lp td{border-bottom:1px solid var(--line2);padding:8px;text-align:left;vertical-align:top}.lp th{font-size:12px;color:var(--mute);font-weight:600}
.stt{font-size:12px;font-weight:700;border-radius:3px;padding:1px 6px;white-space:nowrap}.stt.on{background:#e3f4e8;color:#1f6b3d}.stt.full{background:#fde9e2;color:var(--clay)}.stt.off{background:var(--line2);color:var(--mute)}.lp td.when,.lp td.go{white-space:nowrap}
.areas{display:flex;flex-wrap:wrap;gap:6px;padding:0;list-style:none}.areas a{display:block;border:1px solid var(--line);background:#fff;border-radius:4px;padding:5px 10px;text-decoration:none;color:var(--ink);font-size:14px}
.lp details{background:#fff;border:1px solid var(--line2);border-radius:6px;padding:10px 12px;margin:6px 0}.lp summary{font-weight:700;cursor:pointer}.upd{font-size:13px;color:var(--mute)}</style>
<script src="/hit.js" data-site="oc" defer></script></head>
<body><header class="top"><a class="mark" href="/">오픈콜</a><a href="/camp">캠핑장</a><a href="/tennis">테니스장</a></header>
<main class="lp"><h1>${esc(h1)}</h1><p class="lead">${lead}</p>${body}
<h2>자주 묻는 것</h2>
<details><summary>오픈콜이 대신 예약해 주나요?</summary><p>아니요. 접수 시작 1시간 전, 마감됐던 자리가 다시 열릴 때 폰으로 알려 드리기만 해요. 예약은 서울시 공공서비스예약에서 직접 해요.</p></details>
<details><summary>가입이 필요한가요?</summary><p>필요 없어요. 이름·전화번호 없이 브라우저 알림만 켜면 돼요. 캘린더 구독으로 받아도 돼요.</p></details>
<details><summary>정보는 얼마나 자주 바뀌나요?</summary><p>서울시 열린데이터광장 데이터를 10분마다 확인해요. 정확한 시각과 남은 자리는 예약 페이지에서 꼭 다시 확인하세요.</p></details>
</main><footer><p>데이터: 서울 열린데이터광장 「서울시 공공서비스예약 정보」. 서울시 공식 서비스가 아니에요. 예약은 <a href="https://yeyak.seoul.go.kr/" rel="noopener">서울시 공공서비스예약</a>에서.</p><p><a href="/">오픈콜 처음 화면</a> · <a href="/privacy.html">개인정보 처리방침</a></p></footer></body></html>`;
}
function rowsTable(list, now) {
  const sorted = [...list].sort((a, b) => {
    const ka = a.rb && a.rb > now ? a.rb : 9e15 + (isOpen(a) ? 0 : 1), kb = b.rb && b.rb > now ? b.rb : 9e15 + (isOpen(b) ? 0 : 1);
    return ka - kb || a.name.localeCompare(b.name, 'ko');
  });
  return `<table><thead><tr><th>시설 · 회차</th><th>접수 시작</th><th>상태</th><th></th></tr></thead><tbody>${sorted.map((s) => `<tr><td><b>${esc(s.place || s.area)}</b><br>${esc(s.name)}${s.pay ? ` <span class="upd">· ${esc(s.pay)}</span>` : ''}</td><td class="num when">${s.rb ? esc(fmt(s.rb)) : '-'}${s.rb && s.rb > now ? '' : '<br><span class="upd">지난 일정</span>'}</td><td>${statusTag(s)}</td><td class="go"><a href="${esc(s.url)}" rel="noopener" target="_blank">예약</a></td></tr>`).join('')}</tbody></table>`;
}
const updated = (meta) => meta?.ingestedAt ? `<p class="upd">서울시 데이터 마지막 확인: ${esc(fmt(meta.ingestedAt))}</p>` : '';

export async function landing(env, url, snap, meta) {
  const p = decodeURIComponent(url.pathname).replace(/\/$/, '') || '/';
  const now = Date.now();
  const tennis = snap.filter((s) => s.cat === 'tennis'), camp = snap.filter((s) => s.cat === 'camp');
  const areas = [...new Set(tennis.map((s) => s.area).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
  const areaList = `<ul class="areas">${areas.map((a) => `<li><a href="/tennis/${encodeURIComponent(a)}">${esc(a)} <span class="upd">${tennis.filter((s) => s.area === a).length}</span></a></li>`).join('')}</ul>`;

  if (p === '/camp') {
    const places = [...new Set(camp.map((s) => s.place || s.name))];
    const next = camp.filter((s) => s.rb && s.rb > now).sort((a, b) => a.rb - b.rb)[0];
    return html(shell(url, {
      title: '서울 캠핑장 예약 오픈일 · 난지캠핑장 접수 시간표 | 오픈콜', path: '/camp',
      desc: `난지캠핑장 등 서울시 공공 캠핑장 ${camp.length}개 회차의 예약 접수 시작 시각과 지금 상태. ${next ? `다음 접수: ${fmt(next.rb)} ${next.place || ''}.` : ''} 열리기 1시간 전 폰으로 알려 드려요.`,
      h1: '서울 캠핑장 예약 오픈일', lead: `서울시 공공서비스예약에 올라온 캠핑장 ${places.length}곳(${places.map(esc).join(', ')})의 접수 시작 시각이에요. ${next ? `<b>다음 접수는 ${esc(fmt(next.rb))}, ${esc(next.place || next.name)}</b>이에요.` : ''}`,
      body: `<a class="cta" data-tk="lp_cta" href="/?c=camp">캠핑장 열리면 알림 받기</a> <a class="cta alt" href="/?c=camp#alerts">캘린더에 넣기</a>${updated(meta)}
<h2>캠핑장 접수 일정</h2>${rowsTable(camp, now)}
<h2>예약 잘 잡는 법</h2><p>난지캠핑장처럼 인기 있는 곳은 접수가 열리고 몇 분 안에 주말 자리가 찹니다. 접수 10분 전에 미리 로그인해 두고, 원하는 날짜를 2~3개 정해 두세요. 오픈콜은 접수 1시간 전과, 마감됐던 회차에 취소가 나서 다시 접수중이 될 때 알려 드려요.</p>
<h2>테니스장도 찾나요?</h2>${areaList}`
    }));
  }
  if (p === '/tennis') {
    return html(shell(url, {
      title: '서울 공공 테니스장 예약 · 구별 접수 시간표 | 오픈콜', path: '/tennis',
      desc: `서울시 공공서비스예약 테니스장 ${tennis.length}개 회차, ${areas.length}개 구. 접수 시작 시각, 빈자리(예약마감→접수중) 알림을 무료로.`,
      h1: '서울 공공 테니스장 예약', lead: `서울시 공공서비스예약에 올라온 테니스장 ${tennis.length}개 회차를 구별로 모았어요. 구를 누르면 그 구의 접수 시간표가 나와요.`,
      body: `${areaList}<a class="cta" data-tk="lp_cta" href="/?c=tennis">원하는 구 코트 열리면 알림 받기</a>${updated(meta)}
<h2>빈자리 알림이란?</h2><p>코트가 다 차면 서울시 데이터의 상태가 <b>예약마감</b>이 되고, 누가 취소하면 <b>접수중</b>으로 돌아와요. 오픈콜은 이 변화를 10분마다 확인해서 알려 드려요. 몇 시 자리인지는 서울시가 공개하지 않아서 예약 페이지에서 골라야 해요.</p>`
    }));
  }
  const m = /^\/tennis\/([가-힣]{1,5}구)$/.exec(p);
  if (m && areas.includes(m[1])) {
    const a = m[1], list = tennis.filter((s) => s.area === a);
    const places = [...new Set(list.map((s) => s.place).filter(Boolean))];
    const open = list.filter(isOpen).length, full = list.filter(isFull).length;
    return html(shell(url, {
      title: `${a} 테니스장 예약 · 공공 코트 접수 시간표 | 오픈콜`, path: `/tennis/${encodeURIComponent(a)}`,
      desc: `${a} 공공 테니스장 ${places.length}곳(${places.slice(0, 4).join(', ')}${places.length > 4 ? ' 등' : ''})의 예약 접수 시간과 지금 상태. 접수중 ${open}, 예약마감 ${full}. 빈자리 나면 알림.`,
      h1: `${a} 테니스장 예약`, lead: `${esc(a)}에서 서울시 공공서비스예약으로 받는 테니스장 ${places.length}곳, ${list.length}개 회차예요. 지금 접수중 ${open}개, 예약마감 ${full}개.`,
      body: `<a class="cta" data-tk="lp_cta" href="/?c=tennis&w=${encodeURIComponent(a)}">${esc(a)} 코트 열리면 알림 받기</a>${updated(meta)}
<h2>${esc(a)} 테니스장 접수 일정</h2>${rowsTable(list, now)}
<p class="upd">구 시설관리공단이 자체 사이트로 받는 코트는 서울시 데이터에 없어서 빠져요.</p>
<h2>다른 구</h2>${areaList}`
    }));
  }
  return null;
}

export function sitemap(url, snap) {
  const areas = [...new Set(snap.filter((s) => s.cat === 'tennis').map((s) => s.area).filter(Boolean))];
  const day = kstDay();
  const locs = ['/', '/camp', '/tennis', ...areas.map((a) => `/tennis/${encodeURIComponent(a)}`)];
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${locs.map((l) => `<url><loc>${url.origin}${l}</loc><lastmod>${day}</lastmod><changefreq>daily</changefreq></url>`).join('\n')}\n</urlset>\n`, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
}
export const robots = (url) => new Response(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /stats\nSitemap: ${url.origin}/sitemap.xml\n`, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
