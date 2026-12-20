// Game screens: rank insignia, the HUD, missions/career, league table, hangar stats and the catch reward card.
// Render functions return HTML strings; everything that came from a user or a feed goes through esc().
import { RANKS, TIER_NAMES } from './game.js?v=36';
import { DEX_AIRLINES, DEX_TYPES } from './dex.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const n = (x) => Number(x ?? 0).toLocaleString('en-GB');

// ---------- rank insignia ----------
// Cadet ranks: chevrons; officers: RAF sleeve stripes (thin / medium); air ranks: a broad stripe plus mediums.
const STRIPES = {
  6: ['t'], 7: ['m'], 8: ['m', 'm'], 9: ['m', 't', 'm'], 10: ['m', 'm', 'm'], 11: ['m', 'm', 'm', 'm'],
  12: ['b'], 13: ['b', 'm'], 14: ['b', 'm', 'm'], 15: ['b', 'm', 'm', 'm'], 16: ['b', 'm', 'm', 'm', 'm'],
};
// A simple St Edward's-style crown centred on (x, y).
const CROWN = (x, y, k) => `<g transform="translate(${x} ${y}) scale(${k})"><path d="M-7 3 L-8 -4 L-4 -1 L0 -6 L4 -1 L8 -4 L7 3 Z" fill="#e9b949"/><rect x="-7" y="3.5" width="14" height="2.5" rx="1" fill="#e9b949"/></g>`;
export function insignia(i, size = 36) {
  const air = i >= 12, officer = i >= 6;
  const edge = air ? '#e9b949' : officer ? '#7fa7e0' : '#5b7bb0';
  let body = '';
  if (!officer) {
    const chev = [0, 0, 2, 3, 3, 0][i];
    if (i === 0) body = '<text x="20" y="34" font-size="12" font-weight="800" text-anchor="middle" fill="#cfe0ff" font-family="Barlow Condensed,sans-serif">RAFAC</text>';
    // Leading Cadet: a classification badge (propeller), not NCO stripes.
    if (i === 1) body = '<g transform="translate(20 27)" fill="#cfe0ff"><ellipse rx="3" ry="9"/><ellipse rx="9" ry="3"/><circle r="2.5" fill="#0d1d3b"/></g>';
    // RAF chevrons point down (a V), stacked below any crown.
    for (let k = 0; k < chev; k++) body += `<path d="M9 ${22 + k * 7} L20 ${28 + k * 7} L31 ${22 + k * 7}" fill="none" stroke="#e8eefb" stroke-width="3" stroke-linejoin="round"/>`;
    if (i === 4) body += CROWN(20, 13, 1);
    if (i === 5) body = `<circle cx="20" cy="27" r="11" fill="none" stroke="#e9b949" stroke-width="2" stroke-dasharray="3 1.5"/>${CROWN(20, 27, 1.1)}`; // crest in a wreath
  } else {
    let y = 46;
    for (const s of [...STRIPES[i]].reverse()) {
      const h = s === 'b' ? 8 : s === 'm' ? 4.5 : 2.5;
      y -= h;
      body += `<rect x="6" y="${y}" width="28" height="${h}" rx="1" fill="#c9d9f2"/>`;
      y -= 3;
    }
    if (i < 15) body += '<circle cx="20" cy="10" r="3" fill="#c9d9f2"/>'; // slide button (no room on the top two)
  }
  return `<svg class="insignia" width="${Math.round(size * 0.75)}" height="${size}" viewBox="0 0 40 52" aria-hidden="true">` +
    `<rect x="2" y="2" width="36" height="48" rx="9" fill="#0d1d3b" stroke="${edge}" stroke-width="2.5"/>${body}</svg>`;
}

// ---------- HUD ----------
export function hudHtml(g, callsign) {
  const r = g.rank;
  return `${insignia(r.i, 40)}<span class="hud-txt"><span class="hud-rank">${esc(r.name)}${callsign ? ` <span class="hud-cs">${esc(callsign)}</span>` : ''}</span>` +
    `<span class="xpbar"><i style="width:${Math.round(r.progress * 100)}%"></i></span>` +
    `<span class="hud-sub">${n(g.xp)} XP${r.next ? ` · ${n(r.toNext)} to ${esc(r.next.short)}` : ' · top rank'}</span></span>` +
    `<span class="streak${g.streak.current ? '' : ' cold'}${g.streak.current && !g.streak.caughtToday ? ' risk' : ''}" title="Daily streak">🔥<b>${g.streak.current}</b></span>`;
}

// ---------- missions ----------
const medal = (k, on) => `<span class="medal t${k}${on ? ' on' : ''}" title="${TIER_NAMES[k]}"></span>`;
function countdown(ms) {
  const m = Math.max(0, Math.round((ms - Date.now()) / 60000));
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}
export function sortiesHtml(g, compact = false) {
  const s = g.sorties;
  const items = s.list.map((x) => `<li class="sortie ${x.lvl}${x.done ? ' done' : ''}"><span class="lvl">${x.lvl}</span>` +
    `<span class="stxt">${esc(x.text)}</span><span class="sprog">${x.done ? '✓' : `${x.have}/${x.n}`}</span><span class="sxp">+${x.xp}</span></li>`).join('');
  if (compact) return `<ul class="sorties compact">${items}</ul>`;
  return `<div class="card"><div class="card-h"><b>Today's sorties</b><span class="small">new ones in ${countdown(s.resetsAt)}</span></div><ul class="sorties">${items}</ul></div>`;
}
export function careerHtml(g) {
  const r = g.rank;
  const ladder = RANKS.map((x) => `<li class="${x.i < r.i ? 'past' : x.i === r.i ? 'now' : 'future'}">${insignia(x.i, 30)}<span><b>${esc(x.name)}</b><span class="small">${n(x.min)} XP</span></span></li>`).join('');
  return `<div class="card career">${insignia(r.i, 72)}<div><div class="small">Current rank</div><h2>${esc(r.name)}</h2>` +
    `<span class="xpbar big"><i style="width:${Math.round(r.progress * 100)}%"></i></span>` +
    `<p class="small">${n(g.xp)} XP${r.next ? ` · ${n(r.toNext)} more for ${esc(r.next.name)}` : ' · you made it to the top'}</p></div></div>` +
    `<div class="tiles"><span><b>${g.streak.current}</b>day streak</span><span><b>${g.streak.best}</b>best streak</span><span><b>${g.medals}</b>medals</span><span><b>${n(g.weekXp)}</b>XP this week</span></div>` +
    `<details class="card ladder"><summary>Rank ladder</summary><ol>${ladder}</ol></details>`;
}
export function missionsHtml(g) {
  const cats = [...new Set(g.missions.map((m) => m.cat))];
  return cats.map((cat) => {
    const ms = g.missions.filter((m) => m.cat === cat)
      .sort((a, b) => (a.next ? 0 : 1) - (b.next ? 0 : 1) || (b.next?.progress ?? 0) - (a.next?.progress ?? 0));
    return `<h3>${esc(cat)}</h3><ul class="missions">${ms.map((m) => {
      const medals = m.tiers.map((_, k) => medal(k, k < m.done)).join('');
      const prog = m.next ? `<span class="mbar"><i style="width:${Math.round(m.next.progress * 100)}%"></i></span><span class="small">${n(Math.min(m.value, m.next.n))} / ${n(m.next.n)} · +${n(m.next.xp)} XP</span>` : '<span class="small done">Complete</span>';
      return `<li class="mission${m.next ? '' : ' complete'}"><span class="micon">${m.icon}</span><span class="mtxt"><b>${esc(m.name)}</b><span class="mdesc">${esc(m.desc)}</span>${prog}</span><span class="medals">${medals}</span></li>`;
    }).join('')}</ul>`;
  }).join('');
}

// ---------- league ----------
export function leagueHtml(rows, mode) {
  const key = { week: 'weekXp', all: 'xp', types: 'dexTypes', airlines: 'dexAirlines' }[mode] ?? 'xp';
  const unit = { types: `/${DEX_TYPES.length}`, airlines: `/${DEX_AIRLINES.length}` }[mode] ?? 'XP';
  const list = [...rows].sort((a, b) => (b[key] ?? 0) - (a[key] ?? 0) || b.xp - a.xp || a.callsign.localeCompare(b.callsign));
  if (!list.length) return '<p class="small">Nobody in the league yet.</p>';
  return `<ol class="league">${list.map((r, i) => {
    const pos = i + 1, cls = [r.you ? 'you' : '', pos <= 3 ? `p${pos}` : ''].join(' ');
    return `<li class="${cls}"><span class="pos">${pos <= 3 ? ['🥇', '🥈', '🥉'][i] : pos}</span>${insignia(r.rank.i, 34)}` +
      `<span class="ltxt"><b>${esc(r.callsign)}${r.you ? ' <span class="tag">you</span>' : ''}</b><span class="small">${esc(r.rank.name)} · ${n(r.airframes)} airframes · ${n(r.dexTypes ?? r.types)} types · ${n(r.dexAirlines ?? 0)} airlines · ${n(r.countries)} countries${r.streak ? ` · 🔥${r.streak}` : ''}</span></span>` +
      `<span class="lxp">${n(r[key] ?? 0)}<span class="small">${unit}</span></span></li>`;
  }).join('')}</ol>`;
}

// ---------- hangar ----------
export function hangarHtml(g) {
  const s = g.stats;
  const makers = Object.entries(s.makerCounts).sort((a, b) => b[1] - a[1]);
  const top = makers[0]?.[1] ?? 1;
  return `<div class="tiles"><span><b>${n(s.airframes)}</b>airframes</span><span><b>${n(s.types)}</b>types</span><span><b>${n(s.airlines)}</b>operators</span><span><b>${n(s.countries)}</b>countries</span></div>` +
    (makers.length ? `<div class="card"><b>Manufacturers</b><ul class="bars">${makers.map(([m, c]) => `<li><span>${esc(m)}</span><span class="mbar"><i style="width:${Math.round((100 * c) / top)}%"></i></span><b>${c}</b></li>`).join('')}</ul></div>` : '') +
    (s.typeList.length ? `<div class="card"><b>Types caught</b><div class="chips">${s.typeList.sort().map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div></div>` : '') +
    (s.countryList.length ? `<div class="card"><b>Countries of registration</b><div class="chips">${s.countryList.sort().map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div></div>` : '');
}

// ---------- the reward card after a catch ----------
export function rewardHtml({ rec, per, gain, after, photoUrl }) {
  const rar = per?.rarity ?? { key: 'common', name: 'Common' };
  const lines = (per?.lines ?? []).map((l, i) => `<li style="--d:${i}"><span>${esc(l.label)}</span><b>+${n(l.xp)}</b></li>`).join('');
  const extra = gain.unlocked.map((e) => `<li class="unlock" style="--d:${(per?.lines?.length ?? 0) + 1}"><span>${{ sortie: '🧭 Sortie done', dex: '📖 New in the Hangardex', dexm: '📖 Hangardex milestone', dexset: '📖 Hangardex set' }[e.kind] ?? '🏅 Medal'}: ${esc(e.label)}</span><b>+${n(e.xp)}</b></li>`).join('');
  const firsts = [per?.newReg && 'NEW AIRFRAME', per?.newType && 'NEW TYPE', per?.newCountry && 'NEW COUNTRY', per?.dexNew?.length && 'NEW IN DEX'].filter(Boolean);
  return `<div class="reward-card r-${rar.key}">` +
    `<div class="rar">${esc(rar.name)}</div>` +
    (photoUrl ? `<img src="${photoUrl}" alt="">` : '') +
    `<div class="reg">${esc(rec.reg)}</div><div class="rsub">${esc([rec.desc ?? rec.type, rec.operator].filter(Boolean).join(' · '))}</div>` +
    (rec.specialLivery ? `<div class="livery">🎨 Special livery${rec.liveryNote ? `: ${esc(rec.liveryNote)}` : ''}</div>` : '') +
    (firsts.length ? `<div class="firsts">${firsts.map((f) => `<span>${f}</span>`).join('')}</div>` : '') +
    `<ul class="xplines">${lines}${extra}</ul>` +
    `<div class="xptotal">+<span id="xp-count" data-to="${gain.xp}">0</span> XP</div>` +
    (gain.rankUp ? `<div class="promo">${insignia(gain.rankUp.i, 80)}<div><div class="small">PROMOTED</div><b>${esc(gain.rankUp.name)}</b></div></div>` : '') +
    `<div class="rank-line">${insignia(after.rank.i, 28)} ${esc(after.rank.name)} · ${n(after.xp)} XP</div>` +
    `<button id="reward-ok" class="big">Carry on spotting</button></div>`;
}
