// Sighting log in IndexedDB, on this phone only. Photos are stored as downscaled JPEG blobs.
const DB = 'skyscanner', STORE = 'sightings';
let dbp;
function open() {
  return (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      const s = r.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
      s.createIndex('reg', 'reg');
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
export const addSighting = (s) => tx('readwrite', (st) => st.add(s));
export const deleteSighting = (id) => tx('readwrite', (st) => st.delete(id));
export const allSightings = async () => ((await tx('readonly', (st) => st.getAll())) ?? []).sort((a, b) => b.seenAt.localeCompare(a.seenAt));
export const timesSeen = (reg) => tx('readonly', (st) => st.index('reg').count(reg));

/** Ask the browser not to evict our data. Safari honours this mainly for home-screen apps. */
export async function persist() {
  try { return await navigator.storage?.persist?.(); } catch { return false; }
}

export async function shrinkPhoto(file, max = 1600) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.82));
}
