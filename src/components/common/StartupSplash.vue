<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { APP_BRAND_NAME, getAppBrandTagline } from '@/data/app-branding';
import { closeStartupSplashPreview, markStartupBootCompleted, startupSplashPreviewOpen } from '@/data/startup-splash';
import { workspaceIconUrl } from '@/data/workspace-images';
import { t } from '@/i18n';
import { useWorkbenchStore } from '@/stores/workbench';

const props = defineProps<{
  readyTasks?: Promise<unknown>;
}>();

const store = useWorkbenchStore();

interface SplashStage {
  step: number;
  totalSteps: number;
  label: string;
  body: string;
  percent: number;
}

const stages = computed<readonly SplashStage[]>(() => [
  {
    step: 1,
    totalSteps: 3,
    label: t('splash.stage1Label'),
    body: t('splash.stage1Body'),
    percent: 28,
  },
  {
    step: 2,
    totalSteps: 3,
    label: t('splash.stage2Label'),
    body: t('splash.stage2Body'),
    percent: 66,
  },
  {
    step: 3,
    totalSteps: 3,
    label: t('splash.stage3Label'),
    body: t('splash.stage3Body'),
    percent: 94,
  },
]);

const doneStage = computed<SplashStage>(() => ({
  step: 3,
  totalSteps: 3,
  label: t('splash.doneLabel'),
  body: t('splash.doneBody'),
  percent: 100,
}));

const isPreviewMode = computed(() => startupSplashPreviewOpen.value);
const bootVisible = ref(true);
const currentStageIndex = ref<0 | 1 | 2 | 3>(0);
const currentStage = computed<SplashStage>(() =>
  currentStageIndex.value === 3 ? doneStage.value : stages.value[currentStageIndex.value],
);
const visible = computed(() => bootVisible.value || isPreviewMode.value);
const isDark = computed(() => store.resolvedColorMode.value === 'dark');

let activeTimers: number[] = [];
let disposed = false;

function clearTimers(): void {
  for (const id of activeTimers) window.clearTimeout(id);
  activeTimers = [];
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const id = window.setTimeout(resolve, ms);
    activeTimers.push(id);
  });
}

function removeStaticBootOverlay(): void {
  const staticEl = document.getElementById('vc-boot-splash');
  if (staticEl) staticEl.remove();
}

async function runBootSequence(): Promise<void> {
  const sp = new URLSearchParams(window.location.search);
  if (sp.get('splash') === 'preview') {
    bootVisible.value = false;
    removeStaticBootOverlay();
    startupSplashPreviewOpen.value = true;
    return;
  }

  removeStaticBootOverlay();
  currentStageIndex.value = 0;
  await delay(140);
  if (disposed) return;

  currentStageIndex.value = 1;
  const fontsPromise =
    typeof document !== 'undefined' && document.fonts?.ready
      ? Promise.race([document.fonts.ready, delay(600)])
      : delay(140);
  await Promise.all([fontsPromise, delay(200)]);
  if (disposed) return;

  currentStageIndex.value = 2;
  const tasksPromise = props.readyTasks
    ? Promise.race([props.readyTasks.catch(() => {}), delay(420)])
    : delay(180);
  await Promise.all([tasksPromise, delay(220)]);
  if (disposed) return;

  currentStageIndex.value = 3;
  await delay(240);
  if (disposed) return;

  bootVisible.value = false;
  markStartupBootCompleted();
}

async function runPreviewSequence(): Promise<void> {
  clearTimers();
  currentStageIndex.value = 0;
  await delay(720);
  if (disposed || !startupSplashPreviewOpen.value) return;

  currentStageIndex.value = 1;
  await delay(780);
  if (disposed || !startupSplashPreviewOpen.value) return;

  currentStageIndex.value = 2;
  await delay(860);
  if (disposed || !startupSplashPreviewOpen.value) return;

  currentStageIndex.value = 3;
  await delay(900);
  if (disposed || !startupSplashPreviewOpen.value) return;

  closeStartupSplashPreview();
}

function dismissPreview(): void {
  if (!isPreviewMode.value) return;
  clearTimers();
  closeStartupSplashPreview();
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && isPreviewMode.value) {
    e.preventDefault();
    dismissPreview();
  }
}

watch(startupSplashPreviewOpen, (open) => {
  if (open) {
    void runPreviewSequence();
  } else {
    clearTimers();
  }
});

onMounted(() => {
  window.addEventListener('keydown', onKeyDown);
  void runBootSequence();
});

onBeforeUnmount(() => {
  disposed = true;
  clearTimers();
  window.removeEventListener('keydown', onKeyDown);
});
</script>

<template>
  <Teleport to="body">
    <Transition name="vc-splash-fade">
      <div
        v-if="visible"
        class="vc-splash-backdrop"
        :class="{ 'is-dark': isDark, 'is-preview': isPreviewMode }"
        role="status"
        aria-live="polite"
        :aria-label="t('app.bootStage')"
        @click.self="dismissPreview"
      >
        <section class="vc-splash-card">
          <button
            v-if="isPreviewMode"
            type="button"
            class="vc-splash-close"
            :title="t('splash.closePreviewTitle')"
            :aria-label="t('splash.closePreviewAria')"
            @click="dismissPreview"
          >
            {{ t('splash.closePreview') }}
          </button>

          <header class="vc-splash-header">
            <img class="vc-splash-icon" :src="workspaceIconUrl" width="72" height="72" alt="" />
            <div class="vc-splash-brand">
              <h1 class="vc-splash-title">{{ APP_BRAND_NAME }}</h1>
              <p class="vc-splash-subtitle">{{ getAppBrandTagline() }}</p>
            </div>
          </header>

          <div class="vc-splash-rule" aria-hidden="true" />

          <div class="vc-splash-stage-row">
            <div class="vc-splash-stage-label">{{ currentStage.label }}</div>
            <div class="vc-splash-percent">{{ currentStage.percent }}%</div>
          </div>

          <p class="vc-splash-body">{{ currentStage.body }}</p>

          <div
            class="vc-splash-track"
            role="progressbar"
            :aria-valuenow="currentStage.percent"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div class="vc-splash-fill" :style="{ width: `${currentStage.percent}%` }" />
          </div>

          <footer class="vc-splash-footer">
            <span>{{ isPreviewMode ? t('splash.previewFooter') : t('splash.bootFooter') }}</span>
            <span class="vc-splash-steps">{{ currentStage.step }} / {{ currentStage.totalSteps }}</span>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.vc-splash-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-tooltip);
  display: grid;
  place-items: center;
  padding: 24px;
  background:
    radial-gradient(circle at 22% 18%, color-mix(in srgb, var(--violet) 26%, transparent), transparent 52%),
    radial-gradient(circle at 80% 82%, color-mix(in srgb, var(--teal) 14%, transparent), transparent 48%),
    color-mix(in srgb, var(--app) 92%, transparent);
  backdrop-filter: blur(12px) saturate(125%);
  -webkit-backdrop-filter: blur(12px) saturate(125%);
}

.vc-splash-backdrop.is-dark {
  background:
    radial-gradient(circle at 22% 18%, color-mix(in srgb, var(--violet) 24%, transparent), transparent 52%),
    radial-gradient(circle at 82% 84%, color-mix(in srgb, var(--teal) 16%, transparent), transparent 48%),
    color-mix(in srgb, var(--app) 90%, transparent);
}

.vc-splash-card {
  position: relative;
  width: min(620px, calc(100vw - 36px));
  min-height: 312px;
  padding: 32px 36px 26px;
  border-radius: var(--r-pill);
  background: linear-gradient(180deg, var(--panel) 0%, var(--sidebar) 100%);
  border: 1px solid var(--panel-border);
  box-shadow: var(--popover-shadow);
  display: flex;
  flex-direction: column;
  user-select: none;
}

.vc-splash-backdrop.is-dark .vc-splash-card {
  background: linear-gradient(180deg, var(--panel) 0%, var(--app) 100%);
  border-color: var(--panel-border);
  box-shadow: var(--popover-shadow);
}

.vc-splash-close {
  position: absolute;
  top: 16px;
  right: 18px;
  height: 26px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--ctrl-bg);
  color: var(--muted);
  font-size: 12px;
  font-family: var(--font-ui);
  cursor: pointer;
  transition: border-color var(--dur-fast) ease, color var(--dur-fast) ease, background-color var(--dur-fast) ease;
}

.vc-splash-close:hover {
  border-color: var(--accent);
  color: var(--text);
  background: var(--panel);
}

.vc-splash-backdrop.is-dark .vc-splash-close {
  border-color: var(--border);
  background: var(--ctrl-bg);
  color: var(--muted);
}

.vc-splash-backdrop.is-dark .vc-splash-close:hover {
  border-color: var(--accent);
  color: var(--text);
}

.vc-splash-header {
  display: flex;
  align-items: center;
  gap: 20px;
}

.vc-splash-icon {
  width: 72px;
  height: 72px;
  border-radius: var(--r-pill);
  object-fit: contain;
  flex: none;
  box-shadow: var(--ctrl-shadow);
}

.vc-splash-brand {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.vc-splash-title {
  margin: 0;
  font-family: "VC Lora", "Times New Roman", Georgia, serif;
  font-size: 33px;
  font-weight: 600;
  line-height: 1.12;
  letter-spacing: -0.01em;
  color: var(--text);
}

.vc-splash-backdrop.is-dark .vc-splash-title {
  color: var(--text);
}

.vc-splash-subtitle {
  margin: 0;
  font-family: "VC Noto Serif SC", "KaiTi", "STKaiti", serif;
  font-size: 15px;
  line-height: 1.4;
  color: var(--muted);
}

.vc-splash-backdrop.is-dark .vc-splash-subtitle {
  color: var(--muted);
}

.vc-splash-rule {
  height: 1px;
  margin: 22px 0 22px;
  background: linear-gradient(90deg, var(--border) 0%, color-mix(in srgb, var(--border) 16%, transparent) 100%);
}

.vc-splash-backdrop.is-dark .vc-splash-rule {
  background: linear-gradient(90deg, var(--border) 0%, color-mix(in srgb, var(--border) 12%, transparent) 100%);
}

.vc-splash-stage-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
}

.vc-splash-stage-label {
  font-family: "VC Noto Serif SC", "KaiTi", "STKaiti", serif;
  font-size: 20px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--text);
}

.vc-splash-backdrop.is-dark .vc-splash-stage-label {
  color: var(--text);
}

.vc-splash-percent {
  font-family: "VC Lora", "Times New Roman", Georgia, serif;
  font-size: 31px;
  font-weight: 500;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  color: var(--accent);
  flex: none;
}

.vc-splash-backdrop.is-dark .vc-splash-percent {
  color: var(--accent);
}

.vc-splash-body {
  margin: 10px 0 22px;
  font-family: "VC Noto Serif SC", "KaiTi", "STKaiti", var(--font-ui);
  font-size: 14.5px;
  line-height: 1.5;
  color: var(--muted);
}

.vc-splash-backdrop.is-dark .vc-splash-body {
  color: var(--muted);
}

.vc-splash-track {
  width: 100%;
  height: 10px;
  border-radius: 999px;
  background: var(--sidebar);
  overflow: hidden;
  box-shadow: var(--ctrl-inset);
}

.vc-splash-backdrop.is-dark .vc-splash-track {
  background: var(--sidebar);
  box-shadow: var(--ctrl-inset);
}

.vc-splash-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--violet) 0%, var(--accent) 100%);
  transition: width 360ms var(--ease-out-expo);
}

.vc-splash-backdrop.is-dark .vc-splash-fill {
  background: linear-gradient(90deg, var(--violet) 0%, var(--accent) 100%);
}

.vc-splash-footer {
  margin-top: auto;
  padding-top: 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-family: "VC Noto Serif SC", "KaiTi", "STKaiti", var(--font-ui);
  font-size: 13.5px;
  color: var(--muted);
}

.vc-splash-backdrop.is-dark .vc-splash-footer {
  color: var(--muted);
}

.vc-splash-steps {
  font-family: "VC Lora", "Times New Roman", Georgia, serif;
  font-size: 15px;
  font-variant-numeric: tabular-nums;
  flex: none;
}

.vc-splash-fade-enter-active,
.vc-splash-fade-leave-active {
  transition: opacity 260ms cubic-bezier(0.22, 1, 0.36, 1);
}

.vc-splash-fade-enter-from,
.vc-splash-fade-leave-to {
  opacity: 0;
}

.vc-splash-fade-enter-active .vc-splash-card,
.vc-splash-fade-leave-active .vc-splash-card {
  transition: transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
}

.vc-splash-fade-enter-from .vc-splash-card,
.vc-splash-fade-leave-to .vc-splash-card {
  transform: translateY(6px) scale(0.985);
}

@media (max-width: 560px) {
  .vc-splash-card {
    padding: 24px 22px 20px;
    min-height: 276px;
  }
  .vc-splash-icon {
    width: 56px;
    height: 56px;
  }
  .vc-splash-title {
    font-size: 26px;
  }
  .vc-splash-stage-label {
    font-size: 17px;
  }
  .vc-splash-percent {
    font-size: 25px;
  }
}
</style>
