<script setup lang="ts">
import { computed } from 'vue';
import IconSvg from './IconSvg.vue';
import { browserModelStatusSummary, isBrowserModelBusy } from '@/data/browser-model-activity';
import { resolveAlternateWebMirror } from '@/data/web-mirrors';
import { t } from '@/i18n';

const isStaticWebHost = __APP_STATIC_WEB__;
const alternateMirror = computed(() => resolveAlternateWebMirror());
</script>

<template>
  <Teleport to="body">
    <div
      v-if="browserModelStatusSummary.foregroundWaiting && isBrowserModelBusy"
      class="bm-banner-host"
      role="status"
      aria-live="polite"
    >
      <div class="bm-banner-card">
        <div class="bm-banner-head">
          <span class="bm-spinner" aria-hidden="true" />
          <div class="bm-banner-titles">
            <strong>{{ browserModelStatusSummary.title }}</strong>
            <small class="muted">
              {{ t('browserModel.autoRunAfter', { action: browserModelStatusSummary.actionLabel }) }}
            </small>
          </div>
          <span v-if="browserModelStatusSummary.pct !== null" class="mono bm-pct">
            {{ browserModelStatusSummary.pct }}%
          </span>
          <IconSvg v-else name="download" :size="14" class="bm-icon-muted" />
        </div>
        <div class="bm-progress-track" aria-hidden="true">
          <div
            class="bm-progress-fill"
            :class="{ 'is-indeterminate': browserModelStatusSummary.pct === null }"
            :style="
              browserModelStatusSummary.pct !== null
                ? { width: `${browserModelStatusSummary.pct}%` }
                : undefined
            "
          />
        </div>
        <div class="bm-banner-foot">
          <p class="bm-banner-detail muted">{{ browserModelStatusSummary.detail }}</p>
          <a
            v-if="isStaticWebHost"
            class="bm-mirror-link"
            :href="alternateMirror.targetUrl"
            :title="alternateMirror.slowHint"
          >
            {{ alternateMirror.statusLabel }}
          </a>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.bm-banner-host {
  position: fixed;
  left: 50%;
  bottom: 34px;
  transform: translateX(-50%);
  z-index: var(--z-popover);
  width: min(440px, calc(100vw - 32px));
  pointer-events: none;
}

.bm-banner-card {
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 10px 13px;
  border-radius: var(--r-panel);
  background: var(--popover-bg);
  backdrop-filter: var(--glass-backdrop);
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 44%, var(--panel-border));
  box-shadow: var(--popover-shadow);
  color: var(--text);
}

.bm-banner-head {
  display: flex;
  align-items: center;
  gap: 9px;
}

.bm-banner-titles {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.bm-banner-titles strong {
  font-size: 0.916667rem;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bm-banner-titles small {
  font-size: 0.791667rem;
  line-height: 1.3;
}

.bm-pct {
  font-size: 0.875rem;
  font-weight: 700;
  color: var(--accent);
}

.bm-icon-muted {
  color: var(--accent);
  flex: none;
}

.bm-spinner {
  width: 14px;
  height: 14px;
  flex: none;
  border-radius: var(--r-pill);
  border: 2px solid color-mix(in srgb, var(--accent) 28%, transparent);
  border-top-color: var(--accent);
  animation: bm-spin 0.85s linear infinite;
}

.bm-progress-track {
  width: 100%;
  height: 5px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  overflow: hidden;
}

.bm-progress-fill {
  height: 100%;
  border-radius: var(--r-pill);
  background: var(--accent);
  transition: width var(--dur-fast) var(--ease-out-expo);
}

.bm-progress-fill.is-indeterminate {
  width: 42%;
  animation: bm-slide 1.2s ease-in-out infinite;
}

.bm-banner-foot {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.bm-banner-detail {
  margin: 0;
  font-size: 0.791667rem;
  line-height: 1.35;
}

.bm-mirror-link {
  font-size: 0.791667rem;
  line-height: 1.35;
  color: var(--accent);
  text-decoration: none;
  white-space: nowrap;
}

.bm-mirror-link:hover {
  text-decoration: underline;
}

@keyframes bm-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes bm-slide {
  0% {
    transform: translateX(-110%);
  }
  100% {
    transform: translateX(260%);
  }
}
</style>
