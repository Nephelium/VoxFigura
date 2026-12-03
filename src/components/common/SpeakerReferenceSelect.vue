<script setup lang="ts">
import { computed } from 'vue';
import CustomSelect from './CustomSelect.vue';
import {
  selectSpeakerReference, speakerReferenceBusy, speakerReferenceId, speakerReferenceLabelById,
  speakerReferenceMedianF0Hz, speakerReferenceName, speakerReferenceOptions,
} from '@/data/synthesis-speaker';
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
    const prefix = props.scopeLabel ? `${props.scopeLabel}的说话人音色` : '当前轨道说话人音色';
    return `${prefix}：「${activeName.value}」（仅作用于本轨神经合成）`;
  }
  const f0 = speakerReferenceMedianF0Hz.value;
  return f0 !== null
    ? `当前参考声纹为「${speakerReferenceName.value}」（自动匹配参考基频约 ${Math.round(f0)} Hz），用于神经合成`
    : `当前参考声纹为「${speakerReferenceName.value}」，用于神经合成`;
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
        `已切换参考声纹「${speakerReferenceName.value}」，自动匹配基频约 ${Math.round(speakerReferenceMedianF0Hz.value)} Hz`,
        'info',
        2600,
      );
    }
  }
  catch (error) {
    store.pushToast(error instanceof Error ? error.message : '无法读取所选声纹', 'warning');
  }
}
</script>

<template>
  <CustomSelect
    :model-value="activeValue"
    :options="speakerReferenceOptions"
    :size="size"
    :disabled="disabled || speakerReferenceBusy"
    aria-label="参考声纹"
    :title="selectTitle"
    @update:model-value="choose"
  />
</template>
