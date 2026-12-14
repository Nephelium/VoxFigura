/**
 * Pure-browser Phonetic Card animated media encoders (GIF89a + ISO-BMFF H.264/AAC MP4).
 * Zero external dependencies, zero server/FFmpeg requirement — runs completely locally in the browser.
 */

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

export interface BrowserCardMp4Options {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  totalFrames: number;
  audioBuffer?: AudioBuffer | null;
  renderFrame: (frameIndex: number, timeSec: number) => Promise<void>;
  onProgress?: (ratio01: number, text: string) => void;
  signal?: AbortSignal;
}

export interface EncodedVideoChunkInput {
  data: Uint8Array;
  durationTicks: number;
  isKey: boolean;
}

export interface EncodedAudioChunkInput {
  data: Uint8Array;
  durationSamples: number;
}

export interface Mp4ColorSpace {
  /** ISO/IEC 23091-2 colour_primaries (1 = BT.709, 5 = BT.470BG, 6 = SMPTE 170M) */
  primaries: number;
  /** ISO/IEC 23091-2 transfer_characteristics (1 = BT.709, 6 = SMPTE 170M, 13 = sRGB) */
  transfer: number;
  /** ISO/IEC 23091-2 matrix_coefficients (0 = RGB, 1 = BT.709, 5 = BT.470BG, 6 = SMPTE 170M) */
  matrix: number;
  /** false = TV/limited range (16-235), true = PC/full range (0-255) */
  fullRange: boolean;
}

export const BT709_TV_COLOR_SPACE: Mp4ColorSpace = {
  primaries: 1,
  transfer: 1,
  matrix: 1,
  fullRange: false,
};

export interface Mp4MuxInput {
  width: number;
  height: number;
  videoTimescale: number;
  avcC: Uint8Array;
  colorSpace?: Mp4ColorSpace;
  videoChunks: readonly EncodedVideoChunkInput[];
  audio?: {
    sampleRate: number;
    channels: number;
    bitrate: number;
    audioSpecificConfig: Uint8Array;
    chunks: readonly EncodedAudioChunkInput[];
  };
}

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

function copyBufferSourceToU8(src: AllowSharedBufferSource): Uint8Array<ArrayBuffer> {
  if (ArrayBuffer.isView(src)) {
    const out = new Uint8Array(src.byteLength);
    out.set(new Uint8Array(src.buffer, src.byteOffset, src.byteLength));
    return out;
  }
  const out = new Uint8Array(src.byteLength);
  out.set(new Uint8Array(src));
  return out;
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
    onProgress?.(0.02 + (k / keyIndices.length) * 0.08, '正在构建 GIF 256 色调色板…');
    const idx = keyIndices[k];
    const t = (idx / Math.max(1, totalFrames)) * durationSec;
    const rgba = await renderFrame(idx, t);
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
    onProgress?.(0.1 + ((f + 1) / totalFrames) * 0.88, `正在本地编码 GIF 帧 ${f + 1} / ${totalFrames}…`);
    const t = (f / Math.max(1, totalFrames)) * durationSec;
    const rgba = await renderFrame(f, t);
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
  onProgress?.(1, 'GIF 编码完成');
  const bytes = concatBytes(chunks);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'image/gif' });
}

// ---------------------------------------------------------------------------
// 2. Pure-TS ISO-BMFF MP4 Muxer (Fast-Start H.264 + AAC) + WebCodecs Encoder
// ---------------------------------------------------------------------------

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

function u32be(v: number): Uint8Array {
  const b = new Uint8Array(4);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, v >>> 0, false);
  return b;
}

function u16be(v: number): Uint8Array {
  return new Uint8Array([(v >>> 8) & 0xff, v & 0xff]);
}

function asciiBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0x7f;
  return out;
}

function mp4Box(type: string, ...payloads: Uint8Array[]): Uint8Array {
  let size = 8;
  for (let i = 0; i < payloads.length; i++) size += payloads[i].byteLength;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, size >>> 0, false);
  out.set(asciiBytes(type), 4);
  let off = 8;
  for (let i = 0; i < payloads.length; i++) {
    out.set(payloads[i], off);
    off += payloads[i].byteLength;
  }
  return out;
}

function mp4FullBox(type: string, version: number, flags: number, ...payloads: Uint8Array[]): Uint8Array {
  const vf = new Uint8Array([version & 0xff, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff]);
  return mp4Box(type, vf, ...payloads);
}

function buildStts(durations: readonly number[]): Uint8Array {
  const runs: Array<[number, number]> = [];
  for (let i = 0; i < durations.length; i++) {
    const d = Math.max(1, Math.round(durations[i]));
    if (runs.length > 0 && runs[runs.length - 1][1] === d) {
      runs[runs.length - 1][0]++;
    } else {
      runs.push([1, d]);
    }
  }
  const body = new Uint8Array(4 + runs.length * 8);
  const dv = new DataView(body.buffer);
  dv.setUint32(0, runs.length, false);
  for (let i = 0; i < runs.length; i++) {
    dv.setUint32(4 + i * 8, runs[i][0], false);
    dv.setUint32(8 + i * 8, runs[i][1], false);
  }
  return mp4FullBox('stts', 0, 0, body);
}

function buildStss(keyframeIndices1Based: readonly number[]): Uint8Array {
  const body = new Uint8Array(4 + keyframeIndices1Based.length * 4);
  const dv = new DataView(body.buffer);
  dv.setUint32(0, keyframeIndices1Based.length, false);
  for (let i = 0; i < keyframeIndices1Based.length; i++) {
    dv.setUint32(4 + i * 4, keyframeIndices1Based[i], false);
  }
  return mp4FullBox('stss', 0, 0, body);
}

function buildStscSingleSampleChunks(): Uint8Array {
  const body = new Uint8Array(16);
  const dv = new DataView(body.buffer);
  dv.setUint32(0, 1, false); // entry_count = 1
  dv.setUint32(4, 1, false); // first_chunk = 1
  dv.setUint32(8, 1, false); // samples_per_chunk = 1
  dv.setUint32(12, 1, false); // sample_description_index = 1
  return mp4FullBox('stsc', 0, 0, body);
}

function buildStsz(sizes: readonly number[]): Uint8Array {
  const body = new Uint8Array(8 + sizes.length * 4);
  const dv = new DataView(body.buffer);
  dv.setUint32(0, 0, false); // variable sample size
  dv.setUint32(4, sizes.length, false);
  for (let i = 0; i < sizes.length; i++) {
    dv.setUint32(8 + i * 4, sizes[i] >>> 0, false);
  }
  return mp4FullBox('stsz', 0, 0, body);
}

function buildStco(offsets: readonly number[]): Uint8Array {
  const body = new Uint8Array(4 + offsets.length * 4);
  const dv = new DataView(body.buffer);
  dv.setUint32(0, offsets.length, false);
  for (let i = 0; i < offsets.length; i++) {
    dv.setUint32(4 + i * 4, offsets[i] >>> 0, false);
  }
  return mp4FullBox('stco', 0, 0, body);
}

function buildIdentityMatrix(): Uint8Array {
  const m = new Uint8Array(36);
  const dv = new DataView(m.buffer);
  dv.setUint32(0, 0x00010000, false);
  dv.setUint32(16, 0x00010000, false);
  dv.setUint32(32, 0x40000000, false);
  return m;
}

function buildDinf(): Uint8Array {
  const urlBox = mp4FullBox('url ', 0, 1); // self-contained flag = 1
  const dref = mp4FullBox('dref', 0, 0, u32be(1), urlBox);
  return mp4Box('dinf', dref);
}

function buildAudioSpecificConfig(sampleRate: number, channels: number): Uint8Array {
  const freqs = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  let freqIdx = freqs.indexOf(sampleRate);
  if (freqIdx < 0) freqIdx = 3; // 48000 Hz fallback
  const objType = 2; // AAC-LC
  const chCfg = Math.max(1, Math.min(2, channels));
  const b0 = (objType << 3) | (freqIdx >>> 1);
  const b1 = ((freqIdx & 1) << 7) | (chCfg << 3);
  return new Uint8Array([b0 & 0xff, b1 & 0xff]);
}

function mp4Descriptor(tag: number, content: Uint8Array): Uint8Array {
  const len = content.byteLength;
  const out = new Uint8Array(2 + len);
  out[0] = tag & 0xff;
  out[1] = len & 0x7f;
  out.set(content, 2);
  return out;
}

function buildEsdsBox(asc: Uint8Array, bitrate: number): Uint8Array {
  const decSpecInfo = mp4Descriptor(0x05, asc);
  const decCfgBody = new Uint8Array(13 + decSpecInfo.byteLength);
  const dv = new DataView(decCfgBody.buffer);
  decCfgBody[0] = 0x40; // MPEG-4 Audio
  decCfgBody[1] = 0x15; // streamType = audio (5 << 2 | 1)
  // bufferSizeDB (24-bit) = 0
  dv.setUint32(5, Math.max(64_000, bitrate), false);
  dv.setUint32(9, Math.max(64_000, bitrate), false);
  decCfgBody.set(decSpecInfo, 13);
  const decCfg = mp4Descriptor(0x04, decCfgBody);
  const slCfg = mp4Descriptor(0x06, new Uint8Array([0x02]));
  const esBody = concatBytes([u16be(2), new Uint8Array([0x00]), decCfg, slCfg]);
  const esDesc = mp4Descriptor(0x03, esBody);
  return mp4FullBox('esds', 0, 0, esDesc);
}

function buildColrNclxBox(cs: Mp4ColorSpace): Uint8Array {
  const body = new Uint8Array(11);
  body.set(asciiBytes('nclx'), 0);
  const dv = new DataView(body.buffer);
  dv.setUint16(4, cs.primaries & 0xffff, false);
  dv.setUint16(6, cs.transfer & 0xffff, false);
  dv.setUint16(8, cs.matrix & 0xffff, false);
  body[10] = cs.fullRange ? 0x80 : 0x00;
  return mp4Box('colr', body);
}

function resolveMp4ColorSpace(
  cs: VideoColorSpaceInit | null | undefined,
  fallback: Mp4ColorSpace = BT709_TV_COLOR_SPACE,
): Mp4ColorSpace {
  if (!cs) return fallback;
  const primariesMap: Record<string, number> = {
    bt709: 1,
    bt470bg: 5,
    smpte170m: 6,
  };
  const transferMap: Record<string, number> = {
    bt709: 1,
    smpte170m: 6,
    linear: 8,
    'iec61966-2-1': 13,
  };
  const matrixMap: Record<string, number> = {
    rgb: 0,
    bt709: 1,
    fcc: 4,
    bt470bg: 5,
    smpte170m: 6,
  };
  return {
    primaries: (cs.primaries && primariesMap[cs.primaries]) ?? fallback.primaries,
    transfer: (cs.transfer && transferMap[cs.transfer]) ?? fallback.transfer,
    matrix: (cs.matrix && matrixMap[cs.matrix]) ?? fallback.matrix,
    fullRange: typeof cs.fullRange === 'boolean' ? cs.fullRange : fallback.fullRange,
  };
}

/**
 * Convert full-range sRGB RGBA pixels into standard ITU-R BT.709 limited-range (TV: Y 16..235,
 * Cb/Cr 16..240) I420 planes so hardware H.264 encoders (especially Windows MediaFoundation, which
 * omits H.264 SPS VUI flags when fed raw full-range Canvas frames) produce universally accurate SDR
 * brightness across browsers, desktop players, and social transcoders.
 */
export function rgbaToI420Bt709Tv(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  target?: Uint8Array,
): Uint8Array {
  const w = Math.max(2, width & ~1);
  const h = Math.max(2, height & ~1);
  const ySize = w * h;
  const uvW = w >> 1;
  const uvSize = uvW * (h >> 1);
  const totalBytes = ySize + uvSize * 2;
  const out = target && target.byteLength >= totalBytes ? target : new Uint8Array(totalBytes);
  const uOff = ySize;
  const vOff = ySize + uvSize;

  for (let y = 0; y < h; y += 2) {
    const srcRow0 = y * width;
    const srcRow1 = srcRow0 + width;
    const dstRow0 = y * w;
    const dstRow1 = dstRow0 + w;
    const uvRow = (y >> 1) * uvW;
    for (let x = 0; x < w; x += 2) {
      const p00 = (srcRow0 + x) << 2;
      const p01 = p00 + 4;
      const p10 = (srcRow1 + x) << 2;
      const p11 = p10 + 4;

      const r00 = rgba[p00];
      const g00 = rgba[p00 + 1];
      const b00 = rgba[p00 + 2];
      const r01 = rgba[p01];
      const g01 = rgba[p01 + 1];
      const b01 = rgba[p01 + 2];
      const r10 = rgba[p10];
      const g10 = rgba[p10 + 1];
      const b10 = rgba[p10 + 2];
      const r11 = rgba[p11];
      const g11 = rgba[p11 + 1];
      const b11 = rgba[p11 + 2];

      const y00 = (11966 * r00 + 40254 * g00 + 4064 * b00 + 1081344) >> 16;
      const y01 = (11966 * r01 + 40254 * g01 + 4064 * b01 + 1081344) >> 16;
      const y10 = (11966 * r10 + 40254 * g10 + 4064 * b10 + 1081344) >> 16;
      const y11 = (11966 * r11 + 40254 * g11 + 4064 * b11 + 1081344) >> 16;

      out[dstRow0 + x] = y00 < 16 ? 16 : y00 > 235 ? 235 : y00;
      out[dstRow0 + x + 1] = y01 < 16 ? 16 : y01 > 235 ? 235 : y01;
      out[dstRow1 + x] = y10 < 16 ? 16 : y10 > 235 ? 235 : y10;
      out[dstRow1 + x + 1] = y11 < 16 ? 16 : y11 > 235 ? 235 : y11;

      const ra = (r00 + r01 + r10 + r11 + 2) >> 2;
      const ga = (g00 + g01 + g10 + g11 + 2) >> 2;
      const ba = (b00 + b01 + b10 + b11 + 2) >> 2;
      const cb = (-6596 * ra - 22189 * ga + 28785 * ba + 8421376) >> 16;
      const cr = (28784 * ra - 26145 * ga - 2639 * ba + 8421376) >> 16;
      const uvIdx = uvRow + (x >> 1);
      out[uOff + uvIdx] = cb < 16 ? 16 : cb > 240 ? 240 : cb;
      out[vOff + uvIdx] = cr < 16 ? 16 : cr > 240 ? 240 : cr;
    }
  }
  return out;
}

/** Build a fast-start ISO-BMFF MP4 file (`ftyp` + `moov` + `mdat`) from encoded H.264 (AVCC) and optional AAC chunks. */
export function muxMp4FromEncodedChunks(input: Mp4MuxInput): Uint8Array {
  const movieTimescale = input.videoTimescale;
  const videoDurations = input.videoChunks.map((c) => Math.max(1, Math.round(c.durationTicks)));
  const videoTotalTicks = videoDurations.reduce((s, d) => s + d, 0);
  const videoSizes = input.videoChunks.map((c) => c.data.byteLength);
  const keyIndices: number[] = [];
  for (let i = 0; i < input.videoChunks.length; i++) {
    if (input.videoChunks[i].isKey) keyIndices.push(i + 1);
  }
  if (keyIndices.length === 0 && input.videoChunks.length > 0) keyIndices.push(1);

  const hasAudio = Boolean(input.audio && input.audio.chunks.length > 0);
  const audioSampleRate = input.audio?.sampleRate ?? 48000;
  const audioDurations = hasAudio
    ? input.audio!.chunks.map((c) => Math.max(1, Math.round(c.durationSamples)))
    : [];
  const audioTotalSamples = audioDurations.reduce((s, d) => s + d, 0);
  const audioSizes = hasAudio ? input.audio!.chunks.map((c) => c.data.byteLength) : [];
  const audioDurationMovieTicks = hasAudio
    ? Math.round((audioTotalSamples / audioSampleRate) * movieTimescale)
    : 0;
  const movieDuration = Math.max(videoTotalTicks, audioDurationMovieTicks, 1);

  const ftyp = mp4Box(
    'ftyp',
    asciiBytes('isom'),
    u32be(512),
    asciiBytes('isom'),
    asciiBytes('iso2'),
    asciiBytes('avc1'),
    asciiBytes('mp41'),
  );

  // Compute relative byte offsets of every chunk inside mdat payload
  const videoRelOffsets: number[] = [];
  let cursor = 0;
  for (let i = 0; i < videoSizes.length; i++) {
    videoRelOffsets.push(cursor);
    cursor += videoSizes[i];
  }
  const audioRelOffsets: number[] = [];
  for (let i = 0; i < audioSizes.length; i++) {
    audioRelOffsets.push(cursor);
    cursor += audioSizes[i];
  }

  const buildMoov = (mdatDataOffset: number): Uint8Array => {
    const mvhd = mp4FullBox(
      'mvhd',
      0,
      0,
      u32be(0), // creation_time
      u32be(0), // modification_time
      u32be(movieTimescale),
      u32be(movieDuration),
      u32be(0x00010000), // rate 1.0
      u16be(0x0100), // volume 1.0
      new Uint8Array(10), // reserved
      buildIdentityMatrix(),
      new Uint8Array(24), // pre_defined
      u32be(hasAudio ? 3 : 2), // next_track_ID
    );

    // --- Video track ---
    const tkhdV = mp4FullBox(
      'tkhd',
      0,
      3,
      u32be(0),
      u32be(0),
      u32be(1), // track_ID
      u32be(0),
      u32be(videoTotalTicks),
      new Uint8Array(8),
      u16be(0),
      u16be(0),
      u16be(0),
      u16be(0),
      buildIdentityMatrix(),
      u32be((input.width & 0xffff) << 16),
      u32be((input.height & 0xffff) << 16),
    );
    const mdhdV = mp4FullBox(
      'mdhd',
      0,
      0,
      u32be(0),
      u32be(0),
      u32be(movieTimescale),
      u32be(videoTotalTicks),
      u16be(0x55c4), // 'und'
      u16be(0),
    );
    const hdlrV = mp4FullBox(
      'hdlr',
      0,
      0,
      u32be(0),
      asciiBytes('vide'),
      new Uint8Array(12),
      asciiBytes('VideoHandler\0'),
    );
    const vmhd = mp4FullBox('vmhd', 0, 1, new Uint8Array(8));

    const avc1Header = new Uint8Array(78);
    const avcDv = new DataView(avc1Header.buffer);
    avcDv.setUint16(6, 1, false); // data_reference_index
    avcDv.setUint16(24, input.width, false);
    avcDv.setUint16(26, input.height, false);
    avcDv.setUint32(28, 0x00480000, false); // 72 dpi
    avcDv.setUint32(32, 0x00480000, false);
    avcDv.setUint16(40, 1, false); // frame_count
    avcDv.setUint16(74, 0x0018, false); // depth 24
    avcDv.setInt16(76, -1, false);
    const avcCBox = mp4Box('avcC', input.avcC);
    const avc1Box = input.colorSpace
      ? mp4Box('avc1', avc1Header, avcCBox, buildColrNclxBox(input.colorSpace))
      : mp4Box('avc1', avc1Header, avcCBox);
    const stsdV = mp4FullBox('stsd', 0, 0, u32be(1), avc1Box);
    const stblV = mp4Box(
      'stbl',
      stsdV,
      buildStts(videoDurations),
      buildStss(keyIndices),
      buildStscSingleSampleChunks(),
      buildStsz(videoSizes),
      buildStco(videoRelOffsets.map((o) => mdatDataOffset + o)),
    );
    const minfV = mp4Box('minf', vmhd, buildDinf(), stblV);
    const mdiaV = mp4Box('mdia', mdhdV, hdlrV, minfV);
    const trakV = mp4Box('trak', tkhdV, mdiaV);

    if (!hasAudio || !input.audio) {
      return mp4Box('moov', mvhd, trakV);
    }

    // --- Audio track ---
    const tkhdA = mp4FullBox(
      'tkhd',
      0,
      3,
      u32be(0),
      u32be(0),
      u32be(2),
      u32be(0),
      u32be(audioDurationMovieTicks),
      new Uint8Array(8),
      u16be(0),
      u16be(0),
      u16be(0x0100), // volume 1.0
      u16be(0),
      buildIdentityMatrix(),
      u32be(0),
      u32be(0),
    );
    const mdhdA = mp4FullBox(
      'mdhd',
      0,
      0,
      u32be(0),
      u32be(0),
      u32be(audioSampleRate),
      u32be(audioTotalSamples),
      u16be(0x55c4),
      u16be(0),
    );
    const hdlrA = mp4FullBox(
      'hdlr',
      0,
      0,
      u32be(0),
      asciiBytes('soun'),
      new Uint8Array(12),
      asciiBytes('SoundHandler\0'),
    );
    const smhd = mp4FullBox('smhd', 0, 0, new Uint8Array(4));
    const mp4aHeader = new Uint8Array(28);
    const aDv = new DataView(mp4aHeader.buffer);
    aDv.setUint16(6, 1, false); // data_reference_index
    aDv.setUint16(16, input.audio.channels, false);
    aDv.setUint16(18, 16, false); // sampleSize
    aDv.setUint32(24, (audioSampleRate & 0xffff) << 16, false);
    const esds = buildEsdsBox(input.audio.audioSpecificConfig, input.audio.bitrate);
    const mp4aBox = mp4Box('mp4a', mp4aHeader, esds);
    const stsdA = mp4FullBox('stsd', 0, 0, u32be(1), mp4aBox);
    const stblA = mp4Box(
      'stbl',
      stsdA,
      buildStts(audioDurations),
      buildStscSingleSampleChunks(),
      buildStsz(audioSizes),
      buildStco(audioRelOffsets.map((o) => mdatDataOffset + o)),
    );
    const minfA = mp4Box('minf', smhd, buildDinf(), stblA);
    const mdiaA = mp4Box('mdia', mdhdA, hdlrA, minfA);
    const trakA = mp4Box('trak', tkhdA, mdiaA);
    return mp4Box('moov', mvhd, trakV, trakA);
  };

  // Pass 1: measure moov size -> compute exact mdat payload offset -> Pass 2: finalize stco offsets
  const moovDry = buildMoov(0);
  const mdatDataOffset = ftyp.byteLength + moovDry.byteLength + 8;
  const moov = buildMoov(mdatDataOffset);

  const mdatHeader = new Uint8Array(8);
  new DataView(mdatHeader.buffer).setUint32(0, (8 + cursor) >>> 0, false);
  mdatHeader.set(asciiBytes('mdat'), 4);

  const parts: Uint8Array[] = [ftyp, moov, mdatHeader];
  for (let i = 0; i < input.videoChunks.length; i++) parts.push(input.videoChunks[i].data);
  if (hasAudio && input.audio) {
    for (let i = 0; i < input.audio.chunks.length; i++) parts.push(input.audio.chunks[i].data);
  }
  return concatBytes(parts);
}

async function pickSupportedAvcConfig(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined') return null;
  const codecs = ['avc1.640028', 'avc1.640033', 'avc1.4d0028', 'avc1.42001f', 'avc1.42e01f'];
  for (const codec of codecs) {
    const cfg: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      latencyMode: 'realtime',
      avc: { format: 'avc' },
    };
    try {
      const sup = await VideoEncoder.isConfigSupported(cfg);
      if (sup.supported) return sup.config ?? cfg;
    } catch {
      /* try next profile */
    }
  }
  return null;
}

async function encodeAudioBufferToAac(
  audioBuffer: AudioBuffer,
  durationSec: number,
  signal?: AbortSignal,
): Promise<Mp4MuxInput['audio'] | undefined> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return undefined;
  const sampleRate = audioBuffer.sampleRate;
  const channels = Math.max(1, Math.min(2, audioBuffer.numberOfChannels));
  const bitrate = 128_000;
  let cfg: AudioEncoderConfig = { codec: 'mp4a.40.2', sampleRate, numberOfChannels: channels, bitrate };
  try {
    const sup = await AudioEncoder.isConfigSupported(cfg);
    if (!sup.supported) return undefined;
    cfg = sup.config ?? cfg;
  } catch {
    return undefined;
  }

  const chunks: EncodedAudioChunkInput[] = [];
  let ascBytes: Uint8Array | null = null;
  let encError: unknown = null;

  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      if (!ascBytes && meta?.decoderConfig?.description) {
        ascBytes = copyBufferSourceToU8(meta.decoderConfig.description);
      }
      const buf = new Uint8Array(chunk.byteLength);
      chunk.copyTo(buf);
      const durSamples = chunk.duration
        ? Math.max(1, Math.round((chunk.duration * sampleRate) / 1_000_000))
        : 1024;
      chunks.push({ data: buf, durationSamples: durSamples });
    },
    error: (err) => {
      encError = err;
    },
  });
  encoder.configure(cfg);

  const totalSamples = Math.min(audioBuffer.length, Math.max(1024, Math.round(durationSec * sampleRate)));
  const blockFrames = 4096;
  const chData: Float32Array[] = [];
  for (let ch = 0; ch < channels; ch++) {
    chData.push(audioBuffer.getChannelData(Math.min(ch, audioBuffer.numberOfChannels - 1)));
  }

  try {
    for (let offset = 0; offset < totalSamples; offset += blockFrames) {
      signal?.throwIfAborted();
      if (encError) throw encError;
      const n = Math.min(blockFrames, totalSamples - offset);
      const planar = new Float32Array(n * channels);
      for (let ch = 0; ch < channels; ch++) {
        planar.set(chData[ch].subarray(offset, offset + n), ch * n);
      }
      const data = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: n,
        numberOfChannels: channels,
        timestamp: Math.round((offset * 1_000_000) / sampleRate),
        data: planar,
      });
      encoder.encode(data);
      data.close();
    }
    await encoder.flush();
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  if (encError) throw encError;
  if (chunks.length === 0) return undefined;

  return {
    sampleRate,
    channels,
    bitrate,
    audioSpecificConfig: ascBytes ?? buildAudioSpecificConfig(sampleRate, channels),
    chunks,
  };
}

async function encodeViaMediaRecorderFallback(
  opts: BrowserCardMp4Options,
): Promise<{ blob: Blob; mimeType: string; extension: 'mp4' | 'webm' }> {
  if (typeof MediaRecorder === 'undefined' || typeof opts.canvas.captureStream !== 'function') {
    throw new Error('当前浏览器不支持本地视频编码（缺少 WebCodecs 与 MediaRecorder），请使用新版 Chrome / Edge 浏览器。');
  }
  const candidates: Array<{ mime: string; ext: 'mp4' | 'webm' }> = [
    { mime: 'video/mp4;codecs=avc1,mp4a.40.2', ext: 'mp4' },
    { mime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
  ];
  const picked = candidates.find((c) => MediaRecorder.isTypeSupported(c.mime)) ?? { mime: 'video/webm', ext: 'webm' as const };

  const videoStream = opts.canvas.captureStream(opts.fps);
  let audioCtx: AudioContext | null = null;
  let audioSrc: AudioBufferSourceNode | null = null;
  const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];

  if (opts.audioBuffer && typeof AudioContext !== 'undefined') {
    audioCtx = new AudioContext({ sampleRate: opts.audioBuffer.sampleRate });
    const dest = audioCtx.createMediaStreamDestination();
    audioSrc = audioCtx.createBufferSource();
    audioSrc.buffer = opts.audioBuffer;
    audioSrc.connect(dest);
    tracks.push(...dest.stream.getAudioTracks());
  }

  const combined = new MediaStream(tracks);
  const recorder = new MediaRecorder(combined, {
    mimeType: picked.mime,
    videoBitsPerSecond: Math.max(2_500_000, Math.min(10_000_000, Math.round(opts.width * opts.height * opts.fps * 0.14))),
  });
  const blobs: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) blobs.push(ev.data);
  };
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(new Error('浏览器 MediaRecorder 视频录制失败。'));
  });

  recorder.start(100);
  if (audioCtx && audioSrc) {
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    audioSrc.start(0, 0, opts.durationSec);
  }
  const frameIntervalMs = 1000 / Math.max(1, opts.fps);
  const t0 = performance.now();
  try {
    for (let i = 0; i < opts.totalFrames; i++) {
      opts.signal?.throwIfAborted();
      opts.onProgress?.(((i + 1) / opts.totalFrames) * 0.92, `正在录制动态画面帧 ${i + 1} / ${opts.totalFrames}…`);
      await opts.renderFrame(i, (i / Math.max(1, opts.totalFrames)) * opts.durationSec);
      const targetMs = (i + 1) * frameIntervalMs;
      const waitMs = targetMs - (performance.now() - t0);
      if (waitMs > 4) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }
  } finally {
    try {
      audioSrc?.stop();
    } catch {
      /* already stopped */
    }
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped.catch(() => {});
    videoStream.getTracks().forEach((tr) => tr.stop());
    await audioCtx?.close().catch(() => {});
  }
  opts.onProgress?.(1, '视频封装完成');
  return {
    blob: new Blob(blobs, { type: picked.ext === 'mp4' ? 'video/mp4' : 'video/webm' }),
    mimeType: picked.ext === 'mp4' ? 'video/mp4' : 'video/webm',
    extension: picked.ext,
  };
}

export async function encodeBrowserCardMp4(
  opts: BrowserCardMp4Options,
): Promise<{ blob: Blob; mimeType: 'video/mp4' | 'video/webm'; extension: 'mp4' | 'webm' }> {
  const width = Math.max(2, opts.width & ~1);
  const height = Math.max(2, opts.height & ~1);
  const fps = Math.max(1, opts.fps);
  const bitrate = Math.max(2_500_000, Math.min(12_000_000, Math.round(width * height * fps * 0.14)));

  const avcConfig = await pickSupportedAvcConfig(width, height, fps, bitrate);
  if (!avcConfig || typeof VideoFrame === 'undefined') {
    const fb = await encodeViaMediaRecorderFallback(opts);
    return {
      blob: fb.blob,
      mimeType: fb.extension === 'mp4' ? 'video/mp4' : 'video/webm',
      extension: fb.extension,
    };
  }

  const videoTimescale = 90_000;
  const ticksPerFrame = Math.round(videoTimescale / fps);
  const videoChunks: EncodedVideoChunkInput[] = [];
  let avcC: Uint8Array | null = null;
  let encodedColorSpace: VideoColorSpaceInit | null = null;
  let encError: unknown = null;

  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (!avcC && meta?.decoderConfig?.description) {
        avcC = copyBufferSourceToU8(meta.decoderConfig.description);
      }
      if (!encodedColorSpace && meta?.decoderConfig?.colorSpace) {
        const cs = meta.decoderConfig.colorSpace;
        encodedColorSpace = {
          primaries: cs.primaries ?? undefined,
          transfer: cs.transfer ?? undefined,
          matrix: cs.matrix ?? undefined,
          fullRange: cs.fullRange ?? undefined,
        };
      }
      const buf = new Uint8Array(chunk.byteLength);
      chunk.copyTo(buf);
      videoChunks.push({
        data: buf,
        durationTicks: ticksPerFrame,
        isKey: chunk.type === 'key',
      });
    },
    error: (err) => {
      encError = err;
    },
  });
  encoder.configure(avcConfig);

  const readCtx = opts.canvas.getContext('2d', { willReadFrequently: true });
  const i420Buffer = readCtx ? new Uint8Array(width * height + (width >> 1) * (height >> 1) * 2) : null;
  let usedI420Tv = false;

  try {
    const keyInterval = Math.max(12, fps * 2);
    for (let i = 0; i < opts.totalFrames; i++) {
      opts.signal?.throwIfAborted();
      if (encError) throw encError;
      opts.onProgress?.(((i + 1) / opts.totalFrames) * 0.82, `正在本地编码 MP4 帧 ${i + 1} / ${opts.totalFrames}…`);
      const t = (i / Math.max(1, opts.totalFrames)) * opts.durationSec;
      await opts.renderFrame(i, t);
      const timestamp = Math.round((i * 1_000_000) / fps);
      const duration = Math.round(1_000_000 / fps);
      let frame: VideoFrame;
      if (readCtx && i420Buffer && opts.canvas.width >= width && opts.canvas.height >= height) {
        const rgba = readCtx.getImageData(0, 0, width, height).data;
        rgbaToI420Bt709Tv(rgba, width, height, i420Buffer);
        frame = new VideoFrame(i420Buffer, {
          format: 'I420',
          codedWidth: width,
          codedHeight: height,
          timestamp,
          duration,
          colorSpace: {
            primaries: 'bt709',
            transfer: 'bt709',
            matrix: 'bt709',
            fullRange: false,
          },
        });
        usedI420Tv = true;
      } else {
        frame = new VideoFrame(opts.canvas, { timestamp, duration });
      }
      encoder.encode(frame, { keyFrame: i === 0 || i % keyInterval === 0 });
      frame.close();
      while (encoder.encodeQueueSize > 8) {
        opts.signal?.throwIfAborted();
        if (encError) throw encError;
        if (encoder.state === 'closed') {
          throw new Error('浏览器视频编码器已意外关闭。');
        }
        await new Promise((resolve) => setTimeout(resolve, 6));
      }
    }
    opts.onProgress?.(0.86, '正在完成 H.264 视频编码…');
    await encoder.flush();
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  if (encError) throw encError;
  if (!avcC || videoChunks.length === 0) {
    throw new Error('浏览器 H.264 编码器未返回有效的 avcC 配置或视频帧。');
  }

  let audioMux: Mp4MuxInput['audio'];
  if (opts.audioBuffer) {
    opts.onProgress?.(0.91, '正在编码同步 AAC 音轨…');
    audioMux = await encodeAudioBufferToAac(opts.audioBuffer, opts.durationSec, opts.signal);
  }

  const muxColorSpace = resolveMp4ColorSpace(
    encodedColorSpace,
    usedI420Tv
      ? BT709_TV_COLOR_SPACE
      : { primaries: 1, transfer: 13, matrix: 1, fullRange: true },
  );

  opts.onProgress?.(0.96, '正在封装 MP4 视频文件…');
  const mp4Bytes = muxMp4FromEncodedChunks({
    width,
    height,
    videoTimescale,
    avcC,
    colorSpace: muxColorSpace,
    videoChunks,
    audio: audioMux,
  });
  opts.onProgress?.(1, 'MP4 编码完成');
  return {
    blob: new Blob([mp4Bytes.buffer as ArrayBuffer], { type: 'video/mp4' }),
    mimeType: 'video/mp4',
    extension: 'mp4',
  };
}
