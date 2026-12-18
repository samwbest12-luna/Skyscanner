import { cameraDirection, diff, normReg, rank, skyPositions, wrap } from './geo.js?v=7';
import { fetchNearby, lastRaw, lolKey, lookup, relayUrl, setLolKey, setRelayUrl } from './feeds.js?v=7';
import { addSighting, allSightings, deleteSighting, persist, shrinkPhoto, timesSeen } from './store.js?v=7';
{
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const ls = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
const compass = (az) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(wrap(az) / 45) % 8];

// ---------- state ----------
const st = {
  started: false, obs: null, gpsAcc: null,
  az: null, el: null, offset: null, absolute: false, rawCompass: null, compassAcc: null,
  traffic: [], fetchedAt: 0, feed: null, feedErr: null,
  ranked: [], chosen: null, photo: null,
};

// ---------- routing ----------
function show(view) {
  for (const v of ['start', 'spot', 'confirm', 'log']) $(`view-${v}`).hidden = v !== view;
  $('nav-spot').classList.toggle('on', view === 'spot' || view === 'start' || view === 'confirm');
  $('nav-log').classList.toggle('on', view === 'log');
  if (view === 'log') renderLog();
}
function route() {
  if (location.hash === '#log') return show('log');
  show(st.started ? (st.chosen ? 'confirm' : 'spot') : 'start');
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

async function start() {
  // iOS needs this from a tap.
  try {
    if (typeof DeviceOrientationEvent?.requestPermission === 'function') {
      const p = await DeviceOrientationEvent.requestPermission();
      if (p !== 'granted') setStatus('<span class="err">Motion access refused. Settings, Safari, Motion &amp; Orientation Access.</span>');
    }
  } catch {}
  addEventListener('deviceorientationabsolute', onOrientation);
  addEventListener('deviceorientation', onOrientation);
  if (!navigator.geolocation) return setStatus('<span class="err">No location support in this browser.</span>');
  navigator.geolocation.watchPosition(
    (p) => {
      const first = !st.obs;
      st.obs = { lat: p.coords.latitude, lon: p.coords.longitude, altM: p.coords.altitude ?? 0 };
      st.gpsAcc = p.coords.accuracy;
      if (first) poll();
    },
    (err) => setStatus(`<span class="err">Location: ${esc(err.message)}. Allow it in Settings, Privacy, Location Services, Safari.</span>`),
    { enableHighAccuracy: true, maximumAge: 10000 },
  );
  st.started = true;
  ls.set('started', '1');
  persist();
  location.hash = '#spot';
  route();
  requestAnimationFrame(loop);
}

// ---------- live traffic ----------
let pollTimer;
async function poll() {
  clearTimeout(pollTimer);
  if (st.obs && !document.hidden) {
    try {
      const { list, feed } = await fetchNearby(st.obs.lat, st.obs.lon, 25);
      Object.assign(st, { traffic: list, feed, fetchedAt: Date.now(), feedErr: null });
    } catch (e) { st.feedErr = e.message; }
  }
  pollTimer = setTimeout(poll, 12000); // ~1000 req/day free adsb.lol key ≈ 3 h of spotting
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && st.obs) poll(); });

// ---------- spot view ----------
function setStatus(html) { $('status').innerHTML = html; }
let lastDraw = 0;
function loop(t) {
  requestAnimationFrame(loop);
  if (t - lastDraw < 250 || $('view-spot').hidden) return;
  lastDraw = t;
  const useTilt = $('use-tilt').checked;
  if (st.obs && st.az != null && st.fetchedAt) {
    const sky = skyPositions(st.obs, st.traffic, (Date.now() - st.fetchedAt) / 1000);
    st.sky = sky;
    st.ranked = rank(sky, st.az, useTilt ? st.el : null);
  }
  const bits = [];
  if (!st.obs) bits.push('Getting GPS fix…');
  else bits.push(`GPS ±${Math.round(st.gpsAcc)} m`);
  if (st.az == null) bits.push('<span class="warn">No compass yet</span>');
  else bits.push(`Facing <b>${Math.round(st.az)}° ${compass(st.az)}</b>${st.el != null ? `, <b>${Math.round(st.el)}° up</b>` : ''}`);
  if (st.offset == null && st.rawCompass != null) bits.push('<span class="warn">Hold the phone flat for a second to calibrate the compass</span>');
  if (st.compassAcc != null && st.compassAcc > 20) bits.push(`<span class="warn">Compass ±${Math.round(st.compassAcc)}°: wave the phone in a figure 8</span>`);
  if (st.feedErr) bits.push(`<span class="err">No live data: ${esc(st.feedErr)}</span>`);
  else if (st.fetchedAt) bits.push(`${st.traffic.length} aircraft within 25 nm${st.traffic.noPos ? ` (+${st.traffic.noPos} heard with no position)` : ''}`);
  if (st.fetchedAt && !st.traffic.length && lastRaw.summary) bits.push(`<span class="warn">Debug: ${esc(lastRaw.summary)}</span>`);
  setStatus(bits.join(' · '));
  if (st.feed) $('credit').innerHTML = `Live data: <a href="${st.feed.site}">${esc(st.feed.name)}</a> (personal, non-commercial use). Details: <a href="https://www.adsbdb.com">adsbdb.com</a>.`;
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
    h += `<circle class="ac${top ? ' top' : ''}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${top ? 4 : 2.6}"/>`;
    if (top || s.d < 15000) h += `<text class="lbl" x="${(x + 5).toFixed(1)}" y="${y.toFixed(1)}">${esc(s.ac.reg ?? s.ac.call ?? '')}</text>`;
  }
  svg.innerHTML = h;
}

const label = (ac) => ac.reg ?? ac.call ?? ac.hex.toUpperCase();
function describe(c) {
  const a = c.ac;
  return [a.type, a.call, a.altFt != null ? `${(Math.round(a.altFt / 100) * 100).toLocaleString()} ft` : a.ground ? 'on ground' : null,
    `${(c.d / 1000).toFixed(1)} km ${compass(c.az)}`, `${Math.round(c.el)}° up`, `${Math.round(c.off)}° off`].filter(Boolean).join(' · ');
}
let lastListKey = '';
function renderCandidates() {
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

// ---------- confirm ----------
async function choose(ac, c, method) {
  st.chosen = { ac, c, method, details: undefined };
  st.photo = null;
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
function renderConfirm() {
  const { ac, c, details, seen } = st.chosen;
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
  $('c-info').innerHTML = lines.filter(Boolean).map((l) => `<p>${esc(l)}</p>`).join('');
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
$('c-back').addEventListener('click', () => { st.chosen = null; show('spot'); });
$('c-save').addEventListener('click', async () => {
  const { ac, c, details, method } = st.chosen;
  const reg = details?.reg ?? ac.reg;
  if (!reg) { $('c-info').insertAdjacentHTML('beforeend', '<p class="err">No registration known for this one, so it can\'t be logged. Type the reg if you can read it.</p>'); return; }
  $('c-save').disabled = true;
  try {
    await addSighting({
      reg, type: ac.type ?? details?.icao ?? null, desc: details?.type ?? ac.desc ?? null, maker: details?.maker ?? null,
      operator: details?.owner ?? ac.op ?? null, call: ac.call ?? null, hex: ac.hex || details?.hex || null,
      seenAt: new Date().toISOString(), lat: st.obs?.lat ?? null, lon: st.obs?.lon ?? null,
      distKm: c ? +(c.d / 1000).toFixed(1) : null, altFt: ac.altFt ?? null, photo: st.photo ?? null,
      notes: $('c-notes').value.trim() || null, method,
    });
    st.chosen = null;
    location.hash = '#log';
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
  $('stats').innerHTML = items.length ? `<span>${uniq}</span> airframes · ${items.length} sightings` : 'Nothing logged yet';
  $('log').innerHTML = items.map((s) => {
    let img = '';
    if (s.photo) { const u = URL.createObjectURL(s.photo); urls.push(u); img = `<img src="${u}" alt="">`; }
    const when = new Date(s.seenAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    return `<li><button data-id="${s.id}" data-reg="${esc(s.reg)}">${img}<span class="txt"><span class="r">${esc(s.reg)}</span>` +
      `<span class="sub">${esc([s.desc ?? s.type, s.operator, s.call].filter(Boolean).join(' · '))}</span>` +
      `<span class="sub">${esc(when)}${s.notes ? ` · ${esc(s.notes)}` : ''}</span></span></button></li>`;
  }).join('');
}
// Tap a log entry to delete it (with confirmation sheet).
$('log').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  $('sheet-text').textContent = `Delete this sighting of ${b.dataset.reg}?`;
  $('sheet').hidden = false;
  $('sheet-yes').onclick = async () => { $('sheet').hidden = true; await deleteSighting(Number(b.dataset.id)); renderLog(); };
});
$('sheet-no').addEventListener('click', () => { $('sheet').hidden = true; });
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
$('relay-url').value = relayUrl();
$('lol-key').value = lolKey();
$('relay-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  setRelayUrl($('relay-url').value);
  setLolKey($('lol-key').value);
  $('relay-url').value = relayUrl();
  const msg = $('relay-msg');
  if (!relayUrl() && !lolKey()) { msg.textContent = 'Nothing set.'; return; }
  msg.textContent = `Testing at ${new Date().toLocaleTimeString()}…`;
  try {
    const { list, feed } = await fetchNearby(st.obs?.lat ?? 51.47, st.obs?.lon ?? -0.45, 25);
    msg.textContent = `✅ Working (${new Date().toLocaleTimeString()}): ${list.length} aircraft from ${feed.name}${st.obs ? ' near you' : ' near Heathrow (test)'}.`;
    if (st.obs) poll();
  } catch (err) { msg.textContent = `❌ Not working (${new Date().toLocaleTimeString()}): ${err.message}`; }
});

// ---------- boot ----------
$('start').addEventListener('click', start);
$('nav-spot').addEventListener('click', (e) => { if (!st.started) { e.preventDefault(); show('start'); } });
route();
}
