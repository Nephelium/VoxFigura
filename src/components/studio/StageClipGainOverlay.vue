<script setup lang="ts">
import { computed } from 'vue';
import { stageGainAt, visibleStageGainPoints, type StageGainPoint } from './stage-gain';

const props = defineProps<{
  points?: readonly StageGainPoint[];
  sourceStartSmp: number;
  durationSmp: number;
}>();

const polyline = computed(() => {
  const list = props.points;
  if (!list?.length || props.durationSmp <= 0) return '';
  const sourceEnd = props.sourceStartSmp + props.durationSmp;
  const visible = visibleStageGainPoints(list, props.sourceStartSmp, sourceEnd);
  const toX = (smp: number) => (((smp - props.sourceStartSmp) / props.durationSmp) * 100).toFixed(2);
  const toY = (gain: number) => (100 - Math.max(0, Math.min(2, gain)) * 50).toFixed(2);
  return [
    { source_smp: props.sourceStartSmp, gain: stageGainAt(list, props.sourceStartSmp) },
    ...visible,
    { source_smp: sourceEnd, gain: stageGainAt(list, sourceEnd) },
  ].map(pt => `${toX(pt.source_smp)},${toY(pt.gain)}`).join(' ');
});
</script>

<template>
  <svg
    v-if="polyline"
    class="clip-gain-overlay"
    viewBox="0 0 100 100"
    preserveAspectRatio="none"
    aria-hidden="true"
  >
    <line x1="0" y1="50" x2="100" y2="50" class="clip-gain-unity" />
    <polyline :points="polyline" class="clip-gain-path" />
  </svg>
</template>

<style scoped>
.clip-gain-overlay {
  position: absolute;
  inset: 2px 0;
  width: 100%;
  height: calc(100% - 4px);
  pointer-events: none;
  opacity: 0.72;
}
.clip-gain-unity {
  fill: none;
  stroke: var(--border);
  stroke-width: 1;
  stroke-dasharray: 3 3;
  vector-effect: non-scaling-stroke;
}
.clip-gain-path {
  fill: none;
  stroke: var(--warning);
  stroke-width: 1.5;
  vector-effect: non-scaling-stroke;
}
</style>
