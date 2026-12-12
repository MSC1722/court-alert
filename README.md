# 오픈콜: 서울 공공 테니스장·캠핑장 접수 알림 (시제품)

서울 열린데이터광장 「서울시 공공서비스예약 정보」 Open API만 써서, 조건에 맞는 곳의
**접수 시작 1시간 전 / 새 일정 등록 / 마감→접수중 재오픈**을 웹 푸시와 캘린더(.ics)로 알려 준다.
스크래핑·자동 예약 없음. 로그인·개인정보 없음. 운영비 0원.

## 구조
- `public/` 화면 (index.html, app.js, sw.js), 공통 규칙 `core.js`, 개인정보·약관
- `src/worker.js` Cloudflare Workers + D1 (무료): 구독 저장, 변화 판정, 화면 데이터, `/cal.ics`
- `tools/collect.mjs` GitHub Actions에서 10분마다: 서울시 API 받기 → `/api/ingest` → 쌓인 알림을 web-push로 발송
- `schema.sql` D1 표, `.github/workflows/collect.yml` 10분 주기 실행

왜 나눴나: Workers 무료 요금제는 요청당 CPU 10ms라 서울시 원본(수 MB JSON) 처리와 푸시 암호화를 못 한다.
또 서울시 API는 8088 포트라 Workers에서 직접 부르기 어렵다. 그래서 무거운 일은 Actions(공개 저장소면 무료 무제한)가 한다.

## 시험
```
npm install
npm test                                   # 규칙 단위 시험 7개
npx wrangler d1 execute court-alert --local --file=schema.sql
npx wrangler dev                           # .dev.vars 에 INGEST_TOKEN, VAPID_PUBLIC_KEY
node test/e2e.mjs                          # 가짜 서울시 API → 수집 → 변화 → 푸시 암호화/복호화 → 캘린더 → 해지
```

## 배포 (2026-12 설정 완료 기준)
GitHub 저장소 Settings → Secrets and variables → Actions 에 비밀값 2개만 넣으면 된다.
- `SEOUL_API_KEY`: 서울 열린데이터광장 인증키
- `CLOUDFLARE_API_TOKEN`: Cloudflare 토큰 (Workers·D1 편집 권한)
main에 올리면 deploy 워크플로가 D1 생성·표 만들기·배포·비밀값 등록을 하고, collect 워크플로가 10분마다 수집·발송한다.
수집용 토큰과 웹 푸시 키는 CLOUDFLARE_API_TOKEN에서 만들어 쓴다(tools/keys.mjs).

## 공개 전에 할 일 (수동으로 할 경우)
1. data.seoul.go.kr 인증키 발급 → 실제 데이터로 확인할 것: 테니스장·캠핑장 분류명, 상태값 종류, 갱신 주기
2. Cloudflare 무료 계정 → `npx wrangler d1 create court-alert` → id를 wrangler.toml에 → `npm run db:remote`
3. `node tools/vapid.mjs` → 공개키는 wrangler.toml `VAPID_PUBLIC_KEY`, 개인키는 Actions 비밀값
4. `npx wrangler secret put INGEST_TOKEN` (긴 임의 문자열) → `npx wrangler deploy`
5. GitHub 공개 저장소에 올리고 Actions 비밀값 등록: SEOUL_API_KEY, SITE, INGEST_TOKEN, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT(mailto:연락메일)
6. privacy.html, terms.html의 [운영자 이름], [연락 이메일], [공개일] 채우기
7. 아이콘 PNG(icon-192.png, icon-512.png, icon-180.png) 만들기 (지금은 SVG만 있음)

주의: GitHub는 60일 동안 저장소 활동이 없으면 예약 실행을 멈춘다. 두 달에 한 번 커밋하거나 알림 메일을 확인할 것.

## 검토 결과와 남은 한계
- **데이터 (2026-12-12 샘플키로 실제 확인):** 테니스장은 `ListPublicReservationSport/…/테니스장` 338건, 캠핑장은
  `ListPublicReservationInstitution/…/캠핑장` 29건(난지 등, 월 단위 서비스). 상태값은 접수중/예약마감/접수종료.
  테니스장은 1년치 접수 기간 안에서 자리가 다 차면 "예약마감", 취소가 나오면 "접수중"으로 돌아가는 것으로 보인다.
  → 코트 단위 빈자리 알림은 가능, 시간대(몇 시)는 공식 데이터에 없음. 호출 횟수 제한 없음, 1회 최대 1,000건.
  오류는 json 요청에도 XML로 올 수 있어 수집기가 처리함.
- **실제 키로 전체 조회 (2026-12-12 16시):** 테니스장 338건(20개 구, 40곳) 상태: 접수중 175, 예약마감 87, 접수종료 50, 예약일시중지 24, 안내중 2.
  캠핑장 29건(난지캠핑장 월별 + 앵봉산): 1월분 12/15(화) 14:00~15:00 접수 시작 예정. 응답 크기 테니스 1.48MB(0.6초), 캠핑 0.19MB.
  빈자리 알림은 "예약마감→접수중"만 쓴다(예약일시중지 해제는 빈자리가 아님).
- **정확성:** API가 평소보다 40% 넘게 적게 오면 반영하지 않음(가짜 "새 일정" 폭탄 방지). 같은 변화는 한 번만 알림. 4건 넘으면 묶어서 1개.
  화면 위에 "마지막 확인 N분 전"을 보여 주고 3시간 넘게 멈추면 경고. Actions 예약은 몇 분 늦을 수 있어 정확한 오픈 시각은 캘린더 알림(10분 전)으로 보완.
- **약관:** 데이터는 "이용허락범위 제한 없음". 출처 표시, "서울시 공식 아님" 문구, 예약은 공식 사이트로 링크만.
- **경쟁:** 서울시 자체 관심서비스 문자(오픈 2일 전), 코트알람(전국 오픈일 카운트다운, 무료), 테코알 등.
  차별점은 25개 구를 한 조건으로 묶은 맞춤 알림, 재오픈 알림, 캘린더 자동 구독, 재오픈 기록, 설치·로그인 없음.
- **범위:** 구 시설관리공단 자체 사이트 코트는 서울시 데이터에 없어서 빠진다(FAQ에 안내).
- **규모:** D1 무료 한도로 구독자 수천 명까지 충분. 구독자 상한 MAX_SUBS=5000.
