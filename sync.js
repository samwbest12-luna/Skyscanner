// Cloud copy of the log: sign-in and two-way sync with the Neon database behind the Vercel relay (api/sync.js).
// The phone's IndexedDB stays the working copy, so spotting and logging work offline; this uploads anything
// new or deleted, then downloads what other devices (e.g. the iPad) changed since the last sync.
import { relayUrl } from './feeds.js?v=24';
import { applyRemote, cloudData, markUploaded, missingPhotos, pending, setPhoto, shrinkPhoto } from './store.js?v=24';

const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
};
export const account = () => { try { return JSON.parse(ls.get('account') || 'null'); } catch { return null; } };
export const syncState = { busy: false, lastOk: Number(ls.get('lastSync')) || 0, error: null };
const notify = () => dispatchEvent(new Event('sync-state'));

// The login itself is an HttpOnly cookie the relay sets (same site), so it isn't stored or readable here.
async function api(path, { method = 'GET', body, raw, authed = !!account() } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (raw) headers['Content-Type'] = raw.type || 'image/jpeg';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  let r;
  try { r = await fetch(`${relayUrl()}${path}`, { method, headers, credentials: 'include', body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined), signal: ctl.signal }); }
  catch (e) { throw new Error(e.name === 'AbortError' ? 'timed out' : 'no connection'); }
  finally { clearTimeout(timer); }
  if (r.status === 401 && authed) { signedOut(); throw new Error('Signed out: please sign in again'); }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
  return r;
}

function signedOut() { ls.set('account', null); ls.set('syncCursor', null); notify(); }

export async function signIn(email, password, create = false) {
  const r = await api(create ? '/account/sign-up' : '/account/sign-in', { method: 'POST', body: { email, password }, authed: false });
  const { user } = await r.json();
  ls.set('account', JSON.stringify({ email: user?.email ?? email }));
  ls.set('syncCursor', null); // first sync after sign-in downloads everything
  notify();
  return sync();
}
/** Ask Neon Auth to email a reset link. Same answer whether or not the account exists. */
export async function forgotPassword(email) {
  await api('/account/forgot-password', { method: 'POST', body: { email }, authed: false });
  ls.set('resetEmail', email);
}
/** Set a new password from the emailed link's token; signs straight in when we know the email. */
export async function resetPassword(token, password, email) {
  const r = await api('/account/reset-password', { method: 'POST', body: { token, password, email }, authed: false });
  const out = await r.json();
  ls.set('resetEmail', null);
  if (out.signedIn) {
    ls.set('account', JSON.stringify({ email: out.user?.email ?? email }));
    ls.set('syncCursor', null);
    notify();
    sync().catch(() => {});
  }
  return out;
}
export const resetEmail = () => ls.get('resetEmail') || '';
export async function signOut() {
  try { await api('/account/sign-out', { method: 'POST', body: {} }); } catch {}
  signedOut();
}

let running = null;
/** Upload local changes, then download remote ones. Safe to call often; overlapping calls share one run. */
export function sync() {
  if (!account()) return Promise.resolve();
  return (running ??= (async () => {
    syncState.busy = true; syncState.error = null; notify();
    try {
      const todo = await pending();
      const rows = todo.filter((s) => s.dirty);
      for (let i = 0; i < rows.length; i += 100) {
        const batch = rows.slice(i, i + 100);
        await api('/catches', { method: 'POST', body: { items: batch.map((s) => ({ uid: s.uid, deleted: !!s.deleted, data: cloudData(s) })) } });
        for (const s of batch) await markUploaded(s.uid, { data: s.dirty });
      }
      for (const s of todo.filter((x) => x.photoDirty && x.photo && !x.deleted)) {
        // The cloud copy is smaller (1024 px, ~100-150 KB) so Neon's free 1 GB holds thousands of photos.
        let small = s.photo;
        try { small = (await shrinkPhoto(s.photo, 1024, 0.75)) || s.photo; } catch {}
        await api(`/catches/photo?uid=${s.uid}`, { method: 'PUT', raw: small });
        await markUploaded(s.uid, { photo: true });
      }
      let more = true;
      while (more) {
        const since = ls.get('syncCursor');
        const r = await api(`/catches${since ? `?since=${encodeURIComponent(since)}` : ''}`);
        const body = await r.json();
        await applyRemote(body.items);
        if (body.cursor) ls.set('syncCursor', body.cursor);
        more = body.more;
      }
      syncState.lastOk = Date.now(); ls.set('lastSync', String(syncState.lastOk));
      fetchPhotos(); // in the background; the log shows a placeholder until they arrive
    } catch (e) {
      syncState.error = e.message;
    } finally {
      syncState.busy = false; running = null; notify();
    }
  })());
}

let photoRun = null;
function fetchPhotos() {
  return (photoRun ??= (async () => {
    try {
      for (const uid of await missingPhotos()) {
        const r = await api(`/catches/photo?uid=${uid}`).catch(() => null);
        if (r) await setPhoto(uid, await r.blob());
      }
    } finally { photoRun = null; }
  })());
}

// Sync after every change (shortly, so a burst of edits goes up together), when the signal comes back,
// when the app comes to the front, and every 5 minutes while it's open.
let soon;
addEventListener('log-changed', () => { clearTimeout(soon); soon = setTimeout(sync, 1500); });
addEventListener('online', () => sync());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 5 * 60 * 1000);

// ---------- league ----------
export const fetchLeague = async (fresh = false) => (await api(`/league${fresh ? '?fresh=1' : ''}`)).json();
export const getProfile = async () => (await api('/account/profile')).json();
export const setCallsign = async (callsign) => (await api('/account/profile', { method: 'POST', body: { callsign } })).json();
