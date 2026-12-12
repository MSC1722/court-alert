// 비밀값을 따로 만들지 않도록 CLOUDFLARE_API_TOKEN 하나에서 나머지를 만든다.
// (토큰을 바꾸면 알림 키도 바뀌어 기존 구독자는 알림을 다시 켜야 함)
import crypto from 'node:crypto';
const hmac = (seed, label) => crypto.createHmac('sha256', seed).update(label).digest();
const b64u = (b) => Buffer.from(b).toString('base64url');

export function derive(seed) {
  if (!seed || seed.length < 20) throw new Error('CLOUDFLARE_API_TOKEN 이 없어요');
  const ingest = b64u(hmac(seed, 'court-alert/ingest/v1'));
  for (let i = 0; ; i++) {
    try {
      const ecdh = crypto.createECDH('prime256v1');
      ecdh.setPrivateKey(hmac(seed, `court-alert/vapid/v1/${i}`));
      return { ingest, vapidPublic: b64u(ecdh.getPublicKey()), vapidPrivate: b64u(ecdh.getPrivateKey()) };
    } catch { /* 드물게 범위 밖이면 다음 값 */ }
  }
}

export async function siteUrl(token, account, name = 'court-alert') {
  if (process.env.SITE) return process.env.SITE.replace(/\/$/, '');
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/subdomain`, { headers: { authorization: `Bearer ${token}` } });
  const j = await r.json();
  if (!j.success || !j.result?.subdomain) throw new Error('workers.dev 주소를 찾지 못했어요. Cloudflare 대시보드 Workers 화면을 한 번 열어 주소를 정해 주세요.');
  return `https://${name}.${j.result.subdomain}.workers.dev`;
}

// GitHub Actions에서: node tools/keys.mjs → 출력 변수로 공개키, 비밀값은 가림 처리
if (import.meta.url === `file://${process.argv[1]}`) {
  const k = derive(process.env.CLOUDFLARE_API_TOKEN);
  console.log(`::add-mask::${k.ingest}`); console.log(`::add-mask::${k.vapidPrivate}`);
  const out = process.env.GITHUB_OUTPUT;
  if (out) (await import('node:fs')).appendFileSync(out, `vapid_public=${k.vapidPublic}\ningest=${k.ingest}\n`);
}
