<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import { t } from '@/i18n';
import { useWorkbenchStore } from '@/stores/workbench';

type AutoCleanPolicy = 'manual' | 'keep_current' | 'keep_recent_2';

interface CacheEntry {
  name: string;
  displayName?: string;
  edition?: string;
  editionLabel?: string;
  bundleVersion?: string;
  rootDir: string;
  path: string;
  isDirectory: boolean;
  sizeBytes: number;
  mtimeMs: number;
  active: boolean;
  kind: 'active' | 'stale_version' | 'incomplete' | 'temp' | 'foreign';
  subkind?: string;
  locked?: boolean;
  removable?: boolean;
}

interface CacheRootSummary {
  path: string;
  isActive: boolean;
  isConfigured: boolean;
  isDefault: boolean;
  isHistorical: boolean;
  exists: boolean;
  hasMarker: boolean;
  freeBytes: number | null;
  totalBytes: number;
  cleanableBytes: number;
  cleanableCount: number;
  foreignCount: number;
  entryCount: number;
  canForget: boolean;
}

interface AsrCacheInfo {
  path: string;
  exists: boolean;
  sizeBytes: number;
  modelCount: number;
}

interface CacheStatus {
  portable: boolean;
  configPath: string;
  defaultCacheRoot: string;
  cacheRoot: string;
  configuredCacheRoot: string;
  knownCacheRoots?: string[];
  autoCleanPolicy?: AutoCleanPolicy;
  pendingRestart: boolean;
  activeDirName: string;
  activeDiskFreeBytes?: number | null;
  totalBytes: number;
  cleanableBytes: number;
  foreignCount?: number;
  foreignBytes?: number;
  cleanableCount?: number;
  cleanableEntries?: CacheEntry[];
  adjustedToSubdir?: boolean;
  roots?: CacheRootSummary[];
  entries: CacheEntry[];
  asrCache?: AsrCacheInfo;
}

interface PendingCleanPlan {
  mode: 'expired' | 'entry' | 'root';
  targetPath?: string;
  rootDir?: string;
  targets: CacheEntry[];
  totalBytes: number;
  mayPruneHistoricalRoot?: boolean;
}

const LOW_DISK_THRESHOLD_BYTES = 1.5 * 1024 * 1024 * 1024;

const policyOptions = computed<ReadonlyArray<{
  value: AutoCleanPolicy;
  label: string;
  desc: string;
}>>(() => [
  {
    value: 'manual',
    label: t('cache.policy.manual.label'),
    desc: t('cache.policy.manual.desc'),
  },
  {
    value: 'keep_current',
    label: t('cache.policy.keep_current.label'),
    desc: t('cache.policy.keep_current.desc'),
  },
  {
    value: 'keep_recent_2',
    label: t('cache.policy.keep_recent_2.label'),
    desc: t('cache.policy.keep_recent_2.desc'),
  },
]);

const store = useWorkbenchStore();
const loading = ref(false);
const saving = ref(false);
const savingPolicy = ref(false);
const picking = ref(false);
const scanning = ref(false);
const cleaning = ref(false);
const errorMsg = ref('');
const scanNotice = ref('');
const status = ref<CacheStatus | null>(null);
const draftPath = ref('');
const pendingClean = ref<PendingCleanPlan | null>(null);
const confirmCardRef = ref<HTMLElement | null>(null);

function samePath(a: string, b: string): boolean {
  return a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase();
}

function isEntryRemovable(entry: CacheEntry): boolean {
  if (typeof entry.removable === 'boolean') return entry.removable;
  return !entry.active && !entry.locked && entry.kind !== 'foreign';
}

const removableEntries = computed<CacheEntry[]>(() => {
  if (!status.value) return [];
  if (Array.isArray(status.value.cleanableEntries)) {
    return status.value.cleanableEntries.filter(isEntryRemovable);
  }
  return status.value.entries.filter(isEntryRemovable);
});

const cleanableCount = computed(() => status.value?.cleanableCount ?? removableEntries.value.length);
const foreignCount = computed(
  () => status.value?.foreignCount ?? status.value?.entries.filter((e) => e.kind === 'foreign').length ?? 0,
);
const lockedCount = computed(() => status.value?.entries.filter((e) => Boolean(e.locked) && !e.active).length ?? 0);
const currentPolicy = computed<AutoCleanPolicy>(() => status.value?.autoCleanPolicy ?? 'manual');
const activePolicyDesc = computed(
  () => policyOptions.value.find((p) => p.value === currentPolicy.value)?.desc ?? policyOptions.value[0].desc,
);
const activePolicyLabel = computed(
  () => policyOptions.value.find((p) => p.value === currentPolicy.value)?.label ?? t('cache.policy.manual.label'),
);

const lowActiveDisk = computed(() => {
  const free = status.value?.activeDiskFreeBytes;
  return typeof free === 'number' && Number.isFinite(free) && free < LOW_DISK_THRESHOLD_BYTES;
});

const rootGroups = computed(() => {
  if (!status.value) return [];
  const entries = status.value.entries;
  const roots = status.value.roots && status.value.roots.length > 0
    ? status.value.roots
    : status.value.cacheRoot
      ? [{
          path: status.value.cacheRoot,
          isActive: true,
          isConfigured: Boolean(status.value.configuredCacheRoot),
          isDefault: samePath(status.value.cacheRoot, status.value.defaultCacheRoot),
          isHistorical: false,
          exists: true,
          hasMarker: true,
          freeBytes: status.value.activeDiskFreeBytes ?? null,
          totalBytes: status.value.totalBytes,
          cleanableBytes: status.value.cleanableBytes,
          cleanableCount: cleanableCount.value,
          foreignCount: foreignCount.value,
          entryCount: entries.length,
          canForget: false,
        }]
      : [];

  return roots.map((root) => ({
    ...root,
    entries: entries.filter((e) => samePath(e.rootDir, root.path)),
  }));
});

const historicalRootCount = computed(() => rootGroups.value.filter((g) => g.isHistorical).length);

function formatBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return t('common.unknown');
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatTime(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function kindLabel(entry: CacheEntry): string {
  if (entry.kind === 'active') return t('cache.kind.active');
  if (entry.kind === 'foreign') return t('cache.kind.foreign');
  if (entry.locked) return t('cache.kind.locked');
  if (entry.kind === 'stale_version') return t('cache.kind.stale_version');
  if (entry.kind === 'incomplete') return t('cache.kind.incomplete');
  if (entry.subkind === 'lock_file' || entry.name.toLowerCase().endsWith('.lock')) return t('cache.kind.lock_file');
  return t('cache.kind.temp');
}

function entryPrimaryTitle(entry: CacheEntry): string {
  if ((entry.kind === 'active' || entry.kind === 'stale_version') && entry.displayName && entry.displayName !== entry.name) {
    return entry.displayName;
  }
  return entry.name;
}

function entrySubNote(entry: CacheEntry): string {
  if (entry.subkind === 'lock_file' || entry.name.toLowerCase().endsWith('.lock')) {
    return t('cache.subNote.lockFile');
  }
  if (entry.kind === 'incomplete') {
    return t('cache.subNote.incomplete');
  }
  return '';
}

async function refreshCache(): Promise<void> {
  loading.value = true;
  errorMsg.value = '';
  try {
    const res = await fetch('/api/portable/cache');
    const data = await res.json();
    if (!res.ok || !data.ok) {
      errorMsg.value = data.hint || data.error?.hint || t('cache.errRead');
      return;
    }
    status.value = data as CacheStatus;
    draftPath.value = data.configuredCacheRoot || data.cacheRoot || data.defaultCacheRoot || '';
  } catch {
    errorMsg.value = t('cache.errProxyOffline');
  } finally {
    loading.value = false;
  }
}

async function pickFolderPath(): Promise<string | null> {
  const res = await fetch('/api/portable/cache/pick-dir', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    store.pushToast(data.hint || data.error?.hint || t('cache.errPickFolder'), 'warning');
    return null;
  }
  return !data.cancelled && data.path ? String(data.path) : null;
}

async function pickCacheFolder(): Promise<void> {
  picking.value = true;
  errorMsg.value = '';
  try {
    const chosen = await pickFolderPath();
    if (chosen) {
      draftPath.value = chosen;
    }
  } catch {
    store.pushToast(t('cache.errPickFolderOpen'), 'warning');
  } finally {
    picking.value = false;
  }
}

async function saveCacheLocation(nextPath: string): Promise<void> {
  saving.value = true;
  errorMsg.value = '';
  try {
    const res = await fetch('/api/portable/cache/location', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cacheRoot: nextPath }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      errorMsg.value = data.hint || data.error?.hint || t('cache.errSaveLocation');
      store.pushToast(errorMsg.value, 'warning');
      return;
    }
    status.value = data as CacheStatus;
    draftPath.value = data.configuredCacheRoot || data.defaultCacheRoot || '';
    store.pushToast(data.message || t('cache.savedLocationToast'), 'success');
  } catch {
    errorMsg.value = t('cache.errSaveLocationReq');
  } finally {
    saving.value = false;
  }
}

async function setAutoCleanPolicy(policy: AutoCleanPolicy): Promise<void> {
  if (savingPolicy.value || policy === currentPolicy.value) return;
  savingPolicy.value = true;
  errorMsg.value = '';
  try {
    const res = await fetch('/api/portable/cache/policy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ policy }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      errorMsg.value = data.hint || data.error?.hint || t('cache.errSavePolicy');
      store.pushToast(errorMsg.value, 'warning');
      return;
    }
    status.value = data as CacheStatus;
    store.pushToast(data.message || t('cache.savedPolicyToast'), 'success');
  } catch {
    errorMsg.value = t('cache.errSavePolicyReq');
  } finally {
    savingPolicy.value = false;
  }
}

async function scanCommonRoots(): Promise<void> {
  if (scanning.value) return;
  scanning.value = true;
  errorMsg.value = '';
  scanNotice.value = '';
  try {
    const res = await fetch('/api/portable/cache/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'common' }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      errorMsg.value = data.hint || data.error?.hint || t('cache.errScanCommon');
      store.pushToast(errorMsg.value, 'warning');
      return;
    }
    status.value = data as CacheStatus;
    scanNotice.value = data.message || t('cache.scanCommonDone');
    const discovered = Array.isArray(data.discoveredRoots) ? data.discoveredRoots.length : 0;
    store.pushToast(scanNotice.value, discovered > 0 ? 'success' : 'info');
  } catch {
    errorMsg.value = t('cache.errScanCommonReq');
  } finally {
    scanning.value = false;
  }
}

async function scanCustomDirectory(): Promise<void> {
  if (scanning.value || picking.value) return;
  picking.value = true;
  errorMsg.value = '';
  let chosen: string | null = null;
  try {
    chosen = await pickFolderPath();
  } catch {
    store.pushToast(t('cache.errPickFolderOpen'), 'warning');
  } finally {
    picking.value = false;
  }
  if (!chosen) return;

  scanning.value = true;
  scanNotice.value = '';
  try {
    const res = await fetch('/api/portable/cache/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'custom', targetPath: chosen }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      errorMsg.value = data.hint || data.error?.hint || t('cache.errScanCustom');
      store.pushToast(errorMsg.value, 'warning');
      return;
    }
    status.value = data as CacheStatus;
    scanNotice.value = data.message || '';
    store.pushToast(scanNotice.value || t('cache.scanCustomDone'), data.matched ? 'success' : 'info');
  } catch {
    errorMsg.value = t('cache.errScanCustomReq');
  } finally {
    scanning.value = false;
  }
}

async function forgetHistoricalRoot(rootDir: string): Promise<void> {
  try {
    const res = await fetch('/api/portable/cache/forget-root', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rootDir }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      store.pushToast(data.hint || data.error?.hint || t('cache.errForgetRoot'), 'warning');
      return;
    }
    status.value = data as CacheStatus;
    store.pushToast(data.message || t('cache.forgotRootToast'), 'info');
  } catch {
    store.pushToast(t('cache.errForgetRoot'), 'warning');
  }
}

function requestCleanConfirmation(mode: 'expired' | 'entry' | 'root', payload?: CacheEntry | string): void {
  if (cleaning.value || !status.value) return;
  let targets: CacheEntry[] = [];
  let targetPath: string | undefined;
  let rootDir: string | undefined;

  if (mode === 'entry') {
    const entry = payload as CacheEntry | undefined;
    if (entry && isEntryRemovable(entry)) {
      targets = [entry];
      targetPath = entry.path;
    }
  } else if (mode === 'root') {
    rootDir = typeof payload === 'string' ? payload : '';
    targets = removableEntries.value.filter((e) => samePath(e.rootDir, rootDir || ''));
  } else {
    targets = removableEntries.value;
  }

  if (targets.length === 0) {
    store.pushToast(t('cache.nothingCleanable'), 'info');
    return;
  }
  const totalBytes = targets.reduce((sum, item) => sum + (Number.isFinite(item.sizeBytes) ? item.sizeBytes : 0), 0);
  const mayPruneHistoricalRoot = rootGroups.value.some(
    (g) => g.isHistorical && !g.isDefault && g.foreignCount === 0 && targets.some((t) => samePath(t.rootDir, g.path)),
  );
  pendingClean.value = {
    mode,
    targetPath,
    rootDir,
    targets,
    totalBytes,
    mayPruneHistoricalRoot,
  };
}

function cancelCleanConfirmation(): void {
  if (cleaning.value) return;
  pendingClean.value = null;
}

async function confirmCleanCache(): Promise<void> {
  const plan = pendingClean.value;
  if (!plan || cleaning.value) return;
  cleaning.value = true;
  errorMsg.value = '';
  try {
    const res = await fetch('/api/portable/cache/clean', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: plan.mode,
        targetPath: plan.targetPath,
        rootDir: plan.rootDir,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      errorMsg.value = data.hint || data.error?.hint || t('cache.errClean');
      store.pushToast(errorMsg.value, 'warning');
      return;
    }
    status.value = data as CacheStatus;
    pendingClean.value = null;
    const skippedLocked = Array.isArray(data.skippedLocked) ? (data.skippedLocked as string[]) : [];
    const removedEmptyRoots = Array.isArray(data.removedEmptyRoots) ? (data.removedEmptyRoots as string[]) : [];
    if (data.removedCount > 0 || removedEmptyRoots.length > 0) {
      const extras: string[] = [];
      if (removedEmptyRoots.length > 0) extras.push(t('cache.cleanRemovedEmptyRoots', { count: removedEmptyRoots.length }));
      if (skippedLocked.length > 0) extras.push(t('cache.cleanSkippedLocked', { count: skippedLocked.length }));
      const size = formatBytes(data.freedBytes);
      store.pushToast(
        extras.length > 0
          ? t('cache.cleanSuccessWithExtras', { count: data.removedCount, size, extras: extras.join(' · ') })
          : t('cache.cleanSuccess', { count: data.removedCount, size }),
        'success',
      );
    } else if (skippedLocked.length > 0) {
      store.pushToast(t('cache.cleanAllLocked', { count: skippedLocked.length }), 'info');
    } else {
      store.pushToast(t('cache.cleanNoneExpired'), 'info');
    }
  } catch {
    errorMsg.value = t('cache.errCleanReq');
  } finally {
    cleaning.value = false;
  }
}

async function openFolder(targetPath?: string): Promise<void> {
  try {
    const res = await fetch('/api/portable/cache/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(targetPath ? { path: targetPath } : {}),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      store.pushToast(data.hint || data.error?.hint || t('cache.errOpenFolder'), 'warning');
    }
  } catch {
    store.pushToast(t('cache.errOpenFolder'), 'warning');
  }
}

function onConfirmKeyDown(e: KeyboardEvent): void {
  if (!pendingClean.value || e.key !== 'Escape') return;
  e.preventDefault();
  e.stopImmediatePropagation();
  cancelCleanConfirmation();
}

watch(pendingClean, (plan) => {
  if (plan) {
    void nextTick(() => confirmCardRef.value?.focus());
  }
});

onMounted(() => {
  window.addEventListener('keydown', onConfirmKeyDown, true);
  void refreshCache();
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onConfirmKeyDown, true);
});
</script>

<template>
  <div class="storage-page">
    <!-- 1. OVERVIEW METRICS -->
    <div class="storage-overview-grid">
      <div class="panel storage-stat-card">
        <div class="storage-stat-label">{{ t('cache.statTotal') }}</div>
        <div class="storage-stat-val mono">{{ status ? formatBytes(status.totalBytes) : '—' }}</div>
        <div class="storage-stat-sub muted">
          {{
            historicalRootCount > 0
              ? t('cache.statMonitoredWithHist', { count: rootGroups.length, hist: historicalRootCount })
              : t('cache.statMonitoredRoots', { count: rootGroups.length })
          }}
        </div>
      </div>

      <div class="panel storage-stat-card">
        <div class="storage-stat-label">{{ t('cache.statCleanable') }}</div>
        <div class="storage-stat-val mono" :class="{ accent: cleanableCount > 0 }">
          {{ status ? formatBytes(status.cleanableBytes) : '—' }}
        </div>
        <div class="storage-stat-sub muted">
          {{ cleanableCount > 0 ? t('cache.statCleanableItems', { count: cleanableCount }) : t('cache.statCleanableClean') }}
        </div>
      </div>

      <div class="panel storage-stat-card">
        <div class="storage-stat-label">{{ t('cache.statDiskFree') }}</div>
        <div class="storage-stat-val mono" :class="{ warn: lowActiveDisk }">
          {{ status ? formatBytes(status.activeDiskFreeBytes) : '—' }}
        </div>
        <div class="storage-stat-sub muted">
          {{ lowActiveDisk ? t('cache.statDiskLow') : t('cache.statDiskNormal') }}
        </div>
      </div>

      <div class="panel storage-stat-card">
        <div class="storage-stat-label">{{ t('cache.statAutoClean') }}</div>
        <div class="storage-stat-val storage-stat-policy">{{ activePolicyLabel }}</div>
        <div class="storage-stat-sub muted">{{ t('cache.statAutoCleanSub') }}</div>
      </div>
    </div>

    <!-- 2. STORAGE PATH & AUTO-CLEAN POLICY -->
    <div class="panel">
      <div class="p-head">
        <span>{{ t('cache.locationPanelTitle') }}</span>
        <div class="cache-head-actions">
          <button type="button" class="btn xs" :disabled="!status?.cacheRoot" @click="openFolder(status?.cacheRoot)">
            <IconSvg name="folder-open" :size="11" />
            <span>{{ t('cache.openActiveDir') }}</span>
          </button>
        </div>
      </div>

      <div class="p-body cache-panel-body">
        <div class="cache-path-row">
          <div class="cache-path-head">
            <div class="setting-k">{{ t('cache.dirLabel') }}</div>
            <div class="setting-desc">
              {{ t('cache.dirDesc') }}
            </div>
          </div>
          <div class="cache-input-bar">
            <input
              v-model="draftPath"
              type="text"
              class="inp mono cache-path-input"
              :placeholder="t('cache.dirPlaceholder')"
              :aria-label="t('cache.dirInputAria')"
            />
            <button type="button" class="btn sm" :disabled="picking" @click="pickCacheFolder">
              <IconSvg name="folder" :size="12" />
              <span>{{ picking ? t('cache.pickingFolder') : t('cache.browseFolder') }}</span>
            </button>
            <button type="button" class="btn sm primary" :disabled="saving" @click="saveCacheLocation(draftPath)">
              {{ saving ? t('cache.savingPath') : t('cache.savePath') }}
            </button>
            <button
              type="button"
              class="btn sm"
              :disabled="saving || !status?.configuredCacheRoot"
              @click="saveCacheLocation('')"
            >
              {{ t('common.restoreDefault') }}
            </button>
          </div>
        </div>

        <div v-if="status?.pendingRestart" class="cache-banner info">
          {{ t('cache.pendingRestartBanner', { next: status.configuredCacheRoot || status.defaultCacheRoot, current: status.cacheRoot }) }}
        </div>

        <div class="storage-policy-block">
          <div class="storage-policy-head">
            <div>
              <div class="setting-k">{{ t('cache.policyHeading') }}</div>
              <div class="setting-desc">{{ activePolicyDesc }}</div>
            </div>
            <div class="seg" role="group" :aria-label="t('cache.policyHeading')">
              <button
                v-for="opt in policyOptions"
                :key="opt.value"
                type="button"
                :class="{ active: currentPolicy === opt.value }"
                :aria-pressed="currentPolicy === opt.value"
                :disabled="savingPolicy"
                @click="setAutoCleanPolicy(opt.value)"
              >
                {{ opt.label }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 3. HISTORICAL SCAN & DIRECTORY GROUPS -->
    <div class="panel">
      <div class="p-head">
        <span>{{ t('cache.scanPanelTitle') }}</span>
        <div class="cache-head-actions">
          <button type="button" class="btn xs" :disabled="loading" @click="refreshCache">
            <IconSvg name="refresh" :size="11" />
            <span>{{ t('cache.refreshUsage') }}</span>
          </button>
          <button type="button" class="btn xs" :disabled="scanning" @click="scanCommonRoots">
            <IconSvg name="search" :size="11" />
            <span>{{ scanning ? t('cache.scanning') : t('cache.scanCommonBtn') }}</span>
          </button>
          <button type="button" class="btn xs" :disabled="scanning || picking" @click="scanCustomDirectory">
            <IconSvg name="folder" :size="11" />
            <span>{{ t('cache.scanCustomBtn') }}</span>
          </button>
          <button
            type="button"
            class="btn xs primary"
            :disabled="cleaning || cleanableCount === 0"
            @click="requestCleanConfirmation('expired')"
          >
            <IconSvg name="trash" :size="11" />
            <span>{{ cleaning ? t('cache.cleaning') : t('cache.cleanAllBtn', { size: formatBytes(status?.cleanableBytes ?? 0) }) }}</span>
          </button>
        </div>
      </div>

      <div class="p-body cache-panel-body">
        <div v-if="scanNotice" class="cache-banner info">{{ scanNotice }}</div>

        <div v-if="foreignCount > 0" class="cache-banner info">
          {{ t('cache.foreignBanner', { count: foreignCount }) }}
        </div>

        <div v-if="errorMsg" class="cache-banner warn">{{ errorMsg }}</div>

        <div v-if="rootGroups.length > 0" class="cache-root-groups">
          <section
            v-for="group in rootGroups"
            :key="group.path"
            class="cache-root-card"
            :class="{ historical: group.isHistorical, active: group.isActive }"
          >
            <header class="cache-root-head">
              <div class="cache-root-title-col">
                <div class="cache-entry-title">
                  <strong class="mono selectable">{{ group.path }}</strong>
                  <span v-if="group.isActive" class="cache-badge active">{{ t('cache.badgeActive') }}</span>
                  <span v-else-if="group.isConfigured" class="cache-badge configured">{{ t('cache.badgeConfigured') }}</span>
                  <span v-else-if="group.isHistorical" class="cache-badge stale_version">{{ t('cache.badgeHistorical') }}</span>
                  <span v-if="group.isDefault" class="cache-badge default">{{ t('cache.badgeDefault') }}</span>
                  <span v-if="!group.exists" class="cache-badge temp">{{ t('cache.badgeMissing') }}</span>
                </div>
                <div class="cache-entry-meta mono muted">
                  <span>{{ t('cache.metaManaged', { size: formatBytes(group.totalBytes) }) }}</span>
                  <span>{{ t('cache.metaCleanable', { size: formatBytes(group.cleanableBytes), count: group.cleanableCount }) }}</span>
                  <span v-if="group.freeBytes !== null">{{ t('cache.metaDiskFree', { size: formatBytes(group.freeBytes) }) }}</span>
                </div>
              </div>

              <div class="cache-root-actions">
                <button
                  v-if="group.exists"
                  type="button"
                  class="btn xs"
                  @click="openFolder(group.path)"
                >
                  {{ t('cache.openDir') }}
                </button>
                <button
                  v-if="group.cleanableCount > 0"
                  type="button"
                  class="btn xs"
                  :disabled="cleaning"
                  @click="requestCleanConfirmation('root', group.path)"
                >
                  {{ t('cache.cleanRootBtn', { size: formatBytes(group.cleanableBytes) }) }}
                </button>
                <button
                  v-if="group.canForget && group.cleanableCount === 0"
                  type="button"
                  class="btn xs"
                  @click="forgetHistoricalRoot(group.path)"
                >
                  {{ t('cache.forgetRootBtn') }}
                </button>
              </div>
            </header>

            <div v-if="group.entries.length > 0" class="cache-entry-list">
              <div
                v-for="entry in group.entries"
                :key="entry.path"
                class="cache-entry-item"
                :class="{ active: entry.active, foreign: entry.kind === 'foreign' }"
              >
                <div class="cache-entry-main">
                  <div class="cache-entry-title">
                    <strong class="selectable">{{ entryPrimaryTitle(entry) }}</strong>
                    <span
                      v-if="entryPrimaryTitle(entry) !== entry.name"
                      class="mono muted cache-hash-tag selectable"
                    >
                      {{ entry.name }}
                    </span>
                    <span class="cache-badge" :class="entry.locked && !entry.active ? 'locked' : entry.kind">
                      {{ kindLabel(entry) }}
                    </span>
                  </div>
                  <div class="cache-entry-meta mono muted">
                    <span>{{ formatBytes(entry.sizeBytes) }}</span>
                    <span v-if="entry.mtimeMs">{{ formatTime(entry.mtimeMs) }}</span>
                    <span v-if="entrySubNote(entry)" class="cache-sub-note">{{ entrySubNote(entry) }}</span>
                  </div>
                </div>
                <button
                  v-if="isEntryRemovable(entry)"
                  type="button"
                  class="btn xs"
                  :disabled="cleaning"
                  @click="requestCleanConfirmation('entry', entry)"
                >
                  {{ t('cache.cleanEntryBtn') }}
                </button>
                <span v-else-if="entry.active" class="muted cache-status-tag">{{ t('cache.statusInUse') }}</span>
                <span v-else-if="entry.kind === 'foreign'" class="muted cache-status-tag">{{ t('cache.statusProtected') }}</span>
                <span v-else class="muted cache-status-tag">{{ t('cache.statusLocked') }}</span>
              </div>
            </div>
            <div v-else class="muted cache-empty-note">
              {{ group.exists ? t('cache.emptyRootExists') : t('cache.emptyRootMissing') }}
            </div>
          </section>
        </div>

        <div v-else-if="status && !loading" class="muted cache-empty-note">
          {{ t('cache.emptyAll') }}
        </div>
      </div>
    </div>

    <!-- 4. PERSISTENT OFFLINE MODEL DATA (SEPARATE FROM RUNTIME CACHE) -->
    <div v-if="status?.asrCache?.path" class="panel">
      <div class="p-head">
        <span>{{ t('cache.asrPanelTitle') }}</span>
        <button
          type="button"
          class="btn xs"
          :disabled="!status.asrCache.exists"
          @click="openFolder(status.asrCache.path)"
        >
          <IconSvg name="folder-open" :size="11" />
          <span>{{ t('cache.openDir') }}</span>
        </button>
      </div>
      <div class="p-body cache-panel-body">
        <div class="cache-entry-item">
          <div class="cache-entry-main">
            <div class="cache-entry-title">
              <strong>{{ t('cache.asrTitle') }}</strong>
              <span class="cache-badge default">{{ t('cache.asrBadge') }}</span>
            </div>
            <div class="cache-entry-meta mono muted">
              <span class="selectable">{{ status.asrCache.path }}</span>
              <span>{{ status.asrCache.exists ? formatBytes(status.asrCache.sizeBytes) : t('cache.asrNotDownloaded') }}</span>
              <span v-if="status.asrCache.modelCount > 0">{{ t('cache.asrModelDirs', { count: status.asrCache.modelCount }) }}</span>
            </div>
          </div>
          <span class="muted cache-status-tag">{{ t('cache.asrProtected') }}</span>
        </div>
      </div>
    </div>

    <!-- CLEAN CONFIRMATION MODAL -->
    <Teleport to="body">
      <div
        v-if="pendingClean"
        class="export-modal-mask cache-confirm-mask"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cache-clean-confirm-title"
        @click.self="cancelCleanConfirmation"
      >
        <section ref="confirmCardRef" tabindex="-1" class="export-modal-card cache-confirm-card">
          <div class="p-head">
            <span id="cache-clean-confirm-title">{{ t('cache.confirmTitle') }}</span>
            <button type="button" class="btn xs" :disabled="cleaning" @click="cancelCleanConfirmation">{{ t('common.close') }}</button>
          </div>
          <div class="p-body cache-confirm-body">
            <p class="cache-confirm-lead">
              {{ t('cache.confirmLead', { count: pendingClean.targets.length, size: formatBytes(pendingClean.totalBytes) }) }}
            </p>
            <div class="cache-confirm-list">
              <div v-for="item in pendingClean.targets" :key="item.path" class="cache-confirm-row">
                <div class="cache-confirm-item-main">
                  <div class="cache-entry-title">
                    <strong class="selectable">{{ entryPrimaryTitle(item) }}</strong>
                    <span class="cache-badge" :class="item.kind">{{ kindLabel(item) }}</span>
                  </div>
                  <div class="cache-entry-meta mono muted">
                    <span class="selectable">{{ item.path }}</span>
                  </div>
                </div>
                <span class="mono cache-confirm-size">{{ formatBytes(item.sizeBytes) }}</span>
              </div>
            </div>
            <div class="cache-banner info">
              {{
                t('cache.confirmSafetyBase', {
                  lockedPart: lockedCount > 0 ? t('cache.confirmLockedPart', { count: lockedCount }) : '',
                  foreignPart: foreignCount > 0 ? t('cache.confirmForeignPart', { count: foreignCount }) : '',
                })
              }}
              <template v-if="pendingClean.mayPruneHistoricalRoot">
                {{ ' ' + t('cache.confirmPruneHint') }}
              </template>
            </div>
            <div class="cache-confirm-actions">
              <button type="button" class="btn sm" :disabled="cleaning" @click="cancelCleanConfirmation">{{ t('common.cancel') }}</button>
              <button type="button" class="btn sm danger" :disabled="cleaning" @click="confirmCleanCache">
                {{ cleaning ? t('cache.cleaning') : t('cache.confirmDeleteBtn', { size: formatBytes(pendingClean.totalBytes) }) }}
              </button>
            </div>
          </div>
        </section>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.storage-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.storage-overview-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}
@media (max-width: 1120px) {
  .storage-overview-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.storage-stat-card {
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.storage-stat-label {
  font-size: 0.85rem;
  color: var(--muted);
}
.storage-stat-val {
  font-size: 1.25rem;
  font-weight: 700;
  color: var(--text);
}
.storage-stat-val.accent {
  color: var(--accent);
}
.storage-stat-val.warn {
  color: var(--warning);
}
.storage-stat-policy {
  font-size: 1.05rem;
}
.storage-stat-sub {
  font-size: 0.8rem;
  line-height: 1.35;
}
.cache-head-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.cache-panel-body {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.cache-path-row {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.cache-input-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.cache-path-input {
  flex: 1;
  min-width: 240px;
}
.storage-policy-block {
  padding-top: 10px;
  border-top: 1px solid var(--panel-border);
}
.storage-policy-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.cache-banner {
  padding: 8px 10px;
  border-radius: var(--r-ctrl);
  font-size: 0.9rem;
  line-height: 1.45;
}
.cache-banner.info {
  background: color-mix(in srgb, var(--accent) 12%, var(--panel));
  border: 1px solid color-mix(in srgb, var(--accent) 34%, var(--border));
}
.cache-banner.warn {
  background: color-mix(in srgb, var(--warning) 14%, var(--panel));
  border: 1px solid color-mix(in srgb, var(--warning) 40%, var(--border));
}
.cache-root-groups {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.cache-root-card {
  padding: 10px 12px;
  border-radius: var(--r-panel);
  background: color-mix(in srgb, var(--app) 45%, var(--panel));
  border: 1px solid var(--panel-border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.cache-root-card.active {
  border-color: color-mix(in srgb, var(--accent) 44%, var(--panel-border));
}
.cache-root-card.historical {
  border-color: color-mix(in srgb, var(--warning) 36%, var(--panel-border));
}
.cache-root-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.cache-root-title-col {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.cache-root-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.cache-entry-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.cache-entry-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--r-ctrl);
  background: var(--ctrl-bg);
  border: 1px solid var(--border);
}
.cache-entry-item.active {
  border-color: color-mix(in srgb, var(--accent) 48%, var(--border));
}
.cache-entry-item.foreign {
  border-style: dashed;
}
.cache-entry-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.cache-entry-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.cache-hash-tag {
  font-size: 0.8rem;
}
.cache-entry-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 0.82rem;
}
.cache-sub-note {
  font-family: inherit;
}
.cache-status-tag {
  font-size: 0.85rem;
  white-space: nowrap;
}
.cache-empty-note {
  font-size: 0.88rem;
}
.cache-badge {
  padding: 1px 6px;
  border-radius: var(--r-pill);
  font-size: 0.78rem;
  border: 1px solid var(--border);
}
.cache-badge.active,
.cache-badge.configured {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
.cache-badge.stale_version {
  color: var(--warning);
  border-color: color-mix(in srgb, var(--warning) 40%, var(--border));
}
.cache-badge.foreign,
.cache-badge.locked {
  color: var(--text);
  border-color: color-mix(in srgb, var(--accent) 32%, var(--border));
  background: color-mix(in srgb, var(--accent) 8%, transparent);
}
.cache-badge.default,
.cache-badge.incomplete,
.cache-badge.temp {
  color: var(--muted);
}
.cache-confirm-mask {
  background: var(--overlay);
  z-index: var(--z-modal);
}
.cache-confirm-card {
  width: min(580px, 92vw);
  max-height: 82vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.cache-confirm-body {
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow-y: auto;
}
.cache-confirm-lead {
  margin: 0;
  font-size: 0.94rem;
  line-height: 1.5;
}
.cache-confirm-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 240px;
  overflow-y: auto;
}
.cache-confirm-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--r-ctrl);
  background: var(--ctrl-bg);
  border: 1px solid var(--border);
}
.cache-confirm-item-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.cache-confirm-size {
  font-size: 0.86rem;
  white-space: nowrap;
}
.cache-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
