<script setup lang="ts">
import { computed } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import {
  cloneReadingLayerFilter,
  createDefaultReadingLayerFilter,
  isDefaultReadingLayerFilter,
  type BookReadingTagSummary,
  type ReadingEraPref,
  type ReadingLayerFilter,
  type ReadingRegisterPref,
} from '@/data/reading-layer-filter';
import { readingTagLabel } from '@/data/reading-layer-ui';
import { t } from '@/i18n';

const props = withDefaults(
  defineProps<{
    summary: BookReadingTagSummary;
    filter: ReadingLayerFilter;
    bookLabel?: string;
    legacyCount?: number;
    refreshing?: boolean;
    compact?: boolean;
  }>(),
  {
    bookLabel: '',
    legacyCount: 0,
    refreshing: false,
    compact: false,
  },
);

const emit = defineEmits<{
  'update:filter': [next: ReadingLayerFilter];
  'refresh-tags': [];
}>();

const hasFilterControls = computed(
  () =>
    props.summary.hasRegisterAxis ||
    props.summary.hasEraAxis ||
    props.summary.availableExcludeTags.length > 0 ||
    props.summary.customTags.length > 0,
);

const hasActiveFilter = computed(() => !isDefaultReadingLayerFilter(props.filter));
const hasDirectionalAxis = computed(
  () => props.filter.register !== 'all' || props.filter.era !== 'all',
);

const registerCounts = computed(() => ({
  wen: (props.summary.counts.wen ?? 0) + (props.summary.counts.written ?? 0),
  bai: (props.summary.counts.bai ?? 0) + (props.summary.counts.colloquial ?? 0),
}));

const eraCounts = computed(() => ({
  old: props.summary.counts.old ?? 0,
  new: props.summary.counts.new ?? 0,
}));

function setRegister(next: ReadingRegisterPref): void {
  const updated = cloneReadingLayerFilter(props.filter);
  updated.register = next;
  emit('update:filter', updated);
}

function setEra(next: ReadingEraPref): void {
  const updated = cloneReadingLayerFilter(props.filter);
  updated.era = next;
  emit('update:filter', updated);
}

function toggleHideOpposing(): void {
  const updated = cloneReadingLayerFilter(props.filter);
  updated.hideOpposing = !updated.hideOpposing;
  emit('update:filter', updated);
}

function toggleExcludeTag(tag: string): void {
  const updated = cloneReadingLayerFilter(props.filter);
  const idx = updated.excludeTags.indexOf(tag);
  if (idx >= 0) updated.excludeTags.splice(idx, 1);
  else updated.excludeTags.push(tag);
  emit('update:filter', updated);
}

function resetFilter(): void {
  emit('update:filter', createDefaultReadingLayerFilter());
}
</script>

<template>
  <div
    v-if="hasFilterControls || legacyCount > 0"
    class="rlf-bar"
    :class="{ 'is-compact': compact }"
    role="region"
    :aria-label="t('research.readingFilter.barAria')"
  >
    <span class="rlf-head">
      <IconSvg name="layers" :size="11" />
      <span>{{ t('research.readingFilter.head') }}</span>
      <span v-if="bookLabel" class="rlf-book-name">{{ bookLabel }}</span>
    </span>

    <template v-if="hasFilterControls">
      <div
        v-if="summary.hasRegisterAxis"
        class="seg rlf-seg"
        role="group"
        :aria-label="t('research.readingFilter.registerAria')"
      >
        <button
          type="button"
          :class="{ active: filter.register === 'all' }"
          :aria-pressed="filter.register === 'all'"
          @click="setRegister('all')"
        >
          {{ t('research.readingFilter.all') }}
        </button>
        <button
          type="button"
          :class="{ active: filter.register === 'wen' }"
          :aria-pressed="filter.register === 'wen'"
          :title="t('research.readingFilter.wenTitle', { count: registerCounts.wen })"
          @click="setRegister('wen')"
        >
          {{ t('research.readingFilter.wenBtn') }}
        </button>
        <button
          type="button"
          :class="{ active: filter.register === 'bai' }"
          :aria-pressed="filter.register === 'bai'"
          :title="t('research.readingFilter.baiTitle', { count: registerCounts.bai })"
          @click="setRegister('bai')"
        >
          {{ t('research.readingFilter.baiBtn') }}
        </button>
      </div>

      <div
        v-if="summary.hasEraAxis"
        class="seg rlf-seg"
        role="group"
        :aria-label="t('research.readingFilter.eraAria')"
      >
        <button
          type="button"
          :class="{ active: filter.era === 'all' }"
          :aria-pressed="filter.era === 'all'"
          @click="setEra('all')"
        >
          {{ t('research.readingFilter.all') }}
        </button>
        <button
          type="button"
          :class="{ active: filter.era === 'old' }"
          :aria-pressed="filter.era === 'old'"
          :title="t('research.readingFilter.oldTitle', { count: eraCounts.old })"
          @click="setEra('old')"
        >
          {{ t('research.readingFilter.oldBtn') }}
        </button>
        <button
          type="button"
          :class="{ active: filter.era === 'new' }"
          :aria-pressed="filter.era === 'new'"
          :title="t('research.readingFilter.newTitle', { count: eraCounts.new })"
          @click="setEra('new')"
        >
          {{ t('research.readingFilter.newBtn') }}
        </button>
      </div>

      <button
        v-if="hasDirectionalAxis"
        type="button"
        class="btn xs"
        :class="{ active: filter.hideOpposing }"
        :aria-pressed="filter.hideOpposing"
        :title="filter.hideOpposing ? t('research.readingFilter.hideOpposingOnTitle') : t('research.readingFilter.hideOpposingOffTitle')"
        @click="toggleHideOpposing"
      >
        {{ filter.hideOpposing ? t('research.readingFilter.hideOpposingOn') : t('research.readingFilter.hideOpposingOff') }}
      </button>

      <div
        v-if="summary.availableExcludeTags.length > 0 || summary.customTags.length > 0"
        class="rlf-excludes"
        role="group"
        :aria-label="t('research.readingFilter.excludeAria')"
      >
        <button
          v-for="tag in summary.availableExcludeTags"
          :key="tag"
          type="button"
          class="btn xs"
          :class="{ active: filter.excludeTags.includes(tag) }"
          :aria-pressed="filter.excludeTags.includes(tag)"
          :title="t('research.readingFilter.excludeTagTitle', { tag: readingTagLabel(tag), count: summary.counts[tag] ?? 0 })"
          @click="toggleExcludeTag(tag)"
        >
          {{ t('research.readingFilter.excludeTagBtn', { tag: readingTagLabel(tag) }) }}
        </button>
        <button
          v-for="tag in summary.customTags"
          :key="'custom:' + tag"
          type="button"
          class="btn xs"
          :class="{ active: filter.excludeTags.includes(tag) }"
          :aria-pressed="filter.excludeTags.includes(tag)"
          :title="t('research.readingFilter.excludeTagTitle', { tag, count: summary.counts[tag] ?? 0 })"
          @click="toggleExcludeTag(tag)"
        >
          {{ t('research.readingFilter.excludeTagBtn', { tag }) }}
        </button>
      </div>

      <button
        v-if="hasActiveFilter"
        type="button"
        class="btn xs"
        :title="t('research.readingFilter.resetTitle')"
        @click="resetFilter"
      >
        {{ t('common.reset') }}
      </button>
    </template>

    <template v-else-if="legacyCount > 0">
      <span class="rlf-legacy-hint muted">{{ t('research.readingFilter.legacyHint') }}</span>
      <button
        type="button"
        class="btn xs primary"
        :disabled="refreshing"
        @click="emit('refresh-tags')"
      >
        <IconSvg name="refresh" :size="11" />
        <span>{{ refreshing ? t('research.readingFilter.refreshingBtn') : t('research.readingFilter.refreshBtn') }}</span>
      </button>
    </template>
  </div>
</template>

<style scoped>
.rlf-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  padding: 5px 9px;
  background: color-mix(in srgb, var(--panel) 84%, var(--sidebar));
  border: 1px solid var(--border);
  border-radius: var(--r-ctrl);
}

.rlf-bar.is-compact {
  padding: 5px 7px;
  gap: 5px 6px;
}

.rlf-head {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--fs-micro);
  font-weight: 600;
  color: var(--muted);
  white-space: nowrap;
}

.rlf-book-name {
  color: var(--text);
  font-weight: 600;
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.rlf-seg {
  display: inline-flex;
}

.rlf-seg > button {
  min-height: var(--control-height-xs);
  padding: 0 7px;
  font-size: var(--control-font-size-xs);
  white-space: nowrap;
}

.rlf-excludes {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.rlf-legacy-hint {
  font-size: var(--fs-micro);
}
</style>
