<script setup lang="ts">
import { triggerDownload } from '@/components/modals/download';
import { computed, onBeforeUnmount, ref } from 'vue';
import type { EChartsCoreOption } from 'echarts/core';
import { APP_BRAND_NAME } from '@/data/app-branding';
import {
  CORPUS_FAMILY_BREAKDOWN,
  ENGINE_LOADING_ENDPOINTS,
  EXCLUDED_CORPUS_HYGIENE_RULES,
  FRONTEND_AND_ROBUSTNESS_SPECS,
  FULL_CORPUS_INVENTORY,
  FULL_MODEL_ZOO,
  IPA32_FEATURE_SPECS,
  M33_PARAMETER_SPECS,
  MODEL_ARCHITECTURE_LAYERS,
  MODEL_TRAINING_RECIPES_DETAIL,
  MODEL_TRAINING_REPORT_META,
  REPORT_LIMITATIONS,
  RETRAINING_RECIPES,
  RUNTIME_DSP_GUARD_SPECS,
  SELF_TRAINED_MODEL_SPECS,
  SELF_TRAINED_MODEL_TOTALS,
  SELF_TRAINED_ONNX_CONTRACTS,
  TRACT2AREA_ZONE_METRICS,
  TRAINING_CURVES,
  UCLA_EGG_7LANG_ROWS,
  USC_EMA_TEACHER_VS_M27_ROWS,
  VOCODER_FULL_BENCHMARK_ROWS,
  VOCODER_ORT_PARITY_ROWS,
  VOCODER_VOQS_8PRESET_ROWS,
  VOX2ALIGN_VERSION_COMPARE,
  VOX2SPK_ABLATION_ROWS,
  buildTrainingReportMarkdown,
  type CorpusRow,
  type Ipa32FeatureSpec,
  type M33ParamSpec,
} from '@/data/model-training-report';
import { useWorkbenchStore } from '@/stores/workbench';
import IconSvg from '@/components/common/IconSvg.vue';
import TechChart, { type ChartThemeTokens } from '@/components/charts/TechChart.vue';
import ModelArchDiagrams from '@/components/model-report/ModelArchDiagrams.vue';

const store = useWorkbenchStore();
const reportScrollRef = ref<HTMLElement | null>(null);
const activeSec = ref('repOverview');
const corpusFilter = ref<'全部' | CorpusRow['category']>('全部');
const corpusSearch = ref('');
const selectedRecipeId = ref<string>(MODEL_TRAINING_RECIPES_DETAIL[0].id);
const showAllRecipes = ref(false);
const m33Filter = ref<'全部' | M33ParamSpec['group']>('全部');
const ipa32Filter = ref<'全部' | Ipa32FeatureSpec['group']>('全部');
const lossCurveId = ref<string>(TRAINING_CURVES.lossCurves[0].id);
const copiedId = ref<string | null>(null);

const NAV_ITEMS = [
  { id: 'repOverview', icon: 'cpu', label: '1. Core 1.0.0 7 模型体系' },
  { id: 'repSpace', icon: 'sliders', label: '2. 33D M33 与 32D IPA' },
  { id: 'repArch', icon: 'stage', label: '3. 前端、架构与拓扑' },
  { id: 'repTraining', icon: 'settings', label: '4. 7 模训练与 DSP 守卫' },
  { id: 'repDatasets', icon: 'folder-open', label: '5. 原始语料与物理数据' },
  { id: 'repBenchmarks', icon: 'reconstruct', label: '6. M33 收敛与实测评测' },
  { id: 'repEngine', icon: 'book', label: '7. ONNX 契约与换模指南' },
] as const;

const visibleTrainingRecipes = computed(() =>
  showAllRecipes.value
    ? MODEL_TRAINING_RECIPES_DETAIL
    : MODEL_TRAINING_RECIPES_DETAIL.filter((r) => r.id === selectedRecipeId.value),
);

const CORPUS_CATEGORIES: ReadonlyArray<'全部' | CorpusRow['category']> = [
  '全部',
  '本地物理合成',
  '开源朗读语料',
  '受限授权语料',
  '研究情感/表现语料',
  '研究歌唱/特殊发声',
  '独立盲测/自录评测',
  '派生任务缓存',
];

const IPA32_GROUPS: ReadonlyArray<'全部' | Ipa32FeatureSpec['group']> = [
  '全部',
  '基础类别 (3)',
  '构音部位 (10)',
  '构音方式 (8)',
  '嗓音与元音 (5)',
  '严式扩展 (6)',
];

const M33_GROUPS: ReadonlyArray<'全部' | M33ParamSpec['group']> = [
  '全部',
  '声道 20 维',
  '声源 13 维',
  '外置宽域基频',
];

const filteredCorpus = computed(() => {
  const byCategory =
    corpusFilter.value === '全部'
      ? FULL_CORPUS_INVENTORY
      : FULL_CORPUS_INVENTORY.filter((c) => c.category === corpusFilter.value);
  const q = corpusSearch.value.trim().toLowerCase();
  if (!q) return byCategory;
  return byCategory.filter((c) =>
    `${c.name} ${c.scale} ${c.durationOrSpk} ${c.usedBy} ${c.notes} ${c.sourceNote ?? ''}`
      .toLowerCase()
      .includes(q),
  );
});

const filteredM33 = computed(() =>
  m33Filter.value === '全部'
    ? M33_PARAMETER_SPECS
    : M33_PARAMETER_SPECS.filter((p) => p.group === m33Filter.value),
);

const filteredIpa32 = computed(() =>
  ipa32Filter.value === '全部'
    ? IPA32_FEATURE_SPECS
    : IPA32_FEATURE_SPECS.filter((f) => f.group === ipa32Filter.value),
);

const activeLossCurve = computed(
  () => TRAINING_CURVES.lossCurves.find((c) => c.id === lossCurveId.value) ?? TRAINING_CURVES.lossCurves[0],
);

function scrollToId(id: string): void {
  activeSec.value = id;
  const scroller = reportScrollRef.value;
  if (!scroller) return;
  const target = scroller.querySelector<HTMLElement>(`#${id}`);
  if (!target) return;
  const scrollerRect = scroller.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const top = scroller.scrollTop + (targetRect.top - scrollerRect.top) - 14;
  scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
}

let scrollRaf = 0;
function onReportScroll(): void {
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    const scroller = reportScrollRef.value;
    if (!scroller) return;
    const topEdge = scroller.getBoundingClientRect().top;
    let current = NAV_ITEMS[0].id as string;
    for (const item of NAV_ITEMS) {
      const el = scroller.querySelector<HTMLElement>(`#${item.id}`);
      if (el && el.getBoundingClientRect().top - topEdge <= 96) {
        current = item.id;
      }
    }
    activeSec.value = current;
  });
}

onBeforeUnmount(() => {
  if (scrollRaf) cancelAnimationFrame(scrollRaf);
});

function downloadReportMd(): void {
  const blob = new Blob([buildTrainingReportMarkdown()], { type: 'text/markdown;charset=utf-8' });
  triggerDownload(blob, 'VoxFigura_M33_Technical_Report.md');
}

async function copyCode(id: string, text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    copiedId.value = id;
    store.pushToast('已复制训练命令到剪贴板', 'success', 1800);
    setTimeout(() => {
      if (copiedId.value === id) copiedId.value = null;
    }, 1800);
  } catch {
    store.pushToast('复制失败，请手动选中文本复制', 'warning', 2200);
  }
}

/* ============================================================================
 * M33 Verified ECharts Builders (Real JSONL Curves, Physical & 24k Gates)
 * ============================================================================ */

function baseTooltip(t: ChartThemeTokens) {
  return {
    backgroundColor: t.tooltipBg,
    borderColor: t.border,
    borderWidth: 1,
    textStyle: { color: t.text, fontSize: 12 },
  };
}

function baseLegend(t: ChartThemeTokens) {
  return {
    top: 6,
    left: 'center',
    itemGap: 14,
    itemWidth: 16,
    itemHeight: 10,
    textStyle: { color: t.muted, fontSize: 11 },
  };
}

/** Chart 1: 7 Self-Trained Live Web ONNX Models — Params, Disk Size & ORT CPU Latency */
function buildOnnxBudgetChart(t: ChartThemeTokens): EChartsCoreOption {
  const names = SELF_TRAINED_MODEL_SPECS.map((m) => m.name);
  return {
    tooltip: { ...baseTooltip(t), trigger: 'axis', axisPointer: { type: 'shadow' } },
    legend: baseLegend(t),
    grid: { left: 56, right: 60, top: 72, bottom: 72 },
    xAxis: {
      type: 'category',
      data: names,
      axisLabel: { color: t.muted, fontSize: 10.5, rotate: 18, interval: 0 },
      axisLine: { lineStyle: { color: t.border } },
    },
    yAxis: [
      {
        type: 'value',
        name: '体积 (MiB) / 参数 (M)',
        nameGap: 14,
        nameTextStyle: { color: t.muted, fontSize: 11, align: 'left', padding: [0, 0, 0, -24] },
        axisLabel: { color: t.muted, fontSize: 11 },
        splitLine: { lineStyle: { color: t.gridLine } },
      },
      {
        type: 'value',
        name: 'ORT CPU 延迟 (ms)',
        nameGap: 14,
        nameTextStyle: { color: t.muted, fontSize: 11, align: 'right', padding: [0, -18, 0, 0] },
        axisLabel: { color: t.muted, fontSize: 11 },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: '磁盘体积 (MiB)',
        type: 'bar',
        barMaxWidth: 22,
        itemStyle: { color: t.series[0], borderRadius: [4, 4, 0, 0] },
        data: SELF_TRAINED_MODEL_SPECS.map((m) => m.sizeMb),
      },
      {
        name: '参数量 (M)',
        type: 'bar',
        barMaxWidth: 22,
        itemStyle: { color: t.series[1], borderRadius: [4, 4, 0, 0] },
        data: SELF_TRAINED_MODEL_SPECS.map((m) => m.paramsM),
      },
      {
        name: 'ORT CPU 耗时 (ms)',
        type: 'line',
        yAxisIndex: 1,
        smooth: true,
        symbol: 'circle',
        symbolSize: 7,
        lineStyle: { width: 2.4, color: t.series[2] },
        itemStyle: { color: t.series[2] },
        data: SELF_TRAINED_MODEL_SPECS.map((m) => m.cpuLatencyMs),
      },
    ],
  };
}

/** Chart 2: M33 Corpus Hours Breakdown (532.59 h Real + 464.45 h Physical) */
function buildCorpusHoursChart(t: ChartThemeTokens): EChartsCoreOption {
  const rows = [...CORPUS_FAMILY_BREAKDOWN].reverse();
  return {
    tooltip: {
      ...baseTooltip(t),
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params: unknown) => {
        const list = params as Array<{ name: string; value: number; dataIndex: number }>;
        const item = list[0];
        if (!item) return '';
        const src = rows[item.dataIndex];
        return `<b>${item.name}</b><br/>${src.group}：<b>${item.value.toFixed(2)} 小时</b>`;
      },
    },
    grid: { left: 196, right: 56, top: 20, bottom: 30 },
    xAxis: {
      type: 'value',
      name: '小时 (h)',
      axisLabel: { color: t.muted, fontSize: 11 },
      splitLine: { lineStyle: { color: t.gridLine } },
    },
    yAxis: {
      type: 'category',
      data: rows.map((r) => r.name),
      axisLabel: { color: t.text, fontSize: 10.5, interval: 0 },
      axisLine: { lineStyle: { color: t.border } },
    },
    series: [
      {
        name: '入训有效时长 (h)',
        type: 'bar',
        barWidth: 14,
        label: {
          show: true,
          position: 'right',
          distance: 5,
          color: t.muted,
          fontSize: 10,
          formatter: (p: { value: unknown }) => `${Number(p.value).toFixed(1)} h`,
        },
        data: rows.map((r) => ({
          value: r.hours,
          itemStyle: {
            color: r.group.startsWith('真人') ? t.series[0] : t.series[1],
            borderRadius: [0, 4, 4, 0],
          },
        })),
      },
    ],
  };
}

/** Chart 3: Real JSONL Convergence Curve (Switchable across 5 M33 runs) */
function buildTrainingCurveChart(t: ChartThemeTokens): EChartsCoreOption {
  const curve = activeLossCurve.value;
  return {
    tooltip: { ...baseTooltip(t), trigger: 'axis' },
    grid: { left: 60, right: 28, top: 44, bottom: 42 },
    xAxis: {
      type: 'category',
      name: '训练步数',
      nameLocation: 'middle',
      nameGap: 24,
      nameTextStyle: { color: t.muted, fontSize: 11 },
      data: curve.steps.map((s) => `${(s / 1000).toFixed(s < 1000 ? 2 : 1)}k`),
      axisLabel: { color: t.muted, fontSize: 10.5 },
      axisLine: { lineStyle: { color: t.border } },
    },
    yAxis: {
      type: 'value',
      name: curve.unit,
      nameGap: 12,
      nameTextStyle: { color: t.muted, fontSize: 11, align: 'left', padding: [0, 0, 0, -20] },
      scale: true,
      axisLabel: { color: t.muted, fontSize: 11 },
      splitLine: { lineStyle: { color: t.gridLine } },
    },
    series: [
      {
        name: curve.label,
        type: 'line',
        smooth: true,
        symbol: 'circle',
        symbolSize: 7,
        lineStyle: { width: 2.6, color: t.series[0] },
        itemStyle: { color: t.series[0] },
        areaStyle: { color: t.series[0], opacity: 0.14 },
        label: {
          show: true,
          position: 'top',
          distance: 4,
          color: t.muted,
          fontSize: 9.5,
          formatter: (p: { dataIndex: number; value: unknown }) =>
            p.dataIndex === 0 || p.dataIndex === curve.steps.length - 1 ? String(p.value) : '',
        },
        data: curve.values,
      },
    ],
  };
}

/** Chart 4: Vox2Tract R2-Trill 33-Dim Exact R² (`outputs/models/inverter.json`) */
function buildM33PerDimR2Chart(t: ChartThemeTokens): EChartsCoreOption {
  const rows = [...TRAINING_CURVES.m33PerDimR2].reverse();
  return {
    tooltip: {
      ...baseTooltip(t),
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params: unknown) => {
        const list = params as Array<{ name: string; value: number; dataIndex: number }>;
        const item = list[0];
        if (!item) return '';
        const src = rows[item.dataIndex];
        return `<b>${item.name}</b>（${src.group}）<br/>R2-Trill (s=62k) R²：<b>${item.value.toFixed(4)}</b>`;
      },
    },
    grid: { left: 68, right: 48, top: 18, bottom: 28 },
    xAxis: {
      type: 'value',
      min: 0.3,
      max: 1.0,
      axisLabel: { color: t.muted, fontSize: 11 },
      splitLine: { lineStyle: { color: t.gridLine } },
    },
    yAxis: {
      type: 'category',
      data: rows.map((r) => r.dim),
      axisLabel: {
        color: t.text,
        fontSize: 10,
        interval: 0,
        fontFamily:
          (typeof document !== 'undefined'
            ? getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim()
            : '') || 'monospace',
      },
      axisLine: { lineStyle: { color: t.border } },
    },
    series: [
      {
        name: '33D 逐维 R²',
        type: 'bar',
        barWidth: 11,
        label: {
          show: true,
          position: 'right',
          distance: 5,
          color: t.muted,
          fontSize: 9.5,
          formatter: (p: { value: unknown }) => Number(p.value).toFixed(3),
        },
        data: rows.map((r) => ({
          value: r.val,
          itemStyle: {
            color: r.group === '声源' ? t.series[1] : t.series[0],
            borderRadius: [0, 4, 4, 0],
          },
        })),
      },
    ],
  };
}

/** Chart 5: Text2Prosody-Lite v3 (36k) 7-Language Validation Metrics */
function buildProsody7LangChart(t: ChartThemeTokens): EChartsCoreOption {
  const rows = TRAINING_CURVES.prosody7Lang;
  return {
    tooltip: { ...baseTooltip(t), trigger: 'axis', axisPointer: { type: 'shadow' } },
    legend: baseLegend(t),
    grid: { left: 52, right: 54, top: 72, bottom: 56 },
    xAxis: {
      type: 'category',
      data: rows.map((r) => r.domain.replace(' (', '\n(')),
      axisLabel: { color: t.muted, fontSize: 10, interval: 0, lineHeight: 13 },
      axisLine: { lineStyle: { color: t.border } },
    },
    yAxis: [
      {
        type: 'value',
        name: '时长 MAE (ms) ↓',
        nameGap: 14,
        max: 48,
        nameTextStyle: { color: t.muted, fontSize: 11, align: 'left', padding: [0, 0, 0, -24] },
        axisLabel: { color: t.muted, fontSize: 11 },
        splitLine: { lineStyle: { color: t.gridLine } },
      },
      {
        type: 'value',
        name: 'F0 相关系数 r ↑',
        nameGap: 14,
        min: 0.15,
        max: 1.0,
        nameTextStyle: { color: t.muted, fontSize: 11, align: 'right', padding: [0, -16, 0, 0] },
        axisLabel: { color: t.muted, fontSize: 11 },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: '音素时长 MAE (ms) ↓',
        type: 'bar',
        barMaxWidth: 24,
        itemStyle: { color: t.series[0], borderRadius: [4, 4, 0, 0] },
        label: { show: true, position: 'top', distance: 4, color: t.muted, fontSize: 9.5, formatter: '{c}' },
        data: rows.map((r) => r.durMaeMs),
      },
      {
        name: '半音 F0 Corr (r) ↑',
        type: 'line',
        yAxisIndex: 1,
        smooth: true,
        symbolSize: 8,
        lineStyle: { width: 2.5, color: t.series[1] },
        itemStyle: { color: t.series[1] },
        data: rows.map((r) => r.f0Corr),
      },
    ],
  };
}

/** Chart 6: Tract2Vox V5-Hybrid-TD-FIR (16k) vs Legacy V3.3 Head-to-Head */
function buildVocoderCompareChart(t: ChartThemeTokens): EChartsCoreOption {
  const rows = TRAINING_CURVES.vocoderHead2Head;
  return {
    tooltip: { ...baseTooltip(t), trigger: 'axis', axisPointer: { type: 'shadow' } },
    legend: baseLegend(t),
    grid: { left: 54, right: 24, top: 72, bottom: 58 },
    xAxis: {
      type: 'category',
      data: rows.map((r) => r.metric),
      axisLabel: { color: t.muted, fontSize: 10, rotate: 18, interval: 0 },
      axisLine: { lineStyle: { color: t.border } },
    },
    yAxis: {
      type: 'value',
      name: 'STOI / SpkCos ↑',
      min: 0.2,
      max: 1.0,
      nameGap: 14,
      nameTextStyle: { color: t.muted, fontSize: 11, align: 'left', padding: [0, 0, 0, -24] },
      axisLabel: { color: t.muted, fontSize: 11 },
      splitLine: { lineStyle: { color: t.gridLine } },
    },
    series: [
      {
        name: '上代生产 legacy_v3 (V3.3)',
        type: 'bar',
        barMaxWidth: 20,
        itemStyle: { color: t.series[2], borderRadius: [4, 4, 0, 0] },
        label: { show: true, position: 'top', distance: 4, color: t.muted, fontSize: 9.2 },
        data: rows.map((r) => r.legacy),
      },
      {
        name: 'V5-Hybrid-TD-FIR (16k)',
        type: 'bar',
        barMaxWidth: 20,
        itemStyle: { color: t.series[0], borderRadius: [4, 4, 0, 0] },
        label: { show: true, position: 'top', distance: 4, color: t.text, fontSize: 9.2 },
        data: rows.map((r) => r.v5),
      },
    ],
  };
}

/** Chart 7: USC-TIMIT 8-Channel EMA Blind Correlation (M27 vs M33) */
function buildUscEmaCompareChart(t: ChartThemeTokens): EChartsCoreOption {
  const rows = TRAINING_CURVES.uscEma8ChCompare;
  return {
    tooltip: { ...baseTooltip(t), trigger: 'item' },
    legend: baseLegend(t),
    radar: {
      radius: '55%',
      center: ['50%', '57%'],
      splitNumber: 4,
      axisNameGap: 8,
      axisName: { color: t.text, fontSize: 10.5, fontWeight: 600 },
      splitLine: { lineStyle: { color: t.gridLine } },
      splitArea: { areaStyle: { color: ['transparent', t.gridLine] } },
      axisLine: { lineStyle: { color: t.border } },
      indicator: rows.map((r) => ({ name: r.axis, max: 0.8 })),
    },
    series: [
      {
        type: 'radar',
        symbol: 'circle',
        symbolSize: 5,
        data: [
          {
            value: rows.map((r) => r.m33),
            name: 'M33 (8 通道均值 |r|=0.5745)',
            lineStyle: { width: 2.5, color: t.series[0] },
            itemStyle: { color: t.series[0] },
            areaStyle: { color: t.series[0], opacity: 0.2 },
          },
          {
            value: rows.map((r) => r.m27),
            name: 'M27 基线 (均值 |r|=0.5704)',
            lineStyle: { width: 1.8, type: 'dashed', color: t.series[2] },
            itemStyle: { color: t.series[2] },
            areaStyle: { color: t.series[2], opacity: 0.08 },
          },
        ],
      },
    ],
  };
}
</script>

<template>
  <div class="settings-view">
    <!-- Left Technical Report Navigation -->
    <aside class="set-nav">
      <button
        type="button"
        class="btn primary"
        style="margin-bottom: 6px; justify-content: flex-start"
        @click="store.closeOverlay()"
      >
        <IconSvg name="arrow-left" :size="13" />
        <span>返回工作台 (Esc)</span>
      </button>
      <button
        type="button"
        class="btn sm"
        style="margin-bottom: 8px; justify-content: flex-start"
        @click="store.openOverlay('about')"
      >
        <IconSvg name="info" :size="13" />
        <span>前往关于{{ APP_BRAND_NAME }}</span>
      </button>

      <div class="rep-nav-caption">M33 技术报告导航</div>
      <button
        v-for="item in NAV_ITEMS"
        :key="item.id"
        type="button"
        class="btn rep-nav-item"
        :class="{ active: activeSec === item.id }"
        @click="scrollToId(item.id)"
      >
        <IconSvg :name="item.icon" :size="13" />
        <span>{{ item.label }}</span>
      </button>

      <div class="rep-nav-footer">
        <button type="button" class="btn sm" style="width: 100%" @click="store.openOverlay('settings', 'engine')">
          <IconSvg name="sliders" :size="12" />
          <span>打开本地模型矩阵</span>
        </button>
        <button type="button" class="btn sm" style="width: 100%" @click="downloadReportMd">
          <IconSvg name="download" :size="12" />
          <span>导出 M33 报告 (MD)</span>
        </button>
      </div>
    </aside>

    <!-- Main Report Body -->
    <section ref="reportScrollRef" class="set-content" @scroll="onReportScroll">
      <div class="set-full-pane rep-pane">
        <!-- Chapter 1: Core 1.0.0 7 Self-Trained Live Models Overview -->
        <div id="repOverview" class="panel">
          <div class="p-head">
            <span>{{ APP_BRAND_NAME }} · 模型训练与技术报告</span>
            <span class="tree-tag mono">{{ MODEL_TRAINING_REPORT_META.version }}</span>
          </div>
          <div class="p-body rep-body">
            <div class="editorial-card rep-hero-card selectable">
              <strong style="font-size: 1.06rem">{{ MODEL_TRAINING_REPORT_META.suiteName }}</strong>
              <p class="muted rep-p">{{ MODEL_TRAINING_REPORT_META.updatedNote }}</p>
              <div class="rep-kpi-grid">
                <div class="rep-kpi-box">
                  <span class="muted">网页端上线自研纯 ONNX</span>
                  <strong class="mono">{{ SELF_TRAINED_MODEL_TOTALS.count }} 模 · {{ SELF_TRAINED_MODEL_TOTALS.totalSizeText }}</strong>
                  <span class="muted">{{ SELF_TRAINED_MODEL_TOTALS.totalParamsText }} 参数 · 全量 FP16s 零 PyTorch</span>
                </div>
                <div class="rep-kpi-box">
                  <span class="muted">实录与物理合成分片规模</span>
                  <strong class="mono">532.59 h 真人实录 + 464.45 h 物理</strong>
                  <span class="muted">含 105.72 h 严式 IPA 抗室内噪声对齐 · 9,323 条稀有发声态</span>
                </div>
                <div class="rep-kpi-box">
                  <span class="muted">物理控制与 IPA 特征系统</span>
                  <strong class="mono">33D M33 · 分析 20–1200 Hz</strong>
                  <span class="muted">20D R21 + 13D G2019 · v1.0.1/v1.0.2 合成扩展至 3200 Hz</span>
                </div>
                <div class="rep-kpi-box">
                  <span class="muted">24 kHz V5-Hybrid-TD-FIR 门禁</span>
                  <strong class="mono">PT Mel24 0.51084 · L24 0.9086</strong>
                  <span class="muted">ONNX 0.51115 / 0.9079 · 纯时域 FIR · E2E corr 0.999999</span>
                </div>
              </div>
            </div>

            <!-- M33 Dual-Path Pipeline Topology SVG -->
            <div class="rep-svg-box">
              <div class="param-sec-title">
                <span>VoxFigura Core 1.0.0 全链路拓扑（网页端上线自研 7 模矩阵）</span>
                <span class="mono muted">50 Hz 33D M33 Physical Bridge → 24 kHz / 48 kHz</span>
              </div>
              <svg class="rep-flow-svg" viewBox="0 0 980 230" role="img" aria-label="VoxFigura Core 1.0.0 自研 7 模型全链路拓扑图">
                <defs>
                  <marker id="repArrM33" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="currentColor" />
                  </marker>
                </defs>
                <!-- Left: Input Signals & Features -->
                <rect x="12" y="14" width="194" height="86" rx="8" class="svg-node" />
                <text x="109" y="38" class="svg-title">链路 A · 音频输入与声学前端</text>
                <text x="109" y="56" class="svg-sub">16 kHz 单声道语音（可选前端降噪）</text>
                <text x="109" y="72" class="svg-sub">165D 声学 + 4D WideF0 (20–1200 Hz)</text>
                <text x="109" y="88" class="svg-sub">80-Mel 类 CMN 跨发声态声纹特征</text>

                <rect x="12" y="122" width="194" height="90" rx="8" class="svg-node" />
                <text x="109" y="146" class="svg-title">链路 B · 多语与严式 IPA</text>
                <text x="109" y="164" class="svg-sub">中 / 英 / 日 / 韩 / 阿 / 波斯 / [IPA]</text>
                <text x="109" y="180" class="svg-sub">32 维严式特征 + 4 维塞音阶段</text>
                <text x="109" y="196" class="svg-sub">252 音标集闭塞/送气/颤音构型库</text>

                <!-- Mid-Left: 5 Self-Trained Analysis & Planning Models -->
                <rect x="246" y="12" width="234" height="36" rx="8" class="svg-node primary" />
                <text x="363" y="29" class="svg-title">Vox2Tract-Lite (12.04M)</text>
                <text x="363" y="42" class="svg-sub">8L Conformer → 33D + 65 段声道截面积</text>

                <rect x="246" y="54" width="234" height="36" rx="8" class="svg-node" />
                <text x="363" y="71" class="svg-title">Vox2Align-Lite v2 · v3_robust (19.29M)</text>
                <text x="363" y="84" class="svg-sub">10L Conformer · 105.72h 抗噪声 252 严式对齐</text>

                <rect x="246" y="96" width="234" height="34" rx="8" class="svg-node accent" />
                <text x="363" y="112" class="svg-title">Vox2Spk-Lite v3 (4.60M)</text>
                <text x="363" y="125" class="svg-sub">ECAPA-TDNN → 512D 跨发声态解耦声纹</text>

                <rect x="246" y="138" width="234" height="36" rx="8" class="svg-node" />
                <text x="363" y="155" class="svg-title">Text2Prosody-Lite v3 (6.37M)</text>
                <text x="363" y="168" class="svg-sub">多语时长 + 长音 + 3 点相对半音 F0</text>

                <rect x="246" y="180" width="234" height="38" rx="8" class="svg-node accent" />
                <text x="363" y="197" class="svg-title">IPA2Tract-Lite v4 (11.11M)</text>
                <text x="363" y="211" class="svg-sub">qTA 基线 + Tract2Area v2 (1.51M)</text>

                <!-- Center: Physical 33D Bridge -->
                <rect x="520" y="44" width="184" height="134" rx="10" class="svg-node primary" />
                <text x="612" y="72" class="svg-title">33D M33 物理桥梁</text>
                <text x="612" y="94" class="svg-sub">20D R21 声道 (含 TRX/TRY/LH)</text>
                <text x="612" y="112" class="svg-sub">13D G2019 (DP/SKEW/REG/SHIM)</text>
                <text x="612" y="130" class="svg-sub">外置 F0 (训 20–1200 / ≤3200 Hz)</text>
                <text x="612" y="152" class="svg-sub">工作台 / 声道重建 / 编曲工作台</text>
                <text x="612" y="168" class="svg-sub">发声调音台 14D VoQS 连续控制</text>

                <!-- Right: Renderers -->
                <rect x="744" y="24" width="224" height="78" rx="8" class="svg-node primary" />
                <text x="856" y="48" class="svg-title">Tract2Vox-Lite V5 (22.75M)</text>
                <text x="856" y="66" class="svg-sub">Conformer 复数 Vocos + 纯时域 FIR</text>
                <text x="856" y="84" class="svg-sub">24 kHz 直出 / 48 kHz 工程重采样</text>

                <rect x="744" y="122" width="224" height="68" rx="8" class="svg-node subtle" />
                <text x="856" y="148" class="svg-title">VocalTractLab 2.4 原生 R21</text>
                <text x="856" y="166" class="svg-sub">65 截面 200 Hz 空气动力学求解</text>
                <text x="856" y="181" class="svg-sub">48 kHz 整数采样物理对照渲染</text>

                <!-- Arrows -->
                <path d="M 206 38 L 242 30" class="svg-arrow" marker-end="url(#repArrM33)" />
                <path d="M 206 58 L 242 72" class="svg-arrow" marker-end="url(#repArrM33)" />
                <path d="M 206 82 L 242 112" class="svg-arrow" marker-end="url(#repArrM33)" />
                <path d="M 206 154 L 242 156" class="svg-arrow" marker-end="url(#repArrM33)" />
                <path d="M 206 184 L 242 198" class="svg-arrow" marker-end="url(#repArrM33)" />
                <path d="M 480 30 L 516 74" class="svg-arrow" marker-end="url(#repArrM33)" />
                <path d="M 480 72 L 516 92" class="svg-arrow dashed" marker-end="url(#repArrM33)" />
                <path d="M 480 198 L 516 142" class="svg-arrow" marker-end="url(#repArrM33)" />
                <path d="M 480 113 L 502 113 L 502 14 L 722 14 L 722 46 L 740 46" class="svg-arrow dashed" marker-end="url(#repArrM33)" />
                <path d="M 704 88 L 740 66" class="svg-arrow" marker-end="url(#repArrM33)" />
                <path d="M 704 134 L 740 152" class="svg-arrow dashed" marker-end="url(#repArrM33)" />
              </svg>
            </div>

            <TechChart
              title="图 1 · 网页端上线自研 7 项纯 ONNX 模型体积、参数量与 CPU 延迟"
              subtitle="7 项自研 ONNX 模型合计 77.67 M 参数、149.20 MiB（均取线上 .cache/custom-models/m33_v1 实测，Tract2Vox V5 纯 ORT 38.66 ms / 全链 E2E 110.78 ms）"
              badge="7 自研 ONNX · 149.20 MiB"
              :height="315"
              :option-builder="buildOnnxBudgetChart"
              :caption="MODEL_TRAINING_REPORT_META.cpuBenchmarkProtocol"
            />

            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>M33 · 24 kHz 网页端上线自研 7 模总览表（对应 .cache/local-model-registry.json 实装槽位）</span>
                <span class="mono muted">m33_v1 · Pure ONNX Runtime (FP16s)</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>模型名</th>
                      <th>分层定位</th>
                      <th>核心网络结构</th>
                      <th>参数量</th>
                      <th>导出体积</th>
                      <th>训练周期</th>
                      <th>网页端实际使用模块</th>
                      <th>实测核心指标</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="m in FULL_MODEL_ZOO" :key="m.name">
                      <td class="mono"><strong>{{ m.name }}</strong></td>
                      <td><span class="tree-tag">{{ m.tier }}</span></td>
                      <td>{{ m.arch }}</td>
                      <td class="mono">{{ m.params }}</td>
                      <td class="mono">{{ m.weightSize }}</td>
                      <td class="mono">{{ m.schedule }}</td>
                      <td>{{ m.webUsage }}</td>
                      <td class="muted">{{ m.metrics }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        <!-- Chapter 2: 33D M33 Physical Space & 32D IPA Feature System -->
        <div id="repSpace" class="panel">
          <div class="p-head">
            <span>2. 33 维 M33 物理控制空间与 32 维严式 IPA 特征</span>
            <span class="tree-tag mono">33D M33 + WideF0 · 32D IPA</span>
          </div>
          <div class="p-body rep-body">
            <div class="settings-grid-2 selectable">
              <div class="editorial-card rep-card">
                <strong>M33 解耦控制空间与三采样率帧同步</strong>
                <ul class="rep-ul">
                  <li><strong>20 维 R21 声道（0..19）</strong>：在原 17 维基础上释放独立舌根前后 <code class="mono">TRX</code>、高低 <code class="mono">TRY</code> 与独立喉位高度 <code class="mono">LH</code>，精细刻画咽化、ATR/RTR 及喉位偏高/偏低音色。</li>
                  <li><strong>13 维 G2019 声源（20..32）+ 宽域 F0</strong>：新增周期倍增 <code class="mono">DP</code>、脉冲偏度 <code class="mono">SKEW</code>、发声声区 <code class="mono">REG</code>、气声湍流 <code class="mono">ASP_G</code>、噪声频谱倾斜 <code class="mono">ASP_TILT</code> 与正交 <code class="mono">SHIM</code>；外置 F0 平滑外延至 <code class="mono">20–1200 Hz</code>（VTL 声门保留 40–600 Hz）。</li>
                  <li><strong>三采样率精准对齐</strong>：16 kHz / hop 320 生成 50 Hz 神经控制；VTL 2.4 以 200 Hz (5 ms) 步进，Tract2Vox 在 100 Hz (hop 240) iSTFT 直出 24 kHz 并支持 48 kHz 整数采样导出。</li>
                </ul>
              </div>
              <div class="editorial-card rep-card">
                <strong>32 维严式 IPA 特征与 108 维塞音构音阶段条件</strong>
                <ul class="rep-ul">
                  <li><strong>PHON_FEAT_NAMES_32（0..31）</strong>：在 22 维基础发音特征之上增加 10 维严式特征分辨率（齿音、咝音、小舌、咽音、成音节、无声除阻、音段级气声/嘎裂声、声门气流机制与软腭吸气音啧音气流机制）。</li>
                  <li><strong>252 音标集与 108 维构音条件</strong>：<code class="mono">IPA2Tract-Lite v4</code> 引入 <code class="mono">phase4 [closure, release, aspiration, voiced]</code>（cond_108），匹配 <code class="mono">canonical_m33_poses_narrow.json</code> 78 键真最小面积闭塞构型与 80 键送气构型。</li>
                  <li><strong>Xu Yi 3 阶临界阻尼 qTA 基线</strong>：训练与推理共用同一解析过滤器，在塞音持阻段切换高刚度时间常数，兼顾 40–60 ms 短促清塞成阻紧度与 C² 连续光滑。</li>
                </ul>
              </div>
            </div>

            <!-- 33D M33 + External Wide-Range F0 Parameter Table -->
            <div class="rep-table-card selectable">
              <div class="rep-filter-bar">
                <strong>33 维 M33 物理控制参数与外置宽域 F0 表（{{ filteredM33.length }} / {{ M33_PARAMETER_SPECS.length }} 项）</strong>
                <div class="rep-filter-pills">
                  <button
                    v-for="tab in M33_GROUPS"
                    :key="tab"
                    type="button"
                    class="btn xs"
                    :class="{ active: m33Filter === tab }"
                    @click="m33Filter = tab"
                  >
                    {{ tab }}
                  </button>
                </div>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>下标</th>
                      <th>缩写</th>
                      <th>分组</th>
                      <th>下界</th>
                      <th>上界</th>
                      <th>中立值</th>
                      <th>单位</th>
                      <th>归一化</th>
                      <th>生理与声学意义</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="p in filteredM33" :key="p.idx">
                      <td class="mono">{{ p.idx === 33 ? '外置' : p.idx }}</td>
                      <td class="mono"><strong>{{ p.code }}</strong></td>
                      <td><span class="tree-tag">{{ p.group }}</span></td>
                      <td class="mono">{{ p.min }}</td>
                      <td class="mono">{{ p.max }}</td>
                      <td class="mono muted">{{ p.neutral }}</td>
                      <td class="mono">{{ p.unit }}</td>
                      <td class="mono muted">{{ p.norm }}</td>
                      <td class="muted">{{ p.meaning }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <!-- 32D Universal IPA Feature Table -->
            <div class="rep-table-card selectable">
              <div class="rep-filter-bar">
                <strong>32 维严式国际音标发音特征表（{{ filteredIpa32.length }} / 32 维）</strong>
                <div class="rep-filter-pills">
                  <button
                    v-for="grp in IPA32_GROUPS"
                    :key="grp"
                    type="button"
                    class="btn xs"
                    :class="{ active: ipa32Filter === grp }"
                    @click="ipa32Filter = grp"
                  >
                    {{ grp }}
                  </button>
                </div>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>下标</th>
                      <th>特征键名</th>
                      <th>分组</th>
                      <th>取值</th>
                      <th>代表音标</th>
                      <th>语音学意义</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="f in filteredIpa32" :key="f.idx">
                      <td class="mono">{{ f.idx }}</td>
                      <td class="mono"><strong>{{ f.key }}</strong></td>
                      <td><span class="tree-tag">{{ f.group }}</span></td>
                      <td class="mono">{{ f.range }}</td>
                      <td class="mono">{{ f.examples }}</td>
                      <td class="muted">{{ f.meaning }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        <!-- Chapter 3: Shared Frontends, 7-Model Neural Architectures & Topology -->
        <div id="repArch" class="panel">
          <div class="p-head">
            <span>3. 共享声学前端、7 项自研 M33 神经网络架构与拓扑图</span>
            <span class="tree-tag mono">Hybrid Physical-Neural Architecture</span>
          </div>
          <div class="p-body rep-body">
            <div class="rep-frontend-grid selectable">
              <div v-for="fe in FRONTEND_AND_ROBUSTNESS_SPECS" :key="fe.id" class="editorial-card rep-card">
                <div class="param-sec-title">
                  <strong>{{ fe.title }}</strong>
                  <span class="tree-tag mono">{{ fe.badge }}</span>
                </div>
                <div class="rep-formula-pill mono">{{ fe.formulaOrSpec }}</div>
                <ul class="rep-ul">
                  <li v-for="(dt, di) in fe.details" :key="di">{{ dt }}</li>
                </ul>
                <span class="muted mono" style="font-size: 0.78rem">{{ fe.sourcePath }}</span>
              </div>
            </div>

            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>自研 7 模型实测层数与模块规模对照（基于 PyTorch 模型类统计）</span>
                <span class="mono muted">Conv1d / ConvTranspose1d / Conformer / BiGRU / ResMLP</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>模型</th>
                      <th>阶段</th>
                      <th>精确参数量</th>
                      <th>架构家族</th>
                      <th>CNN 卷积层</th>
                      <th>RNN 层</th>
                      <th>Attention / Conformer</th>
                      <th>Linear 层</th>
                      <th>设计核心</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="a in MODEL_ARCHITECTURE_LAYERS" :key="a.name">
                      <td class="mono"><strong>{{ a.name }}</strong></td>
                      <td>{{ a.stage }}</td>
                      <td class="mono">{{ a.params }}</td>
                      <td class="mono">{{ a.family }}</td>
                      <td class="mono">{{ a.cnn }}</td>
                      <td class="mono">{{ a.rnn }}</td>
                      <td class="mono">{{ a.attention }}</td>
                      <td class="mono">{{ a.linear }}</td>
                      <td class="muted">{{ a.highlight }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <ModelArchDiagrams />
          </div>
        </div>

        <!-- Chapter 4: 7-Model Training Recipes & v1.0.1/v1.0.2 Runtime DSP Guards -->
        <div id="repTraining" class="panel">
          <div class="p-head">
            <span>4. 自研 7 模型训练配方、数学目标与 v1.0.1/v1.0.2 运行时 DSP 守卫</span>
            <span class="tree-tag mono">Exact Loss Formulas · Optimization · Runtime Parity</span>
          </div>
          <div class="p-body rep-body">
            <div class="rep-table-card selectable">
              <div class="rep-filter-bar">
                <strong>逐模型完整训练脚本规格、优化超参与数学损失函数（核对源码直采）</strong>
                <div class="rep-filter-pills">
                  <button
                    v-for="r in MODEL_TRAINING_RECIPES_DETAIL"
                    :key="r.id"
                    type="button"
                    class="btn xs"
                    :class="{ active: !showAllRecipes && selectedRecipeId === r.id }"
                    @click="showAllRecipes = false; selectedRecipeId = r.id"
                  >
                    {{ r.name.split(' (')[0] }}
                  </button>
                  <button
                    type="button"
                    class="btn xs"
                    :class="{ active: showAllRecipes }"
                    @click="showAllRecipes = !showAllRecipes"
                  >
                    {{ showAllRecipes ? '单模聚焦' : '展开全部 7 模' }}
                  </button>
                </div>
              </div>

              <div class="rep-recipe-list">
                <div v-for="rec in visibleTrainingRecipes" :key="rec.id" class="editorial-card rep-card rep-recipe-card">
                  <div class="param-sec-title">
                    <strong style="font-size: 0.98rem">{{ rec.name }}</strong>
                    <span class="tree-tag mono">{{ rec.stageLabel }}</span>
                  </div>
                  <div class="rep-formula-pill mono">{{ rec.lossFormula }}</div>
                  <div class="rep-recipe-meta-grid">
                    <div><span class="muted">训练脚本与热启动：</span><span class="mono">{{ rec.scriptPath }}</span>；{{ rec.initSource }}</div>
                    <div><span class="muted">优化器与学习率：</span><span class="mono">{{ rec.optimizer }}</span>；{{ rec.lrSchedule }}</div>
                    <div><span class="muted">精度与批规模：</span>{{ rec.batchPrecision }}</div>
                    <div><span class="muted">总步数与梯度裁剪：</span>{{ rec.stepsAndClip }}</div>
                  </div>
                  <div class="settings-grid-2">
                    <div>
                      <strong class="rep-sub-heading">损失项逐项定义与权重</strong>
                      <ul class="rep-ul">
                        <li v-for="(lt, li) in rec.lossTerms" :key="li">{{ lt }}</li>
                      </ul>
                    </div>
                    <div>
                      <strong class="rep-sub-heading">采样配比与在线增广策略</strong>
                      <ul class="rep-ul">
                        <li v-for="(sa, si) in rec.samplingAndAug" :key="si">{{ sa }}</li>
                      </ul>
                    </div>
                  </div>
                  <div class="rep-callout-inline">
                    <IconSvg name="info" :size="14" />
                    <span><strong>消融与选型依据：</strong>{{ rec.ablationOrNotes }}</span>
                  </div>
                </div>
              </div>
            </div>

            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>v1.0.1 / v1.0.2 运行时物理与声学 DSP 守卫（桌面 Python + 浏览器 WebAssembly/WebDSP 同构）</span>
                <span class="mono muted">80–330 Hz 零额外计算 · 600–3200 Hz / &lt;80 Hz 扩展</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>守卫 / 解码机制</th>
                      <th>触发与生效频域</th>
                      <th>端侧同构实现</th>
                      <th>额外推理开销</th>
                      <th>信号处理原理与保护边界</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="dsp in RUNTIME_DSP_GUARD_SPECS" :key="dsp.id">
                      <td><strong>{{ dsp.name }}</strong></td>
                      <td class="mono">{{ dsp.triggerRange }}</td>
                      <td>{{ dsp.targetSide }}</td>
                      <td class="mono muted">{{ dsp.extraOnnxPass }}</td>
                      <td class="muted">{{ dsp.mechanism }}<br /><span class="mono" style="font-size: 0.76rem">{{ dsp.sourceRef }}</span></td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p class="muted rep-note-line">
                另附 V5 声码器标配物理后处理：当 <code class="mono">|LH| &gt; 0.15 cm</code> 时执行连续声道尺度共振峰偏移（<code class="mono">α = exp(0.22·sign(LH)·(|LH|−0.15)/0.85)</code>，谐波路 lifter=22 / 噪源路全谱搬移），并应用 <code class="mono">5–60 Pa</code> 软膝气动静音门控（最大膨胀 5 ms + 18 ms 汉宁平滑）。
              </p>
            </div>
          </div>
        </div>

        <!-- Chapter 5: M33 Training Corpus & Physical Data Inventory -->
        <div id="repDatasets" class="panel">
          <div class="p-head">
            <span>5. M33 训练原始语料与物理数据清单（含隔离与排除规范）</span>
            <span class="tree-tag mono">{{ FULL_CORPUS_INVENTORY.length }} 项原始与物理数据源 · 第三方原音不随包</span>
          </div>
          <div class="p-body rep-body">
            <div class="rep-chart-grid-2">
              <TechChart
                title="图 2 · M33 真人实录主库 (532.59 h) 与物理合成池 (464.45 h) 构成"
                subtitle="真人实录含 24 kHz A 轨 (174.39 h) + 16 kHz B 轨 (358.21 h)；物理合成含 R21+G2019 主库 234.52 h、SHIM×DP 专项 50.04 h 与 G2025 回放 179.89 h"
                badge="997.04 h 主库"
                :height="350"
                :option-builder="buildCorpusHoursChart"
                caption="另有 105.72 h 严式记音抗室内背景噪声对齐集、7.92 h (9,323 条) 24k 稀有发声态精编池、8.00 h 12 类颤音锚点与 51.67 h 神经重合成闭环自举集。"
              />
              <div class="editorial-card rep-card selectable" style="justify-content: space-between">
                <div>
                  <strong style="font-size: 1rem">M33 语料原名追溯、分级净化与盲测隔离规范</strong>
                  <ul class="rep-ul" style="margin-top: 8px">
                    <li><strong>532.59 h 洁净人类实录双轨汇总</strong>：KeSpeech 核实取自 <code class="mono">Phase 2 Clean</code>（92,921 Clean 筛出 81,776 训 / 129.18 h，按说话人哈希隔离 dev/test）；DoReCo 与 VoxAngeles 剔除非肺部气流语种后经 SwiftF0 对齐与零削波门控汇流。</li>
                    <li><strong>464.45 h VocalTractLab 2.4 物理合成池</strong>：R21 + G2019 主库（234.52 h）物理清除全部 <code class="mono">VENT!=0</code> 片段；SHIM × DP 正交与宽频带库（50.045 h）四象限解耦微扰与双脉冲，实现零串扰。</li>
                    <li><strong>7.92 h (9,323 条) 24 kHz 稀有发声态精编池</strong>：含 JVS（1,695）、UCLA（~1,200）、Expresso 耳语（1,396）、自录普通话四声（1,800 串接）与博士研究 ch0 左声道洁净麦克风切片（832 条，杜绝 EGG 串音）；博士跨发声态与呼麦严禁进入声纹训练。</li>
                    <li><strong>105.72 h 252 音标集严式对齐池</strong>：含 8-gate AISHELL-3 增补（+7.22 h / +7,053 条）与 27 个 Tier-A 纯肺部 VoxAngeles 分包（994 条进 IPA2Tract），零歌唱语料混入。</li>
                  </ul>
                </div>
                <div class="rep-callout-inline">
                  <IconSvg name="shield" :size="14" />
                  <span>所有第三方商业或学术受限音频均仅用于本地离线训练；软件发行包不携带原始训练音频与受限词典。</span>
                </div>
              </div>
            </div>

            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>显式排除语料与带宽屏蔽规范（Hygiene Exclusion Policy）</span>
                <span class="mono muted">严格剔除多说话人对话、金属嘶吼、非肺部啧音与盲测保留人</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>排除 / 隔离对象</th>
                      <th>排除语音学与声学理由</th>
                      <th>全仓执行策略</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="ex in EXCLUDED_CORPUS_HYGIENE_RULES" :key="ex.corpus">
                      <td class="mono"><strong>{{ ex.corpus }}</strong></td>
                      <td class="muted">{{ ex.reason }}</td>
                      <td>{{ ex.policy }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div class="rep-table-card selectable">
              <div class="rep-filter-bar">
                <strong>M33 训练与独立生理评测原始数据源全表（{{ filteredCorpus.length }} / {{ FULL_CORPUS_INVENTORY.length }} 项）</strong>
                <div class="rep-filter-controls">
                  <input
                    v-model="corpusSearch"
                    type="search"
                    class="inp rep-search-inp"
                    placeholder="按原数据集名、语种、模型或说明筛选…"
                    aria-label="筛选数据集"
                  />
                  <div class="rep-filter-pills">
                    <button
                      v-for="cat in CORPUS_CATEGORIES"
                      :key="cat"
                      type="button"
                      class="btn xs"
                      :class="{ active: corpusFilter === cat }"
                      @click="corpusFilter = cat"
                    >
                      {{ cat }}
                    </button>
                  </div>
                </div>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>数据集名称</th>
                      <th>类别</th>
                      <th>规模</th>
                      <th>时长 / 构成</th>
                      <th>服务模型</th>
                      <th>说明</th>
                      <th>来源链接</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="c in filteredCorpus" :key="c.name">
                      <td class="mono"><strong>{{ c.name }}</strong></td>
                      <td><span class="tree-tag">{{ c.category }}</span></td>
                      <td class="mono">{{ c.scale }}</td>
                      <td>{{ c.durationOrSpk }}</td>
                      <td class="mono">{{ c.usedBy }}</td>
                      <td class="muted">{{ c.notes }}</td>
                      <td class="rep-source-links">
                        <div v-if="c.sources?.length" class="rep-source-list">
                          <a
                            v-for="src in c.sources"
                            :key="src.url"
                            :href="src.url"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="rep-source-link"
                          >
                            {{ src.label }}
                          </a>
                        </div>
                        <div v-if="c.sourceNote" class="muted rep-source-note">{{ c.sourceNote }}</div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        <!-- Chapter 6: M33 Training Convergence & Evaluation Benchmarks -->
        <div id="repBenchmarks" class="panel">
          <div class="p-head">
            <span>6. M33 收敛曲线与独立实测评测结果</span>
            <span class="tree-tag mono">Verified JSONL & Physical Gates</span>
          </div>
          <div class="p-body rep-body">
            <!-- Real Sampled Training Loss Curve Switcher -->
            <div class="rep-table-card">
              <div class="rep-filter-bar">
                <strong>真实训练收敛轨迹采样（直接抽取自 outputs/metrics/*.jsonl）</strong>
                <div class="rep-filter-pills">
                  <button
                    v-for="lc in TRAINING_CURVES.lossCurves"
                    :key="lc.id"
                    type="button"
                    class="btn xs"
                    :class="{ active: lossCurveId === lc.id }"
                    @click="lossCurveId = lc.id"
                  >
                    {{ lc.label.split(' (')[0] }}
                  </button>
                </div>
              </div>
              <TechChart
                :title="`图 3 · ${activeLossCurve.label}`"
                subtitle="每个采样点均直接对应本地训练日志实测步数与损失收敛值"
                :badge="activeLossCurve.unit"
                :height="285"
                :revision="lossCurveId"
                :option-builder="buildTrainingCurveChart"
              />
            </div>

            <!-- 33D R2 & IPA2Tract v4 / Tract2Area Probe Cards -->
            <div class="rep-chart-grid-2">
              <TechChart
                title="图 4 · Vox2Tract R2-Trill 33 维声道与声源逐维实测 R²"
                subtitle="33 维总均值 R² = 0.7768（声道 20 维 0.7651 / 声源 13 维 0.7949）；RA 0.9648、TCX 0.9255、DP 0.8530、SHIM 0.7975"
                badge="R²(33)=0.7768 · s=62k"
                :height="540"
                :option-builder="buildM33PerDimR2Chart"
                caption="数据来自 outputs/models/inverter.json：学生版 Vox2Tract-Lite 104k 蒸馏实现 dev MAE=0.09238、33 维 R²=0.7299，USC-EMA 下颌开口 PCC 达 0.5012。"
              />
              <div class="rep-side-stack">
                <TechChart
                  title="图 5 · Text2Prosody-Lite v3 (36k) 7 语种时长与 F0 实测"
                  subtitle="148,622 训 / 18,260 验，val_score=2.8494，东京日语高低重音命中 100.0%"
                  badge="6.37M · ORT 7.30 ms"
                  :height="325"
                  :option-builder="buildProsody7LangChart"
                  caption="日语时长 MAE 17.84 ms、基频相关系数 r=0.8866；中文时长 MAE 22.31 ms、基频相关系数 r=0.7653；阿拉伯语与波斯语基频相关系数分别达 0.6838 与 0.6922。"
                />
                <div class="editorial-card rep-card selectable">
                  <strong>IPA2Tract-Lite v4 塞音闭塞探针 & Tract2Area-Proxy v2 精度</strong>
                  <ul class="rep-ul">
                    <li><strong>协同构音超越 qTA 基线 +25.11%</strong>：<code class="mono">val_mae33 = 0.06748</code>（Xu Yi qTA 基线 <code class="mono">0.09010</code>），ORT 前向数值误差仅 <code class="mono">5.2e-5</code>。</li>
                    <li><strong>塞音闭塞与清音段周期振动泄露抑制</strong>：全口腔闭塞期中位最小截面积收敛至 <code class="mono">0.0119 cm²</code>，全闭塞 6 区面积误差 <code class="mono">0.1885 cm²</code>，清音振幅 <code class="mono">RA</code> 中位数 <code class="mono">-0.0183</code>。</li>
                    <li><strong>Tract2Area-Proxy v2</strong>：100 万构型收敛 6 区均值 <code class="mono">R² = 0.99805</code>（鼻咽 <code class="mono">0.99992</code> / 舌背 <code class="mono">0.99919</code> / 咽壁 <code class="mono">0.99892</code>），紧缩区 <code class="mono">MAE = 0.00975 cm²</code>。</li>
                  </ul>
                </div>
                <div class="editorial-card rep-card selectable">
                  <strong>Vox2Align-Lite v2（v3_robust 抗室内噪声 Step 16,000 best.pt）实测</strong>
                  <ul class="rep-ul">
                    <li><strong>跨语料严式记音高精度</strong>：在 105.72 h 严式记音数据上达引导对齐 <code class="mono">80.68%</code> / 无文本自动标音 <code class="mono">80.45%</code> / 语种 <code class="mono">99.50%</code> / 32D F1 <code class="mono">0.8715</code>，TIMIT 边界 MAE <code class="mono">8.25 ms</code>（中位数 <code class="mono">0.0 ms</code>，词边界 ≤20 ms 占 <code class="mono">73.2%</code>）。</li>
                    <li><strong>连续普通话与静音门控稳健性</strong>：中文验证音素 MAE <code class="mono">8.96 ms</code>（生产端到端 AISHELL-3 音节 <code class="mono">11.6 ms</code>，<code class="mono">&lt;=40 ms</code> 占 <code class="mono">93.8%</code>）；+0.8 s <code class="mono">-36 dB</code> 室内背景噪声误报 <code class="mono">sp_fp = 0.0002</code>，总体 MAE <code class="mono">10.62 ms</code>（起始 <code class="mono">9.00 ms</code> / 终止 <code class="mono">12.67 ms</code>）。</li>
                  </ul>
                </div>
              </div>
            </div>

            <!-- V5-Hybrid-TD-FIR Head-to-Head + USC EMA -->
            <div class="rep-chart-grid-2">
              <TechChart
                title="图 6 · Tract2Vox V5-Hybrid-TD-FIR (16k) vs 上代生产 V3.3 实测对照"
                subtitle="耳语 SNR 18.6→21.5 dB (+2.9 dB) · 女/男/英 LSD 降 1.32/2.41/3.29 dB · 跨说话人 VC 显著提升 +0.186/+0.126"
                badge="V5 · val Mel24=0.5108"
                :height="355"
                :option-builder="buildVocoderCompareChart"
                caption="数据来自 head2head_routeA_vs_legacy.json：V5 纯时域因果最小相位 FIR 消除 STFT 相位重建伪影，9 条真人 VoQS 闭环重合成 STOI 均值升至 0.4791，英语 8–12 kHz 高频能量保真度提升 +7.3 dB。"
              />
              <TechChart
                title="图 7 · USC-TIMIT 8 通道真人电磁发音仪盲测相关系数"
                subtitle="32 份未见真人录音 (714.50 s, 4 说话人 8 通道)：预览评测集均值 |r|=0.5745，唇舌构音一致性稳定超越 M27"
                badge="32 Files · 8 EMA Channels"
                :height="355"
                :option-builder="buildUscEmaCompareChart"
                caption="数据来自 ipa_m33_preview/summary.json：TBy ↔ TBY 0.7202、LipAp ↔ LD 0.6835、TTx ↔ TTX 0.6415、TDy ↔ TCY 0.6030；R2-Trill 教师早期 s=50.5k 对比与 Student XL 最终 JA 0.5012 见下方详表。"
              />
            </div>

            <!-- V5 vs V3.3 vs Discarded V6 + 8 VoQS Presets + ORT Parity -->
            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>Tract2Vox-Lite 三路盲比：上代 V3.3 vs 线上冻结 V5-Hybrid-TD-FIR vs 已淘汰 V6 HiFiGAN</span>
                <span class="mono muted">head2head_3way_v3_v5_v6.json · onnx_verify.json</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>评测维度</th>
                      <th>Legacy V3.3（3.2_clean_hnm 架构）</th>
                      <th>Frozen V5-Hybrid-TD-FIR（线上生产）</th>
                      <th>Discarded V6 HiFiGAN（已淘汰删除）</th>
                      <th>补充观测与说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="row in VOCODER_FULL_BENCHMARK_ROWS" :key="row.metric">
                      <td><strong>{{ row.metric }}</strong></td>
                      <td class="mono muted">{{ row.legacyV33 }}</td>
                      <td class="mono"><strong>{{ row.frozenV5 }}</strong></td>
                      <td class="mono muted">{{ row.discardedV6 }}</td>
                      <td class="muted">{{ row.notes }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div class="settings-grid-2" style="margin-top: 8px">
                <div>
                  <strong class="rep-sub-heading">8 档 VoQS 发声态调音控制实测对比（chunjiang_voqs）</strong>
                  <div class="rep-table-scroll">
                    <table class="mini-tbl rep-tbl">
                      <thead>
                        <tr>
                          <th>VoQS 预设</th>
                          <th>V3.3 STOI / SNR</th>
                          <th>V5 STOI / SNR</th>
                          <th>V6 STOI / SNR</th>
                          <th>V5 4–8k / CB</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="vp in VOCODER_VOQS_8PRESET_ROWS" :key="vp.preset">
                          <td><strong>{{ vp.preset }}</strong></td>
                          <td class="mono muted">{{ vp.v33StoiSnr }}</td>
                          <td class="mono"><strong>{{ vp.v5StoiSnr }}</strong></td>
                          <td class="mono muted">{{ vp.v6StoiSnr }}</td>
                          <td class="mono muted">{{ vp.v5Hi4_8k }}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
                <div>
                  <strong class="rep-sub-heading">V5 ONNX Runtime 多帧长实测与数值对齐（onnx_verify.json）</strong>
                  <div class="rep-table-scroll">
                    <table class="mini-tbl rep-tbl">
                      <thead>
                        <tr>
                          <th>输入长度（50 Hz 帧）</th>
                          <th>ORT E2E CPU</th>
                          <th>实时率 RTF</th>
                          <th>波形相关性</th>
                          <th>最大绝对误差 MAE</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="op in VOCODER_ORT_PARITY_ROWS" :key="op.frames">
                          <td class="mono"><strong>{{ op.frames }}</strong></td>
                          <td class="mono">{{ op.ortCpuMs }}</td>
                          <td class="mono">{{ op.rtf }}</td>
                          <td class="mono">{{ op.wavCorr }}</td>
                          <td class="mono muted">{{ op.maxWavMae }}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <strong class="rep-sub-heading" style="margin-top: 10px">Tract2Area-Proxy v2 6 个声道紧缩区逐项 R²（均值 0.99805）</strong>
                  <div class="rep-table-scroll">
                    <table class="mini-tbl rep-tbl">
                      <thead>
                        <tr>
                          <th>声道紧缩区</th>
                          <th>验证集 R²</th>
                          <th>几何与守卫意义</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="tz in TRACT2AREA_ZONE_METRICS" :key="tz.zone">
                          <td class="mono"><strong>{{ tz.zone }}</strong></td>
                          <td class="mono">{{ tz.valR2 }}</td>
                          <td class="muted">{{ tz.role }}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>

            <!-- Vox2Align Versions & Vox2Spk Ablations -->
            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>Vox2Align-Lite 版本演进对比与 Vox2Spk-Lite 跨发声态消融选型</span>
                <span class="mono muted">summary.json · vox2align_v3_robust.jsonl · vox2spk.jsonl</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>对齐模型版本</th>
                      <th>训练时长</th>
                      <th>引导准确率</th>
                      <th>自动标音</th>
                      <th>语种准确</th>
                      <th>32D F1</th>
                      <th>20ms 边界 F1</th>
                      <th>TIMIT 边界</th>
                      <th>中文验证 / 音节</th>
                      <th>-36 dB 室内噪声压测</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="va in VOX2ALIGN_VERSION_COMPARE" :key="va.variant">
                      <td><strong>{{ va.variant }}</strong></td>
                      <td class="mono">{{ va.trainHours }}</td>
                      <td class="mono">{{ va.guidedAcc }}</td>
                      <td class="mono">{{ va.autoAcc }}</td>
                      <td class="mono">{{ va.langAcc }}</td>
                      <td class="mono">{{ va.feat32F1 }}</td>
                      <td class="mono">{{ va.bnd20F1 }}</td>
                      <td class="mono">{{ va.timitMae }}</td>
                      <td class="mono">{{ va.zhPhoneMae }}</td>
                      <td class="mono muted">{{ va.noiseStress }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div class="rep-table-scroll" style="margin-top: 8px">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>Vox2Spk-Lite 实验权重</th>
                      <th>未见 EER ↓</th>
                      <th>跨发声态同人 Cos ↑</th>
                      <th>JVS_m 跨发声态边界 ↑</th>
                      <th>一般同人 Cos</th>
                      <th>异人 Cos ↓</th>
                      <th>DPDF 跨视角 ↑</th>
                      <th>门控选型结论</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="vs in VOX2SPK_ABLATION_ROWS" :key="vs.variant">
                      <td><strong>{{ vs.variant }}</strong></td>
                      <td class="mono">{{ vs.unseenEer }}</td>
                      <td class="mono">{{ vs.crossPhon }}</td>
                      <td class="mono"><strong>{{ vs.jvsMargin }}</strong></td>
                      <td class="mono">{{ vs.sameGen }}</td>
                      <td class="mono">{{ vs.diffCos }}</td>
                      <td class="mono">{{ vs.dpdfCos }}</td>
                      <td class="muted">{{ vs.decision }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <!-- UCLA-EGG 7 Languages + USC-TIMIT 8-Ch Detail -->
            <div class="rep-chart-grid-2">
              <div class="rep-table-card selectable">
                <div class="param-sec-title">
                  <span>UCLA-EGG 7 语种生理盲测组成表（161 条 · 200.96 s）</span>
                  <span class="mono muted">12 名保留说话人全仓零训练泄露</span>
                </div>
                <div class="rep-table-scroll">
                  <table class="mini-tbl rep-tbl">
                    <thead>
                      <tr>
                        <th>语种</th>
                        <th>训练禁用说话人</th>
                        <th>切片总数</th>
                        <th>常态 / 嘎裂 DP / 对立</th>
                        <th>总帧 (浊帧)</th>
                        <th>时长</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="ug in UCLA_EGG_7LANG_ROWS" :key="ug.lang">
                        <td><strong>{{ ug.lang }}</strong></td>
                        <td class="mono">{{ ug.bannedSpks }}</td>
                        <td class="mono">{{ ug.clips }}</td>
                        <td class="mono">{{ ug.modal }} / {{ ug.creakyDp }} / {{ ug.contrast }}</td>
                        <td class="mono">{{ ug.frames }}</td>
                        <td class="mono">{{ ug.sec }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
              <div class="rep-table-card selectable">
                <div class="param-sec-title">
                  <span>USC-TIMIT 8 通道 EMA 教师早期对比与学生 JA 收官追踪</span>
                  <span class="mono muted">03b_compare_m27_vs_stage4_full.log (s=50.5k)</span>
                </div>
                <div class="rep-table-scroll">
                  <table class="mini-tbl rep-tbl">
                    <thead>
                      <tr>
                        <th>EMA 传感器 ↔ 声道维</th>
                        <th>上代 M27 |r|</th>
                        <th>M33 教师 s=50.5k |r|</th>
                        <th>增减</th>
                        <th>生理观测说明</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="ue in USC_EMA_TEACHER_VS_M27_ROWS" :key="ue.pair">
                        <td class="mono"><strong>{{ ue.pair }}</strong></td>
                        <td class="mono muted">{{ ue.m27AbsR }}</td>
                        <td class="mono">{{ ue.m33TeacherAbsR }}</td>
                        <td class="mono">{{ ue.delta }}</td>
                        <td class="muted">{{ ue.note }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <!-- Physio & Speaker Gates Table -->
            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>核心生理盲测与声纹门禁核验表</span>
                <span class="mono muted">ucla_egg_bench · vox2spk.json · tract2area_m33</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>门禁核验项</th>
                      <th>实测数值</th>
                      <th>目标 / 基线对照</th>
                      <th>门禁结论</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="g in TRAINING_CURVES.physioGates" :key="g.name">
                      <td><strong>{{ g.name }}</strong></td>
                      <td class="mono">{{ g.value }}</td>
                      <td class="mono muted">{{ g.target }}</td>
                      <td><span class="tree-tag">{{ g.status }}</span></td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p class="muted rep-note-line">
                注：Vox2Spk 在 11,317 说话人全局池第 6,000 步曾将 EER 压低至 2.27%，但因跨发声态边界 JVS_m 收窄至 +0.39..+0.41，综合门控如实保留跨发声态分离最优的 v3.1 权重（EER 3.03%，JVS_m +0.5468，DPDF 跨视角 EER 0.00%）。
              </p>
            </div>

            <div class="editorial-card rep-card selectable">
              <strong style="font-size: 0.98rem">研究局限性与数据溯源透明声明（Limitations &amp; Provenance Notes）</strong>
              <ul class="rep-ul" style="margin-top: 6px">
                <li v-for="lim in REPORT_LIMITATIONS" :key="lim.title">
                  <strong>{{ lim.title }}：</strong>{{ lim.detail }}
                </li>
              </ul>
            </div>
          </div>
        </div>

        <!-- Chapter 7: ONNX Slot Contracts, Retraining Recipes & Swap Guide -->
        <div id="repEngine" class="panel">
          <div class="p-head">
            <span>7. 自研 7 项 ONNX 槽位契约、训练命令与自定义换模指南</span>
            <span class="tree-tag mono">7 Self-Trained Pure-ONNX Slots</span>
          </div>
          <div class="p-body rep-body">
            <div class="settings-grid-2 selectable">
              <div class="editorial-card rep-card">
                <strong>自研 7 项 M33 槽位装载机制与自定义换模</strong>
                <ul class="rep-ul">
                  <li><strong>网页端实装与挂载路径</strong>：官方随包清单位于 <code class="mono">engine/model_bundle/models/</code>（含已合入的 <code class="mono">Vox2Align-Lite v2 (v3_robust)</code> 37.10 MiB 严式对齐与 <code class="mono">Tract2Vox-Lite V5-Hybrid-TD-FIR</code>），并支持经 <code class="mono">.cache/local-model-registry.json</code> 外置覆盖全部 7 项 M33 FP16s ONNX 模型与配套 <code class="mono">canonical_m33_poses_narrow.json</code>、<code class="mono">vox2align_m33_vocab.json</code>、<code class="mono">tract2vox_m33_24k_nsf_params.json</code>。</li>
                  <li><strong>支持微调与方言热插拔</strong>：针对特定方言、语种或声线自训导出兼容 ONNX 后，可在「设置 → 声学引擎与模型」直接单槽替换或扫盘挂载（本机路径上限 256 MiB，网页上传上限 64 MiB）。</li>
                  <li><strong>实时与跨页协同</strong>：V5 声码器同步直接驱动工作台合成、发声调音台 14D VoQS 变声、编曲工作台与声道重建重合成；外置覆盖支持随时一键恢复默认。</li>
                </ul>
                <div style="margin-top: 6px">
                  <button type="button" class="btn primary sm" @click="store.openOverlay('settings', 'engine')">
                    <IconSvg name="cpu" :size="13" />
                    <span>前往「本地轻量化模型矩阵」装载 / 换模</span>
                  </button>
                </div>
              </div>
              <div class="editorial-card rep-card">
                <strong>自训 M33 导出兼容 ONNX 的 4 条硬规范</strong>
                <ul class="rep-ul">
                  <li><strong>图内纯静态确定性算子</strong>：导出前移除 <code class="mono">weight_norm</code>；<code class="mono">Tract2Vox-Lite V5</code> 由纯 NumPy 在图外执行 24 kHz <code class="mono">GlottisNSF24kV5</code>、100 Hz iSTFT 与因果最小相位 TD-FIR 滤波，不在 ONNX 图内写 STFT 或随机采样。</li>
                  <li><strong>动态轴命名与形状精确对齐</strong>：保持动态 <code class="mono">batch</code>、<code class="mono">frames</code>、<code class="mono">phones</code> 与 <code class="mono">stft_frames (2T+1)</code>，各张量名及尾维须严格符合下表契约。</li>
                  <li><strong>FP16s 混合存储标准</strong>：大矩阵权重转 FP16 常量加前置 Cast 节点（I/O 与归一化保持 FP32），V5 实测端到端波形 MAE 仅 <code class="mono">6.1e-5</code>（corr <code class="mono">0.999999</code>）。</li>
                  <li><strong>安全平滑降级</strong>：卸载 <code class="mono">Text2Prosody</code> 退回规则韵律，卸载 <code class="mono">IPA2Tract</code> 退回 Xu Yi qTA 解析基线，卸载 <code class="mono">Tract2Vox</code> 保留 VTL 2.4 物理发声。</li>
                </ul>
              </div>
            </div>

            <!-- Slot Contracts Table -->
            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>网页端自研 7 项 ONNX 槽位输入输出精确张量契约</span>
                <span class="mono muted">engine/model_registry_runtime.py · M33 Contract</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>槽位名称</th>
                      <th>输入张量契约</th>
                      <th>输出张量契约</th>
                      <th>目录匹配关键词</th>
                      <th>运行时协同与降级说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="c in SELF_TRAINED_ONNX_CONTRACTS" :key="c.slug">
                      <td class="mono"><strong>{{ c.name }}</strong></td>
                      <td class="mono">{{ c.inputs }}</td>
                      <td class="mono">{{ c.outputs }}</td>
                      <td class="mono muted">{{ c.patterns }}</td>
                      <td class="muted">{{ c.fallback }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <!-- Retraining Recipes -->
            <div class="rep-recipe-list">
              <div v-for="rec in RETRAINING_RECIPES" :key="rec.id" class="editorial-card rep-recipe-card selectable">
                <div class="lesson-head">
                  <strong style="font-size: 0.98rem">{{ rec.scenario }}</strong>
                  <span class="tree-tag">{{ rec.difficulty }}</span>
                </div>
                <div class="rep-meta-line">
                  <span><strong>目标模型：</strong><code class="mono">{{ rec.targetModels }}</code></span>
                  <span><strong>语料与算力：</strong>{{ rec.corpusReq }}</span>
                </div>
                <ol class="rep-ol">
                  <li v-for="(s, sIdx) in rec.steps" :key="sIdx">{{ s }}</li>
                </ol>
                <div class="rep-code-box">
                  <div class="rep-code-head">
                    <span class="mono muted">M33 复现与导出命令（experiments/m33_v2/）</span>
                    <button type="button" class="btn xs" @click="copyCode(rec.id, rec.commands)">
                      <span>{{ copiedId === rec.id ? '已复制' : '复制命令' }}</span>
                    </button>
                  </div>
                  <pre class="mono rep-pre"><code>{{ rec.commands }}</code></pre>
                </div>
              </div>
            </div>

            <!-- REST Endpoints -->
            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>热插拔与外置模型装载 HTTP API</span>
                <span class="mono muted">Node Proxy → Python Engine</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>方法</th>
                      <th>接口路径</th>
                      <th>功能职责</th>
                      <th>载荷 / 返回说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="ep in ENGINE_LOADING_ENDPOINTS" :key="ep.path">
                      <td><span class="tree-tag mono">{{ ep.method }}</span></td>
                      <td class="mono"><strong>{{ ep.path }}</strong></td>
                      <td>{{ ep.purpose }}</td>
                      <td class="mono muted">{{ ep.payload }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.rep-nav-caption {
  font-size: 0.875rem;
  font-weight: 700;
  color: var(--muted);
  padding: 4px 8px 2px;
  letter-spacing: 0.02em;
}

.rep-nav-item {
  justify-content: flex-start;
  text-align: left;
  gap: 7px;
  min-height: 31px;
}

.set-nav .rep-nav-item:not(.active) {
  background: transparent;
  border-color: transparent;
  box-shadow: none;
}

.rep-nav-footer {
  margin-top: auto;
  padding-top: 8px;
  border-top: 1px solid var(--panel-border);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.rep-pane {
  max-width: 1380px;
  margin: 0 auto;
  padding-bottom: 28px;
}

.rep-body {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.rep-hero-card {
  border-left: 3px solid var(--accent);
  box-shadow: none;
  gap: 8px;
}

.rep-p {
  margin: 0;
  font-size: 0.93rem;
  line-height: 1.62;
}

.rep-note-line {
  margin: 2px 0 0;
  font-size: 0.85rem;
  line-height: 1.54;
}

.rep-kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 8px;
  margin-top: 4px;
}

.rep-kpi-box {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 11px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: var(--ctrl-bg);
  font-size: 0.85rem;
}

.rep-kpi-box strong {
  font-size: 1.01rem;
  color: var(--accent);
}

.rep-card {
  box-shadow: none;
  gap: 6px;
}

.rep-side-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.rep-ul {
  margin: 4px 0 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 0.9rem;
  line-height: 1.6;
  color: var(--muted);
}

.rep-ul strong {
  color: var(--text);
}

.rep-chart-grid-2 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(520px, 1fr));
  gap: 12px;
  align-items: start;
}

.rep-table-card {
  padding: 11px 13px;
  border-radius: var(--r-panel);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 45%, transparent);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rep-table-scroll {
  overflow-x: auto;
}

.rep-tbl th,
.rep-tbl td {
  padding: 6px 9px;
  font-size: 0.88rem;
  line-height: 1.48;
  vertical-align: top;
}

.rep-source-links {
  min-width: 190px;
  max-width: 280px;
}

.rep-source-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
}

.rep-source-link {
  display: inline-block;
  padding: 1px 6px;
  border-radius: var(--r-pill);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--accent) 8%, transparent);
  color: var(--accent);
  font-size: 0.78rem;
  line-height: 1.45;
  text-decoration: none;
  white-space: nowrap;
}

.rep-source-link:hover {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  text-decoration: underline;
}

.rep-source-note {
  margin-top: 4px;
  font-size: 0.78rem;
  line-height: 1.45;
}

.rep-filter-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 0.94rem;
}

.rep-filter-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.rep-callout-inline {
  margin-top: 8px;
  padding: 7px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  border-left: 3px solid var(--accent);
  background: color-mix(in srgb, var(--selected) 40%, transparent);
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 0.86rem;
  color: var(--text);
}

.lesson-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.rep-recipe-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.rep-recipe-card {
  box-shadow: none;
  gap: 8px;
}

.rep-meta-line {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 0.89rem;
  color: var(--muted);
}

.rep-meta-line strong {
  color: var(--text);
}

.rep-ol {
  margin: 2px 0 0;
  padding-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.9rem;
  line-height: 1.58;
  color: var(--text);
}

.rep-code-box {
  border: 1px solid var(--panel-border);
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--sidebar) 86%, var(--app));
  overflow: hidden;
}

.rep-code-head {
  padding: 5px 10px;
  border-bottom: 1px solid var(--panel-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.82rem;
}

.rep-pre {
  margin: 0;
  padding: 10px 12px;
  overflow-x: auto;
  font-size: 0.84rem;
  line-height: 1.55;
  color: var(--text);
}

/* Vector Architecture SVG */
.rep-svg-box {
  padding: 11px 13px;
  border-radius: var(--r-panel);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 48%, transparent);
}

.rep-flow-svg {
  width: 100%;
  height: auto;
  display: block;
  margin-top: 6px;
  color: var(--muted);
}

.svg-node {
  fill: var(--ctrl-bg);
  stroke: var(--panel-border);
  stroke-width: 1.2;
}

.svg-node.accent {
  fill: color-mix(in srgb, var(--selected) 58%, var(--panel));
  stroke: var(--accent);
}

.svg-node.primary {
  fill: color-mix(in srgb, var(--accent) 14%, var(--panel));
  stroke: var(--accent);
  stroke-width: 1.6;
}

.svg-node.subtle {
  fill: color-mix(in srgb, var(--app) 68%, var(--panel));
  stroke-dasharray: 4 3;
}

.svg-title {
  fill: var(--text);
  font-size: 11.8px;
  font-weight: 700;
  text-anchor: middle;
}

.svg-sub {
  fill: var(--muted);
  font-size: 10.2px;
  text-anchor: middle;
}

.svg-arrow {
  fill: none;
  stroke: var(--accent);
  stroke-width: 1.5;
  opacity: 0.85;
}

.svg-arrow.dashed {
  stroke: var(--muted);
  stroke-dasharray: 5 4;
}

.rep-frontend-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  gap: 10px;
}

.rep-formula-pill {
  padding: 5px 9px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--accent) 10%, var(--ctrl-bg));
  border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--panel-border));
  color: var(--text);
  font-size: 0.81rem;
  line-height: 1.45;
  overflow-x: auto;
}

.rep-recipe-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 8px;
}

.rep-recipe-card {
  gap: 8px;
}

.rep-recipe-meta-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 6px 12px;
  font-size: 0.84rem;
  line-height: 1.5;
  padding: 6px 10px;
  border-radius: var(--r-ctrl);
  background: var(--ctrl-bg);
  border: 1px solid var(--panel-border);
}

.rep-sub-heading {
  display: block;
  font-size: 0.86rem;
  margin-bottom: 4px;
  color: var(--text);
}

.rep-filter-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.rep-search-inp {
  min-width: 240px;
  flex: 1 1 240px;
  max-width: 340px;
}
</style>
