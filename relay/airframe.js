// "This airframe" facts for Geek corner: Gemini with Google Search grounding looks up one registration on the web
// (MSN, first flight, delivery, previous operators, where it sits in its type's production run, notable events).
// Only lines that Google's grounding data ties to a search result are kept, each with its source links, so the
// model can't slip in made-up history. Answers are cached for good by the caller (one lookup per registration).

// First that answers wins. 2.5 models are closed to new keys (checked on prod 2026-12-20). GEMINI_FACTS_MODEL overrides.
export const FACT_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];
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

// ---------- Tavily route (free 1,000 searches/month, no card): search the web, then the free Gemini key
// reads only those snippets. A fact survives only if it cites a snippet and every number in it appears there.
export const TAVILY_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];
const FACT_SCHEMA = {
  type: 'OBJECT',
  properties: { facts: { type: 'ARRAY', items: { type: 'OBJECT', properties: { text: { type: 'STRING' }, source: { type: 'INTEGER' } }, required: ['text', 'source'] } } },
  required: ['facts'],
};
export function buildSnippetRequest(reg, results, model = TAVILY_MODELS[0]) {
  const docs = results.map((r, i) => `[${i}] ${r.title}\n${String(r.content).slice(0, 1500)}`).join('\n\n');
  const text = `Web search results for the aircraft registration ${reg}:\n\n${docs}\n\n` +
    `From ONLY these results, list facts about the specific airframe ${reg} (not the type in general): MSN/line number, ` +
    'first flight, delivery date and first operator, age, previous registrations and operators, place in its production run, ' +
    'special liveries, names, notable events. Each fact under 25 words, plain text, with "source" = the [number] it came from. ' +
    'Copy numbers and dates exactly as written. If a result is about a different aircraft, ignore it. No facts? Return an empty list.';
  const req = { contents: [{ role: 'user', parts: [{ text }] }], generationConfig: { responseMimeType: 'application/json', responseSchema: FACT_SCHEMA } };
  if (/gemini-3/.test(model)) req.generationConfig.thinkingConfig = { thinkingLevel: /lite/.test(model) ? 'minimal' : 'low' };
  return req;
}
const nums = (t) => String(t).match(/\d[\d,.]*/g)?.map((n) => n.replace(/[.,]$/, '')) ?? [];
export function checkSnippetFacts(reply, results, reg) {
  let parsed;
  try { parsed = JSON.parse((reply?.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('')); } catch { return []; }
  const regBare = reg.replace('-', '');
  const out = [];
  for (const f of parsed?.facts ?? []) {
    const src = results[f?.source];
    const text = String(f?.text ?? '').replace(/\s+/g, ' ').trim();
    if (!src || text.length < 8) continue;
    const body = `${src.title} ${src.content}`;
    if (!body.toUpperCase().replace(/-/g, '').includes(regBare)) continue; // the page must be about this reg
    if (!nums(text).every((n) => body.includes(n))) continue; // no numbers or dates the page doesn't contain
    out.push({ text: text.slice(0, 240), sources: [{ uri: src.url, title: src.title?.slice(0, 80) || null }] });
  }
  return out.slice(0, 8);
}
async function viaTavily(reg, hints, env, fetchFn) {
  const tried = [];
  const q = `"${reg}" aircraft ${clip(hints.type, 40)} msn delivered history`.replace(/\s+/g, ' ').trim();
  const r = await fetchFn('https://api.tavily.com/search', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.TAVILY_API_KEY}` },
    body: JSON.stringify({ query: q, search_depth: 'basic', max_results: 6 }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`Tavily: HTTP ${r.status} ${String(body?.detail?.error ?? body?.error ?? '').slice(0, 120)}`), { status: r.status === 429 ? 429 : 503 });
  const results = (body.results ?? []).filter((x) => /^https:\/\//.test(x.url ?? '')).slice(0, 6);
  if (!results.length) return { model: 'tavily', tried, facts: [] };
  for (const model of TAVILY_MODELS) {
    const g = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify(buildSnippetRequest(reg, results, model)),
    }).catch((e) => ({ ok: false, status: 0, json: async () => ({ error: { message: e.message } }) }));
    const reply = await g.json().catch(() => ({}));
    if (g.ok) return { model: `tavily+${model}`, tried, facts: checkSnippetFacts(reply, results, reg) };
    tried.push(`${model}: HTTP ${g.status} ${String(reply?.error?.message ?? '').slice(0, 120)}`);
  }
  throw Object.assign(new Error(`Gemini couldn't read the results (${tried.join('; ')})`), { status: 503 });
}

export async function lookupAirframe(reg, hints, env, fetchFn = fetch) {
  if (env.TAVILY_API_KEY) return viaTavily(reg, hints ?? {}, env, fetchFn);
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
    tried.push(`${model}: HTTP ${r.status} ${msg.slice(0, 160)}`);
  }
  throw Object.assign(new Error(`No airframe lookup (${tried.join('; ')})`), { status: 503, tried });
}
