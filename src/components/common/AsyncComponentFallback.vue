<script setup lang="ts">
import IconSvg from '@/components/common/IconSvg.vue';
import { t } from '@/i18n';
import { reloadForLatestAppVersion } from '@/utils/chunk-recovery';

const props = withDefaults(
  defineProps<{
    mode: 'loading' | 'error';
    label: string;
    compact?: boolean;
    modal?: boolean;
    autoReloading?: boolean;
    resumeWorkspace?: string;
    onClose?: () => void;
  }>(),
  {
    compact: false,
    modal: false,
    autoReloading: false,
    resumeWorkspace: undefined,
    onClose: undefined,
  },
);

function handleReload(): void {
  reloadForLatestAppVersion({ resumeWorkspace: props.resumeWorkspace });
}
</script>

<template>
  <template v-if="compact">
    <button
      v-if="mode === 'error'"
      type="button"
      class="btn sm"
      :title="t('asyncFallback.compactErrorTitle', { label })"
      @click="handleReload"
    >
      <IconSvg name="refresh" :size="12" />
      <span>{{ t('asyncFallback.refreshPage') }}</span>
    </button>
  </template>

  <Teleport v-else-if="modal" to="body">
    <div
      class="export-modal-mask"
      :role="mode === 'error' ? 'alertdialog' : 'status'"
      aria-modal="true"
      :aria-label="t('asyncFallback.statusAria', { label })"
      @click.self="onClose?.()"
    >
      <section class="panel export-modal-card async-fallback-modal-card">
        <div v-if="mode === 'loading'" class="async-fallback-body">
          <div class="async-fallback-head">
            <IconSvg name="info" :size="16" class="async-fallback-icon" />
            <strong>{{ t('asyncFallback.loadingTitle', { label }) }}</strong>
          </div>
          <p class="muted async-fallback-desc">{{ t('asyncFallback.loadingDesc') }}</p>
        </div>

        <div v-else class="async-fallback-body">
          <div class="async-fallback-head">
            <IconSvg name="info" :size="18" class="async-fallback-icon is-warn" />
            <strong>{{ t('asyncFallback.errorTitle', { label }) }}</strong>
          </div>
          <p class="muted async-fallback-desc">
            {{
              autoReloading
                ? t('asyncFallback.autoReloadModal')
                : t('asyncFallback.staleDesc')
            }}
          </p>
          <div class="async-fallback-actions">
            <button type="button" class="btn sm primary" @click="handleReload">
              <IconSvg name="refresh" :size="13" />
              <span>{{ t('asyncFallback.refreshLatest') }}</span>
            </button>
            <button v-if="onClose" type="button" class="btn sm" @click="onClose">
              <span>{{ t('common.close') }}</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  </Teleport>

  <div v-else class="async-fallback-stage" :role="mode === 'error' ? 'alert' : 'status'" aria-live="polite">
    <section class="panel async-fallback-card">
      <div v-if="mode === 'loading'" class="async-fallback-body">
        <div class="async-fallback-head">
          <IconSvg name="info" :size="16" class="async-fallback-icon" />
          <strong>{{ t('asyncFallback.loadingTitle', { label }) }}</strong>
        </div>
        <p class="muted async-fallback-desc">{{ t('asyncFallback.loadingDesc') }}</p>
      </div>

      <div v-else class="async-fallback-body">
        <div class="async-fallback-head">
          <IconSvg name="info" :size="18" class="async-fallback-icon is-warn" />
          <strong>{{ t('asyncFallback.errorTitle', { label }) }}</strong>
        </div>
        <p class="muted async-fallback-desc">
          {{
            autoReloading
              ? t('asyncFallback.autoReloadStage')
              : t('asyncFallback.staleDesc')
          }}
        </p>
        <div class="async-fallback-actions">
          <button type="button" class="btn sm primary" @click="handleReload">
            <IconSvg name="refresh" :size="13" />
            <span>{{ t('asyncFallback.refreshLatest') }}</span>
          </button>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.async-fallback-stage {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: grid;
  place-items: center;
  padding: 20px;
}

.async-fallback-card,
.async-fallback-modal-card {
  width: min(440px, calc(100vw - 32px));
  padding: 18px 20px;
}

.async-fallback-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.async-fallback-head {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 1.04rem;
  color: var(--text);
}

.async-fallback-icon {
  color: var(--accent);
}

.async-fallback-icon.is-warn {
  color: var(--warning);
}

.async-fallback-desc {
  margin: 0;
  font-size: 0.92rem;
  line-height: 1.58;
}

.async-fallback-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 4px;
}
</style>
