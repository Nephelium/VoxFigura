import { decodeAudioBlob } from './audio-decode';

export const SPEAKER_REFERENCE_MAX_SECONDS = 15;
export const SPEAKER_REFERENCE_SAMPLE_RATE_HZ = 16000;

export function selectSpeakerReferenceWindow(
  samples: Float32Array,
  sampleRate: number,
  maxSeconds = SPEAKER_REFERENCE_MAX_SECONDS,
): Float32Array {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || samples.length === 0) return samples;
  const maxFrames = Math.max(1, Math.round(maxSeconds * sampleRate));
  if (samples.length <= maxFrames) return samples;

  const centerStart = Math.floor((samples.length - maxFrames) / 2);
  const blockSize = Math.max(1, Math.round(0.05 * sampleRate));
  const numBlocks = Math.floor(samples.length / blockSize);
  const windowBlocks = Math.max(1, Math.min(numBlocks, Math.floor(maxFrames / blockSize)));
  if (numBlocks <= windowBlocks) {
    return samples.subarray(centerStart, centerStart + maxFrames);
  }

  const blockEnergy = new Float64Array(numBlocks);
  for (let b = 0; b < numBlocks; b++) {
    const base = b * blockSize;
    let sumSq = 0;
    for (let k = 0; k < blockSize; k++) {
      const v = samples[base + k];
      if (Number.isFinite(v)) sumSq += v * v;
    }
    blockEnergy[b] = sumSq;
  }

  let rolling = 0;
  for (let b = 0; b < windowBlocks; b++) rolling += blockEnergy[b];
  const centerBlock = Math.min(numBlocks - windowBlocks, Math.max(0, Math.round(centerStart / blockSize)));
  let bestBlock = 0;
  let bestEnergy = rolling;
  let centerEnergy = centerBlock === 0 ? rolling : 0;

  for (let b = 1; b <= numBlocks - windowBlocks; b++) {
    rolling += blockEnergy[b + windowBlocks - 1] - blockEnergy[b - 1];
    if (b === centerBlock) centerEnergy = rolling;
    if (rolling > bestEnergy) {
      bestEnergy = rolling;
      bestBlock = b;
    }
  }

  if (bestEnergy <= 1e-10 || bestEnergy <= centerEnergy * 1.15) {
    return samples.subarray(centerStart, centerStart + maxFrames);
  }
  const start = Math.min(samples.length - maxFrames, bestBlock * blockSize);
  return samples.subarray(start, start + maxFrames);
}

export function downsampleMonoBox(
  samples: Float32Array,
  srcRate: number,
  dstRate = SPEAKER_REFERENCE_SAMPLE_RATE_HZ,
): { samples: Float32Array; sampleRate: number } {
  if (!Number.isFinite(srcRate) || srcRate <= 0 || samples.length === 0) {
    return { samples, sampleRate: srcRate > 0 ? Math.round(srcRate) : dstRate };
  }
  if (srcRate <= dstRate) {
    return { samples, sampleRate: Math.round(srcRate) };
  }
  const ratio = srcRate / dstRate;
  const outLen = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = i * ratio;
    const end = Math.min(samples.length, (i + 1) * ratio);
    const firstIdx = Math.floor(start);
    const lastIdx = Math.min(samples.length - 1, Math.floor(end - 1e-9));
    let sum = 0;
    let weight = 0;
    for (let j = firstIdx; j <= lastIdx; j++) {
      const overlap = Math.min(j + 1, end) - Math.max(j, start);
      if (overlap > 0) {
        const v = samples[j];
        if (Number.isFinite(v)) {
          sum += v * overlap;
          weight += overlap;
        }
      }
    }
    out[i] = weight > 0 ? sum / weight : 0;
  }
  return { samples: out, sampleRate: dstRate };
}

export function encodeMonoWavBase64(samples: Float32Array, sampleRate = 16000): string {
  const numSamples = samples.length;
  const buf = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buf);
  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);
  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function encodeSpeakerReferenceAudioBufferBase64(
  buffer: Pick<AudioBuffer, 'sampleRate' | 'getChannelData'>,
  maxSeconds = SPEAKER_REFERENCE_MAX_SECONDS,
): string {
  const rate = buffer.sampleRate || SPEAKER_REFERENCE_SAMPLE_RATE_HZ;
  const windowed = selectSpeakerReferenceWindow(buffer.getChannelData(0), rate, maxSeconds);
  const resampled = downsampleMonoBox(windowed, rate, SPEAKER_REFERENCE_SAMPLE_RATE_HZ);
  return encodeMonoWavBase64(resampled.samples, resampled.sampleRate);
}

export async function encodeSpeakerReferenceBlobBase64(
  blob: Blob,
  fallback: (raw: Blob) => Promise<string>,
  maxSeconds = SPEAKER_REFERENCE_MAX_SECONDS,
): Promise<string> {
  if (typeof OfflineAudioContext !== 'undefined') {
    try {
      const decoded = await decodeAudioBlob(blob, {
        sampleRate: SPEAKER_REFERENCE_SAMPLE_RATE_HZ,
        maxSec: 60,
      });
      if (decoded.length >= Math.round(0.05 * (decoded.sampleRate || SPEAKER_REFERENCE_SAMPLE_RATE_HZ))) {
        return encodeSpeakerReferenceAudioBufferBase64(decoded, maxSeconds);
      }
    } catch {
      /* Fall back to raw transfer; backend speaker decoder also supports bounded truncation. */
    }
  }
  return fallback(blob);
}
