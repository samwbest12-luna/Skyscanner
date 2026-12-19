// Flight history for "identify from a photo afterwards".
//
// adsb.fi publishes the readsb "heatmap" files that its globe replay uses: one file per half hour of each UTC
// day, with a snapshot of every aircraft it saw roughly every 30 seconds, kept for over a year:
//   https://globe.adsb.fi/globe_history/YYYY/MM/DD/heatmap/NN.bin.ttf   (NN = 0..47, ~8 MB each)
// Free, no key, but no CORS, so the phone asks the relay. A file appears ~25 min after its half hour ends.
//
// Format: little-endian int32 quads.
//   [0x0e7f7c9d, hi, lo, _]            snapshot time in ms = hi * 2^32 + (lo as unsigned)
//   [hex|flags, w1 > 2^30, cs, cs]     callsign record: 8 ASCII bytes in words 3 and 4
//   [hex|flags, lat*1e6, lon*1e6, w4]  position: altitude = int16(w4 & 0xffff) * 25 ft (-123 = on ground,
//                                      -124 = unknown), ground speed = (w4 >> 16) / 10 kt
// Bit 24 of the first word marks a non-ICAO address (TIS-B etc.).

const MAGIC = 0x0e7f7c9d;
export const MAX_GAP_S = 600; // furthest a fix can be from the photo time and still count
const KT = 0.514444, FT = 0.3048, R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180, deg = (r) => (r * 180) / Math.PI;

export function heatmapUrl(t) {
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  const slot = d.getUTCHours() * 2 + (d.getUTCMinutes() >= 30 ? 1 : 0);
  return `https://globe.adsb.fi/globe_history/${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())}/heatmap/${p(slot)}.bin.ttf`;
}
/** Start times (ms) of the half-hour files needed to cover t ± spanMs. */
export function slotsFor(t, spanMs) {
  const H = 30 * 60000, out = [];
  for (let s = Math.floor((t - spanMs) / H) * H; s <= t + spanMs; s += H) out.push(s);
  return out;
}

function dist(lat1, lon1, lat2, lon2) {
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
function bearing(lat1, lon1, lat2, lon2) {
  const p1 = rad(lat1), p2 = rad(lat2), dl = rad(lon2 - lon1);
  return (deg(Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl))) + 360) % 360;
}

/**
 * Pull the points within a lat/lon box and time window out of one heatmap file.
 * Returns { points: [{ t, hex, lat, lon, altFt, ground, gs }], calls: { hex: callsign } }.
 */
export function readHeatmap(buf, box, t0, t1) {
  const v = new DataView(buf instanceof ArrayBuffer ? buf : buf.buffer, buf.byteOffset ?? 0, buf.byteLength);
  const n = Math.floor(v.byteLength / 16);
  const points = [], calls = {};
  let t = null;
  const latMin = box.latMin * 1e6, latMax = box.latMax * 1e6, lonMin = box.lonMin * 1e6, lonMax = box.lonMax * 1e6;
  for (let i = 0; i < n; i++) {
    const o = i * 16;
    const w0 = v.getInt32(o, true);
    if (w0 === MAGIC) { t = v.getInt32(o + 4, true) * 4294967296 + v.getUint32(o + 8, true); continue; }
    const w1 = v.getInt32(o + 4, true);
    const hex = ((w0 & 0xffffff) >>> 0).toString(16).padStart(6, '0');
    if (w1 > 1073741824) { // callsign record
      let cs = '';
      for (let k = 8; k < 16; k++) { const c = v.getUint8(o + k); if (c > 32 && c < 127) cs += String.fromCharCode(c); }
      if (cs) calls[hex] = cs;
      continue;
    }
    if (t == null || t < t0 || t > t1) continue;
    const w2 = v.getInt32(o + 8, true);
    if (w1 < latMin || w1 > latMax || w2 < lonMin || w2 > lonMax) continue;
    const w3 = v.getInt32(o + 12, true);
    const a = (w3 << 16) >> 16, gs = w3 >> 16;
    points.push({
      t, hex: (w0 & (1 << 24)) ? `~${hex}` : hex, lat: w1 / 1e6, lon: w2 / 1e6,
      altFt: a === -123 || a === -124 ? null : a * 25, ground: a === -123, gs: gs > 0 ? gs / 10 : null,
    });
  }
  return { points, calls };
}

/**
 * Where each aircraft was at time t: interpolated between the snapshots either side of t,
 * or projected from the nearest one (up to MAX_GAP_S away) when there isn't a close pair. `dt` = seconds from the
 * photo to that fix (+ = after).
 * Returns ADSBexchange-v2-style objects (like the live feeds) plus `seen_pos` = seconds from the nearest real fix.
 */
export function positionsAt(points, calls, t, center, maxKm) {
  const byHex = new Map();
  for (const p of points) (byHex.get(p.hex) ?? byHex.set(p.hex, []).get(p.hex)).push(p);
  const out = [];
  for (const [hex, list] of byHex) {
    list.sort((a, b) => a.t - b.t);
    let before = null, after = null;
    for (const p of list) { if (p.t <= t) before = p; else if (!after) after = p; }
    let track = null;
    const pair = before && after ? [before, after] : list.length > 1 ? (before ? list.slice(-2) : list.slice(0, 2)) : null;
    if (pair && dist(pair[0].lat, pair[0].lon, pair[1].lat, pair[1].lon) > 50) track = bearing(pair[0].lat, pair[0].lon, pair[1].lat, pair[1].lon);
    let lat, lon, altFt, ground, gs, age, dt = 0;
    if (before && after && after.t - before.t <= 120000) {
      const k = (t - before.t) / (after.t - before.t);
      lat = before.lat + (after.lat - before.lat) * k;
      lon = before.lon + (after.lon - before.lon) * k;
      altFt = before.altFt != null && after.altFt != null ? before.altFt + (after.altFt - before.altFt) * k : before.altFt ?? after.altFt;
      ground = before.ground && after.ground;
      gs = before.gs ?? after.gs;
      age = Math.min(t - before.t, after.t - t) / 1000;
    } else {
      // No fix either side within 2 min. In patchy coverage (e.g. Tenerife South) planes only show up a
      // few thousand feet above the runway, so use the nearest fix up to 10 min away.
      const p = !before ? after : !after ? before : (t - before.t <= after.t - t ? before : after);
      age = Math.abs(t - p.t) / 1000;
      if (age > MAX_GAP_S) continue;
      ({ lat, lon, altFt, ground, gs } = p);
      dt = (p.t - t) / 1000; // + = seen after the photo
      // Fly it back (or on) along its track and climb/descent rate for up to 2 min, stopping where it would
      // have reached the ground. Further than that the guess gets worse than the fix itself, so use the fix.
      let secs = Math.abs(dt) <= 120 ? -dt : 0;
      if (secs && pair && altFt != null && pair[1].altFt != null && pair[0].altFt != null && pair[1].t > pair[0].t) {
        const rate = (pair[1].altFt - pair[0].altFt) / ((pair[1].t - pair[0].t) / 1000); // ft/s
        const at = altFt + rate * secs;
        if (at <= 0 && rate !== 0) { secs = -altFt / rate; altFt = 0; ground = true; } else altFt = Math.max(0, at);
      }
      if (gs && track != null && !p.ground && secs) { // project along track
        const m = gs * KT * secs;
        const d = m / R, th = rad(track), p1 = rad(lat), l1 = rad(lon);
        const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(th));
        lon = deg(l1 + Math.atan2(Math.sin(th) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2)));
        lat = deg(p2);
      }
    }
    if (center && dist(center.lat, center.lon, lat, lon) > maxKm * 1000) continue;
    const bare = hex.replace(/^~/, '');
    out.push({
      hex: bare, flight: calls[bare] ?? undefined, lat, lon,
      alt_baro: ground ? 'ground' : altFt != null ? Math.round(altFt) : undefined,
      gs: gs ?? undefined, track: track ?? undefined, seen_pos: Math.round(age), dt: Math.round(dt), type: hex.startsWith('~') ? 'tisb_other' : 'adsb_icao',
    });
  }
  return out;
}

export function boxAround(lat, lon, km) {
  const dLat = km / 111.2, dLon = km / (111.2 * Math.max(0.1, Math.cos(rad(lat))));
  return { latMin: lat - dLat, latMax: lat + dLat, lonMin: lon - dLon, lonMax: lon + dLon };
}

/** Everything that was within km of (lat, lon) at time t (ms). fetchBuf(url) -> ArrayBuffer or null (missing file). */
export async function historyAt(lat, lon, t, km, fetchBuf) {
  const span = MAX_GAP_S * 1000 + 30000;
  const slots = slotsFor(t, span);
  const box = boxAround(lat, lon, km + 15);
  const bufs = await Promise.all(slots.map((s) => fetchBuf(heatmapUrl(s)).then((b) => ({ s, b }), (e) => ({ s, err: e.message }))));
  const points = [], calls = {}, files = [];
  for (const { s, b, err } of bufs) {
    files.push({ slot: new Date(s).toISOString(), ok: !!b, error: err ?? (b ? undefined : 'not published yet') });
    if (!b) continue;
    const r = readHeatmap(b, box, t - span, t + span);
    points.push(...r.points);
    Object.assign(calls, r.calls);
  }
  return { files, ac: positionsAt(points, calls, t, { lat, lon }, km) };
}
