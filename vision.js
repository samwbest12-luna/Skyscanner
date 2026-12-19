// Photo check: find the plane in the photo, ask the relay (Gemini) what it looks like, and use the answer to
// reorder the candidate lists. Pure helpers are exported for the tests; the canvas bits only run in the browser.

/**
 * Find a plane against open sky. gray = Uint8 brightness, w x h (about 800 px on the long side). The sky's
 * brightness is estimated per 24 px block (its median); a plane is a blob clearly darker than that. Returns
 * { x, y, w, h } (a square with margin, same pixels) or null when there's no small plane against plain sky,
 * e.g. a close shot or one on the ground: then the full photo is used on its own.
 */
export function findPlaneBox(gray, w, h) {
  const B = 24, gw = Math.ceil(w / B), gh = Math.ceil(h / B);
  const med = new Float32Array(gw * gh), even = new Uint8Array(gw * gh);
  const vals = new Uint8Array(B * B);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    let n = 0;
    for (let y = gy * B; y < Math.min(h, gy * B + B); y++) for (let x = gx * B; x < Math.min(w, gx * B + B); x++) vals[n++] = gray[y * w + x];
    const v = vals.subarray(0, n).sort();
    const m = v[n >> 1];
    med[gy * gw + gx] = m;
    even[gy * gw + gx] = m > 120 && v[Math.floor(n * 0.9)] - v[Math.floor(n * 0.1)] < 14 ? 1 : 0;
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
  const diffAt = (x, y) => { const b = bg[((y / B) | 0) * gw + ((x / B) | 0)]; return b > 0 ? b - gray[y * w + x] : -1; };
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

// ---------- browser only ----------
async function toB64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
const jpeg = (c, q = 0.85) => new Promise((res) => c.toBlob(res, 'image/jpeg', q));

/** The photo as base64 JPEGs: the whole frame (max 1600 px) and, against sky, a crop around the plane. */
export async function photoImages(file) {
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
  const box = findPlaneBox(gray, sm.width, sm.height);
  if (box) {
    const c = document.createElement('canvas');
    const side = Math.max(256, Math.min(768, Math.round(box.w / s)));
    c.width = c.height = side;
    c.getContext('2d').drawImage(bmp, box.x / s, box.y / s, box.w / s, box.h / s, 0, 0, side, side);
    out.push(await toB64(await jpeg(c, 0.9)));
  }
  bmp.close?.();
  return { images: out, cropped: !!box };
}
