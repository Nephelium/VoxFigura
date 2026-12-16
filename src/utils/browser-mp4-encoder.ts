/**
 * Pure-browser ISO-BMFF MP4 (Fast-Start H.264 + AAC) muxer and WebCodecs encoder.
 * Shared by Phonetic Card animated export and Studio static-web movie export.
 * Zero external dependencies and zero backend/FFmpeg requirement.
 */

export interface BrowserMp4EncodeOptions {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  totalFrames: number;
  bitrate?: number;
  audioBuffer?: AudioBuffer | null;
  /** Fall back to real-time MediaRecorder when WebCodecs H.264 is unavailable (default false). */
  allowMediaRecorderFallback?: boolean;
  /** Fail explicitly if audioBuffer is supplied but WebCodecs AAC encoding is unavailable. */
  requireAudioWhenProvided?: boolean;
  renderFrame: (frameIndex: number, timeSec: number) => Promise<void>;
  onProgress?: (ratio01: number, text: string) => void;
  onEncoder?: (label: string) => void;
  signal?: AbortSignal;
}

export interface BrowserMp4EncodeResult {
  blob: Blob;
  mimeType: 'video/mp4' | 'video/webm';
  extension: 'mp4' | 'webm';
}

export interface BrowserMp4ProbeResult {
  supported: boolean;
  videoConfig: VideoEncoderConfig | null;
  audioAacSupported: boolean;
  label: string;
  reason?: string;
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

const MAX_32BIT_MP4_PAYLOAD_BYTES = 0xf000_0000;
const BROWSER_WEBCODECS_H264_LABEL = '浏览器 WebCodecs · H.264';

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
  if (cursor > MAX_32BIT_MP4_PAYLOAD_BYTES) {
    throw new Error('视频体积超出浏览器单文件封装上限，请缩短导出区间、降低帧率或改用桌面版导出。');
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

/**
 * Select ordered H.264 (AVC) codec strings whose level satisfies the target macroblock rate.
 * 1080p@30 fits Level 4.0 (`avc1.640028`), whereas 1080p@60 requires Level 4.2 (`avc1.64002a`) or 5.1 (`avc1.640033`).
 */
export function selectAvcCodecCandidates(width: number, height: number, fps: number): readonly string[] {
  const w = Math.max(2, width & ~1);
  const h = Math.max(2, height & ~1);
  const safeFps = Math.max(1, fps);
  const mbPerFrame = Math.ceil(w / 16) * Math.ceil(h / 16);
  const mbPerSec = mbPerFrame * safeFps;

  if (mbPerFrame > 8_704 || mbPerSec > 522_240) {
    return ['avc1.640033', 'avc1.4d0033', 'avc1.42e033', 'avc1.64002a'];
  }
  if (mbPerFrame > 8_192 || mbPerSec > 245_760) {
    return ['avc1.64002a', 'avc1.640033', 'avc1.4d002a', 'avc1.4d0033', 'avc1.42e02a', 'avc1.42002a'];
  }
  return ['avc1.640028', 'avc1.64002a', 'avc1.640033', 'avc1.4d0028', 'avc1.4d002a', 'avc1.42e01f', 'avc1.42001f'];
}

export function defaultBrowserMp4Bitrate(width: number, height: number, fps: number): number {
  const w = Math.max(2, width & ~1);
  const h = Math.max(2, height & ~1);
  return Math.max(2_500_000, Math.min(12_000_000, Math.round(w * h * Math.max(1, fps) * 0.14)));
}

async function pickSupportedAvcConfig(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined') return null;
  const codecs = selectAvcCodecCandidates(width, height, fps);
  for (const codec of codecs) {
    const cfg: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      // Realtime mode disables B-frames so DTS === PTS matches our stts-only ISO-BMFF muxer.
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

async function pickSupportedAacConfig(
  sampleRate: number,
  channels: number,
): Promise<AudioEncoderConfig | null> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return null;
  const ch = Math.max(1, Math.min(2, channels));
  const bitrates = ch >= 2 ? [192_000, 128_000] : [128_000, 96_000];
  for (const bitrate of bitrates) {
    const cfg: AudioEncoderConfig = {
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels: ch,
      bitrate,
    };
    try {
      const sup = await AudioEncoder.isConfigSupported(cfg);
      if (sup.supported) return sup.config ?? cfg;
    } catch {
      /* try next bitrate */
    }
  }
  return null;
}

/** Probe whether the current browser can encode H.264 (and AAC) MP4 locally via WebCodecs. */
export async function probeBrowserMp4Encoder(
  width: number,
  height: number,
  fps: number,
  audioSampleRate = 48_000,
  audioChannels = 2,
): Promise<BrowserMp4ProbeResult> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return {
      supported: false,
      videoConfig: null,
      audioAacSupported: false,
      label: '',
      reason: '当前浏览器缺少 WebCodecs 编码支持，请改用新版 Chrome / Edge，或改选 WebM 导出',
    };
  }
  const w = Math.max(2, width & ~1);
  const h = Math.max(2, height & ~1);
  const safeFps = Math.max(1, fps);
  const bitrate = defaultBrowserMp4Bitrate(w, h, safeFps);
  const [videoConfig, audioConfig] = await Promise.all([
    pickSupportedAvcConfig(w, h, safeFps, bitrate),
    pickSupportedAacConfig(audioSampleRate, audioChannels),
  ]);
  if (!videoConfig) {
    return {
      supported: false,
      videoConfig: null,
      audioAacSupported: Boolean(audioConfig),
      label: '',
      reason: '当前浏览器缺少 H.264 视频编码支持，请改用新版 Chrome / Edge，或改选 WebM 导出',
    };
  }
  return {
    supported: true,
    videoConfig,
    audioAacSupported: Boolean(audioConfig),
    label: BROWSER_WEBCODECS_H264_LABEL,
  };
}

async function encodeAudioBufferToAac(
  audioBuffer: AudioBuffer,
  durationSec: number,
  signal?: AbortSignal,
): Promise<Mp4MuxInput['audio'] | undefined> {
  const sampleRate = audioBuffer.sampleRate;
  const channels = Math.max(1, Math.min(2, audioBuffer.numberOfChannels));
  const cfg = await pickSupportedAacConfig(sampleRate, channels);
  if (!cfg) return undefined;
  const bitrate = cfg.bitrate ?? (channels >= 2 ? 192_000 : 128_000);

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
      while (encoder.encodeQueueSize > 16) {
        signal?.throwIfAborted();
        if (encError) throw encError;
        if (encoder.state === 'closed') {
          throw new Error('浏览器音频编码器已意外关闭。');
        }
        await new Promise((resolve) => setTimeout(resolve, 4));
      }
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

export async function encodeViaMediaRecorderFallback(
  opts: BrowserMp4EncodeOptions,
): Promise<BrowserMp4EncodeResult> {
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
    videoBitsPerSecond: opts.bitrate ?? defaultBrowserMp4Bitrate(opts.width, opts.height, opts.fps),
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

/** Encode rendered Canvas frames and an optional AudioBuffer directly into an ISO-BMFF MP4 Blob in the browser. */
export async function encodeBrowserMp4(opts: BrowserMp4EncodeOptions): Promise<BrowserMp4EncodeResult> {
  const width = Math.max(2, opts.width & ~1);
  const height = Math.max(2, opts.height & ~1);
  const fps = Math.max(1, opts.fps);
  const bitrate = opts.bitrate ?? defaultBrowserMp4Bitrate(width, height, fps);

  const avcConfig = await pickSupportedAvcConfig(width, height, fps, bitrate);
  if (!avcConfig || typeof VideoFrame === 'undefined') {
    if (opts.allowMediaRecorderFallback) {
      return await encodeViaMediaRecorderFallback(opts);
    }
    throw new Error('当前浏览器缺少 WebCodecs H.264 编码支持，请改用新版 Chrome / Edge，或改选 WebM 导出。');
  }

  if (opts.audioBuffer && opts.requireAudioWhenProvided) {
    const aacSupported = await pickSupportedAacConfig(
      opts.audioBuffer.sampleRate,
      Math.max(1, Math.min(2, opts.audioBuffer.numberOfChannels)),
    );
    if (!aacSupported) {
      throw new Error('当前浏览器缺少 AAC 音频编码支持，含音轨成片请改选 WebM 或使用桌面版导出。');
    }
  }

  opts.onEncoder?.(BROWSER_WEBCODECS_H264_LABEL);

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
    if (!audioMux && opts.requireAudioWhenProvided) {
      throw new Error('浏览器 AAC 音频编码未产出有效音轨，请改选 WebM 或使用桌面版导出。');
    }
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
