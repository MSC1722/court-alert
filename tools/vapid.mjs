// 웹 푸시 키 한 쌍 만들기: 공개키는 wrangler.toml, 개인키는 GitHub Actions 비밀값으로
import webpush from 'web-push';
const k = webpush.generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}\nVAPID_PRIVATE_KEY=${k.privateKey}`);
