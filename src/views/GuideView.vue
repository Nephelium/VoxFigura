<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { APP_BRAND_NAME } from '@/data/app-branding';
import {
  ALL_GUIDE_MODULES,
  GUIDE_OVERVIEW_GOALS,
  GUIDE_SHARED_APPENDICES,
  SHORTCUT_GROUPS,
  VOQS_14_LIST,
} from '@/data/guide-content';
import {
  clearAllGuideDemoCache,
  getGuideDemoCacheStats,
  guideDemoCacheTick,
} from '@/data/guide-demo-cache';
import { parseShortcutTokens } from '@/data/shortcut-format';
import { selectWorkbenchNav, WORKBENCH_NAV_ITEMS } from '@/data/workbench-nav';
import { pendingSynthesisText } from '@/data/workspace-transfer';
import { openCardStudio } from '@/components/phonetic-card/session';
import { copyTextToClipboard } from '@/components/common/clipboard';
import { useWorkbenchStore } from '@/stores/workbench';
import { ensureNamespace, useI18n } from '@/i18n';
import IconSvg from '@/components/common/IconSvg.vue';
import GuideAudioPlayground from '@/components/guide/GuideAudioPlayground.vue';
import GuideModuleArticle from '@/components/guide/GuideModuleArticle.vue';
import type { GuideAudioSampleGroup, GuideOverviewGoalCard } from '@/data/guide-types';

const store = useWorkbenchStore();
const { t, locale } = useI18n();
const OVERVIEW_ID = 'guideOverview';

const activeSectionId = ref<string>(OVERVIEW_ID);
const navQuery = ref('');
const activeShortcutFilter = ref<number>(-1);
const guideScrollRef = ref<HTMLElement | null>(null);
const cacheStats = ref<{ count: number; totalBytes: number; cachedIds: string[] }>({
  count: 0,
  totalBytes: 0,
  cachedIds: [],
});
const clearingCache = ref(false);

const voqsQuickAudio = computed<GuideAudioSampleGroup>(() => ({
  id: 'appendix-voqs-listen',
  title: t('gui.vw.voqsT'),
  subtitle: t('gui.vw.voqsSub'),
  allowAlternate: true,
  clips: [
    {
      id: 'app-creaky',
      label: t('gui.vw.voqs0L'),
      src: 'prewarm/creaky_vs_breathy.mp3',
      startSec: 0,
      endSec: 0.52,
      note: t('gui.vw.voqs0N'),
    },
    {
      id: 'app-modal',
      label: t('gui.vw.voqs1L'),
      src: 'prewarm/creaky_vs_breathy.mp3',
      startSec: 0.52,
      endSec: 1.02,
      note: t('gui.vw.voqs1N'),
    },
    {
      id: 'app-breathy',
      label: t('gui.vw.voqs2L'),
      src: 'prewarm/creaky_vs_breathy.mp3',
      startSec: 1.02,
      endSec: 1.5,
      note: t('gui.vw.voqs2N'),
    },
  ],
}));

interface SectionEntry {
  id: string;
  label: string;
  icon: string;
}

const orderedSections = computed<SectionEntry[]>(() => [
  { id: OVERVIEW_ID, label: t('gui.vw.ovNav'), icon: 'compass' },
  ...ALL_GUIDE_MODULES.map((m) => ({ id: m.sectionAnchor, label: m.navTitle, icon: m.icon })),
  ...GUIDE_SHARED_APPENDICES.map((a) => ({ id: a.id, label: a.nav, icon: a.icon })),
]);

const normalizedQuery = computed(() => navQuery.value.trim().toLowerCase());

const filteredModules = computed(() => {
  const q = normalizedQuery.value;
  if (!q) return ALL_GUIDE_MODULES;
  return ALL_GUIDE_MODULES.filter((m) => {
    const hay = `${m.navTitle} ${m.title} ${m.tagline} ${m.summary} ${m.goals.map((g) => g.goal).join(' ')}`.toLowerCase();
    return hay.includes(q);
  });
});

const filteredAppendices = computed(() => {
  const q = normalizedQuery.value;
  if (!q) return GUIDE_SHARED_APPENDICES;
  return GUIDE_SHARED_APPENDICES.filter((a) => {
    const hay = `${a.nav} ${a.title} ${a.lead} ${a.cards.map((c) => c.head).join(' ')}`.toLowerCase();
    return hay.includes(q);
  });
});

const activeModule = computed(() =>
  ALL_GUIDE_MODULES.find((m) => m.sectionAnchor === activeSectionId.value) ?? null,
);

const activeAppendix = computed(() =>
  GUIDE_SHARED_APPENDICES.find((a) => a.id === activeSectionId.value) ?? null,
);

const currentOrderIdx = computed(() =>
  orderedSections.value.findIndex((s) => s.id === activeSectionId.value),
);

const prevSection = computed(() =>
  currentOrderIdx.value > 0 ? orderedSections.value[currentOrderIdx.value - 1] : null,
);

const nextSection = computed(() =>
  currentOrderIdx.value >= 0 && currentOrderIdx.value < orderedSections.value.length - 1
    ? orderedSections.value[currentOrderIdx.value + 1]
    : null,
);

const shortcutCategories = computed(() => [
  { idx: -1, label: t('gui.vw.all') },
  ...SHORTCUT_GROUPS.map((g, idx) => ({ idx, label: g.title })),
]);

const visibleShortcutGroups = computed(() => {
  if (activeShortcutFilter.value < 0) return SHORTCUT_GROUPS;
  const hit = SHORTCUT_GROUPS[activeShortcutFilter.value];
  return hit ? [hit] : SHORTCUT_GROUPS;
});

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function refreshCacheStats(): Promise<void> {
  cacheStats.value = await getGuideDemoCacheStats();
}

async function onClearAllCache(): Promise<void> {
  clearingCache.value = true;
  try {
    await clearAllGuideDemoCache();
    await refreshCacheStats();
    store.pushToast(t('gui.vw.toastCache'), 'info', 2000);
  } finally {
    clearingCache.value = false;
  }
}

function selectSection(id: string): void {
  activeSectionId.value = id;
  guideScrollRef.value?.scrollTo({ top: 0, behavior: 'smooth' });
}

function openGoalWorkspace(card: GuideOverviewGoalCard): void {
  store.closeOverlay();
  if (card.openCardStudio || card.moduleId === 'card') {
    openCardStudio();
    return;
  }
  const nav = WORKBENCH_NAV_ITEMS.find((item) => item.id === card.moduleId);
  if (nav) selectWorkbenchNav(store, nav);
}

async function copySnippet(text: string): Promise<void> {
  await copyTextToClipboard(text);
  store.pushToast(t('gui.vw.toastCopy'), 'success', 1600);
}

function tryTextInMain(text: string): void {
  store.closeOverlay();
  const nav = WORKBENCH_NAV_ITEMS.find((item) => item.id === 'main');
  if (nav) selectWorkbenchNav(store, nav);
  pendingSynthesisText.value = { text, autoCompile: true };
  store.pushToast(t('gui.vw.toastFill'), 'info', 2200);
}

function consumeTargetAnchor(): void {
  const target = store.guideTargetSection.value;
  if (!target) return;
  store.guideTargetSection.value = null;
  if (orderedSections.value.some((s) => s.id === target)) {
    activeSectionId.value = target;
    guideScrollRef.value?.scrollTo({ top: 0, behavior: 'auto' });
  }
}

watch(guideDemoCacheTick, () => {
  void refreshCacheStats();
});

watch(
  () => store.guideTargetSection.value,
  () => consumeTargetAnchor(),
);

watch(locale, (loc) => {
  void ensureNamespace('prose', loc);
});

onMounted(() => {
  void ensureNamespace('prose', locale.value);
  void refreshCacheStats();
  consumeTargetAnchor();
});
</script>

<template>
  <div class="settings-view guide-shell guide-reading-scope">
    <!-- Left Navigation Rail -->
    <aside class="set-nav">
      <button type="button" class="btn primary guide-back" @click="store.closeOverlay()">
        <IconSvg name="arrow-left" :size="14" />
        <span>{{ t('gui.vw.back') }}</span>
      </button>

      <div class="guide-search-wrap">
        <IconSvg name="search" :size="13" />
        <input
          v-model="navQuery"
          type="text"
          class="inp guide-search-inp"
          :placeholder="t('gui.vw.searchPh')"
          :aria-label="t('gui.vw.searchAria')"
        />
        <button
          v-if="navQuery"
          type="button"
          class="btn xs icon-only"
          :aria-label="t('gui.vw.clearSearch')"
          @click="navQuery = ''"
        >
          <IconSvg name="close" :size="11" />
        </button>
      </div>

      <div class="guide-nav-caption">{{ t('gui.vw.capStart') }}</div>
      <button
        type="button"
        class="btn guide-nav-item"
        :class="{ active: activeSectionId === OVERVIEW_ID }"
        @click="selectSection(OVERVIEW_ID)"
      >
        <IconSvg name="compass" :size="14" />
        <span>{{ t('gui.vw.navStart') }}</span>
      </button>

      <div class="guide-nav-caption">{{ t('gui.vw.capMods', { count: filteredModules.length }) }}</div>
      <button
        v-for="(mod, idx) in filteredModules"
        :key="mod.id"
        type="button"
        class="btn guide-nav-item"
        :class="{ active: activeSectionId === mod.sectionAnchor }"
        @click="selectSection(mod.sectionAnchor)"
      >
        <IconSvg :name="mod.icon" :size="14" />
        <span>{{ idx + 1 }}. {{ mod.navTitle }}</span>
      </button>

      <div class="guide-nav-caption">{{ t('gui.vw.capApp') }}</div>
      <button
        v-for="sec in filteredAppendices"
        :key="sec.id"
        type="button"
        class="btn guide-nav-item"
        :class="{ active: activeSectionId === sec.id }"
        @click="selectSection(sec.id)"
      >
        <IconSvg :name="sec.icon" :size="14" />
        <span>{{ sec.nav }}</span>
      </button>

      <div class="guide-nav-footer">
        <div v-if="cacheStats.count > 0" class="guide-cache-mini">
          <span class="mono muted">{{ t('gui.vw.cacheStat', { count: cacheStats.count, size: formatBytes(cacheStats.totalBytes) }) }}</span>
          <button type="button" class="btn xs" :disabled="clearingCache" @click="onClearAllCache">{{ t('gui.vw.clearCache') }}</button>
        </div>
        <button type="button" class="btn sm" style="width: 100%" @click="store.openOverlay('settings', 'engine')">
          <IconSvg name="sliders" :size="14" />
          <span>{{ t('gui.vw.btnEngine') }}</span>
        </button>
        <button type="button" class="btn sm" style="width: 100%" @click="store.openOverlay('model-report')">
          <IconSvg name="cpu" :size="14" />
          <span>{{ t('gui.vw.btnReport') }}</span>
        </button>
      </div>
    </aside>

    <!-- Right Focused Single-Chapter Pane -->
    <section ref="guideScrollRef" class="set-content">
      <div class="set-full-pane guide-pane">
        <!-- View 1: Quick-Start Goal Map -->
        <article v-if="activeSectionId === OVERVIEW_ID" class="panel guide-chapter">
          <header class="p-head guide-chapter-head">
            <div class="guide-head-left">
              <span class="guide-icon-badge" aria-hidden="true">
                <IconSvg name="compass" :size="16" />
              </span>
              <div class="guide-head-text">
                <strong>{{ t('gui.vw.ovTitle', { brand: APP_BRAND_NAME }) }}</strong>
                <span class="muted guide-head-sub">{{ t('gui.vw.ovSub') }}</span>
              </div>
            </div>
            <span class="tree-tag">{{ t('gui.vw.tagInteractive') }}</span>
          </header>

          <div class="p-body guide-chapter-body">
            <p class="guide-lead selectable">
              {{ t('gui.vw.ovLead') }}
            </p>

            <div class="guide-goal-grid">
              <div v-for="card in GUIDE_OVERVIEW_GOALS" :key="card.moduleId" class="editorial-card guide-goal-tile">
                <div class="guide-tile-top">
                  <IconSvg :name="card.icon" :size="16" />
                  <strong>{{ card.moduleLabel }}</strong>
                </div>
                <p class="guide-tile-goal">{{ card.goal }}</p>
                <span class="muted guide-tile-ex">{{ card.example }}</span>
                <div class="guide-tile-actions">
                  <button type="button" class="btn xs primary" @click="selectSection(card.anchor)">
                    <IconSvg name="book" :size="12" />
                    <span>{{ t('gui.vw.btnHow') }}</span>
                  </button>
                  <button type="button" class="btn xs" @click="openGoalWorkspace(card)">
                    <IconSvg name="arrow-right" :size="12" />
                    <span>{{ t('gui.vw.btnOpen') }}</span>
                  </button>
                </div>
              </div>
            </div>

            <!-- Interactive 3-Stage Dataflow Strip (Theme-Responsive HTML/CSS) -->
            <section class="guide-flow-box">
              <div class="param-sec-title">
                <span>{{ t('gui.vw.flowT') }}</span>
                <span class="muted">{{ t('gui.vw.flowSub') }}</span>
              </div>
              <div class="guide-flow-stages">
                <div class="guide-stage-col">
                  <span class="tree-tag">{{ t('gui.vw.st1') }}</span>
                  <button type="button" class="btn guide-flow-node" @click="selectSection('mod-main')">
                    <IconSvg name="waveform" :size="14" />
                    <span>{{ t('gui.vw.st1n1') }}</span>
                  </button>
                  <button type="button" class="btn guide-flow-node" @click="selectSection('mod-m27')">
                    <IconSvg name="reconstruct" :size="14" />
                    <span>{{ t('gui.vw.st1n2') }}</span>
                  </button>
                  <button type="button" class="btn guide-flow-node" @click="selectSection('mod-ipa')">
                    <IconSvg name="ipa" :size="14" />
                    <span>{{ t('gui.vw.st1n3') }}</span>
                  </button>
                  <button type="button" class="btn guide-flow-node" @click="selectSection('mod-dialect')">
                    <IconSvg name="dialect" :size="14" />
                    <span>{{ t('gui.vw.st1n4') }}</span>
                  </button>
                </div>
                <div class="guide-flow-arrow" aria-hidden="true">→</div>
                <div class="guide-stage-col">
                  <span class="tree-tag">{{ t('gui.vw.st2') }}</span>
                  <button type="button" class="btn guide-flow-node" @click="selectSection('mod-mixer')">
                    <IconSvg name="sliders" :size="14" />
                    <span>{{ t('gui.vw.st2n1') }}</span>
                  </button>
                  <button type="button" class="btn guide-flow-node" @click="selectSection('mod-continuum')">
                    <IconSvg name="grid" :size="14" />
                    <span>{{ t('gui.vw.st2n2') }}</span>
                  </button>
                  <button type="button" class="btn guide-flow-node" @click="selectSection('mod-arranger')">
                    <IconSvg name="piano" :size="14" />
                    <span>{{ t('gui.vw.st2n3') }}</span>
                  </button>
                </div>
                <div class="guide-flow-arrow" aria-hidden="true">→</div>
                <div class="guide-stage-col">
                  <span class="tree-tag">{{ t('gui.vw.st3') }}</span>
                  <button type="button" class="btn guide-flow-node" @click="selectSection('mod-stage')">
                    <IconSvg name="stage" :size="14" />
                    <span>{{ t('gui.vw.st3n1') }}</span>
                  </button>
                  <button type="button" class="btn guide-flow-node" @click="selectSection('mod-card')">
                    <IconSvg name="layout" :size="14" />
                    <span>{{ t('gui.vw.st3n2') }}</span>
                  </button>
                  <button type="button" class="btn guide-flow-node" @click="selectSection('guideRedlines')">
                    <IconSvg name="download" :size="14" />
                    <span>{{ t('gui.vw.st3n3') }}</span>
                  </button>
                </div>
              </div>
            </section>
          </div>
        </article>

        <!-- View 2: Focused Single Module Article -->
        <GuideModuleArticle v-else-if="activeModule" :module="activeModule" />

        <!-- View 3: Shared Cross-Module Appendix -->
        <article v-else-if="activeAppendix" :id="activeAppendix.id" class="panel guide-chapter">
          <header class="p-head guide-chapter-head">
            <div class="guide-head-left">
              <span class="guide-icon-badge" aria-hidden="true">
                <IconSvg :name="activeAppendix.icon" :size="16" />
              </span>
              <div class="guide-head-text">
                <strong>{{ activeAppendix.title }}</strong>
                <span class="muted guide-head-sub">{{ t('gui.vw.appSub') }}</span>
              </div>
            </div>
            <span class="tree-tag">{{ t('gui.vw.appTag') }}</span>
          </header>

          <div class="p-body guide-chapter-body">
            <p class="guide-lead selectable">{{ activeAppendix.lead }}</p>

            <!-- Summary Cards -->
            <div class="guide-points">
              <div v-for="(item, idx) in activeAppendix.cards" :key="idx" class="editorial-card guide-point-card selectable">
                <div class="guide-point-head">
                  <span class="mono guide-idx">{{ String(idx + 1).padStart(2, '0') }}</span>
                  <strong>{{ item.head }}</strong>
                  <span v-if="item.tag" class="tree-tag">{{ item.tag }}</span>
                </div>
                <p>{{ item.body }}</p>
              </div>
            </div>

            <!-- Copyable & Tryable Syntax Examples -->
            <section v-if="activeAppendix.examples?.length" class="guide-ex-section selectable">
              <div class="param-sec-title">
                <span>{{ t('gui.vw.exT') }}</span>
                <span class="muted">{{ t('gui.vw.exSub') }}</span>
              </div>
              <div class="guide-ex-grid">
                <div v-for="ex in activeAppendix.examples" :key="ex.title" class="editorial-card guide-ex-card">
                  <div class="guide-ex-top">
                    <strong>{{ ex.title }}</strong>
                    <div class="guide-ex-btns">
                      <button type="button" class="btn xs" @click="copySnippet(ex.code)">
                        <IconSvg name="copy" :size="11" />
                        <span>{{ t('gui.vw.copy') }}</span>
                      </button>
                      <button
                        v-if="ex.tryText"
                        type="button"
                        class="btn xs primary"
                        @click="tryTextInMain(ex.tryText)"
                      >
                        <IconSvg name="play" :size="11" />
                        <span>{{ t('gui.vw.trySynth') }}</span>
                      </button>
                    </div>
                  </div>
                  <code class="mono guide-code">{{ ex.code }}</code>
                  <p class="muted guide-ex-desc">{{ ex.explain }}</p>
                </div>
              </div>
            </section>

            <!-- Zero-Wait VoQS Audio Preview + 14 Plain-Language Voice Quality Cards -->
            <template v-if="activeAppendix.showVoqsCards">
              <GuideAudioPlayground :group="voqsQuickAudio" />
              <div class="voqs-grid-box selectable">
                <div class="param-sec-title">
                  <span>{{ t('gui.vw.voqsGridT') }}</span>
                  <span class="muted">{{ t('gui.vw.voqsGridSub') }}</span>
                </div>
                <div class="voqs-badge-grid">
                  <button
                    v-for="v in VOQS_14_LIST"
                    :key="v.sym"
                    type="button"
                    class="btn voqs-chip-card"
                    :title="t('gui.vw.voqsCopyTitle', { example: v.example })"
                    @click="copySnippet(v.example)"
                  >
                    <span class="ipa voqs-sym">{{ v.sym }}</span>
                    <span class="voqs-meta">
                      <strong>{{ v.name }}</strong>
                      <span class="voqs-feel">{{ v.feeling }}</span>
                      <code class="mono voqs-ex">{{ v.example }}</code>
                    </span>
                  </button>
                </div>
              </div>
            </template>

            <!-- Compact Tables (e.g. Export Format Quick Reference) -->
            <div v-for="tbl in activeAppendix.tables" :key="tbl.caption" class="guide-table-wrap selectable">
              <div class="param-sec-title">
                <span>{{ tbl.caption }}</span>
                <span class="muted">{{ tbl.tag }}</span>
              </div>
              <table class="mini-tbl guide-tbl">
                <thead>
                  <tr>
                    <th v-for="h in tbl.headers" :key="h">{{ h }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(row, rIdx) in tbl.rows" :key="rIdx">
                    <td v-for="(cell, cIdx) in row" :key="cIdx" :class="{ 'guide-cell-body': cIdx >= 2 }">
                      <strong v-if="cIdx === 0">{{ cell }}</strong>
                      <span v-else>{{ cell }}</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <!-- Filterable Global Shortcuts -->
            <section v-if="activeAppendix.showShortcutFilter" class="guide-sc-section selectable">
              <div class="param-sec-title">
                <span>{{ t('gui.vw.scT') }}</span>
                <span class="muted">{{ t('gui.vw.scSub') }}</span>
              </div>
              <div class="guide-sc-filters">
                <button
                  v-for="cat in shortcutCategories"
                  :key="cat.idx"
                  type="button"
                  class="btn xs"
                  :class="{ active: activeShortcutFilter === cat.idx }"
                  @click="activeShortcutFilter = cat.idx"
                >{{ cat.label }}</button>
              </div>
              <div class="guide-shortcuts-grid">
                <div v-for="grp in visibleShortcutGroups" :key="grp.title" class="editorial-card guide-sc-card">
                  <strong>{{ grp.title }}</strong>
                  <div v-for="row in grp.rows" :key="row[0]" class="guide-sc-row">
                    <span class="guide-sc-desc">{{ row[0] }}</span>
                    <span class="guide-sc-keys">
                      <template v-for="(tok, tIdx) in parseShortcutTokens(row[1])" :key="tIdx">
                        <kbd v-if="tok.kind === 'key'" class="mono guide-kbd">{{ tok.text }}</kbd>
                        <span v-else class="guide-sc-sep" aria-hidden="true">{{ tok.text }}</span>
                      </template>
                    </span>
                  </div>
                </div>
              </div>
            </section>

            <!-- Action Buttons -->
            <div v-if="activeAppendix.actionButtons?.length" class="guide-action-row">
              <button
                v-for="btn in activeAppendix.actionButtons"
                :key="btn.label"
                type="button"
                class="btn sm"
                :class="{ primary: btn.primary }"
                @click="store.openOverlay(btn.overlay, btn.settingsTab)"
              >
                <IconSvg :name="btn.icon" :size="13" />
                <span>{{ btn.label }}</span>
              </button>
            </div>
          </div>
        </article>

        <!-- Chapter Prev / Next Footer -->
        <nav class="guide-pager" :aria-label="t('gui.vw.pagerAria')">
          <button v-if="prevSection" type="button" class="btn sm" @click="selectSection(prevSection.id)">
            <IconSvg name="arrow-left" :size="13" />
            <span>{{ t('gui.vw.prevCh', { label: prevSection.label }) }}</span>
          </button>
          <span v-else />
          <button v-if="nextSection" type="button" class="btn sm primary" @click="selectSection(nextSection.id)">
            <span>{{ t('gui.vw.nextCh', { label: nextSection.label }) }}</span>
            <IconSvg name="arrow-right" :size="13" />
          </button>
        </nav>
      </div>
    </section>
  </div>
</template>

<style scoped>
.guide-shell {
  --guide-fs-title: 1.14rem;
  --guide-fs-lead: 1.04rem;
  --guide-fs-subhead: 1.02rem;
  --guide-fs-body: 0.98rem;
  --guide-fs-text: 0.93rem;
  --guide-fs-code: 0.88rem;
  --guide-fs-meta: 0.84rem;
  --guide-fs-nav: 0.92rem;
  --guide-ink-body: color-mix(in srgb, var(--text) 88%, var(--muted));
  grid-template-columns: 252px minmax(0, 1fr);
}

.guide-back {
  margin-bottom: 6px;
  justify-content: flex-start;
  min-height: 30px;
  font-size: var(--guide-fs-nav);
}

.guide-search-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 6px 4px;
  color: var(--muted);
}

.guide-search-inp {
  flex: 1;
  min-width: 0;
  height: 28px;
  font-size: var(--guide-fs-meta);
}

.guide-nav-caption {
  font-size: var(--guide-fs-meta);
  font-weight: 700;
  color: var(--muted);
  padding: 8px 8px 3px;
}

.guide-nav-item {
  justify-content: flex-start;
  gap: 8px;
  min-height: 30px;
  padding: 4px 9px;
  text-align: left;
  font-size: var(--guide-fs-nav);
  line-height: 1.35;
}

.set-nav .guide-nav-item:not(.active) {
  background: transparent;
  border-color: transparent;
  box-shadow: none;
}

.guide-nav-footer {
  margin-top: auto;
  padding-top: 10px;
  border-top: var(--border-w) solid var(--panel-border);
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.guide-cache-mini {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: var(--guide-fs-meta);
  padding: 2px 2px 4px;
}

.guide-pane {
  max-width: 1320px;
  margin: 0 auto;
  padding-bottom: 32px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.panel.guide-chapter > .p-head.guide-chapter-head {
  height: auto;
  min-height: 62px;
  padding: 14px 18px;
  gap: 12px 16px;
  align-items: center;
  flex-wrap: wrap;
}

.guide-head-left {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  flex: 1 1 320px;
  min-width: 0;
}

.guide-icon-badge {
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

.guide-head-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.guide-head-text strong {
  font-size: var(--guide-fs-title);
  line-height: 1.35;
}

.guide-head-sub {
  font-size: var(--guide-fs-meta);
  line-height: 1.45;
  white-space: normal;
}

.guide-chapter-body {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.guide-lead {
  margin: 0;
  font-size: var(--guide-fs-lead);
  line-height: 1.72;
  color: var(--text);
}

.guide-goal-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
  gap: 11px;
}

.guide-goal-tile {
  box-shadow: none;
  padding: 13px 15px;
  gap: 7px;
}

.guide-tile-top {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--guide-fs-subhead);
  color: var(--text);
}

.guide-tile-top :deep(.vc-icon) {
  color: var(--accent);
}

.guide-tile-goal {
  margin: 0;
  font-size: var(--guide-fs-body);
  line-height: 1.55;
  color: var(--text);
}

.guide-tile-ex {
  font-size: var(--guide-fs-meta);
  line-height: 1.45;
}

.guide-tile-actions {
  margin-top: auto;
  padding-top: 4px;
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.guide-flow-box {
  padding: 13px 15px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 50%, var(--panel));
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.guide-flow-stages {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto minmax(0, 1fr);
  gap: 10px;
  align-items: center;
}

@media (max-width: 960px) {
  .guide-flow-stages {
    grid-template-columns: minmax(0, 1fr);
  }
  .guide-flow-arrow {
    display: none;
  }
}

.guide-stage-col {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 10px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: var(--panel);
}

.guide-flow-node {
  justify-content: flex-start;
  height: auto;
  min-height: 34px;
  padding: 6px 10px;
  white-space: normal;
  text-align: left;
  font-size: var(--guide-fs-text);
}

.guide-flow-arrow {
  font-size: 1.2rem;
  font-weight: 700;
  color: var(--accent);
  text-align: center;
}

.guide-points {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 11px;
}

.guide-point-card {
  box-shadow: none;
  padding: 13px 15px;
  gap: 7px;
}

.guide-point-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: var(--guide-fs-subhead);
}

.guide-idx {
  font-size: var(--guide-fs-meta);
  padding: 2px 6px;
  border-radius: var(--r-ctrl);
  background: var(--selected);
  color: var(--accent);
  font-weight: 700;
}

.guide-point-card p {
  margin: 0;
  font-size: var(--guide-fs-body);
  line-height: 1.66;
  color: var(--guide-ink-body);
}

.guide-ex-section,
.guide-sc-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.guide-ex-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  gap: 10px;
}

.guide-ex-card {
  box-shadow: none;
  padding: 12px 14px;
  gap: 7px;
}

.guide-ex-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.guide-ex-btns {
  display: flex;
  align-items: center;
  gap: 5px;
}

.guide-ex-desc {
  margin: 0;
  font-size: var(--guide-fs-text);
  line-height: 1.5;
}

.voqs-grid-box {
  padding: 12px 14px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 54%, transparent);
}

.voqs-badge-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(245px, 1fr));
  gap: 8px;
  margin-top: 10px;
}

.voqs-chip-card {
  height: auto;
  padding: 9px 11px;
  justify-content: flex-start;
  align-items: flex-start;
  text-align: left;
  white-space: normal;
  gap: 10px;
}

.voqs-sym {
  font-size: 1.38rem;
  min-width: 30px;
  text-align: center;
  color: var(--accent);
  font-weight: 600;
  line-height: 1.3;
}

.voqs-meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.voqs-feel {
  font-size: var(--guide-fs-meta);
  color: var(--guide-ink-body);
  line-height: 1.42;
}

.voqs-ex {
  font-size: var(--guide-fs-meta);
  color: var(--accent);
}

.guide-table-wrap {
  padding: 12px 14px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 48%, transparent);
  overflow-x: auto;
}

.guide-tbl th,
.guide-tbl td {
  padding: 8px 10px;
  font-size: var(--guide-fs-text);
  line-height: 1.55;
  vertical-align: top;
}

.guide-cell-body {
  color: var(--guide-ink-body);
}

.guide-code {
  padding: 4px 8px;
  border-radius: var(--r-ctrl);
  background: var(--selected);
  color: var(--accent);
  font-size: var(--guide-fs-code);
  white-space: pre-wrap;
  word-break: break-word;
  display: inline-block;
}

.guide-sc-filters {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.guide-shortcuts-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr));
  gap: 11px;
  align-items: start;
}

.guide-sc-card {
  box-shadow: none;
  padding: 12px 14px;
  gap: 7px;
  min-width: 0;
}

.guide-sc-row {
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

.guide-sc-desc {
  flex: 1 1 150px;
  min-width: 0;
  color: var(--guide-ink-body);
}

.guide-sc-keys {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 3px;
  margin-left: auto;
}

.guide-sc-sep {
  color: var(--muted);
  font-family: var(--font-mono);
  font-size: var(--guide-fs-meta);
  padding: 0 2px;
  user-select: none;
}

.guide-kbd {
  padding: 2px 7px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: var(--ctrl-bg);
  color: var(--text);
  font-size: var(--guide-fs-meta);
}

.guide-action-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.guide-pager {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.guide-reading-scope :deep(.p-head) {
  height: auto;
  min-height: 48px;
  font-size: var(--guide-fs-title);
}

.guide-reading-scope :deep(.param-sec-title) {
  font-size: var(--guide-fs-subhead);
  line-height: 1.45;
  color: var(--text);
}

.guide-reading-scope :deep(.tree-tag) {
  font-size: var(--guide-fs-meta);
  padding: 2px 7px;
}
</style>
