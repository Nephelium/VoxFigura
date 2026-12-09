import { ref } from 'vue';

export type ResumeWorkspaceId = 'home' | 'explore' | 'research' | 'studio';

const RESUME_WORKSPACES = new Set<ResumeWorkspaceId>(['home', 'explore', 'research', 'studio']);

export const CHUNK_RELOAD_TS_KEY = 'voxfigura.chunk-reload-ts.v1';
export const CHUNK_RESUME_WORKSPACE_KEY = 'voxfigura.chunk-resume-workspace.v1';
export const CHUNK_RELOAD_COOLDOWN_MS = 30_000;
const STALE_NOTIFY_COOLDOWN_MS = 15_000;

const CHUNK_ERROR_PATTERNS: readonly RegExp[] = [
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /error loading dynamically imported module/i,
  /Unable to preload CSS for/i,
  /ChunkLoadError/i,
  /Loading (?:CSS )?chunk\b/i,
  /Expected a JavaScript-or-Wasm module script/i,
  /Strict MIME type checking is enforced/i,
];

export const staleChunkDetected = ref(false);

let autoReloadAllowanceCheck: () => boolean = () => true;

export function setChunkAutoReloadAllowance(check: () => boolean): void {
  autoReloadAllowanceCheck = check;
}

export function isChunkAutoReloadAllowed(): boolean {
  try {
    return autoReloadAllowanceCheck();
  } catch {
    return false;
  }
}

function readErrorText(err: unknown): string {
  if (!err) return '';
  if (typeof err === 'string') return err;
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  if (typeof err === 'object') {
    const record = err as Record<string, unknown>;
    const parts = [record.name, record.message, record.reason, record.payload]
      .map((item) => (typeof item === 'string' ? item : item instanceof Error ? `${item.name}: ${item.message}` : ''))
      .filter(Boolean);
    if (parts.length > 0) return parts.join(' ');
  }
  return String(err);
}

export function isChunkLoadError(err: unknown): boolean {
  const text = readErrorText(err);
  if (!text) return false;
  return CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(text));
}

function safeSessionStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export function canAutoReloadForStaleChunk(now = Date.now(), storage: Storage | null = safeSessionStorage()): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(CHUNK_RELOAD_TS_KEY);
    if (!raw) return true;
    const prev = Number(raw);
    if (!Number.isFinite(prev)) return true;
    const elapsed = now - prev;
    return elapsed < 0 || elapsed >= CHUNK_RELOAD_COOLDOWN_MS;
  } catch {
    return false;
  }
}

export function saveChunkResumeWorkspace(
  workspace?: string | null,
  storage: Storage | null = safeSessionStorage(),
): void {
  if (!storage || !workspace || !RESUME_WORKSPACES.has(workspace as ResumeWorkspaceId)) return;
  try {
    storage.setItem(CHUNK_RESUME_WORKSPACE_KEY, workspace);
  } catch {
    // Ignore storage quota / privacy mode restrictions
  }
}

export function consumeChunkResumeWorkspace(storage: Storage | null = safeSessionStorage()): ResumeWorkspaceId | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(CHUNK_RESUME_WORKSPACE_KEY);
    if (!raw) return null;
    storage.removeItem(CHUNK_RESUME_WORKSPACE_KEY);
    return RESUME_WORKSPACES.has(raw as ResumeWorkspaceId) ? (raw as ResumeWorkspaceId) : null;
  } catch {
    return null;
  }
}

export function reloadForLatestAppVersion(options: {
  resumeWorkspace?: string | null;
  markAutoReload?: boolean;
  reload?: () => void;
  now?: number;
  storage?: Storage | null;
} = {}): boolean {
  const storage = options.storage !== undefined ? options.storage : safeSessionStorage();
  const now = options.now ?? Date.now();
  if (options.markAutoReload) {
    if (!canAutoReloadForStaleChunk(now, storage)) return false;
    try {
      storage?.setItem(CHUNK_RELOAD_TS_KEY, String(now));
    } catch {
      return false;
    }
  }
  if (options.resumeWorkspace) {
    saveChunkResumeWorkspace(options.resumeWorkspace, storage);
  }
  const triggerReload = options.reload ?? (() => {
    if (typeof window !== 'undefined' && window.location) {
      window.location.reload();
    }
  });
  triggerReload();
  return true;
}

export function installVitePreloadErrorGuard(options: {
  onStaleChunk?: (payload: unknown) => void;
  now?: () => number;
} = {}): () => void {
  if (typeof window === 'undefined') return () => {};
  let lastNotifiedAt = -Infinity;
  const nowFn = options.now ?? (() => Date.now());

  const handlePreloadError = (event: Event): void => {
    const payload = (event as Event & { payload?: unknown }).payload;
    staleChunkDetected.value = true;
    const now = nowFn();
    if (now - lastNotifiedAt >= STALE_NOTIFY_COOLDOWN_MS) {
      lastNotifiedAt = now;
      options.onStaleChunk?.(payload);
    }
  };

  window.addEventListener('vite:preloadError', handlePreloadError);
  return () => {
    window.removeEventListener('vite:preloadError', handlePreloadError);
  };
}
