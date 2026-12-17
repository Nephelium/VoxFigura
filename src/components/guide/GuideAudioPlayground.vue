<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import type { GuideAudioSampleGroup, GuideQuickAudioClip } from '@/data/guide-types';
import { useI18n } from '@/i18n';

type ContourDict = Record<string, Array<[number, number]>>;

interface PrewarmFrame {
  t_s: number;
  contours?: ContourDict;
  resonances_hz?: number[];
  f0_hz?: number;
  oral_min_area_cm2?: number;
}

interface PrewarmPayload {
  duration_s?: number;
  geometry_frames?: PrewarmFrame[];
}

const props = defineProps<{
  group: GuideAudioSampleGroup;
}>();

const { t } = useI18n();
const baseUrl = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');

const activeClipId = ref<string>(props.group.clips[0]?.id ?? '');
const playingId = ref<string | null>(null);
const alternating = ref(false);
const slowMode = ref(false);
const progress = ref(0.35);
const currentSec = ref(0);
const clipDuration = ref(1);
const loadErr = ref<string | null>(null);

const framesCache = new Map<string, PrewarmPayload>();
const mainFrames = ref<PrewarmFrame[]>([]);
const compareFrames = ref<PrewarmFrame[]>([]);
const mainDurationSec = ref(0);
const compareDurationSec = ref(0);

let audioEl: HTMLAudioElement | null = null;
let rafId = 0;
let altTimer = 0;
let altQueue: GuideQuickAudioClip[] = [];

const activeClip = computed<GuideQuickAudioClip | undefined>(
  () => props.group.clips.find((c) => c.id === activeClipId.value) ?? props.group.clips[0],
);

const hasTractVisual = computed(
  () => mainFrames.value.length > 0 || Boolean(activeClip.value?.tractJson),
);

function assetUrl(relPath: string): string {
  return `${baseUrl}${relPath.replace(/^\/+/, '')}`;
}

async function fetchTractPayload(relPath: string): Promise<PrewarmPayload | null> {
  if (framesCache.has(relPath)) {
    return framesCache.get(relPath) ?? null;
  }
  try {
    const res = await fetch(assetUrl(relPath));
    if (!res.ok) return null;
    const data = (await res.json()) as PrewarmPayload;
    framesCache.set(relPath, data);
    return data;
  } catch {
    return null;
  }
}

async function syncClipTracts(clip: GuideQuickAudioClip | undefined): Promise<void> {
  if (playingId.value === null) {
    progress.value = 0.45;
  }
  if (!clip?.tractJson) {
    mainFrames.value = [];
    compareFrames.value = [];
    mainDurationSec.value = 0;
    compareDurationSec.value = 0;
    return;
  }
  const [primary, secondary] = await Promise.all([
    fetchTractPayload(clip.tractJson),
    clip.compareTractJson ? fetchTractPayload(clip.compareTractJson) : Promise.resolve(null),
  ]);
  if (activeClip.value?.id !== clip.id) return;
  const pFrames = primary?.geometry_frames ?? [];
  const sFrames = secondary?.geometry_frames ?? [];
  mainFrames.value = pFrames;
  compareFrames.value = sFrames;
  mainDurationSec.value = primary?.duration_s && primary.duration_s > 0
    ? primary.duration_s
    : (pFrames[pFrames.length - 1]?.t_s ?? 0);
  compareDurationSec.value = secondary?.duration_s && secondary.duration_s > 0
    ? secondary.duration_s
    : (sFrames[sFrames.length - 1]?.t_s ?? 0);
}

watch(
  activeClip,
  (clip) => {
    void syncClipTracts(clip);
  },
  { immediate: true },
);

function frameAtProgress(
  frames: PrewarmFrame[],
  p: number,
  clip?: Pick<GuideQuickAudioClip, 'startSec' | 'endSec'>,
  totalDurSec?: number,
): PrewarmFrame | null {
  if (!frames.length) return null;
  const clampedP = Math.max(0, Math.min(1, p));
  if (clip && (clip.startSec !== undefined || clip.endSec !== undefined) && frames.length > 1) {
    const total = totalDurSec && totalDurSec > 0 ? totalDurSec : (frames[frames.length - 1]?.t_s ?? 1);
    const s0 = Math.max(0, clip.startSec ?? 0);
    const s1 = clip.endSec !== undefined ? Math.min(total, clip.endSec) : total;
    const targetT = s0 + clampedP * Math.max(0.01, s1 - s0);
    let best = frames[0];
    let bestDiff = Math.abs(best.t_s - targetT);
    for (let i = 1; i < frames.length; i++) {
      const diff = Math.abs(frames[i].t_s - targetT);
      if (diff <= bestDiff) {
        best = frames[i];
        bestDiff = diff;
      } else if (frames[i].t_s > targetT) {
        break;
      }
    }
    return best;
  }
  const idx = Math.max(0, Math.min(frames.length - 1, Math.round(clampedP * (frames.length - 1))));
  return frames[idx] ?? null;
}

const currentMainFrame = computed(() =>
  frameAtProgress(mainFrames.value, progress.value, activeClip.value, mainDurationSec.value),
);
const currentCompareFrame = computed(() =>
  frameAtProgress(compareFrames.value, progress.value, undefined, compareDurationSec.value),
);

function contourPath(contours: ContourDict | undefined, key: string, close = false): string {
  const pts = contours?.[key];
  if (!pts || pts.length < 2) return '';
  const body = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(2)},${(-y).toFixed(2)}`).join(' ');
  return close ? `${body} Z` : body;
}

function stopAudio(resetAlternate = true): void {
  if (altTimer) {
    window.clearTimeout(altTimer);
    altTimer = 0;
  }
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  if (audioEl) {
    audioEl.pause();
    audioEl.onended = null;
    audioEl.onerror = null;
    audioEl = null;
  }
  playingId.value = null;
  if (resetAlternate) {
    alternating.value = false;
    altQueue = [];
  }
}

function playSingleClip(clip: GuideQuickAudioClip, fromAlternate = false): void {
  loadErr.value = null;
  if (!fromAlternate && playingId.value === clip.id && !alternating.value) {
    stopAudio(true);
    return;
  }
  stopAudio(!fromAlternate);
  activeClipId.value = clip.id;

  const el = new Audio(assetUrl(clip.src));
  const start = Math.max(0, clip.startSec ?? 0);
  const rate = slowMode.value ? 0.55 : (clip.defaultRate ?? 1);
  el.playbackRate = rate;
  audioEl = el;
  playingId.value = clip.id;

  const tick = () => {
    if (!audioEl || playingId.value !== clip.id) return;
    const totalDur = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : 1;
    const end = clip.endSec !== undefined ? Math.min(totalDur, clip.endSec) : totalDur;
    const span = Math.max(0.05, end - start);
    clipDuration.value = span;
    const rel = Math.max(0, audioEl.currentTime - start);
    currentSec.value = Math.min(span, rel);
    progress.value = Math.max(0, Math.min(1, rel / span));
    if (clip.endSec !== undefined && audioEl.currentTime >= end - 0.012) {
      handleClipFinished();
      return;
    }
    rafId = requestAnimationFrame(tick);
  };

  const handleClipFinished = () => {
    if (alternating.value && altQueue.length > 0) {
      const next = altQueue.shift()!;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      el.pause();
      el.onended = null;
      el.onerror = null;
      if (altTimer) window.clearTimeout(altTimer);
      altTimer = window.setTimeout(() => {
        altTimer = 0;
        if (alternating.value) playSingleClip(next, true);
      }, 220);
      return;
    }
    stopAudio(true);
    progress.value = 1;
  };

  el.onended = handleClipFinished;
  el.onerror = () => {
    loadErr.value = t('gui.ap.errLoad');
    stopAudio(true);
  };

  const startPlay = () => {
    if (audioEl !== el) return;
    if (start > 0) {
      try {
        el.currentTime = start;
      } catch {
        // Ignore seek error before metadata ready
      }
    }
    void el.play().then(() => {
      rafId = requestAnimationFrame(tick);
    }).catch(() => {
      loadErr.value = t('gui.ap.errAuto');
      stopAudio(true);
    });
  };

  if (el.readyState >= 1) {
    startPlay();
  } else {
    el.addEventListener('loadedmetadata', startPlay, { once: true });
  }
}

function toggleAlternatePlay(): void {
  if (alternating.value) {
    stopAudio(true);
    return;
  }
  const list = props.group.clips;
  if (list.length < 2) return;
  alternating.value = true;
  altQueue = list.slice(1);
  playSingleClip(list[0], true);
}

function onScrub(ev: Event): void {
  const val = Number((ev.target as HTMLInputElement).value);
  progress.value = Math.max(0, Math.min(1, val));
  if (audioEl && activeClip.value) {
    const start = Math.max(0, activeClip.value.startSec ?? 0);
    const total = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : clipDuration.value;
    const end = activeClip.value.endSec !== undefined ? Math.min(total, activeClip.value.endSec) : total;
    audioEl.currentTime = start + progress.value * Math.max(0.05, end - start);
  }
}

watch(slowMode, (isSlow) => {
  if (audioEl) {
    audioEl.playbackRate = isSlow ? 0.55 : (activeClip.value?.defaultRate ?? 1);
  }
});

onBeforeUnmount(() => {
  stopAudio(true);
});
</script>

<template>
  <section class="gap-box">
    <div class="gap-head">
      <div class="gap-title-col">
        <div class="gap-title-row">
          <IconSvg name="volume" :size="15" />
          <strong>{{ group.title }}</strong>
          <span class="tree-tag">{{ t('gui.ap.tag') }}</span>
        </div>
        <p class="muted gap-sub">{{ group.subtitle }}</p>
      </div>
      <div class="gap-head-actions">
        <button
          v-if="group.allowSlowRate"
          type="button"
          class="btn xs"
          :class="{ active: slowMode }"
          @click="slowMode = !slowMode"
        >
          <IconSvg name="clock" :size="12" />
          <span>{{ slowMode ? t('gui.ap.slowOn') : t('gui.ap.slowOff') }}</span>
        </button>
        <button
          v-if="group.allowAlternate && group.clips.length >= 2"
          type="button"
          class="btn xs"
          :class="{ primary: alternating }"
          @click="toggleAlternatePlay"
        >
          <IconSvg :name="alternating ? 'stop' : 'play'" :size="12" />
          <span>{{ alternating ? t('gui.ap.altOn') : t('gui.ap.altOff') }}</span>
        </button>
      </div>
    </div>

    <div class="gap-body" :class="{ 'has-tract': hasTractVisual }">
      <div class="gap-clips">
        <button
          v-for="clip in group.clips"
          :key="clip.id"
          type="button"
          class="btn gap-clip-item"
          :class="{ active: activeClipId === clip.id, primary: playingId === clip.id }"
          @click="playSingleClip(clip)"
        >
          <IconSvg :name="playingId === clip.id ? 'stop' : 'play'" :size="13" />
          <span class="gap-clip-text">
            <strong>{{ clip.label }}</strong>
            <small>{{ clip.note }}</small>
          </span>
        </button>
        <p v-if="loadErr" class="gap-err">{{ loadErr }}</p>
      </div>

      <div v-if="hasTractVisual && currentMainFrame" class="gap-tract-card">
        <div class="gap-tract-meta">
          <strong>{{ activeClip?.label }}</strong>
          <span v-if="activeClip?.compareLabel && currentCompareFrame" class="gap-legend">
            <span class="gap-leg-item"><i class="gap-swatch primary" />{{ t('gui.ap.legCur') }}</span>
            <span class="gap-leg-item"><i class="gap-swatch compare" />{{ t('gui.ap.legCmp', { label: activeClip.compareLabel }) }}</span>
          </span>
        </div>

        <svg class="gap-tract-svg" viewBox="-4.2 -2.4 12.0 10.6" role="img" :aria-label="t('gui.ap.svgAria', { label: activeClip?.label ?? '' })">
          <!-- Compare overlay contours (optional) -->
          <g v-if="currentCompareFrame?.contours" class="gap-compare-layer">
            <path :d="contourPath(currentCompareFrame.contours, 'tongue')" class="gap-cmp-tongue" />
            <path :d="contourPath(currentCompareFrame.contours, 'upper_lip')" class="gap-cmp-lip" />
            <path :d="contourPath(currentCompareFrame.contours, 'lower_lip')" class="gap-cmp-lip" />
          </g>
          <!-- Primary contours -->
          <g v-if="currentMainFrame.contours">
            <path :d="contourPath(currentMainFrame.contours, 'upper_cover')" class="gap-wall" />
            <path :d="contourPath(currentMainFrame.contours, 'lower_cover')" class="gap-wall" />
            <path :d="contourPath(currentMainFrame.contours, 'uvula')" class="gap-wall" />
            <path :d="contourPath(currentMainFrame.contours, 'epiglottis')" class="gap-wall" />
            <path :d="contourPath(currentMainFrame.contours, 'upper_teeth', true)" class="gap-teeth" />
            <path :d="contourPath(currentMainFrame.contours, 'lower_teeth', true)" class="gap-teeth" />
            <path :d="contourPath(currentMainFrame.contours, 'upper_lip')" class="gap-lip" />
            <path :d="contourPath(currentMainFrame.contours, 'lower_lip')" class="gap-lip" />
            <path :d="contourPath(currentMainFrame.contours, 'tongue')" class="gap-tongue" />
          </g>
        </svg>

        <div class="gap-scrub-row">
          <span class="muted">{{ t('gui.ap.scrubLbl') }}</span>
          <input
            type="range"
            class="gap-range"
            min="0"
            max="1"
            step="0.01"
            :value="progress"
            :style="{ '--fill': `${Math.round(progress * 100)}%` }"
            :aria-label="t('gui.ap.scrubAria')"
            @input="onScrub"
          />
          <span class="mono muted">
            {{ Math.round(progress * 100) }}%
            <template v-if="currentMainFrame.resonances_hz?.length">
              · F1 {{ Math.round(currentMainFrame.resonances_hz[0]) }} / F2 {{ Math.round(currentMainFrame.resonances_hz[1] ?? 0) }} Hz
            </template>
          </span>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.gap-box {
  padding: 13px 15px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--selected) 24%, var(--panel));
  box-shadow: var(--shadow-panel);
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.gap-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.gap-title-col {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.gap-title-row {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
  color: var(--text);
}

.gap-sub {
  margin: 0;
  font-size: var(--guide-fs-text);
  line-height: 1.5;
}

.gap-head-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.gap-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  align-items: start;
}

.gap-body.has-tract {
  grid-template-columns: minmax(0, 1.1fr) minmax(240px, 0.9fr);
}

@media (max-width: 820px) {
  .gap-body.has-tract {
    grid-template-columns: minmax(0, 1fr);
  }
}

.gap-clips {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.gap-clip-item {
  height: auto;
  min-height: 40px;
  padding: 8px 11px;
  justify-content: flex-start;
  text-align: left;
  white-space: normal;
  gap: 9px;
}

.gap-clip-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.gap-clip-text strong {
  font-size: var(--guide-fs-text);
  line-height: 1.35;
}

.gap-clip-text small {
  font-size: var(--guide-fs-meta);
  opacity: 0.84;
  line-height: 1.4;
}

.gap-err {
  margin: 0;
  color: var(--danger);
  font-size: var(--guide-fs-meta);
}

.gap-tract-card {
  padding: 10px 12px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: var(--panel);
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.gap-tract-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  font-size: var(--guide-fs-meta);
}

.gap-legend {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  color: var(--muted);
}

.gap-leg-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.gap-swatch {
  width: 14px;
  height: 2px;
  display: inline-block;
}

.gap-swatch.primary {
  background: var(--accent);
}

.gap-swatch.compare {
  border-top: 2px dashed var(--warning);
}

.gap-tract-svg {
  width: 100%;
  height: 168px;
  display: block;
}

.gap-wall {
  fill: none;
  stroke: var(--muted);
  stroke-width: 0.14;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.gap-teeth {
  fill: color-mix(in srgb, var(--text) 14%, transparent);
  stroke: var(--muted);
  stroke-width: 0.08;
}

.gap-lip {
  fill: none;
  stroke: var(--danger);
  stroke-width: 0.17;
  stroke-linecap: round;
}

.gap-tongue {
  fill: none;
  stroke: var(--accent);
  stroke-width: 0.24;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.gap-cmp-tongue {
  fill: none;
  stroke: var(--warning);
  stroke-width: 0.2;
  stroke-dasharray: 0.35 0.28;
  opacity: 0.82;
}

.gap-cmp-lip {
  fill: none;
  stroke: var(--warning);
  stroke-width: 0.15;
  stroke-dasharray: 0.3 0.25;
  opacity: 0.72;
}

.gap-scrub-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: var(--guide-fs-meta);
}

.gap-range {
  flex: 1 1 110px;
  accent-color: var(--accent);
}
</style>
