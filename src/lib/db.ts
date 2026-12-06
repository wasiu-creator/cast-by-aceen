// Tiny IndexedDB wrapper: project metadata in `items`, media blobs in `blobs`.
import type { LibraryItem } from './types';

const DB_NAME = 'cast-by-aceen';
const VERSION = 1;
let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return open().then((db) => new Promise<T>((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const r = fn(s);
    t.oncomplete = () => resolve(r ? (r.result as T) : (undefined as T));
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error('Transaction aborted'));
  }));
}

export const db = {
  putItem: (item: LibraryItem) => tx('items', 'readwrite', (s) => s.put(item)),
  getItem: <T extends LibraryItem>(id: string) => tx<T | undefined>('items', 'readonly', (s) => s.get(id) as IDBRequest<T | undefined>),
  listItems: async () => {
    const all = await tx<LibraryItem[]>('items', 'readonly', (s) => s.getAll() as IDBRequest<LibraryItem[]>);
    return all.sort((a, b) => b.createdAt - a.createdAt);
  },
  deleteItem: async (id: string) => {
    await tx('items', 'readwrite', (s) => s.delete(id));
    for (const suffix of ['screen', 'webcam', 'image', 'annotations']) await tx('blobs', 'readwrite', (s) => s.delete(`${id}:${suffix}`));
  },
  /** Bytes stored per item (all its media and annotations), for sorting by size. */
  sizes: () => open().then((d) => new Promise<Record<string, number>>((resolve, reject) => {
    const out: Record<string, number> = {};
    const req = d.transaction('blobs', 'readonly').objectStore('blobs').openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) { resolve(out); return; }
      const key = String(c.key);
      if (!key.startsWith('meta:')) {
        const id = key.split(':')[0];
        const v = c.value as unknown;
        const n = v instanceof Blob ? v.size : (() => { try { return JSON.stringify(v).length; } catch { return 0; } })();
        out[id] = (out[id] ?? 0) + n;
      }
      c.continue();
    };
    req.onerror = () => reject(req.error);
  })),
  putBlob: (key: string, blob: Blob) => tx('blobs', 'readwrite', (s) => s.put(blob, key)),
  getBlob: (key: string) => tx<Blob | undefined>('blobs', 'readonly', (s) => s.get(key) as IDBRequest<Blob | undefined>),
  putJSON: (key: string, value: unknown) => tx('blobs', 'readwrite', (s) => s.put(value, key)),
  getJSON: <T>(key: string) => tx<T | undefined>('blobs', 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>),
};

export async function storageEstimate() {
  try {
    if (navigator.storage?.persist) await navigator.storage.persist();
    return await navigator.storage.estimate();
  } catch { return null; }
}

// ---------------------------------------------------------------- folders
// Library folders are slash paths under the root "Cast". New captures land in the
// default folder ("Cast/Recent" unless the user picks another one).
export const ROOT_FOLDER = 'Cast';
export const RECENT_FOLDER = 'Cast/Recent';
const FOLDERS_KEY = 'meta:folders';
const DEFAULT_KEY = 'meta:defaultFolder';

export const folderOf = (it: LibraryItem) => it.folder || RECENT_FOLDER;
export const inFolder = (path: string, folder: string) => path === folder || path.startsWith(folder + '/');
export const folderName = (path: string) => path.split('/').pop() ?? path;

export const folders = {
  async list(): Promise<string[]> {
    const saved = (await db.getJSON<string[]>(FOLDERS_KEY)) ?? [];
    const set = new Set([ROOT_FOLDER, RECENT_FOLDER, ...saved]);
    // every ancestor exists
    for (const f of [...set]) { const parts = f.split('/'); for (let i = 1; i < parts.length; i++) set.add(parts.slice(0, i).join('/')); }
    // Tree order: parents before children; under Cast, Recent comes first.
    const cmp = (a: string, b: string) => {
      const A = a.split('/'), B = b.split('/');
      for (let i = 0; i < Math.min(A.length, B.length); i++) {
        if (A[i] === B[i]) continue;
        if (i === 1 && A[i] === 'Recent') return -1;
        if (i === 1 && B[i] === 'Recent') return 1;
        return A[i].localeCompare(B[i], undefined, { sensitivity: 'base' });
      }
      return A.length - B.length;
    };
    return [...set].sort(cmp);
  },
  async save(list: string[]) { await db.putJSON(FOLDERS_KEY, list); },
  async create(parent: string, name: string) {
    const clean = name.replace(/[\\/]+/g, '-').trim();
    if (!clean) throw new Error('Folder name is empty.');
    const path = `${parent}/${clean}`;
    const list = await folders.list();
    if (list.includes(path)) throw new Error('A folder with that name already exists here.');
    await folders.save([...list, path]);
    return path;
  },
  async rename(path: string, name: string) {
    if (path === ROOT_FOLDER || path === RECENT_FOLDER) throw new Error('This folder can’t be renamed.');
    const clean = name.replace(/[\\/]+/g, '-').trim();
    if (!clean) throw new Error('Folder name is empty.');
    const next = path.split('/').slice(0, -1).concat(clean).join('/');
    const list = await folders.list();
    if (list.includes(next)) throw new Error('A folder with that name already exists here.');
    const swap = (p: string) => (inFolder(p, path) ? next + p.slice(path.length) : p);
    await folders.save(list.map(swap));
    for (const it of await db.listItems()) if (it.folder && inFolder(it.folder, path)) await db.putItem({ ...it, folder: swap(it.folder) });
    if (inFolder(await folders.getDefault(), path)) await folders.setDefault(swap(await folders.getDefault()));
    return next;
  },
  /** Deletes a folder and its subfolders; their captures move to Cast/Recent. */
  async remove(path: string) {
    if (path === ROOT_FOLDER || path === RECENT_FOLDER) throw new Error('This folder can’t be deleted.');
    await folders.save((await folders.list()).filter((p) => !inFolder(p, path)));
    for (const it of await db.listItems()) if (it.folder && inFolder(it.folder, path)) await db.putItem({ ...it, folder: RECENT_FOLDER });
    if (inFolder(await folders.getDefault(), path)) await folders.setDefault(RECENT_FOLDER);
  },
  async getDefault() { return (await db.getJSON<string>(DEFAULT_KEY)) ?? RECENT_FOLDER; },
  async setDefault(path: string) { await db.putJSON(DEFAULT_KEY, path); },
  async move(id: string, folder: string) {
    const it = await db.getItem(id);
    if (it) await db.putItem({ ...it, folder });
  },
};
