<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, ref, watch } from 'vue';
import type { Clip } from '@vocalcut/core';
import { t } from '@/i18n';
import IconSvg from '@/components/common/IconSvg.vue';
import SplitPane from '@/components/common/SplitPane.vue';
import ModuleGuideButton from '@/components/guide/ModuleGuideButton.vue';
import ExploreAuditionPanel, { type ExploreAuditionTarget } from '@/components/explore/ExploreAuditionPanel.vue';
import ExploreCompareStage from '@/components/explore/ExploreCompareStage.vue';
import ExploreReaderPanel from '@/components/explore/ExploreReaderPanel.vue';
import { useWorkbenchStore } from '@/stores/workbench';

const wb = useWorkbenchStore();

const viewActive = ref(true);
const exploreSubMode = ref<'reader' | 'compare'>('reader');
const rightDockOpen = ref(true);
const rightPanePct = ref(50);
const auditionTarget = ref<ExploreAuditionTarget | null>(null);
const firstDocIpa = ref<{ ipa: string; label: string } | null>(null);
const compareStageRef = ref<InstanceType<typeof ExploreCompareStage> | null>(null);

const compareFillSlot = ref<'A' | 'B'>('A');
const slotA = ref<{ ipa: string; label: string; buffer?: AudioBuffer; clip?: Clip } | null>(null);
const slotB = ref<{ ipa: string; label: string; buffer?: AudioBuffer; clip?: Clip } | null>(null);
let syncedPinKeyA = '';
let syncedPinKeyB = '';

let targetSeq = 0;

const auditionPanelActive = computed(
  () => viewActive.value && exploreSubMode.value === 'reader' && rightDockOpen.value,
);
const comparePanelActive = computed(
  () => viewActive.value && exploreSubMode.value === 'compare' && rightDockOpen.value,
);

onActivated(() => {
  viewActive.value = true;
});

onDeactivated(() => {
  viewActive.value = false;
});

async function openAudition(payload: { ipa: string; label: string; forceReader?: boolean }): Promise<void> {
  rightDockOpen.value = true;
  if (payload.forceReader && exploreSubMode.value !== 'reader') {
    exploreSubMode.value = 'reader';
  }
  if (exploreSubMode.value === 'compare') {
    const side = compareFillSlot.value;
    const key = `${payload.ipa}|${payload.label}`;
    if (side === 'A') {
      slotA.value = { ipa: payload.ipa, label: payload.label };
      syncedPinKeyA = key;
      compareFillSlot.value = 'B';
    } else {
      slotB.value = { ipa: payload.ipa, label: payload.label };
      syncedPinKeyB = key;
    }
    await nextTick();
    await compareStageRef.value?.pinSideFromExternal(side, payload.ipa, payload.label, true);
    return;
  }
  auditionTarget.value = {
    ipa: payload.ipa,
    label: payload.label,
    autoPlay: true,
    seq: ++targetSeq,
  };
}

async function handlePinAb(payload: { side: 'A' | 'B'; ipa: string; label: string; buffer?: AudioBuffer; clip?: Clip }): Promise<void> {
  const key = `${payload.ipa}|${payload.label}`;
  const slotEntry = { ipa: payload.ipa, label: payload.label, buffer: payload.buffer, clip: payload.clip };
  if (payload.side === 'A') slotA.value = slotEntry;
  else slotB.value = slotEntry;

  if (exploreSubMode.value === 'compare' && compareStageRef.value) {
    rightDockOpen.value = true;
    if (payload.side === 'A') syncedPinKeyA = key;
    else syncedPinKeyB = key;
    await compareStageRef.value.pinSideFromExternal(payload.side, payload.ipa, payload.label, true, {
      buffer: payload.buffer,
      clip: payload.clip,
    });
    wb.pushToast(t('explore.view.toastPinned', { ipa: payload.ipa, side: payload.side }), 'info', 2000);
  } else {
    wb.pushToast(t('explore.view.toastPinnedSwitchHint', { ipa: payload.ipa, side: payload.side }), 'info', 2200);
  }
}

function onClearCompareSlots(): void {
  slotA.value = null;
  slotB.value = null;
  syncedPinKeyA = '';
  syncedPinKeyB = '';
  compareFillSlot.value = 'A';
}

watch(exploreSubMode, async (mode) => {
  if (mode !== 'compare') {
    syncedPinKeyA = '';
    syncedPinKeyB = '';
    return;
  }
  rightDockOpen.value = true;
  await nextTick();
  if (!compareStageRef.value) return;
  const keyA = slotA.value ? `${slotA.value.ipa}|${slotA.value.label}` : '';
  const keyB = slotB.value ? `${slotB.value.ipa}|${slotB.value.label}` : '';
  if (slotA.value && keyA !== syncedPinKeyA) {
    syncedPinKeyA = keyA;
    await compareStageRef.value.pinSideFromExternal('A', slotA.value.ipa, slotA.value.label, false, {
      buffer: slotA.value.buffer,
      clip: slotA.value.clip,
    });
  }
  if (slotB.value && keyB !== syncedPinKeyB) {
    syncedPinKeyB = keyB;
    await compareStageRef.value.pinSideFromExternal('B', slotB.value.ipa, slotB.value.label, false, {
      buffer: slotB.value.buffer,
      clip: slotB.value.clip,
    });
  }
});

const abBadgeText = computed(() => {
  if (!slotA.value && !slotB.value) return '';
  if (slotA.value && slotB.value) return '2';
  return '1';
});
</script>

<template>
  <div class="pex-view">
    <header class="pex-topbar">
      <div class="pex-title-group">
        <span class="pex-badge">
          <IconSvg name="compass" :size="15" />
        </span>
        <div class="pex-title-text">
          <strong>{{ t('explore.view.title') }}</strong>
          <span class="muted">{{ t('explore.view.subtitle') }}</span>
        </div>
      </div>

      <div class="pex-controls" data-tour="explore-mode-switch">
        <div class="seg control-seg" role="tablist" :aria-label="t('explore.view.modeSwitchAria')">
          <button
            type="button"
            role="tab"
            :aria-selected="exploreSubMode === 'reader'"
            :class="{ active: exploreSubMode === 'reader' }"
            @click="exploreSubMode = 'reader'"
          >
            <IconSvg name="book" :size="13" />
            <span>{{ t('explore.view.tabReader') }}</span>
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="exploreSubMode === 'compare'"
            :class="{ active: exploreSubMode === 'compare' }"
            @click="exploreSubMode = 'compare'"
          >
            <IconSvg name="git-compare" :size="13" />
            <span>{{ t('explore.view.tabCompare') }}</span>
            <span v-if="abBadgeText" class="tree-tag">{{ abBadgeText }}</span>
          </button>
        </div>

        <button
          type="button"
          class="btn sm"
          :class="{ active: rightDockOpen }"
          :title="rightDockOpen ? t('explore.view.collapseDockTitle') : t('explore.view.expandDockTitle')"
          @click="rightDockOpen = !rightDockOpen"
        >
          <IconSvg name="sidebar-right" :size="13" />
          <span>{{ rightDockOpen ? t('explore.view.collapseDock') : t('explore.view.expandDock') }}</span>
        </button>

        <ModuleGuideButton module-id="explore" />
      </div>
    </header>

    <main class="pex-main">
      <div class="pex-split">
        <div class="pex-reader-pane">
          <ExploreReaderPanel
            :slot-a-ipa="slotA?.ipa"
            :slot-b-ipa="slotB?.ipa"
            @select-ipa="openAudition"
            @pin-ab="handlePinAb"
            @first-ipa-change="firstDocIpa = $event"
          />
        </div>

        <SplitPane
          v-if="rightDockOpen"
          v-model="rightPanePct"
          direction="vertical"
          :percentage="true"
          :invert="true"
          :min="26"
          :max="65"
          :default-value="50"
          :title="t('explore.view.splitTitle')"
        />

        <div
          v-show="rightDockOpen"
          class="pex-audition-pane"
          :style="{ flex: `0 0 ${rightPanePct}%` }"
        >
          <ExploreAuditionPanel
            v-show="exploreSubMode === 'reader'"
            :active="auditionPanelActive"
            :target="auditionTarget"
            :suggested-ipa="firstDocIpa"
            @collapse="rightDockOpen = false"
            @pin-ab="handlePinAb"
          />
          <ExploreCompareStage
            v-if="exploreSubMode === 'compare'"
            ref="compareStageRef"
            v-model:active-fill-slot="compareFillSlot"
            :active="comparePanelActive"
            @clear-slots="onClearCompareSlots"
          />
        </div>
      </div>
    </main>
  </div>
</template>

<style scoped>
.pex-view {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 14px 12px;
  overflow: hidden;
}

.pex-topbar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 8px 12px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background: var(--panel);
  box-shadow: var(--panel-shadow);
}

.pex-title-group {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.pex-badge {
  width: 30px;
  height: 30px;
  border-radius: var(--r-ctrl);
  background: var(--selected);
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 30%, var(--panel-border));
  color: var(--accent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.pex-title-text {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
  min-width: 0;
}

.pex-title-text strong {
  font-size: 15px;
}

.pex-title-text span {
  font-size: 12px;
}

.pex-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.pex-main {
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.pex-split {
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  align-items: stretch;
  gap: 4px;
}

.pex-reader-pane {
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.pex-audition-pane {
  min-width: 340px;
  max-width: 65%;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
</style>
