/**
 * Origin-independent backup of user-built pronunciation lexicons.
 *
 * localStorage / IndexedDB are partitioned by scheme + host + port, so every portable-port change,
 * dev-server port hop or localhost / 127.0.0.1 switch starts with an empty dictionary library.
 * This module mirrors the library (book metadata, every book's entries, dictionary preferences and
 * saved dialect packs) to the local Node proxy (`/api/user-data/lexicon`), which stores it in a
 * stable per-user directory, and restores it into a fresh origin on startup.
 *
 * Merge policy (conservative):
 * - per book, the strictly newer `updatedAt` wins; an empty copy never replaces a non-empty one;
 * - books that exist only locally are never deleted by a restore;
 * - legacy books without a timestamp are merged per entry instead of being replaced;
 * - nothing is pushed before the backup has been read once, so a blank origin cannot overwrite it.
 *
 * Static web builds and servers without the endpoint skip silently.
 */
import {
  applyRestoredUserLexiconBook,
  deleteUserLexiconBook,
  onUserLexiconPersisted,
  readUserLexiconBookEntriesForBackup,
  reloadDictionaryPrefsFromStorage,
  restoredBookShouldReplace,
  userLexiconBookEntryCount,
  userLexiconBooks,
  type UserLexiconBook,
  type UserLexiconEntry,
} from './user-lexicon';
import { reloadDictionaryRegistryFromStorage } from './dictionary-registry';
import { mergeRestoredDialects } from './dialect-user-library';

export const USER_LEXICON_BACKUP_ENDPOINT = '/api/user-data/lexicon';
export const USER_LEXICON_BACKUP_BOOK_ENDPOINT = '/api/user-data/lexicon/book';
export const USER_LEXICON_BACKUP_SCHEMA = 'voxfigura/user-lexicon-backup';
const CLIENT_HEADER = 'X-VoxFigura-User-Data';
const PUSH_DEBOUNCE_MS = 1500;
const AUX_POLL_MS = 15_000;
const RETRY_DELAYS_MS = [5_000, 15_000, 60_000, 180_000];
const MAX_RESTORE_ATTEMPTS = 6;

const DICT_PREFS_KEY = 'vocalcut.dictPrefs.v1';
const DIALECT_LIBRARY_KEY = 'vocalcut.dialect.library.v1';
const REGISTRY_KEYS = new Set(['vocalcut.dictionaryAliases.v1', 'vocalcut.pinnedDictionaries.v1']);
const AUX_EXACT_KEYS = new Set([
  DICT_PREFS_KEY,
  DIALECT_LIBRARY_KEY,
  'vocalcut.dictionaryAliases.v1',
  'vocalcut.pinnedDictionaries.v1',
  'vocalcut.dialectByodSymbolPatches.v1',
  'vocalcut.historicalSymbolPatches.v1',
]);
const AUX_PREFIXES = ['vocalcut.dialect.pack.'];
const AUX_KEY_RE = /^vocalcut\.[A-Za-z0-9._:\-]{1,200}$/;

export interface BackupBookMeta extends Omit<UserLexiconBook, 'entries'> {
  updatedAt: number;
  entryCount: number;
}

export interface BackupTombstone {
  id: string;
  deletedAt: number;
}

export interface BackupAuxTombstone {
  key: string;
  deletedAt: number;
}

export interface BackupManifest {
  schema: typeof USER_LEXICON_BACKUP_SCHEMA;
  version: number;
  updatedAt: number;
  books: BackupBookMeta[];
  aux: Record<string, string>;
  auxUpdatedAt: Record<string, number>;
  auxTombstones: BackupAuxTombstone[];
  tombstones: BackupTombstone[];
}

export interface RestoreReport {
  status: 'restored' | 'empty' | 'unavailable' | 'error';
  restoredBooks: number;
  restoredAuxKeys: number;
}

export interface PushReport {
  status: 'pushed' | 'skipped' | 'unavailable' | 'error';
  uploadedBooks: number;
  skippedBooks: string[];
}

type ApiResult<T> =
  | { kind: 'ok'; data: T }
  | { kind: 'unavailable' }
  | { kind: 'error'; status: number; code?: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function stampOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

export function isBackupAuxKey(key: string): boolean {
  if (!AUX_KEY_RE.test(key)) return false;
  return AUX_EXACT_KEYS.has(key) || AUX_PREFIXES.some((prefix) => key.startsWith(prefix) && key.length > prefix.length);
}

export function collectBackupAux(storage: Pick<Storage, 'length' | 'key' | 'getItem'> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!storage) return out;
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key || !isBackupAuxKey(key)) continue;
      const value = storage.getItem(key);
      if (typeof value === 'string') out[key] = value;
    }
  } catch {
    // Storage access can throw in locked-down contexts; back up what was readable.
  }
  return out;
}

export function parseBackupManifest(raw: unknown): BackupManifest | null {
  if (!isPlainObject(raw) || raw.schema !== USER_LEXICON_BACKUP_SCHEMA || !Array.isArray(raw.books)) return null;
  const books: BackupBookMeta[] = [];
  const seen = new Set<string>();
  for (const item of raw.books) {
    if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id || typeof item.name !== 'string') continue;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const { entries: _entries, ...meta } = item as Record<string, unknown>;
    books.push({
      ...(meta as Omit<BackupBookMeta, 'updatedAt' | 'entryCount'>),
      id: item.id,
      name: item.name,
      updatedAt: stampOf(item.updatedAt),
      entryCount: Math.floor(stampOf(item.entryCount)),
    });
  }
  const aux: Record<string, string> = {};
  if (isPlainObject(raw.aux)) {
    for (const [key, value] of Object.entries(raw.aux)) {
      if (isBackupAuxKey(key) && typeof value === 'string') aux[key] = value;
    }
  }
  const auxUpdatedAt: Record<string, number> = {};
  if (isPlainObject(raw.auxUpdatedAt)) {
    for (const [key, value] of Object.entries(raw.auxUpdatedAt)) {
      if (isBackupAuxKey(key) && typeof value === 'number') auxUpdatedAt[key] = stampOf(value);
    }
  }
  const auxTombstones: BackupAuxTombstone[] = Array.isArray(raw.auxTombstones)
    ? raw.auxTombstones
      .filter((t): t is BackupAuxTombstone => isPlainObject(t) && typeof t.key === 'string' && isBackupAuxKey(t.key) && typeof t.deletedAt === 'number')
      .map((t) => ({ key: t.key, deletedAt: stampOf(t.deletedAt) }))
    : [];
  const tombstones: BackupTombstone[] = Array.isArray(raw.tombstones)
    ? raw.tombstones
      .filter((t): t is BackupTombstone => isPlainObject(t) && typeof t.id === 'string' && typeof t.deletedAt === 'number')
      .map((t) => ({ id: t.id, deletedAt: stampOf(t.deletedAt) }))
    : [];
  return { schema: USER_LEXICON_BACKUP_SCHEMA, version: 1, updatedAt: stampOf(raw.updatedAt), books, aux, auxUpdatedAt, auxTombstones, tombstones };
}

/** A library with only empty, never-edited books (fresh origin or cleared storage). */
export function isTriviallyEmptyLibrary(books: readonly UserLexiconBook[]): boolean {
  return books.every((b) => userLexiconBookEntryCount(b) === 0 && !b.customOcRules && typeof b.updatedAt !== 'number');
}

export function toBackupBookMeta(book: UserLexiconBook, entryCount = userLexiconBookEntryCount(book)): BackupBookMeta {
  const { entries: _entries, ...meta } = book;
  return { ...meta, updatedAt: stampOf(book.updatedAt), entryCount };
}

/** Ids of backup books that should be downloaded and applied to the given local library. */
export function planRestoreBookIds(localBooks: readonly UserLexiconBook[], manifest: BackupManifest): string[] {
  const ids: string[] = [];
  for (const meta of manifest.books) {
    const local = localBooks.find((b) => b.id === meta.id);
    const remoteShape = { entries: {}, entryCount: meta.entryCount, customOcRules: meta.customOcRules, updatedAt: meta.updatedAt };
    const legacyMerge = Boolean(local && typeof local.updatedAt !== 'number'
      && userLexiconBookEntryCount(local) > 0 && meta.entryCount > 0);
    if (legacyMerge || restoredBookShouldReplace(local, remoteShape)) ids.push(meta.id);
  }
  return ids;
}

async function api<T>(method: 'GET' | 'PUT', url: string, body?: unknown): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      cache: 'no-store',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        [CLIENT_HEADER]: '1',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    return { kind: 'error', status: 0 };
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    // SPA fallback HTML or a static host: no backup endpoint here.
    return response.ok || response.status === 404 || response.status === 405 ? { kind: 'unavailable' } : { kind: 'error', status: response.status };
  }
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    return { kind: 'error', status: response.status };
  }
  if (response.ok && isPlainObject(data) && data.ok === true) return { kind: 'ok', data: data as T };
  const code = isPlainObject(data) && isPlainObject(data.error) && typeof data.error.code === 'string' ? data.error.code : undefined;
  if (response.status === 404 && !code) return { kind: 'unavailable' };
  return { kind: 'error', status: response.status, code };
}

const state = {
  started: false,
  restoreDone: false,
  didInitialPush: false,
  disabled: false,
  pushing: false,
  pushQueued: false,
  pushTimer: undefined as ReturnType<typeof setTimeout> | undefined,
  retryTimer: undefined as ReturnType<typeof setTimeout> | undefined,
  auxTimer: undefined as ReturnType<typeof setInterval> | undefined,
  retryIndex: 0,
  restoreAttempts: 0,
  lastAuxSignature: '',
  knownBookIds: new Set<string>(),
  syncedStamps: new Map<string, number>(),
  serverTombstones: new Map<string, number>(),
  pendingTombstones: new Map<string, number>(),
  knownAuxKeys: new Set<string>(),
  lastSyncedAux: new Map<string, string>(),
  serverAuxValues: new Map<string, string>(),
  serverAuxStamps: new Map<string, number>(),
  serverAuxTombstones: new Map<string, number>(),
  pendingAuxTombstones: new Map<string, number>(),
  unsubscribe: undefined as (() => void) | undefined,
  warnedTooLarge: new Set<string>(),
};

function localStorageOrUndefined(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function restoreAux(aux: Record<string, string>, auxTombstones: readonly BackupAuxTombstone[]): number {
  const storage = localStorageOrUndefined();
  if (!storage) return 0;
  let restored = 0;
  let prefsTouched = false;
  let registryTouched = false;
  const deletedKeys = new Set(auxTombstones.map((t) => t.key));
  for (const key of deletedKeys) {
    if (key === DIALECT_LIBRARY_KEY) continue;
    try {
      if (storage.getItem(key) !== null) {
        storage.removeItem(key);
        if (key === DICT_PREFS_KEY) prefsTouched = true;
        if (REGISTRY_KEYS.has(key)) registryTouched = true;
      }
    } catch {
      // Ignore storage access errors while reconciling deleted keys.
    }
  }
  // Fill only missing keys so an origin keeps its own overrides while never erasing another origin's packs.
  for (const [key, value] of Object.entries(aux)) {
    if (key === DIALECT_LIBRARY_KEY || !isBackupAuxKey(key) || deletedKeys.has(key)) continue;
    try {
      if (storage.getItem(key) !== null) continue;
      storage.setItem(key, value);
      restored++;
      if (key === DICT_PREFS_KEY) prefsTouched = true;
      if (REGISTRY_KEYS.has(key)) registryTouched = true;
    } catch {
      // Quota or access failure: keep going with the remaining keys.
    }
  }
  const dialects = aux[DIALECT_LIBRARY_KEY];
  if (dialects) {
    try {
      restored += mergeRestoredDialects(JSON.parse(dialects)) > 0 ? 1 : 0;
    } catch {
      // Ignore a malformed dialect library snapshot.
    }
  }
  if (prefsTouched) reloadDictionaryPrefsFromStorage();
  if (registryTouched) reloadDictionaryRegistryFromStorage();
  return restored;
}

/** Read the backup once and apply every book/preference that should win over the local copy. */
export async function restoreUserLexiconFromBackup(): Promise<RestoreReport> {
  const report: RestoreReport = { status: 'error', restoredBooks: 0, restoredAuxKeys: 0 };
  if (state.disabled) return { ...report, status: 'unavailable' };
  const res = await api<{ manifest: unknown }>('GET', USER_LEXICON_BACKUP_ENDPOINT);
  if (res.kind === 'unavailable') {
    state.disabled = true;
    return { ...report, status: 'unavailable' };
  }
  if (res.kind === 'error') return report;
  const manifest = parseBackupManifest(res.data.manifest);
  if (manifest) {
    state.serverTombstones = new Map(manifest.tombstones.map((t) => [t.id, t.deletedAt]));
    state.serverAuxValues = new Map(Object.entries(manifest.aux));
    state.serverAuxStamps = new Map(Object.entries(manifest.auxUpdatedAt));
    state.serverAuxTombstones = new Map(manifest.auxTombstones.map((t) => [t.key, t.deletedAt]));
    for (const book of manifest.books) state.syncedStamps.set(book.id, book.updatedAt);
    for (const id of planRestoreBookIds(userLexiconBooks.value, manifest)) {
      const meta = manifest.books.find((b) => b.id === id);
      if (!meta) continue;
      const bookRes = await api<{ book: { id?: unknown; updatedAt?: unknown; entries?: unknown } }>(
        'GET',
        `${USER_LEXICON_BACKUP_BOOK_ENDPOINT}?id=${encodeURIComponent(id)}`,
      );
      if (bookRes.kind !== 'ok' || !isPlainObject(bookRes.data.book) || bookRes.data.book.id !== id) continue;
      const fileBook = bookRes.data.book;
      if (!isPlainObject(fileBook.entries)) continue;
      const restored: UserLexiconBook = {
        ...meta,
        // The entry file defines the content, so never label it newer than it is.
        updatedAt: Math.min(meta.updatedAt, stampOf(fileBook.updatedAt)),
        entries: fileBook.entries as Record<string, UserLexiconEntry>,
      };
      try {
        if (await applyRestoredUserLexiconBook(restored)) report.restoredBooks++;
      } catch {
        // A single unreadable book must not block the remaining restore.
      }
    }
    // Apply tombstones after restoring newer books so a newly restored override book can replace a deleted default book.
    for (const tomb of manifest.tombstones) {
      const local = userLexiconBooks.value.find((b) => b.id === tomb.id);
      if (!local) continue;
      // Preserve non-empty legacy books without a timestamp instead of assuming they predate the tombstone.
      if (typeof local.updatedAt !== 'number' && !isTriviallyEmptyLibrary([local])) continue;
      if (tomb.deletedAt >= stampOf(local.updatedAt)) {
        deleteUserLexiconBook(tomb.id);
      }
    }
    report.restoredAuxKeys = restoreAux(manifest.aux, manifest.auxTombstones);
  }
  const initialAux = collectBackupAux(localStorageOrUndefined());
  state.knownAuxKeys = new Set(Object.keys(initialAux));
  state.lastSyncedAux = new Map(Object.entries(initialAux));
  state.knownBookIds = new Set(userLexiconBooks.value.map((b) => b.id));
  state.restoreDone = true;
  report.status = manifest ? 'restored' : 'empty';
  return report;
}

/** Upload changed books, then the merged manifest. No-op until the backup was read once. */
export async function pushUserLexiconBackup(): Promise<PushReport> {
  const report: PushReport = { status: 'skipped', uploadedBooks: 0, skippedBooks: [] };
  if (state.disabled) return { ...report, status: 'unavailable' };
  if (!state.restoreDone) return report;
  if (state.pushing) {
    state.pushQueued = true;
    return report;
  }
  state.pushing = true;
  try {
    const now = Date.now();
    const books = userLexiconBooks.value;
    const currentIds = new Set(books.map((b) => b.id));
    for (const id of state.knownBookIds) {
      if (!currentIds.has(id)) state.pendingTombstones.set(id, now);
    }
    for (const id of currentIds) state.pendingTombstones.delete(id);
    state.knownBookIds = currentIds;

    const metas: BackupBookMeta[] = [];
    for (const book of books) {
      const stamp = stampOf(book.updatedAt);
      const tombDeletedAt = state.serverTombstones.get(book.id);
      if (tombDeletedAt !== undefined && tombDeletedAt >= stamp) {
        report.skippedBooks.push(book.id);
        continue;
      }
      const synced = state.syncedStamps.get(book.id);
      let entryCount = userLexiconBookEntryCount(book);
      if (synced === undefined || stamp > synced) {
        const entries = await readUserLexiconBookEntriesForBackup(book.id);
        if (!entries) {
          report.skippedBooks.push(book.id);
          continue;
        }
        entryCount = Object.keys(entries).length;
        const res = await api<{ updatedAt: number }>('PUT', USER_LEXICON_BACKUP_BOOK_ENDPOINT, {
          id: book.id,
          updatedAt: stamp,
          entryCount,
          entries,
        });
        if (res.kind === 'unavailable') {
          state.disabled = true;
          return { ...report, status: 'unavailable' };
        }
        if (res.kind === 'error') {
          if (res.status === 0 || res.status >= 500) throw new Error('backup upload failed');
          if (res.status === 413 && !state.warnedTooLarge.has(book.id)) {
            state.warnedTooLarge.add(book.id);
            console.warn(`[user-lexicon-backup] book ${book.id} exceeds the backup size limit and was skipped`);
          }
          // 409 (backup copy newer or non-empty) / 413 / 400: keep the stored copy for this book.
          report.skippedBooks.push(book.id);
          continue;
        }
        report.uploadedBooks++;
      }
      metas.push(toBackupBookMeta(userLexiconBooks.value.find((b) => b.id === book.id) ?? book, entryCount));
    }

    const aux = collectBackupAux(localStorageOrUndefined());
    const auxSignature = JSON.stringify(aux);
    const auxUpdatedAt: Record<string, number> = {};
    for (const key of state.knownAuxKeys) {
      if (!Object.prototype.hasOwnProperty.call(aux, key)) {
        state.pendingAuxTombstones.set(key, now);
      }
    }
    const outgoingAux: Record<string, string> = {};
    for (const [key, value] of Object.entries(aux)) {
      state.pendingAuxTombstones.delete(key);
      const prevKnownVal = state.lastSyncedAux.get(key);
      const changedLocally = prevKnownVal !== undefined
        ? prevKnownVal !== value
        : state.didInitialPush;
      const serverVal = state.serverAuxValues.get(key);
      const prevStamp = state.serverAuxStamps.get(key);
      if (changedLocally) {
        auxUpdatedAt[key] = Math.max(now, (prevStamp ?? 0) + 1);
      } else if (serverVal === value && prevStamp !== undefined) {
        auxUpdatedAt[key] = prevStamp;
      } else {
        // Keep unedited local keys that differ from the server snapshot at stamp 0
        // so an older origin never borrows the server's newer timestamp to clobber it.
        auxUpdatedAt[key] = 0;
      }
      const auxTomb = state.serverAuxTombstones.get(key);
      if (auxTomb !== undefined && auxTomb >= auxUpdatedAt[key]) continue;
      outgoingAux[key] = value;
    }
    const res = await api<{ manifest: unknown }>('PUT', USER_LEXICON_BACKUP_ENDPOINT, {
      schema: USER_LEXICON_BACKUP_SCHEMA,
      version: 1,
      books: metas,
      aux: outgoingAux,
      auxUpdatedAt,
      auxTombstones: [...state.pendingAuxTombstones].map(([key, deletedAt]) => ({ key, deletedAt })),
      tombstones: [...state.pendingTombstones].map(([id, deletedAt]) => ({ id, deletedAt })),
    });
    if (res.kind === 'unavailable') {
      state.disabled = true;
      return { ...report, status: 'unavailable' };
    }
    if (res.kind === 'error') {
      if (res.status === 0 || res.status >= 500) throw new Error('backup manifest failed');
      return { ...report, status: 'error' };
    }
    const merged = parseBackupManifest(res.data.manifest);
    if (merged) {
      state.syncedStamps = new Map(merged.books.map((b) => [b.id, b.updatedAt]));
      state.serverTombstones = new Map(merged.tombstones.map((t) => [t.id, t.deletedAt]));
      state.serverAuxValues = new Map(Object.entries(merged.aux));
      state.serverAuxStamps = new Map(Object.entries(merged.auxUpdatedAt));
      state.serverAuxTombstones = new Map(merged.auxTombstones.map((t) => [t.key, t.deletedAt]));
    }
    state.knownAuxKeys = new Set(Object.keys(aux));
    state.lastSyncedAux = new Map(Object.entries(aux));
    state.didInitialPush = true;
    state.pendingAuxTombstones.clear();
    state.pendingTombstones.clear();
    state.lastAuxSignature = auxSignature;
    state.retryIndex = 0;
    report.status = 'pushed';
    return report;
  } catch {
    report.status = 'error';
    scheduleRetry();
    return report;
  } finally {
    state.pushing = false;
    if (state.pushQueued) {
      state.pushQueued = false;
      schedulePush();
    }
  }
}

function scheduleRetry(): void {
  if (!state.started || state.disabled) return;
  const delay = RETRY_DELAYS_MS[Math.min(state.retryIndex, RETRY_DELAYS_MS.length - 1)];
  state.retryIndex++;
  if (state.retryTimer) clearTimeout(state.retryTimer);
  state.retryTimer = setTimeout(() => {
    state.retryTimer = undefined;
    void pushUserLexiconBackup();
  }, delay);
}

function schedulePush(delay = PUSH_DEBOUNCE_MS): void {
  if (!state.started || state.disabled) return;
  if (state.pushTimer) clearTimeout(state.pushTimer);
  state.pushTimer = setTimeout(() => {
    state.pushTimer = undefined;
    void pushUserLexiconBackup();
  }, delay);
}

function flushPendingPush(): void {
  if (!state.pushTimer) return;
  clearTimeout(state.pushTimer);
  state.pushTimer = undefined;
  void pushUserLexiconBackup();
}

function pollAux(): void {
  if (!state.restoreDone || state.disabled) return;
  const signature = JSON.stringify(collectBackupAux(localStorageOrUndefined()));
  if (signature !== state.lastAuxSignature) schedulePush();
}

async function runRestoreWithRetry(): Promise<void> {
  state.restoreAttempts++;
  const report = await restoreUserLexiconFromBackup().catch((): RestoreReport => ({ status: 'error', restoredBooks: 0, restoredAuxKeys: 0 }));
  if (report.status === 'unavailable') return;
  if (report.status === 'error') {
    if (state.restoreAttempts < MAX_RESTORE_ATTEMPTS) {
      const delay = RETRY_DELAYS_MS[Math.min(state.restoreAttempts - 1, RETRY_DELAYS_MS.length - 1)];
      setTimeout(() => void runRestoreWithRetry(), delay);
    }
    return;
  }
  // Initial push migrates books that exist only in this origin and refreshes stale metadata.
  schedulePush(0);
  if (typeof window !== 'undefined' && !state.auxTimer) {
    state.auxTimer = setInterval(pollAux, AUX_POLL_MS);
  }
}

/** Start restore-then-mirror. Safe to call more than once; skipped on static web builds. */
export function startUserLexiconBackup(): void {
  if (state.started || __APP_STATIC_WEB__ || typeof window === 'undefined' || typeof fetch !== 'function') return;
  state.started = true;
  try {
    void navigator.storage?.persist?.().catch(() => false);
  } catch {
    // Persistent storage is best effort.
  }
  state.unsubscribe = onUserLexiconPersisted(() => schedulePush());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPendingPush();
  });
  window.addEventListener('pagehide', flushPendingPush);
  void runRestoreWithRetry();
}

/** Test helper: reset module state between cases. */
export function resetUserLexiconBackupForTest(): void {
  if (state.pushTimer) clearTimeout(state.pushTimer);
  if (state.retryTimer) clearTimeout(state.retryTimer);
  if (state.auxTimer) clearInterval(state.auxTimer);
  state.unsubscribe?.();
  Object.assign(state, {
    started: false,
    restoreDone: false,
    didInitialPush: false,
    disabled: false,
    pushing: false,
    pushQueued: false,
    pushTimer: undefined,
    retryTimer: undefined,
    auxTimer: undefined,
    retryIndex: 0,
    restoreAttempts: 0,
    lastAuxSignature: '',
    knownBookIds: new Set<string>(),
    syncedStamps: new Map<string, number>(),
    serverTombstones: new Map<string, number>(),
    pendingTombstones: new Map<string, number>(),
    knownAuxKeys: new Set<string>(),
    lastSyncedAux: new Map<string, string>(),
    serverAuxValues: new Map<string, string>(),
    serverAuxStamps: new Map<string, number>(),
    serverAuxTombstones: new Map<string, number>(),
    pendingAuxTombstones: new Map<string, number>(),
    unsubscribe: undefined,
    warnedTooLarge: new Set<string>(),
  });
}
