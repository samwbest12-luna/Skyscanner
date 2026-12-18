// Cloudflare Worker entry for the Skyscanner relay. Logic lives in core.js (shared with Vercel).
// Auto-deployed from GitHub by Cloudflare Workers Builds (see wrangler.toml).
import { handle } from './core.js';

const cfCache = {
  async get(key) { const r = await caches.default.match(new Request(`https://relay-cache.local/${key}`)); return r ? r.text() : null; },
  put(key, body, ttl) { return caches.default.put(new Request(`https://relay-cache.local/${key}`), new Response(body, { headers: { 'Cache-Control': `max-age=${ttl}` } })); },
};

export default {
  fetch(req, env, ctx) {
    return handle(req, env, { platform: 'Cloudflare', cache: cfCache, waitUntil: (p) => ctx.waitUntil(p) });
  },
};
