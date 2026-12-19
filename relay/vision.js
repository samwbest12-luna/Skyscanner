// Photo check via Google's Gemini API (free tier, key in GEMINI_API_KEY on Vercel). The phone sends its photo
// (plus an automatic crop around the plane when it found one) and the flights it's choosing between; Gemini says
// what airline and type it can see and how well each candidate fits. The app only uses this to reorder its
// list, never to drop anything.

// Tried in order: the first is best at telling types apart (got a distant 737-800 silhouette right) but takes
// 20-35 s and is often 'high demand' on the free tier; the lite ones answer in 2-4 s and read liveries fine.
export const MODELS = ['gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest'];
const clip = (s, n) => String(s ?? '').replace(/[\r\n|]+/g, ' ').trim().slice(0, n);

export function buildPrompt(candidates) {
  const rows = candidates.map((c) => `${clip(c.id, 8)} | ${clip(c.airline, 60) || 'unknown'} | ${clip(c.model, 60) || 'unknown'}`).join('\n');
  return `You are an expert plane spotter. The first image is a photo of one aircraft; a second image, if present, is an automatic close-up crop around it.

1. From what is actually visible (livery, tail logo, titles, engines, winglets, fuselage length, tail shape), say which airline operates it and which aircraft type it is, as precisely as the photo allows (e.g. "Boeing 737-800", "Airbus A320neo"). Give honest confidences from 0 to 1. Use "unknown" and a low confidence when the photo doesn't show it: a distant silhouette has no readable airline.
2. Give the registration only if its letters are clearly legible; otherwise an empty string.
3. For every candidate flight below, score 0 to 1 how consistent the photo is with it (airline livery and aircraft type). Candidates with the same airline and type get the same score. Judge from the photo only: if it can't separate them, give similar scores.

Candidates (id | airline | aircraft):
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
    features: { type: 'STRING', description: 'Short note of the visual clues used' },
    candidates: { type: 'ARRAY', items: { type: 'OBJECT', properties: { id: { type: 'STRING' }, score: { type: 'NUMBER' } }, required: ['id', 'score'] } },
  },
  required: ['airline', 'airlineConfidence', 'aircraftType', 'typeConfidence', 'registration', 'features', 'candidates'],
  propertyOrdering: ['features', 'airline', 'airlineConfidence', 'aircraftType', 'typeConfidence', 'registration', 'candidates'],
};

export function buildRequest(images, candidates, lite = false) {
  return {
    contents: [{ role: 'user', parts: [{ text: buildPrompt(candidates) }, ...images.map((data) => ({ inline_data: { mime_type: 'image/jpeg', data } }))] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA, ...(lite ? {} : { thinkingConfig: { thinkingLevel: 'low' } }) },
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
  };
}

/** body = { images: [base64 jpeg, ...] (1-2), candidates: [{ id, airline, model }] } */
export async function checkPhoto(body, env, fetchFn = fetch) {
  const images = Array.isArray(body?.images) ? body.images.filter((s) => typeof s === 'string' && /^[A-Za-z0-9+/=]+$/.test(s)).slice(0, 2) : [];
  const candidates = (Array.isArray(body?.candidates) ? body.candidates : []).slice(0, 30).map((c) => ({ id: clip(c?.id, 8), airline: clip(c?.airline, 60), model: clip(c?.model, 60) }));
  if (!images.length) throw Object.assign(new Error('no photo'), { status: 400 });
  if (images.reduce((n, s) => n + s.length, 0) > 3_500_000) throw Object.assign(new Error('photo too big'), { status: 413 });
  const models = /^[a-z0-9.,-]{3,200}$/.test(env.GEMINI_MODEL ?? '') ? env.GEMINI_MODEL.split(',') : MODELS;
  const tried = [];
  const call = async (model, ms) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    let r, reply;
    try {
      r = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
        body: JSON.stringify(buildRequest(images, candidates, /lite|gemma/.test(model))),
      });
      reply = await r.json().catch(() => ({}));
    } catch (e) { tried.push(`${model}: ${e.name === 'AbortError' ? 'timed out' : e.message}`); return null; }
    finally { clearTimeout(timer); }
    if (r.ok) {
      try { return { model, ...parseReply(reply, candidates) }; } catch (e) { tried.push(`${model}: ${e.message}`); return null; }
    }
    const msg = reply?.error?.message ?? `HTTP ${r.status}`;
    if (r.status === 400 || r.status === 401 || r.status === 403) throw Object.assign(new Error(`Gemini: ${msg}`), { status: 502 });
    tried.push(`${model}: ${r.status === 429 ? 'free quota used up for now' : msg.slice(0, 80)}`); // busy or quota
    return null;
  };
  // The best model and the quick ones run side by side: the best one's answer wins if it comes within 25 s,
  // otherwise the first quick one that answers.
  const [best, ...quick] = models;
  const quickRun = (async () => { for (const m of quick) { const v = await call(m, 15000); if (v) return v; } return null; })();
  quickRun.catch(() => {});
  const v = (await call(best, quick.length ? 25000 : 30000)) ?? (await quickRun);
  if (v) return v;
  throw Object.assign(new Error(`Gemini didn't answer (${tried.join('; ')})`), { status: 503 });
}
