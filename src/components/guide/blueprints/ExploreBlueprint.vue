<script setup lang="ts">
import IconSvg from '@/components/common/IconSvg.vue';

const props = defineProps<{
  activeHotspotId: string;
}>();

const emit = defineEmits<{
  (e: 'select', hotspotId: string): void;
}>();

function isHot(id: string): boolean {
  return props.activeHotspotId === id;
}

function selectHotspot(id: string): void {
  emit('select', id);
}
</script>

<template>
  <div class="bp-shell" data-blueprint="explore">
    <div class="bp-explore-layout">
      <!-- 1. Top Search & Multi-Format Import -->
      <div
        class="bp-panel bp-hot"
        :class="{ 'is-active': isHot('search-import') }"
        role="button"
        tabindex="0"
        @click="selectHotspot('search-import')"
      >
        <span class="bp-badge">1</span>
        <div class="bp-row">
          <span class="tree-tag">维基词典 (英文) ▾</span>
          <span class="bp-mock-inp">输入拼音 / IPA 或粘贴公开 https:// 网页链接…</span>
          <span class="btn xs primary">检索 / 打开</span>
          <span class="btn xs">导入 PDF / Word / Excel / MD</span>
          <span class="btn xs">粘贴文章</span>
        </div>
      </div>

      <div class="bp-grid-main">
        <!-- 2 & 3. Full-width Reader + Selection Bar -->
        <div class="bp-reader-col">
          <div
            class="bp-panel bp-hot"
            :class="{ 'is-active': isHot('reader-body') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('reader-body')"
          >
            <span class="bp-badge">2</span>
            <div class="bp-row-between">
              <strong>左栏阅读与多工作表音标列识别</strong>
              <span class="tree-tag">音标列 ✓</span>
            </div>
            <p class="bp-sample">
              普通话「算」记作 <span class="bp-pill ipa">[swan⁵¹]</span>，英语 swan 记作 <span class="bp-pill ipa">[swɒn]</span>；表格中任意裸音标列也可一键批量转换。
            </p>
          </div>

          <div
            class="bp-panel bp-hot"
            :class="{ 'is-active': isHot('selection-mark') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('selection-mark')"
          >
            <span class="bp-badge">3</span>
            <div class="bp-row-between">
              <span>划选裸音标 <mark class="ipa">tɕʰy̯ɛn³⁵</mark></span>
              <span class="btn xs primary">转为音标按钮并试听</span>
            </div>
          </div>
        </div>

        <!-- 4, 5 & 6. Persistent Right Panel & Compare Switch -->
        <div class="bp-modal-col">
          <div
            class="bp-panel bp-hot"
            :class="{ 'is-active': isHot('compare-stage') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('compare-stage')"
          >
            <span class="bp-badge">6</span>
            <div class="bp-row-between">
              <strong>顶部模式与右栏折叠切换</strong>
              <div class="seg bp-seg-mini">
                <button type="button" class="active" tabindex="-1">声道与韵律</button>
                <button type="button" tabindex="-1">双音对比台</button>
              </div>
            </div>
          </div>

          <div
            class="bp-panel bp-hot"
            :class="{ 'is-active': isHot('audition-modal') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('audition-modal')"
          >
            <span class="bp-badge">4</span>
            <div class="bp-row-between">
              <strong>右侧常驻声道面板</strong>
              <span class="tree-tag">可折叠 · 2D/3D</span>
            </div>
            <p class="muted bp-mini-note">左右对半分栏声道同步动画，可随时拖拽比例或一键收起</p>
          </div>

          <div
            class="bp-panel bp-hot"
            :class="{ 'is-active': isHot('prosody-editor') }"
            role="button"
            tabindex="0"
            @click="selectHotspot('prosody-editor')"
          >
            <span class="bp-badge">5</span>
            <div class="bp-row-between">
              <strong>音素时长 &amp; F0 曲线微调</strong>
              <span class="btn xs primary"><IconSvg name="send" :size="10" /> 发送到语音合成</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bp-shell {
  padding: 10px;
  border-radius: var(--r-ctrl);
  background: var(--bg);
  border: var(--border-w) solid var(--panel-border);
}

.bp-explore-layout {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.bp-grid-main {
  display: grid;
  grid-template-columns: 1.25fr 1fr;
  gap: 8px;
}

.bp-reader-col,
.bp-modal-col {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.bp-panel {
  position: relative;
  padding: 10px 12px 10px 28px;
  border-radius: var(--r-ctrl);
  background: var(--panel);
  border: var(--border-w) solid var(--panel-border);
  cursor: pointer;
}

.bp-hot.is-active {
  border-color: var(--accent);
  background: var(--selected);
}

.bp-badge {
  position: absolute;
  left: 8px;
  top: 10px;
  width: 16px;
  height: 16px;
  border-radius: var(--r-pill);
  background: var(--accent);
  color: var(--panel);
  font-size: 10px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.bp-row,
.bp-row-between {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.bp-row-between {
  justify-content: space-between;
}

.bp-mock-inp {
  flex: 1 1 160px;
  padding: 3px 8px;
  border-radius: var(--r-ctrl);
  background: var(--ctrl-bg);
  border: 1px solid var(--panel-border);
  color: var(--muted);
  font-size: 11px;
}

.bp-sample,
.bp-mini-note {
  margin: 6px 0 0;
  font-size: 12px;
  line-height: 1.5;
}

.bp-pill {
  display: inline-block;
  padding: 0 5px;
  border-radius: var(--r-pill);
  border: 1px solid var(--accent);
  color: var(--accent);
}
</style>
