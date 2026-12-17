<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { EditionExploreBlueprint } from '@vocalcut/edition';
import IconSvg from '@/components/common/IconSvg.vue';
import PhoneticsBlueprints from '@/components/guide/blueprints/PhoneticsBlueprints.vue';
import StudioBlueprints from '@/components/guide/blueprints/StudioBlueprints.vue';
import type { GuideBlueprintKey, GuideUiHotspot } from '@/data/guide-types';
import { useI18n } from '@/i18n';

const props = defineProps<{
  blueprintKey: GuideBlueprintKey;
  caption: string;
  hotspots: GuideUiHotspot[];
}>();

const { t } = useI18n();
const activeId = ref<string>(props.hotspots[0]?.id ?? '');

watch(
  () => [props.blueprintKey, props.hotspots] as const,
  ([, spots]) => {
    if (!spots.some((s) => s.id === activeId.value)) {
      activeId.value = spots[0]?.id ?? '';
    }
  },
  { immediate: true },
);

const activeIndex = computed(() => {
  const idx = props.hotspots.findIndex((s) => s.id === activeId.value);
  return idx >= 0 ? idx : 0;
});

const activeHotspot = computed<GuideUiHotspot | undefined>(
  () => props.hotspots[activeIndex.value] ?? props.hotspots[0],
);

const isPhoneticsKey = computed(
  () =>
    props.blueprintKey === 'main' ||
    props.blueprintKey === 'ipa' ||
    props.blueprintKey === 'm27' ||
    props.blueprintKey === 'mixer' ||
    props.blueprintKey === 'continuum',
);

const isStudioKey = computed(
  () =>
    props.blueprintKey === 'dialect' ||
    props.blueprintKey === 'card' ||
    props.blueprintKey === 'arranger' ||
    props.blueprintKey === 'stage',
);

function selectHotspot(id: string): void {
  activeId.value = id;
}

function stepHotspot(delta: number): void {
  if (!props.hotspots.length) return;
  const next = (activeIndex.value + delta + props.hotspots.length) % props.hotspots.length;
  activeId.value = props.hotspots[next].id;
}
</script>

<template>
  <section class="gib-shell">
    <div class="gib-head">
      <div class="gib-head-left">
        <IconSvg name="layout" :size="15" />
        <strong>{{ t('gui.bp.head') }}</strong>
        <span class="tree-tag">{{ t('gui.bp.tag') }}</span>
      </div>
      <div class="gib-pager">
        <span class="mono muted">{{ activeIndex + 1 }} / {{ hotspots.length }}</span>
        <button type="button" class="btn xs" :title="t('gui.bp.prevTitle')" @click="stepHotspot(-1)">
          <IconSvg name="chevron-left" :size="12" />
          <span>{{ t('gui.bp.prev') }}</span>
        </button>
        <button type="button" class="btn xs" :title="t('gui.bp.nextTitle')" @click="stepHotspot(1)">
          <span>{{ t('gui.bp.next') }}</span>
          <IconSvg name="chevron-right" :size="12" />
        </button>
      </div>
    </div>

    <p class="muted gib-caption">{{ caption }}</p>

    <!-- Live Theme-Responsive True-UI Miniature -->
    <div class="gib-canvas-wrap">
      <PhoneticsBlueprints
        v-if="isPhoneticsKey"
        :blueprint-key="(blueprintKey as 'main' | 'ipa' | 'm27' | 'mixer' | 'continuum')"
        :active-hotspot-id="activeId"
        @select="selectHotspot"
      />
      <StudioBlueprints
        v-else-if="isStudioKey"
        :blueprint-key="(blueprintKey as 'dialect' | 'card' | 'arranger' | 'stage')"
        :active-hotspot-id="activeId"
        @select="selectHotspot"
      />
      <component
        :is="EditionExploreBlueprint"
        v-else-if="blueprintKey === 'explore' && EditionExploreBlueprint"
        :active-hotspot-id="activeId"
        @select="selectHotspot"
      />
    </div>

    <!-- Hotspot Quick Chips -->
    <div class="gib-pills" role="tablist" :aria-label="t('gui.bp.tablistAria')">
      <button
        v-for="(spot, idx) in hotspots"
        :key="spot.id"
        type="button"
        role="tab"
        class="btn xs gib-chip"
        :aria-selected="activeId === spot.id"
        :class="{ active: activeId === spot.id }"
        @click="selectHotspot(spot.id)"
      >
        <span class="mono gib-num">{{ idx + 1 }}</span>
        <span>{{ spot.label }}</span>
      </button>
    </div>

    <!-- Active Hotspot Plain-Language Explanation -->
    <div v-if="activeHotspot" class="gib-explain selectable">
      <div class="gib-explain-top">
        <span class="mono gib-badge">{{ activeIndex + 1 }}</span>
        <strong>{{ activeHotspot.label }}</strong>
        <span class="tree-tag">{{ activeHotspot.area }}</span>
        <kbd v-if="activeHotspot.shortcut" class="mono gib-kbd">{{ activeHotspot.shortcut }}</kbd>
      </div>
      <p class="gib-what">{{ activeHotspot.what }}</p>
      <p class="gib-example">
        <IconSvg name="sparkles" :size="13" />
        <span><strong>{{ t('gui.bp.exPrefix') }}</strong>{{ activeHotspot.example }}</span>
      </p>
    </div>
  </section>
</template>

<style scoped>
.gib-shell {
  padding: 13px 15px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background: var(--panel-bg);
  backdrop-filter: var(--glass-backdrop);
  box-shadow: var(--panel-shadow);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.gib-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.gib-head-left,
.gib-pager {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.gib-caption {
  margin: 0;
  font-size: var(--guide-fs-text);
  line-height: 1.5;
}

.gib-canvas-wrap {
  padding: 9px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 76%, var(--sidebar));
  overflow-x: auto;
}

.gib-pills {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.gib-chip {
  gap: 5px;
}

.gib-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: var(--accent);
  font-size: 0.78rem;
  font-weight: 700;
}

.gib-chip.active .gib-num {
  background: var(--accent);
  color: var(--on-accent);
}

.gib-explain {
  padding: 11px 14px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 42%, var(--panel-border));
  border-left: 3px solid var(--accent);
  background: color-mix(in srgb, var(--selected) 48%, var(--panel));
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.gib-explain-top {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: var(--guide-fs-subhead);
}

.gib-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: var(--r-pill);
  background: var(--accent);
  color: var(--on-accent);
  font-size: var(--guide-fs-meta);
  font-weight: 700;
}

.gib-kbd {
  margin-left: auto;
  padding: 2px 7px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: var(--ctrl-bg);
  color: var(--text);
  font-size: var(--guide-fs-meta);
}

.gib-what {
  margin: 0;
  font-size: var(--guide-fs-body);
  line-height: 1.65;
  color: var(--text);
}

.gib-example {
  margin: 0;
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: var(--guide-fs-text);
  line-height: 1.55;
  color: var(--guide-ink-body);
}

.gib-example :deep(.vc-icon) {
  color: var(--accent);
  margin-top: 2px;
}
</style>
