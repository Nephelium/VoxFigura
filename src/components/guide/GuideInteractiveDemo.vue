<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { EChartsCoreOption } from 'echarts/core';
import { SAMPLE_RATE_HZ, type Clip, type SubtitleStyleConfig } from '@vocalcut/core';
import IconSvg from '@/components/common/IconSvg.vue';
import TechChart, { type ChartThemeTokens } from '@/components/charts/TechChart.vue';
import { drawStageCaption, stageLyricTokens } from '@/components/studio/stage-caption';
import {
  DEFAULT_STAGE_CINEMA,
  drawStageLookBackdrop,
  drawStagePostPolish,
  evaluateCameraPose,
  getStageLookSpec,
  type CameraPresetId,
  type OutroPresetId,
  type RhythmFxId,
  type StageCinemaConfig,
  type StageLookId,
} from '@/components/studio/stage-fx';
import {
  computeClipTransitionState,
  renderWithCanvasTransition,
  type TransitionPresetId,
} from '@/components/studio/stage-transitions';
import type { StageBeatGrid } from '@/components/studio/stage-beat-sync';
import {
  deleteDemoCache,
  guideDemoCacheTick,
  loadDemoCache,
  type CachedGuideDemo,
} from '@/data/guide-demo-cache';
import {
  detectAudioMimeType,
  executeAndCacheGuideDemo,
  type AnyGuideDemoPayload,
  type ArrangerPrebeatDemoPayload,
  type ContinuumSuanSwanPayload,
  type ContourDict,
  type DialectSandhiDemoPayload,
  type ExploreCompareDemoPayload,
  type IpaRoundingDemoPayload,
  type M27RoundtripDemoPayload,
  type MainVoqsDemoPayload,
  type MixerPhonationDemoPayload,
  type StageCinemaDemoPayload,
} from '@/data/guide-demo-runner';
import type { GuideDemoSpec } from '@/data/guide-types';
import { ensureNamespace, useI18n } from '@/i18n';

type MixerRegimeView = MixerPhonationDemoPayload['regimes'][number] & {
  dpPct?: number;
  f0TargetHz?: number | null;
};
type MixerPhonationViewPayload = Omit<MixerPhonationDemoPayload, 'regimes'> & {
  regimes: MixerRegimeView[];
};
type ContinuumSuanSwanViewPayload = ContinuumSuanSwanPayload & {
  fallbackNote?: string;
};
type StageSyllableItem = {
  text: string;
  ipa: string;
  startSec: number;
  endSec: number;
};
type StageCinemaViewPayload = StageCinemaDemoPayload & {
  hasVocal?: boolean;
  tractLoops?: boolean;
  vocalStatusNote?: string;
  syllables?: StageSyllableItem[];
};

const props = defineProps<{
  spec: GuideDemoSpec;
}>();

const { t, locale } = useI18n();
const proseRevision = ref(0);
const cached = ref<CachedGuideDemo<AnyGuideDemoPayload> | null>(null);
const fromCacheBadge = ref(false);
const running = ref(false);
const errorMsg = ref<string | null>(null);
const runNonce = ref(0);
const rerunToast = ref<string | null>(null);
const chartRev = computed(() => `${runNonce.value}:${locale.value}:${proseRevision.value}`);
let lastLocalSavedAt = 0;
let skipAutoRunOnce = false;
let rerunToastTimer: ReturnType<typeof setTimeout> | null = null;

// Interactive sub-states & audio-synced frame cursors
const activeVoqsId = ref('modal');
const activeVoqsFrameIdx = ref(0);
const activeIpaIdx = ref(0);
const activeM27FrameIdx = ref(0);
const activeMixerRegime = ref('modal');
const mixerChartTab = ref<'gate' | 'presets'>('gate');
const activeContinuumIdx = ref(0);
const activeContinuumFrameIdx = ref(0);
const activeSandhiIdx = ref(0);
const exploreViewMode = ref<'side' | 'overlay'>('side');

// Interactive Canvas 2D sandbox state for Studio (`stage-cinema`)
const stageLook = ref<StageLookId>(DEFAULT_STAGE_CINEMA.look);
const stageGridFloor = ref(DEFAULT_STAGE_CINEMA.gridFloor);

function rangeFillStyle(value: number, min: number, max: number): Record<string, string> {
  const span = max - min;
  const pct = span > 0 ? Math.max(0, Math.min(100, ((value - min) / span) * 100)) : 0;
  return { '--fill': `${pct.toFixed(1)}%` };
}
const stageCamera = ref<CameraPresetId>('slow-push-in');
const stageTransition = ref<TransitionPresetId>('whip-pan');
const stageRhythm = ref<RhythmFxId>('beat-pump');
const stageOutro = ref<OutroPresetId>('title-lockup');
const stageTimeSec = ref(0.28);
const stagePlaying = ref(false);
const stageCanvasRef = ref<HTMLCanvasElement | null>(null);
let stageRaf = 0;
let stageLastTs = 0;
let stageAudio: HTMLAudioElement | null = null;
let stageAudioUrl: string | null = null;

const stageLookChips = computed<ReadonlyArray<[StageLookId, string]>>(() => [
  ['figura', t('gdm.look.figura')],
  ['default', t('gdm.look.default')],
  ['midnight', t('gdm.look.midnight')],
  ['aurora', t('gdm.look.aurora')],
  ['ember', t('gdm.look.ember')],
  ['graphite', t('gdm.look.graphite')],
  ['lime', t('gdm.look.lime')],
  ['paper', t('gdm.look.paper')],
  ['porcelain', t('gdm.look.porcelain')],
  ['sand', t('gdm.look.sand')],
]);
const stageCameraChips = computed<ReadonlyArray<[CameraPresetId, string]>>(() => [
  ['none', t('gdm.cam.none')],
  ['slow-push-in', t('gdm.cam.slowPushIn')],
  ['pull-back', t('gdm.cam.pullBack')],
  ['dutch-roll-level', t('gdm.cam.dutchRoll')],
  ['crash-zoom', t('gdm.cam.crashZoom')],
  ['jump-cut-punch', t('gdm.cam.jumpCut')],
]);
const stageTransChips = computed<ReadonlyArray<[TransitionPresetId, string]>>(() => [
  ['none', t('gdm.tr.none')],
  ['crossfade', t('gdm.tr.crossfade')],
  ['whip-pan', t('gdm.tr.whipPan')],
  ['clock-wipe', t('gdm.tr.clockWipe')],
  ['barn-door', t('gdm.tr.barnDoor')],
  ['blinds-slice', t('gdm.tr.blinds')],
  ['circle-iris', t('gdm.tr.iris')],
  ['light-leak-burn', t('gdm.tr.lightLeak')],
  ['glitch-displace', t('gdm.tr.glitch')],
  ['flash-cut', t('gdm.tr.flash')],
]);
const stageRhythmChips = computed<ReadonlyArray<[RhythmFxId, string]>>(() => [
  ['none', t('gdm.rhy.none')],
  ['beat-pump', t('gdm.rhy.pump')],
  ['drop-slam', t('gdm.rhy.slam')],
  ['strobe-black', t('gdm.rhy.strobe')],
]);
const stageOutroChips = computed<ReadonlyArray<[OutroPresetId, string]>>(() => [
  ['none', t('gdm.out.none')],
  ['fade-black', t('gdm.out.fade')],
  ['grain-condense', t('gdm.out.grain')],
  ['title-lockup', t('gdm.out.title')],
]);

// Audio playback + rAF synchronized contour animation
const playingKey = ref<string | null>(null);
let activeAudio: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;
let animRaf = 0;
let runController: AbortController | null = null;
let disposed = false;

function stopStagePlayback(): void {
  if (stageRaf) {
    cancelAnimationFrame(stageRaf);
    stageRaf = 0;
  }
  if (stageAudio) {
    stageAudio.pause();
    stageAudio.onended = null;
    stageAudio.onerror = null;
    stageAudio = null;
  }
  if (stageAudioUrl) {
    URL.revokeObjectURL(stageAudioUrl);
    stageAudioUrl = null;
  }
  stagePlaying.value = false;
  stageLastTs = 0;
}

function stopAudio(): void {
  stopStagePlayback();
  if (animRaf) {
    cancelAnimationFrame(animRaf);
    animRaf = 0;
  }
  if (activeAudio) {
    activeAudio.pause();
    activeAudio.onended = null;
    activeAudio.onerror = null;
    activeAudio = null;
  }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
  }
  playingKey.value = null;
  arrangerPlayFrac.value = null;
}

function playCachedAudio(
  audioKey: string,
  onProgress?: (frac: number) => void,
  fallbackDurationSec = 0.85,
): void {
  if (playingKey.value === audioKey) {
    stopAudio();
    return;
  }
  stopAudio();
  const buf = cached.value?.audios?.[audioKey];
  if (!buf) return;
  const blob = new Blob([buf], { type: detectAudioMimeType(buf) });
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  activeAudio = audio;
  activeAudioUrl = url;
  playingKey.value = audioKey;

  const stepAnim = () => {
    if (disposed || activeAudio !== audio) return;
    const dur = Number.isFinite(audio.duration) && audio.duration > 0.05 ? audio.duration : fallbackDurationSec;
    const frac = Math.max(0, Math.min(1, audio.currentTime / dur));
    onProgress?.(frac);
    if (!audio.paused && !audio.ended) {
      animRaf = requestAnimationFrame(stepAnim);
    }
  };

  audio.onended = () => {
    onProgress?.(1);
    stopAudio();
  };
  audio.onerror = () => stopAudio();
  void audio
    .play()
    .then(() => {
      if (onProgress && activeAudio === audio) {
        animRaf = requestAnimationFrame(stepAnim);
      }
    })
    .catch(() => stopAudio());
}

function clearRerunToast(): void {
  if (rerunToastTimer !== null) {
    clearTimeout(rerunToastTimer);
    rerunToastTimer = null;
  }
  rerunToast.value = null;
}

function showRerunToast(message: string): void {
  clearRerunToast();
  rerunToast.value = message;
  rerunToastTimer = setTimeout(() => {
    rerunToastTimer = null;
    if (!disposed) rerunToast.value = null;
  }, 2400);
}

function cleanGuideLabel(raw: string): string {
  return raw
    .replace(/《长恨歌\.mid》/g, '《长恨歌》')
    .replace(/\/api\/models\/voice-morph\s*/g, '')
    .replace(/buildContinuum2D\s*/g, t('gdm.contEngine'))
    .replace(/\s*\(main-T\d+[^)]*\)/g, '')
    .replace(/（main-T\d+[^）]*）/g, '')
    .trim();
}

async function hydrateFromCache(): Promise<void> {
  const hit = await loadDemoCache<AnyGuideDemoPayload>(props.spec.id);
  if (disposed) return;
  if (hit) {
    if (hit.createdAt === lastLocalSavedAt && !fromCacheBadge.value) {
      return;
    }
    cached.value = hit;
    fromCacheBadge.value = true;
    errorMsg.value = null;
    activeVoqsFrameIdx.value = 0;
    activeM27FrameIdx.value = 0;
    activeContinuumFrameIdx.value = 0;
    runNonce.value += 1;
    if (hit.payload.kind === 'stage-cinema') {
      stageTimeSec.value = Math.min(0.28, Math.max(0, hit.payload.durationSec));
      await nextTick();
      if (!disposed) drawStageDemoCanvas();
    }
  } else {
    cached.value = null;
    fromCacheBadge.value = false;
    if (skipAutoRunOnce) {
      skipAutoRunOnce = false;
      return;
    }
    if (props.spec.autoRun) {
      void runDemoNow(false);
    }
  }
}

function cancelRunNow(): void {
  runController?.abort();
  runController = null;
  running.value = false;
}

async function runDemoNow(isManual = false): Promise<void> {
  if (running.value) return;
  stopAudio();
  clearRerunToast();
  skipAutoRunOnce = false;
  runController?.abort();
  runController = new AbortController();
  running.value = true;
  errorMsg.value = null;
  try {
    const res = await executeAndCacheGuideDemo(props.spec.id, props.spec.kind, runController.signal);
    if (disposed) return;
    lastLocalSavedAt = res.createdAt;
    cached.value = res;
    fromCacheBadge.value = false;
    runNonce.value += 1;
    activeVoqsFrameIdx.value = 0;
    activeM27FrameIdx.value = 0;
    activeContinuumFrameIdx.value = 0;
    await nextTick();
    if (disposed) return;
    if (res.payload.kind === 'stage-cinema') {
      if (isManual) {
        stageTimeSec.value = 0;
        await nextTick();
        if (disposed) return;
        drawStageDemoCanvas();
        toggleStagePlayback();
      } else {
        stageTimeSec.value = Math.min(0.28, Math.max(0, res.payload.durationSec));
        drawStageDemoCanvas();
      }
    }
    if (isManual) {
      showRerunToast(t('gdm.rerunDone'));
    }
  } catch (err) {
    if (disposed || (err instanceof DOMException && err.name === 'AbortError')) return;
    errorMsg.value = err instanceof Error ? err.message : t('gdm.runErr');
  } finally {
    if (!disposed) running.value = false;
  }
}

async function clearThisCache(): Promise<void> {
  stopAudio();
  clearRerunToast();
  skipAutoRunOnce = true;
  lastLocalSavedAt = 0;
  await deleteDemoCache(props.spec.id);
  if (disposed) return;
  cached.value = null;
  fromCacheBadge.value = false;
  errorMsg.value = null;
}

watch(() => props.spec.id, () => {
  cancelRunNow();
  stopAudio();
  clearRerunToast();
  lastLocalSavedAt = 0;
  skipAutoRunOnce = false;
  void hydrateFromCache();
});

watch(guideDemoCacheTick, () => {
  if (running.value) return;
  void hydrateFromCache();
});

watch(locale, (loc) => {
  void ensureNamespace('prose', loc).then(() => {
    if (!disposed) proseRevision.value += 1;
  });
});

onMounted(() => {
  void ensureNamespace('prose', locale.value).then(() => {
    if (!disposed) proseRevision.value += 1;
  });
  void hydrateFromCache();
});

onBeforeUnmount(() => {
  disposed = true;
  clearRerunToast();
  runController?.abort();
  stopAudio();
});

// Helper: build SVG path `d` with mathematical Y flipped to SVG Y
function contourPath(pts: Array<[number, number]> | undefined, close = false): string {
  if (!pts || pts.length < 2) return '';
  const head = `M ${pts[0][0].toFixed(2)} ${(-pts[0][1]).toFixed(2)}`;
  const rest = pts.slice(1).map(([x, y]) => `L ${x.toFixed(2)} ${(-y).toFixed(2)}`).join(' ');
  return `${head} ${rest}${close ? ' Z' : ''}`;
}

function renderContourEntries(c: ContourDict | undefined) {
  if (!c) return { walls: [], tongue: '', teeth: [] as string[], lips: [] as string[] };
  const wallKeys = ['upper_cover', 'lower_cover', 'palate', 'pharynx_back', 'uvula', 'epiglottis'];
  const teethKeys = ['upper_teeth', 'lower_teeth'];
  const lipKeys = ['upper_lip', 'lower_lip'];
  return {
    walls: wallKeys.map((k) => contourPath(c[k])).filter(Boolean),
    tongue: contourPath(c.tongue),
    teeth: teethKeys.map((k) => contourPath(c[k], true)).filter(Boolean),
    lips: lipKeys.map((k) => contourPath(c[k])).filter(Boolean),
  };
}

const payload = computed(() => cached.value?.payload ?? null);

// 1. Main VoQS
const mainPayload = computed(() => payload.value?.kind === 'main-voqs' ? payload.value as MainVoqsDemoPayload : null);
const activeVoqsClip = computed(() =>
  mainPayload.value?.clips.find((c) => c.id === activeVoqsId.value) ?? mainPayload.value?.clips[0] ?? null,
);
const activeVoqsFrame = computed(() => {
  const frames = activeVoqsClip.value?.frames ?? [];
  if (!frames.length) return null;
  const idx = Math.max(0, Math.min(frames.length - 1, activeVoqsFrameIdx.value));
  return frames[idx];
});

function selectAndPlayVoqs(clipId: string): void {
  activeVoqsId.value = clipId;
  activeVoqsFrameIdx.value = 0;
  const clip = mainPayload.value?.clips.find((c) => c.id === clipId);
  const len = clip?.frames.length ?? 1;
  playCachedAudio(
    clipId,
    (frac) => {
      activeVoqsFrameIdx.value = Math.min(len - 1, Math.floor(frac * len));
    },
    clip?.durationSec ?? 0.68,
  );
}

// 2. IPA Rounding
const ipaPayload = computed(() => payload.value?.kind === 'ipa-rounding' ? payload.value as IpaRoundingDemoPayload : null);
const activeIpaItem = computed(() => ipaPayload.value?.items[activeIpaIdx.value] ?? ipaPayload.value?.items[0] ?? null);

// 3. M27 Reconstruct
const m27Payload = computed(() => payload.value?.kind === 'm27-roundtrip' ? payload.value as M27RoundtripDemoPayload : null);
const activeM27Frame = computed(() => {
  const frames = m27Payload.value?.frames ?? [];
  if (!frames.length) return null;
  const idx = Math.max(0, Math.min(frames.length - 1, activeM27FrameIdx.value));
  return frames[idx];
});

function playM27Stream(key: string): void {
  const len = m27Payload.value?.frames.length ?? 1;
  playCachedAudio(
    key,
    (frac) => {
      activeM27FrameIdx.value = Math.min(len - 1, Math.floor(frac * len));
    },
    m27Payload.value?.durationSec ?? 2.5,
  );
}

// 4. Voice Mixer
const mixerPayload = computed(() =>
  payload.value?.kind === 'mixer-phonation' ? (payload.value as MixerPhonationViewPayload) : null,
);
function playMixerRegime(regime: string): void {
  activeMixerRegime.value = regime;
  playCachedAudio(regime, undefined, mixerPayload.value?.durationSec ?? 0.85);
}

function formatMixerPitchHint(r: MixerRegimeView): string {
  if (typeof r.f0TargetHz === 'number' && Number.isFinite(r.f0TargetHz) && r.f0TargetHz > 0) {
    const hz = Math.round(r.f0TargetHz);
    if (r.f0ShiftSt > 0.5 || hz >= 280) return t('gdm.mix.upHz', { hz });
    if (r.f0ShiftSt < -0.5 || hz <= 105) return t('gdm.mix.downHz', { hz });
    return t('gdm.mix.keepHz', { hz });
  }
  if (r.f0ShiftSt > 0.5) return t('gdm.mix.upSt', { st: r.f0ShiftSt });
  if (r.f0ShiftSt < -0.5) return t('gdm.mix.downSt', { st: r.f0ShiftSt });
  return t('gdm.mix.keep');
}

// 5. Continuum Suan <-> Swan
const contPayload = computed(() =>
  payload.value?.kind === 'continuum-suan-swan' ? (payload.value as ContinuumSuanSwanViewPayload) : null,
);
const activeContStep = computed(() => contPayload.value?.steps[activeContinuumIdx.value] ?? contPayload.value?.steps[0] ?? null);
const activeContFrame = computed(() => {
  const frames = activeContStep.value?.frames ?? [];
  if (!frames.length) return null;
  const idx = Math.max(0, Math.min(frames.length - 1, activeContinuumFrameIdx.value));
  return frames[idx];
});

function playContinuumStep(stepIdx: number): void {
  activeContinuumIdx.value = stepIdx;
  activeContinuumFrameIdx.value = 0;
  const step = contPayload.value?.steps[stepIdx];
  const len = step?.frames.length ?? 1;
  playCachedAudio(
    `s${stepIdx}`,
    (frac) => {
      activeContinuumFrameIdx.value = Math.min(len - 1, Math.floor(frac * len));
    },
    step?.durationSec ?? 0.85,
  );
}

// 6. Dialect Sandhi (Pure Frontend F0)
const dialectPayload = computed(() => payload.value?.kind === 'dialect-sandhi' ? payload.value as DialectSandhiDemoPayload : null);
const activeDialectCase = computed(() => dialectPayload.value?.cases[activeSandhiIdx.value] ?? dialectPayload.value?.cases[0] ?? null);

// 7. Arranger (Real production compileArrangement + pitch contour + VTL 2.4 A/B comparison)
const arrangerPayload = computed(() => payload.value?.kind === 'arranger-prebeat' ? payload.value as ArrangerPrebeatDemoPayload : null);
const arrangerLeadMode = ref<'on' | 'off'>('on');
const arrangerPlayFrac = ref<number | null>(null);
const activeArrangerVariant = computed(() => {
  const p = arrangerPayload.value;
  if (!p) return null;
  return arrangerLeadMode.value === 'on' ? p.leadOn : p.leadOff;
});

const ARRANGER_NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
function formatMidiLabel(midi: number): string {
  const oct = Math.floor(midi / 12) - 1;
  return `${ARRANGER_NOTE_NAMES[((midi % 12) + 12) % 12]}${oct}`;
}

const arrangerRollLayout = computed(() => {
  const p = arrangerPayload.value;
  const variant = activeArrangerVariant.value;
  if (!p || !variant) return null;
  const padL = 58;
  const padR = 16;
  const width = 920;
  const plotW = width - padL - padR;
  const totalMs = Math.max(500, variant.totalSec * 1000);
  const toX = (ms: number) => padL + (Math.max(0, Math.min(totalMs, ms)) / totalMs) * plotW;

  const phoneTop = 10;
  const phoneH = 44;
  const rollTop = 64;
  const rowH = 18;
  const minMidi = p.minMidi;
  const maxMidi = p.maxMidi;
  const rows: number[] = [];
  for (let m = maxMidi; m >= minMidi; m--) rows.push(m);
  const rollH = rows.length * rowH;
  const height = rollTop + rollH + 18;

  const midiToY = (midiVal: number) => rollTop + (maxMidi - midiVal + 0.5) * rowH;
  const hzToY = (hz: number) => midiToY(69 + 12 * Math.log2(Math.max(10, hz) / 440));

  const f0Cmds: string[] = [];
  let penDown = false;
  for (const pt of variant.f0Curve) {
    if (!Number.isFinite(pt.hz) || pt.hz <= 0) {
      penDown = false;
      continue;
    }
    const px = toX(pt.tMs).toFixed(1);
    const py = hzToY(pt.hz).toFixed(1);
    f0Cmds.push(`${penDown ? 'L' : 'M'} ${px} ${py}`);
    penDown = true;
  }

  return {
    width,
    height,
    padL,
    plotW,
    phoneTop,
    phoneH,
    rollTop,
    rowH,
    rollH,
    rows,
    totalMs,
    toX,
    midiToY,
    f0Path: f0Cmds.join(' '),
  };
});

function playArrangerVariant(mode: 'on' | 'off'): void {
  const p = arrangerPayload.value;
  if (!p) return;
  arrangerLeadMode.value = mode;
  const variant = mode === 'on' ? p.leadOn : p.leadOff;
  const key = mode === 'on' ? 'leadOn' : 'leadOff';
  if (playingKey.value === key) {
    stopAudio();
    arrangerPlayFrac.value = null;
    return;
  }
  arrangerPlayFrac.value = 0;
  playCachedAudio(
    key,
    (frac) => {
      arrangerPlayFrac.value = frac >= 1 ? null : frac;
    },
    variant.totalSec,
  );
}

// 8. Studio Cinema + Transition + Beat-Sync Sandbox (Real 《长恨歌》 Audio + Real VTL Contours)
const stagePayload = computed(() =>
  payload.value?.kind === 'stage-cinema' ? (payload.value as StageCinemaViewPayload) : null,
);

function formatStageVocalNotice(note: string): string {
  if (note.includes('重新演一遍') || note.includes('歌唱合成')) return note;
  return t('gdm.stg.vocalTip', { note });
}

const stageBeatGrid = computed<StageBeatGrid | null>(() => {
  const p = stagePayload.value;
  if (!p) return null;
  return {
    bpm: p.bpm,
    t0Sec: p.t0Sec,
    beatIntervalSec: 60 / Math.max(40, p.bpm),
    confidence: p.confidence,
    beatsSmp: p.beatTimesSec.map((s) => Math.round(s * SAMPLE_RATE_HZ)),
    strongHitsSmp: p.strongHitSec.map((s) => Math.round(s * SAMPLE_RATE_HZ)),
    sourceLabel: p.sourceTitle,
  };
});

function strokeCanvasContour(
  ctx: CanvasRenderingContext2D,
  pts: Array<[number, number]> | undefined,
  toX: (x: number) => number,
  toY: (y: number) => number,
  close = false,
  fill = false,
): void {
  if (!pts || pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(toX(pts[0][0]), toY(pts[0][1]));
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(toX(pts[i][0]), toY(pts[i][1]));
  }
  if (close) ctx.closePath();
  if (fill) ctx.fill();
  ctx.stroke();
}

function drawStageDemoCanvas(): void {
  const canvas = stageCanvasRef.value;
  const p = stagePayload.value;
  if (!canvas || !p) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = 1920;
  const h = 1080;
  const dur = Math.max(1, p.durationSec);
  const tSec = Math.max(0, Math.min(dur, stageTimeSec.value));
  const tSmp = Math.round(tSec * SAMPLE_RATE_HZ);
  const grid = stageBeatGrid.value;

  const lookSpec = getStageLookSpec(stageLook.value);
  const cs = getComputedStyle(canvas);
  const colAccent = lookSpec.accent;
  const colText = lookSpec.ink;
  const colMuted = lookSpec.ink;
  const colWarn = cs.getPropertyValue('--danger').trim() || cs.getPropertyValue('--warning').trim() || lookSpec.accent;
  const colPanel = lookSpec.fill;
  const colBorder = lookSpec.accent;

  const cfg: StageCinemaConfig = {
    ...DEFAULT_STAGE_CINEMA,
    look: stageLook.value,
    gridFloor: stageGridFloor.value,
    camera: stageCamera.value,
    cameraStrength: 1.15,
    handheldAmp: stageCamera.value === 'none' ? 0 : 0.25,
    vignette: 0.28,
    grain: 0.22,
    halation: 0.35,
    rhythmFx: stageRhythm.value,
    rhythmIntensity: 0.72,
    outro: stageOutro.value,
    outroSec: 1.15,
    outroTitle: 'VoxFigura Studio',
    outroSubtitle: p.hasVocal
      ? t('gdm.stg.outroVocal')
      : t('gdm.stg.outroBgm'),
  };

  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(canvas.width / w, canvas.height / h);

  // V0: Stage look & perspective grid floor
  drawStageLookBackdrop(ctx, w, h, cfg, 1, 1, tSec);

  // Global camera pose + rhythm pulse/slam
  const pose = evaluateCameraPose(cfg, tSec, dur, grid);
  ctx.save();
  ctx.translate(w / 2 + pose.txPx, h / 2 + pose.tyPx);
  ctx.rotate((pose.rotDeg * Math.PI) / 180);
  ctx.scale(pose.scale, pose.scale);
  ctx.translate(-w / 2, -h / 2);

  // V1 + V3 content wrapped in real Canvas 2D clip transition (0..dur)
  const transState = computeClipTransitionState(
    tSmp,
    0,
    Math.round(dur * SAMPLE_RATE_HZ),
    { inType: stageTransition.value, outType: stageTransition.value, durationMs: 700 },
  );

  renderWithCanvasTransition(
    ctx,
    w,
    h,
    transState,
    () => {
      // V1: Real 9-part VTL 65-section sagittal vocal-tract contour card
      const cx = w * 0.5;
      const cy = h * 0.41;
      const cardW = 840;
      const cardH = 470;
      const frames = p.tractFrames;
      const tractCycleSec = Math.max(0.4, frames[frames.length - 1]?.t ?? 0.85);
      const lookupT = p.tractLoops === false ? tSec : (tSec % tractCycleSec);
      let fIdx = 0;
      while (fIdx < frames.length - 1 && frames[fIdx + 1].t <= lookupT) fIdx++;
      const curFrame = frames[fIdx] ?? frames[0];

      ctx.save();
      ctx.globalAlpha = 0.34;
      ctx.fillStyle = colPanel;
      ctx.beginPath();
      ctx.roundRect(cx - cardW / 2, cy - cardH / 2, cardW, cardH, 28);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = colBorder;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(cx - cardW / 2, cy - cardH / 2, cardW, cardH, 28);
      ctx.stroke();

      // Map real VTL cm coordinates (x in [-4.2, 7.6], -y in [-2.6, 7.6]) into card box uniformly
      const vtlW = 11.8;
      const vtlH = 10.2;
      const scale = Math.min((cardW - 80) / vtlW, (cardH - 96) / vtlH);
      const originX = cx - (vtlW * scale) / 2;
      const originY = cy - cardH / 2 + 74;
      const toX = (xCm: number) => originX + (xCm + 4.2) * scale;
      const toY = (yCm: number) => originY + (-yCm + 2.6) * scale;

      if (curFrame?.contours) {
        const c = curFrame.contours;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // Walls (upper/lower cover, uvula, epiglottis)
        ctx.globalAlpha = 0.72;
        ctx.strokeStyle = colMuted;
        ctx.lineWidth = 5.5;
        for (const k of ['upper_cover', 'lower_cover', 'palate', 'pharynx_back', 'uvula', 'epiglottis']) {
          strokeCanvasContour(ctx, c[k], toX, toY);
        }

        // Teeth
        ctx.globalAlpha = 0.52;
        ctx.fillStyle = colText;
        ctx.strokeStyle = colMuted;
        ctx.lineWidth = 3;
        for (const k of ['upper_teeth', 'lower_teeth']) {
          strokeCanvasContour(ctx, c[k], toX, toY, true, true);
        }

        // Lips
        ctx.globalAlpha = 0.94;
        ctx.strokeStyle = colWarn;
        ctx.lineWidth = 7;
        for (const k of ['upper_lip', 'lower_lip']) {
          strokeCanvasContour(ctx, c[k], toX, toY);
        }

        // Tongue
        ctx.globalAlpha = 1;
        ctx.strokeStyle = colAccent;
        ctx.lineWidth = 9.5;
        strokeCanvasContour(ctx, c.tongue, toX, toY);
      }

      // Header telemetry inside vocal-tract card
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = colText;
      ctx.font = '700 22px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      if (curFrame?.contours) {
        const pitchLabel = curFrame.f0 !== null && curFrame.f0 !== undefined ? `${curFrame.f0} Hz` : t('gdm.unvoicedF0');
        ctx.fillText(
          t('gdm.stg.canvasTelemetry', { pitch: pitchLabel, pr: curFrame.prPa ?? 0 }),
          cx - cardW / 2 + 28,
          cy - cardH / 2 + 44,
          Math.max(120, cardW - 270),
        );
      } else {
        ctx.fillText(
          p.hasVocal ? t('gdm.stg.canvasNoFrames') : t('gdm.stg.canvasNoVocal'),
          cx - cardW / 2 + 28,
          cy - cardH / 2 + 44,
          Math.max(120, cardW - 270),
        );
        ctx.save();
        ctx.globalAlpha = 0.72;
        ctx.fillStyle = colMuted;
        ctx.font = '500 22px "Noto Sans SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(
          p.hasVocal
            ? t('gdm.stg.canvasNoFramesSub')
            : t('gdm.stg.canvasNoVocalSub'),
          cx,
          cy + 16,
          cardW - 96,
        );
        ctx.restore();
      }
      ctx.globalAlpha = 0.78;
      ctx.fillStyle = colMuted;
      ctx.font = '500 20px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`${tSec.toFixed(2)}s / ${dur.toFixed(2)}s`, cx + cardW / 2 - 28, cy - cardH / 2 + 44);
      ctx.restore();

      // Subtitle rendered via production stage-caption kernel (stageLyricTokens + drawStageCaption)
      const durSmp = Math.round(dur * SAMPLE_RATE_HZ);
      const rawSyllables = p.syllables && p.syllables.length > 0 ? p.syllables : null;
      const syllableOrder: string[] = [];
      const syllablesMap: Clip['syllables'] = {};
      if (rawSyllables) {
        rawSyllables.forEach((syl, idx) => {
          const id = `s${idx}`;
          const startSmp = Math.max(0, Math.min(durSmp - 1, Math.round(syl.startSec * SAMPLE_RATE_HZ)));
          const endSmp = Math.max(startSmp + 1, Math.min(durSmp, Math.round(syl.endSec * SAMPLE_RATE_HZ)));
          syllableOrder.push(id);
          syllablesMap[id] = {
            id,
            text: syl.text,
            ipa: [syl.ipa.replace(/^\[|\]$/g, '')],
            start_smp: startSmp,
            end_smp: endSmp,
            nucleus_index: 0,
            anchor: { policy: 'speech_timing', lead_ms: 0, bias_ms: 0 },
            segments: [],
            targets: [],
            overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
          };
        });
      } else {
        syllableOrder.push('s0');
        syllablesMap.s0 = {
          id: 's0',
          text: p.lyricText,
          ipa: [p.ipaText.replace(/^\[|\]$/g, '')],
          start_smp: 0,
          end_smp: durSmp,
          nucleus_index: 0,
          anchor: { policy: 'speech_timing', lead_ms: 0, bias_ms: 0 },
          segments: [],
          targets: [],
          overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
        };
      }
      const demoClip: Clip = {
        id: 'guide_stage_caption_clip',
        kind: 'phrase',
        voice_id: 'JD2',
        start_smp: 0,
        end_smp: durSmp,
        syllable_order: syllableOrder,
        syllables: syllablesMap,
      };
      const firstSylSmp = syllablesMap[syllableOrder[0]]?.start_smp ?? 0;
      const lastSylSmp = syllablesMap[syllableOrder[syllableOrder.length - 1]]?.end_smp ?? durSmp;
      const captionLocalSmp = Math.max(firstSylSmp, Math.min(Math.max(firstSylSmp, lastSylSmp - 1), tSmp));
      const revealMode: SubtitleStyleConfig['reveal_mode'] = rawSyllables ? 'char_by_char' : 'word';
      const tokens = stageLyricTokens(demoClip, captionLocalSmp, revealMode, { startSmp: 0, endSmp: durSmp })
        .map((tok) => ({ ...tok, color: tok.lit ? colAccent : colText }));
      const captionStyle: SubtitleStyleConfig = {
        font_family: '"VC Noto Serif SC","Microsoft YaHei",sans-serif',
        font_size_px: 56,
        tilt_deg: 0,
        reveal_mode: revealMode,
        text_color: colText,
        highlight_color: colAccent,
        show_ipa: true,
        show_translation: false,
        safe_margin_px: [96, 54],
      };
      drawStageCaption(ctx, tokens, captionStyle, 56, w / 2, h * 0.79, { karaokeFill: true });
    },
    109,
  );

  ctx.restore();

  // Post polish: rhythm overlays, halation, vignette, deterministic grain, montage outro
  drawStagePostPolish(ctx, w, h, cfg, tSec, dur, grid);
  ctx.restore();
}

function seekStageTime(sec: number): void {
  const dur = stagePayload.value?.durationSec ?? 5.71;
  const clamped = Number(Math.max(0, Math.min(dur, sec)).toFixed(2));
  stageTimeSec.value = clamped;
  if (stageAudio && Number.isFinite(stageAudio.duration)) {
    stageAudio.currentTime = Math.min(stageAudio.duration - 0.02, clamped);
  }
}

function toggleStagePlayback(): void {
  if (stagePlaying.value) {
    stopStagePlayback();
    return;
  }
  stopAudio();
  const dur = stagePayload.value?.durationSec ?? 5.71;
  if (stageTimeSec.value >= dur - 0.08) stageTimeSec.value = 0;

  const bgmBuf = cached.value?.audios?.bgm ?? cached.value?.audios?.mix;
  if (bgmBuf) {
    const blob = new Blob([bgmBuf], { type: detectAudioMimeType(bgmBuf) });
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    stageAudio = audio;
    stageAudioUrl = url;
    audio.onended = () => {
      if (disposed || stageAudio !== audio) return;
      stageTimeSec.value = dur;
      drawStageDemoCanvas();
      stopStagePlayback();
    };
    audio.onerror = () => stopStagePlayback();
    audio.currentTime = Math.max(0, stageTimeSec.value);
    void audio.play().catch(() => {
      // If autoplay/playback fails, keep visual clock running cleanly without audio lock
      if (stageAudio === audio) {
        stageAudio = null;
      }
    });
  }

  stagePlaying.value = true;
  stageLastTs = performance.now();
  const tick = (now: number) => {
    if (disposed || !stagePlaying.value) return;
    if (stageAudio && !stageAudio.paused && !stageAudio.ended) {
      stageTimeSec.value = Number(Math.min(dur, stageAudio.currentTime).toFixed(3));
    } else {
      const dt = Math.min(0.1, (now - stageLastTs) / 1000);
      stageLastTs = now;
      const next = stageTimeSec.value + dt;
      if (next >= dur) {
        stageTimeSec.value = dur;
        drawStageDemoCanvas();
        stopStagePlayback();
        return;
      }
      stageTimeSec.value = Number(next.toFixed(3));
    }
    drawStageDemoCanvas();
    stageRaf = requestAnimationFrame(tick);
  };
  stageRaf = requestAnimationFrame(tick);
}

watch(
  [stagePayload, stageLook, stageGridFloor, stageCamera, stageTransition, stageRhythm, stageOutro, stageTimeSec, locale, proseRevision],
  () => {
    if (!stagePayload.value) return;
    drawStageDemoCanvas();
  },
  { flush: 'post' },
);

// 9. Explore
const explorePayload = computed(() => payload.value?.kind === 'explore-compare' ? payload.value as ExploreCompareDemoPayload : null);

// ECharts option builders (explicit matching itemStyle + readable 12-13px typography)
function buildIpaTransferChart(ct: ChartThemeTokens): EChartsCoreOption {
  void proseRevision.value;
  const items = ipaPayload.value?.items ?? [];
  if (!items.length) return {};
  return {
    tooltip: { trigger: 'axis', backgroundColor: ct.tooltipBg, borderColor: ct.border, textStyle: { color: ct.text, fontSize: 13 } },
    legend: { top: 4, left: 'center', icon: 'roundRect', itemWidth: 18, itemHeight: 4, textStyle: { color: ct.text, fontSize: 12.5 } },
    grid: { left: 54, right: 20, top: 48, bottom: 40 },
    xAxis: {
      type: 'value',
      name: t('gdm.ch.freqHz'),
      min: 0,
      max: 4500,
      nameLocation: 'middle',
      nameGap: 24,
      nameTextStyle: { color: ct.muted, fontSize: 12 },
      axisLabel: { color: ct.muted, fontSize: 12 },
      splitLine: { lineStyle: { color: ct.gridLine } },
    },
    yAxis: {
      type: 'value',
      name: t('gdm.ch.respDb'),
      nameTextStyle: { color: ct.muted, fontSize: 12 },
      axisLabel: { color: ct.muted, fontSize: 12 },
      splitLine: { lineStyle: { color: ct.gridLine } },
    },
    series: items.map((it, idx) => {
      const c = ct.series[idx % ct.series.length];
      return {
        name: t('gdm.ch.f2Tag', { label: it.label, f2: it.f2Hz }),
        type: 'line',
        smooth: true,
        symbol: 'none',
        lineStyle: { width: 2.4, color: c },
        itemStyle: { color: c },
        data: it.transferFn.map((p) => [p.f_hz, p.db]),
      };
    }),
  };
}

function buildM27TrajectoryChart(ct: ChartThemeTokens): EChartsCoreOption {
  void proseRevision.value;
  const m = m27Payload.value;
  if (!m) return {};
  return {
    tooltip: { trigger: 'axis', backgroundColor: ct.tooltipBg, borderColor: ct.border, textStyle: { color: ct.text, fontSize: 13 } },
    legend: { top: 4, left: 'center', icon: 'roundRect', itemWidth: 18, itemHeight: 4, textStyle: { color: ct.text, fontSize: 12.5 } },
    grid: { left: 54, right: 56, top: 48, bottom: 36 },
    xAxis: {
      type: 'category',
      data: m.timesSec.map((v) => `${v}s`),
      axisLabel: { color: ct.muted, fontSize: 12 },
    },
    yAxis: [
      { type: 'value', name: t('gdm.ch.posCm'), nameTextStyle: { color: ct.muted, fontSize: 12 }, axisLabel: { color: ct.muted, fontSize: 12 }, splitLine: { lineStyle: { color: ct.gridLine } } },
      { type: 'value', name: t('gdm.ch.pitchHz'), nameTextStyle: { color: ct.muted, fontSize: 12 }, axisLabel: { color: ct.muted, fontSize: 12 }, splitLine: { show: false } },
    ],
    series: [
      { name: t('gdm.ch.tcx'), type: 'line', smooth: true, symbol: 'none', lineStyle: { width: 2.4, color: ct.series[0] }, itemStyle: { color: ct.series[0] }, data: m.tcx },
      { name: t('gdm.ch.ld'), type: 'line', smooth: true, symbol: 'none', lineStyle: { width: 2.4, color: ct.series[1] }, itemStyle: { color: ct.series[1] }, data: m.ld },
      { name: t('gdm.ch.invF0'), type: 'line', yAxisIndex: 1, smooth: true, symbol: 'none', lineStyle: { width: 2.0, type: 'dashed', color: ct.series[2] }, itemStyle: { color: ct.series[2] }, data: m.f0 },
    ],
  };
}

function buildMixerChart(ct: ChartThemeTokens): EChartsCoreOption {
  void proseRevision.value;
  const m = mixerPayload.value;
  if (!m) return {};
  if (mixerChartTab.value === 'gate') {
    return {
      tooltip: { trigger: 'axis', backgroundColor: ct.tooltipBg, borderColor: ct.border, textStyle: { color: ct.text, fontSize: 13 } },
      legend: { top: 4, left: 'center', icon: 'roundRect', itemWidth: 18, itemHeight: 4, textStyle: { color: ct.text, fontSize: 12.5 } },
      grid: { left: 56, right: 24, top: 48, bottom: 38 },
      xAxis: {
        type: 'category',
        data: m.timesSec.map((s) => `${s}s`),
        axisLabel: { color: ct.muted, fontSize: 12 },
      },
      yAxis: {
        type: 'value',
        name: t('gdm.ch.gateY'),
        min: 0,
        max: 1.08,
        nameTextStyle: { color: ct.muted, fontSize: 12 },
        axisLabel: { color: ct.muted, fontSize: 12 },
        splitLine: { lineStyle: { color: ct.gridLine } },
      },
      series: [
        {
          name: t('gdm.ch.gateVoiced'),
          type: 'line',
          smooth: true,
          symbol: 'none',
          lineStyle: { width: 2.2, type: 'dashed', color: ct.series[1] },
          itemStyle: { color: ct.series[1] },
          areaStyle: { color: ct.series[1], opacity: 0.12 },
          data: m.voicedGate,
        },
        {
          name: t('gdm.ch.gateEff'),
          type: 'line',
          smooth: true,
          symbol: 'none',
          lineStyle: { width: 2.8, color: ct.series[0] },
          itemStyle: { color: ct.series[0] },
          data: m.effectiveWeight,
        },
      ],
    };
  }
  return {
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, backgroundColor: ct.tooltipBg, borderColor: ct.border, textStyle: { color: ct.text, fontSize: 13 } },
    legend: { top: 4, left: 'center', icon: 'roundRect', itemWidth: 16, itemHeight: 8, textStyle: { color: ct.text, fontSize: 12 } },
    grid: { left: 56, right: 58, top: 56, bottom: 36 },
    xAxis: {
      type: 'category',
      data: m.regimes.map((r) => r.label),
      axisLabel: { color: ct.muted, fontSize: 12, interval: 0 },
    },
    yAxis: [
      { type: 'value', name: t('gdm.ch.srcPct'), max: 110, nameTextStyle: { color: ct.muted, fontSize: 12 }, axisLabel: { color: ct.muted, fontSize: 12, formatter: '{value}%' }, splitLine: { lineStyle: { color: ct.gridLine } } },
      { type: 'value', name: t('gdm.ch.caCm2'), max: 0.18, nameTextStyle: { color: ct.muted, fontSize: 12 }, axisLabel: { color: ct.muted, fontSize: 12 }, splitLine: { show: false } },
    ],
    series: [
      { name: t('gdm.ch.raPct'), type: 'bar', barMaxWidth: 18, itemStyle: { color: ct.series[1], borderRadius: [4, 4, 0, 0] }, data: m.regimes.map((r) => r.raPct) },
      { name: t('gdm.ch.regPct'), type: 'bar', barMaxWidth: 18, itemStyle: { color: ct.series[3], borderRadius: [4, 4, 0, 0] }, data: m.regimes.map((r) => r.regPct ?? 0) },
      { name: t('gdm.ch.aspPct'), type: 'bar', barMaxWidth: 18, itemStyle: { color: ct.series[6], borderRadius: [4, 4, 0, 0] }, data: m.regimes.map((r) => r.aspGPct ?? 0) },
      { name: t('gdm.ch.dpPct'), type: 'bar', barMaxWidth: 18, itemStyle: { color: ct.series[2], borderRadius: [4, 4, 0, 0] }, data: m.regimes.map((r) => r.dpPct ?? 0) },
      { name: t('gdm.ch.caCm2'), type: 'line', yAxisIndex: 1, smooth: false, symbol: 'circle', symbolSize: 9, lineStyle: { width: 2.5, color: ct.series[0] }, itemStyle: { color: ct.series[0] }, data: m.regimes.map((r) => r.caCm2) },
    ],
  };
}

function buildContinuumChart(ct: ChartThemeTokens): EChartsCoreOption {
  void proseRevision.value;
  const steps = contPayload.value?.steps ?? [];
  if (!steps.length) return {};
  return {
    tooltip: { trigger: 'axis', backgroundColor: ct.tooltipBg, borderColor: ct.border, textStyle: { color: ct.text, fontSize: 13 } },
    legend: { top: 4, left: 'center', textStyle: { color: ct.text, fontSize: 12.5 } },
    grid: { left: 58, right: 20, top: 46, bottom: 36 },
    xAxis: {
      type: 'category',
      data: steps.map((s) => t('gdm.ch.stepN', { n: s.index + 1 })),
      axisLabel: { color: ct.muted, fontSize: 12 },
    },
    yAxis: {
      type: 'value',
      name: t('gdm.ch.formantHz'),
      nameTextStyle: { color: ct.muted, fontSize: 12 },
      axisLabel: { color: ct.muted, fontSize: 12 },
      splitLine: { lineStyle: { color: ct.gridLine } },
    },
    series: [
      { name: 'F1', type: 'line', smooth: true, symbol: 'circle', symbolSize: 7, lineStyle: { width: 2.3, color: ct.series[1] }, itemStyle: { color: ct.series[1] }, data: steps.map((s) => s.f1Hz) },
      { name: 'F2', type: 'line', smooth: true, symbol: 'circle', symbolSize: 8, lineStyle: { width: 2.7, color: ct.series[0] }, itemStyle: { color: ct.series[0] }, data: steps.map((s) => s.f2Hz) },
      { name: 'F3', type: 'line', smooth: true, symbol: 'circle', symbolSize: 7, lineStyle: { width: 2.1, type: 'dashed', color: ct.series[2] }, itemStyle: { color: ct.series[2] }, data: steps.map((s) => s.f3Hz) },
    ],
  };
}

function buildDialectChart(ct: ChartThemeTokens): EChartsCoreOption {
  void proseRevision.value;
  const c = activeDialectCase.value;
  if (!c) return {};
  const isDurationCase = c.id === 'yue-checked';
  const rawTones = c.rawTones.join('+');
  const sandhiTones = c.sandhiTones.join('+');
  return {
    tooltip: { trigger: 'axis', backgroundColor: ct.tooltipBg, borderColor: ct.border, textStyle: { color: ct.text, fontSize: 13 } },
    legend: { top: 4, left: 'center', icon: 'roundRect', itemWidth: 18, itemHeight: 4, textStyle: { color: ct.text, fontSize: 12.5 } },
    grid: { left: 56, right: 20, top: 48, bottom: 38 },
    xAxis: {
      type: 'category',
      data: c.timesMs.map((ms) => `${ms}ms`),
      axisLabel: { color: ct.muted, fontSize: 12 },
    },
    yAxis: {
      type: 'value',
      name: t('gdm.ch.f0Hz'),
      nameTextStyle: { color: ct.muted, fontSize: 12 },
      axisLabel: { color: ct.muted, fontSize: 12 },
      splitLine: { lineStyle: { color: ct.gridLine } },
    },
    series: [
      {
        name: isDurationCase ? t('gdm.ch.diaBaseDur', { tones: rawTones }) : t('gdm.ch.diaBase', { tones: rawTones }),
        type: 'line',
        smooth: true,
        connectNulls: false,
        symbol: 'none',
        lineStyle: { width: 2.2, type: 'dashed', color: ct.series[7] },
        itemStyle: { color: ct.series[7] },
        data: c.rawF0Hz.map((v) => (Number.isFinite(v) ? v : null)),
      },
      {
        name: isDurationCase ? t('gdm.ch.diaSanDur', { tones: sandhiTones }) : t('gdm.ch.diaSan', { tones: sandhiTones }),
        type: 'line',
        smooth: true,
        connectNulls: false,
        symbol: 'none',
        lineStyle: { width: 2.9, color: ct.series[0] },
        itemStyle: { color: ct.series[0] },
        data: c.sandhiF0Hz.map((v) => (Number.isFinite(v) ? v : null)),
      },
    ],
  };
}

function buildStageBeatChart(ct: ChartThemeTokens): EChartsCoreOption {
  void proseRevision.value;
  const s = stagePayload.value;
  if (!s) return {};
  const strongSet = new Set(s.strongHitSec.map((v) => v.toFixed(2)));
  const strongLbl = t('gdm.ch.strongBeat');
  const markLines = s.beatTimesSec.map((sec) => {
    const isStrong = strongSet.has(sec.toFixed(2));
    return {
      xAxis: sec,
      lineStyle: {
        color: isStrong ? ct.series[0] : ct.series[2],
        width: isStrong ? 2.2 : 1.2,
        type: isStrong ? ('solid' as const) : ('dashed' as const),
      },
      label: isStrong
        ? { show: true, formatter: strongLbl, color: ct.series[0], fontSize: 11.5, position: 'insideEndTop' as const }
        : { show: false },
    };
  });
  return {
    tooltip: {
      trigger: 'axis',
      backgroundColor: ct.tooltipBg,
      borderColor: ct.border,
      textStyle: { color: ct.text, fontSize: 13 },
    },
    grid: { left: 52, right: 20, top: 38, bottom: 40 },
    xAxis: {
      type: 'value',
      name: t('gdm.ch.timeS'),
      min: 0,
      max: s.durationSec,
      nameLocation: 'middle',
      nameGap: 24,
      nameTextStyle: { color: ct.muted, fontSize: 12 },
      axisLabel: { color: ct.muted, fontSize: 12 },
      splitLine: { lineStyle: { color: ct.gridLine } },
    },
    yAxis: {
      type: 'value',
      name: t('gdm.ch.envY'),
      min: 0,
      max: 1.15,
      nameTextStyle: { color: ct.muted, fontSize: 12 },
      axisLabel: { color: ct.muted, fontSize: 12 },
      splitLine: { lineStyle: { color: ct.gridLine } },
    },
    series: [
      {
        name: t('gdm.ch.envSeries'),
        type: 'line',
        smooth: true,
        symbol: 'none',
        lineStyle: { width: 2.3, color: ct.series[1] },
        itemStyle: { color: ct.series[1] },
        areaStyle: { color: ct.series[1], opacity: 0.16 },
        data: s.envelopeTimesSec.map((sec, i) => [sec, s.envelopeValues[i] ?? 0]),
        markLine: {
          silent: true,
          symbol: ['none', 'none'],
          data: markLines,
        },
      },
    ],
  };
}

function buildExploreChart(ct: ChartThemeTokens): EChartsCoreOption {
  void proseRevision.value;
  const ex = explorePayload.value;
  if (!ex) return {};
  return {
    tooltip: { trigger: 'axis', backgroundColor: ct.tooltipBg, borderColor: ct.border, textStyle: { color: ct.text, fontSize: 13 } },
    legend: { top: 4, left: 'center', icon: 'roundRect', itemWidth: 18, itemHeight: 4, textStyle: { color: ct.text, fontSize: 12.5 } },
    grid: { left: 54, right: 20, top: 46, bottom: 38 },
    xAxis: {
      type: 'value',
      name: t('gdm.ch.freqHz'),
      min: 0,
      max: 4500,
      nameLocation: 'middle',
      nameGap: 24,
      nameTextStyle: { color: ct.muted, fontSize: 12 },
      axisLabel: { color: ct.muted, fontSize: 12 },
      splitLine: { lineStyle: { color: ct.gridLine } },
    },
    yAxis: {
      type: 'value',
      name: t('gdm.ch.respDb'),
      nameTextStyle: { color: ct.muted, fontSize: 12 },
      axisLabel: { color: ct.muted, fontSize: 12 },
      splitLine: { lineStyle: { color: ct.gridLine } },
    },
    series: [
      { name: t('gdm.ch.f2Tag', { label: ex.left.label, f2: ex.left.f2Hz }), type: 'line', smooth: true, symbol: 'none', lineStyle: { width: 2.5, color: ct.series[0] }, itemStyle: { color: ct.series[0] }, data: ex.left.transferFn.map((p) => [p.f_hz, p.db]) },
      { name: t('gdm.ch.f2Tag', { label: ex.right.label, f2: ex.right.f2Hz }), type: 'line', smooth: true, symbol: 'none', lineStyle: { width: 2.5, color: ct.series[2] }, itemStyle: { color: ct.series[2] }, data: ex.right.transferFn.map((p) => [p.f_hz, p.db]) },
    ],
  };
}
</script>

<template>
  <section class="demo-card selectable">
    <header class="demo-head">
      <div class="demo-title-wrap">
        <span class="tree-tag">{{ t('gdm.badgeLive') }}</span>
        <strong>{{ spec.title }}</strong>
      </div>
      <div class="demo-head-actions">
        <span v-if="rerunToast" class="demo-rerun-toast" role="status" aria-live="polite">
          <IconSvg name="check" :size="12" />
          <span>{{ rerunToast }}</span>
        </span>
        <span v-if="cached" class="demo-status-badge mono" :class="{ hit: fromCacheBadge, fresh: !fromCacheBadge }">
          {{ fromCacheBadge ? t('gdm.badgeHit') : t('gdm.badgeFresh') }} · {{ cached.computeMs }} ms
        </span>
        <button
          v-if="running"
          type="button"
          class="btn xs danger"
          @click="cancelRunNow"
        >
          <IconSvg name="close" :size="12" />
          <span>{{ t('gdm.cancel') }}</span>
        </button>
        <button
          type="button"
          class="btn sm primary"
          :disabled="running"
          @click="runDemoNow(true)"
        >
          <IconSvg :name="running ? 'refresh' : 'play'" :size="13" />
          <span>{{ running ? t('gdm.running') : cached ? t('gdm.rerun') : spec.buttonLabel }}</span>
        </button>
        <button
          v-if="cached"
          type="button"
          class="btn xs"
          :disabled="running"
          :title="t('gdm.clearTitle')"
          @click="clearThisCache"
        >
          <IconSvg name="trash" :size="12" />
          <span>{{ t('gdm.clear') }}</span>
        </button>
      </div>
    </header>

    <p class="demo-sub muted">{{ spec.subtitle }}</p>

    <div v-if="spec.tip" class="demo-tip-strip">
      <IconSvg name="info" :size="14" />
      <span>{{ spec.tip }}</span>
    </div>

    <div v-if="errorMsg" class="demo-error">
      <IconSvg name="warn" :size="15" />
      <div>
        <strong>{{ t('gdm.errHead') }}</strong>
        <p>{{ t('gdm.errTail', { msg: errorMsg }) }}</p>
      </div>
    </div>

    <!-- Empty prompt before first run -->
    <div v-if="!cached && !running && !errorMsg" class="demo-empty">
      <IconSvg name="sparkles" :size="15" />
      <span>
        {{ t('gdm.emptyHint', { btn: spec.buttonLabel }) }}
      </span>
    </div>

    <!-- Cached Interactive Result Views -->
    <div v-if="cached" class="demo-result">
      <div class="demo-meta-bar mono muted">
        <span>{{ t('gdm.srcLabel', { src: cleanGuideLabel(cached.engineLabel) }) }}</span>
        <span>{{ t('gdm.cacheTime', { time: new Date(cached.createdAt).toLocaleString() }) }}</span>
      </div>

      <!-- 1. ResearchMainView: VoQS 4-way real calibrated cards + synced sagittal tract motion -->
      <div v-if="mainPayload && activeVoqsClip && activeVoqsFrame" class="demo-body-grid">
        <div class="demo-left-col">
          <div class="demo-audio-list">
            <div
              v-for="clip in mainPayload.clips"
              :key="clip.id"
              class="demo-audio-row clickable"
              :class="{ active: activeVoqsClip.id === clip.id }"
              @click="selectAndPlayVoqs(clip.id)"
            >
              <button
                type="button"
                class="btn xs primary"
                @click.stop="selectAndPlayVoqs(clip.id)"
              >
                <IconSvg :name="playingKey === clip.id ? 'stop' : 'play'" :size="12" />
                <span>{{ playingKey === clip.id ? t('gdm.stop') : t('gdm.play') }}</span>
              </button>
              <strong>{{ clip.label }}</strong>
              <code class="mono demo-code">{{ clip.notation }}</code>
              <span class="demo-row-note">{{ clip.glottisNote }}</span>
            </div>
          </div>
        </div>
        <div class="demo-svg-panel">
          <div class="demo-scrub-row">
            <span class="mono">
              {{ t('gdm.voqsFrameStat', {
                label: activeVoqsClip.label,
                t: activeVoqsFrame.t,
                pitch: activeVoqsFrame.f0 !== null ? `${activeVoqsFrame.f0} Hz` : t('gdm.unvoicedF0'),
                xb: activeVoqsFrame.xbCm ?? activeVoqsClip.xbCm,
                ca: activeVoqsFrame.caCm2 ?? activeVoqsClip.caCm2,
                ra: activeVoqsFrame.raPct ?? activeVoqsClip.raPct,
              }) }}
            </span>
            <input
              v-model.number="activeVoqsFrameIdx"
              type="range"
              min="0"
              :max="Math.max(0, activeVoqsClip.frames.length - 1)"
              step="1"
              :style="rangeFillStyle(activeVoqsFrameIdx, 0, Math.max(0, activeVoqsClip.frames.length - 1))"
            />
          </div>
          <svg viewBox="-4.2 -2.6 11.8 10.2" class="demo-tract-svg" :aria-label="t('gdm.tractSvgAria')">
            <path v-for="(d, i) in renderContourEntries(activeVoqsFrame.contours).walls" :key="`w${i}`" :d="d" class="t-wall" />
            <path v-for="(d, i) in renderContourEntries(activeVoqsFrame.contours).teeth" :key="`t${i}`" :d="d" class="t-teeth" />
            <path v-for="(d, i) in renderContourEntries(activeVoqsFrame.contours).lips" :key="`l${i}`" :d="d" class="t-lip" />
            <path :d="renderContourEntries(activeVoqsFrame.contours).tongue" class="t-tongue" />
          </svg>
        </div>
      </div>

      <!-- 2. IpaPlusView: Real Reference Library /i/ vs /y/ vs /u/ -->
      <div v-else-if="ipaPayload && activeIpaItem" class="demo-stack">
        <div class="demo-pill-row">
          <button
            v-for="(item, idx) in ipaPayload.items"
            :key="item.symbol"
            type="button"
            class="btn sm"
            :class="{ active: activeIpaIdx === idx }"
            @click="activeIpaIdx = idx"
          >
            <span>{{ item.label }}</span>
          </button>
          <button
            v-if="activeIpaItem.hasRecordedAudio"
            type="button"
            class="btn sm primary"
            @click="playCachedAudio(`${activeIpaItem.symbol}_rec`, undefined, 0.9)"
          >
            <IconSvg :name="playingKey === `${activeIpaItem.symbol}_rec` ? 'stop' : 'play'" :size="12" />
            <span>{{ t('gdm.ipa.playRec', { sym: activeIpaItem.symbol }) }}</span>
          </button>
          <button
            v-if="activeIpaItem.hasReconAudio"
            type="button"
            class="btn sm"
            @click="playCachedAudio(`${activeIpaItem.symbol}_recon`, undefined, 0.9)"
          >
            <IconSvg :name="playingKey === `${activeIpaItem.symbol}_recon` ? 'stop' : 'play'" :size="12" />
            <span>{{ t('gdm.ipa.playRecon', { sym: activeIpaItem.symbol }) }}</span>
          </button>
        </div>
        <div class="demo-body-grid">
          <div class="demo-svg-panel">
            <div class="demo-svg-cap mono">
              <span>{{ t('gdm.ipa.cap', { label: activeIpaItem.label, sec: activeIpaItem.coreSec, amin: activeIpaItem.aminCm2 }) }}</span>
            </div>
            <div class="demo-svg-metrics mono">
              <span v-if="activeIpaItem.recordedF1Hz !== null">
                {{ t('gdm.ipa.recFormants', { f1: activeIpaItem.recordedF1Hz, f2: activeIpaItem.recordedF2Hz, f3: activeIpaItem.recordedF3Hz !== null ? ` · F3 ${activeIpaItem.recordedF3Hz}` : '' }) }}
              </span>
              <span>
                {{ t('gdm.ipa.modFormants', { f1: activeIpaItem.f1Hz, f2: activeIpaItem.f2Hz, f3: activeIpaItem.f3Hz }) }}
              </span>
            </div>
            <svg viewBox="-4.2 -2.6 11.8 10.2" class="demo-tract-svg">
              <path v-for="(d, i) in renderContourEntries(activeIpaItem.contours).walls" :key="`iw${i}`" :d="d" class="t-wall" />
              <path v-for="(d, i) in renderContourEntries(activeIpaItem.contours).teeth" :key="`it${i}`" :d="d" class="t-teeth" />
              <path v-for="(d, i) in renderContourEntries(activeIpaItem.contours).lips" :key="`il${i}`" :d="d" class="t-lip" />
              <path :d="renderContourEntries(activeIpaItem.contours).tongue" class="t-tongue" />
            </svg>
          </div>
          <TechChart
            :title="t('gdm.ipa.chT')"
            :subtitle="t('gdm.ipa.chSub')"
            :badge="t('gdm.ipa.chBadge')"
            :height="280"
            :revision="chartRev"
            :option-builder="buildIpaTransferChart"
          />
        </div>
      </div>

      <!-- 3. M27ReconstructView: Real Human + Synced Tract Motion -->
      <div v-else-if="m27Payload" class="demo-stack">
        <div class="demo-pill-row">
          <span class="tree-tag mono">{{ m27Payload.sourceTitle }}</span>
          <button type="button" class="btn sm primary" @click="playM27Stream('source')">
            <IconSvg :name="playingKey === 'source' ? 'stop' : 'play'" :size="12" />
            <span>{{ t('gdm.m27.playSrc') }}</span>
          </button>
          <button v-if="cached.audios?.vtl" type="button" class="btn sm" @click="playM27Stream('vtl')">
            <IconSvg :name="playingKey === 'vtl' ? 'stop' : 'play'" :size="12" />
            <span>{{ t('gdm.m27.playVtl') }}</span>
          </button>
          <button v-if="cached.audios?.neural" type="button" class="btn sm" @click="playM27Stream('neural')">
            <IconSvg :name="playingKey === 'neural' ? 'stop' : 'play'" :size="12" />
            <span>{{ t('gdm.m27.playNeural') }}</span>
          </button>
          <span v-else class="demo-hint-text">{{ t('gdm.m27.noNeural') }}</span>
        </div>
        <div v-if="m27Payload.alignmentNote" class="demo-note-box">
          <strong>{{ t('gdm.m27.alignHead') }}</strong>
          <p>{{ m27Payload.alignmentNote }}</p>
        </div>
        <div v-if="m27Payload.alignedPhones.length" class="demo-align-strip">
          <div
            v-for="(ph, idx) in m27Payload.alignedPhones"
            :key="idx"
            class="demo-align-chip mono"
            :class="{ sil: ph.isSil }"
          >
            <strong>{{ ph.ipa }}</strong>
            <span>{{ ph.startSec }}–{{ ph.endSec }}s</span>
          </div>
        </div>
        <div class="demo-body-grid">
          <div v-if="activeM27Frame" class="demo-svg-panel">
            <div class="demo-scrub-row">
              <span class="mono">{{ t('gdm.m27.scrubStat', { t: activeM27Frame.t, pitch: activeM27Frame.f0 !== null ? `${activeM27Frame.f0} Hz` : t('gdm.unvoicedF0') }) }}</span>
              <input
                v-model.number="activeM27FrameIdx"
                type="range"
                min="0"
                :max="Math.max(0, m27Payload.frames.length - 1)"
                step="1"
                :style="rangeFillStyle(activeM27FrameIdx, 0, Math.max(0, m27Payload.frames.length - 1))"
              />
            </div>
            <svg viewBox="-4.2 -2.6 11.8 10.2" class="demo-tract-svg">
              <path v-for="(d, i) in renderContourEntries(activeM27Frame.contours).walls" :key="`mw${i}`" :d="d" class="t-wall" />
              <path v-for="(d, i) in renderContourEntries(activeM27Frame.contours).teeth" :key="`mt${i}`" :d="d" class="t-teeth" />
              <path v-for="(d, i) in renderContourEntries(activeM27Frame.contours).lips" :key="`ml${i}`" :d="d" class="t-lip" />
              <path :d="renderContourEntries(activeM27Frame.contours).tongue" class="t-tongue" />
            </svg>
          </div>
          <TechChart
            :title="t('gdm.m27.chT')"
            :subtitle="t('gdm.m27.chSub')"
            :badge="t('gdm.m27.chBadge')"
            :height="280"
            :revision="chartRev"
            :option-builder="buildM27TrajectoryChart"
          />
        </div>
      </div>

      <!-- 4. VoiceMixerView: Real Human First Clause Voice Morph Demo -->
      <div v-else-if="mixerPayload" class="demo-stack">
        <div class="demo-pill-row">
          <span class="tree-tag mono">{{ mixerPayload.sourceWord }} · {{ mixerPayload.synthLabel }}</span>
          <button
            v-if="cached.audios?.orig"
            type="button"
            class="btn sm primary"
            @click="playCachedAudio('orig', undefined, mixerPayload.durationSec)"
          >
            <IconSvg :name="playingKey === 'orig' ? 'stop' : 'play'" :size="12" />
            <span>{{ t('gdm.m27.playSrc') }}</span>
          </button>
          <button
            v-if="mixerPayload.hasBaseline && cached.audios?.baseline"
            type="button"
            class="btn sm"
            @click="playCachedAudio('baseline', undefined, mixerPayload.durationSec)"
          >
            <IconSvg :name="playingKey === 'baseline' ? 'stop' : 'play'" :size="12" />
            <span>{{ t('gdm.mix.playBase') }}</span>
          </button>
          <div class="seg control-seg" role="group" :aria-label="t('gdm.mix.chartAria')">
            <button type="button" :class="{ active: mixerChartTab === 'gate' }" @click="mixerChartTab = 'gate'">{{ t('gdm.mix.tabGate') }}</button>
            <button type="button" :class="{ active: mixerChartTab === 'presets' }" @click="mixerChartTab = 'presets'">{{ t('gdm.mix.tabPresets', { n: mixerPayload.regimes.length }) }}</button>
          </div>
        </div>
        <div class="demo-cont-grid">
          <button
            v-for="r in mixerPayload.regimes"
            :key="r.presetId"
            type="button"
            class="demo-cont-cell"
            :class="{ active: activeMixerRegime === r.presetId, playing: playingKey === r.presetId }"
            @click="playMixerRegime(r.presetId)"
          >
            <strong>{{ playingKey === r.presetId ? t('gdm.mix.playingPrefix') : '' }}{{ r.label }}</strong>
            <span class="demo-cell-pitch">{{ formatMixerPitchHint(r) }}</span>
            <span class="demo-cell-desc">{{ r.note }}</span>
          </button>
        </div>
        <TechChart
          :title="mixerChartTab === 'gate'
            ? t('gdm.mix.gateT')
            : t('gdm.mix.presetsT', { n: mixerPayload.regimes.length })"
          :subtitle="mixerChartTab === 'gate'
            ? t('gdm.mix.gateSub')
            : t('gdm.mix.presetsSub')"
          :badge="mixerChartTab === 'gate' ? t('gdm.mix.gateBadge') : t('gdm.mix.presetsBadge', { n: mixerPayload.regimes.length })"
          :height="285"
          :revision="`${mixerChartTab}:${chartRev}`"
          :option-builder="buildMixerChart"
        />
      </div>

      <!-- 5. ContinuumView: Real 8-step 「算」 <-> 「swan」 with endpoint recordings -->
      <div v-else-if="contPayload && activeContStep" class="demo-stack">
        <div class="demo-pill-row">
          <span class="tree-tag mono">{{ t('gdm.cont.pill', { sec: contPayload.equalizedDurationSec, n: contPayload.steps.length }) }}</span>
          <button
            v-if="cached.audios?.endpointA"
            type="button"
            class="btn sm primary"
            @click="playCachedAudio('endpointA', undefined, contPayload.equalizedDurationSec)"
          >
            <IconSvg :name="playingKey === 'endpointA' ? 'stop' : 'play'" :size="12" />
            <span>{{ t('gdm.cont.playA', { label: contPayload.endpointALabel }) }}</span>
          </button>
          <button
            v-if="cached.audios?.endpointB"
            type="button"
            class="btn sm"
            @click="playCachedAudio('endpointB', undefined, contPayload.equalizedDurationSec)"
          >
            <IconSvg :name="playingKey === 'endpointB' ? 'stop' : 'play'" :size="12" />
            <span>{{ t('gdm.cont.playB', { label: contPayload.endpointBLabel }) }}</span>
          </button>
        </div>
        <div v-if="contPayload.fallbackNote" class="demo-warn-strip">
          <IconSvg name="info" :size="14" />
          <span>{{ contPayload.fallbackNote }}</span>
        </div>
        <div class="demo-cont-grid">
          <button
            v-for="st in contPayload.steps"
            :key="st.index"
            type="button"
            class="demo-cont-cell"
            :class="{ active: activeContinuumIdx === st.index, playing: playingKey === `s${st.index}` }"
            @click="playContinuumStep(st.index)"
          >
            <strong class="mono">{{ t('gdm.cont.cellLbl', { n: st.index + 1, label: st.label }) }}</strong>
            <span class="mono demo-cell-meta">F2 {{ st.f2Hz }} Hz</span>
          </button>
        </div>
        <div class="demo-body-grid">
          <div v-if="activeContFrame" class="demo-svg-panel">
            <div class="demo-scrub-row">
              <span class="mono">
                {{ t('gdm.cont.scrubStat', { n: activeContStep.index + 1, label: activeContStep.label, t: activeContFrame.t, f2: activeContStep.f2Hz }) }}
              </span>
              <input
                v-model.number="activeContinuumFrameIdx"
                type="range"
                min="0"
                :max="Math.max(0, activeContStep.frames.length - 1)"
                step="1"
                :style="rangeFillStyle(activeContinuumFrameIdx, 0, Math.max(0, activeContStep.frames.length - 1))"
              />
            </div>
            <svg viewBox="-4.2 -2.6 11.8 10.2" class="demo-tract-svg">
              <path v-for="(d, i) in renderContourEntries(activeContFrame.contours).walls" :key="`cw${i}`" :d="d" class="t-wall" />
              <path v-for="(d, i) in renderContourEntries(activeContFrame.contours).teeth" :key="`ct${i}`" :d="d" class="t-teeth" />
              <path v-for="(d, i) in renderContourEntries(activeContFrame.contours).lips" :key="`cl${i}`" :d="d" class="t-lip" />
              <path :d="renderContourEntries(activeContFrame.contours).tongue" class="t-tongue" />
            </svg>
          </div>
          <TechChart
            :title="t('example.gdm.cont.chT')"
            :subtitle="t('gdm.cont.chSub')"
            :badge="t('gdm.cont.chBadge')"
            :height="275"
            :revision="chartRev"
            :option-builder="buildContinuumChart"
          />
        </div>
      </div>

      <!-- 6. DialectView: Real Dialect Tone Sandhi & Pitch Contour -->
      <div v-else-if="dialectPayload && activeDialectCase" class="demo-stack">
        <div class="demo-pill-row">
          <button
            v-for="(c, idx) in dialectPayload.cases"
            :key="c.id"
            type="button"
            class="btn sm"
            :class="{ active: activeSandhiIdx === idx }"
            @click="activeSandhiIdx = idx"
          >
            <span>{{ c.title }}</span>
          </button>
        </div>
        <div class="demo-note-box">
          <div class="demo-note-head">
            <strong>{{ activeDialectCase.phrase }}</strong>
            <span class="tree-tag mono">{{ activeDialectCase.packName }}</span>
          </div>
          <p class="mono">{{ activeDialectCase.ruleSummary }}</p>
        </div>
        <div v-if="activeDialectCase.rewrittenTraces.length" class="demo-align-strip">
          <div
            v-for="(trace, tIdx) in activeDialectCase.rewrittenTraces"
            :key="tIdx"
            class="demo-align-chip mono"
            :class="{ sil: !activeDialectCase.checkedFlags[tIdx] && trace.includes('保留本调') }"
          >
            <span>{{ trace }}</span>
          </div>
        </div>
        <TechChart
          :title="t('gdm.dia.chT', { title: activeDialectCase.title })"
          :subtitle="t('gdm.dia.chSub')"
          :badge="t('gdm.dia.chBadge')"
          :height="285"
          :revision="`${activeDialectCase.id}:${chartRev}`"
          :option-builder="buildDialectChart"
        />
      </div>

      <!-- 7. ArrangerView: Real Built-in 「长恨歌」 Pipeline Piano Roll & Pre-beat A/B Demo -->
      <div v-else-if="arrangerPayload && activeArrangerVariant && arrangerRollLayout" class="demo-stack">
        <div class="demo-pill-row">
          <span class="tree-tag mono">{{ arrangerPayload.songTitle }} · 1={{ arrangerPayload.tonic }} · BPM {{ arrangerPayload.bpm }}</span>
          <div class="seg control-seg" role="group" :aria-label="t('gdm.arr.aria')">
            <button
              type="button"
              :class="{ active: arrangerLeadMode === 'on' }"
              @click="arrangerLeadMode = 'on'"
            >{{ t('gdm.arr.leadOn') }}</button>
            <button
              type="button"
              :class="{ active: arrangerLeadMode === 'off' }"
              @click="arrangerLeadMode = 'off'"
            >{{ t('gdm.arr.leadOff') }}</button>
          </div>
          <button
            v-if="arrangerPayload.leadOn.hasAudio"
            type="button"
            class="btn sm"
            :class="{ primary: arrangerLeadMode === 'on' || playingKey === 'leadOn' }"
            @click="playArrangerVariant('on')"
          >
            <IconSvg :name="playingKey === 'leadOn' ? 'stop' : 'play'" :size="12" />
            <span>{{ playingKey === 'leadOn' ? t('gdm.arr.stopSing') : t('gdm.arr.playOn') }}</span>
          </button>
          <button
            v-if="arrangerPayload.leadOff.hasAudio"
            type="button"
            class="btn sm"
            :class="{ primary: arrangerLeadMode === 'off' || playingKey === 'leadOff' }"
            @click="playArrangerVariant('off')"
          >
            <IconSvg :name="playingKey === 'leadOff' ? 'stop' : 'play'" :size="12" />
            <span>{{ playingKey === 'leadOff' ? t('gdm.arr.stopSing') : t('gdm.arr.playOff') }}</span>
          </button>
        </div>

        <div class="demo-pill-row">
          <code class="mono demo-code">{{ arrangerPayload.scoreText }}</code>
          <span class="demo-hint-text">{{ t('gdm.arr.compileStat', { sec: activeArrangerVariant.totalSec, n: arrangerPayload.notes.length }) }}</span>
        </div>

        <p v-if="arrangerPayload.audioStatusNote" class="demo-arr-note">
          {{ arrangerPayload.audioStatusNote }}
        </p>

        <div class="demo-roll-wrap">
          <svg
            :viewBox="`0 0 ${arrangerRollLayout.width} ${arrangerRollLayout.height}`"
            class="demo-roll-svg"
            :aria-label="t('example.gdm.arr.svgAria')"
          >
            <!-- Top lane label -->
            <text x="6" :y="arrangerRollLayout.phoneTop + 16" class="r-meta">{{ t('gdm.arr.svgChar') }}</text>
            <text x="6" :y="arrangerRollLayout.phoneTop + 36" class="r-meta">{{ t('gdm.arr.svgPhone') }}</text>

            <!-- Pitch rows & labels -->
            <g v-for="(midi, rIdx) in arrangerRollLayout.rows" :key="midi">
              <rect
                :x="arrangerRollLayout.padL"
                :y="arrangerRollLayout.rollTop + rIdx * arrangerRollLayout.rowH"
                :width="arrangerRollLayout.plotW"
                :height="arrangerRollLayout.rowH"
                class="r-row-bg"
                :class="{ 'is-black': [1, 3, 6, 8, 10].includes(midi % 12) }"
              />
              <text
                x="52"
                :y="arrangerRollLayout.rollTop + rIdx * arrangerRollLayout.rowH + 13"
                text-anchor="end"
                class="r-key-lbl"
              >{{ formatMidiLabel(midi) }}</text>
            </g>

            <!-- Beat lines spanning both phoneme lane and piano roll -->
            <line
              v-for="(beatMs, bIdx) in arrangerPayload.beatTimesMs"
              :key="`b${bIdx}`"
              :x1="arrangerRollLayout.toX(beatMs)"
              :y1="arrangerRollLayout.phoneTop"
              :x2="arrangerRollLayout.toX(beatMs)"
              :y2="arrangerRollLayout.rollTop + arrangerRollLayout.rollH"
              class="r-beat-line"
              :class="{ 'is-bar': bIdx % 4 === 0 }"
            />

            <!-- Real compiled syllable & phoneme segments in top lane -->
            <g v-for="(syl, sIdx) in activeArrangerVariant.syllables" :key="`s${sIdx}`">
              <rect
                :x="arrangerRollLayout.toX(syl.startMs)"
                :y="arrangerRollLayout.phoneTop"
                :width="Math.max(8, arrangerRollLayout.toX(syl.endMs) - arrangerRollLayout.toX(syl.startMs))"
                height="20"
                rx="3"
                class="r-syl-box"
              />
              <text
                :x="arrangerRollLayout.toX(syl.startMs) + 4"
                :y="arrangerRollLayout.phoneTop + 14"
                class="r-lbl"
              >{{ syl.char }}</text>

              <g v-for="(seg, pIdx) in syl.segments" :key="`p${sIdx}_${pIdx}`">
                <rect
                  :x="arrangerRollLayout.toX(seg.startMs)"
                  :y="arrangerRollLayout.phoneTop + 23"
                  :width="Math.max(4, arrangerRollLayout.toX(seg.endMs) - arrangerRollLayout.toX(seg.startMs))"
                  height="19"
                  rx="3"
                  :class="(seg.preBeat ?? (seg.role === 'onset' && seg.startMs < syl.beatStartMs))
                    ? 'r-onset'
                    : seg.role === 'nucleus'
                      ? 'r-nuc-seg'
                      : 'r-coda-seg'"
                />
                <text
                  v-if="arrangerRollLayout.toX(seg.endMs) - arrangerRollLayout.toX(seg.startMs) >= 10"
                  :x="(arrangerRollLayout.toX(seg.startMs) + arrangerRollLayout.toX(seg.endMs)) / 2"
                  :y="arrangerRollLayout.phoneTop + 36"
                  text-anchor="middle"
                  class="r-phone-lbl"
                >{{ seg.ipa }}</text>
              </g>
            </g>

            <!-- Real 11 note blocks at true MIDI rows -->
            <g v-for="(note, nIdx) in arrangerPayload.notes" :key="`n${nIdx}`">
              <rect
                :x="arrangerRollLayout.toX(note.startMs)"
                :y="arrangerRollLayout.midiToY(note.midi) - arrangerRollLayout.rowH / 2 + 2"
                :width="Math.max(6, arrangerRollLayout.toX(note.endMs) - arrangerRollLayout.toX(note.startMs))"
                :height="arrangerRollLayout.rowH - 4"
                rx="3.5"
                class="r-nucleus"
                :class="{ 'is-cont': note.isContinuation }"
              />
              <text
                v-if="!note.isContinuation && arrangerRollLayout.toX(note.endMs) - arrangerRollLayout.toX(note.startMs) >= 16"
                :x="arrangerRollLayout.toX(note.startMs) + 4"
                :y="arrangerRollLayout.midiToY(note.midi) + 4"
                class="r-note-txt"
              >{{ note.char }}</text>
            </g>

            <!-- Real continuous pitch curve -->
            <path v-if="arrangerRollLayout.f0Path" :d="arrangerRollLayout.f0Path" class="r-f0-path" />

            <!-- Live playback cursor -->
            <line
              v-if="arrangerPlayFrac !== null"
              :x1="arrangerRollLayout.toX(arrangerPlayFrac * arrangerRollLayout.totalMs)"
              :y1="arrangerRollLayout.phoneTop"
              :x2="arrangerRollLayout.toX(arrangerPlayFrac * arrangerRollLayout.totalMs)"
              :y2="arrangerRollLayout.rollTop + arrangerRollLayout.rollH"
              class="r-playhead"
            />
          </svg>
        </div>

        <div class="demo-align-strip">
          <div
            v-for="(syl, idx) in activeArrangerVariant.syllables"
            :key="`chip${idx}`"
            class="demo-align-chip"
            :class="{ sil: syl.leadMs === 0 }"
          >
            <strong>{{ syl.char }}</strong>
            <span class="mono muted">[{{ syl.ipa }}]</span>
            <span class="mono">{{ syl.leadMs > 0 ? t('gdm.arr.leadMs', { ms: syl.leadMs }) : t('gdm.arr.onBeat') }}</span>
          </div>
        </div>

        <p class="demo-arr-credit">
          {{ t('gdm.arr.creditPre', { credit: arrangerPayload.credit }) }}
          <strong class="demo-inline-strong">CHIMERA</strong>{{ t('example.gdm.arr.creditMid') }}<code class="mono">jamesondh/chimera-vocal-synth</code>{{ t('example.gdm.arr.creditPost') }}
        </p>
      </div>

      <!-- 8. StudioStageView: Real 《长恨歌》 Audio + Real Vocal Tract Contours + Live Canvas 2D Cinema Sandbox -->
      <div v-else-if="stagePayload" class="demo-stack">
        <div class="demo-pill-row">
          <span class="tree-tag mono">
            {{ t('gdm.stg.pill', { title: cleanGuideLabel(stagePayload.sourceTitle), sBpm: stagePayload.scoreBpm, bpm: stagePayload.bpm, conf: Math.round(stagePayload.confidence * 100) }) }}
          </span>
          <button type="button" class="btn sm primary" @click="toggleStagePlayback">
            <IconSvg :name="stagePlaying ? 'stop' : 'play'" :size="12" />
            <span>{{ stagePlaying ? t('gdm.stg.pause') : (stagePayload.hasVocal ? t('gdm.stg.playVocal') : t('gdm.stg.playBgm')) }}</span>
          </button>
          <button type="button" class="btn xs" @click="seekStageTime(0.28)">{{ t('gdm.stg.seekIn') }}</button>
          <button type="button" class="btn xs" @click="seekStageTime(stagePayload.durationSec * 0.5)">{{ t('gdm.stg.seekMid') }}</button>
          <button type="button" class="btn xs" @click="seekStageTime(stagePayload.durationSec - 0.55)">{{ t('gdm.stg.seekOut') }}</button>
        </div>

        <div v-if="!stagePayload.hasVocal && stagePayload.vocalStatusNote" class="demo-warn-strip">
          <IconSvg name="info" :size="14" />
          <span>{{ formatStageVocalNotice(stagePayload.vocalStatusNote) }}</span>
        </div>

        <div class="demo-stage-wide">
          <div class="demo-svg-panel">
            <div class="demo-scrub-row">
              <span class="mono">
                {{ t('gdm.stg.canvasMeta', { cur: stageTimeSec.toFixed(2), dur: stagePayload.durationSec.toFixed(2) }) }}
              </span>
              <input
                :value="stageTimeSec"
                type="range"
                min="0"
                :max="stagePayload.durationSec"
                step="0.02"
                :style="rangeFillStyle(stageTimeSec, 0, stagePayload.durationSec)"
                @input="seekStageTime(Number(($event.target as HTMLInputElement).value))"
              />
            </div>
            <canvas
              ref="stageCanvasRef"
              width="960"
              height="540"
              class="demo-stage-canvas"
              :aria-label="t('gdm.stg.canvasAria')"
            />
            <div class="demo-stage-controls">
              <div class="demo-stage-row">
                <span class="muted">{{ t('gdm.stg.lblLook') }}</span>
                <button
                  v-for="[id, lbl] in stageLookChips"
                  :key="id"
                  type="button"
                  class="btn xs"
                  :class="{ active: stageLook === id }"
                  @click="stageLook = id"
                >{{ lbl }}</button>
                <button
                  type="button"
                  class="btn xs"
                  :class="{ active: stageGridFloor }"
                  @click="stageGridFloor = !stageGridFloor"
                >{{ t('gdm.stg.gridFloor') }}</button>
              </div>
              <div class="demo-stage-row">
                <span class="muted">{{ t('gdm.stg.lblCam') }}</span>
                <button
                  v-for="[id, lbl] in stageCameraChips"
                  :key="id"
                  type="button"
                  class="btn xs"
                  :class="{ active: stageCamera === id }"
                  @click="stageCamera = id"
                >{{ lbl }}</button>
              </div>
              <div class="demo-stage-row">
                <span class="muted">{{ t('gdm.stg.lblTrans') }}</span>
                <button
                  v-for="[id, lbl] in stageTransChips"
                  :key="id"
                  type="button"
                  class="btn xs"
                  :class="{ active: stageTransition === id }"
                  @click="stageTransition = id; seekStageTime(0.28)"
                >{{ lbl }}</button>
              </div>
              <div class="demo-stage-row">
                <span class="muted">{{ t('gdm.stg.lblRhy') }}</span>
                <button
                  v-for="[id, lbl] in stageRhythmChips"
                  :key="id"
                  type="button"
                  class="btn xs"
                  :class="{ active: stageRhythm === id }"
                  @click="stageRhythm = id"
                >{{ lbl }}</button>
                <span class="muted">{{ t('gdm.stg.lblOut') }}</span>
                <button
                  v-for="[id, lbl] in stageOutroChips"
                  :key="id"
                  type="button"
                  class="btn xs"
                  :class="{ active: stageOutro === id }"
                  @click="stageOutro = id; seekStageTime(stagePayload.durationSec - 0.55)"
                >{{ lbl }}</button>
              </div>
            </div>
          </div>

          <details class="demo-beat-fold">
            <summary>{{ t('gdm.stg.beatSum') }}</summary>
            <div class="demo-beat-fold-body">
              <TechChart
                :title="t('gdm.stg.chT')"
                :subtitle="t('gdm.stg.chSub')"
                :badge="t('gdm.stg.chBadge')"
                :height="260"
                :revision="chartRev"
                :option-builder="buildStageBeatChart"
              />
            </div>
          </details>
        </div>
      </div>

      <!-- 9. ExploreLabView: Dual Real Reference Comparison (/i/ vs /y/) -->
      <div v-else-if="explorePayload" class="demo-stack">
        <div class="demo-pill-row">
          <button
            v-if="explorePayload.left.hasRecordedAudio"
            type="button"
            class="btn sm primary"
            @click="playCachedAudio('left_rec', undefined, 0.9)"
          >
            <IconSvg :name="playingKey === 'left_rec' ? 'stop' : 'play'" :size="12" />
            <span>{{ t('gdm.exp.playRec', { label: explorePayload.left.label }) }}</span>
          </button>
          <button
            v-if="explorePayload.left.hasReconAudio"
            type="button"
            class="btn sm"
            @click="playCachedAudio('left_recon', undefined, 0.9)"
          >
            <IconSvg :name="playingKey === 'left_recon' ? 'stop' : 'play'" :size="12" />
            <span>{{ t('gdm.exp.playReconI') }}</span>
          </button>
          <button
            v-if="explorePayload.right.hasRecordedAudio"
            type="button"
            class="btn sm primary"
            @click="playCachedAudio('right_rec', undefined, 0.9)"
          >
            <IconSvg :name="playingKey === 'right_rec' ? 'stop' : 'play'" :size="12" />
            <span>{{ t('gdm.exp.playRec', { label: explorePayload.right.label }) }}</span>
          </button>
          <button
            v-if="explorePayload.right.hasReconAudio"
            type="button"
            class="btn sm"
            @click="playCachedAudio('right_recon', undefined, 0.9)"
          >
            <IconSvg :name="playingKey === 'right_recon' ? 'stop' : 'play'" :size="12" />
            <span>{{ t('gdm.exp.playReconY') }}</span>
          </button>
          <div class="seg control-seg" role="group" :aria-label="t('gdm.exp.viewAria')">
            <button type="button" :class="{ active: exploreViewMode === 'side' }" @click="exploreViewMode = 'side'">{{ t('gdm.exp.side') }}</button>
            <button type="button" :class="{ active: exploreViewMode === 'overlay' }" @click="exploreViewMode = 'overlay'">{{ t('gdm.exp.overlay') }}</button>
          </div>
        </div>
        <div v-if="exploreViewMode === 'side'" class="demo-explore-tracts">
          <div class="demo-svg-panel">
            <div class="demo-svg-cap mono">
              <span>{{ t('gdm.exp.lpCap', { label: explorePayload.left.label, lp: explorePayload.left.lp }) }}</span>
            </div>
            <div class="demo-svg-metrics mono">
              <span v-if="explorePayload.left.recordedF1Hz !== null">{{ t('gdm.exp.recF12', { f1: explorePayload.left.recordedF1Hz, f2: explorePayload.left.recordedF2Hz }) }}</span>
              <span>{{ t('gdm.exp.modF23', { f2: explorePayload.left.f2Hz, f3: explorePayload.left.f3Hz }) }}</span>
            </div>
            <svg viewBox="-4.2 -2.6 11.8 10.2" class="demo-tract-svg">
              <path v-for="(d, i) in renderContourEntries(explorePayload.left.contours).walls" :key="`elw${i}`" :d="d" class="t-wall" />
              <path v-for="(d, i) in renderContourEntries(explorePayload.left.contours).teeth" :key="`elt${i}`" :d="d" class="t-teeth" />
              <path v-for="(d, i) in renderContourEntries(explorePayload.left.contours).lips" :key="`ell${i}`" :d="d" class="t-lip" />
              <path :d="renderContourEntries(explorePayload.left.contours).tongue" class="t-tongue" />
            </svg>
          </div>
          <div class="demo-svg-panel">
            <div class="demo-svg-cap mono">
              <span>{{ t('gdm.exp.lpCap', { label: explorePayload.right.label, lp: explorePayload.right.lp }) }}</span>
            </div>
            <div class="demo-svg-metrics mono">
              <span v-if="explorePayload.right.recordedF1Hz !== null">{{ t('gdm.exp.recF12', { f1: explorePayload.right.recordedF1Hz, f2: explorePayload.right.recordedF2Hz }) }}</span>
              <span>{{ t('gdm.exp.modF23', { f2: explorePayload.right.f2Hz, f3: explorePayload.right.f3Hz }) }}</span>
            </div>
            <svg viewBox="-4.2 -2.6 11.8 10.2" class="demo-tract-svg">
              <path v-for="(d, i) in renderContourEntries(explorePayload.right.contours).walls" :key="`erw${i}`" :d="d" class="t-wall" />
              <path v-for="(d, i) in renderContourEntries(explorePayload.right.contours).teeth" :key="`ert${i}`" :d="d" class="t-teeth" />
              <path v-for="(d, i) in renderContourEntries(explorePayload.right.contours).lips" :key="`erl${i}`" :d="d" class="t-lip" />
              <path :d="renderContourEntries(explorePayload.right.contours).tongue" class="t-tongue" />
            </svg>
          </div>
        </div>
        <div v-else class="demo-svg-panel">
          <div class="demo-overlay-legend mono">
            <span class="demo-overlay-key">
              <span class="demo-overlay-swatch" aria-hidden="true" />
              <span>{{ t('gdm.exp.ovSolid', { label: explorePayload.left.label, lp: explorePayload.left.lp, f2: explorePayload.left.f2Hz }) }}</span>
            </span>
            <span class="demo-overlay-key">
              <span class="demo-overlay-swatch is-dashed" aria-hidden="true" />
              <span>{{ t('gdm.exp.ovDash', { label: explorePayload.right.label, lp: explorePayload.right.lp, f2: explorePayload.right.f2Hz }) }}</span>
            </span>
          </div>
          <svg viewBox="-4.2 -2.6 11.8 10.2" class="demo-tract-svg demo-tract-svg-overlay" :aria-label="t('gdm.exp.ovAria')">
            <path v-for="(d, i) in renderContourEntries(explorePayload.left.contours).teeth" :key="`eolt${i}`" :d="d" class="t-teeth" />
            <path v-for="(d, i) in renderContourEntries(explorePayload.left.contours).walls" :key="`eolw${i}`" :d="d" class="t-overlay-a-wall" />
            <path v-for="(d, i) in renderContourEntries(explorePayload.left.contours).lips" :key="`eoll${i}`" :d="d" class="t-overlay-a-lip" />
            <path :d="renderContourEntries(explorePayload.left.contours).tongue" class="t-overlay-a-tongue" />
            <path v-for="(d, i) in renderContourEntries(explorePayload.right.contours).walls" :key="`eorw${i}`" :d="d" class="t-overlay-b-wall" />
            <path v-for="(d, i) in renderContourEntries(explorePayload.right.contours).lips" :key="`eorl${i}`" :d="d" class="t-overlay-b-lip" />
            <path :d="renderContourEntries(explorePayload.right.contours).tongue" class="t-overlay-b-tongue" />
          </svg>
        </div>
        <TechChart
          :title="t('gdm.exp.chT')"
          :subtitle="t('gdm.exp.chSub')"
          :badge="t('gdm.exp.chBadge')"
          :height="275"
          :revision="chartRev"
          :option-builder="buildExploreChart"
        />
      </div>
    </div>
  </section>
</template>

<style scoped>
.demo-card {
  padding: 16px 18px;
  border-radius: var(--r-panel);
  border: 1px solid color-mix(in srgb, var(--accent) 32%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 26%, var(--panel));
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.demo-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.demo-title-wrap {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  font-size: var(--guide-fs-subhead, 1.04rem);
  line-height: 1.42;
}

.demo-head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.demo-status-badge {
  font-size: var(--guide-fs-meta, 0.86rem);
  padding: 3px 9px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: var(--ctrl-bg);
  color: var(--muted);
}

.demo-status-badge.hit {
  border-color: color-mix(in srgb, var(--success) 48%, var(--panel-border));
  color: var(--success);
}

.demo-status-badge.fresh {
  border-color: color-mix(in srgb, var(--accent) 48%, var(--panel-border));
  background: color-mix(in srgb, var(--accent) 10%, var(--ctrl-bg));
  color: var(--accent);
}

.demo-rerun-toast {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--guide-fs-meta);
  font-weight: 600;
  padding: 3px 10px;
  border-radius: var(--r-pill);
  border: var(--border-w) solid color-mix(in srgb, var(--success) 48%, var(--panel-border));
  background: color-mix(in srgb, var(--success) 14%, var(--panel));
  color: var(--success);
}

.demo-sub {
  margin: 0;
  font-size: var(--guide-fs-body, 1rem);
  line-height: 1.72;
  color: var(--guide-ink-body, color-mix(in srgb, var(--text) 88%, var(--muted)));
}

.demo-goal-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 10px;
}

.demo-note-box {
  padding: 11px 14px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: var(--ctrl-bg);
  font-size: var(--guide-fs-text, 0.95rem);
  line-height: 1.7;
}

.demo-note-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 4px;
}

.demo-note-box strong {
  display: block;
  margin-bottom: 4px;
  font-size: var(--guide-fs-body, 1rem);
  color: var(--text);
}

.demo-note-head strong {
  margin-bottom: 0;
}

.demo-note-box p {
  margin: 0;
  color: var(--guide-ink-body, color-mix(in srgb, var(--text) 88%, var(--muted)));
}

.demo-empty,
.demo-error {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-radius: var(--r-ctrl);
  border: 1px dashed var(--panel-border);
  background: color-mix(in srgb, var(--app) 50%, transparent);
  font-size: var(--guide-fs-text, 0.95rem);
  line-height: 1.65;
  color: var(--guide-ink-body, color-mix(in srgb, var(--text) 88%, var(--muted)));
}

.demo-error {
  border-style: solid;
  border-color: color-mix(in srgb, var(--warning) 48%, var(--panel-border));
  color: var(--text);
}

.demo-error p {
  margin: 4px 0 0;
  color: var(--guide-ink-body, color-mix(in srgb, var(--text) 88%, var(--muted)));
  font-size: var(--guide-fs-text, 0.95rem);
}

.demo-result {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-top: 8px;
  border-top: 1px solid var(--panel-border);
}

.demo-meta-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  font-size: var(--guide-fs-meta, 0.86rem);
}

.demo-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.demo-pill-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.demo-hint-text {
  font-size: var(--guide-fs-meta, 0.86rem);
  color: var(--muted);
}

.demo-body-grid {
  display: grid;
  grid-template-columns: minmax(280px, 1fr) minmax(320px, 1.35fr);
  gap: 12px;
  align-items: start;
}

.demo-explore-tracts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.demo-left-col {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.demo-audio-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.demo-audio-row {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: var(--ctrl-bg);
  font-size: var(--guide-fs-text, 0.95rem);
  line-height: 1.55;
}

.demo-row-note {
  color: var(--guide-ink-body, color-mix(in srgb, var(--text) 88%, var(--muted)));
  font-size: var(--guide-fs-meta, 0.86rem);
}

.demo-audio-row.clickable {
  cursor: pointer;
  transition: border-color var(--dur-fast) ease, background var(--dur-fast) ease;
}

.demo-audio-row.clickable:hover {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--panel-border));
}

.demo-audio-row.active {
  border-color: var(--accent);
  background: var(--selected);
}

.demo-code {
  padding: 2px 7px;
  border-radius: 4px;
  background: var(--selected);
  color: var(--accent);
  font-size: var(--guide-fs-code, 0.9rem);
}

.demo-svg-panel {
  padding: 10px 12px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: var(--ctrl-bg);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.demo-svg-cap,
.demo-scrub-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  font-size: var(--guide-fs-meta, 0.86rem);
  color: var(--guide-ink-body, color-mix(in srgb, var(--text) 88%, var(--muted)));
}

.demo-svg-metrics {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: var(--guide-fs-meta, 0.86rem);
  color: var(--text);
}

.demo-tract-svg {
  width: 100%;
  height: 225px;
  display: block;
}

.t-wall {
  fill: none;
  stroke: var(--muted);
  stroke-width: 0.14;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.t-teeth {
  fill: color-mix(in srgb, var(--text) 16%, transparent);
  stroke: var(--muted);
  stroke-width: 0.08;
}

.t-lip {
  fill: none;
  stroke: var(--danger);
  stroke-width: 0.16;
  stroke-linecap: round;
}

.t-tongue {
  fill: none;
  stroke: var(--accent);
  stroke-width: 0.22;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.demo-overlay-legend {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  font-size: var(--guide-fs-meta);
  color: var(--text);
}

.demo-overlay-key {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.demo-overlay-swatch {
  display: inline-block;
  width: 22px;
  height: 0;
  border-top: 2.5px solid var(--accent);
}

.demo-overlay-swatch.is-dashed {
  border-top-style: dashed;
  border-top-color: var(--warning);
}

.demo-tract-svg-overlay {
  height: 270px;
}

.t-overlay-a-wall {
  fill: none;
  stroke: color-mix(in srgb, var(--accent) 46%, var(--muted));
  stroke-width: 0.13;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.t-overlay-a-lip {
  fill: none;
  stroke: var(--accent);
  stroke-width: 0.19;
  stroke-linecap: round;
}

.t-overlay-a-tongue {
  fill: none;
  stroke: var(--accent);
  stroke-width: 0.24;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.t-overlay-b-wall {
  fill: none;
  stroke: color-mix(in srgb, var(--warning) 56%, var(--muted));
  stroke-width: 0.13;
  stroke-dasharray: 0.34 0.24;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.t-overlay-b-lip {
  fill: none;
  stroke: var(--warning);
  stroke-width: 0.19;
  stroke-dasharray: 0.36 0.22;
  stroke-linecap: round;
}

.t-overlay-b-tongue {
  fill: none;
  stroke: var(--warning);
  stroke-width: 0.24;
  stroke-dasharray: 0.42 0.24;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.demo-align-strip {
  display: flex;
  gap: 7px;
  flex-wrap: wrap;
}

.demo-align-chip {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--panel-border));
  background: var(--ctrl-bg);
  font-size: var(--guide-fs-meta, 0.86rem);
}

.demo-align-chip.sil {
  opacity: 0.72;
  border-style: dashed;
}

.demo-cont-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(156px, 1fr));
  gap: 8px;
}

.demo-cont-cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 4px;
  padding: 10px 9px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: var(--ctrl-bg);
  color: var(--text);
  cursor: pointer;
  font-size: var(--guide-fs-text, 0.95rem);
  line-height: 1.45;
}

.demo-cell-meta {
  font-size: var(--guide-fs-meta, 0.86rem);
  color: var(--muted);
}

.demo-cell-pitch {
  font-size: var(--guide-fs-meta);
  font-weight: 600;
  color: var(--accent);
  padding: 1px 7px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}

.demo-cell-desc {
  font-size: var(--guide-fs-meta, 0.86rem);
  color: var(--guide-ink-body, color-mix(in srgb, var(--text) 88%, var(--muted)));
  line-height: 1.5;
}

.demo-cont-cell.active {
  border-color: var(--accent);
  background: var(--selected);
}

.demo-cont-cell.playing {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 45%, transparent);
}

.demo-roll-wrap {
  padding: 10px 12px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: var(--ctrl-bg);
  overflow-x: auto;
}

.demo-roll-svg {
  width: 100%;
  min-width: 720px;
  height: auto;
  display: block;
}

.r-lbl {
  fill: var(--text);
  font-size: 11.5px;
  font-weight: 600;
}

.r-meta {
  fill: var(--muted);
  font-size: 10.5px;
  font-family: var(--font-mono, monospace);
}

.r-beat-line {
  stroke: var(--muted);
  stroke-width: 1;
  stroke-dasharray: 3 3;
  opacity: 0.45;
}

.r-beat-line.is-bar {
  stroke: var(--text);
  stroke-dasharray: none;
  opacity: 0.24;
}

.r-row-bg {
  fill: color-mix(in srgb, var(--panel) 52%, transparent);
  stroke: color-mix(in srgb, var(--panel-border) 55%, transparent);
  stroke-width: 0.6;
}

.r-row-bg.is-black {
  fill: color-mix(in srgb, var(--app) 76%, transparent);
}

.r-key-lbl {
  fill: var(--muted);
  font-size: 10px;
  font-family: var(--font-mono, monospace);
}

.r-syl-box {
  fill: color-mix(in srgb, var(--selected) 68%, var(--panel));
  stroke: color-mix(in srgb, var(--accent) 45%, var(--panel-border));
  stroke-width: 0.9;
}

.r-onset {
  fill: color-mix(in srgb, var(--warning) 44%, transparent);
  stroke: var(--warning);
  stroke-width: 1;
}

.r-nuc-seg {
  fill: color-mix(in srgb, var(--accent) 26%, var(--panel));
  stroke: color-mix(in srgb, var(--accent) 68%, var(--panel-border));
  stroke-width: 0.9;
}

.r-coda-seg {
  fill: color-mix(in srgb, var(--teal) 24%, var(--panel));
  stroke: color-mix(in srgb, var(--teal) 58%, var(--panel-border));
  stroke-width: 0.9;
}

.r-phone-lbl {
  fill: var(--text);
  font-size: 9.5px;
  font-family: var(--font-mono);
}

.r-nucleus {
  fill: color-mix(in srgb, var(--accent) 72%, transparent);
  stroke: var(--accent);
  stroke-width: 1.15;
}

.r-nucleus.is-cont {
  fill: color-mix(in srgb, var(--accent) 52%, transparent);
}

.r-note-txt {
  fill: var(--on-accent);
  font-size: 10px;
  font-weight: 700;
}

.r-f0-path {
  fill: none;
  stroke: var(--warning);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.r-playhead {
  stroke: var(--danger);
  stroke-width: 1.6;
}

.demo-arr-note {
  margin: 0;
  font-size: var(--guide-fs-text, 0.95rem);
  line-height: 1.65;
  color: var(--guide-ink-body, color-mix(in srgb, var(--text) 88%, var(--muted)));
}

.demo-arr-credit {
  margin: 0;
  font-size: var(--guide-fs-meta, 0.86rem);
  line-height: 1.62;
  color: var(--guide-ink-body, color-mix(in srgb, var(--text) 88%, var(--muted)));
}

.demo-inline-strong {
  color: var(--text);
}

.demo-stage-wide {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.demo-tip-strip {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 8px 11px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--selected) 28%, var(--panel));
  font-size: var(--guide-fs-text);
  line-height: 1.55;
  color: var(--text);
}

.demo-tip-strip :deep(.vc-icon) {
  color: var(--accent);
  margin-top: 2px;
}

.demo-warn-strip {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 8px 11px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid color-mix(in srgb, var(--warning) 44%, var(--panel-border));
  background: color-mix(in srgb, var(--warning) 12%, var(--panel));
  font-size: var(--guide-fs-text);
  line-height: 1.55;
  color: var(--text);
}

.demo-warn-strip :deep(.vc-icon) {
  color: var(--warning);
  margin-top: 2px;
}

.demo-beat-fold {
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: var(--ctrl-bg);
  padding: 8px 11px;
}

.demo-beat-fold summary {
  cursor: pointer;
  font-size: var(--guide-fs-meta);
  color: var(--muted);
  font-weight: 600;
}

.demo-beat-fold-body {
  padding-top: 10px;
}

.demo-stage-canvas {
  width: 100%;
  aspect-ratio: 16 / 9;
  display: block;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: var(--app);
}

.demo-stage-controls {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding-top: 4px;
}

.demo-stage-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: var(--guide-fs-meta, 0.86rem);
}

@media (max-width: 820px) {
  .demo-body-grid,
  .demo-explore-tracts {
    grid-template-columns: 1fr;
  }
}
</style>
