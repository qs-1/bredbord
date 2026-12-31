// Each circuit's picture, kept in this browser as the phone keeps its own: a WebP of the boards from
// straight above (a JPEG in Safari), taken by the desk a few seconds after the circuit changes (or one framed by hand).
// My circuits and Edit show it, and signed in it goes up to the account (community/sync.ts). Kept in
// IndexedDB, not localStorage, which a few dozen pictures would fill. A circuit's `picture` (in
// circuits.ts) says when its picture was taken; without it, there's none here yet.

const DB = 'bredbord-pictures';
const STORE = 'pictures';

let opened: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  opened ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      // Private windows of some browsers: no pictures kept, the cards draw the circuit's part instead.
      resolve(null);
    }
  });
  return opened;
}

async function run<T>(mode: IDBTransactionMode, ask: (store: IDBObjectStore) => IDBRequest): Promise<T | null> {
  const d = await db();
  if (!d) return null;
  return new Promise((resolve) => {
    try {
      const req = ask(d.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Read already, so a card drawn again shows it at once. */
const seen = new Map<string, string | null>();

export function readPicture(id: string): Promise<string | null> {
  if (seen.has(id)) return Promise.resolve(seen.get(id)!);
  return run<string>('readonly', (s) => s.get(id)).then((jpeg) => {
    seen.set(id, jpeg);
    return jpeg;
  });
}

/** Kept: true, or false when this browser wouldn't keep it. */
export async function keepPicture(id: string, jpeg: string): Promise<boolean> {
  seen.set(id, jpeg);
  const done = await run<IDBValidKey>('readwrite', (s) => s.put(jpeg, id));
  return done !== null;
}

export function dropPicture(id: string): void {
  seen.delete(id);
  void run('readwrite', (s) => s.delete(id));
}
