<script setup lang="ts">
import '@/styles/acoustic-charts.css';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { currentLocale, t } from '@/i18n';
import { resolvePlaybackWindow } from '@/data/playback-transport';
import { SAMPLE_RATE_HZ, parseTextGrid, type TextGridDocument } from '@vocalcut/core';
import { M27Adapter, type AnatomyVtlnMode, type M27AlignmentLanguage, type M27AnimFrame, type M27TrajectoryAnim } from '@vocalcut/model-adapters';
import { defaultTractParams, tractRecordToArray19, useWorkbenchStore } from '@/stores/workbench';
import {
  drawM27GlottisCanvas,
  getM27GlottisVisHz,
  interpM27AnimState,
  readThemePalette,
  renderM27TractSvg,
} from '@/vendor/m27-tract-studio/tract-renderer.js';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import CompactSlider from '@/components/common/CompactSlider.vue';
import { getActiveSplitterValue } from '@/data/splitter-layout';
import VoiceRenderSelect from '@/components/common/VoiceRenderSelect.vue';
import { AUDIO_FILE_ACCEPT, decodeAudioBlob, ensureBrowserPlayableFile } from '@/data/audio-decode';
import { applyPeakAudioGain, normalizeAudioFile, synthesisGainMode, voiceRenderLabels, voiceRenderMode } from '@/data/voice-renderer';
import { createVoicePlaybackBus, voicePlaybackGain } from '@/data/voice-playback-gain';
import IconSvg from '@/components/common/IconSvg.vue';
import SendAudioMenu, { type SendAudioMenuItem } from '@/components/common/SendAudioMenu.vue';
import ModuleGuideButton from '@/components/guide/ModuleGuideButton.vue';
import SplitPane from '@/components/common/SplitPane.vue';
import { sendWorkspaceAudio, takeWorkspaceAudio, type AudioDestination } from '@/data/workspace-transfer';
import { denoiseFile } from '@/data/denoise';
import { clipFromTextGrid, readTextGridFile } from '@/data/textgrid-alignment';
import { fetchOnboardingAudioFile, ONBOARDING_AUDIO_SLOTS } from '@/data/onboarding-samples';
import { localModelsRevision } from '@/data/local-models';
import {
  DEFAULT_FEMALE_SPEAKER_ID,
  initializeSpeakerReferences,
  resolveSpeakerReferenceAudio,
  speakerReferenceId,
  speakerReferenceRevision,
} from '@/data/synthesis-speaker';
import { isDeepSeekApiBase } from '@/data/deepseek';
import ReconstructionAlignment from './ReconstructionAlignment.vue';
import ReconstructionMicControl from './ReconstructionMicControl.vue';
import ReconstructionTranscriptionActions from './ReconstructionTranscriptionActions.vue';
import AudioRecordPrepModal, { type AudioRecordPrepResult } from './AudioRecordPrepModal.vue';
import { ALIGNMENT_LANG_OPTIONS, isPurePhoneLang, toTranscriptionLang } from './alignment-options';
import { createModalBackdropGuard } from './modal-backdrop-guard';
import { fallbackAlignmentGrid } from './alignment-boundaries';
import {
  prepareReconstructionCut,
  type ReconstructionCutMedia,
  type ReconstructionCutSnapshot,
} from './reconstruction-cut';
import { useReconstructionMicMonitor } from './reconstruction-mic-monitor';
import { requestTranscription } from './reconstruction-transcription';
import { useLocalAsrSetup } from './reconstruction-asr-setup';
import {
  DEFAULT_REALTIME_DELAY_MS,
  M27RealtimeController,
  REALTIME_DELAY_TARGETS_MS,
  decodeTract3DFrame,
  encodeFloat32ToWavFile,
  prepareRealtimeSpeakerReference,
  warmUpRealtimeModels,
  type DecodedTract3DFrame,
  type RealtimeDelayTargetMs,
  type RealtimeMetrics,
  type RealtimeStepPayload,
} from './m27-realtime';
import LiveHead3DStage from './LiveHead3DStage.vue';
import { BROWSER_M33_BUILTIN_PRESET_EXTRAS } from '@/data/browser-m33-phonation-morph';
import {
  VOQS_BUILTIN_PRESET_DEFAULTS,
  isCreakyMixerPreset,
  isMixerPresetExperimental,
  mixerRequest,
  normalizeMixerPreset,
  type MixerMeta,
  type MixerPreset,
} from './voice-mixer';
import {
  loadReconstructionVoices,
  reconstructionVoices,
  saveReconstructionVoice,
} from '@/data/reconstruction-voices';
import {
  listReconstructionHistory,
  saveReconstructionHistory,
  type ReconstructionHistoryEntry,
  type ReconstructionVersion as Version,
} from '@/data/reconstruction-history';
import {
  RECORDED_IPA_SET_ID,
  duplicateActiveIpaPoseSet,
  ipaPoseSets,
  loadDefaultIpaPoses,
  saveIpaPoseToSet,
  selectIpaPoseSet,
  selectedIpaPoseSetId,
} from '@/data/ipa-pose-sets';
import {
  blobToBase64,
  encodeMonoWavBase64,
  m27ImportedEndpointA,
  m27ImportedEndpointB,
} from './research-utils';
import {
  encodeSpeakerReferenceAudioBufferBase64,
  encodeSpeakerReferenceBlobBase64,
} from '@/data/wav-encoding';
import {
  M27_AXIS_WIDTH_PX,
  M27_MAX_ZOOM,
  M27_MIN_ZOOM,
  M27_WINDOW_MS_OPTIONS,
  M27_ZOOMS,
  MODAL_STATIC_GLOTTIS_STATE,
  cleanTextGridWordLabels,
  clearM27Outputs,
  m27Session,
  neutralJd2Anim,
  replaceM27Url,
  resetM27SessionSource,
  stripRedundantPinyin,
  updateLegacyReconstructionRest,
  type AuditionWindowMs,
} from './m27-session';

const store = useWorkbenchStore();
const adapter = new M27Adapter();

// Bind persistent module-level session refs (T-55)
const {
  sourceFile,
  originalSource,
  originalSourceUrl,
  sourceName,
  speakerFile,
  originalSpeaker,
  speakerChoice,
  syncedGlobalSpeakerRev,
  voiceName,
  sourceReference,
  sourceTextGrid,
  sourceTextGridName,
  alignmentText,
  alignmentLang,
  alignmentMessage,
  historyId,
  historyStatus,
  rows,
  m33Rows,
  m33F0,
  m33Voiced,
  anim,
  currentDevice,
  outputs,
  urls,
  version,
  playheadSec,
  mediaDuration,
  speed,
  zoom,
  viewStartSec,
  selectionSec,
  cutUndo,
  auditionWindowMs,
  showLabels,
  vibMode,
  curveMode,
  anatomyVtlnMode,
  status,
} = m27Session;

// DOM refs
const audio = ref<HTMLAudioElement | null>(null);
const input = ref<HTMLInputElement | null>(null);
const textGridInput = ref<HTMLInputElement | null>(null);
const speakerInput = ref<HTMLInputElement | null>(null);
const tractSvg = ref<SVGSVGElement | null>(null);
const atlas = ref<HTMLCanvasElement | null>(null);
const tracksCanvas = ref<HTMLCanvasElement | null>(null);
const tracksPlotWrap = ref<HTMLElement | null>(null);
const rightColEl = ref<HTMLElement | null>(null);

// Resizable 3-column layout backed by central splitter-layout defaults + session drag state
const leftColWidth = ref(getActiveSplitterValue('m27Cols.left', 284));
const rightColWidth = ref(getActiveSplitterValue('m27Cols.right', 380));
const rightAnatomyShare = ref(getActiveSplitterValue('m27Cols.anatomySplit', 52));

// Local transient UI states
const cleaningSource = ref(false);
const cleaningSpeaker = ref(false);
const normalizingSource = ref(false);
const aligning = ref(false);
const transcribing = ref(false);
const savingVoice = ref(false);
const working = ref(false);
const workingAction = ref<'reconstruct' | 'resynthesize' | 'arranger' | null>(null);
const acquiringMic = ref(false);
const recording = ref(false);
const micMonitor = useReconstructionMicMonitor();
const { elapsed: micElapsed, bars: micBars, quiet: micQuiet } = micMonitor;

// Reference speaker recording + unified post-record prep modal
const acquiringSpeakerMic = ref(false);
const recordingSpeaker = ref(false);
const speakerMicMonitor = useReconstructionMicMonitor();
const { elapsed: speakerMicElapsed, bars: speakerMicBars, quiet: speakerMicQuiet } = speakerMicMonitor;
let speakerRecorder: MediaRecorder | null = null;
let speakerMicGen = 0;

interface M27RecordPrepDraft {
  target: 'source' | 'speaker';
  file: File;
  originalFile: File;
  text: string;
  lang: M27AlignmentLanguage;
  grid: TextGridDocument | null;
  fromExisting: boolean;
}
const recordPrepDraft = shallowRef<M27RecordPrepDraft | null>(null);
const incomingBackdropGuard = createModalBackdropGuard();
const assignBackdropGuard = createModalBackdropGuard();
const playing = ref(false);
const auditioningWindow = ref(false);
const cutting = ref(false);

// Realtime live vocal-tract reconstruction & neural voice synthesis state
const staticWebRealtime = __APP_STATIC_WEB__;
const liveActive = ref(false);
const liveStarting = ref(false);
const liveTractGeometry = ref(true);
const liveHead3D = ref(true);
const liveCameraEnabled = ref(true);
const liveCameraId = ref('');
const liveUseTimbreModel = ref(true);
const liveSynthAudio = ref(true);
const liveDelayStorageKey = 'vocalcut.reconstruction.liveDelayTargetMs';
function readLiveDelayTarget(): RealtimeDelayTargetMs {
  try {
    const stored = Number(localStorage.getItem(liveDelayStorageKey));
    return REALTIME_DELAY_TARGETS_MS.find((target) => target === stored) ?? DEFAULT_REALTIME_DELAY_MS;
  } catch {
    return DEFAULT_REALTIME_DELAY_MS;
  }
}
const liveDelayTargetMs = ref(readLiveDelayTarget());
const liveKeepRecording = ref(false);
const liveSpeakerKey = ref('');
const liveSpeakerMedianF0Hz = ref<number | null>(null);
const liveSpeakerPitchMatch = ref(true);
const livePreparingSpeaker = ref(false);
const liveStaleEngineWarning = ref(false);
const liveError = ref('');

const DEFAULT_CREAK_IRREG_BY_ID: Readonly<Record<string, number>> = {
  creaky: 0.30,
  creak: 0.30,
  whispery_creaky: 0.30,
  creaky_falsetto: 0.30,
  whispery_creaky_falsetto: 0.30,
};

function buildFallbackPhonationPresets(): MixerPreset[] {
  return Object.entries(VOQS_BUILTIN_PRESET_DEFAULTS).map(([id, item]) => {
    const extra = BROWSER_M33_BUILTIN_PRESET_EXTRAS[id];
    return {
      id,
      label: item.label,
      desc: item.desc,
      f0_shift_semitones: item.f0_shift_semitones,
      ...(extra?.f0_target_hz !== undefined ? { f0_target_hz: extra.f0_target_hz } : {}),
      default_f0_coupling: item.default_f0_coupling,
      is_voiceless_target: Boolean(extra?.is_voiceless_target ?? (id === 'voiceless')),
      supports_creak_irregularity: Boolean(extra?.supports_creak_irregularity ?? isCreakyMixerPreset({ id })),
      default_creak_irregularity: extra?.default_creak_irregularity ?? DEFAULT_CREAK_IRREG_BY_ID[id] ?? null,
      experimental: Boolean(extra?.experimental ?? isMixerPresetExperimental({ id, builtin: true })),
      builtin: true,
      source9_phys_pa: item.source9_phys_pa,
      ...(item.source14_phys_pa ? { source14_phys_pa: item.source14_phys_pa } : {}),
    };
  });
}

const livePhonationPresets = shallowRef<MixerPreset[]>(buildFallbackPhonationPresets());
const livePhonationPresetId = ref<string>('none');
const livePhonationStrengthPct = ref<number>(85);
const livePhonationF0Coupling = ref<boolean>(false);
const livePhonationCreakIrregPct = ref<number>(30);

const liveMetrics = ref<RealtimeMetrics>({
  computeMs: 0,
  roundTripMs: 0,
  playbackDelayMs: null,
  playbackRestarts: 0,
  skippedInputMs: 0,
  f0Hz: 0,
  prPa: 0,
  voiced: false,
  silent: true,
  timbreStatus: 'idle',
  phonationPreset: 'none',
  engineSupportsPhonation: true,
  speakerF0Ratio: 1,
  speakerTargetF0Hz: null,
  levelRms: 0,
  elapsedSec: 0,
});
const liveMonitorCanvas = ref<HTMLCanvasElement | null>(null);
const liveMonitorPlotWrap = ref<HTMLElement | null>(null);
const liveMinF0 = ref(40);
const liveMaxF0 = ref(320);
const liveMaxPR = ref(1200);
const liveStateSnapshot = shallowRef<ReturnType<typeof interpM27AnimState>>(null);
const liveAnimSnapshot = shallowRef<M27TrajectoryAnim | null>(null);
const liveTract3DSnapshot = shallowRef<DecodedTract3DFrame | null>(null);
const liveLatestM27Row = shallowRef<number[] | null>(null);
let liveController: M27RealtimeController | null = null;
let liveStartAbort: AbortController | null = null;
let finishLiveHeadPreparation: (() => void) | null = null;
let liveAnimQueue: Array<{ anim: M27TrajectoryAnim; startedAt: number; durSec: number }> = [];
let liveAnimRaf = 0;
let liveTraceHistory: number[][] = []; // rolling last 250 frames (5s @ 50Hz) of 27-dim Pa rows
let liveSpeakerPrepToken = 0;

const liveTimbreStatusText = computed(() => {
  if (!liveSynthAudio.value) return '';
  if (!liveUseTimbreModel.value) return t('research.m27.liveSpkNoModel');
  if (livePreparingSpeaker.value) return t('research.m27.liveSpkExtracting');
  const st = liveMetrics.value.timbreStatus;
  if (st === 'reference-cached') return t('research.m27.liveSpkRef', { name: speakerLabel.value });
  if (st === 'live-input-locked') return t('research.m27.liveSpkLocked');
  if (st === 'lecture-default' || st === 'builtin-default') {
    return __APP_STATIC_WEB__ ? t('research.m27.liveSpkWebDef') : t('research.m27.liveSpkLectureDef');
  }
  if (st === 'warming-input') return t('research.m27.liveSpkWarming');
  return speakerFile.value ? t('research.m27.liveSpkRef', { name: speakerLabel.value }) : t('research.m27.liveSpkPending');
});

const activeLivePhonationPreset = computed<MixerPreset | null>(() =>
  livePhonationPresetId.value === 'none'
    ? null
    : livePhonationPresets.value.find((item) => item.id === livePhonationPresetId.value) ?? null,
);

function formatLivePhonationOption(preset: MixerPreset, group: string): SelectOption<string> {
  const badgeMatch = preset.label.match(/\s*·\s*([^)）]+)[)）]\s*$/);
  const badge = badgeMatch?.[1]?.trim() || (!preset.builtin ? t('research.m27.badgeCustom') : preset.id === 'voiceless' ? t('research.m27.badgeVoiceless') : undefined);
  const compactLabel = badgeMatch
    ? preset.label.replace(/\s*·\s*[^)）]+([)）])\s*$/, '$1').trim()
    : preset.label;
  return {
    value: preset.id,
    label: compactLabel,
    badge,
    group,
  };
}

const livePhonationOptions = computed<SelectOption<string>[]>(() => {
  void currentLocale.value;
  const core: SelectOption<string>[] = [];
  const experimental: SelectOption<string>[] = [];
  const custom: SelectOption<string>[] = [];
  for (const preset of livePhonationPresets.value) {
    if (!preset.builtin) {
      custom.push(formatLivePhonationOption(preset, t('research.m27.grpCustomPhonation')));
    } else if (isMixerPresetExperimental(preset)) {
      experimental.push(formatLivePhonationOption(preset, t('research.m27.grpExpVoqs')));
    } else {
      core.push(formatLivePhonationOption(preset, t('research.m27.grpCorePhonation')));
    }
  }
  return [
    { value: 'none', label: t('research.m27.livePhonationNone'), badge: t('common.default') },
    ...core,
    ...experimental,
    ...custom,
  ];
});

const activeLivePhonationShortLabel = computed(() => {
  void currentLocale.value;
  const preset = activeLivePhonationPreset.value;
  if (!preset) return t('research.m27.livePhonationOriginal');
  const shortName = preset.label.replace(/\s*[（(][^()（）]*[）)]\s*$/, '').trim() || preset.label;
  return `${shortName} ${Math.round(livePhonationStrengthPct.value)}%`;
});

const livePhonationIsCreaky = computed(() => isCreakyMixerPreset(activeLivePhonationPreset.value));

const livePhonationHasF0Option = computed(() => {
  const preset = activeLivePhonationPreset.value;
  if (!preset) return false;
  return Boolean(
    preset.default_f0_coupling ||
    (typeof preset.f0_target_hz === 'number' && preset.f0_target_hz > 0) ||
    Math.abs(preset.f0_shift_semitones) > 0.05,
  );
});

const livePhonationDefaultIrregPct = computed(() => {
  const preset = activeLivePhonationPreset.value;
  if (!preset) return 30;
  const raw = preset.default_creak_irregularity ?? DEFAULT_CREAK_IRREG_BY_ID[preset.id] ?? 0.30;
  return Math.round(Math.max(0, Math.min(1, raw)) * 100);
});

const showLiveSpeakerPitchMatch = computed(() =>
  !liveUseTimbreModel.value || getLiveSpeakerMode() !== 'input',
);

const liveTargetSpeakerF0Display = computed<number | null>(() => {
  if (!showLiveSpeakerPitchMatch.value) return null;
  if (!liveUseTimbreModel.value || getLiveSpeakerMode() === 'lecture') return 165;
  return liveSpeakerMedianF0Hz.value ?? liveMetrics.value.speakerTargetF0Hz;
});

function selectLivePhonationPreset(value: string | number) {
  const id = String(value);
  livePhonationPresetId.value = id;
  if (id === 'none') {
    livePhonationF0Coupling.value = false;
    liveStaleEngineWarning.value = false;
    return;
  }
  const preset = livePhonationPresets.value.find((item) => item.id === id);
  livePhonationF0Coupling.value = Boolean(preset?.default_f0_coupling);
  const rawIrreg = preset?.default_creak_irregularity ?? DEFAULT_CREAK_IRREG_BY_ID[id];
  if (typeof rawIrreg === 'number' && Number.isFinite(rawIrreg)) {
    livePhonationCreakIrregPct.value = Math.round(Math.max(0, Math.min(1, rawIrreg)) * 100);
  } else {
    livePhonationCreakIrregPct.value = 30;
  }
}

function selectLiveSpeaker(key: string | number) {
  if (!liveUseTimbreModel.value) {
    liveUseTimbreModel.value = true;
  }
  chooseSpeakerReference(key);
}

function triggerLiveSpeakerUpload() {
  if (!liveUseTimbreModel.value) {
    liveUseTimbreModel.value = true;
  }
  speakerInput.value?.click();
}

const audioEditBlocked = computed(() =>
  working.value || aligning.value || transcribing.value || cleaningSource.value ||
  cleaningSpeaker.value || normalizingSource.value || acquiringMic.value || recording.value ||
  liveActive.value || liveStarting.value,
);
const canEditAudio = computed(() => !!sourceFile.value && !cutting.value && !audioEditBlocked.value);
const CUT_UNDO_LIMIT = 8;

// T-04 Incoming m27Align dialog state
const incomingDialogOpen = ref(false);

// T-49 Assign current frame to IPA modal state
const assignModalOpen = ref(false);
const assignSymbol = ref('');
const assignSetId = ref(selectedIpaPoseSetId.value);
const newSchemeName = ref(t('research.m27.defaultSchemeName'));

const history = shallowRef<ReconstructionHistoryEntry[]>([]);
let historyWrites = Promise.resolve();
let unmounted = false;

const defaultMaleVoice = 'default-male';
const defaultFemaleVoice = 'default-female';
const legacyLectureVoice = 'jingjing-lecture';
const inputVoice = 'input';
const uploadedVoice = '__uploaded__';
const MODEL_ALIGNED_PREFIX_RE = /^(?:模型对齐|Model Aligned|モデル整列)\s*·\s*/;
const EDITED_GRID_PREFIX_RE = /^(?:已校正|Edited|校正済)\s*·\s*/;
const INCOMING_ALIGN_EXAMPLES = '春眠不觉晓 / Hello world / こんにちは / 안녕하세요';
function isBuiltinVoiceChoice(id: string): id is 'default-male' | 'default-female' | 'jingjing-lecture' {
  return id === defaultMaleVoice || id === defaultFemaleVoice || id === legacyLectureVoice;
}
function builtinVoiceLabel(id?: string): string {
  if (id === defaultFemaleVoice) return t('research.m27.defaultFemale');
  return t('research.m27.defaultMale');
}

const alignLangOptions = computed(() => {
  void currentLocale.value;
  return ALIGNMENT_LANG_OPTIONS.map((o) => ({ value: o.value, label: o.label }));
});

const liveDelayOptions = computed(() =>
  REALTIME_DELAY_TARGETS_MS.map((delay) => ({
    value: delay,
    label: t('research.m27.delaySec', { sec: (delay / 1000).toFixed(1) }),
  })),
);

const auditionWindowOptions = M27_WINDOW_MS_OPTIONS.map((ms) => ({
  value: ms,
  label: `±${ms} ms`,
}));

// T-11: 'input' ("沿用输入音色") is strictly the first & default choice
const speakerOptions = computed(() => {
  const saved = reconstructionVoices.value.map((item) => ({ value: item.id, label: item.name }));
  const hasSavedChoice = saved.some((item) => item.value === speakerChoice.value);
  const uploaded = speakerFile.value && !hasSavedChoice
    ? [{ value: uploadedVoice, label: t('research.m27.tempRefVoice', { name: speakerFile.value.name }) }]
    : [];
  return [
    { value: inputVoice, label: t('research.m27.useInputVoice') },
    { value: defaultMaleVoice, label: t('research.m27.defaultMale') },
    { value: defaultFemaleVoice, label: t('research.m27.defaultFemale') },
    ...saved,
    ...uploaded,
  ];
});

const speakerLabel = computed(() => {
  if (speakerFile.value) return speakerFile.value.name;
  if (isBuiltinVoiceChoice(speakerChoice.value)) return builtinVoiceLabel(speakerChoice.value);
  return t('research.m27.useInputVoice');
});

const voiceRenderHint = computed(
  () => t('research.m27.renderHint', { name: speakerLabel.value }),
);

const fixedTextGrid = computed(
  () => !!sourceTextGrid.value && !MODEL_ALIGNED_PREFIX_RE.test(sourceTextGridName.value),
);

const chosenName = computed<Record<Version, string>>(() => ({
  source: t('research.m27.verSource'),
  neural: t('research.m27.verNeural'),
  physical: t('research.m27.verPhysical'),
}));
const versions: Version[] = ['source', 'neural', 'physical'];
const selectedUrl = computed(() => urls.value[version.value]);

const hasResult = computed(() => rows.value.length > 0);
const decodedDur = ref(0);
const duration = computed(() =>
  Math.max(0, mediaDuration.value || decodedDur.value || anim.value?.duration_sec || rows.value.length / 50),
);
const totalTimelineSec = computed(() =>
  Math.max(0.05, duration.value, sourceTextGrid.value?.xmax ?? 0),
);

const clampedZoom = computed(() => Math.max(M27_MIN_ZOOM, Math.min(M27_MAX_ZOOM, zoom.value || 1)));
const viewSpanSec = computed(() => totalTimelineSec.value / clampedZoom.value);
const maxViewStartSec = computed(() => Math.max(0, totalTimelineSec.value - viewSpanSec.value));
const clampedViewStartSec = computed(() =>
  Math.max(0, Math.min(maxViewStartSec.value, viewStartSec.value || 0)),
);
const viewEndSec = computed(() => clampedViewStartSec.value + viewSpanSec.value);

const state = computed(() => interpM27AnimState(anim.value, playheadSec.value));
const activeRow = computed(() =>
  rows.value.length
    ? rows.value[Math.max(0, Math.min(rows.value.length - 1, Math.floor(playheadSec.value * 50)))]
    : undefined,
);
const interpolatedActiveRow = computed(() => {
  const list = rows.value;
  if (!list.length) return undefined;
  const pos = Math.max(0, Math.min(list.length - 1, playheadSec.value * 50));
  const lo = Math.floor(pos);
  const hi = Math.min(list.length - 1, lo + 1);
  const alpha = pos - lo;
  if (lo === hi || alpha < 1e-6) return list[lo];
  const r0 = list[lo];
  const r1 = list[hi];
  return r0.map((v, i) => v + ((r1[i] ?? v) - v) * alpha);
});

const phoneBoundaries = computed(() => {
  if (sourceTextGrid.value) {
    const tier = sourceTextGrid.value.tiers.find(
      (entry) =>
        entry.kind === 'IntervalTier' &&
        /phone|phoneme|segment|\bseg\b|ipa|音素|音标/i.test(entry.name),
    );
    return (tier?.kind === 'IntervalTier' ? tier.intervals : []).filter((entry) => entry.text.trim());
  }
  return (
    sourceReference.value?.phones.map((phone) => ({
      xmin: phone.start_s,
      xmax: phone.end_s,
      text: phone.label,
    })) ?? []
  );
});

const currentPhoneAtPlayhead = computed(() => {
  const t = playheadSec.value;
  const list = phoneBoundaries.value;
  const halfOpenHit = list.find(
    (iv) => t >= iv.xmin && t < iv.xmax && iv.text.trim() && iv.text.trim() !== 'sil',
  );
  if (halfOpenHit) return halfOpenHit.text.trim();
  const last = list.at(-1);
  if (last && Math.abs(t - last.xmax) <= 1e-6 && last.text.trim() && last.text.trim() !== 'sil') {
    return last.text.trim();
  }
  return '';
});

const uniqueAlignedPhones = computed(() => {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const iv of phoneBoundaries.value) {
    const sym = iv.text.trim();
    if (sym && sym !== 'sil' && sym !== 'sp' && !seen.has(sym)) {
      seen.add(sym);
      list.push(sym);
    }
  }
  return list.slice(0, 18);
});

// Full 33-dim motor + F0 display row builder (cols 0..32 = M33 physical dims, col 33 = F0 Hz)
function m27RowToDisplay34(row: readonly number[], lm?: readonly number[]): number[] {
  const f0 = Number.isFinite(row[17]) ? row[17] : 0;
  const pr = Number.isFinite(row[18]) ? row[18] : 0;
  const xb = Number.isFinite(row[19]) ? row[19] : 0.05;
  const xt = Number.isFinite(row[20]) ? row[20] : 0.05;
  const ca = Number.isFinite(row[21]) ? row[21] : 0.02;
  const lag = Number.isFinite(row[22]) ? row[22] : 1.222;
  const ra = Number.isFinite(row[23]) ? row[23] : 0;
  const ps = Number.isFinite(row[24]) ? row[24] : 0.45;
  const fl = Number.isFinite(row[25]) ? row[25] : 20;
  const shim = Number.isFinite(row[26]) ? row[26] : 0;
  const trx = lm && lm.length >= 8 && Number.isFinite(lm[6]) ? lm[6] : -1.8;
  const tryVal = lm && lm.length >= 8 && Number.isFinite(lm[7]) ? lm[7] : -2.4;
  const skew = Math.max(-0.5, Math.min(0.5, 0.15 + (ps - 0.45) * 0.38));
  const aspG = pr > 30 ? Math.max(0, Math.min(0.85, (ca - 0.035) * 3.8 + Math.max(0, xb - 0.07) * 2.2)) : 0;
  return [
    row[0] ?? 0.5, row[1] ?? -4.75, row[2] ?? -0.1, row[3] ?? -2.5,
    row[4] ?? 0, row[5] ?? 0.9, row[6] ?? 0.4, row[7] ?? -0.1,
    row[8] ?? 0.1, row[9] ?? -1.4, row[10] ?? 4.2, row[11] ?? -1.0,
    row[12] ?? 2.2, row[13] ?? 0, row[14] ?? 0.2, row[15] ?? 0, row[16] ?? 0,
    trx, tryVal, 0,
    pr, xb, xt, ca, lag, ra, fl, 0, skew, 0.15, aspG, 0, shim,
    f0,
  ];
}

const displayRows33 = computed<number[][]>(() => {
  const native = m33Rows.value;
  const legacy = rows.value;
  if (native.length > 0 && (legacy.length === 0 || native.length === legacy.length)) {
    const f0List = m33F0.value;
    return native.map((row, idx) => {
      const f0 = f0List[idx] ?? legacy[idx]?.[17] ?? 0;
      return row.length >= 33 ? [...row.slice(0, 33), f0] : m27RowToDisplay34(legacy[idx] ?? []);
    });
  }
  const timeline = anim.value;
  return legacy.map((row, idx) => m27RowToDisplay34(row, interpM27AnimState(timeline, idx / 50)?.lm));
});

const interpolatedDisplayRow33 = computed(() => {
  const list = displayRows33.value;
  if (!list.length) return undefined;
  const pos = Math.max(0, Math.min(list.length - 1, playheadSec.value * 50));
  const lo = Math.floor(pos);
  const hi = Math.min(list.length - 1, lo + 1);
  const alpha = pos - lo;
  if (lo === hi || alpha < 1e-6) return list[lo];
  const r0 = list[lo];
  const r1 = list[hi];
  return r0.map((v, i) => v + ((r1[i] ?? v) - v) * alpha);
});

// Full 33-dim parameter lanes (5 tract lanes = 20D, 4 glottis lanes = F0 + 13D source) grouped into 9 lanes
type ChartColorToken = 'teal' | 'accent' | 'violet' | 'warning' | 'danger' | 'success';

interface ParamSeriesSpec {
  label: string;
  col: number;
  colorToken: ChartColorToken;
  min: number;
  max: number;
  dec: number;
  unit: string;
  dash?: number[];
  fillToken?: 'violet-bg' | 'teal-bg';
  fallback?: number;
}

interface ParamLaneSpec {
  id: string;
  group: 'tract' | 'glottis';
  name: string;
  unitLabel: string;
  topTick: string;
  botTick: string;
  hint: string;
  zeroVal?: number;
  zeroRange?: [number, number];
  series: ParamSeriesSpec[];
}

const LANE_HEIGHT_PX = 50;

function readSemanticChartColors(el: HTMLElement): Record<ChartColorToken | 'violet-bg' | 'teal-bg' | 'playhead', string> {
  const cs = getComputedStyle(el);
  const pick = (name: string) => cs.getPropertyValue(name).trim();
  const text = pick('--text');
  return {
    teal: pick('--teal') || text,
    accent: pick('--accent') || text,
    violet: pick('--violet') || text,
    warning: pick('--warning') || text,
    danger: pick('--danger') || text,
    success: pick('--success') || text,
    'violet-bg': pick('--violet-bg') || 'transparent',
    'teal-bg': pick('--teal-bg') || 'transparent',
    playhead: pick('--danger') || pick('--accent') || text,
  };
}

function buildParamLanes(
  minF0: number,
  maxF0: number,
  maxPR: number,
  mode: typeof curveMode.value,
): ParamLaneSpec[] {
  const all: ParamLaneSpec[] = [
    {
      id: 'hyoid-jaw',
      group: 'tract',
      name: t('research.m27.lane.larynxJaw'),
      unitLabel: '%',
      topTick: '100%',
      botTick: '0%',
      hint: t('research.m27.lane.larynxJawHint'),
      series: [
        { label: 'HY', col: 1, colorToken: 'teal', min: -6.0, max: -3.5, dec: 2, unit: 'cm', fallback: -4.75 },
        { label: 'HX', col: 0, colorToken: 'success', min: 0.0, max: 1.0, dec: 2, unit: '', dash: [4, 2], fallback: 0.5 },
        { label: 'JA', col: 3, colorToken: 'accent', min: -7.0, max: 0.0, dec: 2, unit: '°', fallback: -2.5 },
        { label: 'JX', col: 2, colorToken: 'violet', min: -0.5, max: 0.0, dec: 2, unit: 'cm', dash: [4, 2], fallback: -0.1 },
        { label: 'LH', col: 19, colorToken: 'warning', min: -1.0, max: 1.0, dec: 2, unit: 'cm', dash: [2, 2], fallback: 0 },
      ],
    },
    {
      id: 'lip-velum',
      group: 'tract',
      name: t('research.m27.lane.lipVelum'),
      unitLabel: '%',
      topTick: '100%',
      botTick: '0%',
      hint: t('research.m27.lane.lipVelumHint'),
      series: [
        { label: 'LD', col: 5, colorToken: 'accent', min: -2.0, max: 4.0, dec: 2, unit: 'cm', fallback: 0.9 },
        { label: 'LP', col: 4, colorToken: 'violet', min: -1.0, max: 1.0, dec: 2, unit: '', dash: [4, 2], fallback: 0 },
        { label: 'VO', col: 7, colorToken: 'teal', min: -0.1, max: 1.5, dec: 2, unit: '', fallback: -0.1 },
        { label: 'VS', col: 6, colorToken: 'warning', min: 0.0, max: 1.0, dec: 2, unit: '', dash: [4, 2], fallback: 0.4 },
      ],
    },
    {
      id: 'tongue-body',
      group: 'tract',
      name: t('research.m27.lane.tongueBody'),
      unitLabel: 'cm',
      topTick: '+6.5',
      botTick: '-6.0',
      hint: t('research.m27.lane.tongueBodyHint'),
      zeroVal: 0,
      zeroRange: [-6.0, 6.5],
      series: [
        { label: 'TCX', col: 8, colorToken: 'warning', min: -6.0, max: 6.5, dec: 2, unit: '' },
        { label: 'TCY', col: 9, colorToken: 'danger', min: -6.0, max: 6.5, dec: 2, unit: '' },
        { label: 'TBX', col: 12, colorToken: 'success', min: -6.0, max: 6.5, dec: 2, unit: '', dash: [4, 2] },
        { label: 'TBY', col: 13, colorToken: 'accent', min: -6.0, max: 6.5, dec: 2, unit: '', dash: [4, 2] },
        { label: 'TRX', col: 17, colorToken: 'teal', min: -6.0, max: 6.5, dec: 2, unit: '', dash: [2, 2], fallback: -1.8 },
        { label: 'TRY', col: 18, colorToken: 'violet', min: -6.0, max: 6.5, dec: 2, unit: '', dash: [2, 2], fallback: -2.4 },
      ],
    },
    {
      id: 'tongue-tip',
      group: 'tract',
      name: t('research.m27.lane.tongueTip'),
      unitLabel: 'cm',
      topTick: '+7.5',
      botTick: '-3.0',
      hint: t('research.m27.lane.tongueTipHint'),
      zeroVal: 0,
      zeroRange: [-3.0, 7.5],
      series: [
        { label: 'TTX', col: 10, colorToken: 'danger', min: -3.0, max: 7.5, dec: 2, unit: 'cm', fallback: 4.2 },
        { label: 'TTY', col: 11, colorToken: 'violet', min: -3.0, max: 7.5, dec: 2, unit: 'cm', fallback: -1.0 },
      ],
    },
    {
      id: 'tongue-side',
      group: 'tract',
      name: t('research.m27.lane.tongueSide'),
      unitLabel: t('research.m27.lane.ratioUnit'),
      topTick: '+1.0',
      botTick: '-1.0',
      hint: t('research.m27.lane.tongueSideHint'),
      zeroVal: 0,
      zeroRange: [-1.0, 1.0],
      series: [
        { label: 'TS1', col: 14, colorToken: 'teal', min: -1.0, max: 1.0, dec: 2, unit: '' },
        { label: 'TS2', col: 15, colorToken: 'accent', min: -1.0, max: 1.0, dec: 2, unit: '', dash: [4, 2] },
        { label: 'TS3', col: 16, colorToken: 'warning', min: -1.0, max: 1.0, dec: 2, unit: '' },
      ],
    },
    {
      id: 'f0',
      group: 'glottis',
      name: t('research.m27.lane.f0'),
      unitLabel: 'Hz',
      topTick: `${maxF0}`,
      botTick: `${minF0}`,
      hint: t('research.m27.lane.f0Hint', { min: minF0, max: maxF0 }),
      series: [
        { label: t('research.m27.lane.f0'), col: 33, colorToken: 'warning', min: minF0, max: maxF0, dec: 0, unit: 'Hz', fallback: 120 },
      ],
    },
    {
      id: 'pr',
      group: 'glottis',
      name: t('research.m27.lane.pressure'),
      unitLabel: 'Pa',
      topTick: `${maxPR}`,
      botTick: '0',
      hint: t('research.m27.lane.pressureHint', { max: maxPR }),
      series: [
        { label: t('research.m27.lane.pressure'), col: 20, colorToken: 'violet', min: 0, max: maxPR, dec: 0, unit: 'Pa', fillToken: 'violet-bg', fallback: 0 },
      ],
    },
    {
      id: 'glottis-geom',
      group: 'glottis',
      name: t('research.m27.lane.glottis'),
      unitLabel: '%',
      topTick: '100%',
      botTick: '0%',
      hint: t('research.m27.lane.glottisHint'),
      series: [
        { label: 'XB', col: 21, colorToken: 'success', min: -0.05, max: 0.3, dec: 2, unit: '' },
        { label: 'XT', col: 22, colorToken: 'accent', min: -0.05, max: 0.3, dec: 2, unit: '' },
        { label: 'CA', col: 23, colorToken: 'violet', min: -0.25, max: 0.25, dec: 2, unit: '', dash: [4, 2] },
        { label: 'LAG', col: 24, colorToken: 'warning', min: 0.0, max: 3.1415, dec: 2, unit: '', dash: [4, 2], fallback: 1.22 },
        { label: 'SKEW', col: 28, colorToken: 'teal', min: -0.5, max: 0.5, dec: 2, unit: '', dash: [2, 2], fallback: 0.15 },
        { label: 'REG', col: 29, colorToken: 'danger', min: 0.0, max: 1.0, dec: 2, unit: '', dash: [2, 2], fallback: 0.15 },
      ],
    },
    {
      id: 'glottis-dyn',
      group: 'glottis',
      name: t('research.m27.lane.excitation'),
      unitLabel: '%',
      topTick: '100%',
      botTick: '0%',
      hint: t('research.m27.lane.excitationHint'),
      series: [
        { label: 'RA', col: 25, colorToken: 'danger', min: -1.0, max: 1.0, dec: 2, unit: '' },
        { label: 'FL', col: 26, colorToken: 'accent', min: 0.0, max: 100.0, dec: 0, unit: '%', dash: [4, 2], fallback: 20 },
        { label: 'DP', col: 27, colorToken: 'warning', min: 0.0, max: 1.0, dec: 2, unit: '' },
        { label: 'ASP', col: 30, colorToken: 'teal', min: 0.0, max: 1.0, dec: 2, unit: '' },
        { label: 'TILT', col: 31, colorToken: 'success', min: -1.0, max: 1.0, dec: 2, unit: '', dash: [2, 2] },
        { label: 'SHIM', col: 32, colorToken: 'violet', min: 0.0, max: 100.0, dec: 0, unit: '%', dash: [4, 2], fallback: 0 },
      ],
    },
  ];

  if (mode === 'tract') return all.filter((l) => l.group === 'tract');
  if (mode === 'glottis') return all.filter((l) => l.group === 'glottis');
  return all;
}

const paramLanes = computed<ParamLaneSpec[]>(() => {
  const dataRows = displayRows33.value;
  let minF0 = 40;
  let maxF0 = 320;
  let maxPR = 1200;
  for (let i = 0; i < dataRows.length; i++) {
    const f0 = dataRows[i][33];
    const pr = dataRows[i][20];
    if (Number.isFinite(f0) && f0 > 0 && f0 < minF0) minF0 = f0;
    if (Number.isFinite(f0) && f0 > maxF0) maxF0 = f0;
    if (Number.isFinite(pr) && pr > maxPR) maxPR = pr;
  }
  minF0 = minF0 < 40 ? Math.max(0, Math.floor(minF0 / 10) * 10) : 40;
  maxF0 = Math.ceil(maxF0 / 50) * 50;
  maxPR = Math.min(1600, Math.ceil(maxPR / 200) * 200);
  return buildParamLanes(minF0, maxF0, maxPR, curveMode.value);
});

const liveParamLanes = computed<ParamLaneSpec[]>(() =>
  buildParamLanes(liveMinF0.value, liveMaxF0.value, liveMaxPR.value, curveMode.value),
);

let alignmentRun = 0;
let speakerGeneration = 0;
let sourceGeneration = 0;
let requestGeneration = 0;
let captureGeneration = 0;
let cutGeneration = 0;
let auditionGeneration = 0;
let switchingVersionSeek: number | null = null;
let pendingSourceNormalization: Promise<void> | null = null;
let recorder: MediaRecorder | null = null;
let speechRec: { stop: () => void } | null = null;
let transcriptionRequest: AbortController | null = null;
let browserAnalysisRequest: AbortController | null = null;
let frameLoop = 0;
let observer: ResizeObserver | null = null;

// Dedicated Web Audio context & decoded cache for local ±windowMs audition (T-49)
let auditionCtx: AudioContext | null = null;
let auditionNode: AudioBufferSourceNode | null = null;
let auditionVoiceBus: ReturnType<typeof createVoicePlaybackBus> | null = null;
const decodedBlobCache = new WeakMap<Blob, Promise<AudioBuffer>>();

const safeReason = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function waitForSourceNormalization(): Promise<void> {
  if (pendingSourceNormalization) {
    try {
      await pendingSourceNormalization;
    } catch {
      // ignore normalization errors
    }
  }
}

function stopAuditionWindow() {
  auditionGeneration++;
  if (auditionNode) {
    try {
      auditionNode.onended = null;
      auditionNode.stop();
      auditionNode.disconnect();
    } catch {
      // ignore stopped node
    }
    auditionNode = null;
  }
  if (auditionVoiceBus) {
    auditionVoiceBus.dispose();
    auditionVoiceBus = null;
  }
  auditioningWindow.value = false;
}

let activePlayEndSec = Infinity;

function stopPlayback() {
  stopAuditionWindow();
  if (audio.value && !audio.value.paused && Number.isFinite(audio.value.currentTime)) {
    playheadSec.value = audio.value.currentTime;
  }
  activePlayEndSec = Infinity;
  audio.value?.pause();
  playing.value = false;
  cancelAnimationFrame(frameLoop);
}

function clearOutputsLocal() {
  browserAnalysisRequest?.abort();
  requestGeneration++;
  working.value = false;
  workingAction.value = null;
  stopPlayback();
  clearM27Outputs();
}

function stopSpeechRecognition() {
  if (speechRec) {
    try {
      speechRec.stop();
    } catch {
      // ignore
    }
    speechRec = null;
  }
}

function discardCapture() {
  captureGeneration++;
  acquiringMic.value = false;
  recording.value = false;
  micMonitor.stop();
  stopSpeechRecognition();
  if (recorder) {
    recorder.onstop = null;
    if (recorder.state !== 'inactive') recorder.stop();
    recorder.stream.getTracks().forEach((t) => t.stop());
    recorder = null;
  }
}

function resetSource(name: string) {
  discardCapture();
  stopPlayback();
  switchingVersionSeek = null;
  pendingSourceNormalization = null;
  normalizingSource.value = false;
  alignmentRun++;
  aligning.value = false;
  cancelTranscription();
  cleaningSource.value = false;
  cutGeneration++;
  cutting.value = false;
  decodedDur.value = 0;
  resetM27SessionSource(name);
  return ++sourceGeneration;
}

function rememberSource(newEntry = false) {
  if (!sourceFile.value || !originalSource.value) return;
  if (newEntry || !historyId.value) historyId.value = crypto.randomUUID();
  const item: ReconstructionHistoryEntry = {
    id: historyId.value,
    updated: Date.now(),
    name: sourceName.value,
    source: sourceFile.value,
    original: originalSource.value,
    version: version.value,
    speaker: speakerFile.value,
    originalSpeaker: originalSpeaker.value,
    speakerProfile: isBuiltinVoiceChoice(speakerChoice.value) ? speakerChoice.value : undefined,
    speakerChoiceId: speakerChoice.value,
    reference: sourceReference.value,
    textGrid: sourceTextGrid.value,
    textGridName: sourceTextGridName.value,
    alignmentText: alignmentText.value,
    alignmentLang: alignmentLang.value,
    rows: rows.value,
    m33Rows: m33Rows.value.length ? m33Rows.value : undefined,
    m33F0: m33F0.value.length ? m33F0.value : undefined,
    m33Voiced: m33Voiced.value.length ? m33Voiced.value : undefined,
    animation: anim.value,
    device: currentDevice.value,
    ...outputs.value,
  };
  historyWrites = historyWrites.then(async () => {
    try {
      await saveReconstructionHistory(item);
      if (!unmounted) {
        history.value = [item, ...history.value.filter((entry) => entry.id !== item.id)];
      }
    } catch {
      if (!unmounted) historyStatus.value = t('research.m27.stHistorySaveFail');
    }
  });
}

function openHistory(id: string) {
  const item = history.value.find((entry) => entry.id === id);
  if (!item) return;
  resetSource(item.name);
  historyId.value = item.id;
  sourceFile.value = item.source;
  originalSource.value = item.original;
  sourceReference.value = item.reference;
  sourceTextGrid.value = item.textGrid ? cleanTextGridWordLabels(item.textGrid) : null;
  sourceTextGridName.value = item.textGridName;
  alignmentText.value = item.alignmentText ?? '';
  alignmentLang.value = item.alignmentLang ?? 'auto';
  const savedVoice = item.speakerChoiceId
    ? reconstructionVoices.value.find((voice) => voice.id === item.speakerChoiceId)
    : undefined;
  const restoredChoice =
    (item.speakerProfile === legacyLectureVoice ? defaultMaleVoice : item.speakerProfile) ??
    (savedVoice ? savedVoice.id : item.speaker ? uploadedVoice : inputVoice);
  setSpeaker(item.speaker, restoredChoice);
  if (savedVoice) voiceName.value = savedVoice.name;
  originalSpeaker.value = item.originalSpeaker;
  const restored = updateLegacyReconstructionRest(item.rows, item.animation);
  rows.value = restored.rows;
  m33Rows.value = Array.isArray(item.m33Rows) ? item.m33Rows : [];
  m33F0.value = Array.isArray(item.m33F0) ? item.m33F0 : [];
  m33Voiced.value = Array.isArray(item.m33Voiced) ? item.m33Voiced : [];
  anim.value = restored.animation;
  currentDevice.value = item.device;
  outputs.value = { neural: item.neural, physical: item.physical };
  replaceM27Url('source', URL.createObjectURL(item.source));
  if (item.neural) replaceM27Url('neural', URL.createObjectURL(item.neural));
  if (item.physical) replaceM27Url('physical', URL.createObjectURL(item.physical));
  version.value = urls.value[item.version] ? item.version : 'source';
  status.value = t('research.m27.stHistoryRestored');
  if (__APP_STATIC_WEB__ && !anim.value && rows.value.length) {
    const restoredFile = item.source;
    const restoredRows = rows.value;
    const restoredM33 = m33Rows.value;
    const restoredVoiced = m33Voiced.value;
    void import('./browser-m27-geometry')
      .then(({ browserM27Animation }) =>
        browserM27Animation(restoredRows, undefined, { m33Rows: restoredM33, m33Voiced: restoredVoiced }),
      )
      .then((builtAnim) => {
        if (!unmounted && sourceFile.value === restoredFile && rows.value === restoredRows) {
          anim.value = builtAnim;
        }
      })
      .catch(() => {});
  }
}

function chooseFile(file: File, normalizedAlready = false) {
  const token = resetSource(file.name);
  originalSource.value = sourceFile.value = file;
  replaceM27Url('source', URL.createObjectURL(file));
  rememberSource();
  if (!normalizedAlready) {
    normalizingSource.value = true;
    const task = (
      synthesisGainMode.value === 'peak'
        ? normalizeAudioFile(file, file.name, 'peak')
        : ensureBrowserPlayableFile(file).catch(() => file)
    )
      .then((normalized) => {
        if (
          unmounted
          || token !== sourceGeneration
          || working.value
          || cleaningSource.value
          || cutting.value
          || aligning.value
          || transcribing.value
          || playing.value
          || auditioningWindow.value
          || normalized === file
        ) {
          return;
        }
        originalSource.value = sourceFile.value = normalized;
        replaceM27Url('source', URL.createObjectURL(normalized));
        m27Session.decodedBuffer.value = null;
        m27Session.spectrogramCache.value = {
          sourceBlob: null,
          durationSec: 0,
          pcm: null,
          sampleRate: 16000,
          bitmap: null,
        };
        rememberSource();
      })
      .finally(() => {
        if (token === sourceGeneration) {
          normalizingSource.value = false;
          if (pendingSourceNormalization === task) pendingSourceNormalization = null;
        }
      });
    pendingSourceNormalization = task;
  }
}

function onFileChange(e: Event, speaker = false) {
  const el = e.target as HTMLInputElement;
  const file = el.files?.[0];
  el.value = '';
  if (!file) return;
  if (speaker) setSpeaker(file);
  else chooseFile(file);
}

function audioEndSmp(): number {
  return Math.round((decodedDur.value || duration.value) * SAMPLE_RATE_HZ);
}

async function attachTextGrid(event: Event) {
  const el = event.target as HTMLInputElement;
  const file = el.files?.[0];
  el.value = '';
  if (!file || !sourceFile.value || cutting.value) return;
  const token = sourceGeneration;
  try {
    const rawGrid = await readTextGridFile(file);
    if (token !== sourceGeneration || cutting.value) return;
    const grid = cleanTextGridWordLabels(rawGrid);
    clipFromTextGrid(grid, audioEndSmp(), store.activeClipId.value, store.activeVoiceId.value);
    sourceTextGrid.value = grid;
    sourceTextGridName.value = file.name;
    status.value = t('research.m27.stTgLinked');
    rememberSource();
  } catch (error) {
    if (token === sourceGeneration) status.value = safeReason(error);
  }
}

function saveEditedAlignment(rawGrid: TextGridDocument) {
  if (cutting.value) return;
  try {
    const grid = cleanTextGridWordLabels(rawGrid);
    clipFromTextGrid(grid, audioEndSmp(), store.activeClipId.value, store.activeVoiceId.value);
    sourceTextGrid.value = grid;
    if (!EDITED_GRID_PREFIX_RE.test(sourceTextGridName.value)) {
      sourceTextGridName.value = t('research.m27.tgEditedPrefix', {
        name: sourceTextGridName.value || sourceName.value.replace(/\.[^./]+$/, '') + '.TextGrid',
      });
    }
    alignmentMessage.value = t('research.m27.stAlignSavedMsg');
    status.value = t('research.m27.stAlignSaved');
    rememberSource();
  } catch (error) {
    status.value = safeReason(error);
  }
}

// T-11: Default fallback choice is strictly `inputVoice` ('input')
function setSpeaker(file: File | null, choice = file ? uploadedVoice : inputVoice) {
  speakerGeneration++;
  cleaningSpeaker.value = false;
  requestGeneration++;
  working.value = false;
  workingAction.value = null;
  if (version.value === 'neural') {
    stopPlayback();
    version.value = 'source';
  }
  originalSpeaker.value = speakerFile.value = file;
  speakerChoice.value = choice;
  voiceName.value = '';
  replaceM27Url('neural');
  outputs.value = { ...outputs.value, neural: null };
  if (!liveActive.value) status.value = '';
}

function clearSourceAudioCaches() {
  decodedDur.value = 0;
  mediaDuration.value = 0;
  playheadSec.value = 0;
  selectionSec.value = null;
  m27Session.decodedBuffer.value = null;
  m27Session.spectrogramCache.value = {
    sourceBlob: null,
    durationSec: 0,
    pcm: null,
    sampleRate: 16000,
    bitmap: null,
  };
}

async function processSource() {
  await waitForSourceNormalization();
  const original = originalSource.value;
  const token = sourceGeneration;
  if (!original || working.value || transcribing.value || cleaningSource.value || cutting.value) return;
  cleaningSource.value = true;
  try {
    const result = await denoiseFile(original, sourceName.value);
    if (token !== sourceGeneration) return;
    clearOutputsLocal();
    clearSourceAudioCaches();
    sourceFile.value = result;
    replaceM27Url('source', URL.createObjectURL(result));
    status.value = t('research.m27.stSwitchedDenoised');
    rememberSource(false);
  } catch (error) {
    if (token === sourceGeneration) status.value = safeReason(error);
  } finally {
    if (token === sourceGeneration) cleaningSource.value = false;
  }
}

function restoreSourceAudio() {
  const original = originalSource.value;
  if (!original || working.value || cleaningSource.value || cutting.value) return;
  if (transcribing.value) {
    cancelTranscription();
    alignmentMessage.value = '';
  }
  clearOutputsLocal();
  clearSourceAudioCaches();
  sourceFile.value = original;
  replaceM27Url('source', URL.createObjectURL(original));
  status.value = t('research.dialect.ui.restoreOriginal');
  rememberSource(false);
}

function applyCutMedia(
  media: ReconstructionCutMedia,
  nextVersion: Version,
  nextPlayheadSec: number,
) {
  stopPlayback();
  sourceGeneration++;
  requestGeneration++;
  alignmentRun++;
  sourceFile.value = media.source;
  originalSource.value = media.original;
  originalSourceUrl.value = '';
  sourceTextGrid.value = media.grid;
  rows.value = media.rows;
  m33Rows.value = Array.isArray(media.m33Rows) ? media.m33Rows : [];
  m33F0.value = Array.isArray(media.m33F0) ? media.m33F0 : [];
  m33Voiced.value = Array.isArray(media.m33Voiced) ? media.m33Voiced : [];
  anim.value = media.anim;
  outputs.value = media.outputs;
  replaceM27Url('source', URL.createObjectURL(media.source));
  for (const mode of ['neural', 'physical'] as const) {
    const output = media.outputs[mode];
    replaceM27Url(mode, output ? URL.createObjectURL(output) : '');
  }
  version.value = urls.value[nextVersion] ? nextVersion : 'source';
  m27Session.decodedBuffer.value = null;
  decodedDur.value = mediaDuration.value = 0;
  playheadSec.value = nextPlayheadSec;
  void nextTick(paintAll);
}

async function cutSourceAudio(mode: 'silence' | 'selection') {
  await waitForSourceNormalization();
  const source = sourceFile.value;
  const selection = mode === 'selection' ? selectionSec.value : null;
  if (!canEditAudio.value || !source || (mode === 'selection' && !selection)) return;

  const before: ReconstructionCutSnapshot = {
    source,
    original: originalSource.value,
    grid: sourceTextGrid.value,
    gridName: sourceTextGridName.value,
    rows: rows.value,
    m33Rows: m33Rows.value.length ? m33Rows.value : undefined,
    m33F0: m33F0.value.length ? m33F0.value : undefined,
    m33Voiced: m33Voiced.value.length ? m33Voiced.value : undefined,
    anim: anim.value,
    outputs: outputs.value,
    version: version.value,
    device: currentDevice.value,
    playheadSec: playheadSec.value,
    viewStartSec: viewStartSec.value,
    selectionSec: selectionSec.value,
    speaker: speakerFile.value,
    speakerChoice: speakerChoice.value,
  };
  const token = ++cutGeneration;
  cutting.value = true;
  try {
    const next = await prepareReconstructionCut(
      { ...before, grid: before.grid ?? fallbackAlignmentGrid(decodedDur.value || duration.value, phoneBoundaries.value) },
      sourceName.value,
      selection,
      decodeBlobCached,
    );
    if (token !== cutGeneration) return;
    if (audioEditBlocked.value || before.outputs !== outputs.value || before.grid !== sourceTextGrid.value) {
      status.value = t('research.m27.stCutStale');
      return;
    }
    if (!next) {
      status.value = t('research.m27.stNoSilence');
      return;
    }
    applyCutMedia(next, version.value, next.playheadSec);
    if (next.grid && !before.grid) sourceTextGridName.value = t('research.m27.tgCutName');
    cutUndo.value = [...cutUndo.value, before].slice(-CUT_UNDO_LIMIT);
    selectionSec.value = null;
    viewStartSec.value = Math.min(viewStartSec.value, next.playheadSec);
    status.value = mode === 'silence' ? t('research.m27.stTrimmed') : t('research.m27.stCutDone');
    rememberSource();
  } catch (error) {
    if (token === cutGeneration) status.value = t('research.m27.stCutFail', { err: safeReason(error) });
  } finally {
    if (token === cutGeneration) cutting.value = false;
  }
}

function undoSourceCut() {
  const before = cutUndo.value.at(-1);
  if (!before || !canEditAudio.value) return;
  const sameSpeaker = before.speaker === speakerFile.value && before.speakerChoice === speakerChoice.value;
  const restored = sameSpeaker ? before : { ...before, outputs: { ...before.outputs, neural: null } };
  applyCutMedia(restored, before.version, before.playheadSec);
  cutUndo.value = cutUndo.value.slice(0, -1);
  selectionSec.value = before.selectionSec;
  sourceTextGridName.value = before.gridName;
  currentDevice.value = before.device;
  viewStartSec.value = before.viewStartSec;
  status.value = t('research.m27.stCutUndone');
  rememberSource();
}

function applySpeakerAudio(file: File) {
  if (version.value === 'neural') {
    stopPlayback();
    version.value = 'source';
  }
  speakerFile.value = file;
  replaceM27Url('neural');
  outputs.value = { ...outputs.value, neural: null };
  requestGeneration++;
  working.value = false;
  workingAction.value = null;
}

async function processSpeaker() {
  const original = originalSpeaker.value;
  const token = speakerGeneration;
  if (!original || working.value || cleaningSpeaker.value) return;
  cleaningSpeaker.value = true;
  try {
    const result = await denoiseFile(original);
    if (token !== speakerGeneration) return;
    applySpeakerAudio(result);
    status.value = t('research.m27.stSpkDenoised');
  } catch (error) {
    if (token === speakerGeneration) status.value = safeReason(error);
  } finally {
    if (token === speakerGeneration) cleaningSpeaker.value = false;
  }
}

function restoreSpeakerAudio() {
  if (!originalSpeaker.value || working.value || cleaningSpeaker.value) return;
  applySpeakerAudio(originalSpeaker.value);
  status.value = t('research.m27.stSpkRestored');
}

function chooseSpeakerReference(key: string | number) {
  const choice = String(key);
  if (choice === uploadedVoice) return;
  if (isBuiltinVoiceChoice(choice) || choice === inputVoice) {
    setSpeaker(null, choice);
    return;
  }
  const saved = reconstructionVoices.value.find((item) => item.id === choice);
  if (saved) {
    setSpeaker(saved.file, choice);
    voiceName.value = saved.name;
  }
}

async function syncSpeakerFromGlobalSettings(forceDefaultMale: boolean): Promise<void> {
  const globalId = speakerReferenceId.value;
  if (!globalId || globalId === 'default' || globalId === defaultMaleVoice || globalId === legacyLectureVoice) {
    if (forceDefaultMale && speakerChoice.value !== defaultMaleVoice) {
      setSpeaker(null, defaultMaleVoice);
    }
    return;
  }
  if (globalId === DEFAULT_FEMALE_SPEAKER_ID) {
    if (speakerChoice.value !== defaultFemaleVoice || speakerFile.value) {
      setSpeaker(null, defaultFemaleVoice);
    }
    return;
  }
  let saved = reconstructionVoices.value.find((item) => item.id === globalId);
  if (!saved) {
    await loadReconstructionVoices().catch(() => undefined);
    saved = reconstructionVoices.value.find((item) => item.id === globalId);
  }
  if (saved && (speakerChoice.value !== saved.id || speakerFile.value !== saved.file)) {
    setSpeaker(saved.file, saved.id);
    voiceName.value = saved.name;
  }
}

watch(speakerReferenceRevision, (rev) => {
  syncedGlobalSpeakerRev.value = rev;
  void syncSpeakerFromGlobalSettings(true);
});

watch(localModelsRevision, () => {
  if (working.value) return;
  if (version.value === 'neural') {
    stopPlayback();
    version.value = 'source';
  }
  replaceM27Url('neural');
  outputs.value = { ...outputs.value, neural: null };
});

async function saveVoice() {
  const name = voiceName.value.trim();
  const file = speakerFile.value;
  if (!file || !name || savingVoice.value || cleaningSpeaker.value) return;
  savingVoice.value = true;
  const id =
    reconstructionVoices.value.find((item) => item.name === name && item.file.name === file.name)?.id ??
    crypto.randomUUID();
  try {
    await saveReconstructionVoice({ id, name, file });
    if (file === speakerFile.value) speakerChoice.value = id;
    status.value = t('research.m27.stSpkSaved');
  } catch {
    status.value = t('research.m27.stSpkSaveFail');
  } finally {
    savingVoice.value = false;
  }
}

function tryStartMicSpeechRecognition(onTranscript: (text: string) => void) {
  const win = window as unknown as {
    SpeechRecognition?: new () => {
      lang: string;
      continuous: boolean;
      interimResults: boolean;
      onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onerror: (() => void) | null;
      start: () => void;
      stop: () => void;
    };
    webkitSpeechRecognition?: new () => {
      lang: string;
      continuous: boolean;
      interimResults: boolean;
      onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onerror: (() => void) | null;
      start: () => void;
      stop: () => void;
    };
  };
  const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
  if (!Ctor) return;
  try {
    const rec = new Ctor();
    rec.lang = alignmentLang.value === 'en' ? 'en-US'
      : alignmentLang.value === 'ja' ? 'ja-JP'
      : alignmentLang.value === 'ko' ? 'ko-KR'
      : 'zh-CN';
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (ev) => {
      let transcript = '';
      for (let i = 0; i < ev.results.length; i++) {
        transcript += ev.results[i][0]?.transcript ?? '';
      }
      if (transcript.trim()) {
        onTranscript(transcript.trim());
      }
    };
    rec.onerror = () => undefined;
    rec.start();
    speechRec = rec;
  } catch {
    // ignore speech recognition errors
  }
}

async function toggleRecording() {
  if (recorder?.state === 'recording') {
    stopSpeechRecognition();
    recorder.stop();
    micMonitor.stop();
    return;
  }
  if (recorder || acquiringMic.value || cutting.value) return;
  if (transcribing.value) {
    cancelTranscription();
    alignmentMessage.value = '';
  }
  const generation = ++captureGeneration;
  acquiringMic.value = true;
  let stream: MediaStream | undefined;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { noiseSuppression: false, echoCancellation: false, autoGainControl: false },
    });
    if (captureGeneration !== generation) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    const presetText = alignmentText.value.trim();
    const presetLang = alignmentLang.value;
    let liveRecognizedText = '';
    const mic = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    recorder = mic;
    mic.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    mic.onerror = () => {
      if (generation !== captureGeneration) return;
      discardCapture();
      status.value = t('research.m27.stRecInterrupt');
    };
    mic.onstop = async () => {
      stopSpeechRecognition();
      micMonitor.stop();
      const recognizedDuringMic = liveRecognizedText;
      mic.stream.getTracks().forEach((tr) => tr.stop());
      recording.value = false;
      recorder = null;
      let ctx: AudioContext | undefined;
      try {
        const recorded = new Blob(chunks, { type: mic.mimeType });
        ctx = new AudioContext({ sampleRate: 16000 });
        const decoded = await ctx.decodeAudioData(await recorded.arrayBuffer());
        if (synthesisGainMode.value === 'peak') applyPeakAudioGain(decoded);
        const bytes = Uint8Array.from(
          atob(encodeMonoWavBase64(decoded.getChannelData(0), decoded.sampleRate)),
          (c) => c.charCodeAt(0),
        );
        if (generation === captureGeneration) {
          const recordedFile = new File([bytes], t('research.arp.defaultFile'), { type: 'audio/wav' });
          const nextText = presetText || recognizedDuringMic.trim();
          recordPrepDraft.value = {
            target: 'source',
            file: recordedFile,
            originalFile: recordedFile,
            text: nextText,
            lang: presetLang,
            grid: null,
            fromExisting: false,
          };
        }
      } catch (e) {
        if (generation === captureGeneration) status.value = t('research.m27.stRecDecodeFail', { err: safeReason(e) });
      } finally {
        if (ctx) void ctx.close();
      }
    };
    stopPlayback();
    mic.start();
    micMonitor.start(stream);
    if (!presetText) {
      tryStartMicSpeechRecognition((text) => {
        liveRecognizedText = text;
        alignmentText.value = text;
        alignmentMessage.value = t('research.m27.stLiveAsrHint');
      });
    }
    recording.value = true;
  } catch {
    if (generation === captureGeneration) {
      discardCapture();
      status.value = t('research.m27.stMicUnavailable');
    }
    stream?.getTracks().forEach((t) => t.stop());
  } finally {
    if (generation === captureGeneration) acquiringMic.value = false;
  }
}

function discardSpeakerCapture() {
  speakerMicGen++;
  acquiringSpeakerMic.value = false;
  recordingSpeaker.value = false;
  speakerMicMonitor.stop();
  if (speakerRecorder) {
    const mic = speakerRecorder;
    speakerRecorder = null;
    mic.onstop = null;
    mic.onerror = null;
    try {
      if (mic.state !== 'inactive') mic.stop();
    } catch {
      // ignore
    }
    mic.stream.getTracks().forEach((t) => t.stop());
  }
}

async function toggleSpeakerRecording() {
  if (speakerRecorder?.state === 'recording') {
    speakerRecorder.stop();
    speakerMicMonitor.stop();
    return;
  }
  if (speakerRecorder || acquiringSpeakerMic.value || recording.value || acquiringMic.value || working.value) return;
  stopPlayback();
  const gen = ++speakerMicGen;
  acquiringSpeakerMic.value = true;
  let stream: MediaStream | undefined;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, noiseSuppression: false, echoCancellation: false, autoGainControl: false },
    });
    if (gen !== speakerMicGen) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    const mic = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    speakerRecorder = mic;
    mic.ondataavailable = (ev) => {
      if (ev.data.size) chunks.push(ev.data);
    };
    mic.onerror = () => {
      if (gen !== speakerMicGen) return;
      discardSpeakerCapture();
      status.value = t('research.m27.stSpkRecInterrupt');
    };
    mic.onstop = async () => {
      speakerMicMonitor.stop();
      mic.stream.getTracks().forEach((tr) => tr.stop());
      recordingSpeaker.value = false;
      speakerRecorder = null;
      let ctx: AudioContext | undefined;
      try {
        const recorded = new Blob(chunks, { type: mic.mimeType });
        ctx = new AudioContext({ sampleRate: 16000 });
        const decoded = await ctx.decodeAudioData(await recorded.arrayBuffer());
        if (synthesisGainMode.value === 'peak') applyPeakAudioGain(decoded);
        const bytes = Uint8Array.from(
          atob(encodeMonoWavBase64(decoded.getChannelData(0), decoded.sampleRate)),
          (c) => c.charCodeAt(0),
        );
        if (gen !== speakerMicGen) return;
        const file = new File([bytes], t('research.m27.spkRecFile'), { type: 'audio/wav' });
        recordPrepDraft.value = {
          target: 'speaker',
          file,
          originalFile: file,
          text: '',
          lang: 'auto',
          grid: null,
          fromExisting: false,
        };
      } catch (err) {
        if (gen === speakerMicGen) status.value = t('research.m27.stSpkRecDecodeFail', { err: safeReason(err) });
      } finally {
        if (ctx) void ctx.close();
      }
    };
    mic.start();
    speakerMicMonitor.start(stream);
    recordingSpeaker.value = true;
  } catch {
    if (gen === speakerMicGen) {
      discardSpeakerCapture();
      status.value = t('research.m27.stMicUnavailable');
    }
    stream?.getTracks().forEach((tr) => tr.stop());
  } finally {
    if (gen === speakerMicGen) acquiringSpeakerMic.value = false;
  }
}

function ensureAudioFile(blob: Blob, fallbackName: string): File {
  return blob instanceof File ? blob : new File([blob], fallbackName || t('research.arp.defaultFile'), { type: blob.type || 'audio/wav' });
}

function openSourceAudioEditor() {
  if (!sourceFile.value || audioEditBlocked.value) return;
  const curFile = ensureAudioFile(sourceFile.value, sourceName.value || t('research.arp.defaultFile'));
  const origFile = originalSource.value ? ensureAudioFile(originalSource.value, sourceName.value || t('research.arp.defaultFile')) : curFile;
  recordPrepDraft.value = {
    target: 'source',
    file: curFile,
    originalFile: origFile,
    text: alignmentText.value,
    lang: alignmentLang.value,
    grid: sourceTextGrid.value,
    fromExisting: true,
  };
}

function openSpeakerAudioEditor() {
  if (!speakerFile.value || working.value || cleaningSpeaker.value) return;
  recordPrepDraft.value = {
    target: 'speaker',
    file: speakerFile.value,
    originalFile: originalSpeaker.value ?? speakerFile.value,
    text: '',
    lang: 'auto',
    grid: null,
    fromExisting: true,
  };
}

function confirmRecordPrep(result: AudioRecordPrepResult) {
  const draft = recordPrepDraft.value;
  if (!draft) return;
  recordPrepDraft.value = null;

  if (draft.target === 'speaker') {
    setSpeaker(result.file, uploadedVoice);
    if (result.denoised) {
      originalSpeaker.value = result.originalFile;
    }
    rememberSource();
    status.value = result.denoised ? t('research.m27.stSpkLoadedDenoised') : t('research.m27.stSpkLoaded');
    return;
  }

  const keepExistingMedia = draft.fromExisting && !result.audioChanged && sourceFile.value === result.file;
  if (!keepExistingMedia) {
    chooseFile(result.file, true);
    if (result.denoised) {
      originalSource.value = result.originalFile;
    }
  }
  alignmentLang.value = result.lang;
  alignmentText.value = result.text;
  if (result.grid) {
    sourceTextGrid.value = result.grid;
    sourceTextGridName.value = t('research.m27.tgFromPrep');
    alignmentMessage.value = t('research.m27.stPrepAppliedAlign');
  } else if (result.text) {
    alignmentMessage.value = t('research.m27.stPrepFilledText');
  }
  rememberSource();
  status.value = result.denoised ? t('research.m27.stPrepLoadedClean') : t('research.m27.stPrepLoadedRaw');
}

function wavBlob(data?: string) {
  if (!data) return null;
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: 'audio/wav' });
}

function acceptAlignmentGrid(
  alignment: {
    textgrid: string;
    mode?: string;
    model?: string;
    syllables?: Array<{ label?: string; word?: string; is_sil?: boolean }>;
    phones?: Array<{ ipa?: string; is_sil?: boolean }>;
  },
  forceReplace = false,
) {
  if (fixedTextGrid.value && !forceReplace) return;
  const parsed = parseTextGrid(alignment.textgrid);
  if (
    !parsed.ok ||
    !parsed.value.tiers.some(
      (tier) =>
        tier.kind === 'IntervalTier' &&
        /phone|音素/i.test(tier.name) &&
        tier.intervals.some((interval) => interval.text.trim()),
    )
  ) {
    throw new Error(t('research.m27.errNoValidPhones'));
  }
  const cleaned = cleanTextGridWordLabels(parsed.value);
  sourceTextGrid.value = cleaned;
  const modelLabel = alignment.model === 'Vox2Tract-Lite' ? t('research.arp.jointModel') : alignment.model ?? t('research.m27.modelFallback');
  sourceTextGridName.value = t('research.m27.tgModelAligned', { model: modelLabel });

  // If text was left blank, backfill recognized orthography words if available (skip pure IPA/blind bracket labels)
  if (
    !isPurePhoneLang(alignmentLang.value) &&
    !alignmentText.value.trim() &&
    Array.isArray(alignment.syllables) &&
    alignment.syllables.length
  ) {
    const words = alignment.syllables
      .filter((s) => !s.is_sil)
      .map((s) => stripRedundantPinyin(s.word || s.label || ''))
      .filter((w) => w && !/^\[.*\]$/.test(w) && !/^\/.*\/$/.test(w));
    if (words.length) {
      const joined = words.every((w) => /^[A-Za-z'’-]+$/.test(w)) ? words.join(' ') : words.join('');
      if (joined) alignmentText.value = joined;
    }
  }
  alignmentMessage.value =
    alignment.mode === 'guided'
      ? t('research.m27.stAlignTextDone', { model: modelLabel })
      : isPurePhoneLang(alignmentLang.value)
        ? t('research.m27.stAlignPureDone', { model: modelLabel })
        : t('research.m27.stAlignAutoDone', { model: modelLabel });
}

function invalidateModelGrid() {
  alignmentRun++;
  aligning.value = false;
  if (!fixedTextGrid.value) {
    sourceTextGrid.value = null;
    sourceTextGridName.value = '';
  }
  alignmentMessage.value = '';
}

function cancelTranscription() {
  transcriptionRequest?.abort();
  transcriptionRequest = null;
  transcribing.value = false;
}

function editReferenceText() {
  cancelTranscription();
  invalidateModelGrid();
}

const transcriptionBlocked = computed(() =>
  working.value || aligning.value || transcribing.value || cleaningSource.value || cutting.value ||
  recording.value || acquiringMic.value,
);
const deepSeekAsrKey = computed(() => store.deepSeekAsrEnabled.value && isDeepSeekApiBase(store.aiToolsBaseUrl.value)
  ? store.aiToolsApiKey.value : '');
const transcribingMode = ref<'local' | 'cloud' | null>(null);
const localAsr = useLocalAsrSetup(
  computed(() => !!sourceFile.value),
  store.localWhisperModel, store.setLocalWhisperModel,
);
const { status: localAsrStatus, message: localAsrMessage, pendingModel: localAsrPending } = localAsr;
watch(deepSeekAsrKey, () => {
  if (!transcribing.value || transcribingMode.value !== 'cloud') return;
  cancelTranscription();
  alignmentMessage.value = '';
});

function formatTranscribedLang(lang?: string): string {
  const labels: Record<string, string> = {
    zh: t('research.align.lang.zh'),
    en: t('research.align.lang.en'),
    ja: t('research.align.lang.ja'),
    ko: t('research.align.lang.ko'),
    yue: t('research.dict.lang.yue'),
  };
  return (lang && labels[lang]) || t('research.m27.speechFallback');
}

async function transcribeReferenceText(mode: 'local' | 'cloud' = 'local') {
  await waitForSourceNormalization();
  const file = sourceFile.value;
  if (!file || transcriptionBlocked.value) return;
  const key = mode === 'cloud' ? deepSeekAsrKey.value : '';
  const request = new AbortController();
  transcriptionRequest = request;
  transcribing.value = true;
  transcribingMode.value = mode;
  alignmentMessage.value = mode === 'cloud' ? t('research.m27.stAsrCloudBusy') : t('research.m27.stAsrLocalBusy');

  try {
    const result = await requestTranscription(file, toTranscriptionLang(alignmentLang.value), request.signal, {
      mode,
      deepSeekKey: key,
      model: store.localWhisperModel.value,
    });
    if (transcriptionRequest !== request || sourceFile.value !== file) return;
    if (alignmentText.value.trim() !== result.text) invalidateModelGrid();
    alignmentText.value = result.text;
    const source = mode === 'cloud'
      ? t('research.m27.asrSrcCloud')
      : t('research.m27.asrSrcLocal', { lang: formatTranscribedLang(result.lang) });
    alignmentMessage.value = t('research.m27.stAsrDone', { source });
    rememberSource();
  } catch (error) {
    if (transcriptionRequest === request && sourceFile.value === file) {
      alignmentMessage.value = t('research.arp.stAsrFail', { err: safeReason(error) });
      if (mode === 'local') void localAsr.refresh();
    }
  } finally {
    if (transcriptionRequest === request) {
      transcribingMode.value = null;
      cancelTranscription();
    }
  }
}

async function runBrowserRecordingAnalysis(
  file: Blob,
  guide?: { text: string; lang: M27AlignmentLanguage; mode?: 'guided' | 'blind' },
  vtlnMode?: AnatomyVtlnMode,
) {
  if (!__APP_STATIC_WEB__) throw new Error(t('research.m27.errWebOnly'));
  browserAnalysisRequest?.abort();
  const request = new AbortController();
  browserAnalysisRequest = request;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(180_000)]);
  try {
    const { analyzeBrowserTract50Hz, decodeBrowserAnalysisAudio } = await import('@/data/browser-audio-analysis');
    const samples = await decodeBrowserAnalysisAudio(file);
    const browserGuide = guide
      ? { text: guide.text, lang: guide.lang, mode: guide.mode }
      : undefined;
    return await analyzeBrowserTract50Hz(samples, true, signal, browserGuide, vtlnMode ? { vtlnMode } : undefined);
  } finally {
    if (browserAnalysisRequest === request) browserAnalysisRequest = null;
  }
}

async function alignTranscript() {
  await waitForSourceNormalization();
  const file = sourceFile.value;
  const lang = alignmentLang.value;
  const purePhone = isPurePhoneLang(lang);
  const text = purePhone ? '' : alignmentText.value.trim();
  const mode = purePhone || !text ? 'blind' : 'guided';
  if (!file || aligning.value || transcribing.value || working.value || cutting.value) return;
  const generation = ++alignmentRun;
  aligning.value = true;
  alignmentMessage.value = purePhone
    ? t('research.arp.stAlignPure')
    : text
      ? t('research.m27.stAligningText')
      : t('research.m27.stAligningAuto');
  try {
    if (__APP_STATIC_WEB__) {
      const analysis = await runBrowserRecordingAnalysis(file, { text, lang, mode });
      if (generation !== alignmentRun || sourceFile.value !== file || unmounted) return;
      if (!analysis.alignment) throw new Error(analysis.alignmentError?.hint || t('research.m27.errNoIntervals'));
      acceptAlignmentGrid(analysis.alignment, true);
      rememberSource();
      return;
    }
    const wav = await blobToBase64(file);
    if (generation !== alignmentRun) return;
    const result = await adapter.align({
      wav_base64: wav,
      filename: sourceName.value,
      text,
      lang,
      alignment_mode: mode,
      compute_device: store.computeDevice.value,
    });
    if (generation !== alignmentRun || sourceFile.value !== file) return;
    if (!result.ok) throw new Error(result.error.hint);
    acceptAlignmentGrid(result.value.alignment, true);
    rememberSource();
  } catch (error) {
    if (generation === alignmentRun) alignmentMessage.value = safeReason(error);
  } finally {
    if (generation === alignmentRun) aligning.value = false;
  }
}

async function run(action: 'reconstruct' | 'resynthesize', trigger: 'reconstruct' | 'resynthesize' | 'arranger' = action) {
  await waitForSourceNormalization();
  if (
    working.value ||
    aligning.value ||
    transcribing.value ||
    cleaningSource.value ||
    cleaningSpeaker.value ||
    cutting.value ||
    !sourceFile.value ||
    (action === 'resynthesize' && !hasResult.value)
  ) {
    return;
  }
  stopPlayback();
  const renderMode = voiceRenderMode.value;
  if (action === 'reconstruct') {
    clearOutputsLocal();
  } else {
    version.value = 'source';
    replaceM27Url(renderMode);
  }

  const token = ++requestGeneration;
  const purePhone = isPurePhoneLang(alignmentLang.value);
  const text = purePhone ? '' : alignmentText.value.trim();
  const guide = !purePhone && !!text && !fixedTextGrid.value;
  const blindPurePhone = purePhone && !fixedTextGrid.value && !sourceTextGrid.value;
  const guideRun = alignmentRun;
  const speakerProfile: 'default-male' | 'default-female' | 'jingjing-lecture' | undefined =
    isBuiltinVoiceChoice(speakerChoice.value) ? speakerChoice.value : undefined;

  working.value = true;
  workingAction.value = trigger;
  status.value = action === 'reconstruct' ? t('research.m27.stReconstructing') : t('research.m27.stResynthesizing');

  try {
    if (__APP_STATIC_WEB__) {
      const file = sourceFile.value;
      const matchSpeakerF0 = speakerChoice.value !== inputVoice;
      if (action === 'reconstruct') {
        const analysis = await runBrowserRecordingAnalysis(
          file,
          guide
            ? { text, lang: alignmentLang.value, mode: 'guided' }
            : blindPurePhone
              ? { text: '', lang: 'ipa', mode: 'blind' }
              : undefined,
          anatomyVtlnMode.value,
        );
        if (token !== requestGeneration || sourceFile.value !== file || unmounted) return;
        rows.value = Array.from({ length: analysis.frames }, (_, index) =>
          [...analysis.values.subarray(index * 27, (index + 1) * 27)]);
        m33Rows.value = Array.from({ length: analysis.frames }, (_, index) =>
          [...analysis.m33Values.subarray(index * 33, (index + 1) * 33)]);
        m33F0.value = Array.from(analysis.m33F0);
        m33Voiced.value = Array.from(analysis.m33Voiced);
        anim.value = null;
        currentDevice.value = 'cpu';
        if ((guide || blindPurePhone) && guideRun === alignmentRun && !fixedTextGrid.value) {
          if (analysis.alignment) {
            try { acceptAlignmentGrid(analysis.alignment); }
            catch (error) { alignmentMessage.value = safeReason(error); }
          } else {
            alignmentMessage.value = analysis.alignmentError?.hint || t('research.m27.errNoMatchedIntervals');
          }
        }
        status.value = t('research.m27.stGeneratingPlots');
        const [
          { resynthesizeBrowserNeuralWav, resynthesizeBrowserPhysicalWav },
          { browserM27Animation },
        ] = await Promise.all([
          import('./browser-m27-resynthesis'),
          import('./browser-m27-geometry'),
        ]);
        if (token !== requestGeneration || sourceFile.value !== file || unmounted) return;
        const synthInput = {
          rows: rows.value,
          m33Rows: m33Rows.value,
          m33F0: m33F0.value,
          m33Voiced: m33Voiced.value,
          sourceFile: file,
          speakerFile: speakerFile.value,
          speakerProfile,
          matchSpeakerF0,
          audioGain: synthesisGainMode.value,
        };
        const [animRes, neuralRes, physicalRes] = await Promise.allSettled([
          browserM27Animation(rows.value, undefined, { m33Rows: m33Rows.value, m33Voiced: m33Voiced.value }),
          resynthesizeBrowserNeuralWav(synthInput),
          resynthesizeBrowserPhysicalWav(synthInput),
        ]);
        if (token !== requestGeneration || sourceFile.value !== file || unmounted) return;
        if (animRes.status === 'fulfilled') {
          anim.value = animRes.value;
        }
        const neural = neuralRes.status === 'fulfilled' ? neuralRes.value : null;
        const physical = physicalRes.status === 'fulfilled' ? physicalRes.value : null;
        outputs.value = {
          physical: physical ?? outputs.value.physical,
          neural: neural ?? outputs.value.neural,
        };
        if (physical) replaceM27Url('physical', URL.createObjectURL(physical));
        if (neural) replaceM27Url('neural', URL.createObjectURL(neural));
        if (urls.value[renderMode]) version.value = renderMode;
        else if (urls.value.neural) version.value = 'neural';
        else if (urls.value.physical) version.value = 'physical';
        playheadSec.value = 0;
        if (audio.value) audio.value.currentTime = 0;
        const readyLabels = [neural ? t('research.m27.verNeural') : '', physical ? t('research.m27.verPhysical') : ''].filter(Boolean);
        const vtlnSuffix = analysis.anatomyVtln?.active
          ? t('research.m27.vtlnSuffix', {
              pharynx: analysis.anatomyVtln.alphaPharynx.toFixed(2),
              oral: analysis.anatomyVtln.alphaOral.toFixed(2),
            })
          : '';
        status.value = readyLabels.length
          ? t('research.m27.stReconReady', { ready: readyLabels.join(' / '), vtln: vtlnSuffix })
          : t('research.m27.stReconTrajOnly', { vtln: vtlnSuffix });
        rememberSource(true);
        return;
      }

      const [
        { resynthesizeBrowserNeuralWav, resynthesizeBrowserPhysicalWav },
        { browserM27Animation },
      ] = await Promise.all([
        import('./browser-m27-resynthesis'),
        import('./browser-m27-geometry'),
      ]);
      if (token !== requestGeneration || sourceFile.value !== file || unmounted) return;
      const synthInput = {
        rows: rows.value,
        m33Rows: m33Rows.value,
        m33F0: m33F0.value,
        m33Voiced: m33Voiced.value,
        sourceFile: file,
        speakerFile: speakerFile.value,
        speakerProfile,
        matchSpeakerF0: renderMode === 'neural' && matchSpeakerF0,
        audioGain: synthesisGainMode.value,
      };
      const animPromise = !anim.value && rows.value.length
        ? browserM27Animation(rows.value, undefined, { m33Rows: m33Rows.value, m33Voiced: m33Voiced.value }).catch(() => null)
        : Promise.resolve(null);
      const [blob, hydratedAnim] = await Promise.all([
        renderMode === 'neural'
          ? resynthesizeBrowserNeuralWav(synthInput)
          : resynthesizeBrowserPhysicalWav(synthInput),
        animPromise,
      ]);
      if (token !== requestGeneration || sourceFile.value !== file || unmounted) return;
      if (hydratedAnim && !anim.value) anim.value = hydratedAnim;
      outputs.value = {
        ...outputs.value,
        [renderMode]: blob,
      };
      replaceM27Url(renderMode, URL.createObjectURL(blob));
      version.value = renderMode;
      playheadSec.value = 0;
      if (audio.value) audio.value.currentTime = 0;
      status.value = t('research.m27.stResynthDone', { mode: voiceRenderLabels[renderMode] });
      rememberSource(true);
      return;
    }
    const [speaker, source] = await Promise.all([
      renderMode !== 'neural'
        ? undefined
        : speakerFile.value
          ? encodeSpeakerReferenceBlobBase64(speakerFile.value, blobToBase64)
          : !speakerProfile && action === 'resynthesize'
            ? encodeSpeakerReferenceBlobBase64(sourceFile.value, blobToBase64)
            : undefined,
      action === 'reconstruct' ? blobToBase64(sourceFile.value) : undefined,
    ]);
    if (token !== requestGeneration) return;

    const synthMode = renderMode === 'neural' ? ('both' as const) : ('vtl' as const);
    const matchSpeakerF0 = renderMode === 'neural' && speakerChoice.value !== inputVoice;
    const hasNativeM33 =
      m33Rows.value.length > 0 && m33Rows.value.length === rows.value.length;
    const shared = {
      speaker_ref_wav_base64: speaker,
      audio_gain: synthesisGainMode.value,
      speaker_ref_filename: speakerFile.value?.name,
      speaker_profile: renderMode === 'neural' ? speakerProfile : undefined,
      match_speaker_f0: matchSpeakerF0,
      compute_device: store.computeDevice.value,
      synth_mode: action === 'reconstruct' ? synthMode : renderMode === 'neural' ? ('neural' as const) : ('vtl' as const),
    };

    let result = source
      ? await adapter.reconstruct({
          ...shared,
          filename: sourceName.value,
          wav_base64: source,
          fps: 25,
          text: guide ? text : undefined,
          lang: alignmentLang.value,
          alignment_mode: guide ? 'guided' : blindPurePhone ? 'blind' : undefined,
          anatomy_vtln_mode: anatomyVtlnMode.value,
        })
      : await adapter.resynthesize({
          ...shared,
          m27_50hz_pa: rows.value,
          ...(hasNativeM33
            ? {
                m33_50hz_phys: m33Rows.value,
                m33_f0_hz: m33F0.value.length === m33Rows.value.length ? m33F0.value : undefined,
                m33_voiced: m33Voiced.value.length === m33Rows.value.length ? m33Voiced.value : undefined,
              }
            : {}),
        });

    // If Vox2Align-Lite v2 is currently unloaded in Settings, fall back gracefully to alignment_mode='none'
    // so tract reconstruction and neural/physical resynthesis still complete cleanly.
    if (
      source &&
      (guide || blindPurePhone) &&
      !result.ok &&
      (String(result.error.code) === 'model_unloaded' || result.error.hint.includes('Vox2Align-Lite'))
    ) {
      alignmentMessage.value = t('research.m27.stAlignFallback');
      result = await adapter.reconstruct({
        ...shared,
        filename: sourceName.value,
        wav_base64: source,
        fps: 25,
        alignment_mode: 'none',
        anatomy_vtln_mode: anatomyVtlnMode.value,
      });
    }

    if (token !== requestGeneration) return;
    if (!result.ok) throw new Error(result.error.hint);
    const data = result.value;

    if (renderMode === 'neural' && speakerProfile && data.voice_profile !== speakerProfile) {
      throw new Error(t('research.m27.errBuiltinRefUnconfirmed'));
    }

    if ('m27_50hz_pa' in data) {
      const frames = data.m27_50hz_pa;
      if (
        !Array.isArray(frames) ||
        !frames.length ||
        !frames.every((r) => Array.isArray(r) && r.length === 27 && r.every(Number.isFinite))
      ) {
        throw new Error(t('research.m27.errInvalidTraj'));
      }
      const reconstructed = updateLegacyReconstructionRest(frames, data.tract_glottis_anim);
      rows.value = reconstructed.rows;
      m33Rows.value =
        Array.isArray(data.m33_50hz_phys) && data.m33_50hz_phys.length === frames.length
          ? data.m33_50hz_phys
          : [];
      m33F0.value =
        Array.isArray(data.m33_f0_hz) && data.m33_f0_hz.length === frames.length
          ? data.m33_f0_hz
          : [];
      m33Voiced.value =
        Array.isArray(data.m33_voiced) && data.m33_voiced.length === frames.length
          ? data.m33_voiced
          : [];
      anim.value = reconstructed.animation;
    } else if (data.tract_glottis_anim?.frames?.length) {
      anim.value = data.tract_glottis_anim;
    }

    if (action === 'reconstruct' && !fixedTextGrid.value && guideRun === alignmentRun) {
      if ('alignment' in data && data.alignment?.textgrid) {
        try {
          acceptAlignmentGrid(data.alignment);
        } catch (error) {
          alignmentMessage.value = safeReason(error);
        }
      } else if (guide) {
        alignmentMessage.value =
          ('alignment_error' in data && data.alignment_error?.hint) || t('research.m27.errNoMatchedIntervals');
      }
    }

    currentDevice.value = data.device_effective;
    const physical = wavBlob(data.vtl_48k_wav_base64);
    const neural = wavBlob(data.neural_16k_wav_base64);
    outputs.value = {
      physical: physical ?? outputs.value.physical,
      neural: neural ?? outputs.value.neural,
    };
    if (physical) replaceM27Url('physical', URL.createObjectURL(physical));
    if (neural) replaceM27Url('neural', URL.createObjectURL(neural));
    if (urls.value[renderMode]) version.value = renderMode;

    playheadSec.value = 0;
    if (audio.value) audio.value.currentTime = 0;
    const vtlnSuffix =
      action === 'reconstruct' && 'anatomy_vtln' in data && data.anatomy_vtln?.active
        ? t('research.m27.vtlnSuffix', {
            pharynx: data.anatomy_vtln.alpha_pharynx.toFixed(2),
            oral: data.anatomy_vtln.alpha_oral.toFixed(2),
          })
        : '';
    status.value =
      (action === 'reconstruct' ? t('research.m27.stReconDone') : t('research.m27.stResynthShort')) +
      (urls.value[renderMode] ? ' · ' + voiceRenderLabels[renderMode] : '') +
      (data.voice_profile && isBuiltinVoiceChoice(data.voice_profile) ? ' · ' + builtinVoiceLabel(data.voice_profile) : '') +
      vtlnSuffix;
    rememberSource(true);
  } catch (e) {
    if (token === requestGeneration) status.value = safeReason(e);
  } finally {
    if (token === requestGeneration) {
      working.value = false;
      workingAction.value = null;
    }
  }
}

// T-49: Local window audition (`playheadSec ± windowMs` with 12 ms fade-in & fade-out)
function activeBlobForAudition(): Blob | null {
  if (version.value === 'source') return sourceFile.value;
  return outputs.value[version.value];
}

function decodeBlobCached(blob: Blob): Promise<AudioBuffer> {
  let pending = decodedBlobCache.get(blob);
  if (!pending) {
    pending = decodeAudioBlob(blob, { sampleRate: 48000 }).catch((err) => {
      decodedBlobCache.delete(blob);
      throw err;
    });
    decodedBlobCache.set(blob, pending);
  }
  return pending;
}

async function auditionWindowAtPlayhead() {
  if (liveActive.value || liveStarting.value || recording.value) return;
  const blob = activeBlobForAudition();
  if (!blob) return;
  if (auditioningWindow.value) {
    stopAuditionWindow();
    return;
  }
  stopPlayback();
  const gen = ++auditionGeneration;
  auditioningWindow.value = true;
  try {
    const decoded = await decodeBlobCached(blob);
    if (unmounted || gen !== auditionGeneration) return;
    const halfSec = auditionWindowMs.value / 1000;
    const center = Math.max(0, Math.min(decoded.duration, playheadSec.value));
    const t0 = Math.max(0, center - halfSec);
    const t1 = Math.min(decoded.duration, center + halfSec);
    const sr = decoded.sampleRate;
    const s0 = Math.max(0, Math.floor(t0 * sr));
    const s1 = Math.min(decoded.length, Math.ceil(t1 * sr));
    const frameLen = Math.max(1, s1 - s0);

    const ctx = (auditionCtx ??= new AudioContext());
    if (ctx.state === 'suspended') await ctx.resume();
    if (unmounted || gen !== auditionGeneration) return;

    const windowed = ctx.createBuffer(decoded.numberOfChannels, frameLen, sr);
    const fadeSamples = Math.min(Math.floor(frameLen / 2), Math.max(1, Math.round(0.012 * sr)));

    for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
      const src = decoded.getChannelData(ch);
      const dst = windowed.getChannelData(ch);
      for (let i = 0; i < frameLen; i++) {
        let env = 1;
        if (i < fadeSamples) {
          env = 0.5 * (1 - Math.cos((Math.PI * i) / fadeSamples));
        } else if (i >= frameLen - fadeSamples) {
          const rem = frameLen - 1 - i;
          env = 0.5 * (1 - Math.cos((Math.PI * rem) / fadeSamples));
        }
        dst[i] = src[s0 + i] * env;
      }
    }

    const node = ctx.createBufferSource();
    node.buffer = windowed;
    node.playbackRate.value = speed.value;
    if (synthesisGainMode.value === 'peak') {
      const bus = createVoicePlaybackBus(ctx);
      bus.input.gain.value = voicePlaybackGain(decoded);
      node.connect(bus.input);
      auditionVoiceBus = bus;
    } else {
      node.connect(ctx.destination);
    }
    auditionNode = node;
    node.onended = () => {
      if (auditionNode === node) {
        auditionNode = null;
        if (auditionVoiceBus) {
          auditionVoiceBus.dispose();
          auditionVoiceBus = null;
        }
        auditioningWindow.value = false;
      }
    };
    node.start();
  } catch (err) {
    if (gen === auditionGeneration) {
      auditioningWindow.value = false;
      status.value = t('research.m27.stWinAudFail', { err: safeReason(err) });
    }
  }
}

// T-49: Assign current playhead frame's 19-D vocal tract parameters to target IPA symbol
function openAssignIpaModal() {
  if (!activeRow.value) return;
  void loadDefaultIpaPoses();
  assignSetId.value = selectedIpaPoseSetId.value;
  if (currentPhoneAtPlayhead.value) {
    assignSymbol.value = currentPhoneAtPlayhead.value;
  } else if (!assignSymbol.value.trim() && uniqueAlignedPhones.value.length) {
    assignSymbol.value = uniqueAlignedPhones.value[0];
  }
  assignModalOpen.value = true;
}

async function createWritableSchemeInline() {
  await loadDefaultIpaPoses();
  let candidate = newSchemeName.value.trim() || t('research.m27.defaultSchemeName');
  let suffix = 1;
  while (ipaPoseSets.value.some((s) => s.name === candidate)) {
    candidate = `${newSchemeName.value.trim() || t('research.m27.defaultSchemeName')} ${++suffix}`;
  }
  const createdId = duplicateActiveIpaPoseSet(candidate, assignSetId.value);
  if (createdId) {
    assignSetId.value = createdId;
    store.pushToast(t('research.m27.toastNewScheme', { name: candidate }), 'success');
  }
}

function confirmAssignIpa() {
  const row = interpolatedActiveRow.value ?? activeRow.value;
  const sym = assignSymbol.value.trim();
  if (!row || !sym) return;
  if (assignSetId.value === RECORDED_IPA_SET_ID) {
    store.pushToast(t('research.m27.toastReadonlyScheme'), 'warning');
    return;
  }
  const params19 = tractRecordToArray19(tractParameters(row, state.value?.lm));
  if (saveIpaPoseToSet(sym, params19, assignSetId.value)) {
    selectIpaPoseSet(assignSetId.value);
    const schemeName = ipaPoseSets.value.find((s) => s.id === assignSetId.value)?.name ?? t('research.m27.customSchemeFallback');
    assignModalOpen.value = false;
    status.value = t('research.m27.stAssignedPose', { sec: playheadSec.value.toFixed(3), sym, scheme: schemeName });
    store.pushToast(t('research.m27.toastAssignedPose', { sec: playheadSec.value.toFixed(2), sym }), 'success');
  } else {
    store.pushToast(t('research.m27.toastAssignFail'), 'warning');
  }
}

// Enlarged oral-focused mid-sagittal framing for Reconstruction right viewport
const RECONSTRUCTION_TRACT_VIEWBOX = { x: -4.25, y: -2.85, w: 12.1, h: 9.85 } as const;

// Rendering: Right column dual anatomy viewports (T-12) + Center aligned curves (T-53)
function paintAnatomy() {
  const svg = tractSvg.value;
  const useLive = liveActive.value && liveTractGeometry.value && liveAnimSnapshot.value && liveStateSnapshot.value;
  const current = useLive ? liveStateSnapshot.value : state.value;
  const timeline = useLive ? liveAnimSnapshot.value : anim.value;

  if (svg) {
    const theme = readThemePalette(svg);
    if (timeline && current && Object.keys(current.parts).length) {
      renderM27TractSvg(svg, timeline, current, {
        showGhost: false,
        showLabels: showLabels.value,
        viewBox: RECONSTRUCTION_TRACT_VIEWBOX,
        theme,
      });
    } else {
      const neutralState = interpM27AnimState(neutralJd2Anim, 0);
      if (neutralState) {
        renderM27TractSvg(svg, neutralJd2Anim, neutralState, {
          showGhost: false,
          showLabels: showLabels.value,
          viewBox: RECONSTRUCTION_TRACT_VIEWBOX,
          theme,
        });
      }
    }
  }

  // T-12: Bottom-right glottis canvas is ALWAYS mounted; renders modal static anatomy before reconstruction
  if (atlas.value) {
    const glottis = current ?? MODAL_STATIC_GLOTTIS_STATE;
    const tSec = useLive ? performance.now() / 1000 : playheadSec.value;
    const phase = current
      ? tSec * 2 * Math.PI * getM27GlottisVisHz(current, vibMode.value)
      : 0;
    drawM27GlottisCanvas(atlas.value, glottis, phase, {
      vibMode: vibMode.value,
      showLabels: showLabels.value,
      theme: readThemePalette(atlas.value),
    });
  }
}

function paintLiveMonitor() {
  const canvas = liveMonitorCanvas.value;
  const wrap = liveMonitorPlotWrap.value ?? canvas?.parentElement;
  const lanes = liveParamLanes.value;
  if (!canvas || !wrap || !lanes.length) return;

  const w = Math.max(160, Math.round(wrap.clientWidth));
  const h = Math.round(wrap.clientHeight);
  if (!h) return;
  const laneHeight = h / lanes.length;
  const dpr = Math.min(2.25, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const pal = readThemePalette(canvas);
  const sem = readSemanticChartColors(canvas);
  ctx.fillStyle = pal.curvesBg;
  ctx.fillRect(0, 0, w, h);

  const maxPts = 250; // 5 s @ 50 Hz
  const hist = liveTraceHistory;
  const latestRow = hist.length ? hist[hist.length - 1] : null;
  const readCell = (row: readonly number[] | null, col: number, fallback = 0) => {
    const v = row?.[col];
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  };

  // Subtle 1-second vertical gridlines across the 5 s rolling window
  ctx.save();
  ctx.globalAlpha = 0.42;
  ctx.strokeStyle = pal.zeroLine;
  ctx.lineWidth = 1;
  for (let sec = 1; sec < 5; sec++) {
    const gx = (sec / 5) * w;
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, h);
    ctx.stroke();
  }
  ctx.restore();

  const offset = maxPts - hist.length;
  const xAtIdx = (i: number) => ((offset + i) / (maxPts - 1)) * w;

  lanes.forEach((lane, li) => {
    const top = li * laneHeight;
    const bot = top + laneHeight;
    const plotT = top + 14;
    const plotB = bot - 4;
    const plotH = Math.max(12, plotB - plotT);

    if (li % 2 === 1) {
      ctx.save();
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = pal.laneBg;
      ctx.fillRect(0, top, w, laneHeight);
      ctx.restore();
    }
    ctx.strokeStyle = pal.laneBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, bot - 0.5);
    ctx.lineTo(w, bot - 0.5);
    ctx.stroke();

    const yAt = (val: number, vmin: number, vmax: number) => {
      const u = Math.max(0, Math.min(1, (val - vmin) / Math.max(1e-6, vmax - vmin)));
      return plotB - u * plotH;
    };

    if (lane.zeroVal !== undefined && lane.zeroRange) {
      const zy = yAt(lane.zeroVal, lane.zeroRange[0], lane.zeroRange[1]);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = pal.zeroLine;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(0, zy);
      ctx.lineTo(w, zy);
      ctx.stroke();
      ctx.restore();
    }

    for (const ser of lane.series) {
      const serColor = sem[ser.colorToken];
      const serFill = ser.fillToken ? sem[ser.fillToken] : '';
      if (serFill && hist.length > 1) {
        ctx.save();
        ctx.beginPath();
        const firstX = xAtIdx(0);
        ctx.moveTo(firstX, plotB);
        let lastX = firstX;
        for (let i = 0; i < hist.length; i++) {
          const x = xAtIdx(i);
          const y = yAt(readCell(hist[i], ser.col, ser.fallback), ser.min, ser.max);
          ctx.lineTo(x, y);
          lastX = x;
        }
        ctx.lineTo(lastX, plotB);
        ctx.closePath();
        ctx.fillStyle = serFill;
        ctx.fill();
        ctx.restore();
      }

      if (hist.length > 1) {
        ctx.save();
        if (ser.dash) ctx.setLineDash(ser.dash);
        ctx.strokeStyle = serColor;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let i = 0; i < hist.length; i++) {
          const x = xAtIdx(i);
          const y = yAt(readCell(hist[i], ser.col, ser.fallback), ser.min, ser.max);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    let rx = 8;
    ctx.font = '600 9.5px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    for (const ser of lane.series) {
      const serColor = sem[ser.colorToken];
      const curVal = readCell(latestRow, ser.col, ser.fallback);
      if (latestRow) {
        const cy = yAt(curVal, ser.min, ser.max);
        ctx.fillStyle = serColor;
        ctx.beginPath();
        ctx.arc(Math.max(3, w - 3), cy, 2.7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = pal.dotStroke;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      const suffix = ser.unit ? (ser.unit === '°' || ser.unit === '%' ? ser.unit : ` ${ser.unit}`) : '';
      const txt = latestRow ? `${ser.label} ${curVal.toFixed(ser.dec)}${suffix}` : `${ser.label} —`;
      ctx.fillStyle = serColor;
      ctx.fillText(txt, rx, top + 8);
      rx += ctx.measureText(txt).width + 10;
    }
  });
}

function getLiveSpeakerMode(): 'input' | 'lecture' | 'reference' {
  if (speakerFile.value || speakerChoice.value === defaultFemaleVoice) return 'reference';
  if (isBuiltinVoiceChoice(speakerChoice.value)) return 'lecture';
  return 'input';
}

async function syncLiveSpeakerReference(): Promise<string> {
  const token = ++liveSpeakerPrepToken;
  if (!liveUseTimbreModel.value || (!speakerFile.value && speakerChoice.value !== defaultFemaleVoice)) {
    livePreparingSpeaker.value = false;
    liveSpeakerKey.value = '';
    liveSpeakerMedianF0Hz.value = !liveUseTimbreModel.value || isBuiltinVoiceChoice(speakerChoice.value) ? 165 : null;
    return '';
  }
  livePreparingSpeaker.value = true;
  try {
    if (__APP_STATIC_WEB__ && !speakerFile.value && speakerChoice.value === defaultFemaleVoice) {
      const { prepareBrowserBuiltinLiveReference } = await import('./browser-m27-realtime');
      const res = await prepareBrowserBuiltinLiveReference('default-female');
      if (token !== liveSpeakerPrepToken) return liveSpeakerKey.value;
      liveSpeakerKey.value = res.speakerKey;
      liveSpeakerMedianF0Hz.value = res.medianF0Hz;
      return res.speakerKey;
    }
    const b64 = speakerFile.value
      ? await encodeSpeakerReferenceBlobBase64(speakerFile.value, blobToBase64)
      : await resolveSpeakerReferenceAudio(defaultFemaleVoice);
    if (!b64) return '';
    if (token !== liveSpeakerPrepToken) return liveSpeakerKey.value;
    const res = await prepareRealtimeSpeakerReference(b64);
    if (token !== liveSpeakerPrepToken) return liveSpeakerKey.value;
    liveSpeakerKey.value = res.speakerKey;
    liveSpeakerMedianF0Hz.value = res.medianF0Hz ?? null;
    return res.speakerKey;
  } catch (err) {
    if (token === liveSpeakerPrepToken) {
      liveError.value = err instanceof Error ? err.message : t('research.m27.errRefPrep');
    }
    return '';
  } finally {
    if (token === liveSpeakerPrepToken) {
      livePreparingSpeaker.value = false;
    }
  }
}

function runLiveAnimLoop() {
  if (!liveActive.value) {
    liveAnimRaf = 0;
    return;
  }
  const now = performance.now();
  while (liveAnimQueue.length > 1) {
    const head = liveAnimQueue[0];
    const elapsed = (now - head.startedAt) / 1000;
    if (elapsed >= head.durSec || liveAnimQueue.length > 3) {
      liveAnimQueue.shift();
      if (liveAnimQueue.length) liveAnimQueue[0].startedAt = now;
    } else {
      break;
    }
  }
  if (liveAnimQueue.length && liveTractGeometry.value) {
    const cur = liveAnimQueue[0];
    const t = Math.min(cur.durSec, Math.max(0, (now - cur.startedAt) / 1000));
    const st = interpM27AnimState(cur.anim, t);
    if (st) {
      liveAnimSnapshot.value = cur.anim;
      liveStateSnapshot.value = st;
    }
  }
  paintAnatomy();
  paintLiveMonitor();
  liveAnimRaf = requestAnimationFrame(runLiveAnimLoop);
}

async function startRealtimeMode() {
  if (liveActive.value || liveStarting.value || working.value || recording.value) return;
  stopPlayback();
  liveError.value = '';
  liveStarting.value = true;
  const startup = new AbortController();
  liveStartAbort = startup;
  const headPreparation = liveHead3D.value && liveSynthAudio.value
    ? new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timeout);
          startup.signal.removeEventListener('abort', finish);
          finishLiveHeadPreparation = null;
          resolve();
        };
        // A pending camera permission prompt must not block microphone capture.
        const timeout = setTimeout(finish, 2500);
        finishLiveHeadPreparation = finish;
        startup.signal.addEventListener('abort', finish, { once: true });
      })
    : Promise.resolve();
  try {
    const spkKey = await syncLiveSpeakerReference();
    if (startup.signal.aborted) return;
    liveTraceHistory = [];
    liveMinF0.value = 40;
    liveMaxF0.value = 320;
    liveMaxPR.value = 1200;
    liveAnimQueue = [];
    liveStateSnapshot.value = null;
    liveAnimSnapshot.value = null;
    liveTract3DSnapshot.value = null;
    liveLatestM27Row.value = null;

    liveError.value = '';
    liveStaleEngineWarning.value = false;
    const options = {
      includeTractGeometry: liveTractGeometry.value,
      includeTract3D: liveHead3D.value,
      useTimbreModel: liveUseTimbreModel.value,
      synthesizeAudio: liveSynthAudio.value,
      delayTargetMs: liveDelayTargetMs.value,
      autoGain: synthesisGainMode.value === 'peak',
      keepRecording: liveKeepRecording.value,
      speakerMode: getLiveSpeakerMode(),
      speakerKey: spkKey,
      speakerPitchMatch: liveSpeakerPitchMatch.value,
      phonationPreset: livePhonationPresetId.value,
      phonationStrength: livePhonationStrengthPct.value / 100,
      phonationF0Coupling: livePhonationPresetId.value !== 'none' ? livePhonationF0Coupling.value : null,
      phonationCreakIrregularity: livePhonationIsCreaky.value ? livePhonationCreakIrregPct.value / 100 : null,
    };
    await Promise.all([warmUpRealtimeModels(options, startup.signal), headPreparation]);
    if (startup.signal.aborted) return;

    const ctrl = new M27RealtimeController(
      options,
      {
        onStep: (data: RealtimeStepPayload, metrics: RealtimeMetrics) => {
          liveMetrics.value = metrics;
          if (!__APP_STATIC_WEB__ && !metrics.engineSupportsPhonation && (livePhonationPresetId.value !== 'none' || (showLiveSpeakerPitchMatch.value && liveSpeakerPitchMatch.value))) {
            liveStaleEngineWarning.value = true;
          } else if (metrics.engineSupportsPhonation) {
            liveStaleEngineWarning.value = false;
          }
          if (Array.isArray(data.m33_50hz_phys) && data.m33_50hz_phys.length) {
            const f0List = Array.isArray(data.m33_f0_hz) ? data.m33_f0_hz : [];
            for (let idx = 0; idx < data.m33_50hz_phys.length; idx++) {
              const row33 = data.m33_50hz_phys[idx];
              const f0 = typeof f0List[idx] === 'number' && f0List[idx] > 0
                ? f0List[idx]
                : (data.m27_50hz_pa?.[idx]?.[17] ?? 0);
              const pr = row33[20] ?? 0;
              liveTraceHistory.push([...row33.slice(0, 33), f0]);
              if (Number.isFinite(f0) && f0 > 0) {
                if (f0 < liveMinF0.value) liveMinF0.value = Math.max(0, Math.floor(f0 / 10) * 10);
                if (f0 > liveMaxF0.value) liveMaxF0.value = Math.ceil(f0 / 50) * 50;
              }
              if (Number.isFinite(pr) && pr > liveMaxPR.value) {
                liveMaxPR.value = Math.min(1600, Math.ceil(pr / 200) * 200);
              }
            }
            if (liveTraceHistory.length > 250) {
              liveTraceHistory = liveTraceHistory.slice(-250);
            }
            if (Array.isArray(data.m27_50hz_pa) && data.m27_50hz_pa.length) {
              liveLatestM27Row.value = data.m27_50hz_pa[data.m27_50hz_pa.length - 1];
            }
          } else if (Array.isArray(data.m27_50hz_pa) && data.m27_50hz_pa.length) {
            for (const row of data.m27_50hz_pa) {
              liveTraceHistory.push(m27RowToDisplay34(row));
              const f0 = row[17];
              const pr = row[18];
              if (Number.isFinite(f0) && f0 > 0) {
                if (f0 < liveMinF0.value) liveMinF0.value = Math.max(0, Math.floor(f0 / 10) * 10);
                if (f0 > liveMaxF0.value) liveMaxF0.value = Math.ceil(f0 / 50) * 50;
              }
              if (Number.isFinite(pr) && pr > liveMaxPR.value) {
                liveMaxPR.value = Math.min(1600, Math.ceil(pr / 200) * 200);
              }
            }
            if (liveTraceHistory.length > 250) {
              liveTraceHistory = liveTraceHistory.slice(-250);
            }
            liveLatestM27Row.value = data.m27_50hz_pa[data.m27_50hz_pa.length - 1];
          }
          if (liveHead3D.value && data.tract_3d && ctrl.cachedTopology3D.length) {
            const decoded3d = decodeTract3DFrame(data.tract_3d, ctrl.cachedTopology3D);
            if (decoded3d) liveTract3DSnapshot.value = decoded3d;
          }
          if (liveTractGeometry.value && data.tract_glottis_anim?.frames?.length) {
            const animChunk = data.tract_glottis_anim;
            liveAnimQueue.push({
              anim: animChunk,
              startedAt: performance.now(),
              durSec: Math.max(0.06, animChunk.duration_sec || animChunk.frames.length * 0.04),
            });
            if (liveAnimQueue.length > 4) {
              liveAnimQueue = liveAnimQueue.slice(-2);
            }
          }
        },
        onError: (msg: string) => {
          liveError.value = msg;
          status.value = msg;
        },
      },
    );

    try {
      await ctrl.start();
    } catch (error) {
      ctrl.stop();
      throw error;
    }
    if (startup.signal.aborted) {
      ctrl.stop();
      return;
    }
    liveController = ctrl;
    liveActive.value = true;
    status.value = liveHead3D.value
      ? t('research.m27.stLiveStarted3D')
      : t('research.m27.stLiveStarted');
    cancelAnimationFrame(liveAnimRaf);
    liveAnimRaf = requestAnimationFrame(runLiveAnimLoop);
  } catch (err) {
    if (startup.signal.aborted) return;
    const msg = err instanceof Error ? err.message : t('research.m27.errStartLive');
    liveError.value = msg;
    status.value = msg;
    store.pushToast(msg, 'warning', 3600);
  } finally {
    startup.abort();
    liveStartAbort = null;
    liveStarting.value = false;
  }
}

function stopRealtimeMode(preserveCapture = liveKeepRecording.value) {
  liveStartAbort?.abort();
  cancelAnimationFrame(liveAnimRaf);
  liveAnimRaf = 0;
  const ctrl = liveController;
  liveController = null;
  liveActive.value = false;
  liveAnimQueue = [];
  if (!ctrl) return;

  const captured = ctrl.stop();
  if (!preserveCapture || captured.durationSec < 0.35) {
    status.value = preserveCapture
      ? t('research.m27.stLiveStopShort')
      : t('research.m27.stLiveStopNoKeep');
    paintAll();
    return;
  }

  const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
  const micFile = encodeFloat32ToWavFile(captured.micPcm16k, 16000, `${t('research.m27.liveMicPrefix')}_${stamp}.wav`);
  chooseFile(micFile, true);
  const synthSr = captured.synthSampleRate || 16000;
  if (captured.synthPcm16k.length >= Math.round(synthSr * 0.1)) {
    const synthFile = encodeFloat32ToWavFile(captured.synthPcm16k, synthSr, `${t('research.m27.liveSynthPrefix')}_${stamp}.wav`);
    replaceM27Url('neural', URL.createObjectURL(synthFile));
    outputs.value = { ...outputs.value, neural: synthFile };
  }
  status.value = t('research.m27.stLiveSaved', { sec: captured.durationSec.toFixed(1) });
  store.pushToast(t('research.m27.toastLiveSaved', { sec: captured.durationSec.toFixed(1) }), 'success', 2800);
  recordPrepDraft.value = {
    target: 'source',
    file: micFile,
    originalFile: micFile,
    text: alignmentText.value,
    lang: alignmentLang.value,
    grid: null,
    fromExisting: true,
  };
  void nextTick(paintAll);
}

function toggleRealtimeMode() {
  if (liveActive.value) stopRealtimeMode(liveKeepRecording.value);
  else void startRealtimeMode();
}

watch(liveHead3D, (enabled) => {
  if (enabled && !liveTractGeometry.value) {
    liveTractGeometry.value = true;
  }
  void nextTick(paintAnatomy);
});

watch(vibMode, () => {
  paintAnatomy();
});

watch(liveActive, () => {
  void nextTick(paintAnatomy);
});

watch(synthesisGainMode, (mode) => {
  liveController?.updateOptions({ autoGain: mode === 'peak' });
});

watch(liveDelayTargetMs, (delayMs) => {
  liveController?.updateOptions({ delayTargetMs: delayMs });
  try { localStorage.setItem(liveDelayStorageKey, String(delayMs)); } catch { /* Keep the session selection. */ }
});

watch(
  [liveTractGeometry, liveHead3D, liveUseTimbreModel, liveSynthAudio, liveKeepRecording, speakerChoice, speakerFile],
  async () => {
    if (!liveActive.value || !liveController) return;
    const spkKey = await syncLiveSpeakerReference();
    liveController?.updateOptions({
      includeTractGeometry: liveTractGeometry.value,
      includeTract3D: liveHead3D.value,
      useTimbreModel: liveUseTimbreModel.value,
      synthesizeAudio: liveSynthAudio.value,
      keepRecording: liveKeepRecording.value,
      speakerMode: getLiveSpeakerMode(),
      speakerKey: spkKey,
    });
  },
);

watch(
  [liveSpeakerPitchMatch, livePhonationPresetId, livePhonationStrengthPct, livePhonationF0Coupling, livePhonationCreakIrregPct],
  () => {
    if (!liveActive.value || !liveController) return;
    liveController.updateOptions({
      speakerPitchMatch: liveSpeakerPitchMatch.value,
      phonationPreset: livePhonationPresetId.value,
      phonationStrength: livePhonationStrengthPct.value / 100,
      phonationF0Coupling: livePhonationPresetId.value !== 'none' ? livePhonationF0Coupling.value : null,
      phonationCreakIrregularity: livePhonationIsCreaky.value ? livePhonationCreakIrregPct.value / 100 : null,
    });
  },
);

function paintAlignedCurves() {
  const canvas = tracksCanvas.value;
  const wrap = tracksPlotWrap.value;
  const dataRows = displayRows33.value;
  const curRow = interpolatedDisplayRow33.value;
  const lanes = paramLanes.value;
  if (!canvas || !wrap || !dataRows.length || !curRow || !lanes.length) return;

  const w = Math.max(160, Math.round(wrap.clientWidth));
  const h = wrap.clientHeight;
  if (!h) return;
  const laneHeight = h / lanes.length;
  const dpr = Math.min(2.25, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const pal = readThemePalette(canvas);
  const sem = readSemanticChartColors(canvas);
  ctx.fillStyle = pal.curvesBg;
  ctx.fillRect(0, 0, w, h);

  const vStart = clampedViewStartSec.value;
  const vSpan = Math.max(0.0001, viewSpanSec.value);
  const vEnd = vStart + vSpan;
  const xAt = (t: number) => ((t - vStart) / vSpan) * w;

  // Compute time gridlines identical to ReconstructionAlignment ticks
  const rawStep = vSpan / 6;
  const mag = 10 ** Math.floor(Math.log10(rawStep));
  const step = ([1, 2, 5, 10].find((v) => v >= rawStep / mag) ?? 10) * mag;
  const fromTick = Math.ceil((vStart - 1e-8) / step);
  const toTick = Math.floor((vEnd + 1e-8) / step);

  ctx.save();
  ctx.globalAlpha = 0.45;
  ctx.strokeStyle = pal.zeroLine;
  ctx.lineWidth = 1;
  for (let ti = fromTick; ti <= toTick; ti++) {
    const tx = xAt(ti * step);
    if (tx >= 0 && tx <= w) {
      ctx.beginPath();
      ctx.moveTo(tx, 0);
      ctx.lineTo(tx, h);
      ctx.stroke();
    }
  }
  // Phoneme interval vertical guides
  ctx.setLineDash([2, 3]);
  ctx.globalAlpha = 0.35;
  ctx.strokeStyle = pal.anatomyMuted;
  for (const iv of phoneBoundaries.value) {
    const bx = xAt(iv.xmin);
    if (bx > 0 && bx < w) {
      ctx.beginPath();
      ctx.moveTo(bx, 0);
      ctx.lineTo(bx, h);
      ctx.stroke();
    }
  }
  ctx.restore();

  const readCell = (row: readonly number[], col: number, fallback = 0) => {
    const v = row[col];
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  };
  const iMin = Math.max(0, Math.floor((vStart - 0.08) * 50));
  const iMax = Math.min(dataRows.length - 1, Math.ceil((vEnd + 0.08) * 50));

  lanes.forEach((lane, li) => {
    const top = li * laneHeight;
    const bot = top + laneHeight;
    const plotT = top + 14;
    const plotB = bot - 4;
    const plotH = Math.max(12, plotB - plotT);

    // Subtle alternating row stripe + bottom divider
    if (li % 2 === 1) {
      ctx.save();
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = pal.laneBg;
      ctx.fillRect(0, top, w, laneHeight);
      ctx.restore();
    }
    ctx.strokeStyle = pal.laneBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, bot - 0.5);
    ctx.lineTo(w, bot - 0.5);
    ctx.stroke();

    const yAt = (val: number, vmin: number, vmax: number) => {
      const u = Math.max(0, Math.min(1, (val - vmin) / Math.max(1e-6, vmax - vmin)));
      return plotB - u * plotH;
    };

    if (lane.zeroVal !== undefined && lane.zeroRange) {
      const zy = yAt(lane.zeroVal, lane.zeroRange[0], lane.zeroRange[1]);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = pal.zeroLine;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(0, zy);
      ctx.lineTo(w, zy);
      ctx.stroke();
      ctx.restore();
    }

    for (const ser of lane.series) {
      const serColor = sem[ser.colorToken];
      const serFill = ser.fillToken ? sem[ser.fillToken] : '';
      if (serFill) {
        ctx.save();
        ctx.beginPath();
        let started = false;
        let firstX = 0;
        let lastX = 0;
        for (let i = iMin; i <= iMax; i++) {
          const x = xAt(i / 50);
          const y = yAt(readCell(dataRows[i], ser.col, ser.fallback), ser.min, ser.max);
          if (!started) {
            firstX = x;
            ctx.moveTo(x, plotB);
            started = true;
          }
          ctx.lineTo(x, y);
          lastX = x;
        }
        if (started) {
          ctx.lineTo(lastX, plotB);
          ctx.lineTo(firstX, plotB);
          ctx.closePath();
          ctx.fillStyle = serFill;
          ctx.fill();
        }
        ctx.restore();
      }

      ctx.save();
      if (ser.dash) ctx.setLineDash(ser.dash);
      ctx.strokeStyle = serColor;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      let started = false;
      for (let i = iMin; i <= iMax; i++) {
        const x = xAt(i / 50);
        const y = yAt(readCell(dataRows[i], ser.col, ser.fallback), ser.min, ser.max);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      if (started) ctx.stroke();
      ctx.restore();
    }

    // Current frame readout pills in top-left of lane plot
    let rx = 8;
    ctx.font = '600 9.5px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const pxHead = xAt(playheadSec.value);

    for (const ser of lane.series) {
      const serColor = sem[ser.colorToken];
      const curVal = readCell(curRow, ser.col, ser.fallback);
      if (pxHead >= 0 && pxHead <= w) {
        const cy = yAt(curVal, ser.min, ser.max);
        ctx.fillStyle = serColor;
        ctx.beginPath();
        ctx.arc(pxHead, cy, 2.7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = pal.dotStroke;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      const suffix = ser.unit ? (ser.unit === '°' || ser.unit === '%' ? ser.unit : ` ${ser.unit}`) : '';
      const txt = `${ser.label} ${curVal.toFixed(ser.dec)}${suffix}`;
      ctx.fillStyle = serColor;
      ctx.fillText(txt, rx, top + 8);
      rx += ctx.measureText(txt).width + 10;
    }
  });

  // Synchronized playhead line
  const headX = xAt(playheadSec.value);
  if (headX >= 0 && headX <= w) {
    ctx.save();
    ctx.strokeStyle = sem.playhead;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(headX, 0);
    ctx.lineTo(headX, h);
    ctx.stroke();
    ctx.restore();
  }
}

function paintAll() {
  paintAnatomy();
  paintAlignedCurves();
  if (liveActive.value && !liveHead3D.value) paintLiveMonitor();
}

const SCROLL_STEPS = 1000;
const scrollPosition = computed(() => maxViewStartSec.value > 0
  ? Math.round(SCROLL_STEPS * clampedViewStartSec.value / maxViewStartSec.value)
  : 0);

function setZoomAnchored(nextZoomRaw: number, anchorSec?: number, ratioInView = 0.5) {
  const nextZoom = Number(
    Math.max(M27_MIN_ZOOM, Math.min(M27_MAX_ZOOM, nextZoomRaw)).toFixed(2),
  );
  const pivot =
    anchorSec ??
    (playheadSec.value >= clampedViewStartSec.value && playheadSec.value <= viewEndSec.value
      ? playheadSec.value
      : clampedViewStartSec.value + 0.5 * viewSpanSec.value);
  const nextSpan = totalTimelineSec.value / nextZoom;
  const nextMax = Math.max(0, totalTimelineSec.value - nextSpan);
  zoom.value = nextZoom;
  viewStartSec.value = Math.max(0, Math.min(nextMax, pivot - ratioInView * nextSpan));
}

function stepZoom(dir: -1 | 1) {
  const cur = clampedZoom.value;
  if (dir > 0) {
    const next = M27_ZOOMS.find((z) => z > cur + 0.05) ?? M27_MAX_ZOOM;
    setZoomAnchored(next);
  } else {
    const prev = [...M27_ZOOMS].reverse().find((z) => z < cur - 0.05) ?? M27_MIN_ZOOM;
    setZoomAnchored(prev);
  }
}

function onCurvesWheel(event: WheelEvent) {
  const wrap = tracksPlotWrap.value;
  if (!wrap || totalTimelineSec.value <= 0) return;
  const rect = wrap.getBoundingClientRect();
  if (rect.width <= 0) return;

  if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey) {
    if (clampedZoom.value <= 1) return;
    event.preventDefault();
    const pxDelta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    const tDelta = (pxDelta / rect.width) * viewSpanSec.value;
    viewStartSec.value = Math.max(0, Math.min(maxViewStartSec.value, clampedViewStartSec.value + tDelta));
    return;
  }

  event.preventDefault();
  const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  const anchor = clampedViewStartSec.value + ratio * viewSpanSec.value;
  const factor = event.deltaY < 0 ? 1.22 : 1 / 1.22;
  setZoomAnchored(clampedZoom.value * factor, anchor, ratio);
}

function scrubCurves(e: PointerEvent) {
  if (!e.isPrimary || (e.type !== 'pointerdown' && !e.buttons)) return;
  const wrap = tracksPlotWrap.value;
  if (!wrap) return;
  if (e.type === 'pointerdown') {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  const rect = wrap.getBoundingClientRect();
  if (rect.width <= 0) return;
  const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  seek(clampedViewStartSec.value + u * viewSpanSec.value);
}

function updateClock() {
  if (!audio.value || audio.value.paused) return;
  const cur = audio.value.currentTime;
  if (Number.isFinite(activePlayEndSec) && cur >= activePlayEndSec) {
    audio.value.currentTime = activePlayEndSec;
    playheadSec.value = activePlayEndSec;
    stopPlayback();
    return;
  }
  playheadSec.value = cur;
  frameLoop = requestAnimationFrame(updateClock);
}

async function play() {
  if (liveActive.value || liveStarting.value || recording.value || incomingDialogOpen.value || assignModalOpen.value) {
    return;
  }
  stopAuditionWindow();
  const el = audio.value;
  if (!el || !selectedUrl.value) return;
  if (!el.paused) {
    stopPlayback();
    return;
  }
  const dur = Math.max(
    mediaDuration.value,
    Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0,
    decodedDur.value,
  );
  const sel = selectionSec.value && selectionSec.value[1] > selectionSec.value[0] + 0.015
    ? { start: selectionSec.value[0], end: selectionSec.value[1] }
    : null;
  if (dur > 0) {
    const win = resolvePlaybackWindow({
      playhead: el.ended ? dur : playheadSec.value,
      totalStart: 0,
      totalEnd: dur,
      selection: sel,
      nearEndTolerance: 0.04,
    });
    if (!win) return;
    activePlayEndSec = win.inSelection ? win.end : Infinity;
    if (el.ended || Math.abs(el.currentTime - win.start) > 0.03) {
      el.currentTime = win.start;
    }
    playheadSec.value = win.start;
  } else {
    activePlayEndSec = Infinity;
    if (el.ended) {
      el.currentTime = 0;
      playheadSec.value = 0;
    } else if (Math.abs(el.currentTime - playheadSec.value) > 0.03) {
      el.currentTime = playheadSec.value;
    }
  }
  const requestedUrl = selectedUrl.value;
  try {
    el.playbackRate = speed.value;
    await el.play();
  } catch {
    if (requestedUrl === selectedUrl.value) {
      status.value = t('research.m27.stPlayErr');
    }
  }
}

function onPlaying() {
  switchingVersionSeek = null;
  playing.value = true;
  cancelAnimationFrame(frameLoop);
  updateClock();
}

function onAudioPause() {
  playing.value = false;
  cancelAnimationFrame(frameLoop);
}

function onAudioLoadedMetadata() {
  const el = audio.value;
  mediaDuration.value = Number.isFinite(el?.duration) ? el!.duration : 0;
  const target = switchingVersionSeek ?? playheadSec.value;
  switchingVersionSeek = null;
  if (el && target > 0 && mediaDuration.value > 0) {
    const clamped = Math.min(target, mediaDuration.value);
    el.currentTime = clamped;
    playheadSec.value = clamped;
  }
}

function onAudioTimeUpdate() {
  if (!playing.value || switchingVersionSeek !== null) return;
  const cur = audio.value?.currentTime || 0;
  if (Number.isFinite(activePlayEndSec) && cur >= activePlayEndSec && audio.value) {
    audio.value.currentTime = activePlayEndSec;
    playheadSec.value = activePlayEndSec;
    stopPlayback();
    return;
  }
  playheadSec.value = cur;
}

function selectAudioVersion(next: Version) {
  if (version.value === next) return;
  const keepPlayhead = playheadSec.value;
  stopPlayback();
  switchingVersionSeek = keepPlayhead;
  version.value = next;
  playheadSec.value = keepPlayhead;
  void nextTick(() => {
    if (audio.value && audio.value.readyState >= 1) {
      const clamped = Math.min(audio.value.duration || keepPlayhead, keepPlayhead);
      audio.value.currentTime = clamped;
      playheadSec.value = clamped;
      switchingVersionSeek = null;
    }
  });
  if (historyId.value) rememberSource();
}

function seek(t: number) {
  if (!Number.isFinite(t)) return;
  playheadSec.value = Math.max(0, Math.min(totalTimelineSec.value, t));
  if (audio.value && audio.value.readyState >= 1) {
    audio.value.currentTime = Math.min(audio.value.duration || playheadSec.value, playheadSec.value);
  }
}

watch(playheadSec, (time) => {
  if (playing.value && clampedZoom.value > 1 && (time < clampedViewStartSec.value || time > viewEndSec.value)) {
    viewStartSec.value = Math.max(0, Math.min(maxViewStartSec.value, time - 0.15 * viewSpanSec.value));
  }
});

watch([zoom, viewStartSec], () => void nextTick(paintAlignedCurves));

watch(speed, (n) => {
  if (audio.value) audio.value.playbackRate = n;
});

watch(
  [
    playheadSec,
    anim,
    rows,
    m33Rows,
    showLabels,
    vibMode,
    curveMode,
    liveActive,
    liveHead3D,
    rightAnatomyShare,
    store.resolvedColorMode,
    store.paletteId,
    store.customAccentHex,
    store.surfaceStyle,
    store.anatomyAppearance,
    currentLocale,
  ],
  () => nextTick(paintAll),
  { flush: 'post' },
);

function tractParameters(row: number[], lm: number[] | undefined) {
  const params = defaultTractParams();
  const names = [
    'HX', 'HY', 'JX', 'JA', 'LP', 'LD', 'VS', 'VO',
    'TCX', 'TCY', 'TTX', 'TTY', 'TBX', 'TBY', 'TS1', 'TS2', 'TS3',
  ] as const;
  names.forEach((key, i) => {
    params[key] = row[i];
  });
  if (lm?.length === 8) {
    params.TRX = lm[6];
    params.TRY = lm[7];
  }
  return params;
}

async function sendAudio(target: AudioDestination) {
  await waitForSourceNormalization();
  if (target === 'arranger' && !hasResult.value) {
    const sourceToken = sourceGeneration;
    if (!sourceFile.value || working.value) return;
    await run('reconstruct', 'arranger');
    if (unmounted || sourceToken !== sourceGeneration) return;
    if (!hasResult.value) {
      status.value = t('research.m27.stSendArrangerErr', { reason: status.value || t('research.m27.stWaitCurrentOp') });
      return;
    }
  }
  const chosen = version.value;
  const url = selectedUrl.value;
  if (!url) return;
  const source = sourceReference.value;
  const speakerInputBlob = sourceFile.value;
  const token = sourceGeneration;
  const timeline = anim.value;
  try {
    const blob = chosen === 'source' ? sourceFile.value : outputs.value[chosen];
    if (!blob) throw new Error(t('research.m27.errNoTransferAudio'));
    let speakerWavBase64: string | undefined;
    if (target === 'annotation' && speakerInputBlob) {
      try {
        speakerWavBase64 = encodeSpeakerReferenceAudioBufferBase64(await decodeBlobCached(speakerInputBlob));
      } catch {
        speakerWavBase64 = await encodeSpeakerReferenceBlobBase64(speakerInputBlob, blobToBase64);
      }
    }
    if (token !== sourceGeneration || url !== urls.value[chosen]) return;
    const baseAudio = t('research.m27.audioBaseFile');
    const name =
      chosen === 'source'
        ? sourceFile.value instanceof File
          ? sourceFile.value.name
          : sourceName.value || `${baseAudio}.wav`
        : `${(sourceName.value || baseAudio).replace(/\.[^.]*$/, '')} · ${chosenName.value[chosen]}.wav`;
    const label = source?.title ?? name;
    const file = new File([blob], name, { type: blob.type || 'audio/wav' });
    const cleanedGrid = sourceTextGrid.value ? cleanTextGridWordLabels(sourceTextGrid.value) : null;
    const clip = clipFromTextGrid(
      cleanedGrid,
      audioEndSmp(),
      store.activeClipId.value,
      store.activeVoiceId.value,
      source?.phones,
    );
    const frames = rows.value.length
      ? rows.value.map((row, i) => ({
          u: i / Math.max(1, rows.value.length - 1),
          params: tractRecordToArray19(
            tractParameters(row, interpM27AnimState(timeline, i / 50)?.lm),
          ),
        }))
      : undefined;

    const continuumRow = interpolatedActiveRow.value ?? activeRow.value;
    if ((target === 'continuumA' || target === 'continuumB') && continuumRow) {
      const endpoint = {
        label: sourceName.value || label,
        timeSec: playheadSec.value,
        params: tractParameters(continuumRow, state.value?.lm),
        f0Hz: continuumRow[17],
        prPa: continuumRow[18],
      };
      (target === 'continuumA' ? m27ImportedEndpointA : m27ImportedEndpointB).value = endpoint;
    }

    const isMixerTarget = target === 'mixer' || target === 'mixerA' || target === 'mixerB';
    const rawSourceForMixer =
      isMixerTarget && speakerInputBlob
        ? speakerInputBlob instanceof File
          ? speakerInputBlob
          : new File([speakerInputBlob], sourceName.value || t('research.m27.rawRecFile'), {
              type: speakerInputBlob.type || 'audio/wav',
            })
        : undefined;
    const reconBlobForMixer =
      isMixerTarget
        ? chosen !== 'source'
          ? outputs.value[chosen]
          : (outputs.value.neural ?? outputs.value.physical)
        : null;
    const reconstructedForMixer = reconBlobForMixer
      ? new File([reconBlobForMixer], `${(sourceName.value || baseAudio).replace(/\.[^.]*$/, '')} · ${t('research.m27.reconSynthSuffix')}.wav`, {
          type: reconBlobForMixer.type || 'audio/wav',
        })
      : undefined;

    sendWorkspaceAudio(target, {
      file: isMixerTarget && rawSourceForMixer ? rawSourceForMixer : file,
      analysisFile: (target === 'continuumA' || target === 'continuumB') && speakerInputBlob instanceof File
        ? speakerInputBlob : undefined,
      rawSourceFile: rawSourceForMixer,
      reconstructedFile: reconstructedForMixer,
      label,
      clip,
      frames,
      m27RowsPa: rows.value.length ? rows.value : undefined,
      m33Rows: m33Rows.value.length && m33Rows.value.length === rows.value.length ? m33Rows.value : undefined,
      m33F0: m33F0.value.length && m33F0.value.length === rows.value.length ? m33F0.value : undefined,
      m33Voiced: m33Voiced.value.length && m33Voiced.value.length === rows.value.length ? m33Voiced.value : undefined,
      textGrid: cleanedGrid ?? undefined,
      alignmentText: alignmentText.value.trim() || undefined,
      speakerWavBase64,
      sourceKind: 'audio-reconstruct',
    });
  } catch (error) {
    if (token === sourceGeneration) status.value = safeReason(error);
  }
}

const m27SendItems = computed<SendAudioMenuItem[]>(() => {
  const noAudio = !selectedUrl.value;
  const arrangerDisabled = noAudio || working.value || aligning.value || transcribing.value || cleaningSource.value || cleaningSpeaker.value || cutting.value;
  return [
    {
      id: 'annotation',
      label: t('research.m27.sendBackAnnot'),
      icon: 'timeline',
      disabled: noAudio,
      title: t('research.m27.sendBackAnnotTitle'),
    },
    {
      id: 'arranger',
      label: workingAction.value === 'arranger' ? t('research.m27.rebuilding') : t('research.m27.sendArranger'),
      icon: 'piano',
      disabled: arrangerDisabled,
      title: t('research.m27.sendArrangerTitle'),
    },
    {
      id: 'studio',
      label: t('research.m27.sendStage'),
      icon: 'stage',
      disabled: noAudio,
      title: t('research.m27.sendStageTitle'),
    },
    {
      id: 'mixer',
      label: t('research.m27.sendMixerSingle'),
      icon: 'sliders',
      dividerBefore: true,
      disabled: noAudio,
      title: t('research.m27.sendMixerSingleTitle'),
    },
    {
      id: 'mixerA',
      label: t('research.m27.sendMixerA'),
      icon: 'sliders',
      badge: 'A',
      disabled: noAudio,
      title: t('research.m27.sendMixerATitle'),
    },
    {
      id: 'mixerB',
      label: t('research.m27.sendMixerB'),
      icon: 'sliders',
      badge: 'B',
      disabled: noAudio,
      title: t('research.m27.sendMixerBTitle'),
    },
    {
      id: 'continuumA',
      label: t('research.m27.sendContA'),
      icon: 'sliders',
      badge: 'A',
      dividerBefore: true,
      disabled: noAudio,
      title: t('research.m27.sendContATitle'),
    },
    {
      id: 'continuumB',
      label: t('research.m27.sendContB'),
      icon: 'sliders',
      badge: 'B',
      disabled: noAudio,
      title: t('research.m27.sendContBTitle'),
    },
  ];
});

// T-04: Check incoming audio sent from ResearchMainView / VoiceMixerView (`m27Align`)
function consumeIncomingM27Align() {
  const incoming = takeWorkspaceAudio('m27Align');
  if (!incoming?.file) return;
  chooseFile(incoming.file);
  setSpeaker(null, inputVoice);
  if (incoming.alignmentText?.trim()) {
    alignmentText.value = incoming.alignmentText.trim();
  } else if (incoming.clip) {
    const sylText = incoming.clip.syllable_order
      .map((sid) => incoming.clip?.syllables[sid]?.text?.trim() ?? '')
      .filter(Boolean)
      .join('');
    if (sylText && /[\u4e00-\u9fffA-Za-z]/.test(sylText)) {
      alignmentText.value = sylText;
    }
  }
  if (incoming.textGrid) {
    sourceTextGrid.value = cleanTextGridWordLabels(incoming.textGrid);
    sourceTextGridName.value = t('research.m27.tgFromWorkspace');
  }
  incomingDialogOpen.value = true;
}

function confirmIncomingAndRun() {
  incomingDialogOpen.value = false;
  void run('reconstruct');
}

watch(
  () => store.researchTab.value,
  (tab) => {
    if (tab === 'm27') {
      consumeIncomingM27Align();
      void nextTick(paintAll);
    }
  },
);

function isEditableShortcutTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function handleReconstructionKeydown(ev: KeyboardEvent) {
  if (ev.defaultPrevented) return;
  if (ev.key === 'Escape') {
    if (assignModalOpen.value) {
      ev.preventDefault();
      assignModalOpen.value = false;
      return;
    }
    if (incomingDialogOpen.value) {
      ev.preventDefault();
      incomingDialogOpen.value = false;
      return;
    }
  }
  if (isEditableShortcutTarget(ev.target)) return;
  if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey) {
    const k = ev.key.toLowerCase();
    if (k === 'x' && canEditAudio.value && sourceFile.value && selectionSec.value) {
      ev.preventDefault();
      void cutSourceAudio('selection');
      return;
    }
    if (k === 'z' && canEditAudio.value && cutUndo.value.length) {
      ev.preventDefault();
      undoSourceCut();
      return;
    }
  }
}

let statusProbeAbort: AbortController | null = null;
onMounted(() => {
  unmounted = false;
  void listReconstructionHistory()
    .then((entries) => {
      if (!unmounted) {
        const current = history.value;
        history.value = [
          ...current,
          ...entries.filter(
            (entry) =>
              !entry.sampleId && !entry.reference && !current.some((item) => item.id === entry.id),
          ),
        ];
      }
    })
    .catch(() => {
      if (!unmounted) historyStatus.value = t('research.m27.stHistoryReadErr');
    });
  void Promise.all([
    initializeSpeakerReferences().catch(() => undefined),
    loadReconstructionVoices().catch(() => undefined),
  ]).then(() => {
    if (unmounted) return;
    const rev = speakerReferenceRevision.value;
    const hadExplicitGlobalChange = syncedGlobalSpeakerRev.value >= 0
      ? rev !== syncedGlobalSpeakerRev.value
      : rev > 0;
    syncedGlobalSpeakerRev.value = rev;
    if (hadExplicitGlobalChange) {
      void syncSpeakerFromGlobalSettings(true);
    } else if (speakerChoice.value === inputVoice && !speakerFile.value && speakerReferenceId.value !== 'default') {
      void syncSpeakerFromGlobalSettings(false);
    }
  });
  void mixerRequest<MixerMeta>()
    .then((meta) => {
      if (!unmounted && Array.isArray(meta?.presets) && meta.presets.length) {
        livePhonationPresets.value = meta.presets.map(normalizeMixerPreset);
      }
    })
    .catch(() => undefined);

  consumeIncomingM27Align();

  observer = new ResizeObserver(() => void nextTick(paintAll));
  if (rightColEl.value) observer.observe(rightColEl.value);
  if (tracksPlotWrap.value) observer.observe(tracksPlotWrap.value);

  void nextTick(() => {
    if (audio.value && playheadSec.value > 0 && selectedUrl.value) {
      audio.value.currentTime = playheadSec.value;
    }
    paintAll();
  });

  window.addEventListener('vocalcut:m27-play', play);
  window.addEventListener('keydown', handleReconstructionKeydown, true);
  window.addEventListener('vocalcut:tour-action', handleM27TourAction);
});

let tourActionAbort: AbortController | null = null;
async function loadTourDemoClip(): Promise<boolean> {
  const slot = ONBOARDING_AUDIO_SLOTS.zh_spk_a;
  tourActionAbort?.abort();
  tourActionAbort = new AbortController();
  const res = await fetchOnboardingAudioFile(slot.relativeUrl, slot.filename, tourActionAbort.signal);
  if (unmounted) return false;
  if (!res.ok) {
    if (res.reason === 'missing') {
      store.pushToast(
        t('research.m27.toastNoDemoSlot', { url: slot.relativeUrl }),
        'info',
        3600,
      );
    } else if (res.reason !== 'aborted') {
      store.pushToast(t('research.m27.toastDemoFail'), 'warning', 2800);
    }
    return false;
  }
  chooseFile(res.file);
  if (slot.transcript.trim()) {
    alignmentText.value = slot.transcript;
    alignmentLang.value = slot.lang;
    editReferenceText();
    rememberSource();
  }
  return true;
}

async function handleM27TourAction(e: Event): Promise<void> {
  const detail = (e as CustomEvent<{ actionId?: string; done?: (ok?: boolean) => void }>).detail;
  const actionId = detail?.actionId;
  if (
    actionId !== 'm27-load-demo' &&
    actionId !== 'm27-align-demo' &&
    actionId !== 'm27-run-demo' &&
    actionId !== 'm27-play-neural' &&
    actionId !== 'm27-toggle-labels'
  ) {
    return;
  }

  if (actionId === 'm27-toggle-labels') {
    showLabels.value = true;
    await nextTick();
    paintAnatomy();
    detail?.done?.(true);
    return;
  }

  if (actionId === 'm27-load-demo') {
    const ok = await loadTourDemoClip();
    if (ok) {
      store.pushToast(
        t('research.m27.stDemoLoaded'),
        'success',
        3000,
      );
    }
    detail?.done?.(ok);
    return;
  }

  if (actionId === 'm27-align-demo') {
    const ready = sourceFile.value ? true : await loadTourDemoClip();
    if (!ready || unmounted) {
      detail?.done?.(false);
      return;
    }
    if (!alignmentText.value.trim()) {
      alignmentText.value = ONBOARDING_AUDIO_SLOTS.zh_spk_a.transcript;
      alignmentLang.value = ONBOARDING_AUDIO_SLOTS.zh_spk_a.lang;
      editReferenceText();
    }
    await nextTick();
    await alignTranscript();
    detail?.done?.(!unmounted);
    return;
  }

  if (actionId === 'm27-run-demo') {
    const ready = sourceFile.value ? true : await loadTourDemoClip();
    if (!ready || unmounted) {
      detail?.done?.(false);
      return;
    }
    voiceRenderMode.value = 'neural';
    await run('reconstruct');
    if (unmounted) return;
    if (urls.value.neural) {
      selectAudioVersion('neural');
    }
    detail?.done?.(hasResult.value);
    return;
  }

  if (actionId === 'm27-play-neural') {
    if (!hasResult.value || !urls.value.neural) {
      const ready = sourceFile.value ? true : await loadTourDemoClip();
      if (!ready || unmounted) {
        detail?.done?.(false);
        return;
      }
      voiceRenderMode.value = 'neural';
      await run('reconstruct');
      if (unmounted) return;
    }
    const targetVer: Version = urls.value.neural ? 'neural' : urls.value.physical ? 'physical' : 'source';
    stopPlayback();
    selectAudioVersion(targetVer);
    playheadSec.value = 0;
    await nextTick();
    await play();
    detail?.done?.(Boolean(urls.value[targetVer]));
  }
}

watch(tracksPlotWrap, (el, prev) => {
  if (prev) observer?.unobserve(prev);
  if (el) observer?.observe(el);
});

watch(liveMonitorPlotWrap, (el, prev) => {
  if (prev) observer?.unobserve(prev);
  if (el) observer?.observe(el);
});

onBeforeUnmount(() => {
  unmounted = true;
  browserAnalysisRequest?.abort();
  statusProbeAbort?.abort();
  statusProbeAbort = null;
  sourceGeneration++;
  cutGeneration++;
  cancelTranscription();
  // T-55: Stop active playback/mic ONLY — preserve all reconstructed data, URLs, and boundaries in m27Session!
  stopRealtimeMode(false);
  stopPlayback();
  discardCapture();
  discardSpeakerCapture();
  observer?.disconnect();
  void auditionCtx?.close().catch(() => undefined);
  auditionCtx = null;
  window.removeEventListener('vocalcut:m27-play', play);
  window.removeEventListener('keydown', handleReconstructionKeydown, true);
  window.removeEventListener('vocalcut:tour-action', handleM27TourAction);
  tourActionAbort?.abort();
  tourActionAbort = null;
});
</script>

<template>
  <div
    class="reconstruction"
    :style="{
      '--m27-left-w': `${leftColWidth}px`,
      '--m27-right-w': `${rightColWidth}px`,
      '--m27-axis-w': `${M27_AXIS_WIDTH_PX}px`,
    }"
  >
    <audio
      ref="audio"
      :src="selectedUrl || undefined"
      preload="auto"
      @loadedmetadata="onAudioLoadedMetadata"
      @timeupdate="onAudioTimeUpdate"
      @playing="onPlaying"
      @pause="onAudioPause"
      @ended="stopPlayback"
      @error="selectedUrl && (status = t('research.m27.ui.audioPlayErr'))"
    />

    <!-- LEFT COLUMN: Control & Handoff Column (T-09, T-10, T-11, T-52) -->
    <aside class="panel m27-left-col">
      <header class="p-head">
        <strong>{{ t('research.m27.ui.leftHead') }}</strong>
        <ModuleGuideButton module-id="m27" size="xs" data-tour="m27-guide-btn" />
      </header>

      <div class="inspector-scroll">
        <section v-if="history.length || historyStatus">
          <h3>{{ t('research.m27.ui.historyHead') }}</h3>
          <CustomSelect
            v-if="history.length"
            size="sm"
            :aria-label="t('research.m27.ui.historyHead')"
            :placeholder="t('research.m27.ui.historyPh')"
            :model-value="historyId"
            :options="
              history.map((item) => ({
                value: item.id,
                label: `${item.neural || item.physical ? t('research.m27.ui.histRebuilt') : t('research.m27.ui.histRaw')} · ${item.name} · ${new Date(item.updated).toLocaleTimeString(currentLocale, { hour: '2-digit', minute: '2-digit' })}`,
              }))
            "
            @update:model-value="(v) => openHistory(String(v))"
          />
          <small v-if="historyStatus" role="status">{{ historyStatus }}</small>
        </section>

        <section data-tour="m27-input">
          <h3>{{ t('research.m27.ui.inputAudioHead') }}</h3>
          <div
            class="source-box"
            @dragover.prevent
            @drop.prevent="
              (e) => {
                const f = e.dataTransfer?.files[0];
                if (f) chooseFile(f);
              }
            "
          >
            <div class="file-line">
              <IconSvg name="waveform" :size="16" />
              <span :title="sourceName">{{ sourceName || t('research.m27.ui.dropHint') }}</span>
            </div>
            <ReconstructionMicControl
              :acquiring="acquiringMic || cutting"
              :recording="recording"
              :elapsed="micElapsed"
              :bars="micBars"
              :quiet="micQuiet"
              announce-quiet
              @toggle="toggleRecording"
            >
              <button type="button" class="btn sm" @click="input?.click()">
                <IconSvg name="upload" :size="12" />
                <span>{{ t('research.m27.ui.importAudioBtn') }}</span>
              </button>
            </ReconstructionMicControl>
          </div>
          <input ref="input" type="file" hidden :accept="AUDIO_FILE_ACCEPT" @change="onFileChange($event)" />

          <div v-if="sourceFile" class="button-row">
            <button
              type="button"
              class="btn xs"
              :disabled="audioEditBlocked"
              :title="t('research.m27.ui.editRecTitle')"
              @click="openSourceAudioEditor"
            >
              <IconSvg name="trim" :size="11" />
              <span>{{ t('research.m27.ui.editRecBtn') }}</span>
            </button>
            <button
              type="button"
              class="btn xs"
              :disabled="working || recording || transcribing || cleaningSource || cutting || sourceFile !== originalSource"
              @click="processSource"
            >
              {{ cleaningSource ? t('research.arp.denoising') : t('research.m27.ui.denoiseInputBtn') }}
            </button>
            <button
              v-if="sourceFile !== originalSource"
              type="button"
              class="btn xs"
              :disabled="working || cutting"
              @click="restoreSourceAudio"
            >
              {{ t('research.dialect.ui.restoreOriginal') }}
            </button>
            <button type="button" class="btn xs" :disabled="cutting" @click="textGridInput?.click()">
              {{ t('research.arp.importTg') }}
            </button>
          </div>
          <input ref="textGridInput" type="file" hidden accept=".TextGrid,.txt" @change="attachTextGrid" />
          <small v-if="sourceTextGridName" class="reference-name" :title="sourceTextGridName">
            {{ t('research.m27.ui.curAnnotPrefix', { name: sourceTextGridName }) }}
          </small>
        </section>

        <section data-tour="m27-engine">
          <h3>{{ t('research.m27.ui.targetVoiceHead') }} <small>{{ t('research.m27.verNeural') }}</small></h3>
          <div class="speaker-select-row">
            <CustomSelect
              :aria-label="t('research.m27.ui.targetVoiceAria')"
              size="sm"
              class="speaker-select-grow"
              :placeholder="t('research.m27.ui.targetVoicePh')"
              :model-value="speakerChoice"
              :options="speakerOptions"
              @update:model-value="chooseSpeakerReference"
            />
            <button type="button" class="btn xs" :disabled="recordingSpeaker" @click="speakerInput?.click()">{{ t('research.m27.ui.uploadRefBtn') }}</button>
          </div>
          <ReconstructionMicControl
            size="xs"
            :idle-label="t('research.m27.ui.recRefIdle')"
            :active-label="t('research.m27.ui.recRefActive')"
            :acquiring="acquiringSpeakerMic"
            :recording="recordingSpeaker"
            :elapsed="speakerMicElapsed"
            :bars="speakerMicBars"
            :quiet="speakerMicQuiet"
            :disabled="working || recording || acquiringMic || liveActive"
            @toggle="toggleSpeakerRecording"
          />
          <div v-if="speakerFile" class="field-row">
            <span class="reference-name muted" :title="speakerLabel">{{ speakerLabel }}</span>
            <button
              type="button"
              class="btn xs icon-only"
              :title="t('research.m27.ui.clearRefTitle')"
              @click="setSpeaker(null, inputVoice)"
            >
              <IconSvg name="close" :size="11" />
            </button>
          </div>
          <input ref="speakerInput" type="file" hidden :accept="AUDIO_FILE_ACCEPT" @change="onFileChange($event, true)" />
          <div v-if="speakerFile" class="button-row">
            <button
              type="button"
              class="btn xs"
              :disabled="working || cleaningSpeaker || recordingSpeaker"
              @click="openSpeakerAudioEditor"
            >
              <IconSvg name="trim" :size="11" />
              <span>{{ t('research.m27.ui.editRefBtn') }}</span>
            </button>
            <button
              type="button"
              class="btn xs"
              :disabled="working || cleaningSpeaker || speakerFile !== originalSpeaker"
              @click="processSpeaker"
            >
              {{ cleaningSpeaker ? t('research.arp.denoising') : t('research.m27.ui.denoiseRefBtn') }}
            </button>
            <button
              v-if="speakerFile !== originalSpeaker"
              type="button"
              class="btn xs"
              :disabled="working"
              @click="restoreSpeakerAudio"
            >
              {{ t('research.dialect.ui.restoreOriginal') }}
            </button>
          </div>
          <div v-if="speakerFile" class="field-row">
            <input
              v-model="voiceName"
              class="inp"
              :placeholder="t('research.m27.ui.saveVoicePh')"
              :aria-label="t('research.m27.ui.saveVoiceAria')"
              maxlength="80"
            />
            <button
              type="button"
              class="btn xs"
              :disabled="!voiceName.trim() || savingVoice || cleaningSpeaker"
              @click="saveVoice"
            >
              {{ t('research.m27.ui.saveVoiceBtn') }}
            </button>
          </div>
        </section>

        <section data-tour="m27-run">
          <h3>{{ t('research.m27.ui.invSectionHead') }}</h3>
          <div class="engine-select-grid">
            <label class="engine-select-field">
              <span>{{ t('research.m27.ui.synthModelLbl') }}</span>
              <VoiceRenderSelect size="sm" :custom-title="voiceRenderHint" />
            </label>
          </div>
          <div class="button-row main-run-row">
            <button
              type="button"
              class="btn primary sm"
              :disabled="!sourceFile || transcriptionBlocked || cleaningSpeaker"
              @click="run('reconstruct')"
            >
              <IconSvg name="reconstruct" :size="13" />
              <span>{{ workingAction === 'reconstruct' ? t('research.m27.ui.reconstructingBtn') : t('research.m27.ui.startReconBtn') }}</span>
            </button>
            <button
              type="button"
              class="btn sm"
              :disabled="!hasResult || transcriptionBlocked || cleaningSpeaker"
              @click="run('resynthesize')"
            >
              <IconSvg name="refresh" :size="12" />
              <span>{{ workingAction === 'resynthesize' ? t('research.m27.ui.resynthingBtn') : t('research.m27.ui.resynthBtn') }}</span>
            </button>
          </div>
          <p v-if="status" class="status-line" role="status">{{ status }}</p>
        </section>

        <section class="live-rt-section" data-tour="m27-realtime">
          <div class="live-rt-head">
            <h3>{{ t('research.m27.ui.liveHead') }}</h3>
            <span v-if="liveActive" class="live-rt-badge mono">LIVE · {{ liveMetrics.computeMs.toFixed(0) }} ms</span>
          </div>
          <div class="live-rt-options">
            <label class="live-rt-check" :title="t('research.m27.ui.liveTractTitle')">
              <input v-model="liveTractGeometry" type="checkbox" :disabled="liveStarting" />
              <span>{{ t('research.m27.ui.liveTractLbl') }}</span>
            </label>
            <label class="live-rt-check" :title="t('research.m27.ui.liveHead3DTitle')">
              <input v-model="liveHead3D" type="checkbox" :disabled="liveStarting" />
              <span>{{ t('research.m27.ui.liveHead3DLbl') }}</span>
            </label>
            <label class="live-rt-check" :title="t('research.m27.ui.liveTimbreTitle')">
              <input v-model="liveUseTimbreModel" type="checkbox" :disabled="liveStarting" />
              <span>{{ t('research.m27.ui.liveTimbreLbl') }}</span>
            </label>
            <label class="live-rt-check" :title="t('research.m27.ui.liveAudioTitle')">
              <input v-model="liveSynthAudio" type="checkbox" :disabled="liveStarting" />
              <span>{{ t('research.m27.ui.liveAudioLbl') }}</span>
            </label>
            <label class="live-rt-check" :title="t('research.m27.ui.liveKeepTitle')">
              <input v-model="liveKeepRecording" type="checkbox" :disabled="liveStarting" />
              <span>{{ t('research.m27.ui.liveKeepLbl') }}</span>
            </label>
          </div>
          <div class="live-rt-options live-rt-voice-box">
            <div class="live-rt-field">
              <div class="live-rt-field-head">
                <span>{{ t('research.m27.ui.liveVoiceLbl') }}</span>
                <small class="muted">{{ liveUseTimbreModel ? t('research.m27.ui.liveVoiceSwitchable') : t('research.m27.ui.liveVoiceOff') }}</small>
              </div>
              <div class="speaker-select-row">
                <CustomSelect
                  size="xs"
                  class="speaker-select-grow"
                  :aria-label="t('research.m27.ui.liveVoiceAria')"
                  :placeholder="t('research.m27.ui.liveVoicePh')"
                  :min-menu-width="210"
                  :disabled="liveStarting || cleaningSpeaker"
                  :model-value="speakerChoice"
                  :options="speakerOptions"
                  @update:model-value="selectLiveSpeaker"
                />
                <button
                  type="button"
                  class="btn xs"
                  :disabled="liveStarting || cleaningSpeaker"
                  :title="t('research.m27.ui.liveRefTitle')"
                  @click="triggerLiveSpeakerUpload"
                >
                  {{ t('research.m27.ui.uploadRefBtn') }}
                </button>
              </div>
              <label
                v-if="showLiveSpeakerPitchMatch"
                class="live-rt-check"
                :title="t('research.m27.ui.liveMatchF0Title')"
              >
                <input v-model="liveSpeakerPitchMatch" type="checkbox" :disabled="liveStarting" />
                <span>
                  {{ t('research.m27.ui.liveMatchF0') }}<template v-if="liveTargetSpeakerF0Display !== null">{{ t('research.m27.ui.approxHz', { hz: Math.round(liveTargetSpeakerF0Display) }) }}</template>
                </span>
              </label>
            </div>
            <div class="live-rt-field">
              <div class="live-rt-field-head">
                <span>{{ t('research.m27.ui.phonationLbl') }}</span>
                <small class="muted">{{ activeLivePhonationPreset ? t('research.m27.ui.phonationMixerHint') : t('research.m27.ui.phonationKeepHint') }}</small>
              </div>
              <CustomSelect
                size="xs"
                :aria-label="t('research.m27.ui.livePhonationAria')"
                :placeholder="t('research.m27.ui.livePhonationPh')"
                :min-menu-width="230"
                :disabled="liveStarting"
                :model-value="livePhonationPresetId"
                :options="livePhonationOptions"
                @update:model-value="selectLivePhonationPreset"
              />
            </div>
            <template v-if="activeLivePhonationPreset">
              <small class="live-rt-desc muted">{{ activeLivePhonationPreset.desc }}</small>
              <CompactSlider
                v-model="livePhonationStrengthPct"
                :label="t('research.m27.ui.modStrengthLbl')"
                :min="0"
                :max="100"
                :step="5"
                :decimals="0"
                unit="%"
                :default-value="85"
                :disabled="liveStarting"
              />
              <CompactSlider
                v-if="livePhonationIsCreaky"
                v-model="livePhonationCreakIrregPct"
                :label="t('research.m27.ui.dpLbl')"
                :min="0"
                :max="100"
                :step="5"
                :decimals="0"
                unit="%"
                :default-value="livePhonationDefaultIrregPct"
                :disabled="liveStarting"
              />
              <label
                v-if="livePhonationHasF0Option"
                class="live-rt-check"
                :title="t('research.m27.ui.regShiftTitle')"
              >
                <input v-model="livePhonationF0Coupling" type="checkbox" :disabled="liveStarting" />
                <span>{{ t('research.m27.ui.regShiftLbl') }}</span>
              </label>
            </template>
          </div>
          <div v-if="liveActive && liveSynthAudio" class="live-rt-options">
            <label class="live-rt-delay">
              <span>{{ t('research.m27.ui.latencyLbl') }}</span>
              <CustomSelect
                size="xs"
                :aria-label="t('research.m27.ui.latencyLbl')"
                :model-value="liveDelayTargetMs"
                :options="liveDelayOptions"
                @update:model-value="(v) => (liveDelayTargetMs = Number(v) as RealtimeDelayTargetMs)"
              />
            </label>
            <small id="m27-live-delay-tip" class="live-rt-tip muted">
              {{ staticWebRealtime
                ? t('research.m27.ui.latencyWebTip')
                : t('research.m27.ui.latencyLocalTip') }}
            </small>
          </div>
          <button
            type="button"
            class="btn sm live-rt-action"
            :class="liveActive ? 'danger' : 'primary'"
            :disabled="liveStarting || working || recording || cutting"
            @click="toggleRealtimeMode"
          >
            <IconSvg :name="liveActive ? 'stop' : 'mic'" :size="13" />
            <span>{{ liveStarting ? t('research.m27.ui.livePreparing') : liveActive
              ? (liveSynthAudio ? t('research.m27.ui.liveStopSynth') : t('research.m27.ui.liveStopRecon'))
              : (liveSynthAudio ? t('research.m27.ui.liveStartSynth') : t('research.m27.ui.liveStartRecon')) }}</span>
          </button>
          <div v-if="liveActive" class="live-rt-telemetry mono">
            <div class="live-meter-track" aria-hidden="true">
              <div class="live-meter-fill" :style="{ width: `${Math.min(100, Math.round(liveMetrics.levelRms * 520))}%` }" />
            </div>
            <span>
              {{ liveMetrics.elapsedSec.toFixed(1) }} s ·
              {{ liveMetrics.voiced ? `F0 ${liveMetrics.f0Hz.toFixed(0)} Hz` : t('research.m27.ui.silentUnvoiced') }} ·
              PR {{ liveMetrics.prPa.toFixed(0) }} Pa
            </span>
            <span v-if="liveTimbreStatusText" class="muted">{{ liveTimbreStatusText }}</span>
            <span v-if="showLiveSpeakerPitchMatch && liveSpeakerPitchMatch && Math.abs(liveMetrics.speakerF0Ratio - 1) > 0.02" class="muted">
              {{ t('research.m27.ui.spkF0Ratio', { ratio: liveMetrics.speakerF0Ratio.toFixed(2) }) }}<template v-if="liveMetrics.speakerTargetF0Hz">{{ t('research.m27.ui.spkF0Ref', { hz: Math.round(liveMetrics.speakerTargetF0Hz) }) }}</template>
            </span>
            <span v-if="activeLivePhonationPreset" class="muted">
              {{ t('research.m27.ui.phonModTag', { label: activeLivePhonationShortLabel }) }}
            </span>
            <span v-if="liveStaleEngineWarning" class="live-rt-err" role="status">
              {{ t('research.m27.ui.restartEngineWarn') }}
            </span>
            <span v-if="liveMetrics.playbackDelayMs !== null" class="muted" :title="t('research.m27.ui.delayEstTitle')">
              {{ t('research.m27.ui.delayEst', { ms: liveMetrics.playbackDelayMs }) }}
            </span>
            <span v-if="liveMetrics.playbackRestarts || liveMetrics.skippedInputMs" class="muted">
              {{ t('research.m27.ui.rebufferStats', { restarts: liveMetrics.playbackRestarts, skipped: liveMetrics.skippedInputMs }) }}
            </span>
          </div>
          <small v-else class="live-rt-tip muted">
            <template v-if="staticWebRealtime">{{ t('research.m27.ui.liveFootWeb') }}</template>
            <template v-else>{{ t('research.m27.ui.liveFootLocal') }}</template>
          </small>
          <small v-if="liveError" class="live-rt-err" role="alert">{{ liveError }}</small>
        </section>

        <section class="handoff-section" data-tour="m27-handoff">
          <SendAudioMenu
            :items="m27SendItems"
            :disabled="!selectedUrl"
            :busy="workingAction === 'arranger'"
            :busy-label="t('research.m27.rebuilding')"
            size="sm"
            align="left"
            full-width
            :title="t('research.m27.ui.transferTitle')"
            @select="sendAudio($event as AudioDestination)"
          />
        </section>
      </div>
    </aside>

    <SplitPane
      v-model="leftColWidth"
      direction="vertical"
      :min="232"
      :max="420"
      :default-value="284"
      storage-key="m27Cols.left"
      :title="t('research.m27.ui.splitLeftTitle')"
    />

    <!-- CENTER COLUMN: Transport + Pixel-Aligned Spectrogram/Alignment/Parameter Tracks (T-09, T-49, T-53, T-54) -->
    <main class="m27-center-col" data-tour="m27-center">
      <!-- Top Playback & Instant Audition / Assign IPA / Selection Cut Bar (Strict 2-Row Layout) -->
      <section class="panel transport-bar" data-tour="m27-transport">
        <div class="transport-row transport-left" data-tour="m27-transport-play">
          <button
            type="button"
            class="btn primary sm"
            :disabled="!selectedUrl"
            :aria-label="playing ? t('research.m27.ui.pauseAudition') : t('research.m27.ui.playSelected')"
            @click="play"
          >
            <IconSvg :name="playing ? 'stop' : 'play'" :size="12" />
            <span>{{ playing ? t('common.pause') : t('common.play') }}</span>
          </button>

          <div class="seg control-seg sm" :aria-label="t('research.m27.ui.audioVerAria')">
            <button
              v-for="v in versions"
              :key="v"
              type="button"
              :class="{ active: version === v }"
              :disabled="!urls[v]"
              @click="selectAudioVersion(v)"
            >
              {{ chosenName[v] }}
            </button>
          </div>

          <span class="mono readout">{{ playheadSec.toFixed(3) }} / {{ duration.toFixed(3) }} s</span>

          <CustomSelect
            size="sm"
            :aria-label="t('research.m27.ui.playSpeedAria')"
            :model-value="speed"
            :options="[0.5, 0.75, 1].map((n) => ({ value: n, label: n + '×' }))"
            @update:model-value="(v) => (speed = Number(v))"
          />
        </div>

        <div class="transport-row transport-right" data-tour="m27-transport-tools">
          <!-- T-49: Local window audition (±80 / ±120 / ±200 ms with 12 ms fade) -->
          <div class="window-audition-group" :title="t('research.m27.ui.winAudTitle')">
            <button
              type="button"
              class="btn xs"
              :class="{ active: auditioningWindow }"
              :disabled="!selectedUrl || liveActive || liveStarting || recording"
              @click="auditionWindowAtPlayhead"
            >
              <IconSvg :name="auditioningWindow ? 'stop' : 'volume'" :size="12" />
              <span>{{ t('research.m27.ui.winAudBtn') }}</span>
            </button>
            <CustomSelect
              size="xs"
              class="window-ms-select"
              :aria-label="t('research.m27.ui.winHalfAria')"
              :model-value="auditionWindowMs"
              :options="auditionWindowOptions"
              @update:model-value="(v) => (auditionWindowMs = Number(v) as AuditionWindowMs)"
            />
          </div>

          <!-- T-49: Assign current frame 19-D pose to an IPA symbol -->
          <button
            type="button"
            class="btn xs"
            :disabled="!activeRow"
            :title="t('research.m27.ui.assignIpaTitle')"
            @click="openAssignIpaModal"
          >
            <IconSvg name="ipa" :size="12" />
            <span>{{ t('research.m27.ui.assignIpaBtn') }}</span>
          </button>

          <div v-if="sourceFile" class="transport-cuts" role="group" :aria-label="t('research.m27.ui.cutsAria')">
            <button
              type="button"
              class="btn xs"
              :disabled="!canEditAudio"
              :title="t('research.m27.ui.trimSilTitle')"
              @click="cutSourceAudio('silence')"
            >
              <IconSvg name="scissors" :size="12" />
              <span>{{ t('research.m27.ui.trimSilBtn') }}</span>
            </button>
            <button
              type="button"
              class="btn xs"
              :disabled="!canEditAudio || !selectionSec"
              :title="t('research.m27.ui.cutSelTitle')"
              @click="cutSourceAudio('selection')"
            >
              <IconSvg name="scissors" :size="12" />
              <span>{{ t('research.arp.cutSelBtn') }}</span>
            </button>
            <button type="button" class="btn xs" :disabled="!canEditAudio || !cutUndo.length" :title="t('research.m27.ui.undoCutTitle')" @click="undoSourceCut">
              <IconSvg name="undo" :size="12" />
              <span>{{ t('research.m27.ui.undoCutBtn') }}</span>
            </button>
            <span v-if="cutting" class="muted readout" role="status">{{ t('research.m27.ui.cutting') }}</span>
            <span v-else-if="selectionSec" class="mono muted readout">
              {{ selectionSec[0].toFixed(3) }}–{{ selectionSec[1].toFixed(3) }} s
            </span>
          </div>
        </div>
      </section>

      <!-- Center Main Scientific Timeline Card -->
      <section class="panel center-timeline-card acoustic-plot m27-acoustics">
        <header class="p-head timeline-head">
          <div class="tl-head-left">
            <strong>{{ liveActive && liveHead3D ? t('research.m27.ui.centerHead3D') : t('research.m27.ui.centerHeadSpec') }}</strong>
            <div v-if="liveActive" class="seg">
              <button
                type="button"
                :class="{ active: !liveHead3D }"
                @click="liveHead3D = false"
              >
                {{ t('research.m27.ui.tabMonitor') }}
              </button>
              <button
                type="button"
                :class="{ active: liveHead3D }"
                @click="liveHead3D = true"
              >
                {{ t('research.m27.ui.tabHead3D') }}
              </button>
            </div>
            <div v-if="(liveActive && !liveHead3D) || (!liveActive && hasResult)" class="seg">
              <button
                v-for="mode in (['all', 'tract', 'glottis'] as const)"
                :key="mode"
                type="button"
                :class="{ active: curveMode === mode }"
                @click="curveMode = mode"
              >
                {{ { all: t('research.m27.ui.laneAll'), tract: t('research.m27.ui.laneTract'), glottis: t('research.m27.ui.laneGlottis') }[mode] }}
              </button>
            </div>
          </div>

          <div v-if="!liveActive && (sourceFile || hasResult)" class="tl-zoom-bar">
            <span class="mono muted tl-span-text">
              {{ clampedViewStartSec.toFixed(2) }}–{{ viewEndSec.toFixed(2) }} s
            </span>
            <button
              type="button"
              class="btn xs icon-only"
              :aria-label="t('research.m27.ui.zoomOutAria')"
              :disabled="clampedZoom <= M27_MIN_ZOOM"
              @click="stepZoom(-1)"
            >
              <IconSvg name="minus" :size="11" />
            </button>
            <span class="mono zoom-badge">{{ Number(clampedZoom.toFixed(1)) }}×</span>
            <button
              type="button"
              class="btn xs icon-only"
              :aria-label="t('research.m27.ui.zoomInAria')"
              :disabled="clampedZoom >= M27_MAX_ZOOM"
              @click="stepZoom(1)"
            >
              <IconSvg name="plus" :size="11" />
            </button>
            <button
              v-if="clampedZoom > 1"
              type="button"
              class="btn xs"
              @click="setZoomAnchored(1, 0, 0)"
            >
              {{ t('research.m27.ui.zoomFit') }}
            </button>
          </div>
        </header>

        <!-- Live 3D Translucent Head + Face Landmarks + Vocal Tract + 3D Vocal Folds Stage -->
        <LiveHead3DStage
          v-if="liveHead3D && (liveActive || (liveStarting && liveSynthAudio))"
          v-model:camera-enabled="liveCameraEnabled"
          v-model:selected-camera-id="liveCameraId"
          :active="liveActive || liveStarting"
          :tract3d="liveTract3DSnapshot"
          :latest-m27-row="liveLatestM27Row"
          :glottis-state="liveStateSnapshot"
          :vib-mode="vibMode"
          :metrics="liveMetrics"
          :timbre-status-text="liveTimbreStatusText"
          @ready="finishLiveHeadPreparation?.()"
        />

        <!-- Live Realtime Monitor State when realtime synthesis is running (2D multi-lane trace) -->
        <div v-else-if="liveActive" class="live-monitor-stage">
          <div class="live-monitor-bar">
            <div class="live-monitor-chips mono">
              <span class="live-dot-badge">{{ liveSynthAudio ? t('research.m27.ui.liveBadgeMonitor') : t('research.m27.ui.liveBadgeRecon') }}</span>
              <span>{{ liveMetrics.voiced ? `F0 ${liveMetrics.f0Hz.toFixed(1)} Hz` : t('research.h3d.unvoiced') }}</span>
              <span>PR {{ liveMetrics.prPa.toFixed(0) }} Pa</span>
              <span>{{ t('research.m27.ui.liveComputeRt', { compute: liveMetrics.computeMs.toFixed(1), rt: liveMetrics.roundTripMs }) }}</span>
              <span v-if="liveTimbreStatusText">{{ liveTimbreStatusText }}</span>
            </div>
            <div class="live-monitor-flags">
              <span class="tree-tag" :class="{ active: liveTractGeometry }">{{ liveTractGeometry ? t('research.m27.ui.tagTractOn') : t('research.m27.ui.tagTractOff') }}</span>
              <span class="tree-tag" :class="{ active: liveUseTimbreModel }">{{ liveUseTimbreModel ? t('research.m27.ui.tagTimbreOn') : t('research.m27.ui.tagTimbreOff') }}</span>
              <span class="tree-tag" :class="{ active: liveSynthAudio }">{{ liveSynthAudio ? t('research.m27.ui.tagAudioOn') : t('research.m27.ui.tagAudioOff') }}</span>
              <span class="tree-tag" :class="{ active: livePhonationPresetId !== 'none' }">{{ t('research.m27.ui.tagPhonation', { label: activeLivePhonationShortLabel }) }}</span>
              <span class="tree-tag" :class="{ active: liveKeepRecording }">{{ liveKeepRecording ? t('research.m27.ui.tagKeepOn') : t('research.m27.ui.tagKeepOff') }}</span>
            </div>
          </div>
          <div class="live-monitor-grid-wrap">
            <div
              class="aligned-curves-grid live-curves-grid"
              :style="{ minHeight: `${liveParamLanes.length * LANE_HEIGHT_PX}px` }"
            >
              <div class="curves-axis-col">
                <div
                  v-for="lane in liveParamLanes"
                  :key="lane.id"
                  class="curve-axis-cell"
                  :title="lane.hint"
                >
                  <span class="axis-top mono">{{ lane.topTick }}</span>
                  <div class="axis-mid">
                    <strong>{{ lane.name }}</strong>
                    <small>({{ lane.unitLabel }})</small>
                  </div>
                  <span class="axis-bot mono">{{ lane.botTick }}</span>
                </div>
              </div>
              <div ref="liveMonitorPlotWrap" class="curves-plot-col live-plot-col">
                <canvas ref="liveMonitorCanvas" :aria-label="t('research.m27.ui.liveCanvasAria')" />
              </div>
            </div>
          </div>
        </div>

        <!-- Empty Guide State when no audio is loaded yet (T-12) -->
        <div v-else-if="!sourceFile && !hasResult" class="center-empty-guide">
          <div class="empty-guide-box">
            <IconSvg name="reconstruct" :size="28" />
            <h4>{{ t('research.m27.ui.emptyTitle') }}</h4>
            <p>
              {{ t('research.m27.ui.emptyDesc') }}
            </p>
            <ReconstructionMicControl
              :acquiring="acquiringMic"
              :recording="recording"
              :elapsed="micElapsed"
              :bars="micBars"
              :quiet="micQuiet"
              @toggle="toggleRecording"
            >
              <button type="button" class="btn primary sm" @click="input?.click()">
                <IconSvg name="upload" :size="12" />
                <span>{{ t('research.m27.ui.emptyImportBtn') }}</span>
              </button>
              <button
                type="button"
                class="btn sm"
                :disabled="liveStarting || working || recording"
                @click="toggleRealtimeMode"
              >
                <IconSvg name="waveform" :size="12" />
                <span>{{ liveSynthAudio ? t('research.m27.ui.liveStartSynth') : t('research.m27.ui.liveStartRecon') }}</span>
              </button>
              <button
                type="button"
                class="btn sm"
                :disabled="liveStarting || working || recording"
                @click="liveHead3D = true; toggleRealtimeMode()"
              >
                <IconSvg name="video" :size="12" />
                <span>{{ t('research.m27.ui.emptyHead3DBtn') }}</span>
              </button>
            </ReconstructionMicControl>
          </div>
        </div>

        <!-- Loaded State: Shared Zero-Origin Scrollbar + Spectrogram/Alignment + Multi-Track Curves -->
        <div v-else class="timeline-scroll-stack">
          <ReconstructionMicControl
            v-if="recording"
            class="timeline-mic-control"
            :acquiring="acquiringMic"
            :recording="recording"
            :elapsed="micElapsed"
            :bars="micBars"
            :quiet="micQuiet"
            @toggle="toggleRecording"
          />
          <div class="shared-hscroll-row">
            <div class="hscroll-axis-cell mono muted">{{ t('research.m27.ui.hscrollLbl') }}</div>
            <input
              type="range"
              class="m27-hscroll"
              :aria-label="t('research.m27.ui.hscrollLbl')"
              :aria-valuetext="t('research.m27.ui.hscrollVal', { start: clampedViewStartSec.toFixed(2), end: viewEndSec.toFixed(2) })"
              :min="0"
              :max="SCROLL_STEPS"
              :value="scrollPosition"
              :disabled="maxViewStartSec === 0"
              :style="{ '--m27-thumb-width': `${100 / clampedZoom}%` }"
              @input="viewStartSec = (($event.target as HTMLInputElement).valueAsNumber / SCROLL_STEPS) * maxViewStartSec"
            />
          </div>

          <div class="timeline-vertical-scroll">
            <ReconstructionAlignment
              v-if="sourceFile && !normalizingSource"
              class="alignment-timeline"
              :source="sourceFile"
              :duration="duration"
              :grid="sourceTextGrid"
              :fallback-phones="phoneBoundaries"
              :name="sourceName"
              :playhead="playheadSec"
              :playing="playing"
              :zoom="clampedZoom"
              :view-start-sec="clampedViewStartSec"
              :total-duration="totalTimelineSec"
              :selection-sec="selectionSec"
              @seek="seek"
              @play="play"
              @edit-start="stopPlayback"
              @update:grid="saveEditedAlignment"
              @update:selection-sec="(range) => (selectionSec = range)"
              @update:zoom="(z) => (zoom = z)"
              @update:view-start-sec="(s) => (viewStartSec = s)"
              @decoded-duration="(d) => (decodedDur = d)"
            />

            <!-- Pixel-Aligned Multi-Track Parameter Curves (84px Left Axis + Synchronized Right Plot) -->
            <div
              v-if="hasResult"
              class="aligned-curves-grid"
              :style="{ minHeight: `${paramLanes.length * LANE_HEIGHT_PX}px` }"
              @wheel="onCurvesWheel"
            >
              <div class="curves-axis-col">
                <div
                  v-for="lane in paramLanes"
                  :key="lane.id"
                  class="curve-axis-cell"
                  :title="lane.hint"
                >
                  <span class="axis-top mono">{{ lane.topTick }}</span>
                  <div class="axis-mid">
                    <strong>{{ lane.name }}</strong>
                    <small>({{ lane.unitLabel }})</small>
                  </div>
                  <span class="axis-bot mono">{{ lane.botTick }}</span>
                </div>
              </div>

              <div
                ref="tracksPlotWrap"
                class="curves-plot-col"
                @pointerdown="scrubCurves"
                @pointermove="scrubCurves"
              >
                <canvas ref="tracksCanvas" :aria-label="t('research.m27.ui.tracksCanvasAria')" />
              </div>
            </div>

            <div v-else class="awaiting-reconstruct-strip">
              <IconSvg name="info" :size="14" />
              <span>{{ t('research.m27.ui.specReadyHint') }}</span>
            </div>
          </div>
        </div>

        <footer class="timeline-footer">
          <span>
            {{
              liveActive
                ? liveHead3D
                  ? t('research.m27.ui.footLive3D')
                  : t('research.m27.ui.footLiveMon')
                : hasResult
                  ? t('research.m27.ui.footOffline')
                  : t('research.m27.ui.footIdle')
            }}
          </span>
          <span v-if="liveActive" class="mono">
            LIVE · 5 s @ 50 Hz
          </span>
          <span v-else-if="hasResult" class="mono">
            {{ t('research.m27.ui.deviceFrames', { device: currentDevice.toUpperCase(), count: rows.length }) }}
          </span>
        </footer>
      </section>
    </main>

    <SplitPane
      v-model="rightColWidth"
      direction="vertical"
      invert
      :min="280"
      :max="620"
      :default-value="380"
      storage-key="m27Cols.right"
      :title="t('research.m27.ui.splitRightTitle')"
    />

    <!-- RIGHT COLUMN: Stacked Mid-Sagittal Tract + Glottis/Vocal Folds (in 3D Head mode, only Glottis/Vocal Folds is shown) -->
    <aside ref="rightColEl" class="m27-right-col" data-tour="m27-right">
      <section
        v-show="!(liveActive && liveHead3D)"
        class="panel plot-panel right-tract-panel"
        data-tour="m27-tract-panel"
        :style="{ flex: `${rightAnatomyShare} 1 0%` }"
      >
        <header class="p-head">
          <strong>{{ t('research.m27.ui.sagittalTitle') }}</strong>
          <div class="head-actions">
            <span class="mono muted">{{ liveActive && liveTractGeometry ? t('research.m27.ui.sagittalLive') : state ? t('research.m27.ui.sagittalRecon') : t('research.m27.ui.sagittalNeutral') }}</span>
            <button
              type="button"
              class="btn xs"
              :class="{ active: showLabels }"
              @click="showLabels = !showLabels"
            >
              {{ t('research.m27.ui.organLabels') }}
            </button>
          </div>
        </header>
        <div class="plot-body tract-host">
          <svg
            ref="tractSvg"
            role="img"
            :aria-label="t('research.m27.ui.sagittalAria')"
            preserveAspectRatio="xMidYMax meet"
          />
        </div>
      </section>

      <SplitPane
        v-show="!(liveActive && liveHead3D)"
        v-model="rightAnatomyShare"
        direction="horizontal"
        percentage
        :min="30"
        :max="70"
        :default-value="52"
        storage-key="m27Cols.anatomySplit"
        :title="t('research.m27.ui.splitAtlasTitle')"
      />

      <section
        class="panel plot-panel right-glottis-panel"
        data-tour="m27-glottis-panel"
        :style="{ flex: liveActive && liveHead3D ? '1 1 100%' : `${100 - rightAnatomyShare} 1 0%` }"
      >
        <header class="p-head">
          <strong>{{ t('research.m27.ui.glottisTitle') }}</strong>
          <div class="head-actions">
            <span v-if="!state && !liveActive" class="mono muted">{{ t('research.m27.ui.modalGlottis') }}</span>
            <button
              v-if="liveActive && liveHead3D"
              type="button"
              class="btn xs"
              :class="{ active: showLabels }"
              @click="showLabels = !showLabels"
            >
              {{ t('research.m27.ui.organLabels') }}
            </button>
            <div class="seg control-seg xs">
              <button
                type="button"
                :class="{ active: vibMode === 'strobe' }"
                @click="vibMode = 'strobe'"
              >
                {{ t('research.m27.ui.strobeBtn') }}
              </button>
              <button
                type="button"
                :class="{ active: vibMode === 'realtime' }"
                @click="vibMode = 'realtime'"
              >
                {{ t('research.m27.ui.realtimeBtn') }}
              </button>
            </div>
          </div>
        </header>
        <div class="plot-body acoustic-plot m27-acoustics">
          <canvas ref="atlas" :aria-label="t('research.m27.ui.glottisCanvasAria')" />
        </div>
      </section>
    </aside>

    <!-- T-04 Modal: Incoming Audio from Annotation Alignment Bar -->
    <Teleport to="body">
      <div
        v-if="incomingDialogOpen"
        class="export-modal-mask"
        @pointerdown.capture="incomingBackdropGuard.onPointerDown"
        @pointermove.capture="incomingBackdropGuard.onPointerMove"
        @pointerup.capture="incomingBackdropGuard.onPointerUp"
        @pointercancel.capture="incomingBackdropGuard.reset"
        @click.self="incomingBackdropGuard.onMaskClick(() => (incomingDialogOpen = false))"
      >
        <div class="export-modal-card m27-dialog-card" role="dialog" aria-modal="true" :aria-label="t('research.m27.ui.incomingAria')">
          <header class="p-head">
            <strong>{{ t('research.m27.ui.incomingTitle') }}</strong>
            <button type="button" class="btn xs icon-only" :aria-label="t('common.close')" @click="incomingDialogOpen = false">
              <IconSvg name="close" :size="12" />
            </button>
          </header>
          <div class="m27-modal-body">
            <div class="file-line">
              <IconSvg name="waveform" :size="15" />
              <span>{{ sourceName }}</span>
              <span class="tree-tag">{{ t('research.m27.useInputVoice') }}</span>
            </div>
            <p class="muted">
              {{ t('research.m27.ui.incomingDesc') }}
            </p>
            <div class="align-label-row">
              <span>{{ t('research.m27.ui.incomingLbl') }}</span>
              <ReconstructionTranscriptionActions
                :cloud="!!deepSeekAsrKey"
                :blocked="transcriptionBlocked"
                :transcribing="transcribing"
                :transcribing-mode="transcribingMode"
                :install="localAsrStatus"
                :install-message="localAsrMessage"
                :pending-model="localAsrPending"
                @transcribe="transcribeReferenceText"
                @choose="localAsr.choose"
                @remove="localAsr.remove"
                @refresh="localAsr.refresh"
              />
            </div>
            <small v-if="localAsrMessage" class="muted" role="status">{{ localAsrMessage }}</small>
            <textarea
              v-model="alignmentText"
              class="inp"
              maxlength="4000"
              rows="3"
              :placeholder="isPurePhoneLang(alignmentLang) ? t('research.m27.ui.incomingPhPure') : t('research.m27.ui.incomingPhText', { ex: INCOMING_ALIGN_EXAMPLES })"
              @input="editReferenceText"
              @change="rememberSource()"
            />
            <div class="button-row">
              <CustomSelect
                size="xs"
                class="align-lang-select"
                :min-menu-width="160"
                :aria-label="t('research.arp.alignLangAria')"
                :disabled="working"
                :model-value="alignmentLang"
                :options="alignLangOptions"
                @update:model-value="
                  (v) => {
                    alignmentLang = String(v) as M27AlignmentLanguage;
                    editReferenceText();
                    rememberSource();
                  }
                "
              />
              <button
                type="button"
                class="btn xs"
                :disabled="transcriptionBlocked"
                @click="alignTranscript"
              >
                {{ aligning ? t('research.arp.aligning') : isPurePhoneLang(alignmentLang) ? t('research.arp.btnPurePhone') : alignmentText.trim() ? t('research.arp.btnAlignText') : t('research.arp.btnAlignAuto') }}
              </button>
            </div>
            <small v-if="alignmentMessage" class="muted" role="status">{{ alignmentMessage }}</small>
          </div>
          <footer class="m27-modal-foot">
            <button type="button" class="btn sm" @click="incomingDialogOpen = false">{{ t('research.m27.ui.incomingLater') }}</button>
            <button type="button" class="btn primary sm" :disabled="transcriptionBlocked" @click="confirmIncomingAndRun">
              <IconSvg name="reconstruct" :size="12" />
              <span>{{ t('research.m27.ui.incomingConfirm') }}</span>
            </button>
          </footer>
        </div>
      </div>
    </Teleport>

    <!-- T-49 Modal: Assign Current Playhead Frame 19-D Pose to Target IPA Symbol -->
    <Teleport to="body">
      <div
        v-if="assignModalOpen"
        class="export-modal-mask"
        @pointerdown.capture="assignBackdropGuard.onPointerDown"
        @pointermove.capture="assignBackdropGuard.onPointerMove"
        @pointerup.capture="assignBackdropGuard.onPointerUp"
        @pointercancel.capture="assignBackdropGuard.reset"
        @click.self="assignBackdropGuard.onMaskClick(() => (assignModalOpen = false))"
      >
        <div class="export-modal-card m27-dialog-card" role="dialog" aria-modal="true" :aria-label="t('research.m27.ui.assignAria')">
          <header class="p-head">
            <strong>{{ t('research.m27.ui.assignTitle') }}</strong>
            <button type="button" class="btn xs icon-only" :aria-label="t('common.close')" @click="assignModalOpen = false">
              <IconSvg name="close" :size="12" />
            </button>
          </header>
          <div class="m27-modal-body">
            <div class="assign-meta-strip">
              <span class="mono">{{ t('research.m27.ui.assignTime', { sec: playheadSec.toFixed(3) }) }}</span>
              <span v-if="currentPhoneAtPlayhead" class="ipa tree-tag" translate="no">
                {{ t('research.m27.ui.assignCurPhone', { phone: currentPhoneAtPlayhead }) }}
              </span>
            </div>

            <label class="modal-field">
              <span>{{ t('research.m27.ui.assignSchemeLbl') }}</span>
              <CustomSelect
                size="sm"
                :aria-label="t('research.m27.ui.assignSchemeLbl')"
                :model-value="assignSetId"
                :options="ipaPoseSets.map((item) => ({ value: item.id, label: item.name }))"
                @update:model-value="(v) => (assignSetId = String(v))"
              />
            </label>

            <div v-if="assignSetId === RECORDED_IPA_SET_ID" class="readonly-scheme-callout">
              <small>{{ t('research.m27.ui.assignReadonlyHint') }}</small>
              <div class="button-row">
                <input
                  v-model="newSchemeName"
                  type="text"
                  class="inp"
                  maxlength="60"
                  :placeholder="t('research.m27.ui.assignNewSchemePh')"
                />
                <button type="button" class="btn xs primary" @click="createWritableSchemeInline">
                  {{ t('research.m27.ui.assignForkBtn') }}
                </button>
              </div>
            </div>

            <label class="modal-field">
              <span>{{ t('research.m27.ui.assignSymLbl') }}</span>
              <input
                v-model="assignSymbol"
                type="text"
                class="inp ipa"
                translate="no"
                maxlength="24"
                :placeholder="t('research.m27.ui.assignSymPh')"
                @keydown.enter.prevent="confirmAssignIpa"
              />
            </label>

            <div v-if="uniqueAlignedPhones.length" class="quick-phone-chips" translate="no">
              <small class="muted">{{ t('research.m27.ui.assignQuickPick') }}</small>
              <div class="chip-list">
                <button
                  v-for="ph in uniqueAlignedPhones"
                  :key="ph"
                  type="button"
                  class="btn xs ipa"
                  :class="{ active: assignSymbol.trim() === ph }"
                  translate="no"
                  @click="assignSymbol = ph"
                >
                  {{ ph }}
                </button>
              </div>
            </div>
          </div>
          <footer class="m27-modal-foot">
            <button type="button" class="btn sm" @click="assignModalOpen = false">{{ t('common.cancel') }}</button>
            <button
              type="button"
              class="btn primary sm"
              :disabled="!assignSymbol.trim() || assignSetId === RECORDED_IPA_SET_ID"
              @click="confirmAssignIpa"
            >
              <IconSvg name="check" :size="12" />
              <span>{{ t('research.m27.ui.assignConfirmBtn') }}</span>
            </button>
          </footer>
        </div>
      </div>
    </Teleport>

    <Teleport to="body">
      <AudioRecordPrepModal
        :open="Boolean(recordPrepDraft)"
        :title="recordPrepDraft?.target === 'speaker' ? t('research.m27.ui.prepSpkTitle') : t('research.m27.ui.prepSrcTitle')"
        :hint="
          recordPrepDraft?.target === 'speaker'
            ? t('research.m27.ui.prepSpkHint')
            : t('research.m27.ui.prepSrcHint')
        "
        :initial-file="recordPrepDraft?.file ?? null"
        :initial-original-file="recordPrepDraft?.originalFile ?? null"
        :initial-text="recordPrepDraft?.text ?? ''"
        :initial-lang="recordPrepDraft?.lang ?? 'auto'"
        :initial-grid="recordPrepDraft?.grid ?? null"
        :device="store.computeDevice.value"
        :show-alignment="recordPrepDraft?.target !== 'speaker'"
        allow-re-record
        :confirm-label="recordPrepDraft?.target === 'speaker' ? t('research.m27.ui.prepSpkConfirm') : t('research.m27.ui.prepSrcConfirm')"
        @close="recordPrepDraft = null"
        @confirm="confirmRecordPrep"
      />
    </Teleport>
  </div>
</template>

<style scoped>
.m27-acoustics {
  border-radius: var(--chart-corner);
  background: var(--chart-panel);
}

.reconstruction {
  flex: 1;
  display: grid;
  grid-template-columns:
    min(var(--m27-left-w, 284px), 30%)
    5px
    minmax(420px, 1fr)
    5px
    min(var(--m27-right-w, 380px), 36%);
  gap: var(--gap-layout, 8px);
  min-width: 0;
  min-height: 0;
  padding: var(--pad-shell, 8px);
  color: var(--text);
  --ts-anatomy-bg: var(--panel);
  --ts-anatomy-muted: var(--muted);
  --ts-anatomy-divider: var(--border);
  --ts-curves-bg: var(--panel);
  --ts-lane-bg: var(--selected);
  --ts-lane-border: var(--border);
  --ts-lane-title: var(--text);
  --ts-zero-line: var(--border);
  --ts-playhead: var(--danger);
  --ts-dot-stroke: var(--panel);
}

.reconstruction audio {
  display: none;
}

.m27-left-col,
.m27-center-col,
.m27-right-col,
.plot-panel {
  min-width: 0;
  min-height: 0;
}

.m27-left-col {
  display: flex;
  flex-direction: column;
}

.inspector-scroll {
  overflow: auto;
  min-height: 0;
  padding: 0 12px 10px;
}

.inspector-scroll section {
  padding: 10px 0;
  display: grid;
  gap: 7px;
  border-bottom: 1px solid var(--border);
}

.inspector-scroll section:last-child {
  border-bottom: 0;
}

.inspector-scroll h3 {
  font-size: 1rem;
  margin: 0;
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.reconstruction small,
.inspector-scroll p,
.timeline-footer {
  color: var(--muted);
  font-size: 0.875rem;
  font-weight: normal;
}

.inspector-scroll p {
  margin: 0;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.source-box {
  display: grid;
  gap: 8px;
  padding: 9px 10px;
  background: var(--selected);
  border: 1px dashed color-mix(in srgb, var(--accent) 42%, var(--border));
  border-radius: var(--r-ctrl);
}

.file-line,
.field-row,
.button-row,
.align-label-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.file-line {
  color: var(--accent);
  font-weight: 600;
  font-size: 0.958333rem;
}

.file-line span,
.reference-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.field-row,
.align-label-row {
  justify-content: space-between;
}

.align-label-row > span {
  font-size: 0.916667rem;
  font-weight: 600;
}

.button-row {
  flex-wrap: wrap;
}

.main-run-row {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 6px;
}

.status-line {
  color: var(--text) !important;
  font-size: 0.916667rem !important;
}

.align-editor {
  display: grid;
  gap: 6px;
}

.align-editor .inp {
  min-width: 0;
}

.align-editor textarea {
  display: block;
  box-sizing: border-box;
  width: 100%;
  resize: vertical;
}

.engine-select-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 6px;
}

.engine-select-field {
  display: grid;
  gap: 4px;
  min-width: 0;
  font-size: 0.86rem;
  font-weight: 600;
  color: var(--muted);
}

.engine-select-field :deep(.vc-sel),
.engine-select-field :deep(.voice-render-select) {
  width: 100%;
}

.speaker-select-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.speaker-select-grow {
  flex: 1 1 auto;
  min-width: 0;
}

.align-lang-select {
  min-width: 150px;
}

.handoff-primary {
  width: 100%;
  justify-content: center;
}

.handoff-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.handoff-grid .btn {
  justify-content: center;
}

.handoff-span-2 {
  grid-column: 1 / -1;
}

/* CENTER COLUMN */
.m27-center-col {
  display: flex;
  flex-direction: column;
  gap: var(--gap-layout, 8px);
  overflow: hidden;
}

.transport-bar {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 10px;
}

.transport-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px 8px;
  flex-wrap: wrap;
  max-width: 100%;
}

.transport-left,
.transport-right,
.transport-cuts,
.window-audition-group {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: none;
}

.transport-cuts {
  padding-left: 6px;
  border-left: 1px solid var(--border);
}

.timeline-mic-control {
  flex: none;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
}

.transport-bar .readout {
  font-size: 0.916667rem;
  white-space: nowrap;
}

.window-audition-group {
  padding-left: 0;
  border-left: 0;
}

.window-ms-select {
  width: auto;
}

.center-timeline-card {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.timeline-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.tl-head-left,
.tl-zoom-bar,
.head-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.zoom-badge {
  min-width: 34px;
  text-align: center;
  font-size: 0.916667rem;
}

.tl-span-text {
  font-size: 0.833333rem;
}

.center-empty-guide {
  flex: 1;
  min-height: 0;
  display: grid;
  place-items: center;
  padding: 24px;
  background: var(--panel);
}

.empty-guide-box {
  max-width: 440px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 10px;
  color: var(--muted);
}

.empty-guide-box h4 {
  margin: 0;
  font-size: 1.166667rem;
  color: var(--text);
}

.empty-guide-box p {
  margin: 0;
  font-size: 0.958333rem;
  line-height: 1.6;
}

.timeline-scroll-stack {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--panel);
}

.shared-hscroll-row {
  flex: none;
  display: grid;
  grid-template-columns: var(--m27-axis-w, 84px) minmax(0, 1fr);
  align-items: center;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--sidebar, var(--panel)) 60%, var(--panel));
}

.hscroll-axis-cell {
  padding: 2px 6px;
  font-size: 0.791667rem;
  border-right: 1px solid var(--border);
  white-space: nowrap;
}

input.m27-hscroll {
  height: 14px;
}

input.m27-hscroll::-webkit-slider-runnable-track {
  height: 10px;
  background: var(--border);
  box-shadow: none;
}

input.m27-hscroll::-webkit-slider-thumb {
  width: max(18px, var(--m27-thumb-width));
  height: 10px;
  margin-top: 0;
  border: 0;
  border-radius: 999px;
  background: var(--muted);
  box-shadow: none;
  transform: none;
}

input.m27-hscroll::-moz-range-track {
  height: 10px;
  border-radius: 999px;
  background: var(--border);
}

input.m27-hscroll::-moz-range-thumb {
  width: max(18px, var(--m27-thumb-width));
  height: 10px;
  border: 0;
  border-radius: 999px;
  background: var(--muted);
}

input.m27-hscroll:disabled {
  cursor: default;
}

.timeline-vertical-scroll {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  overflow-x: hidden;
}

.alignment-timeline {
  flex: none;
}

.aligned-curves-grid {
  flex: 1 0 auto;
  display: grid;
  grid-template-columns: var(--m27-axis-w, 84px) minmax(0, 1fr);
  min-width: 0;
}

.curves-axis-col {
  display: grid;
  grid-auto-rows: minmax(0, 1fr);
  border-right: 1px solid var(--border);
  background: color-mix(in srgb, var(--sidebar, var(--panel)) 72%, var(--panel));
}

.curve-axis-cell {
  box-sizing: border-box;
  padding: 2px 6px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  border-bottom: 1px solid var(--border);
  overflow: hidden;
}

.axis-top,
.axis-bot {
  font-size: 0.733333rem;
  color: var(--muted);
  text-align: right;
  line-height: 1.1;
  white-space: nowrap;
}

.axis-mid {
  display: flex;
  align-items: baseline;
  gap: 3px;
  line-height: 1.1;
  white-space: nowrap;
}

.axis-mid strong {
  font-size: 0.833333rem;
  color: var(--text);
}

.axis-mid small {
  font-size: 0.733333rem;
  color: var(--muted);
}

.curves-plot-col {
  position: relative;
  min-width: 0;
  cursor: ew-resize;
  touch-action: none;
}

.curves-plot-col canvas {
  display: block;
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.awaiting-reconstruct-strip {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 26px 16px;
  color: var(--muted);
  font-size: 0.958333rem;
}

.timeline-footer {
  flex: none;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  border-top: 1px solid var(--border);
}

/* RIGHT COLUMN: Dual Stacked Anatomy Viewports */
.m27-right-col {
  display: flex;
  flex-direction: column;
  gap: var(--gap-layout, 8px);
  overflow: hidden;
}

.plot-panel {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-height: 140px;
}

.plot-body {
  flex: 1;
  position: relative;
  min-width: 0;
  min-height: 0;
  background: var(--panel);
}

.plot-body > canvas,
.plot-body > svg {
  display: block;
  width: 100%;
  height: 100%;
}

.tract-host {
  background-color: var(--anatomy-bg, var(--panel));
}

/* Modals (T-04 & T-49) — extends shared .export-modal-mask / .export-modal-card */
.m27-dialog-card {
  width: min(460px, 100%);
}

.m27-modal-body {
  padding: 12px 14px;
  display: grid;
  gap: 10px;
  font-size: 1rem;
}

.m27-modal-body p {
  margin: 0;
  line-height: 1.55;
  font-size: 0.958333rem;
}

.m27-modal-foot {
  padding: 8px 14px;
  border-top: 1px solid var(--border);
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.assign-meta-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 9px;
  border-radius: var(--r-ctrl);
  background: var(--selected);
  font-size: 0.958333rem;
}

.modal-field {
  display: grid;
  gap: 5px;
  font-size: 0.958333rem;
  font-weight: 600;
}

.readonly-scheme-callout {
  display: grid;
  gap: 6px;
  padding: 8px 10px;
  border-radius: var(--r-ctrl);
  border: 1px dashed color-mix(in srgb, var(--accent) 48%, var(--border));
  background: color-mix(in srgb, var(--selected) 72%, transparent);
}

.readonly-scheme-callout .inp {
  flex: 1;
  min-width: 120px;
}

.quick-phone-chips {
  display: grid;
  gap: 5px;
}

.chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

/* Realtime vocal-tract reconstruction & live synthesis panel */
.live-rt-section {
  display: grid;
  gap: 7px;
  padding-top: 8px;
  border-top: 1px dashed var(--border);
}

.live-rt-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.live-rt-badge {
  font-size: 0.78rem;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: var(--r-pill);
  color: var(--on-accent);
  background: var(--danger);
}

.live-rt-options {
  display: grid;
  gap: 5px;
  padding: 6px 8px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--sidebar) 72%, var(--panel));
  border: 1px solid var(--border);
}

.live-rt-check {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 0.9rem;
  cursor: pointer;
  user-select: none;
}

.live-rt-check input[type='checkbox'] {
  accent-color: var(--accent);
  width: 14px;
  height: 14px;
  cursor: pointer;
}

.live-rt-delay {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 7px;
  font-size: 0.9rem;
}

.live-rt-voice-box {
  gap: 7px;
}

.live-rt-field {
  display: grid;
  gap: 4px;
  min-width: 0;
}

.live-rt-field-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
  font-size: 0.88rem;
  font-weight: 600;
}

.live-rt-field-head small {
  font-size: 0.76rem;
  font-weight: 400;
  white-space: nowrap;
}

.live-rt-desc {
  font-size: 0.78rem;
  line-height: 1.4;
}

.live-rt-action {
  width: 100%;
  justify-content: center;
}

.live-rt-telemetry {
  display: grid;
  gap: 4px;
  font-size: 0.82rem;
  line-height: 1.4;
}

.live-meter-track {
  height: 5px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--border) 75%, transparent);
  overflow: hidden;
}

.live-meter-fill {
  height: 100%;
  border-radius: var(--r-pill);
  background: linear-gradient(90deg, var(--teal), var(--accent), var(--warning));
  transition: width 80ms linear;
}

.live-rt-tip {
  font-size: 0.8rem;
  line-height: 1.45;
}

.live-rt-err {
  font-size: 0.82rem;
  color: var(--danger);
}

.live-monitor-stage {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
}

.live-monitor-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 7px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--border);
  background: color-mix(in srgb, var(--sidebar) 75%, var(--panel));
}

.live-monitor-chips {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 0.85rem;
}

.live-dot-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 700;
  color: var(--danger);
}

.live-dot-badge::before {
  content: '';
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
}

.live-monitor-flags {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}

.live-monitor-flags .tree-tag.active {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
  color: var(--accent);
}

.live-monitor-grid-wrap {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
}

.live-curves-grid .curve-axis-cell:last-child {
  border-bottom: 0;
}

.live-plot-col {
  cursor: default;
}
</style>
