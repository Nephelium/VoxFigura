<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { SAMPLE_RATE_HZ, msToSamples } from '@vocalcut/core';
import { stageGainAt, visibleStageGainPoints, type StageGainPoint } from './stage-gain';
import type { NleClip } from './nle-timeline';
import { useI18n } from '@/i18n';

const props = defineProps<{ clip: NleClip; playheadSmp: number }>();
const { t } = useI18n();
const emit = defineEmits<{ change: [points: StageGainPoint[]]; seek: [timeSmp: number] }>();
const length = computed(() => Math.max(1, props.clip.endSmp - props.clip.startSmp));
const sourceEnd = computed(() => props.clip.sourceStartSmp + length.value);
const dragDraftPoints = ref<StageGainPoint[] | null>(null);
const points = computed(() => dragDraftPoints.value ?? props.clip.gainPoints ?? []);
const visible = computed(() => visibleStageGainPoints(points.value, props.clip.sourceStartSmp, sourceEnd.value));
const at = computed(() => props.clip.sourceStartSmp + props.playheadSmp - props.clip.startSmp);
const inside = computed(() => at.value >= props.clip.sourceStartSmp && at.value <= sourceEnd.value);
const snapTolerance = computed(() => Math.max(msToSamples(20), Math.round(length.value / 120)));
const nearbyPoint = computed<StageGainPoint | null>(() => {
  let best: StageGainPoint | null = null;
  let bestDist = Infinity;
  for (const pt of points.value) {
    const d = Math.abs(pt.source_smp - at.value);
    if (d <= snapTolerance.value && d < bestDist) {
      best = pt;
      bestDist = d;
    }
  }
  return best;
});
const exact = computed(() => Boolean(nearbyPoint.value));
const percent = ref(100);
const curveHost = ref<HTMLElement | null>(null);
const draggingSmp = ref<number | null>(null);
let activeDragCleanup: (() => void) | null = null;

watch([at, points, () => props.clip.id], () => {
  if (draggingSmp.value !== null) return;
  const hit = nearbyPoint.value;
  percent.value = Math.round((hit ? hit.gain : stageGainAt(points.value, at.value)) * 100);
}, { immediate: true });

watch(() => props.clip.id, () => {
  activeDragCleanup?.();
});

const x = (smp: number) => 2 + 236 * (smp - props.clip.sourceStartSmp) / length.value;
const y = (gain: number) => 48 - 22 * Math.max(0, Math.min(2, gain));
const xPct = (smp: number) => ((x(smp) / 240) * 100).toFixed(2) + '%';
const yPct = (gain: number) => ((y(gain) / 52) * 100).toFixed(2) + '%';

const polyline = computed(() => [
  { source_smp: props.clip.sourceStartSmp, gain: stageGainAt(points.value, props.clip.sourceStartSmp) },
  ...visible.value,
  { source_smp: sourceEnd.value, gain: stageGainAt(points.value, sourceEnd.value) },
].map(point => `${x(point.source_smp)},${y(point.gain)}`).join(' '));

function seek(sourceSmp: number) {
  emit('seek', props.clip.startSmp + sourceSmp - props.clip.sourceStartSmp);
}

function sourceSmpFromClientX(clientX: number): number {
  const rect = curveHost.value?.getBoundingClientRect();
  if (!rect || rect.width <= 0) return at.value;
  const fraction = Math.max(0, Math.min(1, ((clientX - rect.left) / rect.width * 240 - 2) / 236));
  return props.clip.sourceStartSmp + Math.round(length.value * fraction);
}

function gainFromClientY(clientY: number): number {
  const rect = curveHost.value?.getBoundingClientRect();
  if (!rect || rect.height <= 0) return 1;
  const vy = ((clientY - rect.top) / rect.height) * 52;
  const g = (48 - vy) / 22;
  return Math.round(Math.max(0, Math.min(2, g)) * 100) / 100;
}

function seekOnCurve(event: MouseEvent) {
  seek(sourceSmpFromClientX(event.clientX));
}

function addPointOnDblClick(event: MouseEvent) {
  const smp = sourceSmpFromClientX(event.clientX);
  const gain = gainFromClientY(event.clientY);
  const next = (props.clip.gainPoints ?? []).filter(pt => Math.abs(pt.source_smp - smp) > snapTolerance.value);
  next.push({ source_smp: smp, gain });
  emit('change', next.sort((a, b) => a.source_smp - b.source_smp));
  seek(smp);
}

function startDragPoint(point: StageGainPoint, event: PointerEvent) {
  event.preventDefault();
  event.stopPropagation();
  activeDragCleanup?.();
  const originSmp = point.source_smp;
  const originGain = point.gain;
  // Snapshot all non-dragged points once so pointermove never leaves ghost trail points.
  const basePoints = (props.clip.gainPoints ?? [])
    .filter(pt => pt.source_smp !== originSmp)
    .map(pt => ({ ...pt }));
  draggingSmp.value = originSmp;
  let moved = false;
  let latestSmp = originSmp;
  let latestGain = originGain;
  let draftPoints: StageGainPoint[] = [...basePoints, { source_smp: originSmp, gain: originGain }]
    .sort((a, b) => a.source_smp - b.source_smp);
  dragDraftPoints.value = draftPoints;

  const onMove = (ev: PointerEvent) => {
    const nextSmp = sourceSmpFromClientX(ev.clientX);
    const nextGain = gainFromClientY(ev.clientY);
    if (nextSmp === latestSmp && nextGain === latestGain) return;
    moved = true;
    latestSmp = nextSmp;
    latestGain = nextGain;
    draggingSmp.value = nextSmp;
    percent.value = Math.round(nextGain * 100);
    draftPoints = basePoints.filter(pt => pt.source_smp !== nextSmp);
    draftPoints.push({ source_smp: nextSmp, gain: nextGain });
    draftPoints.sort((a, b) => a.source_smp - b.source_smp);
    dragDraftPoints.value = draftPoints;
    seek(nextSmp);
  };
  const cleanup = () => {
    draggingSmp.value = null;
    dragDraftPoints.value = null;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    if (activeDragCleanup === cleanup) activeDragCleanup = null;
  };
  const onUp = () => {
    const finalPoints = draftPoints;
    const didChange = moved && (latestSmp !== originSmp || latestGain !== originGain);
    cleanup();
    if (didChange) emit('change', finalPoints);
  };
  const onCancel = () => {
    cleanup();
  };
  activeDragCleanup = cleanup;
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
}

onBeforeUnmount(() => {
  activeDragCleanup?.();
});

const validPercent = computed(() => Number.isFinite(percent.value) && percent.value >= 0 && percent.value <= 200);
function write() {
  if (!inside.value || !validPercent.value) return;
  const targetSmp = nearbyPoint.value?.source_smp ?? at.value;
  const next = points.value.filter(point => point.source_smp !== targetSmp);
  next.push({ source_smp: targetSmp, gain: percent.value / 100 });
  emit('change', next.sort((a, b) => a.source_smp - b.source_smp));
}
function removeNearby() {
  const hit = nearbyPoint.value;
  if (!hit) return;
  emit('change', points.value.filter(point => point.source_smp !== hit.source_smp));
}
</script>

<template>
  <section class="stage-gain" :aria-label="t('studio.clipGain.sectionAria')">
    <strong>{{ t('studio.clipGain.title') }} <small class="muted">{{ t('studio.clipGain.subtitle') }}</small></strong>
    <div
      ref="curveHost"
      class="stage-gain-curve-wrap"
      role="group"
      :aria-label="t('studio.clipGain.curveAria')"
      @click="seekOnCurve"
      @dblclick="addPointOnDblClick"
    >
      <svg viewBox="0 0 240 52" preserveAspectRatio="none" class="stage-gain-curve" aria-hidden="true">
        <path d="M2 26 H238" class="gain-unity" />
        <polyline :points="polyline" class="gain-line" />
        <line v-if="inside" :x1="x(at)" :x2="x(at)" y1="1" y2="51" class="gain-cursor" />
      </svg>
      <button
        v-for="point in visible"
        :key="point.source_smp"
        type="button"
        class="gain-dot"
        :class="{ active: nearbyPoint?.source_smp === point.source_smp }"
        :style="{ left: xPct(point.source_smp), top: yPct(point.gain) }"
        :aria-label="t('studio.clipGain.dotAria', { sec: ((point.source_smp - clip.sourceStartSmp) / SAMPLE_RATE_HZ).toFixed(2), pct: Math.round(point.gain * 100) })"
        :title="t('studio.clipGain.dotTitle', { sec: ((point.source_smp - clip.sourceStartSmp) / SAMPLE_RATE_HZ).toFixed(2), pct: Math.round(point.gain * 100) })"
        @click.stop="seek(point.source_smp)"
        @pointerdown="startDragPoint(point, $event)"
      />
    </div>
    <div class="stage-gain-controls">
      <label>
        <input v-model.number="percent" type="number" class="inp mono" :aria-label="t('studio.clipGain.gainAria')"
          min="0" max="200" step="1" :disabled="!inside" @keydown.enter.prevent="write" />%
      </label>
      <button type="button" class="btn xs" :disabled="!inside || !validPercent" @click="write">
        {{ exact ? t('studio.clipGain.updateKf') : t('studio.clipGain.addKf') }}
      </button>
      <button v-if="exact && inside" type="button" class="btn xs" @click="removeNearby">{{ t('studio.clipGain.delete') }}</button>
    </div>
    <small v-if="!inside" class="muted">{{ t('studio.clipGain.movePlayheadHint') }}</small>
    <div v-if="visible.length" class="stage-gain-points">
      <button v-for="point in visible" :key="point.source_smp" type="button" class="btn xs mono"
        :class="{ active: nearbyPoint?.source_smp === point.source_smp }" @click="seek(point.source_smp)">
        {{ ((point.source_smp - clip.sourceStartSmp) / SAMPLE_RATE_HZ).toFixed(3) }} s · {{ Math.round(point.gain * 100) }}%
      </button>
    </div>
  </section>
</template>

<style scoped>
.stage-gain { display:grid; gap:5px; min-width:0; margin-block:6px 8px; }
.stage-gain strong small { font-weight:400; font-size:0.833333rem; }
.stage-gain-curve-wrap { position:relative; width:100%; height:52px; background:var(--app); border:1px solid var(--border); border-radius:var(--r-ctrl); cursor:crosshair; overflow:visible; }
.stage-gain-curve { display:block; width:100%; height:100%; pointer-events:none; }
.gain-unity, .gain-line, .gain-cursor { fill:none; vector-effect:non-scaling-stroke; }
.gain-unity { stroke:var(--border); stroke-dasharray:3 3; }
.gain-line { stroke:var(--accent); stroke-width:1.5; }
.gain-cursor { stroke:var(--muted); }
.gain-dot {
  position:absolute;
  width:9px;
  height:9px;
  padding:0;
  border-radius:var(--r-pill);
  border:1.5px solid var(--panel);
  background:var(--accent);
  transform:translate(-50%, -50%);
  cursor:grab;
  box-shadow:var(--ctrl-shadow);
}
.gain-dot.active { width:11px; height:11px; background:var(--warning); }
.stage-gain-controls, .stage-gain-points { display:flex; align-items:center; flex-wrap:wrap; gap:4px 6px; }
.stage-gain-controls input { width:4.5em; margin-right:3px; }
.stage-gain-points { max-height:75px; overflow:auto; }
</style>
