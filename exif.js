// Reads when and where a photo was taken from its EXIF block. Pure (no DOM), unit tested in Node.
// Works for JPEG and HEIC: both carry the same TIFF-format EXIF after an "Exif\0\0" marker.
//
// iPhone photos have: DateTimeOriginal (local), OffsetTimeOriginal (e.g. "+00:00"), GPS position, GPS UTC
// time, and GPSImgDirection, the compass heading the camera faced. Safari drops the GPS block unless you
// tap Options > Location in the photo picker.

function findTiff(u8) {
  const lim = Math.min(u8.length - 14, 4 * 1024 * 1024);
  for (let i = 0; i < lim; i++) {
    if (u8[i] === 0x45 && u8[i + 1] === 0x78 && u8[i + 2] === 0x69 && u8[i + 3] === 0x66 && u8[i + 4] === 0 && u8[i + 5] === 0) {
      const j = i + 6;
      if ((u8[j] === 0x49 && u8[j + 1] === 0x49 && u8[j + 2] === 42 && u8[j + 3] === 0) ||
          (u8[j] === 0x4d && u8[j + 1] === 0x4d && u8[j + 2] === 0 && u8[j + 3] === 42)) return j;
    }
  }
  return -1;
}

function readIfd(v, base, off, le) {
  const tags = {};
  if (off <= 0 || base + off + 2 > v.byteLength) return tags;
  const n = v.getUint16(base + off, le);
  const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
  for (let k = 0; k < n; k++) {
    const e = base + off + 2 + k * 12;
    if (e + 12 > v.byteLength) break;
    const tag = v.getUint16(e, le), type = v.getUint16(e + 2, le), count = v.getUint32(e + 4, le);
    const size = (SIZE[type] ?? 1) * count;
    const at = size <= 4 ? e + 8 : base + v.getUint32(e + 8, le);
    if (at + size > v.byteLength) continue;
    let val;
    if (type === 2) { val = ''; for (let i = 0; i < count; i++) { const c = v.getUint8(at + i); if (!c) break; val += String.fromCharCode(c); } }
    else if (type === 3) val = Array.from({ length: count }, (_, i) => v.getUint16(at + i * 2, le));
    else if (type === 4) val = Array.from({ length: count }, (_, i) => v.getUint32(at + i * 4, le));
    else if (type === 9) val = Array.from({ length: count }, (_, i) => v.getInt32(at + i * 4, le));
    else if (type === 5 || type === 10) {
      val = Array.from({ length: count }, (_, i) => {
        const g = type === 5 ? 'getUint32' : 'getInt32';
        const den = v[g](at + i * 8 + 4, le);
        return den ? v[g](at + i * 8, le) / den : null;
      });
    } else val = Array.from({ length: count }, (_, i) => v.getUint8(at + i));
    tags[tag] = val;
  }
  return tags;
}

const dms = (a) => Array.isArray(a) && a.length >= 3 && a.every((x) => x != null) ? a[0] + a[1] / 60 + a[2] / 3600 : null;

/** "+01:00" -> 60 */
export function parseOffset(s) {
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(String(s ?? '').trim());
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : null;
}

/**
 * Returns { time, timeFrom, tzMin, lat, lon, altM, dir, dirRef } (any may be null) or null if no EXIF.
 * time is UTC ms. timeFrom: 'gps' | 'offset' | 'local' (local = no zone in the photo; read as this phone's zone).
 */
export function readExif(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const base = findTiff(u8);
  if (base < 0) return null;
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const le = u8[base] === 0x49;
  const ifd0 = readIfd(v, base, v.getUint32(base + 4, le), le);
  const exif = ifd0[0x8769] ? readIfd(v, base, ifd0[0x8769][0], le) : {};
  const gps = ifd0[0x8825] ? readIfd(v, base, ifd0[0x8825][0], le) : {};
  const out = { time: null, timeFrom: null, tzMin: null, lat: null, lon: null, altM: null, dir: null, dirRef: null };

  let lat = dms(gps[2]), lon = dms(gps[4]);
  if (lat != null && lon != null && !(lat === 0 && lon === 0)) {
    if (gps[1] === 'S') lat = -lat;
    if (gps[3] === 'W') lon = -lon;
    out.lat = lat; out.lon = lon;
  }
  if (gps[6]?.[0] != null) out.altM = gps[5]?.[0] === 1 ? -gps[6][0] : gps[6][0];
  if (gps[0x11]?.[0] != null) { out.dir = ((gps[0x11][0] % 360) + 360) % 360; out.dirRef = gps[0x10] || 'T'; }

  out.tzMin = parseOffset(exif[0x9011] ?? exif[0x9010]);
  const dto = exif[0x9003] ?? exif[0x9004] ?? ifd0[0x132];
  const sub = Number(`0.${String(exif[0x9291] ?? '0').replace(/\D/g, '') || 0}`) * 1000;
  const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(dto ?? '');
  const localAsUtc = m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) + sub : null;
  if (localAsUtc != null && out.tzMin != null) { out.time = localAsUtc - out.tzMin * 60000; out.timeFrom = 'offset'; }
  else {
    const d = /^(\d{4}):(\d{2}):(\d{2})/.exec(gps[0x1d] ?? '');
    const hms = gps[7];
    if (d && hms?.length === 3 && hms.every((x) => x != null)) {
      out.time = Date.UTC(+d[1], +d[2] - 1, +d[3]) + Math.round((hms[0] * 3600 + hms[1] * 60 + hms[2]) * 1000);
      out.timeFrom = 'gps';
      if (localAsUtc != null) out.tzMin = Math.round((localAsUtc - out.time) / 900000) * 15; // zone from the difference
    } else if (m) {
      out.time = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() + sub;
      out.timeFrom = 'local';
    }
  }
  return out;
}
