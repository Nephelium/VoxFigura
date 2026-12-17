<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import { useI18n } from '@/i18n';

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  cancel: [];
  confirm: [];
}>();

const { t, locale, ensureNamespace } = useI18n();
const cardRef = ref<HTMLElement | null>(null);

onMounted(() => {
  void ensureNamespace('prose', locale.value);
});

watch(locale, (loc) => {
  void ensureNamespace('prose', loc);
});

watch(
  () => props.open,
  async (opened) => {
    if (!opened) return;
    void ensureNamespace('prose', locale.value);
    await nextTick();
    cardRef.value?.focus();
  },
);
</script>

<template>
  <Transition name="vc-tour-confirm-fade">
    <div
      v-if="open"
      class="export-modal-mask vc-tour-confirm-mask"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vc-tour-disable-all-title"
      @click.self="emit('cancel')"
    >
      <section ref="cardRef" tabindex="-1" class="export-modal-card vc-tour-confirm-card">
        <header class="p-head">
          <span id="vc-tour-disable-all-title" class="vc-tour-confirm-heading">
            <IconSvg name="warn" :size="14" />
            <span>{{ t('tour.disableAll.title') }}</span>
          </span>
          <button
            type="button"
            class="btn xs icon-only"
            :title="t('tour.disableAll.cancelTitle')"
            :aria-label="t('common.cancel')"
            @click="emit('cancel')"
          >
            <IconSvg name="close" :size="13" />
          </button>
        </header>

        <div class="p-body vc-tour-confirm-body">
          <p class="vc-tour-confirm-lead">
            {{ t('tour.disableAll.leadBefore') }}<strong>{{ t('tour.disableAll.leadStrong') }}</strong>{{ t('tour.disableAll.leadAfter') }}
          </p>

          <div class="vc-tour-confirm-hint">
            <IconSvg name="help" :size="14" />
            <span>
              {{ t('tour.disableAll.hintPart1') }}<strong>{{ t('tour.disableAll.hintHelp') }}</strong>{{ t('tour.disableAll.hintPart2') }}<strong>{{ t('tour.disableAll.hintReplay') }}</strong>{{ t('tour.disableAll.hintPart3') }}<strong>{{ t('tour.disableAll.hintSettings') }}</strong>{{ t('tour.disableAll.hintPart4') }}
            </span>
          </div>

          <p class="vc-tour-confirm-question">{{ t('tour.disableAll.question') }}</p>

          <div class="vc-tour-confirm-actions">
            <button type="button" class="btn sm" @click="emit('cancel')">{{ t('common.cancel') }}</button>
            <button type="button" class="btn sm danger" @click="emit('confirm')">
              {{ t('tour.disableAll.confirmBtn') }}
            </button>
          </div>
        </div>
      </section>
    </div>
  </Transition>
</template>

<style scoped>
.vc-tour-confirm-mask {
  pointer-events: auto;
}

.vc-tour-confirm-card {
  width: min(448px, 92vw);
  outline: none;
}

.vc-tour-confirm-heading {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text);
}

.vc-tour-confirm-heading :deep(.vc-icon) {
  color: var(--warning);
}

.vc-tour-confirm-body {
  padding: 14px 16px 15px;
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.vc-tour-confirm-lead,
.vc-tour-confirm-question {
  margin: 0;
  font-size: 0.92rem;
  line-height: 1.58;
  color: var(--text);
}

.vc-tour-confirm-question {
  font-weight: 600;
}

.vc-tour-confirm-hint {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 11px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--accent) 26%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 56%, transparent);
  font-size: 0.85rem;
  line-height: 1.52;
  color: var(--text);
}

.vc-tour-confirm-hint :deep(.vc-icon) {
  margin-top: 2px;
  color: var(--accent);
}

.vc-tour-confirm-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 4px;
}

.vc-tour-confirm-fade-enter-active,
.vc-tour-confirm-fade-leave-active {
  transition: opacity var(--dur-fast) var(--ease-out-expo);
}

.vc-tour-confirm-fade-enter-from,
.vc-tour-confirm-fade-leave-to {
  opacity: 0;
}
</style>
