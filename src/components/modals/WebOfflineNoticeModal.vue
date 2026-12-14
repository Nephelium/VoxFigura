<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { APP_BRAND_NAME, APP_REPO_URL } from '@/data/app-branding';
import { resolveAlternateWebMirror } from '@/data/web-mirrors';
import { webNoticeSubtitle } from '@vocalcut/edition';
import { workspaceIconUrl } from '@/data/workspace-images';
import { startupBootCompleted } from '@/data/startup-splash';
import { browserModelPreloadState, isBrowserModelBusy } from '@/data/browser-model-activity';
import IconSvg from '@/components/common/IconSvg.vue';

const SESSION_DISMISS_KEY = 'vf.webOfflineNotice.dismissed.v2';

const emit = defineEmits<{ visibility: [value: boolean] }>();
const isPublicWebHost = __APP_STATIC_WEB__;
const open = ref(false);

const releasesUrl = computed(() => `${APP_REPO_URL}/releases`);
const alternateMirror = computed(() => resolveAlternateWebMirror());
const preload = browserModelPreloadState;

const totalMb = computed(() =>
  preload.value.totalBytes > 0 ? `${(preload.value.totalBytes / 1048576).toFixed(1)} MiB` : '检测中…',
);
const loadedMb = computed(() =>
  preload.value.planned ? `${(preload.value.loadedBytes / 1048576).toFixed(1)} MiB` : '0.0 MiB',
);
const modelReady = computed(() => preload.value.ready || (!isBrowserModelBusy.value && preload.value.pct === 100));

function checkShouldOpen(): void {
  if (!isPublicWebHost) return;
  try {
    if (sessionStorage.getItem(SESSION_DISMISS_KEY) === '1') return;
  } catch {
    // ignore storage errors
  }
  if (preload.value.planned && preload.value.allInitiallyCached) return;
  open.value = true;
  emit('visibility', true);
}

watch(
  [startupBootCompleted, () => preload.value.planned, () => preload.value.allInitiallyCached],
  ([done, planned, allCached]) => {
    if (!done) return;
    if (planned && allCached) {
      if (open.value) {
        open.value = false;
        emit('visibility', false);
      }
      return;
    }
    checkShouldOpen();
  },
  { immediate: true },
);

function dismiss(): void {
  open.value = false;
  emit('visibility', false);
  try {
    sessionStorage.setItem(SESSION_DISMISS_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

function handleRequestClose(): void {
  if (open.value) dismiss();
}

onMounted(() => {
  window.addEventListener('vocalcut:request-close-web-notice', handleRequestClose);
});

onBeforeUnmount(() => {
  window.removeEventListener('vocalcut:request-close-web-notice', handleRequestClose);
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="export-modal-mask"
      role="dialog"
      aria-modal="true"
      aria-label="模型预加载与网页版说明"
      @click.self="dismiss"
      @keydown.esc.stop.prevent="dismiss"
    >
      <div class="export-modal-card web-offline-card">
        <div class="p-head">
          <span class="web-offline-head">
            <img :src="workspaceIconUrl" width="22" height="22" alt="" class="web-offline-icon" />
            <strong>{{ APP_BRAND_NAME }} · {{ webNoticeSubtitle }}</strong>
          </span>
          <button type="button" class="btn xs icon-only" title="关闭" @click="dismiss">
            <IconSvg name="close" :size="13" />
          </button>
        </div>

        <div class="p-body web-offline-body">
          <div class="web-preload-header">
            <h3 class="web-offline-title">
              {{ modelReady ? '浏览器端语音模型已准备就绪' : '正在双路拉取浏览器端语音模型' }}
            </h3>
            <span class="tree-tag mono web-route-tag">
              {{ preload.mirrorLabel }}
            </span>
          </div>

          <div class="web-progress-track" aria-hidden="true">
            <div
              class="web-progress-fill"
              :class="{ 'is-indeterminate': !preload.planned }"
              :style="preload.pct !== null ? { width: `${preload.pct}%` } : undefined"
            />
          </div>

          <div class="web-stats-grid mono">
            <div class="web-stat-cell">
              <span class="muted">模型总计</span>
              <strong>{{ totalMb }}</strong>
            </div>
            <div class="web-stat-cell">
              <span class="muted">已缓存</span>
              <strong>{{ loadedMb }}</strong>
            </div>
            <div class="web-stat-cell">
              <span class="muted">实时网速</span>
              <strong>{{ preload.speedLabel }}</strong>
            </div>
            <div class="web-stat-cell">
              <span class="muted">预计剩余</span>
              <strong>{{ preload.etaLabel }}</strong>
            </div>
          </div>

          <p class="web-offline-desc">
            音频计算全部在本地浏览器内完成。首次打开会自动同时探测国内镜像与 GitHub CDN 速度并择优下载写入本地缓存，下载完成后点选任意音标即可瞬时发声。
          </p>
          <p class="web-offline-desc muted">
            {{ alternateMirror.slowHint }}
          </p>
          <p v-if="preload.error" class="web-offline-desc web-warn-copy">
            {{ preload.error }}
          </p>
          <p v-else class="web-offline-desc muted">
            浏览器端已内置同源 24 kHz 神经合成与声道反演；如需免首启下载、原生多线程加速或高频批处理，也可下载 Windows 桌面版或按 GitHub 说明本地运行。
          </p>

          <div class="web-offline-actions">
            <button type="button" class="btn sm primary" @click="dismiss">
              <span>{{ modelReady ? '进入工作台' : '先进入浏览（后台继续下载）' }}</span>
            </button>
            <a
              :href="alternateMirror.targetUrl"
              class="btn sm"
              :title="alternateMirror.slowHint"
            >
              <IconSvg name="external-link" :size="12" />
              <span>切换至{{ alternateMirror.targetLabel }}</span>
            </a>
            <a
              :href="releasesUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="btn sm"
            >
              <IconSvg name="download" :size="13" />
              <span>下载桌面版</span>
            </a>
            <a
              :href="APP_REPO_URL"
              target="_blank"
              rel="noopener noreferrer"
              class="btn sm"
            >
              <IconSvg name="external-link" :size="12" />
              <span>GitHub 仓库</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.web-offline-card {
  width: 560px;
  max-width: 94vw;
  height: auto;
  max-height: 90vh;
}

.web-offline-head {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.web-offline-icon {
  border-radius: 5px;
}

.web-offline-body {
  padding: 18px 20px 20px;
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.web-preload-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.web-offline-title {
  margin: 0;
  font-size: 1.08rem;
  line-height: 1.4;
  color: var(--text);
}

.web-route-tag {
  font-size: 0.791667rem;
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 42%, var(--border));
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}

.web-progress-track {
  width: 100%;
  height: 7px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  overflow: hidden;
}

.web-progress-fill {
  height: 100%;
  border-radius: var(--r-pill);
  background: var(--accent);
  transition: width var(--dur-fast) var(--ease-out-expo);
}

.web-progress-fill.is-indeterminate {
  width: 38%;
  animation: web-preload-slide 1.2s ease-in-out infinite;
}

.web-stats-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  padding: 9px 11px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 64%, var(--panel));
}

.web-stat-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.web-stat-cell span {
  font-size: 0.78rem;
}

.web-stat-cell strong {
  font-size: 0.92rem;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.web-offline-desc {
  margin: 0;
  font-size: 0.92rem;
  line-height: 1.62;
  color: var(--text);
}

.web-warn-copy {
  color: var(--warning);
}

.web-offline-actions {
  margin-top: 4px;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.web-offline-actions a.btn {
  text-decoration: none;
}

@keyframes web-preload-slide {
  0% {
    transform: translateX(-110%);
  }
  100% {
    transform: translateX(270%);
  }
}

@media (max-width: 520px) {
  .web-stats-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
