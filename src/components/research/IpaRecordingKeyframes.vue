<script setup lang="ts">
import { computed } from 'vue';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import type { RecordingKeyframe, RecordingLimits, RecordingParameter } from '@/data/ipa-recording-edits';
import { IPA_RECORDING_HZ } from '@/data/ipa-recording-edits';
import { VTL_PARAM_META } from '@/stores/workbench';
import { voiceRenderLabels, type VoiceRenderMode } from '@/data/voice-renderer';
import { t } from '@/i18n';

const props = defineProps<{
  kit: string;
  readonlyKit?: boolean;
  frame: number;
  targetFrame?: number;
  defaultRadius?: number;
  size: number;
  keyframes: RecordingKeyframe[];
  values: number[];
  limits?: RecordingLimits;
  busy: boolean;
  dirty: boolean;
  hasChanges: boolean;
  status: string;
  synthesis: VoiceRenderMode;
  playing: boolean;
}>();

const emit = defineEmits<{
  add: [];
  remove: [];
  select: [frame: number];
  radius: [radius: number];
  change: [key: string, value: number];
  save: [];
  cancel: [];
  render: [];
  synthesis: [mode: VoiceRenderMode];
}>();

const current = computed(() => props.keyframes.find((point) => point.frame === props.frame));
const effectiveRadius = computed(() => current.value?.radius ?? props.defaultRadius ?? 12);
const normalizedU = computed(() =>
  props.size > 1 ? Number((props.frame / (props.size - 1)).toFixed(2)) : 0.5,
);

const names = computed<Record<string, string>>(() => ({
  ...Object.fromEntries(VTL_PARAM_META.map((parameter) => [parameter.key, parameter.label])),
  F0: t('research.ipa.kf.F0'),
  PR: t('research.ipa.kf.PR'),
  XB: t('research.ipa.kf.XB'),
  XT: t('research.ipa.kf.XT'),
  CA: t('research.ipa.kf.CA'),
  LAG: t('research.ipa.kf.LAG'),
  RA: t('research.ipa.kf.RA'),
  PS: t('research.ipa.kf.PS'),
  FL: t('research.ipa.kf.FL'),
  SHIM: t('research.ipa.kf.SHIM'),
}));

const stepForKey = (key: string): number => {
  const vtl = VTL_PARAM_META.find((m) => m.key === key);
  if (vtl) return vtl.step;
  if (key === 'F0' || key === 'FL' || key === 'SHIM') return 1;
  if (key === 'PR') return 10;
  return 0.005;
};

const main = VTL_PARAM_META.filter((parameter) => parameter.core6).map((parameter) => parameter.key);
const categories = computed(() => {
  const fields = props.limits?.fields ?? [];
  return [
    {
      id: 'core',
      label: t('research.ipa.kf.group.coreTract'),
      open: true,
      withSlider: true,
      fields: fields.filter((field) => main.includes(field.key as (typeof main)[number])),
    },
    {
      id: 'other',
      label: t('research.ipa.kf.group.otherTract'),
      open: false,
      withSlider: false,
      fields: fields.filter((field) => field.index < 17 && !main.some((key) => key === field.key)),
    },
    {
      id: 'glottis',
      label: t('research.ipa.kf.group.glottis'),
      open: false,
      withSlider: false,
      fields: fields.filter((field) => field.index >= 17),
    },
  ];
});

function setParameter(field: RecordingParameter, event: Event) {
  const input = event.target as HTMLInputElement;
  const value = input.valueAsNumber;
  if (!Number.isFinite(value)) return;
  emit('change', field.key, value);
  if (event.type === 'change') {
    input.value = String(input.validity.valid && Number.isFinite(value) ? value : displayValue(field.index));
  }
}

function setRadius(event: Event) {
  const input = event.target as HTMLInputElement;
  const value = input.valueAsNumber;
  emit('radius', value);
  if (!input.validity.valid || !Number.isInteger(value)) {
    input.value = String(effectiveRadius.value);
  }
}

function displayValue(index: number) {
  return Number((props.values[index] ?? 0).toFixed(4));
}

const label = (frame: number) => t('research.ipa.kf.frameLabel', { frame: frame + 1, sec: (frame / IPA_RECORDING_HZ).toFixed(2) });
const keyframeOptions = computed<SelectOption<number>[]>(() =>
  props.keyframes.map((item) => ({ value: item.frame, label: label(item.frame) })),
);
const synthesisOptions = computed<ReadonlyArray<SelectOption<VoiceRenderMode>>>(() => [
  { value: 'neural', label: voiceRenderLabels.neural },
  { value: 'physical', label: voiceRenderLabels.physical },
]);
</script>

<template>
  <section class="ipa-keyframes editorial-card" :aria-label="t('research.ipa.kf.sectionAria')">
    <header class="keyframe-title">
      <strong>{{ label(frame) }}</strong>
      <span class="mono muted">{{ t('research.ipa.kf.metaFrames', { u: normalizedU, size }) }}</span>
      <div class="title-btns">
        <button
          v-if="targetFrame !== undefined && frame !== targetFrame"
          class="btn xs"
          type="button"
          :disabled="playing"
          :title="t('research.ipa.kf.jumpCenterTitle')"
          @click="emit('select', targetFrame)"
        >
          {{ t('research.ipa.kf.jumpCenter') }}
        </button>
        <button
          v-if="!current"
          class="btn xs"
          type="button"
          :disabled="!limits || playing"
          @click="emit('add')"
        >
          {{ t('research.ipa.kf.setTarget') }}
        </button>
        <button
          v-else
          class="btn xs"
          type="button"
          :disabled="playing"
          @click="emit('remove')"
        >
          {{ t('research.ipa.kf.removeTarget') }}
        </button>
      </div>
    </header>

    <div class="keyframe-actions">
      <div v-if="keyframes.length" class="keyframe-select-field">
        <span>{{ t('research.ipa.kf.savedTargets') }}</span>
        <CustomSelect
          size="xs"
          :aria-label="t('research.ipa.kf.savedTargets')"
          :placeholder="t('research.ipa.kf.selectPlaceholder')"
          :model-value="current ? frame : ''"
          :options="keyframeOptions"
          :min-menu-width="156"
          @update:model-value="(v) => emit('select', Number(v))"
        />
      </div>
      <label :title="t('research.ipa.kf.radiusTitle')">
        <span>{{ t('research.ipa.kf.radiusLabel') }}</span>
        <input
          class="inp"
          type="number"
          :value="effectiveRadius"
          min="0"
          :max="limits?.max_radius ?? 50"
          step="1"
          :aria-label="t('research.ipa.kf.radiusAria')"
          :disabled="!limits || playing"
          @change="setRadius"
        />
        <span class="muted">{{ t('research.ipa.kf.radiusUnit', { ms: effectiveRadius * 20 }) }}</span>
      </label>
    </div>

    <p class="muted">
      {{ t('research.ipa.kf.guide') }}
    </p>

    <details v-for="category in categories" :key="category.id" :open="category.open">
      <summary>{{ category.label }}</summary>
      <div v-if="category.withSlider" class="keyframe-slider-list">
        <div
          v-for="field in category.fields"
          :key="field.key"
          class="slider-row"
          :title="t('research.ipa.kf.paramTitle', { name: names[field.key], min: field.min, max: field.max ?? '' })"
        >
          <span class="slider-lbl">{{ names[field.key] }}</span>
          <input
            type="range"
            :min="field.min"
            :max="field.max ?? undefined"
            :step="stepForKey(field.key)"
            :value="displayValue(field.index)"
            :disabled="!limits || playing"
            @input="setParameter(field, $event)"
          />
          <input
            class="inp mono"
            type="number"
            :value="displayValue(field.index)"
            :min="field.min"
            :max="field.max ?? undefined"
            step="any"
            :disabled="!limits || playing"
            :class="{ 'keyframe-modified': current?.values[field.key] !== undefined }"
            @change="setParameter(field, $event)"
            @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
          />
        </div>
      </div>
      <div v-else class="keyframe-fields">
        <label
          v-for="field in category.fields"
          :key="field.key"
          :title="field.max != null ? `${names[field.key]} · ${field.min}–${field.max}` : `${names[field.key]} · > ${field.min}`"
        >
          <span>{{ names[field.key] }}</span>
          <input
            class="inp mono"
            type="number"
            :value="displayValue(field.index)"
            :min="field.exclusiveMin ? 0.1 : field.min"
            :max="field.max ?? undefined"
            step="any"
            :disabled="!limits || playing"
            :class="{ 'keyframe-modified': current?.values[field.key] !== undefined }"
            @change="setParameter(field, $event)"
            @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
          />
        </label>
      </div>
    </details>

    <div class="keyframe-footer">
      <button type="button" class="btn xs" :disabled="!hasChanges || busy" @click="emit('render')">
        {{ busy ? t('research.ipa.kf.rendering') : t('research.ipa.kf.audition') }}
      </button>
      <button type="button" class="btn xs primary" :disabled="!dirty" @click="emit('save')">
        {{ readonlyKit ? t('research.ipa.kf.saveNewSet') : t('research.ipa.kf.saveCurrent') }}
      </button>
      <button type="button" class="btn xs" @click="emit('cancel')">{{ t('research.ipa.kf.collapse') }}</button>
      <CustomSelect
        size="xs"
        :aria-label="t('research.ipa.kf.synthModeAria')"
        :model-value="synthesis"
        :options="synthesisOptions"
        :disabled="busy"
        :min-menu-width="148"
        @update:model-value="(v) => emit('synthesis', v as VoiceRenderMode)"
      />
    </div>
    <p class="muted">
      {{ readonlyKit ? t('research.ipa.kf.readonlyFoot', { kit }) : t('research.ipa.kf.editableFoot', { kit }) }}
    </p>
    <p v-if="status" role="status">{{ status }}</p>
  </section>
</template>

<style scoped>
.ipa-keyframes {
  box-sizing: border-box;
  min-width: 0;
  padding: 8px 9px;
  font-size: 0.916667rem;
}

.keyframe-title,
.keyframe-actions,
.keyframe-footer,
.title-btns {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px 8px;
}

.title-btns {
  margin-left: auto;
}

.keyframe-actions {
  margin-block: 5px;
}

.keyframe-actions label,
.keyframe-select-field {
  display: flex;
  align-items: center;
  gap: 5px;
}

.keyframe-actions input {
  width: 54px;
}

.keyframe-slider-list {
  display: grid;
  gap: 4px;
  padding: 4px 0 6px;
}

.slider-row {
  display: grid;
  grid-template-columns: 78px minmax(60px, 1fr) 66px;
  align-items: center;
  gap: 6px;
}

.slider-lbl {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.875rem;
}

.slider-row input[type='range'] {
  width: 100%;
  min-width: 0;
}

.keyframe-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(93px, 1fr));
  gap: 4px 6px;
  padding: 4px 0 6px;
}

.keyframe-fields label {
  display: grid;
  min-width: 0;
  gap: 2px;
}

.keyframe-fields label > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.keyframe-fields input,
.slider-row .inp,
.keyframe-actions .inp,
.keyframe-footer .inp {
  box-sizing: border-box;
  min-width: 0;
  height: 24px;
  font-size: 0.916667rem;
  padding: 0 4px;
}

.keyframe-footer .inp {
  width: auto;
  max-width: 100%;
}

.keyframe-fields input {
  width: 100%;
}

.keyframe-fields input:disabled,
.slider-row input:disabled {
  opacity: 0.72;
}

.keyframe-modified {
  border-color: var(--accent) !important;
}

.keyframe-footer {
  margin-top: 6px;
}

p {
  margin: 4px 0 0;
}

summary {
  cursor: pointer;
  font-weight: 600;
}
</style>
