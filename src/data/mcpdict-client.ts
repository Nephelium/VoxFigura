import {
  DEFAULT_DICTIONARY_DIRECT_ALIASES,
  DEFAULT_HISTORICAL_CHINESE_ID,
  BUILTIN_KOREAN_ID,
  canonicalAliasKey,
  findAliasOwner,
  findManagedDictionary,
  matchSupersededBuiltinDialects,
  pinnedBuiltinDictIds,
  registerImportedDictionaryAliases,
  removeAliasesForDeletedDictionary,
  setDictionaryAliases,
  togglePinnedBuiltinDictionary,
} from './dictionary-registry';
import { personalEntryForReading } from './pronunciation-dictionaries';
import { exportRemoteMcpDictDialect } from './mcpdict-remote';
import {
  deleteUserLexiconBook,
  dictionaryPrefs,
  ensureUserLexiconBookLoaded,
  importUserLexiconBook,
  refreshUserLexiconBookEntries,
  updateDictionaryPrefs,
  updateUserLexiconBookMeta,
  userLexiconBooks,
  type LexiconLang,
  type UserLexiconBook,
  type UserLexiconEntry,
  type UserLexiconReadingMeta,
} from './user-lexicon';
import { MCPDICT_CLEANER_VERSION } from './mcpdict-cleaner';

export const MCPDICT_RELEASES_URL = 'https://github.com/osfans/MCPDict/releases/latest';
export const MCPDICT_REPO_URL = 'https://github.com/osfans/MCPDict';

export const MCPDICT_BYOD_NOTICE =
  '因版权与开源许可原因，VoxFigura 不支持内置《汉字音典》(osfans/MCPDict) 的任何方言或古音字表内容（零内置、不托管亦不代理下载），与 MCPDict 及各分表原著者无隶属关系。您可在浏览器中直接从官方 GitHub 仓库按点拉取并固定单张字表，或在桌面端/本地引擎只读挂载自行下载的 MCPDict.APK / mcpdict.db；固定副本仅保存在本机 IndexedDB 供个人学习研究，切勿对外再分发。';

export interface McpDictExtractState {
  state: 'idle' | 'extracting' | 'ready' | 'error';
  progress: number;
  message: string;
  error: string;
  warning?: string;
}

export interface McpDictStatus {
  ok: boolean;
  mounted: boolean;
  sourcePath: string;
  sourceKind: 'db' | 'apk' | '';
  dbPath: string;
  dialectCount: number;
  cacheDir: string;
  extraction: McpDictExtractState;
}

export interface McpDictDialectMeta {
  langKey: string;
  name: string;
  shortName: string;
  location: string;
  province: string;
  atlasPartition: string;
  partition: string;
  wordCount: number;
  toneSummary: string;
  sourceBook: string;
  reference: string;
  isHistorical: boolean;
  isMicro: boolean;
  isToneless?: boolean;
  synthTier: 'ipa_ready' | 'lookup_only';
  probeReason: string;
  duplicateBuiltinId?: string;
  duplicateKind?: 'exact' | 'upgrade' | 'complementary' | '';
}

export interface McpDictFacet {
  name: string;
  count: number;
}

export interface McpDictCatalogResponse {
  ok: boolean;
  total: number;
  facets: McpDictFacet[];
  items: McpDictDialectMeta[];
}

export interface McpDictReading {
  ipa: string;
  displayIpa?: string;
  raw: string;
  toneClass: string;
  toneName: string;
  variantTag: string;
  tags?: string[];
  gloss?: string;
  note: string;
}

export interface McpDictLookupItem extends McpDictDialectMeta {
  readings: McpDictReading[];
  rawCell: string;
}

export interface McpDictLookupResponse {
  ok: boolean;
  char: string;
  variants: string[];
  total: number;
  totalApproximate?: boolean;
  items: McpDictLookupItem[];
}

export interface McpDictExportReading {
  ipa: string;
  tags?: string[];
  note?: string;
}

export interface McpDictExportEntry {
  word: string;
  ipa: string;
  altIpas: string[];
  note: string;
  readings?: McpDictExportReading[];
}

export interface McpDictExportResponse {
  ok: boolean;
  dialect: McpDictDialectMeta;
  totalRows: number;
  validCount: number;
  skippedCount: number;
  cleanerVersion: number;
  entries: McpDictExportEntry[];
}

export interface McpDictPickFileResponse {
  ok: boolean;
  cancelled?: boolean;
  unsupported?: boolean;
  path?: string;
  hint?: string;
}

export interface McpDictDownloadCandidate {
  path: string;
  name: string;
  sizeBytes: number;
  mtimeMs: number;
  kind: 'apk' | 'db';
  exactMatch?: boolean;
}

export interface McpDictScanDownloadsResponse {
  ok: boolean;
  downloadsDir: string;
  candidates: McpDictDownloadCandidate[];
}

export function isStaticWebMode(): boolean {
  return typeof __APP_STATIC_WEB__ !== 'undefined' && Boolean(__APP_STATIC_WEB__);
}

function assertDesktopBridgeAvailable(): void {
  if (isStaticWebMode()) {
    throw new Error('纯网页端无法直接挂载本地 MCPDict.APK/DB，请在词典导入弹窗使用「汉字音典单方言表」或切换桌面端/本地引擎版。');
  }
}

function combineFetchSignal(signal?: AbortSignal, timeoutMs = 30_000): AbortSignal | undefined {
  const hasTimeout = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function';
  const timeoutSig = hasTimeout ? AbortSignal.timeout(timeoutMs) : undefined;
  if (signal && timeoutSig) {
    if (typeof AbortSignal.any === 'function') {
      return AbortSignal.any([signal, timeoutSig]);
    }
    return signal;
  }
  return signal ?? timeoutSig;
}

async function parseJsonResponse<T>(resp: Response): Promise<T> {
  let data: unknown;
  try {
    data = await resp.json();
  } catch {
    throw new Error(`本地汉字音典服务返回了无效响应 (${resp.status})`);
  }
  const obj = data as { ok?: boolean; hint?: string; error?: { hint?: string } };
  if (!resp.ok || obj?.ok === false) {
    throw new Error(obj?.hint || obj?.error?.hint || `本地汉字音典接口请求失败 (${resp.status})`);
  }
  return data as T;
}

export async function fetchMcpDictStatus(signal?: AbortSignal): Promise<McpDictStatus> {
  assertDesktopBridgeAvailable();
  const reqSignal = combineFetchSignal(signal, 15_000);
  const resp = await fetch('/api/lexicons/mcpdict/status', {
    cache: 'no-store',
    ...(reqSignal ? { signal: reqSignal } : {}),
  });
  return parseJsonResponse<McpDictStatus>(resp);
}

export async function pickLocalMcpDictFile(signal?: AbortSignal): Promise<McpDictPickFileResponse> {
  assertDesktopBridgeAvailable();
  const reqSignal = combineFetchSignal(signal, 120_000);
  const resp = await fetch('/api/lexicons/mcpdict/pick-file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
    ...(reqSignal ? { signal: reqSignal } : {}),
  });
  let data: McpDictPickFileResponse;
  try {
    data = (await resp.json()) as McpDictPickFileResponse;
  } catch {
    throw new Error(`打开文件选择器失败 (${resp.status})`);
  }
  if (!resp.ok) {
    throw new Error(data?.hint || `打开文件选择器失败 (${resp.status})`);
  }
  return data;
}

export async function scanDownloadsForMcpDict(filenameHint = '', signal?: AbortSignal): Promise<McpDictScanDownloadsResponse> {
  assertDesktopBridgeAvailable();
  const qs = new URLSearchParams();
  if (filenameHint.trim()) {
    qs.set('filename', filenameHint.trim());
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const reqSignal = combineFetchSignal(signal, 30_000);
  const resp = await fetch(`/api/lexicons/mcpdict/scan-downloads${suffix}`, {
    cache: 'no-store',
    ...(reqSignal ? { signal: reqSignal } : {}),
  });
  return parseJsonResponse<McpDictScanDownloadsResponse>(resp);
}

export async function mountMcpDictPath(rawPath: string, signal?: AbortSignal): Promise<{ status: number; data: McpDictStatus }> {
  assertDesktopBridgeAvailable();
  const reqSignal = combineFetchSignal(signal, 60_000);
  const resp = await fetch('/api/lexicons/mcpdict/mount', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: rawPath }),
    ...(reqSignal ? { signal: reqSignal } : {}),
  });
  const data = await parseJsonResponse<McpDictStatus>(resp);
  return { status: resp.status, data };
}

export async function unmountMcpDict(deleteCache = false, signal?: AbortSignal): Promise<McpDictStatus> {
  assertDesktopBridgeAvailable();
  const reqSignal = combineFetchSignal(signal, 20_000);
  const resp = await fetch('/api/lexicons/mcpdict/unmount', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deleteCache }),
    ...(reqSignal ? { signal: reqSignal } : {}),
  });
  return parseJsonResponse<McpDictStatus>(resp);
}

export async function fetchMcpDictCatalog(params: {
  groupBy?: 'province' | 'atlas' | 'yindian';
  region?: string;
  partition?: string;
  query?: string;
  ipaOnly?: boolean;
  historyOnly?: boolean;
  hideBuiltinDups?: boolean;
  langKeys?: string[];
  limit?: number;
  offset?: number;
  signal?: AbortSignal;
} = {}): Promise<McpDictCatalogResponse> {
  assertDesktopBridgeAvailable();
  const qs = new URLSearchParams();
  if (params.groupBy) qs.set('group_by', params.groupBy);
  if (params.region) qs.set('region', params.region);
  if (params.partition) qs.set('partition', params.partition);
  if (params.query) qs.set('query', params.query);
  qs.set('ipa_only', params.ipaOnly === false ? '0' : '1');
  if (params.historyOnly) qs.set('history_only', '1');
  if (params.hideBuiltinDups) qs.set('hide_builtin_dups', '1');
  if (params.langKeys !== undefined) qs.set('lang_keys', params.langKeys.join(','));
  if (params.limit !== undefined) qs.set('limit', String(params.limit));
  if (params.offset !== undefined) qs.set('offset', String(params.offset));
  const reqSignal = combineFetchSignal(params.signal, 30_000);
  const resp = await fetch(`/api/lexicons/mcpdict/catalog?${qs.toString()}`, {
    cache: 'no-store',
    ...(reqSignal ? { signal: reqSignal } : {}),
  });
  return parseJsonResponse<McpDictCatalogResponse>(resp);
}

export async function lookupMcpDictChar(params: {
  char: string;
  region?: string;
  partition?: string;
  query?: string;
  ipaOnly?: boolean;
  historyOnly?: boolean;
  hideBuiltinDups?: boolean;
  langKeys?: string[];
  limit?: number;
  offset?: number;
  signal?: AbortSignal;
}): Promise<McpDictLookupResponse> {
  assertDesktopBridgeAvailable();
  const qs = new URLSearchParams();
  qs.set('char', params.char);
  if (params.region) qs.set('region', params.region);
  if (params.partition) qs.set('partition', params.partition);
  if (params.query) qs.set('query', params.query);
  qs.set('ipa_only', params.ipaOnly === false ? '0' : '1');
  if (params.historyOnly) qs.set('history_only', '1');
  if (params.hideBuiltinDups) qs.set('hide_builtin_dups', '1');
  if (params.langKeys !== undefined) qs.set('lang_keys', params.langKeys.join(','));
  if (params.limit !== undefined) qs.set('limit', String(params.limit));
  if (params.offset !== undefined) qs.set('offset', String(params.offset));
  const reqSignal = combineFetchSignal(params.signal, 60_000);
  const resp = await fetch(`/api/lexicons/mcpdict/lookup?${qs.toString()}`, {
    cache: 'no-store',
    ...(reqSignal ? { signal: reqSignal } : {}),
  });
  return parseJsonResponse<McpDictLookupResponse>(resp);
}

export async function exportMcpDictDialect(langKey: string, signal?: AbortSignal): Promise<McpDictExportResponse> {
  assertDesktopBridgeAvailable();
  const reqSignal = combineFetchSignal(signal, 120_000);
  const resp = await fetch('/api/lexicons/mcpdict/export-dialect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ langKey }),
    ...(reqSignal ? { signal: reqSignal } : {}),
  });
  return parseJsonResponse<McpDictExportResponse>(resp);
}

export function findPinnedMcpDictBook(langKey: string): UserLexiconBook | undefined {
  return userLexiconBooks.value.find(
    (b) =>
      b.sourceMeta?.provider === 'mcpdict' &&
      b.sourceMeta.langId === langKey &&
      b.sourceMeta.pinned !== false,
  );
}

const inFlightPinOps = new Map<
  string,
  Promise<{
    book: UserLexiconBook;
    alreadyPinned: boolean;
    supersededNames: string[];
  }>
>();

export async function pinMcpDictDialect(
  langKey: string,
  options?: { source?: 'local' | 'remote'; signal?: AbortSignal },
): Promise<{
  book: UserLexiconBook;
  alreadyPinned: boolean;
  supersededNames: string[];
}> {
  const existing = findPinnedMcpDictBook(langKey);
  if (existing) {
    return { book: existing, alreadyPinned: true, supersededNames: [] };
  }

  const resolvedSource: 'local' | 'remote' = options?.source ?? (isStaticWebMode() ? 'remote' : 'local');
  const opKey = `${resolvedSource}:${langKey}`;
  const pending = inFlightPinOps.get(opKey);
  if (pending) {
    return pending;
  }

  const task = (async () => {
    const exported =
      resolvedSource === 'remote'
        ? await exportRemoteMcpDictDialect(langKey, options?.signal)
        : await exportMcpDictDialect(langKey, options?.signal);
    const sourceUrl = 'sourceUrl' in exported && typeof exported.sourceUrl === 'string' ? exported.sourceUrl : '';
    const raced = findPinnedMcpDictBook(langKey);
    if (raced) {
      return { book: raced, alreadyPinned: true, supersededNames: [] };
    }
    const dialect = exported.dialect;
    if (!exported.entries.length) {
      throw new Error(`「${dialect.name}」在音标清洗后没有可用于语音合成的条目（已跳过 ${exported.skippedCount} 条）。`);
    }

    const entryLang: LexiconLang = dialect.isHistorical ? 'ltc' : 'ipa';
  const entryMap: Record<string, UserLexiconEntry> = Object.create(null);
  for (const row of exported.entries) {
    const entry = personalEntryForReading(
      row.word,
      entryLang,
      row.ipa,
      {},
      undefined,
      row.note || undefined,
      row.altIpas?.length ? row.altIpas : undefined,
      row.readings?.length ? row.readings : undefined,
    );
    if (entry) {
      entryMap[entry.key] = entry;
    }
  }
  if (!Object.keys(entryMap).length) {
    throw new Error(`「${dialect.name}」中的音标均未通过本地合成音系校验。`);
  }

  const supersedesDictIds = matchSupersededBuiltinDialects(
    dialect.name,
    dialect.location,
    [dialect.shortName, dialect.langKey],
    dialect.duplicateBuiltinId ?? '',
  );

  // Build candidate `【...】` call aliases, reclaiming superseded built-in primary aliases first
  const candidates: string[] = [];
  const seenCandidateKeys = new Set<string>();
  const pushCandidate = (alias?: string): void => {
    const trimmed = alias?.trim();
    if (!trimmed) return;
    const key = canonicalAliasKey(trimmed);
    if (!key || seenCandidateKeys.has(key)) return;
    seenCandidateKeys.add(key);
    candidates.push(trimmed);
  };
  for (const sid of supersedesDictIds) {
    for (const alias of DEFAULT_DICTIONARY_DIRECT_ALIASES[sid] ?? []) {
      pushCandidate(alias);
    }
  }
  const cleanShort = dialect.shortName?.replace(/[（(][^）)]*[）)]/gu, '').trim();
  const cleanName = dialect.name?.replace(/[（(][^）)]*[）)]/gu, '').trim();
  for (const raw of [dialect.shortName, cleanShort, dialect.name, cleanName]) {
    pushCandidate(raw);
  }

  const chosenAliases: string[] = [];
  const reclaimAliases: string[] = [];
  for (const alias of candidates) {
    if (chosenAliases.length >= 4) break;
    const owner = findAliasOwner(alias);
    if (!owner) {
      chosenAliases.push(alias);
    } else if (owner.kind === 'dictionary' && supersedesDictIds.includes(owner.id)) {
      chosenAliases.push(alias);
      reclaimAliases.push(alias);
    }
  }
  if (!chosenAliases.length) {
    const fallback = `${cleanShort || cleanName || dialect.langKey}·音典`;
    if (!findAliasOwner(fallback)) {
      chosenAliases.push(fallback);
    }
  }

  const externalNotice = [
    MCPDICT_BYOD_NOTICE,
    dialect.sourceBook ? `字表来源：${dialect.sourceBook}` : '',
    dialect.reference ? `参考文献：${dialect.reference}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const supersededNames = supersedesDictIds
    .map((id) => findManagedDictionary(id)?.name ?? id)
    .filter(Boolean);

  const imported = importUserLexiconBook({
    name: dialect.name,
    baseDictionaryId: 'external:mcpdict',
    externalNotice,
    callAliases: chosenAliases,
    sourceMeta: {
      provider: 'mcpdict',
      langId: dialect.langKey,
      langName: dialect.name,
      shortName: dialect.shortName,
      region: dialect.location,
      partition: dialect.partition,
      atlasPartition: dialect.atlasPartition,
      toneSummary: dialect.toneSummary,
      sourceBook: dialect.sourceBook,
      reference: dialect.reference,
      pinned: true,
      userEdited: false,
      isHistorical: dialect.isHistorical,
      supersedesDictIds,
      synthTier: dialect.synthTier,
      isMicro: dialect.isMicro,
      cleanerVersion: exported.cleanerVersion,
      sourceOrigin: resolvedSource === 'remote' ? 'remote-repo' : 'local-apk',
      ...(sourceUrl ? { sourceUrl } : {}),
    },
    entries: entryMap,
  });

  if (!imported) {
    throw new Error('固定为本地词典失败，请检查浏览器存储或 IndexedDB 空间。');
  }

  if (reclaimAliases.length > 0) {
    setDictionaryAliases(imported.id, chosenAliases);
  } else {
    registerImportedDictionaryAliases(imported.id, chosenAliases);
  }

  // Migrate any active routing prefs / pinned built-ins away from superseded IDs so dropdowns never show blank "请选择"
  if (supersedesDictIds.length > 0) {
    const prefs = dictionaryPrefs.value;
    const patch: Partial<typeof prefs> = {};
    if (prefs.ltcDictionaryId && supersedesDictIds.includes(prefs.ltcDictionaryId)) {
      patch.ltcDictionaryId = imported.id;
    }
    if (prefs.dialectPackId && supersedesDictIds.includes(prefs.dialectPackId)) {
      patch.dialectPackId = imported.id;
    }
    if (prefs.zhDictionaryId && supersedesDictIds.includes(prefs.zhDictionaryId)) {
      patch.zhDictionaryId = imported.id;
    }
    if (prefs.yueDictionaryId && supersedesDictIds.includes(prefs.yueDictionaryId)) {
      patch.yueDictionaryId = imported.id;
    }
    if (Object.keys(patch).length > 0) {
      updateDictionaryPrefs(patch);
    }
    for (const sid of supersedesDictIds) {
      if (pinnedBuiltinDictIds.value.includes(sid)) {
        togglePinnedBuiltinDictionary(sid);
      }
    }
  }

    return {
      book: imported,
      alreadyPinned: false,
      supersededNames,
    };
  })();

  inFlightPinOps.set(opKey, task);
  try {
    return await task;
  } finally {
    inFlightPinOps.delete(opKey);
  }
}

export function mcpDictBookNeedsTagRefresh(book?: UserLexiconBook): boolean {
  if (!book || book.sourceMeta?.provider !== 'mcpdict' || !book.sourceMeta.langId) return false;
  return (book.sourceMeta.cleanerVersion ?? 0) < MCPDICT_CLEANER_VERSION;
}

/**
 * Re-fetch and refresh reading-layer tags (`readingMeta`) on an already-pinned MCPDict book
 * in place while preserving book ID, aliases, reading filter, and any user-authored prosody/entries.
 */
export async function refreshPinnedMcpDictBook(
  bookId: string,
  options?: { source?: 'local' | 'remote'; signal?: AbortSignal },
): Promise<{
  book: UserLexiconBook;
  taggedEntries: number;
  totalEntries: number;
}> {
  await ensureUserLexiconBookLoaded(bookId);
  const book = userLexiconBooks.value.find((b) => b.id === bookId);
  if (!book || book.sourceMeta?.provider !== 'mcpdict' || !book.sourceMeta.langId) {
    throw new Error('仅支持对已固定的《汉字音典》词典刷新读音层次标签。');
  }
  const langKey = book.sourceMeta.langId;
  const preferredSource: 'local' | 'remote' =
    options?.source ??
    (book.sourceMeta.sourceOrigin === 'local-apk' && !isStaticWebMode() ? 'local' : 'remote');

  let exported: McpDictExportResponse;
  let actualOrigin: 'local-apk' | 'remote-repo' = preferredSource === 'local' ? 'local-apk' : 'remote-repo';
  if (preferredSource === 'local') {
    try {
      exported = await exportMcpDictDialect(langKey, options?.signal);
    } catch {
      // Fallback to upstream repository when local APK/DB is not currently mounted.
      exported = await exportRemoteMcpDictDialect(langKey, options?.signal);
      actualOrigin = 'remote-repo';
    }
  } else {
    exported = await exportRemoteMcpDictDialect(langKey, options?.signal);
  }

  if (!exported.entries.length) {
    throw new Error(`「${book.name}」刷新后未获取到有效条目。`);
  }

  const entryLang: LexiconLang = exported.dialect.isHistorical ? 'ltc' : 'ipa';
  const nextEntries: Record<string, UserLexiconEntry> = { ...book.entries };
  let taggedEntries = 0;

  for (const row of exported.entries) {
    const readingsMeta: UserLexiconReadingMeta[] | undefined = row.readings?.length ? row.readings : undefined;
    if (readingsMeta?.some((r) => (r.tags?.length ?? 0) > 0)) {
      taggedEntries += 1;
    }
    const candidate = personalEntryForReading(
      row.word,
      entryLang,
      row.ipa,
      {},
      undefined,
      row.note || undefined,
      row.altIpas?.length ? row.altIpas : undefined,
      readingsMeta,
    );
    if (!candidate) continue;
    const prev = nextEntries[candidate.key];
    if (prev) {
      const hasCustomProsody = Boolean(
        prev.f0Contour?.length ||
        prev.pressure?.length ||
        prev.phonation?.length ||
        prev.segmentPoses?.length ||
        prev.entryProsody ||
        prev.segmentRatios?.length ||
        prev.preferredDurationMs,
      );
      if (hasCustomProsody || (book.sourceMeta.userEdited && prev.ipaJoined !== candidate.ipaJoined)) {
        nextEntries[candidate.key] = {
          ...prev,
          ...(readingsMeta ? { readingMeta: readingsMeta } : {}),
        };
      } else {
        nextEntries[candidate.key] = candidate;
      }
    } else {
      nextEntries[candidate.key] = candidate;
    }
  }

  const sourceUrl = 'sourceUrl' in exported && typeof exported.sourceUrl === 'string' ? exported.sourceUrl : book.sourceMeta.sourceUrl;
  const ok = refreshUserLexiconBookEntries(bookId, nextEntries, {
    ...book.sourceMeta,
    cleanerVersion: exported.cleanerVersion,
    sourceOrigin: actualOrigin,
    ...(sourceUrl ? { sourceUrl } : {}),
  });
  if (!ok) {
    throw new Error('刷新词典标签后写入本地存储失败。');
  }
  const updated = userLexiconBooks.value.find((b) => b.id === bookId) ?? book;
  return {
    book: updated,
    taggedEntries,
    totalEntries: Object.keys(nextEntries).length,
  };
}

export function unpinMcpDictDialect(
  bookId: string,
  mode: 'delete' | 'keep-personal',
): { ok: boolean; restoredIds: string[] } {
  const book = userLexiconBooks.value.find((b) => b.id === bookId);
  if (!book) return { ok: false, restoredIds: [] };
  const restoredIds = [...(book.sourceMeta?.supersedesDictIds ?? [])];

  if (mode === 'delete') {
    const deleted = deleteUserLexiconBook(bookId);
    if (!deleted) return { ok: false, restoredIds: [] };
    removeAliasesForDeletedDictionary(bookId);

    const prefs = dictionaryPrefs.value;
    const patch: Partial<typeof prefs> = {};
    if (prefs.zhDictionaryId === bookId) patch.zhDictionaryId = `mandarin:${prefs.zhStandard}`;
    if (prefs.enDictionaryId === bookId) patch.enDictionaryId = 'english';
    if (prefs.jaDictionaryId === bookId) patch.jaDictionaryId = 'japanese';
    if (prefs.koDictionaryId === bookId) patch.koDictionaryId = BUILTIN_KOREAN_ID;
    if (prefs.yueDictionaryId === bookId) patch.yueDictionaryId = '';
    if (prefs.ltcDictionaryId === bookId) patch.ltcDictionaryId = DEFAULT_HISTORICAL_CHINESE_ID;
    if (prefs.dialectPackId === bookId) patch.dialectPackId = '';
    if (Object.keys(patch).length > 0) {
      updateDictionaryPrefs(patch);
    }
    return { ok: true, restoredIds };
  }

  const updated = updateUserLexiconBookMeta(bookId, {
    sourceMeta: {
      ...(book.sourceMeta ?? { provider: 'mcpdict' }),
      provider: 'mcpdict',
      pinned: false,
      supersedesDictIds: [],
    },
  });
  return { ok: updated, restoredIds };
}
