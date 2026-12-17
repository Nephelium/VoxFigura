<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import {
  browserModelBytes,
  browserModelCacheEntry,
  browserModelCatalog,
  clearCachedBrowserModel,
  installCustomBrowserModel,
  readCustomBrowserModelInfo,
  removeCustomBrowserModel,
} from '@/data/browser-models';
import { LOCAL_MODEL_SPECS, LOCAL_MODEL_TOTALS } from '@/data/model-training-report';
import { t } from '@/i18n';

interface BrowserModelCardState {
  catalogId: string;
  displayName: string;
  paramsM: number;
  sizeMb: number;
  precisionLabel: string;
  role: string;
  cached: boolean;
  customFilename: string | null;
  customBytes: number | null;
  busy: boolean;
}

const cards = ref<BrowserModelCardState[]>([]);
const batchBusy = ref(false);
const message = ref('');
const singleOnnxInputRef = ref<HTMLInputElement | null>(null);
const pendingHotplugId = ref<string | null>(null);

function catalogIdForSpec(specName: string): string {
  return specName === 'Vox2Align-Lite v2' ? 'Vox2Align-Lite' : specName;
}

const cachedCount = computed(() => cards.value.filter((c) => c.cached || c.customFilename).length);
const customCount = computed(() => cards.value.filter((c) => Boolean(c.customFilename)).length);

async function refreshCards(): Promise<void> {
  try {
    const catalog = await browserModelCatalog();
    cards.value = await Promise.all(
      LOCAL_MODEL_SPECS.map(async (spec) => {
        const catalogId = catalogIdForSpec(spec.name);
        const asset = catalog[catalogId];
        const [cacheEntry, customInfo] = await Promise.all([
          browserModelCacheEntry(catalogId).catch(() => undefined),
          readCustomBrowserModelInfo(catalogId),
        ]);
        const sizeMb = customInfo
          ? customInfo.bytes / 1048576
          : asset
            ? asset.bytes / 1048576
            : spec.sizeMb;
        return {
          catalogId,
          displayName: spec.name,
          paramsM: spec.paramsM,
          sizeMb,
          precisionLabel: `ONNX ${spec.precision}`,
          role: spec.role,
          cached: Boolean(cacheEntry?.present),
          customFilename: customInfo?.filename ?? null,
          customBytes: customInfo?.bytes ?? null,
          busy: false,
        };
      }),
    );
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error);
  }
}

async function onDownloadCard(card: BrowserModelCardState): Promise<void> {
  if (card.busy || batchBusy.value) return;
  card.busy = true;
  message.value = '';
  try {
    await browserModelBytes(card.catalogId);
    const entry = await browserModelCacheEntry(card.catalogId).catch(() => undefined);
    card.cached = Boolean(entry?.present);
    message.value = card.cached
      ? t('research.bm.verifiedCached', { name: card.displayName })
      : t('research.bm.verifiedReady', { name: card.displayName });
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error);
  } finally {
    card.busy = false;
  }
}

async function onClearCardCache(card: BrowserModelCardState): Promise<void> {
  if (card.busy || batchBusy.value) return;
  card.busy = true;
  message.value = '';
  try {
    await clearCachedBrowserModel(card.catalogId);
    card.cached = false;
    message.value = t('research.bm.evicted', { name: card.displayName });
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error);
  } finally {
    card.busy = false;
  }
}

function triggerSingleHotplug(catalogId: string): void {
  pendingHotplugId.value = catalogId;
  if (singleOnnxInputRef.value) {
    singleOnnxInputRef.value.value = '';
    singleOnnxInputRef.value.click();
  }
}

async function onSingleOnnxPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement | null;
  const file = input?.files?.[0];
  const targetId = pendingHotplugId.value;
  pendingHotplugId.value = null;
  if (!file || !targetId) return;
  const card = cards.value.find((c) => c.catalogId === targetId);
  if (!card) return;
  card.busy = true;
  message.value = '';
  try {
    const info = await installCustomBrowserModel(targetId, file);
    card.customFilename = info.filename;
    card.customBytes = info.bytes;
    card.sizeMb = info.bytes / 1048576;
    message.value = t('research.bm.mountedCustom', { file: info.filename, name: card.displayName });
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error);
  } finally {
    card.busy = false;
  }
}

async function onRestoreBuiltin(card: BrowserModelCardState): Promise<void> {
  if (card.busy || batchBusy.value) return;
  card.busy = true;
  message.value = '';
  try {
    await removeCustomBrowserModel(card.catalogId);
    await refreshCards();
    message.value = t('research.bm.restoredBuiltin', { name: card.displayName });
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error);
  } finally {
    card.busy = false;
  }
}

async function onDownloadAll(): Promise<void> {
  if (batchBusy.value) return;
  batchBusy.value = true;
  message.value = t('research.bm.cachingAll');
  try {
    for (const card of cards.value) {
      if (card.cached || card.customFilename) continue;
      card.busy = true;
      try {
        await browserModelBytes(card.catalogId);
        const entry = await browserModelCacheEntry(card.catalogId).catch(() => undefined);
        card.cached = Boolean(entry?.present);
      } finally {
        card.busy = false;
      }
    }
    message.value = t('research.bm.verifiedAll', { ready: cachedCount.value, total: cards.value.length });
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error);
  } finally {
    batchBusy.value = false;
  }
}

async function onClearAllCache(): Promise<void> {
  if (batchBusy.value) return;
  batchBusy.value = true;
  message.value = '';
  try {
    for (const card of cards.value) {
      await clearCachedBrowserModel(card.catalogId);
      card.cached = false;
    }
    message.value = t('research.bm.clearedAll');
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error);
  } finally {
    batchBusy.value = false;
  }
}

onMounted(() => {
  void refreshCards();
});
</script>

<template>
  <div class="panel">
    <div class="p-head bm-matrix-head">
      <span>{{ t('research.bm.title', { count: LOCAL_MODEL_TOTALS.count }) }}</span>
      <div class="bm-matrix-toolbar">
        <span class="mono muted bm-status-readout">
          {{ t('research.bm.summaryReady', {
            ready: cachedCount,
            total: cards.length || LOCAL_MODEL_TOTALS.count,
            custom: customCount ? t('research.bm.summaryCustom', { count: customCount }) : '',
          }) }}
        </span>
        <button type="button" class="btn xs" :disabled="batchBusy" @click="onDownloadAll">
          <IconSvg name="download" :size="11" />
          <span>{{ t('research.bm.btnCacheAll') }}</span>
        </button>
        <button type="button" class="btn xs" :disabled="batchBusy || cachedCount === 0" @click="onClearAllCache">
          <span>{{ t('research.bm.btnClearAll') }}</span>
        </button>
        <button type="button" class="btn xs" :disabled="batchBusy" @click="refreshCards">
          <IconSvg name="refresh" :size="11" />
          <span>{{ t('research.bm.btnVerify') }}</span>
        </button>
      </div>
    </div>

    <div class="p-body bm-body">
      <input
        ref="singleOnnxInputRef"
        type="file"
        accept=".onnx"
        hidden
        @change="onSingleOnnxPicked"
      />

      <p v-if="message" class="bm-notice mono" role="status">{{ message }}</p>

      <div class="bm-spec-grid">
        <div
          v-for="card in cards"
          :key="card.catalogId"
          class="editorial-card bm-spec-card selectable"
          :class="{
            'is-loaded': card.cached || Boolean(card.customFilename),
            'is-unloaded': !card.cached && !card.customFilename,
            'is-external': Boolean(card.customFilename),
            'is-busy': card.busy,
          }"
        >
          <div class="bm-spec-head">
            <div class="bm-spec-title-wrap">
              <strong class="mono bm-spec-name">{{ card.displayName }}</strong>
              <span v-if="card.customFilename" class="bm-ext-tag mono" :title="card.customFilename">{{ t('research.bm.tagExternal') }}</span>
            </div>
            <span
              class="bm-status-pill mono"
              :class="
                card.busy
                  ? 'neutral'
                  : card.customFilename || card.cached
                    ? 'ok'
                    : 'muted-pill'
              "
            >
              {{
                card.busy
                  ? t('research.bm.stBusy')
                  : card.customFilename
                    ? t('research.bm.stSwapped')
                    : card.cached
                      ? t('research.bm.stCached')
                      : t('research.bm.stOnDemand')
              }}
            </span>
          </div>

          <div class="mono bm-spec-nums">
            <span>{{ card.paramsM.toFixed(2) }} M</span>
            <span>·</span>
            <span>{{ card.sizeMb.toFixed(2) }} MiB</span>
            <span>·</span>
            <span>{{ card.precisionLabel }}</span>
          </div>

          <div class="muted bm-spec-role">{{ card.role }}</div>

          <div v-if="card.customFilename" class="mono bm-ext-file" :title="card.customFilename">
            {{ t('research.bm.externalWeights', { file: card.customFilename }) }}
          </div>

          <div class="bm-card-actions">
            <button
              v-if="!card.cached"
              type="button"
              class="btn xs primary"
              :disabled="card.busy || batchBusy"
              @click="onDownloadCard(card)"
            >
              <span>{{ card.busy ? t('research.bm.btnDownloading') : t('research.bm.btnPrefetch') }}</span>
            </button>
            <button
              v-else
              type="button"
              class="btn xs"
              :disabled="card.busy || batchBusy"
              @click="onClearCardCache(card)"
            >
              <span>{{ t('research.bm.btnEvict') }}</span>
            </button>
            <button
              type="button"
              class="btn xs"
              :disabled="card.busy || batchBusy"
              :title="t('research.bm.swapTitle')"
              @click="triggerSingleHotplug(card.catalogId)"
            >
              <IconSvg name="file" :size="11" />
              <span>{{ t('research.bm.btnSwap') }}</span>
            </button>
            <button
              v-if="card.customFilename"
              type="button"
              class="btn xs"
              :disabled="card.busy || batchBusy"
              @click="onRestoreBuiltin(card)"
            >
              <span>{{ t('research.bm.btnRestoreBuiltin') }}</span>
            </button>
          </div>
        </div>
      </div>

      <div class="bm-total-bar">
        <div class="bm-total-meta">
          <IconSvg name="cpu" :size="15" />
          <strong>{{ t('research.bm.footerTitle', { count: LOCAL_MODEL_TOTALS.count }) }}</strong>
          <span class="muted">{{ t('research.bm.footerDesc') }}</span>
        </div>
        <span class="mono bm-total-readout">
          {{ t('research.bm.footerTotals', { params: LOCAL_MODEL_TOTALS.totalParamsText, size: LOCAL_MODEL_TOTALS.totalSizeText }) }}
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bm-matrix-head {
  flex-wrap: wrap;
  gap: 8px;
}

.bm-matrix-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.bm-status-readout {
  font-size: 0.85rem;
}

.bm-body {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.bm-notice {
  margin: 0;
  padding: 6px 10px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 36%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 56%, var(--panel));
  color: var(--text);
  font-size: 0.85rem;
}

.bm-spec-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

@media (max-width: 1120px) {
  .bm-spec-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 740px) {
  .bm-spec-grid {
    grid-template-columns: 1fr;
  }
}

.bm-spec-card {
  gap: 5px;
  padding: 10px 12px;
  box-shadow: none;
  transition:
    border-color var(--dur-fast) var(--ease-out-expo),
    opacity var(--dur-fast) var(--ease-out-expo),
    background-color var(--dur-fast) var(--ease-out-expo);
}

.bm-spec-card:hover {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--panel-border));
}

.bm-spec-card.is-unloaded {
  opacity: 0.72;
  border-style: dashed;
}

.bm-spec-card.is-unloaded:hover {
  opacity: 0.94;
}

.bm-spec-card.is-external {
  border-color: color-mix(in srgb, var(--accent) 62%, var(--panel-border));
}

.bm-spec-card.is-busy {
  opacity: 0.78;
  pointer-events: none;
}

.bm-spec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.bm-spec-title-wrap {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.bm-spec-name {
  font-size: 1rem;
  color: var(--text);
}

.bm-ext-tag {
  padding: 0 5px;
  border-radius: var(--r-ctrl);
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, transparent);
}

.bm-status-pill {
  padding: 1px 6px;
  border-radius: var(--r-ctrl);
  font-size: 0.8125rem;
  font-weight: 600;
  white-space: nowrap;
}

.bm-status-pill.ok {
  background: color-mix(in srgb, var(--success) 16%, transparent);
  color: var(--success);
}

.bm-status-pill.neutral {
  background: var(--selected);
  color: var(--accent);
}

.bm-status-pill.muted-pill {
  background: color-mix(in srgb, var(--muted) 16%, transparent);
  color: var(--muted);
}

.bm-spec-nums {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  font-size: 0.895rem;
  font-weight: 600;
  color: var(--accent);
}

.bm-spec-role {
  font-size: 0.875rem;
  line-height: 1.45;
  flex: 1;
}

.bm-ext-file {
  font-size: 0.8rem;
  color: var(--accent);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bm-card-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
  padding-top: 6px;
  border-top: var(--border-w) solid color-mix(in srgb, var(--panel-border) 65%, transparent);
}

.bm-total-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 14px;
  border-radius: var(--r-panel);
  border: var(--border-w) solid color-mix(in srgb, var(--accent) 36%, var(--panel-border));
  background: color-mix(in srgb, var(--selected) 52%, var(--panel));
  font-size: 0.958333rem;
}

.bm-total-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.bm-total-readout {
  font-size: 1.041667rem;
  font-weight: 700;
  color: var(--accent);
}
</style>
