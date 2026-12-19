import { parseBoard, parseFeed, parseOpenSky } from './geo.js?v=13';

// The ADS-B feeds don't allow browser (CORS) requests, so the app talks to a small relay
// (relay/core.js, hosted on Vercel by default, Cloudflare as a fallback) that asks every feed
// at once and merges whatever answers. With a free adsb.lol key the app first tries adsb.lol
// directly. A relay URL set under My log (kept on the phone) overrides DEFAULT_RELAY.
export const FEED_SITES = { 'adsb.fi': 'https://adsb.fi', 'airplanes.live': 'https://airplanes.live', 'adsb.lol': 'https://adsb.lol' };
const DEFAULT_RELAY = 'https://sky-delta-gold.vercel.app';

function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} }

export function lolKey() { return lsGet('lolkey') || ''; }
export function setLolKey(k) { lsSet('lolkey', String(k || '').trim()); }

export function relayUrl() { return (lsGet('relay') || DEFAULT_RELAY).replace(/\/+$/, ''); }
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
  if (!base) throw new Error('No relay or key set up yet. Add them under My log');
  let r;
  try { r = await get(`${base}/near?lat=${la}&lon=${lo}&nm=${nm}${key ? `&key=${encodeURIComponent(key)}` : ''}`); }
  catch (e) { throw new Error(e.name === 'AbortError' ? 'relay timed out' : 'relay unreachable (check the URL)'); }
  const body = await r.json().catch(() => ({}));
  summarise(`relay HTTP ${r.status}`, body);
  const old = key && r.headers.get('X-Relay-Version') == null;
  if (!r.ok) throw new Error((old ? 'Your relay is running the OLD script, so it ignores the key. Update it. ' : '') + (body.error || `relay HTTP ${r.status}`));
  const name = body.feed ?? 'ADS-B';
  const version = Number(r.headers.get('X-Relay-Version') ?? 1);
  return { list: parseFeed(body), feed: { name, site: FEED_SITES[name.split(' + ')[0]] ?? 'https://adsb.lol' }, feeds: body.feeds ?? null, relayVersion: version };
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

const regCache = new Map(); // hex -> reg | null | Promise
/** Fill in registrations for aircraft that came without one (OpenSky), via adsbdb by hex. */
export function fillReg(ac, onDone) {
  if (ac.reg || !ac.hex) return;
  const c = regCache.get(ac.hex);
  if (c === undefined) {
    regCache.set(ac.hex, lookup(ac.hex).then((d) => { regCache.set(ac.hex, d?.reg ?? null); if (d) { ac.reg ??= d.reg; ac.type ??= d.icao; ac.op ??= d.owner; } onDone?.(); }));
  } else if (typeof c === 'string') ac.reg = c;
}
export function cachedReg(hex) { const c = regCache.get(hex); return typeof c === 'string' ? c : null; }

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
  if (!base) throw new Error('Set up the relay first (My log)');
  const ck = `board:${icao}`;
  if (!fresh) {
    try {
      const c = JSON.parse(localStorage.getItem(ck) ?? 'null');
      if (c && Date.now() - c.fetchedAt < 45 * 60000) return { ...c, list: parseBoard(c), cached: true };
    } catch {}
  }
  const r = await get(`${base}/board?icao=${icao}${fresh ? '&fresh=1' : ''}`);
  const body = await r.json().catch(() => ({}));
  if (r.status === 404 || (!r.ok && !body.error)) throw new Error('Your relay is out of date: update the script to get airport boards');
  if (!r.ok) throw new Error(body.error);
  try { localStorage.setItem(ck, JSON.stringify(body)); } catch {}
  return { ...body, list: parseBoard(body), cached: r.headers.get('X-Board-Cache') === 'hit' };
}
