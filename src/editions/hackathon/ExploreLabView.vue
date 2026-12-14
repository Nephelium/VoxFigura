<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import { defaultVtlTransport } from '@vocalcut/model-adapters';
import ModuleGuideButton from '@/components/guide/ModuleGuideButton.vue';
import { metricsFromVtlSnapshot } from '@/data/vtl-acoustic';
import { EXPLORE_SPLITTERS } from '@/data/splitter-layout';
import {
  DEFAULT_TRACT_EXTRAS,
  VTL_PARAM_META,
  cloneTractExtras,
  computeAnalyticalMetrics,
  defaultTractParams,
  tractRecordToArray19,
  useWorkbenchStore,
  type GlottisM27Params,
  type TractDelta,
  type TractParamName,
  type TractPoseExtras,
} from '@/stores/workbench';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import CompactSlider from '@/components/common/CompactSlider.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import SplitPane from '@/components/common/SplitPane.vue';
import VocalTractViewport from '@/components/common/VocalTractViewport.vue';
import TransferFunctionChart from '@/components/explore/TransferFunctionChart.vue';
import { splitIpaToPhonemes } from '@/components/research/research-utils';
import { sendTextToSynthesis } from '@/data/workspace-transfer';
import { normalizeSourceIpa, stripVoqsTagsForPreview } from './zhihu-content';
import { voiceRenderLabels } from '@/data/voice-renderer';
import { samplePair } from '@/components/phonetic-card/samples';
import { EXPLORE_CASES, EXPLORE_DEMO_NOTES, type ExploreCase, type ExplorePose } from './cases';
import type { KanshanExploreSnapshot } from './kanshan-ai';
import ExploreZhihuPanel from './ExploreZhihuPanel.vue';
import ExploreExport from './ExploreExport.vue';
import KanshanCompanion from './KanshanCompanion.vue';
import {
  RECORDED_TAKE_META,
  RECORDING_INITIAL_PREVIEW_SMP,
  RECORDING_LENGTH_SMP,
  useExploreAudio,
  type ExploreSide,
  type RecordingMethod,
  type SourceSoundState,
} from './use-explore-audio';
import * as session from './session';

const wb = useWorkbenchStore();
const store = { ...wb, ...session };

// Resizable 3-column layout
const layout = ref<HTMLElement | null>(null);
const leftSplitter = EXPLORE_SPLITTERS.left;
const rightSplitter = EXPLORE_SPLITTERS.right;
const gutterWidth = 6;
const leftWidth = ref<number>(leftSplitter.factoryDefault);
const rightWidth = ref<number>(rightSplitter.factoryDefault);
const defaultSideWidth = ref<number>(leftSplitter.factoryDefault);
let layoutObserver: ResizeObserver | undefined;

function updateDefaultSideWidth(width: number): void {
  if (width > 0) defaultSideWidth.value = Math.max(288, Math.round((width - 2 * gutterWidth) * 0.27));
}

// Child component refs
const zhihuPanelRef = ref<InstanceType<typeof ExploreZhihuPanel> | null>(null);
const kanshanRef = ref<InstanceType<typeof KanshanCompanion> | null>(null);

// Stage & comparison mode state
type CompareLayoutMode = 'side' | 'stack' | 'overlay';
type PlotDisplayMode = 'off' | 'spectrum' | 'area' | 'vowels';

const compareLayoutOptions: SelectOption[] = [
  { value: 'side', label: '左右对比' },
  { value: 'stack', label: '上下对比' },
  { value: 'overlay', label: '重叠对比' },
];
const plotDisplayOptions: SelectOption[] = [
  { value: 'off', label: '隐藏' },
  { value: 'spectrum', label: 'H(f) 共振谱' },
  { value: 'area', label: 'A(x) 面积函数' },
  { value: 'vowels', label: 'F1–F2 元音图' },
];
const voiceSourceOptions: SelectOption[] = [
  { value: 'neural', label: voiceRenderLabels.neural },
  { value: 'physical', label: voiceRenderLabels.physical },
];
const recordingMethodOptions = [
  { value: 'neural', label: '神经重建', badge: 'Vox2Tract-Lite' },
  { value: 'physical', label: '物理重建', badge: 'VTL 2.4' },
] as const;
const topicOptions = EXPLORE_CASES.map((item, index) => ({
  value: index,
  label: item.id === 'swan' ? '算 / swan' : item.chip,
}));

const compareLayout = ref<CompareLayoutMode>('side');
const overlayListenSide = ref<ExploreSide>('A');
const overlayShowHead = ref(true);
const sideCamera = ref<{ zoom: number; pan: [number, number] }>({ zoom: 1.28, pan: [0.55, -1.55] });
const stackCamera = ref<{ zoom: number; pan: [number, number] }>({ zoom: 1.48, pan: [0.72, -1.95] });
const overlayCamera = ref<{ zoom: number; pan: [number, number] }>({ zoom: 1.32, pan: [0.56, -1.58] });

const activeCaseIndex = ref(0);
const plotDisplayMode = ref<PlotDisplayMode>('off');
const showTfPlot = computed(() => plotDisplayMode.value !== 'off');
const plotMetric = computed<'spectrum' | 'area' | 'vowels'>(() =>
  plotDisplayMode.value === 'off' ? 'spectrum' : plotDisplayMode.value,
);

const morphPct = ref(0);
const poseA = ref<Record<TractParamName, number>>(defaultTractParams());
const poseB = ref<Record<TractParamName, number>>(defaultTractParams());
const extrasA = ref<TractPoseExtras>(cloneTractExtras(DEFAULT_TRACT_EXTRAS));
const extrasB = ref<TractPoseExtras>(cloneTractExtras(DEFAULT_TRACT_EXTRAS));

// Source IPA & contrast state synced with ExploreZhihuPanel
const selectedSourceIpa = ref('');
const sourceSound = ref<SourceSoundState | null>(null);
const contrastIpa = ref('');
const sourceDurationScale = ref(1);

const activeCase = computed<ExploreCase>(() => EXPLORE_CASES[activeCaseIndex.value] ?? EXPLORE_CASES[0]);
const showRecordings = computed(() => activeCase.value.id === 'swan' && !sourceSound.value);
const showPhonationDemo = computed(() => activeCase.value.id === 'creaky' && !sourceSound.value);
const showVoqsSlider = computed(() => activeCase.value.id === 'voqs' && !sourceSound.value);
const referenceSamples = computed(() => samplePair(activeCase.value.id));
const sourceReference = computed(() => (sourceSound.value ? '' : referenceSamples.value.a));
const contrastLabel = computed(() => (contrastIpa.value ? '[' + contrastIpa.value + ']' : activeCase.value.labelB));

const activeSpeaker = computed(() => wb.project.value.voices[wb.activeVoiceId.value]?.speaker ?? 'JD2');
const activeSpeakerBadge = computed(() => {
  if (showRecordings.value) {
    return audio.recordingMethod.value === 'physical' ? 'JD2 · VTL 2.4' : 'JD2 · Vox2Tract-Lite';
  }
  return `${activeSpeaker.value} · 33D (M33)`;
});

let demoRafId: number | null = null;
let compareFetchSeq = 0;
let compareAbort: AbortController | null = null;
let morphPoseTimer: number | null = null;
let compareDragSyncTimer: number | null = null;
let labDisposed = false;
let viewActive = true;
let playListenerAttached = false;

function extractTractFromExplorePose(ep: ExplorePose): Record<TractParamName, number> {
  const def = defaultTractParams();
  return {
    ...def,
    HX: ep.HX,
    HY: ep.HY,
    JX: ep.JX,
    JA: ep.JA,
    LP: ep.LP,
    LD: ep.LD,
    VS: ep.VS,
    VO: ep.VO,
    TCX: ep.TCX,
    TCY: ep.TCY,
    TTX: ep.TTX,
    TTY: ep.TTY,
    TBX: ep.TBX,
    TBY: ep.TBY,
    TRX: ep.TRX ?? def.TRX,
    TRY: ep.TRY ?? def.TRY,
    TS1: ep.TS1,
    TS2: ep.TS2,
    TS3: ep.TS3,
  };
}

function extractGlottisFromExplorePose(ep: ExplorePose): GlottisM27Params {
  return {
    f0_hz: ep.F0,
    pr_pa: ep.PR,
    xb_cm: ep.XB,
    xt_cm: ep.XT,
    ca_cm2: ep.CA,
    lag_rad: ep.LAG,
    ra: ep.RA,
    ps: ep.PS,
    fl: ep.FL,
    shim: ep.SHIM,
  };
}

function lerpGlottis(a: GlottisM27Params, b: GlottisM27Params, alpha: number): GlottisM27Params {
  const mix = (x: number, y: number) => Number((x + (y - x) * alpha).toFixed(4));
  return {
    f0_hz: Number((a.f0_hz + (b.f0_hz - a.f0_hz) * alpha).toFixed(1)),
    pr_pa: Math.round(a.pr_pa + (b.pr_pa - a.pr_pa) * alpha),
    xb_cm: mix(a.xb_cm, b.xb_cm),
    xt_cm: mix(a.xt_cm, b.xt_cm),
    ca_cm2: mix(a.ca_cm2, b.ca_cm2),
    lag_rad: mix(a.lag_rad, b.lag_rad),
    ra: mix(a.ra, b.ra),
    ps: mix(a.ps, b.ps),
    fl: Math.round(a.fl + (b.fl - a.fl) * alpha),
    shim: Math.round(a.shim + (b.shim - a.shim) * alpha),
  };
}

async function fetchSingleCompareState(
  params: Record<TractParamName, number>,
  extras: TractPoseExtras,
  signal?: AbortSignal,
): Promise<Record<string, unknown> | null> {
  if (wb.engineStatus.value === 'prewarm-fallback' || labDisposed) return null;
  const res = await defaultVtlTransport.requestPoseRaw(
    {
      speaker: activeSpeaker.value,
      section_count: 65,
      params: tractRecordToArray19(params),
      lip_width: extras.lip_width,
      larynx_height: extras.larynx_height,
      manual_root: extras.manual_root,
      tongue_shape: [...extras.tongue_shape],
      lip_shape: [...extras.lip_shape],
    },
    { signal, timeoutMs: 8000 },
  );
  if (!res.ok) return null;
  const json = res.value;
  return (json.state as Record<string, unknown>) ?? json;
}

async function syncCompareStatesToStore(): Promise<void> {
  if (labDisposed) return;
  const seq = ++compareFetchSeq;
  compareAbort?.abort();
  compareAbort = new AbortController();
  const { signal } = compareAbort;
  session.exploreComparePoseA.value = { ...poseA.value };
  session.exploreComparePoseB.value = { ...poseB.value };
  session.exploreCompareExtrasA.value = cloneTractExtras(extrasA.value);
  session.exploreCompareExtrasB.value = cloneTractExtras(extrasB.value);
  if ((wb.engineStatus.value !== 'python-vtl' && wb.engineStatus.value !== 'wasm-vtl') || showRecordings.value) return;
  const [stA, stB] = await Promise.all([
    fetchSingleCompareState(poseA.value, extrasA.value, signal),
    fetchSingleCompareState(poseB.value, extrasB.value, signal),
  ]);
  if (labDisposed || seq !== compareFetchSeq) return;
  if (stA) {
    session.exploreCompareStateA.value = stA;
    if (morphPct.value === 0) {
      wb.currentTractState.value = stA;
      wb.currentMetrics.value = metricsFromVtlSnapshot(stA, computeAnalyticalMetrics(poseA.value));
    }
  }
  if (stB) {
    session.exploreCompareStateB.value = stB;
    if (morphPct.value === 100) {
      wb.currentTractState.value = stB;
      wb.currentMetrics.value = metricsFromVtlSnapshot(stB, computeAnalyticalMetrics(poseB.value));
    }
  }
}

function scheduleMorphPoseSolve(next: Record<TractParamName, number>, nextEx: TractPoseExtras, immediate = false): void {
  if (morphPoseTimer !== null) {
    window.clearTimeout(morphPoseTimer);
    morphPoseTimer = null;
  }
  if (immediate) {
    void wb.requestVtlPose(next, undefined, nextEx);
    return;
  }
  morphPoseTimer = window.setTimeout(() => {
    morphPoseTimer = null;
    if (!labDisposed) void wb.requestVtlPose(wb.currentTractParams.value, undefined, wb.currentTractExtras.value);
  }, 45);
}

function applyMorph(pct: number, immediate = false): void {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  morphPct.value = clamped;
  session.exploreMorphPct.value = clamped;
  const alpha = clamped / 100;
  const next = { ...defaultTractParams() };
  for (const m of VTL_PARAM_META) {
    const a = poseA.value[m.key];
    const b = poseB.value[m.key];
    next[m.key] = Number((a + (b - a) * alpha).toFixed(3));
  }
  const nextEx = cloneTractExtras({
    lip_width: extrasA.value.lip_width + (extrasB.value.lip_width - extrasA.value.lip_width) * alpha,
    larynx_height: extrasA.value.larynx_height + (extrasB.value.larynx_height - extrasA.value.larynx_height) * alpha,
    manual_root: alpha < 0.5 ? extrasA.value.manual_root : extrasB.value.manual_root,
    tongue_shape: [0, 1, 2, 3].map(
      (i) => extrasA.value.tongue_shape[i] + (extrasB.value.tongue_shape[i] - extrasA.value.tongue_shape[i]) * alpha,
    ) as [number, number, number, number],
    lip_shape: [0, 1, 2, 3].map(
      (i) => extrasA.value.lip_shape[i] + (extrasB.value.lip_shape[i] - extrasA.value.lip_shape[i]) * alpha,
    ) as [number, number, number, number],
  });
  wb.currentTractParams.value = next;
  wb.currentTractExtras.value = nextEx;
  if (!sourceSound.value && !contrastIpa.value) {
    wb.currentGlottisParams.value = lerpGlottis(
      extractGlottisFromExplorePose(activeCase.value.poseA),
      extractGlottisFromExplorePose(activeCase.value.poseB),
      alpha,
    );
  }
  wb.currentMetrics.value = computeAnalyticalMetrics(next);
  scheduleMorphPoseSolve(next, nextEx, immediate || clamped === 0 || clamped === 100);
}

const audio = useExploreAudio({
  wb,
  activeCase,
  showRecordings,
  showPhonationDemo,
  referenceSamples,
  sourceSound,
  contrastIpa,
  sourceDurationScale,
  overlayListenSide,
  poseA,
  poseB,
  extrasA,
  extrasB,
  applyMorph: (pct) => applyMorph(pct, true),
  syncCompareStatesToStore,
  extractGlottisFromExplorePose,
});

const displayPoseA = computed(() => (audio.animatedSide.value === 'A' && audio.animatedPose.value) || poseA.value);
const displayPoseB = computed(() => (audio.animatedSide.value === 'B' && audio.animatedPose.value) || poseB.value);
const isMorphVisualActive = computed(
  () => !showRecordings.value && session.exploreMode.value === 'compare' && morphPct.value > 0 && morphPct.value < 100,
);

const recordingProgressPct = computed(() =>
  Math.round((audio.recordingPositionSmp.value / RECORDING_LENGTH_SMP) * 100),
);

function recordingViewport(side: ExploreSide) {
  if (!showRecordings.value) return {};
  const track = audio.recordingTracks.value?.[side];
  if (!track) {
    return {
      referenceSample: side === 'A' ? referenceSamples.value.a : referenceSamples.value.b,
      referenceTimeSec: audio.recordingTimeSec(side),
      referenceOnly: true,
      interactive: false,
    };
  }
  return {
    referenceSample: '',
    referenceOnly: true,
    referenceAnimation: track.animation,
    referenceAnimationTitle: RECORDED_TAKE_META[side].title,
    referenceAnimationBadge:
      audio.recordingMethod.value === 'physical' ? 'JD2 · VTL 2.4 物理拟合' : 'JD2 · Vox2Tract-Lite',
    referenceTimeSec: audio.recordingTimeSec(side),
    interactive: false,
  };
}

function recordingMetrics(side: ExploreSide) {
  const fallback = computeAnalyticalMetrics(side === 'A' ? poseA.value : poseB.value);
  const track = audio.recordingTracks.value?.[side];
  if (!track) return fallback;
  const { animation, acoustics } = track;
  const index = Math.max(0, Math.min(acoustics.frames.length - 1, Math.round(audio.recordingTimeSec(side) * animation.fps)));
  return metricsFromVtlSnapshot({ ...acoustics.frames[index], frequency_hz: acoustics.frequency_hz }, fallback);
}

function metricsFromStateOrFallback(state: Record<string, unknown> | null, params: Record<TractParamName, number>) {
  const fallback = computeAnalyticalMetrics(params);
  return state ? metricsFromVtlSnapshot(state, fallback) : fallback;
}

const metricsA = computed(() =>
  showRecordings.value ? recordingMetrics('A') : metricsFromStateOrFallback(session.exploreCompareStateA.value, poseA.value),
);
const metricsB = computed(() =>
  showRecordings.value ? recordingMetrics('B') : metricsFromStateOrFallback(session.exploreCompareStateB.value, poseB.value),
);
const metricsCur = computed(() => {
  if (showRecordings.value) return overlayListenSide.value === 'A' ? metricsA.value : metricsB.value;
  return wb.currentMetrics.value.source === 'vtl-engine'
    ? wb.currentMetrics.value
    : computeAnalyticalMetrics(wb.currentTractParams.value);
});

const diffOrgans = computed<string[]>(() => {
  const out: string[] = [];
  if (Math.abs(poseA.value.LP - poseB.value.LP) > 0.22 || Math.abs(poseA.value.LD - poseB.value.LD) > 0.22) {
    out.push('lips');
  }
  if (Math.abs(poseA.value.TCX - poseB.value.TCX) > 0.5 || Math.abs(poseA.value.TCY - poseB.value.TCY) > 0.35) {
    out.push('tongue_body');
  }
  if (Math.abs(poseA.value.VO - poseB.value.VO) > 0.2) {
    out.push('velum');
  }
  return out;
});

function selectExploreCase(idx: number): void {
  audio.stopPhonation();
  if (demoRafId !== null) {
    cancelAnimationFrame(demoRafId);
    demoRafId = null;
  }
  selectedSourceIpa.value = '';
  session.exploreSourceAudio.value = null;
  session.exploreContrastAudio.value = null;
  contrastIpa.value = '';
  sourceSound.value = null;
  session.exploreUsesSourcePose.value = false;
  activeCaseIndex.value = idx;
  const c = EXPLORE_CASES[idx] ?? EXPLORE_CASES[0];
  audio.resetRecordingPreview();
  overlayListenSide.value = 'A';
  if (c.id === 'swan' || c.id === 'creaky') {
    session.exploreMode.value = 'compare';
    compareLayout.value = c.id === 'swan' ? 'overlay' : 'side';
  }
  poseA.value = extractTractFromExplorePose(c.poseA);
  poseB.value = extractTractFromExplorePose(c.poseB);
  extrasA.value = cloneTractExtras(c.extrasA);
  extrasB.value = cloneTractExtras(c.extrasB);
  morphPct.value = 0;

  session.exploreActiveCaseId.value = c.id;
  session.exploreWordLabel.value = c.word;
  session.exploreIpaLabel.value = c.ipaA ?? c.ipa;
  session.exploreCompareLabelB.value = c.labelB;
  session.exploreCompareIpaB.value = c.ipaB ?? c.ipa;
  session.exploreMorphPct.value = 0;
  session.exploreKanshanText.value = c.kanshanTip;
  session.exploreKanshanMood.value = 'greet';

  wb.currentTractParams.value = { ...poseA.value };
  wb.currentTractExtras.value = cloneTractExtras(extrasA.value);
  wb.currentGlottisParams.value = extractGlottisFromExplorePose(c.poseA);
  wb.currentMetrics.value = computeAnalyticalMetrics(poseA.value);
  session.exploreCompareStateA.value = null;
  session.exploreCompareStateB.value = null;

  if (c.id === 'swan') {
    void audio.ensureRecordingTracks(audio.recordingMethod.value);
  } else {
    void syncCompareStatesToStore();
  }
}

async function selectSourceSoundA(ipa: string, label: string): Promise<void> {
  const phones = splitIpaToPhonemes(normalizeSourceIpa(stripVoqsTagsForPreview(ipa)));
  if (!phones.length) return;
  const sound: SourceSoundState = { ipa, phones };
  session.exploreSourceAudio.value = null;
  overlayListenSide.value = 'A';
  sourceSound.value = sound;
  session.exploreUsesSourcePose.value = true;
  selectedSourceIpa.value = ipa;
  session.exploreMode.value = contrastIpa.value ? 'compare' : 'single';
  session.exploreWordLabel.value = label;
  session.exploreIpaLabel.value = `[${ipa}]`;
  morphPct.value = 0;
  session.exploreMorphPct.value = 0;
  wb.currentTractState.value = null;
  session.exploreCompareStateA.value = null;
  await audio.auditionSource(sound, true, 'A');
}

async function selectSourceSoundB(ipa: string, _label: string): Promise<void> {
  const phones = splitIpaToPhonemes(normalizeSourceIpa(stripVoqsTagsForPreview(ipa)));
  if (!phones.length) return;
  await audio.auditionSource({ ipa, phones }, true, 'B');
}

function pinContrast(): void {
  if (!sourceSound.value || !session.exploreSourceAudio.value) return;
  contrastIpa.value = sourceSound.value.ipa;
  session.exploreContrastAudio.value = session.exploreSourceAudio.value;
  audio.contrastAudioScale.value = audio.sourceAudioScale.value;
  audio.contrastAudioCacheKey.value = audio.sourceAudioCacheKey.value;
  poseB.value = { ...poseA.value };
  extrasB.value = cloneTractExtras(extrasA.value);
  session.exploreCompareLabelB.value = '原文音 B';
  session.exploreCompareIpaB.value = '[' + contrastIpa.value + ']';
  session.exploreMode.value = 'compare';
  overlayListenSide.value = 'A';
  void syncCompareStatesToStore();
}

function clearContrast(): void {
  audio.stopPhonation();
  contrastIpa.value = '';
  session.exploreContrastAudio.value = null;
  session.exploreMode.value = 'single';
  overlayListenSide.value = 'A';
  const c = activeCase.value;
  poseB.value = extractTractFromExplorePose(c.poseB);
  extrasB.value = cloneTractExtras(c.extrasB);
  session.exploreCompareIpaB.value = c.ipaB ?? c.ipa;
  session.exploreCompareLabelB.value = c.labelB;
  applyMorph(0, true);
  void syncCompareStatesToStore();
}

function onSourceCleared(): void {
  if (sourceSound.value) selectExploreCase(activeCaseIndex.value);
}

function onViewportDrag(delta: TractDelta): void {
  wb.currentTractParams.value = { ...wb.currentTractParams.value, ...delta };
  if (wb.currentMetrics.value.source !== 'vtl-engine') {
    wb.currentMetrics.value = computeAnalyticalMetrics(wb.currentTractParams.value);
  }
}

function onViewportDragEnd(delta: TractDelta): void {
  wb.executeCommand({
    type: 'artic.set_pose',
    label: '声道画布拖拽构音',
    payload: { params: delta },
  });
  void wb.requestVtlPose(delta);
}

function scheduleCompareDragSync(): void {
  if (compareDragSyncTimer !== null) return;
  compareDragSyncTimer = window.setTimeout(() => {
    compareDragSyncTimer = null;
    if (!labDisposed) void syncCompareStatesToStore();
  }, 60);
}

function onComparePoseUpdate(side: ExploreSide, delta: TractDelta): void {
  if (side === 'A') {
    poseA.value = { ...poseA.value, ...delta };
    session.exploreComparePoseA.value = { ...poseA.value };
  } else {
    poseB.value = { ...poseB.value, ...delta };
    session.exploreComparePoseB.value = { ...poseB.value };
  }
  applyMorph(morphPct.value, false);
  scheduleCompareDragSync();
}

function onComparePoseDragEnd(side: ExploreSide, delta: TractDelta): void {
  if (compareDragSyncTimer !== null) {
    window.clearTimeout(compareDragSyncTimer);
    compareDragSyncTimer = null;
  }
  wb.executeCommand({
    type: 'artic.set_pose',
    label: `双音对比拖拽音 ${side} 构音`,
    payload: { params: delta },
  });
  applyMorph(morphPct.value, true);
  void syncCompareStatesToStore();
}

function onCompareExtrasUpdate(side: ExploreSide, nextEx: TractPoseExtras): void {
  if (side === 'A') {
    extrasA.value = cloneTractExtras(nextEx);
    session.exploreCompareExtrasA.value = cloneTractExtras(nextEx);
  } else {
    extrasB.value = cloneTractExtras(nextEx);
    session.exploreCompareExtrasB.value = cloneTractExtras(nextEx);
  }
}

function onVoqsVoInput(val: number): void {
  const next = { ...wb.currentTractParams.value, VO: val };
  wb.currentTractParams.value = next;
  if (session.exploreMode.value === 'compare') {
    if (overlayListenSide.value === 'A') {
      poseA.value = { ...poseA.value, VO: val };
      session.exploreComparePoseA.value = { ...poseA.value };
    } else {
      poseB.value = { ...poseB.value, VO: val };
      session.exploreComparePoseB.value = { ...poseB.value };
    }
    scheduleCompareDragSync();
  }
  wb.currentMetrics.value = computeAnalyticalMetrics(next);
  scheduleMorphPoseSolve(next, wb.currentTractExtras.value, false);
}

function onVoqsVoCommit(val: number): void {
  wb.executeCommand({
    type: 'artic.set_pose',
    label: 'VoQS 鼻化度 VO 调节',
    payload: { params: { VO: val } },
  });
  void wb.requestVtlPose({ VO: val });
  if (session.exploreMode.value === 'compare') void syncCompareStatesToStore();
}

function selectOverlayListenSide(side: ExploreSide, playOnce = true): void {
  overlayListenSide.value = side;
  if (showRecordings.value) return;
  const rawCasePose = side === 'A' ? activeCase.value.poseA : activeCase.value.poseB;
  if (!(side === 'A' ? sourceSound.value : contrastIpa.value)) {
    wb.currentGlottisParams.value = extractGlottisFromExplorePose(rawCasePose);
  }
  applyMorph(side === 'A' ? 0 : 100, true);
  if (audio.phonation.value === 'loop') {
    audio.scheduleLoopUpdate();
  } else if (playOnce) {
    void audio.auditionSide(side);
  }
}

function runMorphDemoAnimation(): void {
  if (demoRafId !== null) cancelAnimationFrame(demoRafId);
  session.exploreMode.value = 'compare';
  compareLayout.value = 'overlay';
  if (plotDisplayMode.value === 'off') plotDisplayMode.value = 'spectrum';
  session.exploreKanshanMood.value = 'dribble';
  session.exploreKanshanText.value = '正在连续演示音 A → 音 B 构音过渡，请观察重叠声道形变与共振峰位移。';
  const start = performance.now();
  const duration = 2200;
  const tick = (now: number) => {
    const u = Math.min(1, (now - start) / duration);
    applyMorph(Math.round(u * 100), u >= 1);
    if (u < 1) {
      demoRafId = requestAnimationFrame(tick);
    } else {
      demoRafId = null;
      void audio.auditionCurrent();
    }
  };
  demoRafId = requestAnimationFrame(tick);
}

function sendToResearchWorkbench(): void {
  audio.stopPhonation();
  if (!showRecordings.value) {
    const activeParams =
      session.exploreMode.value === 'compare' && morphPct.value === 0
        ? poseA.value
        : session.exploreMode.value === 'compare' && morphPct.value === 100
          ? poseB.value
          : wb.currentTractParams.value;
    const activeExtras =
      session.exploreMode.value === 'compare' && morphPct.value === 0
        ? extrasA.value
        : session.exploreMode.value === 'compare' && morphPct.value === 100
          ? extrasB.value
          : wb.currentTractExtras.value;
    wb.currentTractParams.value = { ...activeParams };
    wb.currentTractExtras.value = cloneTractExtras(activeExtras);
    void wb.requestVtlPose(activeParams, undefined, activeExtras);
  }
  if (sourceSound.value?.ipa) {
    const targetIpa =
      session.exploreMode.value === 'compare' && contrastIpa.value
        ? `[${sourceSound.value.ipa}] [${contrastIpa.value}]`
        : `[${sourceSound.value.ipa}]`;
    void navigator.clipboard?.writeText(targetIpa).catch(() => undefined);
    sendTextToSynthesis({ text: targetIpa, autoCompile: true, label: targetIpa });
    wb.pushToast(`已将音标 ${targetIpa} 带入语音合成工作台`, 'success', 2800);
  } else {
    wb.researchTab.value = 'mixer';
    wb.setWorkspace('research');
    wb.pushToast('已将当前声道与声门参数带入科研工作台 · 发声调音台', 'info', 2600);
  }
}

function buildKanshanSnapshot(): KanshanExploreSnapshot {
  const activeClip = wb.project.value.clips[wb.activeClipId.value];
  const isCompare = session.exploreMode.value === 'compare';
  const readerCtx = zhihuPanelRef.value?.getReaderContext();
  return {
    mode: showRecordings.value && isCompare ? 'recordings' : session.exploreMode.value,
    compareLayout: compareLayout.value,
    overlayFocusSide: overlayListenSide.value,
    wordLabel: sourceSound.value ? '原文发音' : session.exploreWordLabel.value || activeCase.value.word,
    ipaLabel: session.exploreIpaLabel.value || activeCase.value.ipa,
    compareLabelB: session.exploreCompareLabelB.value || activeCase.value.labelB,
    compareIpaB: session.exploreCompareIpaB.value || activeCase.value.ipaB || '',
    morphPct: showRecordings.value ? recordingProgressPct.value : morphPct.value,
    metricsA: {
      amin_cm2: (isCompare ? metricsA.value : metricsCur.value).amin_cm2,
      f1_hz: (isCompare ? metricsA.value : metricsCur.value).f1_hz,
      f2_hz: (isCompare ? metricsA.value : metricsCur.value).f2_hz,
      f3_hz: (isCompare ? metricsA.value : metricsCur.value).f3_hz,
    },
    metricsB: isCompare
      ? {
          amin_cm2: metricsB.value.amin_cm2,
          f1_hz: metricsB.value.f1_hz,
          f2_hz: metricsB.value.f2_hz,
          f3_hz: metricsB.value.f3_hz,
        }
      : null,
    tractParams: showRecordings.value ? null : { ...wb.currentTractParams.value },
    glottisParams: showRecordings.value ? null : { ...wb.currentGlottisParams.value },
    activeZhihuTitle: readerCtx?.title || activeCase.value.question,
    activeZhihuUrl: readerCtx?.url || activeCase.value.url,
    activeZhihuExcerpt: (readerCtx?.excerpt || (EXPLORE_DEMO_NOTES[activeCase.value.id] ?? []).join('\n')).slice(0, 1600),
    activeProjectLyrics: activeClip?.source?.lyrics ?? '',
    activeProjectIpa: activeClip
      ? activeClip.syllable_order
          .flatMap((sid) => activeClip.syllables[sid]?.ipa ?? [])
          .filter(Boolean)
          .join(' ')
      : '',
  };
}

async function onKanshanAction(action: 'demo' | 'compare' | 'auditionAb' | 'reset'): Promise<void> {
  if (showRecordings.value && action !== 'reset') {
    if (action === 'compare') {
      session.exploreMode.value = 'compare';
      compareLayout.value = 'overlay';
    } else if (action === 'auditionAb') {
      session.exploreMode.value = 'compare';
      await audio.auditionRecordingsAlternate();
    } else {
      await audio.auditionCurrent();
    }
    return;
  }
  if (action === 'demo') {
    runMorphDemoAnimation();
  } else if (action === 'compare') {
    session.exploreMode.value = session.exploreMode.value === 'single' ? 'compare' : 'single';
    session.exploreKanshanText.value =
      session.exploreMode.value === 'compare'
        ? '已切换双音对照，支持左右、上下与双头重叠对比。'
        : '已切回单音沉浸探索。';
  } else if (action === 'auditionAb') {
    session.exploreKanshanText.value = '正在顺序试听音 A 与音 B 对照音频…';
    await audio.auditionSequentialAb();
  } else if (action === 'reset') {
    selectExploreCase(activeCaseIndex.value);
    wb.pushToast('已重置当前案例构型至初始状态', 'info', 2000);
  }
}

watch(
  () => [wb.engineStatus.value, session.exploreMode.value] as const,
  ([status]) => {
    if ((status === 'python-vtl' || status === 'wasm-vtl') && !showRecordings.value) {
      void syncCompareStatesToStore();
    }
  },
);

function onExplorePlayShortcut(): void {
  if (!viewActive || labDisposed || wb.activeWorkspace.value !== 'explore') return;
  void audio.auditionCurrent('once');
}

function attachExplorePlayListener(): void {
  if (playListenerAttached || typeof window === 'undefined') return;
  window.addEventListener('vocalcut:explore-play', onExplorePlayShortcut);
  playListenerAttached = true;
}

function detachExplorePlayListener(): void {
  if (!playListenerAttached || typeof window === 'undefined') return;
  window.removeEventListener('vocalcut:explore-play', onExplorePlayShortcut);
  playListenerAttached = false;
}

onMounted(() => {
  viewActive = true;
  attachExplorePlayListener();
  if (layout.value) {
    updateDefaultSideWidth(layout.value.clientWidth);
    layoutObserver = new ResizeObserver(([entry]) => updateDefaultSideWidth(entry.contentRect.width));
    layoutObserver.observe(layout.value);
  }
  audio.initRecordingPreference();
  selectExploreCase(0);
  void audio.warmDefaultVoice();
});

onActivated(() => {
  viewActive = true;
  attachExplorePlayListener();
});

onDeactivated(() => {
  viewActive = false;
  detachExplorePlayListener();
  audio.stopPhonation();
  if (demoRafId !== null) {
    cancelAnimationFrame(demoRafId);
    demoRafId = null;
  }
});

onBeforeUnmount(() => {
  viewActive = false;
  detachExplorePlayListener();
  layoutObserver?.disconnect();
  labDisposed = true;
  compareFetchSeq++;
  compareAbort?.abort();
  if (morphPoseTimer !== null) window.clearTimeout(morphPoseTimer);
  if (compareDragSyncTimer !== null) window.clearTimeout(compareDragSyncTimer);
  if (demoRafId !== null) cancelAnimationFrame(demoRafId);
  audio.dispose();
});
</script>

<template>
  <main class="ws-main">
    <div
      ref="layout"
      class="exp-layout"
      :style="{
        gridTemplateColumns: `${leftWidth}px ${gutterWidth}px minmax(340px, 1fr) ${gutterWidth}px ${rightWidth}px`,
      }"
    >
      <!-- LEFT COLUMN: ZHIHU SEARCH, HOT LIST, PREFERENCES, READER & ANNOTATIONS -->
      <ExploreZhihuPanel
        ref="zhihuPanelRef"
        :selected-source-ipa="selectedSourceIpa"
        :contrast-ipa="contrastIpa"
        :source-duration-scale="sourceDurationScale"
        :has-source-audio="Boolean(session.exploreSourceAudio.value)"
        :same-contrast-audio="Boolean(session.exploreSourceAudio.value && session.exploreSourceAudio.value === session.exploreContrastAudio.value)"
        @update:source-duration-scale="sourceDurationScale = $event"
        @select-sound-a="selectSourceSoundA"
        @select-sound-b="selectSourceSoundB"
        @audition-side="selectOverlayListenSide"
        @pin-contrast="pinContrast"
        @clear-contrast="clearContrast"
        @source-cleared="onSourceCleared"
        @ask-kanshan="kanshanRef?.ask($event)"
      />

      <SplitPane
        v-model="leftWidth"
        direction="vertical"
        :min="leftSplitter.min"
        :max="leftSplitter.max"
        :responsive-default="defaultSideWidth"
        :storage-key="leftSplitter.storageKey"
      />

      <!-- CENTER COLUMN: HERO SINGLE / COMPARE VOCAL TRACT STAGE -->
      <section class="panel stage-hero-wrap" data-tour="explore-stage">
        <div class="p-head stage-hero-head">
          <div class="hero-phonetic">
            <CustomSelect
              class="hero-topic"
              trigger-label="主题"
              :model-value="sourceSound ? 'source' : activeCaseIndex"
              :options="topicOptions"
              :placeholder="sourceSound?.phones.length === 1 ? '原文单音' : '原文音串'"
              @update:model-value="selectExploreCase(Number($event))"
            />
            <CustomSelect
              v-if="showRecordings && audio.hasBundledRecordingTracks"
              class="hero-method"
              trigger-label="算法"
              aria-label="重建算法"
              :aria-busy="audio.loadingRecordingTracks.value"
              :title="audio.recordingMethod.value === 'physical' ? 'VTL 2.4 声学拟合' : 'Vox2Tract-Lite 录音声道重建'"
              :model-value="audio.recordingMethod.value"
              :options="recordingMethodOptions"
              @update:model-value="(value) => audio.setRecordingMethod(value as RecordingMethod)"
            />
            <span v-else class="hero-ipa">{{ sourceSound ? store.exploreIpaLabel.value : activeCase.ipa }}</span>
            <span v-if="sourceSound" class="hero-sub">
              {{ sourceSound.preview ? '构型预览 [' + sourceSound.preview + ']' : '暂无构型预览' }}
            </span>
            <span v-else-if="!showRecordings" class="hero-sub">
              {{
                showPhonationDemo
                  ? 'VTL 2.4 · 固定 [a] 构型'
                  : store.engineStatus.value === 'python-vtl' || store.engineStatus.value === 'wasm-vtl'
                    ? 'VTL 2.4 实时物理求解'
                    : 'VTL 预渲染参考构型'
              }}
            </span>
          </div>

          <div class="hero-top-ctrls">
            <CustomSelect
              trigger-label="声学图"
              aria-label="声学图显示模式"
              :model-value="plotDisplayMode"
              :options="plotDisplayOptions"
              @update:model-value="(v) => (plotDisplayMode = v as PlotDisplayMode)"
            />
            <CustomSelect
              v-if="store.exploreMode.value === 'compare'"
              aria-label="双音对比排列方式"
              :model-value="compareLayout"
              :options="compareLayoutOptions"
              @update:model-value="(value) => (compareLayout = value as CompareLayoutMode)"
            />
            <div class="seg control-seg">
              <button
                type="button"
                :class="{ active: store.exploreMode.value === 'single' }"
                @click="store.exploreMode.value = 'single'"
              >
                单音探索
              </button>
              <button
                type="button"
                :class="{ active: store.exploreMode.value === 'compare' }"
                @click="store.exploreMode.value = 'compare'"
              >
                双音对比
              </button>
            </div>
            <button
              type="button"
              class="btn sm"
              title="将当前声道构型或原文音标带入科研工作台继续精调"
              @click="sendToResearchWorkbench"
            >
              <span>带入工作台</span>
              <IconSvg name="arrow-right" :size="11" />
            </button>
          </div>
        </div>

        <!-- Single-Mode Recording Side Selector so user always knows & controls 算 vs swan -->
        <div v-if="store.exploreMode.value === 'single' && showRecordings" class="single-recording-bar">
          <div class="seg control-seg sm" role="group" aria-label="单音实录切换">
            <button
              type="button"
              :class="{ active: overlayListenSide === 'A' }"
              @click="overlayListenSide = 'A'"
            >
              算 [swan⁵¹] · 普通话原音
            </button>
            <button
              type="button"
              :class="{ active: overlayListenSide === 'B' }"
              @click="overlayListenSide = 'B'"
            >
              swan [swɒn] · 英语原音
            </button>
          </div>
          <span class="mono muted single-rec-metrics">
            F1 {{ metricsCur.f1_hz }} · F2 {{ metricsCur.f2_hz }} Hz
          </span>
        </div>

        <!-- Single Tract Immersive Hero Stage -->
        <div v-if="store.exploreMode.value === 'single'" class="stage-single-canvas">
          <VocalTractViewport
            :key="showRecordings ? 'recording-single' : 'pose-single'"
            :reference-sample="sourceReference"
            :params="audio.animatedPose.value ?? store.currentTractParams.value"
            :extras="store.currentTractExtras.value"
            :interactive="true"
            :show-grid="true"
            :allow-view-toggle="!showRecordings"
            v-bind="recordingViewport(overlayListenSide)"
            @update:extras="(ex) => { store.currentTractExtras.value = ex; }"
            @update:params="onViewportDrag"
            @drag-end="onViewportDragEnd"
          />
        </div>

        <!-- Dual Comparison Mode 3: Superimposed Semi-Transparent Registered Heads -->
        <div v-else-if="compareLayout === 'overlay'" class="stage-overlay-wrap">
          <div class="dual-card overlay-dual-card">
            <div class="dual-card-head overlay-head-bar">
              <div class="overlay-listen-seg seg control-seg" role="radiogroup" aria-label="重叠对比试听聚焦切换">
                <button
                  type="button"
                  :class="{ active: overlayListenSide === 'A' && !isMorphVisualActive }"
                  @click="selectOverlayListenSide('A')"
                >
                  <span>{{ showRecordings ? '实线 A · 算' : `听音 A（彩色实线）· ${sourceSound ? `[${sourceSound.ipa}]` : activeCase.labelA}` }}</span>
                </button>
                <button
                  type="button"
                  :class="{ active: overlayListenSide === 'B' && !isMorphVisualActive }"
                  @click="selectOverlayListenSide('B')"
                >
                  <span>{{ showRecordings ? '实线 B · swan' : `听音 B（彩色实线）· ${contrastLabel}` }}</span>
                </button>
              </div>

              <div class="overlay-head-right">
                <label class="tf-toggle">
                  <input v-model="overlayShowHead" type="checkbox" />
                  <span>头部外廓</span>
                </label>
                <span v-if="!showRecordings" class="mono muted overlay-f2-readout">
                  <template v-if="isMorphVisualActive">
                    过渡 {{ morphPct }}%: F1 {{ metricsCur.f1_hz }} · F2 {{ metricsCur.f2_hz }} Hz
                  </template>
                  <template v-else>
                    A: F2 {{ metricsA.f2_hz }}Hz · B: F2 {{ metricsB.f2_hz }}Hz
                  </template>
                </span>
              </div>
            </div>

            <div class="overlay-stage-plane" :class="{ 'is-recorded': showRecordings }">
              <!-- Ghost Dashed Layer (Reference comparison sound) -->
              <div class="overlay-layer is-ghost">
                <VocalTractViewport
                  :key="showRecordings ? 'recording-ghost' : 'pose-ghost'"
                  :reference-sample="overlayListenSide === 'A' ? (contrastIpa ? '' : referenceSamples.b) : sourceReference"
                  :params="overlayListenSide === 'A' ? poseB : poseA"
                  :extras="overlayListenSide === 'A' ? extrasB : extrasA"
                  :state="overlayListenSide === 'A' ? store.exploreCompareStateB.value : store.exploreCompareStateA.value"
                  :camera="overlayCamera"
                  :show-head="overlayShowHead && !showRecordings"
                  :show-labels="false"
                  :allow-view-toggle="false"
                  :interactive="false"
                  :compact="true"
                  visual-variant="overlay-ghost"
                  v-bind="recordingViewport(overlayListenSide === 'A' ? 'B' : 'A')"
                  @pose-resolved="(state) => {
                    if (overlayListenSide === 'A') store.exploreCompareStateB.value = state;
                    else store.exploreCompareStateA.value = state;
                  }"
                />
              </div>

              <!-- Vivid Colored Interactive Layer (Active sound OR Live Morph state!) -->
              <div class="overlay-layer is-primary">
                <VocalTractViewport
                  :key="showRecordings ? 'recording-primary' : 'pose-primary'"
                  :reference-sample="overlayListenSide === 'A' ? sourceReference : (contrastIpa ? '' : referenceSamples.b)"
                  :params="isMorphVisualActive ? store.currentTractParams.value : (overlayListenSide === 'A' ? displayPoseA : displayPoseB)"
                  :extras="isMorphVisualActive ? store.currentTractExtras.value : (overlayListenSide === 'A' ? extrasA : extrasB)"
                  :state="isMorphVisualActive ? store.currentTractState.value : (audio.animatedPose.value ? undefined : overlayListenSide === 'A' ? store.exploreCompareStateA.value : store.exploreCompareStateB.value)"
                  v-model:camera="overlayCamera"
                  :show-head="overlayShowHead"
                  :show-labels="true"
                  :allow-view-toggle="false"
                  :interactive="!isMorphVisualActive"
                  :highlight-organs="diffOrgans"
                  visual-variant="overlay-primary"
                  v-bind="recordingViewport(overlayListenSide)"
                  @pose-resolved="(state) => {
                    if (isMorphVisualActive) return;
                    if (overlayListenSide === 'A') store.exploreCompareStateA.value = state;
                    else store.exploreCompareStateB.value = state;
                  }"
                  @update:params="(d) => onComparePoseUpdate(overlayListenSide, d)"
                  @drag-end="(d) => onComparePoseDragEnd(overlayListenSide, d)"
                  @update:extras="(ex) => onCompareExtrasUpdate(overlayListenSide, ex)"
                />
              </div>

              <div v-if="!showRecordings" class="overlay-legend">
                <span class="leg-item is-solid">
                  <i class="leg-line solid" />
                  <span v-if="isMorphVisualActive">当前过渡态（{{ morphPct }}% · A → B 实时形变）</span>
                  <span v-else>当前发声：{{ overlayListenSide === 'A' ? (sourceSound ? `[${sourceSound.ipa}]` : activeCase.labelA) : contrastLabel }}（彩色实线 · 可拖拽）</span>
                </span>
                <span class="leg-item is-dashed">
                  <i class="leg-line dashed" />
                  <span>对照参考：{{ overlayListenSide === 'A' ? contrastLabel : (sourceSound ? `[${sourceSound.ipa}]` : activeCase.labelA) }}（虚线半透明）</span>
                </span>
              </div>
            </div>
          </div>
        </div>

        <!-- Dual Comparison Modes 1 & 2: Side-by-side or Top-Bottom -->
        <div
          v-else
          class="stage-dual-grid"
          :class="{ 'is-stack': compareLayout === 'stack', 'is-side': compareLayout === 'side' }"
        >
          <div class="dual-card">
            <div class="dual-card-head">
              <strong>{{ sourceSound ? `音 A · [${sourceSound.ipa}]` : activeCase.labelA }}</strong>
              <span v-if="showRecordings" class="muted">普通话原音</span>
              <span v-else-if="showPhonationDemo" class="mono muted">CA {{ activeCase.poseA.CA.toFixed(2) }} cm²</span>
              <span v-else class="mono muted dual-metric-text">
                Amin {{ metricsA.amin_cm2.toFixed(2) }} cm² · F1 {{ metricsA.f1_hz }} · F2 {{ metricsA.f2_hz }} Hz
              </span>
            </div>
            <div class="sci-plane" style="flex: 1">
              <VocalTractViewport
                :key="showRecordings ? 'recording-a' : 'pose-a'"
                :reference-sample="sourceReference"
                :params="displayPoseA"
                :extras="extrasA"
                :state="audio.animatedPose.value ? undefined : store.exploreCompareStateA.value"
                :show-head="compareLayout !== 'stack'"
                :camera="compareLayout === 'stack' ? stackCamera : sideCamera"
                :allow-view-toggle="false"
                :interactive="true"
                :highlight-organs="diffOrgans"
                v-bind="recordingViewport('A')"
                @update:camera="(cam) => { if (compareLayout === 'stack') stackCamera = cam; else sideCamera = cam; }"
                @pose-resolved="(state) => { store.exploreCompareStateA.value = state; }"
                @update:params="(d) => onComparePoseUpdate('A', d)"
                @drag-end="(d) => onComparePoseDragEnd('A', d)"
                @update:extras="(ex) => onCompareExtrasUpdate('A', ex)"
              />
            </div>
          </div>

          <div class="dual-card">
            <div class="dual-card-head">
              <strong>{{ contrastLabel }}</strong>
              <span v-if="showRecordings" class="muted">英语原音</span>
              <span v-else-if="showPhonationDemo" class="mono muted">CA {{ activeCase.poseB.CA.toFixed(2) }} cm²</span>
              <span v-else class="mono dual-metric-accent">
                Amin {{ metricsB.amin_cm2.toFixed(2) }} cm² · F1 {{ metricsB.f1_hz }} · F2 {{ metricsB.f2_hz }} Hz
              </span>
            </div>
            <div class="sci-plane" style="flex: 1">
              <VocalTractViewport
                :key="showRecordings ? 'recording-b' : 'pose-b'"
                :reference-sample="contrastIpa ? '' : referenceSamples.b"
                :params="displayPoseB"
                :extras="extrasB"
                :state="audio.animatedPose.value ? undefined : store.exploreCompareStateB.value"
                :show-head="compareLayout !== 'stack'"
                :camera="compareLayout === 'stack' ? stackCamera : sideCamera"
                :allow-view-toggle="false"
                :interactive="true"
                :highlight-organs="diffOrgans"
                v-bind="recordingViewport('B')"
                @update:camera="(cam) => { if (compareLayout === 'stack') stackCamera = cam; else sideCamera = cam; }"
                @pose-resolved="(state) => { store.exploreCompareStateB.value = state; }"
                @update:params="(d) => onComparePoseUpdate('B', d)"
                @drag-end="(d) => onComparePoseDragEnd('B', d)"
                @update:extras="(ex) => onCompareExtrasUpdate('B', ex)"
              />
            </div>
          </div>
        </div>

        <!-- Optional Acoustic Plot (H(f) / A(x) / F1–F2 with live morph overlay) -->
        <TransferFunctionChart
          v-if="showTfPlot"
          :metrics-a="store.exploreMode.value === 'compare' ? metricsA : metricsCur"
          :metrics-b="store.exploreMode.value === 'compare' ? metricsB : null"
          :metrics-morph="isMorphVisualActive ? metricsCur : null"
          :morph-pct="morphPct"
          :compare-mode="store.exploreMode.value === 'compare'"
          :height-px="178"
          :metric="plotMetric"
        />

        <!-- Bottom Floating Control Island -->
        <div class="floating-island">
          <div class="island-top-row">
            <div class="island-controls-group">
              <button
                type="button"
                class="btn primary sm"
                :aria-pressed="audio.phonation.value === 'once'"
                @click="audio.auditionCurrent()"
              >
                <IconSvg :name="audio.phonation.value === 'once' ? 'pause' : 'play'" :size="12" />
                <span>{{
                  audio.phonation.value === 'once'
                    ? showRecordings
                      ? '暂停原音'
                      : '停止发声'
                    : showRecordings
                      ? store.exploreMode.value === 'compare'
                        ? recordingProgressPct > 0 && recordingProgressPct < 100
                          ? '继续同步试听'
                          : '同步试听原音'
                        : recordingProgressPct > 0 && recordingProgressPct < 100
                          ? '继续试听原音'
                          : '试听原音'
                      : sourceSound && store.exploreMode.value === 'single'
                        ? '试听音标'
                        : '试听发声 (1s)'
                }}</span>
              </button>

              <!-- Recording-only enhancements: 0.5x slow & alternating A->B -->
              <template v-if="showRecordings">
                <button
                  type="button"
                  class="btn sm"
                  :class="{ active: audio.recordingSlow.value }"
                  :aria-pressed="audio.recordingSlow.value"
                  title="以 0.5 倍速慢放，便于细看唇舌动态"
                  @click="audio.recordingSlow.value = !audio.recordingSlow.value"
                >
                  0.5× 慢放
                </button>
                <button
                  type="button"
                  class="btn sm"
                  title="先播普通话「算」，再播英语「swan」（居中声道，适合外放）"
                  @click="audio.auditionRecordingsAlternate()"
                >
                  交替试听
                </button>
              </template>

              <button
                v-if="!showRecordings && (!sourceSound || store.exploreMode.value === 'compare')"
                type="button"
                class="btn sm"
                :class="{ active: audio.phonation.value === 'loop' }"
                :aria-pressed="audio.phonation.value === 'loop'"
                @click="audio.auditionCurrent('loop')"
              >
                <IconSvg :name="audio.phonation.value === 'loop' ? 'pause' : 'volume'" :size="12" />
                <span>{{ audio.phonation.value === 'loop' ? '停止持续' : '持续发声' }}</span>
              </button>

              <CustomSelect
                v-if="!showRecordings && !sourceSound"
                v-model="audio.voicePreference.value"
                class="island-voice-source"
                size="sm"
                aria-label="合成声源"
                :options="voiceSourceOptions"
              />
              <span v-else-if="!showRecordings && sourceSound" class="tree-tag">
                {{ voiceRenderLabels.neural }}
              </span>

              <template v-if="showPhonationDemo">
                <button type="button" class="btn sm" @click="audio.auditionSide('A')">听常态浊声 [a]</button>
                <button type="button" class="btn sm" @click="audio.auditionSide('B')">听气声 [a̤]</button>
                <button
                  type="button"
                  class="btn sm"
                  title="基于标准 VoQS 嘎裂声门锚点实时合成"
                  @click="audio.auditionCreakyDemo()"
                >
                  听嘎裂 [a̰]
                </button>
              </template>
              <template v-else-if="showRecordings || store.exploreMode.value === 'compare'">
                <button type="button" class="btn sm" @click="audio.auditionSide('A')">
                  {{ showRecordings ? '听算 (L)' : '音 A' }}
                </button>
                <button type="button" class="btn sm" @click="audio.auditionSide('B')">
                  {{ showRecordings ? '听 swan (R)' : '音 B' }}
                </button>
              </template>
            </div>

            <span v-if="audio.voiceReadout.value" class="island-readout mono muted" role="status">
              {{ audio.voiceReadout.value }}
            </span>
          </div>

          <!-- Recording Progress Scrub Bar -->
          <div v-if="showRecordings" class="island-slider-row">
            <CompactSlider
              class="island-compact-slider"
              label="归一化发音进度（左声道 算 · 右声道 swan）"
              :model-value="recordingProgressPct"
              :min="0"
              :max="100"
              :step="1"
              :decimals="0"
              unit="%"
              :default-value="Math.round((RECORDING_INITIAL_PREVIEW_SMP / RECORDING_LENGTH_SMP) * 100)"
              @update:model-value="(pct) => audio.seekRecording(Math.round((pct / 100) * RECORDING_LENGTH_SMP))"
            />
          </div>

          <!-- Contextual VoQS Nasalization Slider -->
          <div v-if="showVoqsSlider" class="island-slider-row">
            <CompactSlider
              class="island-compact-slider"
              label="鼻化度 VO（软腭开度）"
              :model-value="store.currentTractParams.value.VO"
              :min="-0.1"
              :max="1.0"
              :step="0.02"
              :decimals="2"
              :default-value="-0.1"
              @update:model-value="onVoqsVoInput"
              @change="onVoqsVoCommit"
            />
          </div>

          <div v-if="showPhonationDemo" class="phonation-note muted">
            常态浊声 [a] 与气声 [a̤] 采用内置实录对照，嘎裂 [a̰] 按 VoQS 声门锚点实时合成；三者口腔构型一致。
          </div>

          <!-- Compare Morph Bar (with live visual sync!) -->
          <div v-else-if="!showRecordings && store.exploreMode.value === 'compare'" class="island-slider-row">
            <CompactSlider
              class="island-compact-slider"
              :label="isMorphVisualActive ? `A → B 实时过渡（F1 ${metricsCur.f1_hz} · F2 ${metricsCur.f2_hz} Hz）` : '0% 音 A → 100% 音 B 构音过渡'"
              :model-value="morphPct"
              :min="0"
              :max="100"
              :step="1"
              :decimals="0"
              unit="%"
              :default-value="0"
              @update:model-value="(pct) => applyMorph(pct, false)"
              @change="(pct) => applyMorph(pct, true)"
            />
            <button
              v-if="compareLayout !== 'overlay' && isMorphVisualActive"
              type="button"
              class="btn xs"
              title="切到重叠对比查看实时声道形变"
              @click="compareLayout = 'overlay'"
            >
              重叠查看形变
            </button>
          </div>
        </div>
      </section>

      <SplitPane
        v-model="rightWidth"
        direction="vertical"
        :min="rightSplitter.min"
        :max="rightSplitter.max"
        :responsive-default="defaultSideWidth"
        :invert="true"
        :storage-key="rightSplitter.storageKey"
      />

      <!-- RIGHT COLUMN: COLLAPSIBLE CARD EXPORT + INLINE LIU KANSHAN / ZHIDA -->
      <section class="panel exp-right-panel" data-tour="explore-right">
        <div class="p-head">
          <span>发音卡与刘看山</span>
          <div class="right-head-meta">
            <span class="mono speaker-badge">{{ activeSpeakerBadge }}</span>
            <ModuleGuideButton module-id="explore" size="xs" />
          </div>
        </div>

        <div class="p-body exp-right-split-body">
          <ExploreExport />
          <KanshanCompanion
            ref="kanshanRef"
            :get-explore-snapshot="buildKanshanSnapshot"
            :get-preferences="() => zhihuPanelRef?.getPreferences() ?? { preferred: [], blocked: [], keywords: { preferred: [], blocked: [] } }"
            :recordings="showRecordings"
            :phonation-demo="showPhonationDemo"
            @quick-action="onKanshanAction"
            @open-connection="zhihuPanelRef?.openConnection()"
            @audition-ipa="selectSourceSoundA"
            @open-zhihu-url="zhihuPanelRef?.openZhihuUrl($event)"
          />
        </div>
      </section>
    </div>
  </main>
</template>

<style scoped>
.exp-layout {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: grid;
  column-gap: 0;
  overflow-x: auto;
}

/* Center Stage */
.stage-hero-wrap {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  position: relative;
  background: radial-gradient(circle at 50% 45%, color-mix(in srgb, var(--teal) 9%, transparent), transparent 64%), var(--panel-bg);
}

.panel > .stage-hero-head {
  height: auto;
  min-height: 34px;
  padding-block: 4px;
  row-gap: 5px;
  column-gap: 8px;
  flex-wrap: wrap;
  overflow: visible;
}

.hero-phonetic {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 auto;
  flex-wrap: wrap;
  min-width: 0;
}

.hero-topic {
  flex: none;
}

.hero-ipa {
  font-size: 1.291667rem;
  color: var(--accent);
  font-family: var(--font-ipa);
  white-space: nowrap;
  max-width: 11rem;
  overflow: hidden;
  text-overflow: ellipsis;
}

.hero-sub {
  font-size: 0.883333rem;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 11rem;
}

.hero-top-ctrls {
  display: flex;
  align-items: center;
  flex: 0 1 auto;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
}

.single-recording-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 5px 14px 0;
  flex: none;
}

.single-rec-metrics {
  font-size: 0.8125rem;
}

.overlay-listen-seg {
  max-width: 100%;
  flex-wrap: wrap;
}

.phonation-note {
  font-size: 0.85rem;
  line-height: 1.4;
}

.tf-toggle {
  font-size: var(--control-font-size);
  color: var(--muted);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

.stage-single-canvas {
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding: 6px 14px;
  display: flex;
}

.stage-dual-grid {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  padding: 6px 12px;
}

.stage-dual-grid.is-stack {
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.stage-overlay-wrap {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  padding: 6px 12px;
}

.overlay-dual-card {
  flex: 1;
  width: 100%;
  height: 100%;
}

.dual-card-head.overlay-head-bar {
  min-height: 32px;
}

.overlay-listen-seg button {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}

.overlay-head-right {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  max-width: 100%;
  gap: 10px;
  margin-left: auto;
}

.overlay-f2-readout {
  font-size: 0.8125rem;
}

.overlay-stage-plane {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
  background: var(--panel);
  overflow: hidden;
  isolation: isolate;
}

.overlay-layer {
  position: absolute;
  inset: 0;
  display: flex;
}

.overlay-layer.is-ghost {
  pointer-events: none;
}

.overlay-stage-plane.is-recorded .overlay-layer.is-ghost {
  z-index: var(--z-base);
}

.overlay-legend {
  position: absolute;
  left: 12px;
  bottom: 10px;
  z-index: var(--z-sticky);
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  padding: 4px 10px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--panel) 88%, transparent);
  border: 1px solid var(--panel-border);
  font-size: 0.78rem;
  color: var(--text);
  pointer-events: none;
}

.leg-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.leg-item.is-dashed {
  color: var(--muted);
}

.leg-line {
  display: inline-block;
  width: 18px;
  height: 0;
}

.leg-line.solid {
  border-top: 2.5px solid var(--accent);
}

.leg-line.dashed {
  border-top: 2px dashed var(--muted);
}

.dual-card {
  border: var(--border-w) solid var(--panel-border);
  border-radius: var(--r-panel);
  background: var(--panel);
  box-shadow: var(--ctrl-shadow);
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.dual-card-head {
  min-height: 27px;
  padding: 3px 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 2px 6px;
  border-bottom: 1px solid color-mix(in srgb, var(--panel-border) 65%, transparent);
  font-size: 0.916667rem;
  background: color-mix(in srgb, var(--sidebar) 45%, transparent);
  flex: none;
  overflow: hidden;
}

.dual-card-head strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dual-card-head .mono {
  max-width: 100%;
  white-space: normal;
}

.dual-metric-text {
  font-size: 0.833333rem;
}

.dual-metric-accent {
  color: var(--accent);
  font-size: 0.833333rem;
}

.dual-card > .sci-plane {
  flex: 1;
  height: auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  border-radius: 0;
}

.floating-island {
  margin: 0 12px 10px;
  padding: 7px 12px;
  flex: none;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--panel) 82%, transparent);
  backdrop-filter: var(--glass-backdrop);
  border: var(--border-w) solid var(--panel-border);
  box-shadow: var(--ctrl-shadow);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.island-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.island-controls-group {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.island-voice-source {
  width: 164px;
}

.island-readout {
  font-size: 0.85rem;
  overflow-wrap: anywhere;
}

.island-slider-row {
  display: flex;
  align-items: flex-end;
  gap: 8px;
}

.island-compact-slider {
  flex: 1;
  min-width: 0;
}

.exp-right-panel {
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.exp-right-panel > .p-head {
  height: auto;
  min-height: 34px;
  padding-block: 4px;
  flex-wrap: wrap;
  row-gap: 4px;
  column-gap: 8px;
}

.exp-right-panel > .p-head > span:first-child {
  flex: 0 0 auto;
}

.right-head-meta {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
}

.speaker-badge {
  color: var(--success);
  font-size: 0.833333rem;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.exp-right-split-body {
  container-type: size;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow: hidden;
}
</style>
