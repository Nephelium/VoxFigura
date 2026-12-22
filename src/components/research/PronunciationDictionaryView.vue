<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { HISTORICAL_CHINESE_SCHEMES } from '@vocalcut/g2p';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import CompactSlider from '@/components/common/CompactSlider.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import ReadingLayerFilterBar from '@/components/common/ReadingLayerFilterBar.vue';
import ModuleGuideButton from '@/components/guide/ModuleGuideButton.vue';
import SplitPane from '@/components/common/SplitPane.vue';
import {
  BAXTER_SAGART_OFFICIAL_URL,
  HISTORICAL_BYOD_NOTICE,
  HISTORICAL_NOTATION_PRESETS,
} from '@/data/historical-import';
import { DIALECT_BYOD_NOTICE, DIALECT_BYOD_PRESETS } from '@/data/dialect-byod-import';
import { ROUTED_LANGUAGE_LABELS, localizedHistoricalSchemeName } from '@/data/dictionary-registry';
import { t } from '@/i18n';
import type { McpDictDialectMeta, McpDictLookupItem, McpDictReading } from '@/data/mcpdict-client';
import { mandarinDictionaryOptions, sameDictionaryIpa, type DictionaryRow } from '@/data/pronunciation-dictionaries';
import {
  isPersonalOverrideBook,
  isPinnedMcpDictBook,
  isStandaloneDialectBook,
  isStandaloneHistoricalBook,
} from '@/data/user-lexicon';
import CustomOcRuleModal from './CustomOcRuleModal.vue';
import DialectStudioView from './DialectStudioView.vue';
import { formatEntryCandidateBadge } from '@/data/reading-layer-ui';
import { MCPDICT_HUB_ID, usePronunciationDictionaries } from './use-pronunciation-dictionaries';
import { usePronunciationColumns } from './use-pronunciation-columns';

const {
  groups, libraryQuery, pinnedSidebarSources, supersededSources, togglePinSource,
  isDictionaryPinned,
  source, book, dialect, selectedHistoricalMeta, selectedSiniticMeta, selectedCitations, isMcpDictHub,
  currentPersonal, personalOverrideBooks, builtinEditing, personalOnly,
  canSetPersonalActive, defaultRouteRole, isDefaultRouteActive, setAsDefaultRoute,
  openMcpUpgradeSearch, selectMcpHotDialect,
  query, searchMode, page, pageCount, visibleRows, filteredKeys, loading, catalogError,
  draft, editorUnits, pendingUnitEdits, draftPreviewIpa, changeScope, matchCount, scanning, scanProgress,
  selectDictionary, applySearch,
  openEntry, addEntry, selectVariant, selectUnit, clearEditor, clearBatch, previewBatch, saveEntry, saveDialectTools,
  nameDialog, beginCreate, beginRename, submitName, copyDictionary, useSelectedBook,
  deletion, beginDelete, confirmDelete, exportDictionary,
  tableImport, importError, importBusy, downloadImportExample, cancelTableImport, importFile, importPastedText, importRemoteUrl,
  reparseHistoricalImport, saveHistoricalSymbolPatches, reparseDialectByodImport, saveDialectByodSymbolPatches, switchTableImportMode, submitTableImport, saveCustomOcRuleDictionary,
  auditionTiming, isDefaultAuditionTiming, effectiveAuditionPreview, setAuditionSpeed, resetAuditionTiming,
  auditionState, playRowAudition, editRowInSynthesis, rowHasSavedProsody, clearDraftSavedProsody,
  callAliasInput, directCallAliases, hasDefaultDirectAliases, routedLanguages, callAliasConflict,
  submitCallAlias, deleteCallAlias, removeLanguageAlias, restoreLanguageAliases, restoreDictionaryAliases,
  isStaticWeb, MCPDICT_BYOD_NOTICE, MCPDICT_RELEASES_URL, MCPDICT_REPO_URL,
  mcpStatus, mcpBusy, mcpScanningDownloads, mcpDownloadCandidates, mcpLastDownloadsDir,
  mcpSourceMode, mcpRemoteReady, mcpRemoteLoading, mcpRemoteTotal, mcpRemoteMirror, mcpRemoteFetchedAt,
  mcpRemotePreviewChar, mcpRemotePreviewBusy, mcpRemotePreviewError, mcpRemotePreviewItem,
  setMcpSourceMode, refreshRemoteMcpIndex, previewRemoteMcpChar,
  mcpError, mcpPathInput, mcpCharQuery, mcpActiveChar, mcpDialectQuery,
  mcpGroupBy, mcpSelectedFacet, mcpIpaOnly, mcpHistoryOnly, mcpHideBuiltinDups, mcpPinnedOnly,
  mcpCatalog, mcpLookupResult, mcpDisplayItems, mcpSelectedItem, mcpPinningLangKey, mcpRefreshingTags, mcpUnpinPrompt,
  selectedBookReadingSummary, selectedBookReadingFilter, selectedBookNeedsTagRefresh,
  onUpdateSelectedBookReadingFilter, handleRefreshMcpTags,
  pickAndMountMcpDict, mountMcpDictFromInput, mountMcpDictCandidatePath, scanAndMountMcpDictDownloads, handleMcpDropFile, unmountMcpDictAction,
  formatMcpCandidateSubpath,
  runMcpCharLookup, clearMcpCharLookup, selectMcpItem, loadMoreMcpItems, refreshMcpQuery,
  findPinnedMcpDictBook, handlePinMcpDialect, requestUnpinMcpDialect, confirmUnpinMcpDialect,
  playMcpReadingAudition, sendMcpReadingToSynthesis,
} = usePronunciationDictionaries();

const tool = ref<InstanceType<typeof DialectStudioView>>();
const currentDialectDraft = () => tool.value?.getDraft() ?? dialect.value;
const layoutHost = ref<HTMLElement | null>(null);
const libraryBody = ref<HTMLElement | null>(null);
const createNameInputs = ref<HTMLInputElement[]>([]);
const importOpen = ref(false);
const importTab = ref<'file' | 'paste' | 'url' | 'mcpdict'>('file');
const pasteDraft = ref('');
const urlDraft = ref('');
const dragOver = ref(false);
const mcpDragOver = ref(false);
const ruleModalOpen = ref(false);
const editingRuleBook = ref<typeof book.value>(undefined);
const importFileInput = ref<HTMLInputElement | null>(null);
const importPicker = ref<HTMLButtonElement | null>(null);
const collapsedGroups = ref<Record<string, boolean>>({ historical: true, sinitic: true });
function isGroupExpanded(group: { kind: string; collapsible?: boolean; sources: readonly { id: string }[] }): boolean {
  if (!group.collapsible) return true;
  if (libraryQuery.value.trim()) return true;
  if (group.sources.some((s) => s.id === source.value.id)) return true;
  return !collapsedGroups.value[group.kind];
}
function toggleGroupCollapse(kind: string): void {
  collapsedGroups.value = { ...collapsedGroups.value, [kind]: !collapsedGroups.value[kind] };
}
const { columnStyles, splitters, setPosition } = usePronunciationColumns(layoutHost);
const ruleHost = ref<HTMLElement | null>(null);
const editorTab = ref<'entry' | 'sandhi'>('entry');
const hasSandhiEditor = computed(() => dialect.value !== undefined && dialect.value.base !== 'cmn');
watch(() => source.value.id, () => { if (!hasSandhiEditor.value) editorTab.value = 'entry'; });
const isEditable = computed(() => source.value.kind === 'personal' || source.value.kind === 'dialect');
const isCurrent = computed(() => Boolean(book.value && isPersonalOverrideBook(book.value) && book.value.id === currentPersonal.value.id));
const MCP_HOT_DIALECTS = ['廣州', '蘇州', '武漢', '長沙', '南昌', '太原', '福州', '潮州', '溫州', '南京', '西安', '哈爾濱'] as const;
const historicalUpgradeKeyword = computed(() =>
  source.value.id === 'builtin:ltc-zhengzhang-oc'
    ? '鄭張'
    : source.value.id === 'builtin:ltc-sagart2019-oc'
      ? '白沙'
      : '',
);
const batchMode = computed(() => changeScope.value === 'batch');
const targetName = computed(() => source.value.builtin ? currentPersonal.value.name : source.value.name);
const sourceLabel = computed(() => {
  if (source.value.kind === 'personal') {
    if (isPinnedMcpDictBook(book.value)) return t('research.dict.role.mcpPinned');
    if (book.value?.customOcRules) return t('research.dict.role.ocRule');
    if (isStandaloneHistoricalBook(book.value)) return t('research.dict.role.extHist');
    if (isStandaloneDialectBook(book.value)) return t('research.dict.role.extDialect');
    return t('research.dict.kind.personal');
  }
  return ({
    dialect: t('research.dict.kind.dialect'),
    preset: t('research.dict.kind.preset'),
    mcpdict: t('research.dict.kind.mcpdict'),
    mandarin: t('research.dict.kind.mandarin'),
    english: t('research.dict.kind.english'),
    kana: t('research.dict.kind.kana'),
    japanese: t('research.dict.kind.japanese'),
    korean: t('research.dict.kind.korean'),
    cantonese: t('research.dict.kind.cantonese'),
    historical: t('research.dict.kind.historical'),
    sinitic: t('research.dict.kind.sinitic'),
  })[source.value.kind];
});
const prosodyModeBadge = computed<{ label: string; highlight: boolean; title: string }>(() => {
  const k = source.value.kind;
  if (k === 'mcpdict') {
    return {
      label: t('research.dict.prosody.mcp.label'),
      highlight: false,
      title: t('research.dict.prosody.mcp.title'),
    };
  }
  if (k === 'sinitic') {
    if (selectedSiniticMeta.value?.catalogOnly) {
      return {
        label: t('research.dict.prosody.siniticCatalog.label'),
        highlight: false,
        title: t('research.dict.prosody.siniticCatalog.title', { name: selectedSiniticMeta.value.name }),
      };
    }
    return {
      label: t('research.dict.prosody.sinitic.label'),
      highlight: false,
      title: t('research.dict.prosody.sinitic.title'),
    };
  }
  if (k === 'historical' || (k === 'personal' && book.value?.sourceMeta?.isHistorical)) {
    return {
      label: t('research.dict.prosody.historical.label'),
      highlight: false,
      title: t('research.dict.prosody.historical.title'),
    };
  }
  if (k === 'personal' && book.value?.baseDictionaryId === 'external:mcpdict') {
    return {
      label: t('research.dict.prosody.mcpPinned.label'),
      highlight: false,
      title: t('research.dict.prosody.mcpPinned.title'),
    };
  }
  if (k === 'cantonese' || k === 'dialect' || k === 'preset') {
    return {
      label: t('research.dict.prosody.ruleDialect.label'),
      highlight: false,
      title: t('research.dict.prosody.ruleDialect.title'),
    };
  }
  if (k === 'kana') {
    return {
      label: t('research.dict.prosody.kana.label'),
      highlight: false,
      title: t('research.dict.prosody.kana.title'),
    };
  }
  if (k === 'japanese') {
    return {
      label: t('research.dict.prosody.ja.label'),
      highlight: true,
      title: t('research.dict.prosody.ja.title'),
    };
  }
  if (k === 'korean') {
    return {
      label: t('research.dict.prosody.ko.label'),
      highlight: true,
      title: t('research.dict.prosody.ko.title'),
    };
  }
  if (k === 'mandarin' || k === 'english') {
    return {
      label: t('research.dict.prosody.ja.label'),
      highlight: true,
      title: t('research.dict.prosody.neural.title'),
    };
  }
  return {
    label: t('research.dict.prosody.personal.label'),
    highlight: false,
    title: t('research.dict.prosody.personal.title'),
  };
});

const searchModeOptions = computed<ReadonlyArray<SelectOption<'word' | 'ipa'>>>(() => [
  { value: 'word', label: builtinEditing.value ? t('research.dict.searchField.word') : t('research.dict.searchField.wordOrNote') },
  { value: 'ipa', label: 'IPA' },
]);

const variantOptions = computed<ReadonlyArray<SelectOption<string>>>(() =>
  (draft.value?.row?.variants ?? []).map((variant) => {
    const badge = formatEntryCandidateBadge(draft.value?.row?.entry, variant);
    return {
      value: variant,
      label: badge ? `${variant} · ${badge}` : variant,
    };
  }),
);

const langOptions = computed<ReadonlyArray<SelectOption<'zh' | 'en' | 'ja' | 'ko' | 'yue' | 'ltc' | 'ipa'>>>(() => [
  { value: 'zh', label: t('research.dict.lang.zhMandarin') },
  { value: 'ltc', label: t('research.dict.lang.ltcLong') },
  { value: 'en', label: t('research.dict.lang.en') },
  { value: 'ja', label: t('research.dict.lang.ja') },
  { value: 'ko', label: t('research.dict.lang.ko') },
  { value: 'yue', label: t('research.dict.lang.yue') },
  { value: 'ipa', label: t('research.dict.lang.ipa') },
]);

const standardOptions = computed<ReadonlyArray<SelectOption<string>>>(() => {
  const current = draft.value?.standard ?? '';
  const items: SelectOption<string>[] = [{ value: '', label: t('research.dict.std.general') }];
  if (draft.value?.language === 'ltc') {
    if (current && !HISTORICAL_CHINESE_SCHEMES.some(item => item.dictId === current)) {
      items.push({ value: current, label: current });
    }
    for (const scheme of HISTORICAL_CHINESE_SCHEMES) {
      items.push({ value: scheme.dictId, label: localizedHistoricalSchemeName(scheme.id, scheme.name) });
    }
    return items;
  }
  if (current && !mandarinDictionaryOptions.some(item => item.value === current)) {
    items.push({ value: current, label: current });
  }
  for (const item of mandarinDictionaryOptions) {
    items.push({ value: item.value, label: item.label });
  }
  return items;
});

const importKindOptions = computed<ReadonlyArray<SelectOption<'personal' | 'dialect'>>>(() => [
  { value: 'personal', label: t('research.dict.import.personal') },
  { value: 'dialect', label: t('research.dict.import.dialect') },
]);

const importColumnLabels = computed(() =>
  tableImport.value?.kind === 'dialect'
    ? [t('research.dict.col.word'), t('research.dict.col.ipa'), t('research.dict.col.note'), t('research.dict.col.tone')]
    : [t('research.dict.col.word'), t('research.dict.col.ipa'), t('research.dict.col.note')],
);

function importColumnOptions(fieldIndex: number): SelectOption<number>[] {
  const headerRow = tableImport.value?.rows[0] ?? [];
  const opts: SelectOption<number>[] = fieldIndex >= 2 ? [{ value: -1, label: t('research.dict.col.none') }] : [];
  headerRow.forEach((cell, idx) => {
    opts.push({ value: idx, label: `${idx + 1} · ${cell || t('research.dict.col.empty')}` });
  });
  return opts;
}

const importPreviewRows = computed(() => {
  if (!tableImport.value) return [];
  const start = tableImport.value.header ? 1 : 0;
  return tableImport.value.rows.slice(start, start + 5);
});

const editorHeading = computed(() => {
  if (!draft.value) return '';
  if (draft.value.mode === 'add') return t('research.dict.draft.add');
  if (draft.value.mode === 'copy') return t('research.dict.draft.copy', { word: draft.value.row?.word ?? '' });
  return draft.value.row?.word || t('research.dict.draft.edit');
});

function activateRow(event: MouseEvent | KeyboardEvent, row: DictionaryRow) {
  const selection = window.getSelection();
  if (event instanceof MouseEvent && event.detail && selection && !selection.isCollapsed &&
    (event.currentTarget as HTMLElement).contains(selection.anchorNode)) return;
  openEntry(row);
  editorTab.value = 'entry';
}

function isRowAuditioning(rowId: string, mode: 'syllable' | 'flow'): boolean {
  return auditionState.value?.rowId === rowId && auditionState.value?.mode === mode;
}

const activeDraftRow = computed<DictionaryRow | undefined>(() => {
  const entry = draft.value;
  if (!entry) return undefined;
  const ipa = draftPreviewIpa.value || entry.ipa.trim();
  if (!ipa) return entry.row;
  const ipaChanged = Boolean(entry.row && !sameDictionaryIpa(ipa, entry.row.ipa));
  const cleanTone = entry.tone.trim();
  const baseRow = entry.row
    ? {
        ...entry.row,
        ...(ipaChanged
          ? {
              entry: entry.row.entry
                ? {
                    ...entry.row.entry,
                    ipaJoined: ipa,
                    ipaPhones: [],
                    entryProsody: undefined,
                    f0Contour: undefined,
                    segmentRatios: undefined,
                    segmentPoses: undefined,
                  }
                : undefined,
              dialectEntry: entry.row.dialectEntry
                ? { ...entry.row.dialectEntry, ipa, prosody: undefined }
                : undefined,
            }
          : {}),
      }
    : { id: 'draft', word: entry.word.trim() || t('research.dict.draft.newWord'), ipa };
  return {
    ...baseRow,
    word: entry.word.trim() || entry.row?.word || t('research.dict.draft.newWord'),
    ipa,
    tone: cleanTone || undefined,
    note: entry.note.trim() || undefined,
  };
});

async function startCreate(kind: 'personal' | 'dialect') {
  if (nameDialog.value?.kind !== kind) beginCreate(kind);
  await nextTick();
  createNameInputs.value[0]?.focus();
}

async function createDictionary() {
  submitName();
  if (!nameDialog.value) {
    await nextTick();
    libraryBody.value?.querySelector<HTMLButtonElement>('.pd-source.selected')?.focus();
  }
}

const cldfLangOptions = computed<ReadonlyArray<SelectOption<string>>>(() => [
  { value: '', label: t('research.dict.filter.allLangs') },
  ...(tableImport.value?.languages ?? []).map((lang) => ({ value: lang, label: lang })),
]);

function openRuleModal(forEdit = false) {
  editingRuleBook.value = forEdit ? book.value : undefined;
  ruleModalOpen.value = true;
}

async function handleSaveCustomRules(payload: Parameters<typeof saveCustomOcRuleDictionary>[0]) {
  const ok = await saveCustomOcRuleDictionary(payload);
  if (ok) ruleModalOpen.value = false;
}

async function openImportModal() {
  importOpen.value = true;
  importTab.value = 'file';
  dragOver.value = false;
  await nextTick();
  importPicker.value?.focus();
}

function closeImportModal() {
  importOpen.value = false;
  dragOver.value = false;
  cancelTableImport();
}

async function handleDropFile(event: DragEvent) {
  dragOver.value = false;
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  await importFile(file, currentDialectDraft());
  if (!tableImport.value && !importError.value) {
    importOpen.value = false;
  }
}

function formatFileSizeMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function onMcpDrop(event: DragEvent) {
  mcpDragOver.value = false;
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  await handleMcpDropFile(file);
}

async function submitPasteImport() {
  await importPastedText(pasteDraft.value);
}

async function submitUrlImport() {
  await importRemoteUrl(urlDraft.value);
  if (!tableImport.value && !importError.value) {
    importOpen.value = false;
  }
}

async function openImport(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  await importFile(file, currentDialectDraft());
  if (!tableImport.value && !importError.value) {
    importOpen.value = false;
  }
}

function submitImportAndClose() {
  submitTableImport();
  if (!tableImport.value && !importError.value) {
    importOpen.value = false;
  }
}

const mcpFacetOptions = computed<ReadonlyArray<SelectOption<string>>>(() => [
  { value: '', label: t('research.dict.filter.allPartitions') },
  ...(mcpCatalog.value?.facets ?? []).map((f) => ({
    value: f.name,
    label: `${f.name} (${f.count})`,
    keywords: f.name,
  })),
]);

const mcpTotalCount = computed(() =>
  mcpActiveChar.value && mcpLookupResult.value
    ? mcpLookupResult.value.total
    : (mcpCatalog.value?.total ?? 0),
);

const mcpPreviewDisplayTitle = computed(() =>
  mcpSourceMode.value === 'remote'
    ? (Array.from(mcpRemotePreviewChar.value.trim())[0] || t('research.dict.mcp.singleCharFallback'))
    : mcpActiveChar.value,
);

function formatMcpFetchedTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return '';
  }
}

function mcpReadingsForItem(item: McpDictDialectMeta | McpDictLookupItem) {
  if ('readings' in item) return item.readings;
  if (mcpSourceMode.value === 'remote' && mcpRemotePreviewItem.value?.langKey === item.langKey) {
    return mcpRemotePreviewItem.value.readings;
  }
  return [];
}

function mcpPartitionToneClass(item: McpDictDialectMeta): string {
  const text = `${item.partition} ${item.atlasPartition} ${item.province}`;
  if (item.isHistorical || /歷史|历史|上古|中古|近代|切韻|廣韻/u.test(text)) return 'pd-strip-violet';
  if (/官話|官话|冀魯|中原|蘭銀|西南|江淮|東北/u.test(text)) return 'pd-strip-accent';
  if (/吳|吴|徽|贛|赣/u.test(text)) return 'pd-strip-teal';
  if (/閩|闽|平話|平话|土話/u.test(text)) return 'pd-strip-warning';
  if (/粵|粤|客/u.test(text)) return 'pd-strip-success';
  if (/湘|晉|晋/u.test(text)) return 'pd-strip-danger';
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  const palette = ['pd-strip-accent', 'pd-strip-teal', 'pd-strip-violet', 'pd-strip-warning', 'pd-strip-success', 'pd-strip-danger'];
  return palette[Math.abs(hash) % palette.length];
}

function jumpToMcpDictHub() {
  importOpen.value = false;
  selectDictionary(MCPDICT_HUB_ID);
}

function openMcpSingleTableImport() {
  importOpen.value = true;
  importTab.value = 'file';
  dragOver.value = false;
}

function mcpAuditionRowId(item: McpDictDialectMeta, reading: McpDictReading): string {
  return `mcp:${item.langKey}:${reading.ipa}`;
}

async function handleDialectTourAction(event: Event): Promise<void> {
  const detail = (event as CustomEvent<{
    actionId?: string;
    pageId?: string;
    done?: (patch?: { label?: string; disabled?: boolean; note?: string }) => void;
  }>).detail;
  if (!detail || (detail.pageId && detail.pageId !== 'dialect')) return;
  const finish = (patch?: { label?: string; disabled?: boolean; note?: string }) => {
    void nextTick().then(() => {
      requestAnimationFrame(() => detail.done?.(patch));
    });
  };
  if (detail.actionId === 'dialect-open-mcpdict') {
    importOpen.value = false;
    selectDictionary(MCPDICT_HUB_ID);
    finish({ label: t('research.dict.tour.switchedMcp') });
    return;
  }
  if (detail.actionId === 'dialect-tour-show-default') {
    importOpen.value = false;
    if (isMcpDictHub.value) {
      selectDictionary('mandarin:UntPhesoca宽');
      await nextTick();
    }
    editorTab.value = 'entry';
    if (libraryBody.value) libraryBody.value.scrollTop = 0;
    finish();
    return;
  }
  if (detail.actionId === 'dialect-tour-show-entry') {
    importOpen.value = false;
    if (isMcpDictHub.value || source.value.id === 'yue') {
      selectDictionary('mandarin:UntPhesoca宽');
      await nextTick();
    }
    editorTab.value = 'entry';
    if (!draft.value) {
      for (let i = 0; i < 6 && !visibleRows.value.length; i++) {
        await new Promise((r) => setTimeout(r, 35));
      }
      if (visibleRows.value[0]) {
        openEntry(visibleRows.value[0]);
      }
    }
    finish();
    return;
  }
  if (detail.actionId === 'dialect-tour-show-tools') {
    importOpen.value = false;
    if (isMcpDictHub.value || source.value.id === 'yue') {
      selectDictionary('mandarin:UntPhesoca宽');
      await nextTick();
    }
    editorTab.value = 'entry';
    await nextTick();
    const aliasEl = layoutHost.value?.querySelector<HTMLElement>('[data-tour="dialect-call-aliases"]');
    aliasEl?.scrollIntoView({ block: 'center', behavior: 'instant' });
    finish();
    return;
  }
  if (detail.actionId === 'dialect-tour-open-yue-sandhi') {
    importOpen.value = false;
    selectDictionary('yue');
    await nextTick();
    editorTab.value = 'sandhi';
    const exampleEl = libraryBody.value?.querySelector<HTMLElement>('[data-tour="dialect-example-entry"]');
    exampleEl?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    finish();
    return;
  }
  if (detail.actionId === 'dialect-tour-open-yue-tone') {
    importOpen.value = false;
    selectDictionary('yue');
    await nextTick();
    editorTab.value = 'entry';
    tool.value?.setToolTab('tone');
    await nextTick();
    const boardEl = layoutHost.value?.querySelector<HTMLElement>('[data-tour="dialect-studio-panel"], [data-tour="dialect-tone-board"]');
    boardEl?.scrollIntoView({ block: 'start', behavior: 'instant' });
    finish();
    return;
  }
  if (detail.actionId === 'dialect-tour-show-mcpdict') {
    importOpen.value = false;
    if (libraryBody.value) libraryBody.value.scrollTop = 0;
    const mcpEl = libraryBody.value?.querySelector<HTMLElement>('[data-tour="dialect-mcpdict-entry"]');
    mcpEl?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    finish();
  }
}

onMounted(() => {
  window.addEventListener('vocalcut:tour-action', handleDialectTourAction);
});
onBeforeUnmount(() => {
  window.removeEventListener('vocalcut:tour-action', handleDialectTourAction);
});
</script>

<template>
  <div ref="layoutHost" class="pd-shell" :style="columnStyles" :aria-label="t('research.dict.ui.shellAria')">
    <aside class="panel pd-library" data-tour="dialect-library" aria-labelledby="pd-library-title">
      <header class="p-head">
        <h2 id="pd-library-title">{{ t('research.dict.ui.libTitle') }}</h2>
        <div class="pd-actions" data-tour="dialect-import-export">
          <button type="button" class="btn xs" :aria-expanded="importOpen" @click="openImportModal">
            <IconSvg name="upload" :size="12" /> {{ t('common.import') }}
          </button>
          <button type="button" class="btn xs" :disabled="!dialect && !book"
            :title="dialect || book ? t('research.dict.ui.exportTitleOk') : t('research.dict.ui.exportTitleNeedCopy')"
            @click="exportDictionary(currentDialectDraft())">
            <IconSvg name="download" :size="12" /> {{ t('common.export') }}
          </button>
        </div>
      </header>
      <div class="pd-library-actions">
        <button type="button" class="btn xs" @click="startCreate('personal')"><IconSvg name="plus" :size="11" />{{ t('research.dict.ui.btnPersonal') }}</button>
        <button type="button" class="btn xs" @click="startCreate('dialect')"><IconSvg name="plus" :size="11" />{{ t('research.dict.ui.btnDialect') }}</button>
        <button type="button" class="btn xs" @click="openRuleModal(false)" :title="t('research.dict.ui.btnOcRuleTitle')"><IconSvg name="plus" :size="11" />{{ t('research.dict.ui.btnOcRule') }}</button>
      </div>
      <div class="pd-library-search">
        <input v-model="libraryQuery" class="inp" type="search" :placeholder="t('research.dict.ui.libSearchPh')" :aria-label="t('research.dict.ui.libSearchAria')" />
      </div>
      <div ref="libraryBody" class="p-body pd-scroll">
        <section v-if="pinnedSidebarSources.length" class="pd-group">
          <h3><IconSvg name="pin" :size="11" /> {{ t('research.dict.ui.pinnedHead') }}</h3>
          <div v-for="item in pinnedSidebarSources" :key="'pinned:' + item.id" class="pd-source-wrap">
            <button type="button" class="pd-source" :class="{ selected: source.id === item.id }"
              :aria-pressed="source.id === item.id" @click="selectDictionary(item.id)">
              <IconSvg name="star" :size="12" />
              <span>{{ item.name }}</span>
              <small v-if="item.roleBadge" class="pd-badge-muted">{{ item.roleBadge }}</small>
            </button>
            <button v-if="item.kind !== 'mcpdict'" type="button" class="btn xs icon-only pd-pin-toggle"
              :title="t('research.dict.ui.unpinTitle')" :aria-label="t('research.dict.ui.unpinAria')" @click.stop="togglePinSource(item.id)">
              <IconSvg name="close" :size="10" />
            </button>
          </div>
        </section>
        <section v-for="group in groups" :key="group.kind" class="pd-group">
          <button v-if="group.collapsible" type="button" class="pd-group-toggle"
            :aria-expanded="isGroupExpanded(group)" @click="toggleGroupCollapse(group.kind)">
            <IconSvg :name="isGroupExpanded(group) ? 'chevron-down' : 'chevron-right'" :size="12" />
            <span>{{ group.title }}</span>
            <small class="mono muted">{{ group.sources.length }}</small>
          </button>
          <h3 v-else>{{ group.title }}</h3>
          <form v-if="nameDialog && nameDialog.kind === group.kind" class="pd-create"
            @submit.prevent="createDictionary" @keydown.esc.stop.prevent="nameDialog = undefined">
            <IconSvg name="book" :size="13" />
            <input ref="createNameInputs" v-model="nameDialog.value" class="inp" :aria-label="t('research.dict.ui.newNameAria', { group: group.title })"
              :placeholder="t('research.dict.ui.newNamePh')" maxlength="80" required />
            <button type="submit" class="btn xs primary" :aria-label="t('research.dict.ui.confirmCreate')" :title="t('research.dict.ui.confirmCreate')">
              <IconSvg name="check" :size="12" />
            </button>
            <button type="button" class="btn xs" :aria-label="t('research.dict.ui.cancelCreate')" :title="t('research.dict.ui.cancelCreate')" @click="nameDialog = undefined">
              <IconSvg name="close" :size="12" />
            </button>
          </form>
          <template v-if="isGroupExpanded(group)">
            <p v-if="group.kind === 'personal' && !group.sources.length" class="muted pd-empty-inline">
              {{ t('research.dict.ui.emptyPersonal') }}
            </p>
            <p v-else-if="group.kind === 'dialect' && !group.sources.length" class="muted pd-empty-inline">
              {{ t('research.dict.ui.emptyDialect') }}
            </p>
            <div v-for="item in group.sources" :key="item.id" class="pd-source-wrap">
              <button type="button" class="pd-source"
                :data-tour="item.id === 'yue' ? 'dialect-example-entry' : (item.kind === 'mcpdict' ? 'dialect-mcpdict-entry' : undefined)"
                :title="item.id === 'yue' ? t('research.dict.ui.yueDemoTitle') : undefined"
                :class="{ selected: source.id === item.id }" :aria-pressed="source.id === item.id"
                @click="selectDictionary(item.id)">
                <IconSvg :name="item.kind === 'mcpdict' ? 'dialect' : 'book'" :size="13" />
                <span>{{ item.name }}</span>
                <small v-if="item.kind === 'mcpdict'" class="pd-badge-muted">
                  {{ !isStaticWeb && mcpStatus.mounted
                    ? t('research.dict.ui.mcpLocalBadge', { count: mcpStatus.dialectCount })
                    : mcpRemoteReady
                      ? t('research.dict.ui.mcpRemoteBadge', { count: mcpRemoteTotal })
                      : (isStaticWeb ? t('research.dict.ui.mcpWebBadge') : t('research.dict.ui.mcpDesktopBadge')) }}
                </small>
                <small v-else-if="item.id === currentPersonal.id" class="pd-current">{{ t('research.dict.ui.inUse') }}</small>
                <small v-else-if="item.roleBadge" class="pd-badge-muted">{{ item.roleBadge }}</small>
                <small v-else-if="item.kind === 'preset'" class="pd-badge-muted">{{ t('research.dict.ui.builtinTag') }}</small>
              </button>
              <button v-if="item.kind !== 'mcpdict'" type="button" class="btn xs icon-only pd-pin-toggle"
                :class="{ active: isDictionaryPinned(item.id) }"
                :title="isDictionaryPinned(item.id) ? t('research.dict.ui.unpinFreq') : t('research.dict.ui.pinFreq')"
                :aria-label="t('research.dict.ui.pinAria', { name: item.name })"
                @click.stop="togglePinSource(item.id)">
                <IconSvg name="pin" :size="10" />
              </button>
            </div>
          </template>
        </section>
        <details v-if="supersededSources.length" class="pd-superseded-details">
          <summary>{{ t('research.dict.ui.supersededSummary', { count: supersededSources.length }) }}</summary>
          <div class="pd-superseded-list">
            <button v-for="item in supersededSources" :key="'sup:' + item.id" type="button" class="pd-source"
              :class="{ selected: source.id === item.id }" :aria-pressed="source.id === item.id"
              @click="selectDictionary(item.id)">
              <IconSvg name="book" :size="12" />
              <span>{{ item.name }}</span>
              <small class="pd-badge-muted">{{ t('research.dict.ui.supersededTag') }}</small>
            </button>
          </div>
        </details>
      </div>
    </aside>

    <SplitPane class="pd-divider-library" direction="vertical" percentage :model-value="splitters[0].value" :min="splitters[0].min" :max="splitters[0].max"
      :storage-key="splitters[0].storageKey" :title="t('research.dict.ui.split0Title')" @update:model-value="setPosition(0, $event)" />

    <section class="panel pd-list" data-tour="dialect-list" aria-labelledby="pd-list-title">
      <template v-if="isMcpDictHub">
        <header class="p-head">
          <div class="pd-head-left">
            <h2 id="pd-list-title">{{ t('research.dict.ui.mcpTitle') }}</h2>
            <span v-if="(mcpSourceMode === 'remote' && mcpRemoteReady) || (!isStaticWeb && mcpStatus.mounted)" class="muted mono pd-count">
              {{ mcpDisplayItems.length }} / {{ mcpTotalCount.toLocaleString() }}
            </span>
          </div>
          <span class="pd-badge-muted">{{ t('research.dict.ui.mcpZeroBadge') }}</span>
        </header>

        <div class="pd-mcp-mode-bar">
          <div class="seg" role="group" :aria-label="t('research.dict.ui.mcpModeAria')">
            <button type="button" class="btn xs" :class="{ active: mcpSourceMode === 'remote' }" @click="setMcpSourceMode('remote')">
              {{ t('research.dict.ui.mcpModeRemote') }}
            </button>
            <button type="button" class="btn xs" :class="{ active: mcpSourceMode === 'local' }" @click="setMcpSourceMode('local')">
              {{ t('research.dict.ui.mcpModeLocal') }}
            </button>
          </div>
          <button
            v-if="mcpSourceMode === 'remote'"
            type="button"
            class="btn xs"
            :disabled="mcpRemoteLoading || mcpBusy"
            :title="t('research.dict.ui.mcpRefreshTitle')"
            @click="refreshRemoteMcpIndex"
          >
            {{ mcpRemoteLoading ? t('research.dict.ui.mcpSyncing') : t('research.dict.ui.mcpRefreshDir') }}
          </button>
        </div>

        <div v-if="mcpSourceMode === 'local' && isStaticWeb" class="p-body pd-scroll pd-mcp-pad">
          <div class="pd-inline pd-tips" role="note">
            <strong>{{ t('research.dict.ui.mcpWebLimitTitle') }}</strong>
            <p>{{ t('research.dict.ui.mcpWebLimitBody') }}</p>
            <p>{{ MCPDICT_BYOD_NOTICE }}</p>
            <div class="pd-actions">
              <button type="button" class="btn xs primary" @click="setMcpSourceMode('remote')">
                <IconSvg name="search" :size="12" /> {{ t('research.dict.ui.mcpSwitchRemote') }}
              </button>
              <a class="btn xs pd-ext-link" :href="MCPDICT_RELEASES_URL" target="_blank" rel="noopener noreferrer">
                <IconSvg name="external-link" :size="12" /> {{ t('research.dict.ui.mcpOpenReleases') }}
              </a>
              <button type="button" class="btn xs" @click="openMcpSingleTableImport">
                <IconSvg name="upload" :size="12" /> {{ t('research.dict.ui.mcpImportSingle') }}
              </button>
            </div>
          </div>
        </div>

        <div v-else-if="mcpSourceMode === 'local' && !mcpStatus.mounted" class="p-body pd-scroll pd-mcp-pad">
          <div class="pd-inline pd-tips" role="note">
            <strong>{{ t('research.dict.ui.mcpMountTitle') }}</strong>
            <p>{{ MCPDICT_BYOD_NOTICE }}</p>
            <div class="pd-actions">
              <a class="btn xs primary pd-ext-link" :href="MCPDICT_RELEASES_URL" target="_blank" rel="noopener noreferrer">
                <IconSvg name="external-link" :size="12" /> {{ t('research.dict.ui.mcpOpenReleasesLatest') }}
              </a>
              <a class="btn xs pd-ext-link" :href="MCPDICT_REPO_URL" target="_blank" rel="noopener noreferrer">
                <IconSvg name="book" :size="12" /> {{ t('research.dict.ui.mcpOpenRepo') }}
              </a>
            </div>
          </div>
          <div
            class="pd-dropzone pd-form"
            :class="{ active: mcpDragOver }"
            @dragover.prevent="mcpDragOver = true"
            @dragleave.prevent="mcpDragOver = false"
            @drop.prevent="onMcpDrop"
          >
            <p class="muted">{{ t('research.dict.ui.mcpDropHint') }}</p>
            <div class="pd-actions">
              <button type="button" class="btn xs primary" :disabled="mcpBusy || mcpScanningDownloads" @click="pickAndMountMcpDict">
                <IconSvg name="folder-open" :size="12" /> {{ t('research.dict.ui.mcpPickBtn') }}
              </button>
              <button type="button" class="btn xs" :disabled="mcpBusy || mcpScanningDownloads" @click="scanAndMountMcpDictDownloads()">
                <IconSvg name="search" :size="12" /> {{ mcpScanningDownloads ? t('research.dict.ui.mcpScanning') : t('research.dict.ui.mcpScanBtn') }}
              </button>
            </div>
            <div v-if="mcpDownloadCandidates.length" class="pd-inline pd-mcp-candidates">
              <strong>{{ t('research.dict.ui.mcpFoundCandidates', { dir: mcpLastDownloadsDir || t('research.dict.ui.mcpDownloadsFallback'), count: mcpDownloadCandidates.length }) }}</strong>
              <div v-for="cand in mcpDownloadCandidates" :key="cand.path" class="pd-alias-head" :title="cand.path">
                <span class="mono">{{ formatMcpCandidateSubpath(cand.path) }} ({{ cand.kind.toUpperCase() }} · {{ formatFileSizeMb(cand.sizeBytes) }})</span>
                <button type="button" class="btn xs primary" :disabled="mcpBusy || mcpScanningDownloads" @click="mountMcpDictCandidatePath(cand.path)">
                  {{ t('research.dict.ui.mcpMountThis') }}
                </button>
              </div>
            </div>
            <form class="pd-alias-form" @submit.prevent="mountMcpDictFromInput">
              <input
                v-model="mcpPathInput"
                class="inp"
                type="text"
                :aria-label="t('research.dict.ui.mcpPathAria')"
                :placeholder="t('research.dict.ui.mcpPathPh')"
              />
              <button type="submit" class="btn xs" :disabled="mcpBusy || mcpScanningDownloads || !mcpPathInput.trim()">
                {{ mcpBusy ? t('research.dict.ui.mcpMounting') : t('research.dict.ui.mcpMountBtn') }}
              </button>
            </form>
            <div v-if="mcpStatus.extraction.state === 'extracting'" class="pd-mcp-progress-wrap" role="status">
              <div class="pd-mcp-progress">
                <div
                  class="pd-mcp-progress-bar"
                  :style="{ width: Math.max(4, Math.round((mcpStatus.extraction.progress || 0) * 100)) + '%' }"
                />
              </div>
              <span class="muted mono">{{ mcpStatus.extraction.message }} ({{ Math.round((mcpStatus.extraction.progress || 0) * 100) }}%)</span>
            </div>
            <p v-if="mcpError" class="pd-danger" role="alert">{{ mcpError }}</p>
          </div>
        </div>

        <div v-else-if="mcpSourceMode === 'remote' && !mcpRemoteReady" class="p-body pd-scroll pd-mcp-pad">
          <div class="pd-inline pd-tips" role="note">
            <strong>{{ t('research.dict.ui.mcpRemoteTitle') }}</strong>
            <p>{{ t('research.dict.ui.mcpRemoteBody') }}</p>
            <p v-if="mcpRemoteLoading" class="muted">{{ t('research.dict.ui.mcpRemoteLoading') }}</p>
            <p v-if="mcpError" class="pd-danger" role="alert">{{ mcpError }}</p>
            <div class="pd-actions">
              <button type="button" class="btn xs primary" :disabled="mcpRemoteLoading" @click="refreshRemoteMcpIndex">
                {{ mcpRemoteLoading ? t('common.loading') : t('research.dict.ui.mcpRetryRemote') }}
              </button>
              <a class="btn xs pd-ext-link" :href="MCPDICT_REPO_URL" target="_blank" rel="noopener noreferrer">
                <IconSvg name="external-link" :size="12" /> {{ t('research.dict.ui.mcpVisitRepo') }}
              </a>
            </div>
          </div>
        </div>

        <template v-else>
          <form v-if="mcpSourceMode === 'local'" class="pd-search pd-mcp-char-bar" @submit.prevent="() => runMcpCharLookup(false)">
            <!-- i18n-ignore-next-line: object-language specimen -->
            <input
              v-model="mcpCharQuery"
              class="inp"
              type="search"
              maxlength="8"
              :placeholder="t('research.dict.ui.mcpCharPh', { ex: '水、風、北' })"
              :aria-label="t('research.dict.ui.mcpCharAria')"
              @search="!mcpCharQuery && clearMcpCharLookup()"
            />
            <button type="submit" class="btn xs primary" :disabled="mcpBusy">{{ t('research.dict.ui.mcpLookupBtn') }}</button>
            <button v-if="mcpActiveChar" type="button" class="btn xs" :disabled="mcpBusy" @click="clearMcpCharLookup">{{ t('research.dict.ui.mcpCatalogBtn') }}</button>
          </form>

          <div class="pd-mcp-filters">
            <div class="seg" role="group" :aria-label="t('research.dict.ui.mcpGroupByAria')">
              <button type="button" class="btn xs" :class="{ active: mcpGroupBy === 'province' }" @click="mcpGroupBy = 'province'">{{ t('research.dict.ui.mcpGroupProv') }}</button>
              <button type="button" class="btn xs" :class="{ active: mcpGroupBy === 'atlas' }" @click="mcpGroupBy = 'atlas'">{{ t('research.dict.ui.mcpGroupAtlas') }}</button>
              <button type="button" class="btn xs" :class="{ active: mcpGroupBy === 'yindian' }" @click="mcpGroupBy = 'yindian'">{{ t('research.dict.ui.mcpGroupYindian') }}</button>
            </div>
            <div class="pd-mcp-filter-row">
              <CustomSelect
                v-model="mcpSelectedFacet"
                :options="mcpFacetOptions"
                size="xs"
                searchable
                :search-placeholder="t('research.dict.ui.mcpPartSearchPh')"
                :aria-label="t('research.dict.ui.mcpPartAria')"
                @update:model-value="refreshMcpQuery()"
              />
              <form class="pd-alias-form" @submit.prevent="refreshMcpQuery()">
                <input
                  v-model="mcpDialectQuery"
                  class="inp"
                  type="search"
                  :placeholder="t('research.dict.ui.mcpFilterPh')"
                  :aria-label="t('research.dict.ui.mcpFilterAria')"
                  @search="!mcpDialectQuery && refreshMcpQuery()"
                />
                <button type="submit" class="btn xs">{{ t('research.dict.ui.mcpFilterBtn') }}</button>
              </form>
            </div>
            <div class="pd-mcp-hot-bar" role="group" :aria-label="t('research.dict.ui.mcpHotAria')">
              <span class="muted">{{ t('research.dict.ui.mcpHotLabel') }}</span>
              <button
                v-for="kw in MCP_HOT_DIALECTS"
                :key="kw"
                type="button"
                class="btn xs"
                :class="{ active: mcpDialectQuery.trim() === kw }"
                @click="selectMcpHotDialect(kw)"
              >{{ kw }}</button>
            </div>
            <div class="pd-mcp-toggles">
              <label class="pd-checkbox"><input v-model="mcpIpaOnly" type="checkbox" @change="refreshMcpQuery()" /> {{ t('research.dict.ui.mcpIpaOnly') }}</label>
              <label class="pd-checkbox"><input v-model="mcpHistoryOnly" type="checkbox" @change="refreshMcpQuery()" /> {{ t('research.dict.ui.mcpHistOnly') }}</label>
              <label class="pd-checkbox"><input v-model="mcpHideBuiltinDups" type="checkbox" @change="refreshMcpQuery()" /> {{ t('research.dict.ui.mcpHideDups') }}</label>
              <label class="pd-checkbox"><input v-model="mcpPinnedOnly" type="checkbox" /> {{ t('research.dict.ui.mcpPinnedOnly') }}</label>
            </div>
          </div>

          <p class="pd-mcp-notice-strip">
            <template v-if="mcpSourceMode === 'remote'">
              {{ t('research.dict.ui.mcpNoticeRemote') }}
            </template>
            <template v-else>
              {{ t('research.dict.ui.mcpNoticeLocal') }}
              <span v-if="mcpLookupResult?.variants?.length && mcpActiveChar" class="mono">{{ t('research.dict.ui.mcpVariants', { chars: mcpLookupResult.variants.join('') }) }}</span>
            </template>
          </p>

          <p v-if="mcpError" class="pd-empty pd-danger" role="alert">{{ mcpError }}</p>
          <div class="p-body pd-scroll pd-rows" :aria-busy="mcpBusy">
            <p v-if="mcpBusy && !mcpDisplayItems.length" class="pd-empty muted">{{ t('research.dict.ui.mcpSearching') }}</p>
            <p v-else-if="!mcpDisplayItems.length" class="pd-empty muted">{{ t('research.dict.ui.mcpNoMatch') }}</p>
            <div
              v-for="item in mcpDisplayItems"
              :key="item.langKey"
              role="button"
              tabindex="0"
              class="pd-row pd-mcp-row selectable"
              :class="[mcpPartitionToneClass(item), { selected: mcpSelectedItem?.langKey === item.langKey }]"
              @click="selectMcpItem(item.langKey)"
              @keydown.enter.self.prevent="selectMcpItem(item.langKey)"
              @keydown.space.self.prevent="selectMcpItem(item.langKey)"
            >
              <span class="pd-row-word">
                <strong class="pd-mcp-title-line">
                  {{ item.name }}
                  <small v-if="item.isHistorical" class="pd-badge-muted">{{ t('research.dict.ui.badgeHist') }}</small>
                  <small v-if="item.isMicro" class="pd-badge-muted">{{ t('research.dict.ui.badgeMicro') }}</small>
                  <small v-if="item.isToneless" class="pd-badge-muted" :title="t('research.dict.ui.badgeTonelessTitle')">{{ t('research.dict.ui.badgeToneless') }}</small>
                  <small v-if="findPinnedMcpDictBook(item.langKey)" class="pd-prosody-flag">{{ t('research.dict.role.pinned') }}</small>
                  <small v-else-if="item.duplicateKind === 'upgrade'" class="pd-prosody-flag">{{ t('research.dict.ui.badgeUpgrade') }}</small>
                  <small v-else-if="item.duplicateKind === 'complementary'" class="pd-badge-muted">{{ t('research.dict.ui.badgeComp') }}</small>
                  <small v-else-if="item.duplicateKind === 'exact'" class="pd-badge-muted">{{ t('research.dict.ui.badgeExact') }}</small>
                  <small v-if="item.synthTier === 'lookup_only'" class="pd-badge-muted">{{ t('research.dict.ui.badgeLookupOnly') }}</small>
                </strong>
                <small>{{ [item.location, item.partition, item.wordCount ? t('research.dict.ui.wordCountUnit', { count: item.wordCount }) : ''].filter(Boolean).join(' · ') }}</small>
              </span>
              <span class="pd-row-pronunciation">
                <template v-if="mcpReadingsForItem(item).length">
                  <span class="ipa notranslate" translate="no">{{ mcpReadingsForItem(item)[0].ipa }}</span>
                  <small>{{ [mcpReadingsForItem(item)[0].toneName, mcpReadingsForItem(item)[0].variantTag, mcpReadingsForItem(item).length > 1 ? t('research.dict.ui.moreReadings', { count: mcpReadingsForItem(item).length - 1 }) : ''].filter(Boolean).join(' · ') }}</small>
                </template>
                <small v-else class="muted">{{ item.toneSummary || t('research.dict.ui.clickPinHint') }}</small>
              </span>
              <span class="pd-row-actions" @click.stop>
                <button
                  v-if="mcpReadingsForItem(item).length"
                  type="button"
                  class="btn xs pd-row-act"
                  :class="{ active: isRowAuditioning(mcpAuditionRowId(item, mcpReadingsForItem(item)[0]), 'syllable') }"
                  :disabled="item.synthTier === 'lookup_only'"
                  :title="item.synthTier === 'lookup_only' ? (item.probeReason || t('research.dict.ui.nonIpaNoAudition')) : (isRowAuditioning(mcpAuditionRowId(item, mcpReadingsForItem(item)[0]), 'syllable') ? t('research.dict.ui.stopAudition') : t('research.dict.ui.playReading'))"
                  @click="playMcpReadingAudition(item, mcpReadingsForItem(item)[0], 'syllable')"
                >
                  <IconSvg :name="isRowAuditioning(mcpAuditionRowId(item, mcpReadingsForItem(item)[0]), 'syllable') ? 'stop' : 'play'" :size="10" />
                </button>
                <button
                  v-if="findPinnedMcpDictBook(item.langKey)"
                  type="button"
                  class="btn xs active pd-row-act"
                  :title="t('research.dict.ui.unpinThisTitle')"
                  @click="requestUnpinMcpDialect(findPinnedMcpDictBook(item.langKey)!.id)"
                >
                  <IconSvg name="pin" :size="10" />
                  <span>{{ t('research.dict.role.pinned') }}</span>
                </button>
                <button
                  v-else
                  type="button"
                  class="btn xs pd-row-act"
                  :disabled="mcpPinningLangKey === item.langKey || item.synthTier === 'lookup_only'"
                  :title="item.synthTier === 'lookup_only' ? (item.probeReason || t('research.dict.ui.nonIpaNoPin')) : (mcpSourceMode === 'remote' ? t('research.dict.ui.pinRemoteTitle') : t('research.dict.ui.pinLocalTitle'))"
                  @click="handlePinMcpDialect(item)"
                >
                  <IconSvg name="pin" :size="10" />
                  <span>{{ mcpPinningLangKey === item.langKey ? (mcpSourceMode === 'remote' ? t('research.dict.ui.downloadingShort') : t('research.dict.ui.pinningShort')) : (mcpSourceMode === 'remote' ? t('research.dict.ui.downloadPinBtn') : t('research.dict.ui.pinBtn')) }}</span>
                </button>
              </span>
            </div>
          </div>
          <footer class="pd-pagination">
            <span class="muted">{{ t('research.dict.ui.shownRatio', { shown: mcpDisplayItems.length, total: mcpTotalCount }) }}</span>
            <button v-if="mcpDisplayItems.length < mcpTotalCount && !mcpPinnedOnly" class="btn xs" type="button" :disabled="mcpBusy" @click="loadMoreMcpItems">
              {{ t('research.dict.ui.loadMore100') }}
            </button>
          </footer>
        </template>
      </template>

      <template v-else>
      <header class="p-head">
        <div class="pd-head-left">
          <h2 id="pd-list-title">{{ t('research.dict.ui.entriesTitle') }}</h2>
          <span v-if="!loading && !catalogError" class="muted mono pd-count">{{ t('research.dict.ui.entriesCount', { count: filteredKeys.length.toLocaleString() }) }}</span>
        </div>
        <button v-if="dialect || book" type="button" class="btn xs" @click="addEntry(); editorTab = 'entry'">
          <IconSvg name="plus" :size="11" /> {{ t('research.dict.ui.addBtn') }}
        </button>
      </header>
      <div v-if="book?.baseDictionaryId && source.builtin" class="pd-library-actions" :aria-label="t('research.dict.ui.copyViewAria')">
        <button type="button" class="btn xs" :class="{ active: !personalOnly }" :aria-pressed="!personalOnly" @click="personalOnly = false">{{ t('research.dict.ui.inheritedEntries') }}</button>
        <button type="button" class="btn xs" :class="{ active: personalOnly }" :aria-pressed="personalOnly" @click="personalOnly = true">{{ t('research.dict.ui.personalEntries') }}</button>
      </div>
      <form class="pd-search" @submit.prevent="applySearch">
        <CustomSelect
          v-model="searchMode"
          :options="searchModeOptions"
          size="xs"
          :aria-label="t('research.dict.ui.searchFieldAria')"
          :min-menu-width="112"
        />
        <input v-model="query" class="inp" type="search" :placeholder="t('research.dict.ui.searchEntryPh')" :aria-label="t('research.dict.ui.searchEntryPh')"
          @search="!query && applySearch()" />
        <button class="btn xs" type="submit">{{ t('research.dict.ui.searchBtn') }}</button>
      </form>
      <div class="pd-list-heading" aria-hidden="true"><span>{{ t('research.dict.col.word') }}</span><span>{{ t('research.dict.ui.colPronIpa') }}</span><span class="pd-list-heading-actions">{{ t('research.dict.ui.colAuditionSynth') }}</span></div>
      <div class="p-body pd-scroll pd-rows" :aria-busy="loading">
        <p v-if="loading" class="pd-empty muted" role="status">{{ t('research.dict.ui.loadingLocal') }}</p>
        <p v-else-if="catalogError" class="pd-empty" role="alert">{{ catalogError }}</p>
        <p v-else-if="!visibleRows.length" class="pd-empty muted">{{ filteredKeys.length ? t('research.dict.ui.noDisplayOnPage') : t('research.dict.ui.noMatchingEntries') }}</p>
        <div
          v-for="row in visibleRows"
          :key="row.id"
          role="button"
          tabindex="0"
          class="pd-row selectable"
          :aria-pressed="draft?.row?.id === row.id"
          :class="{ selected: draft?.row?.id === row.id }"
          @click="activateRow($event, row)"
          @keydown.enter.self.prevent="activateRow($event, row)"
          @keydown.space.self.prevent="activateRow($event, row)"
        >
          <span class="pd-row-word">
            <strong>{{ row.word }}</strong>
            <small v-if="row.entry?.syllableIndex !== undefined">{{ t('research.dict.ui.sylOrdinal', { n: row.entry.syllableIndex + 1 }) }}</small>
            <small v-else-if="rowHasSavedProsody(row)" class="pd-prosody-flag" :title="t('research.dict.ui.savedProsodyTitle')">{{ t('research.dict.ui.savedProsodyTag') }}</small>
          </span>
          <span class="pd-row-pronunciation">
            <span class="ipa notranslate" translate="no">{{ row.ipa }}</span>
            <small v-if="row.entry?.standard || row.tone || formatEntryCandidateBadge(row.entry, row.ipa, false) || (row.variants?.length ?? 0) > 1">
              {{ [row.entry?.standard || row.tone, formatEntryCandidateBadge(row.entry, row.ipa, false), (row.variants?.length ?? 0) > 1 ? t('research.dict.ui.variantsCount', { count: row.variants?.length ?? 0 }) : ''].filter(Boolean).join(' · ') }}
            </small>
          </span>
          <span class="pd-row-actions" @click.stop>
            <button
              type="button"
              class="btn xs pd-row-act"
              :class="{ active: isRowAuditioning(row.id, 'syllable') }"
              :title="isRowAuditioning(row.id, 'syllable') ? t('research.dict.ui.stopAudition') : t('research.dict.ui.sylAuditionTitle')"
              :aria-label="t('research.dict.ui.sylAuditionAria', { word: row.word })"
              @click="playRowAudition(row, 'syllable', currentDialectDraft())"
            >
              <IconSvg :name="isRowAuditioning(row.id, 'syllable') ? 'stop' : 'play'" :size="10" />
              <span>{{ t('research.dict.ui.sylShort') }}</span>
            </button>
            <button
              type="button"
              class="btn xs pd-row-act"
              :class="{ active: isRowAuditioning(row.id, 'flow') }"
              :title="isRowAuditioning(row.id, 'flow') ? t('research.dict.ui.stopAudition') : t('research.dict.ui.flowAuditionTitle')"
              :aria-label="t('research.dict.ui.flowAuditionAria', { word: row.word })"
              @click="playRowAudition(row, 'flow', currentDialectDraft())"
            >
              <IconSvg :name="isRowAuditioning(row.id, 'flow') ? 'stop' : 'volume'" :size="10" />
              <span>{{ t('research.dict.ui.flowShort') }}</span>
            </button>
            <button
              type="button"
              class="btn xs icon-only pd-row-act"
              :title="t('research.dict.ui.editInSynthTitle')"
              :aria-label="t('research.dict.ui.editInSynthAria', { word: row.word })"
              @click="editRowInSynthesis(row, currentDialectDraft())"
            >
              <IconSvg name="external-link" :size="11" />
            </button>
          </span>
        </div>
      </div>
      <footer class="pd-pagination">
        <button class="btn xs" type="button" :disabled="page === 0" @click="page--">{{ t('research.dict.ui.prevPage') }}</button>
        <span class="mono muted">{{ page + 1 }} / {{ pageCount }}</span>
        <button class="btn xs" type="button" :disabled="page + 1 >= pageCount" @click="page++">{{ t('research.dict.ui.nextPage') }}</button>
      </footer>
      </template>
    </section>

    <SplitPane class="pd-divider-list" direction="vertical" percentage :model-value="splitters[1].value" :min="splitters[1].min" :max="splitters[1].max"
      :storage-key="splitters[1].storageKey" :title="t('research.dict.ui.split1Title')" @update:model-value="setPosition(1, $event)" />

    <section class="panel pd-editor" data-tour="dialect-editor" aria-labelledby="pd-editor-title">
      <template v-if="isMcpDictHub">
        <header class="p-head pd-editor-header">
          <h2 id="pd-editor-title">{{ t('research.dict.ui.mcpDetailTitle') }}</h2>
        </header>
        <div class="p-body pd-scroll pd-form">
          <p v-if="!mcpSelectedItem" class="pd-empty muted">
            {{ ((mcpSourceMode === 'remote' && mcpRemoteReady) || mcpStatus.mounted) ? t('research.dict.ui.mcpPickVarietyHint') : t('research.dict.ui.mcpWaitMountHint') }}
          </p>
          <template v-else>
            <div class="pd-reading selectable">
              <strong>{{ mcpSelectedItem.name }}</strong>
              <span class="muted">
                {{ [mcpSelectedItem.location, mcpSelectedItem.partition, mcpSelectedItem.wordCount ? t('research.dict.ui.approxEntries', { count: mcpSelectedItem.wordCount }) : ''].filter(Boolean).join(' · ') }}
              </span>
              <div class="pd-actions pd-reading-actions">
                <template v-if="findPinnedMcpDictBook(mcpSelectedItem.langKey)">
                  <button
                    type="button"
                    class="btn xs primary"
                    @click="selectDictionary(findPinnedMcpDictBook(mcpSelectedItem.langKey)!.id)"
                  >
                    <IconSvg name="book" :size="11" /> {{ t('research.dict.ui.openPinnedBtn') }}
                  </button>
                  <button
                    type="button"
                    class="btn xs pd-danger"
                    @click="requestUnpinMcpDialect(findPinnedMcpDictBook(mcpSelectedItem.langKey)!.id)"
                  >
                    <IconSvg name="pin" :size="11" /> {{ t('research.dict.ui.unpinBtn') }}
                  </button>
                </template>
                <button
                  v-else
                  type="button"
                  class="btn xs primary"
                  :disabled="mcpPinningLangKey === mcpSelectedItem.langKey || mcpSelectedItem.synthTier === 'lookup_only'"
                  @click="handlePinMcpDialect(mcpSelectedItem)"
                >
                  <IconSvg name="pin" :size="11" />
                  <span>
                    {{ mcpPinningLangKey === mcpSelectedItem.langKey
                      ? (mcpSourceMode === 'remote' ? t('research.dict.ui.pinRemoteBusy') : t('research.dict.ui.pinLocalBusy'))
                      : (mcpSourceMode === 'remote' ? t('research.dict.ui.pinRemoteAction') : t('research.dict.ui.pinLocalAction')) }}
                  </span>
                </button>
              </div>
            </div>

            <section v-if="mcpUnpinPrompt" class="pd-inline pd-delete-confirm" role="alertdialog" :aria-label="t('research.dict.ui.unpinPromptAria')">
              <strong>{{ t('research.dict.ui.unpinPromptTitle', { name: mcpUnpinPrompt.name }) }}</strong>
              <p class="muted">{{ t('research.dict.ui.unpinPromptBody') }}</p>
              <div class="pd-actions">
                <button type="button" class="btn xs danger" @click="confirmUnpinMcpDialect('delete')">{{ t('research.dict.ui.unpinDeleteAll') }}</button>
                <button type="button" class="btn xs primary" @click="confirmUnpinMcpDialect('keep-personal')">{{ t('research.dict.ui.unpinKeepPersonal') }}</button>
                <button type="button" class="btn xs" @click="mcpUnpinPrompt = null">{{ t('common.cancel') }}</button>
              </div>
            </section>

            <div v-if="mcpSelectedItem.isMicro" class="pd-inline pd-tips">
              <strong>{{ t('research.dict.ui.microTitle') }}</strong>
              <p>{{ t('research.dict.ui.microBody') }}</p>
            </div>
            <div v-if="mcpSelectedItem.isToneless" class="pd-inline pd-tips">
              <strong>{{ t('research.dict.ui.tonelessTitle') }}</strong>
              <p>{{ t('research.dict.ui.tonelessBody') }}</p>
            </div>
            <div v-if="mcpSelectedItem.synthTier === 'lookup_only'" class="pd-inline pd-tips">
              <strong>{{ t('research.dict.ui.lookupOnlyTitle') }}</strong>
              <p>{{ mcpSelectedItem.probeReason || t('research.dict.ui.lookupOnlyFallback') }}</p>
            </div>
            <div v-if="mcpSelectedItem.duplicateKind === 'upgrade'" class="pd-inline pd-tips">
              <template v-if="mcpSelectedItem.duplicateBuiltinId === 'builtin:ltc-zhengzhang-oc'">
                <strong>{{ t('research.dict.ui.upgradeZzTitle') }}</strong>
                <p>{{ t('research.dict.ui.upgradeZzBody') }}</p>
              </template>
              <template v-else-if="mcpSelectedItem.duplicateBuiltinId === 'builtin:ltc-sagart2019-oc'">
                <strong>{{ t('research.dict.ui.upgradeBsTitle') }}</strong>
                <p>{{ t('research.dict.ui.upgradeBsBody') }}</p>
              </template>
              <template v-else>
                <strong>{{ t('research.dict.ui.upgradeGenTitle') }}</strong>
                <p>{{ t('research.dict.ui.upgradeGenBody') }}</p>
              </template>
            </div>
            <div v-else-if="mcpSelectedItem.duplicateKind === 'complementary'" class="pd-inline pd-tips">
              <strong>{{ t('research.dict.ui.compTitle') }}</strong>
              <p>{{ t('research.dict.ui.compBody') }}</p>
            </div>
            <div v-else-if="mcpSelectedItem.duplicateKind === 'exact'" class="pd-inline pd-tips">
              <strong>{{ t('research.dict.ui.exactTitle') }}</strong>
              <p>{{ t('research.dict.ui.exactBody') }}</p>
            </div>

            <div class="pd-section">
              <span class="pd-section-title">{{ mcpSourceMode === 'remote' ? t('research.dict.ui.metaSourceRemote') : t('research.dict.ui.metaSourceLocal') }}</span>
              <p v-if="mcpSelectedItem.toneSummary"><strong>{{ t('research.dict.ui.metaTones') }}</strong><span class="mono">{{ mcpSelectedItem.toneSummary }}</span></p>
              <p v-if="mcpSelectedItem.sourceBook"><strong>{{ t('research.dict.ui.metaBook') }}</strong>{{ mcpSelectedItem.sourceBook }}</p>
              <p v-if="mcpSelectedItem.reference"><strong>{{ t('research.dict.ui.metaRef') }}</strong>{{ mcpSelectedItem.reference }}</p>
              <p v-if="!mcpSelectedItem.sourceBook && !mcpSelectedItem.reference" class="muted">{{ t('research.dict.ui.metaNone') }}</p>
            </div>

            <div v-if="mcpSourceMode === 'remote'" class="pd-inline pd-tips">
              <strong>{{ t('research.dict.ui.remotePreviewTitle') }}</strong>
              <form class="pd-alias-form" @submit.prevent="previewRemoteMcpChar(mcpSelectedItem)">
                <!-- i18n-ignore-next-line: object-language specimen -->
                <input
                  v-model="mcpRemotePreviewChar"
                  class="inp"
                  type="text"
                  maxlength="4"
                  :placeholder="t('research.dict.ui.remotePreviewPh', { ex: '水' })"
                  :aria-label="t('research.dict.ui.remotePreviewAria')"
                />
                <button type="submit" class="btn xs primary" :disabled="mcpRemotePreviewBusy || mcpSelectedItem.synthTier === 'lookup_only'">
                  {{ mcpRemotePreviewBusy ? t('research.dict.ui.fetchingShort') : t('research.dict.ui.fetchAndPlay') }}
                </button>
              </form>
              <p v-if="mcpRemotePreviewError" class="pd-danger" role="alert">{{ mcpRemotePreviewError }}</p>
            </div>

            <div v-if="mcpReadingsForItem(mcpSelectedItem).length" class="pd-section">
              <span class="pd-section-title">{{ t('research.dict.ui.cleanedReadingsTitle', { char: mcpPreviewDisplayTitle, count: mcpReadingsForItem(mcpSelectedItem).length }) }}</span>
              <div v-for="(rd, idx) in mcpReadingsForItem(mcpSelectedItem)" :key="idx" class="pd-inline pd-mcp-reading-card">
                <div class="pd-alias-head">
                  <span class="ipa notranslate" translate="no">[{{ rd.ipa }}]</span>
                  <span v-if="rd.toneName || rd.variantTag" class="pd-badge-muted">
                    {{ [rd.toneName, rd.variantTag].filter(Boolean).join(' · ') }}
                  </span>
                </div>
                <small v-if="rd.note || rd.raw" class="muted">{{ t('research.dict.ui.rawNotation', { raw: rd.raw, note: rd.note ? ` · ${rd.note}` : '' }) }}</small>
                <div class="pd-actions">
                  <button
                    type="button"
                    class="btn xs"
                    :class="{ active: isRowAuditioning(mcpAuditionRowId(mcpSelectedItem, rd), 'syllable') }"
                    :disabled="mcpSelectedItem.synthTier === 'lookup_only'"
                    @click="playMcpReadingAudition(mcpSelectedItem, rd, 'syllable')"
                  >
                    <IconSvg :name="isRowAuditioning(mcpAuditionRowId(mcpSelectedItem, rd), 'syllable') ? 'stop' : 'play'" :size="10" />
                    {{ isRowAuditioning(mcpAuditionRowId(mcpSelectedItem, rd), 'syllable') ? t('research.dict.ui.stopAudition') : t('research.dict.ui.btnCitAudition') }}
                  </button>
                  <button
                    type="button"
                    class="btn xs"
                    :class="{ active: isRowAuditioning(mcpAuditionRowId(mcpSelectedItem, rd), 'flow') }"
                    :disabled="mcpSelectedItem.synthTier === 'lookup_only'"
                    @click="playMcpReadingAudition(mcpSelectedItem, rd, 'flow')"
                  >
                    <IconSvg :name="isRowAuditioning(mcpAuditionRowId(mcpSelectedItem, rd), 'flow') ? 'stop' : 'volume'" :size="10" />
                    {{ isRowAuditioning(mcpAuditionRowId(mcpSelectedItem, rd), 'flow') ? t('research.dict.ui.stopAudition') : t('research.dict.ui.btnFlowAudition') }}
                  </button>
                  <button
                    type="button"
                    class="btn xs primary"
                    :disabled="mcpSelectedItem.synthTier === 'lookup_only'"
                    @click="sendMcpReadingToSynthesis(mcpSelectedItem, rd)"
                  >
                    <IconSvg name="external-link" :size="10" /> {{ t('research.dict.ui.btnSendSynth') }}
                  </button>
                </div>
              </div>
            </div>
          </template>
        </div>
      </template>

      <template v-else>
      <header class="p-head pd-editor-header">
        <div v-if="hasSandhiEditor" id="pd-editor-title" class="seg pd-editor-tabs" data-tour="dialect-editor-tabs" role="group" :aria-label="t('research.dict.ui.editTabsAria')">
          <button type="button" :class="{ active: editorTab === 'entry' }" :aria-pressed="editorTab === 'entry'"
            aria-controls="pd-entry-editor" @click="editorTab = 'entry'">{{ t('research.dict.ui.tabEntry') }}</button>
          <button type="button" :class="{ active: editorTab === 'sandhi' }" :aria-pressed="editorTab === 'sandhi'"
            aria-controls="pd-sandhi-editor" @click="editorTab = 'sandhi'">{{ t('research.dict.ui.tabSandhi') }}</button>
        </div>
        <h2 v-else id="pd-editor-title">{{ t('research.dict.ui.tabEntry') }}</h2>
        <button v-if="draft && editorTab === 'entry'" type="button" class="btn xs icon-only" :aria-label="t('research.dict.ui.closeEditorAria')" @click="clearEditor">
          <IconSvg name="close" :size="12" />
        </button>
      </header>
      <div v-if="!draft" v-show="editorTab === 'entry'" id="pd-entry-editor" class="p-body pd-scroll">
        <p class="pd-empty muted">{{ t('research.dict.ui.pickEntryHint') }}</p>
      </div>
      <form v-else v-show="editorTab === 'entry'" id="pd-entry-editor" class="p-body pd-scroll pd-form"
        @submit.prevent="saveEntry(currentDialectDraft())">
        <div class="pd-reading selectable">
          <strong>{{ editorHeading }}</strong>
          <span v-if="draftPreviewIpa" class="ipa notranslate" translate="no">[{{ draftPreviewIpa }}]</span>
          <div v-if="activeDraftRow && draftPreviewIpa" class="pd-actions pd-reading-actions">
            <button
              type="button"
              class="btn xs"
              :class="{ active: isRowAuditioning(activeDraftRow.id, 'syllable') }"
              :title="t('research.dict.ui.citFullTitle')"
              @click="playRowAudition(activeDraftRow, 'syllable', currentDialectDraft())"
            >
              <IconSvg :name="isRowAuditioning(activeDraftRow.id, 'syllable') ? 'stop' : 'play'" :size="10" />
              <span>{{ t('research.dict.ui.citFullBtn') }}</span>
            </button>
            <button
              type="button"
              class="btn xs"
              :class="{ active: isRowAuditioning(activeDraftRow.id, 'flow') }"
              :title="t('research.dict.ui.flowFullTitle')"
              @click="playRowAudition(activeDraftRow, 'flow', currentDialectDraft())"
            >
              <IconSvg :name="isRowAuditioning(activeDraftRow.id, 'flow') ? 'stop' : 'volume'" :size="10" />
              <span>{{ t('research.dict.ui.flowFullBtn') }}</span>
            </button>
            <span class="pd-badge-muted mono" :title="t('research.dict.ui.speedBadgeTitle')">
              {{ auditionTiming.speed.toFixed(2) }}×
            </span>
            <button
              type="button"
              class="btn xs primary"
              :title="t('research.dict.ui.goSynthTitle')"
              @click="editRowInSynthesis(activeDraftRow, currentDialectDraft())"
            >
              <IconSvg name="external-link" :size="10" />
              <span>{{ t('research.dict.ui.goSynthBtn') }}</span>
            </button>
          </div>
          <div v-if="draft.row && rowHasSavedProsody(draft.row)" class="pd-prosody-summary">
            <span class="pd-prosody-flag">{{ t('research.dict.ui.savedProsodyBanner') }}</span>
            <button
              v-if="isEditable && !builtinEditing"
              type="button"
              class="btn xs"
              @click="clearDraftSavedProsody(currentDialectDraft())"
            >
              {{ t('research.dict.ui.clearProsodyBtn') }}
            </button>
          </div>
        </div>

        <div v-if="!builtinEditing && !batchMode" class="pd-section">
          <span class="pd-section-title">{{ t('research.dict.ui.secWordAttrs') }}</span>
          <label class="pd-field">
            <span>{{ t('research.dict.col.word') }}</span>
            <input v-model="draft.word" class="inp" required maxlength="160" :aria-label="t('research.dict.col.word')" />
          </label>
          <template v-if="book">
            <label class="pd-field">
              <span>{{ t('research.dict.ui.lblLang') }}</span>
              <CustomSelect v-model="draft.language" :options="langOptions" size="sm" :aria-label="t('research.dict.ui.lblLang')" />
            </label>
            <label v-if="draft.language === 'zh' || draft.language === 'ltc'" class="pd-field">
              <span>{{ draft.language === 'ltc' ? t('research.dict.ui.lblHistScheme') : t('research.dict.ui.lblMandarinScheme') }}</span>
              <CustomSelect v-model="draft.standard" :options="standardOptions" size="sm" :aria-label="draft.language === 'ltc' ? t('research.dict.ui.lblHistScheme') : t('research.dict.ui.lblMandarinScheme')" />
            </label>
          </template>
          <label v-if="dialect" class="pd-field">
            <span>{{ t('research.dict.col.tone') }}</span>
            <input v-model="draft.tone" class="inp" :placeholder="t('research.dict.ui.tonePh')" :aria-label="t('research.dict.col.tone')" />
          </label>
          <label class="pd-field">
            <span>{{ t('research.dict.col.note') }}</span>
            <textarea v-model="draft.note" class="inp" rows="2" maxlength="2000" :aria-label="t('research.dict.col.note')" />
          </label>
        </div>

        <div class="pd-section">
          <span class="pd-section-title">{{ t('research.dict.ui.secSylReadings') }}</span>
          <label v-if="draft.mode === 'edit' && (draft.row?.variants?.length ?? 0) > 1" class="pd-field">
            <span>{{ t('research.dict.ui.lblPickVariant') }}</span>
            <CustomSelect
              :model-value="draft.baseIpa"
              :options="variantOptions"
              size="sm"
              :aria-label="t('research.dict.ui.lblPickVariant')"
              @update:model-value="selectVariant(String($event))"
            />
          </label>
          <div v-if="draft.mode === 'edit' && editorUnits.length > 1" class="pd-field">
            <span>{{ t('research.dict.ui.lblPickUnit') }}</span>
            <div class="pd-unit-pills" role="group" :aria-label="t('research.dict.ui.unitPillsAria')">
              <button
                v-for="(unit, index) in editorUnits"
                :key="index"
                type="button"
                class="btn xs"
                :class="{ active: draft.unit === index, 'pd-unit-dirty': index in pendingUnitEdits }"
                :aria-pressed="draft.unit === index"
                @click="selectUnit(index)"
              >
                <span class="mono">{{ index + 1 }}</span>
                <span class="ipa notranslate" translate="no">{{ pendingUnitEdits[index] ?? unit }}</span>
              </button>
            </div>
          </div>
          <label class="pd-field">
            <span>{{ draft.mode === 'edit' && editorUnits.length > 1 ? t('research.dict.ui.unitIpaLabel', { n: draft.unit + 1 }) : t('research.dict.col.ipa') }}</span>
            <input v-model="draft.ipa" class="inp ipa notranslate" translate="no" required maxlength="512"
              :aria-label="t('research.dict.ui.newIpaAria')" autocomplete="off" spellcheck="false" />
          </label>
          <fieldset v-if="draft.mode === 'edit'" class="pd-scope" data-tour="dialect-batch">
            <legend>{{ t('research.dict.ui.scopeLegend') }}</legend>
            <label><input v-model="changeScope" type="radio" value="single" name="pd-scope" /> {{ t('research.dict.ui.scopeSingle') }}</label>
            <label><input v-model="changeScope" type="radio" value="batch" name="pd-scope" /> {{ t('research.dict.ui.scopeBatch') }}</label>
            <template v-if="batchMode">
              <p class="muted">{{ t('research.dict.ui.batchHint') }}</p>
              <div class="pd-actions">
                <button class="btn xs" type="button" :disabled="scanning" @click="previewBatch">
                  {{ scanning ? t('research.dict.ui.scanningPct', { pct: scanProgress }) : t('research.dict.ui.previewMatches') }}
                </button>
                <button v-if="scanning" class="btn xs" type="button" @click="clearBatch">{{ t('research.dict.ui.cancelScan') }}</button>
                <output v-if="matchCount !== undefined" class="mono" aria-live="polite">{{ t('research.dict.ui.matchCount', { count: matchCount }) }}</output>
              </div>
            </template>
          </fieldset>
        </div>

        <p v-if="builtinEditing" class="pd-target muted">{{ t('research.dict.ui.targetPersonal', { name: book?.name ?? targetName }) }}</p>
        <p v-else-if="source.kind === 'preset'" class="pd-target muted">{{ t('research.dict.ui.targetPresetCopy') }}</p>
        <div class="pd-actions">
          <button
            type="submit"
            class="btn xs primary"
            :disabled="batchMode && !matchCount"
            :title="batchMode && !matchCount ? t('research.dict.ui.batchNeedPreview') : ''"
          >
            {{ batchMode ? t('research.dict.ui.saveBatch') : draft.mode === 'copy' ? t('research.dict.ui.saveAsNew') : t('research.dict.ui.saveEntry') }}
          </button>
          <button v-if="draft.row && draft.mode === 'edit' && !builtinEditing" type="button" class="btn xs"
            @click="openEntry(draft.row, 'copy')"><IconSvg name="copy" :size="12" />{{ t('research.dict.ui.copyEntry') }}</button>
          <button v-if="draft.row && draft.mode === 'edit' && isEditable && !builtinEditing" type="button" class="btn xs pd-danger"
            @click="beginDelete('entry')"><IconSvg name="trash" :size="12" />{{ t('research.dict.ui.delEntry') }}</button>
          <button v-if="draft.mode !== 'edit'" type="button" class="btn xs" @click="clearEditor">{{ t('common.cancel') }}</button>
        </div>

        <section v-if="deletion?.type === 'entry'" class="pd-inline pd-delete-confirm" role="alertdialog" :aria-label="t('research.dict.ui.confirmDelEntryAria')">
          <strong>{{ t('research.dict.ui.confirmDelEntryTitle', { label: deletion.label }) }}</strong>
          <div class="pd-actions">
            <button type="button" class="btn xs danger" @click="confirmDelete(currentDialectDraft())">{{ t('research.dict.ui.confirmDelete') }}</button>
            <button type="button" class="btn xs" @click="deletion = undefined">{{ t('common.cancel') }}</button>
          </div>
        </section>
      </form>
      <div v-show="hasSandhiEditor && editorTab === 'sandhi'" id="pd-sandhi-editor" ref="ruleHost" class="p-body pd-scroll" />
      </template>
    </section>

    <SplitPane class="pd-divider-editor" direction="vertical" percentage :model-value="splitters[2].value" :min="splitters[2].min" :max="splitters[2].max"
      :storage-key="splitters[2].storageKey" :title="t('research.dict.ui.split2Title')" @update:model-value="setPosition(2, $event)" />

    <aside class="panel pd-tools" data-tour="dialect-tools" aria-labelledby="pd-tools-title">
      <header class="p-head">
        <h2 id="pd-tools-title">{{ t('research.dict.ui.toolsTitle') }}</h2>
        <div class="pd-head-right">
          <span class="tree-tag">{{ sourceLabel }}</span>
          <ModuleGuideButton data-tour="dialect-guide-btn" module-id="dialect" size="xs" />
        </div>
      </header>
      <div class="p-body pd-scroll pd-tools-body">
        <div class="pd-tool-summary">
          <strong>{{ source.name }}</strong>
          <span v-if="isCurrent" class="pd-current">{{ t('research.dict.ui.activeSynthArranger') }}</span>
          <span v-else-if="isDefaultRouteActive" class="pd-current">
            {{ defaultRouteRole === 'ltc' ? t('research.dict.ui.activeDefaultHist') : t('research.dict.ui.activeDefaultDialect') }}
          </span>
          <span :class="prosodyModeBadge.highlight ? 'tree-tag' : 'pd-badge-muted'" :title="prosodyModeBadge.title">
            {{ prosodyModeBadge.label }}
          </span>
        </div>
        <div class="pd-actions pd-tool-actions">
          <button v-if="canSetPersonalActive && !isCurrent" class="btn xs primary" type="button" @click="useSelectedBook">{{ t('research.dict.ui.setPersonalActive') }}</button>
          <button v-if="defaultRouteRole && !isDefaultRouteActive" class="btn xs primary" type="button" @click="setAsDefaultRoute">
            {{ defaultRouteRole === 'ltc' ? t('research.dict.ui.setDefaultHist') : t('research.dict.ui.setDefaultDialect') }}
          </button>
          <button
            v-if="historicalUpgradeKeyword"
            class="btn xs"
            type="button"
            @click="openMcpUpgradeSearch(historicalUpgradeKeyword)"
          >
            {{ t('research.dict.ui.upgradeFromMcp') }}
          </button>
          <button
            v-if="book?.sourceMeta?.provider === 'mcpdict' && book.sourceMeta.langId"
            class="btn xs"
            :class="{ primary: selectedBookNeedsTagRefresh }"
            type="button"
            :disabled="mcpRefreshingTags"
            :title="t('research.readingFilter.refreshDictTitle')"
            @click="handleRefreshMcpTags(book.id)"
          >
            <IconSvg name="refresh" :size="11" />
            {{ mcpRefreshingTags ? t('research.readingFilter.refreshingBtn') : t('research.readingFilter.refreshBtn') }}
          </button>
          <button v-if="book?.sourceMeta?.provider === 'mcpdict' && book.sourceMeta.pinned !== false" class="btn xs" type="button" @click="requestUnpinMcpDialect(book.id)">
            <IconSvg name="pin" :size="11" /> {{ t('research.dict.ui.unpinMcp') }}
          </button>
          <button v-else-if="!isMcpDictHub" class="btn xs" type="button" @click="togglePinSource(source.id)">
            <IconSvg name="pin" :size="11" /> {{ isDictionaryPinned(source.id) ? t('research.dict.ui.unpinFreqBtn') : t('research.dict.ui.pinFreq') }}
          </button>
          <button v-if="book?.customOcRules" class="btn xs" type="button" @click="openRuleModal(true)">{{ t('research.dict.ui.editOcRules') }}</button>
          <button v-if="isEditable" class="btn xs" type="button" @click="beginRename">{{ t('research.dict.ui.renameBtn') }}</button>
          <button v-if="!isMcpDictHub" class="btn xs" type="button" @click="copyDictionary(currentDialectDraft())">
            <IconSvg name="copy" :size="12" />{{ t('research.dict.ui.copyDict') }}
          </button>
          <button v-if="isEditable && !isPinnedMcpDictBook(book)" class="btn xs pd-danger" type="button"
            :disabled="Boolean(book && isPersonalOverrideBook(book) && personalOverrideBooks.length <= 1)" @click="beginDelete('dictionary')">
            <IconSvg name="trash" :size="12" />{{ t('research.dict.ui.delDict') }}
          </button>
        </div>

        <section v-if="isMcpDictHub && mcpSourceMode === 'remote'" class="pd-inline pd-tips" :aria-label="t('research.dict.ui.mcpRemoteStatusAria')">
          <strong>{{ t('research.dict.ui.mcpRemoteSourceHead') }}</strong>
          <p class="muted">
            {{ mcpRemoteReady ? t('research.dict.ui.mcpRemoteIndexed', { total: mcpRemoteTotal, mirror: mcpRemoteMirror }) : t('research.dict.ui.mcpRemoteNotLoaded') }}
            <span v-if="mcpRemoteFetchedAt">{{ t('research.dict.ui.mcpSyncedAt', { time: formatMcpFetchedTime(mcpRemoteFetchedAt) }) }}</span>
          </p>
          <div class="pd-actions">
            <button type="button" class="btn xs" :disabled="mcpRemoteLoading || mcpBusy" @click="refreshRemoteMcpIndex">
              {{ mcpRemoteLoading ? t('research.dict.ui.mcpSyncing') : t('research.dict.ui.mcpRefreshDir') }}
            </button>
            <button v-if="!isStaticWeb" type="button" class="btn xs" @click="setMcpSourceMode('local')">{{ t('research.dict.ui.mcpSwitchLocalBtn') }}</button>
            <a class="btn xs pd-ext-link" :href="MCPDICT_REPO_URL" target="_blank" rel="noopener noreferrer">{{ t('research.dict.ui.mcpOpenRepo') }}</a>
            <a class="btn xs pd-ext-link" :href="MCPDICT_RELEASES_URL" target="_blank" rel="noopener noreferrer">{{ t('research.dict.ui.mcpReleasesShort') }}</a>
          </div>
        </section>

        <section v-else-if="isMcpDictHub && !isStaticWeb && mcpStatus.mounted" class="pd-inline pd-tips" :aria-label="t('research.dict.ui.mcpLocalCtrlAria')">
          <strong>{{ t('research.dict.ui.mcpMountStatusHead', { kind: mcpStatus.sourceKind ? ` (${mcpStatus.sourceKind.toUpperCase()})` : '' }) }}</strong>
          <p class="mono">{{ mcpStatus.sourcePath }}</p>
          <p class="muted">{{ t('research.dict.ui.mcpIndexedCount', { count: mcpStatus.dialectCount }) }}</p>
          <div class="pd-actions">
            <button type="button" class="btn xs" :disabled="mcpBusy || mcpScanningDownloads" @click="pickAndMountMcpDict">{{ t('research.dict.ui.mcpChangeFile') }}</button>
            <button type="button" class="btn xs" :disabled="mcpBusy || mcpScanningDownloads" @click="scanAndMountMcpDictDownloads()">
              {{ mcpScanningDownloads ? t('research.dict.ui.mcpScanningShort') : t('research.dict.ui.mcpScanDownloads') }}
            </button>
            <a class="btn xs pd-ext-link" :href="MCPDICT_RELEASES_URL" target="_blank" rel="noopener noreferrer">{{ t('research.dict.ui.mcpReleasesShort') }}</a>
            <button type="button" class="btn xs" :disabled="mcpBusy" @click="unmountMcpDictAction(false)">{{ t('research.dict.ui.mcpUnmount') }}</button>
            <button type="button" class="btn xs pd-danger" :disabled="mcpBusy" @click="unmountMcpDictAction(true)">{{ t('research.dict.ui.mcpUnmountClear') }}</button>
          </div>
          <div v-if="mcpDownloadCandidates.length" class="pd-inline pd-mcp-candidates">
            <strong>{{ t('research.dict.ui.mcpFoundCandidates', { dir: mcpLastDownloadsDir || t('research.dict.ui.mcpDownloadsFallback'), count: mcpDownloadCandidates.length }) }}</strong>
            <div v-for="cand in mcpDownloadCandidates" :key="cand.path" class="pd-alias-head" :title="cand.path">
              <span class="mono">{{ formatMcpCandidateSubpath(cand.path) }} ({{ cand.kind.toUpperCase() }} · {{ formatFileSizeMb(cand.sizeBytes) }})</span>
              <button type="button" class="btn xs primary" :disabled="mcpBusy" @click="mountMcpDictCandidatePath(cand.path)">
                {{ t('research.dict.ui.mcpSwitchMount') }}
              </button>
            </div>
          </div>
        </section>

        <section v-if="mcpUnpinPrompt && !isMcpDictHub" class="pd-inline pd-delete-confirm" role="alertdialog" :aria-label="t('research.dict.ui.unpinPromptAria')">
          <strong>{{ t('research.dict.ui.unpinPromptTitle', { name: mcpUnpinPrompt.name }) }}</strong>
          <div class="pd-actions">
            <button type="button" class="btn xs danger" @click="confirmUnpinMcpDialect('delete')">{{ t('research.dict.ui.unpinDeleteAll') }}</button>
            <button type="button" class="btn xs primary" @click="confirmUnpinMcpDialect('keep-personal')">{{ t('research.dict.ui.unpinKeepPersonal') }}</button>
            <button type="button" class="btn xs" @click="mcpUnpinPrompt = null">{{ t('common.cancel') }}</button>
          </div>
        </section>
        <ReadingLayerFilterBar
          v-if="book && !isMcpDictHub && (selectedBookReadingSummary.totalTaggedEntries > 0 || selectedBookNeedsTagRefresh)"
          compact
          :summary="selectedBookReadingSummary"
          :filter="selectedBookReadingFilter"
          :legacy-count="selectedBookNeedsTagRefresh ? 1 : 0"
          :refreshing="mcpRefreshingTags"
          @update:filter="onUpdateSelectedBookReadingFilter"
          @refresh-tags="handleRefreshMcpTags(book.id)"
        />
        <section class="pd-inline pd-timing-box" :aria-label="t('research.dict.ui.timingBoxAria')">
          <div class="pd-alias-head">
            <strong>{{ t('research.dict.ui.timingBoxAria') }}</strong>
            <button
              type="button"
              class="btn xs"
              :disabled="isDefaultAuditionTiming"
              @click="resetAuditionTiming"
            >
              {{ t('common.reset') }}
            </button>
          </div>
          <CompactSlider
            v-model="auditionTiming.speed"
            :label="t('research.dict.ui.speedLabel')"
            :min="0.4"
            :max="2"
            :step="0.05"
            :decimals="2"
            unit="×"
            :default-value="1"
          />
          <div class="pd-actions pd-timing-presets" role="group" :aria-label="t('research.dict.ui.speedPresetsAria')">
            <button
              v-for="preset in [0.5, 0.75, 1, 1.25, 1.5]"
              :key="preset"
              type="button"
              class="btn xs"
              :class="{ active: Math.abs(auditionTiming.speed - preset) < 0.005 }"
              @click="setAuditionSpeed(preset)"
            >
              {{ preset }}×
            </button>
          </div>
          <details class="pd-timing-advanced" open>
            <summary class="pd-timing-toggle">{{ t('research.dict.ui.timingDetails') }}</summary>
            <div class="pd-timing-sliders">
              <CompactSlider
                v-model="auditionTiming.citationSyllableMs"
                :label="t('research.dict.ui.citDurLabel')"
                :min="200"
                :max="700"
                :step="10"
                :decimals="0"
                unit="ms"
                :default-value="380"
              />
              <CompactSlider
                v-model="auditionTiming.citationGapMs"
                :label="t('research.dict.ui.citGapLabel')"
                :min="80"
                :max="600"
                :step="10"
                :decimals="0"
                unit="ms"
                :default-value="260"
              />
              <CompactSlider
                v-model="auditionTiming.flowSyllableMs"
                :label="t('research.dict.ui.flowDurLabel')"
                :min="130"
                :max="450"
                :step="10"
                :decimals="0"
                unit="ms"
                :default-value="250"
              />
            </div>
          </details>
          <p class="pd-timing-summary muted mono">
            {{ t('research.dict.ui.timingPreview', { cit: effectiveAuditionPreview.citationMs, gap: effectiveAuditionPreview.gapMs, flow: effectiveAuditionPreview.flowMs }) }}
          </p>
        </section>
        <form v-if="nameDialog?.kind === 'rename'" class="pd-inline pd-form" @submit.prevent="submitName(currentDialectDraft())">
          <label class="pd-field">
            <span>{{ t('research.dict.ui.renameTitle') }}</span>
            <input v-model="nameDialog.value" class="inp" :aria-label="t('research.dict.ui.dictNameAria')" required maxlength="80" />
          </label>
          <div class="pd-actions">
            <button type="submit" class="btn xs primary">{{ t('research.dict.ui.confirmBtn') }}</button>
            <button type="button" class="btn xs" @click="nameDialog = undefined">{{ t('common.cancel') }}</button>
          </div>
        </form>
        <section v-if="deletion?.type === 'dictionary'" class="pd-inline pd-delete-confirm" role="alertdialog" :aria-label="t('research.dict.ui.delDictAria')">
          <strong>{{ t('research.dict.ui.delDictTitle', { label: deletion.label }) }}</strong>
          <p class="muted">{{ t('research.dict.ui.delDictWarn') }}</p>
          <div class="pd-actions">
            <button type="button" class="btn xs danger" @click="confirmDelete(currentDialectDraft())">{{ t('research.dict.ui.confirmDelete') }}</button>
            <button type="button" class="btn xs" @click="deletion = undefined">{{ t('common.cancel') }}</button>
          </div>
        </section>
        <div v-if="selectedHistoricalMeta" class="pd-inline pd-tips" role="note" :aria-label="t('research.dict.ui.histNoteAria')">
          <strong>{{ t('research.dict.ui.histNoteHead', { short: selectedHistoricalMeta.shortLabel }) }}</strong>
          <p>{{ selectedHistoricalMeta.description }}</p>
        </div>

        <div v-if="selectedSiniticMeta" class="pd-inline pd-tips" role="note" :aria-label="t('research.dict.ui.siniticNoteAria')">
          <strong>{{ selectedSiniticMeta.tier === 1 ? t('research.dict.ui.tier1') : t('research.dict.ui.tier2') }} · {{ selectedSiniticMeta.license }}</strong>
          <p>{{ selectedSiniticMeta.description }}</p>
          <p class="muted">{{ selectedSiniticMeta.phonologyNote }}</p>
        </div>

        <div v-if="selectedSiniticMeta?.catalogOnly || isMcpDictHub" class="pd-inline pd-tips" role="note" :aria-label="t('research.dict.ui.catalogBoundaryAria')">
          <strong>{{ isMcpDictHub ? t('research.dict.ui.mcpBoundaryHead') : t('research.dict.ui.catalogBoundaryHead') }}</strong>
          <p v-if="isMcpDictHub">{{ t('research.dict.ui.mcpBoundaryBody') }}</p>
          <p v-else>{{ t('research.dict.ui.catalogBoundaryBody', { name: selectedSiniticMeta?.name ?? '' }) }}</p>
        </div>

        <section v-else class="pd-inline pd-alias-box" data-tour="dialect-call-aliases" :aria-label="t('research.dict.ui.aliasBoxAria')">
          <div class="pd-alias-head">
            <strong>{{ t('research.dict.ui.aliasBoxAria') }}</strong>
            <span class="muted">{{ t('research.dict.ui.aliasBoxSub') }}</span>
            <button
              v-if="hasDefaultDirectAliases"
              type="button"
              class="btn xs"
              :title="t('research.dict.ui.restoreDictAliasTitle')"
              @click="restoreDictionaryAliases"
            >
              {{ t('common.restoreDefault') }}
            </button>
          </div>
          <div class="pd-alias-chips">
            <span v-for="alias in directCallAliases" :key="'custom:' + alias" class="pd-alias-chip">
              <span>【{{ alias }}】</span>
              <button
                type="button"
                class="btn xs icon-only pd-alias-del"
                :aria-label="t('research.dict.ui.removeAliasAria', { alias })"
                :title="t('research.dict.ui.removeAliasAria', { alias })"
                @click="deleteCallAlias(alias)"
              >
                <IconSvg name="close" :size="10" />
              </button>
            </span>
            <span v-if="!directCallAliases.length && !routedLanguages.length" class="muted">
              <!-- i18n-ignore-next-line: object-language specimen -->
              {{ t('research.dict.ui.noAliasHint', { ex: '粤语' }) }}
            </span>
          </div>
          <div v-for="item in routedLanguages" :key="'lang:' + item.lang" class="pd-alias-lang-row">
            <div class="pd-alias-lang-head">
              <span class="muted">{{ t('research.dict.ui.langDefaultAliasHead', { lang: ROUTED_LANGUAGE_LABELS[item.lang] }) }}</span>
              <button
                type="button"
                class="btn xs"
                :title="t('research.dict.ui.restoreLangAliasTitle')"
                @click="restoreLanguageAliases(item.lang)"
              >
                {{ t('common.restoreDefault') }}
              </button>
            </div>
            <div class="pd-alias-chips">
              <span v-for="alias in item.aliases" :key="`${item.lang}:${alias}`" class="pd-alias-chip pd-alias-chip-default">
                <span>【{{ alias }}】</span>
                <button
                  type="button"
                  class="btn xs icon-only pd-alias-del"
                  :aria-label="t('research.dict.ui.removeDefAliasAria', { alias })"
                  :title="t('research.dict.ui.removeDefAliasAria', { alias })"
                  @click="removeLanguageAlias(item.lang, alias)"
                >
                  <IconSvg name="close" :size="10" />
                </button>
              </span>
            </div>
          </div>
          <form class="pd-alias-form" @submit.prevent="submitCallAlias">
            <!-- i18n-ignore-next-line: object-language specimen -->
            <input
              v-model="callAliasInput"
              type="text"
              class="inp"
              maxlength="28"
              :placeholder="t('research.dict.ui.aliasInputPh', { ex: '粤语 / 潮汕 / yue' })"
              :aria-label="t('research.dict.ui.aliasInputAria')"
            />
            <button type="submit" class="btn xs primary" :disabled="!callAliasInput.trim()">
              {{ t('research.dict.ui.addAliasBtn') }}
            </button>
          </form>
          <p v-if="callAliasConflict" class="pd-alias-conflict">
            {{ t('research.dict.ui.aliasConflict', { alias: callAliasInput.trim().replace(/^【|】$/gu, ''), owner: callAliasConflict.label }) }}
          </p>
          <p class="pd-prosody-hint">
            <template v-if="source.kind === 'cantonese' || source.kind === 'dialect' || source.kind === 'preset' || source.kind === 'sinitic' || source.kind === 'historical' || book?.baseDictionaryId === 'external:sinitic' || book?.baseDictionaryId === 'external:mcpdict' || book?.baseDictionaryId === 'external:ltc'">
              {{ t('research.dict.ui.aliasTipRule') }}
            </template>
            <template v-else>
              {{ t('research.dict.ui.aliasTipNeural') }}
            </template>
          </p>
        </section>

        <template v-if="dialect">
          <p v-if="source.kind === 'dialect'" class="pd-target muted">{{ t('research.dict.ui.dialectMenuHint') }}</p>
          <DialectStudioView
            :key="dialect.id"
            ref="tool"
            :profile="dialect"
            :editable="source.kind === 'dialect'"
            :rule-host="ruleHost"
            @save="saveDialectTools"
            @copy="copyDictionary(currentDialectDraft())"
          />
        </template>

        <section class="pd-inline pd-citation-box" role="note" :aria-label="t('research.dict.ui.citationAria')">
          <div class="pd-alias-head">
            <strong>{{ t('research.dict.ui.citationTitle') }}</strong>
            <span class="pd-badge-muted">{{ selectedCitations.licenseBadge }}</span>
          </div>
          <p>{{ selectedCitations.summary }}</p>
          <p v-if="selectedCitations.originNote" class="muted">{{ selectedCitations.originNote }}</p>
          <div v-for="cItem in selectedCitations.items" :key="cItem.id" class="pd-citation-item">
            <div class="pd-citation-head">
              <strong>{{ cItem.title }}</strong>
              <small v-if="cItem.license" class="muted">{{ cItem.license }}</small>
            </div>
            <small v-if="cItem.authors" class="muted">{{ t('research.dict.ui.citationAuthors', { authors: cItem.authors }) }}</small>
            <p class="pd-citation-text">{{ cItem.citation }}</p>
            <small v-if="cItem.note" class="muted">{{ cItem.note }}</small>
            <div v-if="cItem.links.length" class="pd-citation-links">
              <a v-for="lnk in cItem.links" :key="lnk.url" :href="lnk.url" target="_blank" rel="noopener noreferrer">
                {{ lnk.label }}
              </a>
            </div>
          </div>
        </section>

        <div v-if="!dialect" class="pd-inline pd-tips">
          <template v-if="source.builtin">
            <strong>{{ t('research.dict.ui.tipsPersonalTitle') }}</strong>
            <p>{{ t('research.dict.ui.tipsPersonal1') }}</p>
            <p>{{ t('research.dict.ui.tipsPersonal2') }}</p>
          </template>
          <template v-else-if="book && !isPersonalOverrideBook(book)">
            <strong>{{ t('research.dict.ui.tipsStandaloneTitle') }}</strong>
            <p>{{ t('research.dict.ui.tipsStandalone1') }}</p>
            <p>{{ t('research.dict.ui.tipsStandalone2') }}</p>
          </template>
          <template v-else>
            <strong>{{ t('research.dict.ui.tipsSyncTitle') }}</strong>
            <p>{{ t('research.dict.ui.tipsSync1') }}</p>
            <p>{{ t('research.dict.ui.tipsSync2') }}</p>
          </template>
        </div>
      </div>
    </aside>

    <Teleport to="body">
      <div
        v-if="importOpen"
        class="export-modal-mask"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pd-import-modal-title"
        @click.self="closeImportModal"
        @keydown.esc.stop.prevent="closeImportModal"
      >
        <div class="export-modal-card pd-import-modal">
          <header class="p-head">
            <h2 id="pd-import-modal-title">{{ t('research.dict.imp.title') }}</h2>
            <button type="button" class="btn xs icon-only" :aria-label="t('research.dict.imp.closeAria')" @click="closeImportModal">
              <IconSvg name="close" :size="12" />
            </button>
          </header>
          <div class="p-body pd-import-body">
            <div class="seg" role="tablist" :aria-label="t('research.dict.imp.tabsAria')">
              <button type="button" class="btn xs" :class="{ active: importTab === 'file' }" @click="importTab = 'file'">{{ t('research.dict.imp.tabFile') }}</button>
              <button type="button" class="btn xs" :class="{ active: importTab === 'paste' }" @click="importTab = 'paste'">{{ t('research.dict.imp.tabPaste') }}</button>
              <button type="button" class="btn xs" :class="{ active: importTab === 'url' }" @click="importTab = 'url'">{{ t('research.dict.imp.tabUrl') }}</button>
              <button type="button" class="btn xs" :class="{ active: importTab === 'mcpdict' }" @click="importTab = 'mcpdict'">{{ t('research.dict.imp.tabMcp') }}</button>
            </div>

            <input ref="importFileInput" type="file" accept=".json,.csv,.tsv,.txt,.xlsx,.yaml,.yml,.zip" :aria-label="t('research.dict.imp.fileInputAria')"
              hidden @change="openImport" />

            <template v-if="importTab === 'mcpdict'">
              <div class="pd-inline pd-tips">
                <strong>{{ t('research.dict.imp.mcpHead') }}</strong>
                <p>{{ MCPDICT_BYOD_NOTICE }}</p>
                <p>{{ t('research.dict.imp.mcpBody') }}</p>
                <div class="pd-actions">
                  <button type="button" class="btn xs primary" @click="jumpToMcpDictHub">
                    <IconSvg name="dialect" :size="12" /> {{ t('research.dict.imp.goMcpPanel') }}
                  </button>
                  <a class="btn xs pd-ext-link" :href="MCPDICT_RELEASES_URL" target="_blank" rel="noopener noreferrer">
                    <IconSvg name="external-link" :size="12" /> {{ t('research.dict.ui.mcpOpenReleases') }}
                  </a>
                  <button type="button" class="btn xs" @click="importTab = 'file'">
                    <IconSvg name="upload" :size="12" /> {{ t('research.dict.imp.useSingleTsv') }}
                  </button>
                </div>
              </div>
            </template>

            <template v-else-if="importTab === 'file'">
              <div
                class="pd-dropzone"
                :class="{ active: dragOver }"
                @dragover.prevent="dragOver = true"
                @dragleave.prevent="dragOver = false"
                @drop.prevent="handleDropFile"
              >
                <p class="muted">{{ t('research.dict.imp.fileHint') }}</p>
                <div class="pd-actions">
                  <button ref="importPicker" class="btn xs" :class="{ primary: !tableImport }" type="button" :disabled="importBusy"
                    @click="importFileInput?.click()">
                    <IconSvg name="upload" :size="12" /> {{ importBusy ? t('research.dict.imp.parsing') : tableImport ? t('research.dict.ui.mcpChangeFile') : t('research.dict.imp.pickFile') }}
                  </button>
                  <button class="btn xs" type="button" @click="downloadImportExample">
                    <IconSvg name="download" :size="12" /> {{ t('research.dict.imp.dlSample') }}
                  </button>
                </div>
              </div>
            </template>

            <template v-else-if="importTab === 'paste'">
              <div class="pd-form">
                <p class="muted">{{ t('research.dict.imp.pasteHint') }}</p>
                <!-- i18n-ignore-next-line: object-language specimen -->
                <textarea
                  v-model="pasteDraft"
                  class="inp mono"
                  rows="5"
                  spellcheck="false"
                  :aria-label="t('research.dict.imp.pasteAria')"
                  :placeholder="t('research.dict.imp.pastePh', { ex1: '關\t*kˤro[n]\tbarrier', ex2: '關(*kˤro[n]) 雎(*tsʰa)' })"
                />
                <div class="pd-actions">
                  <button type="button" class="btn xs primary" :disabled="importBusy || !pasteDraft.trim()" @click="submitPasteImport">
                    {{ importBusy ? t('research.dict.imp.parsing') : t('research.dict.imp.parsePasteBtn') }}
                  </button>
                </div>
              </div>
            </template>

            <template v-else>
              <div class="pd-form">
                <p class="muted">{{ t('research.dict.imp.urlHint') }}</p>
                <div class="pd-alias-form">
                  <input
                    v-model="urlDraft"
                    type="url"
                    class="inp"
                    :aria-label="t('research.dict.imp.urlAria')"
                    :placeholder="t('research.dict.imp.urlPh')"
                  />
                  <button type="button" class="btn xs primary" :disabled="importBusy || !urlDraft.trim()" @click="submitUrlImport">
                    {{ importBusy ? t('research.dict.ui.fetchingShort') : t('research.dict.imp.fetchUrlBtn') }}
                  </button>
                </div>
              </div>
            </template>

            <div class="pd-inline pd-tips" role="note">
              <strong>{{ t('research.dict.imp.byodTitle') }}</strong>
              <p>{{ HISTORICAL_BYOD_NOTICE }}</p>
              <p>{{ DIALECT_BYOD_NOTICE }}</p>
              <p v-if="importTab === 'mcpdict' || (tableImport?.mode === 'dialect-byod' && tableImport.dialectPreset === 'mcpdict-single-table')">{{ MCPDICT_BYOD_NOTICE }}</p>
              <p>{{ t('research.dict.imp.bsRefPrefix') }}<a :href="BAXTER_SAGART_OFFICIAL_URL" target="_blank" rel="noopener noreferrer">{{ BAXTER_SAGART_OFFICIAL_URL }}</a></p>
            </div>

            <p v-if="importError" class="pd-danger" role="alert">{{ importError }}</p>
            <form v-if="tableImport" class="pd-form" @submit.prevent="submitImportAndClose">
              <div class="seg" role="tablist" :aria-label="t('research.dict.imp.parseModeAria')">
                <button
                  type="button"
                  class="btn xs"
                  :class="{ active: tableImport.mode === 'dialect-byod' }"
                  @click="void switchTableImportMode('dialect-byod')"
                >
                  {{ t('research.dict.imp.modeDialect') }}
                </button>
                <button
                  type="button"
                  class="btn xs"
                  :class="{ active: tableImport.mode === 'historical' }"
                  @click="void switchTableImportMode('historical')"
                >
                  {{ t('research.dict.imp.modeHist') }}
                </button>
                <button
                  type="button"
                  class="btn xs"
                  :class="{ active: !tableImport.mode || tableImport.mode === 'table' }"
                  @click="void switchTableImportMode('table')"
                >
                  {{ t('research.dict.imp.modeIpa') }}
                </button>
              </div>

              <template v-if="tableImport.mode === 'dialect-byod'">
                <div class="pd-import-grid">
                  <label class="pd-field">
                    <span>{{ t('research.dict.imp.dialectPresetLbl') }}</span>
                    <CustomSelect
                      :model-value="tableImport.dialectPreset"
                      :options="DIALECT_BYOD_PRESETS"
                      size="sm"
                      :aria-label="t('research.dict.imp.dialectPresetLbl')"
                      @update:model-value="tableImport.dialectPreset = $event as typeof tableImport.dialectPreset; void reparseDialectByodImport()"
                    />
                  </label>
                </div>
                <label class="pd-checkbox">
                  <input v-model="tableImport.expandTradVariants" type="checkbox" @change="void reparseDialectByodImport()" />
                  {{ t('research.dict.imp.openccExpand') }}
                </label>

                <div v-if="tableImport.dialectParsed" class="pd-inline pd-tips">
                  <strong>{{ t('research.dict.imp.dialectSummaryHead') }}</strong>
                  <p>
                    {{ t('research.dict.imp.dialectStats', {
                      scanned: tableImport.dialectParsed.rowsScanned,
                      entries: tableImport.dialectParsed.entries.length,
                      valid: tableImport.dialectParsed.validReadings,
                      expanded: tableImport.dialectParsed.expandedVariantChars ? t('research.dict.imp.expandedInline', { count: tableImport.dialectParsed.expandedVariantChars }) : '',
                      skipped: tableImport.dialectParsed.skippedRows,
                    }) }}
                  </p>
                </div>

                <div v-if="tableImport.dialectParsed?.unknownSymbols.length" class="pd-inline">
                  <div class="pd-alias-head">
                    <strong>{{ t('research.dict.imp.unrecDialectHead') }}</strong>
                    <button type="button" class="btn xs" @click="saveDialectByodSymbolPatches">{{ t('research.dict.imp.savePatchBtn') }}</button>
                  </div>
                  <table class="mini-tbl">
                    <thead>
                      <tr>
                        <th>{{ t('research.dict.imp.colOrigFrag') }}</th>
                        <th>{{ t('research.dict.imp.colCountSample') }}</th>
                        <th>{{ t('research.dict.imp.colReplace') }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="stat in tableImport.dialectParsed.unknownSymbols" :key="stat.symbol">
                        <td class="mono">{{ stat.symbol }}</td>
                        <td class="muted">{{ t('research.dict.imp.countSampleCell', { count: stat.count, sample: stat.sampleRaw }) }}</td>
                        <td>
                          <input
                            v-model="tableImport.symbolPatches[stat.symbol]"
                            class="inp ipa notranslate"
                            translate="no"
                            maxlength="24"
                            :placeholder="t('research.dict.imp.dialectPatchPh')"
                            @change="void reparseDialectByodImport()"
                          />
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div v-if="tableImport.dialectParsed?.previewRows.length" class="pd-import-preview">
                  <span class="muted">{{ t('research.dict.imp.convPreview', { count: tableImport.dialectParsed.previewRows.length }) }}</span>
                  <table class="mini-tbl">
                    <thead>
                      <tr>
                        <th>{{ t('research.dict.imp.colEntry') }}</th>
                        <th>{{ t('research.dict.imp.colRawSpell') }}</th>
                        <th>{{ t('research.dict.imp.colConvIpa') }}</th>
                        <th>{{ t('research.dict.col.note') }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="(item, rIdx) in tableImport.dialectParsed.previewRows" :key="rIdx">
                        <td>{{ item.word }}</td>
                        <td class="mono">{{ item.rawReading }}</td>
                        <td class="ipa notranslate" translate="no">
                          {{ item.ipa }}<small v-if="item.altCount > 1" class="muted"> (+{{ item.altCount - 1 }})</small>
                        </td>
                        <td>{{ item.note }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </template>

              <template v-else-if="tableImport.mode === 'historical'">
                <div class="pd-import-grid">
                  <label class="pd-field">
                    <span>{{ t('research.dict.imp.histPresetLbl') }}</span>
                    <CustomSelect
                      :model-value="tableImport.preset"
                      :options="HISTORICAL_NOTATION_PRESETS"
                      size="sm"
                      :aria-label="t('research.dict.imp.histPresetLbl')"
                      @update:model-value="tableImport.preset = $event as typeof tableImport.preset; void reparseHistoricalImport()"
                    />
                  </label>
                  <label v-if="tableImport.languages.length > 1" class="pd-field">
                    <span>{{ t('research.dict.imp.cldfLangLbl') }}</span>
                    <CustomSelect
                      :model-value="tableImport.selectedLanguageId"
                      :options="cldfLangOptions"
                      size="sm"
                      :aria-label="t('research.dict.imp.cldfLangLbl')"
                      @update:model-value="tableImport.selectedLanguageId = String($event); void reparseHistoricalImport()"
                    />
                  </label>
                </div>
                <label class="pd-checkbox">
                  <input v-model="tableImport.expandTradVariants" type="checkbox" @change="void reparseHistoricalImport()" />
                  {{ t('research.dict.imp.histExpand') }}
                </label>

                <div v-if="tableImport.historicalParsed" class="pd-inline pd-tips">
                  <strong>{{ t('research.dict.imp.histSummaryHead') }}</strong>
                  <p>
                    {{ t('research.dict.imp.dialectStats', {
                      scanned: tableImport.historicalParsed.rowsScanned,
                      entries: tableImport.historicalParsed.entries.length,
                      valid: tableImport.historicalParsed.validReadings,
                      expanded: tableImport.historicalParsed.expandedVariantChars ? t('research.dict.imp.expandedInline', { count: tableImport.historicalParsed.expandedVariantChars }) : '',
                      skipped: tableImport.historicalParsed.skippedRows,
                    }) }}
                  </p>
                </div>

                <div v-if="tableImport.historicalParsed?.unknownSymbols.length" class="pd-inline">
                  <div class="pd-alias-head">
                    <strong>{{ t('research.dict.imp.unrecHistHead') }}</strong>
                    <button type="button" class="btn xs" @click="saveHistoricalSymbolPatches">{{ t('research.dict.imp.savePatchBtn') }}</button>
                  </div>
                  <table class="mini-tbl">
                    <thead>
                      <tr>
                        <th>{{ t('research.dict.imp.colOrigSym') }}</th>
                        <th>{{ t('research.dict.imp.colCountSample') }}</th>
                        <th>{{ t('research.dict.imp.colReplaceIpa') }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="stat in tableImport.historicalParsed.unknownSymbols" :key="stat.symbol">
                        <td class="mono">{{ stat.symbol }}</td>
                        <td class="muted">{{ t('research.dict.imp.countSampleCell', { count: stat.count, sample: stat.sampleRaw }) }}</td>
                        <td>
                          <input
                            v-model="tableImport.symbolPatches[stat.symbol]"
                            class="inp ipa notranslate"
                            translate="no"
                            maxlength="12"
                            :placeholder="t('research.dict.imp.histPatchPh')"
                            @change="void reparseHistoricalImport()"
                          />
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div v-if="tableImport.historicalParsed?.previewRows.length" class="pd-import-preview">
                  <span class="muted">{{ t('research.dict.imp.convPreview', { count: tableImport.historicalParsed.previewRows.length }) }}</span>
                  <table class="mini-tbl">
                    <thead>
                      <tr>
                        <th>{{ t('research.dict.imp.colHeadChar') }}</th>
                        <th>{{ t('research.dict.imp.colRawNot') }}</th>
                        <th>{{ t('research.dict.imp.colConvIpa') }}</th>
                        <th>{{ t('research.dict.col.note') }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="(item, rIdx) in tableImport.historicalParsed.previewRows" :key="rIdx">
                        <td>{{ item.word }}</td>
                        <td class="mono">{{ item.rawOc }}</td>
                        <td class="ipa notranslate" translate="no">
                          {{ item.ipa }}<small v-if="item.altCount > 1" class="muted"> (+{{ item.altCount - 1 }})</small>
                        </td>
                        <td>{{ item.note }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </template>
              <template v-else>
                <div class="pd-import-grid">
                  <label class="pd-field">
                    <span>{{ t('research.dict.imp.newKindLbl') }}</span>
                    <CustomSelect v-model="tableImport.kind" :options="importKindOptions" size="sm" :aria-label="t('research.dict.imp.newKindLbl')" />
                  </label>
                  <label v-for="(label, i) in importColumnLabels" :key="label" class="pd-field">
                    <span>{{ t('research.dict.imp.colSuffix', { label }) }}</span>
                    <CustomSelect
                      :model-value="tableImport.columns[i]"
                      :options="importColumnOptions(i)"
                      size="sm"
                      :aria-label="t('research.dict.imp.colSuffix', { label })"
                      @update:model-value="tableImport.columns[i] = Number($event)"
                    />
                  </label>
                </div>
                <p v-if="tableImport.kind === 'dialect' && tableImport.profile" class="muted">
                  {{ t('research.dict.imp.inheritProfile', { name: tableImport.profile.name }) }}
                </p>
                <label class="pd-checkbox"><input v-model="tableImport.header" type="checkbox" /> {{ t('research.dict.imp.headerRow', { count: tableImport.rows.length }) }}</label>
                <div v-if="importPreviewRows.length" class="pd-import-preview">
                  <span class="muted">{{ t('research.dict.imp.dataPreview', { count: importPreviewRows.length }) }}</span>
                  <table class="mini-tbl">
                    <thead>
                      <tr>
                        <th v-for="(label, idx) in importColumnLabels" :key="idx">{{ label }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="(row, rIdx) in importPreviewRows" :key="rIdx">
                        <td v-for="(_, cIdx) in importColumnLabels" :key="cIdx" :class="{ ipa: cIdx === 1 }">
                          {{ tableImport.columns[cIdx] >= 0 ? (row[tableImport.columns[cIdx]] || '—') : '—' }}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </template>
              <div class="pd-actions">
                <button type="submit" class="btn xs primary">{{ t('research.dict.imp.submitBtn') }}</button>
                <button type="button" class="btn xs" @click="closeImportModal">{{ t('common.cancel') }}</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </Teleport>

    <CustomOcRuleModal
      :open="ruleModalOpen"
      :editing-book="editingRuleBook"
      @close="ruleModalOpen = false"
      @save="handleSaveCustomRules"
    />
  </div>
</template>

<style scoped>
.pd-shell {
  display: grid;
  flex: 1;
  min-height: 0;
  min-width: 0;
  /* Keep all panes in one row before JavaScript applies the saved divider positions. */
  grid-template-areas: "library divider-library list divider-list editor divider-editor tools";
  grid-template-columns:
    minmax(145px, var(--pd-library-track, 16fr)) 12px
    minmax(200px, var(--pd-list-track, 28fr)) 12px
    minmax(212px, var(--pd-editor-track, 23fr)) 12px
    minmax(246px, var(--pd-tools-track, 33fr));
  grid-template-rows: minmax(0, 1fr);
  padding: var(--pad-shell);
  overflow: auto;
}

.pd-library { grid-area: library; }
.pd-list { grid-area: list; }
.pd-editor { grid-area: editor; }
.pd-tools { grid-area: tools; }
.pd-divider-library { grid-area: divider-library; }
.pd-divider-list { grid-area: divider-list; }
.pd-divider-editor { grid-area: divider-editor; }
.pd-shell > .panel { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.pd-shell > :deep(.gutter-v) { width: 100%; height: 100%; touch-action: none; }
.pd-shell .p-head { min-width: 0; flex: none; gap: 6px; }
.pd-head-left, .pd-head-right { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.pd-count { font-size: 0.85rem; }
.pd-shell .pd-editor-header { height: auto; min-height: 34px; padding: 4px 8px; }
.pd-editor-tabs { min-width: 0; }
.pd-editor-tabs button { white-space: normal; }
.pd-shell h2, .pd-shell h3 { font-size: inherit; margin: 0; }
.pd-shell .btn { white-space: normal; height: auto; min-height: 24px; }
.pd-scroll { min-width: 0; min-height: 0; overflow: auto; }
.pd-empty { margin: 9px 3px; }
.pd-library-actions, .pd-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.pd-library-actions { padding: 8px 7px 0; }
.pd-group { display: grid; gap: 3px; margin-bottom: 11px; }
.pd-group h3 { padding: 2px 5px; color: var(--muted); font-weight: 600; }
.pd-source, .pd-row {
  text-align: left;
  font: inherit;
  color: inherit;
  border: 1px solid transparent;
  border-radius: var(--r-ctrl);
  cursor: pointer;
  background: transparent;
  min-width: 0;
}
.pd-source { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 6px; padding: 6px 5px; }
.pd-source span, .pd-tool-summary strong, .pd-target { overflow-wrap: anywhere; }
.pd-source:hover, .pd-row:hover { background: color-mix(in srgb, var(--selected) 80%, transparent); }
.pd-source.selected, .pd-row.selected { border-color: var(--accent); background: var(--selected); }
.pd-current { color: var(--accent); font-size: 0.8rem; white-space: nowrap; }
.pd-badge-muted {
  color: var(--muted);
  font-size: 0.76rem;
  padding: 1px 5px;
  border-radius: var(--r-pill);
  border: 1px solid var(--panel-border);
  white-space: nowrap;
}
.pd-create {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 4px;
  padding: 4px 5px;
  border: 1px solid var(--accent);
  border-radius: var(--r-ctrl);
  background: var(--selected);
}
.pd-create .inp { width: 100%; min-width: 0; }

.pd-search { display: grid; grid-template-columns: minmax(92px, auto) minmax(0, 1fr) auto; gap: 5px; padding: 8px; align-items: center; }
.pd-search .inp { min-width: 0; width: 100%; }
.pd-list-heading, .pd-row { display: grid; grid-template-columns: minmax(0, .72fr) minmax(0, 1fr) auto; align-items: center; gap: 6px; }
.pd-list-heading { padding: 5px 11px; color: var(--muted); border-bottom: 1px solid var(--panel-border); }
.pd-list-heading-actions { text-align: right; white-space: nowrap; }
.pd-rows { flex: 1; padding: 4px 6px; }
.pd-row { width: 100%; padding: 6px 5px; min-height: 36px; border-radius: 0; border-bottom-color: var(--panel-border); }
.pd-row-word, .pd-row-pronunciation { display: grid; gap: 2px; min-width: 0; overflow-wrap: anywhere; }
.pd-row-actions { display: inline-flex; align-items: center; gap: 3px; justify-self: end; flex-shrink: 0; }
.pd-row-act { padding: 2px 5px; white-space: nowrap; }
.pd-prosody-flag {
  display: inline-flex;
  align-items: center;
  width: fit-content;
  padding: 0 5px;
  border-radius: var(--r-pill);
  border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 70%, transparent);
  color: var(--accent);
  font-size: 0.75rem;
}
.pd-reading-actions { margin-top: 4px; }
.pd-prosody-summary { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; margin-top: 4px; }
.pd-alias-box { gap: 6px; }
.pd-alias-head, .pd-alias-lang-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 8px; }
.pd-alias-head .muted, .pd-alias-lang-head .muted { font-size: 0.8rem; }
.pd-alias-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.pd-alias-chip {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px 4px 1px 6px;
  border-radius: var(--r-pill);
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--panel-border));
  background: var(--selected);
  color: var(--text);
  font-size: 0.82rem;
}
.pd-alias-chip-default {
  border-color: var(--panel-border);
  background: color-mix(in srgb, var(--panel) 82%, transparent);
}
.btn.xs.icon-only.pd-alias-del {
  min-height: 16px;
  min-width: 16px;
  width: 16px;
  height: 16px;
  padding: 0;
  border-color: transparent;
  background: transparent;
  box-shadow: none;
}
.pd-alias-lang-row { display: grid; gap: 4px; padding-top: 4px; border-top: 1px dashed var(--panel-border); }
.pd-alias-form { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 5px; align-items: center; }
.pd-alias-form .inp { width: 100%; min-width: 0; }
.pd-alias-conflict { margin: 0; color: var(--warning); font-size: 0.8rem; line-height: 1.35; }
.pd-row-word > strong, .pd-row-pronunciation > .ipa, .pd-reading { cursor: text; }
.pd-row small { color: var(--muted); }
.pd-pagination { flex: none; padding: 7px 8px; border-top: 1px solid var(--panel-border); display: flex; justify-content: space-between; align-items: center; gap: 6px; }

.pd-form, .pd-field, .pd-tools-body, .pd-inline, .pd-section { display: grid; gap: 8px; align-content: start; }
.pd-section {
  padding: 8px;
  border: 1px solid var(--panel-border);
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--ctrl-bg) 55%, transparent);
}
.pd-section-title {
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--muted);
}
.pd-unit-pills { display: flex; flex-wrap: wrap; gap: 4px; }
.pd-unit-dirty { border-color: var(--accent); }
.pd-form .inp { width: 100%; min-width: 0; }
.pd-form textarea { resize: vertical; }
.pd-field { gap: 4px; }
.pd-reading { padding: 8px 9px; border-left: 2px solid var(--accent); background: var(--selected); display: grid; gap: 3px; overflow-wrap: anywhere; }
.pd-reading strong { font-size: 1.05rem; }
.pd-reading .ipa { font-size: 1.15rem; }
.pd-scope { border: 1px solid var(--panel-border); border-radius: var(--r-ctrl); margin: 0; min-width: 0; padding: 7px 8px; display: grid; gap: 5px; }
.pd-scope p, .pd-target, .pd-inline p { margin: 0; }
.pd-scope label, .pd-checkbox { display: flex; gap: 5px; align-items: center; }
.pd-danger { color: var(--danger); }
.pd-delete-confirm { border-color: color-mix(in srgb, var(--danger) 55%, var(--panel-border)); }

.pd-tools-body { padding: 8px; }
.pd-tool-summary { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 8px; padding: 2px 0; }
.pd-tool-actions { padding-bottom: 6px; border-bottom: 1px solid var(--panel-border); }
.pd-inline { border: 1px solid var(--panel-border); border-radius: var(--r-ctrl); padding: 8px; background: var(--ctrl-bg); }
.pd-tips p { color: var(--muted); line-height: 1.4; }

.pd-import-modal {
  width: min(680px, calc(100vw - 32px));
  max-height: calc(100vh - 40px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.pd-dropzone {
  display: grid;
  gap: 8px;
  padding: 12px;
  border: 1.5px dashed var(--panel-border);
  border-radius: var(--r-ctrl);
  background: var(--ctrl-bg);
  transition: border-color var(--dur-fast), background var(--dur-fast);
}
.pd-dropzone.active {
  border-color: var(--accent);
  background: var(--selected);
}
.pd-import-body {
  display: grid;
  gap: 10px;
  padding: 14px 16px;
  overflow: auto;
}
.pd-import-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 8px;
}
.pd-import-preview {
  display: grid;
  gap: 5px;
  overflow-x: auto;
}
.pd-prosody-hint {
  margin: 0;
  padding-top: 5px;
  border-top: 1px dashed var(--panel-border);
  color: var(--muted);
  font-size: 0.8rem;
  line-height: 1.45;
}
.pd-timing-box {
  gap: 7px;
}
.pd-timing-presets {
  gap: 4px;
}
.pd-timing-advanced {
  display: grid;
  gap: 6px;
  padding-top: 4px;
  border-top: 1px dashed var(--panel-border);
}
.pd-timing-toggle {
  cursor: pointer;
  font-size: 0.8rem;
  color: var(--muted);
  user-select: none;
}
.pd-timing-sliders {
  display: grid;
  gap: 6px;
}
.pd-timing-summary {
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.35;
}
.pd-library-search {
  padding: 6px 7px 2px;
}
.pd-library-search .inp {
  width: 100%;
  min-width: 0;
}
.pd-source-wrap {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 2px;
}
.pd-pin-toggle {
  opacity: 0.55;
}
.pd-source-wrap:hover .pd-pin-toggle,
.pd-pin-toggle.active {
  opacity: 1;
}
.pd-group-toggle {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  padding: 3px 5px;
  border: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
.pd-group-toggle:hover {
  color: var(--text);
}
.pd-group-toggle small {
  margin-left: auto;
}
.pd-superseded-details {
  margin-top: 8px;
  padding-top: 6px;
  border-top: 1px dashed var(--panel-border);
}
.pd-superseded-details > summary {
  cursor: pointer;
  color: var(--muted);
  font-size: 0.82rem;
  padding: 2px 5px;
  user-select: none;
}
.pd-superseded-list {
  display: grid;
  gap: 2px;
  margin-top: 4px;
}
.pd-mcp-pad {
  padding: 10px;
  display: grid;
  gap: 8px;
  align-content: start;
}
.pd-mcp-mode-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 8px 4px;
  border-bottom: 1px solid var(--panel-border);
}
.pd-mcp-progress-wrap {
  display: grid;
  gap: 4px;
}
.pd-mcp-progress {
  width: 100%;
  height: 6px;
  border-radius: var(--r-pill);
  border: 1px solid var(--panel-border);
  background: var(--ctrl-bg);
  overflow: hidden;
}
.pd-mcp-progress-bar {
  height: 100%;
  background: var(--accent);
  transition: width var(--dur-fast);
}
.pd-mcp-char-bar {
  grid-template-columns: minmax(0, 1fr) auto auto;
}
.pd-mcp-filters {
  display: grid;
  gap: 6px;
  padding: 0 8px 6px;
  border-bottom: 1px solid var(--panel-border);
}
.pd-mcp-filter-row {
  display: grid;
  grid-template-columns: minmax(110px, 0.9fr) minmax(0, 1.3fr);
  gap: 5px;
  align-items: center;
}
.pd-mcp-toggles {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 10px;
  font-size: 0.82rem;
}
.pd-mcp-hot-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  font-size: 0.8rem;
}
.pd-empty-inline {
  margin: 2px 5px;
  font-size: 0.82rem;
}
.pd-mcp-notice-strip {
  margin: 0;
  padding: 4px 8px;
  font-size: 0.78rem;
  color: var(--muted);
  border-bottom: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--ctrl-bg) 55%, transparent);
}
.pd-mcp-row {
  border-left-width: 3px;
  border-left-style: solid;
}
.pd-strip-accent { border-left-color: var(--accent); }
.pd-strip-teal { border-left-color: var(--teal); }
.pd-strip-violet { border-left-color: var(--violet); }
.pd-strip-warning { border-left-color: var(--warning); }
.pd-strip-success { border-left-color: var(--success); }
.pd-strip-danger { border-left-color: var(--danger); }
.pd-mcp-title-line {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}
.pd-mcp-reading-card {
  gap: 4px;
}
.pd-mcp-candidates {
  gap: 6px;
}
a.pd-ext-link,
a.pd-ext-link:hover {
  text-decoration: none;
}
.pd-citation-box {
  gap: 7px;
}
.pd-citation-item {
  display: grid;
  gap: 3px;
  padding-top: 6px;
  border-top: 1px dashed var(--panel-border);
}
.pd-citation-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 8px;
}
.pd-citation-text {
  margin: 0;
  font-size: 0.8rem;
  line-height: 1.4;
  white-space: pre-line;
  color: var(--text);
}
.pd-citation-links {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 0.8rem;
}
</style>
