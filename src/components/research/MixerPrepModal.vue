<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { t } from '@/i18n';
import { resolvePlaybackWindow } from '@/data/playback-transport';
import { parseTextGrid, SAMPLE_RATE_HZ, stringifyTextGrid, type TextGridDocument } from '@vocalcut/core';
import type { M27AlignmentLanguage } from '@vocalcut/model-adapters';
import { alignRecording } from './recording-alignment';
import { ALIGNMENT_LANG_OPTIONS, isPurePhoneLang, toTranscriptionLang } from './alignment-options';
import { createModalBackdropGuard } from './modal-backdrop-guard';
import CustomSelect from '@/components/common/CustomSelect.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import { denoiseFile } from '@/data/denoise';
import { isDeepSeekApiBase } from '@/data/deepseek';
import { readTextGridFile } from '@/data/textgrid-alignment';
import { synthesisGainMode } from '@/data/voice-renderer';
import { createVoicePlaybackBus, voicePlaybackGain } from '@/data/voice-playback-gain';
import { useWorkbenchStore } from '@/stores/workbench';
import { detectLeadingTrailingSilence } from './audio-cut';
import ReconstructionTranscriptionActions from './ReconstructionTranscriptionActions.vue';
import { useLocalAsrSetup } from './reconstruction-asr-setup';
import { requestTranscription } from './reconstruction-transcription';
import { downloadTextFile } from './research-utils';
import { cleanTextGridWordLabels } from './m27-session';
import { MixerSpectrogramCache } from './mixer-spectrogram';
import {
  WAVE_MAX_ZOOM,
  WAVE_MIN_ZOOM,
  clampWaveViewport,
  computePcmPeakAbs,
  drawPaperWaveform,
  zoomViewportAround,
} from './paper-waveform';
import {
  cloneTextGrid,
  countAnnotatedSegments,
  createEqualTextGrid,
  cropTextGridKeepRange,
  exciseAudioBlobRange,
  exciseTextGridRange,
  extractIntervalTiers,
  findPreferredPhoneTierIndex,
  isPhoneTierName,
  mergeIntervalWithNextInTier,
  moveBoundaryInTier,
  sliceAudioBlobKeepRange,
  splitIntervalInTier,
  updateIntervalLabelInTier,
} from './mixer-prep-utils';
import { formatAudioTime, mixerAnchors, type MixerAudio, type MixerDevice } from './voice-mixer';

export type PrepSlotId = 'preset' | 'a' | 'b';

export interface PrepSlotDraft {
  file: Blob | null;
  initialFile: Blob | null;
  name: string;
  duration: number;
  audioChanged: boolean;
  grid: TextGridDocument | null;
  transcript: string;
  peaks: number[];
  undoStack: Array<{ file: Blob; duration: number; grid: TextGridDocument | null }>;
}

export interface PrepSaveSlotResult {
  file: Blob | null;
  name: string;
  audioChanged: boolean;
  grid: TextGridDocument | null;
  transcript: string;
}

const props = defineProps<{
  open: boolean;
  mode: 'preset' | 'dual';
  initialTarget: PrepSlotId;
  audioPreset: MixerAudio | null;
  audioA: MixerAudio | null;
  audioB: MixerAudio | null;
  gridPreset: TextGridDocument | null;
  gridA: TextGridDocument | null;
  gridB: TextGridDocument | null;
  transcriptPreset: string;
  transcriptA: string;
  transcriptB: string;
  device: MixerDevice;
}>();

const emit = defineEmits<{
  close: [];
  save: [slots: Partial<Record<PrepSlotId, PrepSaveSlotResult>>];
}>();

const store = useWorkbenchStore();
const specCache = new MixerSpectrogramCache();

const activeSlot = ref<PrepSlotId>('a');
const bgMode = ref<'waveform' | 'spectrogram'>('waveform');
const lang = ref<M27AlignmentLanguage>('auto');
const langOptions = ALIGNMENT_LANG_OPTIONS;
const isPurePhoneMode = computed(() => isPurePhoneLang(lang.value));

const drafts = ref<Record<PrepSlotId, PrepSlotDraft>>({
  preset: emptyDraft(),
  a: emptyDraft(),
  b: emptyDraft(),
});

const activeTierIndex = ref(0);
const selectedIntervalIdx = ref<number | null>(null);
const selStart = ref<number | null>(null);
const selEnd = ref<number | null>(null);
const viewZoom = ref(1);
const viewStartSec = ref(0);

const waveCanvas = ref<HTMLCanvasElement | null>(null);
const tierTrackEl = ref<HTMLElement | null>(null);
const gridFileInput = ref<HTMLInputElement | null>(null);
const specBitmap = shallowRef<HTMLCanvasElement | null>(null);
const specRangeBitmap = shallowRef<{ start: number; span: number; canvas: HTMLCanvasElement } | null>(null);
let specRangeTimer = 0;
const activePcm = shallowRef<Float32Array | null>(null);
const activeSampleRate = ref(0);
const activePcmPeak = ref(1);

const transcribing = ref(false);
const aligning = ref(false);
const editingAudio = ref(false);
const denoisingAudio = ref(false);
const statusText = ref('');
const statusFailed = ref(false);

const playing = ref(false);
const playheadSec = ref<number | null>(null);
let audioCtx: AudioContext | null = null;
let playSource: AudioBufferSourceNode | null = null;
let playRaf = 0;
let playStartCtxTime = 0;
let playOffsetSec = 0;
let playStopAtSec = 0;
let decodedCache = new WeakMap<Blob, AudioBuffer>();
let asrAbort: AbortController | null = null;
let specSeq = 0;

// Drag state for waveform selection & tier boundary fine-tuning
let waveDragMode: 'none' | 'sweep' | 'left' | 'right' = 'none';
let waveAnchorSec = 0;
let draggingBoundaryIdx: number | null = null;
let draggingBoundaryEl: HTMLElement | null = null;
let draggingBoundaryPointerId: number | null = null;
const dragBoundaryReadout = ref<string>('');

const PAD_X = 12;

function emptyDraft(): PrepSlotDraft {
  return {
    file: null,
    initialFile: null,
    name: '',
    duration: 0,
    audioChanged: false,
    grid: null,
    transcript: '',
    peaks: [],
    undoStack: [],
  };
}

const currentDraft = computed(() => drafts.value[activeSlot.value]);
const hasAudio = computed(() => Boolean(currentDraft.value.file && currentDraft.value.duration > 0));
const currentTiers = computed(() => extractIntervalTiers(currentDraft.value.grid));
const currentTier = computed(() => currentTiers.value[activeTierIndex.value] ?? currentTiers.value[0] ?? null);
const isPhoneTier = computed(() => isPhoneTierName(currentTier.value?.name ?? ''));
const currentIntervals = computed(() => currentTier.value?.intervals ?? []);
const selectedInterval = computed(() => {
  const idx = selectedIntervalIdx.value;
  if (idx === null) return null;
  return currentIntervals.value[idx] ?? null;
});

const hasSelection = computed(
  () => selStart.value !== null && selEnd.value !== null && selEnd.value - selStart.value >= 0.015,
);

const deepSeekAsrKey = computed(() =>
  store.deepSeekAsrEnabled.value && isDeepSeekApiBase(store.aiToolsBaseUrl.value)
    ? store.aiToolsApiKey.value
    : '',
);

const transcribingMode = ref<'local' | 'cloud' | null>(null);
const localAsr = useLocalAsrSetup(
  computed(() => props.open && hasAudio.value),
  store.localWhisperModel,
  store.setLocalWhisperModel,
);
const { status: localAsrStatus, message: localAsrMessage, pendingModel: localAsrPending } = localAsr;

const busy = computed(() => transcribing.value || aligning.value || editingAudio.value || denoisingAudio.value);
const backdropGuard = createModalBackdropGuard(() => busy.value || waveDragMode !== 'none' || draggingBoundaryIdx !== null);

const dualMatchInfo = computed(() => {
  if (props.mode !== 'dual') return null;
  const da = drafts.value.a;
  const db = drafts.value.b;
  if (!da.file || !db.file) return { tone: 'muted' as const, text: t('research.mixer.prep.dualNeedBoth') };
  if (!da.grid || !db.grid) {
    return { tone: 'warn' as const, text: t('research.mixer.prep.dualNeedGrids') };
  }
  try {
    const anchors = mixerAnchors(da.grid, db.grid, da.duration, db.duration);
    return {
      tone: 'good' as const,
      text: t('research.mixer.prep.dualMatched', { count: anchors.length }),
    };
  } catch (err) {
    return {
      tone: 'warn' as const,
      text: err instanceof Error ? err.message : t('research.mixer.prep.dualMismatch'),
    };
  }
});

const otherSpeakerLabels = computed(() => {
  if (props.mode !== 'dual') return [];
  const otherId: PrepSlotId = activeSlot.value === 'a' ? 'b' : 'a';
  const otherGrid = drafts.value[otherId].grid;
  const tiers = extractIntervalTiers(otherGrid);
  if (!tiers.length) return [];
  const pref = tiers.find((t) => /syl|word|char|text|音节|词|字/i.test(t.name)) ?? tiers[0];
  return pref.intervals.map((iv) => iv.text.trim()).filter((t) => t && t !== 'sil' && t !== 'sp');
});

async function decodeBlob(blob: Blob): Promise<AudioBuffer> {
  const cached = decodedCache.get(blob);
  if (cached) return cached;
  const bytes = await blob.arrayBuffer();
  const decoded = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(bytes.slice(0));
  decodedCache.set(blob, decoded);
  return decoded;
}

async function computePeaks(blob: Blob, bins = 280): Promise<{ peaks: number[]; duration: number }> {
  const buf = await decodeBlob(blob);
  const ch = buf.getChannelData(0);
  const step = Math.max(1, Math.floor(ch.length / bins));
  const peaks: number[] = [];
  let maxPeak = 0;
  for (let i = 0; i < bins; i++) {
    const start = i * step;
    const end = Math.min(ch.length, start + step);
    let p = 0;
    for (let j = start; j < end; j++) {
      const a = Math.abs(ch[j]);
      if (a > p) p = a;
    }
    peaks.push(p);
    if (p > maxPeak) maxPeak = p;
  }
  const norm = maxPeak > 1e-5 ? maxPeak : 1;
  return {
    peaks: peaks.map((p) => p / norm),
    duration: buf.duration,
  };
}

async function initDraft(slot: PrepSlotId, audio: MixerAudio | null, grid: TextGridDocument | null, transcript: string) {
  if (!audio?.file) {
    drafts.value[slot] = emptyDraft();
    return;
  }
  const basePeaks = audio.analysis?.waveform_peaks?.length ? [...audio.analysis.waveform_peaks] : [];
  drafts.value[slot] = {
    file: audio.file,
    initialFile: audio.file,
    name: audio.name,
    duration: audio.analysis?.dur_sec ?? audio.duration,
    audioChanged: false,
    grid: grid ? cloneTextGrid(grid) : null,
    transcript,
    peaks: basePeaks,
    undoStack: [],
  };
  if (!basePeaks.length) {
    try {
      const measured = await computePeaks(audio.file);
      if (drafts.value[slot].file === audio.file) {
        drafts.value[slot].peaks = measured.peaks;
        drafts.value[slot].duration = measured.duration;
      }
    } catch {
      // ignore decode error
    }
  }
}

watch(
  () => props.open,
  async (isOpen) => {
    stopPlayback();
    if (!isOpen) return;
    activeSlot.value = props.mode === 'preset' ? 'preset' : props.initialTarget === 'b' ? 'b' : 'a';
    statusText.value = '';
    statusFailed.value = false;
    selStart.value = null;
    selEnd.value = null;
    viewZoom.value = 1;
    viewStartSec.value = 0;
    specRangeBitmap.value = null;
    selectedIntervalIdx.value = null;
    activeTierIndex.value = 0;
    await Promise.all([
      initDraft('preset', props.audioPreset, props.gridPreset, props.transcriptPreset),
      initDraft('a', props.audioA, props.gridA, props.transcriptA),
      initDraft('b', props.audioB, props.gridB, props.transcriptB),
    ]);
    activeTierIndex.value = findPreferredPhoneTierIndex(currentTiers.value);
    backdropGuard.reset();
    await syncActivePcm();
    await nextTick();
    void refreshSpectrogram();
    drawWaveCanvas();
  },
);

watch(activeSlot, () => {
  stopPlayback();
  selStart.value = null;
  selEnd.value = null;
  viewZoom.value = 1;
  viewStartSec.value = 0;
  specRangeBitmap.value = null;
  selectedIntervalIdx.value = null;
  activeTierIndex.value = findPreferredPhoneTierIndex(currentTiers.value);
  statusText.value = '';
  statusFailed.value = false;
  void syncActivePcm();
  void refreshSpectrogram();
  void nextTick(drawWaveCanvas);
});

watch(currentTiers, (tiers, prev) => {
  if (!tiers.length) {
    activeTierIndex.value = 0;
  } else if (!prev?.length || activeTierIndex.value >= tiers.length) {
    activeTierIndex.value = findPreferredPhoneTierIndex(tiers);
  }
});

watch([bgMode, () => store.resolvedColorMode.value, () => currentDraft.value.file], () => {
  viewZoom.value = 1;
  viewStartSec.value = 0;
  specRangeBitmap.value = null;
  void syncActivePcm();
  void refreshSpectrogram();
  void nextTick(drawWaveCanvas);
});

watch([selStart, selEnd, playheadSec, activeTierIndex, selectedIntervalIdx, viewZoom, viewStartSec, () => currentDraft.value.grid, () => currentDraft.value.peaks], () => {
  drawWaveCanvas();
}, { deep: true });

const viewport = computed(() =>
  clampWaveViewport(Math.max(0.04, currentDraft.value.duration || 1), viewZoom.value, viewStartSec.value),
);

const maxViewStartSec = computed(() =>
  Math.max(0, Math.max(0.04, currentDraft.value.duration || 1) - viewport.value.spanSec),
);

let pcmSeq = 0;
async function syncActivePcm(): Promise<void> {
  const file = currentDraft.value.file;
  if (!props.open || !file) {
    activePcm.value = null;
    activeSampleRate.value = 0;
    activePcmPeak.value = 1;
    return;
  }
  const seq = ++pcmSeq;
  try {
    const buf = await decodeBlob(file);
    if (seq !== pcmSeq) return;
    const ch0 = buf.getChannelData(0);
    activePcm.value = ch0;
    activeSampleRate.value = buf.sampleRate;
    activePcmPeak.value = computePcmPeakAbs(ch0);
    drawWaveCanvas();
  } catch {
    if (seq === pcmSeq) activePcm.value = null;
  }
}

async function refreshSpectrogram() {
  const file = currentDraft.value.file;
  if (!props.open || bgMode.value !== 'spectrogram' || !file) {
    specBitmap.value = null;
    specRangeBitmap.value = null;
    return;
  }
  const seq = ++specSeq;
  try {
    const isDark = store.resolvedColorMode.value === 'dark';
    const bmp = await specCache.render(file, Math.max(560, waveCanvas.value?.clientWidth || 760), isDark);
    if (seq === specSeq) {
      specBitmap.value = bmp;
      drawWaveCanvas();
      scheduleHdSpectrogram();
    }
  } catch {
    if (seq === specSeq) specBitmap.value = null;
  }
}

function scheduleHdSpectrogram(): void {
  window.clearTimeout(specRangeTimer);
  const file = currentDraft.value.file;
  const vp = viewport.value;
  if (!props.open || bgMode.value !== 'spectrogram' || !file || vp.zoom < 2.2) {
    specRangeBitmap.value = null;
    return;
  }
  const seq = ++specSeq;
  specRangeTimer = window.setTimeout(async () => {
    try {
      const isDark = store.resolvedColorMode.value === 'dark';
      const bmp = await specCache.renderRange(
        file,
        vp.startSec,
        vp.spanSec,
        Math.max(560, waveCanvas.value?.clientWidth || 760),
        isDark,
      );
      if (seq === specSeq && bmp) {
        specRangeBitmap.value = { start: vp.startSec, span: vp.spanSec, canvas: bmp };
        drawWaveCanvas();
      }
    } catch {
      // keep sliced fallback bitmap
    }
  }, 140);
}

function setZoomAt(factor: number, anchorSec?: number): void {
  const dur = Math.max(0.04, currentDraft.value.duration || 0);
  if (!hasAudio.value || dur <= 0) return;
  const vp = viewport.value;
  const anchor = anchorSec ?? (vp.startSec + vp.spanSec * 0.5);
  const next = zoomViewportAround(dur, vp.zoom, vp.startSec, factor, anchor, WAVE_MIN_ZOOM, WAVE_MAX_ZOOM);
  viewZoom.value = next.zoom;
  viewStartSec.value = next.startSec;
  specRangeBitmap.value = null;
  scheduleHdSpectrogram();
}

function resetZoom(): void {
  viewZoom.value = 1;
  viewStartSec.value = 0;
  specRangeBitmap.value = null;
}

function onPanSliderInput(ev: Event): void {
  const val = Number((ev.target as HTMLInputElement).value);
  if (!Number.isFinite(val)) return;
  viewStartSec.value = Math.max(0, Math.min(maxViewStartSec.value, val));
  specRangeBitmap.value = null;
  scheduleHdSpectrogram();
}

function onWaveWheel(ev: WheelEvent): void {
  if (!hasAudio.value) return;
  const vp = viewport.value;
  const panDelta = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.shiftKey ? ev.deltaY : 0;
  if (panDelta !== 0) {
    if (vp.zoom <= 1) return;
    const step = (panDelta / 300) * vp.spanSec;
    viewStartSec.value = Math.max(0, Math.min(maxViewStartSec.value, vp.startSec + step));
    specRangeBitmap.value = null;
    scheduleHdSpectrogram();
    return;
  }
  const factor = ev.deltaY < 0 ? 1.28 : 1 / 1.28;
  setZoomAt(factor, secFromWaveEvent(ev));
}

function drawWaveCanvas() {
  const canvas = waveCanvas.value;
  if (!canvas) return;
  const w = Math.max(300, canvas.clientWidth || 740);
  const h = Math.max(110, canvas.clientHeight || 148);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.save();
  ctx.scale(dpr, dpr);

  const cs = getComputedStyle(canvas);
  const css = (name: string, fb: string) => cs.getPropertyValue(name).trim() || fb;
  const bg = css('--vm-canvas-bg', css('--panel', 'Canvas'));
  const gridCol = css('--vm-grid-line', css('--border', 'GrayText'));
  const waveCol = css('--accent', 'Highlight');
  const textCol = css('--text', 'CanvasText');
  const muted = css('--muted', 'GrayText');
  const boundCol = css('--vm-align-bound', css('--border', 'GrayText'));
  const playCol = css('--warning', 'Mark');

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const x0 = PAD_X;
  const pw = Math.max(40, w - PAD_X * 2);
  const y0 = 10;
  const ph = Math.max(40, h - 28);
  const dur = Math.max(0.04, currentDraft.value.duration || 1);
  const vp = viewport.value;
  const vStart = vp.startSec;
  const vEnd = vp.endSec;
  const vSpan = Math.max(0.001, vp.spanSec);
  const timeToX = (t: number) => x0 + ((t - vStart) / vSpan) * pw;

  if (bgMode.value === 'spectrogram') {
    const hd = specRangeBitmap.value;
    if (hd && Math.abs(hd.start - vStart) < 0.002 && Math.abs(hd.span - vSpan) < 0.002) {
      ctx.save();
      ctx.globalAlpha = 0.92;
      ctx.drawImage(hd.canvas, x0, y0, pw, ph);
      ctx.restore();
    } else if (specBitmap.value) {
      const bmp = specBitmap.value;
      const sx = (vStart / dur) * bmp.width;
      const sw = Math.max(1, (vSpan / dur) * bmp.width);
      ctx.save();
      ctx.globalAlpha = 0.92;
      ctx.drawImage(bmp, sx, 0, sw, bmp.height, x0, y0, pw, ph);
      ctx.restore();
    }
  }

  // Time ruler ticks
  ctx.font = '10px ui-monospace, monospace';
  ctx.fillStyle = muted;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const ticks = 6;
  for (let i = 0; i <= ticks; i++) {
    const u = i / ticks;
    const tx = x0 + u * pw;
    ctx.strokeStyle = gridCol;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(tx, y0);
    ctx.lineTo(tx, y0 + ph);
    ctx.stroke();
    ctx.fillText(`${(vStart + u * vSpan).toFixed(2)}s`, tx, y0 + ph + 4);
  }

  // Publication-grade continuous oscillogram waveform
  if (bgMode.value !== 'spectrogram' || (!specBitmap.value && !specRangeBitmap.value)) {
    if (activePcm.value && activeSampleRate.value > 0) {
      drawPaperWaveform(ctx, activePcm.value, activeSampleRate.value, {
        x0,
        y0,
        width: pw,
        height: ph,
        viewStartSec: vStart,
        viewEndSec: vEnd,
        peakAbs: activePcmPeak.value,
        strokeColor: textCol,
        axisColor: boundCol,
        gridColor: gridCol,
      });
    }
  }

  // Interval boundary lines from active tier
  for (const iv of currentIntervals.value) {
    if (iv.xmin <= vStart || iv.xmin >= vEnd) continue;
    const bx = timeToX(iv.xmin);
    if (bx <= x0 + 1 || bx >= x0 + pw - 1) continue;
    ctx.save();
    ctx.strokeStyle = boundCol;
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(bx, y0);
    ctx.lineTo(bx, y0 + ph);
    ctx.stroke();
    ctx.restore();
  }

  // Selected region highlight + trim handles
  if (selStart.value !== null && selEnd.value !== null && selEnd.value > selStart.value) {
    const rawSx0 = timeToX(selStart.value);
    const rawSx1 = timeToX(selEnd.value);
    if (rawSx1 >= x0 && rawSx0 <= x0 + pw) {
      const sx0 = Math.max(x0, rawSx0);
      const sx1 = Math.min(x0 + pw, rawSx1);
      ctx.save();
      ctx.fillStyle = waveCol;
      ctx.globalAlpha = 0.2;
      ctx.fillRect(sx0, y0, Math.max(2, sx1 - sx0), ph);
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = waveCol;
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (rawSx0 >= x0 && rawSx0 <= x0 + pw) {
        ctx.moveTo(rawSx0, y0);
        ctx.lineTo(rawSx0, y0 + ph);
      }
      if (rawSx1 >= x0 && rawSx1 <= x0 + pw) {
        ctx.moveTo(rawSx1, y0);
        ctx.lineTo(rawSx1, y0 + ph);
      }
      ctx.stroke();
      ctx.fillStyle = waveCol;
      if (rawSx0 >= x0 && rawSx0 <= x0 + pw) ctx.fillRect(rawSx0 - 3, y0, 6, 12);
      if (rawSx1 >= x0 && rawSx1 <= x0 + pw) ctx.fillRect(rawSx1 - 3, y0, 6, 12);
      ctx.restore();
    }
  }

  // Live playhead
  if (playheadSec.value !== null && dur > 0) {
    const px = timeToX(playheadSec.value);
    if (px >= x0 && px <= x0 + pw) {
      ctx.save();
      ctx.strokeStyle = playCol;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px, y0);
      ctx.lineTo(px, y0 + ph);
      ctx.stroke();
      ctx.restore();
    }
  }

  ctx.restore();
}

function secFromWaveEvent(ev: PointerEvent | WheelEvent): number {
  const canvas = waveCanvas.value;
  if (!canvas) return 0;
  const rect = canvas.getBoundingClientRect();
  const pw = Math.max(40, rect.width - PAD_X * 2);
  const norm = Math.max(0, Math.min(1, (ev.clientX - rect.left - PAD_X) / pw));
  const vp = viewport.value;
  return Math.max(0, Math.min(Math.max(0.04, currentDraft.value.duration), vp.startSec + norm * vp.spanSec));
}

function onWavePointerDown(ev: PointerEvent) {
  if (!hasAudio.value || ev.button !== 0 || !ev.isPrimary) return;
  const canvas = waveCanvas.value;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const pw = Math.max(40, rect.width - PAD_X * 2);
  const px = ev.clientX - rect.left;
  const vp = viewport.value;

  if (selStart.value !== null && selEnd.value !== null) {
    const sx0 = PAD_X + ((selStart.value - vp.startSec) / Math.max(0.001, vp.spanSec)) * pw;
    const sx1 = PAD_X + ((selEnd.value - vp.startSec) / Math.max(0.001, vp.spanSec)) * pw;
    if (Math.abs(px - sx0) <= 8) {
      waveDragMode = 'left';
      canvas.setPointerCapture(ev.pointerId);
      return;
    }
    if (Math.abs(px - sx1) <= 8) {
      waveDragMode = 'right';
      canvas.setPointerCapture(ev.pointerId);
      return;
    }
  }
  waveDragMode = 'sweep';
  waveAnchorSec = secFromWaveEvent(ev);
  selStart.value = waveAnchorSec;
  selEnd.value = waveAnchorSec;
  canvas.setPointerCapture(ev.pointerId);
}

function onWavePointerMove(ev: PointerEvent) {
  const canvas = waveCanvas.value;
  if (!canvas || !hasAudio.value) return;
  const sec = secFromWaveEvent(ev);
  if (waveDragMode === 'none') {
    if (selStart.value !== null && selEnd.value !== null) {
      const rect = canvas.getBoundingClientRect();
      const pw = Math.max(40, rect.width - PAD_X * 2);
      const px = ev.clientX - rect.left;
      const vp = viewport.value;
      const sx0 = PAD_X + ((selStart.value - vp.startSec) / Math.max(0.001, vp.spanSec)) * pw;
      const sx1 = PAD_X + ((selEnd.value - vp.startSec) / Math.max(0.001, vp.spanSec)) * pw;
      canvas.style.cursor = Math.abs(px - sx0) <= 8 || Math.abs(px - sx1) <= 8 ? 'ew-resize' : 'crosshair';
    } else {
      canvas.style.cursor = 'crosshair';
    }
    return;
  }
  const dur = Math.max(0.04, currentDraft.value.duration);
  if (waveDragMode === 'sweep') {
    selStart.value = Math.min(waveAnchorSec, sec);
    selEnd.value = Math.max(waveAnchorSec, sec);
  } else if (waveDragMode === 'left' && selEnd.value !== null) {
    selStart.value = Math.max(0, Math.min(selEnd.value - 0.02, sec));
  } else if (waveDragMode === 'right' && selStart.value !== null) {
    selEnd.value = Math.min(dur, Math.max(selStart.value + 0.02, sec));
  }
}

function onWavePointerUp(ev?: PointerEvent) {
  if (waveDragMode === 'none') return;
  const wasSweep = waveDragMode === 'sweep';
  waveDragMode = 'none';
  const dur = Math.max(0, currentDraft.value.duration);
  if (selStart.value !== null && selEnd.value !== null && selEnd.value - selStart.value < 0.015) {
    selStart.value = null;
    selEnd.value = null;
    if (wasSweep) {
      playheadSec.value = Math.max(0, Math.min(dur, waveAnchorSec));
    }
  } else if (wasSweep && selStart.value !== null) {
    playheadSec.value = selStart.value;
  }
  const canvas = waveCanvas.value;
  if (canvas && ev && canvas.hasPointerCapture(ev.pointerId)) {
    canvas.releasePointerCapture(ev.pointerId);
  }
}

let playVoiceBus: ReturnType<typeof createVoicePlaybackBus> | null = null;

function stopPlayback(clearPlayhead = true) {
  if (!clearPlayhead && playing.value && playSource && audioCtx) {
    const cur = playOffsetSec + Math.max(0, audioCtx.currentTime - playStartCtxTime);
    playheadSec.value = Math.max(playOffsetSec, Math.min(playStopAtSec, cur));
  }
  window.cancelAnimationFrame(playRaf);
  playRaf = 0;
  if (playSource) {
    try {
      playSource.onended = null;
      playSource.stop();
    } catch {
      // ignore
    }
    playSource = null;
  }
  if (playVoiceBus) {
    playVoiceBus.dispose();
    playVoiceBus = null;
  }
  playing.value = false;
  if (clearPlayhead) {
    playheadSec.value = null;
  }
}

async function playRange(fromSec: number, toSec?: number) {
  const file = currentDraft.value.file;
  if (!file) return;
  stopPlayback(false);
  try {
    if (!audioCtx) audioCtx = new AudioContext();
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    const buf = await decodeBlob(file);
    const start = Math.max(0, Math.min(buf.duration - 0.01, fromSec));
    const end = toSec !== undefined ? Math.max(start + 0.02, Math.min(buf.duration, toSec)) : buf.duration;
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    if (synthesisGainMode.value === 'peak') {
      const bus = createVoicePlaybackBus(audioCtx);
      bus.input.gain.value = voicePlaybackGain(buf);
      src.connect(bus.input);
      playVoiceBus = bus;
    } else {
      src.connect(audioCtx.destination);
    }
    playSource = src;
    playStartCtxTime = audioCtx.currentTime;
    playOffsetSec = start;
    playStopAtSec = end;
    playheadSec.value = start;
    playing.value = true;
    src.onended = () => {
      if (playSource === src) {
        playheadSec.value = playStopAtSec;
        stopPlayback(false);
      }
    };
    src.start(0, start, Math.max(0.02, end - start));
    const step = () => {
      if (!playing.value || !audioCtx) return;
      const cur = playOffsetSec + (audioCtx.currentTime - playStartCtxTime);
      if (cur >= playStopAtSec) {
        playheadSec.value = playStopAtSec;
        stopPlayback(false);
        return;
      }
      playheadSec.value = cur;
      playRaf = window.requestAnimationFrame(step);
    };
    playRaf = window.requestAnimationFrame(step);
  } catch (err) {
    statusFailed.value = true;
    statusText.value = err instanceof Error ? err.message : t('research.mixer.prep.errPlay');
  }
}

async function togglePlay(useSelection: boolean) {
  if (playing.value) {
    stopPlayback(false);
    return;
  }
  const dur = currentDraft.value.duration;
  if (!currentDraft.value.file || dur <= 0) return;
  const sel = useSelection && hasSelection.value && selStart.value !== null && selEnd.value !== null
    ? { start: selStart.value, end: selEnd.value }
    : null;
  const win = resolvePlaybackWindow({
    playhead: playheadSec.value ?? 0,
    totalStart: 0,
    totalEnd: dur,
    selection: sel,
    nearEndTolerance: 0.04,
  });
  if (!win) return;
  await playRange(win.start, win.end);
}

function pushUndoSnapshot(slot: PrepSlotDraft) {
  if (!slot.file) return;
  slot.undoStack = [
    ...slot.undoStack.slice(-7),
    { file: slot.file, duration: slot.duration, grid: slot.grid ? cloneTextGrid(slot.grid) : null },
  ];
}

async function applyAudioEdit(kind: 'keep' | 'cut') {
  const slot = currentDraft.value;
  if (!slot.file || busy.value) return;
  if (!hasSelection.value || selStart.value === null || selEnd.value === null) return;
  stopPlayback();
  editingAudio.value = true;
  statusFailed.value = false;
  try {
    let nextFile: File;
    let nextDuration: number;
    let nextGrid: TextGridDocument | null = slot.grid ? cloneTextGrid(slot.grid) : null;
    let message = '';

    if (kind === 'keep') {
      const s0 = selStart.value;
      const s1 = selEnd.value;
      const sliced = await sliceAudioBlobKeepRange(slot.file, s0, s1, slot.name);
      nextFile = sliced.file;
      nextDuration = sliced.duration;
      if (nextGrid) nextGrid = cropTextGridKeepRange(nextGrid, s0, s1);
      message = t('research.mixer.prep.keptSpan', { start: s0.toFixed(2), end: s1.toFixed(2), dur: nextDuration.toFixed(2) });
    } else {
      const c0 = selStart.value;
      const c1 = selEnd.value;
      const cut = await exciseAudioBlobRange(slot.file, c0, c1, slot.name);
      nextFile = cut.file;
      nextDuration = cut.duration;
      if (nextGrid) nextGrid = exciseTextGridRange(nextGrid, c0, c1);
      message = t('research.mixer.prep.cutSpan', { start: c0.toFixed(2), end: c1.toFixed(2), dur: nextDuration.toFixed(2) });
    }

    pushUndoSnapshot(slot);
    const measured = await computePeaks(nextFile);
    slot.file = nextFile;
    slot.duration = measured.duration;
    slot.peaks = measured.peaks;
    slot.grid = nextGrid;
    slot.audioChanged = true;
    selStart.value = null;
    selEnd.value = null;
    selectedIntervalIdx.value = null;
    statusText.value = message;
    void refreshSpectrogram();
  } catch (err) {
    statusFailed.value = true;
    statusText.value = err instanceof Error ? err.message : t('research.mixer.prep.errTrim');
  } finally {
    editingAudio.value = false;
  }
}

async function trimSilenceCurrent() {
  const slot = currentDraft.value;
  if (!slot.file || busy.value) return;
  stopPlayback();
  editingAudio.value = true;
  statusFailed.value = false;
  try {
    const decoded = await decodeBlob(slot.file);
    const bounds = detectLeadingTrailingSilence({ audioBuffer: decoded, grid: slot.grid });
    if (!bounds) {
      statusText.value = t('research.mixer.prep.silenceClean');
      return;
    }
    const startSec = bounds.keepStartSmp / SAMPLE_RATE_HZ;
    const endSec = bounds.keepEndSmp / SAMPLE_RATE_HZ;
    const sliced = await sliceAudioBlobKeepRange(slot.file, startSec, endSec, slot.name);
    const nextGrid = slot.grid ? cropTextGridKeepRange(slot.grid, startSec, endSec) : null;
    pushUndoSnapshot(slot);
    const measured = await computePeaks(sliced.file);
    slot.file = sliced.file;
    slot.duration = measured.duration;
    slot.peaks = measured.peaks;
    slot.grid = nextGrid;
    slot.audioChanged = true;
    selStart.value = null;
    selEnd.value = null;
    selectedIntervalIdx.value = null;
    statusText.value = t('research.mixer.prep.trimmedSilence', {
      lead: bounds.leadRemovedMs,
      trail: bounds.trailRemovedMs,
      dur: measured.duration.toFixed(2),
    });
    void refreshSpectrogram();
  } catch (err) {
    statusFailed.value = true;
    statusText.value = err instanceof Error ? err.message : t('research.mixer.prep.errSilence');
  } finally {
    editingAudio.value = false;
  }
}

async function denoiseCurrentAudio() {
  const slot = currentDraft.value;
  if (!slot.file || busy.value) return;
  stopPlayback();
  denoisingAudio.value = true;
  statusFailed.value = false;
  statusText.value = t('research.mixer.prep.denoising');
  try {
    const cleaned = await denoiseFile(slot.file, slot.name || t('research.mixer.prep.defaultWav'));
    pushUndoSnapshot(slot);
    const measured = await computePeaks(cleaned);
    slot.file = cleaned;
    slot.duration = measured.duration;
    slot.peaks = measured.peaks;
    slot.audioChanged = true;
    statusText.value = t('research.mixer.prep.denoised');
    void refreshSpectrogram();
  } catch (err) {
    statusFailed.value = true;
    statusText.value = err instanceof Error ? err.message : t('research.mixer.prep.errDenoise');
  } finally {
    denoisingAudio.value = false;
  }
}

async function undoAudioEdit() {
  const slot = currentDraft.value;
  const prev = slot.undoStack[slot.undoStack.length - 1];
  if (!prev || busy.value) return;
  stopPlayback();
  editingAudio.value = true;
  try {
    slot.undoStack = slot.undoStack.slice(0, -1);
    const measured = await computePeaks(prev.file);
    slot.file = prev.file;
    slot.duration = measured.duration;
    slot.peaks = measured.peaks;
    slot.grid = prev.grid;
    slot.audioChanged = slot.file !== slot.initialFile;
    selStart.value = null;
    selEnd.value = null;
    selectedIntervalIdx.value = null;
    statusFailed.value = false;
    statusText.value = t('research.mixer.prep.undone');
    void refreshSpectrogram();
  } finally {
    editingAudio.value = false;
  }
}

// --- ASR & guided alignment ---
function parseGuidedAlignment(textgrid: string): TextGridDocument {
  const parsed = parseTextGrid(textgrid);
  if (
    !parsed.ok ||
    !parsed.value.tiers.some((tier) => tier.kind === 'IntervalTier' && tier.intervals.some((iv) => iv.text.trim()))
  ) {
    throw new Error(t('research.mixer.prep.errNoIntervals'));
  }
  return cleanTextGridWordLabels(parsed.value);
}

async function runTranscribeCurrent(mode: 'local' | 'cloud' = 'local') {
  const slot = currentDraft.value;
  if (!slot.file || busy.value) return;
  const key = mode === 'cloud' ? deepSeekAsrKey.value : '';
  asrAbort?.abort();
  const req = new AbortController();
  asrAbort = req;
  transcribing.value = true;
  transcribingMode.value = mode;
  statusFailed.value = false;
  statusText.value = mode === 'cloud'
    ? t('research.mixer.prep.asrCloud')
    : t('research.mixer.prep.asrLocal');
  try {
    const result = await requestTranscription(slot.file, toTranscriptionLang(lang.value), req.signal, {
      mode,
      deepSeekKey: key,
      model: store.localWhisperModel.value,
    });
    if (asrAbort !== req) return;
    slot.transcript = result.text;
    // In dual mode, prefill the other speaker's empty transcript too (same sentence common case)
    if (props.mode === 'dual') {
      const other: PrepSlotId = activeSlot.value === 'a' ? 'b' : 'a';
      if (!drafts.value[other].transcript.trim()) drafts.value[other].transcript = result.text;
    }
    const suffix = isPurePhoneMode.value
      ? t('research.mixer.prep.asrSuffixPure')
      : t('research.mixer.prep.asrSuffixGuided');
    statusText.value = mode === 'cloud'
      ? t('research.mixer.prep.asrDoneCloud', { suffix })
      : t('research.mixer.prep.asrDoneLocal', { suffix });
  } catch (err) {
    if (asrAbort === req) {
      statusFailed.value = true;
      statusText.value = t('research.mixer.align.asrFailed', { err: err instanceof Error ? err.message : String(err) });
      if (mode === 'local') void localAsr.refresh();
    }
  } finally {
    if (asrAbort === req) {
      asrAbort = null;
      transcribing.value = false;
      transcribingMode.value = null;
    }
  }
}

async function alignSingleSlot(slotId: PrepSlotId, textOverride?: string) {
  const slot = drafts.value[slotId];
  const purePhone = isPurePhoneMode.value;
  const text = purePhone ? '' : (textOverride ?? slot.transcript).trim();
  if (!slot.file) throw new Error(t('research.mixer.prep.errNoTrackAudio'));
  const computeDevice = props.device === 'cuda' ? 'cuda' : 'wasm-cpu';
  const alignment = await alignRecording(slot.file, {
    filename: slot.name || `${slotId}.wav`,
    text,
    lang: lang.value,
    alignment_mode: purePhone || !text ? 'blind' : 'guided',
    compute_device: computeDevice,
  });
  slot.grid = parseGuidedAlignment(alignment.textgrid);
  if (text) slot.transcript = text;
}

async function runAlignCurrent() {
  if (busy.value || !currentDraft.value.file) return;
  const purePhone = isPurePhoneMode.value;
  const hasText = !purePhone && Boolean(currentDraft.value.transcript.trim());
  aligning.value = true;
  statusFailed.value = false;
  statusText.value = purePhone
    ? t('research.mixer.align.runPure')
    : hasText
      ? t('research.mixer.prep.alignRunGuided')
      : t('research.mixer.prep.alignRunBlind');
  try {
    await alignSingleSlot(activeSlot.value);
    activeTierIndex.value = findPreferredPhoneTierIndex(currentTiers.value);
    selectedIntervalIdx.value = null;
    statusText.value = purePhone
      ? t('research.mixer.prep.alignDonePure')
      : hasText
        ? t('research.mixer.prep.alignDoneGuided')
        : t('research.mixer.prep.alignDoneBlind');
  } catch (err) {
    statusFailed.value = true;
    statusText.value = err instanceof Error ? err.message : t('research.mixer.prep.errAlign');
  } finally {
    aligning.value = false;
  }
}

async function runAlignBothDual() {
  if (props.mode !== 'dual' || busy.value) return;
  const purePhone = isPurePhoneMode.value;
  const text = purePhone ? '' : (currentDraft.value.transcript.trim() || drafts.value.a.transcript.trim() || drafts.value.b.transcript.trim());
  if (!drafts.value.a.file || !drafts.value.b.file) return;
  aligning.value = true;
  statusFailed.value = false;
  statusText.value = purePhone
    ? t('research.mixer.prep.alignDualRunPure')
    : text
      ? t('research.mixer.prep.alignDualRunGuided')
      : t('research.mixer.prep.alignDualRunBlind');
  try {
    await alignSingleSlot('a', text);
    await alignSingleSlot('b', text);
    activeTierIndex.value = findPreferredPhoneTierIndex(currentTiers.value);
    selectedIntervalIdx.value = null;
    statusText.value = purePhone
      ? t('research.mixer.prep.alignDualDonePure')
      : text
        ? t('research.mixer.prep.alignDualDoneGuided')
        : t('research.mixer.prep.alignDualDoneBlind');
  } catch (err) {
    statusFailed.value = true;
    statusText.value = err instanceof Error ? err.message : t('research.mixer.prep.errDualAlign');
  } finally {
    aligning.value = false;
  }
}

function createManualSegments() {
  const slot = currentDraft.value;
  if (!slot.file) return;
  const raw = slot.transcript.trim();
  const tokens = raw
    ? /[\u4e00-\u9fff]/.test(raw) && !/\s/.test(raw)
      ? Array.from(raw.replace(/[，。！？、；：,.!?;:]/g, '')).filter(Boolean)
      : raw.split(/\s+/).filter(Boolean)
    : [1, 2, 3, 4].map((n) => t('research.mixer.prep.sylDefault', { n }));
  slot.grid = createEqualTextGrid(slot.duration, tokens, 'words');
  activeTierIndex.value = 0;
  selectedIntervalIdx.value = 0;
  statusFailed.value = false;
  statusText.value = t('research.mixer.prep.createdManual', { count: tokens.length });
}

function copyLabelsFromOtherSpeaker() {
  const slot = currentDraft.value;
  const labels = otherSpeakerLabels.value;
  if (!slot.file || !labels.length) return;
  slot.grid = createEqualTextGrid(slot.duration, labels, 'words');
  activeTierIndex.value = 0;
  selectedIntervalIdx.value = 0;
  statusFailed.value = false;
  statusText.value = t('research.mixer.prep.copiedLabels', { count: labels.length });
}

async function importGridFile(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const grid = await readTextGridFile(file);
    currentDraft.value.grid = grid;
    activeTierIndex.value = findPreferredPhoneTierIndex(currentTiers.value);
    selectedIntervalIdx.value = null;
    statusFailed.value = false;
    statusText.value = t('research.mixer.prep.importedTg', { name: file.name });
  } catch (err) {
    statusFailed.value = true;
    statusText.value = err instanceof Error ? err.message : t('research.mixer.prep.errReadTg');
  }
}

function exportCurrentGrid() {
  const grid = currentDraft.value.grid;
  if (!grid) return;
  const base = (currentDraft.value.name || activeSlot.value).replace(/\.[^.]+$/, '');
  downloadTextFile(`${base}.TextGrid`, stringifyTextGrid(grid), 'text/plain;charset=utf-8');
}

// --- Interactive Tier Editing ---
function selectInterval(idx: number) {
  selectedIntervalIdx.value = idx;
  const iv = currentIntervals.value[idx];
  if (iv && iv.xmax - iv.xmin >= 0.015) {
    selStart.value = iv.xmin;
    selEnd.value = iv.xmax;
  }
}

function onLabelEdit(value: string) {
  const slot = currentDraft.value;
  const tier = currentTier.value;
  const idx = selectedIntervalIdx.value;
  if (!slot.grid || !tier || idx === null) return;
  slot.grid = updateIntervalLabelInTier(slot.grid, tier.index, idx, value);
}

function splitSelectedInterval() {
  const slot = currentDraft.value;
  const tier = currentTier.value;
  const idx = selectedIntervalIdx.value;
  if (!slot.grid || !tier || idx === null) return;
  slot.grid = splitIntervalInTier(slot.grid, tier.index, idx);
}

function mergeSelectedInterval() {
  const slot = currentDraft.value;
  const tier = currentTier.value;
  const idx = selectedIntervalIdx.value;
  if (!slot.grid || !tier || idx === null) return;
  slot.grid = mergeIntervalWithNextInTier(slot.grid, tier.index, idx);
}

function startBoundaryDrag(boundaryIdx: number, ev: PointerEvent) {
  if (ev.button !== 0 || !ev.isPrimary) return;
  ev.preventDefault();
  ev.stopPropagation();
  draggingBoundaryIdx = boundaryIdx;
  const el = ev.currentTarget as HTMLElement;
  draggingBoundaryEl = el;
  draggingBoundaryPointerId = ev.pointerId;
  el.setPointerCapture?.(ev.pointerId);
  window.addEventListener('pointermove', onBoundaryPointerMove);
  window.addEventListener('pointerup', onBoundaryPointerUp);
  window.addEventListener('pointercancel', onBoundaryPointerUp);
}

function onBoundaryPointerMove(ev: PointerEvent) {
  if (draggingBoundaryIdx === null || !tierTrackEl.value || !currentDraft.value.grid || !currentTier.value) return;
  const rect = tierTrackEl.value.getBoundingClientRect();
  const vp = viewport.value;
  const norm = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(40, rect.width)));
  const sec = vp.startSec + norm * vp.spanSec;
  currentDraft.value.grid = moveBoundaryInTier(currentDraft.value.grid, currentTier.value.index, draggingBoundaryIdx, sec);
  const updated = extractIntervalTiers(currentDraft.value.grid)[activeTierIndex.value]?.intervals[draggingBoundaryIdx];
  dragBoundaryReadout.value = updated ? `${updated.xmin.toFixed(3)} s` : `${sec.toFixed(3)} s`;
}

function onBoundaryPointerUp() {
  if (
    draggingBoundaryEl &&
    draggingBoundaryPointerId !== null &&
    draggingBoundaryEl.hasPointerCapture?.(draggingBoundaryPointerId)
  ) {
    draggingBoundaryEl.releasePointerCapture(draggingBoundaryPointerId);
  }
  draggingBoundaryEl = null;
  draggingBoundaryPointerId = null;
  draggingBoundaryIdx = null;
  dragBoundaryReadout.value = '';
  window.removeEventListener('pointermove', onBoundaryPointerMove);
  window.removeEventListener('pointerup', onBoundaryPointerUp);
  window.removeEventListener('pointercancel', onBoundaryPointerUp);
}

function openDeepSeekConfig() {
  store.aiDrawerOpen.value = true;
  window.dispatchEvent(new CustomEvent('vocalcut:ai-config'));
}

function saveAndClose() {
  stopPlayback();
  const out: Partial<Record<PrepSlotId, PrepSaveSlotResult>> = {};
  const keys: PrepSlotId[] = props.mode === 'preset' ? ['preset'] : ['a', 'b'];
  for (const key of keys) {
    const d = drafts.value[key];
    out[key] = {
      file: d.file,
      name: d.name,
      audioChanged: d.audioChanged,
      grid: d.grid ? cloneTextGrid(d.grid) : null,
      transcript: d.transcript,
    };
  }
  emit('save', out);
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function handleModalKeydown(ev: KeyboardEvent) {
  if (!props.open || busy.value) return;
  const key = ev.key.toLowerCase();
  if (key === 'escape' && !isEditableTarget(ev.target)) {
    ev.preventDefault();
    emit('close');
    return;
  }
  if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.code === 'Space' && !isEditableTarget(ev.target) && !(ev.target instanceof HTMLButtonElement)) {
    if (currentDraft.value.file) {
      ev.preventDefault();
      ev.stopPropagation();
      void togglePlay(hasSelection.value);
    }
    return;
  }
  if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey) {
    if (key === 'x' && !isEditableTarget(ev.target)) {
      if (hasSelection.value && currentDraft.value.file) {
        ev.preventDefault();
        void applyAudioEdit('cut');
      }
    } else if (key === 'z' && !isEditableTarget(ev.target)) {
      if (currentDraft.value.undoStack.length) {
        ev.preventDefault();
        void undoAudioEdit();
      }
    }
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) window.addEventListener('keydown', handleModalKeydown);
    else window.removeEventListener('keydown', handleModalKeydown);
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleModalKeydown);
  stopPlayback();
  asrAbort?.abort();
  specCache.destroy();
  if (audioCtx) void audioCtx.close();
  onBoundaryPointerUp();
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="mx-prep-backdrop"
      role="dialog"
      aria-modal="true"
      :aria-label="t('research.mixer.prep.title')"
      @pointerdown.capture="backdropGuard.onPointerDown"
      @pointermove.capture="backdropGuard.onPointerMove"
      @pointerup.capture="backdropGuard.onPointerUp"
      @pointercancel.capture="backdropGuard.reset"
      @click.self="backdropGuard.onMaskClick(() => emit('close'))"
    >
      <section class="panel mx-prep-modal">
        <header class="p-head mx-prep-head">
          <div class="mx-prep-title-row">
            <IconSvg name="sliders" :size="15" />
            <strong>{{ t('research.mixer.prep.title') }}</strong>
            <div v-if="mode === 'dual'" class="seg mx-prep-tabs" role="tablist" :aria-label="t('research.mixer.prep.switchSpeakerAria')">
              <button
                type="button"
                role="tab"
                :class="{ active: activeSlot === 'a' }"
                :aria-selected="activeSlot === 'a'"
                @click="activeSlot = 'a'"
              >
                {{ t('research.mixer.prep.speakerA') }}
                <span class="mx-prep-tab-count mono">{{ countAnnotatedSegments(drafts.a.grid) }}</span>
              </button>
              <button
                type="button"
                role="tab"
                :class="{ active: activeSlot === 'b' }"
                :aria-selected="activeSlot === 'b'"
                @click="activeSlot = 'b'"
              >
                {{ t('research.mixer.prep.speakerB') }}
                <span class="mx-prep-tab-count mono">{{ countAnnotatedSegments(drafts.b.grid) }}</span>
              </button>
            </div>
          </div>
          <button type="button" class="btn xs icon-only" :aria-label="t('research.ipa.assign.closeAria')" @click="emit('close')">
            <IconSvg name="close" :size="13" />
          </button>
        </header>

        <div class="p-body mx-prep-body">
          <div v-if="dualMatchInfo" class="mx-prep-match-banner" :class="`tone-${dualMatchInfo.tone}`">
            <span>{{ dualMatchInfo.text }}</span>
          </div>

          <div v-if="!hasAudio" class="mx-prep-empty">
            <span>{{ t('research.mixer.prep.emptyTrack') }}</span>
          </div>

          <template v-else>
            <!-- 1. Precision Waveform / Spectrogram Trimming Deck -->
            <div class="mx-prep-section">
              <div class="mx-prep-toolbar">
                <div class="mx-prep-toolbar-left">
                  <span class="mx-prep-file mono" :title="currentDraft.name">
                    {{ currentDraft.name || t('research.mixer.player.audio') }} · {{ formatAudioTime(currentDraft.duration) }}
                  </span>
                  <span v-if="hasSelection && selStart !== null && selEnd !== null" class="tree-tag mono">
                    {{ t('research.mixer.prep.selTag', { start: selStart.toFixed(2), end: selEnd.toFixed(2), dur: (selEnd - selStart).toFixed(2) }) }}
                  </span>
                  <span v-else class="mx-prep-hint">{{ t('research.mixer.prep.dragSelectHint') }}</span>
                </div>
                <div class="mx-prep-toolbar-right">
                  <div class="seg control-seg xs" role="group" :aria-label="t('research.mixer.prep.bgAria')">
                    <button type="button" :class="{ active: bgMode === 'waveform' }" @click="bgMode = 'waveform'">{{ t('research.mixer.prep.waveform') }}</button>
                    <button type="button" :class="{ active: bgMode === 'spectrogram' }" @click="bgMode = 'spectrogram'">{{ t('research.mixer.prep.spectrogram') }}</button>
                  </div>
                  <div class="mx-prep-zoom-group" role="group" :aria-label="t('research.mixer.prep.zoomAria')">
                    <button
                      type="button"
                      class="btn xs icon-only"
                      :title="t('research.mixer.prep.zoomOut')"
                      :aria-label="t('research.mixer.prep.zoomOut')"
                      :disabled="viewport.zoom <= WAVE_MIN_ZOOM || !hasAudio"
                      @click="setZoomAt(1 / 1.4)"
                    >
                      <IconSvg name="minus" :size="11" />
                    </button>
                    <button
                      type="button"
                      class="btn xs mono"
                      :title="t('research.mixer.prep.zoomResetTitle')"
                      :disabled="viewport.zoom <= WAVE_MIN_ZOOM"
                      @click="resetZoom"
                    >
                      {{ viewport.zoom < 1.05 ? '1×' : `${viewport.zoom.toFixed(1)}×` }}
                    </button>
                    <button
                      type="button"
                      class="btn xs icon-only"
                      :title="t('research.mixer.prep.zoomIn')"
                      :aria-label="t('research.mixer.prep.zoomIn')"
                      :disabled="viewport.zoom >= WAVE_MAX_ZOOM || !hasAudio"
                      @click="setZoomAt(1.4)"
                    >
                      <IconSvg name="plus" :size="11" />
                    </button>
                  </div>
                  <button
                    type="button"
                    class="btn xs"
                    @click="togglePlay(false)"
                  >
                    <IconSvg :name="playing ? 'stop' : 'play'" :size="11" />
                    <span>{{ playing ? t('common.stop') : t('research.mixer.prep.playAll') }}</span>
                  </button>
                  <button
                    type="button"
                    class="btn xs"
                    :disabled="!hasSelection"
                    @click="togglePlay(true)"
                  >
                    <IconSvg name="volume" :size="11" />
                    <span>{{ t('research.mixer.prep.playSel') }}</span>
                  </button>
                  <button
                    type="button"
                    class="btn xs primary"
                    :disabled="!hasSelection || busy"
                    :title="t('research.mixer.prep.keepTitle')"
                    @click="applyAudioEdit('keep')"
                  >
                    <IconSvg name="trim" :size="11" />
                    <span>{{ t('research.mixer.prep.keep') }}</span>
                  </button>
                  <button
                    type="button"
                    class="btn xs"
                    :disabled="!hasSelection || busy"
                    :title="t('research.mixer.prep.cutTitle')"
                    @click="applyAudioEdit('cut')"
                  >
                    <IconSvg name="scissors" :size="11" />
                    <span>{{ t('research.mixer.prep.cut') }}</span>
                  </button>
                  <button
                    type="button"
                    class="btn xs"
                    :disabled="!hasAudio || busy"
                    :title="t('research.mixer.prep.trimSilenceTitle')"
                    @click="trimSilenceCurrent"
                  >
                    <IconSvg name="trim" :size="11" />
                    <span>{{ t('research.mixer.prep.trimSilence') }}</span>
                  </button>
                  <button
                    type="button"
                    class="btn xs"
                    :disabled="!hasAudio || busy"
                    :title="t('research.mixer.prep.denoiseTitle')"
                    @click="denoiseCurrentAudio"
                  >
                    <IconSvg name="sparkles" :size="11" />
                    <span>{{ denoisingAudio ? t('research.mixer.in.denoisingBtn') : t('research.mixer.in.denoiseBtn') }}</span>
                  </button>
                  <button
                    type="button"
                    class="btn xs"
                    :disabled="!currentDraft.undoStack.length || busy"
                    :title="t('research.mixer.prep.undoTitle')"
                    @click="undoAudioEdit"
                  >
                    <IconSvg name="undo" :size="11" />
                    <span>{{ t('research.mixer.prep.undo') }}</span>
                  </button>
                </div>
              </div>

              <div class="mx-prep-wave-host">
                <canvas
                  ref="waveCanvas"
                  class="mx-prep-wave-canvas"
                  @pointerdown="onWavePointerDown"
                  @pointermove="onWavePointerMove"
                  @pointerup="onWavePointerUp"
                  @pointercancel="onWavePointerUp"
                  @lostpointercapture="onWavePointerUp"
                  @wheel.prevent="onWaveWheel"
                />
                <div v-if="viewport.zoom > 1.01 && maxViewStartSec > 0" class="mx-prep-pan-row">
                  <input
                    type="range"
                    class="mx-prep-pan-slider"
                    :aria-label="t('research.mixer.prep.panAria')"
                    :min="0"
                    :max="maxViewStartSec"
                    :step="Math.max(0.001, maxViewStartSec / 400)"
                    :value="viewport.startSec"
                    @input="onPanSliderInput"
                  />
                </div>
              </div>

              <!-- 2. Time-Locked Interactive Annotation Tier -->
              <div class="mx-prep-tier-wrap">
                <div class="mx-prep-tier-head">
                  <div class="mx-prep-tier-tabs">
                    <strong>{{ t('research.mixer.prep.tierHeading') }}</strong>
                    <div v-if="currentTiers.length > 1" class="seg">
                      <button
                        v-for="(tier, idx) in currentTiers"
                        :key="tier.name + idx"
                        type="button"
                        :class="{ active: activeTierIndex === idx }"
                        @click="activeTierIndex = idx; selectedIntervalIdx = null"
                      >
                        {{ tier.label }}
                      </button>
                    </div>
                    <span v-if="dragBoundaryReadout" class="tree-tag mono">{{ t('research.mixer.prep.boundReadout', { val: dragBoundaryReadout }) }}</span>
                  </div>
                  <div class="mx-prep-tier-actions">
                    <button
                      v-if="mode === 'dual' && otherSpeakerLabels.length"
                      type="button"
                      class="btn xs"
                      :disabled="busy"
                      :title="t('research.mixer.prep.copyOtherTitle')"
                      @click="copyLabelsFromOtherSpeaker"
                    >
                      {{ t('research.mixer.prep.copyOtherBtn', { who: activeSlot === 'a' ? 'B' : 'A' }) }}
                    </button>
                    <button type="button" class="btn xs" :disabled="busy" @click="createManualSegments">
                      {{ t('research.mixer.prep.newManual') }}
                    </button>
                    <input ref="gridFileInput" type="file" accept=".TextGrid,.txt" hidden @change="importGridFile" />
                    <button type="button" class="btn xs" :disabled="busy" @click="gridFileInput?.click()">
                      <IconSvg name="upload" :size="11" />
                      <span>{{ t('research.mixer.prep.importTg') }}</span>
                    </button>
                    <button type="button" class="btn xs" :disabled="!currentDraft.grid" @click="exportCurrentGrid">
                      <IconSvg name="download" :size="11" />
                      <span>{{ t('common.export') }}</span>
                    </button>
                  </div>
                </div>

                <div v-if="currentIntervals.length" ref="tierTrackEl" class="mx-prep-tier-track">
                  <template v-for="(iv, idx) in currentIntervals" :key="`${idx}-${iv.xmin.toFixed(4)}`">
                    <button
                      v-if="iv.xmax > viewport.startSec && iv.xmin < viewport.endSec"
                      type="button"
                      class="mx-prep-iv"
                      :class="{ selected: selectedIntervalIdx === idx, empty: !iv.text || iv.text === 'sil' || iv.text === 'sp' }"
                      :style="{
                        left: `${((iv.xmin - viewport.startSec) / Math.max(0.001, viewport.spanSec)) * 100}%`,
                        width: `${((iv.xmax - iv.xmin) / Math.max(0.001, viewport.spanSec)) * 100}%`,
                      }"
                      :title="`${iv.text || t('research.mixer.prep.emptyIv')} · ${iv.xmin.toFixed(3)}–${iv.xmax.toFixed(3)} s`"
                      @click="selectInterval(idx)"
                    >
                      <span class="mx-prep-iv-txt" :class="{ ipa: isPhoneTier }" :translate="isPhoneTier ? 'no' : undefined">{{ iv.text || '·' }}</span>
                    </button>
                    <div
                      v-if="idx > 0 && iv.xmin > viewport.startSec && iv.xmin < viewport.endSec"
                      class="mx-prep-bound"
                      :style="{ left: `${((iv.xmin - viewport.startSec) / Math.max(0.001, viewport.spanSec)) * 100}%` }"
                      :title="t('research.mixer.prep.dragBoundTitle')"
                      @pointerdown="startBoundaryDrag(idx, $event)"
                    />
                  </template>
                </div>
                <div v-else class="mx-prep-tier-empty">
                  <span>{{ t('research.mixer.prep.tierEmptyHint') }}</span>
                </div>

                <!-- Selected Interval Quick Editor -->
                <div v-if="selectedInterval && selectedIntervalIdx !== null" class="mx-prep-iv-editor">
                  <span class="mono muted">
                    #{{ selectedIntervalIdx + 1 }} ({{ selectedInterval.xmin.toFixed(2) }}–{{ selectedInterval.xmax.toFixed(2) }} s ·
                    {{ Math.round((selectedInterval.xmax - selectedInterval.xmin) * 1000) }} ms)
                  </span>
                  <input
                    type="text"
                    class="inp mx-prep-iv-inp"
                    :class="{ ipa: isPhoneTier }"
                    :translate="isPhoneTier ? 'no' : undefined"
                    :value="selectedInterval.text"
                    :placeholder="t('research.mixer.prep.ivPh')"
                    :aria-label="t('research.mixer.prep.ivAria')"
                    @input="onLabelEdit(($event.target as HTMLInputElement).value)"
                  />
                  <button
                    type="button"
                    class="btn xs"
                    @click="playRange(selectedInterval.xmin, selectedInterval.xmax)"
                  >
                    {{ t('research.mixer.prep.playIv') }}
                  </button>
                  <button type="button" class="btn xs" @click="splitSelectedInterval">{{ t('research.mixer.prep.splitIv') }}</button>
                  <button
                    type="button"
                    class="btn xs"
                    :disabled="selectedIntervalIdx >= currentIntervals.length - 1"
                    @click="mergeSelectedInterval"
                  >
                    {{ t('research.mixer.prep.mergeRight') }}
                  </button>
                  <button type="button" class="btn xs" @click="onLabelEdit('')">{{ t('research.mixer.prep.clearIv') }}</button>
                </div>
              </div>
            </div>

            <!-- 3. Automatic Speech Recognition & Forced / Blind Alignment Panel -->
            <div class="mx-prep-align-card">
              <div class="mx-prep-align-head">
                <strong>{{ t('research.mixer.prep.alignCardHead') }}</strong>
                <div class="mx-prep-asr-tools">
                  <ReconstructionTranscriptionActions
                    :cloud="!!deepSeekAsrKey"
                    :blocked="busy"
                    :transcribing="transcribing"
                    :transcribing-mode="transcribingMode"
                    :install="localAsrStatus"
                    :install-message="localAsrMessage"
                    :pending-model="localAsrPending"
                    @transcribe="runTranscribeCurrent"
                    @choose="localAsr.choose"
                    @remove="localAsr.remove"
                    @refresh="localAsr.refresh"
                  />
                  <button
                    type="button"
                    class="mx-prep-link"
                    :title="t('research.mixer.prep.deepseekTitle')"
                    @click="openDeepSeekConfig"
                  >
                    {{ deepSeekAsrKey ? t('research.mixer.prep.deepseekOn') : t('research.mixer.prep.deepseekOff') }}
                  </button>
                </div>
              </div>

              <div class="mx-prep-align-row">
                <input
                  v-model="currentDraft.transcript"
                  type="text"
                  class="inp mx-prep-transcript-inp"
                  :disabled="busy"
                  :placeholder="isPurePhoneMode ? t('research.mixer.prep.transcriptPhPure') : t('research.mixer.prep.transcriptPh')"
                />
                <CustomSelect
                  v-model="lang"
                  :aria-label="t('research.mixer.prep.alignLangAria')"
                  size="sm"
                  class="mx-prep-lang"
                  :min-menu-width="160"
                  :options="langOptions"
                  :disabled="busy"
                />
                <button
                  type="button"
                  class="btn sm"
                  :disabled="busy || !currentDraft.file"
                  :title="isPurePhoneMode ? t('research.mixer.prep.alignBtnTitlePure') : currentDraft.transcript.trim() ? t('research.mixer.prep.alignBtnTitleGuided') : t('research.mixer.prep.alignBtnTitleBlind')"
                  @click="runAlignCurrent"
                >
                  {{ aligning ? t('research.mixer.align.aligning') : isPurePhoneMode ? t('research.mixer.align.btnPure') : currentDraft.transcript.trim() ? t('research.mixer.align.btnGuided') : t('research.mixer.align.btnBlind') }}
                </button>
                <button
                  v-if="mode === 'dual'"
                  type="button"
                  class="btn sm primary"
                  :disabled="busy || !drafts.a.file || !drafts.b.file"
                  :title="t('research.mixer.prep.alignBothTitle')"
                  @click="runAlignBothDual"
                >
                  {{ aligning ? t('research.mixer.prep.alignBothBusy') : isPurePhoneMode ? t('research.mixer.prep.alignBothPure') : t('research.mixer.prep.alignBothGuided') }}
                </button>
              </div>
            </div>
          </template>
        </div>

        <footer class="mx-prep-foot">
          <div class="mx-prep-status" :class="{ failed: statusFailed }" role="status">
            {{ statusText || t('research.mixer.prep.footerTip') }}
          </div>
          <div class="mx-prep-foot-btns">
            <button type="button" class="btn sm" :disabled="busy" @click="emit('close')">{{ t('common.cancel') }}</button>
            <button type="button" class="btn sm primary" :disabled="busy" @click="saveAndClose">
              <IconSvg name="check" :size="12" />
              <span>{{ t('research.mixer.prep.saveApply') }}</span>
            </button>
          </div>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.mx-prep-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  background: var(--overlay);
  backdrop-filter: blur(5px);
  display: grid;
  place-items: center;
  padding: 16px;
}

.mx-prep-modal {
  width: min(1020px, calc(100vw - 32px));
  max-height: calc(100vh - 36px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: var(--popover-shadow);
}

.mx-prep-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
}

.mx-prep-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.mx-prep-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 10px;
}

.mx-prep-tab-count {
  font-size: 0.76rem;
  opacity: 0.85;
}

.mx-prep-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.mx-prep-match-banner {
  padding: 6px 10px;
  border-radius: var(--r-ctrl);
  font-size: 0.84rem;
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 45%, transparent);
}

.mx-prep-match-banner.tone-good {
  border-color: color-mix(in srgb, var(--success) 48%, var(--panel-border));
  background: color-mix(in srgb, var(--success) 10%, transparent);
  color: var(--success);
}

.mx-prep-match-banner.tone-warn {
  border-color: color-mix(in srgb, var(--warning) 48%, var(--panel-border));
  background: color-mix(in srgb, var(--warning) 10%, transparent);
  color: var(--warning);
}

.mx-prep-empty {
  padding: 40px 20px;
  text-align: center;
  color: var(--muted);
}

.mx-prep-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mx-prep-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.mx-prep-toolbar-left,
.mx-prep-toolbar-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.mx-prep-file {
  font-size: 0.84rem;
  font-weight: 600;
  color: var(--text);
}

.mx-prep-hint {
  font-size: 0.8rem;
  color: var(--muted);
}

.mx-prep-zoom-group {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.mx-prep-wave-host {
  display: flex;
  flex-direction: column;
  border-radius: var(--r-ctrl);
  overflow: hidden;
  border: var(--border-w, 1px) solid var(--panel-border);
}

.mx-prep-wave-canvas {
  display: block;
  width: 100%;
  height: 150px;
  touch-action: none;
}

.mx-prep-pan-row {
  display: flex;
  align-items: center;
  padding: 2px 8px;
  border-top: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 64%, var(--panel));
}

.mx-prep-pan-slider {
  width: 100%;
  height: 14px;
  accent-color: var(--accent);
  cursor: pointer;
}

.mx-prep-tier-wrap {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 10px;
  border-radius: var(--r-ctrl);
  border: var(--border-w, 1px) solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 40%, var(--panel));
}

.mx-prep-tier-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.mx-prep-tier-tabs,
.mx-prep-tier-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.mx-prep-tier-track {
  position: relative;
  height: 36px;
  margin: 0 12px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--panel) 82%, var(--sidebar));
  border: 1px solid var(--border);
  overflow: hidden;
  user-select: none;
}

.mx-prep-iv {
  position: absolute;
  top: 0;
  bottom: 0;
  border: 0;
  border-right: 1px solid color-mix(in srgb, var(--border) 75%, transparent);
  background: color-mix(in srgb, var(--accent) 10%, transparent);
  color: var(--text);
  font-size: 0.82rem;
  font-weight: 600;
  padding: 0 3px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  cursor: pointer;
}

.mx-prep-iv.empty {
  background: transparent;
  color: var(--muted);
  font-weight: 400;
}

.mx-prep-iv.selected {
  background: color-mix(in srgb, var(--accent) 26%, transparent);
  box-shadow: inset 0 0 0 1.5px var(--accent);
}

.mx-prep-iv-txt {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mx-prep-bound {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 9px;
  margin-left: -4.5px;
  cursor: col-resize;
  z-index: 3;
}

.mx-prep-bound::after {
  content: '';
  position: absolute;
  top: 3px;
  bottom: 3px;
  left: 4px;
  width: 2px;
  border-radius: 1px;
  background: color-mix(in srgb, var(--accent) 55%, transparent);
  transition: background 0.12s;
}

.mx-prep-bound:hover::after {
  background: var(--warning);
}

.mx-prep-tier-empty {
  padding: 10px 8px;
  font-size: 0.82rem;
  color: var(--muted);
  text-align: center;
}

.mx-prep-iv-editor {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 0.82rem;
}

.mx-prep-iv-inp {
  width: 150px;
  height: 24px;
  padding: 2px 7px;
  font-size: 0.84rem;
}

.mx-prep-align-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 9px 10px;
  border-radius: var(--r-ctrl);
  border: var(--border-w, 1px) solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 36%, var(--panel));
}

.mx-prep-align-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 0.86rem;
}

.mx-prep-asr-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.mx-prep-link {
  border: 0;
  background: transparent;
  color: var(--accent);
  font-size: 0.8rem;
  cursor: pointer;
  padding: 0;
}

.mx-prep-link:hover {
  text-decoration: underline;
}

.mx-prep-align-row {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.mx-prep-transcript-inp {
  flex: 1;
  min-width: 220px;
}

.mx-prep-lang {
  width: 156px;
  flex: none;
}

.mx-prep-foot {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 14px;
  border-top: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 45%, var(--panel));
}

.mx-prep-status {
  flex: 1;
  min-width: 0;
  font-size: 0.82rem;
  color: var(--muted);
}

.mx-prep-status.failed {
  color: var(--danger);
}

.mx-prep-foot-btns {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}
</style>
