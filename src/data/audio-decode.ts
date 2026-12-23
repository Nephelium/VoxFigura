import { SAMPLE_RATE_HZ } from '@vocalcut/core';
import { t } from '@/i18n';
import { publicAssetUrl } from '@/utils/asset-url';

export const AUDIO_FILE_EXTENSIONS = [
  'wav', 'flac', 'mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'webm',
  'aif', 'aiff', 'aifc', 'wma', 'amr', 'wv', 'ape', 'caf', 'au',
  'snd', 'sph', 'nist', 'mka', 'mp2', 'ac3', 'spx',
] as const;

export const STUDIO_AUDIO_ONLY_EXTENSIONS = AUDIO_FILE_EXTENSIONS.filter(
  (ext) => ext !== 'webm',
);

export const AUDIO_FILE_ACCEPT = [
  'audio/*',
  ...AUDIO_FILE_EXTENSIONS.map((ext) => `.${ext}`),
].join(',');

export const AUDIO_FILE_EXT_RE = new RegExp(
  `\\.(?:${AUDIO_FILE_EXTENSIONS.join('|')})$`,
  'i',
);

export const STUDIO_AUDIO_ONLY_EXT_RE = new RegExp(
  `^(?:${STUDIO_AUDIO_ONLY_EXTENSIONS.join('|')})$`,
  'i',
);

export function isAudioFile(file: Pick<File, 'name' | 'type'>): boolean {
  return AUDIO_FILE_EXT_RE.test(file.name) || file.type.startsWith('audio/');
}

export function stripAudioExtension(filename: string): string {
  const trimmed = filename.trim();
  const stripped = trimmed.replace(/\.[^./\\]+$/, '');
  return stripped || 'audio';
}

function isValidAudioRate(rate: number): boolean {
  return Number.isFinite(rate) && rate >= 8000 && rate <= 192000;
}

function parseWavSampleRateBytes(bytes: ArrayBuffer): number | undefined {
  if (bytes.byteLength < 12) return undefined;
  const u8 = new Uint8Array(bytes);
  const view = new DataView(bytes);
  const tag = (off: number) => String.fromCharCode(u8[off], u8[off + 1], u8[off + 2], u8[off + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return undefined;
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (body > bytes.byteLength) break;
    if (id === 'fmt ' && body + 8 <= bytes.byteLength) {
      const rate = view.getUint32(body + 4, true);
      return isValidAudioRate(rate) ? rate : undefined;
    }
    const step = 8 + ((size + 1) & ~1);
    if (step <= 8) break;
    offset += step;
  }
  return undefined;
}

function parseFlacStreamInfoRate(u8: Uint8Array, startOffset: number): number | undefined {
  let offset = startOffset;
  while (offset + 4 <= u8.byteLength) {
    const header = u8[offset];
    const isLast = (header & 0x80) !== 0;
    const blockType = header & 0x7f;
    const blockLen = (u8[offset + 1] << 16) | (u8[offset + 2] << 8) | u8[offset + 3];
    const body = offset + 4;
    if (body + blockLen > u8.byteLength) break;
    if (blockType === 0 && blockLen >= 18) {
      const rate = (u8[body + 10] << 12) | (u8[body + 11] << 4) | (u8[body + 12] >> 4);
      return isValidAudioRate(rate) ? rate : undefined;
    }
    if (isLast || blockLen === 0) break;
    offset = body + blockLen;
  }
  return undefined;
}

function parseIeee80SampleRate(u8: Uint8Array, offset: number): number | undefined {
  if (offset + 10 > u8.byteLength) return undefined;
  const exp = ((u8[offset] & 0x7f) << 8) | u8[offset + 1];
  const hi = (u8[offset + 2] * 0x1000000) + ((u8[offset + 3] << 16) | (u8[offset + 4] << 8) | u8[offset + 5]);
  const lo = (u8[offset + 6] * 0x1000000) + ((u8[offset + 7] << 16) | (u8[offset + 8] << 8) | u8[offset + 9]);
  if (exp === 0 && hi === 0 && lo === 0) return undefined;
  if (exp === 0x7fff) return undefined;
  const f = (hi * Math.pow(2, -31) + lo * Math.pow(2, -63)) * Math.pow(2, exp - 16383);
  const rounded = Math.round(f);
  return isValidAudioRate(rounded) ? rounded : undefined;
}

function parseAiffSampleRateBytes(bytes: ArrayBuffer): number | undefined {
  if (bytes.byteLength < 12) return undefined;
  const u8 = new Uint8Array(bytes);
  const view = new DataView(bytes);
  const tag = (off: number) => String.fromCharCode(u8[off], u8[off + 1], u8[off + 2], u8[off + 3]);
  const formType = tag(8);
  if (tag(0) !== 'FORM' || (formType !== 'AIFF' && formType !== 'AIFC')) return undefined;
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, false);
    const body = offset + 8;
    if (body > bytes.byteLength) break;
    if (id === 'COMM' && body + 18 <= bytes.byteLength) {
      return parseIeee80SampleRate(u8, body + 8);
    }
    const step = 8 + ((size + 1) & ~1);
    if (step <= 8) break;
    offset += step;
  }
  return undefined;
}

function parseOggSampleRateBytes(bytes: ArrayBuffer): number | undefined {
  if (bytes.byteLength < 28) return undefined;
  const u8 = new Uint8Array(bytes);
  const view = new DataView(bytes);
  if (u8[0] !== 0x4f || u8[1] !== 0x67 || u8[2] !== 0x67 || u8[3] !== 0x53) return undefined; // OggS
  const segCount = u8[26];
  const payloadOffset = 27 + segCount;
  if (payloadOffset + 16 > u8.byteLength) return undefined;
  const sig8 = String.fromCharCode(...u8.subarray(payloadOffset, payloadOffset + 8));
  if (sig8 === 'OpusHead') return 48000;
  if (u8[payloadOffset] === 0x01 && String.fromCharCode(...u8.subarray(payloadOffset + 1, payloadOffset + 7)) === 'vorbis') {
    const rate = view.getUint32(payloadOffset + 12, true);
    return isValidAudioRate(rate) ? rate : undefined;
  }
  if (
    u8[payloadOffset] === 0x7f
    && String.fromCharCode(...u8.subarray(payloadOffset + 1, payloadOffset + 5)) === 'FLAC'
    && payloadOffset + 13 < u8.byteLength
    && String.fromCharCode(...u8.subarray(payloadOffset + 9, payloadOffset + 13)) === 'fLaC'
  ) {
    return parseFlacStreamInfoRate(u8, payloadOffset + 13);
  }
  return undefined;
}

/**
 * Inspect container headers (WAV, FLAC, AIFF/AIFC, OGG Vorbis/Opus/FLAC) to detect the
 * native sample rate so `OfflineAudioContext` preserves it when decoding.
 */
export function detectAudioSampleRate(bytes: ArrayBuffer): number | undefined {
  if (bytes.byteLength < 12) return undefined;
  const u8 = new Uint8Array(bytes);
  const head4 = String.fromCharCode(u8[0], u8[1], u8[2], u8[3]);
  if (head4 === 'RIFF') return parseWavSampleRateBytes(bytes);
  if (head4 === 'fLaC') return parseFlacStreamInfoRate(u8, 4);
  if (head4 === 'FORM') return parseAiffSampleRateBytes(bytes);
  if (head4 === 'OggS') return parseOggSampleRateBytes(bytes);
  return undefined;
}

export interface DecodeAudioOptions {
  sampleRate?: number;
  filename?: string;
  maxSec?: number;
  signal?: AbortSignal;
}

export interface ResolvedPlayableAudio {
  buffer: AudioBuffer;
  playableBlob: Blob;
  transcoded: boolean;
}

const transcodedWavCache = new WeakMap<Blob, Promise<File>>();

function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

async function decodeBytesWithWebAudio(
  bytes: ArrayBuffer,
  requestedSampleRate?: number,
): Promise<AudioBuffer> {
  if (typeof OfflineAudioContext === 'undefined') {
    throw new Error(t('audio.decode.failed'));
  }
  const detectedRate = requestedSampleRate ?? detectAudioSampleRate(bytes);
  const primaryRate = detectedRate && isValidAudioRate(detectedRate) ? Math.round(detectedRate) : SAMPLE_RATE_HZ;
  try {
    return await new OfflineAudioContext(1, 1, primaryRate).decodeAudioData(bytes.slice(0));
  } catch (primaryErr) {
    if (primaryRate === SAMPLE_RATE_HZ) throw primaryErr;
    return await new OfflineAudioContext(1, 1, SAMPLE_RATE_HZ).decodeAudioData(bytes.slice(0));
  }
}

export async function transcodeAudioViaEngine(
  blob: Blob,
  options: { filename?: string; maxSec?: number; signal?: AbortSignal } = {},
): Promise<File> {
  options.signal?.throwIfAborted();
  if (__APP_STATIC_WEB__ || typeof fetch !== 'function') {
    throw new Error(t('audio.decode.webUnsupported'));
  }

  let task = transcodedWavCache.get(blob);
  if (!task) {
    const rawName = options.filename || (blob instanceof File ? blob.name : 'audio');
    const params = new URLSearchParams({ filename: rawName });
    if (typeof options.maxSec === 'number' && Number.isFinite(options.maxSec) && options.maxSec > 0) {
      params.set('max_sec', String(Math.min(600, Math.max(0.05, options.maxSec))));
    }
    const url = `${publicAssetUrl('/api/models/audio-decode')}?${params.toString()}`;
    task = (async () => {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: blob,
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { hint?: string; error?: { hint?: string } } | null;
        throw new Error(data?.hint || data?.error?.hint || t('audio.decode.failed'));
      }
      if (!res.headers.get('content-type')?.includes('audio/wav')) {
        throw new Error(t('audio.decode.failed'));
      }
      const wavName = `${stripAudioExtension(rawName)}.wav`;
      return new File([await res.blob()], wavName, { type: 'audio/wav' });
    })().catch((err) => {
      transcodedWavCache.delete(blob);
      throw err;
    });
    transcodedWavCache.set(blob, task);
  }

  return raceAbort(task, options.signal);
}

/**
 * Decode an audio Blob/File to an `AudioBuffer` and return a browser-playable Blob.
 *
 * Fast path: native Web Audio `decodeAudioData` (WAV, FLAC, MP3, OGG, Opus, M4A/AAC, AAC, WebM).
 * Fallback (desktop / local engine): transcode via `/api/models/audio-decode` (soundfile + FFmpeg)
 * so AIFF, ALAC, WMA, AMR, APE, WavPack, CAF, AU, NIST Sphere, etc. load seamlessly everywhere.
 */
export async function resolvePlayableAudioBlob(
  blob: Blob,
  options: DecodeAudioOptions = {},
): Promise<ResolvedPlayableAudio> {
  options.signal?.throwIfAborted();
  const cachedWav = transcodedWavCache.get(blob);
  if (cachedWav) {
    const wavFile = await raceAbort(cachedWav, options.signal);
    const wavBytes = await raceAbort(wavFile.arrayBuffer(), options.signal);
    const buffer = await raceAbort(decodeBytesWithWebAudio(wavBytes, options.sampleRate), options.signal);
    return { buffer, playableBlob: wavFile, transcoded: true };
  }

  const bytes = await raceAbort(blob.arrayBuffer(), options.signal);
  try {
    const buffer = await raceAbort(decodeBytesWithWebAudio(bytes, options.sampleRate), options.signal);
    return { buffer, playableBlob: blob, transcoded: false };
  } catch (nativeErr) {
    if (options.signal?.aborted) throw nativeErr;
    if (__APP_STATIC_WEB__) {
      throw new Error(t('audio.decode.webUnsupported'));
    }
    const wavFile = await transcodeAudioViaEngine(blob, {
      filename: options.filename ?? (blob instanceof File ? blob.name : undefined),
      maxSec: options.maxSec,
      signal: options.signal,
    });
    const wavBytes = await raceAbort(wavFile.arrayBuffer(), options.signal);
    const buffer = await raceAbort(decodeBytesWithWebAudio(wavBytes, options.sampleRate), options.signal);
    return { buffer, playableBlob: wavFile, transcoded: true };
  }
}

/**
 * Decode any supported audio Blob/File into an `AudioBuffer`.
 */
export async function decodeAudioBlob(
  blob: Blob,
  options: DecodeAudioOptions = {},
): Promise<AudioBuffer> {
  const { buffer } = await resolvePlayableAudioBlob(blob, options);
  return buffer;
}

/**
 * Ensure a File is playable by HTMLAudioElement / Web Audio; returns the original File
 * unchanged when the browser natively decodes it, or a transcoded WAV File on desktop fallback.
 */
export async function ensureBrowserPlayableFile(
  file: File,
  options: Omit<DecodeAudioOptions, 'filename'> = {},
): Promise<File> {
  const { playableBlob, transcoded } = await resolvePlayableAudioBlob(file, {
    ...options,
    filename: file.name,
  });
  if (!transcoded) return file;
  return playableBlob instanceof File
    ? playableBlob
    : new File([playableBlob], `${stripAudioExtension(file.name)}.wav`, { type: 'audio/wav' });
}
