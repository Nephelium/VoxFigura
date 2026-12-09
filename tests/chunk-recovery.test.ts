import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CHUNK_RELOAD_COOLDOWN_MS,
  canAutoReloadForStaleChunk,
  consumeChunkResumeWorkspace,
  installVitePreloadErrorGuard,
  isChunkLoadError,
  reloadForLatestAppVersion,
  saveChunkResumeWorkspace,
  staleChunkDetected,
} from '../src/utils/chunk-recovery';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('stale async chunk recovery', () => {
  afterEach(() => {
    staleChunkDetected.value = false;
    vi.unstubAllGlobals();
  });

  it('identifies browser and Vite dynamic chunk load failures without catching unrelated errors', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /assets/ExploreLabView-abc.js'))).toBe(true);
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('error loading dynamically imported module'))).toBe(true);
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/ExploreLabView.css'))).toBe(true);
    expect(isChunkLoadError(new Error('Expected a JavaScript-or-Wasm module script but the server responded with a MIME type of "text/html".'))).toBe(true);
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });

  it('guards automatic reload with a cooldown while preserving one-shot workspace resume', () => {
    const storage = createMemoryStorage();
    const reload = vi.fn();

    expect(canAutoReloadForStaleChunk(10_000, storage)).toBe(true);
    expect(
      reloadForLatestAppVersion({
        resumeWorkspace: 'explore',
        markAutoReload: true,
        reload,
        now: 10_000,
        storage,
      }),
    ).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(consumeChunkResumeWorkspace(storage)).toBe('explore');
    expect(consumeChunkResumeWorkspace(storage)).toBeNull();

    // Cooldown prevents infinite auto-reload loops
    expect(canAutoReloadForStaleChunk(10_000 + CHUNK_RELOAD_COOLDOWN_MS - 1, storage)).toBe(false);
    expect(
      reloadForLatestAppVersion({
        resumeWorkspace: 'explore',
        markAutoReload: true,
        reload,
        now: 10_000 + 5_000,
        storage,
      }),
    ).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);

    // Explicit manual reload still works during cooldown and stores target workspace
    expect(
      reloadForLatestAppVersion({
        resumeWorkspace: 'explore',
        markAutoReload: false,
        reload,
        now: 10_000 + 5_000,
        storage,
      }),
    ).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
    expect(consumeChunkResumeWorkspace(storage)).toBe('explore');

    // Auto-reload becomes available again once cooldown expires
    expect(canAutoReloadForStaleChunk(10_000 + CHUNK_RELOAD_COOLDOWN_MS, storage)).toBe(true);
  });

  it('ignores invalid workspace names in session storage', () => {
    const storage = createMemoryStorage();
    saveChunkResumeWorkspace('invalid-workspace', storage);
    expect(consumeChunkResumeWorkspace(storage)).toBeNull();
  });

  it('tracks vite:preloadError, throttles duplicate notices, and leaves default behavior intact', () => {
    const listeners = new Map<string, Set<(event: Event) => void>>();
    vi.stubGlobal('window', {
      addEventListener(type: string, cb: (event: Event) => void) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(cb);
      },
      removeEventListener(type: string, cb: (event: Event) => void) {
        listeners.get(type)?.delete(cb);
      },
    });

    let now = 1_000;
    const onStaleChunk = vi.fn();
    const dispose = installVitePreloadErrorGuard({ onStaleChunk, now: () => now });

    const fire = (payload: unknown) => {
      const state = {
        defaultPrevented: false,
        payload,
        preventDefault() {
          state.defaultPrevented = true;
        },
      };
      const ev = state as unknown as Event;
      for (const cb of listeners.get('vite:preloadError') ?? []) cb(ev);
      return state;
    };

    const first = fire(new Error('Failed to fetch dynamically imported module'));
    expect(staleChunkDetected.value).toBe(true);
    expect(first.defaultPrevented).toBe(false);
    expect(onStaleChunk).toHaveBeenCalledTimes(1);

    // Burst within 15s is deduplicated
    now += 2_000;
    fire(new Error('Failed to fetch dynamically imported module'));
    expect(onStaleChunk).toHaveBeenCalledTimes(1);

    // Fires again after throttle window
    now += 16_000;
    fire(new Error('Failed to fetch dynamically imported module'));
    expect(onStaleChunk).toHaveBeenCalledTimes(2);

    dispose();
    now += 20_000;
    fire(new Error('Failed to fetch dynamically imported module'));
    expect(onStaleChunk).toHaveBeenCalledTimes(2);
  });
});
