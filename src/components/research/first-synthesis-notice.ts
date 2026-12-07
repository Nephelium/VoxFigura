export const FIRST_USER_SYNTHESIS_NOTICE_STORAGE_KEY = 'vc.research.first-user-synthesis-notice.v1';

export interface SimpleKeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface FirstUserSynthesisNoticeTracker {
  hasSeen(): boolean;
  isPendingForCurrentClip(): boolean;
  markUserCompiled(): void;
  clearPending(): void;
  consumeOnSynthesis(options?: { suppressed?: boolean }): boolean;
}

function getDefaultStorage(): SimpleKeyValueStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readPersistedSeen(storage: SimpleKeyValueStorage | null, storageKey: string): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(storageKey) === '1';
  } catch {
    return false;
  }
}

function persistSeen(storage: SimpleKeyValueStorage | null, storageKey: string): void {
  if (!storage) return;
  try {
    storage.setItem(storageKey, '1');
  } catch {
    // Ignore storage quota or private browsing errors; in-memory flag still prevents repeats.
  }
}

/**
 * Tracks the one-time notice shown on the Speech Synthesis page the first time a user
 * compiles their own text input into the timeline and synthesizes speech from it.
 */
export function createFirstUserSynthesisNoticeTracker(
  storage: SimpleKeyValueStorage | null = getDefaultStorage(),
  storageKey = FIRST_USER_SYNTHESIS_NOTICE_STORAGE_KEY,
): FirstUserSynthesisNoticeTracker {
  let seen = readPersistedSeen(storage, storageKey);
  let pendingForCurrentClip = false;

  return {
    hasSeen(): boolean {
      if (!seen && readPersistedSeen(storage, storageKey)) {
        seen = true;
      }
      return seen;
    },

    isPendingForCurrentClip(): boolean {
      return pendingForCurrentClip;
    },

    markUserCompiled(): void {
      if (!this.hasSeen()) {
        pendingForCurrentClip = true;
      }
    },

    clearPending(): void {
      pendingForCurrentClip = false;
    },

    consumeOnSynthesis(options?: { suppressed?: boolean }): boolean {
      if (!pendingForCurrentClip || this.hasSeen()) {
        return false;
      }
      if (options?.suppressed) {
        return false;
      }
      seen = true;
      pendingForCurrentClip = false;
      persistSeen(storage, storageKey);
      return true;
    },
  };
}
