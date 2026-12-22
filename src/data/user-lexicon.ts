/**
 * Persistent User Personal IPA Lexicon & Multi-Language Dictionary Preferences (T-33, T-45)
 *
 * Allows users to save adjusted IPA transcriptions, per-phoneme relative duration ratios,
 * preferred syllable duration, and custom 19-D vocal-tract poses for individual characters/words
 * across Chinese (`zh`), English (`en`), and Japanese (`ja`), and select independent dictionary
 * rules per language so Chinese mapping rules never confuse English or raw IPA inputs.
 */

import { computed, ref, shallowRef } from 'vue';
import {
  listHistoricalChineseCatalogEntries,
  mappingStandards,
  resolveLegacySiniticDialectId,
  siniticDialectFromDictId,
  zhScriptFallbackChars,
  zhScriptFallbackWords,
  type MappingStandard,
  type ReadingRow,
} from '@vocalcut/g2p';
import { normalizeJapaneseWord, normalizeKoreanWord } from '@vocalcut/g2p';
import { cloneCustomOcRules, ensureCustomOcRuleLexicon, sanitizeCustomOcRuleProfile, type CustomOcRuleProfile } from './custom-oc-rules';
import { idbDeleteBookEntries, idbLoadBookEntries, idbPutBookEntries, isIdbAvailable } from './user-lexicon-idb';
import type { TractPoseExtras } from './ptb-ipa-presets';
import {
  sanitizeF0Contour,
  sanitizePhonationPoints,
  sanitizePressureEnvelope,
  sanitizeSavedEntryProsody,
  sanitizeSavedPhonePoses,
  type SavedEntryProsody,
  type SavedF0Point,
  type SavedPhonationPoint,
  type SavedPressurePoint,
} from './lexicon-prosody';

import {
  filterReadingCandidates,
  readingLayerFilterSignature,
  sanitizeReadingLayerFilter,
  sanitizeReadingMetaList,
  type ReadingLayerFilter,
  type UserLexiconReadingMeta,
} from './reading-layer-filter';

export type { ReadingLayerFilter, UserLexiconReadingMeta };

export type LexiconLang = 'zh' | 'en' | 'ja' | 'ko' | 'yue' | 'ltc' | 'es' | 'ipa';

interface LexiconScope {
  standard?: string;
  syllableIndex?: number;
  syllableCount?: number;
}

export interface UserLexiconPhonePose {
  ipa: string;
  params19: number[];
  extras?: Partial<TractPoseExtras>;
  authored?: boolean;
}

export interface UserLexiconEntry extends LexiconScope {
  key: string;
  word: string;
  language: LexiconLang;
  /** Phoneme list for single-syllable (e.g. ['tɕʰ', 'w', 'ə', 'n']) or syllable IPA strings */
  ipaPhones: string[];
  /** Joined IPA string (including optional tone marks) for G2P review display */
  ipaJoined: string;
  /** Optional alternate IPA candidates for polyphonic characters/words */
  altIpas?: string[];
  /** Optional per-reading metadata (layer tags such as wen/bai/old/new + short gloss). */
  readingMeta?: UserLexiconReadingMeta[];
  toneLevels?: string;
  note?: string;
  /** Normalized per-segment duration ratios summing to 1.0 */
  segmentRatios?: number[];
  /** Preferred total syllable duration in ms (speech mode) */
  preferredDurationMs?: number;
  poseSetId?: string;
  segmentPoses?: UserLexiconPhonePose[];
  /** Relative F0 contour sampled across [0, 1] of this syllable when saved from synthesis */
  f0Contour?: SavedF0Point[];
  /** Reference speaker F0 (Hz) used when `f0Contour` was captured */
  f0RefHz?: number;
  /** Authored lung-pressure envelope (Pa) */
  pressure?: SavedPressurePoint[];
  /** Authored VoQS / phonation anchors */
  phonation?: SavedPhonationPoint[];
  /** Multi-syllable whole-entry prosody snapshot saved from synthesis page */
  entryProsody?: SavedEntryProsody;
  updatedAt: number;
}

export interface UserLexiconSourceMeta {
  provider: 'mcpdict' | 'byod';
  langId?: string;
  langName?: string;
  shortName?: string;
  region?: string;
  partition?: string;
  atlasPartition?: string;
  toneSummary?: string;
  sourceBook?: string;
  reference?: string;
  pinned?: boolean;
  userEdited?: boolean;
  isHistorical?: boolean;
  supersedesDictIds?: string[];
  synthTier?: 'ipa_ready' | 'lookup_only';
  isMicro?: boolean;
  cleanerVersion?: number;
  sourceOrigin?: 'local-apk' | 'remote-repo';
  sourceUrl?: string;
}

export interface UserLexiconBook {
  id: string;
  name: string;
  baseDictionaryId?: string;
  callAliases?: string[];
  externalNotice?: string;
  customOcRules?: CustomOcRuleProfile;
  entryCount?: number;
  sourceMeta?: UserLexiconSourceMeta;
  /** Optional persisted reading-layer filter policy (literary/colloquial, old/new, excluded tags). */
  readingFilter?: ReadingLayerFilter;
  storage?: 'local' | 'idb';
  /** Last local modification time (ms since epoch), used for backup conflict resolution. */
  updatedAt?: number;
  entries: Record<string, UserLexiconEntry>;
}

export interface MultiLangDictionaryPrefs {
  /** Chinese Hanzi mapping standard */
  zhStandard: MappingStandard;
  /** Optional explicit Chinese dictionary id (builtin mandarin / personal book / dialect id) */
  zhDictionaryId?: string;
  /** Prefer user personal lexicon for Chinese characters/words */
  zhUsePersonal: boolean;
  /** English dictionary mode */
  enMode: 'cmudict-personal' | 'cmudict-only';
  /** Optional explicit English dictionary id (`english` or a personal book id) */
  enDictionaryId?: string;
  /** Japanese dictionary mode */
  jaMode: 'standard-personal' | 'standard-only';
  /** Optional explicit Japanese dictionary id (`japanese` MFA, `kana` standard kana, or a personal book id) */
  jaDictionaryId?: string;
  /** Korean dictionary mode */
  koMode?: 'standard-personal' | 'standard-only';
  /** Optional explicit Korean dictionary id (`korean` MFA narrow IPA or a personal book id) */
  koDictionaryId?: string;
  /** Optional explicit Cantonese dictionary id ('' = built-in full Cantonese, `yue`, dialect id, or personal book id) */
  yueDictionaryId?: string;
  /** Default Middle Chinese (Qieyun / Guangyun) dictionary id (`builtin:ltc-*` or a personal book id) */
  ltcDictionaryId?: string;
  /** Optional global dialect pack id ('' = disabled, `yue`, or saved dialect id) */
  dialectPackId?: string;
  /** Active personal lexicon book id */
  activeBookId: string;
}

const STORAGE_LEXICON_KEY = 'vocalcut.userLexicon.v1';
const STORAGE_DICT_PREFS_KEY = 'vocalcut.dictPrefs.v1';
export const DEFAULT_USER_BOOK_ID = 'user-default';

const MCP_HISTORICAL_RE = /歷史|历史|上古|中古|近代|切韻|切韵|廣韻|广韵|韻圖|韵图|中原音韻|中原音韵|中唐|老國音|老国音|西儒耳目資/u;

export function isMcpDictBook(book?: Pick<UserLexiconBook, 'baseDictionaryId' | 'sourceMeta'>): boolean {
  return Boolean(book && (book.sourceMeta?.provider === 'mcpdict' || book.baseDictionaryId === 'external:mcpdict'));
}

export function isPinnedMcpDictBook(book?: Pick<UserLexiconBook, 'baseDictionaryId' | 'sourceMeta'>): boolean {
  return Boolean(book && book.sourceMeta?.provider === 'mcpdict' && book.sourceMeta.pinned !== false);
}

export function isMcpHistoricalBook(book?: Pick<UserLexiconBook, 'baseDictionaryId' | 'sourceMeta'>): boolean {
  if (!isMcpDictBook(book)) return false;
  if (book?.sourceMeta?.isHistorical) return true;
  return MCP_HISTORICAL_RE.test(`${book?.sourceMeta?.partition ?? ''} ${book?.sourceMeta?.langName ?? ''}`);
}

export function isCustomOcRuleBook(book?: Pick<UserLexiconBook, 'baseDictionaryId' | 'customOcRules'>): boolean {
  return Boolean(book && (book.baseDictionaryId === 'custom-oc-rules' || book.customOcRules));
}

export function isStandaloneHistoricalBook(
  book?: Pick<UserLexiconBook, 'baseDictionaryId' | 'sourceMeta' | 'customOcRules'>,
): boolean {
  return Boolean(
    book && (book.baseDictionaryId === 'external:ltc' || isCustomOcRuleBook(book) || isMcpHistoricalBook(book)),
  );
}

export function isStandaloneDialectBook(book?: Pick<UserLexiconBook, 'baseDictionaryId' | 'sourceMeta'>): boolean {
  return Boolean(
    book && (book.baseDictionaryId === 'external:sinitic' || (isMcpDictBook(book) && !isMcpHistoricalBook(book))),
  );
}

/** Standalone complete external/rule lexicons — never eligible as the global personal override notebook (`activeBookId`). */
export function isStandaloneExternalBook(
  book?: Pick<UserLexiconBook, 'baseDictionaryId' | 'sourceMeta' | 'customOcRules'>,
): boolean {
  return Boolean(
    book &&
      (isMcpDictBook(book) ||
        book.baseDictionaryId === 'external:ltc' ||
        book.baseDictionaryId === 'external:sinitic' ||
        isCustomOcRuleBook(book)),
  );
}

/** True only for editable personal override books eligible for `activeBookId` ("当前个人词典本" / "在用"). */
export function isPersonalOverrideBook(
  book?: Pick<UserLexiconBook, 'baseDictionaryId' | 'sourceMeta' | 'customOcRules'>,
): boolean {
  return Boolean(book && !isStandaloneExternalBook(book));
}

function normalizeWordKey(word: string, lang: LexiconLang): string {
  const clean = word.normalize('NFC').trim().replace(/\s+/gu, ' ');
  return `${lang}:${lang === 'en' || lang === 'es' || lang === 'yue' ? clean.toLowerCase() : clean}`;
}

export function detectWordLanguage(word: string): LexiconLang {
  const trimmed = word.trim();
  if (/^(?:\[.*\]|［.*］)$/u.test(trimmed)) return 'ipa';
  if (/[ぁ-ゖァ-ヶーゟヿ]/u.test(trimmed)) return 'ja';
  if (/[\uac00-\ud7a3]/u.test(trimmed)) return 'ko';
  if (/\p{Script=Latin}/u.test(trimmed)) return 'en';
  return 'zh';
}

function cleanLexiconWord(word: string, language: LexiconLang): string {
  return language === 'ipa' ? word.trim().replace(/^[\[［]|[\]］]$/gu, '').trim() : word.trim().replace(/^-|-$/gu, '').trim();
}

function scopedWordKey(key: string, scope: LexiconScope): string {
  if (scope.standard) return JSON.stringify([key, scope.standard]);
  if (scope.syllableIndex !== undefined) return JSON.stringify([key, scope.syllableIndex, scope.syllableCount]);
  return key;
}

export function userLexiconEntryKey(word: string, language: LexiconLang, scope: LexiconScope = {}): string {
  return scopedWordKey(normalizeWordKey(cleanLexiconWord(word, language), language), scope);
}

function usesPersonalLexicon(language: LexiconLang): boolean {
  const prefs = dictionaryPrefs.value;
  return (language !== 'zh' || prefs.zhUsePersonal)
    && (language !== 'en' || prefs.enMode !== 'cmudict-only')
    && (language !== 'ja' || prefs.jaMode !== 'standard-only')
    && (language !== 'ko' || prefs.koMode !== 'standard-only');
}

type LexiconReading = Pick<ReadingRow, 'word' | 'language' | 'sourceWord' | 'syllableIndex' | 'syllableCount'>;

export function userLexiconReadingTarget(reading: LexiconReading, standard?: string) {
  const language = reading.language ?? detectWordLanguage(reading.word);
  const sourceWord = (language === 'en' || language === 'ja' || language === 'ko') && reading.syllableIndex !== undefined && (reading.syllableCount ?? 0) > 1
    ? reading.sourceWord : undefined;
  const word = sourceWord || reading.word;
  return {
    word: language === 'ja'
      ? normalizeJapaneseWord(word) || word
      : language === 'ko'
        ? normalizeKoreanWord(word) || word
        : word,
    language,
    standard: (language === 'zh' || language === 'ltc' || language === 'ipa') ? standard : undefined,
    syllableIndex: sourceWord ? reading.syllableIndex : undefined,
    syllableCount: sourceWord ? reading.syllableCount : undefined,
  };
}

const IDB_OVERFLOW_JSON_CHARS = 450_000;
const IDB_FORCE_ENTRY_THRESHOLD = 200;
const MAX_LOADED_IDB_BOOKS = 8;
const unhydratedIdbBookIds = new Set<string>();
const preHydrationRemovedKeys = new Map<string, Set<string>>();
const preHydrationDirtyBookIds = new Set<string>();
const inFlightIdbLoads = new Map<string, Promise<boolean>>();
const loadedIdbLruOrder: string[] = [];
let uiSelectedLexiconBookId = '';
export const userLexiconRevision = ref(0);
export const userLexiconStorageError = ref<string | null>(null);
let storageErrorHandler: ((message: string) => void) | null = null;

export type UserLexiconPersistKind = 'books' | 'prefs';
const persistListeners = new Set<(kind: UserLexiconPersistKind) => void>();

/** Subscribe to successful lexicon / dictionary-preference writes (used by the on-disk backup). */
export function onUserLexiconPersisted(listener: (kind: UserLexiconPersistKind) => void): () => void {
  persistListeners.add(listener);
  return () => {
    persistListeners.delete(listener);
  };
}

function emitUserLexiconPersisted(kind: UserLexiconPersistKind): void {
  for (const listener of persistListeners) {
    try {
      listener(kind);
    } catch {
      // Listener failures must never break local persistence.
    }
  }
}

function sanitizeSourceMeta(raw: unknown): UserLexiconSourceMeta | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const provider = r.provider === 'mcpdict' || r.provider === 'byod' ? r.provider : undefined;
  if (!provider) return undefined;
  const str = (k: string) => (typeof r[k] === 'string' && r[k] ? (r[k] as string).trim() : undefined);
  const supersedes = Array.isArray(r.supersedesDictIds)
    ? r.supersedesDictIds.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : undefined;
  return {
    provider,
    ...(str('langId') ? { langId: str('langId') } : {}),
    ...(str('langName') ? { langName: str('langName') } : {}),
    ...(str('shortName') ? { shortName: str('shortName') } : {}),
    ...(str('region') ? { region: str('region') } : {}),
    ...(str('partition') ? { partition: str('partition') } : {}),
    ...(str('atlasPartition') ? { atlasPartition: str('atlasPartition') } : {}),
    ...(str('toneSummary') ? { toneSummary: str('toneSummary') } : {}),
    ...(str('sourceBook') ? { sourceBook: str('sourceBook') } : {}),
    ...(str('reference') ? { reference: str('reference') } : {}),
    ...(typeof r.pinned === 'boolean' ? { pinned: r.pinned } : {}),
    ...(typeof r.userEdited === 'boolean' ? { userEdited: r.userEdited } : {}),
    ...(typeof r.isHistorical === 'boolean' ? { isHistorical: r.isHistorical } : {}),
    ...(supersedes?.length ? { supersedesDictIds: supersedes } : {}),
    ...(r.synthTier === 'ipa_ready' || r.synthTier === 'lookup_only' ? { synthTier: r.synthTier } : {}),
    ...(typeof r.isMicro === 'boolean' ? { isMicro: r.isMicro } : {}),
    ...(typeof r.cleanerVersion === 'number' && Number.isFinite(r.cleanerVersion) ? { cleanerVersion: r.cleanerVersion } : {}),
    ...(r.sourceOrigin === 'local-apk' || r.sourceOrigin === 'remote-repo' ? { sourceOrigin: r.sourceOrigin } : {}),
    ...(str('sourceUrl') ? { sourceUrl: str('sourceUrl') } : {}),
  };
}

export function userLexiconBookEntryCount(book: Pick<UserLexiconBook, 'entries' | 'entryCount' | 'storage'> | undefined): number {
  if (!book) return 0;
  const liveCount = Object.keys(book.entries ?? {}).length;
  if (liveCount > 0) return liveCount;
  if (typeof book.entryCount === 'number' && Number.isFinite(book.entryCount) && book.entryCount >= 0) {
    return book.entryCount;
  }
  return 0;
}

export function setUiSelectedLexiconBookId(bookId: string): void {
  uiSelectedLexiconBookId = bookId || '';
}

export function isUserLexiconBookLoaded(bookId: string): boolean {
  const book = userLexiconBooks.value.find((b) => b.id === bookId);
  if (!book) return false;
  if (book.storage !== 'idb') return true;
  return !unhydratedIdbBookIds.has(bookId);
}

export function setUserLexiconStorageErrorHandler(handler: ((message: string) => void) | null): void {
  storageErrorHandler = handler;
}

function reportUserLexiconStorageError(action: string, detail?: string): void {
  const message = detail ? `${action}：${detail}` : action;
  userLexiconStorageError.value = message;
  console.warn(`[user-lexicon] ${message}`);
  storageErrorHandler?.(message);
}

function loadStoredBooks(): UserLexiconBook[] {
  const fallback: UserLexiconBook[] = [
    { id: DEFAULT_USER_BOOK_ID, name: '我的自定义词典', entries: {} },
  ];
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(STORAGE_LEXICON_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as UserLexiconBook[];
    if (!Array.isArray(parsed) || parsed.length === 0) return fallback;
    const valid = parsed.filter((b) => b && typeof b.id === 'string' && typeof b.name === 'string' && b.entries && typeof b.entries === 'object');
    for (const b of valid) {
      if (b.storage === 'idb') {
        unhydratedIdbBookIds.add(b.id);
      }
      if (b.baseDictionaryId?.startsWith('builtin:dia-') && !siniticDialectFromDictId(b.baseDictionaryId)) {
        const migrated = resolveLegacySiniticDialectId(b.baseDictionaryId);
        b.baseDictionaryId = migrated ? `builtin:dia-${migrated}` : 'external:sinitic';
      }
      if (b.sourceMeta) {
        const cleanMeta = sanitizeSourceMeta(b.sourceMeta);
        if (cleanMeta) b.sourceMeta = cleanMeta;
        else delete b.sourceMeta;
      }
      if (b.updatedAt !== undefined && (typeof b.updatedAt !== 'number' || !Number.isFinite(b.updatedAt) || b.updatedAt < 0)) {
        delete b.updatedAt;
      }
      if (typeof b.entryCount !== 'number' || !Number.isFinite(b.entryCount)) {
        const live = Object.keys(b.entries).length;
        if (live > 0 || b.storage !== 'idb') b.entryCount = live;
      }
      if (b.customOcRules) {
        const clean = sanitizeCustomOcRuleProfile(b.customOcRules);
        if (clean) b.customOcRules = clean;
        else delete b.customOcRules;
      }
      if (b.readingFilter) {
        const cleanFilter = sanitizeReadingLayerFilter(b.readingFilter);
        if (cleanFilter) b.readingFilter = cleanFilter;
        else delete b.readingFilter;
      }
    }
    if (valid.length === 0) return fallback;
    if (!valid.some(isPersonalOverrideBook)) {
      const defId = valid.some((b) => b.id === DEFAULT_USER_BOOK_ID)
        ? `${DEFAULT_USER_BOOK_ID}_local`
        : DEFAULT_USER_BOOK_ID;
      valid.unshift({ id: defId, name: '我的自定义词典', entries: {} });
    }
    return valid;
  } catch {
    return fallback;
  }
}

function resolveOverrideBookId(books: readonly UserLexiconBook[], candidate?: string): string {
  if (candidate) {
    const exact = books.find((b) => b.id === candidate && isPersonalOverrideBook(b));
    if (exact) return exact.id;
  }
  return books.find(isPersonalOverrideBook)?.id ?? DEFAULT_USER_BOOK_ID;
}

function migrateLegacyDialectPrefId(rawId: unknown): string {
  if (typeof rawId !== 'string' || !rawId) return '';
  if (rawId.startsWith('builtin:dia-') && !siniticDialectFromDictId(rawId)) {
    const resolved = resolveLegacySiniticDialectId(rawId);
    return resolved ? `builtin:dia-${resolved}` : '';
  }
  return rawId;
}

function loadDictPrefs(books: readonly UserLexiconBook[]): { prefs: MultiLangDictionaryPrefs; healed: boolean } {
  const defaultOverrideId = resolveOverrideBookId(books);
  const defaults: MultiLangDictionaryPrefs = {
    zhStandard: 'UntPhesoca宽',
    zhDictionaryId: 'mandarin:UntPhesoca宽',
    zhUsePersonal: true,
    enMode: 'cmudict-personal',
    enDictionaryId: 'english',
    jaMode: 'standard-personal',
    jaDictionaryId: 'japanese',
    koMode: 'standard-personal',
    koDictionaryId: 'korean',
    yueDictionaryId: '',
    ltcDictionaryId: 'builtin:ltc-unt',
    dialectPackId: '',
    activeBookId: defaultOverrideId,
  };
  if (typeof localStorage === 'undefined') return { prefs: defaults, healed: false };
  try {
    const raw = localStorage.getItem(STORAGE_DICT_PREFS_KEY);
    if (!raw) return { prefs: defaults, healed: false };
    const parsed = JSON.parse(raw) as Partial<MultiLangDictionaryPrefs> & { defaultVersion?: number };
    const migratedZh =
      (parsed.defaultVersion ?? 0) < 2 && parsed.zhStandard === 'Standard Chinese (Beijing)'
        ? defaults.zhStandard
        : (parsed.zhStandard ?? defaults.zhStandard);
    const zhStandard = mappingStandards.includes(migratedZh) ? migratedZh : defaults.zhStandard;
    const rawActive = typeof parsed.activeBookId === 'string' && parsed.activeBookId ? parsed.activeBookId : defaultOverrideId;
    const activeBookId = resolveOverrideBookId(books, rawActive);
    const rawDialect = typeof parsed.dialectPackId === 'string' ? parsed.dialectPackId : '';
    const dialectPackId = migrateLegacyDialectPrefId(rawDialect);
    const healed = activeBookId !== rawActive || dialectPackId !== rawDialect;
    return {
      prefs: {
        zhStandard,
        zhDictionaryId: typeof parsed.zhDictionaryId === 'string' && parsed.zhDictionaryId
          ? parsed.zhDictionaryId
          : `mandarin:${zhStandard}`,
        zhUsePersonal: parsed.zhUsePersonal ?? true,
        enMode: parsed.enMode === 'cmudict-only' ? 'cmudict-only' : 'cmudict-personal',
        enDictionaryId: typeof parsed.enDictionaryId === 'string' && parsed.enDictionaryId ? parsed.enDictionaryId : 'english',
        jaMode: parsed.jaMode === 'standard-only' ? 'standard-only' : 'standard-personal',
        jaDictionaryId: typeof parsed.jaDictionaryId === 'string' && parsed.jaDictionaryId ? parsed.jaDictionaryId : 'japanese',
        koMode: parsed.koMode === 'standard-only' ? 'standard-only' : 'standard-personal',
        koDictionaryId: typeof parsed.koDictionaryId === 'string' && parsed.koDictionaryId ? parsed.koDictionaryId : 'korean',
        yueDictionaryId: typeof parsed.yueDictionaryId === 'string' ? parsed.yueDictionaryId : '',
        ltcDictionaryId: typeof parsed.ltcDictionaryId === 'string' && parsed.ltcDictionaryId
          ? parsed.ltcDictionaryId
          : defaults.ltcDictionaryId,
        dialectPackId,
        activeBookId,
      },
      healed,
    };
  } catch {
    return { prefs: defaults, healed: false };
  }
}

const initialStoredBooks = loadStoredBooks();
const initialPrefsResult = loadDictPrefs(initialStoredBooks);
export const userLexiconBooks = shallowRef<UserLexiconBook[]>(initialStoredBooks);
export const dictionaryPrefs = ref<MultiLangDictionaryPrefs>(initialPrefsResult.prefs);
export const personalOverrideBooks = computed<UserLexiconBook[]>(() =>
  userLexiconBooks.value.filter(isPersonalOverrideBook),
);
export const pinnedMcpDictBooks = computed<UserLexiconBook[]>(() =>
  userLexiconBooks.value.filter(isPinnedMcpDictBook),
);
if (initialPrefsResult.healed && typeof localStorage !== 'undefined') {
  try {
    localStorage.setItem(STORAGE_DICT_PREFS_KEY, JSON.stringify({ ...initialPrefsResult.prefs, defaultVersion: 3 }));
  } catch {
    // ignore storage quota error
  }
}

function touchLoadedIdbBook(bookId: string): void {
  const idx = loadedIdbLruOrder.indexOf(bookId);
  if (idx >= 0) loadedIdbLruOrder.splice(idx, 1);
  loadedIdbLruOrder.push(bookId);
}

function activePinnedBookIds(): Set<string> {
  const prefs = dictionaryPrefs.value;
  const set = new Set<string>();
  const add = (id?: string) => {
    if (!id) return;
    set.add(id.startsWith('book:') ? id.slice(5) : id);
  };
  add(prefs.activeBookId);
  add(prefs.zhDictionaryId);
  add(prefs.enDictionaryId);
  add(prefs.jaDictionaryId);
  add(prefs.koDictionaryId);
  add(prefs.yueDictionaryId);
  add(prefs.ltcDictionaryId);
  add(prefs.dialectPackId);
  if (uiSelectedLexiconBookId) set.add(uiSelectedLexiconBookId);
  return set;
}

function evictOverflowIdbBooks(books: UserLexiconBook[]): UserLexiconBook[] {
  const pinned = activePinnedBookIds();
  let loadedIdbCount = books.filter(
    (b) => b.storage === 'idb' && !unhydratedIdbBookIds.has(b.id),
  ).length;
  if (loadedIdbCount <= MAX_LOADED_IDB_BOOKS) return books;

  const toEvict = new Set<string>();
  for (let i = 0; i < loadedIdbLruOrder.length && loadedIdbCount > MAX_LOADED_IDB_BOOKS; i++) {
    const candidateId = loadedIdbLruOrder[i];
    if (pinned.has(candidateId) || preHydrationDirtyBookIds.has(candidateId)) continue;
    const candidate = books.find((b) => b.id === candidateId);
    if (!candidate || candidate.storage !== 'idb' || unhydratedIdbBookIds.has(candidateId)) continue;
    toEvict.add(candidateId);
    loadedIdbCount--;
  }
  if (toEvict.size === 0) return books;
  for (const id of toEvict) {
    unhydratedIdbBookIds.add(id);
    const idx = loadedIdbLruOrder.indexOf(id);
    if (idx >= 0) loadedIdbLruOrder.splice(idx, 1);
  }
  return books.map((b) =>
    toEvict.has(b.id)
      ? {
          ...b,
          entryCount: userLexiconBookEntryCount(b),
          entries: {},
        }
      : b,
  );
}

export function ensureUserLexiconBookLoaded(bookId: string): Promise<boolean> {
  if (!bookId) return Promise.resolve(false);
  const existing = userLexiconBooks.value.find((b) => b.id === bookId);
  if (!existing) return Promise.resolve(false);
  if (existing.storage !== 'idb' || !unhydratedIdbBookIds.has(bookId)) {
    if (existing.storage === 'idb') touchLoadedIdbBook(bookId);
    return Promise.resolve(true);
  }
  if (typeof window === 'undefined' || !isIdbAvailable()) {
    return Promise.resolve(false);
  }
  const inflight = inFlightIdbLoads.get(bookId);
  if (inflight) return inflight;

  const promise = (async (): Promise<boolean> => {
    let idbEntries: Record<string, UserLexiconEntry> | null;
    try {
      idbEntries = await idbLoadBookEntries(bookId);
    } catch (err) {
      reportUserLexiconStorageError('IndexedDB 词典读取失败', err instanceof Error ? err.message : undefined);
      return false;
    }

    const currentBook = userLexiconBooks.value.find((b) => b.id === bookId);
    if (!currentBook) {
      unhydratedIdbBookIds.delete(bookId);
      preHydrationRemovedKeys.delete(bookId);
      preHydrationDirtyBookIds.delete(bookId);
      return false;
    }

    unhydratedIdbBookIds.delete(bookId);
    const removedKeys = preHydrationRemovedKeys.get(bookId);
    preHydrationRemovedKeys.delete(bookId);
    const wasDirtyBeforeHydration = preHydrationDirtyBookIds.delete(bookId);

    const mergedEntries: Record<string, UserLexiconEntry> = idbEntries
      ? { ...idbEntries }
      : { ...currentBook.entries };
    if (removedKeys) {
      for (const key of removedKeys) {
        delete mergedEntries[key];
      }
    }
    if (idbEntries) {
      Object.assign(mergedEntries, currentBook.entries);
    }

    touchLoadedIdbBook(bookId);
    const nextCount = Object.keys(mergedEntries).length;
    let nextBooks = userLexiconBooks.value.map((book) =>
      book.id === bookId
        ? {
            ...book,
            storage: 'idb' as const,
            entryCount: nextCount,
            entries: mergedEntries,
          }
        : book,
    );
    nextBooks = evictOverflowIdbBooks(nextBooks);
    userLexiconBooks.value = nextBooks;
    userLexiconRevision.value++;

    if (wasDirtyBeforeHydration) {
      void idbPutBookEntries(bookId, mergedEntries).then((res) => {
        if (!res.ok) {
          reportUserLexiconStorageError('IndexedDB 词典同步失败', res.error);
        }
      });
    }
    return true;
  })().finally(() => {
    if (inFlightIdbLoads.get(bookId) === promise) {
      inFlightIdbLoads.delete(bookId);
    }
  });

  inFlightIdbLoads.set(bookId, promise);
  return promise;
}

function hydrateActiveIdbBooks(): void {
  if (typeof window === 'undefined' || !isIdbAvailable() || unhydratedIdbBookIds.size === 0) return;
  for (const id of activePinnedBookIds()) {
    if (unhydratedIdbBookIds.has(id)) {
      void ensureUserLexiconBookLoaded(id);
    }
  }
}

hydrateActiveIdbBooks();

function compactBooksForLocalStorage(books: readonly UserLexiconBook[]): UserLexiconBook[] {
  return books.map((book) =>
    book.storage === 'idb'
      ? {
          ...book,
          storage: 'idb',
          entryCount: userLexiconBookEntryCount(book),
          entries: {},
        }
      : {
          ...book,
          entryCount: Object.keys(book.entries).length,
        },
  );
}

function shouldForceIdbStorage(book: UserLexiconBook): boolean {
  if (!isIdbAvailable()) return false;
  if (book.storage === 'idb') return true;
  if (book.baseDictionaryId?.startsWith('external:')) return true;
  if (book.sourceMeta?.provider === 'mcpdict') return true;
  if (Object.keys(book.entries).length > IDB_FORCE_ENTRY_THRESHOLD) return true;
  return JSON.stringify(book.entries).length > IDB_OVERFLOW_JSON_CHARS;
}

/**
 * Stamp `updatedAt` on books whose object identity changed in this write. Callers update books
 * immutably, so an unchanged reference means unchanged content. `preserveStampIds` keeps the
 * incoming stamp (used when applying a restored backup copy).
 */
function stampChangedBooks(books: UserLexiconBook[], preserveStampIds?: ReadonlySet<string>): UserLexiconBook[] {
  const prevById = new Map(userLexiconBooks.value.map((b) => [b.id, b] as const));
  const now = Date.now();
  return books.map((b) => {
    const prev = prevById.get(b.id);
    if (prev === b || preserveStampIds?.has(b.id)) return b;
    const needsStamp = prev ? b.updatedAt === prev.updatedAt : typeof b.updatedAt !== 'number';
    if (!needsStamp) return b;
    return { ...b, updatedAt: Math.max(now, (prev?.updatedAt ?? 0) + 1) };
  });
}

function writeBooks(
  books: UserLexiconBook[],
  dirtyEntryBookIds?: ReadonlySet<string>,
  preserveStampIds?: ReadonlySet<string>,
): boolean {
  const prevStorageById = new Map(userLexiconBooks.value.map((b) => [b.id, b.storage] as const));
  const dirtyIdbIds = new Set<string>(dirtyEntryBookIds ?? []);

  let nextBooks: UserLexiconBook[] = stampChangedBooks(books, preserveStampIds).map((b) => {
    const count = unhydratedIdbBookIds.has(b.id)
      ? userLexiconBookEntryCount(b)
      : Object.keys(b.entries).length;
    if (b.storage === 'idb') {
      return b.entryCount === count ? b : { ...b, entryCount: count };
    }
    if (shouldForceIdbStorage(b)) {
      dirtyIdbIds.add(b.id);
      return { ...b, storage: 'idb', entryCount: count };
    }
    return b.entryCount === count ? b : { ...b, entryCount: count };
  });

  if (typeof localStorage !== 'undefined') {
    let serialized = '';
    try {
      serialized = JSON.stringify(compactBooksForLocalStorage(nextBooks));
      localStorage.setItem(STORAGE_LEXICON_KEY, serialized);
    } catch {
      if (!isIdbAvailable()) {
        reportUserLexiconStorageError('本地存储空间已满且 IndexedDB 不可用');
        return false;
      }
      // QuotaExceededError: demote largest non-empty inline books to IndexedDB and retry
      const ranked = nextBooks
        .map((b, idx) => ({ idx, size: b.storage === 'idb' ? 0 : JSON.stringify(b.entries).length }))
        .filter((x) => x.size > 0)
        .sort((a, b) => b.size - a.size);
      let stored = false;
      for (const item of ranked) {
        const demoted = {
          ...nextBooks[item.idx],
          storage: 'idb' as const,
          entryCount: Object.keys(nextBooks[item.idx].entries).length,
        };
        nextBooks[item.idx] = demoted;
        dirtyIdbIds.add(demoted.id);
        try {
          serialized = JSON.stringify(compactBooksForLocalStorage(nextBooks));
          localStorage.setItem(STORAGE_LEXICON_KEY, serialized);
          stored = true;
          break;
        } catch {
          // Demote next largest book
        }
      }
      if (!stored) {
        reportUserLexiconStorageError('本地存储空间不足，词典保存失败');
        return false;
      }
    }
  }

  for (const book of nextBooks) {
    if (book.storage !== 'idb') continue;
    const becameIdb = prevStorageById.get(book.id) !== 'idb';
    if (!dirtyIdbIds.has(book.id) && !becameIdb) continue;
    if (unhydratedIdbBookIds.has(book.id)) {
      preHydrationDirtyBookIds.add(book.id);
      continue;
    }
    touchLoadedIdbBook(book.id);
    void idbPutBookEntries(book.id, book.entries).then((res) => {
      if (!res.ok) {
        reportUserLexiconStorageError('IndexedDB 词典保存失败（可能是存储配额已满）', res.error);
      }
    });
  }
  nextBooks = evictOverflowIdbBooks(nextBooks);
  userLexiconBooks.value = nextBooks;
  userLexiconRevision.value++;
  emitUserLexiconPersisted('books');
  return true;
}

function persistDictPrefs(): void {
  try {
    localStorage.setItem(STORAGE_DICT_PREFS_KEY, JSON.stringify({ ...dictionaryPrefs.value, defaultVersion: 3 }));
    emitUserLexiconPersisted('prefs');
  } catch {
    // ignore storage quota error
  }
}

/** Re-read dictionary preferences from localStorage (after a backup restore wrote the key). */
export function reloadDictionaryPrefsFromStorage(): void {
  dictionaryPrefs.value = loadDictPrefs(userLexiconBooks.value).prefs;
  hydrateActiveIdbBooks();
}

/**
 * Full entries of one book for the on-disk backup, without disturbing the hydration state machine:
 * loaded books are read from memory, untouched IndexedDB books straight from IndexedDB, and books
 * with edits queued before hydration are hydrated first so the queued edits are included.
 * Returns null when the entries cannot be determined.
 */
export async function readUserLexiconBookEntriesForBackup(bookId: string): Promise<Record<string, UserLexiconEntry> | null> {
  const book = userLexiconBooks.value.find((b) => b.id === bookId);
  if (!book) return null;
  if (book.storage !== 'idb' || !unhydratedIdbBookIds.has(bookId)) return book.entries;
  if (preHydrationDirtyBookIds.has(bookId) || inFlightIdbLoads.has(bookId)) {
    const loaded = await ensureUserLexiconBookLoaded(bookId);
    const current = userLexiconBooks.value.find((b) => b.id === bookId);
    if (loaded && current && !unhydratedIdbBookIds.has(bookId)) return current.entries;
    if (!current || preHydrationDirtyBookIds.has(bookId)) return null;
  }
  if (!isIdbAvailable()) return null;
  try {
    const stored = await idbLoadBookEntries(bookId);
    if (stored) return stored;
    const current = userLexiconBooks.value.find((b) => b.id === bookId);
    return current && userLexiconBookEntryCount(current) === 0 ? {} : null;
  } catch {
    return null;
  }
}

function isLexiconBookContentEmpty(book: Pick<UserLexiconBook, 'entries' | 'entryCount' | 'storage' | 'customOcRules'>): boolean {
  return userLexiconBookEntryCount(book) === 0 && !book.customOcRules;
}

/**
 * Conflict rule shared by restore and backup: the remote copy replaces the local one when it is
 * strictly newer, or equally old while the local copy is empty. An empty copy never replaces a
 * non-empty one.
 */
export function restoredBookShouldReplace(
  local: Pick<UserLexiconBook, 'entries' | 'entryCount' | 'storage' | 'customOcRules' | 'updatedAt'> | undefined,
  remote: Pick<UserLexiconBook, 'entries' | 'entryCount' | 'storage' | 'customOcRules' | 'updatedAt'>,
): boolean {
  if (!local) return true;
  const remoteEmpty = isLexiconBookContentEmpty(remote);
  const localEmpty = isLexiconBookContentEmpty(local);
  if (remoteEmpty && !localEmpty) return false;
  const localStamp = local.updatedAt ?? 0;
  const remoteStamp = remote.updatedAt ?? 0;
  if (remoteStamp > localStamp) return true;
  return remoteStamp === localStamp && localEmpty && !remoteEmpty;
}

/**
 * Apply one book restored from the on-disk backup through the regular `writeBooks` path.
 * Local books that are newer (or non-empty while the backup is empty) are kept; books only present
 * locally are never touched. Returns true when the local copy was replaced or added.
 */
export async function applyRestoredUserLexiconBook(remote: UserLexiconBook): Promise<boolean> {
  if (!remote || typeof remote.id !== 'string' || !remote.id || typeof remote.name !== 'string') return false;
  const entries = sanitizeUserLexiconEntriesRecord(remote.entries, true);
  if (!entries) return false;
  const inflight = inFlightIdbLoads.get(remote.id);
  if (inflight) await inflight.catch(() => false);

  const legacyLocal = userLexiconBooks.value.find((b) => b.id === remote.id);
  if (legacyLocal && typeof legacyLocal.updatedAt !== 'number' && !isLexiconBookContentEmpty(legacyLocal)) {
    // Books written before backups existed carry no timestamp, so neither side is provably newer.
    // Merge per entry (newer entry `updatedAt` wins) instead of discarding either copy; the result
    // is stamped now so the next backup push uploads the union.
    if (unhydratedIdbBookIds.has(legacyLocal.id) && !(await ensureUserLexiconBookLoaded(legacyLocal.id))) return false;
    const current = userLexiconBooks.value.find((b) => b.id === remote.id);
    if (!current || typeof current.updatedAt === 'number') return false;
    const merged: Record<string, UserLexiconEntry> = { ...entries };
    for (const [key, entry] of Object.entries(current.entries)) {
      const other = merged[key];
      if (!other || (entry.updatedAt ?? 0) >= (other.updatedAt ?? 0)) merged[key] = entry;
    }
    const added = Object.keys(merged).length - Object.keys(current.entries).length;
    const changedEntries = added > 0 || Object.keys(merged).some((key) => merged[key] !== current.entries[key]);
    // Always write (and thereby stamp) so the legacy copy leaves the "unknown age" state and the
    // union reaches the backup even when the local copy already contained every remote entry.
    const written = writeBooks(
      userLexiconBooks.value.map((b) => (b.id === current.id ? { ...current, entryCount: Object.keys(merged).length, entries: merged } : b)),
      new Set([current.id]),
    );
    return written && changedEntries;
  }

  const local = userLexiconBooks.value.find((b) => b.id === remote.id);
  const rules = remote.customOcRules !== undefined ? sanitizeCustomOcRuleProfile(remote.customOcRules) : undefined;
  const sourceMeta = remote.sourceMeta !== undefined ? sanitizeSourceMeta(remote.sourceMeta) : undefined;
  const readingFilter = remote.readingFilter !== undefined ? sanitizeReadingLayerFilter(remote.readingFilter) : undefined;
  const entryCount = Object.keys(entries).length;
  const stamp = typeof remote.updatedAt === 'number' && Number.isFinite(remote.updatedAt) && remote.updatedAt >= 0
    ? remote.updatedAt
    : 0;
  const restored: UserLexiconBook = {
    id: remote.id,
    name: remote.name.trim() || remote.id,
    ...(typeof remote.baseDictionaryId === 'string' ? { baseDictionaryId: remote.baseDictionaryId } : {}),
    ...(Array.isArray(remote.callAliases) && remote.callAliases.every((a) => typeof a === 'string')
      ? { callAliases: remote.callAliases.filter((a) => a.trim().length > 0) }
      : {}),
    ...(typeof remote.externalNotice === 'string' && remote.externalNotice.trim()
      ? { externalNotice: remote.externalNotice.trim() }
      : {}),
    ...(rules ? { customOcRules: rules } : {}),
    ...(sourceMeta ? { sourceMeta } : {}),
    ...(readingFilter ? { readingFilter } : {}),
    ...((remote.storage === 'idb' || local?.storage === 'idb') && isIdbAvailable() ? { storage: 'idb' as const } : {}),
    updatedAt: stamp,
    entryCount,
    entries,
  };
  if (!restoredBookShouldReplace(local, restored)) return false;

  let name = restored.name;
  for (let i = 2; userLexiconBooks.value.some((b) => b.id !== restored.id && b.name === name); i++) {
    name = `${restored.name} · ${i}`;
  }
  restored.name = name;

  if (local && unhydratedIdbBookIds.has(local.id)) {
    // The restored copy replaces the whole book, so pending pre-hydration state no longer applies.
    unhydratedIdbBookIds.delete(local.id);
    preHydrationRemovedKeys.delete(local.id);
    preHydrationDirtyBookIds.delete(local.id);
  }
  const next = local
    ? userLexiconBooks.value.map((b) => (b.id === restored.id ? restored : b))
    : [...userLexiconBooks.value, restored];
  return writeBooks(next, new Set([restored.id]), new Set([restored.id]));
}

export function updateDictionaryPrefs(patch: Partial<MultiLangDictionaryPrefs>): void {
  const safePatch: Partial<MultiLangDictionaryPrefs> = { ...patch };
  if (safePatch.activeBookId !== undefined) {
    safePatch.activeBookId = resolveOverrideBookId(userLexiconBooks.value, safePatch.activeBookId);
  }
  dictionaryPrefs.value = { ...dictionaryPrefs.value, ...safePatch };
  persistDictPrefs();
}

export const activeUserLexiconBook = computed<UserLexiconBook>(() => {
  const overrides = personalOverrideBooks.value;
  return (
    overrides.find((b) => b.id === dictionaryPrefs.value.activeBookId) ??
    overrides[0] ??
    userLexiconBooks.value[0]
  );
});

export const activeUserEntryCount = computed<number>(() => {
  return userLexiconBookEntryCount(activeUserLexiconBook.value);
});

export function createUserLexiconBook(name: string, sourceId?: string, baseDictionaryId?: string, activate = true): string | null {
  const trimmed = name.trim();
  if (!trimmed || userLexiconBooks.value.some((b) => b.name === trimmed)) return null;
  const source = userLexiconBooks.value.find(book => book.id === sourceId);
  if (sourceId && !source) return null;
  if (source && unhydratedIdbBookIds.has(source.id)) {
    reportUserLexiconStorageError('源词典正在从本地存储加载，请稍后再复制');
    return null;
  }
  const id = `ubook_${crypto.randomUUID()}`;
  const entries = source ? JSON.parse(JSON.stringify(source.entries)) as UserLexiconBook['entries'] : {};
  const rules = source?.customOcRules ? cloneCustomOcRules(source.customOcRules) : undefined;
  const copiedMeta: UserLexiconSourceMeta | undefined = source?.sourceMeta
    ? {
        ...source.sourceMeta,
        ...(source.sourceMeta.provider === 'mcpdict' ? { pinned: false, supersedesDictIds: [] } : {}),
      }
    : undefined;
  const createdBook: UserLexiconBook = {
    id,
    name: trimmed,
    baseDictionaryId: source?.baseDictionaryId ?? baseDictionaryId,
    ...(source?.externalNotice ? { externalNotice: source.externalNotice } : {}),
    ...(copiedMeta ? { sourceMeta: copiedMeta } : {}),
    ...(source?.readingFilter ? { readingFilter: sanitizeReadingLayerFilter(source.readingFilter) } : {}),
    ...(rules ? { customOcRules: rules } : {}),
    entryCount: Object.keys(entries).length,
    entries,
  };
  if (!writeBooks([...userLexiconBooks.value, createdBook], new Set([id]))) return null;
  if (activate && isPersonalOverrideBook(createdBook)) {
    updateDictionaryPrefs({ activeBookId: id });
  }
  return id;
}

export function updateUserLexiconBookRules(bookId: string, rules: CustomOcRuleProfile): boolean {
  const clean = sanitizeCustomOcRuleProfile(rules);
  if (!clean) return false;
  const book = userLexiconBooks.value.find((item) => item.id === bookId);
  if (!book) return false;
  return writeBooks(
    userLexiconBooks.value.map((item) =>
      item.id === bookId
        ? { ...item, baseDictionaryId: item.baseDictionaryId ?? 'custom-oc-rules', customOcRules: cloneCustomOcRules(clean) }
        : item,
    ),
  );
}

export function renameUserLexiconBook(id: string, name: string): boolean {
  const trimmed = name.trim();
  return Boolean(trimmed && userLexiconBooks.value.some(book => book.id === id)
    && !userLexiconBooks.value.some(book => book.id !== id && book.name === trimmed)
    && writeBooks(userLexiconBooks.value.map(book => book.id === id ? { ...book, name: trimmed } : book)));
}

export function updateUserLexiconBookMeta(
  bookId: string,
  patch: {
    name?: string;
    baseDictionaryId?: string;
    callAliases?: string[];
    externalNotice?: string;
    sourceMeta?: UserLexiconSourceMeta;
    readingFilter?: ReadingLayerFilter | null;
  },
): boolean {
  const book = userLexiconBooks.value.find((item) => item.id === bookId);
  if (!book) return false;
  return writeBooks(
    userLexiconBooks.value.map((item) => {
      if (item.id !== bookId) return item;
      const nextItem: UserLexiconBook = {
        ...item,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.baseDictionaryId !== undefined ? { baseDictionaryId: patch.baseDictionaryId } : {}),
        ...(patch.callAliases !== undefined ? { callAliases: patch.callAliases } : {}),
        ...(patch.externalNotice !== undefined ? { externalNotice: patch.externalNotice } : {}),
        ...(patch.sourceMeta !== undefined ? { sourceMeta: patch.sourceMeta } : {}),
      };
      if (patch.readingFilter !== undefined) {
        const cleanFilter = patch.readingFilter ? sanitizeReadingLayerFilter(patch.readingFilter) : undefined;
        if (cleanFilter) nextItem.readingFilter = cleanFilter;
        else delete nextItem.readingFilter;
      }
      return nextItem;
    }),
  );
}

export function setUserLexiconBookReadingFilter(
  bookId: string,
  filter: ReadingLayerFilter | null | undefined,
): boolean {
  return updateUserLexiconBookMeta(bookId, { readingFilter: filter ?? null });
}

/**
 * Refresh entries and source metadata of a pinned MCPDict book in place without flipping `userEdited`.
 */
export function refreshUserLexiconBookEntries(
  bookId: string,
  nextEntries: Record<string, UserLexiconEntry>,
  nextSourceMeta?: UserLexiconSourceMeta,
): boolean {
  const book = userLexiconBooks.value.find((item) => item.id === bookId);
  if (!book) return false;
  return writeBooks(
    userLexiconBooks.value.map((item) =>
      item.id === bookId
        ? {
            ...item,
            ...(nextSourceMeta ? { sourceMeta: nextSourceMeta } : {}),
            entryCount: Object.keys(nextEntries).length,
            entries: nextEntries,
          }
        : item,
    ),
    new Set([bookId]),
  );
}

export function deleteUserLexiconBook(id: string): boolean {
  const target = userLexiconBooks.value.find((book) => book.id === id);
  if (!target) return false;
  const books = userLexiconBooks.value.filter(book => book.id !== id);
  if (!books.length || books.length === userLexiconBooks.value.length) return false;
  if (isPersonalOverrideBook(target) && !books.some(isPersonalOverrideBook)) {
    return false;
  }
  if (!writeBooks(books)) return false;
  unhydratedIdbBookIds.delete(id);
  preHydrationRemovedKeys.delete(id);
  preHydrationDirtyBookIds.delete(id);
  const lruIdx = loadedIdbLruOrder.indexOf(id);
  if (lruIdx >= 0) loadedIdbLruOrder.splice(lruIdx, 1);
  void idbDeleteBookEntries(id).then((res) => {
    if (!res.ok) {
      reportUserLexiconStorageError('IndexedDB 词典删除失败', res.error);
    }
  });
  if (dictionaryPrefs.value.activeBookId === id) {
    updateDictionaryPrefs({ activeBookId: resolveOverrideBookId(books) });
  }
  return true;
}

export function writeUserLexiconEntries(bookId: string, entries: readonly UserLexiconEntry[], removed: readonly string[] = []): boolean {
  const book = userLexiconBooks.value.find(item => item.id === bookId);
  if (!book) return false;
  const updated = { ...book.entries };
  for (const key of removed) delete updated[key];
  for (const entry of entries) updated[entry.key] = entry;
  if (unhydratedIdbBookIds.has(bookId)) {
    let removedSet = preHydrationRemovedKeys.get(bookId);
    if (!removedSet) {
      removedSet = new Set<string>();
      preHydrationRemovedKeys.set(bookId, removedSet);
    }
    for (const key of removed) removedSet.add(key);
    for (const entry of entries) removedSet.delete(entry.key);
    preHydrationDirtyBookIds.add(bookId);
  }
  const nextSourceMeta = book.sourceMeta?.provider === 'mcpdict' && !book.sourceMeta.userEdited
    ? { ...book.sourceMeta, userEdited: true }
    : book.sourceMeta;
  return writeBooks(
    userLexiconBooks.value.map((item) =>
      item === book
        ? {
            ...item,
            ...(nextSourceMeta ? { sourceMeta: nextSourceMeta } : {}),
            ...(unhydratedIdbBookIds.has(bookId) ? {} : { entryCount: Object.keys(updated).length }),
            entries: updated,
          }
        : item,
    ),
    new Set([bookId]),
  );
}

export function formatUserLexiconIpa(ipaPhones: readonly string[], language: LexiconLang, toneLevels?: string, stress?: 0 | 1 | 2): string {
  const joined = ipaPhones.join('');
  const stressMark = stress === 1 ? 'ˈ' : stress === 2 ? 'ˌ' : '';
  const withStress = /[ˈˌ]/u.test(joined) ? joined : stressMark + joined;
  if ((language !== 'zh' && language !== 'ltc' && language !== 'ipa') || !toneLevels || !/^[1-5]{1,5}$/u.test(toneLevels)
    || /[˥˦˧˨˩⁰¹²³⁴⁵⁶⁷⁸⁹]/u.test(joined)) return withStress;
  return withStress + [...toneLevels].map(level => '˩˨˧˦˥'[Number(level) - 1]).join('');
}

export function makeUserLexiconEntry(input: LexiconScope & {
  word: string;
  language?: LexiconLang;
  ipaPhones: string[];
  /** Joined IPA string (including optional tone marks) for G2P review display */
  ipaJoined?: string;
  altIpas?: readonly string[];
  readingMeta?: readonly UserLexiconReadingMeta[];
  toneLevels?: string;
  stress?: 0 | 1 | 2;
  note?: string;
  segmentDurationsSmp?: number[];
  segmentRatios?: number[];
  preferredDurationMs?: number;
  poseSetId?: string;
  segmentPoses?: UserLexiconPhonePose[];
  f0Contour?: SavedF0Point[];
  f0RefHz?: number;
  pressure?: SavedPressurePoint[];
  phonation?: SavedPhonationPoint[];
  entryProsody?: SavedEntryProsody;
}): UserLexiconEntry | null {
  const language = input.language ?? detectWordLanguage(input.word);
  const cleanWord = cleanLexiconWord(input.word, language);
  if (!cleanWord || input.ipaPhones.length === 0) return null;
  const key = userLexiconEntryKey(cleanWord, language, input);

  let segmentRatios: number[] | undefined;
  if (input.segmentDurationsSmp && input.segmentDurationsSmp.length === input.ipaPhones.length) {
    const sum = input.segmentDurationsSmp.reduce((a, b) => a + Math.max(1, b), 0);
    if (sum > 0) {
      segmentRatios = input.segmentDurationsSmp.map((d) => Number((Math.max(1, d) / sum).toFixed(4)));
    }
  } else if (
    input.segmentRatios &&
    input.segmentRatios.length === input.ipaPhones.length &&
    input.segmentRatios.every((r) => Number.isFinite(r) && r > 0)
  ) {
    segmentRatios = input.segmentRatios.map((r) => Number(r.toFixed(4)));
  }

  const f0Contour = sanitizeF0Contour(input.f0Contour);
  const pressure = sanitizePressureEnvelope(input.pressure);
  const phonation = sanitizePhonationPoints(input.phonation);
  const entryProsody = sanitizeSavedEntryProsody(input.entryProsody);
  const joined = input.ipaJoined?.trim() || formatUserLexiconIpa(input.ipaPhones, language, input.toneLevels, input.stress);
  const altIpas = input.altIpas
    ? [...new Set(input.altIpas.map((s) => s.trim()).filter((s) => s.length > 0 && s !== joined))]
    : [];
  const readingMeta = input.readingMeta ? sanitizeReadingMetaList(input.readingMeta) : undefined;

  return {
    key,
    word: cleanWord,
    language,
    standard: input.standard,
    syllableIndex: input.syllableIndex,
    syllableCount: input.syllableCount,
    ipaPhones: [...input.ipaPhones],
    ipaJoined: joined,
    ...(altIpas.length ? { altIpas } : {}),
    ...(readingMeta?.length ? { readingMeta } : {}),
    toneLevels: input.toneLevels,
    note: input.note,
    segmentRatios,
    preferredDurationMs: input.preferredDurationMs,
    poseSetId: input.poseSetId,
    segmentPoses: input.segmentPoses?.map((sp) => ({
      ipa: sp.ipa,
      params19: [...sp.params19],
      extras: sp.extras ? { ...sp.extras } : undefined,
      ...(sp.authored === true ? { authored: true } : {}),
    })),
    ...(f0Contour ? { f0Contour } : {}),
    ...(typeof input.f0RefHz === 'number' && Number.isFinite(input.f0RefHz) && input.f0RefHz > 0
      ? { f0RefHz: Number(input.f0RefHz.toFixed(2)) }
      : {}),
    ...(pressure ? { pressure } : {}),
    ...(phonation ? { phonation } : {}),
    ...(entryProsody ? { entryProsody } : {}),
    updatedAt: Date.now(),
  };
}

export function saveSyllableToUserLexicon(input: Parameters<typeof makeUserLexiconEntry>[0] & { bookId?: string }): UserLexiconEntry | null {
  const entry = makeUserLexiconEntry(input);
  return entry && writeUserLexiconEntries(input.bookId ?? activeUserLexiconBook.value.id, [entry]) ? entry : null;
}

export function removeUserLexiconEntry(key: string, bookId = activeUserLexiconBook.value.id): boolean {
  return writeUserLexiconEntries(bookId, [], [key]);
}

export function lookupUserLexiconEntry(
  word: string,
  language = detectWordLanguage(word),
  scope: LexiconScope = {},
  bookId?: string,
  bypassPrefGate = false,
): UserLexiconEntry | undefined {
  const clean = cleanLexiconWord(word, language);
  if (!clean || (!bypassPrefGate && !usesPersonalLexicon(language))) return undefined;
  const key = normalizeWordKey(clean, language);
  const book = bookId
    ? userLexiconBooks.value.find((item) => item.id === bookId)
    : activeUserLexiconBook.value;
  if (!book) return undefined;
  const entries = book.entries;
  const direct = entries[scopedWordKey(key, scope)] ?? (scope.syllableIndex === undefined ? entries[key] : undefined);
  if (direct) return direct;
  if ((language === 'zh' || language === 'yue' || language === 'ltc' || language === 'ipa') && /\p{Script=Han}/u.test(clean)) {
    if (Array.from(clean).length === 1) {
      const matched: UserLexiconEntry[] = [];
      for (const altCh of zhScriptFallbackChars(clean)) {
        const altKey = normalizeWordKey(altCh, language);
        const hit = entries[scopedWordKey(altKey, scope)] ?? (scope.syllableIndex === undefined ? entries[altKey] : undefined);
        if (hit) matched.push(hit);
      }
      if (matched.length === 1) return matched[0];
      if (matched.length > 1) {
        const first = matched[0];
        const allIpas = [...new Set(matched.flatMap((m) => [m.ipaJoined, ...(m.altIpas ?? [])]).filter(Boolean))];
        const altIpas = allIpas.filter((ipa) => ipa !== first.ipaJoined);
        const mergedMetaMap = new Map<string, UserLexiconReadingMeta>();
        for (const m of matched) {
          for (const rm of m.readingMeta ?? []) {
            const prev = mergedMetaMap.get(rm.ipa);
            if (!prev) {
              mergedMetaMap.set(rm.ipa, {
                ipa: rm.ipa,
                ...(rm.tags?.length ? { tags: [...rm.tags] } : {}),
                ...(rm.note ? { note: rm.note } : {}),
              });
            } else {
              if (rm.tags?.length) {
                const tags = [...new Set([...(prev.tags ?? []), ...rm.tags])];
                prev.tags = tags;
              }
              if (rm.note && !prev.note) prev.note = rm.note;
            }
          }
        }
        const mergedMeta = mergedMetaMap.size > 0 ? [...mergedMetaMap.values()] : undefined;
        return {
          ...first,
          ...(altIpas.length ? { altIpas } : {}),
          ...(mergedMeta ? { readingMeta: mergedMeta } : {}),
        };
      }
    } else {
      for (const altWord of zhScriptFallbackWords(clean)) {
        const altKey = normalizeWordKey(altWord, language);
        const hit = entries[scopedWordKey(altKey, scope)] ?? (scope.syllableIndex === undefined ? entries[altKey] : undefined);
        if (hit) return hit;
      }
    }
  }
  return undefined;
}

export function lookupUserLexiconReading(
  reading: LexiconReading,
  standard?: string,
  bookId?: string,
  bypassPrefGate = false,
): UserLexiconEntry | undefined {
  const target = userLexiconReadingTarget(reading, standard);
  return lookupUserLexiconEntry(target.word, target.language, target, bookId, bypassPrefGate)
    ?? (target.language === 'ja' && target.word !== reading.word ? lookupUserLexiconEntry(reading.word, 'ja', {}, bookId, bypassPrefGate) : undefined)
    ?? (target.language === 'ja' && target.syllableIndex !== undefined
      ? lookupUserLexiconEntry(normalizeJapaneseWord(reading.word) || reading.word, 'ja', {}, bookId, bypassPrefGate) : undefined);
}

const personalG2pCache = new WeakMap<Record<string, UserLexiconEntry>, Map<string, Map<string, string[]>>>();

/** Build a `Map<string, string[]>` compatible with `@vocalcut/g2p` `reviewText(..., personal)`. */
export function buildPersonalG2pMap(
  standard: string = dictionaryPrefs.value.zhStandard,
  bookId?: string,
  bypassPrefGate = false,
  allowedLanguages?: ReadonlySet<LexiconLang>,
): Map<string, string[]> {
  const book = bookId
    ? userLexiconBooks.value.find((item) => item.id === bookId)
    : activeUserLexiconBook.value;
  if (!book) return new Map<string, string[]>();

  const langKey = allowedLanguages ? [...allowedLanguages].sort().join(',') : '*';
  const prefs = dictionaryPrefs.value;
  const gateKey = bypassPrefGate
    ? '1'
    : `0:${prefs.zhUsePersonal ? 1 : 0}${prefs.enMode}${prefs.jaMode}${prefs.koMode ?? ''}`;
  const filterKey = readingLayerFilterSignature(book.readingFilter);
  const cacheKey = `${standard}\u0000${gateKey}\u0000${langKey}\u0000${filterKey}`;

  let byParams = personalG2pCache.get(book.entries);
  const hit = byParams?.get(cacheKey);
  if (hit) return hit;

  const map = new Map<string, string[]>();
  for (const entry of Object.values(book.entries)) {
    if (entry.language === 'ipa' && !allowedLanguages?.has('ipa')) continue;
    if (entry.syllableIndex !== undefined || (!bypassPrefGate && entry.language !== 'ipa' && !usesPersonalLexicon(entry.language))) continue;
    if (allowedLanguages && !allowedLanguages.has(entry.language)) continue;
    if (entry.standard && entry.standard !== standard) continue;
    const normKey = entry.word.normalize('NFC').toLowerCase().trim().replace(/\s+/gu, ' ');
    const candidates = filterReadingCandidates(entry, book.readingFilter);
    if (entry.standard || !map.has(normKey)) map.set(normKey, candidates);
  }
  if (!byParams) {
    byParams = new Map();
    personalG2pCache.set(book.entries, byParams);
  }
  byParams.set(cacheKey, map);
  return map;
}

export function exportUserLexiconJson(bookId = activeUserLexiconBook.value.id): string {
  const book = userLexiconBooks.value.find((b) => b.id === bookId) ?? activeUserLexiconBook.value;
  if (unhydratedIdbBookIds.has(book.id)) {
    throw new Error('该词典正在从本地存储加载，请稍候再导出');
  }
  const { storage: _storage, ...portableBook } = book;
  return JSON.stringify({ schema: 'vocalcut/user-lexicon', version: 1, book: portableBook }, null, 2);
}

export interface ImportUserLexiconBookInput {
  name: string;
  baseDictionaryId?: string;
  externalNotice?: string;
  customOcRules?: CustomOcRuleProfile;
  callAliases?: readonly string[];
  sourceMeta?: UserLexiconSourceMeta;
  readingFilter?: ReadingLayerFilter;
  entries: Record<string, UserLexiconEntry>;
}

function sanitizeUserLexiconEntry(rawEntry: unknown): UserLexiconEntry | null {
  const raw = rawEntry as UserLexiconEntry | null | undefined;
  if (!raw || typeof raw !== 'object' || typeof raw.key !== 'string' || typeof raw.word !== 'string'
    || !['zh', 'en', 'ja', 'ko', 'yue', 'ltc', 'es', 'ipa'].includes(raw.language) || typeof raw.ipaJoined !== 'string'
    || !Array.isArray(raw.ipaPhones) || !raw.ipaPhones.every(phone => typeof phone === 'string')
    || (raw.altIpas !== undefined && (!Array.isArray(raw.altIpas) || !raw.altIpas.every((s) => typeof s === 'string')))
    || (raw.readingMeta !== undefined && !Array.isArray(raw.readingMeta))) return null;
  const entry: UserLexiconEntry = { ...raw };
  if (entry.readingMeta !== undefined) {
    const cleanMeta = sanitizeReadingMetaList(entry.readingMeta);
    if (cleanMeta) entry.readingMeta = cleanMeta;
    else delete entry.readingMeta;
  }
  if (entry.f0Contour !== undefined) {
    const clean = sanitizeF0Contour(entry.f0Contour);
    if (!clean) return null;
    entry.f0Contour = clean;
  }
  if (entry.pressure !== undefined) {
    const clean = sanitizePressureEnvelope(entry.pressure);
    if (!clean) return null;
    entry.pressure = clean;
  }
  if (entry.phonation !== undefined) {
    const clean = sanitizePhonationPoints(entry.phonation);
    if (!clean) return null;
    entry.phonation = clean;
  }
  if (entry.segmentPoses !== undefined) {
    const clean = sanitizeSavedPhonePoses(entry.segmentPoses);
    if (!clean) return null;
    entry.segmentPoses = clean;
  }
  if (entry.entryProsody !== undefined) {
    const clean = sanitizeSavedEntryProsody(entry.entryProsody);
    if (!clean) return null;
    entry.entryProsody = clean;
  }
  if (entry.f0RefHz !== undefined && (typeof entry.f0RefHz !== 'number' || !Number.isFinite(entry.f0RefHz) || entry.f0RefHz <= 0)) {
    return null;
  }
  if (entry.preferredDurationMs !== undefined && (typeof entry.preferredDurationMs !== 'number' || !Number.isFinite(entry.preferredDurationMs) || entry.preferredDurationMs <= 0)) {
    return null;
  }
  return entry;
}

/**
 * Validate an entry record from an external source. Strict mode (file import) rejects the whole
 * record on any invalid entry; lenient mode (backup restore) drops only the invalid entries.
 */
export function sanitizeUserLexiconEntriesRecord(raw: unknown, lenient = false): Record<string, UserLexiconEntry> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const sanitizedEntries: Record<string, UserLexiconEntry> = Object.create(null);
  for (const [k, rawEntry] of Object.entries(raw as Record<string, unknown>)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
      if (lenient) continue;
      return null;
    }
    const entry = sanitizeUserLexiconEntry(rawEntry);
    if (!entry) {
      if (lenient) continue;
      return null;
    }
    sanitizedEntries[k] = entry;
  }
  return sanitizedEntries;
}

export function importUserLexiconBook(input: ImportUserLexiconBookInput): UserLexiconBook | null {
  try {
    const b = input as Partial<UserLexiconBook>;
    if (!b || typeof b.name !== 'string' || !b.name.trim() || !b.entries || typeof b.entries !== 'object' || Array.isArray(b.entries)) return null;
    const sanitizedEntries = sanitizeUserLexiconEntriesRecord(b.entries);
    if (!sanitizedEntries) return null;
    const sanitizedRules = b.customOcRules !== undefined ? sanitizeCustomOcRuleProfile(b.customOcRules) : undefined;
    if (b.customOcRules !== undefined && !sanitizedRules) return null;
    const sanitizedSourceMeta = b.sourceMeta !== undefined ? sanitizeSourceMeta(b.sourceMeta) : undefined;
    const sanitizedReadingFilter = b.readingFilter !== undefined ? sanitizeReadingLayerFilter(b.readingFilter) : undefined;
    const id = `ubook_${crypto.randomUUID()}`;
    let name = b.name.trim();
    for (let i = 2; userLexiconBooks.value.some(book => book.name === name); i++) name = `${b.name.trim()} · ${i}`;
    const entryCount = Object.keys(sanitizedEntries).length;
    const imported: UserLexiconBook = {
      id,
      name,
      baseDictionaryId: typeof b.baseDictionaryId === 'string' ? b.baseDictionaryId : undefined,
      ...(typeof b.externalNotice === 'string' && b.externalNotice.trim()
        ? { externalNotice: b.externalNotice.trim() }
        : {}),
      ...(sanitizedRules ? { customOcRules: sanitizedRules } : {}),
      ...(sanitizedSourceMeta ? { sourceMeta: sanitizedSourceMeta } : {}),
      ...(sanitizedReadingFilter ? { readingFilter: sanitizedReadingFilter } : {}),
      ...(Array.isArray(b.callAliases) && b.callAliases.every((a) => typeof a === 'string')
        ? { callAliases: b.callAliases.filter((a) => a.trim().length > 0) }
        : {}),
      entryCount,
      entries: sanitizedEntries,
    };
    if (!writeBooks([...userLexiconBooks.value, imported], new Set([id]))) return null;
    if (
      imported.baseDictionaryId !== 'external:ltc' &&
      imported.baseDictionaryId !== 'external:sinitic' &&
      imported.baseDictionaryId !== 'external:mcpdict' &&
      imported.baseDictionaryId !== 'custom-oc-rules' &&
      !imported.customOcRules
    ) {
      updateDictionaryPrefs({ activeBookId: id });
    }
    return imported;
  } catch {
    return null;
  }
}

export function importUserLexiconJson(raw: string): UserLexiconBook | null {
  try {
    const parsed = JSON.parse(raw) as { book?: UserLexiconBook } & Partial<UserLexiconBook>;
    const b = parsed.book ?? parsed;
    if (!b) return null;
    return importUserLexiconBook(b as ImportUserLexiconBookInput);
  } catch {
    return null;
  }
}
