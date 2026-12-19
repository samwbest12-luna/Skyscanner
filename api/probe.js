// Temporary: which blocked feeds answer from Vercel's Edge runtime (different network from the Node functions).
export const config = { runtime: 'edge' };

const T = [
  ['ip', 'https://ipinfo.io/json'],
  ['OpenSky', 'https://opensky-network.org/api/states/all?lamin=51.2&lomin=-0.9&lamax=51.7&lomax=0.0'],
  ['adsb.one', 'https://api.adsb.one/v2/point/51.47/-0.45/25'],
  ['adsb.fi', 'https://opendata.adsb.fi/api/v3/lat/51.47/lon/-0.45/dist/25'],
  ['adsb.lol', 'https://api.adsb.lol/v2/point/51.47/-0.45/25'],
  ['AvioADSB', 'https://avioadsb.org/v1/point/51.47/-0.45/25'],
];

export default async function handler() {
  const out = {};
  await Promise.all(T.map(async ([name, url]) => {
    const t0 = Date.now();
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'skyscanner-personal-relay', Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      const txt = await r.text();
      out[name] = `${r.status} ${Date.now() - t0}ms ${name === 'ip' ? txt.replace(/\s+/g, ' ').slice(0, 200) : txt.length + 'b'}`;
    } catch (e) { out[name] = `ERR ${e.name} ${Date.now() - t0}ms`; }
  }));
  return new Response(JSON.stringify(out, null, 1), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
