<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { publicAssetUrl } from '@/utils/asset-url';
import IconSvg from '@/components/common/IconSvg.vue';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import { splitIpaToPhonemes } from '@/components/research/research-utils';
import {
  applyAppearanceToRoot,
  defaultAppearance,
  type AppearanceConfig,
} from '@/styles/skin-registry';
import {
  findSourceSounds,
  normalizeSourceIpa,
  renderReaderMarks,
  sanitizeZhihuHtml,
  stripVoqsTagsForPreview,
  type ZhihuContentType,
  type ZhihuHit,
} from '../zhihu-content';

interface EditableShowcaseItem {
  id: string;
  title: string;
  author: string;
  voteupCount: number | null;
  type: ZhihuContentType;
  origin: 'link' | 'search' | 'answers' | 'hot';
  url: string;
  summary: string;
}

interface LoadResponse {
  ok: boolean;
  filePath?: string;
  demoId?: string;
  items?: EditableShowcaseItem[];
  error?: string;
}

interface SaveResponse {
  ok: boolean;
  filePath?: string;
  demoId?: string;
  count?: number;
  savedAt?: string;
  error?: string;
}

interface SoundDiagnostic {
  text: string;
  ipa: string;
  phonemeCount: number;
  ok: boolean;
}

const API_URL = '/api/dev/curated-showcase';

const typeOptions: ReadonlyArray<SelectOption<ZhihuContentType>> = [
  { value: 'article', label: '文章 (article)' },
  { value: 'answer', label: '回答 (answer)' },
  { value: 'question', label: '问题 (question)' },
];

const typeLabelMap: Record<ZhihuContentType, string> = {
  article: '文章',
  answer: '回答',
  question: '问题',
};

const voqsSnippets = [
  { label: '[音标]', before: '[', after: ']', fallback: 'swan⁵¹', title: '将选中文本包裹为自动识别的方括号音标' },
  { label: '{F 假声 F}', before: '{F ', after: ' F}', fallback: 'fɔlˈsɛtoʊ', title: '插入 VoQS 假声作用域' },
  { label: '{W 耳语 W}', before: '{W ', after: ' W}', fallback: 'ˈwɪspəɹi', title: '插入 VoQS 耳语作用域' },
  { label: '{C 嘎裂 C}', before: '{C ', after: ' C}', fallback: 'ˈkɹiːki', title: '插入 VoQS 嘎裂作用域' },
  { label: '{2V̤ 气声 2V̤}', before: '{2V̤ ', after: ' 2V̤}', fallback: 'ˈbɹɛθi', title: '插入 VoQS 二度气声作用域' },
  { label: '{V͈ 紧声 V͈}', before: '{V͈ ', after: ' V͈}', fallback: 'tʂaŋ⁵⁵', title: '插入 VoQS 紧声作用域' },
  { label: '{L̝ 喉上提 L̝}', before: '{L̝ ', after: ' L̝}', fallback: 'ˈɹeɪzd', title: '插入 VoQS 喉位上提作用域' },
  { label: '{L̞ 喉下降 L̞}', before: '{L̞ ', after: ' L̞}', fallback: 'ˈloʊə˞d', title: '插入 VoQS 喉位下降作用域' },
] as const;

const ipaQuickSymbols = [
  'ˈ',
  'ː',
  'ʰ',
  '̚',
  '̯',
  '̃',
  '̤',
  '̰',
  '‿',
  '|',
  '‖',
  '⁵⁵',
  '³⁵',
  '²¹⁴',
  '⁵¹',
  '³³',
  '²²',
  '²¹',
] as const;

const items = ref<EditableShowcaseItem[]>([]);
const demoId = ref('');
const filePath = ref('src/editions/hackathon/curated-zhihu-showcase.ts');
const selectedIndex = ref(0);
const searchFilter = ref('');
const editMode = ref<'paragraphs' | 'raw'>('paragraphs');
const previewMode = ref<'reader' | 'list'>('reader');
const appearanceConfig = ref<AppearanceConfig>(readInitialAppearance());
const themeMode = ref<'light' | 'dark'>('light');

function readInitialAppearance(): AppearanceConfig {
  const base = defaultAppearance();
  try {
    const raw = localStorage.getItem('vc.appearance.v1');
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppearanceConfig>;
      return {
        ...base,
        ...parsed,
        themeMode: parsed.themeMode === 'dark' ? 'dark' : 'light',
        overrides: { ...base.overrides, ...(parsed.overrides ?? {}) },
      };
    }
  } catch {
    // fallback to default light appearance
  }
  return { ...base, themeMode: 'light' };
}

function applyEditorAppearance(): void {
  const resolved = applyAppearanceToRoot(appearanceConfig.value);
  themeMode.value = resolved;
}

const loading = ref(true);
const saving = ref(false);
const savedSnapshot = ref('');
const lastSavedAt = ref('');
const notice = ref<{ kind: 'info' | 'success' | 'danger'; text: string } | null>(null);
let noticeTimer: number | null = null;

const deleteConfirmIndex = ref<number | null>(null);
const reloadConfirmOpen = ref(false);
const rawTextareaRef = ref<HTMLTextAreaElement | null>(null);
const activeTextareaEl = ref<HTMLTextAreaElement | null>(null);
const activeParagraphIndex = ref<number | null>(null);
const importFileInput = ref<HTMLInputElement | null>(null);

function normalizeSummary(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .join('\n\n');
}

function snapshotState(list: EditableShowcaseItem[], currentDemoId: string): string {
  return JSON.stringify({
    demoId: currentDemoId,
    items: list.map((item) => ({
      id: item.id.trim(),
      title: item.title.trim(),
      author: item.author.trim(),
      voteupCount: item.voteupCount,
      type: item.type,
      origin: item.origin,
      url: item.url.trim(),
      summary: normalizeSummary(item.summary),
    })),
  });
}

const currentSnapshot = computed(() => snapshotState(items.value, demoId.value));
const isDirty = computed(() => !loading.value && currentSnapshot.value !== savedSnapshot.value);

const selectedItem = computed<EditableShowcaseItem | null>(
  () => items.value[selectedIndex.value] ?? null,
);

const filteredEntries = computed(() => {
  const q = searchFilter.value.trim().toLowerCase();
  return items.value
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => {
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.author.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q)
      );
    });
});

const paragraphs = computed<string[]>(() => {
  const summary = selectedItem.value?.summary ?? '';
  if (!summary) return [''];
  return summary.replace(/\r\n?/g, '\n').split(/\n{2,}/);
});

const itemSoundCounts = computed<number[]>(() =>
  items.value.map((item) => findSourceSounds(item.summary).length),
);

const selectedPreviewHtml = computed(() => {
  const item = selectedItem.value;
  if (!item) return '';
  return renderReaderMarks(sanitizeZhihuHtml(item.summary, true, [], true), []);
});

const selectedDiagnostics = computed<SoundDiagnostic[]>(() => {
  const item = selectedItem.value;
  if (!item) return [];
  const sounds = findSourceSounds(item.summary);
  return sounds.map((sound) => {
    const cleaned = normalizeSourceIpa(stripVoqsTagsForPreview(sound.ipa));
    const phonemes = splitIpaToPhonemes(cleaned);
    return {
      text: sound.text,
      ipa: sound.ipa,
      phonemeCount: phonemes.length,
      ok: phonemes.length > 0,
    };
  });
});

const unrecognizedBrackets = computed<string[]>(() => {
  const item = selectedItem.value;
  if (!item) return [];
  const recognized = new Set(findSourceSounds(item.summary).map((s) => s.text));
  const matches: string[] = [];
  const bracketRe = /\[[^\[\]\r\n]{1,120}\]/g;
  let m: RegExpExecArray | null;
  while ((m = bracketRe.exec(item.summary)) !== null) {
    const token = m[0];
    if (!recognized.has(token) && !matches.includes(token)) {
      matches.push(token);
    }
  }
  return matches;
});

const validationIssue = computed<string>(() => {
  if (!items.value.length) return '至少需要保留 1 条内置示例。';
  const seen = new Set<string>();
  for (let i = 0; i < items.value.length; i++) {
    const entry = items.value[i];
    const row = `第 ${i + 1} 条`;
    const id = entry.id.trim();
    if (!/^curated:[a-z0-9][a-z0-9:_-]{0,79}$/i.test(id)) {
      return `${row}的 ID 必须以 curated: 开头，后接英文、数字、连字符或下划线。`;
    }
    if (seen.has(id)) return `${row}的 ID「${id}」重复。`;
    seen.add(id);
    if (!entry.title.trim()) return `${row}的标题不能为空。`;
    if (!normalizeSummary(entry.summary)) return `${row}的正文不能为空。`;
    const url = entry.url.trim();
    if (url) {
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return `${row}的参考链接必须以 http:// 或 https:// 开头。`;
        }
      } catch {
        return `${row}的参考链接格式无效。`;
      }
    }
  }
  if (demoId.value && !seen.has(demoId.value)) {
    return '默认示例 ID 不在当前条目列表中，请重新指定默认示例。';
  }
  return '';
});

function showNotice(kind: 'info' | 'success' | 'danger', text: string, durationMs = 3600): void {
  notice.value = { kind, text };
  if (noticeTimer !== null) window.clearTimeout(noticeTimer);
  if (durationMs > 0) {
    noticeTimer = window.setTimeout(() => {
      notice.value = null;
      noticeTimer = null;
    }, durationMs);
  }
}

function toggleTheme(): void {
  const next = themeMode.value === 'dark' ? 'light' : 'dark';
  appearanceConfig.value = {
    ...appearanceConfig.value,
    themeMode: next,
  };
  applyEditorAppearance();
}

async function loadFromSource(): Promise<void> {
  loading.value = true;
  try {
    const resp = await fetch(API_URL, { cache: 'no-store' });
    const data = (await resp.json()) as LoadResponse;
    if (!resp.ok || !data.ok || !Array.isArray(data.items)) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    items.value = data.items.map((item) => ({
      id: item.id ?? '',
      title: item.title ?? '',
      author: item.author ?? '',
      voteupCount: typeof item.voteupCount === 'number' ? item.voteupCount : null,
      type: item.type === 'answer' || item.type === 'question' ? item.type : 'article',
      origin: item.origin ?? 'link',
      url: item.url ?? '',
      summary: item.summary ?? '',
    }));
    demoId.value = data.demoId || items.value[0]?.id || '';
    if (data.filePath) filePath.value = data.filePath;
    if (selectedIndex.value >= items.value.length) {
      selectedIndex.value = Math.max(0, items.value.length - 1);
    }
    savedSnapshot.value = snapshotState(items.value, demoId.value);
    showNotice('info', `已加载 ${items.value.length} 条内置示例`, 2200);
  } catch (error) {
    showNotice('danger', `读取源码失败：${error instanceof Error ? error.message : String(error)}`, 0);
  } finally {
    loading.value = false;
  }
}

async function saveToSource(): Promise<void> {
  if (saving.value) return;
  if (validationIssue.value) {
    showNotice('danger', validationIssue.value, 5000);
    return;
  }
  saving.value = true;
  try {
    const payload = {
      demoId: demoId.value || items.value[0]?.id || '',
      items: items.value.map((item) => ({
        ...item,
        id: item.id.trim(),
        title: item.title.trim(),
        author: item.author.trim(),
        url: item.url.trim(),
        summary: normalizeSummary(item.summary),
      })),
    };
    const resp = await fetch(API_URL, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await resp.json()) as SaveResponse;
    if (!resp.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    items.value = payload.items;
    demoId.value = data.demoId || payload.demoId;
    savedSnapshot.value = snapshotState(items.value, demoId.value);
    lastSavedAt.value = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    showNotice('success', `已写入 ${filePath.value}（共 ${items.value.length} 条）`, 3600);
  } catch (error) {
    showNotice('danger', `保存失败：${error instanceof Error ? error.message : String(error)}`, 0);
  } finally {
    saving.value = false;
  }
}

function requestReload(): void {
  if (isDirty.value) {
    reloadConfirmOpen.value = true;
    return;
  }
  void loadFromSource();
}

function confirmReload(): void {
  reloadConfirmOpen.value = false;
  void loadFromSource();
}

function makeUniqueId(baseSlug = 'custom-example'): string {
  const clean = baseSlug
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'example';
  let candidate = `curated:${clean}`;
  let suffix = 2;
  const used = new Set(items.value.map((i) => i.id.trim()));
  while (used.has(candidate)) {
    candidate = `curated:${clean}-${suffix}`;
    suffix++;
  }
  return candidate;
}

function addNewItem(): void {
  const next: EditableShowcaseItem = {
    id: makeUniqueId(`sample-${items.value.length + 1}`),
    title: '新建严式国际音标示例',
    author: 'VoxFigura 示例导读',
    voteupCount: null,
    type: 'article',
    origin: 'link',
    url: 'https://www.zhihu.com/search?type=content&q=%E5%9B%BD%E9%99%85%E9%9F%B3%E6%A0%87',
    summary: [
      '在这里撰写示例导语，方括号中的严式国际音标如 [swan⁵¹] 与 [swɒn] 会自动高亮为可点击按钮。',
      '可以使用 VoQS 花括号作用域测试发声态切换，例如 [ˈnɔ˞məl ˈvɔɪs. {F fɔlˈsɛtoʊ F}. {W ˈwɪspəɹi W}]。',
    ].join('\n\n'),
  };
  items.value.push(next);
  selectedIndex.value = items.value.length - 1;
  searchFilter.value = '';
  showNotice('info', '已新增 1 条示例，编辑完成后请点击「保存到源码」', 2600);
}

function duplicateSelected(): void {
  const src = selectedItem.value;
  if (!src) return;
  const slug = src.id.replace(/^curated:/i, '') + '-copy';
  const clone: EditableShowcaseItem = {
    ...src,
    id: makeUniqueId(slug),
    title: `${src.title}（副本）`,
  };
  const targetIndex = selectedIndex.value + 1;
  items.value.splice(targetIndex, 0, clone);
  selectedIndex.value = targetIndex;
  showNotice('info', '已复制当前示例', 2000);
}

function moveItem(index: number, delta: -1 | 1): void {
  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= items.value.length) return;
  const [moved] = items.value.splice(index, 1);
  items.value.splice(nextIndex, 0, moved);
  selectedIndex.value = nextIndex;
}

function setAsPrimaryDemo(index: number, pinToFirst = false): void {
  const target = items.value[index];
  if (!target) return;
  demoId.value = target.id.trim();
  if (pinToFirst && index > 0) {
    const [moved] = items.value.splice(index, 1);
    items.value.unshift(moved);
    selectedIndex.value = 0;
  }
  showNotice('info', pinToFirst ? '已置顶并设为默认示例' : '已设为默认示例', 2200);
}

function askDeleteItem(index: number): void {
  if (items.value.length <= 1) {
    showNotice('danger', '至少需要保留 1 条内置示例，无法删除最后一条。', 3200);
    return;
  }
  deleteConfirmIndex.value = index;
}

function confirmDeleteItem(): void {
  const idx = deleteConfirmIndex.value;
  deleteConfirmIndex.value = null;
  if (idx === null || items.value.length <= 1) return;
  const removed = items.value[idx];
  items.value.splice(idx, 1);
  if (removed && removed.id.trim() === demoId.value) {
    demoId.value = items.value[0]?.id.trim() ?? '';
  }
  selectedIndex.value = Math.min(idx, items.value.length - 1);
  showNotice('info', '已移除该条示例（点击「保存到源码」后正式生效）', 2600);
}

function updateSelectedType(value: string | number): void {
  const item = selectedItem.value;
  if (!item) return;
  if (value === 'article' || value === 'answer' || value === 'question') {
    item.type = value;
  }
}

function onIdBlur(): void {
  const item = selectedItem.value;
  if (!item) return;
  const trimmed = item.id.trim();
  if (trimmed && !trimmed.startsWith('curated:')) {
    item.id = `curated:${trimmed}`;
  }
}

function setParagraphs(nextList: string[]): void {
  const item = selectedItem.value;
  if (!item) return;
  item.summary = nextList.join('\n\n');
}

function updateParagraph(index: number, value: string): void {
  const next = [...paragraphs.value];
  next[index] = value;
  setParagraphs(next);
}

function insertParagraphAfter(index: number): void {
  const next = [...paragraphs.value];
  next.splice(index + 1, 0, '');
  setParagraphs(next);
  activeParagraphIndex.value = index + 1;
}

function moveParagraph(index: number, delta: -1 | 1): void {
  const nextIndex = index + delta;
  const next = [...paragraphs.value];
  if (nextIndex < 0 || nextIndex >= next.length) return;
  const [moved] = next.splice(index, 1);
  next.splice(nextIndex, 0, moved);
  setParagraphs(next);
  activeParagraphIndex.value = nextIndex;
}

function removeParagraph(index: number): void {
  const next = [...paragraphs.value];
  if (next.length <= 1) {
    next[0] = '';
  } else {
    next.splice(index, 1);
  }
  setParagraphs(next);
}

function trackTextareaFocus(event: FocusEvent, paragraphIdx: number | null): void {
  const el = event.target;
  if (el instanceof HTMLTextAreaElement) {
    activeTextareaEl.value = el;
    activeParagraphIndex.value = paragraphIdx;
  }
}

function insertAroundSelection(before: string, after: string, fallback = ''): void {
  const item = selectedItem.value;
  if (!item) return;
  const el =
    activeTextareaEl.value && document.contains(activeTextareaEl.value)
      ? activeTextareaEl.value
      : editMode.value === 'raw'
        ? rawTextareaRef.value
        : null;

  if (!el) {
    const snippet = `${before}${fallback}${after}`;
    item.summary = item.summary ? `${item.summary} ${snippet}` : snippet;
    return;
  }

  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  const selected = el.value.slice(start, end);
  const inner = selected || fallback;
  const nextVal = `${el.value.slice(0, start)}${before}${inner}${after}${el.value.slice(end)}`;

  if (editMode.value === 'raw') {
    item.summary = nextVal;
  } else if (activeParagraphIndex.value !== null) {
    updateParagraph(activeParagraphIndex.value, nextVal);
  }

  const cursorStart = start + before.length;
  const cursorEnd = cursorStart + inner.length;
  void nextTick(() => {
    el.focus();
    el.setSelectionRange(selected ? cursorEnd + after.length : cursorStart, selected ? cursorEnd + after.length : cursorEnd);
  });
}

function exportJsonBackup(): void {
  const blob = new Blob(
    [
      JSON.stringify(
        {
          demoId: demoId.value,
          items: items.value,
        },
        null,
        2,
      ),
    ],
    { type: 'application/json;charset=utf-8' },
  );
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'curated-zhihu-showcase.json';
  link.click();
  URL.revokeObjectURL(url);
  showNotice('info', '已导出 JSON 备份文件', 2200);
}

function triggerImportJson(): void {
  importFileInput.value?.click();
}

async function handleImportJson(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement | null;
  const file = input?.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text) as { demoId?: string; items?: EditableShowcaseItem[] } | EditableShowcaseItem[];
    const list = Array.isArray(parsed) ? parsed : parsed?.items;
    if (!Array.isArray(list) || !list.length) {
      throw new Error('JSON 中未找到有效的 items 数组。');
    }
    items.value = list.map((item, idx) => ({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : makeUniqueId(`imported-${idx + 1}`),
      title: typeof item.title === 'string' ? item.title : '',
      author: typeof item.author === 'string' ? item.author : 'VoxFigura 示例导读',
      voteupCount: typeof item.voteupCount === 'number' ? item.voteupCount : null,
      type: item.type === 'answer' || item.type === 'question' ? item.type : 'article',
      origin: item.origin ?? 'link',
      url: typeof item.url === 'string' ? item.url : '',
      summary: typeof item.summary === 'string' ? item.summary : '',
    }));
    const importedDemoId = !Array.isArray(parsed) && typeof parsed.demoId === 'string' ? parsed.demoId : '';
    demoId.value = items.value.some((i) => i.id === importedDemoId) ? importedDemoId : items.value[0].id;
    selectedIndex.value = 0;
    showNotice('info', `已导入 ${items.value.length} 条示例，请核对后点击「保存到源码」`, 3200);
  } catch (error) {
    showNotice('danger', `导入失败：${error instanceof Error ? error.message : String(error)}`, 4200);
  } finally {
    if (input) input.value = '';
  }
}

function onGlobalKeydown(event: KeyboardEvent): void {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    void saveToSource();
  }
  if (event.key === 'Escape') {
    deleteConfirmIndex.value = null;
    reloadConfirmOpen.value = false;
  }
}

function onBeforeUnload(event: BeforeUnloadEvent): void {
  if (!isDirty.value) return;
  event.preventDefault();
  event.returnValue = '';
}

function previewSnippetText(summary: string): string {
  return summary.replace(/\s+/g, ' ').trim();
}

const previewCardHits = computed<ZhihuHit[]>(() =>
  items.value.map((item) => ({
    ...item,
  })),
);

onMounted(() => {
  applyEditorAppearance();
  window.addEventListener('keydown', onGlobalKeydown);
  window.addEventListener('beforeunload', onBeforeUnload);
  void loadFromSource();
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown);
  window.removeEventListener('beforeunload', onBeforeUnload);
  if (noticeTimer !== null) window.clearTimeout(noticeTimer);
});
</script>

<template>
  <div class="editor-shell">
    <header class="editor-topbar panel">
      <div class="topbar-brand">
        <img :src="publicAssetUrl('/app-icon.png')" alt="VoxFigura" class="brand-icon" />
        <div class="brand-copy">
          <strong>内置严式 IPA 示例编辑器</strong>
          <span class="mono muted">{{ filePath }}</span>
        </div>
        <span class="metric-chip" :class="isDirty ? 'state-dirty' : 'state-synced'">
          {{ isDirty ? '有未保存修改' : lastSavedAt ? `已保存 ${lastSavedAt}` : '已与源码同步' }}
        </span>
      </div>

      <div class="topbar-actions">
        <button
          type="button"
          class="btn sm"
          :title="themeMode === 'dark' ? '切换浅色主题' : '切换深色主题'"
          @click="toggleTheme"
        >
          <IconSvg :name="themeMode === 'dark' ? 'sun' : 'moon'" :size="12" />
          <span>{{ themeMode === 'dark' ? '浅色' : '深色' }}</span>
        </button>
        <button type="button" class="btn sm" :disabled="loading || saving" @click="requestReload">
          <IconSvg name="refresh" :size="12" />
          <span>重新读取</span>
        </button>
        <a href="/" target="_blank" rel="noopener noreferrer" class="btn sm">
          <IconSvg name="external-link" :size="12" />
          <span>打开主界面</span>
        </a>
        <button
          type="button"
          class="btn sm primary"
          :disabled="loading || saving || Boolean(validationIssue)"
          :title="validationIssue || '直接写回 curated-zhihu-showcase.ts (Ctrl+S)'"
          @click="saveToSource"
        >
          <IconSvg name="check" :size="12" />
          <span>{{ saving ? '保存中…' : '保存到源码 (Ctrl+S)' }}</span>
        </button>
      </div>
    </header>

    <div v-if="notice || validationIssue" class="status-banner" :data-kind="validationIssue ? 'danger' : notice?.kind">
      <IconSvg :name="validationIssue || notice?.kind === 'danger' ? 'warn' : 'info'" :size="13" />
      <span>{{ validationIssue || notice?.text }}</span>
      <button
        v-if="!validationIssue && notice"
        type="button"
        class="btn xs icon-only"
        aria-label="关闭提示"
        @click="notice = null"
      >
        <IconSvg name="close" :size="10" />
      </button>
    </div>

    <main class="editor-grid">
      <!-- Left: Item list -->
      <section class="panel list-panel" aria-label="内置示例目录">
        <div class="p-head">
          <span>示例目录（{{ items.length }} 条）</span>
          <button type="button" class="btn xs primary" @click="addNewItem">
            <IconSvg name="plus" :size="11" />
            <span>新建示例</span>
          </button>
        </div>

        <div class="p-body list-body">
          <div class="filter-box">
            <IconSvg name="search" :size="12" class="muted" />
            <input
              v-model="searchFilter"
              class="filter-input"
              placeholder="筛选标题、作者或音标…"
              aria-label="筛选示例"
            />
            <button
              v-if="searchFilter"
              type="button"
              class="btn xs icon-only"
              aria-label="清空筛选"
              @click="searchFilter = ''"
            >
              <IconSvg name="close" :size="10" />
            </button>
          </div>

          <ul class="catalog-list">
            <li v-for="{ item, index } in filteredEntries" :key="item.id + '-' + index">
              <div
                class="catalog-item"
                :class="{ active: index === selectedIndex }"
                role="button"
                tabindex="0"
                @click="selectedIndex = index"
                @keydown.enter.prevent="selectedIndex = index"
              >
                <div class="catalog-head">
                  <span class="catalog-order mono">#{{ index + 1 }}</span>
                  <span class="catalog-title">{{ item.title || '未命名示例' }}</span>
                </div>
                <div class="catalog-meta">
                  <span>{{ typeLabelMap[item.type] }}</span>
                  <span v-if="item.author">· {{ item.author }}</span>
                  <span class="catalog-chip mono">{{ itemSoundCounts[index] }} 音标</span>
                  <span v-if="item.id.trim() === demoId" class="catalog-chip default-chip">默认</span>
                </div>
              </div>
            </li>
          </ul>

          <div class="list-footer">
            <input
              ref="importFileInput"
              type="file"
              accept="application/json,.json"
              class="sr-only"
              @change="handleImportJson"
            />
            <button type="button" class="btn xs" @click="exportJsonBackup">
              <IconSvg name="download" :size="11" />
              <span>导出 JSON</span>
            </button>
            <button type="button" class="btn xs" @click="triggerImportJson">
              <IconSvg name="upload" :size="11" />
              <span>导入 JSON</span>
            </button>
          </div>
        </div>
      </section>

      <!-- Center: Form & Paragraph Editor -->
      <section class="panel form-panel" aria-label="编辑当前示例">
        <div class="p-head">
          <span>正在编辑 · 第 {{ selectedIndex + 1 }} 条</span>
          <div v-if="selectedItem" class="head-tools">
            <button
              type="button"
              class="btn xs icon-only"
              title="上移一条"
              :disabled="selectedIndex <= 0"
              @click="moveItem(selectedIndex, -1)"
            >
              <IconSvg name="chevron-up" :size="11" />
            </button>
            <button
              type="button"
              class="btn xs icon-only"
              title="下移一条"
              :disabled="selectedIndex >= items.length - 1"
              @click="moveItem(selectedIndex, 1)"
            >
              <IconSvg name="chevron-down" :size="11" />
            </button>
            <button type="button" class="btn xs" title="复制当前条目" @click="duplicateSelected">
              <IconSvg name="copy" :size="11" />
              <span>复制</span>
            </button>
            <button
              type="button"
              class="btn xs"
              :class="{ active: selectedItem.id.trim() === demoId }"
              title="设为未登录预览默认打开的第一篇示例"
              @click="setAsPrimaryDemo(selectedIndex, true)"
            >
              <span>{{ selectedItem.id.trim() === demoId && selectedIndex === 0 ? '已置顶默认' : '置顶为默认' }}</span>
            </button>
            <button
              type="button"
              class="btn xs danger"
              title="删除当前示例"
              :disabled="items.length <= 1"
              @click="askDeleteItem(selectedIndex)"
            >
              <IconSvg name="trash" :size="11" />
              <span>删除</span>
            </button>
          </div>
        </div>

        <div v-if="selectedItem" class="p-body form-body">
          <div class="meta-grid">
            <label class="field span-2">
              <span class="field-label">标题</span>
              <input
                v-model="selectedItem.title"
                class="inp"
                maxlength="240"
                placeholder="输入展示在知乎探索列表和正文顶部的标题"
              />
            </label>

            <label class="field">
              <span class="field-label">作者署名</span>
              <input
                v-model="selectedItem.author"
                class="inp"
                maxlength="100"
                placeholder="例如 VoxFigura 示例导读"
              />
            </label>

            <div class="field">
              <span class="field-label">内容类型</span>
              <CustomSelect
                :model-value="selectedItem.type"
                :options="typeOptions"
                size="sm"
                aria-label="内容类型"
                @update:model-value="updateSelectedType"
              />
            </div>

            <label class="field">
              <span class="field-label">唯一标识 ID（需以 curated: 开头）</span>
              <input
                v-model="selectedItem.id"
                class="inp mono"
                spellcheck="false"
                placeholder="curated:example-id"
                @blur="onIdBlur"
              />
            </label>

            <label class="field">
              <span class="field-label">知乎参考链接</span>
              <div class="url-row">
                <input
                  v-model="selectedItem.url"
                  class="inp"
                  type="url"
                  placeholder="https://www.zhihu.com/..."
                />
                <a
                  v-if="selectedItem.url.trim()"
                  :href="selectedItem.url.trim()"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="btn sm icon-only"
                  title="在新标签页打开该链接"
                >
                  <IconSvg name="external-link" :size="11" />
                </a>
              </div>
            </label>
          </div>

          <div class="editor-toolbar">
            <div class="seg" role="group" aria-label="正文编辑模式">
              <button
                type="button"
                :class="{ active: editMode === 'paragraphs' }"
                @click="editMode = 'paragraphs'"
              >
                按段落编辑
              </button>
              <button
                type="button"
                :class="{ active: editMode === 'raw' }"
                @click="editMode = 'raw'"
              >
                全文纯文本
              </button>
            </div>
            <span class="muted hint-inline">方括号 [IPA] 会自动转为可点击听音按钮，空行分隔段落</span>
          </div>

          <!-- Quick IPA & VoQS Insert Palette -->
          <div class="snippet-bar" aria-label="快捷插入音标与发声态模板">
            <div class="snippet-row">
              <button
                v-for="item in voqsSnippets"
                :key="item.label"
                type="button"
                class="btn xs ipa-font"
                :title="item.title"
                @mousedown.prevent
                @click="insertAroundSelection(item.before, item.after, item.fallback)"
              >
                {{ item.label }}
              </button>
            </div>
            <div class="snippet-row">
              <button
                v-for="sym in ipaQuickSymbols"
                :key="sym"
                type="button"
                class="btn xs ipa-font"
                :title="`插入符号 ${sym}`"
                @mousedown.prevent
                @click="insertAroundSelection(sym, '')"
              >
                {{ sym }}
              </button>
            </div>
          </div>

          <!-- Paragraph-by-paragraph editing -->
          <div v-if="editMode === 'paragraphs'" class="paragraph-stack">
            <div v-for="(para, pIdx) in paragraphs" :key="pIdx" class="paragraph-card">
              <div class="paragraph-head">
                <span class="muted mono">第 {{ pIdx + 1 }} 段</span>
                <div class="paragraph-actions">
                  <button
                    type="button"
                    class="btn xs icon-only"
                    title="上移此段"
                    :disabled="pIdx === 0"
                    @click="moveParagraph(pIdx, -1)"
                  >
                    <IconSvg name="chevron-up" :size="10" />
                  </button>
                  <button
                    type="button"
                    class="btn xs icon-only"
                    title="下移此段"
                    :disabled="pIdx === paragraphs.length - 1"
                    @click="moveParagraph(pIdx, 1)"
                  >
                    <IconSvg name="chevron-down" :size="10" />
                  </button>
                  <button
                    type="button"
                    class="btn xs"
                    title="在下方新增一段"
                    @click="insertParagraphAfter(pIdx)"
                  >
                    <IconSvg name="plus" :size="10" />
                    <span>插段</span>
                  </button>
                  <button
                    type="button"
                    class="btn xs danger icon-only"
                    title="删除此段"
                    @click="removeParagraph(pIdx)"
                  >
                    <IconSvg name="trash" :size="10" />
                  </button>
                </div>
              </div>
              <textarea
                :value="para"
                class="inp paragraph-textarea"
                rows="4"
                placeholder="输入本段说明与 [严式音标]…"
                @focus="trackTextareaFocus($event, pIdx)"
                @input="updateParagraph(pIdx, ($event.target as HTMLTextAreaElement).value)"
              />
            </div>
          </div>

          <!-- Full raw text editing -->
          <div v-else class="raw-editor-wrap">
            <textarea
              ref="rawTextareaRef"
              v-model="selectedItem.summary"
              class="inp raw-textarea"
              placeholder="用空行分隔段落，方括号内写严式国际音标如 [swan⁵¹]…"
              @focus="trackTextareaFocus($event, null)"
            />
          </div>
        </div>
      </section>

      <!-- Right: Live Reader Preview & IPA Diagnostics -->
      <section class="panel preview-panel" aria-label="实时阅读预览与音标诊断">
        <div class="p-head">
          <span>实时预览</span>
          <div class="seg" role="group" aria-label="预览模式">
            <button
              type="button"
              :class="{ active: previewMode === 'reader' }"
              @click="previewMode = 'reader'"
            >
              正文阅读
            </button>
            <button
              type="button"
              :class="{ active: previewMode === 'list' }"
              @click="previewMode = 'list'"
            >
              列表卡片
            </button>
          </div>
        </div>

        <div class="p-body preview-body">
          <template v-if="previewMode === 'reader' && selectedItem">
            <article class="preview-card">
              <div class="preview-badges">
                <span class="metric-chip">内置示例文章（未登录预览）</span>
                <span class="muted">
                  {{ typeLabelMap[selectedItem.type] }}
                  <template v-if="selectedItem.author"> · {{ selectedItem.author }}</template>
                </span>
              </div>
              <h2 class="preview-title">{{ selectedItem.title || '未命名示例' }}</h2>
              <div class="source-body preview-reader-body" v-html="selectedPreviewHtml" />
            </article>

            <div class="diagnostic-card">
              <div class="diagnostic-head">
                <strong>自动识别音标诊断</strong>
                <span class="mono muted">共 {{ selectedDiagnostics.length }} 处可点击按钮</span>
              </div>

              <div v-if="unrecognizedBrackets.length" class="diagnostic-warn">
                <IconSvg name="warn" :size="12" />
                <span>
                  以下方括号内容未被自动识别为音标（含大写字母或非 IPA 字符）：
                  <code v-for="tok in unrecognizedBrackets" :key="tok" class="diag-code">{{ tok }}</code>
                </span>
              </div>

              <div v-if="selectedDiagnostics.length" class="diagnostic-chips">
                <span
                  v-for="(diag, idx) in selectedDiagnostics"
                  :key="idx"
                  class="diag-chip"
                  :class="{ invalid: !diag.ok }"
                  :title="diag.ok ? `已解析 ${diag.phonemeCount} 个音素` : '未能切分出有效音素，请检查符号'"
                >
                  <span class="ipa-font">{{ diag.text }}</span>
                  <small class="mono">{{ diag.ok ? `${diag.phonemeCount} 音素` : '异常' }}</small>
                </span>
              </div>
              <p v-else class="muted diagnostic-empty">
                当前正文暂未检测到自动高亮的 [IPA] 音标按钮。
              </p>
            </div>
          </template>

          <template v-else>
            <div class="list-preview-shell">
              <div class="list-preview-bar">
                <strong>内置严式 IPA 示例（未登录预览）</strong>
                <span class="muted">{{ previewCardHits.length }} 条结果</span>
              </div>
              <ul class="preview-hits-list">
                <li v-for="(hit, idx) in previewCardHits" :key="hit.id + '-' + idx">
                  <button
                    type="button"
                    class="preview-hit-item"
                    :class="{ active: idx === selectedIndex }"
                    @click="selectedIndex = idx"
                  >
                    <span class="preview-hit-title">{{ hit.title || '未命名示例' }}</span>
                    <span class="preview-hit-summary">{{ previewSnippetText(hit.summary) }}</span>
                    <span class="preview-hit-meta muted">
                      {{ typeLabelMap[hit.type] }}
                      <template v-if="hit.author"> · {{ hit.author }}</template>
                    </span>
                  </button>
                </li>
              </ul>
            </div>
          </template>
        </div>
      </section>
    </main>

    <!-- Delete Confirmation Modal -->
    <div v-if="deleteConfirmIndex !== null" class="export-modal-mask" @click.self="deleteConfirmIndex = null">
      <div class="export-modal-card confirm-modal" role="dialog" aria-modal="true" aria-label="确认删除示例">
        <div class="p-head">
          <strong>确认移除该条内置示例</strong>
          <button type="button" class="btn xs icon-only" aria-label="关闭" @click="deleteConfirmIndex = null">
            <IconSvg name="close" :size="11" />
          </button>
        </div>
        <div class="p-body confirm-body">
          <p>
            即将从列表中移除「{{ items[deleteConfirmIndex]?.title || '未命名示例' }}」。在点击右上角「保存到源码」前，磁盘上的源文件不会被修改。
          </p>
          <div class="confirm-actions">
            <button type="button" class="btn sm" @click="deleteConfirmIndex = null">取消</button>
            <button type="button" class="btn sm danger" @click="confirmDeleteItem">确认移除</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Reload Confirmation Modal -->
    <div v-if="reloadConfirmOpen" class="export-modal-mask" @click.self="reloadConfirmOpen = false">
      <div class="export-modal-card confirm-modal" role="dialog" aria-modal="true" aria-label="确认重新读取源码">
        <div class="p-head">
          <strong>放弃未保存修改并重新读取？</strong>
          <button type="button" class="btn xs icon-only" aria-label="关闭" @click="reloadConfirmOpen = false">
            <IconSvg name="close" :size="11" />
          </button>
        </div>
        <div class="p-body confirm-body">
          <p>当前页面存在尚未写入源码的改动，重新读取将会覆盖这些未保存修改。</p>
          <div class="confirm-actions">
            <button type="button" class="btn sm" @click="reloadConfirmOpen = false">取消</button>
            <button type="button" class="btn sm danger" @click="confirmReload">放弃并重新读取</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.editor-shell {
  min-height: 100vh;
  height: 100vh;
  display: flex;
  flex-direction: column;
  gap: var(--gap-layout);
  padding: var(--pad-shell);
  background: var(--app);
  color: var(--text);
  font-size: 13.5px;
  box-sizing: border-box;
  overflow: hidden;
}

.editor-topbar {
  flex: none;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 9px 14px;
}

.topbar-brand,
.topbar-actions,
.head-tools,
.paragraph-actions,
.confirm-actions,
.url-row,
.list-footer {
  display: flex;
  align-items: center;
  gap: 6px;
}

.topbar-brand {
  gap: 10px;
  min-width: 0;
}

.brand-icon {
  width: 28px;
  height: 28px;
  border-radius: var(--r-ctrl);
  flex: none;
}

.brand-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.brand-copy strong {
  font-size: 1.05rem;
  line-height: 1.2;
}

.brand-copy span {
  font-size: var(--fs-micro);
}

.state-dirty {
  color: var(--warning);
  border-color: color-mix(in srgb, var(--warning) 45%, var(--panel-border));
  background: color-mix(in srgb, var(--warning) 12%, var(--panel));
}

.state-synced {
  color: var(--success);
  border-color: color-mix(in srgb, var(--success) 40%, var(--panel-border));
  background: color-mix(in srgb, var(--success) 10%, var(--panel));
}

.status-banner {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 36%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 58%, var(--panel));
  font-size: 0.916667rem;
}

.status-banner[data-kind='success'] {
  border-color: color-mix(in srgb, var(--success) 44%, var(--panel-border));
  background: color-mix(in srgb, var(--success) 12%, var(--panel));
  color: var(--success);
}

.status-banner[data-kind='danger'] {
  border-color: color-mix(in srgb, var(--danger) 48%, var(--panel-border));
  background: color-mix(in srgb, var(--danger) 12%, var(--panel));
  color: var(--danger);
}

.status-banner > span {
  flex: 1;
}

.editor-grid {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(250px, 310px) minmax(420px, 1.35fr) minmax(360px, 1fr);
  gap: var(--gap-layout);
}

.list-panel,
.form-panel,
.preview-panel {
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.list-body,
.form-body,
.preview-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow-y: auto;
  scrollbar-width: thin;
}

.filter-box {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 6px 3px 9px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  box-shadow: var(--ctrl-inset);
}

.filter-input {
  flex: 1;
  min-width: 0;
  height: var(--control-height-sm);
  border: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
}

.filter-input:focus {
  outline: none;
}

.catalog-list {
  list-style: none;
  margin: 0;
  padding: 0;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  scrollbar-width: thin;
}

.catalog-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 8px 10px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--panel) 84%, var(--sidebar));
  cursor: pointer;
  transition: border-color var(--dur-fast) var(--ease-out-expo), background var(--dur-fast) var(--ease-out-expo);
}

.catalog-item:hover {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--panel-border));
}

.catalog-item.active {
  border-color: var(--accent);
  background: var(--selected);
}

.catalog-head {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}

.catalog-order {
  flex: none;
  font-size: var(--fs-micro);
  color: var(--muted);
  padding-top: 2px;
}

.catalog-title {
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.42;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.catalog-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  font-size: var(--fs-micro);
  color: var(--muted);
}

.catalog-chip {
  padding: 0 5px;
  border-radius: var(--r-pill);
  border: var(--border-w) solid var(--panel-border);
  background: var(--panel);
  color: var(--text);
}

.default-chip {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--panel-border));
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, var(--panel));
}

.list-footer {
  flex: none;
  padding-top: 6px;
  border-top: var(--border-w) solid var(--line);
  justify-content: space-between;
}

.meta-grid {
  flex: none;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 10px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.field.span-2 {
  grid-column: 1 / -1;
}

.field-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--muted);
}

.meta-grid .inp {
  height: 32px;
  padding: 0 10px;
  font-size: 13.5px;
}

.url-row .inp {
  flex: 1;
  min-width: 0;
}

.editor-toolbar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.hint-inline {
  font-size: 12px;
}

.snippet-bar {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 60%, var(--panel));
}

.snippet-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.snippet-row .btn.xs {
  height: 26px;
  padding: 0 8px;
  font-size: 13px;
}

.ipa-font {
  font-family: var(--font-ipa);
}

.paragraph-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.paragraph-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px 10px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--panel) 88%, var(--sidebar));
}

.paragraph-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.paragraph-textarea,
.raw-textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  font-family: var(--font-ipa), var(--font-ui);
  font-size: 14.5px;
  line-height: 1.75;
  color: var(--text);
  resize: vertical;
}

.paragraph-textarea {
  min-height: 104px;
}

.raw-editor-wrap {
  flex: 1;
  min-height: 320px;
  display: flex;
}

.raw-textarea {
  flex: 1;
  min-height: 320px;
}

.preview-card,
.diagnostic-card,
.list-preview-shell {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--panel) 94%, transparent);
}

.preview-badges {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 12px;
}

.preview-title {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  line-height: 1.48;
}

.preview-reader-body {
  display: block;
  white-space: pre-line;
  font-size: 14.5px;
  line-height: 1.85;
  color: var(--text);
  overflow-wrap: anywhere;
}

.source-body :deep(.source-sound) {
  display: inline-flex;
  align-items: center;
  vertical-align: baseline;
  gap: 3px;
  padding: 1px 6px;
  margin: 0 2px;
  border-radius: var(--r-ctrl);
  color: var(--accent);
  font: inherit;
  font-family: var(--font-ipa);
  line-height: 1.45;
  background: color-mix(in srgb, var(--selected) 72%, transparent);
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 32%, transparent);
}

.diagnostic-head,
.list-preview-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.diagnostic-warn {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 6px 8px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid color-mix(in srgb, var(--warning) 44%, var(--panel-border));
  background: color-mix(in srgb, var(--warning) 10%, var(--panel));
  color: var(--warning);
  font-size: var(--fs-micro);
  line-height: 1.5;
}

.diag-code {
  display: inline-block;
  margin: 0 3px;
  padding: 0 4px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--warning) 16%, var(--panel));
  font-family: var(--font-mono);
}

.diagnostic-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.diag-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 7px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid color-mix(in srgb, var(--success) 38%, var(--panel-border));
  background: color-mix(in srgb, var(--success) 9%, var(--panel));
  font-size: 0.9rem;
}

.diag-chip small {
  color: var(--success);
  font-size: var(--fs-micro);
}

.diag-chip.invalid {
  border-color: color-mix(in srgb, var(--danger) 50%, var(--panel-border));
  background: color-mix(in srgb, var(--danger) 12%, var(--panel));
}

.diag-chip.invalid small {
  color: var(--danger);
}

.diagnostic-empty {
  margin: 0;
  font-size: var(--fs-micro);
}

.preview-hits-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 6px;
}

.preview-hit-item {
  width: 100%;
  display: grid;
  gap: 4px;
  padding: 8px 10px;
  text-align: left;
  color: var(--text);
  border: var(--border-w) solid var(--panel-border);
  border-radius: var(--r-ctrl);
  background: var(--ctrl-bg);
  cursor: pointer;
}

.preview-hit-item.active,
.preview-hit-item:hover {
  border-color: var(--accent);
  background: var(--selected);
}

.preview-hit-title {
  font-weight: 600;
  line-height: 1.4;
}

.preview-hit-summary {
  font-size: 0.85rem;
  line-height: 1.4;
  color: var(--muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.preview-hit-meta {
  font-size: var(--fs-micro);
}

.confirm-modal {
  width: min(420px, calc(100vw - 32px));
}

.confirm-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.confirm-body p {
  margin: 0;
  line-height: 1.6;
}

.confirm-actions {
  justify-content: flex-end;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

@media (max-width: 1180px) {
  .editor-shell {
    height: auto;
    overflow: auto;
  }

  .editor-grid {
    grid-template-columns: 1fr;
  }
}
</style>
