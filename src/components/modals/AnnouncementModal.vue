<script setup lang="ts">
import { computed } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import { openExternalUrl } from '@/utils/desktop-window';
import { APP_BRAND_NAME } from '@/data/app-branding';
import {
  announcementAutoItem,
  announcementItems,
  announcementModalMode,
  announcementModalOpen,
  announcementsError,
  announcementsLastCheckedAt,
  announcementsLoading,
  announcementUnreadSnapshot,
  checkForAppAnnouncements,
  closeAnnouncementModal,
  showAllAnnouncementsInModal,
  splitAnnouncementTextLinks,
  type AppAnnouncement,
} from '@/data/app-announcements';
import { currentLocale, t } from '@/i18n';
import { useWorkbenchStore } from '@/stores/workbench';

const store = useWorkbenchStore();

const visibleItems = computed<AppAnnouncement[]>(() => {
  if (announcementModalMode.value === 'auto' && announcementAutoItem.value) {
    return [announcementAutoItem.value];
  }
  return announcementItems.value;
});

const isAutoMode = computed(() => announcementModalMode.value === 'auto' && !!announcementAutoItem.value);
const hasMoreHistory = computed(() => isAutoMode.value && announcementItems.value.length > 1);

const checkedTimeLabel = computed(() => {
  if (!announcementsLastCheckedAt.value) return '';
  return new Date(announcementsLastCheckedAt.value).toLocaleTimeString(currentLocale.value, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
});

function formatPublishedDate(iso: string): string {
  return iso.slice(0, 10);
}

function isHighlightedNew(id: string): boolean {
  return announcementUnreadSnapshot.value.includes(id);
}

async function openLink(url: string): Promise<void> {
  const opened = await openExternalUrl(url);
  if (!opened) {
    store.pushToast(t('modal.ann.openLinkFailed'), 'warning');
  }
}

function onImageError(event: Event): void {
  const target = event.currentTarget;
  if (target instanceof HTMLElement) {
    target.closest('figure')?.remove();
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="vc-ann-fade">
      <div
        v-if="announcementModalOpen"
        class="export-modal-mask vc-ann-mask"
        role="dialog"
        aria-modal="true"
        :aria-label="t('modal.ann.title', { brand: APP_BRAND_NAME })"
        @click.self="closeAnnouncementModal"
      >
        <section class="export-modal-card vc-ann-dialog">
          <header class="p-head vc-ann-head">
            <div class="vc-ann-title-row">
              <IconSvg name="bell" :size="15" />
              <strong>{{ isAutoMode ? t('modal.ann.titleNew', { brand: APP_BRAND_NAME }) : t('modal.ann.title', { brand: APP_BRAND_NAME }) }}</strong>
            </div>
            <div class="vc-ann-head-actions">
              <span v-if="checkedTimeLabel" class="muted mono vc-ann-time">{{ t('modal.ann.syncedAt', { time: checkedTimeLabel }) }}</span>
              <button
                type="button"
                class="btn xs icon-only"
                :aria-label="t('modal.ann.closeAria')"
                @click="closeAnnouncementModal"
              >
                <IconSvg name="close" :size="13" />
              </button>
            </div>
          </header>

          <div class="p-body vc-ann-body">
            <div v-if="announcementsLoading && !visibleItems.length" class="vc-ann-empty" role="status">
              <IconSvg name="refresh" :size="15" />
              <span>{{ t('modal.ann.loading') }}</span>
            </div>

            <div v-else-if="announcementsError && !visibleItems.length" class="vc-ann-empty warn" role="status">
              <IconSvg name="warn" :size="15" />
              <span>{{ announcementsError }}</span>
            </div>

            <div v-else-if="!visibleItems.length" class="vc-ann-empty">
              <IconSvg name="info" :size="15" />
              <span>{{ t('modal.ann.empty') }}</span>
            </div>

            <div v-else class="vc-ann-list">
              <article v-for="item in visibleItems" :key="item.id" class="vc-ann-item">
                <header class="vc-ann-item-head">
                  <div class="vc-ann-item-title-wrap">
                    <h3 class="vc-ann-item-title">{{ item.title }}</h3>
                    <span v-if="isHighlightedNew(item.id)" class="vc-ann-new-badge">{{ t('modal.ann.badgeNew') }}</span>
                  </div>
                  <time class="muted mono vc-ann-item-date" :datetime="item.publishedAt">
                    {{ formatPublishedDate(item.publishedAt) }}
                  </time>
                </header>

                <p class="vc-ann-item-text selectable">
                  <template v-for="(seg, idx) in splitAnnouncementTextLinks(item.body)" :key="idx">
                    <a
                      v-if="seg.href"
                      :href="seg.href"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="vc-ann-inline-link"
                      @click.prevent="openLink(seg.href)"
                    >{{ seg.text }}</a>
                    <template v-else>{{ seg.text }}</template>
                  </template>
                </p>

                <div v-if="item.images?.length" class="vc-ann-images">
                  <figure v-for="img in item.images" :key="img.src" class="vc-ann-figure">
                    <img
                      :src="img.src"
                      :alt="img.alt"
                      loading="lazy"
                      @error="onImageError"
                    />
                  </figure>
                </div>

                <div v-if="item.action && !isAutoMode" class="vc-ann-item-action">
                  <a
                    class="btn sm"
                    :href="item.action.url"
                    target="_blank"
                    rel="noopener noreferrer"
                    @click.prevent="openLink(item.action.url)"
                  >
                    <IconSvg name="external-link" :size="12" />
                    <span>{{ item.action.label }}</span>
                  </a>
                </div>
              </article>
            </div>
          </div>

          <footer class="vc-ann-footer">
            <div class="vc-ann-footer-left">
              <button
                v-if="!isAutoMode"
                type="button"
                class="btn sm"
                :disabled="announcementsLoading"
                @click="checkForAppAnnouncements({ silent: false, force: true, autoOpenUnread: false })"
              >
                <IconSvg name="refresh" :size="12" />
                <span>{{ announcementsLoading ? t('modal.ann.refreshing') : t('modal.ann.refreshBtn') }}</span>
              </button>
              <button
                v-else-if="hasMoreHistory"
                type="button"
                class="btn sm"
                @click="showAllAnnouncementsInModal"
              >
                <span>{{ t('modal.ann.viewAll', { count: announcementItems.length }) }}</span>
              </button>
              <span v-else class="muted vc-ann-privacy">{{ t('modal.ann.privacyNote') }}</span>
            </div>

            <div class="vc-ann-footer-right">
              <a
                v-if="isAutoMode && visibleItems[0]?.action"
                class="btn sm primary"
                :href="visibleItems[0].action.url"
                target="_blank"
                rel="noopener noreferrer"
                @click.prevent="openLink(visibleItems[0].action.url)"
              >
                <IconSvg name="external-link" :size="12" />
                <span>{{ visibleItems[0].action.label }}</span>
              </a>
              <button
                type="button"
                class="btn sm"
                :class="{ primary: !(isAutoMode && visibleItems[0]?.action) }"
                @click="closeAnnouncementModal"
              >
                {{ isAutoMode ? t('common.gotIt') : t('common.close') }}
              </button>
            </div>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.vc-ann-mask {
  background: var(--overlay);
  z-index: var(--z-modal);
}

.vc-ann-dialog {
  width: min(620px, calc(100vw - 32px));
  max-height: 84vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.vc-ann-head {
  padding: 10px 14px;
  flex: none;
}

.vc-ann-title-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.vc-ann-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.vc-ann-time {
  font-size: 0.76rem;
}

.vc-ann-body {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.vc-ann-empty {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 18px 14px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--panel) 84%, transparent);
  color: var(--muted);
  font-size: 0.88rem;
}

.vc-ann-empty.warn {
  border-color: color-mix(in srgb, var(--warn) 42%, var(--panel-border));
  color: var(--text);
}

.vc-ann-list {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.vc-ann-item {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.vc-ann-item + .vc-ann-item {
  padding-top: 16px;
  border-top: 1px solid var(--panel-border);
}

.vc-ann-item-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.vc-ann-item-title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.vc-ann-item-title {
  margin: 0;
  font-size: 1.02rem;
  line-height: 1.45;
  color: var(--text);
}

.vc-ann-new-badge {
  flex: none;
  padding: 1px 7px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  color: var(--accent);
  font-size: 0.74rem;
  font-weight: 600;
}

.vc-ann-item-date {
  flex: none;
  font-size: 0.78rem;
}

.vc-ann-item-text {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.75;
  font-size: 0.9rem;
  color: var(--text);
}

.vc-ann-inline-link {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.vc-ann-images {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 8px;
}

.vc-ann-figure {
  margin: 0;
  padding: 4px;
  border: 1px solid var(--panel-border);
  border-radius: var(--r-ctrl);
  background: var(--panel);
  overflow: hidden;
}

.vc-ann-figure img {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 10;
  object-fit: cover;
  border-radius: calc(var(--r-ctrl) - 2px);
}

.vc-ann-item-action {
  display: flex;
  align-items: center;
  padding-top: 2px;
}

.vc-ann-item-action a,
.vc-ann-footer-right a {
  text-decoration: none;
}

.vc-ann-footer {
  flex: none;
  padding: 10px 14px;
  border-top: 1px solid var(--panel-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.vc-ann-footer-left,
.vc-ann-footer-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.vc-ann-privacy {
  font-size: 0.76rem;
}

.vc-ann-fade-enter-active,
.vc-ann-fade-leave-active {
  transition: opacity var(--dur-fast) var(--ease-out-expo);
}

.vc-ann-fade-enter-from,
.vc-ann-fade-leave-to {
  opacity: 0;
}
</style>
