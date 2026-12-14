import {
  evalCurveAt,
  resolvePresetSource14Pa,
  TIMING_PROSODY_GROUP,
  VOQS_BUILTIN_PRESET_DEFAULTS,
  type MixerAlignInfo,
  type MixerAnalysis,
  type MixerGroup,
  type MixerMeta,
  type MixerPreset,
  type MixerRender,
} from '@/components/research/voice-mixer';
import { legacySource9PaToSource14Pa } from '@/components/research/voice-mixer-m33';
import type { MorphKnot } from '@/vendor/m27-voice-morph/curve-editor.js';
import { ANALYSIS_HOP_SAMPLES, ANALYSIS_SAMPLE_RATE_HZ } from './browser-analysis-frontends';
import {
  analyzeBrowserTract50Hz,
  decodeBrowserAnalysisAudio,
  extractBrowserSpeakerEmbedding,
} from './browser-audio-analysis';
import {
  F0_SYNTH_MAX,
  F0_WIDE_MIN,
  m27PaToM33Phys,
  M33_MAX,
  M33_MIN,
  M33_WIDTH,
  m33PhysToM27PaRow,
  SOURCE14_M33_INDICES,
} from './browser-m33';
import { BROWSER_M33_BUILTIN_PRESET_EXTRAS } from './browser-m33-phonation-morph';
import { browserModelCatalog } from './browser-models';
import { synthesizeBrowserDense } from './browser-synthesis';
import { MIN_NORMALIZE_PEAK, PEAK_AUDIO_TARGET } from './voice-renderer';
import { encodeMonoWavBase64 } from './wav-encoding';

const CUSTOM_PRESETS_KEY = 'voxfigura.browser-voice-mixer-presets.v1';
const MAX_CACHED_CLIPS = 12;
const MAX_TIMING_FRAMES = 750;

interface CachedClip {
  id: string;
  name: string;
  wavBase64: string;
  pcm16k: Float32Array;
  rows27: number[][];
  m33Rows: number[][];
  m33F0: number[];
  m33Voiced: number[];
  voicedGate: number[];
  speechGate: number[];
  waveformPeaks: number[];
  durSec: number;
  medianF0Hz: number;
  spkEmb?: Float32Array | null;
  baselineCache: Map<string, string>;
}

const clipCache = new Map<string, CachedClip>();

const BUILTIN_GROUPS: MixerGroup[] = [
  {
    id: 'glottis',
    label: '声门发声态 (12维)',
    desc: '声门闭合度、后裂隙、相位滞后、发声声区、周期倍增、气声湍流与随机微扰',
    recommended_delta: false,
    coupling_note: '移植目标的发声态与嗓音质感',
  },
  {
    id: 'f0_pr',
    label: '基频与声门下压 (F0, PR)',
    desc: '基频轮廓与肺部驱动气压的整体能量包络',
    recommended_delta: false,
    coupling_note: '移植语调起伏与重音强弱',
  },
  TIMING_PROSODY_GROUP,
  {
    id: 'tract_all',
    label: '整套声道滤波器 (20维)',
    desc: '全部口腔/咽腔/唇/软腭/舌根/独立喉位高度构音轨迹',
    recommended_delta: false,
    coupling_note: '完整移植第二人的构音方式与口音',
  },
  {
    id: 'lips',
    label: '唇部构型 (LP, LD)',
    desc: '双唇前突与开合度',
    recommended_delta: false,
  },
  {
    id: 'velum',
    label: '软腭与鼻化 (VS, VO)',
    desc: '软腭形态与腭咽口面积',
    recommended_delta: false,
  },
  {
    id: 'larynx',
    label: '喉位与舌骨 (HX, HY, LH)',
    desc: '舌骨前后高低与独立喉位高度偏移，改变声道总长与共振峰频率',
    recommended_delta: true,
  },
  {
    id: 'tongue_jaw',
    label: '舌颌组 (JX, JA, TC, TT, TB, TS, TR)',
    desc: '下颌与舌体/舌尖/舌叶/舌侧缘/舌根联动整体',
    recommended_delta: true,
  },
  {
    id: 'speaker',
    label: '说话人音色 (Vox2Spk)',
    desc: '选择主导或过渡的目标参考音色',
    recommended_delta: false,
    is_speaker: true,
  },
];

// Indices in 33D M33 space (F0 is handled separately in m33F0)
const GROUP_M33_INDICES: Record<string, readonly number[]> = {
  tract_all: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19],
  lips: [4, 5],
  velum: [6, 7],
  larynx: [0, 1, 19],
  tongue_jaw: [2, 3, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18],
  f0_pr: [20],
  glottis: [21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32],
};

function readCustomPresets(): MixerPreset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as MixerPreset[]) : [];
  } catch {
    return [];
  }
}

function writeCustomPresets(items: MixerPreset[]): void {
  try {
    localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(items));
  } catch {
    /* ignore storage quota failures */
  }
}

const BUILTIN_PRESET_F0_TARGET_HZ: Readonly<Record<string, number>> = {
  creaky: 66,
  falsetto: 400,
  creak: 34,
  whispery_creaky: 60,
  whispery_falsetto: 360,
  creaky_falsetto: 340,
  whispery_creaky_falsetto: 310,
};

function builtinPresets(): MixerPreset[] {
  return Object.entries(VOQS_BUILTIN_PRESET_DEFAULTS).map(([id, def]) => ({
    id,
    label: def.label,
    desc: def.desc,
    f0_shift_semitones: def.f0_shift_semitones,
    ...(id in BUILTIN_PRESET_F0_TARGET_HZ ? { f0_target_hz: BUILTIN_PRESET_F0_TARGET_HZ[id] } : {}),
    default_f0_coupling: def.default_f0_coupling,
    is_voiceless_target: id === 'voiceless',
    builtin: true,
    source9_phys_pa: [...def.source9_phys_pa],
    ...(def.source14_phys_pa ? { source14_phys_pa: [...def.source14_phys_pa] } : {}),
  }));
}

function allPresetsList(): MixerPreset[] {
  return [...builtinPresets(), ...readCustomPresets()];
}

function computeWaveformPeaks(pcm: Float32Array, bins = 240): number[] {
  if (!pcm.length) return new Array<number>(bins).fill(0);
  const count = Math.max(16, Math.min(bins, pcm.length));
  const out = new Array<number>(count);
  let maxVal = 1e-5;
  for (let i = 0; i < count; i++) {
    const a = Math.floor((i * pcm.length) / count);
    const b = Math.max(a + 1, Math.floor(((i + 1) * pcm.length) / count));
    let peak = 0;
    for (let j = a; j < b; j++) peak = Math.max(peak, Math.abs(pcm[j]));
    out[i] = peak;
    if (peak > maxVal) maxVal = peak;
  }
  return out.map((v) => Number((v / maxVal).toFixed(4)));
}

function smoothCurveAntiClick(values: readonly number[], smoothMs = 25, fps = 50): number[] {
  const n = values.length;
  if (n <= 2 || smoothMs <= 0.5) return values.map((v) => Math.max(0, Math.min(1, v)));
  const sigmaFrames = Math.max(0.35, (smoothMs / 1000) * fps * 0.5);
  const radius = Math.min(Math.max(1, n - 1), Math.max(1, Math.ceil(3 * sigmaFrames)));
  const kernel: number[] = [];
  let sum = 0;
  for (let k = -radius; k <= radius; k++) {
    const w = Math.exp(-0.5 * (k / sigmaFrames) ** 2);
    kernel.push(w);
    sum += w;
  }
  const normKernel = kernel.map((w) => w / sum);
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) {
      const idx = Math.max(0, Math.min(n - 1, i + k));
      acc += values[idx] * normKernel[k + radius];
    }
    out[i] = Math.max(0, Math.min(1, acc));
  }
  return out;
}

function linearPercentile(values: readonly number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0];
  const pos = Math.max(0, Math.min(1, q / 100)) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  const frac = pos - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

export function computeAudioEnergyGate50Hz(
  pcm16k: Float32Array,
  nFrames: number,
  hopSamples = 320,
): number[] {
  const n = Number.isFinite(nFrames) ? Math.max(0, Math.floor(nFrames)) : 0;
  if (n <= 0) return [];
  const hop = Number.isFinite(hopSamples) && hopSamples >= 1 ? Math.floor(hopSamples) : 320;
  const rms = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const start = i * hop;
    const end = Math.min(pcm16k.length, start + hop);
    let acc = 0;
    for (let j = start; j < end; j++) {
      const s = pcm16k[j];
      acc += s * s;
    }
    rms[i] = Math.sqrt(acc / hop + 1e-12);
  }
  const rmsEff = n >= 3 ? [...rms] : rms;
  if (n >= 3) {
    for (let i = 1; i < n - 1; i++) {
      rmsEff[i] = Math.max(rms[i], 0.85 * Math.min(rms[i - 1], rms[i + 1]));
    }
  }
  const rmsP95 = n >= 5 ? linearPercentile(rmsEff, 95) : Math.max(...rmsEff);
  if (rmsP95 <= 1e-4) return new Array<number>(n).fill(0);
  const p15 = n >= 10 ? linearPercentile(rmsEff, 15) : 0;
  const noiseFloor = p15 < 0.15 * rmsP95 ? p15 : 0;
  const loThr = Math.max(1.5e-3, noiseFloor * 2.0, rmsP95 * 0.032);
  const hiThr = Math.max(loThr * 2.2, rmsP95 * 0.085);
  const denom = Math.max(hiThr - loThr, 1e-5);
  return rmsEff.map((v) => Math.max(0, Math.min(1, (v - loThr) / denom)));
}

function computeGates(
  m33Rows: number[][],
  f0Track: number[],
  f0Raw: (number | null)[],
  pcm16k?: Float32Array,
): { voiced: number[]; speech: number[]; medianF0: number } {
  const energyGate = pcm16k ? computeAudioEnergyGate50Hz(pcm16k, m33Rows.length) : undefined;
  const voicedF0: number[] = [];
  const rawVoiced: number[] = [];
  const rawSpeech: number[] = [];
  for (let i = 0; i < m33Rows.length; i++) {
    const r = m33Rows[i];
    const pr = r[20];
    const ra = r[25];
    const eg = energyGate ? energyGate[i] : 1;
    const prGate = Math.max(0, Math.min(1, (pr - 80) / 220)) * eg;
    const raGate = Math.max(0, Math.min(1, (ra - 0.12) / 0.30));
    const raSupport = Math.max(0, Math.min(1, (ra - 0.02) / 0.16));
    const vF0 = f0Raw[i] != null ? 1 : 0;
    rawVoiced.push(Math.max(0, Math.min(1, prGate * (0.75 * vF0 * raSupport + 0.25 * raGate))));
    rawSpeech.push(prGate);
    if (pr > 120 && ra > 0.12 && f0Raw[i] != null && f0Track[i] > 20 && (!energyGate || eg > 0.3)) {
      voicedF0.push(f0Track[i]);
    }
  }
  const voiced = smoothCurveAntiClick(rawVoiced, 18, 50).map((v) => Number(v.toFixed(3)));
  const speech = smoothCurveAntiClick(rawSpeech, 18, 50).map((v) => Number(v.toFixed(3)));
  voicedF0.sort((a, b) => a - b);
  const medianF0 = voicedF0.length ? voicedF0[Math.floor(voicedF0.length / 2)] : 165;
  return { voiced, speech, medianF0 };
}

function smoothWeights(raw: number[], smoothMs: number): number[] {
  return smoothCurveAntiClick(raw, smoothMs, 50);
}

function sampleCurve(knots: MorphKnot[] | undefined, n: number, interp: 'smoothstep' | 'linear', smoothMs: number): number[] {
  const safe = knots?.length ? knots : [{ t: 0, v: 0 }, { t: 1, v: 0 }];
  const raw = Array.from({ length: n }, (_, i) => {
    const u = n > 1 ? i / (n - 1) : 0;
    return Math.max(0, Math.min(1, evalCurveAt(safe, u, interp)));
  });
  return smoothWeights(raw, smoothMs);
}

function mapSource14ToGlottis9Pa(s14: readonly number[]): number[] {
  return [s14[0], s14[1], s14[2], s14[3], s14[4], s14[5], Math.max(-1, Math.min(1, s14[8] * 1.6)), s14[6], s14[12]];
}

function resolveTargetSource14Pa(customSrc14?: readonly number[], preset?: MixerPreset): number[] {
  if (customSrc14?.length === 14) return [...customSrc14];
  if (preset) {
    const s14 = resolvePresetSource14Pa(preset);
    if (s14?.length === 14) return [...s14];
  }
  return [...(VOQS_BUILTIN_PRESET_DEFAULTS.modal.source14_phys_pa ?? legacySource9PaToSource14Pa(VOQS_BUILTIN_PRESET_DEFAULTS.modal.source9_phys_pa))];
}

interface SpeakerRenderRef {
  wavBase64: string;
  embedding?: Float32Array | null;
}

async function ensureClipSpeakerEmbedding(clip: CachedClip, signal?: AbortSignal): Promise<Float32Array | null> {
  if (clip.spkEmb !== undefined) return clip.spkEmb;
  if (typeof extractBrowserSpeakerEmbedding !== 'function') {
    clip.spkEmb = null;
    return null;
  }
  try {
    const catalog = await browserModelCatalog();
    signal?.throwIfAborted();
    if (!catalog['Vox2Spk-Lite']) {
      clip.spkEmb = null;
      return null;
    }
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw err;
    }
    // Transient manifest fetch error: return null for this attempt without poisoning clip.spkEmb cache
    return null;
  }
  try {
    const emb = await extractBrowserSpeakerEmbedding(clip.pcm16k, signal);
    clip.spkEmb = emb;
    return emb;
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw err;
    }
    return null;
  }
}

function slerpSpeakerEmbedding(a: Float32Array, b: Float32Array, weight: number): Float32Array {
  const w = Math.max(0, Math.min(1, weight));
  const n = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < n; i++) dot += a[i] * b[i];
  const clampedDot = Math.max(-1, Math.min(1, dot));
  const out = new Float32Array(n);
  if (Math.abs(clampedDot) > 0.9995) {
    for (let i = 0; i < n; i++) out[i] = (1 - w) * a[i] + w * b[i];
  } else {
    const omega = Math.acos(clampedDot);
    const sinOmega = Math.sin(omega);
    const sA = Math.sin((1 - w) * omega) / sinOmega;
    const sB = Math.sin(w * omega) / sinOmega;
    for (let i = 0; i < n; i++) out[i] = sA * a[i] + sB * b[i];
  }
  let normSq = 0;
  for (let i = 0; i < n; i++) normSq += out[i] * out[i];
  const norm = Math.sqrt(normSq);
  if (norm > 1e-6) {
    for (let i = 0; i < n; i++) out[i] /= norm;
  }
  return out;
}

function applyPeakGainToPcm(pcm: Float32Array, targetPeak = PEAK_AUDIO_TARGET): Float32Array {
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) {
    const a = Math.abs(pcm[i]);
    if (a > peak) peak = a;
  }
  if (!Number.isFinite(peak) || peak < MIN_NORMALIZE_PEAK) return pcm;
  const gain = targetPeak / peak;
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] * gain;
  return out;
}

function crossfadePcmBy50HzCurve(
  pcmA: Float32Array,
  pcmB: Float32Array,
  curve50Hz: readonly number[],
  sampleRate: number,
): Float32Array {
  const n = Math.min(pcmA.length, pcmB.length);
  const out = new Float32Array(n);
  const nFrames = curve50Hz.length;
  if (n === 0 || nFrames === 0) return out;
  for (let i = 0; i < n; i++) {
    const framePos = (i / sampleRate) * 50 - 0.5;
    let w: number;
    if (framePos <= 0) {
      w = curve50Hz[0];
    } else if (framePos >= nFrames - 1) {
      w = curve50Hz[nFrames - 1];
    } else {
      const lo = Math.floor(framePos);
      const frac = framePos - lo;
      w = curve50Hz[lo] * (1 - frac) + curve50Hz[lo + 1] * frac;
    }
    const clampedW = Math.max(0, Math.min(1, w));
    out[i] = (1 - clampedW) * pcmA[i] + clampedW * pcmB[i];
  }
  return out;
}

async function renderM33ToPcm(
  m33Rows: number[][],
  f0Track: number[],
  voicedTrack: number[],
  speakerRef: SpeakerRenderRef,
  audioGain: 'peak' | 'original',
  signal?: AbortSignal,
): Promise<{ pcm: Float32Array; sampleRate: number }> {
  const n50 = m33Rows.length;
  const rows27 = m33Rows.map((r, i) => m33PhysToM27PaRow(r, f0Track[i]));
  const ctx = new OfflineAudioContext(1, Math.max(1, n50 * 960), 48000);
  const speakerPayload = speakerRef.embedding
    ? { speaker_embedding: speakerRef.embedding }
    : speakerRef.wavBase64
      ? { speaker_wav_base64: speakerRef.wavBase64 }
      : { speaker_profile: 'default-male' };
  const rendered = await synthesizeBrowserDense(
    {
      speaker: 'JD2',
      step_hz: 50,
      tract_frames: m33Rows.map((r) => [...r.slice(0, 14), r[17], r[18], r[14], r[15], r[16]]),
      larynx_height_frames: m33Rows.map((r) => r[19]),
      f0_hz: f0Track.map((hz) => Math.max(20, hz)),
      pressure_pa: m33Rows.map((r) => Math.max(0, r[20])),
      glottis_frames: rows27.map((r) => r.slice(19, 27)),
      m33_50hz_phys: m33Rows,
      m33_f0_hz: f0Track,
      m33_voiced: voicedTrack,
      sample_count: n50 * 960,
      audio_gain: audioGain,
      predict_articulation: false,
      ...speakerPayload,
    },
    ctx,
    signal,
  );
  return {
    pcm: rendered.buffer.getChannelData(0),
    sampleRate: rendered.buffer.sampleRate,
  };
}

async function renderM33ToWavBase64(
  m33Rows: number[][],
  f0Track: number[],
  voicedTrack: number[],
  speakerRef: SpeakerRenderRef,
  audioGain: 'peak' | 'original',
  signal?: AbortSignal,
): Promise<string> {
  const { pcm, sampleRate } = await renderM33ToPcm(m33Rows, f0Track, voicedTrack, speakerRef, audioGain, signal);
  return encodeMonoWavBase64(pcm, sampleRate);
}

function interpSeriesByMap(values: readonly number[], frameMap: readonly number[]): number[] {
  const nSrc = values.length;
  if (nSrc === 0) return frameMap.map(() => 0);
  if (nSrc === 1) return frameMap.map(() => values[0]);
  return frameMap.map((pos) => {
    const clamped = Math.max(0, Math.min(nSrc - 1, pos));
    const lo = Math.floor(clamped);
    const hi = Math.min(nSrc - 1, lo + 1);
    const frac = clamped - lo;
    return values[lo] * (1 - frac) + values[hi] * frac;
  });
}

function interpRowsByMap(rows: readonly number[][], frameMap: readonly number[]): number[][] {
  const nSrc = rows.length;
  if (nSrc === 0) return [];
  const dims = rows[0].length;
  return frameMap.map((pos) => {
    const clamped = Math.max(0, Math.min(nSrc - 1, pos));
    const lo = Math.floor(clamped);
    const hi = Math.min(nSrc - 1, lo + 1);
    const frac = clamped - lo;
    const r0 = rows[lo];
    const r1 = rows[hi];
    const out = new Array<number>(dims);
    for (let c = 0; c < dims; c++) out[c] = r0[c] * (1 - frac) + r1[c] * frac;
    return out;
  });
}

function buildTimingMorphedMaps(
  nA: number,
  nB: number,
  anchors: readonly { t_a: number; t_b: number }[],
  wTimingA: readonly number[],
  fps = 50,
): { mapA: number[]; mapB: number[]; nOut: number } {
  const durA = nA / fps;
  const durB = nB / fps;
  const pts: Array<[number, number]> = [[0, 0], [durA, durB]];
  for (const item of anchors) {
    pts.push([
      Math.max(0, Math.min(durA, item.t_a)),
      Math.max(0, Math.min(durB, item.t_b)),
    ]);
  }
  pts.sort((x, y) => x[0] - y[0]);

  const cleanA: number[] = [];
  const cleanB: number[] = [];
  for (const [taS, tbS] of pts) {
    if (cleanA.length && Math.abs(taS - cleanA[cleanA.length - 1]) < 1e-4) {
      cleanB[cleanB.length - 1] = Math.max(cleanB[cleanB.length - 1], tbS);
    } else {
      cleanA.push(taS);
      cleanB.push(cleanB.length ? Math.max(cleanB[cleanB.length - 1], tbS) : tbS);
    }
  }
  if (cleanA.length < 2) {
    cleanA.splice(0, cleanA.length, 0, durA);
    cleanB.splice(0, cleanB.length, 0, durB);
  }

  const cleanOut: number[] = [0];
  const minSegSec = 1 / fps;
  for (let k = 0; k < cleanA.length - 1; k++) {
    const dA = Math.max(1e-4, cleanA[k + 1] - cleanA[k]);
    const dB = Math.max(1e-4, cleanB[k + 1] - cleanB[k]);
    const i0 = Math.max(0, Math.min(nA - 1, Math.floor(cleanA[k] * fps)));
    const i1 = Math.max(i0 + 1, Math.min(nA, Math.ceil(cleanA[k + 1] * fps)));
    let wSum = 0;
    for (let i = i0; i < i1; i++) wSum += Math.max(0, Math.min(1, wTimingA[i] ?? 0));
    const wk = wSum / Math.max(1, i1 - i0);
    const dOut = Math.max(minSegSec, (1 - wk) * dA + wk * dB);
    cleanOut.push(cleanOut[cleanOut.length - 1] + dOut);
  }

  const durOut = cleanOut[cleanOut.length - 1];
  const nOut = Math.max(2, Math.min(MAX_TIMING_FRAMES, Math.round(durOut * fps)));
  const mapA = new Array<number>(nOut);
  const mapB = new Array<number>(nOut);
  const interpPiecewise = (t: number, xs: readonly number[], ys: readonly number[]): number => {
    if (t <= xs[0]) return ys[0];
    const last = xs.length - 1;
    if (t >= xs[last]) return ys[last];
    for (let k = 0; k < last; k++) {
      if (t >= xs[k] && t <= xs[k + 1]) {
        const u = (t - xs[k]) / Math.max(1e-6, xs[k + 1] - xs[k]);
        return ys[k] + (ys[k + 1] - ys[k]) * u;
      }
    }
    return ys[last];
  };
  for (let i = 0; i < nOut; i++) {
    const tOut = nOut > 1 ? (i * durOut) / nOut : 0;
    const tA = interpPiecewise(tOut, cleanOut, cleanA);
    const tB = interpPiecewise(tOut, cleanOut, cleanB);
    mapA[i] = Math.max(0, Math.min(Math.max(0, nA - 1), tA * fps));
    mapB[i] = Math.max(0, Math.min(Math.max(0, nB - 1), tB * fps));
  }
  return { mapA, mapB, nOut };
}

function requireClip(clipId: unknown): CachedClip {
  if (typeof clipId !== 'string' || !clipCache.has(clipId)) {
    throw new Error('录音分析已失效，请重新分析音频。');
  }
  const clip = clipCache.get(clipId)!;
  clipCache.delete(clipId);
  clipCache.set(clipId, clip);
  return clip;
}

function warpFrameIndex(
  tA: number,
  durA: number,
  durB: number,
  anchors: readonly { t_a: number; t_b: number }[] | undefined,
  nB: number,
): number {
  let tB: number;
  if (anchors && anchors.length >= 2) {
    const sorted = [...anchors].sort((x, y) => x.t_a - y.t_a);
    if (tA <= sorted[0].t_a) {
      tB = sorted[0].t_a > 0 ? (tA / sorted[0].t_a) * sorted[0].t_b : sorted[0].t_b;
    } else if (tA >= sorted[sorted.length - 1].t_a) {
      const last = sorted[sorted.length - 1];
      const remA = Math.max(1e-4, durA - last.t_a);
      tB = last.t_b + ((tA - last.t_a) / remA) * Math.max(0, durB - last.t_b);
    } else {
      let lo = sorted[0];
      let hi = sorted[sorted.length - 1];
      for (let k = 0; k < sorted.length - 1; k++) {
        if (tA >= sorted[k].t_a && tA <= sorted[k + 1].t_a) {
          lo = sorted[k];
          hi = sorted[k + 1];
          break;
        }
      }
      const u = (tA - lo.t_a) / Math.max(1e-6, hi.t_a - lo.t_a);
      tB = lo.t_b + (hi.t_b - lo.t_b) * u;
    }
  } else {
    tB = durA > 0 ? (tA / durA) * durB : tA;
  }
  const idx = Math.round((tB / Math.max(1e-6, durB)) * (nB - 1));
  return Math.max(0, Math.min(nB - 1, idx));
}

export async function browserMixerRequest<T>(body?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  if (!body) {
    const meta: MixerMeta = {
      model_source: 'project_bundle',
      engine_mode: 'm33',
      source_dim: 14,
      cuda_available: false,
      presets: allPresetsList(),
      groups: BUILTIN_GROUPS,
      synthesizers: [{ id: 'neural', label: 'Tract2Vox-Lite M33 24 kHz 神经合成' }],
    };
    return meta as unknown as T;
  }

  const action = body.action;
  if (action === 'analyze') {
    const wavB64 = String(body.wav_base64 ?? '');
    if (!wavB64) throw new Error('缺少音频数据');
    const started = performance.now();
    const raw = Uint8Array.from(atob(wavB64), (ch) => ch.charCodeAt(0));
    const pcm16k = await decodeBrowserAnalysisAudio(new Blob([raw], { type: 'audio/wav' }));
    const analysis = await analyzeBrowserTract50Hz(pcm16k, true, signal ?? AbortSignal.timeout(90_000));
    const rows27 = Array.from({ length: analysis.frames }, (_, i) => [
      ...analysis.values.subarray(i * 27, (i + 1) * 27),
    ]);
    const hasNativeM33 = Boolean(analysis.m33Values && analysis.m33Values.length === analysis.frames * M33_WIDTH);
    const hasNativeF0 = Boolean(analysis.m33F0 && analysis.m33F0.length === analysis.frames);
    const hasNativeVoiced = Boolean(analysis.m33Voiced && analysis.m33Voiced.length === analysis.frames);
    const fallbackM33 = hasNativeM33 && hasNativeF0 && hasNativeVoiced ? undefined : m27PaToM33Phys(rows27);
    const m33Rows = hasNativeM33
      ? Array.from({ length: analysis.frames }, (_, i) => [
          ...analysis.m33Values.subarray(i * M33_WIDTH, (i + 1) * M33_WIDTH),
        ])
      : fallbackM33!.m33Phys;
    const m33F0 = hasNativeF0
      ? Array.from(analysis.m33F0)
      : Array.from(fallbackM33!.f0Hz);
    const m33Voiced = hasNativeVoiced
      ? Array.from(analysis.m33Voiced)
      : Array.from(fallbackM33!.voiced);
    const { voiced, speech, medianF0 } = computeGates(m33Rows, m33F0, analysis.f0Hz, pcm16k);
    const clipId = crypto.randomUUID();
    const durSec = Number((pcm16k.length / ANALYSIS_SAMPLE_RATE_HZ).toFixed(3));
    const peaks = computeWaveformPeaks(pcm16k);
    const cached: CachedClip = {
      id: clipId,
      name: 'audio',
      wavBase64: wavB64,
      pcm16k,
      rows27,
      m33Rows,
      m33F0,
      m33Voiced,
      voicedGate: voiced,
      speechGate: speech,
      waveformPeaks: peaks,
      durSec,
      medianF0Hz: medianF0,
      baselineCache: new Map(),
    };
    clipCache.set(clipId, cached);
    while (clipCache.size > MAX_CACHED_CLIPS) {
      const oldest = clipCache.keys().next().value;
      if (oldest) clipCache.delete(oldest);
      else break;
    }
    const result: MixerAnalysis = {
      clip_id: clipId,
      engine_mode: 'm33',
      dur_sec: durSec,
      n_frames: analysis.frames,
      invert_ms: Math.round(performance.now() - started),
      device_effective: 'cpu',
      waveform_peaks: peaks,
      voiced_gate: voiced,
      speech_gate: speech,
      f0_hz: m33F0.map((hz) => Number(hz.toFixed(2))),
      pr_norm: m33Rows.map((r) => Number(Math.max(-1, Math.min(1, (r[20] / 1600) * 2 - 1)).toFixed(4))),
    };
    return { ok: true, ...result } as unknown as T;
  }

  if (action === 'save_preset') {
    const label = String(body.label ?? '').trim();
    if (!label) throw new Error('请填写预设名称');
    const custom = readCustomPresets();
    const s14 = Array.isArray(body.source14_phys_pa) ? (body.source14_phys_pa as number[]) : undefined;
    const item: MixerPreset = {
      id: crypto.randomUUID(),
      label,
      desc: String(body.desc ?? '浏览器端保存的自定义发声预设'),
      f0_shift_semitones: Number(body.f0_shift_semitones ?? 0),
      f0_target_hz: typeof body.f0_target_hz === 'number' ? body.f0_target_hz : null,
      default_f0_coupling: Boolean(body.default_f0_coupling),
      is_voiceless_target: Boolean(body.is_voiceless_target),
      builtin: false,
      ...(s14?.length === 14
        ? {
            source14_phys_pa: s14,
            source9_phys_pa: mapSource14ToGlottis9Pa(s14),
          }
        : {}),
    };
    writeCustomPresets([...custom, item]);
    return { ok: true, preset: item } as unknown as T;
  }

  if (action === 'update_preset') {
    const pid = String(body.preset_id ?? '');
    const custom = readCustomPresets();
    const idx = custom.findIndex((p) => p.id === pid);
    if (idx < 0) throw new Error('仅可修改自定义预设');
    const nextS14 = Array.isArray(body.source14_phys_pa) && body.source14_phys_pa.length === 14
      ? (body.source14_phys_pa as number[])
      : undefined;
    const updated: MixerPreset = {
      ...custom[idx],
      ...(typeof body.label === 'string' && body.label.trim() ? { label: body.label.trim() } : {}),
      ...(typeof body.desc === 'string' ? { desc: body.desc } : {}),
      ...(typeof body.f0_shift_semitones === 'number' ? { f0_shift_semitones: body.f0_shift_semitones } : {}),
      ...(body.f0_target_hz !== undefined ? { f0_target_hz: body.f0_target_hz as number | null } : {}),
      ...(body.default_f0_coupling !== undefined ? { default_f0_coupling: Boolean(body.default_f0_coupling) } : {}),
      ...(body.is_voiceless_target !== undefined ? { is_voiceless_target: Boolean(body.is_voiceless_target) } : {}),
      ...(nextS14
        ? {
            source14_phys_pa: nextS14,
            source9_phys_pa: mapSource14ToGlottis9Pa(nextS14),
          }
        : {}),
    };
    custom[idx] = updated;
    writeCustomPresets(custom);
    return { ok: true, preset: updated } as unknown as T;
  }

  if (action === 'delete_preset') {
    const pid = String(body.preset_id ?? '');
    const custom = readCustomPresets();
    const next = custom.filter((p) => p.id !== pid);
    writeCustomPresets(next);
    return { ok: true, deleted_id: pid } as unknown as T;
  }

  const clip = requireClip(body.clip_id);
  const audioGain = body.audio_gain === 'original' ? 'original' : 'peak';

  if (action === 'extract_preset') {
    const label = String(body.label ?? '').trim();
    if (!label) throw new Error('请填写预设名称');
    const voicedPool = clip.m33Rows.filter((_, i) => clip.voicedGate[i] > 0.5);
    const speechPool = clip.m33Rows.filter((_, i) => clip.speechGate[i] > 0.5);
    const rawPool = voicedPool.length >= 3 ? voicedPool : speechPool.length >= 3 ? speechPool : clip.m33Rows;
    // Steady-state middle 40% median (mirrors engine/m33_voice_morph.py:701-743)
    const trim = Math.floor(rawPool.length * 0.3);
    const steady = rawPool.length >= 5 ? rawPool.slice(trim, rawPool.length - trim) : rawPool;
    const medianCol = (col: number) => {
      const vals = steady.map((r) => r[col]).filter(Number.isFinite).sort((a, b) => a - b);
      if (!vals.length) return 0;
      const mid = Math.floor(vals.length / 2);
      return vals.length % 2 === 1 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
    };
    const src14 = SOURCE14_M33_INDICES.map((col, idx) =>
      Number(medianCol(col).toFixed(idx === 0 || idx === 6 || idx === 12 ? 1 : 3)));
    const item: MixerPreset = {
      id: crypto.randomUUID(),
      label,
      desc: '从当前录音稳态帧提取的自定义 M33 14 维声源预设',
      f0_shift_semitones: 0,
      default_f0_coupling: false,
      is_voiceless_target: src14[5] < 0.15,
      builtin: false,
      source14_phys_pa: src14,
      source9_phys_pa: mapSource14ToGlottis9Pa(src14),
    };
    writeCustomPresets([...readCustomPresets(), item]);
    return { ok: true, preset: item } as unknown as T;
  }

  if (action === 'render_baseline') {
    const cached = clip.baselineCache.get(audioGain);
    const embA = cached ? null : await ensureClipSpeakerEmbedding(clip, signal);
    const baselineB64 = cached ?? (await renderM33ToWavBase64(
      clip.m33Rows,
      clip.m33F0,
      clip.m33Voiced,
      { wavBase64: clip.wavBase64, embedding: embA },
      audioGain,
      signal,
    ));
    clip.baselineCache.set(audioGain, baselineB64);
    return {
      ok: true,
      baseline_audio_base64: baselineB64,
      baseline_rate_hz: 48000,
      label: 'Tract2Vox-Lite M33 24 kHz 神经合成',
      device_effective: 'cpu',
    } as unknown as T;
  }

  const interp = body.interp_mode === 'linear' ? 'linear' : 'smoothstep';
  const smoothMs = Number(body.smooth_ms ?? 25);
  const gate = body.voicing_gate !== false;
  const f0Coupling = Boolean(body.f0_coupling);
  const started = performance.now();

  if (action === 'render_preset') {
    const presetId = String(body.preset_id ?? 'modal');
    const preset = allPresetsList().find((p) => p.id === presetId);
    const customSrc14 = Array.isArray(body.custom_source14_pa) && body.custom_source14_pa.length === 14
      ? (body.custom_source14_pa as number[])
      : undefined;
    const targetSrc14 = resolveTargetSource14Pa(customSrc14, preset);
    const useSpeechGate = Boolean(body.is_voiceless_target ?? preset?.is_voiceless_target);
    const rawW = sampleCurve(body.knots as MorphKnot[] | undefined, clip.m33Rows.length, interp, smoothMs);
    const effectiveW = rawW.map((w, i) => (!gate ? w : useSpeechGate ? w * clip.speechGate[i] : w * clip.voicedGate[i]));

    const shiftSt = typeof body.f0_shift_semitones === 'number' ? body.f0_shift_semitones : (preset?.f0_shift_semitones ?? 0);
    const targetHz = typeof body.f0_target_hz === 'number' ? body.f0_target_hz : preset?.f0_target_hz ?? null;
    const targetSt = targetHz && clip.medianF0Hz > 20 ? 12 * Math.log2(targetHz / clip.medianF0Hz) : shiftSt;
    const larynxHyDelta = !customSrc14
      ? (presetId === 'raised_larynx' ? 0.25 : presetId === 'lowered_larynx' ? -0.25 : 0)
      : 0;
    const presetExtra = BROWSER_M33_BUILTIN_PRESET_EXTRAS[presetId];
    const supportsCreakIrreg = Boolean(presetExtra?.supports_creak_irregularity);
    const defaultIrreg = presetExtra?.default_creak_irregularity ?? 0.30;
    const rawIrreg = Number(body.creak_irregularity ?? defaultIrreg);
    const creakIrreg = Math.max(0.0, Math.min(1.0, Number.isFinite(rawIrreg) ? rawIrreg : defaultIrreg));

    const modalPr = 1072.0;
    const targetPr = targetSrc14[0];
    const prModRatio = customSrc14 ? 0.85 : 0.65;
    const morphedM33 = clip.m33Rows.map((r) => r.slice());
    const morphedF0 = Float32Array.from(clip.m33F0);
    const morphedVoiced = clip.m33Voiced.slice();

    for (let i = 0; i < morphedM33.length; i++) {
      const r = clip.m33Rows[i];
      const next = morphedM33[i];
      const w = effectiveW[i];
      if (r[20] > 5.0) {
        if (targetPr <= 120.0) {
          const blendPr = w * prModRatio;
          next[20] = Math.max(0, Math.min(1600, (1 - blendPr) * r[20] + blendPr * targetPr));
        } else {
          const prRatio = Math.max(0.15, Math.min(1.85, targetPr / modalPr));
          const prScale = 1.0 + w * (prRatio - 1.0) * prModRatio;
          next[20] = Math.max(0, Math.min(1600, r[20] * prScale));
        }
      }
      // Blend remaining 12 source dims (21..32) + LH (19)
      for (let k = 1; k < 14; k++) {
        const col = SOURCE14_M33_INDICES[k];
        const blended = r[col] + (targetSrc14[k] - r[col]) * w;
        next[col] = Math.max(M33_MIN[col], Math.min(M33_MAX[col], blended));
      }
      if (larynxHyDelta !== 0 && r[20] > 5.0) {
        next[1] = Math.max(M33_MIN[1], Math.min(M33_MAX[1], r[1] + larynxHyDelta * w));
      }
      if (targetSrc14[5] <= 0 && (w > 1e-4 || (morphedVoiced[i] > 0.1 && rawW[i] > 1e-4))) {
        const wShut = Math.min(1.0, w / 0.35);
        const vShut = Math.min(1.0, Math.max(w, morphedVoiced[i] > 0.1 ? rawW[i] : 0) / 0.35);
        morphedVoiced[i] = Math.max(0, morphedVoiced[i] * (1.0 - vShut));
        next[25] = Math.max(M33_MIN[25], Math.min(M33_MAX[25], r[25] + (targetSrc14[5] - r[25]) * wShut));
      } else if (useSpeechGate && w > 0.05) {
        morphedVoiced[i] = Math.max(0, morphedVoiced[i] * (1 - w));
      }
      const f0W = gate ? rawW[i] * clip.voicedGate[i] : rawW[i];
      if (f0Coupling && Math.abs(targetSt) > 1e-3 && f0W > 1e-4 && clip.m33F0[i] > 1.0) {
        morphedF0[i] = Math.max(F0_WIDE_MIN, Math.min(F0_SYNTH_MAX, clip.m33F0[i] * 2 ** ((targetSt * f0W) / 12)));
      }
    }

    // Continuous creak irregularity control matching engine/m33_voice_morph.py:1025-1061
    if (!customSrc14 && supportsCreakIrreg && morphedM33.length > 0) {
      const irregScale = creakIrreg <= 0.30 ? creakIrreg / 0.30 : 1.0 + ((creakIrreg - 0.30) / 0.70) * 0.65;
      const dpTarget = Math.max(0.0, Math.min(1.0, targetSrc14[7] * (0.45 + 0.55 * irregScale)));
      const flTarget = Math.max(0.0, Math.min(100.0, targetSrc14[6] * (0.35 + 0.65 * irregScale)));
      const shimTarget = Math.max(0.0, Math.min(100.0, Math.max(targetSrc14[12], creakIrreg * 35.0)));
      for (let i = 0; i < morphedM33.length; i++) {
        const rIn = clip.m33Rows[i];
        const rOut = morphedM33[i];
        const w = effectiveW[i];
        rOut[27] = Math.max(M33_MIN[27], Math.min(M33_MAX[27], (1.0 - w) * rIn[27] + w * dpTarget));
        rOut[26] = Math.max(M33_MIN[26], Math.min(M33_MAX[26], (1.0 - w) * rIn[26] + w * flTarget));
        rOut[32] = Math.max(M33_MIN[32], Math.min(M33_MAX[32], (1.0 - w) * rIn[32] + w * shimTarget));
      }
      const f0JitterRatio = presetExtra?.f0_jitter_ratio ?? 0.0;
      const prPulseRatio = presetExtra?.pr_pulse_ratio ?? 0.0;
      if ((f0JitterRatio > 1e-4 || prPulseRatio > 1e-4) && creakIrreg > 1e-4) {
        for (let i = 0; i < morphedM33.length; i++) {
          const tSec = i / 50.0;
          const jGate = gate ? rawW[i] * Math.min(clip.voicedGate[i] / 0.75, 1.0) : rawW[i];
          if (f0JitterRatio > 1e-4 && morphedF0[i] > 1.0) {
            const f0Wave =
              0.50 * Math.sin(2.0 * Math.PI * 17.3 * tSec + 0.4) +
              0.32 * Math.sin(2.0 * Math.PI * 11.1 * tSec + 1.9) +
              0.18 * Math.sin(2.0 * Math.PI * 5.7 * tSec + 3.1);
            const f0Next = morphedF0[i] * Math.exp(jGate * (f0JitterRatio * irregScale) * f0Wave);
            morphedF0[i] = Math.max(F0_WIDE_MIN, Math.min(F0_SYNTH_MAX, f0Next));
          }
          if (prPulseRatio > 1e-4) {
            const prWave =
              0.55 * Math.sin(2.0 * Math.PI * 13.7 * tSec + 1.1) +
              0.30 * Math.sin(2.0 * Math.PI * 8.3 * tSec + 2.5) +
              0.15 * Math.sin(2.0 * Math.PI * 4.9 * tSec + 0.2);
            const prMod = Math.max(0.35, Math.min(1.35, 1.0 + jGate * (prPulseRatio * irregScale) * prWave));
            morphedM33[i][20] = Math.max(0.0, Math.min(1600.0, morphedM33[i][20] * prMod));
          }
        }
      }
    }

    const embA = await ensureClipSpeakerEmbedding(clip, signal);
    const spkRefA: SpeakerRenderRef = { wavBase64: clip.wavBase64, embedding: embA };
    const [audioB64, baselineB64] = await Promise.all([
      renderM33ToWavBase64(morphedM33, Array.from(morphedF0), morphedVoiced, spkRefA, audioGain, signal),
      clip.baselineCache.get(audioGain) ?? renderM33ToWavBase64(clip.m33Rows, clip.m33F0, clip.m33Voiced, spkRefA, audioGain, signal),
    ]);
    clip.baselineCache.set(audioGain, baselineB64);

    const out: MixerRender = {
      audio_base64: audioB64,
      rate_hz: 48000,
      baseline_audio_base64: baselineB64,
      baseline_rate_hz: 48000,
      label: preset?.label ?? '发声调制',
      device_effective: 'cpu',
      synth_ms: Math.round(performance.now() - started),
      out_dur_sec: clip.durSec,
      applied_curves: { preset: effectiveW },
      f0_shift_st: f0Coupling ? Number(targetSt.toFixed(2)) : 0,
    };
    return { ok: true, ...out } as unknown as T;
  }

  if (action === 'render_dual') {
    const clipB = requireClip(body.source_id);
    const anchors = body.anchors as readonly { t_a: number; t_b: number }[] | undefined;
    const curves = (body.curves ?? {}) as Record<string, MorphKnot[] | undefined>;
    const deltaGroups = new Set(Array.isArray(body.delta_groups) ? (body.delta_groups as string[]) : []);
    const activeGroups = Object.keys(curves).filter((g) => g in GROUP_M33_INDICES);

    const timingKnots = curves.timing;
    const timingEngaged = Boolean(
      anchors?.length && timingKnots?.some((k) => Number(k.v) > 0.005),
    );
    let rowsAWork: number[][];
    let f0AWork: number[];
    let voicedAWork: number[];
    let voicedGateWork: number[];
    let speechGateWork: number[];
    let rowsBWork: number[][];
    let f0BWork: number[];
    let voicedBWork: number[];
    let nOut: number;

    if (timingEngaged && anchors && timingKnots) {
      const wTimingA = sampleCurve(timingKnots, clip.m33Rows.length, interp, smoothMs);
      const maps = buildTimingMorphedMaps(clip.m33Rows.length, clipB.m33Rows.length, anchors, wTimingA, 50);
      nOut = maps.nOut;
      rowsAWork = interpRowsByMap(clip.m33Rows, maps.mapA);
      f0AWork = interpSeriesByMap(clip.m33F0, maps.mapA);
      voicedAWork = interpSeriesByMap(clip.m33Voiced, maps.mapA);
      voicedGateWork = interpSeriesByMap(clip.voicedGate, maps.mapA);
      speechGateWork = interpSeriesByMap(clip.speechGate, maps.mapA);
      rowsBWork = interpRowsByMap(clipB.m33Rows, maps.mapB);
      f0BWork = interpSeriesByMap(clipB.m33F0, maps.mapB);
      voicedBWork = interpSeriesByMap(clipB.m33Voiced, maps.mapB);
    } else {
      nOut = clip.m33Rows.length;
      rowsAWork = clip.m33Rows;
      f0AWork = clip.m33F0;
      voicedAWork = clip.m33Voiced;
      voicedGateWork = clip.voicedGate;
      speechGateWork = clip.speechGate;
      const frameMapB = Array.from({ length: nOut }, (_, i) =>
        warpFrameIndex((i + 0.5) / 50, clip.durSec, clipB.durSec, anchors, clipB.m33Rows.length),
      );
      rowsBWork = frameMapB.map((j) => clipB.m33Rows[j]);
      f0BWork = frameMapB.map((j) => clipB.m33F0[j]);
      voicedBWork = frameMapB.map((j) => clipB.m33Voiced[j]);
    }

    const sampled: Record<string, number[]> = {};
    for (const g of [...activeGroups, 'speaker', 'timing']) {
      if (curves[g]) sampled[g] = sampleCurve(curves[g], nOut, interp, smoothMs);
    }

    const activeIndicesB = rowsBWork.map((r, idx) => (r[20] > 120 ? idx : -1)).filter((idx) => idx >= 0);
    const refIdxPoolB = activeIndicesB.length ? activeIndicesB : rowsBWork.map((_, idx) => idx);
    const medianOf = (vals: number[]): number => {
      const sorted = vals.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
      if (!sorted.length) return 0;
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    };
    const bRef = Array.from({ length: M33_WIDTH }, (_, col) => medianOf(refIdxPoolB.map((idx) => rowsBWork[idx][col])));
    const bRefF0 = medianOf(refIdxPoolB.map((idx) => f0BWork[idx]));

    const VOICE_ONLY_GROUPS = new Set(['glottis', 'f0_pr']);
    let dualF0ShiftSt = 0;
    const dualF0RefCurve =
      f0Coupling && !activeGroups.includes('f0_pr')
        ? (sampled.speaker ?? sampled.glottis)
        : undefined;
    if (dualF0RefCurve && clip.medianF0Hz > 20 && clipB.medianF0Hz > 20) {
      dualF0ShiftSt = Math.max(-12, Math.min(12, 12 * Math.log2(clipB.medianF0Hz / clip.medianF0Hz)));
    }
    const morphedF0 = f0AWork.slice();
    const morphedVoiced = voicedAWork.slice();
    const morphedM33 = rowsAWork.map((rA, i) => {
      const next = [...rA];
      const rB = rowsBWork[i];
      for (const g of activeGroups) {
        const wRaw = sampled[g]?.[i] ?? 0;
        const groupGate = VOICE_ONLY_GROUPS.has(g) ? voicedGateWork[i] : speechGateWork[i];
        const w = gate ? wRaw * groupGate : wRaw;
        if (w <= 1e-6) continue;
        const isDelta = deltaGroups.has(g);
        if (g === 'f0_pr' && morphedF0[i] > 1.0 && f0BWork[i] > 1.0) {
          if (isDelta) {
            const rawTarget = morphedF0[i] + (f0BWork[i] - bRefF0);
            const targetVal = Math.max(20, Math.min(1200, rawTarget));
            morphedF0[i] = morphedF0[i] + (targetVal - morphedF0[i]) * w;
          } else {
            const logBlend = (1 - w) * Math.log(morphedF0[i]) + w * Math.log(f0BWork[i]);
            morphedF0[i] = Math.max(20, Math.min(1200, Math.exp(logBlend)));
          }
        }
        if (g === 'glottis') {
          morphedVoiced[i] = morphedVoiced[i] + (voicedBWork[i] - morphedVoiced[i]) * w;
        }
        for (const col of GROUP_M33_INDICES[g]) {
          if (col === 20 && rA[20] <= 5.0) continue;
          const lo = M33_MIN[col];
          const hi = M33_MAX[col];
          const rawTarget = isDelta ? next[col] + (rB[col] - bRef[col]) : rB[col];
          const targetVal = isDelta ? Math.max(lo, Math.min(hi, rawTarget)) : rawTarget;
          next[col] = Math.max(lo, Math.min(hi, next[col] + (targetVal - next[col]) * w));
        }
      }
      if (next[25] <= 0.05) {
        morphedVoiced[i] = Math.min(morphedVoiced[i], Math.max(0, next[25] / 0.05));
      }
      if (dualF0RefCurve && Math.abs(dualF0ShiftSt) > 1e-3 && morphedF0[i] > 1.0) {
        const f0W = gate ? dualF0RefCurve[i] * voicedGateWork[i] : dualF0RefCurve[i];
        if (f0W > 1e-4) {
          morphedF0[i] = Math.max(20, Math.min(1200, morphedF0[i] * 2 ** ((dualF0ShiftSt * f0W) / 12)));
        }
      }
      return next;
    });

    const spkCurve = sampled.speaker;
    let minSpkW = 0;
    let maxSpkW = 0;
    if (spkCurve && spkCurve.length > 0) {
      minSpkW = spkCurve[0];
      maxSpkW = spkCurve[0];
      for (let i = 1; i < spkCurve.length; i++) {
        if (spkCurve[i] < minSpkW) minSpkW = spkCurve[i];
        if (spkCurve[i] > maxSpkW) maxSpkW = spkCurve[i];
      }
    }
    const needSpkB = maxSpkW > 1e-4;
    const embA = await ensureClipSpeakerEmbedding(clip, signal);
    const embB = needSpkB ? await ensureClipSpeakerEmbedding(clipB, signal) : null;
    const spkRefA: SpeakerRenderRef = { wavBase64: clip.wavBase64, embedding: embA };
    const spkRefB: SpeakerRenderRef = { wavBase64: clipB.wavBase64, embedding: embB };

    const renderMorphedDual = async (): Promise<string> => {
      if (!spkCurve || maxSpkW <= 1e-4) {
        return renderM33ToWavBase64(morphedM33, morphedF0, morphedVoiced, spkRefA, audioGain, signal);
      }
      if (minSpkW >= 0.999) {
        return renderM33ToWavBase64(morphedM33, morphedF0, morphedVoiced, spkRefB, audioGain, signal);
      }
      if (maxSpkW - minSpkW <= 1e-3 && embA && embB) {
        const blendedEmb = slerpSpeakerEmbedding(embA, embB, 0.5 * (minSpkW + maxSpkW));
        return renderM33ToWavBase64(
          morphedM33,
          morphedF0,
          morphedVoiced,
          { wavBase64: clipB.wavBase64, embedding: blendedEmb },
          audioGain,
          signal,
        );
      }
      // Time-varying speaker morph: render both A & B with identical deterministic V5 excitation seed
      // (phase-locked sample-for-sample), crossfade along the 50 Hz speaker curve, then apply gain once.
      const resA = await renderM33ToPcm(morphedM33, morphedF0, morphedVoiced, spkRefA, 'original', signal);
      const resB = await renderM33ToPcm(morphedM33, morphedF0, morphedVoiced, spkRefB, 'original', signal);
      const mixed = crossfadePcmBy50HzCurve(resA.pcm, resB.pcm, spkCurve, resA.sampleRate);
      const finalPcm = audioGain === 'original' ? mixed : applyPeakGainToPcm(mixed);
      return encodeMonoWavBase64(finalPcm, resA.sampleRate);
    };

    const audioB64 = await renderMorphedDual();
    const baselineB64 =
      clip.baselineCache.get(audioGain)
      ?? (await renderM33ToWavBase64(clip.m33Rows, clip.m33F0, clip.m33Voiced, spkRefA, audioGain, signal));
    clip.baselineCache.set(audioGain, baselineB64);

    const outDurSec = Number((nOut / 50).toFixed(3));
    const alignInfo: MixerAlignInfo = {
      mode: timingEngaged ? 'anchors_timing' : anchors?.length ? 'textgrid' : 'linear',
      num_anchors: anchors?.length ?? 0,
      frames_a: clip.m33Rows.length,
      frames_b: clipB.m33Rows.length,
      dur_ratio: Number((nOut / Math.max(1, clip.m33Rows.length)).toFixed(3)),
    };
    const out: MixerRender = {
      audio_base64: audioB64,
      rate_hz: 48000,
      baseline_audio_base64: baselineB64,
      baseline_rate_hz: 48000,
      label: '双人器官混合',
      device_effective: 'cpu',
      synth_ms: Math.round(performance.now() - started),
      out_dur_sec: outDurSec,
      applied_curves: sampled,
      f0_shift_st: Number(dualF0ShiftSt.toFixed(2)),
      align_mode: anchors?.length ? 'textgrid' : 'linear',
      align_info: alignInfo,
    };
    return { ok: true, ...out } as unknown as T;
  }

  throw new Error(`不支持的浏览器发声调音台操作：${String(action)}`);
}

export { ANALYSIS_HOP_SAMPLES };
