import type { Clip } from '@vocalcut/core';
import type { AnnotationControlReference } from '@/components/research/annotation-audio';
import { M33_MAX, M33_MIN, M33_WIDTH, REST_M33_PHYS } from './browser-m33';

export interface SynthesisTimbreAnchor {
  version: 1;
  f0_quantiles_hz: number[];
  pressure_quantiles_pa: number[];
  frames_per_step: number;
  silence_frames: number;
}

export interface ResolvedBrowserTimbreAnchor {
  m33Rows: number[][];
  f0Hz: Float32Array;
  voiced: Float32Array;
  lengthFrames: number;
}

export const TIMBRE_ANCHOR_VOWELS = ['a', 'i', 'u', 'e', 'o', 'ə'] as const;
const TIMBRE_ANCHOR_QUANTILES = [0.15, 0.30, 0.50, 0.70, 0.85, 0.95] as const;
export const TIMBRE_ANCHOR_DEFAULT_FRAMES_PER_STEP = 25;
export const TIMBRE_ANCHOR_DEFAULT_SILENCE_FRAMES = 25;
const ANCHOR_F0_MIN_HZ = 85;
const ANCHOR_F0_MAX_HZ = 580;
const ANCHOR_PR_MIN_PA = 120;
const ANCHOR_PR_MAX_PA = 1550;

/**
 * Exact 33-D physical poses for the 6 balanced canonical vowels ['a','i','u','e','o','ə']
 * extracted from `canonical_m33_poses_narrow.json` with `LH` (index 19) zeroed so the
 * discarded song-wide anchor never triggers the `|LH| > 0.15 cm` VTLN formant warp.
 */
export const CANONICAL_ANCHOR_VOWEL_M33_PHYS: readonly (readonly number[])[] = [
  // a
  [
    0.24805, -4.40212, -0.08887, -5.7967, -0.1855, 1.6387, 0.40185, -0.08,
    0.49055, -2.0938, 3.5448, -1.23835, 2.51997, -0.7108, 0.2344, 0.10255, 0.1484,
    -2.3536, -2.6748, 0.0,
    901.2, 0.044, 0.044, 0.0174, 1.3223, 0.8828, 9.18, 0.0137, 0.189, 0.0293, 0.0293, 0.0017, 2.54,
  ],
  // i
  [
    0.8467, -4.90687, -0.1162, -3.40095, -0.0464, 1.0498, 0.5624, -0.08,
    2.4278, -0.6602, 4.5318, -0.92677, 3.62388, 0.8752, 0.23045, 0.0547, 0.1348,
    -0.6163, -1.0548, 0.0,
    835.76, 0.046, 0.0478, 0.0151, 1.2685, 0.9062, 9.18, 0.0117, 0.1895, 0.0371, 0.0293, -0.0138, 1.955,
  ],
  // u
  [
    0.5703, -5.2065, -0.05175, -4.29975, 0.5664, 0.2413, 0.5453, -0.08,
    -0.2931, -1.289, 3.126, -0.99662, 1.7747, -0.2228, 0.18555, 0.084, 0.0862,
    -1.3954, -3.2358, 0.0,
    941.44, 0.0481, 0.0481, 0.0176, 1.2456, 0.832, 9.96, 0.0195, 0.1665, 0.0664, 0.0391, -0.0301, 3.32,
  ],
  // e
  [
    0.49195, -4.58887, -0.1162, -4.97315, -0.2324, 1.3384, 0.464, -0.05624,
    1.79885, -1.4454, 3.9888, -1.0233, 2.82635, -0.0508, 0.17285, 0.1172, 0.1699,
    -1.4425, -1.6992, 0.0,
    871.84, 0.0409, 0.0416, 0.0135, 1.313, 0.9141, 9.765, 0.0137, 0.2021, 0.043, 0.0254, -0.0247, 3.71,
  ],
  // o
  [
    0.3965, -5.0185, -0.09863, -4.85345, 0.3516, 0.622, 0.58275, -0.05936,
    -0.51185, -1.7734, 3.4893, -1.09315, 1.9286, -0.9064, 0.1836, 0.0879, 0.1013,
    -1.9786, -3.3939, 0.0,
    860.96, 0.0433, 0.044, 0.0137, 1.2924, 0.8867, 9.67, 0.0195, 0.1944, 0.0469, 0.0234, -0.0645, 2.735,
  ],
  // ə
  [
    0.40675, -4.913, -0.11132, -4.9287, 0.0361, 0.9544, 0.5525, -0.08,
    0.09855, -1.9376, 3.7794, -0.72273, 2.32048, -0.6328, 0.1953, 0.0957, 0.1348,
    -1.9813, -2.9247, 0.0,
    903.52, 0.0426, 0.0437, 0.0137, 1.3039, 0.8906, 9.765, 0.0166, 0.1885, 0.0527, 0.0293, -0.0441, 4.005,
  ],
];

function weightedQuantiles(items: readonly { value: number; weight: number }[], probs: readonly number[]): number[] {
  if (!items.length) return [];
  const sorted = [...items].sort((a, b) => a.value - b.value);
  const totalWeight = sorted.reduce((sum, item) => sum + item.weight, 0);
  if (!(totalWeight > 0)) return probs.map(() => sorted[Math.floor(sorted.length / 2)].value);
  return probs.map((p) => {
    const target = p * totalWeight;
    let acc = 0;
    for (let i = 0; i < sorted.length; i++) {
      acc += sorted[i].weight;
      if (acc >= target) return sorted[i].value;
    }
    return sorted[sorted.length - 1].value;
  });
}

function quantizeClamp(value: number, lo: number, hi: number, step: number): number {
  const clamped = Math.max(lo, Math.min(hi, value));
  return Math.max(lo, Math.min(hi, Math.round(clamped / step) * step));
}

/**
 * Build a compact, cache-stable song-wide timbre anchor from the full compiled clip
 * (or reconstructed reference trajectory) so every windowed & streamed chunk shares
 * consistent global Conformer GroupNorm / self-attention statistics.
 */
export function buildClipTimbreAnchor(
  clip: Clip,
  f0RefHz = 220,
  reference?: AnnotationControlReference,
): SynthesisTimbreAnchor | undefined {
  const safeRefHz = Number.isFinite(f0RefHz) && f0RefHz > 0 ? f0RefHz : 220;
  const f0Samples: { value: number; weight: number }[] = [];
  const prSamples: { value: number; weight: number }[] = [];

  if (reference?.m27RowsPa?.length) {
    for (const row of reference.m27RowsPa) {
      if (row.length < 24) continue;
      const f0 = row[17];
      const pr = row[18];
      const ra = row[23];
      if (Number.isFinite(pr) && pr > 40 && Number.isFinite(ra) && ra > 0.12 && Number.isFinite(f0) && f0 > 0) {
        f0Samples.push({ value: f0, weight: 1 });
        prSamples.push({ value: pr, weight: 1 });
      }
    }
  } else {
    const pins = clip.annotation_controls?.f0_pins ?? [];
    for (const id of clip.syllable_order) {
      const syl = clip.syllables[id];
      if (!syl || syl.end_smp <= syl.start_smp) continue;
      const hasVoiced = syl.segments.some((seg) => seg.role !== 'rest' && seg.voiced !== false);
      if (!hasVoiced) continue;
      const weight = Math.max(1, syl.end_smp - syl.start_smp);

      const pressurePts = (syl.overrides?.pressure ?? [])
        .map((pt) => pt.pressure_pa)
        .filter((pa) => Number.isFinite(pa) && pa > 50);
      const sylPr = pressurePts.length
        ? pressurePts.reduce((sum, pa) => sum + pa, 0) / pressurePts.length
        : 800;
      prSamples.push({ value: sylPr, weight });

      let addedPitch = false;
      for (const target of syl.targets) {
        const cand = target.candidates.user ?? target.candidates.transfer ?? target.candidates.score ?? target.candidates.default;
        if (!cand || !Number.isFinite(cand.b_end_st)) continue;
        const hz = safeRefHz * Math.pow(2, cand.b_end_st / 12);
        if (Number.isFinite(hz) && hz > 0) {
          f0Samples.push({ value: hz, weight: Math.max(1, target.end_smp - target.start_smp) });
          addedPitch = true;
        }
      }
      if (!addedPitch) {
        const overlappingPin = pins.find((p) => p.end_smp > syl.start_smp && p.start_smp < syl.end_smp && p.points.length > 0);
        const pinVals = overlappingPin
          ? overlappingPin.points.map((pt) => pt.f0_hz).filter((hz) => Number.isFinite(hz) && hz > 0)
          : [];
        const pinHz = pinVals.length
          ? pinVals.reduce((sum, hz) => sum + hz, 0) / pinVals.length
          : safeRefHz;
        f0Samples.push({ value: pinHz, weight });
      }
    }
  }

  if (!f0Samples.length || !prSamples.length) return undefined;

  const f0Qs = weightedQuantiles(f0Samples, TIMBRE_ANCHOR_QUANTILES)
    .map((hz) => quantizeClamp(hz, ANCHOR_F0_MIN_HZ, ANCHOR_F0_MAX_HZ, 5));
  const prQs = weightedQuantiles(prSamples, TIMBRE_ANCHOR_QUANTILES)
    .map((pa) => quantizeClamp(pa, ANCHOR_PR_MIN_PA, ANCHOR_PR_MAX_PA, 25));

  return {
    version: 1,
    f0_quantiles_hz: f0Qs,
    pressure_quantiles_pa: prQs,
    frames_per_step: TIMBRE_ANCHOR_DEFAULT_FRAMES_PER_STEP,
    silence_frames: TIMBRE_ANCHOR_DEFAULT_SILENCE_FRAMES,
  };
}

export function timbreAnchorCacheKey(anchor: SynthesisTimbreAnchor | undefined): string {
  if (!anchor) return '';
  return `v${anchor.version}:${anchor.f0_quantiles_hz.join(',')}|${anchor.pressure_quantiles_pa.join(',')}|${anchor.frames_per_step}|${anchor.silence_frames}`;
}

export function validateTimbreAnchor(raw: unknown): SynthesisTimbreAnchor | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('timbre_anchor 须为对象');
  }
  const obj = raw as Record<string, unknown>;
  const version = obj.version ?? 1;
  if (version !== 1) throw new Error('timbre_anchor.version 仅支持 1');
  const f0Raw = obj.f0_quantiles_hz;
  const prRaw = obj.pressure_quantiles_pa;
  if (!Array.isArray(f0Raw) || !Array.isArray(prRaw) || f0Raw.length < 2 || f0Raw.length > 8 || f0Raw.length !== prRaw.length) {
    throw new Error('timbre_anchor 须包含 2–8 个等长的 f0_quantiles_hz 与 pressure_quantiles_pa');
  }
  const f0Qs: number[] = [];
  const prQs: number[] = [];
  for (let i = 0; i < f0Raw.length; i++) {
    const f0 = f0Raw[i];
    const pr = prRaw[i];
    if (typeof f0 !== 'number' || !Number.isFinite(f0) || f0 < 40 || f0 > 600) {
      throw new Error(`timbre_anchor.f0_quantiles_hz[${i}] 超出合法范围 [40, 600] Hz`);
    }
    if (typeof pr !== 'number' || !Number.isFinite(pr) || pr < 0 || pr > 1600) {
      throw new Error(`timbre_anchor.pressure_quantiles_pa[${i}] 超出合法范围 [0, 1600] Pa`);
    }
    f0Qs.push(f0);
    prQs.push(pr);
  }
  const framesPerStep = obj.frames_per_step ?? TIMBRE_ANCHOR_DEFAULT_FRAMES_PER_STEP;
  const silenceFrames = obj.silence_frames ?? TIMBRE_ANCHOR_DEFAULT_SILENCE_FRAMES;
  if (typeof framesPerStep !== 'number' || !Number.isInteger(framesPerStep) || framesPerStep < 10 || framesPerStep > 40) {
    throw new Error('timbre_anchor.frames_per_step 须为 [10, 40] 整数');
  }
  if (typeof silenceFrames !== 'number' || !Number.isInteger(silenceFrames) || silenceFrames < 10 || silenceFrames > 50) {
    throw new Error('timbre_anchor.silence_frames 须为 [10, 50] 整数');
  }
  return {
    version: 1,
    f0_quantiles_hz: f0Qs,
    pressure_quantiles_pa: prQs,
    frames_per_step: framesPerStep,
    silence_frames: silenceFrames,
  };
}

/**
 * Expand a validated `SynthesisTimbreAnchor` into 50 Hz M33 physical rows, F0, and voicing
 * for prepending to `Tract2Vox-Lite` chunks in the browser worker.
 */
export function buildBrowserTimbreAnchorM33(raw: unknown): ResolvedBrowserTimbreAnchor | undefined {
  const anchor = validateTimbreAnchor(raw);
  if (!anchor) return undefined;
  const nSteps = anchor.f0_quantiles_hz.length;
  const totalFrames = nSteps * anchor.frames_per_step + anchor.silence_frames;
  const m33Rows: number[][] = new Array(totalFrames);
  const f0Hz = new Float32Array(totalFrames);
  const voiced = new Float32Array(totalFrames);

  let cursor = 0;
  for (let i = 0; i < nSteps; i++) {
    const base = CANONICAL_ANCHOR_VOWEL_M33_PHYS[i % CANONICAL_ANCHOR_VOWEL_M33_PHYS.length];
    const row = base.slice();
    row[19] = 0.0; // LH strictly 0
    row[20] = Math.max(M33_MIN[20], Math.min(M33_MAX[20], anchor.pressure_quantiles_pa[i]));
    row[25] = Math.max(row[25], 0.88);
    row[27] = 0.0; // DP = 0
    row[30] = Math.min(row[30], 0.04); // clean modal ASP_G
    for (let j = 0; j < M33_WIDTH; j++) {
      row[j] = Math.max(M33_MIN[j], Math.min(M33_MAX[j], row[j]));
    }
    const f0Val = anchor.f0_quantiles_hz[i];
    const vVal = row[20] > 30 ? 1.0 : 0.0;
    for (let k = 0; k < anchor.frames_per_step; k++) {
      m33Rows[cursor] = row.slice();
      f0Hz[cursor] = f0Val;
      voiced[cursor] = vVal;
      cursor++;
    }
  }
  const medF0 = anchor.f0_quantiles_hz[Math.floor(nSteps / 2)];
  for (let k = 0; k < anchor.silence_frames; k++) {
    const rest = Array.from(REST_M33_PHYS);
    rest[19] = 0.0;
    m33Rows[cursor] = rest;
    f0Hz[cursor] = medF0;
    voiced[cursor] = 0.0;
    cursor++;
  }
  return { m33Rows, f0Hz, voiced, lengthFrames: totalFrames };
}
