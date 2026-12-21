import { boardRank, cameraDirection, diff, dist, mergeTraffic, nearestAirport, normReg, photoRank, rank, skyPositions, wrap } from './geo.js?v=39';
import { readExif } from './exif.js?v=39';
import { DEX_AIRLINES, dexAirline } from './dex.js';
import { localScores, noneMatch, photoImages, regHit, rerank, strengthOf } from './vision.js?v=39';
import { loadAirports } from './airports.js?v=39';
import { geekLines } from './facts.js?v=39';
import { airframeFacts, cachedReg, fetchBoard, fetchBoardAt, fetchHistory, fetchAvio, fetchNearby, fetchVision, fillReg, lastRaw, lolKey, lookup, refPhoto, setLolKey, setRelayUrl } from './feeds.js?v=39';
import { addSighting, allSightings, deleteSighting, persist, shrinkPhoto, timesSeen, unsyncedCount } from './store.js?v=39';
import { account, fetchLeague, forgotPassword, getProfile, resetEmail, resetPassword, setCallsign, signIn, signOut, sync, syncState } from './sync.js?v=39';
import { computeGame, gains } from './game.js?v=39';
import { cameraOn, currentZoom, grabFrame, holdCamera, openCamera, project, setZoom, stopCamera } from './camera.js?v=39';
import { dexDetailHtml, dexGridHtml, dexHeaderHtml } from './dexui.js?v=39';
import { careerHtml, hangarHtml, hudHtml, leagueHtml, missionsHtml, rewardHtml, sortiesHtml } from './ui.js?v=39';

{
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const ls = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
// Remember the "hide planes on the ground" switch (on by default).
$('hide-ground').checked = ls.get('hideGround') !== '0';
$('hide-ground').addEventListener('change', (e) => ls.set('hideGround', e.target.checked ? '1' : '0'));
const compass = (az) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(wrap(az) / 45) % 8];

// ---------- state ----------
const st = {
  started: false, obs: null, gpsAcc: null,
  az: null, el: null, offset: null, absolute: false, rawCompass: null, compassAcc: null,
  traffic: [], fetchedAt: 0, feed: null, feedErr: null,
  ranked: [], chosen: null, photo: null, recent: new Map(), liveCount: 0,
};

// ---------- routing ----------
const VIEWS = ['catch', 'spot', 'photo', 'lock', 'confirm', 'missions', 'dex', 'league', 'log', 'settings'];
let current = null;
function show(view) {
  for (const v of VIEWS) $(`view-${v}`).hidden = v !== view;
  const tab = { spot: 'catch', photo: 'catch', lock: 'catch', confirm: 'catch', settings: null }[view] ?? view;
  $('gear').classList.toggle('on', view === 'settings');
  for (const t of ['catch', 'missions', 'dex', 'league', 'log']) $(`nav-${t}`).classList.toggle('on', t === tab);
  document.body.classList.toggle('camera-mode', view === 'catch');
  const prev = current;
  current = view;
  if (view !== 'catch' && prev === 'catch') pauseCamera();
  if (view === 'catch') resumeCamera();
  if (view === 'spot') $('start').hidden = st.started;
  if (view === 'log') { renderLog(); renderHangar(); }
  if (view === 'settings') { $('acct-slot').insertAdjacentElement('afterend', $('acct')); $('set-cs').value = ls.get('callsign') ?? ''; $('set-cs-msg').textContent = ''; }
  if (view === 'missions') renderMissions();
  if (view === 'league') renderLeague();
  if (view === 'dex') renderDex();
  if (view !== prev) scrollTo(0, 0);
}
function route() {
  const h = location.hash;
  if (h === '#log') return show('log');
  if (h === '#missions') return show('missions');
  if (h === '#league') return show('league');
  if (h === '#dex') return show('dex');
  if (h === '#settings') return show('settings');
  if (st.chosen) return show('confirm');
  if (h === '#lock' && st.shot) return show('lock');
  if (h === '#photo') return show('photo');
  if (h === '#spot') return show('spot');
  show('catch');
}
addEventListener('hashchange', route);

// ---------- sensors ----------
let smAz = null; // smoothed azimuth (circular)
function onOrientation(e) {
  if (e.alpha == null && e.webkitCompassHeading == null) return;
  if (e.type === 'deviceorientationabsolute' || (e.absolute && e.webkitCompassHeading == null)) st.absolute = true;
  const cd = cameraDirection(e.alpha ?? 0, e.beta ?? 0, e.gamma ?? 0);
  if (e.webkitCompassHeading != null) {
    st.rawCompass = e.webkitCompassHeading;
    st.compassAcc = e.webkitCompassAccuracy;
    // iOS: alpha is relative to an arbitrary start. Learn the offset to true(ish) north
    // whenever the phone is fairly flat, where the compass heading of the top edge is reliable.
    if (Math.abs(e.beta) < 50 && Math.abs(e.gamma) < 50) {
      const o = wrap(e.webkitCompassHeading - cd.topAz);
      st.offset = st.offset == null ? o : wrap(st.offset + 0.15 * diff(o, st.offset));
    }
  } else if (st.absolute) st.offset = 0;
  let az = st.offset != null ? wrap(cd.az + st.offset) : st.rawCompass;
  if (az == null) return;
  smAz = smAz == null ? az : wrap(smAz + 0.3 * diff(az, smAz));
  st.az = smAz;
  st.el = cd.el;
}

// Location, compass and the live feed. iOS only asks for motion access from a tap, so this runs from one.
let sensorsP = null;
function startSensors() {
  return (sensorsP ??= (async () => {
    try {
      if (typeof DeviceOrientationEvent?.requestPermission === 'function') {
        const p = await DeviceOrientationEvent.requestPermission();
        if (p !== 'granted') setStatus('<span class="err">Motion access refused. Settings, Safari, Motion &amp; Orientation Access.</span>');
      }
    } catch {}
    addEventListener('deviceorientationabsolute', onOrientation);
    addEventListener('deviceorientation', onOrientation);
    if (!navigator.geolocation) { setStatus('<span class="err">No location support in this browser.</span>'); return; }
    navigator.geolocation.watchPosition(
      (p) => {
        const first = !st.obs;
        st.obs = { lat: p.coords.latitude, lon: p.coords.longitude, altM: p.coords.altitude ?? 0 };
        st.gpsAcc = p.coords.accuracy;
        st.gpsErr = null;
        if (first) poll();
      },
      (err) => { st.gpsErr = err.message; setStatus(`<span class="err">Location: ${esc(err.message)}. Allow it in Settings, Privacy, Location Services, Safari.</span>`); },
      { enableHighAccuracy: true, maximumAge: 10000 },
    );
    st.started = true;
    ls.set('started', '1');
    persist();
    requestAnimationFrame(loop);
  })());
}
async function start() {
  await startSensors();
  $('start').hidden = true;
}

// ---------- live traffic ----------
// Sources: the relay (adsb.lol + adsb.fi + FR24, merged) every 12 s, and AvioADSB direct from the phone every 90 s. Everything is merged by aircraft. Aircraft that drop out of coverage (typically low
// on approach) are kept for up to 4 minutes as "estimated" tracks, flown on along their last
// heading, speed and descent rate. Everything that passes near you is kept in a 15-minute
// "recently near you" list so you can still pick the plane after it's gone.
let pollTimer;
const src = {
  relay: { list: [], at: 0 },
  avio: { list: [], at: 0, next: 0, off: false, err: null },
};
// Poll a phone-direct source on its own schedule. Soft errors (daily limit) pause it; if it never worked, stop asking.
function pollDirect(s, everyMs, fetcher, lat, lon) {
  if (s.off || Date.now() < s.next) return null;
  s.next = Date.now() + everyMs;
  return fetcher(lat, lon).then((list) => { Object.assign(s, { list, at: Date.now(), err: null }); }).catch((e) => {
    s.err = e.message;
    if (e.soft) s.next = Date.now() + 30 * 60000;
    else if (!s.at) s.off = true;
  });
}
const history = new Map(); // hex -> { ac, seenAt }
const GHOST_S = 240;
async function poll() {
  clearTimeout(pollTimer);
  if (st.obs && !document.hidden) {
    const jobs = [fetchNearby(st.obs.lat, st.obs.lon, 25).then((r) => {
      Object.assign(src.relay, { list: r.list, at: Date.now() });
      Object.assign(st, { feed: r.feed, feeds: r.feeds, feedErr: null });
    }).catch((e) => { st.feedErr = e.message; })];
    jobs.push(pollDirect(src.avio, 90000, fetchAvio, st.obs.lat, st.obs.lon));
    await Promise.all(jobs);
    rebuildTraffic();
  }
  pollTimer = setTimeout(poll, 12000); // ~1000 req/day free adsb.lol key ≈ 3 h of spotting
}
function rebuildTraffic() {
  const now = Date.now();
  const live = mergeTraffic([src.relay, src.avio].filter((x) => x.at && now - x.at < 60000), now);
  const liveHex = new Set(live.map((a) => a.hex));
  for (const a of live) { a.reg ??= cachedReg(a.hex); history.set(a.hex, { ac: a, seenAt: now }); }
  const ghosts = [];
  for (const [hex, h] of history) {
    const lost = (now - h.seenAt) / 1000;
    if (liveHex.has(hex)) continue;
    if (lost > GHOST_S || h.ac.ground) { history.delete(hex); continue; }
    ghosts.push({ ...h.ac, ghost: true, lostS: lost, ageS: h.ac.ageS + lost });
  }
  st.traffic = [...live, ...ghosts];
  st.liveCount = live.length;
  st.fetchedAt = now;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && st.obs) poll(); });

// ---------- spot view ----------
function setStatus(html) { $('status').innerHTML = html; }
let lastDraw = 0;
function loop(t) {
  requestAnimationFrame(loop);
  const spotOn = !$('view-spot').hidden, camOn = !$('view-catch').hidden;
  if (t - lastDraw < (camOn ? 100 : 250) || !(spotOn || camOn)) return;
  lastDraw = t;
  const useTilt = $('use-tilt').checked;
  if (st.obs && st.az != null && st.fetchedAt) {
    // Near an airport FR24 adds lots of parked/taxiing aircraft; by default they're left off the radar and the matching.
    const shown = $('hide-ground').checked ? st.traffic.filter((a) => !a.ground) : st.traffic;
    const sky = skyPositions(st.obs, shown, (Date.now() - st.fetchedAt) / 1000);
    st.sky = sky;
    st.ranked = rank(sky, st.az, useTilt ? st.el : null);
    const now = Date.now();
    for (const p of sky) {
      if (p.d > 20000 || p.el < 3) continue; // only things that were reasonably near and visible
      const r = st.recent.get(p.ac.hex);
      if (!r || p.el > r.maxEl) st.recent.set(p.ac.hex, { ac: p.ac, at: now, maxEl: p.el, d: p.d, az: p.az });
      else r.at = now, r.ac = p.ac;
    }
    for (const [k, r] of st.recent) if (now - r.at > 15 * 60000) st.recent.delete(k);
  }
  const bits = [];
  if (!st.obs) bits.push('Getting GPS fix…');
  else bits.push(`GPS ±${Math.round(st.gpsAcc)} m`);
  if (st.az == null) bits.push('<span class="warn">No compass yet</span>');
  else bits.push(`Facing <b>${Math.round(st.az)}° ${compass(st.az)}</b>${st.el != null ? `, <b>${Math.round(st.el)}° up</b>` : ''}`);
  if (st.offset == null && st.rawCompass != null) bits.push('<span class="warn">Hold the phone flat for a second to calibrate the compass</span>');
  if (st.compassAcc != null && st.compassAcc > 20) bits.push(`<span class="warn">Compass ±${Math.round(st.compassAcc)}°: wave the phone in a figure 8</span>`);
  if (st.feedErr) bits.push(`<span class="err">No live data: ${esc(st.feedErr)}</span>`);
  if (st.fetchedAt) {
    const ghosts = st.traffic.length - st.liveCount;
    bits.push(`${st.liveCount} aircraft within 25 nm${ghosts ? ` + ${ghosts} estimated` : ''}`);
    const srcs = [];
    if (st.feeds) for (const [n, v] of Object.entries(st.feeds)) srcs.push(`${n} ${v.startsWith('ok') ? '✓' : '✗'}`);
    const mark = (s) => (s.at && !s.err ? '✓' : s.off ? '✗ blocked' : s.err ? '✗' : '…');
    srcs.push(`AvioADSB ${mark(src.avio)}`);
    bits.push(`<span class="small">${esc(srcs.join(' '))}</span>`);
  }
  if (st.fetchedAt && !st.liveCount && lastRaw.summary) bits.push(`<span class="warn">Debug: ${esc(lastRaw.summary)}</span>`);
  if (camOn) { drawAR(); return; }
  setStatus(bits.join(' · '));
  if (st.feed || src.avio.at) $('credit').innerHTML = `Live data: ${[st.feed && esc(st.feed.name), src.avio.at && 'Data: <a href="https://avioadsb.org">AvioADSB</a> (CC BY-NC 4.0)'].filter(Boolean).join(', ')} (personal, non-commercial use). Details: <a href="https://www.adsbdb.com">adsbdb.com</a>.`;
  // Look up registrations for the aircraft on screen that came without one.
  for (const c of [st.ranked[0], ...(st.listItems ?? []), ...(st.recentItems ?? [])]) if (c && !c.ac.reg) fillReg(c.ac);
  drawRadar();
  renderCandidates();
}

function drawRadar() {
  const svg = $('radar');
  const head = st.az ?? 0;
  const pt = (az, el) => {
    const r = 100 * (90 - Math.max(0, el)) / 90, a = ((az - head) * Math.PI) / 180;
    return [r * Math.sin(a), -r * Math.cos(a)];
  };
  let h = '<circle r="100" class="ring"/><circle r="66.7" class="ring"/><circle r="33.3" class="ring"/>';
  for (const [l, az] of [['N', 0], ['E', 90], ['S', 180], ['W', 270]]) {
    const [x, y] = pt(az, -8); h += `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}">${l}</text>`;
  }
  if (st.az != null) {
    const [x, y] = pt(st.az, $('use-tilt').checked && st.el != null ? st.el : 30);
    h += `<circle class="aim" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9"/>`;
  }
  const topHex = st.ranked[0]?.ac.hex;
  for (const s of st.sky ?? []) {
    if (s.el < -2) continue;
    const [x, y] = pt(s.az, s.el);
    const top = s.ac.hex === topHex;
    h += `<circle class="ac${top ? ' top' : ''}${s.ac.ghost ? ' ghost' : ''}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${top ? 4 : 2.6}"/>`;
    if (top || s.d < 15000) h += `<text class="lbl" x="${(x + 5).toFixed(1)}" y="${y.toFixed(1)}">${esc(s.ac.reg ?? s.ac.call ?? '')}</text>`;
  }
  svg.innerHTML = h;
}

const fmtAgo = (sec) => sec < 60 ? `${Math.round(sec)}s ago` : `${Math.round(sec / 60)} min ago`;
const label = (ac) => ac.reg ?? ac.call ?? ac.hex.toUpperCase();
function describe(c) {
  const a = c.ac, alt = c.altFt ?? a.altFt;
  return [a.ghost ? `estimated, lost ${fmtAgo(a.lostS)}` : null, a.type, a.call,
    a.ground ? 'on ground' : alt != null ? `${(Math.round(alt / 100) * 100).toLocaleString()} ft` : null,
    c.d != null ? `${(c.d / 1000).toFixed(1)} km ${compass(c.az)}` : null, c.el != null ? `${Math.round(c.el)}° up` : null,
    c.off != null ? `${Math.round(c.off)}° off` : null].filter(Boolean).join(' · ');
}
let lastRecentKey = '';
function renderRecent() {
  const now = Date.now();
  const items = [...st.recent.values()].sort((a, b) => b.at - a.at).slice(0, 12);
  st.recentItems = items.map((r) => ({ ac: r.ac }));
  const key = items.map((r) => r.ac.hex + (r.ac.reg ?? '') + Math.round((now - r.at) / 30000)).join();
  if (key === lastRecentKey) return;
  lastRecentKey = key;
  $('recent-h').hidden = !items.length;
  $('recent').innerHTML = items.map((r, i) => {
    const a = r.ac;
    const sub = [a.type, a.call, `closest ${(r.d / 1000).toFixed(1)} km ${compass(r.az)}, ${Math.round(r.maxEl)}° up`, now - r.at < 15000 ? 'now' : fmtAgo((now - r.at) / 1000)].filter(Boolean).join(' · ');
    return `<li><button data-i="${i}"><span class="txt"><span class="r">${esc(label(a))}</span><span class="sub">${esc(sub)}</span></span></button></li>`;
  }).join('');
}
$('recent').addEventListener('click', (e) => {
  const i = e.target.closest('button')?.dataset.i;
  const r = i != null && st.recentItems?.[i];
  if (r) choose(r.ac, null, 'recent');
});
// ---------- airport board (AeroDataBox via relay) ----------
// For low planes the ADS-B feeds miss: what landed or took off at your airport in the last/next
// 20 minutes, with the registration from the airline's assignment. Fetched only when you tap the
// button (free plan is ~200 boards a month), then cached for 45 minutes.
async function myAirport() {
  const list = await loadAirports();
  const code = (ls.get('airport') || '').toUpperCase();
  if (/^[A-Z]{4}$/.test(code)) return list.find((a) => a.icao === code) ?? { icao: code, name: code };
  return st.obs ? nearestAirport(list, st.obs.lat, st.obs.lon, 60) : null;
}
$('board-btn').addEventListener('click', async () => {
  const msg = $('board-msg');
  const ap = await myAirport();
  if (!ap) { msg.textContent = st.obs ? 'No airport with scheduled flights within 60 km. Set yours under My log.' : 'Waiting for your GPS position…'; return; }
  msg.textContent = `Fetching ${ap.name} board…`;
  $('board-btn').disabled = true;
  try {
    const b = await fetchBoard(ap.icao);
    st.board = { ...b, name: ap.name, lat: ap.lat, lon: ap.lon };
    const left = Object.entries(b.units ?? {}).find(([k]) => /units-remaining|requests-remaining/.test(k));
    st.boardNote = `${ap.name}: board from ${new Date(b.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${b.cached ? ' (saved copy, no credits used)' : ''}${left ? ` · ${left[1]} ${left[0].includes('units') ? 'units' : 'calls'} left this month` : ''}`;
    lastBoardKey = '';
    renderBoard();
  } catch (e) { msg.textContent = `Board not available: ${e.message}`; }
  finally { $('board-btn').disabled = false; }
});
let lastBoardKey = '';
const verdictTag = (f) => ` <span class="v ${f.verdict}">${f.verdict}</span>`;
// What the live feed shows of a board flight right now: on the ground, or how far from you.
function liveTrack(f) {
  const a = boardMatch(f);
  if (!a) return null;
  const s = st.sky?.find((x) => x.ac.hex === a.hex);
  return { ground: !!a.ground && (a.gs ?? 0) < 60, d: s?.d ?? (st.obs && a.lat != null ? dist(st.obs.lat, st.obs.lon, a.lat, a.lon) : 20000) };
}
function boardMatch(f) {
  return st.traffic.find((a) => (f.hex && a.hex === f.hex) || (f.reg && a.reg === f.reg) || (f.call && a.call && a.call.replace(/\s/g, '') === f.call.replace(/\s/g, '')));
}
function renderBoard() {
  if (!st.board) return;
  const now = Date.now();
  const km = st.obs && st.board.lat != null ? dist(st.obs.lat, st.obs.lon, st.board.lat, st.board.lon) / 1000 : 5;
  const items = boardRank(st.board.list, now, { km, fetchedAt: st.board.fetchedAt, track: liveTrack, windowMin: 30 }).slice(0, 12);
  st.boardItems = items;
  const key = items.map((f) => f.number + Math.round((f.wheels - now) / 60000) + f.verdict + !!boardMatch(f)).join();
  if (key === lastBoardKey) return;
  lastBoardKey = key;
  $('board-msg').textContent = `${st.boardNote} · ${items.length ? 'most likely to be in the sky near you right now first:' : 'nothing taking off or landing within 30 min of now.'}`;
  $('board-btn').textContent = 'Refresh airport board';
  $('board').innerHTML = items.map((f, i) => {
    const mins = Math.round((f.wheels - now) / 60000);
    const when = f.dir === 'arr' ? (mins <= 0 ? `landed ~${-mins} min ago` : `lands in ~${mins} min`) : (mins <= 0 ? `took off ~${-mins} min ago` : `takes off in ~${mins} min`);
    const sub = [f.dir === 'arr' ? `from ${f.other ?? '?'}` : `to ${f.other ?? '?'}`, f.number, f.model, f.airline, f.runway && `rwy ${f.runway}`].filter(Boolean).join(' · ');
    const tag = boardMatch(f) ? ' <span class="tag">on radar</span>' : '';
    return `<li class="${f.verdict}"><button data-i="${i}"><span class="txt"><span class="r">${esc(f.reg ?? f.number ?? '?')}${tag}${verdictTag(f)}</span>` +
      `<span class="sub">${esc(when)} · ${esc(sub)}</span><span class="sub why">${esc(f.why)}</span></span></button></li>`;
  }).join('');
}
$('board').addEventListener('click', (e) => {
  const i = e.target.closest('button')?.dataset.i;
  const f = i != null && st.boardItems?.[i];
  if (!f) return;
  const live = boardMatch(f);
  const ac = live ? { ...live, reg: live.reg ?? f.reg } :
    { hex: f.hex ?? '', reg: f.reg, type: null, desc: f.model, call: f.call, op: f.airline, altFt: null, ground: false };
  choose(ac, null, 'board', null, f);
});

let lastListKey = '';
function renderCandidates() {
  renderRecent();
  renderBoard();
  const [best, ...rest] = st.ranked;
  const b = $('best');
  b.disabled = !best;
  $('best-label').textContent = best ? 'Best match: tap to log' : st.fetchedAt ? 'Nothing in that direction. Point at a plane.' : 'Waiting for live data…';
  $('best-reg').textContent = best ? label(best.ac) : '';
  $('best-sub').textContent = best ? describe(best) : '';
  // No match where you're pointing? Show the nearest aircraft instead, so you can still pick one.
  const nearest = !best && st.sky?.length && st.az != null
    ? [...st.sky].filter((s) => s.el > -2).sort((a, b) => a.d - b.d).slice(0, 8)
        .map((s) => ({ ...s, off: st.el != null && $('use-tilt').checked ? Math.hypot(diff(s.az, st.az), s.el - st.el) : Math.abs(diff(s.az, st.az)) }))
    : null;
  const others = nearest ?? rest.slice(0, 8);
  st.listItems = others;
  const key = (nearest ? 'n' : 'r') + others.map((c) => c.ac.hex + Math.round(c.off)).join();
  if (key === lastListKey) return;
  lastListKey = key;
  $('others-h').hidden = !others.length;
  $('others-h').textContent = nearest ? 'Nearest aircraft' : 'Other candidates';
  $('others').innerHTML = others.map((c, i) =>
    `<li><button data-i="${i}"><span class="txt"><span class="r">${esc(label(c.ac))}</span><span class="sub">${esc(describe(c))}</span></span></button></li>`).join('');
}
$('best').addEventListener('click', () => st.ranked[0] && choose(st.ranked[0].ac, st.ranked[0], 'pointing'));
$('others').addEventListener('click', (e) => {
  const i = e.target.closest('button')?.dataset.i;
  const c = i != null && st.listItems?.[i];
  if (c) choose(c.ac, c, 'list');
});
$('manual').addEventListener('submit', (e) => {
  e.preventDefault();
  const reg = normReg($('manual-reg').value);
  if (!reg) return;
  const live = st.traffic.find((t) => t.reg?.toUpperCase() === reg);
  const c = live && st.sky?.find((s) => s.ac.hex === live.hex);
  choose(live ?? { hex: '', reg, type: null, call: null, op: null, altFt: null, ground: false }, c, 'manual');
  $('manual-reg').value = '';
});

// ---------- identify from a photo afterwards ----------
// Read the photo's time, place and camera heading (EXIF), ask the relay what adsb.fi saw near there at that
// moment, and rank by the heading when the photo has one. Each candidate shows a reference photo of that
// exact airframe so you can check the livery against your shot.
const ph = { file: null, small: null, exif: null, t: null, place: null, sky: [], all: [], list: [], board: null, skyBase: [], boardBase: null, imgs: null, vision: null, visionKey: '', visionSent: null, visionRun: null };
const pad = (n) => String(n).padStart(2, '0');
const toLocalInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
function resetPhoto() {
  Object.assign(ph, { file: null, small: null, exif: null, t: null, place: null, sky: [], all: [], list: [], board: null, skyBase: [], boardBase: null, imgs: null, vision: null, visionKey: '', visionSent: null, visionRun: null });
  $('p-file').value = '';
  $('p-imgwrap').hidden = true; $('p-img').removeAttribute('src');
  $('p-crop').hidden = true; $('p-crop-msg').hidden = true; $('p-recheck').hidden = true;
  $('p-meta').hidden = true; $('p-manual').hidden = true; $('p-board-box').hidden = true;
  $('p-msg').textContent = ''; $('p-vision').textContent = ''; $('p-list').innerHTML = ''; $('p-board').innerHTML = ''; $('p-board-msg').textContent = '';
}
function parsePlace(s) {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(s ?? '');
  if (!m) return null;
  const lat = Number(m[1]), lon = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}
const fmtPlace = (p) => `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`;

$('p-file').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  resetPhoto();
  ph.file = f;
  $('p-img').src = URL.createObjectURL(f); $('p-imgwrap').hidden = false;
  try { ph.exif = readExif(new Uint8Array(await f.slice(0, 4 * 1024 * 1024).arrayBuffer())); } catch { ph.exif = null; }
  try { ph.small = await shrinkPhoto(f); } catch { ph.small = f; }
  ph.imgs = photoImages(f).catch(() => null); // for the photo check (Gemini): full frame + crop round the plane
  showCrop();
  const x = ph.exif ?? {};
  const notes = [];
  ph.t = x.time ?? null;
  if (ph.t == null && f.lastModified) { ph.t = f.lastModified; notes.push('No time in the photo, so using the file time: check it.'); }
  else if (x.timeFrom === 'local') notes.push('Photo has no time zone, so read as this phone\'s zone.');
  ph.place = x.lat != null ? { lat: x.lat, lon: x.lon, altM: x.altM ?? 0, from: 'photo' } : null;
  if (!ph.place) notes.push('No location in the photo (turn on Options > Location in the picker next time). Using where you are now: change it if you\'ve moved.');
  if (x.dir != null) notes.push(`Camera was facing ${Math.round(x.dir)}° (${compass(x.dir)}), so that's used to rank.`);
  else notes.push('No camera heading in the photo, so the closest planes come first.');
  $('p-time').value = ph.t != null ? toLocalInput(ph.t) : '';
  $('p-place').value = ph.place ? fmtPlace(ph.place) : '';
  $('p-info').textContent = notes.join(' ');
  $('p-meta').hidden = false; $('p-manual').hidden = false;
  if (!ph.place) await useHere();
  if (ph.place && ph.t != null) findPlanes();
  else $('p-msg').textContent = 'Fill in when and where, then tap Find planes.';
});

// The crop the photo check zooms in on: drawn as a green box. Tap the plane to move it there (or to make one
// when the automatic finder gave up, e.g. a plane on the ground against fences and tarmac).
async function showCrop() {
  const imgs = await ph.imgs, box = $('p-crop'), note = $('p-crop-msg');
  if (!imgs) return;
  note.hidden = false;
  if (!imgs.box) {
    box.hidden = true;
    note.textContent = 'No plane found against plain sky, so the photo check gets the whole frame. Tap the plane in your photo to zoom it in.';
    return;
  }
  Object.assign(box.style, { left: `${(100 * imgs.box.x) / imgs.W}%`, top: `${(100 * imgs.box.y) / imgs.H}%`, width: `${(100 * imgs.box.w) / imgs.W}%`, height: `${(100 * imgs.box.h) / imgs.H}%` });
  box.hidden = false;
  note.textContent = imgs.manual ? 'Using your crop.' : 'Green box = what the photo check zooms in on. Wrong spot? Tap the plane.';
}
$('p-img').addEventListener('click', async (e) => {
  const imgs = await ph.imgs;
  if (!imgs || !ph.file) return;
  const r = e.currentTarget.getBoundingClientRect();
  const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
  // Keep the found box's size if there was one (it fitted the plane), else about a third of the short side.
  const side = imgs.box && !imgs.manual ? imgs.box.w : imgs.box?.w ?? Math.round(Math.min(imgs.W, imgs.H) / 3);
  const p = photoImages(ph.file, { x: fx * imgs.W - side / 2, y: fy * imgs.H - side / 2, w: side }).catch(() => null);
  ph.imgs = p;
  await showCrop();
  // Before the first check has gone off, nothing more to do: it'll use the new crop. After, offer a re-check.
  $('p-recheck').hidden = !(ph.vision || ph.visionRun);
});
$('p-recheck').addEventListener('click', () => { $('p-recheck').hidden = true; photoCheck(true); });

function useHere() {
  if (st.obs) { ph.place = { ...st.obs, from: 'here' }; $('p-place').value = fmtPlace(ph.place); return Promise.resolve(); }
  $('p-msg').textContent = 'Getting your location…';
  return new Promise((res) => navigator.geolocation?.getCurrentPosition(
    (p) => { ph.place = { lat: p.coords.latitude, lon: p.coords.longitude, altM: p.coords.altitude ?? 0, from: 'here' }; $('p-place').value = fmtPlace(ph.place); $('p-msg').textContent = ''; res(); },
    (err) => { $('p-msg').textContent = `Couldn't get your location (${err.message}). Type it in as lat, lon.`; res(); },
    { enableHighAccuracy: true, maximumAge: 60000, timeout: 15000 },
  ) ?? res());
}
$('p-here').addEventListener('click', async () => { await useHere(); });
$('p-go').addEventListener('click', () => findPlanes());

function readInputs() {
  const t = $('p-time').value ? new Date($('p-time').value).getTime() : NaN;
  if (!Number.isFinite(t)) { $('p-msg').textContent = 'Set when the photo was taken.'; return false; }
  // Keep the exact EXIF time (with its seconds and zone) unless the box was changed.
  if (ph.t == null || toLocalInput(ph.t) !== $('p-time').value) ph.t = t;
  const p = parsePlace($('p-place').value);
  if (!p) { $('p-msg').textContent = 'Set where you were, as lat, lon (e.g. 51.47, -0.45).'; return false; }
  if (!ph.place || fmtPlace(ph.place) !== fmtPlace(p)) ph.place = { ...p, altM: 0, from: 'typed' };
  return true;
}

async function findPlanes() {
  if (!readInputs()) return;
  if (ph.t > Date.now()) { $('p-msg').textContent = 'That time is in the future.'; return; }
  const msg = $('p-msg');
  msg.textContent = 'Looking up flight history…';
  $('p-go').disabled = true; $('p-list').innerHTML = '';
  ph.board = null; ph.boardBase = null; ph.vision = null; ph.visionSent = null; ph.visionKey = ''; $('p-board').innerHTML = ''; $('p-board-msg').textContent = ''; $('p-vision').textContent = '';
  $('p-board-box').hidden = false;
  try {
    const { list } = await fetchHistory(ph.place.lat, ph.place.lon, ph.t, 40);
    const obs = { lat: ph.place.lat, lon: ph.place.lon, altM: ph.place.altM ?? 0 };
    const dir = ph.exif?.dir ?? null;
    ph.all = photoRank(skyPositions(obs, list.map((a) => ({ ...a, ageS: 0, histAgeS: a.ageS }))), dir);
    ph.sky = ph.skyBase = ph.all.slice(0, 10);
    msg.textContent = ph.sky.length
      ? `${ph.sky.length} aircraft adsb.fi saw near you around ${new Date(ph.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Most likely first: tap the one in your photo.`
      : 'adsb.fi saw nothing within 40 km in the 10 minutes either side. The free feeds can\'t hear low planes everywhere (Tenerife South\'s runway is a blind spot), so try the airport board, or type the reg.';
    renderPhotoList();
    // History only knows hex + callsign: wait (up to 4 s) for adsbdb's reg, type and owner, so the photo check
    // compares the photo with "TUI 737-800" rather than a bare "TOM43K".
    const filled = ph.sky.map((c) => fillReg(c.ac, () => { renderPhotoList(); loadRef(c); }).then(() => loadRef(c)));
    await Promise.race([Promise.allSettled(filled), new Promise((r) => setTimeout(r, 4000))]);
    // Nothing close in time and space, but the photo was taken at an airport: low traffic there is probably
    // out of the free feeds' reach (e.g. Tenerife South below ~10,000 ft), so check the board straight away.
    const close = ph.all.some((c) => c.d < 15000 && Math.abs(c.ac.dt ?? 0) <= 120);
    if (!close && !ph.board) {
      const ap = nearestAirport(await loadAirports(), ph.place.lat, ph.place.lon, 15);
      if (ap) await loadPhotoBoard(true, false);
    }
    photoCheck();
  } catch (e) {
    msg.textContent = `History lookup failed: ${e.message}`;
  } finally { $('p-go').disabled = false; }
}
function loadRef(c) {
  if (!c.ac.reg || c.ref !== undefined) return;
  c.ref = null;
  refPhoto(c.ac.reg).then((r) => { c.ref = r; renderPhotoList(); });
}
function renderPhotoList() {
  $('p-list').innerHTML = ph.sky.map((c, i) => {
    const a = c.ac;
    const img = c.ref ? `<img src="${esc(c.ref.thumb)}" alt="Reference photo of ${esc(a.reg)}" loading="lazy">` : '<span class="ref-none"></span>';
    const credit = c.ref ? `<span class="credit">Photo: ${esc(c.ref.by)} / <a href="${esc(c.ref.link)}" target="_blank" rel="noopener">planespotters.net</a></span>` : '';
    const sub = [a.type, a.op, a.call].filter(Boolean).join(' · ');
    const where = [a.ground ? 'on ground' : c.altFt != null ? `${(Math.round(c.altFt / 100) * 100).toLocaleString()} ft` : null,
      `${(c.d / 1000).toFixed(1)} km ${compass(c.az)}`, `${Math.round(c.el)}° up`, c.off != null ? `${Math.round(c.off)}° off camera` : null].filter(Boolean).join(' · ');
    // Patchy coverage: worked out from a fix minutes away (e.g. first picked up climbing out after take-off).
    const dt = a.dt ?? 0;
    const est = Math.abs(dt) >= 60 ? `estimated: ${dt > 0 ? 'first seen' : 'last seen'} ${Math.round(Math.abs(dt) / 60)} min ${dt > 0 ? 'after' : 'before'} your photo` : '';
    const conf = (i === 0 && c.confidence >= 0.6 ? ' <span class="conf">likely</span>' : '') + matchTag(c);
    return `<li><button data-i="${i}">${img}<span class="txt"><span class="r">${esc(label(a))}${conf}</span>` +
      `<span class="sub">${esc(sub)}</span><span class="sub">${esc(where)}</span>${est ? `<span class="sub">${esc(est)}</span>` : ''}${credit}</span></button></li>`;
  }).join('');
}
const photoExtra = (source, confidence) => ({
  photo: ph.small, seenAt: new Date(ph.t).toISOString(), lat: ph.place.lat, lon: ph.place.lon, matchSource: source, matchConfidence: confidence,
});
$('p-list').addEventListener('click', (e) => {
  if (e.target.closest('a')) return; // photo credit link
  const i = e.target.closest('button')?.dataset.i;
  const c = i != null && ph.sky[i];
  if (c) choose(c.ac, c, 'photo', photoExtra(visionOk(c) ? 'adsb.fi history + photo check' : 'adsb.fi history', visionOk(c) ? Math.min(0.95, c.confidence + 0.3) : c.confidence));
});
$('p-manual').addEventListener('submit', (e) => {
  e.preventDefault();
  const reg = normReg($('p-manual-reg').value);
  if (!reg || !readInputs()) return;
  const hit = ph.sky.find((c) => c.ac.reg?.toUpperCase() === reg);
  choose(hit?.ac ?? { hex: '', reg, type: null, call: null, op: null, altFt: null, ground: false }, hit ?? null, 'photo', photoExtra(hit ? 'adsb.fi history' : 'typed reg', 1));
  $('p-manual-reg').value = '';
});

// Airport board at the photo's time: for scheduled flights the free feeds missed. 2 AeroDataBox units a lookup.
$('p-board-btn').addEventListener('click', () => loadPhotoBoard(false));
async function loadPhotoBoard(auto, check = true) {
  if (!readInputs()) return;
  const msg = $('p-board-msg');
  const list = await loadAirports();
  const code = (ls.get('airport') || '').toUpperCase();
  const near = nearestAirport(list, ph.place.lat, ph.place.lon, 60);
  const ap = near ?? (/^[A-Z]{4}$/.test(code) ? list.find((a) => a.icao === code) ?? { icao: code, name: code } : null);
  if (!ap) { msg.textContent = 'No airport with scheduled flights within 60 km of where the photo was taken.'; return; }
  // The airport's UTC offset, needed for photos over a day old: the photo's own zone, else this phone's.
  const tz = ph.exif?.tzMin ?? -new Date(ph.t).getTimezoneOffset();
  msg.textContent = `Fetching ${ap.name} board around ${new Date(ph.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}…`;
  $('p-board-btn').disabled = true;
  try {
    const b = await fetchBoardAt(ap.icao, ph.t, tz);
    const km = ap.lat != null ? dist(ph.place.lat, ph.place.lon, ap.lat, ap.lon) / 1000 : 5;
    ph.board = ph.boardBase = boardRank(b.list, ph.t, { km, fetchedAt: b.fetchedAt, track: histTrack, windowMin: 40 }).slice(0, 15);
    msg.textContent = `${auto ? 'Nothing low near you in the flight history, so here\'s the airport board. ' : ''}${ap.name}${b.cached ? ' (saved copy, no credits used)' : ''}: ${ph.board.length ? `most likely first (you were ${km.toFixed(1)} km from the airport; take-offs and landings timed for that).` : 'nothing took off or landed within 40 min of your photo.'}`;
    if (ph.vision) applyVision(); else renderPhotoBoard();
    if (check) photoCheck();
  } catch (e) { msg.textContent = `Board not available: ${e.message}`; }
  finally { $('p-board-btn').disabled = false; }
}
const inHist = (f) => (ph.all ?? []).find((c) => (f.hex && c.ac.hex === f.hex) || (f.reg && c.ac.reg === f.reg) || (f.call && c.ac.call && c.ac.call.replace(/\s/g, '') === f.call.replace(/\s/g, '')));
// What adsb.fi's history saw of a board flight within 2 min of the photo (further off in time says little).
function histTrack(f) {
  const h = inHist(f);
  if (!h || Math.abs(h.ac.dt ?? 0) > 120) return null;
  return { ground: !!h.ac.ground && (h.ac.gs ?? 0) < 60, d: h.d };
}
function renderPhotoBoard() {
  if (!ph.board) return;
  $('p-board').innerHTML = ph.board.map((f, i) => {
    const sub = [f.dir === 'arr' ? `from ${f.other ?? '?'}` : `to ${f.other ?? '?'}`, f.number, f.model, f.airline].filter(Boolean).join(' · ');
    const h = inHist(f), hdt = h?.ac.dt ?? 0;
    const tag = h ? ` <span class="tag">tracked ${Math.abs(hdt) < 60 ? 'at that time' : `${Math.round(Math.abs(hdt) / 60)} min ${hdt > 0 ? 'after' : 'before'}`}, ${(h.d / 1000).toFixed(0)} km ${compass(h.az)}</span>` : '';
    return `<li class="${f.verdict}"><button data-i="${i}"><span class="txt"><span class="r">${esc(f.reg ?? f.number ?? '?')}${verdictTag(f)}${tag}${matchTag(f)}</span><span class="sub">${esc(sub)}</span><span class="sub why">${esc(f.why)}</span></span></button></li>`;
  }).join('');
}
$('p-board').addEventListener('click', (e) => {
  const i = e.target.closest('button')?.dataset.i;
  const f = i != null && ph.board?.[i];
  if (!f) return;
  const ac = { hex: f.hex ?? '', reg: f.reg, type: null, desc: f.model, call: f.call, op: f.airline, altFt: null, ground: false };
  const base = Math.min(0.7, 0.15 + 0.55 * f.p);
  choose(ac, null, 'photo', visionOk(f) ? photoExtra('airport board + photo check', +Math.min(0.95, base + 0.4 * ph.vision.scores[f.vid] * strengthOf(ph.vision)).toFixed(2)) : photoExtra('airport board', +base.toFixed(2)), f);
});

// Photo check: send the photo and the candidates to Gemini (via the relay), then nudge the lists so the ones
// that match the livery and type go up. A vague answer moves nothing; nothing is ever removed.
const scoreOf = (x) => (ph.vision && x.vid ? ph.vision.scores[x.vid] : undefined);
const visionOk = (x) => (strengthOf(ph.vision) > 0 && (scoreOf(x) ?? 0) >= 0.7) || (!!x.vid && ph.vision?.regVid === x.vid);
const matchTag = (x) => (visionOk(x) ? ' <span class="conf">photo match</span>' : '');
async function photoCheck(force = false) {
  const cands = [];
  // Where each was, so the model can rule out e.g. a cruising jet when the photo shows one on the runway.
  const where = (c) => (c.ac.ground ? 'on the ground' : c.altFt != null ? `about ${(Math.round(c.altFt / 500) * 500).toLocaleString('en')} ft, ${(c.d / 1000).toFixed(0)} km away` : '');
  ph.skyBase.forEach((c, i) => { c.vid = `h${i}`; cands.push({ id: c.vid, airline: c.ac.op ?? '', model: c.ac.desc ?? c.ac.type ?? '', reg: c.ac.reg ?? '', flight: c.ac.call ?? '', where: where(c) }); });
  (ph.boardBase ?? []).forEach((f, i) => { f.vid = `b${i}`; cands.push({ id: f.vid, airline: f.airline ?? '', model: f.model ?? '', reg: f.reg ?? '', flight: f.number ?? f.call ?? '', where: f.dir === 'arr' ? 'arriving (landing)' : 'departing (taking off)' }); });
  if (!cands.length) return; // one is enough: the check can still say it doesn't look like the photo
  const key = JSON.stringify(cands);
  if (key === ph.visionKey && !force) return;
  // Already asked Gemini about this photo (or asking now) and only the candidates changed, e.g. the airport
  // board came in afterwards: score the new ones from that answer here instead of spending another request.
  if (!force && !ph.vision && ph.visionRun) await ph.visionRun.catch(() => {});
  if (!force && ph.vision && ph.visionSent) {
    ph.visionKey = key;
    const sent = ph.visionSent, fresh = cands.filter((c) => sent[c.id] !== JSON.stringify(c));
    const scores = Object.fromEntries(cands.filter((c) => !fresh.includes(c)).map((c) => [c.id, ph.vision.gemini[c.id]]).filter(([, v]) => v != null));
    ph.vision = { ...ph.vision, scores: { ...scores, ...localScores(ph.vision, fresh) } };
    applyVision();
    return;
  }
  ph.visionKey = key;
  const box = $('p-vision');
  const imgs = await ph.imgs;
  if (!imgs) { box.textContent = 'Photo check: couldn\'t read the photo.'; return; }
  box.textContent = `Photo check: looking at the livery and type${imgs.cropped ? ' (zoomed in on the plane)' : ''}…`;
  // Quick model first (a few seconds). If it can't pin the type down and read no reg, a slower, sharper model
  // has a go in the background and replaces the answer if it's surer. Sure photos cost one request, unsure two.
  const ask = async (tier) => {
    const run = fetchVision(imgs.images, cands, tier);
    ph.visionRun = run;
    try { return await run; } finally { if (ph.visionRun === run) ph.visionRun = null; }
  };
  const use = (v) => {
    ph.vision = { ...v, gemini: v.scores };
    ph.visionSent = Object.fromEntries(cands.map((c) => [c.id, JSON.stringify(c)]));
    applyVision();
  };
  const sure = (v) => Math.max(v.typeConfidence ?? 0, v.airlineConfidence ?? 0);
  const sky = ph.skyBase;
  let first;
  try {
    first = await ask('quick');
    if (ph.visionKey !== key) return; // a newer search started meanwhile
    use(first);
  } catch (e) {
    if (ph.visionKey === key) { box.textContent = `Photo check unavailable: ${e.message}`; ph.visionKey = ''; }
    return;
  }
  if ((first.typeConfidence ?? 0) >= 0.6 || first.registration || first.model === 'gemini-3.8-flash') return;
  box.insertAdjacentHTML('beforeend', '<p class="small" id="p-vision-more">Taking a closer look with a slower model (up to 40 s)…</p>');
  try {
    const v = await ask('best');
    if (ph.skyBase !== sky) return; // a different photo or search by now
    if (sure(v) >= sure(first)) {
      use(v);
      // The board may have come in meanwhile: score its flights from this answer too (no extra request).
      if (ph.visionKey !== key) { ph.visionKey = ''; photoCheck(); }
    } else $('p-vision-more')?.remove();
  } catch { $('p-vision-more')?.remove(); }
}
// What the photo check thinks it sees, each with its own confidence, e.g. type high, airline low.
const confWord = (x) => (x >= 0.75 ? 'high' : x >= 0.45 ? 'medium' : 'low');
function visionCard(v, k, regMatched = false) {
  const row = (what, val, conf) => {
    const known = val && val !== 'unknown';
    return `<div class="vrow"><span class="vk">${what}</span><span class="vv">${esc(known ? val : 'can\'t tell')}</span>` +
      `<span class="vc ${confWord(known ? conf : 0)}">${confWord(known ? conf : 0)} · ${Math.round((known ? conf : 0) * 100)}%</span>` +
      `<span class="bar"><i style="width:${Math.round((known ? conf : 0) * 100)}%"></i></span></div>`;
  };
  return `<div class="vcard"><b>Photo check</b>${row('Type', v.aircraftType, v.typeConfidence)}${row('Airline', v.airline, v.airlineConfidence)}` +
    `<div class="vrow"><span class="vk">Reg</span><span class="vv">${esc(v.registration || 'not readable')}</span></div>` +
    (v.features ? `<p class="small">Clues: ${esc(v.features)}</p>` : '') +
    `<p class="small">${regMatched ? `Read the registration ${esc(v.registration)} off the photo: that one's at the top.`
      : noneMatch(v) ? `<b>Looks like none of these.</b> ${esc([v.airline, v.aircraftType].filter((x) => x && x !== 'unknown').join(' ') || 'What it sees')} doesn't fit anything listed${ph.boardBase ? '' : ': try the airport board below'}.`
      : k > 0 ? 'Lists below reordered to match.' : 'Not sure enough to reorder anything.'}${v.model ? ` (${esc(v.model)}${v.ms ? `, ${Math.round(v.ms / 1000)} s` : ''})` : ''}</p></div>`;
}
// A registration read off the photo that matches a candidate beats everything else: straight to the top.
const toTop = (list, hit) => (hit ? [hit, ...list.filter((x) => x !== hit)] : list);
function applyVision() {
  const v = ph.vision, k = strengthOf(v);
  const skyHit = regHit(v, ph.skyBase, (c) => c.ac.reg), boardHit = ph.boardBase && regHit(v, ph.boardBase, (f) => f.reg);
  for (const h of [skyHit, boardHit]) if (h) { v.scores[h.vid] = 1; v.regVid ??= h.vid; }
  ph.sky = toTop(rerank(ph.skyBase, scoreOf, k), skyHit);
  if (ph.boardBase) ph.board = toTop(rerank(ph.boardBase, scoreOf, k), boardHit);
  $('p-vision').innerHTML = visionCard(v, k, !!(skyHit || boardHit));
  renderPhotoList();
  renderPhotoBoard();
}

// ---------- confirm ----------
// extra (photo afterwards): { photo, seenAt, lat, lon, matchConfidence, matchSource }
async function choose(ac, c, method, extra = null, flight = null) {
  st.chosen = { ac, c, method, extra, flight, details: undefined };
  st.photo = extra?.photo ?? null;
  $('c-notes').value = '';
  $('c-photo').value = '';
  renderConfirm();
  show('confirm');
  const key = ac.reg || ac.hex;
  const [details, seen] = await Promise.all([key ? lookup(key) : null, ac.reg ? timesSeen(ac.reg).catch(() => 0) : 0]);
  if (st.chosen?.ac !== ac) return;
  st.chosen.details = details;
  st.chosen.seen = details?.reg && details.reg !== ac.reg ? await timesSeen(details.reg).catch(() => 0) : seen;
  renderConfirm();
}
// Only a photo the photo check matched to this plane (camera roll flow) counts for XP; radar picks and typed regs
// go in the logbook without points.
const confirmVerified = () => !!(st.chosen?.extra && /photo check/.test(st.chosen.extra.matchSource ?? ''));
function renderConfirm() {
  const { ac, c, details, seen } = st.chosen;
  $('c-save').textContent = confirmVerified() ? 'Claim catch' : 'Log it (no XP: needs a photo match)';
  $('c-reg').textContent = details?.reg ?? label(ac);
  const nw = $('c-new');
  nw.className = seen === 0 ? 'new' : '';
  nw.textContent = seen == null ? '' : seen === 0 ? 'New one: not in your log yet' : `Seen ${seen}× before`;
  const lines = [];
  if (details === undefined) lines.push('Looking up…');
  if (details) {
    lines.push([details.maker, details.type].filter(Boolean).join(' '));
    lines.push([details.owner, details.country && `(${details.country})`].filter(Boolean).join(' '));
  } else if (details === null) lines.push(ac.desc ?? ac.type ?? 'No extra details found');
  if (ac.call) lines.push(`Flight ${ac.call}`);
  if (c) lines.push(describe(c));
  const x = st.chosen.extra;
  if (x) lines.push(`Seen ${new Date(x.seenAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · matched from ${x.matchSource}`);
  $('c-info').innerHTML = lines.filter(Boolean).map((l) => `<p>${esc(l)}</p>`).join('');
  const geek = geekLines({ reg: details?.reg ?? ac.reg, code: details?.icao ?? ac.type, model: details?.type ?? ac.desc ?? st.chosen.flight?.model,
    ac: { ...ac, hex: ac.hex || details?.hex }, flight: st.chosen.flight, alt: c?.altFt ?? ac.altFt, distM: c?.d ?? null });
  $('c-geek').hidden = !geek.length;
  $('c-geek-list').innerHTML = geek.map((l) => `<li>${esc(l)}</li>`).join('');
  const img = $('c-img');
  if (st.photo) { img.src = URL.createObjectURL(st.photo); img.hidden = false; $('c-img-note').textContent = 'Your photo'; }
  else { img.hidden = true; img.removeAttribute('src'); $('c-img-note').textContent = ''; }
}
$('c-photo').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  try { st.photo = await shrinkPhoto(f); } catch { st.photo = f; }
  renderConfirm();
});
$('c-back').addEventListener('click', () => { const x = st.chosen?.extra; st.chosen = null; if (x) { location.hash = '#photo'; route(); } else { location.hash = '#spot'; route(); } });
$('c-save').addEventListener('click', async () => {
  const { ac, c, details, method, extra } = st.chosen;
  const reg = details?.reg ?? ac.reg;
  if (!reg) { $('c-info').insertAdjacentHTML('beforeend', '<p class="err">No registration known for this one, so it can\'t be logged. Type the reg if you can read it.</p>'); return; }
  $('c-save').disabled = true;
  try {
    await saveCatch({
      reg, type: ac.type ?? details?.icao ?? null, desc: details?.type ?? ac.desc ?? null, maker: details?.maker ?? null,
      operator: details?.owner ?? ac.op ?? null, call: ac.call ?? null, hex: ac.hex || details?.hex || null,
      seenAt: extra?.seenAt ?? new Date().toISOString(), lat: extra ? extra.lat : st.obs?.lat ?? null, lon: extra ? extra.lon : st.obs?.lon ?? null,
      distKm: c ? +(c.d / 1000).toFixed(1) : null, altFt: c?.altFt ?? ac.altFt ?? null, photo: st.photo ?? null,
      notes: $('c-notes').value.trim() || null, method: extra ? 'photo' : method,
      ...(extra ? { matchSource: extra.matchSource, matchConfidence: extra.matchConfidence ?? null, savedAt: new Date().toISOString() } : {}),
      verified: confirmVerified(),
    });
    if (extra) resetPhoto();
    st.chosen = null;
    show('catch'); location.hash = '#catch';
  } catch (e) {
    $('c-info').insertAdjacentHTML('beforeend', `<p class="err">Save failed: ${esc(e.message)}</p>`);
  } finally { $('c-save').disabled = false; }
});

// ---------- log ----------
let urls = [];
async function renderLog() {
  urls.forEach(URL.revokeObjectURL); urls = [];
  let items = [];
  try { items = await allSightings(); } catch (e) { $('stats').textContent = `Couldn't open the log: ${e.message}`; return; }
  const uniq = new Set(items.map((i) => i.reg)).size;
  $('stats').innerHTML = items.length ? `<span>${uniq}</span> airframe${uniq === 1 ? '' : 's'} · ${items.length} sighting${items.length === 1 ? '' : 's'}` : 'Nothing logged yet';
  $('log').innerHTML = items.map((s) => {
    let img = '';
    if (s.photo) { const u = URL.createObjectURL(s.photo); urls.push(u); img = `<img src="${u}" alt="">`; }
    else if (s.hasPhoto) img = '<span class="img-wait">📷</span>';
    const when = new Date(s.seenAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    return `<li><button data-id="${s.id}" data-reg="${esc(s.reg)}">${img}<span class="txt"><span class="r">${esc(s.reg)}</span>` +
      `<span class="sub">${esc([s.desc ?? s.type, s.operator, s.call].filter(Boolean).join(' · '))}</span>` +
      `<span class="sub">${esc(when)}${s.verified === false ? ' · <b class="noxp">no XP</b>' : ''}${s.notes ? ` · ${esc(s.notes)}` : ''}</span></span></button></li>`;
  }).join('');
}
// Tap a log entry: its Geek corner, with Delete (asks again) and Close. Its photo shows big; tap it for full screen.
let sheetUrl = null;
$('sheet-text').addEventListener('click', (e) => {
  if (!e.target.classList.contains('sheet-photo')) return;
  $('photo-full-img').src = e.target.src;
  $('photo-full').hidden = false;
});
$('photo-full').addEventListener('click', () => { $('photo-full').hidden = true; $('photo-full-img').removeAttribute('src'); });
$('log').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const id = Number(b.dataset.id);
  const rec = (await allSightings().catch(() => [])).find((x) => x.id === id);
  const lines = rec ? geekFor(rec) : [];
  if (sheetUrl) URL.revokeObjectURL(sheetUrl);
  sheetUrl = rec?.photo ? URL.createObjectURL(rec.photo) : null;
  $('sheet-text').innerHTML = (sheetUrl ? `<img class="sheet-photo" src="${sheetUrl}" alt="Your photo of ${esc(b.dataset.reg)}">` : '') +
    `<b class="sheet-reg">${esc(b.dataset.reg)}</b>` +
    (rec ? `<span class="small">${esc([rec.desc ?? rec.type, rec.operator, rec.call].filter(Boolean).join(' · '))}</span>` : '') +
    geekHtml(lines, true, rec?.reg ?? b.dataset.reg);
  fillAirframe($('sheet-text'), rec ?? { reg: b.dataset.reg });
  $('sheet-no').textContent = 'Close';
  $('sheet-yes').textContent = 'Delete';
  $('sheet').hidden = false;
  $('sheet-yes').onclick = async () => {
    if ($('sheet-yes').dataset.armed !== '1') { $('sheet-yes').dataset.armed = '1'; $('sheet-yes').textContent = `Really delete ${b.dataset.reg}?`; return; }
    $('sheet').hidden = true; await deleteSighting(id); renderLog(); refreshGame();
  };
  delete $('sheet-yes').dataset.armed;
});
$('sheet-no').addEventListener('click', () => { $('sheet').hidden = true; });
// Tap outside the box to back out too, so the sheet can never trap you.
$('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) $('sheet').hidden = true; });
addEventListener('log-refreshed', () => { if (!$('view-log').hidden) renderLog(); });

// ---------- cloud log account ----------
async function renderAccount() {
  const a = account();
  if (!$('acct-reset').hidden) return;
  $('acct-out').hidden = !!a; $('acct-on').hidden = !a;
  if (!a) return;
  const waiting = await unsyncedCount().catch(() => 0);
  const when = syncState.lastOk ? new Date(syncState.lastOk).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) : 'not yet';
  $('acct-who').textContent = `Signed in as ${a.email}. ` + (syncState.busy ? 'Syncing…' : `Last synced ${when}.`) + (waiting ? ` ${waiting} waiting to upload.` : '');
  $('acct-msg').textContent = syncState.error ? `❌ Sync failed: ${syncState.error}` : '';
}
addEventListener('sync-state', renderAccount);
async function doSignIn(create) {
  const email = $('acct-email').value.trim(), pass = $('acct-pass').value;
  if (!email || !pass) { $('acct-msg').textContent = 'Email and password, please.'; return; }
  if (create && pass.length < 8) { $('acct-msg').textContent = 'Password needs at least 8 characters.'; return; }
  $('acct-msg').textContent = create ? 'Creating your account…' : 'Signing in…';
  $('acct-in').disabled = $('acct-new').disabled = true;
  try { await signIn(email, pass, create); $('acct-pass').value = ''; renderLog(); }
  catch (e) { $('acct-msg').textContent = `❌ ${e.message}`; }
  finally { $('acct-in').disabled = $('acct-new').disabled = false; renderAccount(); }
}
$('acct-out').addEventListener('submit', (e) => { e.preventDefault(); doSignIn(false); });
$('acct-new').addEventListener('click', () => doSignIn(true));
// Forgotten password: Neon Auth emails a link back to /?reset=1&token=… (or &error=INVALID_TOKEN).
$('acct-forgot').addEventListener('click', async () => {
  const email = $('acct-email').value.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { $('acct-msg').textContent = 'Type your email above first, then tap "Forgot password?".'; $('acct-email').focus(); return; }
  $('acct-forgot').disabled = true;
  $('acct-msg').textContent = 'Sending reset email…';
  try { await forgotPassword(email); $('acct-msg').textContent = `📧 If ${email} has an account, a reset link is on its way. It works for 1 hour; check spam too.`; }
  catch (e) { $('acct-msg').textContent = `❌ ${e.message}`; }
  finally { $('acct-forgot').disabled = false; }
});
const resetQ = new URLSearchParams(location.search);
let resetToken = resetQ.get('reset') ? resetQ.get('token') : null;
function showReset(on) {
  $('acct-reset').hidden = !on;
  $('acct-out').hidden = on || !!account();
  if (on) $('acct-on').hidden = true;
}
if (resetQ.get('reset')) {
  window.history.replaceState(null, '', location.pathname + '#settings'); // don't leave the token sitting in the address bar
  if (resetToken) {
    $('rs-email').value = resetEmail() || account()?.email || '';
    showReset(true);
  } else {
    $('acct-msg').textContent = '❌ That reset link has expired or was already used. Type your email and tap "Forgot password?" again.';
  }
}
$('acct-reset').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pass = $('rs-pass').value, email = $('rs-email').value.trim();
  if (pass.length < 8) { $('acct-msg').textContent = 'Use at least 8 characters.'; return; }
  $('rs-go').disabled = true;
  $('acct-msg').textContent = 'Saving…';
  try {
    const out = await resetPassword(resetToken, pass, email);
    resetToken = null; $('rs-pass').value = '';
    showReset(false);
    if (!out.signedIn) $('acct-email').value = email;
    $('acct-msg').textContent = out.signedIn ? '✅ Password changed. You\'re signed in.' : '✅ Password changed. Sign in with the new one.';
    renderAccount();
    if (out.signedIn) renderLog();
  } catch (err) { $('acct-msg').textContent = `❌ ${err.message}`; }
  finally { $('rs-go').disabled = false; }
});
$('rs-cancel').addEventListener('click', () => { resetToken = null; showReset(false); renderAccount(); });
$('acct-sync').addEventListener('click', () => sync());
$('acct-off').addEventListener('click', async () => { await signOut(); renderAccount(); });
renderAccount();
sync();
$('export').addEventListener('click', async () => {
  const items = await allSightings();
  const cols = ['reg', 'type', 'desc', 'maker', 'operator', 'call', 'hex', 'seenAt', 'lat', 'lon', 'distKm', 'altFt', 'notes', 'method'];
  const q = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const csv = [cols.join(','), ...items.map((s) => cols.map((k) => q(s[k])).join(','))].join('\n');
  const file = new File([csv], `skyscanner-log-${new Date().toLocaleDateString('en-CA')}.csv`, { type: 'text/csv' });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch {} }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
  a.click();
});

// ---------- relay setting ----------
// A link like ...?relay=https://x.vercel.app sets the relay in one tap (no typing on an iPad).
// Only Vercel addresses are accepted.
{
  const q = new URLSearchParams(location.search).get('relay');
  if (q && /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.vercel\.app\/?$/i.test(q)) {
    setRelayUrl(q);
    window.history.replaceState(null, '', location.pathname + location.hash);
  }
}
$('lol-key').value = lolKey();
$('airport').value = ls.get('airport') ?? '';
$('relay-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  setLolKey($('lol-key').value);
  ls.set('airport', $('airport').value.trim().toUpperCase());
  const msg = $('relay-msg');
  msg.textContent = `Testing at ${new Date().toLocaleTimeString()}…`;
  try {
    const { list, feed } = await fetchNearby(st.obs?.lat ?? 51.47, st.obs?.lon ?? -0.45, 25);
    msg.textContent = `✅ Working (${new Date().toLocaleTimeString()}): ${list.length} aircraft from ${feed.name}${st.obs ? ' near you' : ' near Heathrow (test)'}.`;
    if (st.obs) poll();
  } catch (err) { msg.textContent = `❌ Not working (${new Date().toLocaleTimeString()}): ${err.message}`; }
});

// =====================================================================================================
// ---------- game: HUD, sounds, toasts ----------
let game = computeGame([]);
const n0 = (x) => Number(x ?? 0).toLocaleString('en-GB');
async function refreshGame() {
  try { game = computeGame(await allSightings()); } catch { return; }
  $('hud').innerHTML = hudHtml(game, ls.get('callsign'));
  const done = game.sorties.list.filter((x) => x.done).length;
  $('cam-sorties').innerHTML = `<a href="#missions">🧭 ${done}/3 sorties</a>${game.streak.current ? `<a href="#missions">🔥 ${game.streak.current}${game.streak.caughtToday ? '' : ' · catch one today!'}</a>` : ''}`;
  if (current === 'missions') renderMissions();
  if (current === 'log') renderHangar();
  if (current === 'dex') renderDex();
}
addEventListener('log-changed', refreshGame);
addEventListener('log-refreshed', refreshGame);

let actx = null;
function initAudio() { try { actx ??= new (window.AudioContext || window.webkitAudioContext)(); actx.resume?.(); } catch {} }
function beep(freq = 880, dur = 0.08, when = 0, type = 'sine', vol = 0.06) {
  if (!actx) return;
  const t = actx.currentTime + when, o = actx.createOscillator(), g = actx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur + 0.02);
}
const fanfare = (big) => (big ? [523, 659, 784, 1047, 1319] : [659, 880, 1175]).forEach((f, i) => beep(f, 0.16, i * 0.09, 'triangle', 0.07));

function toast(html, ms = 3500) {
  const d = document.createElement('div');
  d.className = 'toast'; d.innerHTML = html;
  $('toasts').append(d);
  setTimeout(() => { d.classList.add('out'); setTimeout(() => d.remove(), 400); }, ms);
}

// ---------- catch screen: live camera with AR markers ----------
const cam = { ready: false, zoom: 1, zoomCaps: null, lockHex: null, lockSince: 0, busy: false, pending: null };
async function openCam() {
  try {
    const info = await openCamera($('cam-video'));
    cam.ready = true; cam.zoomCaps = info.zoom; cam.zoom = currentZoom();
    $('cam-gate').hidden = true; $('cam-shoot').disabled = false; $('cam-err').textContent = '';
    renderZoom();
  } catch (e) {
    cam.ready = false;
    $('cam-gate').hidden = false; $('cam-go').hidden = true; $('cam-native').hidden = false;
    $('cam-err').textContent = `${e.message}. You can still catch with the iPhone camera below, or the radar.`;
  }
}
let pauseTimer = null;
// Off the Catch tab the camera is only paused (a fresh open makes iOS ask again); it's handed back after 10 min.
function pauseCamera() {
  clearTimeout(pauseTimer);
  holdCamera($('cam-video'), false);
  pauseTimer = setTimeout(() => { if (current !== 'catch') { stopCamera($('cam-video')); cam.ready = false; } }, 10 * 60_000);
}
function resumeCamera() {
  clearTimeout(pauseTimer);
  if (holdCamera($('cam-video'), true)) { cam.ready = true; $('cam-gate').hidden = true; }
  else if (st.started && $('cam-native').hidden) openCam();
  if (!st.started) $('cam-gate').hidden = false;
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && current === 'catch' && st.started && !cameraOn()) openCam(); });
// Callsign first, so nobody ends up on the league as "Cadet 3F2A".
const CALLSIGN = /^[A-Za-z0-9][A-Za-z0-9 ._-]{1,18}[A-Za-z0-9.]$/;
const csOk = (v) => CALLSIGN.test(v.trim().replace(/\s+/g, ' '));
function gateCallsign() { $('gate-cs-form').hidden = !!ls.get('callsign'); }
$('gate-cs-form').addEventListener('submit', (e) => { e.preventDefault(); $('cam-go').click(); });
/** Save a callsign here and, when signed in, on the league. Returns an error message or null. */
async function saveCallsign(v) {
  const cs = v.trim().replace(/\s+/g, ' ');
  if (!csOk(cs)) return '3 to 20 letters or numbers (spaces, dots, dashes and underscores allowed in the middle).';
  if (account()) {
    try { await setCallsign(cs); } catch (e) { return e.message; }
  }
  ls.set('callsign', cs);
  refreshGame();
  return null;
}
$('cam-go').addEventListener('click', async () => {
  // Ask for motion + camera inside the tap itself, before any await: iOS only shows its prompts from a fresh tap.
  if ($('gate-cs-form').hidden || csOk($('gate-cs').value)) { startSensors(); if (!cameraOn()) openCam(); }
  if (!$('gate-cs-form').hidden) {
    const err = await saveCallsign($('gate-cs').value);
    if (err) { $('gate-cs-msg').textContent = err; $('gate-cs').focus(); return; }
    $('gate-cs-form').hidden = true;
  }
  initAudio();
  $('cam-go').disabled = true; $('cam-go').textContent = 'Scrambling…';
  await startSensors();
  await openCam();
  $('cam-go').disabled = false; $('cam-go').textContent = 'Scramble';
  beep(440, 0.1); beep(880, 0.12, 0.1);
});
function renderZoom() {
  const z = cam.zoomCaps, box = $('cam-zoom');
  if (!z || z.max <= z.min) { box.hidden = true; return; }
  const steps = [1, 2, 3, 5, 10].filter((x) => x >= z.min && x <= z.max);
  box.innerHTML = steps.map((x) => `<button data-z="${x}" class="${Math.abs(cam.zoom - x) < 0.05 ? 'on' : ''}">${x}×</button>`).join('');
  box.hidden = steps.length < 2;
}
$('cam-zoom').addEventListener('click', async (e) => {
  const z = Number(e.target.closest('button')?.dataset.z);
  if (!z) return;
  cam.zoom = await setZoom(z);
  renderZoom();
});

// Draw every aircraft that should be in the picture, lock on to the one nearest the crosshair.
function drawAR() {
  const svg = $('cam-ar'), stage = $('cam-stage'), video = $('cam-video');
  const W = stage.clientWidth, H = stage.clientHeight;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const statusBits = [];
  if (!st.obs) statusBits.push(st.gpsErr ? '⚠️ No GPS' : '⏳ GPS…');
  if (st.az == null) statusBits.push('⏳ Compass…');
  else if (st.offset == null && st.rawCompass != null) statusBits.push('↔️ Hold flat a sec to calibrate');
  if (st.feedErr) statusBits.push('⚠️ No live data');
  else if (st.fetchedAt) statusBits.push(`📡 ${st.liveCount} aircraft`);
  $('cam-status').textContent = statusBits.join('  ');
  if (!st.sky || st.az == null || st.el == null) { svg.innerHTML = ''; lockText(null); return; }
  const zoom = cam.zoom || 1;
  // Scale the aim tolerance with zoom: at 5× the picture is 5 times narrower.
  const cands = rank(st.sky, st.az, st.el, 30 / Math.sqrt(zoom));
  st.camRanked = cands;
  const top = cands[0] && cands[0].off <= 8 / Math.sqrt(zoom) ? cands[0] : null;
  let h = '';
  let offscreen = null;
  for (const s of st.sky) {
    if (s.el < -1 || s.d > 60000) continue;
    const p = project(s.az, s.el, st.az, st.el, video, W, H, zoom);
    const isTop = top && s.ac.hex === top.ac.hex;
    if (!p || !p.on) {
      if (s.el > 3 && s.d < 30000) {
        const off = Math.hypot(diff(s.az, st.az), s.el - st.el);
        if (!offscreen || off < offscreen.off) offscreen = { s, off };
      }
      continue;
    }
    const r = Math.max(9, Math.min(26, 2600 / Math.max(1, s.d / 100)));
    const lbl = esc(label(s.ac));
    const alt = s.ac.ground ? 'ground' : s.altFt != null ? `${n0(Math.round(s.altFt / 100) * 100)} ft` : '';
    const sub = esc([s.ac.type, alt, `${(s.d / 1000).toFixed(1)} km`].filter(Boolean).join(' · '));
    if (isTop) {
      const b = r + 10, k = 10;
      h += `<g class="mk top${s.ac.ghost ? ' ghost' : ''}" transform="translate(${p.x.toFixed(0)},${p.y.toFixed(0)})">` +
        `<path d="M${-b} ${-b + k}V${-b}H${-b + k}M${b - k} ${-b}H${b}V${-b + k}M${b} ${b - k}V${b}H${b - k}M${-b + k} ${b}H${-b}V${b - k}" class="br"/>` +
        `<circle r="3" class="dot"/><text y="${-b - 22}" class="l1">${lbl}</text><text y="${-b - 8}" class="l2">${sub}</text></g>`;
    } else {
      h += `<g class="mk${s.ac.ghost ? ' ghost' : ''}" transform="translate(${p.x.toFixed(0)},${p.y.toFixed(0)})"><circle r="${r.toFixed(0)}" class="ring"/>` +
        `<text x="${(r + 4).toFixed(0)}" y="4" class="l3">${lbl}</text></g>`;
    }
  }
  // Nothing in the picture: an arrow at the edge towards the nearest plane in the sky.
  if (!h && offscreen) {
    const s = offscreen.s, dx = diff(s.az, st.az), dy = s.el - st.el, a = Math.atan2(-dy, dx);
    const m = 46, cx = W / 2, cy = H / 2;
    const t = Math.min((W / 2 - m) / Math.abs(Math.cos(a) || 1e-6), (H / 2 - m) / Math.abs(Math.sin(a) || 1e-6));
    const x = cx + t * Math.cos(a), y = cy + t * Math.sin(a), deg = (a * 180) / Math.PI;
    h += `<g class="edge" transform="translate(${x.toFixed(0)},${y.toFixed(0)})"><path d="M0 -12 L22 0 L0 12 Z" transform="rotate(${deg.toFixed(0)})"/>` +
      `<text y="${y > cy ? -20 : 30}" class="l3c">${esc(label(s.ac))} · ${Math.round(offscreen.off)}°</text></g>`;
  }
  svg.innerHTML = h;
  // Lock-on: hold a plane in the crosshair for half a second.
  const now = performance.now();
  if (top?.ac.hex !== cam.lockHex) { cam.lockHex = top?.ac.hex ?? null; cam.lockSince = now; cam.locked = false; }
  if (top && !cam.locked && now - cam.lockSince > 500) { cam.locked = true; beep(1320, 0.06); beep(1760, 0.08, 0.07); }
  lockText(top, cam.locked);
}
function lockText(top, locked) {
  const box = $('cam-lock'), btn = $('cam-shoot');
  btn.classList.toggle('locked', !!locked);
  $('cam-stage').classList.toggle('locked', !!locked);
  if (!top) {
    box.className = 'lockbox';
    box.innerHTML = st.fetchedAt ? (st.liveCount ? 'Aim the crosshair at a plane' : 'No aircraft on the feeds near you right now') : '';
    return;
  }
  const a = top.ac;
  box.className = `lockbox${locked ? ' on' : ''}`;
  box.innerHTML = `<span class="lk">${locked ? 'LOCKED' : 'ACQUIRING'}</span><b>${esc(label(a))}</b><span>${esc([a.type, a.op, top.altFt != null && !a.ground ? `${n0(Math.round(top.altFt / 100) * 100)} ft` : null, `${(top.d / 1000).toFixed(1)} km`].filter(Boolean).join(' · '))}</span>`;
  for (const c of [top, ...(st.camRanked ?? []).slice(1, 4)]) if (c && !c.ac.reg) fillReg(c.ac);
}

function snapshot() {
  // ground = moving planes on the ground (taxiing, lining up, rolling), which the radar view hides by default.
  // At the airport those are half of what you shoot, so the lock-in always looks at them.
  const ground = st.obs && st.fetchedAt ? skyPositions(st.obs, st.traffic.filter((a) => a.ground && (a.gs ?? 0) >= 3), (Date.now() - st.fetchedAt) / 1000) : [];
  const sky = st.sky ? [...st.sky] : [];
  for (const g of ground) if (!sky.some((s) => s.ac.hex === g.ac.hex)) sky.push(g);
  return { t: Date.now(), obs: st.obs ? { ...st.obs } : null, az: st.az, el: st.el, zoom: cam.zoom || 1, sky, traffic: [...st.traffic] };
}
$('cam-shoot').addEventListener('click', async () => {
  if (cam.busy) return;
  initAudio();
  cam.busy = true;
  const snap = snapshot();
  const fl = $('cam-flash');
  fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go');
  beep(1600, 0.05, 0, 'square', 0.04);
  try { const blob = await grabFrame($('cam-video')); startLock(blob, snap); }
  catch (e) { toast(esc(e.message)); }
  finally { cam.busy = false; }
});
// Fallback when the live camera isn't allowed: the iPhone's own camera via a file picker.
$('cam-native').addEventListener('pointerdown', () => { cam.pending = snapshot(); });
$('cam-file').addEventListener('change', (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (f) startLock(f, cam.pending ?? snapshot());
});

// ---------- lock-in: work out which plane is in the shot ----------
const regKey = (r) => String(r ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function step(icon, text, cls = '') {
  const li = document.createElement('li');
  li.className = cls;
  li.innerHTML = `<span class="si">${icon}</span><span class="st">${text}</span>`;
  $('l-steps').append(li);
  return (t2, c2) => { li.querySelector('.st').innerHTML = t2; if (c2 != null) li.className = c2; };
}
async function startLock(blob, snap) {
  const shot = st.shot = { blob, snap, cands: [], v: null, vscores: {}, pick: null, small: shrinkPhoto(blob).catch(() => blob), alive: true };
  const live = () => st.shot === shot;
  location.hash = '#lock'; route();
  $('l-img').src = URL.createObjectURL(blob);
  $('l-scan').hidden = false;
  $('l-steps').innerHTML = ''; $('l-top').innerHTML = ''; $('l-others').innerHTML = ''; $('l-others-h').hidden = true; $('l-claim').hidden = true; $('l-why').hidden = true; $('l-log').hidden = true;
  shot.imgsP = photoImages(blob).catch(() => null);
  $('l-crop').hidden = true; $('l-crop-msg').hidden = true; $('l-recheck').hidden = true;
  showLockCrop(shot);

  // 1. Radar: what was where you aimed when you pressed the button.
  if (!snap.obs) step('⚠️', 'No GPS fix when you took it, so the radar can\'t help. Type the reg if you can read it.', 'warn');
  else {
    let r = snap.az != null && snap.el != null ? rank(snap.sky, snap.az, snap.el, 30) : [];
    if (!r.length && snap.az != null) {
      r = snap.sky.filter((s) => s.el > -1).map((s) => ({ ...s, off: Math.hypot(diff(s.az, snap.az), s.el - (snap.el ?? s.el)) }))
        .filter((s) => s.off < 70).sort((a, b) => a.off - b.off);
    }
    shot.cands = r.slice(0, 8).map((c) => ({ kind: 'radar', ac: c.ac, c, off: c.off, d: c.d }));
    const t = shot.cands[0];
    step('📡', shot.cands.length ? `Radar: <b>${shot.cands.length}</b> aircraft near your aim. Closest: <b>${esc(label(t.ac))}</b>, ${Math.round(t.off)}° off` : 'Radar: nothing near where you aimed', shot.cands.length ? 'ok' : 'warn');
    const fills = shot.cands.map((c) => fillReg(c.ac));
    await Promise.race([Promise.allSettled(fills), new Promise((res) => setTimeout(res, 3000))]);
  }
  if (!live()) return;
  scoreShot(shot); renderLock(shot);

  // 2. Airport board, when the radar has nothing close (low planes the free feeds miss), and always when you're
  // at the airport itself, where planes taxiing or lining up are as likely as ones in the air.
  const close = shot.cands.some((c) => c.off < 12 && c.d < 15000);
  const ap = snap.obs ? nearestAirport(await loadAirports(), snap.obs.lat, snap.obs.lon, 15) : null;
  const km = ap?.lat != null ? dist(snap.obs.lat, snap.obs.lon, ap.lat, ap.lon) / 1000 : 5;
  const onSite = km < 4;
  shot.ap = ap; shot.apKm = km;
  if (ap && (!close || onSite)) {
    {
      const upd = step('🛬', `Checking ${esc(ap.name)} arrivals and departures…`);
      try {
        const b = await fetchBoard(ap.icao);
        shot.boardRaw = b;
        const items = boardRank(b.list, snap.t, { km, fetchedAt: b.fetchedAt, track: liveTrack, windowMin: onSite ? 30 : 20, onSite }).filter((f) => f.verdict !== 'unlikely').slice(0, onSite ? 8 : 5);
        for (const f of items) {
          if (shot.cands.some((c) => (f.reg && regKey(c.ac.reg) === regKey(f.reg)) || (f.hex && c.ac.hex === f.hex))) continue;
          shot.cands.push({ kind: 'board', flight: f, ac: { hex: f.hex ?? '', reg: f.reg, type: null, desc: f.model, call: f.call, op: f.airline, altFt: null, ground: false } });
        }
        upd(`${esc(ap.name)} board: <b>${items.length}</b> flight${items.length === 1 ? '' : 's'} ${onSite ? 'landing, taking off or taxiing' : 'landing or taking off'} about now`, items.length ? 'ok' : '');
      } catch (e) { upd(`Airport board unavailable: ${esc(e.message)}`, 'warn'); }
      if (!live()) return;
      scoreShot(shot); renderLock(shot);
    }
  }

  // 3. Photo AI: livery, type, maybe the registration itself.
  await runVision(shot);
  shot.visionDone = true;
  finishLock(shot);
}
// The photo AI step. Again later (recheck = true) when you move the crop box after it has run.
async function runVision(shot, recheck = false) {
  const live = () => st.shot === shot;
  const snap = shot.snap;
  const updV = step('🧠', recheck ? 'Photo AI: looking again at your crop…' : 'Photo AI: reading the livery and type…');
  const imgs = await shot.imgsP;
  if (!imgs) { shot.visionErr = 'couldn\'t read the picture'; updV('Photo AI: couldn\'t read the picture', 'warn'); return; }
  shot.visionRunning = true;
  const gen = shot.vgen = (shot.vgen ?? 0) + 1; // a later re-check renumbers the candidates: drop stale answers
  const current = () => live() && shot.vgen === gen;
  const gc = shot.cands.filter((c) => c.kind !== 'reg').map((c, i) => {
    c.vid = `c${i}`;
    const where = c.kind === 'board' ? (c.flight.dir === 'arr' ? 'arriving (landing)' : 'departing (taking off)') : c.ac.ground ? 'on the ground' : c.c?.altFt != null ? `about ${n0(Math.round(c.c.altFt / 500) * 500)} ft, ${(c.d / 1000).toFixed(0)} km away` : '';
    return { id: c.vid, airline: c.ac.op ?? '', model: c.ac.desc ?? c.ac.type ?? '', reg: c.ac.reg ?? '', flight: c.ac.call ?? c.flight?.number ?? '', where };
  });
  const useV = (v) => {
    shot.v = v; shot.vscores = v.scores ?? {};
    const bits = [];
    if (v.airline && v.airline !== 'unknown') bits.push(`${esc(v.airline)} (${Math.round(v.airlineConfidence * 100)}%)`);
    if (v.aircraftType && v.aircraftType !== 'unknown') bits.push(`${esc(v.aircraftType)} (${Math.round(v.typeConfidence * 100)}%)`);
    updV(`Photo AI sees: ${bits.length ? bits.join(', ') : 'a plane, but can\'t make out the airline or type'}`, bits.length ? 'ok' : '');
    if (v.registration) {
      const hit = shot.cands.find((c) => regKey(c.ac.reg) === regKey(v.registration));
      if (!hit) {
        const known = snap.traffic.find((a) => regKey(a.reg) === regKey(v.registration));
        shot.cands.push({ kind: 'reg', ac: known ?? { hex: '', reg: normReg(v.registration), type: null, call: null, op: null, altFt: null, ground: false }, vid: 'reg' });
      }
      if (!$('l-steps').querySelector('.regread')) step('🔤', `Read the registration off the photo: <b>${esc(v.registration)}</b>`, 'ok regread');
    }
    rescueAirline(shot, v);
    if (v.specialLivery && !$('l-steps').querySelector('.livery')) step('🎨', `Special livery spotted${v.liveryNote ? `: ${esc(v.liveryNote)}` : ''}! Big bonus if you claim it.`, 'ok livery');
    scoreShot(shot); renderLock(shot);
  };
  try {
    const v = await fetchVision(imgs.images, gc, 'quick');
    if (!current()) return;
    useV(v);
    // Unsure and no reg: the slower, sharper model has a go in the background and replaces the answer if surer.
    if ((v.typeConfidence ?? 0) < 0.6 && !v.registration && gc.length) {
      const more = step('🔍', 'Taking a closer look with a sharper model…');
      fetchVision(imgs.images, gc, 'best').then((v2) => {
        if (!current()) return;
        if (Math.max(v2.typeConfidence, v2.airlineConfidence) >= Math.max(v.typeConfidence, v.airlineConfidence)) { useV(v2); more('Closer look done', 'ok'); }
        else more('Closer look: no clearer', '');
      }).catch(() => more('Closer look: model busy', ''));
    }
  } catch (e) { if (!recheck) shot.visionErr = e.message; updV(`Photo AI unavailable: ${esc(e.message)}`, 'warn'); }
  finally { shot.visionRunning = false; }
  if (shot.cropMoved && live()) { shot.cropMoved = false; $('l-recheck').hidden = false; }
}
// The photo AI is sure of the airline but nothing on the list flies for it (e.g. an airBaltic A220 lining up
// while the list holds a landed ATR): look wider. Every plane the feed has near you, parked and taxiing ones
// included, and the whole board for the next/last hour or so, then score the new ones from the same answer.
function rescueAirline(shot, v) {
  if (!v?.airline || v.airline === 'unknown' || (v.airlineConfidence ?? 0) < 0.7 || v.registration) return;
  const probe = { airline: v.airline, airlineConfidence: 1, aircraftType: 'unknown', typeConfidence: 0 };
  const entry = dexAirline({ airline: v.airline }) ?? DEX_AIRLINES.find((e) => e.name.toLowerCase().replace(/[^a-z0-9]/g, '') === String(v.airline).toLowerCase().replace(/[^a-z0-9]/g, '')) ?? null;
  const scoreAs = (list) => {
    const sc = {};
    // Found by airline (name or callsign), so the airline matches by construction; the type still has to.
    for (const c of list) sc[c.vid] = localScores(v, [{ id: 'z', airline: v.airline, model: c.ac.desc ?? c.ac.type ?? '', reg: c.ac.reg ?? '' }]).z;
    Object.assign(shot.vscores, sc);
  };
  // A later (sharper) answer replaces the scores: keep the ones found here scored too.
  const prev = shot.cands.filter((c) => /^x\d/.test(c.vid ?? ''));
  if (prev.length) { scoreAs(prev); return; }
  // "airBaltic" = "Air Baltic Corporation": compare without spaces or the usual company words.
  const squash = (x) => String(x ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(airlines?|airways|aviation|corporation|company|limited|ltd|plc|s\.?a\.?|ag|as|group)\b/g, '').replace(/[^a-z0-9]/g, '');
  const want = squash(v.airline);
  const flies = (call, op) => {
    if (entry && dexAirline({ call, airline: op })?.id === entry.id) return true;
    const o = squash(op);
    return o.length >= 3 && want.length >= 3 && (o.includes(want) || want.includes(o) || localScores(probe, [{ id: 'a', airline: op }]).a === 1);
  };
  if (shot.cands.some((c) => c.kind !== 'reg' && flies(c.ac.call, c.ac.op))) return;
  const snap = shot.snap, found = [];
  if (snap.obs) {
    for (const a of snap.traffic) {
      if (a.lat == null || !flies(a.call, a.op)) continue;
      const d = dist(snap.obs.lat, snap.obs.lon, a.lat, a.lon);
      if (d < 12000) found.push({ kind: 'spotted', ac: a, d });
    }
    // Moving ones first (taxiing, rolling, flying), parked ones last.
    const parked = (c) => (c.ac.ground && (c.ac.gs ?? 0) < 3 ? 1 : 0);
    found.sort((x, y) => parked(x) - parked(y) || x.d - y.d);
  }
  const b = shot.boardRaw;
  if (b) {
    const iata = entry?.iata ? new RegExp(`^${entry.iata}\\s*\\d`, 'i') : null;
    const ranked = boardRank(b.list, snap.t, { km: shot.apKm ?? 5, fetchedAt: b.fetchedAt, windowMin: 90, onSite: (shot.apKm ?? 5) < 4 });
    for (const f of ranked) {
      if (!(flies(f.call, f.airline) || (iata && iata.test(f.number ?? '')))) continue;
      if (found.some((c) => (f.reg && regKey(c.ac.reg) === regKey(f.reg)) || (f.hex && c.ac.hex === f.hex))) continue;
      found.push({ kind: 'board', flight: { ...f, p: Math.max(f.p, 0.25) }, ac: { hex: f.hex ?? '', reg: f.reg, type: null, desc: f.model, call: f.call, op: f.airline, altFt: null, ground: false } });
    }
  }
  if (!found.length) {
    if (!$('l-steps').querySelector('.rescue')) step('🔎', `No ${esc(v.airline)} flight in the feeds or on the board near you. Type the reg if you can read it.`, 'warn rescue');
    return;
  }
  const keep = found.slice(0, 4);
  keep.forEach((c, i) => {
    c.vid = `x${i}`;
    if (c.kind === 'spotted') c.share = 1 / keep.filter((k) => k.kind === 'spotted').length;
  });
  shot.cands.push(...keep);
  scoreAs(keep);
  const names = keep.map((c) => c.ac.reg ?? c.flight?.number ?? label(c.ac)).join(', ');
  if (!$('l-steps').querySelector('.rescue')) step('🔎', `Nothing listed was ${esc(v.airline)}, so I looked wider and found: <b>${esc(names)}</b>`, 'ok rescue');
}
// The crop the photo AI zooms in on, drawn as a green box like on the Photo tab. Tap the plane to move it.
async function showLockCrop(shot) {
  const imgs = await shot.imgsP, box = $('l-crop'), note = $('l-crop-msg');
  if (st.shot !== shot || !imgs) return;
  note.hidden = false;
  if (!imgs.box) {
    box.hidden = true;
    note.textContent = 'No plane found against plain sky, so the photo AI gets the whole frame. Tap the plane to zoom it in.';
    return;
  }
  Object.assign(box.style, { left: `${(100 * imgs.box.x) / imgs.W}%`, top: `${(100 * imgs.box.y) / imgs.H}%`, width: `${(100 * imgs.box.w) / imgs.W}%`, height: `${(100 * imgs.box.h) / imgs.H}%` });
  box.hidden = false;
  note.textContent = imgs.manual ? 'Using your crop.' : 'Green box = what the photo AI zooms in on. Wrong spot? Tap the plane.';
}
$('l-img').addEventListener('click', async (e) => {
  const shot = st.shot;
  const imgs = await shot?.imgsP;
  if (!imgs) return;
  const r = e.currentTarget.getBoundingClientRect();
  const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
  const side = imgs.box?.w ?? Math.round(Math.min(imgs.W, imgs.H) / 3);
  shot.imgsP = photoImages(shot.blob, { x: fx * imgs.W - side / 2, y: fy * imgs.H - side / 2, w: side }).catch(() => null);
  await showLockCrop(shot);
  // Not asked yet: the first check will use this crop. Asking now: offer a re-check when it's back. Done: offer now.
  if (shot.visionRunning) shot.cropMoved = true;
  else if (shot.v || shot.visionDone) $('l-recheck').hidden = false;
});
$('l-recheck').addEventListener('click', async () => {
  const shot = st.shot;
  if (!shot) return;
  $('l-recheck').hidden = true;
  $('l-scan').hidden = false;
  await runVision(shot, true);
  if (st.shot === shot) { shot.visionDone = true; finishLock(shot); }
});
function finishLock(shot) {
  if (st.shot !== shot) return;
  $('l-scan').hidden = true;
  scoreShot(shot); renderLock(shot);
  const top = shot.pick ?? shot.cands[0];
  if (top && top.conf >= 0.75) beep(1320, 0.08), beep(1760, 0.12, 0.08);
}
// Each candidate's weight: how close to your aim (radar) or how likely by timetable (board), boosted or cut by
// the photo AI, and a registration read off the photo all but settles it. An "unknown" weight is mixed in so a
// lone vague candidate doesn't show as 100%.
function scoreShot(shot) {
  const v = shot.v;
  // With one candidate there's nothing to separate, so trust the AI's own confidence (a little less).
  const k = !v ? 0 : Object.keys(shot.vscores).length >= 2 ? strengthOf({ ...v, scores: shot.vscores }) : 0.6 * Math.max(v.airlineConfidence ?? 0, v.typeConfidence ?? 0);
  for (const c of shot.cands) {
    let w = c.kind === 'radar' ? Math.exp(-c.off / 6) * Math.exp(-c.d / 40000) * (c.ac.ghost ? 0.6 : 1)
      : c.kind === 'board' ? 0.35 * (c.flight.p ?? 0.3) : c.kind === 'spotted' ? 0.4 * (c.share ?? 1) : 0.6;
    const s = c.vid ? shot.vscores[c.vid] : undefined;
    if (s != null && k > 0) w *= Math.exp(5 * k * (s - 0.5));
    c.regHit = !!(v?.registration && regKey(c.ac.reg) === regKey(v.registration));
    if (c.regHit) w *= 40;
    if (c.typed) w = 1e3;
    c.w = w;
  }
  const sum = shot.cands.reduce((a, c) => a + c.w, 0) + 0.15;
  for (const c of shot.cands) c.conf = c.w / sum;
  shot.cands.sort((a, b) => b.w - a.w);
}
function evidence(shot, c) {
  const out = [];
  if (c.kind === 'radar') {
    out.push(`🎯 ${Math.round(c.off)}° off your aim`);
    out.push(`📏 ${(c.d / 1000).toFixed(1)} km${c.c?.altFt != null && !c.ac.ground ? `, ${n0(Math.round(c.c.altFt / 100) * 100)} ft` : ''}`);
    if (c.ac.ghost) out.push('👻 estimated track');
  }
  if (c.kind === 'spotted') out.push(`📡 ${c.ac.ground ? 'on the ground' : 'in the air'}, ${(c.d / 1000).toFixed(1)} km away (found by airline)`);
  if (c.kind === 'board') {
    const mins = Math.round((c.flight.wheels - shot.snap.t) / 60000);
    out.push(`🛬 ${c.flight.dir === 'arr' ? (mins <= 0 ? `landed ~${-mins} min ago` : `lands in ~${mins} min`) : (mins <= 0 ? `took off ~${-mins} min ago` : `takes off in ~${mins} min`)}`);
  }
  if (c.typed) out.push('⌨️ typed by you');
  const s = c.vid ? shot.vscores[c.vid] : undefined;
  if (s != null && shot.v) out.push(`🧠 photo ${s >= 0.7 ? 'matches' : s >= 0.4 ? 'unsure' : 'doesn\'t match'} (${Math.round(s * 100)}%)`);
  if (c.regHit) out.push('🔤 reg read off your photo');
  return out;
}
function renderLock(shot) {
  const top = shot.pick ?? shot.cands[0];
  if (!top) {
    $('l-top').innerHTML = '<div class="card"><b>No candidates yet.</b><p class="small">If you can read the registration, type it below. Otherwise try the radar or the airport board.</p></div>';
    $('l-claim').hidden = true; $('l-why').hidden = true; $('l-log').hidden = true; return;
  }
  const pct = Math.round(top.conf * 100);
  const a = top.ac;
  const sub = [a.desc ?? a.type, a.op, a.call ?? top.flight?.number].filter(Boolean).join(' · ');
  $('l-top').innerHTML = `<div class="lock-card ${pct >= 75 ? 'sure' : pct >= 45 ? 'maybe' : 'weak'}">` +
    `<div class="ring" style="--p:${pct}"><span>${pct}%</span></div>` +
    `<div class="lc-txt"><span class="lc-state">${pct >= 75 ? 'TARGET LOCKED' : pct >= 45 ? 'PROBABLE' : 'BEST GUESS'}</span><span class="reg">${esc(label(a))}</span><span class="sub">${esc(sub)}</span></div>` +
    `<span id="l-ref" class="lc-ref"></span>` +
    `<div class="chips">${evidence(shot, top).map((e) => `<span class="chip">${esc(e)}</span>`).join('')}</div></div>`;
  if (a.reg) refPhoto(a.reg).then((r) => { if (r && (shot.pick ?? shot.cands[0]) === top && $('l-ref')) $('l-ref').innerHTML = `<img src="${esc(r.thumb)}" alt="Reference photo of ${esc(a.reg)}"><span class="credit">${esc(r.by)} / planespotters.net</span>`; });
  const gate = claimGate(shot, top);
  $('l-claim').hidden = false;
  $('l-claim').disabled = !gate.ok;
  $('l-claim').textContent = gate.ok ? `Claim ${label(a)}` : gate.wait ? 'Checking the photo…' : 'Can\'t claim yet';
  $('l-why').hidden = gate.ok || !gate.why;
  $('l-why').textContent = gate.why ?? '';
  $('l-log').hidden = gate.ok || gate.wait;
  const others = shot.cands.filter((c) => c !== top);
  $('l-others-h').hidden = !others.length;
  $('l-others').innerHTML = others.map((c) => `<li><button data-i="${shot.cands.indexOf(c)}"><span class="txt"><span class="r">${esc(label(c.ac))} <span class="conf">${Math.round(c.conf * 100)}%</span></span>` +
    `<span class="sub">${esc([c.ac.desc ?? c.ac.type, c.ac.op].filter(Boolean).join(' · '))}</span><span class="sub">${esc(evidence(shot, c).join(' · '))}</span></span></button></li>`).join('');
}
$('l-others').addEventListener('click', (e) => {
  const i = e.target.closest('button')?.dataset.i;
  const c = i != null && st.shot?.cands[i];
  if (c) { st.shot.pick = c; renderLock(st.shot); scrollTo({ top: 0, behavior: 'smooth' }); }
});
$('l-manual').addEventListener('submit', (e) => {
  e.preventDefault();
  const reg = normReg($('l-manual-reg').value);
  if (!reg || !st.shot) return;
  const shot = st.shot;
  let c = shot.cands.find((x) => regKey(x.ac.reg) === regKey(reg));
  if (!c) {
    const known = shot.snap.traffic.find((a) => regKey(a.reg) === regKey(reg));
    c = { kind: 'reg', ac: known ?? { hex: '', reg, type: null, call: null, op: null, altFt: null, ground: false } };
    shot.cands.push(c);
  }
  c.typed = true; shot.pick = c;
  $('l-manual-reg').value = '';
  scoreShot(shot); renderLock(shot);
});
$('l-discard').addEventListener('click', () => { st.shot = null; location.hash = '#catch'; });
// To claim (and score), the photo has to back the plane up: a registration read off it, or a photo match of at
// least 60% for that plane, with the overall lock at 50% or more. Otherwise it can only go in the logbook, no XP.
const CLAIM_PHOTO = 0.6, CLAIM_LOCK = 0.5;
function photoScore(shot, c) {
  if (!shot.v) return null;
  if (c.vid && shot.vscores[c.vid] != null) return shot.vscores[c.vid];
  return localScores(shot.v, [{ id: 'x', airline: c.ac.op ?? '', model: c.ac.desc ?? c.ac.type ?? c.flight?.model ?? '', reg: c.ac.reg ?? '' }]).x;
}
function claimGate(shot, c) {
  if (c.regHit) return { ok: true };
  if (!shot.v) return shot.visionDone ? { ok: false, why: `The photo AI couldn't check this shot${shot.visionErr ? ` (${shot.visionErr})` : ''}, so it can't be claimed. You can still log it without XP.` } : { ok: false, wait: true };
  const s = photoScore(shot, c);
  if (s == null || s < CLAIM_PHOTO) return { ok: false, why: `Photo match ${Math.round((s ?? 0) * 100)}%: you need ${CLAIM_PHOTO * 100}% to claim. Get a clearer shot of the livery, or pick the plane that's actually in the photo.` };
  if (!c.typed && c.conf < CLAIM_LOCK) return { ok: false, why: `Lock only ${Math.round(c.conf * 100)}%: you need ${CLAIM_LOCK * 100}%. Aim straight at the plane and shoot again.` };
  return { ok: true };
}
$('l-log').addEventListener('click', () => claimShot(false));
$('l-claim').addEventListener('click', () => claimShot(true));
async function claimShot(verified) {
  const shot = st.shot;
  const c = shot && (shot.pick ?? shot.cands[0]);
  if (!c) return;
  if (verified && !claimGate(shot, c).ok) return;
  const btn = verified ? $('l-claim') : $('l-log');
  btn.disabled = true; btn.textContent = 'Checking the registration…';
  try {
    const details = await lookup(c.ac.reg || c.ac.hex).catch(() => null);
    const reg = details?.reg ?? c.ac.reg;
    if (!reg) { toast('No registration known for that one. Type it in if you can read it.'); return; }
    const v = shot.v, s = photoScore(shot, c) ?? undefined;
    const sources = c.regHit ? 'reg read' : c.typed ? 'typed reg' : [(c.kind === 'radar' || c.kind === 'spotted') && 'live radar', c.kind === 'board' && 'airport board', v && s != null && 'photo AI'].filter(Boolean).join(' + ');
    const rec = {
      reg, type: c.ac.type ?? details?.icao ?? null, desc: details?.type ?? c.ac.desc ?? c.flight?.model ?? null, maker: details?.maker ?? null,
      operator: details?.owner ?? c.ac.op ?? c.flight?.airline ?? null, call: c.ac.call ?? null, hex: c.ac.hex || details?.hex || null,
      seenAt: new Date(shot.snap.t).toISOString(), lat: shot.snap.obs?.lat ?? null, lon: shot.snap.obs?.lon ?? null,
      distKm: c.d != null ? +(c.d / 1000).toFixed(1) : null, altFt: c.c?.altFt ?? c.ac.altFt ?? null, photo: await shot.small, notes: null,
      method: 'camera', matchSource: sources || 'chosen by you', matchConfidence: c.typed ? 1 : +c.conf.toFixed(2), savedAt: new Date().toISOString(),
      verified, photoMatch: s != null ? +s.toFixed(2) : null,
      gs: c.ac.gs ?? null, rate: c.ac.rate ?? null, src: c.ac.src ?? null,
      flight: c.flight ? { number: c.flight.number ?? null, dir: c.flight.dir ?? null, other: c.flight.other ?? null, runway: c.flight.runway ?? null } : null,
      ...(v?.specialLivery && (s == null || s >= 0.5) ? { specialLivery: true, liveryNote: v.liveryNote || null } : {}),
    };
    await saveCatch(rec);
    st.shot = null;
  } catch (e) { toast(`Save failed: ${esc(e.message)}`); }
  finally { btn.disabled = false; if (st.shot) renderLock(st.shot); }
}

// ---------- saving a catch: score before and after, then the reward card ----------
async function saveCatch(rec) {
  if (rec.verified === false) {
    await addSighting(rec);
    toast(`📒 ${esc(rec.reg)} is in your logbook. No XP: it needs a photo match to count.`, 5000);
    location.hash = '#catch'; route();
    return;
  }
  const before = computeGame(await allSightings());
  const id = await addSighting(rec);
  const list = await allSightings();
  const after = computeGame(list);
  game = after;
  const saved = list.find((x) => x.id === id);
  const per = saved && after.per.get(saved.uid);
  showReward({ rec: saved ?? rec, per, gain: gains(before, after), after });
  refreshGame();
}
// Geek corner for a saved catch (camera, radar or photo): type facts, registry, what it was doing when seen.
function geekFor(r) {
  return geekLines({ reg: r.reg, code: r.type, model: r.desc, ac: { hex: r.hex, gs: r.gs, rate: r.rate, src: r.src }, flight: r.flight ?? null,
    alt: r.altFt ?? null, distM: r.distKm != null ? r.distKm * 1000 : null });
}
const geekHtml = (lines, open = false, reg = null) => (lines.length || reg ? `<details class="geek"${open ? ' open' : ''}><summary>🤓 Geek corner</summary>` +
  (reg ? `<div class="af" data-reg="${esc(reg)}"><b>✈️ This airframe</b><p class="small af-wait">Searching the web for ${esc(reg)}…</p></div>` : '') +
  `<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></details>` : '');
// Fill the "This airframe" box: facts Gemini found on the web, each with its sources. Never blocks anything else.
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'source'; } };
async function fillAirframe(root, rec) {
  const box = root?.querySelector('.af');
  if (!box) return;
  try {
    const out = await airframeFacts(rec.reg, { type: rec.desc ?? rec.type, op: rec.operator });
    if (!box.isConnected) return;
    box.innerHTML = '<b>✈️ This airframe</b>' + (out.facts?.length
      ? `<ul>${out.facts.map((f) => `<li>${esc(f.text)} <span class="af-src">${f.sources.map((s) => `<a href="${esc(s.uri)}" target="_blank" rel="noopener">${esc(s.title || host(s.uri))}</a>`).join(' · ')}</span></li>`).join('')}</ul><p class="small">Found by a Google search via Gemini. Usually right, not gospel.</p>`
      : '<p class="small">Nothing on the web about this one yet.</p>');
  } catch {
    box.remove(); // no lookup available (e.g. no free web search on this key): just leave the usual Geek corner
  }
}
let rewardUrl = null;
function showReward({ rec, per, gain, after }) {
  if (rewardUrl) URL.revokeObjectURL(rewardUrl);
  rewardUrl = rec.photo ? URL.createObjectURL(rec.photo) : null;
  const box = $('reward');
  box.innerHTML = rewardHtml({ rec, per, gain, after, photoUrl: rewardUrl });
  box.querySelector('#reward-ok')?.insertAdjacentHTML('beforebegin', geekHtml(geekFor(rec), false, rec.reg));
  fillAirframe(box, rec);
  box.hidden = false;
  const big = gain.rankUp || ['epic', 'legendary'].includes(per?.rarity?.key);
  fanfare(big);
  if (big) confetti(box);
  const el = $('xp-count'), to = gain.xp, t0 = performance.now();
  const tick = (t) => { const k = Math.min(1, (t - t0) / 1200); el.textContent = n0(Math.round(to * (1 - (1 - k) ** 3))); if (k < 1) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  $('reward-ok').addEventListener('click', () => { box.hidden = true; box.innerHTML = ''; location.hash = '#catch'; route(); }, { once: true });
}
function confetti(box) {
  const colors = ['#ffb020', '#4fa3ff', '#4ade80', '#ff6b6b', '#e9b949', '#c084fc'];
  for (let i = 0; i < 60; i++) {
    const d = document.createElement('i');
    d.className = 'confetti';
    d.style.cssText = `left:${Math.random() * 100}%;background:${colors[i % colors.length]};--dx:${(Math.random() - 0.5) * 200}px;--r:${Math.random() * 720}deg;animation-delay:${Math.random() * 0.4}s;animation-duration:${1.6 + Math.random()}s`;
    box.append(d);
  }
}

// ---------- Hangardex ----------
let dxMode = 'types', dxFilter = 'all', dxMedia, dxUrls = [], dxSights = new Map();
const dexMedia = () => (dxMedia ??= fetch('dex-media.json?v=39').then((r) => (r.ok ? r.json() : null)).catch(() => null));
// Your photos of a dex entry, newest first, as object URLs (revoked on the next draw).
function dexShots(mode, id) {
  const rec = (mode === 'airlines' ? game?.dex.airlines : game?.dex.types)?.get(id);
  if (!rec) return [];
  return rec.uids.map((u) => dxSights.get(u)).filter((s) => s?.photo).reverse().map((s) => {
    const url = URL.createObjectURL(s.photo); dxUrls.push(url);
    return { url, reg: s.reg, when: s.seenAt };
  });
}
async function renderDex() {
  const items = await allSightings().catch(() => []);
  dxSights = new Map(items.map((s) => [s.uid ?? `${String(s.reg).toUpperCase()}@${s.seenAt}`, s]));
  try { game = computeGame(items); } catch { return; }
  const media = await dexMedia();
  dxUrls.forEach(URL.revokeObjectURL); dxUrls = [];
  for (const b of $('dx-mode').children) b.classList.toggle('on', b.dataset.m === dxMode);
  for (const b of $('dx-filter').children) b.classList.toggle('on', b.dataset.f === dxFilter);
  $('dx-head').innerHTML = dexHeaderHtml(game, dxMode);
  $('dx-grid').innerHTML = dexGridHtml(game, dxMode, { media, filter: dxFilter, photoFor: (id) => dexShots(dxMode, id)[0]?.url ?? null });
}
$('dx-mode').addEventListener('click', (e) => { const m = e.target.closest('button')?.dataset.m; if (m) { dxMode = m; renderDex(); } });
$('dx-filter').addEventListener('click', (e) => { const f = e.target.closest('button')?.dataset.f; if (f) { dxFilter = f; renderDex(); } });
$('dx-grid').addEventListener('click', async (e) => {
  const id = e.target.closest('.dx-card')?.dataset.id;
  if (!id || !game) return;
  const rec = (dxMode === 'airlines' ? game.dex.airlines : game.dex.types).get(id);
  $('dx-sheet-body').innerHTML = dexDetailHtml(game, dxMode, id, { media: await dexMedia(), shots: dexShots(dxMode, id), count: rec?.uids.length ?? 0 });
  $('dx-sheet').hidden = false;
});
$('dx-sheet-body').addEventListener('click', (e) => {
  if (e.target.tagName !== 'IMG' || !e.target.src.startsWith('blob:')) return;
  $('photo-full-img').src = e.target.src; $('photo-full').hidden = false;
});
// A logo that won't load (offline, Commons down): show the colour badge instead.
document.addEventListener('error', (e) => { if (e.target.classList?.contains('dx-logo')) e.target.closest('.dx-img, .dx-hero')?.classList.add('nologo'); }, true);
$('dx-close').addEventListener('click', () => { $('dx-sheet').hidden = true; });
$('dx-sheet').addEventListener('click', (e) => { if (e.target.id === 'dx-sheet') $('dx-sheet').hidden = true; });

// ---------- missions, hangar, league ----------
function renderMissions() {
  $('m-career').innerHTML = careerHtml(game);
  $('m-sorties').innerHTML = sortiesHtml(game);
  $('m-list').innerHTML = missionsHtml(game);
}
function renderHangar() { $('h-stats').innerHTML = hangarHtml(game); }

let lgMode = 'week', lgRows = null, lgAcct = null;
async function renderLeague(fresh = false) {
  const a = account();
  lgAcct = a?.email ?? null;
  $('lg-body').hidden = !a;
  if (!a) {
    $('lg-acct').innerHTML = '<div class="card"><b>Join the league</b><p class="small">Make an account (or sign in) to get on the table. Your log syncs to the cloud too, so it\'s safe if you lose your phone.</p></div>';
    $('lg-acct').append($('acct'));
    $('lg-callsign').hidden = true;
    return;
  }
  $('acct-slot').insertAdjacentElement('afterend', $('acct')); // back to the Hangar before clearing this box
  $('lg-acct').innerHTML = '';
  $('lg-msg').textContent = 'Loading the table…';
  try {
    await reconcileCallsign();
    if (!ls.get('callsign')) { $('lg-callsign').hidden = false; }
    await sync().catch(() => {});
    const { rows, at } = await fetchLeague(fresh);
    lgRows = rows;
    $('lg-msg').textContent = `${rows.length} player${rows.length === 1 ? '' : 's'} · updated ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    drawLeague();
  } catch (e) { $('lg-msg').textContent = `Couldn't load the league: ${e.message}`; }
}
function drawLeague() {
  if (!lgRows) return;
  $('lg-table').innerHTML = leagueHtml(lgRows, lgMode);
  $('lg-week').classList.toggle('on', lgMode === 'week');
  $('lg-all').classList.toggle('on', lgMode === 'all');
  $('lg-types').classList.toggle('on', lgMode === 'types');
  $('lg-airlines').classList.toggle('on', lgMode === 'airlines');
}
$('lg-types').addEventListener('click', () => { lgMode = 'types'; drawLeague(); });
$('lg-airlines').addEventListener('click', () => { lgMode = 'airlines'; drawLeague(); });
$('lg-week').addEventListener('click', () => { lgMode = 'week'; drawLeague(); });
$('lg-all').addEventListener('click', () => { lgMode = 'all'; drawLeague(); });
$('lg-rename').addEventListener('click', (e) => { e.preventDefault(); $('lg-callsign').hidden = false; $('lg-cs').value = ls.get('callsign') ?? ''; $('lg-cs').focus(); });
$('lg-cs-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const cs = $('lg-cs').value.trim();
  $('lg-cs-msg').textContent = 'Saving…';
  try {
    const err = await saveCallsign(cs);
    if (err) throw new Error(err);
    $('lg-cs-msg').textContent = ''; $('lg-callsign').hidden = true;
    refreshGame(); renderLeague(true);
  } catch (err) { $('lg-cs-msg').textContent = `❌ ${err.message}`; }
});
// After sign-in: the league's callsign wins if there is one, else the one picked on this phone goes up.
let reconciled = null;
async function reconcileCallsign() {
  if (!account() || reconciled === account().email) return;
  try {
    const p = await getProfile();
    const mine = ls.get('callsign');
    if (p.callsign) ls.set('callsign', p.callsign);
    else if (mine) {
      try { await setCallsign(mine); }
      catch (e) { ls.set('callsign', ''); toast(`Callsign "${esc(mine)}" is taken. Pick another in Settings.`, 6000); }
    }
    reconciled = account().email;
    gateCallsign();
    refreshGame();
  } catch {}
}
$('set-cs-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('set-cs-msg').textContent = 'Saving…';
  const err = await saveCallsign($('set-cs').value);
  $('set-cs-msg').textContent = err ? `❌ ${err}` : '✅ Saved';
  if (!err) gateCallsign();
});
addEventListener('sync-state', () => {
  const a = account()?.email ?? null;
  if (a) reconcileCallsign();
  if (a !== lgAcct && current === 'league') renderLeague(true);
  if (!a) reconciled = null;
});

// ---------- boot ----------
$('start').addEventListener('click', start);
if (ls.get('started') && typeof DeviceOrientationEvent?.requestPermission !== 'function') {
  // Not iOS: no tap needed for motion access, so go straight to the camera.
  startSensors().then(() => { if (current === 'catch') openCam(); });
}
gateCallsign();
refreshGame();
// A fresh launch always opens on the camera, whatever page the app was on when it was closed (a Home Screen
// icon from Chrome keeps the address it was added with, e.g. #spot).
if (location.hash && location.hash !== '#catch') window.history.replaceState(null, '', location.pathname + location.search + '#catch');
route();
}
