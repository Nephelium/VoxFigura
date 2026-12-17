<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, watch } from 'vue';
import { currentLocale, t } from '@/i18n';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import {
  buildSingleCellIpaHtml,
  findSourceSounds,
  isDirectMarkIpa,
  renderReaderMarks,
  stripBracketsAndNormalizeIpa,
  type CustomIpaMark,
  type ExploreDocument,
  type ExploreTableSheet,
} from './explore-content';
import { renderMathInContainer } from './explore-math';
import {
  buildCuratedExploreDocuments,
  CURATED_NARROW_IPA_DEMO_ID,
  CURATED_TOUR_FRENCH_IPA,
  CURATED_TOUR_VOQS_IPA,
  CURATED_WORLD_LANGUAGES_DEMO_ID,
} from './curated-showcase';
import {
  detectCandidateIpaColumns,
  importExploreFile,
  parsePlainOrHtmlDocument,
} from './document-importers';
import {
  fetchMediaWikiDocument,
  fetchPublicReadableUrl,
  openExternalUrlSafe,
  searchLocalPhonetics,
  searchMediaWiki,
  type ExploreSearchHit,
  type ExploreSearchSource,
} from './wiki-search';

const props = defineProps<{
  slotAIpa?: string;
  slotBIpa?: string;
}>();

const emit = defineEmits<{
  'select-ipa': [payload: { ipa: string; label: string; forceReader?: boolean }];
  'pin-ab': [payload: { side: 'A' | 'B'; ipa: string; label: string }];
  'first-ipa-change': [payload: { ipa: string; label: string } | null];
}>();

const curatedCustomMarks = ref<Record<string, CustomIpaMark[]>>({});
const curatedDocs = computed<ExploreDocument[]>(() => {
  void currentLocale.value;
  return buildCuratedExploreDocuments().map((doc) => ({
    ...doc,
    customMarks: curatedCustomMarks.value[doc.id] ?? [],
  }));
});
const userDocs = shallowRef<ExploreDocument[]>([]);
const activeDocId = ref<string>(CURATED_NARROW_IPA_DEMO_ID);

const allDocs = computed<ExploreDocument[]>(() => [...curatedDocs.value, ...userDocs.value]);
const activeDoc = computed<ExploreDocument>(
  () => allDocs.value.find((d) => d.id === activeDocId.value) ?? curatedDocs.value[0],
);

// Search / URL state
const INITIAL_HIT_LIMIT = 5;
const searchSource = ref<ExploreSearchSource>('en.wiktionary.org');
const queryInput = ref('');
const searching = ref(false);
const searchHits = shallowRef<ExploreSearchHit[]>([]);
const showAllHits = ref(false);
const searchNotice = ref('');
const corsFallbackUrl = ref('');
const searchOpen = ref(false);

const visibleSearchHits = computed(() =>
  showAllHits.value ? searchHits.value : searchHits.value.slice(0, INITIAL_HIT_LIMIT),
);

const isWiktionaryDoc = computed(
  () =>
    activeDoc.value.source === 'wiki' &&
    (activeDoc.value.url?.includes('wiktionary.org') ||
      activeDoc.value.sourceLabel === t('explore.wiki.wiktionaryLabel')),
);

const sourceOptions = computed<SelectOption[]>(() => [
  { value: 'en.wiktionary.org', label: t('explore.reader.sourceEnWikt') },
  { value: 'zh.wiktionary.org', label: t('explore.reader.sourceZhWikt') },
  { value: 'local', label: t('explore.reader.sourceLocal') },
  { value: 'zh.wikipedia.org', label: t('explore.reader.sourceZhWiki') },
  { value: 'en.wikipedia.org', label: t('explore.reader.sourceEnWiki') },
  { value: 'url', label: t('explore.reader.sourceUrl') },
]);

// File import / drag-drop / paste state
const fileInputRef = ref<HTMLInputElement | null>(null);
const dragOver = ref(false);
const importingLabel = ref('');
const importError = ref('');
const pasteModalOpen = ref(false);
const pasteTitle = ref('');
const pasteBody = ref('');

// Reader filters
const inDocSearch = ref('');
const onlyIpaBlocks = ref(false);
const pdfPageNum = ref(1);
const activeSheetIndex = ref(0);
const tablePageIndex = ref(0);
const activeIpaCols = ref<Set<number>>(new Set());

const PAGE_SIZE = 100;

// DOM refs for selection & rendering
const readerBodyRef = ref<HTMLElement | null>(null);
const readerScrollRef = ref<HTMLElement | null>(null);
const floatingSel = ref<{
  text: string;
  ipa: string;
  occurrence: number;
  x: number;
  y: number;
  canPersistInArticle: boolean;
} | null>(null);
const markUndoStack = ref<Array<{ docId: string; markId: string }>>([]);

const contextMenu = ref<{
  x: number;
  y: number;
  ipa: string;
  label: string;
  markId?: string;
} | null>(null);

function findFirstDocumentIpa(doc: ExploreDocument): { ipa: string; label: string } | null {
  const sheet = doc.sheets?.[0];
  if (sheet && sheet.ipaColumnIndices.length > 0) {
    const colIdx = sheet.ipaColumnIndices[0];
    for (const row of sheet.rows) {
      const cell = (row[colIdx] ?? '').trim();
      if (cell && isDirectMarkIpa(cell)) {
        return { ipa: stripBracketsAndNormalizeIpa(cell), label: cell };
      }
    }
  }
  const first = findSourceSounds(doc.plainText)[0];
  return first ? { ipa: first.ipa, label: first.text } : null;
}

watch(
  () => activeDoc.value.id,
  () => {
    const doc = activeDoc.value;
    inDocSearch.value = '';
    pdfPageNum.value = 1;
    activeSheetIndex.value = 0;
    tablePageIndex.value = 0;
    floatingSel.value = null;
    contextMenu.value = null;
    const sheet = doc.sheets?.[0];
    activeIpaCols.value = new Set(sheet?.ipaColumnIndices ?? []);
    emit('first-ipa-change', findFirstDocumentIpa(doc));
  },
  { immediate: true },
);

watch(activeSheetIndex, (idx) => {
  tablePageIndex.value = 0;
  const sheet = activeDoc.value.sheets?.[idx];
  activeIpaCols.value = new Set(sheet?.ipaColumnIndices ?? []);
});

const activeSheet = computed<ExploreTableSheet | null>(
  () => activeDoc.value.sheets?.[activeSheetIndex.value] ?? null,
);

const candidateIpaCols = computed<Set<number>>(() => {
  const sheet = activeSheet.value;
  if (!sheet) return new Set();
  return new Set([
    ...detectCandidateIpaColumns(sheet.headers, sheet.rows, sheet.ipaColumnIndices),
    ...activeIpaCols.value,
  ]);
});

const filteredTableRows = computed(() => {
  const sheet = activeSheet.value;
  if (!sheet) return [];
  const q = inDocSearch.value.trim().toLowerCase();
  return sheet.rows.filter((row) => {
    if (q && !row.some((c) => c.toLowerCase().includes(q))) return false;
    if (onlyIpaBlocks.value) {
      const hasIpaInActiveCol = [...activeIpaCols.value].some((colIdx) => isDirectMarkIpa(row[colIdx] ?? ''));
      const hasBracketed = row.some((c) => /[\[［\/][^\]］\/\r\n]+[\]］\/]/u.test(c));
      if (!hasIpaInActiveCol && !hasBracketed) return false;
    }
    return true;
  });
});

const totalTablePages = computed(() => Math.max(1, Math.ceil(filteredTableRows.value.length / PAGE_SIZE)));
watch(totalTablePages, (pages) => {
  if (tablePageIndex.value >= pages) {
    tablePageIndex.value = Math.max(0, pages - 1);
  }
});
const pagedTableRows = computed(() => {
  const start = Math.min(tablePageIndex.value, totalTablePages.value - 1) * PAGE_SIZE;
  return filteredTableRows.value.slice(start, start + PAGE_SIZE);
});

const visiblePdfPages = computed(() => {
  const meta = activeDoc.value.pdfMeta;
  if (!meta) return [];
  const q = inDocSearch.value.trim().toLowerCase();
  return meta.pages.filter((p) => {
    if (onlyIpaBlocks.value && p.ipaCount === 0) return false;
    if (q && !p.plainText.toLowerCase().includes(q)) return false;
    return true;
  });
});

const activePdfPageBlock = computed(() => {
  const pages = visiblePdfPages.value;
  if (!pages.length) return null;
  return pages.find((p) => p.pageNumber === pdfPageNum.value) ?? pages[0];
});

const renderedHtml = computed(() => {
  void currentLocale.value;
  const doc = activeDoc.value;
  const pageBlock = doc.format === 'pdf' ? activePdfPageBlock.value : null;
  const baseHtml = doc.format === 'pdf'
    ? pageBlock?.html ?? `<p class="muted">${t('explore.reader.pdfNoMatchingPage')}</p>`
    : doc.html;
  return renderReaderMarks(baseHtml, doc.customMarks, {
    slotA: props.slotAIpa,
    slotB: props.slotBIpa,
    pageNumber: pageBlock?.pageNumber,
    searchQuery: inDocSearch.value,
    filterNonMatchingBlocks: doc.format !== 'pdf',
  });
});

watch(
  renderedHtml,
  async () => {
    await nextTick();
    if (readerBodyRef.value) {
      await renderMathInContainer(readerBodyRef.value);
    }
  },
  { immediate: true },
);

function toggleColumnIpa(colIdx: number): void {
  const next = new Set(activeIpaCols.value);
  if (next.has(colIdx)) next.delete(colIdx);
  else next.add(colIdx);
  activeIpaCols.value = next;
}

function addAndActivateUserDoc(doc: ExploreDocument): void {
  userDocs.value = [...userDocs.value.filter((d) => d.id !== doc.id), doc];
  activeDocId.value = doc.id;
  searchOpen.value = false;
  importError.value = '';
  corsFallbackUrl.value = '';
}

function closeUserDoc(id: string): void {
  userDocs.value = userDocs.value.filter((d) => d.id !== id);
  if (activeDocId.value === id) {
    activeDocId.value = curatedDocs.value[0].id;
  }
}

let searchAbort: AbortController | null = null;
let searchSeq = 0;

async function runSearchOrOpen(): Promise<void> {
  const raw = queryInput.value.trim();
  searchAbort?.abort();
  const controller = new AbortController();
  searchAbort = controller;
  const seq = ++searchSeq;
  importError.value = '';
  corsFallbackUrl.value = '';
  searchNotice.value = '';
  showAllHits.value = false;

  // Auto-detect https:// URLs regardless of selected source
  if (/^https?:\/\//i.test(raw) || searchSource.value === 'url') {
    searching.value = true;
    searchOpen.value = true;
    searchHits.value = [];
    try {
      const res = await fetchPublicReadableUrl(raw, controller.signal);
      if (controller.signal.aborted || seq !== searchSeq) return;
      if (res.ok) {
        addAndActivateUserDoc(res.doc);
      } else {
        searchNotice.value = res.message;
        if (res.blockedByCors && /^https:\/\//i.test(res.url)) {
          corsFallbackUrl.value = res.url;
        }
      }
    } catch (err) {
      if (!controller.signal.aborted && seq === searchSeq) {
        searchNotice.value = err instanceof Error ? err.message : t('explore.reader.readUrlFailed');
      }
    } finally {
      if (searchAbort === controller) searchAbort = null;
      if (seq === searchSeq) searching.value = false;
    }
    return;
  }

  searching.value = true;
  searchOpen.value = true;
  try {
    if (searchSource.value === 'local') {
      const hits = await searchLocalPhonetics(raw, curatedDocs.value);
      if (controller.signal.aborted || seq !== searchSeq) return;
      searchHits.value = hits;
      if (!searchHits.value.length) {
        searchNotice.value = t('explore.reader.localNoMatch');
      }
    } else {
      const res = await searchMediaWiki(raw, searchSource.value, controller.signal);
      if (controller.signal.aborted || seq !== searchSeq) return;
      searchHits.value = res.hits;
      if (res.warning) searchNotice.value = res.warning;
    }
  } catch (err) {
    if (!controller.signal.aborted && seq === searchSeq) {
      searchNotice.value = err instanceof Error ? err.message : t('explore.reader.searchFailed');
    }
  } finally {
    if (searchAbort === controller) searchAbort = null;
    if (seq === searchSeq) searching.value = false;
  }
}

async function openSearchHit(hit: ExploreSearchHit): Promise<void> {
  if (hit.kind === 'showcase' && hit.docId) {
    activeDocId.value = hit.docId;
    searchOpen.value = false;
    return;
  }
  if (hit.kind === 'ipa-entry' && hit.ipaHint) {
    emit('select-ipa', { ipa: hit.ipaHint, label: hit.title });
    return;
  }
  if (hit.kind === 'wiki' && hit.host && hit.pageTitle) {
    searchAbort?.abort();
    const controller = new AbortController();
    searchAbort = controller;
    const seq = ++searchSeq;
    searching.value = true;
    searchNotice.value = '';
    try {
      const doc = await fetchMediaWikiDocument(hit.host, hit.pageTitle, controller.signal);
      if (controller.signal.aborted || seq !== searchSeq) return;
      addAndActivateUserDoc(doc);
    } catch (err) {
      if (!controller.signal.aborted && seq === searchSeq) {
        searchNotice.value = err instanceof Error ? err.message : t('explore.reader.wikiLoadFailed');
      }
    } finally {
      if (searchAbort === controller) searchAbort = null;
      if (seq === searchSeq) searching.value = false;
    }
  }
}

async function handleImportFiles(fileList: FileList | null): Promise<void> {
  const file = fileList?.[0];
  if (!file) return;
  importError.value = '';
  importingLabel.value = t('explore.reader.importingFile', { name: file.name });
  try {
    const doc = await importExploreFile(file, (msg) => {
      importingLabel.value = msg;
    });
    addAndActivateUserDoc(doc);
  } catch (err) {
    importError.value = err instanceof Error ? err.message : t('explore.reader.importFailed');
  } finally {
    importingLabel.value = '';
    if (fileInputRef.value) fileInputRef.value.value = '';
  }
}

function onDropFiles(ev: DragEvent): void {
  dragOver.value = false;
  if (ev.dataTransfer?.files?.length) {
    void handleImportFiles(ev.dataTransfer.files);
  }
}

function submitPasteModal(): void {
  const raw = pasteBody.value.trim();
  if (!raw) return;
  const timeStr = new Date().toLocaleTimeString(currentLocale.value, { hour12: false });
  const doc = parsePlainOrHtmlDocument(raw, {
    title: pasteTitle.value.trim() || t('explore.reader.pastedArticleTitle', { time: timeStr }),
    source: 'paste',
    sourceLabel: t('explore.reader.pastedSourceLabel'),
    isHtml: /<\/?(?:p|div|table|h[1-6]|ul|ol|li|span)\b/iu.test(raw),
  });
  addAndActivateUserDoc(doc);
  pasteModalOpen.value = false;
  pasteTitle.value = '';
  pasteBody.value = '';
}

function handleDocumentPaste(ev: ClipboardEvent): void {
  if (pasteModalOpen.value) return;
  const active = document.activeElement;
  if (active && ['INPUT', 'TEXTAREA'].includes(active.tagName)) return;
  const htmlData = ev.clipboardData?.getData('text/html') ?? '';
  const textData = ev.clipboardData?.getData('text/plain') ?? '';
  if (!htmlData.trim() && !textData.trim()) return;
  ev.preventDefault();
  const isHtml = Boolean(htmlData.trim());
  const timeStr = new Date().toLocaleTimeString(currentLocale.value, { hour12: false });
  const doc = parsePlainOrHtmlDocument(isHtml ? htmlData : textData, {
    title: t('explore.reader.clipboardArticleTitle', { time: timeStr }),
    source: 'paste',
    sourceLabel: t('explore.reader.clipboardSourceLabel'),
    isHtml,
  });
  addAndActivateUserDoc(doc);
}

function countOccurrenceBeforeRange(container: HTMLElement, range: Range, exactText: string): number {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let count = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const textNode = node as Text;
    if (textNode.parentElement?.closest('button[data-ipa], a, code, pre, .explore-math')) continue;
    const hay = textNode.data;
    let from = 0;
    while (from <= hay.length - exactText.length) {
      const idx = hay.indexOf(exactText, from);
      if (idx < 0) break;
      if (textNode === range.startContainer && idx >= range.startOffset) {
        return count;
      }
      const posOrder = textNode.compareDocumentPosition(range.startContainer);
      if (posOrder & Node.DOCUMENT_POSITION_PRECEDING) {
        return count;
      }
      count++;
      from = idx + exactText.length;
    }
  }
  return count;
}

function onReaderMouseUp(): void {
  contextMenu.value = null;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
    floatingSel.value = null;
    return;
  }
  const range = sel.getRangeAt(0);
  const host = readerScrollRef.value;
  if (!host || !host.contains(range.commonAncestorContainer)) {
    floatingSel.value = null;
    return;
  }
  // Ignore selections inside existing IPA mark buttons
  const startEl = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
  if (startEl?.closest('button[data-ipa]')) {
    floatingSel.value = null;
    return;
  }
  const text = sel.toString().trim();
  if (!text || text.length > 120) {
    floatingSel.value = null;
    return;
  }
  const rect = range.getBoundingClientRect();
  const hostRect = host.getBoundingClientRect();
  const x = Math.max(8, Math.min(hostRect.width - 280, rect.left - hostRect.left));
  const y = Math.max(8, rect.top - hostRect.top + host.scrollTop - 52);

  const inArticle = Boolean(readerBodyRef.value && readerBodyRef.value.contains(range.startContainer));
  const occurrence = inArticle && readerBodyRef.value
    ? countOccurrenceBeforeRange(readerBodyRef.value, range, text)
    : 0;

  floatingSel.value = {
    text,
    ipa: stripBracketsAndNormalizeIpa(text) || text,
    occurrence,
    x,
    y,
    canPersistInArticle: inArticle,
  };
}

function convertSelectionToIpaMark(): void {
  const cur = floatingSel.value;
  if (!cur) return;
  const cleanIpa = stripBracketsAndNormalizeIpa(cur.ipa);
  if (!cleanIpa || !isDirectMarkIpa(cleanIpa)) return;

  if (cur.canPersistInArticle) {
    const doc = activeDoc.value;
    const mark: CustomIpaMark = {
      id: `mark:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
      text: cur.text,
      ipa: cleanIpa,
      occurrence: cur.occurrence,
      ...(doc.format === 'pdf' && activePdfPageBlock.value ? { pageNumber: activePdfPageBlock.value.pageNumber } : {}),
      editedAt: Date.now(),
    };
    if (doc.source === 'showcase') {
      curatedCustomMarks.value = {
        ...curatedCustomMarks.value,
        [doc.id]: [...(curatedCustomMarks.value[doc.id] ?? []), mark],
      };
    } else {
      const nextDoc: ExploreDocument = {
        ...doc,
        customMarks: [...doc.customMarks, mark],
      };
      userDocs.value = userDocs.value.map((d) => (d.id === doc.id ? nextDoc : d));
    }
    markUndoStack.value.push({ docId: doc.id, markId: mark.id });
  }

  window.getSelection()?.removeAllRanges();
  floatingSel.value = null;
  emit('select-ipa', { ipa: cleanIpa, label: cur.text });
}

function removeCustomMarkById(markId: string): void {
  const doc = activeDoc.value;
  const nextMarks = doc.customMarks.filter((m) => m.id !== markId);
  if (doc.source === 'showcase') {
    curatedCustomMarks.value = {
      ...curatedCustomMarks.value,
      [doc.id]: nextMarks,
    };
  } else {
    const nextDoc: ExploreDocument = { ...doc, customMarks: nextMarks };
    userDocs.value = userDocs.value.map((d) => (d.id === doc.id ? nextDoc : d));
  }
}

function askAiForSelection(text?: string): void {
  const target = (text || floatingSel.value?.text || activeDoc.value.plainText.slice(0, 800)).trim();
  if (!target) return;
  window.dispatchEvent(
    new CustomEvent('vocalcut:ai-ask', {
      detail: {
        prompt: t('explore.reader.askAiPrompt', { text: target }),
      },
    }),
  );
  floatingSel.value = null;
}

function onContentClick(ev: MouseEvent): void {
  contextMenu.value = null;
  const target = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-ipa]');
  if (!target) return;
  const ipa = target.dataset.ipa?.trim();
  if (!ipa) return;
  emit('select-ipa', { ipa, label: target.textContent?.trim() || `[${ipa}]` });
}

function onContentContextMenu(ev: MouseEvent): void {
  const target = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-ipa]');
  if (!target || !readerScrollRef.value) return;
  ev.preventDefault();
  const ipa = target.dataset.ipa?.trim();
  if (!ipa) return;
  const hostRect = readerScrollRef.value.getBoundingClientRect();
  contextMenu.value = {
    x: Math.max(8, Math.min(hostRect.width - 190, ev.clientX - hostRect.left)),
    y: Math.max(8, ev.clientY - hostRect.top + readerScrollRef.value.scrollTop),
    ipa,
    label: target.textContent?.trim() || `[${ipa}]`,
    markId: target.dataset.markId,
  };
}

function onKeydownGlobal(ev: KeyboardEvent): void {
  if (ev.defaultPrevented) return;
  if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && ev.key.toLowerCase() === 'z' && !ev.shiftKey) {
    if (pasteModalOpen.value || document.querySelector('.export-modal-mask, dialog[open]')) return;
    const activeEl = document.activeElement as HTMLElement | null;
    if (activeEl && (['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName) || activeEl.isContentEditable)) return;
    const last = markUndoStack.value[markUndoStack.value.length - 1];
    if (last && last.docId === activeDoc.value.id) {
      ev.preventDefault();
      ev.stopPropagation();
      markUndoStack.value.pop();
      removeCustomMarkById(last.markId);
    }
  } else if (ev.key === 'Escape') {
    floatingSel.value = null;
    contextMenu.value = null;
  }
}

async function openCuratedDemoIpa(docId: string, ipa: string): Promise<void> {
  searchOpen.value = false;
  activeDocId.value = docId;
  inDocSearch.value = '';
  onlyIpaBlocks.value = false;
  await nextTick();
  const buttons = readerBodyRef.value?.querySelectorAll<HTMLButtonElement>('button[data-ipa]') ?? [];
  for (const btn of buttons) {
    if (btn.dataset.ipa === ipa) {
      btn.scrollIntoView({ block: 'center', behavior: 'smooth' });
      break;
    }
  }
  emit('select-ipa', { ipa, label: `[${ipa}]`, forceReader: true });
}

async function onTourAction(e: Event): Promise<void> {
  const detail = (e as CustomEvent<{ id?: string; actionId?: string; done?: (ok?: boolean) => void }>).detail;
  const actionId = detail?.actionId ?? detail?.id;
  if (actionId === 'explore-demo-search-help') {
    let ok = true;
    try {
      searchSource.value = 'en.wiktionary.org';
      queryInput.value = 'help';
      const seqBefore = searchSeq;
      await runSearchOrOpen();
      if (searchSeq === seqBefore + 1 && searchHits.value.length > 0) {
        const targetHit = searchHits.value.find((h) => h.recommended) ?? searchHits.value[0];
        await openSearchHit(targetHit);
      }
    } catch {
      ok = false;
    } finally {
      detail?.done?.(ok);
    }
  } else if (actionId === 'explore-demo-local-voqs') {
    try {
      await openCuratedDemoIpa(CURATED_NARROW_IPA_DEMO_ID, CURATED_TOUR_VOQS_IPA);
    } finally {
      detail?.done?.(true);
    }
  } else if (actionId === 'explore-demo-local-french') {
    try {
      await openCuratedDemoIpa(CURATED_WORLD_LANGUAGES_DEMO_ID, CURATED_TOUR_FRENCH_IPA);
    } finally {
      detail?.done?.(true);
    }
  }
}

let listenersAttached = false;
function attachGlobalListeners(): void {
  if (listenersAttached || typeof window === 'undefined') return;
  window.addEventListener('paste', handleDocumentPaste);
  window.addEventListener('keydown', onKeydownGlobal, true);
  window.addEventListener('vocalcut:tour-action', onTourAction);
  listenersAttached = true;
}
function detachGlobalListeners(): void {
  if (!listenersAttached || typeof window === 'undefined') return;
  window.removeEventListener('paste', handleDocumentPaste);
  window.removeEventListener('keydown', onKeydownGlobal, true);
  window.removeEventListener('vocalcut:tour-action', onTourAction);
  listenersAttached = false;
}

onMounted(attachGlobalListeners);
onActivated(attachGlobalListeners);
onDeactivated(detachGlobalListeners);
onBeforeUnmount(() => {
  detachGlobalListeners();
  searchAbort?.abort();
  searchAbort = null;
});

const selectionIsValidIpa = computed(() =>
  Boolean(floatingSel.value && isDirectMarkIpa(floatingSel.value.ipa)),
);
</script>

<template>
  <div
    class="er-shell"
    :class="{ 'is-drag-over': dragOver }"
    data-tour="explore-reader"
    @dragover.prevent="dragOver = true"
    @dragleave.self="dragOver = false"
    @drop.prevent="onDropFiles"
  >
    <!-- Top Search / URL / Source / Import Toolbar -->
    <div class="er-toolbar">
      <div class="er-search-row" data-tour="explore-search">
        <div class="er-source-select">
          <CustomSelect
            v-model="searchSource"
            size="sm"
            :aria-label="t('explore.reader.sourceSelectAria')"
            :options="sourceOptions"
          />
        </div>
        <input
          v-model="queryInput"
          class="inp er-query-inp"
          type="text"
          :placeholder="t('explore.reader.queryPlaceholder')"
          :aria-label="t('explore.reader.queryAria')"
          @keydown.enter.prevent="runSearchOrOpen"
        >
        <button type="button" class="btn sm primary" :disabled="searching" @click="runSearchOrOpen">
          <IconSvg name="search" :size="13" />
          <span>{{ searching ? t('explore.reader.searching') : t('explore.reader.searchOrOpen') }}</span>
        </button>
      </div>

      <div class="er-actions-row" data-tour="explore-import">
        <input
          ref="fileInputRef"
          type="file"
          class="er-hidden-file"
          accept=".pdf,.docx,.xlsx,.csv,.tsv,.txt,.md,.html,.htm"
          @change="handleImportFiles(($event.target as HTMLInputElement).files)"
        >
        <button type="button" class="btn sm" @click="fileInputRef?.click()">
          <IconSvg name="folder-open" :size="13" />
          <span>{{ t('explore.reader.importBtn') }}</span>
        </button>
        <button type="button" class="btn sm" @click="pasteModalOpen = true">
          <IconSvg name="file-text" :size="13" />
          <span>{{ t('explore.reader.pasteBtn') }}</span>
        </button>
        <span class="er-row-sep" aria-hidden="true" />
        <div class="er-doc-tabs" role="tablist" :aria-label="t('explore.reader.tabsAria')">
          <button
            v-for="(doc, idx) in curatedDocs"
            :key="doc.id"
            type="button"
            role="tab"
            class="btn sm er-doc-tab"
            :class="{ active: activeDoc.id === doc.id }"
            :aria-selected="activeDoc.id === doc.id"
            @click="activeDocId = doc.id"
          >
            <span>{{ t('explore.reader.sampleTab', { index: idx + 1 }) }}</span>
          </button>
          <div
            v-for="doc in userDocs"
            :key="doc.id"
            class="er-user-tab-wrap"
            :class="{ 'is-active': activeDoc.id === doc.id }"
          >
            <button
              type="button"
              role="tab"
              class="btn sm er-doc-tab"
              :class="{ active: activeDoc.id === doc.id }"
              @click="activeDocId = doc.id"
            >
              <span>{{ doc.title }}</span>
              <span class="tree-tag">{{ doc.sourceLabel }}</span>
            </button>
            <button
              type="button"
              class="btn sm icon-only"
              :aria-label="t('explore.reader.closeTabAria', { title: doc.title })"
              @click="closeUserDoc(doc.id)"
            >
              <IconSvg name="close" :size="12" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Search Results / CORS Notices Drawer -->
    <section v-if="searchOpen && (searchHits.length || searchNotice || corsFallbackUrl)" class="er-search-drawer">
      <div class="er-drawer-head">
        <strong>{{ t('explore.reader.searchDrawerTitle') }}</strong>
        <button type="button" class="btn xs" @click="searchOpen = false">{{ t('explore.reader.collapse') }}</button>
      </div>
      <p v-if="searchNotice" class="er-notice">{{ searchNotice }}</p>
      <div v-if="corsFallbackUrl" class="er-cors-actions">
        <button type="button" class="btn sm primary" @click="openExternalUrlSafe(corsFallbackUrl)">
          {{ t('explore.reader.openExternalPage') }}
        </button>
        <button type="button" class="btn sm" @click="pasteModalOpen = true">
          {{ t('explore.reader.goToPaste') }}
        </button>
      </div>
      <div v-if="searchHits.length" class="er-hits-grid">
        <button
          v-for="hit in visibleSearchHits"
          :key="hit.id"
          type="button"
          class="btn sm er-hit-card"
          :class="{ 'is-recommended': hit.recommended }"
          @click="openSearchHit(hit)"
        >
          <span class="er-hit-head">
            <span class="er-hit-title">{{ hit.title }}</span>
            <span v-if="hit.recommended" class="er-hit-badge">{{ t('explore.reader.recommendedBadge') }}</span>
          </span>
          <span class="er-hit-snippet muted">{{ hit.snippet }}</span>
        </button>
        <button
          v-if="searchHits.length > INITIAL_HIT_LIMIT"
          type="button"
          class="btn xs er-hits-toggle"
          @click="showAllHits = !showAllHits"
        >
          {{ showAllHits ? t('explore.reader.collapseExtraHits') : t('explore.reader.expandExtraHits', { count: searchHits.length - INITIAL_HIT_LIMIT }) }}
        </button>
      </div>
    </section>

    <div v-if="importingLabel" class="er-banner" role="status">
      <IconSvg name="activity" :size="13" />
      <span>{{ importingLabel }}</span>
    </div>
    <div v-if="importError" class="er-banner is-error" role="alert">
      <IconSvg name="alert" :size="14" />
      <span>{{ importError }}</span>
    </div>

    <!-- Main Full-Width Reading Card -->
    <article class="panel er-reader-panel">
      <div class="p-head er-reader-head">
        <div class="er-title-meta">
          <h2 class="er-doc-title">{{ activeDoc.title }}</h2>
          <span v-if="activeDoc.subtitle" class="muted er-doc-sub">{{ activeDoc.subtitle }}</span>
        </div>
        <div class="er-reader-tools">
          <input
            v-model="inDocSearch"
            class="inp er-indoc-inp"
            type="text"
            :placeholder="t('explore.reader.inDocSearchPlaceholder')"
            :aria-label="t('explore.reader.inDocSearchAria')"
          >
          <button
            type="button"
            class="btn xs"
            :class="{ active: onlyIpaBlocks }"
            @click="onlyIpaBlocks = !onlyIpaBlocks"
          >
            {{ activeDoc.format === 'table' ? t('explore.reader.onlyIpaRows') : activeDoc.format === 'pdf' ? t('explore.reader.onlyIpaPages') : t('explore.reader.onlyIpaParagraphs') }}
          </button>
          <button
            v-if="activeDoc.url"
            type="button"
            class="btn xs"
            @click="openExternalUrlSafe(activeDoc.url)"
          >
            {{ t('explore.reader.sourceLink') }}
          </button>
        </div>
      </div>

      <!-- Warnings (Wiktionary Broad IPA Notice / Scan PDF / Legacy PUA Font / Truncated XLSX) -->
      <div v-if="isWiktionaryDoc || activeDoc.warnings?.length" class="er-warn-list">
        <div v-if="isWiktionaryDoc" class="er-banner is-warn" role="note">
          <IconSvg name="info" :size="13" />
          <span>{{ t('explore.reader.wiktionaryNotice') }}</span>
        </div>
        <div v-for="(warn, i) in activeDoc.warnings" :key="i" class="er-banner is-warn" role="status">
          <IconSvg name="alert" :size="13" />
          <span>{{ warn }}</span>
        </div>
      </div>

      <!-- PDF Page Navigation Bar -->
      <div v-if="activeDoc.format === 'pdf' && activeDoc.pdfMeta" class="er-sub-bar">
        <span>{{ t('explore.reader.pdfPageSummary', { total: activeDoc.pdfMeta.extractedPages, visible: visiblePdfPages.length }) }}</span>
        <div class="er-pager-btns">
          <button
            type="button"
            class="btn xs"
            :disabled="!visiblePdfPages.length || (activePdfPageBlock?.pageNumber ?? 1) <= visiblePdfPages[0].pageNumber"
            @click="() => {
              const curIdx = visiblePdfPages.findIndex((p) => p.pageNumber === activePdfPageBlock?.pageNumber);
              if (curIdx > 0) pdfPageNum = visiblePdfPages[curIdx - 1].pageNumber;
            }"
          >
            {{ t('explore.reader.prevPage') }}
          </button>
          <span class="mono">{{ t('explore.reader.pdfPageNum', { page: activePdfPageBlock?.pageNumber ?? 1 }) }}</span>
          <button
            type="button"
            class="btn xs"
            :disabled="!visiblePdfPages.length || (activePdfPageBlock?.pageNumber ?? 1) >= visiblePdfPages[visiblePdfPages.length - 1].pageNumber"
            @click="() => {
              const curIdx = visiblePdfPages.findIndex((p) => p.pageNumber === activePdfPageBlock?.pageNumber);
              if (curIdx >= 0 && curIdx + 1 < visiblePdfPages.length) pdfPageNum = visiblePdfPages[curIdx + 1].pageNumber;
            }"
          >
            {{ t('explore.reader.nextPage') }}
          </button>
        </div>
      </div>

      <div
        ref="readerScrollRef"
        class="er-reader-scroll selectable"
        @mouseup="onReaderMouseUp"
        @keyup="onReaderMouseUp"
        @click="onContentClick"
        @contextmenu="onContentContextMenu"
      >
        <!-- Rich / PDF / Showcase Article Prose -->
        <div
          v-if="renderedHtml && activeDoc.format !== 'table'"
          ref="readerBodyRef"
          class="ex-article-body"
          :class="{ 'is-ipa-only': onlyIpaBlocks }"
          v-html="renderedHtml"
        />

        <!-- Spreadsheet Multi-Sheet Dialect / Gloss Table View -->
        <div v-if="activeDoc.format === 'table' && activeDoc.sheets?.length" class="er-table-section">
          <div v-if="activeDoc.html" ref="readerBodyRef" class="ex-article-body er-table-intro" v-html="renderedHtml" />

          <div v-if="activeDoc.sheets.length > 1" class="er-sheet-tabs">
            <button
              v-for="(sh, idx) in activeDoc.sheets"
              :key="sh.name"
              type="button"
              class="btn xs"
              :class="{ active: activeSheetIndex === idx }"
              @click="activeSheetIndex = idx"
            >
              {{ sh.name }} ({{ sh.rows.length }})
            </button>
          </div>

          <div v-if="activeSheet" class="er-table-wrap">
            <table class="mini-tbl er-data-table">
              <thead>
                <tr>
                  <th v-for="(header, colIdx) in activeSheet.headers" :key="colIdx">
                    <div class="er-th-inner">
                      <span>{{ header }}</span>
                      <button
                        v-if="candidateIpaCols.has(colIdx)"
                        type="button"
                        class="btn xs er-col-ipa-pill"
                        :class="{ active: activeIpaCols.has(colIdx) }"
                        :aria-pressed="activeIpaCols.has(colIdx)"
                        :title="activeIpaCols.has(colIdx) ? t('explore.reader.colIpaDisableTitle') : t('explore.reader.colIpaEnableTitle')"
                        @click.stop="toggleColumnIpa(colIdx)"
                      >
                        {{ t('explore.reader.colIpaPill') }}
                      </button>
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, rIdx) in pagedTableRows" :key="rIdx">
                  <td
                    v-for="(_, colIdx) in activeSheet.headers"
                    :key="colIdx"
                    v-html="buildSingleCellIpaHtml(row[colIdx] ?? '', activeIpaCols.has(colIdx))"
                  />
                </tr>
              </tbody>
            </table>
          </div>

          <div v-if="totalTablePages > 1" class="er-sub-bar">
            <span>{{ t('explore.reader.tablePageSummary', { rows: filteredTableRows.length, page: tablePageIndex + 1, total: totalTablePages }) }}</span>
            <div class="er-pager-btns">
              <button type="button" class="btn xs" :disabled="tablePageIndex <= 0" @click="tablePageIndex--">{{ t('explore.reader.prevPage') }}</button>
              <button type="button" class="btn xs" :disabled="tablePageIndex >= totalTablePages - 1" @click="tablePageIndex++">{{ t('explore.reader.nextPage') }}</button>
            </div>
          </div>
        </div>

        <!-- Floating Selection Bar for Converting Bare IPA Text to Clickable Button -->
        <div
          v-if="floatingSel"
          class="er-sel-popover"
          :style="{ left: `${floatingSel.x}px`, top: `${floatingSel.y}px` }"
          @mousedown.stop
          @mouseup.stop
          @click.stop
        >
          <input
            v-model="floatingSel.ipa"
            class="inp ipa er-sel-ipa-inp"
            type="text"
            :aria-label="t('explore.reader.selIpaAria')"
            @keydown.enter.prevent="convertSelectionToIpaMark"
          >
          <button
            type="button"
            class="btn xs primary"
            :disabled="!selectionIsValidIpa"
            @click="convertSelectionToIpaMark"
          >
            {{ t('explore.reader.selConvertBtn') }}
          </button>
          <button
            type="button"
            class="btn xs"
            @click="askAiForSelection(floatingSel.text)"
          >
            {{ t('explore.reader.selAskAiBtn') }}
          </button>
          <span v-if="!selectionIsValidIpa" class="er-sel-hint">{{ t('explore.reader.selInvalidHint') }}</span>
        </div>

        <!-- Right-Click Context Menu for IPA Buttons -->
        <div
          v-if="contextMenu"
          class="er-ctx-menu"
          :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
          @mousedown.stop
          @mouseup.stop
          @click.stop
        >
          <button
            type="button"
            class="btn xs"
            @click="() => { emit('select-ipa', { ipa: contextMenu!.ipa, label: contextMenu!.label }); contextMenu = null; }"
          >
            {{ t('explore.reader.ctxAudition') }}
          </button>
          <button
            type="button"
            class="btn xs"
            @click="() => { emit('pin-ab', { side: 'A', ipa: contextMenu!.ipa, label: contextMenu!.label }); contextMenu = null; }"
          >
            {{ t('explore.reader.ctxPinA') }}
          </button>
          <button
            type="button"
            class="btn xs"
            @click="() => { emit('pin-ab', { side: 'B', ipa: contextMenu!.ipa, label: contextMenu!.label }); contextMenu = null; }"
          >
            {{ t('explore.reader.ctxPinB') }}
          </button>
          <button
            v-if="contextMenu.markId"
            type="button"
            class="btn xs danger"
            @click="() => { removeCustomMarkById(contextMenu!.markId!); contextMenu = null; }"
          >
            {{ t('explore.reader.ctxRemoveMark') }}
          </button>
        </div>
      </div>
    </article>

    <!-- Paste Composer Modal -->
    <Teleport to="body">
      <div v-if="pasteModalOpen" class="export-modal-mask er-paste-mask" @click.self="pasteModalOpen = false">
        <div class="export-modal-card er-paste-card">
          <div class="er-paste-head">
            <strong>{{ t('explore.reader.pasteModalTitle') }}</strong>
            <button type="button" class="btn xs icon-only" :aria-label="t('explore.reader.pasteModalCloseAria')" @click="pasteModalOpen = false">
              <IconSvg name="close" :size="14" />
            </button>
          </div>
          <input
            v-model="pasteTitle"
            class="inp"
            type="text"
            :placeholder="t('explore.reader.pasteTitlePlaceholder')"
          >
          <textarea
            v-model="pasteBody"
            class="inp er-paste-area"
            rows="10"
            :placeholder="t('explore.reader.pasteBodyPlaceholder')"
          />
          <div class="er-paste-foot">
            <span class="muted">{{ t('explore.reader.pasteFootHint') }}</span>
            <button type="button" class="btn sm primary" :disabled="!pasteBody.trim()" @click="submitPasteModal">
              {{ t('explore.reader.pasteSubmitBtn') }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.er-shell {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: 100%;
  min-height: 0;
  position: relative;
}

.er-shell.is-drag-over {
  outline: 2px dashed var(--accent);
  outline-offset: -4px;
}

.er-toolbar {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.er-search-row,
.er-actions-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.er-source-select {
  width: 168px;
  flex: none;
}

.er-query-inp {
  flex: 1 1 260px;
  min-width: 180px;
}

.er-hidden-file {
  display: none;
}

.er-search-drawer {
  flex: none;
  padding: 10px 12px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background: var(--panel);
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 240px;
  overflow-y: auto;
}

.er-drawer-head,
.er-cors-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.er-notice {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}

.er-hits-grid {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.er-hit-card {
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  gap: 4px;
  text-align: left;
  height: auto;
  padding: 8px 10px;
  white-space: normal;
  overflow: hidden;
  flex-shrink: 0;
}

.er-hit-card.is-recommended {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 10%, var(--panel));
}

.er-hit-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-width: 0;
}

.er-hit-title {
  font-weight: 600;
  color: var(--text);
  overflow-wrap: anywhere;
}

.er-hit-badge {
  flex: none;
  padding: 1px 6px;
  border-radius: var(--r-pill);
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--panel-border));
  background: color-mix(in srgb, var(--accent) 16%, var(--panel));
  color: var(--accent);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
}

.er-hit-snippet {
  font-size: 11px;
  line-height: 1.45;
  white-space: normal;
  overflow-wrap: anywhere;
  max-width: 100%;
  width: 100%;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.er-hits-toggle {
  align-self: flex-start;
}

.er-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: var(--ctrl-bg);
  font-size: 12px;
}

.er-banner.is-error {
  border-color: var(--danger);
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 10%, var(--panel));
}

.er-banner.is-warn {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--panel-border));
  background: color-mix(in srgb, var(--accent) 8%, var(--panel));
}

.er-row-sep {
  width: 1px;
  height: 18px;
  background: var(--panel-border);
  flex: none;
}

.er-doc-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.er-user-tab-wrap {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.er-reader-panel {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.er-reader-head {
  height: auto;
  min-height: 44px;
  padding: 8px 14px;
  gap: 10px;
  flex-wrap: wrap;
}

.er-title-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1 1 300px;
  min-width: 0;
}

.er-doc-title {
  margin: 0;
  font-size: 15px;
  line-height: 1.35;
}

.er-doc-sub {
  font-size: 11px;
}

.er-reader-tools {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.er-indoc-inp {
  width: 170px;
  min-height: 26px;
  font-size: 12px;
}

.er-warn-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 14px 0;
}

.er-sub-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--panel-border) 65%, transparent);
  font-size: 12px;
}

.er-pager-btns {
  display: flex;
  align-items: center;
  gap: 6px;
}

.er-reader-scroll {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 22px 48px;
}

.ex-article-body {
  width: 100%;
  max-width: none;
  margin: 0;
  font-size: 15px;
  line-height: 1.78;
  color: var(--text);
}

.ex-article-body :deep(h1),
.ex-article-body :deep(h2),
.ex-article-body :deep(h3),
.ex-article-body :deep(h4) {
  margin: 1.1em 0 0.45em;
  line-height: 1.35;
}

.ex-article-body :deep(p) {
  margin: 0 0 0.85em;
}

.ex-article-body :deep(blockquote) {
  margin: 0.7em 0;
  padding: 6px 12px;
  border-left: 3px solid var(--accent);
  background: var(--ctrl-bg);
  border-radius: 0 var(--r-ctrl) var(--r-ctrl) 0;
}

.ex-article-body :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 0.9em 0;
  font-size: 13px;
}

.ex-article-body :deep(th),
.ex-article-body :deep(td) {
  border: 1px solid var(--panel-border);
  padding: 6px 10px;
  text-align: left;
}

.ex-article-body.is-ipa-only > :deep(:not(:has(button[data-ipa])):not(h2):not(h3):not(h4)),
.ex-article-body.is-ipa-only :deep(li:not(:has(button[data-ipa]))) {
  display: none;
}

.ex-article-body :deep([data-search-hidden='true']) {
  display: none;
}

.ex-article-body :deep(.ex-search-hit) {
  background: color-mix(in srgb, var(--warning) 32%, transparent);
  color: inherit;
  border-radius: 2px;
  padding: 0 1px;
}

.ex-article-body :deep(.ex-ipa-mark),
.er-data-table :deep(.ex-ipa-mark) {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  margin: 0 2px;
  border-radius: var(--r-pill);
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--panel-border));
  background: color-mix(in srgb, var(--accent) 12%, var(--panel));
  color: var(--accent);
  font-family: var(--font-ipa);
  font-size: 0.94em;
  line-height: 1.45;
  cursor: pointer;
  vertical-align: baseline;
  transition: background var(--dur-fast) var(--ease-out-expo), transform var(--dur-fast) var(--ease-out-expo);
}

.ex-article-body :deep(.ex-ipa-mark:hover),
.er-data-table :deep(.ex-ipa-mark:hover) {
  background: color-mix(in srgb, var(--accent) 22%, var(--panel));
  transform: translateY(-1px);
}

.ex-article-body :deep(.ex-ipa-mark[data-slot='A']),
.ex-article-body :deep(.ex-ipa-mark[data-slot='B']),
.ex-article-body :deep(.ex-ipa-mark[data-slot='AB']),
.er-data-table :deep(.ex-ipa-mark[data-slot='A']),
.er-data-table :deep(.ex-ipa-mark[data-slot='B']),
.er-data-table :deep(.ex-ipa-mark[data-slot='AB']) {
  background: var(--accent);
  color: var(--on-accent);
  border-color: var(--accent);
}

.ex-article-body :deep(.ex-ipa-mark[data-slot]::after),
.er-data-table :deep(.ex-ipa-mark[data-slot]::after) {
  content: attr(data-slot);
  margin-left: 4px;
  padding: 0 4px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--on-accent) 22%, transparent);
  font-family: var(--font-mono);
  font-size: 0.78em;
  font-weight: 700;
  line-height: 1.3;
}

.er-table-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.er-table-intro {
  max-width: none;
  margin: 0;
  font-size: 13px;
}

.er-sheet-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.er-table-wrap {
  width: 100%;
  overflow-x: auto;
}

.er-data-table {
  width: 100%;
}

.er-th-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.er-col-ipa-pill {
  flex: none;
}

.er-sel-popover {
  position: absolute;
  z-index: var(--z-popover);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border-radius: var(--r-pill);
  background: var(--panel);
  border: var(--border-w) solid var(--accent);
  box-shadow: var(--panel-shadow);
}

.er-sel-ipa-inp {
  width: 120px;
  min-height: 24px;
  padding: 1px 6px;
  font-size: 12px;
}

.er-sel-hint {
  font-size: 11px;
  color: var(--danger);
}

.er-ctx-menu {
  position: absolute;
  z-index: var(--z-popover);
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px;
  border-radius: var(--r-ctrl);
  background: var(--panel);
  border: var(--border-w) solid var(--panel-border);
  box-shadow: var(--panel-shadow);
}

.er-paste-mask {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  background: var(--overlay);
  display: grid;
  place-items: center;
  padding: 18px;
}

.er-paste-card {
  width: min(92vw, 660px);
  padding: 16px 18px;
  border-radius: var(--r-panel);
  background: var(--panel);
  border: var(--border-w) solid var(--panel-border);
  box-shadow: var(--panel-shadow);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.er-paste-head,
.er-paste-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.er-paste-area {
  resize: vertical;
  font-family: var(--font-sans);
  line-height: 1.55;
}
</style>
