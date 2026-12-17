<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  CREDITS_CATEGORIES,
  METHOD_REFERENCES,
  getCreditsCategoryLabel,
  getCreditsSubgroupLabel,
  getLocalizedReferenceModule,
  type CreditsCategoryId,
  type MethodReference,
} from '@/data/references';
import { currentLocale, t } from '@/i18n';
import { useWorkbenchStore } from '@/stores/workbench';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import IconSvg from '@/components/common/IconSvg.vue';

defineProps<{ inline?: boolean }>();
const store = useWorkbenchStore();

const query = ref('');
const categoryFilter = ref<'all' | CreditsCategoryId>('all');
const moduleFilter = ref<string>('ALL');

const MODULE_DISPLAY_ORDER: readonly string[] = [
  '核心引擎与模型',
  '工作台与基础架构',
  '语音合成',
  '国际音标表 Plus',
  '声道动态重建',
  '发声调音台',
  '声道连续统',
  '发音词典管理',
  '发音探索',
  '编曲',
  '剪辑',
  '发音卡工坊',
];

function displayModuleLabel(raw: string): string {
  return getLocalizedReferenceModule(raw);
}

const allModules = computed<SelectOption[]>(() => {
  const countsMap = new Map<string, number>();
  for (const r of METHOD_REFERENCES) {
    for (const m of r.modules) {
      countsMap.set(m, (countsMap.get(m) ?? 0) + 1);
    }
  }
  const sorted = [...countsMap.keys()].sort((a, b) => {
    const ia = MODULE_DISPLAY_ORDER.indexOf(a);
    const ib = MODULE_DISPLAY_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b, currentLocale.value);
  });
  return [
    { value: 'ALL', label: t('modal.ref.allModules', { count: METHOD_REFERENCES.length }) },
    ...sorted.map((m) => ({ value: m, label: `${displayModuleLabel(m)} (${countsMap.get(m) ?? 0})` })),
  ];
});

const counts = computed(() => {
  let academic = 0;
  let software = 0;
  const byCat: Record<string, number> = {};
  for (const r of METHOD_REFERENCES) {
    if (r.acknowledgement_group === 'academic') academic += 1;
    else software += 1;
    byCat[r.category] = (byCat[r.category] ?? 0) + 1;
  }
  return { total: METHOD_REFERENCES.length, academic, software, byCat };
});

const categoryTabs = computed(() => {
  void currentLocale.value;
  return CREDITS_CATEGORIES.map((c) => ({
    id: c.id,
    label: c.label,
    count: counts.value.byCat[c.id] ?? 0,
  }));
});

const filtered = computed(() => {
  void currentLocale.value;
  const q = query.value.trim().toLowerCase();
  return METHOD_REFERENCES.filter((r) => {
    if (categoryFilter.value !== 'all' && r.category !== categoryFilter.value) return false;
    if (moduleFilter.value !== 'ALL' && !r.modules.includes(moduleFilter.value)) return false;
    if (!q) return true;
    const subgroupLabel = getCreditsSubgroupLabel(r.subgroup);
    const hay = `${r.id} ${r.title} ${r.authors} ${r.modules.join(' ')} ${subgroupLabel} ${r.citation} ${r.bibtexKey} ${r.license} ${r.reference_note}`.toLowerCase();
    return hay.includes(q);
  }).sort((a, b) => (b.importance ?? 0) - (a.importance ?? 0));
});

function formatGb7714(r: MethodReference): string {
  if (r.citation && r.citation.trim()) return r.citation.trim();
  const url = r.links[0]?.url ?? Object.values(r.urls)[0] ?? '';
  return `${r.authors || 'Contributors'}. ${r.title}[EB/OL]${url ? `. ${url}` : ''}.`;
}

async function copyCitation(r: MethodReference): Promise<void> {
  const txt = formatGb7714(r);
  try {
    await navigator.clipboard.writeText(txt);
    store.pushToast(t('modal.ref.copiedOne', { id: r.id }), 'success', 2200);
  } catch {
    store.pushToast(t('modal.ref.copyManual'), 'warning');
  }
}

async function copyBibtex(r: MethodReference): Promise<void> {
  if (!r.bibtex) return;
  try {
    await navigator.clipboard.writeText(r.bibtex);
    store.pushToast(t('modal.ref.copiedBibtex', { id: r.id }), 'success', 2200);
  } catch {
    store.pushToast(t('modal.ref.copyManual'), 'warning');
  }
}

async function copyAllFiltered(): Promise<void> {
  const txt = filtered.value.map((r, i) => `[${i + 1}] ${formatGb7714(r)}`).join('\n');
  try {
    await navigator.clipboard.writeText(txt);
    store.pushToast(t('modal.ref.copiedMany', { count: filtered.value.length }), 'success', 2400);
  } catch {
    store.pushToast(t('modal.ref.copyFailed'), 'warning');
  }
}

function close(): void {
  store.referencesModalOpen.value = false;
}
</script>

<template>
  <Teleport to="body" :disabled="inline">
    <div
      v-if="inline || store.referencesModalOpen.value"
      :class="inline ? 'references-inline' : 'export-modal-mask'"
      :role="inline ? 'region' : 'dialog'"
      :aria-modal="inline ? undefined : true"
      :aria-label="t('modal.ref.aria')"
      @click.self="!inline && close()"
    >
      <div class="export-modal-card ref-modal-card">
        <div class="p-head">
          <span style="display: flex; align-items: center; gap: 8px">
            <strong>{{ t('modal.ref.title') }}</strong>
            <span class="tree-tag">{{ t('modal.ref.summaryTag', { total: counts.total, academic: counts.academic, software: counts.software }) }}</span>
          </span>
          <button v-if="!inline" type="button" class="btn xs icon-only" :title="t('common.close')" @click="close">
            <IconSvg name="close" :size="13" />
          </button>
        </div>

        <div class="ref-toolbar">
          <div class="seg ref-cat-seg">
            <button type="button" :class="{ active: categoryFilter === 'all' }" @click="categoryFilter = 'all'">
              {{ t('modal.ref.tabAll', { count: counts.total }) }}
            </button>
            <button
              v-for="tab in categoryTabs"
              :key="tab.id"
              type="button"
              :class="{ active: categoryFilter === tab.id }"
              @click="categoryFilter = tab.id"
            >
              {{ tab.label }} ({{ tab.count }})
            </button>
          </div>

          <CustomSelect
            size="sm"
            style="width: 190px"
            :min-menu-width="210"
            :model-value="moduleFilter"
            :options="allModules"
            @update:model-value="(v) => (moduleFilter = String(v))"
          />

          <input
            v-model="query"
            class="inp"
            style="flex: 1; min-width: 160px; height: 24px"
            :placeholder="t('modal.ref.searchPlaceholder')"
          />

          <button type="button" class="btn sm primary" @click="copyAllFiltered">
            <IconSvg name="copy" :size="12" />
            <span>{{ t('modal.ref.copyFiltered', { count: filtered.length }) }}</span>
          </button>
        </div>

        <div class="p-body ref-list-body">
          <div v-if="filtered.length === 0" class="muted" style="text-align: center; padding: 32px 0">
            {{ t('modal.ref.empty') }}
          </div>

          <article v-for="item in filtered" :key="item.id" class="ref-row">
            <div class="ref-row-top">
              <div style="display: flex; align-items: center; gap: 6px; min-width: 0; flex-wrap: wrap">
                <span class="mono muted" style="font-size: 0.833333rem">{{ item.id }}</span>
                <span class="tree-tag">{{ getCreditsCategoryLabel(item.category) }}</span>
                <span v-for="m in item.modules" :key="m" class="ref-mod-pill mono">{{ displayModuleLabel(m) }}</span>
                <span v-if="item.license" class="ref-lic-pill mono">{{ item.license }}</span>
              </div>
              <div class="ref-row-actions">
                <button type="button" class="btn xs" @click="copyCitation(item)">
                  <IconSvg name="copy" :size="11" />
                  <span>{{ t('modal.ref.copyCitation') }}</span>
                </button>
                <button v-if="item.bibtex" type="button" class="btn xs" @click="copyBibtex(item)">
                  <IconSvg name="copy" :size="11" />
                  <span>{{ t('modal.ref.copyBibtex') }}</span>
                </button>
              </div>
            </div>

            <h4 class="ref-title selectable">{{ item.title }}</h4>
            <div v-if="item.authors" class="muted selectable" style="font-size: 0.883333rem">{{ t('modal.ref.authorsPrefix', { authors: item.authors }) }}</div>
            <div class="ref-cite selectable">{{ formatGb7714(item) }}</div>
            <div v-if="item.reference_note" class="muted" style="font-size: 0.866667rem">{{ item.reference_note }}</div>

            <div v-if="item.links.length > 0" class="ref-links">
              <a
                v-for="(lnk, idx) in item.links"
                :key="`${lnk.kind}-${idx}`"
                :href="lnk.url"
                target="_blank"
                rel="noopener noreferrer"
                class="ref-link-item"
              >
                <span>{{ lnk.label }}</span>
                <IconSvg name="external-link" :size="10" />
              </a>
            </div>
          </article>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.ref-modal-card {
  width: 880px;
  max-width: 96vw;
  height: 84vh;
}

.ref-toolbar {
  flex: none;
  padding: 9px 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  border-bottom: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 45%, transparent);
}

.ref-list-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
}

.ref-row {
  border: var(--border-w, 1px) solid var(--panel-border);
  border-radius: var(--r-ctrl);
  padding: 9px 11px;
  background: color-mix(in srgb, var(--app) 62%, transparent);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ref-row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ref-title {
  margin: 0;
  font-size: 1.016667rem;
  color: var(--text);
}

.ref-cat-seg {
  flex-wrap: wrap;
}

.ref-row-actions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.ref-cite {
  font-size: 0.9rem;
  line-height: 1.55;
  padding: 4px 8px;
  border-left: 2px solid var(--accent);
  background: color-mix(in srgb, var(--panel) 72%, transparent);
  border-radius: 0 4px 4px 0;
  white-space: pre-line;
}

.ref-mod-pill,
.ref-lic-pill {
  font-size: 0.791667rem;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--panel) 80%, transparent);
  color: var(--muted);
}

.ref-links {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 2px;
}

.ref-link-item {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 0.866667rem;
}
.references-inline .ref-modal-card { width:100%; max-width:none; height:auto; max-height:none; position:static; margin:0; box-sizing:border-box; }
.references-inline .ref-list-body { overflow:visible; }
</style>
