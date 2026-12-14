<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import { resolveCardTheme, type CardColorPresetId } from '@/components/phonetic-card/card/card-themes';

type LayoutPresetId = 'hero-two' | 'quad' | 'paper-blank';
type ExportFormatId = 'png' | 'mp4' | 'gif';
type ContourDict = Record<string, Array<[number, number]>>;

interface PrewarmFrame {
  t_s: number;
  contours?: ContourDict;
  resonances_hz?: number[];
}

const baseUrl = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');

const layoutPreset = ref<LayoutPresetId>('hero-two');
const colorPreset = ref<CardColorPresetId>('site');
const exportFormat = ref<ExportFormatId>('png');
const exportViewMode = ref(false);
const blankSlot3 = ref(false);
const playing = ref(false);
const progress = ref(0.38);
const frames = ref<PrewarmFrame[]>([]);

let audioEl: HTMLAudioElement | null = null;
let rafId = 0;

const COLOR_BUTTONS: ReadonlyArray<{ id: CardColorPresetId; label: string }> = [
  { id: 'site', label: '随当前网站' },
  { id: 'mono-light', label: '极简白底黑墨' },
  { id: 'paper', label: '校样宣纸' },
  { id: 'blueprint', label: '精密蓝晒' },
];

const FORMAT_HINT: Record<ExportFormatId, { title: string; tip: string; action: string }> = {
  png: {
    title: 'PNG 静态高清卡',
    tip: '纯浏览器瞬间生成，拖动下方进度条定格最清晰的舌位瞬间；可点「复制图片」直接粘进 Word / PPT。',
    action: '复制图片 / 导出 PNG',
  },
  mp4: {
    title: 'MP4 有声动态卡（最长 15 秒）',
    tip: '带同步人声音轨（48 kHz），支持 24 / 30 fps；先点「实机样片预览」，满意后一键保存免重编。',
    action: '实机样片预览 → 导出 MP4',
  },
  gif: {
    title: 'GIF 循环动图（无声 · 最长 15 秒）',
    tip: '自动循环播放无需点击，适合嵌在课件、笔记或网页里展示舌位动态；可选 12 / 15 / 20 fps 控制体积。',
    action: '实机样片预览 → 导出 GIF',
  },
};

const resolvedTheme = computed(() => resolveCardTheme(colorPreset.value, 'follow-site'));

const cardStyle = computed(() => {
  const t = resolvedTheme.value;
  return {
    background: t.cardSurface,
    color: t.text,
    borderColor: t.border,
  };
});

const cellStyle = computed(() => {
  const t = resolvedTheme.value;
  return {
    background: t.moduleSurface,
    borderColor: t.border,
    color: t.text,
  };
});

const currentFrame = computed(() => {
  if (!frames.value.length) return null;
  const idx = Math.max(0, Math.min(frames.value.length - 1, Math.round(progress.value * (frames.value.length - 1))));
  return frames.value[idx] ?? null;
});

function contourPath(contours: ContourDict | undefined, key: string, close = false): string {
  const pts = contours?.[key];
  if (!pts || pts.length < 2) return '';
  const d = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(2)},${(-y).toFixed(2)}`).join(' ');
  return close ? `${d} Z` : d;
}

function selectLayout(id: LayoutPresetId): void {
  layoutPreset.value = id;
  blankSlot3.value = id === 'paper-blank';
}

function stopPlayback(): void {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  if (audioEl) {
    audioEl.pause();
    audioEl = null;
  }
  playing.value = false;
}

function togglePlay(): void {
  if (playing.value) {
    stopPlayback();
    return;
  }
  const el = new Audio(`${baseUrl}prewarm/suan_mandarin.mp3`);
  audioEl = el;
  playing.value = true;
  const tick = () => {
    if (!audioEl || !playing.value) return;
    const dur = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : 0.66;
    progress.value = Math.max(0, Math.min(1, audioEl.currentTime / dur));
    rafId = requestAnimationFrame(tick);
  };
  el.onended = () => {
    stopPlayback();
    progress.value = 1;
  };
  void el.play().then(() => {
    rafId = requestAnimationFrame(tick);
  }).catch(() => {
    stopPlayback();
  });
}

function onScrub(ev: Event): void {
  progress.value = Number((ev.target as HTMLInputElement).value);
}

onMounted(() => {
  void fetch(`${baseUrl}prewarm/suan_mandarin.json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((data: { geometry_frames?: PrewarmFrame[] } | null) => {
      if (data?.geometry_frames?.length) {
        frames.value = data.geometry_frames;
      }
    })
    .catch(() => {});
});

onBeforeUnmount(() => {
  stopPlayback();
});
</script>

<template>
  <section class="gcs-shell">
    <div class="gcs-head">
      <div class="gcs-head-left">
        <IconSvg name="layout" :size="15" />
        <strong>动手试试：迷你发音卡排版与导出体验台</strong>
        <span class="tree-tag">零引擎 · 即点即看</span>
      </div>
      <button
        type="button"
        class="btn xs"
        :class="{ active: exportViewMode }"
        @click="exportViewMode = !exportViewMode"
      >
        <IconSvg name="eye" :size="12" />
        <span>{{ exportViewMode ? '当前：导出成片效果（虚线已隐去）' : '切到导出态看看留白效果' }}</span>
      </button>
    </div>

    <div class="gcs-controls">
      <div class="gcs-ctrl-row">
        <span class="muted">1. 换版面结构</span>
        <div class="seg control-seg">
          <button type="button" :class="{ active: layoutPreset === 'hero-two' }" @click="selectLayout('hero-two')">左一右二科普卡</button>
          <button type="button" :class="{ active: layoutPreset === 'quad' }" @click="selectLayout('quad')">声道四联卡</button>
          <button type="button" :class="{ active: layoutPreset === 'paper-blank' }" @click="selectLayout('paper-blank')">带留白论文卡</button>
        </div>
      </div>

      <div class="gcs-ctrl-row">
        <span class="muted">2. 换卡片配色</span>
        <div class="seg control-seg">
          <button
            v-for="c in COLOR_BUTTONS"
            :key="c.id"
            type="button"
            :class="{ active: colorPreset === c.id }"
            @click="colorPreset = c.id"
          >{{ c.label }}</button>
        </div>
      </div>

      <div class="gcs-ctrl-row">
        <span class="muted">3. 选导出格式</span>
        <div class="seg control-seg">
          <button type="button" :class="{ active: exportFormat === 'png' }" @click="exportFormat = 'png'">PNG 静态卡</button>
          <button type="button" :class="{ active: exportFormat === 'mp4' }" @click="exportFormat = 'mp4'">MP4 有声视频</button>
          <button type="button" :class="{ active: exportFormat === 'gif' }" @click="exportFormat = 'gif'">GIF 循环动图</button>
        </div>
      </div>
    </div>

    <div class="gcs-stage-row">
      <!-- Simulated Card Preview -->
      <div class="gcs-card-preview" :style="cardStyle">
        <div class="gcs-card-title" :style="{ borderColor: resolvedTheme.border }">
          <strong>普通话「算」<span class="ipa">[swan⁵¹]</span></strong>
          <span class="mono" :style="{ color: resolvedTheme.muted }">1080 × 1080</span>
        </div>

        <div class="gcs-card-grid" :class="`is-${layoutPreset}`">
          <!-- Main Vocal Tract Slot -->
          <div class="gcs-slot is-hero" :style="cellStyle">
            <span class="gcs-slot-lbl" :style="{ color: resolvedTheme.muted }">声道剖面（拖动进度条选帧）</span>
            <svg v-if="currentFrame?.contours" class="gcs-svg" viewBox="-4.2 -2.4 12.0 10.6" aria-hidden="true">
              <path :d="contourPath(currentFrame.contours, 'upper_cover')" fill="none" :stroke="resolvedTheme.muted" stroke-width="0.16" />
              <path :d="contourPath(currentFrame.contours, 'lower_cover')" fill="none" :stroke="resolvedTheme.muted" stroke-width="0.16" />
              <path :d="contourPath(currentFrame.contours, 'upper_lip')" fill="none" :stroke="resolvedTheme.secondaryInk" stroke-width="0.2" />
              <path :d="contourPath(currentFrame.contours, 'lower_lip')" fill="none" :stroke="resolvedTheme.secondaryInk" stroke-width="0.2" />
              <path :d="contourPath(currentFrame.contours, 'tongue')" fill="none" :stroke="resolvedTheme.primaryInk" stroke-width="0.26" />
            </svg>
          </div>

          <!-- Slot 2: Transfer Function Mock -->
          <div class="gcs-slot" :style="cellStyle">
            <span class="gcs-slot-lbl" :style="{ color: resolvedTheme.muted }">共振峰 H(f)</span>
            <svg class="gcs-mini-curve" viewBox="0 0 120 46" aria-hidden="true">
              <path
                d="M 4 38 Q 22 6 34 30 T 68 12 T 102 28 L 116 36"
                fill="none"
                :stroke="resolvedTheme.primaryInk"
                stroke-width="2"
              />
            </svg>
          </div>

          <!-- Slot 3: Clickable Empty / Module Toggle -->
          <button
            type="button"
            class="gcs-slot gcs-slot-toggle"
            :class="{ 'is-empty': blankSlot3, 'is-export-hidden': blankSlot3 && exportViewMode }"
            :style="blankSlot3 ? { borderColor: exportViewMode ? 'transparent' : resolvedTheme.border, color: resolvedTheme.muted } : cellStyle"
            title="点击切换「留白空槽 / 放入模块」"
            @click="blankSlot3 = !blankSlot3"
          >
            <template v-if="blankSlot3">
              <span v-if="!exportViewMode" class="gcs-empty-txt">留白空槽（点我放回模块）</span>
            </template>
            <template v-else>
              <span class="gcs-slot-lbl" :style="{ color: resolvedTheme.muted }">元音图 F1–F2（点我改为留白）</span>
              <svg class="gcs-mini-curve" viewBox="0 0 120 46" aria-hidden="true">
                <polygon points="14,10 106,10 86,38 36,38" fill="none" :stroke="resolvedTheme.border" stroke-width="1.2" />
                <circle cx="58" cy="24" r="4" :fill="resolvedTheme.primaryInk" />
                <circle cx="76" cy="28" r="3" :fill="resolvedTheme.secondaryInk" />
              </svg>
            </template>
          </button>

          <!-- Slot 4 (quad only) -->
          <div v-if="layoutPreset === 'quad'" class="gcs-slot" :style="cellStyle">
            <span class="gcs-slot-lbl" :style="{ color: resolvedTheme.muted }">语音合成时间轴</span>
            <div class="gcs-mini-bars">
              <span :style="{ background: resolvedTheme.primaryInk }" />
              <span :style="{ background: resolvedTheme.secondaryInk }" />
              <span :style="{ background: resolvedTheme.primaryInk }" />
            </div>
          </div>
        </div>
      </div>

      <!-- Format Advice & Audio Scrub -->
      <div class="gcs-side-info">
        <div class="gcs-format-card">
          <strong>{{ FORMAT_HINT[exportFormat].title }}</strong>
          <p>{{ FORMAT_HINT[exportFormat].tip }}</p>
          <span class="tree-tag mono">对应操作：{{ FORMAT_HINT[exportFormat].action }}</span>
        </div>

        <div class="gcs-play-card">
          <div class="gcs-play-top">
            <button type="button" class="btn xs primary" @click="togglePlay">
              <IconSvg :name="playing ? 'stop' : 'play'" :size="12" />
              <span>{{ playing ? '停止声音预览' : (exportFormat === 'png' ? '播音听效果' : '试听动态声音卡') }}</span>
            </button>
            <span class="mono muted">{{ Math.round(progress * 100) }}%</span>
          </div>
          <input
            type="range"
            class="gcs-range"
            min="0"
            max="1"
            step="0.01"
            :value="progress"
            :style="{ '--fill': `${Math.round(progress * 100)}%` }"
            aria-label="卡片预览选帧进度"
            @input="onScrub"
          />
          <span class="muted gcs-tip">
            小互动：直接点击卡片右下格，体会「保留留白空槽」和切到「导出成片效果」后虚线消失的感觉。
          </span>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.gcs-shell {
  padding: 13px 15px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--selected) 20%, var(--panel));
  box-shadow: var(--shadow-panel);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.gcs-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.gcs-head-left {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.gcs-controls {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.gcs-ctrl-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  font-size: var(--guide-fs-meta);
}

.gcs-stage-row {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(240px, 0.9fr);
  gap: 12px;
  align-items: stretch;
}

@media (max-width: 820px) {
  .gcs-stage-row {
    grid-template-columns: minmax(0, 1fr);
  }
}

.gcs-card-preview {
  padding: 10px;
  border-radius: var(--r-panel);
  border: 1px solid var(--panel-border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.gcs-card-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--panel-border);
  font-size: var(--guide-fs-text);
}

.gcs-card-grid {
  display: grid;
  gap: 7px;
  flex: 1;
}

.gcs-card-grid.is-hero-two,
.gcs-card-grid.is-paper-blank {
  grid-template-columns: 1.2fr 1fr;
  grid-template-rows: 1fr 1fr;
}

.gcs-card-grid.is-hero-two .is-hero,
.gcs-card-grid.is-paper-blank .is-hero {
  grid-row: 1 / span 2;
}

.gcs-card-grid.is-quad {
  grid-template-columns: 1fr 1fr;
  grid-template-rows: 1fr 1fr;
}

.gcs-slot {
  padding: 7px 8px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 76px;
}

.gcs-slot-toggle {
  text-align: left;
  cursor: pointer;
  transition: transform var(--dur-fast) var(--ease-out-expo), border-color var(--dur-fast) var(--ease-out-expo);
}

.gcs-slot-toggle:hover {
  transform: translateY(-1px);
  border-color: var(--accent);
}

.gcs-slot-toggle.is-empty {
  background: transparent;
  border-style: dashed;
  align-items: center;
  justify-content: center;
}

.gcs-slot-toggle.is-export-hidden {
  border-color: transparent;
}

.gcs-slot-lbl {
  font-size: var(--guide-fs-meta);
}

.gcs-empty-txt {
  font-size: var(--guide-fs-meta);
  text-align: center;
}

.gcs-svg {
  width: 100%;
  height: 118px;
  display: block;
}

.gcs-mini-curve {
  width: 100%;
  height: 46px;
  display: block;
}

.gcs-mini-bars {
  display: flex;
  gap: 5px;
  align-items: center;
  margin-top: auto;
  height: 22px;
}

.gcs-mini-bars span {
  flex: 1;
  height: 10px;
  border-radius: var(--r-ctrl);
  opacity: 0.78;
}

.gcs-side-info {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.gcs-format-card,
.gcs-play-card {
  padding: 10px 12px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: var(--panel);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.gcs-format-card p {
  margin: 0;
  font-size: var(--guide-fs-text);
  line-height: 1.55;
  color: var(--guide-ink-body);
}

.gcs-play-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.gcs-range {
  width: 100%;
  accent-color: var(--accent);
}

.gcs-tip {
  font-size: var(--guide-fs-meta);
  line-height: 1.5;
}
</style>
