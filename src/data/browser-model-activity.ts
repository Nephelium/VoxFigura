import { computed, ref } from 'vue';

export const BROWSER_MODEL_ACTIVITY_CHANNEL = 'voxfigura:browser-model-activity';

export type BrowserModelMirrorId = 'domestic' | 'github' | 'auto';

export interface BrowserPreloadItemState {
  bytes: number;
  cached: boolean;
}

export type BrowserModelActivityEvent =
  | {
      type: 'download';
      id: string;
      loadedBytes: number;
      totalBytes: number;
      label?: string;
    }
  | {
      type: 'prepare';
      id: string;
      label?: string;
    }
  | {
      type: 'done';
      id: string;
    }
  | {
      type: 'warmup';
      active: boolean;
    }
  | {
      type: 'mirror';
      mirrorId: 'domestic' | 'github';
      label: string;
    }
  | {
      type: 'preload-plan';
      items: Record<string, BrowserPreloadItemState>;
      ready: boolean;
      error?: string;
    };

export interface BrowserModelTaskState {
  id: string;
  kind: 'download' | 'prepare';
  label: string;
  loadedBytes: number;
  totalBytes: number;
  updatedAt: number;
}

interface ForegroundWaiter {
  id: number;
  actionLabel: string;
  startedAt: number;
  notify: () => void;
}

const MODEL_LABELS: Record<string, string> = {
  'Tract2Vox-Lite': 'Tract2Vox-Lite 24 kHz 神经声码器',
  'IPA2Tract-Lite': 'IPA2Tract-Lite M33 协同构音模型',
  'Text2Prosody-Lite': 'Text2Prosody-Lite v3 多语韵律模型',
  'Vox2Tract-Lite': 'Vox2Tract-Lite M33 声道反演模型',
  'Vox2Align-Lite': 'Vox2Align-Lite v2 严式对齐模型',
  'Vox2Align-Lite v2': 'Vox2Align-Lite v2 严式对齐模型',
  'Vox2Spk-Lite': 'Vox2Spk-Lite v3.1 说话人声纹模型',
  'Tract2Area-Proxy': 'Tract2Area-Proxy 20 维截面积代理',
  DPDFNet: 'DPDFNet 降噪模型',
  SwiftF0: 'SwiftF0 基频提取模型',
  'SenseVoice-Small': 'SenseVoice-Small 语音识别模型',
  'sensevoice-tokens': 'SenseVoice 词表',
  'tract2vox-m33-nsf-params': 'Tract2Vox 声源激励参数',
  'vox2align-m33-vocab': 'Vox2Align 252 严式词表',
  'synthesis-preview-embedding': '默认男声重构声纹',
  'synthesis-female-embedding': '默认女声重构声纹',
  'ipa-recorded-poses': 'IPA 实录构型映射',
  'formants-recorded': 'IPA 实录元音共振峰',
  'formants-transfer-JD2': 'JD2 元音共振峰',
  'formants-transfer-W02': 'W02 元音共振峰',
  'formants-transfer-M01': 'M01 元音共振峰',
  'formants-transfer-JD2-2D': 'JD2-2D 元音共振峰',
  'formants-transfer-W02-2D': 'W02-2D 元音共振峰',
  'canonical-m33-poses-narrow': 'M33 严式窄标构型库',
  'ref-dynamic-m33-bank': 'IPA+ 动态声道原型库',
  'default-ipa-poses': '默认 IPA 构型表',
  'ipa-reference-evidence': 'IPA 参考轨迹库',
  'phonetic-lexicon-mandarin': '普通话语音词表',
  'phonetic-lexicon-english': '英语语音词表',
  'pyodide:numpy': 'Python NumPy 运行时',
  'pyodide:scipy': 'Python SciPy 科学计算包',
  'vtl-wasm': 'VTL 2.4 物理声道引擎',
  'vtl-wasm:pyodide': 'VTL 2.4 浏览器运行时',
  'vtl-wasm:native': 'VTL 2.4 物理声管内核',
};

export function describeBrowserModelAsset(id: string): string {
  if (id.startsWith('session:')) {
    const baseId = id.slice('session:'.length);
    return `初始化 ${MODEL_LABELS[baseId] ?? baseId}`;
  }
  return MODEL_LABELS[id] ?? id;
}

function isStaticWebEnv(): boolean {
  try {
    return typeof __APP_STATIC_WEB__ !== 'undefined' && Boolean(__APP_STATIC_WEB__);
  } catch {
    return false;
  }
}

function isMainThreadUi(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

const activeTaskMap = ref<Record<string, BrowserModelTaskState>>({});
const downloadedSizeMap = ref<Record<string, number>>({});
const warmupActive = ref(false);
const foregroundWaiterList = ref<ForegroundWaiter[]>([]);
const activeMirrorState = ref<{ id: BrowserModelMirrorId; label: string }>({
  id: 'auto',
  label: '双路择优测速中（国内镜像 + GitHub）',
});
const preloadPlan = ref<{
  items: Record<string, BrowserPreloadItemState>;
  ready: boolean;
  error: string;
} | null>(null);
const downloadSpeedBps = ref(0);

const activeSessionLoaded = new Map<string, number>();
let completedSessionBytes = 0;
let speedSampleTs = 0;
let speedSampleBytes = 0;

let nextWaiterId = 0;
let lastToastAt = 0;
let toastSink: ((message: string, kind?: 'info' | 'warning') => void) | null = null;
let mirrorSyncHandler: ((mirrorId: 'domestic' | 'github') => void) | null = null;

function createChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    return new BroadcastChannel(BROWSER_MODEL_ACTIVITY_CHANNEL);
  } catch {
    return null;
  }
}

const sharedChannel = createChannel();

export function onBrowserMirrorSync(fn: ((mirrorId: 'domestic' | 'github') => void) | null): void {
  mirrorSyncHandler = fn;
}

export function applyBrowserModelActivityEvent(event: BrowserModelActivityEvent): void {
  if (event.type === 'warmup') {
    warmupActive.value = event.active;
    return;
  }
  if (event.type === 'mirror') {
    activeMirrorState.value = { id: event.mirrorId, label: event.label };
    mirrorSyncHandler?.(event.mirrorId);
    return;
  }
  if (event.type === 'preload-plan') {
    preloadPlan.value = {
      items: event.items,
      ready: event.ready,
      error: event.error ?? '',
    };
    return;
  }
  if (event.type === 'done') {
    const prevTask = activeTaskMap.value[event.id];
    const trackedLoaded = activeSessionLoaded.get(event.id) ?? 0;
    if (trackedLoaded > 0) {
      completedSessionBytes += trackedLoaded;
      activeSessionLoaded.delete(event.id);
    }
    if (prevTask?.kind === 'download' && prevTask.totalBytes > 0) {
      downloadedSizeMap.value = {
        ...downloadedSizeMap.value,
        [event.id]: Math.max(prevTask.loadedBytes, prevTask.totalBytes),
      };
    }
    if (event.id in activeTaskMap.value) {
      const next = { ...activeTaskMap.value };
      delete next[event.id];
      activeTaskMap.value = next;
    }
    return;
  }
  const label = event.label || describeBrowserModelAsset(event.id);
  const now = Date.now();
  if (event.type === 'download') {
    const loaded = Math.max(0, event.loadedBytes);
    activeSessionLoaded.set(event.id, loaded);
    let sessionBytes = completedSessionBytes;
    for (const val of activeSessionLoaded.values()) sessionBytes += val;
    if (speedSampleTs === 0) {
      speedSampleTs = now;
      speedSampleBytes = sessionBytes;
    } else if (now - speedSampleTs >= 200) {
      const dtSec = (now - speedSampleTs) / 1000;
      const dBytes = sessionBytes - speedSampleBytes;
      if (dBytes > 0 && dtSec > 0) {
        const instBps = dBytes / dtSec;
        downloadSpeedBps.value = downloadSpeedBps.value > 0
          ? downloadSpeedBps.value * 0.62 + instBps * 0.38
          : instBps;
      }
      speedSampleTs = now;
      speedSampleBytes = sessionBytes;
    }
  }
  const nextTask: BrowserModelTaskState =
    event.type === 'download'
      ? {
          id: event.id,
          kind: 'download',
          label,
          loadedBytes: Math.max(0, event.loadedBytes),
          totalBytes: Math.max(0, event.totalBytes),
          updatedAt: now,
        }
      : {
          id: event.id,
          kind: 'prepare',
          label,
          loadedBytes: 0,
          totalBytes: 0,
          updatedAt: now,
        };
  activeTaskMap.value = {
    ...activeTaskMap.value,
    [event.id]: nextTask,
  };
  for (const waiter of foregroundWaiterList.value) {
    waiter.notify();
  }
}

if (sharedChannel) {
  sharedChannel.addEventListener('message', (ev: MessageEvent<BrowserModelActivityEvent>) => {
    const data = ev.data;
    if (!data || typeof data !== 'object' || !('type' in data)) return;
    if (isMainThreadUi()) {
      applyBrowserModelActivityEvent(data);
    } else if (data.type === 'mirror') {
      mirrorSyncHandler?.(data.mirrorId);
    }
  });
}

export function reportBrowserModelActivity(event: BrowserModelActivityEvent): void {
  if (isMainThreadUi()) {
    applyBrowserModelActivityEvent(event);
  }
  try {
    sharedChannel?.postMessage(event);
  } catch {
    // ignore closed/unsupported BroadcastChannel
  }
}

export function setBrowserWarmupActive(active: boolean): void {
  reportBrowserModelActivity({ type: 'warmup', active });
}

export function setBrowserModelToastSink(
  fn: ((message: string, kind?: 'info' | 'warning') => void) | null,
): void {
  toastSink = fn;
}

export const activeBrowserModelTasks = computed<BrowserModelTaskState[]>(() =>
  Object.values(activeTaskMap.value).sort((a, b) => a.updatedAt - b.updatedAt),
);

export const isBrowserModelBusy = computed<boolean>(
  () => warmupActive.value || activeBrowserModelTasks.value.length > 0,
);

function formatMb(bytes: number): string {
  return (bytes / 1048576).toFixed(1);
}

export function formatSpeedLabel(bps: number): string {
  if (!(bps > 0)) return '测速中…';
  if (bps >= 1048576) return `${(bps / 1048576).toFixed(2)} MB/s`;
  if (bps >= 1024) return `${Math.round(bps / 1024)} KB/s`;
  return `${Math.round(bps)} B/s`;
}

export const browserModelPreloadState = computed(() => {
  const plan = preloadPlan.value;
  const tasks = activeTaskMap.value;
  const downloaded = downloadedSizeMap.value;
  const entries = plan ? Object.entries(plan.items) : [];
  const totalBytes = entries.reduce((sum, [, item]) => sum + item.bytes, 0);
  const allInitiallyCached = entries.length > 0 && entries.every(([, item]) => item.cached);

  let loadedBytes = 0;
  for (const [id, item] of entries) {
    if (item.cached || id in downloaded) {
      loadedBytes += item.bytes;
    } else if (tasks[id]?.kind === 'download') {
      loadedBytes += Math.min(item.bytes, tasks[id].loadedBytes);
    }
  }
  if (plan?.ready && totalBytes > 0) loadedBytes = totalBytes;
  const pct = totalBytes > 0 ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100)) : null;
  const remainingBytes = Math.max(0, totalBytes - loadedBytes);
  const bps = downloadSpeedBps.value;
  const etaSec = remainingBytes > 0 && bps > 1024 ? Math.ceil(remainingBytes / bps) : null;

  return {
    planned: Boolean(plan && totalBytes > 0),
    allInitiallyCached,
    ready: Boolean(plan?.ready),
    error: plan?.error ?? '',
    totalBytes,
    loadedBytes,
    pct,
    speedBps: bps,
    speedLabel: plan?.ready ? '已完成' : formatSpeedLabel(bps),
    etaLabel: plan?.ready
      ? '已就绪'
      : etaSec !== null
        ? etaSec >= 60
          ? `约 ${Math.floor(etaSec / 60)} 分 ${etaSec % 60} 秒`
          : `约 ${etaSec} 秒`
        : '计算中…',
    mirrorId: activeMirrorState.value.id,
    mirrorLabel: activeMirrorState.value.label,
  };
});

export const browserModelStatusSummary = computed(() => {
  const tasks = activeBrowserModelTasks.value;
  const downloads = tasks.filter((t) => t.kind === 'download' && t.totalBytes > 0);
  const totalBytes = downloads.reduce((sum, t) => sum + t.totalBytes, 0);
  const loadedBytes = downloads.reduce((sum, t) => sum + Math.min(t.loadedBytes, t.totalBytes), 0);
  const pct = totalBytes > 0 ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100)) : null;

  const currentDownload = downloads[0];
  const currentTask = currentDownload ?? tasks[0];
  const waiters = foregroundWaiterList.value;
  const activeWaiter = waiters.length ? waiters[waiters.length - 1] : null;
  const active = warmupActive.value || tasks.length > 0;
  const speedText = downloadSpeedBps.value > 1024 ? ` · ${formatSpeedLabel(downloadSpeedBps.value)}` : '';

  let title = '正在下载并准备浏览器语音模型';
  let detail = '首次打开网页需缓存并初始化浏览器端语音合成与物理引擎，请稍候…';
  if (currentDownload) {
    title = `正在下载 ${currentDownload.label}`;
    detail =
      totalBytes > 0
        ? `已下载 ${formatMb(loadedBytes)} / ${formatMb(totalBytes)} MiB（${pct ?? 0}%${speedText}） · ${activeMirrorState.value.label}`
        : '正在下载模型资源…';
  } else if (currentTask) {
    title = currentTask.label;
    detail = `正在编译或加载运行时组件${tasks.length > 1 ? `（共 ${tasks.length} 项）` : ''}…`;
  }

  return {
    active,
    foregroundWaiting: Boolean(activeWaiter && (active || Date.now() - activeWaiter.startedAt >= 0)),
    actionLabel: activeWaiter?.actionLabel ?? '',
    title,
    detail,
    pct,
    taskCount: tasks.length,
    speedLabel: formatSpeedLabel(downloadSpeedBps.value),
    mirrorLabel: activeMirrorState.value.label,
  };
});

export function buildForegroundWaitNotice(actionLabel: string): string {
  const summary = browserModelStatusSummary.value;
  if (summary.pct !== null) {
    return `${summary.title}（${summary.pct}%），模型就绪后会自动继续「${actionLabel}」，请稍候…`;
  }
  if (activeBrowserModelTasks.value.length > 0) {
    return `${summary.title}，模型准备完成后会自动继续「${actionLabel}」，请稍候…`;
  }
  return `浏览器语音模型仍在下载与初始化，就绪后会自动继续「${actionLabel}」，请稍候…`;
}

export async function trackForegroundModelAction<T>(
  actionLabel: string,
  work: () => Promise<T>,
  options?: { background?: boolean; force?: boolean },
): Promise<T> {
  if (options?.background || !isMainThreadUi() || (!options?.force && !isStaticWebEnv())) {
    return await work();
  }

  const id = ++nextWaiterId;
  let notified = false;
  let settled = false;

  const notify = () => {
    if (settled || notified) return;
    notified = true;
    const now = Date.now();
    if (toastSink && now - lastToastAt >= 2400) {
      lastToastAt = now;
      toastSink(buildForegroundWaitNotice(actionLabel), 'info');
    }
  };

  const waiter: ForegroundWaiter = {
    id,
    actionLabel,
    startedAt: Date.now(),
    notify,
  };
  foregroundWaiterList.value = [...foregroundWaiterList.value, waiter];

  let timer: number | undefined;
  if (isBrowserModelBusy.value) {
    notify();
  } else {
    timer = window.setTimeout(() => {
      if (!settled && isBrowserModelBusy.value) notify();
    }, 320);
  }

  try {
    return await work();
  } finally {
    settled = true;
    if (timer !== undefined) window.clearTimeout(timer);
    foregroundWaiterList.value = foregroundWaiterList.value.filter((w) => w.id !== id);
  }
}

export function resetBrowserModelActivityForTest(): void {
  activeTaskMap.value = {};
  downloadedSizeMap.value = {};
  warmupActive.value = false;
  foregroundWaiterList.value = [];
  activeMirrorState.value = { id: 'auto', label: '双路择优测速中（国内镜像 + GitHub）' };
  preloadPlan.value = null;
  downloadSpeedBps.value = 0;
  activeSessionLoaded.clear();
  completedSessionBytes = 0;
  speedSampleTs = 0;
  speedSampleBytes = 0;
  lastToastAt = 0;
  toastSink = null;
}
