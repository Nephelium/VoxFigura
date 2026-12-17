<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import CompactSlider from '@/components/common/CompactSlider.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import { parsePresetTitle, type MixerPreset } from './voice-mixer';
import { M33_SOURCE14_GROUPS, M33_SOURCE14_SPECS } from './voice-mixer-m33';
import { t } from '@/i18n';

const props = defineProps<{
  open: boolean;
  modelValue: readonly number[];
  baseSource14: readonly number[];
  selectedPreset: MixerPreset | null;
  isDirty: boolean;
  canLoadClipSteady: boolean;
  f0OptionEnabled: boolean;
  f0OptionMode: 'semitones' | 'target_hz';
  f0ShiftSemitones: string;
  f0TargetHz: string;
  voicelessOptionEnabled: boolean;
  isVoicelessTarget: boolean;
  disabled?: boolean;
  saving?: boolean;
  saveError?: string;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  'update:modelValue': [value: number[]];
  'update:f0OptionEnabled': [value: boolean];
  'update:f0OptionMode': [value: 'semitones' | 'target_hz'];
  'update:f0ShiftSemitones': [value: string];
  'update:f0TargetHz': [value: string];
  'update:voicelessOptionEnabled': [value: boolean];
  'update:isVoicelessTarget': [value: boolean];
  'reset-to-base': [];
  'load-clip-steady': [];
  'save-new-preset': [payload: { label: string }];
  'update-existing-preset': [payload: { presetId: string; label: string }];
}>();

const presetNameInput = ref('');
const saveAsMode = ref(false);

const isCustomSelected = computed(() => Boolean(props.selectedPreset && !props.selectedPreset.builtin));
const baseDisplayTitle = computed(() =>
  props.selectedPreset ? parsePresetTitle(props.selectedPreset.label).zh : t('research.mixer.adv.customParams'),
);

function syncPresetNameFromSelected(next: MixerPreset | null) {
  saveAsMode.value = false;
  presetNameInput.value = next && !next.builtin ? next.label : '';
}

watch(
  () => props.selectedPreset,
  (next) => {
    syncPresetNameFromSelected(next);
  },
  { immediate: true },
);

function closeModal() {
  if (props.saving) return;
  emit('update:open', false);
}

function handleModalKeydown(ev: KeyboardEvent) {
  if (!props.open || props.saving) return;
  if (ev.key === 'Escape') {
    ev.preventDefault();
    closeModal();
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      syncPresetNameFromSelected(props.selectedPreset);
      window.addEventListener('keydown', handleModalKeydown);
    } else {
      window.removeEventListener('keydown', handleModalKeydown);
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleModalKeydown);
});

function updateDim(index: number, nextVal: number) {
  const next = [...props.modelValue];
  while (next.length < 14) next.push(M33_SOURCE14_SPECS[next.length].neutral);
  next[index] = nextVal;
  emit('update:modelValue', next);
}

function submitSaveNew() {
  const name = presetNameInput.value.trim();
  if (!name || props.disabled || props.saving) return;
  emit('save-new-preset', { label: name });
  if (!isCustomSelected.value || saveAsMode.value) {
    presetNameInput.value = '';
    saveAsMode.value = false;
  }
}

function submitUpdateExisting() {
  if (!props.selectedPreset || props.selectedPreset.builtin || props.disabled || props.saving) return;
  const name = presetNameInput.value.trim();
  if (!name) return;
  emit('update-existing-preset', { presetId: props.selectedPreset.id, label: name });
}

function startSaveAsCopy() {
  saveAsMode.value = true;
  const baseName = props.selectedPreset ? parsePresetTitle(props.selectedPreset.label).zh : t('research.mixer.adv.newPresetBase');
  presetNameInput.value = `${baseName}${t('research.mixer.adv.copySuffix')}`.slice(0, 40);
}
</script>

<template>
  <!-- Compact left-rail launcher (keeps left rail height stable) -->
  <section class="mx-adv-shell" :class="{ 'is-open': open || isDirty }">
    <button
      type="button"
      class="mx-adv-toggle"
      aria-haspopup="dialog"
      :aria-expanded="open"
      @click="emit('update:open', true)"
    >
      <span class="mx-adv-toggle-left">
        <IconSvg name="sliders" :size="13" />
        <strong>{{ t('research.mixer.adv.title') }}</strong>
        <span class="muted mono">{{ t('research.mixer.adv.dimTag') }}</span>
      </span>
      <span class="mx-adv-toggle-right">
        <span v-if="isDirty" class="mx-adv-dirty-tag">{{ t('research.mixer.hc.modified') }}</span>
        <span v-else-if="isCustomSelected" class="mx-adv-custom-tag">{{ t('research.mixer.adv.editingTag') }}</span>
        <IconSvg name="chevron-right" :size="13" />
      </span>
    </button>
  </section>

  <!-- Floating Modal Dialog -->
  <Teleport to="body">
    <div
      v-if="open"
      class="export-modal-mask"
      role="dialog"
      aria-modal="true"
      :aria-label="t('research.mixer.adv.dialogAria')"
      @click.self="closeModal"
    >
      <section class="export-modal-card mx-adv-modal-card">
        <header class="mx-adv-modal-head">
          <div class="mx-adv-modal-title">
            <IconSvg name="sliders" :size="15" />
            <strong>{{ t('research.mixer.adv.title') }}</strong>
            <span class="tree-tag mono">{{ t('research.mixer.adv.dimTag') }}</span>
            <span class="mx-adv-base-pill" :title="t('research.mixer.adv.baseTitleAttr', { name: baseDisplayTitle })">
              {{ isCustomSelected ? t('research.mixer.adv.editingPill', { name: baseDisplayTitle }) : t('research.mixer.adv.basePill', { name: baseDisplayTitle }) }}
            </span>
            <span v-if="isDirty" class="mx-adv-dirty-tag">{{ t('research.mixer.hc.modified') }}</span>
          </div>
          <div class="mx-adv-modal-head-actions">
            <button
              type="button"
              class="btn xs"
              :disabled="disabled || !canLoadClipSteady"
              :title="t('research.mixer.adv.loadSteadyTitle')"
              @click="emit('load-clip-steady')"
            >
              <IconSvg name="waveform" :size="11" />
              <span>{{ t('research.mixer.adv.loadSteady') }}</span>
            </button>
            <button
              type="button"
              class="btn xs"
              :disabled="disabled || !isDirty"
              :title="t('research.mixer.adv.resetBaseTitle')"
              @click="emit('reset-to-base')"
            >
              <IconSvg name="refresh" :size="11" />
              <span>{{ t('research.mixer.adv.resetBase') }}</span>
            </button>
            <button
              type="button"
              class="btn icon-only xs"
              :title="t('research.mixer.adv.closeTitle')"
              :aria-label="t('research.mixer.adv.closeAria')"
              :disabled="saving"
              @click="closeModal"
            >
              <IconSvg name="close" :size="13" />
            </button>
          </div>
        </header>

        <div class="mx-adv-modal-body">
          <p class="mx-adv-tip">
            {{ t('research.mixer.adv.tip') }}
          </p>

          <div class="mx-adv-groups">
            <fieldset v-for="grp in M33_SOURCE14_GROUPS" :key="grp.id" class="mx-adv-group">
              <legend class="mx-adv-group-head">
                <span>{{ grp.label }}</span>
                <small class="muted">{{ grp.desc }}</small>
              </legend>
              <div class="mx-adv-slider-grid">
                <div
                  v-for="dimIdx in grp.indices"
                  :key="M33_SOURCE14_SPECS[dimIdx].key"
                  class="mx-adv-slider-cell"
                  :title="M33_SOURCE14_SPECS[dimIdx].hint"
                >
                  <CompactSlider
                    :label="`${M33_SOURCE14_SPECS[dimIdx].label_zh} (${M33_SOURCE14_SPECS[dimIdx].key})`"
                    :model-value="modelValue[dimIdx] ?? M33_SOURCE14_SPECS[dimIdx].neutral"
                    :min="M33_SOURCE14_SPECS[dimIdx].min"
                    :max="M33_SOURCE14_SPECS[dimIdx].max"
                    :step="M33_SOURCE14_SPECS[dimIdx].step"
                    :unit="M33_SOURCE14_SPECS[dimIdx].unit"
                    :decimals="M33_SOURCE14_SPECS[dimIdx].decimals"
                    :default-value="baseSource14[dimIdx] ?? M33_SOURCE14_SPECS[dimIdx].neutral"
                    :disabled="disabled"
                    @update:model-value="updateDim(dimIdx, $event)"
                  />
                </div>
              </div>
            </fieldset>
          </div>

          <!-- Optional extra phonation options (F0 coupling & voiceless gating) -->
          <div class="mx-adv-options">
            <div class="mx-adv-opt-head">{{ t('research.mixer.adv.optHead') }}</div>

            <div class="mx-adv-options-grid">
              <div class="mx-adv-opt-block">
                <label class="mx-adv-check">
                  <input
                    type="checkbox"
                    :checked="f0OptionEnabled"
                    :disabled="disabled"
                    @change="emit('update:f0OptionEnabled', ($event.target as HTMLInputElement).checked)"
                  />
                  <span>{{ t('research.mixer.adv.f0Toggle') }}</span>
                </label>
                <div v-if="f0OptionEnabled" class="mx-adv-f0-row">
                  <div class="seg control-seg xs" role="group" :aria-label="t('research.mixer.adv.f0ModeAria')">
                    <button
                      type="button"
                      :class="{ active: f0OptionMode === 'semitones' }"
                      :disabled="disabled"
                      @click="emit('update:f0OptionMode', 'semitones')"
                    >
                      {{ t('research.mixer.adv.f0Semitones') }}
                    </button>
                    <button
                      type="button"
                      :class="{ active: f0OptionMode === 'target_hz' }"
                      :disabled="disabled"
                      @click="emit('update:f0OptionMode', 'target_hz')"
                    >
                      {{ t('research.mixer.adv.f0TargetHz') }}
                    </button>
                  </div>
                  <input
                    v-if="f0OptionMode === 'semitones'"
                    class="inp mono mx-adv-num-inp"
                    type="number"
                    min="-24"
                    max="24"
                    step="0.5"
                    :placeholder="t('research.mixer.adv.f0StPh')"
                    :value="f0ShiftSemitones"
                    :disabled="disabled"
                    @input="emit('update:f0ShiftSemitones', ($event.target as HTMLInputElement).value)"
                  />
                  <input
                    v-else
                    class="inp mono mx-adv-num-inp"
                    type="number"
                    min="20"
                    max="1200"
                    step="1"
                    :placeholder="t('research.mixer.adv.f0HzPh')"
                    :value="f0TargetHz"
                    :disabled="disabled"
                    @input="emit('update:f0TargetHz', ($event.target as HTMLInputElement).value)"
                  />
                </div>
              </div>

              <div class="mx-adv-opt-block">
                <label class="mx-adv-check">
                  <input
                    type="checkbox"
                    :checked="voicelessOptionEnabled"
                    :disabled="disabled"
                    @change="emit('update:voicelessOptionEnabled', ($event.target as HTMLInputElement).checked)"
                  />
                  <span>{{ t('research.mixer.adv.gateToggle') }}</span>
                </label>
                <div v-if="voicelessOptionEnabled" class="mx-adv-vless-row">
                  <div class="seg control-seg xs" role="group" :aria-label="t('research.mixer.adv.gateAria')">
                    <button
                      type="button"
                      :class="{ active: !isVoicelessTarget }"
                      :disabled="disabled"
                      @click="emit('update:isVoicelessTarget', false)"
                    >
                      {{ t('research.mixer.adv.gateVoiced') }}
                    </button>
                    <button
                      type="button"
                      :class="{ active: isVoicelessTarget }"
                      :disabled="disabled"
                      @click="emit('update:isVoicelessTarget', true)"
                    >
                      {{ t('research.mixer.adv.gateAll') }}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Sticky Footer: Save / Update Custom Preset + Close -->
        <footer class="mx-adv-modal-foot">
          <form
            class="mx-adv-save-box"
            @submit.prevent="isCustomSelected && !saveAsMode ? submitUpdateExisting() : submitSaveNew()"
          >
            <div class="mx-adv-save-head">
              <label for="mx-adv-preset-name">
                {{ isCustomSelected && !saveAsMode ? t('research.mixer.adv.saveUpdateLabel') : t('research.mixer.adv.saveNewLabel') }}
              </label>
              <button
                v-if="isCustomSelected && !saveAsMode"
                type="button"
                class="btn xs"
                :disabled="disabled || saving"
                @click="startSaveAsCopy"
              >
                <IconSvg name="copy" :size="11" />
                <span>{{ t('research.mixer.adv.saveAsCopy') }}</span>
              </button>
              <button
                v-else-if="isCustomSelected && saveAsMode"
                type="button"
                class="btn xs"
                :disabled="disabled || saving"
                @click="saveAsMode = false; presetNameInput = selectedPreset?.label ?? ''"
              >
                <span>{{ t('research.mixer.adv.backEdit') }}</span>
              </button>
            </div>

            <div class="mx-adv-save-row">
              <input
                id="mx-adv-preset-name"
                v-model="presetNameInput"
                class="inp"
                maxlength="40"
                :placeholder="isCustomSelected && !saveAsMode ? t('research.mixer.adv.namePhEdit') : t('research.mixer.adv.namePhNew')"
                :disabled="disabled || saving"
              />
              <button
                type="submit"
                class="btn sm primary"
                :disabled="disabled || saving || !presetNameInput.trim()"
              >
                <IconSvg :name="isCustomSelected && !saveAsMode ? 'check' : 'plus'" :size="12" />
                <span>
                  {{
                    saving
                      ? t('research.mixer.adv.saving')
                      : isCustomSelected && !saveAsMode
                        ? t('research.mixer.adv.saveUpdateBtn')
                        : t('research.mixer.adv.saveNewBtn')
                  }}
                </span>
              </button>
              <button
                type="button"
                class="btn sm"
                :disabled="saving"
                @click="closeModal"
              >
                <span>{{ t('research.mixer.adv.doneBtn') }}</span>
              </button>
            </div>
            <p v-if="saveError" class="mx-adv-err" role="alert">{{ saveError }}</p>
          </form>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
/* Left-rail compact trigger */
.mx-adv-shell {
  border-radius: var(--r-ctrl);
  border: var(--border-w, 1px) solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 38%, var(--panel));
  overflow: hidden;
  transition: border-color var(--dur-fast) ease;
}

.mx-adv-shell.is-open {
  border-color: color-mix(in srgb, var(--accent) 44%, var(--panel-border));
}

.mx-adv-toggle {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 9px;
  border: 0;
  background: transparent;
  color: var(--text);
  cursor: pointer;
  text-align: left;
  transition: background-color var(--dur-fast) ease;
}

.mx-adv-toggle:hover {
  background: color-mix(in srgb, var(--selected) 46%, transparent);
}

.mx-adv-toggle-left,
.mx-adv-toggle-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.mx-adv-toggle-left strong {
  font-size: 0.84rem;
  color: var(--text);
}

.mx-adv-toggle-left .muted {
  font-size: 0.72rem;
}

.mx-adv-dirty-tag,
.mx-adv-custom-tag {
  padding: 1px 6px;
  border-radius: var(--r-pill);
  font-size: 0.69rem;
  font-weight: 600;
  white-space: nowrap;
}

.mx-adv-dirty-tag {
  background: color-mix(in srgb, var(--warning) 20%, transparent);
  color: var(--warning);
}

.mx-adv-custom-tag {
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  color: var(--accent);
}

/* Modal dialog card (extends global .export-modal-card) */
.mx-adv-modal-card {
  width: min(880px, 94vw);
  max-height: 88vh;
}

.mx-adv-modal-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 11px 14px;
  border-bottom: var(--border-w, 1px) solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 48%, var(--panel));
}

.mx-adv-modal-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  min-width: 0;
  color: var(--text);
}

.mx-adv-modal-title strong {
  font-size: 0.94rem;
  color: var(--text);
}

.mx-adv-base-pill {
  padding: 1px 8px;
  border-radius: var(--r-pill);
  font-size: 0.76rem;
  font-weight: 600;
  color: var(--muted);
  background: color-mix(in srgb, var(--app) 58%, var(--panel));
  border: 1px solid var(--panel-border);
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mx-adv-modal-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.mx-adv-modal-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  scrollbar-width: thin;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
}

.mx-adv-tip {
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.48;
  color: var(--muted);
}

.mx-adv-groups {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.mx-adv-group {
  margin: 0;
  padding: 8px 11px 10px;
  border-radius: var(--r-ctrl);
  border: var(--border-w, 1px) solid color-mix(in srgb, var(--panel-border) 82%, transparent);
  background: color-mix(in srgb, var(--panel) 84%, var(--sidebar));
}

.mx-adv-group-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 0 4px;
  font-size: 0.8rem;
  font-weight: 700;
  color: var(--text);
}

.mx-adv-group-head small {
  font-weight: 400;
  font-size: 0.72rem;
}

.mx-adv-slider-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px 14px;
  margin-top: 6px;
}

.mx-adv-slider-cell {
  min-width: 0;
}

.mx-adv-slider-cell :deep(.p-row) {
  gap: 2px;
}

.mx-adv-slider-cell :deep(.p-row-top) {
  font-size: 0.76rem;
}

.mx-adv-options {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 11px;
  border-radius: var(--r-ctrl);
  border: 1px dashed color-mix(in srgb, var(--panel-border) 88%, transparent);
  background: color-mix(in srgb, var(--app) 44%, var(--panel));
}

.mx-adv-opt-head {
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--text);
}

.mx-adv-options-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 14px;
}

.mx-adv-opt-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.mx-adv-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.8rem;
  color: var(--text);
  cursor: pointer;
}

.mx-adv-check input {
  margin: 0;
  accent-color: var(--accent);
}

.mx-adv-f0-row,
.mx-adv-vless-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding-left: 18px;
}

.mx-adv-num-inp {
  width: 118px;
  min-width: 0;
  padding: 3px 7px;
  font-size: 0.8rem;
}

.mx-adv-modal-foot {
  flex: none;
  padding: 10px 14px 12px;
  border-top: var(--border-w, 1px) solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 42%, var(--panel));
}

.mx-adv-save-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.mx-adv-save-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.mx-adv-save-head label {
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--text);
}

.mx-adv-save-row {
  display: flex;
  align-items: center;
  gap: 7px;
}

.mx-adv-save-row .inp {
  flex: 1 1 auto;
  min-width: 0;
}

.mx-adv-err {
  margin: 0;
  font-size: 0.76rem;
  color: var(--danger);
}

@media (max-width: 780px) {
  .mx-adv-slider-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .mx-adv-options-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 520px) {
  .mx-adv-slider-grid {
    grid-template-columns: 1fr;
  }
}
</style>
