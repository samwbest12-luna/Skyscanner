// "This airframe" facts for Geek corner: Gemini with Google Search grounding looks up one registration on the web
// (MSN, first flight, delivery, previous operators, where it sits in its type's production run, notable events).
// Only lines that Google's grounding data ties to a search result are kept, each with its source links, so the
// model can't slip in made-up history. Answers are cached for good by the caller (one lookup per registration).

// Free Search grounding is offered on these (forum reports, Dec 2026); first that works wins. GEMINI_FACTS_MODEL overrides.
export const FACT_MODELS = ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-3.5-flash-lite'];
export const REG_RX = /^[A-Z0-9]{1,3}-?[A-Z0-9]{1,6}$/;
const clip = (s, n) => String(s ?? '').replace(/[^\p{L}\p{N} .,&()/'-]/gu, '').trim().slice(0, n);

export function buildFactsRequest(reg, hints = {}, model = FACT_MODELS[0]) {
  const about = [clip(hints.type, 60), clip(hints.operator, 60)].filter(Boolean).join(', ');
  const text = `Search the web for the aircraft with registration ${reg}${about ? ` (${about})` : ''}.\n` +
    'List facts about THIS specific airframe only (not the type in general): manufacturer serial number (MSN) and line number, ' +
    'first flight date, delivery date and first operator, age, previous registrations and operators, where it sits in its ' +
    "type's production run (e.g. one of the last built, the newest in a fleet), special liveries, names, notable events.\n" +
    'Rules: only facts stated in search results about this exact registration. Never guess. One fact per line, each line ' +
    'starting with "- ", under 25 words, plain text, no markdown. If you find nothing about this registration, reply only: NONE';
  const req = { contents: [{ role: 'user', parts: [{ text }] }], tools: [{ google_search: {} }] };
  if (/gemini-3/.test(model)) req.generationConfig = { thinkingConfig: { thinkingLevel: /lite/.test(model) ? 'minimal' : 'low' } };
  return req;
}

/** Keep only fact lines that the grounding data backs with at least one web source. */
export function parseFactsReply(body) {
  const cand = body?.candidates?.[0];
  const text = (cand?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  const gm = cand?.groundingMetadata ?? {};
  const chunks = (gm.groundingChunks ?? []).map((c) => ({ uri: c.web?.uri ?? null, title: c.web?.title ?? null }));
  const supports = gm.groundingSupports ?? [];
  if (/^\s*NONE\s*$/i.test(text)) return { facts: [], searched: (gm.webSearchQueries ?? []).length > 0 };
  const facts = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/^\s*[-*•]\s*/, '').replace(/\*\*/g, '').trim();
    if (line.length < 8 || /^none$/i.test(line)) continue;
    const idx = new Set();
    for (const s of supports) {
      const seg = String(s.segment?.text ?? '').replace(/^\s*[-*•]\s*/, '').replace(/\*\*/g, '').trim();
      if (seg.length >= 8 && (line.includes(seg) || seg.includes(line))) (s.groundingChunkIndices ?? []).forEach((i) => idx.add(i));
    }
    const sources = [...idx].map((i) => chunks[i]).filter((c) => c?.uri && /^https:\/\//.test(c.uri)).slice(0, 3);
    if (sources.length) facts.push({ text: line.slice(0, 240), sources });
  }
  return { facts: facts.slice(0, 8), searched: (gm.webSearchQueries ?? []).length > 0 };
}

export async function lookupAirframe(reg, hints, env, fetchFn = fetch) {
  const models = /^[a-z0-9.,-]{3,200}$/.test(env.GEMINI_FACTS_MODEL ?? '') ? env.GEMINI_FACTS_MODEL.split(',') : FACT_MODELS;
  const tried = [];
  for (const model of models) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 25000);
    let r, reply;
    try {
      r = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
        body: JSON.stringify(buildFactsRequest(reg, hints, model)),
      });
      reply = await r.json().catch(() => ({}));
    } catch (e) { tried.push(`${model}: ${e.name === 'AbortError' ? 'timed out' : e.message}`); continue; }
    finally { clearTimeout(timer); }
    if (r.ok) return { model, tried, ...parseFactsReply(reply) };
    const msg = reply?.error?.message ?? `HTTP ${r.status}`;
    tried.push(`${model}: ${r.status === 429 ? 'free quota used up' : msg.slice(0, 100)}`);
  }
  throw Object.assign(new Error(`No airframe lookup (${tried.join('; ')})`), { status: 503, tried });
}
