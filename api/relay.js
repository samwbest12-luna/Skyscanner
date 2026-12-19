// Vercel function entry for the Skyscanner relay. Logic lives in relay/core.js.
// vercel.json rewrites /near, /aircraft/:id, /board, /history, /photo, /vision and /test here.
import { handle } from '../relay/core.js';

const memo = new Map(); // survives between requests while the function instance stays warm
const cache = {
  get(key) { const v = memo.get(key); return v && v.until > Date.now() ? v.body : null; },
  put(key, body, ttl) { memo.set(key, { body, until: Date.now() + ttl * 1000 }); },
};

function handler(request) {
  return handle(request, process.env, { platform: `Vercel (${process.env.VERCEL_REGION ?? 'region?'})`, cache });
}
export { handler as GET, handler as POST, handler as OPTIONS };
