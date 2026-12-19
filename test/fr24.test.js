import test from 'node:test';
import assert from 'node:assert/strict';
import { fr24ToAc } from '../relay/core.js';

test('fr24ToAc: rows -> readsb-style aircraft, ground and stats skipped', () => {
  const data = {
    full_count: 14816, version: 4,
    '430bcc02': ['48C2B6', 27.8596, -16.5979, 273, 6000, 293, '', 'F-BDWY1', 'B38M', 'SP-RZX', 1000, 'KRK', 'TFS', 'FR2655', 0, -1408, 'RYR76MR', 0, 'RYR'],
    '430c5c09': ['4D2302', 28.0442, -16.579, 188, 0, 10, '', 'F-BDWY1', 'B38M', '9H-VUD', 1005, 'TFS', 'NUE', 'FR274', 1, 0, '', 0, 'MAY'],
  };
  const [a, g] = fr24ToAc(data, 1010);
  assert.equal(a.hex, '48c2b6'); assert.equal(a.r, 'SP-RZX'); assert.equal(a.t, 'B38M'); assert.equal(a.flight, 'RYR76MR');
  assert.equal(a.alt_baro, 6000); assert.equal(a.baro_rate, -1408); assert.equal(a.seen_pos, 10); assert.equal(a.route, 'KRK-TFS');
  assert.equal(g.alt_baro, 'ground'); assert.equal(g.flight, 'FR274'); assert.equal(g.baro_rate, undefined);
  assert.equal(fr24ToAc(data).length, 2);
});
