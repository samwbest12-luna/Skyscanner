import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bearing, cameraDirection, dist, elev, normReg, parseFeed, rank, skyAngle, skyPositions } from '../geo.js';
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
