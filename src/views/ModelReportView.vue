<script setup lang="ts">
import { triggerDownload } from '@/components/modals/download';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { EChartsCoreOption } from 'echarts/core';
import { APP_BRAND_NAME } from '@/data/app-branding';
import { ensureNamespace, useI18n } from '@/i18n';
import {
  CORE22_BY_PLACE_9_ROWS,
  CORE22_CASCADE_STAGES,
  CORE22_PHONETIC_PROBES_ROWS,
  CORE22_THREE_GEN_PHYSIO_ROWS,
  CORPUS_FAMILY_BREAKDOWN,
  ENGINE_LOADING_ENDPOINTS,
  EXCLUDED_CORPUS_HYGIENE_RULES,
  FRONTEND_AND_ROBUSTNESS_SPECS,
  FULL_CORPUS_INVENTORY,
  FULL_MODEL_ZOO,
  IPA32_FEATURE_SPECS,
  IPA35_TRAINING_EXTENSION_SPECS,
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
  getLocalizedCorpusCategory,
  getLocalizedGateStatus,
  getLocalizedIpa32Group,
  getLocalizedM33Group,
  getLocalizedModelTier,
  type CorpusRow,
  type Ipa32FeatureSpec,
  type M33ParamSpec,
} from '@/data/model-training-report';
import { useWorkbenchStore } from '@/stores/workbench';
import IconSvg from '@/components/common/IconSvg.vue';
import TechChart, { type ChartThemeTokens } from '@/components/charts/TechChart.vue';
import ModelArchDiagrams from '@/components/model-report/ModelArchDiagrams.vue';

const store = useWorkbenchStore();
const { t, locale } = useI18n();
const proseRevision = ref(0);

async function loadReportProse(loc = locale.value): Promise<void> {
  await ensureNamespace('prose', loc);
  proseRevision.value += 1;
}

onMounted(() => {
  void loadReportProse();
});

watch(locale, (loc) => {
  void loadReportProse(loc);
});

const chartRevision = computed(() => `${locale.value}-${proseRevision.value}`);
const lossChartRevision = computed(() => `${chartRevision.value}-${lossCurveId.value}`);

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

const NAV_ITEMS = computed(() => [
  { id: 'repOverview', icon: 'cpu', label: t('rep.nav.sec1', undefined, '1. Core 2.2 自研模型体系') },
  { id: 'repSpace', icon: 'sliders', label: t('rep.nav.sec2', undefined, '2. 33 维 M33 与 32 维 IPA') },
  { id: 'repArch', icon: 'stage', label: t('rep.nav.sec3', undefined, '3. 前端、架构与拓扑') },
  { id: 'repTraining', icon: 'settings', label: t('rep.nav.sec4', undefined, '4. 训练配方与信号后处理') },
  { id: 'repDatasets', icon: 'folder-open', label: t('rep.nav.sec5', undefined, '5. 语料、物理合成与隔离') },
  { id: 'repBenchmarks', icon: 'reconstruct', label: t('rep.nav.sec6', undefined, '6. 收敛曲线与三代评测') },
  { id: 'repEngine', icon: 'book', label: t('rep.nav.sec7', undefined, '7. ONNX 契约与复现加载') },
]);

function filterAllOrCategory(cat: '全部' | CorpusRow['category']): string {
  return cat === '全部' ? t('rep.filter.all', undefined, '全部') : getLocalizedCorpusCategory(cat);
}

function filterAllOrM33(grp: '全部' | M33ParamSpec['group']): string {
  return grp === '全部' ? t('rep.filter.all', undefined, '全部') : getLocalizedM33Group(grp);
}

function filterAllOrIpa32(grp: '全部' | Ipa32FeatureSpec['group']): string {
  return grp === '全部' ? t('rep.filter.all', undefined, '全部') : getLocalizedIpa32Group(grp);
}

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
  '调音部位 (10)',
  '调音方式 (8)',
  '嗓音与元音 (5)',
  '严式扩展 (6)',
];

const M33_GROUPS: ReadonlyArray<'全部' | M33ParamSpec['group']> = [
  '全部',
  '声道 20 维',
  '声源 13 维',
  '外置宽范围基频',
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
    let current = NAV_ITEMS.value[0].id as string;
    for (const item of NAV_ITEMS.value) {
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
  triggerDownload(blob, 'VoxFigura_Core22_M33_Technical_Report.md');
}

async function copyCode(id: string, text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    copiedId.value = id;
    store.pushToast(t('rep.toast.copiedCmd', undefined, '已复制训练命令到剪贴板'), 'success', 1800);
    setTimeout(() => {
      if (copiedId.value === id) copiedId.value = null;
    }, 1800);
  } catch {
    store.pushToast(t('rep.toast.copyFail', undefined, '复制失败，请手动选中文本复制'), 'warning', 2200);
  }
}

/* ============================================================================
 * Core 2.2 ECharts 图表构建（真实 JSONL 收敛曲线、三代物理与 24 kHz 指标）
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

/** 图 1 · Core 2.2 自研 7 项纯 ONNX 模型体积、参数量与 CPU 延迟 */
function buildOnnxBudgetChart(ct: ChartThemeTokens): EChartsCoreOption {
  const names = SELF_TRAINED_MODEL_SPECS.map((m) => m.name);
  return {
    tooltip: { ...baseTooltip(ct), trigger: 'axis', axisPointer: { type: 'shadow' } },
    legend: baseLegend(ct),
    grid: { left: 56, right: 60, top: 72, bottom: 72 },
    xAxis: {
      type: 'category',
      data: names,
      axisLabel: { color: ct.muted, fontSize: 10.5, rotate: 18, interval: 0 },
      axisLine: { lineStyle: { color: ct.border } },
    },
    yAxis: [
      {
        type: 'value',
        name: t('rep.chart1.ySize', undefined, '体积 (MiB) / 参数 (M)'),
        nameGap: 14,
        nameTextStyle: { color: ct.muted, fontSize: 11, align: 'left', padding: [0, 0, 0, -24] },
        axisLabel: { color: ct.muted, fontSize: 11 },
        splitLine: { lineStyle: { color: ct.gridLine } },
      },
      {
        type: 'value',
        name: t('rep.chart1.yLat', undefined, 'ORT CPU 延迟 (ms)'),
        nameGap: 14,
        nameTextStyle: { color: ct.muted, fontSize: 11, align: 'right', padding: [0, -18, 0, 0] },
        axisLabel: { color: ct.muted, fontSize: 11 },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: t('rep.chart1.sSize', undefined, '磁盘体积 (MiB)'),
        type: 'bar',
        barMaxWidth: 22,
        itemStyle: { color: ct.series[0], borderRadius: [4, 4, 0, 0] },
        data: SELF_TRAINED_MODEL_SPECS.map((m) => m.sizeMb),
      },
      {
        name: t('rep.chart1.sParams', undefined, '参数量 (M)'),
        type: 'bar',
        barMaxWidth: 22,
        itemStyle: { color: ct.series[1], borderRadius: [4, 4, 0, 0] },
        data: SELF_TRAINED_MODEL_SPECS.map((m) => m.paramsM),
      },
      {
        name: t('rep.chart1.sLat', undefined, 'ORT CPU 耗时 (ms)'),
        type: 'line',
        yAxisIndex: 1,
        smooth: true,
        symbol: 'circle',
        symbolSize: 7,
        lineStyle: { width: 2.4, color: ct.series[2] },
        itemStyle: { color: ct.series[2] },
        data: SELF_TRAINED_MODEL_SPECS.map((m) => m.cpuLatencyMs),
      },
    ],
  };
}

/** 图 2 · M33 真人实录主池 (532.59 h) 与物理合成池 (464.45 h) 时长构成 */
function buildCorpusHoursChart(ct: ChartThemeTokens): EChartsCoreOption {
  const indexed = CORPUS_FAMILY_BREAKDOWN.map((row, origIdx) => ({ row, isReal: origIdx < 7 })).reverse();
  const unitLabel = t('rep.chart2.tipUnit', undefined, '小时');
  return {
    tooltip: {
      ...baseTooltip(ct),
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params: unknown) => {
        const list = params as Array<{ name: string; value: number; dataIndex: number }>;
        const item = list[0];
        if (!item) return '';
        const src = indexed[item.dataIndex].row;
        return `<b>${item.name}</b><br/>${src.group}: <b>${item.value.toFixed(2)} ${unitLabel}</b>`;
      },
    },
    grid: { left: 196, right: 56, top: 20, bottom: 30 },
    xAxis: {
      type: 'value',
      name: t('rep.chart2.xAxis', undefined, '小时 (h)'),
      axisLabel: { color: ct.muted, fontSize: 11 },
      splitLine: { lineStyle: { color: ct.gridLine } },
    },
    yAxis: {
      type: 'category',
      data: indexed.map((r) => r.row.name),
      axisLabel: { color: ct.text, fontSize: 10.5, interval: 0 },
      axisLine: { lineStyle: { color: ct.border } },
    },
    series: [
      {
        name: t('rep.chart2.sName', undefined, '入训有效时长 (h)'),
        type: 'bar',
        barWidth: 14,
        label: {
          show: true,
          position: 'right',
          distance: 5,
          color: ct.muted,
          fontSize: 10,
          formatter: (p: { value: unknown }) => `${Number(p.value).toFixed(1)} h`,
        },
        data: indexed.map((r) => ({
          value: r.row.hours,
          itemStyle: {
            color: r.isReal ? ct.series[0] : ct.series[1],
            borderRadius: [0, 4, 4, 0],
          },
        })),
      },
    ],
  };
}

/** 图 3 · Core 2.2 五项精调模型真实收敛轨迹 */
function buildTrainingCurveChart(ct: ChartThemeTokens): EChartsCoreOption {
  const curve = activeLossCurve.value;
  return {
    tooltip: { ...baseTooltip(ct), trigger: 'axis' },
    grid: { left: 60, right: 28, top: 44, bottom: 42 },
    xAxis: {
      type: 'category',
      name: t('rep.chart3.xAxis', undefined, '训练步数'),
      nameLocation: 'middle',
      nameGap: 24,
      nameTextStyle: { color: ct.muted, fontSize: 11 },
      data: curve.steps.map((s) => (s === 0 ? '0' : `${(s / 1000).toFixed(s < 1000 ? 2 : 1)}k`)),
      axisLabel: { color: ct.muted, fontSize: 10.5 },
      axisLine: { lineStyle: { color: ct.border } },
    },
    yAxis: {
      type: 'value',
      name: curve.unit,
      nameGap: 12,
      nameTextStyle: { color: ct.muted, fontSize: 11, align: 'left', padding: [0, 0, 0, -20] },
      scale: true,
      axisLabel: { color: ct.muted, fontSize: 11 },
      splitLine: { lineStyle: { color: ct.gridLine } },
    },
    series: [
      {
        name: curve.label,
        type: 'line',
        smooth: true,
        symbol: 'circle',
        symbolSize: 7,
        lineStyle: { width: 2.6, color: ct.series[0] },
        itemStyle: { color: ct.series[0] },
        areaStyle: { color: ct.series[0], opacity: 0.14 },
        label: {
          show: true,
          position: 'top',
          distance: 4,
          color: ct.muted,
          fontSize: 9.5,
          formatter: (p: { dataIndex: number; value: unknown }) =>
            p.dataIndex === 0 || p.dataIndex === curve.steps.length - 1 ? String(p.value) : '',
        },
        data: curve.values,
      },
    ],
  };
}

/** 图 4 · M33 33 维声道与声源基座逐维 R² */
function buildM33PerDimR2Chart(ct: ChartThemeTokens): EChartsCoreOption {
  const rows = [...TRAINING_CURVES.m33PerDimR2].reverse();
  const tipLabel = t('rep.chart4.tipLabel', undefined, '高精度教师底座 R²');
  const grpTract = t('rep.chart4.grpTract', undefined, '声道');
  const grpSource = t('rep.chart4.grpSource', undefined, '声源');
  return {
    tooltip: {
      ...baseTooltip(ct),
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params: unknown) => {
        const list = params as Array<{ name: string; value: number; dataIndex: number }>;
        const item = list[0];
        if (!item) return '';
        const src = rows[item.dataIndex];
        const grp = src.group === '声源' ? grpSource : grpTract;
        return `<b>${item.name}</b> (${grp})<br/>${tipLabel}: <b>${item.value.toFixed(4)}</b>`;
      },
    },
    grid: { left: 68, right: 48, top: 18, bottom: 28 },
    xAxis: {
      type: 'value',
      min: 0.3,
      max: 1.0,
      axisLabel: { color: ct.muted, fontSize: 11 },
      splitLine: { lineStyle: { color: ct.gridLine } },
    },
    yAxis: {
      type: 'category',
      data: rows.map((r) => r.dim),
      axisLabel: {
        color: ct.text,
        fontSize: 10,
        interval: 0,
        fontFamily:
          (typeof document !== 'undefined'
            ? getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim()
            : '') || 'monospace',
      },
      axisLine: { lineStyle: { color: ct.border } },
    },
    series: [
      {
        name: '33D R²',
        type: 'bar',
        barWidth: 11,
        label: {
          show: true,
          position: 'right',
          distance: 5,
          color: ct.muted,
          fontSize: 9.5,
          formatter: (p: { value: unknown }) => Number(p.value).toFixed(3),
        },
        data: rows.map((r) => ({
          value: r.val,
          itemStyle: {
            color: r.group === '声源' ? ct.series[1] : ct.series[0],
            borderRadius: [0, 4, 4, 0],
          },
        })),
      },
    ],
  };
}

/** 图 5 · Text2Prosody-Lite Core 2.2（第 4,000 步）零泄漏双盲留出验证各语种表现 */
function buildProsody7LangChart(ct: ChartThemeTokens): EChartsCoreOption {
  const rows = TRAINING_CURVES.prosody7Lang;
  const durName = t('rep.chart5.yDur', undefined, '音素时长 MAE (ms) ↓');
  const corrName = t('rep.chart5.yCorr', undefined, 'F0 相关系数 r ↑');
  const sCorrName = t('rep.chart5.sCorr', undefined, '半音 F0 Corr (r) ↑');
  return {
    tooltip: { ...baseTooltip(ct), trigger: 'axis', axisPointer: { type: 'shadow' } },
    legend: baseLegend(ct),
    grid: { left: 52, right: 54, top: 72, bottom: 56 },
    xAxis: {
      type: 'category',
      data: rows.map((r) => r.domain.replace(' (', '\n(')),
      axisLabel: { color: ct.muted, fontSize: 10, interval: 0, lineHeight: 13 },
      axisLine: { lineStyle: { color: ct.border } },
    },
    yAxis: [
      {
        type: 'value',
        name: durName,
        nameGap: 14,
        max: 32,
        nameTextStyle: { color: ct.muted, fontSize: 11, align: 'left', padding: [0, 0, 0, -24] },
        axisLabel: { color: ct.muted, fontSize: 11 },
        splitLine: { lineStyle: { color: ct.gridLine } },
      },
      {
        type: 'value',
        name: corrName,
        nameGap: 14,
        min: 0.4,
        max: 1.0,
        nameTextStyle: { color: ct.muted, fontSize: 11, align: 'right', padding: [0, -16, 0, 0] },
        axisLabel: { color: ct.muted, fontSize: 11 },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: durName,
        type: 'bar',
        barMaxWidth: 24,
        itemStyle: { color: ct.series[0], borderRadius: [4, 4, 0, 0] },
        label: { show: true, position: 'top', distance: 4, color: ct.muted, fontSize: 9.5, formatter: '{c}' },
        data: rows.map((r) => r.durMaeMs),
      },
      {
        name: sCorrName,
        type: 'line',
        yAxisIndex: 1,
        smooth: true,
        symbolSize: 8,
        lineStyle: { width: 2.5, color: ct.series[1] },
        itemStyle: { color: ct.series[1] },
        data: rows.map((r) => r.f0Corr),
      },
    ],
  };
}

/** 图 6 · Core 1.0.0 vs Core 2.2 闭环重合成与清浊塞音关键指标对照 */
function buildVocoderCompareChart(ct: ChartThemeTokens): EChartsCoreOption {
  const rows = TRAINING_CURVES.vocoderHead2Head;
  return {
    tooltip: { ...baseTooltip(ct), trigger: 'axis', axisPointer: { type: 'shadow' } },
    legend: baseLegend(ct),
    grid: { left: 54, right: 24, top: 72, bottom: 58 },
    xAxis: {
      type: 'category',
      data: rows.map((r) => r.metric),
      axisLabel: { color: ct.muted, fontSize: 10, rotate: 18, interval: 0 },
      axisLine: { lineStyle: { color: ct.border } },
    },
    yAxis: {
      type: 'value',
      name: t('rep.chart6.yAxis', undefined, 'STOI / SpkCos / 对齐后验 ↑'),
      min: 0.0,
      max: 1.05,
      nameGap: 14,
      nameTextStyle: { color: ct.muted, fontSize: 11, align: 'left', padding: [0, 0, 0, -24] },
      axisLabel: { color: ct.muted, fontSize: 11 },
      splitLine: { lineStyle: { color: ct.gridLine } },
    },
    series: [
      {
        name: t('rep.chart6.sLegacy', undefined, 'Core 1.0.0 基线'),
        type: 'bar',
        barMaxWidth: 20,
        itemStyle: { color: ct.series[2], borderRadius: [4, 4, 0, 0] },
        label: { show: true, position: 'top', distance: 4, color: ct.muted, fontSize: 9.2 },
        data: rows.map((r) => r.legacy),
      },
      {
        name: t('rep.chart6.sC22', undefined, 'Core 2.2 升级版'),
        type: 'bar',
        barMaxWidth: 20,
        itemStyle: { color: ct.series[0], borderRadius: [4, 4, 0, 0] },
        label: { show: true, position: 'top', distance: 4, color: ct.text, fontSize: 9.2 },
        data: rows.map((r) => r.v5),
      },
    ],
  };
}

/** 图 7 · USC-TIMIT 8 通道电磁发音仪盲测相关系数雷达对照 */
function buildUscEmaCompareChart(ct: ChartThemeTokens): EChartsCoreOption {
  const rows = TRAINING_CURVES.uscEma8ChCompare;
  return {
    tooltip: { ...baseTooltip(ct), trigger: 'item' },
    legend: baseLegend(ct),
    radar: {
      radius: '55%',
      center: ['50%', '57%'],
      splitNumber: 4,
      axisNameGap: 8,
      axisName: { color: ct.text, fontSize: 10.5, fontWeight: 600 },
      splitLine: { lineStyle: { color: ct.gridLine } },
      splitArea: { areaStyle: { color: ['transparent', ct.gridLine] } },
      axisLine: { lineStyle: { color: ct.border } },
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
            name: t('rep.chart7.sM33', undefined, 'M33 体系 (8 通道均值 |r|=0.5745)'),
            lineStyle: { width: 2.5, color: ct.series[0] },
            itemStyle: { color: ct.series[0] },
            areaStyle: { color: ct.series[0], opacity: 0.2 },
          },
          {
            value: rows.map((r) => r.m27),
            name: t('rep.chart7.sM27', undefined, '前代 27 维基线 (均值 |r|=0.5704)'),
            lineStyle: { width: 1.8, type: 'dashed', color: ct.series[2] },
            itemStyle: { color: ct.series[2] },
            areaStyle: { color: ct.series[2], opacity: 0.08 },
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
        <span>{{ t('rep.nav.backWorkbench', undefined, '返回工作台 (Esc)') }}</span>
      </button>
      <button
        type="button"
        class="btn sm"
        style="margin-bottom: 8px; justify-content: flex-start"
        @click="store.openOverlay('about')"
      >
        <IconSvg name="info" :size="13" />
        <span>{{ t('rep.nav.goAbout', { brand: APP_BRAND_NAME }, `前往关于${APP_BRAND_NAME}`) }}</span>
      </button>

      <div class="rep-nav-caption">{{ t('rep.nav.caption', undefined, 'Core 2.2 (M33) 技术报告') }}</div>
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
          <span>{{ t('rep.nav.openMatrix', undefined, '打开本地模型矩阵') }}</span>
        </button>
        <button type="button" class="btn sm" style="width: 100%" @click="downloadReportMd">
          <IconSvg name="download" :size="12" />
          <span>{{ t('rep.nav.exportMd', undefined, '导出 Core 2.2 报告 (MD)') }}</span>
        </button>
      </div>
    </aside>

    <!-- Main Report Body -->
    <section ref="reportScrollRef" class="set-content" @scroll="onReportScroll">
      <div class="set-full-pane rep-pane">
        <!-- Chapter 1: Core 2.2 Model Suite Overview -->
        <div id="repOverview" class="panel">
          <div class="p-head">
            <span>{{ t('rep.s1.head', { brand: APP_BRAND_NAME }, `${APP_BRAND_NAME} · 模型训练与技术报告`) }}</span>
            <span class="tree-tag mono">{{ MODEL_TRAINING_REPORT_META.version }}</span>
          </div>
          <div class="p-body rep-body">
            <div class="editorial-card rep-hero-card selectable">
              <strong style="font-size: 1.06rem">{{ MODEL_TRAINING_REPORT_META.suiteName }}</strong>
              <p class="muted rep-p">{{ MODEL_TRAINING_REPORT_META.updatedNote }}</p>
              <div class="rep-kpi-grid">
                <div class="rep-kpi-box">
                  <span class="muted">{{ t('rep.s1.kpi1Label', undefined, '自研纯 ONNX 模型规模') }}</span>
                  <strong class="mono">{{ t('rep.s1.kpi1Value', { count: SELF_TRAINED_MODEL_TOTALS.count, size: SELF_TRAINED_MODEL_TOTALS.totalSizeText }, `${SELF_TRAINED_MODEL_TOTALS.count} 项 · ${SELF_TRAINED_MODEL_TOTALS.totalSizeText}`) }}</strong>
                  <span class="muted">{{ t('rep.s1.kpi1Sub', { params: SELF_TRAINED_MODEL_TOTALS.totalParamsText }, `${SELF_TRAINED_MODEL_TOTALS.totalParamsText} 参数（5 升级 + 2 沿用 · 9 槽合计 80.28 M）`) }}</span>
                </div>
                <div class="rep-kpi-box">
                  <span class="muted">{{ t('rep.s1.kpi2Label', undefined, '多语实录与物理合成池') }}</span>
                  <strong class="mono">{{ t('rep.s1.kpi2Value', undefined, '532.59 h 实录 + 464.45 h 物理') }}</strong>
                  <span class="muted">{{ t('rep.s1.kpi2Sub', undefined, '含 Core 2.2 三向喉部对立 2,754 条与 78,009 条洁净契约数据') }}</span>
                </div>
                <div class="rep-kpi-box">
                  <span class="muted">{{ t('rep.s1.kpi3Label', undefined, '物理控制与音标特征') }}</span>
                  <strong class="mono">{{ t('rep.s1.kpi3Value', undefined, '33D M33 · 分析 20–1200 Hz') }}</strong>
                  <span class="muted">{{ t('rep.s1.kpi3Sub', undefined, '20D R21 + 13D G2019 · 运行时神经声码扩展至 3200 Hz') }}</span>
                </div>
                <div class="rep-kpi-box">
                  <span class="muted">{{ t('rep.s1.kpi4Label', undefined, 'Core 2.2 三代独立盲测结果') }}</span>
                  <strong class="mono">{{ t('rep.s1.kpi4Value', undefined, '7/9 大项 · 60/62 子项达标') }}</strong>
                  <span class="muted">{{ t('rep.s1.kpi4Sub', undefined, '5 曲重合成 PESQ 1.819 · 停顿 SNR 26.36 dB · [ata] 0.8751') }}</span>
                </div>
              </div>
            </div>

            <!-- Core 2.2 Unidirectional Acyclic Pipeline Topology SVG -->
            <div class="rep-svg-box">
              <div class="param-sec-title">
                <span>{{ t('rep.topo.title', undefined, 'VoxFigura Core 2.2 全链路与级联物理监督拓扑（自研 7 项模型矩阵）') }}</span>
                <span class="mono muted">50 Hz 33D M33 Physical Bridge → 24 kHz / 48 kHz</span>
              </div>
              <svg class="rep-flow-svg" viewBox="0 0 1036 234" role="img" :aria-label="t('rep.topo.aria', undefined, 'VoxFigura Core 2.2 自研 7 模型全链路拓扑图')">
                <defs>
                  <marker id="repArrM33" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="currentColor" />
                  </marker>
                </defs>
                <!-- Left: Input Signals & Features -->
                <rect x="12" y="14" width="218" height="86" rx="8" class="svg-node" />
                <text x="121" y="38" class="svg-title">{{ t('rep.topo.aTitle', undefined, '链路 A · 音频输入与声学前端') }}</text>
                <text x="121" y="56" class="svg-sub">{{ t('rep.topo.a1', undefined, '16 kHz 单声道语音（可选前端降噪）') }}</text>
                <text x="121" y="72" class="svg-sub">{{ t('rep.topo.a2', undefined, '165D 声学 + 4D WideF0 (20–1200 Hz)') }}</text>
                <text x="121" y="88" class="svg-sub">{{ t('rep.topo.a3', undefined, '80-Mel 逐句均值归一化声纹特征') }}</text>

                <rect x="12" y="122" width="218" height="90" rx="8" class="svg-node" />
                <text x="121" y="146" class="svg-title">{{ t('rep.topo.bTitle', undefined, '链路 B · 多语与严式 IPA') }}</text>
                <text x="121" y="164" class="svg-sub">{{ t('rep.topo.b1', undefined, '中 / 英 / 日 / 韩 / 阿 / 波斯 / [IPA]') }}</text>
                <text x="121" y="180" class="svg-sub">{{ t('rep.topo.b2', undefined, '32 维严式特征 + 4 维塞音阶段') }}</text>
                <text x="121" y="196" class="svg-sub">{{ t('rep.topo.b3', undefined, '252 音标集混合动态与闭塞构型库') }}</text>

                <!-- Mid-Left: 5 Self-Trained Analysis & Planning Models -->
                <rect x="268" y="12" width="234" height="36" rx="8" class="svg-node primary" />
                <text x="385" y="29" class="svg-title">Vox2Tract-Lite · C2.2 (12.04M)</text>
                <text x="385" y="42" class="svg-sub">{{ t('rep.topo.v2tSub', undefined, '8L Conformer → 33D + 65 点口咽截面') }}</text>

                <rect x="268" y="54" width="234" height="36" rx="8" class="svg-node" />
                <text x="385" y="71" class="svg-title">Vox2Align-Lite v2 · C2.2 (19.29M)</text>
                <text x="385" y="84" class="svg-sub">{{ t('rep.topo.v2aSub', undefined, '10L Conformer · 252 严式对齐与变体路由') }}</text>

                <rect x="268" y="96" width="234" height="34" rx="8" class="svg-node accent" />
                <text x="385" y="112" class="svg-title">Vox2Spk-Lite v3.1 (4.60M)</text>
                <text x="385" y="125" class="svg-sub">{{ t('rep.topo.v2sSub', undefined, 'ECAPA-TDNN → 512D 跨发声态嵌入') }}</text>

                <rect x="268" y="138" width="234" height="36" rx="8" class="svg-node" />
                <text x="385" y="155" class="svg-title">Text2Prosody-Lite · C2.2 (6.37M)</text>
                <text x="385" y="168" class="svg-sub">{{ t('rep.topo.t2pSub', undefined, '多语时长 + 韩语 AP + 3 点半音基频') }}</text>

                <rect x="268" y="180" width="234" height="38" rx="8" class="svg-node accent" />
                <text x="385" y="197" class="svg-title">IPA2Tract-Lite · C2.2 (11.11M)</text>
                <text x="385" y="211" class="svg-sub">{{ t('rep.topo.i2tSub', undefined, 'qTA 基线 + Tract2Area v2 (1.51M)') }}</text>

                <!-- Center: Physical 33D Bridge -->
                <rect x="542" y="44" width="190" height="134" rx="10" class="svg-node primary" />
                <text x="637" y="72" class="svg-title">{{ t('rep.topo.bridgeTitle', undefined, '33D M33 物理声道与声源接口') }}</text>
                <text x="637" y="94" class="svg-sub">{{ t('rep.topo.bridge1', undefined, '20D R21 声道 (含 TRX/TRY/LH)') }}</text>
                <text x="637" y="112" class="svg-sub">{{ t('rep.topo.bridge2', undefined, '13D G2019 (DP/SKEW/REG/SHIM)') }}</text>
                <text x="637" y="130" class="svg-sub">{{ t('rep.topo.bridge3', undefined, '外置 F0 (训 20–1200 / ≤3200 Hz)') }}</text>
                <text x="637" y="152" class="svg-sub">{{ t('rep.topo.bridge4', undefined, '工作台 / 声道重建 / 编曲工作台') }}</text>
                <text x="637" y="168" class="svg-sub">{{ t('rep.topo.bridge5', undefined, '发声调音台 14 档 VoQS 发声态') }}</text>

                <!-- Right: Renderers -->
                <rect x="772" y="24" width="252" height="78" rx="8" class="svg-node primary" />
                <text x="898" y="48" class="svg-title">Tract2Vox-Lite V5 · C2.2 (22.75M)</text>
                <text x="898" y="66" class="svg-sub">{{ t('rep.topo.t2vSub1', undefined, 'Conformer 复数 Vocos + 纯时域 FIR') }}</text>
                <text x="898" y="84" class="svg-sub">{{ t('rep.topo.t2vSub2', undefined, '24 kHz 直接输出 / 48 kHz 工程重采样') }}</text>

                <rect x="772" y="122" width="252" height="68" rx="8" class="svg-node subtle" />
                <text x="898" y="148" class="svg-title">{{ t('rep.topo.vtlTitle', undefined, 'VocalTractLab 2.4 原生 R21') }}</text>
                <text x="898" y="166" class="svg-sub">{{ t('rep.topo.vtlSub1', undefined, '65 几何截面 · 50 段声管 200 Hz 求解') }}</text>
                <text x="898" y="181" class="svg-sub">{{ t('rep.topo.vtlSub2', undefined, '48 kHz 整数采样物理对照渲染') }}</text>

                <!-- Arrows -->
                <path d="M 230 38 L 264 30" class="svg-arrow" marker-end="url(#repArrM33)" />
                <path d="M 230 58 L 264 72" class="svg-arrow" marker-end="url(#repArrM33)" />
                <path d="M 230 82 L 264 112" class="svg-arrow" marker-end="url(#repArrM33)" />
                <path d="M 230 154 L 264 156" class="svg-arrow" marker-end="url(#repArrM33)" />
                <path d="M 230 184 L 264 198" class="svg-arrow" marker-end="url(#repArrM33)" />
                <path d="M 502 30 L 538 74" class="svg-arrow" marker-end="url(#repArrM33)" />
                <path d="M 502 72 L 538 92" class="svg-arrow dashed" marker-end="url(#repArrM33)" />
                <path d="M 502 198 L 538 142" class="svg-arrow" marker-end="url(#repArrM33)" />
                <path d="M 502 113 L 524 113 L 524 14 L 750 14 L 750 46 L 768 46" class="svg-arrow dashed" marker-end="url(#repArrM33)" />
                <path d="M 732 88 L 768 66" class="svg-arrow" marker-end="url(#repArrM33)" />
                <path d="M 732 134 L 768 152" class="svg-arrow dashed" marker-end="url(#repArrM33)" />
              </svg>
            </div>

            <TechChart
              :title="t('rep.chart1.title', undefined, '图 1 · Core 2.2 自研 7 项纯 ONNX 模型体积、参数量与 CPU 延迟')"
              :subtitle="t('rep.chart1.sub', undefined, '7 项自研 ONNX 模型合计 77.67 M 参数、149.20 MiB（Tract2Vox V5 纯前向 38.66 ms，3.0 s 端到端 CPU 耗时 109.97 ms）')"
              :badge="t('rep.chart1.badge', undefined, '7 自研 ONNX · 149.20 MiB')"
              :height="315"
              :revision="chartRevision"
              :option-builder="buildOnnxBudgetChart"
              :caption="MODEL_TRAINING_REPORT_META.cpuBenchmarkProtocol"
            />

            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>{{ t('rep.zoo.title', undefined, 'VoxFigura Core 2.2 自研 7 模型总览表（桌面、便携版与静态网页同源基线）') }}</span>
                <span class="mono muted">Core 2.2 (M33) · Pure ONNX Runtime (FP16s)</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>{{ t('rep.zoo.cModel', undefined, '模型名') }}</th>
                      <th>{{ t('rep.zoo.cTier', undefined, '演进定位') }}</th>
                      <th>{{ t('rep.zoo.cArch', undefined, '核心网络结构') }}</th>
                      <th>{{ t('rep.zoo.cParams', undefined, '参数量') }}</th>
                      <th>{{ t('rep.zoo.cSize', undefined, '导出体积') }}</th>
                      <th>{{ t('rep.zoo.cSched', undefined, '训练与精调周期') }}</th>
                      <th>{{ t('rep.zoo.cUsage', undefined, '应用模块') }}</th>
                      <th>{{ t('rep.zoo.cMetrics', undefined, '实测核心指标') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="m in FULL_MODEL_ZOO" :key="m.name">
                      <td class="mono"><strong>{{ m.name }}</strong></td>
                      <td><span class="tree-tag">{{ getLocalizedModelTier(m.tier) }}</span></td>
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

            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>{{ t('rep.cascade.title', undefined, 'Core 2.2 单向无环级联监督阶段与模块依存关系') }}</span>
                <span class="mono muted">{{ t('rep.cascade.sub', undefined, '声道反演先修 → 物理契约过滤 → 文本/对齐/声码器顺序级联') }}</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>{{ t('rep.cascade.cStage', undefined, '阶段') }}</th>
                      <th>{{ t('rep.cascade.cTarget', undefined, '目标模块') }}</th>
                      <th>{{ t('rep.cascade.cDeps', undefined, '上游依赖与隔离边界') }}</th>
                      <th>{{ t('rep.cascade.cMethod', undefined, '核心方法') }}</th>
                      <th>{{ t('rep.cascade.cOutcome', undefined, '验收结论') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="(st, sIdx) in CORE22_CASCADE_STAGES" :key="sIdx">
                      <td><strong>{{ st.stage }}</strong></td>
                      <td class="mono">{{ st.target }}</td>
                      <td class="muted">{{ st.upstreamDeps }}</td>
                      <td class="muted">{{ st.objectiveAndMethod }}</td>
                      <td class="mono">{{ st.verificationOutcome }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        <!-- Chapter 2: 33D M33 Physical Space & 32/35D IPA Feature System -->
        <div id="repSpace" class="panel">
          <div class="p-head">
            <span>{{ t('rep.s2.head', undefined, '2. 33 维 M33 物理控制空间、32/35 维严式 IPA 特征与跨语种音系规范') }}</span>
            <span class="tree-tag mono">33D M33 + Extended F0 · 32D/35D IPA</span>
          </div>
          <div class="p-body rep-body">
            <div class="settings-grid-2 selectable">
              <div class="editorial-card rep-card">
                <strong>{{ t('rep.s2.c1Title', undefined, 'M33 物理声道与声门动力学控制空间') }}</strong>
                <ul class="rep-ul">
                  <li><strong>{{ t('rep.s2.c1b1Head', undefined, '20 维 R21 声道（0..19）') }}</strong>: {{ t('rep.s2.c1b1Body') }}</li>
                  <li><strong>{{ t('rep.s2.c1b2Head', undefined, '13 维 G2019 声源（20..32）与周期归零精确边界') }}</strong>: {{ t('rep.s2.c1b2Body') }}</li>
                  <li><strong>{{ t('rep.s2.c1b3Head', undefined, '三采样率帧同步') }}</strong>: {{ t('rep.s2.c1b3Body') }}</li>
                </ul>
              </div>
              <div class="editorial-card rep-card">
                <strong>{{ t('rep.s2.c2Title', undefined, '32/35 维严式 IPA 特征、qTA 物理基线与跨语种变体规范') }}</strong>
                <ul class="rep-ul">
                  <li><strong>{{ t('rep.s2.c2b1Head', undefined, '32 维兼容性与 35 维训练无特征重叠扩展') }}</strong>: {{ t('rep.s2.c2b1Body') }}</li>
                  <li><strong>{{ t('rep.s2.c2b2Head', undefined, 'Xu Yi 3 阶临界阻尼 qTA 解析基线') }}</strong>: {{ t('rep.s2.c2b2Body') }}</li>
                  <li><strong>{{ t('rep.s2.c2b3Head', undefined, 'Core 2.2 跨语种音位变体与标音规范化') }}</strong>: {{ t('rep.s2.c2b3Body') }}</li>
                </ul>
              </div>
            </div>

            <!-- 33D M33 + External Wide-Range F0 Parameter Table -->
            <div class="rep-table-card selectable">
              <div class="rep-filter-bar">
                <strong>{{ t('rep.m33.title', { shown: filteredM33.length, total: M33_PARAMETER_SPECS.length }, `33 维 M33 物理控制参数与外置基频轨定义（${filteredM33.length} / ${M33_PARAMETER_SPECS.length} 项）`) }}</strong>
                <div class="rep-filter-pills">
                  <button
                    v-for="tab in M33_GROUPS"
                    :key="tab"
                    type="button"
                    class="btn xs"
                    :class="{ active: m33Filter === tab }"
                    @click="m33Filter = tab"
                  >
                    {{ filterAllOrM33(tab) }}
                  </button>
                </div>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>{{ t('rep.m33.cIdx', undefined, '下标') }}</th>
                      <th>{{ t('rep.m33.cCode', undefined, '缩写') }}</th>
                      <th>{{ t('rep.m33.cGroup', undefined, '分组') }}</th>
                      <th>{{ t('rep.m33.cMin', undefined, '下界') }}</th>
                      <th>{{ t('rep.m33.cMax', undefined, '上界') }}</th>
                      <th>{{ t('rep.m33.cNeu', undefined, '中立值') }}</th>
                      <th>{{ t('rep.m33.cUnit', undefined, '单位') }}</th>
                      <th>{{ t('rep.m33.cNorm', undefined, '归一化') }}</th>
                      <th>{{ t('rep.m33.cMean', undefined, '生理与声学意义') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="p in filteredM33" :key="p.idx">
                      <td class="mono">{{ p.idx === 33 ? t('rep.m33.extIdx', undefined, '外置') : p.idx }}</td>
                      <td class="mono"><strong>{{ p.code }}</strong></td>
                      <td><span class="tree-tag">{{ getLocalizedM33Group(p.group) }}</span></td>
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

            <!-- 32D Universal IPA Feature Table + 35D Extension -->
            <div class="rep-table-card selectable">
              <div class="rep-filter-bar">
                <strong>{{ t('rep.ipa32.title', { shown: filteredIpa32.length }, `32 维严式国际音标发音特征表（${filteredIpa32.length} / 32 维）`) }}</strong>
                <div class="rep-filter-pills">
                  <button
                    v-for="grp in IPA32_GROUPS"
                    :key="grp"
                    type="button"
                    class="btn xs"
                    :class="{ active: ipa32Filter === grp }"
                    @click="ipa32Filter = grp"
                  >
                    {{ filterAllOrIpa32(grp) }}
                  </button>
                </div>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>{{ t('rep.m33.cIdx', undefined, '下标') }}</th>
                      <th>{{ t('rep.ipa32.cKey', undefined, '特征键名') }}</th>
                      <th>{{ t('rep.m33.cGroup', undefined, '分组') }}</th>
                      <th>{{ t('rep.ipa32.cRange', undefined, '取值') }}</th>
                      <th>{{ t('rep.ipa32.cEx', undefined, '代表音标') }}</th>
                      <th>{{ t('rep.ipa32.cMean', undefined, '语音学意义') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="f in filteredIpa32" :key="f.idx">
                      <td class="mono">{{ f.idx }}</td>
                      <td class="mono"><strong>{{ f.key }}</strong></td>
                      <td><span class="tree-tag">{{ getLocalizedIpa32Group(f.group) }}</span></td>
                      <td class="mono">{{ f.range }}</td>
                      <td class="mono">{{ f.examples }}</td>
                      <td class="muted">{{ f.meaning }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div class="rep-table-scroll" style="margin-top: 6px">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>{{ t('rep.ipa35.cIdx', undefined, '训练扩展下标') }}</th>
                      <th>{{ t('rep.ipa35.cKey', undefined, '特征键名 (35D)') }}</th>
                      <th>{{ t('rep.ipa32.cRange', undefined, '取值') }}</th>
                      <th>{{ t('rep.ipa35.cEx', undefined, '典型音标 / 上下文') }}</th>
                      <th>{{ t('rep.ipa35.cPurp', undefined, '无特征重叠解耦作用') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="ext in IPA35_TRAINING_EXTENSION_SPECS" :key="ext.idx">
                      <td class="mono">{{ ext.idx }}</td>
                      <td class="mono"><strong>{{ ext.key }}</strong></td>
                      <td class="mono">{{ ext.range }}</td>
                      <td class="mono">{{ ext.examples }}</td>
                      <td class="muted">{{ ext.purpose }}</td>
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
            <span>{{ t('rep.s3.head', undefined, '3. 共享声学前端、7 项自研 M33 神经网络架构与矢量拓扑') }}</span>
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
                <span>{{ t('rep.s3.layersTitle', undefined, '自研 7 模型实测层数与模块规模对照') }}</span>
                <span class="mono muted">Conv1d / ConvTranspose1d / Conformer / BiGRU / ResMLP</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>{{ t('rep.s3.cModel', undefined, '模型') }}</th>
                      <th>{{ t('rep.s3.cStage', undefined, '阶段') }}</th>
                      <th>{{ t('rep.s3.cParams', undefined, '精确参数量') }}</th>
                      <th>{{ t('rep.s3.cFamily', undefined, '架构家族') }}</th>
                      <th>{{ t('rep.s3.cCnn', undefined, 'CNN 卷积层') }}</th>
                      <th>{{ t('rep.s3.cRnn', undefined, 'RNN 层') }}</th>
                      <th>{{ t('rep.s3.cAttn', undefined, 'Attention / Conformer') }}</th>
                      <th>{{ t('rep.s3.cLin', undefined, 'Linear 层') }}</th>
                      <th>{{ t('rep.s3.cHigh', undefined, 'Core 2.2 架构特征') }}</th>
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

        <!-- Chapter 4: 7-Model Training Recipes & Runtime DSP Post-Processing -->
        <div id="repTraining" class="panel">
          <div class="p-head">
            <span>{{ t('rep.s4.head', undefined, '4. 自研 7 模型训练配方、数学目标与运行时声学信号后处理') }}</span>
            <span class="tree-tag mono">Exact Loss Formulas · Optimization · Runtime Parity</span>
          </div>
          <div class="p-body rep-body">
            <div class="rep-table-card selectable">
              <div class="rep-filter-bar">
                <strong>{{ t('rep.s4.recipesTitle', undefined, '逐模型底座预训练与 Core 2.2 级联精调训练配方（核对训练脚本）') }}</strong>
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
                    {{ showAllRecipes ? t('rep.s4.singleView', undefined, '单模型视图') : t('rep.s4.expandAll7', undefined, '展开全部 7 模型') }}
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
                    <div><span class="muted">{{ t('rep.s4.mScript', undefined, '训练脚本与初始化：') }}</span><span class="mono">{{ rec.scriptPath }}</span> · {{ rec.initSource }}</div>
                    <div><span class="muted">{{ t('rep.s4.mOpt', undefined, '优化器与学习率：') }}</span><span class="mono">{{ rec.optimizer }}</span> · {{ rec.lrSchedule }}</div>
                    <div><span class="muted">{{ t('rep.s4.mBatch', undefined, '精度与批规模：') }}</span>{{ rec.batchPrecision }}</div>
                    <div><span class="muted">{{ t('rep.s4.mSteps', undefined, '总步数与梯度裁剪：') }}</span>{{ rec.stepsAndClip }}</div>
                  </div>
                  <div class="settings-grid-2">
                    <div>
                      <strong class="rep-sub-heading">{{ t('rep.s4.lossHead', undefined, '损失项逐项定义与权重') }}</strong>
                      <ul class="rep-ul">
                        <li v-for="(lt, li) in rec.lossTerms" :key="li">{{ lt }}</li>
                      </ul>
                    </div>
                    <div>
                      <strong class="rep-sub-heading">{{ t('rep.s4.sampHead', undefined, '采样配比与在线增广策略') }}</strong>
                      <ul class="rep-ul">
                        <li v-for="(sa, si) in rec.samplingAndAug" :key="si">{{ sa }}</li>
                      </ul>
                    </div>
                  </div>
                  <div class="rep-callout-inline">
                    <IconSvg name="info" :size="14" />
                    <span><strong>{{ t('rep.s4.ablation', undefined, '消融与选型依据：') }}</strong>{{ rec.ablationOrNotes }}</span>
                  </div>
                </div>
              </div>
            </div>

            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>{{ t('rep.s4.dspTitle', undefined, '运行时高频与极低基频信号后处理约束及多语音位变体解码（桌面与浏览器同构）') }}</span>
                <span class="mono muted">{{ t('rep.s4.dspSub', undefined, '80–330 Hz 无额外计算 · 600–3200 Hz / <80 Hz 物理外推补偿') }}</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>{{ t('rep.s4.cMech', undefined, '后处理与解码机制') }}</th>
                      <th>{{ t('rep.s4.cTrig', undefined, '触发与生效频域') }}</th>
                      <th>{{ t('rep.s4.cSide', undefined, '端侧同构实现') }}</th>
                      <th>{{ t('rep.s4.cCost', undefined, '额外推理开销') }}</th>
                      <th>{{ t('rep.s4.cPrin', undefined, '信号处理原理与物理边界') }}</th>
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
              <p class="muted rep-note-line">{{ t('rep.s4.dspNote') }}</p>
            </div>
          </div>
        </div>

        <!-- Chapter 5: M33 Corpus Inventory, Physical Synthesis & Hygiene Policy -->
        <div id="repDatasets" class="panel">
          <div class="p-head">
            <span>{{ t('rep.s5.head', undefined, '5. 训练语料、物理合成数据与防泄漏隔离规范') }}</span>
            <span class="tree-tag mono">{{ t('rep.s5.badge', { count: FULL_CORPUS_INVENTORY.length }, `${FULL_CORPUS_INVENTORY.length} 项原始、物理与派生数据源 · 第三方原音不随包`) }}</span>
          </div>
          <div class="p-body rep-body">
            <div class="rep-chart-grid-2">
              <TechChart
                :title="t('rep.chart2.title', undefined, '图 2 · 真人实录主池 (532.59 h) 与物理合成池 (464.45 h) 构成')"
                :subtitle="t('rep.chart2.sub')"
                :badge="t('rep.chart2.badge', undefined, '997.04 h 主池')"
                :height="350"
                :revision="chartRevision"
                :option-builder="buildCorpusHoursChart"
                :caption="t('rep.chart2.cap')"
              />
              <div class="editorial-card rep-card selectable" style="justify-content: space-between">
                <div>
                  <strong style="font-size: 1rem">{{ t('rep.s5.hygieneCardTitle', undefined, '语料三层口径管理、质量筛选与防数据泄漏原则') }}</strong>
                  <ul class="rep-ul" style="margin-top: 8px">
                    <li><strong>{{ t('rep.s5.h1Head', undefined, '三层口径清晰分离') }}</strong>: {{ t('rep.s5.h1Body') }}</li>
                    <li><strong>{{ t('rep.s5.h2Head', undefined, 'Core 2.2 零泄漏最大并集清洗') }}</strong>: {{ t('rep.s5.h2Body') }}</li>
                    <li><strong>{{ t('rep.s5.h3Head', undefined, '非肺部语种与歌唱语料隔离') }}</strong>: {{ t('rep.s5.h3Body') }}</li>
                    <li><strong>{{ t('rep.s5.h4Head', undefined, '无模型波形物理判据') }}</strong>: {{ t('rep.s5.h4Body') }}</li>
                  </ul>
                </div>
                <div class="rep-callout-inline">
                  <IconSvg name="shield" :size="14" />
                  <span>{{ t('rep.s5.licenseCallout') }}</span>
                </div>
              </div>
            </div>

            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>{{ t('rep.s5.exclTitle', undefined, '显式排除语料与带宽屏蔽规范') }}</span>
                <span class="mono muted">{{ t('rep.s5.exclSub') }}</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>{{ t('rep.s5.cExObj', undefined, '排除 / 隔离对象') }}</th>
                      <th>{{ t('rep.s5.cExReason', undefined, '排除语音学与声学理由') }}</th>
                      <th>{{ t('rep.s5.cExPolicy', undefined, '全仓执行策略') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="(ex, exIdx) in EXCLUDED_CORPUS_HYGIENE_RULES" :key="exIdx">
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
                <strong>{{ t('rep.s5.invTitle', { shown: filteredCorpus.length, total: FULL_CORPUS_INVENTORY.length }, `训练与独立生理评测原始数据源全表（${filteredCorpus.length} / ${FULL_CORPUS_INVENTORY.length} 项）`) }}</strong>
                <div class="rep-filter-controls">
                  <input
                    v-model="corpusSearch"
                    type="search"
                    class="inp rep-search-inp"
                    :placeholder="t('rep.s5.searchPlaceholder', undefined, '按数据集名、语种、模型或说明筛选…')"
                    :aria-label="t('rep.s5.searchAria', undefined, '筛选数据集')"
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
                      {{ filterAllOrCategory(cat) }}
                    </button>
                  </div>
                </div>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>{{ t('rep.s5.cName', undefined, '数据集名称') }}</th>
                      <th>{{ t('rep.s5.cCat', undefined, '类别') }}</th>
                      <th>{{ t('rep.s5.cScale', undefined, '规模') }}</th>
                      <th>{{ t('rep.s5.cDur', undefined, '时长 / 构成') }}</th>
                      <th>{{ t('rep.s5.cUsed', undefined, '服务模型') }}</th>
                      <th>{{ t('rep.s5.cNotes', undefined, '说明') }}</th>
                      <th>{{ t('rep.s5.cSrc', undefined, '来源链接') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="(c, cIdx) in filteredCorpus" :key="cIdx">
                      <td class="mono"><strong>{{ c.name }}</strong></td>
                      <td><span class="tree-tag">{{ getLocalizedCorpusCategory(c.category) }}</span></td>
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

        <!-- Chapter 6: Core 2.2 Training Convergence & Three-Generation Benchmarks -->
        <div id="repBenchmarks" class="panel">
          <div class="p-head">
            <span>{{ t('rep.s6.head', undefined, '6. Core 2.2 训练收敛曲线与三代（Core 1.0 / Core 2.1 / Core 2.2）独立盲测结果') }}</span>
            <span class="tree-tag mono">Verified Training Logs &amp; Held-Out Blind Benchmarks</span>
          </div>
          <div class="p-body rep-body">
            <!-- Core 2.2 Sampled Loss Curve Switcher -->
            <div class="rep-table-card">
              <div class="rep-filter-bar">
                <strong>{{ t('rep.s6.curvesTitle', undefined, 'Core 2.2 五项升级模型真实收敛轨迹（直接采自训练与验证日志）') }}</strong>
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
                :title="t('rep.chart3.title', { label: activeLossCurve.label }, `图 3 · ${activeLossCurve.label}`)"
                :subtitle="t('rep.chart3.sub')"
                :badge="activeLossCurve.unit"
                :height="285"
                :revision="lossChartRevision"
                :option-builder="buildTrainingCurveChart"
              />
            </div>

            <!-- 33D R2 & Text2Prosody Core 2.2 Charts -->
            <div class="rep-chart-grid-2">
              <TechChart
                :title="t('rep.chart4.title', undefined, '图 4 · M33 33 维声道与声源基座逐维 R² 分布')"
                :subtitle="t('rep.chart4.sub')"
                :badge="t('rep.chart4.badge', undefined, 'dev R²=0.7307 · 部位 0.9315')"
                :height="540"
                :revision="chartRevision"
                :option-builder="buildM33PerDimR2Chart"
                :caption="t('rep.chart4.cap')"
              />
              <div class="rep-side-stack">
                <TechChart
                  :title="t('rep.chart5.title', undefined, '图 5 · Text2Prosody-Lite Core 2.2（第 4,000 步）零泄漏留出各语种表现')"
                  :subtitle="t('rep.chart5.sub')"
                  badge="6.37M · ORT 3.55 ms"
                  :height="325"
                  :revision="chartRevision"
                  :option-builder="buildProsody7LangChart"
                  :caption="t('rep.chart5.cap')"
                />
                <div class="editorial-card rep-card selectable">
                  <strong>{{ t('rep.s6.i2tTitle') }}</strong>
                  <ul class="rep-ul">
                    <li>{{ t('rep.s6.i2t1') }}</li>
                    <li>{{ t('rep.s6.i2t2') }}</li>
                    <li>{{ t('rep.s6.i2t3') }}</li>
                  </ul>
                </div>
                <div class="editorial-card rep-card selectable">
                  <strong>{{ t('rep.s6.v2aTitle') }}</strong>
                  <ul class="rep-ul">
                    <li>{{ t('rep.s6.v2a1') }}</li>
                    <li>{{ t('rep.s6.v2a2') }}</li>
                  </ul>
                </div>
              </div>
            </div>

            <!-- Vocoder Head-to-Head + USC EMA -->
            <div class="rep-chart-grid-2">
              <TechChart
                :title="t('rep.chart6.title', undefined, '图 6 · Core 1.0.0 vs Core 2.2 重合成与闭环清浊塞音对照')"
                :subtitle="t('rep.chart6.sub')"
                badge="PESQ 1.819 · [ata] 0.8751"
                :height="355"
                :revision="chartRevision"
                :option-builder="buildVocoderCompareChart"
                :caption="t('rep.chart6.cap')"
              />
              <TechChart
                :title="t('rep.chart7.title', undefined, '图 7 · USC-TIMIT 8 通道电磁发音仪盲测相关性对比')"
                :subtitle="t('rep.chart7.sub')"
                badge="32 Files · 8 EMA Channels"
                :height="355"
                :revision="chartRevision"
                :option-builder="buildUscEmaCompareChart"
                :caption="t('rep.chart7.cap')"
              />
            </div>

            <!-- Core 1.0 vs 2.1 vs 2.2 Physiological & IPA213 9-Place + Phonetic Probes -->
            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>{{ t('rep.t3g.title') }}</span>
                <span class="mono muted">{{ t('rep.t3g.sub') }}</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>{{ t('rep.t3g.cBench', undefined, '盲测基准与评价指标') }}</th>
                      <th>Core 1.0.0</th>
                      <th>Core 2.1</th>
                      <th>Core 2.2</th>
                      <th>{{ t('rep.t3g.cNote', undefined, '客观演进说明') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="(row, rIdx) in CORE22_THREE_GEN_PHYSIO_ROWS" :key="rIdx">
                      <td><strong>{{ row.benchmark }}</strong></td>
                      <td class="mono muted">{{ row.core1 }}</td>
                      <td class="mono muted">{{ row.core21 }}</td>
                      <td class="mono"><strong>{{ row.core22 }}</strong></td>
                      <td class="muted">{{ row.note }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div class="rep-chart-grid-2">
              <div class="rep-table-card selectable">
                <div class="param-sec-title">
                  <span>{{ t('rep.tpl.title') }}</span>
                  <span class="mono muted">{{ t('rep.tpl.sub') }}</span>
                </div>
                <div class="rep-table-scroll">
                  <table class="mini-tbl rep-tbl">
                    <thead>
                      <tr>
                        <th>{{ t('rep.tpl.cPlace', undefined, '调音部位') }}</th>
                        <th>Core 1.0.0</th>
                        <th>Core 2.1</th>
                        <th>Core 2.2</th>
                        <th>{{ t('rep.tpl.cNote', undefined, '口径说明') }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="(pl, pIdx) in CORE22_BY_PLACE_9_ROWS" :key="pIdx">
                        <td><strong>{{ pl.benchmark }}</strong></td>
                        <td class="mono muted">{{ pl.core1 }}</td>
                        <td class="mono muted">{{ pl.core21 }}</td>
                        <td class="mono"><strong>{{ pl.core22 }}</strong></td>
                        <td class="muted">{{ pl.note }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div class="rep-table-card selectable">
                <div class="param-sec-title">
                  <span>{{ t('rep.tpr.title') }}</span>
                  <span class="mono muted">{{ t('rep.tpr.sub') }}</span>
                </div>
                <div class="rep-table-scroll">
                  <table class="mini-tbl rep-tbl">
                    <thead>
                      <tr>
                        <th>{{ t('rep.tpr.cProbe', undefined, '语音学专项探针') }}</th>
                        <th>Core 1.0.0</th>
                        <th>Core 2.1</th>
                        <th>Core 2.2</th>
                        <th>{{ t('rep.tpr.cNote', undefined, '声学与几何实测特征') }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="(pr, prIdx) in CORE22_PHONETIC_PROBES_ROWS" :key="prIdx">
                        <td><strong>{{ pr.benchmark }}</strong></td>
                        <td class="mono muted">{{ pr.core1 }}</td>
                        <td class="mono muted">{{ pr.core21 }}</td>
                        <td class="mono"><strong>{{ pr.core22 }}</strong></td>
                        <td class="muted">{{ pr.note }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <!-- Vocoder + 8 VoQS Presets + ORT Parity + Tract2Area 6 Zones -->
            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>{{ t('rep.tvoc.title') }}</span>
                <span class="mono muted">{{ t('rep.tvoc.sub') }}</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>{{ t('rep.tvoc.cDim', undefined, '评测维度') }}</th>
                      <th>{{ t('rep.tvoc.cV33', undefined, 'V3.3 / Core 1.0 历史基线') }}</th>
                      <th>{{ t('rep.tvoc.cV5', undefined, 'V5-Hybrid-TD-FIR（当前体系 / Core 2.2 标注）') }}</th>
                      <th>{{ t('rep.tvoc.cV6', undefined, '对比基线（Core 2.1 / 已弃用 V6）') }}</th>
                      <th>{{ t('rep.tvoc.cNote', undefined, '补充观测与说明') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="(row, vIdx) in VOCODER_FULL_BENCHMARK_ROWS" :key="vIdx">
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
                  <strong class="rep-sub-heading">{{ t('rep.tvoqs.title') }}</strong>
                  <div class="rep-table-scroll">
                    <table class="mini-tbl rep-tbl">
                      <thead>
                        <tr>
                          <th>{{ t('rep.tvoqs.cPreset', undefined, 'VoQS 发声态') }}</th>
                          <th>Core 1.0 V3.3 (STOI/SNR)</th>
                          <th>Core 1.0 V5 (STOI/SNR)</th>
                          <th>Core 1.0 V6 (STOI/SNR)</th>
                          <th>{{ t('rep.tvoqs.cC22', undefined, 'Core 2.2 V5 实测 (nh / CB)') }}</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="(vp, vpIdx) in VOCODER_VOQS_8PRESET_ROWS" :key="vpIdx">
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
                  <strong class="rep-sub-heading">{{ t('rep.tort.title') }}</strong>
                  <div class="rep-table-scroll">
                    <table class="mini-tbl rep-tbl">
                      <thead>
                        <tr>
                          <th>{{ t('rep.tort.cLen', undefined, '输入长度（50 Hz 帧）') }}</th>
                          <th>ORT E2E CPU</th>
                          <th>{{ t('rep.tort.cRtf', undefined, '实时率 RTF') }}</th>
                          <th>{{ t('rep.tort.cCorr', undefined, '波形相关性') }}</th>
                          <th>{{ t('rep.tort.cMae', undefined, '最大绝对误差 MAE') }}</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="(op, opIdx) in VOCODER_ORT_PARITY_ROWS" :key="opIdx">
                          <td class="mono"><strong>{{ op.frames }}</strong></td>
                          <td class="mono">{{ op.ortCpuMs }}</td>
                          <td class="mono">{{ op.rtf }}</td>
                          <td class="mono">{{ op.wavCorr }}</td>
                          <td class="mono muted">{{ op.maxWavMae }}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <strong class="rep-sub-heading" style="margin-top: 10px">{{ t('rep.tz.title') }}</strong>
                  <div class="rep-table-scroll">
                    <table class="mini-tbl rep-tbl">
                      <thead>
                        <tr>
                          <th>{{ t('rep.tz.cZone', undefined, '声道收窄区') }}</th>
                          <th>{{ t('rep.tz.cR2', undefined, '验证集 R²') }}</th>
                          <th>{{ t('rep.tz.cRole', undefined, '解剖区段与物理意义') }}</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="(tz, tzIdx) in TRACT2AREA_ZONE_METRICS" :key="tzIdx">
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
                <span>{{ t('rep.tva.title') }}</span>
                <span class="mono muted">{{ t('rep.tva.sub') }}</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>{{ t('rep.tva.cVer', undefined, '对齐模型版本') }}</th>
                      <th>{{ t('rep.tva.cHrs', undefined, '训练规模') }}</th>
                      <th>{{ t('rep.tva.cGuid', undefined, '引导准确率') }}</th>
                      <th>{{ t('rep.tva.cAuto', undefined, '自动标音') }}</th>
                      <th>{{ t('rep.tva.cLang', undefined, '语种准确') }}</th>
                      <th>{{ t('rep.tva.cF1', undefined, '特征 F1') }}</th>
                      <th>{{ t('rep.tva.cBnd', undefined, '20ms 边界 F1') }}</th>
                      <th>{{ t('rep.tva.cTimit', undefined, 'TIMIT 边界') }}</th>
                      <th>{{ t('rep.tva.cZh', undefined, '中文 MAE') }}</th>
                      <th>{{ t('rep.tva.cNoise', undefined, '-36 dB 噪底与紧音附加符测算') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="(va, vaIdx) in VOX2ALIGN_VERSION_COMPARE" :key="vaIdx">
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
                      <th>{{ t('rep.tvs.cVar', undefined, 'Vox2Spk-Lite 实验权重') }}</th>
                      <th>{{ t('rep.tvs.cEer', undefined, '未见 EER ↓') }}</th>
                      <th>{{ t('rep.tvs.cCross', undefined, '同说话人跨发声态 Cos ↑') }}</th>
                      <th>{{ t('rep.tvs.cMargin', undefined, '跨发声态分离边界 ↑') }}</th>
                      <th>{{ t('rep.tvs.cSame', undefined, '常规同说话人 Cos') }}</th>
                      <th>{{ t('rep.tvs.cDiff', undefined, '不同说话人 Cos ↓') }}</th>
                      <th>{{ t('rep.tvs.cDpdf', undefined, 'DPDFNet 跨视角 ↑') }}</th>
                      <th>{{ t('rep.tvs.cDec', undefined, '选型结论') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="(vs, vsIdx) in VOX2SPK_ABLATION_ROWS" :key="vsIdx">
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
                  <span>{{ t('rep.tug.title') }}</span>
                  <span class="mono muted">{{ t('rep.tug.sub') }}</span>
                </div>
                <div class="rep-table-scroll">
                  <table class="mini-tbl rep-tbl">
                    <thead>
                      <tr>
                        <th>{{ t('rep.tug.cLang', undefined, '语种') }}</th>
                        <th>{{ t('rep.tug.cBan', undefined, '训练禁用说话人') }}</th>
                        <th>{{ t('rep.tug.cClips', undefined, '切片总数') }}</th>
                        <th>{{ t('rep.tug.cSplit', undefined, '常态 / 嘎裂 DP / 对立') }}</th>
                        <th>{{ t('rep.tug.cFrames', undefined, '总帧 (浊帧)') }}</th>
                        <th>{{ t('rep.tug.cSec', undefined, '时长') }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="(ug, ugIdx) in UCLA_EGG_7LANG_ROWS" :key="ugIdx">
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
                  <span>{{ t('rep.tue.title') }}</span>
                  <span class="mono muted">{{ t('rep.tue.sub') }}</span>
                </div>
                <div class="rep-table-scroll">
                  <table class="mini-tbl rep-tbl">
                    <thead>
                      <tr>
                        <th>{{ t('rep.tue.cPair', undefined, 'EMA 传感器 ↔ 声道维') }}</th>
                        <th>{{ t('rep.tue.cM27', undefined, '前代 27D |r|') }}</th>
                        <th>{{ t('rep.tue.cM33', undefined, 'M33 教师基线 |r|') }}</th>
                        <th>{{ t('rep.tue.cDelta', undefined, '差值') }}</th>
                        <th>{{ t('rep.tue.cNote', undefined, '解剖与运动学说明') }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="(ue, ueIdx) in USC_EMA_TEACHER_VS_M27_ROWS" :key="ueIdx">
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

            <!-- Overall Physiological & Acoustic Verification Table -->
            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>{{ t('rep.tgates.title') }}</span>
                <span class="mono muted">{{ t('rep.tgates.sub') }}</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>{{ t('rep.tgates.cItem', undefined, '客观评测项') }}</th>
                      <th>{{ t('rep.tgates.cVal', undefined, 'Core 2.2 实测数值') }}</th>
                      <th>{{ t('rep.tgates.cRef', undefined, '对照基线 / 检验要求') }}</th>
                      <th>{{ t('rep.tgates.cStat', undefined, '检验状态') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="(g, gIdx) in TRAINING_CURVES.physioGates" :key="gIdx">
                      <td><strong>{{ g.name }}</strong></td>
                      <td class="mono">{{ g.value }}</td>
                      <td class="mono muted">{{ g.target }}</td>
                      <td><span class="tree-tag">{{ getLocalizedGateStatus(g.status) }}</span></td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p class="muted rep-note-line">{{ t('rep.tgates.note') }}</p>
            </div>

            <div class="editorial-card rep-card selectable">
              <strong style="font-size: 0.98rem">{{ t('rep.lim.title') }}</strong>
              <ul class="rep-ul" style="margin-top: 6px">
                <li v-for="(lim, limIdx) in REPORT_LIMITATIONS" :key="limIdx">
                  <strong>{{ lim.title }}: </strong>{{ lim.detail }}
                </li>
              </ul>
            </div>
          </div>
        </div>

        <!-- Chapter 7: ONNX Slot Contracts, Retraining Recipes & Swap Guide -->
        <div id="repEngine" class="panel">
          <div class="p-head">
            <span>{{ t('rep.s7.head', undefined, '7. 自研 7 项 ONNX 槽位张量契约、复现命令与本地动态加载接口') }}</span>
            <span class="tree-tag mono">7 Self-Trained Pure-ONNX Slots</span>
          </div>
          <div class="p-body rep-body">
            <div class="settings-grid-2 selectable">
              <div class="editorial-card rep-card">
                <strong>{{ t('rep.s7.c1Title') }}</strong>
                <ul class="rep-ul">
                  <li><strong>{{ t('rep.s7.c1b1Head') }}</strong>: {{ t('rep.s7.c1b1Body') }}</li>
                  <li><strong>{{ t('rep.s7.c1b2Head') }}</strong>: {{ t('rep.s7.c1b2Body') }}</li>
                  <li><strong>{{ t('rep.s7.c1b3Head') }}</strong>: {{ t('rep.s7.c1b3Body') }}</li>
                </ul>
                <div style="margin-top: 6px">
                  <button type="button" class="btn primary sm" @click="store.openOverlay('settings', 'engine')">
                    <IconSvg name="cpu" :size="13" />
                    <span>{{ t('rep.s7.openBtn') }}</span>
                  </button>
                </div>
              </div>
              <div class="editorial-card rep-card">
                <strong>{{ t('rep.s7.c2Title') }}</strong>
                <ul class="rep-ul">
                  <li><strong>{{ t('rep.s7.c2b1Head') }}</strong>: {{ t('rep.s7.c2b1Body') }}</li>
                  <li><strong>{{ t('rep.s7.c2b2Head') }}</strong>: {{ t('rep.s7.c2b2Body') }}</li>
                  <li><strong>{{ t('rep.s7.c2b3Head') }}</strong>: {{ t('rep.s7.c2b3Body') }}</li>
                  <li><strong>{{ t('rep.s7.c2b4Head') }}</strong>: {{ t('rep.s7.c2b4Body') }}</li>
                </ul>
              </div>
            </div>

            <!-- Slot Contracts Table -->
            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>{{ t('rep.s7.slotsTitle') }}</span>
                <span class="mono muted">engine/model_registry_runtime.py · M33 Contract</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>{{ t('rep.s7.cSlot', undefined, '槽位名称') }}</th>
                      <th>{{ t('rep.s7.cIn', undefined, '输入张量契约') }}</th>
                      <th>{{ t('rep.s7.cOut', undefined, '输出张量契约') }}</th>
                      <th>{{ t('rep.s7.cPat', undefined, '目录匹配关键词') }}</th>
                      <th>{{ t('rep.s7.cFall', undefined, '运行时协同与回退说明') }}</th>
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
                  <span><strong>{{ t('rep.s7.recTarget', undefined, '目标模型：') }}</strong><code class="mono">{{ rec.targetModels }}</code></span>
                  <span><strong>{{ t('rep.s7.recCorpus', undefined, '语料与算力：') }}</strong>{{ rec.corpusReq }}</span>
                </div>
                <ol class="rep-ol">
                  <li v-for="(s, sIdx) in rec.steps" :key="sIdx">{{ s }}</li>
                </ol>
                <div class="rep-code-box">
                  <div class="rep-code-head">
                    <span class="mono muted">{{ t('rep.s7.cmdHead', undefined, 'Core 2.2 复现与评测命令清单') }}</span>
                    <button type="button" class="btn xs" @click="copyCode(rec.id, rec.commands)">
                      <span>{{ copiedId === rec.id ? t('rep.btn.copied', undefined, '已复制') : t('rep.btn.copyCmd', undefined, '复制命令') }}</span>
                    </button>
                  </div>
                  <pre class="mono rep-pre"><code>{{ rec.commands }}</code></pre>
                </div>
              </div>
            </div>

            <!-- REST Endpoints -->
            <div class="rep-table-card selectable">
              <div class="param-sec-title">
                <span>{{ t('rep.s7.apiTitle') }}</span>
                <span class="mono muted">Node Proxy → Python Engine</span>
              </div>
              <div class="rep-table-scroll">
                <table class="mini-tbl rep-tbl">
                  <thead>
                    <tr>
                      <th>{{ t('rep.s7.cMethod', undefined, '方法') }}</th>
                      <th>{{ t('rep.s7.cPath', undefined, '接口路径') }}</th>
                      <th>{{ t('rep.s7.cPurp', undefined, '功能职责') }}</th>
                      <th>{{ t('rep.s7.cPay', undefined, '载荷 / 返回说明') }}</th>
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
