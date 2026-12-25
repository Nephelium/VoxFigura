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
import { resolvePlaybackWindow } from '@/data/playback-transport';
import {
  getSavedCorpusDirectory, pickCorpusDirectory, readCorpusDirectory, saveCorpusDirectory,
  supportsCorpusDirectoryPicker, type CorpusDirectoryHandle, type CorpusFile,
} from './corpus-directory';
import {
  SAMPLE_RATE_HZ,
  isValidF0Hz,
  msToSamples,
  parseTextGrid,
  samplesToMs,
  type Clip,
  type F0PinPoint,
  type PhonationAnchor,
  type SegmentAnchor,
  type Syllable,
  type TextGridDocument,
  type TractDelta,
  type TractParamName,
} from '@vocalcut/core';
import {
  HISTORICAL_CHINESE_SCHEMES,
  SINITIC_DIALECT_SCHEMES,
  analyzeJapaneseAccent,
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
import ReadingLayerFilterBar from '@/components/common/ReadingLayerFilterBar.vue';
import SpeakerReferenceSelect from '@/components/common/SpeakerReferenceSelect.vue';
import { localModelsRevision } from '@/data/local-models';
import {
  DEFAULT_SPEAKER_REFERENCE_NAME,
  effectiveSpeakerBaseF0Hz,
  speakerReferenceId,
  speakerReferenceRevision,
} from '@/data/synthesis-speaker';
import { AUDIO_FILE_ACCEPT, decodeAudioBlob, isAudioFile, stripAudioExtension } from '@/data/audio-decode';
import { encodeSpeakerReferenceAudioBufferBase64 } from '@/data/wav-encoding';
import { textPoseSource } from '@/data/ipa-pose-source';
import { positionDictionaryPopover } from './dictionary-popover';
import { needsKanaReading, resolveKanaPhones } from './japanese-annotation';
import ResearchTimeline from './ResearchTimeline.vue';
import ResearchPhonemeBatchPopover from './ResearchPhonemeBatchPopover.vue';
import type { PhonemeBatchOperation } from '@/components/studio/arranger-phoneme-batch';
import {
  cloneSyllableSnapshot,
  countBatchableClipSyllables,
  isBatchableClipSyllable,
  planRestoreClipExperimentSyllables,
  type ClipBatchTransformPlan,
} from './clip-phoneme-batch';
import {
  planReverseProjectPhonemes,
  reverseAudioBuffer,
} from './phoneme-reverse';
import {
  interpolateTrackFrame,
  resolveLiveSpeechTimingPlan,
  syncSyllableAfterSegmentEdits,
  syncSyllableTextFromSegments,
  trackFrameAt,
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
  predictSpeechProsody,
  textProsodyEnabled,
} from '@/data/prosody-model';
import { splitTextIntoSentences, type SentenceLanguage } from '@/data/sentence-compiler';
import { synthesizeClipBySentences } from './sentence-synthesis';
import { RECORDED_IPA_SET_ID, ipaPoseSetRevision, ipaPoseSets, loadDefaultIpaPoses, loadModelDefaultIpaPoses, prepareModelDefaultIpaSynthesis, selectedIpaPoseSetId } from '@/data/ipa-pose-sets';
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
  DEFAULT_SPEECH_RATE_MULTIPLIER,
  formatSpeechRateLabel,
  normalizeSpeechRateMultiplier,
  rescaleClipForSpeechRate,
  SPEECH_RATE_MULTIPLIERS,
  speechRateToDurationScale,
  speechStopTiming,
} from '@/data/speech-timing';
import {
  DEFAULT_EQUAL_SYLLABLE_DURATION,
  EQUAL_SYLLABLE_BASE_MS_RANGE,
  applySpeechTimingPolicy,
  captureSpeechTimingSkeleton,
  computeClipTimingStamp,
  resolveEqualDurationMode,
  skeletonMatchesClip,
  validateEqualSyllableBaseMs,
  type EqualSyllableDurationConfig,
  type EqualSyllableDurationMode,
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
  setUserLexiconBookReadingFilter,
  setUserLexiconStorageErrorHandler,
  updateDictionaryPrefs,
  userLexiconBookEntryCount,
  userLexiconBooks,
  userLexiconRevision,
  type ReadingLayerFilter,
  type UserLexiconBook,
} from '@/data/user-lexicon';
import { refreshPinnedMcpDictBook } from '@/data/mcpdict-client';
import { DEFAULT_READING_LAYER_FILTER } from '@/data/reading-layer-filter';
import {
  inspectBooksReadingFilterContext,
  lookupReadingCandidateBadgeFromBooks,
} from '@/data/reading-layer-ui';
import { fetchIpaReferences, ipaReferenceUrl } from '@/data/ipa-reference-library';
import { coreDialect, planDialect, savedDialects, tokenizeDialect } from '@/data/dialect-user-library';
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
  localizedHistoricalSchemeName,
  localizedSiniticDialectName,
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
import { hasSavedProsodyState } from '@/data/lexicon-prosody';
import { builtInDialectProfile, mandarinDictionaryOptions } from '@/data/pronunciation-dictionaries';
import { speechLexiconSelection, trackIpaNotation } from './speech-lexicon';
import {
  extractErhuaReviewItems,
  pruneErhuaOverrides,
  setAllErhuaPairOverrides,
  toggleErhuaPairOverride,
  type ErhuaReviewItem,
} from './mandarin-erhua';
import {
  applyModelIpaPosesToClip,
  compileRuleSentence,
  lookupWholeWordEntryForReading,
  normalizeSyllableToken,
  type CompiledSentenceData,
  type CompileRuleSentenceOptions,
  type HistoricalMissingItem,
  type SyllableSourceKind,
} from './rule-sentence-compiler';
import {
  buildDictionaryEntryCompiledData,
  buildEntryIpaFromClip,
  buildF0PinSegments,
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
import { resolveSpeechLabelsFromContext } from '@/components/studio/stage-speech-label';
import {
  buildQuickIpaClip,
  buildQuickIpaGroups,
  canSynthesizeQuickIpa,
  FALLBACK_PROSODY_GROUPS,
  FALLBACK_TONE_GROUPS,
  findQuickIpaTake,
  loadIpaCatalogOverlay,
  quickIpaKey,
  type IpaCatalogOverlay,
  type QuickIpaCatalog,
  type QuickIpaGroup,
} from './quick-ipa';
import { currentLocale, t } from '@/i18n';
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
const vowelSourceOptions = computed<ReadonlyArray<SelectOption<VowelReferenceMode>>>(() => [
  { value: 'recorded', label: t('research.main.vowelSrc.recorded') },
  { value: 'transfer', label: t('research.main.vowelSrc.transfer') },
]);
const vowelScaleOptions = computed<ReadonlyArray<SelectOption<VowelCoordinateScale>>>(() => [
  { value: 'logarithmic', label: t('research.main.scale.log') },
  { value: 'linear', label: t('research.main.scale.lin') },
]);
const reconstructLangOptions = computed<ReadonlyArray<SelectOption<'auto' | 'zh' | 'en'>>>(() => [
  { value: 'auto', label: t('research.main.reconLang.auto') },
  { value: 'zh', label: t('research.main.reconLang.zh') },
  { value: 'en', label: t('research.main.reconLang.en') },
]);
const isDialectScopedBook = isStandaloneDialectBook;
const isHistoricalScopedBook = isStandaloneHistoricalBook;

const dialectPackOptions = computed<SelectOption<string>[]>(() => {
  void currentLocale.value;
  const mcpDialectBooks = userLexiconBooks.value.filter(isDialectCompatibleBook);
  return [
    { value: '', label: t('research.main.globalDict.none'), group: t('research.main.globalDict.grpDef') },
    ...mcpDialectBooks.map((book): SelectOption<string> => ({
      value: book.id,
      label: `${book.name} (${userLexiconBookEntryCount(book)})`,
      group: book.sourceMeta?.provider === 'mcpdict' ? t('research.main.globalDict.grpMcp') : t('research.main.globalDict.grpImp'),
      keywords: `${book.sourceMeta?.region ?? ''} ${book.sourceMeta?.partition ?? ''} ${(book.callAliases ?? []).join(' ')}`,
    })),
    ...SINITIC_DIALECT_SCHEMES.filter((s) => !s.catalogOnly && !isDictionarySuperseded(s.dictId)).map((s): SelectOption<string> => ({
      value: s.dictId,
      label: localizedSiniticDialectName(s.id, s.name),
      group: t('research.main.globalDict.grpBuiltin'),
      keywords: `${s.name} ${s.shortLabel} ${s.defaultAliases.join(' ')}`,
    })),
    ...savedDialects.value.map((pack): SelectOption<string> => ({
      value: pack.id,
      label: t('research.main.prefix.dialect', { name: pack.name }),
      group: t('research.main.globalDict.grpCustom'),
    })),
  ];
});
const zhDictionaryOptions = computed<SelectOption<string>[]>(() => {
  void currentLocale.value;
  return [
    ...mandarinDictionaryOptions.map((opt) => ({ value: `mandarin:${opt.value}`, label: opt.label })),
    ...userLexiconBooks.value.filter((b) => isBookCompatibleWithLanguage(b, 'zh')).map((book) => ({ value: book.id, label: t('research.main.prefix.personal', { name: book.name }) })),
    ...savedDialects.value.map((pack) => ({ value: pack.id, label: t('research.main.prefix.dialectDict', { name: pack.name }) })),
  ];
});
const enDictionaryOptions = computed<SelectOption<string>[]>(() => [
  { value: 'english:personal', label: t('research.main.dictOpt.enPersonal') },
  { value: 'english:only', label: t('research.main.dictOpt.enOnly') },
  ...userLexiconBooks.value.filter((b) => isBookCompatibleWithLanguage(b, 'en')).map((book) => ({ value: `book:${book.id}`, label: t('research.main.prefix.personalFirst', { name: book.name }) })),
]);
const jaDictionaryOptions = computed<SelectOption<string>[]>(() => [
  { value: 'japanese:personal', label: t('research.main.dictOpt.jaPersonal') },
  { value: 'japanese:only', label: t('research.main.dictOpt.jaOnly') },
  { value: 'kana:personal', label: t('research.main.dictOpt.kanaPersonal') },
  { value: 'kana:only', label: t('research.main.dictOpt.kanaOnly') },
  ...userLexiconBooks.value.filter((b) => isBookCompatibleWithLanguage(b, 'ja')).map((book) => ({ value: `book:${book.id}`, label: t('research.main.prefix.personalFirst', { name: book.name }) })),
]);
const koDictionaryOptions = computed<SelectOption<string>[]>(() => [
  { value: `${BUILTIN_KOREAN_ID}:personal`, label: t('research.main.dictOpt.koPersonal') },
  { value: `${BUILTIN_KOREAN_ID}:only`, label: t('research.main.dictOpt.koOnly') },
  ...userLexiconBooks.value.filter((b) => isBookCompatibleWithLanguage(b, 'ko')).map((book) => ({ value: `book:${book.id}`, label: t('research.main.prefix.personalFirst', { name: book.name }) })),
]);
const yueDictionaryOptions = computed<SelectOption<string>[]>(() => [
  { value: BUILTIN_FULL_CANTONESE_ID, label: t('research.main.dictOpt.yueFull') },
  ...savedDialects.value.map((pack) => ({ value: pack.id, label: t('research.main.prefix.dialectDict', { name: pack.name }) })),
  ...userLexiconBooks.value.filter((b) => isBookCompatibleWithLanguage(b, 'yue')).map((book) => ({ value: book.id, label: t('research.main.prefix.personal', { name: book.name }) })),
]);
const ltcDictionaryOptions = computed<SelectOption<string>[]>(() => {
  void currentLocale.value;
  return [
    ...HISTORICAL_CHINESE_SCHEMES
      .filter((s) => !isDictionarySuperseded(s.dictId))
      .map((s) => ({
        value: s.dictId,
        label: localizedHistoricalSchemeName(s.id, s.name),
        keywords: `${s.name} ${s.shortLabel} ${s.defaultAliases.join(' ')} ${s.storageKind === 'qieyun' ? '切韵音系 广韵 qieyun guangyun' : ''}`.trim(),
      })),
    ...userLexiconBooks.value
      .filter((b) => isBookCompatibleWithLanguage(b, 'ltc'))
      .map((book) => ({ value: book.id, label: t('research.main.prefix.extHist', { name: book.name }) })),
  ];
});
const saveTargetDictionaryOptions = computed<SelectOption<string>[]>(() => [
  ...personalOverrideBooks.value.map((book) => ({
    value: book.id,
    label: `${t('research.main.prefix.personal', { name: book.name })} (${userLexiconBookEntryCount(book)})`,
    group: t('research.main.dictOpt.grpPersonal'),
  })),
  ...userLexiconBooks.value
    .filter((book) => isStandaloneExternalBook(book))
    .map((book) => ({
      value: book.id,
      label: `${t('research.main.prefix.extPinned', { name: book.name })} (${userLexiconBookEntryCount(book)})`,
      group: t('research.main.dictOpt.grpExtPinned'),
    })),
  ...savedDialects.value.map((pack) => ({
    value: pack.id,
    label: `${t('research.main.prefix.dialectDict', { name: pack.name })} (${pack.lexicon.length})`,
    group: t('research.main.globalDict.grpCustom'),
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
      hint: tag ? t('research.main.quickChipInsert', { tag }) : isPersonal ? t('research.main.quickChipSwitch', { name: info.name }) : info.name,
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
    store.pushToast(t('research.main.toastSwitchedPersonal', { name: item.name }), 'success', 2000);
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
const g2pInputFocused = ref(false);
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
  void currentLocale.value;
  if (selectedDictionary.value) return t('research.main.prefix.dialect', { name: selectedDictionary.value.name });
  if (selectedGlobalSiniticDictId.value) {
    const name = findManagedDictionary(selectedGlobalSiniticDictId.value)?.name ?? selectedGlobalSiniticDictId.value;
    return t('research.main.prefix.dialect', { name });
  }
  return t('research.main.dictBtn');
});
const activeDictButtonTitle = computed(() => {
  void currentLocale.value;
  const parts = [
    t('research.main.dictSumZh', { name: routedLanguageDictionaryName('zh') }),
    t('research.main.dictSumEn', { name: routedLanguageDictionaryName('en') }),
    t('research.main.dictSumJa', { name: routedLanguageDictionaryName('ja') }),
    t('research.main.dictSumKo', { name: routedLanguageDictionaryName('ko') }),
    t('research.main.dictSumYue', { name: routedLanguageDictionaryName('yue') }),
    t('research.main.dictSumLtc', { name: routedLanguageDictionaryName('ltc') }),
  ];
  if (selectedDictionary.value) parts.unshift(t('research.main.dictSumGlobal', { name: selectedDictionary.value.name }));
  else if (selectedGlobalSiniticDictId.value) parts.unshift(t('research.main.dictSumGlobal', { name: findManagedDictionary(selectedGlobalSiniticDictId.value)?.name ?? selectedGlobalSiniticDictId.value }));
  return t('research.main.dictSummary', { detail: parts.join(' · ') });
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
function insertTextAtG2pCursor(text: string): void {
  const input = g2pInputRef.value;
  if (!input) {
    g2pText.value = `${text}${g2pText.value}`;
    return;
  }
  const start = input.selectionStart ?? g2pText.value.length;
  const end = input.selectionEnd ?? start;
  const next = `${g2pText.value.slice(0, start)}${text}${g2pText.value.slice(end)}`;
  g2pText.value = next;
  void nextTick(() => {
    input.focus();
    const pos = start + text.length;
    input.setSelectionRange(pos, pos);
  });
}
function insertDirectiveTag(tag: string): void {
  insertTextAtG2pCursor(tag);
}
const dialectTokens = computed(() => selectedDictionary.value ? tokenizeDialect(g2pText.value.trim(), selectedDictionary.value.lexicon) : []);
const dialectChoices = ref<Record<string, number>>({});
const erhuaOverrides = ref<Record<string, boolean>>({});
watch([g2pText, g2pStandard], () => {
  dialectChoices.value = {};
  runG2pReview();
  const pruned = pruneErhuaOverrides(erhuaOverrides.value, erhuaReviewItems.value);
  if (Object.keys(pruned).length !== Object.keys(erhuaOverrides.value).length) {
    erhuaOverrides.value = pruned;
  }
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
const erhuaReviewItems = computed<ErhuaReviewItem[]>(() => extractErhuaReviewItems(reviewRows.value));

function applyErhuaOverridesUpdate(next: Record<string, boolean>): void {
  erhuaOverrides.value = next;
  runG2pReview();
  const text = g2pText.value.trim();
  if (
    text &&
    !loadedAnnotationRecording.value &&
    activeClip.value &&
    (activeClip.value.source?.lyrics ?? '').trim() === text
  ) {
    void compileG2pToTrack({ userInitiated: true });
  }
}

function onToggleErhuaItem(item: ErhuaReviewItem): void {
  applyErhuaOverridesUpdate(toggleErhuaPairOverride(erhuaOverrides.value, item));
}

function onSetAllErhua(mergeAll: boolean): void {
  applyErhuaOverridesUpdate(setAllErhuaPairOverrides(erhuaReviewItems.value, mergeAll));
}

const refreshingReadingTags = ref(false);
const activeReadingFilterBooks = computed<UserLexiconBook[]>(() => {
  void userLexiconRevision.value;
  if (selectedDictionary.value) return [];
  const books: UserLexiconBook[] = [];
  const seen = new Set<string>();
  const addById = (dictId?: string): void => {
    if (!dictId) return;
    const managed = findManagedDictionary(dictId);
    if (managed?.kind === 'personal' && managed.book && !seen.has(managed.book.id)) {
      seen.add(managed.book.id);
      books.push(managed.book);
    }
  };
  if (globalDialectDirective.value?.dictionaryId) {
    addById(globalDialectDirective.value.dictionaryId);
  }
  const { plainText } = parseVoqsScopedText(g2pText.value);
  const split = splitTextByDictionaryDirectives(plainText, globalDialectDirective.value);
  for (const seg of split.segments) {
    if (seg.directive?.dictionaryId) addById(seg.directive.dictionaryId);
  }
  for (const lang of ['zh', 'yue', 'ltc'] as const) {
    const routed = findManagedDictionary(routedLanguageDictionaryId(lang));
    if (routed?.kind === 'personal' && routed.book && !seen.has(routed.book.id)) {
      if (routed.book.sourceMeta?.provider === 'mcpdict' || routed.book.baseDictionaryId?.startsWith('external:')) {
        seen.add(routed.book.id);
        books.push(routed.book);
      }
    }
  }
  return books;
});

const activeReadingFilterContext = computed(() =>
  inspectBooksReadingFilterContext(activeReadingFilterBooks.value),
);

const activeReadingFilter = computed<ReadingLayerFilter>(() => {
  const first = activeReadingFilterContext.value.taggedBooks[0];
  return first?.readingFilter ?? DEFAULT_READING_LAYER_FILTER;
});

const activeReadingFilterLabel = computed(() => {
  const list = activeReadingFilterContext.value.taggedBooks.length
    ? activeReadingFilterContext.value.taggedBooks
    : activeReadingFilterContext.value.legacyMcpBooks;
  if (!list.length) return '';
  if (list.length === 1) return list[0].sourceMeta?.shortName || list[0].name;
  return t('research.readingFilter.multiBooks', { count: list.length });
});

function recompileMatchingDraftClip(): void {
  const text = g2pText.value.trim();
  if (
    text &&
    !loadedAnnotationRecording.value &&
    activeClip.value &&
    (activeClip.value.source?.lyrics ?? '').trim() === text
  ) {
    void compileG2pToTrack({ userInitiated: true });
  }
}

function onUpdateReadingLayerFilter(next: ReadingLayerFilter): void {
  const targets = activeReadingFilterContext.value.taggedBooks;
  if (!targets.length) return;
  for (const book of targets) {
    setUserLexiconBookReadingFilter(book.id, next);
  }
  runG2pReview();
  recompileMatchingDraftClip();
}

async function onRefreshActiveMcpTags(): Promise<void> {
  if (refreshingReadingTags.value) return;
  const targets = [...activeReadingFilterContext.value.legacyMcpBooks];
  if (!targets.length) return;
  refreshingReadingTags.value = true;
  let totalTagged = 0;
  try {
    for (const book of targets) {
      const res = await refreshPinnedMcpDictBook(book.id);
      totalTagged += res.taggedEntries;
    }
    if (viewUnmounted) return;
    store.pushToast(
      t('research.readingFilter.toastRefreshed', { count: totalTagged }),
      'success',
      3200,
    );
    runG2pReview();
    recompileMatchingDraftClip();
  } catch (err) {
    if (!viewUnmounted) {
      store.pushToast(
        err instanceof Error ? err.message : t('research.readingFilter.toastRefreshErr'),
        'warning',
        4200,
      );
    }
  } finally {
    if (!viewUnmounted) refreshingReadingTags.value = false;
  }
}

function timelineCandidateBadgeFor(syl: Syllable, candidate: string): string {
  void userLexiconRevision.value;
  return lookupReadingCandidateBadgeFromBooks(syl.text, candidate, activeReadingFilterBooks.value);
}

const activeVoice = computed(() => store.project.value.voices[store.activeVoiceId.value]);
const speakerModel = computed<string>({
  get: () => activeVoice.value?.speaker ?? 'JD2',
  set: (val) => {
    store.executeCommand({
      type: 'project.set_speaker',
      label: t('research.main.cmdSwitchSpeaker', { val }),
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
const annotationModes = computed<SelectOption<VoiceRenderMode>[]>(() => [
  { value: 'neural', label: t('research.main.renderMode.neural') },
  { value: 'physical', label: t('research.main.renderMode.physical') },
]);
const EQUAL_DURATION_MODE_STORAGE_KEY = 'vocalcut.equalDurationMode.v1';
function readSavedEqualDurationMode(): EqualSyllableDurationMode {
  try {
    const raw = localStorage.getItem(EQUAL_DURATION_MODE_STORAGE_KEY);
    if (raw === 'auto' || raw === 'on' || raw === 'off') return raw;
  } catch { /* ignore storage restrictions */ }
  return 'auto';
}
function saveEqualDurationMode(mode: EqualSyllableDurationMode): void {
  try {
    localStorage.setItem(EQUAL_DURATION_MODE_STORAGE_KEY, mode);
  } catch { /* current session remains usable */ }
}
const equalDurationModeOptions = computed<ReadonlyArray<SelectOption<EqualSyllableDurationMode>>>(() => [
  { value: 'auto', label: t('research.main.equalOpt.auto'), badge: t('research.main.equalOpt.autoBadge') },
  { value: 'on', label: t('research.main.equalOpt.on'), badge: t('research.main.equalOpt.onBadge') },
  { value: 'off', label: t('research.main.equalOpt.off') },
]);
function localizedSpeechRateLabel(rate: number): string {
  return currentLocale.value === 'zh-CN'
    ? formatSpeechRateLabel(rate)
    : t('research.main.speechRateLbl', { rate: rate.toFixed(1) });
}

async function decodeRecording(file: File): Promise<AudioBuffer> {
  const decoded = await decodeAudioBlob(file, { filename: file.name });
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
      store.pushToast(error instanceof Error ? error.message : t('research.main.errDenoiseFail'), 'warning');
    }
  } finally {
    isDenoising.value = false;
  }
}

watch(store.annotationResetVersion, () => {
  clearActiveClipExperimentSnapshots();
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
const focusedQuickTone = ref<QuickIpaItem>();
const focusedQuickProsody = ref<QuickIpaItem>();
const rawQuickCatalog = shallowRef<QuickIpaCatalog | null>(null);
const quickCatalogOverlay = shallowRef<IpaCatalogOverlay | null>(null);
const quickCatalogFailed = ref(false);
function buildFallbackQuickIpaGroups(): QuickIpaGroup[] {
  const byCategory: Record<QuickIpaItem['category'], QuickIpaItem[]> = {
    vowel: [],
    consonant: [],
    diacritic: [],
    tone: [],
    prosody: [],
  };
  for (const item of QUICK_IPA_ITEMS) byCategory[item.category].push(item);
  const groups: QuickIpaGroup[] = [
    { label: t('research.main.quickGrpVowel'), category: 'vowel', items: byCategory.vowel },
    { label: t('research.main.quickGrpCons'), category: 'consonant', items: byCategory.consonant },
    { label: t('research.main.quickGrpDiac'), category: 'diacritic', items: byCategory.diacritic },
    ...FALLBACK_TONE_GROUPS,
    ...FALLBACK_PROSODY_GROUPS,
  ];
  return groups.filter((g) => g.items.length > 0);
}

const catalogGroups = computed<QuickIpaGroup[]>(() => {
  void currentLocale.value;
  if (rawQuickCatalog.value) {
    return buildQuickIpaGroups(rawQuickCatalog.value, quickCatalogOverlay.value);
  }
  return quickCatalogFailed.value ? buildFallbackQuickIpaGroups() : [];
});

let quickOverlaySeq = 0;
async function refreshQuickCatalogOverlay(): Promise<void> {
  const seq = ++quickOverlaySeq;
  const ov = await loadIpaCatalogOverlay(currentLocale.value);
  if (seq === quickOverlaySeq) quickCatalogOverlay.value = ov;
}
watch(currentLocale, () => {
  void refreshQuickCatalogOverlay();
});

onMounted(async () => {
  try {
    const base = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');
    const [res, ov] = await Promise.all([
      fetch(`${base}data/ipa-plus-catalog.json`),
      loadIpaCatalogOverlay(currentLocale.value),
    ]);
    if (!res.ok) throw new Error();
    quickCatalogOverlay.value = ov;
    rawQuickCatalog.value = await res.json() as QuickIpaCatalog;
  } catch {
    quickCatalogFailed.value = true;
    store.pushToast(t('research.main.toastIpaFallback'), 'warning');
  }
});
const catalogQuickById = computed(() => new Map(
  catalogGroups.value.flatMap(group => group.items.flatMap(item => item.entryId ? [[item.entryId, item] as const] : [])),
));
const catalogQuickIpa = computed(() => new Map(
  catalogGroups.value.filter(group => group.category === 'vowel' || group.category === 'consonant')
    .flatMap(group => group.items.map(item => [quickIpaKey(item.symbol), item] as const)),
));
const quickGroups = computed(() => quickTab.value === 'favorites'
  ? [{ label: t('research.main.quickGrpFav'), items: [...new Set(ipaFavorites.value.map(item => quickIpaKey(item.symbol)))]
    .flatMap(key => {
      const fav = ipaFavorites.value.find(item => quickIpaKey(item.symbol) === key);
      const cat = (fav?.entryId ? catalogQuickById.value.get(fav.entryId) : undefined) ?? catalogQuickIpa.value.get(key);
      if (cat) return [cat];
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
  const SCHUESSLER_ALT_TAGS = '【nulll】/【上古】PBOC、【王力上古】、【李方桂】';
  for (const [sid, chars] of byScheme.entries()) {
    if (sid === 'schuessler-oc' || sid === 'schuessler-lhan' || sid === 'sagart2019-oc') hasSchuessler = true;
    const histMatch = sid === 'generic' ? undefined : HISTORICAL_CHINESE_SCHEMES.find((s) => s.id === sid);
    const diaMatch = sid === 'generic' || histMatch ? undefined : SINITIC_DIALECT_SCHEMES.find((s) => s.id === sid);
    const label = sid === 'generic'
      ? t('research.main.histCurScheme')
      : histMatch
        ? localizedHistoricalSchemeName(histMatch.id, histMatch.name)
        : diaMatch
          ? localizedSiniticDialectName(diaMatch.id, diaMatch.name)
          : sid;
    segments.push(t('research.main.histMissingPair', { label, chars: chars.join(t('research.main.sepComma')) }));
  }
  const detail = segments.join(t('research.main.sepSemi')) || t('research.main.histMissingFallback');
  const hint = hasSchuessler
    ? t('research.main.histHintOc', { tags: SCHUESSLER_ALT_TAGS })
    : t('research.main.histHintOther');
  if (compiledSyllableCount !== undefined && compiledSyllableCount > 0) {
    return t('research.main.histMissingPartial', { count: compiledSyllableCount, detail, hint });
  }
  return t('research.main.histMissingAll', { detail, hint });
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
      const draftErhuaCounters = new Map<string, number>();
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
            erhuaMode: 'unt',
            erhuaOverrides: erhuaOverrides.value,
            erhuaPairCounters: draftErhuaCounters,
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
            if (!ipa || ipa.includes('?')) throw new Error(t('research.main.errMissingWord', { word: row.word }));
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
    if (!groups.length) throw new Error(t('research.main.errNoTransPhones'));
    const copied = await copyTextToClipboard('[' + groups.join(' ').replace(/['’]/g, 'ˈ') + ']');
    store.pushToast(copied ? t('research.main.toastCopiedInputIpa') : t('research.main.toastCopyRetry'), copied ? 'success' : 'warning');
  } catch (error) {
    store.pushToast(error instanceof Error ? error.message : t('research.main.toastTranscribeErr'), 'warning');
  } finally {
    copyingDraft.value = false;
  }
}

async function copyTrackTranscription() {
  const copied = await copyTextToClipboard(trackTranscription.value);
  store.pushToast(copied ? t('research.main.toastCopiedTrackIpa') : t('research.main.toastCopyTrackManual'), copied ? 'success' : 'warning');
}

function saveSynthesisProject() {
  downloadTextFile(store.project.value.name + '.vcproj', store.exportProjectJson());
}
const speechRate = ref<number>(normalizeSpeechRateMultiplier(activeClip.value?.source?.speech_rate));
let suppressSpeechRateWatch = false;
const speechRateOptions = computed(() => SPEECH_RATE_MULTIPLIERS.map((rate) => ({
  value: rate,
  label: localizedSpeechRateLabel(rate),
  badge: Math.abs(rate - DEFAULT_SPEECH_RATE_MULTIPLIER) < 1e-6 ? t('research.main.rateStdBadge') : undefined,
})));

const initialEqualMode = readSavedEqualDurationMode();
const equalSyllableDuration = ref<EqualSyllableDurationConfig>({
  ...DEFAULT_EQUAL_SYLLABLE_DURATION,
  mode: initialEqualMode,
  enabled: initialEqualMode === 'on',
});
const activeEqualDurationMode = computed<EqualSyllableDurationMode>(() =>
  resolveEqualDurationMode(equalSyllableDuration.value),
);
const effectiveEqualSyllableTargetMs = computed(() =>
  Math.max(55, Math.round(equalSyllableDuration.value.baseMs * speechRateToDurationScale(speechRate.value))),
);
const lastEffectiveEqualDurationMs = ref<number | undefined>(undefined);
const showEqualDurationBaseInput = computed(
  () =>
    activeEqualDurationMode.value === 'on' ||
    (activeEqualDurationMode.value === 'auto' && lastEffectiveEqualDurationMs.value !== undefined),
);
const equalDurationControlTitle = computed(() => {
  const mode = activeEqualDurationMode.value;
  if (mode === 'auto') {
    return t('research.main.ui.equalAutoTitle', {
      base: equalSyllableDuration.value.baseMs,
      rate: speechRate.value.toFixed(1),
      eff: effectiveEqualSyllableTargetMs.value,
    });
  }
  if (mode === 'on') {
    return t('research.main.ui.equalOnTitle', {
      base: equalSyllableDuration.value.baseMs,
      rate: speechRate.value.toFixed(1),
      eff: effectiveEqualSyllableTargetMs.value,
    });
  }
  return t('research.main.ui.equalOffTitle');
});
let speechTimingBaseSkeleton: SpeechTimingSkeleton | null = null;
let lastSpeechTimingStamp = '';
let speechTimingSourceKinds: Record<string, SyllableSourceKind> | undefined;
let speechTimingNeuralSyllableIds: string[] | undefined;
let speechTimingTextGridImported = false;

function resetSpeechTimingSessionMeta(options?: { textGridImported?: boolean }): void {
  speechTimingBaseSkeleton = null;
  lastSpeechTimingStamp = '';
  speechTimingSourceKinds = undefined;
  speechTimingNeuralSyllableIds = undefined;
  speechTimingTextGridImported = Boolean(options?.textGridImported);
  lastEffectiveEqualDurationMs.value = undefined;
}

interface SpeechTimingControlState {
  rate: number;
  equal: EqualSyllableDurationConfig;
}

function snapshotSpeechTimingState(): SpeechTimingControlState {
  return {
    rate: speechRate.value,
    equal: { ...equalSyllableDuration.value },
  };
}

function restoreSpeechTimingState(state: SpeechTimingControlState): void {
  suppressSpeechRateWatch = true;
  speechRate.value = state.rate;
  equalSyllableDuration.value = { ...state.equal };
  saveEqualDurationMode(resolveEqualDurationMode(state.equal));
  void nextTick(() => {
    suppressSpeechRateWatch = false;
  });
}

function applyActiveTimingPolicyToCompiled(
  clip: Clip,
  f0Pins: Array<{ id: string; points: F0PinPoint[] }>,
  voqsAnchors: PhonationAnchor[],
  rate: number,
  meta?: {
    syllableSourceKinds?: Record<string, SyllableSourceKind>;
    neuralSyllableIds?: string[];
  },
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
  const equalCfg = equalSyllableDuration.value;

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
      aspirationGuard: true,
      equalDuration: equalCfg,
      syllableSourceKinds: meta?.syllableSourceKinds,
      neuralSyllableIds: meta?.neuralSyllableIds,
      isTextGridImported: false,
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
    if (resolveEqualDurationMode(nextState.equal) === 'off') {
      lastEffectiveEqualDurationMs.value = undefined;
    }
    store.pushToast(deferredToast, 'info', 2400);
    return false;
  }

  const prevStamp = computeClipTimingStamp(clip);
  const prevEffectiveEqualMs = lastEffectiveEqualDurationMs.value;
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

  const livePlan = resolveLiveSpeechTimingPlan({
    hasCompiledSessionMeta: speechTimingSourceKinds !== undefined,
    isTextGridImported: speechTimingTextGridImported,
    nextEqual: nextState.equal,
    prevEqual: prevState.equal,
    hadValidSkeleton,
  });

  const rescaled = livePlan.usePolicy
    ? applySpeechTimingPolicy(
        clip,
        {
          phonation_anchors: store.project.value.phonation_anchors,
          f0_pins: store.project.value.f0_pins ?? [],
        },
        {
          aspirationGuard: livePlan.aspirationGuard,
          equalDuration: livePlan.effectiveEqual,
          syllableSourceKinds: speechTimingSourceKinds,
          neuralSyllableIds: speechTimingNeuralSyllableIds,
          isTextGridImported: speechTimingTextGridImported,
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
  const effectiveEqualMs =
    'effectiveEqualSyllableMs' in rescaled && typeof rescaled.effectiveEqualSyllableMs === 'number'
      ? rescaled.effectiveEqualSyllableMs
      : undefined;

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
          lastEffectiveEqualDurationMs.value = prevEffectiveEqualMs;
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
          lastEffectiveEqualDurationMs.value = effectiveEqualMs;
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
  if (res.ok) {
    restoreSpeechTimingState(nextState);
    lastSpeechTimingStamp = nextStamp;
    lastEffectiveEqualDurationMs.value = effectiveEqualMs;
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

function updateEqualSyllableDurationMode(rawMode: string | number): void {
  const nextMode = String(rawMode);
  if (nextMode !== 'auto' && nextMode !== 'on' && nextMode !== 'off') return;
  const prevState = snapshotSpeechTimingState();
  if (resolveEqualDurationMode(prevState.equal) === nextMode) return;
  const nextState: SpeechTimingControlState = {
    ...prevState,
    equal: {
      ...prevState.equal,
      mode: nextMode,
      enabled: nextMode === 'on',
    },
  };
  const cmdLabel =
    nextMode === 'auto'
      ? t('research.main.cmdEqualAuto')
      : nextMode === 'on'
        ? t('research.main.cmdEqualOn')
        : t('research.main.cmdEqualOff');
  applyLiveSpeechTimingChange(
    nextState,
    prevState,
    cmdLabel,
    ({ clip, effectiveEqualSyllableMs }) => {
      const sec = (clip.end_smp / SAMPLE_RATE_HZ).toFixed(2);
      if (nextMode === 'auto') {
        return effectiveEqualSyllableMs !== undefined
          ? t('research.main.toastEqualAutoNow', { ms: effectiveEqualSyllableMs, sec })
          : t('research.main.toastEqualAutoSkipped', { sec });
      }
      return nextMode === 'on'
        ? t('research.main.toastEqualOnNow', { ms: effectiveEqualSyllableMs ?? effectiveEqualSyllableTargetMs.value, sec })
        : t('research.main.toastEqualOffNow', { sec });
    },
    nextMode === 'auto'
      ? t('research.main.toastEqualAutoDef', { ms: prevState.equal.baseMs })
      : nextMode === 'on'
        ? t('research.main.toastEqualOnDef', { ms: prevState.equal.baseMs })
        : t('research.main.toastEqualOffDef'),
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
    t('research.main.cmdEqualBase'),
    ({ clip, effectiveEqualSyllableMs }) =>
      t('research.main.toastEqualBaseNow', { base: rounded, eff: effectiveEqualSyllableMs ?? Math.round(rounded * speechRateToDurationScale(prevState.rate)), sec: (clip.end_smp / SAMPLE_RATE_HZ).toFixed(2) }),
    t('research.main.toastEqualBaseDef', { base: rounded }),
  );
}

watch(speechRate, (next, prev) => {
  if (suppressSpeechRateWatch || prev === undefined || next === prev) return;
  const rateLabel = localizedSpeechRateLabel(next);
  const prevState: SpeechTimingControlState = {
    rate: prev,
    equal: { ...equalSyllableDuration.value },
  };
  const nextState: SpeechTimingControlState = {
    rate: next,
    equal: { ...equalSyllableDuration.value },
  };
  applyLiveSpeechTimingChange(
    nextState,
    prevState,
    t('research.main.cmdRate', { rate: rateLabel }),
    ({ clip, effectiveEqualSyllableMs }) =>
      effectiveEqualSyllableMs !== undefined
        ? t('research.main.toastRateEqual', { rate: rateLabel, ms: effectiveEqualSyllableMs, sec: (clip.end_smp / SAMPLE_RATE_HZ).toFixed(2) })
        : t('research.main.toastRateNorm', { rate: rateLabel, sec: (clip.end_smp / SAMPLE_RATE_HZ).toFixed(2) }),
    t('research.main.toastRateDef', { rate: rateLabel }),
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
      return t('research.main.pillSynthesizing');
    case 'ready':
      return t('research.main.pillReady');
    case 'pending':
      return t('research.main.pillPending');
    default:
      return t('research.main.pillEmpty');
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
  const clip = activeClip.value;
  const frames = displayedTractFrames.value;
  if (!followingPlayheadTrajectory.value || !clip || !frames?.length) return null;
  const duration = Math.max(1, clip.end_smp - clip.start_smp);
  const u = (store.playheadSmp.value - clip.start_smp) / duration;
  return interpolateTrackFrame(frames, u) ?? null;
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
  const smoothstep5 = (x: number): number => {
    const c = x <= 0 ? 0 : x >= 1 ? 1 : x;
    return c * c * c * (10 + c * (-15 + 6 * c));
  };
  if (u < 0.25 && prev && prev.end_smp === seg.start_smp && prev.role !== 'rest' && prev.ipa !== 'sil') {
    const prevVec = vecFor(prev);
    const alpha = smoothstep5((u + 0.25) / 0.5);
    return tractArray19ToRecord(curVec.map((v, i) => prevVec[i] + (v - prevVec[i]) * alpha));
  }
  if (u > 0.75 && next && next.start_smp === seg.end_smp && next.role !== 'rest' && next.ipa !== 'sil') {
    const nextVec = vecFor(next);
    const alpha = smoothstep5((u - 0.75) / 0.5);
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
const displayQuickIpa = computed(() => {
  if (hoveredQuickIpa.value) return hoveredQuickIpa.value;
  if (quickTab.value === 'diacritic') return focusedQuickDiacritic.value ?? filteredQuickIpa.value[0] ?? focusedQuickIpa.value;
  if (quickTab.value === 'tone') return focusedQuickTone.value ?? filteredQuickIpa.value[0] ?? focusedQuickIpa.value;
  if (quickTab.value === 'prosody') return focusedQuickProsody.value ?? filteredQuickIpa.value[0] ?? focusedQuickIpa.value;
  return focusedQuickIpa.value;
});
const quickSelectedKey = computed(() => quickIpaKey(primarySelectedEntry.value?.seg.ipa));
const quickAudition = shallowRef<{ key: string; source: 'recorded' | 'vtl' } | null>(null);
const quickAuditionBusy = ref(false);
const displayedQuickSource = computed(() => quickAudition.value?.key === quickIpaKey(displayQuickIpa.value.symbol)
  ? (quickAudition.value.source === 'recorded' ? t('research.main.quickSrcRec') : t('research.main.quickSrcVtl')) : null);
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
  if (hit && (hit.category === 'vowel' || hit.category === 'consonant') && (quickTab.value === 'vowel' || quickTab.value === 'consonant')) {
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

function runG2pReview(): void {
  if (viewUnmounted) return;
  const seq = ++reviewSequence;
  if (selectedDictionary.value) { reviewRows.value = []; return; }
  const activeZhStd = (mandarinStandards.some((s) => s === g2pStandard.value) ? g2pStandard.value : dictionaryPrefs.value.zhStandard) as MappingStandard;
  try {
    const { plainText } = parseVoqsScopedText(g2pText.value);
    const reviewErhuaCounters = new Map<string, number>();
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
          erhuaMode: 'unt',
          erhuaOverrides: erhuaOverrides.value,
          erhuaPairCounters: reviewErhuaCounters,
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
      erhuaMode: 'unt',
      erhuaOverrides: erhuaOverrides.value,
      erhuaPairCounters: reviewErhuaCounters,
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
  return applyModelIpaPosesToClip(clip, {
    poseSource: textPoseSource.value,
    speaker: speakerModel.value,
    isCurrent: stillCurrent,
    respectUserModified: true,
    onFallback: (hint) => {
      store.pushToast(t('research.main.toastPoseFallback', { hint }), 'warning', 3800);
    },
  });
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
  const syllableSourceKinds: Record<string, SyllableSourceKind> | undefined = data.syllableSourceKinds
    ? Object.fromEntries(Object.entries(data.syllableSourceKinds).map(([oldId, kind]) => [`${prefix}${oldId}`, kind]))
    : undefined;
  const neuralSyllableIds = data.neuralSyllableIds?.map((oldId) => `${prefix}${oldId}`);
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
    ...(syllableSourceKinds ? { syllableSourceKinds } : {}),
    ...(neuralSyllableIds ? { neuralSyllableIds } : {}),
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
  erhuaOptions?: {
    erhuaMode?: 'off' | 'unt';
    erhuaOverrides?: Readonly<Record<string, boolean>>;
    erhuaPairCounters?: Map<string, number>;
  },
): boolean {
  if (sentenceLang === 'zh' && resolveDialectProfileById(routedLanguageDictionaryId('zh'))) return true;
  if (sentenceLang === 'ja' && routedLanguageDictionaryId('ja') === 'kana') return true;
  const rows = reviewText(sentenceText, activeZhStd, cmuLexicon.value, new Map(), activeKana, {
    personalByLang,
    erhuaMode: erhuaOptions?.erhuaMode,
    erhuaOverrides: erhuaOptions?.erhuaOverrides,
    erhuaPairCounters: erhuaOptions?.erhuaPairCounters ? new Map(erhuaOptions.erhuaPairCounters) : undefined,
  });
  const baseRows = reviewText(sentenceText, activeZhStd, cmuLexicon.value, new Map(), activeKana, {
    erhuaMode: erhuaOptions?.erhuaMode,
    erhuaOverrides: erhuaOptions?.erhuaOverrides,
    erhuaPairCounters: erhuaOptions?.erhuaPairCounters ? new Map(erhuaOptions.erhuaPairCounters) : undefined,
  });
  const langBookId =
    sentenceLang === 'zh' || sentenceLang === 'en' || sentenceLang === 'ja'
      ? (findManagedDictionary(routedLanguageDictionaryId(sentenceLang))?.kind === 'personal'
          ? routedLanguageDictionaryId(sentenceLang)
          : undefined)
      : undefined;
  return rows.some((reading, idx) => {
    if (reading.erhua) return true;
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
  const syllableSourceKinds: Record<string, SyllableSourceKind> = fragment.syllableSourceKinds
    ? { ...fragment.syllableSourceKinds }
    : Object.fromEntries(fragment.syllableOrder.map((id) => [id, 'untrained_lang' as const]));
  return {
    ...fragment,
    appliedMixedProsodyRuns: 0,
    skippedVoqsSymbols: [],
    missingLexiconItems: [],
    syllableSourceKinds,
    neuralSyllableIds: [],
  };
}

function mergeCompiledParts(parts: readonly CompiledSentenceData[], gapSmp = 0): CompiledSentenceData | null {
  if (!parts.length) return null;
  if (parts.length === 1) return parts[0];
  const mergedOrder: string[] = [];
  const mergedSyllables: Record<string, Syllable> = {};
  const mergedF0Pins: Array<{ id: string; points: F0PinPoint[] }> = [];
  const mergedVoqsAnchors: PhonationAnchor[] = [];
  const mergedSourceKinds: Record<string, SyllableSourceKind> = {};
  const mergedNeuralIds: string[] = [];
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
    if (shifted.syllableSourceKinds) Object.assign(mergedSourceKinds, shifted.syllableSourceKinds);
    if (shifted.neuralSyllableIds?.length) mergedNeuralIds.push(...shifted.neuralSyllableIds);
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
    syllableSourceKinds: mergedSourceKinds,
    neuralSyllableIds: mergedNeuralIds,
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
            ? t('research.main.badgeJaT2p', { count: jaProsody.syllableOrder.length })
            : jaProsody.prosodySource === 'hybrid_dur'
              ? t('research.main.badgeJaHybrid', { count: jaProsody.syllableOrder.length })
              : t('research.main.badgeJaDict', { count: jaProsody.syllableOrder.length });
        parts.push({
          syllableOrder: jaProsody.syllableOrder,
          syllables: jaProsody.syllables,
          totalSmp: jaProsody.totalSmp,
          f0Pins: clampedPitch.length >= 2 ? [{ id: `prosody-${opts.clipId}`, points: clampedPitch }] : [],
          voqsAnchors: [],
          badge: jaPersonalSubCount > 0 ? t('research.main.badgeLocalSub', { badge: jaBadge, count: jaPersonalSubCount }) : jaBadge,
          appliedMixedProsodyRuns: jaProsody.prosodySource === 'rule' ? 0 : 1,
          skippedVoqsSymbols: [],
          missingLexiconItems: [],
          syllableSourceKinds: Object.fromEntries(jaProsody.syllableOrder.map((id) => [id, 'trained_text' as const])),
          neuralSyllableIds: jaProsody.prosodySource === 'rule' ? [] : [...jaProsody.syllableOrder],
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
      isCustomOcRule: Boolean(targetCustomBook?.customOcRules),
      personalByLang: segPersonalByLang,
      cmuLexicon: cmuLexicon.value,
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

function sentenceLangLabel(lang: SentenceLanguage): string {
  if (lang === 'zh') return t('research.main.langTag.zh');
  if (lang === 'en') return t('research.main.langTag.en');
  if (lang === 'ja') return t('research.main.langTag.ja');
  if (lang === 'zh_en') return t('research.main.langTag.zhEn');
  return t('research.main.langTag.rule');
}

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
      store.pushToast(t('research.main.toastNeedInput'), 'warning');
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

    const compileErhuaCounters = new Map<string, number>();

    for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
      const sentence = sentences[sIdx];
      const sentenceErhuaStart = new Map(compileErhuaCounters);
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
        !sentenceHasUserOverrideConflict(sentence.text, sentence.language, activeZhStd, personalByLang, activeKana, {
          erhuaMode: 'unt',
          erhuaOverrides: erhuaOverrides.value,
          erhuaPairCounters: sentenceErhuaStart,
        });

      if (allowNeuralProsody) {
        const reqLang: 'auto' | 'zh' | 'en' =
          sentence.language === 'zh' ? 'zh' : sentence.language === 'en' ? 'en' : 'auto';
        try {
          const prosody = await predictSpeechProsody(sentence.text, speaker, rateScale, reqLang);
          if (!stillCurrent()) return;
          const fastErhuaCounters = new Map(sentenceErhuaStart);
          const dictSub = applyDictionaryTranscription(
            prosody.syllableOrder.map((id) => prosody.syllables[id]),
            sentence.text,
            fastErhuaCounters,
          );
          compileErhuaCounters.clear();
          fastErhuaCounters.forEach((v, k) => compileErhuaCounters.set(k, v));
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
              ? t('research.main.badgeT2pSub', { sub: dictSub.substitutedCount, count: prosody.syllableOrder.length })
              : t('research.main.badgeT2p', { count: prosody.syllableOrder.length }),
            appliedMixedProsodyRuns: 1,
            skippedVoqsSymbols: [],
            missingLexiconItems: [],
            syllableSourceKinds: Object.fromEntries(prosody.syllableOrder.map((id) => [id, 'trained_text' as const])),
            neuralSyllableIds: [...prosody.syllableOrder],
          };
        } catch (error) {
          if (!stillCurrent()) return;
          const hint = error instanceof Error ? error.message : t('research.main.errNoModelOut');
          const isSegmentationFallback = hint === t('research.main.errSegMismatch') || hint.includes('分段不同');
          if (!isSegmentationFallback && !prosodyFallbackNotified) {
            store.pushToast(t('research.main.toastProsodyFallback', { hint }), 'warning', 3800);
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
              ? t('research.main.badgeJaT2p', { count: jaProsody.syllableOrder.length })
              : jaProsody.prosodySource === 'hybrid_dur'
                ? t('research.main.badgeJaHybrid', { count: jaProsody.syllableOrder.length })
                : t('research.main.badgeJaDict', { count: jaProsody.syllableOrder.length });
          compiled = {
            syllableOrder: jaProsody.syllableOrder,
            syllables: jaProsody.syllables,
            totalSmp: jaProsody.totalSmp,
            f0Pins: clampedPitch.length >= 2 ? [{ id: `prosody-${clipId}`, points: clampedPitch }] : [],
            voqsAnchors: [],
            badge: jaSubCount > 0 ? t('research.main.badgeLocalSub', { badge: jaBadge, count: jaSubCount }) : jaBadge,
            appliedMixedProsodyRuns: jaProsody.prosodySource === 'rule' ? 0 : 1,
            skippedVoqsSymbols: [],
            missingLexiconItems: [],
            syllableSourceKinds: Object.fromEntries(jaProsody.syllableOrder.map((id) => [id, 'trained_text' as const])),
            neuralSyllableIds: jaProsody.prosodySource === 'rule' ? [] : [...jaProsody.syllableOrder],
          };
          if (jaProsody.warnings.length > 0) warningsList.push(jaProsody.warnings[0]);
        } catch (error) {
          if (!stillCurrent()) return;
          const hint = error instanceof Error ? error.message : t('research.main.errJaAccentUnavail');
          store.pushToast(t('research.main.toastJaFallback', { hint }), 'warning', 3800);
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
          erhuaMode: 'unt',
          erhuaOverrides: erhuaOverrides.value,
          erhuaPairCounters: compileErhuaCounters,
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
        t('research.main.toastVoqsSkipped', { tags: [...skippedVoqsAll].join(t('research.main.sepComma')) }),
        'warning',
        4200,
      );
    }

    const mergedOrder: string[] = [];
    const mergedSyllables: Record<string, Syllable> = {};
    const mergedF0Pins: Array<{ id: string; points: F0PinPoint[] }> = [];
    const mergedVoqsAnchors: PhonationAnchor[] = [];
    const mergedSourceKinds: Record<string, SyllableSourceKind> = {};
    const mergedNeuralIds: string[] = [];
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
      if (shifted.syllableSourceKinds) Object.assign(mergedSourceKinds, shifted.syllableSourceKinds);
      if (shifted.neuralSyllableIds?.length) mergedNeuralIds.push(...shifted.neuralSyllableIds);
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
        store.pushToast(t('research.main.toastNeedInput'), 'warning');
      }
      return;
    }

    const uniqueLangs = [...new Set(compiledEntries.map((item) => item.lang))];
    const clipLang: 'cmn' | 'en' | 'ja' | 'ipa' | 'mixed' = (() => {
      if (uniqueLangs.length === 1) {
        if (uniqueLangs[0] === 'zh' && !globalDialectDirective.value && !splitTextByDictionaryDirectives(plainAll).hasDirective) {
          return 'cmn';
        }
        if (uniqueLangs[0] === 'en' || uniqueLangs[0] === 'ja') return uniqueLangs[0];
      }
      const rowLangs = [...new Set(reviewRows.value.map((r) => r.language).filter(Boolean))];
      if (rowLangs.length === 1 && !globalDialectDirective.value) {
        if (rowLangs[0] === 'ipa') return 'ipa';
        if (rowLangs[0] === 'en') return 'en';
        if (rowLangs[0] === 'ja') return 'ja';
        if (rowLangs[0] === 'zh' && !splitTextByDictionaryDirectives(plainAll).hasDirective) return 'cmn';
      }
      return 'mixed';
    })();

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

    const timed = applyActiveTimingPolicyToCompiled(clip, mergedF0Pins, mergedVoqsAnchors, rate, {
      syllableSourceKinds: mergedSourceKinds,
      neuralSyllableIds: mergedNeuralIds,
    });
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
        ? t('research.main.cmdCompileSplit', { clauses: compiledEntries.length, syls: mergedOrder.length })
        : t('research.main.cmdCompileSingle', { syls: mergedOrder.length, std: standard }),
    );
    if (res.ok) {
      speechTimingBaseSkeleton = timed.skeleton;
      lastSpeechTimingStamp = timed.appliedStamp;
      speechTimingSourceKinds = mergedSourceKinds;
      speechTimingNeuralSyllableIds = mergedNeuralIds;
      speechTimingTextGridImported = false;
      lastEffectiveEqualDurationMs.value = timed.effectiveEqualSyllableMs;
      let summaryToast: string;
      if (compiledEntries.length === 1) {
        if (compiledEntries[0].compiled.badge) {
          summaryToast = compiledEntries[0].compiled.badge;
        } else {
          const prosodyBadge = totalMixedRuns > 0 ? t('research.main.badgeMixedProsody') : '';
          const voqsBadge = finalVoqsAnchors.length > 0 ? t('research.main.badgeVoqsCount', { count: finalVoqsAnchors.length }) : '';
          summaryToast = t('research.main.toastCompiledSingle', { count: mergedOrder.length, prosody: prosodyBadge, voqs: voqsBadge });
        }
      } else {
        const langSummary = uniqueLangs.map((l) => sentenceLangLabel(l)).join('/');
        const voqsBadge = finalVoqsAnchors.length > 0 ? t('research.main.badgeVoqsCount', { count: finalVoqsAnchors.length }) : '';
        summaryToast = t('research.main.toastCompiledSplit', { clauses: compiledEntries.length, langs: langSummary, syls: mergedOrder.length, voqs: voqsBadge });
      }
      if (timed.effectiveEqualSyllableMs !== undefined) {
        summaryToast += t('research.main.toastEqualSuffix', { ms: timed.effectiveEqualSyllableMs });
      }
      const hasYueTag = /【(?:粤语|广东话|广府话|白话|yue|cantonese)】/iu.test(foldZhTradToSimp(text)) || routedLanguageDictionaryId('yue') === selectedDictionary.value?.id;
      const autoEqualActive = activeEqualDurationMode.value === 'auto' && timed.effectiveEqualSyllableMs !== undefined;
      const baseProsodySummary: CompileProsodySummary = !effectiveTextProsodyEnabled.value
        ? {
            tone: 'warn',
            icon: 'info',
            label: t('research.main.prosody.ruleOffLbl'),
            detail: t('research.main.prosody.ruleOffDesc'),
          }
        : totalSubstitutedCount > 0 && totalMixedRuns > 0
          ? {
              tone: 'hybrid',
              icon: 'sliders',
              label: t('research.main.prosody.subLbl', { count: totalSubstitutedCount }),
              detail: t('research.main.prosody.subDesc'),
            }
          : totalMixedRuns > 0
            ? {
                tone: 'neural',
                icon: 'sparkles',
                label: t('research.main.prosody.neuralLbl'),
                detail: t('research.main.prosody.neuralDesc'),
              }
            : {
                tone: 'rule',
                icon: 'book',
                label: hasYueTag ? t('research.main.prosody.yueLbl') : t('research.main.prosody.ipaRuleLbl'),
                detail: hasYueTag
                  ? t('research.main.prosody.yueDesc')
                  : t('research.main.prosody.ipaRuleDesc'),
              };
      const prosodySummary: CompileProsodySummary = autoEqualActive
        ? {
            ...baseProsodySummary,
            label: `${baseProsodySummary.label}${t('research.main.prosody.autoEqualSuffix')}`,
            detail: `${baseProsodySummary.detail} ${t('research.main.prosody.autoEqualDesc')}`,
          }
        : baseProsodySummary;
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
      store.pushToast(res.error?.hint ?? t('research.main.errCompileWrite'), 'warning', 4200);
    }
  } catch (error) {
    if (stillCurrent()) store.pushToast(error instanceof Error ? error.message : t('research.main.errCompileFail'), 'warning');
  } finally {
    if (sequence === compileSequence) compilingText.value = false;
  }
}

onBeforeUnmount(() => {
  compileSequence++;
  inlineReconstructAbort?.abort();
  inlineReconstructAbort = null;
});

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

function applyDictionaryTranscription(
  syllables: Syllable[],
  sourceText?: string,
  erhuaPairCounters?: Map<string, number>,
): { substitutedCount: number } {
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

  const startCounters = erhuaPairCounters ? new Map(erhuaPairCounters) : undefined;
  const splitRows = (
    sourceText !== undefined
      ? reviewText(sourceText, activeZhStd, cmuLexicon.value, new Map(), activeKana, {
          koLexicon: activeKo,
          personalByLang,
          erhuaMode: 'unt',
          erhuaOverrides: erhuaOverrides.value,
          erhuaPairCounters,
        })
      : (runG2pReview(), reviewRows.value)
  ).filter((row) => !!row.word.trim());

  let readings = splitRows;
  let usedUnsplitEn = false;
  if (!rowsMatchSyllables(readings)) {
    const fallbackText = sourceText ?? g2pText.value.trim();
    const unsplitCounters = startCounters ? new Map(startCounters) : undefined;
    const unsplitRows = reviewText(
      fallbackText,
      activeZhStd,
      cmuLexicon.value,
      new Map(),
      activeKana,
      {
        splitEnglishSyllables: false,
        koLexicon: activeKo,
        personalByLang,
        erhuaMode: 'unt',
        erhuaOverrides: erhuaOverrides.value,
        erhuaPairCounters: unsplitCounters,
      },
    ).filter((row) => !!row.word.trim());
    if (rowsMatchSyllables(unsplitRows)) {
      if (erhuaPairCounters && unsplitCounters) {
        erhuaPairCounters.clear();
        unsplitCounters.forEach((v, k) => erhuaPairCounters.set(k, v));
      }
      readings = unsplitRows;
      usedUnsplitEn = true;
    } else {
      throw new Error(t('research.main.errSegMismatch'));
    }
  }
  let substitutedCount = 0;
  for (const [index, syllable] of syllables.entries()) {
    const reading = readings[index];
    if (!reading.ipa) throw new Error(t('research.main.errUnparsedWord', { word: reading.word }));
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
          const priorReleaseHealthy =
            curTraits.unreleased ||
            prior.stop_timing.release_ms >= (curTraits.affricate ? 35 : 20);
          if (
            priorAspirated === curTraits.aspirated &&
            priorReleaseHealthy &&
            prior.stop_timing.closure_ms + prior.stop_timing.release_ms <= Math.max(11, Math.round(segDurMs))
          ) {
            segment.stop_timing = prior.stop_timing;
          } else {
            const hasFollowingVowel = segments.slice(i + 1).some((s) => {
              const tr = phoneTraits(s.ipa);
              return tr.vowel || tr.syllabic;
            });
            segment.stop_timing = speechStopTiming(segment.ipa, segDurMs, {
              unreleased: curTraits.unreleased,
              isCoda: segment.role === 'coda' && !hasFollowingVowel,
            });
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
          const priorReleaseHealthy =
            curTraits.unreleased ||
            syllable.segments[0].stop_timing.release_ms >= (curTraits.affricate ? 35 : 20);
          segments[0].stop_timing = priorAspirated === curTraits.aspirated && priorReleaseHealthy
            ? syllable.segments[0].stop_timing
            : speechStopTiming(segments[0].ipa, segDurMs, { unreleased: curTraits.unreleased });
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
      throw new Error(t('research.main.errStopBelowFloor', { word: reading.word }));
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
    const dialectSourceKinds: Record<string, SyllableSourceKind> = fragment.syllableSourceKinds
      ? { ...fragment.syllableSourceKinds }
      : Object.fromEntries(fragment.syllableOrder.map((id) => [id, 'untrained_lang' as const]));
    const timed = applyActiveTimingPolicyToCompiled(clip, fragment.f0Pins, fragment.voqsAnchors, speechRate.value, {
      syllableSourceKinds: dialectSourceKinds,
      neuralSyllableIds: [],
    });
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
    if (store.applyProposal(commands, t('research.main.cmdCompileDialect', { name: dictionary.name })).ok) {
      speechTimingBaseSkeleton = timed.skeleton;
      lastSpeechTimingStamp = timed.appliedStamp;
      speechTimingSourceKinds = dialectSourceKinds;
      speechTimingNeuralSyllableIds = [];
      speechTimingTextGridImported = false;
      lastEffectiveEqualDurationMs.value = timed.effectiveEqualSyllableMs;
      const equalSuffix = timed.effectiveEqualSyllableMs !== undefined ? t('research.main.toastEqualSuffix', { ms: timed.effectiveEqualSyllableMs }) : '';
      const autoEqualActive = activeEqualDurationMode.value === 'auto' && timed.effectiveEqualSyllableMs !== undefined;
      completeTextCompile(finalClip, t('research.main.toastDialectCompiled', { name: dictionary.name, count: fragment.syllableOrder.length, equal: equalSuffix }), {
        userInitiated,
        prosodySummary: {
          tone: 'rule',
          icon: 'book',
          label: autoEqualActive
            ? `${t('research.main.dialectRuleLbl', { name: dictionary.name })}${t('research.main.prosody.autoEqualSuffix')}`
            : t('research.main.dialectRuleLbl', { name: dictionary.name }),
          detail: autoEqualActive
            ? `${t('research.main.dialectRuleDesc')} ${t('research.main.prosody.autoEqualDesc')}`
            : t('research.main.dialectRuleDesc'),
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
  clearActiveClipExperimentSnapshots();
  timelineSelectedSyllableIds.value = [];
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
    void saveCorpusDirectory().catch(() => store.pushToast(t('research.main.toastClearCorpusErr'), 'warning'));
  }
  localFiles.value = [];
  corpusDragFileRegistry.clear();
  expandedFolders.value = new Set();
  selectedCorpusId.value = '';
}

const MAIN_FILE_ACCEPT = `${AUDIO_FILE_ACCEPT},.TextGrid,.textgrid,.vcproj,.json`;
const SUPPORTED_NON_AUDIO_CORPUS_RE = /\.(textgrid|vcproj|json)$/i;

function ingestCorpusFiles(files: CorpusFile[], notify = true): void {
  const byPath = new Map(localFiles.value.map((item) => [item.relativePath, item]));
  const newlyExpanded = new Set(expandedFolders.value);
  let addedCount = 0;

  for (const { file, relativePath } of files) {
    const lower = file.name.toLowerCase();
    if (!SUPPORTED_NON_AUDIO_CORPUS_RE.test(lower) && !isAudioFile(file)) continue;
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
      t('research.main.toastAddedCorpus', { count: addedCount }),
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
      if (action === 'authorize') store.pushToast(t('research.main.toastCorpusDenied'), 'warning');
      return;
    }

    const files = await readCorpusDirectory(directory, task.signal);
    task.signal.throwIfAborted();
    ingestCorpusFiles(files, action === 'pick');
    savedCorpusDirectory.value = directory;
    corpusDirectoryNeedsPermission.value = false;
    if (action === 'pick') {
      try { await saveCorpusDirectory(directory); }
      catch { if (!task.signal.aborted) store.pushToast(t('research.main.toastCorpusNoPersist'), 'warning'); }
    }
  } catch (error) {
    if (task.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return;
    store.pushToast(action === 'pick' ? t('research.main.toastCorpusPickErr') : t('research.main.toastCorpusRestoreErr'), 'warning');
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
      store.pushToast(t('research.main.toastTgEmpty', { name: gridFile.name }), 'warning');
      return null;
    }
    const clip = withImportedTractFrames(imported, store.annotationTractFrames.value);
    store.executeCommand({
      type: 'clip.edit',
      label: t('research.main.cmdImportTg', { name: gridFile.name }),
      payload: { clip, resetAnnotation: !loadedAnnotationRecording.value },
    });
    resetSpeechTimingSessionMeta({ textGridImported: true });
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
    store.pushToast(error instanceof Error ? error.message : t('research.main.toastTgReadErr'), 'warning');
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
      resetSpeechTimingSessionMeta();
      suppressSpeechRateWatch = true;
      speechRate.value = normalizeSpeechRateMultiplier(activeClip.value?.source?.speech_rate);
      void nextTick(() => { suppressSpeechRateWatch = false; });
      corpusDrawerOpen.value = false;
      corpusDragging.value = false;
      return;
    }
  }

  const audioFile = files.find((f) => isAudioFile(f));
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
            t('research.main.toastLoadedAudioTg', {
              audio: audioFile.name,
              sec: decoded.duration.toFixed(2),
              pair: autoPairedGrid
                ? t('research.main.pairAutoTg', { name: gridFile.name })
                : t('research.main.pairManualTg', { name: gridFile.name }),
            }),
            'success',
            3400,
          );
          return;
        }
      }
      store.pushToast(
        t('research.main.toastLoadedAudio', { audio: audioFile.name, sec: decoded.duration.toFixed(2) }),
        'success',
        3400,
      );
    } catch {
      if (loadSeq === timelineLoadSeq) {
        store.pushToast(t('research.main.toastAudioDecodeErr', { name: audioFile.name }), 'danger');
      }
    }
    return;
  }

  if (gridFile) {
    const parsedGrid = await applyTextGridFileToTimeline(gridFile);
    if (loadSeq === timelineLoadSeq && parsedGrid) {
      firstUserSynthesisNoticeTracker.clearPending();
      corpusDrawerOpen.value = false;
      store.pushToast(t('research.main.toastTgLoaded', { name: gridFile.name }), 'success');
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
      store.pushToast(t('research.main.toastNo50Hz'), 'warning');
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
      store.pushToast(t('research.main.toastAlignHint', { hint: alignmentErrHint }), 'warning', 3800);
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

    const applied = store.applyProposal(cmds, t('research.main.cmdReconAlign', { name: rec.raw.name }));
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
        speakerWavBase64: encodeSpeakerReferenceAudioBufferBase64(activeAudio),
      });
      showRecordingVersion(rec.denoised);
      store.selectedSyllableId.value = enrichedClip.syllable_order[0] ?? '';
      const firstSeg = enrichedClip.syllables[store.selectedSyllableId.value]?.segments[0];
      store.selectedPhonemeIds.value = firstSeg ? [firstSeg.id] : [];
      if (guideText) g2pText.value = guideText;
      store.pushToast(
        resolvedGrid
          ? t('research.main.toastReconWithSyl', { syls: enrichedClip.syllable_order.length, frames: rows.length })
          : t('research.main.toastReconTrajOnly', { frames: rows.length }),
        'success',
        3600,
      );
    }
  } catch (err) {
    if (!controller.signal.aborted) {
      store.pushToast(err instanceof Error ? err.message : t('research.main.toastReconFail'), 'danger');
    }
  } finally {
    if (inlineReconstructAbort === controller) inlineReconstructAbort = null;
    reconstructingTimeline.value = false;
  }
}

// ===== Compact Permanent IPA Quick-Replace Grid + Clipboard Copy (T-08) =====
function quickIpaTitle(item: QuickIpaItem): string {
  const sym = item.display ?? item.symbol;
  if (item.category === 'tone' || item.category === 'prosody') {
    return t('research.main.quickTipInsert', { sym, name: item.nameZh });
  }
  const segment = primarySelectedEntry.value?.seg;
  if (item.category === 'diacritic') {
    if (segment && !g2pInputFocused.value) {
      return t('research.main.quickTipEdit', {
        sym,
        name: item.nameZh,
        action: t('research.main.quickActOverlay', { ipa: segment.ipa }),
      });
    }
    return t('research.main.quickTipInsert', { sym, name: item.nameZh });
  }
  if (segment) {
    const action = t('research.main.quickActReplace', { ipa: segment.ipa });
    return t('research.main.quickTipEdit', { sym, name: item.nameZh, action });
  }
  return t('research.main.quickTipCopy', { sym, name: item.nameZh });
}

function replaceSelectedWithIpa(item: QuickIpaItem, e?: MouseEvent): void {
  const isTextSymbol = item.category === 'tone' || item.category === 'prosody';
  const isMark = item.category === 'diacritic';
  if (item.category === 'tone') focusedQuickTone.value = item;
  else if (item.category === 'prosody') focusedQuickProsody.value = item;
  else if (isMark) focusedQuickDiacritic.value = item;
  else focusedQuickIpa.value = item;

  const clip = activeClip.value;
  const selected = new Set(store.selectedPhonemeIds.value);
  const insertDiacriticToText = isMark && (g2pInputFocused.value || !clip || !selected.size);

  if (isTextSymbol || insertDiacriticToText) {
    const copyOnlyText = Boolean(e && (e.ctrlKey || e.metaKey));
    const cleanSymbol = isMark ? item.symbol.replaceAll('\u25cc', '') : item.symbol;
    if (!copyOnlyText && cleanSymbol) {
      insertTextAtG2pCursor(cleanSymbol);
    }
    void copyTextToClipboard(cleanSymbol || item.symbol).then((copied) => {
      const sym = item.display ?? item.symbol;
      if (copyOnlyText) {
        store.pushToast(
          copied ? t('research.main.toastCopiedSym', { sym }) : t('research.main.toastClipErr'),
          copied ? 'info' : 'warning',
          2000,
        );
      } else {
        store.pushToast(t('research.main.toastInsertedSym', { copy: copied ? t('research.main.andCopied') : '', sym }), 'success', 2000);
      }
    });
    return;
  }

  const copyOnly = Boolean(e && (e.ctrlKey || e.metaKey)) || !clip || !selected.size;

  if (copyOnly) {
    void copyTextToClipboard(item.symbol).then((copied) => {
      store.pushToast(
        copied ? t('research.main.toastCopiedSym', { sym: item.display ?? item.symbol }) : t('research.main.toastClipErr'),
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
      store.pushToast(t('research.main.toastStopUnder11', { act: isMark ? t('research.main.actOverlay') : t('research.main.actReplace') }), 'warning', 2400);
      return;
    }
    targets.set(seg.id, symbol);
  }
  if (!targets.size) {
    void copyTextToClipboard(item.symbol).then((copied) => {
      store.pushToast(
        copied ? t('research.main.toastCopiedSym', { sym: item.display ?? item.symbol }) : t('research.main.toastClipErr'),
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
      syncSyllableAfterSegmentEdits(syl, prevIpa, replacedIdx, replacedIds);
    }
  }

  const res = store.executeCommand({
    type: 'clip.edit',
    label: isMark
      ? t('research.main.cmdOverlayPhones', { count: targets.size, sym: item.display ?? item.symbol })
      : t('research.main.cmdReplacePhones', { count: targets.size, sym: item.symbol }),
    payload: { clip: cloned },
  });
  if (res.ok) {
    void copyTextToClipboard(item.symbol);
    store.pushToast(
      isMark
        ? t('research.main.toastOverlaidPhones', { count: targets.size, sym: item.display ?? item.symbol })
        : t('research.main.toastReplacedPhones', { count: targets.size, sym: item.display ?? item.symbol }),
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
            quickAudition.value = { key: quickIpaKey(item.symbol), source: 'recorded' };
            return;
          }
        }
      } catch {
        if (request.signal.aborted) return;
      }
    }
    if (!canSynthesizeQuickIpa(item.symbol)) {
      store.pushToast(t('research.main.toastNoRecIpa', { sym: label }), 'warning');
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
    quickAudition.value = { key: quickIpaKey(item.symbol), source: 'vtl' };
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
    ? (followingSynthesis.value ? t('research.main.poseSrcSynthFrame') : t('research.main.poseSrcRecFrame'))
    : (primarySelectedEntry.value ? t('research.main.poseSrcSelected', { ipa: primarySelectedEntry.value.seg.ipa }) : t('research.main.poseSrcLive')),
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
      store.pushToast(t('research.main.toastVtlOffline'), 'warning', 3200);
      return;
    }
  }
  if (annotationRenderMode.value === 'neural') {
    store.pushToast(
      t('research.main.toastVtlLiveOn'),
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
    ? t('research.main.toastPoseSavedHint')
    : '';
  store.pushToast(
    info.createdNewSet
      ? t('research.main.toastPoseSavedNew', { set: info.setName, sym: info.symbol, hint: modeHint })
      : t('research.main.toastPoseSaved', { set: info.setName, sym: info.symbol, hint: modeHint }),
    'success',
    3800,
  );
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
  commitPose(delta, t('research.main.cmdDragTract'));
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
  commitPose({ ...pendingPose.value, [key]: value }, t('research.main.cmdTuneKey', { key, val: value.toFixed(2) }));
}

function resetSelectedPhonemePose(): void {
  if (followImportedTract.value || store.isPlaying.value) {
    store.pushToast(t('research.main.toastUnfollowToReset'), 'info', 2400);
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
      label: t('research.main.cmdResetSchwa'),
      payload: { params: schwa.params },
    });
    if (res.ok) {
      store.currentTractExtras.value = cloneTractExtras(schwa.extras);
      void store.requestVtlPose(schwa.params, speakerModel.value, schwa.extras);
      store.pushToast(t('research.main.toastResetSchwa'), 'success', 2000);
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
    label: t('research.main.cmdResetPhone', { ipa: entry.seg.ipa }),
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
    store.pushToast(t('research.main.toastResetPhone', { ipa: entry.seg.ipa }), 'success', 2000);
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
    const lexiconErhuaCounters = new Map<string, number>();
    return voqsReadingChunks(parsed).flatMap(chunk => reviewText(chunk.text, standard as MappingStandard, cmuLexicon.value,
      new Map(), kanaText === parsed.plainText ? kanaWords : undefined, {
        continuesSentence: chunk.continuesSentence,
        koLexicon: koText === parsed.plainText ? koWords : undefined,
        personalByLang,
        erhuaMode: 'unt',
        erhuaOverrides: erhuaOverrides.value,
        erhuaPairCounters: lexiconErhuaCounters,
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
  void currentLocale.value;
  const selection = currentLexiconSelection.value;
  if (!selection) return '';
  if (selection.language === 'en') return t('research.main.langTag.en');
  if (selection.language === 'ja') return t('research.main.langTag.ja');
  if (selection.language === 'ko') return t('research.main.langTag.ko');
  if (selection.language === 'ipa') return 'IPA';
  return savedDialects.value.find(pack => pack.id === selection.standard)?.name
    ?? mandarinStandardOptions.find(option => option.value === selection.standard)?.label
    ?? t('research.main.langTag.zh');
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
  return t('research.main.clipMeta', { count: clip.syllable_order.length, sec: durSec.toFixed(2) });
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
    store.pushToast(t('research.main.toastNoSaveEntry'), 'warning');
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
    store.pushToast(result.error ?? t('research.main.toastSaveEntryErr'), 'warning');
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
  const copyTip = result.createdDialectCopy ? t('research.main.toastCopyTip') : '';
  store.pushToast(
    t('research.main.toastSavedEntry', {
      word: result.savedWord ?? '',
      ipa: result.savedIpa ?? '',
      target: result.targetName ?? '',
      copy: copyTip,
    }),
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
    store.pushToast(result.error ?? t('research.main.toastSaveSylErr'), 'warning');
    return;
  }
  if (result.createdDialectCopy) {
    saveTargetDictionaryId.value = result.createdDialectCopy.id;
  }
  const unit = selection.syllableIndex === undefined ? '' : t('research.main.sylIndexUnit', { n: selection.syllableIndex + 1 });
  const copyTip = result.createdDialectCopy ? t('research.main.toastCopyTip') : '';
  store.pushToast(
    t('research.main.toastSavedSyl', {
      word: result.savedWord ?? '',
      unit,
      ipa: result.savedIpa ?? '',
      target: result.targetName ?? '',
      copy: copyTip,
    }),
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
    store.pushToast(t('research.main.toastExportPersonal', { name: activeBook.name }), 'success', 2200);
  } catch (err) {
    store.pushToast(err instanceof Error ? err.message : t('research.main.toastExportPersonalErr'), 'warning');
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
      store.pushToast(t('research.main.toastBadPersonalJson'), 'warning');
      return;
    }
    registerImportedDictionaryAliases(book.id, book.callAliases);
    runG2pReview();
    store.pushToast(t('research.main.toastImportPersonal', { name: book.name, count: Object.keys(book.entries).length }), 'success', 2800);
  } catch {
    store.pushToast(t('research.main.toastReadPersonalErr'), 'warning');
  }
}

const newBookNameDraft = ref('');
function handleCreateLexiconBook(): void {
  const id = createUserLexiconBook(newBookNameDraft.value);
  if (!id) {
    store.pushToast(t('research.main.toastNeedUniqueBook'), 'warning');
    return;
  }
  newBookNameDraft.value = '';
  store.pushToast(t('research.main.toastCreatedBook'), 'success', 2000);
}

// ===== 2x2 PTB Scientific Physics & Acoustic Vowel Space Quad =====
const importedDisplayedPose = shallowRef<Record<string, unknown> | null>(null);
let trajectoryPrefetchAbort: AbortController | null = null;
let trajectoryPrefetchBusy = false;
let trajectoryPrefetchRetryTimer = 0;
let trajectoryDirectSeq = 0;
let trajectoryDirectInFlight = false;
let lastAppliedTrajectoryIdx = -1;

function buildTrajectoryPoseRequest(frame: AnnotationTractFrame, spk = speakerModel.value): PoseRequest {
  const ex = pendingExtras.value ?? store.currentTractExtras.value;
  const extras = cloneTractExtras(ex);
  if (typeof frame.larynx_height === 'number' && Number.isFinite(frame.larynx_height)) {
    extras.larynx_height = frame.larynx_height;
  }
  if (typeof frame.manual_root === 'boolean') {
    extras.manual_root = frame.manual_root;
  }
  return {
    speaker: spk,
    section_count: 65,
    params: frame.params,
    ...extras,
  };
}

function quantizeTrajectoryIdx(idx: number, length: number, playing: boolean): number {
  if (length <= 0 || idx < 0) return -1;
  const clamped = Math.max(0, Math.min(length - 1, idx));
  if (!playing) return clamped;
  // 25 Hz playback stride (40 ms/frame) keeps full-3D VTL pose-batch 2x ahead of realtime.
  return clamped & ~1;
}

function findNearestCachedTrajectoryPose(
  frames: readonly AnnotationTractFrame[],
  targetIdx: number,
  spk: string,
  maxRadius = 2,
): { idx: number; state: Record<string, unknown> } | null {
  for (let delta = 0; delta <= maxRadius; delta++) {
    const candidates = delta === 0 ? [targetIdx] : [targetIdx - delta, targetIdx + delta];
    for (const cand of candidates) {
      if (cand < 0 || cand >= frames.length) continue;
      const hit = getCachedVtlPose(buildTrajectoryPoseRequest(frames[cand], spk));
      if (hit) {
        return { idx: cand, state: (hit.state as Record<string, unknown>) ?? hit };
      }
    }
  }
  return null;
}

function applyResolvedTrajectoryPose(state: Record<string, unknown>, frameIdx?: number): void {
  const snap = state as unknown as PtbPoseSnapshot;
  if (snap?.centerline?.length && !userPinnedSection.value) {
    const summary = computeAreaReadouts(snap);
    if (summary) activeSectionIdx.value = summary.aminIdx;
  }
  if (typeof frameIdx === 'number') {
    lastAppliedTrajectoryIdx = frameIdx;
  }
  importedDisplayedPose.value = state;
}

function clearTrajectoryPrefetchRetry(): void {
  if (trajectoryPrefetchRetryTimer) {
    window.clearTimeout(trajectoryPrefetchRetryTimer);
    trajectoryPrefetchRetryTimer = 0;
  }
}

function triggerTrajectoryPrefetch(startIndex: number): void {
  const frames = displayedTractFrames.value;
  if (!frames?.length || (store.engineStatus.value !== 'python-vtl' && store.engineStatus.value !== 'wasm-vtl')) return;
  const playing = store.isPlaying.value;
  const stride = playing ? 2 : 1;
  const safeStart = quantizeTrajectoryIdx(startIndex, frames.length, playing);
  if (safeStart < 0) return;
  const spk = speakerModel.value;
  const winStart = playing ? safeStart : Math.max(0, safeStart - 8);
  const winEnd = Math.min(frames.length, playing ? safeStart + 64 : safeStart + 16);
  const uncached: PoseRequest[] = [];
  for (let i = winStart; i < winEnd; i += stride) {
    const req = buildTrajectoryPoseRequest(frames[i], spk);
    if (!isVtlPosePendingOrCached(req)) uncached.push(req);
  }
  if (!uncached.length || trajectoryPrefetchBusy) return;
  clearTrajectoryPrefetchRetry();
  if (!trajectoryPrefetchAbort || trajectoryPrefetchAbort.signal.aborted) {
    trajectoryPrefetchAbort = new AbortController();
  }
  const signal = trajectoryPrefetchAbort.signal;
  const batchLimit = annotationSynthesizing.value ? 8 : 24;
  const batch = uncached.slice(0, batchLimit);
  trajectoryPrefetchBusy = true;
  void prefetchVtlPoseBatch(batch, { signal, maxBatchSize: batchLimit })
    .then((fetchedCount) => {
      trajectoryPrefetchBusy = false;
      if (signal.aborted) return;
      // Refresh active frame immediately if it (or an immediate neighbor) just landed in cache
      const curRawIdx = activeTrajectoryIndex.value;
      const curFrames = displayedTractFrames.value;
      if (curRawIdx >= 0 && curFrames?.length) {
        const curIdx = quantizeTrajectoryIdx(curRawIdx, curFrames.length, store.isPlaying.value);
        const curHit = findNearestCachedTrajectoryPose(curFrames, curIdx, speakerModel.value, 2);
        if (curHit && curHit.state !== importedDisplayedPose.value) {
          applyResolvedTrajectoryPose(curHit.state, curHit.idx);
        }
        // Keep sliding window topped up during playback (back off briefly if backend returned 0)
        if (store.isPlaying.value) {
          const nextLimit = Math.min(curFrames.length, curIdx + 56);
          let nextUnfilled = -1;
          for (let i = curIdx; i < nextLimit; i += 2) {
            if (!isVtlPosePendingOrCached(buildTrajectoryPoseRequest(curFrames[i], speakerModel.value))) {
              nextUnfilled = i;
              break;
            }
          }
          if (nextUnfilled >= 0) {
            if (fetchedCount > 0) {
              triggerTrajectoryPrefetch(nextUnfilled);
            } else {
              clearTrajectoryPrefetchRetry();
              trajectoryPrefetchRetryTimer = window.setTimeout(() => {
                trajectoryPrefetchRetryTimer = 0;
                if (store.isPlaying.value && activeTrajectoryIndex.value >= 0) {
                  triggerTrajectoryPrefetch(activeTrajectoryIndex.value);
                }
              }, 400);
            }
          }
        }
      }
    })
    .catch(() => {
      trajectoryPrefetchBusy = false;
    });
}

// Warm-prefetch opening frames as soon as a trajectory is available or playback starts
watch(
  [displayedTractFrames, speakerModel, () => store.engineStatus.value, () => store.isPlaying.value],
  ([frames, , eng, playing], prev) => {
    if (prev && (frames !== prev[0] || speakerModel.value !== prev[1])) {
      clearTrajectoryPrefetchRetry();
      trajectoryPrefetchAbort?.abort();
      trajectoryPrefetchAbort = null;
      trajectoryPrefetchBusy = false;
      trajectoryDirectInFlight = false;
      lastAppliedTrajectoryIdx = -1;
    }
    if (prev && playing !== prev[3]) {
      lastAppliedTrajectoryIdx = -1;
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
  ([rawIdx, fallback, frames, spk, eng]) => {
    if (rawIdx >= 0 && frames?.length) {
      if (eng !== 'python-vtl' && eng !== 'wasm-vtl') return;
      const playing = store.isPlaying.value;
      const idx = quantizeTrajectoryIdx(rawIdx, frames.length, playing);
      if (idx < 0 || !frames[idx]) return;
      const req = buildTrajectoryPoseRequest(frames[idx], spk);
      const cached = getCachedVtlPose(req);
      if (cached) {
        const resolved = (cached.state as Record<string, unknown>) ?? cached;
        if (resolved !== importedDisplayedPose.value) {
          applyResolvedTrajectoryPose(resolved, idx);
        }
        if (playing) {
          triggerTrajectoryPrefetch(idx + 2);
        }
        return;
      }
      // During playback, render an adjacent cached frame if available and kick lookahead batch
      // without flooding /vtl/pose at 50 req/sec or discarding responses on frame tick.
      if (playing) {
        const nearby = findNearestCachedTrajectoryPose(frames, idx, spk, 2);
        if (nearby && nearby.state !== importedDisplayedPose.value && (nearby.idx >= lastAppliedTrajectoryIdx || !importedDisplayedPose.value)) {
          applyResolvedTrajectoryPose(nearby.state, nearby.idx);
        }
        triggerTrajectoryPrefetch(idx);
        if (!trajectoryDirectInFlight) {
          trajectoryDirectInFlight = true;
          const capturedFrames = frames;
          const capturedIdx = idx;
          void resolveVtlPose(req, { retries: 1, timeoutMs: 8000 })
            .then((ans) => {
              if (!ans || displayedTractFrames.value !== capturedFrames || !followingPlayheadTrajectory.value) return;
              if (!importedDisplayedPose.value || capturedIdx >= lastAppliedTrajectoryIdx || !store.isPlaying.value) {
                applyResolvedTrajectoryPose((ans.state as Record<string, unknown>) ?? ans, capturedIdx);
              }
            })
            .finally(() => {
              trajectoryDirectInFlight = false;
            });
        }
        return;
      }
      // Paused scrub/step cache miss: exact frame fetch + lookahead batch
      const seq = ++trajectoryDirectSeq;
      triggerTrajectoryPrefetch(idx);
      void resolveVtlPose(req).then((ans) => {
        if (!ans || seq !== trajectoryDirectSeq || activeTrajectoryIndex.value !== rawIdx) return;
        applyResolvedTrajectoryPose((ans.state as Record<string, unknown>) ?? ans, idx);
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
    lastAppliedTrajectoryIdx = -1;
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
  const raw = activeScrubTractParams.value
    ? (importedDisplayedPose.value ?? store.currentTractState.value)
    : store.currentTractState.value;
  if (raw && typeof raw === 'object') return raw as unknown as PtbPoseSnapshot;

  return null;
});

type AcousticCardId = 'area' | 'transfer' | 'section' | 'vowel';
const acousticCards = computed<ReadonlyArray<{ id: AcousticCardId; label: string; title: string }>>(() => [
  { id: 'area', label: t('research.main.card.areaLbl'), title: t('research.main.card.areaTitle') },
  { id: 'transfer', label: t('research.main.card.tfLbl'), title: t('research.main.card.tfTitle') },
  { id: 'section', label: t('research.main.card.secLbl'), title: t('research.main.card.secTitle') },
  { id: 'vowel', label: t('research.main.card.vowelLbl'), title: t('research.main.card.vowelTitle') },
]);
const openAcousticCards = ref(new Set<AcousticCardId>(['area', 'transfer', 'section', 'vowel']));
const acousticFontScale = computed(() => openAcousticCards.value.size === acousticCards.value.length ? 0.92 : 1);

function toggleAcousticCard(id: AcousticCardId) {
  const next = new Set(openAcousticCards.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  openAcousticCards.value = next;
}

function openAllAcousticCards() {
  openAcousticCards.value = new Set(acousticCards.value.map(card => card.id));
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
      await commitPose(horizontal?{}:{[key]:value},horizontal?t('research.main.cmdLipWidth'):t('research.main.cmdTongueSide', { key }));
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
      name: (mode === 'transfer' ? t('research.main.vowelSec65', {
        spk: speaker,
        adapt: measured.anatomy_adaptation === 'native_landmarks' ? t('research.main.vowelJd2Adapt') : '',
      }) : '')
        + t('research.main.vowelCoreMeta', {
          id: point.id,
          start: point.core_start_s.toFixed(2),
          end: point.core_end_s.toFixed(2),
          frames: point.frames,
        }),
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
          name: t('research.main.vowelPoseMeta', { spk: speaker, set: bySet }) }))];
        vowelOmissions.value.peaks += result.omitted.filter(point => point.code === 'missing_peaks').length;
        vowelOmissions.value.invalid += result.omitted.filter(point => point.code === 'invalid_pose').length;
      }
    }
  } catch (error) {
    if (!request.signal.aborted) vowelReferenceError.value = error instanceof Error ? error.message : t('research.main.errVowelRef');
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
    () => currentLocale.value,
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
  [speakerModel, vowelReferenceMode, selectedIpaPoseSetId, customIpaPoses, ipaPoseSets, currentLocale],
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
const annotationSynthesisLabel = computed(() =>
  annotationRenderMode.value === 'neural' ? t('research.main.renderMode.neural') : t('research.main.renderMode.physical'),
);
const annotationAudioLabel = computed(() => {
  if (annotationPlaybackSource.value === 'edited') return t('research.main.audioLblEdited');
  if (annotationPlaybackSource.value === 'recording') {
    const recording = loadedAnnotationRecording.value;
    if (recording?.denoised) return t('research.main.audioLblDenoised');
    return t('research.main.audioLblRaw');
  }
  const result = hasSynthesizedRecording.value ? displayedAnnotationRender.value?.provenance : undefined;
  const hardware = result?.device === 'cuda' ? 'GPU' : result?.device === 'cpu' ? 'CPU' : '';
  const renderMode = result?.mode ?? annotationRenderMode.value;
  const speakerBadge =
    renderMode === 'neural' && store.customSpeakerAudioBase64.value
      ? store.customSpeakerName.value
      : renderMode === 'neural' && shouldUseAnnotationSourceSpeaker(returnSource.value)
        ? t('research.main.spkBadgeKeepRaw')
        : result?.voiceProfile === 'default-female'
          ? t('research.main.spkDefaultFemale')
          : result?.voiceProfile === 'default-male' || result?.voiceProfile === 'jingjing-lecture'
            ? DEFAULT_SPEAKER_REFERENCE_NAME
            : '';
  const references = [...new Set(result?.recordedArticulation?.map(span =>
    '[' + span.ipa + '] ' + (span.reference_position === 'intervocalic' ? t('research.main.refPosIntervocalic') : span.reference_position === 'onset' ? t('research.main.refPosOnset') : t('research.main.refPosSolo'))))];
  return [result?.sourceBadge ?? annotationSynthesisLabel.value, hardware,
    speakerBadge, references.length ? t('research.main.badgeDynRef', { refs: references.join(' / ') }) : '',
    result?.protectedIpaPoses?.length ? t('research.main.badgeProtected', { list: result.protectedIpaPoses.map(ipa => '[' + ipa + ']').join(' / ') }) : '',
    result?.articulationModel ?? (result?.articulationSource === 'reference' ? t('research.main.badgeWarpTraj') : ''),
    result?.ignoredGeometryFields?.length ? t('research.main.badgeIgnoredGeom') : '',
    !hasSynthesizedRecording.value ? t('research.main.pillPending') : '']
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
    store.pushToast(t('research.main.toastCompileFirst'), 'info');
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

function resolveActiveTransportSelection(): { start: number; end: number } | null {
  const timeRange = timelineTimeRangeSmp.value;
  if (timeRange && timeRange.endSmp - timeRange.startSmp >= msToSamples(15)) {
    return { start: timeRange.startSmp, end: timeRange.endSmp };
  }
  const clip = activeClip.value;
  if (!clip) return null;
  const selPhoneIds = store.selectedPhonemeIds.value;
  if (selPhoneIds.length > 1) {
    const idSet = new Set(selPhoneIds);
    let minSmp = Infinity;
    let maxSmp = -Infinity;
    for (const sid of clip.syllable_order) {
      const syl = clip.syllables[sid];
      if (!syl) continue;
      for (const seg of syl.segments) {
        if (!idSet.has(seg.id)) continue;
        if (seg.start_smp < minSmp) minSmp = seg.start_smp;
        if (seg.end_smp > maxSmp) maxSmp = seg.end_smp;
      }
    }
    if (Number.isFinite(minSmp) && maxSmp - minSmp >= msToSamples(15)) {
      return { start: minSmp, end: maxSmp };
    }
  }
  const selSylIds = timelineSelectedSyllableIds.value;
  if (selSylIds.length > 1) {
    let minSmp = Infinity;
    let maxSmp = -Infinity;
    for (const sid of selSylIds) {
      const syl = clip.syllables[sid];
      if (!syl) continue;
      if (syl.start_smp < minSmp) minSmp = syl.start_smp;
      if (syl.end_smp > maxSmp) maxSmp = syl.end_smp;
    }
    if (Number.isFinite(minSmp) && maxSmp - minSmp >= msToSamples(15)) {
      return { start: minSmp, end: maxSmp };
    }
  }
  return null;
}

async function toggleTransportPlay(): Promise<void> {
  const intent = ++annotationPlaybackIntent;
  if (store.isPlaying.value) {
    store.stopPlayback();
    return;
  }
  const nearEndSmp = msToSamples(80);
  const sel = resolveActiveTransportSelection();

  if (annotationPlaybackSource.value === 'synthesis') {
    const clip = activeClip.value;
    const cachedRender = displayedAnnotationRender.value;
    if (hasSynthesizedRecording.value && cachedRender) {
      const start = cachedRender.start;
      const end = start + Math.round(cachedRender.buffer.duration * SAMPLE_RATE_HZ);
      const win = resolvePlaybackWindow({
        playhead: store.playheadSmp.value,
        totalStart: start,
        totalEnd: end,
        selection: sel,
        nearEndTolerance: nearEndSmp,
      });
      if (!win) return;
      maybeShowFirstUserSynthesisNotice();
      await store.playAudioBuffer(cachedRender.buffer, {
        playheadStartSmp: win.start,
        offsetSeconds: Math.max(0, (win.start - start) / SAMPLE_RATE_HZ),
        durationSeconds: Math.max(0.01, (win.end - win.start) / SAMPLE_RATE_HZ),
        voiceAutoGain: synthesisGainMode.value === 'peak',
      });
      return;
    }

    if (sel && clip) {
      const win = resolvePlaybackWindow({
        playhead: store.playheadSmp.value,
        totalStart: clip.start_smp,
        totalEnd: clip.end_smp,
        selection: sel,
        nearEndTolerance: nearEndSmp,
      });
      if (win) {
        await playTimelineSelection({ startSmp: win.start, endSmp: win.end, gain: 1 });
        return;
      }
    }

    const playFromStart = !clip || store.playheadSmp.value <= clip.start_smp + msToSamples(40) || store.playheadSmp.value >= clip.end_smp - nearEndSmp;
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
  const win = resolvePlaybackWindow({
    playhead: store.playheadSmp.value,
    totalStart: start,
    totalEnd: end,
    selection: sel,
    nearEndTolerance: nearEndSmp,
  });
  if (!win) return;
  await store.playAudioBuffer(buffer, {
    playheadStartSmp: win.start,
    offsetSeconds: Math.max(0, (win.start - start) / SAMPLE_RATE_HZ),
    durationSeconds: Math.max(0.01, (win.end - win.start) / SAMPLE_RATE_HZ),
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
const batchPhoneMenuOpen = ref(false);
const batchPhoneBtnRef = ref<HTMLButtonElement | null>(null);
const batchPhonePopoverRef = ref<InstanceType<typeof ResearchPhonemeBatchPopover> | null>(null);
const batchPhoneMenuStyle = ref<ReturnType<typeof positionDictionaryPopover>>({});
const timelineSelectedSyllableIds = ref<string[]>([]);
const timelineTimeRangeSmp = ref<{ startSmp: number; endSmp: number } | null>(null);
const experimentSyllableSnapshots = new Map<string, Map<string, Syllable>>();
const experimentSnapshotRev = ref(0);

function activeClipSnapshotKey(): string {
  return `${store.project.value.id}::${activeClip.value?.id ?? ''}`;
}

function clearActiveClipExperimentSnapshots(): void {
  const key = activeClipSnapshotKey();
  if (experimentSyllableSnapshots.delete(key)) {
    experimentSnapshotRev.value++;
  }
}

const activeClipOriginalSnapshots = computed<ReadonlyMap<string, Syllable>>(() => {
  void experimentSnapshotRev.value;
  return experimentSyllableSnapshots.get(activeClipSnapshotKey()) ?? new Map<string, Syllable>();
});

const batchableClipSyllableCount = computed(() =>
  countBatchableClipSyllables(activeClip.value, activeClipOriginalSnapshots.value),
);

const selectedBatchSyllableIds = computed<string[]>(() => {
  const clip = activeClip.value;
  if (!clip) return [];
  const snapshots = activeClipOriginalSnapshots.value;
  if (timelineSelectedSyllableIds.value.length > 0) {
    return timelineSelectedSyllableIds.value.filter((id) => {
      const syl = clip.syllables[id];
      return Boolean(syl && isBatchableClipSyllable(syl, snapshots));
    });
  }
  const phoneIds = store.selectedPhonemeIds.value;
  if (phoneIds.length > 0) {
    const phoneSet = new Set(phoneIds);
    const out: string[] = [];
    for (const sid of clip.syllable_order) {
      const syl = clip.syllables[sid];
      if (!syl || !isBatchableClipSyllable(syl, snapshots)) continue;
      if (syl.segments.some((seg) => phoneSet.has(seg.id))) {
        out.push(sid);
      }
    }
    if (out.length > 0) return out;
  }
  const focusedId = store.selectedSyllableId.value;
  if (focusedId) {
    const syl = clip.syllables[focusedId];
    if (syl && isBatchableClipSyllable(syl, snapshots)) return [focusedId];
  }
  return [];
});

const hasMultiBatchSelection = computed(() =>
  selectedBatchSyllableIds.value.length > 1 && selectedBatchSyllableIds.value.length < batchableClipSyllableCount.value,
);

const hasBatchTimingConstraintHint = computed(() =>
  activeEqualDurationMode.value === 'on' ||
  (activeEqualDurationMode.value === 'auto' && lastEffectiveEqualDurationMs.value !== undefined),
);

function describeClipPhonemeBatchOp(op: PhonemeBatchOperation): string {
  switch (op.kind) {
    case 'delete_onset': return t('studio.arranger.pbatchOp.deleteOnset');
    case 'replace_onset': return t('studio.arranger.pbatchOp.replaceOnset');
    case 'replace_syllable': return t('studio.arranger.pbatchOp.replaceSyllable');
    case 'replace_rime': return t('studio.arranger.pbatchOp.replaceRime');
    case 'keep_nucleus_only': return t('studio.arranger.pbatchOp.keepNucleus');
    case 'delete_coda': return t('studio.arranger.pbatchOp.deleteCoda');
    case 'replace_coda': return t('studio.arranger.pbatchOp.replaceCoda');
    case 'mute_syllable': return t('studio.arranger.pbatchOp.muteSyllable');
  }
}

function syncClipSelectionAfterBatch(nextClip: Clip): void {
  const validSegIds = new Set<string>();
  for (const sid of nextClip.syllable_order) {
    const syl = nextClip.syllables[sid];
    if (!syl) continue;
    for (const seg of syl.segments) validSegIds.add(seg.id);
  }
  const keptPhones = store.selectedPhonemeIds.value.filter((id) => validSegIds.has(id));
  if (keptPhones.length > 0) {
    store.selectedPhonemeIds.value = keptPhones;
    return;
  }
  const focusSylId = nextClip.syllables[store.selectedSyllableId.value]
    ? store.selectedSyllableId.value
    : (nextClip.syllable_order[0] ?? '');
  store.selectedSyllableId.value = focusSylId;
  const firstSeg = focusSylId ? nextClip.syllables[focusSylId]?.segments[0] : undefined;
  store.selectedPhonemeIds.value = firstSeg ? [firstSeg.id] : [];
}

function applyClipPhonemeBatch(payload: {
  operation: PhonemeBatchOperation;
  scope: 'selection' | 'all';
  targetSyllableIds?: ReadonlySet<string>;
  plan: Extract<ClipBatchTransformPlan, { ok: true }>;
}): void {
  const clip = activeClip.value;
  if (!clip) return;
  const { plan, operation, scope } = payload;
  if (plan.changedCount === 0) {
    store.pushToast(t('studio.arranger.toastPbatchNone'), 'info', 2200);
    return;
  }

  const snapKey = activeClipSnapshotKey();
  const existingMap = experimentSyllableSnapshots.get(snapKey);
  const newlyCaptured = new Map<string, Syllable>();
  for (const sylId of plan.touchedSyllableIds) {
    if (existingMap?.has(sylId)) continue;
    const orig = clip.syllables[sylId];
    if (orig) newlyCaptured.set(sylId, cloneSyllableSnapshot(orig));
  }

  const prevSkeleton = speechTimingBaseSkeleton;
  const prevStamp = lastSpeechTimingStamp;
  const nextSkeleton = captureSpeechTimingSkeleton(plan.nextClip, speechRate.value);
  const nextStamp = computeClipTimingStamp(plan.nextClip);
  const opLabel = describeClipPhonemeBatchOp(operation);

  const commitSnapshots = () => {
    if (newlyCaptured.size === 0) return;
    let map = experimentSyllableSnapshots.get(snapKey);
    if (!map) {
      map = new Map<string, Syllable>();
      experimentSyllableSnapshots.set(snapKey, map);
    }
    for (const [id, snap] of newlyCaptured) map.set(id, cloneSyllableSnapshot(snap));
    experimentSnapshotRev.value++;
  };

  const rollbackSnapshots = () => {
    if (newlyCaptured.size === 0) return;
    const map = experimentSyllableSnapshots.get(snapKey);
    if (!map) return;
    for (const id of newlyCaptured.keys()) map.delete(id);
    if (map.size === 0) experimentSyllableSnapshots.delete(snapKey);
    experimentSnapshotRev.value++;
  };

  store.stopPlayback();
  const res = store.executeCommand(
    {
      type: 'clip.edit',
      label: opLabel,
      payload: { clip: plan.nextClip },
    },
    {
      localEdit: {
        undo: () => {
          rollbackSnapshots();
          speechTimingBaseSkeleton = prevSkeleton;
          lastSpeechTimingStamp = prevStamp;
        },
        redo: () => {
          commitSnapshots();
          speechTimingBaseSkeleton = nextSkeleton;
          lastSpeechTimingStamp = nextStamp;
        },
      },
    },
  );
  if (!res.ok) return;

  commitSnapshots();
  speechTimingBaseSkeleton = nextSkeleton;
  lastSpeechTimingStamp = nextStamp;
  store.clearAnnotationAudio();
  syncClipSelectionAfterBatch(plan.nextClip);
  const scopeLabel = scope === 'selection'
    ? t('research.pbatch.toastScopeSelection')
    : t('research.pbatch.toastScopeAll');
  store.pushToast(
    t('studio.arranger.toastPbatchDone', {
      scope: scopeLabel,
      changed: plan.changedCount,
      op: opLabel,
      skipped: plan.skippedCount,
    }),
    'success',
    2600,
  );
}

function restoreClipPhonemeBatch(payload: {
  scope: 'selection' | 'all';
  targetSyllableIds?: ReadonlySet<string>;
}): void {
  const clip = activeClip.value;
  if (!clip) return;
  const snapKey = activeClipSnapshotKey();
  const map = experimentSyllableSnapshots.get(snapKey);
  if (!map || map.size === 0) {
    store.pushToast(t('studio.arranger.toastPbatchNoRestore'), 'info', 2200);
    return;
  }

  const restorePlan = planRestoreClipExperimentSyllables(clip, map, payload.targetSyllableIds);
  if (restorePlan.changedCount === 0) {
    store.pushToast(t('studio.arranger.toastPbatchNoRestore'), 'info', 2200);
    return;
  }

  const removedSnapshots = new Map<string, Syllable>();
  for (const id of restorePlan.restoredSyllableIds) {
    const snap = map.get(id);
    if (snap) removedSnapshots.set(id, cloneSyllableSnapshot(snap));
  }

  const prevSkeleton = speechTimingBaseSkeleton;
  const prevStamp = lastSpeechTimingStamp;
  const nextSkeleton = captureSpeechTimingSkeleton(restorePlan.nextClip, speechRate.value);
  const nextStamp = computeClipTimingStamp(restorePlan.nextClip);

  const removeRestoredFromMap = () => {
    const current = experimentSyllableSnapshots.get(snapKey);
    if (!current) return;
    for (const id of removedSnapshots.keys()) current.delete(id);
    if (current.size === 0) experimentSyllableSnapshots.delete(snapKey);
    experimentSnapshotRev.value++;
  };

  const reinsertRemovedToMap = () => {
    let current = experimentSyllableSnapshots.get(snapKey);
    if (!current) {
      current = new Map<string, Syllable>();
      experimentSyllableSnapshots.set(snapKey, current);
    }
    for (const [id, snap] of removedSnapshots) current.set(id, cloneSyllableSnapshot(snap));
    experimentSnapshotRev.value++;
  };

  store.stopPlayback();
  const res = store.executeCommand(
    {
      type: 'clip.edit',
      label: t('research.pbatch.cmdRestore'),
      payload: { clip: restorePlan.nextClip },
    },
    {
      localEdit: {
        undo: () => {
          reinsertRemovedToMap();
          speechTimingBaseSkeleton = prevSkeleton;
          lastSpeechTimingStamp = prevStamp;
        },
        redo: () => {
          removeRestoredFromMap();
          speechTimingBaseSkeleton = nextSkeleton;
          lastSpeechTimingStamp = nextStamp;
        },
      },
    },
  );
  if (!res.ok) return;

  removeRestoredFromMap();
  speechTimingBaseSkeleton = nextSkeleton;
  lastSpeechTimingStamp = nextStamp;
  store.clearAnnotationAudio();
  syncClipSelectionAfterBatch(restorePlan.nextClip);
  store.pushToast(t('research.pbatch.toastRestored', { count: restorePlan.changedCount }), 'success', 2400);
}

const isPlayingReversed = ref(false);
const reversingAudioBusy = ref(false);
const canReverseAudio = computed(() =>
  Boolean(store.annotationAudioBuffer.value || canSynthesizeAnnotation.value),
);

watch(
  () => store.isPlaying.value,
  (playing) => {
    if (!playing) isPlayingReversed.value = false;
  },
);

function reverseClipPhonemes(payload: {
  scope: 'selection' | 'all';
  targetSyllableIds?: ReadonlySet<string>;
}): void {
  const clip = activeClip.value;
  if (!clip) return;
  const plan = planReverseProjectPhonemes(store.project.value, clip.id, payload.targetSyllableIds);
  if (!plan.ok) {
    store.pushToast(t('research.pbatch.toastReverseTooFew'), 'info', 2200);
    return;
  }

  store.stopPlayback();
  isPlayingReversed.value = false;
  const beforeAux = captureCutAuxSnapshot();
  const prevSkeleton = speechTimingBaseSkeleton;
  const prevStamp = lastSpeechTimingStamp;
  const nextSkeleton = captureSpeechTimingSkeleton(plan.nextClip, speechRate.value);
  const nextStamp = computeClipTimingStamp(plan.nextClip);

  // Preserve custom speaker timbre from reconstructed source while clearing forward reference trajectories
  // so re-synthesis renders the newly reversed phoneme sequence cleanly.
  const curSrc = annotationSource.value;
  const nextSource =
    curSrc && curSrc.projectId === store.project.value.id && curSrc.baseline.id === clip.id && curSrc.speakerWavBase64
      ? {
          projectId: curSrc.projectId,
          baseline: JSON.parse(JSON.stringify(plan.nextClip)) as Clip,
          controls: JSON.stringify(currentAnnotationControls(plan.nextProject)),
          origin: curSrc.origin,
          target: curSrc.target,
          speakerWavBase64: curSrc.speakerWavBase64,
        }
      : null;

  const afterAux: CutAuxSnapshot = {
    recording: null,
    source: nextSource,
    tractFrames: [],
    playbackSource: 'synthesis',
    audioBuffer: null,
    editedAudio: null,
  };

  const res = store.executeCommand(
    {
      type: 'project.replace',
      label: t('research.pbatch.funReversePhonesBtn'),
      payload: { project: plan.nextProject },
    },
    {
      localEdit: {
        undo: () => {
          applyCutAuxSnapshot(beforeAux);
          speechTimingBaseSkeleton = prevSkeleton;
          lastSpeechTimingStamp = prevStamp;
        },
        redo: () => {
          applyCutAuxSnapshot(afterAux);
          speechTimingBaseSkeleton = nextSkeleton;
          lastSpeechTimingStamp = nextStamp;
        },
      },
    },
  );
  if (!res.ok) return;

  applyCutAuxSnapshot(afterAux);
  speechTimingBaseSkeleton = nextSkeleton;
  lastSpeechTimingStamp = nextStamp;
  syncClipSelectionAfterBatch(plan.nextClip);
  store.pushToast(
    t('research.pbatch.toastReversedPhones', {
      phones: plan.reversedPhonemeCount,
      syls: plan.reversedSyllableCount,
    }),
    'success',
    3200,
  );
}

async function toggleReverseAudioPlayback(): Promise<void> {
  if (isPlayingReversed.value && store.isPlaying.value) {
    store.stopPlayback();
    isPlayingReversed.value = false;
    return;
  }
  if (reversingAudioBusy.value) return;

  const intent = ++annotationPlaybackIntent;
  store.stopPlayback();
  isPlayingReversed.value = false;

  let sourceBuffer: AudioBuffer | null = null;
  if (annotationPlaybackSource.value === 'synthesis' && !hasSynthesizedRecording.value) {
    reversingAudioBusy.value = true;
    try {
      const rendered = await renderCurrentAnnotation();
      if (!rendered || intent !== annotationPlaybackIntent || rendered.key !== annotationRenderKey.value) return;
      applyAnnotationRender(rendered);
      maybeShowFirstUserSynthesisNotice();
      sourceBuffer = rendered.buffer;
    } finally {
      reversingAudioBusy.value = false;
    }
  } else {
    sourceBuffer = store.annotationAudioBuffer.value ?? displayedAnnotationRender.value?.buffer ?? null;
    if (!sourceBuffer && canSynthesizeAnnotation.value) {
      reversingAudioBusy.value = true;
      try {
        const rendered = await renderCurrentAnnotation();
        if (!rendered || intent !== annotationPlaybackIntent || rendered.key !== annotationRenderKey.value) return;
        applyAnnotationRender(rendered);
        maybeShowFirstUserSynthesisNotice();
        sourceBuffer = rendered.buffer;
      } finally {
        reversingAudioBusy.value = false;
      }
    }
  }

  if (!sourceBuffer || sourceBuffer.length < 2) {
    store.pushToast(t('research.pbatch.toastReverseAudioNoSource'), 'info', 2400);
    return;
  }
  if (intent !== annotationPlaybackIntent) return;

  const reversed = reverseAudioBuffer(sourceBuffer);
  isPlayingReversed.value = true;
  store.pushToast(
    t('research.pbatch.toastReverseAudioPlaying', { sec: reversed.duration.toFixed(2) }),
    'info',
    2400,
  );
  await store.playAudioBuffer(reversed, {
    gain: 1,
    playheadStartSmp: activeClip.value?.start_smp ?? 0,
    voiceAutoGain: synthesisGainMode.value === 'peak',
    onEnded: () => {
      isPlayingReversed.value = false;
    },
  });
}
const jaPopoverProsodyTag = computed(() =>
  routedLanguageDictionaryId('ja') === 'kana' ? t('research.main.jaProsodyKana') : t('research.main.jaProsodyNeural'),
);

const annotationSendItems = computed<SendAudioMenuItem[]>(() => {
  const busy = sendingAudio.value || compilingText.value;
  return [
    {
      id: 'studio',
      label: returnSource.value?.origin ? t('research.main.returnToStage') : t('research.main.send.studio'),
      icon: 'stage',
      disabled: busy,
    },
    {
      id: 'arranger',
      label: t('research.main.send.arranger'),
      icon: 'piano',
      disabled: busy,
    },
    {
      id: 'mixer',
      label: t('research.main.send.mixer'),
      icon: 'sliders',
      dividerBefore: true,
      disabled: busy,
    },
    {
      id: 'mixerA',
      label: t('research.main.send.mixerA'),
      icon: 'sliders',
      badge: 'A',
      disabled: busy,
    },
    {
      id: 'mixerB',
      label: t('research.main.send.mixerB'),
      icon: 'sliders',
      badge: 'B',
      disabled: busy,
    },
    {
      id: 'continuumA',
      label: t('research.main.send.contA'),
      icon: 'sliders',
      badge: 'A',
      dividerBefore: true,
      disabled: busy,
    },
    {
      id: 'continuumB',
      label: t('research.main.send.contB'),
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

watchEffect((onCleanup) => {
  const button = batchPhoneMenuOpen.value ? batchPhoneBtnRef.value : null;
  const panel = batchPhoneMenuOpen.value ? (batchPhonePopoverRef.value?.rootEl ?? null) : null;
  const scale = store.pageScale.value;
  if (!button || !panel) return;

  const position = () => {
    const rect = button.getBoundingClientRect();
    const viewportWidth = window.innerWidth / scale;
    const viewportHeight = window.innerHeight / scale;
    const spaceAbove = rect.top / scale - 14;
    const spaceBelow = viewportHeight - rect.bottom / scale - 14;
    // On compact screens where the toolbar sits mid-screen and both above/below are < 520px,
    // anchor below the global top bar so the full preview & Apply footer stay visible without clipping.
    if (Math.max(spaceAbove, spaceBelow) < 520) {
      const margin = 8;
      const topOffset = 46;
      const panelWidth = panel.offsetWidth || 376;
      const left = Math.max(margin, Math.min(rect.right / scale - panelWidth, viewportWidth - panelWidth - margin));
      batchPhoneMenuStyle.value = {
        left: `${Math.round(left)}px`,
        top: `${topOffset}px`,
        bottom: undefined,
        maxHeight: `${Math.max(240, Math.floor(viewportHeight - topOffset - margin))}px`,
      };
      return;
    }
    batchPhoneMenuStyle.value = positionDictionaryPopover(button, panel, scale);
  };
  position();
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(position) : null;
  ro?.observe(panel);
  window.addEventListener('resize', position);
  window.addEventListener('scroll', position, true);
  onCleanup(() => {
    ro?.disconnect();
    window.removeEventListener('resize', position);
    window.removeEventListener('scroll', position, true);
  });
}, { flush: 'post' });

function toggleDictMenu(): void {
  const next = !dictMenuOpen.value;
  if (next) {
    syntaxMenuOpen.value = false;
    batchPhoneMenuOpen.value = false;
  }
  dictMenuOpen.value = next;
}

function toggleSyntaxMenu(): void {
  const next = !syntaxMenuOpen.value;
  if (next) {
    dictMenuOpen.value = false;
    batchPhoneMenuOpen.value = false;
  }
  syntaxMenuOpen.value = next;
}

function toggleBatchPhoneMenu(): void {
  const next = !batchPhoneMenuOpen.value;
  if (next) {
    dictMenuOpen.value = false;
    syntaxMenuOpen.value = false;
  }
  batchPhoneMenuOpen.value = next;
}

function openSyntaxMenuFromPill(): void {
  dictMenuOpen.value = false;
  batchPhoneMenuOpen.value = false;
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
  if (batchPhoneMenuOpen.value) {
    const panel = batchPhonePopoverRef.value?.rootEl;
    if (!panel?.contains(t) && !batchPhoneBtnRef.value?.contains(t)) {
      batchPhoneMenuOpen.value = false;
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
  if (batchPhoneMenuOpen.value) {
    batchPhoneMenuOpen.value = false;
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
    store.pushToast(t('research.main.toastCutMin15'), 'info');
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
  if (performExciseSmpRange(payload.startSmp, payload.endSmp, t('research.main.cmdCutRange', { ms }))) {
    store.pushToast(t('research.main.toastCutRange', { ms }), 'success', 2600);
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
    store.pushToast(t('research.main.toastNoSilence45'), 'info', 2400);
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

  const label = t('research.main.cmdTrimSil', { lead: bounds.leadRemovedMs, trail: bounds.trailRemovedMs });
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
    t('research.main.toastTrimSil', { lead: bounds.leadRemovedMs, trail: bounds.trailRemovedMs }),
    'success',
    2800,
  );
}

function openAnnotationInArranger(points?: { t_smp: number; f0_hz: number }[]): void {
  const clip = activeClip.value;
  if (!clip?.syllable_order.length) {
    store.pushToast(t('research.main.toastLoadBeforeSend'), 'info');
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
        applyAnnotationRender(rendered);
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
    const label = clip.source?.lyrics?.slice(0, 25) || (recording ? stripAudioExtension(recording.raw.name) : '') || t('research.main.annotAudioFallback');
    const isMixerTarget = target === 'mixer' || target === 'mixerA' || target === 'mixerB';
    const textGridForTarget = isMixerTarget
      ? (recording?.uploadedTextGrid ?? buildClipTextGridForHandoff(clip, duration))
      : undefined;
    const alignmentTextForTarget = isMixerTarget
      ? (g2pText.value.trim() || clip.source?.lyrics?.trim() || undefined)
      : undefined;
    const resolvedM27Rows = synthesis?.m27RowsPa
      ?? store.synthesisInfo(buffer)?.m27RowsPa
      ?? (preserveRecording ? source?.rows : undefined);
    const clipSyllables = clip.syllable_order
      .map((id) => clip.syllables[id])
      .filter((s): s is Syllable => Boolean(s));
    const speechLabels = target === 'studio'
      ? resolveSpeechLabelsFromContext({
        lyrics: clip.source?.lyrics || g2pText.value,
        syllables: clipSyllables,
        clipLang: clip.source?.lang,
        readingStandard: clip.source?.reading_standard,
        transcription: clip.source?.transcription,
        sourceKind: chosenSynthesis ? 'ipa-synth' : 'audio-reconstruct',
        selectedDialectName: selectedDictionary.value?.name,
        selectedDialectId: selectedDictionary.value?.id,
        selectedGlobalSiniticDictId: selectedGlobalSiniticDictId.value || undefined,
        initialDirective: globalDialectDirective.value,
        reviewRows: (clip.source?.lyrics ?? '').trim() === g2pText.value.trim() ? reviewRows.value : undefined,
      })
      : null;
    const speechMeta = target === 'studio'
      ? {
        title: speechLabels?.shortTitle ? speechLabels.shortTitle.slice(0, 24) : undefined,
        subtitle: speechLabels?.bannerSubtitle ? speechLabels.bannerSubtitle.slice(0, 60) : undefined,
        equalDurationMs: lastEffectiveEqualDurationMs.value,
      }
      : undefined;
    sendWorkspaceAudio(target, {
      file: audioBufferFile(buffer, label),
      label,
      clip: { ...clip, annotation_controls: controls },
      frames,
      textGrid: textGridForTarget,
      alignmentText: alignmentTextForTarget,
      m27RowsPa: resolvedM27Rows,
      m33Rows: !synthesis && preserveRecording ? source?.m33Rows : undefined,
      m33F0: !synthesis && preserveRecording ? source?.m33F0 : undefined,
      m33Voiced: !synthesis && preserveRecording ? source?.m33Voiced : undefined,
      sourceKind: chosenSynthesis ? 'ipa-synth' : 'audio-reconstruct',
      stageOrigin: target === 'studio' ? source?.origin : undefined,
      stageAudioTrack: target === 'studio' ? source?.target : undefined,
      hideSubtitlesByDefault: target === 'studio' ? true : undefined,
      speechMeta,
    });
  } catch (error) {
    store.pushToast(error instanceof Error ? error.message : t('research.main.toastSendAnnotErr'), 'warning');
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
    store.executeCommand({ type: 'clip.edit', label: t('research.main.cmdKanaToIpa'), payload: { clip: result } });
    const selected = result.syllables[store.selectedSyllableId.value]?.segments[0];
    store.selectedPhonemeIds.value = selected ? [selected.id] : [];
  } catch (error) { store.pushToast(error instanceof Error ? error.message : t('research.main.toastJaParseErr'), 'warning'); }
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
        label: t('research.main.cmdLoadIncoming', { label: incoming.label ?? incoming.file.name }),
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
        : { type: 'batch', label: t('research.main.cmdLoadIncoming', { label: incoming.label ?? incoming.file.name }), payload: { commands: cmds } },
    );
    if (!result.ok) return;
    store.activeClipId.value = next.id;
    let resolvedSpkB64 = incoming.speakerWavBase64;
    if (!resolvedSpkB64 && incoming.sourceKind === 'audio-reconstruct') {
      try {
        resolvedSpkB64 = encodeSpeakerReferenceAudioBufferBase64(decoded);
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
    store.pushToast(t('research.main.toastLoadedIncoming', { label: incoming.label ?? incoming.file.name }), 'success');
  } catch {
    store.pushToast(t('research.main.toastIncomingDecodeErr'), 'warning');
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
    store.pushToast(t('research.main.toastTourDemoLoaded', { name: files[0].name }), 'success', 3200);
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
      store.pushToast(t('research.main.toastTourDemoPlay'), 'success', 2800);
      detail?.done?.(true);
    } catch (err) {
      if (!mainTourUnmounted) {
        store.pushToast(err instanceof Error ? err.message : t('research.main.toastTourDemoErr'), 'warning', 3200);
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
    store.pushToast(t('research.main.toastTourVoqs'), 'success', 3200);
    detail?.done?.(true);
  } catch (err) {
    if (!mainTourUnmounted) {
      store.pushToast(err instanceof Error ? err.message : t('research.main.toastTourVoqsErr'), 'warning', 3200);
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
    const res = store.applyProposal(commands, t('research.main.cmdLoadEntry', { word: target.word, src: target.sourceName }));
    if (res.ok) {
      resetSpeechTimingSessionMeta();
      if (activeDictionaryEntryTarget.value) {
        activeDictionaryEntryTarget.value = {
          ...activeDictionaryEntryTarget.value,
          appliedRateScale: rateScale,
        };
      }
      completeTextCompile(
        clip,
        t('research.main.toastLoadedEntry', { src: target.sourceName, word: target.word }),
        { preserveEntryTarget: true },
      );
    }
  } catch (error) {
    if (stillCurrent()) {
      store.pushToast(error instanceof Error ? error.message : t('research.main.toastLoadEntryErr'), 'warning');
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
  clearTrajectoryPrefetchRetry();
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
      :accept="MAIN_FILE_ACCEPT"
      class="hidden"
      @change="(e) => { const el = e.target as HTMLInputElement; if (el.files) void ingestFiles(el.files, { autoLoadDirect: true }); el.value = ''; }"
    />
    <input
      ref="fileInputRef"
      type="file"
      multiple
      :accept="MAIN_FILE_ACCEPT"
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
            :title="t('research.main.ui.openFileTitle')"
            @click="openFileInputRef?.click()"
          >
            <IconSvg name="upload" :size="12" />
            <span>{{ t('research.main.ui.openFileBtn') }}</span>
          </button>

          <button
            type="button"
            class="btn sm"
            data-tour="main-files"
            :class="{ active: corpusDrawerOpen }"
            :aria-expanded="corpusDrawerOpen"
            aria-controls="rm-corpus-drawer"
            :title="t('research.main.ui.corpusTitle')"
            @click="corpusDrawerOpen = !corpusDrawerOpen"
          >
            <IconSvg name="folder-open" :size="12" />
            <span>{{ t('research.main.ui.corpusBtn') }}</span>
            <span v-if="localFiles.length" class="mono rm-corpus-badge">{{ localFiles.length }}</span>
            <i
              v-if="corpusDirectoryNeedsPermission"
              class="rm-corpus-perm-dot"
              :title="t('research.main.ui.corpusReauthTitle')"
              aria-hidden="true"
            />
          </button>
        </div>

        <span class="tree-tag mono">{{ speakerModel }}</span>
        <span class="muted">{{ t('research.main.ui.sylCount', { count: activeClip?.syllable_order.length ?? 0 }) }}</span>
        <span v-if="playheadScrubActive && activeClip" class="metric-chip" :title="t('research.main.ui.playheadChipTitle')">
          {{ t('research.main.ui.playheadLbl') }} <strong class="mono">{{ (store.playheadSmp.value / SAMPLE_RATE_HZ).toFixed(2) }}s</strong>
          <strong v-if="playheadSegmentEntry && playheadSegmentEntry.seg.role !== 'rest' && playheadSegmentEntry.seg.ipa !== 'sil'" class="ipa notranslate" translate="no">[{{ playheadSegmentEntry.seg.ipa }}]</strong>
          <span v-else class="muted">{{ t('research.main.ui.silenceLbl') }}</span>
        </span>
        <span v-else-if="primarySelectedEntry" class="metric-chip">
          {{ t('research.main.ui.curPhoneLbl') }} <strong class="ipa notranslate" translate="no">[{{ primarySelectedEntry.seg.ipa }}]</strong>
        </span>
      </div>

      <div style="margin-left: auto" class="subbar-group">
        <CustomSelect v-model="annotationRenderMode" :options="annotationModes" size="sm"
          :aria-label="t('research.main.ui.synthSrcAria')" class="rm-synth-sel"
          :title="t('research.main.ui.synthSrcTitle')" />
        <SpeakerReferenceSelect v-if="annotationRenderMode === 'neural'" class="rm-speaker-reference" />
        <span v-else class="muted" :title="t('research.main.ui.vtlCpuTitle')">CPU</span>

        <SendAudioMenu
          :items="annotationSendItems"
          :disabled="sendingAudio"
          :busy="sendingAudio"
          :busy-label="t('research.main.ui.sendingBusy')"
          size="sm"
          align="right"
          @select="onSelectAnnotationSend"
        />

        <button
          type="button"
          class="btn sm"
          :title="t('research.main.ui.exportTitle')"
          @click="store.openExportModal('research')"
        >
          <IconSvg name="download" :size="12" />
          <span>{{ t('research.main.ui.exportBtn') }}</span>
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
        :aria-label="t('research.main.ui.corpusBtn')"
        @dragover="onCorpusDragOver"
        @dragleave="onCorpusDragLeave"
        @drop.prevent="onFileDrop"
      >
        <div class="p-head">
          <span>{{ t('research.main.ui.corpusBtn') }} <small v-if="localFiles.length" class="muted mono">({{ localFiles.length }})</small></span>
          <div class="rm-head-acts">
            <button type="button" class="btn xs" :title="t('research.main.ui.addFilesTitle')" @click="fileInputRef?.click()">
              <IconSvg name="upload" :size="11" />
              <span>{{ t('research.main.ui.fileBtn') }}</span>
            </button>
            <button type="button" class="btn xs" :title="t('research.main.ui.addFolderTitle')"
              :disabled="corpusDirectoryLoading" @click="loadCorpusDirectory('pick')">
              <IconSvg name="folder" :size="11" />
              <span>{{ t('research.main.ui.folderBtn') }}</span>
            </button>
            <button v-if="localFiles.length || savedCorpusDirectory" type="button" class="btn xs icon-only"
              :aria-label="t('research.main.ui.clearCorpusAria')" :title="t('research.main.ui.clearCorpusTitle')" @click="clearCorpusList">
              <IconSvg name="trash" :size="11" />
            </button>
            <button type="button" class="btn xs icon-only" :aria-label="t('research.main.ui.closeCorpusAria')" :title="t('research.main.ui.closeCorpusTitle')"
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
            :placeholder="t('research.main.ui.searchCorpusPh')"
            :aria-label="t('research.main.ui.searchCorpusAria')"
          />
          <button v-if="corpusSearch" type="button" class="btn xs icon-only" :aria-label="t('research.main.ui.clearSearchAria')" @click="corpusSearch = ''">
            <IconSvg name="close" :size="10" />
          </button>
        </div>
        <div class="p-body rm-file-list">
          <div v-if="corpusDirectoryLoading" class="rm-drop-hint muted" role="status">{{ t('research.main.ui.corpusLoading') }}</div>
          <div v-else-if="corpusDirectoryNeedsPermission" class="rm-drop-hint">
            <p class="muted">{{ t('research.main.ui.corpusPermHint', { name: savedCorpusDirectory?.name ?? '' }) }}</p>
            <button type="button" class="btn xs" @click="loadCorpusDirectory('authorize')">{{ t('research.main.ui.restoreFolderBtn') }}</button>
          </div>
          <div v-else-if="!localFiles.length" class="rm-corpus-empty">
            <IconSvg name="folder-open" :size="28" />
            <strong>{{ dropActive ? t('research.main.ui.dropFilesActive') : t('research.main.ui.dropFilesIdle') }}</strong>
            <p class="muted">{{ t('research.main.ui.dropFilesSub') }}</p>
            <div class="rm-corpus-empty-acts">
              <button type="button" class="btn sm" @click="fileInputRef?.click()">
                <IconSvg name="upload" :size="12" />{{ t('research.main.ui.addFileBtn') }}
              </button>
              <button type="button" class="btn sm" :disabled="corpusDirectoryLoading" @click="loadCorpusDirectory('pick')">
                <IconSvg name="folder" :size="12" />{{ t('research.main.ui.openFolderBtn') }}
              </button>
            </div>
          </div>
          <div v-else class="rm-drop-hint muted">
            {{ t('research.main.ui.corpusDragHint') }}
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
              :title="t('research.main.ui.corpusItemTip', { path: row.item.relativePath, kb: row.item.sizeKb })"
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
            <span>{{ t('research.main.ui.quickIpaHead') }}</span>
            <button
              type="button"
              class="btn xs"
              :title="t('research.main.ui.fullIpaTitle')"
              @click="store.researchTab.value = 'ipa'"
            >
              <span>{{ t('research.main.ui.fullIpaBtn') }}</span>
            </button>
          </div>
          <div class="rm-ipa-tabs">
            <div class="seg" role="group" :aria-label="t('research.main.ui.quickTabAria')">
              <button
                type="button"
                :class="{ active: quickTab === 'vowel' }"
                :aria-pressed="quickTab === 'vowel'"
                @click="quickTab = 'vowel'"
              >
                {{ t('research.main.ui.tabVowel') }}
              </button>
              <button
                type="button"
                :class="{ active: quickTab === 'consonant' }"
                :aria-pressed="quickTab === 'consonant'"
                @click="quickTab = 'consonant'"
              >
                {{ t('research.main.ui.tabCons') }}
              </button>
              <button
                type="button"
                :class="{ active: quickTab === 'diacritic' }"
                :aria-pressed="quickTab === 'diacritic'"
                @click="quickTab = 'diacritic'"
              >
                {{ t('research.main.ui.tabDiac') }}
              </button>
              <button
                type="button"
                :class="{ active: quickTab === 'tone' }"
                :aria-pressed="quickTab === 'tone'"
                @click="quickTab = 'tone'"
              >
                {{ t('research.main.ui.tabTone') }}
              </button>
              <button
                type="button"
                :class="{ active: quickTab === 'prosody' }"
                :aria-pressed="quickTab === 'prosody'"
                @click="quickTab = 'prosody'"
              >
                {{ t('research.main.ui.tabProsody') }}
              </button>
              <button
                type="button"
                :class="{ active: quickTab === 'favorites' }"
                :aria-pressed="quickTab === 'favorites'"
                @click="quickTab = 'favorites'"
              >
                {{ t('research.main.ui.tabFav') }}
              </button>
            </div>
          </div>
          <div class="rm-ipa-grid" @mouseleave="hoveredQuickIpa = null">
            <span v-if="quickTab === 'favorites' && !filteredQuickIpa.length" class="rm-ipa-empty muted">{{ t('research.main.ui.favEmpty') }}</span>
            <template v-for="group in quickGroups" :key="group.label">
              <div v-if="quickGroups.length > 1" class="rm-manner">{{ group.label }}</div>
              <button
                v-for="it in group.items"
                :key="it.entryId ?? it.symbol"
                type="button"
                class="rm-ipa-cell ipa notranslate"
                translate="no"
                :class="{
                  wide: (it.display ?? it.symbol).length >= 4,
                  active: (it.category === 'vowel' || it.category === 'consonant') && quickSelectedKey === quickIpaKey(it.symbol),
                  preview: hoveredQuickIpa?.symbol === it.symbol && quickSelectedKey !== quickIpaKey(it.symbol),
                }"
                :title="quickIpaTitle(it)"
                @mousedown="(it.category === 'tone' || it.category === 'prosody' || (it.category === 'diacritic' && (!primarySelectedEntry || g2pInputFocused))) && $event.preventDefault()"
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
                current: !hoveredQuickIpa && (displayQuickIpa.category === 'vowel' || displayQuickIpa.category === 'consonant') && quickSelectedKey === quickIpaKey(displayQuickIpa.symbol),
              }"
            >
              {{
                displayQuickIpa.category === 'tone' || displayQuickIpa.category === 'prosody'
                  ? t('research.main.ui.tagInsertText')
                  : displayQuickIpa.category === 'diacritic'
                    ? (primarySelectedEntry && !g2pInputFocused ? t('research.main.ui.tagOverlay') : t('research.main.ui.tagInsertText'))
                    : hoveredQuickIpa
                      ? (primarySelectedEntry ? t('research.main.ui.tagReplace') : t('research.main.ui.tagCopy'))
                      : quickSelectedKey === quickIpaKey(displayQuickIpa.symbol)
                        ? t('research.main.ui.curPhoneLbl')
                        : t('research.main.ui.tagPreview')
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
              v-if="displayQuickIpa.category === 'vowel' || displayQuickIpa.category === 'consonant'"
              type="button"
              class="btn xs"
              :title="displayQuickIpa.category === 'vowel'
                ? t('research.main.ui.auditionVowelTitle', { sym: displayQuickIpa.symbol })
                : t('research.main.ui.auditionConsTitle', { sym: displayQuickIpa.symbol })"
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
              <span>{{ t('research.main.ui.tractHead') }}</span>
              <div class="rm-head-acts">
                <button v-if="displayedTractFrames?.length" type="button" class="btn xs"
                  :class="{ active: followImportedTract }" :aria-pressed="followImportedTract"
                  :title="t('research.main.ui.followTrajTitle')"
                  @click="followImportedTract = !followImportedTract">{{ followingSynthesis ? t('research.main.ui.synthTrajBtn') : t('research.main.ui.recTrajBtn') }}</button>
                <span v-if="SPEAKER_OPTIONS.length <= 1" class="tree-tag mono" :title="t('research.main.ui.vtlModelTitle')">
                  {{ speakerModel }}
                </span>
                <CustomSelect
                  v-else
                  v-model="speakerModel"
                  :options="SPEAKER_OPTIONS"
                  size="xs"
                  :title="t('research.main.ui.vtlModelTitle')"
                  class="rm-spk-sel"
                />
                <button type="button" class="btn xs" :class="{ active: showLabels }" @click="showLabels = !showLabels">
                  {{ t('research.main.ui.labelsBtn') }}
                </button>
                <button type="button" class="btn xs" :class="{ active: showTractGrid }" @click="showTractGrid = !showTractGrid">
                  {{ t('research.main.ui.gridBtn') }}
                </button>
                <button type="button" class="btn xs" :disabled="!store.currentTractState.value" :class="{ active: showHead && store.currentTractState.value }" @click="showHead = !showHead">
                  {{ t('research.main.ui.headBtn') }}
                </button>
                <button
                  type="button"
                  class="btn xs"
                  data-tour="main-inspector"
                  :class="{ active: tractParamsOpen }"
                  :aria-expanded="tractParamsOpen"
                  :title="t('research.main.ui.fineParamsTitle')"
                  @click="tractParamsOpen = !tractParamsOpen"
                >
                  <IconSvg name="sliders" :size="11" />
                  <span>{{ t('research.main.ui.fineParamsBtn') }}</span>
                </button>
                <button
                  type="button"
                  class="btn xs"
                  :disabled="followImportedTract || store.isPlaying.value"
                  :title="primarySelectedEntry ? t('research.main.ui.resetPhoneTitle', { ipa: primarySelectedEntry.seg.ipa }) : t('research.main.ui.resetSchwaTitle')"
                  @click="playheadScrubActive = false; resetSelectedPhonemePose()"
                >
                  {{ t('research.main.ui.resetBtn') }}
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
                  :state="activeScrubTractParams ? (importedDisplayedPose ?? store.currentTractState.value) : null"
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
              <aside v-if="tractParamsOpen" class="rm-tract-params-drawer" :aria-label="t('research.main.ui.paramsDrawerAria')">
                <div class="rm-tract-params-head">
                  <span class="rm-tract-params-title">
                    {{ t('research.main.ui.paramsDrawerHead') }}
                    <small v-if="primarySelectedEntry" class="mono ipa notranslate" translate="no">
                      [{{ primarySelectedEntry.seg.ipa }}]
                    </small>
                  </span>
                  <button
                    type="button"
                    class="btn xs icon-only"
                    :aria-label="t('research.main.ui.closeParamsAria')"
                    :title="t('research.main.ui.closeParamsAria')"
                    @click="tractParamsOpen = false"
                  >
                    <IconSvg name="close" :size="11" />
                  </button>
                </div>

                <div class="rm-tract-params-body">
                  <div v-if="followImportedTract" class="rm-tract-readonly-note">
                    {{ t('research.main.ui.followLockNote', { mode: followingSynthesis ? t('research.main.ui.synthTrajBtn') : t('research.main.ui.recTrajBtn') }) }}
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
                      <summary>{{ t('research.main.ui.extra13Summary') }}</summary>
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
                    <span>{{ primarySelectedEntry ? t('research.main.ui.resetPhoneBtn', { ipa: primarySelectedEntry.seg.ipa }) : t('research.main.ui.resetSchwaBtn') }}</span>
                  </button>
                </div>
              </aside>
            </div>

            <div class="rm-tract-foot" :aria-label="t('research.main.ui.tractFootAria')">
              <div class="rm-tract-audition-group">
                <button
                  type="button"
                  class="btn xs"
                  :class="{ active: !tractAuditionVoiced }"
                  :aria-pressed="!tractAuditionVoiced"
                  :title="tractAuditionVoiced
                    ? t('research.main.ui.voicedTip')
                    : t('research.main.ui.voicelessTip')"
                  @click="tractAuditionVoiced = !tractAuditionVoiced"
                >
                  <span>{{ tractAuditionVoiced ? t('research.main.ui.voicedShort') : t('research.main.ui.voicelessShort') }}</span>
                </button>
                <button
                  type="button"
                  class="btn xs"
                  :class="{ active: liveTractActive, primary: liveTractActive }"
                  :aria-pressed="liveTractActive"
                  :title="t('research.main.ui.liveSustainTitle')"
                  @click="toggleLiveTractSound"
                >
                  <IconSvg :name="liveTractActive ? 'stop' : 'volume'" :size="11" />
                  <span>{{ liveTractActive ? t('research.main.ui.stopLiveSustain') : t('research.main.ui.startLiveSustain') }}</span>
                </button>
              </div>
              <button
                type="button"
                class="btn xs rm-assign-pose-trigger"
                :title="t('research.main.ui.assignPoseTitle')"
                @click="openAssignPoseModal"
              >
                <IconSvg name="ipa" :size="11" />
                <span>{{ t('research.main.ui.assignPoseBtn') }}</span>
              </button>
            </div>
          </div>

          <SplitPane
            v-model="tractPaneW"
            direction="vertical"
            :min="Math.min(340, Math.round(Math.max(640, upperPairWidth - 6) * 0.3))"
            :max="Math.max(340, Math.max(640, upperPairWidth - 6) - Math.min(440, Math.round(Math.max(640, upperPairWidth - 6) * 0.36)))"
            :default-value="Math.round(Math.max(640, upperPairWidth - 6) * 0.44)"
            :title="t('research.main.ui.splitTractTitle')"
          />

          <!-- Column 3: 2x2 PTB Scientific Physics & Acoustic Vowel Space Quad (All 4 Expanded by Default) -->
          <div class="panel rm-trio-panel" data-tour="main-trio">
            <div class="p-head">
              <span>{{ t('research.main.ui.acousticsHead') }} <small class="rm-source">{{ liveSnapshot ? importedTractParams ? followingSynthesis ? t('research.main.ui.srcSynthPose') : t('research.main.ui.srcInvPose') : store.currentTractState.value ? t('research.main.ui.srcLivePose') : t('research.main.ui.srcRefSample') : t('research.main.ui.srcWaiting') }}</small></span>
              <div class="rm-head-acts">
                <span class="mono metric-chip">
                  {{ spectrumReadout.peaks.slice(0, 3).map((hz, i) => spectrumReadout.prefix + (i + 1) + ' ' + Math.round(hz)).join(' · ') || t('research.main.ui.noPeaks') }}{{ spectrumReadout.peaks.length ? ' Hz' : '' }}
                </span>
                <button
                  type="button"
                  class="btn xs mono"
                  :title="t('research.main.ui.tfMaxFreqTitle')"
                  @click="hfMaxHz = hfMaxHz === 5000 ? 8000 : 5000"
                >
                  {{ hfMaxHz / 1000 }} kHz
                </button>
              </div>
            </div>

            <div class="acoustic-card-switches" role="group" :aria-label="t('research.main.ui.cardsAria')">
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
              >{{ t('research.main.ui.expandAll') }}</button>
            </div>
            <div class="rm-trio-grid" :data-open-count="openAcousticCards.size" :style="{ '--acoustic-font-scale': acousticFontScale }">
              <p v-if="!openAcousticCards.size" class="acoustic-empty muted">{{ t('research.main.ui.cardsEmpty') }}</p>
              <!-- Quad 1 (Top-Left): PTB A(x) Vocal Tract Area Function -->
              <div v-if="openAcousticCards.has('area')" id="acoustic-area" class="trio-card sci-plane acoustic-plot">
                <div class="trio-hdr">
                  <span class="trio-lbl">{{ t('research.main.ui.areaLbl') }}</span>
                  <span v-if="effectiveAminCm2 !== null && activeSectionPosCm !== null" class="mono trio-val" :class="{ danger: effectiveAminCm2 < 0.16 }">
                    Amin {{ effectiveAminCm2.toFixed(2) }} cm² · @{{ activeSectionPosCm.toFixed(1) }}cm
                  </span>
                </div>
                <div class="quad-stage">
                  <canvas
                    ref="areaCanvasRef"
                    class="quad-canvas quad-area-canvas"
                    :title="t('research.main.ui.areaCanvasTitle')"
                    @pointerdown="onAreaPointerDown"
                    @dblclick="userPinnedSection = false; drawAllPhysicsQuadCharts()"
                  />
                </div>
                <div v-if="areaSummary" class="quad-legend">
                  <span><i class="key-line" />{{ t('research.main.ui.legGeomArea') }}</span>
                  <span><i class="key-line dashed" />{{ t('research.main.ui.legAcTube') }}</span>
                </div>
              </div>

              <!-- Quad 2 (Top-Right): PTB H(f) Model Transfer Function -->
              <div v-if="openAcousticCards.has('transfer')" id="acoustic-transfer" class="trio-card sci-plane acoustic-plot">
                <div class="trio-hdr">
                  <span class="trio-lbl">{{ t('research.main.ui.tfLbl') }}</span>
                  <span class="trio-legend-tag">
                    {{ lipFront.nasalOpen ? t('research.main.ui.nasalCoupled') : t('research.main.ui.modelTf') }}
                  </span>
                </div>
                <div class="quad-stage">
                  <canvas ref="spectrumCanvasRef" class="quad-canvas" :aria-label="t('research.main.card.tfTitle')" />
                </div>
                <div class="quad-legend" :aria-label="t('research.main.ui.tfLegendAria')">
                  <span :title="t('research.main.ui.legFormantTitle')"><i class="key-line dashed key-formant" />{{ t('research.main.ui.legFormant') }}</span>
                  <span :title="t('research.main.ui.legNasalTitle')"><i class="key-line dashed key-nasal-peak" />{{ t('research.main.ui.legNasal') }}</span>
                  <span :title="t('research.main.ui.legZeroTitle')"><i class="key-line dashed key-zero" />{{ t('research.main.ui.legZero') }}</span>
                </div>
              </div>

              <!-- Quad 3 (Bottom-Left): PTB Transverse Cross-Section & Real Frontal Lip Contour -->
              <div v-if="openAcousticCards.has('section')" id="acoustic-section" class="trio-card sci-plane acoustic-plot">
                <div class="trio-hdr">
                  <span class="trio-lbl">{{ t('research.main.ui.secHead') }}</span>
                  <span v-if="liveSnapshot?.nasal" class="quad-nasal-pill" :class="{ open: lipFront.nasalOpen }">
                    {{ lipFront.nasalOpen ? t('research.main.ui.velumOpen', { area: lipFront.portAreaCm2.toFixed(2) }) : t('research.main.ui.velumClosed') }}
                  </span>
                </div>
                <div v-if="liveSnapshot?.airway_sections?.length || lipFront.isRealMesh" class="quad-sec-lip-grid">
                  <div class="quad-sec-box">
                    <canvas ref="sectionCanvasRef" class="quad-canvas" :aria-label="t('research.main.ui.secCanvasAria')" />
                    <template v-if="!importedTractParams">
                      <button v-for="(handle,n) in sideHandles" :key="n" type="button" class="side-grip" :style="{left:handle.x+'px',top:handle.y+'px'}" :aria-label="t('research.main.ui.sideGripAria', { key: handle.key })" :title="t('research.main.ui.sideGripTitle', { key: handle.key })" @pointerdown="dragCrossHandle($event,handle.key)" />
                    </template>
                    <span v-if="sectionStatus.available && sectionStatus.open" class="quad-mini-tag mono">
                      {{ sectionStatus.areaCm2.toFixed(2) }} cm²
                    </span>
                  </div>
                  <div class="quad-lip-box">
                    <svg v-if="lipFront.isRealMesh" class="quad-lip-svg" role="img" :aria-label="t('research.main.ui.lipSvgAria')" :viewBox="lipFront.viewBox" preserveAspectRatio="xMidYMid meet">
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
                        <g v-for="side in [-1,1]" :key="side" class="lip-grip" :aria-label="side===-1?t('research.main.ui.lipLeftAria'):t('research.main.ui.lipRightAria')"
                          @pointerdown="dragCrossHandle($event,'lip_width',side)">
                          <circle :cx="side*lipFront.cornerZ" cy="0" r="0.28" fill="transparent" aria-hidden="true" />
                          <circle :cx="side*lipFront.cornerZ" cy="0" r="0.11" fill="var(--panel)" stroke="var(--teal)" stroke-width="0.05" />
                        </g>
                      </template>
                    </svg>
                    <span v-else class="rm-no-section">{{ t('research.main.ui.noLipMesh') }}</span>
                    <span v-if="lipFront.isRealMesh" class="quad-mini-tag mono">
                      {{ t('research.main.ui.lipWidthVal', { val: (liveSnapshot?.lip_width ?? store.currentTractExtras.value.lip_width).toFixed(2) }) }}
                    </span>
                  </div>
                </div>
                <div v-else class="rm-no-section">{{ t('research.main.ui.noSecData') }}</div>
              </div>

              <!-- Quad 4 (Bottom-Right): PTB Acoustic Vowel Space -->
              <div v-if="openAcousticCards.has('vowel')" id="acoustic-vowel" class="trio-card sci-plane acoustic-plot">
                <div class="trio-hdr vowel-card-header">
                  <span class="trio-lbl">{{ t('research.main.card.vowelTitle') }}</span>
                  <div class="rm-head-acts vowel-card-controls">
                    <CustomSelect
                      v-model="vowelReferenceMode"
                      :options="vowelSourceOptions"
                      size="xs"
                      :aria-label="t('research.main.ui.vowelSrcAria')"
                      :title="t('research.main.ui.vowelSrcTitle')"
                      class="vowel-source-sel"
                    />
                    <CustomSelect
                      v-model="vowelCoordinateScale"
                      :options="vowelScaleOptions"
                      size="xs"
                      :aria-label="t('research.main.ui.vowelScaleAria')"
                      :title="t('research.main.ui.vowelScaleTitle')"
                      class="vowel-scale-sel"
                    />
                    <button
                      v-if="manualVowelAxes"
                      type="button"
                      class="btn xs icon-only quad-reset"
                      :aria-label="t('research.main.ui.vowelResetAria')"
                      :title="t('research.main.ui.vowelResetAria')"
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
                    :aria-label="(vowelReferenceMode === 'transfer' ? t('research.main.ui.vowelCanvasTransfer') : t('research.main.ui.vowelCanvasRecorded')) + (vowelCoordinateScale === 'logarithmic' ? t('research.main.ui.vowelCanvasLog') : t('research.main.ui.vowelCanvasLin'))"
                    :title="vowelHover ? vowelHover.name : t('research.main.ui.vowelHoverHint')"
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
                        {{ isRoundedVowelSymbol(vowelHover.symbol) ? t('research.main.ui.rounded') : t('research.main.ui.unrounded') }}
                      </small>
                    </strong>
                    <span class="mono">F1 · F2 {{ Math.round(vowelHover.f1) }} / {{ Math.round(vowelHover.f2) }} Hz</span>
                    <span>{{ vowelHover.source === 'recorded' ? t('research.main.ui.srcBurg') : vowelHover.source === 'transfer'
                      ? t('research.main.ui.srcVtlMed') : t('research.main.ui.srcSetPose') }} · {{ vowelHover.name }}</span>
                  </div>
                </div>
                <div class="quad-legend vowel-legend" :data-measured="measuredVowelCount" :data-transfer="transferVowelCount"
                  :data-nasal="nasalVowelCount" :data-pose="savedPoseVowelCount"
                  :data-speaker="vowelReferenceMode === 'transfer' ? speakerModel : undefined">
                  <span v-if="vowelReferenceLoading">{{ t('research.main.ui.loadingVowelRef') }}</span>
                  <span v-else-if="vowelReferenceError">{{ vowelReferenceError }}</span>
                  <template v-else>
                    <span v-if="vowelReferences.length" :title="t('research.main.ui.legUnroundedTitle')"><i class="key-gauss unrounded" />{{ t('research.main.ui.unrounded') }}</span>
                    <span v-if="vowelReferences.length" :title="t('research.main.ui.legRoundedTitle')"><i class="key-gauss rounded" />{{ t('research.main.ui.rounded') }}</span>
                    <span v-if="transferVowelCount" :title="t('research.main.ui.legTransferTitle')">
                      {{ t('research.main.ui.legTransferStat', { spk: speakerModel, count: transferVowelCount }) }}
                    </span>
                    <span v-if="measuredVowelCount">{{ t('research.main.ui.legBurgStat', { count: measuredVowelCount }) }}</span>
                    <span v-if="savedPoseVowelCount">{{ t('research.main.ui.legPoseStat', { count: savedPoseVowelCount }) }}</span>
                    <span v-if="vowelOmissions.annotation" :title="t('research.main.ui.omitAnnotTitle')">{{ t('research.main.ui.omitAnnot', { count: vowelOmissions.annotation }) }}</span>
                    <span v-if="vowelOmissions.track">{{ t('research.main.ui.omitTrack', { count: vowelOmissions.track }) }}</span>
                    <span v-if="vowelOmissions.peaks">{{ t('research.main.ui.omitPeaks', { count: vowelOmissions.peaks }) }}</span>
                    <span v-if="vowelOmissions.invalid">{{ t('research.main.ui.omitInvalid', { count: vowelOmissions.invalid }) }}</span>
                    <span v-if="vowelOmissions.unlinked">{{ t('research.main.ui.omitUnlinked', { count: vowelOmissions.unlinked }) }}</span>
                    <span v-if="!vowelReferences.length && !Object.values(vowelOmissions).some(Boolean)">{{ t('research.main.ui.noVowelRefs') }}</span>
                    <span v-if="vowelCurrentInView"><i class="key-live" />{{ t('research.main.ui.legCurrentPose') }}</span>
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
      <section class="rm-dock" data-tour="main-timeline" :style="{ height: `${dockHeight}px` }" :aria-label="t('research.main.ui.dockAria')">
        <div class="panel rm-timeline-g2p-bar" data-tour="main-g2p-bar">
          <div class="rm-timeline-transport" role="group" :aria-label="t('research.main.ui.transportAria')">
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

            <button type="button" class="btn xs primary" data-tour="main-play-btn" :aria-label="store.isPlaying.value ? t('research.main.ui.stopTimelineAria') : t('research.main.ui.playTimelineAria')"
              :title="t('research.main.ui.playBtnTitle', { src: annotationAudioLabel })" :disabled="annotationSynthesizing && !store.isPlaying.value"
              @click="toggleTransportPlay">
              <IconSvg :name="store.isPlaying.value ? 'stop' : 'play'" :size="12" />
              <span>{{ store.isPlaying.value ? t('research.main.ui.stopBtn') : t('research.main.ui.playBtn') }}</span>
            </button>

            <!-- Consolidated Recording Source Switcher (raw / denoised / edited / resynthesis) -->
            <div
              v-if="loadedAnnotationRecording"
              class="seg rm-playback-src-seg"
              role="group"
              :aria-label="t('research.main.ui.srcToggleAria')"
              :title="t('research.main.ui.srcToggleTitle')"
            >
              <button
                type="button"
                :class="{ active: annotationPlaybackSource === 'recording' && !loadedAnnotationRecording.denoised }"
                :aria-pressed="annotationPlaybackSource === 'recording' && !loadedAnnotationRecording.denoised"
                @click="showRecordingVersion(false)"
              >
                {{ t('research.main.ui.srcRawBtn') }}
              </button>
              <button
                type="button"
                :class="{ active: annotationPlaybackSource === 'recording' && loadedAnnotationRecording.denoised }"
                :aria-pressed="annotationPlaybackSource === 'recording' && loadedAnnotationRecording.denoised"
                :disabled="isDenoising"
                @click="denoiseAnnotationRecording"
              >
                {{ isDenoising ? t('research.main.ui.denoisingBtn') : t('research.main.ui.srcDenoiseBtn') }}
              </button>
              <button
                v-if="store.editedAnnotationAudio.value"
                type="button"
                :class="{ active: isEditedRecordingActive }"
                :aria-pressed="isEditedRecordingActive"
                @click="showEditedRecording"
              >
                {{ t('research.main.ui.srcEditedBtn') }}
              </button>
              <button
                type="button"
                :class="{ active: annotationPlaybackSource === 'synthesis' }"
                :aria-pressed="annotationPlaybackSource === 'synthesis'"
                @click="showSynthesizedRecording"
              >
                {{ t('research.main.ui.srcResynthBtn') }}{{ hasEditedReconstructedSource && !hasSynthesizedRecording ? ' *' : '' }}
              </button>
            </div>

            <button
              v-if="loadedAnnotationRecording"
              type="button"
              class="btn xs rm-reconstruct-action"
              :disabled="reconstructingTimeline"
              :title="loadedAnnotationRecording.uploadedTextGrid
                ? t('research.main.ui.reconBtnKeepTg', { name: loadedAnnotationRecording.uploadedTextGridName ?? 'TextGrid' })
                : t('research.main.ui.reconBtnAlign')"
              @click="onClickReconstructAndAlign"
            >
              <IconSvg name="reconstruct" :size="12" />
              <span>{{ reconstructingTimeline ? t('research.main.ui.reconBtnBusy') : t('research.main.ui.reconBtn') }}</span>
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
              :placeholder="t('research.main.ui.textInputPh')"
              :title="t('research.main.ui.textInputTitle')"
              @focus="g2pInputFocused = true"
              @blur="g2pInputFocused = false"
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
            :aria-label="t('research.main.ui.syntaxBtnAria')"
            :title="t('research.main.ui.syntaxBtnTitle')"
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
            :aria-label="t('research.main.ui.rateAria')"
            :title="t('research.main.ui.rateTitle')"
            @update:model-value="(val) => { const n = Number(val); if (Number.isFinite(n)) speechRate = n; }"
          />

          <div
            class="rm-timing-control"
            :title="equalDurationControlTitle"
          >
            <CustomSelect
              :model-value="activeEqualDurationMode"
              :options="equalDurationModeOptions"
              size="xs"
              class="rm-equal-mode-sel"
              :aria-label="t('research.main.ui.equalModeAria')"
              @update:model-value="updateEqualSyllableDurationMode"
            />
            <template v-if="showEqualDurationBaseInput">
              <input
                :value="equalSyllableDuration.baseMs"
                type="number"
                :min="EQUAL_SYLLABLE_BASE_MS_RANGE.min"
                :max="EQUAL_SYLLABLE_BASE_MS_RANGE.max"
                :step="EQUAL_SYLLABLE_BASE_MS_RANGE.step"
                :aria-label="t('research.main.ui.equalBaseAria')"
                class="inp rm-timing-inp mono"
                @change="updateEqualSyllableBaseMs"
              />
              <span class="rm-timing-unit mono">ms</span>
            </template>
          </div>
          <button
            ref="batchPhoneBtnRef"
            type="button"
            class="btn xs rm-pbatch-trigger"
            :class="{ active: batchPhoneMenuOpen }"
            :disabled="!batchableClipSyllableCount"
            :aria-expanded="batchPhoneMenuOpen"
            aria-haspopup="dialog"
            :title="t('research.pbatch.btnTitle')"
            @click="toggleBatchPhoneMenu"
          >
            <IconSvg name="wand" :size="11" />
            <span>{{ hasMultiBatchSelection ? t('research.pbatch.btnSelection') : t('research.pbatch.btn') }}</span>
          </button>
          <button v-if="hasKanaPlaceholders" type="button" class="btn xs" @click="convertLegacyKana">{{ t('research.main.ui.kanaToIpaBtn') }}</button>
          <button type="button" class="btn xs primary" :disabled="compilingText" @click="onUserCompileG2pToTrack">
            <IconSvg name="send" :size="11" />
            <span>{{ compilingText ? t('research.main.ui.compilingBtn') : t('research.main.ui.compileBtn') }}</span>
          </button>
        </div>

        <div v-if="activeDictionaryEntryTarget" class="rm-dict-edit-banner" role="region" :aria-label="t('research.main.ui.dictBannerAria')">
          <div class="rm-dict-edit-info">
            <IconSvg name="book" :size="12" />
            <span>{{ t('research.main.ui.editingEntry') }}</span>
            <strong>{{ activeDictionaryEntryTarget.sourceName }} · {{ activeDictionaryEntryTarget.word }}</strong>
            <span v-if="currentEntryDurationLabel" class="muted mono">{{ currentEntryDurationLabel }}</span>
          </div>
          <div class="rm-dict-edit-actions">
            <button
              type="button"
              class="btn xs primary"
              :disabled="!activeClip || !activeClip.syllable_order.length"
              :title="t('research.main.ui.saveEntryTitle')"
              @click="handleSaveCurrentEntry"
            >
              {{ t('research.main.ui.saveEntryBtn') }}
            </button>
            <button
              type="button"
              class="btn xs"
              :disabled="!currentLexiconSelection"
              :title="t('research.main.ui.saveSylTitle')"
              @click="saveCurrentSyllableToPersonalLexicon"
            >
              {{ t('research.main.ui.saveSylBtn') }}
            </button>
            <button type="button" class="btn xs" @click="returnToDictionaryManager">
              {{ t('research.main.ui.backDictBtn') }}
            </button>
            <button
              type="button"
              class="btn xs icon-only"
              :aria-label="t('research.main.ui.unlinkEntryAria')"
              :title="t('research.main.ui.unlinkEntryAria')"
              @click="activeDictionaryEntryTarget = null"
            >
              <IconSvg name="close" :size="11" />
            </button>
          </div>
        </div>

        <div class="rm-track-transcription">
          <label for="rm-track-ipa">{{ t('research.main.ui.trackIpaLbl') }}</label>
          <input id="rm-track-ipa" class="inp ipa notranslate" translate="no" readonly :value="trackTranscription"
            :placeholder="t('research.main.ui.trackIpaPh')" />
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
          <button v-if="hasDraft" type="button" class="btn xs" :disabled="copyingDraft" @click="copyDraftNotation">{{ copyingDraft ? t('research.main.ui.transcribingBtn') : t('research.main.ui.copyInputIpa') }}</button>
          <button type="button" class="btn xs" :disabled="!trackTranscription" @click="copyTrackTranscription">{{ t('research.main.ui.copyTrackIpa') }}</button>
          <button type="button" class="btn xs" :title="t('research.main.ui.saveProjTitle')" @click="saveSynthesisProject">{{ t('research.main.ui.saveProjBtn') }}</button>
          <button type="button" class="btn xs" :title="t('research.main.ui.openProjTitle')" @click="projectInput?.click()">{{ t('research.main.ui.openProjBtn') }}</button>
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
            <span v-else-if="!token.readings.length" class="muted">{{ t('research.main.ui.unlistedTok', { text: token.text }) }}</span>
          </template>
        </div>
        <div v-else-if="!selectedDictionary && missingHistoricalReview.length > 0" class="rm-dialect-review rm-missing-review" role="status">
          <IconSvg name="info" :size="13" />
          <span>{{ missingHistoricalReviewNotice }}</span>
        </div>
        <div
          v-if="!selectedDictionary && erhuaReviewItems.length > 0"
          class="rm-dialect-review rm-erhua-review"
          role="region"
          :aria-label="t('research.main.ui.erhuaBarAria')"
        >
          <span class="rm-erhua-head muted">{{ t('research.main.ui.erhuaBarHead') }}</span>
          <div
            v-for="item in erhuaReviewItems"
            :key="item.pairKey"
            class="rm-erhua-chip"
            :class="{ 'is-merged': item.isMerged, 'is-split': !item.isMerged }"
          >
            <span class="rm-erhua-word notranslate" translate="no">
              {{ item.isMerged ? item.mergedWord : `${item.baseChar} · ${item.suffixChar}` }}
            </span>
            <span class="rm-erhua-ipa ipa notranslate" translate="no">
              {{ item.isMerged ? `[${item.mergedIpa}]` : `[${item.splitBaseIpa} ${item.splitSuffixIpa}]` }}
            </span>
            <button
              type="button"
              class="btn xs"
              :title="item.isMerged
                ? t('research.main.ui.erhuaSplitTitle', { base: item.baseChar, suffix: item.suffixChar })
                : t('research.main.ui.erhuaMergeTitle', { word: item.mergedWord, ipa: item.mergedIpa })"
              @click="onToggleErhuaItem(item)"
            >
              {{ item.isMerged ? t('research.main.ui.erhuaSplitBtn') : t('research.main.ui.erhuaMergeBtn') }}
            </button>
          </div>
          <div v-if="erhuaReviewItems.length >= 2" class="rm-erhua-bulk">
            <button
              v-if="erhuaReviewItems.some((item) => item.isMerged)"
              type="button"
              class="btn xs"
              :title="t('research.main.ui.erhuaSplitAllTitle')"
              @click="onSetAllErhua(false)"
            >
              {{ t('research.main.ui.erhuaSplitAllBtn') }}
            </button>
            <button
              v-if="erhuaReviewItems.some((item) => !item.isMerged)"
              type="button"
              class="btn xs"
              :title="t('research.main.ui.erhuaMergeAllTitle')"
              @click="onSetAllErhua(true)"
            >
              {{ t('research.main.ui.erhuaMergeAllBtn') }}
            </button>
          </div>
        </div>

        <ReadingLayerFilterBar
          v-if="!selectedDictionary && (activeReadingFilterContext.summary.totalTaggedEntries > 0 || activeReadingFilterContext.legacyMcpBooks.length > 0)"
          :summary="activeReadingFilterContext.summary"
          :filter="activeReadingFilter"
          :book-label="activeReadingFilterLabel"
          :legacy-count="activeReadingFilterContext.legacyMcpBooks.length"
          :refreshing="refreshingReadingTags"
          @update:filter="onUpdateReadingLayerFilter"
          @refresh-tags="onRefreshActiveMcpTags"
        />

        <div class="rm-lower-timeline">
          <ResearchTimeline
            :recording-active="annotationPlaybackSource !== 'synthesis' && Boolean(loadedAnnotationRecording)"
            :candidate-badge-for="timelineCandidateBadgeFor"
            @send-pitch="openAnnotationInArranger"
            @keyframe-open="keyframeModalOpen = $event"
            @corpus-drop="onTimelineCorpusDrop"
            @play-selection="playTimelineSelection"
            @cut-range="onTimelineCutRange"
            @trim-silence="onTimelineTrimSilence"
            @save-dictionary="saveCurrentSyllableToPersonalLexicon"
            @playhead-scrub="onTimelinePlayheadScrub"
            @phoneme-focus="onTimelinePhonemeFocus"
            @selection-change="timelineSelectedSyllableIds = $event"
            @time-range-change="timelineTimeRangeSmp = $event"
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
        :aria-label="t('research.main.dictBtn')"
      >
        <div class="rm-dict-pop-head">
          <strong>{{ t('research.main.dictBtn') }}</strong>
          <div class="rm-dict-head-actions">
            <button
              type="button"
              class="btn xs"
              :title="t('research.main.ui.openDictMgrTitle')"
              @click="dictMenuOpen = false; openPronunciationDictionaryManager()"
            >
              <IconSvg name="external-link" :size="11" />
              <span>{{ t('research.main.ui.openDictMgrBtn') }}</span>
            </button>
            <button type="button" class="btn xs icon-only" :aria-label="t('research.main.ui.closeDictMenuAria')" @click="dictMenuOpen = false">
              <IconSvg name="close" :size="11" />
            </button>
          </div>
        </div>

        <div v-if="pinnedQuickItems.length" class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>{{ t('research.main.ui.pinnedSecHead') }}</span>
            <span class="muted">{{ t('research.main.ui.pinnedSecHint') }}</span>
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
            <span>{{ t('research.main.ui.saveStateHead') }}</span>
            <span v-if="currentEntryDurationLabel" class="muted mono">{{ currentEntryDurationLabel }}</span>
          </div>
          <div class="rm-dict-row">
            <CustomSelect
              v-model="effectiveSaveTargetId"
              size="xs"
              style="flex: 1"
              :options="saveTargetDictionaryOptions"
              :aria-label="t('research.main.ui.saveTargetAria')"
            />
          </div>
          <div class="rm-dict-row">
            <input
              v-model="saveEntryWordDraft"
              type="text"
              class="inp"
              style="flex: 1"
              :placeholder="effectiveEntryWord || t('research.main.ui.entryNamePh')"
              :aria-label="t('research.main.ui.entryNameAria')"
            />
          </div>
          <div v-if="currentEntryIpaPreview || currentLexiconSelection" class="rm-lexicon-save-preview">
            <span v-if="currentEntryIpaPreview" class="rm-lexicon-preview-line">
              <span class="muted">{{ t('research.main.ui.entryLbl') }}</span>
              <strong class="notranslate" translate="no">{{ effectiveEntryWord || t('research.main.ui.curEntryFallback') }}</strong>
              <span class="ipa notranslate" translate="no">[{{ currentEntryIpaPreview }}]</span>
            </span>
            <span v-if="currentLexiconSelection" class="rm-lexicon-preview-line">
              <span class="muted">{{ t('research.main.ui.sylLbl') }}</span>
              <strong class="notranslate" translate="no">{{ primarySelectedEntry?.syl.text }}</strong>
              <span class="ipa notranslate" translate="no">[{{ currentLexiconSelection.ipa }}]</span>
            </span>
          </div>
          <div v-else class="muted">{{ t('research.main.ui.saveStateEmpty') }}</div>
          <div class="rm-lexicon-save-row">
            <button
              type="button"
              class="btn xs primary"
              style="flex: 1"
              :disabled="!activeClip || !activeClip.syllable_order.length"
              :title="t('research.main.ui.saveEntryPopTitle')"
              @click="handleSaveCurrentEntry"
            >
              <IconSvg name="book" :size="11" />
              <span>{{ t('research.main.ui.saveEntryBtn') }}</span>
            </button>
            <button
              type="button"
              class="btn xs"
              style="flex: 1"
              :disabled="!currentLexiconSelection"
              :title="t('research.main.ui.saveSylPopTitle')"
              @click="saveCurrentSyllableToPersonalLexicon"
            >
              <span>{{ t('research.main.ui.saveSylBtn') }}</span>
            </button>
          </div>
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>{{ t('research.main.ui.sec1Zh') }}</span>
            <label class="rm-dict-chk">
              <input
                type="checkbox"
                :checked="dictionaryPrefs.zhUsePersonal"
                @change="updateDictionaryPrefs({ zhUsePersonal: ($event.target as HTMLInputElement).checked })"
              />
              <span>{{ t('research.main.ui.personalHanziFirst') }}</span>
            </label>
          </div>
          <CustomSelect
            size="xs"
            :model-value="zhDictionarySelectValue"
            :options="zhDictionaryOptions"
            :aria-label="t('research.main.ui.sec1ZhAria')"
            @update:model-value="(v) => selectZhDictionary(String(v))"
          />
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>{{ t('research.main.ui.sec2En') }}</span>
            <span class="rm-dict-prosody-tag">{{ t('research.main.jaProsodyNeural') }}</span>
          </div>
          <CustomSelect
            size="xs"
            :model-value="enDictionarySelectValue"
            :options="enDictionaryOptions"
            :aria-label="t('research.main.ui.sec2EnAria')"
            @update:model-value="(v) => selectEnDictionary(String(v))"
          />
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>{{ t('research.main.ui.sec3Ja') }}</span>
            <span class="rm-dict-prosody-tag">{{ jaPopoverProsodyTag }}</span>
          </div>
          <CustomSelect
            size="xs"
            :model-value="jaDictionarySelectValue"
            :options="jaDictionaryOptions"
            :aria-label="t('research.main.ui.sec3JaAria')"
            @update:model-value="(v) => selectJaDictionary(String(v))"
          />
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>{{ t('research.main.ui.sec4Ko') }}</span>
            <span class="rm-dict-prosody-tag">{{ t('research.main.ui.sec4KoTag') }}</span>
          </div>
          <CustomSelect
            size="xs"
            :model-value="koDictionarySelectValue"
            :options="koDictionaryOptions"
            :aria-label="t('research.main.ui.sec4KoAria')"
            @update:model-value="(v) => selectKoDictionary(String(v))"
          />
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>{{ t('research.main.ui.sec5Yue') }}</span>
            <span class="rm-dict-prosody-tag">{{ t('research.main.ui.sec5YueTag') }}</span>
          </div>
          <CustomSelect
            size="xs"
            :model-value="yueDictionarySelectValue"
            :options="yueDictionaryOptions"
            :aria-label="t('research.main.ui.sec5YueAria')"
            @update:model-value="(v) => selectYueDictionary(String(v))"
          />
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>{{ t('research.main.ui.sec6Hist') }}</span>
            <span class="rm-dict-prosody-tag">{{ t('research.main.ui.sec6HistTag') }}</span>
          </div>
          <CustomSelect
            size="xs"
            searchable
            :search-placeholder="t('research.main.ui.sec6HistSearch')"
            :model-value="ltcDictionarySelectValue"
            :options="ltcDictionaryOptions"
            :aria-label="t('research.main.ui.sec6HistAria')"
            @update:model-value="(v) => selectLtcDictionary(String(v))"
          />
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>{{ t('research.main.ui.sec7Global') }}</span>
            <span class="rm-dict-prosody-tag">{{ t('research.main.ui.sec7GlobalTag') }}</span>
          </div>
          <CustomSelect
            size="xs"
            searchable
            :search-placeholder="t('research.main.ui.sec7GlobalSearch')"
            :model-value="selectedDictionary ? selectedDictionary.id : selectedGlobalSiniticDictId"
            :options="dialectPackOptions"
            :aria-label="t('research.main.ui.sec7GlobalAria')"
            @update:model-value="(v) => selectDialectPack(String(v))"
          />
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>{{ t('research.main.ui.personalBookHead') }}</span>
            <span class="mono muted">{{ t('research.main.ui.entryCount', { count: activeUserEntryCount }) }}</span>
          </div>
          <div class="rm-dict-row">
            <CustomSelect
              size="xs"
              style="flex: 1"
              :model-value="activeUserLexiconBook.id"
              :options="userLexiconBookOptions"
              :aria-label="t('research.main.ui.personalBookHead')"
              @update:model-value="(v) => updateDictionaryPrefs({ activeBookId: String(v) })"
            />
            <button type="button" class="btn xs" :title="t('research.main.ui.exportPersonalTitle')" @click="handleExportPersonalLexicon">
              {{ t('research.main.ui.exportBtn') }}
            </button>
            <button type="button" class="btn xs" :title="t('research.main.ui.importPersonalTitle')" @click="lexiconImportInputRef?.click()">
              {{ t('research.main.ui.importBtn') }}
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
              :placeholder="t('research.main.ui.newBookPh')"
              @keydown.enter.prevent="handleCreateLexiconBook"
            />
            <button type="button" class="btn xs" :disabled="!newBookNameDraft.trim()" @click="handleCreateLexiconBook">
              {{ t('research.main.ui.newBtn') }}
            </button>
          </div>
        </div>

        <div class="rm-dict-sec rm-dict-call-box">
          <div class="rm-dict-sec-title">
            <span>{{ t('research.main.ui.callTagsHead') }}</span>
            <div class="rm-dict-head-actions">
              <button
                type="button"
                class="btn xs"
                @click="showAllCallTags = !showAllCallTags"
              >
                {{ showAllCallTags ? t('research.main.ui.callTagsLess') : t('research.main.ui.callTagsMore', { count: activeCallTagChips.length }) }}
              </button>
              <button
                type="button"
                class="btn xs"
                @click="dictMenuOpen = false; openPronunciationDictionaryManager()"
              >
                {{ t('research.main.ui.customBtn') }}
              </button>
            </div>
          </div>
          <p class="rm-dict-call-desc">
            {{ t('research.main.ui.callTagsDesc') }}
          </p>
          <input
            v-if="showAllCallTags || activeCallTagChips.length > 18"
            v-model="callTagFilter"
            type="text"
            class="inp rm-dict-tag-filter"
            :placeholder="t('research.main.ui.filterTagsPh')"
            :aria-label="t('research.main.ui.filterTagsAria')"
          />
          <div class="rm-dict-tag-chips">
            <button
              v-for="chip in visibleCallTagChips"
              :key="chip.tag"
              type="button"
              class="btn xs rm-dict-tag-chip"
              :title="t('research.main.ui.chipTip', { tag: chip.tag, target: chip.targetName })"
              @click="insertDirectiveTag(chip.tag)"
            >
              <span>{{ chip.tag }}</span>
            </button>
          </div>
        </div>

        <div class="rm-dict-note">
          <IconSvg name="info" :size="12" />
          <span>{{ t('research.main.ui.dictFooterNote') }}</span>
        </div>
      </div>

      <!-- Experimental Phoneme Batch Popover -->
      <ResearchPhonemeBatchPopover
        v-if="batchPhoneMenuOpen"
        ref="batchPhonePopoverRef"
        :style="batchPhoneMenuStyle"
        :clip="activeClip ?? null"
        :speaker="speakerModel"
        :selected-syllable-ids="selectedBatchSyllableIds"
        :original-snapshots="activeClipOriginalSnapshots"
        :has-timing-constraint-hint="hasBatchTimingConstraintHint"
        :can-reverse-audio="canReverseAudio"
        :is-playing-reversed="isPlayingReversed"
        :reversing-audio-busy="reversingAudioBusy"
        @close="batchPhoneMenuOpen = false"
        @apply="applyClipPhonemeBatch"
        @restore="restoreClipPhonemeBatch"
        @reverse-phonemes="reverseClipPhonemes"
        @toggle-reverse-audio="toggleReverseAudioPlayback"
      />

      <!-- Input Grammar & Prosody Priority Cheat-Sheet Popover -->
      <div
        v-if="syntaxMenuOpen"
        ref="syntaxMenuFloatingRef"
        class="rm-syntax-popover panel"
        :style="syntaxMenuStyle"
        role="dialog"
        :aria-label="t('research.main.ui.syntaxBtnAria')"
      >
        <div class="rm-dict-pop-head">
          <strong>{{ t('research.main.ui.syntaxBtnAria') }}</strong>
          <div class="rm-dict-head-actions">
            <button
              type="button"
              class="btn xs"
              :title="t('research.main.ui.engineSettingsTitle')"
              @click="syntaxMenuOpen = false; store.openOverlay('settings', 'engine')"
            >
              <IconSvg name="settings" :size="11" />
              <span>{{ t('research.main.ui.engineSettingsBtn') }}</span>
            </button>
            <button type="button" class="btn xs icon-only" :aria-label="t('research.main.ui.closeSyntaxAria')" @click="syntaxMenuOpen = false">
              <IconSvg name="close" :size="11" />
            </button>
          </div>
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title">
            <span>{{ t('research.main.ui.synSec1') }}</span>
            <span class="tree-tag">
              {{ effectiveTextProsodyEnabled ? t('research.main.ui.synNeuralOn') : t('research.main.ui.synRuleMode') }}
            </span>
          </div>
          <div class="rm-rule-list">
            <div class="rm-rule-item">
              <span class="rm-rule-num">1</span>
              <span><strong>{{ t('research.main.ui.synTier1Lead') }}</strong>{{ t('research.main.ui.colon') }}{{ t('research.main.ui.synTier1Body') }}</span>
            </div>
            <div class="rm-rule-item">
              <span class="rm-rule-num">2</span>
              <span><strong>{{ t('research.main.ui.synTier2Lead') }}</strong>{{ t('research.main.ui.colon') }}{{ t('research.main.ui.synTier2Body') }}</span>
            </div>
            <div class="rm-rule-item">
              <span class="rm-rule-num">3</span>
              <span><strong>{{ t('research.main.ui.synTier3Lead') }}</strong>{{ t('research.main.ui.colon') }}{{ t('research.main.ui.synTier3Body') }}</span>
            </div>
          </div>
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title"><span>{{ t('research.main.ui.synSec2') }}</span></div>
          <div class="rm-rule-list">
            <div class="rm-rule-item">
              <span class="rm-rule-num">{{ t('research.main.ui.badgeIn') }}</span>
              <span>
                <strong>{{ t('research.main.ui.synTrainedLead') }}</strong>{{ t('research.main.ui.colon') }}{{ t('research.main.ui.synTrainedBody') }}
              </span>
            </div>
            <div class="rm-rule-item">
              <span class="rm-rule-num">{{ t('research.main.ui.badgeOut') }}</span>
              <span>
                <strong>{{ t('research.main.ui.synUntrainedLead') }}</strong>{{ t('research.main.ui.colon') }}{{ t('research.main.ui.synUntrainedBody') }}
              </span>
            </div>
          </div>
        </div>

        <div class="rm-dict-sec">
          <div class="rm-dict-sec-title"><span>{{ t('research.main.ui.synSec3') }}</span></div>
          <table class="mini-tbl rm-syntax-tbl">
            <thead>
              <tr><th>{{ t('research.main.ui.colSyntax') }}</th><th>{{ t('research.main.ui.colExample') }}</th><th>{{ t('research.main.ui.colEffect') }}</th></tr>
            </thead>
            <tbody>
              <tr>
                <td><code>{{ t('research.main.ui.synTagCell') }}</code></td>
                <td><code>{{ t('research.main.ui.synTagEx') }}</code></td>
                <td>{{ t('research.main.ui.synTagEff') }}</td>
              </tr>
              <tr>
                <td><code>[IPA]</code></td>
                <td><code>[saːm⁵⁵ kɐu³⁵]</code></td>
                <td>{{ t('research.main.ui.synIpaEff') }}</td>
              </tr>
              <tr>
                <td><code>ˈ / ˌ · ː / ˑ / ̆</code></td>
                <td><code>[ˈpaː ˌpaˑ pă]</code></td>
                <td>{{ t('research.main.ui.synStressLenEff') }}</td>
              </tr>
              <tr>
                <td><code>ꜛ / ꜜ · ↗ / ↘</code></td>
                <td><code>[pa ꜜpa | ↗pa ta]</code></td>
                <td>{{ t('research.main.ui.synStepIntonEff') }}</td>
              </tr>
              <tr>
                <td><code>{{ t('research.main.ui.synSpaceCell') }}</code></td>
                <td><code>[ɹi.ækt]</code> · <code>[pʰa tʰa]</code></td>
                <td>{{ t('research.main.ui.synSpaceEff') }}</td>
              </tr>
              <tr>
                <td><code>‿</code></td>
                <td><code>[fɑːɹ̠‿əˈweɪ]</code></td>
                <td>{{ t('research.main.ui.synLinkEff') }}</td>
              </tr>
              <tr>
                <td><code>(.)</code></td>
                <td><code>[pʰa (.) tʰa]</code></td>
                <td>{{ t('research.main.ui.synShortEff') }}</td>
              </tr>
              <tr>
                <td><code>|</code> / <code>(..)</code> / <code>,</code></td>
                <td><code>[a | b]</code> · <code>[pʰa (..) tʰa]</code></td>
                <td>{{ t('research.main.ui.synMedEff') }}</td>
              </tr>
              <tr>
                <td><code>{{ t('research.main.ui.synLongCell') }}</code></td>
                <td><code>[a ‖ b]</code> · <code>[pʰa (...) tʰa]</code></td>
                <td>{{ t('research.main.ui.synLongEff') }}</td>
              </tr>
              <tr>
                <td><code>(0.5s)</code> / <code>(250ms)</code></td>
                <td><code>[pʰa (1.3 sec) tʰa]</code></td>
                <td>{{ t('research.main.ui.synTimedEff') }}</td>
              </tr>
              <tr>
                <td><code>{VoQS ...}</code></td>
                <td><code>{{ t('research.main.ui.synVoqsEx') }}</code></td>
                <td>{{ t('research.main.ui.synVoqsEff') }}</td>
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
            <strong id="rm-recon-title">{{ t('research.main.ui.reconBtn') }}</strong>
            <span class="mono muted">{{ loadedAnnotationRecording?.raw.name }}</span>
          </div>
          <p class="rm-recon-hint">
            {{ t('research.main.ui.reconModalDesc') }}
          </p>
          <label class="rm-recon-field">
            <span>{{ t('research.main.ui.reconModalTextLbl') }}</span>
            <textarea
              v-model="reconstructTextDraft"
              rows="2"
              class="inp"
              :placeholder="t('research.main.ui.reconModalTextPh')"
              autofocus
            />
          </label>
          <div class="rm-recon-field rm-recon-lang">
            <span>{{ t('research.main.ui.reconModalLangLbl') }}</span>
            <CustomSelect
              v-model="reconstructLangDraft"
              :options="reconstructLangOptions"
              size="sm"
              :aria-label="t('research.main.ui.reconModalLangLbl')"
            />
          </div>
          <div class="rm-recon-actions">
            <button type="button" class="btn sm" @click="closeReconstructModal">{{ t('research.main.ui.cancelBtn') }}</button>
            <button type="submit" class="btn sm primary">
              <IconSvg name="reconstruct" :size="12" />
              <span>{{ t('research.main.ui.reconModalRun') }}</span>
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
            <strong id="rm-recon-confirm-title">{{ t('research.main.ui.reconOverwriteTitle') }}</strong>
            <button type="button" class="btn xs icon-only" :aria-label="t('research.main.ui.closeConfirmAria')" @click="reconstructConfirmOpen = false">
              <IconSvg name="close" :size="11" />
            </button>
          </div>
          <div class="p-body rm-confirm-body">
            <p>{{ t('research.main.ui.reconOverwriteBody') }}</p>
            <div class="rm-recon-actions">
              <button type="button" class="btn sm" @click="reconstructConfirmOpen = false">{{ t('research.main.ui.cancelBtn') }}</button>
              <button type="button" class="btn sm danger" @click="confirmOverwriteReconstruct">{{ t('research.main.ui.reconOverwriteBtn') }}</button>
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
              <strong id="rm-first-synth-notice-title">{{ t('research.main.ui.firstSynthTitle') }}</strong>
            </div>
            <button
              type="button"
              class="btn xs icon-only"
              :aria-label="t('research.main.ui.closeNoticeAria')"
              @click="closeFirstUserSynthesisNotice"
            >
              <IconSvg name="close" :size="11" />
            </button>
          </div>
          <div class="p-body rm-first-synth-body">
            <p class="rm-first-synth-lead">
              {{ t('research.main.ui.firstSynthP1') }}
            </p>
            <div class="rm-first-synth-tip">
              {{ t('research.main.ui.firstSynthP2') }}
            </div>
            <div class="rm-first-synth-foot">
              <span class="rm-first-synth-once muted">{{ t('research.main.ui.firstSynthOnce') }}</span>
              <button
                ref="firstUserSynthesisNoticeConfirmBtnRef"
                type="button"
                class="btn sm primary"
                @click="closeFirstUserSynthesisNotice"
              >
                {{ t('research.main.ui.gotItBtn') }}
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

.rm-erhua-review {
  background: color-mix(in srgb, var(--panel) 84%, var(--sidebar));
  border: 1px solid var(--border);
  border-radius: var(--r-ctrl);
  gap: 6px 10px;
}

.rm-erhua-head {
  font-size: var(--fs-micro);
  white-space: nowrap;
}

.rm-erhua-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 4px 2px 7px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--border) 82%, transparent);
  background: var(--panel);
}

.rm-erhua-chip.is-merged {
  border-color: color-mix(in srgb, var(--accent) 42%, var(--border));
  background: color-mix(in srgb, var(--accent) 8%, var(--panel));
}

.rm-erhua-word {
  font-weight: 600;
  color: var(--text);
}

.rm-erhua-ipa {
  color: var(--muted);
  font-size: var(--control-font-size-xs);
}

.rm-erhua-bulk {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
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

.rm-equal-mode-sel {
  min-width: 118px;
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
  grid-template-columns: repeat(3, minmax(0, 1fr));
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

.rm-ipa-cell.wide {
  grid-column: span 2;
  font-size: 0.916667rem;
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

.rm-pbatch-trigger {
  flex: none;
  white-space: nowrap;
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
