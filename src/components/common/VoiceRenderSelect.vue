<script setup lang="ts">
import { computed } from 'vue';
import CustomSelect from './CustomSelect.vue';
import { voiceRenderLabels, voiceRenderMode, type VoiceRenderMode } from '@/data/voice-renderer';
import { t } from '@/i18n';
import { useWorkbenchStore } from '@/stores/workbench';

const props = withDefaults(
  defineProps<{
    size?: 'md' | 'sm' | 'xs';
    wide?: boolean;
    customTitle?: string;
  }>(),
  {
    size: 'sm',
    wide: false,
    customTitle: '',
  },
);

const store = useWorkbenchStore();
const options = computed(() =>
  (Object.keys(voiceRenderLabels) as VoiceRenderMode[]).map((value) => ({
    value,
    label: voiceRenderLabels[value],
  })),
);

const hintTitle = computed(
  () =>
    props.customTitle ||
    t('voiceRender.defaultHint', { speaker: store.customSpeakerName.value }),
);
</script>

<template>
  <CustomSelect
    v-model="voiceRenderMode"
    :options="options"
    :size="size"
    :aria-label="t('voiceRender.aria')"
    :title="hintTitle"
    :class="['voice-render-select', { wide }]"
  />
</template>

<style scoped>
.voice-render-select {
  flex: none;
  width: 184px;
}
.voice-render-select.wide {
  width: 224px;
}
</style>
