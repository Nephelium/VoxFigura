import { shallowReactive } from 'vue';
import type { AssetRef } from '@vocalcut/core';
import { STUDIO_AUDIO_ONLY_EXT_RE, resolvePlayableAudioBlob } from '@/data/audio-decode';
import { publicAssetUrl } from '@/utils/asset-url';
import type { VocalSourceKind } from './nle-timeline';
import { t } from '@/i18n';

export interface SessionMedia {
  url: string;
  content?: string;
  audio?: AudioBuffer;
  stillImage?: boolean;
  sourceKind?: VocalSourceKind;
  transferred?: { frames: { u: number; params: number[] }[]; rowsPa: number[][]; sourceKind?: VocalSourceKind };
}
export const sessionMedia = shallowReactive(new Map<string, SessionMedia>());
const releaseListeners = new Set<(url: string) => void>();
/** Reference counts for media imported but not yet committed to the project (see holdSessionMedia). */
const heldMedia = new Map<string, number>();
export function onSessionMediaUrlReleased(listener: (url: string) => void): () => void {
  releaseListeners.add(listener);
  return () => releaseListeners.delete(listener);
}

export function releaseSessionMedia(id: string): void {
  const existing = sessionMedia.get(id);
  if (!existing) return;
  if (existing.url?.startsWith('blob:')) {
    URL.revokeObjectURL(existing.url);
    for (const listener of releaseListeners) listener(existing.url);
  }
  sessionMedia.delete(id);
}

export function pruneSessionMedia(validAssetIds: Iterable<string>): void {
  const keep = new Set(validAssetIds);
  for (const id of [...sessionMedia.keys()]) {
    if (!keep.has(id) && !heldMedia.has(id)) releaseSessionMedia(id);
  }
}

export interface SessionMediaHold {
  /** Protect one more media id from pruning until release(). */
  add(id: string): void;
  /** Drop every protection taken through this hold; safe to call more than once. */
  release(): void;
}

/**
 * Keeps freshly imported media alive across the async gap between importMedia() and the
 * project.replace command that registers its asset, so unrelated commands cannot prune it.
 */
export function holdSessionMedia(ids: Iterable<string> = []): SessionMediaHold {
  const owned: string[] = [];
  let released = false;
  const add = (id: string) => {
    if (released) return;
    owned.push(id);
    heldMedia.set(id, (heldMedia.get(id) ?? 0) + 1);
  };
  for (const id of ids) add(id);
  return {
    add,
    release() {
      if (released) return;
      released = true;
      for (const id of owned) {
        const count = (heldMedia.get(id) ?? 0) - 1;
        if (count > 0) heldMedia.set(id, count);
        else heldMedia.delete(id);
      }
      owned.length = 0;
    },
  };
}
let context: AudioContext | undefined;
export function studioAudioContext() {
  return context ??= new AudioContext({ sampleRate: 48000 });
}
export function mediaUrl(asset?: AssetRef): string | undefined {
  if (!asset) return;
  const linked = sessionMedia.get(asset.id)?.url;
  if (linked) return linked;
  // Built-in media is public, project file paths require explicitly relinking a local file.
  if (/^\/(?:assets|prewarm)\/[\w./%-]+$/.test(asset.path) && !asset.path.includes('..')) return publicAssetUrl(asset.path);
}

export async function importMedia(file: File, renderedAudio?: AudioBuffer, hold?: SessionMediaHold): Promise<AssetRef> {
  const bytes = await file.arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const sha256 = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
  const id = 'media_' + sha256;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  let kind: AssetRef['kind'];
  if (file.type.startsWith('audio/') || STUDIO_AUDIO_ONLY_EXT_RE.test(ext)) kind = 'audio';
  else if (file.type.startsWith('video/') || /^(mp4|webm|mov)$/.test(ext)) kind = 'video';
  else if (file.type.startsWith('image/') && !file.type.includes('svg') || /^(gif|png|jpe?g|webp)$/.test(ext)) kind = 'image';
  else if (/^(txt|jianpu)$/.test(ext)) kind = 'score';
  else throw new Error(t('studio.media.unsupportedFormat'));
  let url = URL.createObjectURL(file);
  const asset: AssetRef = { id, kind, sha256, path: file.name };
  const media: SessionMedia = { url };
  try {
    if (kind === 'score') media.content = await file.text();
    if (kind === 'audio') {
      const existingAudio = renderedAudio ?? sessionMedia.get(id)?.audio;
      if (existingAudio) {
        media.audio = existingAudio;
      } else {
        const resolved = await resolvePlayableAudioBlob(file, { sampleRate: 48000, filename: file.name });
        media.audio = resolved.buffer;
        if (resolved.transcoded) {
          URL.revokeObjectURL(url);
          url = URL.createObjectURL(resolved.playableBlob);
          media.url = url;
        }
      }
      asset.duration_smp = Math.round(media.audio.duration * 48000);
    }
    if (kind === 'video') {
      const probe = document.createElement('video');
      try {
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error(t('studio.media.videoMetaTimeout'))), 12000);
          probe.onloadedmetadata = () => { clearTimeout(timer); resolve(); };
          probe.onerror = () => { clearTimeout(timer); reject(new Error(t('studio.media.videoDecodeFailed'))); };
          probe.preload = 'metadata';
          probe.src = url;
        });
        if (!Number.isFinite(probe.duration) || probe.duration <= 0) throw new Error(t('studio.media.invalidVideoDuration'));
        asset.width_px = probe.videoWidth;
        asset.height_px = probe.videoHeight;
        asset.duration_smp = Math.round(probe.duration * 48000);
      } finally { probe.removeAttribute('src'); probe.load(); }
    }
    if (kind === 'image') {
      const img = new Image();
      img.src = url;
      await img.decode();
      if (ext === 'jpg' || ext === 'jpeg') media.stillImage = true;
      if (ext === 'png' && bytes.byteLength >= 8) {
        const view = new DataView(bytes);
        const isPngSig = view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a;
        if (isPngSig) {
          let animated = false;
          for (let i = 8; i + 12 <= bytes.byteLength;) {
            const chunkLen = view.getUint32(i);
            const type = view.getUint32(i + 4);
            if (type === 0x6163544c) { animated = true; break; } // acTL
            if (type === 0x49444154) break; // IDAT
            const next = i + 12 + chunkLen;
            if (next <= i) break;
            i = next;
          }
          media.stillImage = !animated;
        }
      }
      if (ext === 'webp' && bytes.byteLength >= 12) {
        const view = new DataView(bytes);
        const isRiffWebp = view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57454250;
        if (isRiffWebp) {
          let animated = false;
          for (let i = 12; i + 8 <= bytes.byteLength;) {
            const fourcc = view.getUint32(i);
            const chunkSize = view.getUint32(i + 4, true);
            if (fourcc === 0x414e494d) { animated = true; break; } // ANIM
            if (fourcc === 0x56503858 && i + 9 <= bytes.byteLength) {
              if ((view.getUint8(i + 8) & 0x02) !== 0) { animated = true; break; } // VP8X animation flag
            }
            const padded = chunkSize + (chunkSize & 1);
            const next = i + 8 + padded;
            if (next <= i) break;
            i = next;
          }
          media.stillImage = !animated;
        }
      }
      asset.width_px = img.naturalWidth;
      asset.height_px = img.naturalHeight;
    }
    const previous = sessionMedia.get(id);
    if (previous) URL.revokeObjectURL(url);
    else sessionMedia.set(id, media);
    hold?.add(id);
    return asset;
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}
