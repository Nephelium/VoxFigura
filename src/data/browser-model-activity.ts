import { computed, ref } from 'vue';

export const BROWSER_MODEL_ACTIVITY_CHANNEL = 'voxfigura:browser-model-activity';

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
  'Tract2Vox-Lite': 'Tract2Vox-Lite 神经声码器',
  'IPA2Tract-Lite': 'IPA2Tract-Lite 协同构音模型',
  'Text2Prosody-Lite': 'Text2Prosody-Lite 韵律模型',
  'Vox2Tract-Lite': 'Vox2Tract-Lite 声道反演模型',
  'Vox2Align-Lite': 'Vox2Align-Lite 音素对齐模型',
  'Vox2Align-Lite v2': 'Vox2Align-Lite v2 严式对齐模型',
  'Vox2Spk-Lite': 'Vox2Spk-Lite 说话人声纹模型',
  'Tract2Area-Proxy': 'Tract2Area-Proxy 截面积代理',
  DPDFNet: 'DPDFNet 降噪模型',
  SwiftF0: 'SwiftF0 基频提取模型',
  'SenseVoice-Small': 'SenseVoice-Small 语音识别模型',
  'sensevoice-tokens': 'SenseVoice 词表',
  'tract2vox-noise': 'Tract2Vox 噪声激励表',
  'synthesis-preview-embedding': '默认讲解音色声纹',
  'canonical-ipa-poses-narrow': '严式窄标构型库',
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
const warmupActive = ref(false);
const foregroundWaiterList = ref<ForegroundWaiter[]>([]);

let nextWaiterId = 0;
let lastToastAt = 0;
let toastSink: ((message: string, kind?: 'info' | 'warning') => void) | null = null;

function createChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    return new BroadcastChannel(BROWSER_MODEL_ACTIVITY_CHANNEL);
  } catch {
    return null;
  }
}

const sharedChannel = createChannel();

export function applyBrowserModelActivityEvent(event: BrowserModelActivityEvent): void {
  if (event.type === 'warmup') {
    warmupActive.value = event.active;
    return;
  }
  if (event.type === 'done') {
    if (event.id in activeTaskMap.value) {
      const next = { ...activeTaskMap.value };
      delete next[event.id];
      activeTaskMap.value = next;
    }
    return;
  }
  const label = event.label || describeBrowserModelAsset(event.id);
  const nextTask: BrowserModelTaskState =
    event.type === 'download'
      ? {
          id: event.id,
          kind: 'download',
          label,
          loadedBytes: Math.max(0, event.loadedBytes),
          totalBytes: Math.max(0, event.totalBytes),
          updatedAt: Date.now(),
        }
      : {
          id: event.id,
          kind: 'prepare',
          label,
          loadedBytes: 0,
          totalBytes: 0,
          updatedAt: Date.now(),
        };
  activeTaskMap.value = {
    ...activeTaskMap.value,
    [event.id]: nextTask,
  };
  for (const waiter of foregroundWaiterList.value) {
    waiter.notify();
  }
}

if (isMainThreadUi() && sharedChannel) {
  sharedChannel.addEventListener('message', (ev: MessageEvent<BrowserModelActivityEvent>) => {
    if (ev.data && typeof ev.data === 'object' && 'type' in ev.data) {
      applyBrowserModelActivityEvent(ev.data);
    }
  });
}

export function reportBrowserModelActivity(event: BrowserModelActivityEvent): void {
  if (isMainThreadUi()) {
    applyBrowserModelActivityEvent(event);
  } else {
    try {
      sharedChannel?.postMessage(event);
    } catch {
      // ignore closed/unsupported BroadcastChannel
    }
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

  let title = '正在下载并准备浏览器语音模型';
  let detail = '首次打开网页需缓存并初始化浏览器端语音合成与物理引擎，请稍候…';
  if (currentDownload) {
    title = `正在下载 ${currentDownload.label}`;
    detail =
      totalBytes > 0
        ? `已下载 ${formatMb(loadedBytes)} / ${formatMb(totalBytes)} MiB（${pct ?? 0}%）${
            tasks.length > 1 ? ` · 共 ${tasks.length} 项准备中` : ''
          }`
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
  warmupActive.value = false;
  foregroundWaiterList.value = [];
  lastToastAt = 0;
  toastSink = null;
}
