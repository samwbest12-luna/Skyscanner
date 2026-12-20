import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFactsRequest, parseFactsReply, lookupAirframe, checkSnippetFacts } from '../relay/airframe.js';

const reply = {
  candidates: [{
    content: { parts: [{ text: '- MSN 262, line 155, first flew 12 March 2019.\n- Delivered to Emirates in April 2019.\n- **Probably** the best plane ever.\n' }] },
    groundingMetadata: {
      webSearchQueries: ['A6-EVS aircraft'],
      groundingChunks: [{ web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc', title: 'planespotters.net' } }, { web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/def', title: 'airfleets.net' } }],
      groundingSupports: [
        { segment: { text: 'MSN 262, line 155, first flew 12 March 2019.' }, groundingChunkIndices: [0, 1] },
        { segment: { text: 'Delivered to Emirates in April 2019.' }, groundingChunkIndices: [1] },
      ],
    },
  }],
};

test('airframe facts: only grounded lines survive, with their sources', () => {
  const { facts, searched } = parseFactsReply(reply);
  assert.equal(searched, true);
  assert.equal(facts.length, 2, 'the unsourced line is dropped');
  assert.equal(facts[0].sources.length, 2);
  assert.equal(facts[1].sources[0].title, 'airfleets.net');
  assert.deepEqual(parseFactsReply({ candidates: [{ content: { parts: [{ text: 'NONE' }] } }] }).facts, []);
});

test('airframe request uses Google Search and the hints', () => {
  const r = buildFactsRequest('A6-EVS', { type: 'Airbus A380-842', operator: 'Emirates <script>' }, 'gemini-2.5-flash-lite');
  assert.deepEqual(r.tools, [{ google_search: {} }]);
  assert.match(r.contents[0].parts[0].text, /A6-EVS \(Airbus A380-842, Emirates script\)/);
  assert.equal(r.generationConfig, undefined);
  assert.ok(buildFactsRequest('A6-EVS', {}, 'gemini-3.5-flash-lite').generationConfig.thinkingConfig);
});

test('airframe lookup falls through to the next model on quota errors', async () => {
  const seen = [];
  const fetchFn = async (url) => {
    seen.push(url.match(/models\/([^:]+)/)[1]);
    if (seen.length === 1) return new Response(JSON.stringify({ error: { message: 'quota' } }), { status: 429 });
    return new Response(JSON.stringify(reply), { status: 200 });
  };
  const out = await lookupAirframe('A6-EVS', {}, { GEMINI_API_KEY: 'k' }, fetchFn);
  assert.equal(out.model, 'gemini-3.8-flash');
  assert.equal(out.facts.length, 2);
  assert.match(out.tried[0], /429 quota/);
});

const results = [
  { title: 'A6-EVS Emirates Airbus A380-842 - planespotters', url: 'https://www.planespotters.net/airframe/a6-evs', content: 'A6-EVS Airbus A380-842 MSN 262 first flight 12 March 2019, delivered to Emirates 2019. One of the last A380s built.' },
  { title: 'Emirates fleet', url: 'https://example.org/fleet', content: 'Emirates operates 116 A380s.' },
];
const gem = (facts) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ facts }) }] } }] });

test('snippet facts: must cite a page about this reg and only use its numbers', () => {
  const out = checkSnippetFacts(gem([
    { text: 'MSN 262, first flew 12 March 2019.', source: 0 },
    { text: 'One of the last A380s built.', source: 0 },
    { text: 'Delivered in May 2017.', source: 0 },   // 2017 is not on the page: invented
    { text: 'Emirates has 116 A380s.', source: 1 },  // page isn't about A6-EVS
    { text: 'Made-up source index.', source: 7 },
  ]), results, 'A6-EVS');
  assert.deepEqual(out.map((f) => f.text), ['MSN 262, first flew 12 March 2019.', 'One of the last A380s built.']);
  assert.equal(out[0].sources[0].uri, 'https://www.planespotters.net/airframe/a6-evs');
  assert.deepEqual(checkSnippetFacts({ candidates: [{ content: { parts: [{ text: 'not json' }] } }] }, results, 'A6-EVS'), []);
});

test('with a Tavily key: one search, then Gemini reads the snippets (no Google Search tool)', async () => {
  const calls = [];
  const fetchFn = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body) });
    if (url.includes('tavily')) return new Response(JSON.stringify({ results }), { status: 200 });
    return new Response(JSON.stringify(gem([{ text: 'MSN 262, first flew 12 March 2019.', source: 0 }])), { status: 200 });
  };
  const out = await lookupAirframe('A6-EVS', { type: 'A380' }, { GEMINI_API_KEY: 'g', TAVILY_API_KEY: 't' }, fetchFn);
  assert.equal(out.model, 'tavily+gemini-3.5-flash-lite');
  assert.equal(out.facts.length, 1);
  assert.equal(calls.length, 2);
  assert.match(calls[0].body.query, /"A6-EVS"/);
  assert.equal(calls[1].body.tools, undefined);
  assert.equal(calls[1].body.generationConfig.responseMimeType, 'application/json');
});
