<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import {
  SAMPLE_RATE_HZ,
  parseTextGrid,
  stringifyTextGrid,
  type ComputeDevice,
  type TextGridDocument,
} from '@vocalcut/core';
import type { M27AlignmentLanguage } from '@vocalcut/model-adapters';
import { alignRecording } from './recording-alignment';
import { ALIGNMENT_LANG_OPTIONS, isPurePhoneLang, toTranscriptionLang } from './alignment-options';
import { createModalBackdropGuard } from './modal-backdrop-guard';
import CustomSelect from '@/components/common/CustomSelect.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import { isDeepSeekApiBase } from '@/data/deepseek';
import { decodeAudioBlob } from '@/data/audio-decode';
import { denoiseFile } from '@/data/denoise';
import { readTextGridFile } from '@/data/textgrid-alignment';
import { applyPeakAudioGain, synthesisGainMode } from '@/data/voice-renderer';
import { createVoicePlaybackBus, voicePlaybackGain } from '@/data/voice-playback-gain';
import { studioAudioContext } from '@/components/studio/studio-media';
import { resolvePlaybackWindow } from '@/data/playback-transport';
import { detectLeadingTrailingSilence } from './audio-cut';
import {
  cloneTextGrid,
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
import { useWorkbenchStore } from '@/stores/workbench';
import { downloadTextFile, encodeMonoWavBase64 } from './research-utils';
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
import ReconstructionMicControl from './ReconstructionMicControl.vue';
import ReconstructionTranscriptionActions from './ReconstructionTranscriptionActions.vue';
import { useLocalAsrSetup } from './reconstruction-asr-setup';
import { requestTranscription } from './reconstruction-transcription';
import { useReconstructionMicMonitor } from './reconstruction-mic-monitor';
import { t } from '@/i18n';

export interface AudioRecordPrepResult {
  file: File;
  originalFile: File;
  denoised: boolean;
  label: string;
  text: string;
  lang: M27AlignmentLanguage;
  grid: TextGridDocument | null;
  audioChanged: boolean;
}

interface EditSnapshot {
  file: File;
  originalFile: File;
  denoised: boolean;
  duration: number;
  grid: TextGridDocument | null;
}

const props = withDefaults(
  defineProps<{
    open: boolean;
    title: string;
    hint?: string;
    initialFile: File | null;
    initialOriginalFile?: File | null;
    initialLabel?: string;
    initialText?: string;
    initialLang?: M27AlignmentLanguage;
    initialGrid?: TextGridDocument | null;
    device: ComputeDevice;
    showLabelField?: boolean;
    showAlignment?: boolean;
    recommendSingleSyllable?: boolean;
    allowReRecord?: boolean;
    confirmLabel?: string;
  }>(),
  {
    hint: '',
    initialOriginalFile: null,
    initialLabel: '',
    initialText: '',
    initialLang: 'auto',
    initialGrid: null,
    showLabelField: false,
    showAlignment: true,
    recommendSingleSyllable: false,
    allowReRecord: true,
  },
);

const effectiveConfirmLabel = computed(() => props.confirmLabel ?? t('research.arp.confirmDefault'));

const emit = defineEmits<{
  close: [];
  confirm: [result: AudioRecordPrepResult];
}>();

const store = useWorkbenchStore();
const specCache = new MixerSpectrogramCache();
const langOptions = ALIGNMENT_LANG_OPTIONS;

const currentFile = shallowRef<File | null>(null);
const originalFile = shallowRef<File | null>(null);
const isDenoised = ref(false);
const audioChanged = ref(false);
const durationSec = ref(0);
const sampleRateHz = ref(0);
const peaks = shallowRef<number[]>([]);
const pcmPeakAbs = ref(1);
const bgMode = ref<'waveform' | 'spectrogram'>('waveform');
const viewZoom = ref(1);
const viewStartSec = ref(0);
const specBitmap = shallowRef<HTMLCanvasElement | null>(null);
const specRangeBitmap = shallowRef<{ start: number; span: number; canvas: HTMLCanvasElement } | null>(null);
let specSeq = 0;
let specRangeTimer = 0;
const labelText = ref('');
const transcriptText = ref('');
const alignLang = ref<M27AlignmentLanguage>('auto');
const currentGrid = shallowRef<TextGridDocument | null>(null);
const undoStack = shallowRef<EditSnapshot[]>([]);
const activeTierIndex = ref(0);
const selectedIntervalIdx = ref<number | null>(null);
const tierTrackEl = ref<HTMLElement | null>(null);
const gridFileInput = ref<HTMLInputElement | null>(null);
let draggingBoundaryIdx: number | null = null;
let draggingBoundaryEl: HTMLElement | null = null;
let draggingBoundaryPointerId: number | null = null;
const dragBoundaryReadout = ref('');
const transcribing = ref(false);
const transcribingMode = ref<'local' | 'cloud' | null>(null);
let asrAbort: AbortController | null = null;

const deepSeekAsrKey = computed(() =>
  store.deepSeekAsrEnabled.value && isDeepSeekApiBase(store.aiToolsBaseUrl.value)
    ? store.aiToolsApiKey.value
    : '',
);
const localAsr = useLocalAsrSetup(
  computed(() => props.open && Boolean(currentFile.value)),
  store.localWhisperModel,
  store.setLocalWhisperModel,
);
const { status: localAsrStatus, message: localAsrMessage, pendingModel: localAsrPending } = localAsr;

const viewport = computed(() =>
  clampWaveViewport(durationSec.value || 0.001, viewZoom.value, viewStartSec.value),
);

const maxViewStartSec = computed(() => Math.max(0, (durationSec.value || 0) - viewport.value.spanSec));

const selStart = ref<number | null>(null);
const selEnd = ref<number | null>(null);
const playheadSec = ref<number | null>(null);
const playing = ref(false);
const busyAction = ref<'cut' | 'denoise' | 'align' | null>(null);
const statusText = ref('');
const statusKind = ref<'info' | 'warn'>('info');

const waveCanvas = ref<HTMLCanvasElement | null>(null);
const decodedBuf = shallowRef<AudioBuffer | null>(null);

// Optional in-modal re-recording
const acquiringMic = ref(false);
const recording = ref(false);
const micMonitor = useReconstructionMicMonitor();
const { elapsed: micElapsed, bars: micBars, quiet: micQuiet } = micMonitor;
let recorder: MediaRecorder | null = null;
let micGen = 0;

let playSource: AudioBufferSourceNode | null = null;
let playRaf = 0;
let playOriginCtxTime = 0;
let playStartOffset = 0;
let playStopOffset = 0;
let loadSeq = 0;
let alignAbort: AbortController | null = null;

// Drag interaction on waveform
let dragMode: 'none' | 'sweep' | 'left' | 'right' = 'none';
let dragAnchorSec = 0;

const hasSelection = computed(
  () => selStart.value !== null && selEnd.value !== null && selEnd.value - selStart.value >= 0.015,
);

const busy = computed(() => Boolean(busyAction.value || transcribing.value || acquiringMic.value || recording.value));
const isPurePhoneMode = computed(() => isPurePhoneLang(alignLang.value));
const backdropGuard = createModalBackdropGuard(() => busy.value || dragMode !== 'none' || draggingBoundaryIdx !== null);

const currentTiers = computed(() => extractIntervalTiers(currentGrid.value));
const currentTier = computed(() => currentTiers.value[activeTierIndex.value] ?? currentTiers.value[0] ?? null);
const isPhoneTier = computed(() => isPhoneTierName(currentTier.value?.name ?? ''));
const currentIntervals = computed(() => currentTier.value?.intervals ?? []);
const selectedInterval = computed(() => {
  const idx = selectedIntervalIdx.value;
  if (idx === null) return null;
  return currentIntervals.value[idx] ?? null;
});

watch(currentTiers, (tiers, prev) => {
  if (!tiers.length) {
    activeTierIndex.value = 0;
  } else if (!prev?.length || activeTierIndex.value >= tiers.length) {
    activeTierIndex.value = findPreferredPhoneTierIndex(tiers);
  }
});

const phoneIntervals = computed(() => {
  const tiers = currentTiers.value;
  if (!tiers.length) return [];
  const phoneTier = tiers.find((t) => /phone|phoneme|segment|\bseg\b|ipa|音素|音标/i.test(t.name)) ?? tiers[0];
  return phoneTier.intervals.filter((iv) => iv.xmax > iv.xmin);
});

const longSingleSyllableTip = computed(
  () => props.recommendSingleSyllable && durationSec.value > 2.2,
);

function setStatus(text: string, kind: 'info' | 'warn' = 'info'): void {
  statusText.value = text;
  statusKind.value = kind;
}

let playVoiceBus: ReturnType<typeof createVoicePlaybackBus> | null = null;

function stopPlayback(clearPlayhead = true): void {
  if (!clearPlayhead && playing.value && playSource) {
    const ctx = studioAudioContext();
    const cur = playStartOffset + Math.max(0, ctx.currentTime - playOriginCtxTime);
    playheadSec.value = Math.max(playStartOffset, Math.min(playStopOffset, cur));
  }
  cancelAnimationFrame(playRaf);
  playRaf = 0;
  if (playSource) {
    playSource.onended = null;
    try {
      playSource.stop();
    } catch {
      // already stopped
    }
    playSource.disconnect();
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
  drawWave();
}

function stopMicCapture(): void {
  micGen++;
  acquiringMic.value = false;
  recording.value = false;
  micMonitor.stop();
  if (recorder) {
    const mic = recorder;
    recorder = null;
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

async function decodeAndMeasure(file: File): Promise<void> {
  const seq = ++loadSeq;
  const buf = await decodeAudioBlob(file, { sampleRate: 48000, filename: file.name });
  if (seq !== loadSeq) return;
  decodedBuf.value = buf;
  durationSec.value = buf.duration;
  sampleRateHz.value = buf.sampleRate;

  const ch0 = buf.getChannelData(0);
  pcmPeakAbs.value = computePcmPeakAbs(ch0);
  const bins = 240;
  const step = Math.max(1, Math.floor(ch0.length / bins));
  const nextPeaks: number[] = [];
  let maxVal = 1e-4;
  for (let i = 0; i < bins; i++) {
    const start = i * step;
    const end = Math.min(ch0.length, start + step);
    let peak = 0;
    for (let j = start; j < end; j++) {
      const a = Math.abs(ch0[j]);
      if (a > peak) peak = a;
    }
    if (peak > maxVal) maxVal = peak;
    nextPeaks.push(peak);
  }
  peaks.value = nextPeaks.map((v) => v / maxVal);
  viewZoom.value = 1;
  viewStartSec.value = 0;
  specRangeBitmap.value = null;
  await nextTick();
  void refreshSpectrogram();
  drawWave();
}

async function refreshSpectrogram(): Promise<void> {
  const file = currentFile.value;
  if (!props.open || bgMode.value !== 'spectrogram' || !file) {
    specBitmap.value = null;
    specRangeBitmap.value = null;
    return;
  }
  const seq = ++specSeq;
  try {
    const isDark = store.resolvedColorMode.value === 'dark';
    const bmp = await specCache.render(file, Math.max(560, waveCanvas.value?.clientWidth || 660), isDark);
    if (seq === specSeq) {
      specBitmap.value = bmp;
      drawWave();
      scheduleHdSpectrogram();
    }
  } catch {
    if (seq === specSeq) specBitmap.value = null;
  }
}

function scheduleHdSpectrogram(): void {
  window.clearTimeout(specRangeTimer);
  const file = currentFile.value;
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
        Math.max(560, waveCanvas.value?.clientWidth || 660),
        isDark,
      );
      if (seq === specSeq && bmp) {
        specRangeBitmap.value = { start: vp.startSec, span: vp.spanSec, canvas: bmp };
        drawWave();
      }
    } catch {
      // keep sliced fallback bitmap
    }
  }, 140);
}

function setZoomAt(factor: number, anchorSec?: number): void {
  const dur = durationSec.value;
  if (dur <= 0) return;
  const vp = viewport.value;
  const anchor = anchorSec ?? (vp.startSec + vp.spanSec * 0.5);
  const next = zoomViewportAround(dur, vp.zoom, vp.startSec, factor, anchor, WAVE_MIN_ZOOM, WAVE_MAX_ZOOM);
  viewZoom.value = next.zoom;
  viewStartSec.value = next.startSec;
  specRangeBitmap.value = null;
  drawWave();
  scheduleHdSpectrogram();
}

function resetZoom(): void {
  viewZoom.value = 1;
  viewStartSec.value = 0;
  specRangeBitmap.value = null;
  drawWave();
}

function onPanSliderInput(ev: Event): void {
  const val = Number((ev.target as HTMLInputElement).value);
  if (!Number.isFinite(val)) return;
  viewStartSec.value = Math.max(0, Math.min(maxViewStartSec.value, val));
  specRangeBitmap.value = null;
  drawWave();
  scheduleHdSpectrogram();
}

function onWaveWheel(e: WheelEvent): void {
  if (durationSec.value <= 0) return;
  const vp = viewport.value;
  const panDelta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
  if (panDelta !== 0) {
    if (vp.zoom <= 1) return;
    const step = (panDelta / 300) * vp.spanSec;
    viewStartSec.value = Math.max(0, Math.min(maxViewStartSec.value, vp.startSec + step));
    specRangeBitmap.value = null;
    drawWave();
    scheduleHdSpectrogram();
    return;
  }
  const factor = e.deltaY < 0 ? 1.28 : 1 / 1.28;
  setZoomAt(factor, pointerSec(e));
}

function pushUndo(): void {
  if (!currentFile.value || !originalFile.value) return;
  undoStack.value = [
    ...undoStack.value.slice(-11),
    {
      file: currentFile.value,
      originalFile: originalFile.value,
      denoised: isDenoised.value,
      duration: durationSec.value,
      grid: currentGrid.value ? cloneTextGrid(currentGrid.value) : null,
    },
  ];
}

async function undoLastEdit(): Promise<void> {
  const stack = undoStack.value;
  if (!stack.length || busy.value) return;
  stopPlayback();
  const prev = stack[stack.length - 1];
  undoStack.value = stack.slice(0, -1);
  currentFile.value = prev.file;
  originalFile.value = prev.originalFile;
  isDenoised.value = prev.denoised;
  currentGrid.value = prev.grid;
  selStart.value = null;
  selEnd.value = null;
  await decodeAndMeasure(prev.file);
  setStatus(t('research.arp.stUndone'));
}

function readToken(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function drawWave(): void {
  const canvas = waveCanvas.value;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(240, Math.round(rect.width || 620));
  const cssH = Math.max(96, Math.round(rect.height || 124));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const bg = readToken('--panel', 'Canvas');
  const border = readToken('--border', 'GrayText');
  const accent = readToken('--accent', 'Highlight');
  const danger = readToken('--danger', 'Mark');
  const muted = readToken('--muted', 'GrayText');
  const textCol = readToken('--text', 'CanvasText');

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, cssW, cssH);

  const dur = Math.max(0.001, durationSec.value);
  const vp = viewport.value;
  const vStart = vp.startSec;
  const vEnd = vp.endSec;
  const vSpan = Math.max(0.001, vp.spanSec);
  const timeToX = (sec: number) => ((sec - vStart) / vSpan) * cssW;

  // Spectrogram or publication-grade continuous oscillogram waveform
  const buf = decodedBuf.value;
  if (bgMode.value === 'spectrogram') {
    const hd = specRangeBitmap.value;
    if (hd && Math.abs(hd.start - vStart) < 0.002 && Math.abs(hd.span - vSpan) < 0.002) {
      ctx.drawImage(hd.canvas, 0, 0, cssW, cssH);
    } else if (specBitmap.value) {
      const bmp = specBitmap.value;
      const sx = (vStart / dur) * bmp.width;
      const sw = Math.max(1, (vSpan / dur) * bmp.width);
      ctx.drawImage(bmp, sx, 0, sw, bmp.height, 0, 0, cssW, cssH);
    } else {
      ctx.fillStyle = muted;
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(t('research.arp.stSpecBusy'), cssW / 2, cssH / 2);
    }
  } else if (buf && buf.length > 0) {
    drawPaperWaveform(ctx, buf.getChannelData(0), buf.sampleRate, {
      x0: 0,
      y0: 0,
      width: cssW,
      height: cssH,
      viewStartSec: vStart,
      viewEndSec: vEnd,
      peakAbs: pcmPeakAbs.value,
      strokeColor: textCol,
      axisColor: border,
      gridColor: border,
    });
  } else {
    ctx.fillStyle = muted;
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(t('research.arp.stWaveBusy'), cssW / 2, cssH / 2);
  }

  // Selection highlight
  if (hasSelection.value && selStart.value !== null && selEnd.value !== null) {
    const x0 = timeToX(selStart.value);
    const x1 = timeToX(selEnd.value);
    if (x1 >= 0 && x0 <= cssW) {
      const cx0 = Math.max(0, x0);
      const cx1 = Math.min(cssW, x1);
      ctx.save();
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = accent;
      ctx.fillRect(cx0, 0, Math.max(1, cx1 - cx0), cssH);
      ctx.restore();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (x0 >= 0 && x0 <= cssW) {
        ctx.moveTo(x0, 0);
        ctx.lineTo(x0, cssH);
      }
      if (x1 >= 0 && x1 <= cssW) {
        ctx.moveTo(x1, 0);
        ctx.lineTo(x1, cssH);
      }
      ctx.stroke();
    }
  }

  // Playhead
  if (playheadSec.value !== null && durationSec.value > 0) {
    const px = timeToX(playheadSec.value);
    if (px >= 0 && px <= cssW) {
      ctx.strokeStyle = danger;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, cssH);
      ctx.stroke();
    }
  }
}

function pointerSec(e: PointerEvent | WheelEvent): number {
  const canvas = waveCanvas.value;
  if (!canvas || durationSec.value <= 0) return 0;
  const rect = canvas.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
  const vp = viewport.value;
  return Math.max(0, Math.min(durationSec.value, vp.startSec + ratio * vp.spanSec));
}

function onWavePointerDown(e: PointerEvent): void {
  if (e.button !== 0 || busy.value || durationSec.value <= 0) return;
  const canvas = waveCanvas.value;
  if (!canvas) return;
  const sec = pointerSec(e);
  const tolSec = (8 / Math.max(1, canvas.getBoundingClientRect().width)) * viewport.value.spanSec;
  if (hasSelection.value && selStart.value !== null && selEnd.value !== null) {
    if (Math.abs(sec - selStart.value) <= tolSec) {
      dragMode = 'left';
    } else if (Math.abs(sec - selEnd.value) <= tolSec) {
      dragMode = 'right';
    } else {
      dragMode = 'sweep';
      dragAnchorSec = sec;
      selStart.value = sec;
      selEnd.value = sec;
    }
  } else {
    dragMode = 'sweep';
    dragAnchorSec = sec;
    selStart.value = sec;
    selEnd.value = sec;
  }
  canvas.setPointerCapture(e.pointerId);
  drawWave();
}

function onWavePointerMove(e: PointerEvent): void {
  if (dragMode === 'none' || durationSec.value <= 0) return;
  const sec = pointerSec(e);
  if (dragMode === 'sweep') {
    selStart.value = Math.min(dragAnchorSec, sec);
    selEnd.value = Math.max(dragAnchorSec, sec);
  } else if (dragMode === 'left' && selEnd.value !== null) {
    selStart.value = Math.max(0, Math.min(selEnd.value - 0.015, sec));
  } else if (dragMode === 'right' && selStart.value !== null) {
    selEnd.value = Math.min(durationSec.value, Math.max(selStart.value + 0.015, sec));
  }
  drawWave();
}

function onWavePointerUp(e: PointerEvent): void {
  if (dragMode === 'none') return;
  const wasSweep = dragMode === 'sweep';
  dragMode = 'none';
  if (selStart.value !== null && selEnd.value !== null && selEnd.value - selStart.value < 0.015) {
    const clickSec = dragAnchorSec;
    selStart.value = null;
    selEnd.value = null;
    if (wasSweep) {
      playheadSec.value = Math.max(0, Math.min(durationSec.value, clickSec));
    }
  } else if (wasSweep && selStart.value !== null) {
    playheadSec.value = selStart.value;
  }
  const canvas = waveCanvas.value;
  if (canvas?.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
  drawWave();
}

function clearSelection(): void {
  selStart.value = null;
  selEnd.value = null;
  drawWave();
}

async function playRange(startSec: number, endSec?: number): Promise<void> {
  const buf = decodedBuf.value;
  if (!buf) return;
  stopPlayback(false);
  const ctx = studioAudioContext();
  await ctx.resume();
  const start = Math.max(0, Math.min(buf.duration - 0.01, startSec));
  const end = Math.max(start + 0.02, Math.min(buf.duration, endSec ?? buf.duration));
  const span = Math.max(0.02, end - start);

  const src = ctx.createBufferSource();
  src.buffer = buf;
  if (synthesisGainMode.value === 'peak') {
    const bus = createVoicePlaybackBus(ctx);
    bus.input.gain.value = voicePlaybackGain(buf);
    src.connect(bus.input);
    playVoiceBus = bus;
  } else {
    src.connect(ctx.destination);
  }
  playSource = src;
  playStartOffset = start;
  playStopOffset = end;
  playOriginCtxTime = ctx.currentTime;
  playheadSec.value = start;
  playing.value = true;

  src.onended = () => {
    if (playSource === src) {
      playheadSec.value = playStopOffset;
      stopPlayback(false);
    }
  };
  src.start(0, start, span);

  const tick = () => {
    if (!playing.value || playSource !== src) return;
    const cur = playStartOffset + (ctx.currentTime - playOriginCtxTime);
    playheadSec.value = Math.min(playStopOffset, cur);
    drawWave();
    if (cur < playStopOffset) playRaf = requestAnimationFrame(tick);
  };
  playRaf = requestAnimationFrame(tick);
}

async function togglePlay(useSelection: boolean): Promise<void> {
  if (playing.value) {
    stopPlayback(false);
    return;
  }
  const buf = decodedBuf.value;
  if (!buf) return;
  const sel = useSelection && hasSelection.value && selStart.value !== null && selEnd.value !== null
    ? { start: selStart.value, end: selEnd.value }
    : null;
  const win = resolvePlaybackWindow({
    playhead: playheadSec.value ?? 0,
    totalStart: 0,
    totalEnd: buf.duration,
    selection: sel,
    nearEndTolerance: 0.04,
  });
  if (!win) return;
  await playRange(win.start, win.end);
}

async function keepSelectedRange(): Promise<void> {
  if (!currentFile.value || !hasSelection.value || selStart.value === null || selEnd.value === null || busy.value) return;
  stopPlayback();
  busyAction.value = 'cut';
  try {
    const start = selStart.value;
    const end = selEnd.value;
    pushUndo();
    const res = await sliceAudioBlobKeepRange(currentFile.value, start, end, currentFile.value.name);
    let nextOrig = res.file;
    if (originalFile.value && originalFile.value !== currentFile.value) {
      const origRes = await sliceAudioBlobKeepRange(originalFile.value, start, end, originalFile.value.name);
      nextOrig = origRes.file;
    }
    currentFile.value = res.file;
    originalFile.value = isDenoised.value ? nextOrig : res.file;
    currentGrid.value = currentGrid.value ? cropTextGridKeepRange(currentGrid.value, start, end) : null;
    audioChanged.value = true;
    selStart.value = null;
    selEnd.value = null;
    await decodeAndMeasure(res.file);
    setStatus(t('research.arp.stKept', { sec: res.duration.toFixed(2) }));
  } catch (err) {
    setStatus(err instanceof Error ? err.message : String(err), 'warn');
  } finally {
    busyAction.value = null;
  }
}

async function exciseSelectedRange(): Promise<void> {
  if (!currentFile.value || !hasSelection.value || selStart.value === null || selEnd.value === null || busy.value) return;
  stopPlayback();
  busyAction.value = 'cut';
  try {
    const start = selStart.value;
    const end = selEnd.value;
    pushUndo();
    const res = await exciseAudioBlobRange(currentFile.value, start, end, currentFile.value.name);
    let nextOrig = res.file;
    if (originalFile.value && originalFile.value !== currentFile.value) {
      const origRes = await exciseAudioBlobRange(originalFile.value, start, end, originalFile.value.name);
      nextOrig = origRes.file;
    }
    currentFile.value = res.file;
    originalFile.value = isDenoised.value ? nextOrig : res.file;
    currentGrid.value = currentGrid.value ? exciseTextGridRange(currentGrid.value, start, end) : null;
    audioChanged.value = true;
    selStart.value = null;
    selEnd.value = null;
    await decodeAndMeasure(res.file);
    setStatus(t('research.arp.stCut', { sec: res.duration.toFixed(2) }));
  } catch (err) {
    setStatus(err instanceof Error ? err.message : String(err), 'warn');
  } finally {
    busyAction.value = null;
  }
}

async function trimSilenceAuto(): Promise<void> {
  if (!currentFile.value || !decodedBuf.value || busy.value) return;
  stopPlayback();
  const bounds = detectLeadingTrailingSilence({
    audioBuffer: decodedBuf.value,
    grid: currentGrid.value,
  });
  if (!bounds) {
    setStatus(t('research.arp.stNoSilence'));
    return;
  }
  busyAction.value = 'cut';
  try {
    const startSec = bounds.keepStartSmp / SAMPLE_RATE_HZ;
    const endSec = bounds.keepEndSmp / SAMPLE_RATE_HZ;
    pushUndo();
    const res = await sliceAudioBlobKeepRange(currentFile.value, startSec, endSec, currentFile.value.name);
    let nextOrig = res.file;
    if (originalFile.value && originalFile.value !== currentFile.value) {
      const origRes = await sliceAudioBlobKeepRange(originalFile.value, startSec, endSec, originalFile.value.name);
      nextOrig = origRes.file;
    }
    currentFile.value = res.file;
    originalFile.value = isDenoised.value ? nextOrig : res.file;
    currentGrid.value = currentGrid.value ? cropTextGridKeepRange(currentGrid.value, startSec, endSec) : null;
    audioChanged.value = true;
    selStart.value = null;
    selEnd.value = null;
    await decodeAndMeasure(res.file);
    setStatus(t('research.arp.stTrimmed', {
      lead: bounds.leadRemovedMs,
      trail: bounds.trailRemovedMs,
      sec: res.duration.toFixed(2),
    }));
  } catch (err) {
    setStatus(err instanceof Error ? err.message : String(err), 'warn');
  } finally {
    busyAction.value = null;
  }
}

async function toggleDenoise(): Promise<void> {
  if (!currentFile.value || !originalFile.value || busy.value) return;
  stopPlayback();
  if (isDenoised.value) {
    pushUndo();
    currentFile.value = originalFile.value;
    isDenoised.value = false;
    audioChanged.value = true;
    await decodeAndMeasure(originalFile.value);
    setStatus(t('research.arp.stRestoredRaw'));
    return;
  }
  busyAction.value = 'denoise';
  try {
    pushUndo();
    const cleaned = await denoiseFile(originalFile.value, currentFile.value.name);
    currentFile.value = cleaned;
    isDenoised.value = true;
    audioChanged.value = true;
    await decodeAndMeasure(cleaned);
    setStatus(t('research.arp.stDenoised'));
  } catch (err) {
    setStatus(err instanceof Error ? err.message : String(err), 'warn');
  } finally {
    busyAction.value = null;
  }
}

async function runTranscribeCurrent(mode: 'local' | 'cloud' = 'local'): Promise<void> {
  const file = currentFile.value;
  if (!file || busy.value) return;
  const key = mode === 'cloud' ? deepSeekAsrKey.value : '';
  asrAbort?.abort();
  const req = new AbortController();
  asrAbort = req;
  transcribing.value = true;
  transcribingMode.value = mode;
  setStatus(mode === 'cloud' ? t('research.arp.stAsrCloud') : t('research.arp.stAsrLocal'));
  try {
    const result = await requestTranscription(file, toTranscriptionLang(alignLang.value), req.signal, {
      mode,
      deepSeekKey: key,
      model: store.localWhisperModel.value,
    });
    if (asrAbort !== req) return;
    transcriptText.value = result.text;
    const suffix = isPurePhoneMode.value
      ? t('research.arp.stAsrPureSuffix')
      : t('research.arp.stAsrEditSuffix');
    setStatus(
      mode === 'cloud'
        ? t('research.arp.stAsrDoneCloud', { suffix })
        : t('research.arp.stAsrDoneLocal', { suffix }),
    );
  } catch (err) {
    if (asrAbort === req) {
      setStatus(t('research.arp.stAsrFail', { err: err instanceof Error ? err.message : String(err) }), 'warn');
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

function openDeepSeekConfig(): void {
  store.aiDrawerOpen.value = true;
  window.dispatchEvent(new CustomEvent('vocalcut:ai-config'));
}

async function runAutoAlign(): Promise<void> {
  const file = currentFile.value;
  const purePhone = isPurePhoneMode.value;
  const text = purePhone ? '' : transcriptText.value.trim();
  if (!file || busy.value) return;
  stopPlayback();
  alignAbort?.abort();
  alignAbort = new AbortController();
  busyAction.value = 'align';
  setStatus(
    purePhone
      ? t('research.arp.stAlignPure')
      : text
        ? t('research.arp.stAlignText')
        : t('research.arp.stAlignAuto'),
  );
  try {
    const alignment = await alignRecording(file, {
      filename: file.name,
      text,
      lang: alignLang.value,
      alignment_mode: purePhone || !text ? 'blind' : 'guided',
      compute_device: props.device,
      signal: alignAbort.signal,
    });
    alignAbort.signal.throwIfAborted();
    const parsed = parseTextGrid(alignment.textgrid);
    if (!parsed.ok) throw new Error(t('research.arp.errParseTg'));
    currentGrid.value = cleanTextGridWordLabels(parsed.value);
    activeTierIndex.value = findPreferredPhoneTierIndex(currentTiers.value);
    selectedIntervalIdx.value = null;
    const phones = phoneIntervals.value.filter((iv) => iv.text && !/^(sil|sp|spn|<sil>)$/i.test(iv.text));
    const source = alignment.model === 'Vox2Tract-Lite' ? t('research.arp.jointModel') : alignment.model;
    setStatus(
      purePhone
        ? t('research.arp.stAlignedPure', { source, count: phones.length })
        : text
          ? t('research.arp.stAlignedText', { source, count: phones.length })
          : t('research.arp.stAlignedAuto', { source, count: phones.length }),
    );
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return;
    setStatus(err instanceof Error ? err.message : String(err), 'warn');
  } finally {
    busyAction.value = null;
  }
}

function createManualSegments(): void {
  if (!currentFile.value || durationSec.value <= 0) return;
  const raw = transcriptText.value.trim();
  const tokens = raw
    ? /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7a3]/.test(raw) && !/\s/.test(raw)
      ? Array.from(raw.replace(/[，。！？、；：,.!?;:]/g, '')).filter(Boolean)
      : raw.split(/\s+/).filter(Boolean)
    : [1, 2, 3, 4].map((n) => t('research.arp.sylDefault', { n }));
  currentGrid.value = createEqualTextGrid(durationSec.value, tokens, 'words');
  activeTierIndex.value = 0;
  selectedIntervalIdx.value = 0;
  setStatus(t('research.arp.stManualTier', { count: tokens.length }));
}

async function importGridFile(ev: Event): Promise<void> {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const grid = await readTextGridFile(file);
    currentGrid.value = grid;
    activeTierIndex.value = findPreferredPhoneTierIndex(currentTiers.value);
    selectedIntervalIdx.value = null;
    setStatus(t('research.arp.stImportedTg', { name: file.name }));
  } catch (err) {
    setStatus(err instanceof Error ? err.message : t('research.arp.errReadTg'), 'warn');
  }
}

function exportCurrentGrid(): void {
  const grid = currentGrid.value;
  if (!grid) return;
  const base = (currentFile.value?.name || 'recording').replace(/\.[^.]+$/, '');
  downloadTextFile(`${base}.TextGrid`, stringifyTextGrid(grid), 'text/plain;charset=utf-8');
}

function selectInterval(idx: number): void {
  selectedIntervalIdx.value = idx;
  const iv = currentIntervals.value[idx];
  if (iv && iv.xmax - iv.xmin >= 0.015) {
    selStart.value = iv.xmin;
    selEnd.value = iv.xmax;
    drawWave();
  }
}

function onLabelEdit(value: string): void {
  const tier = currentTier.value;
  const idx = selectedIntervalIdx.value;
  if (!currentGrid.value || !tier || idx === null) return;
  currentGrid.value = updateIntervalLabelInTier(currentGrid.value, tier.index, idx, value);
}

function splitSelectedInterval(): void {
  const tier = currentTier.value;
  const idx = selectedIntervalIdx.value;
  if (!currentGrid.value || !tier || idx === null) return;
  currentGrid.value = splitIntervalInTier(currentGrid.value, tier.index, idx);
}

function mergeSelectedInterval(): void {
  const tier = currentTier.value;
  const idx = selectedIntervalIdx.value;
  if (!currentGrid.value || !tier || idx === null) return;
  currentGrid.value = mergeIntervalWithNextInTier(currentGrid.value, tier.index, idx);
}

function startBoundaryDrag(boundaryIdx: number, ev: PointerEvent): void {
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

function onBoundaryPointerMove(ev: PointerEvent): void {
  if (draggingBoundaryIdx === null || !tierTrackEl.value || !currentGrid.value || !currentTier.value) return;
  const rect = tierTrackEl.value.getBoundingClientRect();
  const vp = viewport.value;
  const norm = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(40, rect.width)));
  const sec = vp.startSec + norm * vp.spanSec;
  currentGrid.value = moveBoundaryInTier(currentGrid.value, currentTier.value.index, draggingBoundaryIdx, sec);
  const updated = extractIntervalTiers(currentGrid.value)[activeTierIndex.value]?.intervals[draggingBoundaryIdx];
  dragBoundaryReadout.value = updated ? `${updated.xmin.toFixed(3)} s` : `${sec.toFixed(3)} s`;
}

function onBoundaryPointerUp(): void {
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

async function toggleModalReRecord(): Promise<void> {
  if (recorder?.state === 'recording') {
    recorder.stop();
    micMonitor.stop();
    return;
  }
  if (busy.value) return;
  stopPlayback();
  const gen = ++micGen;
  acquiringMic.value = true;
  let stream: MediaStream | undefined;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, noiseSuppression: false, echoCancellation: false, autoGainControl: false },
    });
    if (gen !== micGen) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    const mic = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    recorder = mic;
    mic.ondataavailable = (ev) => {
      if (ev.data.size) chunks.push(ev.data);
    };
    mic.onerror = () => {
      if (gen !== micGen) return;
      stopMicCapture();
      setStatus(t('research.arp.errRecInterrupt'), 'warn');
    };
    mic.onstop = async () => {
      micMonitor.stop();
      mic.stream.getTracks().forEach((tr) => tr.stop());
      recording.value = false;
      recorder = null;
      let ctx: AudioContext | undefined;
      try {
        const blob = new Blob(chunks, { type: mic.mimeType });
        ctx = new AudioContext({ sampleRate: 16000 });
        const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
        if (synthesisGainMode.value === 'peak') applyPeakAudioGain(decoded);
        const bytes = Uint8Array.from(
          atob(encodeMonoWavBase64(decoded.getChannelData(0), decoded.sampleRate)),
          (c) => c.charCodeAt(0),
        );
        if (gen !== micGen) return;
        const nextName = currentFile.value?.name || t('research.arp.defaultFile');
        const nextFile = new File([bytes], nextName.endsWith('.wav') ? nextName : `${nextName}.wav`, { type: 'audio/wav' });
        pushUndo();
        currentFile.value = nextFile;
        originalFile.value = nextFile;
        isDenoised.value = false;
        currentGrid.value = null;
        audioChanged.value = true;
        selStart.value = null;
        selEnd.value = null;
        await decodeAndMeasure(nextFile);
        setStatus(t('research.arp.stRerecorded', { sec: durationSec.value.toFixed(2) }));
      } catch (err) {
        if (gen === micGen) setStatus(err instanceof Error ? err.message : t('research.arp.errRecDecode'), 'warn');
      } finally {
        if (ctx) void ctx.close();
      }
    };
    mic.start();
    micMonitor.start(stream);
    recording.value = true;
  } catch {
    if (gen === micGen) setStatus(t('research.arp.errMicPerm'), 'warn');
    stream?.getTracks().forEach((t) => t.stop());
  } finally {
    if (gen === micGen) acquiringMic.value = false;
  }
}

function handleConfirm(): void {
  if (!currentFile.value || !originalFile.value || busy.value) return;
  stopPlayback();
  stopMicCapture();
  const cleanLabel = labelText.value.trim() || transcriptText.value.trim() || currentFile.value.name;
  emit('confirm', {
    file: currentFile.value,
    originalFile: originalFile.value,
    denoised: isDenoised.value,
    label: cleanLabel,
    text: transcriptText.value.trim(),
    lang: alignLang.value,
    grid: currentGrid.value,
    audioChanged: audioChanged.value,
  });
}

function handleClose(): void {
  backdropGuard.reset();
  alignAbort?.abort();
  asrAbort?.abort();
  onBoundaryPointerUp();
  stopPlayback();
  stopMicCapture();
  emit('close');
}

function onModalKeydown(event: KeyboardEvent): void {
  if (!props.open) return;
  const target = event.target as HTMLElement | null;
  const inTextInput = Boolean(
    target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable),
  );
  const mod = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();

  if (mod && key === 'enter') {
    event.preventDefault();
    event.stopPropagation();
    handleConfirm();
    return;
  }

  if (key === 'escape') {
    event.preventDefault();
    event.stopPropagation();
    if (inTextInput) {
      target?.blur();
      return;
    }
    if (hasSelection.value) {
      clearSelection();
      return;
    }
    handleClose();
    return;
  }

  if (inTextInput) return;

  if (mod && !event.altKey && !event.shiftKey && key === 'x') {
    event.preventDefault();
    event.stopPropagation();
    if (hasSelection.value && !busy.value) void exciseSelectedRange();
    return;
  }

  if (mod && !event.altKey && ((event.shiftKey && key === 'x') || (!event.shiftKey && key === 'k'))) {
    event.preventDefault();
    event.stopPropagation();
    if (hasSelection.value && !busy.value) void keepSelectedRange();
    return;
  }

  if (!mod && !event.altKey && !event.shiftKey && (key === 'delete' || key === 'backspace')) {
    if (hasSelection.value && !busy.value) {
      event.preventDefault();
      event.stopPropagation();
      void exciseSelectedRange();
    }
    return;
  }

  if (mod && !event.altKey && !event.shiftKey && key === 'z') {
    event.preventDefault();
    event.stopPropagation();
    if (undoStack.value.length && !busy.value) void undoLastEdit();
    return;
  }

  if (!mod && !event.altKey && event.code === 'Space') {
    event.preventDefault();
    event.stopPropagation();
    if (currentFile.value && !busy.value) void togglePlay(hasSelection.value);
  }
}

watch(
  () => props.open,
  async (opened) => {
    if (typeof window !== 'undefined') {
      if (opened) window.addEventListener('keydown', onModalKeydown, true);
      else window.removeEventListener('keydown', onModalKeydown, true);
    }
    if (!opened) {
      alignAbort?.abort();
      asrAbort?.abort();
      onBoundaryPointerUp();
      stopPlayback();
      stopMicCapture();
      return;
    }
    undoStack.value = [];
    backdropGuard.reset();
    selStart.value = null;
    selEnd.value = null;
    selectedIntervalIdx.value = null;
    audioChanged.value = false;
    labelText.value = props.initialLabel || props.initialFile?.name || '';
    transcriptText.value = props.initialText || '';
    alignLang.value = props.initialLang || 'auto';
    currentGrid.value = props.initialGrid ? cloneTextGrid(props.initialGrid) : null;
    activeTierIndex.value = findPreferredPhoneTierIndex(currentTiers.value);
    currentFile.value = props.initialFile;
    originalFile.value = props.initialOriginalFile || props.initialFile;
    isDenoised.value = Boolean(props.initialOriginalFile && props.initialFile && props.initialOriginalFile !== props.initialFile);
    setStatus('');
    if (props.initialFile) {
      try {
        await decodeAndMeasure(props.initialFile);
      } catch {
        setStatus(t('research.arp.errWaveDecode'), 'warn');
      }
    }
  },
  { immediate: true },
);

watch([bgMode, () => store.resolvedColorMode.value], () => {
  specRangeBitmap.value = null;
  void refreshSpectrogram();
  drawWave();
});

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onModalKeydown, true);
  window.clearTimeout(specRangeTimer);
  specCache.destroy();
  alignAbort?.abort();
  asrAbort?.abort();
  onBoundaryPointerUp();
  stopPlayback();
  stopMicCapture();
});
</script>

<template>
  <div
    v-if="open"
    class="export-modal-mask"
    role="dialog"
    aria-modal="true"
    :aria-label="title"
    @pointerdown.capture="backdropGuard.onPointerDown"
    @pointermove.capture="backdropGuard.onPointerMove"
    @pointerup.capture="backdropGuard.onPointerUp"
    @pointercancel.capture="backdropGuard.reset"
    @click.self="backdropGuard.onMaskClick(handleClose)"
  >
    <section class="panel export-modal-card arp-card">
      <header class="p-head arp-head">
        <div class="arp-head-left">
          <IconSvg name="sliders" :size="15" />
          <strong>{{ title }}</strong>
          <span v-if="durationSec > 0" class="tree-tag mono">
            {{ durationSec.toFixed(2) }} s<template v-if="sampleRateHz"> · {{ Math.round(sampleRateHz / 1000) }} kHz</template>
          </span>
        </div>
        <button type="button" class="btn xs icon-only" :aria-label="t('research.arp.closeAria')" @click="handleClose">
          <IconSvg name="close" :size="13" />
        </button>
      </header>

      <div class="p-body arp-body">
        <p v-if="longSingleSyllableTip" class="arp-warn">
          {{ t('research.arp.longClipWarn', { sec: durationSec.toFixed(2) }) }}
        </p>

        <!-- 1. Precision Waveform / Spectrogram Trimming Deck (Unified with MixerPrepModal) -->
        <div class="arp-section">
          <div class="arp-toolbar">
            <div class="arp-toolbar-left">
              <span class="arp-file mono" :title="currentFile?.name || t('research.arp.defaultFile')">
                {{ currentFile?.name || t('research.arp.defaultFile') }} · {{ durationSec.toFixed(2) }} s
              </span>
              <span v-if="hasSelection && selStart !== null && selEnd !== null" class="tree-tag mono">
                {{ t('research.arp.selSummary', { start: selStart.toFixed(2), end: selEnd.toFixed(2), dur: (selEnd - selStart).toFixed(2) }) }}
              </span>
              <span v-else class="arp-hint-inline">{{ t('research.arp.dragHint') }}</span>
            </div>

            <div class="arp-toolbar-right">
              <div class="seg control-seg xs" role="group" :aria-label="t('research.arp.viewToggleAria')">
                <button type="button" :class="{ active: bgMode === 'waveform' }" @click="bgMode = 'waveform'">{{ t('research.arp.waveform') }}</button>
                <button type="button" :class="{ active: bgMode === 'spectrogram' }" @click="bgMode = 'spectrogram'">{{ t('research.arp.spectrogram') }}</button>
              </div>
              <div class="arp-zoom-controls" role="group" :aria-label="t('research.arp.zoomAria')">
                <button
                  type="button"
                  class="btn xs icon-only"
                  :title="t('research.arp.zoomOut')"
                  :aria-label="t('research.arp.zoomOut')"
                  :disabled="viewport.zoom <= WAVE_MIN_ZOOM || durationSec <= 0"
                  @click="setZoomAt(1 / 1.4)"
                >
                  <IconSvg name="minus" :size="11" />
                </button>
                <button
                  type="button"
                  class="btn xs arp-zoom-readout mono"
                  :title="t('research.arp.zoomReset')"
                  :disabled="viewport.zoom <= WAVE_MIN_ZOOM"
                  @click="resetZoom"
                >
                  {{ viewport.zoom < 1.05 ? '1×' : `${viewport.zoom.toFixed(1)}×` }}
                </button>
                <button
                  type="button"
                  class="btn xs icon-only"
                  :title="t('research.arp.zoomIn')"
                  :aria-label="t('research.arp.zoomIn')"
                  :disabled="viewport.zoom >= WAVE_MAX_ZOOM || durationSec <= 0"
                  @click="setZoomAt(1.4)"
                >
                  <IconSvg name="plus" :size="11" />
                </button>
              </div>
              <button type="button" class="btn xs" :title="t('research.arp.playAllTitle')" :disabled="!currentFile || busy" @click="togglePlay(false)">
                <IconSvg :name="playing ? 'stop' : 'play'" :size="11" />
                <span>{{ playing ? t('common.stop') : t('research.arp.playAllBtn') }}</span>
              </button>
              <button type="button" class="btn xs" :title="t('research.arp.playSelTitle')" :disabled="!hasSelection || busy" @click="togglePlay(true)">
                <IconSvg name="volume" :size="11" />
                <span>{{ t('research.arp.playSelBtn') }}</span>
              </button>
              <button type="button" class="btn xs primary" :title="t('research.arp.keepSelTitle')" :disabled="!hasSelection || busy" @click="keepSelectedRange">
                <IconSvg name="trim" :size="11" />
                <span>{{ t('research.arp.keepSelBtn') }}</span>
              </button>
              <button type="button" class="btn xs" :title="t('research.arp.cutSelTitle')" :disabled="!hasSelection || busy" @click="exciseSelectedRange">
                <IconSvg name="scissors" :size="11" />
                <span>{{ t('research.arp.cutSelBtn') }}</span>
              </button>
              <button type="button" class="btn xs" :title="t('research.arp.trimSilTitle')" :disabled="!currentFile || busy" @click="trimSilenceAuto">
                <IconSvg name="trim" :size="11" />
                <span>{{ t('research.arp.trimSilBtn') }}</span>
              </button>
              <button type="button" class="btn xs" :class="{ active: isDenoised }" :disabled="!currentFile || busy" @click="toggleDenoise">
                <IconSvg name="sparkles" :size="11" />
                <span>{{ busyAction === 'denoise' ? t('research.arp.denoising') : isDenoised ? t('research.dialect.ui.restoreOriginal') : t('research.arp.denoiseBtn') }}</span>
              </button>
              <button type="button" class="btn xs" :title="t('research.arp.undoTitle')" :disabled="!undoStack.length || busy" @click="undoLastEdit">
                <IconSvg name="undo" :size="11" />
                <span>{{ t('research.arp.undoBtn') }}</span>
              </button>
              <ReconstructionMicControl
                v-if="allowReRecord"
                size="xs"
                :idle-label="t('research.arp.rerecordIdle')"
                :active-label="t('research.arp.rerecordActive')"
                :acquiring="acquiringMic"
                :recording="recording"
                :elapsed="micElapsed"
                :bars="micBars"
                :quiet="micQuiet"
                :disabled="Boolean(busyAction || transcribing)"
                @toggle="toggleModalReRecord"
              />
            </div>
          </div>

          <div class="arp-wave-box sci-plane">
            <canvas
              ref="waveCanvas"
              class="arp-wave-canvas"
              @pointerdown="onWavePointerDown"
              @pointermove="onWavePointerMove"
              @pointerup="onWavePointerUp"
              @pointercancel="onWavePointerUp"
              @lostpointercapture="onWavePointerUp"
              @wheel.prevent="onWaveWheel"
              @dblclick="clearSelection"
            />
            <div v-if="viewport.zoom > 1.01 && maxViewStartSec > 0" class="arp-pan-row">
              <input
                type="range"
                class="arp-pan-slider"
                :aria-label="t('research.arp.panAria')"
                :min="0"
                :max="maxViewStartSec"
                :step="Math.max(0.001, maxViewStartSec / 400)"
                :value="viewport.startSec"
                @input="onPanSliderInput"
              />
            </div>
            <div class="arp-wave-foot mono muted">
              <span>{{ viewport.startSec.toFixed(2) }} s</span>
              <span>{{ (viewport.startSec + viewport.spanSec * 0.25).toFixed(2) }} s</span>
              <span>{{ (viewport.startSec + viewport.spanSec * 0.5).toFixed(2) }} s</span>
              <span>{{ (viewport.startSec + viewport.spanSec * 0.75).toFixed(2) }} s</span>
              <span>{{ viewport.endSec.toFixed(2) }} s</span>
            </div>
          </div>

          <!-- 2. Time-Locked Interactive Annotation Tier (Unified with MixerPrepModal) -->
          <div v-if="showAlignment" class="arp-tier-wrap">
            <div class="arp-tier-head">
              <div class="arp-tier-tabs">
                <strong>{{ t('research.arp.tierTitle') }}</strong>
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
                <span v-if="dragBoundaryReadout" class="tree-tag mono">{{ t('research.arp.boundReadout', { val: dragBoundaryReadout }) }}</span>
              </div>
              <div class="arp-tier-actions">
                <button type="button" class="btn xs" :disabled="busy || !currentFile" @click="createManualSegments">
                  {{ t('research.arp.newManualSeg') }}
                </button>
                <input ref="gridFileInput" type="file" accept=".TextGrid,.txt" hidden @change="importGridFile" />
                <button type="button" class="btn xs" :disabled="busy" @click="gridFileInput?.click()">
                  <IconSvg name="upload" :size="11" />
                  <span>{{ t('research.arp.importTg') }}</span>
                </button>
                <button type="button" class="btn xs" :disabled="!currentGrid" @click="exportCurrentGrid">
                  <IconSvg name="download" :size="11" />
                  <span>{{ t('common.export') }}</span>
                </button>
              </div>
            </div>

            <div v-if="currentIntervals.length" ref="tierTrackEl" class="arp-tier-track">
              <template v-for="(iv, idx) in currentIntervals" :key="`${idx}-${iv.xmin.toFixed(4)}`">
                <button
                  v-if="iv.xmax > viewport.startSec && iv.xmin < viewport.endSec"
                  type="button"
                  class="arp-iv"
                  :class="{ selected: selectedIntervalIdx === idx, empty: !iv.text || iv.text === 'sil' || iv.text === 'sp' }"
                  :style="{
                    left: `${((iv.xmin - viewport.startSec) / Math.max(0.001, viewport.spanSec)) * 100}%`,
                    width: `${((iv.xmax - iv.xmin) / Math.max(0.001, viewport.spanSec)) * 100}%`,
                  }"
                  :title="`${iv.text || t('research.arp.emptyIvTitle')} · ${iv.xmin.toFixed(3)}–${iv.xmax.toFixed(3)} s`"
                  @click="selectInterval(idx)"
                >
                  <span class="arp-iv-txt" :class="{ ipa: isPhoneTier }" :translate="isPhoneTier ? 'no' : undefined">{{ iv.text || '·' }}</span>
                </button>
                <div
                  v-if="idx > 0 && iv.xmin > viewport.startSec && iv.xmin < viewport.endSec"
                  class="arp-bound"
                  :style="{ left: `${((iv.xmin - viewport.startSec) / Math.max(0.001, viewport.spanSec)) * 100}%` }"
                  :title="t('research.arp.dragBoundTitle')"
                  @pointerdown="startBoundaryDrag(idx, $event)"
                />
              </template>
            </div>
            <div v-else class="arp-tier-empty">
              <span>{{ t('research.arp.noTierHint') }}</span>
            </div>

            <div v-if="selectedInterval && selectedIntervalIdx !== null" class="arp-iv-editor">
              <span class="mono muted">
                #{{ selectedIntervalIdx + 1 }} ({{ selectedInterval.xmin.toFixed(2) }}–{{ selectedInterval.xmax.toFixed(2) }} s ·
                {{ Math.round((selectedInterval.xmax - selectedInterval.xmin) * 1000) }} ms)
              </span>
              <input
                type="text"
                class="inp arp-iv-inp"
                :class="{ ipa: isPhoneTier }"
                :translate="isPhoneTier ? 'no' : undefined"
                :value="selectedInterval.text"
                :placeholder="t('research.arp.ivLabelPh')"
                :aria-label="t('research.arp.ivLabelAria')"
                @input="onLabelEdit(($event.target as HTMLInputElement).value)"
              />
              <button type="button" class="btn xs" @click="playRange(selectedInterval.xmin, selectedInterval.xmax)">
                {{ t('research.arp.playIvBtn') }}
              </button>
              <button type="button" class="btn xs" @click="splitSelectedInterval">{{ t('research.arp.splitBtn') }}</button>
              <button
                type="button"
                class="btn xs"
                :disabled="selectedIntervalIdx >= currentIntervals.length - 1"
                @click="mergeSelectedInterval"
              >
                {{ t('research.arp.mergeRightBtn') }}
              </button>
              <button type="button" class="btn xs" @click="onLabelEdit('')">{{ t('research.arp.clearLabelBtn') }}</button>
            </div>
          </div>
        </div>

        <!-- Optional Endpoint Name (Continuum) -->
        <div v-if="showLabelField" class="arp-label-card">
          <label class="arp-label-inline">
            <strong>{{ t('research.arp.endpointTitle') }}</strong>
            <!-- i18n-ignore-next-line: object-language specimen -->
            <input
              v-model="labelText"
              type="text"
              class="inp arp-text-inp"
              :placeholder="t('research.arp.endpointPh', { ex: '算 [swan] / A' })"
              :disabled="busy"
            />
          </label>
        </div>

        <!-- 3. Automatic Speech Recognition & Forced / Blind Alignment Panel (Unified with MixerPrepModal) -->
        <div v-if="showAlignment" class="arp-align-card">
          <div class="arp-align-head">
            <strong>{{ t('research.arp.alignSecTitle') }}</strong>
            <div class="arp-asr-tools">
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
                class="arp-link"
                :title="t('research.arp.dsConfigTitle')"
                @click="openDeepSeekConfig"
              >
                {{ deepSeekAsrKey ? t('research.arp.dsEnabled') : t('research.arp.dsConfigBtn') }}
              </button>
            </div>
          </div>

          <div class="arp-align-row">
            <input
              v-model="transcriptText"
              type="text"
              class="inp arp-text-inp"
              :placeholder="isPurePhoneMode ? t('research.arp.phPure') : recommendSingleSyllable ? t('research.arp.phSingle') : t('research.arp.phMulti')"
              :disabled="busy"
              @keydown.enter.prevent="runAutoAlign"
            />
            <CustomSelect
              v-model="alignLang"
              size="sm"
              class="arp-lang-sel"
              :min-menu-width="160"
              :aria-label="t('research.arp.alignLangAria')"
              :disabled="busy"
              :options="langOptions"
            />
            <button
              type="button"
              class="btn sm"
              :disabled="!currentFile || busy"
              :title="isPurePhoneMode ? t('research.arp.alignTitlePure') : transcriptText.trim() ? t('research.arp.alignTitleText') : t('research.arp.alignTitleAuto')"
              @click="runAutoAlign"
            >
              <span>{{ busyAction === 'align' ? t('research.arp.aligning') : isPurePhoneMode ? t('research.arp.btnPurePhone') : transcriptText.trim() ? t('research.arp.btnAlignText') : t('research.arp.btnAlignAuto') }}</span>
            </button>
          </div>
        </div>
      </div>

      <footer class="arp-foot">
        <div class="arp-status-foot" :class="{ warn: statusKind === 'warn' }" role="status">
          {{ statusText || hint || t('research.arp.defaultFooterHint') }}
        </div>
        <div class="arp-foot-btns">
          <button type="button" class="btn sm" :disabled="busy" @click="handleClose">{{ t('common.cancel') }}</button>
          <button type="button" class="btn sm primary" :title="t('research.arp.confirmTitle')" :disabled="!currentFile || busy" @click="handleConfirm">
            <IconSvg name="check" :size="12" />
            <span>{{ effectiveConfirmLabel }}</span>
          </button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.arp-card {
  width: min(1020px, calc(100vw - 32px));
  max-height: calc(100vh - 36px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: var(--popover-shadow);
}

.arp-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
}

.arp-head-left {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.arp-body {
  flex: 1;
  min-height: 0;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 11px;
  overflow-y: auto;
}

.arp-warn {
  margin: 0;
  padding: 6px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--warning) 45%, var(--panel-border));
  background: color-mix(in srgb, var(--warning) 10%, var(--panel));
  color: var(--warning);
  font-size: 0.84rem;
  line-height: 1.45;
}

.arp-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.arp-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.arp-toolbar-left,
.arp-toolbar-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.arp-file {
  font-size: 0.84rem;
  font-weight: 600;
  color: var(--text);
}

.arp-hint-inline {
  font-size: 0.8rem;
  color: var(--muted);
}

.arp-zoom-controls {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.arp-zoom-readout {
  min-width: 38px;
  justify-content: center;
}

.arp-wave-box {
  display: flex;
  flex-direction: column;
  border: var(--border-w, 1px) solid var(--panel-border);
  border-radius: var(--r-ctrl);
  overflow: hidden;
}

.arp-wave-canvas {
  width: 100%;
  height: 150px;
  display: block;
  cursor: crosshair;
  touch-action: none;
}

.arp-pan-row {
  display: flex;
  align-items: center;
  padding: 2px 8px;
  border-top: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 64%, var(--panel));
}

.arp-pan-slider {
  width: 100%;
  height: 14px;
  accent-color: var(--accent);
  cursor: pointer;
}

.arp-wave-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 3px 10px;
  font-size: 0.78rem;
  border-top: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--panel) 84%, var(--app));
}

.arp-tier-wrap {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 10px;
  border-radius: var(--r-ctrl);
  border: var(--border-w, 1px) solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 40%, var(--panel));
}

.arp-tier-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.arp-tier-tabs,
.arp-tier-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.arp-tier-track {
  position: relative;
  height: 36px;
  margin: 0 12px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--panel) 82%, var(--sidebar));
  border: 1px solid var(--border);
  overflow: hidden;
  user-select: none;
}

.arp-iv {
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

.arp-iv.empty {
  background: transparent;
  color: var(--muted);
  font-weight: 400;
}

.arp-iv.selected {
  background: color-mix(in srgb, var(--accent) 26%, transparent);
  box-shadow: inset 0 0 0 1.5px var(--accent);
}

.arp-iv-txt {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.arp-bound {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 9px;
  margin-left: -4.5px;
  cursor: col-resize;
  z-index: var(--z-base);
}

.arp-bound::after {
  content: '';
  position: absolute;
  top: 3px;
  bottom: 3px;
  left: 4px;
  width: 2px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--accent) 55%, transparent);
  transition: background var(--dur-fast);
}

.arp-bound:hover::after {
  background: var(--warning);
}

.arp-tier-empty {
  padding: 10px 8px;
  font-size: 0.82rem;
  color: var(--muted);
  text-align: center;
}

.arp-iv-editor {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 0.82rem;
}

.arp-iv-inp {
  width: 150px;
  height: 24px;
  padding: 2px 7px;
  font-size: 0.84rem;
}

.arp-label-card,
.arp-align-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 9px 10px;
  border-radius: var(--r-ctrl);
  border: var(--border-w, 1px) solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 36%, var(--panel));
}

.arp-label-inline {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 0.86rem;
}

.arp-align-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 0.86rem;
}

.arp-asr-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.arp-link {
  border: 0;
  background: transparent;
  color: var(--accent);
  font-size: 0.8rem;
  cursor: pointer;
  padding: 0;
}

.arp-link:hover {
  text-decoration: underline;
}

.arp-align-row {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.arp-lang-sel {
  width: 156px;
  flex: none;
}

.arp-text-inp {
  flex: 1;
  min-width: 220px;
}

.arp-foot {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 14px;
  border-top: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 45%, var(--panel));
}

.arp-status-foot {
  flex: 1;
  min-width: 0;
  font-size: 0.82rem;
  color: var(--muted);
}

.arp-status-foot.warn {
  color: var(--warning);
}

.arp-foot-btns {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
}
</style>
