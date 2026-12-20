import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, computeGame, gains, rankFor, RANKS, sortiesFor, sun, weekStart, MISSIONS } from '../game.js';

const C = (reg, type, at, more = {}) => ({ uid: `${reg}-${at}`, reg, type, seenAt: new Date(at).toISOString(), lat: 51.47, lon: -0.45, ...more });

test('ranks climb with XP', () => {
  assert.equal(rankFor(0).name, 'Cadet');
  assert.equal(rankFor(14000).name, 'Pilot Officer');
  assert.equal(rankFor(1e6).name, 'Marshal of the Royal Air Force');
  assert.equal(rankFor(1e6).next, null);
  for (let i = 1; i < RANKS.length; i++) assert.ok(RANKS[i].min > RANKS[i - 1].min);
});

test('classify: rarity by kind of aircraft', () => {
  assert.equal(classify({ type: 'A320' }).rarity.key, 'common');
  assert.equal(classify({ type: 'A320' }).maker, 'Airbus');
  assert.equal(classify({ type: 'B744' }).is.quad, true);
  assert.equal(classify({ type: 'B744' }).rarity.key, 'epic');
  assert.equal(classify({ type: 'A3ST' }).rarity.key, 'legendary');
  assert.equal(classify({ type: 'A332', operator: 'Royal Air Force' }).is.mil, true);
  assert.equal(classify({ type: null, desc: 'Boeing 737-800' }).code, 'B738');
  assert.equal(classify({ type: 'EC35' }).is.heli, true);
  assert.equal(classify({ type: 'B38M' }).maker, 'Boeing');
  assert.equal(classify({ type: 'E195' }).maker, 'Embraer');
  assert.equal(classify({ type: 'A320', specialLivery: true }).rarity.key, 'legendary');
});

test('first catch: XP lines, missions, no double counting the same plane on the same day', () => {
  const t = Date.UTC(2026, 11, 19, 12);
  const g1 = computeGame([C('G-EUPT', 'A319', t, { operator: 'British Airways', photo: {} })], { now: t });
  const p = g1.per.get(`G-EUPT-${t}`);
  assert.ok(p.newReg && p.newType && p.newOp && p.newCountry);
  assert.ok(g1.xp > 100, `xp ${g1.xp}`);
  assert.equal(g1.missions.find((m) => m.id === 'first').done, 1);
  const g2 = computeGame([C('G-EUPT', 'A319', t, { operator: 'British Airways' }), C('G-EUPT', 'A319', t + 60000, { operator: 'British Airways' })], { now: t });
  assert.equal(g2.per.get(`G-EUPT-${t + 60000}`).xp, 0);
});

test('Airbus trio, family album, streak multiplier, sorties', () => {
  const d = Date.UTC(2026, 11, 15, 12);
  const log = [C('G-EUPA', 'A319', d), C('G-EUYA', 'A320', d + 1e5), C('G-EUXA', 'A321', d + 2e5),
    C('G-EZAA', 'A319', d + 864e5), C('G-EZAB', 'A320', d + 2 * 864e5)];
  const g = computeGame(log, { now: d + 2 * 864e5 });
  const m = Object.fromEntries(g.missions.map((x) => [x.id, x]));
  assert.equal(m.airbus.done, 1);
  assert.equal(m.family.done, 1);
  assert.equal(g.streak.current, 3);
  assert.equal(g.streak.caughtToday, true);
  assert.ok(g.per.get(`G-EZAB-${d + 2 * 864e5}`).lines.some((l) => /Streak/.test(l.label)));
  assert.ok(g.events.some((e) => e.kind === 'sortie'), 'a sortie got done');
  assert.equal(sortiesFor('2026-12-19').length, 3);
  assert.deepEqual(sortiesFor('2026-12-19'), sortiesFor('2026-12-19'));
});

test('gains: tells what a new catch unlocked', () => {
  const t = Date.UTC(2026, 11, 19, 12);
  const before = computeGame([], { now: t });
  const after = computeGame([C('9H-QAA', 'B38M', t, { operator: 'Malta Air' })], { now: t });
  const g = gains(before, after);
  assert.equal(g.xp, after.xp);
  assert.ok(g.unlocked.some((e) => e.id === 'first'));
  assert.equal(g.rankUp, after.xp >= RANKS[1].min ? after.rank : null);
});

test('sun: night in London at midnight, day at noon', () => {
  assert.ok(sun(51.5, 0, Date.UTC(2026, 5, 21, 0)).el < -6);
  assert.ok(sun(51.5, 0, Date.UTC(2026, 5, 21, 12)).el > 55);
});

test('weekStart is Monday 00:00 UTC', () => {
  assert.equal(new Date(weekStart(Date.UTC(2026, 11, 19, 15))).toISOString(), '2026-12-14T00:00:00.000Z');
  assert.equal(new Date(weekStart(Date.UTC(2026, 11, 14, 0))).toISOString(), '2026-12-14T00:00:00.000Z');
});

test('every mission has a readable description and rising tiers', () => {
  const g = computeGame([]);
  for (const m of g.missions) {
    assert.ok(m.desc && !/undefined/.test(m.desc), m.id);
    const src = MISSIONS.find((x) => x.id === m.id);
    for (let i = 1; i < src.tiers.length; i++) assert.ok(src.tiers[i][0] > src.tiers[i - 1][0], m.id);
  }
  assert.ok(MISSIONS.length >= 40);
});

test('catches logged without a photo match earn nothing and count for nothing', () => {
  const t = Date.UTC(2026, 11, 19, 12);
  const g = computeGame([C('G-EUPT', 'A319', t, { verified: false }), C('G-EUPU', 'A319', t + 1000, { verified: true })], { now: t });
  assert.equal(g.catches, 1);
  assert.equal(g.stats.airframes, 1);
  assert.equal(g.per.get(`G-EUPT-${t}`), undefined);
});

test('airline sorties count a catch with no owner name via its callsign', async () => {
  const { computeGame, sortiesFor } = await import('../game.js');
  assert.deepEqual(sortiesFor('2026-12-20').map((s) => s.id), ['boeing1', 'ops2', 'ops3']);
  const mk = (reg, call, operator, t) => ({ uid: reg, reg, call, operator, type: 'A320', desc: 'A320-214', seenAt: t, verified: true });
  const g = computeGame([mk('G-AAAA', 'EXS19CK', null, '2026-12-20T09:00:00Z'), mk('G-BBBB', 'EZY12AB', null, '2026-12-20T09:10:00Z'), mk('G-CCCC', null, 'Ryanair DAC', '2026-12-20T09:20:00Z')], { now: Date.parse('2026-12-20T10:00:00Z') });
  const ops = Object.fromEntries(g.sorties.list.map((s) => [s.id, s]));
  assert.equal(ops.ops2.done, true);
  assert.equal(ops.ops3.done, true);
});
