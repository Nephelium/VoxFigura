import {
  HISTORICAL_CHINESE_SCHEMES,
  SINITIC_DIALECT_SCHEMES,
  mappingStandards,
  type HistoricalChineseSchemeId,
  type LyricsLanguage,
  type MappingStandard,
  type SiniticDialectId,
} from '@vocalcut/g2p';
import type { SelectOption } from '@/components/common/CustomSelect.vue';
import { DIALECT_PACKS } from '@/data/dialect-packs';
import { savedDialects, type SavedDialect } from '@/data/dialect-user-library';
import {
  BUILTIN_FULL_CANTONESE_ID,
  BUILTIN_KOREAN_ID,
  DEFAULT_HISTORICAL_CHINESE_ID,
  findManagedDictionary,
  historicalSchemeFromDictionaryId,
  isBuiltinDictionaryPinned,
  isDictionarySuperseded,
  mandarinStandardFromDictionaryId,
  pinnedBuiltinDictIds,
  resolveDialectProfileById,
  routedLanguageDictionaryId,
  siniticDialectFromDictionaryId,
  type ManagedDictionaryKind,
  type RoutedLanguageId,
} from '@/data/dictionary-registry';
import {
  DEFAULT_MANDARIN_STANDARD,
  mandarinDictionaryOptions,
  visibleMandarinStandards,
} from '@/data/pronunciation-dictionaries';
import {
  buildPersonalG2pMap,
  dictionaryPrefs,
  userLexiconBookEntryCount,
  userLexiconBooks,
  type LexiconLang,
  type UserLexiconBook,
} from '@/data/user-lexicon';

export interface ResolvedArrangerDictionary {
  /** Canonical dictionary identifier persisted on track/draft (`MappingStandard` bare string for Mandarin). */
  id: string;
  kind: ManagedDictionaryKind;
  shortLabel: string;
  name: string;
  impliedPrimaryLang?: LyricsLanguage;
  mandarinStandard: MappingStandard;
  historicalScheme: HistoricalChineseSchemeId | null;
  siniticDialect?: SiniticDialectId | null;
  dialect?: SavedDialect;
  personalBook?: UserLexiconBook;
  jaKanaOnly: boolean;
  useFullCantonese: boolean;
  useKoreanMfa: boolean;
}

const ROUTED_PERSONAL_LANGS: readonly ('zh' | 'en' | 'ja' | 'ko' | 'yue' | 'ltc' | 'ipa')[] = [
  'zh',
  'en',
  'ja',
  'ko',
  'yue',
  'ltc',
  'ipa',
];

function defaultMandarinStandard(): MappingStandard {
  const preferred = dictionaryPrefs.value.zhStandard;
  return mappingStandards.includes(preferred) ? preferred : DEFAULT_MANDARIN_STANDARD;
}

function formatMandarinShortLabel(std: MappingStandard): string {
  if (std.startsWith('Standard Chinese')) {
    return std.endsWith('严') ? '国标严' : '国标宽';
  }
  return std.replace(/^UntPhesoca([宽严])$/u, 'UntPhesoca $1式');
}

function formatMandarinFullName(std: MappingStandard): string {
  return mandarinDictionaryOptions.find((opt) => opt.value === std)?.label ?? std;
}

/**
 * Resolve any managed dictionary ID (Mandarin standard, 16 historical Chinese schemes,
 * full Cantonese, built-in/custom dialect packs, personal lexicon books, or foreign built-ins)
 * into a unified arranger descriptor. Bare Mandarin standard names are preserved for compatibility.
 */
export function resolveArrangerDictionary(
  rawId?: string,
  visited = new Set<string>(),
): ResolvedArrangerDictionary {
  const fallbackStd = defaultMandarinStandard();
  const trimmed = (rawId ?? '').trim();

  if (trimmed && !visited.has(trimmed)) {
    const bareMandarin = mandarinStandardFromDictionaryId(trimmed)
      ?? (mappingStandards.includes(trimmed as MappingStandard) ? (trimmed as MappingStandard) : undefined);
    if (bareMandarin) {
      return {
        id: bareMandarin,
        kind: 'mandarin',
        shortLabel: formatMandarinShortLabel(bareMandarin),
        name: formatMandarinFullName(bareMandarin),
        impliedPrimaryLang: 'zh',
        mandarinStandard: bareMandarin,
        historicalScheme: null,
        jaKanaOnly: false,
        useFullCantonese: false,
        useKoreanMfa: false,
      };
    }

    const historical = HISTORICAL_CHINESE_SCHEMES.find((scheme) => scheme.dictId === trimmed);
    if (historical) {
      return {
        id: historical.dictId,
        kind: 'historical',
        shortLabel: historical.shortLabel,
        name: historical.name,
        impliedPrimaryLang: 'ltc',
        mandarinStandard: fallbackStd,
        historicalScheme: historical.id,
        jaKanaOnly: false,
        useFullCantonese: false,
        useKoreanMfa: false,
      };
    }

    const sinitic = SINITIC_DIALECT_SCHEMES.find((scheme) => !scheme.catalogOnly && scheme.dictId === trimmed);
    if (sinitic) {
      return {
        id: sinitic.dictId,
        kind: 'sinitic',
        shortLabel: sinitic.shortLabel,
        name: sinitic.name,
        impliedPrimaryLang: 'zh',
        mandarinStandard: fallbackStd,
        historicalScheme: null,
        siniticDialect: sinitic.id,
        jaKanaOnly: false,
        useFullCantonese: false,
        useKoreanMfa: false,
      };
    }

    if (trimmed === BUILTIN_FULL_CANTONESE_ID) {
      return {
        id: BUILTIN_FULL_CANTONESE_ID,
        kind: 'cantonese',
        shortLabel: '完整粤拼',
        name: '粤语 · 完整粤拼词典',
        impliedPrimaryLang: 'yue',
        mandarinStandard: fallbackStd,
        historicalScheme: null,
        jaKanaOnly: false,
        useFullCantonese: true,
        useKoreanMfa: false,
      };
    }

    const dialect = resolveDialectProfileById(trimmed);
    if (dialect) {
      const isCustom = savedDialects.value.some((pack) => pack.id === trimmed);
      return {
        id: trimmed,
        kind: isCustom ? 'dialect' : 'preset',
        shortLabel: dialect.name,
        name: dialect.name,
        impliedPrimaryLang: dialect.base === 'yue' ? 'yue' : 'zh',
        mandarinStandard: fallbackStd,
        historicalScheme: null,
        dialect,
        jaKanaOnly: false,
        useFullCantonese: false,
        useKoreanMfa: false,
      };
    }

    const book = userLexiconBooks.value.find((item) => item.id === trimmed);
    if (book) {
      const nextVisited = new Set(visited);
      nextVisited.add(trimmed);
      const isMcpHistorical = isMcpHistoricalBook(book);
      const isStandaloneLtc =
        book.baseDictionaryId === 'external:ltc' ||
        book.baseDictionaryId === 'custom-oc-rules' ||
        Boolean(book.customOcRules) ||
        isMcpHistorical;
      const isStandaloneSinitic =
        book.baseDictionaryId === 'external:sinitic' ||
        (book.baseDictionaryId === 'external:mcpdict' && !isMcpHistorical);
      const base = book.baseDictionaryId && !isStandaloneLtc && !isStandaloneSinitic && !nextVisited.has(book.baseDictionaryId)
        ? resolveArrangerDictionary(book.baseDictionaryId, nextVisited)
        : undefined;
      return {
        id: book.id,
        kind: 'personal',
        shortLabel: book.sourceMeta?.shortName || book.name,
        name: book.sourceMeta?.provider === 'mcpdict' ? book.name : `个人词典 · ${book.name}`,
        impliedPrimaryLang: isStandaloneLtc ? 'ltc' : isStandaloneSinitic ? 'zh' : (book.baseDictionaryId ? base?.impliedPrimaryLang : undefined),
        mandarinStandard: base?.mandarinStandard ?? fallbackStd,
        historicalScheme: base?.historicalScheme ?? null,
        siniticDialect: base?.siniticDialect ?? null,
        dialect: base?.dialect,
        personalBook: book,
        jaKanaOnly: base?.jaKanaOnly ?? false,
        useFullCantonese: base?.useFullCantonese ?? false,
        useKoreanMfa: base?.useKoreanMfa ?? false,
      };
    }

    if (trimmed === 'english') {
      return {
        id: 'english',
        kind: 'english',
        shortLabel: '英语 CMUdict',
        name: '英语 · CMUdict',
        impliedPrimaryLang: 'en',
        mandarinStandard: fallbackStd,
        historicalScheme: null,
        jaKanaOnly: false,
        useFullCantonese: false,
        useKoreanMfa: false,
      };
    }

    if (trimmed === 'japanese') {
      return {
        id: 'japanese',
        kind: 'japanese',
        shortLabel: '日语 MFA',
        name: '日语 · MFA 词典',
        impliedPrimaryLang: 'ja',
        mandarinStandard: fallbackStd,
        historicalScheme: null,
        jaKanaOnly: false,
        useFullCantonese: false,
        useKoreanMfa: false,
      };
    }

    if (trimmed === 'kana') {
      return {
        id: 'kana',
        kind: 'kana',
        shortLabel: '日语假名',
        name: '日语 · 标准假名',
        impliedPrimaryLang: 'ja',
        mandarinStandard: fallbackStd,
        historicalScheme: null,
        jaKanaOnly: true,
        useFullCantonese: false,
        useKoreanMfa: false,
      };
    }

    if (trimmed === BUILTIN_KOREAN_ID) {
      return {
        id: BUILTIN_KOREAN_ID,
        kind: 'korean',
        shortLabel: '韩语 MFA',
        name: '韩语 · MFA 严式词典',
        impliedPrimaryLang: 'ko',
        mandarinStandard: fallbackStd,
        historicalScheme: null,
        jaKanaOnly: false,
        useFullCantonese: false,
        useKoreanMfa: true,
      };
    }
  }

  return {
    id: fallbackStd,
    kind: 'mandarin',
    shortLabel: formatMandarinShortLabel(fallbackStd),
    name: formatMandarinFullName(fallbackStd),
    impliedPrimaryLang: 'zh',
    mandarinStandard: fallbackStd,
    historicalScheme: null,
    jaKanaOnly: false,
    useFullCantonese: false,
    useKoreanMfa: false,
  };
}

export const DEFAULT_DIALECT_DICTIONARY_ID =
  SINITIC_DIALECT_SCHEMES.find((scheme) => !scheme.catalogOnly)?.dictId ?? BUILTIN_FULL_CANTONESE_ID;

export function isMandarinArrangerDictionary(dictId?: string): boolean {
  return resolveArrangerDictionary(dictId).kind === 'mandarin';
}

export function isDialectArrangerDictionary(dictId?: string): boolean {
  const resolved = resolveArrangerDictionary(dictId);
  if (
    resolved.kind === 'sinitic'
    || resolved.kind === 'cantonese'
    || resolved.kind === 'dialect'
    || resolved.kind === 'preset'
  ) {
    return true;
  }
  if (resolved.kind === 'personal') {
    const baseId = resolved.personalBook?.baseDictionaryId;
    return Boolean(
      resolved.siniticDialect != null
      || resolved.dialect != null
      || baseId === 'external:sinitic'
      || (baseId === 'external:mcpdict' && !isMcpHistoricalBook(resolved.personalBook))
      || baseId === BUILTIN_FULL_CANTONESE_ID,
    );
  }
  return false;
}

export function arrangerDictionaryShortLabel(dictId?: string): string {
  return resolveArrangerDictionary(dictId).shortLabel;
}

export function arrangerDictionaryFullName(dictId?: string): string {
  return resolveArrangerDictionary(dictId).name;
}

function isPersonalDialectBook(book: UserLexiconBook): boolean {
  const baseId = book.baseDictionaryId;
  if (!baseId) return false;
  if (baseId === 'external:mcpdict') {
    return !isMcpHistoricalBook(book);
  }
  return (
    baseId === 'external:sinitic'
    || baseId === BUILTIN_FULL_CANTONESE_ID
    || siniticDialectFromDictionaryId(baseId) !== null
    || Boolean(resolveDialectProfileById(baseId))
  );
}

export function isMcpHistoricalBook(book?: UserLexiconBook): boolean {
  if (!book || book.baseDictionaryId !== 'external:mcpdict') return false;
  if (book.sourceMeta?.isHistorical) return true;
  return /歷史|历史|上古|中古|近代|切韻|切韵|廣韻|广韵|韻圖|韵图|中原音韻|中原音韵|中唐|老國音|老国音|西儒耳目資/u.test(
    `${book.sourceMeta?.partition ?? ''} ${book.sourceMeta?.langName ?? ''}`,
  );
}

/** Build grouped options for the arranger dialect dictionary selector (built-in Sinitic, Cantonese, custom packs, and dialect books). */
export function buildArrangerDialectOptions(): SelectOption<string>[] {
  const personalDialectBooks = userLexiconBooks.value.filter(isPersonalDialectBook);
  const pinnedMcpBooks = personalDialectBooks.filter((b) => b.sourceMeta?.provider === 'mcpdict' && b.sourceMeta?.pinned !== false);
  const otherDialectBooks = personalDialectBooks.filter((b) => !(b.sourceMeta?.provider === 'mcpdict' && b.sourceMeta?.pinned !== false));
  const hideYueDemo = isDictionarySuperseded('yue');
  return [
    ...pinnedMcpBooks.map((book): SelectOption<string> => ({
      value: book.id,
      label: `${book.name} (${userLexiconBookEntryCount(book)})`,
      group: '已固定 · 汉字音典方言',
      keywords: `${book.sourceMeta?.region ?? ''} ${book.sourceMeta?.partition ?? ''} ${(book.callAliases ?? []).join(' ')}`,
    })),
    ...SINITIC_DIALECT_SCHEMES.filter((scheme) => !scheme.catalogOnly && !isDictionarySuperseded(scheme.dictId)).map((scheme): SelectOption<string> => ({
      value: scheme.dictId,
      label: scheme.name,
      group: '内置方言词典',
      keywords: scheme.defaultAliases.join(' '),
    })),
    {
      value: BUILTIN_FULL_CANTONESE_ID,
      label: '粤语 · 完整粤拼词典',
      group: '粤语与自定义方言',
    },
    ...savedDialects.value.map((pack): SelectOption<string> => ({
      value: pack.id,
      label: `方言 · ${pack.name}`,
      group: '粤语与自定义方言',
    })),
    ...(hideYueDemo ? [] : [{
      value: 'yue',
      label: `内置方言 · ${DIALECT_PACKS.yue.name}`,
      group: '粤语与自定义方言',
    } satisfies SelectOption<string>]),
    ...otherDialectBooks.map((book): SelectOption<string> => ({
      value: book.id,
      label: `个人方言 · ${book.name} (${userLexiconBookEntryCount(book)})`,
      group: '导入 / 个人方言词典',
    })),
  ];
}

/** Build grouped options for the arranger primary dictionary selector covering all system dictionaries. */
export function buildArrangerDictionaryOptions(): SelectOption<string>[] {
  const mandarinLabelByStd = new Map<string, string>(
    mandarinDictionaryOptions.map((opt) => [opt.value, opt.label]),
  );
  const pinnedMcpBooks = userLexiconBooks.value.filter(
    (b) => b.sourceMeta?.provider === 'mcpdict' && b.sourceMeta?.pinned !== false,
  );
  const otherPersonalBooks = userLexiconBooks.value.filter(
    (b) => !(b.sourceMeta?.provider === 'mcpdict' && b.sourceMeta?.pinned !== false),
  );
  const pinnedBuiltins: SelectOption<string>[] = [];
  for (const dictId of pinnedBuiltinDictIds.value) {
    if (isDictionarySuperseded(dictId)) continue;
    const hist = HISTORICAL_CHINESE_SCHEMES.find((s) => s.dictId === dictId);
    if (hist) {
      pinnedBuiltins.push({ value: hist.dictId, label: hist.name, group: '常用 / 已固定', keywords: hist.defaultAliases.join(' ') });
      continue;
    }
    const sin = SINITIC_DIALECT_SCHEMES.find((s) => !s.catalogOnly && s.dictId === dictId);
    if (sin) {
      pinnedBuiltins.push({ value: sin.dictId, label: sin.name, group: '常用 / 已固定', keywords: sin.defaultAliases.join(' ') });
    }
  }
  const hideYueDemo = isDictionarySuperseded('yue');
  return [
    ...pinnedMcpBooks.map((book): SelectOption<string> => ({
      value: book.id,
      label: `${book.name} (${userLexiconBookEntryCount(book)})`,
      group: '常用 / 已固定',
      keywords: `${book.sourceMeta?.region ?? ''} ${book.sourceMeta?.partition ?? ''} ${(book.callAliases ?? []).join(' ')}`,
    })),
    ...pinnedBuiltins,
    ...visibleMandarinStandards.map((std): SelectOption<string> => ({
      value: std,
      label: mandarinLabelByStd.get(std) ?? std,
      group: '普通话',
    })),
    ...HISTORICAL_CHINESE_SCHEMES.filter((scheme) => !isDictionarySuperseded(scheme.dictId)).map((scheme): SelectOption<string> => ({
      value: scheme.dictId,
      label: scheme.name,
      group: '古汉语拟音（上古至近代）',
      keywords: `${scheme.shortLabel} ${scheme.defaultAliases.join(' ')}`,
    })),
    ...SINITIC_DIALECT_SCHEMES.filter((scheme) => !scheme.catalogOnly && !isDictionarySuperseded(scheme.dictId)).map((scheme): SelectOption<string> => ({
      value: scheme.dictId,
      label: scheme.name,
      group: '内置方言词典',
      keywords: `${scheme.shortLabel} ${scheme.defaultAliases.join(' ')}`,
    })),
    {
      value: BUILTIN_FULL_CANTONESE_ID,
      label: '粤语 · 完整粤拼词典',
      group: '粤语与方言',
    },
    ...savedDialects.value.map((pack): SelectOption<string> => ({
      value: pack.id,
      label: `方言 · ${pack.name}`,
      group: '粤语与方言',
    })),
    ...(hideYueDemo ? [] : [{
      value: 'yue',
      label: `内置方言 · ${DIALECT_PACKS.yue.name}`,
      group: '粤语与方言',
    } satisfies SelectOption<string>]),
    ...otherPersonalBooks.map((book): SelectOption<string> => ({
      value: book.id,
      label: `${book.name} (${userLexiconBookEntryCount(book)})`,
      group: '个人自定义词典',
      keywords: (book.callAliases ?? []).join(' '),
    })),
    { value: 'english', label: '英语 · CMUdict', group: '外语内置词典' },
    { value: 'japanese', label: '日语 · MFA 词典', group: '外语内置词典' },
    { value: 'kana', label: '日语 · 标准假名', group: '外语内置词典' },
    { value: BUILTIN_KOREAN_ID, label: '韩语 · MFA 严式词典', group: '外语内置词典' },
  ];
}

/**
 * Align the track dictionary ID when the user changes track primary language,
 * preserving an already-compatible dictionary (e.g. a selected historical Chinese scheme).
 */
export function dictionaryIdForTrackLanguage(
  lang: LyricsLanguage,
  currentDictId?: string,
): string {
  const resolved = resolveArrangerDictionary(currentDictId);
  if (resolved.kind === 'personal' && !resolved.personalBook?.baseDictionaryId) {
    return resolved.id;
  }
  if (resolved.impliedPrimaryLang === lang) {
    return resolved.id;
  }
  if (lang === 'es') {
    return resolved.kind === 'mandarin' ? resolved.id : resolveArrangerDictionary().id;
  }
  const routed = routedLanguageDictionaryId(lang as RoutedLanguageId);
  return resolveArrangerDictionary(routed).id;
}

/**
 * Build per-language personal G2P maps matching ResearchMainView routing,
 * adding unscoped fallback entries when a generic personal lexicon book is explicitly selected.
 */
export function buildArrangerPersonalMaps(
  zhStd: MappingStandard,
  ltcStd: string = routedLanguageDictionaryId('ltc'),
  overrideBookId?: string,
  siniticStd?: string,
): Record<'zh' | 'en' | 'ja' | 'ko' | 'yue' | 'ltc' | 'ipa', Map<string, string[]>> {
  const overrideBook = overrideBookId
    ? userLexiconBooks.value.find((item) => item.id === overrideBookId)
    : undefined;
  const resolveBucketSource = (lang: 'zh' | 'en' | 'ja' | 'ko' | 'yue' | 'ltc' | 'ipa') => {
    if (overrideBook) {
      return { bookId: overrideBook.id, bypass: true };
    }
    if (lang === 'ipa') {
      return { bookId: undefined, bypass: Boolean(siniticStd) };
    }
    const routedId = routedLanguageDictionaryId(lang);
    const managed = findManagedDictionary(routedId);
    if (managed?.kind === 'personal') {
      return { bookId: managed.id, bypass: true };
    }
    return { bookId: undefined, bypass: false };
  };

  const out = {} as Record<'zh' | 'en' | 'ja' | 'ko' | 'yue' | 'ltc' | 'ipa', Map<string, string[]>>;
  for (const lang of ROUTED_PERSONAL_LANGS) {
    if (lang === 'ipa' && !overrideBook && !siniticStd) {
      out.ipa = new Map();
      continue;
    }
    const { bookId, bypass } = resolveBucketSource(lang);
    const std = lang === 'ltc' ? ltcStd : (lang === 'ipa' ? (siniticStd ?? zhStd) : zhStd);
    const map = buildPersonalG2pMap(std, bookId, bypass, new Set([lang]));
    // When a generic personal book (without baseDictionaryId) is explicitly active,
    // also surface entries saved under other standards as lower-priority fallbacks.
    if (overrideBook && (!overrideBook.baseDictionaryId || overrideBook.baseDictionaryId === 'external:sinitic' || overrideBook.baseDictionaryId === 'external:mcpdict')) {
      for (const entry of Object.values(overrideBook.entries)) {
        if (entry.language !== lang || entry.syllableIndex !== undefined) continue;
        const normKey = entry.word.normalize('NFC').toLowerCase().trim().replace(/\s+/gu, ' ');
        if (!map.has(normKey)) {
          map.set(normKey, [...new Set([entry.ipaJoined, ...(entry.altIpas ?? [])].filter(Boolean))]);
        }
      }
    }
    out[lang] = map;
  }
  return out;
}

/** Resolve the standard / personal-book scope used to look up or save a row in user lexicon. */
export function resolveRowLexiconContext(
  row: { language?: LexiconLang | 'ipa' },
  partDictId?: string,
): { standard: string; bookId?: string; bypassPrefGate: boolean } {
  const resolved = resolveArrangerDictionary(partDictId);
  const effectiveLtcStd = resolved.historicalScheme
    ? `builtin:ltc-${resolved.historicalScheme}`
    : routedLanguageDictionaryId('ltc') || DEFAULT_HISTORICAL_CHINESE_ID;
  const standard = row.language === 'ltc'
    ? (historicalSchemeFromDictionaryId(effectiveLtcStd) ? effectiveLtcStd : DEFAULT_HISTORICAL_CHINESE_ID)
    : row.language === 'ipa' && resolved.siniticDialect
      ? `builtin:dia-${resolved.siniticDialect}`
      : resolved.dialect
        ? resolved.dialect.id
        : resolved.mandarinStandard;

  if (resolved.personalBook) {
    return {
      standard,
      bookId: resolved.personalBook.id,
      bypassPrefGate: true,
    };
  }

  const routedLang =
    row.language === 'zh' ||
    row.language === 'en' ||
    row.language === 'ja' ||
    row.language === 'ko' ||
    row.language === 'yue' ||
    row.language === 'ltc'
      ? row.language
      : undefined;
  if (routedLang) {
    const routedManaged = findManagedDictionary(routedLanguageDictionaryId(routedLang));
    if (routedManaged?.kind === 'personal') {
      return {
        standard,
        bookId: routedManaged.id,
        bypassPrefGate: true,
      };
    }
  }

  return {
    standard,
    bookId: undefined,
    bypassPrefGate: false,
  };
}
