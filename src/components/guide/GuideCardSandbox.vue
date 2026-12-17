<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import { resolveCardTheme, type CardColorPresetId } from '@/components/phonetic-card/card/card-themes';
import { useI18n } from '@/i18n';

type LayoutPresetId = 'hero-two' | 'quad' | 'paper-blank';
type ExportFormatId = 'png' | 'mp4' | 'gif';
type ContourDict = Record<string, Array<[number, number]>>;

interface PrewarmFrame {
  t_s: number;
  contours?: ContourDict;
  resonances_hz?: number[];
}

const { t } = useI18n();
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

const colorButtons = computed<ReadonlyArray<{ id: CardColorPresetId; label: string }>>(() => [
  { id: 'site', label: t('gui.cs.c.site') },
  { id: 'mono-light', label: t('gui.cs.c.monoLight') },
  { id: 'paper', label: t('gui.cs.c.paper') },
  { id: 'blueprint', label: t('gui.cs.c.blueprint') },
]);

const formatHint = computed<Record<ExportFormatId, { title: string; tip: string; action: string }>>(() => ({
  png: {
    title: t('gui.cs.f.png.t'),
    tip: t('gui.cs.f.png.tip'),
    action: t('gui.cs.f.png.act'),
  },
  mp4: {
    title: t('gui.cs.f.mp4.t'),
    tip: t('gui.cs.f.mp4.tip'),
    action: t('gui.cs.f.mp4.act'),
  },
  gif: {
    title: t('gui.cs.f.gif.t'),
    tip: t('gui.cs.f.gif.tip'),
    action: t('gui.cs.f.gif.act'),
  },
}));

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
        <strong>{{ t('gui.cs.head') }}</strong>
        <span class="tree-tag">{{ t('gui.cs.tag') }}</span>
      </div>
      <button
        type="button"
        class="btn xs"
        :class="{ active: exportViewMode }"
        @click="exportViewMode = !exportViewMode"
      >
        <IconSvg name="eye" :size="12" />
        <span>{{ exportViewMode ? t('gui.cs.expOn') : t('gui.cs.expOff') }}</span>
      </button>
    </div>

    <div class="gcs-controls">
      <div class="gcs-ctrl-row">
        <span class="muted">{{ t('gui.cs.s1') }}</span>
        <div class="seg control-seg">
          <button type="button" :class="{ active: layoutPreset === 'hero-two' }" @click="selectLayout('hero-two')">{{ t('gui.cs.l.hero') }}</button>
          <button type="button" :class="{ active: layoutPreset === 'quad' }" @click="selectLayout('quad')">{{ t('gui.cs.l.quad') }}</button>
          <button type="button" :class="{ active: layoutPreset === 'paper-blank' }" @click="selectLayout('paper-blank')">{{ t('gui.cs.l.blank') }}</button>
        </div>
      </div>

      <div class="gcs-ctrl-row">
        <span class="muted">{{ t('gui.cs.s2') }}</span>
        <div class="seg control-seg">
          <button
            v-for="c in colorButtons"
            :key="c.id"
            type="button"
            :class="{ active: colorPreset === c.id }"
            @click="colorPreset = c.id"
          >{{ c.label }}</button>
        </div>
      </div>

      <div class="gcs-ctrl-row">
        <span class="muted">{{ t('gui.cs.s3') }}</span>
        <div class="seg control-seg">
          <button type="button" :class="{ active: exportFormat === 'png' }" @click="exportFormat = 'png'">{{ t('gui.cs.fmt.png') }}</button>
          <button type="button" :class="{ active: exportFormat === 'mp4' }" @click="exportFormat = 'mp4'">{{ t('gui.cs.fmt.mp4') }}</button>
          <button type="button" :class="{ active: exportFormat === 'gif' }" @click="exportFormat = 'gif'">{{ t('gui.cs.fmt.gif') }}</button>
        </div>
      </div>
    </div>

    <div class="gcs-stage-row">
      <!-- Simulated Card Preview -->
      <div class="gcs-card-preview" :style="cardStyle">
        <div class="gcs-card-title" :style="{ borderColor: resolvedTheme.border }">
          <strong>{{ t('example.gui.cs.cardTitle') }}<span class="ipa">[swan⁵¹]</span></strong>
          <span class="mono" :style="{ color: resolvedTheme.muted }">1080 × 1080</span>
        </div>

        <div class="gcs-card-grid" :class="`is-${layoutPreset}`">
          <!-- Main Vocal Tract Slot -->
          <div class="gcs-slot is-hero" :style="cellStyle">
            <span class="gcs-slot-lbl" :style="{ color: resolvedTheme.muted }">{{ t('gui.cs.slot1') }}</span>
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
            <span class="gcs-slot-lbl" :style="{ color: resolvedTheme.muted }">{{ t('gui.cs.slot2') }}</span>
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
            :title="t('gui.cs.slot3Title')"
            @click="blankSlot3 = !blankSlot3"
          >
            <template v-if="blankSlot3">
              <span v-if="!exportViewMode" class="gcs-empty-txt">{{ t('gui.cs.slot3Empty') }}</span>
            </template>
            <template v-else>
              <span class="gcs-slot-lbl" :style="{ color: resolvedTheme.muted }">{{ t('gui.cs.slot3Full') }}</span>
              <svg class="gcs-mini-curve" viewBox="0 0 120 46" aria-hidden="true">
                <polygon points="14,10 106,10 86,38 36,38" fill="none" :stroke="resolvedTheme.border" stroke-width="1.2" />
                <circle cx="58" cy="24" r="4" :fill="resolvedTheme.primaryInk" />
                <circle cx="76" cy="28" r="3" :fill="resolvedTheme.secondaryInk" />
              </svg>
            </template>
          </button>

          <!-- Slot 4 (quad only) -->
          <div v-if="layoutPreset === 'quad'" class="gcs-slot" :style="cellStyle">
            <span class="gcs-slot-lbl" :style="{ color: resolvedTheme.muted }">{{ t('gui.cs.slot4') }}</span>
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
          <strong>{{ formatHint[exportFormat].title }}</strong>
          <p>{{ formatHint[exportFormat].tip }}</p>
          <span class="tree-tag mono">{{ t('gui.cs.actionLbl', { action: formatHint[exportFormat].action }) }}</span>
        </div>

        <div class="gcs-play-card">
          <div class="gcs-play-top">
            <button type="button" class="btn xs primary" @click="togglePlay">
              <IconSvg :name="playing ? 'stop' : 'play'" :size="12" />
              <span>{{ playing ? t('gui.cs.stopPlay') : (exportFormat === 'png' ? t('gui.cs.playPng') : t('gui.cs.playDyn')) }}</span>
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
            :aria-label="t('gui.cs.scrubAria')"
            @input="onScrub"
          />
          <span class="muted gcs-tip">
            {{ t('gui.cs.tip') }}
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
