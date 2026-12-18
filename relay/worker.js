// Skyscanner relay: a Cloudflare Worker that fetches flight data for the web app.
// Browsers can't call the ADS-B feeds directly (no CORS), so the app asks this instead.
// Only answers the app's own site, and only two fixed kinds of request, so it isn't an open proxy.
const ALLOWED_ORIGIN = 'https://samwbest12-luna.github.io';

// adsb.lol first: with a free key (www.adsb.lol/mmb, sent by the app as ?key=) it accepts
// requests from Cloudflare. adsb.fi and airplanes.live block Cloudflare's IPs (HTTP 403).
const FEEDS = [
  ['adsb.lol', (la, lo, nm) => `https://api.adsb.lol/v2/point/${la}/${lo}/${nm}`],
  ['adsb.fi', (la, lo, nm) => `https://opendata.adsb.fi/api/v3/lat/${la}/lon/${lo}/dist/${nm}`],
  ['airplanes.live', (la, lo, nm) => `https://api.airplanes.live/v2/point/${la}/${lo}/${nm}`],
];

export default {
  async fetch(req) {
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
      'Access-Control-Allow-Methods': 'GET',
      'Access-Control-Expose-Headers': 'X-Relay-Version',
      'X-Relay-Version': '2',
      'Vary': 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const json = (body, status = 200, extra = {}) =>
      new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', ...extra } });
    const url = new URL(req.url);

    // /near?lat=51.47&lon=-0.45&nm=25
    if (url.pathname === '/near') {
      const la = Number(url.searchParams.get('lat')), lo = Number(url.searchParams.get('lon'));
      const nm = Math.min(50, Math.max(1, Number(url.searchParams.get('nm')) || 25));
      if (!(Math.abs(la) <= 90 && Math.abs(lo) <= 180)) return json({ error: 'bad lat/lon' }, 400);
      const key = (url.searchParams.get('key') || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 200);
      const errors = [];
      for (const [name, make] of FEEDS) {
        try {
          const headers = { 'User-Agent': 'skyscanner-personal-relay', Accept: 'application/json' };
          if (key && name === 'adsb.lol') headers['x-api-key'] = key;
          const r = await fetch(make(la.toFixed(4), lo.toFixed(4), nm), { headers });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const data = await r.json();
          return json({ feed: name, ...data }, 200, { 'Cache-Control': 'no-store' });
        } catch (e) {
          errors.push(`${name}: ${e.message}`);
        }
      }
      return json({ error: errors.join(' · ') }, 502);
    }

    // /aircraft/G-EUPT  or  /aircraft/406B8E
    const m = url.pathname.match(/^\/aircraft\/([A-Za-z0-9-]{2,10})$/);
    if (m) {
      const r = await fetch(`https://api.adsbdb.com/v0/aircraft/${m[1]}`, { headers: { 'User-Agent': 'skyscanner-personal-relay' } });
      return new Response(r.body, { status: r.status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'max-age=86400' } });
    }

    return json({ ok: true, usage: '/near?lat=..&lon=..&nm=25 or /aircraft/REG' });
  },
};
