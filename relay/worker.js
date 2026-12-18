// Skyscanner relay (v3): a Cloudflare Worker that fetches flight data for the web app.
// Browsers can't call the ADS-B feeds directly (no CORS), so the app asks this instead.
// Only answers the app's own site, and only two fixed kinds of request, so it isn't an open proxy.
const ALLOWED_ORIGIN = 'https://samwbest12-luna.github.io';
const VERSION = '4';

// All feeds are asked at once and the results merged, so a plane any one of them hears shows up.
// adsb.lol needs the free key (sent by the app as ?key=). adsb.fi and airplanes.live currently
// refuse Cloudflare's IPs (HTTP 403); they're still tried in case that changes.
const FEEDS = [
  ['adsb.lol', (la, lo, nm) => `https://api.adsb.lol/v2/point/${la}/${lo}/${nm}`],
  ['adsb.fi', (la, lo, nm) => `https://opendata.adsb.fi/api/v3/lat/${la}/lon/${lo}/dist/${nm}`],
  ['airplanes.live', (la, lo, nm) => `https://api.airplanes.live/v2/point/${la}/${lo}/${nm}`],
  ['adsb.one', (la, lo, nm) => `https://api.adsb.one/v2/point/${la}/${lo}/${nm}`],
];

async function getFeed(name, url, key) {
  const headers = { 'User-Agent': 'skyscanner-personal-relay', Accept: 'application/json' };
  if (key && name === 'adsb.lol') headers['x-api-key'] = key;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch(url, { headers, signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    const ac = Array.isArray(data.ac) ? data.ac : Array.isArray(data.aircraft) ? data.aircraft : [];
    return { name, ac };
  } catch (e) {
    throw new Error(`${name}: ${e.name === 'AbortError' ? 'timeout' : e.message}`);
  } finally {
    clearTimeout(t);
  }
}

export default {
  async fetch(req, env, ctx) {
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
      'Access-Control-Allow-Methods': 'GET',
      'Access-Control-Expose-Headers': 'X-Relay-Version',
      'X-Relay-Version': VERSION,
      'Vary': 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const json = (body, status = 200, extra = {}) =>
      new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', ...extra } });
    const url = new URL(req.url);

    // /near?lat=51.47&lon=-0.45&nm=25&key=...
    if (url.pathname === '/near') {
      const la = Number(url.searchParams.get('lat')), lo = Number(url.searchParams.get('lon'));
      const nm = Math.min(50, Math.max(1, Number(url.searchParams.get('nm')) || 25));
      if (!(Math.abs(la) <= 90 && Math.abs(lo) <= 180)) return json({ error: 'bad lat/lon' }, 400);
      const key = (url.searchParams.get('key') || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 200);
      const results = await Promise.allSettled(FEEDS.map(([name, make]) => getFeed(name, make(la.toFixed(4), lo.toFixed(4), nm), key)));
      const feeds = {};
      const byHex = new Map();
      results.forEach((r, i) => {
        const name = FEEDS[i][0];
        if (r.status === 'rejected') { feeds[name] = String(r.reason?.message || r.reason).replace(`${name}: `, ''); return; }
        feeds[name] = `ok ${r.value.ac.length}`;
        for (const a of r.value.ac) {
          const hex = String(a.hex || '').toLowerCase();
          if (!hex) continue;
          const cur = byHex.get(hex);
          const age = a.seen_pos ?? a.seen ?? 99;
          if (!cur) { byHex.set(hex, { ...a, _src: name }); continue; }
          const curAge = cur.seen_pos ?? cur.seen ?? 99;
          const [best, other] = age < curAge && a.lat != null ? [{ ...a, _src: name }, cur] : [cur, a];
          for (const k of ['r', 't', 'desc', 'ownOp', 'flight']) if (best[k] == null && other[k] != null) best[k] = other[k];
          byHex.set(hex, best);
        }
      });
      const ok = Object.values(feeds).some((v) => v.startsWith('ok'));
      const summary = Object.entries(feeds).map(([n, v]) => `${n}: ${v}`).join(' · ');
      if (!ok) return json({ error: summary, feeds }, 502);
      const working = Object.keys(feeds).filter((n) => feeds[n].startsWith('ok'));
      return json({ feed: working.join(' + '), feeds, ac: [...byHex.values()] }, 200, { 'Cache-Control': 'no-store' });
    }

    // /board?icao=EGLL  -> AeroDataBox arrivals + departures, 2 h back to 10 h ahead, in ONE call.
    // Needs the RapidAPI key as a Worker secret called RAPIDAPI_KEY (never in the app or repo).
    // Free BASIC plan = 400 units/month and each call costs 2, so results are cached for 45 min.
    if (url.pathname === '/board') {
      const icao = (url.searchParams.get('icao') || '').toUpperCase();
      if (!/^[A-Z]{4}$/.test(icao)) return json({ error: 'bad airport code' }, 400);
      if (!env?.RAPIDAPI_KEY) return json({ error: 'RAPIDAPI_KEY secret not set on the relay' }, 501);
      const cacheKey = new Request(`https://board-cache.local/${icao}`);
      const cache = caches.default;
      const hit = await cache.match(cacheKey);
      if (hit && url.searchParams.get('fresh') !== '1') {
        return new Response(hit.body, { headers: { ...cors, 'Content-Type': 'application/json', 'X-Board-Cache': 'hit' } });
      }
      const q = 'offsetMinutes=-120&durationMinutes=720&direction=Both&withLeg=false&withCancelled=false&withCodeshared=false&withCargo=true&withPrivate=true&withLocation=false';
      const r = await fetch(`https://aerodatabox.p.rapidapi.com/flights/airports/icao/${icao}?${q}`, {
        headers: { 'X-RapidAPI-Key': env.RAPIDAPI_KEY, 'X-RapidAPI-Host': 'aerodatabox.p.rapidapi.com' },
      });
      const text = await r.text();
      if (!r.ok) return json({ error: `AeroDataBox HTTP ${r.status}: ${text.slice(0, 200)}` }, 502);
      let data;
      try { data = JSON.parse(text); } catch { return json({ error: 'AeroDataBox sent something that is not JSON' }, 502); }
      const units = {};
      for (const [k, v] of r.headers) if (k.startsWith('x-ratelimit')) units[k] = v;
      const body = JSON.stringify({ icao, fetchedAt: Date.now(), units, arrivals: data.arrivals ?? [], departures: data.departures ?? [] });
      ctx?.waitUntil?.(cache.put(cacheKey, new Response(body, { headers: { 'Cache-Control': 'max-age=2700' } })));
      return new Response(body, { headers: { ...cors, 'Content-Type': 'application/json', 'X-Board-Cache': 'miss' } });
    }

    // /aircraft/G-EUPT  or  /aircraft/406B8E
    const m = url.pathname.match(/^\/aircraft\/([A-Za-z0-9-]{2,10})$/);
    if (m) {
      const r = await fetch(`https://api.adsbdb.com/v0/aircraft/${m[1]}`, { headers: { 'User-Agent': 'skyscanner-personal-relay' } });
      return new Response(r.body, { status: r.status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'max-age=86400' } });
    }

    return json({ ok: true, version: VERSION, usage: '/near?lat=..&lon=..&nm=25&key=.. · /aircraft/REG · /board?icao=EGLL', boardKeySet: !!env?.RAPIDAPI_KEY });
  },
};
