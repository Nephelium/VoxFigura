<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { cardOptions } from '@vocalcut/edition';
import {
  tractRecordToArray19,
  useWorkbenchStore,
  type TractParamName,
  type TractPoseExtras,
} from '@/stores/workbench';
import { useOnboardingStore } from '@/stores/onboarding';
import { panelSnapshots } from '@/data/panel-snapshots';
import { m27Session } from '@/components/research/m27-session';
import { resolveVtlPose, vtlPoseKey } from '@/data/vtl-pose-client';
import type { PtbPoseSnapshot } from '@/components/research/ptb-physics-charts';
import CompactSlider from '@/components/common/CompactSlider.vue';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import SplitPane from '@/components/common/SplitPane.vue';
import ModuleGuideButton from '@/components/guide/ModuleGuideButton.vue';
import { triggerDownload } from '@/components/modals/download';
import { publicAssetUrl } from '@/utils/asset-url';
import {
  createOffscreenVtlRenderer,
  parseMetricsFromSnapshot,
  rasterReference,
  type OffscreenVtlRenderer,
} from './card-renderer';
import { samplePair } from './samples';
import * as session from './session';
import CardModuleGallery from './card/CardModuleGallery.vue';
import {
  CARD_MODULE_MAP,
  adaptTreeToAspect,
  buildAutoLayoutTree,
  cloneLayoutTree,
  detectDropZone,
  dockModuleOntoLeaf,
  equalizeLayoutTreeRatios,
  extractRowGrid,
  findLeafSplitContext,
  hasAnyEmptyLeaf,
  insertModuleIntoTree,
  isNestedLayoutTree,
  listTreeModules,
  removeLeafFromTree,
  removeModuleFromTree,
  resizeSplitAtGutter,
  setGridRowColCount,
  setGridRowCount,
  splitLeafInTree,
  stripEmptyLeaves,
  type CardDockZone,
  type CardGutter,
  type CardLayoutNode,
  type CardModuleBox,
  type CardModuleId,
} from './card/layout-tree';
import {
  CARD_COLOR_OPTIONS,
  CARD_SKIN_OPTIONS,
  resolveCardTheme,
  type CardColorPresetId,
  type CardSkinChoice,
} from './card/card-themes';
import {
  composeCardToCanvas,
  type CardDesignOptions,
  type ComposeCardGeometry,
} from './card/card-composer';
import { CARD_FONT_OPTIONS, type CardFontId } from './card/draw-primitives';
import {
  LiveVowelTrailTracker,
  encodeAudioBufferToWavBlob,
  evaluateDynamicCardState,
  hasAnyRealExperimentData,
  listAvailablePlaybackSources,
  resolveAutoPlaybackSource,
  resolvePlaybackAudioBuffer,
  type CardPlaybackSourceId,
} from './card/playback-sources';
import { selectWorkbenchNav, WORKBENCH_NAV_ITEMS } from '@/data/workbench-nav';
import { getCachedVowelRefs, prefetchSpeakerVowelRefs } from './card/vowel-ref-data';
import {
  resolveContinuumCardAsset,
  resolveIpaRichAsset,
  type ResolvedContinuumAsset,
  type ResolvedIpaRichAsset,
} from './card/real-module-assets';
import { prefetchExploreCaseClips } from './card/explore-case-media';
import type { RasterCardImage, SubPaneDirection } from './card/blocks/acoustic-blocks';
import { currentLocale, t } from '@/i18n';

const wb = useWorkbenchStore();
const onboarding = useOnboardingStore();
const isOpen = computed(() => session.cardStudioOpen.value || wb.exportModalWorkspace.value === 'explore');
const hasRealExperimentData = computed(() =>
  hasAnyRealExperimentData(wb, session.cardStudioContextSource.value),
);
const isDemoPreviewOnly = computed(() => !hasRealExperimentData.value);
const { signature } = cardOptions;
const cardTitle = computed(() => t('card.studio.title', { prefix: cardOptions.titlePrefix ?? '' }));

const EXPERIMENT_SHORTCUTS = computed<ReadonlyArray<{ id: 'main' | 'ipa' | 'm27'; label: string; desc: string }>>(() => [
  { id: 'main', label: t('card.demo.shortcut.main.label'), desc: t('card.demo.shortcut.main.desc') },
  { id: 'ipa', label: t('card.demo.shortcut.ipa.label'), desc: t('card.demo.shortcut.ipa.desc') },
  { id: 'm27', label: t('card.demo.shortcut.m27.label'), desc: t('card.demo.shortcut.m27.desc') },
]);

function dismissDemoNotice(): void {
  session.cardDemoNoticeOpen.value = false;
}

function reopenDemoNotice(): void {
  session.cardDemoNoticeOpen.value = true;
}

function navigateToExperiment(targetId: 'main' | 'ipa' | 'm27'): void {
  if (exporting.value) return;
  closeModal();
  const navItem = WORKBENCH_NAV_ITEMS.find((item) => item.id === targetId);
  if (navItem) {
    selectWorkbenchNav(wb, navItem);
  }
}

// Resizable studio sidebars
const galleryWidth = ref(294);
const inspectorWidth = ref(346);
type InspectorTabId = 'layout' | 'style' | 'module';
const inspectorTab = ref<InspectorTabId>('layout');

function closeModal(): void {
  if (exporting.value) return;
  stopRealtimePreview();
  revokeEncodedPreview();
  session.closeCardStudio();
  if (wb.exportModalWorkspace.value === 'explore') {
    wb.closeExportModal();
  }
}

// 1. Canvas Dimensions & Aspect Ratio Management
type RatioPreset = 'auto' | '1080x1080' | '1920x1080' | '1440x1080' | '1080x1440' | '1080x1920' | 'custom';
const ratioPreset = ref<RatioPreset>('auto');
const pendingAspectReflow = ref(false);

const ratioChips = computed<ReadonlyArray<{ id: RatioPreset; label: string }>>(() => [
  { id: 'auto', label: t('card.ratio.auto') },
  { id: '1080x1080', label: t('card.ratio.square') },
  { id: '1920x1080', label: t('card.ratio.wide169') },
  { id: '1440x1080', label: t('card.ratio.wide43') },
  { id: '1080x1440', label: t('card.ratio.tall34') },
  { id: '1080x1920', label: t('card.ratio.tall916') },
]);

function sanitizeDim(val: number, fallback: number, forceEven: boolean): number {
  const clamped = Math.min(3840, Math.max(360, Math.round(Number.isFinite(val) ? val : fallback)));
  return forceEven && clamped % 2 !== 0 ? Math.min(3840, clamped + 1) : clamped;
}

const cardDims = computed<[number, number]>(() => {
  const even = session.exploreCardFormat.value === 'MP4';
  return [
    sanitizeDim(session.exploreCardWidth.value, 1080, even),
    sanitizeDim(session.exploreCardHeight.value, 1080, even),
  ];
});

const currentAspect = computed(() => cardDims.value[0] / Math.max(1, cardDims.value[1]));

function aspectBucket(asp: number): 'portrait' | 'square' | 'wide' {
  return asp < 0.85 ? 'portrait' : asp >= 1.25 ? 'wide' : 'square';
}

function handleAspectChange(prevAsp: number, nextAsp: number): void {
  if (aspectBucket(prevAsp) === aspectBucket(nextAsp)) {
    pendingAspectReflow.value = false;
    return;
  }
  if (userCustomizedModules.value) {
    pendingAspectReflow.value = true;
  } else {
    layoutTree.value = adaptTreeToAspect(layoutTree.value, prevAsp, nextAsp);
    pendingAspectReflow.value = false;
  }
}

function applyAspectReflowNow(): void {
  pushHistorySnapshot('reflow-aspect');
  const mods = listTreeModules(layoutTree.value);
  if (mods.length > 0) {
    layoutTree.value = buildAutoLayoutTree(mods, currentAspect.value, 0);
  }
  pendingAspectReflow.value = false;
}

function selectRatioPreset(preset: RatioPreset): void {
  pushHistorySnapshot('select-ratio');
  const prevAsp = currentAspect.value;
  ratioPreset.value = preset;
  if (preset === 'auto') {
    session.exploreCardAutoRatio.value = true;
    session.exploreCardWidth.value = 1080;
    session.exploreCardHeight.value = 1080;
  } else if (preset !== 'custom') {
    session.exploreCardAutoRatio.value = false;
    const [w, h] = preset.split('x').map(Number);
    if (w && h) {
      session.exploreCardWidth.value = w;
      session.exploreCardHeight.value = h;
    }
  }
  const nextAsp = session.exploreCardWidth.value / Math.max(1, session.exploreCardHeight.value);
  handleAspectChange(prevAsp, nextAsp);
}

function updateCustomDim(axis: 'w' | 'h', rawVal: number): void {
  if (!Number.isFinite(rawVal)) return;
  pushHistorySnapshot('custom-dim');
  const prevAsp = currentAspect.value;
  session.exploreCardAutoRatio.value = false;
  ratioPreset.value = 'custom';
  const clamped = sanitizeDim(rawVal, 1080, session.exploreCardFormat.value === 'MP4');
  if (axis === 'w') session.exploreCardWidth.value = clamped;
  else session.exploreCardHeight.value = clamped;
  const nextAsp = session.exploreCardWidth.value / Math.max(1, session.exploreCardHeight.value);
  handleAspectChange(prevAsp, nextAsp);
}

function swapCardOrientation(): void {
  pushHistorySnapshot('swap-orientation');
  const prevAsp = currentAspect.value;
  session.exploreCardAutoRatio.value = false;
  ratioPreset.value = 'custom';
  const [w, h] = [session.exploreCardWidth.value, session.exploreCardHeight.value];
  session.exploreCardWidth.value = h;
  session.exploreCardHeight.value = w;
  const nextAsp = h / Math.max(1, w);
  handleAspectChange(prevAsp, nextAsp);
}

// 2. Split-Tree Module Selection, Nested Structure Awareness & Context Init
function hasSynthesisData(): boolean {
  const syn = panelSnapshots.synthesis.value;
  const clip = syn?.clip ?? wb.project.value.clips[wb.activeClipId.value];
  return Boolean(syn?.audioBuffer || wb.annotationAudioBuffer.value || clip?.syllable_order.length);
}

function contextToPlaybackSource(ctx: string): CardPlaybackSourceId {
  switch (ctx) {
    case 'explore':
      return 'explore';
    case 'main':
    case 'dialect':
    case 'stage':
      return hasSynthesisData() ? 'synthesis' : 'auto';
    case 'ipa':
      return 'ipa';
    case 'm27':
      return 'reconstruct';
    case 'mixer':
      return 'mixer';
    case 'continuum':
      return 'continuum';
    case 'arranger':
      return 'arranger';
    default:
      return 'auto';
  }
}

function defaultModulesForContext(ctx: string): CardModuleId[] {
  switch (ctx) {
    case 'main':
      return hasSynthesisData()
        ? ['tract-profile', 'synth-timeline', 'vowel-space', 'transfer-fn']
        : ['tract-profile', 'cross-lip', 'transfer-fn', 'vowel-space'];
    case 'ipa':
      return ['ipa-wave-spec', 'ipa-lexicon'];
    case 'm27':
      return ['tract-profile', 'm27-reconstruct', 'artic-metrics'];
    case 'mixer':
    case 'continuum':
      return ['continuum-grid', 'voice-mixer', 'artic-metrics'];
    case 'dialect':
      return ['dialect-sandhi', 'synth-timeline'];
    case 'arranger':
      return ['arranger-roll', 'tract-profile', 'transfer-fn'];
    case 'stage':
      return ['stage-nle', 'tract-profile', 'synth-timeline'];
    default:
      return ['tract-profile', 'cross-lip', 'transfer-fn', 'vowel-space'];
  }
}

const layoutTree = shallowRef<CardLayoutNode | null>(
  buildAutoLayoutTree(['tract-profile', 'cross-lip', 'transfer-fn', 'vowel-space'], 1),
);
const layoutVariant = ref(0);
const selectedLeafId = ref<string | null>(null);
const selectedModuleId = ref<CardModuleId | null>('tract-profile');
const userCustomizedModules = ref(false);

const selectedModuleIds = computed<CardModuleId[]>(() => listTreeModules(layoutTree.value));
const rowGrid = computed(() => extractRowGrid(layoutTree.value));
const isNestedTree = computed(() => isNestedLayoutTree(layoutTree.value));
const hasEmptySlots = computed(() => hasAnyEmptyLeaf(layoutTree.value));
const hasAnySlots = computed(() => Boolean(layoutTree.value));

const hasTractModule = computed(() => selectedModuleIds.value.includes('tract-profile'));
const hasCrossLipModule = computed(() => selectedModuleIds.value.includes('cross-lip'));
const hasContinuumModule = computed(() => selectedModuleIds.value.includes('continuum-grid'));
const hasGlottisModule = computed(() => selectedModuleIds.value.includes('glottis-model'));
const hasSynthModule = computed(() => selectedModuleIds.value.includes('synth-timeline'));
const hasReconModule = computed(() => selectedModuleIds.value.includes('m27-reconstruct'));
const hasVowelModule = computed(() => selectedModuleIds.value.includes('vowel-space'));
const hasAnyModuleOptions = computed(
  () =>
    hasTractModule.value
    || hasSynthModule.value
    || hasCrossLipModule.value
    || hasGlottisModule.value
    || hasReconModule.value
    || hasVowelModule.value
    || hasContinuumModule.value,
);

function findFirstLeaf(node: CardLayoutNode | null): { leafId: string; moduleId: CardModuleId | null } | null {
  if (!node) return null;
  if (node.kind === 'leaf') return { leafId: node.id, moduleId: node.moduleId };
  for (const ch of node.children) {
    const hit = findFirstLeaf(ch);
    if (hit) return hit;
  }
  return null;
}

const activeLeafContext = computed(() => {
  const tree = layoutTree.value;
  if (!tree) return null;
  if (selectedLeafId.value) {
    const byId = findLeafSplitContext(tree, selectedLeafId.value);
    if (byId) return byId;
  }
  if (selectedModuleId.value) {
    const allCells = rowGrid.value.flatMap((r) => r.cells);
    const byMod = allCells.find((c) => c.moduleId === selectedModuleId.value);
    if (byMod) {
      const ctx = findLeafSplitContext(tree, byMod.leafId);
      if (ctx) return ctx;
    }
  }
  const first = findFirstLeaf(tree);
  return first ? findLeafSplitContext(tree, first.leafId) : null;
});

const activeLeafId = computed(() => activeLeafContext.value?.leafId ?? null);

const subPaneDirOptions = computed<ReadonlyArray<{ id: SubPaneDirection; label: string }>>(() => [
  { id: 'auto', label: t('card.moduleOpts.dirAuto') },
  { id: 'row', label: t('card.moduleOpts.dirRow') },
  { id: 'col', label: t('card.moduleOpts.dirCol') },
]);

function selectGridCell(leafId: string, moduleId: CardModuleId | null): void {
  selectedLeafId.value = leafId;
  selectedModuleId.value = moduleId;
}

function onChangeRowCount(rows: number): void {
  pushHistorySnapshot('row-count');
  userCustomizedModules.value = true;
  pendingAspectReflow.value = false;
  layoutTree.value = setGridRowCount(layoutTree.value, rows);
}

function onChangeRowCols(rowIndex: number, cols: number): void {
  pushHistorySnapshot('row-cols');
  userCustomizedModules.value = true;
  pendingAspectReflow.value = false;
  layoutTree.value = setGridRowColCount(layoutTree.value, rowIndex, cols);
}

function onSplitActiveLeaf(dir: 'row' | 'col'): void {
  const leafId = activeLeafId.value;
  if (!leafId) return;
  pushHistorySnapshot(dir === 'row' ? 'split-row' : 'split-col');
  userCustomizedModules.value = true;
  const res = splitLeafInTree(layoutTree.value, leafId, dir);
  layoutTree.value = res.tree;
  if (res.newLeafId) {
    selectedLeafId.value = res.newLeafId;
    selectedModuleId.value = null;
  }
}

function onRemoveLeafSlot(leafId: string): void {
  pushHistorySnapshot('remove-slot');
  userCustomizedModules.value = true;
  layoutTree.value = removeLeafFromTree(layoutTree.value, leafId);
  if (selectedLeafId.value === leafId) {
    const first = findFirstLeaf(layoutTree.value);
    selectedLeafId.value = first?.leafId ?? null;
    selectedModuleId.value = first?.moduleId ?? null;
  }
}

function onStripAllEmptySlots(): void {
  if (!hasEmptySlots.value) return;
  pushHistorySnapshot('strip-empty');
  userCustomizedModules.value = true;
  layoutTree.value = stripEmptyLeaves(layoutTree.value);
}

function toggleModule(id: CardModuleId): void {
  pushHistorySnapshot('toggle-module');
  userCustomizedModules.value = true;
  pendingAspectReflow.value = false;
  if (selectedModuleIds.value.includes(id)) {
    layoutTree.value = removeModuleFromTree(layoutTree.value, id);
    if (selectedModuleId.value === id) {
      const first = findFirstLeaf(layoutTree.value);
      selectedLeafId.value = first?.leafId ?? null;
      selectedModuleId.value = first?.moduleId ?? null;
    }
  } else {
    layoutTree.value = insertModuleIntoTree(layoutTree.value, id, currentAspect.value, activeLeafId.value);
    selectedModuleId.value = id;
    const placed = extractRowGrid(layoutTree.value).flatMap((r) => r.cells).find((c) => c.moduleId === id);
    if (placed) selectedLeafId.value = placed.leafId;
  }
}

function applyModulePreset(ids: CardModuleId[], source?: CardPlaybackSourceId): void {
  pushHistorySnapshot(ids.length ? 'apply-preset' : 'clear-board');
  if (source) playbackSource.value = source;
  userCustomizedModules.value = true;
  pendingAspectReflow.value = false;
  layoutVariant.value = 0;
  layoutTree.value = buildAutoLayoutTree(ids, currentAspect.value, 0);
  const first = findFirstLeaf(layoutTree.value);
  selectedLeafId.value = first?.leafId ?? null;
  selectedModuleId.value = first?.moduleId ?? null;
}

function autoReflowModules(): void {
  pushHistorySnapshot('auto-reflow');
  pendingAspectReflow.value = false;
  layoutVariant.value = (layoutVariant.value + 1) % 3;
  layoutTree.value = buildAutoLayoutTree(selectedModuleIds.value, currentAspect.value, layoutVariant.value);
  const first = findFirstLeaf(layoutTree.value);
  selectedLeafId.value = first?.leafId ?? null;
  selectedModuleId.value = first?.moduleId ?? null;
}

function equalizeGridRatios(): void {
  pushHistorySnapshot('equalize');
  layoutTree.value = equalizeLayoutTreeRatios(layoutTree.value);
}

function matchCurrentWorkspaceModules(): void {
  pushHistorySnapshot('match-workspace');
  const ws = wb.activeWorkspace.value;
  const ctx = ws === 'explore' ? 'explore' : ws === 'home' ? 'main' : ws === 'research' ? wb.researchTab.value : wb.studioTab.value;
  userCustomizedModules.value = false;
  pendingAspectReflow.value = false;
  layoutVariant.value = 0;
  const nextMods = defaultModulesForContext(ctx);
  layoutTree.value = buildAutoLayoutTree(nextMods, currentAspect.value, 0);
  const first = findFirstLeaf(layoutTree.value);
  selectedLeafId.value = first?.leafId ?? null;
  selectedModuleId.value = first?.moduleId ?? null;
  playbackSource.value = 'auto';
  syncDurationToSource();
}

// 3. Card Design & Header Default-On Auto-Fill Options
const titleOverride = ref('');

const design = reactive<CardDesignOptions>({
  colorPreset: 'site',
  skinChoice: 'follow-site',
  font: 'noto-sans',
  tractView: 'sagittal',
  tractZoom: 1,
  showFullHead: false,
  showOrientationCompass: true,
  showVowelReferenceCloud: true,
  showReconGlottis: true,
  crossLipDirection: 'auto',
  continuumGridLayout: null,
  glottisDirection: 'auto',
  synthTracks: {
    syllables: true,
    phones: true,
    phonation: true,
    f0: true,
    pressure: true,
    waveform: false,
  },
  showHeader: true,
  showTechFootnote: true,
  titleScale: 1,
  textScale: 1,
  offsetA: { x: 0, y: 0 },
  offsetB: { x: 0, y: 0 },
});

const fontOptions = computed<SelectOption<CardFontId>[]>(() =>
  CARD_FONT_OPTIONS.map((f) => ({
    value: f.value,
    label: f.label,
  })),
);

const cardColorOptions = computed(() => CARD_COLOR_OPTIONS.map((o) => ({ value: o.value, label: o.label })));
const cardSkinOptions = computed(() => CARD_SKIN_OPTIONS.map((o) => ({ value: o.value, label: o.label })));

const tractViewOptions = computed<SelectOption<'sagittal' | 'model'>[]>(() => [
  { value: 'sagittal', label: t('card.moduleOpts.tractView2d') },
  { value: 'model', label: t('card.moduleOpts.tractView3d') },
]);

const colorPreviewSwatches = computed(() => {
  const th = resolveCardTheme(design.colorPreset, design.skinChoice);
  return [th.cardSurface, th.moduleSurface, th.text, th.primaryInk, th.secondaryInk];
});

function computeSuggestedTitle(): string {
  const src = resolvedPlaybackId.value;
  if (src === 'explore') {
    if (session.exploreMode.value === 'compare') {
      const a = session.exploreWordLabel.value.trim();
      const b = session.exploreCompareLabelB.value.trim();
      return [a, b].filter(Boolean).join(' vs ') || t('card.suggestedTitle.compare');
    }
    return session.exploreWordLabel.value.trim() || t('card.suggestedTitle.single');
  }
  if (src === 'synthesis') {
    const syn = panelSnapshots.synthesis.value;
    const clip = syn?.clip ?? wb.project.value.clips[wb.activeClipId.value];
    return clip?.source?.lyrics?.trim() || syn?.lyrics?.trim() || t('card.suggestedTitle.synthesis');
  }
  if (src === 'ipa') {
    const ipa = cachedIpaAsset.value ?? panelSnapshots.ipa.value;
    const ipaName = ipa ? (currentLocale.value === 'zh-CN' ? ipa.nameZh : (ipa.nameEn || ipa.nameZh)) : '';
    return ipa ? `[${ipa.symbol}] ${ipaName}` : t('card.suggestedTitle.ipa');
  }
  if (src === 'reconstruct') {
    return m27Session.sourceName.value?.trim() || t('card.suggestedTitle.reconstruct');
  }
  if (src === 'continuum') {
    const cont = panelSnapshots.continuum.value ?? cachedContinuumAsset.value;
    return cont ? t('card.suggestedTitle.continuumPair', { a: cont.labelA, b: cont.labelB }) : t('card.suggestedTitle.continuum');
  }
  if (src === 'mixer') {
    return panelSnapshots.mixer.value?.presetLabel || t('card.suggestedTitle.mixer');
  }
  if (src === 'arranger') {
    return panelSnapshots.arranger.value?.partName || t('card.suggestedTitle.arranger');
  }
  return activeSourceMeta.value?.label || t('card.suggestedTitle.default');
}

function onToggleShowHeader(checked: boolean): void {
  pushHistorySnapshot(checked ? 'header-on' : 'header-off');
  design.showHeader = checked;
}

function fillSuggestedTitle(): void {
  pushHistorySnapshot('fill-title');
  design.showHeader = true;
  titleOverride.value = computeSuggestedTitle();
}

// Keep at least 1 synthesis track checked so UI always matches rendered canvas
const enabledSynthTrackCount = computed(() =>
  Object.values(design.synthTracks).filter(Boolean).length,
);

function toggleSynthTrack(key: keyof CardDesignOptions['synthTracks'], next: boolean): void {
  if (!next && enabledSynthTrackCount.value <= 1 && design.synthTracks[key]) {
    wb.pushToast(t('card.moduleOpts.synthMinOneToast'), 'info');
    return;
  }
  pushHistorySnapshot('synth-track');
  design.synthTracks[key] = next;
}

// Personal Saved Studio Preset (localStorage)
const SAVED_STYLE_KEY = 'vocalcut.cardStudio.savedPreset.v1';
const hasSavedUserPreset = ref<boolean>(
  typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(SAVED_STYLE_KEY)),
);

function saveUserCardPreset(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const payload = {
      ratioPreset: ratioPreset.value,
      width: session.exploreCardWidth.value,
      height: session.exploreCardHeight.value,
      colorPreset: design.colorPreset,
      skinChoice: design.skinChoice,
      font: design.font,
      showHeader: design.showHeader,
      showTechFootnote: design.showTechFootnote,
      titleScale: design.titleScale,
      textScale: design.textScale,
      tractView: design.tractView,
      showFullHead: design.showFullHead,
      showOrientationCompass: design.showOrientationCompass,
      showVowelReferenceCloud: design.showVowelReferenceCloud,
      modules: selectedModuleIds.value,
    };
    localStorage.setItem(SAVED_STYLE_KEY, JSON.stringify(payload));
    hasSavedUserPreset.value = true;
    wb.pushToast(t('card.preset.savedToast'), 'success');
  } catch {
    wb.pushToast(t('card.preset.saveFailedToast'), 'warning');
  }
}

function loadUserCardPreset(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(SAVED_STYLE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as Record<string, unknown>;
    pushHistorySnapshot('load-preset');
    if (typeof saved.width === 'number' && typeof saved.height === 'number') {
      session.exploreCardWidth.value = sanitizeDim(saved.width, 1080, false);
      session.exploreCardHeight.value = sanitizeDim(saved.height, 1080, false);
    }
    if (typeof saved.ratioPreset === 'string') {
      ratioPreset.value = saved.ratioPreset as RatioPreset;
      session.exploreCardAutoRatio.value = saved.ratioPreset === 'auto';
    }
    if (typeof saved.colorPreset === 'string') design.colorPreset = saved.colorPreset as CardColorPresetId;
    if (typeof saved.skinChoice === 'string') design.skinChoice = saved.skinChoice as CardSkinChoice;
    if (typeof saved.font === 'string') design.font = saved.font as CardFontId;
    if (typeof saved.showHeader === 'boolean') {
      design.showHeader = saved.showHeader;
    }
    if (typeof saved.showTechFootnote === 'boolean') design.showTechFootnote = saved.showTechFootnote;
    if (typeof saved.titleScale === 'number') design.titleScale = saved.titleScale;
    if (typeof saved.textScale === 'number') design.textScale = saved.textScale;
    if (saved.tractView === 'sagittal' || saved.tractView === 'model') design.tractView = saved.tractView;
    if (typeof saved.showFullHead === 'boolean') design.showFullHead = saved.showFullHead;
    if (typeof saved.showOrientationCompass === 'boolean') design.showOrientationCompass = saved.showOrientationCompass;
    if (typeof saved.showVowelReferenceCloud === 'boolean') design.showVowelReferenceCloud = saved.showVowelReferenceCloud;
    if (Array.isArray(saved.modules) && saved.modules.length > 0) {
      const validIds = saved.modules.filter((m): m is CardModuleId => typeof m === 'string' && CARD_MODULE_MAP.has(m as CardModuleId));
      if (validIds.length > 0) {
        userCustomizedModules.value = true;
        layoutTree.value = buildAutoLayoutTree(validIds, currentAspect.value, 0);
      }
    }
    wb.pushToast(t('card.preset.loadedToast'), 'success');
  } catch {
    wb.pushToast(t('card.preset.loadFailedToast'), 'warning');
  }
}

// 4. Undo / Redo History Stack inside Card Studio
interface StudioHistorySnapshot {
  label: string;
  layoutTree: CardLayoutNode | null;
  designJson: string;
  titleOverride: string;
  width: number;
  height: number;
  ratioPreset: RatioPreset;
  autoRatio: boolean;
}

const undoStack = shallowRef<StudioHistorySnapshot[]>([]);
const redoStack = shallowRef<StudioHistorySnapshot[]>([]);
let lastDebouncedPushAt = 0;
let lastDebouncedLabel = '';

function captureHistorySnapshot(label: string): StudioHistorySnapshot {
  return {
    label,
    layoutTree: cloneLayoutTree(layoutTree.value),
    designJson: JSON.stringify(design),
    titleOverride: titleOverride.value,
    width: session.exploreCardWidth.value,
    height: session.exploreCardHeight.value,
    ratioPreset: ratioPreset.value,
    autoRatio: session.exploreCardAutoRatio.value,
  };
}

function restoreHistorySnapshot(snap: StudioHistorySnapshot): void {
  layoutTree.value = cloneLayoutTree(snap.layoutTree);
  const parsed = JSON.parse(snap.designJson) as CardDesignOptions;
  Object.assign(design, parsed);
  titleOverride.value = snap.titleOverride;
  session.exploreCardWidth.value = snap.width;
  session.exploreCardHeight.value = snap.height;
  ratioPreset.value = snap.ratioPreset;
  session.exploreCardAutoRatio.value = snap.autoRatio;
  pendingAspectReflow.value = false;
}

function pushHistorySnapshot(label: string): void {
  const next = [...undoStack.value, captureHistorySnapshot(label)];
  undoStack.value = next.length > 40 ? next.slice(next.length - 40) : next;
  redoStack.value = [];
  lastDebouncedPushAt = 0;
  lastDebouncedLabel = '';
}

function pushHistoryDebounced(label: string): void {
  const now = performance.now();
  if (label === lastDebouncedLabel && now - lastDebouncedPushAt < 500) {
    lastDebouncedPushAt = now;
    return;
  }
  pushHistorySnapshot(label);
  lastDebouncedPushAt = now;
  lastDebouncedLabel = label;
}

function undoStudio(): void {
  if (!undoStack.value.length || exporting.value) return;
  const list = [...undoStack.value];
  const prev = list.pop()!;
  undoStack.value = list;
  redoStack.value = [...redoStack.value, captureHistorySnapshot(prev.label)];
  restoreHistorySnapshot(prev);
}

function redoStudio(): void {
  if (!redoStack.value.length || exporting.value) return;
  const list = [...redoStack.value];
  const next = list.pop()!;
  redoStack.value = list;
  undoStack.value = [...undoStack.value, captureHistorySnapshot(next.label)];
  restoreHistorySnapshot(next);
}

// 5. Playback Source, Safe Duration & Range Trimming, Realtime Audio-Visual Sync
const playbackSource = ref<CardPlaybackSourceId>('auto');
const rangeStart_s = ref(0);
const duration_s = ref(2.4);
const mp4Fps = ref<24 | 30>(24);
const gifFps = ref<12 | 15 | 20>(15);
const includeAudioInMp4 = ref(true);

const isAnimatedFormat = computed(() => session.exploreCardFormat.value !== 'PNG');
const activeExportFps = computed(() => (session.exploreCardFormat.value === 'MP4' ? mp4Fps.value : gifFps.value));

// Guarantee totalFrames <= 450 so exported video duration always matches audio duration 1:1
const maxAllowedDuration_s = computed(() => {
  if (!isAnimatedFormat.value) return 15;
  return Number(Math.min(15, Math.floor((450 / activeExportFps.value) * 10) / 10).toFixed(1));
});

const safeDuration_s = computed(() => {
  const raw = Number(duration_s.value);
  const maxD = maxAllowedDuration_s.value;
  if (!Number.isFinite(raw)) return Math.min(maxD, 2.4);
  return Number(Math.max(0.6, Math.min(maxD, raw)).toFixed(2));
});

const safeRangeStart_s = computed(() => {
  const raw = Number(rangeStart_s.value);
  const maxStart = Math.max(0, maxTrimEnd_s.value - 0.3);
  if (!Number.isFinite(raw)) return 0;
  return Number(Math.max(0, Math.min(maxStart, raw)).toFixed(2));
});

function commitDuration(raw: string): void {
  const n = Number(raw);
  const maxD = maxAllowedDuration_s.value;
  const clamped = Number.isFinite(n) ? Math.max(0.6, Math.min(maxD, n)) : 2.4;
  duration_s.value = Number(clamped.toFixed(2));
  if (previewTime_s.value > duration_s.value) previewTime_s.value = duration_s.value;
}

function commitRangeStart(raw: string): void {
  const n = Number(raw);
  const maxStart = Math.max(0, maxTrimEnd_s.value - 0.3);
  const clamped = Number.isFinite(n) ? Math.max(0, Math.min(maxStart, n)) : 0;
  rangeStart_s.value = Number(clamped.toFixed(2));
}

watch(maxAllowedDuration_s, (limit) => {
  if (Number(duration_s.value) > limit) {
    duration_s.value = limit;
    if (previewTime_s.value > limit) previewTime_s.value = limit;
  }
});

const availableSources = computed(() => listAvailablePlaybackSources(wb));
const playbackSourceOptions = computed<SelectOption<CardPlaybackSourceId>[]>(() => [
  { value: 'auto', label: t('card.player.sourceAuto') },
  ...availableSources.value.map((s) => ({
    value: s.id,
    label: s.label,
  })),
]);

const resolvedPlaybackId = computed(() =>
  resolveAutoPlaybackSource(playbackSource.value, selectedModuleIds.value, session.cardStudioContextSource.value),
);

const activeSourceMeta = computed(
  () => availableSources.value.find((s) => s.id === resolvedPlaybackId.value) ?? availableSources.value[0],
);

const maxTrimEnd_s = computed(() => {
  if (resolvedPlaybackId.value === 'ipa' && cachedIpaAsset.value?.recordingDuration_s) {
    return Math.max(1, cachedIpaAsset.value.recordingDuration_s);
  }
  return Math.max(1, activeSourceMeta.value?.naturalDuration_s ?? 4);
});

function syncDurationToSource(): void {
  const info = activeSourceMeta.value;
  if (!info) return;
  rangeStart_s.value = 0;
  const ipaDur = resolvedPlaybackId.value === 'ipa' ? cachedIpaAsset.value?.recordingDuration_s : undefined;
  const natDur = ipaDur && ipaDur > 0.2 ? ipaDur : info.naturalDuration_s;
  duration_s.value = Number(Math.min(maxAllowedDuration_s.value, Math.max(0.6, natDur)).toFixed(2));
}

watch(resolvedPlaybackId, () => {
  stopRealtimePreview();
  previewTime_s.value = 0;
  syncDurationToSource();
});

const previewTime_s = ref(0);
const isPlayingPreview = ref(false);
const loopPreview = ref(true);

const scrubberFillPct = computed(() => {
  const max = Math.max(0.01, safeDuration_s.value);
  const pct = Math.max(0, Math.min(100, (previewTime_s.value / max) * 100));
  return `${pct.toFixed(2)}%`;
});

const playBtnLabel = computed(() => {
  if (isPlayingPreview.value) return t('card.player.pause');
  if (session.exploreCardFormat.value === 'GIF') return t('card.player.gifPreview');
  if (session.exploreCardFormat.value === 'MP4' && !includeAudioInMp4.value) return t('card.player.mutedPreview');
  return t('card.player.syncPreview');
});

let previewRafId = 0;
let previewAudioCtx: AudioContext | null = null;
let previewAudioNode: AudioBufferSourceNode | null = null;
let previewStartStamp = 0;
let previewStartOffset_s = 0;
let previewPlayToken = 0;

// Cached real assets from IpaPlusView & ContinuumView
const cachedIpaAsset = shallowRef<ResolvedIpaRichAsset | null>(null);
const cachedContinuumAsset = shallowRef<ResolvedContinuumAsset | null>(null);
const continuumCellCount = computed(() => panelSnapshots.continuum.value?.cells.length ?? cachedContinuumAsset.value?.cells.length ?? 5);
const continuumLayoutOptions = computed(() => [
  { id: 'auto', label: t('card.moduleOpts.continuumAuto') },
  { id: 'rows', label: t('card.moduleOpts.continuumRows') },
  { id: 'columns', label: t('card.moduleOpts.continuumCols') },
] as const);
const continuumLayoutCount = computed(() => Math.min(continuumCellCount.value, design.continuumGridLayout?.count ?? 1));

function setContinuumLayout(axis: 'auto' | 'rows' | 'columns'): void {
  pushHistorySnapshot('continuum-layout');
  if (axis === 'auto') {
    design.continuumGridLayout = null;
  } else if (design.continuumGridLayout?.axis !== axis) {
    const snap = panelSnapshots.continuum.value;
    const count = snap?.dualAxis ? (axis === 'rows' ? snap.rows : snap.columns) : (axis === 'rows' ? 2 : 5);
    design.continuumGridLayout = { axis, count: Math.min(continuumCellCount.value, count) };
  }
}

function setContinuumLayoutCount(event: Event): void {
  const input = event.target as HTMLInputElement;
  const layout = design.continuumGridLayout;
  if (!layout) return;
  if (input.validity.valid) layout.count = input.valueAsNumber;
  input.value = String(continuumLayoutCount.value);
}

let lastIpaAssetKey = '';
let lastContinuumAssetKey = '';
let lastIpaSnapRef: unknown = null;
let lastContSnapRef: unknown = null;

async function ensureRealModuleAssets(speaker: string): Promise<{
  ipaAsset: ResolvedIpaRichAsset | null;
  continuumAsset: ResolvedContinuumAsset | null;
}> {
  const mods = selectedModuleIds.value;
  const src = resolvedPlaybackId.value;
  const needIpa =
    mods.includes('ipa-wave-spec')
    || mods.includes('ipa-lexicon')
    || mods.includes('m27-reconstruct')
    || src === 'ipa';
  const needCont = mods.includes('continuum-grid') || src === 'continuum';

  if (src === 'explore' && !session.exploreUsesSourcePose.value) {
    await prefetchExploreCaseClips(session.exploreActiveCaseId.value);
  }

  let ipaAsset = cachedIpaAsset.value;
  if (needIpa) {
    const ipaSnap = panelSnapshots.ipa.value;
    const fallbackSym = session.exploreIpaLabel.value.replace(/^\[|\]$/g, '').trim() || 'i';
    const ipaKey = `${speaker}|${ipaSnap?.symbol ?? fallbackSym}|${ipaSnap?.referenceId ?? ''}|${ipaSnap?.m27RowsPa?.length ?? 0}`;
    if (!ipaAsset || lastIpaAssetKey !== ipaKey || lastIpaSnapRef !== ipaSnap) {
      ipaAsset = await resolveIpaRichAsset(fallbackSym, speaker, wb.currentTractParams.value);
      cachedIpaAsset.value = ipaAsset;
      lastIpaAssetKey = ipaKey;
      lastIpaSnapRef = ipaSnap;
      if (src === 'ipa' && ipaAsset.recordingDuration_s && ipaAsset.recordingDuration_s > 0.2 && !isPlayingPreview.value) {
        duration_s.value = Number(Math.min(maxAllowedDuration_s.value, Math.max(1, ipaAsset.recordingDuration_s)).toFixed(2));
      }
    }
  } else {
    ipaAsset = null;
  }

  let continuumAsset = cachedContinuumAsset.value;
  if (needCont) {
    const contSnap = panelSnapshots.continuum.value;
    const themeSig = JSON.stringify([wb.resolvedColorMode.value, wb.paletteId.value, wb.customAccentHex.value, wb.anatomyAppearance.value]);
    const contKey = `${speaker}|${contSnap?.cells.length ?? 0}|${wb.engineStatus.value}|${themeSig}|${session.exploreIpaLabel.value}|${session.exploreCompareIpaB.value}`;
    if (!continuumAsset || lastContinuumAssetKey !== contKey || lastContSnapRef !== contSnap) {
      continuumAsset = await resolveContinuumCardAsset({
        speaker,
        paramsA: wb.currentTractParams.value,
        paramsB: session.exploreComparePoseB.value,
        extrasA: wb.currentTractExtras.value,
        extrasB: session.exploreCompareExtrasB.value,
        labelA: session.exploreWordLabel.value || t('card.poseFallbackA'),
        ipaA: session.exploreIpaLabel.value || 'i',
        labelB: session.exploreCompareLabelB.value || t('card.poseFallbackB'),
        ipaB: session.exploreCompareIpaB.value || 'u',
        f0Hz: wb.currentGlottisParams.value.f0_hz,
        themeSig,
        engineOnline: wb.engineStatus.value === 'python-vtl' || wb.engineStatus.value === 'wasm-vtl',
      });
      if (!unmounted && panelSnapshots.continuum.value === contSnap) {
        cachedContinuumAsset.value = continuumAsset;
        lastContinuumAssetKey = contKey;
        lastContSnapRef = contSnap;
      }
    }
  } else {
    continuumAsset = null;
  }

  return { ipaAsset, continuumAsset };
}

// Encoded real video/GIF preview blob inside modal (reusable for instant save!)
const encodedPreviewUrl = ref('');
const encodedPreviewBlob = shallowRef<Blob | null>(null);
const encodedPreviewFormat = ref<session.ExploreCardFormat | ''>('');
const encodedPreviewMime = ref<'video/mp4' | 'video/webm' | 'image/gif' | ''>('');
const encodedPreviewSizeKb = ref(0);

function revokeEncodedPreview(): void {
  if (encodedPreviewUrl.value) {
    URL.revokeObjectURL(encodedPreviewUrl.value);
    encodedPreviewUrl.value = '';
    encodedPreviewBlob.value = null;
    encodedPreviewFormat.value = '';
    encodedPreviewMime.value = '';
    encodedPreviewSizeKb.value = 0;
  }
}

function saveEncodedPreviewDirectly(): void {
  const blob = encodedPreviewBlob.value;
  const fmt = encodedPreviewFormat.value;
  if (!blob || !fmt) return;
  const [w, h] = cardDims.value;
  const ext = blob.type === 'video/webm' ? 'webm' : fmt.toLowerCase();
  triggerDownload(blob, `${cardOptions.filePrefix ?? ''}phonetic_card_${w}x${h}.${ext}`);
  wb.pushToast(t('card.export.savedToast', { ext: ext.toUpperCase(), prefix: cardOptions.titlePrefix ?? '', w, h }), 'success');
}

function stopRealtimePreview(): void {
  previewPlayToken++;
  isPlayingPreview.value = false;
  if (previewRafId) {
    cancelAnimationFrame(previewRafId);
    previewRafId = 0;
  }
  if (previewAudioNode) {
    try {
      previewAudioNode.onended = null;
      previewAudioNode.stop();
      previewAudioNode.disconnect();
    } catch {
      // ignore stopped node
    }
    previewAudioNode = null;
  }
}

function startPreviewAudioNode(
  ctx: AudioContext,
  clip: AudioBuffer,
  offsetSec: number,
  loop: boolean,
  token: number,
): void {
  if (previewAudioNode) {
    try {
      previewAudioNode.onended = null;
      previewAudioNode.stop();
      previewAudioNode.disconnect();
    } catch {
      // ignore stopped node
    }
    previewAudioNode = null;
  }
  const dur = safeDuration_s.value;
  const safeOffset = offsetSec >= clip.duration - 0.03 ? 0 : Math.max(0, offsetSec);
  const src = ctx.createBufferSource();
  src.buffer = clip;
  src.loop = loop && Math.abs(clip.duration - dur) <= 0.12;
  if (src.loop) {
    src.loopStart = 0;
    src.loopEnd = Math.min(dur, clip.duration);
  }
  src.connect(ctx.destination);
  previewStartStamp = ctx.currentTime - safeOffset;
  src.start(0, safeOffset);
  previewAudioNode = src;
  src.onended = () => {
    if (token === previewPlayToken && !loopPreview.value && previewAudioNode === src) {
      previewAudioNode = null;
    }
  };
}

async function toggleRealtimePreview(): Promise<void> {
  revokeEncodedPreview();
  if (isPlayingPreview.value) {
    stopRealtimePreview();
    return;
  }
  const dur = safeDuration_s.value;
  const token = ++previewPlayToken;
  isPlayingPreview.value = true;
  feedbackText.value = '';
  if (previewTime_s.value >= dur - 0.05) {
    previewTime_s.value = 0;
  }
  previewStartOffset_s = previewTime_s.value;

  const wantSound = session.exploreCardFormat.value === 'PNG'
    || (session.exploreCardFormat.value === 'MP4' && includeAudioInMp4.value);
  if (wantSound) {
    try {
      previewAudioCtx ??= new AudioContext();
      void previewAudioCtx.resume();
    } catch {
      // fallback to visual-only preview if Web Audio fails
    }
  }

  let audioDriven = false;
  let activeClip: AudioBuffer | null = null;
  if (wantSound) {
    progressText.value = t('card.export.preparingPreviewAudio');
    try {
      const speaker = wb.project.value.voices[wb.activeVoiceId.value]?.speaker ?? 'JD2';
      const { ipaAsset, continuumAsset } = await ensureRealModuleAssets(speaker);
      if (token !== previewPlayToken) return;
      if (previewAudioCtx && previewAudioCtx.state === 'suspended') {
        await previewAudioCtx.resume();
      }
      const fullClip = await resolvePlaybackAudioBuffer({
        source: resolvedPlaybackId.value,
        rangeStart_s: safeRangeStart_s.value,
        rangeDuration_s: dur,
        store: wb,
        ipaAsset,
        continuumAsset,
      });
      if (token !== previewPlayToken) return;
      if (fullClip && previewAudioCtx) {
        activeClip = fullClip;
        if (previewStartOffset_s >= fullClip.duration - 0.05) {
          previewStartOffset_s = 0;
          previewTime_s.value = 0;
        }
        startPreviewAudioNode(previewAudioCtx, fullClip, previewStartOffset_s, loopPreview.value, token);
        audioDriven = true;
      } else {
        feedbackText.value = t('card.export.noPreviewAudio');
      }
    } catch {
      audioDriven = false;
      feedbackText.value = t('card.export.previewAudioFailed');
    } finally {
      if (token === previewPlayToken) {
        progressText.value = '';
      }
    }
  }

  if (token !== previewPlayToken || !isPlayingPreview.value) return;

  if (!audioDriven) {
    previewStartStamp = performance.now() / 1000 - previewStartOffset_s;
  }

  const step = () => {
    if (token !== previewPlayToken || !isPlayingPreview.value) return;
    const curDur = safeDuration_s.value;
    const elapsed = audioDriven && previewAudioCtx
      ? previewAudioCtx.currentTime - previewStartStamp
      : performance.now() / 1000 - previewStartStamp;
    if (elapsed >= curDur) {
      if (loopPreview.value) {
        previewTime_s.value = 0;
        if (audioDriven && previewAudioCtx && activeClip) {
          if (!previewAudioNode?.loop) {
            startPreviewAudioNode(previewAudioCtx, activeClip, 0, true, token);
          } else {
            previewStartStamp = previewAudioCtx.currentTime;
          }
        } else {
          previewStartStamp = performance.now() / 1000;
        }
      } else {
        stopRealtimePreview();
        previewTime_s.value = curDur;
        scheduleCanvasPaint();
        return;
      }
    } else {
      previewTime_s.value = Math.max(0, elapsed);
    }
    scheduleCanvasPaint();
    previewRafId = requestAnimationFrame(step);
  };
  previewRafId = requestAnimationFrame(step);
}

// 6. Offscreen VTL Geometry & Canvas Rendering Pipeline (Theme & Resolution Aware)
const previewCanvas = ref<HTMLCanvasElement | null>(null);
const renderedGeometry = shallowRef<ComposeCardGeometry | undefined>(undefined);
const previewBusy = ref(false);
const exporting = ref(false);
const exportProgress01 = ref(0);
const progressText = ref('');
const feedbackText = ref('');
let activeExportAbort: AbortController | null = null;

let offscreenRenderer: OffscreenVtlRenderer | null = null;
let offscreenRendererKey = '';
let offscreenRendererPromise: Promise<OffscreenVtlRenderer | null> | null = null;
let offscreenRendererSeq = 0;
const poseCache = new Map<string, Promise<Record<string, unknown> | null>>();
const previewTrailTrackerA = new LiveVowelTrailTracker();
const previewTrailTrackerB = new LiveVowelTrailTracker();
const exportTrailTrackerA = new LiveVowelTrailTracker();
const exportTrailTrackerB = new LiveVowelTrailTracker();
let renderSeq = 0;
let paintRafId = 0;
let paintInFlight = false;
let paintQueued = false;
let unmounted = false;

function fetchPoseCached(
  speaker: string,
  params: Record<TractParamName, number>,
  extras: TractPoseExtras,
): Promise<Record<string, unknown> | null> {
  if (unmounted || (wb.engineStatus.value !== 'python-vtl' && wb.engineStatus.value !== 'wasm-vtl')) return Promise.resolve(null);
  const input = { speaker, section_count: 65, params: tractRecordToArray19(params), ...extras };
  const key = vtlPoseKey(input);
  const hit = poseCache.get(key);
  if (hit) return hit;
  const req = resolveVtlPose(input).then((state) => {
    if (!state && poseCache.get(key) === req) poseCache.delete(key);
    return state;
  });
  poseCache.set(key, req);
  if (poseCache.size > 32) {
    const oldest = poseCache.keys().next().value;
    if (oldest) poseCache.delete(oldest);
  }
  return req;
}

async function ensureOffscreenRenderer(
  view: 'sagittal' | 'model',
  showFullHead: boolean,
  widthPx: number,
  speaker: string,
  surfaceColor: string,
): Promise<OffscreenVtlRenderer | null> {
  if (unmounted || !wb.engineMeta.value) return null;
  const resolvedW = Math.min(1800, Math.max(460, Math.round(widthPx / 64) * 64));
  const siteThemeSig = `${wb.resolvedColorMode.value}|${wb.paletteId.value}|${wb.anatomyAppearance.value}`;
  const nextKey = `${view}|${showFullHead ? 'head' : 'oral'}|${resolvedW}|${speaker}|${siteThemeSig}`;
  if (offscreenRenderer && offscreenRendererKey === nextKey && !offscreenRendererPromise) {
    return offscreenRenderer;
  }
  if (offscreenRendererPromise && offscreenRendererKey === nextKey) {
    return offscreenRendererPromise;
  }
  const seq = ++offscreenRendererSeq;
  offscreenRendererKey = nextKey;
  const prev = offscreenRenderer;
  offscreenRenderer = null;
  prev?.destroy();
  const meta = wb.engineMeta.value;
  const task = (async (): Promise<OffscreenVtlRenderer | null> => {
    const created = await createOffscreenVtlRenderer(meta, {
      width: resolvedW,
      ...(view === 'model' ? { height: Math.round(resolvedW * 0.86) } : {}),
      labels: false,
      focused: !showFullHead,
      oralFocus: false,
      head: showFullHead,
      surfaceColor,
      view,
    });
    if (!created) return null;
    if (unmounted || seq !== offscreenRendererSeq) {
      created.destroy();
      return null;
    }
    offscreenRenderer = created;
    return created;
  })().finally(() => {
    if (offscreenRendererPromise === task) {
      offscreenRendererPromise = null;
    }
  });
  offscreenRendererPromise = task;
  return task;
}

async function renderCardFrameToCanvas(
  targetCanvas: HTMLCanvasElement,
  w: number,
  h: number,
  localTime_s: number,
  animated: boolean,
  isFinalExport = false,
): Promise<ComposeCardGeometry | undefined> {
  const speaker = wb.project.value.voices[wb.activeVoiceId.value]?.speaker ?? 'JD2';
  const compare = session.exploreMode.value === 'compare' && resolvedPlaybackId.value === 'explore';
  const resolvedCardTheme = resolveCardTheme(design.colorPreset, design.skinChoice);
  const { ipaAsset, continuumAsset } = await ensureRealModuleAssets(speaker);
  const dyn = evaluateDynamicCardState({
    source: resolvedPlaybackId.value,
    localTime_s,
    rangeStart_s: safeRangeStart_s.value,
    rangeDuration_s: safeDuration_s.value,
    store: wb,
    ipaAsset,
    continuumAsset,
  });

  const needTract = hasTractModule.value || selectedModuleIds.value.includes('ipa-lexicon');
  let stateA: Record<string, unknown> | null =
    compare ? session.exploreCompareStateA.value : wb.currentTractState.value;
  let stateB: Record<string, unknown> | null = compare ? session.exploreCompareStateB.value : null;

  const needLiveFetch =
    (wb.engineStatus.value === 'python-vtl' || wb.engineStatus.value === 'wasm-vtl')
    && (hasCrossLipModule.value || isFinalExport || animated || !stateA || (compare && !stateB) || resolvedPlaybackId.value !== 'explore');
  if (needLiveFetch) {
    const [fetchedA, fetchedB] = await Promise.all([
      fetchPoseCached(speaker, dyn.paramsA, dyn.extrasA),
      compare ? fetchPoseCached(speaker, dyn.paramsB, dyn.extrasB) : Promise.resolve(null),
    ]);
    if (fetchedA) stateA = fetchedA;
    if (fetchedB) stateB = fetchedB;
  }

  let vtlImageA: RasterCardImage | null = null;
  let vtlImageB: RasterCardImage | null = null;

  if (needTract) {
    const targetTractW = Math.round(w * (isFinalExport ? 0.72 : 0.65));
    const vtl = stateA
      ? await ensureOffscreenRenderer(
          design.tractView,
          design.showFullHead,
          targetTractW,
          speaker,
          resolvedCardTheme.cardSurface,
        )
      : null;
    if (vtl && stateA) {
      vtlImageA = await vtl.renderState(stateA, { surfaceColor: resolvedCardTheme.cardSurface });
      if (compare && stateB) {
        vtlImageB = await vtl.renderState(stateB, { surfaceColor: resolvedCardTheme.cardSurface });
      }
    }
    if (!vtlImageA && design.tractView === 'sagittal' && !session.exploreUsesSourcePose.value) {
      const pair = samplePair(session.exploreActiveCaseId.value);
      vtlImageA = await rasterReference(pair.a, dyn.clipProgress01, design.showFullHead, resolvedCardTheme.cardSurface);
      if (compare && !vtlImageB) {
        vtlImageB = await rasterReference(pair.b, dyn.clipProgress01, design.showFullHead, resolvedCardTheme.cardSurface);
      }
    }
  }

  const metricsA = dyn.metricsOverrideA ?? parseMetricsFromSnapshot(stateA, dyn.paramsA);
  const metricsB = compare ? (dyn.metricsOverrideB ?? parseMetricsFromSnapshot(stateB, dyn.paramsB)) : null;

  const trailSourceKey = `${speaker}|${dyn.resolvedSource}|${compare ? 'cmp' : 'one'}|${session.exploreActiveCaseId.value}|${wb.activeClipId.value}|${dyn.utteranceIpa}`;
  let resolvedTrailA = dyn.trailPoints;
  let resolvedTrailB = dyn.trailPointsB;
  if (!dyn.metricsOverrideA && metricsA.source === 'vtl-engine') {
    if (isFinalExport && animated) {
      resolvedTrailA = exportTrailTrackerA.recordAndBuild({
        sourceKey: trailSourceKey,
        time_s: dyn.time_s,
        symbol: dyn.vowelSymbolA,
        f1_hz: metricsA.f1_hz,
        f2_hz: metricsA.f2_hz,
      });
    } else if (!isFinalExport && isPlayingPreview.value) {
      resolvedTrailA = previewTrailTrackerA.recordAndBuild({
        sourceKey: trailSourceKey,
        time_s: dyn.time_s,
        symbol: dyn.vowelSymbolA,
        f1_hz: metricsA.f1_hz,
        f2_hz: metricsA.f2_hz,
      });
    } else if (previewTrailTrackerA.hasTrackingFor(trailSourceKey, dyn.time_s)) {
      resolvedTrailA = previewTrailTrackerA.recordAndBuild({
        sourceKey: trailSourceKey,
        time_s: dyn.time_s,
        symbol: dyn.vowelSymbolA,
        f1_hz: metricsA.f1_hz,
        f2_hz: metricsA.f2_hz,
      });
    } else if (!isFinalExport) {
      previewTrailTrackerA.reset();
    }
  }
  if (compare && metricsB && !dyn.metricsOverrideB && metricsB.source === 'vtl-engine') {
    if (isFinalExport && animated) {
      resolvedTrailB = exportTrailTrackerB.recordAndBuild({
        sourceKey: trailSourceKey,
        time_s: dyn.time_s,
        symbol: dyn.vowelSymbolB,
        f1_hz: metricsB.f1_hz,
        f2_hz: metricsB.f2_hz,
      });
    } else if (!isFinalExport && isPlayingPreview.value) {
      resolvedTrailB = previewTrailTrackerB.recordAndBuild({
        sourceKey: trailSourceKey,
        time_s: dyn.time_s,
        symbol: dyn.vowelSymbolB,
        f1_hz: metricsB.f1_hz,
        f2_hz: metricsB.f2_hz,
      });
    } else if (previewTrailTrackerB.hasTrackingFor(trailSourceKey, dyn.time_s)) {
      resolvedTrailB = previewTrailTrackerB.recordAndBuild({
        sourceKey: trailSourceKey,
        time_s: dyn.time_s,
        symbol: dyn.vowelSymbolB,
        f1_hz: metricsB.f1_hz,
        f2_hz: metricsB.f2_hz,
      });
    } else if (!isFinalExport) {
      previewTrailTrackerB.reset();
    }
  }

  const explicitTitle = titleOverride.value.trim();
  const resolvedTitle = explicitTitle || (design.showHeader ? computeSuggestedTitle() : '');
  const isExploreSource = resolvedPlaybackId.value === 'explore';
  const ipaHeader = compare
    ? [session.exploreIpaLabel.value, session.exploreCompareIpaB.value].filter(Boolean).join('  /  ')
    : dyn.utteranceIpa || (dyn.activeSymbol ? `[${dyn.activeSymbol}]` : '');
  const synthesis = dyn.resolvedSource === 'synthesis' ? panelSnapshots.synthesis.value : null;
  const labelClip = synthesis?.clip ?? wb.project.value.clips[wb.activeClipId.value];
  const primaryLabel = isExploreSource
    ? session.exploreWordLabel.value
    : labelClip?.source?.lyrics?.trim() || synthesis?.lyrics.trim() || activeSourceMeta.value?.label || '';
  const primaryIpa = isExploreSource
    ? session.exploreIpaLabel.value
    : dyn.utteranceIpa || (dyn.activeSymbol ? `[${dyn.activeSymbol}]` : '');

  const geometryNote =
    design.tractView === 'model'
      ? 'VTL 2.4 3D'
      : stateA
        ? 'VTL 2.4'
        : t('card.geometry.analytical');

  // Preserve WYSIWYG whitespace on export: keep layoutTree intact and hide empty dashed guides
  return composeCardToCanvas({
    canvas: targetCanvas,
    canvasWidth: w,
    canvasHeight: h,
    layoutTree: layoutTree.value,
    hideEmptyPlaceholders: isFinalExport,
    design,
    compare,
    title: resolvedTitle,
    ipaHeader,
    activeSymbol: dyn.activeSymbol,
    vowelSymbolA: dyn.vowelSymbolA,
    vowelSymbolB: dyn.vowelSymbolB,
    labelA: primaryLabel,
    ipaA: primaryIpa,
    labelB: session.exploreCompareLabelB.value,
    ipaB: session.exploreCompareIpaB.value,
    authorSignature: signature?.formatted.value ?? '',
    geometryNote,
    metricsA,
    metricsB,
    paramsA: dyn.paramsA,
    paramsB: dyn.paramsB,
    extrasA: dyn.extrasA,
    glottis: dyn.glottis,
    snapshotA: (stateA as PtbPoseSnapshot | null) ?? null,
    vtlImageA,
    vtlImageB,
    vowelRefs: getCachedVowelRefs(speaker),
    project: wb.project.value,
    activeClipId: wb.activeClipId.value,
    activeVoiceId: wb.activeVoiceId.value,
    animated,
    clipProgress01: dyn.clipProgress01,
    time_s: dyn.time_s,
    trailPoints: resolvedTrailA,
    trailPointsB: resolvedTrailB,
    ipaAsset,
    continuumAsset,
    continuumCellIndex: dyn.continuumCellIndex,
  });
}

const previewSize = computed<[number, number]>(() => {
  const [w, h] = cardDims.value;
  const scale = Math.min(1280 / w, 1280 / h, 1);
  return [Math.round(w * scale), Math.round(h * scale)];
});

function scheduleCanvasPaint(): void {
  if (!isOpen.value || unmounted) return;
  if (paintInFlight) {
    paintQueued = true;
    return;
  }
  if (paintRafId) return;
  paintRafId = requestAnimationFrame(() => {
    paintRafId = 0;
    void runCanvasPaint();
  });
}

async function runCanvasPaint(): Promise<void> {
  const canvas = previewCanvas.value;
  if (!canvas || !isOpen.value || unmounted) return;
  paintInFlight = true;
  paintQueued = false;
  const seq = ++renderSeq;
  const [pw, ph] = previewSize.value;
  try {
    const selectedFontMeta = CARD_FONT_OPTIONS.find((f) => f.value === design.font);
    if (document.fonts?.load) {
      const loads: Promise<unknown>[] = [
        document.fonts.load('400 16px "VC Chao Tone"', '˥˧'),
      ];
      if (selectedFontMeta?.preloadFamily) {
        loads.push(
          document.fonts.load(`400 16px "${selectedFontMeta.preloadFamily}"`),
          document.fonts.load(`700 16px "${selectedFontMeta.preloadFamily}"`),
        );
      }
      await Promise.allSettled(loads);
    }
    await document.fonts?.ready;
    const geom = await renderCardFrameToCanvas(
      canvas,
      pw,
      ph,
      previewTime_s.value,
      isAnimatedFormat.value || isPlayingPreview.value || previewTime_s.value > 0.001,
      false,
    );
    if (seq === renderSeq && !unmounted) {
      renderedGeometry.value = geom;
      if (!isPlayingPreview.value && feedbackText.value.startsWith(t('card.export.previewRenderErrSimple'))) {
        feedbackText.value = '';
      }
    }
  } catch (err) {
    if (seq === renderSeq && !unmounted) {
      feedbackText.value = err instanceof Error
        ? t('card.export.previewRenderErr', { msg: err.message })
        : t('card.export.previewRenderErrSimple');
    }
  } finally {
    paintInFlight = false;
    if (paintQueued && !unmounted) scheduleCanvasPaint();
  }
}

// 7. Direct Whole-Card Drag-to-Dock & Split-Tree Gutter Dragging
const draggingModuleId = ref<CardModuleId | null>(null);
const hoverDropTarget = ref<{
  leafId: string;
  moduleId: CardModuleId | null;
  zone: CardDockZone;
  box: CardModuleBox;
} | null>(null);

function pctStyle(box: { x: number; y: number; w: number; h: number }): Record<string, string> {
  const [pw, ph] = previewSize.value;
  return {
    left: `${(box.x / Math.max(1, pw)) * 100}%`,
    top: `${(box.y / Math.max(1, ph)) * 100}%`,
    width: `${(box.w / Math.max(1, pw)) * 100}%`,
    height: `${(box.h / Math.max(1, ph)) * 100}%`,
  };
}

const dropPreviewRectStyle = computed<Record<string, string> | null>(() => {
  const target = hoverDropTarget.value;
  if (!target) return null;
  const { x, y, w, h } = target.box;
  let rx = x;
  let ry = y;
  let rw = w;
  let rh = h;
  if (target.zone === 'left') rw = w * 0.5;
  else if (target.zone === 'right') {
    rx = x + w * 0.5;
    rw = w * 0.5;
  } else if (target.zone === 'top') rh = h * 0.5;
  else if (target.zone === 'bottom') {
    ry = y + h * 0.5;
    rh = h * 0.5;
  }
  return pctStyle({ x: rx, y: ry, w: rw, h: rh });
});

const dropZoneLabel = computed(() => {
  const target = hoverDropTarget.value;
  if (!target) return '';
  if (target.zone === 'swap') return target.moduleId ? t('card.stage.dropSwap') : t('card.stage.dropFill');
  if (target.zone === 'left') return t('card.stage.dropLeft');
  if (target.zone === 'right') return t('card.stage.dropRight');
  if (target.zone === 'top') return t('card.stage.dropTop');
  return t('card.stage.dropBottom');
});

function onSlotBodyPointerDown(mb: CardModuleBox, ev: PointerEvent): void {
  if (ev.button !== 0 || exporting.value) return;
  selectGridCell(mb.leafId, mb.moduleId);
  const moduleId = mb.moduleId;
  if (!moduleId) return;

  ev.preventDefault();
  const startX = ev.clientX;
  const startY = ev.clientY;
  let dragStarted = false;

  const onMove = (moveEv: PointerEvent) => {
    if (!dragStarted) {
      if (Math.hypot(moveEv.clientX - startX, moveEv.clientY - startY) < 5) return;
      dragStarted = true;
      draggingModuleId.value = moduleId;
      hoverDropTarget.value = null;
    }
    const canvas = previewCanvas.value;
    const geom = renderedGeometry.value;
    if (!canvas || !geom) return;
    const rect = canvas.getBoundingClientRect();
    const cx = ((moveEv.clientX - rect.left) / Math.max(1, rect.width)) * previewSize.value[0];
    const cy = ((moveEv.clientY - rect.top) / Math.max(1, rect.height)) * previewSize.value[1];
    const hit = geom.moduleBoxes.find(
      (b) => b.leafId !== mb.leafId && cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h,
    );
    if (hit) {
      const relX = (cx - hit.x) / Math.max(1, hit.w);
      const relY = (cy - hit.y) / Math.max(1, hit.h);
      hoverDropTarget.value = {
        leafId: hit.leafId,
        moduleId: hit.moduleId,
        zone: detectDropZone(relX, relY),
        box: hit,
      };
    } else {
      hoverDropTarget.value = null;
    }
  };

  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (dragStarted && draggingModuleId.value && hoverDropTarget.value) {
      pushHistorySnapshot('drag-dock');
      userCustomizedModules.value = true;
      layoutTree.value = dockModuleOntoLeaf(
        layoutTree.value,
        draggingModuleId.value,
        hoverDropTarget.value.leafId,
        hoverDropTarget.value.zone,
      );
    }
    draggingModuleId.value = null;
    hoverDropTarget.value = null;
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

// Support dragging a module from left CardModuleGallery onto the canvas (with cancel cleanup)
function onGalleryDragStart(id: CardModuleId): void {
  draggingModuleId.value = id;
}

function onGalleryDragEnd(): void {
  draggingModuleId.value = null;
  hoverDropTarget.value = null;
}

function onStageDragLeave(ev: DragEvent): void {
  const cur = ev.currentTarget as HTMLElement | null;
  const rel = ev.relatedTarget as Node | null;
  if (cur && rel && cur.contains(rel)) return;
  hoverDropTarget.value = null;
}

function onStageDragOver(ev: DragEvent): void {
  const srcId = draggingModuleId.value;
  const canvas = previewCanvas.value;
  const geom = renderedGeometry.value;
  if (!srcId || !canvas || !geom) return;
  ev.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const cx = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * previewSize.value[0];
  const cy = ((ev.clientY - rect.top) / Math.max(1, rect.height)) * previewSize.value[1];
  const hit = geom.moduleBoxes.find(
    (b) => b.moduleId !== srcId && cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h,
  );
  if (hit) {
    hoverDropTarget.value = {
      leafId: hit.leafId,
      moduleId: hit.moduleId,
      zone: detectDropZone((cx - hit.x) / Math.max(1, hit.w), (cy - hit.y) / Math.max(1, hit.h)),
      box: hit,
    };
  } else {
    hoverDropTarget.value = null;
  }
}

function onStageDrop(ev: DragEvent): void {
  ev.preventDefault();
  const srcId = draggingModuleId.value;
  const target = hoverDropTarget.value;
  draggingModuleId.value = null;
  hoverDropTarget.value = null;
  if (!srcId) return;
  pushHistorySnapshot('drop-module');
  userCustomizedModules.value = true;
  if (target) {
    layoutTree.value = dockModuleOntoLeaf(layoutTree.value, srcId, target.leafId, target.zone);
  } else if (!selectedModuleIds.value.includes(srcId)) {
    layoutTree.value = insertModuleIntoTree(layoutTree.value, srcId, currentAspect.value, activeLeafId.value);
  }
}

// Split-Tree Gutter Dragging
const activeGutterId = ref<string | null>(null);

function startGutterDrag(gutter: CardGutter, ev: PointerEvent): void {
  if (ev.button !== 0 || exporting.value) return;
  ev.preventDefault();
  ev.stopPropagation();
  const canvas = previewCanvas.value;
  if (!canvas) return;
  const startTree = layoutTree.value;
  if (!startTree) return;

  pushHistorySnapshot('resize-gutter');
  userCustomizedModules.value = true;
  activeGutterId.value = gutter.id;
  const startX = ev.clientX;
  const startY = ev.clientY;
  const rect = canvas.getBoundingClientRect();
  const pxScaleX = rect.width / Math.max(1, previewSize.value[0]);
  const pxScaleY = rect.height / Math.max(1, previewSize.value[1]);
  const spanScreenPx = Math.max(24, gutter.totalSpanPx * (gutter.dir === 'row' ? pxScaleX : pxScaleY));

  const onMove = (moveEv: PointerEvent) => {
    const deltaPx = gutter.dir === 'row' ? moveEv.clientX - startX : moveEv.clientY - startY;
    const deltaFrac = deltaPx / spanScreenPx;
    layoutTree.value = resizeSplitAtGutter(startTree, gutter.splitId, gutter.index, deltaFrac);
  };

  const onUp = () => {
    activeGutterId.value = null;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

// Canvas Mode: Layout Drag vs Vocal-Tract Framing Pan (auto-guards against deadlock!)
type FineLayer = 'none' | 'a' | 'b';
const fineLayer = ref<FineLayer>('none');

watch(
  [hasTractModule, () => session.exploreMode.value],
  ([hasTract, mode]) => {
    if ((fineLayer.value === 'a' || fineLayer.value === 'b') && !hasTract) {
      fineLayer.value = 'none';
    } else if (fineLayer.value === 'b' && mode !== 'compare') {
      fineLayer.value = hasTract ? 'a' : 'none';
    }
  },
);

function resetFineLayer(): void {
  pushHistorySnapshot('reset-fine');
  design.tractZoom = 1;
  design.offsetA = { x: 0, y: 0 };
  design.offsetB = { x: 0, y: 0 };
}

function resetTractFraming(): void {
  pushHistorySnapshot('reset-tract');
  design.tractZoom = 1;
  design.offsetA = { x: 0, y: 0 };
  design.offsetB = { x: 0, y: 0 };
}

function onSlotWheel(mb: CardModuleBox, ev: WheelEvent): void {
  if (mb.moduleId !== 'tract-profile' || exporting.value) return;
  ev.preventDefault();
  selectGridCell(mb.leafId, 'tract-profile');
  const step = ev.deltaY < 0 ? 0.08 : -0.08;
  design.tractZoom = Math.max(0.5, Math.min(3.2, Number((design.tractZoom + step).toFixed(2))));
}

function startFinePan(ev: PointerEvent): void {
  if (fineLayer.value === 'none' || ev.button !== 0 || exporting.value) return;
  const canvas = previewCanvas.value;
  if (!canvas) return;
  ev.preventDefault();
  pushHistoryDebounced('fine-pan');
  const rect = canvas.getBoundingClientRect();
  const sx = ev.clientX;
  const sy = ev.clientY;
  const initX = fineLayer.value === 'b' ? design.offsetB.x : design.offsetA.x;
  const initY = fineLayer.value === 'b' ? design.offsetB.y : design.offsetA.y;

  const tractBox =
    fineLayer.value === 'b'
      ? renderedGeometry.value?.tractBoxes?.b
      : renderedGeometry.value?.tractBoxes?.a;
  const denomW = !tractBox
    ? Math.max(40, rect.width)
    : Math.max(40, (tractBox.w / Math.max(1, previewSize.value[0])) * rect.width);
  const denomH = !tractBox
    ? Math.max(40, rect.height)
    : Math.max(40, (tractBox.h / Math.max(1, previewSize.value[1])) * rect.height);

  const onMove = (me: PointerEvent) => {
    const dx = (me.clientX - sx) / denomW;
    const dy = (me.clientY - sy) / denomH;
    const target = fineLayer.value === 'b' ? 'offsetB' : 'offsetA';
    design[target] = {
      x: Math.max(-0.55, Math.min(0.55, initX + dx)),
      y: Math.max(-0.55, Math.min(0.55, initY + dy)),
    };
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

// 8. Full-Resolution Export, Clipboard Copy, Cancellation & Sample Reuse
function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(t('card.export.pngFrameFailed')))), 'image/png'),
  );
}

function cancelActiveExport(): void {
  if (!exporting.value || !activeExportAbort) return;
  activeExportAbort.abort();
}

async function generateCardMediaBlob(fmt: session.ExploreCardFormat, signal: AbortSignal): Promise<Blob> {
  const [w, h] = cardDims.value;
  const outCanvas = document.createElement('canvas');
  exportProgress01.value = 0;

  if (fmt === 'PNG') {
    progressText.value = t('card.export.renderingStatic');
    exportProgress01.value = 0.5;
    await renderCardFrameToCanvas(outCanvas, w, h, previewTime_s.value, previewTime_s.value > 0.001, true);
    if (signal.aborted) throw new DOMException(t('card.export.aborted'), 'AbortError');
    exportProgress01.value = 1;
    return await canvasToPngBlob(outCanvas);
  }

  const fmtLower = fmt === 'MP4' ? 'mp4' : 'gif';
  const fps = fmt === 'MP4' ? mp4Fps.value : gifFps.value;
  const dur = safeDuration_s.value;
  const totalFrames = Math.max(6, Math.min(450, Math.round(dur * fps)));
  exportTrailTrackerA.reset();
  exportTrailTrackerB.reset();

  if (__APP_STATIC_WEB__) {
    // Request a CPU-readback-friendly 2D context once upfront for fast GIF/I420 pixel extraction
    outCanvas.getContext('2d', { willReadFrequently: true });
    let audioBuf: AudioBuffer | null = null;
    if (fmt === 'MP4' && includeAudioInMp4.value) {
      progressText.value = t('card.export.preparingAudio');
      const speaker = wb.project.value.voices[wb.activeVoiceId.value]?.speaker ?? 'JD2';
      const { ipaAsset, continuumAsset } = await ensureRealModuleAssets(speaker);
      audioBuf = await resolvePlaybackAudioBuffer({
        source: resolvedPlaybackId.value,
        rangeStart_s: safeRangeStart_s.value,
        rangeDuration_s: dur,
        store: wb,
        ipaAsset,
        continuumAsset,
        signal,
      });
      if (signal.aborted) throw new DOMException(t('card.export.aborted'), 'AbortError');
    }

    const { encodeBrowserCardGif, encodeBrowserCardMp4 } = await import('./card/browser-card-encoder');
    if (fmt === 'GIF') {
      return await encodeBrowserCardGif({
        width: w,
        height: h,
        fps,
        durationSec: dur,
        totalFrames,
        renderFrame: async (frameIdx, tSec) => {
          if (frameIdx === 0) {
            exportTrailTrackerA.reset();
            exportTrailTrackerB.reset();
          }
          await renderCardFrameToCanvas(outCanvas, w, h, tSec, true, true);
          const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) throw new Error(t('card.export.canvasInitFailed'));
          return ctx.getImageData(0, 0, w, h).data;
        },
        onProgress: (ratio, text) => {
          exportProgress01.value = ratio;
          progressText.value = text;
        },
        signal,
      });
    }

    const mp4Res = await encodeBrowserCardMp4({
      canvas: outCanvas,
      width: w,
      height: h,
      fps,
      durationSec: dur,
      totalFrames,
      audioBuffer: audioBuf,
      renderFrame: async (frameIdx, tSec) => {
        if (frameIdx === 0) {
          exportTrailTrackerA.reset();
          exportTrailTrackerB.reset();
        }
        await renderCardFrameToCanvas(outCanvas, w, h, tSec, true, true);
      },
      onProgress: (ratio, text) => {
        exportProgress01.value = ratio;
        progressText.value = text;
      },
      signal,
    });
    return mp4Res.blob;
  }

  progressText.value = t('card.export.initSession');
  const initResp = await fetch(publicAssetUrl(`/api/explore/card-job?format=${fmtLower}&fps=${fps}`), {
    method: 'POST',
    signal,
  });
  if (!initResp.ok) {
    const err = (await initResp.json().catch(() => ({}))) as { hint?: string };
    throw new Error(err.hint || t('card.export.needLocalFfmpeg'));
  }
  const { id } = (await initResp.json()) as { id: string };
  const jobBase = publicAssetUrl(`/api/explore/card-job/${encodeURIComponent(id)}`);

  try {
    let wavBlob: Blob | undefined;
    if (fmt === 'MP4' && includeAudioInMp4.value) {
      progressText.value = t('card.export.preparingAudio');
      const speaker = wb.project.value.voices[wb.activeVoiceId.value]?.speaker ?? 'JD2';
      const { ipaAsset, continuumAsset } = await ensureRealModuleAssets(speaker);
      const audioBuf = await resolvePlaybackAudioBuffer({
        source: resolvedPlaybackId.value,
        rangeStart_s: safeRangeStart_s.value,
        rangeDuration_s: dur,
        store: wb,
        ipaAsset,
        continuumAsset,
        signal,
      });
      if (signal.aborted) throw new DOMException(t('card.export.aborted'), 'AbortError');
      if (audioBuf) {
        wavBlob = encodeAudioBufferToWavBlob(audioBuf);
      }
    }

    const batchSize = 8;
    for (let start = 0; start < totalFrames; start += batchSize) {
      const batchBlobs: Blob[] = [];
      const end = Math.min(totalFrames, start + batchSize);
      for (let i = start; i < end; i++) {
        if (signal.aborted) throw new DOMException(t('card.export.aborted'), 'AbortError');
        progressText.value = t('card.export.renderingFrame', { cur: i + 1, total: totalFrames });
        exportProgress01.value = ((i + 1) / totalFrames) * 0.85;
        const tSec = (i / totalFrames) * dur;
        await renderCardFrameToCanvas(outCanvas, w, h, tSec, true, true);
        batchBlobs.push(await canvasToPngBlob(outCanvas));
      }
      const batchResp = await fetch(`${jobBase}/frames`, {
        method: 'POST',
        body: new Blob(batchBlobs, { type: 'application/octet-stream' }),
        signal,
      });
      if (!batchResp.ok) {
        const err = (await batchResp.json().catch(() => ({}))) as { hint?: string };
        throw new Error(err.hint || t('card.export.uploadBatchFailed'));
      }
    }

    progressText.value = t('card.export.muxing', { fmt });
    exportProgress01.value = 0.92;
    const finishResp = await fetch(`${jobBase}/finish?sound=${wavBlob ? '1' : '0'}`, {
      method: 'POST',
      body: wavBlob,
      signal,
    });
    const expectedMime = fmt === 'MP4' ? 'video/mp4' : 'image/gif';
    if (!finishResp.ok || !finishResp.headers.get('content-type')?.startsWith(expectedMime)) {
      const err = (await finishResp.json().catch(() => ({}))) as { hint?: string };
      throw new Error(err.hint || t('card.export.encodeIncomplete', { fmt }));
    }
    exportProgress01.value = 1;
    return await finishResp.blob();
  } catch (err) {
    void fetch(jobBase, { method: 'DELETE' }).catch(() => {});
    throw err;
  }
}

async function runExportDownload(): Promise<void> {
  if (exporting.value) return;
  if (selectedModuleIds.value.length === 0) {
    feedbackText.value = t('card.export.needOneModule');
    return;
  }
  const fmt = session.exploreCardFormat.value;
  // Reuse already encoded preview blob if matching format & unmodified
  if (encodedPreviewBlob.value && encodedPreviewFormat.value === fmt) {
    saveEncodedPreviewDirectly();
    return;
  }

  stopRealtimePreview();
  exporting.value = true;
  exportProgress01.value = 0;
  feedbackText.value = '';
  const controller = new AbortController();
  activeExportAbort = controller;
  const [w, h] = cardDims.value;
  try {
    const blob = await generateCardMediaBlob(fmt, controller.signal);
    const ext = blob.type === 'video/webm' ? 'webm' : fmt.toLowerCase();
    triggerDownload(blob, `${cardOptions.filePrefix ?? ''}phonetic_card_${w}x${h}.${ext}`);
    wb.pushToast(t('card.export.exportedToast', { ext: ext.toUpperCase(), prefix: cardOptions.titlePrefix ?? '', w, h }), 'success');
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      feedbackText.value = t('card.export.canceledExport');
    } else {
      feedbackText.value = err instanceof Error ? err.message : t('card.export.failedRetry');
    }
  } finally {
    activeExportAbort = null;
    exporting.value = false;
    exportProgress01.value = 0;
    progressText.value = '';
  }
}

async function copyPngToClipboard(): Promise<void> {
  if (exporting.value) return;
  if (selectedModuleIds.value.length === 0) {
    feedbackText.value = t('card.export.needOneModuleCopy');
    return;
  }
  if (typeof navigator === 'undefined' || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    feedbackText.value = t('card.export.clipboardUnsupported');
    return;
  }
  stopRealtimePreview();
  exporting.value = true;
  exportProgress01.value = 0;
  feedbackText.value = '';
  const controller = new AbortController();
  activeExportAbort = controller;
  try {
    const blob = await generateCardMediaBlob('PNG', controller.signal);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    wb.pushToast(t('card.export.copiedToast', { w: cardDims.value[0], h: cardDims.value[1] }), 'success');
  } catch (err) {
    if (!(err instanceof DOMException && err.name === 'AbortError')) {
      feedbackText.value = err instanceof Error
        ? t('card.export.copyFailed', { msg: err.message })
        : t('card.export.copyFailedSimple');
    }
  } finally {
    activeExportAbort = null;
    exporting.value = false;
    exportProgress01.value = 0;
    progressText.value = '';
  }
}

async function buildEncodedSamplePreview(): Promise<void> {
  if (exporting.value || !isAnimatedFormat.value) return;
  if (selectedModuleIds.value.length === 0) {
    feedbackText.value = t('card.export.needOneModuleSample');
    return;
  }
  stopRealtimePreview();
  revokeEncodedPreview();
  exporting.value = true;
  exportProgress01.value = 0;
  feedbackText.value = '';
  const controller = new AbortController();
  activeExportAbort = controller;
  const fmt = session.exploreCardFormat.value;
  try {
    const blob = await generateCardMediaBlob(fmt, controller.signal);
    encodedPreviewBlob.value = blob;
    encodedPreviewFormat.value = fmt;
    encodedPreviewUrl.value = URL.createObjectURL(blob);
    encodedPreviewMime.value = fmt === 'MP4' ? (blob.type === 'video/webm' ? 'video/webm' : 'video/mp4') : 'image/gif';
    encodedPreviewSizeKb.value = Math.max(1, Math.round(blob.size / 1024));
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      feedbackText.value = t('card.export.canceledSample');
    } else {
      feedbackText.value = err instanceof Error ? err.message : t('card.export.sampleFailed');
    }
  } finally {
    activeExportAbort = null;
    exporting.value = false;
    exportProgress01.value = 0;
    progressText.value = '';
  }
}

// 9. Keyboard & Global Modal Coordination
function isTextInputEl(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type;
    return !['range', 'checkbox', 'radio', 'button'].includes(type);
  }
  return false;
}

function onModalKeyDown(ev: KeyboardEvent): void {
  if (!isOpen.value || wb.activeModuleGuide.value || onboarding.isActive.value || session.cardDemoNoticeOpen.value) return;
  const mod = ev.ctrlKey || ev.metaKey;
  const key = ev.key.toLowerCase();
  if (mod && !ev.altKey && !isTextInputEl(ev.target)) {
    if (key === 'z' && !ev.shiftKey) {
      ev.preventDefault();
      undoStudio();
      return;
    }
    if ((key === 'z' && ev.shiftKey) || key === 'y') {
      ev.preventDefault();
      redoStudio();
      return;
    }
  }
  if (!mod && !ev.altKey && ev.code === 'Space' && !isTextInputEl(ev.target) && !(ev.target instanceof HTMLButtonElement)) {
    ev.preventDefault();
    void toggleRealtimePreview();
  }
}

function onCardTourAction(ev: Event): void {
  const detail = (ev as CustomEvent<{
    actionId?: string;
    pageId?: string;
    done?: (ok?: boolean) => void;
  }>).detail;
  if (!detail || detail.pageId !== 'card' || !isOpen.value) return;

  if (detail.actionId === 'card-demo-split-col') {
    inspectorTab.value = 'layout';
    if (!activeLeafContext.value && layoutTree.value) {
      const first = findFirstLeaf(layoutTree.value);
      if (first) selectGridCell(first.leafId, first.moduleId);
    }
    if (activeLeafContext.value) {
      onSplitActiveLeaf('col');
      wb.pushToast(t('card.export.tourSplitToast'), 'info');
    }
    void nextTick(() => {
      window.dispatchEvent(new Event('resize'));
      detail.done?.(true);
    });
    return;
  }

  if (detail.actionId === 'card-demo-toggle-header') {
    inspectorTab.value = 'style';
    const nextState = !design.showHeader;
    onToggleShowHeader(nextState);
    wb.pushToast(
      nextState ? t('card.export.tourHeaderOnToast') : t('card.export.tourHeaderOffToast'),
      'info',
    );
    void nextTick(() => {
      window.dispatchEvent(new Event('resize'));
      detail.done?.(true);
    });
  }
}

watch(
  () => [isOpen.value, onboarding.activePageId.value, onboarding.currentStep.value?.id] as const,
  ([open, pageId, stepId]) => {
    if (!open || pageId !== 'card' || !stepId) return;
    let nextTab: InspectorTabId | null = null;
    if (stepId === 'card-layout-section' || stepId === 'card-tree-designer') nextTab = 'layout';
    else if (stepId === 'card-inspector-style') nextTab = 'style';
    else if (stepId === 'card-inspector-module') nextTab = 'module';
    if (nextTab && inspectorTab.value !== nextTab) {
      inspectorTab.value = nextTab;
      void nextTick(() => {
        window.dispatchEvent(new Event('resize'));
      });
    }
  },
);

function onExternalRequestClose(): void {
  if (session.cardDemoNoticeOpen.value) {
    dismissDemoNotice();
    return;
  }
  if (isOpen.value) closeModal();
}

// Automatically yield when user navigates from ModuleGuideModal into full-screen GuideView overlay
watch(
  () => wb.activeOverlay.value,
  (ov) => {
    if (ov !== 'none' && isOpen.value && !exporting.value) {
      closeModal();
    }
  },
);

onMounted(() => {
  window.addEventListener('vocalcut:request-close-card-studio', onExternalRequestClose);
  window.addEventListener('vocalcut:request-close-export', onExternalRequestClose);
  window.addEventListener('vocalcut:tour-action', onCardTourAction);
  window.addEventListener('keydown', onModalKeyDown);
});

const lastOpenedContext = ref('');

// Sync initial context & repaint triggers when opened or modified
watch(isOpen, (open) => {
  if (open) {
    const ctx = session.cardStudioContextSource.value || 'explore';
    const contextChanged = ctx !== lastOpenedContext.value;
    lastOpenedContext.value = ctx;
    if (ctx === 'explore') {
      playbackSource.value = 'explore';
    } else if (!userCustomizedModules.value) {
      playbackSource.value = 'auto';
    } else if (contextChanged || playbackSource.value === 'explore') {
      playbackSource.value = contextToPlaybackSource(ctx);
    }
    const suppressNotice = session.consumeSuppressDemoNotice();
    session.cardDemoNoticeOpen.value = !suppressNotice && isDemoPreviewOnly.value;
    previewBusy.value = true;
    pendingAspectReflow.value = false;
    if (cachedContinuumAsset.value?.cells.some((cell) => !cell.tractImage)) cachedContinuumAsset.value = null;
    const spk = wb.project.value.voices[wb.activeVoiceId.value]?.speaker ?? 'JD2';
    void prefetchSpeakerVowelRefs(spk).then(() => {
      if (isOpen.value) scheduleCanvasPaint();
    });
    if (!userCustomizedModules.value) {
      const nextMods = defaultModulesForContext(ctx);
      layoutTree.value = buildAutoLayoutTree(nextMods, currentAspect.value, 0);
      const first = findFirstLeaf(layoutTree.value);
      selectedLeafId.value = first?.leafId ?? null;
      selectedModuleId.value = first?.moduleId ?? null;
    }
    syncDurationToSource();
    void nextTick(async () => {
      await runCanvasPaint();
      previewBusy.value = false;
    });
  } else {
    session.cardDemoNoticeOpen.value = false;
    stopRealtimePreview();
    revokeEncodedPreview();
    previewTrailTrackerA.reset();
    previewTrailTrackerB.reset();
    draggingModuleId.value = null;
    hoverDropTarget.value = null;
  }
});

watch(
  [
    layoutTree,
    () => JSON.stringify(design),
    titleOverride,
    () => signature?.formatted.value,
    cardDims,
    () => session.exploreCardFormat.value,
    () => session.exploreMode.value,
    () => session.exploreActiveCaseId.value,
    () => session.exploreWordLabel.value,
    () => session.exploreIpaLabel.value,
    previewTime_s,
    resolvedPlaybackId,
    safeRangeStart_s,
    safeDuration_s,
    wb.resolvedColorMode,
    wb.paletteId,
    wb.customAccentHex,
    wb.anatomyAppearance,
    wb.surfaceStyle,
    wb.engineStatus,
    panelSnapshots.ipa,
    panelSnapshots.continuum,
    panelSnapshots.mixer,
    panelSnapshots.arranger,
    panelSnapshots.synthesis,
    panelSnapshots.dialect,
    m27Session.rows,
    m27Session.spectrogramCache,
    currentLocale,
  ],
  () => {
    revokeEncodedPreview();
    if (isOpen.value) scheduleCanvasPaint();
  },
);

watch(
  () => session.exploreActiveCaseId.value,
  () => {
    titleOverride.value = '';
  },
);

onBeforeUnmount(() => {
  unmounted = true;
  activeExportAbort?.abort();
  window.removeEventListener('vocalcut:request-close-card-studio', onExternalRequestClose);
  window.removeEventListener('vocalcut:request-close-export', onExternalRequestClose);
  window.removeEventListener('vocalcut:tour-action', onCardTourAction);
  window.removeEventListener('keydown', onModalKeyDown);
  stopRealtimePreview();
  revokeEncodedPreview();
  void previewAudioCtx?.close();
  if (paintRafId) cancelAnimationFrame(paintRafId);
  offscreenRendererSeq++;
  offscreenRendererPromise = null;
  offscreenRenderer?.destroy();
  offscreenRenderer = null;
  poseCache.clear();
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="isOpen"
      class="export-modal-mask"
      role="dialog"
      aria-modal="true"
      :aria-label="cardTitle"
      @click.self="closeModal"
    >
      <div class="export-modal-card phonetic-card-studio">
        <!-- Header -->
        <header class="p-head studio-head" data-tour="card-header">
          <div class="head-left">
            <strong>{{ cardTitle }}</strong>
            <span class="mono muted dim-pill">{{ cardDims[0] }} × {{ cardDims[1] }} px</span>
            <span class="muted head-tip">{{ t('card.studio.headTip') }}</span>
          </div>
          <div class="head-actions">
            <button
              type="button"
              class="btn sm icon-only"
              :title="t('card.studio.undoTitle')"
              :aria-label="t('card.studio.undoLabel')"
              :disabled="!undoStack.length || exporting"
              @click="undoStudio"
            >
              <IconSvg name="undo" :size="13" />
            </button>
            <button
              type="button"
              class="btn sm icon-only"
              :title="t('card.studio.redoTitle')"
              :aria-label="t('card.studio.redoLabel')"
              :disabled="!redoStack.length || exporting"
              @click="redoStudio"
            >
              <IconSvg name="redo" :size="13" />
            </button>
            <button type="button" class="btn sm" :disabled="exporting" @click="matchCurrentWorkspaceModules">
              {{ t('card.studio.loadWorkspaceBtn') }}
            </button>
            <span data-tour="card-guide-btn">
              <ModuleGuideButton module-id="card" size="sm" />
            </span>
            <button type="button" class="btn sm icon-only" :aria-label="t('common.close')" :disabled="exporting" @click="closeModal">
              <IconSvg name="close" :size="14" />
            </button>
          </div>
        </header>

        <!-- 3-Column Resizable Studio Body -->
        <div class="studio-body-flex">
          <!-- LEFT: Visual Module Gallery -->
          <div class="gallery-col" data-tour="card-gallery" :style="{ width: `${galleryWidth}px` }">
            <CardModuleGallery
              :selected-ids="selectedModuleIds"
              :has-any-slots="hasAnySlots"
              @toggle="toggleModule"
              @apply-preset="applyModulePreset"
              @drag-module-start="onGalleryDragStart"
              @drag-module-end="onGalleryDragEnd"
            />
          </div>

          <SplitPane
            v-model="galleryWidth"
            direction="vertical"
            :min="240"
            :max="420"
            :default-value="294"
            :title="t('card.studio.resizeGalleryTitle')"
          />

          <!-- CENTER: Interactive Split-Tree Canvas & Adaptive Timeline Player -->
          <section class="canvas-workspace">
            <div v-if="isDemoPreviewOnly" class="demo-preview-banner" role="status">
              <div class="demo-banner-main">
                <IconSvg name="info" :size="14" />
                <span>
                  {{ t('card.demo.banner') }}
                </span>
              </div>
              <button type="button" class="btn xs" @click="reopenDemoNotice">
                {{ t('card.demo.goBtn') }}
              </button>
            </div>

            <div class="stage-toolbar" data-tour="card-stage-toolbar">
              <div class="toolbar-left">
                <button type="button" class="btn xs" :disabled="!selectedModuleIds.length" @click="autoReflowModules">
                  <IconSvg name="grid" :size="12" />
                  <span>{{ t('card.stage.autoReflow') }}</span>
                </button>
                <button type="button" class="btn xs" :disabled="!hasAnySlots" @click="equalizeGridRatios">
                  <span>{{ t('card.stage.equalize') }}</span>
                </button>
                <button
                  v-if="hasEmptySlots"
                  type="button"
                  class="btn xs"
                  :title="t('card.stage.stripEmptyTitle')"
                  @click="onStripAllEmptySlots"
                >
                  <span>{{ t('card.stage.stripEmpty') }}</span>
                </button>
              </div>

              <div v-if="hasTractModule" class="toolbar-right">
                <span class="muted toolbar-mode-label">{{ t('card.stage.canvasOp') }}</span>
                <div class="seg mode-seg" role="radiogroup" :aria-label="t('card.stage.canvasOpAria')">
                  <button
                    type="button"
                    :class="{ active: fineLayer === 'none' }"
                    :title="t('card.stage.modeDragTitle')"
                    @click="fineLayer = 'none'"
                  >
                    {{ t('card.stage.modeDrag') }}
                  </button>
                  <button
                    v-if="hasTractModule"
                    type="button"
                    :class="{ active: fineLayer === 'a' }"
                    :title="t('card.stage.modePanATitle')"
                    @click="fineLayer = 'a'"
                  >
                    {{ session.exploreMode.value === 'compare' ? t('card.stage.modePanA') : t('card.stage.modePan') }}
                  </button>
                  <button
                    v-if="hasTractModule && session.exploreMode.value === 'compare'"
                    type="button"
                    :class="{ active: fineLayer === 'b' }"
                    :title="t('card.stage.modePanBTitle')"
                    @click="fineLayer = 'b'"
                  >
                    {{ t('card.stage.modePanB') }}
                  </button>
                </div>
                <button
                  v-if="fineLayer !== 'none'"
                  type="button"
                  class="btn xs"
                  @click="resetFineLayer"
                >
                  {{ t('card.stage.reset') }}
                </button>
              </div>
            </div>

            <!-- Main Stage Viewport -->
            <div
              class="stage-viewport"
              data-tour="card-canvas"
              @dragover="onStageDragOver"
              @dragleave="onStageDragLeave"
              @drop="onStageDrop"
            >
              <!-- Real Encoded Sample Preview Mode -->
              <div v-if="encodedPreviewUrl" class="encoded-sample-wrap">
                <div class="encoded-banner">
                  <span>{{ t('card.stage.encodedBanner', { kb: encodedPreviewSizeKb }) }}</span>
                  <button type="button" class="btn xs primary" @click="saveEncodedPreviewDirectly">
                    <IconSvg name="download" :size="12" />
                    <span>{{ t('card.stage.saveEncodedDirect') }}</span>
                  </button>
                  <button type="button" class="btn xs" @click="revokeEncodedPreview">{{ t('card.stage.backToCanvas') }}</button>
                </div>
                <video
                  v-if="encodedPreviewMime === 'video/mp4' || encodedPreviewMime === 'video/webm'"
                  :src="encodedPreviewUrl"
                  controls
                  autoplay
                  loop
                  class="encoded-media"
                />
                <img v-else :src="encodedPreviewUrl" :alt="t('card.stage.gifAlt')" class="encoded-media" />
              </div>

              <!-- Live Interactive Canvas + Non-Obstructing Split-Tree Overlay -->
              <div
                v-else
                class="canvas-frame"
                :style="{ aspectRatio: `${cardDims[0]} / ${cardDims[1]}` }"
              >
                <canvas
                  ref="previewCanvas"
                  class="live-card-canvas"
                  :class="{ 'fine-pan-cursor': fineLayer !== 'none' }"
                  @pointerdown="startFinePan"
                />

                <!-- Interactive Slot Selection, Whole-Card Drag & Resizable Gutters -->
                <div
                  v-if="renderedGeometry && fineLayer === 'none'"
                  class="interactive-overlay"
                >
                  <div
                    v-for="mb in renderedGeometry.moduleBoxes"
                    :key="mb.leafId"
                    class="slot-box"
                    :class="{
                      'is-dragging': mb.moduleId !== null && draggingModuleId === mb.moduleId,
                      'is-selected': activeLeafId === mb.leafId,
                      'is-empty-slot': mb.moduleId === null,
                    }"
                    :style="pctStyle(mb)"
                    :title="
                      mb.moduleId === 'tract-profile'
                        ? t('card.stage.slotTitleTract')
                        : mb.moduleId
                          ? t('card.stage.slotTitleModule')
                          : t('card.stage.slotTitleEmpty')
                    "
                    @pointerdown="onSlotBodyPointerDown(mb, $event)"
                    @wheel="onSlotWheel(mb, $event)"
                    @dblclick="mb.moduleId === 'tract-profile' && resetTractFraming()"
                  >
                    <!-- Bottom-right compact floating action (never obscures module titles or badges!) -->
                    <div class="slot-corner-actions">
                      <button
                        v-if="mb.moduleId"
                        type="button"
                        class="btn xs icon-only slot-action-chip"
                        :title="t('card.stage.removeModuleTitle')"
                        :aria-label="t('card.stage.removeModuleAria')"
                        @pointerdown.stop
                        @click.stop="toggleModule(mb.moduleId)"
                      >
                        <IconSvg name="close" :size="11" />
                      </button>
                      <button
                        v-else
                        type="button"
                        class="btn xs icon-only slot-action-chip"
                        :title="t('card.stage.deleteSlotTitle')"
                        :aria-label="t('card.stage.deleteSlotAria')"
                        @pointerdown.stop
                        @click.stop="onRemoveLeafSlot(mb.leafId)"
                      >
                        <IconSvg name="trash" :size="11" />
                      </button>
                    </div>
                  </div>

                  <!-- Resizable Horizontal & Vertical Split Gutters (DOM-ordered above slot-box) -->
                  <div
                    v-for="g in renderedGeometry.gutters"
                    :key="g.id"
                    class="card-gutter"
                    :class="[g.dir === 'row' ? 'is-col-resize' : 'is-row-resize', { active: activeGutterId === g.id }]"
                    :style="pctStyle(g)"
                    :title="g.dir === 'row' ? t('card.stage.gutterColTitle') : t('card.stage.gutterRowTitle')"
                    @pointerdown="startGutterDrag(g, $event)"
                    @dblclick.stop="equalizeGridRatios"
                  >
                    <i class="gutter-pill" />
                  </div>

                  <!-- Snap-to-Slot Highlight Indicator (DOM-ordered on top) -->
                  <div
                    v-if="dropPreviewRectStyle"
                    class="snap-zone-indicator"
                    :style="dropPreviewRectStyle"
                  >
                    <span>{{ dropZoneLabel }}</span>
                  </div>
                </div>

                <div v-if="previewBusy" class="stage-busy-mask" role="status">{{ t('card.stage.rendering') }}</div>
              </div>
            </div>

            <!-- Adaptive Timeline & Frame Picker Bar -->
            <div class="dynamic-bar" data-tour="card-timeline">
              <div class="dyn-top-row">
                <button
                  type="button"
                  class="btn sm"
                  :class="{ primary: isAnimatedFormat }"
                  :disabled="exporting || selectedModuleIds.length === 0"
                  @click="toggleRealtimePreview"
                >
                  <IconSvg :name="isPlayingPreview ? 'pause' : 'play'" :size="12" />
                  <span>{{ playBtnLabel }}</span>
                </button>

                <input
                  type="range"
                  class="dyn-scrubber"
                  min="0"
                  :max="safeDuration_s"
                  step="0.02"
                  :value="Math.min(previewTime_s, safeDuration_s)"
                  :style="{ '--fill': scrubberFillPct }"
                  :aria-label="t('card.player.scrubberAria')"
                  @input="stopRealtimePreview(); previewTime_s = Number(($event.target as HTMLInputElement).value)"
                />
                <span class="mono muted dyn-clock">
                  {{ previewTime_s.toFixed(2) }}s / {{ safeDuration_s.toFixed(2) }}s
                </span>

                <label v-if="isAnimatedFormat" class="dyn-chk">
                  <input v-model="loopPreview" type="checkbox" />
                  <span>{{ t('card.player.loop') }}</span>
                </label>

                <button
                  v-if="isAnimatedFormat"
                  type="button"
                  class="btn xs"
                  :disabled="exporting || selectedModuleIds.length === 0"
                  :title="t('card.player.samplePreviewTitle')"
                  @click="buildEncodedSamplePreview"
                >
                  <IconSvg name="eye" :size="12" />
                  <span>{{ t('card.player.samplePreviewBtn') }}</span>
                </button>
              </div>

              <div class="dyn-source-row">
                <label class="dyn-inline-field dyn-source-select">
                  <span>{{ t('card.player.sourceLabel') }}</span>
                  <CustomSelect
                    size="xs"
                    style="flex: 1"
                    :model-value="playbackSource"
                    :options="playbackSourceOptions"
                    @update:model-value="(v) => (playbackSource = v as CardPlaybackSourceId)"
                  />
                </label>

                <span v-if="!isAnimatedFormat" class="muted static-frame-hint">
                  {{ t('card.player.staticHint') }}
                </span>

                <template v-else>
                  <label v-if="activeSourceMeta?.fixedTimeline" class="dyn-inline-field">
                    <span>{{ t('card.player.rangeStart') }}</span>
                    <input
                      :value="safeRangeStart_s"
                      type="number"
                      class="inp mono xs-num"
                      min="0"
                      :max="Math.max(0, maxTrimEnd_s - 0.3)"
                      step="0.1"
                      @change="commitRangeStart(($event.target as HTMLInputElement).value)"
                    />
                  </label>

                  <label class="dyn-inline-field">
                    <span>{{ t('card.player.duration') }}</span>
                    <input
                      :value="safeDuration_s"
                      type="number"
                      class="inp mono xs-num"
                      min="0.6"
                      :max="maxAllowedDuration_s"
                      step="0.1"
                      @change="commitDuration(($event.target as HTMLInputElement).value)"
                    />
                  </label>

                  <div class="dur-presets">
                    <button
                      v-for="sec in [2, 3, 4, 6]"
                      :key="sec"
                      type="button"
                      class="btn xs mono dur-chip"
                      :class="{ active: Math.abs(safeDuration_s - sec) < 0.05 }"
                      @click="commitDuration(String(sec))"
                    >
                      {{ sec }}s
                    </button>
                    <button
                      v-if="activeSourceMeta?.fixedTimeline"
                      type="button"
                      class="btn xs dur-chip"
                      @click="syncDurationToSource"
                    >
                      {{ t('card.player.fullClip', { sec: activeSourceMeta.naturalDuration_s }) }}
                    </button>
                  </div>
                </template>
              </div>
            </div>
          </section>

          <SplitPane
            v-model="inspectorWidth"
            direction="vertical"
            :invert="true"
            :min="292"
            :max="480"
            :default-value="346"
            :title="t('card.studio.resizeInspectorTitle')"
          />

          <!-- RIGHT: 3-Tab Structured Inspector + Fixed Export Footer -->
          <aside class="inspector-pane" data-tour="card-inspector-panel" :style="{ width: `${inspectorWidth}px` }">
            <div class="inspector-tabs-bar">
              <div class="seg inspector-seg" role="tablist" :aria-label="t('card.inspector.aria')">
                <button
                  type="button"
                  role="tab"
                  :class="{ active: inspectorTab === 'layout' }"
                  :aria-selected="inspectorTab === 'layout'"
                  @click="inspectorTab = 'layout'"
                >
                  <IconSvg name="layout" :size="12" />
                  <span>{{ t('card.inspector.tabLayout') }}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  :class="{ active: inspectorTab === 'style' }"
                  :aria-selected="inspectorTab === 'style'"
                  @click="inspectorTab = 'style'"
                >
                  <IconSvg name="palette" :size="12" />
                  <span>{{ t('card.inspector.tabStyle') }}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  :class="{ active: inspectorTab === 'module' }"
                  :aria-selected="inspectorTab === 'module'"
                  @click="inspectorTab = 'module'"
                >
                  <IconSvg name="sliders" :size="12" />
                  <span>{{ t('card.inspector.tabModule') }}</span>
                </button>
              </div>
            </div>

            <div
              class="inspector-scroll"
              :data-tour="
                inspectorTab === 'style'
                  ? 'card-style-section'
                  : inspectorTab === 'module'
                    ? 'card-module-section'
                    : undefined
              "
            >
              <!-- TAB 1: Aspect Ratio & Nested Split-Tree Designer -->
              <template v-if="inspectorTab === 'layout'">
                <fieldset data-tour="card-layout-section">
                  <legend>{{ t('card.ratio.legend') }}</legend>
                  <div class="ratio-grid">
                    <button
                      v-for="rc in ratioChips"
                      :key="rc.id"
                      type="button"
                      class="btn xs ratio-choice"
                      :class="{ active: ratioPreset === rc.id }"
                      @click="selectRatioPreset(rc.id)"
                    >
                      {{ rc.label }}
                    </button>
                  </div>
                  <div class="dim-inputs-row">
                    <label class="dim-box">
                      <span>{{ t('card.ratio.width') }}</span>
                      <input
                        :value="cardDims[0]"
                        type="number"
                        class="inp mono"
                        min="360"
                        max="3840"
                        step="10"
                        @change="updateCustomDim('w', Number(($event.target as HTMLInputElement).value))"
                      />
                    </label>
                    <button
                      type="button"
                      class="btn xs icon-only"
                      :title="t('card.ratio.swapTitle')"
                      :aria-label="t('card.ratio.swapTitle')"
                      @click="swapCardOrientation"
                    >
                      <IconSvg name="refresh" :size="12" />
                    </button>
                    <label class="dim-box">
                      <span>{{ t('card.ratio.height') }}</span>
                      <input
                        :value="cardDims[1]"
                        type="number"
                        class="inp mono"
                        min="360"
                        max="3840"
                        step="10"
                        @change="updateCustomDim('h', Number(($event.target as HTMLInputElement).value))"
                      />
                    </label>
                  </div>
                  <div v-if="pendingAspectReflow" class="aspect-reflow-banner">
                    <span>{{ t('card.ratio.reflowNotice') }}</span>
                    <button type="button" class="btn xs primary" @click="applyAspectReflowNow">{{ t('card.ratio.reflowAction') }}</button>
                  </div>
                  <small class="muted hint-line">
                    {{ t('card.ratio.hint') }}
                  </small>
                </fieldset>

                <fieldset class="grid-designer" data-tour="card-tree-designer">
                  <legend class="legend-with-badge">
                    <span>{{ t('card.grid.legend') }}</span>
                    <span class="structure-tag" :class="{ nested: isNestedTree }">
                      {{ isNestedTree ? t('card.grid.tagNested') : t('card.grid.tagGrid') }}
                    </span>
                  </legend>

                  <!-- Quick Row Count / Equalize -->
                  <div class="grid-top-bar">
                    <span class="muted">{{ t('card.grid.rowCountLabel') }}</span>
                    <div class="seg grid-count-seg" role="radiogroup" :aria-label="t('card.grid.rowCountAria')">
                      <button
                        v-for="rCount in [1, 2, 3, 4, 5]"
                        :key="rCount"
                        type="button"
                        :class="{ active: !isNestedTree && rowGrid.length === rCount }"
                        @click="onChangeRowCount(rCount)"
                      >
                        {{ t('card.grid.rowCountUnit', { count: rCount }) }}
                      </button>
                    </div>
                    <button type="button" class="btn xs" :title="t('card.grid.equalizeTitle')" @click="equalizeGridRatios">
                      {{ t('card.grid.equalizeBtn') }}
                    </button>
                  </div>

                  <!-- Standard 2D Grid Per-Row Col Quick Controls (hidden in nested mode so nested structure is never flattened!) -->
                  <div v-if="!isNestedTree && rowGrid.length > 0" class="grid-rows-compact">
                    <div v-for="(row, rIdx) in rowGrid" :key="row.rowId" class="grid-row-line">
                      <span class="grid-row-title">
                        {{ t('card.grid.rowLabel', { index: rIdx + 1 }) }}
                        <small v-if="rowGrid.length >= 2" class="mono muted">
                          · {{ Math.round(row.rowRatio * 100) }}%
                        </small>
                      </span>
                      <div class="grid-col-pills" role="radiogroup" :aria-label="t('card.grid.rowColsAria', { index: rIdx + 1 })">
                        <button
                          v-for="cCount in (row.cells.length > 4 ? [1, 2, 3, 4, row.cells.length] : [1, 2, 3, 4])"
                          :key="cCount"
                          type="button"
                          class="btn xs"
                          :class="{ active: row.cells.length === cCount }"
                          @click="onChangeRowCols(rIdx, cCount)"
                        >
                          {{ t('card.grid.colCountUnit', { count: cCount }) }}
                        </button>
                      </div>
                    </div>
                  </div>
                  <small v-else-if="isNestedTree" class="muted hint-line">
                    {{ t('card.grid.nestedHint') }}
                  </small>
                </fieldset>

                <fieldset>
                  <legend>{{ t('card.preset.legend') }}</legend>
                  <div class="two-cols">
                    <button type="button" class="btn sm" @click="saveUserCardPreset">{{ t('card.preset.save') }}</button>
                    <button type="button" class="btn sm" :disabled="!hasSavedUserPreset" @click="loadUserCardPreset">
                      {{ t('card.preset.load') }}
                    </button>
                  </div>
                  <small class="muted hint-line">{{ t('card.preset.hint') }}</small>
                </fieldset>
              </template>

              <!-- TAB 2: Palette, Skin, Typography, Title & Signature -->
              <template v-else-if="inspectorTab === 'style'">
                <fieldset>
                  <legend>{{ t('card.style.legend') }}</legend>
                  <label>
                    <span>{{ t('card.style.colorLabel') }}</span>
                    <CustomSelect
                      size="sm"
                      :model-value="design.colorPreset"
                      :options="cardColorOptions"
                      @update:model-value="(v) => { pushHistorySnapshot('color'); design.colorPreset = v as CardColorPresetId; }"
                    />
                  </label>
                  <div class="swatch-preview-strip" aria-hidden="true">
                    <span
                      v-for="(col, idx) in colorPreviewSwatches"
                      :key="idx"
                      class="swatch-dot"
                      :style="{ background: col }"
                    />
                    <small class="muted">{{ t('card.style.swatchHint') }}</small>
                  </div>
                  <label>
                    <span>{{ t('card.style.skinLabel') }}</span>
                    <CustomSelect
                      size="sm"
                      :model-value="design.skinChoice"
                      :options="cardSkinOptions"
                      @update:model-value="(v) => { pushHistorySnapshot('skin'); design.skinChoice = v as CardSkinChoice; }"
                    />
                  </label>
                  <label>
                    <span>{{ t('card.style.fontLabel') }}</span>
                    <CustomSelect
                      size="sm"
                      :model-value="design.font"
                      :options="fontOptions"
                      @update:model-value="(v) => { pushHistorySnapshot('font'); design.font = v as CardFontId; }"
                    />
                  </label>
                  <CompactSlider
                    :label="t('card.style.textScale')"
                    :model-value="Math.round(design.textScale * 100)"
                    :min="68"
                    :max="148"
                    :step="2"
                    :decimals="0"
                    unit="%"
                    :default-value="100"
                    @update:model-value="(v) => { pushHistoryDebounced('text-scale'); design.textScale = Number((v / 100).toFixed(2)); }"
                  />
                </fieldset>

                <fieldset>
                  <legend>{{ t('card.style.headerLegend') }}</legend>
                  <label class="inline-chk">
                    <input
                      :checked="design.showHeader"
                      type="checkbox"
                      @change="onToggleShowHeader(($event.target as HTMLInputElement).checked)"
                    />
                    <span>{{ t('card.style.showHeader') }}</span>
                  </label>
                  <template v-if="design.showHeader">
                    <div class="title-input-row">
                      <input
                        v-model="titleOverride"
                        class="inp"
                        maxlength="84"
                        :placeholder="t('card.style.titlePlaceholder')"
                      />
                      <button
                        type="button"
                        class="btn xs"
                        :title="t('card.style.fillTitleTip')"
                        @click="fillSuggestedTitle"
                      >
                        {{ t('card.style.fillTitleBtn') }}
                      </button>
                    </div>
                    <CompactSlider
                      :label="t('card.style.titleScale')"
                      :model-value="Math.round(design.titleScale * 100)"
                      :min="72"
                      :max="150"
                      :step="2"
                      :decimals="0"
                      unit="%"
                      :default-value="100"
                      @update:model-value="(v) => { pushHistoryDebounced('title-scale'); design.titleScale = Number((v / 100).toFixed(2)); }"
                    />
                  </template>
                </fieldset>

                <fieldset>
                  <legend>{{ signature ? signature.heading : t('card.signature.fallbackHeading') }}</legend>
                  <label v-if="signature" class="inline-chk">
                    <input v-model="signature.enabled.value" type="checkbox" />
                    <span>{{ t('card.signature.enable') }}</span>
                  </label>
                  <template v-if="signature?.enabled.value">
                    <label>
                      <span>{{ t('card.signature.platformLabel') }}</span>
                      <CustomSelect
                        size="sm"
                        :aria-label="t('card.signature.platformLabel')"
                        :model-value="signature.platformPreset.value"
                        :options="signature.platformOptions"
                        @update:model-value="(v) => { if (signature) signature.platformPreset.value = String(v); }"
                      />
                    </label>
                    <label v-if="signature.platformPreset.value === signature.customPlatformValue">
                      <span>{{ t('card.signature.customPlatformLabel') }}</span>
                      <input
                        v-model="signature.customPlatform.value"
                        type="text"
                        class="inp"
                        maxlength="24"
                        :placeholder="t('card.signature.customPlatformPlaceholder')"
                      />
                    </label>
                    <label>
                      <span>{{ t('card.signature.nicknameLabel', { prefix: signature.prefix.value }) }}</span>
                      <div class="card-nick-group">
                        <span class="nick-prefix mono" :title="signature.prefix.value">{{ signature.prefix.value }}</span>
                        <input
                          v-model="signature.nickname.value"
                          type="text"
                          class="inp"
                          maxlength="48"
                          :placeholder="t('card.signature.nicknamePlaceholder')"
                        />
                      </div>
                    </label>
                  </template>
                  <label class="inline-chk">
                    <input v-model="design.showTechFootnote" type="checkbox" />
                    <span>{{ t('card.signature.showTechFootnote') }}</span>
                  </label>
                </fieldset>
              </template>

              <!-- TAB 3: Selected Module Specific Options -->
              <template v-else>
                <div v-if="!hasAnyModuleOptions" class="module-empty-tip muted">
                  {{ t('card.moduleOpts.empty') }}
                </div>

                <fieldset v-if="hasTractModule" :class="{ 'focused-sec': selectedModuleId === 'tract-profile' }">
                  <legend>{{ t('card.moduleOpts.tractLegend') }}</legend>
                  <label>
                    <span>{{ t('card.moduleOpts.tractView') }}</span>
                    <CustomSelect
                      size="sm"
                      :model-value="design.tractView"
                      :options="tractViewOptions"
                      @update:model-value="(v) => { pushHistorySnapshot('tract-view'); design.tractView = v as 'sagittal' | 'model'; }"
                    />
                  </label>
                  <CompactSlider
                    :label="t('card.moduleOpts.tractZoom')"
                    :model-value="Math.round(design.tractZoom * 100)"
                    :min="50"
                    :max="320"
                    :step="4"
                    :decimals="0"
                    unit="%"
                    :default-value="100"
                    @update:model-value="(v) => { pushHistoryDebounced('tract-zoom'); design.tractZoom = Number((v / 100).toFixed(2)); }"
                  />
                  <label class="inline-chk">
                    <input v-model="design.showFullHead" type="checkbox" />
                    <span>{{ t('card.moduleOpts.showFullHead') }}</span>
                  </label>
                  <label class="inline-chk">
                    <input v-model="design.showOrientationCompass" type="checkbox" />
                    <span>{{ t('card.moduleOpts.showCompass') }}</span>
                  </label>
                  <div class="two-cols">
                    <button type="button" class="btn xs" @click="fineLayer = fineLayer === 'a' ? 'none' : 'a'">
                      {{ fineLayer === 'a' ? t('card.moduleOpts.endPan') : t('card.moduleOpts.startPan') }}
                    </button>
                    <button type="button" class="btn xs" @click="resetTractFraming">{{ t('card.moduleOpts.resetFraming') }}</button>
                  </div>
                </fieldset>

                <fieldset v-if="hasSynthModule" :class="{ 'focused-sec': selectedModuleId === 'synth-timeline' }">
                  <legend>{{ t('card.moduleOpts.synthLegend') }}</legend>
                  <div class="two-cols">
                    <label class="inline-chk">
                      <input
                        :checked="design.synthTracks.syllables"
                        type="checkbox"
                        @change="toggleSynthTrack('syllables', ($event.target as HTMLInputElement).checked)"
                      />
                      <span>{{ t('card.moduleOpts.trackSyllables') }}</span>
                    </label>
                    <label class="inline-chk">
                      <input
                        :checked="design.synthTracks.phones"
                        type="checkbox"
                        @change="toggleSynthTrack('phones', ($event.target as HTMLInputElement).checked)"
                      />
                      <span>{{ t('card.moduleOpts.trackPhones') }}</span>
                    </label>
                    <label class="inline-chk">
                      <input
                        :checked="design.synthTracks.phonation"
                        type="checkbox"
                        @change="toggleSynthTrack('phonation', ($event.target as HTMLInputElement).checked)"
                      />
                      <span>{{ t('card.moduleOpts.trackPhonation') }}</span>
                    </label>
                    <label class="inline-chk">
                      <input
                        :checked="design.synthTracks.f0"
                        type="checkbox"
                        @change="toggleSynthTrack('f0', ($event.target as HTMLInputElement).checked)"
                      />
                      <span>{{ t('card.moduleOpts.trackF0') }}</span>
                    </label>
                    <label class="inline-chk">
                      <input
                        :checked="design.synthTracks.pressure"
                        type="checkbox"
                        @change="toggleSynthTrack('pressure', ($event.target as HTMLInputElement).checked)"
                      />
                      <span>{{ t('card.moduleOpts.trackPressure') }}</span>
                    </label>
                    <label class="inline-chk">
                      <input
                        :checked="design.synthTracks.waveform"
                        type="checkbox"
                        @change="toggleSynthTrack('waveform', ($event.target as HTMLInputElement).checked)"
                      />
                      <span>{{ t('card.moduleOpts.trackWaveform') }}</span>
                    </label>
                  </div>
                </fieldset>

                <fieldset
                  v-if="hasCrossLipModule || hasGlottisModule || hasReconModule || hasVowelModule || hasContinuumModule"
                  :class="{
                    'focused-sec':
                      selectedModuleId === 'cross-lip' ||
                      selectedModuleId === 'continuum-grid' ||
                      selectedModuleId === 'glottis-model' ||
                      selectedModuleId === 'm27-reconstruct' ||
                      selectedModuleId === 'vowel-space',
                  }"
                >
                  <legend>{{ t('card.moduleOpts.subLayoutLegend') }}</legend>

                  <div v-if="hasContinuumModule" class="sub-dir-field">
                    <span>{{ t('card.moduleOpts.continuumLayout', { count: continuumCellCount }) }}</span>
                    <div class="seg sub-dir-seg" role="group" :aria-label="t('card.moduleOpts.continuumLayoutAria')">
                      <button
                        v-for="opt in continuumLayoutOptions"
                        :key="opt.id"
                        type="button"
                        :class="{ active: (design.continuumGridLayout?.axis ?? 'auto') === opt.id }"
                        :aria-pressed="(design.continuumGridLayout?.axis ?? 'auto') === opt.id"
                        @click="setContinuumLayout(opt.id)"
                      >{{ opt.label }}</button>
                    </div>
                    <label v-if="design.continuumGridLayout" class="continuum-dimension">
                      <span>{{ design.continuumGridLayout.axis === 'rows' ? t('card.moduleOpts.rowsLabel') : t('card.moduleOpts.colsLabel') }}</span>
                      <input
                        type="number"
                        class="inp mono"
                        min="1"
                        :max="continuumCellCount"
                        step="1"
                        required
                        :value="continuumLayoutCount"
                        @change="setContinuumLayoutCount"
                      />
                    </label>
                  </div>

                  <div v-if="hasCrossLipModule" class="sub-dir-field">
                    <span>{{ t('card.moduleOpts.crossLipLayout') }}</span>
                    <div class="seg sub-dir-seg" role="radiogroup" :aria-label="t('card.moduleOpts.crossLipLayout')">
                      <button
                        v-for="opt in subPaneDirOptions"
                        :key="opt.id"
                        type="button"
                        :class="{ active: design.crossLipDirection === opt.id }"
                        @click="design.crossLipDirection = opt.id"
                      >
                        {{ opt.label }}
                      </button>
                    </div>
                  </div>

                  <div
                    v-if="hasGlottisModule || (hasReconModule && design.showReconGlottis)"
                    class="sub-dir-field"
                  >
                    <span>{{ t('card.moduleOpts.glottisLayout') }}</span>
                    <div class="seg sub-dir-seg" role="radiogroup" :aria-label="t('card.moduleOpts.glottisLayout')">
                      <button
                        v-for="opt in subPaneDirOptions"
                        :key="opt.id"
                        type="button"
                        :class="{ active: design.glottisDirection === opt.id }"
                        @click="design.glottisDirection = opt.id"
                      >
                        {{ opt.label }}
                      </button>
                    </div>
                  </div>

                  <label v-if="hasReconModule" class="inline-chk">
                    <input v-model="design.showReconGlottis" type="checkbox" />
                    <span>{{ t('card.moduleOpts.showReconGlottis') }}</span>
                  </label>
                  <label v-if="hasVowelModule" class="inline-chk">
                    <input v-model="design.showVowelReferenceCloud" type="checkbox" />
                    <span>{{ t('card.moduleOpts.showVowelCloud') }}</span>
                  </label>
                </fieldset>
              </template>
            </div>

            <!-- Unified Export Footer -->
            <footer class="export-footer" data-tour="card-export-footer">
              <div class="seg fmt-seg" role="radiogroup" :aria-label="t('card.export.formatAria')">
                <button
                  v-for="fmt in (['PNG', 'MP4', 'GIF'] as const)"
                  :key="fmt"
                  type="button"
                  :class="{ active: session.exploreCardFormat.value === fmt }"
                  @click="session.exploreCardFormat.value = fmt"
                >
                  {{ fmt === 'PNG' ? t('card.export.fmtPng') : fmt === 'MP4' ? t('card.export.fmtMp4') : t('card.export.fmtGif') }}
                </button>
              </div>

              <div v-if="session.exploreCardFormat.value === 'MP4'" class="fmt-extra-row">
                <label class="inline-chk">
                  <input v-model="includeAudioInMp4" type="checkbox" />
                  <span>{{ t('card.export.includeAudio') }}</span>
                </label>
                <div class="fps-pills mono">
                  <button type="button" class="btn xs" :class="{ active: mp4Fps === 24 }" @click="mp4Fps = 24">24fps</button>
                  <button type="button" class="btn xs" :class="{ active: mp4Fps === 30 }" @click="mp4Fps = 30">30fps</button>
                </div>
              </div>

              <div v-else-if="session.exploreCardFormat.value === 'GIF'" class="fmt-extra-row">
                <span class="muted fmt-sub-lbl">{{ t('card.export.gifFpsLabel') }}</span>
                <div class="fps-pills mono">
                  <button type="button" class="btn xs" :class="{ active: gifFps === 12 }" @click="gifFps = 12">12fps</button>
                  <button type="button" class="btn xs" :class="{ active: gifFps === 15 }" @click="gifFps = 15">15fps</button>
                  <button type="button" class="btn xs" :class="{ active: gifFps === 20 }" @click="gifFps = 20">20fps</button>
                </div>
              </div>

              <div class="export-cta-row">
                <button
                  v-if="session.exploreCardFormat.value === 'PNG' && !exporting"
                  type="button"
                  class="btn export-copy-action"
                  :disabled="previewBusy || selectedModuleIds.length === 0"
                  :title="t('card.export.copyPngTitle')"
                  @click="copyPngToClipboard"
                >
                  <IconSvg name="copy" :size="13" />
                  <span>{{ t('card.export.copyPng') }}</span>
                </button>

                <button
                  v-if="!exporting"
                  type="button"
                  class="btn primary export-submit"
                  :disabled="previewBusy || selectedModuleIds.length === 0"
                  @click="runExportDownload"
                >
                  <IconSvg name="download" :size="14" />
                  <span>
                    {{
                      session.exploreCardFormat.value === 'PNG' && previewTime_s > 0.001
                        ? t('card.export.submitPngFrame', { w: cardDims[0], h: cardDims[1], sec: previewTime_s.toFixed(2) })
                        : encodedPreviewBlob && encodedPreviewFormat === session.exploreCardFormat.value
                          ? t('card.export.submitSaved', { fmt: session.exploreCardFormat.value, kb: encodedPreviewSizeKb })
                          : t('card.export.submitFormat', { fmt: session.exploreCardFormat.value, w: cardDims[0], h: cardDims[1] })
                    }}
                  </span>
                </button>

                <button
                  v-else
                  type="button"
                  class="btn danger export-submit"
                  @click="cancelActiveExport"
                >
                  <IconSvg name="stop" :size="13" />
                  <span>{{ t('card.export.cancel', { pct: Math.round(exportProgress01 * 100) }) }}</span>
                </button>
              </div>

              <div v-if="exporting" class="export-progress-track" aria-hidden="true">
                <div class="export-progress-fill" :style="{ width: `${Math.round(exportProgress01 * 100)}%` }" />
              </div>

              <p v-if="progressText || feedbackText" class="export-status muted" role="status">
                {{ progressText || feedbackText }}
              </p>
            </footer>
          </aside>
        </div>
      </div>
    </div>

    <!-- Demo Preview Notice Dialog when opened without any completed experiment -->
    <div
      v-if="isOpen && session.cardDemoNoticeOpen.value"
      class="export-modal-mask demo-notice-mask"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cardDemoNoticeTitle"
      @click.self="dismissDemoNotice"
    >
      <div class="export-modal-card demo-notice-card">
        <header class="p-head demo-notice-head">
          <div class="demo-notice-title-wrap">
            <span class="demo-notice-badge">
              <IconSvg name="info" :size="15" />
            </span>
            <strong id="cardDemoNoticeTitle">{{ t('card.demo.dialogTitle') }}</strong>
          </div>
          <button
            type="button"
            class="btn xs icon-only"
            :aria-label="t('card.demo.dialogCloseLabel')"
            @click="dismissDemoNotice"
          >
            <IconSvg name="close" :size="13" />
          </button>
        </header>

        <div class="p-body demo-notice-body">
          <p class="demo-notice-lead">
            {{ t('card.demo.dialogLead') }}
          </p>
          <p class="muted demo-notice-sub">
            {{ t('card.demo.dialogSub') }}
          </p>

          <div class="demo-shortcut-grid">
            <button
              v-for="item in EXPERIMENT_SHORTCUTS"
              :key="item.id"
              type="button"
              class="btn demo-shortcut-item"
              @click="navigateToExperiment(item.id)"
            >
              <strong>{{ item.label }}</strong>
              <small class="muted">{{ item.desc }}</small>
            </button>
          </div>
        </div>

        <footer class="demo-notice-foot">
          <button type="button" class="btn primary" @click="dismissDemoNotice">
            {{ t('card.demo.dismissBtn') }}
          </button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.phonetic-card-studio {
  width: min(1760px, calc((100vw - 24px) / var(--page-scale, 1)));
  height: min(1020px, calc((100dvh - 24px) / var(--page-scale, 1)));
  max-width: min(1920px, calc((100vw - 24px) / var(--page-scale, 1)));
  max-height: min(1120px, calc((100dvh - 24px) / var(--page-scale, 1)));
  background: var(--popover-bg);
  display: flex;
  flex-direction: column;
}

.studio-head {
  height: 42px;
  padding: 0 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex: none;
}

.head-left,
.head-actions {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.dim-pill {
  font-size: 0.833333rem;
  padding: 1px 6px;
  border-radius: var(--r-ctrl);
  background: var(--ctrl-bg);
  border: 1px solid var(--panel-border);
  white-space: nowrap;
}

.head-tip {
  font-size: 0.8125rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.studio-body-flex {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: stretch;
}

.gallery-col {
  flex: none;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.gallery-col > :deep(.module-gallery) {
  flex: 1;
  min-height: 0;
}

/* Center Workspace */
.canvas-workspace {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  background: color-mix(in srgb, var(--app) 88%, var(--panel));
}

.stage-toolbar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.toolbar-left,
.toolbar-right {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}

.toolbar-mode-label {
  font-size: 0.8rem;
}

.mode-seg {
  display: inline-flex;
}

.stage-viewport {
  flex: 1 1 0;
  width: 100%;
  position: relative;
  min-width: 0;
  min-height: 0;
  container-type: size;
  display: grid;
  place-items: center;
  border-radius: var(--r-panel);
  border: var(--border-w, 1px) solid var(--panel-border);
  background:
    radial-gradient(circle at 50% 45%, color-mix(in srgb, var(--text) 4%, transparent), transparent 70%),
    color-mix(in srgb, var(--sidebar) 90%, var(--app));
  overflow: hidden;
}

.canvas-frame {
  position: relative;
  width: auto;
  height: auto;
  max-width: calc(100cqw - 20px);
  max-height: calc(100cqh - 20px);
  box-shadow: 0 10px 30px color-mix(in srgb, var(--shadow-ink) 26%, transparent);
  border-radius: var(--r-ctrl);
  overflow: hidden;
}

.live-card-canvas {
  display: block;
  width: 100%;
  height: 100%;
}

.live-card-canvas.fine-pan-cursor {
  cursor: grab;
  touch-action: none;
}
.live-card-canvas.fine-pan-cursor:active {
  cursor: grabbing;
}

.interactive-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.slot-box {
  position: absolute;
  border-radius: var(--r-ctrl);
  pointer-events: auto;
  cursor: grab;
  touch-action: none;
  transition: outline-color var(--dur-fast) var(--ease-out-expo);
}

.slot-box:active {
  cursor: grabbing;
}

.slot-box.is-empty-slot {
  cursor: pointer;
}

.slot-box:hover {
  outline: 1.5px dashed color-mix(in srgb, var(--accent) 75%, transparent);
  outline-offset: -1px;
}

.slot-box.is-selected {
  outline: 1.8px solid color-mix(in srgb, var(--accent) 82%, transparent);
  outline-offset: -1.5px;
}

.slot-box.is-dragging {
  opacity: 0.42;
}

/* Non-obstructing bottom-right hover action */
.slot-corner-actions {
  position: absolute;
  right: 5px;
  bottom: 5px;
  display: inline-flex;
  gap: 3px;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--dur-fast) var(--ease-out-expo);
}

.slot-box:hover .slot-corner-actions {
  opacity: 1;
  pointer-events: auto;
}

.slot-action-chip {
  background: color-mix(in srgb, var(--panel) 94%, transparent);
  border-color: var(--panel-border);
  box-shadow: var(--ctrl-shadow);
}

.slot-action-chip:hover {
  border-color: var(--danger);
  background: var(--danger);
  color: var(--on-accent);
}

/* Split-Tree Gutters (softly visible by default so users discover resizing immediately) */
.card-gutter {
  position: absolute;
  pointer-events: auto;
  display: grid;
  place-items: center;
  touch-action: none;
}

.card-gutter.is-col-resize {
  cursor: col-resize;
}

.card-gutter.is-row-resize {
  cursor: row-resize;
}

.gutter-pill {
  display: block;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--accent) 76%, var(--text));
  opacity: 0.28;
  transition: opacity var(--dur-fast) var(--ease-out-expo), transform var(--dur-fast) var(--ease-out-expo);
}

.card-gutter.is-col-resize .gutter-pill {
  width: 3px;
  height: min(36px, 50%);
}

.card-gutter.is-row-resize .gutter-pill {
  height: 3px;
  width: min(36px, 50%);
}

.card-gutter:hover .gutter-pill,
.card-gutter.active .gutter-pill {
  opacity: 1;
  transform: scale(1.18);
}

.snap-zone-indicator {
  position: absolute;
  border-radius: var(--r-panel);
  border: 2px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 22%, transparent);
  display: grid;
  place-items: center;
  pointer-events: none;
}

.snap-zone-indicator span {
  padding: 3px 10px;
  border-radius: var(--r-pill);
  background: var(--panel);
  color: var(--text);
  border: 1px solid var(--accent);
  font-size: 0.8125rem;
  font-weight: 700;
  box-shadow: var(--popover-shadow);
}

.stage-busy-mask {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--panel) 72%, transparent);
  font-size: 0.916667rem;
}

.encoded-sample-wrap {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 10px;
}

.encoded-banner {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 0.85rem;
}

.encoded-media {
  max-width: calc(100cqw - 24px);
  max-height: calc(100cqh - 52px);
  border-radius: var(--r-ctrl);
  box-shadow: var(--popover-shadow);
}

/* Dynamic Timeline Bar */
.dynamic-bar {
  flex: none;
  padding: 8px 10px;
  border-radius: var(--r-panel);
  border: var(--border-w, 1px) solid var(--panel-border);
  background: var(--panel);
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.dyn-top-row,
.dyn-source-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.dyn-scrubber {
  flex: 1;
  min-width: 110px;
}

.dyn-clock {
  font-size: 0.8125rem;
  white-space: nowrap;
}

.dyn-chk {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 0.833333rem;
  color: var(--text);
  cursor: pointer;
}

.dyn-inline-field {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 0.8125rem;
  color: var(--muted);
}

.dyn-source-select {
  min-width: 210px;
}

.static-frame-hint {
  font-size: 0.78rem;
  margin-left: auto;
}

.xs-num {
  width: 62px;
  height: 23px;
  padding: 0 5px;
}

.dur-presets {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.dur-chip {
  padding: 0 7px;
}

/* Right Inspector */
.inspector-pane {
  flex: none;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-left: var(--border-w, 1px) solid var(--panel-border);
  background: var(--panel);
}

.inspector-tabs-bar {
  padding: 8px 12px;
  border-bottom: var(--border-w, 1px) solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 46%, var(--panel));
  flex: none;
}

.inspector-seg {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.inspector-seg button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  white-space: nowrap;
}

.inspector-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 13px;
  scrollbar-width: thin;
}

.inspector-pane fieldset {
  margin: 0 0 13px;
  padding: 0 0 12px;
  border: 0;
  border-bottom: 1px solid var(--panel-border);
  display: grid;
  gap: 8px;
  min-width: 0;
}

.inspector-pane fieldset.focused-sec {
  padding: 8px 9px 10px;
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--panel-border));
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--selected) 26%, var(--panel));
}

.inspector-pane fieldset:last-child {
  margin: 0;
  border-bottom: 0;
}

.inspector-pane legend {
  padding: 0 0 4px;
  font-size: 0.916667rem;
  font-weight: 700;
  color: var(--text);
}

.legend-with-badge {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.structure-tag {
  font-size: 0.72rem;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: var(--r-pill);
  border: 1px solid var(--panel-border);
  color: var(--muted);
  background: var(--ctrl-bg);
}

.structure-tag.nested {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--panel-border));
  color: var(--accent);
  background: var(--selected);
}

.inspector-pane label {
  display: grid;
  gap: 4px;
  font-size: 0.833333rem;
  color: var(--muted);
  min-width: 0;
}

.inspector-pane .inline-chk {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text);
  cursor: pointer;
}

.ratio-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
}

.ratio-choice {
  justify-content: center;
  white-space: nowrap;
}

.dim-inputs-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 6px;
}

.dim-box {
  display: flex !important;
  align-items: center;
  gap: 5px;
}

.dim-box input {
  width: 100%;
  min-width: 0;
  height: 26px;
}

.aspect-reflow-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 8px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 52%, var(--panel));
  font-size: 0.78rem;
  color: var(--text);
}

.hint-line {
  font-size: 0.78rem;
  line-height: 1.4;
}

.grid-top-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.8125rem;
}

.grid-count-seg {
  flex: 1;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
}

.grid-rows-compact {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.grid-row-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 4px 7px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 54%, var(--panel));
}

.grid-row-title {
  font-size: 0.79rem;
  font-weight: 600;
  color: var(--text);
}

.grid-col-pills {
  display: inline-flex;
  gap: 3px;
}

.swatch-preview-strip {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 4px 6px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 62%, var(--panel));
}

.swatch-dot {
  width: 13px;
  height: 13px;
  border-radius: 50%;
  border: 1px solid var(--border);
  flex: none;
}

.title-input-row {
  display: flex;
  align-items: center;
  gap: 5px;
}

.title-input-row .inp {
  flex: 1;
  min-width: 0;
}

.module-empty-tip {
  padding: 18px 8px;
  font-size: 0.82rem;
  line-height: 1.55;
  text-align: center;
}

.sub-dir-field {
  display: grid;
  gap: 4px;
  font-size: 0.833333rem;
  color: var(--muted);
}

.sub-dir-seg {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.continuum-dimension {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.continuum-dimension input { width: 6em; }

.two-cols {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.card-nick-group {
  display: flex;
  align-items: center;
  border: var(--border-w, 1px) solid var(--ctrl-border, var(--panel-border));
  border-radius: var(--r-ctrl);
  background: var(--ctrl-bg);
  overflow: hidden;
}

.nick-prefix {
  padding: 0 7px;
  height: 28px;
  line-height: 28px;
  display: inline-block;
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  background: color-mix(in srgb, var(--sidebar) 80%, transparent);
  border-right: 1px solid var(--panel-border);
  color: var(--text);
  font-size: 0.8125rem;
  font-weight: 600;
  flex: none;
}

.card-nick-group .inp {
  border: 0 !important;
  box-shadow: none !important;
  background: transparent !important;
  flex: 1;
  min-width: 0;
}

/* Export Footer */
.export-footer {
  padding: 10px 13px;
  border-top: var(--border-w, 1px) solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 52%, transparent);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.fmt-seg {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
}

.fmt-extra-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.fmt-sub-lbl {
  font-size: 0.8125rem;
}

.fps-pills {
  display: inline-flex;
  gap: 4px;
}

.export-cta-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.export-copy-action {
  flex: none;
  height: 32px;
  padding: 0 10px;
}

.export-submit {
  flex: 1;
  min-width: 0;
  height: 32px;
  justify-content: center;
}

.export-progress-track {
  width: 100%;
  height: 4px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--border) 60%, var(--app));
  overflow: hidden;
}

.export-progress-fill {
  height: 100%;
  border-radius: var(--r-pill);
  background: var(--accent);
  transition: width var(--dur-fast) var(--ease-out-expo);
}

.export-status {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.4;
}

/* Demo Preview Warning Strip & Modal */
.demo-preview-banner {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--warning) 44%, var(--panel-border));
  background: color-mix(in srgb, var(--warning) 12%, var(--panel));
  color: var(--text);
  font-size: 0.8125rem;
  line-height: 1.42;
}

.demo-banner-main {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.demo-banner-main :deep(svg) {
  flex: none;
  color: var(--warning);
}

.demo-notice-mask {
  background: var(--overlay);
  z-index: var(--z-modal);
}

.demo-notice-card {
  width: min(560px, calc(100vw - 32px));
  max-width: 100%;
  background: var(--popover-bg);
  display: flex;
  flex-direction: column;
}

.demo-notice-head {
  height: 42px;
  padding: 0 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.demo-notice-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.demo-notice-badge {
  width: 24px;
  height: 24px;
  border-radius: var(--r-pill);
  border: 1px solid color-mix(in srgb, var(--warning) 46%, var(--panel-border));
  background: color-mix(in srgb, var(--warning) 16%, var(--panel));
  color: var(--warning);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.demo-notice-body {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.demo-notice-lead {
  margin: 0;
  font-size: 0.9rem;
  line-height: 1.56;
  color: var(--text);
}

.demo-notice-sub {
  margin: 0;
  font-size: 0.83rem;
  line-height: 1.52;
}

.demo-shortcut-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-top: 2px;
}

.demo-shortcut-item {
  height: auto;
  padding: 9px 10px;
  flex-direction: column;
  align-items: flex-start;
  text-align: left;
  gap: 4px;
  white-space: normal;
}

.demo-shortcut-item strong {
  font-size: 0.84rem;
}

.demo-shortcut-item small {
  font-size: 0.76rem;
  line-height: 1.38;
  font-weight: 400;
}

.demo-notice-foot {
  padding: 10px 16px 14px;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  border-top: 1px solid color-mix(in srgb, var(--panel-border) 75%, transparent);
}

@media (max-width: 640px) {
  .demo-shortcut-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 1060px) {
  .studio-body-flex {
    flex-direction: column;
    overflow-y: auto;
  }
  .gallery-col,
  .inspector-pane {
    width: 100% !important;
  }
  .canvas-workspace {
    min-height: 460px;
  }
}
</style>
