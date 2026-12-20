<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Clip, Syllable } from '@vocalcut/core';
import IconSvg from '@/components/common/IconSvg.vue';
import {
  BATCH_CODA_CHIPS,
  BATCH_ONSET_CHIPS,
  BATCH_RIME_CHIPS,
  BATCH_SYLLABLE_CHIPS,
  PHONEME_BATCH_PRESETS,
  type OnsetBoundaryPolicy,
  type OnsetDeleteTimingMode,
  type PhonemeBatchOperation,
  type PhonemeBatchPreset,
  type PhonemeBatchTab,
} from '@/components/studio/arranger-phoneme-batch';
import {
  countBatchableClipSyllables,
  planClipPhonemeBatchTransform,
  type ClipBatchTransformPlan,
} from './clip-phoneme-batch';
import { t } from '@/i18n';

const props = defineProps<{
  clip: Clip | null;
  speaker: string;
  selectedSyllableIds: readonly string[];
  originalSnapshots: ReadonlyMap<string, Syllable>;
  hasTimingConstraintHint?: boolean;
  canReverseAudio?: boolean;
  isPlayingReversed?: boolean;
  reversingAudioBusy?: boolean;
}>();

const emit = defineEmits<{
  close: [];
  apply: [payload: {
    operation: PhonemeBatchOperation;
    scope: 'selection' | 'all';
    targetSyllableIds?: ReadonlySet<string>;
    plan: Extract<ClipBatchTransformPlan, { ok: true }>;
  }];
  restore: [payload: {
    scope: 'selection' | 'all';
    targetSyllableIds?: ReadonlySet<string>;
  }];
  reversePhonemes: [payload: {
    scope: 'selection' | 'all';
    targetSyllableIds?: ReadonlySet<string>;
  }];
  toggleReverseAudio: [];
}>();

const rootEl = ref<HTMLDivElement | null>(null);
defineExpose({ rootEl });

const scope = ref<'selection' | 'all'>('all');
const tab = ref<PhonemeBatchTab>('onset');
const onsetAction = ref<'delete' | 'replace'>('delete');
const onsetBoundary = ref<OnsetBoundaryPolicy>('consonant_only');
const onsetTimingMode = ref<OnsetDeleteTimingMode>('fill_note');
const onsetReplacement = ref('m');
const includeZeroOnset = ref(true);
const preserveManualBoundaries = ref(true);

const rimeAction = ref<'replace_rime' | 'keep_nucleus_only' | 'delete_coda' | 'replace_coda'>('replace_rime');
const rimeReplacement = ref('a');
const rimeKeepMedial = ref(false);
const codaReplacement = ref('n');

const syllableAction = ref<'replace_syllable' | 'mute_syllable'>('replace_syllable');
const syllableReplacement = ref('a');

const totalBatchableCount = computed(() => countBatchableClipSyllables(props.clip, props.originalSnapshots));

const validSelectedIds = computed<string[]>(() => {
  if (!props.clip || !props.selectedSyllableIds.length) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of props.selectedSyllableIds) {
    if (seen.has(id)) continue;
    const syl = props.clip.syllables[id];
    if (!syl) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
});

const hasSelectionScopeOption = computed(() =>
  validSelectedIds.value.length > 0 && validSelectedIds.value.length < totalBatchableCount.value,
);

// Auto-default scope on mount / selection change:
// multi-syllable selection -> selection scope; single-click focus -> whole track (with 1-click toggle available).
watch(
  () => [validSelectedIds.value.length, totalBatchableCount.value] as const,
  ([selCount, totalCount]) => {
    if (selCount > 1 && selCount < totalCount) {
      scope.value = 'selection';
    } else if (selCount === 0 || selCount >= totalCount) {
      scope.value = 'all';
    }
  },
  { immediate: true },
);

const effectiveScope = computed<'selection' | 'all'>(() =>
  hasSelectionScopeOption.value ? scope.value : 'all',
);

const targetIdSet = computed<ReadonlySet<string> | undefined>(() =>
  effectiveScope.value === 'selection' && validSelectedIds.value.length > 0
    ? new Set(validSelectedIds.value)
    : undefined,
);

const currentOperation = computed<PhonemeBatchOperation>(() => {
  if (tab.value === 'onset') {
    if (onsetAction.value === 'delete') {
      return {
        kind: 'delete_onset',
        boundary: onsetBoundary.value,
        timingMode: onsetTimingMode.value,
      };
    }
    return {
      kind: 'replace_onset',
      replacementIpa: onsetReplacement.value,
      boundary: onsetBoundary.value,
      includeZeroOnset: includeZeroOnset.value,
      preserveEqualLengthBoundaries: preserveManualBoundaries.value,
    };
  }
  if (tab.value === 'rime') {
    if (rimeAction.value === 'replace_rime') {
      return { kind: 'replace_rime', replacementIpa: rimeReplacement.value, keepMedial: rimeKeepMedial.value };
    }
    if (rimeAction.value === 'keep_nucleus_only') {
      return { kind: 'keep_nucleus_only', splitMergedDiphthong: true };
    }
    if (rimeAction.value === 'delete_coda') {
      return { kind: 'delete_coda', splitMergedDiphthong: true };
    }
    return { kind: 'replace_coda', replacementIpa: codaReplacement.value, splitMergedDiphthong: true };
  }
  if (syllableAction.value === 'replace_syllable') {
    return { kind: 'replace_syllable', replacementIpa: syllableReplacement.value };
  }
  return { kind: 'mute_syllable' };
});

const previewPlan = computed<ClipBatchTransformPlan>(() => {
  if (!props.clip) {
    return { ok: false, error: t('research.pbatch.errNoClip') };
  }
  return planClipPhonemeBatchTransform(props.clip, currentOperation.value, {
    targetSyllableIds: targetIdSet.value,
    speaker: props.speaker,
    originalSnapshots: props.originalSnapshots,
  });
});

const restorableCount = computed(() => {
  if (!props.clip || props.originalSnapshots.size === 0) return 0;
  const targets = targetIdSet.value;
  let count = 0;
  for (const id of props.clip.syllable_order) {
    if (targets && !targets.has(id)) continue;
    if (props.originalSnapshots.has(id)) count++;
  }
  return count;
});

function selectPreset(preset: PhonemeBatchPreset): void {
  tab.value = preset.tab;
  const op = preset.operation;
  if (op.kind === 'delete_onset') {
    onsetAction.value = 'delete';
    onsetBoundary.value = op.boundary;
    onsetTimingMode.value = op.timingMode;
  } else if (op.kind === 'replace_onset') {
    onsetAction.value = 'replace';
    onsetReplacement.value = op.replacementIpa;
    onsetBoundary.value = op.boundary;
    includeZeroOnset.value = op.includeZeroOnset;
  } else if (op.kind === 'replace_syllable') {
    syllableAction.value = 'replace_syllable';
    syllableReplacement.value = op.replacementIpa;
  } else if (op.kind === 'replace_rime') {
    rimeAction.value = 'replace_rime';
    rimeReplacement.value = op.replacementIpa;
    rimeKeepMedial.value = op.keepMedial;
  } else if (op.kind === 'keep_nucleus_only') {
    rimeAction.value = 'keep_nucleus_only';
  } else if (op.kind === 'delete_coda') {
    rimeAction.value = 'delete_coda';
  } else if (op.kind === 'replace_coda') {
    rimeAction.value = 'replace_coda';
    codaReplacement.value = op.replacementIpa;
  } else if (op.kind === 'mute_syllable') {
    syllableAction.value = 'mute_syllable';
  }
}

function isPresetActive(preset: PhonemeBatchPreset): boolean {
  const cur = currentOperation.value;
  const op = preset.operation;
  if (cur.kind !== op.kind) return false;
  if (cur.kind === 'delete_onset' && op.kind === 'delete_onset') {
    return cur.boundary === op.boundary && cur.timingMode === op.timingMode;
  }
  if (cur.kind === 'replace_onset' && op.kind === 'replace_onset') {
    return cur.replacementIpa.trim() === op.replacementIpa && cur.boundary === op.boundary;
  }
  if (cur.kind === 'replace_syllable' && op.kind === 'replace_syllable') {
    return cur.replacementIpa.trim() === op.replacementIpa;
  }
  if (cur.kind === 'replace_rime' && op.kind === 'replace_rime') {
    return cur.replacementIpa.trim() === op.replacementIpa && cur.keepMedial === op.keepMedial;
  }
  return true;
}

const BATCH_TABS: ReadonlyArray<{ id: PhonemeBatchTab; label: () => string }> = [
  { id: 'onset', label: () => t('studio.arranger.pb.tabOnset') },
  { id: 'rime', label: () => t('studio.arranger.pb.tabRime') },
  { id: 'syllable', label: () => t('studio.arranger.pb.tabSyllable') },
];

const RIME_ACTIONS: ReadonlyArray<{ id: typeof rimeAction.value; label: () => string }> = [
  { id: 'replace_rime', label: () => t('studio.arranger.pb.replaceRime') },
  { id: 'keep_nucleus_only', label: () => t('studio.arranger.pb.nucleusOnly') },
  { id: 'delete_coda', label: () => t('studio.arranger.pb.deleteCoda') },
  { id: 'replace_coda', label: () => t('studio.arranger.pb.replaceCoda') },
];

function onApply(): void {
  const plan = previewPlan.value;
  if (!plan.ok || plan.changedCount === 0) return;
  emit('apply', {
    operation: currentOperation.value,
    scope: effectiveScope.value,
    targetSyllableIds: targetIdSet.value,
    plan,
  });
}

function onRestore(): void {
  if (restorableCount.value === 0) return;
  emit('restore', {
    scope: effectiveScope.value,
    targetSyllableIds: targetIdSet.value,
  });
}

function onReversePhonemes(): void {
  if (!props.clip || totalBatchableCount.value === 0) return;
  emit('reversePhonemes', {
    scope: effectiveScope.value,
    targetSyllableIds: targetIdSet.value,
  });
}

function onToggleReverseAudio(): void {
  if (!props.canReverseAudio || props.reversingAudioBusy) return;
  emit('toggleReverseAudio');
}
</script>

<template>
  <div
    ref="rootEl"
    class="rm-pbatch-popover panel"
    role="dialog"
    :aria-label="t('studio.arranger.pb.aria')"
    @pointerdown.stop
  >
    <div class="rm-pbatch-head">
      <strong>{{ t('studio.arranger.pb.title') }}</strong>
      <button
        type="button"
        class="btn xs icon-only"
        :aria-label="t('studio.arranger.pb.closeAria')"
        @click="emit('close')"
      >
        <IconSvg name="close" :size="11" />
      </button>
    </div>

    <div class="rm-pbatch-body">
    <div class="rm-pbatch-section">
      <span class="rm-pbatch-sec-label">{{ t('research.pbatch.scopeLabel') }}</span>
      <div
        v-if="hasSelectionScopeOption"
        class="seg control-seg"
        role="group"
        :aria-label="t('studio.arranger.pb.scopeAria')"
      >
        <button
          type="button"
          :class="{ active: effectiveScope === 'selection' }"
          @click="scope = 'selection'"
        >
          {{ t('research.pbatch.scopeSelection', { count: validSelectedIds.length }) }}
        </button>
        <button
          type="button"
          :class="{ active: effectiveScope === 'all' }"
          @click="scope = 'all'"
        >
          {{ t('research.pbatch.scopeAll', { count: totalBatchableCount }) }}
        </button>
      </div>
      <div v-else class="rm-pbatch-scope-note">
        {{ t('research.pbatch.scopeTrackNote', { count: totalBatchableCount }) }}
      </div>
    </div>

    <div class="rm-pbatch-section">
      <span class="rm-pbatch-sec-label">{{ t('studio.arranger.pb.presetsAria') }}</span>
      <div class="rm-pbatch-preset-row" role="group" :aria-label="t('studio.arranger.pb.presetsAria')">
        <button
          v-for="preset in PHONEME_BATCH_PRESETS"
          :key="preset.id"
          type="button"
          class="btn xs"
          :class="{ active: isPresetActive(preset) }"
          :title="preset.title"
          @click="selectPreset(preset)"
        >
          {{ preset.label }}
        </button>
      </div>
    </div>

    <div class="rm-pbatch-section">
      <span class="rm-pbatch-sec-label">{{ t('research.pbatch.funSection') }}</span>
      <div class="rm-pbatch-fun-row" role="group" :aria-label="t('research.pbatch.funSection')">
        <button
          type="button"
          class="btn xs"
          :disabled="!clip || totalBatchableCount === 0"
          :title="t('research.pbatch.funReversePhonesTitle')"
          @click="onReversePhonemes"
        >
          <IconSvg name="shuffle" :size="11" />
          <span>{{ t('research.pbatch.funReversePhonesBtn') }}</span>
        </button>
        <button
          type="button"
          class="btn xs"
          :class="{ active: isPlayingReversed }"
          :disabled="!canReverseAudio || reversingAudioBusy"
          :title="t('research.pbatch.funReverseAudioTitle')"
          @click="onToggleReverseAudio"
        >
          <IconSvg :name="isPlayingReversed ? 'stop' : 'arrow-left'" :size="11" />
          <span>
            {{
              reversingAudioBusy
                ? t('research.pbatch.funReverseAudioBusy')
                : isPlayingReversed
                  ? t('research.pbatch.funReverseAudioStop')
                  : t('research.pbatch.funReverseAudioBtn')
            }}
          </span>
        </button>
      </div>
    </div>

    <div class="seg control-seg rm-pbatch-tabs" role="tablist" :aria-label="t('studio.arranger.pb.tabsAria')">
      <button
        v-for="item in BATCH_TABS"
        :key="item.id"
        type="button"
        role="tab"
        :aria-selected="tab === item.id"
        :class="{ active: tab === item.id }"
        @click="tab = item.id"
      >
        {{ item.label() }}
      </button>
    </div>

    <!-- Tab 1: Syllable-Initial Onset -->
    <template v-if="tab === 'onset'">
      <div class="seg control-seg" role="group" :aria-label="t('studio.arranger.pb.onsetModeAria')">
        <button
          type="button"
          :class="{ active: onsetAction === 'delete' }"
          @click="onsetAction = 'delete'"
        >
          {{ t('studio.arranger.pb.deleteOnset') }}
        </button>
        <button
          type="button"
          :class="{ active: onsetAction === 'replace' }"
          @click="onsetAction = 'replace'"
        >
          {{ t('studio.arranger.pb.replaceOnset') }}
        </button>
      </div>

      <div v-if="onsetAction === 'replace'" class="rm-pbatch-input-block">
        <div class="rm-pbatch-inp-row">
          <span class="rm-pbatch-sec-label">{{ t('studio.arranger.pb.targetOnset') }}</span>
          <input
            v-model="onsetReplacement"
            type="text"
            class="inp ipa rm-pbatch-ipa-inp notranslate"
            translate="no"
            :placeholder="t('studio.arranger.pb.targetOnsetPlaceholder')"
            :aria-label="t('studio.arranger.pb.targetOnset')"
          />
        </div>
        <div class="rm-pbatch-chips">
          <button
            v-for="sym in BATCH_ONSET_CHIPS"
            :key="sym"
            type="button"
            class="btn xs ipa rm-pbatch-chip notranslate"
            translate="no"
            :class="{ active: onsetReplacement.trim() === sym }"
            @click="onsetReplacement = sym"
          >
            {{ sym }}
          </button>
        </div>
      </div>

      <label class="rm-pbatch-check">
        <input
          type="checkbox"
          :checked="onsetBoundary === 'consonant_only'"
          @change="onsetBoundary = ($event.target as HTMLInputElement).checked ? 'consonant_only' : 'all_pre_nucleus'"
        />
        <span>{{ t('studio.arranger.pb.preserveMedial') }}</span>
      </label>

      <label v-if="onsetAction === 'replace'" class="rm-pbatch-check">
        <input v-model="includeZeroOnset" type="checkbox" />
        <span>{{ t('studio.arranger.pb.applyZeroOnset') }}</span>
      </label>

      <label v-if="onsetAction === 'replace'" class="rm-pbatch-check">
        <input v-model="preserveManualBoundaries" type="checkbox" />
        <span>{{ t('studio.arranger.pb.preserveManual') }}</span>
      </label>

      <div v-if="onsetAction === 'delete'" class="rm-pbatch-section">
        <span class="rm-pbatch-sec-label">{{ t('studio.arranger.pb.timingPolicy') }}</span>
        <div class="seg control-seg" role="group" :aria-label="t('studio.arranger.pb.timingPolicyAria')">
          <button
            type="button"
            :class="{ active: onsetTimingMode === 'fill_note' }"
            @click="onsetTimingMode = 'fill_note'"
          >
            {{ t('research.pbatch.fillSyllable') }}
          </button>
          <button
            type="button"
            :class="{ active: onsetTimingMode === 'keep_silence_gap' }"
            @click="onsetTimingMode = 'keep_silence_gap'"
          >
            {{ t('studio.arranger.pb.keepSilence') }}
          </button>
        </div>
      </div>
    </template>

    <!-- Tab 2: Rime (medial + nucleus + coda) -->
    <template v-else-if="tab === 'rime'">
      <div class="seg control-seg rm-pbatch-syl-seg" role="group" :aria-label="t('studio.arranger.pb.rimeModeAria')">
        <button
          v-for="item in RIME_ACTIONS"
          :key="item.id"
          type="button"
          :class="{ active: rimeAction === item.id }"
          @click="rimeAction = item.id"
        >
          {{ item.label() }}
        </button>
      </div>

      <template v-if="rimeAction === 'replace_rime'">
        <div class="rm-pbatch-input-block">
          <div class="rm-pbatch-inp-row">
            <span class="rm-pbatch-sec-label">{{ t('studio.arranger.pb.targetRime') }}</span>
            <input
              v-model="rimeReplacement"
              type="text"
              class="inp ipa rm-pbatch-ipa-inp notranslate"
              translate="no"
              :placeholder="t('studio.arranger.pb.targetRimePlaceholder')"
              :aria-label="t('studio.arranger.pb.targetRime')"
            />
          </div>
          <div class="rm-pbatch-chips">
            <button
              v-for="sym in BATCH_RIME_CHIPS"
              :key="sym"
              type="button"
              class="btn xs ipa rm-pbatch-chip notranslate"
              translate="no"
              :class="{ active: rimeReplacement.trim() === sym }"
              @click="rimeReplacement = sym"
            >
              {{ sym }}
            </button>
          </div>
        </div>
        <label class="rm-pbatch-check">
          <input v-model="rimeKeepMedial" type="checkbox" />
          <span>{{ t('studio.arranger.pb.keepMedialRime') }}</span>
        </label>
        <p class="rm-pbatch-hint">{{ t('studio.arranger.pb.rimeHint') }}</p>
      </template>

      <div v-else-if="rimeAction === 'replace_coda'" class="rm-pbatch-input-block">
        <div class="rm-pbatch-inp-row">
          <span class="rm-pbatch-sec-label">{{ t('studio.arranger.pb.targetCoda') }}</span>
          <input
            v-model="codaReplacement"
            type="text"
            class="inp ipa rm-pbatch-ipa-inp notranslate"
            translate="no"
            :placeholder="t('studio.arranger.pb.targetCodaPlaceholder')"
            :aria-label="t('studio.arranger.pb.targetCoda')"
          />
        </div>
        <div class="rm-pbatch-chips">
          <button
            v-for="sym in BATCH_CODA_CHIPS"
            :key="sym"
            type="button"
            class="btn xs ipa rm-pbatch-chip notranslate"
            translate="no"
            :class="{ active: codaReplacement.trim() === sym }"
            @click="codaReplacement = sym"
          >
            {{ sym }}
          </button>
        </div>
      </div>
    </template>

    <!-- Tab 3: Whole Syllable / Mute -->
    <template v-else>
      <div class="seg control-seg rm-pbatch-syl-seg" role="group" :aria-label="t('studio.arranger.pb.sylModeAria')">
        <button
          type="button"
          :class="{ active: syllableAction === 'replace_syllable' }"
          @click="syllableAction = 'replace_syllable'"
        >
          {{ t('studio.arranger.pb.replaceSyl') }}
        </button>
        <button
          type="button"
          :class="{ active: syllableAction === 'mute_syllable' }"
          @click="syllableAction = 'mute_syllable'"
        >
          {{ t('studio.arranger.pb.muteSyl') }}
        </button>
      </div>

      <div v-if="syllableAction === 'replace_syllable'" class="rm-pbatch-input-block">
        <div class="rm-pbatch-inp-row">
          <span class="rm-pbatch-sec-label">{{ t('studio.arranger.pb.carrierSyl') }}</span>
          <input
            v-model="syllableReplacement"
            type="text"
            class="inp ipa rm-pbatch-ipa-inp notranslate"
            translate="no"
            :placeholder="t('studio.arranger.pb.carrierPlaceholder')"
            :aria-label="t('studio.arranger.pb.carrierAria')"
          />
        </div>
        <div class="rm-pbatch-chips">
          <button
            v-for="sym in BATCH_SYLLABLE_CHIPS"
            :key="sym"
            type="button"
            class="btn xs ipa rm-pbatch-chip notranslate"
            translate="no"
            :class="{ active: syllableReplacement.trim() === sym }"
            @click="syllableReplacement = sym"
          >
            {{ sym }}
          </button>
        </div>
      </div>

      <p v-else class="rm-pbatch-hint">
        {{ t('research.pbatch.muteDesc') }}
      </p>
    </template>

    <!-- Validation Error or Live Before -> After Preview -->
    <div v-if="!previewPlan.ok" class="rm-pbatch-warn" role="alert">
      {{ previewPlan.error }}
    </div>
    <div v-else class="rm-pbatch-preview">
      <div class="rm-pbatch-preview-head">
        <span class="rm-pbatch-sec-label">{{ t('studio.arranger.pb.previewTitle') }}</span>
        <span class="rm-pbatch-stats mono">
          {{ t('studio.arranger.pb.previewStats', { changed: previewPlan.changedCount, skipped: previewPlan.skippedCount }) }}
        </span>
      </div>
      <div v-if="previewPlan.previews.length" class="rm-pbatch-preview-list">
        <div v-for="item in previewPlan.previews" :key="item.rowId" class="rm-pbatch-preview-row">
          <span class="rm-pbatch-char">{{ item.char }}</span>
          <span class="ipa muted notranslate" translate="no">{{ item.beforeIpa }}</span>
          <span class="muted">→</span>
          <span v-if="item.changed" class="ipa rm-pbatch-after notranslate" translate="no">{{ item.afterIpa }}</span>
          <span v-else class="muted">{{ t('studio.arranger.pb.skipped') }}</span>
        </div>
      </div>
    </div>

    <p v-if="hasTimingConstraintHint" class="rm-pbatch-note">
      {{ t('research.pbatch.timingPolicyHint') }}
    </p>
    </div>

    <div class="rm-pbatch-actions">
      <button
        v-if="restorableCount > 0"
        type="button"
        class="btn xs"
        :title="t('research.pbatch.restoreTitle')"
        @click="onRestore"
      >
        <IconSvg name="undo" :size="11" />
        <span>{{ t('studio.arranger.pb.restoreBtn') }}</span>
      </button>
      <button
        type="button"
        class="btn xs primary rm-pbatch-apply"
        :disabled="!previewPlan.ok || previewPlan.changedCount === 0"
        @click="onApply"
      >
        {{ t('studio.arranger.pb.applyBtn', { count: previewPlan.ok ? previewPlan.changedCount : 0 }) }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.rm-pbatch-popover {
  position: fixed;
  z-index: var(--z-popover);
  zoom: var(--page-scale);
  width: min(376px, calc(100vw / var(--page-scale) - 16px));
  overflow: hidden;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  background: var(--popover-bg);
  border: var(--border-w) solid var(--panel-border);
  border-radius: var(--r-panel);
  box-shadow: var(--popover-shadow);
  backdrop-filter: var(--glass-backdrop);
  color: var(--text);
}

.rm-pbatch-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--control-font-size-sm);
  padding-bottom: 5px;
  border-bottom: 1px solid var(--border);
}

.rm-pbatch-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  display: grid;
  gap: 7px;
  align-content: start;
  scrollbar-width: thin;
}

.rm-pbatch-section {
  display: grid;
  gap: 5px;
}

.rm-pbatch-sec-label {
  font-size: var(--fs-micro);
  color: var(--muted);
}

.rm-pbatch-scope-note {
  font-size: var(--control-font-size-sm);
  color: var(--text);
  line-height: 1.35;
}

.rm-pbatch-preset-row,
.rm-pbatch-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.rm-pbatch-chip {
  padding: 2px 6px;
  min-height: 23px;
  line-height: 1.25;
}

.rm-pbatch-input-block {
  display: grid;
  gap: 5px;
}

.rm-pbatch-inp-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.rm-pbatch-ipa-inp {
  flex: 1;
  min-width: 0;
  height: 24px;
  padding: 2px 6px;
  font-size: var(--control-font-size-sm);
}

.rm-pbatch-check {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--control-font-size-sm);
  color: var(--text);
  cursor: pointer;
}

.rm-pbatch-check input {
  margin: 0;
  accent-color: var(--accent);
}

.rm-pbatch-syl-seg {
  display: flex;
  flex-wrap: wrap;
}

.rm-pbatch-tabs > button {
  flex: 1 1 0;
}

.rm-pbatch-hint {
  margin: 0;
  font-size: var(--fs-micro);
  color: var(--muted);
  line-height: 1.4;
}

.rm-pbatch-preview {
  display: grid;
  gap: 4px;
  padding: 6px 8px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--border);
  background: color-mix(in srgb, var(--ctrl-bg) 55%, transparent);
}

.rm-pbatch-preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.rm-pbatch-stats {
  font-size: var(--fs-micro);
  color: var(--text);
}

.rm-pbatch-preview-list {
  display: grid;
  gap: 2px;
}

.rm-pbatch-preview-row {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) 14px minmax(0, 1.15fr);
  align-items: center;
  gap: 4px;
  font-size: var(--fs-micro);
}

.rm-pbatch-char {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rm-pbatch-after {
  color: var(--accent);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rm-pbatch-warn {
  padding: 5px 8px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--danger) 45%, var(--border));
  background: color-mix(in srgb, var(--danger) 10%, var(--panel));
  color: var(--danger);
  font-size: var(--fs-micro);
  line-height: 1.35;
}

.rm-pbatch-note {
  margin: 0;
  padding: 5px 7px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--warning) 40%, var(--border));
  background: color-mix(in srgb, var(--warning) 10%, var(--panel));
  color: var(--muted);
  font-size: var(--fs-micro);
  line-height: 1.35;
}

.rm-pbatch-actions {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--border);
}

.rm-pbatch-apply {
  margin-left: auto;
}

.rm-pbatch-fun-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.rm-pbatch-fun-row > .btn {
  justify-content: center;
}
</style>
