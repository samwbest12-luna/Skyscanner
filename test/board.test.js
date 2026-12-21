// Airport board ranking (which movement was probably the plane in the sky) and the geek-corner facts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardRank, wheelsTime } from '../geo.js';
import { geekLines, regCountry, typeFacts } from '../facts.js';

const T = Date.parse('2026-12-19T10:00:00Z');
const M = 60000;
const dep = (o) => ({ dir: 'dep', number: 'X1', timeKind: 'runway', status: 'Departed', ...o });
const arr = (o) => ({ dir: 'arr', number: 'Y1', timeKind: 'runway', status: 'Arrived', ...o });

test('departure that took off after the photo was still on the ground: ranks below one that just took off', () => {
  const r = boardRank([dep({ number: 'LATE', time: T + 20 * M }), dep({ number: 'JUST', time: T - 1 * M })], T, { km: 3 });
  assert.equal(r[0].number, 'JUST');
  assert.equal(r[0].verdict, 'likely');
  assert.equal(r[1].verdict, 'unlikely');
  assert.match(r[1].why, /hadn't taken off yet/);
});

test('arrival that had already landed is on the ground; one landing a few minutes later is on approach', () => {
  const r = boardRank([arr({ number: 'DOWN', time: T - 15 * M }), arr({ number: 'APP', time: T + 2 * M })], T, { km: 8 });
  assert.equal(r[0].number, 'APP');
  assert.equal(r[0].verdict, 'likely');
  assert.match(r[1].why, /already on the ground/);
  assert.ok(r[1].p < 0.05);
});

test('departure long gone (took off 25 min before) is unlikely', () => {
  const [f] = boardRank([dep({ time: T - 25 * M })], T, { km: 3 });
  assert.equal(f.verdict, 'unlikely');
  assert.match(f.why, /long gone/);
});

test('further from the airport: arrivals a few minutes out fit better than ones landing right now', () => {
  const r = boardRank([arr({ number: 'NOW', time: T }), arr({ number: 'SOON', time: T + 5 * M })], T, { km: 25 });
  assert.equal(r[0].number, 'SOON');
});

test('gate times are turned into wheels times (taxi out ~14 min, taxi in ~6 min)', () => {
  assert.equal(wheelsTime(dep({ timeKind: 'expected', time: T })).w, T + 14 * M);
  assert.equal(wheelsTime(arr({ timeKind: 'expected', time: T })).w, T - 6 * M);
  // Scheduled-only is much fuzzier than a real runway time.
  assert.ok(wheelsTime(dep({ timeKind: 'scheduled', time: T })).sigma > wheelsTime(dep({ time: T })).sigma);
  // Pushed back 10 min before the photo = wheels up ~4 min after it: probably still taxiing, so below one
  // that actually took off a minute before.
  const r = boardRank([dep({ number: 'GATE', timeKind: 'expected', time: T - 10 * M }), dep({ number: 'RWY', time: T - M })], T, { km: 2 });
  assert.deepEqual(r.map((f) => f.number), ['RWY', 'GATE']);
  assert.match(r[1].why, /hadn't taken off yet: wheels up 4 min later/);
});

test('status when fetched bounds it: still boarding at fetch time means not airborne before then', () => {
  const fetchedAt = T + 5 * M;
  const { w, bound } = wheelsTime(dep({ timeKind: 'scheduled', status: 'Boarding', time: T - 30 * M }), fetchedAt);
  assert.equal(bound, 'notYet');
  assert.ok(w > fetchedAt);
  const [f] = boardRank([dep({ timeKind: 'scheduled', status: 'Boarding', time: T - 30 * M })], T, { km: 3, fetchedAt });
  assert.equal(f.verdict, 'unlikely');
  assert.match(f.why, /still boarding/);
  const a = wheelsTime(arr({ timeKind: 'scheduled', status: 'Arrived', time: T + 20 * M }), T + 5 * M);
  assert.equal(a.bound, 'done');
  assert.ok(a.w < T + 5 * M);
});

test('cancelled flights dropped; tracking data overrides the timetable', () => {
  const r = boardRank([dep({ number: 'C', status: 'Canceled', time: T }), dep({ number: 'G', time: T - M }), arr({ number: 'S', time: T + 20 * M })], T, {
    km: 3, track: (f) => (f.number === 'G' ? { ground: true, d: 2000 } : f.number === 'S' ? { ground: false, d: 6000 } : null),
  });
  assert.deepEqual(r.map((f) => f.number), ['S', 'G']);
  assert.ok(r[0].p >= 0.85);
  assert.match(r[1].why, /tracked on the ground/);
});

test('window: movements far from the photo time are left out', () => {
  assert.equal(boardRank([dep({ time: T + 90 * M })], T, { windowMin: 45 }).length, 0);
});

test('type facts by ICAO code and by board model text', () => {
  assert.equal(typeFacts('B738').name, 'Boeing 737-800');
  assert.equal(typeFacts(null, 'Boeing 737 MAX 8').name, 'Boeing 737 MAX 8');
  assert.equal(typeFacts(null, 'Airbus A320neo').name, 'Airbus A320neo');
  assert.equal(typeFacts(null, 'Airbus A320').name, 'Airbus A320');
  assert.equal(typeFacts(null, 'Airbus A321-200N').name, 'Airbus A321neo');
  assert.equal(typeFacts(null, 'Boeing 787-9').name, 'Boeing 787 Dreamliner');
  assert.deepEqual(typeFacts(null, 'Embraer 190'), typeFacts('E190'));
  assert.equal(typeFacts('ZZZZ', 'Cessna 172'), null);
});

test('registration country', () => {
  assert.equal(regCountry('G-EUPT').country, 'United Kingdom');
  assert.equal(regCountry('EI-DWX').country, 'Ireland');
  assert.equal(regCountry('9H-QAA').country, 'Malta');
  assert.equal(regCountry('N123AB').country, 'United States');
  assert.equal(regCountry('D2-TEA'), null); // Angola, not Germany
});

test('geek lines combine type, registry, transponder and flight', () => {
  const l = geekLines({ reg: 'EI-DWX', code: 'B738', ac: { hex: '4ca9f1', gs: 150, rate: -800 }, alt: 2500, distM: 3000,
    flight: { number: 'FR 87', dir: 'arr', other: 'Dublin', runway: '27L' } });
  const all = l.join('\n');
  assert.match(all, /Boeing 737-800: first flew/);
  assert.match(all, /registered in Ireland/);
  assert.match(all, /4CA9F1/);
  assert.match(all, /descending 800 ft\/min/);
  assert.match(all, /Runway 27L points ~270°/);
});

test('at the airport: a departure about to go (taxiing or lining up) counts; away from it, it does not', () => {
  const f = dep({ number: 'BT662', status: 'Expected', timeKind: 'expected', time: T + 2 * M }); // wheels ~T+16
  const [away] = boardRank([f], T, { km: 3 });
  const [here] = boardRank([f], T, { km: 1, onSite: true });
  assert.equal(away.verdict, 'unlikely');
  assert.notEqual(here.verdict, 'unlikely');
  assert.match(here.why, /about to go/);
});

test('at the airport: an arrival that just landed and is taxiing in still counts, even tracked on the ground', () => {
  const f = arr({ number: 'NT805', time: T - 3 * M });
  const [here] = boardRank([f], T, { km: 1, onSite: true, track: () => ({ ground: true, d: 800 }) });
  assert.notEqual(here.verdict, 'unlikely');
  const [away] = boardRank([f], T, { km: 1, track: () => ({ ground: true, d: 800 }) });
  assert.equal(away.verdict, 'unlikely');
});
