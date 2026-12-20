// Photo check: finding the plane in the sky, reranking, and the relay's Gemini call (mocked).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampBox, findPlaneBox, localScores, noneMatch, regHit, rerank, strengthOf, typeFamily } from '../vision.js';
import { MODELS, buildRequest, checkPhoto, parseReply, setRetryWait, thinkingFor } from '../relay/vision.js';
setRetryWait(0);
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
test('checkPhoto: first model busy -> the next is asked; all busy -> 503', async () => {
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

test('findPlaneBox: bright sunlit plane against deep blue sky (only when there is no dark one)', () => {
  const w = 600, h = 400;
  const g = sky(w, h, (x, y) => ((Math.abs(y - 200) <= 4 && x >= 280 && x <= 340) || (x >= 305 && x <= 312 && y >= 185 && y <= 215) ? 235 : 95));
  const b = findPlaneBox(g, w, h);
  assert.ok(b && b.x <= 280 && b.x + b.w >= 340, JSON.stringify(b));
});
test('clampBox: crops near the edge are shifted in, never past the frame', () => {
  assert.deepEqual(clampBox({ x: -50, y: 900, w: 300 }, 1000, 1000), { x: 0, y: 700, w: 300, h: 300 });
  assert.deepEqual(clampBox({ x: 10, y: 10, w: 5000 }, 800, 600), { x: 200, y: 0, w: 600, h: 600 });
});
test('typeFamily / localScores: score board flights from an earlier answer without asking Gemini again', () => {
  assert.equal(typeFamily('Boeing 737-800').fam, 'b737');
  assert.equal(typeFamily('B38M').sub, 'max');
  assert.equal(typeFamily('Airbus A320neo').fam, 'a320');
  assert.equal(typeFamily('narrow-body'), null);
  const v = { airline: 'TUI', airlineConfidence: 0.9, aircraftType: 'Boeing 737-800', typeConfidence: 0.9, registration: '' };
  const s = localScores(v, [{ id: 'a', airline: 'TUI Airways', model: 'Boeing 737-800' }, { id: 'b', airline: 'Jet2', model: 'Boeing 737-800' }, { id: 'c', airline: 'easyJet', model: 'Airbus A320' }, { id: 'd', airline: '', model: '' }]);
  assert.ok(s.a > 0.9 && s.c < 0.1 && s.b === 0.5 && s.d === 0.5, JSON.stringify(s));
  assert.equal(localScores({ ...v, registration: 'G-TAWX' }, [{ id: 'x', airline: 'Jet2', model: 'A321', reg: 'GTAWX' }]).x, 1);
});
test('regHit / noneMatch', () => {
  const items = [{ r: 'G-EZTH' }, { r: 'G-TAWX' }];
  assert.equal(regHit({ registration: 'GTAWX' }, items, (x) => x.r), items[1]);
  assert.equal(regHit({ registration: '' }, items, (x) => x.r), null);
  assert.equal(noneMatch({ airlineConfidence: 0.95, typeConfidence: 0.9, scores: { a: 0.05, b: 0.1 } }), true);
  assert.equal(noneMatch({ airlineConfidence: 0.95, typeConfidence: 0.9, scores: { a: 0.9, b: 0.1 } }), false);
  assert.equal(noneMatch({ airlineConfidence: 0.2, typeConfidence: 0.3, scores: { a: 0.05 } }), false);
});
test('buildRequest: no sampling params, least thinking each model accepts', () => {
  for (const m of MODELS) {
    const g = buildRequest(['QUJD'], [{ id: 'h0', airline: 'TUI', model: '737', reg: 'G-TAWX', flight: 'TOM43K', where: 'on the ground' }], m).generationConfig;
    assert.equal(g.temperature, undefined);
    assert.equal(g.thinkingConfig.thinkingLevel, thinkingFor(m));
  }
  assert.equal(thinkingFor('gemini-3.8-flash'), 'low');
  assert.equal(thinkingFor('gemini-3.5-flash-lite'), 'minimal');
  assert.equal(buildRequest([], [], 'gemma-3-27b-it').generationConfig.thinkingConfig, undefined);
});
test('checkPhoto: one request per photo when the first model answers', async () => {
  const calls = [];
  const fetchFn = async (url) => { calls.push(url); return new Response(JSON.stringify(reply(ans))); };
  await checkPhoto({ images: ['QUJD'], candidates: [{ id: 'b5' }] }, { GEMINI_API_KEY: 'k' }, fetchFn);
  assert.equal(calls.length, 1);
});

test('checkPhoto tiers: quick asks the lite model first, best asks only the best one', async () => {
  const calls = [];
  const fake = (busy) => async (url) => {
    const m = url.match(/models\/([^:]+)/)[1];
    calls.push(m);
    return busy(m) ? new Response('{}', { status: 429 }) : new Response(JSON.stringify(reply(ans)));
  };
  const body = (tier) => ({ images: ['QUJD'], candidates: [{ id: 'b5' }], tier });
  let v = await checkPhoto(body('quick'), { GEMINI_API_KEY: 'k' }, fake(() => false));
  assert.equal(v.model, MODELS[1]); assert.deepEqual(calls, [MODELS[1]]); assert.ok(v.ms >= 0);
  calls.length = 0;
  v = await checkPhoto(body('quick'), { GEMINI_API_KEY: 'k' }, fake((m) => m === MODELS[1]));
  assert.equal(v.model, MODELS[0]); assert.match(v.tried[0], /quota/);
  calls.length = 0;
  v = await checkPhoto(body('best'), { GEMINI_API_KEY: 'k' }, fake(() => false));
  assert.deepEqual(calls, [MODELS[0]]);
  await assert.rejects(checkPhoto(body('best'), { GEMINI_API_KEY: 'k' }, fake(() => true)), (e) => e.status === 503);
  // A single model configured: asked once in the plan (not as best AND quick), plus the one deliberate retry.
  calls.length = 0;
  await assert.rejects(checkPhoto(body('quick'), { GEMINI_API_KEY: 'k', GEMINI_MODEL: 'gemini-x' }, fake(() => true)));
  assert.deepEqual(calls, ['gemini-x', 'gemini-x']);
});

test('checkPhoto: both usual models busy -> spare Flash models from the key\'s list, then one retry', async () => {
  const calls = [];
  let listed = 0;
  const fetch = async (url) => {
    if (url.includes('models?')) {
      listed++;
      return new Response(JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash', 'gemini-3-pro', 'gemini-flash-latest', 'gemma-3-27b-it'].map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) }));
    }
    const m = url.match(/models\/([^:]+)/)[1];
    calls.push(m);
    return m === 'gemini-flash-latest' ? new Response(JSON.stringify(reply(ans))) : new Response(JSON.stringify({ error: { message: 'This model is currently experiencing high demand.' } }), { status: 503 });
  };
  const body = { images: ['QUJD'], candidates: [{ id: 'b5', airline: 'TUI', model: '737' }], tier: 'quick' };
  const v = await checkPhoto(body, { GEMINI_API_KEY: 'k' }, fetch);
  assert.equal(v.model, 'gemini-flash-latest');
  assert.deepEqual(calls, ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.1-flash-lite', 'gemini-flash-latest']);
  assert.match(v.tried.join(), /busy \(Google overloaded\)/);
  // background 'best' run never fans out
  calls.length = 0;
  await assert.rejects(checkPhoto({ ...body, tier: 'best' }, { GEMINI_API_KEY: 'k' }, fetch));
  assert.deepEqual(calls, ['gemini-3.8-flash']);
});
