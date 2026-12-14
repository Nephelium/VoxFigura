<script lang="ts">
import { shallowRef as rememberFiles } from 'vue';

interface LocalWorkspaceFile {
  id: string;
  name: string;
  relativePath: string;
  ext: string;
  sizeKb: number;
  file?: File;
}
const localFiles = rememberFiles<LocalWorkspaceFile[]>([]);
const loadedAnnotationRecording = rememberFiles<{
  raw: File;
  rawAudio: AudioBuffer;
  cleanAudio?: AudioBuffer;
  denoised: boolean;
  uploadedTextGrid?: import('@vocalcut/core').TextGridDocument | null;
  uploadedTextGridName?: string;
} | null>(null);
</script>

<script setup lang="ts">
import {
  annotationSource,
  collectEditedReferencePhoneIds,
  referenceForClip,
  resolveEffectiveAnnotationSpeakerWav,
  shouldUseAnnotationSourceSpeaker as shouldUseSourceSpeakerHelper,
} from './annotation-reference-context';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, watchEffect } from 'vue';
import ModuleGuideButton from '@/components/guide/ModuleGuideButton.vue';
import SendAudioMenu, { type SendAudioMenuItem } from '@/components/common/SendAudioMenu.vue';
import { publishPanelSnapshot } from '@/data/panel-snapshots';
import {
  getSavedCorpusDirectory, pickCorpusDirectory, readCorpusDirectory, saveCorpusDirectory,
  supportsCorpusDirectoryPicker, type CorpusDirectoryHandle, type CorpusFile,
} from './corpus-directory';
import {
  PRESSURE_LIMIT_PA,
  SAMPLE_RATE_HZ,
  applyDialectSandhi,
  isValidF0Hz,
  msToSamples,
  parseTextGrid,
  samplesToMs,
  type Clip,
  type F0PinPoint,
  type PhonationAnchor,
  type SandhiSyllableInput,
  type SegmentAnchor,
  type Syllable,
  type TextGridDocument,
  type TractDelta,
  type TractParamName,
} from '@vocalcut/core';
import {
  EXTIPA_TIMED_PAUSE_MAX_MS,
  HISTORICAL_CHINESE_SCHEMES,
  IPA_SPACE_PAUSE_MS,
  SINITIC_DIALECT_SCHEMES,
  analyzeJapaneseAccent,
  extractChunkOnlyPause,
  extractLastLanguageBracketTag,
  foldZhTradToSimp,
  getCachedHistoricalChineseDictionary,
  getCachedSiniticDialectDictionary,
  japaneseKanjiReadingsFor,
  koreanReadingsFor,
  loadCantoneseDictionary,
  loadCmu,
  loadHistoricalChineseDictionary,
  loadSiniticDialectDictionary,
  reviewText, japaneseReadingsFor, type BracketLanguageTag, type CantoneseLexicon,
  type HistoricalChineseLexicon, type HistoricalChineseSchemeId, type KanaLexicon, type KoreanLexicon,
  type SiniticDialectId, type SiniticDialectLexicon,
  mappingStandards,
  type Lexicon,
  type MappingStandard,
  type ReadingRow,
} from '@vocalcut/g2p';
import { M27Adapter } from '@vocalcut/model-adapters';
import { interpM27AnimState } from '@/vendor/m27-tract-studio/tract-renderer.js';
import {
  VTL_PARAM_META,
  defaultTractParams,
  tractArray19ToRecord,
  tractRecordToArray19,
  useWorkbenchStore,
  type PlayAudioOptions,
  type WorkbenchCommand,
  type SynthesisInfo,
} from '@/stores/workbench';
import {
  cloneTractExtras,
  DEFAULT_TRACT_EXTRAS,
  preloadPtbIpaPresets,
  ptbPresetsVersion,
  type TractPoseExtras,
} from '@/data/ptb-ipa-presets';
import { getCurrentPageScale } from '@/styles/skin-registry';
import type { SelectOption } from '@/components/common/CustomSelect.vue';
import VocalTractViewport from '@/components/common/VocalTractViewport.vue';
import CustomSelect from '@/components/common/CustomSelect.vue';
import { applyPeakAudioGain, synthesisGainMode, voiceRenderLabels, voiceRenderMode, type VoiceRenderMode } from '@/data/voice-renderer';
import SplitPane from '@/components/common/SplitPane.vue';
import CompactSlider from '@/components/common/CompactSlider.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import SpeakerReferenceSelect from '@/components/common/SpeakerReferenceSelect.vue';
import { localModelsRevision } from '@/data/local-models';
import {
  DEFAULT_SPEAKER_REFERENCE_NAME,
  effectiveSpeakerBaseF0Hz,
  speakerReferenceId,
  speakerReferenceRevision,
} from '@/data/synthesis-speaker';
import { textPoseSource } from '@/data/ipa-pose-source';
import { resolveSyllablePoseSource } from './annotation-audio';
import { positionDictionaryPopover } from './dictionary-popover';
import { needsKanaReading, resolveKanaPhones } from './japanese-annotation';
import ResearchTimeline from './ResearchTimeline.vue';
import {
  syncSyllableTextFromSegments,
  trackFrameAt,
  waveSampleRate,
  withImportedTractFrames,
  type AnnotationTractFrame,
} from './annotation-edit';
import {
  detectLeadingTrailingSilence,
  exciseAudioBufferRange,
  exciseClipAndControlsRange,
  exciseM27TrajectoryRange,
  exciseSeries50Hz,
  exciseTextGridRange,
} from './audio-cut';
import { metricsFromVtlSnapshot, readRealPeaks } from '@/data/vtl-acoustic';
import { changedAudioSpans, currentAnnotationControls, replaceRenderedSpans } from './annotation-return';
import {
  activeDictionaryEntryTarget,
  audioBufferFile,
  openPronunciationDictionaryManager,
  pendingDictionaryEntryHandoff,
  pendingPianoPitch,
  pendingSynthesisText,
  arrangerSource,
  arrangerStageOrigin,
  arrangerStageTarget,
  sendWorkspaceAudio,
  takeWorkspaceAudio,
  type AudioDestination,
} from '@/data/workspace-transfer';
import { denoiseFile } from '@/data/denoise';
import { clipFromTextGrid, readTextGridFile } from '@/data/textgrid-alignment';
import {
  buildJapaneseAccentClipData,
  effectiveTextProsodyEnabled,
  extractMixedProsodyRuns,
  mapProsodyRunDurationsMs,
  mapProsodyRunPhoneDurationsMs,
  mapProsodyRunPitchToTimeline,
  mapProsodyRunTrailingPausesMs,
  predictSpeechProsody,
  textProsodyEnabled,
} from '@/data/prosody-model';
import { splitTextIntoSentences, type SentenceLanguage } from '@/data/sentence-compiler';
import { synthesizeClipBySentences } from './sentence-synthesis';
import { RECORDED_IPA_SET_ID, ipaPoseSetRevision, ipaPoseSets, isUserModifiedIpaPose, loadDefaultIpaPoses, loadModelDefaultIpaPoses, prepareModelDefaultIpaSynthesis, selectedIpaPoseSetId } from '@/data/ipa-pose-sets';
import {
  formatVowelChartLabel,
  isRoundedVowelSymbol,
  loadVowelMeasurements,
  measureSavedVowelPoses,
  vowelSymbolKey,
  type VowelReferenceMode,
} from '@/data/ipa-vowel-measurements';
import { buildSyllableQtaTargets, combineIpaDiacritic, parseIpaSuprasegmentals, phoneTraits, poseLookupIpa, usesTrialReferenceTrajectory } from '@/data/ipa-segments';
import { formatUserLexiconIpa } from '@/data/user-lexicon';
import { copyTextToClipboard } from '@/components/common/clipboard';
import { unmarkedIpaPitchMode } from './control-pitch';
import {
  computePhraseDeclinationSt,
  connectedRuleDurationScale,
  DEFAULT_SPEECH_RATE_MULTIPLIER,
  formatSpeechRateLabel,
  isSegmentVoicedAt,
  normalizeSpeechRateMultiplier,
  rescaleClipForSpeechRate,
  resolveSyllableToneAnchors,
  SPEECH_RATE_MULTIPLIERS,
  speechPhoneDurations,
  speechRateToDurationScale,
  speechStopTiming,
} from '@/data/speech-timing';
import {
  CONSONANT_FLOOR_MODE_OPTIONS,
  CONSONANT_FLOOR_MS_RANGE,
  CONSONANT_FLOOR_RATIO_PCT_RANGE,
  DEFAULT_CONSONANT_FLOOR,
  DEFAULT_EQUAL_SYLLABLE_DURATION,
  EQUAL_SYLLABLE_BASE_MS_RANGE,
  applySpeechTimingPolicy,
  captureSpeechTimingSkeleton,
  computeClipTimingStamp,
  isConsonantFloorActive,
  isConsonantFloorMode,
  skeletonMatchesClip,
  validateConsonantFloorMs,
  validateConsonantFloorRatioPct,
  validateEqualSyllableBaseMs,
  type ConsonantFloorConfig,
  type EqualSyllableDurationConfig,
  type SpeechTimingSkeleton,
} from '@/data/consonant-timing';
import { buildPhonationAnchorsFromVoqsSyllables, parseVoqsScopedText, voqsReadingChunks, type ActiveVoqsState } from '@/data/voqs-parser';
import {
  activeUserEntryCount,
  activeUserLexiconBook,
  buildPersonalG2pMap,
  createUserLexiconBook,
  dictionaryPrefs,
  ensureUserLexiconBookLoaded,
  exportUserLexiconJson,
  importUserLexiconJson,
  isPersonalOverrideBook,
  isStandaloneDialectBook,
  isStandaloneExternalBook,
  isStandaloneHistoricalBook,
  isUserLexiconBookLoaded,
  lookupUserLexiconEntry,
  lookupUserLexiconReading,
  personalOverrideBooks,
  setUserLexiconStorageErrorHandler,
  updateDictionaryPrefs,
  userLexiconBookEntryCount,
  userLexiconBooks,
  userLexiconRevision,
} from '@/data/user-lexicon';
import { fetchIpaReferences, ipaReferenceUrl } from '@/data/ipa-reference-library';
import { coreDialect, planDialect, savedDialects, tokenizeDialect, toneDigits } from '@/data/dialect-user-library';
import {
  BUILTIN_FULL_CANTONESE_ID,
  BUILTIN_KOREAN_ID,
  DEFAULT_HISTORICAL_CHINESE_ID,
  directiveToBracketLanguageTag,
  findManagedDictionary,
  getDictionaryCustomAliases,
  getLanguageRouteAliases,
  historicalSchemeFromDictionaryId,
  isBookCompatibleWithLanguage,
  isDialectCompatibleBook,
  isDictionarySuperseded,
  listActiveCallTagChips,
  listAllPinnedDictionaries,
  listPriorityCallTagChips,
  mandarinStandardFromDictionaryId,
  registerImportedDictionaryAliases,
  resolveDialectProfileById,
  routedLanguageDictionaryId,
  routedLanguageDictionaryName,
  siniticDialectFromDictionaryId,
  splitTextByDictionaryDirectives,
  type ResolvedBracketDirective,
} from '@/data/dictionary-registry';
import { ensureCustomOcRuleLexicon, getCachedCustomOcRuleLexicon } from '@/data/custom-oc-rules';
import { hasSavedProsodyState, scaleContourForReferenceF0 } from '@/data/lexicon-prosody';
import { builtInDialectProfile, mandarinDictionaryOptions } from '@/data/pronunciation-dictionaries';
import { speechLexiconSelection, trackIpaNotation } from './speech-lexicon';
import {
  buildDictionaryEntryCompiledData,
  buildEntryIpaFromClip,
  buildF0PinSegments,
  buildFragmentFromSavedProsody,
  clipLangForDictionarySource,
  compileDialectTextFragment,
  dedupePhonationResetAnchors,
  type CompiledClipFragment,
} from './dictionary-synthesis';
import { useOnboardingStore } from '@/stores/onboarding';
import {
  saveCurrentEntryToDictionary,
  saveCurrentSyllableToDictionary,
} from './dictionary-save';
import { buildQuickIpaClip, buildQuickIpaGroups, canSynthesizeQuickIpa, findQuickIpaTake, quickIpaKey, type QuickIpaCatalog, type QuickIpaGroup } from './quick-ipa';
import AssignIpaPoseModal from './AssignIpaPoseModal.vue';
import { createFirstUserSynthesisNoticeTracker } from './first-synthesis-notice';
import { createLiveTractPlayer } from './tract-audition';
import { BUILTIN_CORPUS_SAMPLES, fetchOnboardingProjectFile } from '@/data/onboarding-samples';
import {
  CORPUS_DRAG_MIME,
  QUICK_IPA_ITEMS,
  SPEAKER_OPTIONS,
  blobToBase64,
  buildSegmentsForSyllable,
  corpusDragFileRegistry,
  downloadTextFile,
  encodeMonoWavBase64,
  estimateSyllableNaturalDurationMs,
  extractSegmentExtras,
  getFullPoseForIpa,
  ipaFavorites,
  customIpaPoses,
  poseOverridesForSet,
  replaceSegmentIpa,
  splitIpaToPhonemes,
  type QuickIpaItem,
} from './research-utils';
import {
  buildPtbLipFrontData,
  clientXToSectionIndex,
  computeAreaReadouts,
  drawPtbAreaChart,
  drawPtbSectionChart, sectionView,
  drawPtbSpectrumChart,
  drawPtbVowelSpace,
  invalidateChartThemeCache,
  isSnapshotNasalCoupled,
  panVowelSpaceAxes,
  readPeaks,
  zoomVowelSpaceAxes,
  type PtbPoseSnapshot,
  type VowelCoordinateScale,
  type VowelReferencePoint,
  type VowelSpaceAxes,
  type VowelTrailPoint,
} from './ptb-physics-charts';
import {
  getCachedVtlPose,
  isVtlPosePendingOrCached,
  prefetchVtlPoseBatch,
  resolveVtlPose,
  type PoseRequest,
} from '@/data/vtl-pose-client';

const store = useWorkbenchStore();

// Resizable layout dimensions (SplitPane persisted)
const leftW = ref(252);
const dockHeight = ref(382);
const upperRightPairRef = ref<HTMLElement | null>(null);
const upperPairWidth = ref(1200);
const tractSplitRatio = ref(0.44);
try {
  const savedTractRatio = Number(localStorage.getItem('vocalcut.researchTractRatio'));
  if (savedTractRatio >= 0.25 && savedTractRatio <= 0.72) tractSplitRatio.value = savedTractRatio;
} catch {
  // retain default split
}
const tractPaneW = computed({
  get: () => {
    const avail = Math.max(640, upperPairWidth.value - 6);
    const minW = Math.min(340, Math.round(avail * 0.3));
    const maxW = Math.max(minW, avail - Math.min(440, Math.round(avail * 0.36)));
    return Math.max(minW, Math.min(maxW, Math.round(avail * tractSplitRatio.value)));
  },
  set: (px: number) => {
    const avail = Math.max(640, upperPairWidth.value - 6);
    const ratio = Math.max(0.25, Math.min(0.72, px / avail));
    tractSplitRatio.value = ratio;
    try {
      localStorage.setItem('vocalcut.researchTractRatio', ratio.toFixed(4));
    } catch {
      // ignore storage errors
    }
  },
});
const corpusDrawerOpen = ref(false);
const corpusDragging = ref(false);
const tractParamsOpen = ref(false);

// Select options replacing native select elements (AGENTS.md §5.3)
const vowelSourceOptions: ReadonlyArray<SelectOption<VowelReferenceMode>> = [
  { value: 'recorded', label: '原音' },
  { value: 'transfer', label: '构型' },
];
const vowelScaleOptions: ReadonlyArray<SelectOption<VowelCoordinateScale>> = [
  { value: 'logarithmic', label: '对数' },
  { value: 'linear', label: '线性' },
];
const reconstructLangOptions: ReadonlyArray<SelectOption<'auto' | 'zh' | 'en'>> = [
  { value: 'auto', label: '自动识别语言' },
  { value: 'zh', label: '普通话 (中文)' },
  { value: 'en', label: '英语 (English)' },
];
const isDialectScopedBook = isStandaloneDialectBook;
const isHistoricalScopedBook = isStandaloneHistoricalBook;

const dialectPackOptions = computed<SelectOption<string>[]>(() => {
  const mcpDialectBooks = userLexiconBooks.value.filter(isDialectCompatibleBook);
  return [
    { value: '', label: '不启用全局方言（按各语种与【标签】混排）', group: '默认模式' },
    ...mcpDialectBooks.map((book): SelectOption<string> => ({
      value: book.id,
      label: `${book.name} (${userLexiconBookEntryCount(book)})`,
      group: book.sourceMeta?.provider === 'mcpdict' ? '汉字音典 / 导入方言' : '导入方言词典',
      keywords: `${book.sourceMeta?.region ?? ''} ${book.sourceMeta?.partition ?? ''} ${(book.callAliases ?? []).join(' ')}`,
    })),
    ...SINITIC_DIALECT_SCHEMES.filter((s) => !s.catalogOnly && !isDictionarySuperseded(s.dictId)).map((s): SelectOption<string> => ({
      value: s.dictId,
      label: s.name,
      group: '内置方言词典',
      keywords: `${s.shortLabel} ${s.defaultAliases.join(' ')}`,
    })),
    ...savedDialects.value.map((pack): SelectOption<string> => ({
      value: pack.id,
      label: `方言 · ${pack.name}`,
      group: '自定义方言包',
    })),
  ];
});
const zhDictionaryOptions = computed<SelectOption<string>[]>(() => [
  ...mandarinDictionaryOptions.map((opt) => ({ value: `mandarin:${opt.value}`, label: opt.label })),
  ...userLexiconBooks.value.filter((b) => isBookCompatibleWithLanguage(b, 'zh')).map((book) => ({ value: book.id, label: `个人词典 · ${book.name}` })),
  ...savedDialects.value.map((pack) => ({ value: pack.id, label: `方言词典 · ${pack.name}` })),
]);
const enDictionaryOptions = computed<SelectOption<string>[]>(() => [
  { value: 'english:personal', label: '英语 · CMUdict + 个人词典优先（支持多音节切分）' },
  { value: 'english:only', label: '仅使用内置英语 · CMUdict' },
  ...userLexiconBooks.value.filter((b) => isBookCompatibleWithLanguage(b, 'en')).map((book) => ({ value: `book:${book.id}`, label: `个人词典优先 · ${book.name}` })),
]);
const jaDictionaryOptions = computed<SelectOption<string>[]>(() => [
  { value: 'japanese:personal', label: '日语 · MFA 词典 + 个人词典优先' },
  { value: 'japanese:only', label: '仅使用内置日语 · MFA 词典' },
  { value: 'kana:personal', label: '日语 · 标准假名 + 个人词典优先' },
  { value: 'kana:only', label: '仅使用内置日语 · 标准假名' },
  ...userLexiconBooks.value.filter((b) => isBookCompatibleWithLanguage(b, 'ja')).map((book) => ({ value: `book:${book.id}`, label: `个人词典优先 · ${book.name}` })),
]);
const koDictionaryOptions = computed<SelectOption<string>[]>(() => [
  { value: `${BUILTIN_KOREAN_ID}:personal`, label: '韩语 · MFA 严式词典 + 个人词典优先' },
  { value: `${BUILTIN_KOREAN_ID}:only`, label: '仅使用内置韩语 · MFA 严式词典' },
  ...userLexiconBooks.value.filter((b) => isBookCompatibleWithLanguage(b, 'ko')).map((book) => ({ value: `book:${book.id}`, label: `个人词典优先 · ${book.name}` })),
]);
const yueDictionaryOptions = computed<SelectOption<string>[]>(() => [
  { value: BUILTIN_FULL_CANTONESE_ID, label: '粤语 · 完整粤拼词典' },
  ...savedDialects.value.map((pack) => ({ value: pack.id, label: `方言词典 · ${pack.name}` })),
  ...userLexiconBooks.value.filter((b) => isBookCompatibleWithLanguage(b, 'yue')).map((book) => ({ value: book.id, label: `个人词典 · ${book.name}` })),
]);
const ltcDictionaryOptions = computed<SelectOption<string>[]>(() => [
  ...HISTORICAL_CHINESE_SCHEMES.filter((s) => !isDictionarySuperseded(s.dictId)).map((s) => ({
    value: s.dictId,
    label: s.name,
    keywords: `${s.shortLabel} ${s.defaultAliases.join(' ')}`,
  })),
  ...userLexiconBooks.value
    .filter((b) => isBookCompatibleWithLanguage(b, 'ltc'))
    .map((book) => ({ value: book.id, label: `外挂 / 古音 · ${book.name}` })),
]);
const saveTargetDictionaryOptions = computed<SelectOption<string>[]>(() => [
  ...personalOverrideBooks.value.map((book) => ({
    value: book.id,
    label: `个人词典 · ${book.name} (${userLexiconBookEntryCount(book)})`,
    group: '个人词典',
  })),
  ...userLexiconBooks.value
    .filter((book) => isStandaloneExternalBook(book))
    .map((book) => ({
      value: book.id,
      label: `外挂 / 已固定 · ${book.name} (${userLexiconBookEntryCount(book)})`,
      group: '外挂 / 已固定词典',
    })),
  ...savedDialects.value.map((pack) => ({
    value: pack.id,
    label: `方言词典 · ${pack.name} (${pack.lexicon.length})`,
    group: '自定义方言包',
  })),
]);
const userLexiconBookOptions = computed<SelectOption<string>[]>(() =>
  personalOverrideBooks.value.map((book) => ({
    value: book.id,
    label: `${book.name} (${userLexiconBookEntryCount(book)})`,
  })),
);
const pinnedQuickItems = computed(() =>
  listAllPinnedDictionaries().map((info) => {
    const customAlias = getDictionaryCustomAliases(info.id)[0];
    const schemeTag =
      info.builtin?.kind === 'historical'
        ? HISTORICAL_CHINESE_SCHEMES.find((s) => s.id === info.builtin?.schemeId)?.defaultAliases[0]
        : info.builtin?.kind === 'sinitic'
          ? SINITIC_DIALECT_SCHEMES.find((s) => s.id === info.builtin?.dialectId)?.defaultAliases[0]
          : info.builtin?.kind === 'mandarin'
            ? getLanguageRouteAliases('zh')[0]
            : info.builtin?.kind === 'english'
              ? getLanguageRouteAliases('en')[0]
              : info.builtin?.kind === 'japanese' || info.builtin?.kind === 'kana'
                ? getLanguageRouteAliases('ja')[0]
                : info.builtin?.kind === 'korean'
                  ? getLanguageRouteAliases('ko')[0]
                  : info.builtin?.kind === 'cantonese'
                    ? getLanguageRouteAliases('yue')[0]
                    : undefined;
    const tag = customAlias || schemeTag || '';
    const isPersonal = Boolean(info.book && isPersonalOverrideBook(info.book));
    return {
      id: info.id,
      name: info.name,
      tag: tag ? `【${tag}】` : '',
      isPersonal,
      hint: tag ? `点击插入 【${tag}】` : isPersonal ? `点击切换为当前个人词典「${info.name}」` : info.name,
    };
  }),
);
function onPickPinnedQuickItem(item: (typeof pinnedQuickItems.value)[number]): void {
  if (item.tag) {
    insertDirectiveTag(item.tag);
    return;
  }
  if (item.isPersonal) {
    updateDictionaryPrefs({ activeBookId: item.id });
    runG2pReview();
    store.pushToast(`已切换当前个人词典为「${item.name}」`, 'success', 2000);
  }
}
const activeCallTagChips = computed(() => listActiveCallTagChips());
const priorityCallTagChips = computed(() => listPriorityCallTagChips());
const showAllCallTags = ref(false);
const callTagFilter = ref('');
const visibleCallTagChips = computed(() => {
  const base = showAllCallTags.value ? activeCallTagChips.value : priorityCallTagChips.value;
  const q = foldZhTradToSimp(callTagFilter.value.trim()).toLowerCase();
  if (!q) return base;
  return activeCallTagChips.value.filter(
    (chip) =>
      foldZhTradToSimp(chip.tag).toLowerCase().includes(q)
      || foldZhTradToSimp(chip.targetName).toLowerCase().includes(q),
  );
});

// Top G2P & Multi-Language Dictionary Controls (T-45)
const g2pText = ref(store.project.value.clips[store.activeClipId.value]?.source?.lyrics ?? '');
const g2pInputRef = ref<HTMLInputElement | null>(null);
const mandarinStandards = mappingStandards;
const preferredMapping = store.project.value.clips[store.activeClipId.value]?.source?.transcription ?? '';
const g2pStandard = ref<string>(
  resolveDialectProfileById(preferredMapping)
    ? preferredMapping
    : dictionaryPrefs.value.dialectPackId && resolveDialectProfileById(dictionaryPrefs.value.dialectPackId)
      ? dictionaryPrefs.value.dialectPackId
      : mandarinStandards.some((item) => item === preferredMapping)
        ? preferredMapping
        : dictionaryPrefs.value.zhStandard,
);
if (mandarinStandards.some((item) => item === g2pStandard.value)) {
  updateDictionaryPrefs({ zhStandard: g2pStandard.value as MappingStandard });
}
const mandarinStandardOptions = mandarinDictionaryOptions;
const selectedDictionary = computed(() => resolveDialectProfileById(g2pStandard.value));
const selectedGlobalSiniticDictId = computed(() => {
  if (selectedDictionary.value) return '';
  const id = dictionaryPrefs.value.dialectPackId || '';
  if (!id) return '';
  const managed = findManagedDictionary(id);
  if (managed?.kind === 'sinitic') return id;
  if (managed?.kind === 'personal' && managed.book && isDialectScopedBook(managed.book)) return id;
  return '';
});
const globalDialectDirective = computed<ResolvedBracketDirective | null>(() => {
  const id = selectedGlobalSiniticDictId.value;
  if (!id) return null;
  const managed = findManagedDictionary(id);
  return {
    rawTag: '',
    label: managed?.name ?? id,
    kind: 'dictionary',
    dictionaryId: id,
  };
});
const activeDictButtonLabel = computed(() => {
  if (selectedDictionary.value) return `方言 · ${selectedDictionary.value.name}`;
  if (selectedGlobalSiniticDictId.value) {
    const name = findManagedDictionary(selectedGlobalSiniticDictId.value)?.name ?? selectedGlobalSiniticDictId.value;
    return `方言 · ${name}`;
  }
  return '词典管理';
});
const activeDictButtonTitle = computed(() => {
  const parts = [
    `普通话：${routedLanguageDictionaryName('zh')}`,
    `英语：${routedLanguageDictionaryName('en')}`,
    `日语：${routedLanguageDictionaryName('ja')}`,
    `韩语：${routedLanguageDictionaryName('ko')}`,
    `粤语：${routedLanguageDictionaryName('yue')}`,
    `古汉语：${routedLanguageDictionaryName('ltc')}`,
  ];
  if (selectedDictionary.value) parts.unshift(`全局方言：${selectedDictionary.value.name}`);
  else if (selectedGlobalSiniticDictId.value) parts.unshift(`全局方言：${findManagedDictionary(selectedGlobalSiniticDictId.value)?.name ?? selectedGlobalSiniticDictId.value}`);
  return `词典管理（${parts.join(' · ')}）`;
});

const zhDictionarySelectValue = computed(() => routedLanguageDictionaryId('zh'));
const enDictionarySelectValue = computed(() => {
  const id = routedLanguageDictionaryId('en');
  if (id === 'english') return dictionaryPrefs.value.enMode === 'cmudict-only' ? 'english:only' : 'english:personal';
  return `book:${id}`;
});
const jaDictionarySelectValue = computed(() => {
  const id = routedLanguageDictionaryId('ja');
  if (id === 'kana') return dictionaryPrefs.value.jaMode === 'standard-only' ? 'kana:only' : 'kana:personal';
  if (id === 'japanese') return dictionaryPrefs.value.jaMode === 'standard-only' ? 'japanese:only' : 'japanese:personal';
  return `book:${id}`;
});
const koDictionarySelectValue = computed(() => {
  const id = routedLanguageDictionaryId('ko');
  if (id === BUILTIN_KOREAN_ID) {
    return dictionaryPrefs.value.koMode === 'standard-only' ? `${BUILTIN_KOREAN_ID}:only` : `${BUILTIN_KOREAN_ID}:personal`;
  }
  return `book:${id}`;
});
const yueDictionarySelectValue = computed(() => routedLanguageDictionaryId('yue'));
const ltcDictionarySelectValue = computed(() => routedLanguageDictionaryId('ltc'));

function selectZhDictionary(val: string): void {
  const std = mandarinStandardFromDictionaryId(val);
  if (std) {
    if (!selectedDictionary.value) g2pStandard.value = std;
    updateDictionaryPrefs({ zhStandard: std, zhDictionaryId: val });
  } else {
    updateDictionaryPrefs({ zhDictionaryId: val });
  }
  runG2pReview();
}
function selectEnDictionary(val: string): void {
  if (val === 'english:only') {
    updateDictionaryPrefs({ enDictionaryId: 'english', enMode: 'cmudict-only' });
  } else if (val === 'english:personal') {
    updateDictionaryPrefs({ enDictionaryId: 'english', enMode: 'cmudict-personal' });
  } else if (val.startsWith('book:')) {
    updateDictionaryPrefs({ enDictionaryId: val.slice(5), enMode: 'cmudict-personal' });
  }
  runG2pReview();
}
function selectJaDictionary(val: string): void {
  if (val === 'japanese:only') {
    updateDictionaryPrefs({ jaDictionaryId: 'japanese', jaMode: 'standard-only' });
  } else if (val === 'japanese:personal') {
    updateDictionaryPrefs({ jaDictionaryId: 'japanese', jaMode: 'standard-personal' });
  } else if (val === 'kana:only') {
    updateDictionaryPrefs({ jaDictionaryId: 'kana', jaMode: 'standard-only' });
  } else if (val === 'kana:personal') {
    updateDictionaryPrefs({ jaDictionaryId: 'kana', jaMode: 'standard-personal' });
  } else if (val.startsWith('book:')) {
    updateDictionaryPrefs({ jaDictionaryId: val.slice(5), jaMode: 'standard-personal' });
  }
  runG2pReview();
}
function selectKoDictionary(val: string): void {
  if (val === `${BUILTIN_KOREAN_ID}:only`) {
    updateDictionaryPrefs({ koDictionaryId: BUILTIN_KOREAN_ID, koMode: 'standard-only' });
  } else if (val === `${BUILTIN_KOREAN_ID}:personal`) {
    updateDictionaryPrefs({ koDictionaryId: BUILTIN_KOREAN_ID, koMode: 'standard-personal' });
  } else if (val.startsWith('book:')) {
    updateDictionaryPrefs({ koDictionaryId: val.slice(5), koMode: 'standard-personal' });
  }
  runG2pReview();
}
function selectYueDictionary(val: string): void {
  updateDictionaryPrefs({ yueDictionaryId: val === BUILTIN_FULL_CANTONESE_ID ? '' : val });
  runG2pReview();
}
function isExternalLtcManaged(managed: ReturnType<typeof findManagedDictionary>): boolean {
  return Boolean(managed?.kind === 'personal' && managed.book && isHistoricalScopedBook(managed.book));
}
function isExternalSiniticManaged(managed: ReturnType<typeof findManagedDictionary>): boolean {
  return Boolean(managed?.kind === 'personal' && managed.book && isDialectScopedBook(managed.book));
}
function customOcRuleBookOf(managed: ReturnType<typeof findManagedDictionary>) {
  return managed?.kind === 'personal' && managed.book?.customOcRules ? managed.book : undefined;
}
let ltcSelectSequence = 0;
let reviewSequence = 0;
let viewUnmounted = false;

function selectLtcDictionary(val: string): void {
  const nextId = val || DEFAULT_HISTORICAL_CHINESE_ID;
  const seq = ++ltcSelectSequence;
  updateDictionaryPrefs({ ltcDictionaryId: nextId });
  const managed = findManagedDictionary(nextId);
  const customBook = customOcRuleBookOf(managed);
  if (customBook?.customOcRules) {
    void ensureCustomOcRuleLexicon(customBook.id, customBook.customOcRules)
      .catch(() => undefined)
      .finally(() => {
        if (!viewUnmounted && seq === ltcSelectSequence && dictionaryPrefs.value.ltcDictionaryId === nextId) {
          runG2pReview();
        }
      });
    return;
  }
  if (isExternalLtcManaged(managed)) {
    runG2pReview();
    return;
  }
  const scheme = historicalSchemeFromDictionaryId(nextId) ?? historicalSchemeFromDictionaryId(managed?.book?.baseDictionaryId) ?? 'unt';
  void ensureLtcLexicon(scheme)
    .catch(() => undefined)
    .finally(() => {
      if (!viewUnmounted && seq === ltcSelectSequence && dictionaryPrefs.value.ltcDictionaryId === nextId) {
        runG2pReview();
      }
    });
}
function selectDialectPack(packId: string): void {
  const legacyProfile = packId ? resolveDialectProfileById(packId) : undefined;
  g2pStandard.value = legacyProfile ? packId : dictionaryPrefs.value.zhStandard;
  updateDictionaryPrefs({ dialectPackId: packId });
  if (packId && !legacyProfile && findManagedDictionary(packId)?.kind === 'personal' && !isUserLexiconBookLoaded(packId)) {
    void ensureUserLexiconBookLoaded(packId).then(() => runG2pReview());
    return;
  }
  runG2pReview();
}
function insertDirectiveTag(tag: string): void {
  const input = g2pInputRef.value;
  if (!input) {
    g2pText.value = `${tag}${g2pText.value}`;
    return;
  }
  const start = input.selectionStart ?? g2pText.value.length;
  const end = input.selectionEnd ?? start;
  const next = `${g2pText.value.slice(0, start)}${tag}${g2pText.value.slice(end)}`;
  g2pText.value = next;
  void nextTick(() => {
    input.focus();
    const pos = start + tag.length;
    input.setSelectionRange(pos, pos);
  });
}
const dialectTokens = computed(() => selectedDictionary.value ? tokenizeDialect(g2pText.value.trim(), selectedDictionary.value.lexicon) : []);
const dialectChoices = ref<Record<string, number>>({});
watch([g2pText, g2pStandard], () => {
  dialectChoices.value = {};
  runG2pReview();
});
const cmuLexicon = ref<Lexicon>(new Map());
const yueLexiconRef = ref<CantoneseLexicon | undefined>(undefined);
const missingHistoricalReview = computed<HistoricalMissingItem[]>(() =>
  reviewRows.value
    .filter((row) => row.missingInLexicon && !row.ipa)
    .map((row) => ({ word: row.word, schemeId: row.missingSchemeId })),
);

const missingHistoricalReviewNotice = computed(() =>
  missingHistoricalReview.value.length > 0
    ? formatHistoricalMissingNotice(missingHistoricalReview.value)
    : '',
);

const reviewRows = ref<ReadingRow[]>([]);

const activeVoice = computed(() => store.project.value.voices[store.activeVoiceId.value]);
const speakerModel = computed<string>({
  get: () => activeVoice.value?.speaker ?? 'JD2',
  set: (val) => {
    store.executeCommand({
      type: 'project.set_speaker',
      label: `切换说话人 ${val}`,
      payload: { voice_id: store.activeVoiceId.value, speaker: val },
    });
    void preloadPtbIpaPresets(val);
    void store.requestVtlPose(store.currentTractParams.value, val, store.currentTractExtras.value);
  },
});

// Upper Deck Vocal Tract & Physics Trio controls
const showLabels = ref(true);
const showTractGrid = ref(true);
const showHead = ref(true);
const hfMaxHz = ref<5000 | 8000>(5000);

// Top Bar File Open + Slide-Over Corpus Directory Drawer & Global Synthesis Mode (T-07, T-25)
const dropActive = ref(false);
const openFileInputRef = ref<HTMLInputElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const dirInputRef = ref<HTMLInputElement | null>(null);
const lexiconImportInputRef = ref<HTMLInputElement | null>(null);
const isDenoising = ref(false);
const annotationPlaybackSource = ref<'recording' | 'edited' | 'synthesis'>(loadedAnnotationRecording.value ? 'recording' : 'synthesis');
// T-07: Bind directly to global `voiceRenderMode` (deprecated localStorage['vocalcut.annotation.synth-mode.v1'])
const annotationRenderMode = voiceRenderMode;
const annotationModes: SelectOption<VoiceRenderMode>[] = [
  { value: 'neural', label: voiceRenderLabels.neural },
  { value: 'physical', label: voiceRenderLabels.physical },
];

async function decodeRecording(file: File): Promise<AudioBuffer> {
  const bytes = await file.arrayBuffer();
  const rate = waveSampleRate(bytes) ?? SAMPLE_RATE_HZ;
  const ctx = new OfflineAudioContext(1, 1, rate >= 8000 && rate <= 192000 ? rate : SAMPLE_RATE_HZ);
  const decoded = await ctx.decodeAudioData(bytes);
  if (synthesisGainMode.value === 'peak') applyPeakAudioGain(decoded);
  return decoded;
}

function showRecordingVersion(denoised: boolean): void {
  const recording = loadedAnnotationRecording.value;
  if (!recording || (denoised && !recording.cleanAudio)) return;
  const buffer = denoised ? recording.cleanAudio! : recording.rawAudio;
  annotationPlaybackIntent++;
  store.stopPlayback();
  annotationPlaybackSource.value = 'recording';
  loadedAnnotationRecording.value = { ...recording, denoised };
  store.annotationAudioBuffer.value = buffer;
  store.annotationAudioOffsetSmp.value = 0;
  store.lastAudioBuffer.value = buffer;
}

async function denoiseAnnotationRecording(): Promise<void> {
  const recording = loadedAnnotationRecording.value;
  if (!recording || isDenoising.value) return;
  if (recording.cleanAudio) {
    showRecordingVersion(true);
    return;
  }
  isDenoising.value = true;
  try {
    const clean = await denoiseFile(recording.raw);
    const cleanAudio = await decodeRecording(clean);
    if (loadedAnnotationRecording.value !== recording) return;
    loadedAnnotationRecording.value = { ...recording, cleanAudio };
    showRecordingVersion(true);
  } catch (error) {
    if (loadedAnnotationRecording.value === recording) {
      store.pushToast(error instanceof Error ? error.message : '录音降噪失败', 'warning');
    }
  } finally {
    isDenoising.value = false;
  }
}

watch(store.annotationResetVersion, () => {
  if (!store.annotationAudioBuffer.value) {
    loadedAnnotationRecording.value = null;
    annotationPlaybackSource.value = 'synthesis';
  }
});

const isEditedRecordingActive = computed(() => Boolean(store.editedAnnotationAudio.value
  && store.annotationAudioBuffer.value === store.editedAnnotationAudio.value));

function showEditedRecording(): void {
  const edited = store.editedAnnotationAudio.value;
  if (!edited) return;
  annotationPlaybackIntent++;
  store.stopPlayback();
  annotationPlaybackSource.value = 'edited';
  store.annotationAudioBuffer.value = edited;
  store.annotationAudioOffsetSmp.value = 0;
  store.lastAudioBuffer.value = edited;
}

watch(store.editedAnnotationAudio, (edited, previous) => {
  if (!loadedAnnotationRecording.value) return;
  if (edited) showEditedRecording();
  else if (store.annotationAudioBuffer.value === previous) {
    showRecordingVersion(loadedAnnotationRecording.value.denoised);
  }
});

// Compact Permanent Quick-Replace IPA Grid
const quickTab = ref<QuickIpaItem['category'] | 'favorites'>('vowel');
const focusedQuickIpa = ref<QuickIpaItem>(QUICK_IPA_ITEMS[0]);
const focusedQuickDiacritic = ref<QuickIpaItem>();
const catalogGroups = shallowRef<QuickIpaGroup[]>([]);
function buildFallbackQuickIpaGroups(): QuickIpaGroup[] {
  const byCategory: Record<QuickIpaItem['category'], QuickIpaItem[]> = {
    vowel: [],
    consonant: [],
    diacritic: [],
  };
  for (const item of QUICK_IPA_ITEMS) byCategory[item.category].push(item);
  const groups: QuickIpaGroup[] = [
    { label: '单元音', category: 'vowel', items: byCategory.vowel },
    { label: '常用辅音', category: 'consonant', items: byCategory.consonant },
    { label: '附加符号', category: 'diacritic', items: byCategory.diacritic },
  ];
  return groups.filter((g) => g.items.length > 0);
}

onMounted(async () => {
  try {
    const base = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');
    const res = await fetch(`${base}data/ipa-plus-catalog.json`);
    if (!res.ok) throw new Error();
    catalogGroups.value = buildQuickIpaGroups(await res.json() as QuickIpaCatalog);
  } catch {
    catalogGroups.value = buildFallbackQuickIpaGroups();
    store.pushToast('完整音标表载入失败，已切换至内置快捷音标表', 'warning');
  }
});
const catalogQuickIpa = computed(() => new Map(
  catalogGroups.value.filter(group => group.category !== 'diacritic')
    .flatMap(group => group.items.map(item => [quickIpaKey(item.symbol), item] as const)),
));
const quickGroups = computed(() => quickTab.value === 'favorites'
  ? [{ label: '常用音标', items: [...new Set(ipaFavorites.value.map(item => quickIpaKey(item.symbol)))]
    .flatMap(key => {
      const cat = catalogQuickIpa.value.get(key);
      if (cat) return [cat];
      const fav = ipaFavorites.value.find(item => quickIpaKey(item.symbol) === key);
      return fav ? [fav] : [];
    }) }]
  : catalogGroups.value.filter(group => group.category === quickTab.value));
const filteredQuickIpa = computed(() => quickGroups.value.flatMap(group=>group.items));

let upperPairObserver: ResizeObserver | undefined;
onMounted(() => {
  if (!upperRightPairRef.value || typeof ResizeObserver === 'undefined') return;
  upperPairObserver = new ResizeObserver(([entry]) => {
    if (entry.contentRect.width > 120) upperPairWidth.value = entry.contentRect.width;
  });
  upperPairObserver.observe(upperRightPairRef.value);
});
onBeforeUnmount(() => upperPairObserver?.disconnect());

// Selected Syllable & Phoneme(s)
const activeClip = computed(() => store.project.value.clips[store.activeClipId.value]);
const projectInput = ref<HTMLInputElement | null>(null);
const trackTranscription = computed(() => trackIpaNotation(activeClip.value));

type HistoricalMissingItem = { word: string; schemeId?: HistoricalChineseSchemeId | SiniticDialectId };

function formatHistoricalMissingNotice(
  items: readonly HistoricalMissingItem[],
  compiledSyllableCount?: number,
): string {
  const byScheme = new Map<HistoricalChineseSchemeId | SiniticDialectId | 'generic', string[]>();
  for (const item of items) {
    const ch = item.word.trim();
    if (!ch) continue;
    const key = item.schemeId ?? 'generic';
    const list = byScheme.get(key) ?? [];
    if (!list.includes(ch)) list.push(ch);
    byScheme.set(key, list);
  }
  const segments: string[] = [];
  let hasSchuessler = false;
  for (const [sid, chars] of byScheme.entries()) {
    if (sid === 'schuessler-oc' || sid === 'schuessler-lhan' || sid === 'sagart2019-oc') hasSchuessler = true;
    const label = sid === 'generic'
      ? '当前词典方案'
      : (HISTORICAL_CHINESE_SCHEMES.find((s) => s.id === sid)?.name ??
        SINITIC_DIALECT_SCHEMES.find((s) => s.id === sid)?.name ??
        sid);
    segments.push(`${label}未收录「${chars.join('、')}」`);
  }
  const detail = segments.join('；') || '当前词典方案存在未收录字';
  const hint = hasSchuessler
    ? '可改用【nulll】/【上古】PBOC、【王力上古】、【李方桂】、以 [IPA] 替换或写入个人词典'
    : '可以 [IPA] 替换、写入个人词典或切换其他方案';
  if (compiledSyllableCount !== undefined && compiledSyllableCount > 0) {
    return `已编译 ${compiledSyllableCount} 个音节：${detail}（已跳过且不回退普通话；${hint}）`;
  }
  return `${detail}，已按严格口径跳过且不回退普通话，${hint}`;
}

const copyingDraft = ref(false);
const hasDraft = computed(() => !!g2pText.value.trim() && g2pText.value.trim() !== activeClip.value?.source?.lyrics?.trim());

async function copyDraftNotation() {
  if (copyingDraft.value) return;
  copyingDraft.value = true;
  const text = g2pText.value.trim();
  const standard = g2pStandard.value;
  try {
    let groups: string[];
    const missingDraftItems: HistoricalMissingItem[] = [];
    const dictionary = selectedDictionary.value;
    if (dictionary) {
      groups = planDialect(dictionary, dialectTokens.value, dialectChoices.value).map(row => {
        const personal = lookupUserLexiconEntry(row.word, 'zh', { standard: dictionary.id });
        return formatUserLexiconIpa(personal?.ipaPhones ?? [row.ipa], 'ipa', personal?.toneLevels ?? row.levels);
      });
    } else {
      const parsed = parseVoqsScopedText(text);
      const zh = dictionaryPrefs.value.zhStandard;
      const defaultLtcDictId = routedLanguageDictionaryId('ltc');
      const split = splitTextByDictionaryDirectives(parsed.plainText, globalDialectDirective.value);
      const cmu = cmuLexicon.value.size ? cmuLexicon.value : await loadCmu();
      const kana = /[ぁ-ゖァ-ヶーｦ-ﾟ]/u.test(parsed.plainText) ? await japaneseReadingsFor(parsed.plainText) : undefined;
      const koLex = /[\uac00-\ud7a3]/u.test(parsed.plainText) ? await koreanReadingsFor(parsed.plainText) : undefined;
      groups = [];
      for (const seg of split.segments) {
        if (!seg.text.trim()) continue;
        const dir = seg.directive;
        const targetDictId = dir?.dictionaryId;
        const segBracketLang = directiveToBracketLanguageTag(dir);
        const managedDict = findManagedDictionary(targetDictId);
        const segMandarinStd = mandarinStandardFromDictionaryId(targetDictId)
          ?? mandarinStandardFromDictionaryId(managedDict?.book?.baseDictionaryId)
          ?? zh;
        const defaultLtcManaged = findManagedDictionary(defaultLtcDictId);
        const targetCustomBook =
          customOcRuleBookOf(managedDict) ??
          ((dir?.routedLang === 'ltc' || segBracketLang === 'ltc') && !targetDictId
            ? customOcRuleBookOf(defaultLtcManaged)
            : undefined);
        const isExternalLtcBook =
          isExternalLtcManaged(managedDict) ||
          ((dir?.routedLang === 'ltc' || segBracketLang === 'ltc') && !targetDictId && isExternalLtcManaged(defaultLtcManaged));
        const targetLtcScheme =
          targetCustomBook || isExternalLtcBook
            ? null
            : (historicalSchemeFromDictionaryId(targetDictId) ??
              historicalSchemeFromDictionaryId(managedDict?.book?.baseDictionaryId) ??
              (dir?.routedLang === 'ltc' || segBracketLang === 'ltc'
                ? (historicalSchemeFromDictionaryId(defaultLtcDictId) ?? 'unt')
                : null));
        const segLtcLex = targetCustomBook?.customOcRules
          ? await ensureCustomOcRuleLexicon(targetCustomBook.id, targetCustomBook.customOcRules)
          : (targetLtcScheme ? await ensureLtcLexicon(targetLtcScheme) : undefined);
        const segActiveLtcStd = targetLtcScheme ? `builtin:ltc-${targetLtcScheme}` : (targetCustomBook?.id ?? defaultLtcDictId);
        const targetSiniticId = isExternalSiniticManaged(managedDict)
          ? null
          : (siniticDialectFromDictionaryId(targetDictId) ?? siniticDialectFromDictionaryId(managedDict?.book?.baseDictionaryId));
        const segSiniticLex = targetSiniticId ? await ensureSiniticLexicon(targetSiniticId) : undefined;
        const segActiveSiniticStd = targetSiniticId ? `builtin:dia-${targetSiniticId}` : undefined;
        const needsYue =
          targetDictId === BUILTIN_FULL_CANTONESE_ID || dir?.routedLang === 'yue' || segBracketLang === 'yue';
        const segYueLex = needsYue ? await ensureYueLexicon() : undefined;
        const segPersonalBookId = managedDict?.kind === 'personal' ? managedDict.id : undefined;
        if (segPersonalBookId && !isUserLexiconBookLoaded(segPersonalBookId)) {
          await ensureUserLexiconBookLoaded(segPersonalBookId);
        }
        const personalByLang = buildLanguageRoutedPersonalMaps(
          segMandarinStd,
          segPersonalBookId,
          managedDict?.kind === 'personal' ? undefined : dir?.routedLang,
          segActiveLtcStd,
          segActiveSiniticStd,
        );
        const segParsed = parseVoqsScopedText(seg.text);
        for (const chunk of voqsReadingChunks(segParsed)) {
          const isJapanese = /[ぁ-ゖァ-ヶーｦ-ﾟ]/u.test(chunk.text) && /\p{Script=Han}/u.test(chunk.text);
          const kanji = isJapanese ? await japaneseKanjiReadingsFor(chunk.text) : undefined;
          const rows = reviewText(chunk.text, segMandarinStd, cmu, new Map(), kana, {
            continuesSentence: chunk.continuesSentence,
            primaryLang: kanji?.size ? 'ja' : undefined,
            initialLanguageTag: segBracketLang,
            jaKanji: kanji,
            yueLexicon: segYueLex,
            ltcLexicon: segLtcLex,
            siniticLexicon: segSiniticLex,
            koLexicon: koLex,
            personalByLang,
          });
          for (const row of rows.filter(item => item.word.trim())) {
            const lookupStd = row.language === 'ltc'
              ? segActiveLtcStd
              : (row.language === 'ipa' && segActiveSiniticStd ? segActiveSiniticStd : segMandarinStd);
            const entry = lookupUserLexiconReading(row, lookupStd, segPersonalBookId, Boolean(segPersonalBookId));
            const ipa = entry?.ipaJoined || row.ipa;
            if (!ipa && row.missingInLexicon) {
              missingDraftItems.push({ word: row.word, schemeId: row.missingSchemeId });
              continue;
            }
            if (!ipa || ipa.includes('?')) throw new Error('缺少「' + row.word + '」的读音，可用 [IPA] 指定');
            groups.push(ipa);
            if (row.pause >= 180) groups.push(row.pause >= 350 ? '‖' : '|');
          }
        }
      }
      if (missingDraftItems.length > 0) {
        throw new Error(formatHistoricalMissingNotice(missingDraftItems));
      }
    }
    if (text !== g2pText.value.trim() || standard !== g2pStandard.value) return;
    if (!groups.length) throw new Error('输入中没有可转写的音素');
    const copied = await copyTextToClipboard('[' + groups.join(' ').replace(/['’]/g, 'ˈ') + ']');
    store.pushToast(copied ? '已复制输入文本的音标' : '复制失败，请重试', copied ? 'success' : 'warning');
  } catch (error) {
    store.pushToast(error instanceof Error ? error.message : '无法转写输入文本', 'warning');
  } finally {
    copyingDraft.value = false;
  }
}

async function copyTrackTranscription() {
  const copied = await copyTextToClipboard(trackTranscription.value);
  store.pushToast(copied ? '已复制轨道音标' : '复制失败，可在音标栏中手动复制', copied ? 'success' : 'warning');
}

function saveSynthesisProject() {
  downloadTextFile(store.project.value.name + '.vcproj', store.exportProjectJson());
}
const speechRate = ref<number>(normalizeSpeechRateMultiplier(activeClip.value?.source?.speech_rate));
let suppressSpeechRateWatch = false;
const speechRateOptions = SPEECH_RATE_MULTIPLIERS.map((rate) => ({
  value: rate,
  label: formatSpeechRateLabel(rate),
  badge: Math.abs(rate - DEFAULT_SPEECH_RATE_MULTIPLIER) < 1e-6 ? '标准' : undefined,
}));

const speechConsonantFloor = ref<ConsonantFloorConfig>({ ...DEFAULT_CONSONANT_FLOOR });
const equalSyllableDuration = ref<EqualSyllableDurationConfig>({ ...DEFAULT_EQUAL_SYLLABLE_DURATION });
const effectiveEqualSyllableTargetMs = computed(() =>
  Math.max(55, Math.round(equalSyllableDuration.value.baseMs * speechRateToDurationScale(speechRate.value))),
);
let speechTimingBaseSkeleton: SpeechTimingSkeleton | null = null;
let lastSpeechTimingStamp = '';

interface SpeechTimingControlState {
  rate: number;
  floor: ConsonantFloorConfig;
  equal: EqualSyllableDurationConfig;
}

function snapshotSpeechTimingState(): SpeechTimingControlState {
  return {
    rate: speechRate.value,
    floor: { ...speechConsonantFloor.value },
    equal: { ...equalSyllableDuration.value },
  };
}

function restoreSpeechTimingState(state: SpeechTimingControlState): void {
  suppressSpeechRateWatch = true;
  speechRate.value = state.rate;
  speechConsonantFloor.value = { ...state.floor };
  equalSyllableDuration.value = { ...state.equal };
  void nextTick(() => {
    suppressSpeechRateWatch = false;
  });
}

function applyActiveTimingPolicyToCompiled(
  clip: Clip,
  f0Pins: Array<{ id: string; points: F0PinPoint[] }>,
  voqsAnchors: PhonationAnchor[],
  rate: number,
): {
  clip: Clip;
  f0Pins: Array<{ id: string; points: F0PinPoint[] }>;
  voqsAnchors: PhonationAnchor[];
  skeleton: SpeechTimingSkeleton;
  appliedStamp: string;
  effectiveEqualSyllableMs?: number;
} {
  const dedupedAnchors = dedupePhonationResetAnchors(voqsAnchors);
  const skeleton = captureSpeechTimingSkeleton(clip, rate);
  const floorCfg = speechConsonantFloor.value;
  const equalCfg = equalSyllableDuration.value;
  if (!isConsonantFloorActive(floorCfg) && !equalCfg.enabled) {
    return {
      clip,
      f0Pins,
      voqsAnchors: dedupedAnchors,
      skeleton,
      appliedStamp: computeClipTimingStamp(clip),
    };
  }

  const anchorMap: Record<string, PhonationAnchor> = {};
  dedupedAnchors.forEach((anc, idx) => {
    anchorMap[`anc_${idx}`] = anc;
  });
  const pinSegments = buildF0PinSegments(f0Pins);
  const applied = applySpeechTimingPolicy(
    clip,
    {
      phonation_anchors: anchorMap,
      f0_pins: pinSegments,
    },
    {
      consonantFloor: floorCfg,
      equalDuration: equalCfg,
      rateScale: speechRateToDurationScale(rate),
    },
  );
  const nextPins = applied.retimed.f0_pins.map((seg) => ({
    id: seg.id,
    points: seg.points,
  }));
  const nextAnchors = dedupedAnchors.map((anc, idx) => applied.retimed.phonation_anchors[`anc_${idx}`] ?? anc);
  return {
    clip: applied.clip,
    f0Pins: nextPins,
    voqsAnchors: nextAnchors,
    skeleton,
    appliedStamp: computeClipTimingStamp(applied.clip),
    effectiveEqualSyllableMs: applied.effectiveEqualSyllableMs,
  };
}

function applyLiveSpeechTimingChange(
  nextState: SpeechTimingControlState,
  prevState: SpeechTimingControlState,
  commandLabel: string,
  formatToast: (applied: { clip: Clip; effectiveEqualSyllableMs?: number }) => string,
  deferredToast: string,
): boolean {
  const clip = activeClip.value;
  if (!clip || !clip.syllable_order.length || loadedAnnotationRecording.value) {
    restoreSpeechTimingState(nextState);
    store.pushToast(deferredToast, 'info', 2400);
    return false;
  }

  const prevStamp = computeClipTimingStamp(clip);
  const hadValidSkeleton = Boolean(
    speechTimingBaseSkeleton &&
      skeletonMatchesClip(speechTimingBaseSkeleton, clip) &&
      lastSpeechTimingStamp === prevStamp,
  );
  if (!hadValidSkeleton) {
    speechTimingBaseSkeleton = captureSpeechTimingSkeleton(clip, prevState.rate);
  }
  const activeSkeleton = speechTimingBaseSkeleton!;
  const rateFactor = speechRateToDurationScale(nextState.rate) / speechRateToDurationScale(prevState.rate);
  const skeletonFactor = speechRateToDurationScale(nextState.rate) / speechRateToDurationScale(activeSkeleton.baseRate);

  const usePolicy =
    isConsonantFloorActive(nextState.floor) ||
    nextState.equal.enabled ||
    isConsonantFloorActive(prevState.floor) ||
    prevState.equal.enabled ||
    hadValidSkeleton;

  const rescaled = usePolicy
    ? applySpeechTimingPolicy(
        clip,
        {
          phonation_anchors: store.project.value.phonation_anchors,
          f0_pins: store.project.value.f0_pins ?? [],
        },
        {
          consonantFloor: nextState.floor,
          equalDuration: nextState.equal,
          rateScale: speechRateToDurationScale(nextState.rate),
          skeleton: activeSkeleton,
          durationFactor: skeletonFactor,
        },
      )
    : rescaleClipForSpeechRate(
        clip,
        {
          phonation_anchors: store.project.value.phonation_anchors,
          f0_pins: store.project.value.f0_pins ?? [],
        },
        rateFactor,
      );

  const nextStamp = computeClipTimingStamp(rescaled.clip);
  const rateChanged = Math.abs(nextState.rate - prevState.rate) > 1e-6;

  const res = store.executeCommand(
    {
      type: 'clip.edit',
      label: commandLabel,
      payload: {
        clip: { ...rescaled.clip, source: { ...rescaled.clip.source, speech_rate: nextState.rate } },
        retimed: rescaled.retimed,
      },
    },
    {
      localEdit: {
        undo: () => {
          restoreSpeechTimingState(prevState);
          lastSpeechTimingStamp = prevStamp;
          if (rateChanged && activeDictionaryEntryTarget.value?.appliedRateScale) {
            activeDictionaryEntryTarget.value = {
              ...activeDictionaryEntryTarget.value,
              appliedRateScale: activeDictionaryEntryTarget.value.appliedRateScale / rateFactor,
            };
          }
        },
        redo: () => {
          restoreSpeechTimingState(nextState);
          lastSpeechTimingStamp = nextStamp;
          if (rateChanged && activeDictionaryEntryTarget.value?.appliedRateScale) {
            activeDictionaryEntryTarget.value = {
              ...activeDictionaryEntryTarget.value,
              appliedRateScale: activeDictionaryEntryTarget.value.appliedRateScale * rateFactor,
            };
          }
        },
      },
    },
  );
  const effectiveEqualMs =
    'effectiveEqualSyllableMs' in rescaled && typeof rescaled.effectiveEqualSyllableMs === 'number'
      ? rescaled.effectiveEqualSyllableMs
      : undefined;
  if (res.ok) {
    restoreSpeechTimingState(nextState);
    lastSpeechTimingStamp = nextStamp;
    if (rateChanged && activeDictionaryEntryTarget.value?.appliedRateScale) {
      activeDictionaryEntryTarget.value = {
        ...activeDictionaryEntryTarget.value,
        appliedRateScale: activeDictionaryEntryTarget.value.appliedRateScale * rateFactor,
      };
    }
    store.clearAnnotationAudio();
    store.playheadSmp.value = Math.min(store.playheadSmp.value, Math.max(0, rescaled.clip.end_smp - 1));
    store.pushToast(
      formatToast({
        clip: rescaled.clip,
        effectiveEqualSyllableMs: effectiveEqualMs,
      }),
      'success',
      2400,
    );
    return true;
  }
  restoreSpeechTimingState(prevState);
  return false;
}

function updateSpeechConsonantFloorMode(rawMode: string | number): void {
  const mode = String(rawMode);
  if (!isConsonantFloorMode(mode) || speechConsonantFloor.value.mode === mode) return;
  const prevState = snapshotSpeechTimingState();
  const nextFloor: ConsonantFloorConfig = { ...prevState.floor, mode };
  const nextState: SpeechTimingControlState = { ...prevState, floor: nextFloor };
  const desc =
    mode === 'off'
      ? '已关闭送气音与擦音下限'
      : mode === 'min_ms'
        ? `送气音与擦音最小时长 ${nextFloor.minMs} ms`
        : `送气音与擦音最小比例 ${nextFloor.minRatioPct}%`;
  applyLiveSpeechTimingChange(
    nextState,
    prevState,
    '切换送气音与擦音下限模式',
    ({ clip }) => `${desc}（总时长 ${(clip.end_smp / SAMPLE_RATE_HZ).toFixed(2)} s）`,
    `${desc}，将在下次编译入轨时生效`,
  );
}

function updateSpeechConsonantFloorValue(event: Event): void {
  const element = event.target as HTMLInputElement;
  const prevState = snapshotSpeechTimingState();
  const value = element.valueAsNumber;
  if (prevState.floor.mode === 'min_ms') {
    const chk = validateConsonantFloorMs(value);
    if (!chk.ok) {
      element.value = String(prevState.floor.minMs);
      store.pushToast(chk.error.hint, 'warning');
      return;
    }
    const rounded = Math.round(chk.value);
    if (rounded === prevState.floor.minMs) return;
    const nextState: SpeechTimingControlState = { ...prevState, floor: { ...prevState.floor, minMs: rounded } };
    applyLiveSpeechTimingChange(
      nextState,
      prevState,
      '调整送气音与擦音最小时长',
      ({ clip }) => `送气音与擦音最小时长 ${rounded} ms（总时长 ${(clip.end_smp / SAMPLE_RATE_HZ).toFixed(2)} s）`,
      `已设送气音与擦音最小时长 ${rounded} ms，将在下次编译入轨时生效`,
    );
    return;
  }
  if (prevState.floor.mode === 'min_ratio') {
    const chk = validateConsonantFloorRatioPct(value);
    if (!chk.ok) {
      element.value = String(prevState.floor.minRatioPct);
      store.pushToast(chk.error.hint, 'warning');
      return;
    }
    const rounded = Math.round(chk.value);
    if (rounded === prevState.floor.minRatioPct) return;
    const nextState: SpeechTimingControlState = { ...prevState, floor: { ...prevState.floor, minRatioPct: rounded } };
    applyLiveSpeechTimingChange(
      nextState,
      prevState,
      '调整送气音与擦音最小比例',
      ({ clip }) => `送气音与擦音最小比例 ${rounded}%（总时长 ${(clip.end_smp / SAMPLE_RATE_HZ).toFixed(2)} s）`,
      `已设送气音与擦音最小比例 ${rounded}%，将在下次编译入轨时生效`,
    );
  }
}

function toggleEqualSyllableDuration(): void {
  const prevState = snapshotSpeechTimingState();
  const nextEnabled = !prevState.equal.enabled;
  const nextState: SpeechTimingControlState = {
    ...prevState,
    equal: { ...prevState.equal, enabled: nextEnabled },
  };
  applyLiveSpeechTimingChange(
    nextState,
    prevState,
    nextEnabled ? '开启等时长模式' : '关闭等时长模式',
    ({ clip, effectiveEqualSyllableMs }) =>
      nextEnabled
        ? `已开启等时长（每字 ${effectiveEqualSyllableMs ?? effectiveEqualSyllableTargetMs.value} ms · 总时长 ${(clip.end_smp / SAMPLE_RATE_HZ).toFixed(2)} s）`
        : `已关闭等时长，恢复自然时长（总时长 ${(clip.end_smp / SAMPLE_RATE_HZ).toFixed(2)} s）`,
    nextEnabled
      ? `已开启等时长（基准 ${prevState.equal.baseMs} ms），将在下次编译入轨时生效`
      : '已关闭等时长，将在下次编译入轨时生效',
  );
}

function updateEqualSyllableBaseMs(event: Event): void {
  const element = event.target as HTMLInputElement;
  const prevState = snapshotSpeechTimingState();
  const chk = validateEqualSyllableBaseMs(element.valueAsNumber);
  if (!chk.ok) {
    element.value = String(prevState.equal.baseMs);
    store.pushToast(chk.error.hint, 'warning');
    return;
  }
  const rounded = Math.round(chk.value);
  if (rounded === prevState.equal.baseMs) return;
  const nextState: SpeechTimingControlState = {
    ...prevState,
    equal: { ...prevState.equal, baseMs: rounded },
  };
  applyLiveSpeechTimingChange(
    nextState,
    prevState,
    '调整等时长基准字长',
    ({ clip, effectiveEqualSyllableMs }) =>
      `等时长基准 ${rounded} ms（当前每字 ${effectiveEqualSyllableMs ?? Math.round(rounded * speechRateToDurationScale(prevState.rate))} ms · 总时长 ${(clip.end_smp / SAMPLE_RATE_HZ).toFixed(2)} s）`,
    `已设等时长基准 ${rounded} ms，将在下次编译入轨时生效`,
  );
}

watch(speechRate, (next, prev) => {
  if (suppressSpeechRateWatch || prev === undefined || next === prev) return;
  const rateLabel = formatSpeechRateLabel(next);
  const prevState: SpeechTimingControlState = {
    rate: prev,
    floor: { ...speechConsonantFloor.value },
    equal: { ...equalSyllableDuration.value },
  };
  const nextState: SpeechTimingControlState = {
    rate: next,
    floor: { ...speechConsonantFloor.value },
    equal: { ...equalSyllableDuration.value },
  };
  applyLiveSpeechTimingChange(
    nextState,
    prevState,
    `调整${rateLabel}`,
    ({ clip, effectiveEqualSyllableMs }) =>
      effectiveEqualSyllableMs !== undefined
        ? `已切换为${rateLabel}（等时长 ${effectiveEqualSyllableMs} ms/字 · 总时长 ${(clip.end_smp / SAMPLE_RATE_HZ).toFixed(2)} s）`
        : `已切换为${rateLabel}（时长 ${(clip.end_smp / SAMPLE_RATE_HZ).toFixed(2)} s）`,
    `已切换为${rateLabel}，将在下次编译入轨时生效`,
  );
});
interface AnnotationRender {
  key: string;
  buffer: AudioBuffer;
  start: number;
  provenance?: SynthesisInfo;
}
const displayedAnnotationRender = shallowRef<AnnotationRender>();
const speakerRevAtSourceLoad = ref(-1);
function setAnnotationSource(next: typeof annotationSource.value): void {
  speakerRevAtSourceLoad.value = next ? speakerReferenceRevision.value : -1;
  annotationSource.value = next ? { ...next, speakerRevAtLoad: speakerReferenceRevision.value } : null;
  if (next) lastCompileProsody.value = null;
}
function shouldUseAnnotationSourceSpeaker(source: typeof annotationSource.value): boolean {
  return shouldUseSourceSpeakerHelper(
    store.customSpeakerAudioBase64.value,
    source,
    speakerReferenceRevision.value,
    speakerReferenceId.value,
  );
}
function resolveEffectiveSpeakerWav(source: typeof annotationSource.value): string | undefined {
  return resolveEffectiveAnnotationSpeakerWav(
    store.customSpeakerAudioBase64.value,
    source,
    speakerReferenceRevision.value,
    speakerReferenceId.value,
  );
}
const annotationRenderKey = computed(() => {
  const project = store.project.value, clip = activeClip.value;
  const source = annotationSource.value?.projectId === project.id && annotationSource.value.baseline.id === clip?.id
    ? annotationSource.value
    : null;
  const spkTag = store.customSpeakerAudioBase64.value || speakerReferenceId.value !== 'default'
    ? `custom:${speakerReferenceId.value}:${effectiveSpeakerBaseF0Hz.value}:${speakerReferenceRevision.value}`
    : shouldUseAnnotationSourceSpeaker(source)
      ? `input:${source!.speakerWavBase64!.slice(0, 24)}`
      : `default:${speakerReferenceRevision.value}`;
  return JSON.stringify([project.id, project.revision, clip?.id, clip?.start_smp, clip?.end_smp,
    store.annotationResetVersion.value, localModelsRevision.value,
    annotationRenderMode.value, synthesisGainMode.value, unmarkedIpaPitchMode.value,
    source ? null : textPoseSource.value,
    source ? null : ipaPoseSetRevision.value,
    annotationRenderMode.value === 'neural' ? `${store.computeDevice.value}:${spkTag}` : 'cpu']);
});
const hasSynthesizedRecording = computed(() => displayedAnnotationRender.value?.key === annotationRenderKey.value);
const synthStatusState = computed<'synthesizing' | 'ready' | 'pending' | 'empty'>(() => {
  if (annotationSynthesizing.value) return 'synthesizing';
  if (annotationPlaybackSource.value === 'recording' && loadedAnnotationRecording.value) return 'ready';
  if (annotationPlaybackSource.value === 'edited' && store.editedAnnotationAudio.value) return 'ready';
  if (hasSynthesizedRecording.value) return 'ready';
  if (canSynthesizeAnnotation.value) return 'pending';
  return 'empty';
});
const synthStatusText = computed(() => {
  switch (synthStatusState.value) {
    case 'synthesizing':
      return '合成中…';
    case 'ready':
      return '已就绪';
    case 'pending':
      return '待合成';
    default:
      return '待输入';
  }
});
const streamingTractFrames = shallowRef<AnnotationTractFrame[] | null>(null);
const followingSynthesis = computed(() =>
  annotationPlaybackSource.value === 'synthesis'
  && (hasSynthesizedRecording.value || Boolean(streamingTractFrames.value?.length)),
);
const displayedTractFrames = computed(() =>
  followingSynthesis.value
    ? (hasSynthesizedRecording.value
        ? displayedAnnotationRender.value?.provenance?.tractFrames
        : streamingTractFrames.value ?? undefined)
    : store.annotationTractFrames.value,
);
const followImportedTract = ref(false);
const playheadScrubActive = ref(false);
const followingPlayheadTrajectory = computed(() =>
  followImportedTract.value || playheadScrubActive.value || (followingSynthesis.value && store.isPlaying.value),
);
const activeTrajectoryIndex = computed<number>(() => {
  const clip = activeClip.value;
  const frames = displayedTractFrames.value;
  if (!followingPlayheadTrajectory.value || !clip || !frames?.length) return -1;
  const duration = Math.max(1, clip.end_smp - clip.start_smp);
  const u = (store.playheadSmp.value - clip.start_smp) / duration;
  const frame = trackFrameAt(frames, u);
  return frame ? frames.indexOf(frame) : -1;
});
const activeTrajectoryFrame = computed<AnnotationTractFrame | null>(() => {
  const idx = activeTrajectoryIndex.value;
  const frames = displayedTractFrames.value;
  if (idx < 0 || !frames || idx >= frames.length) return null;
  return frames[idx];
});
const importedTractParams = computed(() => {
  const frame = activeTrajectoryFrame.value;
  return frame ? tractArray19ToRecord(frame.params) : null;
});

function onTimelinePlayheadScrub(): void {
  playheadScrubActive.value = true;
}

function onTimelinePhonemeFocus(): void {
  playheadScrubActive.value = false;
}

const selectedSyllable = computed<Syllable | null>(() => {
  const clip = activeClip.value;
  if (!clip || !store.selectedSyllableId.value) return null;
  return clip.syllables[store.selectedSyllableId.value] ?? null;
});

const allSegmentsFlat = computed<Array<{ syl: Syllable; seg: SegmentAnchor }>>(() => {
  const clip = activeClip.value;
  if (!clip) return [];
  const arr: Array<{ syl: Syllable; seg: SegmentAnchor }> = [];
  for (const sid of clip.syllable_order) {
    const syl = clip.syllables[sid];
    if (!syl) continue;
    for (const seg of syl.segments) {
      arr.push({ syl, seg });
    }
  }
  return arr;
});

const playheadSegmentEntry = computed(() => {
  const t = store.playheadSmp.value;
  return allSegmentsFlat.value.find(({ seg }) => t >= seg.start_smp && t < seg.end_smp)
    ?? allSegmentsFlat.value.find(({ seg }) => t === seg.end_smp)
    ?? null;
});

const scrubFallbackParams = computed<Record<TractParamName, number> | null>(() => {
  if (!playheadScrubActive.value || importedTractParams.value) return null;
  const clip = activeClip.value;
  const list = allSegmentsFlat.value;
  if (!clip || !list.length) return null;
  const spk = speakerModel.value;
  const t = store.playheadSmp.value;
  const schwaVec = getFullPoseForIpa('ə', undefined, spk).params19;
  const vecFor = (seg: SegmentAnchor): number[] => {
    if (seg.role === 'rest' || seg.ipa === 'sil') return schwaVec;
    return seg.params && seg.params.length >= 19 && !isDefaultTractVec(seg.params)
      ? seg.params
      : getFullPoseForIpa(seg.ipa, undefined, spk).params19;
  };
  const idx = list.findIndex(({ seg }) => t >= seg.start_smp && t <= seg.end_smp);
  if (idx < 0) return tractArray19ToRecord(schwaVec);
  const seg = list[idx].seg;
  const curVec = vecFor(seg);
  if (seg.role === 'rest' || seg.ipa === 'sil') return tractArray19ToRecord(schwaVec);
  const span = Math.max(1, seg.end_smp - seg.start_smp);
  const u = (t - seg.start_smp) / span;
  const prev = idx > 0 ? list[idx - 1].seg : undefined;
  const next = idx + 1 < list.length ? list[idx + 1].seg : undefined;
  if (u < 0.25 && prev && prev.end_smp === seg.start_smp && prev.role !== 'rest' && prev.ipa !== 'sil') {
    const prevVec = vecFor(prev);
    const alpha = 0.5 + 0.5 * (u / 0.25);
    return tractArray19ToRecord(curVec.map((v, i) => prevVec[i] + (v - prevVec[i]) * alpha));
  }
  if (u > 0.75 && next && next.start_smp === seg.end_smp && next.role !== 'rest' && next.ipa !== 'sil') {
    const nextVec = vecFor(next);
    const alpha = 0.5 * ((u - 0.75) / 0.25);
    return tractArray19ToRecord(curVec.map((v, i) => v + (nextVec[i] - v) * alpha));
  }
  return tractArray19ToRecord(curVec);
});

const activeScrubTractParams = computed(() => importedTractParams.value ?? scrubFallbackParams.value);

const primarySelectedEntry = computed(() => {
  const firstId = store.selectedPhonemeIds.value[0];
  if (firstId) {
    const found = allSegmentsFlat.value.find((x) => x.seg.id === firstId);
    if (found) return found;
  }
  if (selectedSyllable.value?.segments[0]) {
    return { syl: selectedSyllable.value, seg: selectedSyllable.value.segments[0] };
  }
  return null;
});

// Keep tract params & quick IPA grid highlight synced when selected phoneme changes
const hoveredQuickIpa = ref<QuickIpaItem | null>(null);
const displayQuickIpa = computed(() => hoveredQuickIpa.value ?? (quickTab.value === 'diacritic'
  ? focusedQuickDiacritic.value ?? filteredQuickIpa.value[0] ?? focusedQuickIpa.value
  : focusedQuickIpa.value));
const quickSelectedKey = computed(() => quickIpaKey(primarySelectedEntry.value?.seg.ipa));
const quickAudition = shallowRef<{ key: string; source: '实录' | 'VTL 合成' } | null>(null);
const quickAuditionBusy = ref(false);
const displayedQuickSource = computed(() => quickAudition.value?.key === quickIpaKey(displayQuickIpa.value.symbol)
  ? quickAudition.value.source : null);
let quickAuditionRequest: AbortController | undefined;
let quickReferenceList: ReturnType<typeof fetchIpaReferences> | undefined;

const DEFAULT_TRACT_VEC19 = tractRecordToArray19(defaultTractParams());
const LEGACY_PLACEHOLDER_TRACT_VEC19: readonly number[] = [
  0.55, -4.75, -0.1, -2.1, 0.28, 0.62, 0.5, 0.0,
  0.55, 0.15, 3.65, 0.35, 2.15, 0.45, -0.75, -1.85,
  0.12, 0.08, 0.05,
];
function matchesTractVec(arr: readonly number[], refVec: readonly number[]): boolean {
  for (let i = 0; i < 19; i++) {
    if (Math.abs((arr[i] ?? 0) - refVec[i]) > 1e-4) return false;
  }
  return true;
}
function isDefaultTractVec(arr?: number[]): boolean {
  if (!arr || arr.length < 19) return true;
  return matchesTractVec(arr, DEFAULT_TRACT_VEC19) || matchesTractVec(arr, LEGACY_PLACEHOLDER_TRACT_VEC19);
}

const idlePoseTouched = ref(false);

watch(
  () => [
    primarySelectedEntry.value?.seg.id,
    primarySelectedEntry.value?.seg.ipa,
    ptbPresetsVersion.value,
    speakerModel.value,
    selectedIpaPoseSetId.value,
    ipaPoseSets.value,
    ipaPoseSetRevision.value,
    store.engineStatus.value,
  ] as const,
  ([, , , spk, , , , eng]) => {
    playheadScrubActive.value = false;
    if (eng === 'python-vtl' && !Object.keys(ipaPoseSets.value[0]?.poses ?? {}).length) {
      void loadDefaultIpaPoses();
    }
    const seg = primarySelectedEntry.value?.seg;
    if (seg) {
      idlePoseTouched.value = false;
      const hasCalibratedParams = Boolean(seg.params && seg.params.length >= 19 && !isDefaultTractVec(seg.params));
      let nextParams: Record<TractParamName, number>;
      let nextExtras: TractPoseExtras;
      if (hasCalibratedParams) {
        nextParams = tractArray19ToRecord(seg.params!);
        nextExtras = extractSegmentExtras(seg, spk);
      } else {
        const poseIpa = seg.role === 'rest' || seg.ipa === 'sil' ? 'ə' : seg.ipa;
        const full = getFullPoseForIpa(poseIpa, undefined, spk);
        nextParams = full.params;
        nextExtras = extractSegmentExtras(seg, spk);
      }
      store.currentTractParams.value = { ...nextParams };
      store.currentTractExtras.value = cloneTractExtras(nextExtras);
      void store.requestVtlPose(nextParams, spk, nextExtras);
    } else if (!idlePoseTouched.value) {
      const schwa = getFullPoseForIpa('ə', undefined, spk);
      store.currentTractParams.value = { ...schwa.params };
      store.currentTractExtras.value = cloneTractExtras(schwa.extras);
      void store.requestVtlPose(schwa.params, spk, schwa.extras);
    }
  },
  { immediate: true },
);
watch([quickSelectedKey, catalogQuickIpa], ([key, options]) => {
  const hit = options.get(key);
  if (hit && hit.category !== 'diacritic' && quickTab.value !== 'favorites' && quickTab.value !== 'diacritic') {
    focusedQuickIpa.value = hit;
    quickTab.value = hit.category;
  }
}, { immediate: true });

// ===== G2P Review & Full-Grammar Compile into Timeline (T-43..T-48, T-33) =====
let kanaWords: KanaLexicon | undefined;
let kanaText = '';
let koWords: KoreanLexicon | undefined;
let koText = '';
async function ensureKoLexicon(plain: string): Promise<KoreanLexicon | undefined> {
  if (!/[\uac00-\ud7a3]/u.test(plain)) return undefined;
  if (koText === plain && koWords) return koWords;
  try {
    const lex = await koreanReadingsFor(plain);
    koText = plain;
    koWords = lex;
    return lex;
  } catch {
    return undefined;
  }
}
function buildLanguageRoutedPersonalMaps(
  activeZhStd: MappingStandard,
  overrideBookId?: string,
  overrideLang?: 'zh' | 'en' | 'ja' | 'ko' | 'yue' | 'ltc',
  activeLtcStd: string = routedLanguageDictionaryId('ltc'),
  activeSiniticStd?: string,
): Record<'zh' | 'en' | 'ja' | 'ko' | 'yue' | 'ltc' | 'ipa', Lexicon> {
  const resolvedBookIdFor = (lang: 'zh' | 'en' | 'ja' | 'ko' | 'yue' | 'ltc'): { bookId?: string; bypass: boolean } => {
    if (overrideBookId && (!overrideLang || overrideLang === lang)) {
      return { bookId: overrideBookId, bypass: true };
    }
    const routedId = routedLanguageDictionaryId(lang);
    const managed = findManagedDictionary(routedId);
    if (managed?.kind === 'personal') {
      return { bookId: managed.id, bypass: true };
    }
    return { bookId: undefined, bypass: false };
  };
  const buildBucket = (lang: 'zh' | 'en' | 'ja' | 'ko' | 'yue' | 'ltc'): Lexicon => {
    const { bookId, bypass } = resolvedBookIdFor(lang);
    const std = lang === 'ltc' ? activeLtcStd : activeZhStd;
    return buildPersonalG2pMap(std, bookId, bypass, new Set([lang]));
  };
  const ipaMap = (overrideBookId || activeSiniticStd)
    ? buildPersonalG2pMap(activeSiniticStd ?? activeZhStd, overrideBookId, true, new Set(['ipa']))
    : new Map<string, string[]>();
  return {
    zh: buildBucket('zh'),
    en: buildBucket('en'),
    ja: buildBucket('ja'),
    ko: buildBucket('ko'),
    yue: buildBucket('yue'),
    ltc: buildBucket('ltc'),
    ipa: ipaMap,
  };
}

function lookupWholeWordEntryForReading(
  row: ReadingRow,
  bookId?: string,
  bypassGate = false,
): ReturnType<typeof lookupUserLexiconEntry> {
  if (!row.sourceWord || row.syllableIndex === undefined) return undefined;
  const lang = row.language === 'zh' || row.language === 'en' || row.language === 'ja' || row.language === 'ko' || row.language === 'yue' || row.language === 'ltc'
    ? row.language
    : undefined;
  if (!lang) return undefined;
  return (
    lookupUserLexiconEntry(row.sourceWord, lang, {}, bookId, bypassGate) ??
    (bookId ? lookupUserLexiconEntry(row.sourceWord, lang) : undefined)
  );
}

function runG2pReview(): void {
  if (viewUnmounted) return;
  const seq = ++reviewSequence;
  if (selectedDictionary.value) { reviewRows.value = []; return; }
  const activeZhStd = (mandarinStandards.some((s) => s === g2pStandard.value) ? g2pStandard.value : dictionaryPrefs.value.zhStandard) as MappingStandard;
  try {
    const { plainText } = parseVoqsScopedText(g2pText.value);
    const split = splitTextByDictionaryDirectives(plainText, globalDialectDirective.value);
    const hasCustomDir = split.segments.some((seg) => seg.directive && seg.directive.kind !== 'language-route');
    if ((split.hasDirective || Boolean(globalDialectDirective.value)) && hasCustomDir) {
      const merged: ReadingRow[] = [];
      for (const seg of split.segments) {
        if (!seg.text.trim()) continue;
        const dir = seg.directive;
        const segBracketLang = directiveToBracketLanguageTag(dir);
        const managedDict = findManagedDictionary(dir?.dictionaryId);
        if (managedDict?.kind === 'personal' && !isUserLexiconBookLoaded(managedDict.id)) {
          void ensureUserLexiconBookLoaded(managedDict.id).then((ok) => {
            if (!viewUnmounted && seq === reviewSequence && ok) runG2pReview();
          });
        }
        const segZhStd = mandarinStandardFromDictionaryId(dir?.dictionaryId)
          ?? mandarinStandardFromDictionaryId(managedDict?.book?.baseDictionaryId)
          ?? activeZhStd;
        const defaultLtcId = routedLanguageDictionaryId('ltc');
        const defaultLtcManaged = findManagedDictionary(defaultLtcId);
        const segCustomBook =
          customOcRuleBookOf(managedDict) ??
          ((dir?.routedLang === 'ltc' || segBracketLang === 'ltc') && !dir?.dictionaryId
            ? customOcRuleBookOf(defaultLtcManaged)
            : undefined);
        const isExternalLtcBook =
          isExternalLtcManaged(managedDict) ||
          ((dir?.routedLang === 'ltc' || segBracketLang === 'ltc') && !dir?.dictionaryId && isExternalLtcManaged(defaultLtcManaged));
        const ltcScheme =
          segCustomBook || isExternalLtcBook
            ? null
            : (historicalSchemeFromDictionaryId(dir?.dictionaryId) ??
              historicalSchemeFromDictionaryId(managedDict?.book?.baseDictionaryId) ??
              (dir?.routedLang === 'ltc' || segBracketLang === 'ltc'
                ? (historicalSchemeFromDictionaryId(defaultLtcId) ?? 'unt')
                : null));
        const ltcLex = segCustomBook?.customOcRules
          ? getCachedCustomOcRuleLexicon(segCustomBook.id, segCustomBook.customOcRules)
          : (ltcScheme ? getCachedHistoricalChineseDictionary(ltcScheme) : undefined);
        if (segCustomBook?.customOcRules && !ltcLex) {
          void ensureCustomOcRuleLexicon(segCustomBook.id, segCustomBook.customOcRules).then((lex) => {
            if (!viewUnmounted && seq === reviewSequence && lex) runG2pReview();
          });
        } else if (ltcScheme && !ltcLex) {
          void ensureLtcLexicon(ltcScheme).then((lex) => {
            if (!viewUnmounted && seq === reviewSequence && lex) runG2pReview();
          });
        }
        const segLtcStd = ltcScheme ? `builtin:ltc-${ltcScheme}` : (segCustomBook?.id ?? defaultLtcId);
        const siniticId = isExternalSiniticManaged(managedDict)
          ? null
          : (siniticDialectFromDictionaryId(dir?.dictionaryId) ?? siniticDialectFromDictionaryId(managedDict?.book?.baseDictionaryId));
        const siniticMeta = siniticId ? SINITIC_DIALECT_SCHEMES.find((s) => s.id === siniticId) : undefined;
        const siniticLex = siniticId && !siniticMeta?.catalogOnly ? getCachedSiniticDialectDictionary(siniticId) : undefined;
        if (siniticId && !siniticMeta?.catalogOnly && !siniticLex) {
          void ensureSiniticLexicon(siniticId).then((lex) => {
            if (!viewUnmounted && seq === reviewSequence && lex) runG2pReview();
          });
        }
        const defaultYueId = routedLanguageDictionaryId('yue');
        const targetYueDictId =
          dir?.dictionaryId ||
          (dir?.routedLang === 'yue' || segBracketLang === 'yue' ? defaultYueId : undefined);
        const needsYue =
          targetYueDictId === BUILTIN_FULL_CANTONESE_ID ||
          dir?.routedLang === 'yue' ||
          segBracketLang === 'yue';
        if (needsYue && !yueLexiconRef.value) {
          void ensureYueLexicon().then((lex) => {
            if (!viewUnmounted && seq === reviewSequence && lex) runG2pReview();
          });
        }
        const segSiniticStd = siniticId ? `builtin:dia-${siniticId}` : undefined;
        const segBookId = managedDict?.kind === 'personal' ? managedDict.id : undefined;
        const personalByLang = buildLanguageRoutedPersonalMaps(segZhStd, segBookId, dir?.routedLang, segLtcStd, segSiniticStd);
        const rows = reviewText(seg.text, segZhStd, cmuLexicon.value, new Map(), kanaText === plainText ? kanaWords : undefined, {
          initialLanguageTag: segBracketLang,
          ltcLexicon: ltcLex,
          siniticLexicon: siniticLex,
          yueLexicon: yueLexiconRef.value,
          koLexicon: koText === plainText ? koWords : undefined,
          personalByLang,
        });
        merged.push(...rows);
      }
      reviewRows.value = merged;
      return;
    }
    const defaultLtcId = routedLanguageDictionaryId('ltc');
    const defaultManagedLtc = findManagedDictionary(defaultLtcId);
    const defaultCustomBook = customOcRuleBookOf(defaultManagedLtc);
    const defaultIsExternalLtc = isExternalLtcManaged(defaultManagedLtc);
    const defaultLtcScheme = defaultCustomBook || defaultIsExternalLtc
      ? null
      : (historicalSchemeFromDictionaryId(defaultLtcId) ??
        historicalSchemeFromDictionaryId(defaultManagedLtc?.book?.baseDictionaryId) ??
        'unt');
    const defaultLtcLex = defaultCustomBook?.customOcRules
      ? getCachedCustomOcRuleLexicon(defaultCustomBook.id, defaultCustomBook.customOcRules)
      : (defaultLtcScheme ? getCachedHistoricalChineseDictionary(defaultLtcScheme) : undefined);
    if (defaultCustomBook?.customOcRules && !defaultLtcLex && /【/u.test(plainText)) {
      void ensureCustomOcRuleLexicon(defaultCustomBook.id, defaultCustomBook.customOcRules).then((lex) => {
        if (!viewUnmounted && seq === reviewSequence && lex) runG2pReview();
      });
    } else if (defaultLtcScheme && !defaultLtcLex && /【/u.test(plainText)) {
      void ensureLtcLexicon(defaultLtcScheme).then((lex) => {
        if (!viewUnmounted && seq === reviewSequence && lex) runG2pReview();
      });
    }
    if (/【/u.test(plainText) && routedLanguageDictionaryId('yue') === BUILTIN_FULL_CANTONESE_ID && !yueLexiconRef.value) {
      void ensureYueLexicon().then((lex) => {
        if (!viewUnmounted && seq === reviewSequence && lex) runG2pReview();
      });
    }
    const personalByLang = buildLanguageRoutedPersonalMaps(
      activeZhStd,
      undefined,
      undefined,
      defaultLtcScheme ? `builtin:ltc-${defaultLtcScheme}` : defaultLtcId,
    );
    for (const lang of ['zh', 'en', 'ja', 'ko', 'yue', 'ltc'] as const) {
      const routedId = routedLanguageDictionaryId(lang);
      const routedManaged = findManagedDictionary(routedId);
      if (routedManaged?.kind === 'personal' && !isUserLexiconBookLoaded(routedManaged.id)) {
        void ensureUserLexiconBookLoaded(routedManaged.id).then((ok) => {
          if (!viewUnmounted && seq === reviewSequence && ok) runG2pReview();
        });
      }
    }
    reviewRows.value = reviewText(plainText, activeZhStd, cmuLexicon.value, new Map(), kanaText === plainText ? kanaWords : undefined, {
      ltcLexicon: defaultLtcLex,
      yueLexicon: yueLexiconRef.value,
      koLexicon: koText === plainText ? koWords : undefined,
      personalByLang,
    });
  } catch { reviewRows.value = []; }
}

watch(
  dictionaryPrefs,
  () => {
    if (!selectedDictionary.value && g2pStandard.value !== dictionaryPrefs.value.zhStandard) {
      g2pStandard.value = dictionaryPrefs.value.zhStandard;
    }
    runG2pReview();
  },
  { deep: true },
);

watch(
  [userLexiconBooks, userLexiconRevision],
  () => {
    runG2pReview();
  },
);

const compilingText = ref(false);
let compileSequence = 0;

async function applyModelIpaPoses(clip: Clip, stillCurrent: () => boolean): Promise<boolean> {
  if (textPoseSource.value === 'current') return stillCurrent();
  try {
    const segments = clip.syllable_order.flatMap((id) => {
      const syllable = clip.syllables[id];
      if (!syllable || resolveSyllablePoseSource(textPoseSource.value, syllable) !== 'model') return [];
      const authoredSegIds = new Set(
        (syllable.overrides?.poses ?? [])
          .map((p) => p.seg_id ?? syllable.segments[p.seg_index]?.id)
          .filter((sid): sid is string => Boolean(sid)),
      );
      return syllable.segments.filter((seg) => {
        if (authoredSegIds.has(seg.id)) return false;
        return textPoseSource.value === 'auto' ? !isUserModifiedIpaPose(seg.ipa) : true;
      });
    });
    if (!segments.length) return stillCurrent();
    if (!['JD2', 'JD2-2D'].includes(speakerModel.value))
      throw new Error('模型默认构型适用于 JD2。其他解剖请选择当前 IPA 构型。');
    const phones = new Map<string, { ipa: string; closure: boolean }>();
    const keys = segments.map(segment => {
      const phone = { ipa: poseLookupIpa(segment.ipa), closure: Boolean(segment.stop_timing) };
      const key = JSON.stringify(phone);
      phones.set(key, phone);
      return key;
    });
    if (!keys.length) return stillCurrent();
    const poses = await loadModelDefaultIpaPoses([...phones.values()]);
    if (!stillCurrent()) return false;
    const byKey = new Map([...phones.keys()].map((key, index) => [key, poses[index]]));
    segments.forEach((segment, index) => {
      segment.params = [...byKey.get(keys[index])!];
      segment.lip_width = DEFAULT_TRACT_EXTRAS.lip_width;
      segment.larynx_height_cm = DEFAULT_TRACT_EXTRAS.larynx_height;
      segment.manual_root = DEFAULT_TRACT_EXTRAS.manual_root;
      segment.tongue_shape = [...DEFAULT_TRACT_EXTRAS.tongue_shape];
      segment.lip_shape = [...DEFAULT_TRACT_EXTRAS.lip_shape];
    });
    return true;
  } catch (error) {
    if (!stillCurrent()) return false;
    const hint = error instanceof Error ? error.message : '无法读取模型默认构型';
    store.pushToast(`${hint}，已回退至当前 IPA 构型完成编译`, 'warning', 3800);
    return true;
  }
}

interface CompiledSentenceData {
  syllableOrder: string[];
  syllables: Record<string, Syllable>;
  totalSmp: number;
  f0Pins: Array<{ id: string; points: F0PinPoint[] }>;
  voqsAnchors: PhonationAnchor[];
  badge: string;
  appliedMixedProsodyRuns: number;
  skippedVoqsSymbols: string[];
  missingLexiconItems: HistoricalMissingItem[];
}

function prefixCompiledSentence(data: CompiledSentenceData, prefix: string): CompiledSentenceData {
  const syllableOrder: string[] = [];
  const syllables: Record<string, Syllable> = {};
  for (const oldId of data.syllableOrder) {
    const syl = data.syllables[oldId];
    if (!syl) continue;
    const newId = `${prefix}${oldId}`;
    syllableOrder.push(newId);
    syllables[newId] = {
      ...syl,
      id: newId,
      segments: syl.segments.map((seg) => ({
        ...seg,
        id: `${prefix}${seg.id}`,
      })),
      targets: syl.targets.map((tgt) => ({
        ...tgt,
        id: `${prefix}${tgt.id}`,
        span_id: tgt.span_id === oldId ? newId : `${prefix}${tgt.span_id}`,
      })),
      overrides: syl.overrides
        ? {
            ...syl.overrides,
            poses: (syl.overrides.poses ?? []).map((pose) => ({
              ...pose,
              ...(pose.seg_id ? { seg_id: `${prefix}${pose.seg_id}` } : {}),
            })),
            f0_resid: (syl.overrides.f0_resid ?? []).map((resid) => ({
              ...resid,
              id: `${prefix}${resid.id}`,
              span_id: resid.span_id === oldId ? newId : `${prefix}${resid.span_id}`,
            })),
          }
        : syl.overrides,
    };
  }
  return {
    ...data,
    syllableOrder,
    syllables,
    f0Pins: data.f0Pins.map((pin) => ({
      ...pin,
      id:
        pin.id.startsWith('prosody-') && !/^s\d+_$/u.test(prefix)
          ? `prosody-${prefix}${pin.id.slice('prosody-'.length)}`
          : `${prefix}${pin.id}`,
    })),
    voqsAnchors: data.voqsAnchors.map((anchor) => ({
      ...anchor,
      id: `${prefix}${anchor.id}`,
      syllable_id: anchor.syllable_id ? `${prefix}${anchor.syllable_id}` : undefined,
    })),
  };
}

function shiftCompiledSentence(data: CompiledSentenceData, shiftSmp: number): CompiledSentenceData {
  if (shiftSmp === 0) return data;
  const syllables: Record<string, Syllable> = {};
  for (const id of data.syllableOrder) {
    const syl = data.syllables[id];
    if (!syl) continue;
    syllables[id] = {
      ...syl,
      start_smp: syl.start_smp + shiftSmp,
      end_smp: syl.end_smp + shiftSmp,
      segments: syl.segments.map((seg) => ({
        ...seg,
        start_smp: seg.start_smp + shiftSmp,
        end_smp: seg.end_smp + shiftSmp,
      })),
      targets: syl.targets.map((tgt) => ({
        ...tgt,
        start_smp: tgt.start_smp + shiftSmp,
        end_smp: tgt.end_smp + shiftSmp,
      })),
    };
  }
  return {
    ...data,
    syllables,
    totalSmp: data.totalSmp + shiftSmp,
    f0Pins: data.f0Pins.map((pin) => ({
      ...pin,
      points: pin.points.map((pt) => ({ ...pt, t_smp: pt.t_smp + shiftSmp })),
    })),
    voqsAnchors: data.voqsAnchors.map((anchor) => ({
      ...anchor,
      t_smp: anchor.t_smp + shiftSmp,
    })),
  };
}

function sentenceHasUserOverrideConflict(
  sentenceText: string,
  sentenceLang: SentenceLanguage,
  activeZhStd: MappingStandard,
  personalByLang: Record<'zh' | 'en' | 'ja' | 'ko' | 'yue', Lexicon>,
  activeKana?: KanaLexicon,
): boolean {
  if (sentenceLang === 'zh' && resolveDialectProfileById(routedLanguageDictionaryId('zh'))) return true;
  if (sentenceLang === 'ja' && routedLanguageDictionaryId('ja') === 'kana') return true;
  const rows = reviewText(sentenceText, activeZhStd, cmuLexicon.value, new Map(), activeKana, { personalByLang });
  const baseRows = reviewText(sentenceText, activeZhStd, cmuLexicon.value, new Map(), activeKana);
  const langBookId =
    sentenceLang === 'zh' || sentenceLang === 'en' || sentenceLang === 'ja'
      ? (findManagedDictionary(routedLanguageDictionaryId(sentenceLang))?.kind === 'personal'
          ? routedLanguageDictionaryId(sentenceLang)
          : undefined)
      : undefined;
  return rows.some((reading, idx) => {
    if (reading.language === 'ipa') return true;
    const entry =
      lookupUserLexiconReading(reading, activeZhStd, langBookId, Boolean(langBookId)) ??
      lookupWholeWordEntryForReading(reading, langBookId, Boolean(langBookId));
    if (hasSavedProsodyState(entry)) return true;
    if (entry?.toneLevels !== undefined) {
      const baseRow = baseRows[idx];
      const baseTone =
        baseRow && normalizeSyllableToken(baseRow.word) === normalizeSyllableToken(reading.word)
          ? parseIpaSuprasegmentals(baseRow.ipa).effectiveTone
          : undefined;
      if (entry.toneLevels !== baseTone) return true;
    }
    return (entry?.ipaPhones.length ? entry.ipaPhones : splitIpaToPhonemes(reading.ipa)).some(usesTrialReferenceTrajectory);
  });
}

function applyPersonalJaOverridesToCompiled(
  compiled: { syllableOrder: string[]; syllables: Record<string, Syllable> },
  speaker: string,
  poseSetId: string,
  jaBookId?: string,
): number {
  let substitutedCount = 0;
  for (const sid of compiled.syllableOrder) {
    const syl = compiled.syllables[sid];
    if (!syl) continue;
    const entry = lookupUserLexiconEntry(syl.text, 'ja', {}, jaBookId, Boolean(jaBookId));
    if (!entry?.ipaPhones?.length) continue;
    const nextPhones = [...entry.ipaPhones];
    if (nextPhones.length === syl.ipa.length && nextPhones.every((p, idx) => p === syl.ipa[idx])) continue;
    const segments = buildSegmentsForSyllable(
      syl.id,
      nextPhones,
      syl.start_smp,
      syl.end_smp,
      speaker,
      entry.poseSetId ?? poseSetId,
      {
        segmentRatios: entry.segmentRatios,
        segmentPoses: entry.segmentPoses,
      },
    );
    if (segments.some((seg) => seg.stop_timing && samplesToMs(seg.end_smp - seg.start_smp) < 11)) continue;
    syl.ipa = nextPhones;
    syl.segments = segments;
    syl.nucleus_index = Math.max(0, segments.findIndex((seg) => seg.role === 'nucleus'));
    substitutedCount++;
  }
  return substitutedCount;
}

function fragmentToCompiledSentenceData(fragment: CompiledClipFragment): CompiledSentenceData {
  return {
    ...fragment,
    appliedMixedProsodyRuns: 0,
    skippedVoqsSymbols: [],
    missingLexiconItems: [],
  };
}

function mergeCompiledParts(parts: readonly CompiledSentenceData[], gapSmp = 0): CompiledSentenceData | null {
  if (!parts.length) return null;
  if (parts.length === 1) return parts[0];
  const mergedOrder: string[] = [];
  const mergedSyllables: Record<string, Syllable> = {};
  const mergedF0Pins: Array<{ id: string; points: F0PinPoint[] }> = [];
  const mergedVoqsAnchors: PhonationAnchor[] = [];
  const skippedVoqs = new Set<string>();
  const missingItems: HistoricalMissingItem[] = [];
  let cursor = 0;
  let totalMixedRuns = 0;
  const badges: string[] = [];

  for (const part of parts) {
    missingItems.push(...part.missingLexiconItems);
    part.skippedVoqsSymbols.forEach((s) => skippedVoqs.add(s));
    totalMixedRuns += part.appliedMixedProsodyRuns;
  }

  const nonEmptyParts = parts.filter((part) => part.syllableOrder.length > 0);
  nonEmptyParts.forEach((part, idx) => {
    const prefixed = prefixCompiledSentence(part, `p${idx + 1}_`);
    const shifted = shiftCompiledSentence(prefixed, cursor);
    for (const sid of shifted.syllableOrder) {
      mergedOrder.push(sid);
      mergedSyllables[sid] = shifted.syllables[sid];
    }
    mergedF0Pins.push(...shifted.f0Pins);
    mergedVoqsAnchors.push(...shifted.voqsAnchors);
    if (part.badge) badges.push(part.badge);
    const lastSid = shifted.syllableOrder[shifted.syllableOrder.length - 1];
    const endSmp = lastSid ? Math.max(shifted.totalSmp, shifted.syllables[lastSid].end_smp) : shifted.totalSmp;
    cursor = endSmp + (idx + 1 < nonEmptyParts.length ? gapSmp : 0);
  });

  if (mergedOrder.length === 0 && missingItems.length === 0) return null;

  return {
    syllableOrder: mergedOrder,
    syllables: mergedSyllables,
    totalSmp: cursor,
    f0Pins: mergedF0Pins,
    voqsAnchors: mergedVoqsAnchors,
    badge: badges.length === 1 ? badges[0] : '',
    appliedMixedProsodyRuns: totalMixedRuns,
    skippedVoqsSymbols: [...skippedVoqs],
    missingLexiconItems: missingItems,
  };
}

async function ensureYueLexicon(): Promise<CantoneseLexicon | undefined> {
  if (yueLexiconRef.value) return yueLexiconRef.value;
  try {
    yueLexiconRef.value = await loadCantoneseDictionary();
    return yueLexiconRef.value;
  } catch {
    return undefined;
  }
}

async function ensureLtcLexicon(schemeId: HistoricalChineseSchemeId): Promise<HistoricalChineseLexicon | undefined> {
  const cached = getCachedHistoricalChineseDictionary(schemeId);
  if (cached) return cached;
  try {
    return await loadHistoricalChineseDictionary(schemeId);
  } catch (err) {
    console.warn('[VoxFigura] 加载中古汉语词典失败:', schemeId, err);
    return undefined;
  }
}

async function ensureSiniticLexicon(dialectId: SiniticDialectId): Promise<SiniticDialectLexicon | undefined> {
  const meta = SINITIC_DIALECT_SCHEMES.find((s) => s.id === dialectId);
  if (meta?.catalogOnly) return undefined;
  const cached = getCachedSiniticDialectDictionary(dialectId);
  if (cached) return cached;
  try {
    return await loadSiniticDialectDictionary(dialectId);
  } catch (err) {
    console.warn('[VoxFigura] 加载方言词典失败:', dialectId, err);
    return undefined;
  }
}

async function compileDirectiveAwareSentence(
  sentenceText: string,
  initialDirective: ResolvedBracketDirective | null,
  opts: CompileRuleSentenceOptions & { rateScale: number },
): Promise<{ compiled: CompiledSentenceData | null; trailingDirective: ResolvedBracketDirective | null }> {
  const split = splitTextByDictionaryDirectives(sentenceText, initialDirective);
  const parts: CompiledSentenceData[] = [];
  const defaultZhDictId = routedLanguageDictionaryId('zh');
  const defaultZhDialect = resolveDialectProfileById(defaultZhDictId);
  const defaultZhPersonalBookId = findManagedDictionary(defaultZhDictId)?.kind === 'personal' ? defaultZhDictId : undefined;
  const defaultEnDictId = routedLanguageDictionaryId('en');
  const defaultEnPersonalBookId = findManagedDictionary(defaultEnDictId)?.kind === 'personal' ? defaultEnDictId : undefined;
  const defaultJaDictId = routedLanguageDictionaryId('ja');
  const defaultJaPersonalBookId = findManagedDictionary(defaultJaDictId)?.kind === 'personal' ? defaultJaDictId : undefined;
  const defaultKoDictId = routedLanguageDictionaryId('ko');
  const defaultKoPersonalBookId = findManagedDictionary(defaultKoDictId)?.kind === 'personal' ? defaultKoDictId : undefined;
  const defaultYueDictId = routedLanguageDictionaryId('yue');
  const defaultYuePersonalBookId = findManagedDictionary(defaultYueDictId)?.kind === 'personal' ? defaultYueDictId : undefined;
  const defaultLtcDictId = routedLanguageDictionaryId('ltc');
  const defaultLtcPersonalBookId = findManagedDictionary(defaultLtcDictId)?.kind === 'personal' ? defaultLtcDictId : undefined;

  for (const seg of split.segments) {
    if (!seg.text.trim()) continue;
    const dir = seg.directive;
    const targetDictId = dir?.dictionaryId;
    const targetDialect = targetDictId ? resolveDialectProfileById(targetDictId) : undefined;

    if (targetDialect) {
      const frag = compileDialectTextFragment(targetDialect, seg.text, {
        speaker: opts.speaker,
        fRef: opts.fRef,
        rateScale: opts.rateScale,
        poseSetId: opts.poseSetId,
        idPrefix: `dir_${parts.length + 1}`,
        usePersonalOverlay: true,
      });
      parts.push(fragmentToCompiledSentenceData(frag));
      continue;
    }

    const segPlainForScript = parseVoqsScopedText(seg.text).plainText;
    if (!dir && defaultZhDialect && !/[A-Za-zぁ-ゖァ-ヶ\[［]/u.test(segPlainForScript) && /\p{Script=Han}/u.test(segPlainForScript)) {
      const frag = compileDialectTextFragment(defaultZhDialect, seg.text, {
        speaker: opts.speaker,
        fRef: opts.fRef,
        rateScale: opts.rateScale,
        poseSetId: opts.poseSetId,
        idPrefix: `zh_dia_${parts.length + 1}`,
        usePersonalOverlay: true,
      });
      parts.push(fragmentToCompiledSentenceData(frag));
      continue;
    }

    const managedDict = findManagedDictionary(targetDictId);
    const segMandarinStd = mandarinStandardFromDictionaryId(targetDictId)
      ?? mandarinStandardFromDictionaryId(managedDict?.book?.baseDictionaryId)
      ?? opts.activeZhStd;
    const segPersonalBookId =
      managedDict?.kind === 'personal'
        ? managedDict.id
        : dir?.routedLang === 'zh'
          ? defaultZhPersonalBookId
          : dir?.routedLang === 'en'
            ? defaultEnPersonalBookId
            : dir?.routedLang === 'ja'
              ? defaultJaPersonalBookId
              : dir?.routedLang === 'ko'
                ? defaultKoPersonalBookId
                : dir?.routedLang === 'yue'
                  ? defaultYuePersonalBookId
                  : dir?.routedLang === 'ltc'
                    ? defaultLtcPersonalBookId
                    : undefined;
    const segBypassPrefGate = Boolean(segPersonalBookId);
    if (segPersonalBookId && !isUserLexiconBookLoaded(segPersonalBookId)) {
      await ensureUserLexiconBookLoaded(segPersonalBookId);
      if (!opts.stillCurrent()) return { compiled: null, trailingDirective: split.trailingDirective };
    }
    const segBracketLang = directiveToBracketLanguageTag(dir);
    const segPlainText = parseVoqsScopedText(seg.text).plainText;
    const canRouteSegmentToJapaneseAccent =
      (dir?.routedLang === 'ja' || segBracketLang === 'ja') &&
      targetDictId !== 'kana' &&
      !/[\[［{]/u.test(seg.text) &&
      /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(segPlainText) &&
      !sentenceHasUserOverrideConflict(segPlainText, 'ja', segMandarinStd, opts.personalByLang, opts.activeKana);

    if (canRouteSegmentToJapaneseAccent) {
      try {
        const jaProsody = await buildJapaneseAccentClipData(
          segPlainText,
          opts.speaker,
          opts.rateScale,
          opts.fRef,
          opts.poseSetId,
          opts.useTextProsody,
        );
        if (!opts.stillCurrent()) return { compiled: null, trailingDirective: split.trailingDirective };
        const jaPersonalSubCount = applyPersonalJaOverridesToCompiled(
          jaProsody,
          opts.speaker,
          opts.poseSetId,
          segPersonalBookId ?? defaultJaPersonalBookId,
        );
        const firstSmp = jaProsody.syllables[jaProsody.syllableOrder[0]]?.start_smp ?? 0;
        const lastSmp = jaProsody.syllables[jaProsody.syllableOrder[jaProsody.syllableOrder.length - 1]]?.end_smp ?? jaProsody.totalSmp;
        const clampedPitch = clampF0PinPointsToSpan(jaProsody.pitch, firstSmp, lastSmp);
        const jaBadge =
          jaProsody.prosodySource === 'neural_ja'
            ? `Text2Prosody-Lite 日语韵律 · ${jaProsody.syllableOrder.length} 拍`
            : jaProsody.prosodySource === 'hybrid_dur'
              ? `Text2Prosody 时长 + 日语重音词典 · ${jaProsody.syllableOrder.length} 拍`
              : `日语精简重音词典 · ${jaProsody.syllableOrder.length} 拍`;
        parts.push({
          syllableOrder: jaProsody.syllableOrder,
          syllables: jaProsody.syllables,
          totalSmp: jaProsody.totalSmp,
          f0Pins: clampedPitch.length >= 2 ? [{ id: `prosody-${opts.clipId}`, points: clampedPitch }] : [],
          voqsAnchors: [],
          badge: jaPersonalSubCount > 0 ? `${jaBadge}（局部音标替换 ${jaPersonalSubCount} 处）` : jaBadge,
          appliedMixedProsodyRuns: jaProsody.prosodySource === 'rule' ? 0 : 1,
          skippedVoqsSymbols: [],
          missingLexiconItems: [],
        });
        continue;
      } catch {
        if (!opts.stillCurrent()) return { compiled: null, trailingDirective: split.trailingDirective };
      }
    }

    const needsCantoneseLex =
      targetDictId === BUILTIN_FULL_CANTONESE_ID ||
      dir?.routedLang === 'yue' ||
      segBracketLang === 'yue';
    const segYueLex = needsCantoneseLex ? await ensureYueLexicon() : undefined;
    const defaultLtcManaged = findManagedDictionary(defaultLtcDictId);
    const targetCustomBook =
      customOcRuleBookOf(managedDict) ??
      ((dir?.routedLang === 'ltc' || segBracketLang === 'ltc') && !targetDictId
        ? customOcRuleBookOf(defaultLtcManaged)
        : undefined);
    const isExternalLtcBook =
      isExternalLtcManaged(managedDict) ||
      ((dir?.routedLang === 'ltc' || segBracketLang === 'ltc') && !targetDictId && isExternalLtcManaged(defaultLtcManaged));
    const targetLtcScheme =
      targetCustomBook || isExternalLtcBook
        ? null
        : (historicalSchemeFromDictionaryId(targetDictId) ??
          historicalSchemeFromDictionaryId(managedDict?.book?.baseDictionaryId) ??
          (dir?.routedLang === 'ltc' || segBracketLang === 'ltc'
            ? (historicalSchemeFromDictionaryId(defaultLtcDictId) ?? 'unt')
            : null));
    const segLtcLex = targetCustomBook?.customOcRules
      ? await ensureCustomOcRuleLexicon(targetCustomBook.id, targetCustomBook.customOcRules)
      : (targetLtcScheme ? await ensureLtcLexicon(targetLtcScheme) : undefined);
    const segActiveLtcStd = targetLtcScheme ? `builtin:ltc-${targetLtcScheme}` : (targetCustomBook?.id ?? defaultLtcDictId);
    const targetSiniticId = isExternalSiniticManaged(managedDict)
      ? null
      : (siniticDialectFromDictionaryId(targetDictId) ?? siniticDialectFromDictionaryId(managedDict?.book?.baseDictionaryId));
    const segSiniticLex = targetSiniticId ? await ensureSiniticLexicon(targetSiniticId) : undefined;
    const segActiveSiniticStd = targetSiniticId ? `builtin:dia-${targetSiniticId}` : undefined;
    const segKoLex = /[\uac00-\ud7a3]/u.test(segPlainText)
      ? (opts.koLexicon ?? (await ensureKoLexicon(segPlainText)))
      : undefined;
    const useJaMfa =
      targetDictId === 'kana'
        ? false
        : targetDictId === 'japanese'
          ? true
          : defaultJaDictId !== 'kana';
    const segPersonalByLang = buildLanguageRoutedPersonalMaps(
      segMandarinStd,
      segPersonalBookId,
      managedDict?.kind === 'personal' ? undefined : dir?.routedLang,
      segActiveLtcStd,
      segActiveSiniticStd,
    );

    const compiledSeg = await compileRuleSentence(seg.text, {
      ...opts,
      activeZhStd: segMandarinStd,
      activeLtcStd: segActiveLtcStd,
      activeSiniticStd: segActiveSiniticStd,
      personalByLang: segPersonalByLang,
      activeKana: useJaMfa ? opts.activeKana : undefined,
      koLexicon: segKoLex,
      initialBracketLang: segBracketLang,
      preferredPersonalBookId: segPersonalBookId,
      bypassPersonalPrefGate: segBypassPrefGate,
      yueLexicon: segYueLex,
      ltcLexicon: segLtcLex,
      siniticLexicon: segSiniticLex,
      languagePersonalBooks: {
        zh: defaultZhPersonalBookId,
        en: defaultEnPersonalBookId,
        ja: defaultJaPersonalBookId,
        ko: defaultKoPersonalBookId,
        yue: defaultYuePersonalBookId,
        ltc: defaultLtcPersonalBookId,
      },
    });
    if (!opts.stillCurrent()) return { compiled: null, trailingDirective: split.trailingDirective };
    if (compiledSeg) parts.push(compiledSeg);
  }

  return {
    compiled: mergeCompiledParts(parts, 0),
    trailingDirective: split.trailingDirective,
  };
}

const SENTENCE_LANG_LABELS: Record<SentenceLanguage, string> = {
  zh: '普通话',
  en: '英语',
  ja: '日语',
  zh_en: '中英',
  rule: '音标/规则',
};

const firstUserSynthesisNoticeTracker = createFirstUserSynthesisNoticeTracker();
const firstUserSynthesisNoticeOpen = ref(false);
const firstUserSynthesisNoticeConfirmBtnRef = ref<HTMLButtonElement | null>(null);

function maybeShowFirstUserSynthesisNotice(): void {
  if (
    firstUserSynthesisNoticeTracker.consumeOnSynthesis({
      suppressed: onboardingStore.isActive.value,
    })
  ) {
    firstUserSynthesisNoticeOpen.value = true;
    void nextTick(() => {
      firstUserSynthesisNoticeConfirmBtnRef.value?.focus();
    });
  }
}

function closeFirstUserSynthesisNotice(): void {
  firstUserSynthesisNoticeOpen.value = false;
}

function onUserCompileG2pToTrack(): void {
  void compileG2pToTrack({ userInitiated: true });
}

async function compileG2pToTrack(options?: { userInitiated?: boolean }): Promise<void> {
  const userInitiated = Boolean(options?.userInitiated);
  const text = g2pText.value.trim();
  const standard = g2pStandard.value;
  const projectId = store.project.value.id;
  const clipId = store.activeClipId.value;
  const voiceId = store.activeVoiceId.value;
  const sequence = ++compileSequence;
  const poseSource = textPoseSource.value;
  const rate = speechRate.value;
  const speaker = speakerModel.value;
  const stillCurrent = () => sequence === compileSequence && text === g2pText.value.trim()
    && standard === g2pStandard.value && projectId === store.project.value.id
    && clipId === store.activeClipId.value && voiceId === store.activeVoiceId.value
    && poseSource === textPoseSource.value && rate === speechRate.value && speaker === speakerModel.value;
  compilingText.value = true;
  if (text && poseSource === 'model' && (speaker === 'JD2' || speaker === 'JD2-2D')) prepareModelDefaultIpaSynthesis();
  try {
    if (poseSource !== 'model') await loadDefaultIpaPoses();
    if (!stillCurrent()) return;
    if (selectedDictionary.value && !splitTextByDictionaryDirectives(text).hasDirective) {
      await compileDialectToTrack(stillCurrent, userInitiated);
      return;
    }

    const sentences = splitTextIntoSentences(text);
    if (sentences.length === 0) {
      store.pushToast('请输入需要编译的中/英/日/韩、[IPA] 或 {VoQS} 文本', 'warning');
      return;
    }

    const activeZhStd = (
      mandarinStandardFromDictionaryId(routedLanguageDictionaryId('zh')) ??
      (mandarinStandards.some((s) => s === standard) ? standard : dictionaryPrefs.value.zhStandard)
    ) as MappingStandard;
    for (const lang of ['zh', 'en', 'ja', 'ko', 'yue', 'ltc'] as const) {
      const routedManaged = findManagedDictionary(routedLanguageDictionaryId(lang));
      if (routedManaged?.kind === 'personal' && !isUserLexiconBookLoaded(routedManaged.id)) {
        await ensureUserLexiconBookLoaded(routedManaged.id);
        if (!stillCurrent()) return;
      }
    }
    const personalByLang = buildLanguageRoutedPersonalMaps(activeZhStd);
    const plainAll = parseVoqsScopedText(text).plainText;
    const jaUsesMfa = routedLanguageDictionaryId('ja') !== 'kana';
    if (jaUsesMfa && /[ぁ-ゖァ-ヶーｦ-ﾟ]/u.test(plainAll)) {
      const lexicon = await japaneseReadingsFor(plainAll);
      if (!stillCurrent()) return;
      kanaText = plainAll;
      kanaWords = lexicon;
    }
    const activeKana = jaUsesMfa && kanaText === plainAll ? kanaWords : undefined;
    let activeKo: KoreanLexicon | undefined;
    if (/[\uac00-\ud7a3]/u.test(plainAll)) {
      activeKo = await ensureKoLexicon(plainAll);
      if (!stillCurrent()) return;
    }
    runG2pReview();

    const rateScale = speechRateToDurationScale(rate);
    const fRef = store.project.value.voices[voiceId]?.f0_ref_hz ?? 165;
    const compiledEntries: Array<{
      compiled: CompiledSentenceData;
      trailingPauseMs: number;
      lang: SentenceLanguage;
      substitutedCount: number;
    }> = [];
    const skippedVoqsAll = new Set<string>();
    const missingLexiconAll: HistoricalMissingItem[] = [];
    const warningsList: string[] = [];
    let prosodyFallbackNotified = false;
    let totalSubstitutedCount = 0;
    let carriedDirective: ResolvedBracketDirective | null = selectedDictionary.value
      ? {
          rawTag: '',
          label: selectedDictionary.value.name,
          kind: 'dictionary',
          dictionaryId: selectedDictionary.value.id,
        }
      : globalDialectDirective.value;
    if (carriedDirective?.dictionaryId && findManagedDictionary(carriedDirective.dictionaryId)?.kind === 'personal') {
      await ensureUserLexiconBookLoaded(carriedDirective.dictionaryId);
      if (!stillCurrent()) return;
    }

    for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
      const sentence = sentences[sIdx];
      let compiled: CompiledSentenceData | null = null;
      let resolvedLang: SentenceLanguage = sentence.language;
      let sentenceSubstitutedCount = 0;
      const sentenceDirectiveScan = splitTextByDictionaryDirectives(sentence.text, carriedDirective);
      const hasActiveDirective = Boolean(carriedDirective || sentenceDirectiveScan.hasDirective);

      const isMandarinOrEn = sentence.language === 'zh' || sentence.language === 'en' || sentence.language === 'zh_en';
      // Route mixed ZH+EN sentences and any `【...】` directive segments through the unified directive compiler.
      const allowNeuralProsody =
        !hasActiveDirective &&
        (sentence.language === 'zh' || sentence.language === 'en') &&
        effectiveTextProsodyEnabled.value &&
        !sentenceHasUserOverrideConflict(sentence.text, sentence.language, activeZhStd, personalByLang, activeKana);

      if (allowNeuralProsody) {
        const reqLang: 'auto' | 'zh' | 'en' =
          sentence.language === 'zh' ? 'zh' : sentence.language === 'en' ? 'en' : 'auto';
        try {
          const prosody = await predictSpeechProsody(sentence.text, speaker, rateScale, reqLang);
          if (!stillCurrent()) return;
          const dictSub = applyDictionaryTranscription(prosody.syllableOrder.map((id) => prosody.syllables[id]), sentence.text);
          sentenceSubstitutedCount += dictSub.substitutedCount;
          const firstSmp = prosody.syllables[prosody.syllableOrder[0]]?.start_smp ?? 0;
          const lastSmp = prosody.syllables[prosody.syllableOrder[prosody.syllableOrder.length - 1]]?.end_smp ?? prosody.totalSmp;
          const clampedPitch = sentences.length > 1
            ? clampF0PinPointsToSpan(prosody.pitch, firstSmp, lastSmp)
            : prosody.pitch;
          compiled = {
            syllableOrder: prosody.syllableOrder,
            syllables: prosody.syllables,
            totalSmp: prosody.totalSmp,
            f0Pins: clampedPitch.length >= 2 ? [{ id: `prosody-${clipId}`, points: clampedPitch }] : [],
            voqsAnchors: [],
            badge: dictSub.substitutedCount > 0
              ? `Text2Prosody-Lite（局部音标替换 ${dictSub.substitutedCount} 处） · ${prosody.syllableOrder.length} 个音节`
              : `Text2Prosody-Lite · ${prosody.syllableOrder.length} 个音节`,
            appliedMixedProsodyRuns: 1,
            skippedVoqsSymbols: [],
            missingLexiconItems: [],
          };
        } catch (error) {
          if (!stillCurrent()) return;
          const hint = error instanceof Error ? error.message : '模型未返回可用结果';
          const isSegmentationFallback = hint.includes('分段不同');
          if (!isSegmentationFallback && !prosodyFallbackNotified) {
            store.pushToast(`韵律模型：${hint}，已切回全语法编译`, 'warning', 3800);
            prosodyFallbackNotified = true;
          }
        }
      }

      if (
        !compiled &&
        !hasActiveDirective &&
        sentence.language === 'ja' &&
        routedLanguageDictionaryId('ja') !== 'kana' &&
        !sentenceHasUserOverrideConflict(sentence.text, 'ja', activeZhStd, personalByLang, activeKana)
      ) {
        try {
          const jaProsody = await buildJapaneseAccentClipData(
            sentence.text,
            speaker,
            rateScale,
            fRef,
            selectedIpaPoseSetId.value,
            effectiveTextProsodyEnabled.value,
          );
          if (!stillCurrent()) return;
          const jaBookId = findManagedDictionary(routedLanguageDictionaryId('ja'))?.kind === 'personal'
            ? routedLanguageDictionaryId('ja')
            : undefined;
          const jaSubCount = applyPersonalJaOverridesToCompiled(jaProsody, speaker, selectedIpaPoseSetId.value, jaBookId);
          sentenceSubstitutedCount += jaSubCount;
          const firstSmp = jaProsody.syllables[jaProsody.syllableOrder[0]]?.start_smp ?? 0;
          const lastSmp = jaProsody.syllables[jaProsody.syllableOrder[jaProsody.syllableOrder.length - 1]]?.end_smp ?? jaProsody.totalSmp;
          const clampedPitch = sentences.length > 1
            ? clampF0PinPointsToSpan(jaProsody.pitch, firstSmp, lastSmp)
            : jaProsody.pitch;
          const jaBadge =
            jaProsody.prosodySource === 'neural_ja'
              ? `Text2Prosody-Lite 日语韵律 · ${jaProsody.syllableOrder.length} 拍`
              : jaProsody.prosodySource === 'hybrid_dur'
                ? `Text2Prosody 时长 + 日语重音词典 · ${jaProsody.syllableOrder.length} 拍`
                : `日语精简重音词典 · ${jaProsody.syllableOrder.length} 拍`;
          compiled = {
            syllableOrder: jaProsody.syllableOrder,
            syllables: jaProsody.syllables,
            totalSmp: jaProsody.totalSmp,
            f0Pins: clampedPitch.length >= 2 ? [{ id: `prosody-${clipId}`, points: clampedPitch }] : [],
            voqsAnchors: [],
            badge: jaSubCount > 0 ? `${jaBadge}（局部音标替换 ${jaSubCount} 处）` : jaBadge,
            appliedMixedProsodyRuns: jaProsody.prosodySource === 'rule' ? 0 : 1,
            skippedVoqsSymbols: [],
            missingLexiconItems: [],
          };
          if (jaProsody.warnings.length > 0) warningsList.push(jaProsody.warnings[0]);
        } catch (error) {
          if (!stillCurrent()) return;
          const hint = error instanceof Error ? error.message : '日语重音词典不可用';
          store.pushToast(`日语重音词典：${hint}，已切回纯假名规则编译`, 'warning', 3800);
        }
      }

      if (!compiled) {
        if (!isMandarinOrEn && sentence.language !== 'ja') resolvedLang = 'rule';
        const directiveRes = await compileDirectiveAwareSentence(sentence.text, carriedDirective, {
          activeZhStd,
          personalByLang,
          activeKana,
          koLexicon: activeKo,
          speaker,
          rateScale,
          fRef,
          poseSetId: selectedIpaPoseSetId.value,
          clipId,
          useTextProsody: effectiveTextProsodyEnabled.value,
          stillCurrent,
        });
        if (!stillCurrent()) return;
        carriedDirective = directiveRes.trailingDirective;
        compiled = directiveRes.compiled;
        if (!compiled) continue;
      } else {
        carriedDirective = sentenceDirectiveScan.trailingDirective;
      }

      compiled.skippedVoqsSymbols.forEach((sym) => skippedVoqsAll.add(sym));
      if (compiled.missingLexiconItems.length > 0) {
        missingLexiconAll.push(...compiled.missingLexiconItems);
      }
      if (compiled.syllableOrder.length === 0) continue;
      if (sentences.length > 1) {
        compiled = prefixCompiledSentence(compiled, `s${sIdx + 1}_`);
      }
      totalSubstitutedCount += sentenceSubstitutedCount;
      compiledEntries.push({
        compiled,
        trailingPauseMs: sentence.trailingPauseMs,
        lang: resolvedLang,
        substitutedCount: sentenceSubstitutedCount,
      });
    }

    if (skippedVoqsAll.size > 0) {
      store.pushToast(
        `标签 ${[...skippedVoqsAll].join('、')} 尚未收录实录参数，已跳过该音质修饰`,
        'warning',
        4200,
      );
    }

    const mergedOrder: string[] = [];
    const mergedSyllables: Record<string, Syllable> = {};
    const mergedF0Pins: Array<{ id: string; points: F0PinPoint[] }> = [];
    const mergedVoqsAnchors: PhonationAnchor[] = [];
    let prevLastSylEndGlobal = 0;
    let totalEndSmp = 0;
    let totalMixedRuns = 0;

    compiledEntries.forEach(({ compiled: part }, idx) => {
      const firstSylStart = part.syllableOrder.length
        ? (part.syllables[part.syllableOrder[0]]?.start_smp ?? 0)
        : 0;
      const desiredGapSmp = idx > 0 ? msToSamples(Math.round(compiledEntries[idx - 1].trailingPauseMs * rateScale)) : 0;
      const shiftSmp = idx === 0
        ? 0
        : Math.max(prevLastSylEndGlobal, prevLastSylEndGlobal + desiredGapSmp - firstSylStart);
      const shifted = shiftCompiledSentence(part, shiftSmp);

      for (const sid of shifted.syllableOrder) {
        mergedOrder.push(sid);
        mergedSyllables[sid] = shifted.syllables[sid];
      }
      const lastSid = shifted.syllableOrder[shifted.syllableOrder.length - 1];
      prevLastSylEndGlobal = lastSid ? shifted.syllables[lastSid].end_smp : shifted.totalSmp;
      totalEndSmp = Math.max(totalEndSmp, shifted.totalSmp, prevLastSylEndGlobal);
      mergedF0Pins.push(...shifted.f0Pins);
      mergedVoqsAnchors.push(...shifted.voqsAnchors);
      totalMixedRuns += shifted.appliedMixedProsodyRuns;
    });

    if (mergedOrder.length === 0) {
      if (missingLexiconAll.length > 0) {
        store.pushToast(formatHistoricalMissingNotice(missingLexiconAll), 'warning', 5200);
      } else {
        store.pushToast('请输入需要编译的中/英/日/韩、[IPA] 或 {VoQS} 文本', 'warning');
      }
      return;
    }

    const uniqueLangs = [...new Set(compiledEntries.map((item) => item.lang))];
    const clipLang: 'cmn' | 'en' | 'ja' | 'mixed' =
      uniqueLangs.length === 1
        ? uniqueLangs[0] === 'zh'
          ? 'cmn'
          : uniqueLangs[0] === 'en' || uniqueLangs[0] === 'ja'
            ? uniqueLangs[0]
            : 'mixed'
        : 'mixed';

    const existing = activeClip.value;
    const clip: Clip = {
      id: clipId,
      kind: 'phrase',
      voice_id: voiceId,
      start_smp: 0,
      end_smp: totalEndSmp,
      variants: ['synth'],
      active_variant: 'synth',
      source: {
        lyrics: text,
        speech_rate: rate,
        score: existing?.source?.lyrics === text ? existing.source.score : undefined,
        lang: clipLang,
        transcription: standard,
      },
      syllable_order: mergedOrder,
      syllables: mergedSyllables,
    };

    if (!await applyModelIpaPoses(clip, stillCurrent)) return;

    const timed = applyActiveTimingPolicyToCompiled(clip, mergedF0Pins, mergedVoqsAnchors, rate);
    const finalClip = timed.clip;
    const finalF0Pins = timed.f0Pins;
    const finalVoqsAnchors = timed.voqsAnchors;

    const commands: WorkbenchCommand[] = [
      { type: 'clip.edit', payload: { clip: finalClip, resetAnnotation: true } },
      ...finalF0Pins.map((pin) => ({
        type: 'f0.draw' as const,
        payload: { id: pin.id, points: pin.points },
      })),
      ...(finalVoqsAnchors.length > 0
        ? [{ type: 'phonation.set_anchors' as const, payload: { anchors: finalVoqsAnchors } }]
        : []),
    ];

    const res = store.applyProposal(
      commands,
      compiledEntries.length > 1
        ? `分句编译入轨 (${compiledEntries.length} 句 · ${mergedOrder.length} 音节)`
        : `编译入轨 (${mergedOrder.length} 音节 · ${standard})`,
    );
    if (res.ok) {
      speechTimingBaseSkeleton = timed.skeleton;
      lastSpeechTimingStamp = timed.appliedStamp;
      let summaryToast: string;
      if (compiledEntries.length === 1) {
        if (compiledEntries[0].compiled.badge) {
          summaryToast = compiledEntries[0].compiled.badge;
        } else {
          const prosodyBadge = totalMixedRuns > 0 ? ' · Text2Prosody-Lite 混排韵律' : '';
          const voqsBadge = finalVoqsAnchors.length > 0 ? ` · ${finalVoqsAnchors.length} 个 VoQS 锚点` : '';
          summaryToast = `已将 ${mergedOrder.length} 个音节编译入多轨时间轴${prosodyBadge}${voqsBadge}`;
        }
      } else {
        const langSummary = uniqueLangs.map((l) => SENTENCE_LANG_LABELS[l]).join('/');
        const voqsBadge = finalVoqsAnchors.length > 0 ? ` · ${finalVoqsAnchors.length} 个 VoQS 锚点` : '';
        summaryToast = `已按句号拆分为 ${compiledEntries.length} 句（${langSummary}），共 ${mergedOrder.length} 个音节编入时间轴${voqsBadge}`;
      }
      if (timed.effectiveEqualSyllableMs !== undefined) {
        summaryToast += ` · 等时长 ${timed.effectiveEqualSyllableMs} ms/字`;
      }
      const hasYueTag = /【(?:粤语|广东话|广府话|白话|yue|cantonese)】/iu.test(foldZhTradToSimp(text)) || routedLanguageDictionaryId('yue') === selectedDictionary.value?.id;
      const prosodySummary: CompileProsodySummary = !effectiveTextProsodyEnabled.value
        ? {
            tone: 'warn',
            icon: 'info',
            label: '规则韵律（模型已关）',
            detail: 'Text2Prosody-Lite 自然韵律已关闭，当前按词典声调与规则时长合成。点击查看规则说明。',
          }
        : totalSubstitutedCount > 0 && totalMixedRuns > 0
          ? {
              tone: 'hybrid',
              icon: 'sliders',
              label: `神经韵律 + 局部音标替换 (${totalSubstitutedCount})`,
              detail: '保留 Text2Prosody-Lite 学到的时长、语调与停顿，仅替换被词典或转写标准修改的局部音素。',
            }
          : totalMixedRuns > 0
            ? {
                tone: 'neural',
                icon: 'sparkles',
                label: '神经韵律 · Text2Prosody',
                detail: '当前音轨采用 Text2Prosody-Lite 预测的自然时长与语调曲线（无标调 [IPA] 走 LANG_IPA）。',
              }
            : {
                tone: 'rule',
                icon: 'book',
                label: hasYueTag ? '词典与变调规则 · 粤语' : 'IPA 声调与规则时长',
                detail: hasYueTag
                  ? '粤语不在 Text2Prosody-Lite 训练集内，当前严格按粤拼声调、连读变调与入声闭塞规则合成。'
                  : '直写标调 [IPA]、自定义方言或词条固定韵律：严格按所写声调、调型与规则时长合成。',
              };
      completeTextCompile(finalClip, summaryToast, {
        prosodySummary,
        userInitiated,
        suppressToast: missingLexiconAll.length > 0,
      });
      if (missingLexiconAll.length > 0) {
        store.pushToast(formatHistoricalMissingNotice(missingLexiconAll, mergedOrder.length), 'warning', 5200);
      } else if (warningsList.length > 0) {
        store.pushToast(warningsList[0], 'warning', 3600);
      }
    } else {
      store.pushToast(res.error?.hint ?? '文本编译写入轨道失败，请检查词条参数是否越界', 'warning', 4200);
    }
  } catch (error) {
    if (stillCurrent()) store.pushToast(error instanceof Error ? error.message : '文本编译失败', 'warning');
  } finally {
    if (sequence === compileSequence) compilingText.value = false;
  }
}

onBeforeUnmount(() => {
  compileSequence++;
  inlineReconstructAbort?.abort();
  inlineReconstructAbort = null;
});

function normalizeSyllableToken(text: string): string {
  const cleaned = text.normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
  return cleaned || text.normalize('NFC').trim().toLowerCase();
}

function clampF0PinPointsToSpan(points: readonly F0PinPoint[], minSmp: number, maxSmp: number): F0PinPoint[] {
  if (!points.length || maxSmp <= minSmp) return [];
  const sorted = [...points].sort((a, b) => a.t_smp - b.t_smp);
  const clamped: F0PinPoint[] = [];
  for (const pt of sorted) {
    if (pt.t_smp < minSmp || pt.t_smp > maxSmp) continue;
    const prev = clamped[clamped.length - 1];
    if (prev && prev.t_smp === pt.t_smp) prev.f0_hz = pt.f0_hz;
    else clamped.push({ t_smp: pt.t_smp, f0_hz: pt.f0_hz });
  }
  if (!clamped.length) {
    const firstHz = sorted[0].f0_hz;
    return [
      { t_smp: minSmp, f0_hz: firstHz },
      { t_smp: maxSmp, f0_hz: sorted[sorted.length - 1].f0_hz },
    ];
  }
  const out: F0PinPoint[] = [
    ...(clamped[0].t_smp > minSmp ? [{ t_smp: minSmp, f0_hz: clamped[0].f0_hz }] : []),
    ...clamped,
    ...(clamped[clamped.length - 1].t_smp < maxSmp ? [{ t_smp: maxSmp, f0_hz: clamped[clamped.length - 1].f0_hz }] : []),
  ];
  return out.length >= 2 ? out : [];
}

function applyDictionaryTranscription(syllables: Syllable[], sourceText?: string): { substitutedCount: number } {
  const activeZhStd = (mandarinStandards.some((s) => s === g2pStandard.value) ? g2pStandard.value : dictionaryPrefs.value.zhStandard) as MappingStandard;
  const personalByLang = buildLanguageRoutedPersonalMaps(activeZhStd);
  const plainAll = parseVoqsScopedText(g2pText.value.trim()).plainText;
  const activeKana = kanaText === plainAll ? kanaWords : undefined;
  const activeKo = koText === plainAll ? koWords : undefined;
  const personalBookForLang = (lang: ReadingRow['language']): string | undefined => {
    if (lang !== 'zh' && lang !== 'en' && lang !== 'ja' && lang !== 'ko' && lang !== 'yue') return undefined;
    const id = routedLanguageDictionaryId(lang);
    return findManagedDictionary(id)?.kind === 'personal' ? id : undefined;
  };
  const rowsMatchSyllables = (candidateRows: readonly ReadingRow[]) =>
    candidateRows.length === syllables.length &&
    !syllables.some((s, i) => normalizeSyllableToken(s.text) !== normalizeSyllableToken(candidateRows[i].word));

  const splitRows = (
    sourceText !== undefined
      ? reviewText(sourceText, activeZhStd, cmuLexicon.value, new Map(), activeKana, { koLexicon: activeKo, personalByLang })
      : (runG2pReview(), reviewRows.value)
  ).filter((row) => !!row.word.trim());

  let readings = splitRows;
  let usedUnsplitEn = false;
  if (!rowsMatchSyllables(readings)) {
    const fallbackText = sourceText ?? g2pText.value.trim();
    const unsplitRows = reviewText(
      fallbackText,
      activeZhStd,
      cmuLexicon.value,
      new Map(),
      activeKana,
      { splitEnglishSyllables: false, koLexicon: activeKo, personalByLang },
    ).filter((row) => !!row.word.trim());
    if (rowsMatchSyllables(unsplitRows)) {
      readings = unsplitRows;
      usedUnsplitEn = true;
    } else {
      throw new Error('模型与所选转写方案的分段不同');
    }
  }
  let substitutedCount = 0;
  for (const [index, syllable] of syllables.entries()) {
    const reading = readings[index];
    if (!reading.ipa) throw new Error(`所选转写方案未解析「${reading.word}」`);
    const langBookId = personalBookForLang(reading.language);
    const userEntry =
      lookupUserLexiconReading(reading, activeZhStd, langBookId, Boolean(langBookId)) ??
      (langBookId ? lookupUserLexiconReading(reading, activeZhStd) : undefined);
    let phones = userEntry?.ipaPhones?.length && reading.ipa === userEntry.ipaJoined
      ? [...userEntry.ipaPhones]
      : splitIpaToPhonemes(reading.ipa);
    if (usedUnsplitEn && reading.language === 'en' && !userEntry?.ipaPhones?.length) {
      const splitForWord = reviewText(reading.word, activeZhStd, cmuLexicon.value, new Map(), undefined, { personalByLang });
      if (splitForWord.length > 1) {
        const mergedPhones = splitForWord.flatMap((part) => {
          const partEntry =
            lookupUserLexiconReading(part, activeZhStd, langBookId, Boolean(langBookId)) ??
            (langBookId ? lookupUserLexiconReading(part, activeZhStd) : undefined);
          return partEntry?.ipaPhones?.length ? partEntry.ipaPhones : splitIpaToPhonemes(part.ipa);
        });
        if (mergedPhones.length > 0) phones = mergedPhones;
      }
    }
    const prevPhones = syllable.ipa;
    if (
      userEntry ||
      (reading.language === 'zh' && activeZhStd !== 'Standard Chinese (Beijing)') ||
      phones.length !== prevPhones.length ||
      phones.some((p, pIdx) => p !== prevPhones[pIdx])
    ) {
      substitutedCount++;
    }
    const segments = buildSegmentsForSyllable(
      syllable.id,
      phones,
      syllable.start_smp,
      syllable.end_smp,
      speakerModel.value,
      userEntry?.poseSetId ?? selectedIpaPoseSetId.value,
      {
        segmentRatios: userEntry?.segmentRatios,
        segmentPoses: userEntry?.segmentPoses,
      },
    );
    if (!userEntry?.segmentRatios && segments.length === syllable.segments.length) {
      for (const [i, segment] of segments.entries()) {
        const prior = syllable.segments[i];
        segment.start_smp = prior.start_smp;
        segment.end_smp = prior.end_smp;
        if (segment.stop_timing && prior.stop_timing) {
          const priorAspirated = prior.stop_timing.aspiration_ms > 0;
          const curTraits = phoneTraits(segment.ipa);
          const segDurMs = samplesToMs(segment.end_smp - segment.start_smp);
          if (
            priorAspirated === curTraits.aspirated &&
            prior.stop_timing.closure_ms + prior.stop_timing.release_ms <= Math.max(11, Math.round(segDurMs))
          ) {
            segment.stop_timing = prior.stop_timing;
          } else {
            segment.stop_timing = speechStopTiming(segment.ipa, segDurMs);
          }
        }
      }
    } else if (!userEntry?.segmentRatios && syllable.segments.length >= 2 && segments.length >= 2 && segments[0].role === 'onset' && syllable.segments[0].role === 'onset') {
      // Preserve predicted consonant/rime split while redistributing mismatched rime/coda segments proportionally.
      const minOnset = segments[0].stop_timing ? msToSamples(segments[0].stop_timing.closure_ms + segments[0].stop_timing.release_ms) : msToSamples(20);
      const minTail = msToSamples(20) * (segments.length - 1);
      const splitSmp = Math.max(syllable.start_smp + minOnset, Math.min(syllable.end_smp - minTail, syllable.segments[0].end_smp));
      if (splitSmp > syllable.start_smp && splitSmp < syllable.end_smp) {
        segments[0].start_smp = syllable.start_smp;
        segments[0].end_smp = splitSmp;
        if (segments[0].stop_timing && syllable.segments[0].stop_timing && splitSmp - syllable.start_smp >= minOnset) {
          const priorAspirated = syllable.segments[0].stop_timing.aspiration_ms > 0;
          const curTraits = phoneTraits(segments[0].ipa);
          const segDurMs = samplesToMs(splitSmp - syllable.start_smp);
          segments[0].stop_timing = priorAspirated === curTraits.aspirated
            ? syllable.segments[0].stop_timing
            : speechStopTiming(segments[0].ipa, segDurMs);
        }
        const rem = buildSegmentsForSyllable(syllable.id, phones.slice(1), splitSmp, syllable.end_smp, speakerModel.value);
        for (let i = 1; i < segments.length; i++) {
          segments[i].start_smp = rem[i - 1].start_smp;
          segments[i].end_smp = rem[i - 1].end_smp;
        }
      }
    }
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (!seg.stop_timing) continue;
      const minSmp = msToSamples(seg.stop_timing.closure_ms + seg.stop_timing.release_ms);
      const deficit = minSmp - (seg.end_smp - seg.start_smp);
      if (deficit <= 0) continue;
      if (i + 1 < segments.length && segments[i + 1].end_smp - segments[i + 1].start_smp - msToSamples(20) >= deficit) {
        seg.end_smp += deficit;
        segments[i + 1].start_smp += deficit;
      } else if (i > 0 && segments[i - 1].end_smp - segments[i - 1].start_smp - msToSamples(20) >= deficit) {
        segments[i - 1].end_smp -= deficit;
        seg.start_smp -= deficit;
      }
    }
    if (segments.some(seg => seg.stop_timing && seg.end_smp - seg.start_smp < msToSamples(seg.stop_timing.closure_ms + seg.stop_timing.release_ms))) {
      throw new Error(`预测时长使「${reading.word}」低于塞音闭塞和释放下限`);
    }
    syllable.ipa = phones;
    syllable.segments = segments;
    syllable.nucleus_index = Math.max(0, segments.findIndex(segment => segment.role === 'nucleus'));
    syllable.reading_candidates = reading.choices.length > 1 ? reading.choices.map(choice => `[${choice}]`) : undefined;
    if (userEntry?.segmentPoses?.some((p) => p.authored === true)) {
      const authoredPoses = segments
        .map((seg, segIdx) => (userEntry.segmentPoses?.[segIdx]?.authored === true ? { seg_index: segIdx, seg_id: seg.id, delta: {} } : null))
        .filter((pose): pose is { seg_index: number; seg_id: string; delta: Record<string, never> } => Boolean(pose));
      syllable.overrides = {
        ...syllable.overrides,
        poses: authoredPoses,
      };
    }
  }
  return { substitutedCount };
}

async function compileDialectToTrack(stillCurrent: () => boolean, userInitiated = false) {
  const dictionary = selectedDictionary.value;
  if (!dictionary) return;
  try {
    const fRef = store.project.value.voices[store.activeVoiceId.value]?.f0_ref_hz ?? 165;
    const voice = store.activeVoiceId.value;
    const rateScale = speechRateToDurationScale(speechRate.value);
    const fragment = compileDialectTextFragment(dictionary, g2pText.value.trim(), {
      choices: dialectChoices.value,
      speaker: speakerModel.value,
      fRef,
      rateScale,
      poseSetId: selectedIpaPoseSetId.value,
      idPrefix: 'dialect',
      usePersonalOverlay: true,
    });
    const clip: Clip = {
      id: store.activeClipId.value,
      kind: 'phrase',
      voice_id: voice,
      start_smp: 0,
      end_smp: fragment.totalSmp,
      variants: ['synth'],
      active_variant: 'synth',
      source: { lyrics: g2pText.value, speech_rate: speechRate.value, transcription: dictionary.id, lang: 'mixed' },
      syllable_order: fragment.syllableOrder,
      syllables: fragment.syllables,
    };
    if (!await applyModelIpaPoses(clip, stillCurrent)) return;
    const timed = applyActiveTimingPolicyToCompiled(clip, fragment.f0Pins, fragment.voqsAnchors, speechRate.value);
    const finalClip = timed.clip;
    const commands: WorkbenchCommand[] = [
      { type: 'clip.edit', payload: { clip: finalClip, resetAnnotation: true } },
      ...timed.f0Pins.map((pin) => ({
        type: 'f0.draw' as const,
        payload: { id: pin.id, points: pin.points },
      })),
      ...(timed.voqsAnchors.length > 0
        ? [{ type: 'phonation.set_anchors' as const, payload: { anchors: timed.voqsAnchors } }]
        : []),
    ];
    if (store.applyProposal(commands, `编译方言 ${dictionary.name}`).ok) {
      speechTimingBaseSkeleton = timed.skeleton;
      lastSpeechTimingStamp = timed.appliedStamp;
      const equalSuffix = timed.effectiveEqualSyllableMs !== undefined ? ` · 等时长 ${timed.effectiveEqualSyllableMs} ms/字` : '';
      completeTextCompile(finalClip, `${dictionary.name} · ${fragment.syllableOrder.length} 个音节${equalSuffix}`, {
        userInitiated,
        prosodySummary: {
          tone: 'rule',
          icon: 'book',
          label: `方言规则 · ${dictionary.name}`,
          detail: '方言词典严格按方言声调类别、自定调型曲线与连读变调规则合成，不套用普通话韵律。',
        },
      });
    }
  } catch (error) { store.pushToast(error instanceof Error ? error.message : String(error), 'warning'); }
}

const loadedBuiltinCorpusName = ref<string | null>(null);
interface CompileProsodySummary {
  tone: 'neural' | 'hybrid' | 'rule' | 'warn';
  icon: 'sparkles' | 'sliders' | 'book' | 'info';
  label: string;
  detail: string;
}
const lastCompileProsody = ref<CompileProsodySummary | null>(null);

function completeTextCompile(
  clip: Clip,
  message: string,
  options?: { preserveEntryTarget?: boolean; prosodySummary?: CompileProsodySummary | null; userInitiated?: boolean; suppressToast?: boolean },
): void {
  const first = clip.syllable_order[0];
  if (!first) return;
  if (options?.userInitiated) {
    firstUserSynthesisNoticeTracker.markUserCompiled();
  } else {
    firstUserSynthesisNoticeTracker.clearPending();
  }
  loadedBuiltinCorpusName.value = null;
  if (options?.prosodySummary !== undefined) {
    lastCompileProsody.value = options.prosodySummary;
  }
  if (!options?.preserveEntryTarget) {
    activeDictionaryEntryTarget.value = null;
    saveEntryWordDraft.value = '';
  }
  store.clearAnnotationAudio();
  setAnnotationSource(null);
  store.playheadSmp.value = 0;
  store.selectedSyllableId.value = first;
  const segment = clip.syllables[first]?.segments[0];
  store.selectedPhonemeIds.value = segment ? [segment.id] : [];
  if (segment?.params && segment.params.length === 19) {
    store.currentTractParams.value = tractArray19ToRecord(segment.params);
  } else {
    const fallback = getFullPoseForIpa(segment?.ipa ?? 'ə', undefined, speakerModel.value);
    store.currentTractParams.value = { ...fallback.params };
    store.currentTractExtras.value = cloneTractExtras(fallback.extras);
  }
  if (!options?.suppressToast) {
    store.pushToast(message, 'success', 2600);
  }
}

interface CompileRuleSentenceOptions {
  activeZhStd: MappingStandard;
  activeLtcStd?: string;
  activeSiniticStd?: string;
  personalByLang: Record<'zh' | 'en' | 'ja' | 'ko' | 'yue' | 'ltc' | 'ipa', Lexicon>;
  activeKana?: KanaLexicon;
  koLexicon?: KoreanLexicon;
  speaker: string;
  rateScale: number;
  fRef: number;
  poseSetId: string;
  clipId: string;
  useTextProsody: boolean;
  stillCurrent: () => boolean;
  initialBracketLang?: BracketLanguageTag | null;
  preferredPersonalBookId?: string;
  bypassPersonalPrefGate?: boolean;
  yueLexicon?: CantoneseLexicon;
  ltcLexicon?: HistoricalChineseLexicon;
  siniticLexicon?: SiniticDialectLexicon;
  languagePersonalBooks?: Partial<Record<'zh' | 'en' | 'ja' | 'ko' | 'yue' | 'ltc', string>>;
}

async function compileRuleSentence(
  sentenceText: string,
  opts: CompileRuleSentenceOptions,
): Promise<CompiledSentenceData | null> {
  const voqsParsed = parseVoqsScopedText(sentenceText);
  const scopedRows: Array<{ row: ReadingRow; voqsState: ActiveVoqsState | null; jaTone?: string }> = [];
  let activeBracketLang: BracketLanguageTag | null = opts.initialBracketLang ?? null;
  for (const chunk of voqsReadingChunks(voqsParsed)) {
    if (!chunk.text.trim()) {
      if (!chunk.syntheticSpace && scopedRows.length > 0) {
        const prev = scopedRows[scopedRows.length - 1].row;
        if (prev.language === 'ipa' && !prev.linkedToNext) {
          prev.pause = Math.max(prev.pause, IPA_SPACE_PAUSE_MS);
        }
      }
      continue;
    }
    const hasBracketJa = activeBracketLang === 'ja' && !/^\s*[\[［]/u.test(chunk.text);
    const hasKana = !/^\s*[\[［]/u.test(chunk.text) && /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(chunk.text);
    const hasKanaAndHan = hasKana && /\p{Script=Han}/u.test(chunk.text);
    let chunkRows: ReadingRow[] | null = null;
    let jaToneByIndex: string[] | null = null;
    if ((hasBracketJa || hasKana) && opts.activeKana !== undefined) {
      try {
        const jaPlan = await analyzeJapaneseAccent(chunk.text);
        const allowPlan = hasBracketJa || (jaPlan.moras.length > 0 && jaPlan.warnings.length === 0);
        if (allowPlan && jaPlan.moras.length > 0) {
          chunkRows = jaPlan.moras.map((mora) => {
            const pHit = lookupUserLexiconEntry(mora.text, 'ja', {}, opts.languagePersonalBooks?.ja, Boolean(opts.languagePersonalBooks?.ja));
            return {
              word: mora.text,
              ipa: pHit?.ipaJoined || mora.ipa,
              language: 'ja' as const,
              prosodyLangHint: 'ja' as const,
              choices: [mora.ipa],
              pause: mora.pauseMs,
              phraseEnd: mora.phraseEnd,
              endsWithQuestion: mora.isQuestion,
            };
          });
          jaToneByIndex = jaPlan.moras.map((mora) => mora.tone);
        }
      } catch {
        // Fallback smoothly to japaneseKanjiReadingsFor + reviewText.
      }
    }
    if (!chunkRows) {
      const needsJaKanji = (hasBracketJa || hasKanaAndHan) && /\p{Script=Han}/u.test(chunk.text);
      const chunkJaKanji = needsJaKanji ? await japaneseKanjiReadingsFor(chunk.text).catch(() => undefined) : undefined;
      chunkRows = reviewText(
        chunk.text,
        opts.activeZhStd,
        cmuLexicon.value,
        new Map(),
        opts.activeKana,
        {
          continuesSentence: chunk.continuesSentence,
          primaryLang: hasBracketJa || chunkJaKanji?.size ? 'ja' : undefined,
          jaKanji: chunkJaKanji,
          yueLexicon: opts.yueLexicon,
          ltcLexicon: opts.ltcLexicon,
          siniticLexicon: opts.siniticLexicon,
          koLexicon: opts.koLexicon,
          initialLanguageTag: activeBracketLang,
          personalByLang: opts.personalByLang,
        },
      );
    }
    const chunkLastTag = extractLastLanguageBracketTag(chunk.text);
    if (chunkLastTag !== null) {
      activeBracketLang = chunkLastTag === 'auto' ? null : chunkLastTag;
    }
    const valid = chunkRows.flatMap((r, rIdx) =>
      r.word.trim().length > 0 ? [{ row: r, jaTone: jaToneByIndex?.[rIdx] }] : [],
    );
    if (valid.length === 0) {
      const chunkPause = extractChunkOnlyPause(chunk.text);
      if (chunkPause && scopedRows.length > 0) {
        const prev = scopedRows[scopedRows.length - 1].row;
        if (!prev.linkedToNext) {
          prev.pause = Math.max(prev.pause, chunkPause.durationMs);
          if (chunkPause.phraseEnd) prev.phraseEnd = true;
          if (chunkPause.timed) prev.explicitTimedPause = true;
          if (chunkPause.isQuestion) prev.endsWithQuestion = true;
        }
      }
      continue;
    }
    const prevRow = scopedRows.at(-1)?.row;
    if (prevRow && !prevRow.linkedToNext && valid[0].row.leadingPause) {
      prevRow.pause = Math.max(prevRow.pause, valid[0].row.leadingPause);
      if (valid[0].row.leadingPausePhraseEnd) prevRow.phraseEnd = true;
      if (valid[0].row.leadingPauseTimed) prevRow.explicitTimedPause = true;
    }
    for (const item of valid) {
      scopedRows.push({ row: item.row, voqsState: chunk.state, jaTone: item.jaTone });
    }
  }

  if (scopedRows.length === 0) {
    return null;
  }

  let curSmp = 0;
  let cumulativeStepOffsetSt = 0;
  const syllableOrder: string[] = [];
  const syllables: Record<string, Syllable> = {};
  const voqsSyllableItems: Array<{
    syllableId: string;
    startSmp: number;
    endSmp: number;
    state: ActiveVoqsState | null;
  }> = [];

  const speechRows: Array<{
    idx: number;
    row: ReadingRow;
    jaTone?: string;
    voqsState: ActiveVoqsState | null;
    userEntry: ReturnType<typeof lookupUserLexiconReading>;
    supraseg: ReturnType<typeof parseIpaSuprasegmentals>;
    phonemes: string[];
    gapMs: number;
  }> = [];
  const missingLexiconItems: HistoricalMissingItem[] = [];
  for (const { row, voqsState, jaTone } of scopedRows) {
    const langBookId =
      opts.preferredPersonalBookId ??
      (row.language === 'zh' || row.language === 'en' || row.language === 'ja' || row.language === 'yue' || row.language === 'ltc'
        ? opts.languagePersonalBooks?.[row.language]
        : undefined);
    const bypassGate = Boolean(opts.bypassPersonalPrefGate || langBookId);
    const lookupStd = row.language === 'ltc'
      ? (opts.activeLtcStd ?? routedLanguageDictionaryId('ltc'))
      : (row.language === 'ipa' && opts.activeSiniticStd ? opts.activeSiniticStd : opts.activeZhStd);
    const userEntry =
      lookupUserLexiconReading(row, lookupStd, langBookId, bypassGate) ??
      (langBookId && !opts.preferredPersonalBookId ? lookupUserLexiconReading(row, lookupStd) : undefined);
    const rawIpa = userEntry?.ipaJoined || row.ipa || '';
    if (!rawIpa && row.missingInLexicon) {
      missingLexiconItems.push({ word: row.word, schemeId: row.missingSchemeId });
      continue;
    }
    const isUnstressedEn = row.language === 'en' && !/[ˈˌ]/u.test(rawIpa);
    const supraseg = parseIpaSuprasegmentals(rawIpa, { isUnstressedEnglish: isUnstressedEn });
    const phonemes = userEntry?.ipaPhones?.length && rawIpa === userEntry.ipaJoined
      ? [...userEntry.ipaPhones]
      : splitIpaToPhonemes(rawIpa);
    const gapMs =
      row.linkedToNext || supraseg.linkedAfter
        ? 0
        : Math.min(row.explicitTimedPause ? EXTIPA_TIMED_PAUSE_MAX_MS : 350, row.pause);
    if (phonemes.length === 0) {
      // Never synthesize stray punctuation/stress marks as phantom `[ə]`; fold any trailing pause onto previous syllable.
      const prev = speechRows.at(-1);
      if (prev && gapMs > 0) {
        prev.gapMs = Math.max(prev.gapMs, gapMs);
        prev.row.pause = Math.max(prev.row.pause, row.pause);
        if (row.phraseEnd) prev.row.phraseEnd = true;
        if (row.explicitTimedPause) prev.row.explicitTimedPause = true;
        if (row.endsWithQuestion) prev.row.endsWithQuestion = true;
      }
      continue;
    }
    speechRows.push({ idx: speechRows.length, row, jaTone, voqsState, userEntry, supraseg, phonemes, gapMs });
  }
  if (speechRows.length === 0) {
    if (missingLexiconItems.length > 0) {
      return {
        syllableOrder: [],
        syllables: {},
        totalSmp: 0,
        f0Pins: [],
        voqsAnchors: [],
        badge: '',
        appliedMixedProsodyRuns: 0,
        skippedVoqsSymbols: voqsParsed.skippedSymbols,
        missingLexiconItems,
      };
    }
    return null;
  }

  const phoneDurationsList = speechRows.map(({ phonemes, gapMs }, idx) => {
    const left = speechRows[idx - 1];
    return speechPhoneDurations(
      phonemes,
      left?.gapMs === 0 ? left.phonemes.at(-1) : undefined,
      gapMs === 0 ? speechRows[idx + 1]?.phonemes[0] : undefined,
    );
  });

  // Apply Cantonese (yue) dialect sandhi rules & checked-tone metadata strictly from the active Cantonese profile.
  const yueSandhiOverrides = new Map<number, { levels: string; checked: boolean }>();
  const activeYueDictId = routedLanguageDictionaryId('yue');
  const yueSandhiProfile = resolveDialectProfileById(activeYueDictId) ?? builtInDialectProfile('yue');
  const yueCorePack = coreDialect(yueSandhiProfile);
  {
    let idx = 0;
    while (idx < speechRows.length) {
      const startItem = speechRows[idx];
      if (startItem.row.language !== 'yue') {
        idx++;
        continue;
      }
      const startGroup = startItem.voqsState
        ? `${startItem.voqsState.phonation?.symbol ?? ''}:${startItem.voqsState.larynxHeightCm ?? ''}`
        : 'plain';
      let end = idx + 1;
      while (end < speechRows.length) {
        const prevItem = speechRows[end - 1];
        const curItem = speechRows[end];
        if (curItem.row.language !== 'yue') break;
        const curGroup = curItem.voqsState
          ? `${curItem.voqsState.phonation?.symbol ?? ''}:${curItem.voqsState.larynxHeightCm ?? ''}`
          : 'plain';
        if (curGroup !== startGroup) break;
        if (prevItem.row.phraseEnd || prevItem.gapMs >= 120) break;
        end++;
      }
      const group = speechRows.slice(idx, end);
      const inputs: SandhiSyllableInput[] = [];
      let allMapped = true;
      for (let gIdx = 0; gIdx < group.length; gIdx++) {
        const item = group[gIdx];
        const tone = toneDigits(item.supraseg.effectiveTone ?? item.userEntry?.toneLevels ?? '');
        if (!tone) {
          allMapped = false;
          break;
        }
        let cat = yueCorePack.categories.find((c) => c.levels === tone && !c.id.startsWith('level:'));
        if (!cat) {
          const cid = `level:${tone}`;
          cat = yueCorePack.categories.find((c) => c.id === cid);
          if (!cat) {
            cat = {
              id: cid,
              label: tone,
              levels: tone,
              dur_scale: item.supraseg.checked ? 0.55 : 1,
              checked: item.supraseg.checked,
              coda_release: item.supraseg.checked ? 'unreleased' : 'released',
            };
            yueCorePack.categories.push(cat);
          }
        }
        inputs.push({
          text: item.row.word,
          tone_id: cat.id,
          domain_id: '0',
          is_prepausal: gIdx === group.length - 1 || Boolean(item.row.phraseEnd),
        });
      }
      if (allMapped && inputs.length > 0) {
        const sandhiRes = applyDialectSandhi(yueCorePack, inputs);
        if (sandhiRes.ok) {
          sandhiRes.value.forEach((out, offset) => {
            yueSandhiOverrides.set(idx + offset, {
              levels: out.levels,
              checked: out.checked || group[offset].supraseg.checked,
            });
          });
        }
      }
      idx = end;
    }
  }

  const speechLangOf = (lang: ReadingRow['language']): 'zh' | 'en' | 'ja' | 'ko' | 'ipa' | undefined =>
    lang === 'zh' || lang === 'en' || lang === 'ja' || lang === 'ko' || lang === 'ipa' ? lang : (lang ? 'ipa' : undefined);
  const naturalDurationWeightsMs = speechRows.map(({ row, supraseg, phonemes }, idx) => {
    const yueOver = yueSandhiOverrides.get(idx);
    const checkedMul =
      (row.language === 'yue' || row.language === 'ltc' || row.language === 'ipa' || row.prosodyLangHint === 'ipa') &&
      (yueOver?.checked || supraseg.checked)
        ? 0.58
        : 1;
    const rawDurScale = supraseg.checked ? (supraseg.durationScale / 0.65) * checkedMul : supraseg.durationScale;
    const effectiveScale = connectedRuleDurationScale(phonemes, rawDurScale, speechLangOf(row.language));
    return estimateSyllableNaturalDurationMs(
      phonemes,
      effectiveScale,
      opts.rateScale,
      phoneDurationsList[idx],
    );
  });

  type MixedProsodyPrediction = Awaited<ReturnType<typeof predictSpeechProsody>>;
  const mixedProsodyByRun: Array<{
    run: { startIndex: number; endIndex: number; text: string };
    prediction: MixedProsodyPrediction;
  }> = [];
  const predictedDurMsByRow = new Map<number, number>();
  const predictedPhoneMsByRow = new Map<number, number[]>();
  const predictedPauseMsByRow = new Map<number, number>();
  // Pre-detect contiguous multi-syllable whole-word entries across all languages (en/zh/ja/yue)
  // BEFORE Text2Prosody-Lite runs so predicted F0 pins never overlap or overwrite saved entryProsody.
  const wholeWordEntryByStartRow = new Map<number, { entry: NonNullable<ReturnType<typeof lookupUserLexiconEntry>>; spanCount: number }>();
  const rowsCoveredByWholeEntry = new Set<number>();
  for (let idx = 0; idx < speechRows.length; idx++) {
    if (rowsCoveredByWholeEntry.has(idx)) continue;
    const { row, userEntry } = speechRows[idx];
    if (userEntry?.entryProsody && userEntry.entryProsody.syllables.length > 1) {
      wholeWordEntryByStartRow.set(idx, { entry: userEntry, spanCount: 1 });
      rowsCoveredByWholeEntry.add(idx);
      continue;
    }
    if (
      row.sourceWord &&
      row.syllableIndex === 0 &&
      (row.syllableCount ?? 0) > 1 &&
      idx + row.syllableCount! <= speechRows.length
    ) {
      const spanCount = row.syllableCount!;
      const contiguousGroup = speechRows
        .slice(idx, idx + spanCount)
        .every((item, offset) => item.row.language === row.language && item.row.sourceWord === row.sourceWord && item.row.syllableIndex === offset);
      if (contiguousGroup) {
        const langBookId =
          opts.preferredPersonalBookId ??
          (row.language === 'zh' || row.language === 'en' || row.language === 'ja' || row.language === 'ko' || row.language === 'yue' || row.language === 'ltc'
            ? opts.languagePersonalBooks?.[row.language]
            : undefined);
        const bypassGate = Boolean(opts.bypassPersonalPrefGate || langBookId);
        const wholeEntry = lookupWholeWordEntryForReading(row, langBookId, bypassGate);
        if (wholeEntry?.entryProsody && wholeEntry.entryProsody.syllables.length > 1) {
          wholeWordEntryByStartRow.set(idx, { entry: wholeEntry, spanCount });
          for (let k = 0; k < spanCount; k++) rowsCoveredByWholeEntry.add(idx + k);
        }
      }
    }
  }

  if (opts.useTextProsody) {
    const defaultPlainRows = reviewText(
      voqsParsed.plainText,
      opts.activeZhStd,
      cmuLexicon.value,
      new Map(),
      opts.activeKana,
      { koLexicon: opts.koLexicon },
    ).filter((r) => r.word.trim().length > 0);
    const runs = extractMixedProsodyRuns(
      speechRows.map(({ row, jaTone, voqsState, userEntry, supraseg, phonemes }, rowIdx) => {
        const hasSavedCustomProsody = Boolean(
          rowsCoveredByWholeEntry.has(rowIdx) ||
            userEntry?.f0Contour?.length ||
            userEntry?.entryProsody?.syllables.length,
        );
        const isUntrainedLang = row.language === 'yue' || row.language === 'ltc' || row.language === 'es';
        const isDirectIpaWithTone =
          row.language === 'ipa' &&
          (supraseg.effectiveTone !== undefined ||
            userEntry?.toneLevels !== undefined ||
            /[⁰¹²³⁴⁵˥˦˧˨˩꜒꜓꜔꜕꜖ꜛꜜ]/u.test(row.word));
        const defaultToneForWord = (() => {
          if (row.language !== 'zh') return undefined;
          const match = defaultPlainRows.find(
            (dr) => normalizeSyllableToken(dr.word) === normalizeSyllableToken(row.word),
          );
          return match ? parseIpaSuprasegmentals(match.ipa).effectiveTone : undefined;
        })();
        const userChangedTone =
          userEntry?.toneLevels !== undefined &&
          (row.language !== 'zh' || userEntry.toneLevels !== defaultToneForWord);
        const hasExplicitToneConflict =
          hasSavedCustomProsody ||
          isUntrainedLang ||
          isDirectIpaWithTone ||
          userChangedTone ||
          (row.language !== 'zh' && /[⁰¹²³⁴⁵˥˦˧˨˩꜒꜓꜔꜕꜖ꜛꜜ]/u.test(row.word));
        const canPredict = phonemes.length > 0 && !hasSavedCustomProsody;
        const lang = speechLangOf(row.language);
        const prosodyTone =
          lang === 'en'
            ? String(supraseg.stress)
            : lang === 'ja'
              ? (jaTone ?? supraseg.effectiveTone ?? userEntry?.toneLevels)
              : (supraseg.effectiveTone ?? userEntry?.toneLevels);
        return {
          word: row.word,
          language: lang,
          ipaPhones: canPredict ? phonemes : undefined,
          prosodyTone,
          explicitTone: Boolean(row.explicitAnnotation || userChangedTone),
          prosodyLangHint: row.prosodyLangHint,
          endsWithQuestion: row.endsWithQuestion,
          sourceWord: row.sourceWord,
          explicitAnnotation: row.explicitAnnotation,
          syllableIndex: row.syllableIndex,
          syllableCount: row.syllableCount,
          pause: row.pause,
          phraseEnd: row.phraseEnd,
          linkedToNext: row.linkedToNext,
          eligible:
            (lang === 'zh' || lang === 'en' || lang === 'ja' || lang === 'ko' || lang === 'ipa') &&
            !hasExplicitToneConflict &&
            canPredict,
          groupKey: voqsState ? `${voqsState.phonation?.symbol ?? ''}:${voqsState.larynxHeightCm ?? ''}` : 'plain',
        };
      }),
    );
    if (runs.length > 0) {
      const settled = await Promise.allSettled(
        runs.map((run) => {
          if (run.ipaSyllables?.length) {
            const uniqueHints = new Set(
              run.ipaSyllables
                .map((s) => s.lang_hint)
                .filter((h): h is 'zh' | 'en' | 'ja' | 'ko' | 'ar' | 'fa' | 'ipa' => Boolean(h)),
            );
            const reqLang: 'auto' | 'zh' | 'en' | 'ja' | 'ko' | 'ar' | 'fa' | 'ipa' =
              uniqueHints.size === 1 ? [...uniqueHints][0] : 'auto';
            return predictSpeechProsody(run.text, opts.speaker, opts.rateScale, reqLang, undefined, {
              ipaSyllables: run.ipaSyllables,
            });
          }
          if (run.text.includes('[')) {
            return predictSpeechProsody(run.text, opts.speaker, opts.rateScale, 'auto');
          }
          const runHasHan = /\p{Script=Han}/u.test(run.text);
          const runHasLatin = /\p{Script=Latin}/u.test(run.text);
          const runLang: 'auto' | 'zh' | 'en' =
            runHasHan && !runHasLatin ? 'zh' : runHasLatin && !runHasHan ? 'en' : 'auto';
          return predictSpeechProsody(run.text, opts.speaker, opts.rateScale, runLang);
        }),
      );
      if (!opts.stillCurrent()) return null;
      settled.forEach((result, runIdx) => {
        if (result.status !== 'fulfilled') return;
        const run = runs[runIdx];
        const prediction = result.value;
        const runSlice = speechRows.slice(run.startIndex, run.endIndex);
        const mappedDurs = mapProsodyRunDurationsMs(
          runSlice.map((s) => s.row),
          prediction,
          naturalDurationWeightsMs.slice(run.startIndex, run.endIndex),
        );
        if (mappedDurs) {
          mappedDurs.forEach((ms, offset) => {
            predictedDurMsByRow.set(run.startIndex + offset, ms);
          });
        }
        const mappedPhones = mapProsodyRunPhoneDurationsMs(
          runSlice.map((s) => ({
            sourceWord: s.row.sourceWord,
            syllableIndex: s.row.syllableIndex,
            syllableCount: s.row.syllableCount,
            phonemeCount: s.phonemes.length,
          })),
          prediction,
        );
        if (mappedPhones) {
          mappedPhones.forEach((pMs, offset) => {
            if (pMs) predictedPhoneMsByRow.set(run.startIndex + offset, pMs);
          });
        }
        const mappedPauses = mapProsodyRunTrailingPausesMs(
          runSlice.map((s) => s.row),
          prediction,
        );
        if (mappedPauses) {
          mappedPauses.forEach((pMs, offset) => {
            if (pMs > 0) predictedPauseMsByRow.set(run.startIndex + offset, pMs);
          });
        }
        if (!run.timingOnly) {
          mixedProsodyByRun.push({ run, prediction });
        }
      });
    }
  }

  const prosodyCoveredRows = new Set<number>();
  for (const { run } of mixedProsodyByRun) {
    for (let i = run.startIndex; i < run.endIndex; i++) prosodyCoveredRows.add(i);
  }
  const declinationsSt = computePhraseDeclinationSt(
    speechRows.map(({ row, supraseg, userEntry, gapMs }, i) => {
      const predictedGapMs = predictedPauseMsByRow.get(i) ?? 0;
      const effGapMs =
        row.linkedToNext || supraseg.linkedAfter
          ? 0
          : row.explicitTimedPause
            ? Math.min(EXTIPA_TIMED_PAUSE_MAX_MS, gapMs)
            : Math.min(380, Math.max(gapMs * opts.rateScale, predictedGapMs));
      const hasAnyTone = Boolean(
        supraseg.effectiveTone ||
          userEntry?.toneLevels ||
          supraseg.neutralTone ||
          supraseg.stress > 0,
      );
      return {
        gapAfterMs: effGapMs,
        phraseEnd: row.phraseEnd,
        pinnedByProsody: prosodyCoveredRows.has(i) || Boolean(userEntry?.f0Contour?.length) || !hasAnyTone,
      };
    }),
  );

  const savedEntryF0Pins: Array<{ id: string; points: F0PinPoint[] }> = [];
  const savedEntryAnchors: PhonationAnchor[] = [];
  const rowFirstSyllableIndex = new Map<number, number>();
  for (let idx = 0; idx < speechRows.length; idx++) {
    const { row, voqsState, userEntry, supraseg, phonemes, gapMs } = speechRows[idx];
    rowFirstSyllableIndex.set(idx, syllableOrder.length);

    const wholeHit = wholeWordEntryByStartRow.get(idx);
    const multiSylEntry = wholeHit?.entry ?? (userEntry?.entryProsody && userEntry.entryProsody.syllables.length > 1 ? userEntry : undefined);
    const consumedSpanRows = wholeHit?.spanCount ?? 1;

    if (multiSylEntry?.entryProsody && multiSylEntry.entryProsody.syllables.length > 1) {
      const sub = buildFragmentFromSavedProsody(multiSylEntry.entryProsody, {
        mode: 'flow',
        speaker: opts.speaker,
        fRef: opts.fRef,
        rateScale: opts.rateScale,
        poseSetId: multiSylEntry.poseSetId ?? opts.poseSetId,
        idPrefix: `lex_${idx + 1}`,
      });
      const shift = curSmp;
      for (let k = 1; k < consumedSpanRows; k++) {
        rowFirstSyllableIndex.set(idx + k, syllableOrder.length + Math.min(k, Math.max(0, sub.syllableOrder.length - 1)));
      }
      for (const subId of sub.syllableOrder) {
        const s = sub.syllables[subId];
        syllableOrder.push(subId);
        syllables[subId] = {
          ...s,
          start_smp: s.start_smp + shift,
          end_smp: s.end_smp + shift,
          segments: s.segments.map((seg) => ({
            ...seg,
            start_smp: seg.start_smp + shift,
            end_smp: seg.end_smp + shift,
          })),
          targets: s.targets.map((t) => ({
            ...t,
            start_smp: t.start_smp + shift,
            end_smp: t.end_smp + shift,
          })),
        };
        voqsSyllableItems.push({
          syllableId: subId,
          startSmp: s.start_smp + shift,
          endSmp: s.end_smp + shift,
          state: voqsState,
        });
      }
      for (const pin of sub.f0Pins) {
        savedEntryF0Pins.push({
          id: pin.id,
          points: pin.points.map((pt) => ({ ...pt, t_smp: pt.t_smp + shift })),
        });
      }
      if (!voqsState) {
        for (const anchor of sub.voqsAnchors) {
          savedEntryAnchors.push({ ...anchor, t_smp: anchor.t_smp + shift });
        }
      }
      const tailItem = speechRows[idx + consumedSpanRows - 1];
      const effectiveSpanGapMs = tailItem.row.explicitTimedPause
        ? Math.min(EXTIPA_TIMED_PAUSE_MAX_MS, tailItem.gapMs)
        : Math.min(380, tailItem.gapMs * opts.rateScale);
      curSmp = shift + sub.totalSmp + msToSamples(tailItem.row.linkedToNext ? 0 : effectiveSpanGapMs);
      if (tailItem.row.phraseEnd) cumulativeStepOffsetSt = 0;
      idx += consumedSpanRows - 1;
      continue;
    }

    const sid = `syl_${String(idx + 1).padStart(2, '0')}`;
    cumulativeStepOffsetSt += supraseg.stepOffsetSt;
    const phoneDurations = predictedPhoneMsByRow.get(idx) ?? phoneDurationsList[idx];
    const predictedMs = predictedDurMsByRow.get(idx);
    const isStandaloneStop =
      phonemes.length === 1 && (phoneTraits(phonemes[0]).stop || phoneTraits(phonemes[0]).affricate);
    const standaloneStopMinMs = isStandaloneStop
      ? Math.round((phonemes[0].includes('ʰ') ? 135 : 105) * opts.rateScale)
      : 0;
    const floorMs = Math.max(
      standaloneStopMinMs,
      phonemes.reduce((sum, sym) => sum + (phoneTraits(sym).stop ? 12 : 15), 0),
    );
    const durMs = userEntry?.preferredDurationMs
      ? Math.max(55, Math.round(userEntry.preferredDurationMs * opts.rateScale))
      : predictedMs !== undefined
        ? Math.max(floorMs, predictedMs)
        : Math.max(floorMs, naturalDurationWeightsMs[idx]);
    const durSmp = msToSamples(durMs);
    const startSmp = curSmp;
    const endSmp = curSmp + durSmp;

    const segments = buildSegmentsForSyllable(
      sid,
      phonemes,
      startSmp,
      endSmp,
      opts.speaker,
      userEntry?.poseSetId ?? opts.poseSetId,
      {
        speechPhoneMs: phoneDurations,
        segmentRatios: userEntry?.segmentRatios,
        segmentPoses: userEntry?.segmentPoses,
        larynxHeightOverrideCm: voqsState?.larynxHeightCm,
      },
    );

    const yueOverride = yueSandhiOverrides.get(idx);
    const isCheckedSyllable = Boolean(supraseg.checked || yueOverride?.checked);
    if (isCheckedSyllable && segments.at(-1)?.stop_timing) {
      const st = segments.at(-1)!.stop_timing!;
      st.release_ms = 1;
      st.aspiration_ms = 0;
      if (st.vot_ms > 1) st.vot_ms = 1;
    }

    const nucIdx = Math.max(0, segments.findIndex((s) => s.role === 'nucleus'));
    const effectiveTone = yueOverride?.levels ?? supraseg.effectiveTone ?? userEntry?.toneLevels;
    const hasVoicedSeg = segments.some((s) => isSegmentVoicedAt(s, s.end_smp - 1));
    const toneAnchors = resolveSyllableToneAnchors(segments, startSmp, endSmp);
    const targets = buildSyllableQtaTargets(sid, startSmp, endSmp, {
      effectiveTone,
      stress: supraseg.stress,
      stepOffsetSt: cumulativeStepOffsetSt,
      declinationSt: declinationsSt[idx] ?? 0,
      fRefHz: opts.fRef,
      voiced: hasVoicedSeg,
      checked: isCheckedSyllable,
      neutralTone: supraseg.neutralTone && !yueOverride?.levels,
      voicedStartSmp: toneAnchors.voicedStartSmp,
    });

    const clampPa = (v: number) => Math.max(PRESSURE_LIMIT_PA.min, Math.min(PRESSURE_LIMIT_PA.max, Math.round(v)));
    const pDelta = supraseg.pressureDeltaPa;
    const pressureEnv =
      userEntry?.pressure?.length
        ? userEntry.pressure.map((p) => {
            if (!Number.isFinite(p.pressure_pa) || p.pressure_pa < PRESSURE_LIMIT_PA.min || p.pressure_pa > PRESSURE_LIMIT_PA.max) {
              throw new Error(`词条「${row.word}」气压控制点 ${p.pressure_pa} Pa 超出允许范围 (${PRESSURE_LIMIT_PA.min}–${PRESSURE_LIMIT_PA.max} Pa)`);
            }
            return { u: p.u, pressure_pa: Math.round(p.pressure_pa) };
          })
        : pDelta !== 0
          ? [
              { u: 0, pressure_pa: clampPa(640 + pDelta * 0.5) },
              { u: 0.35, pressure_pa: clampPa(840 + pDelta) },
              { u: 0.85, pressure_pa: clampPa(760 + pDelta * 0.8) },
              { u: 1, pressure_pa: clampPa(500 + pDelta * 0.4) },
            ]
          : [
              { u: 0, pressure_pa: 640 },
              { u: 0.35, pressure_pa: 840 },
              { u: 0.85, pressure_pa: 760 },
              { u: 1, pressure_pa: 500 },
            ];

    const authoredPoses = segments
      .map((seg, segIdx) => (userEntry?.segmentPoses?.[segIdx]?.authored === true ? { seg_index: segIdx, seg_id: seg.id, delta: {} } : null))
      .filter((pose): pose is { seg_index: number; seg_id: string; delta: Record<string, never> } => Boolean(pose));

    syllableOrder.push(sid);
    syllables[sid] = {
      id: sid,
      text: row.word,
      ipa: phonemes,
      nucleus_index: nucIdx,
      start_smp: startSmp,
      end_smp: endSmp,
      tone_levels: effectiveTone,
      reading_candidates: row.choices.length > 1 ? row.choices.map((c) => `[${c}]`) : undefined,
      anchor: { policy: 'nucleus_on_beat', lead_ms: nucIdx > 0 ? 70 : 0, bias_ms: 0 },
      segments,
      targets,
      overrides: {
        poses: authoredPoses,
        f0_resid: [],
        pressure: pressureEnv,
        glottis: [{ u0: 0, u1: 1, preset: 'modal', blend: 1 }],
      },
    };

    if (userEntry?.f0Contour?.length) {
      const scaled = scaleContourForReferenceF0(userEntry.f0Contour, userEntry.f0RefHz, opts.fRef);
      const pts: F0PinPoint[] = scaled.map((pt) => ({
        t_smp: startSmp + Math.round(pt.u * Math.max(1, durSmp - 1)),
        f0_hz: pt.hz,
      }));
      if (pts.length >= 2) {
        savedEntryF0Pins.push({ id: `${sid}_lex_f0`, points: pts });
      }
    }

    if (userEntry?.phonation?.length && !voqsState) {
      const span = Math.max(1, endSmp - startSmp);
      userEntry.phonation.forEach((pt, pIdx) => {
        savedEntryAnchors.push({
          id: `${sid}_lex_ph_${pIdx + 1}`,
          t_smp: startSmp + Math.round(pt.u * span),
          regime: pt.regime,
          blend: pt.blend,
          syllable_id: sid,
          ...(pt.larynxHeightCm !== undefined ? { larynx_height_cm: pt.larynxHeightCm } : {}),
          ...(pt.voqs ? { voqs: { ...pt.voqs } } : {}),
          ...(pt.glottis ? { glottis: { ...pt.glottis } } : {}),
        });
      });
      savedEntryAnchors.push({
        id: `${sid}_lex_ph_end`,
        t_smp: endSmp,
        regime: 'modal',
        blend: 1,
        syllable_id: sid,
      });
    }

    voqsSyllableItems.push({
      syllableId: sid,
      startSmp,
      endSmp,
      state: voqsState,
    });

    const predictedGapMs = predictedPauseMsByRow.get(idx) ?? 0;
    const effectiveScaledGapMs =
      row.linkedToNext || supraseg.linkedAfter
        ? 0
        : row.explicitTimedPause
          ? Math.min(EXTIPA_TIMED_PAUSE_MAX_MS, gapMs)
          : Math.min(380, Math.max(gapMs * opts.rateScale, predictedGapMs));
    curSmp = endSmp + msToSamples(effectiveScaledGapMs);
    if (row.phraseEnd) cumulativeStepOffsetSt = 0;
  }

  const voqsAnchors = dedupePhonationResetAnchors([
    ...buildPhonationAnchorsFromVoqsSyllables(voqsSyllableItems),
    ...savedEntryAnchors,
  ]);
  const f0Pins: Array<{ id: string; points: F0PinPoint[] }> = [...savedEntryF0Pins];
  let appliedMixedProsodyRuns = 0;
  let neuralPitchCoveredRows = 0;
  mixedProsodyByRun.forEach(({ run, prediction }, runIdx) => {
    const startOrderIdx = rowFirstSyllableIndex.get(run.startIndex) ?? run.startIndex;
    const endOrderIdx =
      run.endIndex < speechRows.length
        ? (rowFirstSyllableIndex.get(run.endIndex) ?? syllableOrder.length)
        : syllableOrder.length;
    const targetSyls = syllableOrder
      .slice(startOrderIdx, endOrderIdx)
      .map((id) => syllables[id])
      .filter((s): s is Syllable => Boolean(s));
    const runRows = speechRows.slice(run.startIndex, run.endIndex).map((s) => s.row);
    const points = mapProsodyRunPitchToTimeline(prediction, targetSyls, runRows);
    if (points.length >= 2) {
      f0Pins.push({ id: `prosody-${opts.clipId}-run-${runIdx + 1}`, points });
      appliedMixedProsodyRuns++;
      neuralPitchCoveredRows += run.endIndex - run.startIndex;
    }
  });

  const uniqueSpeechLangs = new Set(speechRows.map((s) => speechLangOf(s.row.language)).filter(Boolean));
  const fullNeuralBadge =
    appliedMixedProsodyRuns > 0 && voqsAnchors.length === 0 && neuralPitchCoveredRows >= speechRows.length
      ? uniqueSpeechLangs.size > 1
        ? `Text2Prosody-Lite 多语韵律 · ${syllableOrder.length} 个音节`
        : `Text2Prosody-Lite · ${syllableOrder.length} 个音节`
      : '';

  return {
    syllableOrder,
    syllables,
    totalSmp: curSmp,
    f0Pins,
    voqsAnchors,
    badge: fullNeuralBadge,
    appliedMixedProsodyRuns,
    skippedVoqsSymbols: voqsParsed.skippedSymbols,
    missingLexiconItems,
  };
}

// ===== Corpus Multi-Level Tree & Drag-to-Timeline Loading (T-01, T-02, T-03) =====
const corpusSearch = ref('');
const expandedFolders = ref<Set<string>>(new Set());
const selectedCorpusId = ref('');
const savedCorpusDirectory = shallowRef<CorpusDirectoryHandle>();
const corpusDirectoryNeedsPermission = ref(false);
const corpusDirectoryLoading = ref(false);
let corpusDirectoryTask: AbortController | undefined;

interface CorpusTreeRow {
  key: string;
  kind: 'folder' | 'file';
  name: string;
  path: string;
  depth: number;
  expanded?: boolean;
  childCount?: number;
  item?: LocalWorkspaceFile;
}

function toggleCorpusFolder(folderPath: string): void {
  const next = new Set(expandedFolders.value);
  if (next.has(folderPath)) next.delete(folderPath);
  else next.add(folderPath);
  expandedFolders.value = next;
}

const visibleCorpusRows = computed<CorpusTreeRow[]>(() => {
  const q = corpusSearch.value.trim().toLowerCase();
  const matchedFiles = q
    ? localFiles.value.filter(
        (f) => f.relativePath.toLowerCase().includes(q) || f.name.toLowerCase().includes(q),
      )
    : localFiles.value;

  interface FolderNode {
    name: string;
    path: string;
    folders: Map<string, FolderNode>;
    files: LocalWorkspaceFile[];
    totalFiles: number;
  }
  const root: FolderNode = { name: '', path: '', folders: new Map(), files: [], totalFiles: 0 };

  for (const item of matchedFiles) {
    if (item.file) corpusDragFileRegistry.set(item.id, item.file);
    const parts = item.relativePath.split('/').filter(Boolean);
    let cur = root;
    cur.totalFiles++;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      const subPath = parts.slice(0, i + 1).join('/');
      let child = cur.folders.get(seg);
      if (!child) {
        child = { name: seg, path: subPath, folders: new Map(), files: [], totalFiles: 0 };
        cur.folders.set(seg, child);
      }
      child.totalFiles++;
      cur = child;
    }
    cur.files.push(item);
  }

  const rows: CorpusTreeRow[] = [];
  function flatten(node: FolderNode, depth: number): void {
    const sortedFolders = [...node.folders.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    for (const folder of sortedFolders) {
      const isExpanded = Boolean(q) || expandedFolders.value.has(folder.path);
      rows.push({
        key: `dir:${folder.path}`,
        kind: 'folder',
        name: folder.name,
        path: folder.path,
        depth,
        expanded: isExpanded,
        childCount: folder.totalFiles,
      });
      if (isExpanded) flatten(folder, depth + 1);
    }
    const sortedFiles = [...node.files].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    for (const f of sortedFiles) {
      rows.push({
        key: `file:${f.id}`,
        kind: 'file',
        name: f.name,
        path: f.relativePath,
        depth,
        item: f,
      });
    }
  }
  flatten(root, 0);
  return rows;
});

function clearCorpusList(): void {
  corpusDirectoryTask?.abort();
  corpusDirectoryTask = undefined;
  corpusDirectoryLoading.value = false;
  savedCorpusDirectory.value = undefined;
  corpusDirectoryNeedsPermission.value = false;
  if (supportsCorpusDirectoryPicker()) {
    void saveCorpusDirectory().catch(() => store.pushToast('无法清除上次目录的记录', 'warning'));
  }
  localFiles.value = [];
  corpusDragFileRegistry.clear();
  expandedFolders.value = new Set();
  selectedCorpusId.value = '';
}

const SUPPORTED_CORPUS_RE = /\.(wav|mp3|ogg|flac|m4a|aac|webm|textgrid|vcproj|json)$/i;

function ingestCorpusFiles(files: CorpusFile[], notify = true): void {
  const byPath = new Map(localFiles.value.map((item) => [item.relativePath, item]));
  const newlyExpanded = new Set(expandedFolders.value);
  let addedCount = 0;

  for (const { file, relativePath } of files) {
    const lower = file.name.toLowerCase();
    if (!SUPPORTED_CORPUS_RE.test(lower) && !file.type.startsWith('audio/')) continue;
    const ext = file.name.includes('.') ? (file.name.split('.').pop() ?? '').toLowerCase() : '';
    const topFolder = relativePath.includes('/') ? relativePath.split('/')[0] : '';
    if (topFolder) newlyExpanded.add(topFolder);

    const existing = byPath.get(relativePath);
    const id = existing?.id ?? `f_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const entry: LocalWorkspaceFile = {
      id,
      name: file.name,
      relativePath,
      ext,
      sizeKb: Math.max(1, Math.round(file.size / 1024)),
      file,
    };
    corpusDragFileRegistry.set(id, file);
    byPath.set(relativePath, entry);
    addedCount++;
  }

  expandedFolders.value = newlyExpanded;
  localFiles.value = [...byPath.values()];
  if (notify && addedCount > 0) {
    store.pushToast(
      `已收入 ${addedCount} 个语料文件，将其拖入右侧时间轴即可解码上轨`,
      'info',
      3000,
    );
  }
}

async function ingestFiles(
  fileList: FileList | File[],
  opts?: { fromDropOnCorpus?: boolean; autoLoadDirect?: boolean },
): Promise<void> {
  const rawList = Array.from(fileList);
  const files = rawList.map((file) => ({
    file,
    relativePath: (file.webkitRelativePath || file.name).replace(/\\/g, '/').replace(/^\/+/, ''),
  }));
  ingestCorpusFiles(files, !opts?.autoLoadDirect);

  if (opts?.autoLoadDirect) {
    await loadFilesOntoTimeline(rawList);
    return;
  }

  const allVcproj = rawList.length > 0 && rawList.every((f) => f.name.toLowerCase().endsWith('.vcproj'));
  if (!opts?.fromDropOnCorpus && !allVcproj) return;
  for (const { file } of files) {
    if (!file.name.toLowerCase().endsWith('.vcproj')) continue;
    await loadFilesOntoTimeline([file]);
  }
}

async function loadCorpusDirectory(action: 'restore' | 'pick' | 'authorize'): Promise<void> {
  if (!supportsCorpusDirectoryPicker()) {
    if (action === 'pick') dirInputRef.value?.click();
    return;
  }
  if (corpusDirectoryLoading.value) return;
  const task = new AbortController();
  corpusDirectoryTask = task;
  corpusDirectoryLoading.value = true;
  try {
    const directory = action === 'pick' ? await pickCorpusDirectory(savedCorpusDirectory.value)
      : action === 'restore' ? await getSavedCorpusDirectory() : savedCorpusDirectory.value;
    if (!directory || task.signal.aborted) return;
    const permission = action === 'authorize' ? await directory.requestPermission({ mode: 'read' })
      : action === 'restore' ? await directory.queryPermission({ mode: 'read' }) : 'granted';
    if (task.signal.aborted) return;
    if (permission !== 'granted') {
      savedCorpusDirectory.value = directory;
      corpusDirectoryNeedsPermission.value = true;
      if (action === 'authorize') store.pushToast('语料目录访问未获允许，可点击「目录」重新选择', 'warning');
      return;
    }

    const files = await readCorpusDirectory(directory, task.signal);
    task.signal.throwIfAborted();
    ingestCorpusFiles(files, action === 'pick');
    savedCorpusDirectory.value = directory;
    corpusDirectoryNeedsPermission.value = false;
    if (action === 'pick') {
      try { await saveCorpusDirectory(directory); }
      catch { if (!task.signal.aborted) store.pushToast('已加载目录，下次打开需重新选择', 'warning'); }
    }
  } catch (error) {
    if (task.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return;
    store.pushToast(action === 'pick' ? '无法加载语料目录' : '无法恢复上次的语料目录，请重新选择', 'warning');
  } finally {
    if (corpusDirectoryTask === task) {
      corpusDirectoryTask = undefined;
      corpusDirectoryLoading.value = false;
    }
  }
}

let builtinCorpusPromise: Promise<File[]> | undefined;
async function loadBuiltinCorpusSamples(): Promise<File[]> {
  builtinCorpusPromise ??= Promise.all(
    BUILTIN_CORPUS_SAMPLES.map((slot) => fetchOnboardingProjectFile(slot.relativeUrl, slot.filename)),
  ).then((items) => items.filter((f): f is File => f !== null));
  const files = await builtinCorpusPromise;
  if (!files.length) {
    builtinCorpusPromise = undefined;
    return [];
  }
  const missing = files.filter((file) => !localFiles.value.some((entry) => entry.relativePath === file.name));
  if (missing.length) {
    ingestCorpusFiles(
      missing.map((file) => ({ file, relativePath: file.name })),
      false,
    );
  }
  return files;
}

function onCorpusDragOver(e: DragEvent): void {
  const transfer = e.dataTransfer;
  if (!transfer?.types.includes('Files')) return;
  e.preventDefault();
  transfer.dropEffect = 'copy';
  dropActive.value = true;
}

function onCorpusDragLeave(e: DragEvent): void {
  const panel = e.currentTarget as HTMLElement;
  if (e.relatedTarget instanceof Node && panel.contains(e.relatedTarget)) return;
  dropActive.value = false;
}

function onFileDrop(e: DragEvent): void {
  dropActive.value = false;
  if (e.dataTransfer?.files?.length) {
    void ingestFiles(e.dataTransfer.files, { fromDropOnCorpus: true });
  }
}

function onCorpusItemDragStart(item: LocalWorkspaceFile, e: DragEvent): void {
  selectedCorpusId.value = item.id;
  if (item.file) corpusDragFileRegistry.set(item.id, item.file);
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData(CORPUS_DRAG_MIME, item.id);
    e.dataTransfer.setData('text/plain', item.name);
  }
}

function findSiblingTextGridInCorpus(audioItem?: LocalWorkspaceFile, rawFile?: File): File | undefined {
  const rel = audioItem?.relativePath ?? rawFile?.name ?? '';
  if (!rel) return undefined;
  const stem = rel.replace(/\.[^./]+$/, '').toLowerCase();
  const match = localFiles.value.find(
    (item) =>
      item.file &&
      item.ext.toLowerCase() === 'textgrid' &&
      item.relativePath.replace(/\.[^./]+$/, '').toLowerCase() === stem,
  );
  return match?.file;
}

async function applyTextGridFileToTimeline(
  gridFile: File,
  knownAudioDurationSec?: number,
): Promise<TextGridDocument | null> {
  try {
    const grid = await readTextGridFile(gridFile);
    const durSec = knownAudioDurationSec ?? loadedAnnotationRecording.value?.rawAudio.duration ?? grid.xmax;
    const durationSmp = Math.max(msToSamples(60), Math.round(durSec * SAMPLE_RATE_HZ));
    const imported = clipFromTextGrid(grid, durationSmp, store.activeClipId.value, store.activeVoiceId.value);
    if (!imported) {
      store.pushToast(`TextGrid ${gridFile.name} 中未解析出有效标注区间`, 'warning');
      return null;
    }
    const clip = withImportedTractFrames(imported, store.annotationTractFrames.value);
    store.executeCommand({
      type: 'clip.edit',
      label: `导入 TextGrid (${gridFile.name})`,
      payload: { clip, resetAnnotation: !loadedAnnotationRecording.value },
    });
    store.selectedSyllableId.value = clip.syllable_order[0] ?? '';
    const firstPhone = clip.syllables[store.selectedSyllableId.value]?.segments[0];
    store.selectedPhonemeIds.value = firstPhone ? [firstPhone.id] : [];
    store.playheadSmp.value = 0;
    if (loadedAnnotationRecording.value) {
      loadedAnnotationRecording.value = {
        ...loadedAnnotationRecording.value,
        uploadedTextGrid: grid,
        uploadedTextGridName: gridFile.name,
      };
    }
    return grid;
  } catch (error) {
    store.pushToast(error instanceof Error ? error.message : '无法读取 TextGrid', 'warning');
    return null;
  }
}

let timelineLoadSeq = 0;

async function isVcProjectFile(file: File): Promise<{ isProject: boolean; text?: string }> {
  if (/\.vcproj$/i.test(file.name)) {
    return { isProject: true, text: await file.text() };
  }
  if (/\.json$/i.test(file.name)) {
    const text = await file.text();
    try {
      const parsed = JSON.parse(text) as { schema?: unknown };
      if (parsed && parsed.schema === 'vocalcut/project') {
        return { isProject: true, text };
      }
    } catch {
      return { isProject: false };
    }
  }
  return { isProject: false };
}

async function loadFilesOntoTimeline(files: File[], corpusIds: string[] = []): Promise<void> {
  if (!files.length) return;
  const loadSeq = ++timelineLoadSeq;

  const projectCandidate = files.find((f) => /\.(vcproj|json)$/i.test(f.name));
  if (projectCandidate) {
    const checked = await isVcProjectFile(projectCandidate);
    if (loadSeq !== timelineLoadSeq) return;
    if (checked.isProject && checked.text !== undefined) {
      const res = store.importProjectJson(checked.text);
      if (!res.ok) return;
      annotationPlaybackIntent++;
      firstUserSynthesisNoticeTracker.clearPending();
      loadedAnnotationRecording.value = null;
      loadedBuiltinCorpusName.value = projectCandidate.name;
      activeDictionaryEntryTarget.value = null;
      saveEntryWordDraft.value = '';
      setAnnotationSource(null);
      followImportedTract.value = false;
      playheadScrubActive.value = false;
      annotationPlaybackSource.value = 'synthesis';
      g2pText.value = store.project.value.clips[store.activeClipId.value]?.source?.lyrics ?? '';
      speechTimingBaseSkeleton = null;
      lastSpeechTimingStamp = '';
      suppressSpeechRateWatch = true;
      speechRate.value = normalizeSpeechRateMultiplier(activeClip.value?.source?.speech_rate);
      void nextTick(() => { suppressSpeechRateWatch = false; });
      corpusDrawerOpen.value = false;
      corpusDragging.value = false;
      return;
    }
  }

  const audioFile = files.find((f) => /\.(wav|mp3|ogg|flac|m4a|aac|webm)$/i.test(f.name) || f.type.startsWith('audio/'));
  let gridFile = files.find((f) => /\.textgrid$/i.test(f.name));

  // Ensure externally dropped files are also registered in the corpus tree
  for (const f of files) {
    const rel = f.name;
    if (!localFiles.value.some((x) => x.relativePath === rel)) {
      const id = `f_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const ext = f.name.includes('.') ? (f.name.split('.').pop() ?? '').toLowerCase() : '';
      corpusDragFileRegistry.set(id, f);
      localFiles.value = [...localFiles.value, { id, name: f.name, relativePath: rel, ext, sizeKb: Math.max(1, Math.round(f.size / 1024)), file: f }];
    }
  }

  if (audioFile) {
    const corpusEntry = corpusIds.length
      ? localFiles.value.find((x) => corpusIds.includes(x.id))
      : localFiles.value.find((x) => x.file === audioFile || x.name === audioFile.name);
    const autoPairedGrid = !gridFile ? findSiblingTextGridInCorpus(corpusEntry, audioFile) : undefined;
    if (autoPairedGrid) gridFile = autoPairedGrid;

    try {
      const decoded = await decodeRecording(audioFile);
      if (loadSeq !== timelineLoadSeq) return;
      store.stopPlayback();
      annotationPlaybackIntent++;
      store.editedAnnotationAudio.value = null;
      store.annotationTractFrames.value = [];
      setAnnotationSource(null);
      followImportedTract.value = false;
      playheadScrubActive.value = false;
      store.playheadSmp.value = 0;
      firstUserSynthesisNoticeTracker.clearPending();
      loadedBuiltinCorpusName.value = null;
      activeDictionaryEntryTarget.value = null;
      saveEntryWordDraft.value = '';
      loadedAnnotationRecording.value = {
        raw: audioFile,
        rawAudio: decoded,
        denoised: false,
        uploadedTextGrid: null,
        uploadedTextGridName: undefined,
      };
      showRecordingVersion(false);
      corpusDrawerOpen.value = false;
      if (gridFile) {
        const parsedGrid = await applyTextGridFileToTimeline(gridFile, decoded.duration);
        if (loadSeq !== timelineLoadSeq) return;
        if (parsedGrid) {
          store.pushToast(
            `已上轨音频 ${audioFile.name} (${decoded.duration.toFixed(2)}s)${autoPairedGrid ? `，已顺带选配同名 ${gridFile.name}` : ` 与 ${gridFile.name}`}`,
            'success',
            3400,
          );
          return;
        }
      }
      store.pushToast(
        `已上轨音频 ${audioFile.name} (${decoded.duration.toFixed(2)}s)，可点击下方「声道重建并对齐」提取轨迹`,
        'success',
        3400,
      );
    } catch {
      if (loadSeq === timelineLoadSeq) {
        store.pushToast(`音频 ${audioFile.name} 解码失败`, 'danger');
      }
    }
    return;
  }

  if (gridFile) {
    const parsedGrid = await applyTextGridFileToTimeline(gridFile);
    if (loadSeq === timelineLoadSeq && parsedGrid) {
      firstUserSynthesisNoticeTracker.clearPending();
      corpusDrawerOpen.value = false;
      store.pushToast(`已加载 TextGrid ${gridFile.name} 至时间轴`, 'success');
    }
  }
}

function onTimelineCorpusDrop(payload: { files: File[]; corpusIds: string[] }): void {
  void loadFilesOntoTimeline(payload.files, payload.corpusIds);
}

function onCorpusRowClick(item: LocalWorkspaceFile): void {
  selectedCorpusId.value = item.id;
}

function onCorpusRowDblClick(item: LocalWorkspaceFile): void {
  selectedCorpusId.value = item.id;
  if (item.file) {
    void loadFilesOntoTimeline([item.file], [item.id]);
  }
}

// ===== T-03: Inline M27 Vocal-Tract Reconstruction & Alignment onto Current Timeline =====
const reconstructModalOpen = ref(false);
const reconstructConfirmOpen = ref(false);
const reconstructDialogRef = ref<HTMLDialogElement | null>(null);
const reconstructTextDraft = ref('');
const reconstructLangDraft = ref<'auto' | 'zh' | 'en'>('auto');
const reconstructingTimeline = ref(false);
let inlineReconstructAbort: AbortController | null = null;

function extractValidM27F0Points(rows: readonly number[][], totalSmp: number): F0PinPoint[] {
  const pts: F0PinPoint[] = [];
  for (let i = 0; i < rows.length; i++) {
    const hz = rows[i]?.[17];
    if (typeof hz !== 'number' || !isValidF0Hz(hz)) continue;
    pts.push({
      t_smp: Math.min(totalSmp, Math.round(((i + 0.5) * SAMPLE_RATE_HZ) / 50)),
      f0_hz: Number(hz.toFixed(1)),
    });
  }
  return pts.length >= 2 && pts[pts.length - 1].t_smp > pts[0].t_smp ? pts : [];
}

function m27RowToTract19(row: readonly number[], lm?: readonly number[]): number[] {
  const params = defaultTractParams();
  const names = ['HX', 'HY', 'JX', 'JA', 'LP', 'LD', 'VS', 'VO', 'TCX', 'TCY', 'TTX', 'TTY', 'TBX', 'TBY', 'TS1', 'TS2', 'TS3'] as const;
  names.forEach((key, idx) => {
    if (!Number.isFinite(row[idx])) return;
    let val = row[idx];
    // Guard legacy silent rest frames that carried negative TS1/TS2 from older alignment caches (T-64)
    if ((key === 'TS1' || key === 'TS2') && val < 0 && (row[18] ?? 0) < 5) {
      val = key === 'TS1' ? 0.15 : 0.05;
    }
    params[key] = val;
  });
  if (lm && lm.length >= 8 && Number.isFinite(lm[6]) && Number.isFinite(lm[7])) {
    params.TRX = Math.max(-4, Math.min(2, lm[6]));
    params.TRY = Math.max(-6, Math.min(0, lm[7]));
  }
  return tractRecordToArray19(params);
}

async function proceedReconstructAndAlign(): Promise<void> {
  const rec = loadedAnnotationRecording.value;
  if (!rec || reconstructingTimeline.value) return;
  if (rec.uploadedTextGrid) {
    await runInlineReconstructAndAlign({ useUploadedGrid: true });
    return;
  }
  reconstructTextDraft.value = g2pText.value.trim();
  reconstructModalOpen.value = true;
  await nextTick();
  if (reconstructDialogRef.value && !reconstructDialogRef.value.open) {
    reconstructDialogRef.value.showModal();
  }
}

async function onClickReconstructAndAlign(): Promise<void> {
  const rec = loadedAnnotationRecording.value;
  if (!rec || reconstructingTimeline.value) return;
  if (hasEditedReconstructedSource.value) {
    reconstructConfirmOpen.value = true;
    return;
  }
  await proceedReconstructAndAlign();
}

async function confirmOverwriteReconstruct(): Promise<void> {
  reconstructConfirmOpen.value = false;
  await proceedReconstructAndAlign();
}

function closeReconstructModal(): void {
  reconstructDialogRef.value?.close();
  reconstructModalOpen.value = false;
}

async function confirmReconstructModal(): Promise<void> {
  const text = reconstructTextDraft.value.trim();
  const lang = reconstructLangDraft.value;
  closeReconstructModal();
  await runInlineReconstructAndAlign({ text, lang, useUploadedGrid: false });
}

async function runInlineReconstructAndAlign(opts: {
  text?: string;
  lang?: 'auto' | 'zh' | 'en';
  useUploadedGrid: boolean;
}): Promise<void> {
  const rec = loadedAnnotationRecording.value;
  if (!rec || reconstructingTimeline.value) return;
  const clipIdAtStart = store.activeClipId.value;
  const projectIdAtStart = store.project.value.id;
  inlineReconstructAbort?.abort();
  const controller = new AbortController();
  inlineReconstructAbort = controller;
  reconstructingTimeline.value = true;
  try {
    const activeAudio = rec.denoised && rec.cleanAudio ? rec.cleanAudio : rec.rawAudio;
    let wavB64: string;
    if (rec.denoised && rec.cleanAudio) {
      const nCh = rec.cleanAudio.numberOfChannels;
      const mono = nCh <= 1
        ? rec.cleanAudio.getChannelData(0)
        : (() => {
            const mixed = new Float32Array(rec.cleanAudio.length);
            for (let c = 0; c < nCh; c++) {
              const ch = rec.cleanAudio.getChannelData(c);
              for (let i = 0; i < mixed.length; i++) mixed[i] += ch[i] / nCh;
            }
            return mixed;
          })();
      wavB64 = encodeMonoWavBase64(mono, rec.cleanAudio.sampleRate);
    } else {
      wavB64 = await blobToBase64(rec.raw);
    }
    if (controller.signal.aborted) return;
    const guideText = !opts.useUploadedGrid && opts.text ? opts.text : undefined;

    let rows: number[][];
    let animForLandmarks: Parameters<typeof interpM27AnimState>[0] | undefined;
    let alignmentTextGrid: string | undefined;
    let alignmentErrHint: string | undefined;
    let m33Rows: number[][] | undefined;
    let m33F0: number[] | undefined;
    let m33Voiced: number[] | undefined;

    if (__APP_STATIC_WEB__) {
      const { analyzeBrowserTract50Hz, decodeBrowserAnalysisAudio } = await import('@/data/browser-audio-analysis');
      const sourceBlob =
        rec.denoised && rec.cleanAudio
          ? new Blob([Uint8Array.from(atob(wavB64), (c) => c.charCodeAt(0))], { type: 'audio/wav' })
          : rec.raw;
      const samples16k = await decodeBrowserAnalysisAudio(sourceBlob);
      if (controller.signal.aborted) return;
      const analysis = await analyzeBrowserTract50Hz(
        samples16k,
        true,
        controller.signal,
        guideText ? { text: guideText, lang: opts.lang ?? 'auto' } : undefined,
      );
      if (controller.signal.aborted) return;
      rows = Array.from({ length: analysis.frames }, (_, fIdx) =>
        Array.from(analysis.values.subarray(fIdx * 27, (fIdx + 1) * 27)),
      );
      alignmentTextGrid = analysis.alignment?.textgrid;
      alignmentErrHint = analysis.alignmentError?.hint;
    } else {
      const adapter = new M27Adapter();
      const res = await adapter.reconstruct({
        wav_base64: wavB64,
        filename: rec.denoised && rec.cleanAudio ? `${rec.raw.name.replace(/\.[^.]+$/, '')}-denoised.wav` : rec.raw.name,
        text: guideText,
        lang: opts.lang ?? 'auto',
        alignment_mode: guideText ? 'guided' : 'none',
        synth_mode: annotationRenderMode.value === 'neural' ? 'neural' : 'vtl',
        audio_gain: synthesisGainMode.value,
        compute_device: store.computeDevice.value,
        fps: 25,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (
        loadedAnnotationRecording.value?.raw !== rec.raw ||
        store.activeClipId.value !== clipIdAtStart ||
        store.project.value.id !== projectIdAtStart
      ) {
        return;
      }
      if (!res.ok) {
        store.pushToast(res.error.hint, 'danger', 4200);
        return;
      }
      const data = res.value;
      rows = data.m27_50hz_pa;
      animForLandmarks = data.tract_glottis_anim;
      alignmentTextGrid = data.alignment?.textgrid;
      alignmentErrHint = data.alignment_error?.hint;
      const hasValidM33 =
        Array.isArray(data.m33_50hz_phys) &&
        data.m33_50hz_phys.length === rows.length &&
        data.m33_50hz_phys.every((r) => Array.isArray(r) && r.length === 33 && r.every(Number.isFinite));
      if (hasValidM33) {
        m33Rows = data.m33_50hz_phys;
        if (Array.isArray(data.m33_f0_hz) && data.m33_f0_hz.length === rows.length) m33F0 = data.m33_f0_hz;
        if (Array.isArray(data.m33_voiced) && data.m33_voiced.length === rows.length) m33Voiced = data.m33_voiced;
      }
    }

    if (
      controller.signal.aborted ||
      loadedAnnotationRecording.value?.raw !== rec.raw ||
      store.activeClipId.value !== clipIdAtStart ||
      store.project.value.id !== projectIdAtStart
    ) {
      return;
    }
    if (!Array.isArray(rows) || !rows.length) {
      store.pushToast('声道重建服务未返回有效的 50 Hz 轨迹', 'warning');
      return;
    }

    const frames: AnnotationTractFrame[] = rows.map((row, i) => ({
      u: i / Math.max(1, rows.length - 1),
      params: m27RowToTract19(row, animForLandmarks ? interpM27AnimState(animForLandmarks, i / 50)?.lm : undefined),
    }));
    const totalSmp = Math.max(msToSamples(60), Math.round(activeAudio.duration * SAMPLE_RATE_HZ));
    let resolvedGrid: TextGridDocument | null = opts.useUploadedGrid ? (rec.uploadedTextGrid ?? null) : null;

    if (!resolvedGrid && alignmentTextGrid) {
      const parsed = parseTextGrid(alignmentTextGrid);
      if (parsed.ok) resolvedGrid = parsed.value;
    } else if (!opts.useUploadedGrid && guideText && alignmentErrHint) {
      store.pushToast(`对齐提示：${alignmentErrHint}`, 'warning', 3800);
    }

    let baseClip = resolvedGrid
      ? clipFromTextGrid(resolvedGrid, totalSmp, store.activeClipId.value, store.activeVoiceId.value)
      : undefined;

    if (!baseClip) {
      // Fallback single-span clip when user leaves reference text blank
      const midPose = frames[Math.floor(frames.length / 2)]?.params ?? tractRecordToArray19(defaultTractParams());
      baseClip = {
        id: store.activeClipId.value,
        kind: 'phrase',
        voice_id: store.activeVoiceId.value,
        start_smp: 0,
        end_smp: totalSmp,
        variants: ['original', 'synth'],
        active_variant: 'original',
        source: { lyrics: guideText || rec.raw.name.replace(/\.[^.]+$/, ''), lang: 'mixed' },
        syllable_order: ['m27_span_1'],
        syllables: {
          m27_span_1: {
            id: 'm27_span_1',
            text: guideText || rec.raw.name.replace(/\.[^.]+$/, ''),
            ipa: ['ə'],
            nucleus_index: 0,
            start_smp: 0,
            end_smp: totalSmp,
            anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
            segments: [
              {
                id: 'm27_seg_0',
                ipa: 'ə',
                start_smp: 0,
                end_smp: totalSmp,
                role: 'nucleus',
                elastic: true,
                voiced: true,
                params: [...midPose],
              },
            ],
            targets: [],
            overrides: { poses: [], pressure: [], f0_resid: [], glottis: [] },
          },
        },
      };
    }

    const enrichedClip = withImportedTractFrames(baseClip, frames);
    const cmds: WorkbenchCommand[] = [
      { type: 'clip.edit', payload: { clip: enrichedClip, resetAnnotation: false } },
    ];
    const validF0Pts = extractValidM27F0Points(rows, totalSmp);
    if (validF0Pts.length >= 2) {
      cmds.push({
        type: 'f0.draw',
        payload: {
          id: `m27-${enrichedClip.id}`,
          points: validF0Pts,
        },
      });
    }

    const applied = store.applyProposal(cmds, `声道重建并对齐 (${rec.raw.name})`);
    if (applied.ok) {
      store.annotationTractFrames.value = frames;
      followImportedTract.value = true;
      setAnnotationSource({
        projectId: store.project.value.id,
        baseline: JSON.parse(JSON.stringify(enrichedClip)),
        controls: JSON.stringify(currentAnnotationControls(store.project.value)),
        rows,
        m33Rows,
        m33F0,
        m33Voiced,
        speakerWavBase64: wavB64,
      });
      showRecordingVersion(rec.denoised);
      store.selectedSyllableId.value = enrichedClip.syllable_order[0] ?? '';
      const firstSeg = enrichedClip.syllables[store.selectedSyllableId.value]?.segments[0];
      store.selectedPhonemeIds.value = firstSeg ? [firstSeg.id] : [];
      if (guideText) g2pText.value = guideText;
      store.pushToast(
        resolvedGrid
          ? `声道重建完成 · 已写入 ${enrichedClip.syllable_order.length} 个对齐音节与 ${rows.length} 帧轨迹`
          : `声道重建完成 · 已写入 ${rows.length} 帧 50 Hz 声道轨迹`,
        'success',
        3600,
      );
    }
  } catch (err) {
    if (!controller.signal.aborted) {
      store.pushToast(err instanceof Error ? err.message : '声道重建请求失败', 'danger');
    }
  } finally {
    if (inlineReconstructAbort === controller) inlineReconstructAbort = null;
    reconstructingTimeline.value = false;
  }
}

// ===== Compact Permanent IPA Quick-Replace Grid + Clipboard Copy (T-08) =====
function quickIpaTitle(item: QuickIpaItem): string {
  const segment = primarySelectedEntry.value?.seg;
  if (segment) {
    const action = item.category === 'diacritic' ? `叠加到 [${segment.ipa}]` : `替换选中 [${segment.ipa}]`;
    return `${item.display ?? item.symbol} · ${item.nameZh}（点击${action}并复制；Ctrl+点击仅复制）`;
  }
  return `${item.display ?? item.symbol} · ${item.nameZh}（点击复制符号）`;
}

function replaceSelectedWithIpa(item: QuickIpaItem, e?: MouseEvent): void {
  const isMark = item.category === 'diacritic';
  if (isMark) focusedQuickDiacritic.value = item;
  else focusedQuickIpa.value = item;

  const clip = activeClip.value;
  const selected = new Set(store.selectedPhonemeIds.value);
  const copyOnly = Boolean(e && (e.ctrlKey || e.metaKey)) || !clip || !selected.size;

  if (copyOnly) {
    void copyTextToClipboard(item.symbol).then((copied) => {
      store.pushToast(
        copied ? `已复制 [${item.display ?? item.symbol}]` : '无法写入剪贴板',
        copied ? 'info' : 'warning',
        2000,
      );
    });
    return;
  }

  const targets = new Map<string, string>();
  for (const { seg } of allSegmentsFlat.value) {
    if (!selected.has(seg.id) || (isMark && (seg.role === 'rest' || seg.ipa === 'sil' || !seg.ipa.trim()))) continue;
    const symbol = isMark ? combineIpaDiacritic(seg.ipa, item.symbol) : item.symbol;
    if (isMark && symbol === seg.ipa.normalize('NFC')) continue;
    if (phoneTraits(symbol).stop && seg.end_smp - seg.start_smp < msToSamples(11)) {
      store.pushToast(`当前选中段不足 11 ms 塞音下限，未${isMark ? '叠加' : '替换'}`, 'warning', 2400);
      return;
    }
    targets.set(seg.id, symbol);
  }
  if (!targets.size) {
    void copyTextToClipboard(item.symbol).then((copied) => {
      store.pushToast(
        copied ? `已复制 [${item.display ?? item.symbol}]` : '无法写入剪贴板',
        copied ? 'info' : 'warning',
        2000,
      );
    });
    return;
  }

  const cloned = JSON.parse(JSON.stringify(clip)) as Clip;
  for (const sid of cloned.syllable_order) {
    const syl = cloned.syllables[sid];
    if (!syl) continue;
    let sylTouched = false;
    const replacedIdx = new Set<number>();
    const replacedIds = new Set<string>();
    const prevIpa = syl.segments.map((s) => s.ipa);
    syl.segments.forEach((seg, idx) => {
      const symbol = targets.get(seg.id);
      if (symbol === undefined) return;
      const updated = replaceSegmentIpa(seg, symbol, speakerModel.value, isMark ? undefined : item.entryId);
      syl.segments[idx] = updated;
      syl.ipa[idx] = updated.ipa;
      replacedIdx.add(idx);
      replacedIds.add(seg.id);
      sylTouched = true;
    });
    if (sylTouched) {
      if (syl.overrides?.poses?.length) {
        syl.overrides.poses = syl.overrides.poses.filter(
          (pose) => !replacedIdx.has(pose.seg_index) && (!pose.seg_id || !replacedIds.has(pose.seg_id)),
        );
      }
      const nucIdx = syl.segments.findIndex((s) => s.role === 'nucleus');
      if (nucIdx >= 0) syl.nucleus_index = nucIdx;
      syncSyllableTextFromSegments(syl, prevIpa);
    }
  }

  const res = store.executeCommand({
    type: 'clip.edit',
    label: isMark
      ? `为 ${targets.size} 个音素叠加 [${item.display ?? item.symbol}]`
      : `替换 ${targets.size} 个音素为 [${item.symbol}]`,
    payload: { clip: cloned },
  });
  if (res.ok) {
    void copyTextToClipboard(item.symbol);
    store.pushToast(
      isMark
        ? `已为 ${targets.size} 个选中音素叠加 [${item.display ?? item.symbol}] 并复制`
        : `已将 ${targets.size} 个选中音素替换为 [${item.display ?? item.symbol}] 并复制`,
      'success',
      2000,
    );
  }
}

async function auditionQuickIpa(item: QuickIpaItem): Promise<void> {
  focusedQuickIpa.value = item;
  quickAuditionRequest?.abort();
  const request = new AbortController();
  quickAuditionRequest = request;
  quickAuditionBusy.value = true;
  quickAudition.value = null;
  annotationPlaybackIntent++;
  store.stopPlayback();
  const label = item.category === 'vowel' ? item.symbol : `a${item.symbol}a`;
  try {
    quickReferenceList ??= fetchIpaReferences().then(references => {
      if (!references.length) quickReferenceList = undefined;
      return references;
    }).catch(() => {
      quickReferenceList = undefined;
      return [];
    });
    const take = findQuickIpaTake(await quickReferenceList, item);
    if (request.signal.aborted) return;
    if (take) {
      try {
        const response = await fetch(ipaReferenceUrl(take.reference.id, 'audio', synthesisGainMode.value), {
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(5000)]),
        });
        if (response.ok) {
          const buffer = await decodeRecording(new File([await response.blob()], 'ipa.wav'));
          if (request.signal.aborted) return;
          if (take.end <= buffer.duration + 1 / buffer.sampleRate) {
            await store.playAudioBuffer(buffer, {
              offsetSeconds: take.start,
              durationSeconds: take.end - take.start,
              voiceAutoGain: synthesisGainMode.value === 'peak',
            });
            quickAudition.value = { key: quickIpaKey(item.symbol), source: '实录' };
            return;
          }
        }
      } catch {
        if (request.signal.aborted) return;
      }
    }
    if (!canSynthesizeQuickIpa(item.symbol)) {
      store.pushToast(`暂无 [${label}] 的实录可供试听`, 'warning');
      return;
    }
    const speaker = speakerModel.value;
    await Promise.all([preloadPtbIpaPresets(speaker), loadDefaultIpaPoses()]);
    if (request.signal.aborted) return;
    const buffer = await store.synthesizeRange({
      annotation: true,
      phrase: buildQuickIpaClip(item, speaker, store.activeVoiceId.value),
      f0Hz: store.currentGlottisParams.value.f0_hz,
      mode: 'physical',
      cacheWaveform: false,
      signal: request.signal,
    });
    if (!buffer || request.signal.aborted) return;
    await store.playAudioBuffer(buffer, { voiceAutoGain: synthesisGainMode.value === 'peak' });
    quickAudition.value = { key: quickIpaKey(item.symbol), source: 'VTL 合成' };
  } finally {
    if (quickAuditionRequest === request) quickAuditionBusy.value = false;
  }
}

// ===== Vocal Tract Live Audition (Sustained) & Assign to IPA Pose Set =====
const tractAuditionVoiced = ref(true);
const liveTractActive = ref(false);
const assignPoseModalOpen = ref(false);

const currentDisplayedTractParams = computed<Record<TractParamName, number>>(
  () => activeScrubTractParams.value ?? inspectorParams.value,
);

const currentDisplayedTractExtras = computed<TractPoseExtras>(() =>
  activeScrubTractParams.value
    ? cloneTractExtras(DEFAULT_TRACT_EXTRAS)
    : cloneTractExtras(pendingExtras.value ?? store.currentTractExtras.value),
);

const assignPoseInitialSymbol = computed(() =>
  primarySelectedEntry.value?.seg.ipa ?? displayQuickIpa.value.symbol ?? '',
);

const assignPoseSourceLabel = computed(() =>
  activeScrubTractParams.value
    ? (followingSynthesis.value ? '当前合成轨迹帧' : '当前录音轨迹帧')
    : (primarySelectedEntry.value ? `当前构型 · [${primarySelectedEntry.value.seg.ipa}]` : '当前实时声道构型'),
);

watch(
  () => primarySelectedEntry.value?.seg.ipa,
  (ipa) => {
    if (!ipa) return;
    tractAuditionVoiced.value = phoneTraits(ipa).voiced;
  },
  { immediate: true },
);

const liveTractPlayer = createLiveTractPlayer({
  getSnapshot: () => ({
    speaker: speakerModel.value,
    params19: tractRecordToArray19(currentDisplayedTractParams.value),
    extras: currentDisplayedTractExtras.value,
    glottis: store.currentGlottisParams.value,
    voiced: tractAuditionVoiced.value,
    audioGain: synthesisGainMode.value,
  }),
  onStateChange: (active) => {
    liveTractActive.value = active;
  },
  onError: (msg) => {
    store.pushToast(msg, 'warning', 3200);
  },
});

watch(
  () => store.isPlaying.value,
  (playing) => {
    if (playing && liveTractPlayer.isActive()) {
      liveTractPlayer.stop();
    }
  },
);

async function toggleLiveTractSound(): Promise<void> {
  if (liveTractPlayer.isActive()) {
    liveTractPlayer.stop();
    return;
  }
  quickAuditionRequest?.abort();
  annotationPlaybackIntent++;
  store.stopPlayback();
  if (!__APP_STATIC_WEB__ && store.engineStatus.value !== 'python-vtl') {
    const status = await store.probeEngine();
    if (status !== 'python-vtl') {
      store.pushToast('本地 VTL 2.4 引擎未连接，无法开启实时持续发声', 'warning', 3200);
      return;
    }
  }
  if (annotationRenderMode.value === 'neural') {
    store.pushToast(
      '持续发声已启用 VTL 2.4 实时物理管腔（演示真实构音动作的声学效果建议用 VTL 2.4，存入国际音标表用于后续调音建议用 Tract2Vox-Lite 试听）',
      'info',
      4600,
    );
  }
  await liveTractPlayer.start();
}

function openAssignPoseModal(): void {
  liveTractPlayer.stop();
  assignPoseModalOpen.value = true;
}

function onAssignPoseSaved(info: {
  setId: string;
  setName: string;
  symbol: string;
  createdNewSet: boolean;
  switchedSet: boolean;
}): void {
  const modeHint = textPoseSource.value === 'model'
    ? '（文本合成切为「当前 IPA 构型」或「自动切换」时生效）'
    : '';
  const prefix = info.createdNewSet ? `已新建方案「${info.setName}」并` : `已写入方案「${info.setName}」的`;
  store.pushToast(`${prefix} [${info.symbol}] 构型${modeHint}`, 'success', 3800);
}

// ===== Vocal Tract Direct Drag & On-Demand 19-D Parameter Drawer (Plan A) =====
const core6Meta = VTL_PARAM_META.filter((m) => m.core6);
const extra13Meta = VTL_PARAM_META.filter((m) => !m.core6);

const pendingPose = shallowRef<TractDelta>({});
const pendingExtras = shallowRef<TractPoseExtras | null>(null);
const inspectorParams = computed(() => ({ ...store.currentTractParams.value, ...pendingPose.value }));
let sliderPoseFrameId = 0;

function onViewportTractUpdate(delta: TractDelta): void {
  if (playheadScrubActive.value) {
    const cur = playheadSegmentEntry.value;
    if (cur) {
      store.selectedSyllableId.value = cur.syl.id;
      store.selectedPhonemeIds.value = [cur.seg.id];
    }
    playheadScrubActive.value = false;
  }
  if (!primarySelectedEntry.value) idlePoseTouched.value = true;
  pendingPose.value = delta;
}

function onViewportExtrasUpdate(ex: TractPoseExtras): void {
  if (!primarySelectedEntry.value) idlePoseTouched.value = true;
  pendingExtras.value = cloneTractExtras(ex);
}

function commitPose(delta: TractDelta, label: string) {
  const entry = primarySelectedEntry.value;
  const clip = activeClip.value;
  if (!entry || !clip) {
    idlePoseTouched.value = true;
    const merged = { ...store.currentTractParams.value, ...delta };
    const ex = pendingExtras.value;
    const result = store.executeCommand({
      type: 'artic.set_pose',
      label,
      payload: { params: merged },
    });
    if (result.ok && ex) store.currentTractExtras.value = ex;
    pendingPose.value = {};
    pendingExtras.value = null;
    return store.requestVtlPose(merged, speakerModel.value, ex ?? store.currentTractExtras.value);
  }
  const index = entry.syl.segments.findIndex(s => s.id === entry.seg.id);
  const articulation = { type: 'artic.set_pose' as const, payload: {
    clip_id: clip.id, syllable_id: entry.syl.id, seg_index: index, params: delta,
  } };
  const ex = pendingExtras.value;
  const edited = JSON.parse(JSON.stringify(clip)) as typeof clip;
  const targetSyl = edited.syllables[entry.syl.id];
  if (targetSyl && index >= 0) {
    // Record pose override so annotation-audio.ts applies smooth raised-cosine coarticulatory blend (T-21)
    const priorPoses = (targetSyl.overrides.poses ?? []).filter(p => p.seg_id !== entry.seg.id && p.seg_index !== index);
    targetSyl.overrides.poses = [...priorPoses, { seg_index: index, seg_id: entry.seg.id, delta }];
    if (ex) {
      Object.assign(targetSyl.segments[index], {
        lip_width: ex.lip_width, larynx_height_cm: ex.larynx_height,
        manual_root: ex.manual_root,
        tongue_shape: [...ex.tongue_shape], lip_shape: [...ex.lip_shape],
      });
    }
  }
  const result = store.executeCommand({ type: 'batch', label, payload: {
    commands: [{ type: 'clip.edit', payload: { clip: edited } }, articulation],
  } });
  if (result.ok && ex) store.currentTractExtras.value = ex;
  pendingPose.value = {};
  pendingExtras.value = null;
  return store.requestVtlPose();
}

function onViewportDragEnd(delta: TractDelta): void {
  commitPose(delta, '拖动声道控制点');
}

function onSliderTractInput(key: TractParamName, value: number): void {
  if (followImportedTract.value || store.isPlaying.value) return;
  if (playheadScrubActive.value) {
    const cur = playheadSegmentEntry.value;
    if (cur) {
      store.selectedSyllableId.value = cur.syl.id;
      store.selectedPhonemeIds.value = [cur.seg.id];
    }
    playheadScrubActive.value = false;
  }
  if (!primarySelectedEntry.value) idlePoseTouched.value = true;
  pendingPose.value = { ...pendingPose.value, [key]: value };
  if (!sliderPoseFrameId) {
    sliderPoseFrameId = window.requestAnimationFrame(() => {
      sliderPoseFrameId = 0;
      if (!followImportedTract.value && !playheadScrubActive.value && !store.isPlaying.value) {
        void store.requestVtlPose(
          inspectorParams.value,
          speakerModel.value,
          pendingExtras.value ?? store.currentTractExtras.value,
          true,
        );
      }
    });
  }
}

function onSliderTractCommit(key: TractParamName, value: number): void {
  if (followImportedTract.value || store.isPlaying.value) return;
  if (playheadScrubActive.value) {
    const cur = playheadSegmentEntry.value;
    if (cur) {
      store.selectedSyllableId.value = cur.syl.id;
      store.selectedPhonemeIds.value = [cur.seg.id];
    }
    playheadScrubActive.value = false;
  }
  if (sliderPoseFrameId) {
    window.cancelAnimationFrame(sliderPoseFrameId);
    sliderPoseFrameId = 0;
  }
  commitPose({ ...pendingPose.value, [key]: value }, `调节 ${key} = ${value.toFixed(2)}`);
}

function resetSelectedPhonemePose(): void {
  if (followImportedTract.value || store.isPlaying.value) {
    store.pushToast('当前正在跟随轨迹预览，关闭轨迹跟随即可复位构型', 'info', 2400);
    return;
  }
  playheadScrubActive.value = false;
  const entry = primarySelectedEntry.value;
  const clip = activeClip.value;
  pendingPose.value = {};
  pendingExtras.value = null;
  if (!entry || !clip) {
    idlePoseTouched.value = false;
    const schwa = getFullPoseForIpa('ə', undefined, speakerModel.value);
    const res = store.executeCommand({
      type: 'artic.set_pose',
      label: '复位 [ə] 标准 IPA 构型',
      payload: { params: schwa.params },
    });
    if (res.ok) {
      store.currentTractExtras.value = cloneTractExtras(schwa.extras);
      void store.requestVtlPose(schwa.params, speakerModel.value, schwa.extras);
      store.pushToast('已恢复 [ə] 标准 IPA 构型', 'success', 2000);
    }
    return;
  }
  const segIndex = entry.syl.segments.findIndex((s) => s.id === entry.seg.id);
  if (segIndex < 0) return;
  const full = getFullPoseForIpa(poseLookupIpa(entry.seg.ipa), undefined, speakerModel.value);
  const edited = JSON.parse(JSON.stringify(clip)) as typeof clip;
  const targetSyl = edited.syllables[entry.syl.id];
  if (targetSyl) {
    targetSyl.overrides.poses = (targetSyl.overrides.poses ?? []).filter(
      (p) => p.seg_id !== entry.seg.id && p.seg_index !== segIndex,
    );
    Object.assign(targetSyl.segments[segIndex], {
      params: [...full.params19],
      lip_width: full.extras.lip_width,
      larynx_height_cm: full.extras.larynx_height,
      manual_root: full.extras.manual_root,
      tongue_shape: [...full.extras.tongue_shape],
      lip_shape: [...full.extras.lip_shape],
    });
  }
  const res = store.executeCommand({
    type: 'batch',
    label: `复位 [${entry.seg.ipa}] 标准 IPA 构型`,
    payload: {
      commands: [
        { type: 'clip.edit', payload: { clip: edited } },
        {
          type: 'artic.set_pose',
          payload: {
            clip_id: clip.id,
            syllable_id: entry.syl.id,
            seg_index: segIndex,
            params: full.params,
          },
        },
      ],
    },
  });
  if (res.ok) {
    store.currentTractExtras.value = cloneTractExtras(full.extras);
    void store.requestVtlPose(full.params, speakerModel.value, full.extras);
    store.pushToast(`已恢复 [${entry.seg.ipa}] 标准 IPA 构型`, 'success', 2000);
  }
}

const speechLexiconStandard = computed(() => {
  const source = activeClip.value?.source;
  const standard = source?.reading_standard ?? source?.transcription;
  return standard && (mandarinStandards.some(item => item === standard) || standard.startsWith('dialect:'))
    ? standard : g2pStandard.value;
});
const speechLexiconReadings = computed(() => {
  const lyrics = activeClip.value?.source?.lyrics;
  const standard = speechLexiconStandard.value;
  if (!lyrics || standard.startsWith('dialect:')) return [];
  try {
    const parsed = parseVoqsScopedText(lyrics);
    const personalByLang = buildLanguageRoutedPersonalMaps(standard as MappingStandard);
    return voqsReadingChunks(parsed).flatMap(chunk => reviewText(chunk.text, standard as MappingStandard, cmuLexicon.value,
      new Map(), kanaText === parsed.plainText ? kanaWords : undefined, {
        continuesSentence: chunk.continuesSentence,
        koLexicon: koText === parsed.plainText ? koWords : undefined,
        personalByLang,
      }));
  } catch {
    return [];
  }
});
const currentLexiconSelection = computed(() => {
  const clip = activeClip.value;
  const syllable = primarySelectedEntry.value?.syl;
  return clip && syllable ? speechLexiconSelection(clip, syllable, speechLexiconReadings.value, speechLexiconStandard.value) : null;
});
const currentLexiconDictionaryLabel = computed(() => {
  const selection = currentLexiconSelection.value;
  if (!selection) return '';
  if (selection.language === 'en') return '英语';
  if (selection.language === 'ja') return '日语';
  if (selection.language === 'ko') return '韩语';
  if (selection.language === 'ipa') return 'IPA';
  return savedDialects.value.find(pack => pack.id === selection.standard)?.name
    ?? mandarinStandardOptions.find(option => option.value === selection.standard)?.label
    ?? '普通话';
});

const saveTargetDictionaryId = ref<string>(activeUserLexiconBook.value.id);
const saveEntryWordDraft = ref<string>('');

const effectiveSaveTargetId = computed<string>({
  get: () => {
    const candidate = saveTargetDictionaryId.value;
    const exists = saveTargetDictionaryOptions.value.some((opt) => opt.value === candidate);
    return exists ? candidate : activeUserLexiconBook.value.id;
  },
  set: (val) => {
    saveTargetDictionaryId.value = val;
  },
});

const effectiveEntryWord = computed(() => {
  const custom = saveEntryWordDraft.value.trim();
  if (custom) return custom;
  if (activeDictionaryEntryTarget.value?.word) return activeDictionaryEntryTarget.value.word;
  const fromInput = g2pText.value
    .replace(/【[^【】]{1,24}】/gu, '')
    .replace(/\{[^}]*\}/gu, '')
    .trim();
  if (fromInput) return fromInput;
  const clip = activeClip.value;
  if (!clip) return '';
  return clip.syllable_order.map((id) => clip.syllables[id]?.text.trim() ?? '').filter(Boolean).join('');
});

const currentEntryIpaPreview = computed(() => buildEntryIpaFromClip(activeClip.value));
const currentEntryDurationLabel = computed(() => {
  const clip = activeClip.value;
  if (!clip || !clip.syllable_order.length) return '';
  const durSec = Math.max(0, clip.end_smp - clip.start_smp) / SAMPLE_RATE_HZ;
  return `${clip.syllable_order.length} 音节 · ${durSec.toFixed(2)} s`;
});

watch(
  activeDictionaryEntryTarget,
  (target) => {
    if (!target) return;
    saveEntryWordDraft.value = target.word;
    if (target.sourceKind === 'personal' || target.sourceKind === 'dialect' || target.sourceKind === 'preset') {
      saveTargetDictionaryId.value = target.sourceId;
    } else {
      saveTargetDictionaryId.value = activeUserLexiconBook.value.id;
    }
  },
  { immediate: true },
);

function handleSaveCurrentEntry(): void {
  const clip = activeClip.value;
  if (!clip || !clip.syllable_order.length) {
    store.pushToast('当前时间轴没有可保存的词条内容', 'warning');
    return;
  }
  const result = saveCurrentEntryToDictionary({
    project: store.project.value,
    clip,
    speaker: speakerModel.value,
    poseSetId: selectedIpaPoseSetId.value,
    targetDictId: effectiveSaveTargetId.value,
    word: effectiveEntryWord.value,
    standard: speechLexiconStandard.value,
    activeTarget: activeDictionaryEntryTarget.value,
  });
  if (!result.ok) {
    store.pushToast(result.error ?? '保存词条失败', 'warning');
    return;
  }
  if (result.createdDialectCopy) {
    saveTargetDictionaryId.value = result.createdDialectCopy.id;
    if (activeDictionaryEntryTarget.value) {
      activeDictionaryEntryTarget.value = {
        ...activeDictionaryEntryTarget.value,
        sourceId: result.createdDialectCopy.id,
        sourceName: result.createdDialectCopy.name,
        sourceKind: 'dialect',
        rowId: result.savedRowId ?? activeDictionaryEntryTarget.value.rowId,
        ipa: result.savedIpa ?? activeDictionaryEntryTarget.value.ipa,
        dialectProfile: result.createdDialectCopy,
        dialectEntry: result.savedDialectEntry,
      };
    }
  } else if (activeDictionaryEntryTarget.value && result.targetId === activeDictionaryEntryTarget.value.sourceId) {
    activeDictionaryEntryTarget.value = {
      ...activeDictionaryEntryTarget.value,
      word: result.savedWord ?? activeDictionaryEntryTarget.value.word,
      ipa: result.savedIpa ?? activeDictionaryEntryTarget.value.ipa,
      rowId: result.savedRowId ?? activeDictionaryEntryTarget.value.rowId,
      entry: result.savedEntry ?? activeDictionaryEntryTarget.value.entry,
      dialectEntry: result.savedDialectEntry ?? activeDictionaryEntryTarget.value.dialectEntry,
    };
  }
  const copyTip = result.createdDialectCopy ? '（已自动创建可编辑方言副本）' : '';
  store.pushToast(
    `已存当前条目「${result.savedWord}」[${result.savedIpa}]（含基频趋势与时间比例）→ ${result.targetName}${copyTip}`,
    'success',
    3600,
  );
}

function saveCurrentSyllableToPersonalLexicon(): void {
  const selection = currentLexiconSelection.value;
  const syl = primarySelectedEntry.value?.syl;
  const clip = activeClip.value;
  if (!selection || !syl || !clip) return;
  const result = saveCurrentSyllableToDictionary({
    project: store.project.value,
    clip,
    syllable: syl,
    speaker: speakerModel.value,
    poseSetId: selectedIpaPoseSetId.value,
    targetDictId: effectiveSaveTargetId.value,
    selection,
  });
  if (!result.ok) {
    store.pushToast(result.error ?? '保存当前音节失败', 'warning');
    return;
  }
  if (result.createdDialectCopy) {
    saveTargetDictionaryId.value = result.createdDialectCopy.id;
  }
  const unit = selection.syllableIndex === undefined ? '' : ` · 第 ${selection.syllableIndex + 1} 音节`;
  const copyTip = result.createdDialectCopy ? '（已自动创建可编辑方言副本）' : '';
  store.pushToast(
    `已存当前音节「${result.savedWord}」${unit} [${result.savedIpa}]（含基频趋势与时间比例）→ ${result.targetName}${copyTip}`,
    'success',
    3400,
  );
}

function returnToDictionaryManager(): void {
  const dictId = activeDictionaryEntryTarget.value?.sourceId ?? effectiveSaveTargetId.value;
  openPronunciationDictionaryManager(dictId);
}

function handleExportPersonalLexicon(): void {
  const activeBook = activeUserLexiconBook.value;
  const customAliases = getDictionaryCustomAliases(activeBook.id);
  try {
    const exported = JSON.parse(exportUserLexiconJson(activeBook.id)) as { book?: { callAliases?: string[] } };
    if (exported.book) {
      if (customAliases.length) exported.book.callAliases = customAliases;
      else delete exported.book.callAliases;
    }
    const safeName = activeBook.name.replace(/[\\/:*?"<>|]/g, '_') || 'user-lexicon';
    downloadTextFile(`${safeName}.json`, JSON.stringify(exported, null, 2));
    store.pushToast(`已导出个人词典「${activeBook.name}」`, 'success', 2200);
  } catch (err) {
    store.pushToast(err instanceof Error ? err.message : '导出个人词典失败', 'warning');
  }
}

async function handleImportPersonalLexicon(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const raw = await file.text();
    const book = importUserLexiconJson(raw);
    if (!book) {
      store.pushToast('无效的个人词典 JSON 格式', 'warning');
      return;
    }
    registerImportedDictionaryAliases(book.id, book.callAliases);
    runG2pReview();
    store.pushToast(`已导入个人词典「${book.name}」（${Object.keys(book.entries).length} 条）`, 'success', 2800);
  } catch {
    store.pushToast('读取个人词典 JSON 失败', 'warning');
  }
}

const newBookNameDraft = ref('');
function handleCreateLexiconBook(): void {
  const id = createUserLexiconBook(newBookNameDraft.value);
  if (!id) {
    store.pushToast('请输入唯一的新词典簿名称', 'warning');
    return;
  }
  newBookNameDraft.value = '';
  store.pushToast('已创建并切换到新个人词典簿', 'success', 2000);
}

// ===== 2x2 PTB Scientific Physics & Acoustic Vowel Space Quad =====
const importedDisplayedPose = shallowRef<Record<string, unknown> | null>(null);
let trajectoryPrefetchAbort: AbortController | null = null;
let trajectoryPrefetchBusy = false;
let trajectoryDirectSeq = 0;

function buildTrajectoryPoseRequest(frame: AnnotationTractFrame, spk = speakerModel.value): PoseRequest {
  const ex = pendingExtras.value ?? store.currentTractExtras.value;
  return {
    speaker: spk,
    section_count: 65,
    params: frame.params,
    ...cloneTractExtras(ex),
  };
}

function applyResolvedTrajectoryPose(state: Record<string, unknown>): void {
  const snap = state as unknown as PtbPoseSnapshot;
  if (snap?.centerline?.length && !userPinnedSection.value) {
    const summary = computeAreaReadouts(snap);
    if (summary) activeSectionIdx.value = summary.aminIdx;
  }
  importedDisplayedPose.value = state;
}

function triggerTrajectoryPrefetch(startIndex: number): void {
  const frames = displayedTractFrames.value;
  if (!frames?.length || (store.engineStatus.value !== 'python-vtl' && store.engineStatus.value !== 'wasm-vtl')) return;
  const safeStart = Math.max(0, Math.min(frames.length - 1, startIndex));
  const spk = speakerModel.value;
  const winStart = store.isPlaying.value ? safeStart : Math.max(0, safeStart - 8);
  const winEnd = Math.min(frames.length, store.isPlaying.value ? safeStart + 44 : safeStart + 16);
  const uncached: PoseRequest[] = [];
  for (let i = winStart; i < winEnd; i++) {
    const req = buildTrajectoryPoseRequest(frames[i], spk);
    if (!isVtlPosePendingOrCached(req)) uncached.push(req);
  }
  if (!uncached.length || trajectoryPrefetchBusy) return;
  if (!trajectoryPrefetchAbort || trajectoryPrefetchAbort.signal.aborted) {
    trajectoryPrefetchAbort = new AbortController();
  }
  const signal = trajectoryPrefetchAbort.signal;
  const batchLimit = annotationSynthesizing.value ? 8 : 24;
  const batch = uncached.slice(0, batchLimit);
  trajectoryPrefetchBusy = true;
  void prefetchVtlPoseBatch(batch, { signal, maxBatchSize: batchLimit })
    .finally(() => {
      trajectoryPrefetchBusy = false;
      if (signal.aborted) return;
      // Refresh active frame immediately if it just landed in cache
      const curIdx = activeTrajectoryIndex.value;
      const curFrames = displayedTractFrames.value;
      if (curIdx >= 0 && curFrames?.[curIdx]) {
        const curHit = getCachedVtlPose(buildTrajectoryPoseRequest(curFrames[curIdx]));
        if (curHit) {
          const resolved = (curHit.state as Record<string, unknown>) ?? curHit;
          if (resolved !== importedDisplayedPose.value) {
            applyResolvedTrajectoryPose(resolved);
          }
        }
        // Keep sliding window topped up during playback
        if (store.isPlaying.value) {
          const nextUnfilled = curFrames.findIndex(
            (f, idx) => idx >= curIdx && idx < Math.min(curFrames.length, curIdx + 36) && !isVtlPosePendingOrCached(buildTrajectoryPoseRequest(f)),
          );
          if (nextUnfilled >= 0) triggerTrajectoryPrefetch(nextUnfilled);
        }
      }
    });
}

// Warm-prefetch the opening 24 frames as soon as a trajectory is available
watch(
  [displayedTractFrames, speakerModel, () => store.engineStatus.value],
  ([frames, , eng], prev) => {
    if (prev && (frames !== prev[0] || speakerModel.value !== prev[1])) {
      trajectoryPrefetchAbort?.abort();
      trajectoryPrefetchAbort = null;
      trajectoryPrefetchBusy = false;
    }
    if (frames?.length && (eng === 'python-vtl' || eng === 'wasm-vtl')) {
      const idx = activeTrajectoryIndex.value >= 0 ? activeTrajectoryIndex.value : 0;
      triggerTrajectoryPrefetch(idx);
    }
  },
);

// Deliver cached trajectory or pre-synthesis scrub frames synchronously (0 ms cache hit)
watch(
  [activeTrajectoryIndex, scrubFallbackParams, displayedTractFrames, speakerModel, () => store.engineStatus.value],
  ([idx, fallback, frames, spk, eng]) => {
    if (idx >= 0 && frames?.[idx]) {
      if (eng !== 'python-vtl' && eng !== 'wasm-vtl') return;
      const req = buildTrajectoryPoseRequest(frames[idx], spk);
      const cached = getCachedVtlPose(req);
      if (cached) {
        const resolved = (cached.state as Record<string, unknown>) ?? cached;
        if (resolved !== importedDisplayedPose.value) {
          applyResolvedTrajectoryPose(resolved);
        }
        if (store.isPlaying.value) {
          triggerTrajectoryPrefetch(idx + 1);
        }
        return;
      }
      // Cache miss (cold start or sudden scrub): fetch current frame + kick lookahead batch
      const seq = ++trajectoryDirectSeq;
      triggerTrajectoryPrefetch(idx);
      void resolveVtlPose(req).then((ans) => {
        if (!ans || seq !== trajectoryDirectSeq || activeTrajectoryIndex.value !== idx) return;
        applyResolvedTrajectoryPose((ans.state as Record<string, unknown>) ?? ans);
      });
      return;
    }
    if (fallback && (eng === 'python-vtl' || eng === 'wasm-vtl')) {
      const ex = pendingExtras.value ?? store.currentTractExtras.value;
      const req: PoseRequest = {
        speaker: spk,
        section_count: 65,
        params: tractRecordToArray19(fallback),
        ...cloneTractExtras(ex),
      };
      const cached = getCachedVtlPose(req);
      if (cached) {
        const resolved = (cached.state as Record<string, unknown>) ?? cached;
        if (resolved !== importedDisplayedPose.value) applyResolvedTrajectoryPose(resolved);
        return;
      }
      const seq = ++trajectoryDirectSeq;
      void resolveVtlPose(req).then((ans) => {
        if (!ans || seq !== trajectoryDirectSeq || !scrubFallbackParams.value) return;
        applyResolvedTrajectoryPose((ans.state as Record<string, unknown>) ?? ans);
      });
      return;
    }
    importedDisplayedPose.value = null;
  },
  { flush: 'sync' },
);

function acceptViewportPose(state: Record<string, unknown>) {
  if (activeScrubTractParams.value) applyResolvedTrajectoryPose(state);
}
const metrics = computed(() => {
  if (importedDisplayedPose.value && activeScrubTractParams.value) {
    return metricsFromVtlSnapshot(importedDisplayedPose.value,store.currentMetrics.value);
  }
  return store.currentMetrics.value;
});
const liveSnapshot = computed<PtbPoseSnapshot | null>(() => {
  const raw = activeScrubTractParams.value ? importedDisplayedPose.value : store.currentTractState.value;
  if (raw && typeof raw === 'object') return raw as unknown as PtbPoseSnapshot;

  return null;
});

const acousticCards = [
  { id: 'area', label: '面积 A(x)', title: '声道面积函数' },
  { id: 'transfer', label: '传递 H(f)', title: '声道传递函数' },
  { id: 'section', label: '横截面 / 唇形', title: '声道横截面与正面唇形' },
  { id: 'vowel', label: '元音图', title: '声学元音图' },
] as const;
type AcousticCardId = (typeof acousticCards)[number]['id'];
const openAcousticCards = ref(new Set<AcousticCardId>(acousticCards.map(card => card.id)));
const acousticFontScale = computed(() => openAcousticCards.value.size === acousticCards.length ? 0.92 : 1);

function toggleAcousticCard(id: AcousticCardId) {
  const next = new Set(openAcousticCards.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  openAcousticCards.value = next;
}

function openAllAcousticCards() {
  openAcousticCards.value = new Set(acousticCards.map(card => card.id));
}

const areaCanvasRef = ref<HTMLCanvasElement | null>(null);
const spectrumCanvasRef = ref<HTMLCanvasElement | null>(null);
const sectionCanvasRef = ref<HTMLCanvasElement | null>(null);
const vowelCanvasRef = ref<HTMLCanvasElement | null>(null);

const activeSectionIdx = ref(36);
const userPinnedSection = ref(false);
const spectrumReadout = ref<{ prefix: 'F' | 'P'; peaks: number[]; zeros: number[] }>({ prefix: 'F', peaks: [], zeros: [] });
const sectionStatus = ref({ open: false, areaCm2: 0, midlineClosed: false, available: false });

const areaSummary = computed(() => computeAreaReadouts(liveSnapshot.value, activeSectionIdx.value));
const lipFront = computed(() => buildPtbLipFrontData(liveSnapshot.value, activeScrubTractParams.value ?? store.currentTractParams.value));
const crossGripDragging=ref(false);
const keyframeModalOpen=ref(false);
let crossPointerCleanup:(()=>void)|null=null;
let crossGesture=0;

const sideHandles = shallowRef<{x:number,y:number,key:TractParamName}[]>([]);
function refreshSideHandles() {
  const snap = liveSnapshot.value;
  const canvas = sectionCanvasRef.value;
  const row = snap?.airway_sections?.[activeSectionIdx.value];
  const center = snap?.centerline?.[activeSectionIdx.value];
  const mesh = snap?.meshes?.find(m=>m.name==='tongue');
  if (!canvas || !row || !mesh || !center) { sideHandles.value=[]; return; }
  const indices = row.lower.flatMap((height,i)=>height===null||row.upper[i]===null?[]:[i]);
  if(indices.length<3){sideHandles.value=[];return;}
  const ribs = (store.currentTractState.value?.tongue_side_ribs as number[]|undefined) ?? [11,21,30];
  const distances = ribs.map(r=>{
    const clampedRib = Math.max(0, Math.min(mesh.ribs - 1, Math.round(r)));
    const k=(clampedRib*mesh.points+mesh.points-1)*3;
    if (k + 1 >= mesh.vertices.length) return Number.POSITIVE_INFINITY;
    return Math.hypot(mesh.vertices[k]-center[0],mesh.vertices[k+1]-center[1]);
  });
  const key = ('TS'+(1+distances.indexOf(Math.min(...distances)))) as TractParamName;
  const view=sectionView(canvas.clientWidth,canvas.clientHeight);
  if (view.scale <= 0) { sideHandles.value = []; return; }
  sideHandles.value=[.15,.85].map(f=>{
    const i=indices[Math.round(f*(indices.length-1))];
    return { x:view.x(i), y:view.y(row.lower[i]!),key };
  });
}
function dragCrossHandle(e:PointerEvent,key:TractParamName|'lip_width',direction=1) {
  if(e.button!==0||!e.isPrimary||importedTractParams.value||!primarySelectedEntry.value)return;
  e.preventDefault();
  crossPointerCleanup?.();
  const gesture=++crossGesture;
  const target=e.currentTarget as Element;
  const horizontal=key==='lip_width';
  const ex=cloneTractExtras(store.currentTractExtras.value);
  const base=horizontal?ex.lip_width:store.currentTractParams.value[key as TractParamName];
  const parameters=store.engineMeta.value?.parameters as {name:string;min:number;max:number}[]|undefined;
  const meta=parameters?.find(m=>m.name===key) ?? VTL_PARAM_META.find(m=>m.key===key);
  const min=meta?.min??.55,max=meta?.max??1.6;
  const unit=(horizontal?Math.max(10,(target.closest('svg')?.getBoundingClientRect().width ?? 0)*.30):
    (sectionCanvasRef.value ? sectionView(sectionCanvasRef.value.clientWidth,sectionCanvasRef.value.clientHeight).scale*getCurrentPageScale() : 0));
  if (!Number.isFinite(unit) || unit <= 1e-4) return;
  let value=base;
  let changed=false;
  let pending=0;
  crossGripDragging.value=true;
  const update=(ev:PointerEvent)=>{
    if(ev.pointerId!==e.pointerId)return;
    const d=horizontal?(ev.clientX-e.clientX)*direction:e.clientY-ev.clientY;
    const next=Math.max(min,Math.min(max,base+d/unit*(horizontal?base:key==='TS1'?1.2:.35)));
    if(next===value)return;
    value=next;
    changed=true;
    if(horizontal)pendingExtras.value={...ex,lip_width:value};
    else pendingPose.value={ [key]:value };
    if(!pending)pending=requestAnimationFrame(()=>{pending=0;void store.requestVtlPose(pendingPose.value,undefined,pendingExtras.value,true);});
  };
  const cleanup=()=>{
    if(pending)cancelAnimationFrame(pending);
    window.removeEventListener('pointermove',update);window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end);
    crossPointerCleanup=null;
  };
  const end=async(ev:PointerEvent)=>{
    if(ev.pointerId!==e.pointerId)return;
    if(ev.type==='pointerup')update(ev);
    cleanup();
    if(ev.type==='pointerup'&&value!==base){
      await commitPose(horizontal?{}:{[key]:value},horizontal?'调节唇宽':'调节舌侧缘 '+key);
    }else{
      pendingPose.value={};pendingExtras.value=null;
      if(changed)await store.requestVtlPose();
    }
    await nextTick();
    if(gesture===crossGesture)crossGripDragging.value=false;
  };
  crossPointerCleanup=cleanup;
  window.addEventListener('pointermove',update);window.addEventListener('pointerup',end);window.addEventListener('pointercancel',end);
}

const activeSectionPosCm = computed(() => {
  if (areaSummary.value?.selected) return areaSummary.value.selected.position;
  return null;
});

const effectiveAminCm2 = computed(() => {
  if (areaSummary.value) return areaSummary.value.aminCm2;
  return null;
});

const vowelReferences = ref<VowelReferencePoint[]>([]);
const vowelReferenceMode = ref<VowelReferenceMode>('recorded');
const vowelCoordinateScale = ref<VowelCoordinateScale>('logarithmic');
const vowelReferenceLoading = ref(false);
const vowelReferenceError = ref('');
const emptyVowelOmissions = () => ({ annotation: 0, track: 0, peaks: 0, invalid: 0, unlinked: 0 });
const vowelOmissions = ref(emptyVowelOmissions());
const measuredVowelCount = computed(() => vowelReferences.value.filter(point => point.source === 'recorded').length);
const transferVowelCount = computed(() => vowelReferences.value.filter(point => point.source === 'transfer').length);
const savedPoseVowelCount = computed(() => vowelReferences.value.filter(point => point.source === 'pose').length);
const nasalVowelCount = computed(() => vowelReferences.value.filter(point => point.nasal).length);
const vowelHover = ref<VowelReferencePoint | null>(null);
const manualVowelAxes = ref<VowelSpaceAxes | null>(null);
const vowelHistory = ref<VowelTrailPoint[]>([]);
const vowelCurrentInView = ref(false);
let lastVowelCurrent: { f1: number; f2: number; nasal: boolean; time: number } | null = null;
let lastVowelDrawLayout: ReturnType<typeof drawPtbVowelSpace> = null;
let vowelTrailTimer = 0;
let vowelDragCleanup: (() => void) | null = null;
let vowelRequest: AbortController | null = null;

const currentVowelPeak = computed<{ f1: number; f2: number; nasal: boolean } | null>(() => {
  const snap = liveSnapshot.value;
  if (!snap || (snap.speaker && snap.speaker !== speakerModel.value)) return null;
  const pair = readPeaks(readRealPeaks(snap as unknown as Record<string, unknown>));
  const nasal = metrics.value.nasal_coupled ?? isSnapshotNasalCoupled(snap);
  return pair ? { ...pair, nasal } : null;
});

async function loadSpeakerVowelReferences(speaker: string): Promise<void> {
  vowelRequest?.abort();
  const request = new AbortController();
  vowelRequest = request;
  const mode = vowelReferenceMode.value;
  vowelReferenceLoading.value = true;
  vowelReferenceError.value = '';
  vowelReferences.value = [];
  vowelHover.value = null;
  vowelOmissions.value = emptyVowelOmissions();
  drawVowelCanvasOnly();
  try {
    const measured = await loadVowelMeasurements(mode, speaker);
    if (request.signal.aborted) return;
    const setId = selectedIpaPoseSetId.value;
    if (setId !== RECORDED_IPA_SET_ID) await loadDefaultIpaPoses();
    if (request.signal.aborted) return;
    const sets = ipaPoseSets.value;
    const baseline = sets.find(set => set.id === RECORDED_IPA_SET_ID)?.poses ?? {};
    const selected = sets.find(set => set.id === setId)?.poses ?? {};
    const overrides = new Map(poseOverridesForSet(setId).filter(pose => pose.system !== 'voqs' && phoneTraits(pose.symbol).vowel)
      .map(pose => [vowelSymbolKey(pose.symbol), pose]));
    const modified = new Map([...overrides.values()].map(pose => [vowelSymbolKey(pose.symbol), pose.symbol]));
    if (setId !== RECORDED_IPA_SET_ID) {
      for (const [symbol, params] of Object.entries(selected)) {
        if (phoneTraits(symbol).vowel && (!baseline[symbol] || params.some((value, index) => value !== baseline[symbol][index]))) {
          modified.set(vowelSymbolKey(symbol), symbol);
        }
      }
    }
    const bySymbol = new Map<string, typeof measured.records[number]>();
    for (const point of measured.records) {
      const key = vowelSymbolKey(point.symbol);
      const linked = overrides.get(key)?.referenceRecordingId;
      if (mode === 'transfer' && modified.has(key) && point.id !== linked) continue;
      if (linked && point.id === linked) {
        bySymbol.set(key, point);
        continue;
      }
      if (!bySymbol.has(key)) bySymbol.set(key, point);
    }
    vowelReferences.value = [...bySymbol.values()].map(point => ({
      symbol: point.symbol,
      source: mode, f1: point.f1, f2: point.f2,
      nasal: mode === 'transfer' ? point.nasal === true : point.symbol.normalize('NFD').includes('̃'),
      name: (mode === 'transfer' ? speaker + ' · 65 截面 · '
        + (measured.anatomy_adaptation === 'native_landmarks' ? 'JD2 反演轨经解剖适配 · ' : '') : '')
        + point.id + ' · 标注核心 ' + point.core_start_s.toFixed(2) + '–' + point.core_end_s.toFixed(2) + ' s · ' + point.frames + ' 帧',
    }));
    vowelOmissions.value = {
      annotation: measured.omitted.filter(point => point.code === 'missing_annotation' || point.reason?.includes('标注')).length,
      track: measured.omitted.filter(point => point.code === 'missing_track').length,
      peaks: measured.omitted.filter(point => point.code === 'missing_peaks'
        || (mode === 'recorded' && point.reason?.includes('帧'))).length,
      invalid: 0,
      unlinked: 0,
    };
    if (mode === 'transfer') {
      const entries = [...modified].filter(([key]) => !bySymbol.has(key));
      if (!entries.length) return;
      const bySet = sets.find(set => set.id === setId)?.name ?? '';
      await preloadPtbIpaPresets(speaker);
      if (request.signal.aborted) return;
      for (let index = 0; index < entries.length; index += 40) {
        const poses = entries.slice(index, index + 40).map(([key, symbol]) => {
          const pose = getFullPoseForIpa(symbol, overrides.get(key)?.id, speaker, setId);
          return { symbol, params: pose.params19, ...pose.extras };
        });
        const result = await measureSavedVowelPoses(speaker, poses, request.signal);
        if (request.signal.aborted) return;
        vowelReferences.value = [...vowelReferences.value, ...result.records.map(point => ({ ...point, source: 'pose' as const,
          name: speaker + ' · 65 截面 · ' + bySet }))];
        vowelOmissions.value.peaks += result.omitted.filter(point => point.code === 'missing_peaks').length;
        vowelOmissions.value.invalid += result.omitted.filter(point => point.code === 'invalid_pose').length;
      }
    }
  } catch (error) {
    if (!request.signal.aborted) vowelReferenceError.value = error instanceof Error ? error.message : '无法读取元音参考数据';
  } finally {
    if (!request.signal.aborted) {
      vowelReferenceLoading.value = false;
      drawVowelCanvasOnly();
    }
  }
}

function drawVowelCanvasOnly(): void {
  window.clearTimeout(vowelTrailTimer);
  vowelTrailTimer = 0;
  if (!vowelCanvasRef.value) {
    lastVowelDrawLayout = null;
    vowelCurrentInView.value = false;
    return;
  }
  const now = performance.now();
  vowelHistory.value = vowelHistory.value.filter((p) => now - p.time < 10000);
  if (vowelHistory.value.length > 0 && !store.isPlaying.value) {
    const oldest = vowelHistory.value[0].time;
    vowelTrailTimer = window.setTimeout(
      () => drawVowelCanvasOnly(),
      Math.min(180, Math.max(60, 10000 - (now - oldest))),
    );
  }
  lastVowelDrawLayout = drawPtbVowelSpace(vowelCanvasRef.value, {
    references: vowelReferences.value,
    current: currentVowelPeak.value,
    history: vowelHistory.value,
    manualAxes: manualVowelAxes.value,
    scale: vowelCoordinateScale.value,
    fontScale: acousticFontScale.value,
    now,
  });
  vowelCurrentInView.value = lastVowelDrawLayout?.currentInView ?? false;
}

function drawAllPhysicsQuadCharts(): void {
  const snap = liveSnapshot.value;
  if (snap?.centerline?.length && !userPinnedSection.value) {
    const summary = computeAreaReadouts(snap);
    if (summary && activeSectionIdx.value !== summary.aminIdx) activeSectionIdx.value = summary.aminIdx;
  }
  drawSelectedSection();
  spectrumReadout.value = drawPtbSpectrumChart(
    spectrumCanvasRef.value,
    snap,
    hfMaxHz.value,
    metrics.value.antiformants,
    metrics.value.nasal_coupled,
    acousticFontScale.value,
  );
  drawVowelCanvasOnly();
}
let sectionFrameId=0;
function drawSelectedSection() {
  const snap=liveSnapshot.value;
  drawPtbAreaChart(areaCanvasRef.value,snap,activeSectionIdx.value,undefined,acousticFontScale.value);
  if (!importedTractParams.value) refreshSideHandles();
  sectionStatus.value=drawPtbSectionChart(sectionCanvasRef.value,snap,activeSectionIdx.value,acousticFontScale.value);
}

// Area Chart interactive cursor scrub (updates both Area cursor & Cross-Section slice!)
function onAreaPointerDown(e: PointerEvent): void {
  const canvas = areaCanvasRef.value;
  if (e.button!==0 || !e.isPrimary || !canvas || !liveSnapshot.value?.centerline?.length) return;
  e.preventDefault();
  userPinnedSection.value = true;
  const update = (ev: PointerEvent) => {
    if(ev.pointerId!==e.pointerId)return;
    const snap=liveSnapshot.value;
    if(!snap?.centerline?.length)return;
    const rect = canvas.getBoundingClientRect();
    const width=canvas.clientWidth;
    const next=clientXToSectionIndex(snap,width,(ev.clientX-rect.left)*width/rect.width);
    if(next===activeSectionIdx.value)return;
    activeSectionIdx.value=next;
    if(!sectionFrameId)sectionFrameId=requestAnimationFrame(()=>{sectionFrameId=0;drawSelectedSection();});
  };
  update(e);
  const onUp=(ev:PointerEvent)=>{
    if(ev.pointerId!==e.pointerId)return;
    if(ev.type==='pointerup')update(ev);
    canvas.removeEventListener('pointermove',update);
    canvas.removeEventListener('pointerup',onUp);
    canvas.removeEventListener('pointercancel',onUp);
    canvas.removeEventListener('lostpointercapture',onUp);
  };
  canvas.setPointerCapture(e.pointerId);
  canvas.addEventListener('pointermove',update);
  canvas.addEventListener('pointerup',onUp);
  canvas.addEventListener('pointercancel',onUp);
  canvas.addEventListener('lostpointercapture',onUp);
}

// Acoustic Vowel Space interactive wheel zoom, left-drag pan & double-click reset
function onVowelWheel(e: WheelEvent): void {
  const canvas = vowelCanvasRef.value;
  if (!canvas || !lastVowelDrawLayout || !e.deltaY) return;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const { pad, w, h, axes, plotW, plotH, scale } = lastVowelDrawLayout;
  const lx = (e.clientX - rect.left) * w / rect.width;
  const ly = (e.clientY - rect.top) * h / rect.height;
  const anchorF1 = (ly - pad.t) / plotH;
  const anchorF2 = 1 - (lx - pad.l) / plotW;
  const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? h : 1);
  vowelHover.value = null;
  manualVowelAxes.value = zoomVowelSpaceAxes(axes, anchorF1, anchorF2, delta, scale);
  drawVowelCanvasOnly();
}

function onVowelPointerDown(e: PointerEvent): void {
  if (e.button !== 0 || !e.isPrimary || !lastVowelDrawLayout) return;
  e.preventDefault();
  vowelDragCleanup?.();
  const { axes, plotW, plotH, scale: coordinateScale } = lastVowelDrawLayout;
  const pointerId = e.pointerId;
  const startX = e.clientX;
  const startY = e.clientY;

  const onMove = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const scale = getCurrentPageScale();
    const dx = (ev.clientX - startX) / scale;
    const dy = (ev.clientY - startY) / scale;
    if (Math.hypot(dx, dy) < 2.5) return;
    vowelHover.value = null;
    manualVowelAxes.value = panVowelSpaceAxes(axes, dx, dy, plotW, plotH, coordinateScale);
    drawVowelCanvasOnly();
  };
  const cleanup = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    vowelDragCleanup = null;
  };
  const onUp = (ev: PointerEvent) => { if (ev.pointerId === pointerId) cleanup(); };
  vowelDragCleanup = cleanup;
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

function onVowelHover(event: PointerEvent) {
  const canvas = vowelCanvasRef.value;
  const layout = lastVowelDrawLayout;
  if (!canvas || !layout || event.buttons) return;
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) * layout.w / rect.width;
  const y = (event.clientY - rect.top) * layout.h / rect.height;
  let nearest: VowelReferencePoint | null = null;
  let best = 12;
  for (const mark of layout.marks) {
    const distance = Math.hypot(mark.x - x, mark.y - y);
    if (distance < best) { best = distance; nearest = mark.point; }
  }
  vowelHover.value = nearest;
}

function resetVowelView(): void {
  vowelDragCleanup?.();
  vowelHover.value = null;
  manualVowelAxes.value = null;
  drawVowelCanvasOnly();
}

// Observe live formant peaks for 10s vowel-space trail
let quadFrameId = 0;
function schedulePhysicsCharts(): void {
  if (quadFrameId) return;
  quadFrameId = window.requestAnimationFrame(() => {
    quadFrameId = 0;
    drawAllPhysicsQuadCharts();
  });
}

watch(vowelCoordinateScale, resetVowelView, { flush: 'post' });
watch(
  [openAcousticCards, areaCanvasRef, spectrumCanvasRef, sectionCanvasRef, vowelCanvasRef],
  ([open, ...canvases], _, cleanup) => {
    if (!open.has('vowel')) {
      vowelDragCleanup?.();
      vowelHover.value = null;
    }
    schedulePhysicsCharts();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(schedulePhysicsCharts);
    for (const canvas of canvases) if (canvas) observer.observe(canvas);
    cleanup(() => observer.disconnect());
  },
  { flush: 'post' },
);

watch(
  currentVowelPeak,
  (pair) => {
    const now = performance.now();
    if (
      lastVowelCurrent &&
      (!pair || Math.abs(pair.f1 - lastVowelCurrent.f1) > 2 || Math.abs(pair.f2 - lastVowelCurrent.f2) > 4) &&
      now - lastVowelCurrent.time < 10000
    ) {
      vowelHistory.value.push({
        f1: lastVowelCurrent.f1,
        f2: lastVowelCurrent.f2,
        nasal: lastVowelCurrent.nasal,
        time: lastVowelCurrent.time,
        breakAfter: !pair,
      });
      if (vowelHistory.value.length > 180) {
        vowelHistory.value = vowelHistory.value.slice(-180);
      }
    }
    lastVowelCurrent = pair ? { ...pair, time: now } : null;
    schedulePhysicsCharts();
  },
);

watch(
  () => store.isPlaying.value,
  (playing) => {
    if (!playing && vowelHistory.value.length > 0) {
      schedulePhysicsCharts();
    }
  },
);

watch(
  [
    liveSnapshot,
    metrics,
    hfMaxHz,
    () => store.resolvedColorMode.value,
    () => store.paletteId.value,
    () => store.surfaceStyle.value,
    () => store.customAccentHex.value,
    () => store.anatomyAppearance.value,
  ],
  (_next, prev) => {
    if (
      prev &&
      (prev[3] !== store.resolvedColorMode.value ||
        prev[4] !== store.paletteId.value ||
        prev[5] !== store.surfaceStyle.value ||
        prev[6] !== store.customAccentHex.value ||
        prev[7] !== store.anatomyAppearance.value)
    ) {
      invalidateChartThemeCache();
    }
    schedulePhysicsCharts();
  },
);

watch(
  [speakerModel, vowelReferenceMode, selectedIpaPoseSetId, customIpaPoses, ipaPoseSets],
  ([spk, mode], [prevSpk, prevMode]) => {
    if (spk !== prevSpk || mode !== prevMode) {
      vowelHistory.value = [];
      lastVowelCurrent = null;
      manualVowelAxes.value = null;
    }
    void loadSpeakerVowelReferences(spk);
  },
);

const annotationRenderCache = new Map<string, AnnotationRender>();
const pendingAnnotationRenders = new Map<string, Promise<AnnotationRender | null>>();
const pendingAnnotationKey = ref('');
const annotationSynthesizing = computed(() => pendingAnnotationKey.value === annotationRenderKey.value);
const canSynthesizeAnnotation = computed(() => Boolean(activeClip.value?.syllable_order.some(id => activeClip.value?.syllables[id].segments.length)));
const annotationSynthesisLabel = computed(() => voiceRenderLabels[annotationRenderMode.value]);
const annotationAudioLabel = computed(() => {
  if (annotationPlaybackSource.value === 'edited') return '录音剪辑';
  if (annotationPlaybackSource.value === 'recording') {
    const recording = loadedAnnotationRecording.value;
    if (recording?.denoised) return '降噪录音';
    return '原始音频';
  }
  const result = hasSynthesizedRecording.value ? displayedAnnotationRender.value?.provenance : undefined;
  const hardware = result?.device === 'cuda' ? 'GPU' : result?.device === 'cpu' ? 'CPU' : '';
  const renderMode = result?.mode ?? annotationRenderMode.value;
  const speakerBadge =
    renderMode === 'neural' && store.customSpeakerAudioBase64.value
      ? store.customSpeakerName.value
      : renderMode === 'neural' && shouldUseAnnotationSourceSpeaker(returnSource.value)
        ? '沿用原录音音色'
        : result?.voiceProfile === 'default-female'
          ? '默认女声'
          : result?.voiceProfile === 'default-male' || result?.voiceProfile === 'jingjing-lecture'
            ? DEFAULT_SPEAKER_REFERENCE_NAME
            : '';
  const references = [...new Set(result?.recordedArticulation?.map(span =>
    '[' + span.ipa + '] ' + (span.reference_position === 'intervocalic' ? '元音间' : span.reference_position === 'onset' ? '起首' : '单音')))];
  return [result?.sourceBadge ?? annotationSynthesisLabel.value, hardware,
    speakerBadge, references.length ? '动态参考 ' + references.join(' / ') : '',
    result?.protectedIpaPoses?.length ? '已保护 ' + result.protectedIpaPoses.map(ipa => '[' + ipa + ']').join(' / ') : '',
    result?.articulationModel ?? (result?.articulationSource === 'reference' ? '分段时域规整轨迹' : ''),
    result?.ignoredGeometryFields?.length ? '未使用唇宽/舌面等附加构型' : '',
    !hasSynthesizedRecording.value ? '待合成' : '']
    .filter(Boolean).join(' · ');
});
let annotationPlaybackIntent = 0;

function applyAnnotationRender(render: AnnotationRender): void {
  annotationPlaybackSource.value = 'synthesis';
  displayedAnnotationRender.value = render;
  store.annotationAudioBuffer.value = render.buffer;
  store.annotationAudioOffsetSmp.value = render.start;
  store.lastAudioBuffer.value = render.buffer;
}

const returnSource = computed(() => {
  const source = annotationSource.value;
  return source?.projectId === store.project.value.id && source.baseline.id === activeClip.value?.id ? source : null;
});

// T-62: Detect when user edits phoneme/syllable duration, F0, phonation, or pose on a reconstructed clip
const hasEditedReconstructedSource = computed(() => {
  const source = returnSource.value;
  const clip = activeClip.value;
  if (!source || !clip) return false;
  const controls = currentAnnotationControls(store.project.value);
  const spans = changedAudioSpans(source.baseline, clip, source.controls !== JSON.stringify(controls));
  return spans === 'whole' || spans.length > 0;
});

watch(
  () => [store.project.value.revision, hasEditedReconstructedSource.value] as const,
  ([, edited], prev) => {
    if (!prev) return;
    const [prevRev] = prev;
    // When user performs a timeline edit (duration/boundary/F0/pose) on a loaded recording/reconstructed clip,
    // automatically switch playback source to 'synthesis' so clicking Play immediately synthesizes the modified timing!
    if (store.project.value.revision !== prevRev && edited && annotationPlaybackSource.value !== 'synthesis') {
      annotationPlaybackSource.value = 'synthesis';
    }
  },
);

watch(annotationRenderKey, key => {
  annotationPlaybackIntent++;
  if (annotationPlaybackSource.value !== 'synthesis') return;
  store.stopPlayback();
  const cached = annotationRenderCache.get(key);
  if (cached) applyAnnotationRender(cached);
  else if (displayedAnnotationRender.value) {
    if (store.annotationAudioBuffer.value === displayedAnnotationRender.value.buffer) store.annotationAudioBuffer.value = null;
    if (store.lastAudioBuffer.value === displayedAnnotationRender.value.buffer) store.lastAudioBuffer.value = null;
  }
});

async function renderCurrentAnnotation(streamPlay?: PlayAudioOptions): Promise<AnnotationRender | null> {
  const clip = activeClip.value, key = annotationRenderKey.value;
  if (!clip || !canSynthesizeAnnotation.value) {
    store.pushToast('请先编译文本或载入带音素的标注。', 'info');
    return null;
  }
  const cached = annotationRenderCache.get(key);
  if (cached) return cached;
  const pending = pendingAnnotationRenders.get(key);
  if (pending) return pending;
  const mode = annotationRenderMode.value;
  pendingAnnotationKey.value = key;
  const job = (async () => {
    const source = returnSource.value;

    const effectiveSpkWav = resolveEffectiveSpeakerWav(source);
    const buffer = await synthesizeClipBySentences(
      store,
      clip,
      {
        annotation: true,
        mode,
        clipId: clip.id,
        cacheWaveform: false,
        returnControlTrack: true,
        speakerWavBase64: effectiveSpkWav,
        ipaPoseSource: textPoseSource.value,
        streamPlay,
        onStreamTractFrames: streamPlay
          ? (frames) => {
              if (annotationRenderKey.value === key) {
                streamingTractFrames.value = frames;
                maybeShowFirstUserSynthesisNotice();
              }
            }
          : undefined,
        referenceTrack: referenceForClip(store.project.value, clip, store.annotationTractFrames.value),
      },
      () => annotationRenderKey.value === key,
    );
    if (!buffer || annotationRenderKey.value !== key) return null;
    const result = { key, buffer, start: clip.start_smp, provenance: store.synthesisInfo(buffer) };
    annotationRenderCache.set(key, result);
    if (annotationRenderCache.size > 4) {
      const oldest = annotationRenderCache.keys().next().value;
      if (oldest) annotationRenderCache.delete(oldest);
    }
    maybeShowFirstUserSynthesisNotice();
    return result;
  })().finally(() => {
    pendingAnnotationRenders.delete(key);
    if (pendingAnnotationKey.value === key) {
      pendingAnnotationKey.value = '';
      streamingTractFrames.value = null;
    }
  });
  pendingAnnotationRenders.set(key, job);
  return job;
}

function showSynthesizedRecording(): void {
  annotationPlaybackIntent++;
  store.stopPlayback();
  const cached = annotationRenderCache.get(annotationRenderKey.value);
  if (cached) applyAnnotationRender(cached);
  else annotationPlaybackSource.value = 'synthesis';
}

async function toggleTransportPlay(): Promise<void> {
  const intent = ++annotationPlaybackIntent;
  if (store.isPlaying.value) {
    store.stopPlayback();
    return;
  }
  const nearEndSmp = msToSamples(80);
  let restartFromStart = false;
  if (annotationPlaybackSource.value === 'synthesis') {
    const clip = activeClip.value;
    const playFromStart = !clip || store.playheadSmp.value <= clip.start_smp + msToSamples(40) || store.playheadSmp.value >= clip.end_smp - nearEndSmp;
    restartFromStart = playFromStart;
    const rendered = await renderCurrentAnnotation(
      playFromStart && clip ? {
        playheadStartSmp: clip.start_smp,
        voiceAutoGain: synthesisGainMode.value === 'peak',
        shouldStreamPlay: () => intent === annotationPlaybackIntent,
      } : undefined,
    );
    if (!rendered || intent !== annotationPlaybackIntent || rendered.key !== annotationRenderKey.value) return;
    applyAnnotationRender(rendered);
    maybeShowFirstUserSynthesisNotice();
    if (store.consumeStreamPlayed(rendered.buffer)) return;
  }
  const buffer = store.annotationAudioBuffer.value;
  if (!buffer) return;
  const start = store.annotationAudioOffsetSmp.value;
  const end = start + Math.round(buffer.duration * SAMPLE_RATE_HZ);
  const current = store.playheadSmp.value;
  const sample = !restartFromStart && current >= start && current < end - nearEndSmp ? current : start;
  await store.playAudioBuffer(buffer, {
    playheadStartSmp: sample,
    offsetSeconds: (sample - start) / SAMPLE_RATE_HZ,
    voiceAutoGain: synthesisGainMode.value === 'peak',
  });
}

const sendingAudio = ref(false);
// T-45: Teleport floating popover (Multi-Language Dictionary menu & Syntax/Prosody rule popover)
const dictMenuOpen = ref(false);
const dictMenuBtnRef = ref<HTMLButtonElement | null>(null);
const dictMenuFloatingRef = ref<HTMLDivElement | null>(null);
const dictMenuStyle = ref<ReturnType<typeof positionDictionaryPopover>>({});
const syntaxMenuOpen = ref(false);
const syntaxMenuBtnRef = ref<HTMLButtonElement | null>(null);
const syntaxMenuFloatingRef = ref<HTMLDivElement | null>(null);
const syntaxMenuStyle = ref<ReturnType<typeof positionDictionaryPopover>>({});
const jaPopoverProsodyTag = computed(() =>
  routedLanguageDictionaryId('ja') === 'kana' ? '规则假名' : '神经韵律',
);

const annotationSendItems = computed<SendAudioMenuItem[]>(() => {
  const busy = sendingAudio.value || compilingText.value;
  return [
    {
      id: 'studio',
      label: returnSource.value?.origin ? '送回剪辑原片段' : '发送到剪辑',
      icon: 'stage',
      disabled: busy,
    },
    {
      id: 'arranger',
      label: '发送到编曲工作台',
      icon: 'piano',
      disabled: busy,
    },
    {
      id: 'mixer',
      label: '发送到发声调音台（单人调制）',
      icon: 'sliders',
      dividerBefore: true,
      disabled: busy,
    },
    {
      id: 'mixerA',
      label: '发送到发声调音台 · 说话人 A',
      icon: 'sliders',
      badge: 'A',
      disabled: busy,
    },
    {
      id: 'mixerB',
      label: '发送到发声调音台 · 说话人 B',
      icon: 'sliders',
      badge: 'B',
      disabled: busy,
    },
    {
      id: 'continuumA',
      label: '发送到连续统端点 A',
      icon: 'sliders',
      badge: 'A',
      dividerBefore: true,
      disabled: busy,
    },
    {
      id: 'continuumB',
      label: '发送到连续统端点 B',
      icon: 'sliders',
      badge: 'B',
      disabled: busy,
    },
  ];
});

function onSelectAnnotationSend(target: string): void {
  dictMenuOpen.value = false;
  if (target === 'arranger') {
    openAnnotationInArranger();
    return;
  }
  void sendAnnotationAudio(target as AudioDestination);
}

watchEffect((onCleanup) => {
  const button = dictMenuBtnRef.value;
  const panel = dictMenuFloatingRef.value;
  const scale = store.pageScale.value;
  if (!button || !panel) return;

  const position = () => {
    dictMenuStyle.value = positionDictionaryPopover(button, panel, scale);
  };
  position();
  window.addEventListener('resize', position);
  window.addEventListener('scroll', position, true);
  onCleanup(() => {
    window.removeEventListener('resize', position);
    window.removeEventListener('scroll', position, true);
  });
}, { flush: 'post' });

watchEffect((onCleanup) => {
  const button = syntaxMenuOpen.value ? syntaxMenuBtnRef.value : null;
  const panel = syntaxMenuOpen.value ? syntaxMenuFloatingRef.value : null;
  const scale = store.pageScale.value;
  if (!button || !panel) return;

  const position = () => {
    syntaxMenuStyle.value = positionDictionaryPopover(button, panel, scale);
  };
  position();
  window.addEventListener('resize', position);
  window.addEventListener('scroll', position, true);
  onCleanup(() => {
    window.removeEventListener('resize', position);
    window.removeEventListener('scroll', position, true);
  });
}, { flush: 'post' });

function toggleDictMenu(): void {
  const next = !dictMenuOpen.value;
  if (next) syntaxMenuOpen.value = false;
  dictMenuOpen.value = next;
}

function toggleSyntaxMenu(): void {
  const next = !syntaxMenuOpen.value;
  if (next) dictMenuOpen.value = false;
  syntaxMenuOpen.value = next;
}

function openSyntaxMenuFromPill(): void {
  dictMenuOpen.value = false;
  syntaxMenuOpen.value = true;
}

function onGlobalPopoverDown(e: PointerEvent): void {
  const t = e.target as HTMLElement | null;
  if (t?.closest('#vcSelectMenu')) return;
  if (dictMenuOpen.value) {
    if (!dictMenuFloatingRef.value?.contains(t) && !dictMenuBtnRef.value?.contains(t)) {
      dictMenuOpen.value = false;
    }
  }
  if (syntaxMenuOpen.value) {
    if (!syntaxMenuFloatingRef.value?.contains(t) && !syntaxMenuBtnRef.value?.contains(t)) {
      syntaxMenuOpen.value = false;
    }
  }
}

function onSynthesisPageKeyDown(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return;
  if (liveTractPlayer.isActive()) {
    liveTractPlayer.stop();
    e.preventDefault();
    return;
  }
  if (firstUserSynthesisNoticeOpen.value) {
    closeFirstUserSynthesisNotice();
    e.preventDefault();
    return;
  }
  if (reconstructConfirmOpen.value) {
    reconstructConfirmOpen.value = false;
    e.preventDefault();
    return;
  }
  if (syntaxMenuOpen.value) {
    syntaxMenuOpen.value = false;
    e.preventDefault();
    return;
  }
  if (dictMenuOpen.value) {
    dictMenuOpen.value = false;
    e.preventDefault();
    return;
  }
  if (corpusDrawerOpen.value) {
    corpusDrawerOpen.value = false;
    corpusDragging.value = false;
    e.preventDefault();
  }
}

function blurToolbarButtonOnMouseClick(e: MouseEvent): void {
  if (e.detail <= 0) return;
  const btn = (e.target as HTMLElement | null)?.closest('button');
  if (btn && !btn.closest('.vc-sel, [role="dialog"], [role="menu"], dialog, .rt-phone-popover, .rt-poly-menu')) {
    btn.blur();
  }
}

// T-62: Play timeline selection using cached full buffer when ready, or referenceTrack + original speaker timbre
async function playTimelineSelection(range: { startSmp?: number; endSmp?: number; gain: number }): Promise<void> {
  const clip = activeClip.value;
  if (!clip) return;
  const intent = ++annotationPlaybackIntent;
  store.stopPlayback();

  const cachedRender = displayedAnnotationRender.value;
  if (hasSynthesizedRecording.value && cachedRender) {
    const startSmp = Math.max(cachedRender.start, range.startSmp ?? cachedRender.start);
    const endSmp = range.endSmp ?? (cachedRender.start + Math.round(cachedRender.buffer.duration * SAMPLE_RATE_HZ));
    const offsetSeconds = Math.max(0, (startSmp - cachedRender.start) / SAMPLE_RATE_HZ);
    const durationSeconds = Math.min(cachedRender.buffer.duration, Math.max(0, (endSmp - cachedRender.start) / SAMPLE_RATE_HZ)) - offsetSeconds;
    if (durationSeconds > 0.005) {
      maybeShowFirstUserSynthesisNotice();
      await store.playAudioBuffer(cachedRender.buffer, {
        gain: range.gain,
        offsetSeconds,
        durationSeconds,
        playheadStartSmp: startSmp,
        voiceAutoGain: synthesisGainMode.value === 'peak',
      });
      return;
    }
  }

  const source = returnSource.value;

  const effectiveSpkWav = resolveEffectiveSpeakerWav(source);
  const buf = await synthesizeClipBySentences(
    store,
    clip,
    {
      annotation: true,
      mode: annotationRenderMode.value,
      startSmp: range.startSmp,
      endSmp: range.endSmp,
      cacheWaveform: false,
      speakerWavBase64: effectiveSpkWav,
      ipaPoseSource: textPoseSource.value,
      streamPlay: {
        gain: range.gain,
        playheadStartSmp: range.startSmp ?? 0,
        voiceAutoGain: synthesisGainMode.value === 'peak',
        shouldStreamPlay: () => intent === annotationPlaybackIntent,
      },
      referenceTrack: referenceForClip(store.project.value, clip, store.annotationTractFrames.value),
    },
    () => intent === annotationPlaybackIntent && activeClip.value?.id === clip.id,
  );
  if (buf && intent === annotationPlaybackIntent) {
    maybeShowFirstUserSynthesisNotice();
    if (!store.consumeStreamPlayed(buf)) {
      await store.playAudioBuffer(buf, {
        gain: range.gain,
        playheadStartSmp: range.startSmp ?? 0,
        voiceAutoGain: synthesisGainMode.value === 'peak',
      });
    }
  }
}

// T-63: Synchronized audio/trajectory cut & leading/trailing silence trim with atomic localEdit Ctrl+Z undo/redo
interface CutAuxSnapshot {
  recording: typeof loadedAnnotationRecording.value;
  source: typeof annotationSource.value;
  tractFrames: AnnotationTractFrame[];
  playbackSource: 'recording' | 'edited' | 'synthesis';
  audioBuffer: AudioBuffer | null;
  editedAudio: AudioBuffer | null;
}

function captureCutAuxSnapshot(): CutAuxSnapshot {
  return {
    recording: loadedAnnotationRecording.value
      ? {
          ...loadedAnnotationRecording.value,
          uploadedTextGrid: loadedAnnotationRecording.value.uploadedTextGrid
            ? JSON.parse(JSON.stringify(loadedAnnotationRecording.value.uploadedTextGrid))
            : null,
        }
      : null,
    source: annotationSource.value ? JSON.parse(JSON.stringify(annotationSource.value)) : null,
    tractFrames: store.annotationTractFrames.value.map((f) => ({ u: f.u, params: [...f.params] })),
    playbackSource: annotationPlaybackSource.value,
    audioBuffer: store.annotationAudioBuffer.value,
    editedAudio: store.editedAnnotationAudio.value,
  };
}

function applyCutAuxSnapshot(snap: CutAuxSnapshot): void {
  annotationPlaybackIntent++;
  store.stopPlayback();
  loadedAnnotationRecording.value = snap.recording;
  setAnnotationSource(snap.source);
  store.annotationTractFrames.value = snap.tractFrames;
  store.editedAnnotationAudio.value = snap.editedAudio;
  annotationPlaybackSource.value = snap.playbackSource;
  store.annotationAudioBuffer.value = snap.audioBuffer;
  store.lastAudioBuffer.value = snap.audioBuffer;
  store.annotationAudioOffsetSmp.value = 0;
}

function performExciseSmpRange(cutStartSmp: number, cutEndSmp: number, label: string): boolean {
  const clip = activeClip.value;
  if (!clip) return false;
  const c0 = Math.max(0, Math.round(cutStartSmp));
  const c1 = Math.max(c0, Math.round(cutEndSmp));
  if (c1 - c0 < msToSamples(15)) {
    store.pushToast('剪切区间至少需 15 ms', 'info');
    return false;
  }
  annotationPlaybackIntent++;
  store.stopPlayback();
  const beforeAux = captureCutAuxSnapshot();

  const excised = exciseClipAndControlsRange(
    store.project.value,
    clip.id,
    c0,
    c1,
    store.annotationTractFrames.value,
  );
  if (!excised) return false;

  const cutStartSec = c0 / SAMPLE_RATE_HZ;
  const cutEndSec = c1 / SAMPLE_RATE_HZ;

  let nextRecording = loadedAnnotationRecording.value;
  let nextActiveAudio: AudioBuffer | null = store.annotationAudioBuffer.value;

  if (nextRecording) {
    const nextRawAudio = exciseAudioBufferRange(nextRecording.rawAudio, cutStartSec, cutEndSec);
    const nextCleanAudio = nextRecording.cleanAudio
      ? exciseAudioBufferRange(nextRecording.cleanAudio, cutStartSec, cutEndSec)
      : undefined;
    if (synthesisGainMode.value === 'peak') {
      applyPeakAudioGain(nextRawAudio);
      if (nextCleanAudio) applyPeakAudioGain(nextCleanAudio);
    }
    const nextFile = audioBufferFile(nextRawAudio, nextRecording.raw.name.replace(/\.[^.]+$/, ''));
    const nextGrid = nextRecording.uploadedTextGrid
      ? exciseTextGridRange(nextRecording.uploadedTextGrid, cutStartSec, cutEndSec)
      : null;
    nextRecording = {
      ...nextRecording,
      raw: nextFile,
      rawAudio: nextRawAudio,
      cleanAudio: nextCleanAudio,
      uploadedTextGrid: nextGrid,
    };
    nextActiveAudio = nextRecording.denoised && nextCleanAudio ? nextCleanAudio : nextRawAudio;
  } else if (nextActiveAudio) {
    nextActiveAudio = exciseAudioBufferRange(nextActiveAudio, cutStartSec, cutEndSec);
    if (synthesisGainMode.value === 'peak') applyPeakAudioGain(nextActiveAudio);
  }

  let nextSource = annotationSource.value;
  if (nextSource && nextSource.projectId === store.project.value.id && nextSource.baseline.id === clip.id) {
    const { rows: slicedRows } = exciseM27TrajectoryRange(nextSource.rows ?? [], null, cutStartSec, cutEndSec);
    const slicedM33 = nextSource.m33Rows?.length
      ? exciseSeries50Hz(nextSource.m33Rows, cutStartSec, cutEndSec).map((r) => [...r])
      : undefined;
    const slicedM33F0 = nextSource.m33F0?.length ? exciseSeries50Hz(nextSource.m33F0, cutStartSec, cutEndSec) : undefined;
    const slicedM33Voiced = nextSource.m33Voiced?.length
      ? exciseSeries50Hz(nextSource.m33Voiced, cutStartSec, cutEndSec)
      : undefined;
    nextSource = {
      ...nextSource,
      baseline: JSON.parse(JSON.stringify(excised.nextClip)),
      controls: JSON.stringify(currentAnnotationControls(excised.nextProject)),
      rows: slicedRows.length ? slicedRows : nextSource.rows,
      m33Rows: slicedM33?.length ? slicedM33 : nextSource.m33Rows,
      m33F0: slicedM33F0?.length ? slicedM33F0 : nextSource.m33F0,
      m33Voiced: slicedM33Voiced?.length ? slicedM33Voiced : nextSource.m33Voiced,
    };
  }

  const afterAux: CutAuxSnapshot = {
    recording: nextRecording,
    source: nextSource,
    tractFrames: excised.nextTractFrames,
    playbackSource: nextRecording ? 'recording' : annotationPlaybackSource.value,
    audioBuffer: nextActiveAudio,
    editedAudio: null,
  };

  const res = store.executeCommand(
    {
      type: 'project.replace',
      label,
      payload: { project: excised.nextProject },
    },
    {
      localEdit: {
        undo: () => applyCutAuxSnapshot(beforeAux),
        redo: () => applyCutAuxSnapshot(afterAux),
      },
    },
  );
  if (!res.ok) return false;

  applyCutAuxSnapshot(afterAux);
  store.playheadSmp.value = Math.min(excised.nextClip.end_smp, c0);
  const firstSid = excised.nextClip.syllable_order[0] ?? '';
  store.selectedSyllableId.value = firstSid;
  const firstSeg = excised.nextClip.syllables[firstSid]?.segments[0];
  store.selectedPhonemeIds.value = firstSeg ? [firstSeg.id] : [];
  return true;
}

function onTimelineCutRange(payload: { startSmp: number; endSmp: number }): void {
  const ms = Math.round(samplesToMs(payload.endSmp - payload.startSmp));
  if (performExciseSmpRange(payload.startSmp, payload.endSmp, `剪切区间 (${ms} ms)`)) {
    store.pushToast(`已剪切删除 ${ms} ms 区间（可按 Ctrl+Z 撤销）`, 'success', 2600);
  }
}

function onTimelineTrimSilence(): void {
  const clip = activeClip.value;
  const audio = loadedAnnotationRecording.value
    ? (loadedAnnotationRecording.value.denoised && loadedAnnotationRecording.value.cleanAudio
        ? loadedAnnotationRecording.value.cleanAudio
        : loadedAnnotationRecording.value.rawAudio)
    : store.annotationAudioBuffer.value;
  const bounds = detectLeadingTrailingSilence({
    audioBuffer: audio,
    clip,
    grid: loadedAnnotationRecording.value?.uploadedTextGrid ?? null,
  });
  if (!bounds) {
    store.pushToast('未检测到超过 45 ms 的首尾可裁剪静音段', 'info', 2400);
    return;
  }
  annotationPlaybackIntent++;
  store.stopPlayback();
  const beforeAux = captureCutAuxSnapshot();
  let workingProject = store.project.value;
  let workingFrames = store.annotationTractFrames.value;
  let workingRawAudio = loadedAnnotationRecording.value?.rawAudio ?? null;
  let workingCleanAudio = loadedAnnotationRecording.value?.cleanAudio;
  let workingActiveAudio = store.annotationAudioBuffer.value;
  let workingGrid = loadedAnnotationRecording.value?.uploadedTextGrid ?? null;
  let workingRows = annotationSource.value?.rows ?? [];
  let workingM33Rows = annotationSource.value?.m33Rows ?? [];
  let workingM33F0 = annotationSource.value?.m33F0 ?? [];
  let workingM33Voiced = annotationSource.value?.m33Voiced ?? [];

  if (bounds.trailRemovedMs > 0 && clip) {
    const trailStartSec = bounds.keepEndSmp / SAMPLE_RATE_HZ;
    const trailEndSec = bounds.totalSmp / SAMPLE_RATE_HZ;
    const step1 = exciseClipAndControlsRange(workingProject, clip.id, bounds.keepEndSmp, bounds.totalSmp, workingFrames);
    if (step1) {
      workingProject = step1.nextProject;
      workingFrames = step1.nextTractFrames;
    }
    if (workingRawAudio) workingRawAudio = exciseAudioBufferRange(workingRawAudio, trailStartSec, trailEndSec);
    if (workingCleanAudio) workingCleanAudio = exciseAudioBufferRange(workingCleanAudio, trailStartSec, trailEndSec);
    if (!loadedAnnotationRecording.value && workingActiveAudio) {
      workingActiveAudio = exciseAudioBufferRange(workingActiveAudio, trailStartSec, trailEndSec);
    }
    if (workingGrid) workingGrid = exciseTextGridRange(workingGrid, trailStartSec, trailEndSec);
    if (workingRows.length) {
      workingRows = exciseM27TrajectoryRange(workingRows, null, trailStartSec, trailEndSec).rows;
    }
    if (workingM33Rows.length) {
      workingM33Rows = exciseSeries50Hz(workingM33Rows, trailStartSec, trailEndSec).map((r) => [...r]);
    }
    if (workingM33F0.length) {
      workingM33F0 = exciseSeries50Hz(workingM33F0, trailStartSec, trailEndSec);
    }
    if (workingM33Voiced.length) {
      workingM33Voiced = exciseSeries50Hz(workingM33Voiced, trailStartSec, trailEndSec);
    }
  }

  if (bounds.leadRemovedMs > 0 && clip) {
    const leadEndSec = bounds.keepStartSmp / SAMPLE_RATE_HZ;
    const step2 = exciseClipAndControlsRange(workingProject, clip.id, 0, bounds.keepStartSmp, workingFrames);
    if (step2) {
      workingProject = step2.nextProject;
      workingFrames = step2.nextTractFrames;
    }
    if (workingRawAudio) workingRawAudio = exciseAudioBufferRange(workingRawAudio, 0, leadEndSec);
    if (workingCleanAudio) workingCleanAudio = exciseAudioBufferRange(workingCleanAudio, 0, leadEndSec);
    if (!loadedAnnotationRecording.value && workingActiveAudio) {
      workingActiveAudio = exciseAudioBufferRange(workingActiveAudio, 0, leadEndSec);
    }
    if (workingGrid) workingGrid = exciseTextGridRange(workingGrid, 0, leadEndSec);
    if (workingRows.length) {
      workingRows = exciseM27TrajectoryRange(workingRows, null, 0, leadEndSec).rows;
    }
    if (workingM33Rows.length) {
      workingM33Rows = exciseSeries50Hz(workingM33Rows, 0, leadEndSec).map((r) => [...r]);
    }
    if (workingM33F0.length) {
      workingM33F0 = exciseSeries50Hz(workingM33F0, 0, leadEndSec);
    }
    if (workingM33Voiced.length) {
      workingM33Voiced = exciseSeries50Hz(workingM33Voiced, 0, leadEndSec);
    }
  }

  let nextRecording = loadedAnnotationRecording.value;
  if (nextRecording && workingRawAudio) {
    if (synthesisGainMode.value === 'peak') {
      applyPeakAudioGain(workingRawAudio);
      if (workingCleanAudio) applyPeakAudioGain(workingCleanAudio);
    }
    const nextFile = audioBufferFile(workingRawAudio, nextRecording.raw.name.replace(/\.[^.]+$/, ''));
    nextRecording = {
      ...nextRecording,
      raw: nextFile,
      rawAudio: workingRawAudio,
      cleanAudio: workingCleanAudio,
      uploadedTextGrid: workingGrid,
    };
    workingActiveAudio = nextRecording.denoised && workingCleanAudio ? workingCleanAudio : workingRawAudio;
  } else if (workingActiveAudio && synthesisGainMode.value === 'peak') {
    applyPeakAudioGain(workingActiveAudio);
  }

  let nextSource = annotationSource.value;
  if (nextSource && clip && nextSource.projectId === store.project.value.id && nextSource.baseline.id === clip.id) {
    const finalClip = workingProject.clips[clip.id];
    nextSource = {
      ...nextSource,
      baseline: JSON.parse(JSON.stringify(finalClip)),
      controls: JSON.stringify(currentAnnotationControls(workingProject)),
      rows: workingRows.length ? workingRows : nextSource.rows,
      m33Rows: workingM33Rows.length ? workingM33Rows : nextSource.m33Rows,
      m33F0: workingM33F0.length ? workingM33F0 : nextSource.m33F0,
      m33Voiced: workingM33Voiced.length ? workingM33Voiced : nextSource.m33Voiced,
    };
  }

  const afterAux: CutAuxSnapshot = {
    recording: nextRecording,
    source: nextSource,
    tractFrames: workingFrames,
    playbackSource: nextRecording ? 'recording' : annotationPlaybackSource.value,
    audioBuffer: workingActiveAudio,
    editedAudio: null,
  };

  const label = `裁剪首尾静音 (首 ${bounds.leadRemovedMs} ms / 尾 ${bounds.trailRemovedMs} ms)`;
  const res = store.executeCommand(
    {
      type: 'project.replace',
      label,
      payload: { project: workingProject },
    },
    {
      localEdit: {
        undo: () => applyCutAuxSnapshot(beforeAux),
        redo: () => applyCutAuxSnapshot(afterAux),
      },
    },
  );
  if (!res.ok) return;

  applyCutAuxSnapshot(afterAux);
  store.playheadSmp.value = 0;
  store.pushToast(
    `已裁剪首部 ${bounds.leadRemovedMs} ms、尾部 ${bounds.trailRemovedMs} ms 静音（Ctrl+Z 可撤销）`,
    'success',
    2800,
  );
}

function openAnnotationInArranger(points?: { t_smp: number; f0_hz: number }[]): void {
  const clip = activeClip.value;
  if (!clip?.syllable_order.length) {
    store.pushToast('请先载入音节标注或编译文字', 'info');
    return;
  }
  const earlier = pendingPianoPitch.value;
  const projectId = store.project.value.id;
  if (!points) {
    pendingPianoPitch.value = null;
  } else {
    const samePitch = earlier && earlier.projectId === projectId && earlier.clipId === clip.id
      && earlier.startSmp === clip.start_smp && earlier.endSmp === clip.end_smp && earlier.points.length === points.length
      && points.every(({ t_smp, f0_hz }, i) => t_smp === earlier.points[i].t_smp && f0_hz === earlier.points[i].f0_hz);
    if (!samePitch) pendingPianoPitch.value = { projectId, clipId: clip.id, startSmp: clip.start_smp, endSmp: clip.end_smp, points };
  }
  arrangerSource.value = clip.id;
  arrangerStageOrigin.value = returnSource.value?.origin ?? null;
  arrangerStageTarget.value = returnSource.value?.target ?? null;
  store.studioTab.value = 'arranger';
  store.setWorkspace('studio');
}

function buildClipTextGridForHandoff(clip: Clip, durationSmp: number): TextGridDocument | undefined {
  if (!clip.syllable_order.length) return undefined;
  const clipStart = clip.start_smp ?? 0;
  const xmax = Math.max(0.02, Math.max(durationSmp, clip.end_smp - clipStart) / SAMPLE_RATE_HZ);
  const toSec = (smp: number) => Math.max(0, Math.min(xmax, (smp - clipStart) / SAMPLE_RATE_HZ));
  const buildIntervals = (spans: Array<{ xmin: number; xmax: number; text: string }>) => {
    const out: Array<{ xmin: number; xmax: number; text: string }> = [];
    let cursor = 0;
    for (const sp of spans) {
      const a = Math.max(cursor, sp.xmin);
      const b = Math.max(a, sp.xmax);
      if (a > cursor + 1e-5) out.push({ xmin: cursor, xmax: a, text: '' });
      if (b > a + 1e-5) {
        out.push({ xmin: a, xmax: b, text: sp.text });
        cursor = b;
      }
    }
    if (xmax > cursor + 1e-5) out.push({ xmin: cursor, xmax, text: '' });
    return out;
  };
  const sylSpans: Array<{ xmin: number; xmax: number; text: string }> = [];
  const phoneSpans: Array<{ xmin: number; xmax: number; text: string }> = [];
  for (const sid of clip.syllable_order) {
    const syl = clip.syllables[sid];
    if (!syl) continue;
    sylSpans.push({ xmin: toSec(syl.start_smp), xmax: toSec(syl.end_smp), text: syl.text || syl.ipa.join('') });
    for (const seg of syl.segments) {
      phoneSpans.push({ xmin: toSec(seg.start_smp), xmax: toSec(seg.end_smp), text: seg.ipa === 'sil' ? '' : seg.ipa });
    }
  }
  return {
    xmin: 0,
    xmax,
    tiers: [
      { kind: 'IntervalTier', name: 'syllables', xmin: 0, xmax, intervals: buildIntervals(sylSpans) },
      { kind: 'IntervalTier', name: 'phones', xmin: 0, xmax, intervals: buildIntervals(phoneSpans) },
    ],
  };
}

async function sendAnnotationAudio(target: AudioDestination): Promise<void> {
  const clip = activeClip.value;
  if (!clip || sendingAudio.value) return;
  const source = returnSource.value;
  const controls = currentAnnotationControls(store.project.value);
  const spans = source ? changedAudioSpans(source.baseline, clip, source.controls !== JSON.stringify(controls)) : 'whole';
  sendingAudio.value = true;
  try {
    const recording = loadedAnnotationRecording.value;
    const original = recording?.denoised ? recording.cleanAudio : recording?.rawAudio;
    const changed = spans === 'whole' || spans.length > 0;
    const chosenEdited = annotationPlaybackSource.value === 'edited' && Boolean(store.editedAnnotationAudio.value);
    const chosenRecording = annotationPlaybackSource.value === 'recording' && Boolean(original);
    const chosenSynthesis = annotationPlaybackSource.value === 'synthesis';
    const preserveRecording = (chosenEdited || chosenRecording) && Boolean(source) && !changed;
    let buffer: AudioBuffer | null = chosenEdited
      ? store.editedAnnotationAudio.value
      : chosenRecording
        ? (original ?? null)
        : null;
    let synthesis: SynthesisInfo | undefined;
    if (!buffer && original && !source && !chosenSynthesis) buffer = store.editedAnnotationAudio.value ?? original;
    if (!buffer) {
      const rendered = await renderCurrentAnnotation();
      if (!rendered || clip !== activeClip.value) return;
      if (original && spans !== 'whole' && !chosenSynthesis) {
        buffer = await replaceRenderedSpans(original, rendered.buffer, spans, clip.start_smp);
        if (synthesisGainMode.value === 'peak') applyPeakAudioGain(buffer);
      } else {
        buffer = rendered.buffer;
        synthesis = rendered.provenance;
      }
    }
    if (clip !== activeClip.value) return;
    const duration = Math.round(buffer.duration * SAMPLE_RATE_HZ);
    const sourceFrames = store.annotationTractFrames.value;
    const phones = allSegmentsFlat.value.map(({ seg }) => seg);
    const renderedFrames = phones.filter(seg => seg.params?.length === 19)
      .map(seg => ({ u: (seg.start_smp - clip.start_smp) / duration, params: [...seg.params!] }));
    const editedIds = new Set(collectEditedReferencePhoneIds(clip, source?.baseline));
    const changedPhones = phones.filter(phone => phone.params && editedIds.has(phone.id));
    const frames = synthesis?.tractFrames ?? (sourceFrames.length ? sourceFrames.map(frame => {
      const sample = clip.start_smp + Math.floor(frame.u * duration);
      const phone = changedPhones.find(seg => sample >= seg.start_smp && sample < seg.end_smp);
      return phone?.params ? { ...frame, params: [...phone.params] } : frame;
    }) : renderedFrames);
    const label = clip.source?.lyrics?.slice(0, 25) || recording?.raw.name.replace(/\.wav$/i,'') || '标注音频';
    const isMixerTarget = target === 'mixer' || target === 'mixerA' || target === 'mixerB';
    const textGridForTarget = isMixerTarget
      ? (recording?.uploadedTextGrid ?? buildClipTextGridForHandoff(clip, duration))
      : undefined;
    const alignmentTextForTarget = isMixerTarget
      ? (g2pText.value.trim() || clip.source?.lyrics?.trim() || undefined)
      : undefined;
    sendWorkspaceAudio(target, {
      file: audioBufferFile(buffer, label),
      label,
      clip: { ...clip, annotation_controls: controls },
      frames,
      textGrid: textGridForTarget,
      alignmentText: alignmentTextForTarget,
      m27RowsPa: synthesis?.m27RowsPa ?? (preserveRecording ? source?.rows : undefined),
      m33Rows: !synthesis && preserveRecording ? source?.m33Rows : undefined,
      m33F0: !synthesis && preserveRecording ? source?.m33F0 : undefined,
      m33Voiced: !synthesis && preserveRecording ? source?.m33Voiced : undefined,
      sourceKind: chosenSynthesis ? 'ipa-synth' : 'audio-reconstruct',
      stageOrigin: target === 'studio' ? source?.origin : undefined,
      stageAudioTrack: target === 'studio' ? source?.target : undefined,
    });
  } catch (error) {
    store.pushToast(error instanceof Error ? error.message : '无法发送标注音频', 'warning');
  } finally {
    sendingAudio.value = false;
  }
}

const hasKanaPlaceholders = computed(() => Object.values(activeClip.value?.syllables ?? {}).some(needsKanaReading));
async function convertLegacyKana() {
  const clip = activeClip.value;
  if (!clip) return;
  try {
    const result = await resolveKanaPhones(clip, speakerModel.value);
    if (clip !== activeClip.value || result === clip) return;
    store.executeCommand({ type: 'clip.edit', label: '日语假名转 IPA', payload: { clip: result } });
    const selected = result.syllables[store.selectedSyllableId.value]?.segments[0];
    store.selectedPhonemeIds.value = selected ? [selected.id] : [];
  } catch (error) { store.pushToast(error instanceof Error ? error.message : '日语读音解析失败', 'warning'); }
}

async function receiveAnnotationAudio(): Promise<void> {
  const incoming = takeWorkspaceAudio('annotation');
  if (!incoming) return;
  const active = activeClip.value;
  try {
    const decoded = await decodeRecording(incoming.file);
    if (active !== activeClip.value) return;
    const clip: Clip = incoming.clip ? await resolveKanaPhones(incoming.clip, speakerModel.value) : {
      kind: 'audio' as const,
      id: store.activeClipId.value,
      start_smp: 0,
      end_smp: Math.round(decoded.duration * SAMPLE_RATE_HZ),
      syllable_order: [],
      syllables: {},
    };
    if (active !== activeClip.value) return;
    const track = (incoming.frames ?? []).filter((frame) => Number.isFinite(frame.u)
      && frame.params.length === 19 && frame.params.every(Number.isFinite)).sort((a, b) => a.u - b.u);
    const next: Clip = {
      ...(incoming.stageOrigin && incoming.clip ? clip : withImportedTractFrames(clip, track)),
      id: incoming.stageOrigin ? 'annotation_' + crypto.randomUUID() : store.activeClipId.value,
      voice_id: clip.voice_id ?? store.activeVoiceId.value,
      variants: ['original', 'synth'],
      active_variant: 'original',
    };
    const cmds: WorkbenchCommand[] = [
      {
        type: 'clip.edit',
        label: `载入 ${incoming.label ?? incoming.file.name}`,
        payload: { clip: next, resetAnnotation: !incoming.stageOrigin, switchAnnotation: !!incoming.stageOrigin },
      },
    ];
    const incomingPins = incoming.f0Pins?.length
      ? incoming.f0Pins
      : incoming.clip?.annotation_controls?.f0_pins;
    if (incomingPins?.length) {
      for (const pin of incomingPins) {
        if (pin.points.length >= 2) {
          cmds.push({
            type: 'f0.draw',
            payload: {
              id: pin.id || `explore-${next.id}`,
              points: pin.points.map((pt) => ({ t_smp: Math.round(pt.t_smp), f0_hz: pt.f0_hz })),
            },
          });
        }
      }
    } else if (!incoming.stageOrigin && incoming.m27RowsPa && incoming.m27RowsPa.length >= 2) {
      const maxSmp = Math.max(msToSamples(60), next.end_smp);
      const validF0Pts = extractValidM27F0Points(incoming.m27RowsPa, maxSmp);
      if (validF0Pts.length >= 2) {
        cmds.push({
          type: 'f0.draw',
          payload: {
            id: `m27-${next.id}`,
            points: validF0Pts,
          },
        });
      }
    }
    const incomingAnchors = incoming.phonationAnchors?.length
      ? incoming.phonationAnchors
      : Object.values(incoming.clip?.annotation_controls?.phonation_anchors ?? {});
    if (incomingAnchors.length > 0) {
      cmds.push({
        type: 'phonation.set_anchors',
        payload: { anchors: incomingAnchors },
      });
    }
    const result = store.executeCommand(
      cmds.length === 1
        ? cmds[0]
        : { type: 'batch', label: `载入 ${incoming.label ?? incoming.file.name}`, payload: { commands: cmds } },
    );
    if (!result.ok) return;
    store.activeClipId.value = next.id;
    let resolvedSpkB64 = incoming.speakerWavBase64;
    if (!resolvedSpkB64 && incoming.sourceKind === 'audio-reconstruct') {
      try {
        resolvedSpkB64 = await blobToBase64(incoming.file);
      } catch {
        resolvedSpkB64 = undefined;
      }
    }
    setAnnotationSource({
      projectId: store.project.value.id, baseline: JSON.parse(JSON.stringify(next)),
      controls: JSON.stringify(currentAnnotationControls(store.project.value)),
      origin: incoming.stageOrigin, target: incoming.stageAudioTrack, rows: incoming.m27RowsPa,
      m33Rows: incoming.m33Rows,
      m33F0: incoming.m33F0,
      m33Voiced: incoming.m33Voiced,
      speakerWavBase64: resolvedSpkB64,
    });
    store.clearAnnotationAudio();
    firstUserSynthesisNoticeTracker.clearPending();
    loadedBuiltinCorpusName.value = null;
    activeDictionaryEntryTarget.value = null;
    saveEntryWordDraft.value = '';
    store.annotationTractFrames.value = track;
    loadedAnnotationRecording.value = {
      raw: incoming.file,
      rawAudio: decoded,
      denoised: false,
      uploadedTextGrid: incoming.textGrid ?? null,
      uploadedTextGridName: incoming.textGrid ? `${incoming.label ?? incoming.file.name}.TextGrid` : undefined,
    };
    showRecordingVersion(false);
    const focus = Math.max(0, Math.min(next.end_smp - 1, incoming.annotationFocusSmp ?? 0));
    const syllableId = next.syllable_order.find(id => {
      const syllable = next.syllables[id];
      return syllable.start_smp <= focus && focus < syllable.end_smp;
    }) ?? next.syllable_order[0] ?? '';
    store.selectedSyllableId.value = syllableId;
    const segments = next.syllables[syllableId]?.segments ?? [];
    const segment = segments.find(item => item.start_smp <= focus && focus < item.end_smp) ?? segments[0];
    store.selectedPhonemeIds.value = segment ? [segment.id] : [];
    store.playheadSmp.value = focus;
    g2pText.value = incoming.clip?.source?.lyrics ?? clip.syllable_order.map(id => clip.syllables[id].text).join('');
    const transferId = `transfer_${Date.now()}`;
    corpusDragFileRegistry.set(transferId, incoming.file);
    localFiles.value = [{
      id: transferId, name: incoming.file.name, relativePath: incoming.file.name, ext: 'wav',
      sizeKb: Math.max(1, Math.round(incoming.file.size / 1024)), file: incoming.file,
    }, ...localFiles.value.filter(f => f.relativePath !== incoming.file.name)];
    store.pushToast(`已载入 ${incoming.label ?? incoming.file.name}`, 'success');
  } catch {
    store.pushToast('无法解码发送到标注工作台的音频', 'warning');
  }
}

const onboardingStore = useOnboardingStore();
const MAIN_TOUR_VOQS_DEMO = '今天天气真好。What a gorgeous day! 今日はいい天気ですね。 [ˈnɔ˞məl ˈvɔɪs. {F fɔlˈsɛtʰoʊ F}. {W ˈwɪspʰəɹʷi W}]';
let mainTourUnmounted = false;

async function handleMainTourAction(e: Event): Promise<void> {
  const detail = (e as CustomEvent<{ actionId?: string; done?: (ok?: boolean) => void }>).detail;
  if (detail?.actionId === 'main-open-corpus-drawer') {
    await loadBuiltinCorpusSamples();
    if (!mainTourUnmounted && onboardingStore.isActive.value && onboardingStore.currentStep.value?.id === 'main-files') {
      corpusDrawerOpen.value = true;
    }
    detail?.done?.(true);
    return;
  }
  if (detail?.actionId === 'main-close-corpus-drawer') {
    corpusDrawerOpen.value = false;
    corpusDragging.value = false;
    detail?.done?.(true);
    return;
  }
  if (detail?.actionId === 'main-toggle-corpus-drawer') {
    if (!corpusDrawerOpen.value) await loadBuiltinCorpusSamples();
    corpusDrawerOpen.value = !corpusDrawerOpen.value;
    if (!corpusDrawerOpen.value) corpusDragging.value = false;
    detail?.done?.(true);
    return;
  }
  if (detail?.actionId === 'main-load-builtin-corpus') {
    const files = await loadBuiltinCorpusSamples();
    if (mainTourUnmounted || !files.length) {
      detail?.done?.(false);
      return;
    }
    await loadFilesOntoTimeline([files[0]]);
    corpusDrawerOpen.value = false;
    corpusDragging.value = false;
    store.pushToast(`已载入内置示例语料 ${files[0].name}，下一步可直接点击播放合成试听`, 'success', 3200);
    detail?.done?.(true);
    return;
  }
  if (detail?.actionId === 'main-play-corpus-demo') {
    try {
      if (store.isPlaying.value) store.stopPlayback();
      const files = await loadBuiltinCorpusSamples();
      const firstBuiltin = files[0];
      const alreadyLoadedBuiltin =
        Boolean(firstBuiltin) &&
        Boolean(activeClip.value?.syllable_order.length) &&
        (loadedBuiltinCorpusName.value === firstBuiltin.name ||
          loadedAnnotationRecording.value?.raw.name === firstBuiltin.name);
      if (!alreadyLoadedBuiltin) {
        if (mainTourUnmounted || !firstBuiltin) {
          detail?.done?.(false);
          return;
        }
        await loadFilesOntoTimeline([firstBuiltin]);
      }
      if (mainTourUnmounted) {
        detail?.done?.(false);
        return;
      }
      corpusDrawerOpen.value = false;
      corpusDragging.value = false;
      annotationPlaybackSource.value = 'synthesis';
      store.playheadSmp.value = activeClip.value?.start_smp ?? 0;
      await nextTick();
      await toggleTransportPlay();
      store.pushToast('正在合成并试听内置示例语料', 'success', 2800);
      detail?.done?.(true);
    } catch (err) {
      if (!mainTourUnmounted) {
        store.pushToast(err instanceof Error ? err.message : '示例语料试听失败', 'warning', 3200);
      }
      detail?.done?.(false);
    }
    return;
  }
  if (detail?.actionId === 'main-toggle-tract-params') {
    corpusDrawerOpen.value = false;
    tractParamsOpen.value = !tractParamsOpen.value;
    detail?.done?.(true);
    return;
  }
  if (detail?.actionId !== 'main-compile-voqs-demo') return;
  try {
    if (store.isPlaying.value) store.stopPlayback();
    if (selectedDictionary.value) {
      g2pStandard.value = dictionaryPrefs.value.zhStandard;
    }
    g2pText.value = MAIN_TOUR_VOQS_DEMO;
    annotationPlaybackSource.value = 'synthesis';
    await nextTick();
    await compileG2pToTrack();
    if (mainTourUnmounted) {
      detail?.done?.(false);
      return;
    }
    store.playheadSmp.value = activeClip.value?.start_smp ?? 0;
    await nextTick();
    await toggleTransportPlay();
    store.pushToast('已填入中英日与 IPA/VoQS 示例并开始分句合成试听', 'success', 3200);
    detail?.done?.(true);
  } catch (err) {
    if (!mainTourUnmounted) {
      store.pushToast(err instanceof Error ? err.message : '编译或合成示例失败，请确认本地引擎已就绪', 'warning', 3200);
    }
    detail?.done?.(false);
  }
}

async function consumePendingSynthesisText(): Promise<void> {
  const incoming = pendingSynthesisText.value;
  if (!incoming || !incoming.text.trim()) return;
  pendingSynthesisText.value = null;
  if (store.isPlaying.value) store.stopPlayback();
  if (selectedDictionary.value) {
    g2pStandard.value = dictionaryPrefs.value.zhStandard;
  }
  g2pText.value = incoming.text;
  annotationPlaybackSource.value = 'synthesis';
  await nextTick();
  runG2pReview();
  if (incoming.autoCompile !== false) {
    await compileG2pToTrack();
    if (!mainTourUnmounted) {
      store.playheadSmp.value = activeClip.value?.start_smp ?? 0;
    }
  }
}

async function consumePendingDictionaryEntry(): Promise<void> {
  const target = pendingDictionaryEntryHandoff.value;
  if (!target) return;
  pendingDictionaryEntryHandoff.value = null;
  if (store.isPlaying.value) store.stopPlayback();
  const clipId = store.activeClipId.value;
  const voiceId = store.activeVoiceId.value;
  const speaker = speakerModel.value;
  const fRef = store.project.value.voices[voiceId]?.f0_ref_hz ?? 165;
  const hasHandoffTiming = Boolean(target.auditionTiming);
  if (hasHandoffTiming) {
    suppressSpeechRateWatch = true;
    speechRate.value = DEFAULT_SPEECH_RATE_MULTIPLIER;
    void nextTick(() => {
      suppressSpeechRateWatch = false;
    });
  }
  const rateScale = target.auditionTiming
    ? 1 / Math.max(0.4, target.auditionTiming.speed)
    : speechRateToDurationScale(speechRate.value);
  const sequence = ++compileSequence;
  const stillCurrent = () => sequence === compileSequence && !mainTourUnmounted;
  compilingText.value = true;
  try {
    const dialectProfile =
      target.dialectProfile ??
      (target.sourceKind === 'dialect' || target.sourceKind === 'preset'
        ? resolveDialectProfileById(target.sourceId)
        : undefined);
    const fragment = await buildDictionaryEntryCompiledData({
      sourceKind: target.sourceKind,
      row: {
        id: target.rowId,
        word: target.word,
        ipa: target.ipa,
        note: target.note,
        tone: target.tone,
        entry: target.entry,
        dialectEntry: target.dialectEntry,
      },
      mode: 'flow',
      dialectProfile,
      speaker,
      fRef,
      rateScale,
      poseSetId: selectedIpaPoseSetId.value,
      timing: target.auditionTiming,
    });
    if (!stillCurrent()) return;

    const clip: Clip = {
      id: clipId,
      kind: 'phrase',
      voice_id: voiceId,
      start_smp: 0,
      end_smp: fragment.totalSmp,
      variants: ['synth'],
      active_variant: 'synth',
      source: {
        lyrics: target.word,
        speech_rate: hasHandoffTiming ? DEFAULT_SPEECH_RATE_MULTIPLIER : speechRate.value,
        lang: clipLangForDictionarySource(target.sourceKind, target.entry?.language),
        transcription: target.sourceId,
      },
      syllable_order: fragment.syllableOrder,
      syllables: fragment.syllables,
    };

    const hasSavedPoses = Boolean(
      target.dialectEntry?.prosody || target.entry?.entryProsody || target.entry?.segmentPoses?.length,
    );
    if (!hasSavedPoses) {
      if (!await applyModelIpaPoses(clip, stillCurrent)) return;
    }

    const commands: WorkbenchCommand[] = [
      { type: 'clip.edit', payload: { clip, resetAnnotation: true } },
      ...fragment.f0Pins.map((pin) => ({
        type: 'f0.draw' as const,
        payload: { id: pin.id, points: pin.points },
      })),
      ...(fragment.voqsAnchors.length > 0
        ? [{ type: 'phonation.set_anchors' as const, payload: { anchors: fragment.voqsAnchors } }]
        : []),
    ];

    g2pText.value = target.word;
    saveEntryWordDraft.value = target.word;
    annotationPlaybackSource.value = 'synthesis';
    const res = store.applyProposal(commands, `载入词条「${target.word}」(${target.sourceName})`);
    if (res.ok) {
      speechTimingBaseSkeleton = null;
      lastSpeechTimingStamp = '';
      if (activeDictionaryEntryTarget.value) {
        activeDictionaryEntryTarget.value = {
          ...activeDictionaryEntryTarget.value,
          appliedRateScale: rateScale,
        };
      }
      completeTextCompile(
        clip,
        `已载入「${target.sourceName}」词条「${target.word}」，编辑后可直接存回词条`,
        { preserveEntryTarget: true },
      );
    }
  } catch (error) {
    if (stillCurrent()) {
      store.pushToast(error instanceof Error ? error.message : '载入词条失败', 'warning');
    }
  } finally {
    if (sequence === compileSequence) compilingText.value = false;
  }
}

watch(pendingSynthesisText, (val) => {
  if (val) void consumePendingSynthesisText();
});
watch(pendingDictionaryEntryHandoff, (val) => {
  if (val) void consumePendingDictionaryEntry();
});

onMounted(() => {
  mainTourUnmounted = false;
  document.addEventListener('pointerdown', onGlobalPopoverDown, true);
  window.addEventListener('keydown', onSynthesisPageKeyDown);
  window.addEventListener('vocalcut:annotation-play', toggleTransportPlay);
  window.addEventListener('vocalcut:tour-action', handleMainTourAction);
  void loadBuiltinCorpusSamples();
  void loadCorpusDirectory('restore');
  void receiveAnnotationAudio();
  void consumePendingSynthesisText();
  void consumePendingDictionaryEntry();
  setUserLexiconStorageErrorHandler((msg) => {
    if (!viewUnmounted) store.pushToast(msg, 'warning', 4000);
  });
  void loadCmu()
    .then((lex) => {
      if (viewUnmounted) return;
      cmuLexicon.value = lex;
      runG2pReview();
    })
    .catch(() => {
      if (!viewUnmounted) runG2pReview();
    });
  void preloadPtbIpaPresets(speakerModel.value);
  void loadDefaultIpaPoses();
  void loadSpeakerVowelReferences(speakerModel.value);
  if (!store.currentTractState.value) {
    void store.requestVtlPose();
  }
  schedulePhysicsCharts();
});

watchEffect(() => {
  const clip = activeClip.value ?? null;
  const recording = annotationPlaybackSource.value === 'recording' ? loadedAnnotationRecording.value : null;
  const edited = annotationPlaybackSource.value === 'edited' ? store.editedAnnotationAudio.value : null;
  const render = followingSynthesis.value ? displayedAnnotationRender.value : undefined;
  const audioBuffer =
    edited ?? (recording?.denoised ? recording.cleanAudio : undefined) ?? recording?.rawAudio ?? render?.buffer ?? null;
  publishPanelSnapshot('synthesis', {
    lyrics: g2pText.value,
    standardLabel: activeDictButtonLabel.value,
    clip,
    audioBuffer,
    startSmp: edited || recording ? store.annotationAudioOffsetSmp.value : render?.start ?? clip?.start_smp ?? 0,
    tractFrames: displayedTractFrames.value ?? [],
    m27RowsPa: render?.provenance?.m27RowsPa ?? returnSource.value?.rows,
  });
});

onBeforeUnmount(() => {
  viewUnmounted = true;
  reviewSequence++;
  ltcSelectSequence++;
  setUserLexiconStorageErrorHandler(null);
  mainTourUnmounted = true;
  document.removeEventListener('pointerdown', onGlobalPopoverDown, true);
  window.removeEventListener('keydown', onSynthesisPageKeyDown);
  corpusDirectoryTask?.abort();
  quickAuditionRequest?.abort();
  liveTractPlayer.stop();
  vowelRequest?.abort();
  trajectoryPrefetchAbort?.abort();
  vowelDragCleanup?.();
  crossPointerCleanup?.();
  window.cancelAnimationFrame(sectionFrameId);
  window.cancelAnimationFrame(sliderPoseFrameId);
  window.removeEventListener('vocalcut:annotation-play', toggleTransportPlay);
  window.removeEventListener('vocalcut:tour-action', handleMainTourAction);
  window.cancelAnimationFrame(quadFrameId);
  window.clearTimeout(vowelTrailTimer);
});
</script>

<template>
  <div class="rm-shell" @click="blurToolbarButtonOnMouseClick">
    <!-- Always-mounted hidden file pickers for top-bar Open File & Corpus Drawer -->
    <input
      ref="openFileInputRef"
      type="file"
      multiple
      accept=".wav,.mp3,.ogg,.flac,.m4a,.aac,.webm,.TextGrid,.textgrid,.vcproj,.json"
      class="hidden"
      @change="(e) => { const el = e.target as HTMLInputElement; if (el.files) void ingestFiles(el.files, { autoLoadDirect: true }); el.value = ''; }"
    />
    <input
      ref="fileInputRef"
      type="file"
      multiple
      accept=".wav,.mp3,.ogg,.flac,.m4a,.aac,.webm,.TextGrid,.textgrid,.vcproj,.json"
      class="hidden"
      @change="(e) => { const el = e.target as HTMLInputElement; if (el.files) void ingestFiles(el.files); el.value = ''; }"
    />
    <input
      ref="dirInputRef"
      type="file"
      webkitdirectory
      multiple
      class="hidden"
      @change="(e) => { const el = e.target as HTMLInputElement; if (el.files) void ingestFiles(el.files); el.value = ''; }"
    />

    <!-- Compact Global Workstation Subbar -->
    <div class="subbar rm-global-bar" data-tour="main-topbar">
      <div class="subbar-group rm-proj-summary">
        <div class="rm-file-tools" data-tour="main-file-tools">
          <button
            type="button"
            class="btn sm"
            title="选择本地音频、TextGrid 或 .vcproj 工程并直接载入时间轴"
            @click="openFileInputRef?.click()"
          >
            <IconSvg name="upload" :size="12" />
            <span>打开文件</span>
          </button>

          <button
            type="button"
            class="btn sm"
            data-tour="main-files"
            :class="{ active: corpusDrawerOpen }"
            :aria-expanded="corpusDrawerOpen"
            aria-controls="rm-corpus-drawer"
            title="展开或收起左侧语料目录抽屉（支持多级文件夹、检索、双击或拖拽上轨）"
            @click="corpusDrawerOpen = !corpusDrawerOpen"
          >
            <IconSvg name="folder-open" :size="12" />
            <span>语料目录</span>
            <span v-if="localFiles.length" class="mono rm-corpus-badge">{{ localFiles.length }}</span>
            <i
              v-if="corpusDirectoryNeedsPermission"
              class="rm-corpus-perm-dot"
              title="上次语料目录待授权恢复"
              aria-hidden="true"
            />
          </button>
        </div>

        <span class="tree-tag mono">{{ speakerModel }}</span>
        <span class="muted">{{ activeClip?.syllable_order.length ?? 0 }} 个音节</span>
        <span v-if="playheadScrubActive && activeClip" class="metric-chip" title="正在按时间轴播放头实时显示该帧舌位与声学特征（点击音素块或直接拖动声道控制点可切回编辑模式）">
          播放头 <strong class="mono">{{ (store.playheadSmp.value / SAMPLE_RATE_HZ).toFixed(2) }}s</strong>
          <strong v-if="playheadSegmentEntry && playheadSegmentEntry.seg.role !== 'rest' && playheadSegmentEntry.seg.ipa !== 'sil'" class="ipa notranslate" translate="no">[{{ playheadSegmentEntry.seg.ipa }}]</strong>
          <span v-else class="muted">静音</span>
        </span>
        <span v-else-if="primarySelectedEntry" class="metric-chip">
          当前音素 <strong class="ipa notranslate" translate="no">[{{ primarySelectedEntry.seg.ipa }}]</strong>
        </span>
      </div>

      <div style="margin-left: auto" class="subbar-group">
        <CustomSelect v-model="annotationRenderMode" :options="annotationModes" size="sm"
          aria-label="标注合成音源" class="rm-synth-sel"
          title="全局合成音源（与声道重建及工作室同步）：神经合成使用 JD2 几何，VTL 运行物理声管。" />
        <SpeakerReferenceSelect v-if="annotationRenderMode === 'neural'" class="rm-speaker-reference" />
        <span v-else class="muted" title="VTL 物理声管运行在本机 CPU">CPU</span>

        <SendAudioMenu
          :items="annotationSendItems"
          :disabled="sendingAudio"
          :busy="sendingAudio"
          busy-label="发送中…"
          size="sm"
          align="right"
          @select="onSelectAnnotationSend"
        />

        <button
          type="button"
          class="btn sm"
          title="查看导出格式与说明"
          @click="store.openExportModal('research')"
        >
          <IconSvg name="download" :size="12" />
          <span>导出</span>
        </button>

        <ModuleGuideButton module-id="main" size="sm" data-tour="main-guide-btn" />
      </div>
    </div>

    <!-- Main Workspace: 3-Column Bottom-Aligned Upper Deck + 100% Full-Width Lower Timeline -->
    <div class="rm-workspace-body">
      <!-- On-Demand Slide-Over Corpus Directory Drawer -->
      <div
        v-if="corpusDrawerOpen"
        class="rm-corpus-drawer-mask"
        :class="{ dragging: corpusDragging }"
        aria-hidden="true"
        @click="corpusDrawerOpen = false; corpusDragging = false"
      />
      <aside
        v-if="corpusDrawerOpen"
        id="rm-corpus-drawer"
        class="panel rm-corpus-drawer"
        :class="{ 'drop-active': dropActive }"
        role="region"
        aria-label="语料目录"
        @dragover="onCorpusDragOver"
        @dragleave="onCorpusDragLeave"
        @drop.prevent="onFileDrop"
      >
        <div class="p-head">
          <span>语料目录 <small v-if="localFiles.length" class="muted mono">({{ localFiles.length }})</small></span>
          <div class="rm-head-acts">
            <button type="button" class="btn xs" title="添加本地音频 / TextGrid / .vcproj 至语料目录" @click="fileInputRef?.click()">
              <IconSvg name="upload" :size="11" />
              <span>文件</span>
            </button>
            <button type="button" class="btn xs" title="添加多级语料文件夹至目录树"
              :disabled="corpusDirectoryLoading" @click="loadCorpusDirectory('pick')">
              <IconSvg name="folder" :size="11" />
              <span>目录</span>
            </button>
            <button v-if="localFiles.length || savedCorpusDirectory" type="button" class="btn xs icon-only"
              aria-label="清空语料目录" title="清空语料列表并忘记上次目录" @click="clearCorpusList">
              <IconSvg name="trash" :size="11" />
            </button>
            <button type="button" class="btn xs icon-only" aria-label="收起语料目录" title="收起语料目录 (Esc)"
              @click="corpusDrawerOpen = false; corpusDragging = false">
              <IconSvg name="close" :size="11" />
            </button>
          </div>
        </div>
        <div v-if="localFiles.length > 0" class="rm-corpus-search">
          <IconSvg name="search" :size="11" class="muted" />
          <input
            v-model="corpusSearch"
            type="text"
            class="inp rm-corpus-search-inp"
            placeholder="搜索文件名或子目录…"
            aria-label="搜索语料目录文件"
          />
          <button v-if="corpusSearch" type="button" class="btn xs icon-only" aria-label="清除搜索" @click="corpusSearch = ''">
            <IconSvg name="close" :size="10" />
          </button>
        </div>
        <div class="p-body rm-file-list">
          <div v-if="corpusDirectoryLoading" class="rm-drop-hint muted" role="status">正在读取语料目录…</div>
          <div v-else-if="corpusDirectoryNeedsPermission" class="rm-drop-hint">
            <p class="muted">允许访问「{{ savedCorpusDirectory?.name }}」后即可恢复上次的语料目录。</p>
            <button type="button" class="btn xs" @click="loadCorpusDirectory('authorize')">恢复上次目录</button>
          </div>
          <div v-else-if="!localFiles.length" class="rm-corpus-empty">
            <IconSvg name="folder-open" :size="28" />
            <strong>{{ dropActive ? '松开即可导入' : '拖放文件或文件夹到这里' }}</strong>
            <p class="muted">音频、TextGrid 或 .vcproj 工程</p>
            <div class="rm-corpus-empty-acts">
              <button type="button" class="btn sm" @click="fileInputRef?.click()">
                <IconSvg name="upload" :size="12" />添加文件
              </button>
              <button type="button" class="btn sm" :disabled="corpusDirectoryLoading" @click="loadCorpusDirectory('pick')">
                <IconSvg name="folder" :size="12" />打开目录
              </button>
            </div>
          </div>
          <div v-else class="rm-drop-hint muted">
            拖到下方时间轴或双击文件即可载入
          </div>
          <template v-for="row in visibleCorpusRows" :key="row.key">
            <button
              v-if="row.kind === 'folder'"
              type="button"
              class="rm-tree-folder"
              :style="{ paddingLeft: `${6 + row.depth * 13}px` }"
              @click="toggleCorpusFolder(row.path)"
            >
              <IconSvg :name="row.expanded ? 'chevron-down' : 'chevron-right'" :size="11" />
              <IconSvg name="folder" :size="13" />
              <span class="rm-file-name">{{ row.name }}</span>
              <span class="mono tree-tag">{{ row.childCount }}</span>
            </button>
            <div
              v-else-if="row.item"
              class="rm-file-row"
              :class="{ active: selectedCorpusId === row.item.id }"
              :style="{ paddingLeft: `${8 + row.depth * 13}px` }"
              draggable="true"
              role="button"
              tabindex="0"
              :title="`${row.item.relativePath} (${row.item.sizeKb} KB) · 拖拽至下方时间轴解码上轨（双击也可直接上轨）`"
              @dragstart="corpusDragging = true; onCorpusItemDragStart(row.item, $event)"
              @dragend="corpusDragging = false"
              @click="onCorpusRowClick(row.item)"
              @dblclick="onCorpusRowDblClick(row.item)"
              @keydown.enter="onCorpusRowDblClick(row.item)"
            >
              <IconSvg :name="row.item.ext === 'textgrid' ? 'layers' : row.item.ext === 'vcproj' ? 'file' : 'waveform'" :size="13" />
              <span class="rm-file-name">{{ row.item.name }}</span>
              <span class="mono tree-tag">{{ row.item.ext || 'file' }}</span>
            </div>
          </template>
        </div>
      </aside>

      <!-- Upper 3-Column Row (Strictly Bottom-Aligned: IPA Quick-Replace | Vocal Tract | 4-Panel Acoustics) -->
      <div class="rm-upper-row">
        <!-- Column 1: Full-Height IPA Quick-Replace Panel -->
        <aside class="panel rm-ipa-quick" data-tour="main-ipa-quick" :style="{ width: `${leftW}px` }">
          <div class="p-head">
            <span>音素替换</span>
            <button
              type="button"
              class="btn xs"
              title="展开 655 条目国际音标表 Plus"
              @click="store.researchTab.value = 'ipa'"
            >
              <span>完整音标表</span>
            </button>
          </div>
          <div class="rm-ipa-tabs">
            <div class="seg" role="group" aria-label="音素替换分类">
              <button
                type="button"
                :class="{ active: quickTab === 'vowel' }"
                :aria-pressed="quickTab === 'vowel'"
                @click="quickTab = 'vowel'"
              >
                元音
              </button>
              <button
                type="button"
                :class="{ active: quickTab === 'consonant' }"
                :aria-pressed="quickTab === 'consonant'"
                @click="quickTab = 'consonant'"
              >
                辅音
              </button>
              <button
                type="button"
                :class="{ active: quickTab === 'diacritic' }"
                :aria-pressed="quickTab === 'diacritic'"
                @click="quickTab = 'diacritic'"
              >
                附加符号
              </button>
              <button
                type="button"
                :class="{ active: quickTab === 'favorites' }"
                :aria-pressed="quickTab === 'favorites'"
                @click="quickTab = 'favorites'"
              >
                收藏
              </button>
            </div>
          </div>
          <div class="rm-ipa-grid" @mouseleave="hoveredQuickIpa = null">
            <span v-if="quickTab === 'favorites' && !filteredQuickIpa.length" class="rm-ipa-empty muted">可在完整音标表收藏此处支持的音标</span>
            <template v-for="group in quickGroups" :key="group.label">
              <div v-if="quickTab === 'consonant'" class="rm-manner">{{ group.label }}</div>
              <button
                v-for="it in group.items"
                :key="it.entryId ?? it.symbol"
                type="button"
                class="rm-ipa-cell ipa notranslate"
                translate="no"
                :class="{
                  active: quickSelectedKey === quickIpaKey(it.symbol),
                  preview: hoveredQuickIpa?.symbol === it.symbol && quickSelectedKey !== quickIpaKey(it.symbol),
                }"
                :title="quickIpaTitle(it)"
                @mouseenter="hoveredQuickIpa = it"
                @focus="hoveredQuickIpa = it"
                @blur="hoveredQuickIpa = null"
                @click="replaceSelectedWithIpa(it, $event)"
              >
                {{ it.display ?? it.symbol }}
              </button>
            </template>
          </div>
          <div class="rm-ipa-foot">
            <span
              class="rm-ipa-mode-tag"
              :class="{
                replace: !!hoveredQuickIpa,
                current: !hoveredQuickIpa && quickSelectedKey === quickIpaKey(displayQuickIpa.symbol),
              }"
            >
              {{
                displayQuickIpa.category === 'diacritic'
                  ? (primarySelectedEntry ? '叠加符号' : '复制符号')
                  : hoveredQuickIpa
                    ? (primarySelectedEntry ? '点击替换' : '复制符号')
                    : quickSelectedKey === quickIpaKey(displayQuickIpa.symbol)
                      ? '当前音素'
                      : '快速预览'
              }}
            </span>
            <span
              class="rm-ipa-desc"
              :title="quickIpaTitle(displayQuickIpa)"
            >
              <strong class="ipa notranslate" translate="no">[{{ displayQuickIpa.display ?? displayQuickIpa.symbol }}]</strong>
              {{ displayQuickIpa.nameZh }}
            </span>
            <button
              v-if="displayQuickIpa.category !== 'diacritic'"
              type="button"
              class="btn xs"
              :title="displayQuickIpa.category === 'vowel'
                ? `试听单元音 [${displayQuickIpa.symbol}]`
                : `试听 [a${displayQuickIpa.symbol}a]`"
              :aria-busy="quickAuditionBusy"
              :disabled="quickAuditionBusy"
              @click="auditionQuickIpa(displayQuickIpa)"
            >
              <IconSvg name="volume" :size="11" />
              <span>{{ displayQuickIpa.category === 'vowel' ? '/V/' : '/aCa/' }}</span>
            </button>
            <span v-if="displayedQuickSource" class="rm-ipa-source muted" role="status">{{ displayedQuickSource }}</span>
          </div>
        </aside>

        <SplitPane
          v-model="leftW"
          direction="vertical"
          :min="200"
          :max="360"
          :default-value="248"
          storage-key="research-left"
        />

        <!-- Columns 2 & 3 Pair: Vocal Tract Viewport (+ Plan A 19-D Side Drawer) | 4-Panel Acoustics -->
        <div ref="upperRightPairRef" class="rm-upper-right-pair">
          <!-- Column 2: 2D/3D Interactive Vocal Tract Viewport + On-Demand 19-D Parameters Drawer -->
          <div class="panel rm-tract-panel" data-tour="main-tract" :style="{ width: `${tractPaneW}px` }">
            <div class="p-head">
              <span>声道剖面</span>
              <div class="rm-head-acts">
                <button v-if="displayedTractFrames?.length" type="button" class="btn xs"
                  :class="{ active: followImportedTract }" :aria-pressed="followImportedTract"
                  title="按播放头查看当前音源的声道轨迹"
                  @click="followImportedTract = !followImportedTract">{{ followingSynthesis ? '合成轨迹' : '录音轨迹' }}</button>
                <span v-if="SPEAKER_OPTIONS.length <= 1" class="tree-tag mono" title="VTL 说话人解剖模型">
                  {{ speakerModel }}
                </span>
                <CustomSelect
                  v-else
                  v-model="speakerModel"
                  :options="SPEAKER_OPTIONS"
                  size="xs"
                  title="VTL 说话人解剖模型"
                  class="rm-spk-sel"
                />
                <button type="button" class="btn xs" :class="{ active: showLabels }" @click="showLabels = !showLabels">
                  器官标注
                </button>
                <button type="button" class="btn xs" :class="{ active: showTractGrid }" @click="showTractGrid = !showTractGrid">
                  网格
                </button>
                <button type="button" class="btn xs" :disabled="!store.currentTractState.value" :class="{ active: showHead && store.currentTractState.value }" @click="showHead = !showHead">
                  头部
                </button>
                <button
                  type="button"
                  class="btn xs"
                  data-tour="main-inspector"
                  :class="{ active: tractParamsOpen }"
                  :aria-expanded="tractParamsOpen"
                  title="展开或收起 19 维声道解剖精调滑杆（支持实时预览）"
                  @click="tractParamsOpen = !tractParamsOpen"
                >
                  <IconSvg name="sliders" :size="11" />
                  <span>精调参数</span>
                </button>
                <button
                  type="button"
                  class="btn xs"
                  :disabled="followImportedTract || store.isPlaying.value"
                  :title="primarySelectedEntry ? `恢复 [${primarySelectedEntry.seg.ipa}] 的标准 IPA 声道构型` : '恢复默认 [ə] 标准 IPA 声道构型'"
                  @click="playheadScrubActive = false; resetSelectedPhonemePose()"
                >
                  复位
                </button>
              </div>
            </div>

            <div class="rm-tract-stage">
              <div class="rm-tract-wrap">
                <VocalTractViewport
                  :section-index="activeSectionIdx"
                  :pose-preview="crossGripDragging"
                  :playing="store.isPlaying.value"
                  :pause-updates="keyframeModalOpen"
                  :params="activeScrubTractParams ?? inspectorParams"
                  :state="activeScrubTractParams ? importedDisplayedPose : null"
                  :extras="pendingExtras ?? store.currentTractExtras.value"
                  :interactive="!followImportedTract && !store.isPlaying.value"
                  :show-labels="showLabels"
                  :show-grid="showTractGrid"
                  :show-head="showHead"
                  @update:params="onViewportTractUpdate"
                  @update:extras="onViewportExtrasUpdate"
                  @drag-end="onViewportDragEnd"
                  @pose-resolved="acceptViewportPose"
                />
              </div>

              <!-- Plan A: On-Demand 19-D Articulatory Parameter Drawer inside Vocal Tract Card -->
              <aside v-if="tractParamsOpen" class="rm-tract-params-drawer" aria-label="声道 19 维精调参数">
                <div class="rm-tract-params-head">
                  <span class="rm-tract-params-title">
                    构型精调
                    <small v-if="primarySelectedEntry" class="mono ipa notranslate" translate="no">
                      [{{ primarySelectedEntry.seg.ipa }}]
                    </small>
                  </span>
                  <button
                    type="button"
                    class="btn xs icon-only"
                    aria-label="收起精调参数"
                    title="收起精调参数"
                    @click="tractParamsOpen = false"
                  >
                    <IconSvg name="close" :size="11" />
                  </button>
                </div>

                <div class="rm-tract-params-body">
                  <div v-if="followImportedTract" class="rm-tract-readonly-note">
                    当前正在跟随轨迹预览，关闭上方「{{ followingSynthesis ? '合成轨迹' : '录音轨迹' }}」后可手动微调构型。
                  </div>
                  <fieldset class="rm-tract-fieldset" :disabled="followImportedTract || store.isPlaying.value">
                    <div class="param-grid-2">
                      <CompactSlider
                        v-for="meta in core6Meta"
                        :key="meta.key"
                        :label="meta.label"
                        :model-value="inspectorParams[meta.key]"
                        :min="meta.min"
                        :max="meta.max"
                        :step="meta.step"
                        :default-value="meta.defaultVal"
                        @update:model-value="(v) => onSliderTractInput(meta.key, v)"
                        @change="(v) => onSliderTractCommit(meta.key, v)"
                      />
                    </div>

                    <details class="adv-box">
                      <summary>其余 13 维精细解剖参数 (HX–TS3)</summary>
                      <div class="param-grid-2" style="margin-top: 6px">
                        <CompactSlider
                          v-for="meta in extra13Meta"
                          :key="meta.key"
                          :label="meta.label"
                          :model-value="inspectorParams[meta.key]"
                          :min="meta.min"
                          :max="meta.max"
                          :step="meta.step"
                          :default-value="meta.defaultVal"
                          @update:model-value="(v) => onSliderTractInput(meta.key, v)"
                          @change="(v) => onSliderTractCommit(meta.key, v)"
                        />
                      </div>
                    </details>
                  </fieldset>
                </div>

                <div class="rm-tract-params-foot">
                  <button
                    type="button"
                    class="btn xs"
                    style="width: 100%"
                    :disabled="Boolean(importedTractParams)"
                    @click="resetSelectedPhonemePose"
                  >
                    <IconSvg name="refresh" :size="11" />
                    <span>{{ primarySelectedEntry ? `恢复 [${primarySelectedEntry.seg.ipa}] 标准构型` : '恢复默认 [ə] 标准构型' }}</span>
                  </button>
                </div>
              </aside>
            </div>

            <div class="rm-tract-foot" aria-label="声道构型实时发声与音标赋值">
              <div class="rm-tract-audition-group">
                <button
                  type="button"
                  class="btn xs"
                  :class="{ active: !tractAuditionVoiced }"
                  :aria-pressed="!tractAuditionVoiced"
                  :title="tractAuditionVoiced
                    ? '当前调整的目标音为浊音（点击切为清音；清浊仅作用于当前调整的目标音，/aCa/ 前后的 [a] 始终保持浊音）'
                    : '当前调整的目标音为清音（点击切为浊音；清浊仅作用于当前调整的目标音，/aCa/ 前后的 [a] 始终保持浊音）'"
                  @click="tractAuditionVoiced = !tractAuditionVoiced"
                >
                  <span>{{ tractAuditionVoiced ? '浊' : '清' }}</span>
                </button>
                <button
                  type="button"
                  class="btn xs"
                  :class="{ active: liveTractActive, primary: liveTractActive }"
                  :aria-pressed="liveTractActive"
                  title="开启 VTL 2.4 实时持续发声，拖动声道器官或滑杆时声音同步连续变化（按 Esc 停止）"
                  @click="toggleLiveTractSound"
                >
                  <IconSvg :name="liveTractActive ? 'stop' : 'volume'" :size="11" />
                  <span>{{ liveTractActive ? '停止发声' : '持续发声' }}</span>
                </button>
              </div>
              <button
                type="button"
                class="btn xs rm-assign-pose-trigger"
                title="将当前显示的声道构型写入指定构型方案的某个国际音标"
                @click="openAssignPoseModal"
              >
                <IconSvg name="ipa" :size="11" />
                <span>赋给音标</span>
              </button>
            </div>
          </div>

          <SplitPane
            v-model="tractPaneW"
            direction="vertical"
            :min="Math.min(340, Math.round(Math.max(640, upperPairWidth - 6) * 0.3))"
            :max="Math.max(340, Math.max(640, upperPairWidth - 6) - Math.min(440, Math.round(Math.max(640, upperPairWidth - 6) * 0.36)))"
            :default-value="Math.round(Math.max(640, upperPairWidth - 6) * 0.44)"
            title="拖动调整声道剖面与声学分析宽度，双击恢复默认比例"
          />

          <!-- Column 3: 2x2 PTB Scientific Physics & Acoustic Vowel Space Quad (All 4 Expanded by Default) -->
          <div class="panel rm-trio-panel" data-tour="main-trio">
            <div class="p-head">
              <span>声学分析 <small class="rm-source">{{ liveSnapshot ? importedTractParams ? followingSynthesis ? '合成构型' : '反演构型' : store.currentTractState.value ? '实时构型' : '参考样本' : '等待构型' }}</small></span>
              <div class="rm-head-acts">
                <span class="mono metric-chip">
                  {{ spectrumReadout.peaks.slice(0, 3).map((hz, i) => spectrumReadout.prefix + (i + 1) + ' ' + Math.round(hz)).join(' · ') || '暂无峰值' }}{{ spectrumReadout.peaks.length ? ' Hz' : '' }}
                </span>
                <button
                  type="button"
                  class="btn xs mono"
                  title="切换传递函数高频上限 (5 kHz / 8 kHz)"
                  @click="hfMaxHz = hfMaxHz === 5000 ? 8000 : 5000"
                >
                  {{ hfMaxHz / 1000 }} kHz
                </button>
              </div>
            </div>

            <div class="acoustic-card-switches" role="group" aria-label="声学分析卡片">
              <button
                v-for="card in acousticCards"
                :key="card.id"
                type="button"
                class="btn xs"
                :class="{ active: openAcousticCards.has(card.id) }"
                :aria-pressed="openAcousticCards.has(card.id)"
                :aria-controls="'acoustic-' + card.id"
                :title="card.title"
                @click="toggleAcousticCard(card.id)"
              >{{ card.label }}</button>
              <button
                type="button"
                class="btn xs acoustic-open-all"
                :disabled="openAcousticCards.size === acousticCards.length"
                @click="openAllAcousticCards"
              >全部展开</button>
            </div>
            <div class="rm-trio-grid" :data-open-count="openAcousticCards.size" :style="{ '--acoustic-font-scale': acousticFontScale }">
              <p v-if="!openAcousticCards.size" class="acoustic-empty muted">从上方选择要展开的卡片</p>
              <!-- Quad 1 (Top-Left): PTB A(x) Vocal Tract Area Function -->
              <div v-if="openAcousticCards.has('area')" id="acoustic-area" class="trio-card sci-plane acoustic-plot">
                <div class="trio-hdr">
                  <span class="trio-lbl">A(x) 声道面积函数</span>
                  <span v-if="effectiveAminCm2 !== null && activeSectionPosCm !== null" class="mono trio-val" :class="{ danger: effectiveAminCm2 < 0.16 }">
                    Amin {{ effectiveAminCm2.toFixed(2) }} cm² · @{{ activeSectionPosCm.toFixed(1) }}cm
                  </span>
                </div>
                <div class="quad-stage">
                  <canvas
                    ref="areaCanvasRef"
                    class="quad-canvas quad-area-canvas"
                    title="点击或拖拽可实时扫描声道截面位置 · 双击恢复自动追踪 Amin（实线=几何面积 · 虚线=声学修正管）"
                    @pointerdown="onAreaPointerDown"
                    @dblclick="userPinnedSection = false; drawAllPhysicsQuadCharts()"
                  />
                </div>
                <div v-if="areaSummary" class="quad-legend">
                  <span><i class="key-line" />几何面积</span>
                  <span><i class="key-line dashed" />声学管</span>
                </div>
              </div>

              <!-- Quad 2 (Top-Right): PTB H(f) Model Transfer Function -->
              <div v-if="openAcousticCards.has('transfer')" id="acoustic-transfer" class="trio-card sci-plane acoustic-plot">
                <div class="trio-hdr">
                  <span class="trio-lbl">H(f) 声道传递函数</span>
                  <span class="trio-legend-tag">
                    {{ lipFront.nasalOpen ? '鼻腔耦合' : '模型传递函数' }}
                  </span>
                </div>
                <div class="quad-stage">
                  <canvas ref="spectrumCanvasRef" class="quad-canvas" aria-label="声道传递函数" />
                </div>
                <div class="quad-legend" aria-label="声道传递函数图例">
                  <span title="软腭闭合时的口腔声道共振峰 (F1, F2…)"><i class="key-line dashed key-formant" />F 共振峰</span>
                  <span title="口鼻耦合时的声道传递谱峰 (P1, P2…)"><i class="key-line dashed key-nasal-peak" />P 鼻耦合峰</span>
                  <span title="鼻腔或旁支声腔耦合引入的反共振零点 (Z1, Z2…)"><i class="key-line dashed key-zero" />Z 反共振峰</span>
                </div>
              </div>

              <!-- Quad 3 (Bottom-Left): PTB Transverse Cross-Section & Real Frontal Lip Contour -->
              <div v-if="openAcousticCards.has('section')" id="acoustic-section" class="trio-card sci-plane acoustic-plot">
                <div class="trio-hdr">
                  <span class="trio-lbl">横截面 &amp; 正面唇形</span>
                  <span v-if="liveSnapshot?.nasal" class="quad-nasal-pill" :class="{ open: lipFront.nasalOpen }">
                    {{ lipFront.nasalOpen ? `鼻腔连通 ${lipFront.portAreaCm2.toFixed(2)} cm²` : '软腭闭塞' }}
                  </span>
                </div>
                <div v-if="liveSnapshot?.airway_sections?.length || lipFront.isRealMesh" class="quad-sec-lip-grid">
                  <div class="quad-sec-box">
                    <canvas ref="sectionCanvasRef" class="quad-canvas" aria-label="模型声道横截面" />
                    <template v-if="!importedTractParams">
                      <button v-for="(handle,n) in sideHandles" :key="n" type="button" class="side-grip" :style="{left:handle.x+'px',top:handle.y+'px'}" :aria-label="'拖动舌侧缘 '+handle.key" :title="handle.key+' · 上下拖动舌侧缘'" @pointerdown="dragCrossHandle($event,handle.key)" />
                    </template>
                    <span v-if="sectionStatus.available && sectionStatus.open" class="quad-mini-tag mono">
                      {{ sectionStatus.areaCm2.toFixed(2) }} cm²
                    </span>
                  </div>
                  <div class="quad-lip-box">
                    <svg v-if="lipFront.isRealMesh" class="quad-lip-svg" role="img" aria-label="模型正面唇形" :viewBox="lipFront.viewBox" preserveAspectRatio="xMidYMid meet">
                      <path
                        :d="lipFront.outerPath"
                        fill="color-mix(in srgb, var(--anatomy-lip) 58%, var(--chart-panel))"
                        stroke="var(--anatomy-lip)"
                        stroke-width="0.11"
                      />
                      <path
                        :d="lipFront.aperturePath"
                        fill="var(--app)"
                        stroke="var(--anatomy-lip)"
                        stroke-width="0.15"
                      />
                      <template v-if="!importedTractParams">
                        <g v-for="side in [-1,1]" :key="side" class="lip-grip" :aria-label="side===-1?'调整左唇角宽度':'调整右唇角宽度'"
                          @pointerdown="dragCrossHandle($event,'lip_width',side)">
                          <circle :cx="side*lipFront.cornerZ" cy="0" r="0.28" fill="transparent" aria-hidden="true" />
                          <circle :cx="side*lipFront.cornerZ" cy="0" r="0.11" fill="var(--panel)" stroke="var(--teal)" stroke-width="0.05" />
                        </g>
                      </template>
                    </svg>
                    <span v-else class="rm-no-section">暂无唇形网格</span>
                    <span v-if="lipFront.isRealMesh" class="quad-mini-tag mono">
                      唇宽 {{ (liveSnapshot?.lip_width ?? store.currentTractExtras.value.lip_width).toFixed(2) }}×
                    </span>
                  </div>
                </div>
                <div v-else class="rm-no-section">暂无横截面或正面唇形数据</div>
              </div>

              <!-- Quad 4 (Bottom-Right): PTB Acoustic Vowel Space -->
              <div v-if="openAcousticCards.has('vowel')" id="acoustic-vowel" class="trio-card sci-plane acoustic-plot">
                <div class="trio-hdr vowel-card-header">
                  <span class="trio-lbl">声学元音图</span>
                  <div class="rm-head-acts vowel-card-controls">
                    <CustomSelect
                      v-model="vowelReferenceMode"
                      :options="vowelSourceOptions"
                      size="xs"
                      aria-label="元音图参考来源"
                      title="原音实测使用 Praat Burg，构型 H(f) 使用 TextGrid 核心区逐帧声道传递函数"
                      class="vowel-source-sel"
                    />
                    <CustomSelect
                      v-model="vowelCoordinateScale"
                      :options="vowelScaleOptions"
                      size="xs"
                      aria-label="元音图坐标刻度"
                      title="F1 与 F2 的间距，可在线性和对数之间切换"
                      class="vowel-scale-sel"
                    />
                    <button
                      v-if="manualVowelAxes"
                      type="button"
                      class="btn xs icon-only quad-reset"
                      aria-label="复位声学元音图坐标范围"
                      title="复位声学元音图坐标范围"
                      @click="resetVowelView"
                    >
                      <IconSvg name="refresh" :size="10" />
                    </button>
                  </div>
                </div>
                <div class="quad-stage">
                  <canvas
                    ref="vowelCanvasRef"
                    class="quad-canvas quad-vowel-canvas"
                    :aria-label="(vowelReferenceMode === 'transfer' ? '当前解剖模型的逐帧声道传递峰' : '原音实测元音') + (vowelCoordinateScale === 'logarithmic' ? '，对数坐标' : '，线性坐标')"
                    :title="vowelHover ? vowelHover.name : '悬停查看数据来源 · 滚轮缩放 · 拖动平移 · 双击复位'"
                    @wheel.prevent="onVowelWheel"
                    @pointerdown="onVowelPointerDown"
                    @pointermove="onVowelHover"
                    @pointerleave="vowelHover = null"
                    @dblclick="resetVowelView"
                  />
                  <div v-if="vowelHover" class="vowel-point-info" role="status">
                    <strong class="ipa notranslate" translate="no">
                      {{ formatVowelChartLabel(vowelHover.symbol) }}
                      <small class="vowel-lip-tag" :class="isRoundedVowelSymbol(vowelHover.symbol) ? 'rounded' : 'unrounded'">
                        {{ isRoundedVowelSymbol(vowelHover.symbol) ? '圆唇' : '不圆唇' }}
                      </small>
                    </strong>
                    <span class="mono">F1 · F2 {{ Math.round(vowelHover.f1) }} / {{ Math.round(vowelHover.f2) }} Hz</span>
                    <span>{{ vowelHover.source === 'recorded' ? 'Praat Burg 实测' : vowelHover.source === 'transfer'
                      ? 'VTL H(f) 核心区中位数' : '套装单帧构型 H(f)' }} · {{ vowelHover.name }}</span>
                  </div>
                </div>
                <div class="quad-legend vowel-legend" :data-measured="measuredVowelCount" :data-transfer="transferVowelCount"
                  :data-nasal="nasalVowelCount" :data-pose="savedPoseVowelCount"
                  :data-speaker="vowelReferenceMode === 'transfer' ? speakerModel : undefined">
                  <span v-if="vowelReferenceLoading">正在读取元音参考…</span>
                  <span v-else-if="vowelReferenceError">{{ vowelReferenceError }}</span>
                  <template v-else>
                    <span v-if="vowelReferences.length" title="不圆唇元音高斯峰值"><i class="key-gauss unrounded" />不圆唇</span>
                    <span v-if="vowelReferences.length" title="圆唇元音高斯峰值"><i class="key-gauss rounded" />圆唇</span>
                    <span v-if="transferVowelCount" title="各元音核心区的第一、第二稳定传递峰中位数">
                      {{ speakerModel }} · 65 截面 · {{ transferVowelCount }}
                    </span>
                    <span v-if="measuredVowelCount">原音 Burg {{ measuredVowelCount }}</span>
                    <span v-if="savedPoseVowelCount">套装构型 {{ savedPoseVowelCount }}</span>
                    <span v-if="vowelOmissions.annotation" :title="'缺可用 TextGrid 元音边界'">缺标注 {{ vowelOmissions.annotation }}</span>
                    <span v-if="vowelOmissions.track">缺轨 {{ vowelOmissions.track }}</span>
                    <span v-if="vowelOmissions.peaks">缺稳定峰 {{ vowelOmissions.peaks }}</span>
                    <span v-if="vowelOmissions.invalid">构型无效 {{ vowelOmissions.invalid }}</span>
                    <span v-if="vowelOmissions.unlinked">无关联原音 {{ vowelOmissions.unlinked }}</span>
                    <span v-if="!vowelReferences.length && !Object.values(vowelOmissions).some(Boolean)">暂无参考元音</span>
                    <span v-if="vowelCurrentInView"><i class="key-live" />当前构型</span>
                  </template>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <SplitPane
        v-model="dockHeight"
        direction="horizontal"
        invert
        :min="225"
        :max="550"
        :default-value="382"
        storage-key="research-timeline-height"
      />

      <!-- Lower Deck: 100% Full-Width G2P Compile Bar & Multi-Track Timeline -->
      <section class="rm-dock" data-tour="main-timeline" :style="{ height: `${dockHeight}px` }" aria-label="多轨标注">
        <div class="panel rm-timeline-g2p-bar" data-tour="main-g2p-bar">
          <div class="rm-timeline-transport" role="group" aria-label="时间轴状态与播放">
            <span
              class="rm-synth-status-badge"
              :class="synthStatusState"
              role="status"
              :title="annotationAudioLabel"
            >
              <i v-if="synthStatusState === 'synthesizing'" class="rm-spin-ring" aria-hidden="true" />
              <i v-else class="rm-status-dot" aria-hidden="true" />
              <span>{{ synthStatusText }}</span>
            </span>

            <button type="button" class="btn xs primary" data-tour="main-play-btn" :aria-label="store.isPlaying.value ? '停止时间轴播放' : '播放标注时间轴'"
              :title="'点击自动合成（若待合成）并播放 · ' + annotationAudioLabel" :disabled="annotationSynthesizing && !store.isPlaying.value"
              @click="toggleTransportPlay">
              <IconSvg :name="store.isPlaying.value ? 'stop' : 'play'" :size="12" />
              <span>{{ store.isPlaying.value ? '停止' : '播放' }}</span>
            </button>

            <!-- Consolidated Recording Source Switcher (raw / denoised / edited / resynthesis) -->
            <div
              v-if="loadedAnnotationRecording"
              class="seg rm-playback-src-seg"
              role="group"
              aria-label="录音与重合成音源切换"
              title="切换原始录音、DPDFNet 降噪录音、编辑音频或分段规整重合成语音"
            >
              <button
                type="button"
                :class="{ active: annotationPlaybackSource === 'recording' && !loadedAnnotationRecording.denoised }"
                :aria-pressed="annotationPlaybackSource === 'recording' && !loadedAnnotationRecording.denoised"
                @click="showRecordingVersion(false)"
              >
                原音
              </button>
              <button
                type="button"
                :class="{ active: annotationPlaybackSource === 'recording' && loadedAnnotationRecording.denoised }"
                :aria-pressed="annotationPlaybackSource === 'recording' && loadedAnnotationRecording.denoised"
                :disabled="isDenoising"
                @click="denoiseAnnotationRecording"
              >
                {{ isDenoising ? '降噪中…' : 'DPDFNet 降噪' }}
              </button>
              <button
                v-if="store.editedAnnotationAudio.value"
                type="button"
                :class="{ active: isEditedRecordingActive }"
                :aria-pressed="isEditedRecordingActive"
                @click="showEditedRecording"
              >
                编辑音频
              </button>
              <button
                type="button"
                :class="{ active: annotationPlaybackSource === 'synthesis' }"
                :aria-pressed="annotationPlaybackSource === 'synthesis'"
                @click="showSynthesizedRecording"
              >
                重合成{{ hasEditedReconstructedSource && !hasSynthesizedRecording ? ' *' : '' }}
              </button>
            </div>

            <button
              v-if="loadedAnnotationRecording"
              type="button"
              class="btn xs rm-reconstruct-action"
              :disabled="reconstructingTimeline"
              :title="loadedAnnotationRecording.uploadedTextGrid
                ? `沿用已上传的 ${loadedAnnotationRecording.uploadedTextGridName ?? 'TextGrid'} 边界直接提取 50Hz 声道重建轨迹`
                : '提取 50Hz 声道重建轨迹并执行参考文本音素对齐'"
              @click="onClickReconstructAndAlign"
            >
              <IconSvg name="reconstruct" :size="12" />
              <span>{{ reconstructingTimeline ? '重建对齐中…' : '声道重建并对齐' }}</span>
            </button>
          </div>

          <div class="rm-g2p-input-wrap">
            <IconSvg name="type" :size="12" class="muted" />
            <input
              ref="g2pInputRef"
              v-model="g2pText"
              type="text"
              class="inp rm-g2p-inp notranslate"
              translate="no"
              placeholder="输入文本、用【汉语】【英语】【日语】【韩语】【粤语】【古汉语】或方言名切词典，或写 [IPA] 与 {VoQS}"
              title="支持【汉语】【英语】【日语】【韩语】【粤语】【古汉语】、20 套古音/方言及自定义词典；[IPA] 内 . 与空格为 0 ms 音节界、‿ 强制连读、(.) 80 ms 短停顿、|/(..) 180 ms、‖/(...) 350 ms、(0.5s) 定时停顿；{VoQS ...} 切换发声态"
              @keydown.enter="onUserCompileG2pToTrack"
            />
          </div>

          <button
            ref="syntaxMenuBtnRef"
            type="button"
            class="btn xs icon-only rm-syntax-trigger"
            :class="{ active: syntaxMenuOpen }"
            aria-haspopup="dialog"
            :aria-expanded="syntaxMenuOpen"
            aria-label="输入语法与韵律规则"
            title="查看输入语法、停顿时长、词典触发词与韵律优先级"
            @click="toggleSyntaxMenu"
          >
            <IconSvg name="help" :size="11" />
          </button>

          <button
            ref="dictMenuBtnRef"
            type="button"
            class="btn xs rm-dict-trigger"
            data-tour="main-dict-btn"
            :class="{ active: dictMenuOpen || Boolean(selectedDictionary) || Boolean(selectedGlobalSiniticDictId) }"
            aria-haspopup="dialog"
            :aria-expanded="dictMenuOpen"
            :title="dictMenuOpen ? undefined : activeDictButtonTitle"
            @click="toggleDictMenu"
          >
            <IconSvg name="book" :size="11" />
            <span class="rm-dict-lbl">{{ activeDictButtonLabel }}</span>
            <IconSvg name="chevron-down" :size="10" />
          </button>

          <CustomSelect
            :model-value="speechRate"
            :options="speechRateOptions"
            size="xs"
            aria-label="合成语速"
            title="选择语速倍数（0.2×–3.0×，步进 0.1×），切换后立即缩放当前合成轨时长，并在编译入轨时作用于神经韵律与规则合成"
            @update:model-value="(val) => { const n = Number(val); if (Number.isFinite(n)) speechRate = n; }"
          />

          <div
            class="rm-timing-control"
            title="为所有送气音（带 ʰ/ʱ 的塞音、塞擦音等）和擦音设置最小时长（ms）或最小音节比例（%），默认关闭"
          >
            <CustomSelect
              :model-value="speechConsonantFloor.mode"
              :options="CONSONANT_FLOOR_MODE_OPTIONS"
              size="xs"
              class="rm-consonant-floor-sel"
              aria-label="送气音与擦音下限模式"
              @update:model-value="updateSpeechConsonantFloorMode"
            />
            <template v-if="speechConsonantFloor.mode !== 'off'">
              <input
                :value="speechConsonantFloor.mode === 'min_ms' ? speechConsonantFloor.minMs : speechConsonantFloor.minRatioPct"
                type="number"
                :min="speechConsonantFloor.mode === 'min_ms' ? CONSONANT_FLOOR_MS_RANGE.min : CONSONANT_FLOOR_RATIO_PCT_RANGE.min"
                :max="speechConsonantFloor.mode === 'min_ms' ? CONSONANT_FLOOR_MS_RANGE.max : CONSONANT_FLOOR_RATIO_PCT_RANGE.max"
                :step="speechConsonantFloor.mode === 'min_ms' ? CONSONANT_FLOOR_MS_RANGE.step : CONSONANT_FLOOR_RATIO_PCT_RANGE.step"
                :aria-label="speechConsonantFloor.mode === 'min_ms' ? '送气音与擦音最小时长（毫秒）' : '送气音与擦音最小比例（百分比）'"
                class="inp rm-timing-inp mono"
                @change="updateSpeechConsonantFloorValue"
              />
              <span class="rm-timing-unit mono">{{ speechConsonantFloor.mode === 'min_ms' ? 'ms' : '%' }}</span>
            </template>
          </div>

          <div
            class="rm-timing-control"
            :title="equalSyllableDuration.enabled
              ? `等时长已开启：基准 ${equalSyllableDuration.baseMs} ms（当前 ${speechRate.toFixed(1)}× 语速下约每字 ${effectiveEqualSyllableTargetMs} ms），保留原停顿`
              : '强制让所有字/音节时长相同（默认关闭；按基准字长随语速缩放，保留原停顿）'"
          >
            <button
              type="button"
              class="btn xs"
              :class="{ active: equalSyllableDuration.enabled }"
              :aria-pressed="equalSyllableDuration.enabled"
              @click="toggleEqualSyllableDuration"
            >
              <IconSvg name="clock" :size="11" />
              <span>等时长</span>
            </button>
            <template v-if="equalSyllableDuration.enabled">
              <input
                :value="equalSyllableDuration.baseMs"
                type="number"
                :min="EQUAL_SYLLABLE_BASE_MS_RANGE.min"
                :max="EQUAL_SYLLABLE_BASE_MS_RANGE.max"
                :step="EQUAL_SYLLABLE_BASE_MS_RANGE.step"
                aria-label="等时长基准字长（1.0× 语速毫秒）"
                class="inp rm-timing-inp mono"
                @change="updateEqualSyllableBaseMs"
              />
              <span class="rm-timing-unit mono">ms</span>
            </template>
          </div>
          <button v-if="hasKanaPlaceholders" type="button" class="btn xs" @click="convertLegacyKana">假名转 IPA</button>
          <button type="button" class="btn xs primary" :disabled="compilingText" @click="onUserCompileG2pToTrack">
            <IconSvg name="send" :size="11" />
            <span>{{ compilingText ? '编译中…' : '编译入轨' }}</span>
          </button>
        </div>

        <div v-if="activeDictionaryEntryTarget" class="rm-dict-edit-banner" role="region" aria-label="词条编辑快捷回存">
          <div class="rm-dict-edit-info">
            <IconSvg name="book" :size="12" />
            <span>正在编辑词条</span>
            <strong>{{ activeDictionaryEntryTarget.sourceName }} · {{ activeDictionaryEntryTarget.word }}</strong>
            <span v-if="currentEntryDurationLabel" class="muted mono">{{ currentEntryDurationLabel }}</span>
          </div>
          <div class="rm-dict-edit-actions">
            <button
              type="button"
              class="btn xs primary"
              :disabled="!activeClip || !activeClip.syllable_order.length"
              title="将当前整条时间轴的 IPA、基频趋势、音节与音素时间比例及构型保存到词条"
              @click="handleSaveCurrentEntry"
            >
              存当前条目
            </button>
            <button
              type="button"
              class="btn xs"
              :disabled="!currentLexiconSelection"
              title="将当前选中单个音节的 IPA、基频趋势、音素时间比例及构型保存到词典"
              @click="saveCurrentSyllableToPersonalLexicon"
            >
              存当前音节
            </button>
            <button type="button" class="btn xs" @click="returnToDictionaryManager">
              返回词典
            </button>
            <button
              type="button"
              class="btn xs icon-only"
              aria-label="结束词条回存关联"
              title="结束词条回存关联"
              @click="activeDictionaryEntryTarget = null"
            >
              <IconSvg name="close" :size="11" />
            </button>
          </div>
        </div>

        <div class="rm-track-transcription">
          <label for="rm-track-ipa">轨道音标</label>
          <input id="rm-track-ipa" class="inp ipa notranslate" translate="no" readonly :value="trackTranscription"
            placeholder="编译入轨后显示，随音素编辑同步" />
          <span v-if="activeClip && trackTranscription" class="mono">{{ ((activeClip.end_smp - activeClip.start_smp) / SAMPLE_RATE_HZ).toFixed(2) }} s</span>
          <button
            v-if="activeClip && lastCompileProsody"
            type="button"
            class="metric-chip rm-prosody-pill"
            :class="lastCompileProsody.tone"
            :title="lastCompileProsody.detail"
            @click="openSyntaxMenuFromPill"
          >
            <IconSvg :name="lastCompileProsody.icon" :size="10" />
            <span>{{ lastCompileProsody.label }}</span>
          </button>
          <button v-if="hasDraft" type="button" class="btn xs" :disabled="copyingDraft" @click="copyDraftNotation">{{ copyingDraft ? '转写中…' : '复制输入音标' }}</button>
          <button type="button" class="btn xs" :disabled="!trackTranscription" @click="copyTrackTranscription">复制轨道 [IPA]</button>
          <button type="button" class="btn xs" title="保存构型、节奏和音段时长，下次可继续编辑" @click="saveSynthesisProject">保存工程</button>
          <button type="button" class="btn xs" title="载入已保存的 .vcproj 工程" @click="projectInput?.click()">打开工程</button>
          <input ref="projectInput" type="file" accept=".vcproj,.json" class="hidden"
            @change="(e) => { const el = e.target as HTMLInputElement; if (el.files?.length) void loadFilesOntoTimeline(Array.from(el.files)); el.value = ''; }" />
        </div>

        <div v-if="selectedDictionary && dialectTokens.some(token => token.readings.length !== 1)" class="rm-dialect-review">
          <template v-for="token in dialectTokens" :key="token.key">
            <label v-if="token.readings.length > 1" class="rm-dialect-token">
              <span>{{ token.text }}</span>
              <CustomSelect
                size="xs"
                class="notranslate rm-dialect-sel"
                translate="no"
                :model-value="dialectChoices[token.key] ?? 0"
                :options="token.readings.map((r, i) => ({ value: i, label: r.ipa + (r.tone ? ' · ' + r.tone : '') }))"
                @update:model-value="(v) => { dialectChoices[token.key] = Number(v); }"
              />
            </label>
            <span v-else-if="!token.readings.length" class="muted">未收录 {{ token.text }}</span>
          </template>
        </div>
        <div v-else-if="!selectedDictionary && missingHistoricalReview.length > 0" class="rm-dialect-review rm-missing-review" role="status">
          <IconSvg name="info" :size="13" />
          <span>{{ missingHistoricalReviewNotice }}</span>
        </div>

        <div class="rm-lower-timeline">
          <ResearchTimeline
            :recording-active="annotationPlaybackSource !== 'synthesis' && Boolean(loadedAnnotationRecording)"
            @send-pitch="openAnnotationInArranger"
            @keyframe-open="keyframeModalOpen = $event"
            @corpus-drop="onTimelineCorpusDrop"
            @play-selection="playTimelineSelection"
            @cut-range="onTimelineCutRange"
            @trim-silence="onTimelineTrimSilence"
            @save-dictionary="saveCurrentSyllableToPersonalLexicon"
            @playhead-scrub="onTimelinePlayheadScrub"
            @phoneme-focus="onTimelinePhonemeFocus"
          />
        </div>
      </section>
    </div>

    <!-- Teleported Floating Menus & Modals -->
    <Teleport to="body">
      <!-- Multi-Language Dictionary Manager & Entry Save Popover -->
      <div
        v-if="dictMenuOpen"
        ref="dictMenuFloatingRef"
        class="rm-dict-popover panel"
        :style="dictMenuStyle"
        role="dialog"
        aria-label="词典管理"
      >
        <div class="rm-dict-pop-head">
          <strong>词典管理</strong>
          <div class="rm-dict-head-actions">
            <button
              type="button"
              class="btn xs"
              title="前往发音词典管理页编辑词条与方括号调用方式"
              @click="dictMenuOpen = false; openPronunciationDictionaryManager()"
            >
              <IconSvg name="external-link" :size="11" />
              <span>发音词典管理</span>
            </button>
            <button type="button" class="btn xs icon-only" aria-label="关闭词典管理" @click="dictMenuOpen = false">
              <IconSvg name="close" :size="11" />
            </button>
          </div>
        </div>

        <div v-if="pinnedQuickItems.length" class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>常用 / 已固定</span>
            <span class="muted">点选插入【…】或切换</span>
          </div>
          <div class="rm-dict-tag-chips">
            <button
              v-for="item in pinnedQuickItems"
              :key="'rm-pin:' + item.id"
              type="button"
              class="btn xs rm-dict-tag-chip"
              :title="item.hint"
              @click="onPickPinnedQuickItem(item)"
            >
              <span>{{ item.name }}</span>
            </button>
          </div>
        </div>

        <!-- Save Current Synthesis State (Entry vs Syllable) -->
        <div class="rm-dict-sec rm-dict-save-box">
          <div class="rm-dict-sec-title">
            <span>保存试听状态到词条</span>
            <span v-if="currentEntryDurationLabel" class="muted mono">{{ currentEntryDurationLabel }}</span>
          </div>
          <div class="rm-dict-row">
            <CustomSelect
              v-model="effectiveSaveTargetId"
              size="xs"
              style="flex: 1"
              :options="saveTargetDictionaryOptions"
              aria-label="保存目标词典"
            />
          </div>
          <div class="rm-dict-row">
            <input
              v-model="saveEntryWordDraft"
              type="text"
              class="inp"
              style="flex: 1"
              :placeholder="effectiveEntryWord || '条目名称（默认取当前文本）'"
              aria-label="保存词条名称"
            />
          </div>
          <div v-if="currentEntryIpaPreview || currentLexiconSelection" class="rm-lexicon-save-preview">
            <span v-if="currentEntryIpaPreview" class="rm-lexicon-preview-line">
              <span class="muted">条目</span>
              <strong class="notranslate" translate="no">{{ effectiveEntryWord || '当前条目' }}</strong>
              <span class="ipa notranslate" translate="no">[{{ currentEntryIpaPreview }}]</span>
            </span>
            <span v-if="currentLexiconSelection" class="rm-lexicon-preview-line">
              <span class="muted">音节</span>
              <strong class="notranslate" translate="no">{{ primarySelectedEntry?.syl.text }}</strong>
              <span class="ipa notranslate" translate="no">[{{ currentLexiconSelection.ipa }}]</span>
            </span>
          </div>
          <div v-else class="muted">先编译或选中音节后，可保存当前基频趋势、时间比例与声道构型</div>
          <div class="rm-lexicon-save-row">
            <button
              type="button"
              class="btn xs primary"
              style="flex: 1"
              :disabled="!activeClip || !activeClip.syllable_order.length"
              title="将当前整条试听状态（全部音节 IPA、基频趋势、时长与停顿比例、声道构型）存为词条"
              @click="handleSaveCurrentEntry"
            >
              <IconSvg name="book" :size="11" />
              <span>存当前条目</span>
            </button>
            <button
              type="button"
              class="btn xs"
              style="flex: 1"
              :disabled="!currentLexiconSelection"
              title="仅将当前选中单个音节的 IPA、基频趋势、音素时长比例与声道构型存入目标词典"
              @click="saveCurrentSyllableToPersonalLexicon"
            >
              <span>存当前音节</span>
            </button>
          </div>
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>1. 普通话词典</span>
            <label class="rm-dict-chk">
              <input
                type="checkbox"
                :checked="dictionaryPrefs.zhUsePersonal"
                @change="updateDictionaryPrefs({ zhUsePersonal: ($event.target as HTMLInputElement).checked })"
              />
              <span>个人汉字优先</span>
            </label>
          </div>
          <CustomSelect
            size="xs"
            :model-value="zhDictionarySelectValue"
            :options="zhDictionaryOptions"
            aria-label="普通话词典"
            @update:model-value="(v) => selectZhDictionary(String(v))"
          />
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>2. 英语词典</span>
            <span class="rm-dict-prosody-tag">神经韵律</span>
          </div>
          <CustomSelect
            size="xs"
            :model-value="enDictionarySelectValue"
            :options="enDictionaryOptions"
            aria-label="英语词典"
            @update:model-value="(v) => selectEnDictionary(String(v))"
          />
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>3. 日语词典</span>
            <span class="rm-dict-prosody-tag">{{ jaPopoverProsodyTag }}</span>
          </div>
          <CustomSelect
            size="xs"
            :model-value="jaDictionarySelectValue"
            :options="jaDictionaryOptions"
            aria-label="日语词典"
            @update:model-value="(v) => selectJaDictionary(String(v))"
          />
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>4. 韩语词典</span>
            <span class="rm-dict-prosody-tag">神经韵律 · 首尔严式</span>
          </div>
          <CustomSelect
            size="xs"
            :model-value="koDictionarySelectValue"
            :options="koDictionaryOptions"
            aria-label="韩语词典"
            @update:model-value="(v) => selectKoDictionary(String(v))"
          />
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>5. 粤语词典</span>
            <span class="rm-dict-prosody-tag">调型 / 变调规则</span>
          </div>
          <CustomSelect
            size="xs"
            :model-value="yueDictionarySelectValue"
            :options="yueDictionaryOptions"
            aria-label="粤语词典"
            @update:model-value="(v) => selectYueDictionary(String(v))"
          />
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>6. 古汉语词典（上古至近代）</span>
            <span class="rm-dict-prosody-tag">声调规则 / 二十套拟音</span>
          </div>
          <CustomSelect
            size="xs"
            searchable
            search-placeholder="搜索上古/中古拟音（如 nulll）..."
            :model-value="ltcDictionarySelectValue"
            :options="ltcDictionaryOptions"
            aria-label="古汉语词典"
            @update:model-value="(v) => selectLtcDictionary(String(v))"
          />
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>7. 全局方言词典（可选）</span>
            <span class="rm-dict-prosody-tag">已固定 / 内置 / 自定义</span>
          </div>
          <CustomSelect
            size="xs"
            searchable
            search-placeholder="搜索方言点或别名..."
            :model-value="selectedDictionary ? selectedDictionary.id : selectedGlobalSiniticDictId"
            :options="dialectPackOptions"
            aria-label="全局方言词典"
            @update:model-value="(v) => selectDialectPack(String(v))"
          />
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>个人发音词典簿</span>
            <span class="mono muted">{{ activeUserEntryCount }} 词条</span>
          </div>
          <div class="rm-dict-row">
            <CustomSelect
              size="xs"
              style="flex: 1"
              :model-value="activeUserLexiconBook.id"
              :options="userLexiconBookOptions"
              aria-label="个人发音词典簿"
              @update:model-value="(v) => updateDictionaryPrefs({ activeBookId: String(v) })"
            />
            <button type="button" class="btn xs" title="导出个人词典 JSON" @click="handleExportPersonalLexicon">
              导出
            </button>
            <button type="button" class="btn xs" title="导入个人词典 JSON" @click="lexiconImportInputRef?.click()">
              导入
            </button>
            <input
              ref="lexiconImportInputRef"
              type="file"
              accept=".json,application/json"
              class="hidden"
              @change="handleImportPersonalLexicon"
            />
          </div>
          <div class="rm-dict-row">
            <input
              v-model="newBookNameDraft"
              type="text"
              class="inp"
              placeholder="新建个人词典簿名称…"
              @keydown.enter.prevent="handleCreateLexiconBook"
            />
            <button type="button" class="btn xs" :disabled="!newBookNameDraft.trim()" @click="handleCreateLexiconBook">
              新建
            </button>
          </div>
        </div>

        <div class="rm-dict-sec rm-dict-call-box">
          <div class="rm-dict-sec-title">
            <span>输入栏显式调用方式</span>
            <div class="rm-dict-head-actions">
              <button
                type="button"
                class="btn xs"
                @click="showAllCallTags = !showAllCallTags"
              >
                {{ showAllCallTags ? '仅看常用标签' : `展开全部 (${activeCallTagChips.length})` }}
              </button>
              <button
                type="button"
                class="btn xs"
                @click="dictMenuOpen = false; openPronunciationDictionaryManager()"
              >
                自定义
              </button>
            </div>
          </div>
          <p class="rm-dict-call-desc">
            用中文方括号包裹语言或词典名称即可在输入栏显式切换词典（繁简体不区分，含对应音素与声调规则），点击下方标签可直接插入输入栏：
          </p>
          <input
            v-if="showAllCallTags || activeCallTagChips.length > 18"
            v-model="callTagFilter"
            type="text"
            class="inp rm-dict-tag-filter"
            placeholder="过滤标签或词典名（如 nulll、上海）…"
            aria-label="过滤调用标签"
          />
          <div class="rm-dict-tag-chips">
            <button
              v-for="chip in visibleCallTagChips"
              :key="chip.tag"
              type="button"
              class="btn xs rm-dict-tag-chip"
              :title="`点击插入 ${chip.tag} · 调用：${chip.targetName}`"
              @click="insertDirectiveTag(chip.tag)"
            >
              <span>{{ chip.tag }}</span>
            </button>
          </div>
        </div>

        <div class="rm-dict-note">
          <IconSvg name="info" :size="12" />
          <span>直写 <code>[...]</code> 与 <code>{VoQS ...}</code> 不受词典改写；<code>.</code> 与空格为 <code>0 ms</code> 音节界，<code>‿</code> 强制连读，extIPA <code>(.)</code> <code>80 ms</code>、<code>|</code> / <code>(..)</code> <code>180 ms</code>、<code>‖</code> / <code>(...)</code> <code>350 ms</code>，<code>(0.5s)</code> / <code>(250ms)</code> 定时停顿。训练语种纯文本及局部改音保留神经韵律，粤语与方言严格按词典声调与连读变调规则编译。</span>
        </div>
      </div>

      <!-- Input Grammar & Prosody Priority Cheat-Sheet Popover -->
      <div
        v-if="syntaxMenuOpen"
        ref="syntaxMenuFloatingRef"
        class="rm-syntax-popover panel"
        :style="syntaxMenuStyle"
        role="dialog"
        aria-label="输入语法与韵律规则"
      >
        <div class="rm-dict-pop-head">
          <strong>输入语法与韵律规则</strong>
          <div class="rm-dict-head-actions">
            <button
              type="button"
              class="btn xs"
              title="前往引擎设置开关 Text2Prosody-Lite 自然韵律"
              @click="syntaxMenuOpen = false; store.openOverlay('settings', 'engine')"
            >
              <IconSvg name="settings" :size="11" />
              <span>引擎设置</span>
            </button>
            <button type="button" class="btn xs icon-only" aria-label="关闭语法与规则" @click="syntaxMenuOpen = false">
              <IconSvg name="close" :size="11" />
            </button>
          </div>
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>一、韵律合成 3 条优先级</span>
            <span class="tree-tag">
              {{ effectiveTextProsodyEnabled ? '神经韵律已启用' : '当前走规则韵律' }}
            </span>
          </div>
          <div class="rm-rule-list">
            <div class="rm-rule-item">
              <span class="rm-rule-num">1</span>
              <span><strong>训练语种纯文本</strong>：自动由 <code>Text2Prosody-Lite</code> 预测自然时长、语调曲线与停顿。</span>
            </div>
            <div class="rm-rule-item">
              <span class="rm-rule-num">2</span>
              <span><strong>局部音标 / 词典修改</strong>：在训练语种内仅修改部分词音标或切换汉字转写标准时，保留原语种韵律，仅替换修改处的音素。</span>
            </div>
            <div class="rm-rule-item">
              <span class="rm-rule-num">3</span>
              <span><strong>未训练语种 / 方言 / 标调 [IPA]</strong>：粤语、自建方言与带声调 <code>[IPA]</code> 严格按音标声调、连读变调与规则时长合成（无标调 <code>[IPA]</code> 在开启自然韵律时由 <code>LANG_IPA</code> 补全自然句调）。</span>
            </div>
          </div>
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title"><span>二、Text2Prosody-Lite 训练集范围</span></div>
          <div class="rm-rule-list">
            <div class="rm-rule-item">
              <span class="rm-rule-num">有</span>
              <span>
                <strong>M33 v3 已训练语种（8 槽位）</strong>：普通话、英语、日语（东京重音）、韩语（首尔严式词典，直接输入谚文或 <code>【韩语】</code> 均可触发）、阿拉伯语、波斯语、通用无标调 IPA（阿/波斯通过 <code>【阿拉伯语/波斯语】+[IPA]</code> 触发；桌面端与网页版共用同一 M33 韵律模型）。
              </span>
            </div>
            <div class="rm-rule-item">
              <span class="rm-rule-num">无</span>
              <span>
                <strong>未进训练集语种</strong>：粤语、自定义方言、显式标调 <code>[IPA]</code>（严格按词典音标声调与变调规则编译，不受普通话/英语语调覆盖）。
              </span>
            </div>
          </div>
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title"><span>三、输入语法与停顿速查</span></div>
          <table class="mini-tbl rm-syntax-tbl">
            <thead>
              <tr><th>写法</th><th>示例</th><th>效果</th></tr>
            </thead>
            <tbody>
              <tr>
                <td><code>【词典/语种】</code></td>
                <td><code>【日语】【粤语】【汉语】</code></td>
                <td>显式切换词典、声调与变调规则</td>
              </tr>
              <tr>
                <td><code>[IPA]</code></td>
                <td><code>[saːm⁵⁵ kɐu³⁵]</code></td>
                <td>按音素与五度声调直接合成</td>
              </tr>
              <tr>
                <td><code>.</code> / <code>空格</code></td>
                <td><code>[ɹi.ækt]</code> · <code>[pʰa tʰa]</code></td>
                <td><code>0 ms</code> 音节切分（IPA 音节间隔），连续协同过渡</td>
              </tr>
              <tr>
                <td><code>‿</code></td>
                <td><code>[fɑːr‿əˈweɪ]</code></td>
                <td>强制 <code>0 ms</code> 连读（IPA 连接），压制词间停顿</td>
              </tr>
              <tr>
                <td><code>(.)</code></td>
                <td><code>[pʰa (.) tʰa]</code></td>
                <td><code>80 ms</code> extIPA 短停顿，不重设语调</td>
              </tr>
              <tr>
                <td><code>|</code> / <code>(..)</code> / <code>,</code></td>
                <td><code>[a | b]</code> · <code>[pʰa (..) tʰa]</code></td>
                <td><code>180 ms</code> 小（音步）组块 / extIPA 中等停顿</td>
              </tr>
              <tr>
                <td><code>‖</code> / <code>(...)</code> / 括外句号</td>
                <td><code>[a ‖ b]</code> · <code>[pʰa (...) tʰa]</code></td>
                <td><code>350 ms</code> 大（语调）组块 / extIPA 长停顿</td>
              </tr>
              <tr>
                <td><code>(0.5s)</code> / <code>(250ms)</code></td>
                <td><code>[pʰa (1.3 sec) tʰa]</code></td>
                <td>extIPA 定时停顿（精确毫秒，上限 <code>5 s</code>）</td>
              </tr>
              <tr>
                <td><code>{VoQS ...}</code></td>
                <td><code>{F 假声 F}</code> · <code>{W "hi" W}</code></td>
                <td>发声态与喉高作用域</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Lightweight Reference Text Modal for Inline M27 Reconstruction & Alignment -->
      <dialog
        v-if="reconstructModalOpen"
        ref="reconstructDialogRef"
        class="rm-reconstruct-dialog panel"
        aria-labelledby="rm-recon-title"
        @close="reconstructModalOpen = false"
      >
        <form class="rm-recon-form" @submit.prevent="confirmReconstructModal">
          <div class="rm-recon-head">
            <strong id="rm-recon-title">声道重建并对齐</strong>
            <span class="mono muted">{{ loadedAnnotationRecording?.raw.name }}</span>
          </div>
          <p class="rm-recon-hint">
            输入与录音一致的文本可显著提升音素对齐效果（可留空，留空则仅执行 50 Hz 声道轨迹重建）。
          </p>
          <label class="rm-recon-field">
            <span>参考文本（可选）</span>
            <textarea
              v-model="reconstructTextDraft"
              rows="2"
              class="inp"
              placeholder="例如：春江潮水连海平 或 Hello world"
              autofocus
            />
          </label>
          <div class="rm-recon-field rm-recon-lang">
            <span>文本语言</span>
            <CustomSelect
              v-model="reconstructLangDraft"
              :options="reconstructLangOptions"
              size="sm"
              aria-label="文本语言"
            />
          </div>
          <div class="rm-recon-actions">
            <button type="button" class="btn sm" @click="closeReconstructModal">取消</button>
            <button type="submit" class="btn sm primary">
              <IconSvg name="reconstruct" :size="12" />
              <span>开始重建并写回时间轴</span>
            </button>
          </div>
        </form>
      </dialog>

      <!-- In-App Overwrite Confirmation Modal (Replaces blocking window.confirm) -->
      <div
        v-if="reconstructConfirmOpen"
        class="export-modal-mask"
        role="presentation"
        @click.self="reconstructConfirmOpen = false"
      >
        <div
          class="export-modal-card rm-confirm-card"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rm-recon-confirm-title"
        >
          <div class="p-head">
            <strong id="rm-recon-confirm-title">确认重新声道重建</strong>
            <button type="button" class="btn xs icon-only" aria-label="关闭确认框" @click="reconstructConfirmOpen = false">
              <IconSvg name="close" :size="11" />
            </button>
          </div>
          <div class="p-body rm-confirm-body">
            <p>重新执行声道重建并对齐会覆盖当前时间轴上已修改的音素边界、构型与基频曲线。确认继续吗？</p>
            <div class="rm-recon-actions">
              <button type="button" class="btn sm" @click="reconstructConfirmOpen = false">取消</button>
              <button type="button" class="btn sm danger" @click="confirmOverwriteReconstruct">确认覆盖并重建</button>
            </div>
          </div>
        </div>
      </div>
      <!-- One-Time Notice on First User-Input Speech Synthesis -->
      <div
        v-if="firstUserSynthesisNoticeOpen"
        class="export-modal-mask"
        role="presentation"
        @click.self="closeFirstUserSynthesisNotice"
      >
        <div
          class="export-modal-card rm-first-synth-card"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rm-first-synth-notice-title"
        >
          <div class="p-head">
            <div class="rm-first-synth-title-wrap">
              <span class="rm-first-synth-badge" aria-hidden="true">
                <IconSvg name="info" :size="14" />
              </span>
              <strong id="rm-first-synth-notice-title">合成听感提示</strong>
            </div>
            <button
              type="button"
              class="btn xs icon-only"
              aria-label="关闭提示框"
              @click="closeFirstUserSynthesisNotice"
            >
              <IconSvg name="close" :size="11" />
            </button>
          </div>
          <div class="p-body rm-first-synth-body">
            <p class="rm-first-synth-lead">
              当前模型训练时所用语料较少，仍有多种语言及方言尚未涉及，自动预测的默认音素时长可能不够自然。
            </p>
            <div class="rm-first-synth-tip">
              为获得更好的听感，请在下方多轨时间轴的「音素」轨中拖动音素边界，对各音素的时长进行手动调整后再试听。
            </div>
            <div class="rm-first-synth-foot">
              <span class="rm-first-synth-once muted">本提示仅展示一次</span>
              <button
                ref="firstUserSynthesisNoticeConfirmBtnRef"
                type="button"
                class="btn sm primary"
                @click="closeFirstUserSynthesisNotice"
              >
                知道了
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <AssignIpaPoseModal
      :open="assignPoseModalOpen"
      :params="currentDisplayedTractParams"
      :extras="currentDisplayedTractExtras"
      :initial-symbol="assignPoseInitialSymbol"
      :source-label="assignPoseSourceLabel"
      :quick-groups="catalogGroups"
      @close="assignPoseModalOpen = false"
      @saved="onAssignPoseSaved"
    />
  </div>
</template>

<style scoped>
.trio-card.acoustic-plot {
  background: var(--chart-panel);
  border-color: var(--chart-outline);
  border-radius: var(--chart-corner);
}

.rm-shell {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.rm-global-bar {
  gap: 8px;
}

.rm-proj-summary {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 0.916667rem;
  white-space: nowrap;
  min-width: 0;
}

.rm-file-tools {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.rm-corpus-badge {
  padding: 0 5px;
  border-radius: var(--r-pill);
  background: var(--selected);
  color: var(--accent);
  font-size: 0.791667rem;
  line-height: 1.4;
}

.rm-corpus-perm-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--warning);
  flex: none;
}

.rm-workspace-body {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: var(--pad-shell);
  gap: 2px;
  overflow: hidden;
}

/* On-Demand Left Slide-Over Corpus Directory Drawer */
.rm-corpus-drawer-mask {
  position: absolute;
  inset: 0;
  z-index: var(--z-drawer);
  background: var(--overlay);
  transition: opacity var(--dur-fast) var(--ease-out-expo);
}

.rm-corpus-drawer-mask.dragging {
  opacity: 0;
  pointer-events: none;
}

.rm-corpus-drawer {
  position: absolute;
  top: var(--pad-shell);
  bottom: var(--pad-shell);
  left: var(--pad-shell);
  width: min(324px, calc(100% - 20px));
  z-index: var(--z-drawer);
  background: var(--popover-bg);
  box-shadow: var(--popover-shadow);
  backdrop-filter: var(--glass-backdrop);
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.rm-corpus-drawer.drop-active {
  border-color: var(--accent);
  box-shadow: var(--popover-shadow), 0 0 0 2px var(--selection);
}

.rm-corpus-empty-acts {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin-top: 4px;
}

/* Upper 3-Column Strictly Bottom-Aligned Row */
.rm-upper-row {
  flex: 1;
  min-width: 0;
  min-height: 220px;
  display: flex;
  gap: 2px;
  overflow: hidden;
}

.rm-upper-right-pair {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  gap: 2px;
  overflow: hidden;
}

.rm-ipa-quick {
  flex: none;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.rm-tract-panel {
  flex: none;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.rm-trio-panel {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

/* Vocal Tract Viewport + Plan A 19-D Side Parameter Drawer */
.rm-tract-stage {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  overflow: hidden;
  background: var(--panel);
}

.rm-tract-wrap {
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding: 0;
  background: var(--panel);
}

.rm-tract-foot {
  flex: none;
  padding: 5px 8px;
  border-top: var(--border-w, 1px) solid color-mix(in srgb, var(--panel-border) 68%, transparent);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
  background: var(--panel);
}

.rm-tract-audition-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  min-width: 0;
}

.rm-assign-pose-trigger {
  flex: none;
}

.rm-tract-params-drawer {
  width: min(256px, 50%);
  flex: none;
  min-width: 196px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-left: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--panel) 88%, var(--app));
  overflow: hidden;
}

.rm-tract-params-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--panel-border);
  font-size: 0.916667rem;
  font-weight: 600;
}

.rm-tract-params-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rm-tract-params-title small {
  color: var(--teal);
  font-weight: 700;
}

.rm-tract-params-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  scrollbar-width: thin;
}

.rm-tract-readonly-note {
  padding: 6px 8px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--warning) 45%, transparent);
  background: color-mix(in srgb, var(--warning) 12%, var(--panel));
  color: var(--warning);
  font-size: 0.833333rem;
  line-height: 1.4;
}

.rm-tract-fieldset {
  border: 0;
  margin: 0;
  padding: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rm-tract-fieldset:disabled {
  opacity: 0.56;
  pointer-events: none;
}

.rm-tract-params-foot {
  flex: none;
  padding: 6px 8px;
  border-top: 1px solid var(--panel-border);
}

/* Timeline Bar & Full-Width Lower Dock */
.rm-dock {
  flex: none;
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-height: 0;
  max-height: 58%;
}

.rm-timeline-g2p-bar {
  flex: none;
  flex-direction: row;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  min-height: 36px;
  overflow: visible;
}

.rm-timeline-transport {
  display: inline-flex;
  flex: none;
  gap: 5px;
  align-items: center;
  padding-inline-end: 7px;
  border-inline-end: 1px solid var(--panel-border);
}

.rm-timeline-transport .btn {
  min-height: 25px;
  white-space: nowrap;
}

.rm-dialect-review {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  font-size: 0.916667rem;
}

.rm-missing-review {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 10%, var(--panel));
  border: 1px solid color-mix(in srgb, var(--warning) 32%, var(--border));
  border-radius: var(--r-ctrl);
}

.rm-dialect-token {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.rm-dialect-sel {
  min-width: 84px;
}

.rm-track-transcription {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.rm-track-transcription .inp { flex: 1 1 180px; min-width: 0; }

.rm-g2p-input-wrap {
  flex: 1 1 220px;
  min-width: 140px;
  display: flex;
  align-items: center;
  gap: 5px;
}

.rm-g2p-inp {
  width: 100%;
  height: 24px;
}

.rm-timing-control {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
}

.rm-consonant-floor-sel {
  min-width: 158px;
  flex: none;
}

.rm-timing-inp {
  width: 50px;
  height: var(--control-height-xs);
  min-height: var(--control-height-xs);
  padding: 0 5px;
  font-size: var(--control-font-size-xs);
}

.rm-timing-unit {
  font-size: var(--fs-micro);
  color: var(--muted);
  flex: none;
}

.rm-synth-sel {
  flex: none;
  min-width: 134px;
}

.rm-spk-sel {
  width: 118px;
  flex: none;
}

.rm-speaker-reference {
  width: 132px;
}

.rm-head-acts {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}

.rm-file-list {
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 4px;
  padding: 7px 8px;
}

.rm-corpus-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  flex: none;
  gap: 6px;
  margin: auto;
  padding: 10px 4px;
  text-align: center;
}

.rm-corpus-empty > .vc-icon {
  color: var(--accent);
  margin-bottom: 3px;
}

.rm-corpus-empty > p {
  margin: 0;
  font-size: 0.916667rem;
}

.rm-drop-hint {
  font-size: 0.833333rem;
  padding: 5px 7px;
  border-radius: var(--r-ctrl);
  border: 1px dashed var(--border);
  background: color-mix(in srgb, var(--app) 58%, transparent);
  text-align: center;
}

.rm-corpus-search {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px 2px;
  flex: none;
}

.rm-corpus-search-inp {
  flex: 1;
  min-width: 0;
  height: 22px;
  font-size: 0.875rem;
}

.rm-tree-folder {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  min-height: 25px;
  padding: 3px 7px;
  border: 0;
  border-radius: var(--r-ctrl);
  background: transparent;
  color: var(--text);
  font-size: 0.9rem;
  font-weight: 600;
  cursor: pointer;
  text-align: left;
}

.rm-tree-folder:hover {
  background: color-mix(in srgb, var(--selected) 68%, transparent);
}

.rm-tree-folder > .tree-tag {
  margin-left: auto;
}

.rm-file-row {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 6px;
  width: 100%;
  min-height: 30px;
  padding: 4px 7px;
  border: 1px solid transparent;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--app) 50%, transparent);
  cursor: grab;
  user-select: none;
  font-size: 0.9rem;
  text-align: left;
}

.rm-file-row:active {
  cursor: grabbing;
}

.rm-file-row:hover,
.rm-file-row.active {
  border-color: var(--accent);
  background: var(--selected);
}

.rm-file-row > .tree-tag {
  margin-left: auto;
}

.rm-file-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Quick IPA Panel */
.rm-ipa-empty {
  grid-column: 1 / -1;
  padding: 7px 0;
  font-size: 0.916667rem;
}

.rm-ipa-tabs {
  padding: 6px 8px 4px;
  flex: none;
}

.rm-ipa-tabs .seg {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr)) minmax(max-content, 1.3fr) minmax(0, 1fr);
}

.rm-ipa-tabs .seg button {
  padding-inline: 4px;
}

.rm-ipa-grid {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 2px 8px 6px;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(44px, 1fr));
  gap: 4px;
  align-content: start;
  scrollbar-width: thin;
}

.rm-manner {
  grid-column: 1 / -1;
  color: var(--muted);
  font-size: 0.916667rem;
  padding: 6px 0 2px;
}

.rm-ipa-cell {
  height: 27px;
  border: 1px solid var(--ctrl-border);
  border-radius: max(3px, calc(var(--r-ctrl) - 2px));
  background: var(--ctrl-bg);
  color: var(--text);
  font-size: 1.125rem;
  cursor: pointer;
  display: grid;
  place-items: center;
  padding: 0 2px;
  transition: border-color var(--dur-fast) var(--ease-out-expo), background-color var(--dur-fast) var(--ease-out-expo);
}

.rm-ipa-cell:hover,
.rm-ipa-cell.preview {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--selected) 72%, var(--panel));
  color: var(--accent);
}

.rm-ipa-cell.active {
  border-color: var(--teal);
  background: var(--teal-bg);
  color: var(--teal);
  font-weight: 700;
}

.rm-ipa-foot {
  flex: none;
  padding: 5px 8px;
  border-top: 1px solid color-mix(in srgb, var(--panel-border) 68%, transparent);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
  font-size: 0.875rem;
}

.rm-ipa-source {
  flex: none;
  white-space: nowrap;
  font-size: 0.791667rem;
}

.rm-ipa-mode-tag {
  flex: none;
  font-size: 0.75rem;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--muted) 16%, transparent);
  color: var(--muted);
  white-space: nowrap;
}

.rm-ipa-mode-tag.current {
  background: var(--teal-bg);
  color: var(--teal);
}

.rm-ipa-mode-tag.replace {
  background: var(--selected);
  color: var(--accent);
}

.rm-ipa-desc {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 2x2 Acoustic Analysis Quad */
.acoustic-card-switches {
  display: flex;
  flex: none;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  padding: 4px 6px;
  border-bottom: 1px solid var(--border);
}

.acoustic-card-switches .btn {
  white-space: nowrap;
}

.acoustic-open-all {
  margin-inline-start: auto;
}

.rm-trio-grid {
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding: 6px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: minmax(0, 1fr);
  gap: 6px;
}

.rm-trio-grid[data-open-count="0"],
.rm-trio-grid[data-open-count="1"] {
  grid-template-columns: minmax(0, 1fr);
}

.rm-trio-grid[data-open-count="3"],
.rm-trio-grid[data-open-count="4"] {
  grid-template-rows: repeat(2, minmax(0, 1fr));
}

.rm-trio-grid[data-open-count="3"] > .trio-card:last-child {
  grid-column: 1 / -1;
}

.acoustic-empty {
  place-self: center;
  margin: 0;
  font-size: 0.875rem;
}

.trio-card {
  border: 1px solid color-mix(in srgb, var(--border) 68%, transparent);
  border-radius: max(4px, calc(var(--r-panel) - 4px));
  padding: 4px 6px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.trio-hdr {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: calc(0.875rem * var(--acoustic-font-scale));
  flex: none;
  min-width: 0;
}

.trio-lbl {
  font-weight: 700;
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.trio-val {
  font-size: calc(0.766667rem * var(--acoustic-font-scale));
  color: var(--teal);
  white-space: nowrap;
  flex: none;
}

.trio-val.danger {
  color: var(--danger);
  font-weight: 700;
}

.quad-legend {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  gap: 2px 9px;
  align-items: center;
  font-size: calc(0.75rem * var(--acoustic-font-scale));
  line-height: 1.25;
  color: var(--muted);
}

.quad-legend span {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  white-space: nowrap;
}

.quad-legend i {
  display: inline-block;
  flex: none;
  color: var(--chart-series);
}

.key-line {
  width: 11px;
  border-top: 2px solid currentColor;
}

.key-line.dashed {
  border-top-style: dashed;
  color: var(--anatomy-wall);
}

.quad-legend .key-line.key-formant {
  color: var(--chart-peer);
}

.quad-legend .key-line.key-nasal-peak {
  color: var(--warning);
}

.quad-legend .key-line.key-zero {
  color: var(--danger);
}

.quad-legend .key-live {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  border: 1px solid var(--chart-peer);
  box-shadow: inset 0 0 0 1.5px var(--chart-panel);
  background: var(--chart-peer);
}

.vowel-card-header {
  justify-content: space-between;
  gap: 6px;
}

.vowel-card-header .trio-lbl {
  flex: none;
}

.vowel-card-controls {
  gap: 4px;
  flex: none;
  margin-inline-start: auto;
}

.vowel-source-sel,
.vowel-scale-sel {
  min-width: 58px;
  flex: none;
}

.vowel-legend {
  gap: 3px 7px;
}

.quad-legend .key-gauss {
  width: 10px;
  height: 10px;
  border-radius: 50%;
}

.quad-legend .key-gauss.unrounded {
  background: radial-gradient(circle, var(--vowel-unrounded) 0%, color-mix(in srgb, var(--vowel-unrounded) 38%, transparent) 55%, transparent 100%);
}

.quad-legend .key-gauss.rounded {
  background: radial-gradient(circle, var(--vowel-rounded) 0%, color-mix(in srgb, var(--vowel-rounded) 38%, transparent) 55%, transparent 100%);
}

.vowel-lip-tag {
  margin-left: 4px;
  padding: 0 4px;
  border-radius: var(--r-pill);
  font-family: var(--font-ui);
  font-size: calc(0.68rem * var(--acoustic-font-scale));
  font-weight: 600;
  vertical-align: middle;
}

.vowel-lip-tag.unrounded {
  color: var(--vowel-unrounded-text);
  background: color-mix(in srgb, var(--vowel-unrounded) 16%, transparent);
}

.vowel-lip-tag.rounded {
  color: var(--vowel-rounded-text);
  background: color-mix(in srgb, var(--vowel-rounded) 16%, transparent);
}

.vowel-point-info {
  position: absolute;
  inset: auto 4px 3px auto;
  z-index: var(--z-base);
  max-width: 100%;
  display: grid;
  gap: 2px;
  padding: 4px 6px;
  border: 1px solid var(--chart-outline);
  border-radius: var(--r-ctrl);
  background: var(--panel);
  color: var(--text);
  font-size: calc(0.75rem * var(--acoustic-font-scale));
  line-height: 1.3;
  box-shadow: var(--popover-shadow);
  pointer-events: none;
}

.vowel-point-info strong {
  font-size: calc(1.083333rem * var(--acoustic-font-scale));
}

.trio-legend-tag {
  flex: none;
  font-size: calc(0.75rem * var(--acoustic-font-scale));
  padding: 0 5px;
  border-radius: var(--r-pill);
  background: var(--selected);
  color: var(--accent);
  font-weight: 600;
  white-space: nowrap;
}

.quad-stage {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
  width: 100%;
  display: flex;
  overflow: hidden;
}

.quad-canvas {
  display: block;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
}

.quad-area-canvas {
  cursor: ew-resize;
  touch-action: none;
}

.quad-vowel-canvas {
  cursor: grab;
  touch-action: none;
}

.quad-vowel-canvas:active {
  cursor: grabbing;
}

.quad-sec-lip-grid {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
  gap: 4px;
}

.quad-sec-box,
.quad-lip-box {
  position: relative;
  min-width: 0;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: max(3px, calc(var(--r-ctrl) - 2px));
  background: color-mix(in srgb, var(--app) 42%, transparent);
  border: 1px solid color-mix(in srgb, var(--border) 42%, transparent);
  overflow: hidden;
}

.quad-lip-svg {
  width: 100%;
  height: 100%;
  display: block;
  padding: 3px 3px 13px;
}

.quad-mini-tag {
  position: absolute;
  bottom: 2px;
  right: 4px;
  font-size: calc(0.716667rem * var(--acoustic-font-scale));
  line-height: 1.2;
  padding: 0 4px;
  border-radius: 3px;
  color: var(--muted);
  background: color-mix(in srgb, var(--panel) 84%, transparent);
  pointer-events: none;
  white-space: nowrap;
}

.quad-nasal-pill {
  flex: none;
  font-size: calc(0.733333rem * var(--acoustic-font-scale));
  line-height: 1.25;
  padding: 0 5px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--muted) 15%, transparent);
  color: var(--muted);
  font-weight: 600;
  white-space: nowrap;
}

.quad-nasal-pill.open {
  background: var(--teal-bg);
  color: var(--teal);
}

.quad-reset {
  flex: none;
}

.rm-lower-timeline {
  flex: 1;
  min-width: 0;
  min-height: 165px;
}

.rm-source {
  margin-left: 6px;
  font-size: 0.833333rem;
  color: var(--muted);
  font-weight: 400;
}

.rm-no-section {
  margin: auto;
  padding: 14px;
  font-size: 0.916667rem;
  color: var(--muted);
}

.side-grip {
  position: absolute;
  transform: translate(-50%, -50%);
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid var(--teal);
  background: var(--panel);
  cursor: ns-resize;
  padding: 0;
  touch-action: none;
}

.lip-grip {
  cursor: ew-resize;
  touch-action: none;
  stroke-width: 0.09;
}

/* Status & Transport Actions */
.rm-synth-status-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 8px;
  border-radius: var(--r-pill);
  font-size: 0.875rem;
  font-weight: 600;
  background: color-mix(in srgb, var(--app) 68%, var(--panel));
  border: 1px solid var(--panel-border);
  color: var(--muted);
  user-select: none;
  white-space: nowrap;
}

.rm-synth-status-badge .rm-status-dot {
  width: 6.5px;
  height: 6.5px;
  border-radius: 50%;
  background: var(--muted);
  flex: none;
}

.rm-synth-status-badge.pending {
  color: var(--warning);
  border-color: color-mix(in srgb, var(--warning) 42%, var(--panel-border));
  background: color-mix(in srgb, var(--warning) 10%, var(--panel));
}

.rm-synth-status-badge.pending .rm-status-dot {
  background: var(--warning);
}

.rm-synth-status-badge.ready {
  color: var(--teal);
  border-color: color-mix(in srgb, var(--teal) 42%, var(--panel-border));
  background: color-mix(in srgb, var(--teal) 10%, var(--panel));
}

.rm-synth-status-badge.ready .rm-status-dot {
  background: var(--teal);
}

.rm-synth-status-badge.synthesizing {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 45%, var(--panel-border));
}

.rm-spin-ring {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 1.6px solid color-mix(in srgb, var(--accent) 30%, transparent);
  border-top-color: var(--accent);
  animation: rm-spin 0.75s linear infinite;
  flex: none;
}

@keyframes rm-spin {
  to {
    transform: rotate(360deg);
  }
}

.rm-reconstruct-action {
  border-color: var(--accent);
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, var(--panel));
  font-weight: 600;
}

.rm-reconstruct-action:hover:not(:disabled) {
  background: var(--accent);
  color: var(--on-accent);
}

.rm-dict-trigger {
  flex: none;
  max-width: 190px;
  gap: 4px;
}

.rm-dict-lbl {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rm-dict-cnt {
  padding: 0 4px;
  border-radius: var(--r-pill);
  background: var(--selected);
  color: var(--accent);
  font-size: 0.791667rem;
}

/* Teleported Floating Menus & Popovers */
.rm-teleport-menu {
  position: fixed;
  z-index: var(--z-popover);
  zoom: var(--page-scale);
  overflow-y: auto;
  padding: 6px;
  display: grid;
  gap: 3px;
  background: var(--popover-bg);
  border: 1px solid var(--panel-border);
  border-radius: var(--r-ctrl);
  box-shadow: var(--popover-shadow);
}

.rm-menu-item {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  padding: 6px 10px;
  border: 0;
  border-radius: max(3px, calc(var(--r-ctrl) - 2px));
  background: transparent;
  color: var(--text);
  font-size: 0.958333rem;
  cursor: pointer;
  text-align: left;
  white-space: nowrap;
}

.rm-menu-item:hover:not(:disabled) {
  background: var(--selected);
  color: var(--accent);
}

.rm-menu-item:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.rm-dict-popover {
  position: fixed;
  z-index: var(--z-popover);
  zoom: var(--page-scale);
  width: min(420px, calc(100vw / var(--page-scale) - 16px));
  overflow-y: auto;
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: var(--popover-bg);
  border: 1px solid var(--panel-border);
  border-radius: var(--r-panel);
  box-shadow: var(--popover-shadow);
  font-size: 0.916667rem;
  scrollbar-width: thin;
}

.rm-dict-pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--panel-border);
}

.rm-dict-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.rm-dict-edit-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
  padding: 4px 8px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--accent) 34%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 58%, var(--panel));
  font-size: 0.875rem;
}

.rm-dict-edit-info,
.rm-dict-edit-actions {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.rm-dict-save-box {
  padding: 8px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 45%, var(--panel));
}

.rm-lexicon-save-preview {
  display: grid;
  gap: 3px;
  font-size: 0.9em;
}

.rm-lexicon-preview-line {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 6px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.rm-lexicon-save-row {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 2px;
}

.rm-dict-call-box {
  padding: 8px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--ctrl-bg) 72%, transparent);
}

.rm-dict-call-desc {
  margin: 0;
  color: var(--muted);
  font-size: 0.833333rem;
  line-height: 1.45;
}

.rm-dict-tag-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 2px;
}

.rm-dict-tag-chip {
  padding: 2px 7px;
  font-size: 0.833333rem;
}

.rm-dict-tag-filter {
  width: 100%;
  min-height: 24px;
  padding: 2px 7px;
  font-size: 0.833333rem;
}

.rm-dict-sec {
  display: grid;
  gap: 4px;
}

.rm-dict-sec-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--text);
}

.rm-dict-chk {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-weight: 500;
  color: var(--muted);
  cursor: pointer;
}

.rm-dict-row {
  display: flex;
  align-items: center;
  gap: 5px;
}

.rm-dict-row .inp {
  min-width: 0;
  height: 25px;
}

.rm-dict-note {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--selected) 60%, transparent);
  color: var(--muted);
  font-size: 0.833333rem;
  line-height: 1.4;
}

.rm-reconstruct-dialog {
  width: min(440px, calc(100vw - 32px));
  padding: 16px;
  margin: auto;
  border: 1px solid var(--panel-border);
  border-radius: var(--r-panel);
  background: var(--popover-bg);
  color: var(--text);
  box-shadow: var(--popover-shadow);
}

.rm-reconstruct-dialog::backdrop {
  background: var(--overlay);
}

.rm-recon-form {
  display: grid;
  gap: 11px;
}

.rm-recon-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.rm-recon-hint {
  margin: 0;
  font-size: 0.958333rem;
  line-height: 1.5;
  color: var(--muted);
}

.rm-recon-field {
  display: grid;
  gap: 4px;
  font-size: 0.916667rem;
}

.rm-recon-field textarea {
  width: 100%;
  resize: vertical;
}

.rm-recon-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 4px;
}

.rm-confirm-card {
  width: min(420px, 94vw);
}

.rm-confirm-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px 14px;
}

.rm-confirm-body p {
  margin: 0;
  line-height: 1.55;
  color: var(--text);
}

.rm-first-synth-card {
  width: min(460px, 94vw);
}

.rm-first-synth-title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.rm-first-synth-badge {
  width: 22px;
  height: 22px;
  border-radius: var(--r-pill);
  border: var(--border-w) solid color-mix(in srgb, var(--warning) 44%, var(--panel-border));
  background: color-mix(in srgb, var(--warning) 14%, var(--panel));
  color: var(--warning);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.rm-first-synth-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
}

.rm-first-synth-lead {
  margin: 0;
  line-height: 1.6;
  color: var(--text);
}

.rm-first-synth-tip {
  padding: 9px 11px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 26%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 68%, var(--panel));
  color: var(--text);
  line-height: 1.58;
}

.rm-first-synth-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 4px;
}

.rm-first-synth-once {
  font-size: var(--control-font-size-xs);
}

.rm-syntax-trigger {
  flex: none;
}

.rm-prosody-pill {
  cursor: pointer;
  height: var(--control-height-xs);
  padding: 0 7px;
  font-size: var(--control-font-size-xs);
  font-weight: 600;
  color: var(--muted);
  transition:
    border-color var(--dur-fast) var(--ease-out-expo),
    background-color var(--dur-fast) var(--ease-out-expo),
    color var(--dur-fast) var(--ease-out-expo);
}
.rm-prosody-pill:hover {
  border-color: var(--accent);
  color: var(--accent);
}
.rm-prosody-pill.neural {
  color: var(--teal);
  border-color: color-mix(in srgb, var(--teal) 42%, var(--panel-border));
  background: color-mix(in srgb, var(--teal) 10%, var(--panel));
}
.rm-prosody-pill.hybrid {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 42%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 72%, var(--panel));
}
.rm-prosody-pill.rule {
  color: var(--text);
  border-color: var(--ctrl-border);
  background: var(--ctrl-bg);
}
.rm-prosody-pill.warn {
  color: var(--warning);
  border-color: color-mix(in srgb, var(--warning) 44%, var(--panel-border));
  background: color-mix(in srgb, var(--warning) 10%, var(--panel));
}

.rm-syntax-popover {
  position: fixed;
  z-index: var(--z-popover);
  zoom: var(--page-scale);
  width: min(468px, calc(100vw / var(--page-scale) - 16px));
  overflow-y: auto;
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 9px;
  background: var(--popover-bg);
  backdrop-filter: var(--glass-backdrop);
  border: var(--border-w) solid var(--panel-border);
  border-radius: var(--r-panel);
  box-shadow: var(--popover-shadow);
  font-size: 0.916667rem;
  scrollbar-width: thin;
}

.rm-rule-list {
  display: grid;
  gap: 5px;
}

.rm-rule-item {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 6px;
  align-items: start;
  padding: 6px 8px;
  border: var(--border-w) solid var(--panel-border);
  border-radius: var(--r-ctrl);
  background: var(--ctrl-bg);
  font-size: 0.85rem;
  line-height: 1.45;
}
.rm-rule-item code {
  font-family: var(--font-mono);
  color: var(--accent);
}

.rm-rule-num {
  padding: 0 5px;
  border-radius: var(--r-pill);
  background: var(--selected);
  color: var(--accent);
  font-weight: 700;
  font-size: 0.791667rem;
}

.rm-syntax-tbl {
  margin: 0;
  font-size: 0.833333rem;
}
.rm-syntax-tbl code {
  font-family: var(--font-mono);
  color: var(--accent);
}

.rm-dict-prosody-tag {
  font-size: 0.791667rem;
  font-weight: 500;
  color: var(--muted);
  white-space: nowrap;
}
</style>
