<script setup lang="ts">
import { ref, watch } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import { useI18n } from '@/i18n';

const props = defineProps<{
  blueprintKey: 'dialect' | 'card' | 'arranger' | 'stage';
  activeHotspotId: string;
}>();

const emit = defineEmits<{
  (e: 'select', hotspotId: string): void;
}>();

const { t } = useI18n();
const dialectMockTab = ref<'entry' | 'sandhi'>('entry');
const dialectToolTab = ref<'tone' | 'record' | 'guide'>('tone');

watch(
  () => props.activeHotspotId,
  (id) => {
    if (id === 'sandhi') {
      dialectMockTab.value = 'sandhi';
    } else if (id === 'entry-edit') {
      dialectMockTab.value = 'entry';
    } else if (id === 'record-tab') {
      dialectToolTab.value = 'record';
    } else if (id === 'tone-canvas') {
      dialectToolTab.value = 'tone';
    }
  },
  { immediate: true },
);

function selectHotspot(id: string) {
  emit('select', id);
}

function isHot(id: string) {
  return props.activeHotspotId === id;
}

function switchDialectTab(tab: 'entry' | 'sandhi') {
  dialectMockTab.value = tab;
  emit('select', 'editor-tabs');
}

function switchDialectTool(tab: 'tone' | 'record' | 'guide') {
  dialectToolTab.value = tab;
  emit('select', 'tool-tabs');
}
</script>

<template>
  <div class="bp-shell" :data-blueprint="blueprintKey">
    <!-- ======================== 1. 发音词典管理 (dialect) ======================== -->
    <div v-if="blueprintKey === 'dialect'" class="bp-dialect-grid">
      <!-- 第 1 栏：外部汉字音典 + 词典库 -->
      <div class="bp-col-stack">
        <div
          class="bp-panel bp-hot bp-tight-panel"
          :class="{ 'is-active': isHot('mcpdict') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('mcpdict')"
          @keydown.enter.prevent="selectHotspot('mcpdict')"
          @keydown.space.prevent="selectHotspot('mcpdict')"
        >
          <span class="bp-badge">1</span>
          <div class="bp-group-label">{{ t('bp.st.extGrp') }}</div>
          <div class="bp-list-item is-accent-outline">
            <span class="bp-item-title">{{ t('bp.st.mcpTitle') }}</span>
            <span class="bp-tag is-teal">{{ t('bp.st.localMount') }}</span>
          </div>
          <div class="bp-rule-sub muted">{{ t('bp.st.mcpSub') }}</div>
        </div>

        <div
          class="bp-panel bp-hot bp-flex-fill"
          :class="{ 'is-active': isHot('library') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('library')"
          @keydown.enter.prevent="selectHotspot('library')"
          @keydown.space.prevent="selectHotspot('library')"
        >
          <span class="bp-badge">2</span>
          <div class="bp-row-between bp-head-row">
            <span class="bp-title">
              <IconSvg name="dialect" :size="11" />
              {{ t('bp.st.dictLib') }}
            </span>
            <span class="btn xs bp-compact">
              <IconSvg name="upload" :size="9" />
              {{ t('bp.st.import') }}
            </span>
          </div>

          <div class="bp-pair-grid">
            <span class="btn xs bp-compact">
              <IconSvg name="plus" :size="9" />
              {{ t('bp.st.personalDict') }}
            </span>
            <span class="btn xs bp-compact">
              <IconSvg name="plus" :size="9" />
              {{ t('bp.st.dialectDict') }}
            </span>
            <span class="btn xs bp-compact">
              <IconSvg name="plus" :size="9" />
              {{ t('bp.st.ocRule') }}
            </span>
          </div>

          <div class="bp-mock-inp">
            <IconSvg name="search" :size="10" class="muted" />
            <span class="bp-inp-val">{{ t('bp.st.filterDict') }}</span>
          </div>

          <div class="bp-group">
            <div class="bp-group-label">{{ t('bp.st.pinnedGrp') }}</div>
            <div class="bp-list-item is-accent-outline">
              <span class="bp-item-title">{{ t('bp.st.hangzhou') }}</span>
              <span class="bp-tag is-teal">{{ t('bp.st.pinnedTag') }}</span>
            </div>
          </div>

          <div class="bp-group">
            <div class="bp-group-label">{{ t('bp.st.personalDict') }}</div>
            <div class="bp-list-item is-selected">
              <span class="bp-item-title">{{ t('bp.st.myCustom') }}</span>
              <span class="bp-tag is-accent">{{ t('bp.st.activeTag') }}</span>
            </div>
          </div>

          <div class="bp-group">
            <div class="bp-group-label">{{ t('bp.st.builtinGrp') }}</div>
            <div class="bp-list-item">
              <span class="bp-item-title">{{ t('bp.st.builtinSum') }}</span>
              <span class="bp-tag">{{ t('bp.st.builtinTag') }}</span>
            </div>
          </div>

          <div class="bp-group">
            <div class="bp-group-label">{{ t('bp.st.customDiaGrp') }}</div>
            <div class="bp-list-item">
              <span class="bp-item-title">{{ t('bp.st.gzCantonese') }}</span>
              <span class="bp-tag is-teal">{{ t('bp.st.sampleTag') }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 第 2 栏：词条列表 / 音典查字对比 -->
      <div
        class="bp-panel bp-hot"
        :class="{ 'is-active': isHot('entries') }"
        role="button"
        tabindex="0"
        @click="selectHotspot('entries')"
        @keydown.enter.prevent="selectHotspot('entries')"
        @keydown.space.prevent="selectHotspot('entries')"
      >
        <span class="bp-badge">3</span>
        <div class="bp-row-between bp-head-row">
          <span class="bp-title">
            <IconSvg name="book" :size="11" />
            {{ t('bp.st.entriesH') }}
          </span>
          <span class="btn xs primary bp-compact">
            <IconSvg name="plus" :size="9" />
            {{ t('bp.st.add') }}
          </span>
        </div>

        <div class="bp-mock-inp">
          <IconSvg name="search" :size="10" class="muted" />
          <span class="bp-inp-val">{{ t('example.bp.st.searchEx') }}</span>
        </div>

        <div class="bp-entry-list">
          <div class="bp-entry-row is-selected">
            <div class="bp-row-between">
              <span class="bp-entry-word">{{ t('example.bp.st.wWater') }}</span>
              <span class="bp-tag is-accent">{{ t('bp.st.singleFlow') }}</span>
            </div>
            <div class="bp-entry-ipa ipa">[jɐt̚⁵ pui⁵⁵ paːk̚² sɵy³⁵]</div>
          </div>

          <div class="bp-entry-row">
            <div class="bp-row-between">
              <span class="bp-entry-word">{{ t('example.bp.st.wChong') }}</span>
              <span class="bp-tag is-warn">{{ t('bp.st.twoRead') }}</span>
            </div>
            <div class="bp-entry-ipa ipa">tʂʊŋ⁵¹ · tʂʰʊŋ³⁵</div>
          </div>

          <div class="bp-entry-row">
            <div class="bp-row-between">
              <span class="bp-entry-word">{{ t('example.bp.st.wChengdu') }}</span>
              <span class="bp-tag">{{ t('bp.st.mcpPinned') }}</span>
            </div>
            <div class="bp-entry-ipa ipa">suei⁵³</div>
          </div>
        </div>

        <div class="bp-pager">
          <span class="bp-pager-ctl">{{ t('bp.st.prevPage') }}</span>
          <span class="mono muted">1/12</span>
          <span class="bp-pager-ctl">{{ t('bp.st.nextPage') }}</span>
        </div>
      </div>

      <!-- 第 3 栏：词条编辑 / 连读变调规则（真实可切换） -->
      <div class="bp-col-stack">
        <div
          class="bp-panel bp-hot bp-tight-panel"
          :class="{ 'is-active': isHot('editor-tabs') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('editor-tabs')"
          @keydown.enter.prevent="selectHotspot('editor-tabs')"
          @keydown.space.prevent="selectHotspot('editor-tabs')"
        >
          <span class="bp-badge">4</span>
          <div class="seg bp-seg-full">
            <button
              type="button"
              :class="{ active: dialectMockTab === 'entry' }"
              @click.stop="switchDialectTab('entry')"
            >
              {{ t('bp.st.tabEntry') }}
            </button>
            <button
              type="button"
              :class="{ active: dialectMockTab === 'sandhi' }"
              @click.stop="switchDialectTab('sandhi')"
            >
              {{ t('bp.st.tabSandhi') }}
            </button>
          </div>
        </div>

        <!-- 词条态 -->
        <div
          v-if="dialectMockTab === 'entry'"
          class="bp-panel bp-hot bp-flex-fill"
          :class="{ 'is-active': isHot('entry-edit') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('entry-edit')"
          @keydown.enter.prevent="selectHotspot('entry-edit')"
          @keydown.space.prevent="selectHotspot('entry-edit')"
        >
          <span class="bp-badge">5</span>
          <div class="bp-sub-label">{{ t('bp.st.entrySub1') }}</div>
          <div class="bp-ipa-banner ipa">[jɐt̚⁵ pui⁵⁵ paːk̚² sɵy³⁵]</div>

          <div class="bp-sub-label">{{ t('bp.st.entrySub2') }}</div>
          <div class="bp-syl-strip">
            <span class="bp-syl-pill">
              <em class="mono">1</em>
              <span class="ipa">jɐt̚⁵</span>
            </span>
            <span class="bp-syl-pill">
              <em class="mono">2</em>
              <span class="ipa">pui⁵⁵</span>
            </span>
            <span class="bp-syl-pill is-highlight">
              <em class="mono">3</em>
              <span class="ipa">paːk̚²</span>
            </span>
            <span class="bp-syl-pill">
              <em class="mono">4</em>
              <span class="ipa">sɵy³⁵</span>
            </span>
          </div>

          <div class="bp-detail-box">
            <div class="bp-row-between">
              <span class="muted">{{ t('bp.st.curSyl') }}</span>
              <span class="ipa bp-strong">{{ t('bp.st.yangRu') }}</span>
            </div>
            <div class="bp-radio-row">
              <span class="bp-radio-item is-checked">{{ t('bp.st.scopeOne') }}</span>
              <span class="bp-radio-item">{{ t('bp.st.scopeAll') }}</span>
            </div>
          </div>

          <div class="bp-row-end bp-mt-auto">
            <span class="btn xs primary bp-compact">{{ t('bp.st.saveEntry') }}</span>
          </div>
        </div>

        <!-- 变调态 -->
        <div
          v-else
          class="bp-panel bp-hot bp-flex-fill"
          :class="{ 'is-active': isHot('sandhi') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('sandhi')"
          @keydown.enter.prevent="selectHotspot('sandhi')"
          @keydown.space.prevent="selectHotspot('sandhi')"
        >
          <span class="bp-badge">6</span>
          <div class="bp-sub-label">{{ t('bp.st.sandhiOn') }}</div>
          <div class="bp-rule-card is-enabled">
            <div class="bp-rule-line">
              <span class="bp-check-mark"><IconSvg name="check" :size="10" /></span>
              <span class="bp-strong">{{ t('bp.st.adjBi') }}</span>
              <span class="bp-tag is-accent mono">214+214 → 35+214</span>
            </div>
            <div class="bp-rule-sub muted">{{ t('bp.st.sandhiDesc') }}</div>
          </div>

          <div class="bp-sandbox-box">
            <div class="bp-sub-label">{{ t('bp.st.sandboxH') }}</div>
            <div class="bp-row-between bp-gap-xs">
              <span class="bp-mock-chip mono">{{ t('example.bp.st.sandboxIn') }}</span>
              <span class="btn xs primary bp-compact">{{ t('bp.st.tryCalc') }}</span>
            </div>
            <div class="bp-sandhi-res">
              <span class="bp-syl-pill is-highlight">{{ t('example.bp.ph.cNi') }} <em class="mono">35</em></span>
              <span class="muted">→</span>
              <span class="bp-syl-pill">{{ t('example.bp.ph.cHao') }} <em class="mono">214</em></span>
            </div>
          </div>
        </div>
      </div>

      <!-- 第 4 栏：词典工具 / 调型双画布 / 采录提示 -->
      <div class="bp-col-stack">
        <div
          class="bp-panel bp-hot bp-tight-panel"
          :class="{ 'is-active': isHot('tool-tabs') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('tool-tabs')"
          @keydown.enter.prevent="selectHotspot('tool-tabs')"
          @keydown.space.prevent="selectHotspot('tool-tabs')"
        >
          <span class="bp-badge">7</span>
          <div class="bp-row-between bp-gap-xs">
            <div class="seg bp-seg-mini">
              <button
                type="button"
                :class="{ active: dialectToolTab === 'tone' }"
                @click.stop="switchDialectTool('tone')"
              >
                {{ t('bp.st.tTone') }}
              </button>
              <button
                type="button"
                :class="{ active: dialectToolTab === 'record' }"
                @click.stop="switchDialectTool('record')"
              >
                {{ t('bp.st.tRec') }}
              </button>
              <button
                type="button"
                :class="{ active: dialectToolTab === 'guide' }"
                @click.stop="switchDialectTool('guide')"
              >
                {{ t('bp.st.tGuide') }}
              </button>
            </div>
            <span class="btn xs primary bp-compact">{{ t('bp.st.saveMod') }}</span>
          </div>

          <div class="bp-chip-row bp-mt-xs">
            <span class="bp-chip">{{ t('bp.st.speed1x') }}</span>
            <span class="bp-chip is-highlight">{{ t('bp.st.tagHz') }}</span>
            <span class="bp-chip">{{ t('bp.st.yinRu') }}</span>
          </div>
        </div>

        <div
          class="bp-panel bp-hot bp-flex-fill"
          :class="{ 'is-active': isHot('tone-canvas') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('tone-canvas')"
          @keydown.enter.prevent="selectHotspot('tone-canvas')"
          @keydown.space.prevent="selectHotspot('tone-canvas')"
        >
          <span class="bp-badge">8</span>
          <div class="bp-row-between bp-wrap-tight">
            <div class="bp-row-inline">
              <span class="btn xs bp-compact">
                <IconSvg name="volume" :size="9" />
                {{ t('bp.st.audition') }}
              </span>
              <span class="btn xs bp-compact">
                <IconSvg name="send" :size="9" />
                {{ t('bp.st.sendTrack') }}
              </span>
            </div>
            <span class="bp-check-inline"><IconSvg name="check" :size="10" /> {{ t('bp.st.unrelChecked') }}</span>
          </div>

          <!-- 上画布：赵氏五度 3 圆点曲线 + 右侧红色入声截断区 -->
          <div class="bp-svg-card">
            <div class="bp-svg-cap">
              <span>{{ t('bp.st.chaoLbl') }}</span>
              <span class="bp-cap-danger">{{ t('bp.st.checkedCut') }}</span>
            </div>
            <svg class="bp-mini-svg" viewBox="0 0 220 58" :aria-label="t('bp.st.chaoAria')">
              <g class="svg-grid">
                <line x1="20" y1="8" x2="212" y2="8" />
                <line x1="20" y1="19" x2="212" y2="19" />
                <line x1="20" y1="30" x2="212" y2="30" />
                <line x1="20" y1="41" x2="212" y2="41" />
                <line x1="20" y1="52" x2="212" y2="52" />
              </g>
              <g class="svg-axis-txt">
                <text x="8" y="11">5</text>
                <text x="8" y="33">3</text>
                <text x="8" y="55">1</text>
              </g>
              <!-- 右侧红色入声截断区 -->
              <rect x="148" y="5" width="64" height="49" rx="3" class="svg-checked-zone" />
              <line x1="148" y1="5" x2="148" y2="54" class="svg-checked-line" />
              <!-- 3 点五度曲线 -->
              <path d="M 28 14 C 66 11, 108 12, 144 16" class="svg-curve-accent" />
              <circle cx="28" cy="14" r="3.4" class="svg-knot" />
              <circle cx="86" cy="12" r="3.4" class="svg-knot" />
              <circle cx="144" cy="16" r="3.4" class="svg-knot is-end" />
            </svg>
          </div>

          <!-- 下画布：Hz 基频曲线 -->
          <div class="bp-svg-card">
            <div class="bp-svg-cap">
              <span>{{ t('bp.st.f0Curve') }}</span>
              <span class="btn xs bp-micro-ctl">
                <IconSvg name="refresh" :size="8" />
                {{ t('bp.st.resetChao') }}
              </span>
            </div>
            <svg class="bp-mini-svg" viewBox="0 0 220 50" :aria-label="t('bp.st.f0Aria')">
              <g class="svg-grid">
                <line x1="24" y1="10" x2="212" y2="10" />
                <line x1="24" y1="26" x2="212" y2="26" />
                <line x1="24" y1="42" x2="212" y2="42" />
              </g>
              <g class="svg-axis-txt">
                <text x="2" y="13">260</text>
                <text x="2" y="29">190</text>
                <text x="2" y="45">120</text>
              </g>
              <path d="M 28 17 C 66 14, 106 15, 144 20 L 144 42 L 28 42 Z" class="svg-area-teal" />
              <path d="M 28 17 C 66 14, 106 15, 144 20" class="svg-curve-teal" />
              <line x1="148" y1="6" x2="148" y2="45" class="svg-checked-line" />
            </svg>
          </div>
        </div>

        <div
          class="bp-panel bp-hot bp-tip-strip"
          :class="{ 'is-active': isHot('record-tab') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('record-tab')"
          @keydown.enter.prevent="selectHotspot('record-tab')"
          @keydown.space.prevent="selectHotspot('record-tab')"
        >
          <span class="bp-badge">8</span>
          <IconSvg name="mic" :size="11" class="bp-tip-ico" />
          <span class="bp-tip-txt">{{ t('bp.st.recTip') }}</span>
        </div>
      </div>
    </div>

    <!-- ======================== 2. 发音卡排版工坊 (card) ======================== -->
    <div v-else-if="blueprintKey === 'card'" class="bp-v-shell">
      <!-- 顶栏 header -->
      <div
        class="bp-panel bp-hot bp-topbar"
        :class="{ 'is-active': isHot('header') }"
        role="button"
        tabindex="0"
        @click="selectHotspot('header')"
        @keydown.enter.prevent="selectHotspot('header')"
        @keydown.space.prevent="selectHotspot('header')"
      >
        <span class="bp-badge">1</span>
        <div class="bp-row-inline">
          <IconSvg name="layout" :size="12" />
          <span class="bp-title">{{ t('bp.st.cardH') }}</span>
          <span class="bp-tag mono">1080 × 1080 px</span>
        </div>
        <div class="bp-row-inline">
          <span class="btn xs bp-compact">
            <IconSvg name="undo" :size="9" />
            {{ t('bp.st.undo') }}
          </span>
          <span class="btn xs bp-compact">
            <IconSvg name="redo" :size="9" />
            {{ t('bp.st.redo') }}
          </span>
          <span class="btn xs primary bp-compact">
            <IconSvg name="sparkles" :size="9" />
            {{ t('bp.st.loadRec') }}
          </span>
        </div>
      </div>

      <!-- 主体三栏：24% 48% 28% -->
      <div class="bp-card-grid">
        <!-- 左栏：presets + modules -->
        <div class="bp-col-stack">
          <div
            class="bp-panel bp-hot"
            :class="{ 'is-active': isHot('presets') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('presets')"
            @keydown.enter.prevent="selectHotspot('presets')"
            @keydown.space.prevent="selectHotspot('presets')"
          >
            <span class="bp-badge">2</span>
            <div class="bp-sub-label">{{ t('bp.st.recSets') }}</div>
            <div class="bp-chip-row">
              <span class="bp-chip is-highlight">{{ t('bp.st.quadSet') }}</span>
              <span class="bp-chip">{{ t('bp.st.synthDeck') }}</span>
              <span class="bp-chip">{{ t('bp.st.clear') }}</span>
            </div>
            <div class="bp-cat-row">
              <span class="bp-cat">{{ t('bp.st.all') }}</span>
              <span class="bp-cat is-active">{{ t('bp.st.sel3') }}</span>
              <span class="bp-cat">{{ t('bp.st.tractAc') }}</span>
            </div>
          </div>

          <div
            class="bp-panel bp-hot bp-flex-fill"
            :class="{ 'is-active': isHot('modules') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('modules')"
            @keydown.enter.prevent="selectHotspot('modules')"
            @keydown.space.prevent="selectHotspot('modules')"
          >
            <span class="bp-badge">3</span>
            <div class="bp-sub-label">{{ t('bp.st.modLib') }}</div>
            <div class="bp-mod-list">
              <div class="bp-mod-card is-selected">
                <div class="bp-mod-name">{{ t('bp.st.mTract') }}</div>
                <div class="bp-status-pill">
                  <span class="bp-dot is-live" />
                  <span>{{ t('bp.st.liveSync') }}</span>
                </div>
              </div>
              <div class="bp-mod-card is-selected">
                <div class="bp-mod-name">{{ t('bp.st.mHf') }}</div>
                <div class="bp-status-pill">
                  <span class="bp-dot is-live" />
                  <span>{{ t('bp.st.liveSync') }}</span>
                </div>
              </div>
              <div class="bp-mod-card">
                <div class="bp-mod-name">{{ t('bp.st.mTl') }}</div>
                <div class="bp-status-pill">
                  <span class="bp-dot is-idle" />
                  <span class="muted">{{ t('bp.st.pending') }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 中栏：toolbar + canvas + timeline -->
        <div class="bp-col-stack">
          <div
            class="bp-panel bp-hot bp-tight-panel bp-row-between"
            :class="{ 'is-active': isHot('toolbar') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('toolbar')"
            @keydown.enter.prevent="selectHotspot('toolbar')"
            @keydown.space.prevent="selectHotspot('toolbar')"
          >
            <span class="bp-badge">4</span>
            <div class="bp-row-inline">
              <span class="btn xs bp-compact">{{ t('bp.st.smartArr') }}</span>
              <span class="btn xs bp-compact">{{ t('bp.st.eqSplit') }}</span>
              <span class="btn xs bp-compact">{{ t('bp.st.compactEmpty') }}</span>
            </div>
            <div class="seg bp-seg-mini">
              <button type="button" class="active" tabindex="-1">{{ t('bp.st.dragLay') }}</button>
              <button type="button" tabindex="-1">{{ t('bp.st.panTract') }}</button>
            </div>
          </div>

          <div
            class="bp-panel bp-hot bp-flex-fill bp-canvas-stage"
            :class="{ 'is-active': isHot('canvas') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('canvas')"
            @keydown.enter.prevent="selectHotspot('canvas')"
            @keydown.space.prevent="selectHotspot('canvas')"
          >
            <span class="bp-badge">5</span>
            <div class="bp-card-mockup">
              <div class="bp-card-mock-head">
                <span class="bp-strong">{{ t('example.bp.ph.epA') }}</span>
                <span class="ipa bp-accent-txt">[swan⁵¹]</span>
              </div>
              <div class="bp-card-mock-body">
                <!-- 左格：大声道 -->
                <div class="bp-mock-slot bp-slot-tract">
                  <svg class="bp-tract-svg" viewBox="0 0 120 112" :aria-label="t('bp.st.tractAria')">
                    <!-- 头部与硬腭咽壁外廓 -->
                    <path
                      d="M 22 46 C 24 22, 46 10, 74 12 C 98 14, 108 32, 106 60 L 104 98"
                      class="svg-tract-wall"
                    />
                    <path d="M 18 46 C 30 34, 52 24, 76 28 C 90 30, 96 44, 94 74 L 93 98" class="svg-palate" />
                    <!-- 舌体 -->
                    <path
                      d="M 24 64 C 34 46, 56 40, 72 48 C 84 54, 86 72, 82 96 L 44 96 C 34 86, 26 76, 24 64 Z"
                      class="svg-tongue-fill"
                    />
                    <!-- 下唇下颌 -->
                    <path d="M 16 62 C 20 74, 28 84, 38 98" class="svg-tract-wall" />
                  </svg>
                  <span class="bp-slot-hint">{{ t('bp.st.dragZoom') }}</span>
                </div>

                <!-- 中间可拖拽缝隙竖条 -->
                <div class="bp-split-gutter" aria-hidden="true">
                  <span class="bp-gutter-grip" />
                </div>

                <!-- 右栏上下两格 -->
                <div class="bp-mock-right-col">
                  <div class="bp-mock-slot bp-slot-hf">
                    <div class="bp-slot-mini-title">{{ t('bp.st.mHf') }}</div>
                    <svg class="bp-hf-svg" viewBox="0 0 120 48" :aria-label="t('bp.st.hfAria')">
                      <g class="svg-grid">
                        <line x1="6" y1="12" x2="114" y2="12" />
                        <line x1="6" y1="26" x2="114" y2="26" />
                        <line x1="6" y1="40" x2="114" y2="40" />
                      </g>
                      <path
                        d="M 8 36 Q 18 34, 24 14 Q 30 32, 44 30 Q 56 29, 64 11 Q 72 31, 86 27 Q 96 17, 102 28 L 114 38"
                        class="svg-curve-accent"
                      />
                      <circle cx="24" cy="14" r="2.2" class="svg-dot-teal" />
                      <circle cx="64" cy="11" r="2.2" class="svg-dot-teal" />
                      <circle cx="96" cy="19" r="2.2" class="svg-dot-teal" />
                    </svg>
                  </div>
                  <div class="bp-mock-slot bp-slot-empty">
                    <IconSvg name="plus" :size="10" />
                    <span>{{ t('bp.st.emptySlot') }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div
            class="bp-panel bp-hot bp-tight-panel bp-row-between bp-gap-sm"
            :class="{ 'is-active': isHot('timeline') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('timeline')"
            @keydown.enter.prevent="selectHotspot('timeline')"
            @keydown.space.prevent="selectHotspot('timeline')"
          >
            <span class="bp-badge">6</span>
            <span class="btn xs primary bp-compact">
              <IconSvg name="play" :size="9" />
              {{ t('bp.st.syncPrev') }}
            </span>
            <div class="bp-prog-wrap">
              <div class="bp-prog-track">
                <div class="bp-prog-fill bp-w-42" />
                <span class="bp-prog-thumb bp-pos-42" />
              </div>
              <span class="mono muted bp-time-txt">0.84s / 2.40s</span>
            </div>
            <span class="btn xs bp-compact">
              <IconSvg name="eye" :size="9" />
              {{ t('bp.st.liveSample') }}
            </span>
          </div>
        </div>

        <!-- 右栏：inspector + export -->
        <div class="bp-col-stack">
          <div
            class="bp-panel bp-hot bp-flex-fill"
            :class="{ 'is-active': isHot('inspector') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('inspector')"
            @keydown.enter.prevent="selectHotspot('inspector')"
            @keydown.space.prevent="selectHotspot('inspector')"
          >
            <span class="bp-badge">7</span>
            <div class="seg bp-seg-mini bp-seg-full">
              <button type="button" class="active" tabindex="-1">{{ t('bp.st.tabFrame') }}</button>
              <button type="button" tabindex="-1">{{ t('bp.st.tabStyle') }}</button>
              <button type="button" tabindex="-1">{{ t('bp.st.tabDet') }}</button>
            </div>

            <div class="bp-sub-label bp-mt-xs">{{ t('bp.st.aspectPre') }}</div>
            <div class="bp-chip-row">
              <span class="bp-chip is-highlight">{{ t('bp.st.autoDef') }}</span>
              <span class="bp-chip">{{ t('bp.st.sqCard') }}</span>
              <span class="bp-chip">{{ t('bp.st.wideCard') }}</span>
              <span class="bp-chip">{{ t('bp.st.portCard') }}</span>
            </div>

            <div class="bp-field-row bp-mt-xs">
              <span class="muted">{{ t('bp.st.gridRows') }}</span>
              <span class="bp-tag mono">{{ t('bp.st.rows15') }}</span>
            </div>
            <div class="bp-mini-slider">
              <span class="bp-mini-slider-fill bp-w-60" />
            </div>

            <div class="bp-mt-auto">
              <span class="btn xs bp-compact bp-full-w">{{ t('bp.st.saveScheme') }}</span>
            </div>
          </div>

          <div
            class="bp-panel bp-hot"
            :class="{ 'is-active': isHot('export') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('export')"
            @keydown.enter.prevent="selectHotspot('export')"
            @keydown.space.prevent="selectHotspot('export')"
          >
            <span class="bp-badge">8</span>
            <div class="seg bp-seg-mini bp-seg-full">
              <button type="button" class="active" tabindex="-1">{{ t('bp.st.fmtPng') }}</button>
              <button type="button" tabindex="-1">{{ t('bp.st.fmtMp4') }}</button>
              <button type="button" tabindex="-1">{{ t('bp.st.fmtGif') }}</button>
            </div>
            <div class="bp-pair-grid bp-mt-xs">
              <span class="btn xs bp-compact">
                <IconSvg name="copy" :size="9" />
                {{ t('bp.st.copyImg') }}
              </span>
              <span class="btn xs primary bp-compact">
                <IconSvg name="download" :size="9" />
                {{ t('bp.st.expPng') }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ======================== 3. 声乐编曲与简谱 (arranger) ======================== -->
    <div v-else-if="blueprintKey === 'arranger'" class="bp-v-shell">
      <!-- 顶栏：左中 top-play (1) + 右 footer-export (8) -->
      <div class="bp-split-topbar">
        <div
          class="bp-panel bp-hot bp-topbar-seg bp-flex-fill"
          :class="{ 'is-active': isHot('top-play') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('top-play')"
          @keydown.enter.prevent="selectHotspot('top-play')"
          @keydown.space.prevent="selectHotspot('top-play')"
        >
          <span class="bp-badge">1</span>
          <span class="btn xs primary bp-compact">
            <IconSvg name="play" :size="9" />
            {{ t('bp.st.playEns') }}
          </span>
          <span class="btn xs bp-compact">{{ t('bp.st.playVoc') }}</span>
          <span class="btn xs bp-compact">{{ t('bp.st.playInst') }}</span>
          <span class="bp-select-pill">{{ t('bp.st.neuralSel') }}</span>
          <span class="bp-select-pill">{{ t('bp.st.defVoiceSel') }}</span>
        </div>

        <div
          class="bp-panel bp-hot bp-topbar-seg"
          :class="{ 'is-active': isHot('footer-export') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('footer-export')"
          @keydown.enter.prevent="selectHotspot('footer-export')"
          @keydown.space.prevent="selectHotspot('footer-export')"
        >
          <span class="bp-badge">8</span>
          <span class="bp-select-pill">{{ t('bp.st.sendA1') }}</span>
          <span class="bp-select-pill">{{ t('bp.st.sendAudSel') }}</span>
          <span class="btn xs bp-compact">
            <IconSvg name="download" :size="9" />
            {{ t('bp.ph.export') }}
          </span>
        </div>
      </div>

      <!-- 主体双栏：31% 69% -->
      <div class="bp-arranger-grid">
        <!-- 左栏：tracks + lyrics-score -->
        <div class="bp-col-stack">
          <div
            class="bp-panel bp-hot"
            :class="{ 'is-active': isHot('tracks') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('tracks')"
            @keydown.enter.prevent="selectHotspot('tracks')"
            @keydown.space.prevent="selectHotspot('tracks')"
          >
            <span class="bp-badge">2</span>
            <div class="bp-chip-row">
              <span class="btn xs bp-compact">{{ t('bp.st.impScore') }}</span>
              <span class="btn xs bp-compact">{{ t('bp.st.loadSample') }}</span>
              <span class="btn xs bp-compact">{{ t('bp.st.newVoc') }}</span>
              <span class="bp-check-inline"><IconSvg name="check" :size="10" /> {{ t('bp.st.overlayAll') }}</span>
            </div>

            <div class="bp-track-list bp-mt-xs">
              <div class="bp-track-item is-vocal is-selected">
                <span class="bp-track-bar is-accent" />
                <span class="bp-track-name">{{ t('bp.st.voc1') }}</span>
                <div class="bp-ms-group">
                  <span class="bp-ms">M</span>
                  <span class="bp-ms is-on">S</span>
                  <span class="bp-ms">{{ t('bp.st.lock') }}</span>
                </div>
              </div>
              <div class="bp-track-item">
                <span class="bp-track-bar is-teal" />
                <span class="bp-track-name">{{ t('bp.st.xiaoBgm') }}</span>
                <div class="bp-ms-group">
                  <span class="bp-ms">M</span>
                  <span class="bp-ms">S</span>
                </div>
              </div>
            </div>
          </div>

          <div
            class="bp-panel bp-hot bp-flex-fill"
            :class="{ 'is-active': isHot('lyrics-score') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('lyrics-score')"
            @keydown.enter.prevent="selectHotspot('lyrics-score')"
            @keydown.space.prevent="selectHotspot('lyrics-score')"
          >
            <span class="bp-badge">3</span>
            <div class="bp-row-between">
              <span class="bp-title">{{ t('bp.st.lyrScoreH') }}</span>
              <span class="btn xs bp-compact">{{ t('bp.st.batchLyr') }}</span>
            </div>
            <div class="bp-row-between bp-mt-xs">
              <span class="bp-select-pill">{{ t('bp.st.langZh') }}</span>
              <span class="muted">{{ t('bp.st.phr7') }}</span>
            </div>
            <div class="bp-lyric-box">{{ t('example.bp.st.yangLine') }}</div>
            <div class="bp-score-box mono">《6》《5/ 6/》《[1]》</div>
            <div class="bp-pair-grid bp-mt-auto">
              <span class="btn xs bp-compact">{{ t('bp.st.wrapGui') }}</span>
              <span class="btn xs primary bp-compact">{{ t('bp.st.applyScore') }}</span>
            </div>
          </div>
        </div>

        <!-- 右栏：roll-tools + 钢琴卷帘 (piano-keys + top-strips + notes) + footer-export -->
        <div class="bp-col-stack">
          <div
            class="bp-panel bp-hot bp-tight-panel bp-row-between bp-wrap-tight"
            :class="{ 'is-active': isHot('roll-tools') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('roll-tools')"
            @keydown.enter.prevent="selectHotspot('roll-tools')"
            @keydown.space.prevent="selectHotspot('roll-tools')"
          >
            <span class="bp-badge">4</span>
            <div class="seg bp-seg-mini">
              <button type="button" class="active" tabindex="-1">{{ t('bp.st.tSel') }}</button>
              <button type="button" tabindex="-1">{{ t('bp.st.tDraw') }}</button>
              <button type="button" tabindex="-1">{{ t('bp.st.tF0') }}</button>
              <button type="button" tabindex="-1">{{ t('bp.st.tRange') }}</button>
            </div>
            <div class="bp-row-inline">
              <span class="bp-select-pill">{{ t('bp.st.jeSel') }}</span>
              <span class="bp-tag mono">1=B2</span>
              <span class="bp-tag mono">84 BPM</span>
              <span class="bp-tag is-accent">{{ t('bp.st.preBeat') }}</span>
              <span class="bp-tag">{{ t('bp.st.checkedCoda') }}</span>
            </div>
          </div>

          <div class="bp-roll-body">
            <!-- 左侧黑白琴键 -->
            <div
              class="bp-panel bp-hot bp-piano-col"
              :class="{ 'is-active': isHot('piano-keys') }"
              role="button"
              tabindex="0"
              @click="selectHotspot('piano-keys')"
              @keydown.enter.prevent="selectHotspot('piano-keys')"
              @keydown.space.prevent="selectHotspot('piano-keys')"
            >
              <span class="bp-badge">5</span>
              <div class="bp-piano-modes">{{ t('bp.st.pianoModes') }}</div>
              <div class="bp-piano-keys">
                <div class="bp-pkey is-white"><span class="mono">C5</span></div>
                <div class="bp-pkey is-white"><span class="mono">B4</span></div>
                <div class="bp-pkey is-black"><span class="mono">A♯4</span></div>
                <div class="bp-pkey is-white"><span class="mono">A4</span></div>
                <div class="bp-pkey is-black"><span class="mono">G♯4</span></div>
                <div class="bp-pkey is-white"><span class="mono">G4</span></div>
                <div class="bp-pkey is-black"><span class="mono">F♯4</span></div>
                <div class="bp-pkey is-white"><span class="mono">F4</span></div>
                <div class="bp-pkey is-white"><span class="mono">E4</span></div>
              </div>
            </div>

            <!-- 右侧：字界音素条 + 音符网格 -->
            <div class="bp-roll-right">
              <div
                class="bp-panel bp-hot bp-tight-panel bp-strips-panel"
                :class="{ 'is-active': isHot('top-strips') }"
                role="button"
                tabindex="0"
                @click="selectHotspot('top-strips')"
                @keydown.enter.prevent="selectHotspot('top-strips')"
                @keydown.space.prevent="selectHotspot('top-strips')"
              >
                <span class="bp-badge">6</span>
                <div class="bp-word-strip">
                  <span class="bp-word-cell">{{ t('example.bp.st.cYang') }}</span>
                  <span class="bp-word-cell">{{ t('example.bp.st.cJia') }}</span>
                  <span class="bp-word-cell is-hi">{{ t('example.bp.st.cYou') }}</span>
                  <span class="bp-word-cell">{{ t('example.bp.st.cNv') }}</span>
                  <span class="bp-word-cell">{{ t('example.bp.st.cChu') }}</span>
                  <span class="bp-word-note">{{ t('bp.st.clickVoqs') }}</span>
                </div>
                <div class="bp-ipa-strip ipa">
                  <span>jɑŋ</span>
                  <span>tɕja</span>
                  <span>joʊ</span>
                  <span>ny</span>
                  <span>tʂʰu</span>
                </div>
              </div>

              <div
                class="bp-panel bp-hot bp-notes-grid"
                :class="{ 'is-active': isHot('notes') }"
                role="button"
                tabindex="0"
                @click="selectHotspot('notes')"
                @keydown.enter.prevent="selectHotspot('notes')"
                @keydown.space.prevent="selectHotspot('notes')"
              >
                <span class="bp-badge">7</span>
                <!-- 阶梯音符块 -->
                <div class="bp-note-bar bp-n1">
                  <span class="bp-note-pre" />
                  <span>{{ t('example.bp.st.cYang') }}</span>
                </div>
                <div class="bp-note-bar bp-n2">
                  <span class="bp-note-pre" />
                  <span>{{ t('example.bp.st.cJia') }}</span>
                </div>
                <div class="bp-note-bar bp-n3 is-selected">
                  <span class="bp-note-pre" />
                  <span>{{ t('example.bp.st.cYou') }}</span>
                </div>
                <div class="bp-note-bar bp-n4">
                  <span class="bp-note-pre" />
                  <span>{{ t('example.bp.st.cNv') }}</span>
                </div>
                <div class="bp-note-bar bp-n5">
                  <span class="bp-note-pre" />
                  <span>{{ t('example.bp.st.cChu') }}</span>
                </div>

                <!-- F0 弯曲线与播放头 -->
                <svg class="bp-notes-overlay" viewBox="0 0 360 112" preserveAspectRatio="none" aria-hidden="true">
                  <path
                    d="M 12 76 C 46 74, 62 56, 86 54 C 122 52, 134 32, 166 30 C 198 28, 212 46, 240 48 C 270 50, 286 24, 326 22"
                    class="svg-f0-warn"
                  />
                  <line x1="156" y1="0" x2="156" y2="112" class="svg-playhead" />
                  <polygon points="151,0 161,0 156,7" class="svg-playhead-cap" />
                </svg>
              </div>
            </div>
          </div>

          <!-- 右栏底栏（联动 footer-export） -->
          <div
            class="bp-panel bp-hot bp-tight-panel bp-row-between bp-wrap-tight"
            :class="{ 'is-active': isHot('footer-export') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('footer-export')"
            @keydown.enter.prevent="selectHotspot('footer-export')"
            @keydown.space.prevent="selectHotspot('footer-export')"
          >
            <span class="bp-badge">8</span>
            <div class="bp-row-inline">
              <span class="bp-chip is-highlight">{{ t('bp.st.actualF0') }}</span>
              <span class="muted">{{ t('bp.st.glideLam') }}</span>
              <span class="bp-inline-slider"><em class="bp-w-52" /></span>
            </div>
            <div class="bp-row-inline">
              <span class="bp-tag mono">{{ t('bp.st.hZoom') }}</span>
              <span class="bp-tag mono">{{ t('bp.st.vZoom') }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ======================== 4. 多轨剪辑与导出 (stage) ======================== -->
    <div v-else class="bp-v-shell">
      <!-- 顶栏 top-export (1) -->
      <div
        class="bp-panel bp-hot bp-topbar"
        :class="{ 'is-active': isHot('top-export') }"
        role="button"
        tabindex="0"
        @click="selectHotspot('top-export')"
        @keydown.enter.prevent="selectHotspot('top-export')"
        @keydown.space.prevent="selectHotspot('top-export')"
      >
        <span class="bp-badge">1</span>
        <div class="bp-row-inline">
          <IconSvg name="stage" :size="12" />
          <span class="bp-title">{{ t('bp.st.projTitle') }}</span>
          <span class="bp-tag mono">1920×1080 · 30fps</span>
        </div>
        <div class="bp-row-inline">
          <span class="btn xs bp-compact">
            <IconSvg name="folder-open" :size="9" />
            {{ t('bp.st.localDir') }}
          </span>
          <span class="bp-select-pill">{{ t('bp.st.neuralSel') }}</span>
          <span class="btn xs primary bp-compact">
            <IconSvg name="download" :size="9" />
            {{ t('bp.ph.export') }}
          </span>
        </div>
      </div>

      <!-- 上半三栏：23% 47% 30% -->
      <div class="bp-stage-top">
        <!-- 上左：media-bin (2) -->
        <div
          class="bp-panel bp-hot bp-col-box"
          :class="{ 'is-active': isHot('media-bin') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('media-bin')"
          @keydown.enter.prevent="selectHotspot('media-bin')"
          @keydown.space.prevent="selectHotspot('media-bin')"
        >
          <span class="bp-badge">2</span>
          <div class="bp-row-between bp-head-row">
            <span class="bp-title">{{ t('bp.st.mediaBin') }}</span>
            <span class="btn xs bp-compact">
              <IconSvg name="upload" :size="9" />
              {{ t('bp.st.import') }}
            </span>
          </div>

          <div class="bp-media-grid">
            <div class="bp-media-thumb is-selected">
              <div class="bp-thumb-art">
                <svg viewBox="0 0 60 32" class="bp-thumb-svg" aria-hidden="true">
                  <path d="M 10 24 C 18 8, 36 8, 46 22" class="svg-curve-accent" />
                </svg>
                <span class="bp-thumb-play">
                  <IconSvg name="play" :size="7" />
                </span>
                <span class="bp-thumb-cnt mono">×2</span>
              </div>
              <div class="bp-thumb-name">{{ t('bp.st.tractMain') }}</div>
            </div>

            <div class="bp-media-thumb">
              <div class="bp-thumb-art">
                <svg viewBox="0 0 60 32" class="bp-thumb-svg" aria-hidden="true">
                  <path d="M 4 16 L 10 10 L 16 22 L 22 6 L 28 24 L 34 11 L 40 20 L 46 13 L 56 16" class="svg-curve-teal" />
                </svg>
                <span class="bp-thumb-play">
                  <IconSvg name="play" :size="7" />
                </span>
                <span class="bp-thumb-cnt mono">×2</span>
              </div>
              <div class="bp-thumb-name">{{ t('bp.st.dryVoc') }}</div>
            </div>
          </div>

          <div class="bp-mt-auto">
            <span class="btn xs bp-compact bp-full-w">
              <IconSvg name="sparkles" :size="9" />
              {{ t('bp.st.dpdf') }}
            </span>
          </div>
        </div>

        <!-- 上中：monitor (3) -->
        <div
          class="bp-panel bp-hot bp-col-box"
          :class="{ 'is-active': isHot('monitor') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('monitor')"
          @keydown.enter.prevent="selectHotspot('monitor')"
          @keydown.space.prevent="selectHotspot('monitor')"
        >
          <span class="bp-badge">3</span>
          <div class="bp-row-between bp-head-row">
            <span class="bp-title">{{ t('bp.st.progMon') }}</span>
            <span class="bp-chip is-highlight">{{ t('bp.st.safeFrame') }}</span>
          </div>

          <div class="bp-monitor-screen">
            <svg class="bp-monitor-svg" viewBox="0 0 240 120" :aria-label="t('bp.st.monAria')">
              <!-- 安全框与透视地格 -->
              <rect x="14" y="9" width="212" height="102" rx="2" class="svg-safe-frame" />
              <g class="svg-persp-grid">
                <line x1="20" y1="88" x2="220" y2="88" />
                <line x1="42" y1="74" x2="198" y2="74" />
                <line x1="68" y1="74" x2="36" y2="108" />
                <line x1="120" y1="74" x2="120" y2="108" />
                <line x1="172" y1="74" x2="204" y2="108" />
              </g>
              <!-- 带控点选框的迷你声道 -->
              <rect x="86" y="18" width="68" height="58" class="svg-bbox" />
              <rect x="83" y="15" width="6" height="6" class="svg-handle" />
              <rect x="151" y="15" width="6" height="6" class="svg-handle" />
              <rect x="83" y="73" width="6" height="6" class="svg-handle" />
              <rect x="151" y="73" width="6" height="6" class="svg-handle" />
              <path d="M 98 42 C 102 28, 120 22, 134 28 C 142 32, 144 46, 142 68" class="svg-palate" />
              <path d="M 102 52 C 110 40, 124 38, 134 45 C 140 50, 140 60, 136 70 L 112 70 Z" class="svg-tongue-fill" />
            </svg>
            <!-- 双行卡拉 OK 字幕 -->
            <div class="bp-karaoke">
              <div class="bp-karaoke-main">
                <span class="bp-accent-txt">{{ t('example.bp.st.yangLine1') }}</span>
                <span>{{ t('example.bp.st.yangLine2') }}</span>
              </div>
              <div class="bp-karaoke-sub">{{ t('example.bp.st.yangSub') }}</div>
            </div>
          </div>

          <div class="bp-row-between bp-mt-xs">
            <span class="bp-transport">◄ ◀ ▶ ►</span>
            <span class="mono muted">00:04.12 / 00:18.00</span>
          </div>
        </div>

        <!-- 上右：inspector (4) -->
        <div
          class="bp-panel bp-hot bp-col-box"
          :class="{ 'is-active': isHot('inspector') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('inspector')"
          @keydown.enter.prevent="selectHotspot('inspector')"
          @keydown.space.prevent="selectHotspot('inspector')"
        >
          <span class="bp-badge">4</span>
          <div class="bp-row-between bp-head-row">
            <span class="bp-title">{{ t('bp.st.inspH') }}</span>
            <span class="bp-check-inline"><IconSvg name="check" :size="10" /> {{ t('bp.st.autoKf') }}</span>
          </div>

          <div class="seg bp-seg-mini bp-seg-full">
            <button type="button" tabindex="-1">{{ t('bp.st.tabXform') }}</button>
            <button type="button" class="active" tabindex="-1">{{ t('bp.st.tabLook') }}</button>
          </div>

          <div class="bp-prop-stack bp-mt-xs">
            <div class="seg bp-seg-mini bp-seg-full">
              <button type="button" class="active" tabindex="-1">{{ t('bp.ph.sag2d') }}</button>
              <button type="button" tabindex="-1">{{ t('bp.ph.spa3d') }}</button>
            </div>
            <div class="seg bp-seg-mini bp-seg-full">
              <button type="button" class="active" tabindex="-1">{{ t('bp.st.halfFace') }}</button>
              <button type="button" tabindex="-1">{{ t('bp.st.fullHead') }}</button>
            </div>
            <div class="bp-field-row">
              <span class="muted">{{ t('bp.st.inTrans') }}</span>
              <span class="bp-select-pill">{{ t('bp.st.whipSel') }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 底部通栏序列时间线 -->
      <div class="bp-timeline-dock">
        <!-- 时间线工具栏：左 edit-tools (5) + 右 beat-sync (6) -->
        <div class="bp-split-topbar">
          <div
            class="bp-panel bp-hot bp-topbar-seg bp-flex-fill"
            :class="{ 'is-active': isHot('edit-tools') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('edit-tools')"
            @keydown.enter.prevent="selectHotspot('edit-tools')"
            @keydown.space.prevent="selectHotspot('edit-tools')"
          >
            <span class="bp-badge">5</span>
            <span class="btn xs bp-compact">{{ t('bp.st.addV') }}</span>
            <span class="btn xs bp-compact">{{ t('bp.st.addA') }}</span>
            <span class="bp-chip is-highlight">{{ t('bp.st.linkOn') }}</span>
            <span class="bp-chip">{{ t('bp.st.snapN') }}</span>
            <span class="bp-chip">
              <IconSvg name="scissors" :size="9" />
              {{ t('bp.st.splitB') }}
            </span>
            <span class="bp-chip">{{ t('bp.st.splitChar') }}</span>
          </div>

          <div
            class="bp-panel bp-hot bp-topbar-seg"
            :class="{ 'is-active': isHot('beat-sync') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('beat-sync')"
            @keydown.enter.prevent="selectHotspot('beat-sync')"
            @keydown.space.prevent="selectHotspot('beat-sync')"
          >
            <span class="bp-badge">6</span>
            <span class="btn xs bp-compact">
              <IconSvg name="sparkles" :size="9" />
              {{ t('bp.st.detectBeat') }}
            </span>
            <span class="bp-chip is-warn">{{ t('bp.st.bpmSnap') }}</span>
            <span class="bp-chip mono">{{ t('bp.st.fitW') }}</span>
          </div>
        </div>

        <!-- 轨道主体：拍点标尺 + video-lanes (7) + keyframes (8) + audio-lanes (9) -->
        <div class="bp-panel bp-tracks-dock">
          <!-- 金色拍点标尺 -->
          <div class="bp-ruler">
            <span class="bp-ruler-label mono muted">BEAT</span>
            <div class="bp-ruler-ticks">
              <span class="bp-beat-tick is-bar"><i>0s</i></span>
              <span class="bp-beat-tick" />
              <span class="bp-beat-tick is-bar"><i>2s</i></span>
              <span class="bp-beat-tick" />
              <span class="bp-beat-tick is-bar"><i>4s</i></span>
              <span class="bp-beat-tick" />
              <span class="bp-beat-tick is-bar"><i>6s</i></span>
              <span class="bp-beat-tick" />
              <span class="bp-beat-tick is-bar"><i>8s</i></span>
            </div>
          </div>

          <!-- 视频轨组 video-lanes (7) -->
          <div
            class="bp-lane-group bp-hot"
            :class="{ 'is-active': isHot('video-lanes') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('video-lanes')"
            @keydown.enter.prevent="selectHotspot('video-lanes')"
            @keydown.space.prevent="selectHotspot('video-lanes')"
          >
            <span class="bp-badge">7</span>

            <div class="bp-lane-row">
              <span class="bp-lane-head">{{ t('bp.st.v3Sub') }}</span>
              <div class="bp-lane-track">
                <span class="bp-clip is-violet bp-c-sub1">{{ t('example.bp.st.yangLine') }}</span>
                <span class="bp-clip is-violet bp-c-sub2">{{ t('example.bp.st.yangSub') }}</span>
              </div>
            </div>

            <div class="bp-lane-row">
              <span class="bp-lane-head">{{ t('bp.st.v2Av') }}</span>
              <div class="bp-lane-track">
                <span class="bp-clip is-teal bp-c-avatar">{{ t('bp.st.avClip') }}</span>
              </div>
            </div>

            <div class="bp-lane-row">
              <span class="bp-lane-head">{{ t('bp.st.v1Tr') }}</span>
              <div class="bp-lane-track">
                <div class="bp-clip is-accent bp-c-tract">
                  <span>{{ t('bp.st.trClip') }}</span>
                  <!-- 嵌套可点击关键帧组 keyframes (8) -->
                  <div
                    class="bp-kf-cluster bp-hot"
                    :class="{ 'is-active': isHot('keyframes') }"
                    role="button"
                    tabindex="0"
                    :title="t('bp.st.kfTitle')"
                    @click.stop="selectHotspot('keyframes')"
                    @keydown.enter.stop.prevent="selectHotspot('keyframes')"
                    @keydown.space.stop.prevent="selectHotspot('keyframes')"
                  >
                    <span class="bp-kf-line" />
                    <span class="bp-kf-diamond" />
                    <span class="bp-kf-diamond is-cur" />
                    <span class="bp-kf-diamond" />
                    <span class="bp-badge bp-badge-inline">8</span>
                  </div>
                </div>
              </div>
            </div>

            <div class="bp-lane-row">
              <span class="bp-lane-head">{{ t('bp.st.v0Bg') }}</span>
              <div class="bp-lane-track">
                <span class="bp-clip is-muted bp-c-bg">{{ t('bp.st.bgClip') }}</span>
              </div>
            </div>
          </div>

          <!-- 音频轨组 audio-lanes (9) -->
          <div
            class="bp-lane-group bp-hot"
            :class="{ 'is-active': isHot('audio-lanes') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('audio-lanes')"
            @keydown.enter.prevent="selectHotspot('audio-lanes')"
            @keydown.space.prevent="selectHotspot('audio-lanes')"
          >
            <span class="bp-badge">9</span>

            <div class="bp-lane-row">
              <span class="bp-lane-head bp-audio-head">
                <span>{{ t('bp.st.a1Voc') }}</span>
                <span class="bp-ms-mini">
                  <em>M</em>
                  <em class="is-on">S</em>
                </span>
              </span>
              <div class="bp-lane-track">
                <div class="bp-clip is-audio bp-c-a1">
                  <svg class="bp-wave-svg" viewBox="0 0 260 20" preserveAspectRatio="none" aria-hidden="true">
                    <path
                      d="M 0 10 L 8 6 L 14 14 L 22 3 L 30 17 L 38 7 L 48 13 L 58 2 L 66 18 L 76 5 L 86 15 L 98 8 L 112 12 L 126 3 L 138 17 L 152 6 L 166 15 L 182 4 L 196 16 L 214 7 L 230 13 L 246 8 L 260 10"
                      class="svg-wave-accent"
                    />
                  </svg>
                </div>
              </div>
            </div>

            <div class="bp-lane-row">
              <span class="bp-lane-head bp-audio-head">
                <span>{{ t('bp.st.a3Bgm') }}</span>
                <span class="bp-ms-mini">
                  <em>M</em>
                  <em>S</em>
                </span>
              </span>
              <div class="bp-lane-track">
                <div class="bp-clip is-bgm bp-c-a3">
                  <svg class="bp-wave-svg" viewBox="0 0 260 20" preserveAspectRatio="none" aria-hidden="true">
                    <path
                      d="M 0 10 L 14 7 L 28 13 L 44 6 L 60 14 L 78 8 L 96 12 L 118 6 L 138 14 L 160 7 L 184 13 L 208 8 L 234 12 L 260 10"
                      class="svg-wave-teal"
                    />
                    <polyline points="0,15 36,6 186,6 226,11 260,17" class="svg-env-line" />
                    <circle cx="36" cy="6" r="2.2" class="svg-env-dot" />
                    <circle cx="186" cy="6" r="2.2" class="svg-env-dot" />
                    <circle cx="226" cy="11" r="2.2" class="svg-env-dot" />
                  </svg>
                </div>
              </div>
            </div>
          </div>

          <div class="bp-global-playhead" aria-hidden="true" />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bp-shell {
  width: 100%;
  padding: 10px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 84%, var(--sidebar));
  box-shadow: var(--panel-shadow);
  color: var(--text);
  font-size: 10.5px;
  line-height: 1.35;
  user-select: none;
}

.bp-v-shell {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.bp-panel {
  position: relative;
  min-width: 0;
  padding: 8px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background: var(--panel-bg);
  box-shadow: var(--panel-shadow);
  backdrop-filter: var(--glass-backdrop);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.bp-tight-panel {
  padding: 6px 8px;
  gap: 4px;
}

.bp-hot {
  cursor: pointer;
  transition:
    border-color var(--dur-fast) var(--ease-out-expo),
    box-shadow var(--dur-fast) var(--ease-out-expo),
    background-color var(--dur-fast) var(--ease-out-expo);
}

.bp-hot:hover {
  border-color: color-mix(in srgb, var(--accent) 62%, var(--panel-border));
}

.bp-hot.is-active {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--selected) 28%, var(--panel-bg));
  box-shadow:
    0 0 0 2px color-mix(in srgb, var(--accent) 28%, transparent),
    var(--panel-shadow);
}

.bp-badge {
  position: absolute;
  top: -7px;
  right: -6px;
  z-index: var(--z-sticky);
  min-width: 17px;
  height: 17px;
  padding: 0 4px;
  border-radius: var(--r-pill);
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 54%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 80%, var(--panel));
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: 9.5px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: var(--ctrl-shadow);
  pointer-events: none;
  transition:
    transform var(--dur-fast) var(--ease-out-expo),
    background-color var(--dur-fast) var(--ease-out-expo),
    color var(--dur-fast) var(--ease-out-expo);
}

.bp-hot.is-active > .bp-badge {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--on-accent);
  transform: scale(1.1);
}

.bp-badge-inline {
  position: static;
  margin-left: 3px;
}

/* Common Layout Helpers */
.bp-col-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.bp-col-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.bp-flex-fill {
  flex: 1;
}

.bp-row-between {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

.bp-row-inline {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  flex-wrap: wrap;
}

.bp-row-end {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.bp-wrap-tight {
  flex-wrap: wrap;
  row-gap: 4px;
}

.bp-gap-xs {
  gap: 4px;
}

.bp-gap-sm {
  gap: 6px;
}

.bp-mt-xs {
  margin-top: 2px;
}

.bp-mt-auto {
  margin-top: auto;
}

.bp-full-w {
  width: 100%;
}

.bp-head-row {
  padding-right: 10px;
}

.bp-title {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-weight: 600;
  color: var(--text);
  white-space: nowrap;
}

.bp-strong {
  font-weight: 600;
  color: var(--text);
}

.bp-accent-txt {
  color: var(--accent);
  font-weight: 600;
}

.bp-sub-label {
  font-size: 9.5px;
  font-weight: 600;
  color: var(--muted);
}

.bp-compact {
  height: 19px;
  padding: 0 6px;
  font-size: 9.5px;
  gap: 3px;
}

.bp-micro-ctl {
  height: 16px;
  padding: 0 5px;
  font-size: 8.5px;
  gap: 2px;
}

.bp-pair-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
}

.bp-topbar {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  flex-wrap: wrap;
}

.bp-split-topbar {
  display: flex;
  align-items: stretch;
  gap: 8px;
  flex-wrap: wrap;
}

.bp-topbar-seg {
  flex-direction: row;
  align-items: center;
  padding: 5px 8px;
  gap: 5px;
  flex-wrap: wrap;
}

/* Micro Controls & Chips */
.bp-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 5px;
  border-radius: var(--r-pill);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  color: var(--muted);
  font-size: 9px;
  white-space: nowrap;
}

.bp-tag.is-accent {
  border-color: color-mix(in srgb, var(--accent) 48%, var(--ctrl-border));
  background: color-mix(in srgb, var(--selected) 78%, var(--panel));
  color: var(--accent);
  font-weight: 600;
}

.bp-tag.is-teal {
  border-color: color-mix(in srgb, var(--teal) 45%, var(--ctrl-border));
  background: color-mix(in srgb, var(--teal) 14%, var(--panel));
  color: var(--teal);
  font-weight: 600;
}

.bp-tag.is-warn {
  border-color: color-mix(in srgb, var(--warning) 45%, var(--ctrl-border));
  background: color-mix(in srgb, var(--warning) 14%, var(--panel));
  color: var(--warning);
  font-weight: 600;
}

.bp-chip-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.bp-chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 6px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  box-shadow: var(--ctrl-shadow);
  color: var(--text);
  font-size: 9.5px;
  white-space: nowrap;
}

.bp-chip.is-highlight {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--selected) 85%, var(--panel));
  color: var(--accent);
  font-weight: 600;
}

.bp-chip.is-warn {
  border-color: color-mix(in srgb, var(--warning) 56%, var(--ctrl-border));
  background: color-mix(in srgb, var(--warning) 16%, var(--panel));
  color: var(--warning);
  font-weight: 600;
}

.bp-select-pill {
  display: inline-flex;
  align-items: center;
  height: 19px;
  padding: 0 6px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  box-shadow: var(--ctrl-shadow);
  color: var(--text);
  font-size: 9.5px;
  white-space: nowrap;
}

.bp-check-inline {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 9.5px;
  color: var(--text);
  white-space: nowrap;
}

.bp-seg-full {
  width: 100%;
}

.bp-seg-full > button {
  flex: 1;
  height: 20px;
  padding: 0 5px;
  font-size: 9.5px;
}

.bp-seg-mini > button {
  height: 19px;
  padding: 0 6px;
  font-size: 9px;
}

/* ======================== 1. Dialect Layout ======================== */
.bp-dialect-grid {
  display: grid;
  grid-template-columns: 19fr 22fr 28fr 31fr;
  gap: 8px;
  min-height: 278px;
}

.bp-group {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.bp-group-label {
  font-size: 9px;
  color: var(--muted);
  font-weight: 600;
}

.bp-list-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 4px 6px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  font-size: 9.5px;
}

.bp-list-item.is-selected {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--selected) 78%, var(--panel));
}

.bp-list-item.is-accent-outline {
  border-color: color-mix(in srgb, var(--teal) 48%, var(--ctrl-border));
}

.bp-item-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bp-mock-inp {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 6px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  box-shadow: var(--ctrl-inset);
}

.bp-inp-val {
  color: var(--text);
  font-size: 10px;
}

.bp-entry-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
}

.bp-entry-row {
  padding: 5px 6px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.bp-entry-row.is-selected {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--selected) 76%, var(--panel));
}

.bp-entry-word {
  font-weight: 600;
  color: var(--text);
}

.bp-entry-ipa {
  font-size: 9.5px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bp-pager {
  margin-top: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 4px;
  border-top: var(--border-w) solid var(--panel-border);
  font-size: 9.5px;
}

.bp-pager-ctl {
  color: var(--accent);
  font-weight: 500;
}

.bp-ipa-banner {
  padding: 6px 8px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 34%, var(--ctrl-border));
  background: color-mix(in srgb, var(--selected) 46%, var(--panel));
  color: var(--text);
  font-size: 12px;
  text-align: center;
  letter-spacing: 0.02em;
}

.bp-syl-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.bp-syl-pill {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 6px;
  border-radius: var(--r-pill);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  box-shadow: var(--ctrl-shadow);
  font-size: 10px;
}

.bp-syl-pill em {
  font-style: normal;
  font-size: 9px;
  color: var(--muted);
}

.bp-syl-pill.is-highlight {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
  font-weight: 600;
}

.bp-syl-pill.is-highlight em {
  color: var(--on-accent);
  opacity: 0.88;
}

.bp-detail-box {
  padding: 6px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: color-mix(in srgb, var(--sidebar) 65%, var(--panel));
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.bp-radio-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 9.5px;
}

.bp-radio-item {
  color: var(--muted);
}

.bp-radio-item.is-checked {
  color: var(--accent);
  font-weight: 600;
}

.bp-rule-card {
  padding: 6px 7px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 44%, var(--ctrl-border));
  background: color-mix(in srgb, var(--selected) 42%, var(--panel));
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.bp-rule-line {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.bp-check-mark {
  display: inline-flex;
  align-items: center;
  color: var(--accent);
  font-weight: 700;
}

.bp-rule-sub {
  font-size: 9px;
}

.bp-sandbox-box {
  margin-top: auto;
  padding: 6px 7px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) dashed color-mix(in srgb, var(--accent) 46%, var(--ctrl-border));
  background: color-mix(in srgb, var(--sidebar) 56%, var(--panel));
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.bp-mock-chip {
  flex: 1;
  min-width: 0;
  padding: 2px 5px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  font-size: 9px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bp-sandhi-res {
  display: flex;
  align-items: center;
  gap: 5px;
}

.bp-svg-card {
  padding: 4px 5px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: color-mix(in srgb, var(--panel) 90%, var(--sidebar));
  box-shadow: var(--ctrl-inset);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.bp-svg-cap {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 9px;
  color: var(--muted);
}

.bp-cap-danger {
  color: var(--danger);
  font-weight: 600;
}

.bp-mini-svg {
  width: 100%;
  height: auto;
  display: block;
}

.bp-tip-strip {
  flex-direction: row;
  align-items: center;
  padding: 5px 8px;
  gap: 5px;
  background: color-mix(in srgb, var(--teal) 10%, var(--panel-bg));
}

.bp-tip-ico {
  color: var(--teal);
  flex: none;
}

.bp-tip-txt {
  font-size: 9.5px;
  color: var(--text);
}

/* ======================== 2. Card Layout ======================== */
.bp-card-grid {
  display: grid;
  grid-template-columns: 24fr 48fr 28fr;
  gap: 8px;
  min-height: 246px;
}

.bp-cat-row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding-top: 4px;
  border-top: var(--border-w) solid var(--panel-border);
  font-size: 9.5px;
}

.bp-cat {
  padding: 1px 5px;
  border-radius: var(--r-pill);
  color: var(--muted);
}

.bp-cat.is-active {
  background: color-mix(in srgb, var(--selected) 82%, var(--panel));
  color: var(--accent);
  font-weight: 600;
}

.bp-mod-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.bp-mod-card {
  padding: 5px 7px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}

.bp-mod-card.is-selected {
  border-color: color-mix(in srgb, var(--accent) 52%, var(--ctrl-border));
  background: color-mix(in srgb, var(--selected) 52%, var(--panel));
}

.bp-mod-name {
  font-weight: 600;
  font-size: 9.5px;
}

.bp-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 9px;
  white-space: nowrap;
}

.bp-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--r-pill);
  flex: none;
}

.bp-dot.is-live {
  background: var(--success);
}

.bp-dot.is-idle {
  background: var(--muted);
}

.bp-canvas-stage {
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--sidebar) 72%, var(--app));
}

.bp-card-mockup {
  width: 100%;
  max-width: 310px;
  padding: 7px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background: var(--panel);
  box-shadow: var(--panel-shadow);
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.bp-card-mock-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding-bottom: 4px;
  border-bottom: var(--border-w) solid var(--panel-border);
  font-size: 10.5px;
}

.bp-card-mock-body {
  display: grid;
  grid-template-columns: 1.05fr 6px 1fr;
  gap: 4px;
  align-items: stretch;
  min-height: 118px;
}

.bp-mock-slot {
  position: relative;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: color-mix(in srgb, var(--sidebar) 46%, var(--panel));
  padding: 4px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  overflow: hidden;
}

.bp-slot-tract {
  align-items: center;
}

.bp-tract-svg {
  width: 100%;
  max-height: 92px;
  display: block;
}

.bp-slot-hint {
  margin-top: 2px;
  padding: 1px 4px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--panel) 84%, transparent);
  color: var(--muted);
  font-size: 8.5px;
  text-align: center;
}

.bp-split-gutter {
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--accent) 18%, transparent);
}

.bp-gutter-grip {
  width: 2px;
  height: 22px;
  border-radius: var(--r-pill);
  background: var(--accent);
}

.bp-mock-right-col {
  display: grid;
  grid-template-rows: 1.2fr 0.8fr;
  gap: 4px;
}

.bp-slot-hf {
  justify-content: flex-start;
  gap: 2px;
}

.bp-slot-mini-title {
  font-size: 8.5px;
  color: var(--muted);
  font-weight: 600;
}

.bp-hf-svg {
  width: 100%;
  height: auto;
  display: block;
}

.bp-slot-empty {
  border-style: dashed;
  border-color: color-mix(in srgb, var(--accent) 44%, var(--ctrl-border));
  background: color-mix(in srgb, var(--selected) 24%, transparent);
  color: var(--muted);
  flex-direction: row;
  align-items: center;
  gap: 3px;
  font-size: 9px;
}

.bp-prog-wrap {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 80px;
}

.bp-prog-track {
  position: relative;
  flex: 1;
  height: 5px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--muted) 24%, var(--app));
}

.bp-prog-fill {
  height: 100%;
  border-radius: var(--r-pill);
  background: var(--accent);
}

.bp-w-42 {
  width: 42%;
}

.bp-w-52 {
  width: 52%;
}

.bp-w-60 {
  width: 60%;
}

.bp-prog-thumb {
  position: absolute;
  top: 50%;
  width: 9px;
  height: 9px;
  border-radius: var(--r-pill);
  border: 1.5px solid var(--accent);
  background: var(--panel);
  transform: translate(-50%, -50%);
}

.bp-pos-42 {
  left: 42%;
}

.bp-time-txt {
  font-size: 9px;
  white-space: nowrap;
}

.bp-field-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 9.5px;
}

.bp-mini-slider {
  height: 5px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--muted) 22%, var(--app));
  overflow: hidden;
}

.bp-mini-slider-fill {
  display: block;
  height: 100%;
  border-radius: var(--r-pill);
  background: var(--accent);
}

/* ======================== 3. Arranger Layout ======================== */
.bp-arranger-grid {
  display: grid;
  grid-template-columns: 31fr 69fr;
  gap: 8px;
  min-height: 238px;
}

.bp-track-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.bp-track-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
}

.bp-track-item.is-selected {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--selected) 68%, var(--panel));
}

.bp-track-bar {
  width: 3px;
  height: 14px;
  border-radius: var(--r-pill);
  flex: none;
}

.bp-track-bar.is-accent {
  background: var(--accent);
}

.bp-track-bar.is-teal {
  background: var(--teal);
}

.bp-track-name {
  flex: 1;
  font-weight: 600;
  font-size: 9.5px;
}

.bp-ms-group {
  display: inline-flex;
  gap: 3px;
}

.bp-ms {
  padding: 0 4px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--panel);
  color: var(--muted);
  font-size: 8.5px;
  font-weight: 600;
}

.bp-ms.is-on {
  border-color: var(--warning);
  background: color-mix(in srgb, var(--warning) 20%, var(--panel));
  color: var(--warning);
}

.bp-lyric-box,
.bp-score-box {
  padding: 5px 6px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  box-shadow: var(--ctrl-inset);
  font-size: 10px;
}

.bp-score-box {
  color: var(--accent);
  font-size: 9.5px;
}

.bp-roll-body {
  flex: 1;
  display: grid;
  grid-template-columns: 74px 1fr;
  gap: 6px;
  min-height: 152px;
}

.bp-piano-col {
  padding: 5px;
  gap: 4px;
}

.bp-piano-modes {
  font-size: 8px;
  color: var(--muted);
  text-align: center;
  white-space: nowrap;
}

.bp-piano-keys {
  flex: 1;
  display: flex;
  flex-direction: column;
  border-radius: var(--r-ctrl);
  overflow: hidden;
  border: var(--border-w) solid var(--ctrl-border);
}

.bp-pkey {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding-right: 4px;
  font-size: 7.5px;
}

.bp-pkey.is-white {
  background: var(--piano-white-base);
  color: var(--piano-white-fg);
  border-bottom: var(--border-w) solid color-mix(in srgb, var(--panel-border) 80%, transparent);
}

.bp-pkey.is-black {
  position: relative;
  background: linear-gradient(90deg, var(--piano-black-top) 0%, var(--piano-black-top) 62%, var(--piano-white-base) 62%);
  color: var(--piano-white-fg);
  border-bottom: var(--border-w) solid color-mix(in srgb, var(--panel-border) 60%, transparent);
}

.bp-roll-right {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.bp-strips-panel {
  gap: 3px;
}

.bp-word-strip {
  display: grid;
  grid-template-columns: repeat(5, 1fr) auto;
  gap: 3px;
  align-items: center;
}

.bp-word-cell {
  padding: 2px 4px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  text-align: center;
  font-weight: 600;
  font-size: 9.5px;
}

.bp-word-cell.is-hi {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--selected) 82%, var(--panel));
  color: var(--accent);
}

.bp-word-note {
  font-size: 8.5px;
  color: var(--teal);
  font-weight: 600;
  white-space: nowrap;
}

.bp-ipa-strip {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 3px;
  font-size: 9px;
  color: var(--muted);
  text-align: center;
}

.bp-ipa-strip > span {
  padding: 1px 3px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--sidebar) 76%, var(--panel));
}

.bp-notes-grid {
  position: relative;
  flex: 1;
  min-height: 102px;
  padding: 0;
  overflow: hidden;
  background:
    repeating-linear-gradient(
      to bottom,
      color-mix(in srgb, var(--sidebar) 46%, var(--panel)) 0 14px,
      var(--panel) 14px 28px
    ),
    repeating-linear-gradient(
      to right,
      transparent 0 24%,
      color-mix(in srgb, var(--panel-border) 55%, transparent) 24% calc(24% + 1px)
    );
}

.bp-note-bar {
  position: absolute;
  height: 15px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--accent) 82%, var(--panel));
  color: var(--on-accent);
  font-size: 9px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding-right: 6px;
  overflow: hidden;
  box-shadow: var(--ctrl-shadow);
}

.bp-note-bar.is-selected {
  background: var(--teal);
  outline: 1.5px solid var(--accent);
}

.bp-note-pre {
  width: 5px;
  height: 100%;
  background: color-mix(in srgb, var(--warning) 75%, var(--panel));
  flex: none;
}

.bp-n1 {
  left: 4%;
  top: 64%;
  width: 17%;
}

.bp-n2 {
  left: 22%;
  top: 44%;
  width: 17%;
}

.bp-n3 {
  left: 41%;
  top: 22%;
  width: 19%;
}

.bp-n4 {
  left: 62%;
  top: 38%;
  width: 15%;
}

.bp-n5 {
  left: 79%;
  top: 15%;
  width: 16%;
}

.bp-notes-overlay {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.bp-inline-slider {
  display: inline-flex;
  width: 44px;
  height: 4px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--muted) 25%, var(--app));
  overflow: hidden;
}

.bp-inline-slider > em {
  display: block;
  height: 100%;
  background: var(--accent);
}

/* ======================== 4. Stage Layout ======================== */
.bp-stage-top {
  display: grid;
  grid-template-columns: 23fr 47fr 30fr;
  gap: 8px;
}

.bp-media-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
}

.bp-media-thumb {
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.bp-media-thumb.is-selected {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--selected) 60%, var(--panel));
}

.bp-thumb-art {
  position: relative;
  height: 36px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--sidebar) 76%, var(--app));
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.bp-thumb-svg {
  width: 100%;
  height: 100%;
}

.bp-thumb-play {
  position: absolute;
  left: 3px;
  bottom: 3px;
  width: 13px;
  height: 13px;
  border-radius: var(--r-pill);
  background: var(--accent);
  color: var(--on-accent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.bp-thumb-cnt {
  position: absolute;
  right: 3px;
  top: 2px;
  padding: 0 3px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--panel) 88%, transparent);
  color: var(--text);
  font-size: 8px;
  font-weight: 700;
}

.bp-thumb-name {
  font-size: 8.5px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.bp-monitor-screen {
  position: relative;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: color-mix(in srgb, var(--sidebar) 70%, var(--app));
  overflow: hidden;
  aspect-ratio: 16 / 9;
  display: flex;
  align-items: center;
  justify-content: center;
}

.bp-monitor-svg {
  width: 100%;
  height: 100%;
  display: block;
}

.bp-karaoke {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 6px;
  text-align: center;
  padding: 2px 6px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--panel) 84%, transparent);
  backdrop-filter: var(--glass-backdrop);
}

.bp-karaoke-main {
  font-size: 9.5px;
  font-weight: 700;
  line-height: 1.25;
}

.bp-karaoke-sub {
  font-size: 8px;
  color: var(--muted);
  line-height: 1.2;
}

.bp-transport {
  letter-spacing: 0.28em;
  font-size: 9.5px;
  color: var(--text);
}

.bp-prop-stack {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.bp-timeline-dock {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.bp-tracks-dock {
  position: relative;
  padding: 6px 8px;
  gap: 5px;
}

.bp-ruler {
  display: grid;
  grid-template-columns: 78px 1fr;
  align-items: center;
  gap: 6px;
  padding-bottom: 3px;
  border-bottom: var(--border-w) solid var(--panel-border);
}

.bp-ruler-label {
  font-size: 8.5px;
}

.bp-ruler-ticks {
  display: grid;
  grid-template-columns: repeat(9, 1fr);
  align-items: end;
  height: 12px;
}

.bp-beat-tick {
  position: relative;
  height: 6px;
  border-left: 1.5px solid color-mix(in srgb, var(--warning) 62%, transparent);
}

.bp-beat-tick.is-bar {
  height: 11px;
  border-left-color: var(--warning);
}

.bp-beat-tick > i {
  position: absolute;
  left: 3px;
  top: -2px;
  font-style: normal;
  font-family: var(--font-mono);
  font-size: 8px;
  color: var(--muted);
}

.bp-lane-group {
  position: relative;
  padding: 4px 5px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: color-mix(in srgb, var(--sidebar) 44%, var(--panel));
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.bp-lane-row {
  display: grid;
  grid-template-columns: 74px 1fr;
  align-items: center;
  gap: 6px;
  min-height: 18px;
}

.bp-lane-head {
  font-size: 9px;
  font-weight: 600;
  color: var(--muted);
  white-space: nowrap;
}

.bp-audio-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 3px;
}

.bp-ms-mini {
  display: inline-flex;
  gap: 2px;
}

.bp-ms-mini > em {
  font-style: normal;
  padding: 0 3px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--panel);
  font-size: 7.5px;
  color: var(--muted);
}

.bp-ms-mini > em.is-on {
  border-color: var(--warning);
  color: var(--warning);
  font-weight: 700;
}

.bp-lane-track {
  position: relative;
  height: 22px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--app) 76%, var(--sidebar));
  overflow: visible;
}

.bp-clip {
  position: absolute;
  top: 2px;
  bottom: 2px;
  border-radius: var(--r-ctrl);
  padding: 0 5px;
  font-size: 8.5px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  overflow: hidden;
}

.bp-clip.is-violet {
  background: color-mix(in srgb, var(--violet) 22%, var(--panel));
  border: var(--border-w) solid color-mix(in srgb, var(--violet) 55%, var(--ctrl-border));
  color: var(--violet);
}

.bp-clip.is-teal {
  background: color-mix(in srgb, var(--teal) 18%, var(--panel));
  border: var(--border-w) solid color-mix(in srgb, var(--teal) 52%, var(--ctrl-border));
  color: var(--teal);
}

.bp-clip.is-accent {
  background: color-mix(in srgb, var(--selected) 88%, var(--panel));
  border: var(--border-w) solid var(--accent);
  color: var(--accent);
  overflow: visible;
}

.bp-clip.is-muted {
  background: color-mix(in srgb, var(--muted) 16%, var(--panel));
  border: var(--border-w) solid var(--ctrl-border);
  color: var(--muted);
}

.bp-clip.is-audio {
  padding: 0;
  background: color-mix(in srgb, var(--accent) 14%, var(--panel));
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 42%, var(--ctrl-border));
}

.bp-clip.is-bgm {
  padding: 0;
  background: color-mix(in srgb, var(--teal) 12%, var(--panel));
  border: var(--border-w) solid color-mix(in srgb, var(--teal) 40%, var(--ctrl-border));
}

.bp-c-sub1 {
  left: 4%;
  width: 38%;
}

.bp-c-sub2 {
  left: 46%;
  width: 40%;
}

.bp-c-avatar {
  left: 6%;
  width: 78%;
}

.bp-c-tract {
  left: 2%;
  width: 88%;
  justify-content: space-between;
}

.bp-c-bg {
  left: 0;
  width: 96%;
}

.bp-c-a1 {
  left: 4%;
  width: 82%;
}

.bp-c-a3 {
  left: 0;
  width: 94%;
}

.bp-kf-cluster {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 14px;
  padding: 1px 6px;
  border-radius: var(--r-pill);
  border: var(--border-w) solid color-mix(in srgb, var(--warning) 54%, transparent);
  background: color-mix(in srgb, var(--warning) 14%, var(--panel));
}

.bp-kf-line {
  position: absolute;
  left: 10px;
  right: 26px;
  height: 1.5px;
  background: color-mix(in srgb, var(--warning) 70%, transparent);
}

.bp-kf-diamond {
  position: relative;
  width: 7px;
  height: 7px;
  transform: rotate(45deg);
  background: var(--warning);
  border: 1px solid var(--panel);
}

.bp-kf-diamond.is-cur {
  background: var(--accent);
}

.bp-wave-svg {
  width: 100%;
  height: 100%;
  display: block;
}

.bp-global-playhead {
  position: absolute;
  top: 6px;
  bottom: 6px;
  left: 44%;
  width: 1.5px;
  background: var(--danger);
  pointer-events: none;
}

/* ======================== Token-Driven SVG Strokes ======================== */
.svg-grid line {
  stroke: color-mix(in srgb, var(--muted) 22%, transparent);
  stroke-width: 0.8;
  stroke-dasharray: 2 2;
}

.svg-axis-txt text {
  fill: var(--muted);
  font-family: var(--font-mono);
  font-size: 7.5px;
}

.svg-checked-zone {
  fill: color-mix(in srgb, var(--danger) 16%, transparent);
}

.svg-checked-line {
  stroke: var(--danger);
  stroke-width: 1.1;
  stroke-dasharray: 3 2;
}

.svg-curve-accent {
  fill: none;
  stroke: var(--accent);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.svg-curve-teal {
  fill: none;
  stroke: var(--teal);
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.svg-area-teal {
  fill: color-mix(in srgb, var(--teal) 18%, transparent);
}

.svg-knot {
  fill: var(--panel);
  stroke: var(--accent);
  stroke-width: 1.8;
}

.svg-knot.is-end {
  stroke: var(--danger);
}

.svg-dot-teal {
  fill: var(--teal);
}

.svg-tract-wall {
  fill: none;
  stroke: color-mix(in srgb, var(--muted) 56%, transparent);
  stroke-width: 1.4;
  stroke-linecap: round;
}

.svg-palate {
  fill: none;
  stroke: var(--accent);
  stroke-width: 1.8;
  stroke-linecap: round;
}

.svg-tongue-fill {
  fill: var(--tract-tongue);
  stroke: var(--tract-tongue-stroke);
  stroke-width: 1.5;
  stroke-linejoin: round;
}

.svg-f0-warn {
  fill: none;
  stroke: var(--warning);
  stroke-width: 2.2;
  stroke-linecap: round;
}

.svg-playhead {
  stroke: var(--danger);
  stroke-width: 1.4;
}

.svg-playhead-cap {
  fill: var(--danger);
}

.svg-safe-frame {
  fill: none;
  stroke: color-mix(in srgb, var(--accent) 45%, transparent);
  stroke-width: 1;
  stroke-dasharray: 4 3;
}

.svg-persp-grid line {
  stroke: color-mix(in srgb, var(--muted) 26%, transparent);
  stroke-width: 0.9;
}

.svg-bbox {
  fill: color-mix(in srgb, var(--accent) 8%, transparent);
  stroke: var(--accent);
  stroke-width: 1.2;
  stroke-dasharray: 3 2;
}

.svg-handle {
  fill: var(--panel);
  stroke: var(--accent);
  stroke-width: 1.2;
}

.svg-wave-accent {
  fill: none;
  stroke: var(--accent);
  stroke-width: 1.2;
}

.svg-wave-teal {
  fill: none;
  stroke: var(--teal);
  stroke-width: 1.1;
  opacity: 0.85;
}

.svg-env-line {
  fill: none;
  stroke: var(--warning);
  stroke-width: 1.5;
}

.svg-env-dot {
  fill: var(--panel);
  stroke: var(--warning);
  stroke-width: 1.3;
}

@media (max-width: 960px) {
  .bp-dialect-grid,
  .bp-card-grid,
  .bp-arranger-grid,
  .bp-stage-top {
    grid-template-columns: 1fr;
  }
}
</style>
