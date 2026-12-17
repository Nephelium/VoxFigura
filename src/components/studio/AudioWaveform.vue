<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { sessionMedia } from './studio-media';
import { useI18n } from '@/i18n';

const { t } = useI18n();

const props = defineProps<{
  assetId: string;
  startSmp: number;
  durationSmp: number;
  visibleStartSmp?: number;
  visibleEndSmp?: number;
}>();

const canvasRef = ref<HTMLCanvasElement | null>(null);
let observer: ResizeObserver | null = null;
let drawRaf = 0;

function drawWaveform() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(1, Math.round(rect.width));
  const cssH = Math.max(1, Math.round(rect.height));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.round(cssW * dpr));
  const h = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, w, h);

  const audio = sessionMedia.get(props.assetId)?.audio;
  if (!audio || props.durationSmp <= 0) return;

  const clipSourceEnd = props.startSmp + props.durationSmp;
  const visStart = props.visibleStartSmp !== undefined
    ? Math.max(props.startSmp, Math.min(clipSourceEnd, props.visibleStartSmp))
    : props.startSmp;
  const visEnd = props.visibleEndSmp !== undefined
    ? Math.max(visStart, Math.min(clipSourceEnd, props.visibleEndSmp))
    : clipSourceEnd;
  if (visEnd <= visStart) return;

  const pxStart = Math.max(0, Math.floor(((visStart - props.startSmp) / props.durationSmp) * w));
  const pxEnd = Math.min(w, Math.ceil(((visEnd - props.startSmp) / props.durationSmp) * w));
  const drawCols = Math.max(1, pxEnd - pxStart);
  const barStep = Math.max(1, Math.floor(dpr));
  const cols = Math.min(2400, Math.max(1, Math.ceil(drawCols / barStep)));

  const channels = Array.from({ length: audio.numberOfChannels }, (_, ch) => audio.getChannelData(ch));
  const rateScale = audio.sampleRate / 48000;
  const visStartAudio = Math.max(0, visStart * rateScale);
  const visDurAudio = Math.max(1, (visEnd - visStart) * rateScale);
  const midY = h / 2;
  const maxAmp = Math.max(1, midY - dpr);

  ctx.strokeStyle = getComputedStyle(canvas).color || 'currentColor';
  ctx.lineWidth = Math.max(1, dpr * 0.85);
  ctx.beginPath();
  for (let i = 0; i < cols; i++) {
    const a = Math.max(0, Math.floor(visStartAudio + (i * visDurAudio) / cols));
    const b = Math.min(audio.length, Math.floor(visStartAudio + ((i + 1) * visDurAudio) / cols));
    let peak = 0;
    const span = b - a;
    const step = Math.max(1, Math.floor(span / 64));
    for (let j = a; j < b; j += step) {
      for (const ch of channels) {
        const v = Math.abs(ch[j] ?? 0);
        if (v > peak) peak = v;
      }
    }
    const x = pxStart + ((i + 0.5) * drawCols) / cols;
    const radius = Math.min(maxAmp, peak * maxAmp);
    ctx.moveTo(x, midY - radius);
    ctx.lineTo(x, midY + radius);
  }
  ctx.stroke();
}

function scheduleDraw() {
  if (drawRaf) return;
  drawRaf = requestAnimationFrame(() => {
    drawRaf = 0;
    drawWaveform();
  });
}

watch(
  () => [
    props.assetId,
    props.startSmp,
    props.durationSmp,
    props.visibleStartSmp,
    props.visibleEndSmp,
    sessionMedia.get(props.assetId)?.audio,
  ],
  scheduleDraw,
);

onMounted(() => {
  if (canvasRef.value && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(scheduleDraw);
    observer.observe(canvasRef.value);
  }
  scheduleDraw();
});

onBeforeUnmount(() => {
  observer?.disconnect();
  observer = null;
  cancelAnimationFrame(drawRaf);
  drawRaf = 0;
});
</script>
<template>
  <canvas ref="canvasRef" class="sample-wave" role="img" :aria-label="t('studio.waveformAria')" />
</template>
<style scoped>.sample-wave { display: block; width: 100%; height: 100%; pointer-events: none; }</style>
