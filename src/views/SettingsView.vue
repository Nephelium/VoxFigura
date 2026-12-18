<script setup lang="ts">
import ReferencesModal from '@/components/modals/ReferencesModal.vue';
import {
  fetchLocalModels,
  liveLocalModels,
  loadLocalModel,
  localModelsSummary,
  mountExternalFolderPath,
  mountExternalOnnxBinary,
  resetAllLocalModels,
  resetLocalModel,
  unloadAllLocalModels,
  unloadLocalModel,
  type LiveLocalModelInfo,
} from '@/data/local-models';
import { APP_BRAND_NAME, APP_REPO_SLUG, APP_REPO_URL, APP_VERSION } from '@/data/app-branding';
import {
  hasUpdate,
  latestRelease,
  openUpdateModal,
  setUpdateSourceMode,
  updateSourceMode,
  type UpdateSourceMode,
} from '@/data/app-update';
import {
  hasUnreadAnnouncements,
  openAnnouncementModal,
  unreadAnnouncementCount,
} from '@/data/app-announcements';
import { openStartupSplashPreview } from '@/data/startup-splash';
import {
  activeWorkspaceBackground,
  activeWorkspaceIcon,
  addWorkspaceBackground,
  savedWorkspaceIcon,
  selectWorkspaceBackground,
  setCustomWorkspaceIconEnabled,
  uploadWorkspaceIcon,
  workspaceBackgrounds,
  workspaceIconUrl,
} from '@/data/workspace-images';
import { LOCAL_MODEL_SPECS, LOCAL_MODEL_TOTALS, OPTIONAL_LOCAL_MODEL_SPECS } from '@/data/model-training-report';
import { describeEngineStatus } from '@/data/engine-status';
import { SHORTCUT_GROUPS } from '@/data/guide-content';
import { parseShortcutTokens } from '@/data/shortcut-format';
import SpeakerReferenceControls from '@/components/common/SpeakerReferenceControls.vue';
import { synthesisGainMode } from '@/data/voice-renderer';
import {
  effectiveTextProsodyEnabled,
  prosodyRuntimeLoaded,
  setTextProsodyEnabled,
  textProsodyEnabled,
} from '@/data/prosody-model';
import NavArtwork from '@/components/common/NavArtwork.vue';
import SkinPreviewThumb from '@/components/common/SkinPreviewThumb.vue';
import VoiceRenderSelect from '@/components/common/VoiceRenderSelect.vue';
import PortableCachePanel from '@/components/settings/PortableCachePanel.vue';
import { defineResilientAsyncComponent } from '@/utils/async-component';
import { currentLocale, setLocale, SUPPORTED_LOCALES, t, type AppLocale } from '@/i18n';
const staticWeb = __APP_STATIC_WEB__;
const BrowserModelsPanel = staticWeb
  ? defineResilientAsyncComponent(() => import('@/components/research/BrowserModelsPanel.vue'), {
      label: t('app.asyncBrowserModelsLabel'),
    })
  : undefined;
const isPortableRuntime = typeof __APP_PORTABLE__ !== 'undefined' && Boolean(__APP_PORTABLE__);
import { computed, onMounted, ref, watch } from 'vue';
import { BACKDROP_BLUR_MAX_PX, BACKDROP_VEIL_MAX_PCT, backdropSurfaceStyle, getSkin, isPhotoBackdrop, listBackdrops, listSkins, palettes, type BackdropId } from '@/styles/skin-registry';
import { BACKDROP_COLOR_PRESETS, paletteDisplayName, paletteShortName, type ColorMode, type ThemeMode } from '@/styles/themes';
import { MAX_SAVED_LOOKS_PER_MODE, type SavedLookPreset } from '@/data/saved-looks';
import { CHINESE_FONTS, LATIN_FONTS, type InterfaceFonts } from '@/styles/interface-fonts';
import { ANATOMY_PALETTE_OPTIONS, DEFAULT_ANATOMY_APPEARANCE, type AnatomyPaletteId } from '@/styles/anatomy-appearance';
import {
  useWorkbenchStore,
  type AiDrawerDockMode,
  type LayoutDensity,
  type NavPlacement,
  type SettingsTabId,
  type TimelineTrackScale,
} from '@/stores/workbench';
import { exploreLabel } from '@vocalcut/edition';
import {
  SPLITTER_GROUPS,
  getConfiguredSplitterDefault,
  getSessionSplitterValue,
  isSplitterCustomized,
  type SplitterSpec,
} from '@/data/splitter-layout';
import CompactSlider from '@/components/common/CompactSlider.vue';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import { useOnboardingStore } from '@/stores/onboarding';

type SettingViewTabId = 'appearance' | 'layout' | 'shortcuts' | 'engine' | 'storage' | 'credits';

const store = useWorkbenchStore();
const onboarding = useOnboardingStore();

const localeOptions: SelectOption<AppLocale>[] = SUPPORTED_LOCALES.map((loc) => ({
  value: loc.code,
  label: loc.autonym,
}));

async function onSelectLocale(next: string | number): Promise<void> {
  const code = String(next) as AppLocale;
  if (code === currentLocale.value) return;
  await setLocale(code);
  store.pushToast(t('lang.switched'), 'info', 2000);
}

function onToggleAutoOnboarding(e: Event): void {
  const checked = (e.target as HTMLInputElement).checked;
  onboarding.setAutoEnabled(checked);
  store.pushToast(
    checked ? t('settings.autoOnboardingEnabledToast') : t('settings.autoOnboardingDisabledToast'),
    'info',
    2400,
  );
}

function onResetAllOnboarding(): void {
  onboarding.resetAllTours();
  store.pushToast(t('settings.resetAllOnboardingToast'), 'success', 2800);
}

function onToggleTextProsody(e: Event): void {
  const checked = (e.target as HTMLInputElement).checked;
  setTextProsodyEnabled(checked);
  store.pushToast(
    checked ? t('settings.prosodyEnabledToast') : t('settings.prosodyDisabledToast'),
    'info',
    2800,
  );
}

function mapStoreTabToView(tab: SettingsTabId): SettingViewTabId {
  if (tab === 'style-lab') return 'appearance';
  if (tab === 'storage') return isPortableRuntime ? 'storage' : 'appearance';
  if (tab === 'layout' || tab === 'engine' || tab === 'shortcuts' || tab === 'credits') return tab;
  return 'appearance';
}

const activeTab = ref<SettingViewTabId>(mapStoreTabToView(store.settingsTab.value));
const setContentRef = ref<HTMLElement | null>(null);

function resetContentScroll(): void {
  setContentRef.value?.scrollTo({ top: 0 });
}

watch(
  () => store.settingsTab.value,
  (next) => {
    if (next === 'style-lab') {
      activeTab.value = 'appearance';
      store.styleLabOpen.value = true;
      resetContentScroll();
      return;
    }
    const mapped = mapStoreTabToView(next);
    if (mapped !== activeTab.value) {
      activeTab.value = mapped;
      resetContentScroll();
    }
  },
);

function selectTab(id: SettingViewTabId): void {
  activeTab.value = id;
  store.settingsTab.value = id;
  resetContentScroll();
}

const modelStatusState = ref<
  | { kind: 'default' }
  | { kind: 'checking' }
  | { kind: 'verified'; loadedCount: number; coreTotal: number; inMemCount: number; extCount: number }
  | { kind: 'offline' }
>({ kind: 'default' });
const modelMessage = computed(() => {
  const s = modelStatusState.value;
  if (s.kind === 'checking') return t('settings.modelsCheckingMsg');
  if (s.kind === 'offline') return t('settings.modelsOfflineMsg');
  if (s.kind === 'verified') {
    return (
      t('settings.modelsVerifiedBase', { loaded: s.loadedCount, total: s.coreTotal }) +
      (s.inMemCount > 0 ? t('settings.modelsVerifiedInMem', { count: s.inMemCount }) : '') +
      (s.extCount > 0 ? t('settings.modelsVerifiedExt', { count: s.extCount }) : '')
    );
  }
  return t('settings.modelsDefaultMsg', { count: LOCAL_MODEL_TOTALS.count });
});
const checkingModels = ref(false);
const busyModelName = ref<string | null>(null);
const batchModelBusy = ref(false);
const folderPanelOpen = ref(false);
const externalFolderInput = ref('');
const mountingFolder = ref(false);
const singleOnnxInputRef = ref<HTMLInputElement | null>(null);
const folderOnnxInputRef = ref<HTMLInputElement | null>(null);
const pendingMountSlotName = ref<string | null>(null);

const CORE_MODEL_NAME_SET = new Set(LOCAL_MODEL_SPECS.map((s) => s.name));
const optionalSlotTooltip = computed(() => t('settings.optionalSlotTooltip'));

async function checkLocalModels(): Promise<void> {
  if (staticWeb) return;
  checkingModels.value = true;
  modelStatusState.value = { kind: 'checking' };
  try {
    const result = await fetchLocalModels();
    const coreModels = result.models.filter((m) => CORE_MODEL_NAME_SET.has(m.name));
    const loadedCount = coreModels.filter((m) => m.loaded).length;
    const inMemCount = coreModels.filter((m) => m.in_memory).length;
    const extCount = result.models.filter((m) => m.source === 'external').length;
    modelStatusState.value = {
      kind: 'verified',
      loadedCount,
      coreTotal: coreModels.length,
      inMemCount,
      extCount,
    };
  } catch {
    modelStatusState.value = { kind: 'offline' };
  } finally {
    checkingModels.value = false;
  }
}

async function toggleModelHotPlug(model: { name: string; loaded: boolean; available: boolean | null }): Promise<void> {
  if (busyModelName.value || batchModelBusy.value) return;
  if (!localModelsSummary.value.online) {
    store.pushToast(t('settings.toastEngineRequiredToggle'), 'warning', 2600);
    return;
  }
  busyModelName.value = model.name;
  try {
    if (model.loaded) {
      await unloadLocalModel(model.name);
      store.pushToast(t('settings.toastModelUnloaded', { name: model.name }), 'info', 2200);
    } else {
      const updated = await loadLocalModel(model.name, 'cpu');
      store.pushToast(
        updated.load_ms != null
          ? t('settings.toastModelLoadedMs', { name: model.name, ms: updated.load_ms })
          : t('settings.toastModelLoaded', { name: model.name }),
        'success',
        2200,
      );
    }
    await checkLocalModels();
  } catch (err) {
    store.pushToast(err instanceof Error ? err.message : t('settings.toastModelToggleFailed', { name: model.name }), 'danger', 3400);
  } finally {
    busyModelName.value = null;
  }
}

async function onLoadAllModels(): Promise<void> {
  if (batchModelBusy.value || busyModelName.value) return;
  batchModelBusy.value = true;
  try {
    const targets = mergedModelCards.value
      .filter((m) => !m.optionalSlot || m.source === 'external')
      .map((m) => m.name);
    let errHint = '';
    let errCount = 0;
    for (const name of targets) {
      try {
        await loadLocalModel(name, 'cpu');
      } catch (err) {
        errCount += 1;
        if (!errHint) errHint = err instanceof Error ? err.message : String(err);
      }
    }
    if (errCount > 0) {
      store.pushToast(t('settings.toastBatchLoadPartial', { count: errCount, hint: errHint }), 'warning', 3800);
    } else {
      store.pushToast(t('settings.toastBatchLoadDone', { count: targets.length }), 'success', 2400);
    }
    await checkLocalModels();
  } catch (err) {
    store.pushToast(err instanceof Error ? err.message : t('settings.toastBatchLoadFailed'), 'danger', 3200);
  } finally {
    batchModelBusy.value = false;
  }
}

async function onUnloadAllModels(): Promise<void> {
  if (batchModelBusy.value || busyModelName.value) return;
  batchModelBusy.value = true;
  try {
    await unloadAllLocalModels();
    store.pushToast(t('settings.toastBatchUnloadDone'), 'info', 2400);
    await checkLocalModels();
  } catch (err) {
    store.pushToast(err instanceof Error ? err.message : t('settings.toastBatchUnloadFailed'), 'danger', 3200);
  } finally {
    batchModelBusy.value = false;
  }
}

function triggerSingleModelMount(slotName: string): void {
  if (!localModelsSummary.value.online) {
    store.pushToast(t('settings.toastEngineRequiredMount'), 'warning', 2600);
    return;
  }
  pendingMountSlotName.value = slotName;
  singleOnnxInputRef.value?.click();
}

async function onSingleOnnxPicked(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  const slotName = pendingMountSlotName.value;
  pendingMountSlotName.value = null;
  if (!file || !slotName) return;
  busyModelName.value = slotName;
  try {
    const updated = await mountExternalOnnxBinary(file, slotName);
    store.pushToast(t('settings.toastExternalMounted', { slot: slotName, label: updated.external_label ?? file.name }), 'success', 3200);
    await checkLocalModels();
  } catch (err) {
    store.pushToast(err instanceof Error ? err.message : t('settings.toastExternalMountFailed'), 'danger', 4500);
  } finally {
    busyModelName.value = null;
  }
}

async function onMountExternalFolderByPath(): Promise<void> {
  const dir = externalFolderInput.value.trim();
  if (!dir) {
    store.pushToast(t('settings.toastEnterFolderPath'), 'warning', 2400);
    return;
  }
  mountingFolder.value = true;
  try {
    const res = await mountExternalFolderPath(dir);
    const nOk = res.mounted_count ?? 0;
    const nSkip = res.unmatched?.length ?? 0;
    if (nOk > 0) {
      store.pushToast(
        nSkip > 0
          ? t('settings.toastFolderMountedWithSkip', { count: nOk, skipped: nSkip })
          : t('settings.toastFolderMounted', { count: nOk }),
        'success',
        3600,
      );
    } else {
      const reason = res.unmatched?.[0]?.reason ?? t('settings.toastFolderNoMatchReason');
      store.pushToast(t('settings.toastFolderNoMatch', { reason }), 'warning', 4200);
    }
    await checkLocalModels();
  } catch (err) {
    store.pushToast(err instanceof Error ? err.message : t('settings.toastFolderScanFailed'), 'danger', 4000);
  } finally {
    mountingFolder.value = false;
  }
}

async function onBrowserFolderPicked(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const allFiles = Array.from(input.files ?? []);
  input.value = '';
  const onnxFiles = allFiles.filter((f) => f.name.toLowerCase().endsWith('.onnx'));
  if (!onnxFiles.length) {
    store.pushToast(t('settings.toastNoOnnxInFolder'), 'warning', 2800);
    return;
  }
  mountingFolder.value = true;
  let mounted = 0;
  const failed: string[] = [];
  try {
    for (const file of onnxFiles) {
      try {
        await mountExternalOnnxBinary(file);
        mounted += 1;
      } catch (err) {
        failed.push(`${file.name}: ${err instanceof Error ? err.message : t('settings.toastContractMismatch')}`);
      }
    }
    if (mounted > 0) {
      store.pushToast(
        failed.length
          ? t('settings.toastBrowserFolderMountedWithFail', { count: mounted, failed: failed.length })
          : t('settings.toastBrowserFolderMounted', { count: mounted }),
        'success',
        3800,
      );
    } else {
      store.pushToast(t('settings.toastBrowserFolderNoMatch', { detail: failed[0] ?? '' }), 'warning', 4500);
    }
    await checkLocalModels();
  } finally {
    mountingFolder.value = false;
  }
}

async function onResetSingleModel(name: string): Promise<void> {
  if (busyModelName.value || batchModelBusy.value) return;
  busyModelName.value = name;
  try {
    await resetLocalModel(name);
    store.pushToast(t('settings.toastModelReset', { name }), 'info', 2400);
    await checkLocalModels();
  } catch (err) {
    store.pushToast(err instanceof Error ? err.message : t('settings.toastModelResetFailed', { name }), 'danger', 3200);
  } finally {
    busyModelName.value = null;
  }
}

async function onResetAllModels(): Promise<void> {
  if (batchModelBusy.value || busyModelName.value) return;
  batchModelBusy.value = true;
  try {
    await resetAllLocalModels();
    store.pushToast(t('settings.toastAllModelsReset'), 'info', 2600);
    await checkLocalModels();
  } catch (err) {
    store.pushToast(err instanceof Error ? err.message : t('settings.toastAllModelsResetFailed'), 'danger', 3200);
  } finally {
    batchModelBusy.value = false;
  }
}

watch(
  activeTab,
  (tab) => {
    if (tab === 'engine') void checkLocalModels();
  },
  { immediate: true },
);

onMounted(() => {
  if (store.settingsTab.value === 'style-lab') {
    store.styleLabOpen.value = true;
  }
});

const MATRIX_SPECS = [
  LOCAL_MODEL_SPECS[0],
  ...OPTIONAL_LOCAL_MODEL_SPECS,
  ...LOCAL_MODEL_SPECS.slice(1),
];

const mergedModelCards = computed(() => {
  const liveMap = new Map<string, LiveLocalModelInfo>(liveLocalModels.value.map((m) => [m.name, m]));
  return MATRIX_SPECS.map((spec) => {
    const live = liveMap.get(spec.name);
    const isMergedOptional = Boolean(spec.optionalSlot);
    return {
      ...spec,
      liveChecked: Boolean(live),
      available: live ? live.available : null,
      loaded: live ? live.loaded : !isMergedOptional,
      enabled: live ? live.enabled : !isMergedOptional,
      inMemory: live ? live.in_memory : false,
      source: live?.source ?? 'builtin',
      externalLabel: live?.external_label ?? null,
      externalPath: live?.external_path ?? null,
      sizeMb: live ? live.size_mb : spec.sizeMb,
      paramsM: live ? live.params_m : spec.paramsM,
      dtypeLabel: live?.dtype_detail ?? spec.precision,
      loadMs: live?.load_ms ?? null,
      optionalFallbackHint: isMergedOptional
        ? (live?.optional_fallback_hint ?? t('settings.optionalSlotFallback'))
        : (live?.optional_fallback_hint ?? ''),
      cardTooltip: isMergedOptional ? optionalSlotTooltip.value : '',
      contractSummary: live?.contract_summary ?? '',
    };
  });
});

const activeCountedCards = computed(() =>
  mergedModelCards.value.filter((m) => !m.optionalSlot || m.loaded || m.source === 'external'),
);

const displayTotalParamsText = computed(() => {
  if (!activeCountedCards.value.length) return LOCAL_MODEL_TOTALS.totalParamsText;
  const sum = activeCountedCards.value.reduce((acc, m) => acc + (Number.isFinite(m.paramsM) ? m.paramsM : 0), 0);
  return `${sum.toFixed(2)} M`;
});

const displayTotalSizeText = computed(() => {
  if (!activeCountedCards.value.length) return LOCAL_MODEL_TOTALS.totalSizeText;
  const sum = activeCountedCards.value.reduce((acc, m) => acc + (Number.isFinite(m.sizeMb) ? m.sizeMb : 0), 0);
  return `${sum.toFixed(2)} MiB`;
});

const engineStatusInfo = computed(() => describeEngineStatus(store.engineStatus.value));

async function refreshEngineAndModels(): Promise<void> {
  await Promise.all([store.probeEngine().catch(() => {}), checkLocalModels()]);
}


const skins = computed(() => {
  void store.customSkinCounter.value;
  return listSkins();
});
const backdrops = listBackdrops();
const ambientBackdrops = backdrops.filter((b) => !isPhotoBackdrop(b.id));
const photoBackdrops = backdrops.filter((b) => isPhotoBackdrop(b.id));
const isMinimalSkin = computed(() => store.surfaceStyle.value === 'minimal');
const savedLookModeTab = ref<ColorMode>(store.resolvedColorMode.value);
const savedLookNameDraft = ref('');
watch(
  () => store.resolvedColorMode.value,
  (mode) => {
    savedLookModeTab.value = mode;
  },
);
const currentModeSavedLooks = computed(() => store.savedLooks.value[savedLookModeTab.value]);
const currentModeDefaultLookId = computed(() => store.savedLooks.value.defaultIds[savedLookModeTab.value]);

function onSaveCurrentLookPreset(): void {
  const ok = store.saveCurrentLook(savedLookModeTab.value, savedLookNameDraft.value);
  if (ok) savedLookNameDraft.value = '';
}

function summarizeSavedLook(look: SavedLookPreset): string {
  const skinLabel = getSkin(look.appearance.surfaceStyle)?.shortName ?? look.appearance.surfaceStyle;
  const palLabel = paletteShortName(look.appearance.paletteId);
  const navLabel = look.layout.navPlacement === 'top' ? t('settings.savedLookNavTop') : t('settings.savedLookNavLeft');
  const sizePx = look.appearance.fonts?.fontSizePx ?? 12;
  return `${skinLabel} · ${palLabel} · ${navLabel} · ${sizePx}px`;
}

const curatedLookPresets = computed<ReadonlyArray<{
  id: string;
  label: string;
  desc: string;
  themeMode: ThemeMode;
  surfaceStyle: string;
  paletteId: string;
  backdropId: BackdropId;
  glassAlpha: number;
  cardAlpha: number;
  glassBlur: number;
}>>(() => [
  {
    id: 'paper-light',
    label: t('settings.curated.paperLight.label'),
    desc: t('settings.curated.paperLight.desc'),
    themeMode: 'light',
    surfaceStyle: 'neumorphism',
    paletteId: 'codex',
    backdropId: 'aurora',
    glassAlpha: 67,
    cardAlpha: 64,
    glassBlur: 7,
  },
  {
    id: 'crystal-glass',
    label: t('settings.curated.crystalGlass.label'),
    desc: t('settings.curated.crystalGlass.desc'),
    themeMode: 'light',
    surfaceStyle: 'glass',
    paletteId: 'material',
    backdropId: 'spectrum',
    glassAlpha: 30,
    cardAlpha: 32,
    glassBlur: 10,
  },
  {
    id: 'pure-instrument',
    label: t('settings.curated.pureInstrument.label'),
    desc: t('settings.curated.pureInstrument.desc'),
    themeMode: 'dark',
    surfaceStyle: 'minimal',
    paletteId: 'vercel',
    backdropId: 'plain',
    glassAlpha: 76,
    cardAlpha: 62,
    glassBlur: 0,
  },
  {
    id: 'midnight-glass',
    label: t('settings.curated.midnightGlass.label'),
    desc: t('settings.curated.midnightGlass.desc'),
    themeMode: 'dark',
    surfaceStyle: 'glass',
    paletteId: 'night-owl',
    backdropId: 'aurora',
    glassAlpha: 28,
    cardAlpha: 32,
    glassBlur: 10,
  },
]);

function applyCuratedLookPreset(preset: (typeof curatedLookPresets.value)[number]): void {
  store.setStyleColorMode('current');
  store.setThemeMode(preset.themeMode);
  store.setSurfaceStyle(preset.surfaceStyle);
  store.setPalette(preset.paletteId);
  store.setBackdrop(preset.backdropId);
  store.setGlassAlpha(preset.glassAlpha);
  store.setCardAlpha(preset.cardAlpha);
  store.setGlassBlur(preset.glassBlur);
  store.resetBackdropTreatment();
}
const backgroundInput = ref<HTMLInputElement | null>(null);
const iconInput = ref<HTMLInputElement | null>(null);
const savingBackground = ref(false);
const savingIcon = ref(false);

async function uploadAppearanceImage(event: Event, kind: 'background' | 'icon'): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  const pending = kind === 'background' ? savingBackground : savingIcon;
  pending.value = true;
  try {
    if (kind === 'background') await addWorkspaceBackground(file);
    else await uploadWorkspaceIcon(file);
  } catch (error) {
    store.pushToast(error instanceof Error ? error.message : t('settings.imageSaveFailed'), 'danger');
  } finally {
    pending.value = false;
  }
}

const chineseFontOptions = computed<SelectOption[]>(() =>
  CHINESE_FONTS.map((f) => ({
    value: f.id,
    label: f.label,
  })),
);

const latinFontOptions = computed<SelectOption[]>(() =>
  LATIN_FONTS.map((f) => ({
    value: f.id,
    label: f.label,
  })),
);

const fontSizePresets = computed(() => [
  { label: t('topbar.fontSizePresetCompact'), value: 11 },
  { label: t('topbar.fontSizePresetStandard'), value: 12 },
  { label: t('topbar.fontSizePresetComfort'), value: 13.5 },
  { label: t('topbar.fontSizePresetLarge'), value: 15 },
] as const);

const fontSizeFill = computed(() => {
  const pct = ((store.interfaceFonts.value.fontSizePx - 11) / 5) * 100;
  return `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`;
});

const waveformModeOptions = computed<SelectOption[]>(() => [
  { value: 'theme', label: t('settings.waveformModeTheme') },
  { value: 'blue', label: t('settings.waveformModeBlue') },
  { value: 'custom', label: t('settings.waveformModeCustom') },
]);

const synthGainOptions = computed<SelectOption[]>(() => [
  { value: 'peak', label: t('settings.synthGainPeak') },
  { value: 'original', label: t('settings.synthGainOriginal') },
]);

const computeDeviceReadout = computed(() => {
  if (staticWeb) return t('settings.computeDeviceWebTag');
  if (localModelsSummary.value.online && localModelsSummary.value.adaptiveThreadsHeavy) {
    const threads = localModelsSummary.value.adaptiveThreadsHeavy;
    const workers = localModelsSummary.value.parallelChunkWorkers;
    return workers && workers > 1
      ? t('settings.computeDeviceThreadsWorkersTag', { threads, workers })
      : t('settings.computeDeviceThreadsTag', { threads });
  }
  return t('settings.computeDeviceDefaultTag');
});

const tabs = computed<ReadonlyArray<{ id: SettingViewTabId; artKey?: string; icon?: string; name: string }>>(() => [
  { id: 'appearance', artKey: 'appearance', name: t('settings.tab.appearance') },
  { id: 'layout', artKey: 'layout', name: t('settings.tab.layout') },
  { id: 'engine', artKey: 'engine', name: t('settings.tab.engine') },
  ...(isPortableRuntime ? [{ id: 'storage' as const, artKey: 'storage', name: t('settings.tab.storage') }] : []),
  { id: 'shortcuts', artKey: 'shortcuts', name: t('settings.tab.shortcuts') },
  { id: 'credits', artKey: 'credits', name: t('settings.tab.credits') },
]);

const splitterGroups = computed(() => {
  const hasExplore = Boolean(exploreLabel);
  return SPLITTER_GROUPS.map((group) => ({
    id: group.id,
    title: !hasExplore && group.publicTitle ? group.publicTitle : group.title,
    desc: !hasExplore && group.publicDesc ? group.publicDesc : group.desc,
    items: group.items.filter((item) => hasExplore || item.editionOnly !== 'explore'),
  })).filter((group) => group.items.length > 0);
});

const splitterDrafts = ref<Record<string, string>>({});

function syncSplitterDrafts(): void {
  const next: Record<string, string> = {};
  for (const grp of splitterGroups.value) {
    for (const item of grp.items) {
      next[item.storageKey] = String(getConfiguredSplitterDefault(item.storageKey, item.factoryDefault));
    }
  }
  splitterDrafts.value = next;
}

watch(
  [() => store.splitterLayoutVersion.value, activeTab],
  () => {
    syncSplitterDrafts();
  },
  { immediate: true },
);

function isSplitterModified(storageKey: string): boolean {
  void store.splitterLayoutVersion.value;
  return isSplitterCustomized(storageKey);
}

function getSplitterSessionDiff(item: SplitterSpec): number | null {
  void store.splitterLayoutVersion.value;
  const sessionVal = getSessionSplitterValue(item.storageKey);
  if (sessionVal === null) return null;
  const configured = getConfiguredSplitterDefault(item.storageKey, item.factoryDefault);
  return sessionVal !== configured ? sessionVal : null;
}

function isGroupModified(items: readonly SplitterSpec[]): boolean {
  void store.splitterLayoutVersion.value;
  return items.some((item) => isSplitterCustomized(item.storageKey));
}

const isAnySplitterModified = computed(() => {
  void store.splitterLayoutVersion.value;
  return splitterGroups.value.some((grp) => grp.items.some((item) => isSplitterCustomized(item.storageKey)));
});

function onSplitterDraftInput(storageKey: string, event: Event): void {
  const el = event.target as HTMLInputElement | null;
  if (!el) return;
  splitterDrafts.value = { ...splitterDrafts.value, [storageKey]: el.value };
}

function commitSplitterDefault(item: SplitterSpec): void {
  const raw = (splitterDrafts.value[item.storageKey] ?? '').trim();
  const parsed = raw === '' ? Number.NaN : Number(raw);
  const current = getConfiguredSplitterDefault(item.storageKey, item.factoryDefault);
  if (Number.isFinite(parsed) && Math.round(parsed) === current) {
    splitterDrafts.value = { ...splitterDrafts.value, [item.storageKey]: String(current) };
    return;
  }
  const res = store.setSplitterDefault(item.storageKey, parsed);
  if (!res.ok) {
    splitterDrafts.value = { ...splitterDrafts.value, [item.storageKey]: String(current) };
    return;
  }
  splitterDrafts.value = { ...splitterDrafts.value, [item.storageKey]: String(res.value) };
  store.pushToast(t('settings.splitterSavedToast', { label: item.label, val: res.value, unit: item.unit }), 'success', 1800);
}

function resetSplitterGroup(items: readonly SplitterSpec[], title: string): void {
  store.resetSplitterGroup(items.map((item) => item.storageKey), title);
}

const shortcutGroups = SHORTCUT_GROUPS;
const updateSourceSelectModel = computed<UpdateSourceMode>({
  get: () => updateSourceMode.value,
  set: (mode) => setUpdateSourceMode(mode, false),
});
const updateSourceOptions = computed<SelectOption[]>(() => [
  { value: 'auto', label: t('settings.updateSourceAuto') },
  { value: 'server', label: t('settings.updateSourceServer') },
  { value: 'github', label: t('settings.updateSourceGithub') },
]);

const activeSpeaker = computed(
  () => store.project.value.voices[store.activeVoiceId.value]?.speaker ?? 'JD2',
);

const zoomPercent = computed(() => Math.round(store.pageScale.value * 100));

function ensureJd2Speaker(): void {
  if (activeSpeaker.value !== 'JD2') {
    store.executeCommand({
      type: 'project.set_speaker',
      label: t('settings.switchBackJd2Cmd'),
      payload: { speaker: 'JD2' },
    });
  }
}

function onToggleShowSplitters(e: Event): void {
  const checked = (e.target as HTMLInputElement).checked;
  store.setLayoutPrefs({ showSplitters: checked });
}

function updateBackdropColor(idx: 0 | 1 | 2, hex: string): void {
  const next: [string, string, string] = [...store.backdropActiveColors.value];
  next[idx] = hex;
  store.setBackdropCustomColors(next);
}
</script>

<template>
  <div class="settings-view">
    <aside class="set-nav">
      <h2 class="settings-title">{{ t('settings.title') }}</h2>
      <button
        type="button"
        class="btn primary"
        style="margin-bottom: 8px; justify-content: flex-start"
        @click="store.closeOverlay()"
      >
        <IconSvg name="arrow-left" :size="13" />
        <span>{{ t('settings.backToWorkbench') }}</span>
      </button>
      <button
        v-for="tab in tabs"
        :key="tab.id"
        type="button"
        class="btn nav-item"
        :aria-current="activeTab === tab.id ? 'page' : undefined"
        :class="{ active: activeTab === tab.id }"
        @click="selectTab(tab.id)"
      >
        <IconSvg v-if="tab.icon" :name="tab.icon" :size="15" />
        <NavArtwork v-else-if="tab.artKey" :item="tab.artKey" toolbar theme-tint />
        <span>{{ tab.name }}</span>
      </button>

      <div style="margin-top: auto; padding-top: 10px; border-top: 1px solid var(--panel-border); display: flex; flex-direction: column; gap: 6px">
        <button
          type="button"
          class="btn nav-item"
          :class="{ primary: hasUnreadAnnouncements }"
          style="width: 100%; justify-content: space-between"
          @click="openAnnouncementModal(true)"
        >
          <span style="display: inline-flex; align-items: center; gap: 8px">
            <IconSvg name="bell" :size="14" />
            <span>{{ t('topbar.announcements') }}</span>
          </span>
          <span v-if="unreadAnnouncementCount > 0" class="mono" style="font-size: 0.76rem">
            {{ t('settings.unreadBadge', { count: unreadAnnouncementCount }) }}
          </span>
        </button>
        <button
          type="button"
          class="btn nav-item"
          :class="{ primary: hasUpdate }"
          style="width: 100%; justify-content: space-between"
          @click="openUpdateModal(true)"
        >
          <span style="display: inline-flex; align-items: center; gap: 8px">
            <IconSvg v-if="hasUpdate" name="sparkles" :size="14" />
            <NavArtwork v-else item="check-updates" toolbar theme-tint />
            <span>{{ hasUpdate && latestRelease ? t('settings.newVersionFound', { version: latestRelease.version }) : t('settings.checkUpdates') }}</span>
          </span>
          <span class="mono muted" style="font-size: 0.78rem">v{{ APP_VERSION }}</span>
        </button>
        <a
          class="btn nav-item"
          style="width: 100%; justify-content: space-between; text-decoration: none"
          :href="APP_REPO_URL"
          target="_blank"
          rel="noopener noreferrer"
          :title="APP_REPO_URL"
        >
          <span style="display: inline-flex; align-items: center; gap: 8px">
            <NavArtwork item="github" toolbar theme-tint />
            <span>{{ t('settings.openSourceRepo') }}</span>
          </span>
          <span class="mono muted" style="font-size: 0.76rem">GitHub</span>
        </a>
      </div>
    </aside>

    <section ref="setContentRef" class="set-content">
      <h2 class="section-heading">{{ tabs.find((tab) => tab.id === activeTab)?.name }}</h2>

      <!-- 1. APPEARANCE & TYPOGRAPHY -->
      <div v-if="activeTab === 'appearance'" class="set-full-pane appearance-pane">
        <div class="appearance-column">
          <div class="panel">
            <div class="p-head">
              <span>{{ t('settings.panelSurfaceTitle') }}</span>
              <div style="display: flex; align-items: center; gap: 6px">
                <button type="button" class="btn xs" :title="t('settings.resetAppearanceTitle')" @click="store.resetAppearance()">
                  <IconSvg name="refresh" :size="11" />
                  <span>{{ t('common.restoreDefault') }}</span>
                </button>
                <button type="button" class="btn xs" @click="store.styleLabOpen.value = true">
                  <IconSvg name="sliders" :size="11" />
                  <span>{{ t('settings.openStyleLab') }}</span>
                </button>
              </div>
            </div>
            <div class="p-body appearance-panel-body">
              <div class="setting-row">
                <div>
                  <div class="setting-k">{{ t('lang.settingLabel') }}</div>
                  <div class="setting-desc">{{ t('lang.settingDesc') }}</div>
                </div>
                <CustomSelect
                  :model-value="currentLocale"
                  :options="localeOptions"
                  size="sm"
                  style="width: 190px"
                  :aria-label="t('lang.settingLabel')"
                  @update:model-value="onSelectLocale"
                />
              </div>
              <div class="curated-looks-bar">
                <span class="curated-looks-lbl">{{ t('settings.curatedLooksLabel') }}</span>
                <div class="curated-looks-pills">
                  <button
                    v-for="preset in curatedLookPresets"
                    :key="preset.id"
                    type="button"
                    class="btn xs"
                    :class="{
                      active:
                        store.resolvedColorMode.value === preset.themeMode
                        && store.surfaceStyle.value === preset.surfaceStyle
                        && store.paletteId.value === preset.paletteId,
                    }"
                    :title="preset.desc"
                    @click="applyCuratedLookPreset(preset)"
                  >
                    {{ preset.label }}
                  </button>
                </div>
              </div>
              <div class="saved-looks-panel">
                <div class="saved-looks-head">
                  <div class="saved-looks-title-wrap">
                    <strong>{{ t('settings.savedLooksTitle') }}</strong>
                    <span class="muted">{{ t('settings.savedLooksDesc', { max: MAX_SAVED_LOOKS_PER_MODE }) }}</span>
                  </div>
                  <div class="seg control-seg sm" role="tablist" :aria-label="t('settings.savedLooksTabAria')">
                    <button
                      type="button"
                      role="tab"
                      :aria-selected="savedLookModeTab === 'light'"
                      :class="{ active: savedLookModeTab === 'light' }"
                      @click="savedLookModeTab = 'light'"
                    >
                      {{ t('settings.savedLooksDayCount', { count: store.savedLooks.value.light.length, max: MAX_SAVED_LOOKS_PER_MODE }) }}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      :aria-selected="savedLookModeTab === 'dark'"
                      :class="{ active: savedLookModeTab === 'dark' }"
                      @click="savedLookModeTab = 'dark'"
                    >
                      {{ t('settings.savedLooksNightCount', { count: store.savedLooks.value.dark.length, max: MAX_SAVED_LOOKS_PER_MODE }) }}
                    </button>
                  </div>
                </div>

                <div class="saved-looks-create">
                  <input
                    v-model="savedLookNameDraft"
                    type="text"
                    class="inp saved-look-inp"
                    maxlength="28"
                    :placeholder="savedLookModeTab === 'dark' ? t('settings.savedLookPlaceholderNight') : t('settings.savedLookPlaceholderDay')"
                    @keydown.enter.prevent="onSaveCurrentLookPreset"
                  />
                  <button
                    type="button"
                    class="btn sm primary"
                    :disabled="currentModeSavedLooks.length >= MAX_SAVED_LOOKS_PER_MODE"
                    @click="onSaveCurrentLookPreset"
                  >
                    <IconSvg name="plus" :size="12" />
                    <span>{{ savedLookModeTab === 'dark' ? t('settings.saveCurrentAsNight') : t('settings.saveCurrentAsDay') }}</span>
                  </button>
                </div>

                <div v-if="currentModeSavedLooks.length" class="saved-looks-list">
                  <div
                    v-for="look in currentModeSavedLooks"
                    :key="look.id"
                    class="saved-look-row"
                    :class="{
                      active: store.activeSavedLookId.value === look.id,
                      'is-default': currentModeDefaultLookId === look.id,
                    }"
                  >
                    <div class="saved-look-info">
                      <div class="saved-look-name-row">
                        <strong>{{ look.name }}</strong>
                        <span v-if="currentModeDefaultLookId === look.id" class="saved-look-badge">
                          {{ savedLookModeTab === 'dark' ? t('settings.savedLookNightDefaultBadge') : t('settings.savedLookDayDefaultBadge') }}
                        </span>
                      </div>
                      <span class="saved-look-meta muted">{{ summarizeSavedLook(look) }}</span>
                    </div>
                    <div class="saved-look-ops">
                      <button
                        type="button"
                        class="btn xs"
                        :class="{ primary: store.activeSavedLookId.value === look.id }"
                        @click="store.applySavedLook(savedLookModeTab, look.id, $event)"
                      >
                        {{ t('common.apply') }}
                      </button>
                      <button
                        type="button"
                        class="btn xs"
                        :title="t('settings.updateSavedLookTitle')"
                        @click="store.updateSavedLookFromCurrent(savedLookModeTab, look.id)"
                      >
                        {{ t('common.update') }}
                      </button>
                      <button
                        type="button"
                        class="btn xs"
                        :class="{ active: currentModeDefaultLookId === look.id }"
                        :title="currentModeDefaultLookId === look.id ? t('settings.cancelDefaultTitle') : t('settings.setModeDefaultTitle')"
                        @click="store.toggleDefaultSavedLook(savedLookModeTab, look.id)"
                      >
                        <IconSvg name="sparkles" :size="11" />
                        <span>{{ currentModeDefaultLookId === look.id ? t('settings.defaultActive') : t('settings.setAsDefault') }}</span>
                      </button>
                      <button
                        type="button"
                        class="btn xs icon-only"
                        :title="t('topbar.deleteLookTitle')"
                        @click="store.deleteSavedLook(savedLookModeTab, look.id)"
                      >
                        <IconSvg name="trash" :size="11" />
                      </button>
                    </div>
                  </div>
                </div>
                <p v-else class="saved-look-empty muted">
                  {{
                    savedLookModeTab === 'dark'
                      ? t('settings.savedLooksEmptyNight', { max: MAX_SAVED_LOOKS_PER_MODE })
                      : t('settings.savedLooksEmptyDay', { max: MAX_SAVED_LOOKS_PER_MODE })
                  }}
                </p>
              </div>

              <div class="style-color-mode">
                <span>{{ t('settings.whenSwitchingStyle') }}</span>
                <div class="seg control-seg sm" role="group" :aria-label="t('settings.styleColorAria')">
                  <button
                    type="button"
                    :class="{ active: store.styleColorMode.value === 'current' }"
                    :aria-pressed="store.styleColorMode.value === 'current'"
                    :title="t('settings.styleColorCurrentDesc')"
                    @click="store.setStyleColorMode('current')"
                  >{{ t('topbar.styleColorCurrent') }}</button>
                  <button
                    type="button"
                    :class="{ active: store.styleColorMode.value === 'original' }"
                    :aria-pressed="store.styleColorMode.value === 'original'"
                    :title="t('settings.styleColorOriginalDesc')"
                    @click="store.setStyleColorMode('original')"
                  >{{ t('topbar.styleColorOriginal') }}</button>
                </div>
              </div>
              <div class="style-cards">
                <button
                  v-for="skin in skins"
                  :key="skin.id"
                  type="button"
                  class="style-card"
                  :class="{
                    active: store.surfaceStyle.value === skin.id,
                    flagship: skin.id === 'neumorphism' || skin.id === 'minimal',
                  }"
                  :aria-pressed="store.surfaceStyle.value === skin.id"
                  @click="store.setSurfaceStyle(skin.id)"
                >
                  <SkinPreviewThumb
                    :skin-id="skin.id"
                    :color-mode="store.styleColorMode.value"
                    :theme-mode="store.resolvedColorMode.value"
                    class="skin-preview"
                  />
                  <div class="skin-card-meta">
                    <div class="skin-card-title-row">
                      <strong>{{ skin.shortName }}</strong>
                    </div>
                    <span class="skin-card-desc muted">{{ skin.desc }}</span>
                  </div>
                </button>
              </div>

              <!-- Upgraded Font Selectors & Global Font Size Slider (T-34, T-35) -->
              <fieldset class="interface-fonts">
                <legend>{{ t('settings.fontsLegend') }}</legend>
                <div class="font-select-grid">
                  <div class="font-field">
                    <span class="font-lbl">{{ t('settings.cjkFontLabel') }}</span>
                    <CustomSelect
                      size="sm"
                      style="width: 100%"
                      :aria-label="t('topbar.cjkFont')"
                      :min-menu-width="230"
                      :model-value="store.interfaceFonts.value.chinese"
                      :options="chineseFontOptions"
                      @update:model-value="(v) => store.setInterfaceFonts({ chinese: v as InterfaceFonts['chinese'] })"
                    />
                  </div>
                  <div class="font-field">
                    <span class="font-lbl">{{ t('settings.latinFontLabel') }}</span>
                    <CustomSelect
                      size="sm"
                      style="width: 100%"
                      :aria-label="t('settings.latinFontLabel')"
                      :min-menu-width="230"
                      :disabled="store.interfaceFonts.value.unified"
                      :model-value="store.interfaceFonts.value.latin"
                      :options="latinFontOptions"
                      @update:model-value="(v) => store.setInterfaceFonts({ latin: v as InterfaceFonts['latin'] })"
                    />
                  </div>
                  <div class="font-field font-size-field">
                    <div class="font-size-top">
                      <span class="font-lbl">{{ t('settings.baseFontSizeLabel') }}</span>
                      <span class="mono font-size-badge">{{ store.interfaceFonts.value.fontSizePx }} px</span>
                    </div>
                    <div class="font-size-bar">
                      <input
                        type="range"
                        min="11"
                        max="16"
                        step="0.5"
                        :value="store.interfaceFonts.value.fontSizePx"
                        :style="{ flex: '1', '--fill': fontSizeFill }"
                        :aria-label="t('settings.baseFontSizeAria')"
                        @input="store.setInterfaceFonts({ fontSizePx: Number(($event.target as HTMLInputElement).value) })"
                      />
                      <div class="seg">
                        <button
                          v-for="preset in fontSizePresets"
                          :key="preset.value"
                          type="button"
                          :class="{ active: store.interfaceFonts.value.fontSizePx === preset.value }"
                          @click="store.setInterfaceFonts({ fontSizePx: preset.value })"
                        >
                          {{ preset.label }}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div class="font-bottom-row">
                  <label class="inline-ctrl">
                    <input
                      type="checkbox"
                      :checked="store.interfaceFonts.value.unified"
                      @change="store.setInterfaceFonts({ unified: ($event.target as HTMLInputElement).checked })"
                    />
                    <span>{{ t('settings.unifiedFontCheckbox') }}</span>
                  </label>
                  <span class="font-specimen">
                    <span>{{ t('specimen.fontPreviewLead') }}</span> · <span>{{ t('specimen.fontPreviewSub') }}</span>
                    <span class="ipa">{{ t('specimen.fontPreviewIpa') }}</span>
                  </span>
                </div>
              </fieldset>
            </div>
          </div>

          <div class="panel">
            <div class="p-head"><span>{{ t('settings.anatomyPanelTitle') }}</span></div>
            <div class="p-body set-section-body" style="display: flex; flex-direction: column; gap: 10px">
              <div class="setting-row">
                <div>
                  <div class="setting-k">{{ t('settings.anatomyPaletteLabel') }}</div>
                  <div class="setting-desc">{{ t('settings.anatomyPaletteDesc') }}</div>
                </div>
                <CustomSelect
                  :aria-label="t('settings.anatomyPaletteAria')"
                  size="sm"
                  style="width: 210px"
                  :model-value="store.anatomyAppearance.value.palette"
                  :options="ANATOMY_PALETTE_OPTIONS"
                  @update:model-value="(v) => store.setAnatomyAppearance({ palette: v as AnatomyPaletteId })"
                />
              </div>
              <div class="knob-grid">
                <CompactSlider :label="t('settings.anatomyHead2d')" :model-value="store.anatomyAppearance.value.head2d" :min="0" :max="100" :step="1" :decimals="0" unit="%" :default-value="DEFAULT_ANATOMY_APPEARANCE.head2d" @update:model-value="(head2d) => store.setAnatomyAppearance({ head2d })" />
                <CompactSlider :label="t('settings.anatomyHead3d')" :model-value="store.anatomyAppearance.value.head3d" :min="0" :max="100" :step="1" :decimals="0" unit="%" :default-value="DEFAULT_ANATOMY_APPEARANCE.head3d" @update:model-value="(head3d) => store.setAnatomyAppearance({ head3d })" />
              </div>
            </div>
          </div>
        </div>
        <div class="appearance-column">
          <div class="panel">
            <div class="p-head">
              <span>{{ t('settings.backdropPanelTitle') }}</span>
              <span v-if="isMinimalSkin" class="muted" style="font-size: 0.833333rem">{{ t('topbar.backdropMinimalNote') }}</span>
            </div>
            <div class="p-body appearance-panel-body">
              <div class="material-settings">
                <div class="material-field">
                  <div class="material-caption">
                    <div class="setting-k">{{ t('settings.backdropLabel') }}</div>
                    <div class="setting-desc">{{ t('settings.backdropDesc') }}</div>
                  </div>
                  <div class="material-group-label">{{ t('settings.backdropAmbientRec') }}</div>
                  <div class="material-picker" role="group" :aria-label="t('topbar.backdropAmbient')">
                    <button
                      v-for="b in ambientBackdrops"
                      :key="b.id"
                      type="button"
                      :class="{ active: !activeWorkspaceBackground && store.backdropId.value === b.id }"
                      :aria-pressed="!activeWorkspaceBackground && store.backdropId.value === b.id"
                      @click="store.setBackdrop(b.id)"
                    >
                      <span
                        class="material-surface"
                        :data-material="b.id"
                        :style="backdropSurfaceStyle(b.id, store.resolvedColorMode.value, true)"
                        aria-hidden="true"
                      ></span>{{ b.label }}
                    </button>
                  </div>
                  <div class="material-group-label">{{ t('settings.backdropPhotoCustom') }}</div>
                  <div class="material-picker" role="group" :aria-label="t('settings.backdropPhotoCustom')">
                    <button
                      v-for="b in photoBackdrops"
                      :key="b.id"
                      type="button"
                      :class="{ active: !activeWorkspaceBackground && store.backdropId.value === b.id }"
                      :aria-pressed="!activeWorkspaceBackground && store.backdropId.value === b.id"
                      @click="store.setBackdrop(b.id)"
                    >
                      <span
                        class="material-surface photo-thumb-surface"
                        :data-material="b.id"
                        :style="backdropSurfaceStyle(b.id, store.resolvedColorMode.value, true)"
                        aria-hidden="true"
                      ></span>{{ b.label }}
                    </button>
                    <button
                      v-for="image in workspaceBackgrounds"
                      :key="image.id"
                      type="button"
                      :class="{ active: activeWorkspaceBackground?.id === image.id }"
                      :aria-pressed="activeWorkspaceBackground?.id === image.id"
                      :title="image.name"
                      @click="selectWorkspaceBackground(image.id)"
                    >
                      <img class="background-thumb" :src="image.url" alt="" />
                      <span class="background-name">{{ image.name }}</span>
                    </button>
                    <button type="button" class="background-upload" :disabled="savingBackground" @click="backgroundInput?.click()">
                      {{ savingBackground ? t('settings.savingImage') : t('settings.uploadBackdrop') }}
                    </button>
                    <input ref="backgroundInput" type="file" accept="image/*" :aria-label="t('settings.pickBackdropAria')" hidden @change="uploadAppearanceImage($event, 'background')" />
                  </div>
                </div>

                <div class="material-field">
                  <div class="material-caption">
                    <div class="setting-k">{{ t('settings.appIconLabel') }}</div>
                    <div class="setting-desc">{{ t('settings.appIconDesc') }}</div>
                  </div>
                  <div class="material-controls" role="group" :aria-label="t('settings.appIconLabel')">
                    <img class="application-icon-preview" :src="workspaceIconUrl" :alt="t('settings.appIconAlt')" />
                    <button type="button" class="btn xs" :disabled="savingIcon" @click="iconInput?.click()">
                      {{ savingIcon ? t('settings.savingImage') : t('settings.uploadIcon') }}
                    </button>
                    <button v-if="savedWorkspaceIcon" type="button" class="btn xs" @click="setCustomWorkspaceIconEnabled(!activeWorkspaceIcon)">
                      {{ activeWorkspaceIcon ? t('settings.useDefaultIcon') : t('settings.useUploadedIcon') }}
                    </button>
                    <button type="button" class="btn xs" @click="openStartupSplashPreview()">
                      {{ t('settings.previewSplash') }}
                    </button>
                    <input ref="iconInput" type="file" accept="image/*,.ico" :aria-label="t('settings.pickIconAria')" hidden @change="uploadAppearanceImage($event, 'icon')" />
                  </div>
                </div>

                <div class="material-field material-colors">
                  <div class="material-caption">
                    <div class="setting-k">{{ t('settings.materialColorsLabel') }}</div>
                    <div class="setting-desc">{{ t('settings.materialColorsDesc') }}</div>
                  </div>
                  <div class="material-controls">
                    <div class="material-swatches" role="group" :aria-label="t('settings.materialColorsAria')">
                      <input
                        v-for="idx in ([0, 1, 2] as const)"
                        :key="idx"
                        type="color"
                        :value="store.backdropActiveColors.value[idx]"
                        :aria-label="t('settings.lightColorIndex', { idx: idx + 1 })"
                        :title="t('settings.lightColorIndex', { idx: idx + 1 })"
                        @input="updateBackdropColor(idx, ($event.target as HTMLInputElement).value)"
                      />
                    </div>
                    <div class="material-schemes" role="group" :aria-label="t('settings.materialSchemesAria')">
                      <button
                        v-for="preset in BACKDROP_COLOR_PRESETS"
                        :key="preset.id"
                        type="button"
                        class="btn xs"
                        :class="{ active: store.backdropColorScheme.value === preset.id }"
                        :aria-pressed="store.backdropColorScheme.value === preset.id"
                        @click="store.setBackdropColorScheme(preset.id)"
                      >
                        {{ preset.label }}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div class="background-treatment-heading">
                <span>{{ t('styleLab.bgTreatment') }}</span>
                <button
                  type="button"
                  class="btn xs"
                  :class="{ active: store.backdropTreatmentAutomatic.value }"
                  :aria-pressed="store.backdropTreatmentAutomatic.value"
                  :title="t('styleLab.bgTreatmentAutoTitle')"
                  @click="store.resetBackdropTreatment()"
                >{{ t('common.auto') }}</button>
              </div>
              <div class="knob-grid">
                <CompactSlider :label="t('styleLab.bgVeil')" :model-value="store.backdropVeilPct.value" :min="0" :max="BACKDROP_VEIL_MAX_PCT" :step="2" :decimals="0" unit="%" @update:model-value="store.setBackdropVeil" />
                <CompactSlider :label="t('styleLab.bgBlur')" :model-value="store.backdropTreatment.value.blurPx" :min="0" :max="BACKDROP_BLUR_MAX_PX" :step="1" :decimals="0" unit="px" @update:model-value="store.setBackdropBlur" />
                <CompactSlider :label="t('settings.bgSatFull')" :model-value="store.backdropTreatment.value.saturationPct" :min="20" :max="220" :step="1" :decimals="0" unit="%" @update:model-value="store.setBgSat" />
                <CompactSlider :label="t('settings.bgCov')" :model-value="store.bgCov.value" :min="0.4" :max="1.9" :step="0.05" :decimals="2" unit="×" :default-value="1.18" @update:model-value="store.setBgCov" />
                <CompactSlider :label="t('settings.cardAlpha')" :model-value="store.cardAlpha.value" :min="15" :max="100" :step="1" :decimals="0" unit="%" :default-value="64" @update:model-value="store.setCardAlpha" />
                <CompactSlider :label="t('settings.glassAlphaFull')" :model-value="store.glassAlpha.value" :min="16" :max="96" :step="2" :decimals="0" unit="%" :default-value="66" @update:model-value="store.setGlassAlpha" />
                <CompactSlider :label="t('settings.glassBlurFull')" :model-value="store.glassBlur.value" :min="0" :max="22" :step="1" :decimals="0" unit="px" :default-value="7" @update:model-value="store.setGlassBlur" />
              </div>
            </div>
          </div>

          <div class="panel">
            <div class="p-head">
              <span>{{ t('settings.palettesPanelTitle', { count: palettes.length }) }}</span>
              <span class="mono muted" style="font-size: 0.875rem">{{ paletteDisplayName(store.paletteId.value) }}</span>
            </div>
            <div class="p-body" style="padding: 12px">
              <div class="theme-ctrl-bar">
                <div class="seg">
                  <button type="button" :class="{ active: store.themeMode.value === 'light' }" @click="store.setThemeMode('light', $event)">{{ t('settings.modeLightFull') }}</button>
                  <button type="button" :class="{ active: store.themeMode.value === 'dark' }" @click="store.setThemeMode('dark', $event)">{{ t('settings.modeDarkFull') }}</button>
                  <button type="button" :class="{ active: store.themeMode.value === 'system' }" @click="store.setThemeMode('system', $event)">{{ t('topbar.modeSystem') }}</button>
                </div>
                <label class="inline-ctrl">
                  <span>{{ t('topbar.customAccent') }}</span>
                  <input type="color" :value="store.accentPickerColor.value" @input="store.setCustomAccent(($event.target as HTMLInputElement).value)" />
                </label>
                <div class="inline-ctrl">
                  <span>{{ t('settings.waveformColorLabel') }}</span>
                  <CustomSelect
                    size="sm"
                    style="width: 164px"
                    :model-value="store.waveformColorMode.value"
                    :options="waveformModeOptions"
                    @update:model-value="(v) => store.setWaveformAppearance(v as 'theme' | 'blue' | 'custom')"
                  />
                  <label
                    v-if="store.waveformColorMode.value === 'custom'"
                    class="inline-ctrl wave-custom-picker"
                    :title="t('settings.waveformCustomTitle')"
                  >
                    <input
                      type="color"
                      :aria-label="t('settings.waveformCustomTitle')"
                      :value="store.waveformCustomHex.value"
                      @input="store.setWaveformAppearance('custom', ($event.target as HTMLInputElement).value)"
                    />
                    <span class="mono muted">{{ store.waveformCustomHex.value }}</span>
                  </label>
                </div>
                <div class="inline-ctrl">
                  <span>{{ t('settings.globalScale') }}</span>
                  <input
                    type="range"
                    min="60"
                    max="130"
                    step="1"
                    :aria-label="t('settings.globalScale')"
                    :value="zoomPercent"
                    :style="{ width: '104px', '--fill': `${Math.max(0, Math.min(100, ((zoomPercent - 60) / 70) * 100))}%` }"
                    @input="store.setPageScale(Number(($event.target as HTMLInputElement).value) / 100, true)"
                  />
                  <span class="mono" style="min-width: 38px">{{ zoomPercent }}%</span>
                  <button type="button" class="btn xs" :disabled="store.autoPageScale.value" @click="store.resetAutoPageScale()">{{ t('common.auto') }}</button>
                </div>
              </div>

              <div class="palette-grid">
                <button
                  v-for="pal in palettes"
                  :key="pal.id"
                  type="button"
                  class="pal-card"
                  :class="{ active: store.paletteId.value === pal.id }"
                  :title="paletteDisplayName(pal.id)"
                  @click="store.setPalette(pal.id)"
                >
                  <span class="pal-name-txt">{{ paletteDisplayName(pal.id).split(' · ')[0] }}</span>
                  <span class="swatches">
                    <i :style="{ background: pal[store.resolvedColorMode.value][0] }" />
                    <i :style="{ background: pal[store.resolvedColorMode.value][1] }" />
                    <i :style="{ background: pal[store.resolvedColorMode.value][2] }" />
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 2. LAYOUT & SPLITTERS (T-36) -->
      <div v-else-if="activeTab === 'layout'" class="set-full-pane">
        <div class="panel">
          <div class="p-head">
            <span>{{ t('settings.layoutPanelTitle') }}</span>
            <span class="mono muted" style="font-size: 0.875rem">{{ t('settings.layoutPanelMeta') }}</span>
          </div>
          <div class="p-body" style="padding: 12px">
            <div class="settings-grid-2">
              <div class="setting-row">
                <div>
                  <div class="setting-k">{{ t('settings.densityLabel') }}</div>
                  <div class="setting-desc">{{ t('settings.densityDesc') }}</div>
                </div>
                <div class="seg">
                  <button
                    type="button"
                    :class="{ active: store.layoutDensity.value === 'compact' }"
                    @click="store.setLayoutPrefs({ density: 'compact' as LayoutDensity })"
                  >
                    {{ t('settings.densityCompact') }}
                  </button>
                  <button
                    type="button"
                    :class="{ active: store.layoutDensity.value === 'standard' }"
                    @click="store.setLayoutPrefs({ density: 'standard' as LayoutDensity })"
                  >
                    {{ t('settings.densityStandard') }}
                  </button>
                  <button
                    type="button"
                    :class="{ active: store.layoutDensity.value === 'spacious' }"
                    @click="store.setLayoutPrefs({ density: 'spacious' as LayoutDensity })"
                  >
                    {{ t('settings.densitySpacious') }}
                  </button>
                </div>
              </div>

              <div class="setting-row">
                <div>
                  <div class="setting-k">{{ t('settings.defaultTractViewLabel') }}</div>
                  <div class="setting-desc">{{ t('settings.defaultTractViewDesc') }}</div>
                </div>
                <div class="seg">
                  <button
                    type="button"
                    :class="{ active: store.defaultTractViewMode.value === '2d' }"
                    @click="store.setLayoutPrefs({ tractViewMode: '2d' })"
                  >
                    {{ t('settings.tractView2d') }}
                  </button>
                  <button
                    type="button"
                    :class="{ active: store.defaultTractViewMode.value === '3d' }"
                    @click="store.setLayoutPrefs({ tractViewMode: '3d' })"
                  >
                    {{ t('settings.tractView3d') }}
                  </button>
                </div>
              </div>

              <div class="setting-row">
                <div>
                  <div class="setting-k">{{ t('settings.trackScaleLabel') }}</div>
                  <div class="setting-desc">{{ t('settings.trackScaleDesc') }}</div>
                </div>
                <div class="seg">
                  <button
                    type="button"
                    :class="{ active: store.timelineTrackScale.value === 'compact' }"
                    @click="store.setLayoutPrefs({ trackScale: 'compact' as TimelineTrackScale })"
                  >
                    {{ t('settings.densityCompact') }}
                  </button>
                  <button
                    type="button"
                    :class="{ active: store.timelineTrackScale.value === 'standard' }"
                    @click="store.setLayoutPrefs({ trackScale: 'standard' as TimelineTrackScale })"
                  >
                    {{ t('settings.densityStandard') }}
                  </button>
                  <button
                    type="button"
                    :class="{ active: store.timelineTrackScale.value === 'tall' }"
                    @click="store.setLayoutPrefs({ trackScale: 'tall' as TimelineTrackScale })"
                  >
                    {{ t('settings.trackScaleTall') }}
                  </button>
                </div>
              </div>

              <div class="setting-row">
                <div>
                  <div class="setting-k">{{ t('settings.navPlacementLabel') }}</div>
                  <div class="setting-desc">{{ t('settings.navPlacementDesc') }}</div>
                </div>
                <div class="seg">
                  <button
                    type="button"
                    :class="{ active: store.navPlacement.value === 'left' }"
                    @click="store.setLayoutPrefs({ navPlacement: 'left' as NavPlacement })"
                  >
                    {{ t('settings.navLeft') }}
                  </button>
                  <button
                    type="button"
                    :class="{ active: store.navPlacement.value === 'top' }"
                    @click="store.setLayoutPrefs({ navPlacement: 'top' as NavPlacement })"
                  >
                    {{ t('settings.navTop') }}
                  </button>
                </div>
              </div>

              <div class="setting-row">
                <div>
                  <div class="setting-k">{{ t('settings.aiDockLabel') }}</div>
                  <div class="setting-desc">{{ t('settings.aiDockDesc') }}</div>
                </div>
                <div class="seg">
                  <button
                    type="button"
                    :class="{ active: store.aiDrawerDockMode.value === 'docked' }"
                    @click="store.setLayoutPrefs({ aiDockMode: 'docked' as AiDrawerDockMode })"
                  >
                    {{ t('settings.aiDockDocked') }}
                  </button>
                  <button
                    type="button"
                    :class="{ active: store.aiDrawerDockMode.value === 'overlay' }"
                    @click="store.setLayoutPrefs({ aiDockMode: 'overlay' as AiDrawerDockMode })"
                  >
                    {{ t('settings.aiDockOverlay') }}
                  </button>
                </div>
              </div>

              <div class="setting-row">
                <div>
                  <div class="setting-k">{{ t('settings.splitterGuideLabel') }}</div>
                  <div class="setting-desc">{{ t('settings.splitterGuideDesc') }}</div>
                </div>
                <label class="inline-ctrl">
                  <input type="checkbox" :checked="store.showSplitters.value" @change="onToggleShowSplitters" />
                  <span>{{ t('settings.showSplitterGuide') }}</span>
                </label>
              </div>

              <div class="setting-row">
                <div>
                  <div class="setting-k">{{ t('settings.autoScaleLabel') }}</div>
                  <div class="setting-desc">{{ t('settings.autoScaleDesc') }}</div>
                </div>
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end">
                  <input
                    type="range"
                    min="60"
                    max="130"
                    step="1"
                    :aria-label="t('settings.globalScale')"
                    :value="zoomPercent"
                    :style="{ width: '116px', '--fill': `${Math.max(0, Math.min(100, ((zoomPercent - 60) / 70) * 100))}%` }"
                    @input="store.setPageScale(Number(($event.target as HTMLInputElement).value) / 100, true)"
                  />
                  <span class="mono" style="min-width: 108px; text-align: right">{{ zoomPercent }}% ({{ store.autoPageScale.value ? t('common.auto') : t('common.manual') }})</span>
                  <button type="button" class="btn sm" :disabled="store.autoPageScale.value" @click="store.resetAutoPageScale()">{{ t('settings.restoreAutoScale') }}</button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="p-head">
            <span>{{ t('settings.splittersPanelTitle') }}</span>
            <button type="button" class="btn primary xs" :disabled="!isAnySplitterModified" @click="store.resetAllSplitters()">
              <IconSvg name="refresh" :size="11" />
              <span>{{ t('settings.resetAllSplitters') }}</span>
            </button>
          </div>
          <div class="p-body" style="padding: 12px; display: flex; flex-direction: column; gap: 10px">
            <div class="setting-desc">
              {{ t('settings.splittersPanelDesc') }}
            </div>
            <div class="settings-grid-2">
              <div v-for="grp in splitterGroups" :key="grp.id" class="editorial-card splitter-group-card">
                <div class="splitter-grp-head">
                  <div>
                    <strong style="font-size: 1rem">{{ grp.title }}</strong>
                    <div class="setting-desc">{{ grp.desc }}</div>
                  </div>
                  <button
                    type="button"
                    class="btn xs"
                    :disabled="!isGroupModified(grp.items)"
                    @click="resetSplitterGroup(grp.items, grp.title)"
                  >
                    {{ t('settings.resetSplitterGroup') }}
                  </button>
                </div>
                <div class="splitter-item-list">
                  <div v-for="item in grp.items" :key="item.storageKey" class="splitter-item-row">
                    <div class="splitter-item-label">
                      <span>{{ item.label }}</span>
                      <span class="splitter-item-meta mono">
                        {{ t('settings.splitterFactoryMeta', { val: item.factoryDefault, unit: item.unit, min: item.min, max: item.max }) }}
                        <span v-if="getSplitterSessionDiff(item) !== null" class="splitter-session-tag">
                          {{ t('settings.splitterSessionMeta', { val: getSplitterSessionDiff(item) ?? 0, unit: item.unit }) }}
                        </span>
                      </span>
                    </div>
                    <div class="splitter-item-ctrl">
                      <div class="splitter-input-wrap">
                        <input
                          type="number"
                          class="inp splitter-num-inp mono"
                          :min="item.min"
                          :max="item.max"
                          :step="item.unit === '%' ? 1 : 4"
                          :value="splitterDrafts[item.storageKey] ?? String(item.factoryDefault)"
                          :aria-label="t('settings.splitterInputAria', { label: item.label, unit: item.unit })"
                          @input="onSplitterDraftInput(item.storageKey, $event)"
                          @change="commitSplitterDefault(item)"
                          @blur="commitSplitterDefault(item)"
                          @keydown.enter.prevent="commitSplitterDefault(item)"
                        />
                        <span class="splitter-unit mono">{{ item.unit }}</span>
                      </div>
                      <button
                        type="button"
                        class="btn xs"
                        :disabled="!isSplitterModified(item.storageKey)"
                        :title="isSplitterModified(item.storageKey) ? t('settings.splitterResetTitle', { val: item.factoryDefault, unit: item.unit }) : t('settings.splitterAlreadyFactory')"
                        @click="store.resetSingleSplitter(item.storageKey)"
                      >
                        {{ t('settings.splitterResetBtn') }}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="p-head">
            <span>{{ t('settings.onboardingPanelTitle') }}</span>
            <div style="display: inline-flex; align-items: center; gap: 8px">
              <span class="mono muted" style="font-size: 0.875rem">
                {{ t('settings.onboardingProgress', { done: onboarding.completedCount.value, total: onboarding.availableTours.value.length }) }}
              </span>
              <button type="button" class="btn xs" @click="onResetAllOnboarding">
                <IconSvg name="refresh" :size="11" />
                <span>{{ t('settings.resetAllOnboarding') }}</span>
              </button>
            </div>
          </div>
          <div class="p-body" style="padding: 12px; display: flex; flex-direction: column; gap: 10px">
            <div class="setting-row">
              <div>
                <div class="setting-k">{{ t('settings.autoOnboardingLabel') }}</div>
                <div class="setting-desc">
                  {{ t('settings.autoOnboardingDesc') }}
                </div>
              </div>
              <label class="inline-ctrl">
                <input
                  type="checkbox"
                  :checked="onboarding.autoEnabled.value"
                  @change="onToggleAutoOnboarding"
                />
                <span>{{ onboarding.autoEnabled.value ? t('common.enabled') : t('common.disabled') }}</span>
              </label>
            </div>

            <div class="onboarding-tour-grid">
              <div
                v-for="tour in onboarding.availableTours.value"
                :key="tour.pageId"
                class="editorial-card onboarding-tour-card"
              >
                <div class="onboarding-tour-head">
                  <div class="onboarding-tour-title">
                    <IconSvg :name="tour.icon" :size="14" />
                    <strong>{{ tour.title }}</strong>
                  </div>
                  <span
                    class="model-status-pill"
                    :class="onboarding.completedPages.value[tour.pageId] ? 'ok' : 'neutral'"
                  >
                    {{ onboarding.completedPages.value[tour.pageId] ? t('settings.tourCompleted') : t('settings.tourPending') }}
                  </span>
                </div>
                <div class="setting-desc">{{ tour.shortDesc }}</div>
                <div class="onboarding-tour-actions">
                  <span class="mono muted" style="font-size: 0.8rem">{{ t('settings.tourStepsCount', { count: tour.steps.length }) }}</span>
                  <div style="display: inline-flex; align-items: center; gap: 6px">
                    <button
                      v-if="onboarding.completedPages.value[tour.pageId]"
                      type="button"
                      class="btn xs"
                      @click="onboarding.resetPage(tour.pageId)"
                    >
                      {{ t('common.reset') }}
                    </button>
                    <button
                      type="button"
                      class="btn xs primary"
                      @click="onboarding.openTourAndNavigate(store, tour.pageId)"
                    >
                      <IconSvg name="compass" :size="11" />
                      <span>{{ t('settings.replayNow') }}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 4.5. PORTABLE STORAGE & CACHE -->
      <div v-else-if="activeTab === 'storage' && isPortableRuntime" class="set-full-pane">
        <PortableCachePanel v-if="isPortableRuntime" />
      </div>

      <!-- 3. SHORTCUTS -->
      <div v-else-if="activeTab === 'shortcuts'" class="set-full-pane">
        <div class="shortcut-groups">
          <article v-for="group in shortcutGroups" :key="group.title" class="panel">
            <h3 class="p-head">{{ group.title }}</h3>
            <div v-for="row in group.rows" :key="row[0]" class="shortcut-line">
              <span>{{ row[0] }}</span>
              <span class="shortcut-keys">
                <template v-for="(tok, tIdx) in parseShortcutTokens(row[1])" :key="tIdx">
                  <kbd v-if="tok.kind === 'key'">{{ tok.text }}</kbd>
                  <span v-else class="shortcut-sep" aria-hidden="true">{{ tok.text }}</span>
                </template>
              </span>
            </div>
          </article>
        </div>
      </div>

      <!-- 4. ACOUSTIC ENGINE & LOCAL MODELS (T-38) -->
      <div v-else-if="activeTab === 'engine'" class="set-full-pane">
        <div class="panel">
          <div class="p-head">
            <span>{{ t('settings.enginePanelTitle') }}</span>
            <button type="button" class="btn xs" :disabled="checkingModels" @click="refreshEngineAndModels">
              <IconSvg name="refresh" :size="11" />
              <span>{{ t('settings.refreshEngineConn') }}</span>
            </button>
          </div>
          <div class="p-body" style="padding: 12px; display: flex; flex-direction: column; gap: 12px">
            <div class="settings-grid-2">
              <div class="setting-row">
                <div>
                  <div class="setting-k">{{ t('settings.jd2BaseLabel') }}</div>
                  <div class="setting-desc">{{ t('settings.jd2BaseDesc') }}</div>
                </div>
                <div style="display: flex; align-items: center; gap: 6px">
                  <span class="metric-chip mono" style="color: var(--accent); font-weight: 600">
                    {{ t('settings.jd2BaseChip') }}
                  </span>
                  <button v-if="activeSpeaker !== 'JD2'" type="button" class="btn xs primary" @click="ensureJd2Speaker">
                    {{ t('settings.switchBackJd2') }}
                  </button>
                </div>
              </div>

              <div class="setting-row">
                <div>
                  <div class="setting-k">{{ t('settings.defaultSynthEngineLabel') }}</div>
                  <div class="setting-desc">{{ t('settings.defaultSynthEngineDesc') }}</div>
                </div>
                <VoiceRenderSelect size="sm" wide />
              </div>

              <div class="setting-row">
                <div>
                  <div class="setting-k">{{ t('settings.synthGainLabel') }}</div>
                  <div class="setting-desc">{{ t('settings.synthGainDesc') }}</div>
                </div>
                <CustomSelect v-model="synthesisGainMode" :aria-label="t('settings.synthGainLabel')" size="sm" style="width: 224px"
                  :options="synthGainOptions" />
              </div>

              <div class="setting-row">
                <div>
                  <div class="setting-k">{{ t('settings.computeDeviceLabel') }}</div>
                  <div class="setting-desc">{{ staticWeb ? t('settings.computeDeviceDescWeb') : t('settings.computeDeviceDescLocal') }}</div>
                </div>
                <span
                  class="tree-tag mono"
                  style="padding: 5px 10px; opacity: 0.9; cursor: not-allowed; user-select: none"
                  :title="t('settings.computeDeviceTooltip')"
                >
                  {{ computeDeviceReadout }}
                </span>
              </div>

              <div class="setting-row">
                <div>
                  <div class="setting-k">{{ t('settings.vtlSolverLabel') }}</div>
                  <div class="setting-desc">{{ t('settings.vtlSolverDesc') }}</div>
                </div>
                <span
                  class="mono engine-status-readout"
                  :data-tone="engineStatusInfo.tone"
                >
                  {{ engineStatusInfo.label }}
                </span>
              </div>

              <div class="setting-row">
                <div>
                  <div class="setting-k">{{ t('settings.prosodyLabel') }}</div>
                  <div class="setting-desc">
                    {{ t('settings.prosodyDesc') }}
                  </div>
                </div>
                <label class="inline-ctrl">
                  <input
                    type="checkbox"
                    :checked="effectiveTextProsodyEnabled"
                    :disabled="!staticWeb && localModelsSummary.online && !prosodyRuntimeLoaded"
                    @change="onToggleTextProsody"
                  />
                  <span>
                    {{
                      !staticWeb && localModelsSummary.online && !prosodyRuntimeLoaded
                        ? t('settings.prosodyUnmounted')
                        : textProsodyEnabled
                          ? t('common.enabled')
                          : t('settings.prosodyDisabledRule')
                    }}
                  </span>
                </label>
              </div>
            </div>

            <div class="editorial-card spk-ref-card">
              <div>
                <div class="setting-k">{{ t('settings.speakerRefTitle') }}</div>
                <div class="setting-desc">{{ t('settings.speakerRefDesc') }}</div>
              </div>
              <SpeakerReferenceControls />
            </div>
          </div>
        </div>

        <!-- Core 9 Local ONNX Models (3x3 Grid) -->
        <BrowserModelsPanel v-if="BrowserModelsPanel" />
        <div v-else class="panel">
          <div class="p-head model-matrix-head">
            <span>{{ t('settings.modelsPanelTitle', { count: LOCAL_MODEL_TOTALS.count }) }}</span>
            <div class="model-matrix-toolbar">
              <span class="mono muted" style="font-size: 0.85rem">{{ modelMessage }}</span>
              <button
                type="button"
                class="btn xs"
                :class="{ active: folderPanelOpen }"
                :disabled="!localModelsSummary.online"
                @click="folderPanelOpen = !folderPanelOpen"
              >
                <IconSvg name="folder-open" :size="11" />
                <span>{{ t('settings.mountFromFolder') }}</span>
              </button>
              <button
                type="button"
                class="btn xs"
                :disabled="batchModelBusy || !localModelsSummary.online"
                @click="onLoadAllModels"
              >
                <span>{{ t('settings.loadAllModels') }}</span>
              </button>
              <button
                type="button"
                class="btn xs"
                :disabled="batchModelBusy || !localModelsSummary.online"
                @click="onUnloadAllModels"
              >
                <span>{{ t('settings.unloadAllModels') }}</span>
              </button>
              <button type="button" class="btn xs" :disabled="checkingModels" @click="checkLocalModels">
                <IconSvg name="refresh" :size="11" />
                <span>{{ t('settings.verifyWeights') }}</span>
              </button>
            </div>
          </div>
          <div class="p-body" style="padding: 12px; display: flex; flex-direction: column; gap: 10px">
            <input
              ref="singleOnnxInputRef"
              type="file"
              accept=".onnx"
              hidden
              @change="onSingleOnnxPicked"
            />
            <input
              ref="folderOnnxInputRef"
              type="file"
              webkitdirectory
              directory
              multiple
              hidden
              @change="onBrowserFolderPicked"
            />

            <!-- External Folder Mount Drawer -->
            <div v-if="folderPanelOpen" class="editorial-card model-folder-drawer">
              <div class="model-folder-row">
                <input
                  v-model="externalFolderInput"
                  type="text"
                  class="model-folder-input mono"
                  :placeholder="t('settings.folderInputPlaceholder')"
                  :disabled="mountingFolder"
                  @keydown.enter="onMountExternalFolderByPath"
                />
                <button
                  type="button"
                  class="btn sm primary"
                  :disabled="mountingFolder || !externalFolderInput.trim()"
                  @click="onMountExternalFolderByPath"
                >
                  <IconSvg name="folder" :size="13" />
                  <span>{{ mountingFolder ? t('settings.scanningFolder') : t('settings.scanAndMount') }}</span>
                </button>
                <button
                  type="button"
                  class="btn sm"
                  :disabled="mountingFolder"
                  @click="folderOnnxInputRef?.click()"
                >
                  <IconSvg name="upload" :size="13" />
                  <span>{{ t('settings.pickLocalFolder') }}</span>
                </button>
                <button
                  v-if="localModelsSummary.externalCount > 0"
                  type="button"
                  class="btn sm"
                  :disabled="batchModelBusy || mountingFolder"
                  @click="onResetAllModels"
                >
                  <IconSvg name="undo" :size="12" />
                  <span>{{ t('settings.resetAllBuiltin') }}</span>
                </button>
              </div>
              <div class="muted" style="font-size: 0.85rem">
                {{ t('settings.folderDrawerHint') }}
              </div>
            </div>

            <!-- Offline / Static Web Notice Banner -->
            <div v-if="!localModelsSummary.online" class="editorial-card model-offline-banner">
              <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
                <IconSvg name="download" :size="14" />
                <strong>{{ t('settings.offlineBannerTitle') }}</strong>
                <span class="muted">{{ t('settings.offlineBannerDesc') }}</span>
              </div>
              <a
                :href="`${APP_REPO_URL}/releases`"
                target="_blank"
                rel="noopener noreferrer"
                class="btn xs primary"
                style="text-decoration: none; flex: none"
              >
                <IconSvg name="download" :size="11" />
                <span>{{ t('settings.downloadOfflineApp') }}</span>
              </a>
            </div>

            <div class="model-spec-grid">
              <div
                v-for="m in mergedModelCards"
                :key="m.name"
                class="editorial-card model-spec-card selectable"
                :title="m.cardTooltip || undefined"
                :class="{
                  'is-loaded': localModelsSummary.online && m.loaded && m.available !== false,
                  'is-unloaded': !localModelsSummary.online || !m.loaded,
                  'is-external': localModelsSummary.online && m.source === 'external',
                  'is-busy': busyModelName === m.name,
                }"
              >
                <div class="model-spec-head">
                  <div class="model-spec-title-wrap">
                    <strong class="mono model-spec-name">{{ m.name }}</strong>
                    <span v-if="localModelsSummary.online && m.source === 'external'" class="model-ext-tag mono" :title="m.externalPath || m.externalLabel || ''">{{ t('settings.modelTagExternal') }}</span>
                    <span v-else-if="m.optionalSlot" class="model-ext-tag mono" :title="m.cardTooltip">{{ t('settings.modelTagMerged') }}</span>
                  </div>
                  <span
                    class="model-status-pill mono"
                    :title="m.cardTooltip || undefined"
                    :class="
                      !localModelsSummary.online
                        ? 'muted-pill'
                        : busyModelName === m.name
                          ? 'neutral'
                          : m.available === false
                            ? 'warn'
                            : m.loaded
                              ? 'ok'
                              : 'muted-pill'
                    "
                  >
                    {{
                      !localModelsSummary.online
                        ? (m.optionalSlot ? t('settings.modelStatusMergedOptional') : t('settings.modelStatusNeedDesktop'))
                        : busyModelName === m.name
                          ? t('settings.modelStatusSwitching')
                          : m.available === false
                            ? t('settings.modelStatusMissing')
                            : m.loaded
                              ? (m.inMemory ? t('settings.modelStatusLoadedInMem') : t('settings.modelStatusLoaded'))
                              : (m.optionalSlot ? t('settings.modelStatusMergedUnloaded') : t('settings.modelStatusUnloaded'))
                    }}
                  </span>
                </div>
                <div class="mono model-spec-nums">
                  <span>{{ m.paramsM.toFixed(2) }} M</span>
                  <span>·</span>
                  <span>{{ m.sizeMb.toFixed(2) }} MiB</span>
                  <span>·</span>
                  <span>{{ m.dtypeLabel }}</span>
                  <span v-if="m.loadMs != null && m.inMemory" class="muted" style="font-weight: 400">· {{ m.loadMs }} ms</span>
                </div>
                <div class="muted model-spec-role">
                  {{ !m.loaded && m.optionalFallbackHint ? m.optionalFallbackHint : m.role }}
                </div>
                <div v-if="m.source === 'external' && m.externalLabel" class="mono model-ext-file" :title="m.externalPath || m.externalLabel">
                  {{ t('settings.modelExtFileLabel', { label: m.externalLabel }) }}
                </div>
                <div class="model-card-actions">
                  <button
                    type="button"
                    class="btn xs"
                    :class="m.loaded ? '' : 'primary'"
                    :disabled="busyModelName === m.name || batchModelBusy || !localModelsSummary.online"
                    @click="toggleModelHotPlug(m)"
                  >
                    <span>{{ m.loaded ? t('settings.modelBtnUnload') : t('settings.modelBtnLoad') }}</span>
                  </button>
                  <button
                    type="button"
                    class="btn xs"
                    :disabled="busyModelName === m.name || batchModelBusy || !localModelsSummary.online"
                    @click="triggerSingleModelMount(m.name)"
                  >
                    <IconSvg name="file" :size="11" />
                    <span>{{ t('settings.modelBtnSwap') }}</span>
                  </button>
                  <button
                    v-if="m.source === 'external'"
                    type="button"
                    class="btn xs"
                    :disabled="busyModelName === m.name || batchModelBusy"
                    @click="onResetSingleModel(m.name)"
                  >
                    <span>{{ t('settings.modelBtnResetBuiltin') }}</span>
                  </button>
                </div>
              </div>
            </div>

            <div class="model-total-bar">
              <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
                <IconSvg name="cpu" :size="15" />
                <strong>{{ t('settings.modelTotalTitle', { count: activeCountedCards.length }) }}</strong>
                <span class="muted">{{ t('settings.modelTotalDesc') }}</span>
              </div>
              <span class="mono model-total-Readout">
                {{ t('settings.modelTotalReadout', { params: displayTotalParamsText, size: displayTotalSizeText }) }}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div v-else-if="activeTab === 'credits'" class="set-full-pane">
        <div class="panel">
          <div class="p-head">
            <span>{{ t('settings.creditsPanelTitle', { brand: APP_BRAND_NAME }) }}</span>
            <span class="mono muted" style="font-size: 0.833333rem">GPL-3.0-or-later</span>
          </div>
          <div class="p-body" style="padding: 12px; display: flex; flex-direction: column; gap: 10px">
            <div class="setting-row">
              <div>
                <div class="setting-k">{{ t('settings.creditsRepoTitle', { brand: APP_BRAND_NAME }) }}</div>
                <div class="setting-desc mono">{{ APP_REPO_URL }}</div>
              </div>
              <a
                class="btn sm primary"
                style="text-decoration: none"
                :href="APP_REPO_URL"
                target="_blank"
                rel="noopener noreferrer"
              >
                <IconSvg name="github" :size="13" />
                <span>{{ APP_REPO_SLUG }}</span>
                <IconSvg name="external-link" :size="11" />
              </a>
            </div>
            <div class="setting-row">
              <div>
                <div class="setting-k">{{ t('settings.updateSourceLabel') }}</div>
                <div class="setting-desc">{{ t('settings.updateSourceDesc') }}</div>
              </div>
              <div style="display: flex; align-items: center; gap: 6px; flex: none">
                <CustomSelect
                  v-model="updateSourceSelectModel"
                  :options="updateSourceOptions"
                  size="sm"
                  style="width: 292px"
                  :aria-label="t('settings.updateSourceLabel')"
                />
                <button type="button" class="btn sm" @click="openUpdateModal(true)">
                  <IconSvg name="refresh" :size="12" />
                  <span>{{ t('settings.checkUpdates') }}</span>
                </button>
                <button
                  type="button"
                  class="btn sm"
                  :class="{ primary: hasUnreadAnnouncements }"
                  @click="openAnnouncementModal(true)"
                >
                  <IconSvg name="bell" :size="12" />
                  <span>{{ hasUnreadAnnouncements ? t('settings.announcementsCount', { count: unreadAnnouncementCount }) : t('settings.announcementsShort') }}</span>
                </button>
              </div>
            </div>
            <div class="settings-grid-2">
              <div class="setting-row">
                <div>
                  <div class="setting-k">VocalTractLab 2.4 &amp; VoxFigura Core</div>
                  <div class="setting-desc">{{ t('settings.creditsVtlDesc') }}</div>
                </div>
                <span class="mono">GPL-3.0</span>
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-k">PhoneticToolbox v3</div>
                  <div class="setting-desc">{{ t('settings.creditsPtbDesc') }}</div>
                </div>
                <span class="mono">GPL-3.0</span>
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-k">{{ t('settings.creditsDictTitle') }}</div>
                  <div class="setting-desc">{{ t('settings.creditsDictDesc') }}</div>
                </div>
                <span class="mono">OFL / BSD / CC BY / Unicode</span>
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-k">SwiftF0 / DPDFNet2 / MediaPipe / SenseVoice / Three.js / ECharts</div>
                  <div class="setting-desc">{{ t('settings.creditsThirdPartyDesc') }}</div>
                </div>
                <span class="mono">MIT / Apache-2.0</span>
              </div>
            </div>

            <div style="display: flex; gap: 8px; flex-wrap: wrap">
              <button type="button" class="btn primary sm" @click="store.openOverlay('model-report')">
                <IconSvg name="cpu" :size="13" />
                <span>{{ t('settings.viewModelReport') }}</span>
              </button>
              <button type="button" class="btn sm" @click="store.openOverlay('guide')">
                <IconSvg name="book" :size="13" />
                <span>{{ t('settings.openUserGuide') }}</span>
              </button>
            </div>
          </div>
        </div>
        <ReferencesModal inline />
      </div>
    </section>
  </div>
</template>

<style scoped>
.interface-fonts {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 12px 14px;
  border: 1px solid var(--panel-border);
  border-radius: var(--r-panel);
  background: color-mix(in srgb, var(--app) 54%, transparent);
  min-width: 0;
}

.interface-fonts legend {
  padding: 0 6px;
  font-weight: 600;
  font-size: 0.958333rem;
}

.font-select-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  align-items: end;
}

.font-size-field {
  grid-column: 1 / -1;
}

.font-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.font-lbl {
  font-size: 0.916667rem;
  color: var(--muted);
  font-weight: 500;
}

.font-size-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.font-size-badge {
  font-size: 0.916667rem;
  font-weight: 700;
  color: var(--accent);
}

.font-size-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.font-size-bar input[type="range"] {
  min-width: 100px;
}

.font-size-bar .seg button {
  height: auto;
  min-height: 24px;
  padding: 3px 8px;
}

.font-size-bar .seg button.active {
  background: var(--accent);
  color: var(--on-accent);
  font-weight: 600;
}

.font-bottom-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding-top: 6px;
  border-top: 1px solid color-mix(in srgb, var(--panel-border) 60%, transparent);
}

.font-specimen {
  font-size: 1.08em;
  padding: 4px 10px;
  border-radius: var(--r-ctrl);
  background: var(--ctrl-bg);
  border: 1px solid var(--panel-border);
}

.section-heading {
  max-width: 1450px;
  margin: 2px auto 14px;
  font-size: 1.416667rem;
  font-weight: 650;
}

.nav-item {
  justify-content: flex-start;
  gap: 10px;
  min-height: 33px;
}

.style-card {
  position: relative;
  flex-direction: row;
  align-items: center;
  gap: 12px;
  min-height: 74px;
}

.style-card.flagship {
  border-color: color-mix(in srgb, var(--accent) 34%, var(--panel-border));
}

.style-card.active {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, var(--panel));
  box-shadow: inset 0 0 0 1px var(--accent);
}

.style-card.active .skin-card-title-row strong {
  color: var(--accent);
}

.skin-card-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.skin-card-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 1rem;
}

.skin-card-desc {
  font-size: 0.875rem;
  line-height: 1.35;
}

.skin-preview {
  width: 88px;
  height: 52px;
  grid-template-columns: 14px minmax(0, 1fr);
  grid-template-rows: 9px minmax(0, 1fr);
  gap: 3px;
  padding: 4px;
}

.settings-title {
  margin: 0 0 8px;
  padding: 2px 8px;
  font-size: 1.25rem;
  letter-spacing: 0.03em;
}
.set-content {
  container: settings / inline-size;
  scrollbar-gutter: stable;
}
.set-full-pane {
  max-width: 1450px;
  margin: 0 auto;
}
.appearance-pane {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
}
.appearance-column,
.appearance-panel-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}
.appearance-panel-body { padding: 12px; }
.style-color-mode {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
}
.curated-looks-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  padding: 8px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--border) 82%, transparent);
  background: color-mix(in srgb, var(--app) 54%, transparent);
}
.curated-looks-lbl {
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--muted);
  white-space: nowrap;
}
.curated-looks-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.curated-looks-pills .btn.xs {
  height: auto;
  min-height: 24px;
  padding: 3px 8px;
}
.curated-looks-pills .btn.xs.active {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--on-accent);
  font-weight: 600;
  box-shadow: none;
}
.saved-looks-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--r-panel);
  border: 1px solid color-mix(in srgb, var(--border) 84%, transparent);
  background: color-mix(in srgb, var(--app) 54%, transparent);
}
.saved-looks-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.saved-looks-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.saved-looks-title-wrap strong {
  font-size: 0.958333rem;
}
.saved-looks-title-wrap .muted {
  font-size: 0.81rem;
  line-height: 1.4;
}
.saved-looks-create {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.saved-look-inp {
  flex: 1 1 180px;
  min-width: 0;
}
.saved-looks-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.saved-look-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 10px;
  padding: 7px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--border) 84%, transparent);
  background: var(--panel);
}
.saved-look-row.is-default {
  border-color: color-mix(in srgb, var(--accent) 56%, var(--border));
}
.saved-look-row.active {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, var(--panel));
  box-shadow: inset 0 0 0 1px var(--accent);
}
.saved-look-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1 1 160px;
}
.saved-look-name-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.saved-look-name-row strong {
  font-size: 0.916667rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.saved-look-badge {
  flex: none;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 0.74rem;
  font-weight: 600;
  color: var(--on-accent);
  background: var(--accent);
}
.saved-look-meta {
  font-size: 0.8rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.saved-look-ops {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  flex: none;
}
.saved-look-ops .btn.xs {
  height: auto;
  min-height: 23px;
  padding: 2px 7px;
}
.saved-look-ops .btn.xs.icon-only {
  width: 24px;
  padding: 0;
}
.saved-look-empty {
  margin: 0;
  font-size: 0.833333rem;
  line-height: 1.5;
}
.appearance-pane .style-cards {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.appearance-pane .skin-preview { width: clamp(48px, 5.5cqw, 88px); }
.appearance-pane .skin-card-title-row { flex-wrap: wrap; justify-content: flex-start; }
@container settings (max-width: 790px) {
  .appearance-pane { grid-template-columns: minmax(0, 1fr); }
}
.connection-body {
  padding: 20px;
}
.set-nav .btn:not(.primary):not(.active) {
  box-shadow: none;
  background: transparent;
  border-color: transparent;
}

.knob-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 12px;
  padding: 10px;
  border: var(--border-w, 1px) solid var(--panel-border);
  border-radius: var(--r-panel);
  background: color-mix(in srgb, var(--app) 58%, transparent);
}

.theme-ctrl-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}

.inline-ctrl {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.916667rem;
  cursor: pointer;
}

.pal-name-txt {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.background-treatment-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.material-settings {
  display: grid;
  gap: 10px;
  min-width: 0;
}
.material-field {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 7px;
}
.material-caption {
  min-width: 0;
}
.material-group-label {
  font-size: 0.833333rem;
  font-weight: 600;
  color: var(--muted);
  margin-top: 2px;
}
.material-picker {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 94px), 1fr));
  gap: 7px;
  min-width: 0;
}
.material-picker button {
  display: grid;
  gap: 4px;
  min-width: 0;
  border: 1px solid color-mix(in srgb, var(--border) 88%, transparent);
  border-radius: var(--r-ctrl);
  padding: 4px 4px 5px;
  background: var(--panel);
  color: var(--text);
  font: inherit;
  font-size: 0.916667rem;
  cursor: pointer;
}
.material-picker .photo-thumb-surface {
  position: relative;
  overflow: hidden;
}
.material-picker .photo-thumb-surface::after {
  content: '';
  position: absolute;
  inset: 0;
  background: color-mix(in srgb, var(--app) 36%, transparent);
  pointer-events: none;
}
.material-picker button.active {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, var(--panel));
  box-shadow: inset 0 0 0 1px var(--accent);
  color: var(--accent);
  font-weight: 600;
}

.background-thumb { display: block; width: 100%; object-fit: cover; }
.background-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.application-icon-preview { width: 32px; height: 32px; object-fit: contain; border-radius: 6px; }
.material-picker .background-thumb,
.material-picker .material-surface {
  height: auto;
  min-height: 52px;
  aspect-ratio: 16 / 9;
  border-radius: max(2px, calc(var(--r-ctrl) - 2px));
}
.material-picker .background-upload {
  place-items: center;
}
.material-controls,
.material-swatches,
.material-schemes {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
}
.material-controls {
  gap: 6px 12px;
}
.material-swatches,
.material-schemes {
  gap: 6px;
}
.material-swatches input[type="color"] {
  width: 30px;
  height: 25px;
  padding: 2px;
  box-sizing: border-box;
  cursor: pointer;
}
/* Splitter Default Size & Reset Groups */
.splitter-group-card {
  gap: 8px;
}
.splitter-grp-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 6px;
  border-bottom: 1px solid color-mix(in srgb, var(--panel-border) 65%, transparent);
}
.splitter-item-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.splitter-item-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 0.916667rem;
  color: var(--text);
}
.splitter-item-label {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.splitter-item-meta {
  font-size: 0.791667rem;
  color: var(--muted);
}
.splitter-session-tag {
  color: var(--accent);
}
.wave-custom-picker {
  gap: 5px;
}
.engine-status-readout {
  font-weight: 600;
  color: var(--warning);
}
.engine-status-readout[data-tone="ok"] {
  color: var(--success);
}
.engine-status-readout[data-tone="checking"] {
  color: var(--accent);
}
.splitter-item-ctrl {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.splitter-input-wrap {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.splitter-num-inp {
  width: 72px;
  height: 26px;
  padding: 2px 6px;
  text-align: right;
  font-size: 0.875rem;
}
.splitter-unit {
  width: 18px;
  font-size: 0.833333rem;
  color: var(--muted);
}

/* Shortcuts */
.shortcut-groups {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr));
  gap: 12px;
  align-items: start;
}
.shortcut-groups h3 {
  margin: 0;
  font-size: 1.041667rem;
}
.shortcut-line {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 6px 12px;
  min-height: 36px;
  margin: 0 14px;
  padding: 6px 0;
  border-bottom: 1px solid var(--panel-border);
  font-size: 0.958333rem;
}
.shortcut-line > span:first-child {
  flex: 1 1 160px;
  min-width: 0;
  overflow-wrap: break-word;
}
.shortcut-line:last-child {
  border: 0;
}
.shortcut-keys {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 3px;
  flex: 0 1 auto;
  max-width: 100%;
  margin-left: auto;
}
.shortcut-sep {
  color: var(--muted);
  font-family: var(--font-mono);
  font-size: 0.85rem;
  padding: 0 2px;
  user-select: none;
}
.shortcut-line kbd {
  display: inline-block;
  padding: 2px 6px;
  color: var(--text);
  background: var(--rail);
  border: 1px solid var(--border);
  border-bottom-width: 2px;
  border-radius: 4px;
  font-family: var(--font-mono);
  font-size: 0.875rem;
  max-width: 100%;
  overflow-wrap: break-word;
}

/* Speaker Reference & Local 9-Model Matrix */
.spk-ref-card {
  gap: 9px;
}
.model-matrix-head {
  flex-wrap: wrap;
  gap: 8px;
}
.model-matrix-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.model-folder-drawer {
  gap: 7px;
  padding: 10px 12px;
  box-shadow: none;
  border-color: color-mix(in srgb, var(--accent) 40%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 36%, var(--panel));
}
.model-folder-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.model-folder-input {
  flex: 1 1 280px;
  min-width: 200px;
  height: 30px;
  padding: 0 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  font-size: 0.875rem;
}
.model-spec-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 9px;
}
@container desktop (max-width: 1180px) {
  .model-spec-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.model-spec-card {
  gap: 5px;
  padding: 10px 12px;
  box-shadow: none;
  transition: border-color 140ms ease, opacity 140ms ease, background-color 140ms ease, transform 120ms ease;
}
.model-spec-card:hover {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--panel-border));
}
.model-spec-card.is-unloaded {
  opacity: 0.68;
  border-style: dashed;
}
.model-spec-card.is-unloaded:hover {
  opacity: 0.92;
}
.model-spec-card.is-external {
  border-color: color-mix(in srgb, var(--accent) 62%, var(--panel-border));
}
.model-spec-card.is-busy {
  opacity: 0.78;
  pointer-events: none;
}
.model-spec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.model-spec-title-wrap {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.model-spec-name {
  font-size: 1rem;
  color: var(--text);
}
.model-ext-tag {
  padding: 0 5px;
  border-radius: 4px;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, transparent);
}
.model-status-pill {
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 0.8125rem;
  font-weight: 600;
  white-space: nowrap;
}
.model-status-pill.ok {
  background: color-mix(in srgb, var(--success) 16%, transparent);
  color: var(--success);
}
.model-status-pill.warn {
  background: color-mix(in srgb, var(--warning) 18%, transparent);
  color: var(--warning);
}
.model-status-pill.neutral {
  background: var(--selected);
  color: var(--accent);
}
.model-status-pill.muted-pill {
  background: color-mix(in srgb, var(--muted) 16%, transparent);
  color: var(--muted);
}
.model-spec-nums {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  font-size: 0.895rem;
  font-weight: 600;
  color: var(--accent);
}
.model-spec-role {
  font-size: 0.875rem;
  line-height: 1.45;
  flex: 1;
}
.model-ext-file {
  font-size: 0.8rem;
  color: var(--accent);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.model-card-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
  padding-top: 6px;
  border-top: 1px solid color-mix(in srgb, var(--panel-border) 65%, transparent);
}
.model-total-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 14px;
  border-radius: var(--r-panel);
  border: 1px solid color-mix(in srgb, var(--accent) 36%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 52%, var(--panel));
  font-size: 0.958333rem;
}
.model-total-Readout {
  font-size: 1.041667rem;
  font-weight: 700;
  color: var(--accent);
}
.model-offline-banner {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 14px;
  border-left: 3px solid var(--accent);
  box-shadow: none;
  font-size: 0.9rem;
}
.onboarding-tour-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 8px;
}
.onboarding-tour-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px 11px;
}
.onboarding-tour-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.onboarding-tour-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.94rem;
}
.onboarding-tour-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: auto;
  padding-top: 4px;
  border-top: 1px solid color-mix(in srgb, var(--panel-border) 65%, transparent);
}
</style>
