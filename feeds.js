import { parseBoard, parseFeed, parseOpenSky } from './geo.js?v=22';

// The ADS-B feeds don't allow browser (CORS) requests, so the app talks to a small relay on
// Vercel (api/relay.js + relay/core.js) that asks every feed at once and merges whatever answers.
// With a free adsb.lol key the app first tries adsb.lol directly. A ?relay=https://x.vercel.app
// link (e.g. a preview deploy) overrides DEFAULT_RELAY on this phone.
export const FEED_SITES = { 'adsb.fi': 'https://adsb.fi', 'adsb.lol': 'https://adsb.lol' };
const DEFAULT_RELAY = 'https://sky-delta-gold.vercel.app';

function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} }

export function lolKey() { return lsGet('lolkey') || ''; }
export function setLolKey(k) { lsSet('lolkey', String(k || '').trim()); }

const VERCEL = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.vercel\.app$/i;
// Anything stored that isn't a Vercel address (e.g. the old Cloudflare relay) is ignored.
// The app is served by the relay's own Vercel project, so normally that's just this site.
const HERE = typeof location !== 'undefined' && VERCEL.test(location.origin) ? location.origin : DEFAULT_RELAY;
export function relayUrl() { const u = (lsGet('relay') || '').replace(/\/+$/, ''); return VERCEL.test(u) ? u : HERE; }
export function setRelayUrl(u) {
  u = String(u || '').trim();
  if (u && !/^https?:\/\//i.test(u)) u = `https://${u}`;
  lsSet('relay', u.replace(/\/+$/, ''));
}

async function get(url, headers) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10000);
  try { return await fetch(url, { signal: ctl.signal, headers }); } finally { clearTimeout(t); }
}

let directWorks = null;
/** What the last feed response looked like, for the on-screen debug line. */
export const lastRaw = { summary: '' };
function summarise(via, body) {
  const arr = Array.isArray(body?.ac) ? body.ac : Array.isArray(body?.aircraft) ? body.aircraft : null;
  const first = arr?.[0] ? Object.keys(arr[0]).slice(0, 12).join(',') : '';
  lastRaw.summary = `${via}: keys [${Object.keys(body ?? {}).join(',')}], ${arr ? arr.length : 'no'} raw entries` +
    (body?.total != null ? `, total ${body.total}` : '') + (body?.msg ? `, msg "${String(body.msg).slice(0, 80)}"` : '') +
    (body?.error ? `, error "${String(body.error).slice(0, 80)}"` : '') + (first ? `, fields ${first}` : '');
} // null = untested, true/false after first try

export async function fetchNearby(lat, lon, nm = 25) {
  const la = lat.toFixed(4), lo = lon.toFixed(4), key = lolKey();
  // 1. With an adsb.lol key, try straight from the phone (no relay needed if adsb.lol allows it).
  if (key && directWorks !== false) {
    try {
      const r = await get(`https://api.adsb.lol/v2/point/${la}/${lo}/${nm}`, { 'x-api-key': key });
      if (r.ok) { directWorks = true; const b = await r.json(); summarise('direct', b); return { list: parseFeed(b), feed: { name: 'adsb.lol', site: FEED_SITES['adsb.lol'] } }; }
      if (r.status === 401 || r.status === 403) throw new Error(`adsb.lol rejected the key (HTTP ${r.status})`);
      if (directWorks === null) directWorks = false;
    } catch (e) {
      if (String(e.message).startsWith('adsb.lol rejected')) throw e;
      if (directWorks === null) directWorks = false;
    }
  }
  // 2. Through the relay.
  const base = relayUrl();
  let r;
  try { r = await get(`${base}/near?lat=${la}&lon=${lo}&nm=${nm}${key ? `&key=${encodeURIComponent(key)}` : ''}`); }
  catch (e) { throw new Error(e.name === 'AbortError' ? 'relay timed out' : 'relay unreachable'); }
  const body = await r.json().catch(() => ({}));
  summarise(`relay HTTP ${r.status}`, body);
  if (!r.ok) throw new Error(body.error || `relay HTTP ${r.status}`);
  const name = body.feed ?? 'ADS-B';
  return { list: parseFeed(body), feed: { name, site: FEED_SITES[name.split(' + ')[0]] ?? 'https://adsb.lol' }, feeds: body.feeds ?? null };
}

/**
 * OpenSky Network, straight from the phone (it blocks cloud servers, so not via the relay).
 * Anonymous: 400 credits/day, 1 credit per call for a box this size, so we poll it every 30 s.
 * Throws if the browser can't reach it (e.g. no CORS); the app then just stops asking.
 */
export async function fetchOpenSky(lat, lon) {
  const dLat = 0.4, dLon = 0.65; // ~45 km box, under 25 sq° = 1 credit
  const q = `lamin=${(lat - dLat).toFixed(3)}&lomin=${(lon - dLon).toFixed(3)}&lamax=${(lat + dLat).toFixed(3)}&lomax=${(lon + dLon).toFixed(3)}`;
  const r = await get(`https://opensky-network.org/api/states/all?${q}`);
  if (r.status === 429) throw Object.assign(new Error('OpenSky daily limit reached'), { soft: true });
  if (!r.ok) throw new Error(`OpenSky HTTP ${r.status}`);
  return parseOpenSky(await r.json());
}

/**
 * AvioADSB, straight from the phone (it allows browser requests). Free without a key but tight:
 * 1 request per 10 s and 100 a day per network, so the app asks it every 90 s (≈ 2.5 h of spotting a day).
 * Smaller network than adsb.lol/adsb.fi, but its receivers sometimes see planes theirs don't.
 */
export async function fetchAvio(lat, lon) {
  const r = await get(`https://avioadsb.org/v1/point/${lat.toFixed(4)}/${lon.toFixed(4)}/25`);
  if (r.status === 429) throw Object.assign(new Error('AvioADSB limit reached'), { soft: true });
  if (!r.ok) throw new Error(`AvioADSB HTTP ${r.status}`);
  return parseFeed(await r.json());
}

const regCache = new Map(); // hex -> adsbdb details | null | Promise of them
/** Fill in registrations for aircraft that came without one (OpenSky), via adsbdb by hex. */
/**
 * Fill in reg, type and owner for an aircraft known only by its hex (history and some feeds), from adsbdb.
 * Returns a promise that settles once it's done (at once if there's nothing to look up).
 */
export function fillReg(ac, onDone) {
  if (!ac.hex || (ac.reg && ac.type && ac.op)) return Promise.resolve();
  let c = regCache.get(ac.hex);
  if (c === undefined) { c = lookup(ac.hex).catch(() => null); regCache.set(ac.hex, c); c.then((d) => regCache.set(ac.hex, d)); }
  const apply = (d) => {
    if (d) { ac.reg ??= d.reg; ac.type ??= d.icao; ac.op ??= d.owner; ac.desc ??= [d.maker, d.type].filter(Boolean).join(' ') || null; }
  };
  if (c instanceof Promise) return c.then((d) => { apply(d); onDone?.(); });
  apply(c);
  return Promise.resolve();
}
export function cachedReg(hex) { const c = regCache.get(hex); return c && !(c instanceof Promise) ? c.reg ?? null : null; }

/** adsbdb.com aircraft details by registration or Mode-S hex, via the relay. null if unknown or unreachable. */
export async function lookup(regOrHex) {
  const base = relayUrl();
  if (!base) return null;
  try {
    const r = await get(`${base}/aircraft/${encodeURIComponent(regOrHex)}`);
    if (!r.ok) return null;
    const a = (await r.json())?.response?.aircraft;
    return a ? {
      reg: a.registration, type: a.type, icao: a.icao_type, maker: a.manufacturer,
      owner: a.registered_owner, country: a.registered_owner_country_name, hex: a.mode_s,
      photo: a.url_photo_thumbnail ?? a.url_photo,
    } : null;
  } catch { return null; }
}

/** Airport arrivals/departures board via the relay (AeroDataBox). Cached on the phone for 45 min too. */
export async function fetchBoard(icao, fresh = false) {
  const base = relayUrl();
  const ck = `board:${icao}`;
  if (!fresh) {
    try {
      const c = JSON.parse(localStorage.getItem(ck) ?? 'null');
      if (c && Date.now() - c.fetchedAt < 45 * 60000) return { ...c, list: parseBoard(c), cached: true };
    } catch {}
  }
  const r = await get(`${base}/board?icao=${icao}${fresh ? '&fresh=1' : ''}`);
  const body = await r.json().catch(() => ({}));
  if (r.status === 404 || (!r.ok && !body.error)) throw new Error(`Airport board unavailable (relay HTTP ${r.status})`);
  if (!r.ok) throw new Error(body.error);
  try { localStorage.setItem(ck, JSON.stringify(body)); } catch {}
  return { ...body, list: parseBoard(body), cached: r.headers.get('X-Board-Cache') === 'hit' };
}

/** Every aircraft adsb.fi saw within km of a place at a past time (UTC ms), via the relay. Same shape as fetchNearby's list. */
export async function fetchHistory(lat, lon, t, km = 40) {
  let r;
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 45000); // the relay downloads ~8 MB per half hour of history
    try { r = await fetch(`${relayUrl()}/history?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&t=${Math.round(t)}&km=${km}`, { signal: ctl.signal }); }
    finally { clearTimeout(timer); }
  } catch (e) { throw new Error(e.name === 'AbortError' ? 'history lookup timed out' : 'relay unreachable'); }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `relay HTTP ${r.status}`);
  return { list: parseFeed(body), files: body.files ?? [] };
}

/** Airport board for 1 h either side of a past time. tzMin = the airport's UTC offset (needed over a day ago). */
export async function fetchBoardAt(icao, t, tzMin) {
  const ck = `board:${icao}:${Math.round(t / 600000)}`;
  try { const c = JSON.parse(localStorage.getItem(ck) ?? 'null'); if (c) return { ...c, list: parseBoard(c), cached: true }; } catch {}
  const r = await get(`${relayUrl()}/board?icao=${icao}&t=${Math.round(t)}${tzMin != null ? `&tz=${tzMin}` : ''}`);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `Airport board unavailable (relay HTTP ${r.status})`);
  try { localStorage.setItem(ck, JSON.stringify(body)); } catch {}
  return { ...body, list: parseBoard(body), cached: r.headers.get('X-Board-Cache') === 'hit' };
}

const photoCache = new Map();
/** A reference photo of this exact airframe (planespotters.net): { thumb, link, by } or null. */
export function refPhoto(reg) {
  if (!reg) return Promise.resolve(null);
  if (!photoCache.has(reg)) {
    photoCache.set(reg, get(`${relayUrl()}/photo?reg=${encodeURIComponent(reg)}`)
      .then((r) => (r.ok ? r.json() : null)).then((b) => (b?.thumb ? b : null)).catch(() => null));
  }
  return photoCache.get(reg);
}

/** Photo check via the relay (Gemini). images = base64 JPEGs, candidates = [{ id, airline, model }]. */
export async function fetchVision(images, candidates) {
  let r;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 60000);
  try {
    r = await fetch(`${relayUrl()}/vision`, { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ images, candidates }) });
  } catch (e) { throw new Error(e.name === 'AbortError' ? 'timed out' : 'relay unreachable'); } finally { clearTimeout(timer); }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `relay HTTP ${r.status}`);
  return body;
}
