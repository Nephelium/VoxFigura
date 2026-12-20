export const M33_WIDTH = 33;
export const F0_WIDE_MIN = 20.0;
export const F0_WIDE_MAX = 1200.0;
export const F0_SYNTH_MAX = 3200.0;
export const HIGH_F0_XOVER_LO = 600.0;
export const HIGH_F0_XOVER_HI = 690.0;
export const HIGH_F0_PROBE_HZ = 240.0;
export const HIGH_F0_LOGH_EDGE_SIGMA = 0.42;
export const HIGH_F0_GAIN_STEP_SIGMA = 0.65;
export const HIGH_F0_CONSONANT_FLUX_LO = 0.35;
export const HIGH_F0_CONSONANT_FLUX_SPAN = 0.55;
export const HIGH_F0_CONSONANT_TURB_LO = -3.55;
export const HIGH_F0_CONSONANT_TURB_SPAN = 1.05;
export const HIGH_F0_NOISE_HF_RELEASE_LO_HZ = 1800.0;
export const HIGH_F0_NOISE_HF_RELEASE_SPAN_HZ = 1000.0;
export const HIGH_F0_NOISE_HF_RELEASE_MAX = 0.88;
export const LOW_F0_TIMBRE_HI = 80.0;
export const LOW_F0_PROBE_HZ = 160.0;
export const MID_HIGH_VALLEY_GUARD_LO = 360.0;
export const MID_HIGH_VALLEY_GUARD_HI = 430.0;
export const MID_HIGH_VALLEY_GUARD_MAX_ATTEN = 2.6;
export const MID_HIGH_VALLEY_GUARD_RAD = 15;
export const V5_NOISE_SPIKE_RAD = 3;
export const V5_NOISE_VOICED_FREQ_CAP = 0.70;
export const V5_NOISE_ALL_FREQ_CAP = 1.15;
export const V5_NOISE_VOICED_TIME_CAP = 0.70;
export const V5_NOISE_SOFT_KNEE = -0.15;
export const V5_NOISE_SOFT_CAP = 0.20;

export const M33_NAMES = [
  'HX', 'HY', 'JX', 'JA', 'LP', 'LD', 'VS', 'VO', 'TCX', 'TCY',
  'TTX', 'TTY', 'TBX', 'TBY', 'TS1', 'TS2', 'TS3', 'TRX', 'TRY', 'LH',
  'PR', 'XB', 'XT', 'CA', 'LAG', 'RA', 'FL', 'DP', 'SKEW', 'REG',
  'ASP_G', 'ASP_TILT', 'SHIM',
] as const;

export const M33_INDEX = {
  HX: 0, HY: 1, JX: 2, JA: 3, LP: 4, LD: 5, VS: 6, VO: 7, TCX: 8, TCY: 9,
  TTX: 10, TTY: 11, TBX: 12, TBY: 13, TS1: 14, TS2: 15, TS3: 16, TRX: 17, TRY: 18, LH: 19,
  PR: 20, XB: 21, XT: 22, CA: 23, LAG: 24, RA: 25, FL: 26, DP: 27, SKEW: 28, REG: 29,
  ASP_G: 30, ASP_TILT: 31, SHIM: 32,
} as const;

export const M33_MIN = Float32Array.of(
  0.0, -6.0, -0.5, -7.0, -1.0, -2.0, 0.0, -0.1, -3.0, -3.0,
  1.5, -3.0, -3.0, -3.0, 0.0, 0.0, -1.0, -4.0, -6.0, -1.0,
  0.0, -0.05, -0.05, -0.25, 0.0, -1.0, 0.0, 0.0, -0.5, 0.0,
  0.0, -1.0, 0.0,
);

export const M33_MAX = Float32Array.of(
  1.0, -3.5, 0.0, 0.0, 1.0, 4.0, 1.0, 1.5, 4.0, 1.0,
  7.5, 2.5, 6.5, 5.0, 1.0, 1.0, 1.0, 2.0, 0.0, 1.0,
  1600.0, 0.30, 0.30, 0.25, 3.1415, 1.0, 100.0, 1.0, 0.5, 1.0,
  1.0, 1.0, 100.0,
);

export const M33_NEUTRAL = Float32Array.of(
  0.50, -4.75, -0.10, -2.50, 0.00, 0.90, 0.40, -0.10, 0.10, -1.40,
  4.20, -1.00, 2.20, 0.00, 0.20, 0.00, 0.00, -1.80, -2.40, 0.00,
  800.0, 0.05, 0.05, 0.02, 1.222, 1.0, 20.0, 0.0, 0.15, 0.15,
  0.0, 0.0, 0.0,
);

export const REST_M33_PHYS = Float32Array.of(
  0.2826, -4.875404, -0.0711, -4.032121, 0.204001, 0.229023, 0.5615, -0.1,
  0.076805, -2.158131, 4.170966, -0.291514, 2.079013, -0.776175, 0.1763, 0.1265, 0.0314,
  -1.80, -2.40, 0.00,
  0.0, 0.0, 0.0, 0.12, 0.0, 0.0, 0.0, 0.0, 0.15, 0.15, 0.0, 0.0, 0.0,
);

export const SOURCE14_M33_INDICES = [20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 19] as const;
export const M33_TO_VTL19 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 17, 18, 14, 15, 16] as const;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export function normalizeM33Rows(rows: readonly ArrayLike<number>[]): Float32Array<ArrayBuffer> {
  const out = new Float32Array(rows.length * M33_WIDTH);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const base = i * M33_WIDTH;
    for (let j = 0; j < M33_WIDTH; j++) {
      const lo = M33_MIN[j];
      const hi = M33_MAX[j];
      const clipped = clamp(row[j], lo, hi);
      out[base + j] = 2 * (clipped - lo) / (hi - lo) - 1;
    }
  }
  return out;
}

export function normalizeM33Flat(phys: Float32Array, frames: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(frames * M33_WIDTH);
  for (let i = 0; i < frames; i++) {
    const base = i * M33_WIDTH;
    for (let j = 0; j < M33_WIDTH; j++) {
      const lo = M33_MIN[j];
      const hi = M33_MAX[j];
      const clipped = clamp(phys[base + j], lo, hi);
      out[base + j] = 2 * (clipped - lo) / (hi - lo) - 1;
    }
  }
  return out;
}

export function denormalizeM33Row(norm: ArrayLike<number>, offset = 0): number[] {
  const out = new Array<number>(M33_WIDTH);
  for (let j = 0; j < M33_WIDTH; j++) {
    const c = clamp(norm[offset + j], -1, 1);
    out[j] = 0.5 * (c + 1) * (M33_MAX[j] - M33_MIN[j]) + M33_MIN[j];
  }
  return out;
}

export function denormalizeM33Flat(norm: ArrayLike<number>, frames: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(frames * M33_WIDTH);
  for (let i = 0; i < frames; i++) {
    const base = i * M33_WIDTH;
    for (let j = 0; j < M33_WIDTH; j++) {
      const c = clamp(norm[base + j], -1, 1);
      out[base + j] = 0.5 * (c + 1) * (M33_MAX[j] - M33_MIN[j]) + M33_MIN[j];
    }
  }
  return out;
}

/**
 * Project 33-dim M33 physical row (PR in Pa) + F0 (Hz) to browser legacy 27-dim M27 (PR in Pa).
 * Mirrors engine/m33_onnx_runtime.py::m33_phys_to_m27_dpa with browser Pa pressure convention.
 */
export function m33PhysToM27PaRow(phys: ArrayLike<number>, f0Hz: number, offset = 0): number[] {
  const out = new Array<number>(27);
  for (let j = 0; j < 17; j++) out[j] = phys[offset + j];
  out[17] = Number.isFinite(f0Hz) && f0Hz > 0 ? f0Hz : 130.0;
  out[18] = clamp(phys[offset + 20], 0, 1600);
  out[19] = phys[offset + 21]; // XB
  out[20] = phys[offset + 22]; // XT
  out[21] = phys[offset + 23]; // CA
  out[22] = phys[offset + 24]; // LAG
  out[23] = phys[offset + 25]; // RA
  out[24] = phys[offset + 27]; // DP -> PS slot
  out[25] = phys[offset + 26]; // FL
  out[26] = phys[offset + 32]; // SHIM
  return out;
}

export interface M27LiftResult {
  m33Phys: number[][];
  f0Hz: Float32Array<ArrayBuffer>;
  voiced: Float32Array<ArrayBuffer>;
}

/**
 * Lift browser 27-dim M27 rows (PR already in Pa!) to native 33-dim M33 + f0Hz + soft voiced ramp.
 * Exact VoQS-aware mirror of engine/m33_onnx_runtime.py::m27_dpa_to_m33_phys (without dPa/10 division).
 */
export function m27PaToM33Phys(
  rows27Pa: readonly ArrayLike<number>[],
  options?: {
    trxTryLh?: readonly [number, number, number][];
    voicedOverride?: ArrayLike<number>;
  },
): M27LiftResult {
  const T = rows27Pa.length;
  const m33Phys: number[][] = new Array(T);
  const f0Hz = new Float32Array(T);
  const voiced = new Float32Array(T);
  const isWhisperArr = new Uint8Array(T);
  const aspRaw = new Float32Array(T);

  for (let t = 0; t < T; t++) {
    const r = rows27Pa[t];
    const row = Array.from(M33_NEUTRAL);
    for (let j = 0; j < 17; j++) row[j] = r[j];
    const ext = options?.trxTryLh?.[t];
    if (ext) {
      row[17] = ext[0];
      row[18] = ext[1];
      row[19] = ext[2];
    }

    const f0 = Number.isFinite(r[17]) && r[17] > 0 ? r[17] : 130.0;
    const prPa = clamp(r[18], 0.0, 1600.0);
    const xb = r[19];
    const xt = r[20];
    const ca = r[21];
    const lag = r[22];
    const ra = r[23];
    const psRaw = clamp(r[24], -1.0, 1.0);
    const fl = clamp(r[25], 0.0, 100.0);
    const shim = clamp(r[26], 0.0, 100.0);

    const isActive = prPa > 30.0;
    const vOverride = options?.voicedOverride;
    const isVoiced = vOverride !== undefined ? vOverride[t] > 0.5 : (ra > 0.12 && isActive);
    const isWhisper = isActive && !isVoiced && (ca > 0.04 || xb > 0.08);
    const isCreaky = isVoiced && (f0 < 80.0 || (shim >= 35.0 && fl >= 45.0));
    const isBreathy = isVoiced && !isCreaky && ca >= 0.06 && psRaw < 0.0;

    const dpFromF0 = clamp((80.0 - f0) / 35.0, 0.0, 1.0) * 0.58;
    const dpFromPert = clamp((shim - 30.0) / 50.0, 0.0, 1.0) * clamp((fl - 40.0) / 40.0, 0.0, 1.0) * 0.60;
    const dp = isCreaky ? Math.max(dpFromF0, dpFromPert) : 0.0;

    const raEff = isBreathy ? Math.min(ra, 0.45) : ra;
    const shimEff = isCreaky && shim > 35.0 ? 35.0 + (shim - 35.0) * 0.15 : shim;

    const regLag = clamp((0.85 - lag) / 0.70, 0.0, 1.0);
    const isFalsetto = isVoiced && !isBreathy && !isCreaky && (lag < 0.60 || (lag < 0.95 && f0 > 210.0));
    let reg = isFalsetto ? clamp(0.25 + regLag * 0.65, 0.20, 0.92) : 0.05;
    if (xb < 0.025 && ca < 0.01) reg = Math.min(reg, 0.05);
    if (isCreaky) reg = Math.min(reg, 0.05);

    let skew = 0.15 + (psRaw - 0.45) * 0.38
      - clamp((ca - 0.04) * 2.0, 0.0, 0.40)
      - clamp((reg - 0.25) * 0.35, 0.0, 0.25)
      + clamp((0.035 - xb) * 3.5, 0.0, 0.22);
    if (isCreaky) skew = Math.max(skew, 0.28);
    skew = clamp(skew, -0.5, 0.5);

    let aspG = clamp((ca - 0.035) * 3.8 + Math.max(0.0, xb - 0.07) * 2.2, 0.0, 0.85);
    if (isBreathy) aspG = clamp(Math.max(aspG, 0.42), 0.0, 0.85);
    if (isWhisper) aspG = clamp(0.58 + Math.max(0.0, ca) * 1.6, 0.50, 0.95);
    if (!isActive) aspG = 0.0;

    isWhisperArr[t] = isWhisper ? 1 : 0;
    aspRaw[t] = aspG;

    row[20] = prPa;
    row[21] = xb;
    row[22] = xt;
    row[23] = ca;
    row[24] = lag;
    row[25] = raEff;
    row[26] = fl;
    row[27] = dp;
    row[28] = skew;
    row[29] = reg;
    row[32] = shimEff;

    m33Phys[t] = row;
    f0Hz[t] = f0;
    voiced[t] = vOverride !== undefined
      ? clamp(vOverride[t], 0.0, 1.0)
      : (isActive ? clamp((ra - 0.06) / 0.14, 0.0, 1.0) : 0.0);
  }

  for (let t = 0; t < T; t++) {
    const aspSmoothed = T >= 3
      ? 0.2 * aspRaw[Math.max(0, t - 1)] + 0.6 * aspRaw[t] + 0.2 * aspRaw[Math.min(T - 1, t + 1)]
      : aspRaw[t];
    const aspTilt = isWhisperArr[t] ? -0.10 : (aspSmoothed > 0.15 ? -0.15 : 0.0);
    const row = m33Phys[t];
    row[30] = aspSmoothed;
    row[31] = aspTilt;
    for (let j = 0; j < M33_WIDTH; j++) {
      row[j] = clamp(row[j], M33_MIN[j], M33_MAX[j]);
    }
  }

  return { m33Phys, f0Hz, voiced };
}

/**
 * Exact mirror of engine/m33_voice_morph.py::apply_creak_irregularity_to_synthesis_50hz.
 */
export function applyCreakIrregularityToM33(
  m33Phys: number[][],
  f0Hz: Float32Array,
  voiced: ArrayLike<number>,
  creakMask: readonly boolean[],
  fps = 50.0,
): { m33Phys: number[][]; f0Hz: Float32Array<ArrayBuffer> } {
  const n = m33Phys.length;
  const outPhys = m33Phys.map((r) => r.slice());
  const outF0 = new Float32Array(f0Hz);
  if (n === 0) return { m33Phys: outPhys, f0Hz: outF0 };

  let anyActive = false;
  for (let i = 0; i < n; i++) {
    if (creakMask[i] && outPhys[i][27] > 0.08 && outPhys[i][20] > 30.0 && voiced[i] > 0.25 && outF0[i] > 1.0) {
      anyActive = true;
      break;
    }
  }
  if (!anyActive) return { m33Phys: outPhys, f0Hz: outF0 };

  for (let i = 0; i < n; i++) {
    const row = outPhys[i];
    const dp = row[27];
    const pr = row[20];
    const reg = row[29];
    const aspG = row[30];
    const v = voiced[i];
    const f0 = outF0[i];
    if (!(creakMask[i] && dp > 0.08 && pr > 30.0 && v > 0.25 && f0 > 1.0)) continue;

    const isFalsettoCreak = reg > 0.35;
    const isWhisperyCreak = !isFalsettoCreak && aspG > 0.30;
    const isDeepCreak = !isFalsettoCreak && !isWhisperyCreak && (f0 < 50.0 || dp >= 0.45);

    const f0JitRatio = isFalsettoCreak ? 0.09 : isWhisperyCreak ? 0.09 : isDeepCreak ? 0.12 : 0.08;
    const prPlsRatio = isFalsettoCreak ? 0.28 : isWhisperyCreak ? 0.16 : isDeepCreak ? 0.28 : 0.18;
    const refDp = isFalsettoCreak ? 0.80 : isWhisperyCreak ? 0.56 : isDeepCreak ? 0.52 : 0.38;

    const creakW = clamp(dp / Math.max(refDp, 1e-3), 0.0, 1.0);
    const jGate = creakW * clamp(v / 0.75, 0.0, 1.0);

    const shimFloor = 0.8 + (10.5 - 0.8) * creakW;
    if (row[32] < shimFloor) row[32] = shimFloor;

    const tSec = i / fps;
    const f0Wave = 0.50 * Math.sin(2 * Math.PI * 17.3 * tSec + 0.4)
      + 0.32 * Math.sin(2 * Math.PI * 11.1 * tSec + 1.9)
      + 0.18 * Math.sin(2 * Math.PI * 5.7 * tSec + 3.1);
    const prWave = 0.55 * Math.sin(2 * Math.PI * 13.7 * tSec + 1.1)
      + 0.30 * Math.sin(2 * Math.PI * 8.3 * tSec + 2.5)
      + 0.15 * Math.sin(2 * Math.PI * 4.9 * tSec + 0.2);

    outF0[i] = clamp(f0 * Math.exp(jGate * f0JitRatio * f0Wave), F0_WIDE_MIN, F0_SYNTH_MAX);
    const prMod = clamp(1.0 + jGate * prPlsRatio * prWave, 0.35, 1.35);
    row[20] = clamp(pr * prMod, 0.0, 1600.0);
  }
  return { m33Phys: outPhys, f0Hz: outF0 };
}
