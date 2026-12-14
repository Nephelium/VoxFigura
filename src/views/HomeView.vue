<script setup lang="ts">
import { computed } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import NavArtwork from '@/components/common/NavArtwork.vue';
import SpeakerReferenceControls from '@/components/common/SpeakerReferenceControls.vue';
import VoiceRenderSelect from '@/components/common/VoiceRenderSelect.vue';
import { openCardStudio } from '@/components/phonetic-card/session';
import {
  APP_BRAND_NAME,
  APP_CONTACT_EMAIL,
  APP_QQ_GROUP_NAME,
  APP_QQ_GROUP_NUMBER,
} from '@/data/app-branding';
import { describeEngineStatus } from '@/data/engine-status';
import { recentToolIds, type RecentToolId } from '@/data/recent-tools';
import { selectWorkbenchNav, WORKBENCH_NAV_ITEMS } from '@/data/workbench-nav';
import { workspaceIconUrl } from '@/data/workspace-images';
import { useWorkbenchStore } from '@/stores/workbench';

interface HomeToolEntry {
  id: RecentToolId;
  fallbackLabel: string;
  detail: string;
}

interface HomeToolGroup {
  code: string;
  label: string;
  icon: string;
  entries: readonly HomeToolEntry[];
}

const store = useWorkbenchStore();
const navMap = new Map(WORKBENCH_NAV_ITEMS.map((item) => [item.id, item]));

const TOOL_GROUPS: readonly HomeToolGroup[] = [
  {
    code: '01',
    label: '发音与重建',
    icon: 'phonetics-group',
    entries: [
      {
        id: 'ipa',
        fallbackLabel: '国际音标表 Plus',
        detail: 'IPA、extIPA 与 VoQS 查表听音，查看舌位与语谱对照。',
      },
      {
        id: 'main',
        fallbackLabel: '语音合成',
        detail: '输入文字或音标，联动物理声道与神经声码器调控音高和时长。',
      },
      {
        id: 'm27',
        fallbackLabel: '声道动态重建',
        detail: '导入录音反演 50 Hz 动态声道构型与三视图解剖动画。',
      },
    ],
  },
  {
    code: '02',
    label: '调控与实验',
    icon: 'experiment-group',
    entries: [
      {
        id: 'mixer',
        fallbackLabel: '发声调音台',
        detail: '时变调制发声态，或在双人音色特征之间平滑混合。',
      },
      {
        id: 'continuum',
        fallbackLabel: '声道连续统',
        detail: '在两个声道构型间连续插值，生成 1D（2–51 步）或 2D（最高 16×8 格）感知刺激矩阵。',
      },
      {
        id: 'dialect',
        fallbackLabel: '发音词典管理',
        detail: '管理多语词典、20 套古汉语拟音与汉语方言词典，支持手绘五度调型、连读变调与个人词表。',
      },
    ],
  },
  {
    code: '03',
    label: '探索与创作',
    icon: 'production-group',
    entries: [
      {
        id: 'explore',
        fallbackLabel: '发音探索',
        detail: '导入 PDF、Word、Excel 或检索维基，点音标听声道并微调时长与基频。',
      },
      {
        id: 'arranger',
        fallbackLabel: '编曲',
        detail: '编写逐字简谱与歌词，在钢琴卷帘中微调音高、抢拍与演唱。',
      },
      {
        id: 'stage',
        fallbackLabel: '剪辑',
        detail: '将声道动画、伴奏录音与字幕排入多轨时间线并实时监看。',
      },
    ],
  },
];

const ENTRY_LOOKUP = new Map<RecentToolId, HomeToolEntry>(
  TOOL_GROUPS.flatMap((group) => group.entries.map((entry) => [entry.id, entry] as const)),
);

const STARTER_IDS: readonly RecentToolId[] = ['ipa', 'main', 'm27'];

function toolLabel(id: RecentToolId): string {
  return navMap.get(id)?.label ?? ENTRY_LOOKUP.get(id)?.fallbackLabel ?? '发音卡';
}

function toolArtwork(id: RecentToolId): string {
  return navMap.get(id)?.artwork ?? (id === 'explore' ? 'assistant' : id);
}

function launchTool(id: RecentToolId): void {
  if (id === 'card') {
    openCardStudio('home');
    return;
  }
  const tool = navMap.get(id);
  if (tool) selectWorkbenchNav(store, tool);
}

const recentEntries = computed(() =>
  recentToolIds.value.map((id) => ({
    id,
    label: toolLabel(id),
    artwork: toolArtwork(id),
  })),
);

const starterEntries = computed(() =>
  STARTER_IDS.map((id) => ({
    id,
    label: toolLabel(id),
    artwork: toolArtwork(id),
  })),
);

const engineBadge = computed(() => {
  const info = describeEngineStatus(store.engineStatus.value);
  return { tone: info.tone, text: info.label };
});

function copyContactText(text: string, label: string): void {
  if (!navigator.clipboard?.writeText) {
    store.pushToast(`请手动复制${label}：${text}`, 'info', 2600);
    return;
  }
  void navigator.clipboard.writeText(text).then(
    () => store.pushToast(`已复制${label}：${text}`, 'info', 2000),
    () => store.pushToast(`复制失败，请手动复制${label}：${text}`, 'warning', 2600),
  );
}
</script>

<template>
  <main class="home-view" aria-labelledby="home-title">
    <div class="home-stage">
      <!-- Hero Welcome Header -->
      <header class="home-hero">
        <div class="hero-identity">
          <div class="hero-icon-frame" aria-hidden="true">
            <img class="hero-icon" :src="workspaceIconUrl" alt="" />
          </div>
          <div class="hero-copy">
            <p class="hero-eyebrow mono">{{ APP_BRAND_NAME.toUpperCase() }} · 48 KHZ VOCAL TRACT STUDIO</p>
            <h1 id="home-title" class="hero-title">从这里开始</h1>
            <p class="hero-subtitle">选择一个工具，开展物理声道建模、发音实验或声乐编曲。</p>
          </div>
        </div>

        <div class="hero-actions">
          <button
            type="button"
            class="hero-pill engine-pill"
            data-tour="home-engine"
            :data-tone="engineBadge.tone"
            title="查看与配置本地引擎和模型"
            @click="store.openOverlay('settings', 'engine')"
          >
            <span class="engine-dot" aria-hidden="true" />
            <span class="engine-text">{{ engineBadge.text }}</span>
          </button>

          <div class="hero-btn-row">
            <button
              type="button"
              class="hero-pill action-pill"
              @click="openCardStudio('home')"
            >
              <NavArtwork item="card" />
              <span>发音卡</span>
            </button>
            <button
              type="button"
              class="hero-pill action-pill"
              @click="store.openOverlay('settings', 'appearance')"
            >
              <NavArtwork item="workspace-background" />
              <span>外观与背景</span>
            </button>
            <button
              type="button"
              class="hero-pill action-pill"
              @click="store.referencesModalOpen.value = true"
            >
              <NavArtwork item="acknowledgments" />
              <span>开源与学术致谢</span>
            </button>
          </div>
        </div>
      </header>

      <section class="home-synthesis" data-tour="home-synthesis" aria-labelledby="home-synthesis-heading">
        <div class="section-bar">
          <h2 id="home-synthesis-heading">合成设置</h2>
          <span class="section-note">全局默认声纹与声道渲染 · 实时同步至各工作台</span>
        </div>

        <div class="home-synthesis-grid">
          <article class="synth-card" data-tour="home-synth-speaker">
            <header class="synth-card-head">
              <span class="synth-badge" aria-hidden="true">
                <NavArtwork item="m27" class="tool-art" />
              </span>
              <div class="synth-copy">
                <strong class="synth-title">神经合成参考声纹</strong>
                <small class="synth-sub">Vox2Spk-Lite 提取 512 维音色</small>
              </div>
            </header>
            <div class="synth-card-ctrl">
              <SpeakerReferenceControls />
            </div>
          </article>

          <article class="synth-card" data-tour="home-synth-render">
            <header class="synth-card-head">
              <span class="synth-badge" aria-hidden="true">
                <NavArtwork item="engine" class="tool-art" />
              </span>
              <div class="synth-copy">
                <strong class="synth-title">声道转语音</strong>
                <small class="synth-sub">Tract2Vox-Lite 声码器或 VTL 物理求解</small>
              </div>
            </header>
            <div class="synth-card-ctrl">
              <VoiceRenderSelect class="synth-full-sel" />
            </div>
          </article>
        </div>
      </section>

      <!-- All Tools Section -->
      <section class="home-catalog" data-tour="home-catalog" aria-labelledby="home-tools-heading">
        <div class="section-bar">
          <h2 id="home-tools-heading">全部工具</h2>
          <span class="section-note">9 个工作台入口 · 覆盖语音分析、声道调控与声乐创作</span>
        </div>

        <nav class="tool-groups" aria-label="全部工具">
          <section
            v-for="group in TOOL_GROUPS"
            :key="group.code"
            class="tool-group"
            :aria-label="group.label"
          >
            <header class="group-header">
              <span class="group-icon" aria-hidden="true">
                <NavArtwork :item="group.icon" :class="{ 'phonetics-art': group.icon === 'phonetics-group' }" />
              </span>
              <h3 class="group-title">{{ group.label }}</h3>
              <span class="group-code mono">{{ group.code }}</span>
            </header>

            <div class="group-list">
              <button
                v-for="entry in group.entries"
                :key="entry.id"
                type="button"
                class="tool-row"
                :data-tool-id="entry.id"
                @click="launchTool(entry.id)"
              >
                <span class="tool-badge" aria-hidden="true">
                  <NavArtwork :item="toolArtwork(entry.id)" class="tool-art" />
                </span>
                <span class="tool-copy">
                  <strong class="tool-name">{{ toolLabel(entry.id) }}</strong>
                  <small class="tool-desc">{{ entry.detail }}</small>
                </span>
                <IconSvg name="chevron-right" :size="14" class="tool-chevron" />
              </button>
            </div>
          </section>
        </nav>
      </section>

      <!-- Recently Used Panel -->
      <section class="recent-panel" aria-labelledby="home-recent-heading">
        <div class="recent-lead">
          <h2 id="home-recent-heading" class="recent-heading">
            <NavArtwork item="recent-tools" />
            <span>最近使用</span>
          </h2>
          <span v-if="!recentEntries.length" class="section-note recent-empty-note">尚未记录历史 · 常用入口</span>
        </div>

        <div class="recent-chips">
          <button
            v-for="item in recentEntries.length ? recentEntries : starterEntries"
            :key="item.id"
            type="button"
            class="recent-chip"
            :class="{ 'starter-chip': !recentEntries.length }"
            @click="launchTool(item.id)"
          >
            <NavArtwork :item="item.artwork" class="chip-art" />
            <span>{{ item.label }}</span>
            <IconSvg name="chevron-right" :size="12" class="chip-arrow" />
          </button>
        </div>

        <span v-if="recentEntries.length" class="section-note recent-tail-note">本机打开过的工具</span>
      </section>

      <!-- Footer Guide & Technical Report Banners -->
      <div class="home-banners">
        <button type="button" class="guide-banner" @click="store.openOverlay('guide')">
          <span class="banner-icon" aria-hidden="true">
            <NavArtwork item="getting-started" />
          </span>
          <span class="banner-copy">
            <strong>第一次使用？</strong>
            <span>了解工作台基本操作、VoQS 标注语法与快捷键速查</span>
          </span>
          <span class="banner-action">
            <span>打开帮助</span>
            <IconSvg name="arrow-right" :size="13" />
          </span>
        </button>

        <button type="button" class="guide-banner" @click="store.openOverlay('model-report')">
          <span class="banner-icon" aria-hidden="true">
            <NavArtwork item="model-matrix" />
          </span>
          <span class="banner-copy">
            <strong>端侧 9 模矩阵</strong>
            <span>查阅 Vox2Tract-Lite、Tract2Vox-Lite 与 VTL 2.4 架构报告</span>
          </span>
          <span class="banner-action">
            <span>模型报告</span>
            <IconSvg name="arrow-right" :size="13" />
          </span>
        </button>
      </div>

      <!-- Footer Contact & Community Strip -->
      <footer class="home-contact-strip selectable" aria-label="联系方式与交流群">
        <span class="contact-strip-title">联系与交流</span>
        <div class="contact-strip-items">
          <div class="contact-item">
            <IconSvg name="mail" :size="13" class="contact-icon" />
            <span class="contact-label">邮箱</span>
            <a :href="`mailto:${APP_CONTACT_EMAIL}`" class="contact-value mono">{{ APP_CONTACT_EMAIL }}</a>
            <button
              type="button"
              class="btn xs icon-only"
              title="复制邮箱地址"
              aria-label="复制邮箱地址"
              @click="copyContactText(APP_CONTACT_EMAIL, '邮箱')"
            >
              <IconSvg name="copy" :size="11" />
            </button>
          </div>
          <div class="contact-item">
            <IconSvg name="users" :size="13" class="contact-icon" />
            <span class="contact-label">QQ 交流群</span>
            <span class="contact-group">{{ APP_QQ_GROUP_NAME }}</span>
            <span class="contact-value mono">{{ APP_QQ_GROUP_NUMBER }}</span>
            <button
              type="button"
              class="btn xs icon-only"
              title="复制 QQ 群号"
              aria-label="复制 QQ 群号"
              @click="copyContactText(APP_QQ_GROUP_NUMBER, 'QQ 群号')"
            >
              <IconSvg name="copy" :size="11" />
            </button>
          </div>
        </div>
      </footer>
    </div>
  </main>
</template>

<style scoped>
.home-view {
  position: relative;
  z-index: var(--z-base);
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: auto;
  scrollbar-width: thin;
  animation: vcViewFadeIn 220ms var(--ease-out-expo, cubic-bezier(0.22, 1, 0.36, 1));
}

.home-stage {
  width: 100%;
  max-width: min(1520px, 100%);
  min-height: min(100%, 860px);
  margin: auto;
  padding: clamp(10px, 1.5vh, 26px) clamp(18px, 2.8vw, 42px) clamp(10px, 1.5vh, 24px);
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: clamp(9px, 1.4vh, 20px);
}

.home-synthesis {
  display: flex;
  flex-direction: column;
}

.home-synthesis-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: clamp(12px, 1.2vw, 18px);
  align-items: stretch;
}

.synth-card {
  --card-accent: var(--accent);
  --card-tint: color-mix(in srgb, var(--accent) 11%, transparent);
  min-width: 0;
  border-radius: var(--r-panel);
  padding: 9px 13px 10px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 7px;
  background: linear-gradient(155deg, var(--card-tint), transparent 55%), var(--panel-bg);
  backdrop-filter: var(--glass-backdrop);
  -webkit-backdrop-filter: var(--glass-backdrop);
  border: var(--border-w) solid var(--panel-border);
  box-shadow: var(--panel-shadow);
  transition: border-color var(--dur-fast) var(--ease-out-expo);
}

.synth-card:hover {
  border-color: color-mix(in srgb, var(--card-accent) 44%, var(--panel-border));
}

.synth-card-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.synth-badge {
  width: 26px;
  height: 26px;
  border-radius: var(--r-ctrl, 7px);
  flex: none;
  display: grid;
  place-items: center;
  color: var(--card-accent);
  background: color-mix(in srgb, var(--card-accent) 13%, var(--panel));
  border: 1px solid color-mix(in srgb, var(--card-accent) 30%, transparent);
}

.synth-badge .tool-art {
  width: 18px;
  height: 18px;
}

.synth-copy {
  display: flex;
  flex-direction: row;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.synth-title {
  font-size: 0.94rem;
  font-weight: 650;
  color: var(--text);
  line-height: 1.25;
  flex: none;
}

.synth-sub {
  font-size: 0.8rem;
  color: var(--muted);
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.synth-card-ctrl {
  display: flex;
  align-items: center;
  min-width: 0;
  width: 100%;
}

.synth-card-ctrl :deep(.synth-full-sel) {
  width: 100% !important;
  flex: 1 1 auto;
}

.synth-card-ctrl :deep(.vc-sel-btn:not(:disabled)) {
  background: var(--themed-button-bg);
  border-color: var(--themed-button-border);
}

.synth-card-ctrl :deep(.vc-sel-btn:not(:disabled):is(:hover, :focus-visible, [aria-expanded="true"])) {
  background: var(--themed-button-hover-bg);
}

/* Shared skin-aware card surface so all 8 skins & custom backdrops stay consistent */
.tool-group,
.recent-panel,
.guide-banner,
.hero-pill {
  background: var(--panel-bg);
  backdrop-filter: var(--glass-backdrop);
  -webkit-backdrop-filter: var(--glass-backdrop);
  border: var(--border-w) solid var(--panel-border);
  box-shadow: var(--panel-shadow);
}

/* Hero Welcome Header */
.home-hero {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 0 2px;
  flex-wrap: wrap;
}

.hero-identity {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.hero-icon-frame {
  width: clamp(48px, 3.6vw, 60px);
  height: clamp(48px, 3.6vw, 60px);
  flex: none;
  border-radius: var(--r-panel);
  padding: 4px;
  background: var(--panel-bg);
  backdrop-filter: var(--glass-backdrop);
  border: var(--border-w) solid var(--panel-border);
  box-shadow: var(--panel-shadow);
  display: grid;
  place-items: center;
}

.hero-icon {
  width: 100%;
  height: 100%;
  object-fit: contain;
  border-radius: max(0px, calc(var(--r-panel) - 3px));
  display: block;
}

.hero-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.hero-eyebrow {
  margin: 0;
  font-size: 0.78rem;
  font-weight: 600;
  letter-spacing: 0.12em;
  color: color-mix(in srgb, var(--accent) 82%, var(--muted));
}

.hero-title {
  margin: 0;
  font-family: var(--font-ui);
  font-size: clamp(1.55rem, 1.9vw, 2.05rem);
  font-weight: 700;
  letter-spacing: -0.015em;
  line-height: 1.15;
  color: var(--text);
  text-shadow: 0 1px 14px color-mix(in srgb, var(--app) 55%, transparent);
}

.hero-subtitle {
  margin: 1px 0 0;
  font-size: 0.94rem;
  color: color-mix(in srgb, var(--text) 72%, var(--muted));
  line-height: 1.35;
}

.hero-actions {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  flex: none;
}

.hero-btn-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.hero-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 28px;
  padding: 0 11px;
  border-radius: var(--r-ctrl);
  color: var(--text);
  font-size: 0.9rem;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition:
    border-color var(--dur-fast) var(--ease-out-expo),
    background-color var(--dur-fast) var(--ease-out-expo),
    color var(--dur-fast) var(--ease-out-expo),
    transform var(--dur-fast) var(--ease-out-expo);
}

.hero-pill:hover,
.hero-pill:focus-visible {
  border-color: color-mix(in srgb, var(--accent) 52%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 68%, var(--panel));
  color: var(--accent);
  transform: translateY(-1px);
}

.action-pill {
  background: var(--themed-button-bg);
  border-color: var(--themed-button-border);
}

.engine-pill {
  height: 25px;
  padding: 0 10px;
  font-size: 0.84rem;
  border-radius: 999px;
}

.engine-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: none;
  background: var(--warning);
}

.engine-pill[data-tone="ok"] .engine-dot {
  background: var(--success);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--success) 20%, transparent);
}

.engine-pill[data-tone="checking"] .engine-dot {
  background: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 22%, transparent);
}

.engine-text {
  color: color-mix(in srgb, var(--text) 85%, var(--muted));
}

/* Section Headers */
.section-bar {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
  padding: 0 2px;
}

.section-bar h2 {
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 1rem;
  font-weight: 650;
  letter-spacing: 0.01em;
  color: var(--text);
}

.section-note {
  font-size: 0.85rem;
  color: var(--muted);
}

/* 3-Column Tool Groups Matrix */
.tool-groups {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: clamp(12px, 1.2vw, 18px);
  align-items: stretch;
}

.tool-group {
  --group-accent: var(--accent);
  --group-tint: color-mix(in srgb, var(--accent) 11%, transparent);
  min-width: 0;
  border-radius: var(--r-panel);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.group-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 13px;
  background: linear-gradient(95deg, var(--group-tint), transparent 88%);
  border-bottom: 1px solid color-mix(in srgb, var(--border) 62%, transparent);
}

.group-icon {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  display: grid;
  place-items: center;
  color: var(--group-accent);
  background: color-mix(in srgb, var(--group-accent) 14%, transparent);
  flex: none;
}

.phonetics-art {
  transform: rotate(90deg);
}

.group-title {
  margin: 0;
  flex: 1;
  font-size: 1rem;
  font-weight: 650;
  color: var(--group-accent);
  letter-spacing: 0.01em;
}

.group-code {
  font-size: 0.84rem;
  font-weight: 600;
  color: var(--group-accent);
  opacity: 0.78;
}

.group-list {
  display: flex;
  flex-direction: column;
  padding: 4px 8px 6px;
  flex: 1;
}

.tool-row {
  position: relative;
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) 14px;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 52px;
  padding: 7px 8px;
  border: 0;
  border-radius: calc(var(--r-ctrl, 6px) + 2px);
  background: color-mix(in srgb, var(--accent) 6%, transparent);
  color: var(--text);
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--dur-fast, 165ms) var(--ease-out-expo),
    transform var(--dur-fast, 165ms) var(--ease-out-expo);
}

.tool-row + .tool-row::before {
  content: "";
  position: absolute;
  top: 0;
  left: 8px;
  right: 8px;
  height: 1px;
  background: color-mix(in srgb, var(--border) 56%, transparent);
  transition: opacity var(--dur-fast, 165ms) ease;
}

.tool-row:hover,
.tool-row:focus-visible {
  background: var(--themed-button-hover-bg);
}

.tool-row:hover::before,
.tool-row:focus-visible::before,
.tool-row:hover + .tool-row::before,
.tool-row:focus-visible + .tool-row::before {
  opacity: 0;
}

.tool-badge {
  width: 34px;
  height: 34px;
  border-radius: var(--r-ctrl);
  display: grid;
  place-items: center;
  background: var(--themed-button-bg);
  border: var(--border-w) solid var(--themed-button-border);
  box-shadow: var(--ctrl-shadow);
  transition:
    transform var(--dur-fast) var(--ease-out-expo),
    border-color var(--dur-fast) var(--ease-out-expo),
    background-color var(--dur-fast) var(--ease-out-expo);
}

.tool-art {
  width: 20px;
  height: 20px;
}

.tool-row:hover .tool-badge,
.tool-row:focus-visible .tool-badge {
  transform: scale(1.05);
  border-color: color-mix(in srgb, var(--group-accent) 46%, var(--border));
  background: color-mix(in srgb, var(--group-accent) 15%, var(--panel));
}

.tool-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.tool-name {
  font-size: 0.98rem;
  font-weight: 630;
  line-height: 1.24;
  color: var(--text);
  transition: color var(--dur-fast, 165ms) ease;
}

.tool-row:hover .tool-name,
.tool-row:focus-visible .tool-name {
  color: var(--group-accent);
}

.tool-desc {
  font-size: 0.86rem;
  line-height: 1.34;
  color: var(--muted);
  white-space: normal;
}

.tool-chevron {
  color: var(--muted);
  opacity: 0.72;
  transition:
    transform var(--dur-fast, 165ms) var(--ease-out-expo),
    color var(--dur-fast, 165ms) ease,
    opacity var(--dur-fast, 165ms) ease;
}

.tool-row:hover .tool-chevron,
.tool-row:focus-visible .tool-chevron {
  color: var(--group-accent);
  opacity: 1;
  transform: translateX(3px);
}

/* Recently Used Panel */
.recent-panel {
  border-radius: var(--r-panel);
  padding: 8px 14px;
  display: flex;
  align-items: center;
  gap: 8px 14px;
  flex-wrap: wrap;
}

.recent-lead {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

.recent-heading {
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.96rem;
  font-weight: 650;
  color: var(--text);
  white-space: nowrap;
}

.recent-empty-note,
.recent-tail-note {
  white-space: nowrap;
}

.recent-tail-note {
  flex: none;
}

.recent-chips {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.recent-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--themed-button-border);
  background: var(--themed-button-bg);
  color: var(--text);
  font-size: 0.88rem;
  font-weight: 520;
  cursor: pointer;
  transition:
    border-color var(--dur-fast) var(--ease-out-expo),
    background-color var(--dur-fast) var(--ease-out-expo),
    color var(--dur-fast) var(--ease-out-expo),
    transform var(--dur-fast) var(--ease-out-expo);
}

.recent-chip:hover,
.recent-chip:focus-visible {
  border-color: color-mix(in srgb, var(--accent) 54%, var(--border));
  background: color-mix(in srgb, var(--selected) 74%, var(--panel));
  color: var(--accent);
  transform: translateY(-1px);
}

.chip-art {
  width: 15px;
  height: 15px;
}

.chip-arrow {
  color: var(--muted);
  opacity: 0.72;
  transition: transform var(--dur-fast, 165ms) var(--ease-out-expo), color var(--dur-fast, 165ms) ease;
}

.recent-chip:hover .chip-arrow,
.recent-chip:focus-visible .chip-arrow {
  color: var(--accent);
  transform: translateX(2px);
}

/* Bottom Guide & Report Strip */
.home-banners {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.guide-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 14px;
  border-radius: var(--r-panel);
  background: color-mix(in srgb, var(--accent) 10%, var(--panel-bg));
  color: var(--text);
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--dur-fast) var(--ease-out-expo),
    background-color var(--dur-fast) var(--ease-out-expo),
    transform var(--dur-fast) var(--ease-out-expo);
}

.guide-banner:hover,
.guide-banner:focus-visible {
  border-color: color-mix(in srgb, var(--accent) 48%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 46%, color-mix(in srgb, var(--panel) 78%, transparent));
  transform: translateY(-1px);
}

.banner-icon {
  width: 26px;
  height: 26px;
  border-radius: var(--r-ctrl);
  flex: none;
  display: grid;
  place-items: center;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}


.banner-copy {
  min-width: 0;
  flex: 1;
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px 10px;
}

.banner-copy strong {
  font-size: 0.94rem;
  font-weight: 630;
  color: var(--text);
  white-space: nowrap;
}

.banner-copy span {
  font-size: 0.86rem;
  color: var(--muted);
  line-height: 1.35;
}

.banner-action {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  font-size: 0.88rem;
  font-weight: 600;
  color: var(--accent);
  white-space: nowrap;
  transition: transform var(--dur-fast, 165ms) var(--ease-out-expo);
}

.guide-banner:hover .banner-action,
.guide-banner:focus-visible .banner-action {
  transform: translateX(2px);
}

/* Footer Contact & Community Strip */
.home-contact-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 14px;
  padding: 7px 14px;
  border-radius: var(--r-panel);
  background: var(--panel-bg);
  backdrop-filter: var(--glass-backdrop);
  -webkit-backdrop-filter: var(--glass-backdrop);
  border: var(--border-w) solid var(--panel-border);
  box-shadow: var(--panel-shadow);
  font-size: 0.86rem;
}

.contact-strip-title {
  font-weight: 620;
  color: var(--muted);
  white-space: nowrap;
}

.contact-strip-items {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 18px;
}

.contact-item {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  color: var(--text);
}

.contact-icon {
  color: var(--accent);
}

.contact-label {
  color: var(--muted);
  white-space: nowrap;
}

.contact-group {
  font-weight: 560;
}

.contact-value {
  color: var(--accent);
  font-weight: 560;
}

/* Responsive container queries */
@container desktop (max-width: 1120px) {
  .tool-groups {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .home-banners {
    grid-template-columns: 1fr;
  }
  .recent-tail-note {
    display: none;
  }
}

@container desktop (max-width: 960px) {
  .home-synthesis-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .synth-card[data-tour="home-synth-speaker"] {
    grid-column: 1 / -1;
  }
  .synth-copy {
    flex-direction: column;
    align-items: flex-start;
    gap: 1px;
  }
}

@container desktop (max-width: 760px) {
  .home-synthesis-grid {
    grid-template-columns: 1fr;
  }
  .tool-groups {
    grid-template-columns: 1fr;
  }
  .hero-actions {
    align-items: flex-start;
  }
}
</style>
