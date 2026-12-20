// Photo check via Google's Gemini API (free tier, key in GEMINI_API_KEY on Vercel). The phone sends its photo
// (plus an automatic crop around the plane when it found one) and the flights it's choosing between; Gemini says
// what airline and type it can see and how well each candidate fits. The app only uses this to reorder its
// list, never to drop anything.

// MODELS = [best, quick]. Measured on prod 2026-12-19: gemini-3.8-flash still takes over 15 s per photo even with
// thinking 'low' (free tier), gemini-3.5-flash-lite answers in 1-4 s and reads liveries fine but not distant
// silhouettes. So the app asks the quick one first (tier 'quick') and only asks the best one (tier 'best') in
// the background when the quick answer was unsure. Checked against Google's model list 2026-12-19.
export const MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite'];
// Fewest thinking tokens each model accepts (gemini-3.8-flash has no 'minimal'; Gemma takes no thinking setting).
export const thinkingFor = (model) => (/gemma/.test(model) ? null : /lite/.test(model) ? 'minimal' : 'low');
const clip = (s, n) => String(s ?? '').replace(/[\r\n|]+/g, ' ').trim().slice(0, n);

export function buildPrompt(candidates) {
  const rows = candidates.map((c) => [clip(c.id, 8), clip(c.airline, 60) || 'unknown', clip(c.model, 60) || 'unknown', clip(c.reg, 12) || '?', clip(c.flight, 10) || '?', clip(c.where, 60) || '?'].join(' | ')).join('\n');
  return `You are an expert plane spotter. The first image is a photo of one aircraft; a second image, if present, is an automatic close-up crop around it.

1. From what is actually visible (livery, tail logo, titles, engines, winglets, fuselage length, tail shape), say which airline operates it and which aircraft type it is, as precisely as the photo allows (e.g. "Boeing 737-800", "Airbus A320neo"). Give honest confidences from 0 to 1. Use "unknown" and a low confidence when the photo doesn't show it: a distant silhouette has no readable airline.
2. Give the registration only if its letters are clearly legible; otherwise an empty string.
3. Say whether the paint scheme is a special or non-standard livery (retro/heritage colours, anniversary, sponsor or sports-team scheme, one-off artwork, a different airline's colours) rather than the operator's normal livery, with a few words on what it is. Plain white or a normal livery = false.
4. For every candidate flight below, score 0 to 1 how consistent the photo is with it: airline livery and aircraft type first; a registration you can actually read settles it; where it was (on the ground, landing, cruising height) only counts where the photo plainly contradicts it. The airline may be the registered owner or a callsign code (e.g. TOM = TUI, EZY = easyJet). Candidates that look the same get the same score. If the photo can't separate them, give similar scores; if none fits, score them all low.

Candidates (id | airline | aircraft | registration | flight | where it was):
${rows}`;
}

export const SCHEMA = {
  type: 'OBJECT',
  properties: {
    airline: { type: 'STRING' },
    airlineConfidence: { type: 'NUMBER' },
    aircraftType: { type: 'STRING' },
    typeConfidence: { type: 'NUMBER' },
    registration: { type: 'STRING' },
    specialLivery: { type: 'BOOLEAN', description: 'True only for a special / non-standard paint scheme' },
    liveryNote: { type: 'STRING', description: 'What the special livery is, or empty' },
    features: { type: 'STRING', description: 'Short note of the visual clues used' },
    candidates: { type: 'ARRAY', items: { type: 'OBJECT', properties: { id: { type: 'STRING' }, score: { type: 'NUMBER' } }, required: ['id', 'score'] } },
  },
  required: ['airline', 'airlineConfidence', 'aircraftType', 'typeConfidence', 'registration', 'specialLivery', 'liveryNote', 'features', 'candidates'],
  propertyOrdering: ['features', 'airline', 'airlineConfidence', 'aircraftType', 'typeConfidence', 'registration', 'specialLivery', 'liveryNote', 'candidates'],
};

// No temperature/topP/topK: deprecated from Gemini 3.6 Flash / 3.5 Flash-Lite on (ignored now, an error later).
export function buildRequest(images, candidates, model = MODELS[0]) {
  const level = thinkingFor(model);
  return {
    contents: [{ role: 'user', parts: [{ text: buildPrompt(candidates) }, ...images.map((data) => ({ inline_data: { mime_type: 'image/jpeg', data } }))] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, ...(level ? { thinkingConfig: { thinkingLevel: level } } : {}) },
  };
}

const unit = (x) => (Number.isFinite(+x) ? Math.max(0, Math.min(1, +x)) : 0);

/** Gemini's reply -> { airline, airlineConfidence, aircraftType, typeConfidence, registration, features, scores: { id: 0..1 } } */
export function parseReply(body, candidates) {
  const text = body?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  let j;
  try { j = JSON.parse(text); } catch { throw new Error(`Gemini sent no usable answer${body?.candidates?.[0]?.finishReason ? ` (${body.candidates[0].finishReason})` : ''}`); }
  const ids = new Set(candidates.map((c) => String(c.id)));
  const scores = {};
  for (const c of Array.isArray(j.candidates) ? j.candidates : []) if (ids.has(String(c.id))) scores[c.id] = unit(c.score);
  const reg = clip(j.registration, 12).toUpperCase();
  return {
    airline: clip(j.airline, 60) || 'unknown', airlineConfidence: unit(j.airlineConfidence),
    aircraftType: clip(j.aircraftType, 60) || 'unknown', typeConfidence: unit(j.typeConfidence),
    registration: /^[A-Z0-9-]{3,10}$/.test(reg) ? reg : '', features: clip(j.features, 200), scores,
    specialLivery: j.specialLivery === true, liveryNote: j.specialLivery === true ? clip(j.liveryNote, 80) : '',
  };
}

/**
 * body = { images: [base64 jpeg, ...] (1-2), candidates: [{ id, airline, model, reg, flight, where }], tier }
 * tier 'quick': quick model (12 s), then the best one if that's busy. 'best': the best model only (40 s).
 * Anything else: best (15 s) then quick (10 s). Always one request at a time.
 */
const BUDGET = 55000;
let RETRY_WAIT = 2000;
export const setRetryWait = (ms) => { RETRY_WAIT = ms; }; // tests
let spare = { at: 0, list: [] };
/** Other Gemini 3+ Flash models this key can use (the model list is free to read; cached for an hour). Lite first. */
export async function spareModels(env, fetchFn, skip) {
  if (Date.now() - spare.at > 3600000) {
    try {
      const r = await fetchFn('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { headers: { 'x-goog-api-key': env.GEMINI_API_KEY } });
      const models = r.ok ? (await r.json()).models ?? [] : [];
      const list = models.filter((m) => (m.supportedGenerationMethods ?? ['generateContent']).includes('generateContent'))
        .map((m) => String(m.name).replace(/^models\//, ''))
        .filter((n) => /^gemini-(?:[3-9][\d.]*-flash(?:-lite)?|flash(?:-lite)?-latest)$/.test(n));
      spare = { at: r.ok ? Date.now() : 0, list: list.sort((a, b) => /lite/.test(b) - /lite/.test(a)) };
    } catch { spare = { at: 0, list: [] }; }
  }
  return spare.list.filter((m) => !skip.has(m)).slice(0, 2);
}

export async function checkPhoto(body, env, fetchFn = fetch) {
  const images = Array.isArray(body?.images) ? body.images.filter((s) => typeof s === 'string' && /^[A-Za-z0-9+/=]+$/.test(s)).slice(0, 2) : [];
  const candidates = (Array.isArray(body?.candidates) ? body.candidates : []).slice(0, 30).map((c) => ({ id: clip(c?.id, 8), airline: clip(c?.airline, 60), model: clip(c?.model, 60), reg: clip(c?.reg, 12), flight: clip(c?.flight, 10), where: clip(c?.where, 60) }));
  if (!images.length) throw Object.assign(new Error('no photo'), { status: 400 });
  if (images.reduce((n, s) => n + s.length, 0) > 3_500_000) throw Object.assign(new Error('photo too big'), { status: 413 });
  const [best, quick = best] = /^[a-z0-9.,-]{3,200}$/.test(env.GEMINI_MODEL ?? '') ? env.GEMINI_MODEL.split(',') : MODELS;
  const plan = body?.tier === 'quick' ? [[quick, 12000], [best, 30000]] : body?.tier === 'best' ? [[best, 40000]] : [[best, 15000], [quick, 10000]];
  const tried = [], t0 = Date.now();
  const call = async (model, ms) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    let r, reply;
    try {
      r = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
        body: JSON.stringify(buildRequest(images, candidates, model)),
      });
      reply = await r.json().catch(() => ({}));
    } catch (e) { tried.push(`${model}: ${e.name === 'AbortError' ? 'timed out' : e.message}`); return null; }
    finally { clearTimeout(timer); }
    if (r.ok) {
      try { return { model, ms: Date.now() - t0, tried, ...parseReply(reply, candidates) }; } catch (e) { tried.push(`${model}: ${e.message}`); return null; }
    }
    const msg = reply?.error?.message ?? `HTTP ${r.status}`;
    if (r.status === 401 || r.status === 403 || /api key/i.test(msg)) throw Object.assign(new Error(`Gemini: ${msg}`), { status: 502 });
    tried.push(`${model}: ${r.status === 429 ? 'free quota used up for now' : /high demand|overloaded/i.test(msg) ? 'busy (Google overloaded)' : msg.slice(0, 80)}`); // busy or quota
    return null;
  };
  // Strictly one after the other: the next model is only asked when the one before was busy (429/503), failed,
  // sent nothing usable or took too long. `tried` in the answer says what was skipped and why.
  // Everything stays inside BUDGET so Vercel (60 s) never cuts us off mid-answer.
  const left = () => BUDGET - (Date.now() - t0);
  const run = async (m, ms, again = false) => {
    if ((!again && tried.some((t) => t.startsWith(`${m}:`))) || left() < 4000) return null;
    return call(m, Math.min(ms, left()));
  };
  for (const [m, ms] of plan) { const v = await run(m, ms); if (v) return v; }
  // Both usual models busy (free tier "high demand" spikes). Not for the background 'best' run: the phone
  // already has an answer then. Try other Flash models this key is offered, then the quick one once more.
  if (body?.tier !== 'best') {
    for (const m of await spareModels(env, fetchFn, new Set(plan.map(([x]) => x)))) { const v = await run(m, 12000); if (v) return v; }
    if (left() > 6000) {
      await new Promise((ok) => setTimeout(ok, RETRY_WAIT));
      const v = await run(quick, 12000, true);
      if (v) return v;
    }
  }
  throw Object.assign(new Error(`Gemini didn't answer (${tried.join('; ')})`), { status: 503 });
}
