// Live camera for the Catch screen: open the back camera, zoom it where the phone allows, grab a full-resolution
// frame, and place aircraft on the picture from their compass bearing and elevation (the AR markers).
let stream = null, track = null;

/** Open the back camera at the best resolution it gives. Returns { zoom: {min, max} | null }. */
let opening = null;
export function openCamera(video) {
  return (opening ??= open(video).finally(() => { opening = null; }));
}
async function open(video) {
  if (stream?.active) { if (video.srcObject !== stream) video.srcObject = stream; await video.play().catch(() => {}); return info(); }
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser has no camera access');
  const tries = [
    { video: { facingMode: { ideal: 'environment' }, width: { ideal: 4032 }, height: { ideal: 3024 } }, audio: false },
    { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
    { video: { facingMode: 'environment' }, audio: false },
  ];
  let err;
  for (const c of tries) {
    try { stream = await navigator.mediaDevices.getUserMedia(c); break; } catch (e) { err = e; if (e.name === 'NotAllowedError') break; }
  }
  if (!stream) throw new Error(err?.name === 'NotAllowedError' ? 'Camera access refused. Settings, Safari, Camera: Allow.' : (err?.message || 'No camera'));
  track = stream.getVideoTracks()[0];
  video.srcObject = stream;
  video.setAttribute('playsinline', ''); video.muted = true;
  await video.play().catch(() => {});
  return info();
}
function info() {
  const caps = track?.getCapabilities?.() ?? {};
  return { zoom: caps.zoom ? { min: caps.zoom.min, max: caps.zoom.max } : null };
}
export function stopCamera(video) {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null; track = null;
  if (video) video.srcObject = null;
}
export const cameraOn = () => !!stream?.active;
/** Park or wake the camera without giving it back: iOS asks for permission again every time a page re-opens
 * the camera, so switching tabs only pauses it (the green dot stays on). */
export function holdCamera(video, on) {
  if (!stream?.active) return false;
  stream.getVideoTracks().forEach((t) => { t.enabled = on; });
  if (on) { if (video.srcObject !== stream) video.srcObject = stream; video.play().catch(() => {}); } else video.pause();
  return true;
}

/** Hardware zoom where the browser supports it (Safari 17+ on most iPhones). Returns the zoom now in use. */
export async function setZoom(z) {
  if (!track) return 1;
  try { await track.applyConstraints({ advanced: [{ zoom: z }] }); } catch { return currentZoom(); }
  return currentZoom();
}
export const currentZoom = () => track?.getSettings?.().zoom ?? 1;

/** The current video frame as a JPEG at full resolution. */
export async function grabFrame(video) {
  const w = video.videoWidth, h = video.videoHeight;
  if (!w || !h) throw new Error('Camera not ready yet');
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(video, 0, 0, w, h);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Couldn\'t grab the picture'))), 'image/jpeg', 0.92));
}

// iPhone main ("1×") camera: ~65° across the long side of the sensor. The AR overlay is a guide, not a
// measurement, so a rough figure does; at zoom z the view is z times narrower.
const LONG_FOV = 65;
/**
 * Where a point in the sky (az/el, degrees) shows on the stage, for a camera facing camAz/camEl.
 * video = the <video> (object-fit: cover), W/H = stage size in CSS px. Returns { x, y, on } or null if behind.
 */
export function project(az, el, camAz, camEl, video, W, H, zoom = 1) {
  const vw = video.videoWidth || 3, vh = video.videoHeight || 4;
  const f = (Math.max(vw, vh) / 2 / Math.tan((LONG_FOV * Math.PI) / 360)) * zoom; // focal length in video px
  const s = Math.max(W / vw, H / vh); // cover scale
  const r = Math.PI / 180;
  // Camera frame: forward along camAz/camEl, right = horizontal to the right, up = completes it.
  const v = [Math.cos(el * r) * Math.sin(az * r), Math.cos(el * r) * Math.cos(az * r), Math.sin(el * r)]; // E, N, U
  const fw = [Math.cos(camEl * r) * Math.sin(camAz * r), Math.cos(camEl * r) * Math.cos(camAz * r), Math.sin(camEl * r)];
  const rt = [Math.cos(camAz * r), -Math.sin(camAz * r), 0];
  const up = [rt[1] * fw[2] - rt[2] * fw[1], rt[2] * fw[0] - rt[0] * fw[2], rt[0] * fw[1] - rt[1] * fw[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const z = dot(v, fw);
  if (z <= 0.05) return null;
  const x = W / 2 + (s * f * dot(v, rt)) / z, y = H / 2 - (s * f * dot(v, up)) / z;
  return { x, y, on: x >= 0 && x <= W && y >= 0 && y <= H };
}
