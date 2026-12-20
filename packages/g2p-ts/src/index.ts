export {
  mappingStandards,
  mandarinCharacters,
  parseMandarinParenAnnotation,
  stripMandarinParenAnnotations,
  resolveMandarinPinyinOverride,
  standards,
  addToneMark,
  displayEntry,
  variantKey,
  convertText,
  variantsFor,
  createDraft,
  type MappingStandard,
  type IpaStandard,
  type DisplayMode,
  type PageLayout,
  type IpaEntry,
  type MappedToken,
  type LiteralToken,
  type ConversionToken,
  type VariantOption,
  type MandarinIpaDraft,
  type MandarinParenAnnotation,
} from './state.ts';

export {
  untVersion,
  isUnt,
  untSyllable,
  untTranscription,
  untReading,
} from './unt.ts';

export {
  mandarinNonErhuaMeta,
  isErhuaSuffixChar,
  decideMandarinErhuaDefault,
  nextErhuaPairKey,
  type ErhuaDefaultDecision,
  type MandarinNonErhuaLexiconMeta,
} from './erhua.ts';

export {
  tonicMidi,
  readNumberedScore,
  type SongTonic,
  type SongNote,
  type SongScore,
  type ScorePreview,
} from './numbered-score.ts';

export {
  tokens,
  englishAbbreviationEnd,
  pauseMark,
  longPause,
  IPA_SPACE_PAUSE_MS,
  IPA_SHORT_PAUSE_MS,
  IPA_MEDIUM_PAUSE_MS,
  IPA_LONG_PAUSE_MS,
  EXTIPA_TIMED_PAUSE_MAX_MS,
  IPA_SPACE_PAUSE_TOKEN,
  EXTIPA_PAUSE_SOURCE,
  parseExtIpaPause,
  hasExtIpaPause,
  matchExtIpaPauseAt,
  stripExtIpaPauses,
  extractChunkOnlyPause,
  startsIpa,
  speechTokens,
  isKanaRun,
  mixedSpeechTokens,
  splitIpaSpanTokens,
  looksLikeBareIpaToken,
  parseLanguageBracketTag,
  extractLastLanguageBracketTag,
  type BracketLanguageTag,
  type ProsodyLangHint,
  type ParsedExtIpaPause,
  type ResolvedPauseDirective,
} from './text-tokens.ts';

export {
  needsEnglishDictionary,
  arpaToIpa,
  arpaToIpaSyllables,
  splitEnglishWordDisplay,
  parseCmu,
  loadCmu,
  parsePersonal,
  reviewText,
  type Lexicon,
  type ReadingRow,
  type ReviewTextOptions,
} from './text-readings.ts';

export {
  planReading,
  type SpeechUnit,
  type SpeechPlan,
  type EnglishEnding,
} from './text-prosody.ts';

export {
  sandhiSuggestions,
  isEnglishPhraseEnd,
  type SandhiRule,
  type SandhiSuggestion,
} from './text-sandhi.ts';

export {
  basicKanaReading,
  basicKanaInventory,
  narrowJapaneseMoraIpa,
  reviewKana,
  type KanaLexicon,
  type ReviewKanaOptions,
} from './kana-readings.ts';

export {
  normalizeJapaneseWord,
  japaneseShard,
  searchJapaneseWords,
  japaneseWordInventory,
  japaneseReadingsFor,
  type JapaneseEntry,
} from './japanese-dictionary.ts';

export {
  japaneseAccentShard,
  countMoras,
  computeTokyoMoraContour,
  analyzeJapaneseAccent,
  japaneseKanjiReadingsFor,
  type JapaneseAccentEntry,
  type JapaneseAccentMora,
  type JapaneseAccentPlan,
  type JapaneseKanjiSegment,
} from './japanese-accent.ts';

export {
  romajiToMoras,
  romajiToHiragana,
  isRomajiWord,
  reviewRomajiWord,
  reviewRomaji,
  type RomajiMoraToken,
} from './romaji-readings.ts';

export {
  loadCantoneseDictionary,
  lookupCantoneseHanRun,
  type CantoneseLexicon,
} from './cantonese-dictionary.ts';

export {
  SINITIC_DIALECT_SCHEMES,
  LEGACY_SINITIC_DIALECT_FALLBACKS,
  isSiniticDialectId,
  getSiniticDialectMeta,
  siniticDialectFromDictId,
  resolveLegacySiniticDialectId,
  loadSiniticDialectDictionary,
  isSiniticDialectDictionaryLoaded,
  getCachedSiniticDialectDictionary,
  lookupSiniticDialectHanRun,
  listSiniticDialectCatalogEntries,
  type SiniticDialectId,
  type SiniticDialectMeta,
  type SiniticDialectRowRecord,
  type SiniticDialectLexicon,
} from './sinitic-dialect-dictionary.ts';

export {
  HISTORICAL_CHINESE_SCHEMES,
  HISTORICAL_CHINESE_SCHEME_IDS,
  isHistoricalChineseSchemeId,
  historicalSchemeFromDictId,
  loadHistoricalChineseDictionary,
  isHistoricalChineseDictionaryLoaded,
  getCachedHistoricalChineseDictionary,
  lookupHistoricalChineseHanRun,
  lookupHistoricalCharDetails,
  listHistoricalChineseCatalogEntries,
  loadTraditionalToVariantsMap,
  loadHistoricalCorePositions,
  type HistoricalChineseSchemeId,
  type HistoricalChineseSchemeMeta,
  type HistoricalPositionMeta,
  type HistoricalCharEntry,
  type HistoricalSchemeReading,
  type HistoricalReadingDetail,
  type HistoricalChineseLexicon,
  type HistoricalCatalogSummaryEntry,
} from './historical-chinese-dictionary.ts';

export {
  isHangulRun,
  normalizeKoreanWord,
  applyKoreanPhonologyHangul,
  hangulSyllablesToSeoulM33Ipa,
  koreanWordToNarrowIpaSyllables,
  reviewKoreanWord,
  type KoreanLexicon,
} from './korean-g2p.ts';

export {
  koreanShard,
  searchKoreanWords,
  koreanWordInventory,
  koreanReadingsFor,
  type KoreanEntry,
} from './korean-dictionary.ts';

export {
  LYRICS_LANGUAGE_OPTIONS,
  isLyricsLanguage,
  jyutpingToNarrowIpa,
  isJyutpingToken,
  cantoneseHanziChoices,
  reviewJyutpingToken,
  spanishWordToNarrowIpaSyllables,
  reviewSpanishWord,
  type LyricsLanguage,
  type LanguageSelection,
  type LyricsLanguageOption,
} from './multilang-g2p.ts';

export { foldZhTradToSimp, zhScriptFallbackChars, zhScriptFallbackWords } from './zh-fold.ts';
