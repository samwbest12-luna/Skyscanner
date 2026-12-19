// Photo check: find the plane in the photo, ask the relay (Gemini) what it looks like, and use the answer to
// reorder the candidate lists. Pure helpers are exported for the tests; the canvas bits only run in the browser.

/**
 * Find a plane against open sky. gray = Uint8 brightness, w x h (about 800 px on the long side). The sky's
 * brightness is estimated per 24 px block (its median); a plane is a blob clearly darker than that (backlit,
 * the usual case) or, failing that, clearly brighter (sunlit white fuselage on deep blue). Dark is tried first
 * because a bright pass on its own also locks on to small clouds. Returns { x, y, w, h } (a square with margin,
 * same pixels, may run past the edges) or null when there's no small plane against plain sky, e.g. a close shot
 * or one on the ground: then the full photo is used, unless the user taps the plane.
 */
export function findPlaneBox(gray, w, h) {
  return findBlob(gray, w, h, 1, 120) ?? findBlob(gray, w, h, -1, 60);
}
// sign 1 = plane darker than the sky, -1 = brighter. minSky = how bright a block must be to count as sky.
function findBlob(gray, w, h, sign, minSky) {
  const B = 24, gw = Math.ceil(w / B), gh = Math.ceil(h / B);
  const med = new Float32Array(gw * gh), even = new Uint8Array(gw * gh);
  const vals = new Uint8Array(B * B);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    let n = 0;
    for (let y = gy * B; y < Math.min(h, gy * B + B); y++) for (let x = gx * B; x < Math.min(w, gx * B + B); x++) vals[n++] = gray[y * w + x];
    const v = vals.subarray(0, n).sort();
    const m = v[n >> 1];
    med[gy * gw + gx] = m;
    even[gy * gw + gx] = m > minSky && v[Math.floor(n * 0.9)] - v[Math.floor(n * 0.1)] < 14 ? 1 : 0;
  }
  // Sky level at a pixel: the block median, or the nearest even (sky) block's if this block has the plane in it.
  const bg = new Float32Array(gw * gh);
  for (let i = 0; i < gw * gh; i++) {
    if (even[i]) { bg[i] = med[i]; continue; }
    const gx = i % gw, gy = (i / gw) | 0;
    let best = -1;
    for (let r = 1; r <= 2 && best < 0; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const x = gx + dx, y = gy + dy;
      if (x >= 0 && y >= 0 && x < gw && y < gh && even[y * gw + x]) best = Math.max(best, med[y * gw + x]);
    }
    bg[i] = best;
  }
  const diffAt = (x, y) => { const b = bg[((y / B) | 0) * gw + ((x / B) | 0)]; return b > 0 ? sign * (b - gray[y * w + x]) : -1; };
  const lab = new Uint8Array(w * h);
  let best = null;
  for (let start = 0; start < w * h; start++) {
    if (lab[start] || diffAt(start % w, (start / w) | 0) <= 22) continue; // seed: clearly darker than the sky
    const stack = [start];
    lab[start] = 1;
    let n = 0, minX = w, minY = h, maxX = -1, maxY = -1;
    while (stack.length && n < 40000) {
      const p = stack.pop(), x = p % w, y = (p / w) | 0;
      n++; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (!lab[q] && diffAt(nx, ny) > 9) { lab[q] = 1; stack.push(q); } // grow over the paler parts
      }
    }
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    if (n < 15 || bw < 6 || bw > w * 0.6 || bh > h * 0.4) continue; // a speck, or a close shot
    if (best && n <= best.n) continue;
    // Most blocks round it must be plain sky.
    const side = Math.round(Math.max(bw, bh) * 1.5) + 8;
    const bx = Math.round((minX + maxX) / 2 - side / 2), by = Math.round((minY + maxY) / 2 - side / 2);
    let sky = 0, all = 0;
    for (let gy = Math.floor((by - B) / B); gy <= Math.floor((by + side + B) / B); gy++) for (let gx = Math.floor((bx - B) / B); gx <= Math.floor((bx + side + B) / B); gx++) {
      if (gx < 0 || gy < 0 || gx >= gw || gy >= gh) continue;
      const inside = gx * B + B > minX && gx * B <= maxX && gy * B + B > minY && gy * B <= maxY;
      if (inside) continue;
      all++; sky += even[gy * gw + gx];
    }
    if (all >= 4 && sky >= all * 0.75) best = { n, x: bx, y: by, w: side, h: side };
  }
  return best && { x: best.x, y: best.y, w: best.w, h: best.h };
}

/**
 * Reorder a list using the photo check. scoreOf(item) = 0..1 or undefined, strength = 0..1. Each place lost
 * is worth 15 * strength * (1 - score) positions, so a weak answer barely moves anything and nothing drops off.
 */
export function rerank(items, scoreOf, strength) {
  if (!(strength > 0)) return items.slice();
  return items.map((it, i) => {
    const s = scoreOf(it);
    return { it, k: i + (s == null ? 7 : (1 - s) * 15) * strength };
  }).sort((a, b) => a.k - b.k).map((x) => x.it);
}

/** How much to trust an answer: its confidence, times how clearly it separates the candidates. */
export function strengthOf(v) {
  const s = Object.values(v?.scores ?? {});
  if (s.length < 2) return 0;
  const spread = Math.max(...s) - Math.min(...s);
  const conf = Math.max(v.airlineConfidence ?? 0, v.typeConfidence ?? 0);
  return conf < 0.4 || spread < 0.25 ? 0 : +Math.min(1, conf * spread * 1.5).toFixed(2);
}

// Matching a photo-check answer to flights it wasn't asked about (e.g. the airport board fetched afterwards),
// without spending another Gemini request. Rough on purpose: airline by name, type by family (737, A320...).
const airlineKey = (s) => String(s ?? '').toLowerCase().replace(/\b(airlines?|airways|air lines|aviation|limited|ltd|group|plc|s\.?a\.?|international|uk)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
function sameAirline(a, b) {
  const x = airlineKey(a), y = airlineKey(b);
  if (!x || !y) return null;
  return x === y || (x.length >= 3 && y.includes(x)) || (y.length >= 3 && x.includes(y)) || x.split(' ')[0] === y.split(' ')[0];
}
/** 'Boeing 737-8 MAX' -> { fam: 'b737', sub: 'max' }; null when no family is recognised. */
export function typeFamily(s) {
  const t = String(s ?? '').toLowerCase();
  const sub = (/max/.test(t) && 'max') || (/neo/.test(t) && 'neo') || t.match(/7[0-9]7-?([1-9]00)/)?.[1] || null;
  const m = t.match(/(?:^|[^a-z0-9])(?:airbus\s*)?a?\s?-?(3[0-9]{2}|220)(?![0-9])/);
  if (m && (/airbus|a\s?-?(3[0-9]{2}|220)/.test(t))) return { fam: `a${m[1]}`, sub };
  const b = t.match(/(?:^|[^0-9])(7[0-9]7)(?![0-9])/) ?? t.match(/\bb(3[0-9])m\b/); // 737, B38M (737 MAX 8)
  if (b) return { fam: b[1].length === 3 ? `b${b[1]}` : 'b737', sub: b[1].length === 3 ? sub : 'max' };
  const e = t.match(/(?:embraer|erj|\be)\s*-?(1[0-9]{2})/);
  if (e) return { fam: `e${e[1].slice(0, 2)}`, sub };
  const atr = t.match(/atr\s*-?(42|72)/);
  if (atr) return { fam: `atr${atr[1]}`, sub };
  if (/crj|canadair/.test(t)) return { fam: 'crj', sub };
  if (/dash\s*8|dhc-?8|q400/.test(t)) return { fam: 'dh8', sub };
  return null;
}
function sameType(a, b) {
  const x = typeFamily(a), y = typeFamily(b);
  if (!x || !y) return null;
  if (x.fam !== y.fam) return 0;
  return x.sub && y.sub && x.sub !== y.sub ? 0.6 : 1;
}
const regKey = (r) => String(r ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** The candidate whose registration the photo check read, if any (letters and digits only, so G-EZTH = GEZTH). */
export function regHit(v, items, regOf) {
  const r = regKey(v?.registration);
  return r.length >= 4 ? items.find((x) => regKey(regOf(x)) === r) ?? null : null;
}

/**
 * The check is sure what it sees but nothing on the list fits (e.g. a clear TUI 737 among Ryanair and easyJet
 * radar hits): worth saying so rather than "not sure enough", which strengthOf alone would show.
 */
export function noneMatch(v) {
  const s = Object.values(v?.scores ?? {});
  const conf = Math.max(v?.airlineConfidence ?? 0, v?.typeConfidence ?? 0);
  return s.length > 0 && conf >= 0.6 && Math.max(...s) < 0.3;
}

/** Score candidates [{ id, airline, model, reg }] 0..1 against an answer v (airline/type + their confidences). */
export function localScores(v, candidates) {
  // match 1 -> 0.5 + conf/2, 0 -> 0.5 - conf/2, unknown -> 0.5 (no opinion).
  const part = (match, conf) => (match == null ? 0.5 : 0.5 + 0.5 * Math.max(0, Math.min(1, conf || 0)) * (2 * +match - 1));
  const known = (s) => s && s !== 'unknown';
  const out = {};
  const reg = regKey(v.registration);
  for (const c of candidates) {
    if (reg && regKey(c.reg) === reg) { out[c.id] = 1; continue; }
    const a = known(v.airline) ? sameAirline(v.airline, c.airline) : null;
    const t = known(v.aircraftType) ? sameType(v.aircraftType, c.model) : null;
    out[c.id] = +((part(a, v.airlineConfidence) + part(t, v.typeConfidence)) / 2).toFixed(2);
  }
  return out;
}

// ---------- browser only ----------
async function toB64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
const jpeg = (c, q = 0.85) => new Promise((res) => c.toBlob(res, 'image/jpeg', q));

/** Fit a square crop { x, y, w } (original pixels) inside a W x H image: shifted in from the edges, never bigger. */
export function clampBox(b, W, H) {
  const side = Math.max(1, Math.min(Math.round(b.w), W, H));
  const x = Math.max(0, Math.min(W - side, Math.round(b.x + (b.w - side) / 2)));
  const y = Math.max(0, Math.min(H - side, Math.round(b.y + (b.w - side) / 2)));
  return { x, y, w: side, h: side };
}

/**
 * The photo as base64 JPEGs: the whole frame (max 1600 px) and a crop around the plane, either where the user
 * tapped (manual = square box in original pixels) or found against sky. Also returns the crop box used and the
 * photo's size, so the app can draw it.
 */
export async function photoImages(file, manual = null) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const full = document.createElement('canvas');
  full.width = Math.round(bmp.width * k); full.height = Math.round(bmp.height * k);
  full.getContext('2d').drawImage(bmp, 0, 0, full.width, full.height);
  const out = [await toB64(await jpeg(full))];
  // Look for the plane on a smaller copy, then crop from the original pixels.
  const s = Math.min(1, 800 / Math.max(bmp.width, bmp.height));
  const sm = document.createElement('canvas');
  sm.width = Math.round(bmp.width * s); sm.height = Math.round(bmp.height * s);
  const ctx = sm.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, sm.width, sm.height);
  const px = ctx.getImageData(0, 0, sm.width, sm.height).data;
  const gray = new Uint8Array(sm.width * sm.height);
  for (let i = 0; i < gray.length; i++) gray[i] = (px[i * 4] * 77 + px[i * 4 + 1] * 150 + px[i * 4 + 2] * 29) >> 8;
  const found = manual ? null : findPlaneBox(gray, sm.width, sm.height);
  const W = bmp.width, H = bmp.height;
  // Clamped to the frame: Safari pads (and shrinks) a crop whose source runs off the edge.
  const box = manual ? clampBox(manual, W, H) : found && clampBox({ x: found.x / s, y: found.y / s, w: found.w / s }, W, H);
  if (box) {
    const c = document.createElement('canvas');
    const side = Math.max(256, Math.min(768, box.w));
    c.width = c.height = side;
    c.getContext('2d').drawImage(bmp, box.x, box.y, box.w, box.h, 0, 0, side, side);
    out.push(await toB64(await jpeg(c, 0.9)));
  }
  bmp.close?.();
  return { images: out, cropped: !!box, manual: !!manual, box, W, H };
}
