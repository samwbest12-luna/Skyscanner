// Sighting log in IndexedDB. This is the phone's own copy, so logging works with no signal; sync.js copies it
// to and from the cloud log when you're signed in. Photos are stored as downscaled JPEG blobs.
//
// Each sighting has a `uid` (same on every device), `dirty` (changed here, not yet uploaded),
// `photoDirty` (photo not yet uploaded) and `deleted` (kept as a marker until the delete is uploaded).
const DB = 'skyscanner', STORE = 'sightings';
const newUid = () => crypto.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
  const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16);
});
let dbp;
function open() {
  return (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = (e) => {
      const s = e.oldVersion < 1
        ? r.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true })
        : r.transaction.objectStore(STORE);
      if (e.oldVersion < 1) s.createIndex('reg', 'reg');
      if (e.oldVersion < 2) {
        s.createIndex('uid', 'uid', { unique: true });
        // Give the sightings logged before sync existed an id and queue them for upload.
        s.openCursor().onsuccess = (ev) => {
          const c = ev.target.result;
          if (!c) return;
          c.update({ ...c.value, uid: c.value.uid ?? newUid(), dirty: 1, photoDirty: c.value.photo ? 1 : 0 });
          c.continue();
        };
      }
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
async function tx(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode), s = t.objectStore(STORE);
    const out = fn(s);
    t.oncomplete = () => res(out?.result);
    t.onerror = () => rej(t.error);
  });
}
const getAll = async () => (await tx('readonly', (st) => st.getAll())) ?? [];
// log-changed: edited on this device (sync.js uploads it). log-refreshed: updated from the cloud (just redraw).
const changed = () => dispatchEvent(new Event('log-changed'));
const refreshed = () => dispatchEvent(new Event('log-refreshed'));

export async function addSighting(s) {
  const id = await tx('readwrite', (st) => st.add({ ...s, uid: newUid(), dirty: Date.now(), photoDirty: s.photo ? 1 : 0 }));
  changed();
  return id;
}
/** Marks it deleted; sync.js uploads the delete and then removes it for good. */
export async function deleteSighting(id) {
  await tx('readwrite', (st) => {
    const g = st.get(id);
    g.onsuccess = () => { if (g.result) st.put({ ...g.result, deleted: 1, dirty: Date.now(), photo: null, photoDirty: 0 }); };
    return g;
  });
  changed();
}
export const allSightings = async () => (await getAll()).filter((s) => !s.deleted).sort((a, b) => b.seenAt.localeCompare(a.seenAt));
export const timesSeen = async (reg) => (await getAll()).filter((s) => s.reg === reg && !s.deleted).length;

// ---------- for sync.js ----------
export const pending = async () => (await getAll()).filter((s) => s.dirty || s.photoDirty);
export const unsyncedCount = async () => (await getAll()).filter((s) => s.dirty).length;
/** After upload (`data` = the dirty stamp that was uploaded): clear the flag only if the record hasn't changed again meanwhile. Uploaded deletes go for good. */
export async function markUploaded(uid, { data, photo } = {}) {
  await tx('readwrite', (st) => {
    const g = st.index('uid').get(uid);
    g.onsuccess = () => {
      const s = g.result;
      if (!s) return;
      if (data && s.dirty === data) {
        if (s.deleted) { st.delete(s.id); return; }
        s.dirty = 0;
      }
      if (photo) s.photoDirty = 0;
      st.put(s);
    };
    return g;
  });
}
/** Apply rows that came down from the cloud log. Local changes not yet uploaded win. */
export async function applyRemote(items) {
  let n = 0;
  await tx('readwrite', (st) => {
    for (const it of items) {
      const g = st.index('uid').get(it.uid);
      g.onsuccess = () => {
        const s = g.result;
        if (s?.dirty) return;
        n++;
        if (it.deleted) { if (s) st.delete(s.id); return; }
        const { id: _i, photo: _p, dirty: _d, photoDirty: _pd, deleted: _x, ...data } = it.data ?? {};
        const rec = { ...data, uid: it.uid, hasPhoto: !!it.hasPhoto, photo: s?.photo ?? null, dirty: 0, photoDirty: s?.photoDirty ?? 0 };
        if (s) rec.id = s.id;
        st.put(rec);
      };
    }
  });
  if (n) refreshed();
  return n;
}
export const missingPhotos = async () => (await getAll()).filter((s) => s.hasPhoto && !s.photo && !s.deleted).map((s) => s.uid);
export async function setPhoto(uid, blob) {
  await tx('readwrite', (st) => {
    const g = st.index('uid').get(uid);
    g.onsuccess = () => { if (g.result) st.put({ ...g.result, photo: blob }); };
    return g;
  });
  refreshed();
}
/** The fields that go to the cloud (no local bookkeeping, no photo blob). */
export function cloudData(s) {
  const { id: _i, photo: _p, dirty: _d, photoDirty: _pd, deleted: _x, hasPhoto: _h, uid: _u, ...data } = s;
  return data;
}

/** Ask the browser not to evict our data. Safari honours this mainly for home-screen apps. */
export async function persist() {
  try { return await navigator.storage?.persist?.(); } catch { return false; }
}

export async function shrinkPhoto(file, max = 1600, quality = 0.82) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', quality));
}
