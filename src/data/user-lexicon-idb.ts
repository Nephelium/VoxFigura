import { toRaw } from 'vue';
import type { UserLexiconEntry } from './user-lexicon';

const DB_NAME = 'voxfigura-user-lexicon-v1';
const DB_VERSION = 1;
const STORE_NAME = 'books';

interface StoredBookRecord {
  id: string;
  entries: Record<string, UserLexiconEntry>;
  updatedAt: number;
}

export interface IdbOpResult {
  ok: boolean;
  error?: string;
}

const pendingWrites = new Map<string, Promise<IdbOpResult>>();

function formatIdbError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  return fallback;
}

export function isIdbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function toPlainValue<T>(value: T): T {
  const raw = toRaw(value);
  if (raw === null || typeof raw !== 'object') return raw;
  if (Array.isArray(raw)) {
    return raw.map((item) => toPlainValue(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v !== undefined) {
      out[k] = toPlainValue(v);
    }
  }
  return out as T;
}

/**
 * Strip Vue reactivity proxies before passing entries into IndexedDB structured clone
 * without double JSON serialization overhead.
 */
function toPlainEntryRecord(entries: Record<string, UserLexiconEntry>): Record<string, UserLexiconEntry> {
  const rawMap = toRaw(entries);
  const out: Record<string, UserLexiconEntry> = {};
  for (const [k, rawEntry] of Object.entries(rawMap)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype' || !rawEntry) continue;
    out[k] = toPlainValue(rawEntry);
  }
  return out;
}

function openLexiconDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB open blocked'));
  });
}

export async function idbLoadBookEntries(bookId: string): Promise<Record<string, UserLexiconEntry> | null> {
  if (!isIdbAvailable() || !bookId) return null;
  // Read after any queued put/delete for this book so callers never observe a stale record.
  await pendingWrites.get(bookId)?.catch(() => undefined);
  const db = await openLexiconDb();
  try {
    return await new Promise<Record<string, UserLexiconEntry> | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(bookId);
      let settled = false;
      const fail = (err: unknown, fallback: string) => {
        if (settled) return;
        settled = true;
        reject(err instanceof Error ? err : new Error(formatIdbError(err, fallback)));
      };
      req.onsuccess = () => {
        if (settled) return;
        settled = true;
        const row = req.result as StoredBookRecord | undefined;
        if (row && row.entries && typeof row.entries === 'object') {
          resolve(row.entries);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => fail(req.error, 'IndexedDB read failed');
      tx.onerror = () => fail(tx.error, 'IndexedDB read transaction failed');
      tx.onabort = () => fail(tx.error, 'IndexedDB read aborted');
    });
  } finally {
    db.close();
  }
}

export async function idbLoadAllBookEntries(): Promise<Map<string, Record<string, UserLexiconEntry>>> {
  const result = new Map<string, Record<string, UserLexiconEntry>>();
  if (!isIdbAvailable()) return result;
  const db = await openLexiconDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      let settled = false;
      const fail = (err: unknown, fallback: string) => {
        if (settled) return;
        settled = true;
        reject(err instanceof Error ? err : new Error(formatIdbError(err, fallback)));
      };
      req.onsuccess = () => {
        if (settled) return;
        settled = true;
        const rows = Array.isArray(req.result) ? (req.result as StoredBookRecord[]) : [];
        for (const row of rows) {
          if (row && typeof row.id === 'string' && row.entries && typeof row.entries === 'object') {
            result.set(row.id, row.entries);
          }
        }
        resolve();
      };
      req.onerror = () => fail(req.error, 'IndexedDB read failed');
      tx.onerror = () => fail(tx.error, 'IndexedDB read transaction failed');
      tx.onabort = () => fail(tx.error, 'IndexedDB read aborted');
    });
  } finally {
    db.close();
  }
  return result;
}

/**
 * Serialize writes per `bookId` to avoid concurrent put/delete races when
 * large BYOD Old Chinese or MCPDict dictionaries overflow localStorage.
 */
export function idbPutBookEntries(bookId: string, entries: Record<string, UserLexiconEntry>): Promise<IdbOpResult> {
  if (!isIdbAvailable() || !bookId) return Promise.resolve({ ok: true });
  const prev = pendingWrites.get(bookId) ?? Promise.resolve({ ok: true });
  const cloned = toPlainEntryRecord(entries);
  const next = prev
    .catch(() => ({ ok: true } satisfies IdbOpResult))
    .then(async (): Promise<IdbOpResult> => {
      try {
        const db = await openLexiconDb();
        try {
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            store.put({ id: bookId, entries: cloned, updatedAt: Date.now() } satisfies StoredBookRecord);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
            tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
          });
          return { ok: true };
        } finally {
          db.close();
        }
      } catch (err) {
        return { ok: false, error: formatIdbError(err, 'IndexedDB write failed') };
      }
    })
    .finally(() => {
      if (pendingWrites.get(bookId) === next) {
        pendingWrites.delete(bookId);
      }
    });
  pendingWrites.set(bookId, next);
  return next;
}

export function idbDeleteBookEntries(bookId: string): Promise<IdbOpResult> {
  if (!isIdbAvailable() || !bookId) return Promise.resolve({ ok: true });
  const prev = pendingWrites.get(bookId) ?? Promise.resolve({ ok: true });
  const next = prev
    .catch(() => ({ ok: true } satisfies IdbOpResult))
    .then(async (): Promise<IdbOpResult> => {
      try {
        const db = await openLexiconDb();
        try {
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).delete(bookId);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed'));
            tx.onabort = () => reject(tx.error ?? new Error('IndexedDB delete aborted'));
          });
          return { ok: true };
        } finally {
          db.close();
        }
      } catch (err) {
        return { ok: false, error: formatIdbError(err, 'IndexedDB delete failed') };
      }
    })
    .finally(() => {
      if (pendingWrites.get(bookId) === next) {
        pendingWrites.delete(bookId);
      }
    });
  pendingWrites.set(bookId, next);
  return next;
}
