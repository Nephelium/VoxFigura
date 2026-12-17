<script setup lang="ts">
import { computed } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import { useI18n } from '@/i18n';
import { useWorkbenchStore, type GuideModuleId } from '@/stores/workbench';

const props = withDefaults(
  defineProps<{
    moduleId: GuideModuleId;
    size?: 'xs' | 'sm';
    label?: string;
  }>(),
  {
    size: 'sm',
  },
);

const store = useWorkbenchStore();
const { t, locale } = useI18n();

const displayLabel = computed(() => {
  if (props.label && props.label !== '使用说明') return props.label;
  return t('app.asyncGuideLabel');
});

const buttonTitle = computed(() => {
  const lbl = displayLabel.value;
  const fallback =
    locale.value === 'en'
      ? `Open "${lbl}" and live local demos`
      : locale.value === 'ja'
        ? `「${lbl}」とローカル実演デモを開きます`
        : `打开「${lbl}」与本机实时案例演示`;
  return t('gui.btn.openTitle', { label: lbl }, fallback);
});
</script>

<template>
  <button
    type="button"
    class="btn module-guide-btn"
    :class="props.size"
    :title="buttonTitle"
    @click="store.openModuleGuide(props.moduleId)"
  >
    <IconSvg name="book" :size="props.size === 'xs' ? 12 : 13" />
    <span>{{ displayLabel }}</span>
  </button>
</template>

<style scoped>
.module-guide-btn {
  white-space: nowrap;
  flex-shrink: 0;
}
</style>
