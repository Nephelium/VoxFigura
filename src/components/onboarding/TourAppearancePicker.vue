<script setup lang="ts">
import { computed, onMounted, watch } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import SkinPreviewThumb from '@/components/common/SkinPreviewThumb.vue';
import { activeWorkspaceBackground } from '@/data/workspace-images';
import { useI18n } from '@/i18n';
import { useWorkbenchStore } from '@/stores/workbench';
import { BUILTIN_BACKDROPS, BUILTIN_SKINS, palettes } from '@/styles/skin-registry';
import { originalSurfacePaletteId, paletteDefinition, paletteShortName } from '@/styles/themes';

const store = useWorkbenchStore();
const { t, locale, ensureNamespace } = useI18n();

onMounted(() => {
  void ensureNamespace('prose', locale.value);
});

watch(locale, (loc) => {
  void ensureNamespace('prose', loc);
});

const FEATURED_PALETTE_IDS = [
  'codex',
  'github',
  'linear',
  'catppuccin',
  'nord',
  'rose-pine',
  'everforest',
  'ayu',
  'solarized',
  'tokyo-night',
] as const;

const featuredPalettes = computed(() =>
  FEATURED_PALETTE_IDS.map((id) => palettes.find((p) => p.id === id)).filter((p): p is (typeof palettes)[number] => Boolean(p)),
);

const activeSkinDesc = computed(
  () => BUILTIN_SKINS.find((s) => s.id === store.surfaceStyle.value)?.desc ?? '',
);

const activeOriginalPalette = computed(() => {
  const originalId = originalSurfacePaletteId(store.surfaceStyle.value);
  return originalId ? paletteDefinition(originalId) ?? null : null;
});

function selectSurfaceStyle(skinId: string): void {
  store.setSurfaceStyle(skinId, { colorMode: 'original', keepBackdrop: true });
}
</script>

<template>
  <div class="tour-style-picker">
    <div class="tsp-mode-bar">
      <div class="tsp-mode-label">
        <strong>{{ t('tour.picker.colorMode') }}</strong>
        <span class="muted">{{ t('tour.picker.colorModeHint') }}</span>
      </div>
      <div class="seg tsp-mode-seg" role="group" :aria-label="t('tour.picker.colorModeAria')">
        <button
          type="button"
          :class="{ active: store.themeMode.value === 'light' }"
          @click="store.setThemeMode('light', $event)"
        >
          {{ t('tour.picker.light') }}
        </button>
        <button
          type="button"
          :class="{ active: store.themeMode.value === 'dark' }"
          @click="store.setThemeMode('dark', $event)"
        >
          {{ t('tour.picker.dark') }}
        </button>
        <button
          type="button"
          :class="{ active: store.themeMode.value === 'system' }"
          @click="store.setThemeMode('system', $event)"
        >
          {{ t('tour.picker.system') }}
        </button>
      </div>
    </div>

    <div class="tsp-sec-head">
      <strong>{{ t('tour.picker.surface') }}</strong>
      <span class="muted">{{ activeSkinDesc }}</span>
    </div>
    <div class="tsp-skin-grid" role="group" :aria-label="t('tour.picker.surface')">
      <button
        v-for="skin in BUILTIN_SKINS"
        :key="skin.id"
        type="button"
        class="tsp-skin-card"
        :class="{ active: store.surfaceStyle.value === skin.id }"
        :aria-pressed="store.surfaceStyle.value === skin.id"
        @click="selectSurfaceStyle(skin.id)"
      >
        <SkinPreviewThumb
          :skin-id="skin.id"
          color-mode="original"
          :theme-mode="store.resolvedColorMode.value"
        />
        <span class="tsp-skin-name">
          <span>{{ skin.shortName }}</span>
          <IconSvg v-if="store.surfaceStyle.value === skin.id" name="check" :size="11" />
        </span>
      </button>
    </div>

    <div class="tsp-sec-head">
      <strong>{{ t('tour.picker.palette') }}</strong>
      <span class="mono muted">{{ paletteShortName(store.paletteId.value) }}</span>
    </div>
    <div class="tsp-palette-row" role="group" :aria-label="t('tour.picker.palette')">
      <button
        v-if="activeOriginalPalette"
        type="button"
        class="tsp-pal-dot"
        :class="{ active: store.paletteId.value === activeOriginalPalette.id }"
        :title="t('tour.picker.originalPaletteTitle', { name: paletteShortName(activeOriginalPalette.id) })"
        :aria-label="t('tour.picker.originalPaletteAria', { name: paletteShortName(activeOriginalPalette.id) })"
        @click="store.setPalette(activeOriginalPalette.id)"
      >
        <span
          class="tsp-pal-core"
          :style="{
            background: activeOriginalPalette[store.resolvedColorMode.value][2],
            borderColor: activeOriginalPalette[store.resolvedColorMode.value][0],
          }"
        />
      </button>
      <span v-if="activeOriginalPalette" class="tsp-pal-divider" aria-hidden="true" />
      <button
        v-for="pal in featuredPalettes"
        :key="pal.id"
        type="button"
        class="tsp-pal-dot"
        :class="{ active: store.paletteId.value === pal.id }"
        :title="paletteShortName(pal.id)"
        :aria-label="paletteShortName(pal.id)"
        @click="store.setPalette(pal.id)"
      >
        <span
          class="tsp-pal-core"
          :style="{
            background: pal[store.resolvedColorMode.value][2],
            borderColor: pal[store.resolvedColorMode.value][0],
          }"
        />
      </button>
      <label class="tsp-custom-color" :title="t('tour.picker.customAccentTitle')">
        <span>{{ t('tour.picker.customAccentShort') }}</span>
        <input
          type="color"
          :value="store.accentPickerColor.value"
          @input="store.setCustomAccent(($event.target as HTMLInputElement).value)"
        />
      </label>
    </div>

    <div class="tsp-sec-head">
      <strong>{{ t('tour.picker.backdrop') }}</strong>
      <span class="muted">{{ t('tour.picker.backdropHint') }}</span>
    </div>
    <div class="tsp-backdrop-row" role="group" :aria-label="t('tour.picker.backdrop')">
      <button
        v-for="b in BUILTIN_BACKDROPS"
        :key="b.id"
        type="button"
        class="btn xs"
        :class="{ active: !activeWorkspaceBackground && store.backdropId.value === b.id }"
        @click="store.setBackdrop(b.id)"
      >
        {{ b.label }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.tour-style-picker {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 9px 10px;
  border-radius: var(--r-ctrl, 8px);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 58%, transparent);
}

.tsp-mode-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.tsp-mode-label {
  display: flex;
  align-items: baseline;
  gap: 7px;
  font-size: 0.86rem;
}

.tsp-mode-label span {
  font-size: 0.78rem;
}

.tsp-mode-seg {
  font-size: 0.8rem;
}

.tsp-sec-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.84rem;
  padding-top: 2px;
}

.tsp-sec-head span {
  font-size: 0.78rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tsp-skin-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.tsp-skin-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 7px 6px 6px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--border) 88%, transparent);
  background: color-mix(in srgb, var(--panel) 84%, var(--app));
  color: var(--text);
  cursor: pointer;
  transition:
    border-color 140ms ease,
    background-color 140ms ease,
    transform 140ms ease;
}

.tsp-skin-card:hover {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
  transform: translateY(-1px);
}

.tsp-skin-card.active {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, var(--panel));
  color: var(--accent);
  box-shadow: inset 0 0 0 1px var(--accent);
}

.tsp-skin-name {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 0.79rem;
  font-weight: 600;
  white-space: nowrap;
}

.tsp-palette-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.tsp-pal-dot {
  width: 24px;
  height: 24px;
  padding: 2px;
  border-radius: 999px;
  border: 1px solid var(--panel-border);
  background: var(--ctrl-bg);
  display: grid;
  place-items: center;
  cursor: pointer;
  transition: transform 140ms ease, border-color 140ms ease;
}

.tsp-pal-dot:hover {
  transform: scale(1.08);
}

.tsp-pal-dot.active {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 26%, transparent);
}

.tsp-pal-core {
  width: 100%;
  height: 100%;
  border-radius: 999px;
  border: 1px solid transparent;
}

.tsp-pal-divider {
  width: 1px;
  height: 14px;
  background: var(--panel-border);
  flex: none;
}

.tsp-custom-color {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid var(--panel-border);
  background: var(--ctrl-bg);
  font-size: 0.77rem;
  color: var(--muted);
  cursor: pointer;
}

.tsp-custom-color input[type='color'] {
  width: 16px;
  height: 16px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.tsp-backdrop-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

.tsp-backdrop-row .btn.xs {
  height: auto;
  min-height: 24px;
  padding: 3px 7px;
  border-color: color-mix(in srgb, var(--border) 88%, transparent);
}

.tsp-backdrop-row .btn.xs.active {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--on-accent);
  font-weight: 600;
  box-shadow: none;
}

@media (max-width: 480px) {
  .tsp-skin-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
