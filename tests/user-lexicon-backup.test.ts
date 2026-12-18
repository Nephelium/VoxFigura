import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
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

  it('treats a missing endpoint as unavailable and stays silent', async () => {
    vi.stubGlobal('fetch', async () => new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } }));
    const a = await openOrigin(new MemoryStorage());
    expect((await a.backup.restoreUserLexiconFromBackup()).status).toBe('unavailable');
    expect((await a.backup.pushUserLexiconBackup()).status).toBe('unavailable');
  });
});
