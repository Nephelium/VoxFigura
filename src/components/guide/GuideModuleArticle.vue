<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { EChartsCoreOption } from 'echarts/core';
import {
  SCORE_NOTATIONS,
  evalQtaSegmentAt,
  formatPitchInNotation,
  formatSingleNoteInNotation,
  type ScoreNotationId,
  type SongTonic,
} from '@vocalcut/core';
import IconSvg from '@/components/common/IconSvg.vue';
import TechChart, { type ChartThemeTokens } from '@/components/charts/TechChart.vue';
import GuideAudioPlayground from '@/components/guide/GuideAudioPlayground.vue';
import GuideCardSandbox from '@/components/guide/GuideCardSandbox.vue';
import GuideInteractiveBlueprint from '@/components/guide/GuideInteractiveBlueprint.vue';
import GuideInteractiveDemo from '@/components/guide/GuideInteractiveDemo.vue';
import { copyTextToClipboard } from '@/components/common/clipboard';
import { openCardStudio } from '@/components/phonetic-card/session';
import { EASE, EASING_OPTIONS, type EasingName } from '@/components/studio/stage-motion';
import {
  computeCoarticulationBellBaseline,
  computeCoarticulationBellFromFrames,
  computeMainSynthesisPhysicsData,
  type CoarticulationBellSeries,
} from '@/data/guide-charts';
import { preloadPtbIpaPresets } from '@/data/ptb-ipa-presets';
import { parseShortcutTokens } from '@/data/shortcut-format';
import { selectWorkbenchNav, WORKBENCH_NAV_ITEMS } from '@/data/workbench-nav';
import { pendingSynthesisText } from '@/data/workspace-transfer';
import type { GuideModuleDoc, GuideTryAction } from '@/data/guide-types';
import { useWorkbenchStore } from '@/stores/workbench';

const props = withDefaults(
  defineProps<{
    module: GuideModuleDoc;
    standalone?: boolean;
  }>(),
  {
    standalone: false,
  },
);

const store = useWorkbenchStore();
const articleRef = ref<HTMLElement | null>(null);
const activeGoalId = ref<string>(props.module.goals[0]?.id ?? '');
const showAllGoals = ref(false);
const advancedOpen = ref(false);

watch(
  () => props.module.id,
  () => {
    activeGoalId.value = props.module.goals[0]?.id ?? '';
    showAllGoals.value = false;
    advancedOpen.value = false;
  },
);

const visibleGoals = computed(() => {
  if (showAllGoals.value) return props.module.goals;
  const hit = props.module.goals.find((g) => g.id === activeGoalId.value) ?? props.module.goals[0];
  return hit ? [hit] : [];
});

const hasInteractiveSection = computed(
  () =>
    Boolean(props.module.audioSamples?.length) ||
    Boolean(props.module.hasCardSandbox) ||
    Boolean(props.module.hasNotationPlayground) ||
    Boolean(props.module.hasEasingPlayground) ||
    Boolean(props.module.demoSpec),
);

// Quick scroll inside modal or full guide article
function jumpLocal(anchor: string): void {
  const target = articleRef.value?.querySelector<HTMLElement>(`[data-guide-part="${anchor}"]`);
  target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function openThisWorkspace(): void {
  store.closeModuleGuide();
  store.closeOverlay();
  if (props.module.id === 'card') {
    openCardStudio();
    return;
  }
  const nav = WORKBENCH_NAV_ITEMS.find((item) => item.id === props.module.id);
  if (nav) {
    selectWorkbenchNav(store, nav);
  }
}

async function runTryAction(act: GuideTryAction): Promise<void> {
  if (act.kind === 'copy-text' && act.text) {
    await copyTextToClipboard(act.text);
    store.pushToast('示例已复制到剪贴板', 'success', 1800);
    return;
  }
  if (act.kind === 'jump-demo') {
    jumpLocal('playground');
    return;
  }
  if (act.kind === 'open-settings') {
    store.closeModuleGuide();
    store.openOverlay('settings', act.settingsTab);
    return;
  }
  if (act.kind === 'open-card') {
    store.closeModuleGuide();
    store.closeOverlay();
    openCardStudio();
    return;
  }
  if (act.kind === 'fill-synthesis' && act.text) {
    store.closeModuleGuide();
    store.closeOverlay();
    const nav = WORKBENCH_NAV_ITEMS.find((item) => item.id === 'main');
    if (nav) selectWorkbenchNav(store, nav);
    pendingSynthesisText.value = { text: act.text, autoCompile: true };
    store.pushToast('已填入示例到语音合成页并开始编译', 'info', 2200);
    return;
  }
  if (act.kind === 'open-module') {
    store.closeModuleGuide();
    store.closeOverlay();
    const targetId = act.navId ?? props.module.id;
    if (targetId === 'card') {
      openCardStudio();
      return;
    }
    const nav = WORKBENCH_NAV_ITEMS.find((item) => item.id === targetId);
    if (nav) selectWorkbenchNav(store, nav);
  }
}

async function copyExampleText(text: string): Promise<void> {
  await copyTextToClipboard(text);
  store.pushToast('已复制示例内容', 'success', 1600);
}

// --- Arranger: Interactive 5-Notation Comparator with Web Audio Note Audition ---
const previewNotation = ref<ScoreNotationId>('je');
const previewTonic = ref<SongTonic>('B2');
const previewTonics: readonly SongTonic[] = ['B2', 'C3', 'G3'];
const activeNotationDoc = computed(() => SCORE_NOTATIONS.find((n) => n.id === previewNotation.value) ?? SCORE_NOTATIONS[0]);
const sampleScaleComparison = computed(() => {
  const n = previewNotation.value;
  const t = previewTonic.value;
  return [
    { label: '低音 5（1拍）', midi: t === 'G3' ? 50 : t === 'B2' ? 42 : 43, beats: 1, dyn: 0 },
    { label: '中音 ♯4（附点）', midi: t === 'G3' ? 61 : t === 'B2' ? 53 : 54, beats: 1.5, dyn: 0 },
    { label: '高音 1（半拍 · 弱 p）', midi: t === 'G3' ? 67 : t === 'B2' ? 59 : 60, beats: 0.5, dyn: -1 },
    { label: '高音 3（2拍 · 强 ff）', midi: t === 'G3' ? 71 : t === 'B2' ? 63 : 64, beats: 2, dyn: 2 },
  ].map((item) => ({
    ...item,
    pitch: formatPitchInNotation(item.midi, t, n),
    token: formatSingleNoteInNotation(item.midi, t, item.beats, n, item.dyn),
  }));
});

let audioCtx: AudioContext | null = null;
function playPreviewNote(midi: number, dyn = 0): void {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    const now = audioCtx.currentTime;
    const freq = 440 * 2 ** ((midi - 69) / 12);
    const osc = audioCtx.createOscillator();
    const osc2 = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc2.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq * 2, now);
    const peak = Math.min(0.28, Math.max(0.08, 0.16 + dyn * 0.04));
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.52);
    osc.connect(gain);
    osc2.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc2.start(now);
    osc.stop(now + 0.55);
    osc2.stop(now + 0.55);
  } catch {
    // Ignore audio context restrictions
  }
}

// --- Stage: Interactive 8-Easing Live Motion Strip ---
const easingProgress = ref<Record<string, number>>({});
const easingPlaying = ref(false);
let easingRaf = 0;

function resetEasingStrip(): void {
  const map: Record<string, number> = {};
  for (const opt of EASING_OPTIONS) map[opt.value] = 0;
  easingProgress.value = map;
}
resetEasingStrip();

function playEasingMotion(onlyOne?: EasingName): void {
  if (easingRaf) cancelAnimationFrame(easingRaf);
  easingPlaying.value = true;
  const start = performance.now();
  const durationMs = 1150;
  const step = (now: number) => {
    const u = Math.min(1, (now - start) / durationMs);
    const next: Record<string, number> = { ...easingProgress.value };
    for (const opt of EASING_OPTIONS) {
      if (onlyOne && opt.value !== onlyOne) continue;
      const fn = EASE[opt.value as EasingName];
      next[opt.value] = fn ? fn(u) : u;
    }
    easingProgress.value = next;
    if (u < 1) {
      easingRaf = requestAnimationFrame(step);
    } else {
      easingRaf = 0;
      easingPlaying.value = false;
    }
  };
  easingRaf = requestAnimationFrame(step);
}

// --- Optional Collapsible Advanced Charts (only mounted when user expands) ---
const coartSeries = ref<CoarticulationBellSeries>(computeCoarticulationBellBaseline());
const coartRevision = ref(0);
const mainPhysicsRevision = ref(0);

onMounted(() => {
  const chartKey = props.module.advanced?.chartKey;
  if (chartKey === 'mainSynthesisPhysics') {
    void preloadPtbIpaPresets('JD2')
      .then(() => {
        mainPhysicsRevision.value += 1;
      })
      .catch(() => {});
  }
  if (chartKey === 'coarticulation') {
    const base = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');
    void fetch(`${base}prewarm/suan_mandarin.json`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { geometry_frames?: Array<{ t_s: number; params: number[] }> } | null) => {
        if (!data?.geometry_frames || data.geometry_frames.length < 6) return;
        coartSeries.value = computeCoarticulationBellFromFrames(
          data.geometry_frames,
          '普通话「算」实算轨迹平滑微调对比',
          1.15,
        );
        coartRevision.value += 1;
      })
      .catch(() => {});
  }
});

onBeforeUnmount(() => {
  if (easingRaf) cancelAnimationFrame(easingRaf);
  if (audioCtx) {
    void audioCtx.close().catch(() => {});
    audioCtx = null;
  }
});

function buildMainPhysicsChart(t: ChartThemeTokens): EChartsCoreOption {
  void mainPhysicsRevision.value;
  const data = computeMainSynthesisPhysicsData();
  return {
    tooltip: { trigger: 'axis', backgroundColor: t.tooltipBg, borderColor: t.border, textStyle: { color: t.text, fontSize: 12.5 } },
    legend: { top: 6, left: 'center', textStyle: { color: t.text, fontSize: 12 } },
    grid: { left: 56, right: 56, top: 62, bottom: 40 },
    xAxis: { type: 'category', name: '时间 (ms)', nameLocation: 'middle', nameGap: 24, data: data.msSteps, axisLabel: { color: t.muted, fontSize: 11.5 } },
    yAxis: [
      { type: 'value', name: '嘴唇张开 (cm)', min: -0.4, max: 1.8, axisLabel: { color: t.muted, fontSize: 11.5 }, splitLine: { lineStyle: { color: t.gridLine } } },
      { type: 'value', name: '气压 (Pa) / 音高 (Hz)', min: 0, max: 1150, axisLabel: { color: t.muted, fontSize: 11.5 }, splitLine: { show: false } },
    ],
    series: [
      { name: '嘴唇张开距离', type: 'line', smooth: true, symbol: 'none', lineStyle: { width: 2.8, color: t.series[0] }, itemStyle: { color: t.series[0] }, data: data.ldCm },
      { name: '肺部气压', type: 'line', yAxisIndex: 1, smooth: true, symbol: 'none', lineStyle: { width: 2.2, type: 'dashed', color: t.series[3] }, itemStyle: { color: t.series[3] }, data: data.prPa },
      { name: '声带振动基频', type: 'line', yAxisIndex: 1, smooth: true, symbol: 'none', connectNulls: false, lineStyle: { width: 2.4, color: t.series[2] }, itemStyle: { color: t.series[2] }, data: data.f0Hz },
    ],
  };
}

function buildCoarticulationChart(t: ChartThemeTokens): EChartsCoreOption {
  void coartRevision.value;
  const data = coartSeries.value;
  return {
    tooltip: { trigger: 'axis', backgroundColor: t.tooltipBg, borderColor: t.border, textStyle: { color: t.text, fontSize: 12.5 } },
    legend: { top: 6, left: 'center', textStyle: { color: t.text, fontSize: 12 } },
    grid: { left: 58, right: 24, top: 62, bottom: 40 },
    xAxis: { type: 'category', name: '时间 (ms)', nameLocation: 'middle', nameGap: 24, data: data.msSteps, axisLabel: { color: t.muted, fontSize: 11.5 } },
    yAxis: { type: 'value', name: '舌头前后 (cm)', axisLabel: { color: t.muted, fontSize: 11.5 }, splitLine: { lineStyle: { color: t.gridLine } } },
    series: [
      { name: '修改前原轨迹', type: 'line', smooth: true, symbol: 'none', lineStyle: { width: 2, type: 'dashed', color: t.series[7] }, data: data.origTcx },
      { name: '平滑微调（自然衔接）', type: 'line', smooth: true, symbol: 'none', lineStyle: { width: 2.8, color: t.series[0] }, data: data.bellEditedTcx },
      { name: '硬改一格（易突兀爆音）', type: 'line', step: 'middle', symbol: 'none', lineStyle: { width: 1.8, type: 'dotted', color: t.series[6] }, data: data.flatBlockTcx },
    ],
  };
}

function buildArrangerGlideChart(t: ChartThemeTokens): EChartsCoreOption {
  const msSteps = Array.from({ length: 41 }, (_, i) => i * 10);
  const evalCurve = (lambda: number) =>
    msSteps.map((ms) => {
      const sec = ms / 1000;
      const st = sec < 0.08 ? 0 : evalQtaSegmentAt(sec - 0.08, 0.32, 0, 7, lambda, { y: 0, yp: 0, ypp: 0 }).y;
      return Number((261.63 * 2 ** (st / 12)).toFixed(1));
    });
  return {
    tooltip: { trigger: 'axis', backgroundColor: t.tooltipBg, borderColor: t.border, textStyle: { color: t.text, fontSize: 12.5 } },
    legend: { top: 6, left: 'center', textStyle: { color: t.text, fontSize: 12 } },
    grid: { left: 58, right: 22, top: 62, bottom: 40 },
    xAxis: { type: 'category', name: '时间 (ms)', nameLocation: 'middle', nameGap: 24, data: msSteps, axisLabel: { color: t.muted, fontSize: 11.5 } },
    yAxis: { type: 'value', name: '音高 (Hz)', min: 240, max: 420, axisLabel: { color: t.muted, fontSize: 11.5 }, splitLine: { lineStyle: { color: t.gridLine } } },
    series: [
      { name: '柔和滑音 (λ=18)', type: 'line', smooth: true, symbol: 'none', lineStyle: { width: 2.2, type: 'dashed', color: t.series[2] }, data: evalCurve(18) },
      { name: '默认滑音 (λ=32)', type: 'line', smooth: true, symbol: 'none', lineStyle: { width: 2.8, color: t.series[0] }, data: evalCurve(32) },
      { name: '干脆跳进 (λ=65)', type: 'line', smooth: true, symbol: 'none', lineStyle: { width: 2.1, type: 'dotted', color: t.series[1] }, data: evalCurve(65) },
    ],
  };
}

function buildStageEasingChart(t: ChartThemeTokens): EChartsCoreOption {
  const steps = Array.from({ length: 41 }, (_, i) => i * 2.5);
  return {
    tooltip: { trigger: 'axis', backgroundColor: t.tooltipBg, borderColor: t.border, textStyle: { color: t.text, fontSize: 12.5 } },
    legend: { top: 4, left: 'center', type: 'scroll', textStyle: { color: t.text, fontSize: 11.5 } },
    grid: { left: 52, right: 20, top: 54, bottom: 38 },
    xAxis: { type: 'category', name: '动画进度 (%)', nameLocation: 'middle', nameGap: 22, data: steps.map((p) => `${p}%`), axisLabel: { color: t.muted, fontSize: 11 } },
    yAxis: { type: 'value', name: '位置', min: -0.2, max: 1.2, axisLabel: { color: t.muted, fontSize: 11 }, splitLine: { lineStyle: { color: t.gridLine } } },
    series: EASING_OPTIONS.map((opt, idx) => ({
      name: opt.label,
      type: 'line' as const,
      smooth: true,
      symbol: 'none',
      lineStyle: { width: 2, color: t.series[idx % t.series.length] },
      data: steps.map((p) => Number(EASE[opt.value as EasingName](p / 100).toFixed(3))),
    })),
  };
}
</script>

<template>
  <article ref="articleRef" :id="module.sectionAnchor" class="panel mod-article">
    <header v-if="!standalone" class="p-head mod-head">
      <div class="mod-head-left">
        <span class="mod-icon-badge" aria-hidden="true">
          <IconSvg :name="module.icon" :size="16" />
        </span>
        <div class="mod-head-text">
          <div class="mod-head-title-line">
            <strong>{{ module.title }}</strong>
            <span class="tree-tag">{{ module.categoryLabel }}</span>
          </div>
          <span class="muted mod-head-tagline">{{ module.tagline }}</span>
        </div>
      </div>
      <div class="mod-head-right">
        <button type="button" class="btn sm primary" @click="openThisWorkspace">
          <IconSvg name="arrow-right" :size="12" />
          <span>打开此页面</span>
        </button>
      </div>
    </header>

    <div class="p-body mod-body">
      <!-- 1. Concise Plain-Language Intro & In-Article Quick Jump -->
      <section class="mod-intro-strip">
        <p class="mod-summary selectable">{{ module.summary }}</p>
        <div class="mod-jump-bar">
          <button type="button" class="btn xs" @click="jumpLocal('blueprint')">
            <IconSvg name="layout" :size="12" />
            <span>按钮图解</span>
          </button>
          <button type="button" class="btn xs" @click="jumpLocal('goals')">
            <IconSvg name="compass" :size="12" />
            <span>怎么操作 ({{ module.goals.length }})</span>
          </button>
          <button v-if="hasInteractiveSection" type="button" class="btn xs" @click="jumpLocal('playground')">
            <IconSvg name="volume" :size="12" />
            <span>声音与互动试玩</span>
          </button>
          <button type="button" class="btn xs" @click="jumpLocal('tips')">
            <IconSvg name="key" :size="12" />
            <span>贴士与快捷键</span>
          </button>
        </div>
      </section>

      <!-- 2. High-Fidelity Theme-Responsive Interactive UI Blueprint -->
      <div data-guide-part="blueprint">
        <GuideInteractiveBlueprint
          :blueprint-key="module.blueprintKey"
          :caption="module.blueprintCaption"
          :hotspots="module.hotspots"
        />
      </div>

      <!-- 3. Goal-Oriented Task Workflows ("I want to...") -->
      <section data-guide-part="goals" class="mod-goals-shell selectable">
        <div class="mod-sec-head">
          <div class="mod-sec-left">
            <IconSvg name="compass" :size="15" />
            <strong>想做什么？按这几步点就行</strong>
          </div>
          <button
            type="button"
            class="btn xs"
            :class="{ active: showAllGoals }"
            @click="showAllGoals = !showAllGoals"
          >
            <span>{{ showAllGoals ? '只看当前场景' : `展开全部 ${module.goals.length} 个场景` }}</span>
          </button>
        </div>

        <div v-if="!showAllGoals" class="mod-goal-tabs" role="tablist" aria-label="常见操作场景">
          <button
            v-for="(g, idx) in module.goals"
            :key="g.id"
            type="button"
            role="tab"
            class="btn sm"
            :class="{ active: activeGoalId === g.id }"
            :aria-selected="activeGoalId === g.id"
            @click="activeGoalId = g.id"
          >
            <span class="mono muted">{{ idx + 1 }}.</span>
            <span>{{ g.goal }}</span>
            <span v-if="g.badge" class="tree-tag">{{ g.badge }}</span>
          </button>
        </div>

        <div class="mod-goal-list">
          <div v-for="g in visibleGoals" :key="g.id" class="editorial-card mod-goal-card">
            <div class="mod-goal-card-head">
              <div>
                <div class="mod-goal-title-row">
                  <strong>{{ g.goal }}</strong>
                  <span v-if="g.badge" class="tree-tag">{{ g.badge }}</span>
                </div>
                <p v-if="g.example" class="muted mod-goal-example">{{ g.example }}</p>
              </div>
              <button
                v-if="g.tryAction"
                type="button"
                class="btn sm primary"
                @click="runTryAction(g.tryAction)"
              >
                <IconSvg name="play" :size="12" />
                <span>{{ g.tryAction.label }}</span>
              </button>
            </div>

            <ol class="mod-step-list">
              <li v-for="(st, sIdx) in g.steps" :key="sIdx" class="mod-step-row">
                <span class="mono mod-step-num">{{ sIdx + 1 }}</span>
                <div class="mod-step-body">
                  <p>{{ st.action }}</p>
                  <div v-if="st.buttons?.length" class="mod-action-chips">
                    <span class="muted">涉及按钮：</span>
                    <span v-for="b in st.buttons" :key="b" class="mod-ui-chip">{{ b }}</span>
                  </div>
                  <div v-if="st.inputExample" class="mod-input-sample">
                    <code class="mono">{{ st.inputExample }}</code>
                    <button
                      type="button"
                      class="btn xs"
                      title="复制这个例子"
                      @click="copyExampleText(st.inputExample)"
                    >
                      <IconSvg name="copy" :size="11" />
                      <span>复制例子</span>
                    </button>
                  </div>
                </div>
              </li>
            </ol>
          </div>
        </div>
      </section>

      <!-- 4. Hands-On Audio & Interactive Playgrounds -->
      <section v-if="hasInteractiveSection" data-guide-part="playground" class="mod-play-stack">
        <!-- Zero-Wait Built-In Audio + Synced Tract Examples -->
        <GuideAudioPlayground
          v-for="group in module.audioSamples"
          :key="group.id"
          :group="group"
        />

        <!-- Card Studio Zero-Engine Interactive Sandbox -->
        <GuideCardSandbox v-if="module.hasCardSandbox" />

        <!-- Arranger: Interactive 5-Notation Comparator + Clickable Audio Notes -->
        <section v-if="module.hasNotationPlayground" class="mod-play-box selectable">
          <div class="mod-sec-head">
            <div class="mod-sec-left">
              <IconSvg name="piano" :size="15" />
              <strong>动手试试：五种简谱写法切换与单音试听</strong>
              <span class="tree-tag">点音符卡片直接发声</span>
            </div>
            <span class="mono muted">{{ activeNotationDoc.shortLabel }}</span>
          </div>

          <div class="arr-controls">
            <div class="seg control-seg" role="group" aria-label="选择预览记谱法">
              <button
                v-for="item in SCORE_NOTATIONS"
                :key="item.id"
                type="button"
                :class="{ active: previewNotation === item.id }"
                @click="previewNotation = item.id"
              >{{ item.shortLabel }}</button>
            </div>
            <div class="seg control-seg" role="group" aria-label="选择预览主音">
              <button
                v-for="tKey in previewTonics"
                :key="tKey"
                type="button"
                :class="{ active: previewTonic === tKey }"
                @click="previewTonic = tKey"
              >1 = {{ tKey }}</button>
            </div>
          </div>

          <p class="muted arr-summary">{{ activeNotationDoc.summary }}</p>

          <div class="arr-note-grid">
            <button
              v-for="sample in sampleScaleComparison"
              :key="sample.label"
              type="button"
              class="btn arr-note-tile"
              title="点击听这个音高"
              @click="playPreviewNote(sample.midi, sample.dyn)"
            >
              <span class="muted">{{ sample.label }}</span>
              <code class="mono arr-tile-code">{{ sample.token }}</code>
              <span class="mono muted arr-tile-sub">点击试听 · {{ sample.pitch }}</span>
            </button>
          </div>

          <div class="arr-examples">
            <div class="arr-ex-box">
              <div class="arr-ex-head">
                <span class="muted">分开写法（配歌词「汉皇重色思倾国」）</span>
                <button type="button" class="btn xs" @click="copyExampleText(activeNotationDoc.example)">
                  <IconSvg name="copy" :size="11" />
                  <span>复制</span>
                </button>
              </div>
              <pre class="mono arr-pre">{{ activeNotationDoc.example }}</pre>
            </div>
            <div class="arr-ex-box">
              <div class="arr-ex-head">
                <span class="muted">带字内联写法（直接带歌词写一起）</span>
                <button type="button" class="btn xs" @click="copyExampleText(activeNotationDoc.inlineExample)">
                  <IconSvg name="copy" :size="11" />
                  <span>复制</span>
                </button>
              </div>
              <pre class="mono arr-pre">{{ activeNotationDoc.inlineExample }}</pre>
            </div>
          </div>

          <div v-if="activeNotationDoc.cheatsheet.length" class="arr-syntax-wrap">
            <table class="mini-tbl mod-tbl">
              <thead>
                <tr>
                  <th>常用写法</th>
                  <th>示例</th>
                  <th>说明</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in activeNotationDoc.cheatsheet.slice(0, 8)" :key="row.item">
                  <td><strong>{{ row.item }}</strong></td>
                  <td><code class="mono mod-code">{{ row.syntax }}</code></td>
                  <td class="mod-cell-body">{{ row.note }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <!-- Stage: Interactive 8-Easing Live Motion Strip -->
        <section v-if="module.hasEasingPlayground" class="mod-play-box">
          <div class="mod-sec-head">
            <div class="mod-sec-left">
              <IconSvg name="sparkles" :size="15" />
              <strong>动手试试：8 种关键帧缓动节奏长啥样？</strong>
            </div>
            <button type="button" class="btn xs primary" :disabled="easingPlaying" @click="playEasingMotion()">
              <IconSvg name="play" :size="12" />
              <span>{{ easingPlaying ? '演示中…' : '8 档同时跑一遍' }}</span>
            </button>
          </div>
          <p class="muted arr-summary">点「8 档同时跑一遍」或点任意一行，看小滑块如何加速、急停、蓄力回拉或弹跳。</p>
          <div class="ease-grid">
            <button
              v-for="opt in EASING_OPTIONS"
              :key="opt.value"
              type="button"
              class="btn ease-row"
              @click="playEasingMotion(opt.value)"
            >
              <span class="ease-label">{{ opt.label }}</span>
              <span class="ease-track">
                <i
                  class="ease-dot"
                  :style="{ left: `${Math.max(4, Math.min(94, 8 + (easingProgress[opt.value] ?? 0) * 82))}%` }"
                />
              </span>
            </button>
          </div>
        </section>

        <!-- Real-Time Pipeline Demo Runner -->
        <GuideInteractiveDemo v-if="module.demoSpec" :spec="module.demoSpec" />
      </section>

      <!-- Optional Compact Reference Tables -->
      <div v-for="tbl in module.quickTables" :key="tbl.caption" class="mod-table-wrap selectable">
        <div class="param-sec-title">
          <span>{{ tbl.caption }}</span>
          <span class="mono muted">{{ tbl.tag }}</span>
        </div>
        <table class="mini-tbl mod-tbl">
          <thead>
            <tr>
              <th v-for="h in tbl.headers" :key="h">{{ h }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, rIdx) in tbl.rows" :key="rIdx">
              <td v-for="(cell, cIdx) in row" :key="cIdx" :class="{ 'mod-cell-body': cIdx >= 2 }">
                <strong v-if="cIdx === 0">{{ cell }}</strong>
                <code v-else-if="cIdx === 1 && row.length <= 3" class="mono mod-code">{{ cell }}</code>
                <template v-else>{{ cell }}</template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- 5. Practical Tips & Shortcuts -->
      <section data-guide-part="tips" class="mod-bottom-grid selectable">
        <div v-if="module.tips.length" class="mod-tips-box">
          <div class="param-sec-title">
            <span>实用小贴士</span>
            <span class="mono muted">少踩坑</span>
          </div>
          <div v-for="(tip, i) in module.tips" :key="i" class="mod-tip-item">
            <IconSvg name="info" :size="14" />
            <div>
              <strong>{{ tip.title }}</strong>
              <p>{{ tip.detail }}</p>
            </div>
          </div>
        </div>

        <div v-if="module.shortcuts.length" class="editorial-card mod-sc-card">
          <div class="param-sec-title">
            <span>常用快捷键</span>
            <span class="mono muted">顺手按键</span>
          </div>
          <div v-for="row in module.shortcuts" :key="row[0]" class="mod-sc-row">
            <span class="mod-sc-desc">{{ row[0] }}</span>
            <span class="mod-sc-keys">
              <template v-for="(tok, tIdx) in parseShortcutTokens(row[1])" :key="tIdx">
                <kbd v-if="tok.kind === 'key'" class="mono mod-kbd">{{ tok.text }}</kbd>
                <span v-else class="mod-sc-sep" aria-hidden="true">{{ tok.text }}</span>
              </template>
            </span>
          </div>
          <button
            v-if="module.jumpAction?.overlay || module.jumpAction?.guideSection"
            type="button"
            class="btn sm"
            style="margin-top: 6px; align-self: flex-start"
            @click="
              module.jumpAction.guideSection
                ? store.openGuideSection(module.jumpAction.guideSection)
                : store.openOverlay(module.jumpAction.overlay!, module.jumpAction.settingsTab)
            "
          >
            <IconSvg name="book" :size="13" />
            <span>{{ module.jumpAction.label }}</span>
          </button>
        </div>
      </section>

      <!-- 6. Collapsible Advanced Notes (Hidden by default so first view stays clean) -->
      <details
        v-if="module.advanced && (module.advanced.items.length || module.advanced.chartKey)"
        class="mod-advanced selectable"
        :open="advancedOpen"
        @toggle="advancedOpen = ($event.target as HTMLDetailsElement).open"
      >
        <summary>
          <IconSvg name="sliders" :size="13" />
          <span>{{ module.advanced.title }}（进阶参考 · 可选展开）</span>
        </summary>
        <div class="mod-adv-body">
          <ul v-if="module.advanced.items.length" class="mod-adv-ul">
            <li v-for="(line, idx) in module.advanced.items" :key="idx">{{ line }}</li>
          </ul>
          <template v-if="advancedOpen && module.advanced.chartKey">
            <TechChart
              v-if="module.advanced.chartKey === 'mainSynthesisPhysics'"
              title="塞音 [pʰa] 闭塞、爆发与发声过程曲线"
              subtitle="直观查看嘴唇先闭紧、气压升高、除阻放气再振动声带的先后顺序"
              badge="物理过程"
              :height="270"
              :option-builder="buildMainPhysicsChart"
            />
            <TechChart
              v-else-if="module.advanced.chartKey === 'coarticulation'"
              title="为什么「目标帧微调」不会产生爆音？"
              subtitle="平滑过渡会在修改点左右柔和衔接，避免像硬改一格那样出现生硬跳变"
              badge="平滑过渡"
              :height="265"
              :option-builder="buildCoarticulationChart"
            />
            <TechChart
              v-else-if="module.advanced.chartKey === 'arrangerOverview'"
              title="滑音 λ 数值对相邻音高过渡快慢的影响"
              subtitle="数值越小滑音越柔和连绵（适合抒情慢歌），数值越大跳进越干脆利落"
              badge="滑音 λ"
              :height="265"
              :option-builder="buildArrangerGlideChart"
            />
            <TechChart
              v-else-if="module.advanced.chartKey === 'stageCinemaCurves'"
              title="8 档关键帧缓动曲线对照"
              subtitle="横轴是时间进度，纵轴是画面移动距离"
              badge="缓动曲线"
              :height="265"
              :option-builder="buildStageEasingChart"
            />
          </template>
        </div>
      </details>
    </div>
  </article>
</template>

<style scoped>
.mod-article {
  --guide-fs-title: 1.14rem;
  --guide-fs-lead: 1.04rem;
  --guide-fs-subhead: 1.02rem;
  --guide-fs-body: 0.98rem;
  --guide-fs-text: 0.93rem;
  --guide-fs-code: 0.88rem;
  --guide-fs-meta: 0.84rem;
  --guide-ink-body: color-mix(in srgb, var(--text) 88%, var(--muted));
}

.panel.mod-article > .p-head.mod-head {
  height: auto;
  min-height: 62px;
  padding: 14px 18px;
  gap: 12px 16px;
  align-items: center;
  flex-wrap: wrap;
}

.mod-head-left {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  flex: 1 1 320px;
  min-width: 0;
}

.mod-icon-badge {
  flex: none;
  width: 32px;
  height: 32px;
  margin-top: 2px;
  border-radius: var(--r-ctrl);
  background: var(--selected);
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 28%, var(--panel-border));
  color: var(--accent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.mod-head-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.mod-head-title-line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.mod-head-title-line strong {
  font-size: var(--guide-fs-title);
  line-height: 1.35;
}

.mod-head-tagline {
  font-size: var(--guide-fs-meta);
  line-height: 1.45;
  white-space: normal;
}

.mod-head-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

.mod-body {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.mod-intro-strip {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.mod-summary {
  margin: 0;
  font-size: var(--guide-fs-lead);
  line-height: 1.7;
  color: var(--text);
}

.mod-jump-bar {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.mod-sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.mod-sec-left {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
  font-size: var(--guide-fs-subhead);
  color: var(--text);
}

.mod-goals-shell {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.mod-goal-tabs {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.mod-goal-list {
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.mod-goal-card {
  box-shadow: none;
  padding: 14px 16px;
  gap: 11px;
}

.mod-goal-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.mod-goal-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: var(--guide-fs-subhead);
}

.mod-goal-example {
  margin: 4px 0 0;
  font-size: var(--guide-fs-text);
  line-height: 1.5;
}

.mod-step-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.mod-step-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 10px;
  align-items: start;
  padding-top: 9px;
  border-top: 1px dashed var(--panel-border);
}

.mod-step-row:first-child {
  padding-top: 2px;
  border-top: none;
}

.mod-step-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: var(--r-pill);
  background: var(--selected);
  color: var(--accent);
  font-size: var(--guide-fs-meta);
  font-weight: 700;
  margin-top: 1px;
}

.mod-step-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.mod-step-body p {
  margin: 0;
  font-size: var(--guide-fs-body);
  line-height: 1.65;
  color: var(--guide-ink-body);
}

.mod-action-chips {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  font-size: var(--guide-fs-meta);
}

.mod-ui-chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  color: var(--text);
  font-size: var(--guide-fs-meta);
  font-weight: 600;
}

.mod-input-sample {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 10px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 64%, var(--panel));
}

.mod-input-sample code {
  font-size: var(--guide-fs-code);
  color: var(--accent);
  word-break: break-word;
}

.mod-play-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.mod-play-box {
  padding: 13px 15px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 46%, var(--panel));
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.arr-controls {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
}

.arr-summary {
  margin: 0;
  font-size: var(--guide-fs-text);
  line-height: 1.5;
}

.arr-note-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 8px;
}

.arr-note-tile {
  height: auto;
  padding: 9px 11px;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  text-align: left;
  white-space: normal;
}

.arr-tile-code {
  font-size: 1rem;
  color: var(--accent);
  font-weight: 700;
}

.arr-tile-sub {
  font-size: var(--guide-fs-meta);
}

.arr-examples {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 9px;
}

.arr-ex-box {
  padding: 9px 11px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: var(--ctrl-bg);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.arr-ex-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--guide-fs-meta);
}

.arr-pre {
  margin: 0;
  font-size: var(--guide-fs-code);
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text);
}

.arr-syntax-wrap {
  overflow-x: auto;
}

.ease-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 7px;
}

.ease-row {
  height: 34px;
  padding: 0 10px;
  justify-content: space-between;
  gap: 10px;
}

.ease-label {
  font-size: var(--guide-fs-meta);
  white-space: nowrap;
}

.ease-track {
  position: relative;
  flex: 1;
  height: 6px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--border) 62%, transparent);
}

.ease-dot {
  position: absolute;
  top: 50%;
  width: 12px;
  height: 12px;
  border-radius: var(--r-pill);
  background: var(--accent);
  transform: translate(-50%, -50%);
}

.mod-table-wrap {
  padding: 12px 14px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 48%, transparent);
  overflow-x: auto;
}

.mod-tbl th,
.mod-tbl td {
  padding: 8px 10px;
  font-size: var(--guide-fs-text);
  line-height: 1.55;
  vertical-align: top;
}

.mod-cell-body {
  color: var(--guide-ink-body);
}

.mod-code {
  padding: 2px 6px;
  border-radius: var(--r-ctrl);
  background: var(--selected);
  color: var(--accent);
  font-size: var(--guide-fs-code);
  white-space: pre-wrap;
  word-break: break-word;
  display: inline-block;
}

.mod-bottom-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
  gap: 12px;
  align-items: start;
}

@media (max-width: 900px) {
  .mod-bottom-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

.mod-tips-box {
  padding: 13px 15px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  border-left: 3px solid var(--accent);
  background: color-mix(in srgb, var(--selected) 24%, var(--panel));
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.mod-tip-item {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 8px;
  font-size: var(--guide-fs-text);
  line-height: 1.6;
}

.mod-tip-item :deep(.vc-icon) {
  color: var(--accent);
  margin-top: 3px;
}

.mod-tip-item p {
  margin: 2px 0 0;
  color: var(--guide-ink-body);
}

.mod-sc-card {
  box-shadow: none;
  padding: 13px 15px;
  gap: 7px;
  min-width: 0;
}

.mod-sc-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
  font-size: var(--guide-fs-text);
  line-height: 1.48;
  padding-top: 7px;
  border-top: 1px dashed var(--panel-border);
}

.mod-sc-desc {
  flex: 1 1 150px;
  min-width: 0;
  color: var(--guide-ink-body);
}

.mod-sc-keys {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 3px;
  margin-left: auto;
}

.mod-sc-sep {
  color: var(--muted);
  font-family: var(--font-mono);
  font-size: var(--guide-fs-meta);
  padding: 0 2px;
  user-select: none;
}

.mod-kbd {
  padding: 2px 7px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: var(--ctrl-bg);
  color: var(--text);
  font-size: var(--guide-fs-meta);
  line-height: 1.35;
}

.mod-advanced {
  padding: 11px 14px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 48%, transparent);
}

.mod-advanced summary {
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: var(--guide-fs-text);
  font-weight: 600;
  color: var(--muted);
}

.mod-adv-body {
  padding-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.mod-adv-ul {
  margin: 0;
  padding-left: 19px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: var(--guide-fs-text);
  line-height: 1.65;
  color: var(--guide-ink-body);
}
</style>
