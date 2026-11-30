/**
 * Photos waiting to be uploaded, kept somewhere that survives the app closing.
 *
 * Jesse, 24 November: "I tried uploading photos, but the system won't let me."
 * Tara, 30 November: "the crew can't add any photos now." In the six weeks the
 * feature has existed the whole system has held two photos, and fourteen daily
 * logs were filed since 24 November with none.
 *
 * Signing in as a crew member on the live app on 30 November showed the upload
 * itself is fine - storage answered 200 and the row inserted 201. Nothing is
 * rejecting the photos. They are being lost before they are ever sent, and
 * there were two ways for that to happen:
 *
 *  - A log filed with no signal went into the offline queue, which is JSON in
 *    localStorage. A File cannot be serialised into it, so the photos were
 *    dropped on the floor. Most of this crew's work is in a parkade.
 *  - The uploads only lived in memory. Closing the app, or walking out of
 *    signal mid-upload, killed whatever was still queued - which is exactly
 *    what Jesse described on 20 November with his ten photos.
 *
 * Telling people about it, which is what the 24 November change did, is not
 * the same as fixing it. IndexedDB holds a File directly, so the bytes go to
 * disk the moment they are picked, and survive the tab being suspended, the
 * app being closed and the phone losing signal. They are uploaded whenever
 * there is a connection and removed only once the server has them.
 *
 * The store is behind an interface because jsdom has no IndexedDB and this
 * project has no shim for it; `memoryPendingMediaStore` lets the draining
 * logic - the part that can lose a photo - be tested properly.
 */

export interface PendingMedia {
  /** Our own id, not the storage key - the upload has not happened yet. */
  id: string;
  /**
   * The log these belong to. Minted client-side with crypto.randomUUID() and
   * replayed against the same primary key, so it is already correct for a log
   * still sitting in the offline queue.
   */
  dailyLogId: string;
  file: File;
  queuedAt: string;
}

export interface PendingMediaStore {
  put(item: PendingMedia): Promise<void>;
  all(): Promise<PendingMedia[]>;
  remove(id: string): Promise<void>;
}

const DB_NAME = "warehouse-wizard-media";
const DB_VERSION = 1;
const STORE = "pending";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const request = work(tx.objectStore(STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        tx.oncomplete = () => db.close();
      }),
  );
}

/** Whether this browser can hold photos on disk at all. */
export function pendingMediaSupported() {
  return typeof indexedDB !== "undefined";
}

export const indexedDbPendingMediaStore: PendingMediaStore = {
  put: (item) => run("readwrite", (store) => store.put(item) as IDBRequest<unknown>).then(() => undefined),
  all: () => run<PendingMedia[]>("readonly", (store) => store.getAll() as IDBRequest<PendingMedia[]>),
  remove: (id) => run("readwrite", (store) => store.delete(id) as IDBRequest<unknown>).then(() => undefined),
};

/** An in-memory stand-in, for tests and for a browser with no IndexedDB. */
export function memoryPendingMediaStore(seed: PendingMedia[] = []): PendingMediaStore {
  let rows = [...seed];
  return {
    put: async (item) => { rows = [...rows.filter((row) => row.id !== item.id), item]; },
    all: async () => [...rows],
    remove: async (id) => { rows = rows.filter((row) => row.id !== id); },
  };
}

/** Put freshly picked files on disk before anything else can lose them. */
export async function savePendingMedia(store: PendingMediaStore, dailyLogId: string, files: File[]) {
  const queuedAt = new Date().toISOString();
  const saved: PendingMedia[] = [];
  for (const file of files) {
    const item: PendingMedia = { id: crypto.randomUUID(), dailyLogId, file, queuedAt };
    await store.put(item);
    saved.push(item);
  }
  return saved;
}

export interface DrainResult {
  uploaded: number;
  /** Still waiting - the connection was not there, or the log has not synced. */
  pending: number;
}

/**
 * Upload everything waiting, oldest first, and keep whatever would not go.
 *
 * A photo is removed from the store only once the server has it. A log still
 * sitting in the offline queue has no row for the media to point at, so its
 * upload fails on the foreign key and the photo is deliberately kept for the
 * next attempt rather than thrown away - which is the whole point of this.
 */
export async function drainPendingMedia(
  store: PendingMediaStore,
  upload: (dailyLogId: string, file: File) => Promise<unknown>,
  options: { onProgress?: (done: number, total: number) => void } = {},
): Promise<DrainResult> {
  const waiting = (await store.all()).sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
  let uploaded = 0;
  let done = 0;
  options.onProgress?.(0, waiting.length);
  for (const item of waiting) {
    try {
      await upload(item.dailyLogId, item.file);
      await store.remove(item.id);
      uploaded += 1;
    } catch {
      // Kept on purpose. Retried on the next connection, app open, or sync.
    }
    done += 1;
    options.onProgress?.(done, waiting.length);
  }
  return { uploaded, pending: waiting.length - uploaded };
}

/** What to tell someone who still has photos on the phone. */
export function pendingMediaNotice(pending: number) {
  if (pending <= 0) return "";
  return pending === 1
    ? "1 photo is still waiting for a connection. It will go up on its own - you do not need to add it again."
    : `${pending} photos are still waiting for a connection. They will go up on their own - you do not need to add them again.`;
}
