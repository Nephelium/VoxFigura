import { SAMPLE_RATE_HZ } from '@vocalcut/core';
import { t } from '@/i18n';

export interface AudioStem {
  name: string;
  audio: AudioBuffer;
}

export type AudioFormat = 'wav' | 'mp3';

export interface MixInput {
  audio: AudioBuffer;
  gain: number;
  startSmp?: number;
  /** Caller grants exclusive ownership of a 48 kHz AudioBuffer so single-track mixing can mutate it in place. */
  mutable?: boolean;
}

export interface PreparedArrangementStem {
  name: string;
  /** 0 (silent), 1 (mono), or 2 (stereo) channel arrays at SAMPLE_RATE_HZ. */
  channels: readonly Float32Array[];
  startSmp: number;
  gain: number;
  endSmp: number;
}

export interface WavChunkedResult {
  chunks: Uint8Array[];
  byteLength: number;
}

export interface StoreZipEntry {
  name: string;
  chunks: readonly Uint8Array[];
  byteLength: number;
}

const WAV_CHUNK_FRAMES = 262_144;
const MAX_UINT32 = 0xffffffff;
const IS_LITTLE_ENDIAN = new Uint16Array(new Uint8Array([1, 0]).buffer)[0] === 1;
const UTF8_ENCODER = new TextEncoder();

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Update(crc: number, bytes: Uint8Array): number {
  let c = crc;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return c;
}

export function isMemoryAllocationError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = 'name' in error && typeof error.name === 'string' ? error.name : '';
  const msg = 'message' in error && typeof error.message === 'string' ? error.message : '';
  if (name === 'AbortError') return false;
  if (error instanceof RangeError) {
    return /alloc|memory|length|size|buffer|limit|4 gib/i.test(msg) || msg === '';
  }
  if (name === 'QuotaExceededError') return true;
  if (name === 'NotSupportedError' && /buffer|memory|length|frame|sample|context|alloc/i.test(msg)) return true;
  return /out of memory|array buffer allocation|allocation failed|memory.*limit|cannot allocate/i.test(msg);
}

export function channelsPeak(channels: readonly Float32Array[]): number {
  let peak = 0;
  for (const data of channels) {
    for (let i = 0; i < data.length; i++) {
      const v = Math.abs(data[i]);
      if (v > peak) peak = v;
    }
  }
  return peak;
}

function bufferPeak(audio: AudioBuffer): number {
  let peak = 0;
  for (let ch = 0; ch < audio.numberOfChannels; ch++) {
    const data = audio.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const v = Math.abs(data[i]);
      if (v > peak) peak = v;
    }
  }
  return peak;
}

async function alignBufferToSampleRate(audio: AudioBuffer, targetRate: number): Promise<AudioBuffer> {
  if (audio.sampleRate === targetRate && audio.numberOfChannels <= 2) return audio;
  const targetCh = Math.max(1, Math.min(2, audio.numberOfChannels));
  const targetLen = Math.max(1, Math.ceil((audio.length / Math.max(1, audio.sampleRate)) * targetRate));
  const context = new OfflineAudioContext(targetCh, targetLen, targetRate);
  const src = context.createBufferSource();
  src.buffer = audio;
  src.connect(context.destination);
  src.start(0);
  return context.startRendering();
}

function accumulateChannelsInto(
  dstLeft: Float32Array,
  dstRight: Float32Array,
  channels: readonly Float32Array[],
  gain: number,
  startSmp: number,
): void {
  if (!channels.length || gain === 0) return;
  const srcLen = channels[0].length;
  if (!srcLen) return;
  const offset = Math.round(startSmp);
  const srcStart = offset < 0 ? -offset : 0;
  const srcEnd = Math.min(srcLen, dstLeft.length - offset);
  if (srcStart >= srcEnd) return;

  if (channels.length === 1) {
    const src = channels[0];
    for (let i = srcStart; i < srcEnd; i++) {
      const v = src[i] * gain;
      const d = i + offset;
      dstLeft[d] += v;
      dstRight[d] += v;
    }
    return;
  }

  const srcL = channels[0];
  const srcR = channels[1];
  for (let i = srcStart; i < srcEnd; i++) {
    const d = i + offset;
    dstLeft[d] += srcL[i] * gain;
    dstRight[d] += srcR[i] * gain;
  }
}

function createStereoAudioBuffer(left: Float32Array, right: Float32Array): AudioBuffer {
  const len = Math.max(1, left.length);
  const buf = new AudioBuffer({ numberOfChannels: 2, length: len, sampleRate: SAMPLE_RATE_HZ });
  if (left.length) {
    buf.getChannelData(0).set(left);
    buf.getChannelData(1).set(right);
  }
  return buf;
}

/**
 * Fixed-memory stereo Float32 accumulator for streaming multi-track offline mixdown.
 * Memory footprint stays O(1) in track count: one stereo buffer of the song duration.
 */
export class StereoMixAccumulator {
  left: Float32Array;
  right: Float32Array;
  length: number;

  constructor(initialLength: number) {
    const len = Math.max(0, Math.ceil(initialLength));
    this.left = new Float32Array(len);
    this.right = new Float32Array(len);
    this.length = len;
  }

  ensureLength(minLength: number): void {
    const target = Math.ceil(minLength);
    if (target <= this.length) return;
    const nextLeft = new Float32Array(target);
    nextLeft.set(this.left);
    this.left = nextLeft;
    const nextRight = new Float32Array(target);
    nextRight.set(this.right);
    this.right = nextRight;
    this.length = target;
  }

  addChannels(channels: readonly Float32Array[], gain = 1, startSmp = 0): void {
    if (!channels.length || gain === 0) return;
    const srcLen = channels[0].length;
    if (!srcLen) return;
    const offset = Math.round(startSmp);
    const needed = offset + srcLen;
    if (needed <= 0) return;
    if (needed > this.length) this.ensureLength(needed);
    accumulateChannelsInto(this.left, this.right, channels, gain, offset);
  }

  addPreparedStem(stem: PreparedArrangementStem): void {
    this.addChannels(stem.channels, stem.gain, stem.startSmp);
  }

  async addBuffer(audio: AudioBuffer, gain = 1, startSmp = 0): Promise<void> {
    if (gain === 0 || !audio.length) return;
    const aligned = await alignBufferToSampleRate(audio, SAMPLE_RATE_HZ);
    const channels = aligned.numberOfChannels === 1
      ? [aligned.getChannelData(0)]
      : [aligned.getChannelData(0), aligned.getChannelData(1)];
    this.addChannels(channels, gain, startSmp);
  }

  peak(): number {
    return channelsPeak([this.left, this.right]);
  }

  scaleInPlace(scale: number): void {
    if (scale === 1) return;
    const left = this.left;
    const right = this.right;
    for (let i = 0; i < this.length; i++) {
      left[i] *= scale;
      right[i] *= scale;
    }
  }

  toAudioBuffer(): AudioBuffer {
    return createStereoAudioBuffer(this.left, this.right);
  }

  release(): void {
    this.left = new Float32Array(0);
    this.right = new Float32Array(0);
    this.length = 0;
  }
}

/**
 * Prepare a single arrangement track with per-track clipping protection (peak > 0.96 -> 0.95 / peak)
 * while avoiding redundant full-length buffer allocations.
 */
export async function prepareTrackStem(
  name: string,
  inputs: readonly MixInput[],
  signal?: AbortSignal,
): Promise<PreparedArrangementStem> {
  signal?.throwIfAborted();
  if (!inputs.length) {
    return { name, channels: [], startSmp: 0, gain: 1, endSmp: 0 };
  }

  if (inputs.length === 1) {
    const only = inputs[0];
    const aligned = await alignBufferToSampleRate(only.audio, SAMPLE_RATE_HZ);
    signal?.throwIfAborted();
    const offset = Math.round(only.startSmp ?? 0);
    if (offset >= 0) {
      const channels = aligned.numberOfChannels === 1
        ? [aligned.getChannelData(0)]
        : [aligned.getChannelData(0), aligned.getChannelData(1)];
      const rawPeak = channelsPeak(channels);
      const scaledPeak = rawPeak * Math.abs(only.gain);
      const appliedGain = scaledPeak > 0.96 ? only.gain * (0.95 / scaledPeak) : only.gain;
      return {
        name,
        channels,
        startSmp: offset,
        gain: appliedGain,
        endSmp: offset + aligned.length,
      };
    }
  }

  const alignedInputs: { channels: Float32Array[]; gain: number; startSmp: number; endSmp: number; mutable: boolean }[] = [];
  let trackEnd = 0;
  for (const input of inputs) {
    const aligned = await alignBufferToSampleRate(input.audio, SAMPLE_RATE_HZ);
    signal?.throwIfAborted();
    const offset = Math.round(input.startSmp ?? 0);
    const endSmp = Math.max(0, offset + aligned.length);
    if (endSmp > trackEnd) trackEnd = endSmp;
    const channels = aligned.numberOfChannels === 1
      ? [aligned.getChannelData(0)]
      : [aligned.getChannelData(0), aligned.getChannelData(1)];
    alignedInputs.push({
      channels,
      gain: input.gain,
      startSmp: offset,
      endSmp,
      mutable: Boolean(input.mutable && aligned === input.audio && aligned.numberOfChannels === 2 && offset === 0),
    });
  }

  // Fast path: reuse an owned stereo instrument buffer in place when it already covers the full track span.
  const mutableHostIdx = alignedInputs.findIndex((item) => item.mutable && item.channels[0].length >= trackEnd);
  if (mutableHostIdx >= 0) {
    const host = alignedInputs[mutableHostIdx];
    const left = host.channels[0];
    const right = host.channels[1];
    if (host.gain !== 1) {
      for (let i = 0; i < left.length; i++) {
        left[i] *= host.gain;
        right[i] *= host.gain;
      }
    }
    for (let idx = 0; idx < alignedInputs.length; idx++) {
      if (idx === mutableHostIdx) continue;
      const other = alignedInputs[idx];
      accumulateChannelsInto(left, right, other.channels, other.gain, other.startSmp);
    }
    const peak = channelsPeak([left, right]);
    if (peak > 0.96) {
      const scale = 0.95 / peak;
      for (let i = 0; i < left.length; i++) {
        left[i] *= scale;
        right[i] *= scale;
      }
    }
    return { name, channels: [left, right], startSmp: 0, gain: 1, endSmp: left.length };
  }

  const acc = new StereoMixAccumulator(trackEnd);
  for (const item of alignedInputs) {
    acc.addChannels(item.channels, item.gain, item.startSmp);
  }
  const peak = acc.peak();
  if (peak > 0.96) acc.scaleInPlace(0.95 / peak);
  return { name, channels: [acc.left, acc.right], startSmp: 0, gain: 1, endSmp: acc.length };
}

export function preparedStemToAudioBuffer(stem: PreparedArrangementStem, totalLength: number): AudioBuffer {
  const len = Math.max(1, Math.ceil(totalLength), stem.endSmp);
  const acc = new StereoMixAccumulator(len);
  acc.addPreparedStem(stem);
  const buffer = acc.toAudioBuffer();
  acc.release();
  return buffer;
}

export async function mixBuffers(inputs: readonly MixInput[], length: number): Promise<AudioBuffer> {
  const targetLength = Math.max(1, Math.ceil(length));
  if (typeof AudioBuffer === 'undefined' && typeof OfflineAudioContext !== 'undefined') {
    const context = new OfflineAudioContext(2, targetLength, SAMPLE_RATE_HZ);
    for (const input of inputs) {
      const node = context.createBufferSource();
      node.buffer = input.audio;
      const gain = context.createGain();
      gain.gain.value = input.gain;
      node.connect(gain).connect(context.destination);
      node.start((input.startSmp ?? 0) / SAMPLE_RATE_HZ);
    }
    return context.startRendering();
  }
  const acc = new StereoMixAccumulator(targetLength);
  for (const input of inputs) {
    await acc.addBuffer(input.audio, input.gain, input.startSmp ?? 0);
  }
  const buffer = acc.toAudioBuffer();
  acc.release();
  return buffer;
}

/**
 * Encode 16-bit PCM WAV into bounded 1 MiB chunks to avoid giant contiguous ArrayBuffer allocations.
 * Supports arbitrary leading offset, gain scaling, trailing zero-padding, and mono-to-stereo upmix on the fly.
 */
export function encodeWavChunks(
  channels: readonly Float32Array[],
  totalLength: number,
  sampleRate = SAMPLE_RATE_HZ,
  options?: {
    targetChannels?: 1 | 2;
    startSmp?: number;
    gain?: number;
    signal?: AbortSignal;
  },
): WavChunkedResult {
  const frames = Math.max(0, Math.ceil(totalLength));
  const numCh = options?.targetChannels ?? (channels.length === 1 ? 1 : 2);
  const sr = sampleRate || SAMPLE_RATE_HZ;
  const gain = options?.gain ?? 1;
  const offset = Math.round(options?.startSmp ?? 0);
  const dataByteLen = frames * numCh * 2;
  if (44 + dataByteLen > MAX_UINT32) {
    throw new RangeError('WAV audio exceeds 4 GiB RIFF container limit');
  }

  const header = new Uint8Array(44);
  const headerView = new DataView(header.buffer);
  const writeAscii = (pos: number, text: string) => {
    for (let i = 0; i < text.length; i++) header[pos + i] = text.charCodeAt(i);
  };
  writeAscii(0, 'RIFF');
  headerView.setUint32(4, 36 + dataByteLen, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  headerView.setUint32(16, 16, true);
  headerView.setUint16(20, 1, true);
  headerView.setUint16(22, numCh, true);
  headerView.setUint32(24, sr, true);
  headerView.setUint32(28, sr * numCh * 2, true);
  headerView.setUint16(32, numCh * 2, true);
  headerView.setUint16(34, 16, true);
  writeAscii(36, 'data');
  headerView.setUint32(40, dataByteLen, true);

  const chunks: Uint8Array[] = [header];
  const srcL = channels[0];
  const srcR = channels.length >= 2 ? channels[1] : srcL;
  const srcLen = srcL?.length ?? 0;

  for (let frameStart = 0; frameStart < frames; frameStart += WAV_CHUNK_FRAMES) {
    options?.signal?.throwIfAborted();
    const count = Math.min(WAV_CHUNK_FRAMES, frames - frameStart);
    const bytes = new Uint8Array(count * numCh * 2);
    const overlapStart = Math.max(0, offset - frameStart);
    const overlapEnd = Math.min(count, offset + srcLen - frameStart);

    if (srcL && gain !== 0 && overlapStart < overlapEnd) {
      if (IS_LITTLE_ENDIAN) {
        const pcm = new Int16Array(bytes.buffer);
        if (numCh === 2) {
          if (srcL === srcR) {
            for (let f = overlapStart; f < overlapEnd; f++) {
              const raw = srcL[frameStart + f - offset] * gain;
              const s = raw > 1 ? 1 : raw < -1 ? -1 : raw === raw ? raw : 0;
              const sample = s < 0 ? s * 0x8000 : s * 0x7fff;
              const idx = f * 2;
              pcm[idx] = sample;
              pcm[idx + 1] = sample;
            }
          } else {
            for (let f = overlapStart; f < overlapEnd; f++) {
              const srcIdx = frameStart + f - offset;
              const rawL = srcL[srcIdx] * gain;
              const rawR = srcR[srcIdx] * gain;
              const sL = rawL > 1 ? 1 : rawL < -1 ? -1 : rawL === rawL ? rawL : 0;
              const sR = rawR > 1 ? 1 : rawR < -1 ? -1 : rawR === rawR ? rawR : 0;
              const idx = f * 2;
              pcm[idx] = sL < 0 ? sL * 0x8000 : sL * 0x7fff;
              pcm[idx + 1] = sR < 0 ? sR * 0x8000 : sR * 0x7fff;
            }
          }
        } else {
          for (let f = overlapStart; f < overlapEnd; f++) {
            const raw = srcL[frameStart + f - offset] * gain;
            const s = raw > 1 ? 1 : raw < -1 ? -1 : raw === raw ? raw : 0;
            pcm[f] = s < 0 ? s * 0x8000 : s * 0x7fff;
          }
        }
      } else {
        const view = new DataView(bytes.buffer);
        for (let f = overlapStart; f < overlapEnd; f++) {
          const srcIdx = frameStart + f - offset;
          for (let ch = 0; ch < numCh; ch++) {
            const src = ch === 0 ? srcL : srcR;
            const raw = src[srcIdx] * gain;
            const s = raw > 1 ? 1 : raw < -1 ? -1 : raw === raw ? raw : 0;
            view.setInt16((f * numCh + ch) * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
          }
        }
      }
    }
    chunks.push(bytes);
  }

  return { chunks, byteLength: 44 + dataByteLen };
}

/**
 * Assemble an uncompressed (STORE) ZIP Blob directly from chunk lists without copying payloads
 * into a single monolithic archive buffer.
 */
export function buildStoreZipBlob(entries: readonly StoreZipEntry[]): Blob {
  const now = new Date();
  const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xffff;
  const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;

  const parts: BlobPart[] = [];
  const centralDir: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = UTF8_ENCODER.encode(entry.name);
    if (entry.byteLength > MAX_UINT32 || offset > MAX_UINT32) {
      throw new RangeError('ZIP archive exceeds 4 GiB limit');
    }
    let crcAcc = 0xffffffff;
    for (const chunk of entry.chunks) {
      crcAcc = crc32Update(crcAcc, chunk);
    }
    const crc = (crcAcc ^ 0xffffffff) >>> 0;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(localHeader.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, 0, true);
    localView.setUint16(10, dosTime, true);
    localView.setUint16(12, dosDate, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, entry.byteLength, true);
    localView.setUint32(22, entry.byteLength, true);
    localView.setUint16(26, nameBytes.length, true);
    localView.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    parts.push(localHeader);
    for (const chunk of entry.chunks) parts.push(chunk as Uint8Array<ArrayBuffer>);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, dosTime, true);
    centralView.setUint16(14, dosDate, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, entry.byteLength, true);
    centralView.setUint32(24, entry.byteLength, true);
    centralView.setUint16(28, nameBytes.length, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);
    centralDir.push(centralHeader);

    offset += localHeader.length + entry.byteLength;
    if (offset > MAX_UINT32) {
      throw new RangeError('ZIP archive exceeds 4 GiB limit');
    }
  }

  let cdSize = 0;
  for (const header of centralDir) {
    parts.push(header);
    cdSize += header.length;
  }

  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(4, 0, true);
  eocdView.setUint16(6, 0, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, cdSize, true);
  eocdView.setUint32(16, offset, true);
  eocdView.setUint16(20, 0, true);
  parts.push(eocd);

  return new Blob(parts, { type: 'application/zip' });
}

async function transcodeWavBlobToMp3(wav: Blob, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  if (__APP_STATIC_WEB__) throw new Error(t('studio.export.webWavOnly'));
  const response = await fetch('/api/studio/audio?format=mp3', { method: 'POST', body: wav, signal });
  if (!response.ok) {
    let hint = '';
    try {
      const data = await response.json();
      if (data && typeof data.hint === 'string') hint = data.hint;
    } catch {
      // Ignore non-JSON error bodies and fall back to localized message.
    }
    throw new Error(hint || t('studio.export.mp3Failed'));
  }
  return response.blob();
}

export async function encodeArrangementMix(
  mix: StereoMixAccumulator,
  format: AudioFormat,
  signal: AbortSignal,
  peakOverride?: number,
): Promise<Blob> {
  signal.throwIfAborted();
  const peak = Math.max(1, peakOverride ?? mix.peak());
  const scale = peak > 1 ? 1 / peak : 1;
  const { chunks } = encodeWavChunks([mix.left, mix.right], mix.length, SAMPLE_RATE_HZ, {
    targetChannels: 2,
    gain: scale,
    signal,
  });
  mix.release();
  const wav = new Blob(chunks as BlobPart[], { type: 'audio/wav' });
  if (format === 'wav') return wav;
  return transcodeWavBlobToMp3(wav, signal);
}

export async function encodeArrangementStemsZip(
  stems: (PreparedArrangementStem | null)[],
  totalLength: number,
  peak: number,
  format: AudioFormat,
  signal: AbortSignal,
): Promise<Blob> {
  signal.throwIfAborted();
  const safePeak = Math.max(1, peak);
  const scale = safePeak > 1 ? 1 / safePeak : 1;
  const entries: StoreZipEntry[] = [];

  for (let index = 0; index < stems.length; index++) {
    signal.throwIfAborted();
    const stem = stems[index];
    if (!stem) continue;
    const safeName = stem.name.replace(/[\\/:*?"<>|\u0000-\u001f]/gu, '_').slice(0, 80);
    const filename = `${String(index + 1).padStart(2, '0')}-${safeName}.${format}`;
    const { chunks, byteLength } = encodeWavChunks(stem.channels, totalLength, SAMPLE_RATE_HZ, {
      targetChannels: 2,
      startSmp: stem.startSmp,
      gain: stem.gain * scale,
      signal,
    });
    // Release each stem's Float32 channel references as soon as its PCM is encoded.
    stems[index] = null;

    if (format === 'wav') {
      entries.push({ name: filename, chunks, byteLength });
    } else {
      const mp3Blob = await transcodeWavBlobToMp3(new Blob(chunks as BlobPart[], { type: 'audio/wav' }), signal);
      const mp3Bytes = new Uint8Array(await mp3Blob.arrayBuffer());
      entries.push({ name: filename, chunks: [mp3Bytes], byteLength: mp3Bytes.byteLength });
    }
  }

  signal.throwIfAborted();
  return buildStoreZipBlob(entries);
}

export async function encodeArrangement(
  stems: AudioStem[],
  format: AudioFormat,
  separate: boolean,
  signal: AbortSignal,
): Promise<Blob> {
  if (!stems.length) throw new Error(t('studio.export.noActiveTracks'));
  const alignedStems: (PreparedArrangementStem | null)[] = [];
  let maxLength = 0;
  let maxStemPeak = 1;
  const mix = new StereoMixAccumulator(0);

  for (const stem of stems) {
    signal.throwIfAborted();
    const aligned = await alignBufferToSampleRate(stem.audio, SAMPLE_RATE_HZ);
    const channels = aligned.numberOfChannels === 1
      ? [aligned.getChannelData(0)]
      : [aligned.getChannelData(0), aligned.getChannelData(1)];
    const prepared: PreparedArrangementStem = {
      name: stem.name,
      channels,
      startSmp: 0,
      gain: 1,
      endSmp: aligned.length,
    };
    maxLength = Math.max(maxLength, aligned.length);
    maxStemPeak = Math.max(maxStemPeak, bufferPeak(aligned));
    mix.addPreparedStem(prepared);
    if (separate) alignedStems.push(prepared);
  }

  const peak = Math.max(1, maxStemPeak, mix.peak());
  if (!separate) {
    return encodeArrangementMix(mix, format, signal, peak);
  }
  const finalLength = Math.max(maxLength, mix.length);
  mix.release();
  return encodeArrangementStemsZip(alignedStems, finalLength, peak, format, signal);
}
