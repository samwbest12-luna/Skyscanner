import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardNow, nearestAirport, parseBoard, bearing, cameraDirection, dist, elev, mergeTraffic, normReg, parseFeed, parseOpenSky, rank, skyAngle, skyPositions } from '../geo.js';
const near = (a, b, t) => assert.ok(Math.abs(a - b) <= t, `${a} vs ${b}`);
const angNear = (a, b, t) => near(((a - b + 540) % 360) - 180, 0, t);

test('distance/bearing LHR->LGW', () => { near(dist(51.47, -0.4543, 51.1537, -0.1821) / 1000, 40.4, 0.6); near(bearing(51.47, -0.4543, 51.1537, -0.1821), 152, 2); });
test('elevation', () => { near(elev(10000, 3048, 0), 16.9, 0.3); });
test('sky angle near zenith', () => { near(skyAngle(10, 89, 190, 89), 2, 1e-6); });

test('camera direction from device orientation', () => {
  // Upright portrait, alpha 0: camera faces frame-north, level
  let c = cameraDirection(0, 90, 0); angNear(c.az, 0, 0.01); near(c.el, 0, 0.01);
  // Tilted back 30° so camera looks up 30°
  c = cameraDirection(0, 120, 0); angNear(c.az, 0, 0.01); near(c.el, 30, 0.01);
  // Turned left 90° (alpha +90 is counter-clockwise): camera faces west
  c = cameraDirection(90, 90, 0); angNear(c.az, 270, 0.01);
  // Flat face down: camera straight up
  c = cameraDirection(0, 180, 0); near(c.el, 90, 0.01);
  // Flat face up: camera straight down; top edge heading = -alpha
  c = cameraDirection(30, 0, 0); near(c.el, -90, 0.01); angNear(c.topAz, 330, 0.01);
});

const ac = (hex, reg, lat, lon, altFt) => ({ hex, reg, type: 'A320', lat, lon, altFt, ground: false, gs: null, track: null, ageS: 0 });
test('ranking', () => {
  const obs = { lat: 51.5, lon: 0, altM: 20 };
  const sky = skyPositions(obs, [ac('a', 'G-NRTH', 51.6, 0, 8000), ac('b', 'G-EAST', 51.5, 0.16, 8000), ac('c', 'G-FARR', 52.2, 0, 36000)]);
  const r = rank(sky, 5, 20);
  assert.equal(r[0].ac.reg, 'G-NRTH');
  assert.ok(!r.some((x) => x.ac.reg === 'G-EAST'));
  assert.equal(rank(sky, 345, null)[0].ac.reg, 'G-NRTH');
});
test('extrapolation', () => {
  const [p] = skyPositions({ lat: 51.5, lon: 0, altM: 0 }, [{ ...ac('a', 'X', 51.5, 0.1, 5000), gs: 300, track: 90, ageS: 10 }]);
  near(p.d / 1000, 6.94 + 1.54, 0.1);
});
test('registrations', () => {
  for (const [i, o] of [['geupt', 'G-EUPT'], ['EIDVM', 'EI-DVM'], ['daixa', 'D-AIXA'], ['HBJCA', 'HB-JCA'], ['n 123ab', 'N123AB'], ['cfgkz', 'C-FGKZ'], ['ja873a', 'JA873A'], ['G-EUPT', 'G-EUPT']])
    assert.equal(normReg(i), o);
});
test('feed parsing', () => {
  const l = parseFeed({ ac: [
    { hex: '406b8e', r: 'G-EUPT', t: 'A319', flight: 'BAW123  ', lat: 51.5, lon: -0.4, alt_baro: 12000, alt_geom: 12350, gs: 280, track: 270, seen_pos: 1.2 },
    { hex: '~abc123', alt_baro: 'ground', lat: 51.47, lon: -0.45 }, { hex: 'x', r: 'G-XXXX' }] });
  assert.equal(l.length, 2); assert.equal(l[0].call, 'BAW123'); assert.equal(l[0].altFt, 12350);
  assert.equal(l[1].hex, 'abc123'); assert.equal(l[1].altFt, null);
});

test('opensky parsing', () => {
  const l = parseOpenSky({ time: 1000, states: [
    ['4ca1fa', 'RYR87LQ ', 'Ireland', 995, 999, -0.3, 51.4, 600, false, 75, 270, -3.5, null, 640, null, false, 2, 0],
    ['abc', null, 'X', null, 999, null, null, null, true, 0, 0, 0, null, null, null, false, 0, 0]] });
  assert.equal(l.length, 1);
  assert.equal(l[0].call, 'RYR87LQ'); near(l[0].altFt, 2100, 1); near(l[0].gs, 145.8, 0.1); near(l[0].ageS, 5, 0.01);
  near(l[0].rate, -689, 1); assert.equal(l[0].src, 'mlat');
});
test('merge keeps freshest position and fills gaps', () => {
  const a = { ...ac('4ca1fa', 'EI-DVM', 51.4, -0.3, 2000), ageS: 10, call: null };
  const b = { ...ac('4ca1fa', null, 51.41, -0.31, 1800), ageS: 1, call: 'RYR87LQ', type: null };
  const c = ac('zzz', 'G-ONLY', 51, 0, 1000);
  const m = mergeTraffic([{ list: [a, c], at: 1000 }, { list: [b], at: 1000 }], 1000);
  assert.equal(m.length, 2);
  const x = m.find((q) => q.hex === '4ca1fa');
  assert.equal(x.lat, 51.41); assert.equal(x.reg, 'EI-DVM'); assert.equal(x.call, 'RYR87LQ'); assert.equal(x.type, 'A320');
});
test('ghost tracks extrapolate further, including descent', () => {
  const g = { ...ac('g', 'G-GHST', 51.5, 0.1, 3000), gs: 150, track: 270, rate: -700, ageS: 120, ghost: true };
  const [p] = skyPositions({ lat: 51.5, lon: 0, altM: 0 }, [g]);
  near(p.altFt, 3000 - 1400, 1);
  near(p.d / 1000, Math.abs(6.94 - 150 * 0.514444 * 120 / 1000), 0.1); // flew past overhead
  const [q] = skyPositions({ lat: 51.5, lon: 0, altM: 0 }, [{ ...g, ghost: false }]);
  near(q.altFt, 3000, 0.01); // non-ghost older than 60 s is not extrapolated
});

test('nearest airport', async () => {
  const { FALLBACK: AIRPORTS } = await import('../airports.js');
  const { readFileSync } = await import('node:fs');
  const full = JSON.parse(readFileSync(new URL('../airports.json', import.meta.url))).map(([icao, name, lat, lon]) => ({ icao, name, lat, lon }));
  assert.equal(nearestAirport(full, 28.10, -16.65).icao, 'GCTS'); // ~8 km from Tenerife South
  assert.equal(nearestAirport(full, 51.48, -0.40).icao, 'EGLL');
  assert.equal(nearestAirport(AIRPORTS, 51.48, -0.40).icao, 'EGLL');
  assert.equal(nearestAirport(AIRPORTS, 53.36, -2.30).icao, 'EGCC');
  assert.equal(nearestAirport(AIRPORTS, 30, -40), null);
});
test('airport board parsing and time window', () => {
  const b = parseBoard({
    arrivals: [{ movement: { airport: { name: 'Dublin', iata: 'DUB' }, scheduledTime: { utc: '2026-12-18 18:05Z' }, revisedTime: { utc: '2026-12-18 18:12Z' }, runway: '27L' },
      number: 'FR 87', callSign: 'RYR87LQ', status: 'Arrived', aircraft: { reg: 'EI-DWX', modeS: '4CA9F1', model: 'Boeing 737-800' }, airline: { name: 'Ryanair' } }],
    departures: [{ movement: { airport: { name: 'Malaga' }, scheduledTime: { utc: '2026-12-18 20:00Z' } }, number: 'BA 123', aircraft: { model: 'A320' } }],
  });
  assert.equal(b.length, 2);
  assert.equal(b[0].reg, 'EI-DWX'); assert.equal(b[0].hex, '4ca9f1'); assert.equal(b[0].timeKind, 'expected');
  assert.equal(b[0].time, Date.parse('2026-12-18T18:12Z'));
  const now = Date.parse('2026-12-18T18:20Z');
  const n = boardNow(b, now, 20);
  assert.equal(n.length, 1); assert.equal(n[0].call, 'RYR87LQ');
});
