<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { TractParamName } from '@vocalcut/core';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import {
  RECORDED_IPA_SET_ID,
  createIpaPoseSet,
  ipaPoseKey,
  ipaPoseSets,
  loadDefaultIpaPoses,
  saveIpaPoseToSet,
  selectIpaPoseSet,
  selectedIpaPoseSetId,
} from '@/data/ipa-pose-sets';
import { cloneTractExtras, type TractPoseExtras } from '@/data/ptb-ipa-presets';
import { tractRecordToArray19 } from '@/stores/workbench';
import { t } from '@/i18n';
import { localizedQuickIpaName, type QuickIpaGroup } from './quick-ipa';
import {
  copyLinkedVowelRecordingsForSet,
  poseOverridesForSet,
  saveCustomIpaPose,
  type QuickIpaItem,
} from './research-utils';
import { hasNonDefaultTractExtras } from './tract-audition';

const CREATE_NEW_SET_VALUE = '__create_new__';

const props = defineProps<{
  open: boolean;
  params: Record<TractParamName, number>;
  extras: TractPoseExtras;
  initialSymbol?: string;
  sourceLabel?: string;
  quickGroups: QuickIpaGroup[];
}>();

const emit = defineEmits<{
  close: [];
  saved: [payload: {
    setId: string;
    setName: string;
    symbol: string;
    createdNewSet: boolean;
    switchedSet: boolean;
  }];
}>();

const targetSetId = ref<string>(CREATE_NEW_SET_VALUE);
const newSetName = ref('');
const symbolInput = ref('');
const pickerTab = ref<'vowel' | 'consonant'>('vowel');
const filterQuery = ref('');
const switchActiveSet = ref(true);
const saving = ref(false);
const errorMessage = ref('');

const editableSets = computed(() =>
  ipaPoseSets.value.filter((set) => set.id !== RECORDED_IPA_SET_ID),
);

const setSelectOptions = computed<SelectOption<string>[]>(() => {
  const opts: SelectOption<string>[] = editableSets.value.map((set) => ({
    value: set.id,
    label: set.name,
    badge: set.id === selectedIpaPoseSetId.value ? t('research.ipa.assign.badgeCurrent') : undefined,
  }));
  opts.push({
    value: CREATE_NEW_SET_VALUE,
    label: t('research.ipa.assign.newOption'),
    badge: t('research.ipa.assign.badgeCopyDefault'),
  });
  return opts;
});

function nextDefaultSetName(): string {
  const base = t('research.ipa.poseSet.defaultName');
  let name = base;
  let suffix = 1;
  while (ipaPoseSets.value.some((set) => set.name === name)) {
    name = `${base} ${++suffix}`;
  }
  return name;
}

const allSelectableItems = computed<QuickIpaItem[]>(() =>
  props.quickGroups
    .filter((group) => group.category === 'vowel' || group.category === 'consonant')
    .flatMap((group) => group.items),
);

const filteredItems = computed<QuickIpaItem[]>(() => {
  const q = filterQuery.value.trim().toLowerCase();
  if (q) {
    return allSelectableItems.value.filter(
      (item) =>
        item.symbol.toLowerCase().includes(q)
        || (item.display?.toLowerCase().includes(q) ?? false)
        || item.nameZh.toLowerCase().includes(q)
        || (item.nameEn?.toLowerCase().includes(q) ?? false)
        || (item.nameJa?.toLowerCase().includes(q) ?? false)
        || localizedQuickIpaName(item).toLowerCase().includes(q),
    );
  }
  return props.quickGroups
    .filter((group) => group.category === pickerTab.value)
    .flatMap((group) => group.items);
});

const normalizedSymbol = computed(() => symbolInput.value.trim());
const normalizedKey = computed(() => ipaPoseKey(normalizedSymbol.value));

const matchedCatalogItem = computed<QuickIpaItem | undefined>(() => {
  const key = normalizedKey.value;
  if (!key) return undefined;
  return allSelectableItems.value.find(
    (item) => item.symbol === normalizedSymbol.value || ipaPoseKey(item.symbol) === key,
  );
});

const willOverwriteExisting = computed(() => {
  const key = normalizedKey.value;
  if (!key || targetSetId.value === CREATE_NEW_SET_VALUE) return false;
  const target = editableSets.value.find((set) => set.id === targetSetId.value);
  return Boolean(target?.poses[key]);
});

const hasCustomExtras = computed(() => hasNonDefaultTractExtras(props.extras));

function resetDraft(): void {
  errorMessage.value = '';
  filterQuery.value = '';
  symbolInput.value = (props.initialSymbol ?? '').trim();
  const initialMatch = allSelectableItems.value.find(
    (item) => item.symbol === symbolInput.value || ipaPoseKey(item.symbol) === ipaPoseKey(symbolInput.value),
  );
  pickerTab.value = initialMatch?.category === 'consonant' ? 'consonant' : 'vowel';
  newSetName.value = nextDefaultSetName();

  if (selectedIpaPoseSetId.value !== RECORDED_IPA_SET_ID
      && editableSets.value.some((set) => set.id === selectedIpaPoseSetId.value)) {
    targetSetId.value = selectedIpaPoseSetId.value;
    switchActiveSet.value = false;
  } else if (editableSets.value.length > 0) {
    targetSetId.value = editableSets.value[0].id;
    switchActiveSet.value = true;
  } else {
    targetSetId.value = CREATE_NEW_SET_VALUE;
    switchActiveSet.value = true;
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) resetDraft();
  },
  { immediate: true },
);

function selectQuickItem(item: QuickIpaItem): void {
  symbolInput.value = item.symbol;
  errorMessage.value = '';
}

async function handleSave(): Promise<void> {
  if (saving.value) return;
  const rawSym = normalizedSymbol.value;
  const key = normalizedKey.value;
  if (!rawSym || !key) {
    errorMessage.value = t('research.ipa.assign.errEmptySymbol');
    return;
  }

  let resolvedSetId = targetSetId.value;
  let resolvedSetName = '';
  let createdNewSet = false;

  saving.value = true;
  errorMessage.value = '';
  try {
    if (resolvedSetId === CREATE_NEW_SET_VALUE) {
      const trimmedName = newSetName.value.trim();
      if (!trimmedName) {
        errorMessage.value = t('research.ipa.assign.errEmptySetName');
        return;
      }
      if (ipaPoseSets.value.some((set) => set.name === trimmedName)) {
        errorMessage.value = t('research.ipa.assign.errDupSetName', { name: trimmedName });
        return;
      }
      await loadDefaultIpaPoses();
      const sourceId = selectedIpaPoseSetId.value;
      const sourceSet = ipaPoseSets.value.find((set) => set.id === sourceId) ?? ipaPoseSets.value[0];
      const sourceOverrides = poseOverridesForSet(sourceId);
      const createdId = createIpaPoseSet(
        trimmedName,
        sourceSet?.poses ?? {},
        sourceSet?.protectedPhones ?? [],
      );
      if (!createdId) {
        errorMessage.value = t('research.ipa.assign.errCreateFailed');
        return;
      }
      for (const ov of sourceOverrides) {
        saveCustomIpaPose(
          {
            ...ov,
            params: { ...ov.params },
            extras: ov.extras ? cloneTractExtras(ov.extras) : undefined,
          },
          createdId,
        );
        saveIpaPoseToSet(ov.symbol, tractRecordToArray19(ov.params), createdId);
      }
      copyLinkedVowelRecordingsForSet(sourceId, createdId);
      resolvedSetId = createdId;
      resolvedSetName = trimmedName;
      createdNewSet = true;
    } else {
      const target = editableSets.value.find((set) => set.id === resolvedSetId);
      if (!target) {
        errorMessage.value = t('research.ipa.assign.errMissingSet');
        return;
      }
      resolvedSetName = target.name;
    }

    const paramsSnapshot = { ...props.params };
    const params19 = tractRecordToArray19(paramsSnapshot);
    const extrasSnapshot = cloneTractExtras(props.extras);
    const catalogHit = matchedCatalogItem.value;
    const entryId = catalogHit?.entryId ?? `custom:${key}`;

    const ok = saveIpaPoseToSet(rawSym, params19, resolvedSetId);
    if (!ok) {
      errorMessage.value = t('research.ipa.assign.errInvalidParams');
      return;
    }

    saveCustomIpaPose(
      {
        id: entryId,
        symbol: rawSym,
        nameZh: catalogHit?.nameZh ?? t('research.ipa.assign.customSymbolName', { symbol: rawSym }),
        system: 'ipa',
        params: paramsSnapshot,
        extras: extrasSnapshot,
        savedAt: Date.now(),
      },
      resolvedSetId,
    );

    const switchedSet = Boolean(switchActiveSet.value || createdNewSet);
    if (switchedSet && selectedIpaPoseSetId.value !== resolvedSetId) {
      selectIpaPoseSet(resolvedSetId);
    }

    emit('saved', {
      setId: resolvedSetId,
      setName: resolvedSetName,
      symbol: rawSym,
      createdNewSet,
      switchedSet,
    });
    emit('close');
  } finally {
    saving.value = false;
  }
}

function onKeyDown(ev: KeyboardEvent): void {
  if (!props.open) return;
  if (ev.key === 'Escape') {
    ev.preventDefault();
    emit('close');
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeyDown));
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="export-modal-mask"
      role="presentation"
      @click.self="emit('close')"
    >
      <div
        class="export-modal-card ap-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="assign-ipa-pose-title"
      >
        <div class="p-head">
          <div class="ap-head-title">
            <strong id="assign-ipa-pose-title">{{ t('research.ipa.assign.title') }}</strong>
            <span v-if="sourceLabel" class="metric-chip">{{ sourceLabel }}</span>
          </div>
          <button
            type="button"
            class="btn xs icon-only"
            :aria-label="t('research.ipa.assign.closeAria')"
            @click="emit('close')"
          >
            <IconSvg name="close" :size="11" />
          </button>
        </div>

        <div class="p-body ap-modal-body">
          <!-- Step 1: Target Pose Set -->
          <div class="ap-field">
            <label class="ap-label">{{ t('research.ipa.assign.targetSetLabel') }}</label>
            <CustomSelect
              v-model="targetSetId"
              :options="setSelectOptions"
              size="sm"
              :aria-label="t('research.ipa.assign.targetSetLabel')"
            />
            <div v-if="targetSetId === CREATE_NEW_SET_VALUE" class="ap-new-set-box">
              <input
                v-model="newSetName"
                type="text"
                class="inp"
                maxlength="40"
                :placeholder="t('research.ipa.assign.newNamePlaceholder')"
                :aria-label="t('research.ipa.assign.newNameAria')"
                @keydown.enter.prevent="handleSave"
              />
              <span class="ap-hint muted">
                {{ t('research.ipa.assign.readonlyHint') }}
              </span>
            </div>
          </div>

          <!-- Step 2: Target IPA Symbol -->
          <div class="ap-field">
            <label class="ap-label" for="ap-symbol-input">{{ t('research.ipa.assign.targetSymbolLabel') }}</label>
            <div class="ap-symbol-row">
              <input
                id="ap-symbol-input"
                v-model="symbolInput"
                type="text"
                class="inp ipa ap-symbol-inp"
                :placeholder="t('research.ipa.assign.symbolPlaceholder')"
                @keydown.enter.prevent="handleSave"
              />
              <input
                v-model="filterQuery"
                type="text"
                class="inp ap-filter-inp"
                :placeholder="t('research.ipa.assign.filterPlaceholder')"
                :aria-label="t('research.ipa.assign.filterAria')"
              />
            </div>

            <div class="ap-picker-head">
              <div class="seg" role="group" :aria-label="t('research.ipa.assign.catAria')">
                <button
                  type="button"
                  :class="{ active: pickerTab === 'vowel' && !filterQuery.trim() }"
                  @click="filterQuery = ''; pickerTab = 'vowel'"
                >
                  {{ t('research.ipa.assign.catVowel') }}
                </button>
                <button
                  type="button"
                  :class="{ active: pickerTab === 'consonant' && !filterQuery.trim() }"
                  @click="filterQuery = ''; pickerTab = 'consonant'"
                >
                  {{ t('research.ipa.assign.catConsonant') }}
                </button>
              </div>
              <span class="ap-status muted">
                <template v-if="normalizedKey">
                  <strong class="ipa notranslate" translate="no">[{{ normalizedSymbol }}]</strong>
                  <template v-if="matchedCatalogItem"> · {{ localizedQuickIpaName(matchedCatalogItem) }}</template>
                  · {{ willOverwriteExisting ? t('research.ipa.assign.willOverwrite') : t('research.ipa.assign.willWrite') }}
                </template>
                <template v-else>
                  {{ t('research.ipa.assign.pickHint') }}
                </template>
              </span>
            </div>

            <div class="ap-symbol-grid" role="listbox" :aria-label="t('research.ipa.assign.gridAria')">
              <button
                v-for="item in filteredItems"
                :key="item.entryId ?? item.symbol"
                type="button"
                class="btn xs ipa ap-symbol-cell"
                :class="{ active: normalizedKey && ipaPoseKey(item.symbol) === normalizedKey }"
                :title="`[${item.display ?? item.symbol}] ${localizedQuickIpaName(item)}`"
                @click="selectQuickItem(item)"
              >
                <span class="notranslate" translate="no">{{ item.display ?? item.symbol }}</span>
              </button>
              <div v-if="filteredItems.length === 0" class="ap-empty muted">
                {{ t('research.ipa.assign.noMatchHint') }}
              </div>
            </div>
          </div>

          <div class="ap-meta-row">
            <label class="ap-check-label">
              <input
                v-model="switchActiveSet"
                type="checkbox"
                :disabled="targetSetId === CREATE_NEW_SET_VALUE || targetSetId === selectedIpaPoseSetId"
              />
              <span>{{ t('research.ipa.assign.activateAfterSave') }}</span>
            </label>
            <span v-if="hasCustomExtras" class="metric-chip" :title="t('research.ipa.assign.extrasTitle')">
              {{ t('research.ipa.assign.extrasChip') }}
            </span>
          </div>

          <p class="ap-hint muted">
            {{ t('research.ipa.assign.footerTip') }}
          </p>

          <p v-if="errorMessage" class="ap-error" role="alert">{{ errorMessage }}</p>

          <div class="ap-actions">
            <button type="button" class="btn sm" :disabled="saving" @click="emit('close')">
              {{ t('common.cancel') }}
            </button>
            <button
              type="button"
              class="btn sm primary"
              :disabled="saving || !normalizedKey"
              @click="handleSave"
            >
              <IconSvg name="check" :size="12" />
              <span>{{ saving ? t('research.ipa.assign.saving') : t('research.ipa.act.savePose') }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.ap-modal-card {
  width: 520px;
}

.ap-head-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.ap-modal-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
}

.ap-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ap-label {
  font-size: 0.916667rem;
  font-weight: 600;
  color: var(--text);
}

.ap-new-set-box {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 2px;
}

.ap-hint {
  margin: 0;
  font-size: 0.833333rem;
  line-height: 1.4;
}

.ap-symbol-row {
  display: flex;
  gap: 8px;
}

.ap-symbol-inp {
  flex: 1 1 56%;
  font-size: 1.083333rem;
}

.ap-filter-inp {
  flex: 1 1 44%;
}

.ap-picker-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.ap-status {
  font-size: 0.833333rem;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ap-symbol-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(36px, 1fr));
  gap: 4px;
  max-height: 156px;
  overflow-y: auto;
  padding: 6px;
  border: var(--border-w, 1px) solid var(--border);
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--app) 55%, var(--panel));
}

.ap-symbol-cell {
  width: 100%;
  padding: 0 2px;
  font-size: 1.083333rem;
}

.ap-empty {
  grid-column: 1 / -1;
  padding: 12px 6px;
  text-align: center;
  font-size: 0.833333rem;
}

.ap-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.ap-check-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.916667rem;
  cursor: pointer;
}

.ap-error {
  margin: 0;
  padding: 6px 10px;
  border-radius: var(--r-ctrl);
  border: var(--border-w, 1px) solid color-mix(in srgb, var(--danger) 50%, transparent);
  background: color-mix(in srgb, var(--danger) 12%, transparent);
  color: var(--danger);
  font-size: 0.833333rem;
}

.ap-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 4px;
  border-top: var(--border-w, 1px) solid var(--border);
}
</style>
