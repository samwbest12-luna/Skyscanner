// Hangardex silhouettes: simple side-on outlines drawn here (no third-party art), one per body shape.
// silhouette(shape) returns an <svg> string filled with currentColor, nose to the right.

const r = (n) => Math.round(n * 10) / 10;

// A body: tail at x=l, nose at x=n, centre line cy, height h. tail sweeps up over the rear `up` share.
function body({ l, n, cy, h, nose = 0.12, up = 0.22, hump = 0, deck = 0 }) {
  const top = cy - h / 2, bot = cy + h / 2, len = n - l, nl = len * nose, tl = len * up;
  let d = `M${r(l)} ${r(top - h * 0.05)} `;
  if (hump) d += `L${r(n - len * 0.42)} ${r(top)} C${r(n - len * 0.34)} ${r(top - h * hump)} ${r(n - nl * 1.1)} ${r(top - h * hump)} ${r(n - nl * 0.6)} ${r(top + h * 0.05)} `;
  else if (deck) d += `L${r(n - nl * 1.3)} ${r(top - h * deck)} C${r(n - nl * 0.6)} ${r(top - h * deck)} ${r(n - nl * 0.2)} ${r(top)} ${r(n - nl * 0.15)} ${r(top + h * 0.15)} `;
  else d += `L${r(n - nl)} ${r(top)} `;
  d += `C${r(n - nl * 0.35)} ${r(top)} ${r(n)} ${r(cy - h * 0.05)} ${r(n)} ${r(cy + h * 0.15)} `;
  d += `C${r(n)} ${r(bot)} ${r(n - nl * 0.4)} ${r(bot)} ${r(n - nl)} ${r(bot)} `;
  d += `L${r(l + tl)} ${r(bot)} L${r(l)} ${r(top + h * 0.3)} Z`;
  return `<path d="${d}"/>`;
}
const fin = (x, top, h, w, t = false) =>
  `<path d="M${r(x + w * 0.15)} ${r(top + 1)} L${r(x + w)} ${r(top + 1)} L${r(x + w * 0.35)} ${r(top - h)} L${r(x - w * 0.05)} ${r(top - h)} Z"/>` +
  (t ? `<path d="M${r(x - w * 0.25)} ${r(top - h)} L${r(x + w * 0.45)} ${r(top - h - 1.6)} L${r(x + w * 0.6)} ${r(top - h)} Z"/>` : '');
const stab = (x, y, w) => `<path d="M${r(x)} ${r(y)} L${r(x + w)} ${r(y - 0.6)} L${r(x + w * 1.1)} ${r(y + 1)} L${r(x + w * 0.2)} ${r(y + 1.4)} Z"/>`;
const wing = (x, y, w, th = 1.6) => `<path d="M${r(x)} ${r(y)} L${r(x + w)} ${r(y - th * 0.6)} L${r(x + w * 1.05)} ${r(y + th * 0.4)} L${r(x + w * 0.1)} ${r(y + th)} Z"/>`;
const eng = (x, y, w, h) => `<rect x="${r(x)}" y="${r(y)}" width="${r(w)}" height="${r(h)}" rx="${r(h / 2)}"/>`;
const prop = (x, y, h) => `<rect x="${r(x)}" y="${r(y - h / 2)}" width="1" height="${r(h)}" rx=".5" opacity=".6"/>`;
const gear = (x, y, len) => `<rect x="${r(x)}" y="${r(y)}" width="1" height="${r(len)}"/><circle cx="${r(x + 0.5)}" cy="${r(y + len + 1.1)}" r="1.3"/>`;

const SHAPES = {
  narrow: () => body({ l: 10, n: 110, cy: 26, h: 10 }) + fin(10, 21, 13, 16) + stab(6, 23, 12) + wing(48, 30, 26) + eng(66, 30.5, 10, 4.6),
  wide: () => body({ l: 4, n: 116, cy: 26, h: 14 }) + fin(4, 19, 16, 19) + stab(0, 22, 14) + wing(46, 32, 34, 2) + eng(70, 33, 14, 6.5),
  quad: () => body({ l: 3, n: 117, cy: 26, h: 13 }) + fin(3, 19.5, 15, 18) + stab(0, 22.5, 13) + wing(44, 31.5, 36, 2) + eng(62, 32.5, 10, 5) + eng(78, 33.5, 11, 5.5),
  jumbo: () => body({ l: 3, n: 117, cy: 27, h: 14, hump: 0.55 }) + fin(3, 20, 17, 19) + stab(0, 23, 14) + wing(44, 33, 36, 2) + eng(60, 34, 11, 5.5) + eng(77, 35, 12, 6),
  a380: () => body({ l: 4, n: 116, cy: 26, h: 20, deck: 0 }) + fin(4, 16, 16, 20) + stab(0, 20, 15) + wing(42, 35, 38, 2.4) + eng(60, 36.5, 11, 6) + eng(78, 37.5, 12, 6.5),
  trijet: () => body({ l: 5, n: 115, cy: 26, h: 13 }) + eng(4, 14.5, 18, 5.5) + fin(6, 15, 13, 16) + stab(0, 22, 13) + wing(48, 31.5, 32, 2) + eng(72, 32.5, 12, 5.5),
  tjet: () => body({ l: 12, n: 108, cy: 28, h: 9 }) + fin(12, 23.5, 15, 15, true) + wing(52, 31.5, 22) + eng(20, 20.5, 14, 5),
  biz: () => body({ l: 26, n: 96, cy: 28, h: 8, nose: 0.2 }) + fin(26, 24, 13, 13, true) + wing(56, 31, 18) + eng(32, 21.5, 12, 4.5),
  rj4: () => body({ l: 10, n: 110, cy: 28, h: 11 }) + fin(10, 22.5, 15, 16, true) + wing(46, 22.5, 30, 2) + eng(52, 24.5, 10, 4.5) + eng(66, 25, 10, 4.5),
  tprop: () => body({ l: 14, n: 106, cy: 28, h: 9 }) + fin(14, 23.5, 15, 16, true) + wing(46, 22.5, 28, 1.8) + eng(64, 23.5, 12, 4) + prop(76, 25.5, 14) + gear(58, 32.5, 4),
  lprop: () => body({ l: 16, n: 104, cy: 26, h: 9 }) + fin(16, 21.5, 13, 14) + stab(12, 23.5, 11) + wing(50, 29.5, 22) + eng(62, 27, 14, 4.2) + prop(76, 29, 13),
  airlifter: () => body({ l: 6, n: 112, cy: 28, h: 15, up: 0.3, nose: 0.1 }) + fin(6, 21, 17, 18, true) + wing(42, 21.5, 36, 2.4) + eng(52, 24, 11, 5) + eng(70, 24.5, 11, 5),
  beluga: () => body({ l: 6, n: 112, cy: 28, h: 13, deck: 1.1 }) + fin(6, 21.5, 14, 17) + stab(2, 24, 13) + wing(46, 33, 30, 2) + eng(68, 34, 12, 5.5),
  ga: () => body({ l: 30, n: 92, cy: 30, h: 9, nose: 0.16, up: 0.4 }) + fin(30, 26, 11, 12) + stab(27, 27.5, 9) + `<rect x="50" y="21.5" width="26" height="2" rx="1"/><path d="M58 23.5 L64 23.5 L71 29 L69.5 29.5 Z"/>` + prop(92.5, 31, 13) + gear(72, 34, 4) + gear(52, 34, 4),
  lowga: () => body({ l: 28, n: 94, cy: 28, h: 8.5, nose: 0.16, up: 0.4 }) + fin(28, 24, 11, 12) + stab(25, 26, 9) + wing(58, 31.5, 20) + prop(94.5, 29, 13) + gear(74, 32, 4) + gear(60, 32, 4),
  heli: () => `<path d="M48 22 C48 16 60 14 72 16 C84 18 90 24 88 30 C86 35 78 36 64 36 C54 36 48 31 48 22 Z"/><path d="M50 24 L14 26 L14 28 L52 30 Z"/><path d="M12 18 L18 18 L20 28 L14 28 Z"/><rect x="30" y="12" width="70" height="1.6" rx=".8"/><rect x="64" y="12.5" width="2" height="5"/><rect x="52" y="39" width="36" height="1.6" rx=".8"/><rect x="58" y="35" width="1.4" height="4.5"/><rect x="80" y="35" width="1.4" height="4.5"/>`,
  fighter: () => `<path d="M18 26 L30 24 L82 23 C94 23 104 25 112 28 C104 30 94 31 82 31 L30 31 L18 30 Z"/><path d="M58 30 L94 30 L60 37 L48 37 Z"/><path d="M20 24 L34 24 L28 9 L22 9 Z"/><path d="M14 27 L30 27 L34 30 L16 30 Z"/><path d="M84 23 C88 18 96 19 100 24 Z" opacity=".7"/>`,
  warbird: () => body({ l: 22, n: 96, cy: 26, h: 9, nose: 0.14, up: 0.45 }) + `<path d="M22 23 C22 13 30 11 34 13 L38 22 Z"/>` + stab(18, 24.5, 10) + wing(58, 29.5, 22, 2) + `<path d="M84 23 C86 18 92 18 93 22 Z" opacity=".7"/>` + prop(97, 26, 18) + gear(80, 30, 7) + gear(26, 29, 2),
  dc3: () => body({ l: 14, n: 104, cy: 25, h: 11, nose: 0.12, up: 0.38 }) + `<path d="M14 21 C14 10 22 7 28 9 L34 20 Z"/>` + stab(10, 23, 12) + wing(50, 30, 28, 2) + eng(66, 26, 14, 5.5) + prop(80, 28.5, 16) + gear(70, 31, 7) + gear(18, 29, 2),
};

export function silhouette(shape, cls = 'sil') {
  const draw = SHAPES[shape] ?? SHAPES.narrow;
  return `<svg class="${cls}" viewBox="0 0 120 48" aria-hidden="true"><g fill="currentColor">${draw()}</g></svg>`;
}
export const SHAPE_NAMES = Object.keys(SHAPES);
