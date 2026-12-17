<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { SAMPLE_RATE_HZ, msToSamples, type Clip, type PhonationAnchor, type SegmentAnchor } from '@vocalcut/core';
import { t } from '@/i18n';
import IconSvg from '@/components/common/IconSvg.vue';
import { stopPhaseBoundaries } from '@/components/research/annotation-edit';
import { buildF0CurvePaths, type F0CurvePoint } from '@/components/research/f0-curve-paths';
import {
  computeTimelineHorizontalMetrics,
  computeTimelineRulerTicks,
} from '@/components/research/timeline-layout';
import { getCurrentPageScale } from '@/styles/skin-registry';
import {
  MAX_EDITABLE_F0_HZ,
  MAX_SINGLE_PHONE_MS,
  MIN_EDITABLE_F0_HZ,
  PHYSICAL_VTL_F0_RANGE,
  applyFreehandF0Stroke,
  extractExploreVoqsRegions,
  flattenExplorePhones,
  isExploreSampleVoiced,
  resizeClipPhoneDurationMs,
  sampleClipF0Curve,
  scaleClipDurationFactor,
  transposeClipF0Semitones,
  type ExplorePitchEvalOptions,
  type FlatExplorePhone,
} from './prosody-edit-helpers';

const props = withDefaults(
  defineProps<{
    clip: Clip | null;
    playheadSmp?: number;
    physicalMode?: boolean;
    synthMode?: 'neural' | 'physical';
    speechRegisterRatio?: number;
    canReset?: boolean;
    disabled?: boolean;
    fallbackF0Hz?: number;
  }>(),
  {
    playheadSmp: 0,
    physicalMode: false,
    synthMode: undefined,
    speechRegisterRatio: 1,
    canReset: false,
    disabled: false,
    fallbackF0Hz: 165,
  },
);

const emit = defineEmits<{
  'begin-undo': [];
  'update:clip': [clip: Clip, options?: { skipUndo?: boolean }];
  reset: [];
}>();

const F0_PAD_TOP = 10;
const F0_PAD_BOT = 10;
const ZOOM_MIN = 0.2;
const ZOOM_MAX = 5;

const selectedFlatIndex = ref(0);
const durationInputText = ref('');
const validationMessage = ref('');
const lanesScrollRef = ref<HTMLElement | null>(null);
const f0LaneRef = ref<HTMLElement | null>(null);
const laneViewportWidth = ref(680);
const f0LaneHeight = ref(106);
const laneScrollLeft = ref(0);
const hZoom = ref(1);
const f0AutoScale = ref(true);
const f0ManualMinHz = ref(80);
const f0ManualMaxHz = ref(320);

// Live drag preview state (smooth resizing & freehand strokes without blocking)
const draftStrokePts = ref<Array<{ t_smp: number; f0_hz: number }>>([]);
const hoverDrawHz = ref<number | null>(null);
let widthObserver: ResizeObserver | undefined;
let activeCleanup: (() => void) | null = null;

const flatPhones = computed<FlatExplorePhone[]>(() => (props.clip ? flattenExplorePhones(props.clip) : []));
const totalDurationSmp = computed(() => Math.max(msToSamples(100), props.clip?.end_smp ?? msToSamples(200)));
const totalDurationSec = computed(() => totalDurationSmp.value / SAMPLE_RATE_HZ);
const totalDurationMs = computed(() => Math.round((totalDurationSmp.value / SAMPLE_RATE_HZ) * 1000));

const selectedPhone = computed<FlatExplorePhone | null>(
  () => flatPhones.value[selectedFlatIndex.value] ?? flatPhones.value[0] ?? null,
);

watch(
  () => [props.clip, selectedFlatIndex.value] as const,
  () => {
    const phones = flatPhones.value;
    if (!phones.length) {
      durationInputText.value = '';
      return;
    }
    if (selectedFlatIndex.value >= phones.length) {
      selectedFlatIndex.value = 0;
    }
    const active = phones[selectedFlatIndex.value];
    if (active) durationInputText.value = String(active.durationMs);
  },
  { immediate: true },
);

const timelineMetrics = computed(() =>
  computeTimelineHorizontalMetrics({
    laneWidthPx: Math.max(240, laneViewportWidth.value),
    totalDurationSec: totalDurationSec.value,
    phoneCount: Math.max(1, flatPhones.value.length),
    hZoom: hZoom.value,
    rightPadPx: 20,
  }),
);

const pxPerSec = computed(() => timelineMetrics.value.pxPerSec);
const timelineWidthPx = computed(() => timelineMetrics.value.timelineWidthPx);

function smpToX(smp: number): number {
  return (smp / SAMPLE_RATE_HZ) * pxPerSec.value;
}

function xToSmp(x: number): number {
  const clampedX = Math.max(0, Math.min(timelineWidthPx.value, x));
  return Math.max(0, Math.min(totalDurationSmp.value, Math.round((clampedX / pxPerSec.value) * SAMPLE_RATE_HZ)));
}

function spanWidthPx(startSmp: number, endSmp: number): number {
  return Math.max(4, smpToX(endSmp) - smpToX(startSmp));
}

const rulerTicks = computed(() =>
  computeTimelineRulerTicks({
    pxPerSec: pxPerSec.value,
    totalDurationSec: totalDurationSec.value,
    viewLeftPx: 0,
    viewRightPx: timelineWidthPx.value,
    timelineWidthPx: timelineWidthPx.value,
  }),
);

const effectiveSynthMode = computed<'neural' | 'physical'>(
  () => props.synthMode ?? (props.physicalMode ? 'physical' : 'neural'),
);

const isPhysicalSynth = computed(() => props.physicalMode || effectiveSynthMode.value === 'physical');

const pitchEvalOptions = computed<ExplorePitchEvalOptions>(() => ({
  speechRegisterRatio: props.speechRegisterRatio,
  synthMode: effectiveSynthMode.value,
}));

const sortedAnchors = computed<PhonationAnchor[]>(() =>
  props.clip
    ? Object.values(props.clip.annotation_controls?.phonation_anchors ?? {}).sort((a, b) => a.t_smp - b.t_smp)
    : [],
);

const voqsRegions = computed(() => (props.clip ? extractExploreVoqsRegions(props.clip) : []));

const sampledF0Curve = computed(() =>
  props.clip ? sampleClipF0Curve(props.clip, props.fallbackF0Hz, 480, pitchEvalOptions.value) : [],
);

const f0Bounds = computed(() => {
  const hardMin = isPhysicalSynth.value ? PHYSICAL_VTL_F0_RANGE.min : MIN_EDITABLE_F0_HZ;
  const hardMax = isPhysicalSynth.value ? PHYSICAL_VTL_F0_RANGE.max : MAX_EDITABLE_F0_HZ;
  if (!f0AutoScale.value) {
    const lo = Math.max(hardMin, f0ManualMinHz.value);
    const hi = Math.min(hardMax, Math.max(lo + 40, f0ManualMaxHz.value));
    return { lo, hi };
  }
  const clip = props.clip;
  const phones = flatPhones.value;
  const anchors = sortedAnchors.value;
  const voicedVals: number[] = [];
  const allVals: number[] = [];
  let phoneIdx = 0;

  for (const p of sampledF0Curve.value) {
    if (!Number.isFinite(p.f0_hz) || p.f0_hz <= 0) continue;
    allVals.push(p.f0_hz);
    if (clip) {
      while (phoneIdx < phones.length && phones[phoneIdx].segment.end_smp <= p.t_smp) phoneIdx++;
      const seg = phones[phoneIdx]?.segment;
      if (isExploreSampleVoiced(clip, seg, p.t_smp, anchors)) {
        voicedVals.push(p.f0_hz);
      }
    }
  }

  const vals = voicedVals.length > 0 ? voicedVals : allVals;
  const rawMin = vals.length ? Math.min(...vals) : 110;
  const rawMax = vals.length ? Math.max(...vals) : 260;
  let lo = Math.max(hardMin, Math.floor((rawMin / 1.22) / 5) * 5);
  let hi = Math.min(hardMax, Math.ceil((rawMax * 1.22) / 5) * 5);
  if (hi / Math.max(1, lo) < 1.65) {
    const geoMid = Math.sqrt(Math.max(hardMin, rawMin) * Math.min(hardMax, rawMax));
    const halfMul = Math.sqrt(1.65);
    lo = Math.max(hardMin, Math.floor((geoMid / halfMul) / 5) * 5);
    hi = Math.min(hardMax, Math.ceil((geoMid * halfMul) / 5) * 5);
  }
  return { lo, hi: Math.min(hardMax, Math.max(lo + 30, hi)) };
});

function zoomF0VerticalRange(factor: number): void {
  const hardMin = isPhysicalSynth.value ? PHYSICAL_VTL_F0_RANGE.min : MIN_EDITABLE_F0_HZ;
  const hardMax = isPhysicalSynth.value ? PHYSICAL_VTL_F0_RANGE.max : MAX_EDITABLE_F0_HZ;
  const { lo, hi } = f0Bounds.value;
  const center = Math.sqrt(lo * hi);
  const halfRatio = Math.pow(hi / Math.max(1, lo), 0.5 * factor);
  const nextLo = Math.max(hardMin, Math.round((center / halfRatio) / 5) * 5);
  const nextHi = Math.min(hardMax, Math.max(nextLo + 30, Math.round((center * halfRatio) / 5) * 5));
  f0ManualMinHz.value = nextLo;
  f0ManualMaxHz.value = nextHi;
  f0AutoScale.value = false;
}

function resetF0VerticalRange(): void {
  f0AutoScale.value = true;
}

function onF0LaneWheel(ev: WheelEvent): void {
  if (!ev.altKey) return;
  ev.preventDefault();
  ev.stopPropagation();
  zoomF0VerticalRange(ev.deltaY > 0 ? 1.18 : 1 / 1.18);
}

function hzToY(hz: number): number {
  const { lo, hi } = f0Bounds.value;
  const h = f0LaneHeight.value;
  const clamped = Math.max(lo, Math.min(hi, hz));
  const norm = Math.log2(clamped / lo) / Math.max(1e-6, Math.log2(hi / lo));
  return F0_PAD_TOP + (1 - norm) * Math.max(12, h - F0_PAD_TOP - F0_PAD_BOT);
}

function yToHz(y: number): number {
  const { lo, hi } = f0Bounds.value;
  const h = f0LaneHeight.value;
  const norm = Math.max(0, Math.min(1, 1 - (y - F0_PAD_TOP) / Math.max(12, h - F0_PAD_TOP - F0_PAD_BOT)));
  const hz = lo * Math.pow(hi / Math.max(1, lo), norm);
  return Math.round(Math.max(1, hz) * 10) / 10;
}

const f0Ticks = computed(() => {
  const { lo, hi } = f0Bounds.value;
  const mid = Math.round(Math.sqrt(lo * hi) / 5) * 5;
  return [hi, mid, lo].map((hz) => ({ hz, y: hzToY(hz) }));
});

const f0Curves = computed(() => {
  const clip = props.clip;
  const pts = sampledF0Curve.value;
  if (!clip || !pts.length) return { voicedPaths: [] as string[], unvoicedPaths: [] as string[] };
  const phones = flatPhones.value;
  const anchors = sortedAnchors.value;
  let phoneIdx = 0;
  const curvePoints: F0CurvePoint[] = [];

  for (const pt of pts) {
    while (phoneIdx < phones.length && phones[phoneIdx].segment.end_smp <= pt.t_smp) phoneIdx++;
    const seg = phones[phoneIdx]?.segment;
    const voiced = isExploreSampleVoiced(clip, seg, pt.t_smp, anchors);
    curvePoints.push({
      x: smpToX(pt.t_smp),
      y: hzToY(pt.f0_hz),
      voiced,
    });
  }
  return buildF0CurvePaths(curvePoints);
});

const draftPathD = computed(() => {
  if (draftStrokePts.value.length < 2) return '';
  return draftStrokePts.value
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${smpToX(pt.t_smp).toFixed(1)},${hzToY(pt.f0_hz).toFixed(1)}`)
    .join(' ');
});

const playheadX = computed(() => smpToX(props.playheadSmp));

function stopPhaseStyle(seg: SegmentAnchor) {
  const phases = stopPhaseBoundaries(seg);
  if (!phases) return undefined;
  const span = Math.max(1, seg.end_smp - seg.start_smp);
  return {
    left: `${(100 * (phases.releaseStart - seg.start_smp)) / span}%`,
    width: `${(100 * (phases.releaseEnd - phases.releaseStart)) / span}%`,
  };
}

function scrollPhoneIntoView(idx: number): void {
  const scroller = lanesScrollRef.value;
  const target = flatPhones.value[idx];
  if (!scroller || !target) return;
  const x0 = smpToX(target.segment.start_smp);
  const x1 = smpToX(target.segment.end_smp);
  if (x0 < scroller.scrollLeft) {
    scroller.scrollLeft = Math.max(0, x0 - 20);
  } else if (x1 > scroller.scrollLeft + scroller.clientWidth) {
    scroller.scrollLeft = Math.max(0, x1 - scroller.clientWidth + 24);
  }
}

function selectPhone(idx: number, ensureVisible = false): void {
  if (idx < 0 || idx >= flatPhones.value.length) return;
  selectedFlatIndex.value = idx;
  validationMessage.value = '';
  const target = flatPhones.value[idx];
  if (target) durationInputText.value = String(target.durationMs);
  if (ensureVisible) scrollPhoneIntoView(idx);
}

function commitDurationInput(): void {
  if (!props.clip || !selectedPhone.value || props.disabled) return;
  const rawText = String(durationInputText.value ?? '').trim();
  const raw = rawText === '' ? Number.NaN : Number(rawText);
  const result = resizeClipPhoneDurationMs(props.clip, selectedPhone.value.flatIndex, raw);
  if (!result.ok) {
    validationMessage.value = result.error.hint;
    durationInputText.value = String(selectedPhone.value.durationMs);
    return;
  }
  validationMessage.value = '';
  emit('update:clip', result.clip);
}

function startEdgeDrag(item: FlatExplorePhone, ev: PointerEvent): void {
  if (!props.clip || props.disabled) return;
  ev.preventDefault();
  ev.stopPropagation();
  activeCleanup?.();
  const startX = ev.clientX;
  const startMs = item.durationMs;
  const scale = Math.max(0.5, getCurrentPageScale());
  const msPerPx = 1000 / Math.max(120, pxPerSec.value);
  let pushedUndo = false;

  const onMove = (moveEv: PointerEvent) => {
    if (!props.clip) return;
    const dxPx = (moveEv.clientX - startX) / scale;
    const proposedMs = Math.round(startMs + dxPx * msPerPx);
    const boundedMs = Math.max(item.minMs, Math.min(MAX_SINGLE_PHONE_MS, proposedMs));
    const res = resizeClipPhoneDurationMs(props.clip, item.flatIndex, boundedMs);
    if (res.ok) {
      if (!pushedUndo) {
        pushedUndo = true;
        emit('begin-undo');
      }
      validationMessage.value = '';
      selectedFlatIndex.value = item.flatIndex;
      durationInputText.value = String(boundedMs);
      emit('update:clip', res.clip, { skipUndo: true });
    }
  };
  const cleanup = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', cleanup);
    window.removeEventListener('pointercancel', cleanup);
    if (activeCleanup === cleanup) activeCleanup = null;
  };
  activeCleanup = cleanup;
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', cleanup);
  window.addEventListener('pointercancel', cleanup);
}

function upsertMonotonicStrokePoint(
  list: Array<{ t_smp: number; f0_hz: number }>,
  nextPt: { t_smp: number; f0_hz: number },
  prevT: number | null,
  minStepSmp: number,
): Array<{ t_smp: number; f0_hz: number }> {
  if (list.length === 0) return [nextPt];
  if (prevT !== null && Math.abs(nextPt.t_smp - prevT) < minStepSmp) {
    return list;
  }
  const lo = prevT !== null ? Math.min(prevT, nextPt.t_smp) : nextPt.t_smp;
  const hi = prevT !== null ? Math.max(prevT, nextPt.t_smp) : nextPt.t_smp;
  const kept = list.filter((pt) => pt.t_smp < lo || pt.t_smp > hi);
  if (prevT !== null) {
    const anchor = list.find((pt) => pt.t_smp === prevT);
    if (anchor && !kept.some((pt) => pt.t_smp === anchor.t_smp)) kept.push(anchor);
  }
  kept.push(nextPt);
  kept.sort((a, b) => a.t_smp - b.t_smp);
  return kept;
}

function onF0PointerDown(ev: PointerEvent): void {
  if (!props.clip || props.disabled || ev.button === 2) return;
  const laneEl = f0LaneRef.value;
  if (!laneEl) return;
  ev.preventDefault();
  activeCleanup?.();
  laneEl.setPointerCapture?.(ev.pointerId);

  let lastPointerT: number | null = null;
  const scale = Math.max(0.5, getCurrentPageScale());

  const recordPoint = (pe: PointerEvent) => {
    const rect = laneEl.getBoundingClientRect();
    const lx = (pe.clientX - rect.left) / scale;
    const ly = (pe.clientY - rect.top) / scale;
    const tSmp = xToSmp(lx);
    const hz = yToHz(ly);
    hoverDrawHz.value = Math.round(hz);
    const next = upsertMonotonicStrokePoint(draftStrokePts.value, { t_smp: tSmp, f0_hz: hz }, lastPointerT, 320);
    if (next !== draftStrokePts.value) {
      draftStrokePts.value = next;
      lastPointerT = tSmp;
    }
  };

  draftStrokePts.value = [];
  recordPoint(ev);

  const onMove = (moveEv: PointerEvent) => recordPoint(moveEv);
  const cleanup = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', cleanup);
    draftStrokePts.value = [];
    hoverDrawHz.value = null;
    if (activeCleanup === cleanup) activeCleanup = null;
  };
  const onUp = () => {
    const stroke = [...draftStrokePts.value];
    const targetClip = props.clip;
    cleanup();
    if (!targetClip || stroke.length < 2 || stroke[stroke.length - 1].t_smp <= stroke[0].t_smp) {
      return;
    }
    const res = applyFreehandF0Stroke(targetClip, stroke, {
      fallbackF0Hz: props.fallbackF0Hz,
      physicalMode: isPhysicalSynth.value,
      speechRegisterRatio: props.speechRegisterRatio,
      synthMode: effectiveSynthMode.value,
    });
    if (res.ok) {
      validationMessage.value = '';
      emit('update:clip', res.clip);
    } else {
      validationMessage.value = res.error.hint;
    }
  };
  activeCleanup = cleanup;
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', cleanup);
}

function shiftTranspose(semitones: number): void {
  if (!props.clip || props.disabled) return;
  const res = transposeClipF0Semitones(
    props.clip,
    semitones,
    props.fallbackF0Hz,
    isPhysicalSynth.value,
    pitchEvalOptions.value,
  );
  if (res.ok) {
    validationMessage.value = '';
    emit('update:clip', res.clip);
  } else {
    validationMessage.value = res.error.hint;
  }
}

function applySpeedFactor(factor: number): void {
  if (!props.clip || props.disabled) return;
  const res = scaleClipDurationFactor(props.clip, factor);
  if (res.ok) {
    validationMessage.value = '';
    emit('update:clip', res.clip);
  } else {
    validationMessage.value = res.error.hint;
  }
}

function setZoomAnchored(nextZoom: number, originX = laneViewportWidth.value * 0.5): void {
  if (!Number.isFinite(nextZoom) || nextZoom <= 0) return;
  const clamped = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(nextZoom * 100) / 100));
  if (Math.abs(clamped - hZoom.value) < 1e-4) return;
  const scroller = lanesScrollRef.value;
  const sample = xToSmp((scroller?.scrollLeft ?? 0) + originX);
  hZoom.value = clamped;
  void nextTick(() => {
    if (scroller) scroller.scrollLeft = Math.max(0, smpToX(sample) - originX);
  });
}

function changeZoom(factor: number, originX = laneViewportWidth.value * 0.5): void {
  setZoomAnchored(hZoom.value * factor, originX);
}

function stepZoomButton(direction: -1 | 1): void {
  const step = direction < 0
    ? (hZoom.value <= 1.001 ? 0.1 : 0.25)
    : (hZoom.value < 0.999 ? 0.1 : 0.25);
  setZoomAnchored(hZoom.value + direction * step);
}

function onTimelineWheel(ev: WheelEvent): void {
  if (!ev.ctrlKey) return;
  ev.preventDefault();
  const rect = lanesScrollRef.value?.getBoundingClientRect();
  const origin = rect ? Math.max(0, (ev.clientX - rect.left) / Math.max(0.5, getCurrentPageScale())) : laneViewportWidth.value * 0.5;
  changeZoom(ev.deltaY < 0 ? 1.15 : 1 / 1.15, origin);
}

function onTimelineKeydown(ev: KeyboardEvent): void {
  if (ev.target instanceof HTMLElement && (['INPUT', 'TEXTAREA', 'SELECT'].includes(ev.target.tagName) || ev.target.isContentEditable)) {
    return;
  }
  if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && ['+', '=', '-'].includes(ev.key)) {
    ev.preventDefault();
    changeZoom(ev.key === '-' ? 1 / 1.15 : 1.15);
  } else if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key === 'ArrowLeft') {
    ev.preventDefault();
    selectPhone(Math.max(0, selectedFlatIndex.value - 1), true);
  } else if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key === 'ArrowRight') {
    ev.preventDefault();
    selectPhone(Math.min(flatPhones.value.length - 1, selectedFlatIndex.value + 1), true);
  } else if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key === 'Home') {
    ev.preventDefault();
    if (selectedFlatIndex.value > 0 && flatPhones.value.length) {
      scrollPhoneIntoView(selectedFlatIndex.value);
    } else if (lanesScrollRef.value) {
      lanesScrollRef.value.scrollLeft = 0;
    }
  }
}

function onScrollSync(): void {
  laneScrollLeft.value = lanesScrollRef.value?.scrollLeft ?? 0;
}

let resizeRaf = 0;

onMounted(() => {
  const el = lanesScrollRef.value;
  const f0El = f0LaneRef.value;
  const updateSize = () => {
    const w = el ? Math.floor(el.clientWidth) : 0;
    if (w > 0 && w !== laneViewportWidth.value) laneViewportWidth.value = w;
    const h = f0El ? Math.floor(f0El.clientHeight) : 0;
    if (h >= 80 && h !== f0LaneHeight.value) f0LaneHeight.value = h;
  };
  const scheduleSize = () => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(updateSize);
  };
  updateSize();
  if (typeof ResizeObserver !== 'undefined') {
    widthObserver = new ResizeObserver(scheduleSize);
    if (el) widthObserver.observe(el);
    if (f0El) widthObserver.observe(f0El);
  }
});

onBeforeUnmount(() => {
  cancelAnimationFrame(resizeRaf);
  activeCleanup?.();
  widthObserver?.disconnect();
});
</script>

<template>
  <div class="ep-editor" data-prosody-editor>
    <div class="ep-toolbar">
      <div class="ep-toolbar-group">
        <span class="ep-label">{{ t('explore.prosody.title') }}</span>
        <span class="muted ep-meta">{{ t('explore.prosody.metaSummary', { ms: totalDurationMs, count: flatPhones.length }) }}</span>
        <template v-if="selectedPhone">
          <span class="ep-vsep" aria-hidden="true" />
          <span class="ep-selected-tag">
            <strong class="ipa">[{{ selectedPhone.segment.ipa }}]</strong>
            <span class="muted">{{ t('explore.prosody.minMsHint', { ms: Math.round(selectedPhone.minMs) }) }}</span>
          </span>
          <label class="ep-ms-edit">
            <input
              v-model="durationInputText"
              class="inp ep-ms-inp"
              type="number"
              step="1"
              :aria-label="t('explore.prosody.phoneDurAria', { ipa: selectedPhone.segment.ipa })"
              @keydown.enter.prevent="commitDurationInput"
            >
            <span class="muted">ms</span>
            <button type="button" class="btn xs primary" :disabled="disabled" @click="commitDurationInput">{{ t('explore.prosody.applyBtn') }}</button>
          </label>
        </template>
      </div>

      <div class="ep-toolbar-group">
        <button type="button" class="btn xs" :disabled="!clip || disabled" :title="t('explore.prosody.transposeDownTitle')" @click="shiftTranspose(-1)">
          -1 st
        </button>
        <button type="button" class="btn xs" :disabled="!clip || disabled" :title="t('explore.prosody.transposeUpTitle')" @click="shiftTranspose(1)">
          +1 st
        </button>
        <button type="button" class="btn xs" :disabled="!clip || disabled" :title="t('explore.prosody.slowerTitle')" @click="applySpeedFactor(1.25)">
          {{ t('explore.prosody.slowerBtn') }}
        </button>
        <button type="button" class="btn xs" :disabled="!clip || disabled" :title="t('explore.prosody.fasterTitle')" @click="applySpeedFactor(0.8)">
          {{ t('explore.prosody.fasterBtn') }}
        </button>
        <button type="button" class="btn xs" :disabled="hZoom <= ZOOM_MIN" :title="t('explore.prosody.zoomOutTitle')" @click="stepZoomButton(-1)">
          -
        </button>
        <span class="mono ep-zoom-val" :title="t('explore.prosody.zoomValTitle')" @dblclick="setZoomAnchored(1)">{{ Math.round(hZoom * 100) }}%</span>
        <button type="button" class="btn xs" :disabled="hZoom >= ZOOM_MAX" :title="t('explore.prosody.zoomInTitle')" @click="stepZoomButton(1)">
          +
        </button>
        <button type="button" class="btn xs" :disabled="!clip || !canReset || disabled" :title="t('explore.prosody.resetTitle')" @click="emit('reset')">
          <IconSvg name="refresh" :size="11" />
          <span>{{ t('explore.prosody.resetBtn') }}</span>
        </button>
        <details class="ep-help">
          <summary class="btn xs">{{ t('explore.prosody.shortcutsBtn') }}</summary>
          <dl>
            <dt>{{ t('explore.prosody.scPlayKey') }}</dt><dd>{{ t('explore.prosody.scPlayDesc') }}</dd>
            <dt>{{ t('explore.prosody.scHZoomKey') }}</dt><dd>{{ t('explore.prosody.scHZoomDesc') }}</dd>
            <dt>{{ t('explore.prosody.scVZoomKey') }}</dt><dd>{{ t('explore.prosody.scVZoomDesc') }}</dd>
            <dt>{{ t('explore.prosody.scNavKey') }}</dt><dd>{{ t('explore.prosody.scNavDesc') }}</dd>
            <dt>{{ t('explore.prosody.scUndoKey') }}</dt><dd>{{ t('explore.prosody.scUndoDesc') }}</dd>
            <dt>{{ t('explore.prosody.scEdgeKey') }}</dt><dd>{{ t('explore.prosody.scEdgeDesc') }}</dd>
            <dt>{{ t('explore.prosody.scDrawKey') }}</dt><dd>{{ t('explore.prosody.scDrawDesc') }}</dd>
            <dt>{{ t('explore.prosody.scEscKey') }}</dt><dd>{{ t('explore.prosody.scEscDesc') }}</dd>
          </dl>
        </details>
      </div>
    </div>

    <!-- Synchronized ResearchTimeline-style Phoneme + Freehand F0 Track -->
    <div v-if="clip" class="ep-timeline" tabindex="0" @wheel="onTimelineWheel" @keydown="onTimelineKeydown">
      <div class="ep-headers">
        <div class="ep-hdr-corner mono">48kHz · s</div>
        <div class="ep-hdr-row ep-hdr-phones">
          <span class="ep-hdr-title">{{ t('explore.prosody.hdrPhones') }}</span>
        </div>
        <div class="ep-hdr-row ep-hdr-f0">
          <span class="ep-hdr-title">{{ t('explore.prosody.hdrF0') }}</span>
          <span class="ep-draw-pill">{{ t('explore.prosody.hdrDraw') }}</span>
        </div>
      </div>

      <div ref="lanesScrollRef" class="ep-lanes-scroll" @scroll="onScrollSync">
        <div class="ep-lanes-inner" :style="{ width: `${timelineWidthPx}px` }">
          <div class="ep-playhead" :style="{ left: `${playheadX}px` }" />

          <!-- 1. Time Ruler -->
          <div class="ep-ruler">
            <div
              v-for="tick in rulerTicks"
              :key="`r_${tick.sec}`"
              class="ep-ruler-tick"
              :class="{ major: tick.major }"
              :style="{ left: `${tick.x}px` }"
            >
              <span v-if="tick.major" class="ep-ruler-lbl mono">{{ tick.label }}</span>
            </div>
          </div>

          <!-- 2. Phoneme Tier -->
          <div class="ep-lane-phones" role="list" :aria-label="t('explore.prosody.phonesAria')">
            <div
              v-for="item in flatPhones"
              :key="`${item.syllableId}:${item.segmentIndex}`"
              role="listitem"
              class="ep-phone-blk"
              :class="{
                'is-selected': selectedPhone?.flatIndex === item.flatIndex,
                voiceless: !item.segment.voiced,
                stop: Boolean(item.segment.stop_timing),
                'is-compact': spanWidthPx(item.segment.start_smp, item.segment.end_smp) < 42,
                'is-tiny': spanWidthPx(item.segment.start_smp, item.segment.end_smp) < 16,
              }"
              :style="{
                left: `${smpToX(item.segment.start_smp)}px`,
                width: `${spanWidthPx(item.segment.start_smp, item.segment.end_smp)}px`,
              }"
              :title="t('explore.prosody.phoneBlockTitle', { ipa: item.segment.ipa, ms: item.durationMs })"
              @click="selectPhone(item.flatIndex)"
            >
              <span v-if="spanWidthPx(item.segment.start_smp, item.segment.end_smp) >= 16" class="ipa ep-phone-sym">{{ item.segment.ipa }}</span>
              <span v-if="spanWidthPx(item.segment.start_smp, item.segment.end_smp) >= 42" class="mono ep-phone-ms">
                {{ item.durationMs }}
              </span>
              <span
                v-if="item.segment.stop_timing"
                class="ep-stop-release"
                :style="stopPhaseStyle(item.segment)"
                :title="t('explore.prosody.stopPhaseTitle', { closure: item.segment.stop_timing.closure_ms.toFixed(1), release: item.segment.stop_timing.release_ms.toFixed(1) })"
              />
              <div
                class="ep-edge-handle"
                :title="t('explore.prosody.edgeHandleTitle')"
                @pointerdown="startEdgeDrag(item, $event)"
                @click.stop
              />
            </div>
          </div>

          <!-- 3. Freehand F0 Curve Track (Continuous Line, Zero Dots) -->
          <div
            ref="f0LaneRef"
            class="ep-lane-f0"
            role="img"
            :aria-label="t('explore.prosody.f0LaneAria')"
            @pointerdown="onF0PointerDown"
            @wheel="onF0LaneWheel"
            @dblclick="resetF0VerticalRange"
          >
            <div v-if="hoverDrawHz !== null" class="ep-draw-badge mono" :style="{ left: `${laneScrollLeft + 52}px` }">
              {{ t('explore.prosody.drawBadge', { hz: hoverDrawHz }) }}
            </div>
            <svg class="ep-f0-svg" :width="timelineWidthPx" :height="f0LaneHeight" :viewBox="`0 0 ${timelineWidthPx} ${f0LaneHeight}`">
              <g v-for="reg in voqsRegions" :key="reg.key">
                <rect
                  :x="smpToX(reg.startSmp)"
                  y="0"
                  :width="spanWidthPx(reg.startSmp, reg.endSmp)"
                  :height="f0LaneHeight"
                  class="ep-voqs-band"
                  :class="`is-${reg.kind}`"
                />
                <text
                  v-if="spanWidthPx(reg.startSmp, reg.endSmp) >= 16"
                  :x="smpToX(reg.startSmp) + 4"
                  y="12"
                  class="ep-voqs-lbl ipa"
                >
                  {{ spanWidthPx(reg.startSmp, reg.endSmp) >= 38 ? `${reg.symbol} ${reg.label}` : reg.symbol }}
                </text>
              </g>

              <g v-for="tick in f0Ticks" :key="tick.hz">
                <line
                  x1="0"
                  :x2="timelineWidthPx"
                  :y1="tick.y"
                  :y2="tick.y"
                  class="ep-grid-line"
                />
                <text
                  :x="laneScrollLeft + 5"
                  :y="Math.max(10, Math.min(f0LaneHeight - 3, tick.y - 2))"
                  class="ep-axis-txt mono"
                >
                  {{ tick.hz }}Hz
                </text>
              </g>

              <path
                v-for="(d, idx) in f0Curves.unvoicedPaths"
                :key="`uv_${idx}`"
                :d="d"
                class="ep-f0-unvoiced"
              />
              <path
                v-for="(d, idx) in f0Curves.voicedPaths"
                :key="`v_${idx}`"
                :d="d"
                class="ep-f0-voiced"
              />
              <path
                v-if="draftPathD"
                :d="draftPathD"
                class="ep-f0-draft"
              />
            </svg>
          </div>
        </div>
      </div>
    </div>

    <div v-if="validationMessage" class="ep-error" role="alert">
      <IconSvg name="alert" :size="13" />
      <span>{{ validationMessage }}</span>
    </div>
  </div>
</template>

<style scoped>
.ep-editor {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ep-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.ep-toolbar-group {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.ep-label {
  font-size: 12px;
  font-weight: 700;
  color: var(--text);
}

.ep-meta,
.ep-zoom-val {
  font-size: 11px;
}

.ep-zoom-val {
  cursor: pointer;
  user-select: none;
}

.ep-help {
  position: relative;
  flex: none;
  z-index: var(--z-popover);
}

.ep-help summary {
  list-style: none;
}

.ep-help dl {
  position: absolute;
  right: 0;
  top: calc(100% + 4px);
  margin: 0;
  min-width: max-content;
  display: grid;
  grid-template-columns: auto auto;
  gap: 6px 14px;
  padding: 10px 12px;
  font-size: 11px;
  background: var(--panel);
  border: 1px solid var(--panel-border);
  border-radius: var(--r-ctrl);
  box-shadow: var(--popover-shadow);
}

.ep-help dt {
  color: var(--accent);
  font-weight: 600;
}

.ep-help dd {
  margin: 0;
  color: var(--text);
}

.ep-vsep {
  width: 1px;
  height: 14px;
  background: var(--panel-border);
}

.ep-selected-tag {
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.ep-ms-edit {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
}

.ep-ms-inp {
  width: 66px;
  min-height: 24px;
  padding: 1px 6px;
  font-size: 12px;
}

.ep-timeline {
  flex: 1;
  min-height: 162px;
  display: flex;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: var(--panel);
  overflow: hidden;
}

.ep-headers {
  width: 78px;
  flex: none;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--panel-border);
  background: var(--ctrl-bg);
}

.ep-hdr-corner {
  height: 22px;
  padding: 0 8px;
  display: flex;
  align-items: center;
  font-size: 10px;
  color: var(--muted);
  border-bottom: 1px solid var(--panel-border);
}

.ep-hdr-row {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 3px;
  padding: 0 8px 0 11px;
  font-size: 11px;
  border-bottom: 1px solid var(--panel-border);
}

.ep-hdr-row:last-child {
  border-bottom: none;
}

.ep-hdr-phones {
  height: 34px;
  box-shadow: inset 3px 0 var(--teal);
  background: linear-gradient(90deg, color-mix(in srgb, var(--teal) 14%, transparent), transparent);
}

.ep-hdr-f0 {
  flex: 1 1 auto;
  min-height: 106px;
  box-shadow: inset 3px 0 var(--warning);
  background: linear-gradient(90deg, color-mix(in srgb, var(--warning) 14%, transparent), transparent);
}

.ep-hdr-title {
  font-weight: 700;
  color: var(--text);
}

.ep-draw-pill {
  align-self: flex-start;
  padding: 1px 6px;
  border-radius: var(--r-pill);
  font-size: 10px;
  font-weight: 600;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, var(--panel));
  border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--panel-border));
}

.ep-lanes-scroll {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  overflow-x: auto;
  overflow-y: hidden;
  position: relative;
}

.ep-lanes-inner {
  position: relative;
  min-width: 100%;
  min-height: 100%;
  display: flex;
  flex-direction: column;
}

.ep-playhead {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1.5px;
  background: var(--danger);
  pointer-events: none;
  z-index: calc(var(--z-base) + 6);
}

.ep-ruler {
  position: relative;
  height: 22px;
  border-bottom: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--ctrl-bg) 70%, transparent);
}

.ep-ruler-tick {
  position: absolute;
  bottom: 0;
  width: 1px;
  height: 5px;
  background: var(--panel-border);
}

.ep-ruler-tick.major {
  height: 10px;
  background: var(--muted);
}

.ep-ruler-lbl {
  position: absolute;
  top: -11px;
  left: 3px;
  font-size: 10px;
  color: var(--muted);
  white-space: nowrap;
}

.ep-lane-phones {
  position: relative;
  height: 34px;
  border-bottom: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--teal) 7%, var(--panel));
}

.ep-phone-blk {
  position: absolute;
  top: 2px;
  bottom: 2px;
  border-radius: max(2px, calc(var(--r-ctrl) - 3px));
  border: 1px solid color-mix(in srgb, var(--teal) 45%, var(--panel-border));
  background: color-mix(in srgb, var(--teal) 22%, var(--panel));
  padding: 0 6px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 3px;
  cursor: pointer;
  overflow: hidden;
  user-select: none;
}

.ep-phone-blk.is-compact {
  padding: 0 2px;
  justify-content: center;
}

.ep-phone-blk.is-tiny {
  padding: 0;
}

.ep-phone-blk.voiceless {
  border-color: color-mix(in srgb, var(--muted) 55%, var(--panel-border));
  background: repeating-linear-gradient(
      120deg,
      transparent 0 6px,
      color-mix(in srgb, var(--teal) 10%, transparent) 6px 8px
    ),
    color-mix(in srgb, var(--teal) 8%, var(--panel));
}

.ep-phone-blk.stop {
  border-style: dashed;
}

.ep-phone-blk.is-selected {
  z-index: calc(var(--z-base) + 2);
  background: var(--accent);
  border-color: var(--accent);
  color: var(--on-accent);
}

.ep-phone-blk.is-selected .ep-phone-sym,
.ep-phone-blk.is-selected .ep-phone-ms {
  color: inherit;
}

.ep-phone-sym {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}

.ep-phone-ms {
  font-size: 10px;
  color: var(--muted);
}

.ep-stop-release {
  position: absolute;
  bottom: 0;
  height: 3px;
  min-width: 2px;
  border-left: 1px solid var(--on-accent);
  background: var(--warning);
  pointer-events: none;
  z-index: calc(var(--z-base) + 2);
}

.ep-edge-handle {
  position: absolute;
  top: 0;
  right: -2px;
  bottom: 0;
  width: 7px;
  cursor: col-resize;
  z-index: calc(var(--z-base) + 4);
}

.ep-edge-handle:hover {
  background: color-mix(in srgb, var(--accent) 48%, transparent);
}

.ep-lane-f0 {
  position: relative;
  flex: 1 1 auto;
  min-height: 106px;
  background: color-mix(in srgb, var(--warning) 8%, var(--panel));
  cursor: crosshair;
  touch-action: none;
  user-select: none;
}

.ep-draw-badge {
  position: absolute;
  top: 6px;
  padding: 1px 7px;
  border-radius: var(--r-pill);
  font-size: 11px;
  color: var(--on-accent);
  background: var(--accent);
  pointer-events: none;
  z-index: calc(var(--z-base) + 5);
}

.ep-f0-svg {
  position: absolute;
  top: 0;
  left: 0;
  display: block;
  pointer-events: none;
}

.ep-grid-line {
  stroke: var(--panel-border);
  stroke-opacity: 0.45;
  stroke-width: 0.8;
}

.ep-axis-txt {
  font-size: 10px;
  fill: var(--muted);
  opacity: 0.9;
}

.ep-voqs-band {
  fill: color-mix(in srgb, var(--accent) 8%, transparent);
}

.ep-voqs-band.is-falsetto {
  fill: color-mix(in srgb, var(--accent) 13%, transparent);
}

.ep-voqs-band.is-creaky {
  fill: color-mix(in srgb, var(--warning) 13%, transparent);
}

.ep-voqs-band.is-voiceless {
  fill: color-mix(in srgb, var(--muted) 12%, transparent);
}

.ep-voqs-lbl {
  font-size: 10px;
  font-weight: 600;
  fill: var(--text);
  opacity: 0.72;
}

.ep-f0-unvoiced {
  fill: none;
  stroke: var(--warning);
  stroke-opacity: 0.55;
  stroke-width: 1.5;
  stroke-dasharray: 3 3;
}

.ep-f0-voiced {
  fill: none;
  stroke: var(--warning);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.ep-f0-draft {
  fill: none;
  stroke: var(--accent);
  stroke-width: 2.2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.ep-error {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--danger);
  background: color-mix(in srgb, var(--danger) 10%, var(--panel));
  color: var(--danger);
  font-size: 12px;
}
</style>
