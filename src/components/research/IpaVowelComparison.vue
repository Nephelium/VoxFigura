<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import { ipaReferenceUrl } from '@/data/ipa-reference-library';
import { measureRecordingSilence, type RecordingSilence } from '@/data/recording-silence.js';
import {
  VOWEL_GAUSSIAN_STOPS,
  adaptVowelPointForSpeaker,
  computeAdaptedVowelViewport,
  computeCollectionLobanovStats,
  fetchSpeakerVowelSpace,
  formatVowelChartLabel,
  interpolateVowelTrackAt,
  isRoundedVowelSymbol,
  loadVowelMeasurements,
  lobanovNormalizeFormants,
  measureSavedVowelPoses,
  measureVowelFormantTrack,
  vowelSymbolKey,
  type LobanovAxisStats,
  type RecordedVowelFormants,
  type SpeakerVowelSpace,
  type VowelAdaptationMode,
  type VowelReferenceMode,
  type VowelTrackFrame,
} from '@/data/ipa-vowel-measurements';
import {
  speakerReferenceAudio,
  speakerReferenceId,
  speakerReferenceName,
} from '@/data/synthesis-speaker';
import { vowelAxisFraction, vowelAxisTicks, type VowelCoordinateScale } from './ptb-physics-charts';
import { currentLocale, t } from '@/i18n';
import '@/styles/acoustic-charts.css';

type Pose = Parameters<typeof measureSavedVowelPoses>[1][number];
type LivePoint = Pick<RecordedVowelFormants, 'symbol' | 'f1' | 'f2' | 'f3' | 'nasal'>;

const props = defineProps<{
  speaker: string;
  symbol: string;
  recording?: string;
  pose: Omit<Pose, 'symbol'> | null;
  trackRows?: readonly (readonly number[])[] | null;
  trackKey?: string;
  playing?: boolean;
  playbackTime?: number;
  dynamicActive?: boolean;
}>();

const emit = defineEmits<{ selectRecording: [id: string] }>();

interface VowelViewport {
  f2Hi: number;
  f2Lo: number;
  f1Lo: number;
  f1Hi: number;
}

// T-20: Tightened acoustic domain F2: 2450..450 Hz (L->R), F1: 180..860 Hz (T->B)
const DEFAULT_VIEW: VowelViewport = { f2Hi: 2450, f2Lo: 450, f1Lo: 180, f1Hi: 860 };
const DEFAULT_Z_VIEW = { z2Hi: 2.4, z2Lo: -2.4, z1Lo: -2.2, z1Hi: 2.2 } as const;
const PLOT = { left: 42, right: 392, top: 12, bottom: 182 } as const;
const PLOT_W = PLOT.right - PLOT.left;
const PLOT_H = PLOT.bottom - PLOT.top;
const VIEW_LIMITS = {
  f1: { min: 80, max: 1250, minSpan: 160, maxSpan: 1050 },
  f2: { min: 250, max: 3600, minSpan: 320, maxSpan: 3100 },
} as const;

const view = ref<VowelViewport>({ ...DEFAULT_VIEW });
const zView = ref<{ z2Hi: number; z2Lo: number; z1Lo: number; z1Hi: number }>({ ...DEFAULT_Z_VIEW });
const coordinateScale = ref<VowelCoordinateScale>('logarithmic');
const scaleOptions = computed<ReadonlyArray<SelectOption<VowelCoordinateScale>>>(() => [
  { value: 'logarithmic', label: t('research.ipa.vc.scale.log') },
  { value: 'linear', label: t('research.ipa.vc.scale.linear') },
]);
const adaptationMode = ref<VowelAdaptationMode>('raw');
const adaptationPinnedByUser = ref(false);
const adaptationOptions = computed<ReadonlyArray<SelectOption<VowelAdaptationMode>>>(() => [
  { value: 'raw', label: t('research.ipa.vc.norm.raw') },
  { value: 'speaker', label: t('research.ipa.vc.norm.speaker') },
  { value: 'lobanov', label: 'Lobanov Z' },
]);
const speakerSpace = shallowRef<SpeakerVowelSpace | null>(null);
const speakerSpaceLoading = ref(false);
const speakerSpaceError = ref('');

function onAdaptationModeChange(next: VowelAdaptationMode) {
  adaptationPinnedByUser.value = true;
  adaptationMode.value = next;
}

const isLobanov = computed(() => adaptationMode.value === 'lobanov');
const isSpeakerAdapted = computed(() => adaptationMode.value === 'speaker' && speakerSpace.value !== null);

const baseHzView = computed<VowelViewport>(() =>
  isSpeakerAdapted.value && adaptedRecordedRecords.value.length >= 3
    ? computeAdaptedVowelViewport(adaptedRecordedRecords.value)
    : DEFAULT_VIEW,
);

const isCustomView = computed(() => {
  if (isLobanov.value) {
    return (
      Math.abs(zView.value.z2Hi - DEFAULT_Z_VIEW.z2Hi) > 0.05 ||
      Math.abs(zView.value.z2Lo - DEFAULT_Z_VIEW.z2Lo) > 0.05 ||
      Math.abs(zView.value.z1Lo - DEFAULT_Z_VIEW.z1Lo) > 0.05 ||
      Math.abs(zView.value.z1Hi - DEFAULT_Z_VIEW.z1Hi) > 0.05
    );
  }
  const base = baseHzView.value;
  return (
    Math.abs(view.value.f2Hi - base.f2Hi) > 1 ||
    Math.abs(view.value.f2Lo - base.f2Lo) > 1 ||
    Math.abs(view.value.f1Lo - base.f1Lo) > 1 ||
    Math.abs(view.value.f1Hi - base.f1Hi) > 1
  );
});

function resetViewport() {
  if (isLobanov.value) {
    zView.value = { ...DEFAULT_Z_VIEW };
  } else {
    view.value = { ...baseHzView.value };
  }
}

const root = ref<HTMLElement>();
const svgEl = ref<SVGSVGElement>();
const visible = ref(false);
let observer: IntersectionObserver | undefined;

onMounted(() => {
  observer = new IntersectionObserver(([entry]) => {
    visible.value = entry.isIntersecting;
  });
  if (root.value) observer.observe(root.value);
});
onBeforeUnmount(() => observer?.disconnect());

const mode = ref<VowelReferenceMode>('recorded');
const showCompareList = ref(false);
const showSilence = ref(false);
const silence = shallowRef<RecordingSilence | null>(null);
const silenceStatus = ref('');
const recordedRecords = shallowRef<RecordedVowelFormants[]>([]);
const transferRecords = shallowRef<RecordedVowelFormants[]>([]);
const recordsLoading = ref(false);
const recordsLoaded = ref(false);
const isRecordsEmpty = computed(
  () => !recordsLoading.value && recordsLoaded.value && !recordedRecords.value.length && !transferRecords.value.length,
);
const message = computed(() => {
  if (recordsLoading.value) return t('research.ipa.vc.loading');
  if (!recordsLoaded.value) return '';
  const activeSet = mode.value === 'recorded' ? recordedRecords.value : transferRecords.value;
  if (!recordedRecords.value.length && !transferRecords.value.length) return t('research.ipa.vc.notLoaded');
  if (!activeSet.length) return t('research.ipa.vc.noPoints');
  return '';
});
const live = shallowRef<LivePoint | null>(null);
const liveMessage = ref('');
const trackFrames = shallowRef<Array<VowelTrackFrame | null>>([]);
const trackFps = ref(50);
const retry = ref(0);
const hoveredId = ref<string | null>(null);

const adaptedRecordedRecords = computed<RecordedVowelFormants[]>(() =>
  isSpeakerAdapted.value
    ? recordedRecords.value.map((r) => adaptVowelPointForSpeaker(r, speakerSpace.value))
    : recordedRecords.value,
);
const adaptedTransferRecords = computed<RecordedVowelFormants[]>(() =>
  isSpeakerAdapted.value
    ? transferRecords.value.map((r) => adaptVowelPointForSpeaker(r, speakerSpace.value))
    : transferRecords.value,
);

const lobanovStats = computed<LobanovAxisStats>(() => {
  if (speakerSpace.value?.lobanov_ref && mode.value === 'recorded') {
    return computeCollectionLobanovStats(recordedRecords.value.length >= 4 ? recordedRecords.value : []);
  }
  const src = mode.value === 'recorded' ? recordedRecords.value : transferRecords.value;
  return computeCollectionLobanovStats(src);
});

const references = computed(() =>
  mode.value === 'recorded' ? adaptedRecordedRecords.value : adaptedTransferRecords.value,
);

// Auto-switch to speaker-adaptive mode when the user picks a custom speaker voice (unless manually pinned)
watch(
  speakerReferenceId,
  (id) => {
    if (!adaptationPinnedByUser.value) {
      adaptationMode.value = id !== 'default' ? 'speaker' : 'raw';
    }
  },
  { immediate: true },
);

// Calibrate active speaker's acoustic vowel space whenever speaker or adaptation mode changes
watch(
  [speakerReferenceId, speakerReferenceAudio, adaptationMode, visible],
  async ([spkId, wavB64, adapt, show], _, cleanup) => {
    if (!show || adapt === 'raw') {
      speakerSpaceLoading.value = false;
      speakerSpaceError.value = '';
      if (adapt === 'raw') view.value = { ...DEFAULT_VIEW };
      return;
    }
    if (adapt === 'lobanov') {
      speakerSpaceLoading.value = false;
      speakerSpaceError.value = '';
      return;
    }
    const controller = new AbortController();
    let active = true;
    cleanup(() => {
      active = false;
      controller.abort();
    });
    speakerSpaceLoading.value = true;
    speakerSpaceError.value = '';
    try {
      const space = await fetchSpeakerVowelSpace(spkId, wavB64, controller.signal);
      if (!active || controller.signal.aborted) return;
      speakerSpace.value = space;
      // Smoothly fit viewport to the speaker's actual acoustic range
      if (recordedRecords.value.length >= 3) {
        const adapted = recordedRecords.value.map((r) => adaptVowelPointForSpeaker(r, space));
        view.value = computeAdaptedVowelViewport(adapted);
      }
    } catch {
      if (!active || controller.signal.aborted) return;
      speakerSpace.value = null;
      speakerSpaceError.value = t('research.ipa.vc.calibUnavailable');
    } finally {
      if (active) speakerSpaceLoading.value = false;
    }
  },
  { immediate: true },
);

const speakerAdaptationBadge = computed(() => {
  if (isLobanov.value) return t('research.ipa.vc.lobanovTag');
  if (adaptationMode.value === 'speaker') {
    if (speakerSpaceLoading.value) return t('research.ipa.vc.calibrating');
    if (speakerSpaceError.value) return speakerSpaceError.value;
    if (speakerSpace.value) {
      const avg = 0.5 * (speakerSpace.value.scale_ratio.f1 + speakerSpace.value.scale_ratio.f2);
      return `${speakerReferenceName.value} · ×${avg.toFixed(2)}`;
    }
  }
  return '';
});

const selected = computed(
  () =>
    references.value.find((p) => p.id === props.recording) ??
    references.value.find((p) => vowelSymbolKey(p.symbol) === vowelSymbolKey(props.symbol)),
);

interface VowelPairRow {
  id: string;
  symbol: string;
  rec?: RecordedVowelFormants;
  tr?: RecordedVowelFormants;
  dF1?: number;
  dF2?: number;
  dF3?: number;
}

const pairedRows = computed<VowelPairRow[]>(() => {
  const byId = new Map<string, VowelPairRow>();
  for (const r of adaptedRecordedRecords.value) {
    byId.set(r.id, { id: r.id, symbol: r.symbol, rec: r });
  }
  for (const t of adaptedTransferRecords.value) {
    const existing =
      byId.get(t.id) ??
      [...byId.values()].find((item) => vowelSymbolKey(item.symbol) === vowelSymbolKey(t.symbol));
    if (existing) {
      existing.tr = t;
    } else {
      byId.set(t.id, { id: t.id, symbol: t.symbol, tr: t });
    }
  }
  return [...byId.values()].map((row) => {
    const dF1 = row.rec && row.tr ? Math.round(row.tr.f1 - row.rec.f1) : undefined;
    const dF2 = row.rec && row.tr ? Math.round(row.tr.f2 - row.rec.f2) : undefined;
    const dF3 =
      row.rec?.f3 != null && row.tr?.f3 != null ? Math.round(row.tr.f3 - row.rec.f3) : undefined;
    return { ...row, dF1, dF2, dF3 };
  });
});

const pairById = computed(() => {
  const map = new Map<string, VowelPairRow>();
  for (const row of pairedRows.value) {
    map.set(row.id, row);
    if (row.tr) map.set(row.tr.id, row);
  }
  return map;
});

const activePair = computed<VowelPairRow | undefined>(() => {
  if (hoveredId.value && pairById.value.has(hoveredId.value)) {
    return pairById.value.get(hoveredId.value);
  }
  if (selected.value) {
    return (
      pairById.value.get(selected.value.id) ??
      pairedRows.value.find((r) => vowelSymbolKey(r.symbol) === vowelSymbolKey(selected.value!.symbol))
    );
  }
  return undefined;
});

const referenceReadout = computed(() => {
  const pair = activePair.value;
  if (!pair) return message.value ? '' : t('research.ipa.vc.idleHint');
  return [
    `[${formatVowelChartLabel(pair.symbol)}]`,
    isRoundedVowelSymbol(pair.symbol) ? t('research.ipa.vc.rounded') : t('research.ipa.vc.unrounded'),
    pair.rec && t('research.ipa.vc.measuredShort', { val: formatF123(pair.rec) }),
    pair.tr && t('research.ipa.vc.reconShort', { val: formatF123(pair.tr, true) }),
    pair.rec && pair.tr && `Δ(${fmtSigned(pair.dF1)}, ${fmtSigned(pair.dF2)}, ${fmtSigned(pair.dF3)})`,
  ].filter(Boolean).join(' · ');
});
const dynamicLive = computed<LivePoint | null>(() => {
  if (!props.dynamicActive || !trackFrames.value.length) return null;
  const pt = interpolateVowelTrackAt(trackFrames.value, props.playbackTime ?? 0, trackFps.value);
  if (!pt) return null;
  return { symbol: props.symbol, ...pt };
});

const displayedLive = computed<LivePoint | null>(() => {
  const rawPt = props.dynamicActive ? (dynamicLive.value ?? live.value) : live.value;
  if (!rawPt) return null;
  return isSpeakerAdapted.value ? adaptVowelPointForSpeaker(rawPt, speakerSpace.value) : rawPt;
});

const liveReadout = computed(() => {
  if (props.dynamicActive && dynamicLive.value) {
    return t('research.ipa.vc.dynamicFrame', {
      sec: (props.playbackTime ?? 0).toFixed(2),
      val: formatF123(dynamicLive.value, true),
    });
  }
  return displayedLive.value ? t('research.ipa.vc.currentPose', { val: formatF123(displayedLive.value, true) }) : liveMessage.value;
});

watch([showSilence, () => props.recording ?? selected.value?.id], async ([show, id], _, cleanup) => {
  silence.value = null;
  silenceStatus.value = '';
  if (!show) return;
  if (!id) {
    silenceStatus.value = t('research.ipa.vc.silencePick');
    return;
  }
  const controller = new AbortController();
  cleanup(() => controller.abort());
  silenceStatus.value = t('research.ipa.vc.silenceLoading');
  try {
    const result = await fetch(ipaReferenceUrl(id, 'audio'), { signal: controller.signal });
    if (!result.ok) throw new Error('audio unavailable');
    const data = await measureRecordingSilence(await result.arrayBuffer());
    if (controller.signal.aborted) return;
    silence.value = data;
    const sep = currentLocale.value === 'en' ? ', ' : '、';
    silenceStatus.value = data.intervals.length
      ? data.intervals.map(({ start_s, end_s }) => `${start_s.toFixed(2)}–${end_s.toFixed(2)} s`).join(sep)
      : t('research.ipa.vc.silenceNone');
  } catch {
    if (!controller.signal.aborted) silenceStatus.value = t('research.ipa.vc.silenceUnavailable');
  }
});

// Load both recorded and vocal-tract reconstructed vowel measurements (T-23)
watch(
  [() => props.speaker, visible, retry],
  async ([speaker, show], _, cleanup) => {
    if (!show) return;
    let active = true;
    cleanup(() => {
      active = false;
    });
    recordsLoading.value = true;
    const [recRes, trRes] = await Promise.allSettled([
      loadVowelMeasurements('recorded', ''),
      loadVowelMeasurements('transfer', speaker),
    ]);
    if (!active) return;
    recordedRecords.value = recRes.status === 'fulfilled' ? recRes.value.records : [];
    transferRecords.value = trRes.status === 'fulfilled' ? trRes.value.records : [];
    recordsLoaded.value = true;
    recordsLoading.value = false;
  },
  { immediate: true },
);

// Live saved/edited pose formant measurement
watch(
  [() => props.speaker, () => props.symbol, () => props.recording, visible, retry],
  ([speaker, symbol, , show], _, cleanup) => {
    live.value = null;
    liveMessage.value = '';
    if (!show || !symbol) return;
    const controller = new AbortController();
    let busy = false;
    let pending = false;
    let timer: ReturnType<typeof setTimeout>;
    async function measure() {
      const pose = props.pose;
      pending = false;
      if (!pose) {
        live.value = null;
        return;
      }
      busy = true;
      try {
        const result = await measureSavedVowelPoses(speaker, [{ symbol, ...pose }], controller.signal);
        if (!controller.signal.aborted && pose === props.pose) {
          live.value = result.records[0] ?? null;
          liveMessage.value = live.value ? '' : t('research.ipa.vc.noStableFormant');
        }
      } catch {
        if (!controller.signal.aborted) {
          live.value = null;
          liveMessage.value = t('research.ipa.vc.peaksUnavailable');
        }
      } finally {
        busy = false;
        if (pending && !controller.signal.aborted) timer = setTimeout(measure, 100);
      }
    }
    const stop = watch(
      () => props.pose,
      (pose) => {
        if (!pose) live.value = null;
        pending = true;
        if (!busy) {
          clearTimeout(timer);
          timer = setTimeout(measure, 90);
        }
      },
      { immediate: true, deep: true },
    );
    cleanup(() => {
      stop();
      controller.abort();
      clearTimeout(timer);
    });
  },
  { immediate: true },
);

// Preload cached 50 Hz formant trajectory for silky 60 fps live tracking during playback & scrubbing
watch(
  [() => props.speaker, () => props.symbol, () => props.trackKey, () => props.trackRows, visible, retry],
  async ([speaker, symbol, trackKey, rows, show], _, cleanup) => {
    trackFrames.value = [];
    trackFps.value = 50;
    if (!show || !symbol || !rows?.length || !trackKey) return;
    const controller = new AbortController();
    let active = true;
    cleanup(() => {
      active = false;
      controller.abort();
    });
    try {
      const result = await measureVowelFormantTrack(speaker, symbol, trackKey, rows, controller.signal);
      if (active && !controller.signal.aborted) {
        trackFrames.value = result.frames;
        trackFps.value = result.fps;
      }
    } catch {
      if (active) trackFrames.value = [];
    }
  },
  { immediate: true },
);

const xFraction = computed(() => vowelAxisFraction({ min: view.value.f2Lo, max: view.value.f2Hi }, coordinateScale.value));
const yFraction = computed(() => vowelAxisFraction({ min: view.value.f1Lo, max: view.value.f1Hi }, coordinateScale.value));
const xFromZ = (z2: number) =>
  PLOT.left + PLOT_W * ((zView.value.z2Hi - z2) / Math.max(0.2, zView.value.z2Hi - zView.value.z2Lo));
const yFromZ = (z1: number) =>
  PLOT.top + PLOT_H * ((z1 - zView.value.z1Lo) / Math.max(0.2, zView.value.z1Hi - zView.value.z1Lo));
const x = (f2: number) => {
  if (isLobanov.value) {
    const z2 = (f2 - lobanovStats.value.mu_f2) / Math.max(60, lobanovStats.value.sd_f2);
    return xFromZ(z2);
  }
  return PLOT.left + PLOT_W * (1 - xFraction.value(f2));
};
const y = (f1: number) => {
  if (isLobanov.value) {
    const z1 = (f1 - lobanovStats.value.mu_f1) / Math.max(20, lobanovStats.value.sd_f1);
    return yFromZ(z1);
  }
  return PLOT.top + PLOT_H * yFraction.value(f1);
};
const plotDescription = computed(() => {
  if (isLobanov.value) {
    return t('research.ipa.vc.ariaLobanov', {
      z2Hi: zView.value.z2Hi.toFixed(1),
      z2Lo: zView.value.z2Lo.toFixed(1),
      z1Lo: zView.value.z1Lo.toFixed(1),
      z1Hi: zView.value.z1Hi.toFixed(1),
    });
  }
  const { f2Hi, f2Lo, f1Lo, f1Hi } = view.value;
  const scale = coordinateScale.value === 'logarithmic' ? t('research.ipa.vc.scale.log') : t('research.ipa.vc.scale.linear');
  const prefix = isSpeakerAdapted.value ? t('research.ipa.vc.ariaHzPrefix', { speaker: speakerReferenceName.value }) : '';
  return t('research.ipa.vc.ariaHz', {
    prefix,
    scale,
    f2Hi: Math.round(f2Hi),
    f2Lo: Math.round(f2Lo),
    f1Lo: Math.round(f1Lo),
    f1Hi: Math.round(f1Hi),
  });
});

function niceStep(span: number, targetCount: number) {
  const raw = Math.max(20, span / targetCount);
  const mag = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 2.5, 4, 5, 10].find((m) => m * mag >= raw) ?? 10) * mag;
}

const xTicks = computed(() => {
  if (isLobanov.value) {
    const out: number[] = [];
    const step = zView.value.z2Hi - zView.value.z2Lo > 3.2 ? 1.0 : 0.5;
    const start = Math.ceil(zView.value.z2Lo / step) * step;
    for (let z = start; z <= zView.value.z2Hi + 1e-6; z += step) {
      const val = Math.round(z * 10) / 10;
      const px = xFromZ(val);
      if (px >= PLOT.left + 8 && px <= PLOT.right - 8) out.push(val);
    }
    return out.reverse();
  }
  const { f2Hi, f2Lo } = view.value;
  return vowelAxisTicks(
    { min: f2Lo, max: f2Hi, step: niceStep(f2Hi - f2Lo, 4.5) }, coordinateScale.value, PLOT_W, 38,
  ).reverse().filter(hz => x(hz) >= PLOT.left + 8 && x(hz) <= PLOT.right - 8);
});

const yTicks = computed(() => {
  if (isLobanov.value) {
    const out: number[] = [];
    const step = zView.value.z1Hi - zView.value.z1Lo > 3.2 ? 1.0 : 0.5;
    const start = Math.ceil(zView.value.z1Lo / step) * step;
    for (let z = start; z <= zView.value.z1Hi + 1e-6; z += step) {
      const val = Math.round(z * 10) / 10;
      const py = yFromZ(val);
      if (py >= PLOT.top + 4 && py <= PLOT.bottom - 4) out.push(val);
    }
    return out;
  }
  const { f1Lo, f1Hi } = view.value;
  const step = !isCustomView.value && !isSpeakerAdapted.value ? 200 : niceStep(f1Hi - f1Lo, 3.8);
  return vowelAxisTicks(
    { min: f1Lo, max: f1Hi, step }, coordinateScale.value, PLOT_H, 22,
  ).filter(hz => y(hz) >= PLOT.top + 4 && y(hz) <= PLOT.bottom - 4);
});

const xTickPos = (val: number) => (isLobanov.value ? xFromZ(val) : x(val));
const yTickPos = (val: number) => (isLobanov.value ? yFromZ(val) : y(val));
const formatTick = (val: number) => (isLobanov.value ? (val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1)) : String(Math.round(val)));

function plotPosition(event: MouseEvent) {
  const matrix = svgEl.value?.getScreenCTM();
  return matrix ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse()) : null;
}

function moveFrequencyRange(kind: 'f1' | 'f2', min: number, max: number, shift: number, factor = 1, anchor = 0) {
  const log = coordinateScale.value === 'logarithmic';
  const transform = log ? Math.log : (hz: number) => hz;
  const inverse = log ? Math.exp : (hz: number) => hz;
  const limits = VIEW_LIMITS[kind];
  const floor = transform(limits.min);
  const ceiling = transform(limits.max);
  const start = transform(min);
  const span = transform(max) - start;
  const minSpan = log ? Math.log(1.15) : limits.minSpan;
  const maxSpan = log ? ceiling - floor : limits.maxSpan;
  const nextSpan = factor === 1 ? span : Math.max(minSpan, Math.min(maxSpan, span * factor));
  const nextStart = Math.max(floor, Math.min(ceiling - nextSpan, start + shift * span + (span - nextSpan) * anchor));
  return [inverse(nextStart), inverse(nextStart + nextSpan)] as const;
}

let panState: {
  pointerId: number;
  startX: number;
  startY: number;
  plotStart: DOMPoint;
  moved: boolean;
  orig: typeof view.value;
  origZ: typeof zView.value;
} | null = null;

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0 || !e.isPrimary) return;
  const plotStart = plotPosition(e);
  if (!plotStart) return;
  panState = {
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    plotStart,
    moved: false,
    orig: { ...view.value },
    origZ: { ...zView.value },
  };
}

function onPointerMove(e: PointerEvent) {
  if (!panState || e.pointerId !== panState.pointerId || !svgEl.value) return;
  const dxClient = e.clientX - panState.startX;
  const dyClient = e.clientY - panState.startY;
  if (!panState.moved && Math.hypot(dxClient, dyClient) < 3.5) return;
  if (!panState.moved) {
    panState.moved = true;
    svgEl.value.setPointerCapture(e.pointerId);
  }
  const point = plotPosition(e);
  if (!point) return;
  const { orig, origZ, plotStart } = panState;
  if (isLobanov.value) {
    const spanX = origZ.z2Hi - origZ.z2Lo;
    const spanY = origZ.z1Hi - origZ.z1Lo;
    const dz2 = ((point.x - plotStart.x) / PLOT_W) * spanX;
    const dz1 = ((plotStart.y - point.y) / PLOT_H) * spanY;
    const nextZ2Lo = Math.max(-4.5, Math.min(4.5 - spanX, origZ.z2Lo + dz2));
    const nextZ1Lo = Math.max(-4.5, Math.min(4.5 - spanY, origZ.z1Lo + dz1));
    zView.value = { z2Lo: nextZ2Lo, z2Hi: nextZ2Lo + spanX, z1Lo: nextZ1Lo, z1Hi: nextZ1Lo + spanY };
    return;
  }
  const [f2Lo, f2Hi] = moveFrequencyRange('f2', orig.f2Lo, orig.f2Hi, (point.x - plotStart.x) / PLOT_W);
  const [f1Lo, f1Hi] = moveFrequencyRange('f1', orig.f1Lo, orig.f1Hi, (plotStart.y - point.y) / PLOT_H);
  view.value = { f2Lo, f2Hi, f1Lo, f1Hi };
}

function onPointerUp(e: PointerEvent) {
  if (!panState || e.pointerId !== panState.pointerId) return;
  panState = null;
}

function onWheel(e: WheelEvent) {
  const point = plotPosition(e);
  if (!point || !e.deltaY) return;
  const uX = Math.max(0, Math.min(1, (PLOT.right - point.x) / PLOT_W));
  const uY = Math.max(0, Math.min(1, (point.y - PLOT.top) / PLOT_H));
  const factor = e.deltaY > 0 ? 1.15 : 1 / 1.15;
  if (isLobanov.value) {
    const cur = zView.value;
    const spanX = cur.z2Hi - cur.z2Lo;
    const spanY = cur.z1Hi - cur.z1Lo;
    const nextSpanX = Math.max(1.2, Math.min(8.0, spanX * factor));
    const nextSpanY = Math.max(1.2, Math.min(8.0, spanY * factor));
    const z2Lo = Math.max(-4.5, Math.min(4.5 - nextSpanX, cur.z2Lo + (spanX - nextSpanX) * uX));
    const z1Lo = Math.max(-4.5, Math.min(4.5 - nextSpanY, cur.z1Lo + (spanY - nextSpanY) * uY));
    zView.value = { z2Lo, z2Hi: z2Lo + nextSpanX, z1Lo, z1Hi: z1Lo + nextSpanY };
    return;
  }
  const cur = view.value;
  const [f2Lo, f2Hi] = moveFrequencyRange('f2', cur.f2Lo, cur.f2Hi, 0, factor, uX);
  const [f1Lo, f1Hi] = moveFrequencyRange('f1', cur.f1Lo, cur.f1Hi, 0, factor, uY);
  view.value = { f2Lo, f2Hi, f1Lo, f1Hi };
}

function fmtSigned(delta?: number) {
  if (delta === undefined || !Number.isFinite(delta)) return '—';
  return `${delta >= 0 ? '+' : ''}${Math.round(delta)}`;
}

function formatF123(pt?: { f1: number; f2: number; f3?: number; nasal?: boolean } | null, modeled = false) {
  if (!pt) return '—';
  const p = modeled && pt.nasal ? 'P' : 'F';
  if (isLobanov.value) {
    const z = lobanovNormalizeFormants(pt, lobanovStats.value);
    return `Z1 ${z.z1 >= 0 ? '+' : ''}${z.z1.toFixed(2)} · Z2 ${z.z2 >= 0 ? '+' : ''}${z.z2.toFixed(2)} (${p}1 ${Math.round(pt.f1)} · ${p}2 ${Math.round(pt.f2)} Hz)`;
  }
  const f3Part = pt.f3 != null && Number.isFinite(pt.f3) ? ` · ${p}3 ${Math.round(pt.f3)}` : '';
  return `${p}1 ${Math.round(pt.f1)} · ${p}2 ${Math.round(pt.f2)}${f3Part} Hz`;
}

function tooltipText(id: string, fallbackPoint: RecordedVowelFormants) {
  const pair = pairById.value.get(id);
  const displaySym = formatVowelChartLabel(fallbackPoint.symbol);
  const lipKind = isRoundedVowelSymbol(fallbackPoint.symbol) ? t('research.ipa.vc.roundedVowel') : t('research.ipa.vc.unroundedVowel');
  const lines = [`[${displaySym}] · ${lipKind}`];
  if (pair?.rec) lines.push(t('research.ipa.vc.tipMeasured', { val: formatF123(pair.rec, false) }));
  if (pair?.tr) lines.push(t('research.ipa.vc.tipRecon', { val: formatF123(pair.tr, true) }));
  if (pair?.rec && pair?.tr) {
    lines.push(
      t('research.ipa.vc.tipDelta', {
        d1: fmtSigned(pair.dF1),
        d2: fmtSigned(pair.dF2),
        d3: fmtSigned(pair.dF3),
      }),
    );
  }
  return lines.join('\n');
}

const labels = computed(() => {
  const points = [...references.value].sort(
    (a, b) => Number(a === selected.value) - Number(b === selected.value),
  );
  return points.map((point) => {
    const px = x(point.f2);
    const py = y(point.f1);
    const displaySymbol = formatVowelChartLabel(point.symbol);
    const rounded = isRoundedVowelSymbol(point.symbol);
    const inPlot =
      px >= PLOT.left - 2 && px <= PLOT.right + 2 && py >= PLOT.top - 2 && py <= PLOT.bottom + 2;
    return { point, px, py, inPlot, displaySymbol, rounded };
  });
});

const dynamicTrailPath = computed(() => {
  if (!props.dynamicActive || trackFrames.value.length < 2) return '';
  let d = '';
  let penDown = false;
  for (let i = 0; i < trackFrames.value.length; i++) {
    const rawPt = trackFrames.value[i];
    if (!rawPt || !Number.isFinite(rawPt.f1) || !Number.isFinite(rawPt.f2)) {
      penDown = false;
      continue;
    }
    const pt = isSpeakerAdapted.value ? adaptVowelPointForSpeaker(rawPt, speakerSpace.value) : rawPt;
    const px = x(pt.f2).toFixed(1);
    const py = y(pt.f1).toFixed(1);
    d += `${penDown ? 'L' : 'M'}${px} ${py}`;
    penDown = true;
  }
  return d;
});

const hoveredTooltip = computed(() => {
  if (!hoveredId.value) return null;
  const pair = pairById.value.get(hoveredId.value);
  const item = labels.value.find((l) => l.point.id === hoveredId.value);
  if (!pair || !item) return null;
  return {
    pair,
    leftPct: Math.max(8, Math.min(62, (item.px / 403) * 100)),
    topPct: item.py > 102 ? Math.max(6, ((item.py - 68) / 204) * 100) : Math.min(62, ((item.py + 10) / 204) * 100),
  };
});
</script>

<template>
  <section ref="root" class="ipa-vowel-compare" :aria-label="t('research.ipa.vc.title')">
    <header class="vc-card-head">
      <strong>{{ t('research.ipa.vc.title') }}</strong>
      <div class="head-controls">
        <div class="seg control-seg sm" :aria-label="t('research.ipa.vc.sourceAria')">
          <button
            type="button"
            :aria-pressed="mode === 'recorded'"
            :class="{ active: mode === 'recorded' }"
            @click="mode = 'recorded'"
          >
            {{ t('research.ipa.vc.sourceMeasured') }}
          </button>
          <button
            type="button"
            :aria-pressed="mode === 'transfer'"
            :class="{ active: mode === 'transfer' }"
            :title="t('research.ipa.vc.sourceReconTitle')"
            @click="mode = 'transfer'"
          >
            {{ t('research.ipa.vc.sourceRecon') }}
          </button>
        </div>
        <CustomSelect
          class="vowel-adapt-select"
          size="sm"
          :aria-label="t('research.ipa.vc.normAria')"
          :title="t('research.ipa.vc.normTitle')"
          :min-menu-width="104"
          :model-value="adaptationMode"
          :options="adaptationOptions"
          @update:model-value="(v) => onAdaptationModeChange(v as VowelAdaptationMode)"
        />
        <span
          v-if="speakerAdaptationBadge"
          class="metric-chip vowel-adapt-chip"
          :title="isLobanov ? t('research.ipa.vc.badgeTitleLobanov') : t('research.ipa.vc.badgeTitleAdapted')"
        >{{ speakerAdaptationBadge }}</span>
        <CustomSelect
          v-if="!isLobanov"
          class="vowel-axis-select"
          size="sm"
          :aria-label="t('research.ipa.vc.scaleAria')"
          :title="t('research.ipa.vc.scaleTitle')"
          :min-menu-width="88"
          :model-value="coordinateScale"
          :options="scaleOptions"
          @update:model-value="(v) => { coordinateScale = v as VowelCoordinateScale; }"
        />
        <button
          type="button"
          class="btn sm"
          :aria-pressed="showSilence"
          :class="{ active: showSilence }"
          :title="t('research.ipa.vc.silenceBtnTitle')"
          @click="showSilence = !showSilence"
        >{{ t('research.ipa.vc.silenceBtn') }}</button>
        <button
          type="button"
          class="btn sm"
          :class="{ active: showCompareList }"
          :title="t('research.ipa.vc.tableBtnTitle')"
          @click="showCompareList = !showCompareList"
        >
          {{ t('research.ipa.vc.tableBtn') }}
        </button>
        <button
          type="button"
          class="btn sm"
          :disabled="!isCustomView"
          :title="t('research.ipa.vc.resetViewTitle')"
          @click="resetViewport"
        >
          <IconSvg name="refresh" :size="11" />
          <span>{{ t('research.ipa.vc.resetView') }}</span>
        </button>
      </div>
    </header>

    <div class="svg-stage">
      <svg
        ref="svgEl"
        class="vowel-chart-svg"
        viewBox="0 0 403 204"
        role="group"
        :aria-label="plotDescription"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @lostpointercapture="onPointerUp"
        @wheel.prevent="onWheel"
        @dblclick="resetViewport"
      >
        <defs>
          <clipPath id="ipa-vowel-plot-clip">
            <rect :x="PLOT.left" :y="PLOT.top" :width="PLOT_W" :height="PLOT_H" />
          </clipPath>
          <radialGradient id="ipa-vowel-gauss-unrounded" cx="50%" cy="50%" r="50%">
            <stop
              v-for="[off, w] in VOWEL_GAUSSIAN_STOPS"
              :key="'gu-' + off"
              :offset="`${off * 100}%`"
              stop-color="var(--vowel-unrounded)"
              :stop-opacity="(0.44 * w).toFixed(3)"
            />
          </radialGradient>
          <radialGradient id="ipa-vowel-gauss-rounded" cx="50%" cy="50%" r="50%">
            <stop
              v-for="[off, w] in VOWEL_GAUSSIAN_STOPS"
              :key="'gr-' + off"
              :offset="`${off * 100}%`"
              stop-color="var(--vowel-rounded)"
              :stop-opacity="(0.44 * w).toFixed(3)"
            />
          </radialGradient>
        </defs>

        <rect
          :x="PLOT.left"
          :y="PLOT.top"
          :width="PLOT_W"
          :height="PLOT_H"
          class="plot-frame"
        />

        <g class="ticks mono">
          <g v-for="val in xTicks" :key="'x' + val">
            <path :d="`M${xTickPos(val)} ${PLOT.top}V${PLOT.bottom}`" />
            <text :x="xTickPos(val)" :y="PLOT.bottom + 11" text-anchor="middle">{{ formatTick(val) }}</text>
          </g>
          <g v-for="val in yTicks" :key="'y' + val">
            <path :d="`M${PLOT.left} ${yTickPos(val)}H${PLOT.right}`" />
            <text :x="PLOT.left - 5" :y="yTickPos(val) + 3" text-anchor="end">{{ formatTick(val) }}</text>
          </g>
          <text x="5" y="10">{{ isLobanov ? t('research.ipa.vc.axisZ1') : 'F1 (Hz)' }}</text>
          <text :x="(PLOT.left + PLOT.right) / 2" y="201" text-anchor="middle">{{ isLobanov ? t('research.ipa.vc.axisZ2') : (isSpeakerAdapted ? t('research.ipa.vc.axisF2Adapted') : t('research.ipa.vc.axisF2')) }}</text>
        </g>

        <g clip-path="url(#ipa-vowel-plot-clip)">
          <!-- Connecting line between recorded & reconstructed for active/selected vowel -->
          <line
            v-if="activePair?.rec && activePair?.tr"
            :x1="x(activePair.rec.f2)"
            :y1="y(activePair.rec.f1)"
            :x2="x(activePair.tr.f2)"
            :y2="y(activePair.tr.f1)"
            class="pair-delta-line"
          />

          <!-- Pass 1: Airy Gaussian radial peaks (Sky-Azure vs Iris-Violet) -->
          <circle
            v-for="{ point, px, py, rounded, inPlot } in labels"
            v-show="inPlot"
            :key="'gauss-' + point.id"
            class="gauss-peak"
            :cx="px"
            :cy="py"
            :r="point === selected || hoveredId === point.id ? 18 : 13.8"
            :fill="rounded ? 'url(#ipa-vowel-gauss-rounded)' : 'url(#ipa-vowel-gauss-unrounded)'"
          />

          <!-- Pass 2: IPA symbol centered directly on its Gaussian peak (no separate dot) -->
          <g
            v-for="{ point, px, py, inPlot, displaySymbol, rounded } in labels"
            v-show="inPlot"
            :key="point.id"
            class="vowel-peak-node"
            :class="[
              { selected: point === selected, compound: displaySymbol.length > 2 },
              rounded ? 'is-rounded' : 'is-unrounded',
            ]"
            role="button"
            tabindex="0"
            translate="no"
            :aria-label="t('research.ipa.vc.selectVowelAria', { symbol: displaySymbol })"
            @mouseenter="hoveredId = point.id"
            @mouseleave="hoveredId === point.id && (hoveredId = null)"
            @click.stop="!panState?.moved && emit('selectRecording', point.id)"
            @keydown.enter.prevent="emit('selectRecording', point.id)"
            @keydown.space.prevent="emit('selectRecording', point.id)"
          >
            <title>{{ tooltipText(point.id, point) }}</title>
            <circle class="hit" :cx="px" :cy="py" r="10.5" />
            <circle v-if="point === selected" class="selected-ring" :cx="px" :cy="py" r="10" />
            <text
              class="ipa peak-glyph"
              :x="px"
              :y="py"
              text-anchor="middle"
              dominant-baseline="central"
              translate="no"
            >
              {{ displaySymbol }}
            </text>
          </g>

          <path
            v-if="dynamicTrailPath"
            class="live-trail"
            :d="dynamicTrailPath"
          />

          <path
            v-if="displayedLive"
            class="live-point"
            :class="{ playing: Boolean(props.playing && dynamicLive) }"
            :transform="`translate(${x(displayedLive.f2)},${y(displayedLive.f1)})`"
            d="M0 -6L6 0 0 6 -6 0Z"
          >
            <title>{{ props.dynamicActive && dynamicLive ? t('research.ipa.vc.dynamicFrameTitle', { sec: (props.playbackTime ?? 0).toFixed(2) }) : t('research.ipa.vc.currentPoseTitle') }} · {{ formatF123(displayedLive, true) }}</title>
          </path>
        </g>
      </svg>

      <!-- Floating F1/F2/F3 Tooltip on Hover -->
      <div
        v-if="hoveredTooltip"
        class="vowel-float-tip mono"
        :style="{ left: `${hoveredTooltip.leftPct}%`, top: `${hoveredTooltip.topPct}%` }"
        translate="no"
      >
        <div class="tip-head">
          <strong class="ipa">[{{ formatVowelChartLabel(hoveredTooltip.pair.symbol) }}]</strong>
          <span
            class="tip-lip-pill"
            :class="isRoundedVowelSymbol(hoveredTooltip.pair.symbol) ? 'rounded' : 'unrounded'"
          >
            {{ isRoundedVowelSymbol(hoveredTooltip.pair.symbol) ? t('research.ipa.vc.rounded') : t('research.ipa.vc.unrounded') }}
          </span>
          <span v-if="hoveredTooltip.pair.rec && hoveredTooltip.pair.tr" class="tip-delta">
            Δ {{ fmtSigned(hoveredTooltip.pair.dF1) }} / {{ fmtSigned(hoveredTooltip.pair.dF2) }} / {{ fmtSigned(hoveredTooltip.pair.dF3) }} Hz
          </span>
        </div>
        <div v-if="hoveredTooltip.pair.rec">{{ t('research.ipa.vc.measuredShort', { val: formatF123(hoveredTooltip.pair.rec, false) }) }}</div>
        <div v-if="hoveredTooltip.pair.tr">{{ t('research.ipa.vc.reconShort', { val: formatF123(hoveredTooltip.pair.tr, true) }) }}</div>
      </div>
    </div>

    <div v-if="showSilence" class="silence-row" :aria-label="t('research.ipa.vc.silenceRowAria')">
      <span>{{ t('research.ipa.vc.silenceLabel') }}</span>
      <div v-if="silence" class="silence-track" aria-hidden="true">
        <span
          v-for="{ start_s, end_s } in silence.intervals"
          :key="start_s"
          :style="{ left: `${100 * start_s / silence.duration_s}%`, width: `${100 * (end_s - start_s) / silence.duration_s}%` }"
        />
      </div>
      <span class="mono" role="status">{{ silenceStatus }}</span>
    </div>

    <!-- Collapsible Full Vowel F1/F2/F3 Comparison Table (T-23) -->
    <div v-if="showCompareList && pairedRows.length" class="vowel-compare-table-wrap">
      <table class="vowel-compare-tbl mono" translate="no">
        <thead>
          <tr>
            <th>{{ t('research.ipa.vc.colVowel') }}</th>
            <th>{{ t('research.ipa.vc.colMeasured') }}</th>
            <th>{{ t('research.ipa.vc.colRecon') }}</th>
            <th>ΔF1 / ΔF2 / ΔF3</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in pairedRows"
            :key="row.id"
            :class="{ active: row.id === selected?.id }"
            @click="emit('selectRecording', row.id)"
          >
            <td class="ipa">[{{ formatVowelChartLabel(row.symbol) }}]</td>
            <td>
              {{ row.rec ? `${Math.round(row.rec.f1)} / ${Math.round(row.rec.f2)} / ${row.rec.f3 ? Math.round(row.rec.f3) : '—'}` : '—' }}
            </td>
            <td>
              {{ row.tr ? `${Math.round(row.tr.f1)} / ${Math.round(row.tr.f2)} / ${row.tr.f3 ? Math.round(row.tr.f3) : '—'}` : '—' }}
            </td>
            <td>{{ fmtSigned(row.dF1) }} / {{ fmtSigned(row.dF2) }} / {{ fmtSigned(row.dF3) }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <footer class="vc-card-foot mono">
      <div class="vowel-foot-top">
        <span class="vowel-round-legend" :aria-label="t('research.ipa.vc.legendAria')">
          <span class="round-key"><i class="gauss-swatch unrounded" />{{ t('research.ipa.vc.unrounded') }}</span>
          <span class="round-key"><i class="gauss-swatch rounded" />{{ t('research.ipa.vc.rounded') }}</span>
        </span>
        <span class="vowel-readout" :class="activePair ? 'reference-readout' : 'muted'" :title="referenceReadout" translate="no">
          {{ referenceReadout }}
        </span>
      </div>
      <div class="vowel-readout-row">
        <span v-if="message" class="vowel-readout" role="status" :title="message">{{ message }}</span>
        <span v-else class="vowel-readout" :class="displayedLive ? 'live-readout' : 'muted'" :title="liveReadout" translate="no">
          {{ liveReadout }}
        </span>
        <button v-if="isRecordsEmpty" type="button" class="btn xs" @click="retry++">
          {{ t('common.retry') }}
        </button>
      </div>
    </footer>
  </section>
</template>

<style scoped>
.ipa-vowel-compare {
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: var(--chart-panel);
  border: 1px solid var(--chart-outline);
  border-radius: var(--r-ctrl);
  overflow: hidden;
}

.vc-card-head {
  min-height: 34px;
  box-sizing: border-box;
  padding: 4px 10px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 8px;
  border-bottom: 1px solid var(--chart-outline);
  background: color-mix(in srgb, var(--sidebar, var(--panel)) 68%, transparent);
}

.vc-card-head strong {
  font-size: 0.916667rem;
  font-weight: 700;
  color: var(--text);
}

.head-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

.vowel-axis-select {
  width: 66px;
}

.silence-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  padding: 4px 10px;
  border-top: 1px solid var(--chart-outline);
  color: var(--muted);
  font-size: 0.816667rem;
}

.silence-track {
  position: relative;
  width: 92px;
  height: 7px;
  border-radius: 3px;
  background: var(--chart-grid);
  overflow: hidden;
}

.silence-track span {
  position: absolute;
  height: 100%;
  min-width: 1px;
  background: var(--accent);
}

.svg-stage {
  position: relative;
  flex: 1;
  min-height: 214px;
  display: flex;
  align-items: center;
}

.vowel-chart-svg {
  display: block;
  width: 100%;
  height: auto;
  max-height: 232px;
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.vowel-chart-svg:active {
  cursor: grabbing;
}

.plot-frame {
  fill: transparent;
  stroke: var(--chart-outline);
  stroke-width: 0.85;
}

.ticks text,
.vc-card-foot {
  color: var(--muted);
  fill: var(--muted);
  font-size: 0.816667rem;
}

.ticks path {
  stroke: var(--chart-grid);
  stroke-width: 0.8;
}

.pair-delta-line {
  stroke: var(--accent);
  stroke-width: 1.1;
  stroke-dasharray: 3 2;
  opacity: 0.75;
}

.gauss-peak {
  pointer-events: none;
  transition: r 150ms ease;
}

.vowel-peak-node {
  cursor: pointer;
}

.vowel-peak-node .hit {
  fill: transparent;
}

.vowel-peak-node .selected-ring {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.25px;
  stroke-dasharray: 2.2 1.8;
  opacity: 0.72;
}

.vowel-peak-node .peak-glyph {
  font-size: 0.96rem;
  font-weight: 600;
  paint-order: stroke fill;
  stroke: var(--chart-panel);
  stroke-width: 2.6px;
  stroke-linejoin: round;
}

.vowel-peak-node.compound .peak-glyph {
  font-size: 0.82rem;
}

.vowel-peak-node.is-unrounded {
  color: var(--vowel-unrounded-text);
}

.vowel-peak-node.is-unrounded .peak-glyph {
  fill: var(--vowel-unrounded-text);
}

.vowel-peak-node.is-rounded {
  color: var(--vowel-rounded-text);
}

.vowel-peak-node.is-rounded .peak-glyph {
  fill: var(--vowel-rounded-text);
}

.vowel-peak-node:focus-visible .hit {
  stroke: var(--accent);
  stroke-width: 1.4px;
}

.tip-lip-pill {
  padding: 0 5px;
  border-radius: 999px;
  font-family: var(--font-ui);
  font-size: 0.72rem;
  font-weight: 600;
}

.tip-lip-pill.unrounded {
  color: var(--vowel-unrounded-text);
  background: color-mix(in srgb, var(--vowel-unrounded) 16%, transparent);
}

.tip-lip-pill.rounded {
  color: var(--vowel-rounded-text);
  background: color-mix(in srgb, var(--vowel-rounded) 16%, transparent);
}

.vowel-foot-top {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 10px;
}

.vowel-round-legend {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 7px;
  font-family: var(--font-ui);
  color: var(--muted);
}

.round-key {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  white-space: nowrap;
}

.gauss-swatch {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  display: inline-block;
}

.gauss-swatch.unrounded {
  background: radial-gradient(circle, var(--vowel-unrounded) 0%, color-mix(in srgb, var(--vowel-unrounded) 38%, transparent) 55%, transparent 100%);
}

.gauss-swatch.rounded {
  background: radial-gradient(circle, var(--vowel-rounded) 0%, color-mix(in srgb, var(--vowel-rounded) 38%, transparent) 55%, transparent 100%);
}

.live-trail {
  fill: none;
  stroke: color-mix(in srgb, var(--accent) 48%, transparent);
  stroke-width: 1.35px;
  stroke-dasharray: 2.5 2;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}

.live-point {
  fill: none;
  stroke: var(--accent);
  stroke-width: 2px;
  pointer-events: none;
}

.live-point.playing {
  fill: color-mix(in srgb, var(--accent) 28%, transparent);
  stroke-width: 2.25px;
}

.vowel-float-tip {
  position: absolute;
  z-index: var(--z-sticky);
  pointer-events: none;
  max-width: 260px;
  padding: 5px 8px;
  border-radius: var(--r-ctrl);
  background: var(--popover-bg);
  border: 1px solid var(--panel-border);
  box-shadow: var(--popover-shadow);
  color: var(--text);
  font-size: 0.816667rem;
  line-height: 1.45;
}

.tip-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 2px;
}

.tip-delta {
  color: var(--accent);
}

.vowel-compare-table-wrap {
  max-height: 128px;
  overflow-y: auto;
  border-top: 1px solid var(--chart-outline);
}

.vowel-compare-tbl {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.816667rem;
}

.vowel-compare-tbl th,
.vowel-compare-tbl td {
  padding: 3px 7px;
  border-bottom: 1px solid color-mix(in srgb, var(--chart-outline) 65%, transparent);
  text-align: left;
  white-space: nowrap;
}

.vowel-compare-tbl thead th {
  position: sticky;
  top: 0;
  background: var(--chart-panel);
  color: var(--muted);
  font-weight: 600;
}

.vowel-compare-tbl tbody tr {
  cursor: pointer;
}

.vowel-compare-tbl tbody tr:hover,
.vowel-compare-tbl tbody tr.active {
  background: var(--selected);
}

.vc-card-foot {
  box-sizing: border-box;
  padding: 4px 10px;
  border-top: 1px solid var(--chart-outline);
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: repeat(2, 20px);
  align-items: center;
}

.vowel-readout-row {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}

.vowel-readout {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reference-readout {
  color: var(--chart-series);
}

.live-readout {
  color: var(--accent);
}

.vowel-adapt-select {
  min-width: 84px;
}

.vowel-adapt-chip {
  font-size: 0.78rem;
  white-space: nowrap;
}
</style>
