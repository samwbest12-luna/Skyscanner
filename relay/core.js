// Skyscanner relay logic, run on Vercel by api/relay.js. Browsers can't call the ADS-B feeds directly (no CORS), so the app
// asks this instead. It only answers the app's own site and a few fixed kinds of request, so it
// isn't an open proxy.
//
// Routes:
//   /near?lat=..&lon=..&nm=25&key=..  all feeds at once, merged by aircraft
//   /aircraft/REG-or-HEX              adsbdb.com details
//   /board?icao=EGLL                  AeroDataBox arrivals+departures (needs RAPIDAPI_KEY secret)
//   /board?icao=EGLL&t=MS&tz=MIN      the same board around a past time (t = UTC ms, tz = airport's UTC offset in minutes)
//   /history?lat=..&lon=..&t=MS&km=40 every aircraft adsb.fi saw near there at that time (see relay/history.js)
//   /photo?reg=G-EUPT                 a reference photo of that airframe from planespotters.net
//   POST /vision {images, candidates} what airline/type Gemini sees in a photo, and how well each candidate fits (needs GEMINI_API_KEY)
//   /test?lat=..&lon=..&key=..        HTML page: which feeds answer from this host
import { heatmapUrl, historyAt } from './history.js';
import { MODELS, checkPhoto } from './vision.js';

export const VERSION = '16';
const ALLOWED_ORIGINS = ['https://sky-delta-gold.vercel.app'];
// This project's own preview deploys (sky-git-<branch>-<team>.vercel.app) may use /vision too.
const PREVIEW = /^https:\/\/sky-[a-z0-9-]+\.vercel\.app$/;
const visionCalls = []; // per warm instance: keeps a runaway loop from burning the free Gemini quota
const UA = { 'User-Agent': 'skyscanner-personal-relay', Accept: 'application/json' };

// adsb.lol takes an optional free key (?key=) and works from Vercel without one. All are tried; whichever answer get merged.
// Dropped 2026-12-19: airplanes.live (now paid-only), adsb.one (Cloudflare blocks it even from a home browser) and OpenSky
// (drops connections from Vercel/AWS, so every /near waited 6 s for its timeout).
// FR24: Flightradar24's own map feed (the unofficial endpoint the FlightRadarAPI libraries use). Not a public API: against
// FR24's terms, personal use only, may stop working or block us at any time. Its receivers fill the low-level gaps
// (e.g. approaches into Tenerife South) that the community feeds miss.
const box = (la, lo, nm) => { const dLat = nm / 60, dLon = nm / 60 / Math.cos((la * Math.PI) / 180); return [+la - dLat, +la + dLat, +lo - dLon, +lo + dLon]; };
const FEEDS = [
  ['adsb.lol', (la, lo, nm) => `https://api.adsb.lol/v2/point/${la}/${lo}/${nm}`],
  ['adsb.fi', (la, lo, nm) => `https://opendata.adsb.fi/api/v3/lat/${la}/lon/${lo}/dist/${nm}`],
  ['FR24', (la, lo, nm) => {
    const [s, n, w, e] = box(la, lo, nm).map((v) => v.toFixed(3));
    return `https://data-cloud.flightradar24.com/zones/fcgi/feed.js?bounds=${n},${s},${w},${e}&faa=1&satellite=1&mlat=1&flarm=0&adsb=1&gnd=1&air=1&vehicles=0&estimated=0&maxage=900&gliders=0&stats=0`;
  }],
];

// FR24 feed.js rows -> ADSBexchange-v2-style objects. Row layout: [hex, lat, lon, track, alt ft, speed kt, squawk, radar,
// type, reg, time s, from, to, flight no, on ground, v/s ft/min, callsign, glider, airline].
export function fr24ToAc(data, nowS = Date.now() / 1000) {
  return Object.entries(data ?? {}).flatMap(([id, r]) => {
    if (!Array.isArray(r) || typeof r[1] !== 'number' || typeof r[2] !== 'number' || !r[0]) return [];
    const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    return [{
      hex: String(r[0]).toLowerCase(), lat: r[1], lon: r[2], track: r[3], gs: r[5],
      alt_baro: r[14] ? 'ground' : r[4], baro_rate: r[15] || undefined, squawk: str(r[6]),
      t: str(r[8]), r: str(r[9]), flight: str(r[16]) ?? str(r[13]),
      seen_pos: typeof r[10] === 'number' ? Math.max(0, nowS - r[10]) : undefined,
      route: r[11] || r[12] ? `${r[11] || '?'}-${r[12] || '?'}` : undefined, fr24: id,
    }];
  });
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
    const ac = name === 'FR24' ? fr24ToAc(data) : Array.isArray(data.ac) ? data.ac : Array.isArray(data.aircraft) ? data.aircraft : [];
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
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) || PREVIEW.test(origin ?? '') ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, POST',
    'Access-Control-Allow-Headers': 'Content-Type',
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
    // With ?t= (a photo's time): 1 h either side of it. Within the last day that's relative to now; older than
    // that AeroDataBox wants the airport's local times, so the phone sends the UTC offset (tz, minutes).
    const t = num('t'), tz = url.searchParams.get('tz') != null ? num('tz') : null;
    const flags = 'direction=Both&withLeg=false&withCancelled=false&withCodeshared=false&withCargo=true&withPrivate=true&withLocation=false';
    let path, ck = `board:${icao}`;
    if (url.searchParams.get('t') != null) {
      if (!Number.isFinite(t) || t > Date.now() + 864e5 || t < Date.now() - 366 * 864e5) return json({ error: 'bad time' }, 400);
      const fromMin = Math.round((t - Date.now()) / 60000) - 60;
      if (fromMin >= -1440) {
        path = `${icao}?offsetMinutes=${fromMin}&durationMinutes=120&${flags}`;
      } else {
        if (!Number.isFinite(tz) || Math.abs(tz) > 840) return json({ error: 'need the airport\'s UTC offset (tz) for a time over a day ago' }, 400);
        const loc = (ms) => new Date(ms + tz * 60000).toISOString().slice(0, 16);
        path = `${icao}/${loc(t - 3600000)}/${loc(t + 3600000)}?${flags}`;
      }
      ck = `board:${icao}:${Math.round(t / 600000)}`;
    } else path = `${icao}?offsetMinutes=-120&durationMinutes=720&${flags}`;
    const hit = url.searchParams.get('fresh') === '1' ? null : await opts.cache?.get(ck);
    if (hit) return new Response(hit, { headers: { ...cors, 'Content-Type': 'application/json', 'X-Board-Cache': 'hit' } });
    const r = await fetch(`https://aerodatabox.p.rapidapi.com/flights/airports/icao/${path}`, {
      headers: { 'X-RapidAPI-Key': env.RAPIDAPI_KEY, 'X-RapidAPI-Host': 'aerodatabox.p.rapidapi.com' },
    });
    const text = await r.text();
    if (!r.ok) return json({ error: `AeroDataBox HTTP ${r.status}: ${text.slice(0, 200)}` }, 502);
    let data;
    try { data = JSON.parse(text); } catch { return json({ error: 'AeroDataBox sent something that is not JSON' }, 502); }
    const units = {};
    for (const [k, v] of r.headers) if (k.startsWith('x-ratelimit')) units[k] = v;
    const body = JSON.stringify({ icao, fetchedAt: Date.now(), units, arrivals: data.arrivals ?? [], departures: data.departures ?? [] });
    const p = opts.cache?.put(ck, body, url.searchParams.get('t') != null ? 86400 : 2700);
    if (p) opts.waitUntil ? opts.waitUntil(p) : await p;
    return new Response(body, { headers: { ...cors, 'Content-Type': 'application/json', 'X-Board-Cache': 'miss' } });
  }

  if (route === 'history') {
    const la = num('lat'), lo = num('lon'), t = num('t');
    const km = Math.min(60, Math.max(2, num('km') || 40));
    if (!(Math.abs(la) <= 90 && Math.abs(lo) <= 180) || url.searchParams.get('lat') == null) return json({ error: 'bad lat/lon' }, 400);
    if (!Number.isFinite(t) || t > Date.now() || t < Date.UTC(2023, 0, 1)) return json({ error: 'bad time' }, 400);
    const ck = `hist:${la.toFixed(3)}:${lo.toFixed(3)}:${Math.round(t / 1000)}:${km}`;
    const hit = await opts.cache?.get(ck);
    if (hit) return new Response(hit, { headers: { ...cors, 'Content-Type': 'application/json' } });
    const fetchBuf = async (u) => {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 20000);
      try {
        const r = await fetch(u, { headers: { 'User-Agent': UA['User-Agent'] }, signal: ctl.signal });
        if (r.status === 404) return null;
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return await r.arrayBuffer();
      } catch (e) { throw new Error(e.name === 'AbortError' ? 'timeout' : e.message); } finally { clearTimeout(timer); }
    };
    const res = await historyAt(la, lo, t, km, fetchBuf);
    if (!res.files.some((f) => f.ok)) {
      const err = res.files.find((f) => f.error && f.error !== 'not published yet');
      return json({ error: err ? `adsb.fi history: ${err.error}` : 'adsb.fi hasn\'t published that half hour yet. It appears about 25 minutes after it ends.', files: res.files }, err ? 502 : 404);
    }
    const body = JSON.stringify({ feed: 'adsb.fi history', t, files: res.files, ac: res.ac });
    // Only cache once every file needed was there (a later try may find the missing half hour).
    if (res.files.every((f) => f.ok)) { const p = opts.cache?.put(ck, body, 86400); if (p) opts.waitUntil ? opts.waitUntil(p) : await p; }
    return new Response(body, { headers: { ...cors, 'Content-Type': 'application/json' } });
  }

  if (route === 'vision') {
    if (req.method !== 'POST') return json({ error: 'POST a photo' }, 405);
    if (!(ALLOWED_ORIGINS.includes(origin) || PREVIEW.test(origin ?? ''))) return json({ error: 'only the app can use this' }, 403);
    if (!env.GEMINI_API_KEY) return json({ error: 'GEMINI_API_KEY not set on Vercel yet' }, 501);
    const now = Date.now();
    while (visionCalls.length && visionCalls[0] < now - 600000) visionCalls.shift();
    if (visionCalls.length >= 30) return json({ error: 'Too many photo checks in the last 10 minutes' }, 429);
    visionCalls.push(now);
    let body;
    try { body = await req.json(); } catch { return json({ error: 'bad request' }, 400); }
    try { return json(await checkPhoto(body, env), 200, { 'Cache-Control': 'no-store' }); }
    catch (e) { return json({ error: e.message }, e.status ?? 502); }
  }

  if (route === 'photo') {
    const reg = (url.searchParams.get('reg') || '').toUpperCase();
    if (!/^[A-Z0-9-]{2,10}$/.test(reg)) return json({ error: 'bad reg' }, 400);
    const r = await fetch(`https://api.planespotters.net/pub/photos/reg/${reg}`, {
      headers: { 'User-Agent': 'SkyscannerPersonal/1.0 (+https://sky-delta-gold.vercel.app/)', Accept: 'application/json' },
    });
    if (!r.ok) return json({ error: `planespotters HTTP ${r.status}` }, 502);
    const p = (await r.json())?.photos?.[0];
    return json(p ? { thumb: p.thumbnail_large?.src ?? p.thumbnail?.src, link: p.link, by: p.photographer } : { none: true }, 200, { 'Cache-Control': 'max-age=86400' });
  }

  if (route === 'test' || route === '') {
    // Human-readable check of which sources answer from wherever this relay is hosted.
    const la = url.searchParams.get('lat') ? num('lat') : 51.47, lo = url.searchParams.get('lon') ? num('lon') : -0.45;
    const t0 = Date.now();
    const { feeds, detail } = await allFeeds(la, lo, 25, key);
    let adsbdb;
    try { const r = await fetch('https://api.adsbdb.com/v0/aircraft/G-EUPT', { headers: UA }); adsbdb = r.ok ? 'ok' : `HTTP ${r.status}`; } catch (e) { adsbdb = e.message; }
    let hist;
    try { const r = await fetch(heatmapUrl(Date.now() - 3 * 3600000), { method: 'HEAD', headers: { 'User-Agent': UA['User-Agent'] } }); hist = r.ok ? 'ok' : `HTTP ${r.status}`; } catch (e) { hist = e.message; }
    // Gemini: listing the models is free (no generation quota) and shows whether the ones the app asks still exist.
    let gem = '⚪ not set';
    if (env.GEMINI_API_KEY) {
      try {
        const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { headers: { 'x-goog-api-key': env.GEMINI_API_KEY } });
        const names = new Set(((await r.json().catch(() => ({}))).models ?? []).map((m) => String(m.name).replace(/^models\//, '')));
        const models = /^[a-z0-9.,-]{3,200}$/.test(env.GEMINI_MODEL ?? '') ? env.GEMINI_MODEL.split(',') : MODELS;
        const spares = [...names].filter((n) => !models.includes(n) && /^gemini-(?:[3-9][\d.]*-flash(?:-lite)?|flash(?:-lite)?-latest)$/.test(n));
        gem = r.ok ? `✅ set · ${models.map((m) => `${m} ${names.has(m) ? '✅' : '❌ not offered'}`).join(' · ')} · spares when busy: ${spares.join(', ') || 'none'}` : `❌ key set but Google said HTTP ${r.status}`;
      } catch (e) { gem = `❌ key set, model list failed: ${e.message}`; }
    }
    const rows = [...Object.entries(feeds).map(([n, v]) => [n, v.startsWith('ok') ? `✅ ${v.slice(3)} aircraft (${detail[n].ms} ms)` : `❌ ${v}`]),
      ['adsbdb.com (details)', adsbdb === 'ok' ? '✅ ok' : `❌ ${adsbdb}`],
      ['adsb.fi history (photo matching)', hist === 'ok' ? '✅ ok' : `❌ ${hist}`],
      ['AeroDataBox key', env.RAPIDAPI_KEY ? '✅ set (not called, to save credits)' : '⚪ not set'],
      ['Gemini key (photo check)', gem],
      ['Tavily key (airframe facts)', env.TAVILY_API_KEY ? '✅ set (not called, to save searches)' : '⚪ not set'],
      ['adsb.lol key', key ? '✅ provided' : '⚪ none (add ?key=YOUR_KEY to the address to test with it)']];
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Relay test</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:16px;background:#0a1a33;color:#eef3ff}td{padding:6px 10px;border-bottom:1px solid #23406e;vertical-align:top}small{color:#93a6c8}</style></head>
<body><h1>Skyscanner relay test</h1><p><small>Host: ${esc(opts.platform ?? 'unknown')} · relay v${VERSION} · near ${la.toFixed(2)}, ${lo.toFixed(2)} · ${Date.now() - t0} ms total</small></p>
<table>${rows.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table></body></html>`;
    return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  }

  return json({ ok: true, version: VERSION, routes: ['/near', '/aircraft/REG', '/board?icao=EGLL', '/history?lat=&lon=&t=', '/photo?reg=', 'POST /vision', '/test'] });
}
