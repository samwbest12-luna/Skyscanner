import { parseFeed } from './geo.js';

// Three free community ADS-B feeds with the same (ADSBexchange v2) format. All are
// personal / non-commercial use. We try them in order, remember the one that works,
// and fall back if it fails (e.g. if a feed doesn't allow browser requests).
export const FEEDS = [
  { name: 'adsb.fi', site: 'https://adsb.fi', url: (la, lo, nm) => `https://opendata.adsb.fi/api/v3/lat/${la}/lon/${lo}/dist/${nm}` },
  { name: 'airplanes.live', site: 'https://airplanes.live', url: (la, lo, nm) => `https://api.airplanes.live/v2/point/${la}/${lo}/${nm}` },
  { name: 'adsb.lol', site: 'https://adsb.lol', url: (la, lo, nm) => `https://api.adsb.lol/v2/point/${la}/${lo}/${nm}` },
];

let preferred = Number(localStorageGet('feed') ?? 0);
function localStorageGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function localStorageSet(k, v) { try { localStorage.setItem(k, v); } catch {} }

export async function fetchNearby(lat, lon, nm = 25) {
  const la = lat.toFixed(4), lo = lon.toFixed(4);
  const order = [preferred, ...FEEDS.keys()].filter((v, i, a) => a.indexOf(v) === i);
  const errors = [];
  for (const i of order) {
    const f = FEEDS[i];
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 8000);
      const r = await fetch(f.url(la, lo, nm), { signal: ctl.signal });
      clearTimeout(timer);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const list = parseFeed(await r.json());
      if (i !== preferred) { preferred = i; localStorageSet('feed', String(i)); }
      return { list, feed: f };
    } catch (e) {
      errors.push(`${f.name}: ${e.name === 'TypeError' ? 'blocked or offline' : e.message}`);
    }
  }
  throw new Error(errors.join(' · '));
}

/** adsbdb.com aircraft details by registration or Mode-S hex. null if unknown or unreachable. */
export async function lookup(regOrHex) {
  try {
    const r = await fetch(`https://api.adsbdb.com/v0/aircraft/${encodeURIComponent(regOrHex)}`);
    if (!r.ok) return null;
    const a = (await r.json())?.response?.aircraft;
    return a ? {
      reg: a.registration, type: a.type, icao: a.icao_type, maker: a.manufacturer,
      owner: a.registered_owner, country: a.registered_owner_country_name, hex: a.mode_s,
      photo: a.url_photo_thumbnail ?? a.url_photo,
    } : null;
  } catch { return null; }
}
