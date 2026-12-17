<script setup lang="ts">
import IconSvg from '@/components/common/IconSvg.vue';
import { useI18n } from '@/i18n';

const props = defineProps<{
  activeHotspotId: string;
}>();

const emit = defineEmits<{
  (e: 'select', hotspotId: string): void;
}>();

const { t } = useI18n();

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
          <span class="tree-tag">{{ t('bp.exp.srcWiki') }}</span>
          <span class="bp-mock-inp">{{ t('bp.exp.inpPh') }}</span>
          <span class="btn xs primary">{{ t('bp.exp.btnOpen') }}</span>
          <span class="btn xs">{{ t('bp.exp.btnImport') }}</span>
          <span class="btn xs">{{ t('bp.exp.btnPaste') }}</span>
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
              <strong>{{ t('bp.exp.readerH') }}</strong>
              <span class="tree-tag">{{ t('bp.exp.ipaColTag') }}</span>
            </div>
            <p class="bp-sample">
              {{ t('example.bp.exp.sample1') }}<span class="bp-pill ipa">[swan⁵¹]</span>{{ t('bp.exp.sample2') }}<span class="bp-pill ipa">[swɒn]</span>{{ t('bp.exp.sample3') }}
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
              <span>{{ t('bp.exp.selBare') }}<mark class="ipa">tɕʰy̯ɛn³⁵</mark></span>
              <span class="btn xs primary">{{ t('bp.exp.btnConvert') }}</span>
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
              <strong>{{ t('bp.exp.modeH') }}</strong>
              <div class="seg bp-seg-mini">
                <button type="button" class="active" tabindex="-1">{{ t('bp.exp.tabTract') }}</button>
                <button type="button" tabindex="-1">{{ t('bp.exp.tabCmp') }}</button>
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
              <strong>{{ t('bp.exp.rightH') }}</strong>
              <span class="tree-tag">{{ t('bp.exp.rightTag') }}</span>
            </div>
            <p class="muted bp-mini-note">{{ t('bp.exp.rightNote') }}</p>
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
              <strong>{{ t('bp.exp.prosodyH') }}</strong>
              <span class="btn xs primary"><IconSvg name="send" :size="10" /> {{ t('bp.exp.sendMain') }}</span>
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
