// Origin-independent persistent backup for user-built pronunciation lexicons.
//
// Browser storage (localStorage / IndexedDB) is partitioned by scheme + host + port, so
// every portable-port change or dev-server port hop used to "lose" the user's books.
// This module keeps a snapshot on disk in a stable per-user directory:
//   <VOCALCUT_USER_DATA_DIR>/lexicon/manifest.json      book metadata, aux prefs, tombstones
//   <VOCALCUT_USER_DATA_DIR>/lexicon/books/book-<sha256(id)[:40]>.json   one file per book
// Each write is atomic (temp file + rename) and keeps the previous version as `<file>.bak`.
import { createHash, randomBytes } from 'node:crypto';
import { copyFile, mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

export const USER_LEXICON_BACKUP_SCHEMA = 'voxfigura/user-lexicon-backup';
export const USER_LEXICON_BOOK_SCHEMA = 'voxfigura/user-lexicon-backup-book';
export const USER_DATA_CLIENT_HEADER = 'x-voxfigura-user-data';
export const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
export const MAX_BOOK_BYTES = 64 * 1024 * 1024;
export const MAX_BACKUP_BOOKS = 4096;
export const MAX_BACKUP_TOMBSTONES = 2048;
const MAX_BOOK_ID_CHARS = 256;
const MAX_AUX_KEYS = 512;
const AUX_KEY_RE = /^vocalcut\.[A-Za-z0-9._:\-]{1,200}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

class UserDataError extends Error {
  constructor(status, code, hint) {
    super(hint);
    this.status = status;
    this.code = code;
    this.hint = hint;
  }
}

export function resolveUserDataRoot() {
  const explicit = (process.env.VOCALCUT_USER_DATA_DIR || '').trim();
  if (explicit && !CONTROL_CHAR_RE.test(explicit)) return resolve(explicit);
  return join(REPO_ROOT, '.cache', 'user-data');
}

export function resolveLexiconBackupDir(root = resolveUserDataRoot()) {
  return join(root, 'lexicon');
}

export function isValidBackupBookId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= MAX_BOOK_ID_CHARS
    && !CONTROL_CHAR_RE.test(id) && !FORBIDDEN_KEYS.has(id);
}

/** File name derived from a digest so arbitrary ids (including `../`) can never escape `books/`. */
export function backupBookFileName(id) {
  if (!isValidBackupBookId(id)) throw new UserDataError(400, 'validation_error', '词典 id 无效');
  return 'book-' + createHash('sha256').update(id, 'utf8').digest('hex').slice(0, 40) + '.json';
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function finiteStamp(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendRawJson(res, status, text) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

function sendError(res, status, code, hint) {
  if (status === 413) res.setHeader('Connection', 'close');
  sendJson(res, status, { ok: false, error: { code, hint }, hint });
}

async function readJsonBody(req, maxBytes) {
  const declared = Number(req.headers['content-length'] || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    req.resume();
    throw new UserDataError(413, 'payload_too_large', `请求体超过 ${Math.round(maxBytes / 1048576)} MiB 上限`);
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > maxBytes) {
      req.resume();
      throw new UserDataError(413, 'payload_too_large', `请求体超过 ${Math.round(maxBytes / 1048576)} MiB 上限`);
    }
    chunks.push(chunk);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks, total).toString('utf8'));
  } catch {
    throw new UserDataError(400, 'invalid_json', '请求 JSON 格式无效');
  }
  if (!isPlainObject(parsed)) throw new UserDataError(400, 'invalid_json', 'JSON 请求体须为对象');
  return parsed;
}

const fileLocks = new Map();

/** Serialize read-modify-write cycles per target file within this process. */
function withFileLock(key, task) {
  const prev = fileLocks.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  const tail = next.catch(() => {});
  fileLocks.set(key, tail);
  void tail.then(() => {
    if (fileLocks.get(key) === tail) fileLocks.delete(key);
  });
  return next;
}

async function renameWithRetry(from, to) {
  let lastError;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      lastError = error;
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) break;
      await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
    }
  }
  throw lastError;
}

/** Atomic write: temp file + fsync + rename. The previous version is kept as `<file>.bak`. */
export async function atomicWriteFile(targetPath, text) {
  const dir = resolve(targetPath, '..');
  await mkdir(dir, { recursive: true });
  const tmp = `${targetPath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  const handle = await open(tmp, 'w');
  try {
    await handle.writeFile(text, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    try {
      await copyFile(targetPath, `${targetPath}.bak`);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    await renameWithRetry(tmp, targetPath);
  } catch (error) {
    await unlink(tmp).catch(() => {});
    throw error;
  }
}

/** Read and parse JSON, falling back to `<file>.bak` when the primary copy is missing or corrupt. */
async function readJsonWithBackup(targetPath, validate) {
  for (const candidate of [targetPath, `${targetPath}.bak`]) {
    let text;
    try {
      text = await readFile(candidate, 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      throw error;
    }
    try {
      const value = JSON.parse(text);
      if (validate(value)) return { value, text };
    } catch {
      // corrupt copy, try the backup
    }
  }
  return null;
}

function isBookRecord(value) {
  return isPlainObject(value) && isValidBackupBookId(value.id) && finiteStamp(value.updatedAt) !== null
    && isPlainObject(value.entries);
}

function isManifestRecord(value) {
  return isPlainObject(value) && value.schema === USER_LEXICON_BACKUP_SCHEMA && Array.isArray(value.books);
}

function validateEntries(entries) {
  if (!isPlainObject(entries)) throw new UserDataError(400, 'validation_error', 'entries 须为对象');
  let count = 0;
  for (const [key, entry] of Object.entries(entries)) {
    if (FORBIDDEN_KEYS.has(key)) throw new UserDataError(400, 'validation_error', '词条键名无效');
    if (!isPlainObject(entry) || typeof entry.word !== 'string') {
      throw new UserDataError(400, 'validation_error', `词条 ${key.slice(0, 40)} 结构无效`);
    }
    count++;
  }
  return count;
}

export function validateBookPayload(body) {
  if (!isPlainObject(body)) throw new UserDataError(400, 'validation_error', '词典快照须为对象');
  if (!isValidBackupBookId(body.id)) throw new UserDataError(400, 'validation_error', '词典 id 无效');
  const updatedAt = finiteStamp(body.updatedAt);
  if (updatedAt === null) throw new UserDataError(400, 'validation_error', 'updatedAt 须为非负有限数');
  const entryCount = validateEntries(body.entries);
  return { id: body.id, updatedAt, entryCount, entries: body.entries };
}

function sanitizeBookMeta(raw) {
  if (!isPlainObject(raw)) throw new UserDataError(400, 'validation_error', '书目元数据须为对象');
  if (!isValidBackupBookId(raw.id)) throw new UserDataError(400, 'validation_error', '书目 id 无效');
  if (typeof raw.name !== 'string' || raw.name.length > 1024) {
    throw new UserDataError(400, 'validation_error', '书目名称无效');
  }
  const updatedAt = finiteStamp(raw.updatedAt) ?? 0;
  const entryCount = finiteStamp(raw.entryCount) ?? 0;
  const meta = {};
  for (const [key, value] of Object.entries(raw)) {
    if (FORBIDDEN_KEYS.has(key) || key === 'entries') continue;
    meta[key] = value;
  }
  return { ...meta, id: raw.id, name: raw.name, updatedAt, entryCount: Math.floor(entryCount) };
}

function sanitizeTombstones(raw) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new UserDataError(400, 'validation_error', 'tombstones 须为数组');
  const out = [];
  for (const item of raw.slice(0, MAX_BACKUP_TOMBSTONES)) {
    if (!isPlainObject(item) || !isValidBackupBookId(item.id)) continue;
    const deletedAt = finiteStamp(item.deletedAt);
    if (deletedAt === null) continue;
    out.push({ id: item.id, deletedAt });
  }
  return out;
}

function sanitizeAux(raw) {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) throw new UserDataError(400, 'validation_error', 'aux 须为对象');
  const keys = Object.keys(raw);
  if (keys.length > MAX_AUX_KEYS) throw new UserDataError(400, 'validation_error', 'aux 键数量超出上限');
  const out = {};
  for (const key of keys) {
    if (!AUX_KEY_RE.test(key) || typeof raw[key] !== 'string') {
      throw new UserDataError(400, 'validation_error', `aux 键 ${key.slice(0, 60)} 无效`);
    }
    out[key] = raw[key];
  }
  return out;
}

export function validateManifestPayload(body) {
  if (!isPlainObject(body) || body.schema !== USER_LEXICON_BACKUP_SCHEMA) {
    throw new UserDataError(400, 'validation_error', '词典备份清单 schema 无效');
  }
  if (!Array.isArray(body.books)) throw new UserDataError(400, 'validation_error', 'books 须为数组');
  if (body.books.length > MAX_BACKUP_BOOKS) throw new UserDataError(400, 'validation_error', '书目数量超出上限');
  const seen = new Set();
  const books = [];
  for (const raw of body.books) {
    const meta = sanitizeBookMeta(raw);
    if (seen.has(meta.id)) throw new UserDataError(400, 'validation_error', '书目 id 重复');
    seen.add(meta.id);
    books.push(meta);
  }
  return { books, aux: sanitizeAux(body.aux), tombstones: sanitizeTombstones(body.tombstones) };
}

function bookIsEmpty(meta) {
  return (meta.entryCount ?? 0) === 0 && !meta.customOcRules;
}

/** Whether `incoming` should replace `existing` for the same book id (newer wins; never empty over non-empty). */
export function incomingBookWins(existing, incoming) {
  if (!existing) return true;
  const a = existing.updatedAt ?? 0;
  const b = incoming.updatedAt ?? 0;
  if (bookIsEmpty(incoming) && !bookIsEmpty(existing)) return false;
  return b >= a;
}

/**
 * Merge an incoming manifest into the stored one. Books only present on disk survive unless the
 * client sent a tombstone newer than the stored copy, so two origins never erase each other's books.
 */
export function mergeBackupManifest(existing, incoming, now = Date.now()) {
  const byId = new Map();
  for (const book of existing?.books ?? []) byId.set(book.id, book);
  for (const book of incoming.books) {
    if (incomingBookWins(byId.get(book.id), book)) byId.set(book.id, book);
  }
  const tombById = new Map();
  for (const t of [...(existing?.tombstones ?? []), ...incoming.tombstones]) {
    const prev = tombById.get(t.id);
    if (!prev || t.deletedAt > prev.deletedAt) tombById.set(t.id, t);
  }
  const incomingIds = new Set(incoming.books.map((b) => b.id));
  for (const [id, tomb] of tombById) {
    const book = byId.get(id);
    if (!book) continue;
    if (!incomingIds.has(id) && tomb.deletedAt >= (book.updatedAt ?? 0)) byId.delete(id);
    else tombById.delete(id);
  }
  const tombstones = [...tombById.values()]
    .sort((x, y) => y.deletedAt - x.deletedAt)
    .slice(0, MAX_BACKUP_TOMBSTONES);
  const prevAux = isPlainObject(existing?.aux) ? existing.aux : {};
  const aux = incoming.aux && (Object.keys(incoming.aux).length > 0 || Object.keys(prevAux).length === 0)
    ? incoming.aux
    : prevAux;
  return {
    schema: USER_LEXICON_BACKUP_SCHEMA,
    version: 1,
    updatedAt: now,
    books: [...byId.values()].slice(0, MAX_BACKUP_BOOKS),
    aux,
    tombstones,
  };
}

function manifestPath(dir) {
  return join(dir, 'manifest.json');
}

function bookPath(dir, id) {
  return join(dir, 'books', backupBookFileName(id));
}

export async function readBackupManifest(dir = resolveLexiconBackupDir()) {
  const found = await readJsonWithBackup(manifestPath(dir), isManifestRecord);
  return found ? found.value : null;
}

export async function writeBackupManifest(body, dir = resolveLexiconBackupDir()) {
  const incoming = validateManifestPayload(body);
  const target = manifestPath(dir);
  return withFileLock(target, async () => {
    const existing = await readBackupManifest(dir);
    const merged = mergeBackupManifest(existing, incoming);
    const text = JSON.stringify(merged);
    if (Buffer.byteLength(text) > MAX_MANIFEST_BYTES) {
      throw new UserDataError(413, 'payload_too_large', '词典备份清单超出大小上限');
    }
    await atomicWriteFile(target, text);
    return merged;
  });
}

export async function readBackupBook(id, dir = resolveLexiconBackupDir()) {
  const target = bookPath(dir, id);
  const found = await readJsonWithBackup(target, (value) => isBookRecord(value) && value.id === id);
  return found;
}

export async function writeBackupBook(body, dir = resolveLexiconBackupDir()) {
  const book = validateBookPayload(body);
  const target = bookPath(dir, book.id);
  return withFileLock(target, async () => {
    const existing = await readBackupBook(book.id, dir);
    if (existing) {
      const prev = existing.value;
      const prevCount = Object.keys(prev.entries).length;
      if (prev.updatedAt > book.updatedAt) {
        throw new UserDataError(409, 'stale_snapshot', '备份中的该词典更新，已拒绝用旧版本覆盖');
      }
      if (book.entryCount === 0 && prevCount > 0) {
        throw new UserDataError(409, 'empty_snapshot_rejected', '已拒绝用空词典覆盖非空备份');
      }
    }
    const record = {
      schema: USER_LEXICON_BOOK_SCHEMA,
      id: book.id,
      updatedAt: book.updatedAt,
      entryCount: book.entryCount,
      entries: book.entries,
    };
    await atomicWriteFile(target, JSON.stringify(record));
    return { id: book.id, updatedAt: book.updatedAt, entryCount: book.entryCount };
  });
}

/**
 * Route handler for `/api/user-data/lexicon*`. Origin / Host / Content-Type checks already ran in
 * `validateProxyRequest`; the custom header additionally forces a CORS preflight for any
 * cross-origin script and cannot be produced by `<img>` / `<script>` / form submissions.
 * Returns false when the path is not owned by this module.
 */
export async function handleUserDataRequest(req, res, url) {
  const path = url.pathname;
  if (path !== '/api/user-data/lexicon' && path !== '/api/user-data/lexicon/book') return false;
  if (String(req.headers[USER_DATA_CLIENT_HEADER] || '') !== '1') {
    req.resume();
    sendError(res, 403, 'forbidden_origin', '缺少本机工作台用户数据请求标记');
    return true;
  }
  const method = String(req.method || 'GET').toUpperCase();
  const dir = resolveLexiconBackupDir();
  try {
    if (path === '/api/user-data/lexicon') {
      if (method === 'GET') {
        const manifest = await readBackupManifest(dir);
        sendJson(res, 200, { ok: true, manifest });
        return true;
      }
      if (method === 'PUT') {
        const body = await readJsonBody(req, MAX_MANIFEST_BYTES);
        const manifest = await writeBackupManifest(body, dir);
        sendJson(res, 200, { ok: true, manifest });
        return true;
      }
    } else {
      if (method === 'GET') {
        const id = url.searchParams.get('id') ?? '';
        if (!isValidBackupBookId(id)) {
          sendError(res, 400, 'validation_error', '词典 id 无效');
          return true;
        }
        const found = await readBackupBook(id, dir);
        if (!found) {
          sendError(res, 404, 'not_found', '备份中没有该词典');
          return true;
        }
        sendRawJson(res, 200, '{"ok":true,"book":' + found.text + '}');
        return true;
      }
      if (method === 'PUT') {
        const body = await readJsonBody(req, MAX_BOOK_BYTES);
        const saved = await writeBackupBook(body, dir);
        sendJson(res, 200, { ok: true, ...saved });
        return true;
      }
    }
    req.resume();
    res.setHeader('Allow', 'GET, PUT');
    sendError(res, 405, 'method_not_allowed', '该接口仅支持 GET 与 PUT');
    return true;
  } catch (error) {
    if (error instanceof UserDataError) {
      sendError(res, error.status, error.code, error.hint);
      return true;
    }
    sendError(res, 500, 'storage_failed', '词典备份读写失败');
    return true;
  }
}
