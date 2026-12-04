<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { APP_BRAND_NAME, APP_REPO_URL } from '@/data/app-branding';
import { webNoticeSubtitle } from '@vocalcut/edition';
import { workspaceIconUrl } from '@/data/workspace-images';
import { startupBootCompleted } from '@/data/startup-splash';
import IconSvg from '@/components/common/IconSvg.vue';

const SESSION_DISMISS_KEY = 'vf.webOfflineNotice.dismissed.v1';

const emit = defineEmits<{ visibility: [value: boolean] }>();
const isPublicWebHost = __APP_STATIC_WEB__;
const open = ref(false);

const releasesUrl = computed(() => `${APP_REPO_URL}/releases`);

function checkShouldOpen(): void {
  if (!isPublicWebHost) return;
  try {
    if (sessionStorage.getItem(SESSION_DISMISS_KEY) === '1') return;
  } catch {
    // ignore storage errors
  }
  open.value = true;
  emit('visibility', true);
}

watch(
  startupBootCompleted,
  (done) => {
    if (done) checkShouldOpen();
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
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="export-modal-mask"
      role="dialog"
      aria-modal="true"
      aria-label="网页版功能说明"
      @click.self="dismiss"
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
          <h3 class="web-offline-title">声音在自己的浏览器里计算</h3>
          <p class="web-offline-desc">
            打开网页后会在后台下载并准备本站提供的合成模型，可直接进入工作台输入文本。其他模型在使用时加载。设置中的浏览器模型列表显示下载大小及缓存状态。
          </p>
          <p class="web-offline-desc muted">
            VTL 声道几何与物理发声在浏览器中计算。不同站点提供的神经模型和音色可能不同，MP4/GIF 编码仍使用桌面引擎。
          </p>

          <div class="web-offline-actions">
            <button type="button" class="btn sm primary" @click="dismiss">
              <span>进入网页版</span>
            </button>
            <a
              :href="releasesUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="btn sm"
            >
              <IconSvg name="download" :size="13" />
              <span>前往下载离线应用</span>
            </a>
            <a
              :href="APP_REPO_URL"
              target="_blank"
              rel="noopener noreferrer"
              class="btn sm"
            >
              <IconSvg name="external-link" :size="12" />
              <span>查看 GitHub 项目与本地运行说明</span>
            </a>

          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.web-offline-card {
  width: 540px;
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
  gap: 10px;
}

.web-offline-title {
  margin: 0;
  font-size: 1.08rem;
  line-height: 1.4;
  color: var(--text);
}

.web-offline-desc {
  margin: 0;
  font-size: 0.92rem;
  line-height: 1.64;
  color: var(--text);
}

.web-offline-actions {
  margin-top: 8px;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.web-offline-actions a.btn {
  text-decoration: none;
}
</style>
