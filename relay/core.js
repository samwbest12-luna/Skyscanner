// Skyscanner relay core, shared by the Cloudflare Worker (relay/worker.js) and the Vercel
// function (api/relay.js). Browsers can't call the ADS-B feeds directly (no CORS), so the app
// asks this instead. It only answers the app's own site and a few fixed kinds of request, so it
// isn't an open proxy.
//
// Routes:
//   /near?lat=..&lon=..&nm=25&key=..  all feeds at once, merged by aircraft
//   /aircraft/REG-or-HEX              adsbdb.com details
//   /board?icao=EGLL                  AeroDataBox arrivals+departures (needs RAPIDAPI_KEY secret)
//   /test?lat=..&lon=..&key=..        HTML page: which feeds answer from this host
export const VERSION = '5';
const ALLOWED_ORIGINS = ['https://samwbest12-luna.github.io'];
const UA = { 'User-Agent': 'skyscanner-personal-relay', Accept: 'application/json' };

// adsb.lol needs the free key (?key=). adsb.fi and airplanes.live refuse Cloudflare's IPs;
// OpenSky refuses most cloud hosts. All are tried; whichever answer get merged.
const FEEDS = [
  ['adsb.lol', (la, lo, nm) => `https://api.adsb.lol/v2/point/${la}/${lo}/${nm}`],
  ['adsb.fi', (la, lo, nm) => `https://opendata.adsb.fi/api/v3/lat/${la}/lon/${lo}/dist/${nm}`],
  ['airplanes.live', (la, lo, nm) => `https://api.airplanes.live/v2/point/${la}/${lo}/${nm}`],
  ['adsb.one', (la, lo, nm) => `https://api.adsb.one/v2/point/${la}/${lo}/${nm}`],
  ['OpenSky', (la, lo, nm) => {
    const dLat = nm / 60, dLon = nm / 60 / Math.cos((la * Math.PI) / 180);
    return `https://opensky-network.org/api/states/all?lamin=${(la - dLat).toFixed(3)}&lomin=${(lo - dLon).toFixed(3)}&lamax=${(+la + dLat).toFixed(3)}&lomax=${(+lo + dLon).toFixed(3)}`;
  }],
];

// OpenSky rows -> ADSBexchange-v2-style objects so the app only needs one parser.
function openSkyToAc(data) {
  const now = data?.time ?? Date.now() / 1000;
  return (data?.states ?? []).filter((r) => typeof r[5] === 'number' && typeof r[6] === 'number').map((r) => ({
    hex: String(r[0]).toLowerCase(), flight: r[1]?.trim() || undefined, lat: r[6], lon: r[5],
    alt_baro: r[8] ? 'ground' : r[7] != null ? Math.round(r[7] / 0.3048) : undefined,
    alt_geom: r[13] != null && !r[8] ? Math.round(r[13] / 0.3048) : undefined,
    gs: r[9] != null ? r[9] / 0.514444 : undefined, track: r[10] ?? undefined,
    baro_rate: r[11] != null ? Math.round(r[11] * 196.85) : undefined,
    seen_pos: r[3] != null ? Math.max(0, now - r[3]) : undefined,
  }));
}

async function getFeed(name, url, key) {
  const headers = { ...UA };
  if (key && name === 'adsb.lol') headers['x-api-key'] = key;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 6000);
  const t0 = Date.now();
  try {
    const r = await fetch(url, { headers, signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    const ac = name === 'OpenSky' ? openSkyToAc(data) : Array.isArray(data.ac) ? data.ac : Array.isArray(data.aircraft) ? data.aircraft : [];
    return { name, ac, ms: Date.now() - t0 };
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'timeout' : e.message);
  } finally {
    clearTimeout(t);
  }
}

async function allFeeds(la, lo, nm, key) {
  const results = await Promise.allSettled(FEEDS.map(([name, make]) => getFeed(name, make(la.toFixed(4), lo.toFixed(4), nm), key)));
  const feeds = {}, detail = {};
  const byHex = new Map();
  results.forEach((r, i) => {
    const name = FEEDS[i][0];
    if (r.status === 'rejected') { feeds[name] = String(r.reason?.message || r.reason); return; }
    feeds[name] = `ok ${r.value.ac.length}`;
    detail[name] = r.value;
    for (const a of r.value.ac) {
      const hex = String(a.hex || '').replace(/^~/, '').toLowerCase();
      if (!hex || a.lat == null) continue;
      const cur = byHex.get(hex);
      if (!cur) { byHex.set(hex, { ...a, hex, _src: name }); continue; }
      const age = a.seen_pos ?? a.seen ?? 99, curAge = cur.seen_pos ?? cur.seen ?? 99;
      const [best, other] = age < curAge ? [{ ...a, hex, _src: name }, cur] : [cur, a];
      for (const k of ['r', 't', 'desc', 'ownOp', 'flight', 'baro_rate', 'alt_geom']) if (best[k] == null && other[k] != null) best[k] = other[k];
      byHex.set(hex, best);
    }
  });
  return { feeds, detail, ac: [...byHex.values()] };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * opts: { platform, cache: { get(key) -> string|null, put(key, string, ttlSeconds) }, waitUntil(promise) }
 */
export async function handle(req, env = {}, opts = {}) {
  const url = new URL(req.url);
  const origin = req.headers.get('Origin');
  const cors = {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET',
    'Access-Control-Expose-Headers': 'X-Relay-Version, X-Board-Cache',
    'X-Relay-Version': VERSION,
    'Vary': 'Origin',
  };
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  const json = (body, status = 200, extra = {}) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', ...extra } });
  const route = url.searchParams.get('route') || url.pathname.replace(/^\/+/, '').split('/')[0];
  const num = (k) => Number(url.searchParams.get(k));
  const key = (url.searchParams.get('key') || env.ADSBLOL_KEY || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 200);

  if (route === 'near') {
    const la = num('lat'), lo = num('lon');
    const nm = Math.min(50, Math.max(1, num('nm') || 25));
    if (!(Math.abs(la) <= 90 && Math.abs(lo) <= 180) || url.searchParams.get('lat') == null) return json({ error: 'bad lat/lon' }, 400);
    const { feeds, ac } = await allFeeds(la, lo, nm, key);
    const working = Object.keys(feeds).filter((n) => feeds[n].startsWith('ok'));
    if (!working.length) return json({ error: Object.entries(feeds).map(([n, v]) => `${n}: ${v}`).join(' · '), feeds }, 502);
    return json({ feed: working.join(' + '), feeds, ac }, 200, { 'Cache-Control': 'no-store' });
  }

  if (route === 'aircraft') {
    const id = url.searchParams.get('id') || url.pathname.split('/')[2] || '';
    if (!/^[A-Za-z0-9-]{2,10}$/.test(id)) return json({ error: 'bad id' }, 400);
    const r = await fetch(`https://api.adsbdb.com/v0/aircraft/${id}`, { headers: UA });
    return new Response(await r.text(), { status: r.status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'max-age=86400' } });
  }

  if (route === 'board') {
    // AeroDataBox via RapidAPI: one call = 2 h back to 10 h ahead. Free BASIC plan is 400 units a
    // month at 2 per call, so results are cached for 45 min.
    const icao = (url.searchParams.get('icao') || '').toUpperCase();
    if (!/^[A-Z]{4}$/.test(icao)) return json({ error: 'bad airport code' }, 400);
    if (!env.RAPIDAPI_KEY) return json({ error: 'RAPIDAPI_KEY secret not set on the relay' }, 501);
    const ck = `board:${icao}`;
    const hit = url.searchParams.get('fresh') === '1' ? null : await opts.cache?.get(ck);
    if (hit) return new Response(hit, { headers: { ...cors, 'Content-Type': 'application/json', 'X-Board-Cache': 'hit' } });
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
    const p = opts.cache?.put(ck, body, 2700);
    if (p) opts.waitUntil ? opts.waitUntil(p) : await p;
    return new Response(body, { headers: { ...cors, 'Content-Type': 'application/json', 'X-Board-Cache': 'miss' } });
  }

  if (route === 'test' || route === '') {
    // Human-readable check of which sources answer from wherever this relay is hosted.
    const la = url.searchParams.get('lat') ? num('lat') : 51.47, lo = url.searchParams.get('lon') ? num('lon') : -0.45;
    const t0 = Date.now();
    const { feeds, detail } = await allFeeds(la, lo, 25, key);
    let adsbdb;
    try { const r = await fetch('https://api.adsbdb.com/v0/aircraft/G-EUPT', { headers: UA }); adsbdb = r.ok ? 'ok' : `HTTP ${r.status}`; } catch (e) { adsbdb = e.message; }
    const rows = [...Object.entries(feeds).map(([n, v]) => [n, v.startsWith('ok') ? `✅ ${v.slice(3)} aircraft (${detail[n].ms} ms)` : `❌ ${v}`]),
      ['adsbdb.com (details)', adsbdb === 'ok' ? '✅ ok' : `❌ ${adsbdb}`],
      ['AeroDataBox key', env.RAPIDAPI_KEY ? '✅ set (not called, to save credits)' : '⚪ not set'],
      ['adsb.lol key', key ? '✅ provided' : '⚪ none (add ?key=YOUR_KEY to the address to test with it)']];
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Relay test</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:16px;background:#0a1a33;color:#eef3ff}td{padding:6px 10px;border-bottom:1px solid #23406e;vertical-align:top}small{color:#93a6c8}</style></head>
<body><h1>Skyscanner relay test</h1><p><small>Host: ${esc(opts.platform ?? 'unknown')} · relay v${VERSION} · near ${la.toFixed(2)}, ${lo.toFixed(2)} · ${Date.now() - t0} ms total</small></p>
<table>${rows.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table></body></html>`;
    return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  }

  return json({ ok: true, version: VERSION, routes: ['/near', '/aircraft/REG', '/board?icao=EGLL', '/test'] });
}
