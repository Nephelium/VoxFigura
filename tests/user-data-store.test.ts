import http from 'node:http';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error The Node proxy server modules ship as untyped ESM.
import { createProxyServer } from '../server/proxy.mjs';
// @ts-expect-error The Node proxy server modules ship as untyped ESM.
import { MAX_MANIFEST_BYTES, USER_LEXICON_BACKUP_SCHEMA, atomicWriteFile, backupBookFileName, mergeBackupManifest, validateManifestPayload } from '../server/user-data-store.mjs';

const tempDirs: string[] = [];
const servers: http.Server[] = [];
let dataRoot = '';
let prevEnv: string | undefined;

async function startServer(opts?: { expectedOrigin?: string }) {
  const server: http.Server = createProxyServer(undefined, opts);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  return addr.port;
}

function request(
  port: number,
  { method = 'GET', path = '/api/user-data/lexicon', headers = {}, body }: {
    method?: string; path?: string; headers?: Record<string, string>; body?: string;
  },
): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(Buffer.from(c)));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json: any = null;
        try { json = JSON.parse(text); } catch { /* not json */ }
        resolve({ status: res.statusCode ?? 0, json });
      });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

const jsonHeaders = { 'Content-Type': 'application/json', 'X-VoxFigura-User-Data': '1' };

function entry(word: string, updatedAt = 1) {
  return { key: `zh:${word}`, word, language: 'zh', ipaPhones: ['a'], ipaJoined: 'a', updatedAt };
}

beforeEach(async () => {
  dataRoot = await mkdtemp(join(tmpdir(), 'vf-userdata-'));
  tempDirs.push(dataRoot);
  prevEnv = process.env.VOCALCUT_USER_DATA_DIR;
  process.env.VOCALCUT_USER_DATA_DIR = dataRoot;
});

afterEach(async () => {
  if (prevEnv === undefined) delete process.env.VOCALCUT_USER_DATA_DIR;
  else process.env.VOCALCUT_USER_DATA_DIR = prevEnv;
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()); })));
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe('user-data-store atomic writes', () => {
  it('replaces the file atomically and keeps the previous version as .bak', async () => {
    const target = join(dataRoot, 'lexicon', 'manifest.json');
    await atomicWriteFile(target, '{"v":1}');
    await atomicWriteFile(target, '{"v":2}');
    expect(await readFile(target, 'utf8')).toBe('{"v":2}');
    expect(await readFile(`${target}.bak`, 'utf8')).toBe('{"v":1}');
    const leftovers = (await readdir(join(dataRoot, 'lexicon'))).filter((n) => n.endsWith('.tmp'));
    expect(leftovers).toEqual([]);
  });

  it('falls back to the .bak copy when the primary manifest is corrupt', async () => {
    const port = await startServer();
    const body = JSON.stringify({ schema: USER_LEXICON_BACKUP_SCHEMA, version: 1, books: [{ id: 'b1', name: 'B1', updatedAt: 5, entryCount: 0 }] });
    expect((await request(port, { method: 'PUT', headers: jsonHeaders, body })).status).toBe(200);
    expect((await request(port, { method: 'PUT', headers: jsonHeaders, body })).status).toBe(200);
    await writeFile(join(dataRoot, 'lexicon', 'manifest.json'), '{broken');
    const res = await request(port, { headers: { 'X-VoxFigura-User-Data': '1' } });
    expect(res.status).toBe(200);
    expect(res.json.manifest.books.map((b: any) => b.id)).toEqual(['b1']);
  });
});

describe('user-data-store book snapshots', () => {
  it('stores, returns and protects book snapshots', async () => {
    const port = await startServer();
    const put = (updatedAt: number, entries: Record<string, unknown>) => request(port, {
      method: 'PUT',
      path: '/api/user-data/lexicon/book',
      headers: jsonHeaders,
      body: JSON.stringify({ id: 'ubook_1', updatedAt, entries }),
    });
    expect((await put(10, { 'zh:a': entry('a') })).status).toBe(200);
    const got = await request(port, { path: '/api/user-data/lexicon/book?id=ubook_1', headers: { 'X-VoxFigura-User-Data': '1' } });
    expect(got.status).toBe(200);
    expect(got.json.book.entries['zh:a'].word).toBe('a');

    const stale = await put(5, { 'zh:b': entry('b') });
    expect(stale.status).toBe(409);
    expect(stale.json.error.code).toBe('stale_snapshot');

    const empty = await put(20, {});
    expect(empty.status).toBe(409);
    expect(empty.json.error.code).toBe('empty_snapshot_rejected');

    expect((await put(30, { 'zh:c': entry('c') })).status).toBe(200);
    const missing = await request(port, { path: '/api/user-data/lexicon/book?id=nope', headers: { 'X-VoxFigura-User-Data': '1' } });
    expect(missing.status).toBe(404);
    expect(missing.json.error.code).toBe('not_found');
  });

  it('never lets a book id escape the books directory', async () => {
    const port = await startServer();
    const evilId = '..\\..\\..\\evil/../../x';
    const res = await request(port, {
      method: 'PUT',
      path: '/api/user-data/lexicon/book',
      headers: jsonHeaders,
      body: JSON.stringify({ id: evilId, updatedAt: 1, entries: { 'zh:a': entry('a') } }),
    });
    expect(res.status).toBe(200);
    expect(backupBookFileName(evilId)).toMatch(/^book-[0-9a-f]{40}\.json$/);
    expect(await readdir(dataRoot)).toEqual(['lexicon']);
    expect(await readdir(join(dataRoot, 'lexicon', 'books'))).toEqual([backupBookFileName(evilId)]);
    const back = await request(port, {
      path: `/api/user-data/lexicon/book?id=${encodeURIComponent(evilId)}`,
      headers: { 'X-VoxFigura-User-Data': '1' },
    });
    expect(back.json.book.id).toBe(evilId);
  });

  it('rejects malformed payloads with validation errors', async () => {
    const port = await startServer();
    const bad = await request(port, {
      method: 'PUT',
      path: '/api/user-data/lexicon/book',
      headers: jsonHeaders,
      body: JSON.stringify({ id: 'x', updatedAt: -1, entries: {} }),
    });
    expect(bad.status).toBe(400);
    expect(bad.json.error.code).toBe('validation_error');
    const notJson = await request(port, { method: 'PUT', headers: jsonHeaders, body: '{nope' });
    expect(notJson.status).toBe(400);
    expect(notJson.json.error.code).toBe('invalid_json');
    expect(() => validateManifestPayload({ schema: USER_LEXICON_BACKUP_SCHEMA, books: [], aux: { 'evil.key': 'x' } })).toThrow();
  });

  it('enforces the manifest size limit', async () => {
    const port = await startServer();
    const body = JSON.stringify({
      schema: USER_LEXICON_BACKUP_SCHEMA,
      books: [],
      aux: { 'vocalcut.dictPrefs.v1': 'x'.repeat(MAX_MANIFEST_BYTES + 16) },
    });
    const res = await request(port, { method: 'PUT', headers: jsonHeaders, body });
    expect(res.status).toBe(413);
    expect(res.json.error.code).toBe('payload_too_large');
  });
});

describe('user-data-store request guards', () => {
  it('requires the client header and JSON content type', async () => {
    const port = await startServer();
    const noHeader = await request(port, { headers: {} });
    expect(noHeader.status).toBe(403);
    const textPlain = await request(port, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/plain', 'X-VoxFigura-User-Data': '1' },
      body: '{}',
    });
    expect(textPlain.status).toBe(415);
  });

  it('rejects foreign origins in portable and dev modes', async () => {
    const portablePort = await startServer({ expectedOrigin: 'http://127.0.0.1:1' });
    const portable = await request(portablePort, { headers: { 'X-VoxFigura-User-Data': '1' } });
    expect(portable.status).toBe(403);
    expect(portable.json.error.code).toBe('forbidden_origin');

    const devPort = await startServer();
    const crossSite = await request(devPort, {
      headers: { 'X-VoxFigura-User-Data': '1', Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(crossSite.status).toBe(403);
    const foreignOrigin = await request(devPort, {
      method: 'PUT',
      headers: { ...jsonHeaders, Origin: 'http://evil.example' },
      body: JSON.stringify({ schema: USER_LEXICON_BACKUP_SCHEMA, books: [] }),
    });
    expect(foreignOrigin.status).toBe(403);
  });
});

describe('mergeBackupManifest', () => {
  const book = (id: string, updatedAt: number, entryCount: number) => ({ id, name: id, updatedAt, entryCount });

  it('keeps server-only books, applies newer wins and never replaces non-empty with empty', () => {
    const existing = { books: [book('a', 10, 5), book('b', 10, 3), book('c', 10, 2)], tombstones: [], aux: { 'vocalcut.x': '1' } };
    const merged = mergeBackupManifest(existing, validateManifestPayload({
      schema: USER_LEXICON_BACKUP_SCHEMA,
      books: [book('a', 20, 6), book('b', 30, 0), book('c', 5, 9), book('d', 1, 1)],
      aux: {},
    }), 100);
    const byId = Object.fromEntries(merged.books.map((b: any) => [b.id, b]));
    expect(byId.a.updatedAt).toBe(20);
    expect(byId.b.entryCount).toBe(3);
    expect(byId.c.updatedAt).toBe(10);
    expect(byId.d).toBeTruthy();
    expect(merged.aux).toEqual({ 'vocalcut.x': '1' });
  });

  it('removes a server-only book only for a tombstone newer than its stored copy', () => {
    const existing = { books: [book('gone', 10, 1), book('edited', 50, 1)], tombstones: [], aux: {} };
    const merged = mergeBackupManifest(existing, validateManifestPayload({
      schema: USER_LEXICON_BACKUP_SCHEMA,
      books: [],
      tombstones: [{ id: 'gone', deletedAt: 20 }, { id: 'edited', deletedAt: 20 }],
    }), 100);
    expect(merged.books.map((b: any) => b.id)).toEqual(['edited']);
    expect(merged.tombstones.map((t: any) => t.id)).toEqual(['gone']);
  });
});
