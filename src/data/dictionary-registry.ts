import { computed, ref } from 'vue';
import {
  mappingStandards,
  parseLanguageBracketTag,
  type BracketLanguageTag,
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
  userLexiconBooks,
  type UserLexiconBook,
} from './user-lexicon';
import { findMatchingCloseBrace, peelBraceTags } from './voqs-parser';

export type ManagedDictionaryKind =
  | 'personal'
  | 'dialect'
  | 'preset'
  | 'mandarin'
  | 'english'
  | 'kana'
  | 'japanese'
  | 'korean'
  | 'cantonese';

export interface ManagedDictionaryInfo {
  id: string;
  name: string;
  kind: ManagedDictionaryKind;
  builtin?: BuiltinDictionary;
  book?: UserLexiconBook;
  dialect?: SavedDialect;
  readonly: boolean;
}

export type RoutedLanguageId = 'zh' | 'en' | 'ja' | 'ko' | 'yue';

export const BUILTIN_KOREAN_ID = 'korean';
export const BUILTIN_FULL_CANTONESE_ID = 'builtin:yue-full';

export const DEFAULT_LANGUAGE_DISPLAY_ALIASES: Readonly<Record<RoutedLanguageId, readonly string[]>> = {
  zh: ['汉语', '中文', '普通话'],
  en: ['英语', '英文'],
  ja: ['日语', '日文'],
  ko: ['韩语', '韩文'],
  yue: ['粤语', '广东话'],
};

const COMPAT_LANGUAGE_ALIASES: Readonly<Record<string, RoutedLanguageId>> = {
  '汉语': 'zh', '中文': 'zh', '普通话': 'zh', '国语': 'zh', '华语': 'zh', '官话': 'zh',
  'zh': 'zh', 'zh-cn': 'zh', 'cmn': 'zh', 'mandarin': 'zh', 'chinese': 'zh',
  '英语': 'en', '英文': 'en', '美语': 'en', '英式英语': 'en', '美式英语': 'en',
  'en': 'en', 'en-us': 'en', 'en-gb': 'en', 'english': 'en',
  '日语': 'ja', '日文': 'ja', '日本语': 'ja',
  'ja': 'ja', 'jp': 'ja', 'japanese': 'ja',
  '韩语': 'ko', '韩文': 'ko', '朝鲜语': 'ko',
  'ko': 'ko', 'kr': 'ko', 'korean': 'ko',
  '粤语': 'yue', '广东话': 'yue', '广府话': 'yue', '白话': 'yue',
  'yue': 'yue', 'cantonese': 'yue',
};

export const ROUTED_LANGUAGE_LABELS: Readonly<Record<RoutedLanguageId, string>> = {
  zh: '汉语',
  en: '英语',
  ja: '日语',
  ko: '韩语',
  yue: '粤语',
};

export const BUILTIN_DICTIONARY_SOURCES: readonly ManagedDictionaryInfo[] = [
  ...mandarinDictionaryOptions.map(({ value, label }): ManagedDictionaryInfo => ({
    id: `mandarin:${value}`,
    name: label,
    kind: 'mandarin',
    builtin: { kind: 'mandarin', standard: value },
    readonly: true,
  })),
  {
    id: 'english',
    name: '英语 · CMUdict',
    kind: 'english',
    builtin: { kind: 'english' },
    readonly: true,
  },
  {
    id: 'kana',
    name: '日语 · 标准假名',
    kind: 'kana',
    builtin: { kind: 'kana' },
    readonly: true,
  },
  {
    id: 'japanese',
    name: '日语 · MFA 词典',
    kind: 'japanese',
    builtin: { kind: 'japanese' },
    readonly: true,
  },
  {
    id: BUILTIN_KOREAN_ID,
    name: '韩语 · MFA 严式词典',
    kind: 'korean',
    builtin: { kind: 'korean' },
    readonly: true,
  },
  {
    id: BUILTIN_FULL_CANTONESE_ID,
    name: '粤语 · 完整粤拼词典',
    kind: 'cantonese',
    builtin: { kind: 'cantonese' },
    readonly: true,
  },
];

interface StoredAliasConfig {
  /** Explicit per-dictionary trigger labels (without `【】`). */
  byDictionary: Record<string, string[]>;
  /** Explicit per-language default trigger labels (overrides DEFAULT_LANGUAGE_DISPLAY_ALIASES when present). */
  byLanguage: Partial<Record<RoutedLanguageId, string[]>>;
}

const STORAGE_ALIASES_KEY = 'vocalcut.dictionaryAliases.v1';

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
  return normalizeBracketAlias(raw).toLowerCase().replace(/\s+/gu, '');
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
        if (Array.isArray(list)) {
          byDictionary[id] = dedupeAliases(list.filter((v): v is string => typeof v === 'string'));
        }
      }
    }
    const byLanguage: Partial<Record<RoutedLanguageId, string[]>> = {};
    if (parsed.byLanguage && typeof parsed.byLanguage === 'object') {
      for (const lang of ['zh', 'en', 'ja', 'ko', 'yue'] as const) {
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
    readonly: false,
  })),
  ...BUILTIN_DICTIONARY_SOURCES,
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
  const candidate = prefs.yueDictionaryId || '';
  if (!candidate || candidate === BUILTIN_FULL_CANTONESE_ID) return BUILTIN_FULL_CANTONESE_ID;
  return findManagedDictionary(candidate) ? candidate : BUILTIN_FULL_CANTONESE_ID;
}

export function routedLanguageDictionaryName(lang: RoutedLanguageId): string {
  const id = routedLanguageDictionaryId(lang);
  if (id === BUILTIN_FULL_CANTONESE_ID) return '粤语 · 完整粤拼词典';
  return findManagedDictionary(id)?.name ?? id;
}

export function mandarinStandardFromDictionaryId(id: string | undefined): MappingStandard | undefined {
  if (!id?.startsWith('mandarin:')) return undefined;
  const std = id.slice('mandarin:'.length) as MappingStandard;
  return mappingStandards.includes(std) ? std : undefined;
}

/** Direct custom call aliases configured on a specific dictionary ID. */
export function getDictionaryCustomAliases(dictId: string): string[] {
  return [...(dictionaryAliasConfig.value.byDictionary[dictId] ?? [])];
}

/** Language-route default display aliases (editable). */
export function getLanguageRouteAliases(lang: RoutedLanguageId): string[] {
  const custom = dictionaryAliasConfig.value.byLanguage[lang];
  if (custom !== undefined) return [...custom];
  return [...DEFAULT_LANGUAGE_DISPLAY_ALIASES[lang]];
}

/** Languages currently routed to this dictionary ID in synthesis dictionary settings. */
export function routedLanguagesForDictionary(dictId: string): RoutedLanguageId[] {
  return (['zh', 'en', 'ja', 'ko', 'yue'] as const).filter((lang) => routedLanguageDictionaryId(lang) === dictId);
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
    const aliases = dictionaryAliasConfig.value.byDictionary[dict.id] ?? [];
    if (aliases.some((alias) => canonicalAliasKey(alias) === key)) {
      return { kind: 'dictionary', id: dict.id, label: dict.name };
    }
  }

  // 2. Language-routed default bindings (explicit user-edited list first, then built-in compat aliases if not disabled).
  for (const lang of ['zh', 'en', 'ja', 'ko', 'yue'] as const) {
    const langAliases = getLanguageRouteAliases(lang);
    if (langAliases.some((alias) => canonicalAliasKey(alias) === key)) {
      return {
        kind: 'language',
        id: lang,
        label: `${ROUTED_LANGUAGE_LABELS[lang]}默认词典（${routedLanguageDictionaryName(lang)}）`,
      };
    }
  }
  const compatLang = COMPAT_LANGUAGE_ALIASES[key];
  if (compatLang && dictionaryAliasConfig.value.byLanguage[compatLang] === undefined) {
    return {
      kind: 'language',
      id: compatLang,
      label: `${ROUTED_LANGUAGE_LABELS[compatLang]}默认词典（${routedLanguageDictionaryName(compatLang)}）`,
    };
  }

  // 3. Built-in system directives (Arabic, Persian, Spanish, IPA, Auto).
  const sysTag = parseLanguageBracketTag(`【${normalizeBracketAlias(rawAlias)}】`);
  if (sysTag && !(['zh', 'en', 'ja', 'ko', 'yue'] as const).includes(sysTag as RoutedLanguageId)) {
    return { kind: 'system', id: sysTag, label: `系统语言/模式（${sysTag}）` };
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
  const updatedByDict: Record<string, string[]> = {};
  for (const [id, existing] of Object.entries(dictionaryAliasConfig.value.byDictionary)) {
    if (id === dictId) continue;
    const filtered = existing.filter((item) => !nextKeys.has(canonicalAliasKey(item)));
    if (filtered.length > 0) updatedByDict[id] = filtered;
  }
  if (next.length > 0) {
    updatedByDict[dictId] = next;
  }
  dictionaryAliasConfig.value = {
    ...dictionaryAliasConfig.value,
    byDictionary: updatedByDict,
  };
  persistAliasConfig();
  return next;
}

export function addDictionaryAlias(dictId: string, rawAlias: string): { ok: boolean; alias?: string; error?: string } {
  const clean = normalizeBracketAlias(rawAlias);
  if (!clean) return { ok: false, error: '请输入有效的调用名称（1–24 字）' };
  const current = getDictionaryCustomAliases(dictId);
  if (current.some((item) => canonicalAliasKey(item) === canonicalAliasKey(clean))) {
    return { ok: false, error: `本词典已包含调用方式「【${clean}】」` };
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
  for (const other of ['zh', 'en', 'ja', 'ko', 'yue'] as const) {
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
    const aliases = dictionaryAliasConfig.value.byDictionary[dict.id] ?? [];
    if (aliases.some((alias) => canonicalAliasKey(alias) === key)) {
      return {
        rawTag: `【${label}】`,
        label,
        kind: 'dictionary',
        dictionaryId: dict.id,
      };
    }
  }

  // 2. Routed language trigger labels (zh / en / ja / ko / yue)
  for (const lang of ['zh', 'en', 'ja', 'ko', 'yue'] as const) {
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
  if (sysTag && !(['zh', 'en', 'ja', 'ko', 'yue'] as const).includes(sysTag as RoutedLanguageId)) {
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
  if (dict.kind === 'personal') {
    const baseId = dict.book?.baseDictionaryId ?? '';
    if (baseId.startsWith('mandarin:')) return 'zh';
    if (baseId === 'english') return 'en';
    if (baseId === 'kana' || baseId === 'japanese') return 'ja';
    if (baseId === BUILTIN_KOREAN_ID) return 'ko';
    if (baseId === BUILTIN_FULL_CANTONESE_ID) return 'yue';
    return null;
  }
  if (dict.kind === 'dialect' || dict.kind === 'preset') {
    if (dict.dialect?.base === 'yue') return 'yue';
    return 'zh';
  }
  return null;
}

export function directiveProsodyHint(directive: ResolvedBracketDirective | null | undefined): ProsodyLangHint | undefined {
  const tag = directiveToBracketLanguageTag(directive);
  if (!tag || tag === 'auto') return undefined;
  if (tag === 'yue') return 'zh';
  if (tag === 'es') return 'ipa';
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

  // 2. Language-routed default display tags (`【汉语】【中文】【英语】【英文】【日语】【韩语】【粤语】`, etc.).
  for (const lang of ['zh', 'en', 'ja', 'ko', 'yue'] as const) {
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
