import { parseFeed } from './geo.js';

// The ADS-B feeds don't allow browser (CORS) requests, so the app talks to a small
// Cloudflare Worker relay (relay/worker.js) that fetches adsb.fi, then airplanes.live,
// then adsb.lol. The relay URL is entered once in the app and kept on the phone.
export const FEED_SITES = { 'adsb.fi': 'https://adsb.fi', 'airplanes.live': 'https://airplanes.live', 'adsb.lol': 'https://adsb.lol' };
const DEFAULT_RELAY = '';

function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} }

export function relayUrl() { return (lsGet('relay') || DEFAULT_RELAY).replace(/\/+$/, ''); }
export function setRelayUrl(u) {
  u = String(u || '').trim();
  if (u && !/^https?:\/\//i.test(u)) u = `https://${u}`;
  lsSet('relay', u.replace(/\/+$/, ''));
}

async function get(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10000);
  try { return await fetch(url, { signal: ctl.signal }); } finally { clearTimeout(t); }
}

export async function fetchNearby(lat, lon, nm = 25) {
  const base = relayUrl();
  if (!base) throw new Error('No relay set up yet. Add it under My log');
  let r;
  try { r = await get(`${base}/near?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&nm=${nm}`); }
  catch (e) { throw new Error(e.name === 'AbortError' ? 'relay timed out' : 'relay unreachable (check the URL)'); }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `relay HTTP ${r.status}`);
  const name = body.feed ?? 'ADS-B';
  return { list: parseFeed(body), feed: { name, site: FEED_SITES[name] ?? 'https://adsb.fi' } };
}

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
