// Makes the key pair for push alerts. Run once, then add the three lines it
// prints to Vercel (Settings > Environment Variables). Don't share the private key.
//   node scripts/push-vapid-keys.mjs you@example.com
import { generateVapidKeys } from '../website/lib/web-push.mjs';
const { publicKey, privateKey } = generateVapidKeys();
const email = process.argv[2] || 'you@example.com';
console.log(`VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}\nVAPID_SUBJECT=mailto:${email}`);
