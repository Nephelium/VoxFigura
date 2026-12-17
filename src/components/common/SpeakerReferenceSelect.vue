<script setup lang="ts">
import { computed } from 'vue';
import CustomSelect from './CustomSelect.vue';
import {
  selectSpeakerReference, speakerReferenceBusy, speakerReferenceId, speakerReferenceLabelById,
  speakerReferenceMedianF0Hz, speakerReferenceName, speakerReferenceOptions,
} from '@/data/synthesis-speaker';
import { t } from '@/i18n';
import { useWorkbenchStore } from '@/stores/workbench';

const props = withDefaults(defineProps<{
  size?: 'sm' | 'xs';
  disabled?: boolean;
  /** Optional controlled voice reference ID (e.g. per-track speaker in arranger). Omit to bind global reference. */
  modelValue?: string;
  /** Optional custom tooltip prefix when used in controlled per-track mode. */
  scopeLabel?: string;
}>(), { size: 'sm' });

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

const store = useWorkbenchStore();
const isControlled = computed(() => props.modelValue !== undefined);
const activeValue = computed(() => (isControlled.value ? (props.modelValue || 'default') : speakerReferenceId.value));
const activeName = computed(() => (isControlled.value ? speakerReferenceLabelById(activeValue.value) : speakerReferenceName.value));

const selectTitle = computed(() => {
  if (isControlled.value) {
    return props.scopeLabel
      ? t('speakerRef.scopedTrackTooltip', { scope: props.scopeLabel, name: activeName.value })
      : t('speakerRef.trackTooltip', { name: activeName.value });
  }
  const f0 = speakerReferenceMedianF0Hz.value;
  return f0 !== null
    ? t('speakerRef.globalTooltipWithF0', { name: speakerReferenceName.value, f0: Math.round(f0) })
    : t('speakerRef.globalTooltip', { name: speakerReferenceName.value });
});

async function choose(value: string | number) {
  const nextId = String(value);
  if (isControlled.value) {
    emit('update:modelValue', nextId);
    return;
  }
  try {
    await selectSpeakerReference(nextId);
    if (speakerReferenceId.value !== 'default' && speakerReferenceMedianF0Hz.value !== null) {
      store.pushToast(
        t('speakerRef.switchedWithF0', {
          name: speakerReferenceName.value,
          f0: Math.round(speakerReferenceMedianF0Hz.value),
        }),
        'info',
        2600,
      );
    }
  }
  catch (error) {
    store.pushToast(error instanceof Error ? error.message : t('speakerRef.readFailed'), 'warning');
  }
}
</script>

<template>
  <CustomSelect
    :model-value="activeValue"
    :options="speakerReferenceOptions"
    :size="size"
    :disabled="disabled || speakerReferenceBusy"
    :aria-label="t('speakerRef.aria')"
    :title="selectTitle"
    @update:model-value="choose"
  />
</template>
