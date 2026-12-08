<script setup lang="ts">
import IconSvg from '@/components/common/IconSvg.vue';

const props = defineProps<{
  activeHotspotId: string;
}>();

const emit = defineEmits<{
  (e: 'select', hotspotId: string): void;
}>();

function selectHotspot(id: string) {
  emit('select', id);
}

function isHot(id: string) {
  return props.activeHotspotId === id;
}
</script>

<template>
  <div class="bp-shell" data-blueprint="explore">
    <div class="bp-explore-grid">
      <!-- ======================== 左栏：知乎检索与阅读 (27%) ======================== -->
      <div class="bp-col-stack">
        <!-- 1. zhihu-bar -->
        <div
          class="bp-panel bp-hot bp-tight-panel bp-row-between"
          :class="{ 'is-active': isHot('zhihu-bar') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('zhihu-bar')"
          @keydown.enter.prevent="selectHotspot('zhihu-bar')"
          @keydown.space.prevent="selectHotspot('zhihu-bar')"
        >
          <span class="bp-badge">1</span>
          <span class="bp-title">
            <IconSvg name="book" :size="11" />
            知乎检索
          </span>
          <div class="bp-row-inline">
            <span class="btn xs bp-compact">个人偏好</span>
            <span class="btn xs bp-compact">连接配置</span>
          </div>
        </div>

        <!-- 2. search -->
        <div
          class="bp-panel bp-hot bp-tight-panel"
          :class="{ 'is-active': isHot('search') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('search')"
          @keydown.enter.prevent="selectHotspot('search')"
          @keydown.space.prevent="selectHotspot('search')"
        >
          <span class="bp-badge">2</span>
          <div class="bp-search-row">
            <div class="bp-mock-inp">
              <IconSvg name="search" :size="10" class="muted" />
              <span class="bp-placeholder">输入关键词或知乎链接…</span>
            </div>
            <span class="btn xs bp-compact">随机</span>
            <span class="btn xs primary bp-compact">搜索</span>
          </div>
        </div>

        <!-- 3. reader -->
        <div
          class="bp-panel bp-hot bp-flex-fill"
          :class="{ 'is-active': isHot('reader') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('reader')"
          @keydown.enter.prevent="selectHotspot('reader')"
          @keydown.space.prevent="selectHotspot('reader')"
        >
          <span class="bp-badge">3</span>
          <div class="bp-row-between bp-head-row">
            <span class="bp-sub-label">知乎问答摘录</span>
            <span class="btn xs bp-compact">
              <IconSvg name="sparkles" :size="9" />
              AI 提取文中发音
            </span>
          </div>

          <div class="bp-article-box">
            <div class="bp-article-title">普通话「算」和英语 swan 为什么听感接近却舌位不同？</div>
            <p class="bp-article-para">
              普通话「算」带前低元音与合口介音，标作
              <span class="bp-ipa-pill is-a ipa">[swan⁵¹]</span>
              ；英式 swan 舌后缩且圆唇更深，标作
              <span class="bp-ipa-pill is-b ipa">[swɒn]</span>
              ，点按词内音标即可即时发声比对。
            </p>
          </div>

          <div class="bp-ab-bar bp-mt-auto">
            <span class="bp-ab-slot is-a">
              <span class="bp-dot is-accent" />
              <span>音 A ·</span>
              <span class="ipa">[swan⁵¹]</span>
            </span>
            <span class="bp-ab-slot is-b">
              <IconSvg name="plus" :size="9" />
              <span>选音 B 对比</span>
            </span>
          </div>
        </div>
      </div>

      <!-- ======================== 中栏：对比舞台 + 声学图 + 控制岛 (47%) ======================== -->
      <div class="bp-col-stack">
        <!-- 4. stage-top -->
        <div
          class="bp-panel bp-hot bp-tight-panel bp-row-between bp-wrap-tight"
          :class="{ 'is-active': isHot('stage-top') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('stage-top')"
          @keydown.enter.prevent="selectHotspot('stage-top')"
          @keydown.space.prevent="selectHotspot('stage-top')"
        >
          <span class="bp-badge">4</span>
          <div class="bp-row-inline">
            <span class="bp-select-pill">主题: 算 / swan ▾</span>
            <span class="bp-select-pill">声学图: H(f) ▾</span>
            <span class="bp-select-pill">重叠对比 ▾</span>
          </div>
          <div class="bp-row-inline">
            <div class="seg bp-seg-mini">
              <button type="button" tabindex="-1">单音</button>
              <button type="button" class="active" tabindex="-1">双音</button>
            </div>
            <span class="btn xs primary bp-compact">
              <IconSvg name="send" :size="9" />
              带入工作台
            </span>
          </div>
        </div>

        <!-- 5. stage-main -->
        <div
          class="bp-panel bp-hot bp-stage-card"
          :class="{ 'is-active': isHot('stage-main') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('stage-main')"
          @keydown.enter.prevent="selectHotspot('stage-main')"
          @keydown.space.prevent="selectHotspot('stage-main')"
        >
          <span class="bp-badge">5</span>
          <div class="bp-row-between bp-head-row">
            <div class="bp-row-inline">
              <span class="bp-legend-item is-a">
                <i class="bp-line-swatch is-solid" />
                实线 A · 算
              </span>
              <span class="bp-legend-item is-b">
                <i class="bp-line-swatch is-dashed" />
                虚线 B · swan
              </span>
            </div>
            <span class="bp-check-inline"><IconSvg name="check" :size="10" /> 头部外廓</span>
          </div>

          <div class="bp-tract-stage">
            <svg class="bp-dual-tract-svg" viewBox="0 0 280 124" aria-label="双层叠影声道对比图">
              <!-- 头部外廓参考线 -->
              <path
                d="M 74 106 C 68 88, 60 72, 62 56 C 58 46, 62 34, 72 26 C 88 10, 126 6, 168 12 C 204 18, 224 44, 222 80 L 218 114"
                class="svg-head-outline"
              />
              <!-- 上颚与咽后壁 -->
              <path
                d="M 76 58 C 92 42, 126 28, 162 32 C 186 35, 198 52, 196 86 L 194 114"
                class="svg-palate-ref"
              />
              <!-- 音 A：普通话「算」彩色实线舌体（偏前） -->
              <path
                d="M 86 78 C 98 54, 122 48, 146 58 C 164 66, 170 86, 166 112 L 110 112 C 98 100, 90 90, 86 78 Z"
                class="svg-tongue-a"
              />
              <!-- 音 B：英语 swan 橙色虚线对比舌体（偏后圆唇） -->
              <path
                d="M 96 80 C 114 60, 144 46, 168 54 C 184 60, 188 84, 182 112 L 122 112 C 108 100, 100 90, 96 80 Z"
                class="svg-tongue-b"
              />
              <!-- 舌位方向注释 -->
              <g class="svg-label-txt">
                <text x="16" y="64">展唇 / 圆唇</text>
                <text x="200" y="62">舌根后缩致咽腔收窄</text>
              </g>
            </svg>
          </div>
        </div>

        <!-- 6. acoustic -->
        <div
          class="bp-panel bp-hot bp-tight-panel"
          :class="{ 'is-active': isHot('acoustic') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('acoustic')"
          @keydown.enter.prevent="selectHotspot('acoustic')"
          @keydown.space.prevent="selectHotspot('acoustic')"
        >
          <span class="bp-badge">6</span>
          <div class="bp-row-between bp-head-row">
            <span class="bp-sub-label">H(f) 共振谱 · A/B 双曲线对比</span>
            <span class="mono muted bp-micro-txt">0 – 5 kHz</span>
          </div>
          <svg class="bp-acoustic-svg" viewBox="0 0 280 56" aria-label="A/B 共振峰双曲线对比">
            <g class="svg-grid">
              <line x1="8" y1="12" x2="272" y2="12" />
              <line x1="8" y1="28" x2="272" y2="28" />
              <line x1="8" y1="44" x2="272" y2="44" />
            </g>
            <!-- A 曲线：F2 偏高 -->
            <path
              d="M 10 42 Q 30 40, 48 15 Q 64 38, 102 35 Q 134 33, 152 10 Q 170 34, 206 31 Q 228 16, 244 33 L 270 43"
              class="svg-spec-a"
            />
            <!-- B 曲线：F2 明显左移降低 -->
            <path
              d="M 10 43 Q 28 38, 42 18 Q 58 37, 82 34 Q 100 32, 114 14 Q 132 36, 188 33 Q 214 18, 232 35 L 270 44"
              class="svg-spec-b"
            />
            <g class="svg-label-txt">
              <text x="42" y="10">F1</text>
              <text x="148" y="8">F2(A)</text>
              <text x="104" y="12">F2(B)</text>
              <text x="224" y="12">F3</text>
            </g>
          </svg>
        </div>

        <!-- 7. island -->
        <div
          class="bp-panel bp-hot bp-island"
          :class="{ 'is-active': isHot('island') }"
          role="button"
          tabindex="0"
          @click="selectHotspot('island')"
          @keydown.enter.prevent="selectHotspot('island')"
          @keydown.space.prevent="selectHotspot('island')"
        >
          <span class="bp-badge">7</span>
          <div class="bp-island-acts">
            <span class="btn xs primary bp-compact">
              <IconSvg name="play" :size="9" />
              同步试听原音
            </span>
            <span class="btn xs bp-compact">0.5× 慢放</span>
            <span class="btn xs bp-compact">交替试听</span>
            <span class="btn xs bp-compact">听算 (L)</span>
            <span class="btn xs bp-compact">听 swan (R)</span>
          </div>
          <div class="bp-norm-row">
            <span class="mono muted bp-micro-txt">归一化进度</span>
            <div class="bp-prog-track">
              <div class="bp-prog-fill bp-w-58" />
              <span class="bp-prog-thumb bp-pos-58" />
            </div>
            <span class="mono bp-micro-txt">0.58</span>
          </div>
        </div>
      </div>

      <!-- ======================== 右栏：实时发音卡 + 刘看山伴读 (26%) ======================== -->
      <div
        class="bp-panel bp-hot bp-right-rail"
        :class="{ 'is-active': isHot('card-kanshan') }"
        role="button"
        tabindex="0"
        @click="selectHotspot('card-kanshan')"
        @keydown.enter.prevent="selectHotspot('card-kanshan')"
        @keydown.space.prevent="selectHotspot('card-kanshan')"
      >
        <span class="bp-badge">8</span>

        <!-- 上半：实时发音卡缩略 -->
        <div class="bp-sub-card">
          <div class="bp-row-between bp-head-row">
            <span class="bp-title">实时发音卡</span>
            <span class="bp-fold-ico" title="折叠面板">
              <IconSvg name="layout" :size="10" />
            </span>
          </div>

          <div class="bp-card-thumb">
            <div class="bp-thumb-head">
              <span class="bp-strong">算 vs swan</span>
              <span class="mono muted bp-micro-txt">1:1</span>
            </div>
            <div class="bp-thumb-split">
              <svg viewBox="0 0 64 40" class="bp-thumb-mini-svg" aria-hidden="true">
                <path d="M 10 24 C 18 10, 34 8, 48 16 C 54 20, 54 30, 50 36" class="svg-palate-ref" />
                <path d="M 16 32 C 24 20, 36 18, 44 26" class="svg-spec-a" />
                <path d="M 22 33 C 32 22, 42 20, 50 28" class="svg-spec-b" />
              </svg>
              <svg viewBox="0 0 64 40" class="bp-thumb-mini-svg" aria-hidden="true">
                <path d="M 4 32 Q 16 12, 26 28 Q 38 10, 48 26 L 60 32" class="svg-spec-a" />
                <path d="M 4 33 Q 14 16, 22 29 Q 32 14, 42 28 L 60 33" class="svg-spec-b" />
              </svg>
            </div>
          </div>

          <span class="btn xs bp-compact bp-full-w">
            <IconSvg name="download" :size="9" />
            定制并导出知乎发音卡 · 1:1
          </span>
        </div>

        <!-- 下半：刘看山伴读 -->
        <div class="bp-sub-card bp-kanshan-box bp-flex-fill">
          <div class="bp-row-between bp-wrap-tight">
            <span class="bp-title">
              <span class="bp-kanshan-avatar" aria-hidden="true">
                <svg viewBox="0 0 24 24" class="bp-avatar-svg">
                  <path d="M 6 9 L 8 4 L 11 8 M 18 9 L 16 4 L 13 8" class="svg-fox-stroke" />
                  <circle cx="12" cy="13" r="6.5" class="svg-fox-face" />
                  <circle cx="9.8" cy="12.5" r="1" class="svg-fox-eye" />
                  <circle cx="14.2" cy="12.5" r="1" class="svg-fox-eye" />
                  <path d="M 10.5 15.2 Q 12 16.4, 13.5 15.2" class="svg-fox-stroke" />
                </svg>
              </span>
              刘看山伴读
            </span>
            <span class="btn xs bp-compact">配置 API / 知乎直答</span>
          </div>

          <div class="bp-chip-row">
            <span class="bp-chip is-highlight">重叠对照</span>
            <span class="bp-chip">交替试听</span>
            <span class="bp-chip">复位</span>
          </div>

          <div class="bp-bubble bp-mt-auto">
            <span class="bp-bubble-tail" aria-hidden="true" />
            回复里的
            <span class="bp-ipa-pill is-a ipa">[swan⁵¹]</span>
            点一下就能听
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bp-shell {
  width: 100%;
  padding: 10px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 84%, var(--sidebar));
  box-shadow: var(--panel-shadow);
  color: var(--text);
  font-size: 10.5px;
  line-height: 1.38;
  user-select: none;
}

.bp-explore-grid {
  display: grid;
  grid-template-columns: 27fr 47fr 26fr;
  gap: 8px;
  min-height: 298px;
}

.bp-col-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.bp-panel {
  position: relative;
  min-width: 0;
  padding: 8px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background: var(--panel-bg);
  box-shadow: var(--panel-shadow);
  backdrop-filter: var(--glass-backdrop);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.bp-tight-panel {
  padding: 6px 8px;
  gap: 4px;
}

.bp-flex-fill {
  flex: 1;
}

.bp-hot {
  cursor: pointer;
  transition:
    border-color var(--dur-fast) var(--ease-out-expo),
    box-shadow var(--dur-fast) var(--ease-out-expo),
    background-color var(--dur-fast) var(--ease-out-expo);
}

.bp-hot:hover {
  border-color: color-mix(in srgb, var(--accent) 62%, var(--panel-border));
}

.bp-hot.is-active {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--selected) 28%, var(--panel-bg));
  box-shadow:
    0 0 0 2px color-mix(in srgb, var(--accent) 28%, transparent),
    var(--panel-shadow);
}

.bp-badge {
  position: absolute;
  top: -7px;
  right: -6px;
  z-index: var(--z-sticky);
  min-width: 17px;
  height: 17px;
  padding: 0 4px;
  border-radius: var(--r-pill);
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 54%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 80%, var(--panel));
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: 9.5px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: var(--ctrl-shadow);
  pointer-events: none;
  transition:
    transform var(--dur-fast) var(--ease-out-expo),
    background-color var(--dur-fast) var(--ease-out-expo),
    color var(--dur-fast) var(--ease-out-expo);
}

.bp-hot.is-active > .bp-badge {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--on-accent);
  transform: scale(1.1);
}

.bp-row-between {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
  min-width: 0;
}

.bp-row-inline {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  flex-wrap: wrap;
}

.bp-wrap-tight {
  flex-wrap: wrap;
  row-gap: 4px;
}

.bp-head-row {
  padding-right: 10px;
}

.bp-mt-auto {
  margin-top: auto;
}

.bp-full-w {
  width: 100%;
}

.bp-title {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-weight: 600;
  color: var(--text);
  white-space: nowrap;
}

.bp-strong {
  font-weight: 600;
  color: var(--text);
}

.bp-sub-label {
  font-size: 9.5px;
  font-weight: 600;
  color: var(--muted);
}

.bp-micro-txt {
  font-size: 8.5px;
}

.bp-compact {
  height: 19px;
  padding: 0 6px;
  font-size: 9.5px;
  gap: 3px;
}

.bp-seg-mini > button {
  height: 19px;
  padding: 0 6px;
  font-size: 9px;
}

.bp-select-pill {
  display: inline-flex;
  align-items: center;
  height: 19px;
  padding: 0 6px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  box-shadow: var(--ctrl-shadow);
  color: var(--text);
  font-size: 9.5px;
  white-space: nowrap;
}

.bp-check-inline {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 9.5px;
  color: var(--text);
  white-space: nowrap;
}

/* Search Row */
.bp-search-row {
  display: flex;
  align-items: center;
  gap: 4px;
}

.bp-mock-inp {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 21px;
  padding: 0 6px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  box-shadow: var(--ctrl-inset);
}

.bp-placeholder {
  color: var(--muted);
  font-size: 9.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Reader Card */
.bp-article-box {
  padding: 7px 8px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: color-mix(in srgb, var(--panel) 92%, var(--sidebar));
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.bp-article-title {
  font-weight: 700;
  font-size: 10.5px;
  color: var(--text);
  line-height: 1.35;
}

.bp-article-para {
  margin: 0;
  font-size: 9.5px;
  color: var(--muted);
  line-height: 1.6;
}

.bp-ipa-pill {
  display: inline-flex;
  align-items: center;
  padding: 0 5px;
  margin: 0 2px;
  border-radius: var(--r-pill);
  font-size: 10px;
  font-weight: 600;
  vertical-align: baseline;
}

.bp-ipa-pill.is-a {
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 52%, transparent);
  background: color-mix(in srgb, var(--selected) 84%, var(--panel));
  color: var(--accent);
}

.bp-ipa-pill.is-b {
  border: var(--border-w) solid color-mix(in srgb, var(--warning) 54%, transparent);
  background: color-mix(in srgb, var(--warning) 16%, var(--panel));
  color: var(--warning);
}

.bp-ab-bar {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
}

.bp-ab-slot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 4px 6px;
  border-radius: var(--r-ctrl);
  font-size: 9.5px;
  font-weight: 600;
  white-space: nowrap;
}

.bp-ab-slot.is-a {
  border: var(--border-w) solid var(--accent);
  background: color-mix(in srgb, var(--selected) 78%, var(--panel));
  color: var(--accent);
}

.bp-ab-slot.is-b {
  border: var(--border-w) dashed color-mix(in srgb, var(--warning) 62%, var(--ctrl-border));
  background: color-mix(in srgb, var(--warning) 10%, var(--panel));
  color: var(--warning);
}

.bp-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--r-pill);
  flex: none;
}

.bp-dot.is-accent {
  background: var(--accent);
}

/* Stage Main */
.bp-stage-card {
  flex: 1;
}

.bp-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 9.5px;
  font-weight: 600;
}

.bp-legend-item.is-a {
  color: var(--accent);
}

.bp-legend-item.is-b {
  color: var(--warning);
}

.bp-line-swatch {
  display: inline-block;
  width: 14px;
  height: 0;
  border-top: 2px solid currentColor;
}

.bp-line-swatch.is-dashed {
  border-top-style: dashed;
}

.bp-tract-stage {
  flex: 1;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: color-mix(in srgb, var(--sidebar) 60%, var(--panel));
  box-shadow: var(--ctrl-inset);
  padding: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.bp-dual-tract-svg {
  width: 100%;
  max-height: 118px;
  display: block;
}

.bp-acoustic-svg {
  width: 100%;
  height: auto;
  display: block;
}

/* Control Island */
.bp-island {
  border-radius: var(--r-pill);
  padding: 6px 10px;
  gap: 5px;
  background: color-mix(in srgb, var(--panel) 90%, var(--selected));
}

.bp-island-acts {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 4px;
}

.bp-norm-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.bp-prog-track {
  position: relative;
  flex: 1;
  height: 5px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--muted) 22%, var(--app));
}

.bp-prog-fill {
  height: 100%;
  border-radius: var(--r-pill);
  background: linear-gradient(90deg, var(--accent), var(--teal));
}

.bp-w-58 {
  width: 58%;
}

.bp-prog-thumb {
  position: absolute;
  top: 50%;
  width: 9px;
  height: 9px;
  border-radius: var(--r-pill);
  border: 1.5px solid var(--accent);
  background: var(--panel);
  transform: translate(-50%, -50%);
}

.bp-pos-58 {
  left: 58%;
}

/* Right Rail: Card Thumb + Kanshan */
.bp-right-rail {
  gap: 8px;
}

.bp-sub-card {
  padding: 6px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: color-mix(in srgb, var(--sidebar) 46%, var(--panel));
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.bp-fold-ico {
  color: var(--muted);
  display: inline-flex;
  align-items: center;
}

.bp-card-thumb {
  padding: 5px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: var(--panel);
  box-shadow: var(--ctrl-shadow);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.bp-thumb-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 9px;
}

.bp-thumb-split {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
}

.bp-thumb-mini-svg {
  width: 100%;
  height: 36px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--sidebar) 64%, var(--panel));
  display: block;
}

.bp-kanshan-box {
  background: color-mix(in srgb, var(--selected) 26%, var(--panel));
}

.bp-kanshan-avatar {
  width: 18px;
  height: 18px;
  border-radius: var(--r-pill);
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 46%, var(--ctrl-border));
  background: var(--panel);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.bp-avatar-svg {
  width: 15px;
  height: 15px;
}

.bp-chip-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.bp-chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 6px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--ctrl-border);
  background: var(--ctrl-bg);
  box-shadow: var(--ctrl-shadow);
  color: var(--text);
  font-size: 9px;
  white-space: nowrap;
}

.bp-chip.is-highlight {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--selected) 84%, var(--panel));
  color: var(--accent);
  font-weight: 600;
}

.bp-bubble {
  position: relative;
  padding: 6px 8px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 40%, var(--ctrl-border));
  background: var(--panel);
  box-shadow: var(--ctrl-shadow);
  font-size: 9.5px;
  line-height: 1.5;
  color: var(--text);
}

.bp-bubble-tail {
  position: absolute;
  top: -4px;
  left: 14px;
  width: 7px;
  height: 7px;
  transform: rotate(45deg);
  border-top: var(--border-w) solid color-mix(in srgb, var(--accent) 40%, var(--ctrl-border));
  border-left: var(--border-w) solid color-mix(in srgb, var(--accent) 40%, var(--ctrl-border));
  background: var(--panel);
}

/* ======================== Token-Driven SVG Strokes ======================== */
.svg-grid line {
  stroke: color-mix(in srgb, var(--muted) 22%, transparent);
  stroke-width: 0.8;
  stroke-dasharray: 2 2;
}

.svg-head-outline {
  fill: none;
  stroke: color-mix(in srgb, var(--muted) 42%, transparent);
  stroke-width: 1.2;
  stroke-dasharray: 4 3;
}

.svg-palate-ref {
  fill: none;
  stroke: color-mix(in srgb, var(--text) 56%, transparent);
  stroke-width: 1.6;
  stroke-linecap: round;
}

.svg-tongue-a {
  fill: color-mix(in srgb, var(--accent) 18%, transparent);
  stroke: var(--accent);
  stroke-width: 2;
  stroke-linejoin: round;
}

.svg-tongue-b {
  fill: color-mix(in srgb, var(--warning) 14%, transparent);
  stroke: var(--warning);
  stroke-width: 2;
  stroke-dasharray: 5 3;
  stroke-linejoin: round;
}

.svg-spec-a {
  fill: none;
  stroke: var(--accent);
  stroke-width: 1.9;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.svg-spec-b {
  fill: none;
  stroke: var(--warning);
  stroke-width: 1.7;
  stroke-dasharray: 4 2.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.svg-label-txt text {
  fill: var(--muted);
  font-size: 8px;
  font-family: var(--font-mono);
}

.svg-fox-face {
  fill: color-mix(in srgb, var(--selected) 72%, var(--panel));
  stroke: var(--accent);
  stroke-width: 1.4;
}

.svg-fox-stroke {
  fill: none;
  stroke: var(--accent);
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.svg-fox-eye {
  fill: var(--text);
}

@media (max-width: 960px) {
  .bp-explore-grid {
    grid-template-columns: 1fr;
  }
}
</style>
