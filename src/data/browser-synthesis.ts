import { assertValidF0Hz, checkRange, SAMPLE_RATE_HZ, TRACT_PARAM_LIMITS } from '@vocalcut/core';
import { prepareBrowserVocoder, renderBrowserVocoder, streamBrowserVocoder } from './browser-vocoder';
import {
  createBrowserVocoderStreamAudio, resampleVocoderSample, VOCODER_HOP_48K,
  type BrowserSynthesisChunk,
} from './browser-vocoder-audio';
import { browserModelBytes, browserModelCatalog } from './browser-models';
import { trackForegroundModelAction } from './browser-model-activity';
import { M27_LIMITS, M27_TRACT_INDICES, TRACT_NAMES } from './browser-m27';
import type { BrowserArticulation, BrowserArticulationSpan } from './browser-ipa2tract';
import { DEFAULT_FEMALE_SPEAKER_ID, speakerReferenceId } from './synthesis-speaker';
import { applyPeakAudioGain } from './voice-renderer';

const SPEAKER_WIDTH = 512;
const CONTROL_TOLERANCE = 1e-6;
const EDGE_FRAMES = 4;
const HIGH_PASS_48K = [0.9975963318521173, -1.9951926637042345, 0.9975963318521173, -1.9951868860753246, 0.9951984413331454];

export type { BrowserSynthesisChunk } from './browser-vocoder-audio';

interface Controls {
  pressure: number[];
  sampleCount: number;
  stepSamples: number;
  rows: number[][];
}

export interface BrowserSynthesisResult {
  buffer: AudioBuffer;
  rows: number[][];
  modelMs: number;
  customSpeaker: boolean;
  articulation?: BrowserArticulation['metadata'];
  ignoredGeometryFields?: string[];
  chunkStats?: { total_chunks: number; cache_hits: number; parallel_workers: number; wall_ms?: number };
}

function validatedControl(value: unknown, [low, high]: readonly [number, number], field: string): number {
  const valid = checkRange(value as number, [low - CONTROL_TOLERANCE, high + CONTROL_TOLERANCE], field);
  if (!valid.ok) {
    const nominal = checkRange(value as number, [low, high], field);
    throw new Error(nominal.ok ? field + ' 不是有限数值。' : nominal.error.hint);
  }
  return Math.max(low, Math.min(high, valid.value));
}

function nonDefaultGeometry(payload: Record<string, unknown>): string[] {
  const fields = [
    'lip_width_frames', 'larynx_height_frames', 'manual_root', 'manual_root_frames',
    'tongue_shape', 'lip_shape', 'tongue_shape_frames', 'lip_shape_frames',
  ];
  const changed = (value: unknown, normal: number): boolean => {
    if (Array.isArray(value)) return value.some((item) => changed(item, normal));
    if (typeof value === 'boolean') return value;
    return typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value - normal) > 1e-7 + normal * 1e-5;
  };
  return fields.filter((field) => payload[field] !== undefined && payload[field] !== null
    && changed(payload[field], field === 'lip_width_frames' ? 1 : 0));
}

function inputRows(payload: Record<string, unknown>): Controls {
  const { speaker, f0_hz: f0, pressure_pa: pressure, tract_frames: tract, glottis_frames: glottis } = payload;
  if (speaker !== undefined && speaker !== 'JD2' && speaker !== 'JD2-2D') {
    throw new Error('Tract2Vox-Lite 使用 JD2 构型。W02 或 M01 需要 VTL 2.4 物理合成。');
  }
  const stepHz = payload.step_hz ?? 200;
  if (stepHz !== 50 && stepHz !== 100 && stepHz !== 200) throw new Error('控制轨需要 50、100 或 200 Hz。');
  if (!Array.isArray(f0) || !Array.isArray(pressure) || !Array.isArray(tract) || !Array.isArray(glottis)) {
    throw new Error('控制轨缺少基频、气压、声道或声门帧。');
  }
  const count = f0.length;
  const maxCount = 60 * stepHz;
  if (count < 1 || count > maxCount || pressure.length !== count || tract.length !== count || glottis.length !== count) {
    throw new Error('单次 Tract2Vox-Lite 合成需提供等长控制轨，时长上限为 60 秒。');
  }
  const stepSamples = SAMPLE_RATE_HZ / stepHz;
  const sampleCount = payload.sample_count ?? count * stepSamples;
  if (typeof sampleCount !== 'number' || !Number.isInteger(sampleCount)
      || sampleCount <= (count - 1) * stepSamples || sampleCount > count * stepSamples) {
    throw new Error('采样数与控制轨时长不一致。');
  }
  const source = new Array<number[]>(count);
  const glottisColumns = Array.isArray(glottis[0]) ? glottis[0].length : 0;
  for (let i = 0; i < count; i++) {
    const tr = tract[i];
    const gl = glottis[i];
    if (!Array.isArray(tr) || tr.length !== 19 || !Array.isArray(gl)
      || gl.length !== glottisColumns || (gl.length !== 7 && gl.length !== 8)) {
      throw new Error('Tract2Vox-Lite 声道帧需要 19 维，非基频和气压声门帧需要 7 或 8 维。');
    }
    const tractControls = TRACT_NAMES.map((name, j) => validatedControl(tr[j], TRACT_PARAM_LIMITS[name], 'tract_frames[' + i + '][' + name + ']'));
    const sourceRow = [
      ...M27_TRACT_INDICES.map((j) => tractControls[j]), f0[i], pressure[i],
      ...gl.slice(0, 7), gl.length === 8 ? gl[7] : payload.shimmer ?? 0,
    ];
    source[i] = sourceRow.map((value, j) => {
      if (j < 17) return value as number;
      if (j !== 17) return validatedControl(value, M27_LIMITS[j], j === 18 ? 'pressure_pa' : 'glottis_frames');
      const valid = assertValidF0Hz('f0_hz', value as number);
      if (!valid.ok) throw new Error(valid.error.hint);
      return valid.value;
    });
  }
  const ratio = stepHz / 50;
  const rows = Array.from({ length: Math.ceil(count / ratio) }, (_, frame) => {
    const group = Array.from({ length: ratio }, (_, offset) => source[Math.min(count - 1, frame * ratio + offset)]);
    const row = group[0].map((_, col) => group.reduce((sum, values) => sum + values[col], 0) / ratio);
    const sorted = group.map((item) => item[18]).sort((a, b) => a - b);
    row[18] = (sorted[Math.floor((ratio - 1) / 2)] + sorted[Math.floor(ratio / 2)]) / 2;
    return row;
  });
  for (const col of [5, 6, 11]) {
    const changing: { frame: number; lo: number; hi: number }[] = [];
    for (let frame = 0; frame < rows.length; frame++) {
      const values = Array.from({ length: ratio }, (_, offset) => source[Math.min(count - 1, frame * ratio + offset)][col]);
      const lo = Math.min(...values);
      const hi = Math.max(...values);
      if (hi - lo >= 0.25) changing.push({ frame, lo, hi });
    }
    if (changing.length >= 3) changing.forEach(({ frame, lo, hi }, i) => { rows[frame][col] = i % 2 ? lo : hi; });
  }
  return { rows, pressure: source.map((row) => row[18]), stepSamples, sampleCount };
}

function float32LE(bytes: Uint8Array): Float32Array {
  if (bytes.byteLength % 4 !== 0) throw new Error('浮点模型资源长度无效。');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Float32Array.from({ length: bytes.byteLength / 4 }, (_, i) => view.getFloat32(i * 4, true));
}

function b64Bytes(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (byte) => byte.charCodeAt(0));
}

function normalizeEmbedding(values: Float32Array): Float32Array {
  const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
  if (values.length !== SPEAKER_WIDTH || !Number.isFinite(norm) || norm < 1e-6) {
    throw new Error('参考声纹需要有效的 512 维嵌入。');
  }
  return values.map((value) => value / norm);
}

async function readSpeakerEmbeddingAsset(assetId: 'synthesis-preview-embedding' | 'synthesis-female-embedding'): Promise<Float32Array> {
  const bytes = await browserModelBytes(assetId);
  if (bytes.length === SPEAKER_WIDTH * 4) return normalizeEmbedding(float32LE(bytes));
  const profile = JSON.parse(new TextDecoder().decode(bytes)) as {
    embedding?: number[];
    embedding_fp32_b64?: string;
    embedding_fp16_b64?: string;
  };
  if (profile.embedding_fp16_b64) {
    const raw = b64Bytes(profile.embedding_fp16_b64);
    const view = new DataView(raw.buffer);
    return normalizeEmbedding(Float32Array.from({ length: raw.length / 2 }, (_, i) => {
      const half = view.getUint16(i * 2, true);
      const exponent = (half >> 10) & 31;
      const fraction = (half & 1023) / 1024;
      const sign = half & 0x8000 ? -1 : 1;
      if (exponent === 31) return NaN;
      return sign * 2 ** (exponent ? exponent - 15 : -14) * (fraction + (exponent ? 1 : 0));
    }));
  }
  if (profile.embedding_fp32_b64) return normalizeEmbedding(float32LE(b64Bytes(profile.embedding_fp32_b64)));
  return normalizeEmbedding(Float32Array.from(profile.embedding ?? []));
}

let previewEmbedding: Promise<Float32Array> | undefined;
let femaleEmbedding: Promise<Float32Array> | undefined;

async function speakerEmbedding(payload: Record<string, unknown>, signal?: AbortSignal): Promise<{ embedding: Float32Array; customSpeaker: boolean }> {
  const custom = payload.speaker_wav_base64 ?? payload.speaker_ref_wav_base64;
  if (custom !== undefined && custom !== null && typeof custom !== 'string') {
    throw new Error('参考音色须提供 Base64 WAV 字符串。');
  }
  if (typeof custom === 'string' && custom) {
    const catalog = await browserModelCatalog();
    signal?.throwIfAborted();
    if (!catalog['Vox2Spk-Lite']) {
      return { embedding: await defaultBrowserSpeakerEmbedding(), customSpeaker: false };
    }
    const context = new OfflineAudioContext(1, 1, 16000);
    const recording = await context.decodeAudioData(b64Bytes(custom).buffer);
    signal?.throwIfAborted();
    const { extractBrowserSpeakerEmbedding } = await import('./browser-audio-analysis');
    const mono = new Float32Array(recording.length);
    for (let n = 0; n < recording.numberOfChannels; n++) {
      const channel = recording.getChannelData(n);
      for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / recording.numberOfChannels;
    }
    return { embedding: await extractBrowserSpeakerEmbedding(mono, signal), customSpeaker: true };
  }
  const profile = typeof payload.speaker_profile === 'string' && payload.speaker_profile
    ? payload.speaker_profile
    : speakerReferenceId.value;
  if (profile === DEFAULT_FEMALE_SPEAKER_ID) {
    return { embedding: await defaultBrowserFemaleSpeakerEmbedding(), customSpeaker: false };
  }
  return { embedding: await defaultBrowserSpeakerEmbedding(), customSpeaker: false };
}

export function defaultBrowserSpeakerEmbedding(): Promise<Float32Array> {
  previewEmbedding ??= readSpeakerEmbeddingAsset('synthesis-preview-embedding').catch((error) => {
    previewEmbedding = undefined;
    throw error;
  });
  return previewEmbedding;
}

export function defaultBrowserFemaleSpeakerEmbedding(): Promise<Float32Array> {
  femaleEmbedding ??= readSpeakerEmbeddingAsset('synthesis-female-embedding').catch((error) => {
    femaleEmbedding = undefined;
    throw error;
  });
  return femaleEmbedding;
}

function resultSamples(raw16k: Float32Array, { sampleCount, stepSamples, pressure }: Controls): Float32Array<ArrayBuffer> {
  const out = new Float32Array(sampleCount);
  const [b0, b1, b2, a1, a2] = HIGH_PASS_48K;
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < out.length; i++) {
    const value = resampleVocoderSample(raw16k, i + EDGE_FRAMES * VOCODER_HOP_48K);
    const highPassed = b0 * value + z1;
    z1 = b1 * value - a1 * highPassed + z2;
    z2 = b2 * value - a2 * highPassed;
    out[i] = highPassed;
  }
  for (let begin = 0; begin < pressure.length;) {
    let end = begin + 1;
    const voiced = pressure[begin] > 0;
    while (end < pressure.length && (pressure[end] > 0) === voiced) end++;
    const a = Math.min(begin * stepSamples, sampleCount);
    const b = Math.min(end * stepSamples, sampleCount);
    if (!voiced) out.fill(0, a, b);
    else {
      const width = Math.min(240, Math.floor((b - a) / 4));
      for (let i = 0; i < width; i++) {
        const ramp = width > 1 ? Math.sin(Math.PI * i / (2 * (width - 1))) ** 2 : 0;
        out[a + i] *= ramp;
        out[b - i - 1] *= ramp;
      }
    }
    begin = end;
  }
  return out;
}

export async function synthesizeBrowserDense(
  payload: Record<string, unknown>,
  ctx: Pick<AudioContext, 'createBuffer'>,
  signal?: AbortSignal,
  onStreamChunk?: (chunk: BrowserSynthesisChunk) => void,
  onTractRows?: (rows: number[][]) => void,
): Promise<BrowserSynthesisResult> {
  return await trackForegroundModelAction('Tract2Vox 语音合成', async () => {
  signal?.throwIfAborted();
  const started = performance.now();
  const controls = inputRows(payload);
  const ignoredGeometryFields = nonDefaultGeometry(payload);
  if (ignoredGeometryFields.length && payload.predict_articulation !== true) {
    throw new Error('Tract2Vox-Lite 直接控制轨无法应用 ' + ignoredGeometryFields.join('、') + '。');
  }
  const stepHz = SAMPLE_RATE_HZ / controls.stepSamples;
  const [articulation, { embedding, customSpeaker }] = await Promise.all([
    payload.predict_articulation === true
      ? import('./browser-ipa2tract').then(module => module.predictBrowserArticulation(payload, signal))
      : undefined,
    speakerEmbedding(payload, signal),
    onStreamChunk ? undefined : prepareBrowserVocoder(signal),
  ]);
  signal?.throwIfAborted();
  const rows = articulation?.rows ?? controls.rows;
  onTractRows?.(rows);
  if (articulation) controls.pressure = articulation.pressure;
  const edge = (row: number[]) => Array.from({ length: EDGE_FRAMES }, () => row.map((value, i) => i === 18 ? 0 : value));
  const spans = articulation?.articulationSpans
    ?? (Array.isArray(payload.articulation_spans) ? payload.articulation_spans as BrowserArticulationSpan[] : []);
  const padded = [...edge(rows[0]), ...rows, ...edge(rows[rows.length - 1])];
  const buffer = ctx.createBuffer(1, controls.sampleCount, SAMPLE_RATE_HZ);
  let chunkStats: BrowserSynthesisResult['chunkStats'];
  if (onStreamChunk) {
    const assemble = createBrowserVocoderStreamAudio(controls.pressure, controls.stepSamples, controls.sampleCount, buffer.getChannelData(0));
    const streamStarted = performance.now();
    const counts = await streamBrowserVocoder({ rows: padded, embedding, spans, stepHz }, EDGE_FRAMES, (slice) => {
      onStreamChunk(assemble(slice));
    }, signal);
    chunkStats = { total_chunks: counts.chunks, cache_hits: 0, parallel_workers: counts.parallelWorkers, wall_ms: performance.now() - streamStarted };
  } else {
    const raw = await renderBrowserVocoder(padded, embedding, spans, stepHz, signal);
    signal?.throwIfAborted();
    buffer.copyToChannel(resultSamples(raw, controls), 0);
  }
  signal?.throwIfAborted();
  if (payload.audio_gain !== 'original') applyPeakAudioGain(buffer);
  return {
    buffer, rows, modelMs: Math.round(performance.now() - started),
    customSpeaker,
    articulation: articulation?.metadata,
    ignoredGeometryFields,
    chunkStats,
  };
  });
}
