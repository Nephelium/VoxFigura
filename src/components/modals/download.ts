import { SAMPLE_RATE_HZ } from '@vocalcut/core';
import { t } from '@/i18n';

const recentDownloads = new Set<string>();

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
  const channels = Array.from({length:numCh}, (_,i) => buf.getChannelData(i));
  const byteLen = buf.length * numCh * 2;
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
  let off = 44;
  for (let i = 0; i < buf.length; i++) {
    for (const samples of channels) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    off += 2;
    }
  }
  return new Blob([ab], { type: 'audio/wav' });
}

