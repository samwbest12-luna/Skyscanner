// Hangardex screens: the grid of types / airlines (caught = your photo or the airline's logo, not caught =
// silhouette or a greyed logo), the % header with a bar per rarity tier, and the detail card for one entry.
import { DEX_AIRLINES, DEX_MILESTONES, DEX_SETS, DEX_TIERS, DEX_TYPES } from './dex.js';
import { silhouette } from './dexart.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const n = (x) => Number(x ?? 0).toLocaleString('en-GB');
const pad = (i) => String(i).padStart(3, '0');
const listFor = (mode) => (mode === 'airlines' ? DEX_AIRLINES : DEX_TYPES);
const bookFor = (g, mode) => (mode === 'airlines' ? g.dex.airlines : g.dex.types);

function badge(e, cls = '') {
  const [bg, fg] = e.colours ?? ['#334', '#fff'];
  return `<span class="dx-badge ${cls}" style="--bg:${esc(bg)};--fg:${esc(fg)}">${esc(e.iata || e.id)}</span>`;
}
const logoImg = (m, alt) => `<img class="dx-logo" src="${esc(m.url)}" alt="${esc(alt)}" loading="lazy" referrerpolicy="no-referrer">`;

/** Picture for a card. photoUrl = one of your own photos of it (if any). */
function art(e, mode, got, media, photoUrl) {
  if (mode === 'airlines') {
    const m = media?.logos?.[e.id];
    if (got && photoUrl && !m) return `<img class="dx-photo" src="${photoUrl}" alt="">`;
    return m ? `${logoImg(m, `${e.name} logo`)}${badge(e, 'fallback')}` : badge(e);
  }
  if (got && photoUrl) return `<img class="dx-photo" src="${photoUrl}" alt="">`;
  if (got && media?.photos?.[e.id]) return `<img class="dx-photo" src="${esc(media.photos[e.id].url)}" alt="" loading="lazy" referrerpolicy="no-referrer">`;
  return silhouette(e.shape, got ? 'sil got' : 'sil');
}

export function dexHeaderHtml(g, mode) {
  const list = listFor(mode), book = bookFor(g, mode);
  const pct = Math.floor((100 * book.size) / list.length);
  const next = DEX_MILESTONES.find(([share]) => book.size < Math.ceil(share * list.length));
  const tiers = DEX_TIERS.map((t) => {
    const all = list.filter((e) => e.tier.key === t.key), have = all.filter((e) => book.has(e.id)).length;
    return `<li class="t-${t.key}"><span>${t.name}</span><span class="mbar"><i style="width:${all.length ? Math.round((100 * have) / all.length) : 0}%"></i></span><b>${have}/${all.length}</b><span class="small">+${t.xp}</span></li>`;
  }).join('');
  const sets = DEX_SETS.filter((s) => (mode === 'airlines' ? s.air : s.ids)).map((s) => {
    const ids = s.air ?? s.ids, have = ids.filter((x) => book.has(x)).length, done = g.dex.done.has(s.id);
    return `<span class="chip${done ? ' on' : ''}" title="${esc(ids.join(', '))}">${done ? '✅' : `${have}/${ids.length}`} ${esc(s.name)} · +${s.xp}</span>`;
  }).join('');
  const setsDone = DEX_SETS.filter((s) => (mode === 'airlines' ? s.air : s.ids) && g.dex.done.has(s.id)).length;
  const setsAll = DEX_SETS.filter((s) => (mode === 'airlines' ? s.air : s.ids)).length;
  return `<div class="card dx-head"><div class="dx-pct"><b>${pct}%</b><span>${n(book.size)} of ${n(list.length)} ${mode === 'airlines' ? 'airlines' : 'types'}</span>` +
    (next ? `<span class="small">Next: ${Math.round(next[0] * 100)}% (${Math.ceil(next[0] * list.length)}) for +${n(next[1])} XP</span>` : '<span class="small">Complete! 🏆</span>') +
    `</div><ul class="bars dx-tiers">${tiers}</ul>${sets ? `<details class="dx-sets"><summary>Sets ${setsDone}/${setsAll}</summary><div class="chips">${sets}</div></details>` : ''}</div>`;
}

/** The grid. photoFor(entryId) -> object URL of your photo or null. filter: all | got | miss */
export function dexGridHtml(g, mode, { media, photoFor = () => null, filter = 'all' } = {}) {
  const book = bookFor(g, mode);
  const items = listFor(mode).filter((e) => filter === 'all' || (filter === 'got') === book.has(e.id));
  if (!items.length) return `<p class="small">${filter === 'got' ? 'Nothing caught yet. Get out there!' : 'Nothing missing. Legend.'}</p>`;
  let grp = null;
  return `<div class="dx-grid">${items.map((e) => {
    const got = book.has(e.id);
    const head = e.grp && e.grp !== grp ? `<h3 class="dx-grp">${esc((grp = e.grp))}</h3>` : '';
    return `${head}<button class="dx-card t-${e.tier.key} ${got ? 'got' : 'miss'}" data-id="${esc(e.id)}"><span class="dx-no">#${pad(e.no)}</span>` +
      `<span class="dx-img">${art(e, mode, got, media, got ? photoFor(e.id) : null)}</span>` +
      `<span class="dx-name">${esc(e.name)}</span><span class="dx-tier">${e.tier.name}</span></button>`;
  }).join('')}</div>`;
}

/** Detail card for one entry. shots: [{url, reg, when}] of your catches of it (newest first). */
export function dexDetailHtml(g, mode, id, { media, shots = [], count = 0 } = {}) {
  const e = listFor(mode).find((x) => x.id === id);
  if (!e) return '';
  const rec = bookFor(g, mode).get(id);
  const ref = mode === 'airlines' ? media?.logos?.[id] : media?.photos?.[id];
  const hero = shots[0]?.url ? `<img class="dx-hero" src="${shots[0].url}" alt="Your photo">`
    : mode === 'airlines' ? `<div class="dx-hero logo">${ref ? `${logoImg(ref, `${e.name} logo`)}${badge(e, 'big fallback')}` : badge(e, 'big')}</div>`
    : ref ? `<img class="dx-hero" src="${esc(ref.url)}" alt="${esc(e.name)}" referrerpolicy="no-referrer">` : `<div class="dx-hero">${silhouette(e.shape, 'sil')}</div>`;
  const credit = ref && !(shots[0]?.url && mode !== 'airlines') ? `<p class="small credit">${mode === 'airlines' ? 'Logo' : 'Photo'}: ${esc(ref.by ?? 'Wikimedia Commons')}${ref.lic ? ` · ${esc(ref.lic)}` : ''} · <a href="${esc(ref.page)}" target="_blank" rel="noopener">Wikimedia Commons</a></p>` : '';
  const codes = mode === 'airlines' ? `Callsign ${e.codes.join(' / ')}${e.iata ? ` · IATA ${e.iata}` : ''}` : `ICAO ${e.codes.join(' / ')}`;
  const status = rec
    ? `<p>✅ Caught ${n(count)} time${count === 1 ? '' : 's'} · first on ${new Date(rec.first).toLocaleDateString(undefined, { dateStyle: 'medium' })}</p>`
    : `<p>Not caught yet. Worth <b>+${e.tier.xp} XP</b> the first time.</p>`;
  const more = shots.slice(1, 7).map((s) => `<img src="${s.url}" alt="${esc(s.reg)}">`).join('');
  return `<div class="dx-detail t-${e.tier.key}">${hero}<div class="dx-dhead"><span class="dx-no">#${pad(e.no)}</span><span class="dx-tier">${e.tier.name}</span></div>` +
    `<b class="dx-dname">${esc(e.name)}</b><p class="small">${esc(codes)} · about ${n(e.fleet)} ${mode === 'airlines' ? 'aircraft in the fleet' : 'in service worldwide'}</p>` +
    status + (shots.length ? `<p class="small">${shots.slice(0, 8).map((s) => esc(s.reg)).join(' · ')}</p>` : '') +
    (more ? `<div class="dx-more">${more}</div>` : '') + credit + '</div>';
}
