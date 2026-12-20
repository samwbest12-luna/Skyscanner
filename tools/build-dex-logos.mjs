// Adds airline logos to dex-media.json: Wikidata's logo image (P154) for each airline's ICAO code. Those files live
// on Wikimedia Commons, which only hosts free or public-domain (simple text logo) images. Served through Commons'
// Special:FilePath thumbnail redirect, so no per-file API calls. Run: node tools/build-dex-logos.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { DEX_AIRLINES } from '../dex.js';

const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const codes = [...new Set(DEX_AIRLINES.flatMap((e) => e.codes))];
const q = `SELECT ?a ?aLabel ?icao ?logo ?end WHERE { VALUES ?icao { ${codes.map((c) => `"${c}"`).join(' ')} }
  ?a wdt:P230 ?icao . ?a wdt:P154 ?logo . OPTIONAL { ?a wdt:P576 ?end } SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }`;
const r = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`,
  { headers: { 'User-Agent': 'skyscanner-hangardex/1.0 (personal plane-spotting app)', Accept: 'application/json' }, signal: AbortSignal.timeout(90000) });
if (!r.ok) throw new Error(`Wikidata ${r.status}`);
const rows = (await r.json()).results.bindings.map((b) => ({ icao: b.icao.value, label: b.aLabel.value, file: decodeURIComponent(b.logo.value.split('FilePath/')[1]), ended: !!b.end }));
const logos = {};
for (const e of DEX_AIRLINES) {
  const first = norm(e.name).split(' ')[0];
  const best = rows.filter((x) => e.codes.includes(x.icao) && !x.ended)
    .map((x) => ({ ...x, score: (x.icao === e.codes[0] ? 4 : 0) + (norm(x.label).includes(first) ? 2 : 0) + (/cargo|regional|express|city|shuttle|sky/i.test(x.label) && !/cargo|express/i.test(e.name) ? -3 : 0) + (/symbol|tail|icon/i.test(x.file) ? -1 : 0) + (/\.svg$/i.test(x.file) ? 1 : 0) }))
    .sort((a, b) => b.score - a.score)[0];
  if (best && best.score >= 2) {
    const f = encodeURIComponent(best.file.replace(/ /g, '_'));
    logos[e.id] = { url: `https://commons.wikimedia.org/wiki/Special:FilePath/${f}?width=240`, page: `https://commons.wikimedia.org/wiki/File:${f}`, by: null, lic: null };
  }
}
const path = new URL('../dex-media.json', import.meta.url);
const out = JSON.parse(readFileSync(path, 'utf8'));
out.logos = logos;
writeFileSync(path, JSON.stringify(out));
console.log(`logos ${Object.keys(logos).length}/${DEX_AIRLINES.length}; missing: ${DEX_AIRLINES.filter((e) => !logos[e.id]).map((e) => e.name).join(', ')}`);
