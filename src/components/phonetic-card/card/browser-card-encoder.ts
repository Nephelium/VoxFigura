/**
 * Pure-browser Phonetic Card animated media encoders (GIF89a + ISO-BMFF H.264/AAC MP4).
 * Zero external dependencies, zero server/FFmpeg requirement — runs completely locally in the browser.
 */
import {
  BT709_TV_COLOR_SPACE,
  encodeBrowserMp4,
  muxMp4FromEncodedChunks,
  rgbaToI420Bt709Tv,
  type BrowserMp4EncodeOptions,
  type BrowserMp4EncodeResult,
  type EncodedAudioChunkInput,
  type EncodedVideoChunkInput,
  type Mp4ColorSpace,
  type Mp4MuxInput,
} from '@/utils/browser-mp4-encoder';
import { t } from '@/i18n';

export {
  BT709_TV_COLOR_SPACE,
  muxMp4FromEncodedChunks,
  rgbaToI420Bt709Tv,
  type EncodedAudioChunkInput,
  type EncodedVideoChunkInput,
  type Mp4ColorSpace,
  type Mp4MuxInput,
};

export interface BrowserCardGifOptions {
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  totalFrames: number;
  renderFrame: (frameIndex: number, timeSec: number) => Promise<Uint8ClampedArray>;
  onProgress?: (ratio01: number, text: string) => void;
  signal?: AbortSignal;
}

export type BrowserCardMp4Options = Pick<
  BrowserMp4EncodeOptions,
  'canvas' | 'width' | 'height' | 'fps' | 'durationSec' | 'totalFrames' | 'audioBuffer' | 'renderFrame' | 'onProgress' | 'signal'
>;

// ---------------------------------------------------------------------------
// 1. Pure-TS GIF89a Encoder (RGB555 Median-Cut 256-Color + Dirty-Rect LZW)
// ---------------------------------------------------------------------------

interface ColorBucket {
  bins: number[];
  count: number;
  rMin: number;
  rMax: number;
  gMin: number;
  gMax: number;
  bMin: number;
  bMax: number;
}

function makeBucket(bins: number[], hist: Uint32Array): ColorBucket {
  let count = 0;
  let rMin = 31;
  let rMax = 0;
  let gMin = 31;
  let gMax = 0;
  let bMin = 31;
  let bMax = 0;
  for (let i = 0; i < bins.length; i++) {
    const bin = bins[i];
    count += hist[bin];
    const r = (bin >> 10) & 31;
    const g = (bin >> 5) & 31;
    const b = bin & 31;
    if (r < rMin) rMin = r;
    if (r > rMax) rMax = r;
    if (g < gMin) gMin = g;
    if (g > gMax) gMax = g;
    if (b < bMin) bMin = b;
    if (b > bMax) bMax = b;
  }
  return { bins, count, rMin, rMax, gMin, gMax, bMin, bMax };
}

function buildMedianCutPalette(hist: Uint32Array): { palette: Uint8Array; lut: Uint8Array } {
  const activeBins: number[] = [];
  for (let i = 0; i < 32768; i++) {
    if (hist[i] > 0) activeBins.push(i);
  }
  const palette = new Uint8Array(256 * 3);
  if (activeBins.length === 0) {
    return { palette, lut: new Uint8Array(32768) };
  }

  const buckets: ColorBucket[] = [makeBucket(activeBins, hist)];
  while (buckets.length < 256) {
    let splitIdx = -1;
    let bestScore = -1;
    for (let i = 0; i < buckets.length; i++) {
      const b = buckets[i];
      if (b.bins.length <= 1) continue;
      const span = Math.max(b.rMax - b.rMin, b.gMax - b.gMin, b.bMax - b.bMin);
      if (span <= 0) continue;
      const score = span * Math.sqrt(b.count);
      if (score > bestScore) {
        bestScore = score;
        splitIdx = i;
      }
    }
    if (splitIdx < 0) break;
    const target = buckets[splitIdx];
    const rSpan = target.rMax - target.rMin;
    const gSpan = target.gMax - target.gMin;
    const bSpan = target.bMax - target.bMin;
    const shift = rSpan >= gSpan && rSpan >= bSpan ? 10 : gSpan >= bSpan ? 5 : 0;
    target.bins.sort((a, b) => ((a >> shift) & 31) - ((b >> shift) & 31));
    const halfCount = target.count / 2;
    let acc = 0;
    let cut = 1;
    for (let i = 0; i < target.bins.length - 1; i++) {
      acc += hist[target.bins[i]];
      if (acc >= halfCount) {
        cut = i + 1;
        break;
      }
    }
    const left = target.bins.slice(0, cut);
    const right = target.bins.slice(cut);
    buckets.splice(splitIdx, 1, makeBucket(left, hist), makeBucket(right, hist));
  }

  const numColors = Math.min(256, buckets.length);
  for (let i = 0; i < numColors; i++) {
    const b = buckets[i];
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let total = 0;
    for (let k = 0; k < b.bins.length; k++) {
      const bin = b.bins[k];
      const w = hist[bin];
      rSum += (((bin >> 10) & 31) * 255 / 31) * w;
      gSum += (((bin >> 5) & 31) * 255 / 31) * w;
      bSum += ((bin & 31) * 255 / 31) * w;
      total += w;
    }
    const base = i * 3;
    palette[base] = total > 0 ? Math.round(rSum / total) : 0;
    palette[base + 1] = total > 0 ? Math.round(gSum / total) : 0;
    palette[base + 2] = total > 0 ? Math.round(bSum / total) : 0;
  }

  // Precompute RGB555 -> palette index LUT; map every active bucket bin directly first, then fill unused bins lazily.
  const lut = new Uint8Array(32768);
  const assigned = new Uint8Array(32768);
  for (let i = 0; i < numColors; i++) {
    const bins = buckets[i].bins;
    for (let k = 0; k < bins.length; k++) {
      lut[bins[k]] = i;
      assigned[bins[k]] = 1;
    }
  }
  const palR = new Int32Array(numColors);
  const palG = new Int32Array(numColors);
  const palB = new Int32Array(numColors);
  for (let i = 0; i < numColors; i++) {
    palR[i] = palette[i * 3];
    palG[i] = palette[i * 3 + 1];
    palB[i] = palette[i * 3 + 2];
  }
  for (let bin = 0; bin < 32768; bin++) {
    if (assigned[bin]) continue;
    const r = ((bin >> 10) & 31) << 3;
    const g = ((bin >> 5) & 31) << 3;
    const b = (bin & 31) << 3;
    let bestIdx = 0;
    let bestDist = 0x7fffffff;
    for (let i = 0; i < numColors; i++) {
      const dr = r - palR[i];
      const dg = g - palG[i];
      const db = b - palB[i];
      const dist = dr * dr + dg * dg + db * db;
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
        if (dist === 0) break;
      }
    }
    lut[bin] = bestIdx;
  }
  return { palette, lut };
}

function accumulateHistogram(rgba: Uint8ClampedArray, hist: Uint32Array, stridePixels = 1): void {
  const step = Math.max(1, stridePixels) * 4;
  for (let i = 0; i < rgba.length; i += step) {
    const bin = ((rgba[i] >> 3) << 10) | ((rgba[i + 1] >> 3) << 5) | (rgba[i + 2] >> 3);
    hist[bin]++;
  }
}

function quantizeRgbaToIndices(rgba: Uint8ClampedArray, lut: Uint8Array, out: Uint8Array): void {
  const n = out.length;
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    out[p] = lut[((rgba[i] >> 3) << 10) | ((rgba[i + 1] >> 3) << 5) | (rgba[i + 2] >> 3)];
  }
}

/** Standard GIF89a variable-width LZW encoder (minCodeSize = 8, 12-bit max) with sub-block framing. */
function lzwEncodeGif(indices: Uint8Array): Uint8Array<ArrayBuffer> {
  const minCodeSize = 8;
  const clearCode = 1 << minCodeSize; // 256
  const eoiCode = clearCode + 1; // 257
  const maxTable = 4096;
  const hashSize = 8192;
  const hashMask = hashSize - 1;

  const hashKeys = new Int32Array(hashSize);
  const hashVals = new Int16Array(hashSize);
  hashKeys.fill(-1);

  const out: number[] = [minCodeSize];
  const block = new Uint8Array(255);
  let blockPos = 0;
  let bitBuf = 0;
  let bitCount = 0;

  const flushBlock = () => {
    if (blockPos > 0) {
      out.push(blockPos);
      for (let i = 0; i < blockPos; i++) out.push(block[i]);
      blockPos = 0;
    }
  };

  const emitCode = (code: number, width: number) => {
    bitBuf |= code << bitCount;
    bitCount += width;
    while (bitCount >= 8) {
      block[blockPos++] = bitBuf & 0xff;
      bitBuf >>>= 8;
      bitCount -= 8;
      if (blockPos === 255) flushBlock();
    }
  };

  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;

  const resetTable = () => {
    hashKeys.fill(-1);
    codeSize = minCodeSize + 1;
    nextCode = eoiCode + 1;
  };

  emitCode(clearCode, codeSize);
  if (indices.length > 0) {
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = (prefix << 8) | k;
      let slot = ((prefix << 5) ^ k) & hashMask;
      let found = -1;
      while (hashKeys[slot] !== -1) {
        if (hashKeys[slot] === key) {
          found = hashVals[slot];
          break;
        }
        slot = (slot + 1) & hashMask;
      }
      if (found >= 0) {
        prefix = found;
      } else {
        emitCode(prefix, codeSize);
        if (nextCode < maxTable) {
          hashKeys[slot] = key;
          hashVals[slot] = nextCode;
          if (nextCode === (1 << codeSize) && codeSize < 12) {
            codeSize++;
          }
          nextCode++;
        } else {
          emitCode(clearCode, codeSize);
          resetTable();
        }
        prefix = k;
      }
    }
    emitCode(prefix, codeSize);
  }
  emitCode(eoiCode, codeSize);
  if (bitCount > 0) {
    block[blockPos++] = bitBuf & 0xff;
  }
  flushBlock();
  out.push(0x00); // Block terminator
  return new Uint8Array(out);
}

function writeU16LE(arr: Uint8Array, offset: number, val: number): void {
  arr[offset] = val & 0xff;
  arr[offset + 1] = (val >>> 8) & 0xff;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (let i = 0; i < parts.length; i++) total += parts[i].byteLength;
  const out = new Uint8Array(total);
  let off = 0;
  for (let i = 0; i < parts.length; i++) {
    out.set(parts[i], off);
    off += parts[i].byteLength;
  }
  return out;
}

export function encodeGif89aFromRgbaFrames(
  width: number,
  height: number,
  fps: number,
  frames: readonly Uint8ClampedArray[],
): Uint8Array {
  const hist = new Uint32Array(32768);
  const sampleStep = Math.max(1, Math.floor(frames.length / 4));
  for (let i = 0; i < frames.length; i += sampleStep) {
    accumulateHistogram(frames[i], hist, width * height > 400_000 ? 2 : 1);
  }
  if (frames.length > 1) accumulateHistogram(frames[frames.length - 1], hist, width * height > 400_000 ? 2 : 1);
  const { palette, lut } = buildMedianCutPalette(hist);

  const chunks: Uint8Array[] = [];
  const header = new Uint8Array(13);
  header.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0); // GIF89a
  writeU16LE(header, 6, width);
  writeU16LE(header, 8, height);
  header[10] = 0xf7; // Global Color Table, 8-bit color resolution, 256 entries
  header[11] = 0x00;
  header[12] = 0x00;
  chunks.push(header, palette);

  // NETSCAPE2.0 infinite loop application extension
  chunks.push(
    new Uint8Array([
      0x21, 0xff, 0x0b,
      0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
      0x03, 0x01, 0x00, 0x00, 0x00,
    ]),
  );

  const nPix = width * height;
  let prevIdx: Uint8Array<ArrayBuffer> | null = null;
  let curIdx: Uint8Array<ArrayBuffer> = new Uint8Array(nPix);
  let prevCs = 0;
  const safeFps = Math.max(1, fps);

  for (let f = 0; f < frames.length; f++) {
    quantizeRgbaToIndices(frames[f], lut, curIdx);
    const targetCs = Math.round(((f + 1) * 100) / safeFps);
    const delayCs = Math.max(2, targetCs - prevCs);
    prevCs = targetCs;

    let x0 = 0;
    let y0 = 0;
    let x1 = width - 1;
    let y1 = height - 1;
    if (prevIdx) {
      x0 = width;
      y0 = height;
      x1 = -1;
      y1 = -1;
      for (let y = 0; y < height; y++) {
        const rowOff = y * width;
        for (let x = 0; x < width; x++) {
          if (curIdx[rowOff + x] !== prevIdx[rowOff + x]) {
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
        }
      }
      if (x1 < x0 || y1 < y0) {
        x0 = 0;
        y0 = 0;
        x1 = 0;
        y1 = 0;
      }
    }
    const cw = x1 - x0 + 1;
    const ch = y1 - y0 + 1;
    let patch: Uint8Array;
    if (x0 === 0 && y0 === 0 && cw === width && ch === height) {
      patch = curIdx;
    } else {
      patch = new Uint8Array(cw * ch);
      for (let y = 0; y < ch; y++) {
        patch.set(curIdx.subarray((y0 + y) * width + x0, (y0 + y) * width + x0 + cw), y * cw);
      }
    }

    const gce = new Uint8Array(8);
    gce[0] = 0x21;
    gce[1] = 0xf9;
    gce[2] = 0x04;
    gce[3] = 0x04; // disposal=1 (keep previous canvas)
    writeU16LE(gce, 4, delayCs);
    gce[6] = 0x00;
    gce[7] = 0x00;
    chunks.push(gce);

    const desc = new Uint8Array(10);
    desc[0] = 0x2c;
    writeU16LE(desc, 1, x0);
    writeU16LE(desc, 3, y0);
    writeU16LE(desc, 5, cw);
    writeU16LE(desc, 7, ch);
    desc[9] = 0x00;
    chunks.push(desc, lzwEncodeGif(patch));

    const swap: Uint8Array<ArrayBuffer> = prevIdx ?? new Uint8Array(nPix);
    prevIdx = curIdx;
    curIdx = swap;
  }

  chunks.push(new Uint8Array([0x3b])); // GIF trailer
  return concatBytes(chunks);
}

/** Streaming browser GIF89a encoder: builds a 256-color palette from 3 keyframes, then LZW-encodes frame-by-frame with dirty-rect cropping. */
export async function encodeBrowserCardGif(opts: BrowserCardGifOptions): Promise<Blob> {
  const { width, height, fps, durationSec, totalFrames, renderFrame, onProgress, signal } = opts;
  const hist = new Uint32Array(32768);
  const keyIndices = Array.from(
    new Set([0, Math.floor(totalFrames / 2), Math.max(0, totalFrames - 1)]),
  );
  const sampleStride = width * height > 400_000 ? 2 : 1;
  for (let k = 0; k < keyIndices.length; k++) {
    signal?.throwIfAborted();
    onProgress?.(0.02 + (k / keyIndices.length) * 0.08, t('card.export.gifPalette'));
    const idx = keyIndices[k];
    const frameTimeSec = (idx / Math.max(1, totalFrames)) * durationSec;
    const rgba = await renderFrame(idx, frameTimeSec);
    accumulateHistogram(rgba, hist, sampleStride);
  }
  const { palette, lut } = buildMedianCutPalette(hist);

  const chunks: Uint8Array[] = [];
  const header = new Uint8Array(13);
  header.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0);
  writeU16LE(header, 6, width);
  writeU16LE(header, 8, height);
  header[10] = 0xf7;
  chunks.push(header, palette);
  chunks.push(
    new Uint8Array([
      0x21, 0xff, 0x0b,
      0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
      0x03, 0x01, 0x00, 0x00, 0x00,
    ]),
  );

  const nPix = width * height;
  let prevIdx: Uint8Array<ArrayBuffer> | null = null;
  let curIdx: Uint8Array<ArrayBuffer> = new Uint8Array(nPix);
  let prevCs = 0;
  const safeFps = Math.max(1, fps);

  for (let f = 0; f < totalFrames; f++) {
    signal?.throwIfAborted();
    onProgress?.(0.1 + ((f + 1) / totalFrames) * 0.88, t('card.export.gifFrame', { cur: f + 1, total: totalFrames }));
    const frameTimeSec = (f / Math.max(1, totalFrames)) * durationSec;
    const rgba = await renderFrame(f, frameTimeSec);
    quantizeRgbaToIndices(rgba, lut, curIdx);

    const targetCs = Math.round(((f + 1) * 100) / safeFps);
    const delayCs = Math.max(2, targetCs - prevCs);
    prevCs = targetCs;

    let x0 = 0;
    let y0 = 0;
    let x1 = width - 1;
    let y1 = height - 1;
    if (prevIdx) {
      x0 = width;
      y0 = height;
      x1 = -1;
      y1 = -1;
      for (let y = 0; y < height; y++) {
        const rowOff = y * width;
        for (let x = 0; x < width; x++) {
          if (curIdx[rowOff + x] !== prevIdx[rowOff + x]) {
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
        }
      }
      if (x1 < x0 || y1 < y0) {
        x0 = 0;
        y0 = 0;
        x1 = 0;
        y1 = 0;
      }
    }
    const cw = x1 - x0 + 1;
    const ch = y1 - y0 + 1;
    let patch: Uint8Array;
    if (x0 === 0 && y0 === 0 && cw === width && ch === height) {
      patch = curIdx;
    } else {
      patch = new Uint8Array(cw * ch);
      for (let y = 0; y < ch; y++) {
        patch.set(curIdx.subarray((y0 + y) * width + x0, (y0 + y) * width + x0 + cw), y * cw);
      }
    }

    const gce = new Uint8Array(8);
    gce[0] = 0x21;
    gce[1] = 0xf9;
    gce[2] = 0x04;
    gce[3] = 0x04;
    writeU16LE(gce, 4, delayCs);
    chunks.push(gce);

    const desc = new Uint8Array(10);
    desc[0] = 0x2c;
    writeU16LE(desc, 1, x0);
    writeU16LE(desc, 3, y0);
    writeU16LE(desc, 5, cw);
    writeU16LE(desc, 7, ch);
    chunks.push(desc, lzwEncodeGif(patch));

    const swap: Uint8Array<ArrayBuffer> = prevIdx ?? new Uint8Array(nPix);
    prevIdx = curIdx;
    curIdx = swap;
  }

  chunks.push(new Uint8Array([0x3b]));
  onProgress?.(1, t('card.export.gifDone'));
  const bytes = concatBytes(chunks);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'image/gif' });
}

// ---------------------------------------------------------------------------
// 2. Phonetic Card MP4 Entry (delegates to shared @/utils/browser-mp4-encoder)
// ---------------------------------------------------------------------------

export async function encodeBrowserCardMp4(
  opts: BrowserCardMp4Options,
): Promise<BrowserMp4EncodeResult> {
  return await encodeBrowserMp4({
    ...opts,
    allowMediaRecorderFallback: true,
  });
}
