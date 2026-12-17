<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import AudioWaveform from './AudioWaveform.vue';
import StudioVideoThumbnail from './StudioVideoThumbnail.vue';
import { sessionMedia } from './studio-media';
import type { StudioAssetItem, StudioAssetKind } from './stage-types';
import { useI18n } from '@/i18n';

const props = defineProps<{
  width: number;
  assets: readonly StudioAssetItem[];
  focusedAssetId: string | null;
  assetUseCounts: ReadonlyMap<string, number>;
  projectLoading: boolean;
  denoiseBusy: boolean;
  dropActive: boolean;
}>();

const emit = defineEmits<{
  pickFiles: [];
  removeSelected: [];
  select: [asset: StudioAssetItem];
  insert: [asset: StudioAssetItem];
  locateUsage: [assetId: string];
  denoise: [];
  dragOver: [event: DragEvent];
  dragLeave: [event: DragEvent];
  dropFiles: [event: DragEvent];
}>();

const { t } = useI18n();
const icons: Record<StudioAssetKind, string> = {
  jianpu: 'piano',
  audio: 'waveform',
  sprite: 'image',
  video: 'video',
};
const assetKinds = computed<Record<StudioAssetKind, string>>(() => ({
  jianpu: t('studio.mediaBin.kind.jianpu'),
  audio: t('studio.mediaBin.kind.audio'),
  sprite: t('studio.mediaBin.kind.sprite'),
  video: t('studio.mediaBin.kind.video'),
}));

const assetQuery = ref('');
const assetView = ref<'grid' | 'list'>('grid');

const filteredAssets = computed(() => {
  const q = assetQuery.value.trim().toLowerCase();
  if (!q) return props.assets;
  return props.assets.filter(a => (a.name + assetKinds.value[a.kind]).toLowerCase().includes(q));
});

const focusedAsset = computed(() => props.assets.find(a => a.id === props.focusedAssetId) ?? null);
const selectedBinAsset = computed(() => filteredAssets.value.find(a => a.id === props.focusedAssetId) ?? null);

// Quick inline audio preview right from the media bin
const previewingAssetId = ref<string | null>(null);
let previewAudio: HTMLAudioElement | null = null;

function stopPreview(): void {
  if (previewAudio) {
    previewAudio.pause();
    previewAudio.onended = previewAudio.onerror = null;
    previewAudio.removeAttribute('src');
    previewAudio.load();
    previewAudio = null;
  }
  previewingAssetId.value = null;
}

function toggleAudioPreview(asset: StudioAssetItem): void {
  if (previewingAssetId.value === asset.id) {
    stopPreview();
    return;
  }
  stopPreview();
  const url = asset.url ?? sessionMedia.get(asset.id)?.url;
  if (!url) {
    emit('select', asset);
    return;
  }
  const el = new Audio(url);
  previewAudio = el;
  previewingAssetId.value = asset.id;
  el.onended = stopPreview;
  el.onerror = stopPreview;
  void el.play().catch(stopPreview);
}

function onRowDblClick(asset: StudioAssetItem): void {
  if (asset.kind === 'jianpu' || !asset.url) return;
  emit('insert', asset);
}

onBeforeUnmount(stopPreview);
defineExpose({ stopPreview });
</script>

<template>
  <aside
    class="panel ss-media"
    data-tour="stage-media"
    :aria-label="t('studio.mediaBin.title')"
    :class="{ 'drop-active': dropActive }"
    :style="{ width: `${width}px` }"
    @dragover="emit('dragOver', $event)"
    @dragleave="emit('dragLeave', $event)"
    @drop.prevent="emit('dropFiles', $event)"
  >
    <div class="p-head">
      <strong><IconSvg name="layers" :size="14" />{{ t('studio.mediaBin.title') }} <small class="asset-count mono">{{ assets.length }}</small></strong>
      <div class="asset-header-actions">
        <button type="button" class="btn xs" :disabled="projectLoading" @click="emit('pickFiles')">
          <IconSvg name="plus" :size="12" />{{ projectLoading ? t('studio.mediaBin.loadingProject') : t('studio.mediaBin.import') }}
        </button>
        <button
          type="button"
          class="btn xs icon-only"
          :aria-label="t('studio.mediaBin.deleteSelected')"
          :title="t('studio.mediaBin.deleteSelected')"
          :disabled="projectLoading || !selectedBinAsset"
          @click="emit('removeSelected')"
        >
          <IconSvg name="trash" :size="14" />
        </button>
      </div>
    </div>
    <div class="ss-asset-body">
      <div class="asset-tools">
        <label class="asset-search">
          <IconSvg name="search" :size="13" />
          <input v-model="assetQuery" :aria-label="t('studio.mediaBin.searchPlaceholder')" :placeholder="t('studio.mediaBin.searchPlaceholder')" />
        </label>
        <div class="asset-view-switch" role="group" :aria-label="t('studio.mediaBin.viewAria')">
          <button
            type="button"
            class="btn xs icon-only"
            :class="{ active: assetView === 'list' }"
            :aria-pressed="assetView === 'list'"
            :aria-label="t('studio.mediaBin.listView')"
            :title="t('studio.mediaBin.listView')"
            @click="assetView = 'list'"
          >
            <IconSvg name="list" :size="14" />
          </button>
          <button
            type="button"
            class="btn xs icon-only"
            :class="{ active: assetView === 'grid' }"
            :aria-pressed="assetView === 'grid'"
            :aria-label="t('studio.mediaBin.gridView')"
            :title="t('studio.mediaBin.gridView')"
            @click="assetView = 'grid'"
          >
            <IconSvg name="grid" :size="14" />
          </button>
        </div>
      </div>

      <div class="asset-scroll">
        <div v-if="filteredAssets.length" class="asset-items" :class="`asset-items-${assetView}`">
          <div
            v-for="asset in filteredAssets"
            :key="asset.id"
            role="button"
            tabindex="0"
            class="ss-asset-row"
            :data-source="asset.sourceKind"
            :class="{ active: focusedAssetId === asset.id }"
            :aria-pressed="focusedAssetId === asset.id"
            :aria-label="asset.name"
            :title="`${asset.name} · ${assetKinds[asset.kind]} · ${asset.detail}${asset.kind !== 'jianpu' && asset.url ? t('studio.mediaBin.dblClickInsertHint') : ''}`"
            :draggable="asset.kind !== 'jianpu' && !!asset.url"
            @dragstart="e => e.dataTransfer?.setData('application/x-vocalcut-media', asset.id)"
            @click="emit('select', asset)"
            @dblclick="onRowDblClick(asset)"
            @keydown.enter.prevent="emit('select', asset)"
          >
            <span v-if="assetView === 'grid'" class="asset-thumb" :data-kind="asset.kind" :data-src="asset.sourceKind">
              <AudioWaveform
                v-if="asset.kind === 'audio' && sessionMedia.get(asset.id)?.audio"
                :asset-id="asset.id"
                :start-smp="0"
                :duration-smp="asset.durationSmp || 1"
              />
              <IconSvg v-else :name="icons[asset.kind]" :size="24" />
              <img
                v-if="asset.kind === 'sprite' && asset.url"
                :key="asset.url"
                :src="asset.url"
                alt=""
                loading="lazy"
                draggable="false"
                @error="event => (event.currentTarget as HTMLImageElement).hidden = true"
              />
              <StudioVideoThumbnail v-if="asset.kind === 'video' && asset.url" :src="asset.url" />
              <button
                v-if="asset.kind === 'audio' && (asset.url || sessionMedia.get(asset.id)?.url)"
                type="button"
                class="btn xs icon-only asset-play-pill"
                :class="{ active: previewingAssetId === asset.id }"
                :title="previewingAssetId === asset.id ? t('studio.mediaBin.stopPreview') : t('studio.mediaBin.quickPreviewAudio')"
                :aria-label="previewingAssetId === asset.id ? t('studio.mediaBin.stopPreview') : t('studio.mediaBin.quickPreviewAudio')"
                @click.stop="toggleAudioPreview(asset)"
                @dblclick.stop
              >
                <IconSvg :name="previewingAssetId === asset.id ? 'stop' : 'play'" :size="10" />
              </button>
              <button
                v-if="(assetUseCounts.get(asset.id) ?? 0) > 0"
                type="button"
                class="asset-use-badge mono"
                :title="t('studio.mediaBin.usedCountTitle', { count: assetUseCounts.get(asset.id) ?? 0 })"
                @click.stop="emit('locateUsage', asset.id)"
                @dblclick.stop
              >
                ×{{ assetUseCounts.get(asset.id) }}
              </button>
            </span>
            <template v-else>
              <button
                v-if="asset.kind === 'audio' && (asset.url || sessionMedia.get(asset.id)?.url)"
                type="button"
                class="btn xs icon-only asset-list-play"
                :class="{ active: previewingAssetId === asset.id }"
                :title="previewingAssetId === asset.id ? t('studio.mediaBin.stopPreview') : t('studio.mediaBin.quickPreview')"
                @click.stop="toggleAudioPreview(asset)"
                @dblclick.stop
              >
                <IconSvg :name="previewingAssetId === asset.id ? 'stop' : 'play'" :size="10" />
              </button>
              <IconSvg v-else class="asset-list-icon" :name="icons[asset.kind]" :size="14" />
            </template>
            <span class="ss-asset-name">{{ asset.name }}</span>
            <button
              v-if="assetView === 'list' && (assetUseCounts.get(asset.id) ?? 0) > 0"
              type="button"
              class="asset-use-inline mono"
              :title="t('studio.mediaBin.usedCountTitle', { count: assetUseCounts.get(asset.id) ?? 0 })"
              @click.stop="emit('locateUsage', asset.id)"
              @dblclick.stop
            >
              ×{{ assetUseCounts.get(asset.id) }}
            </button>
          </div>
        </div>
        <p v-else-if="assetQuery.trim()" class="asset-empty muted">{{ t('studio.mediaBin.noMatches') }}</p>
        <button v-else type="button" class="drop-target" :disabled="projectLoading" @click="emit('pickFiles')">
          <IconSvg name="upload" :size="16" /><span>{{ t('studio.mediaBin.dropHint') }}</span>
        </button>
      </div>

      <div v-if="focusedAsset && (focusedAsset.kind === 'audio' || focusedAsset.kind === 'video')" class="asset-footer-acts">
        <button
          type="button"
          class="btn xs asset-action"
          :disabled="denoiseBusy"
          @click="emit('denoise')"
        >
          {{ denoiseBusy ? t('studio.mediaBin.denoising') : focusedAsset.kind === 'video' ? t('studio.mediaBin.extractAndDenoise') : t('studio.mediaBin.denoise') }}
        </button>
        <button
          v-if="(assetUseCounts.get(focusedAsset.id) ?? 0) > 0"
          type="button"
          class="btn xs"
          :title="t('studio.mediaBin.locateClipTitle')"
          @click="emit('locateUsage', focusedAsset.id)"
        >
          {{ t('studio.mediaBin.locateClip', { count: assetUseCounts.get(focusedAsset.id) ?? 0 }) }}
        </button>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.ss-media { flex: none; min-width: 0; min-height: 0; }
.ss-media.drop-active { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
.p-head { padding: 0 10px; min-height: 34px; flex: none; }
.p-head strong { display: inline-flex; align-items: center; gap: 8px; font-size: 0.95rem; font-weight: 650; }
.asset-count { color: var(--muted); font-size: 0.833333rem; font-weight: 400; }
.asset-header-actions { display: flex; align-items: center; gap: 4px; }
.ss-asset-body { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 8px; padding: 8px 9px; }
.asset-tools { display: flex; gap: 6px; align-items: center; }
.asset-view-switch { display: flex; gap: 3px; flex: none; }
.asset-search { display: flex; flex: 1; min-width: 0; align-items: center; gap: 6px; border: 1px solid var(--border); background: var(--app); color: var(--muted); border-radius: var(--r-ctrl); padding: 0 7px; }
.asset-search:focus-within { outline: 2px solid var(--accent); outline-offset: 1px; }
.asset-search svg { flex: none; }
.asset-search input { width: 100%; min-width: 0; min-height: 26px; border: 0; padding: 0; background: transparent; outline: none; color: var(--text); }
.asset-scroll { flex: 1; min-height: 0; overflow: auto; scrollbar-width: thin; padding: 2px; }
.asset-items { display: grid; align-content: start; }
.asset-items-grid { gap: 6px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 74px), 1fr)); }
.asset-items-list { gap: 2px; grid-template-columns: minmax(0, 1fr); }
.ss-asset-row { min-width: 0; border: 1px solid transparent; background: transparent; border-radius: var(--r-ctrl); color: var(--text); text-align: start; cursor: pointer; }
.asset-items-grid .ss-asset-row { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; padding: 4px; border-color: var(--border); }
.asset-items-list .ss-asset-row { min-height: 26px; display: flex; align-items: center; gap: 6px; padding: 2px 6px; }
.asset-list-icon { flex: none; color: var(--muted); }
.asset-list-play { flex: none; height: 18px; min-width: 18px; padding: 0; }
.ss-asset-row:hover, .ss-asset-row.active { border-color: var(--accent); background: var(--selected); }
.ss-asset-row:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.ss-asset-name { flex: 1; min-width: 0; font-size: 0.875rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.asset-thumb { position: relative; aspect-ratio: 1; display: grid; place-items: center; color: var(--violet); background: color-mix(in srgb, var(--violet) 12%, var(--panel)); border-radius: max(2px, calc(var(--r-ctrl) / 2)); overflow: hidden; }
.asset-thumb[data-kind="audio"] { color: var(--teal); background: color-mix(in srgb, var(--teal) 12%, var(--panel)); }
.asset-thumb > img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: var(--rail); pointer-events: none; }
.asset-play-pill { position: absolute; left: 3px; bottom: 3px; height: 18px; min-width: 18px; padding: 0; opacity: 0.9; }
.asset-use-badge {
  position: absolute;
  top: 3px;
  right: 3px;
  height: 15px;
  padding: 0 4px;
  border-radius: var(--r-pill);
  border: 1px solid color-mix(in srgb, var(--accent) 55%, var(--border));
  background: color-mix(in srgb, var(--panel) 88%, var(--accent));
  color: var(--accent);
  font-size: 0.72rem;
  line-height: 13px;
  cursor: pointer;
}
.asset-use-inline {
  flex: none;
  height: 16px;
  padding: 0 5px;
  border-radius: var(--r-pill);
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border));
  background: color-mix(in srgb, var(--accent) 14%, var(--panel));
  color: var(--accent);
  font-size: 0.75rem;
  line-height: 14px;
  cursor: pointer;
}
.asset-items .ss-asset-row[data-source="ipa-synth"] { border-inline-start: 3px solid var(--accent); }
.asset-items .ss-asset-row[data-source="audio-reconstruct"] { border-inline-start: 3px solid var(--teal); }
.asset-thumb[data-src="ipa-synth"] { color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, var(--panel)); }
.asset-thumb[data-src="audio-reconstruct"] { color: var(--teal); background: color-mix(in srgb, var(--teal) 16%, var(--panel)); }
.asset-empty { margin: 8px 4px; font-size: 0.916667rem; }
.asset-footer-acts { display: flex; flex-wrap: wrap; gap: 5px; }
.asset-action { align-self: start; max-width: 100%; }
.drop-target { background: transparent; border: 1px dashed var(--border); color: var(--muted); display: flex; justify-content: center; align-items: center; gap: 6px; width: 100%; min-height: 52px; border-radius: var(--r-ctrl); cursor: pointer; font-size: 0.916667rem; }
.drop-target:hover { border-color: var(--accent); color: var(--accent); }
</style>
