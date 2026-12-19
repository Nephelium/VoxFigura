import { computed, ref } from 'vue';
import {
  HISTORICAL_CHINESE_SCHEMES,
  historicalSchemeFromDictId,
  SINITIC_DIALECT_SCHEMES,
  isSiniticDialectId,
  resolveLegacySiniticDialectId,
  siniticDialectFromDictId,
  mappingStandards,
  parseLanguageBracketTag,
  foldZhTradToSimp,
  type BracketLanguageTag,
  type HistoricalChineseSchemeId,
  type SiniticDialectId,
  type MappingStandard,
  type ProsodyLangHint,
} from '@vocalcut/g2p';
import { DIALECT_PACKS } from './dialect-packs';
import { savedDialects, type SavedDialect } from './dialect-user-library';
import {
  builtInDialectProfile,
  mandarinDictionaryOptions,
  type BuiltinDictionary,
} from './pronunciation-dictionaries';
import {
  dictionaryPrefs,
  isCustomOcRuleBook,
  isMcpHistoricalBook,
  isPinnedMcpDictBook,
  isStandaloneDialectBook,
  isStandaloneHistoricalBook,
  pinnedMcpDictBooks,
  userLexiconBooks,
  type UserLexiconBook,
} from './user-lexicon';
import { findMatchingCloseBrace, peelBraceTags } from './voqs-parser';
import { t, te } from '@/i18n';

export type ManagedDictionaryKind =
  | 'personal'
  | 'dialect'
  | 'preset'
  | 'mandarin'
  | 'english'
  | 'kana'
  | 'japanese'
  | 'korean'
  | 'cantonese'
  | 'historical'
  | 'sinitic';

export interface ManagedDictionaryInfo {
  id: string;
  name: string;
  kind: ManagedDictionaryKind;
  builtin?: BuiltinDictionary;
  book?: UserLexiconBook;
  dialect?: SavedDialect;
  keywords?: string;
  readonly: boolean;
}

export type RoutedLanguageId = 'zh' | 'en' | 'ja' | 'ko' | 'yue' | 'ltc';

export const BUILTIN_KOREAN_ID = 'korean';
export const BUILTIN_FULL_CANTONESE_ID = 'builtin:yue-full';
export const DEFAULT_HISTORICAL_CHINESE_ID = 'builtin:ltc-unt';

const ROUTED_LANGUAGE_IDS: readonly RoutedLanguageId[] = ['zh', 'en', 'ja', 'ko', 'yue', 'ltc'];

export const DEFAULT_LANGUAGE_DISPLAY_ALIASES: Readonly<Record<RoutedLanguageId, readonly string[]>> = {
  zh: ['汉语', '中文', '普通话'],
  en: ['英语', '英文'],
  ja: ['日语', '日文'],
  ko: ['韩语', '韩文'],
  yue: ['粤语', '广东话'],
  ltc: ['中古', '中古汉语', '切韵', '广韵', '古汉语'],
};

const COMPAT_LANGUAGE_ALIASES: Readonly<Record<string, RoutedLanguageId>> = {
  '汉语': 'zh', '中文': 'zh', '普通话': 'zh', '国语': 'zh', '华语': 'zh', '官话': 'zh',
  '中国語': 'zh', '普通話': 'zh', '北京語': 'zh',
  'zh': 'zh', 'zh-cn': 'zh', 'cmn': 'zh', 'mandarin': 'zh', 'chinese': 'zh',
  '英语': 'en', '英文': 'en', '美语': 'en', '英式英语': 'en', '美式英语': 'en',
  '英語': 'en',
  'en': 'en', 'en-us': 'en', 'en-gb': 'en', 'english': 'en',
  '日语': 'ja', '日文': 'ja', '日本语': 'ja',
  '日本語': 'ja',
  'ja': 'ja', 'jp': 'ja', 'japanese': 'ja',
  '韩语': 'ko', '韩文': 'ko', '朝鲜语': 'ko',
  '韓国語': 'ko', '朝鮮語': 'ko',
  'ko': 'ko', 'kr': 'ko', 'korean': 'ko',
  '粤语': 'yue', '广东话': 'yue', '广府话': 'yue', '白话': 'yue',
  '広東語': 'yue', '粤語': 'yue',
  'yue': 'yue', 'cantonese': 'yue',
  '中古': 'ltc', '中古汉语': 'ltc', '切韵': 'ltc', '广韵': 'ltc', '古汉语': 'ltc', '拟音': 'ltc',
  '中古漢語': 'ltc', '切韻': 'ltc', '広韻': 'ltc', '古漢語': 'ltc',
  'ltc': 'ltc', 'mc': 'ltc', 'qieyun': 'ltc', 'guangyun': 'ltc',
};

export const ROUTED_LANGUAGE_LABELS: Readonly<Record<RoutedLanguageId, string>> = {
  get zh() { return t('research.dict.lang.zh'); },
  get en() { return t('research.dict.lang.en'); },
  get ja() { return t('research.dict.lang.ja'); },
  get ko() { return t('research.dict.lang.ko'); },
  get yue() { return t('research.dict.lang.yue'); },
  get ltc() { return t('research.dict.lang.ltc'); },
};

export function localizedHistoricalSchemeName(id: HistoricalChineseSchemeId, fallback?: string): string {
  const key = `historical.scheme.${id}.name`;
  return te(key) ? t(key) : (fallback ?? id);
}

export function localizedHistoricalSchemeShort(id: HistoricalChineseSchemeId, fallback?: string): string {
  const key = `historical.scheme.${id}.short`;
  return te(key) ? t(key) : (fallback ?? id);
}

export function localizedHistoricalSchemeDesc(id: HistoricalChineseSchemeId, fallback?: string): string {
  const key = `historical.scheme.${id}.desc`;
  return te(key) ? t(key) : (fallback ?? '');
}

export function localizedSiniticDialectName(id: SiniticDialectId, fallback?: string): string {
  const key = `dialect.sinitic.${id}.name`;
  return te(key) ? t(key) : (fallback ?? id);
}

export function localizedSiniticDialectShort(id: SiniticDialectId, fallback?: string): string {
  const key = `dialect.sinitic.${id}.short`;
  return te(key) ? t(key) : (fallback ?? id);
}

export function localizedSiniticDialectDesc(id: SiniticDialectId, fallback?: string): string {
  const key = `dialect.sinitic.${id}.desc`;
  return te(key) ? t(key) : (fallback ?? '');
}

export function localizedSiniticDialectPhonology(id: SiniticDialectId, fallback?: string): string {
  const key = `dialect.sinitic.${id}.phonology`;
  return te(key) ? t(key) : (fallback ?? '');
}

export function localizedSiniticDialectLicense(id: SiniticDialectId, fallback?: string): string {
  const key = `dialect.sinitic.${id}.license`;
  return te(key) ? t(key) : (fallback ?? '');
}

export const DEFAULT_DICTIONARY_DIRECT_ALIASES: Readonly<Record<string, readonly string[]>> = Object.fromEntries([
  ...HISTORICAL_CHINESE_SCHEMES.map((s) => [s.dictId, s.defaultAliases] as const),
  ...SINITIC_DIALECT_SCHEMES.filter((s) => !s.catalogOnly).map((s) => [s.dictId, s.defaultAliases] as const),
]);

export const BUILTIN_DICTIONARY_SOURCES: readonly ManagedDictionaryInfo[] = [
  ...mandarinDictionaryOptions.map((opt): ManagedDictionaryInfo => ({
    id: `mandarin:${opt.value}`,
    get name() { return opt.label; },
    kind: 'mandarin',
    builtin: { kind: 'mandarin', standard: opt.value },
    readonly: true,
  })),
  {
    id: 'english',
    get name() { return t('research.dict.builtin.english'); },
    kind: 'english',
    builtin: { kind: 'english' },
    readonly: true,
  },
  {
    id: 'kana',
    get name() { return t('research.dict.builtin.kana'); },
    kind: 'kana',
    builtin: { kind: 'kana' },
    readonly: true,
  },
  {
    id: 'japanese',
    get name() { return t('research.dict.builtin.japanese'); },
    kind: 'japanese',
    builtin: { kind: 'japanese' },
    readonly: true,
  },
  {
    id: BUILTIN_KOREAN_ID,
    get name() { return t('research.dict.builtin.korean'); },
    kind: 'korean',
    builtin: { kind: 'korean' },
    readonly: true,
  },
  {
    id: BUILTIN_FULL_CANTONESE_ID,
    get name() { return t('research.dict.builtin.cantonese'); },
    kind: 'cantonese',
    builtin: { kind: 'cantonese' },
    readonly: true,
  },
  ...HISTORICAL_CHINESE_SCHEMES.map((scheme): ManagedDictionaryInfo => ({
    id: scheme.dictId,
    get name() { return localizedHistoricalSchemeName(scheme.id, scheme.name); },
    kind: 'historical',
    builtin: { kind: 'historical', schemeId: scheme.id },
    readonly: true,
  })),
  ...SINITIC_DIALECT_SCHEMES.map((scheme): ManagedDictionaryInfo => ({
    id: scheme.dictId,
    get name() { return localizedSiniticDialectName(scheme.id, scheme.name); },
    kind: 'sinitic',
    builtin: { kind: 'sinitic', dialectId: scheme.id },
    readonly: true,
  })),
];

interface StoredAliasConfig {
  /** Explicit per-dictionary trigger labels (without `【】`). */
  byDictionary: Record<string, string[]>;
  /** Explicit per-language default trigger labels (overrides DEFAULT_LANGUAGE_DISPLAY_ALIASES when present). */
  byLanguage: Partial<Record<RoutedLanguageId, string[]>>;
}

const STORAGE_ALIASES_KEY = 'vocalcut.dictionaryAliases.v1';
const STORAGE_PINNED_DICT_KEY = 'vocalcut.pinnedDictionaries.v1';

const SUPERSEDE_DIALECT_RULES: ReadonlyArray<{ pattern: RegExp; excludePattern?: RegExp; dictIds: readonly string[] }> = [
  { pattern: /^上海(?:閒話|闲话|話|话|市區|市区|南市)?$/u, dictIds: ['builtin:dia-wuu-sh'] },
  { pattern: /^成都(?:話|话)?$/u, excludePattern: /土廣東|土广东|客家/u, dictIds: ['builtin:dia-cmn-cd'] },
  { pattern: /^(?:臺北|台北|臺南|台南|高雄|臺灣閩南|台湾闽南|廈門|厦门|厦門)/u, dictIds: ['builtin:dia-nan-tw'] },
  { pattern: /^(?:梅縣|梅县|梅州)/u, dictIds: ['builtin:dia-hak-mh'] },
];

const SUPERSEDE_HISTORICAL_RULES: ReadonlyArray<{ pattern: RegExp; excludePattern?: RegExp; dictIds: readonly string[] }> = [
  { pattern: /高本漢|高本汉/u, dictIds: ['builtin:ltc-karlgren'] },
  { pattern: /王力（1957）|王力\(1957\)|王力中古/u, dictIds: ['builtin:ltc-wangli'] },
  { pattern: /王力上古/u, dictIds: ['builtin:ltc-wangli-oc'] },
  { pattern: /李方桂/u, dictIds: ['builtin:ltc-lifangkuei-oc'] },
  { pattern: /鄭張上古|郑张上古|^SG$/u, dictIds: ['builtin:ltc-zhengzhang-oc'] },
  { pattern: /鄭張尚芳|郑张尚芳|鄭張中古|郑张中古/u, excludePattern: /鄭張上古|郑张上古|^SG$/u, dictIds: ['builtin:ltc-zhengzhang'] },
  { pattern: /潘悟雲（2023）|潘悟云\(2023\)|潘悟雲2023|潘悟云2023/u, dictIds: ['builtin:ltc-panwuyun'] },
  { pattern: /unt（2026[^）]*）.*RTR|unt\(2026[^)]*\).*RTR|unt切韻RTR|unt切韵RTR/iu, excludePattern: /\bATR\b|通俗/iu, dictIds: ['builtin:ltc-unt'] },
  { pattern: /\bmsoeg\b/iu, dictIds: ['builtin:ltc-msoeg'] },
  { pattern: /polyhedron.*2014|古[韻韵].*2014/iu, dictIds: ['builtin:ltc-polyhedron-2014'] },
  { pattern: /古韻實用|古韵实用|古[韻韵]擬音|古[韻韵]拟音|polyhedron/iu, dictIds: ['builtin:ltc-polyhedron'] },
  { pattern: /中唐.*unt/iu, dictIds: ['builtin:ltc-mid-tang'] },
  { pattern: /中原音韻.*unt(?!（音位|\(音位|音位)/iu, dictIds: ['builtin:ltc-zhongyuan'] },
  { pattern: /盛唐|平水韻/u, dictIds: ['builtin:ltc-high-tang'] },
  { pattern: /北宋|聲音唱和/u, dictIds: ['builtin:ltc-n-song'] },
  { pattern: /蒙古字韻|蒙古字韵/u, dictIds: ['builtin:ltc-mongol'] },
  { pattern: /老國音|老国音/u, dictIds: ['builtin:ltc-onp'] },
  { pattern: /白[－\-—]?沙上古|白一平/u, dictIds: ['builtin:ltc-sagart2019-oc'] },
  { pattern: /\bpboc\b|\bnulll\b/iu, dictIds: ['builtin:ltc-pboc'] },
  { pattern: /許思萊.*上古|许思莱.*上古|\bocm\b/iu, dictIds: ['builtin:ltc-schuessler-oc'] },
  { pattern: /許思萊.*(?:東漢|後漢)|许思莱.*(?:东汉|后汉)|\blhan\b/iu, dictIds: ['builtin:ltc-schuessler-lhan'] },
];

const LIVE_BUILTIN_AND_PRESET_IDS: ReadonlySet<string> = new Set([
  ...BUILTIN_DICTIONARY_SOURCES.map((s) => s.id),
  'yue',
]);

export function matchSupersededBuiltinDialects(
  langName: string,
  region = '',
  aliases: readonly string[] = [],
  explicitDuplicateId = '',
): string[] {
  const candidates = [langName, region, ...aliases].map((s) => s.trim()).filter(Boolean);
  const matched = new Set<string>();
  const addLive = (id: string) => {
    const trimmed = id.trim();
    if (!trimmed) return;
    if (LIVE_BUILTIN_AND_PRESET_IDS.has(trimmed)) matched.add(trimmed);
  };
  if (explicitDuplicateId && explicitDuplicateId.trim()) {
    addLive(explicitDuplicateId);
  }
  for (const rule of SUPERSEDE_DIALECT_RULES) {
    if (rule.excludePattern && candidates.some((text) => rule.excludePattern!.test(text))) {
      continue;
    }
    if (candidates.some((text) => rule.pattern.test(text))) {
      for (const id of rule.dictIds) addLive(id);
    }
  }
  for (const rule of SUPERSEDE_HISTORICAL_RULES) {
    if (rule.excludePattern && candidates.some((text) => rule.excludePattern!.test(text))) {
      continue;
    }
    if (candidates.some((text) => rule.pattern.test(text))) {
      for (const id of rule.dictIds) addLive(id);
    }
  }
  return [...matched];
}

export const supersededBuiltinDictIds = computed<ReadonlySet<string>>(() => {
  const set = new Set<string>();
  for (const book of userLexiconBooks.value) {
    if (book.sourceMeta?.provider === 'mcpdict' && book.sourceMeta.pinned !== false) {
      const metaText = `${book.name} ${book.sourceMeta.langName ?? ''} ${book.sourceMeta.shortName ?? ''} ${book.sourceMeta.langId ?? ''}`;
      const isUntNonRtrVariant = /\bATR\b|通俗|廣韻::(?:15|16)\b/iu.test(metaText);
      for (const id of book.sourceMeta.supersedesDictIds ?? []) {
        // Never fold away the standalone `yue` DialectStudioView tone/sandhi template example
        // even for legacy pinned MCPDict books that persisted `yue` in `supersedesDictIds`.
        if (id === 'yue') continue;
        // Legacy pinned MCPDict unt ATR / popular variants wrongly matched `/unt切韻/` and hid built-in unt RTR.
        if (id === 'builtin:ltc-unt' && isUntNonRtrVariant) continue;
        set.add(id);
      }
    }
  }
  return set;
});

export function isDictionarySuperseded(dictId: string): boolean {
  return supersededBuiltinDictIds.value.has(dictId);
}

function normalizeStoredPinnedIds(rawIds: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of rawIds) {
    if (typeof id !== 'string' || !id) continue;
    let next = id;
    if (id.startsWith('builtin:dia-') && !siniticDialectFromDictId(id)) {
      const migrated = resolveLegacySiniticDialectId(id);
      if (!migrated) continue;
      next = `builtin:dia-${migrated}`;
    }
    if (!seen.has(next)) {
      seen.add(next);
      out.push(next);
    }
  }
  return out;
}

function loadPinnedBuiltinDictIds(): string[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_PINNED_DICT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? normalizeStoredPinnedIds(parsed.filter((x): x is string => typeof x === 'string' && x.length > 0))
      : [];
  } catch {
    return [];
  }
}

export const pinnedBuiltinDictIds = ref<string[]>(loadPinnedBuiltinDictIds());

export function isBuiltinDictionaryPinned(dictId: string): boolean {
  return pinnedBuiltinDictIds.value.includes(dictId);
}

export function isDictionaryPinned(dictId: string): boolean {
  if (!dictId) return false;
  if (pinnedBuiltinDictIds.value.includes(dictId)) return true;
  return pinnedMcpDictBooks.value.some((b) => b.id === dictId);
}

export function togglePinnedBuiltinDictionary(dictId: string): boolean {
  const next = pinnedBuiltinDictIds.value.includes(dictId)
    ? pinnedBuiltinDictIds.value.filter((id) => id !== dictId)
    : [...pinnedBuiltinDictIds.value, dictId];
  pinnedBuiltinDictIds.value = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_PINNED_DICT_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore quota error
  }
  return next.includes(dictId);
}

export function togglePinnedDictionary(dictId: string): boolean {
  return togglePinnedBuiltinDictionary(dictId);
}

export function normalizeBracketAlias(raw: string): string {
  const cleaned = (raw || '')
    .normalize('NFC')
    .trim()
    .replace(/^[【\[]+|[】\]]+$/gu, '')
    .replace(/[【】\[\]｛｝{}]/gu, '')
    .trim();
  return cleaned.length > 24 ? cleaned.slice(0, 24).trim() : cleaned;
}

export function canonicalAliasKey(raw: string): string {
  return foldZhTradToSimp(normalizeBracketAlias(raw)).toLowerCase().replace(/\s+/gu, '');
}

function dedupeAliases(list: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const clean = normalizeBracketAlias(item);
    const key = canonicalAliasKey(clean);
    if (!clean || !key || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function loadAliasConfig(): StoredAliasConfig {
  const fallback: StoredAliasConfig = { byDictionary: {}, byLanguage: {} };
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(STORAGE_ALIASES_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<StoredAliasConfig>;
    const byDictionary: Record<string, string[]> = Object.create(null);
    if (parsed.byDictionary && typeof parsed.byDictionary === 'object') {
      for (const [id, list] of Object.entries(parsed.byDictionary)) {
        if (id === '__proto__' || id === 'constructor' || id === 'prototype') continue;
        if (id.startsWith('builtin:dia-') && !siniticDialectFromDictId(id)) continue;
        if (Array.isArray(list)) {
          byDictionary[id] = dedupeAliases(list.filter((v): v is string => typeof v === 'string'));
        }
      }
    }
    const byLanguage: Partial<Record<RoutedLanguageId, string[]>> = {};
    if (parsed.byLanguage && typeof parsed.byLanguage === 'object') {
      for (const lang of ROUTED_LANGUAGE_IDS) {
        const list = parsed.byLanguage[lang];
        if (Array.isArray(list)) {
          byLanguage[lang] = dedupeAliases(list.filter((v): v is string => typeof v === 'string'));
        }
      }
    }
    return { byDictionary, byLanguage };
  } catch {
    return fallback;
  }
}

export const dictionaryAliasConfig = ref<StoredAliasConfig>(loadAliasConfig());

/** Re-read pinned dictionaries and call-tag aliases from localStorage (after a backup restore). */
export function reloadDictionaryRegistryFromStorage(): void {
  pinnedBuiltinDictIds.value = loadPinnedBuiltinDictIds();
  dictionaryAliasConfig.value = loadAliasConfig();
}

function persistAliasConfig(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_ALIASES_KEY, JSON.stringify(dictionaryAliasConfig.value));
    }
  } catch {
    // Keep in-memory state when storage quota is exceeded.
  }
}

export function resolveDialectProfileById(id: string): SavedDialect | undefined {
  if (!id) return undefined;
  const saved = savedDialects.value.find((pack) => pack.id === id);
  if (saved) return saved;
  if (Object.hasOwn(DIALECT_PACKS, id)) {
    return builtInDialectProfile(id);
  }
  return undefined;
}

export function listAllDialectProfiles(): SavedDialect[] {
  const builtInYue = builtInDialectProfile('yue');
  return [...savedDialects.value, builtInYue];
}

export const allManagedDictionaries = computed<ManagedDictionaryInfo[]>(() => [
  ...userLexiconBooks.value.map((book): ManagedDictionaryInfo => ({
    id: book.id,
    name: book.name,
    kind: 'personal',
    builtin: BUILTIN_DICTIONARY_SOURCES.find((src) => src.id === book.baseDictionaryId)?.builtin,
    book,
    keywords: `${book.sourceMeta?.region ?? ''} ${book.sourceMeta?.partition ?? ''} ${(book.callAliases ?? []).join(' ')}`.trim() || undefined,
    readonly: false,
  })),
  ...BUILTIN_DICTIONARY_SOURCES.map((src): ManagedDictionaryInfo => {
    const schemeKeywords =
      src.builtin?.kind === 'historical'
        ? HISTORICAL_CHINESE_SCHEMES.find((s) => s.id === src.builtin?.schemeId)?.defaultAliases.join(' ')
        : src.builtin?.kind === 'sinitic'
          ? SINITIC_DIALECT_SCHEMES.find((s) => s.id === src.builtin?.dialectId)?.defaultAliases.join(' ')
          : undefined;
    return schemeKeywords ? { ...src, keywords: schemeKeywords } : src;
  }),
  ...savedDialects.value.map((pack): ManagedDictionaryInfo => ({
    id: pack.id,
    name: pack.name,
    kind: 'dialect',
    dialect: pack,
    readonly: false,
  })),
  {
    id: 'yue',
    name: DIALECT_PACKS.yue.name,
    kind: 'preset',
    dialect: builtInDialectProfile('yue'),
    readonly: true,
  },
]);

export function findManagedDictionary(id: string | undefined): ManagedDictionaryInfo | undefined {
  if (!id) return undefined;
  return allManagedDictionaries.value.find((item) => item.id === id);
}

/** Resolve the currently configured default dictionary ID for a routed language. */
export function routedLanguageDictionaryId(lang: RoutedLanguageId): string {
  const prefs = dictionaryPrefs.value;
  if (lang === 'zh') {
    const candidate = prefs.zhDictionaryId || `mandarin:${prefs.zhStandard}`;
    if (findManagedDictionary(candidate)) return candidate;
    const fallback = `mandarin:${prefs.zhStandard}`;
    return findManagedDictionary(fallback) ? fallback : 'mandarin:UntPhesoca宽';
  }
  if (lang === 'en') {
    const candidate = prefs.enDictionaryId || 'english';
    return findManagedDictionary(candidate) ? candidate : 'english';
  }
  if (lang === 'ja') {
    const candidate = prefs.jaDictionaryId || 'japanese';
    return findManagedDictionary(candidate) ? candidate : 'japanese';
  }
  if (lang === 'ko') {
    const candidate = prefs.koDictionaryId || BUILTIN_KOREAN_ID;
    return findManagedDictionary(candidate) ? candidate : BUILTIN_KOREAN_ID;
  }
  if (lang === 'ltc') {
    const candidate = prefs.ltcDictionaryId || DEFAULT_HISTORICAL_CHINESE_ID;
    return findManagedDictionary(candidate) ? candidate : DEFAULT_HISTORICAL_CHINESE_ID;
  }
  const candidate = prefs.yueDictionaryId || '';
  if (!candidate || candidate === BUILTIN_FULL_CANTONESE_ID) return BUILTIN_FULL_CANTONESE_ID;
  return findManagedDictionary(candidate) ? candidate : BUILTIN_FULL_CANTONESE_ID;
}

export function historicalSchemeFromDictionaryId(id: string | undefined): HistoricalChineseSchemeId | null {
  const direct = historicalSchemeFromDictId(id);
  if (direct) return direct;
  const managed = findManagedDictionary(id);
  if (managed?.kind === 'personal') {
    return historicalSchemeFromDictId(managed.book?.baseDictionaryId);
  }
  return null;
}

export function siniticDialectFromDictionaryId(id: string | undefined): SiniticDialectId | null {
  const direct = siniticDialectFromDictId(id);
  if (direct) return direct;
  const managed = findManagedDictionary(id);
  if (managed?.kind === 'personal') {
    return siniticDialectFromDictId(managed.book?.baseDictionaryId);
  }
  return null;
}

export function routedLanguageDictionaryName(lang: RoutedLanguageId): string {
  const id = routedLanguageDictionaryId(lang);
  if (id === BUILTIN_FULL_CANTONESE_ID) return t('research.dict.builtin.cantonese');
  return findManagedDictionary(id)?.name ?? id;
}

export function mandarinStandardFromDictionaryId(id: string | undefined): MappingStandard | undefined {
  if (!id?.startsWith('mandarin:')) return undefined;
  const std = id.slice('mandarin:'.length) as MappingStandard;
  return mappingStandards.includes(std) ? std : undefined;
}

export function hasDefaultDictionaryAliases(dictId: string): boolean {
  return Boolean(DEFAULT_DICTIONARY_DIRECT_ALIASES[dictId]?.length);
}

/** Direct call aliases configured on a specific dictionary ID (3-state: undefined = built-in defaults). */
export function getDictionaryCustomAliases(dictId: string): string[] {
  const stored = dictionaryAliasConfig.value.byDictionary[dictId];
  if (stored !== undefined) return [...stored];
  if (supersededBuiltinDictIds.value.has(dictId)) return [];
  return [...(DEFAULT_DICTIONARY_DIRECT_ALIASES[dictId] ?? [])];
}

/** Language-route default display aliases (editable). */
export function getLanguageRouteAliases(lang: RoutedLanguageId): string[] {
  const custom = dictionaryAliasConfig.value.byLanguage[lang];
  if (custom !== undefined) return [...custom];
  return [...DEFAULT_LANGUAGE_DISPLAY_ALIASES[lang]];
}

/** Languages currently routed to this dictionary ID in synthesis dictionary settings. */
export function routedLanguagesForDictionary(dictId: string): RoutedLanguageId[] {
  return ROUTED_LANGUAGE_IDS.filter((lang) => routedLanguageDictionaryId(lang) === dictId);
}

export interface AliasOwnerInfo {
  kind: 'dictionary' | 'language' | 'system';
  id: string;
  label: string;
}

/** Inspect what a trigger label (with or without `【】`) currently resolves to. */
export function findAliasOwner(rawAlias: string): AliasOwnerInfo | null {
  const key = canonicalAliasKey(rawAlias);
  if (!key) return null;

  // 1. Explicit per-dictionary bindings take top priority.
  for (const dict of allManagedDictionaries.value) {
    const aliases = getDictionaryCustomAliases(dict.id);
    if (aliases.some((alias) => canonicalAliasKey(alias) === key)) {
      return { kind: 'dictionary', id: dict.id, label: dict.name };
    }
  }

  // 2. Language-routed default bindings (explicit user-edited list first, then built-in compat aliases if not disabled).
  for (const lang of ROUTED_LANGUAGE_IDS) {
    const langAliases = getLanguageRouteAliases(lang);
    if (langAliases.some((alias) => canonicalAliasKey(alias) === key)) {
      return {
        kind: 'language',
        id: lang,
        label: t('research.dict.owner.langDefault', { lang: ROUTED_LANGUAGE_LABELS[lang], name: routedLanguageDictionaryName(lang) }),
      };
    }
  }
  const compatLang = COMPAT_LANGUAGE_ALIASES[key];
  if (compatLang && dictionaryAliasConfig.value.byLanguage[compatLang] === undefined) {
    return {
      kind: 'language',
      id: compatLang,
      label: t('research.dict.owner.langDefault', { lang: ROUTED_LANGUAGE_LABELS[compatLang], name: routedLanguageDictionaryName(compatLang) }),
    };
  }

  // 3. Built-in system directives (Arabic, Persian, Spanish, IPA, Auto).
  const sysTag = parseLanguageBracketTag(`【${normalizeBracketAlias(rawAlias)}】`);
  if (sysTag && !ROUTED_LANGUAGE_IDS.includes(sysTag as RoutedLanguageId)) {
    return { kind: 'system', id: sysTag, label: t('research.dict.owner.systemMode', { tag: sysTag }) };
  }

  return null;
}

/**
 * Set custom call aliases for a specific dictionary.
 * Automatically removes conflicting custom aliases from other dictionaries so each `【tag】` is unambiguous.
 */
export function setDictionaryAliases(dictId: string, aliases: readonly string[]): string[] {
  const next = dedupeAliases(aliases);
  const nextKeys = new Set(next.map(canonicalAliasKey));
  const prevByDict = dictionaryAliasConfig.value.byDictionary;
  const updatedByDict: Record<string, string[]> = {};
  const knownIds = new Set<string>([
    ...Object.keys(prevByDict),
    ...Object.keys(DEFAULT_DICTIONARY_DIRECT_ALIASES),
    ...allManagedDictionaries.value.map((d) => d.id),
  ]);
  for (const id of knownIds) {
    if (id === dictId) continue;
    const baseList = prevByDict[id] ?? DEFAULT_DICTIONARY_DIRECT_ALIASES[id] ?? [];
    const filtered = baseList.filter((item) => !nextKeys.has(canonicalAliasKey(item)));
    const wasStored = Object.prototype.hasOwnProperty.call(prevByDict, id);
    const isSuperseded = supersededBuiltinDictIds.value.has(id);
    const stolenDefault = !isSuperseded && !wasStored && hasDefaultDictionaryAliases(id) && filtered.length !== baseList.length;
    if (stolenDefault || (wasStored && (filtered.length > 0 || hasDefaultDictionaryAliases(id)))) {
      updatedByDict[id] = filtered;
    }
  }
  if (next.length > 0 || hasDefaultDictionaryAliases(dictId)) {
    updatedByDict[dictId] = next;
  }
  dictionaryAliasConfig.value = {
    ...dictionaryAliasConfig.value,
    byDictionary: updatedByDict,
  };
  persistAliasConfig();
  return next;
}

export function resetDictionaryCustomAliases(dictId: string): void {
  const defaults = DEFAULT_DICTIONARY_DIRECT_ALIASES[dictId];
  if (!defaults?.length) {
    removeAliasesForDeletedDictionary(dictId);
    return;
  }
  setDictionaryAliases(dictId, defaults);
  if (Object.prototype.hasOwnProperty.call(dictionaryAliasConfig.value.byDictionary, dictId)) {
    const updatedByDict = { ...dictionaryAliasConfig.value.byDictionary };
    delete updatedByDict[dictId];
    dictionaryAliasConfig.value = {
      ...dictionaryAliasConfig.value,
      byDictionary: updatedByDict,
    };
    persistAliasConfig();
  }
}

export function addDictionaryAlias(dictId: string, rawAlias: string): { ok: boolean; alias?: string; error?: string } {
  const clean = normalizeBracketAlias(rawAlias);
  if (!clean) return { ok: false, error: t('research.dict.err.invalidAlias') };
  const current = getDictionaryCustomAliases(dictId);
  if (current.some((item) => canonicalAliasKey(item) === canonicalAliasKey(clean))) {
    return { ok: false, error: t('research.dict.err.duplicateAlias', { alias: clean }) };
  }
  setDictionaryAliases(dictId, [...current, clean]);
  return { ok: true, alias: clean };
}

export function removeDictionaryAlias(dictId: string, rawAlias: string): void {
  const key = canonicalAliasKey(rawAlias);
  const current = getDictionaryCustomAliases(dictId);
  setDictionaryAliases(
    dictId,
    current.filter((item) => canonicalAliasKey(item) !== key),
  );
}

export function setLanguageRouteAliases(lang: RoutedLanguageId, aliases: readonly string[]): string[] {
  const next = dedupeAliases(aliases);
  const nextKeys = new Set(next.map(canonicalAliasKey));
  const updatedByLang: Partial<Record<RoutedLanguageId, string[]>> = {
    ...dictionaryAliasConfig.value.byLanguage,
  };
  for (const other of ROUTED_LANGUAGE_IDS) {
    if (other === lang) continue;
    const otherList = updatedByLang[other];
    if (otherList) {
      updatedByLang[other] = otherList.filter((item) => !nextKeys.has(canonicalAliasKey(item)));
    }
  }
  updatedByLang[lang] = next;
  dictionaryAliasConfig.value = {
    ...dictionaryAliasConfig.value,
    byLanguage: updatedByLang,
  };
  persistAliasConfig();
  return next;
}

export function resetLanguageRouteAliases(lang: RoutedLanguageId): void {
  const updatedByLang = { ...dictionaryAliasConfig.value.byLanguage };
  delete updatedByLang[lang];
  dictionaryAliasConfig.value = {
    ...dictionaryAliasConfig.value,
    byLanguage: updatedByLang,
  };
  persistAliasConfig();
}

export function removeAliasesForDeletedDictionary(dictId: string): void {
  if (!(dictId in dictionaryAliasConfig.value.byDictionary)) return;
  const updatedByDict = { ...dictionaryAliasConfig.value.byDictionary };
  delete updatedByDict[dictId];
  dictionaryAliasConfig.value = {
    ...dictionaryAliasConfig.value,
    byDictionary: updatedByDict,
  };
  persistAliasConfig();
}

export function registerImportedDictionaryAliases(dictId: string, aliases?: readonly string[]): void {
  if (!aliases?.length) return;
  const nonConflicting = dedupeAliases(aliases).filter((alias) => {
    const owner = findAliasOwner(alias);
    return !owner || (owner.kind === 'dictionary' && owner.id === dictId);
  });
  if (nonConflicting.length) {
    setDictionaryAliases(dictId, nonConflicting);
  }
}

export interface ResolvedBracketDirective {
  rawTag: string;
  label: string;
  kind: 'dictionary' | 'language-route' | 'system';
  /** Target dictionary ID when resolving to a concrete dictionary (or `builtin:yue-full`). */
  dictionaryId?: string;
  /** Routed language when resolving via a language alias (`zh`/`en`/`ja`/`yue`). */
  routedLang?: RoutedLanguageId;
  /** Built-in `@vocalcut/g2p` bracket tag for prosody hints / IPA / Auto / Es / Ko / Ar / Fa. */
  systemTag?: BracketLanguageTag;
}

/**
 * Resolve a `【...】` bracket directive (e.g. `【粤语】`, `【汉语】`, `【自定义词典】`).
 * Returns `null` if the bracket text does not correspond to any configured dictionary or language tag.
 */
export function resolveBracketDirective(token: string): ResolvedBracketDirective | null {
  const m = /^【([^【】]{1,24})】$/u.exec((token || '').trim());
  if (!m) return null;
  const label = normalizeBracketAlias(m[1]);
  const key = canonicalAliasKey(label);
  if (!key) return null;

  // 1. User-configured per-dictionary trigger labels (highest priority)
  for (const dict of allManagedDictionaries.value) {
    const aliases = getDictionaryCustomAliases(dict.id);
    if (aliases.some((alias) => canonicalAliasKey(alias) === key)) {
      return {
        rawTag: `【${label}】`,
        label,
        kind: 'dictionary',
        dictionaryId: dict.id,
      };
    }
  }

  // 2. Routed language trigger labels (zh / en / ja / ko / yue / ltc)
  for (const lang of ROUTED_LANGUAGE_IDS) {
    const langAliases = getLanguageRouteAliases(lang);
    if (langAliases.some((alias) => canonicalAliasKey(alias) === key)) {
      return {
        rawTag: `【${label}】`,
        label,
        kind: 'language-route',
        routedLang: lang,
        dictionaryId: routedLanguageDictionaryId(lang),
        systemTag: lang,
      };
    }
  }
  const compatLang = COMPAT_LANGUAGE_ALIASES[key];
  if (compatLang && dictionaryAliasConfig.value.byLanguage[compatLang] === undefined) {
    return {
      rawTag: `【${label}】`,
      label,
      kind: 'language-route',
      routedLang: compatLang,
      dictionaryId: routedLanguageDictionaryId(compatLang),
      systemTag: compatLang,
    };
  }

  // 3. Remaining built-in language/mode directives (`【西语】`, `【阿语】`, `【波斯语】`, `【IPA】`, `【自动】`, ...)
  const sysTag = parseLanguageBracketTag(`【${label}】`);
  if (sysTag && !ROUTED_LANGUAGE_IDS.includes(sysTag as RoutedLanguageId)) {
    return {
      rawTag: `【${label}】`,
      label,
      kind: 'system',
      systemTag: sysTag,
    };
  }

  return null;
}

export function directiveToBracketLanguageTag(directive: ResolvedBracketDirective | null | undefined): BracketLanguageTag | null {
  if (!directive) return null;
  if (directive.systemTag) return directive.systemTag === 'auto' ? null : directive.systemTag;
  if (directive.routedLang) return directive.routedLang;
  const dict = findManagedDictionary(directive.dictionaryId);
  if (!dict) return null;
  if (dict.kind === 'mandarin') return 'zh';
  if (dict.kind === 'english') return 'en';
  if (dict.kind === 'kana' || dict.kind === 'japanese') return 'ja';
  if (dict.kind === 'korean') return 'ko';
  if (dict.kind === 'cantonese') return 'yue';
  if (dict.kind === 'historical') return 'ltc';
  if (dict.kind === 'sinitic') return 'ipa';
  if (dict.kind === 'personal') {
    const baseId = dict.book?.baseDictionaryId ?? '';
    if (baseId.startsWith('mandarin:')) return 'zh';
    if (baseId === 'english') return 'en';
    if (baseId === 'kana' || baseId === 'japanese') return 'ja';
    if (baseId === BUILTIN_KOREAN_ID) return 'ko';
    if (baseId === BUILTIN_FULL_CANTONESE_ID) return 'yue';
    if (historicalSchemeFromDictId(baseId)) return 'ltc';
    if (siniticDialectFromDictId(baseId) || baseId === 'external:sinitic') return 'ipa';
    if (baseId === 'external:mcpdict') {
      return isMcpHistoricalBook(dict.book) ? 'ltc' : 'ipa';
    }
    if (baseId === 'external:ltc' || isCustomOcRuleBook(dict.book)) return 'ltc';
    return null;
  }
  if (dict.kind === 'dialect' || dict.kind === 'preset') {
    if (dict.dialect?.base === 'yue') return 'yue';
    return 'ipa';
  }
  return null;
}

export function directiveProsodyHint(directive: ResolvedBracketDirective | null | undefined): ProsodyLangHint | undefined {
  const tag = directiveToBracketLanguageTag(directive);
  if (!tag || tag === 'auto') return undefined;
  if (tag === 'yue') return 'zh';
  if (tag === 'es' || tag === 'ltc' || tag === 'other') return 'ipa';
  return tag;
}

export interface DirectiveTextSegment {
  text: string;
  directive: ResolvedBracketDirective | null;
}

/**
 * Split input text at top-level `【...】` dictionary/language directives (ignoring `[...]` IPA spans).
 * Tracks active `{VoQS ... VoQS}` scopes so directives inside a VoQS block cleanly re-close and
 * re-open the enclosing VoQS tags on each split segment.
 * Unrecognized `【...】` text is kept intact so downstream G2P strips brackets cleanly without losing words.
 */
export function splitTextByDictionaryDirectives(
  rawText: string,
  initialDirective: ResolvedBracketDirective | null = null,
): { segments: DirectiveTextSegment[]; trailingDirective: ResolvedBracketDirective | null; hasDirective: boolean } {
  const segments: DirectiveTextSegment[] = [];
  let active = initialDirective;
  let hasDirective = false;
  let bracketDepth = 0;
  const voqsStack: Array<{ openPrefix: string; closeSuffix: string }> = [];
  let buf = '';
  let bufHasContent = false;
  let i = 0;

  const openPrefixForStack = () => voqsStack.map((item) => item.openPrefix).join('');
  const closeSuffixForStack = () => [...voqsStack].reverse().map((item) => item.closeSuffix).join('');

  const flush = (closeOpenVoqs = false) => {
    if (!buf.length) return;
    if (closeOpenVoqs && voqsStack.length > 0) {
      if (bufHasContent) {
        segments.push({ text: buf.replace(/\s+$/, '') + closeSuffixForStack(), directive: active });
      }
      buf = '';
      bufHasContent = false;
      return;
    }
    segments.push({ text: buf, directive: active });
    buf = '';
    bufHasContent = false;
  };

  while (i < rawText.length) {
    const ch = rawText[i];
    if (ch === '[' || ch === '［') {
      bracketDepth++;
      buf += ch;
      bufHasContent = true;
      i++;
      continue;
    }
    if ((ch === ']' || ch === '］') && bracketDepth > 0) {
      bracketDepth--;
      buf += ch;
      bufHasContent = true;
      i++;
      continue;
    }
    if (bracketDepth === 0 && ch === '{') {
      const closeIdx = findMatchingCloseBrace(rawText, i);
      if (closeIdx > i) {
        const inner = rawText.slice(i + 1, closeIdx);
        const { leftTags, rightTags, leftEndOffset } = peelBraceTags(inner);
        const effectiveTags = leftTags.length > 0 ? leftTags : rightTags;
        if (effectiveTags.length > 0) {
          const openTagText = effectiveTags.map((t) => t.raw).join(' ');
          const closeTagText = [...effectiveTags].reverse().map((t) => t.raw).join(' ');
          voqsStack.push({ openPrefix: `{${openTagText} `, closeSuffix: ` ${closeTagText}}` });
          let consumeEnd = i + 1 + leftEndOffset;
          if (leftTags.length > 0 && consumeEnd < closeIdx && /\s/u.test(rawText[consumeEnd])) {
            while (consumeEnd < closeIdx && /\s/u.test(rawText[consumeEnd])) consumeEnd++;
          }
          buf += rawText.slice(i, consumeEnd);
          i = consumeEnd;
          continue;
        }
      }
    }
    if (bracketDepth === 0 && ch === '}' && voqsStack.length > 0) {
      voqsStack.pop();
      buf += ch;
      i++;
      continue;
    }
    if (bracketDepth === 0 && ch === '【') {
      const closeIdx = rawText.indexOf('】', i + 1);
      if (closeIdx > i + 1 && closeIdx - i - 1 <= 24) {
        const candidate = rawText.slice(i, closeIdx + 1);
        const resolved = resolveBracketDirective(candidate);
        if (resolved) {
          hasDirective = true;
          flush(true);
          active = resolved.systemTag === 'auto' ? null : resolved;
          if (voqsStack.length > 0) {
            buf = openPrefixForStack();
            bufHasContent = false;
          }
          i = closeIdx + 1;
          continue;
        }
      }
    }
    if (voqsStack.length > 0 && !bufHasContent && /\s/.test(ch) && /\s$/.test(buf)) {
      i++;
      continue;
    }
    buf += ch;
    if (ch.trim().length > 0) bufHasContent = true;
    i++;
  }
  flush(false);
  return { segments, trailingDirective: active, hasDirective };
}

export function textContainsDictionaryDirective(rawText: string): boolean {
  return splitTextByDictionaryDirectives(rawText).hasDirective;
}

export interface ActiveCallTagChip {
  tag: string;
  label: string;
  targetName: string;
  targetId: string;
  kind: 'language' | 'dictionary';
}

/** List representative active `【...】` tags for the Synthesis "词典管理" popover & quick insert chips. */
export function listActiveCallTagChips(): ActiveCallTagChip[] {
  const chips: ActiveCallTagChip[] = [];
  const seenKeys = new Set<string>();

  // 1. User-defined per-dictionary tags first so custom overrides like `【粤语】 -> 我的粤语词典` stand out clearly.
  for (const dict of allManagedDictionaries.value) {
    if (supersededBuiltinDictIds.value.has(dict.id)) continue;
    const custom = getDictionaryCustomAliases(dict.id);
    for (const label of custom) {
      const key = canonicalAliasKey(label);
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);
      chips.push({
        tag: `【${label}】`,
        label,
        targetName: dict.name,
        targetId: dict.id,
        kind: 'dictionary',
      });
    }
  }

  // 2. Language-routed default display tags (`【汉语】【英语】【日语】【韩语】【粤语】【中古】`, etc.).
  for (const lang of ROUTED_LANGUAGE_IDS) {
    const targetId = routedLanguageDictionaryId(lang);
    const targetName = routedLanguageDictionaryName(lang);
    for (const label of getLanguageRouteAliases(lang)) {
      const key = canonicalAliasKey(label);
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);
      chips.push({
        tag: `【${label}】`,
        label,
        targetName,
        targetId,
        kind: 'language',
      });
    }
  }

  return chips;
}

/** Unified list of all currently pinned dictionaries (MCPDict + pinned built-ins/dialects/personal). */
export function listAllPinnedDictionaries(): ManagedDictionaryInfo[] {
  const managedById = new Map<string, ManagedDictionaryInfo>(
    allManagedDictionaries.value.map((d) => [d.id, d]),
  );
  const superseded = supersededBuiltinDictIds.value;
  const out: ManagedDictionaryInfo[] = [];
  const seen = new Set<string>();

  for (const book of pinnedMcpDictBooks.value) {
    const info = managedById.get(book.id);
    if (!info || seen.has(info.id)) continue;
    seen.add(info.id);
    out.push(info);
  }
  for (const id of pinnedBuiltinDictIds.value) {
    if (seen.has(id) || superseded.has(id)) continue;
    const info = managedById.get(id);
    if (!info) continue;
    if (info.builtin?.kind === 'sinitic' && SINITIC_DIALECT_SCHEMES.find((s) => s.id === info.builtin?.dialectId)?.catalogOnly) {
      continue;
    }
    seen.add(id);
    out.push(info);
  }
  return out;
}

/** Whether a `UserLexiconBook` is appropriate for a specific language routing selector. */
export function isBookCompatibleWithLanguage(book: UserLexiconBook, lang: RoutedLanguageId): boolean {
  const base = book.baseDictionaryId ?? '';
  if (lang === 'ltc') {
    if (isStandaloneDialectBook(book)) return false;
    if (isStandaloneHistoricalBook(book)) return true;
    return !base || base.startsWith('builtin:ltc-');
  }
  if (lang === 'yue') {
    if (isStandaloneHistoricalBook(book) || book.baseDictionaryId === 'external:sinitic') return false;
    if (book.sourceMeta?.provider === 'mcpdict') {
      const hay = `${book.sourceMeta.partition ?? ''} ${book.sourceMeta.atlasPartition ?? ''} ${book.sourceMeta.langName ?? ''}`;
      return /粵|粤|廣府|广府|白話|白话|香港|澳門|澳门/u.test(hay);
    }
    return !base || base === BUILTIN_FULL_CANTONESE_ID || base === 'yue' || base.startsWith('builtin:dia-yue');
  }
  if (lang === 'zh') {
    if (isStandaloneHistoricalBook(book) || isStandaloneDialectBook(book)) return false;
    return !base || base.startsWith('mandarin:');
  }
  // en / ja / ko
  if (isStandaloneHistoricalBook(book) || isStandaloneDialectBook(book)) return false;
  if (!base) return true;
  if (lang === 'en') return base === 'english';
  if (lang === 'ja') return base === 'japanese' || base === 'kana';
  return base === BUILTIN_KOREAN_ID;
}

/** Whether a `UserLexiconBook` represents a modern Sinitic dialect dictionary. */
export function isDialectCompatibleBook(book: UserLexiconBook): boolean {
  if (isStandaloneHistoricalBook(book)) return false;
  if (isStandaloneDialectBook(book)) return true;
  const base = book.baseDictionaryId ?? '';
  return base.startsWith('builtin:dia-') || base === BUILTIN_FULL_CANTONESE_ID || base === 'yue' || isSiniticDialectId(base);
}

/**
 * Resolve a legacy or retired dictionary ID (`builtin:dia-<removed>`) into either a surviving
 * built-in dictionary ID, a matching pinned MCPDict replacement, or `null` if unavailable.
 */
export function resolveLegacyDictionaryId(rawId: string | undefined): string | null {
  if (!rawId) return null;
  if (findManagedDictionary(rawId)) return rawId;
  if (rawId.startsWith('builtin:dia-')) {
    const mapped = resolveLegacySiniticDialectId(rawId);
    if (mapped) {
      const targetId = `builtin:dia-${mapped}`;
      if (findManagedDictionary(targetId)) return targetId;
    }
    const pinnedReplacement = pinnedMcpDictBooks.value.find(
      (b) => b.sourceMeta?.supersedesDictIds?.includes(rawId),
    );
    if (pinnedReplacement) return pinnedReplacement.id;
  }
  return null;
}

/** Concise high-priority call tags (custom/pinned/MCPDict dictionaries + primary language routes) to avoid tag-wall bloat. */
export function listPriorityCallTagChips(): ActiveCallTagChip[] {
  const chips: ActiveCallTagChip[] = [];
  const seenKeys = new Set<string>();
  const pinnedSet = new Set(pinnedBuiltinDictIds.value);

  for (const dict of allManagedDictionaries.value) {
    if (supersededBuiltinDictIds.value.has(dict.id)) continue;
    const hasExplicitOverride = Object.prototype.hasOwnProperty.call(dictionaryAliasConfig.value.byDictionary, dict.id);
    const isPersonalOrPinned =
      dict.kind === 'personal'
      || dict.kind === 'dialect'
      || pinnedSet.has(dict.id)
      || hasExplicitOverride;
    if (!isPersonalOrPinned) continue;
    const aliases = getDictionaryCustomAliases(dict.id);
    for (const label of aliases.slice(0, 2)) {
      const key = canonicalAliasKey(label);
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);
      chips.push({
        tag: `【${label}】`,
        label,
        targetName: dict.name,
        targetId: dict.id,
        kind: 'dictionary',
      });
    }
  }

  for (const lang of ROUTED_LANGUAGE_IDS) {
    const targetId = routedLanguageDictionaryId(lang);
    const targetName = routedLanguageDictionaryName(lang);
    const firstLabel = getLanguageRouteAliases(lang)[0];
    if (!firstLabel) continue;
    const key = canonicalAliasKey(firstLabel);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    chips.push({
      tag: `【${firstLabel}】`,
      label: firstLabel,
      targetName,
      targetId,
      kind: 'language',
    });
  }

  return chips;
}
