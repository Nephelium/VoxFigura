<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { SAMPLE_RATE_HZ } from '@vocalcut/core';
import { t } from '@/i18n';
import {
  applyPraatPreEmphasis,
  computePraatSpectrogramSlice,
  estimatePraatGlobalPeakDb,
  fillPraatSpectrogramRgba,
  spectrogramFrequencyTicks,
} from './praat-spectrogram';
import type { SpectrogramBandwidthMode, SpectrogramMaxHz } from './timeline-tracks';

const props = defineProps<{
  audioBuffer: AudioBuffer | null;
  audioOffsetSmp: number;
  pxPerSec: number;
  viewLeft: number;
  viewScroll: number;
  viewSvgWidth: number;
  timelineWidthPx: number;
  height: number;
  collapsed: boolean;
  mode: SpectrogramBandwidthMode;
  maxHz: SpectrogramMaxHz;
  dynamicRangeDb: number;
  darkMode: boolean;
  orderStyle: number;
}>();

const emit = defineEmits<{
  (e: 'lane-pointerdown', ev: PointerEvent, el: HTMLElement | null): void;
  (e: 'resize-pointerdown', ev: PointerEvent): void;
  (e: 'toggle-tall'): void;
}>();

const laneRef = ref<HTMLDivElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);

const hoverReadout = ref<{ timeSec: number; freqHz: number; yPx: number } | null>(null);

const freqTicks = computed(() => spectrogramFrequencyTicks(props.maxHz, props.height));

function hzToY(hz: number): number {
  const frac = Math.max(0, Math.min(1, hz / props.maxHz));
  return (1 - frac) * Math.max(1, props.height);
}

function formatFreqLabel(hz: number): string {
  if (hz === 0) return '0 Hz';
  if (hz >= 1000 && hz % 1000 === 0) return `${hz / 1000} kHz`;
  return `${(hz / 1000).toFixed(1)} kHz`;
}

// Worker management (latest-wins coalescing + zero-flash pan projection)
interface WorkerReply {
  reqId: number;
  sourceId: number;
  viewLeftPx: number;
  viewWidthPx: number;
  pxPerSec: number;
  width: number;
  height: number;
  levels: Uint8ClampedArray<ArrayBuffer>;
  columnMask: Uint8Array<ArrayBuffer>;
}

interface RenderedSnapshot {
  sourceId: number;
  audioOffsetSmp: number;
  viewLeftPx: number;
  viewWidthPx: number;
  pxPerSec: number;
  mode: SpectrogramBandwidthMode;
  maxHz: SpectrogramMaxHz;
  dynamicRangeDb: number;
  darkMode: boolean;
  levels: Uint8ClampedArray<ArrayBuffer>;
  columnMask: Uint8Array<ArrayBuffer>;
  width: number;
  height: number;
  offscreen: HTMLCanvasElement;
}

let worker: Worker | null = null;
let destroyed = false;
let sourceSeq = 0;
let activeSourceId = 0;
let reqSeq = 0;
let inFlightReqId = 0;
let needsRerender = false;
let rafHandle: number | null = null;
let lastSnapshot: RenderedSnapshot | null = null;

// Sync fallback state when Web Worker is unavailable
let fallbackPreEmph: Float32Array | null = null;
let fallbackSr = 48000;
let fallbackDurSec = 0;
const fallbackPeakCache = new Map<string, number>();

function ensureWorker(): Worker | null {
  if (destroyed || typeof Worker === 'undefined') return null;
  if (!worker) {
    try {
      worker = new Worker(new URL('./praat-spectrogram.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (ev: MessageEvent<WorkerReply>) => {
        if (destroyed) return;
        const reply = ev.data;
        if (reply.reqId === inFlightReqId) {
          inFlightReqId = 0;
        }
        if (reply.sourceId === activeSourceId && reply.reqId >= (lastSnapshot ? 0 : 0)) {
          commitSlice(reply);
        }
        if (needsRerender) {
          needsRerender = false;
          scheduleRender();
        }
      };
      worker.onerror = () => {
        inFlightReqId = 0;
      };
    } catch {
      worker = null;
    }
  }
  return worker;
}

function buildOffscreenFromLevels(
  levels: Uint8ClampedArray,
  columnMask: Uint8Array,
  width: number,
  height: number,
  darkMode: boolean,
): HTMLCanvasElement {
  const off = document.createElement('canvas');
  off.width = width;
  off.height = height;
  const ctx = off.getContext('2d');
  if (!ctx) return off;
  const img = ctx.createImageData(width, height);
  fillPraatSpectrogramRgba(img.data, levels, columnMask, width, height, darkMode);
  ctx.putImageData(img, 0, 0);
  return off;
}

function projectSnapshotOntoCanvas(): void {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const targetW = Math.max(1, Math.min(1600, Math.round(props.viewSvgWidth)));
  const targetH = Math.max(24, Math.min(256, Math.round(props.height * 1.5)));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, targetW, targetH);

  const snap = lastSnapshot;
  if (
    !snap
    || snap.sourceId !== activeSourceId
    || snap.audioOffsetSmp !== props.audioOffsetSmp
    || snap.mode !== props.mode
    || snap.maxHz !== props.maxHz
    || snap.dynamicRangeDb !== props.dynamicRangeDb
    || snap.pxPerSec <= 0
    || props.pxPerSec <= 0
    || props.viewSvgWidth <= 0
  ) {
    return;
  }

  // Re-color cached levels immediately when light/dark theme flips
  if (snap.darkMode !== props.darkMode) {
    snap.offscreen = buildOffscreenFromLevels(snap.levels, snap.columnMask, snap.width, snap.height, props.darkMode);
    snap.darkMode = props.darkMode;
  }

  const prevStartSec = snap.viewLeftPx / snap.pxPerSec;
  const prevSpanSec = snap.viewWidthPx / snap.pxPerSec;
  const destLeftPx = prevStartSec * props.pxPerSec - props.viewLeft;
  const destWidthPx = prevSpanSec * props.pxPerSec;
  const scaleX = targetW / props.viewSvgWidth;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(snap.offscreen, destLeftPx * scaleX, 0, destWidthPx * scaleX, targetH);
}

function commitSlice(reply: WorkerReply): void {
  const off = buildOffscreenFromLevels(reply.levels, reply.columnMask, reply.width, reply.height, props.darkMode);
  lastSnapshot = {
    sourceId: reply.sourceId,
    audioOffsetSmp: props.audioOffsetSmp,
    viewLeftPx: reply.viewLeftPx,
    viewWidthPx: reply.viewWidthPx,
    pxPerSec: reply.pxPerSec,
    mode: props.mode,
    maxHz: props.maxHz,
    dynamicRangeDb: props.dynamicRangeDb,
    darkMode: props.darkMode,
    levels: reply.levels,
    columnMask: reply.columnMask,
    width: reply.width,
    height: reply.height,
    offscreen: off,
  };
  projectSnapshotOntoCanvas();
}

function uploadSourceToWorker(buffer: AudioBuffer | null): void {
  activeSourceId = ++sourceSeq;
  lastSnapshot = null;
  inFlightReqId = 0;
  needsRerender = false;
  fallbackPreEmph = null;
  fallbackPeakCache.clear();

  const canvas = canvasRef.value;
  if (canvas) {
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
  }

  if (!buffer || buffer.length < 8) return;

  // Use channel 0 directly (safe for mono & stereo L+EGG recordings)
  const mono = new Float32Array(buffer.getChannelData(0));
  const w = ensureWorker();
  if (w) {
    w.postMessage(
      {
        type: 'source',
        sourceId: activeSourceId,
        pcm: mono,
        sampleRate: buffer.sampleRate,
        durationSec: buffer.duration,
      },
      [mono.buffer],
    );
  } else {
    fallbackSr = buffer.sampleRate;
    fallbackDurSec = buffer.duration;
    fallbackPreEmph = applyPraatPreEmphasis(mono, fallbackSr);
  }
}

function dispatchRenderNow(): void {
  if (destroyed || props.collapsed || !props.audioBuffer || props.viewSvgWidth <= 1 || props.pxPerSec <= 0) {
    return;
  }
  projectSnapshotOntoCanvas();

  const renderWidth = Math.max(64, Math.min(1400, Math.round(props.viewSvgWidth)));
  const renderHeight = Math.max(48, Math.min(256, Math.round(props.height * 1.5)));
  const audioOffsetSec = props.audioOffsetSmp / SAMPLE_RATE_HZ;

  const w = ensureWorker();
  if (w) {
    if (inFlightReqId !== 0) {
      needsRerender = true;
      return;
    }
    const reqId = ++reqSeq;
    inFlightReqId = reqId;
    w.postMessage({
      type: 'slice',
      reqId,
      sourceId: activeSourceId,
      viewLeftPx: props.viewLeft,
      viewWidthPx: props.viewSvgWidth,
      pxPerSec: props.pxPerSec,
      audioOffsetSec,
      renderWidth,
      renderHeight,
      mode: props.mode,
      maxHz: props.maxHz,
      dynamicRangeDb: props.dynamicRangeDb,
    });
    return;
  }

  if (!fallbackPreEmph) return;
  const cacheKey = `${props.mode}:${props.maxHz}`;
  let globalPeakDb = fallbackPeakCache.get(cacheKey);
  if (globalPeakDb === undefined) {
    globalPeakDb = estimatePraatGlobalPeakDb(fallbackPreEmph, fallbackSr, props.mode, props.maxHz);
    fallbackPeakCache.set(cacheKey, globalPeakDb);
  }
  const slice = computePraatSpectrogramSlice({
    pcm: fallbackPreEmph,
    sampleRate: fallbackSr,
    audioDurationSec: fallbackDurSec,
    viewLeftPx: props.viewLeft,
    viewWidthPx: props.viewSvgWidth,
    pxPerSec: props.pxPerSec,
    audioOffsetSec,
    renderWidth,
    renderHeight,
    mode: props.mode,
    maxHz: props.maxHz,
    dynamicRangeDb: props.dynamicRangeDb,
    globalPeakDb,
  });
  commitSlice({
    reqId: ++reqSeq,
    sourceId: activeSourceId,
    viewLeftPx: props.viewLeft,
    viewWidthPx: props.viewSvgWidth,
    pxPerSec: props.pxPerSec,
    width: slice.width,
    height: slice.height,
    levels: slice.levels,
    columnMask: slice.columnMask,
  });
}

function scheduleRender(): void {
  if (destroyed || props.collapsed || !props.audioBuffer) return;
  projectSnapshotOntoCanvas();
  if (rafHandle !== null) return;
  rafHandle = window.requestAnimationFrame(() => {
    rafHandle = null;
    dispatchRenderNow();
  });
}

watch(
  () => props.audioBuffer,
  (buf) => {
    uploadSourceToWorker(buf);
    if (buf && !props.collapsed) scheduleRender();
  },
  { immediate: true },
);

watch(
  () => [
    props.collapsed,
    props.viewLeft,
    props.viewSvgWidth,
    props.pxPerSec,
    props.audioOffsetSmp,
    props.height,
    props.mode,
    props.maxHz,
    props.dynamicRangeDb,
  ] as const,
  ([collapsed]) => {
    if (!collapsed && props.audioBuffer) scheduleRender();
  },
);

watch(
  () => props.darkMode,
  () => {
    if (!props.collapsed && props.audioBuffer) projectSnapshotOntoCanvas();
  },
);

function onPointerMove(e: PointerEvent): void {
  if (props.collapsed || !props.audioBuffer || !laneRef.value || props.pxPerSec <= 0) {
    hoverReadout.value = null;
    return;
  }
  const rect = laneRef.value.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    hoverReadout.value = null;
    return;
  }
  const localX = ((e.clientX - rect.left) / rect.width) * props.timelineWidthPx;
  const localY = Math.max(0, Math.min(props.height, ((e.clientY - rect.top) / rect.height) * props.height));
  const timeSec = Math.max(0, localX / props.pxPerSec);
  const freqHz = Math.round(Math.max(0, Math.min(props.maxHz, (1 - localY / Math.max(1, props.height)) * props.maxHz)));
  hoverReadout.value = { timeSec, freqHz, yPx: localY };
}

function onPointerLeave(): void {
  hoverReadout.value = null;
}

onBeforeUnmount(() => {
  destroyed = true;
  if (rafHandle !== null) {
    window.cancelAnimationFrame(rafHandle);
    rafHandle = null;
  }
  worker?.terminate();
  worker = null;
  lastSnapshot = null;
  fallbackPreEmph = null;
});
</script>

<template>
  <div
    ref="laneRef"
    class="rt-lane rt-lane-spec sci-plane"
    :class="{ 'is-collapsed': collapsed, 'has-audio': Boolean(audioBuffer) }"
    :style="{ height: `${height}px`, order: orderStyle }"
    @pointerdown="emit('lane-pointerdown', $event, laneRef)"
    @pointermove="onPointerMove"
    @pointerleave="onPointerLeave"
    @dblclick="emit('toggle-tall')"
  >
    <template v-if="!collapsed">
      <canvas
        v-show="Boolean(audioBuffer)"
        ref="canvasRef"
        class="spec-canvas"
        :style="{ width: `${viewSvgWidth}px`, height: `${height}px` }"
        aria-hidden="true"
      />
      <svg
        v-if="audioBuffer"
        class="lane-svg spec-overlay-svg"
        :width="viewSvgWidth"
        :height="height"
        :viewBox="`${viewLeft} 0 ${viewSvgWidth} ${height}`"
        aria-hidden="true"
      >
        <g v-for="hz in freqTicks" :key="hz">
          <line
            v-if="hz > 0 && hz < maxHz"
            x1="0"
            :x2="timelineWidthPx"
            :y1="hzToY(hz)"
            :y2="hzToY(hz)"
            class="spec-grid-line"
          />
          <text
            :x="viewScroll + 6"
            :y="hz === maxHz ? 10 : hz === 0 ? Math.max(10, height - 3) : Math.max(10, Math.min(height - 3, hzToY(hz) - 2))"
            class="spec-axis-txt mono"
          >
            {{ formatFreqLabel(hz) }}
          </text>
        </g>
        <line
          v-if="hoverReadout"
          x1="0"
          :x2="timelineWidthPx"
          :y1="hoverReadout.yPx"
          :y2="hoverReadout.yPx"
          class="spec-crosshair-h"
        />
      </svg>
      <div
        v-if="hoverReadout && audioBuffer"
        class="spec-cursor-badge mono"
        :style="{ left: `${viewScroll + 74}px` }"
      >
        {{ hoverReadout.timeSec.toFixed(3) }} s · {{ hoverReadout.freqHz }} Hz
      </div>
      <div
        v-if="!audioBuffer"
        class="spec-empty-hint muted"
        :style="{ left: `${viewScroll + 12}px` }"
      >
        {{ t('research.tl.ui.specEmptyHint') }}
      </div>
    </template>
    <div v-else class="rt-lane-collapsed-bar" :style="{ left: `${viewScroll + 10}px` }">
      <span class="muted">{{ t('research.tl.ui.collapsedBadge') }}</span>
    </div>
    <div
      v-if="!collapsed"
      class="rt-row-resizer"
      @pointerdown.stop="emit('resize-pointerdown', $event)"
    />
  </div>
</template>

<style scoped>
.rt-lane-spec {
  --track-color: var(--text);
  position: relative;
  cursor: crosshair;
  background-color: color-mix(in srgb, var(--panel) 94%, var(--sidebar));
}

.rt-lane-spec.has-audio:not(.is-collapsed) {
  background-color: var(--panel);
}

.spec-canvas {
  position: absolute;
  top: 0;
  left: var(--view-left);
  display: block;
  pointer-events: none;
}

.spec-overlay-svg {
  position: absolute;
  top: 0;
  left: var(--view-left);
  display: block;
  pointer-events: none;
  z-index: var(--z-base);
}

.spec-grid-line {
  stroke: var(--accent);
  stroke-opacity: 0.24;
  stroke-width: 0.85;
  stroke-dasharray: 3 4;
}

.spec-axis-txt {
  font-size: 0.708333rem;
  fill: var(--text);
  opacity: 0.88;
  paint-order: stroke;
  stroke: var(--panel);
  stroke-width: 3px;
  stroke-linejoin: round;
}

.spec-crosshair-h {
  stroke: var(--danger);
  stroke-opacity: 0.68;
  stroke-width: 0.9;
  stroke-dasharray: 3 3;
}

.spec-cursor-badge {
  position: absolute;
  top: 4px;
  z-index: var(--z-base);
  padding: 1px 6px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--panel) 88%, transparent);
  color: var(--text);
  font-size: 0.72rem;
  pointer-events: none;
  white-space: nowrap;
}

.spec-empty-hint {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  font-size: 0.82rem;
  pointer-events: none;
  white-space: nowrap;
}

.rt-lane-collapsed-bar {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  font-size: 0.75rem;
  pointer-events: none;
  white-space: nowrap;
  opacity: 0.72;
}
</style>
