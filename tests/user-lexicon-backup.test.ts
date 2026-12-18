import http from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error The Node proxy server modules ship as untyped ESM.
import { createProxyServer } from '../server/proxy.mjs';

class MemoryStorage {
  private map = new Map<string, string>();
  get length() { return this.map.size; }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  setItem(k: string, v: string) { this.map.set(k, String(v)); }
  removeItem(k: string) { this.map.delete(k); }
  clear() { this.map.clear(); }
}

type LexiconModule = typeof import('../src/data/user-lexicon');
type BackupModule = typeof import('../src/data/user-lexicon-backup');

const realFetch = globalThis.fetch;
let server: http.Server | null = null;
let dataRoot = '';
let prevEnv: string | undefined;

/** Simulate opening the workbench in a new origin: fresh modules over the given storage. */
async function openOrigin(storage: MemoryStorage): Promise<{ lexicon: LexiconModule; backup: BackupModule }> {
  vi.resetModules();
  vi.stubGlobal('localStorage', storage);
  const lexicon = await import('../src/data/user-lexicon');
  const backup = await import('../src/data/user-lexicon-backup');
  backup.resetUserLexiconBackupForTest();
  return { lexicon, backup };
}

function saveWord(lexicon: LexiconModule, word: string, bookId?: string) {
  const saved = lexicon.saveSyllableToUserLexicon({ word, language: 'zh', ipaPhones: ['t', 'a'], ...(bookId ? { bookId } : {}) });
  expect(saved).toBeTruthy();
  return saved!;
}

beforeEach(async () => {
  dataRoot = await mkdtemp(join(tmpdir(), 'vf-lexbackup-'));
  prevEnv = process.env.VOCALCUT_USER_DATA_DIR;
  process.env.VOCALCUT_USER_DATA_DIR = dataRoot;
  server = createProxyServer(undefined, {});
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const addr = server!.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  const base = `http://127.0.0.1:${addr.port}`;
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => realFetch(base + input, init));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((r) => server!.close(() => r()));
    server = null;
  }
  if (prevEnv === undefined) delete process.env.VOCALCUT_USER_DATA_DIR;
  else process.env.VOCALCUT_USER_DATA_DIR = prevEnv;
  await rm(dataRoot, { recursive: true, force: true });
});

describe('user lexicon backup merge rules', () => {
  it('decides replacement by timestamp and never lets an empty copy win', async () => {
    const { lexicon } = await openOrigin(new MemoryStorage());
    const full = { entries: {}, entryCount: 3 };
    const empty = { entries: {}, entryCount: 0 };
    expect(lexicon.restoredBookShouldReplace(undefined, { ...empty, updatedAt: 1 })).toBe(true);
    expect(lexicon.restoredBookShouldReplace({ ...full, updatedAt: 5 }, { ...full, updatedAt: 6 })).toBe(true);
    expect(lexicon.restoredBookShouldReplace({ ...full, updatedAt: 7 }, { ...full, updatedAt: 6 })).toBe(false);
    expect(lexicon.restoredBookShouldReplace({ ...full, updatedAt: 1 }, { ...empty, updatedAt: 9 })).toBe(false);
    expect(lexicon.restoredBookShouldReplace({ ...empty }, { ...full })).toBe(true);
    expect(lexicon.restoredBookShouldReplace({ ...full }, { ...full })).toBe(false);
  });

  it('only backs up dictionary-related storage keys', async () => {
    const { backup } = await openOrigin(new MemoryStorage());
    expect(backup.isBackupAuxKey('vocalcut.dictPrefs.v1')).toBe(true);
    expect(backup.isBackupAuxKey('vocalcut.dialect.pack.abc')).toBe(true);
    expect(backup.isBackupAuxKey('vocalcut.dialect.pack.')).toBe(false);
    expect(backup.isBackupAuxKey('vocalcut.appearance.v1')).toBe(false);
    expect(backup.isBackupAuxKey('other.key')).toBe(false);
  });
});

describe('user lexicon backup round trip', () => {
  it('restores books, entries and preferences into a fresh origin', async () => {
    const originA = new MemoryStorage();
    const a = await openOrigin(originA);
    expect((await a.backup.restoreUserLexiconFromBackup()).status).toBe('empty');
    const bookId = a.lexicon.createUserLexiconBook('方言笔记')!;
    saveWord(a.lexicon, '家', bookId);
    saveWord(a.lexicon, '国', bookId);
    a.lexicon.updateDictionaryPrefs({ zhUsePersonal: false });
    originA.setItem('vocalcut.dialect.pack.demo', '{"tones":[]}');
    originA.setItem('vocalcut.appearance.v1', '{"skin":"glass"}');
    const pushed = await a.backup.pushUserLexiconBackup();
    expect(pushed.status).toBe('pushed');
    expect(pushed.uploadedBooks).toBeGreaterThanOrEqual(2);

    const originB = new MemoryStorage();
    const b = await openOrigin(originB);
    expect(b.backup.isTriviallyEmptyLibrary(b.lexicon.userLexiconBooks.value)).toBe(true);
    const report = await b.backup.restoreUserLexiconFromBackup();
    expect(report.status).toBe('restored');
    const restored = b.lexicon.userLexiconBooks.value.find((x) => x.id === bookId);
    expect(restored?.name).toBe('方言笔记');
    expect(Object.keys(restored?.entries ?? {}).sort()).toEqual(['zh:国', 'zh:家'].sort());
    expect(b.lexicon.dictionaryPrefs.value.zhUsePersonal).toBe(false);
    expect(b.lexicon.dictionaryPrefs.value.activeBookId).toBe(bookId);
    expect(originB.getItem('vocalcut.dialect.pack.demo')).toBe('{"tones":[]}');
    expect(originB.getItem('vocalcut.appearance.v1')).toBeNull();
    expect(JSON.parse(originB.getItem('vocalcut.userLexicon.v1') ?? '[]').some((x: { id: string }) => x.id === bookId)).toBe(true);
  });

  it('never pushes before the backup was read, so a blank origin cannot overwrite it', async () => {
    const a = await openOrigin(new MemoryStorage());
    await a.backup.restoreUserLexiconFromBackup();
    saveWord(a.lexicon, '书');
    expect((await a.backup.pushUserLexiconBackup()).status).toBe('pushed');

    const blank = await openOrigin(new MemoryStorage());
    expect((await blank.backup.pushUserLexiconBackup()).status).toBe('skipped');

    const c = await openOrigin(new MemoryStorage());
    await c.backup.restoreUserLexiconFromBackup();
    expect(c.lexicon.activeUserEntryCount.value).toBe(1);
  });

  it('keeps newer and local-only books, and adopts newer backup copies', async () => {
    const originA = new MemoryStorage();
    const a = await openOrigin(originA);
    await a.backup.restoreUserLexiconFromBackup();
    const shared = a.lexicon.createUserLexiconBook('共享本')!;
    saveWord(a.lexicon, '一', shared);
    await a.backup.pushUserLexiconBackup();

    // Origin B restores, then edits the shared book (newer) and pushes.
    const originB = new MemoryStorage();
    const b = await openOrigin(originB);
    await b.backup.restoreUserLexiconFromBackup();
    await new Promise((r) => setTimeout(r, 5));
    saveWord(b.lexicon, '二', shared);
    const localOnly = b.lexicon.createUserLexiconBook('仅本地', undefined, undefined, false)!;
    saveWord(b.lexicon, '三', localOnly);
    expect((await b.backup.pushUserLexiconBackup()).status).toBe('pushed');

    // Origin A reopens with its older copy: the newer backup copy wins.
    const a2 = await openOrigin(originA);
    await a2.backup.restoreUserLexiconFromBackup();
    const sharedInA = a2.lexicon.userLexiconBooks.value.find((x) => x.id === shared);
    expect(Object.keys(sharedInA?.entries ?? {}).sort()).toEqual(['zh:一', 'zh:二'].sort());
    expect(a2.lexicon.userLexiconBooks.value.some((x) => x.id === localOnly)).toBe(true);

    // Origin B edits again locally without pushing; a restore must not roll it back.
    const b2 = await openOrigin(originB);
    await new Promise((r) => setTimeout(r, 5));
    saveWord(b2.lexicon, '四', shared);
    await b2.backup.restoreUserLexiconFromBackup();
    const sharedInB = b2.lexicon.userLexiconBooks.value.find((x) => x.id === shared);
    expect(Object.keys(sharedInB?.entries ?? {})).toContain('zh:四');
  });

  it('merges legacy books without timestamps per entry instead of replacing them', async () => {
    const a = await openOrigin(new MemoryStorage());
    await a.backup.restoreUserLexiconFromBackup();
    saveWord(a.lexicon, '甲');
    await a.backup.pushUserLexiconBackup();
    const defaultId = a.lexicon.activeUserLexiconBook.value.id;

    const legacy = new MemoryStorage();
    legacy.setItem('vocalcut.userLexicon.v1', JSON.stringify([{
      id: defaultId,
      name: '我的自定义词典',
      entries: {
        'zh:乙': { key: 'zh:乙', word: '乙', language: 'zh', ipaPhones: ['i'], ipaJoined: 'i', updatedAt: 1 },
      },
    }]));
    const l = await openOrigin(legacy);
    expect(l.lexicon.userLexiconBooks.value[0].updatedAt).toBeUndefined();
    await l.backup.restoreUserLexiconFromBackup();
    const merged = l.lexicon.userLexiconBooks.value.find((x) => x.id === defaultId);
    expect(Object.keys(merged?.entries ?? {}).sort()).toEqual(['zh:乙', 'zh:甲'].sort());
    expect(typeof merged?.updatedAt).toBe('number');
  });

  it('records deletions as tombstones so deleted books are not restored elsewhere', async () => {
    const a = await openOrigin(new MemoryStorage());
    await a.backup.restoreUserLexiconFromBackup();
    const doomed = a.lexicon.createUserLexiconBook('待删除', undefined, undefined, false)!;
    saveWord(a.lexicon, '删', doomed);
    await a.backup.pushUserLexiconBackup();
    expect(a.lexicon.deleteUserLexiconBook(doomed)).toBe(true);
    await a.backup.pushUserLexiconBackup();

    const b = await openOrigin(new MemoryStorage());
    await b.backup.restoreUserLexiconFromBackup();
    expect(b.lexicon.userLexiconBooks.value.some((x) => x.id === doomed)).toBe(false);
  });

  it('prevents a stale origin that still cached a deleted book from resurrecting it or dropping tombstones', async () => {
    const originA = new MemoryStorage();
    const a = await openOrigin(originA);
    await a.backup.restoreUserLexiconFromBackup();
    const doomed = a.lexicon.createUserLexiconBook('旧端口残留本', undefined, undefined, false)!;
    const savedAt = saveWord(a.lexicon, '删', doomed).updatedAt;
    await a.backup.pushUserLexiconBackup();

    // Origin B syncs the book first, then goes offline while A deletes it.
    const originB = new MemoryStorage();
    const b1 = await openOrigin(originB);
    await b1.backup.restoreUserLexiconFromBackup();
    expect(b1.lexicon.userLexiconBooks.value.some((x) => x.id === doomed)).toBe(true);

    await new Promise((r) => setTimeout(r, 5));
    expect(a.lexicon.deleteUserLexiconBook(doomed)).toBe(true);
    expect((await a.backup.pushUserLexiconBackup()).status).toBe('pushed');

    // Direct stale PUT of the deleted book must be rejected with 409.
    const stalePut = await fetch('/api/user-data/lexicon/book', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-VoxFigura-User-Data': '1' },
      body: JSON.stringify({
        id: doomed,
        updatedAt: savedAt,
        entryCount: 1,
        entries: { 'zh:删': { key: 'zh:删', word: '删', language: 'zh', ipaPhones: ['ʂ', 'a', 'n'], ipaJoined: 'ʂan', updatedAt: savedAt } },
      }),
    });
    expect(stalePut.status).toBe(409);

    // Direct stale manifest PUT carrying the deleted book (bypassing client restore) must NOT resurrect it or erase the tombstone.
    const staleManifestPut = await fetch('/api/user-data/lexicon', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-VoxFigura-User-Data': '1' },
      body: JSON.stringify({
        schema: 'voxfigura/user-lexicon-backup',
        version: 1,
        books: [{ id: doomed, name: '旧端口残留本', updatedAt: savedAt, entryCount: 1 }],
        aux: {},
        tombstones: [],
      }),
    });
    expect(staleManifestPut.ok).toBe(true);
    const staleManifestJson = await staleManifestPut.json() as { manifest: { books: { id: string }[]; tombstones: { id: string }[] } };
    expect(staleManifestJson.manifest.books.some((x) => x.id === doomed)).toBe(false);
    expect(staleManifestJson.manifest.tombstones.some((x) => x.id === doomed)).toBe(true);

    // When Origin B reopens, restore applies the tombstone and push does not resurrect the book.
    const b2 = await openOrigin(originB);
    await b2.backup.restoreUserLexiconFromBackup();
    expect(b2.lexicon.userLexiconBooks.value.some((x) => x.id === doomed)).toBe(false);
    expect((await b2.backup.pushUserLexiconBackup()).status).toBe('pushed');

    const manifestResp = await fetch('/api/user-data/lexicon', {
      headers: { 'X-VoxFigura-User-Data': '1' },
    });
    const manifestJson = await manifestResp.json() as { manifest: { books: { id: string }[]; tombstones: { id: string }[] } };
    expect(manifestJson.manifest.books.some((x) => x.id === doomed)).toBe(false);
    expect(manifestJson.manifest.tombstones.some((x) => x.id === doomed)).toBe(true);
  });

  it('preserves non-empty legacy books without timestamps when a tombstone exists, and restores replacement before deleting old default', async () => {
    const a = await openOrigin(new MemoryStorage());
    await a.backup.restoreUserLexiconFromBackup();
    const oldDefaultId = a.lexicon.activeUserLexiconBook.value.id;
    saveWord(a.lexicon, '旧', oldDefaultId);
    const replacementId = a.lexicon.createUserLexiconBook('新个人覆写本', undefined, undefined, true)!;
    saveWord(a.lexicon, '新', replacementId);
    await a.backup.pushUserLexiconBackup();
    await new Promise((r) => setTimeout(r, 5));
    expect(a.lexicon.deleteUserLexiconBook(oldDefaultId)).toBe(true);
    await a.backup.pushUserLexiconBackup();

    // Origin C only has the old default book (stamped): restore must fetch replacementId FIRST so oldDefaultId can be deleted.
    const originC = new MemoryStorage();
    originC.setItem('vocalcut.userLexicon.v1', JSON.stringify([{
      id: oldDefaultId,
      name: '我的自定义词典',
      updatedAt: 1,
      entryCount: 1,
      entries: { 'zh:旧': { key: 'zh:旧', word: '旧', language: 'zh', ipaPhones: ['tɕ', 'i', 'o', 'u'], ipaJoined: 'tɕiou', updatedAt: 1 } },
    }]));
    const c = await openOrigin(originC);
    await c.backup.restoreUserLexiconFromBackup();
    expect(c.lexicon.userLexiconBooks.value.some((x) => x.id === replacementId)).toBe(true);
    expect(c.lexicon.userLexiconBooks.value.some((x) => x.id === oldDefaultId)).toBe(false);

    // Non-empty legacy book without updatedAt must NOT be silently deleted by a tombstone.
    const legacy = new MemoryStorage();
    legacy.setItem('vocalcut.userLexicon.v1', JSON.stringify([
      {
        id: oldDefaultId,
        name: '老词典',
        entries: { 'zh:留': { key: 'zh:留', word: '留', language: 'zh', ipaPhones: ['l', 'i', 'o', 'u'], ipaJoined: 'liou', updatedAt: 1 } },
      },
    ]));
    const l = await openOrigin(legacy);
    await l.backup.restoreUserLexiconFromBackup();
    expect(l.lexicon.userLexiconBooks.value.some((x) => x.id === oldDefaultId)).toBe(true);
  });

  it('merges aux preference keys per-key so a non-empty origin never erases another origin dialect pack', async () => {
    const originA = new MemoryStorage();
    originA.setItem('vocalcut.dialect.pack.alpha', '{"tones":["55"]}');
    originA.setItem('vocalcut.dictPrefs.v1', JSON.stringify({ zhUsePersonal: true, defaultVersion: 3 }));
    const a = await openOrigin(originA);
    await a.backup.restoreUserLexiconFromBackup();
    saveWord(a.lexicon, '甲');
    await a.backup.pushUserLexiconBackup();

    // Non-empty Origin B lacks pack.alpha and holds pack.beta plus its own dictPrefs.
    const originB = new MemoryStorage();
    originB.setItem('vocalcut.dialect.pack.beta', '{"tones":["35"]}');
    originB.setItem('vocalcut.dictPrefs.v1', JSON.stringify({ zhUsePersonal: false, defaultVersion: 3 }));
    const b = await openOrigin(originB);
    saveWord(b.lexicon, '乙');
    await b.backup.restoreUserLexiconFromBackup();
    expect(originB.getItem('vocalcut.dialect.pack.alpha')).toBe('{"tones":["55"]}');
    expect(b.lexicon.dictionaryPrefs.value.zhUsePersonal).toBe(false);
    expect((await b.backup.pushUserLexiconBackup()).status).toBe('pushed');

    // Verify server manifest keeps both packs even if an older client sends only one key.
    const partialPut = await fetch('/api/user-data/lexicon', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-VoxFigura-User-Data': '1' },
      body: JSON.stringify({
        schema: 'voxfigura/user-lexicon-backup',
        version: 1,
        books: [],
        aux: { 'vocalcut.dialect.pack.beta': '{"tones":["214"]}' },
        tombstones: [],
      }),
    });
    expect(partialPut.ok).toBe(true);
    const merged = await partialPut.json() as { manifest: { aux: Record<string, string> } };
    expect(merged.manifest.aux['vocalcut.dialect.pack.alpha']).toBe('{"tones":["55"]}');
    expect(merged.manifest.aux['vocalcut.dialect.pack.beta']).toBe('{"tones":["214"]}');
  });

  it('tracks aux timestamps and tombstones so unedited stale prefs never overwrite newer ones and deleted packs stay deleted until recreated', async () => {
    const originA = new MemoryStorage();
    originA.setItem('vocalcut.dialect.pack.gamma', '{"tones":["44"]}');
    const a = await openOrigin(originA);
    await a.backup.restoreUserLexiconFromBackup();
    saveWord(a.lexicon, '甲');
    await a.backup.pushUserLexiconBackup();

    // Origin A edits dictPrefs later -> newer auxUpdatedAt wins over an unedited older Origin B.
    await new Promise((r) => setTimeout(r, 5));
    a.lexicon.updateDictionaryPrefs({ zhUsePersonal: false });
    await a.backup.pushUserLexiconBackup();

    const originB = new MemoryStorage();
    originB.setItem('vocalcut.dictPrefs.v1', JSON.stringify({ zhUsePersonal: true, defaultVersion: 3 }));
    const b = await openOrigin(originB);
    await b.backup.restoreUserLexiconFromBackup();
    expect(originB.getItem('vocalcut.dialect.pack.gamma')).toBe('{"tones":["44"]}');
    expect((await b.backup.pushUserLexiconBackup()).status).toBe('pushed');

    const afterB = await fetch('/api/user-data/lexicon', { headers: { 'X-VoxFigura-User-Data': '1' } });
    const afterBJson = await afterB.json() as { manifest: { aux: Record<string, string> } };
    expect(JSON.parse(afterBJson.manifest.aux['vocalcut.dictPrefs.v1']).zhUsePersonal).toBe(false);

    // Origin A deletes dialect.pack.gamma -> auxTombstone removes it on Origin B restore and blocks stale resurrection.
    await new Promise((r) => setTimeout(r, 5));
    vi.stubGlobal('localStorage', originA);
    originA.removeItem('vocalcut.dialect.pack.gamma');
    await a.backup.pushUserLexiconBackup();

    const b2 = await openOrigin(originB);
    await b2.backup.restoreUserLexiconFromBackup();
    expect(originB.getItem('vocalcut.dialect.pack.gamma')).toBeNull();
    await b2.backup.pushUserLexiconBackup();

    const afterDel = await fetch('/api/user-data/lexicon', { headers: { 'X-VoxFigura-User-Data': '1' } });
    const afterDelJson = await afterDel.json() as { manifest: { aux: Record<string, string>; auxTombstones: { key: string }[] } };
    expect(afterDelJson.manifest.aux['vocalcut.dialect.pack.gamma']).toBeUndefined();
    expect(afterDelJson.manifest.auxTombstones.some((t) => t.key === 'vocalcut.dialect.pack.gamma')).toBe(true);

    // Recreating gamma after initial push on Origin A assigns a fresh timestamp > deletedAt and succeeds.
    await new Promise((r) => setTimeout(r, 5));
    vi.stubGlobal('localStorage', originA);
    originA.setItem('vocalcut.dialect.pack.gamma', '{"tones":["51"]}');
    await a.backup.pushUserLexiconBackup();

    const afterRecreate = await fetch('/api/user-data/lexicon', { headers: { 'X-VoxFigura-User-Data': '1' } });
    const afterRecreateJson = await afterRecreate.json() as { manifest: { aux: Record<string, string> } };
    expect(afterRecreateJson.manifest.aux['vocalcut.dialect.pack.gamma']).toBe('{"tones":["51"]}');
  });

  it('preserves a healthy .bak file when the primary manifest or book on disk is corrupted or structurally invalid', async () => {
    const a = await openOrigin(new MemoryStorage());
    await a.backup.restoreUserLexiconFromBackup();
    saveWord(a.lexicon, '一');
    await a.backup.pushUserLexiconBackup();
    await new Promise((r) => setTimeout(r, 5));
    saveWord(a.lexicon, '二');
    await a.backup.pushUserLexiconBackup();

    const manifestFile = join(dataRoot, 'lexicon', 'manifest.json');
    const bakFile = `${manifestFile}.bak`;
    const healthyBak = await readFile(bakFile, 'utf8');
    await writeFile(manifestFile, '{}', 'utf8');

    await a.backup.pushUserLexiconBackup();
    expect(await readFile(bakFile, 'utf8')).toBe(healthyBak);
    const repaired = JSON.parse(await readFile(manifestFile, 'utf8')) as { schema: string };
    expect(repaired.schema).toBe('voxfigura/user-lexicon-backup');

    // Verify per-book .bak protection as well.
    // @ts-expect-error Untyped ESM helper verified directly.
    const { backupBookFileName } = await import('../server/user-data-store.mjs');
    const defaultId = a.lexicon.activeUserLexiconBook.value.id;
    const bookFile = join(dataRoot, 'lexicon', 'books', backupBookFileName(defaultId));
    const bookBak = `${bookFile}.bak`;
    const healthyBookBak = await readFile(bookBak, 'utf8');
    await writeFile(bookFile, '{broken book json', 'utf8');
    await new Promise((r) => setTimeout(r, 5));
    saveWord(a.lexicon, '三');
    await a.backup.pushUserLexiconBackup();
    expect(await readFile(bookBak, 'utf8')).toBe(healthyBookBak);
  });

  it('deduplicates and keeps the newest tombstones when exceeding the tombstone cap', async () => {
    // @ts-expect-error Untyped ESM helper verified directly.
    const { MAX_BACKUP_TOMBSTONES, validateManifestPayload } = await import('../server/user-data-store.mjs');
    const raw = [
      ...Array.from({ length: MAX_BACKUP_TOMBSTONES + 5 }, (_, i) => ({
        id: `book-${i}`,
        deletedAt: i + 1,
      })),
      { id: 'book-0', deletedAt: MAX_BACKUP_TOMBSTONES + 99 },
    ];
    const validated = validateManifestPayload({
      schema: 'voxfigura/user-lexicon-backup',
      books: [],
      tombstones: raw,
    });
    expect(validated.tombstones).toHaveLength(MAX_BACKUP_TOMBSTONES);
    expect(validated.tombstones[0]).toEqual({ id: 'book-0', deletedAt: MAX_BACKUP_TOMBSTONES + 99 });
    expect(validated.tombstones.some((t: { id: string }) => t.id === 'book-1')).toBe(false);
  });

  it('treats a missing endpoint as unavailable and stays silent', async () => {
    vi.stubGlobal('fetch', async () => new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } }));
    const a = await openOrigin(new MemoryStorage());
    expect((await a.backup.restoreUserLexiconFromBackup()).status).toBe('unavailable');
    expect((await a.backup.pushUserLexiconBackup()).status).toBe('unavailable');
  });
});
