// Builds dex-media.json: airline logos (Wikidata P154, files on Wikimedia Commons) and a reference photo per aircraft
// type (the Wikipedia article's lead image), each with its author and licence for the credit line.
// Run by hand when the lists in dex.js change:  node tools/build-dex-media.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { DEX_AIRLINES, DEX_TYPES } from '../dex.js';

const UA = { 'User-Agent': 'skyscanner-hangardex/1.0 (personal plane-spotting app)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = async (url, tries = 3) => {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: { ...UA, Accept: 'application/json' } });
    if (r.ok) return r.json();
    if (i >= tries) throw new Error(`${r.status} ${url}`);
    await sleep(1500 * (i + 1));
  }
};
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const strip = (h) => String(h ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

// ---- airline logos from Wikidata ----
const codes = [...new Set(DEX_AIRLINES.flatMap((e) => e.codes))];
const q = `SELECT ?a ?aLabel ?icao ?logo ?end WHERE { VALUES ?icao { ${codes.map((c) => `"${c}"`).join(' ')} }
  ?a wdt:P230 ?icao . ?a wdt:P154 ?logo . OPTIONAL { ?a wdt:P576 ?end } SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }`;
const wd = await getJson(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`);
const rows = wd.results.bindings.map((b) => ({ icao: b.icao.value, label: b.aLabel.value, logo: decodeURIComponent(b.logo.value.split('/FilePath/')[1]), ended: !!b.end }));
const logos = {};
for (const e of DEX_AIRLINES) {
  const name = norm(e.name).split(' ')[0];
  const cands = rows.filter((r) => e.codes.includes(r.icao) && !r.ended)
    .map((r) => ({ ...r, score: (r.icao === e.codes[0] ? 4 : 0) + (norm(r.label).includes(name) ? 2 : 0) + (/cargo|regional|express|city|shuttle|sky/i.test(r.label) && !/cargo|express/i.test(e.name) ? -3 : 0) + (/symbol|tail|icon/i.test(r.logo) ? -1 : 0) + (/\.svg$/i.test(r.logo) ? 1 : 0) }))
    .sort((a, b) => b.score - a.score);
  if (cands[0] && cands[0].score >= 2) logos[e.id] = { file: cands[0].logo };
}

// ---- type photos from Wikipedia ----
const photos = {};
const titles = [...new Set(DEX_TYPES.map((e) => e.wiki))];
const CACHE = '/tmp/dex-media-cache.json';
let cache = {}; try { cache = JSON.parse(readFileSync(CACHE, 'utf8')); } catch {}
const byTitle = cache.byTitle ?? {};
for (const t of titles) {
  if (byTitle[t]) continue;
  try {
    const s = await getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(t.replace(/ /g, '_'))}`);
    const src = s.originalimage?.source ?? s.thumbnail?.source;
    const file = src && /\/commons\//.test(src) && decodeURIComponent(src.split('?')[0].split('/').pop().replace(/^\d+px-/, '')).replace(/\.(svg|tif)\.(png|jpg)$/i, '.$1');
    if (file) byTitle[t] = { file };
  } catch (err) { console.warn('no summary', t, err.message); }
  await sleep(400);
}
writeFileSync(CACHE, JSON.stringify({ ...cache, byTitle }));
for (const e of DEX_TYPES) if (byTitle[e.wiki]) photos[e.id] = byTitle[e.wiki];

// ---- authors and licences from Commons ----
const all = [...Object.values(logos), ...Object.values(photos)];
const files = [...new Set(all.map((x) => x.file))];
const meta = cache.meta ?? {};
console.log(`found ${Object.keys(logos).length} logos, ${Object.keys(photos).length} photos; reading licences`);
for (let i = 0; i < files.length; i += 1) {
  if (meta[files[i]]) continue;
  const chunk = files.slice(i, i + 1);
  let r;
  try { r = await getJson(`https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=extmetadata|url&iiurlwidth=320&titles=${encodeURIComponent(chunk.map((f) => `File:${f}`).join('|'))}`); } catch (err) { console.warn(err.message); continue; }
  for (const p of Object.values(r.query?.pages ?? {})) {
    const ii = p.imageinfo?.[0]; if (!ii) continue;
    const m = ii.extmetadata ?? {};
    meta[chunk[0]] = {
      url: ii.thumburl.split('?')[0], page: ii.descriptionurl,
      by: strip(m.Artist?.value).slice(0, 60) || null, lic: strip(m.LicenseShortName?.value) || null,
    };
  }
  await sleep(250);
  if (i % 25 === 0) writeFileSync(CACHE, JSON.stringify({ ...cache, byTitle, meta }));
}
writeFileSync(CACHE, JSON.stringify({ ...cache, byTitle, meta }));
console.log('meta', Object.keys(meta).length, 'of', files.length);
const finish = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, meta[v.file] ? { ...meta[v.file] } : null]).filter(([, v]) => v?.url));
const out = { built: new Date().toISOString().slice(0, 10), logos: finish(logos), photos: finish(photos) };
writeFileSync(new URL('../dex-media.json', import.meta.url), JSON.stringify(out));
console.log(`logos ${Object.keys(out.logos).length}/${DEX_AIRLINES.length}, photos ${Object.keys(out.photos).length}/${DEX_TYPES.length}`);
console.log('no logo:', DEX_AIRLINES.filter((e) => !out.logos[e.id]).map((e) => e.name).join(', '));
console.log('no photo:', DEX_TYPES.filter((e) => !out.photos[e.id]).map((e) => e.name).join(', '));
