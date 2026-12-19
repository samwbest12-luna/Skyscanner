// Photo check: finding the plane in the sky, reranking, and the relay's Gemini call (mocked).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPlaneBox, rerank, strengthOf } from '../vision.js';
import { MODELS, checkPhoto, parseReply } from '../relay/vision.js';
import { handle } from '../relay/core.js';

function sky(w, h, fn) {
  const g = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = fn(x, y);
  return g;
}

test('findPlaneBox: small dark plane in a gradient sky, with trees along the bottom', () => {
  const w = 600, h = 800;
  const g = sky(w, h, (x, y) => {
    if (y > 650) return (x * 7 + y * 13) % 200; // busy foliage
    const base = 150 + Math.round(x / 15); // sky brightening to the right
    const plane = (Math.abs(y - 350) <= 3 && x >= 300 && x <= 345) || (x >= 330 && x <= 336 && y >= 335 && y <= 350) || (x >= 310 && x <= 316 && y >= 352 && y <= 362);
    return plane ? base - 60 : base;
  });
  const b = findPlaneBox(g, w, h);
  assert.ok(b, 'found');
  assert.ok(b.x <= 300 && b.x + b.w >= 345 && b.y <= 335 && b.y + b.h >= 362, JSON.stringify(b));
  assert.ok(b.w < 120);
});
test('findPlaneBox: null for a plane against busy ground, and for plain sky', () => {
  const w = 400, h = 300;
  assert.equal(findPlaneBox(sky(w, h, (x, y) => (x * 31 + y * 17) % 160), w, h), null);
  assert.equal(findPlaneBox(sky(w, h, () => 180), w, h), null);
});

test('rerank: strong answer lifts the match, weak one barely moves, nothing is dropped', () => {
  const items = ['a', 'b', 'c', 'd', 'e'];
  const sc = { a: 0.1, b: 0.1, c: 0.1, d: 0.95, e: 0.1 };
  assert.deepEqual(rerank(items, (x) => sc[x], 1), ['d', 'a', 'b', 'c', 'e']);
  assert.deepEqual(rerank(items, (x) => sc[x], 0), items);
  assert.equal(rerank(items, (x) => sc[x], 0.2)[0], 'a');
});
test('strengthOf: needs confidence and a spread of scores', () => {
  assert.equal(strengthOf({ airlineConfidence: 0.9, typeConfidence: 0.9, scores: { a: 0.95, b: 0.1 } }), 1);
  assert.equal(strengthOf({ airlineConfidence: 0, typeConfidence: 0.3, scores: { a: 0.9, b: 0.1 } }), 0);
  assert.equal(strengthOf({ airlineConfidence: 0.9, typeConfidence: 0.9, scores: { a: 0.5, b: 0.45 } }), 0);
  assert.equal(strengthOf(null), 0);
});

const reply = (o) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(o) }] } }] });
const ans = { airline: 'TUI', airlineConfidence: 0.9, aircraftType: 'Boeing 737-800', typeConfidence: 0.9, registration: 'oo-jaf', features: 'smile', candidates: [{ id: 'b5', score: 0.95 }, { id: 'zz', score: 1 }, { id: 'b0', score: 7 }] };
test('parseReply: clamps scores, drops unknown ids, tidies the reg', () => {
  const v = parseReply(reply(ans), [{ id: 'b5' }, { id: 'b0' }]);
  assert.deepEqual(v.scores, { b5: 0.95, b0: 1 });
  assert.equal(v.registration, 'OO-JAF');
  assert.throws(() => parseReply({ candidates: [{ content: { parts: [{ text: 'nope' }] } }] }, []));
});
test('checkPhoto: best model busy -> a quick model answers; all busy -> 503', async () => {
  const calls = [];
  const fake = (busy) => async (url) => {
    const m = url.match(/models\/([^:]+)/)[1];
    calls.push(m);
    return busy(m) ? new Response(JSON.stringify({ error: { message: 'high demand' } }), { status: 503 }) : new Response(JSON.stringify(reply(ans)));
  };
  const body = { images: ['QUJD'], candidates: [{ id: 'b5', airline: 'TUI', model: '737' }] };
  const v = await checkPhoto(body, { GEMINI_API_KEY: 'k' }, fake((m) => m === MODELS[0]));
  assert.equal(v.model, MODELS[1]);
  assert.equal(v.scores.b5, 0.95);
  const w = await checkPhoto(body, { GEMINI_API_KEY: 'k' }, fake(() => false));
  assert.equal(w.model, MODELS[0]); // best one wins when it answers
  await assert.rejects(checkPhoto(body, { GEMINI_API_KEY: 'k' }, fake(() => true)), (e) => e.status === 503);
  await assert.rejects(checkPhoto({ images: [], candidates: [] }, { GEMINI_API_KEY: 'k' }, fake(() => false)), /no photo/);
});
test('relay /vision: app origin only, POST only, needs the key', async () => {
  const req = (origin, method = 'POST') => new Request('https://sky-delta-gold.vercel.app/api/relay?route=vision', { method, headers: origin ? { Origin: origin, 'Content-Type': 'application/json' } : {}, body: method === 'POST' ? '{}' : undefined });
  assert.equal((await handle(req('https://evil.example'), { GEMINI_API_KEY: 'k' })).status, 403);
  assert.equal((await handle(req('https://sky-delta-gold.vercel.app', 'GET'), { GEMINI_API_KEY: 'k' })).status, 405);
  assert.equal((await handle(req('https://sky-delta-gold.vercel.app'), {})).status, 501);
  assert.equal((await handle(req('https://sky-git-x-team.vercel.app'), { GEMINI_API_KEY: 'k' })).status, 400); // empty body: no photo
});
