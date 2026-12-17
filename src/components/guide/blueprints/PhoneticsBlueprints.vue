<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import { useI18n } from '@/i18n';

const props = defineProps<{
  blueprintKey: 'main' | 'ipa' | 'm27' | 'mixer' | 'continuum';
  activeHotspotId: string;
}>();

const emit = defineEmits<{
  (e: 'select', hotspotId: string): void;
}>();

const { t } = useI18n();
const m27PreviewMode = ref<'offline' | 'realtime3d'>('offline');
const mixerPreviewMode = ref<'single' | 'dual'>('single');

watch(
  () => [props.blueprintKey, props.activeHotspotId] as const,
  ([key, hotspotId]) => {
    if (key === 'mixer') {
      if (hotspotId === 'dual-tracks') {
        mixerPreviewMode.value = 'dual';
      } else if (hotspotId === 'presets') {
        mixerPreviewMode.value = 'single';
      }
    }
  },
  { immediate: true },
);

function selectHotspot(id: string): void {
  emit('select', id);
}

function isHot(id: string): boolean {
  return props.activeHotspotId === id;
}

const mainIpaKeys = [
  { sym: 'i', active: false },
  { sym: 'y', active: false },
  { sym: 'u', active: false },
  { sym: 'a', active: true },
  { sym: 'e', active: false },
  { sym: 'o', active: false },
  { sym: 'ɑ', active: false },
  { sym: 'ə', active: false },
  { sym: 'pʰ', active: false },
  { sym: 'tʰ', active: false },
  { sym: 'kʰ', active: false },
  { sym: 'ɕ', active: false },
];

const mainSliders = [
  { key: 'TCX', val: '-0.8', pct: 42 },
  { key: 'TCY', val: '-1.4', pct: 34 },
  { key: 'TTX', val: '2.1', pct: 68 },
  { key: 'LP', val: '-0.2', pct: 48 },
  { key: 'LD', val: '1.1', pct: 62 },
  { key: 'HY', val: '-4.2', pct: 55 },
];

const ipaMatrixCols = computed(() => [
  t('bp.ph.ipaCol0'),
  t('bp.ph.ipaCol1'),
  t('bp.ph.ipaCol2'),
  t('bp.ph.ipaCol3'),
  t('bp.ph.ipaCol4'),
  t('bp.ph.ipaCol5'),
]);
const ipaMatrixRows = computed<Array<{
  manner: string;
  cells: Array<{ sym?: string; kind: 'normal' | 'selected' | 'edited' | 'impossible' | 'split' }>;
}>>(() => [
  {
    manner: t('bp.ph.ipaRow0'),
    cells: [
      { sym: 'p', kind: 'selected' },
      { sym: 't', kind: 'edited' },
      { sym: 'ʈ', kind: 'normal' },
      { sym: 'c', kind: 'normal' },
      { sym: 'k', kind: 'normal' },
      { sym: 'ʔ', kind: 'split' },
    ],
  },
  {
    manner: t('bp.ph.ipaRow1'),
    cells: [
      { sym: 'm', kind: 'normal' },
      { sym: 'n', kind: 'normal' },
      { sym: 'ɳ', kind: 'normal' },
      { sym: 'ɲ', kind: 'normal' },
      { sym: 'ŋ', kind: 'edited' },
      { kind: 'impossible' },
    ],
  },
  {
    manner: t('bp.ph.ipaRow2'),
    cells: [
      { sym: 'ɸ', kind: 'normal' },
      { sym: 's', kind: 'normal' },
      { sym: 'ʂ', kind: 'normal' },
      { sym: 'ç', kind: 'edited' },
      { sym: 'x', kind: 'normal' },
      { sym: 'h', kind: 'normal' },
    ],
  },
  {
    manner: t('bp.ph.ipaRow3'),
    cells: [
      { sym: 'β̞', kind: 'normal' },
      { sym: 'ɹ', kind: 'normal' },
      { sym: 'ɻ', kind: 'normal' },
      { sym: 'j', kind: 'normal' },
      { sym: 'ɰ', kind: 'normal' },
      { kind: 'impossible' },
    ],
  },
]);

const mixerPresets = computed(() => [
  { name: t('bp.ph.mixP0'), tag: 'Modal', active: false },
  { name: t('bp.ph.mixP1'), tag: 'Breathy', active: true },
  { name: t('bp.ph.mixP2'), tag: 'Pressed', active: false },
  { name: t('bp.ph.mixP3'), tag: 'Creaky', active: false },
  { name: t('bp.ph.mixP4'), tag: 'Falsetto', active: false },
  { name: t('bp.ph.mixP5'), tag: 'Whisper', active: false },
]);

const mixerDualTracks = computed(() => [
  { name: t('bp.ph.mixT0N'), desc: t('bp.ph.mixT0D'), on: true },
  { name: t('bp.ph.mixT1N'), desc: t('bp.ph.mixT1D'), on: false },
  { name: t('bp.ph.mixT2N'), desc: t('bp.ph.mixT2D'), on: false },
  { name: t('bp.ph.mixT3N'), desc: t('bp.ph.mixT3D'), on: true },
]);

const continuumCells = computed(() => [
  {
    idx: 1,
    ratio: '100% A',
    f1f2: '720 / 1320 Hz',
    active: false,
    tongue: 'M 22 68 C 30 56, 42 48, 58 49 C 68 50, 75 56, 78 66 L 78 76 L 22 76 Z',
    lip: 'M 14 36 C 15 40, 16 45, 15 50 C 16 54, 15 58, 14 59',
  },
  {
    idx: 2,
    ratio: '75% A',
    f1f2: '660 / 1210 Hz',
    active: false,
    tongue: 'M 22 68 C 28 52, 40 43, 56 44 C 67 45, 74 53, 78 66 L 78 76 L 22 76 Z',
    lip: 'M 14 37 C 16 40, 17 45, 15 49 C 17 53, 16 57, 14 58',
  },
  {
    idx: 3,
    ratio: t('bp.ph.contMid'),
    f1f2: '600 / 1100 Hz',
    active: true,
    tongue: 'M 22 68 C 26 49, 38 38, 54 39 C 66 40, 74 50, 78 66 L 78 76 L 22 76 Z',
    lip: 'M 14 38 C 16 40, 18 44, 16 48 C 18 52, 16 56, 14 57',
  },
  {
    idx: 4,
    ratio: '75% B',
    f1f2: '550 / 990 Hz',
    active: false,
    tongue: 'M 22 68 C 25 46, 36 33, 53 34 C 66 35, 74 47, 78 66 L 78 76 L 22 76 Z',
    lip: 'M 14 39 C 17 40, 19 43, 17 47 C 19 51, 17 55, 14 56',
  },
  {
    idx: 5,
    ratio: '100% B',
    f1f2: '510 / 890 Hz',
    active: false,
    tongue: 'M 22 68 C 24 44, 34 30, 52 30 C 66 30, 74 44, 78 66 L 78 76 L 22 76 Z',
    lip: 'M 14 40 C 18 40, 20 43, 18 47 C 20 51, 18 55, 14 55',
  },
]);

const continuumOrganTable = computed(() => [
  { organ: t('bp.ph.orgLP'), a: '-0.15', cur: '+0.14', b: '+0.42' },
  { organ: t('bp.ph.orgTCX'), a: '-0.02', cur: '-0.68', b: '-1.35' },
  { organ: t('bp.ph.orgTCY'), a: '-2.01', cur: '-1.46', b: '-0.92' },
]);
</script>

<template>
  <div class="bp-root" :data-blueprint="blueprintKey">
    <!-- ==================== 1. 语音合成与标注 (main) ==================== -->
    <div v-if="blueprintKey === 'main'" class="bp-window">
      <!-- 顶栏条 -->
      <div class="bp-topstrip">
        <div
          class="bp-hot bp-hot-bar"
          :class="{ 'is-active': isHot('files') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('files')"
          @keydown.enter.prevent="selectHotspot('files')"
          @keydown.space.prevent="selectHotspot('files')"
        >
          <span class="bp-badge">1</span>
          <span class="btn xs"><IconSvg name="upload" :size="10" />{{ t('bp.ph.openFile') }}</span>
          <span class="btn xs"><IconSvg name="folder-open" :size="10" />{{ t('bp.ph.corpusDir') }}</span>
          <span class="metric-chip bp-chip-sm">{{ t('bp.ph.jd2Chip') }}</span>
        </div>

        <div
          class="bp-hot bp-hot-bar bp-bar-right"
          :class="{ 'is-active': isHot('engine') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('engine')"
          @keydown.enter.prevent="selectHotspot('engine')"
          @keydown.space.prevent="selectHotspot('engine')"
        >
          <span class="bp-badge">2</span>
          <span class="bp-sel">Tract2Vox-Lite<IconSvg name="chevron-down" :size="9" /></span>
          <span class="bp-sel">{{ t('bp.ph.defVoice') }}<IconSvg name="chevron-down" :size="9" /></span>
          <span class="bp-sel"><IconSvg name="send" :size="9" />{{ t('bp.ph.sendAudio') }}<IconSvg name="chevron-down" :size="9" /></span>
          <span class="btn xs primary"><IconSvg name="download" :size="10" />{{ t('bp.ph.export') }}</span>
        </div>
      </div>

      <!-- 上半区三列 -->
      <div class="bp-main-topgrid">
        <!-- 左栏: ipa-board -->
        <div
          class="panel bp-panel bp-hot"
          :class="{ 'is-active': isHot('ipa-board') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('ipa-board')"
          @keydown.enter.prevent="selectHotspot('ipa-board')"
          @keydown.space.prevent="selectHotspot('ipa-board')"
        >
          <span class="bp-badge">3</span>
          <div class="p-head bp-phead">
            <span>{{ t('bp.ph.phoneRep') }}</span>
            <span class="btn xs"><IconSvg name="ipa" :size="10" />{{ t('bp.ph.fullIpa') }}</span>
          </div>
          <div class="bp-pbody bp-col">
            <div class="seg bp-seg bp-seg-stretch">
              <span class="bp-seg-item is-on">{{ t('bp.ph.tabVow') }}</span>
              <span class="bp-seg-item">{{ t('bp.ph.tabCon') }}</span>
              <span class="bp-seg-item">{{ t('bp.ph.tabDia') }}</span>
              <span class="bp-seg-item">{{ t('bp.ph.tabFav') }}</span>
            </div>
            <div class="bp-ipa-grid">
              <span
                v-for="item in mainIpaKeys"
                :key="item.sym"
                class="ipa bp-ipa-key"
                :class="{ 'is-picked': item.active }"
              >
                {{ item.sym }}
              </span>
            </div>
            <div class="bp-row-between bp-mt-auto">
              <span class="bp-muted-txt">{{ t('bp.ph.curColon') }}<strong class="ipa">/a/</strong></span>
              <span class="btn xs"><IconSvg name="volume" :size="10" />{{ t('bp.ph.vPlay') }}</span>
            </div>
          </div>
        </div>

        <!-- 中栏: tract + tract-live -->
        <div class="panel bp-panel bp-col-flush">
          <div
            class="bp-hot bp-hot-inset bp-col bp-grow"
            :class="{ 'is-active': isHot('tract') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('tract')"
            @keydown.enter.prevent="selectHotspot('tract')"
            @keydown.space.prevent="selectHotspot('tract')"
          >
            <span class="bp-badge">4</span>
            <div class="p-head bp-phead">
              <div class="seg bp-seg">
                <span class="bp-seg-item is-on">{{ t('bp.ph.sag2d') }}</span>
                <span class="bp-seg-item">{{ t('bp.ph.spa3d') }}</span>
              </div>
              <div class="bp-inline">
                <span class="btn xs active"><IconSvg name="eye" :size="9" />{{ t('bp.ph.orgLbl') }}</span>
                <span class="btn xs active"><IconSvg name="sliders" :size="9" />{{ t('bp.ph.fineParam') }}</span>
                <span class="btn xs"><IconSvg name="refresh" :size="9" />{{ t('bp.ph.reset') }}</span>
              </div>
            </div>
            <div class="bp-tract-split">
              <div class="bp-sci-box bp-tract-canvas">
                <svg class="bp-svg" viewBox="0 0 210 132" aria-hidden="true">
                  <!-- 颅骨与鼻腔参考线 -->
                  <path
                    d="M 48 16 C 72 10, 118 12, 146 32 C 164 46, 170 72, 170 116"
                    fill="none"
                    stroke="var(--muted)"
                    stroke-opacity="0.34"
                    stroke-width="1.2"
                    stroke-dasharray="3 3"
                  />
                  <!-- 硬腭与软腭悬雍垂 -->
                  <path
                    d="M 38 42 C 52 28, 86 24, 116 32 C 128 36, 138 46, 142 58 C 144 63, 140 66, 136 62 C 132 54, 122 46, 112 42"
                    fill="color-mix(in srgb, var(--muted) 14%, transparent)"
                    stroke="var(--text)"
                    stroke-opacity="0.72"
                    stroke-width="1.6"
                    stroke-linecap="round"
                  />
                  <!-- 咽后壁与喉道 -->
                  <path
                    d="M 156 36 C 161 58, 161 86, 158 120"
                    fill="none"
                    stroke="var(--text)"
                    stroke-opacity="0.65"
                    stroke-width="1.7"
                    stroke-linecap="round"
                  />
                  <!-- 唇部轮廓与齿 -->
                  <path
                    d="M 26 48 C 34 45, 40 48, 39 54 M 26 76 C 35 79, 41 75, 40 69"
                    fill="none"
                    stroke="var(--text)"
                    stroke-opacity="0.76"
                    stroke-width="1.8"
                    stroke-linecap="round"
                  />
                  <rect x="38" y="47" width="4" height="8" rx="1.5" fill="var(--panel)" stroke="var(--muted)" stroke-width="1" />
                  <rect x="40" y="69" width="4" height="7" rx="1.5" fill="var(--panel)" stroke="var(--muted)" stroke-width="1" />
                  <!-- 舌体 + 舌尖 + 舌根 -->
                  <path
                    d="M 46 72 C 56 66, 68 56, 88 53 C 110 50, 126 60, 134 78 C 140 92, 142 108, 141 120 L 66 120 C 56 108, 48 92, 46 72 Z"
                    fill="var(--tract-tongue)"
                    stroke="var(--tract-tongue-stroke)"
                    stroke-width="2"
                  />
                  <!-- 声门线 -->
                  <line x1="138" y1="112" x2="160" y2="112" stroke="var(--teal)" stroke-width="2" stroke-dasharray="2 2" />
                  <!-- 器官细引线 -->
                  <text x="64" y="21" fill="var(--muted)" font-size="8">{{ t('bp.ph.hardPalate') }}</text>
                  <text x="148" y="30" fill="var(--muted)" font-size="8">{{ t('bp.ph.velum') }}</text>
                  <text x="163" y="114" fill="var(--teal)" font-size="7.5">{{ t('bp.ph.glottis') }}</text>
                  <!-- 4 个蓝色控制点手柄 -->
                  <g>
                    <circle cx="33" cy="54" r="4.2" fill="var(--accent)" stroke="var(--panel)" stroke-width="1.5" />
                    <circle cx="58" cy="64" r="4.2" fill="var(--accent)" stroke="var(--panel)" stroke-width="1.5" />
                    <circle cx="96" cy="58" r="4.6" fill="var(--accent)" stroke="var(--panel)" stroke-width="1.6" />
                    <circle cx="136" cy="56" r="4.2" fill="var(--accent)" stroke="var(--panel)" stroke-width="1.5" />
                  </g>
                </svg>
              </div>
              <div class="bp-slider-drawer">
                <div class="bp-drawer-title">{{ t('bp.ph.sliders19') }}</div>
                <div v-for="s in mainSliders" :key="s.key" class="bp-mini-slider">
                  <div class="bp-mini-slider-top">
                    <span class="mono">{{ s.key }}</span>
                    <span class="mono bp-accent-txt">{{ s.val }}</span>
                  </div>
                  <div class="bp-mini-track">
                    <span class="bp-mini-fill" :style="{ width: `${s.pct}%` }" />
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div
            class="bp-hot bp-tract-foot"
            :class="{ 'is-active': isHot('tract-live') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('tract-live')"
            @keydown.enter.prevent="selectHotspot('tract-live')"
            @keydown.space.prevent="selectHotspot('tract-live')"
          >
            <span class="bp-badge">5</span>
            <span class="btn xs">{{ t('bp.ph.voicedUnv') }}</span>
            <span class="btn xs active"><IconSvg name="volume" :size="9" />{{ t('bp.ph.sustain') }}</span>
            <span class="btn xs primary">{{ t('bp.ph.assignIpa') }}</span>
          </div>
        </div>

        <!-- 右栏: acoustics -->
        <div
          class="panel bp-panel bp-hot"
          :class="{ 'is-active': isHot('acoustics') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('acoustics')"
          @keydown.enter.prevent="selectHotspot('acoustics')"
          @keydown.space.prevent="selectHotspot('acoustics')"
        >
          <span class="bp-badge">6</span>
          <div class="p-head bp-phead">
            <span>{{ t('bp.ph.acoustics') }}</span>
            <div class="bp-inline">
              <span class="tree-tag bp-tag-xs">5 kHz</span>
              <span class="bp-pill is-on">{{ t('bp.ph.pArea') }}</span>
              <span class="bp-pill is-on">{{ t('bp.ph.pFormant') }}</span>
              <span class="bp-pill is-on">{{ t('bp.ph.pLip') }}</span>
              <span class="bp-pill is-on">{{ t('bp.ph.pVowel') }}</span>
            </div>
          </div>
          <div class="bp-pbody bp-acoustics-grid">
            <!-- A(x) 面积曲线 -->
            <div class="bp-sci-box bp-mini-plot">
              <span class="bp-plot-label">{{ t('bp.ph.axArea') }}</span>
              <svg class="bp-svg" viewBox="0 0 110 56" aria-hidden="true">
                <line x1="8" y1="46" x2="104" y2="46" stroke="var(--border)" stroke-width="0.9" />
                <path
                  d="M 10 46 L 10 38 C 22 36, 30 18, 44 18 C 56 18, 66 35, 78 30 C 88 26, 95 14, 102 22 L 102 46 Z"
                  fill="color-mix(in srgb, var(--teal) 24%, transparent)"
                  stroke="var(--teal)"
                  stroke-width="1.6"
                />
              </svg>
            </div>
            <!-- H(f) 共振峰曲线 -->
            <div class="bp-sci-box bp-mini-plot">
              <span class="bp-plot-label">{{ t('bp.ph.hfFormant') }}</span>
              <svg class="bp-svg" viewBox="0 0 110 56" aria-hidden="true">
                <line x1="8" y1="46" x2="104" y2="46" stroke="var(--border)" stroke-width="0.9" />
                <line x1="28" y1="14" x2="28" y2="46" stroke="var(--accent)" stroke-opacity="0.35" stroke-dasharray="2 2" />
                <line x1="56" y1="18" x2="56" y2="46" stroke="var(--accent)" stroke-opacity="0.35" stroke-dasharray="2 2" />
                <line x1="84" y1="24" x2="84" y2="46" stroke="var(--accent)" stroke-opacity="0.35" stroke-dasharray="2 2" />
                <path
                  d="M 10 42 C 18 36, 22 14, 28 14 C 34 14, 42 36, 48 34 C 52 32, 54 18, 56 18 C 60 18, 66 36, 74 36 C 79 36, 81 24, 84 24 C 89 24, 96 40, 102 42"
                  fill="none"
                  stroke="var(--accent)"
                  stroke-width="1.7"
                />
              </svg>
            </div>
            <!-- 正面唇形椭圆 -->
            <div class="bp-sci-box bp-mini-plot">
              <span class="bp-plot-label">{{ t('bp.ph.frontLip') }}</span>
              <svg class="bp-svg" viewBox="0 0 110 56" aria-hidden="true">
                <path
                  d="M 22 30 C 34 18, 46 21, 55 24 C 64 21, 76 18, 88 30 C 76 42, 64 44, 55 44 C 46 44, 34 42, 22 30 Z"
                  fill="var(--tract-tongue)"
                  stroke="var(--tract-tongue-stroke)"
                  stroke-width="1.4"
                />
                <ellipse cx="55" cy="31" rx="18" ry="8" fill="var(--sidebar)" stroke="var(--accent)" stroke-width="1.3" />
              </svg>
            </div>
            <!-- 元音四边形散点 -->
            <div class="bp-sci-box bp-mini-plot">
              <span class="bp-plot-label">{{ t('bp.ph.vowelSpace') }}</span>
              <svg class="bp-svg" viewBox="0 0 110 56" aria-hidden="true">
                <polygon
                  points="18,14 92,14 92,46 44,46"
                  fill="none"
                  stroke="var(--muted)"
                  stroke-opacity="0.55"
                  stroke-width="1.1"
                />
                <line x1="27" y1="25" x2="92" y2="25" stroke="var(--border)" stroke-width="0.8" />
                <line x1="36" y1="36" x2="92" y2="36" stroke="var(--border)" stroke-width="0.8" />
                <circle cx="23" cy="17" r="2.3" fill="var(--teal)" />
                <circle cx="88" cy="17" r="2.3" fill="var(--teal)" />
                <circle cx="52" cy="41" r="3.4" fill="var(--accent)" stroke="var(--panel)" stroke-width="1.2" />
                <circle cx="80" cy="40" r="2.3" fill="var(--muted)" />
              </svg>
            </div>
          </div>
        </div>
      </div>

      <!-- 下半区通栏 -->
      <div class="panel bp-panel bp-col-flush">
        <div
          class="bp-hot bp-compile-bar"
          :class="{ 'is-active': isHot('compile-bar') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('compile-bar')"
          @keydown.enter.prevent="selectHotspot('compile-bar')"
          @keydown.space.prevent="selectHotspot('compile-bar')"
        >
          <span class="bp-badge">7</span>
          <span class="btn xs primary"><IconSvg name="play" :size="9" />{{ t('bp.ph.play') }}</span>
          <span class="bp-fake-inp mono">{{ t('example.bp.ph.mockInput') }}</span>
          <span class="bp-sel"><IconSvg name="book" :size="9" />{{ t('bp.ph.dict') }}<IconSvg name="chevron-down" :size="8" /></span>
          <span class="bp-sel">1.0×<IconSvg name="chevron-down" :size="8" /></span>
          <span class="btn xs primary">{{ t('bp.ph.compile') }}</span>
        </div>

        <div
          class="bp-hot bp-timeline-wrap"
          :class="{ 'is-active': isHot('timeline') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('timeline')"
          @keydown.enter.prevent="selectHotspot('timeline')"
          @keydown.space.prevent="selectHotspot('timeline')"
        >
          <span class="bp-badge">8</span>
          <div class="bp-tl-grid">
            <!-- 1. 音节/音素层 -->
            <div class="bp-tl-lbl">{{ t('bp.ph.tlSyl') }}</div>
            <div class="bp-tl-lane bp-tl-stack">
              <div class="bp-tl-lane bp-tl-4">
                <span class="bp-tl-cell">{{ t('example.bp.ph.cNi') }}</span>
                <span class="bp-tl-cell is-hi">{{ t('example.bp.ph.cHao') }}</span>
                <span class="bp-tl-cell">{{ t('example.bp.ph.cShi') }}</span>
                <span class="bp-tl-cell">{{ t('example.bp.ph.cJie') }}</span>
              </div>
              <div class="bp-tl-lane bp-tl-8 ipa">
                <span class="bp-tl-cell">n</span>
                <span class="bp-tl-cell">i</span>
                <span class="bp-tl-cell is-hi">x</span>
                <span class="bp-tl-cell is-hi">aʊ</span>
                <span class="bp-tl-cell">ʂ</span>
                <span class="bp-tl-cell">ʅ</span>
                <span class="bp-tl-cell">tɕ</span>
                <span class="bp-tl-cell">jɛ</span>
              </div>
            </div>
            <!-- 2. 构型关键帧层 -->
            <div class="bp-tl-lbl">{{ t('bp.ph.tlKf') }}</div>
            <div class="bp-tl-lane bp-tl-svg bp-tl-kf">
              <svg class="bp-svg" viewBox="0 0 360 22" preserveAspectRatio="none" aria-hidden="true">
                <line x1="0" y1="11" x2="360" y2="11" stroke="var(--border)" stroke-width="1" />
                <polygon points="88,4 94,11 88,18 82,11" fill="var(--accent)" />
                <polygon points="184,4 190,11 184,18 178,11" fill="var(--panel)" stroke="var(--accent)" stroke-width="1.4" />
                <polygon points="282,4 288,11 282,18 276,11" fill="var(--panel)" stroke="var(--teal)" stroke-width="1.4" />
              </svg>
            </div>
            <!-- 3. F0 基频层 -->
            <div class="bp-tl-lbl">{{ t('bp.ph.tlF0') }}</div>
            <div class="bp-tl-lane bp-tl-svg">
              <svg class="bp-svg" viewBox="0 0 360 32" preserveAspectRatio="none" aria-hidden="true">
                <path
                  d="M 4 22 C 36 16, 62 24, 96 26 C 128 27, 152 15, 184 13 C 224 9, 260 6, 304 9 C 330 11, 344 16, 356 19"
                  fill="none"
                  stroke="var(--violet)"
                  stroke-width="1.8"
                />
                <path
                  d="M 182 14 C 218 8, 258 4, 302 8 C 326 10, 342 15, 356 17"
                  fill="none"
                  stroke="var(--warning)"
                  stroke-width="1.8"
                  stroke-dasharray="4 2"
                />
                <circle cx="96" cy="26" r="2.8" fill="var(--panel)" stroke="var(--violet)" stroke-width="1.5" />
                <circle cx="184" cy="13" r="2.8" fill="var(--panel)" stroke="var(--warning)" stroke-width="1.5" />
                <circle cx="268" cy="6" r="2.8" fill="var(--panel)" stroke="var(--warning)" stroke-width="1.5" />
              </svg>
            </div>
            <!-- 4. 发声态层 -->
            <div class="bp-tl-lbl">{{ t('bp.ph.tlVoqs') }}</div>
            <div class="bp-tl-lane bp-tl-voqs">
              <span class="bp-voqs-span">{{ t('bp.ph.mixP0') }}</span>
              <span class="bp-voqs-pill">{{ t('bp.ph.voqsFal') }}</span>
            </div>
            <!-- 5. 声门下压层 -->
            <div class="bp-tl-lbl">{{ t('bp.ph.tlPr') }}</div>
            <div class="bp-tl-lane bp-tl-svg">
              <svg class="bp-svg" viewBox="0 0 360 26" preserveAspectRatio="none" aria-hidden="true">
                <path
                  d="M 4 21 C 28 10, 82 9, 140 10 C 198 11, 268 12, 326 15 C 342 17, 352 20, 358 22"
                  fill="none"
                  stroke="var(--teal)"
                  stroke-width="1.6"
                />
                <circle cx="140" cy="10" r="2.6" fill="var(--panel)" stroke="var(--teal)" stroke-width="1.4" />
                <circle cx="268" cy="12" r="2.6" fill="var(--panel)" stroke="var(--teal)" stroke-width="1.4" />
              </svg>
            </div>
            <!-- 红色播放头线 -->
            <div class="bp-playhead" style="left: 44%" aria-hidden="true" />
          </div>
        </div>
      </div>
    </div>

    <!-- ==================== 2. 国际音标表 Plus (ipa) ==================== -->
    <div v-else-if="blueprintKey === 'ipa'" class="bp-window">
      <!-- 顶栏 -->
      <div class="bp-topstrip">
        <div
          class="bp-hot bp-hot-bar"
          :class="{ 'is-active': isHot('tabs-search') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('tabs-search')"
          @keydown.enter.prevent="selectHotspot('tabs-search')"
          @keydown.space.prevent="selectHotspot('tabs-search')"
        >
          <span class="bp-badge">1</span>
          <span class="btn xs"><IconSvg name="arrow-left" :size="9" />{{ t('bp.ph.backAnnot') }}</span>
          <div class="seg bp-seg">
            <span class="bp-seg-item is-on">IPA(381)</span>
            <span class="bp-seg-item">extIPA(209)</span>
            <span class="bp-seg-item">VoQS(65)</span>
          </div>
          <span class="bp-fake-inp bp-search-inp"><IconSvg name="search" :size="9" />{{ t('bp.ph.searchIpa') }}</span>
          <span class="bp-check-row">
            <span class="bp-check is-on"><IconSvg name="check" :size="8" /></span>
            <span>{{ t('bp.ph.clickPlay') }}</span>
          </span>
        </div>

        <div
          class="bp-hot bp-hot-bar bp-bar-right"
          :class="{ 'is-active': isHot('pose-set') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('pose-set')"
          @keydown.enter.prevent="selectHotspot('pose-set')"
          @keydown.space.prevent="selectHotspot('pose-set')"
        >
          <span class="bp-badge">2</span>
          <span class="bp-sel">{{ t('bp.ph.defPoseSet') }}<IconSvg name="chevron-down" :size="9" /></span>
          <span class="btn xs"><IconSvg name="plus" :size="9" />{{ t('bp.ph.newPoseSet') }}</span>
          <span class="btn xs"><IconSvg name="book" :size="9" />{{ t('bp.ph.refCorpus') }}</span>
        </div>
      </div>

      <!-- 主体 70:30 -->
      <div class="bp-ipa-body">
        <!-- 左栏 (70%) -->
        <div class="bp-col bp-gap-sm">
          <!-- 辅音矩阵 -->
          <div
            class="panel bp-panel bp-hot"
            :class="{ 'is-active': isHot('matrix') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('matrix')"
            @keydown.enter.prevent="selectHotspot('matrix')"
            @keydown.space.prevent="selectHotspot('matrix')"
          >
            <span class="bp-badge">3</span>
            <div class="p-head bp-phead">
              <span>{{ t('bp.ph.pulmMatrix') }}</span>
              <div class="bp-inline">
                <span class="bp-legend-dot is-accent" />{{ t('bp.ph.legSel') }}
                <span class="bp-legend-dot is-success" />{{ t('bp.ph.legEd') }}
                <span class="bp-legend-dot is-muted" />{{ t('bp.ph.legImp') }}
              </div>
            </div>
            <div class="bp-pbody">
              <div class="bp-matrix-grid">
                <span class="bp-mx-hdr">{{ t('bp.ph.mxCorner') }}</span>
                <span v-for="col in ipaMatrixCols" :key="col" class="bp-mx-hdr">{{ col }}</span>
                <template v-for="row in ipaMatrixRows" :key="row.manner">
                  <span class="bp-mx-rowhdr">{{ row.manner }}</span>
                  <span
                    v-for="(cell, ci) in row.cells"
                    :key="`${row.manner}-${ci}`"
                    class="ipa bp-mx-cell"
                    :class="`is-${cell.kind}`"
                  >
                    {{ cell.sym ?? '' }}
                  </span>
                </template>
              </div>
            </div>
          </div>

          <!-- 双元音图卡 -->
          <div
            class="panel bp-panel bp-hot"
            :class="{ 'is-active': isHot('vowels') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('vowels')"
            @keydown.enter.prevent="selectHotspot('vowels')"
            @keydown.space.prevent="selectHotspot('vowels')"
          >
            <span class="bp-badge">4</span>
            <div class="p-head bp-phead">
              <span>{{ t('bp.ph.vowTitle') }}</span>
              <div class="bp-inline">
                <div class="seg bp-seg">
                  <span class="bp-seg-item is-on">{{ t('bp.ph.origMeas') }}</span>
                  <span class="bp-seg-item">{{ t('bp.ph.tractRecon') }}</span>
                </div>
                <span class="bp-sel">{{ t('bp.ph.spkAdapt') }}<IconSvg name="chevron-down" :size="8" /></span>
              </div>
            </div>
            <div class="bp-pbody bp-two-col">
              <div class="bp-sci-box bp-vowel-card">
                <span class="bp-plot-label">{{ t('bp.ph.stdTrap') }}</span>
                <svg class="bp-svg" viewBox="0 0 160 88" aria-hidden="true">
                  <polygon points="22,16 142,16 142,76 62,76" fill="none" stroke="var(--text)" stroke-opacity="0.58" stroke-width="1.3" />
                  <line x1="82" y1="16" x2="102" y2="76" stroke="var(--border)" stroke-width="0.9" />
                  <line x1="35" y1="36" x2="142" y2="36" stroke="var(--border)" stroke-width="0.9" />
                  <line x1="49" y1="56" x2="142" y2="56" stroke="var(--border)" stroke-width="0.9" />
                  <circle cx="22" cy="16" r="3" fill="var(--teal)" />
                  <text x="12" y="15" class="ipa" fill="var(--text)" font-size="11">i</text>
                  <circle cx="34" cy="16" r="4" fill="var(--accent)" stroke="var(--panel)" stroke-width="1.4" />
                  <text x="39" y="14" class="ipa" fill="var(--accent)" font-size="11" font-weight="700">y</text>
                  <circle cx="142" cy="16" r="3" fill="var(--teal)" />
                  <text x="146" y="16" class="ipa" fill="var(--text)" font-size="11">u</text>
                  <circle cx="62" cy="76" r="3" fill="var(--warning)" />
                  <text x="50" y="84" class="ipa" fill="var(--text)" font-size="11">a</text>
                </svg>
              </div>
              <div class="bp-sci-box bp-vowel-card">
                <span class="bp-plot-label">{{ t('bp.ph.f1f2Plot') }}</span>
                <svg class="bp-svg" viewBox="0 0 160 88" aria-hidden="true">
                  <line x1="16" y1="14" x2="148" y2="14" stroke="var(--border)" stroke-width="0.8" />
                  <line x1="148" y1="14" x2="148" y2="78" stroke="var(--border)" stroke-width="0.8" />
                  <ellipse cx="44" cy="24" rx="14" ry="7" fill="color-mix(in srgb, var(--accent) 16%, transparent)" stroke="var(--accent)" stroke-width="1" stroke-dasharray="2 2" />
                  <circle cx="32" cy="22" r="2.6" fill="var(--teal)" />
                  <circle cx="44" cy="24" r="3.6" fill="var(--accent)" stroke="var(--panel)" stroke-width="1.2" />
                  <circle cx="132" cy="25" r="2.6" fill="var(--teal)" />
                  <circle cx="96" cy="46" r="2.4" fill="var(--violet)" />
                  <circle cx="78" cy="68" r="2.6" fill="var(--warning)" />
                  <circle cx="120" cy="64" r="2.4" fill="var(--muted)" />
                  <text x="20" y="82" fill="var(--muted)" font-size="7.5">F2 (Hz) ←</text>
                  <text x="122" y="82" fill="var(--muted)" font-size="7.5">F1 ↓</text>
                </svg>
              </div>
            </div>
          </div>

          <!-- 波形/语谱图参考区 -->
          <div
            class="panel bp-panel bp-hot"
            :class="{ 'is-active': isHot('waveform') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('waveform')"
            @keydown.enter.prevent="selectHotspot('waveform')"
            @keydown.space.prevent="selectHotspot('waveform')"
          >
            <span class="bp-badge">5</span>
            <div class="p-head bp-phead">
              <span>{{ t('bp.ph.refComp') }}</span>
              <div class="bp-inline">
                <span class="btn xs"><IconSvg name="download" :size="9" />{{ t('bp.ph.dlOne') }}</span>
                <span class="btn xs">{{ t('bp.ph.dlAll') }}</span>
              </div>
            </div>
            <div class="bp-pbody bp-col bp-gap-xs">
              <div class="bp-two-col">
                <div class="bp-sci-box bp-wave-strip">
                  <svg class="bp-svg" viewBox="0 0 180 34" preserveAspectRatio="none" aria-hidden="true">
                    <path
                      d="M 0 17 L 14 17 L 22 9 L 30 25 L 38 6 L 46 28 L 56 8 L 66 26 L 78 5 L 90 29 L 102 7 L 114 27 L 126 10 L 138 24 L 152 13 L 166 17 L 180 17"
                      fill="none"
                      stroke="var(--accent)"
                      stroke-width="1.4"
                    />
                    <line x1="94" y1="0" x2="94" y2="34" stroke="var(--danger)" stroke-width="1.3" />
                  </svg>
                </div>
                <div class="bp-sci-box bp-spec-strip">
                  <div class="bp-spec-bands" />
                  <div class="bp-playhead" style="left: 52%" aria-hidden="true" />
                </div>
              </div>
              <div class="bp-inline">
                <span class="btn xs active"><IconSvg name="play" :size="8" />{{ t('bp.ph.origRec') }}</span>
                <span class="bp-muted-txt">{{ t('bp.ph.frameCur') }}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 右栏 (30%) -->
        <div class="bp-col bp-gap-sm">
          <!-- 右上: 构型检视与编辑 -->
          <div
            class="panel bp-panel bp-hot bp-grow"
            :class="{ 'is-active': isHot('tract') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('tract')"
            @keydown.enter.prevent="selectHotspot('tract')"
            @keydown.space.prevent="selectHotspot('tract')"
          >
            <span class="bp-badge">6</span>
            <div class="p-head bp-phead">
              <div class="bp-inline">
                <span class="ipa bp-ipa-hero">[y]</span>
                <span class="bp-muted-txt">{{ t('bp.ph.yDesc') }}</span>
              </div>
              <span class="btn xs active">{{ t('bp.ph.favPhone') }}</span>
            </div>
            <div class="bp-pbody bp-col bp-gap-xs">
              <div class="seg bp-seg bp-seg-stretch">
                <span class="bp-seg-item is-on">{{ t('bp.ph.edPose') }}</span>
                <span class="bp-seg-item">{{ t('bp.ph.invStatic') }}</span>
                <span class="bp-seg-item">{{ t('bp.ph.dynPose') }}</span>
              </div>
              <div class="bp-row-between">
                <span class="bp-muted-txt">{{ t('bp.ph.m33Manifold') }}</span>
                <span class="btn xs"><IconSvg name="sliders" :size="9" />{{ t('bp.ph.targetTune') }}</span>
              </div>
              <div class="bp-sci-box bp-ipa-tract-box">
                <svg class="bp-svg" viewBox="0 0 180 140" aria-hidden="true">
                  <path
                    d="M 32 42 C 48 24, 82 20, 114 30 C 128 35, 138 47, 142 61"
                    fill="none"
                    stroke="var(--text)"
                    stroke-opacity="0.72"
                    stroke-width="1.7"
                    stroke-linecap="round"
                  />
                  <path
                    d="M 154 34 C 158 58, 158 90, 155 128"
                    fill="none"
                    stroke="var(--text)"
                    stroke-opacity="0.62"
                    stroke-width="1.7"
                    stroke-linecap="round"
                  />
                  <!-- 圆唇突出 -->
                  <path
                    d="M 18 48 C 28 45, 34 49, 32 56 M 18 72 C 28 75, 34 70, 32 63"
                    fill="none"
                    stroke="var(--accent)"
                    stroke-width="2"
                    stroke-linecap="round"
                  />
                  <!-- 高前舌位 [y] -->
                  <path
                    d="M 38 66 C 46 44, 64 31, 86 35 C 106 39, 122 58, 130 82 C 136 98, 138 114, 138 128 L 58 128 C 48 110, 40 88, 38 66 Z"
                    fill="var(--tract-tongue)"
                    stroke="var(--tract-tongue-stroke)"
                    stroke-width="2"
                  />
                  <circle cx="24" cy="56" r="3.8" fill="var(--accent)" stroke="var(--panel)" stroke-width="1.4" />
                  <circle cx="72" cy="36" r="4.2" fill="var(--accent)" stroke="var(--panel)" stroke-width="1.5" />
                </svg>
              </div>
            </div>
          </div>

          <!-- 右下: actions -->
          <div
            class="panel bp-panel bp-hot"
            :class="{ 'is-active': isHot('actions') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('actions')"
            @keydown.enter.prevent="selectHotspot('actions')"
            @keydown.space.prevent="selectHotspot('actions')"
          >
            <span class="bp-badge">7</span>
            <div class="p-head bp-phead"><span>{{ t('bp.ph.actHead') }}</span></div>
            <div class="bp-pbody bp-col bp-gap-xs">
              <div class="bp-two-col">
                <span class="btn xs"><IconSvg name="mic" :size="9" />{{ t('bp.ph.recPhone') }}</span>
                <span class="btn xs"><IconSvg name="volume" :size="9" />{{ t('bp.ph.acaPlay') }}</span>
              </div>
              <span class="btn xs primary bp-full">{{ t('bp.ph.writeTl') }}</span>
              <div class="bp-two-col">
                <span class="btn xs"><IconSvg name="copy" :size="9" />{{ t('bp.ph.saveAs') }}</span>
                <span class="btn xs"><IconSvg name="refresh" :size="9" />{{ t('bp.ph.restoreDef') }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ==================== 3. 声道动态重建 (m27) ==================== -->
    <div v-else-if="blueprintKey === 'm27'" class="bp-window">
      <!-- 交互预览模式切换条 -->
      <div class="bp-preview-bar">
        <span class="bp-muted-txt">{{ t('bp.ph.m27PrevLbl') }}</span>
        <div class="seg bp-seg">
          <button
            type="button"
            :class="{ active: m27PreviewMode === 'offline' }"
            @click="m27PreviewMode = 'offline'"
          >
            {{ t('bp.ph.m27Off') }}
          </button>
          <button
            type="button"
            :class="{ active: m27PreviewMode === 'realtime3d' }"
            @click="m27PreviewMode = 'realtime3d'"
          >
            {{ t('bp.ph.m27Rt') }}
          </button>
        </div>
      </div>

      <!-- 三栏主网格 24% 50% 26% -->
      <div class="bp-m27-grid">
        <!-- 左栏 -->
        <div class="bp-col bp-gap-sm">
          <!-- 1: input -->
          <div
            class="panel bp-panel bp-hot"
            :class="{ 'is-active': isHot('input') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('input')"
            @keydown.enter.prevent="selectHotspot('input')"
            @keydown.space.prevent="selectHotspot('input')"
          >
            <span class="bp-badge">1</span>
            <div class="p-head bp-phead"><span>{{ t('bp.ph.m27InH') }}</span></div>
            <div class="bp-pbody bp-wrap-ctls">
              <span class="btn xs"><IconSvg name="upload" :size="9" />{{ t('bp.ph.impAudio') }}</span>
              <span class="btn xs"><IconSvg name="mic" :size="9" />{{ t('bp.ph.micRec') }}</span>
              <span class="btn xs"><IconSvg name="scissors" :size="9" />{{ t('bp.ph.editRec') }}</span>
              <span class="btn xs active">{{ t('bp.ph.denoiseIn') }}</span>
              <span class="btn xs"><IconSvg name="file" :size="9" />{{ t('bp.ph.impTg') }}</span>
            </div>
          </div>

          <!-- 2: voice-run -->
          <div
            class="panel bp-panel bp-hot"
            :class="{ 'is-active': isHot('voice-run') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('voice-run')"
            @keydown.enter.prevent="selectHotspot('voice-run')"
            @keydown.space.prevent="selectHotspot('voice-run')"
          >
            <span class="bp-badge">2</span>
            <div class="p-head bp-phead"><span>{{ t('bp.ph.m27RunH') }}</span></div>
            <div class="bp-pbody bp-col bp-gap-xs">
              <div class="bp-row-between bp-gap-xs">
                <span class="bp-sel bp-grow">{{ t('bp.ph.keepSpk') }}<IconSvg name="chevron-down" :size="8" /></span>
                <span class="btn xs"><IconSvg name="upload" :size="9" />{{ t('bp.ph.upRef') }}</span>
              </div>
              <span class="btn xs primary bp-full"><IconSvg name="reconstruct" :size="10" />{{ t('bp.ph.startRecon') }}</span>
              <span class="btn xs bp-full">{{ t('bp.ph.resynth') }}</span>
            </div>
          </div>

          <!-- 3: realtime -->
          <div
            class="panel bp-panel bp-hot"
            :class="{ 'is-active': isHot('realtime') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('realtime')"
            @keydown.enter.prevent="selectHotspot('realtime')"
            @keydown.space.prevent="selectHotspot('realtime')"
          >
            <span class="bp-badge">3</span>
            <div class="p-head bp-phead"><span>{{ t('bp.ph.rtH') }}</span></div>
            <div class="bp-pbody bp-col bp-gap-xs">
              <span class="bp-check-row"><span class="bp-check is-on"><IconSvg name="check" :size="8" /></span>{{ t('bp.ph.rtTract') }}</span>
              <span class="bp-check-row"><span class="bp-check" :class="{ 'is-on': m27PreviewMode === 'realtime3d' }"><IconSvg v-if="m27PreviewMode === 'realtime3d'" name="check" :size="8" /></span>{{ t('bp.ph.rtCam') }}</span>
              <span class="bp-check-row"><span class="bp-check is-on"><IconSvg name="check" :size="8" /></span>{{ t('bp.ph.rtAudio') }}</span>
              <span class="btn xs active bp-full"><IconSvg name="mic" :size="9" />{{ t('bp.ph.rtStart') }}</span>
            </div>
          </div>

          <!-- 8: handoff -->
          <div
            class="panel bp-panel bp-hot bp-mt-auto"
            :class="{ 'is-active': isHot('handoff') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('handoff')"
            @keydown.enter.prevent="selectHotspot('handoff')"
            @keydown.space.prevent="selectHotspot('handoff')"
          >
            <span class="bp-badge">8</span>
            <div class="bp-pbody">
              <span class="bp-sel bp-full"><IconSvg name="send" :size="9" />{{ t('bp.ph.sendAudio') }}<IconSvg name="chevron-down" :size="9" /></span>
            </div>
          </div>
        </div>

        <!-- 中栏 -->
        <div class="bp-col bp-gap-sm">
          <!-- 4 & 5: 两行传输条 -->
          <div class="panel bp-panel bp-col-flush">
            <div
              class="bp-hot bp-strip-row"
              :class="{ 'is-active': isHot('transport') }"
              role="button"
              tabindex="0"
              @click="selectHotspot('transport')"
              @keydown.enter.prevent="selectHotspot('transport')"
              @keydown.space.prevent="selectHotspot('transport')"
            >
              <span class="bp-badge">4</span>
              <span class="btn xs primary"><IconSvg name="play" :size="8" />{{ t('bp.ph.play') }}</span>
              <div class="seg bp-seg">
                <span class="bp-seg-item">{{ t('bp.ph.inOrig') }}</span>
                <span class="bp-seg-item is-on">{{ t('bp.ph.neuralRes') }}</span>
                <span class="bp-seg-item">{{ t('bp.ph.physRes') }}</span>
              </div>
              <span class="bp-sel">0.5×<IconSvg name="chevron-down" :size="8" /></span>
            </div>

            <div
              class="bp-hot bp-strip-row bp-border-top"
              :class="{ 'is-active': isHot('local-cut') }"
              role="button"
              tabindex="0"
              @click="selectHotspot('local-cut')"
              @keydown.enter.prevent="selectHotspot('local-cut')"
              @keydown.space.prevent="selectHotspot('local-cut')"
            >
              <span class="bp-badge">5</span>
              <span class="btn xs"><IconSvg name="volume" :size="9" />{{ t('bp.ph.audLocal') }}</span>
              <span class="btn xs"><IconSvg name="ipa" :size="9" />{{ t('bp.ph.assignIpaDots') }}</span>
              <span class="btn xs"><IconSvg name="trim" :size="9" />{{ t('bp.ph.trimSil') }}</span>
              <span class="btn xs"><IconSvg name="scissors" :size="9" />{{ t('bp.ph.cutSel') }}</span>
            </div>
          </div>

          <!-- 6: 主舞台 stage-curves -->
          <div
            class="panel bp-panel bp-hot bp-grow"
            :class="{ 'is-active': isHot('stage-curves') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('stage-curves')"
            @keydown.enter.prevent="selectHotspot('stage-curves')"
            @keydown.space.prevent="selectHotspot('stage-curves')"
          >
            <span class="bp-badge">6</span>
            <!-- 离线态 -->
            <template v-if="m27PreviewMode === 'offline'">
              <div class="p-head bp-phead">
                <div class="seg bp-seg">
                  <span class="bp-seg-item is-on">{{ t('bp.ph.dim33') }}</span>
                  <span class="bp-seg-item">{{ t('bp.ph.dim20') }}</span>
                  <span class="bp-seg-item">{{ t('bp.ph.dim13') }}</span>
                </div>
                <span class="tree-tag bp-tag-xs">1×</span>
              </div>
              <div class="bp-pbody bp-col bp-gap-xs bp-rel">
                <!-- 模拟语谱图 -->
                <div class="bp-sci-box bp-m27-spec">
                  <div class="bp-spec-bands" />
                  <span class="bp-plot-label">{{ t('bp.ph.spec5k') }}</span>
                </div>
                <!-- 两行对齐格子 -->
                <div class="bp-align-row bp-align-3">
                  <span class="bp-tl-cell">{{ t('example.bp.ph.cChun') }}</span>
                  <span class="bp-tl-cell is-hi">{{ t('example.bp.ph.cJiang') }}</span>
                  <span class="bp-tl-cell">{{ t('example.bp.ph.cChao') }}</span>
                </div>
                <div class="bp-align-row bp-align-6 ipa">
                  <span class="bp-tl-cell">ʈʂʰ</span>
                  <span class="bp-tl-cell">w</span>
                  <span class="bp-tl-cell">ə</span>
                  <span class="bp-tl-cell is-hi">n</span>
                  <span class="bp-tl-cell">tɕ</span>
                  <span class="bp-tl-cell">jɑŋ</span>
                </div>
                <!-- 4 条多色迷你曲线 SVG -->
                <div class="bp-sci-box bp-m27-curves">
                  <div class="bp-curve-legends">
                    <span class="bp-legend-item"><i class="bp-legend-dot is-accent" />{{ t('bp.ph.legJaw') }}</span>
                    <span class="bp-legend-item"><i class="bp-legend-dot is-teal" />{{ t('bp.ph.legTongue') }}</span>
                    <span class="bp-legend-item"><i class="bp-legend-dot is-violet" />{{ t('bp.ph.legF0') }}</span>
                    <span class="bp-legend-item"><i class="bp-legend-dot is-warning" />{{ t('bp.ph.tlPr') }}</span>
                  </div>
                  <svg class="bp-svg" viewBox="0 0 300 84" preserveAspectRatio="none" aria-hidden="true">
                    <line x1="0" y1="21" x2="300" y2="21" stroke="var(--border)" stroke-width="0.6" />
                    <line x1="0" y1="42" x2="300" y2="42" stroke="var(--border)" stroke-width="0.6" />
                    <line x1="0" y1="63" x2="300" y2="63" stroke="var(--border)" stroke-width="0.6" />
                    <!-- 喉颌 -->
                    <path d="M 4 16 C 42 8, 86 22, 134 14 C 186 6, 232 20, 296 12" fill="none" stroke="var(--accent)" stroke-width="1.6" />
                    <!-- 舌体 -->
                    <path d="M 4 36 C 50 42, 92 26, 148 34 C 198 41, 248 26, 296 35" fill="none" stroke="var(--teal)" stroke-width="1.6" />
                    <!-- 基频 -->
                    <path d="M 4 58 C 48 48, 108 50, 158 56 C 204 61, 246 46, 296 52" fill="none" stroke="var(--violet)" stroke-width="1.6" />
                    <!-- 声门下压 -->
                    <path d="M 4 76 C 36 66, 98 67, 152 68 C 210 69, 256 66, 296 77" fill="none" stroke="var(--warning)" stroke-width="1.6" />
                  </svg>
                </div>
                <div class="bp-playhead" style="left: 48%" aria-hidden="true" />
              </div>
            </template>

            <!-- 实时 3D 人头态 -->
            <template v-else>
              <div class="p-head bp-phead">
                <div class="seg bp-seg">
                  <span class="bp-seg-item is-on">{{ t('bp.ph.cam34') }}</span>
                  <span class="bp-seg-item">{{ t('bp.ph.camSide') }}</span>
                  <span class="bp-seg-item">{{ t('bp.ph.camFront') }}</span>
                  <span class="bp-seg-item">{{ t('bp.ph.camVf') }}</span>
                </div>
                <span class="bp-pill is-on">{{ t('bp.ph.cutaway') }}</span>
              </div>
              <div class="bp-pbody bp-col bp-gap-xs">
                <div class="bp-sci-box bp-head3d-stage">
                  <svg class="bp-svg" viewBox="0 0 280 180" aria-hidden="true">
                    <!-- 透视参考地网格 -->
                    <ellipse cx="140" cy="158" rx="96" ry="13" fill="color-mix(in srgb, var(--accent) 8%, transparent)" stroke="var(--border)" stroke-dasharray="3 3" />
                    <line x1="66" y1="158" x2="214" y2="158" stroke="var(--border)" stroke-width="0.8" />
                    <!-- 半透明 3D 侧脸头廓 -->
                    <path
                      d="M 118 22 C 158 18, 194 42, 198 84 C 200 112, 186 136, 174 150 L 138 152 L 136 138 C 118 138, 102 132, 98 120 C 94 114, 98 106, 94 102 C 90 98, 96 92, 91 88 C 84 82, 82 78, 90 70 C 95 64, 96 50, 102 38 C 106 28, 112 23, 118 22 Z"
                      fill="color-mix(in srgb, var(--accent) 11%, var(--panel))"
                      stroke="var(--accent)"
                      stroke-opacity="0.72"
                      stroke-width="1.6"
                    />
                    <!-- 经纬线立体感 -->
                    <path d="M 118 22 C 142 46, 148 92, 144 148" fill="none" stroke="var(--accent)" stroke-opacity="0.25" stroke-width="1" stroke-dasharray="3 3" />
                    <path d="M 96 66 C 128 60, 166 64, 194 74" fill="none" stroke="var(--accent)" stroke-opacity="0.22" stroke-width="1" />
                    <!-- 内部上腭 -->
                    <path d="M 98 92 C 112 80, 134 78, 150 88 C 156 92, 160 100, 162 108" fill="none" stroke="var(--text)" stroke-opacity="0.72" stroke-width="1.5" />
                    <!-- 内部发声舌体 -->
                    <path
                      d="M 102 108 C 112 96, 128 91, 142 97 C 152 102, 158 114, 158 128 L 116 128 C 108 122, 104 115, 102 108 Z"
                      fill="var(--tract-tongue)"
                      stroke="var(--tract-tongue-stroke)"
                      stroke-width="1.8"
                    />
                    <!-- 内部声带发光高亮 -->
                    <ellipse cx="152" cy="134" rx="10" ry="3.5" fill="color-mix(in srgb, var(--teal) 35%, transparent)" stroke="var(--teal)" stroke-width="1.4" />
                    <path d="M 164 134 C 172 130, 178 134, 184 134" fill="none" stroke="var(--teal)" stroke-width="1.2" stroke-dasharray="2 2" />
                    <text x="188" y="137" fill="var(--teal)" font-size="8.5">{{ t('bp.ph.vfVib') }}</text>
                    <text x="206" y="88" fill="var(--muted)" font-size="8.5">{{ t('bp.ph.faceMesh') }}</text>
                  </svg>
                </div>
                <div class="bp-row-between">
                  <span class="metric-chip bp-chip-sm">{{ t('bp.ph.localPriv') }}</span>
                  <span class="bp-muted-txt mono">28 ms · 30 fps</span>
                </div>
              </div>
            </template>
          </div>
        </div>

        <!-- 右栏 7: anatomy -->
        <div
          class="bp-hot bp-col bp-gap-sm"
          :class="{ 'is-active': isHot('anatomy') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('anatomy')"
          @keydown.enter.prevent="selectHotspot('anatomy')"
          @keydown.space.prevent="selectHotspot('anatomy')"
        >
          <span class="bp-badge">7</span>
          <!-- 上卡: 声道正中矢状面 -->
          <div class="panel bp-panel bp-grow">
            <div class="p-head bp-phead">
              <span>{{ t('bp.ph.midSag') }}</span>
              <span class="btn xs active"><IconSvg name="eye" :size="9" />{{ t('bp.ph.orgLbl') }}</span>
            </div>
            <div class="bp-pbody">
              <div class="bp-sci-box bp-m27-sagittal">
                <svg class="bp-svg" viewBox="0 0 150 116" aria-hidden="true">
                  <path d="M 24 34 C 40 20, 74 16, 102 26 C 114 32, 122 44, 125 56" fill="none" stroke="var(--text)" stroke-opacity="0.72" stroke-width="1.6" />
                  <path d="M 136 32 C 139 54, 139 82, 137 108" fill="none" stroke="var(--text)" stroke-opacity="0.62" stroke-width="1.6" />
                  <path d="M 16 42 C 23 40, 27 43, 26 48 M 16 64 C 23 66, 27 62, 26 57" fill="none" stroke="var(--text)" stroke-opacity="0.72" stroke-width="1.6" />
                  <path
                    d="M 32 60 C 42 46, 62 36, 82 40 C 100 44, 112 60, 118 80 L 120 108 L 50 108 C 40 94, 34 76, 32 60 Z"
                    fill="var(--tract-tongue)"
                    stroke="var(--tract-tongue-stroke)"
                    stroke-width="1.8"
                  />
                  <line x1="118" y1="100" x2="138" y2="100" stroke="var(--teal)" stroke-width="1.8" />
                </svg>
              </div>
            </div>
          </div>

          <!-- 下卡: 声门与声带 -->
          <div class="panel bp-panel">
            <div class="p-head bp-phead">
              <span>{{ t('bp.ph.glotCard') }}</span>
              <div class="seg bp-seg">
                <span class="bp-seg-item is-on">{{ t('bp.ph.strobe') }}</span>
                <span class="bp-seg-item">{{ t('bp.ph.realFreq') }}</span>
              </div>
            </div>
            <div class="bp-pbody bp-two-col">
              <!-- 俯视声带裂隙 -->
              <div class="bp-sci-box bp-glottis-box">
                <span class="bp-plot-label">{{ t('bp.ph.topGlot') }}</span>
                <svg class="bp-svg" viewBox="0 0 80 74" aria-hidden="true">
                  <ellipse cx="40" cy="40" rx="28" ry="26" fill="color-mix(in srgb, var(--muted) 12%, transparent)" stroke="var(--border)" stroke-width="1" />
                  <path d="M 40 18 C 30 28, 28 46, 36 60 C 38 48, 39 32, 40 18 Z" fill="var(--tract-tongue)" stroke="var(--tract-tongue-stroke)" stroke-width="1.3" />
                  <path d="M 40 18 C 50 28, 52 46, 44 60 C 42 48, 41 32, 40 18 Z" fill="var(--tract-tongue)" stroke="var(--tract-tongue-stroke)" stroke-width="1.3" />
                  <ellipse cx="40" cy="40" rx="4.5" ry="16" fill="var(--sidebar)" stroke="var(--teal)" stroke-width="1.1" />
                </svg>
              </div>
              <!-- 冠状面黏膜波 -->
              <div class="bp-sci-box bp-glottis-box">
                <span class="bp-plot-label">{{ t('bp.ph.corWave') }}</span>
                <svg class="bp-svg" viewBox="0 0 80 74" aria-hidden="true">
                  <path d="M 10 24 C 24 24, 34 32, 34 42 C 34 52, 24 60, 10 60 Z" fill="var(--tract-tongue)" stroke="var(--tract-tongue-stroke)" stroke-width="1.3" />
                  <path d="M 70 24 C 56 24, 46 32, 46 42 C 46 52, 56 60, 70 60 Z" fill="var(--tract-tongue)" stroke="var(--tract-tongue-stroke)" stroke-width="1.3" />
                  <path d="M 40 66 L 40 20 M 35 28 L 40 20 L 45 28" fill="none" stroke="var(--accent)" stroke-width="1.4" stroke-linecap="round" />
                </svg>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ==================== 4. 发声调音台 (mixer) ==================== -->
    <div v-else-if="blueprintKey === 'mixer'" class="bp-window">
      <!-- 交互预览模式切换条 -->
      <div class="bp-preview-bar">
        <span class="bp-muted-txt">{{ t('bp.ph.mixPrevLbl') }}</span>
        <div class="seg bp-seg">
          <button
            type="button"
            :class="{ active: mixerPreviewMode === 'single' }"
            @click="mixerPreviewMode = 'single'"
          >
            {{ t('bp.ph.mixSingle') }}
          </button>
          <button
            type="button"
            :class="{ active: mixerPreviewMode === 'dual' }"
            @click="mixerPreviewMode = 'dual'"
          >
            {{ t('bp.ph.mixDual') }}
          </button>
        </div>
      </div>

      <!-- 两栏布局 32% 68% -->
      <div class="bp-mixer-grid">
        <!-- 左栏 -->
        <div class="bp-col bp-gap-sm">
          <!-- 1: mode-model -->
          <div
            class="panel bp-panel bp-hot"
            :class="{ 'is-active': isHot('mode-model') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('mode-model')"
            @keydown.enter.prevent="selectHotspot('mode-model')"
            @keydown.space.prevent="selectHotspot('mode-model')"
          >
            <span class="bp-badge">1</span>
            <div class="p-head bp-phead"><span>{{ t('bp.ph.mixModeH') }}</span></div>
            <div class="bp-pbody bp-col bp-gap-xs">
              <div class="seg bp-seg bp-seg-stretch">
                <span class="bp-seg-item" :class="{ 'is-on': mixerPreviewMode === 'single' }">{{ t('bp.ph.mixSingleShort') }}</span>
                <span class="bp-seg-item" :class="{ 'is-on': mixerPreviewMode === 'dual' }">{{ t('bp.ph.mixDualShort') }}</span>
              </div>
              <span class="bp-sel bp-full">{{ t('bp.ph.t2vNeural') }}<IconSvg name="chevron-down" :size="9" /></span>
            </div>
          </div>

          <!-- 单人态左栏: 2 audio-in + 3 presets -->
          <template v-if="mixerPreviewMode === 'single'">
            <div
              class="panel bp-panel bp-hot"
              :class="{ 'is-active': isHot('audio-in') }"
              role="button"
              tabindex="0"
              @click="selectHotspot('audio-in')"
              @keydown.enter.prevent="selectHotspot('audio-in')"
              @keydown.space.prevent="selectHotspot('audio-in')"
            >
              <span class="bp-badge">2</span>
              <div class="p-head bp-phead"><span>{{ t('bp.ph.mixInH') }}</span></div>
              <div class="bp-pbody bp-wrap-ctls">
                <span class="btn xs"><IconSvg name="upload" :size="9" />{{ t('bp.ph.upAudio') }}</span>
                <span class="btn xs"><IconSvg name="mic" :size="9" />{{ t('bp.ph.micRec') }}</span>
                <span class="btn xs active">{{ t('bp.ph.sample') }}</span>
                <span class="btn xs">{{ t('bp.ph.denoise') }}</span>
                <span class="btn xs"><IconSvg name="scissors" :size="9" />{{ t('bp.ph.trimAnnot') }}</span>
              </div>
            </div>

            <div
              class="panel bp-panel bp-hot bp-grow"
              :class="{ 'is-active': isHot('presets') }"
              role="button"
              tabindex="0"
              @click="selectHotspot('presets')"
              @keydown.enter.prevent="selectHotspot('presets')"
              @keydown.space.prevent="selectHotspot('presets')"
            >
              <span class="bp-badge">3</span>
              <div class="p-head bp-phead"><span>{{ t('bp.ph.mixPresetH') }}</span></div>
              <div class="bp-pbody bp-col bp-gap-xs">
                <div class="bp-preset-grid">
                  <div
                    v-for="p in mixerPresets"
                    :key="p.tag"
                    class="bp-preset-card"
                    :class="{ 'is-picked': p.active }"
                  >
                    <span class="bp-preset-name">{{ p.name }}</span>
                    <span class="bp-preset-tag mono">{{ p.tag }}</span>
                  </div>
                </div>
                <div class="bp-row-between bp-mt-auto">
                  <span class="btn xs"><IconSvg name="sliders" :size="9" />{{ t('bp.ph.advGlot') }}</span>
                  <span class="btn xs">{{ t('bp.ph.savePreset') }}</span>
                </div>
              </div>
            </div>
          </template>

          <!-- 双人态左栏: 4 dual-tracks -->
          <template v-else>
            <div
              class="panel bp-panel bp-hot bp-grow"
              :class="{ 'is-active': isHot('dual-tracks') }"
              role="button"
              tabindex="0"
              @click="selectHotspot('dual-tracks')"
              @keydown.enter.prevent="selectHotspot('dual-tracks')"
              @keydown.space.prevent="selectHotspot('dual-tracks')"
            >
              <span class="bp-badge">4</span>
              <div class="p-head bp-phead"><span>{{ t('bp.ph.dualTrackH') }}</span></div>
              <div class="bp-pbody bp-col bp-gap-xs">
                <div
                  v-for="tr in mixerDualTracks"
                  :key="tr.name"
                  class="bp-track-row"
                  :class="{ 'is-on': tr.on }"
                >
                  <div class="bp-col">
                    <span class="bp-track-name">{{ tr.name }}</span>
                    <span class="bp-muted-txt">{{ tr.desc }}</span>
                  </div>
                  <span class="bp-switch" :class="{ 'is-on': tr.on }">
                    <i class="bp-switch-knob" />
                  </span>
                </div>
                <div class="bp-mt-auto">
                  <span class="bp-sel bp-full">{{ t('bp.ph.autoDtw') }}<IconSvg name="chevron-down" :size="9" /></span>
                </div>
              </div>
            </div>
          </template>
        </div>

        <!-- 右栏 -->
        <div class="bp-col bp-gap-sm">
          <!-- 双人态顶部额外显示 2: audio-in 双人输入舱 -->
          <div
            v-if="mixerPreviewMode === 'dual'"
            class="panel bp-panel bp-hot"
            :class="{ 'is-active': isHot('audio-in') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('audio-in')"
            @keydown.enter.prevent="selectHotspot('audio-in')"
            @keydown.space.prevent="selectHotspot('audio-in')"
          >
            <span class="bp-badge">2</span>
            <div class="bp-pbody bp-dual-deck">
              <div class="bp-deck-slot">
                <span class="tree-tag bp-tag-xs">0%</span>
                <strong>{{ t('bp.ph.spkA0') }}</strong>
                <span class="btn xs active">{{ t('bp.ph.sample') }}</span>
                <span class="btn xs"><IconSvg name="upload" :size="9" /></span>
              </div>
              <span class="bp-swap-mark">↔</span>
              <div class="bp-deck-slot">
                <span class="bp-pill is-on">100%</span>
                <strong>{{ t('bp.ph.spkB100') }}</strong>
                <span class="btn xs active">{{ t('bp.ph.sample') }}</span>
                <span class="btn xs"><IconSvg name="upload" :size="9" /></span>
              </div>
            </div>
          </div>

          <!-- 中部大卡: 曲线编辑 (5 quick-shapes + 6 curve-canvas + 7 guards-run) -->
          <div class="panel bp-panel bp-col-flush bp-grow">
            <!-- 5: quick-shapes -->
            <div
              class="bp-hot bp-strip-row bp-strip-wrap"
              :class="{ 'is-active': isHot('quick-shapes') }"
              role="button"
              tabindex="0"
              @click="selectHotspot('quick-shapes')"
              @keydown.enter.prevent="selectHotspot('quick-shapes')"
              @keydown.space.prevent="selectHotspot('quick-shapes')"
            >
              <span class="bp-badge">5</span>
              <div class="seg bp-seg">
                <span class="bp-seg-item is-on">{{ t('bp.ph.waveform') }}</span>
                <span class="bp-seg-item">{{ t('bp.ph.spectrogram') }}</span>
              </div>
              <span class="btn xs">{{ t('bp.ph.rampUp') }}</span>
              <span class="btn xs">{{ t('bp.ph.rampDown') }}</span>
              <span class="btn xs active">{{ t('bp.ph.endRamp') }}</span>
              <span class="btn xs">{{ t('bp.ph.full100') }}</span>
              <div class="bp-word-pills">
                <span class="bp-pill">{{ t('example.bp.ph.cChun') }}</span>
                <span class="bp-pill">{{ t('example.bp.ph.cJiang') }}</span>
                <span class="bp-pill is-on">{{ t('example.bp.ph.cChao') }}</span>
                <span class="bp-pill is-on">{{ t('example.bp.ph.cShui') }}</span>
              </div>
            </div>

            <!-- 6: curve-canvas -->
            <div
              class="bp-hot bp-curve-stage bp-border-top"
              :class="{ 'is-active': isHot('curve-canvas') }"
              role="button"
              tabindex="0"
              @click="selectHotspot('curve-canvas')"
              @keydown.enter.prevent="selectHotspot('curve-canvas')"
              @keydown.space.prevent="selectHotspot('curve-canvas')"
            >
              <span class="bp-badge">6</span>
              <div class="bp-sci-box bp-curve-box">
                <svg class="bp-svg" viewBox="0 0 360 118" preserveAspectRatio="none" aria-hidden="true">
                  <!-- 背景辅助横线 -->
                  <line x1="0" y1="26" x2="360" y2="26" stroke="var(--vm-grid-line)" stroke-width="0.9" />
                  <line x1="0" y1="59" x2="360" y2="59" stroke="var(--vm-grid-line)" stroke-width="0.9" />
                  <line x1="0" y1="92" x2="360" y2="92" stroke="var(--vm-grid-line)" stroke-width="0.9" />
                  <!-- 淡红清辅音保护带 -->
                  <rect x="64" y="0" width="38" height="118" fill="var(--vm-gate-block)" />
                  <rect x="206" y="0" width="32" height="118" fill="var(--vm-gate-block)" />
                  <text x="67" y="13" fill="var(--danger)" font-size="8">{{ t('bp.ph.voicelessGuard') }}</text>
                  <!-- 波形底图 -->
                  <path
                    d="M 0 59 L 12 59 L 18 46 L 24 72 L 32 38 L 40 80 L 48 44 L 56 74 L 68 57 L 80 61 L 96 56 L 112 40 L 124 78 L 136 34 L 148 84 L 162 42 L 176 76 L 192 48 L 210 58 L 228 60 L 248 38 L 262 80 L 276 34 L 290 84 L 306 42 L 322 76 L 338 50 L 352 59 L 360 59"
                    fill="none"
                    stroke="var(--vm-wave-color)"
                    stroke-width="1.3"
                  />
                  <!-- 双人态额外叠虚线幽灵轨 -->
                  <path
                    v-if="mixerPreviewMode === 'dual'"
                    d="M 10 92 C 74 88, 126 52, 188 46 C 244 40, 294 26, 350 22"
                    fill="none"
                    stroke="var(--violet)"
                    stroke-width="1.6"
                    stroke-dasharray="5 3"
                  />
                  <!-- 主题色权重填充 -->
                  <path
                    d="M 10 96 C 66 94, 118 82, 174 52 C 228 24, 286 22, 350 20 L 350 116 L 10 116 Z"
                    fill="var(--vm-curve-fill)"
                  />
                  <!-- 主题色平滑权重折线 -->
                  <path
                    d="M 10 96 C 66 94, 118 82, 174 52 C 228 24, 286 22, 350 20"
                    fill="none"
                    stroke="var(--vm-curve-eff)"
                    stroke-width="2.2"
                  />
                  <!-- 4 个圆点控制节点 -->
                  <circle cx="16" cy="96" r="4" fill="var(--vm-knot-fill)" stroke="var(--vm-knot-stroke)" stroke-width="2" />
                  <circle cx="118" cy="82" r="4" fill="var(--vm-knot-fill)" stroke="var(--vm-knot-stroke)" stroke-width="2" />
                  <circle cx="216" cy="34" r="4.5" fill="var(--vm-knot-active)" stroke="var(--panel)" stroke-width="1.8" />
                  <circle cx="344" cy="20" r="4" fill="var(--vm-knot-fill)" stroke="var(--vm-knot-stroke)" stroke-width="2" />
                </svg>
                <span class="bp-curve-cap mono">0% → 100% {{ mixerPreviewMode === 'dual' ? t('bp.ph.wtDual') : t('bp.ph.wtBreath') }}</span>
              </div>
            </div>

            <!-- 7: guards-run -->
            <div
              class="bp-hot bp-strip-row bp-row-between bp-border-top"
              :class="{ 'is-active': isHot('guards-run') }"
              role="button"
              tabindex="0"
              @click="selectHotspot('guards-run')"
              @keydown.enter.prevent="selectHotspot('guards-run')"
              @keydown.space.prevent="selectHotspot('guards-run')"
            >
              <span class="bp-badge">7</span>
              <div class="bp-inline">
                <span class="bp-check-row"><span class="bp-check is-on"><IconSvg name="check" :size="8" /></span>{{ t('bp.ph.softGate') }}</span>
                <span class="metric-chip bp-chip-sm">{{ t('bp.ph.smooth25') }}</span>
                <span class="bp-check-row"><span class="bp-check is-on"><IconSvg name="check" :size="8" /></span>{{ t('bp.ph.f0Link') }}</span>
              </div>
              <span class="btn xs primary">
                <IconSvg name="waveform" :size="10" />
                {{ mixerPreviewMode === 'dual' ? t('bp.ph.genDual') : t('bp.ph.genSingle') }}
              </span>
            </div>
          </div>

          <!-- 8: compare-send 底部大卡 -->
          <div
            class="panel bp-panel bp-hot"
            :class="{ 'is-active': isHot('compare-send') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('compare-send')"
            @keydown.enter.prevent="selectHotspot('compare-send')"
            @keydown.space.prevent="selectHotspot('compare-send')"
          >
            <span class="bp-badge">8</span>
            <div class="bp-pbody bp-col bp-gap-xs">
              <div class="bp-three-col">
                <div class="bp-mini-player">
                  <span class="btn xs"><IconSvg name="play" :size="8" /></span>
                  <div class="bp-col bp-grow">
                    <span class="bp-player-lbl">{{ mixerPreviewMode === 'dual' ? t('bp.ph.spkA') : t('bp.ph.origRef') }}</span>
                    <span class="bp-mini-track"><span class="bp-mini-fill" style="width: 35%" /></span>
                  </div>
                </div>
                <div class="bp-mini-player">
                  <span class="btn xs"><IconSvg name="play" :size="8" /></span>
                  <div class="bp-col bp-grow">
                    <span class="bp-player-lbl">{{ mixerPreviewMode === 'dual' ? t('bp.ph.spkB') : t('bp.ph.base0') }}</span>
                    <span class="bp-mini-track"><span class="bp-mini-fill" style="width: 52%" /></span>
                  </div>
                </div>
                <div class="bp-mini-player is-picked">
                  <span class="btn xs primary"><IconSvg name="play" :size="8" /></span>
                  <div class="bp-col bp-grow">
                    <span class="bp-player-lbl">{{ mixerPreviewMode === 'dual' ? t('bp.ph.mixRes') : t('bp.ph.morphRes') }}</span>
                    <span class="bp-mini-track"><span class="bp-mini-fill" style="width: 78%" /></span>
                  </div>
                </div>
              </div>
              <div class="bp-row-between bp-strip-wrap">
                <div class="bp-inline">
                  <span class="btn xs active">{{ t('bp.ph.abCycle') }}</span>
                  <span class="btn xs"><IconSvg name="download" :size="9" />{{ t('bp.ph.dlWav') }}</span>
                  <span class="btn xs">{{ t('bp.ph.specComp') }}</span>
                </div>
                <span class="bp-sel"><IconSvg name="send" :size="9" />{{ t('bp.ph.sendAudio') }}<IconSvg name="chevron-down" :size="8" /></span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ==================== 5. 声道连续统 (continuum) ==================== -->
    <div v-else class="bp-window">
      <!-- 两栏布局 29% 71% -->
      <div class="bp-cont-grid">
        <!-- 左栏 -->
        <div class="bp-col bp-gap-sm">
          <!-- 1: endpoints -->
          <div
            class="panel bp-panel bp-hot"
            :class="{ 'is-active': isHot('endpoints') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('endpoints')"
            @keydown.enter.prevent="selectHotspot('endpoints')"
            @keydown.space.prevent="selectHotspot('endpoints')"
          >
            <span class="bp-badge">1</span>
            <div class="p-head bp-phead"><span>{{ t('bp.ph.contEpH') }}</span></div>
            <div class="bp-pbody bp-col bp-gap-xs">
              <div class="bp-ep-card">
                <div class="bp-row-between">
                  <span class="tree-tag bp-tag-xs">A</span>
                  <strong>{{ t('example.bp.ph.epA') }}</strong>
                </div>
                <div class="bp-inline">
                  <span class="btn xs"><IconSvg name="mic" :size="9" />{{ t('bp.ph.rec') }}</span>
                  <span class="btn xs"><IconSvg name="upload" :size="9" />{{ t('bp.ph.imp') }}</span>
                </div>
              </div>
              <div class="bp-center">
                <span class="btn xs">{{ t('bp.ph.swapAB') }}</span>
              </div>
              <div class="bp-ep-card">
                <div class="bp-row-between">
                  <span class="bp-pill is-on">B</span>
                  <strong>{{ t('bp.ph.epB') }}</strong>
                </div>
                <div class="bp-inline">
                  <span class="btn xs"><IconSvg name="mic" :size="9" />{{ t('bp.ph.rec') }}</span>
                  <span class="btn xs"><IconSvg name="upload" :size="9" />{{ t('bp.ph.imp') }}</span>
                </div>
              </div>
            </div>
          </div>

          <!-- 2: axes -->
          <div
            class="panel bp-panel bp-hot"
            :class="{ 'is-active': isHot('axes') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('axes')"
            @keydown.enter.prevent="selectHotspot('axes')"
            @keydown.space.prevent="selectHotspot('axes')"
          >
            <span class="bp-badge">2</span>
            <div class="p-head bp-phead"><span>{{ t('bp.ph.axesH') }}</span></div>
            <div class="bp-pbody bp-col bp-gap-xs">
              <span class="bp-check-row"><span class="bp-check" />{{ t('bp.ph.enable2d') }}</span>
              <div class="bp-row-between">
                <span class="bp-muted-txt">{{ t('bp.ph.stepCount') }}</span>
                <span class="metric-chip bp-chip-sm mono">7</span>
              </div>
              <span class="bp-sel bp-full">{{ t('bp.ph.abMix') }}<IconSvg name="chevron-down" :size="8" /></span>
            </div>
          </div>

          <!-- 3: locks -->
          <div
            class="panel bp-panel bp-hot"
            :class="{ 'is-active': isHot('locks') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('locks')"
            @keydown.enter.prevent="selectHotspot('locks')"
            @keydown.space.prevent="selectHotspot('locks')"
          >
            <span class="bp-badge">3</span>
            <div class="p-head bp-phead"><span>{{ t('bp.ph.locksH') }}</span></div>
            <div class="bp-pbody bp-col bp-gap-xs">
              <div class="bp-locks-wrap">
                <span class="bp-check-row"><span class="bp-check" />{{ t('bp.ph.lkLip') }}</span>
                <span class="bp-check-row"><span class="bp-check is-on"><IconSvg name="check" :size="8" /></span>{{ t('bp.ph.lkBack') }}</span>
                <span class="bp-check-row"><span class="bp-check" />{{ t('bp.ph.lkTip') }}</span>
                <span class="bp-check-row"><span class="bp-check" />{{ t('bp.ph.lkVel') }}</span>
                <span class="bp-check-row"><span class="bp-check" />{{ t('bp.ph.lkJaw') }}</span>
              </div>
              <span class="bp-check-row"><span class="bp-check is-on"><IconSvg name="check" :size="8" /></span>{{ t('bp.ph.eqDur') }}</span>
            </div>
          </div>

          <!-- 4: synth-spk -->
          <div
            class="panel bp-panel bp-hot"
            :class="{ 'is-active': isHot('synth-spk') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('synth-spk')"
            @keydown.enter.prevent="selectHotspot('synth-spk')"
            @keydown.space.prevent="selectHotspot('synth-spk')"
          >
            <span class="bp-badge">4</span>
            <div class="p-head bp-phead"><span>{{ t('bp.ph.spkH') }}</span></div>
            <div class="bp-pbody bp-col bp-gap-xs">
              <span class="bp-sel bp-full">{{ t('bp.ph.t2vNeural') }}<IconSvg name="chevron-down" :size="8" /></span>
              <span class="bp-sel bp-full">{{ t('bp.ph.fixSpkA') }}<IconSvg name="chevron-down" :size="8" /></span>
            </div>
          </div>
        </div>

        <!-- 右主区 -->
        <div class="bp-col bp-gap-sm">
          <!-- 5: toolbar -->
          <div
            class="panel bp-panel bp-hot"
            :class="{ 'is-active': isHot('toolbar') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('toolbar')"
            @keydown.enter.prevent="selectHotspot('toolbar')"
            @keydown.space.prevent="selectHotspot('toolbar')"
          >
            <span class="bp-badge">5</span>
            <div class="bp-strip-row bp-strip-wrap">
              <span class="btn xs active"><IconSvg name="play" :size="8" />{{ t('bp.ph.playSeq') }}</span>
              <span class="btn xs primary">{{ t('bp.ph.synthAll') }}</span>
              <span class="btn xs"><IconSvg name="download" :size="9" />{{ t('bp.ph.exportZip') }}</span>
              <span class="bp-vdiv" />
              <span class="bp-sel"><IconSvg name="send" :size="9" />{{ t('bp.ph.sendAudio') }}<IconSvg name="chevron-down" :size="8" /></span>
              <span class="btn xs">{{ t('bp.ph.dlStepWav') }}</span>
              <span class="bp-vdiv" />
              <span class="btn xs">{{ t('bp.ph.foldAn') }}</span>
            </div>
          </div>

          <!-- 6: grid 5 张迷你声道卡 -->
          <div
            class="panel bp-panel bp-hot"
            :class="{ 'is-active': isHot('grid') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('grid')"
            @keydown.enter.prevent="selectHotspot('grid')"
            @keydown.space.prevent="selectHotspot('grid')"
          >
            <span class="bp-badge">6</span>
            <div class="p-head bp-phead">
              <span>{{ t('bp.ph.gridH') }}</span>
              <span class="bp-muted-txt">{{ t('bp.ph.gridSub') }}</span>
            </div>
            <div class="bp-pbody bp-cont-cards">
              <div
                v-for="cell in continuumCells"
                :key="cell.idx"
                class="bp-cont-card"
                :class="{ 'is-picked': cell.active }"
              >
                <div class="bp-row-between">
                  <span class="bp-inline-tight">
                    <i class="bp-ready-dot" />
                    <strong class="mono">{{ cell.idx }}</strong>
                  </span>
                  <span class="bp-inline-tight">
                    <span class="bp-muted-xs mono">{{ cell.ratio }}</span>
                    <IconSvg name="play" :size="8" />
                  </span>
                </div>
                <div class="bp-sci-box bp-cont-svgbox">
                  <svg class="bp-svg" viewBox="0 0 92 80" aria-hidden="true">
                    <path d="M 16 32 C 28 20, 50 18, 68 26 C 75 30, 80 40, 81 52" fill="none" stroke="var(--text)" stroke-opacity="0.62" stroke-width="1.3" />
                    <path :d="cell.lip" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-linecap="round" />
                    <path :d="cell.tongue" fill="var(--tract-tongue)" stroke="var(--tract-tongue-stroke)" stroke-width="1.5" />
                  </svg>
                </div>
                <div class="bp-cont-formant mono">{{ cell.f1f2 }}</div>
              </div>
            </div>
          </div>

          <!-- 底部联合分析双区块 (7 overlay-play + 8 vowel-table) -->
          <div class="bp-cont-bottom bp-grow">
            <!-- 7: overlay-play -->
            <div
              class="panel bp-panel bp-hot"
              :class="{ 'is-active': isHot('overlay-play') }"
              role="button"
              tabindex="0"
              @click="selectHotspot('overlay-play')"
              @keydown.enter.prevent="selectHotspot('overlay-play')"
              @keydown.space.prevent="selectHotspot('overlay-play')"
            >
              <span class="bp-badge">7</span>
              <div class="p-head bp-phead">
                <span>{{ t('bp.ph.step3Cmp') }}</span>
                <span class="btn xs"><IconSvg name="play" :size="8" />{{ t('bp.ph.playAMB') }}</span>
              </div>
              <div class="bp-pbody bp-col bp-gap-xs">
                <div class="bp-row-between">
                  <div class="seg bp-seg">
                    <span class="bp-seg-item is-on">{{ t('bp.ph.abOv') }}</span>
                    <span class="bp-seg-item">A</span>
                    <span class="bp-seg-item">B</span>
                  </div>
                  <div class="bp-inline">
                    <span class="bp-legend-item"><i class="bp-legend-dot is-accent" />{{ t('bp.ph.cur') }}</span>
                    <span class="bp-legend-item"><i class="bp-legend-dot is-teal" />A</span>
                    <span class="bp-legend-item"><i class="bp-legend-dot is-warning" />B</span>
                  </div>
                </div>
                <div class="bp-sci-box bp-overlay-svgbox">
                  <svg class="bp-svg" viewBox="0 0 180 112" aria-hidden="true">
                    <path d="M 28 36 C 46 18, 86 16, 120 28 C 134 34, 144 46, 148 64" fill="none" stroke="var(--text)" stroke-opacity="0.6" stroke-width="1.5" />
                    <path d="M 158 32 C 161 56, 161 84, 158 106" fill="none" stroke="var(--text)" stroke-opacity="0.55" stroke-width="1.5" />
                    <!-- 端点 A 青虚线 -->
                    <path d="M 38 78 C 46 44, 68 30, 98 32 C 120 34, 136 56, 142 98" fill="none" stroke="var(--teal)" stroke-width="1.6" stroke-dasharray="4 3" />
                    <!-- 端点 B 橙虚线 -->
                    <path d="M 42 84 C 54 62, 78 52, 106 54 C 124 56, 138 72, 144 102" fill="none" stroke="var(--warning)" stroke-width="1.6" stroke-dasharray="4 3" />
                    <!-- 当前中点实线 -->
                    <path
                      d="M 40 82 C 50 53, 73 41, 102 43 C 122 45, 137 64, 143 100 L 66 104 Z"
                      fill="color-mix(in srgb, var(--accent) 14%, transparent)"
                      stroke="var(--accent)"
                      stroke-width="2"
                    />
                  </svg>
                </div>
              </div>
            </div>

            <!-- 8: vowel-table -->
            <div
              class="panel bp-panel bp-hot"
              :class="{ 'is-active': isHot('vowel-table') }"
              role="button"
              tabindex="0"
              @click="selectHotspot('vowel-table')"
              @keydown.enter.prevent="selectHotspot('vowel-table')"
              @keydown.space.prevent="selectHotspot('vowel-table')"
            >
              <span class="bp-badge">8</span>
              <div class="p-head bp-phead"><span>{{ t('bp.ph.trajH') }}</span></div>
              <div class="bp-pbody bp-col bp-gap-xs">
                <div class="bp-sci-box bp-traj-svgbox">
                  <svg class="bp-svg" viewBox="0 0 180 56" aria-hidden="true">
                    <polygon points="18,8 164,8 164,50 58,50" fill="none" stroke="var(--border)" stroke-width="1" />
                    <path d="M 74 42 C 102 36, 118 39, 138 34" fill="none" stroke="var(--accent)" stroke-width="1.6" />
                    <circle cx="74" cy="42" r="3" fill="var(--teal)" />
                    <circle cx="90" cy="40" r="2.4" fill="var(--accent)" />
                    <circle cx="106" cy="38" r="4" fill="var(--accent)" stroke="var(--panel)" stroke-width="1.4" />
                    <circle cx="122" cy="36" r="2.4" fill="var(--accent)" />
                    <circle cx="138" cy="34" r="3" fill="var(--warning)" />
                    <text x="62" y="46" fill="var(--teal)" font-size="8">A</text>
                    <text x="142" y="36" fill="var(--warning)" font-size="8">B</text>
                  </svg>
                </div>
                <table class="mini-tbl bp-mini-tbl">
                  <thead>
                    <tr>
                      <th>{{ t('bp.ph.topOrgCol') }}</th>
                      <th>A</th>
                      <th>{{ t('bp.ph.step3Col') }}</th>
                      <th>B</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="row in continuumOrganTable" :key="row.organ">
                      <td>{{ row.organ }}</td>
                      <td class="mono">{{ row.a }}</td>
                      <td class="mono bp-accent-txt">{{ row.cur }}</td>
                      <td class="mono">{{ row.b }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bp-root {
  width: 100%;
  min-width: 0;
  font-size: 10.5px;
  line-height: 1.3;
  color: var(--text);
  user-select: none;
}

.bp-window {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 11px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background:
    radial-gradient(circle at 12% 14%, color-mix(in srgb, var(--bg-c1) 12%, transparent), transparent 46%),
    radial-gradient(circle at 88% 84%, color-mix(in srgb, var(--bg-c2) 11%, transparent), transparent 48%),
    color-mix(in srgb, var(--sidebar) 36%, var(--app));
  box-shadow: var(--panel-shadow);
  min-width: 0;
}

/* 顶部模式切换预览条 */
.bp-preview-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 8px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--panel) 78%, transparent);
  border: var(--border-w) solid var(--panel-border);
}

/* 通用容器与微缩覆盖 */
.bp-topstrip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 7px;
  flex-wrap: wrap;
}

.bp-panel {
  min-width: 0;
  overflow: visible;
}

.bp-panel > .p-head.bp-phead {
  height: auto;
  min-height: 25px;
  padding: 4px 8px 4px 14px;
  font-size: 10.5px;
  gap: 5px;
  flex-wrap: wrap;
  border-top-left-radius: calc(var(--r-panel) - 1px);
  border-top-right-radius: calc(var(--r-panel) - 1px);
}

.bp-pbody {
  padding: 6px 7px;
  min-width: 0;
}

.bp-col {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.bp-col-flush {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: visible;
}

.bp-grow {
  flex: 1;
  min-height: 0;
}

.bp-gap-sm {
  gap: 7px;
}

.bp-gap-xs {
  gap: 5px;
}

.bp-mt-auto {
  margin-top: auto;
}

.bp-rel {
  position: relative;
}

.bp-full {
  width: 100%;
  justify-content: center;
}

.bp-center {
  display: flex;
  justify-content: center;
}

.bp-inline {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  min-width: 0;
}

.bp-inline-tight {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  min-width: 0;
}

.bp-row-between {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
  min-width: 0;
}

.bp-muted-txt {
  font-size: 9.5px;
  color: var(--muted);
  white-space: nowrap;
}

.bp-muted-xs {
  font-size: 8.5px;
  color: var(--muted);
  white-space: nowrap;
}

.bp-accent-txt {
  color: var(--accent);
  font-weight: 700;
}

.bp-border-top {
  border-top: 1px solid color-mix(in srgb, var(--panel-border) 78%, var(--border));
}

/* 微缩版按钮、分段、下拉和胶囊 */
.bp-root :deep(.btn.xs),
.bp-root .btn.xs {
  height: 19px;
  padding: 0 5px;
  font-size: 9.5px;
  gap: 3px;
  pointer-events: none;
}

.bp-seg {
  padding: 1.5px;
  gap: 1.5px;
  border-radius: var(--r-seg);
}

.bp-seg button {
  height: 20px;
  padding: 0 8px;
  font-size: 10px;
}

.bp-seg-stretch {
  display: flex;
  width: 100%;
}

.bp-seg-stretch .bp-seg-item {
  flex: 1;
  text-align: center;
}

.bp-seg-item {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 17px;
  padding: 0 6px;
  border-radius: max(2px, calc(var(--r-seg) - 2px));
  font-size: 9.5px;
  color: var(--muted);
  white-space: nowrap;
}

.bp-seg-item.is-on {
  background: var(--accent);
  color: var(--on-accent);
  font-weight: 600;
}

.bp-sel {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  height: 19px;
  padding: 0 6px;
  border-radius: max(3px, calc(var(--r-ctrl) - 2px));
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  box-shadow: var(--ctrl-shadow);
  color: var(--text);
  font-size: 9.5px;
  white-space: nowrap;
}

.bp-fake-inp {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 7px;
  border-radius: max(3px, calc(var(--r-ctrl) - 2px));
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  box-shadow: var(--ctrl-inset);
  color: var(--text);
  font-size: 9.5px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
}

.bp-search-inp {
  color: var(--muted);
  max-width: 155px;
}

.bp-chip-sm {
  padding: 1px 6px;
  font-size: 9px;
}

.bp-tag-xs {
  font-size: 9px;
  padding: 1px 5px;
}

.bp-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 1px 5px;
  border-radius: var(--r-pill);
  border: 1px solid var(--panel-border);
  background: var(--ctrl-bg);
  color: var(--muted);
  font-size: 9px;
  white-space: nowrap;
}

.bp-pill.is-on {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 82%, var(--panel));
  color: var(--accent);
  font-weight: 600;
}

.bp-check-row {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 9.5px;
  color: var(--text);
  white-space: nowrap;
}

.bp-check {
  width: 12px;
  height: 12px;
  border-radius: 3px;
  border: 1px solid var(--ctrl-border);
  background: var(--ctrl-bg);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--on-accent);
  flex: none;
}

.bp-check.is-on {
  border-color: var(--accent);
  background: var(--accent);
}

.bp-vdiv {
  width: 1px;
  height: 14px;
  background: var(--panel-border);
  flex: none;
}

/* 可点击交互热区 & 编号圆标 */
.bp-hot {
  position: relative;
  cursor: pointer;
  border-radius: var(--r-panel);
  transition:
    transform var(--dur-fast) var(--ease-out-expo),
    box-shadow var(--dur-fast) var(--ease-out-expo),
    border-color var(--dur-fast) var(--ease-out-expo),
    background-color var(--dur-fast) var(--ease-out-expo);
}

.bp-hot::after {
  content: '';
  position: absolute;
  inset: -1px;
  border-radius: inherit;
  border: 1.5px dashed transparent;
  pointer-events: none;
  transition:
    border-color var(--dur-fast) var(--ease-out-expo),
    box-shadow var(--dur-fast) var(--ease-out-expo);
}

.bp-hot:hover {
  transform: translateY(-1px);
  z-index: var(--z-base);
}

.bp-hot:hover::after {
  border-color: color-mix(in srgb, var(--accent) 58%, transparent);
  box-shadow: 0 3px 12px -4px color-mix(in srgb, var(--accent) 26%, transparent);
}

.bp-hot:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.bp-hot.is-active {
  transform: translateY(-1.5px);
  z-index: var(--z-sticky);
}

.bp-hot.is-active::after {
  border: 2px solid var(--accent);
  box-shadow:
    0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent),
    0 6px 18px -4px color-mix(in srgb, var(--accent) 34%, transparent);
}

.bp-hot-bar {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  padding: 5px 8px 5px 14px;
  background: var(--panel-bg);
  border: var(--border-w) solid var(--panel-border);
  box-shadow: var(--panel-shadow);
  min-width: 0;
}

.bp-bar-right {
  margin-left: auto;
}

.bp-hot-inset {
  border-radius: var(--r-panel) var(--r-panel) 0 0;
}

.bp-badge {
  position: absolute;
  top: -6px;
  left: -6px;
  z-index: var(--z-sticky);
  width: 17px;
  height: 17px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-mono);
  font-size: 9.5px;
  font-weight: 700;
  background: var(--panel);
  color: var(--accent);
  border: 1.5px solid var(--accent);
  box-shadow: 0 1px 4px color-mix(in srgb, var(--shadow-ink) 18%, transparent);
  transition:
    transform var(--dur-fast) var(--ease-out-expo),
    background-color var(--dur-fast) var(--ease-out-expo),
    color var(--dur-fast) var(--ease-out-expo);
}

.bp-hot:hover .bp-badge {
  transform: scale(1.08);
}

.bp-hot.is-active .bp-badge {
  background: var(--accent);
  color: var(--on-accent);
  border-color: var(--panel);
  transform: scale(1.14);
  box-shadow: 0 0 0 2.5px color-mix(in srgb, var(--accent) 34%, transparent);
}

/* 科学可视化底框 */
.bp-sci-box {
  position: relative;
  border-radius: max(3px, calc(var(--r-panel) - 3px));
  border: 1px solid color-mix(in srgb, var(--panel-border) 82%, var(--border));
  background: var(--panel);
  overflow: hidden;
  min-width: 0;
}

.bp-svg {
  display: block;
  width: 100%;
  height: 100%;
}

.bp-plot-label {
  position: absolute;
  top: 3px;
  left: 5px;
  font-size: 8.5px;
  color: var(--muted);
  background: color-mix(in srgb, var(--panel) 84%, transparent);
  padding: 0 3px;
  border-radius: 3px;
}

.bp-playhead {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1.5px;
  background: var(--danger);
  pointer-events: none;
}

.bp-playhead::before {
  content: '';
  position: absolute;
  top: 0;
  left: -3px;
  width: 7px;
  height: 5px;
  background: var(--danger);
  clip-path: polygon(0 0, 100% 0, 50% 100%);
}

/* 模拟语谱图纹理（纯 CSS Token，实时换肤） */
.bp-spec-bands {
  width: 100%;
  height: 100%;
  background:
    linear-gradient(
      90deg,
      color-mix(in srgb, var(--accent) 18%, transparent) 0%,
      color-mix(in srgb, var(--teal) 36%, transparent) 22%,
      color-mix(in srgb, var(--warning) 30%, transparent) 46%,
      color-mix(in srgb, var(--violet) 34%, transparent) 72%,
      color-mix(in srgb, var(--accent) 22%, transparent) 100%
    ),
    repeating-linear-gradient(
      180deg,
      color-mix(in srgb, var(--accent) 24%, transparent) 0px,
      transparent 4px,
      color-mix(in srgb, var(--warning) 22%, transparent) 9px,
      color-mix(in srgb, var(--teal) 26%, transparent) 14px,
      transparent 19px
    );
}

/* ==================== 1. MAIN 专属布局 ==================== */
.bp-main-topgrid {
  display: grid;
  grid-template-columns: minmax(0, 0.95fr) minmax(0, 1.65fr) minmax(0, 1.55fr);
  gap: 7px;
  align-items: stretch;
}

.bp-ipa-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  margin: 6px 0;
}

.bp-ipa-key {
  height: 24px;
  border-radius: max(3px, calc(var(--r-ctrl) - 2px));
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  box-shadow: var(--ctrl-shadow);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: var(--text);
}

.bp-ipa-key.is-picked {
  border-color: var(--accent);
  background: var(--selected);
  color: var(--accent);
  font-weight: 700;
  box-shadow: var(--ctrl-inset);
}

.bp-tract-split {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 82px;
  gap: 6px;
  padding: 6px 7px;
  flex: 1;
}

.bp-tract-canvas {
  min-height: 128px;
}

.bp-slider-drawer {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 5px;
  border-radius: max(3px, calc(var(--r-ctrl) - 1px));
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 68%, var(--panel));
}

.bp-drawer-title {
  font-size: 8.5px;
  font-weight: 700;
  color: var(--muted);
  border-bottom: 1px solid var(--panel-border);
  padding-bottom: 2px;
}

.bp-mini-slider {
  display: flex;
  flex-direction: column;
  gap: 1.5px;
}

.bp-mini-slider-top {
  display: flex;
  justify-content: space-between;
  font-size: 8px;
  color: var(--muted);
}

.bp-mini-track {
  display: block;
  width: 100%;
  height: 3.5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--border) 68%, var(--app));
  overflow: hidden;
}

.bp-mini-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
}

.bp-tract-foot {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  padding: 5px 7px 5px 14px;
  border-top: 1px solid color-mix(in srgb, var(--panel-border) 78%, var(--border));
  border-radius: 0 0 var(--r-panel) var(--r-panel);
  background: color-mix(in srgb, var(--sidebar) 36%, transparent);
}

.bp-acoustics-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
  flex: 1;
}

.bp-mini-plot {
  min-height: 62px;
}

.bp-compile-bar {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  padding: 5px 8px 5px 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--panel-border) 78%, var(--border));
  border-radius: var(--r-panel) var(--r-panel) 0 0;
  background: color-mix(in srgb, var(--sidebar) 44%, transparent);
}

.bp-timeline-wrap {
  padding: 6px 8px 6px 12px;
  border-radius: 0 0 var(--r-panel) var(--r-panel);
}

.bp-tl-grid {
  position: relative;
  display: grid;
  grid-template-columns: 48px minmax(0, 1fr);
  gap: 3px 6px;
  align-items: center;
}

.bp-tl-stack {
  gap: 2px;
}

.bp-tl-kf {
  height: 20px;
}

.bp-tl-lbl {
  font-size: 9px;
  color: var(--muted);
  text-align: right;
  font-weight: 600;
}

.bp-tl-lane {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.bp-tl-4 {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

.bp-tl-8 {
  grid-template-columns: repeat(8, minmax(0, 1fr));
}

.bp-tl-cell {
  height: 17px;
  border-radius: 3px;
  border: 1px solid color-mix(in srgb, var(--border) 78%, transparent);
  background: color-mix(in srgb, var(--panel) 84%, var(--sidebar));
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 9.5px;
  color: var(--text);
}

.bp-tl-cell.is-hi {
  border-color: var(--accent);
  background: var(--selected);
  color: var(--accent);
  font-weight: 700;
}

.bp-tl-voqs {
  grid-template-columns: 1fr 1fr;
}

.bp-voqs-span {
  height: 15px;
  border-radius: 3px;
  border: 1px dashed var(--panel-border);
  color: var(--muted);
  font-size: 8.5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.bp-voqs-pill {
  height: 15px;
  border-radius: var(--r-pill);
  background: var(--violet-bg);
  border: 1px solid color-mix(in srgb, var(--violet) 48%, transparent);
  color: var(--violet);
  font-size: 8.5px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.bp-tl-svg {
  height: 26px;
  border-radius: 3px;
  border: 1px solid color-mix(in srgb, var(--panel-border) 82%, var(--border));
  background: var(--panel);
  overflow: hidden;
}

/* ==================== 2. IPA 专属布局 ==================== */
.bp-ipa-body {
  display: grid;
  grid-template-columns: minmax(0, 70fr) minmax(0, 30fr);
  gap: 7px;
  align-items: stretch;
}

.bp-matrix-grid {
  display: grid;
  grid-template-columns: 46px repeat(6, minmax(0, 1fr));
  gap: 3px;
}

.bp-mx-hdr {
  font-size: 8.5px;
  font-weight: 600;
  color: var(--muted);
  text-align: center;
  padding: 2px;
}

.bp-mx-rowhdr {
  font-size: 8.5px;
  font-weight: 600;
  color: var(--muted);
  display: inline-flex;
  align-items: center;
  padding-left: 2px;
}

.bp-mx-cell {
  height: 22px;
  border-radius: 3px;
  border: 1px solid var(--ctrl-border);
  background: var(--ctrl-bg);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  color: var(--text);
}

.bp-mx-cell.is-selected {
  border-color: var(--accent);
  background: var(--selected);
  color: var(--accent);
  font-weight: 700;
  box-shadow: var(--ctrl-inset);
}

.bp-mx-cell.is-edited {
  border-bottom: 2.5px solid var(--success);
  background: color-mix(in srgb, var(--success) 10%, var(--ctrl-bg));
}

.bp-mx-cell.is-impossible {
  background: color-mix(in srgb, var(--muted) 22%, var(--sidebar));
  border-color: transparent;
}

.bp-mx-cell.is-split {
  background: linear-gradient(
    135deg,
    var(--ctrl-bg) 48%,
    color-mix(in srgb, var(--muted) 22%, var(--sidebar)) 52%
  );
}

.bp-two-col {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.bp-three-col {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
}

.bp-vowel-card {
  height: 82px;
}

.bp-wave-strip,
.bp-spec-strip {
  height: 34px;
}

.bp-ipa-hero {
  font-size: 16px;
  font-weight: 700;
  color: var(--accent);
  line-height: 1;
}

.bp-ipa-tract-box {
  height: 138px;
}

/* ==================== 3. M27 专属布局 ==================== */
.bp-m27-grid {
  display: grid;
  grid-template-columns: minmax(0, 24fr) minmax(0, 50fr) minmax(0, 26fr);
  gap: 7px;
  align-items: stretch;
}

.bp-wrap-ctls {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.bp-strip-row {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 5px 7px 5px 14px;
  min-width: 0;
}

.bp-strip-wrap {
  flex-wrap: wrap;
}

.bp-m27-spec {
  height: 46px;
}

.bp-align-row {
  display: grid;
  gap: 2px;
}

.bp-align-3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.bp-align-6 {
  grid-template-columns: repeat(6, minmax(0, 1fr));
}

.bp-m27-curves {
  flex: 1;
  min-height: 92px;
  padding-top: 16px;
}

.bp-curve-legends {
  position: absolute;
  top: 3px;
  left: 6px;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 8.5px;
  color: var(--muted);
}

.bp-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 8.5px;
  color: var(--muted);
}

.bp-legend-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 999px;
}

.bp-legend-dot.is-accent {
  background: var(--accent);
}

.bp-legend-dot.is-teal {
  background: var(--teal);
}

.bp-legend-dot.is-violet {
  background: var(--violet);
}

.bp-legend-dot.is-warning {
  background: var(--warning);
}

.bp-legend-dot.is-success {
  background: var(--success);
}

.bp-legend-dot.is-muted {
  background: color-mix(in srgb, var(--muted) 42%, var(--sidebar));
}

.bp-head3d-stage {
  height: 176px;
}

.bp-m27-sagittal {
  height: 112px;
}

.bp-glottis-box {
  height: 76px;
}

/* ==================== 4. MIXER 专属布局 ==================== */
.bp-mixer-grid {
  display: grid;
  grid-template-columns: minmax(0, 32fr) minmax(0, 68fr);
  gap: 7px;
  align-items: stretch;
}

.bp-preset-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
}

.bp-preset-card {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 5px 6px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  box-shadow: var(--ctrl-shadow);
}

.bp-preset-card.is-picked {
  border-color: var(--accent);
  background: var(--selected);
  box-shadow: var(--ctrl-inset);
}

.bp-preset-name {
  font-size: 10px;
  font-weight: 600;
  color: var(--text);
}

.bp-preset-card.is-picked .bp-preset-name {
  color: var(--accent);
}

.bp-preset-tag {
  font-size: 8.5px;
  color: var(--muted);
}

.bp-track-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 5px 7px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--panel) 78%, var(--sidebar));
}

.bp-track-row.is-on {
  border-color: color-mix(in srgb, var(--accent) 46%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 58%, var(--panel));
}

.bp-track-name {
  font-size: 10px;
  font-weight: 600;
  color: var(--text);
}

.bp-switch {
  width: 24px;
  height: 13px;
  border-radius: 999px;
  padding: 2px;
  background: color-mix(in srgb, var(--muted) 32%, var(--sidebar));
  display: inline-flex;
  align-items: center;
  flex: none;
}

.bp-switch.is-on {
  background: var(--accent);
  justify-content: flex-end;
}

.bp-switch-knob {
  width: 9px;
  height: 9px;
  border-radius: 999px;
  background: var(--panel);
  display: block;
}

.bp-dual-deck {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}

.bp-deck-slot {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 7px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: var(--ctrl-bg);
  flex: 1;
  min-width: 140px;
}

.bp-swap-mark {
  font-weight: 700;
  color: var(--accent);
  font-size: 11px;
}

.bp-word-pills {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin-left: auto;
}

.bp-curve-stage {
  padding: 6px 7px;
  flex: 1;
  display: flex;
  flex-direction: column;
}

.bp-curve-box {
  height: 120px;
  background: var(--vm-canvas-bg);
}

.bp-curve-cap {
  position: absolute;
  right: 6px;
  bottom: 4px;
  font-size: 8.5px;
  color: var(--muted);
  background: color-mix(in srgb, var(--panel) 84%, transparent);
  padding: 0 4px;
  border-radius: 3px;
}

.bp-mini-player {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 5px 6px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: var(--ctrl-bg);
}

.bp-mini-player.is-picked {
  border-color: color-mix(in srgb, var(--accent) 52%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 68%, var(--panel));
}

.bp-player-lbl {
  font-size: 9px;
  font-weight: 600;
  color: var(--text);
  margin-bottom: 2px;
}

/* ==================== 5. CONTINUUM 专属布局 ==================== */
.bp-cont-grid {
  display: grid;
  grid-template-columns: minmax(0, 29fr) minmax(0, 71fr);
  gap: 7px;
  align-items: stretch;
}

.bp-ep-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 5px 6px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 44%, var(--panel));
}

.bp-locks-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 5px 8px;
}

.bp-cont-cards {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 5px;
}

.bp-cont-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 5px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  box-shadow: var(--ctrl-shadow);
  min-width: 0;
}

.bp-cont-card.is-picked {
  border-color: var(--accent);
  background: var(--selected);
  box-shadow: var(--ctrl-inset);
}

.bp-ready-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--success);
  display: inline-block;
  flex: none;
}

.bp-cont-svgbox {
  height: 62px;
}

.bp-cont-formant {
  font-size: 8px;
  color: var(--muted);
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.bp-cont-bottom {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
  align-items: stretch;
}

.bp-overlay-svgbox {
  height: 112px;
}

.bp-traj-svgbox {
  height: 54px;
}

.bp-mini-tbl {
  margin: 0;
  font-size: 9px;
}

.bp-mini-tbl th,
.bp-mini-tbl td {
  padding: 3px 4px;
}

@media (max-width: 820px) {
  .bp-main-topgrid,
  .bp-ipa-body,
  .bp-m27-grid,
  .bp-mixer-grid,
  .bp-cont-grid,
  .bp-cont-bottom {
    grid-template-columns: 1fr;
  }

  .bp-cont-cards {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
</style>
