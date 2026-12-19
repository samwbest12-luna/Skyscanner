// Pure maths: no DOM, so it's unit tested in Node (test/geo.test.js).
const R = 6371008.8, FT = 0.3048, KT = 0.514444;
export const rad = (d) => (d * Math.PI) / 180;
export const deg = (r) => (r * 180) / Math.PI;
export const wrap = (d) => ((d % 360) + 360) % 360;
export const diff = (a, b) => { const d = wrap(a - b); return d > 180 ? d - 360 : d; };

export function dist(lat1, lon1, lat2, lon2) {
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
export function bearing(lat1, lon1, lat2, lon2) {
  const p1 = rad(lat1), p2 = rad(lat2), dl = rad(lon2 - lon1);
  return wrap(deg(Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl))));
}
export function move(lat, lon, brg, m) {
  const d = m / R, t = rad(brg), p1 = rad(lat), l1 = rad(lon);
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t));
  const l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: deg(p2), lon: ((deg(l2) + 540) % 360) - 180 };
}
/** Elevation above horizon, with earth curvature and standard refraction. */
export function elev(groundM, targetAltM, obsAltM) {
  return deg(Math.atan2(targetAltM - obsAltM - (groundM ** 2 / (2 * R)) * 0.87, groundM));
}
export function skyAngle(az1, el1, az2, el2) {
  const c = Math.sin(rad(el1)) * Math.sin(rad(el2)) + Math.cos(rad(el1)) * Math.cos(rad(el2)) * Math.cos(rad(az1 - az2));
  return deg(Math.acos(Math.max(-1, Math.min(1, c))));
}

/**
 * Direction the BACK CAMERA points, from W3C deviceorientation angles (degrees).
 * Uses R = Rz(alpha)·Rx(beta)·Ry(gamma); camera = -Z of the device.
 * Returns azimuth relative to the alpha frame (add the compass offset for true heading),
 * elevation above horizon, and the heading of the phone's top edge in the same frame.
 */
export function cameraDirection(alpha, beta, gamma) {
  const a = rad(alpha), b = rad(beta), g = rad(gamma);
  const e = -Math.sin(g) * Math.cos(a) - Math.cos(g) * Math.sin(b) * Math.sin(a);
  const n = -Math.sin(g) * Math.sin(a) + Math.cos(g) * Math.sin(b) * Math.cos(a);
  const u = -Math.cos(g) * Math.cos(b);
  return { az: wrap(deg(Math.atan2(e, n))), el: deg(Math.asin(Math.max(-1, Math.min(1, u)))), topAz: wrap(-alpha) };
}

/** Each aircraft's place in the observer's sky, extrapolating stale positions along track. */
export function skyPositions(obs, list, extraAgeS = 0) {
  return list.map((ac) => {
    let { lat, lon } = ac;
    const age = ac.ageS + extraAgeS;
    const maxAge = ac.ghost ? 300 : 60;
    if (ac.gs != null && ac.track != null && age > 0 && age < maxAge) ({ lat, lon } = move(lat, lon, ac.track, ac.gs * KT * age));
    let altFt = ac.altFt;
    // Climb/descent extrapolation (matters for lost aircraft on approach or climb-out)
    if (altFt != null && ac.rate != null && age > 0 && age < maxAge) altFt = Math.max(0, altFt + (ac.rate * age) / 60);
    const d = dist(obs.lat, obs.lon, lat, lon);
    const altM = ac.ground || altFt == null ? obs.altM : altFt * FT;
    return { ac, d, az: bearing(obs.lat, obs.lon, lat, lon), el: elev(d, altM, obs.altM), altFt };
  });
}

/** Rank by angular miss from where the phone points (el null = ignore tilt), plus a small distance penalty. */
export function rank(sky, az, el, maxOff = 45) {
  return sky
    .filter((s) => s.el > -2)
    .map((s) => {
      const off = el == null ? Math.abs(diff(s.az, az)) * Math.cos(rad(s.el)) : skyAngle(az, el, s.az, s.el);
      // Estimated (lost) tracks are less certain, so rank them a little lower on a tie.
      return { ...s, off, score: off + Math.min(10, s.d / 5000) + (s.ac.ghost ? 5 : 0) };
    })
    .filter((c) => c.off <= maxOff)
    .sort((a, b) => a.score - b.score);
}

// Registration clean-up: "geupt" -> "G-EUPT". Common prefixes only; unknown ones pass through.
const PFX = new Set(['9A','9H','9M','9V','9K','4X','4K','A6','A7','A9','B','C','CS','CC','D','EC','EI','EK','ES','ET','EW','F','G',
  'HA','HB','HL','HS','HZ','I','JY','LN','LV','LX','LY','LZ','M','OE','OH','OK','OM','OO','OY','PH','PK','PP','PR','PS','PT','RA',
  'RP','S5','SE','SP','SU','SX','TC','UR','VH','VP','VQ','VT','YL','YR','YU','ZK','ZS','2']);
export function normReg(input) {
  const r = String(input).toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (!r || r.includes('-')) return r;
  if (/^N[1-9][0-9A-Z]{0,4}$/.test(r) || /^(JA|HL)[0-9A-Z]{4}$/.test(r)) return r;
  if (/^C[FGI][A-Z]{3}$/.test(r)) return `C-${r.slice(1)}`;
  for (const n of [2, 1]) if (PFX.has(r.slice(0, n)) && /^[A-Z0-9]{3,5}$/.test(r.slice(n))) return `${r.slice(0, n)}-${r.slice(n)}`;
  return r;
}

/** ADSBexchange-v2 style response (adsb.fi, airplanes.live, adsb.lol all use it). */
export function parseFeed(json) {
  const list = Array.isArray(json?.ac) ? json.ac : Array.isArray(json?.aircraft) ? json.aircraft : [];
  const s = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  let noPos = 0;
  const out = list.flatMap((a) => {
    const lat = n(a.lat) ?? n(a.lastPosition?.lat), lon = n(a.lon) ?? n(a.lastPosition?.lon);
    if (lat == null || lon == null) { noPos++; return []; }
    const ground = a.alt_baro === 'ground';
    return [{
      hex: String(a.hex ?? '').replace(/^~/, '').toLowerCase(), reg: s(a.r), type: s(a.t), desc: s(a.desc),
      call: s(a.flight), op: s(a.ownOp), lat, lon, altFt: ground ? null : n(a.alt_geom) ?? n(a.alt_baro), ground,
      gs: n(a.gs), track: n(a.track) ?? n(a.true_heading), ageS: n(a.seen_pos) ?? n(a.seen) ?? 0,
      rate: n(a.baro_rate) ?? n(a.geom_rate), // ft/min
      dt: n(a.dt), // history only: seconds from the photo to the nearest real fix (+ = after)
      src: s(a.type), // adsb_icao, mlat, tisb_..., adsr_... etc.
    }];
  });
  out.noPos = noPos; // aircraft heard but with no position (can't be placed in the sky)
  return out;
}

/** OpenSky /states/all response -> same shape as parseFeed. No registration (filled in later from adsbdb). */
export function parseOpenSky(json) {
  const now = typeof json?.time === 'number' ? json.time : Date.now() / 1000;
  const rows = Array.isArray(json?.states) ? json.states : [];
  return rows.flatMap((r) => {
    if (!Array.isArray(r) || typeof r[5] !== 'number' || typeof r[6] !== 'number') return [];
    const altM = typeof r[13] === 'number' ? r[13] : typeof r[7] === 'number' ? r[7] : null;
    return [{
      hex: String(r[0] ?? '').toLowerCase(), reg: null, type: null, desc: null,
      call: typeof r[1] === 'string' && r[1].trim() ? r[1].trim() : null, op: null,
      lat: r[6], lon: r[5], altFt: r[8] ? null : altM == null ? null : altM / 0.3048, ground: !!r[8],
      gs: typeof r[9] === 'number' ? r[9] / 0.514444 : null, track: typeof r[10] === 'number' ? r[10] : null,
      ageS: typeof r[3] === 'number' ? Math.max(0, now - r[3]) : 0,
      rate: typeof r[11] === 'number' ? r[11] * 196.85 : null,
      src: ['adsb', 'asterix', 'mlat', 'flarm'][r[16]] ?? null,
    }];
  });
}

/**
 * Merge aircraft lists from several feeds by hex. Keeps the freshest position, but fills
 * in missing fields (registration, type...) from whichever feed has them.
 * Each input: { list, at } where `at` is the ms time the response arrived.
 */
export function mergeTraffic(inputs, now = Date.now()) {
  const by = new Map();
  for (const { list, at } of inputs) {
    for (const ac of list ?? []) {
      if (!ac.hex) continue;
      const age = ac.ageS + (now - at) / 1000;
      const cur = by.get(ac.hex);
      if (!cur) { by.set(ac.hex, { ...ac, ageS: age }); continue; }
      const fresher = age < cur.ageS;
      const base = fresher ? { ...ac, ageS: age } : cur;
      const other = fresher ? cur : ac;
      for (const k of ['reg', 'type', 'desc', 'call', 'op', 'rate', 'gs', 'track', 'altFt']) if (base[k] == null && other[k] != null) base[k] = other[k];
      by.set(ac.hex, base);
    }
  }
  return [...by.values()];
}

/** Nearest airport from a list, within maxKm. */
export function nearestAirport(list, lat, lon, maxKm = 60) {
  let best = null;
  for (const a of list) { const d = dist(lat, lon, a.lat, a.lon) / 1000; if (d <= maxKm && (!best || d < best.km)) best = { ...a, km: d }; }
  return best;
}

/** AeroDataBox times look like "2026-12-18 18:05Z" or "2026-12-18 18:05+00:00". */
export function parseAdbTime(t) {
  const v = typeof t === 'string' ? t : t?.utc;
  if (!v) return null;
  const ms = Date.parse(String(v).replace(' ', 'T'));
  return Number.isFinite(ms) ? ms : null;
}

/** AeroDataBox FIDS response -> flat list of movements at the airport. */
export function parseBoard(json) {
  const out = [];
  for (const dir of ['arrivals', 'departures']) {
    for (const f of Array.isArray(json?.[dir]) ? json[dir] : []) {
      const m = f.movement ?? f.arrival ?? f.departure ?? {};
      const times = { runway: parseAdbTime(m.runwayTime), revised: parseAdbTime(m.revisedTime), scheduled: parseAdbTime(m.scheduledTime) };
      out.push({
        dir: dir === 'arrivals' ? 'arr' : 'dep',
        number: f.number ?? null, call: f.callSign ?? null, status: f.status ?? null,
        reg: f.aircraft?.reg ?? null, hex: f.aircraft?.modeS ? String(f.aircraft.modeS).toLowerCase() : null,
        model: f.aircraft?.model ?? null, airline: f.airline?.name ?? null,
        other: m.airport?.name ?? m.airport?.iata ?? null, runway: m.runway ?? null,
        time: times.runway ?? times.revised ?? times.scheduled, timeKind: times.runway ? 'runway' : times.revised ? 'expected' : 'scheduled',
      });
    }
  }
  return out;
}

/** Movements within ±windowMin of `now`, closest in time first. */
export function boardNow(board, now, windowMin = 20) {
  return board.filter((f) => f.time != null && Math.abs(f.time - now) <= windowMin * 60000)
    .sort((a, b) => Math.abs(a.time - now) - Math.abs(b.time - now));
}

/**
 * Rank aircraft for a photo taken afterwards. dir = the compass heading the camera faced (iPhones save it
 * in the photo), or null. With a heading: closest to that bearing wins, distance as a tie-break. Without:
 * closest to you wins. Parked and taxiing planes go below moving ones. confidence (0..1) on each = how clearly it beats the next one.
 */
export function photoRank(sky, dir = null) {
  const list = sky.filter((s) => s.el > -1).map((s) => {
    const off = dir == null ? null : Math.abs(diff(s.az, dir));
    const score = (off ?? 0) + (s.d / 1000) * (dir == null ? 1 : 0.3) + (s.ac.ground && (s.ac.gs ?? 0) < 50 ? 15 : 0) + Math.min(20, (s.ac.histAgeS ?? s.ac.ageS ?? 0) / 30);
    return { ...s, off, score };
  }).sort((a, b) => a.score - b.score);
  list.forEach((c, i) => {
    const next = list[i === 0 ? 1 : 0];
    const margin = next ? next.score - c.score : 20;
    let conf = Math.max(0.05, Math.min(0.95, 0.35 + margin / 15));
    if (c.off != null && c.off > 25) conf *= 0.5;
    c.confidence = +conf.toFixed(2);
  });
  return list;
}
