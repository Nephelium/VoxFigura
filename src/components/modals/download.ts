import { SAMPLE_RATE_HZ } from '@vocalcut/core';
import { t } from '@/i18n';

const recentDownloads = new Set<string>();
const IS_LITTLE_ENDIAN = new Uint16Array(new Uint8Array([1, 0]).buffer)[0] === 1;

let cachedDownloadsDir = '';
let downloadsDirPromise: Promise<string> | null = null;

function isStaticWebBuild(): boolean {
  return typeof __APP_STATIC_WEB__ !== 'undefined' && Boolean(__APP_STATIC_WEB__);
}

/** Return the last resolved local Downloads directory (empty string on static web or if unavailable). */
export function getCachedDownloadDirectory(): string {
  return cachedDownloadsDir;
}

/** Fetch and cache the OS default Downloads directory from the local proxy once per session. */
export function preloadDownloadDirectory(): Promise<string> {
  if (cachedDownloadsDir) return Promise.resolve(cachedDownloadsDir);
  if (isStaticWebBuild() || typeof fetch !== 'function') return Promise.resolve('');
  if (!downloadsDirPromise) {
    downloadsDirPromise = (async () => {
      try {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
        const timer = controller && typeof window !== 'undefined'
          ? window.setTimeout(() => controller.abort(), 2000)
          : undefined;
        try {
          const resp = await fetch('/api/system/downloads-dir', {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal: controller?.signal,
          });
          if (!resp.ok) return '';
          const data = await resp.json().catch(() => null) as { ok?: boolean; downloadsDir?: unknown } | null;
          const dir = typeof data?.downloadsDir === 'string' ? data.downloadsDir.trim() : '';
          if (dir) cachedDownloadsDir = dir;
          return cachedDownloadsDir;
        } finally {
          if (timer !== undefined) window.clearTimeout(timer);
        }
      } catch {
        return '';
      } finally {
        if (!cachedDownloadsDir) downloadsDirPromise = null;
      }
    })();
  }
  return downloadsDirPromise;
}

/** Reset cached downloads directory state (for unit tests). */
export function resetDownloadDirectoryCache(): void {
  cachedDownloadsDir = '';
  downloadsDirPromise = null;
}

export function requestDownload(key: string, label: string): boolean {
  if (recentDownloads.has(key)) return false;
  recentDownloads.add(key);
  window.setTimeout(() => recentDownloads.delete(key), 2200);
  window.dispatchEvent(new CustomEvent('vocalcut:download-requested', { detail: label }));
  return true;
}

export function handleDownloadLink(event: MouseEvent): void {
  const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[download]');
  if (link && !event.defaultPrevented && !requestDownload(link.href, link.download || t('app.downloadDefaultFile'))) event.preventDefault();
}

export function triggerUrlDownload(url: string, filename: string): void {
  if (!requestDownload(filename, filename)) return;
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  try {
    triggerUrlDownload(url, filename);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}

export function encodeWavFromAudioBuffer(buf: AudioBuffer): Blob {
  const numCh = buf.numberOfChannels;
  const sr = buf.sampleRate || SAMPLE_RATE_HZ;
  const channels = Array.from({ length: numCh }, (_, i) => buf.getChannelData(i));
  const frames = buf.length;
  const byteLen = frames * numCh * 2;
  const ab = new ArrayBuffer(44 + byteLen);
  const view = new DataView(ab);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + byteLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * numCh * 2, true);
  view.setUint16(32, numCh * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, byteLen, true);
  if (IS_LITTLE_ENDIAN) {
    const pcm = new Int16Array(ab, 44, frames * numCh);
    if (numCh === 1) {
      const ch0 = channels[0];
      for (let i = 0; i < frames; i++) {
        const s = ch0[i];
        pcm[i] = s <= -1 ? -32768 : s >= 1 ? 32767 : (s < 0 ? s * 32768 : s * 32767) | 0;
      }
    } else if (numCh === 2) {
      const ch0 = channels[0];
      const ch1 = channels[1];
      for (let i = 0, o = 0; i < frames; i++, o += 2) {
        const s0 = ch0[i];
        const s1 = ch1[i];
        pcm[o] = s0 <= -1 ? -32768 : s0 >= 1 ? 32767 : (s0 < 0 ? s0 * 32768 : s0 * 32767) | 0;
        pcm[o + 1] = s1 <= -1 ? -32768 : s1 >= 1 ? 32767 : (s1 < 0 ? s1 * 32768 : s1 * 32767) | 0;
      }
    } else {
      let o = 0;
      for (let i = 0; i < frames; i++) {
        for (let ch = 0; ch < numCh; ch++) {
          const s = channels[ch][i];
          pcm[o++] = s <= -1 ? -32768 : s >= 1 ? 32767 : (s < 0 ? s * 32768 : s * 32767) | 0;
        }
      }
    }
  } else {
    let off = 44;
    for (let i = 0; i < frames; i++) {
      for (const samples of channels) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        off += 2;
      }
    }
  }
  return new Blob([ab], { type: 'audio/wav' });
}

