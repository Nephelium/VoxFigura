<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { HISTORICAL_CHINESE_SCHEMES } from '@vocalcut/g2p';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import CompactSlider from '@/components/common/CompactSlider.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import ModuleGuideButton from '@/components/guide/ModuleGuideButton.vue';
import SplitPane from '@/components/common/SplitPane.vue';
import {
  BAXTER_SAGART_OFFICIAL_URL,
  HISTORICAL_BYOD_NOTICE,
  HISTORICAL_NOTATION_PRESETS,
} from '@/data/historical-import';
import { DIALECT_BYOD_NOTICE, DIALECT_BYOD_PRESETS } from '@/data/dialect-byod-import';
import { ROUTED_LANGUAGE_LABELS } from '@/data/dictionary-registry';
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
  mcpCatalog, mcpLookupResult, mcpDisplayItems, mcpSelectedItem, mcpPinningLangKey, mcpUnpinPrompt,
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
    if (isPinnedMcpDictBook(book.value)) return '音典固定';
    if (book.value?.customOcRules) return '上古规则';
    if (isStandaloneHistoricalBook(book.value)) return '外挂古音';
    if (isStandaloneDialectBook(book.value)) return '外挂方言';
    return '个人';
  }
  return ({
    dialect: '自建方言',
    preset: '内置方言',
    mcpdict: '多方言本地库',
    mandarin: '普通话转写',
    english: '英语',
    kana: '假名',
    japanese: '日语',
    korean: '韩语',
    cantonese: '粤语',
    historical: '历史汉语',
    sinitic: '方言词典',
  })[source.value.kind];
});
const prosodyModeBadge = computed<{ label: string; highlight: boolean; title: string }>(() => {
  const k = source.value.kind;
  if (k === 'mcpdict') {
    return {
      label: '多方言本地库 · 单字试听',
      highlight: false,
      title: '零内置本地挂载汉字音典（方言 + 上古/中古/近代拟音）；支持查字试听并固定为本地离线词典',
    };
  }
  if (k === 'sinitic') {
    if (selectedSiniticMeta.value?.catalogOnly) {
      return {
        label: '多方言对比 · 仅试听',
        highlight: false,
        title: `${selectedSiniticMeta.value.name}：支持在本页检索对比、试听与单条发送至合成，不参与自由整句自动转写`,
      };
    }
    return {
      label: '方言词典 · 规则调型',
      highlight: false,
      title: '独立方言词典分片：严格按方言五度调型、词内连读与入声韵尾合成（未录字不回退普通话）',
    };
  }
  if (k === 'historical' || (k === 'personal' && book.value?.sourceMeta?.isHistorical)) {
    return {
      label: '古汉语拟音 · 声调规则',
      highlight: false,
      title: '未进入 Text2Prosody-Lite 训练集，按历史音韵地位 / 上古词表与对应五度调值及入声无闻除阻合成',
    };
  }
  if (k === 'personal' && book.value?.baseDictionaryId === 'external:mcpdict') {
    return {
      label: '音典固定 · 规则调型',
      highlight: false,
      title: '从本地汉字音典固定为离线词典（存储于 IndexedDB），按清洗后五度调值与入声无闻除阻合成',
    };
  }
  if (k === 'cantonese' || k === 'dialect' || k === 'preset') {
    return {
      label: '词典调型 · 规则韵律',
      highlight: false,
      title: '未进入 Text2Prosody-Lite 训练集，严格按词典 IPA 声调、调型与连读变调规则合成',
    };
  }
  if (k === 'kana') {
    return {
      label: '假名规则韵律',
      highlight: false,
      title: '纯假名规则分支不使用 Text2Prosody 东京重音预测',
    };
  }
  if (k === 'japanese') {
    return {
      label: '神经韵律 + 词典',
      highlight: true,
      title: '纯文本走 Text2Prosody-Lite 东京重音；局部改音标时保留韵律骨架并替换改后音素',
    };
  }
  if (k === 'korean') {
    return {
      label: '神经韵律 + 首尔严式',
      highlight: true,
      title: '采用与 VoxFigura Core 2.2 训练流形一致的首尔韩语严式 IPA（43 音素），纯文本走 Text2Prosody-Lite 韩语神经韵律',
    };
  }
  if (k === 'mandarin' || k === 'english') {
    return {
      label: '神经韵律 + 词典',
      highlight: true,
      title: '纯文本走 Text2Prosody-Lite 神经韵律；局部改写词条音标时保留原韵律并替换音素',
    };
  }
  return {
    label: '按词条语种生效',
    highlight: false,
    title: '普通话/英语/日语/韩语保留神经韵律仅替换改后音素；粤语/方言/已存试听曲线按规则合成',
  };
});

const searchModeOptions = computed<ReadonlyArray<SelectOption<'word' | 'ipa'>>>(() => [
  { value: 'word', label: builtinEditing.value ? '字词' : '字词或备注' },
  { value: 'ipa', label: 'IPA' },
]);

const variantOptions = computed<ReadonlyArray<SelectOption<string>>>(() =>
  (draft.value?.row?.variants ?? []).map(variant => ({ value: variant, label: variant })),
);

const langOptions: ReadonlyArray<SelectOption<'zh' | 'en' | 'ja' | 'ko' | 'yue' | 'ltc' | 'ipa'>> = [
  { value: 'zh', label: '普通话' },
  { value: 'ltc', label: '历史汉语（上古至近代）' },
  { value: 'en', label: '英语' },
  { value: 'ja', label: '日语' },
  { value: 'ko', label: '韩语' },
  { value: 'yue', label: '粤语' },
  { value: 'ipa', label: '直接 IPA' },
];

const standardOptions = computed<ReadonlyArray<SelectOption<string>>>(() => {
  const current = draft.value?.standard ?? '';
  const items: SelectOption<string>[] = [{ value: '', label: '通用读音' }];
  if (draft.value?.language === 'ltc') {
    if (current && !HISTORICAL_CHINESE_SCHEMES.some(item => item.dictId === current)) {
      items.push({ value: current, label: current });
    }
    for (const scheme of HISTORICAL_CHINESE_SCHEMES) {
      items.push({ value: scheme.dictId, label: scheme.name });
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

const importKindOptions: ReadonlyArray<SelectOption<'personal' | 'dialect'>> = [
  { value: 'personal', label: '个人词典' },
  { value: 'dialect', label: '方言词典' },
];

const importColumnLabels = computed(() =>
  tableImport.value?.kind === 'dialect' ? ['字词', '国际音标', '备注', '调类'] : ['字词', '国际音标', '备注'],
);

function importColumnOptions(fieldIndex: number): SelectOption<number>[] {
  const headerRow = tableImport.value?.rows[0] ?? [];
  const opts: SelectOption<number>[] = fieldIndex >= 2 ? [{ value: -1, label: '无' }] : [];
  headerRow.forEach((cell, idx) => {
    opts.push({ value: idx, label: `${idx + 1} · ${cell || '(空)'}` });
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
  if (draft.value.mode === 'add') return '新增词条';
  if (draft.value.mode === 'copy') return `复制为新词条 · ${draft.value.row?.word ?? ''}`;
  return draft.value.row?.word || '编辑词条';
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
    : { id: 'draft', word: entry.word.trim() || '新词条', ipa };
  return {
    ...baseRow,
    word: entry.word.trim() || entry.row?.word || '新词条',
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
  { value: '', label: '全部语言条目' },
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
  { value: '', label: '全部分区 / 地区' },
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
    ? (Array.from(mcpRemotePreviewChar.value.trim())[0] || '单字')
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
    finish({ label: '已切到汉字音典词库' });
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
  <div ref="layoutHost" class="pd-shell" :style="columnStyles" aria-label="发音词典管理">
    <aside class="panel pd-library" data-tour="dialect-library" aria-labelledby="pd-library-title">
      <header class="p-head">
        <h2 id="pd-library-title">词典库</h2>
        <div class="pd-actions" data-tour="dialect-import-export">
          <button type="button" class="btn xs" :aria-expanded="importOpen" @click="openImportModal">
            <IconSvg name="upload" :size="12" /> 导入
          </button>
          <button type="button" class="btn xs" :disabled="!dialect && !book"
            :title="dialect || book ? '导出当前词典为 JSON' : '复制内置词典后可导出'"
            @click="exportDictionary(currentDialectDraft())">
            <IconSvg name="download" :size="12" /> 导出
          </button>
        </div>
      </header>
      <div class="pd-library-actions">
        <button type="button" class="btn xs" @click="startCreate('personal')"><IconSvg name="plus" :size="11" />个人词典</button>
        <button type="button" class="btn xs" @click="startCreate('dialect')"><IconSvg name="plus" :size="11" />方言词典</button>
        <button type="button" class="btn xs" @click="openRuleModal(false)" title="依据 CC0《广韵》与《说文》声符自定义声韵规则生成约 2.1 万字上古词典"><IconSvg name="plus" :size="11" />上古规则</button>
      </div>
      <div class="pd-library-search">
        <input v-model="libraryQuery" class="inp" type="search" placeholder="筛选词典 / 方案 / 标签…" aria-label="筛选左侧词典列表" />
      </div>
      <div ref="libraryBody" class="p-body pd-scroll">
        <section v-if="pinnedSidebarSources.length" class="pd-group">
          <h3><IconSvg name="pin" :size="11" /> 常用 / 已固定</h3>
          <div v-for="item in pinnedSidebarSources" :key="'pinned:' + item.id" class="pd-source-wrap">
            <button type="button" class="pd-source" :class="{ selected: source.id === item.id }"
              :aria-pressed="source.id === item.id" @click="selectDictionary(item.id)">
              <IconSvg name="star" :size="12" />
              <span>{{ item.name }}</span>
              <small v-if="item.roleBadge" class="pd-badge-muted">{{ item.roleBadge }}</small>
            </button>
            <button v-if="item.kind !== 'mcpdict'" type="button" class="btn xs icon-only pd-pin-toggle"
              title="从常用/已固定移除" aria-label="取消常用" @click.stop="togglePinSource(item.id)">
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
            <input ref="createNameInputs" v-model="nameDialog.value" class="inp" :aria-label="'新建' + group.title + '名称'"
              placeholder="输入词典名称" maxlength="80" required />
            <button type="submit" class="btn xs primary" aria-label="确认创建" title="确认创建">
              <IconSvg name="check" :size="12" />
            </button>
            <button type="button" class="btn xs" aria-label="取消创建" title="取消创建" @click="nameDialog = undefined">
              <IconSvg name="close" :size="12" />
            </button>
          </form>
          <template v-if="isGroupExpanded(group)">
            <p v-if="group.kind === 'personal' && !group.sources.length" class="muted pd-empty-inline">
              暂无未固定的个人词典
            </p>
            <p v-else-if="group.kind === 'dialect' && !group.sources.length" class="muted pd-empty-inline">
              暂无自建方言，点上方「+ 方言词典」新建
            </p>
            <div v-for="item in group.sources" :key="item.id" class="pd-source-wrap">
              <button type="button" class="pd-source"
                :data-tour="item.id === 'yue' ? 'dialect-example-entry' : (item.kind === 'mcpdict' ? 'dialect-mcpdict-entry' : undefined)"
                :title="item.id === 'yue' ? '内置方言调型与连读变调示范案例，点「复制词典」可派生自建副本' : undefined"
                :class="{ selected: source.id === item.id }" :aria-pressed="source.id === item.id"
                @click="selectDictionary(item.id)">
                <IconSvg :name="item.kind === 'mcpdict' ? 'dialect' : 'book'" :size="13" />
                <span>{{ item.name }}</span>
                <small v-if="item.kind === 'mcpdict'" class="pd-badge-muted">
                  {{ !isStaticWeb && mcpStatus.mounted
                    ? `${mcpStatus.dialectCount} 点·本地`
                    : mcpRemoteReady
                      ? `${mcpRemoteTotal} 点·仓库`
                      : (isStaticWeb ? '仓库按点' : '仓库 / APK') }}
                </small>
                <small v-else-if="item.id === currentPersonal.id" class="pd-current">在用</small>
                <small v-else-if="item.roleBadge" class="pd-badge-muted">{{ item.roleBadge }}</small>
                <small v-else-if="item.kind === 'preset'" class="pd-badge-muted">内置</small>
              </button>
              <button v-if="item.kind !== 'mcpdict'" type="button" class="btn xs icon-only pd-pin-toggle"
                :class="{ active: isDictionaryPinned(item.id) }"
                :title="isDictionaryPinned(item.id) ? '取消固定到常用' : '固定到常用'"
                :aria-label="`固定 ${item.name}`"
                @click.stop="togglePinSource(item.id)">
                <IconSvg name="pin" :size="10" />
              </button>
            </div>
          </template>
        </section>
        <details v-if="supersededSources.length" class="pd-superseded-details">
          <summary>已由音典替代的内置词典 ({{ supersededSources.length }})</summary>
          <div class="pd-superseded-list">
            <button v-for="item in supersededSources" :key="'sup:' + item.id" type="button" class="pd-source"
              :class="{ selected: source.id === item.id }" :aria-pressed="source.id === item.id"
              @click="selectDictionary(item.id)">
              <IconSvg name="book" :size="12" />
              <span>{{ item.name }}</span>
              <small class="pd-badge-muted">已替代</small>
            </button>
          </div>
        </details>
      </div>
    </aside>

    <SplitPane class="pd-divider-library" direction="vertical" percentage :model-value="splitters[0].value" :min="splitters[0].min" :max="splitters[0].max"
      :storage-key="splitters[0].storageKey" title="调整词典库与词条列表宽度" @update:model-value="setPosition(0, $event)" />

    <section class="panel pd-list" data-tour="dialect-list" aria-labelledby="pd-list-title">
      <template v-if="isMcpDictHub">
        <header class="p-head">
          <div class="pd-head-left">
            <h2 id="pd-list-title">汉字音典 · 多方言与古音库</h2>
            <span v-if="(mcpSourceMode === 'remote' && mcpRemoteReady) || (!isStaticWeb && mcpStatus.mounted)" class="muted mono pd-count">
              {{ mcpDisplayItems.length }} / {{ mcpTotalCount.toLocaleString() }}
            </span>
          </div>
          <span class="pd-badge-muted">零内置 · 仓库 / 本地</span>
        </header>

        <div class="pd-mcp-mode-bar">
          <div class="seg" role="group" aria-label="汉字音典获取方式">
            <button type="button" class="btn xs" :class="{ active: mcpSourceMode === 'remote' }" @click="setMcpSourceMode('remote')">
              官方仓库按点下载
            </button>
            <button type="button" class="btn xs" :class="{ active: mcpSourceMode === 'local' }" @click="setMcpSourceMode('local')">
              本地 APK / DB 挂载
            </button>
          </div>
          <button
            v-if="mcpSourceMode === 'remote'"
            type="button"
            class="btn xs"
            :disabled="mcpRemoteLoading || mcpBusy"
            title="从 osfans/MCPDict 仓库重新拉取 _詳情.json 目录"
            @click="refreshRemoteMcpIndex"
          >
            {{ mcpRemoteLoading ? '正在同步…' : '刷新目录' }}
          </button>
        </div>

        <div v-if="mcpSourceMode === 'local' && isStaticWeb" class="p-body pd-scroll pd-mcp-pad">
          <div class="pd-inline pd-tips" role="note">
            <strong>纯网页端暂不支持直接挂载本地 APK / SQLite</strong>
            <p>受限于浏览器沙盒，纯网页端无法读取 280 MB 级本地数据库。建议直接切换上方的「官方仓库按点下载」，浏览全部 3,400+ 方言/古音点并仅下载需要的单点字表（几十 KB），也可下载 APK 到桌面端离线挂载。</p>
            <p>{{ MCPDICT_BYOD_NOTICE }}</p>
            <div class="pd-actions">
              <button type="button" class="btn xs primary" @click="setMcpSourceMode('remote')">
                <IconSvg name="search" :size="12" /> 切回官方仓库按点下载
              </button>
              <a class="btn xs pd-ext-link" :href="MCPDICT_RELEASES_URL" target="_blank" rel="noopener noreferrer">
                <IconSvg name="external-link" :size="12" /> 前往官方发布页下载 APK
              </a>
              <button type="button" class="btn xs" @click="openMcpSingleTableImport">
                <IconSvg name="upload" :size="12" /> 导入单方言 TSV · XLSX
              </button>
            </div>
          </div>
        </div>

        <div v-else-if="mcpSourceMode === 'local' && !mcpStatus.mounted" class="p-body pd-scroll pd-mcp-pad">
          <div class="pd-inline pd-tips" role="note">
            <strong>本地只读挂载《汉字音典》完整 APK / 数据库（离线全库查字）</strong>
            <p>{{ MCPDICT_BYOD_NOTICE }}</p>
            <div class="pd-actions">
              <a class="btn xs primary pd-ext-link" :href="MCPDICT_RELEASES_URL" target="_blank" rel="noopener noreferrer">
                <IconSvg name="external-link" :size="12" /> 前往汉字音典官方发布页下载最新 APK
              </a>
              <a class="btn xs pd-ext-link" :href="MCPDICT_REPO_URL" target="_blank" rel="noopener noreferrer">
                <IconSvg name="book" :size="12" /> 官方仓库主页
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
            <p class="muted">若文件位于「下载」或「桌面」目录，可直接拖入此处自动匹配（仅本机只读检查，不联网不上传）；若存放在其他磁盘路径，请点击「选择本地 MCPDict.APK 或 mcpdict.db」或粘贴绝对路径。</p>
            <div class="pd-actions">
              <button type="button" class="btn xs primary" :disabled="mcpBusy || mcpScanningDownloads" @click="pickAndMountMcpDict">
                <IconSvg name="folder-open" :size="12" /> 选择本地 MCPDict.APK 或 mcpdict.db
              </button>
              <button type="button" class="btn xs" :disabled="mcpBusy || mcpScanningDownloads" @click="scanAndMountMcpDictDownloads()">
                <IconSvg name="search" :size="12" /> {{ mcpScanningDownloads ? '正在扫描下载目录…' : '扫描本机下载目录自动导入' }}
              </button>
            </div>
            <div v-if="mcpDownloadCandidates.length" class="pd-inline pd-mcp-candidates">
              <strong>在「{{ mcpLastDownloadsDir || '下载' }}」发现 {{ mcpDownloadCandidates.length }} 个有效文件：</strong>
              <div v-for="cand in mcpDownloadCandidates" :key="cand.path" class="pd-alias-head" :title="cand.path">
                <span class="mono">{{ formatMcpCandidateSubpath(cand.path) }}（{{ cand.kind.toUpperCase() }} · {{ formatFileSizeMb(cand.sizeBytes) }}）</span>
                <button type="button" class="btn xs primary" :disabled="mcpBusy || mcpScanningDownloads" @click="mountMcpDictCandidatePath(cand.path)">
                  挂载此文件
                </button>
              </div>
            </div>
            <form class="pd-alias-form" @submit.prevent="mountMcpDictFromInput">
              <input
                v-model="mcpPathInput"
                class="inp"
                type="text"
                aria-label="MCPDict 本地绝对路径"
                placeholder="或手动粘贴本机绝对路径，如 D:\Dict\MCPDict.APK"
              />
              <button type="submit" class="btn xs" :disabled="mcpBusy || mcpScanningDownloads || !mcpPathInput.trim()">
                {{ mcpBusy ? '挂载中…' : '挂载' }}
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
            <strong>从《汉字音典》官方仓库直连按点拉取（零内置 · 不经我方服务器）</strong>
            <p>正在直接向 <code>osfans/MCPDict</code> 仓库读取公开语言点目录 <code>_詳情.json</code>（约 490 KB，首次拉取后缓存在本机 IndexedDB）。选定具体语言点后，再直接从上游仓库按需拉取单张 <code>.tsv</code> 并按声调与音系规范清洗入库。</p>
            <p v-if="mcpRemoteLoading" class="muted">正在加载官方仓库语言点目录…</p>
            <p v-if="mcpError" class="pd-danger" role="alert">{{ mcpError }}</p>
            <div class="pd-actions">
              <button type="button" class="btn xs primary" :disabled="mcpRemoteLoading" @click="refreshRemoteMcpIndex">
                {{ mcpRemoteLoading ? '正在加载…' : '重试拉取官方目录' }}
              </button>
              <a class="btn xs pd-ext-link" :href="MCPDICT_REPO_URL" target="_blank" rel="noopener noreferrer">
                <IconSvg name="external-link" :size="12" /> 访问 osfans/MCPDict 仓库
              </a>
            </div>
          </div>
        </div>

        <template v-else>
          <form v-if="mcpSourceMode === 'local'" class="pd-search pd-mcp-char-bar" @submit.prevent="() => runMcpCharLookup(false)">
            <input
              v-model="mcpCharQuery"
              class="inp"
              type="search"
              maxlength="8"
              placeholder="输入汉字查全库方言/古音（如 水、風、北）"
              aria-label="输入汉字查询音典读音"
              @search="!mcpCharQuery && clearMcpCharLookup()"
            />
            <button type="submit" class="btn xs primary" :disabled="mcpBusy">查字</button>
            <button v-if="mcpActiveChar" type="button" class="btn xs" :disabled="mcpBusy" @click="clearMcpCharLookup">目录</button>
          </form>

          <div class="pd-mcp-filters">
            <div class="seg" role="group" aria-label="分区维度">
              <button type="button" class="btn xs" :class="{ active: mcpGroupBy === 'province' }" @click="mcpGroupBy = 'province'">行政区</button>
              <button type="button" class="btn xs" :class="{ active: mcpGroupBy === 'atlas' }" @click="mcpGroupBy = 'atlas'">地图集二分区</button>
              <button type="button" class="btn xs" :class="{ active: mcpGroupBy === 'yindian' }" @click="mcpGroupBy = 'yindian'">音典分区</button>
            </div>
            <div class="pd-mcp-filter-row">
              <CustomSelect
                v-model="mcpSelectedFacet"
                :options="mcpFacetOptions"
                size="xs"
                searchable
                search-placeholder="搜索分区/省份..."
                aria-label="筛选方言分区"
                @update:model-value="refreshMcpQuery()"
              />
              <form class="pd-alias-form" @submit.prevent="refreshMcpQuery()">
                <input
                  v-model="mcpDialectQuery"
                  class="inp"
                  type="search"
                  placeholder="筛选方言点或古音系…"
                  aria-label="筛选方言点或古音系"
                  @search="!mcpDialectQuery && refreshMcpQuery()"
                />
                <button type="submit" class="btn xs">筛选</button>
              </form>
            </div>
            <div class="pd-mcp-hot-bar" role="group" aria-label="常用方言快选">
              <span class="muted">常用方言快选</span>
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
              <label class="pd-checkbox"><input v-model="mcpIpaOnly" type="checkbox" @change="refreshMcpQuery()" /> 仅可合成 IPA</label>
              <label class="pd-checkbox"><input v-model="mcpHistoryOnly" type="checkbox" @change="refreshMcpQuery()" /> 仅看上古/中古/近代</label>
              <label class="pd-checkbox"><input v-model="mcpHideBuiltinDups" type="checkbox" @change="refreshMcpQuery()" /> 隐藏已内置重复</label>
              <label class="pd-checkbox"><input v-model="mcpPinnedOnly" type="checkbox" /> 仅已固定</label>
            </div>
          </div>

          <p class="pd-mcp-notice-strip">
            <template v-if="mcpSourceMode === 'remote'">
              以下数据由浏览器直连 <code>osfans/MCPDict</code> 拉取单点字表，均为单字本调（不含连续变调），版权归原编者所有；需要一次查遍 3,500+ 点可切至「本地 APK / DB 挂载」。
            </template>
            <template v-else>
              以下读音均为单字本调（不含连续变调）；外部字表版权归原编者所有，仅限本机学习研究。
              <span v-if="mcpLookupResult?.variants?.length && mcpActiveChar" class="mono"> · 已含简繁异体：{{ mcpLookupResult.variants.join('') }}</span>
            </template>
          </p>

          <p v-if="mcpError" class="pd-empty pd-danger" role="alert">{{ mcpError }}</p>
          <div class="p-body pd-scroll pd-rows" :aria-busy="mcpBusy">
            <p v-if="mcpBusy && !mcpDisplayItems.length" class="pd-empty muted">正在检索汉字音典…</p>
            <p v-else-if="!mcpDisplayItems.length" class="pd-empty muted">没有匹配的方言或历史音条目</p>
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
                  <small v-if="item.isHistorical" class="pd-badge-muted">历史音</small>
                  <small v-if="item.isMicro" class="pd-badge-muted">微型词表</small>
                  <small v-if="item.isToneless" class="pd-badge-muted" title="原字表无调值记录，合成与试听仅作平调参考">无调值</small>
                  <small v-if="findPinnedMcpDictBook(item.langKey)" class="pd-prosody-flag">已固定</small>
                  <small v-else-if="item.duplicateKind === 'upgrade'" class="pd-prosody-flag">可升级内置</small>
                  <small v-else-if="item.duplicateKind === 'complementary'" class="pd-badge-muted">与内置互补</small>
                  <small v-else-if="item.duplicateKind === 'exact'" class="pd-badge-muted">已内置</small>
                  <small v-if="item.synthTier === 'lookup_only'" class="pd-badge-muted">仅查阅</small>
                </strong>
                <small>{{ [item.location, item.partition, item.wordCount ? `${item.wordCount}字` : ''].filter(Boolean).join(' · ') }}</small>
              </span>
              <span class="pd-row-pronunciation">
                <template v-if="mcpReadingsForItem(item).length">
                  <span class="ipa notranslate" translate="no">{{ mcpReadingsForItem(item)[0].ipa }}</span>
                  <small>{{ [mcpReadingsForItem(item)[0].toneName, mcpReadingsForItem(item)[0].variantTag, mcpReadingsForItem(item).length > 1 ? `+${mcpReadingsForItem(item).length - 1}读` : ''].filter(Boolean).join(' · ') }}</small>
                </template>
                <small v-else class="muted">{{ item.toneSummary || '点击右侧固定或输入汉字查询' }}</small>
              </span>
              <span class="pd-row-actions" @click.stop>
                <button
                  v-if="mcpReadingsForItem(item).length"
                  type="button"
                  class="btn xs pd-row-act"
                  :class="{ active: isRowAuditioning(mcpAuditionRowId(item, mcpReadingsForItem(item)[0]), 'syllable') }"
                  :disabled="item.synthTier === 'lookup_only'"
                  :title="item.synthTier === 'lookup_only' ? (item.probeReason || '非 IPA 条目暂不支持试听') : (isRowAuditioning(mcpAuditionRowId(item, mcpReadingsForItem(item)[0]), 'syllable') ? '停止试听' : '试听该读音')"
                  @click="playMcpReadingAudition(item, mcpReadingsForItem(item)[0], 'syllable')"
                >
                  <IconSvg :name="isRowAuditioning(mcpAuditionRowId(item, mcpReadingsForItem(item)[0]), 'syllable') ? 'stop' : 'play'" :size="10" />
                </button>
                <button
                  v-if="findPinnedMcpDictBook(item.langKey)"
                  type="button"
                  class="btn xs active pd-row-act"
                  title="取消固定该词典"
                  @click="requestUnpinMcpDialect(findPinnedMcpDictBook(item.langKey)!.id)"
                >
                  <IconSvg name="pin" :size="10" />
                  <span>已固定</span>
                </button>
                <button
                  v-else
                  type="button"
                  class="btn xs pd-row-act"
                  :disabled="mcpPinningLangKey === item.langKey || item.synthTier === 'lookup_only'"
                  :title="item.synthTier === 'lookup_only' ? (item.probeReason || '非 IPA 格式暂不开放固定') : (mcpSourceMode === 'remote' ? '从官方仓库下载清洗并固定到本机词典库' : '导出清洗并固定到本机词典库')"
                  @click="handlePinMcpDialect(item)"
                >
                  <IconSvg name="pin" :size="10" />
                  <span>{{ mcpPinningLangKey === item.langKey ? (mcpSourceMode === 'remote' ? '下载中…' : '固定中…') : (mcpSourceMode === 'remote' ? '下载并固定' : '固定') }}</span>
                </button>
              </span>
            </div>
          </div>
          <footer class="pd-pagination">
            <span class="muted">已显示 {{ mcpDisplayItems.length }} / {{ mcpTotalCount }} 项</span>
            <button v-if="mcpDisplayItems.length < mcpTotalCount && !mcpPinnedOnly" class="btn xs" type="button" :disabled="mcpBusy" @click="loadMoreMcpItems">
              加载更多 (+100)
            </button>
          </footer>
        </template>
      </template>

      <template v-else>
      <header class="p-head">
        <div class="pd-head-left">
          <h2 id="pd-list-title">词条</h2>
          <span v-if="!loading && !catalogError" class="muted mono pd-count">{{ filteredKeys.length.toLocaleString() }} 条</span>
        </div>
        <button v-if="dialect || book" type="button" class="btn xs" @click="addEntry(); editorTab = 'entry'">
          <IconSvg name="plus" :size="11" /> 新增
        </button>
      </header>
      <div v-if="book?.baseDictionaryId && source.builtin" class="pd-library-actions" aria-label="副本词条视图">
        <button type="button" class="btn xs" :class="{ active: !personalOnly }" :aria-pressed="!personalOnly" @click="personalOnly = false">继承词条</button>
        <button type="button" class="btn xs" :class="{ active: personalOnly }" :aria-pressed="personalOnly" @click="personalOnly = true">个人词条</button>
      </div>
      <form class="pd-search" @submit.prevent="applySearch">
        <CustomSelect
          v-model="searchMode"
          :options="searchModeOptions"
          size="xs"
          aria-label="词条搜索字段"
          :min-menu-width="112"
        />
        <input v-model="query" class="inp" type="search" placeholder="搜索词条" aria-label="搜索词条"
          @search="!query && applySearch()" />
        <button class="btn xs" type="submit">搜索</button>
      </form>
      <div class="pd-list-heading" aria-hidden="true"><span>字词</span><span>读音 IPA</span><span class="pd-list-heading-actions">试听 / 合成</span></div>
      <div class="p-body pd-scroll pd-rows" :aria-busy="loading">
        <p v-if="loading" class="pd-empty muted" role="status">正在载入本地词典…</p>
        <p v-else-if="catalogError" class="pd-empty" role="alert">{{ catalogError }}</p>
        <p v-else-if="!visibleRows.length" class="pd-empty muted">{{ filteredKeys.length ? '本页没有可显示的读音' : '没有匹配的词条' }}</p>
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
            <small v-if="row.entry?.syllableIndex !== undefined">第 {{ row.entry.syllableIndex + 1 }} 音节</small>
            <small v-else-if="rowHasSavedProsody(row)" class="pd-prosody-flag" title="已保存基频趋势、时间比例等试听状态">已存韵律</small>
          </span>
          <span class="pd-row-pronunciation">
            <span class="ipa notranslate" translate="no">{{ row.ipa }}</span>
            <small v-if="row.entry?.standard || row.tone || (row.variants?.length ?? 0) > 1">
              {{ row.entry?.standard || row.tone || ((row.variants?.length ?? 0) + ' 种读音') }}
            </small>
          </span>
          <span class="pd-row-actions" @click.stop>
            <button
              type="button"
              class="btn xs pd-row-act"
              :class="{ active: isRowAuditioning(row.id, 'syllable') }"
              :title="isRowAuditioning(row.id, 'syllable') ? '停止试听' : '单音节试听（逐字本调 + 字间停顿）'"
              :aria-label="`单音节试听 ${row.word}`"
              @click="playRowAudition(row, 'syllable', currentDialectDraft())"
            >
              <IconSvg :name="isRowAuditioning(row.id, 'syllable') ? 'stop' : 'play'" :size="10" />
              <span>单音</span>
            </button>
            <button
              type="button"
              class="btn xs pd-row-act"
              :class="{ active: isRowAuditioning(row.id, 'flow') }"
              :title="isRowAuditioning(row.id, 'flow') ? '停止试听' : '语流试听（连读变调 + 自然语流节奏）'"
              :aria-label="`语流试听 ${row.word}`"
              @click="playRowAudition(row, 'flow', currentDialectDraft())"
            >
              <IconSvg :name="isRowAuditioning(row.id, 'flow') ? 'stop' : 'volume'" :size="10" />
              <span>语流</span>
            </button>
            <button
              type="button"
              class="btn xs icon-only pd-row-act"
              title="跳转到语音合成页面编辑并可回存试听状态"
              :aria-label="`在语音合成页面编辑 ${row.word}`"
              @click="editRowInSynthesis(row, currentDialectDraft())"
            >
              <IconSvg name="external-link" :size="11" />
            </button>
          </span>
        </div>
      </div>
      <footer class="pd-pagination">
        <button class="btn xs" type="button" :disabled="page === 0" @click="page--">上一页</button>
        <span class="mono muted">{{ page + 1 }} / {{ pageCount }}</span>
        <button class="btn xs" type="button" :disabled="page + 1 >= pageCount" @click="page++">下一页</button>
      </footer>
      </template>
    </section>

    <SplitPane class="pd-divider-list" direction="vertical" percentage :model-value="splitters[1].value" :min="splitters[1].min" :max="splitters[1].max"
      :storage-key="splitters[1].storageKey" title="调整词条列表与编辑栏宽度" @update:model-value="setPosition(1, $event)" />

    <section class="panel pd-editor" data-tour="dialect-editor" aria-labelledby="pd-editor-title">
      <template v-if="isMcpDictHub">
        <header class="p-head pd-editor-header">
          <h2 id="pd-editor-title">方言 / 古音点详情</h2>
        </header>
        <div class="p-body pd-scroll pd-form">
          <p v-if="!mcpSelectedItem" class="pd-empty muted">
            {{ ((mcpSourceMode === 'remote' && mcpRemoteReady) || mcpStatus.mounted) ? '从左侧汉字音典列表中选择一个方言点或古音方案以查看字表来源、声调与详细读音。' : '请先在中间栏等待官方目录加载或挂载本地 MCPDict.APK / mcpdict.db。' }}
          </p>
          <template v-else>
            <div class="pd-reading selectable">
              <strong>{{ mcpSelectedItem.name }}</strong>
              <span class="muted">
                {{ [mcpSelectedItem.location, mcpSelectedItem.partition, mcpSelectedItem.wordCount ? `约 ${mcpSelectedItem.wordCount} 条` : ''].filter(Boolean).join(' · ') }}
              </span>
              <div class="pd-actions pd-reading-actions">
                <template v-if="findPinnedMcpDictBook(mcpSelectedItem.langKey)">
                  <button
                    type="button"
                    class="btn xs primary"
                    @click="selectDictionary(findPinnedMcpDictBook(mcpSelectedItem.langKey)!.id)"
                  >
                    <IconSvg name="book" :size="11" /> 打开已固定词典
                  </button>
                  <button
                    type="button"
                    class="btn xs pd-danger"
                    @click="requestUnpinMcpDialect(findPinnedMcpDictBook(mcpSelectedItem.langKey)!.id)"
                  >
                    <IconSvg name="pin" :size="11" /> 取消固定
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
                      ? (mcpSourceMode === 'remote' ? '正在下载并清洗…' : '正在导出并清洗…')
                      : (mcpSourceMode === 'remote' ? '下载并固定为本地词典' : '固定为本地词典') }}
                  </span>
                </button>
              </div>
            </div>

            <section v-if="mcpUnpinPrompt" class="pd-inline pd-delete-confirm" role="alertdialog" aria-label="取消固定已修改词典确认">
              <strong>「{{ mcpUnpinPrompt.name }}」包含您手动修订过的词条</strong>
              <p class="muted">您可以选择彻底删除副本（恢复对应内置词典），或仅解除音典固定状态并保留为个人词典。</p>
              <div class="pd-actions">
                <button type="button" class="btn xs danger" @click="confirmUnpinMcpDialect('delete')">连同改音删除</button>
                <button type="button" class="btn xs primary" @click="confirmUnpinMcpDialect('keep-personal')">保留为个人词典</button>
                <button type="button" class="btn xs" @click="mcpUnpinPrompt = null">取消</button>
              </div>
            </section>

            <div v-if="mcpSelectedItem.isMicro" class="pd-inline pd-tips">
              <strong>微型词表（不足 500 字）</strong>
              <p>该方言点仅收录少量调查单字，可用于查字对比、试听或单条发送；固定后用于整句自动合成时未收字率会偏高。</p>
            </div>
            <div v-if="mcpSelectedItem.isToneless" class="pd-inline pd-tips">
              <strong>原库字表未附声调调值</strong>
              <p>原字表仅记录声类或音节而无五度调值定义，试听与整句合成时将按中性平调处理。</p>
            </div>
            <div v-if="mcpSelectedItem.synthTier === 'lookup_only'" class="pd-inline pd-tips">
              <strong>仅支持查阅（暂不可语音合成）</strong>
              <p>{{ mcpSelectedItem.probeReason || '该分表含反切/汉字释义或非标准 IPA 记号。' }}</p>
            </div>
            <div v-if="mcpSelectedItem.duplicateKind === 'upgrade'" class="pd-inline pd-tips">
              <template v-if="mcpSelectedItem.duplicateBuiltinId === 'builtin:ltc-zhengzhang-oc'">
                <strong>可替代内置规则推导表</strong>
                <p>当前内置郑张上古拟音为依规则洁净推导版本（非原著逐字表）；固定本地音典该分表后将自动替代对应内置项并接管【郑张上古】调用标签。</p>
              </template>
              <template v-else-if="mcpSelectedItem.duplicateBuiltinId === 'builtin:ltc-sagart2019-oc'">
                <strong>可升级内置核心词根表</strong>
                <p>当前内置版本仅收录 281 个基础词根；固定此本地词表后将自动替代内置项并接管对应调用标签。</p>
              </template>
              <template v-else>
                <strong>可替代对应内置方言/古音表</strong>
                <p>固定此本地音典词表后，将自动接管对应【…】调用标签并将内置同源条目收起防重，随时取消固定即可恢复。</p>
              </template>
            </div>
            <div v-else-if="mcpSelectedItem.duplicateKind === 'complementary'" class="pd-inline pd-tips">
              <strong>与内置旗舰方言分片互补</strong>
              <p>内置分片包含多字词与连读变调规则，音典本表则提供更完整的单字字表覆盖；可按需固定并同时保留两者对比选用。</p>
            </div>
            <div v-else-if="mcpSelectedItem.duplicateKind === 'exact'" class="pd-inline pd-tips">
              <strong>已存在同名内置方案</strong>
              <p>该古音拟音与现有内置切韵/近古方案一致；若固定本表，将自动隐藏重复的内置条目。</p>
            </div>

            <div class="pd-section">
              <span class="pd-section-title">元数据与来源（{{ mcpSourceMode === 'remote' ? '来自官方仓库 _詳情.json' : '来自本地库 info 表' }}）</span>
              <p v-if="mcpSelectedItem.toneSummary"><strong>声调：</strong><span class="mono">{{ mcpSelectedItem.toneSummary }}</span></p>
              <p v-if="mcpSelectedItem.sourceBook"><strong>字表来源：</strong>{{ mcpSelectedItem.sourceBook }}</p>
              <p v-if="mcpSelectedItem.reference"><strong>参考文献：</strong>{{ mcpSelectedItem.reference }}</p>
              <p v-if="!mcpSelectedItem.sourceBook && !mcpSelectedItem.reference" class="muted">原库元数据未附额外字表出处。</p>
            </div>

            <div v-if="mcpSourceMode === 'remote'" class="pd-inline pd-tips">
              <strong>单点在线试听（按需拉取本点 .tsv）</strong>
              <form class="pd-alias-form" @submit.prevent="previewRemoteMcpChar(mcpSelectedItem)">
                <input
                  v-model="mcpRemotePreviewChar"
                  class="inp"
                  type="text"
                  maxlength="4"
                  placeholder="输入 1 个汉字试听（如 水）"
                  aria-label="单点在线试听汉字"
                />
                <button type="submit" class="btn xs primary" :disabled="mcpRemotePreviewBusy || mcpSelectedItem.synthTier === 'lookup_only'">
                  {{ mcpRemotePreviewBusy ? '拉取中…' : '拉取并试听' }}
                </button>
              </form>
              <p v-if="mcpRemotePreviewError" class="pd-danger" role="alert">{{ mcpRemotePreviewError }}</p>
            </div>

            <div v-if="mcpReadingsForItem(mcpSelectedItem).length" class="pd-section">
              <span class="pd-section-title">「{{ mcpPreviewDisplayTitle }}」全部清洗读音（{{ mcpReadingsForItem(mcpSelectedItem).length }}）</span>
              <div v-for="(rd, idx) in mcpReadingsForItem(mcpSelectedItem)" :key="idx" class="pd-inline pd-mcp-reading-card">
                <div class="pd-alias-head">
                  <span class="ipa notranslate" translate="no">[{{ rd.ipa }}]</span>
                  <span v-if="rd.toneName || rd.variantTag" class="pd-badge-muted">
                    {{ [rd.toneName, rd.variantTag].filter(Boolean).join(' · ') }}
                  </span>
                </div>
                <small v-if="rd.note || rd.raw" class="muted">原式：{{ rd.raw }}{{ rd.note ? ` · ${rd.note}` : '' }}</small>
                <div class="pd-actions">
                  <button
                    type="button"
                    class="btn xs"
                    :class="{ active: isRowAuditioning(mcpAuditionRowId(mcpSelectedItem, rd), 'syllable') }"
                    :disabled="mcpSelectedItem.synthTier === 'lookup_only'"
                    @click="playMcpReadingAudition(mcpSelectedItem, rd, 'syllable')"
                  >
                    <IconSvg :name="isRowAuditioning(mcpAuditionRowId(mcpSelectedItem, rd), 'syllable') ? 'stop' : 'play'" :size="10" />
                    {{ isRowAuditioning(mcpAuditionRowId(mcpSelectedItem, rd), 'syllable') ? '停止试听' : '单音试听' }}
                  </button>
                  <button
                    type="button"
                    class="btn xs"
                    :class="{ active: isRowAuditioning(mcpAuditionRowId(mcpSelectedItem, rd), 'flow') }"
                    :disabled="mcpSelectedItem.synthTier === 'lookup_only'"
                    @click="playMcpReadingAudition(mcpSelectedItem, rd, 'flow')"
                  >
                    <IconSvg :name="isRowAuditioning(mcpAuditionRowId(mcpSelectedItem, rd), 'flow') ? 'stop' : 'volume'" :size="10" />
                    {{ isRowAuditioning(mcpAuditionRowId(mcpSelectedItem, rd), 'flow') ? '停止试听' : '语流试听' }}
                  </button>
                  <button
                    type="button"
                    class="btn xs primary"
                    :disabled="mcpSelectedItem.synthTier === 'lookup_only'"
                    @click="sendMcpReadingToSynthesis(mcpSelectedItem, rd)"
                  >
                    <IconSvg name="external-link" :size="10" /> 送至语音合成
                  </button>
                </div>
              </div>
            </div>
          </template>
        </div>
      </template>

      <template v-else>
      <header class="p-head pd-editor-header">
        <div v-if="hasSandhiEditor" id="pd-editor-title" class="seg pd-editor-tabs" data-tour="dialect-editor-tabs" role="group" aria-label="编辑内容">
          <button type="button" :class="{ active: editorTab === 'entry' }" :aria-pressed="editorTab === 'entry'"
            aria-controls="pd-entry-editor" @click="editorTab = 'entry'">词条编辑</button>
          <button type="button" :class="{ active: editorTab === 'sandhi' }" :aria-pressed="editorTab === 'sandhi'"
            aria-controls="pd-sandhi-editor" @click="editorTab = 'sandhi'">连读变调规则</button>
        </div>
        <h2 v-else id="pd-editor-title">词条编辑</h2>
        <button v-if="draft && editorTab === 'entry'" type="button" class="btn xs icon-only" aria-label="关闭词条编辑" @click="clearEditor">
          <IconSvg name="close" :size="12" />
        </button>
      </header>
      <div v-if="!draft" v-show="editorTab === 'entry'" id="pd-entry-editor" class="p-body pd-scroll">
        <p class="pd-empty muted">从词条列表选一个读音开始编辑。</p>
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
              title="逐字本调，按字间停顿一字一顿朗读"
              @click="playRowAudition(activeDraftRow, 'syllable', currentDialectDraft())"
            >
              <IconSvg :name="isRowAuditioning(activeDraftRow.id, 'syllable') ? 'stop' : 'play'" :size="10" />
              <span>单音节试听</span>
            </button>
            <button
              type="button"
              class="btn xs"
              :class="{ active: isRowAuditioning(activeDraftRow.id, 'flow') }"
              title="启用连读变调、轻声与自然语流节奏连贯读出"
              @click="playRowAudition(activeDraftRow, 'flow', currentDialectDraft())"
            >
              <IconSvg :name="isRowAuditioning(activeDraftRow.id, 'flow') ? 'stop' : 'volume'" :size="10" />
              <span>语流试听</span>
            </button>
            <span class="pd-badge-muted mono" title="当前试听整体语速（可在右侧「试听语速与节奏」精细调节）">
              {{ auditionTiming.speed.toFixed(2) }}×
            </span>
            <button
              type="button"
              class="btn xs primary"
              title="跳转到语音合成页面微调基频趋势、时间比例与声道构型后存回词条"
              @click="editRowInSynthesis(activeDraftRow, currentDialectDraft())"
            >
              <IconSvg name="external-link" :size="10" />
              <span>去语音合成编辑</span>
            </button>
          </div>
          <div v-if="draft.row && rowHasSavedProsody(draft.row)" class="pd-prosody-summary">
            <span class="pd-prosody-flag">已保存试听状态（基频趋势 / 时间比例）</span>
            <button
              v-if="isEditable && !builtinEditing"
              type="button"
              class="btn xs"
              @click="clearDraftSavedProsody(currentDialectDraft())"
            >
              清除已存韵律
            </button>
          </div>
        </div>

        <div v-if="!builtinEditing && !batchMode" class="pd-section">
          <span class="pd-section-title">整词属性</span>
          <label class="pd-field">
            <span>字词</span>
            <input v-model="draft.word" class="inp" required maxlength="160" aria-label="字词" />
          </label>
          <template v-if="book">
            <label class="pd-field">
              <span>语言</span>
              <CustomSelect v-model="draft.language" :options="langOptions" size="sm" aria-label="语言" />
            </label>
            <label v-if="draft.language === 'zh' || draft.language === 'ltc'" class="pd-field">
              <span>{{ draft.language === 'ltc' ? '历史拟音方案' : '普通话转写方案' }}</span>
              <CustomSelect v-model="draft.standard" :options="standardOptions" size="sm" :aria-label="draft.language === 'ltc' ? '历史拟音方案' : '普通话转写方案'" />
            </label>
          </template>
          <label v-if="dialect" class="pd-field">
            <span>调类</span>
            <input v-model="draft.tone" class="inp" placeholder="调类名称、编号或五度调值" aria-label="调类" />
          </label>
          <label class="pd-field">
            <span>备注</span>
            <textarea v-model="draft.note" class="inp" rows="2" maxlength="2000" aria-label="备注" />
          </label>
        </div>

        <div class="pd-section">
          <span class="pd-section-title">音节读音</span>
          <label v-if="draft.mode === 'edit' && (draft.row?.variants?.length ?? 0) > 1" class="pd-field">
            <span>选读音</span>
            <CustomSelect
              :model-value="draft.baseIpa"
              :options="variantOptions"
              size="sm"
              aria-label="选读音"
              @update:model-value="selectVariant(String($event))"
            />
          </label>
          <div v-if="draft.mode === 'edit' && editorUnits.length > 1" class="pd-field">
            <span>选音节（可连续修改后一次保存）</span>
            <div class="pd-unit-pills" role="group" aria-label="选音节">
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
            <span>{{ draft.mode === 'edit' && editorUnits.length > 1 ? `第 ${draft.unit + 1} 音节 IPA` : '国际音标' }}</span>
            <input v-model="draft.ipa" class="inp ipa notranslate" translate="no" required maxlength="512"
              aria-label="新 IPA" autocomplete="off" spellcheck="false" />
          </label>
          <fieldset v-if="draft.mode === 'edit'" class="pd-scope" data-tour="dialect-batch">
            <legend>应用范围</legend>
            <label><input v-model="changeScope" type="radio" value="single" name="pd-scope" /> 仅此词条</label>
            <label><input v-model="changeScope" type="radio" value="batch" name="pd-scope" /> 当前词典的所有同音节</label>
            <template v-if="batchMode">
              <p class="muted">按完整音素序列匹配，保留各条声调和重音。</p>
              <div class="pd-actions">
                <button class="btn xs" type="button" :disabled="scanning" @click="previewBatch">
                  {{ scanning ? `正在匹配 ${scanProgress}%…` : '预览匹配' }}
                </button>
                <button v-if="scanning" class="btn xs" type="button" @click="clearBatch">取消扫描</button>
                <output v-if="matchCount !== undefined" class="mono" aria-live="polite">{{ matchCount }} 处</output>
              </div>
            </template>
          </fieldset>
        </div>

        <p v-if="builtinEditing" class="pd-target muted">写入个人词典「{{ book?.name ?? targetName }}」</p>
        <p v-else-if="source.kind === 'preset'" class="pd-target muted">保存时创建可编辑的方言副本</p>
        <div class="pd-actions">
          <button
            type="submit"
            class="btn xs primary"
            :disabled="batchMode && !matchCount"
            :title="batchMode && !matchCount ? '请先点击「预览匹配」确认范围' : ''"
          >
            {{ batchMode ? '应用同音节修改' : draft.mode === 'copy' ? '保存为新词条' : '保存词条' }}
          </button>
          <button v-if="draft.row && draft.mode === 'edit' && !builtinEditing" type="button" class="btn xs"
            @click="openEntry(draft.row, 'copy')"><IconSvg name="copy" :size="12" />复制词条</button>
          <button v-if="draft.row && draft.mode === 'edit' && isEditable && !builtinEditing" type="button" class="btn xs pd-danger"
            @click="beginDelete('entry')"><IconSvg name="trash" :size="12" />删除词条</button>
          <button v-if="draft.mode !== 'edit'" type="button" class="btn xs" @click="clearEditor">取消</button>
        </div>

        <section v-if="deletion?.type === 'entry'" class="pd-inline pd-delete-confirm" role="alertdialog" aria-label="确认删除词条">
          <strong>删除词条「{{ deletion.label }}」？</strong>
          <div class="pd-actions">
            <button type="button" class="btn xs danger" @click="confirmDelete(currentDialectDraft())">确认删除</button>
            <button type="button" class="btn xs" @click="deletion = undefined">取消</button>
          </div>
        </section>
      </form>
      <div v-show="hasSandhiEditor && editorTab === 'sandhi'" id="pd-sandhi-editor" ref="ruleHost" class="p-body pd-scroll" />
      </template>
    </section>

    <SplitPane class="pd-divider-editor" direction="vertical" percentage :model-value="splitters[2].value" :min="splitters[2].min" :max="splitters[2].max"
      :storage-key="splitters[2].storageKey" title="调整编辑栏与词典工具宽度" @update:model-value="setPosition(2, $event)" />

    <aside class="panel pd-tools" data-tour="dialect-tools" aria-labelledby="pd-tools-title">
      <header class="p-head">
        <h2 id="pd-tools-title">词典工具</h2>
        <div class="pd-head-right">
          <span class="tree-tag">{{ sourceLabel }}</span>
          <ModuleGuideButton data-tour="dialect-guide-btn" module-id="dialect" size="xs" />
        </div>
      </header>
      <div class="p-body pd-scroll pd-tools-body">
        <div class="pd-tool-summary">
          <strong>{{ source.name }}</strong>
          <span v-if="isCurrent" class="pd-current">合成和编曲在用</span>
          <span v-else-if="isDefaultRouteActive" class="pd-current">
            {{ defaultRouteRole === 'ltc' ? '古汉语默认在用' : '全局方言在用' }}
          </span>
          <span :class="prosodyModeBadge.highlight ? 'tree-tag' : 'pd-badge-muted'" :title="prosodyModeBadge.title">
            {{ prosodyModeBadge.label }}
          </span>
        </div>
        <div class="pd-actions pd-tool-actions">
          <button v-if="canSetPersonalActive && !isCurrent" class="btn xs primary" type="button" @click="useSelectedBook">设为当前个人词典</button>
          <button v-if="defaultRouteRole && !isDefaultRouteActive" class="btn xs primary" type="button" @click="setAsDefaultRoute">
            {{ defaultRouteRole === 'ltc' ? '设为默认古汉语词典' : '设为全局方言词典' }}
          </button>
          <button
            v-if="historicalUpgradeKeyword"
            class="btn xs"
            type="button"
            @click="openMcpUpgradeSearch(historicalUpgradeKeyword)"
          >
            使用音典原表升级
          </button>
          <button v-if="book?.sourceMeta?.provider === 'mcpdict' && book.sourceMeta.pinned !== false" class="btn xs" type="button" @click="requestUnpinMcpDialect(book.id)">
            <IconSvg name="pin" :size="11" /> 取消音典固定
          </button>
          <button v-else-if="!isMcpDictHub" class="btn xs" type="button" @click="togglePinSource(source.id)">
            <IconSvg name="pin" :size="11" /> {{ isDictionaryPinned(source.id) ? '取消常用固定' : '固定到常用' }}
          </button>
          <button v-if="book?.customOcRules" class="btn xs" type="button" @click="openRuleModal(true)">编辑声韵规则</button>
          <button v-if="isEditable" class="btn xs" type="button" @click="beginRename">重命名</button>
          <button v-if="!isMcpDictHub" class="btn xs" type="button" @click="copyDictionary(currentDialectDraft())">
            <IconSvg name="copy" :size="12" />复制词典
          </button>
          <button v-if="isEditable && !isPinnedMcpDictBook(book)" class="btn xs pd-danger" type="button"
            :disabled="Boolean(book && isPersonalOverrideBook(book) && personalOverrideBooks.length <= 1)" @click="beginDelete('dictionary')">
            <IconSvg name="trash" :size="12" />删除词典
          </button>
        </div>

        <section v-if="isMcpDictHub && mcpSourceMode === 'remote'" class="pd-inline pd-tips" aria-label="汉字音典官方仓库状态">
          <strong>当前来源：osfans/MCPDict 官方仓库</strong>
          <p class="muted">
            {{ mcpRemoteReady ? `已索引 ${mcpRemoteTotal} 点 · 镜像：${mcpRemoteMirror}` : '尚未加载官方仓库索引' }}
            <span v-if="mcpRemoteFetchedAt"> · 同步于 {{ formatMcpFetchedTime(mcpRemoteFetchedAt) }}</span>
          </p>
          <div class="pd-actions">
            <button type="button" class="btn xs" :disabled="mcpRemoteLoading || mcpBusy" @click="refreshRemoteMcpIndex">
              {{ mcpRemoteLoading ? '正在同步…' : '刷新目录' }}
            </button>
            <button v-if="!isStaticWeb" type="button" class="btn xs" @click="setMcpSourceMode('local')">切到本地 APK 挂载</button>
            <a class="btn xs pd-ext-link" :href="MCPDICT_REPO_URL" target="_blank" rel="noopener noreferrer">官方仓库主页</a>
            <a class="btn xs pd-ext-link" :href="MCPDICT_RELEASES_URL" target="_blank" rel="noopener noreferrer">官方发布页</a>
          </div>
        </section>

        <section v-else-if="isMcpDictHub && !isStaticWeb && mcpStatus.mounted" class="pd-inline pd-tips" aria-label="本地音典挂载控制">
          <strong>当前挂载状态{{ mcpStatus.sourceKind ? `（${mcpStatus.sourceKind.toUpperCase()}）` : '' }}</strong>
          <p class="mono">{{ mcpStatus.sourcePath }}</p>
          <p class="muted">共索引 {{ mcpStatus.dialectCount }} 个方言/历史音点</p>
          <div class="pd-actions">
            <button type="button" class="btn xs" :disabled="mcpBusy || mcpScanningDownloads" @click="pickAndMountMcpDict">更换文件</button>
            <button type="button" class="btn xs" :disabled="mcpBusy || mcpScanningDownloads" @click="scanAndMountMcpDictDownloads()">
              {{ mcpScanningDownloads ? '正在扫描…' : '扫描下载目录' }}
            </button>
            <a class="btn xs pd-ext-link" :href="MCPDICT_RELEASES_URL" target="_blank" rel="noopener noreferrer">官方发布页</a>
            <button type="button" class="btn xs" :disabled="mcpBusy" @click="unmountMcpDictAction(false)">卸载</button>
            <button type="button" class="btn xs pd-danger" :disabled="mcpBusy" @click="unmountMcpDictAction(true)">卸载并删缓存</button>
          </div>
          <div v-if="mcpDownloadCandidates.length" class="pd-inline pd-mcp-candidates">
            <strong>在「{{ mcpLastDownloadsDir || '下载' }}」发现 {{ mcpDownloadCandidates.length }} 个有效文件：</strong>
            <div v-for="cand in mcpDownloadCandidates" :key="cand.path" class="pd-alias-head" :title="cand.path">
              <span class="mono">{{ formatMcpCandidateSubpath(cand.path) }}（{{ cand.kind.toUpperCase() }} · {{ formatFileSizeMb(cand.sizeBytes) }}）</span>
              <button type="button" class="btn xs primary" :disabled="mcpBusy" @click="mountMcpDictCandidatePath(cand.path)">
                切换挂载
              </button>
            </div>
          </div>
        </section>

        <section v-if="mcpUnpinPrompt && !isMcpDictHub" class="pd-inline pd-delete-confirm" role="alertdialog" aria-label="取消固定已修改词典确认">
          <strong>「{{ mcpUnpinPrompt.name }}」包含您手动修订过的词条</strong>
          <div class="pd-actions">
            <button type="button" class="btn xs danger" @click="confirmUnpinMcpDialect('delete')">连同改音删除</button>
            <button type="button" class="btn xs primary" @click="confirmUnpinMcpDialect('keep-personal')">保留为个人词典</button>
            <button type="button" class="btn xs" @click="mcpUnpinPrompt = null">取消</button>
          </div>
        </section>
        <section class="pd-inline pd-timing-box" aria-label="试听语速与节奏">
          <div class="pd-alias-head">
            <strong>试听语速与节奏</strong>
            <button
              type="button"
              class="btn xs"
              :disabled="isDefaultAuditionTiming"
              @click="resetAuditionTiming"
            >
              重置
            </button>
          </div>
          <CompactSlider
            v-model="auditionTiming.speed"
            label="整体语速"
            :min="0.4"
            :max="2"
            :step="0.05"
            :decimals="2"
            unit="×"
            :default-value="1"
          />
          <div class="pd-actions pd-timing-presets" role="group" aria-label="常用语速档位">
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
            <summary class="pd-timing-toggle">精细时长基准（单音本调 vs 语流连读）</summary>
            <div class="pd-timing-sliders">
              <CompactSlider
                v-model="auditionTiming.citationSyllableMs"
                label="单音字长"
                :min="200"
                :max="700"
                :step="10"
                :decimals="0"
                unit="ms"
                :default-value="380"
              />
              <CompactSlider
                v-model="auditionTiming.citationGapMs"
                label="单音停顿"
                :min="80"
                :max="600"
                :step="10"
                :decimals="0"
                unit="ms"
                :default-value="260"
              />
              <CompactSlider
                v-model="auditionTiming.flowSyllableMs"
                label="语流字长"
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
            生效：单音 {{ effectiveAuditionPreview.citationMs }} ms · 停顿 {{ effectiveAuditionPreview.gapMs }} ms · 语流 {{ effectiveAuditionPreview.flowMs }} ms
          </p>
        </section>
        <form v-if="nameDialog?.kind === 'rename'" class="pd-inline pd-form" @submit.prevent="submitName(currentDialectDraft())">
          <label class="pd-field">
            <span>重命名词典</span>
            <input v-model="nameDialog.value" class="inp" aria-label="词典名称" required maxlength="80" />
          </label>
          <div class="pd-actions">
            <button type="submit" class="btn xs primary">确认</button>
            <button type="button" class="btn xs" @click="nameDialog = undefined">取消</button>
          </div>
        </form>
        <section v-if="deletion?.type === 'dictionary'" class="pd-inline pd-delete-confirm" role="alertdialog" aria-label="确认删除词典">
          <strong>删除「{{ deletion.label }}」？</strong>
          <p class="muted">词典及其中的词条将从本机移除。</p>
          <div class="pd-actions">
            <button type="button" class="btn xs danger" @click="confirmDelete(currentDialectDraft())">确认删除</button>
            <button type="button" class="btn xs" @click="deletion = undefined">取消</button>
          </div>
        </section>
        <div v-if="selectedHistoricalMeta" class="pd-inline pd-tips" role="note" aria-label="历史汉语拟音说明">
          <strong>{{ selectedHistoricalMeta.shortLabel }} · 历史汉语拟音</strong>
          <p>{{ selectedHistoricalMeta.description }}</p>
        </div>

        <div v-if="selectedSiniticMeta" class="pd-inline pd-tips" role="note" aria-label="内置方言词典说明">
          <strong>{{ selectedSiniticMeta.tier === 1 ? '第一梯队' : '第二梯队' }} · {{ selectedSiniticMeta.license }}</strong>
          <p>{{ selectedSiniticMeta.description }}</p>
          <p class="muted">{{ selectedSiniticMeta.phonologyNote }}</p>
        </div>

        <div v-if="selectedSiniticMeta?.catalogOnly || isMcpDictHub" class="pd-inline pd-tips" role="note" aria-label="对比库使用边界">
          <strong>{{ isMcpDictHub ? '仅浏览与单条试听（固定后开放全库调用）' : '仅浏览与单条试听' }}</strong>
          <p v-if="isMcpDictHub">未固定的音典条目仅用于在本页查字对比与单条试听；点击「固定为本地词典」后即可在语音合成与编曲页使用【…】标签调用。</p>
          <p v-else>「{{ selectedSiniticMeta?.name }}」定位为多方言对比研究沙盒，支持在本页检索、试听或单条发送至语音合成，不开放【…】整句自动调用。</p>
        </div>

        <section v-else class="pd-inline pd-alias-box" data-tour="dialect-call-aliases" aria-label="输入栏调用方式">
          <div class="pd-alias-head">
            <strong>输入栏调用方式</strong>
            <span class="muted">用【…】在语音合成页显式指定本词典</span>
            <button
              v-if="hasDefaultDirectAliases"
              type="button"
              class="btn xs"
              title="恢复该词典的默认【…】调用标签"
              @click="restoreDictionaryAliases"
            >
              恢复默认
            </button>
          </div>
          <div class="pd-alias-chips">
            <span v-for="alias in directCallAliases" :key="'custom:' + alias" class="pd-alias-chip">
              <span>【{{ alias }}】</span>
              <button
                type="button"
                class="btn xs icon-only pd-alias-del"
                :aria-label="`移除调用方式【${alias}】`"
                :title="`移除调用方式【${alias}】`"
                @click="deleteCallAlias(alias)"
              >
                <IconSvg name="close" :size="10" />
              </button>
            </span>
            <span v-if="!directCallAliases.length && !routedLanguages.length" class="muted">
              暂未绑定专属调用标签，可在下方添加（如输入「粤语」即可用【粤语】调用）
            </span>
          </div>
          <div v-for="item in routedLanguages" :key="'lang:' + item.lang" class="pd-alias-lang-row">
            <div class="pd-alias-lang-head">
              <span class="muted">当前作为「{{ ROUTED_LANGUAGE_LABELS[item.lang] }}」默认词典</span>
              <button
                type="button"
                class="btn xs"
                title="恢复该语言的默认调用标签"
                @click="restoreLanguageAliases(item.lang)"
              >
                恢复默认
              </button>
            </div>
            <div class="pd-alias-chips">
              <span v-for="alias in item.aliases" :key="`${item.lang}:${alias}`" class="pd-alias-chip pd-alias-chip-default">
                <span>【{{ alias }}】</span>
                <button
                  type="button"
                  class="btn xs icon-only pd-alias-del"
                  :aria-label="`移除默认调用方式【${alias}】`"
                  :title="`移除默认调用方式【${alias}】`"
                  @click="removeLanguageAlias(item.lang, alias)"
                >
                  <IconSvg name="close" :size="10" />
                </button>
              </span>
            </div>
          </div>
          <form class="pd-alias-form" @submit.prevent="submitCallAlias">
            <input
              v-model="callAliasInput"
              type="text"
              class="inp"
              maxlength="28"
              placeholder="输入调用文字，如 粤语 / 潮汕 / 个人普通话"
              aria-label="新增调用方式文字"
            />
            <button type="submit" class="btn xs primary" :disabled="!callAliasInput.trim()">
              添加【…】
            </button>
          </form>
          <p v-if="callAliasConflict" class="pd-alias-conflict">
            「【{{ callAliasInput.trim().replace(/^【|】$/gu, '') }}】」当前指向「{{ callAliasConflict.label }}」，点击添加后将改绑到本词典。
          </p>
          <p class="pd-prosody-hint">
            <template v-if="source.kind === 'cantonese' || source.kind === 'dialect' || source.kind === 'preset' || source.kind === 'sinitic' || source.kind === 'historical' || book?.baseDictionaryId === 'external:sinitic' || book?.baseDictionaryId === 'external:mcpdict' || book?.baseDictionaryId === 'external:ltc'">
              提示：本词典不在 Text2Prosody-Lite 训练集内，调用后严格按词典声调、调型曲线与连读变调规则合成（未收录字不回退普通话）。
            </template>
            <template v-else>
              提示：训练语种仅修改局部音标时保留神经韵律；若条目已存试听韵律或含显式标调 [IPA]，则优先按规则或已存曲线合成。
            </template>
          </p>
        </section>

        <template v-if="dialect">
          <p v-if="source.kind === 'dialect'" class="pd-target muted">可在语音合成和编曲的词典菜单选用。</p>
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

        <section class="pd-inline pd-citation-box" role="note" aria-label="词典来源与文献引用">
          <div class="pd-alias-head">
            <strong>来源与文献引用</strong>
            <span class="pd-badge-muted">{{ selectedCitations.licenseBadge }}</span>
          </div>
          <p>{{ selectedCitations.summary }}</p>
          <p v-if="selectedCitations.originNote" class="muted">{{ selectedCitations.originNote }}</p>
          <div v-for="cItem in selectedCitations.items" :key="cItem.id" class="pd-citation-item">
            <div class="pd-citation-head">
              <strong>{{ cItem.title }}</strong>
              <small v-if="cItem.license" class="muted">{{ cItem.license }}</small>
            </div>
            <small v-if="cItem.authors" class="muted">作者 / 来源：{{ cItem.authors }}</small>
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
            <strong>个人读音</strong>
            <p>选择词条后直接编辑 IPA。副本继承内置词条，保存的修改可在「个人词条」查看。</p>
            <p>在语音合成或编曲的词典菜单启用个人词典优先，即可使用这些读音。</p>
          </template>
          <template v-else-if="book && !isPersonalOverrideBook(book)">
            <strong>独立外挂 / 规则词典</strong>
            <p>本词典作为独立古汉语、方言或音典分表使用，不混入普通话/英语默认个人词典改音簿。</p>
            <p>可在上方设成默认古汉语/全局方言，用【…】标签调用，或在编曲轨词典菜单直接选用。</p>
          </template>
          <template v-else>
            <strong>读音同步</strong>
            <p>语音合成与编曲共用当前个人词典。两页保存的读音也会出现在这里。</p>
            <p>可用 JSON 在不同浏览器间导入和导出整本词典。</p>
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
            <h2 id="pd-import-modal-title">导入词典或词表</h2>
            <button type="button" class="btn xs icon-only" aria-label="关闭导入弹窗" @click="closeImportModal">
              <IconSvg name="close" :size="12" />
            </button>
          </header>
          <div class="p-body pd-import-body">
            <div class="seg" role="tablist" aria-label="导入方式">
              <button type="button" class="btn xs" :class="{ active: importTab === 'file' }" @click="importTab = 'file'">文件 / 拖入</button>
              <button type="button" class="btn xs" :class="{ active: importTab === 'paste' }" @click="importTab = 'paste'">粘贴表格 / 片段</button>
              <button type="button" class="btn xs" :class="{ active: importTab === 'url' }" @click="importTab = 'url'">HTTPS 公开链接</button>
              <button type="button" class="btn xs" :class="{ active: importTab === 'mcpdict' }" @click="importTab = 'mcpdict'">汉字音典</button>
            </div>

            <input ref="importFileInput" type="file" accept=".json,.csv,.tsv,.txt,.xlsx,.yaml,.yml,.zip" aria-label="导入词典文件"
              hidden @change="openImport" />

            <template v-if="importTab === 'mcpdict'">
              <div class="pd-inline pd-tips">
                <strong>汉字音典（osfans/MCPDict · 仓库按点拉取 + 本地 APK 挂载）</strong>
                <p>{{ MCPDICT_BYOD_NOTICE }}</p>
                <p>在「汉字音典 (MCPDict)」面板中，网页端与桌面端均可直接浏览官方仓库目录并按需下载单个方言/古音点；桌面端还支持扫描、拖入或选择本地 <code>MCPDict.APK</code> / <code>mcpdict.db</code> 离线查遍全部 3,500+ 语言点。</p>
                <div class="pd-actions">
                  <button type="button" class="btn xs primary" @click="jumpToMcpDictHub">
                    <IconSvg name="dialect" :size="12" /> 前往汉字音典面板
                  </button>
                  <a class="btn xs pd-ext-link" :href="MCPDICT_RELEASES_URL" target="_blank" rel="noopener noreferrer">
                    <IconSvg name="external-link" :size="12" /> 前往官方发布页下载 APK
                  </a>
                  <button type="button" class="btn xs" @click="importTab = 'file'">
                    <IconSvg name="upload" :size="12" /> 改用单方言 TSV / XLSX 导入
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
                <p class="muted">将文件拖入此处，或点击下方选择文件：支持 CSV、TSV、TXT、XLSX（含白一平–沙加尔 2014 与汉字音典单方言表 TSV / XLSX）、Rime（.dict.yaml，含蜀拼/汉腔/邵东/大埔/兴化等方言记法纯规则本地转换）、CLDF（.zip）及 VoxFigura 导出 JSON。</p>
                <div class="pd-actions">
                  <button ref="importPicker" class="btn xs" :class="{ primary: !tableImport }" type="button" :disabled="importBusy"
                    @click="importFileInput?.click()">
                    <IconSvg name="upload" :size="12" /> {{ importBusy ? '正在解析…' : tableImport ? '更换文件' : '选择文件' }}
                  </button>
                  <button class="btn xs" type="button" @click="downloadImportExample">
                    <IconSvg name="download" :size="12" /> 下载 CSV 示例
                  </button>
                </div>
              </div>
            </template>

            <template v-else-if="importTab === 'paste'">
              <div class="pd-form">
                <p class="muted">可直接从 Excel、个人整理表格、论文笔记或 Rime 码表复制后粘贴于此（支持制表符、逗号分列，或「關 *kˤro[n] 雎 *tsʰa」散列片段）。</p>
                <textarea
                  v-model="pasteDraft"
                  class="inp mono"
                  rows="5"
                  spellcheck="false"
                  aria-label="粘贴词表内容"
                  placeholder="示例：&#10;關	*kˤro[n]	barrier&#10;或：關(*kˤro[n]) 雎(*tsʰa)"
                />
                <div class="pd-actions">
                  <button type="button" class="btn xs primary" :disabled="importBusy || !pasteDraft.trim()" @click="submitPasteImport">
                    {{ importBusy ? '正在解析…' : '解析粘贴内容' }}
                  </button>
                </div>
              </div>
            </template>

            <template v-else>
              <div class="pd-form">
                <p class="muted">浏览器将直接对目标链接发起匿名 HTTPS 请求（不经 VoxFigura 服务器转发，不携带凭据，不留存日志）；目标站点须允许跨域 CORS，否则请下载文件后拖入导入。</p>
                <div class="pd-alias-form">
                  <input
                    v-model="urlDraft"
                    type="url"
                    class="inp"
                    aria-label="公开 HTTPS 词表链接"
                    placeholder="输入公开 https:// 原始数据链接（.csv / .tsv / .xlsx / .dict.yaml / .zip）"
                  />
                  <button type="button" class="btn xs primary" :disabled="importBusy || !urlDraft.trim()" @click="submitUrlImport">
                    {{ importBusy ? '拉取中…' : '匿名直连拉取' }}
                  </button>
                </div>
              </div>
            </template>

            <div class="pd-inline pd-tips" role="note">
              <strong>外部词表与版权声明（BYOD · 零内置）</strong>
              <p>{{ HISTORICAL_BYOD_NOTICE }}</p>
              <p>{{ DIALECT_BYOD_NOTICE }}</p>
              <p v-if="importTab === 'mcpdict' || (tableImport?.mode === 'dialect-byod' && tableImport.dialectPreset === 'mcpdict-single-table')">{{ MCPDICT_BYOD_NOTICE }}</p>
              <p>白一平–沙加尔官方发布页参考：<a :href="BAXTER_SAGART_OFFICIAL_URL" target="_blank" rel="noopener noreferrer">{{ BAXTER_SAGART_OFFICIAL_URL }}</a></p>
            </div>

            <p v-if="importError" class="pd-danger" role="alert">{{ importError }}</p>
            <form v-if="tableImport" class="pd-form" @submit.prevent="submitImportAndClose">
              <div class="seg" role="tablist" aria-label="解析模式">
                <button
                  type="button"
                  class="btn xs"
                  :class="{ active: tableImport.mode === 'dialect-byod' }"
                  @click="void switchTableImportMode('dialect-byod')"
                >
                  方言 Rime / 词表（BYOD）
                </button>
                <button
                  type="button"
                  class="btn xs"
                  :class="{ active: tableImport.mode === 'historical' }"
                  @click="void switchTableImportMode('historical')"
                >
                  上古拟音转换
                </button>
                <button
                  type="button"
                  class="btn xs"
                  :class="{ active: !tableImport.mode || tableImport.mode === 'table' }"
                  @click="void switchTableImportMode('table')"
                >
                  标准 IPA 表
                </button>
              </div>

              <template v-if="tableImport.mode === 'dialect-byod'">
                <div class="pd-import-grid">
                  <label class="pd-field">
                    <span>方言记法转换预设</span>
                    <CustomSelect
                      :model-value="tableImport.dialectPreset"
                      :options="DIALECT_BYOD_PRESETS"
                      size="sm"
                      aria-label="方言记法转换预设"
                      @update:model-value="tableImport.dialectPreset = $event as typeof tableImport.dialectPreset; void reparseDialectByodImport()"
                    />
                  </label>
                </div>
                <label class="pd-checkbox">
                  <input v-model="tableImport.expandTradVariants" type="checkbox" @change="void reparseDialectByodImport()" />
                  自动按 OpenCC 简繁对照扩展检索键（不覆盖原词条，保留版权注释）
                </label>

                <div v-if="tableImport.dialectParsed" class="pd-inline pd-tips">
                  <strong>已识别为第三方方言词表 · 纯规则本地转换（零内置数据）</strong>
                  <p>
                    扫描 {{ tableImport.dialectParsed.rowsScanned }} 行 ·
                    成功转换 {{ tableImport.dialectParsed.entries.length }} 个词条（{{ tableImport.dialectParsed.validReadings }} 条有效 IPA{{ tableImport.dialectParsed.expandedVariantChars ? ` · 含简繁扩展 ${tableImport.dialectParsed.expandedVariantChars} 字` : '' }}）·
                    跳过 {{ tableImport.dialectParsed.skippedRows }} 行
                  </p>
                </div>

                <div v-if="tableImport.dialectParsed?.unknownSymbols.length" class="pd-inline">
                  <div class="pd-alias-head">
                    <strong>未识别音节/符号替换表（填写对应记法或 IPA 即时重算）</strong>
                    <button type="button" class="btn xs" @click="saveDialectByodSymbolPatches">保存替换模板</button>
                  </div>
                  <table class="mini-tbl">
                    <thead>
                      <tr>
                        <th>原片段</th>
                        <th>次数 / 示例</th>
                        <th>替换为</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="stat in tableImport.dialectParsed.unknownSymbols" :key="stat.symbol">
                        <td class="mono">{{ stat.symbol }}</td>
                        <td class="muted">{{ stat.count }} 次 · {{ stat.sampleRaw }}</td>
                        <td>
                          <input
                            v-model="tableImport.symbolPatches[stat.symbol]"
                            class="inp ipa notranslate"
                            translate="no"
                            maxlength="24"
                            placeholder="如 tsi1 或 tsɿ˥˥"
                            @change="void reparseDialectByodImport()"
                          />
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div v-if="tableImport.dialectParsed?.previewRows.length" class="pd-import-preview">
                  <span class="muted">转换预览（前 {{ tableImport.dialectParsed.previewRows.length }} 条）</span>
                  <table class="mini-tbl">
                    <thead>
                      <tr>
                        <th>词条</th>
                        <th>原始拼写</th>
                        <th>转换 IPA</th>
                        <th>备注</th>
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
                    <span>记法转换预设</span>
                    <CustomSelect
                      :model-value="tableImport.preset"
                      :options="HISTORICAL_NOTATION_PRESETS"
                      size="sm"
                      aria-label="记法转换预设"
                      @update:model-value="tableImport.preset = $event as typeof tableImport.preset; void reparseHistoricalImport()"
                    />
                  </label>
                  <label v-if="tableImport.languages.length > 1" class="pd-field">
                    <span>CLDF 语种筛选</span>
                    <CustomSelect
                      :model-value="tableImport.selectedLanguageId"
                      :options="cldfLangOptions"
                      size="sm"
                      aria-label="CLDF 语种筛选"
                      @update:model-value="tableImport.selectedLanguageId = String($event); void reparseHistoricalImport()"
                    />
                  </label>
                </div>
                <label class="pd-checkbox">
                  <input v-model="tableImport.expandTradVariants" type="checkbox" @change="void reparseHistoricalImport()" />
                  自动按《广韵》简繁异体关系扩展检索键（如 關→关、發/髮→发合并多音，保留版权声明）
                </label>

                <div v-if="tableImport.historicalParsed" class="pd-inline pd-tips">
                  <strong>已识别为上古汉语词表 · 将建立本地个人词典（历史汉语）</strong>
                  <p>
                    扫描 {{ tableImport.historicalParsed.rowsScanned }} 行 ·
                    成功转换 {{ tableImport.historicalParsed.entries.length }} 个词条（{{ tableImport.historicalParsed.validReadings }} 条有效 IPA{{ tableImport.historicalParsed.expandedVariantChars ? ` · 含繁简扩展 ${tableImport.historicalParsed.expandedVariantChars} 字` : '' }}）·
                    跳过 {{ tableImport.historicalParsed.skippedRows }} 行
                  </p>
                </div>

                <div v-if="tableImport.historicalParsed?.unknownSymbols.length" class="pd-inline">
                  <div class="pd-alias-head">
                    <strong>未识别符号交互替换表（填写对应 IPA 即时重算）</strong>
                    <button type="button" class="btn xs" @click="saveHistoricalSymbolPatches">保存替换模板</button>
                  </div>
                  <table class="mini-tbl">
                    <thead>
                      <tr>
                        <th>原符号</th>
                        <th>次数 / 示例</th>
                        <th>替换为 IPA</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="stat in tableImport.historicalParsed.unknownSymbols" :key="stat.symbol">
                        <td class="mono">{{ stat.symbol }}</td>
                        <td class="muted">{{ stat.count }} 次 · {{ stat.sampleRaw }}</td>
                        <td>
                          <input
                            v-model="tableImport.symbolPatches[stat.symbol]"
                            class="inp ipa notranslate"
                            translate="no"
                            maxlength="12"
                            placeholder="如 r / æː"
                            @change="void reparseHistoricalImport()"
                          />
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div v-if="tableImport.historicalParsed?.previewRows.length" class="pd-import-preview">
                  <span class="muted">转换预览（前 {{ tableImport.historicalParsed.previewRows.length }} 条）</span>
                  <table class="mini-tbl">
                    <thead>
                      <tr>
                        <th>字头</th>
                        <th>原始记法</th>
                        <th>转换 IPA</th>
                        <th>备注</th>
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
                    <span>新词典类型</span>
                    <CustomSelect v-model="tableImport.kind" :options="importKindOptions" size="sm" aria-label="新词典类型" />
                  </label>
                  <label v-for="(label, i) in importColumnLabels" :key="label" class="pd-field">
                    <span>{{ label }}列</span>
                    <CustomSelect
                      :model-value="tableImport.columns[i]"
                      :options="importColumnOptions(i)"
                      size="sm"
                      :aria-label="label + '列'"
                      @update:model-value="tableImport.columns[i] = Number($event)"
                    />
                  </label>
                </div>
                <p v-if="tableImport.kind === 'dialect' && tableImport.profile" class="muted">
                  沿用「{{ tableImport.profile.name }}」的调型和变调规则。
                </p>
                <label class="pd-checkbox"><input v-model="tableImport.header" type="checkbox" /> 首行为表头（共 {{ tableImport.rows.length }} 行）</label>
                <div v-if="importPreviewRows.length" class="pd-import-preview">
                  <span class="muted">数据预览（前 {{ importPreviewRows.length }} 条）</span>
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
                <button type="submit" class="btn xs primary">导入为新词典</button>
                <button type="button" class="btn xs" @click="closeImportModal">取消</button>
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
