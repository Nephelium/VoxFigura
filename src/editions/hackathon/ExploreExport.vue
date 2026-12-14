<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import { useWorkbenchStore } from '@/stores/workbench';
import type { PtbPoseSnapshot } from '@/components/research/ptb-physics-charts';
import IconSvg from '@/components/common/IconSvg.vue';
import { parseMetricsFromSnapshot, rasterReference } from '@/components/phonetic-card/card-renderer';
import { samplePair } from '@/components/phonetic-card/samples';
import * as session from './session';
import { buildAutoLayoutTree } from '@/components/phonetic-card/card/layout-tree';
import { formattedZhihuSignature } from './card/author-profile';
import { composeCardToCanvas } from '@/components/phonetic-card/card/card-composer';
import { DEFAULT_JD2_VOWEL_REFS } from '@/components/phonetic-card/card/vowel-ref-data';

const wb = useWorkbenchStore();
const thumbCanvas = ref<HTMLCanvasElement | null>(null);
const collapsed = ref(false);
let timer = 0;
let painting = false;
let pending = false;
let disposed = false;
let deactivated = false;

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.round(a)) || 1;
  let y = Math.abs(Math.round(b)) || 1;
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

const cardRatioLabel = computed(() => {
  const w = Math.max(1, Math.round(session.exploreCardWidth.value || 1080));
  const h = Math.max(1, Math.round(session.exploreCardHeight.value || 1080));
  const d = gcdInt(w, h);
  return `${Math.round(w / d)}:${Math.round(h / d)}`;
});

function scheduleThumb(): void {
  if (collapsed.value || deactivated) return;
  pending = true;
  if (painting || timer || disposed || session.cardStudioOpen.value) return;
  timer = window.setTimeout(() => {
    timer = 0;
    if (disposed || deactivated || session.cardStudioOpen.value) return;
    void paintThumb();
  }, 150);
}

async function paintThumb(): Promise<void> {
  const dest = thumbCanvas.value;
  if (!dest || disposed || deactivated || collapsed.value || session.cardStudioOpen.value) return;
  pending = false;
  painting = true;
  try {
    const compare = session.exploreMode.value === 'compare';
    const cardW = Math.max(360, session.exploreCardWidth.value || 1080);
    const cardH = Math.max(360, session.exploreCardHeight.value || 1080);
    const thumbScale = Math.min(480 / cardW, 360 / cardH);
    const w = Math.max(180, Math.round(cardW * thumbScale));
    const h = Math.max(180, Math.round(cardH * thumbScale));
    const pair = samplePair(session.exploreActiveCaseId.value);
    const [refA, refB] = !session.exploreUsesSourcePose.value
      ? await Promise.all([
          rasterReference(pair.a, 0, false),
          compare && !session.exploreContrastAudio.value ? rasterReference(pair.b, 0, false) : Promise.resolve(null),
        ])
      : [null, null];
    if (disposed || collapsed.value) return;

    const paramsA = compare ? session.exploreComparePoseA.value : wb.currentTractParams.value;
    const paramsB = session.exploreComparePoseB.value;
    const stateA = compare ? session.exploreCompareStateA.value : wb.currentTractState.value;
    const stateB = session.exploreCompareStateB.value;

    const tree = buildAutoLayoutTree(['tract-profile', 'cross-lip', 'transfer-fn', 'vowel-space'], w / h, 1);
    composeCardToCanvas({
      canvas: dest,
      canvasWidth: w,
      canvasHeight: h,
      layoutTree: tree,
      design: {
        colorPreset: 'site',
        skinChoice: 'follow-site',
        font: 'noto-sans',
        tractView: 'sagittal',
        tractZoom: 1,
        showFullHead: false,
        showOrientationCompass: false,
        showVowelReferenceCloud: true,
        showReconGlottis: true,
        crossLipDirection: 'auto',
        glottisDirection: 'auto',
        synthTracks: {
          syllables: true,
          phones: true,
          phonation: true,
          f0: true,
          pressure: true,
          waveform: false,
        },
        showHeader: false,
        showTechFootnote: false,
        titleScale: 1,
        textScale: 1,
        offsetA: { x: 0, y: 0 },
        offsetB: { x: 0, y: 0 },
      },
      compare,
      title: '',
      ipaHeader: session.exploreIpaLabel.value,
      activeSymbol: session.exploreIpaLabel.value,
      vowelSymbolA: session.exploreIpaLabel.value,
      vowelSymbolB: session.exploreCompareIpaB.value,
      labelA: session.exploreWordLabel.value,
      ipaA: session.exploreIpaLabel.value,
      labelB: session.exploreCompareLabelB.value,
      ipaB: session.exploreCompareIpaB.value,
      authorSignature: formattedZhihuSignature.value,
      geometryNote: 'VTL 2.4',
      metricsA: parseMetricsFromSnapshot(stateA, paramsA),
      metricsB: compare ? parseMetricsFromSnapshot(stateB, paramsB) : null,
      paramsA,
      paramsB,
      extrasA: compare ? session.exploreCompareExtrasA.value : wb.currentTractExtras.value,
      glottis: wb.currentGlottisParams.value,
      snapshotA: (stateA as PtbPoseSnapshot | null) ?? null,
      vtlImageA: refA,
      vtlImageB: refB,
      vowelRefs: DEFAULT_JD2_VOWEL_REFS,
      project: wb.project.value,
      activeClipId: wb.activeClipId.value,
      activeVoiceId: wb.activeVoiceId.value,
      animated: false,
      clipProgress01: 0,
      time_s: 0,
      trailPoints: [],
    });
  } finally {
    painting = false;
    if (pending && !disposed && !collapsed.value && !deactivated) scheduleThumb();
  }
}

function toggleCollapsed(): void {
  collapsed.value = !collapsed.value;
  if (!collapsed.value) scheduleThumb();
}

watch(
  [
    collapsed,
    session.exploreSourceAudio,
    session.exploreContrastAudio,
    session.exploreUsesSourcePose,
    session.cardStudioOpen,
    () => session.exploreMode.value,
    () => session.exploreCardWidth.value,
    () => session.exploreCardHeight.value,
    () => session.exploreActiveCaseId.value,
    () => session.exploreWordLabel.value,
    () => session.exploreIpaLabel.value,
    () => session.exploreCompareStateA.value,
    () => session.exploreCompareStateB.value,
    wb.currentTractParams,
    wb.currentTractState,
    wb.resolvedColorMode,
    wb.paletteId,
    wb.customAccentHex,
    wb.surfaceStyle,
    formattedZhihuSignature,
  ],
  scheduleThumb,
);

onMounted(() => {
  deactivated = false;
  scheduleThumb();
});
onActivated(() => {
  deactivated = false;
  scheduleThumb();
});
onDeactivated(() => {
  deactivated = true;
  if (timer) {
    window.clearTimeout(timer);
    timer = 0;
  }
});
onBeforeUnmount(() => {
  disposed = true;
  deactivated = true;
  window.clearTimeout(timer);
});
</script>

<template>
  <div class="inline-card-box" :class="{ 'is-collapsed': collapsed }">
    <button
      v-if="!collapsed"
      type="button"
      class="entry-thumb-wrap"
      aria-label="打开发音卡排版与导出工坊"
      @click="session.openCardStudio('explore')"
    >
      <canvas ref="thumbCanvas" aria-hidden="true" />
    </button>
    <small
      v-if="!collapsed && !session.exploreUsesSourcePose.value && !session.exploreContrastAudio.value"
      class="muted entry-hint"
    >
      点击定制当前主题发音卡，或试听文中音标实时更新。
    </small>
    <div class="entry-cta-row">
      <button
        type="button"
        class="btn sm entry-open-action"
        aria-label="打开发音卡排版与导出工坊"
        @click="session.openCardStudio('explore')"
      >
        <IconSvg name="grid" :size="12" />
        <span class="entry-open-label">定制并导出发音卡</span>
        <span class="mono muted entry-badge">{{ cardRatioLabel }}</span>
      </button>
      <button
        type="button"
        class="btn sm icon-only"
        :title="collapsed ? '展开卡片预览' : '收起卡片预览，释放对话空间'"
        :aria-label="collapsed ? '展开卡片预览' : '收起卡片预览'"
        @click="toggleCollapsed"
      >
        <IconSvg :name="collapsed ? 'chevron-down' : 'chevron-up'" :size="11" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.inline-card-box {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 5px;
  width: 100%;
  height: min(calc(56.25cqw + 46px), 28cqh);
  min-height: 118px;
  padding: 7px 8px;
  color: var(--text);
  background: var(--ctrl-bg);
  border: var(--border-w) solid var(--panel-border);
  border-radius: var(--r-panel);
  transition: border-color var(--dur-fast) ease, background-color var(--dur-fast) ease;
}

.inline-card-box.is-collapsed {
  height: auto;
  min-height: 0;
  padding: 5px 6px;
}

.inline-card-box:hover {
  border-color: var(--accent);
}

.entry-thumb-wrap {
  flex: 1;
  min-height: 0;
  width: 100%;
  padding: 4px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--app) 80%, transparent);
  border: 1px solid color-mix(in srgb, var(--panel-border) 70%, transparent);
  cursor: pointer;
}

.entry-thumb-wrap canvas {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  border-radius: var(--r-ctrl);
}

.entry-hint {
  font-size: 0.775rem;
  line-height: 1.3;
}

.entry-cta-row {
  display: flex;
  flex: none;
  align-items: center;
  gap: 5px;
}

.entry-open-action {
  flex: 1;
  min-width: 0;
  justify-content: space-between;
}

.entry-open-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.entry-badge {
  font-size: 0.75rem;
  padding: 0 5px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
}
</style>
