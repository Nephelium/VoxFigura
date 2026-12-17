<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { renderMarkdown } from '@/components/ai/markdown-render';
import IconSvg from '@/components/common/IconSvg.vue';
import { createModalBackdropGuard } from '@/components/research/modal-backdrop-guard';
import { openExternalUrl } from '@/utils/desktop-window';
import { t } from '@/i18n';
import {
  closeWebReleaseNotesModal,
  currentBundledReleaseNotes,
  webReleaseNotesModalOpen,
} from '@/data/release-notes';

const isFullPage = ref(false);
const backdropGuard = createModalBackdropGuard();

const notesHtml = computed(() => {
  const md = currentBundledReleaseNotes.value?.markdown;
  return md ? renderMarkdown(md, { allowImages: true, allowLinks: true }) : '';
});

watch(webReleaseNotesModalOpen, (open) => {
  if (!open) {
    isFullPage.value = false;
    backdropGuard.reset();
  }
});

function onNotesClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const anchor = target.closest('a[href]');
  if (!(anchor instanceof HTMLAnchorElement)) return;
  const href = anchor.getAttribute('href')?.trim() ?? '';
  if (!/^https?:\/\//i.test(href)) return;
  event.preventDefault();
  void openExternalUrl(href);
}
</script>

<template>
  <Teleport to="body">
    <Transition name="vc-rel-fade">
      <div
        v-if="webReleaseNotesModalOpen && currentBundledReleaseNotes"
        class="export-modal-mask vc-rel-mask"
        role="dialog"
        aria-modal="true"
        :aria-label="currentBundledReleaseNotes.title"
        @pointerdown="backdropGuard.onPointerDown"
        @pointermove="backdropGuard.onPointerMove"
        @pointerup="backdropGuard.onPointerUp"
        @pointercancel="backdropGuard.reset"
        @click.self="backdropGuard.onMaskClick(closeWebReleaseNotesModal)"
      >
        <section class="export-modal-card vc-rel-dialog" :class="{ 'is-fullpage': isFullPage }">
          <header class="p-head vc-rel-head">
            <div class="vc-rel-title-row">
              <IconSvg name="sparkles" :size="15" />
              <strong>{{ currentBundledReleaseNotes.title }}</strong>
              <span class="tree-tag mono">v{{ currentBundledReleaseNotes.version }}</span>
            </div>
            <div class="vc-rel-head-actions">
              <button
                type="button"
                class="btn xs icon-only"
                :title="isFullPage ? t('modal.rel.restoreSize') : t('modal.rel.expandPage')"
                :aria-label="isFullPage ? t('modal.rel.restoreAria') : t('modal.rel.expandAria')"
                :aria-pressed="isFullPage"
                @click="isFullPage = !isFullPage"
              >
                <IconSvg :name="isFullPage ? 'minimize' : 'maximize'" :size="13" />
              </button>
              <button
                type="button"
                class="btn xs icon-only"
                :aria-label="t('modal.rel.closeAria')"
                @click="closeWebReleaseNotesModal"
              >
                <IconSvg name="close" :size="13" />
              </button>
            </div>
          </header>

          <div class="p-body vc-rel-body">
            <div class="vc-rel-notes">
              <div class="vc-rel-notes-scroll md-body selectable" v-html="notesHtml" @click="onNotesClick" />
            </div>
          </div>

          <footer class="vc-rel-footer">
            <span class="muted vc-rel-hint">{{ t('modal.rel.hint') }}</span>
            <button type="button" class="btn sm primary" @click="closeWebReleaseNotesModal">
              {{ t('common.gotIt') }}
            </button>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.vc-rel-mask {
  background: var(--overlay);
  z-index: var(--z-modal);
}

.vc-rel-dialog {
  width: min(760px, calc(100vw - 32px));
  height: min(82vh, 760px);
  max-height: 86vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  transition:
    width var(--dur-med) var(--ease-out-expo),
    height var(--dur-med) var(--ease-out-expo);
}

.vc-rel-dialog.is-fullpage {
  width: min(1040px, calc(100vw - 40px));
  height: min(92vh, 920px);
  max-height: 92vh;
}

.vc-rel-head {
  padding: 10px 14px;
  flex: none;
}

.vc-rel-title-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.vc-rel-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.vc-rel-body {
  padding: 14px;
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.vc-rel-notes {
  padding: 12px 14px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 50%, transparent);
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}

.vc-rel-notes-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding-right: 6px;
  font-size: 0.92rem;
  line-height: 1.7;
  color: var(--text);
  overflow-wrap: anywhere;
  scrollbar-width: thin;
}

.vc-rel-notes-scroll :deep(p) {
  margin: 0 0 9px;
}

.vc-rel-notes-scroll :deep(p:last-child) {
  margin-bottom: 0;
}

.vc-rel-notes-scroll :deep(.md-h) {
  margin: 12px 0 6px;
  font-weight: 700;
  color: var(--text);
}

.vc-rel-notes-scroll :deep(.md-h:first-child) {
  margin-top: 0;
}

.vc-rel-notes-scroll :deep(.md-h1) { font-size: 1.12rem; }
.vc-rel-notes-scroll :deep(.md-h2) { font-size: 1.04rem; }
.vc-rel-notes-scroll :deep(.md-h3),
.vc-rel-notes-scroll :deep(.md-h4) { font-size: 0.96rem; }

.vc-rel-notes-scroll :deep(.md-list) {
  margin: 4px 0 10px;
  padding-left: 20px;
}

.vc-rel-notes-scroll :deep(.md-list li) {
  margin: 4px 0;
}

.vc-rel-notes-scroll :deep(.md-inline-code) {
  font-family: var(--font-mono);
  font-size: 0.85em;
  padding: 1px 5px;
  border-radius: var(--r-ctrl);
  background: var(--selected);
  border: var(--border-w) solid var(--panel-border);
  color: var(--accent);
}

.vc-rel-notes-scroll :deep(.md-link) {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.vc-rel-notes-scroll :deep(.md-hr) {
  border: 0;
  border-top: var(--border-w) solid var(--panel-border);
  margin: 10px 0;
}

.vc-rel-footer {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  border-top: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 55%, transparent);
}

.vc-rel-hint {
  font-size: 0.78rem;
}

.vc-rel-fade-enter-active,
.vc-rel-fade-leave-active {
  transition: opacity var(--dur-fast) var(--ease-out-expo);
}

.vc-rel-fade-enter-from,
.vc-rel-fade-leave-to {
  opacity: 0;
}
</style>
