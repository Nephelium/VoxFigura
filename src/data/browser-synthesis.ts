import { assertValidF0Hz, checkRange, SAMPLE_RATE_HZ, TRACT_PARAM_LIMITS } from '@vocalcut/core';
import { prepareBrowserVocoder, renderBrowserVocoder, streamBrowserVocoder } from './browser-vocoder';
import {
  createBrowserVocoderStreamAudio, HIGH_PASS_48K, pressureGate, resampleVocoderSample, VOCODER_HOP_48K,
  type BrowserSynthesisChunk,
} from './browser-vocoder-audio';
import { validateTimbreAnchor } from './timbre-anchor';
import { browserModelBytes, browserModelCatalog } from './browser-models';
import { trackForegroundModelAction } from './browser-model-activity';
import { M27_LIMITS, M27_TRACT_INDICES, TRACT_NAMES } from './browser-m27';
import { applyCreakIrregularityToM33, m27PaToM33Phys, M33_MAX, M33_MIN, M33_NEUTRAL, M33_WIDTH } from './browser-m33';
import type { BrowserArticulation, BrowserArticulationSpan } from './browser-ipa2tract';
import { DEFAULT_FEMALE_SPEAKER_ID, speakerReferenceId } from './synthesis-speaker';
import { applyPeakAudioGain } from './voice-renderer';

const SPEAKER_WIDTH = 512;
const CONTROL_TOLERANCE = 1e-6;
const EDGE_FRAMES = 4;

export type { BrowserSynthesisChunk } from './browser-vocoder-audio';

interface Controls {
  pressure: number[];
  sampleCount: number;
  stepSamples: number;
  rows: number[][];
  trxTryLh50: [number, number, number][];
}

export interface BrowserVisualTractTrack {
  tract19?: number[][];
  larynxHeight?: number[];
  manualRoot?: boolean[];
}

export interface BrowserSynthesisResult {
  buffer: AudioBuffer;
  rows: number[][];
  visualTract19?: number[][];
  visualLarynxHeight?: number[];
  visualManualRoot?: boolean[];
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
    'lip_width_frames',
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
  if (count < 1) {
    throw new Error('Tract2Vox-Lite 控制轨为空（0 帧），请先编译有效文本或选择非空音段。');
  }
  if (count > maxCount) {
    throw new Error(
      `单次 Tract2Vox-Lite 合成超过 60 秒单窗上限（当前 ${count} 帧 @ ${stepHz} Hz，约 ${(count / stepHz).toFixed(1)} 秒；上限 ${maxCount} 帧）。请由工作台自动分段合成或在时间轴框选较短片段。`,
    );
  }
  if (pressure.length !== count || tract.length !== count || glottis.length !== count) {
    throw new Error(`Tract2Vox-Lite 控制轨长度不一致（f0=${count}, pressure=${pressure.length}, tract=${tract.length}, glottis=${glottis.length}）。`);
  }
  const stepSamples = SAMPLE_RATE_HZ / stepHz;
  const sampleCount = payload.sample_count ?? count * stepSamples;
  if (typeof sampleCount !== 'number' || !Number.isInteger(sampleCount)
      || sampleCount <= (count - 1) * stepSamples || sampleCount > count * stepSamples) {
    throw new Error('采样数与控制轨时长不一致。');
  }
  const source = new Array<number[]>(count);
  const trxTryLhSource = new Array<[number, number, number]>(count);
  if (payload.larynx_height_frames !== undefined && payload.larynx_height_frames !== null) {
    if (!Array.isArray(payload.larynx_height_frames) || payload.larynx_height_frames.length !== count) {
      throw new Error('larynx_height_frames 须与控制轨等长。');
    }
  }
  const rawLh = Array.isArray(payload.larynx_height_frames)
    ? (payload.larynx_height_frames as number[])
    : null;
  const rawManualRoot = Array.isArray(payload.manual_root_frames) && payload.manual_root_frames.length === count
    ? (payload.manual_root_frames as unknown[])
    : null;
  const globalManualRoot = payload.manual_root === true;
  const glottisColumns = Array.isArray(glottis[0]) ? glottis[0].length : 0;
  for (let i = 0; i < count; i++) {
    const tr = tract[i];
    const gl = glottis[i];
    if (!Array.isArray(tr) || tr.length !== 19 || !Array.isArray(gl)
      || gl.length !== glottisColumns || (gl.length !== 7 && gl.length !== 8)) {
      throw new Error('Tract2Vox-Lite 声道帧需要 19 维，非基频和气压声门帧需要 7 或 8 维。');
    }
    const tractControls = TRACT_NAMES.map((name, j) => validatedControl(tr[j], TRACT_PARAM_LIMITS[name], 'tract_frames[' + i + '][' + name + ']'));
    const lhVal = rawLh ? validatedControl(rawLh[i], [-1.0, 1.0], 'larynx_height_frames[' + i + ']') : 0.0;
    const useRoot = rawManualRoot ? Boolean(rawManualRoot[i]) : globalManualRoot;
    trxTryLhSource[i] = [
      useRoot ? tractControls[14] : M33_NEUTRAL[17],
      useRoot ? tractControls[15] : M33_NEUTRAL[18],
      lhVal,
    ];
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
  const n50 = Math.ceil(count / ratio);
  const rows = Array.from({ length: n50 }, (_, frame) => {
    const group = Array.from({ length: ratio }, (_, offset) => source[Math.min(count - 1, frame * ratio + offset)]);
    const row = group[0].map((_, col) => group.reduce((sum, values) => sum + values[col], 0) / ratio);
    const sorted = group.map((item) => item[18]).sort((a, b) => a - b);
    row[18] = (sorted[Math.floor((ratio - 1) / 2)] + sorted[Math.floor(ratio / 2)]) / 2;
    return row;
  });
  const trxTryLh50: [number, number, number][] = Array.from({ length: n50 }, (_, frame) => {
    let trx = 0; let tryVal = 0; let lh = 0;
    for (let offset = 0; offset < ratio; offset++) {
      const ext = trxTryLhSource[Math.min(count - 1, frame * ratio + offset)];
      trx += ext[0]; tryVal += ext[1]; lh += ext[2];
    }
    return [trx / ratio, tryVal / ratio, lh / ratio];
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
  return { rows, pressure: source.map((row) => row[18]), stepSamples, sampleCount, trxTryLh50 };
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
  if (payload.speaker_embedding instanceof Float32Array && payload.speaker_embedding.length === SPEAKER_WIDTH) {
    return { embedding: normalizeEmbedding(payload.speaker_embedding), customSpeaker: true };
  }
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

function resolveBrowserM33Series(
  payload: Record<string, unknown>,
  controls: Controls,
  articulation: BrowserArticulation | undefined,
  rows27: number[][],
): { m33Rows: number[][]; f0Hz: Float32Array<ArrayBuffer>; voiced: Float32Array<ArrayBuffer> } {
  const n = rows27.length;
  // 1. Native M33 from IPA2Tract-Lite v4
  if (articulation?.m33Phys && articulation.m33Phys.length === n) {
    const f0 = articulation.m33F0 && articulation.m33F0.length === n
      ? Float32Array.from(articulation.m33F0)
      : Float32Array.from(rows27, (r) => r[17]);
    const voiced = articulation.m33Voiced && articulation.m33Voiced.length === n
      ? Float32Array.from(articulation.m33Voiced)
      : Float32Array.from(rows27, (r) => (r[18] > 5 && r[23] > 0.12 ? 1 : 0));
    return { m33Rows: articulation.m33Phys.map((r) => r.slice()), f0Hz: f0, voiced };
  }

  // 2. Direct native M33 (from VoiceMixer or reconstructed reference)
  const rawDirect = payload.m33_50hz_phys ?? payload.reference_m33_phys_50hz;
  let m33Core: number[][] | undefined;
  let f0Core: Float32Array<ArrayBuffer> | undefined;
  let vCore: Float32Array<ArrayBuffer> | undefined;
  const fromReference = payload.m33_50hz_phys === undefined && payload.reference_m33_phys_50hz !== undefined;
  const isValidM33 = Array.isArray(rawDirect) && rawDirect.length === n
    && rawDirect.every((r) => Array.isArray(r) && r.length === M33_WIDTH && (r as number[]).every(Number.isFinite));
  if (isValidM33) {
    m33Core = (rawDirect as number[][]).map((r) => r.slice());
    const rawF0 = payload.m33_f0_hz ?? payload.reference_m33_f0_hz;
    const isValidF0 = Array.isArray(rawF0) && rawF0.length === n && (rawF0 as number[]).every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0);
    f0Core = isValidF0
      ? Float32Array.from(rawF0 as number[])
      : Float32Array.from(rows27, (r) => r[17]);
    const rawV = payload.m33_voiced ?? payload.reference_m33_voiced;
    const isValidV = Array.isArray(rawV) && rawV.length === n && (rawV as number[]).every((v) => typeof v === 'number' && Number.isFinite(v));
    vCore = isValidV
      ? Float32Array.from(rawV as number[], (v) => Math.max(0, Math.min(1, v)))
      : Float32Array.from(rows27, (r) => (r[18] > 5 && r[23] > 0.12 ? 1 : 0));
  } else {
    // 3. Lift 27D controls (PR in Pa) + TRX/TRY/LH to 33D M33
    const lifted = m27PaToM33Phys(rows27, { trxTryLh: controls.trxTryLh50 });
    m33Core = lifted.m33Phys;
    f0Core = lifted.f0Hz;
    vCore = lifted.voiced;
  }

  // Apply pressure_locks & phonation_locks on reconstructed reference tracks (mirrors m27_bridge.py:694-709)
  if (fromReference && isValidM33) {
    const count = controls.pressure.length;
    const factor = Math.max(1, Math.round(SAMPLE_RATE_HZ / controls.stepSamples / 50));
    const prLocks = Array.isArray(payload.pressure_locks) && payload.pressure_locks.length === count
      ? (payload.pressure_locks as unknown[])
      : null;
    const voLocks = Array.isArray(payload.phonation_locks) && payload.phonation_locks.length === count
      ? (payload.phonation_locks as unknown[])
      : null;
    if (prLocks) {
      for (let i = 0; i < n; i++) {
        const center = Math.min(count - 1, i * factor + Math.floor(factor / 2));
        if (prLocks[center]) m33Core[i][20] = Math.max(0, Math.min(1600, rows27[i][18]));
      }
    }
    if (voLocks) {
      const lockedIdx: number[] = [];
      for (let i = 0; i < n; i++) {
        const center = Math.min(count - 1, i * factor + Math.floor(factor / 2));
        if (voLocks[center]) lockedIdx.push(i);
      }
      if (lockedIdx.length) {
        const liftedLocked = m27PaToM33Phys(lockedIdx.map((idx) => rows27[idx]));
        lockedIdx.forEach((idx, k) => {
          for (let col = 20; col < 33; col++) m33Core![idx][col] = liftedLocked.m33Phys[k][col];
          vCore![idx] = liftedLocked.voiced[k];
        });
      }
    }
  }

  // Apply VoQS native 14D overrides & HY deltas when present (mirrors m27_bridge.py)
  const rawVoqsS14 = payload.voqs_m33_source14_50hz;
  const creakMask = new Array<boolean>(n).fill(false);
  let hasCreakOverride = false;
  if (Array.isArray(rawVoqsS14) && rawVoqsS14.length === n) {
    for (let i = 0; i < n; i++) {
      const s14 = rawVoqsS14[i] as number[] | null;
      if (!Array.isArray(s14) || s14.length !== 14) continue;
      for (let k = 0; k < 13; k++) m33Core[i][20 + k] = s14[k];
      m33Core[i][19] = s14[13];
      const prS14 = s14[0];
      const raS14 = s14[5];
      vCore[i] = prS14 <= 30 || raS14 <= 0 ? 0 : raS14 < 0.08 ? raS14 / 0.08 : 1;
      if (rows27[i][18] > 0 && m33Core[i][27] > 0.08) {
        creakMask[i] = true;
        hasCreakOverride = true;
      }
    }
  }
  const rawVoqsHy = payload.voqs_hy_delta_50hz;
  if (Array.isArray(rawVoqsHy) && rawVoqsHy.length === n) {
    for (let i = 0; i < n; i++) {
      const d = Number(rawVoqsHy[i] ?? 0);
      if (rows27[i][18] > 0 && Math.abs(d) > 1e-4) {
        m33Core[i][1] = Math.max(M33_MIN[1], Math.min(M33_MAX[1], m33Core[i][1] + d));
      }
    }
  }
  if (fromReference) {
    for (let i = 0; i < n; i++) {
      if (rows27[i][18] <= 0) {
        m33Core[i][20] = 0;
        m33Core[i][30] = 0;
        vCore[i] = 0;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < M33_WIDTH; j++) {
      m33Core[i][j] = Math.max(M33_MIN[j], Math.min(M33_MAX[j], m33Core[i][j]));
    }
  }
  if (hasCreakOverride) {
    const modded = applyCreakIrregularityToM33(m33Core, f0Core, vCore, creakMask, 50.0);
    m33Core = modded.m33Phys;
    f0Core = modded.f0Hz;
  }
  return { m33Rows: m33Core, f0Hz: f0Core, voiced: vCore };
}

function padM33Series(
  m33Rows: number[][],
  f0Hz: Float32Array,
  voiced: Float32Array,
  edgeFrames: number,
): { m33Rows: number[][]; f0Hz: Float32Array<ArrayBuffer>; voiced: Float32Array<ArrayBuffer> } {
  const edgeM33 = (row: number[]) => Array.from({ length: edgeFrames }, () => {
    const copy = row.slice();
    copy[20] = 0; // PR = 0
    copy[30] = 0; // ASP_G = 0
    return copy;
  });
  const paddedRows = [...edgeM33(m33Rows[0]), ...m33Rows, ...edgeM33(m33Rows[m33Rows.length - 1])];
  const paddedF0 = new Float32Array(m33Rows.length + 2 * edgeFrames);
  paddedF0.fill(f0Hz[0], 0, edgeFrames);
  paddedF0.set(f0Hz, edgeFrames);
  paddedF0.fill(f0Hz[f0Hz.length - 1], edgeFrames + m33Rows.length);

  const paddedVoiced = new Float32Array(m33Rows.length + 2 * edgeFrames);
  paddedVoiced.set(voiced, edgeFrames);
  return { m33Rows: paddedRows, f0Hz: paddedF0, voiced: paddedVoiced };
}

function resultSamples(raw24k: Float32Array, { sampleCount, stepSamples, pressure }: Controls): Float32Array<ArrayBuffer> {
  const out = new Float32Array(sampleCount);
  const [b0, b1, b2, a1, a2] = HIGH_PASS_48K;
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < out.length; i++) {
    const value = resampleVocoderSample(raw24k, i + EDGE_FRAMES * VOCODER_HOP_48K);
    const highPassed = b0 * value + z1;
    z1 = b1 * value - a1 * highPassed + z2;
    z2 = b2 * value - a2 * highPassed;
    out[i] = highPassed;
  }
  const gateAt = pressureGate(pressure, stepSamples, sampleCount);
  const clipEdgeFade = Math.min(96, Math.floor(sampleCount / 4));
  for (let i = 0; i < sampleCount; i++) {
    let gain = gateAt(i);
    if (clipEdgeFade > 1) {
      if (i < clipEdgeFade) gain *= i / (clipEdgeFade - 1);
      else if (sampleCount - 1 - i < clipEdgeFade) gain *= (sampleCount - 1 - i) / (clipEdgeFade - 1);
    }
    out[i] *= gain;
  }
  return out;
}

export async function synthesizeBrowserDense(
  payload: Record<string, unknown>,
  ctx: Pick<AudioContext, 'createBuffer'>,
  signal?: AbortSignal,
  onStreamChunk?: (chunk: BrowserSynthesisChunk) => void,
  onTractRows?: (rows: number[][], visual?: BrowserVisualTractTrack) => void,
): Promise<BrowserSynthesisResult> {
  return await trackForegroundModelAction('Tract2Vox 语音合成', async () => {
  signal?.throwIfAborted();
  const started = performance.now();
  const controls = inputRows(payload);
  const timbreAnchor = validateTimbreAnchor(payload.timbre_anchor);
  const ignoredGeometryFields = nonDefaultGeometry(payload);
  if (ignoredGeometryFields.length && payload.predict_articulation !== true) {
    throw new Error('Tract2Vox-Lite 直接控制轨无法应用 ' + ignoredGeometryFields.join('、') + '。');
  }
  const stepHz = SAMPLE_RATE_HZ / controls.stepSamples;
  const [articulation, { embedding, customSpeaker }] = await Promise.all([
    payload.predict_articulation === true
      ? import('./browser-ipa2tract').then(module => module.predictBrowserArticulation({ ...payload, synth_mode: 'neural' }, signal))
      : undefined,
    speakerEmbedding(payload, signal),
    onStreamChunk ? undefined : prepareBrowserVocoder(signal),
  ]);
  signal?.throwIfAborted();
  const rows = articulation?.rows ?? controls.rows;
  const visualTrack: BrowserVisualTractTrack | undefined = articulation?.visualTract19
    ? {
        tract19: articulation.visualTract19,
        larynxHeight: articulation.visualLarynxHeight,
        manualRoot: articulation.visualManualRoot,
      }
    : undefined;
  onTractRows?.(rows, visualTrack);
  if (articulation) controls.pressure = articulation.pressure;
  const edge = (row: number[]) => Array.from({ length: EDGE_FRAMES }, () => row.map((value, i) => i === 18 ? 0 : value));
  const spans = articulation?.articulationSpans
    ?? (Array.isArray(payload.articulation_spans) ? payload.articulation_spans as BrowserArticulationSpan[] : []);
  const padded = [...edge(rows[0]), ...rows, ...edge(rows[rows.length - 1])];
  const m33Base = resolveBrowserM33Series(payload, controls, articulation, rows);
  const paddedM33 = padM33Series(m33Base.m33Rows, m33Base.f0Hz, m33Base.voiced, EDGE_FRAMES);
  const buffer = ctx.createBuffer(1, controls.sampleCount, SAMPLE_RATE_HZ);
  let chunkStats: BrowserSynthesisResult['chunkStats'];
  if (onStreamChunk) {
    const assemble = createBrowserVocoderStreamAudio(controls.pressure, controls.stepSamples, controls.sampleCount, buffer.getChannelData(0));
    const streamStarted = performance.now();
    const counts = await streamBrowserVocoder({
      rows: padded,
      m33Rows: paddedM33.m33Rows,
      f0Hz: paddedM33.f0Hz,
      voiced: paddedM33.voiced,
      embedding,
      spans,
      stepHz,
      timbreAnchor,
    }, EDGE_FRAMES, (slice) => {
      onStreamChunk(assemble(slice));
    }, signal);
    chunkStats = { total_chunks: counts.chunks, cache_hits: 0, parallel_workers: counts.parallelWorkers, wall_ms: performance.now() - streamStarted };
  } else {
    const raw = await renderBrowserVocoder(padded, embedding, spans, stepHz, signal, paddedM33, timbreAnchor);
    signal?.throwIfAborted();
    buffer.copyToChannel(resultSamples(raw, controls), 0);
  }
  signal?.throwIfAborted();
  if (payload.audio_gain !== 'original') applyPeakAudioGain(buffer);
  return {
    buffer, rows,
    visualTract19: articulation?.visualTract19,
    visualLarynxHeight: articulation?.visualLarynxHeight,
    visualManualRoot: articulation?.visualManualRoot,
    modelMs: Math.round(performance.now() - started),
    customSpeaker,
    articulation: articulation?.metadata,
    ignoredGeometryFields,
    chunkStats,
  };
  });
}
