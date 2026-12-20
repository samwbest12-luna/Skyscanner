import test from 'node:test';
import assert from 'node:assert/strict';
import { computeGame, gains } from '../game.js';
import { DEX_AIRLINES, DEX_SETS, DEX_TYPES, dexAirline, dexType } from '../dex.js';
import { silhouette, SHAPE_NAMES } from '../dexart.js';

const C = (reg, type, at, more = {}) => ({ uid: `${reg}-${at}`, reg, type, seenAt: new Date(at).toISOString(), lat: 51.47, lon: -0.45, ...more });
const t0 = Date.UTC(2026, 11, 20, 12);

test('dex lists: unique codes, every tier used, silhouettes exist', () => {
  for (const list of [DEX_TYPES, DEX_AIRLINES]) {
    const seen = new Set();
    for (const e of list) for (const c of e.codes) { assert.ok(!seen.has(c), `duplicate code ${c}`); seen.add(c); }
    assert.deepEqual(new Set(list.map((e) => e.tier.key)), new Set(['common', 'uncommon', 'rare', 'epic', 'legendary']));
  }
  assert.ok(DEX_TYPES.length >= 120 && DEX_AIRLINES.length >= 100);
  for (const e of DEX_TYPES) assert.ok(SHAPE_NAMES.includes(e.shape), `${e.name} shape ${e.shape}`);
  for (const s of DEX_SETS) for (const id of s.ids ?? []) assert.ok(DEX_TYPES.some((e) => e.id === id), id);
  for (const s of DEX_SETS) for (const id of s.air ?? []) assert.ok(DEX_AIRLINES.some((e) => e.id === id), id);
  assert.match(silhouette('heli'), /^<svg/);
});

test('dex lookups: type codes and airline by callsign or operator name', () => {
  assert.equal(dexType('A320').name, 'Airbus A320');
  assert.equal(dexType('a20n').id, 'A20N');
  assert.equal(dexType('AT76').id, 'AT76');
  assert.equal(dexType('AT75').id, 'AT76'); // variants of ATR 72 share an entry
  assert.equal(dexType('ZZZZ'), null);
  assert.equal(dexAirline({ call: 'EXS19CK' }).name, 'Jet2');
  assert.equal(dexAirline({ call: 'SHT8K' }).name, 'British Airways');
  assert.equal(dexAirline({ call: 'G-ABCD', operator: 'Ryanair' }).name, 'Ryanair');
  assert.equal(dexAirline({ operator: 'Binter Canarias' }).id, 'IBB');
  assert.equal(dexAirline({ call: 'N123AB' }), null);
  assert.equal(DEX_TYPES[0].no, 1);
  assert.equal(dexType('C172').tier.key, 'common');
  assert.equal(dexType('A337').tier.key, 'legendary');
});

test('first catch of a type/airline scores once, by tier; verified:false scores nothing', () => {
  const a = C('G-EZAA', 'A320', t0, { call: 'EZY12', verified: true });
  const b = C('G-EZAB', 'A320', t0 + 60000, { call: 'EZY13', verified: true });
  const g = computeGame([a, b]);
  const dex = g.events.filter((e) => e.kind === 'dex');
  assert.deepEqual(dex.map((e) => e.id).sort(), ['airline:EZY', 'type:A320']);
  assert.equal(dex.find((e) => e.id === 'type:A320').xp, dexType('A320').tier.xp);
  assert.equal(g.dex.types.get('A320').uids.length, 2);
  assert.equal(g.stats.dexTypes, 1); assert.equal(g.stats.dexAirlines, 1);
  assert.deepEqual(g.per.get(a.uid).dexNew.map((x) => x.kind), ['type', 'airline']);
  assert.equal(g.per.get(b.uid).dexNew.length, 0);
  const none = computeGame([C('G-EZAA', 'A320', t0, { call: 'EZY12', verified: false })]);
  assert.equal(none.dex.types.size, 0);
  assert.ok(!computeGame([]).missions.some((m) => m.id === 'types' || m.id === 'airlines'));
});

test('sets and milestones', () => {
  const ids = ['A319', 'A320', 'A321', 'A20N', 'A21N'];
  const list = ids.map((id, i) => C(`G-AA${i}A`, id, t0 + i * 60000));
  const before = computeGame(list.slice(0, 4)), after = computeGame(list);
  assert.ok(!before.dex.done.has('a32x'));
  assert.ok(after.dex.done.has('a32x'));
  assert.ok(gains(before, after).unlocked.some((e) => e.kind === 'dexset' && e.id === 'a32x'));
  const need = Math.ceil(0.1 * DEX_TYPES.length);
  const many = DEX_TYPES.slice(0, need).map((e, i) => C(`G-B${String(i).padStart(3, '0')}`, e.codes[0], t0 + i * 60000));
  const g = computeGame(many);
  assert.ok(g.events.some((e) => e.kind === 'dexm' && e.id === 'types:0'));
  assert.ok(!computeGame(many.slice(1)).events.some((e) => e.kind === 'dexm'));
});
