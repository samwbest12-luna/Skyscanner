// Identify-from-a-photo: EXIF reading, adsb.fi history parsing, ranking, and the relay routes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readExif, parseOffset } from '../exif.js';
import { heatmapUrl, slotsFor, readHeatmap, positionsAt, historyAt } from '../relay/history.js';
import { photoRank, skyPositions } from '../geo.js';
import { handle } from '../relay/core.js';

const fx = (n) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url));

test('EXIF: iPhone-style photo gives UTC time, place and camera heading', () => {
  const x = readExif(fx('iphone-like.jpg'));
  assert.equal(new Date(x.time).toISOString(), '2026-12-18T10:10:07.420Z');
  assert.equal(x.timeFrom, 'offset');
  assert.equal(x.tzMin, 0);
  assert.ok(Math.abs(x.lat - 51.47) < 1e-9 && Math.abs(x.lon + 0.45) < 1e-9);
  assert.equal(x.altM, 25.5);
  assert.equal(x.dir, 270.25);
});
test('EXIF: GPS time used when there is no offset, and the zone worked out from it', () => {
  const x = readExif(fx('gps-time-only.jpg'));
  assert.equal(new Date(x.time).toISOString(), '2026-07-01T14:00:00.000Z');
  assert.equal(x.timeFrom, 'gps');
  assert.equal(x.tzMin, 60);
  assert.ok(x.lat < 0 && x.lon < 0);
});
test('EXIF: none -> null', () => { assert.equal(readExif(fx('no-exif.jpg')), null); });
test('parseOffset', () => { assert.equal(parseOffset('+01:00'), 60); assert.equal(parseOffset('-05:30'), -330); assert.equal(parseOffset('x'), null); });

test('heatmap file names: half-hour slots in UTC', () => {
  assert.equal(heatmapUrl(Date.parse('2026-12-18T10:10:00Z')), 'https://globe.adsb.fi/globe_history/2026/12/18/heatmap/20.bin.ttf');
  assert.equal(heatmapUrl(Date.parse('2026-01-02T23:59:00Z')), 'https://globe.adsb.fi/globe_history/2026/01/02/heatmap/47.bin.ttf');
  assert.equal(slotsFor(Date.parse('2026-12-18T10:10:00Z'), 120000).length, 1);
  assert.equal(slotsFor(Date.parse('2026-12-18T10:29:00Z'), 120000).length, 2); // spills into 10:30
});

// Build a heatmap buffer like adsb.fi's: snapshot markers, callsign records, positions.
function heatmap(snaps) {
  const words = [];
  for (const { t, pts } of snaps) {
    words.push(0x0e7f7c9d, Math.floor(t / 4294967296), t % 4294967296 | 0, 0);
    for (const p of pts) {
      if (p.call) {
        const b = Buffer.alloc(8, 32); b.write(p.call);
        words.push(parseInt(p.hex, 16), 0x40000000 + 1000, b.readInt32LE(0), b.readInt32LE(4));
      }
      const alt = p.ground ? -123 : Math.round(p.alt / 25);
      words.push(parseInt(p.hex, 16), Math.round(p.lat * 1e6), Math.round(p.lon * 1e6), ((Math.round((p.gs ?? 0) * 10) << 16) | (alt & 0xffff)));
    }
  }
  const buf = Buffer.alloc(words.length * 4);
  words.forEach((w, i) => buf.writeInt32LE(w | 0, i * 4));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}
const T0 = Date.parse('2026-12-18T10:10:00Z');
const FILE = heatmap([
  { t: T0, pts: [{ hex: '400d5a', call: 'BAW358', lat: 51.47, lon: -0.40, alt: 2000, gs: 150 }, { hex: 'abc123', lat: 51.60, lon: -0.45, alt: 30000, gs: 450 },
    { hex: 'ffffff', lat: 40, lon: 3, alt: 30000, gs: 450 }] },
  { t: T0 + 30000, pts: [{ hex: '400d5a', lat: 51.47, lon: -0.42, alt: 1800, gs: 150 }, { hex: 'abc123', lat: 51.60, lon: -0.40, alt: 30000, gs: 450 }] },
]);

test('readHeatmap: times, callsigns, box filter, altitude and speed', () => {
  const { points, calls } = readHeatmap(FILE, { latMin: 51, latMax: 52, lonMin: -1, lonMax: 0 }, 0, Infinity);
  assert.equal(points.length, 4); // the one near Madrid is outside the box
  assert.equal(calls['400d5a'], 'BAW358');
  const p = points.find((x) => x.hex === '400d5a' && x.t === T0);
  assert.equal(p.altFt, 2000); assert.equal(p.gs, 150); assert.equal(p.lat, 51.47);
});
test('positionsAt: interpolates between snapshots and adds track', () => {
  const { points, calls } = readHeatmap(FILE, { latMin: 51, latMax: 52, lonMin: -1, lonMax: 0 }, 0, Infinity);
  const ac = positionsAt(points, calls, T0 + 15000, { lat: 51.47, lon: -0.45 }, 40);
  const b = ac.find((a) => a.hex === '400d5a');
  assert.ok(Math.abs(b.lon + 0.41) < 1e-6);
  assert.equal(b.alt_baro, 1900);
  assert.equal(b.flight, 'BAW358');
  assert.ok(Math.abs(b.track - 270) < 1);
  // nothing more than 10 min from a fix
  assert.equal(positionsAt(points, calls, T0 + 700000, null, 40).length, 0);
});
test('positionsAt: a plane first picked up climbing is flown back to the runway, not past it', () => {
  // Climbing 1800 -> 2400 ft in 30 s (20 ft/s) at 150 kt heading west, first seen 2 min after the photo.
  const pts = [
    { t: T0 + 120000, hex: 'aaaaaa', lat: 28.05, lon: -16.60, altFt: 1800, ground: false, gs: 150 },
    { t: T0 + 150000, hex: 'aaaaaa', lat: 28.05, lon: -16.625, altFt: 2400, ground: false, gs: 150 },
  ];
  const [a] = positionsAt(pts, {}, T0, null, 40);
  assert.equal(a.dt, 120);
  assert.equal(a.alt_baro, 'ground');
  // 1800 ft at 20 ft/s = 90 s back at 150 kt ≈ 6.9 km east of the first fix, not the full 2 min (≈9.3 km)
  const km = (a.lon - -16.60) * 111.32 * Math.cos(28.05 * Math.PI / 180);
  assert.ok(km > 6 && km < 8, `km ${km}`);
  // 8 min away: listed, at the fix itself, not guessed
  const [b] = positionsAt(pts.map((p) => ({ ...p, t: p.t + 360000 })), {}, T0, null, 40);
  assert.equal(b.dt, 480);
  assert.equal(b.alt_baro, 1800);
});
test('historyAt: missing files reported, others used', async () => {
  const r = await historyAt(51.47, -0.45, T0 + 15000, 40, async (u) => (u.endsWith('/20.bin.ttf') ? FILE : null));
  assert.equal(r.files.length, 2); // ±10 min reaches back into the 09:30 file
  assert.equal(r.files.filter((f) => f.ok).length, 1);
  assert.equal(r.ac.length, 2);
});

test('photoRank: camera heading beats distance; no heading means closest first', () => {
  const obs = { lat: 51.47, lon: -0.45, altM: 0 };
  const list = [
    { hex: 'a', lat: 51.47, lon: -0.40, altFt: 2000, ageS: 0 }, // ~3.5 km east
    { hex: 'b', lat: 51.47, lon: -0.60, altFt: 5000, ageS: 0 }, // ~10 km west
  ];
  const sky = skyPositions(obs, list);
  assert.equal(photoRank(sky, null)[0].ac.hex, 'a');
  const west = photoRank(sky, 270);
  assert.equal(west[0].ac.hex, 'b');
  assert.ok(west[0].confidence > west[1].confidence);
});

test('relay /history: answers from the heatmap; 404 when the half hour is not out yet', async () => {
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async (u) => (String(u).endsWith('/20.bin.ttf') ? new Response(FILE) : new Response('', { status: 404 }));
    let r = await handle(new Request(`https://x/history?lat=51.47&lon=-0.45&t=${T0 + 15000}&km=20`));
    assert.equal(r.status, 200);
    const b = await r.json();
    assert.equal(b.ac.length, 2);
    r = await handle(new Request(`https://x/history?lat=51.47&lon=-0.45&t=${T0 + 3600000}&km=20`));
    assert.equal(r.status, 404);
    r = await handle(new Request(`https://x/history?lat=51.47&lon=-0.45&t=${Date.now() + 60000}`));
    assert.equal(r.status, 400);
  } finally { globalThis.fetch = real; }
});

test('relay /board?t=: relative window within a day, local times (from tz) when older', async () => {
  const real = globalThis.fetch;
  const seen = [];
  try {
    globalThis.fetch = async (u) => { seen.push(String(u)); return new Response('{"arrivals":[],"departures":[]}'); };
    const env = { RAPIDAPI_KEY: 'k' };
    let r = await handle(new Request(`https://x/board?icao=EGLL&t=${Date.now() - 3 * 3600000}`), env);
    assert.equal(r.status, 200);
    assert.match(seen.at(-1), /EGLL\?offsetMinutes=-24\d&durationMinutes=120/);
    r = await handle(new Request(`https://x/board?icao=GCTS&t=${Date.parse('2026-07-01T14:00:00Z')}&tz=60`), env);
    if (Date.now() - Date.parse('2026-07-01T14:00:00Z') < 366 * 864e5) {
      assert.equal(r.status, 200);
      assert.match(seen.at(-1), /GCTS\/2026-07-01T14:00\/2026-07-01T16:00\?/);
    }
    r = await handle(new Request(`https://x/board?icao=EGLL&t=${Date.now() - 3 * 864e5}`), env);
    assert.equal(r.status, 400); // no tz
  } finally { globalThis.fetch = real; }
});
