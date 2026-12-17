<script setup lang="ts">
import { computed, watch } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import GuideModuleArticle from '@/components/guide/GuideModuleArticle.vue';
import { getGuideModuleById } from '@/data/guide-content';
import { getTourDefinition, type TourPageId } from '@/data/onboarding-tours';
import { ensureNamespace, useI18n } from '@/i18n';
import { useOnboardingStore } from '@/stores/onboarding';
import { useWorkbenchStore } from '@/stores/workbench';

const store = useWorkbenchStore();
const onboarding = useOnboardingStore();
const { t, locale } = useI18n();
const currentModule = computed(() => getGuideModuleById(store.activeModuleGuide.value));
const currentTourId = computed<TourPageId | null>(() => {
  const id = currentModule.value?.id;
  if (!id) return null;
  return getTourDefinition(id as TourPageId) ? (id as TourPageId) : null;
});

watch(
  [() => Boolean(currentModule.value), locale],
  ([open, loc]) => {
    if (open) {
      void ensureNamespace('prose', loc);
    }
  },
  { immediate: true },
);
</script>

<template>
  <Teleport to="body">
    <div
      v-if="currentModule"
      class="mg-backdrop"
      role="dialog"
      aria-modal="true"
      :aria-label="t('gui.mod.aria', { title: currentModule.navTitle })"
      @click.self="store.closeModuleGuide()"
    >
      <div class="panel mg-dialog guide-reading-scope">
        <header class="p-head mg-head">
          <div class="mg-title-row">
            <span class="mg-icon-badge" aria-hidden="true">
              <IconSvg :name="currentModule.icon" :size="17" />
            </span>
            <div class="mg-title-text">
              <div class="mg-title-line">
                <strong>{{ currentModule.title }}</strong>
                <span class="tree-tag">{{ currentModule.categoryLabel }}</span>
              </div>
              <span class="muted mg-tagline">{{ currentModule.tagline }}</span>
            </div>
          </div>
          <div class="mg-actions">
            <button
              v-if="currentTourId"
              type="button"
              class="btn sm"
              :title="t('gui.mod.replayTourTitle')"
              @click="onboarding.openTourAndNavigate(store, currentTourId)"
            >
              <IconSvg name="play" :size="13" />
              <span>{{ t('gui.mod.replayTour') }}</span>
            </button>
            <button
              type="button"
              class="btn sm"
              :title="t('gui.mod.allGuidesTitle')"
              @click="store.openGuideSection(currentModule.sectionAnchor)"
            >
              <IconSvg name="book" :size="14" />
              <span>{{ t('gui.mod.allGuides') }}</span>
            </button>
            <button
              type="button"
              class="btn sm icon-only"
              :aria-label="t('gui.mod.close')"
              @click="store.closeModuleGuide()"
            >
              <IconSvg name="close" :size="15" />
            </button>
          </div>
        </header>

        <div class="mg-scroll">
          <GuideModuleArticle :module="currentModule" standalone />
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.mg-backdrop {
  position: fixed;
  inset: 0;
  z-index: calc(var(--z-modal) + 10);
  background: var(--overlay);
  backdrop-filter: blur(4px);
  display: grid;
  place-items: center;
  padding: 20px;
}

.mg-dialog {
  --guide-fs-title: 1.14rem;
  --guide-fs-lead: 1.04rem;
  --guide-fs-subhead: 1.02rem;
  --guide-fs-body: 0.98rem;
  --guide-fs-text: 0.93rem;
  --guide-fs-code: 0.88rem;
  --guide-fs-meta: 0.84rem;
  --guide-ink-body: color-mix(in srgb, var(--text) 88%, var(--muted));
  width: min(95vw, 1220px);
  height: min(90vh, 940px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--panel);
  border: var(--border-w) solid var(--panel-border);
  box-shadow: var(--panel-shadow);
}

.panel.mg-dialog > .p-head.mg-head {
  flex: none;
  height: auto;
  min-height: 66px;
  padding: 14px 20px;
  gap: 12px 16px;
  align-items: center;
  flex-wrap: wrap;
}

.mg-title-row {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  flex: 1 1 360px;
  min-width: 0;
  overflow: visible;
}

.mg-icon-badge {
  flex: none;
  width: 34px;
  height: 34px;
  margin-top: 2px;
  border-radius: var(--r-ctrl);
  background: var(--selected);
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 28%, var(--panel-border));
  color: var(--accent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.mg-title-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.mg-title-line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}

.mg-title-line strong {
  font-size: var(--guide-fs-title);
  line-height: 1.35;
  white-space: normal;
}

.mg-tagline {
  font-size: var(--guide-fs-meta);
  line-height: 1.48;
  white-space: normal;
}

.mg-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

.mg-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 18px 26px;
}

.guide-reading-scope :deep(.p-head) {
  height: auto;
  min-height: 48px;
  font-size: var(--guide-fs-title);
}

.guide-reading-scope :deep(.param-sec-title) {
  font-size: var(--guide-fs-subhead);
  line-height: 1.45;
  color: var(--text);
}

.guide-reading-scope :deep(.param-sec-title .muted) {
  font-size: var(--guide-fs-meta);
}

.guide-reading-scope :deep(.tree-tag) {
  font-size: var(--guide-fs-meta);
  padding: 2px 7px;
}

.guide-reading-scope :deep(.btn.sm) {
  min-height: 28px;
  padding: 3px 10px;
  font-size: var(--guide-fs-meta);
}

.guide-reading-scope :deep(.btn.xs) {
  min-height: 24px;
  padding: 2px 8px;
  font-size: var(--guide-fs-meta);
}
</style>
