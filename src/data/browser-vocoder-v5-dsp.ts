import {
  denormalizeM33Flat,
  F0_SYNTH_MAX,
  F0_WIDE_MAX,
  F0_WIDE_MIN,
  HIGH_F0_CONSONANT_FLUX_LO,
  HIGH_F0_CONSONANT_FLUX_SPAN,
  HIGH_F0_CONSONANT_TURB_LO,
  HIGH_F0_CONSONANT_TURB_SPAN,
  HIGH_F0_GAIN_STEP_SIGMA,
  HIGH_F0_LOGH_EDGE_SIGMA,
  HIGH_F0_NOISE_HF_RELEASE_LO_HZ,
  HIGH_F0_NOISE_HF_RELEASE_MAX,
  HIGH_F0_NOISE_HF_RELEASE_SPAN_HZ,
  HIGH_F0_PROBE_HZ,
  HIGH_F0_XOVER_HI,
  HIGH_F0_XOVER_LO,
  LOW_F0_PROBE_HZ,
  LOW_F0_TIMBRE_HI,
  M33_MAX,
  M33_MIN,
  M33_WIDTH,
  MID_HIGH_VALLEY_GUARD_HI,
  MID_HIGH_VALLEY_GUARD_LO,
  MID_HIGH_VALLEY_GUARD_MAX_ATTEN,
  MID_HIGH_VALLEY_GUARD_RAD,
  normalizeM33Flat,
  V5_NOISE_ALL_FREQ_CAP,
  V5_NOISE_SOFT_CAP,
  V5_NOISE_SOFT_KNEE,
  V5_NOISE_SPIKE_RAD,
  V5_NOISE_VOICED_FREQ_CAP,
  V5_NOISE_VOICED_TIME_CAP,
} from './browser-m33';

export const V5_SR = 24_000;
export const V5_HOP_CTRL = 480;
export const V5_HOP_STFT = 240;
export const V5_N_FFT = 1024;
export const V5_N_BINS = V5_N_FFT / 2 + 1; // 513

export interface M33V5NsfParams {
  v5_td_fir_hnm: boolean;
  sr: number;
  hop_ctrl: number;
  hop_stft: number;
  n_fft: number;
  fir_len: number;
  fir_tail: number;
  n_harmonics: number;
  w_imp_decay: number;
  jit_fl: number;
  jit_dp: number;
  jit_rescue: number;
  jit_cap: number;
  /** Core 2.2 legacy harmonic tilt coupling (+0.085 * ASP_G). Set false in V5.1 Route A+ decoupled models. */
  asp_tilt_in_harm?: boolean;
  /** Multiplier for >360 Hz harmonic valley guard attenuation [0..2]; 0 disables guard, default 1.0 (Core 2.2). */
  valley_guard_scale?: number;
  /** Multiplier for runtime |LH| > 0.15 VTLN frequency warp [0..2]; 0 disables warp, default 1.0 (Core 2.2). */
  runtime_lh_vtln_scale?: number;
}

export const DEFAULT_M33_V5_NSF_PARAMS: Readonly<M33V5NsfParams> = {
  v5_td_fir_hnm: true,
  sr: 24000,
  hop_ctrl: 480,
  hop_stft: 240,
  n_fft: 1024,
  fir_len: 384,
  fir_tail: 48,
  n_harmonics: 64,
  w_imp_decay: 0.085,
  jit_fl: 0.018,
  jit_dp: 0.036,
  jit_rescue: 0.048,
  jit_cap: 0.09,
  asp_tilt_in_harm: true,
  valley_guard_scale: 1.0,
  runtime_lh_vtln_scale: 1.0,
};

export interface V5NoisePack {
  jitRand100Hz: Float32Array;
  randTable: Float32Array;
  nWb: Float32Array;
}

export interface V5OnnxOutputs {
  log_mag: Float32Array;
  delta_cos: Float32Array;
  delta_sin: Float32Array;
  free_cos: Float32Array;
  free_sin: Float32Array;
  noise_log_mag: Float32Array;
}

export interface V5ExcitationStft {
  frames: number;
  excLogMag: Float32Array<ArrayBuffer>;
  excUCos: Float32Array<ArrayBuffer>;
  excUSin: Float32Array<ArrayBuffer>;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

// ---------------------------------------------------------------------------
// Precomputed 1024-point radix-2 FFT / rFFT / irFFT (Float64 precision)
// Forward:  X[k] = sum_n x[n] * exp(-j 2*pi*k*n / N)
// Inverse:  x[n] = (1/N) * sum_k X[k] * exp(+j 2*pi*k*n / N)
// ---------------------------------------------------------------------------

const BIT_REV_1024 = new Uint16Array(V5_N_FFT);
const TWIDDLE_COS_1024 = new Float64Array(V5_N_FFT / 2);
const TWIDDLE_SIN_1024 = new Float64Array(V5_N_FFT / 2);
const HANN_PERIODIC_1024 = new Float64Array(V5_N_FFT);
const HANN_SQ_1024 = new Float64Array(V5_N_FFT);
const MP_WEIGHTS_1024 = new Float64Array(V5_N_FFT);
const HANN_GATE_432 = new Float64Array(432);

(() => {
  for (let i = 0; i < V5_N_FFT; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < 10; b++) {
      r = (r << 1) | (x & 1);
      x >>>= 1;
    }
    BIT_REV_1024[i] = r;
    const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / V5_N_FFT);
    HANN_PERIODIC_1024[i] = h;
    HANN_SQ_1024[i] = h * h;
  }
  for (let k = 0; k < V5_N_FFT / 2; k++) {
    const angle = (2 * Math.PI * k) / V5_N_FFT;
    TWIDDLE_COS_1024[k] = Math.cos(angle);
    TWIDDLE_SIN_1024[k] = Math.sin(angle);
  }
  MP_WEIGHTS_1024[0] = 1.0;
  for (let k = 1; k < V5_N_FFT / 2; k++) MP_WEIGHTS_1024[k] = 2.0;
  MP_WEIGHTS_1024[V5_N_FFT / 2] = 1.0;

  let gateSum = 0;
  for (let i = 0; i < 432; i++) {
    const v = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 431);
    HANN_GATE_432[i] = v;
    gateSum += v;
  }
  for (let i = 0; i < 432; i++) HANN_GATE_432[i] /= gateSum;
})();

function fft1024InPlace(re: Float64Array, im: Float64Array, inverse: boolean): void {
  for (let i = 0; i < V5_N_FFT; i++) {
    const j = BIT_REV_1024[i];
    if (j > i) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let size = 2; size <= V5_N_FFT; size <<= 1) {
    const half = size >>> 1;
    const step = V5_N_FFT / size;
    for (let i = 0; i < V5_N_FFT; i += size) {
      for (let k = 0; k < half; k++) {
        const tw = k * step;
        const wr = TWIDDLE_COS_1024[tw];
        const wi = sign * TWIDDLE_SIN_1024[tw];
        const even = i + k;
        const odd = even + half;
        const or = re[odd];
        const oi = im[odd];
        const tr = wr * or - wi * oi;
        const ti = wr * oi + wi * or;
        re[odd] = re[even] - tr;
        im[odd] = im[even] - ti;
        re[even] += tr;
        im[even] += ti;
      }
    }
  }
  if (inverse) {
    const invN = 1.0 / V5_N_FFT;
    for (let i = 0; i < V5_N_FFT; i++) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

export function rfft1024(
  input: ArrayLike<number>,
  outRe: Float64Array,
  outIm: Float64Array,
  workRe: Float64Array,
  workIm: Float64Array,
): void {
  for (let i = 0; i < V5_N_FFT; i++) {
    workRe[i] = input[i];
    workIm[i] = 0;
  }
  fft1024InPlace(workRe, workIm, false);
  for (let k = 0; k < V5_N_BINS; k++) {
    outRe[k] = workRe[k];
    outIm[k] = workIm[k];
  }
}

export function irfft1024(
  inRe: ArrayLike<number>,
  inIm: ArrayLike<number> | null,
  out: Float64Array,
  workRe: Float64Array,
  workIm: Float64Array,
): void {
  workRe[0] = inRe[0];
  workIm[0] = 0;
  for (let k = 1; k < V5_N_FFT / 2; k++) {
    const r = inRe[k];
    const im = inIm ? inIm[k] : 0;
    workRe[k] = r;
    workIm[k] = im;
    workRe[V5_N_FFT - k] = r;
    workIm[V5_N_FFT - k] = -im;
  }
  workRe[V5_N_FFT / 2] = inRe[V5_N_FFT / 2];
  workIm[V5_N_FFT / 2] = 0;
  fft1024InPlace(workRe, workIm, true);
  for (let i = 0; i < V5_N_FFT; i++) out[i] = workRe[i];
}

// ---------------------------------------------------------------------------
// Deterministic Seeded PRNG (Mulberry32 + guarded Box-Muller)
// ---------------------------------------------------------------------------

export function generateV5NoisePack(frames50Hz: number, seed = 20261122): V5NoisePack {
  let state = seed >>> 0;
  const nextUniform = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare: number | null = null;
  const nextGaussian = (): number => {
    if (spare !== null) {
      const v = spare;
      spare = null;
      return v;
    }
    const u1 = Math.max(nextUniform(), 1e-12);
    const u2 = nextUniform();
    const mag = Math.sqrt(-2.0 * Math.log(u1));
    const theta = 2.0 * Math.PI * u2;
    spare = mag * Math.sin(theta);
    return mag * Math.cos(theta);
  };

  const nJit = Math.max(1, frames50Hz * 2);
  const jitRand100Hz = new Float32Array(nJit);
  for (let i = 0; i < nJit; i++) jitRand100Hz[i] = nextGaussian();

  const randTable = new Float32Array(4096);
  for (let i = 0; i < 4096; i++) randTable[i] = nextUniform() * 2.0 - 1.0;

  const nWb = new Float32Array(frames50Hz * V5_HOP_CTRL);
  for (let i = 0; i < nWb.length; i++) nWb[i] = nextGaussian();

  return { jitRand100Hz, randTable, nWb };
}

// ---------------------------------------------------------------------------
// GlottisNSF24kV5 (exact mirror of synthesize_glottis_nsf_v4_24k_np)
// ---------------------------------------------------------------------------

function interp1dAlignFalse(src: ArrayLike<number>, targetLen: number): Float64Array {
  const srcLen = src.length;
  const out = new Float64Array(targetLen);
  if (srcLen <= 1) {
    out.fill(srcLen === 1 ? src[0] : 0);
    return out;
  }
  const scale = srcLen / targetLen;
  const maxIdx = srcLen - 1;
  for (let i = 0; i < targetLen; i++) {
    const coord = clamp((i + 0.5) * scale - 0.5, 0, maxIdx);
    const i0 = Math.floor(coord);
    const i1 = i0 < maxIdx ? i0 + 1 : maxIdx;
    const w = coord - i0;
    out[i] = src[i0] * (1 - w) + src[i1] * w;
  }
  return out;
}

export function fillUnvoicedF0Smooth(
  f0Hz: ArrayLike<number>,
  voiced: ArrayLike<number>,
  f0Max = F0_WIDE_MAX,
): Float32Array<ArrayBuffer> {
  const T = f0Hz.length;
  const out = new Float32Array(T);
  if (T === 0) return out;
  if (T === 1) {
    out[0] = voiced[0] > 0.5 ? clamp(f0Hz[0], F0_WIDE_MIN, f0Max) : 120.0;
    return out;
  }
  const f0Clip = new Float32Array(T);
  const vMask = new Uint8Array(T);
  let voicedCount = 0;
  for (let i = 0; i < T; i++) {
    f0Clip[i] = clamp(f0Hz[i], F0_WIDE_MIN, f0Max);
    if (voiced[i] > 0.5) {
      vMask[i] = 1;
      voicedCount++;
    }
  }
  if (voicedCount === 0) {
    out.fill(120.0);
    return out;
  }
  if (voicedCount === T) {
    out.set(f0Clip);
    return out;
  }

  const leftVal = new Float32Array(T);
  const leftIdx = new Int32Array(T);
  let lastVal = -1;
  let lastIdx = -1;
  for (let i = 0; i < T; i++) {
    if (vMask[i]) {
      lastVal = f0Clip[i];
      lastIdx = i;
    }
    leftVal[i] = lastVal;
    leftIdx[i] = lastIdx;
  }

  const rightVal = new Float32Array(T);
  const rightIdx = new Int32Array(T);
  let nextVal = -1;
  let nextIdx = -1;
  for (let i = T - 1; i >= 0; i--) {
    if (vMask[i]) {
      nextVal = f0Clip[i];
      nextIdx = i;
    }
    rightVal[i] = nextVal;
    rightIdx[i] = nextIdx;
  }

  for (let i = 0; i < T; i++) {
    if (vMask[i]) {
      out[i] = f0Clip[i];
    } else if (leftIdx[i] >= 0 && rightIdx[i] >= 0) {
      const distL = i - leftIdx[i];
      const distR = rightIdx[i] - i;
      const alpha = distL / (distL + distR + 1e-6);
      out[i] = leftVal[i] * (1 - alpha) + rightVal[i] * alpha;
    } else if (leftIdx[i] >= 0) {
      out[i] = leftVal[i];
    } else if (rightIdx[i] >= 0) {
      out[i] = rightVal[i];
    } else {
      out[i] = 120.0;
    }
  }
  return out;
}

export function synthesizeGlottisNsfV4_24k(
  m33Norm: ArrayLike<number>,
  f0Hz: ArrayLike<number>,
  voiced: ArrayLike<number>,
  noise: Pick<V5NoisePack, 'jitRand100Hz' | 'randTable'>,
  params: Readonly<M33V5NsfParams> = DEFAULT_M33_V5_NSF_PARAMS,
): Float32Array<ArrayBuffer> {
  const T = f0Hz.length;
  const sr = params.sr;
  const hopCtrl = params.hop_ctrl;
  const L = T * hopCtrl;
  if (L === 0) return new Float32Array(0);

  const f0Filled = fillUnvoicedF0Smooth(f0Hz, voiced);
  const pr01 = new Float64Array(T);
  const raRaw = new Float64Array(T);
  const fl01 = new Float64Array(T);
  const dp01 = new Float64Array(T);
  const skewM11 = new Float64Array(T);
  const reg01 = new Float64Array(T);
  const asp01 = new Float64Array(T);
  const shim01 = new Float64Array(T);
  const creakRescue = new Float64Array(T);
  const vGate = new Float64Array(T);
  const f0Safe = new Float64Array(T);

  for (let t = 0; t < T; t++) {
    const base = t * M33_WIDTH;
    const pr = clamp((m33Norm[base + 20] + 1) * 0.5, 0, 1);
    const ra = clamp(m33Norm[base + 25], -1, 1);
    const fl = clamp((m33Norm[base + 26] + 1) * 0.5, 0, 1);
    const dp = clamp((m33Norm[base + 27] + 1) * 0.5, 0, 1);
    const skew = clamp(m33Norm[base + 28], -1, 1);
    const reg = clamp((m33Norm[base + 29] + 1) * 0.5, 0, 1);
    const asp = clamp((m33Norm[base + 30] + 1) * 0.5, 0, 1);
    const shim = clamp((m33Norm[base + 32] + 1) * 0.5, 0, 1);

    const rescue = clamp((dp - 0.10) / 0.16, 0, 1) * clamp((ra - 0.10) / 0.18, 0, 1) * (pr > 0.08 ? 1 : 0);
    const vIn = clamp(voiced[t], 0, 1);
    const vEff = Math.max(vIn, rescue);
    const vg = clamp(vEff * clamp((ra + 0.25) / 1.25, 0, 1) * (pr > 0.02 ? 1 : 0), 0, 1);
    const f0FryCap = clamp(58.0 - 20.0 * dp, 32.0, 62.0);
    const f0Use = (vIn < 0.5 && rescue > 0.05 && f0Filled[t] > 95.0) ? f0FryCap : f0Filled[t];

    pr01[t] = pr;
    raRaw[t] = ra;
    fl01[t] = fl;
    dp01[t] = dp;
    skewM11[t] = skew;
    reg01[t] = reg;
    asp01[t] = asp;
    shim01[t] = shim;
    creakRescue[t] = rescue;
    vGate[t] = vg;
    f0Safe[t] = f0Use;
  }

  const f0Up = interp1dAlignFalse(f0Safe, L);
  const vUp = interp1dAlignFalse(vGate, L);
  const prUp = interp1dAlignFalse(pr01, L);
  const flUp = interp1dAlignFalse(fl01, L);
  const dpUp = interp1dAlignFalse(dp01, L);
  const rescueUp = interp1dAlignFalse(creakRescue, L);
  const skewUp = interp1dAlignFalse(skewM11, L);
  const regUp = interp1dAlignFalse(reg01, L);
  const aspUp = interp1dAlignFalse(asp01, L);
  const shimUp = interp1dAlignFalse(shim01, L);
  const jitUp = interp1dAlignFalse(noise.jitRand100Hz.subarray(0, Math.max(1, 2 * T)), L);

  const f0Jit = new Float64Array(L);
  const cumCycles = new Float64Array(L);
  const s1 = new Float64Array(L);
  const c1 = new Float64Array(L);
  const tiltSlope = new Float64Array(L);

  let phaseAcc = 0.0;
  const invSr = 1.0 / sr;
  const twoPi = 2.0 * Math.PI;
  const aspTiltCoef = params.asp_tilt_in_harm === false ? 0.0 : 0.085;
  for (let i = 0; i < L; i++) {
    const jClip = clamp(jitUp[i], -2.0, 2.0);
    const jitDepth = clamp(
      params.jit_fl * clamp(flUp[i] - 0.25, 0, 0.75) + params.jit_dp * dpUp[i] + params.jit_rescue * rescueUp[i],
      0,
      params.jit_cap,
    );
    const f = clamp(f0Up[i] * (1.0 + jitDepth * jClip), F0_WIDE_MIN, F0_WIDE_MAX);
    f0Jit[i] = f;
    phaseAcc += f * invSr;
    cumCycles[i] = phaseAcc;
    const p1 = twoPi * (phaseAcc - Math.floor(phaseAcc));
    s1[i] = Math.sin(p1);
    c1[i] = Math.cos(p1);
    tiltSlope[i] = clamp(0.042 + 0.080 * regUp[i] + aspTiltCoef * aspUp[i] - 0.028 * skewUp[i], 0.015, 0.24);
  }

  const nHarm = params.n_harmonics;
  const taper = new Float64Array(nHarm);
  taper.fill(1.0);
  if (nHarm > 12) {
    for (let i = 0; i < 12; i++) {
      taper[nHarm - 12 + i] = 0.5 * (1.0 + Math.cos((Math.PI * i) / 11));
    }
  }
  const wModal = new Float64Array(nHarm);
  const wImp = new Float64Array(nHarm);
  let sumM = 0;
  let sumI = 0;
  for (let k = 0; k < nHarm; k++) {
    wModal[k] = (k + 1) ** -0.85;
    wImp[k] = Math.exp(-params.w_imp_decay * k);
    sumM += wModal[k];
    sumI += wImp[k];
  }
  for (let k = 0; k < nHarm; k++) {
    wModal[k] /= sumM;
    wImp[k] /= sumI;
  }

  const modalHarm = new Float64Array(L);
  const impHarm = new Float64Array(L);
  const nyqHi = 0.48 * sr;
  const nyqWidth = 0.04 * sr;
  const invNyqWidth = 1.0 / nyqWidth;

  // Sample-outer loop keeps scalar harmonic recurrence (sk, ck, tiltPow) in CPU registers,
  // computes Math.exp(-tiltSlope) once per active sample instead of 64x, and skips silent frames.
  for (let i = 0; i < L; i++) {
    if (vUp[i] <= 0) continue;
    const f = f0Jit[i];
    const kMax = Math.min(nHarm, Math.ceil(nyqHi / Math.max(f, 1e-3)));
    if (kMax <= 0) continue;
    const s1i = s1[i];
    const c1i = c1[i];
    const decay = Math.exp(-tiltSlope[i]);
    let sk = s1i;
    let ck = c1i;
    let tiltPow = 1.0;
    let mAcc = 0.0;
    let iAcc = 0.0;
    for (let kIdx = 0; kIdx < kMax; kIdx++) {
      const kNum = kIdx + 1;
      const nyqRaw = (nyqHi - f * kNum) * invNyqWidth;
      const nyq = nyqRaw >= 1.0 ? 1.0 : nyqRaw <= 0.0 ? 0.0 : nyqRaw;
      const tap = taper[kIdx];
      if (nyq > 0 && tap !== 0) {
        const tapNyq = tap * nyq;
        mAcc += wModal[kIdx] * tiltPow * tapNyq * sk;
        iAcc += wImp[kIdx] * tapNyq * ck;
      }
      if (kIdx + 1 < kMax) {
        const nextSk = sk * c1i + ck * s1i;
        ck = ck * c1i - sk * s1i;
        sk = nextSk;
        tiltPow *= decay;
      }
    }
    modalHarm[i] = mAcc;
    impHarm[i] = iAcc;
  }

  const excHar = new Float32Array(L);
  const randTable = noise.randTable;
  let needHiCreak = false;
  for (let i = 0; i < L; i++) {
    const f = f0Jit[i];
    const dp = dpUp[i];
    const creakAmt = clamp(dp * 1.15 + (clamp(78.0 - f, 0, 58.0) / 58.0) * 0.85 + rescueUp[i] * 0.70, 0, 1);
    const excCore = (1.0 - creakAmt) * modalHarm[i] + creakAmt * (impHarm[i] * 1.25);

    const cyc = cumCycles[i];
    const pHalf = twoPi * ((cyc * 0.5) % 1.0);
    const pThird = twoPi * ((cyc / 3.0) % 1.0);
    const oddEvenMod = 1.0 - 0.80 * dp * (0.5 * (1.0 - Math.cos(pHalf)));
    const hiF0Gate = clamp(f - 160.0, 0, 140.0) / 140.0;
    const triMod = 1.0 - 0.40 * dp * hiF0Gate * (0.5 * (1.0 - Math.cos(pThird)));
    const subWave = (0.75 * Math.sin(pHalf) + 0.25 * Math.sin(pThird)) * (0.14 * dp);

    const cycleIdx = Math.floor(cyc) & 4095;
    const shimMod = clamp(1.0 + 0.36 * shimUp[i] * randTable[cycleIdx], 0.35, 1.65);

    const val = (excCore * oddEvenMod * triMod * shimMod + subWave) * vUp[i] * (0.3 + 0.7 * prUp[i]);
    excHar[i] = val;

    if (!needHiCreak && regUp[i] > 0.35 && dp > 0.30 && f > 180.0) {
      const hg = clamp((regUp[i] - 0.35) / 0.25, 0, 1) * clamp((dp - 0.30) / 0.40, 0, 1) * clamp((f - 180.0) / 80.0, 0, 1);
      if (hg > 1e-3) needHiCreak = true;
    }
  }

  if (needHiCreak) {
    let pulseAcc = 0.0;
    for (let i = 0; i < L; i++) {
      const tSec = i * invSr;
      const pulseHz = 44.0 + 4.5 * Math.sin(twoPi * 3.7 * tSec + 0.6) + 2.5 * Math.sin(twoPi * 7.1 * tSec + 1.9);
      pulseAcc += pulseHz * invSr;
      const hiCreakGate = clamp((regUp[i] - 0.35) / 0.25, 0, 1)
        * clamp((dpUp[i] - 0.30) / 0.40, 0, 1)
        * clamp((f0Jit[i] - 180.0) / 80.0, 0, 1);
      if (hiCreakGate > 0) {
        const pFrac = pulseAcc - Math.floor(pulseAcc);
        const pulseEnv = 0.20 + 0.80 * (0.5 * (1.0 + Math.cos(twoPi * pFrac))) ** 2.4;
        excHar[i] *= (1.0 - hiCreakGate) + hiCreakGate * pulseEnv * 1.35;
      }
    }
  }

  for (let i = 0; i < L; i++) {
    excHar[i] = clamp(excHar[i], -1.5, 1.5);
  }
  return excHar;
}

// ---------------------------------------------------------------------------
// 100 Hz Center STFT / iSTFT (n_fft=1024, hop=240, periodic Hann)
// ---------------------------------------------------------------------------

export function computeExcitationStft100Hz(wav24k: ArrayLike<number>): V5ExcitationStft {
  const L = wav24k.length;
  const pad = V5_N_FFT / 2; // 512
  const padded = new Float64Array(L + 2 * pad);
  if (L > pad) {
    for (let i = 0; i < pad; i++) padded[i] = wav24k[pad - i];
    for (let i = 0; i < L; i++) padded[pad + i] = wav24k[i];
    for (let i = 0; i < pad; i++) padded[pad + L + i] = wav24k[L - 2 - i];
  } else {
    for (let i = 0; i < L; i++) padded[pad + i] = wav24k[i];
  }

  const frames = Math.floor((padded.length - V5_N_FFT) / V5_HOP_STFT) + 1;
  // ONNX & Vocos layout is frequency-major: [513, frames]
  const excLogMag = new Float32Array(V5_N_BINS * frames);
  const excUCos = new Float32Array(V5_N_BINS * frames);
  const excUSin = new Float32Array(V5_N_BINS * frames);

  const frameBuf = new Float64Array(V5_N_FFT);
  const specRe = new Float64Array(V5_N_BINS);
  const specIm = new Float64Array(V5_N_BINS);
  const workRe = new Float64Array(V5_N_FFT);
  const workIm = new Float64Array(V5_N_FFT);

  for (let t = 0; t < frames; t++) {
    const start = t * V5_HOP_STFT;
    for (let i = 0; i < V5_N_FFT; i++) {
      frameBuf[i] = padded[start + i] * HANN_PERIODIC_1024[i];
    }
    rfft1024(frameBuf, specRe, specIm, workRe, workIm);
    for (let k = 0; k < V5_N_BINS; k++) {
      const re = specRe[k];
      const im = specIm[k];
      const mag = Math.sqrt(re * re + im * im + 1e-7);
      const idx = k * frames + t;
      excLogMag[idx] = Math.log(Math.max(mag, 1e-5));
      excUCos[idx] = re / mag;
      excUSin[idx] = im / mag;
    }
  }

  return { frames, excLogMag, excUCos, excUSin };
}

export function istft100HzCenter(
  specRe: Float64Array,
  specIm: Float64Array,
  frames: number,
  outLen: number,
): Float32Array<ArrayBuffer> {
  const pad = V5_N_FFT / 2;
  const totalLen = (frames - 1) * V5_HOP_STFT + V5_N_FFT;
  const y = new Float64Array(totalLen);
  const winSq = new Float64Array(totalLen);

  const inRe = new Float64Array(V5_N_BINS);
  const inIm = new Float64Array(V5_N_BINS);
  const frameOut = new Float64Array(V5_N_FFT);
  const workRe = new Float64Array(V5_N_FFT);
  const workIm = new Float64Array(V5_N_FFT);

  for (let t = 0; t < frames; t++) {
    for (let k = 0; k < V5_N_BINS; k++) {
      const idx = k * frames + t;
      inRe[k] = specRe[idx];
      inIm[k] = specIm[idx];
    }
    irfft1024(inRe, inIm, frameOut, workRe, workIm);
    const start = t * V5_HOP_STFT;
    for (let i = 0; i < V5_N_FFT; i++) {
      y[start + i] += frameOut[i] * HANN_PERIODIC_1024[i];
      winSq[start + i] += HANN_SQ_1024[i];
    }
  }

  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = pad + i;
    out[i] = y[pos] / Math.max(winSq[pos], 1e-8);
  }
  return out;
}

// ---------------------------------------------------------------------------
// VTLN Formant Warping for Larynx Height (LH)
// ---------------------------------------------------------------------------

export function warpLogMagVtln2d(
  lm: Float32Array,
  frames: number,
  alphaT: Float64Array,
  lifter: number,
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(lm);
  const col = new Float64Array(V5_N_BINS);
  const env = new Float64Array(V5_N_BINS);
  const cep = new Float64Array(V5_N_FFT);
  const envRe = new Float64Array(V5_N_BINS);
  const envIm = new Float64Array(V5_N_BINS);
  const workRe = new Float64Array(V5_N_FFT);
  const workIm = new Float64Array(V5_N_FFT);
  const maxBin = V5_N_BINS - 1; // 512

  for (let t = 0; t < frames; t++) {
    const a = alphaT[t];
    if (Math.abs(a - 1.0) < 1e-4) continue;
    for (let k = 0; k < V5_N_BINS; k++) col[k] = lm[k * frames + t];

    let srcForWarp: Float64Array;
    if (lifter > 0) {
      irfft1024(col, null, cep, workRe, workIm);
      for (let k = lifter; k <= V5_N_FFT - lifter; k++) cep[k] = 0;
      rfft1024(cep, envRe, envIm, workRe, workIm);
      for (let k = 0; k < V5_N_BINS; k++) env[k] = envRe[k];
      srcForWarp = env;
    } else {
      srcForWarp = col;
    }

    const invA = 1.0 / a;
    for (let k = 0; k < V5_N_BINS; k++) {
      const sk = clamp(k * invA, 0, maxBin);
      const k0 = Math.floor(sk);
      const k1 = k0 < maxBin ? k0 + 1 : maxBin;
      const w = sk - k0;
      const warped = srcForWarp[k0] * (1 - w) + srcForWarp[k1] * w;
      out[k * frames + t] = lifter > 0 ? (col[k] - env[k]) + warped : warped;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Causal Minimum-Phase Overlap-Save FIR Noise Filter (fir_len=384, tail=48)
// ---------------------------------------------------------------------------

export function tdMinphaseFirNoiseFilter(
  noiseLogMag: ArrayLike<number>,
  frames: number,
  nWb: ArrayLike<number>,
  params: Readonly<M33V5NsfParams> = DEFAULT_M33_V5_NSF_PARAMS,
  lmMax = 2.5,
  expMax = 3.0,
): Float32Array<ArrayBuffer> {
  const nFr = frames - 1;
  const hop = params.hop_stft;
  const firLen = params.fir_len;
  const tail = params.fir_tail;
  const L = nFr * hop;
  if (nFr <= 0) return new Float32Array(0);

  // Precompute all (frames) minimum-phase FIR spectra H_spec[t, 513]
  const hSpecRe = new Float64Array(frames * V5_N_BINS);
  const hSpecIm = new Float64Array(frames * V5_N_BINS);

  const taper = new Float64Array(tail);
  for (let i = 0; i < tail; i++) taper[i] = 0.5 * (1.0 + Math.cos((Math.PI * i) / (tail - 1)));

  const lmCol = new Float64Array(V5_N_BINS);
  const ceps = new Float64Array(V5_N_FFT);
  const specMinRe = new Float64Array(V5_N_BINS);
  const specMinIm = new Float64Array(V5_N_BINS);
  const hMinRe = new Float64Array(V5_N_BINS);
  const hMinIm = new Float64Array(V5_N_BINS);
  const hFull = new Float64Array(V5_N_FFT);
  const hFir = new Float64Array(V5_N_FFT);
  const workRe = new Float64Array(V5_N_FFT);
  const workIm = new Float64Array(V5_N_FFT);

  for (let t = 0; t < frames; t++) {
    for (let k = 0; k < V5_N_BINS; k++) {
      lmCol[k] = clamp(noiseLogMag[k * frames + t], -11.5, lmMax);
    }
    irfft1024(lmCol, null, ceps, workRe, workIm);
    for (let i = 0; i < V5_N_FFT; i++) ceps[i] *= MP_WEIGHTS_1024[i];
    rfft1024(ceps, specMinRe, specMinIm, workRe, workIm);
    for (let k = 0; k < V5_N_BINS; k++) {
      const mag = Math.exp(clamp(specMinRe[k], -12.0, expMax));
      const ang = specMinIm[k];
      hMinRe[k] = mag * Math.cos(ang);
      hMinIm[k] = mag * Math.sin(ang);
    }
    irfft1024(hMinRe, hMinIm, hFull, workRe, workIm);
    hFir.fill(0);
    for (let i = 0; i < firLen; i++) hFir[i] = hFull[i];
    const tailStart = firLen - tail;
    for (let i = 0; i < tail; i++) hFir[tailStart + i] *= taper[i];
    rfft1024(hFir, specMinRe, specMinIm, workRe, workIm);
    const dst = t * V5_N_BINS;
    for (let k = 0; k < V5_N_BINS; k++) {
      hSpecRe[dst + k] = specMinRe[k];
      hSpecIm[dst + k] = specMinIm[k];
    }
  }

  const padRight = V5_N_FFT - hop - firLen; // 400
  if (padRight < 0) throw new Error(`fir_len (${firLen}) + hop (${hop}) exceeds n_fft (${V5_N_FFT})`);
  const nPad = new Float64Array(firLen + L + padRight);
  for (let i = 0; i < L; i++) nPad[firLen + i] = nWb[i];

  const fade = new Float64Array(hop);
  for (let i = 0; i < hop; i++) fade[i] = 0.5 * (1.0 - Math.cos((Math.PI * i) / (hop - 1)));

  const wavNoi = new Float32Array(L);
  const nBlk = new Float64Array(V5_N_FFT);
  const nSpecRe = new Float64Array(V5_N_BINS);
  const nSpecIm = new Float64Array(V5_N_BINS);

  // Pack both real-valued inverse FFTs (yLeft = irfft(N * H_m), yRight = irfft(N * H_{m+1}))
  // into a single complex 1024-pt iFFT (Re = yLeft, Im = yRight): mathematically identical, 2x fewer iFFTs.
  for (let m = 0; m < nFr; m++) {
    const start = m * hop;
    for (let i = 0; i < V5_N_FFT; i++) nBlk[i] = nPad[start + i];
    rfft1024(nBlk, nSpecRe, nSpecIm, workRe, workIm);

    const h0 = m * V5_N_BINS;
    const h1 = (m + 1) * V5_N_BINS;

    workRe[0] = nSpecRe[0] * hSpecRe[h0];
    workIm[0] = nSpecRe[0] * hSpecRe[h1];
    const halfN = V5_N_FFT / 2;
    workRe[halfN] = nSpecRe[halfN] * hSpecRe[h0 + halfN];
    workIm[halfN] = nSpecRe[halfN] * hSpecRe[h1 + halfN];

    for (let k = 1; k < halfN; k++) {
      const nr = nSpecRe[k];
      const ni = nSpecIm[k];
      const h0r = hSpecRe[h0 + k];
      const h0i = hSpecIm[h0 + k];
      const ar = nr * h0r - ni * h0i;
      const ai = nr * h0i + ni * h0r;

      const h1r = hSpecRe[h1 + k];
      const h1i = hSpecIm[h1 + k];
      const br = nr * h1r - ni * h1i;
      const bi = nr * h1i + ni * h1r;

      workRe[k] = ar - bi;
      workIm[k] = ai + br;
      const conjIdx = V5_N_FFT - k;
      workRe[conjIdx] = ar + bi;
      workIm[conjIdx] = br - ai;
    }

    fft1024InPlace(workRe, workIm, true);

    for (let i = 0; i < hop; i++) {
      const w = fade[i];
      wavNoi[start + i] = workRe[firLen + i] * (1.0 - w) + workIm[firLen + i] * w;
    }
  }

  return wavNoi;
}

// ---------------------------------------------------------------------------
// Inner per-slice 24 kHz soft-knee aerodynamic silence gate
// ---------------------------------------------------------------------------

export function applyV5AerodynamicSilenceGate24k(
  wav24k: Float32Array<ArrayBuffer>,
  m33Norm: ArrayLike<number>,
  voiced: ArrayLike<number>,
): Float32Array<ArrayBuffer> {
  const T = voiced.length;
  const L = wav24k.length;
  if (T === 0 || L === 0) return wav24k;

  const active50 = new Float32Array(T);
  let anyBelow = false;
  for (let t = 0; t < T; t++) {
    const prPa = (m33Norm[t * M33_WIDTH + 20] + 1.0) * 0.5 * 1600.0;
    const act = Math.max(clamp((prPa - 5.0) / 55.0, 0, 1), clamp(voiced[t] / 0.35, 0, 1));
    active50[t] = act;
    if (act < 0.999) anyBelow = true;
  }

  if (anyBelow) {
    // Repeat each 50 Hz frame 480 times to length L
    const rep = new Float32Array(L);
    for (let t = 0; t < T; t++) {
      const val = active50[t];
      const start = t * V5_HOP_CTRL;
      const end = Math.min(L, start + V5_HOP_CTRL);
      rep.fill(val, start, end);
    }

    // 5 ms max-dilation (window 241, pad_dil = 120, mode='nearest') via O(L) monotonic deque
    const padDil = 120;
    const winDil = 2 * padDil + 1;
    const dilated = new Float32Array(L);
    const dequeIdx = new Int32Array(L + 2 * padDil);
    let head = 0;
    let tail = 0;
    const valAt = (pos: number) => rep[pos < 0 ? 0 : pos >= L ? L - 1 : pos];
    const total = L + 2 * padDil;
    for (let p = 0; p < total; p++) {
      const samplePos = p - padDil;
      const v = valAt(samplePos);
      while (tail > head && valAt(dequeIdx[tail - 1] - padDil) <= v) tail--;
      dequeIdx[tail++] = p;
      const minP = p - winDil + 1;
      while (dequeIdx[head] < minP) head++;
      if (p >= winDil - 1) {
        dilated[p - (winDil - 1)] = valAt(dequeIdx[head] - padDil);
      }
    }

    // 18 ms symmetric Hann smoothing (winLen = 432, denominator 431, edge-pad (216, 215))
    if (L >= 432) {
      const leftPad = 216;
      const winLen = 432;
      const padded = new Float32Array(L + winLen - 1);
      padded.fill(dilated[0], 0, leftPad);
      padded.set(dilated, leftPad);
      padded.fill(dilated[L - 1], leftPad + L);

      // Prefix sum to fast-path constant 0.0 / 1.0 windows without loss of accuracy
      const prefix = new Float64Array(padded.length + 1);
      for (let i = 0; i < padded.length; i++) prefix[i + 1] = prefix[i] + padded[i];

      for (let i = 0; i < L; i++) {
        const winSum = prefix[i + winLen] - prefix[i];
        let g: number;
        if (winSum <= 0) {
          g = 0;
        } else if (winSum >= winLen - 1e-9 && padded[i] === 1 && padded[i + winLen - 1] === 1) {
          g = 1;
        } else {
          let acc = 0;
          for (let k = 0; k < winLen; k++) acc += padded[i + k] * HANN_GATE_432[k];
          g = acc;
        }
        wav24k[i] *= g;
      }
    } else {
      for (let i = 0; i < L; i++) wav24k[i] *= dilated[i];
    }
  }

  for (let i = 0; i < L; i++) {
    wav24k[i] = clamp(wav24k[i], -1.0, 1.0);
  }
  return wav24k;
}

// ---------------------------------------------------------------------------
// Complete V5-Hybrid-TD-FIR post-ONNX synthesis
// ---------------------------------------------------------------------------

/**
 * Exact 1:1 mirror of `engine/m33_onnx_runtime.py:_apply_v5_noise_spike_guard_24k`.
 * Suppresses isolated 1-bin narrowband whistles and single-frame voicing-onset noise spikes
 * in `noise_log_mag` while keeping clean broadband fricatives, aspirations, and breathy/whisper untouched.
 */
export function applyV5NoiseSpikeGuard24k(
  nlmV5: Float32Array,
  m33Norm: ArrayLike<number>,
  voiced: ArrayLike<number>,
  frames: number,
): Float32Array {
  const T = voiced.length;
  const F = frames;
  if (F <= 0 || T <= 0 || nlmV5.length < V5_N_BINS * F) {
    return nlmV5;
  }

  const isModalVoiced = new Uint8Array(F);
  let anyModalMid = false;
  for (let f = 0; f < F; f++) {
    const tIdx = Math.min(T - 1, Math.floor((f * T) / F));
    const base = tIdx * M33_WIDTH;
    const aspG = 0.5 * (clamp(m33Norm[base + 30], -1.0, 1.0) + 1.0);
    const ca = 0.25 * clamp(m33Norm[base + 23], -1.0, 1.0);
    if (voiced[tIdx] > 0.5 && aspG < 0.25 && ca < 0.055) {
      isModalVoiced[f] = 1;
      if (f >= 1 && f <= F - 2) anyModalMid = true;
    }
  }

  const rad = V5_NOISE_SPIKE_RAD;
  const winLen = 2 * rad + 1;
  const win = new Float32Array(winLen);
  const nlm1 = new Float32Array(V5_N_BINS * F);
  let changed = false;

  for (let f = 0; f < F; f++) {
    const cap = isModalVoiced[f] ? V5_NOISE_VOICED_FREQ_CAP : V5_NOISE_ALL_FREQ_CAP;
    for (let b = 0; b < V5_N_BINS; b++) {
      for (let k = 0; k < winLen; k++) {
        const bi = clamp(b + k - rad, 0, V5_N_BINS - 1);
        win[k] = nlmV5[bi * F + f];
      }
      // Insertion sort for exact 7-element median
      for (let i = 1; i < winLen; i++) {
        const key = win[i];
        let j = i - 1;
        while (j >= 0 && win[j] > key) {
          win[j + 1] = win[j];
          j--;
        }
        win[j + 1] = key;
      }
      const med = win[rad];
      const idx = b * F + f;
      const orig = nlmV5[idx];
      const clamped = orig < med + cap ? orig : Math.fround(med + cap);
      nlm1[idx] = clamped;
      if (clamped !== orig) changed = true;
    }
  }

  let out = nlm1;
  if (F >= 3 && anyModalMid) {
    const nlm2 = new Float32Array(nlm1);
    for (let f = 1; f < F - 1; f++) {
      if (!isModalVoiced[f]) continue;
      for (let b = 0; b < V5_N_BINS; b++) {
        const rowOff = b * F;
        const left = nlm1[rowOff + f - 1];
        const right = nlm1[rowOff + f + 1];
        const nbrMax = left > right ? left : right;
        const lim = Math.fround(nbrMax + V5_NOISE_VOICED_TIME_CAP);
        const cur = nlm1[rowOff + f];
        if (cur > lim) {
          nlm2[rowOff + f] = lim;
          changed = true;
        }
      }
    }
    out = nlm2;
  }

  // Pass 3: smooth physical soft-knee saturation matching Python `_apply_v5_noise_spike_guard_24k`.
  const knee = Math.fround(V5_NOISE_SOFT_KNEE);
  const span = Math.fround(V5_NOISE_SOFT_CAP - V5_NOISE_SOFT_KNEE);
  const total = V5_N_BINS * F;
  for (let i = 0; i < total; i++) {
    const v = out[i];
    if (v > knee) {
      out[i] = Math.fround(knee + span * Math.tanh((v - knee) / span));
      changed = true;
    }
  }

  return changed ? out : nlmV5;
}

export function synthesizeTract2VoxV5Post(
  m33Norm: ArrayLike<number>,
  voiced: ArrayLike<number>,
  excStft: V5ExcitationStft,
  outputs: V5OnnxOutputs,
  nWb: ArrayLike<number>,
  params: Readonly<M33V5NsfParams> = DEFAULT_M33_V5_NSF_PARAMS,
  f0Hz?: ArrayLike<number>,
): Float32Array<ArrayBuffer> {
  const T = voiced.length;
  const F = excStft.frames;
  const L = T * params.hop_ctrl;

  let lmV5 = outputs.log_mag;
  let nlmV5 = outputs.noise_log_mag;

  // VTLN formant warping when |LH| > 0.15 (gated by runtime_lh_vtln_scale, default 1.0)
  const lhVtlnScale = clamp(params.runtime_lh_vtln_scale ?? 1.0, 0.0, 2.0);
  let needVtln = false;
  if (lhVtlnScale > 1e-4) {
    for (let t = 0; t < T; t++) {
      if (Math.abs(m33Norm[t * M33_WIDTH + 19]) > 0.15) {
        needVtln = true;
        break;
      }
    }
  }
  if (needVtln && T >= 1) {
    const alphaT = new Float64Array(F);
    const denom = Math.max(F - 1, 1);
    for (let f = 0; f < F; f++) {
      const tIdx = clamp(Math.round((f * (T - 1)) / denom), 0, T - 1);
      const lh = m33Norm[tIdx * M33_WIDTH + 19];
      const mag = clamp((Math.abs(lh) - 0.15) / 0.85, 0, 1);
      const lhEff = (lh >= 0 ? 1 : -1) * mag;
      alphaT[f] = Math.exp(0.22 * lhVtlnScale * lhEff);
    }
    lmV5 = warpLogMagVtln2d(lmV5, F, alphaT, 22);
    nlmV5 = warpLogMagVtln2d(nlmV5, F, alphaT, 0);
  }

  if (f0Hz) {
    lmV5 = applyMidHighF0HarmonicValleyGuard24k(lmV5, excStft.excLogMag, m33Norm, f0Hz, voiced, F, params);
  }
  nlmV5 = applyV5NoiseSpikeGuard24k(nlmV5, m33Norm, voiced, F);

  // Complex Vocos harmonic spectrum
  const totalBins = V5_N_BINS * F;
  const specRe = new Float64Array(totalBins);
  const specIm = new Float64Array(totalBins);
  const { excUCos, excUSin } = excStft;
  const { delta_cos: dCos, delta_sin: dSin, free_cos: fCos, free_sin: fSin } = outputs;

  for (let idx = 0; idx < totalBins; idx++) {
    const dUCos = dCos[idx];
    const dUSin = dSin[idx];

    const ec = excUCos[idx];
    const es = excUSin[idx];
    const rotCos = ec * dUCos - es * dUSin;
    const rotSin = es * dUCos + ec * dUSin;

    const outCos = rotCos + fCos[idx];
    const outSin = rotSin + fSin[idx];
    const outNorm = Math.sqrt(outCos * outCos + outSin * outSin + 1e-7);

    const mag = Math.exp(lmV5[idx]);
    specRe[idx] = mag * (outCos / outNorm);
    specIm[idx] = mag * (outSin / outNorm);
  }

  const wavHar = istft100HzCenter(specRe, specIm, F, L);
  const wavNoi = tdMinphaseFirNoiseFilter(nlmV5, F, nWb, params);

  const wav24k = new Float32Array(L);
  for (let i = 0; i < L; i++) wav24k[i] = wavHar[i] + wavNoi[i];

  return applyV5AerodynamicSilenceGate24k(wav24k, m33Norm, voiced);
}

// ---------------------------------------------------------------------------
// Wideband High-F0 (> 600 Hz) + Ultra-Low Creak Speaker Anchor (< 80 Hz)
// Exact mirror of engine/m33_onnx_runtime.py (zero change for 80..600 Hz)
// ---------------------------------------------------------------------------

function smoothTractEnv2d(lm: ArrayLike<number>, frames: number, lifter: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(V5_N_BINS * frames);
  const col = new Float64Array(V5_N_BINS);
  const cep = new Float64Array(V5_N_FFT);
  const envRe = new Float64Array(V5_N_BINS);
  const envIm = new Float64Array(V5_N_BINS);
  const workRe = new Float64Array(V5_N_FFT);
  const workIm = new Float64Array(V5_N_FFT);
  for (let t = 0; t < frames; t++) {
    for (let k = 0; k < V5_N_BINS; k++) col[k] = lm[k * frames + t];
    irfft1024(col, null, cep, workRe, workIm);
    for (let k = lifter; k <= V5_N_FFT - lifter; k++) cep[k] = 0;
    rfft1024(cep, envRe, envIm, workRe, workIm);
    for (let k = 0; k < V5_N_BINS; k++) out[k * frames + t] = envRe[k];
  }
  return out;
}

export function buildLowCreakProbeInputs(
  m33Norm: Float32Array,
  f0Hz: Float32Array,
  voiced: Float32Array,
): { probeM33Norm: Float32Array<ArrayBuffer>; probeF0: Float32Array<ArrayBuffer> } {
  const T = f0Hz.length;
  const phys = denormalizeM33Flat(m33Norm, T);
  const probeF0 = new Float32Array(T);
  for (let t = 0; t < T; t++) {
    const isLow = voiced[t] > 0.15 && f0Hz[t] > 1.0 && f0Hz[t] < LOW_F0_TIMBRE_HI;
    if (isLow) {
      const base = t * M33_WIDTH;
      phys[base + 27] = 0.0; // DP
      if (phys[base + 25] < 0.85) phys[base + 25] = 0.85; // RA
      probeF0[t] = LOW_F0_PROBE_HZ;
    } else {
      probeF0[t] = Math.min(f0Hz[t], HIGH_F0_XOVER_LO);
    }
  }
  return { probeM33Norm: normalizeM33Flat(phys, T), probeF0 };
}

export function applyLowF0SpeakerEnvelopeAnchor(
  lmV5: Float32Array,
  lmProbe: Float32Array,
  f0Hz: ArrayLike<number>,
  voiced: ArrayLike<number>,
  frames: number,
): Float32Array<ArrayBuffer> {
  const T = f0Hz.length;
  const out = new Float32Array(lmV5);
  const envCur = smoothTractEnv2d(lmV5, frames, 22);
  const envRef = smoothTractEnv2d(lmProbe, frames, 22);
  const df = V5_SR / V5_N_FFT;

  const fSafe = new Float64Array(T);
  const vClip = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    fSafe[t] = f0Hz[t] > 1.0 ? f0Hz[t] : LOW_F0_TIMBRE_HI;
    vClip[t] = clamp(voiced[t], 0, 1);
  }
  const f0100 = interp1dAlignFalse(fSafe, frames);
  const v100 = interp1dAlignFalse(vClip, frames);

  const midBins: number[] = [];
  const fWeight = new Float32Array(V5_N_BINS);
  for (let k = 0; k < V5_N_BINS; k++) {
    const fk = k * df;
    if (fk >= 700.0 && fk <= 4500.0) midBins.push(k);
    fWeight[k] = clamp((fk - 650.0) / 550.0, 0, 1);
  }

  for (let t = 0; t < frames; t++) {
    const u = clamp((LOW_F0_TIMBRE_HI - f0100[t]) / 25.0, 0, 1);
    const loW = 0.5 * (1.0 - Math.cos(Math.PI * u)) * v100[t] * 0.78;
    if (loW <= 1e-5) continue;
    let sumMid = 0;
    for (let i = 0; i < midBins.length; i++) {
      const idx = midBins[i] * frames + t;
      sumMid += envRef[idx] - envCur[idx];
    }
    const meanMid = midBins.length > 0 ? sumMid / midBins.length : 0;
    for (let k = 0; k < V5_N_BINS; k++) {
      const fw = fWeight[k];
      if (fw <= 0) continue;
      const idx = k * frames + t;
      const delta = clamp((envRef[idx] - envCur[idx]) - meanMid, -1.6, 1.6);
      out[idx] = lmV5[idx] + loW * fw * delta;
    }
  }
  return out;
}

export function applyMidHighF0HarmonicValleyGuard24k(
  lmV5: Float32Array,
  excLogMag: ArrayLike<number>,
  m33Norm: ArrayLike<number>,
  f0Hz: ArrayLike<number>,
  voiced: ArrayLike<number>,
  frames: number,
  params?: Readonly<Partial<M33V5NsfParams>>,
): Float32Array {
  const T = f0Hz.length;
  const valleyGuardScale = clamp(params?.valley_guard_scale ?? 1.0, 0.0, 2.0);
  if (frames <= 0 || T <= 0 || valleyGuardScale <= 1e-4) return lmV5;
  const aspTiltInHarm = params?.asp_tilt_in_harm !== false;

  let anyCandidate = false;
  for (let t = 0; t < T; t++) {
    if (voiced[t] > 0.35 && f0Hz[t] > MID_HIGH_VALLEY_GUARD_LO) {
      anyCandidate = true;
      break;
    }
  }
  if (!anyCandidate) return lmV5;

  const fSafe = new Float64Array(T);
  const vClip = new Float64Array(T);
  const asp50 = new Float64Array(T);
  const dp50 = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    fSafe[t] = f0Hz[t] > 1.0 ? f0Hz[t] : 0.0;
    vClip[t] = clamp(voiced[t], 0, 1);
    asp50[t] = 0.5 * (clamp(m33Norm[t * M33_WIDTH + 30], -1, 1) + 1.0);
    dp50[t] = 0.5 * (clamp(m33Norm[t * M33_WIDTH + 27], -1, 1) + 1.0);
  }
  const f0100 = interp1dAlignFalse(fSafe, frames);
  const v100 = interp1dAlignFalse(vClip, frames);
  const asp100 = interp1dAlignFalse(asp50, frames);
  const dp100 = interp1dAlignFalse(dp50, frames);

  const wFrame = new Float32Array(frames);
  const spanHz = Math.max(1.0, MID_HIGH_VALLEY_GUARD_HI - MID_HIGH_VALLEY_GUARD_LO);
  let anyActive = false;
  for (let f = 0; f < frames; f++) {
    const uF0 = clamp((f0100[f] - MID_HIGH_VALLEY_GUARD_LO) / spanHz, 0, 1);
    const wF0 = 0.5 * (1.0 - Math.cos(Math.PI * uF0));
    const wV = clamp((v100[f] - 0.35) / 0.35, 0, 1);
    const wAsp = aspTiltInHarm ? clamp((0.32 - asp100[f]) / 0.16, 0, 1) : 1.0;
    const wClean = wAsp * clamp((0.25 - dp100[f]) / 0.15, 0, 1);
    const wf = wF0 * wV * wClean;
    wFrame[f] = wf;
    if (wf > 1e-4) anyActive = true;
  }
  if (!anyActive) return lmV5;

  const df = V5_SR / V5_N_FFT;
  const fWeight = new Float32Array(V5_N_BINS);
  for (let k = 0; k < V5_N_BINS; k++) {
    fWeight[k] = clamp((k * df - 550.0) / 450.0, 0, 1);
  }

  const out = new Float32Array(lmV5);
  const rad = MID_HIGH_VALLEY_GUARD_RAD;
  const maxAtten = MID_HIGH_VALLEY_GUARD_MAX_ATTEN * valleyGuardScale;
  for (let f = 0; f < frames; f++) {
    const wf = wFrame[f];
    if (wf <= 1e-4) continue;
    for (let k = 0; k < V5_N_BINS; k++) {
      const fw = fWeight[k];
      if (fw <= 0) continue;
      const j0 = k > rad ? k - rad : 0;
      const j1 = k + rad < V5_N_BINS ? k + rad : V5_N_BINS - 1;
      let peak = excLogMag[j0 * frames + f];
      for (let j = j0 + 1; j <= j1; j++) {
        const val = excLogMag[j * frames + f];
        if (val > peak) peak = val;
      }
      const idx = k * frames + f;
      const drop = peak - excLogMag[idx];
      if (drop > 1.8) {
        const valleyW = clamp((drop - 1.8) / 2.2, 0, 1);
        out[idx] = lmV5[idx] - maxAtten * valleyW * fw * wf;
      }
    }
  }
  return out;
}

export function buildHighF0ModalProbeM33Norm(
  m33Norm: Float32Array,
  f0Hz: Float32Array,
  voiced: Float32Array,
  params?: Readonly<Partial<M33V5NsfParams>>,
): Float32Array<ArrayBuffer> {
  const T = f0Hz.length;
  const phys = denormalizeM33Flat(m33Norm, T);
  const f0Fill = fillUnvoicedF0Smooth(f0Hz, voiced, F0_SYNTH_MAX);
  const aspTiltInHarm = params?.asp_tilt_in_harm !== false;
  for (let t = 0; t < T; t++) {
    const u = clamp((f0Fill[t] - 540.0) / 160.0, 0, 1);
    const pW = 0.5 * (1.0 - Math.cos(Math.PI * u));
    const base = t * M33_WIDTH;
    const asp = phys[base + 30];
    const ca = phys[base + 23];
    const caGate = clamp((ca - 0.045) / 0.025, 0, 1);
    const expBreath = aspTiltInHarm ? clamp((asp - 0.42) / 0.18, 0, 1) * caGate : caGate;
    const pw = pW * clamp(voiced[t], 0, 1) * (1.0 - expBreath);
    if (pw <= 1e-4) continue;
    phys[base + 25] = (1 - pw) * phys[base + 25] + pw * Math.max(phys[base + 25], 0.90);
    phys[base + 23] = (1 - pw) * phys[base + 23] + pw * Math.min(phys[base + 23], 0.022);
    phys[base + 29] = (1 - pw) * phys[base + 29] + pw * Math.min(phys[base + 29], 0.08);
    if (aspTiltInHarm) {
      phys[base + 30] = (1 - pw) * phys[base + 30] + pw * Math.min(phys[base + 30], 0.032);
    }
    phys[base + 26] = (1 - pw) * phys[base + 26] + pw * Math.min(phys[base + 26], 10.0);
    phys[base + 32] = (1 - pw) * phys[base + 32] + pw * Math.min(phys[base + 32], 4.0);
  }
  return normalizeM33Flat(phys, T);
}

export function synthesizeWidebandGlottisExcV5_24k(
  m33Norm: ArrayLike<number>,
  f0Hz: ArrayLike<number>,
  voiced: ArrayLike<number>,
  noise: Pick<V5NoisePack, 'jitRand100Hz' | 'randTable'>,
  params: Readonly<M33V5NsfParams> = DEFAULT_M33_V5_NSF_PARAMS,
): { excBase: Float32Array<ArrayBuffer>; excHi: Float32Array<ArrayBuffer> } {
  const T = f0Hz.length;
  const sr = params.sr;
  const hopCtrl = params.hop_ctrl;
  const L = T * hopCtrl;
  if (L === 0) return { excBase: new Float32Array(0), excHi: new Float32Array(0) };

  const f0Filled = fillUnvoicedF0Smooth(f0Hz, voiced, F0_SYNTH_MAX);
  const pr01 = new Float64Array(T);
  const fl01 = new Float64Array(T);
  const dp01 = new Float64Array(T);
  const skewM11 = new Float64Array(T);
  const reg01 = new Float64Array(T);
  const asp01 = new Float64Array(T);
  const shim01 = new Float64Array(T);
  const creakRescue = new Float64Array(T);
  const vGate = new Float64Array(T);
  const vGateHi = new Float64Array(T);
  const f0Safe = new Float64Array(T);

  const caRange = M33_MAX[23] - M33_MIN[23];
  const aspRange = M33_MAX[30] - M33_MIN[30];
  const aspTiltInHarm = params.asp_tilt_in_harm !== false;
  const aspTiltCoef = aspTiltInHarm ? 0.085 : 0.0;
  for (let t = 0; t < T; t++) {
    const base = t * M33_WIDTH;
    const pr = clamp((m33Norm[base + 20] + 1) * 0.5, 0, 1);
    const ra = clamp(m33Norm[base + 25], -1, 1);
    const fl = clamp((m33Norm[base + 26] + 1) * 0.5, 0, 1);
    const dp = clamp((m33Norm[base + 27] + 1) * 0.5, 0, 1);
    const skew = clamp(m33Norm[base + 28], -1, 1);
    const reg = clamp((m33Norm[base + 29] + 1) * 0.5, 0, 1);
    const asp = clamp((m33Norm[base + 30] + 1) * 0.5, 0, 1);
    const shim = clamp((m33Norm[base + 32] + 1) * 0.5, 0, 1);

    const rescue = clamp((dp - 0.10) / 0.16, 0, 1) * clamp((ra - 0.10) / 0.18, 0, 1) * (pr > 0.08 ? 1 : 0);
    const vIn = clamp(voiced[t], 0, 1);
    const vEff = Math.max(vIn, rescue);
    const raDrive = clamp((ra + 0.25) / 1.25, 0, 1);
    const caPhys = (m33Norm[base + 23] + 1) * 0.5 * caRange + M33_MIN[23];
    const aspPhys = asp * aspRange + M33_MIN[30];
    const caGate = clamp((caPhys - 0.045) / 0.025, 0, 1);
    const expBreath = aspTiltInHarm ? clamp((aspPhys - 0.42) / 0.18, 0, 1) * caGate : caGate;
    const hiRaU = clamp((f0Filled[t] - HIGH_F0_XOVER_LO) / (HIGH_F0_XOVER_HI - HIGH_F0_XOVER_LO), 0, 1);
    const hiRaW = 0.5 * (1.0 - Math.cos(Math.PI * hiRaU)) * (1.0 - expBreath);
    const raDriveHi = (1.0 - hiRaW) * raDrive + hiRaW * Math.max(raDrive, 0.85);

    const prAct = pr > 0.02 ? 1 : 0;
    vGate[t] = clamp(vEff * raDrive * prAct, 0, 1);
    vGateHi[t] = clamp(vEff * raDriveHi * prAct, 0, 1);

    const f0FryCap = clamp(58.0 - 20.0 * dp, 32.0, 62.0);
    f0Safe[t] = (vIn < 0.5 && rescue > 0.05 && f0Filled[t] > 95.0) ? f0FryCap : f0Filled[t];
    pr01[t] = pr;
    fl01[t] = fl;
    dp01[t] = dp;
    skewM11[t] = skew;
    reg01[t] = reg;
    asp01[t] = asp;
    shim01[t] = shim;
    creakRescue[t] = rescue;
  }

  const f0Up = interp1dAlignFalse(f0Safe, L);
  const vUp = interp1dAlignFalse(vGate, L);
  const vUpHi = interp1dAlignFalse(vGateHi, L);
  const prUp = interp1dAlignFalse(pr01, L);
  const flUp = interp1dAlignFalse(fl01, L);
  const dpUp = interp1dAlignFalse(dp01, L);
  const rescueUp = interp1dAlignFalse(creakRescue, L);
  const skewUp = interp1dAlignFalse(skewM11, L);
  const regUp = interp1dAlignFalse(reg01, L);
  const aspUp = interp1dAlignFalse(asp01, L);
  const shimUp = interp1dAlignFalse(shim01, L);
  const jitUp = interp1dAlignFalse(noise.jitRand100Hz.subarray(0, Math.max(1, 2 * T)), L);

  // Onset & rapid-articulation clarity window for >4.8 kHz excitation roll-off (1:1 mirror of Python)
  const airSteady50 = new Float64Array(T);
  let ageV50 = (T > 0 && clamp(voiced[0], 0, 1) >= 0.35) ? 999 : 0;
  for (let t = 0; t < T; t++) {
    const vIn = clamp(voiced[t], 0, 1);
    let onsetS: number;
    if (vIn < 0.35) {
      ageV50 = 0;
      onsetS = 0.0;
    } else {
      onsetS = ageV50 === 0 ? 0.0 : ageV50 === 1 ? 0.5 : 1.0;
      if (ageV50 < 999) ageV50++;
    }
    let dPrev = 0.0;
    if (t > 0) {
      let sq = 0.0;
      const b0 = t * M33_WIDTH;
      const bp = (t - 1) * M33_WIDTH;
      for (let d = 0; d < 19; d++) {
        const diff = m33Norm[b0 + d] - m33Norm[bp + d];
        sq += diff * diff;
      }
      dPrev = Math.sqrt(sq / 19.0);
    }
    let dNext = 0.0;
    if (t + 1 < T) {
      let sq = 0.0;
      const b0 = t * M33_WIDTH;
      const bn = (t + 1) * M33_WIDTH;
      for (let d = 0; d < 19; d++) {
        const diff = m33Norm[bn + d] - m33Norm[b0 + d];
        sq += diff * diff;
      }
      dNext = Math.sqrt(sq / 19.0);
    }
    const tVel = dPrev > dNext ? dPrev : dNext;
    const tractS = 1.0 - clamp((tVel - 0.06) / 0.12, 0, 1);
    airSteady50[t] = onsetS * tractS;
  }
  const airSteadyUp = interp1dAlignFalse(airSteady50, L);

  const f0Jit = new Float64Array(L);
  const cumCycles = new Float64Array(L);
  const hiClean = new Float64Array(L);
  const s1 = new Float64Array(L);
  const c1 = new Float64Array(L);
  const tiltBase = new Float64Array(L);
  const tiltHi = new Float64Array(L);

  let phaseAcc = 0.0;
  const invSr = 1.0 / sr;
  const twoPi = 2.0 * Math.PI;
  for (let i = 0; i < L; i++) {
    const hcU = clamp((f0Up[i] - HIGH_F0_XOVER_LO) / 360.0, 0, 1);
    const hc = 0.5 * (1.0 - Math.cos(Math.PI * hcU));
    hiClean[i] = hc;
    const jClip = clamp(jitUp[i], -2.0, 2.0);
    const jitDepth = clamp(
      (params.jit_fl * clamp(flUp[i] - 0.25, 0, 0.75) + params.jit_dp * dpUp[i] + params.jit_rescue * rescueUp[i]) * (1.0 - 0.92 * hc),
      0,
      params.jit_cap,
    );
    const f = clamp(f0Up[i] * (1.0 + jitDepth * jClip), F0_WIDE_MIN, F0_SYNTH_MAX);
    f0Jit[i] = f;
    phaseAcc += f * invSr;
    cumCycles[i] = phaseAcc;
    const p1 = twoPi * (phaseAcc - Math.floor(phaseAcc));
    s1[i] = Math.sin(p1);
    c1[i] = Math.cos(p1);
    const tb = clamp(0.042 + 0.080 * regUp[i] + aspTiltCoef * aspUp[i] - 0.028 * skewUp[i], 0.015, 0.24);
    tiltBase[i] = tb;
    tiltHi[i] = tb + 0.15 * clamp((f - 780.0) / 1400.0, 0, 1);
  }

  const nHarm = params.n_harmonics;
  const taper = new Float64Array(nHarm);
  taper.fill(1.0);
  if (nHarm > 12) {
    for (let i = 0; i < 12; i++) taper[nHarm - 12 + i] = 0.5 * (1.0 + Math.cos((Math.PI * i) / 11));
  }
  const wModal = new Float64Array(nHarm);
  const wImp = new Float64Array(nHarm);
  let sumM = 0;
  let sumI = 0;
  for (let k = 0; k < nHarm; k++) {
    wModal[k] = (k + 1) ** -0.85;
    wImp[k] = Math.exp(-params.w_imp_decay * k);
    sumM += wModal[k];
    sumI += wImp[k];
  }
  for (let k = 0; k < nHarm; k++) {
    wModal[k] /= sumM;
    wImp[k] /= sumI;
  }

  const nyqHi = 0.475 * sr;
  const invNyqWidth = 1.0 / (0.045 * sr);
  const excBase = new Float32Array(L);
  const excHi = new Float32Array(L);
  const randTable = noise.randTable;
  const randMask = randTable.length - 1;
  let pulseAcc = 0.0;

  for (let i = 0; i < L; i++) {
    if (vUp[i] <= 0 && vUpHi[i] <= 0) continue;
    const f = f0Jit[i];
    const kMax = Math.min(nHarm, Math.ceil(nyqHi / Math.max(f, 1e-3)));
    const hc = hiClean[i];
    const hcAir = hc * airSteadyUp[i];
    const creakAmt = clamp(dpUp[i] * 1.15 + (clamp(78.0 - f, 0, 58.0) / 58.0) * 0.85 + rescueUp[i] * 0.70, 0, 1);
    const needImp = creakAmt > 1e-4;

    const s1i = s1[i];
    const c1i = c1[i];
    const decayBase = Math.exp(-tiltBase[i]);
    const decayHi = Math.exp(-tiltHi[i]);
    let sk = s1i;
    let ck = c1i;
    let tPowB = 1.0;
    let tPowH = 1.0;
    let mBase = 0.0;
    let mHi = 0.0;
    let imp = 0.0;

    for (let k = 0; k < kMax; k++) {
      const freq = f * (k + 1);
      const nyq = clamp((nyqHi - freq) * invNyqWidth, 0, 1);
      if (nyq > 0) {
        const tp = taper[k];
        if (tp !== 0) {
          const common = sk * nyq * wModal[k] * tp;
          mBase += common * tPowB;
          const airRoll = freq > 4800.0 && hcAir > 0
            ? Math.exp(-0.55 * hcAir * Math.min((freq - 4800.0) / 3600.0, 2.2))
            : 1.0;
          mHi += common * tPowH * airRoll;
          if (needImp) imp += ck * nyq * wImp[k] * tp;
        }
      }
      if (k + 1 < kMax) {
        const skN = sk * c1i + ck * s1i;
        const ckN = ck * c1i - sk * s1i;
        sk = skN;
        ck = ckN;
        tPowB *= decayBase;
        tPowH *= decayHi;
      }
    }

    const coreBase = (1.0 - creakAmt) * mBase + creakAmt * (imp * 1.25);
    const coreHi = (1.0 - creakAmt) * mHi + creakAmt * (imp * 1.25);

    const cc = cumCycles[i];
    const pHalf = twoPi * (cc * 0.5 - Math.floor(cc * 0.5));
    const pThird = twoPi * (cc / 3.0 - Math.floor(cc / 3.0));
    const dp = dpUp[i];
    const hiF0Gate = clamp(f - 160.0, 0, 140.0) / 140.0;
    const oddEvenBase = 1.0 - 0.80 * dp * (0.5 * (1.0 - Math.cos(pHalf)));
    const triBase = 1.0 - 0.40 * dp * hiF0Gate * (0.5 * (1.0 - Math.cos(pThird)));
    const subBase = (0.75 * Math.sin(pHalf) + 0.25 * Math.sin(pThird)) * (0.14 * dp);

    const cycIdx = Math.floor(cc) & randMask;
    const rVal = randTable[cycIdx];
    const shimBase = clamp(1.0 + 0.36 * shimUp[i] * rVal, 0.35, 1.65);

    const creakKeep = clamp((dp - 0.20) / 0.25, 0, 1);
    const purityGate = 1.0 - hc * (1.0 - creakKeep);
    const shimHi = clamp(1.0 + 0.36 * (shimUp[i] * (0.08 + 0.92 * purityGate)) * rVal, 0.35, 1.65);
    const dpHi = dp * purityGate;
    const oddEvenHi = 1.0 - 0.80 * dpHi * (0.5 * (1.0 - Math.cos(pHalf)));
    const triHi = 1.0 - 0.40 * dpHi * hiF0Gate * (0.5 * (1.0 - Math.cos(pThird)));
    const subHi = (0.75 * Math.sin(pHalf) + 0.25 * Math.sin(pThird)) * (0.14 * dpHi);

    const prScale = 0.3 + 0.7 * prUp[i];
    let eb = (coreBase * oddEvenBase * triBase * shimBase + subBase) * vUp[i] * prScale;
    let eh = (coreHi * oddEvenHi * triHi * shimHi + subHi) * vUpHi[i] * prScale;

    const tSec = i * invSr;
    const pulseHz = 44.0 + 4.5 * Math.sin(twoPi * 3.7 * tSec + 0.6) + 2.5 * Math.sin(twoPi * 7.1 * tSec + 1.9);
    pulseAcc += pulseHz * invSr;
    const hiCreakGate = clamp((regUp[i] - 0.35) / 0.25, 0, 1) * clamp((dp - 0.30) / 0.40, 0, 1) * clamp((f - 180.0) / 80.0, 0, 1);
    if (hiCreakGate > 1e-3) {
      const pf = pulseAcc - Math.floor(pulseAcc);
      const pEnv = 0.20 + 0.80 * Math.pow(0.5 * (1.0 + Math.cos(twoPi * pf)), 2.4);
      const mul = 1.0 - hiCreakGate + hiCreakGate * (pEnv * 1.35);
      eb *= mul;
      eh *= mul;
    }

    excBase[i] = clamp(eb, -1.5, 1.5);
    excHi[i] = clamp(eh, -1.5, 1.5);
  }

  return { excBase, excHi };
}

function extractDeconvTractLogH24k(
  lmProbe: Float32Array,
  elmProbe: Float32Array,
  frames: number,
  f0ProbeHz = HIGH_F0_PROBE_HZ,
): { logH: Float32Array<ArrayBuffer>; hFlux: Float32Array<ArrayBuffer> } {
  const df = V5_SR / V5_N_FFT;
  const hRaw = new Float32Array(V5_N_BINS * frames);
  const hw = Math.max(1, Math.round((0.32 * f0ProbeHz) / df));
  const maxK = Math.floor(11200.0 / f0ProbeHz);
  const pkF = new Float64Array(maxK + 2);
  const pkH = new Float64Array(maxK + 2);

  for (let t = 0; t < frames; t++) {
    let nPk = 0;
    for (let k = 1; k <= maxK; k++) {
      const c = Math.round((k * f0ProbeHz) / df);
      const lo = Math.max(1, c - hw);
      const hi = Math.min(V5_N_BINS - 2, c + hw);
      let iPk = lo;
      let bestE = -1e9;
      for (let b = lo; b <= hi; b++) {
        const ev = elmProbe[b * frames + t];
        if (ev > bestE) {
          bestE = ev;
          iPk = b;
        }
      }
      if (bestE < -4.5) break;
      let bestY = -1e9;
      const yLo = Math.max(1, iPk - 1);
      const yHi = Math.min(V5_N_BINS - 2, iPk + 1);
      for (let b = yLo; b <= yHi; b++) {
        const yv = lmProbe[b * frames + t];
        if (yv > bestY) bestY = yv;
      }
      nPk++;
      pkF[nPk] = iPk * df;
      pkH[nPk] = bestY - bestE;
    }
    if (nPk < 3) {
      for (let b = 0; b < V5_N_BINS; b++) hRaw[b * frames + t] = -6.0;
      continue;
    }
    pkF[0] = 0.0;
    pkH[0] = pkH[1] - 0.8;
    pkF[nPk + 1] = 12000.0;
    pkH[nPk + 1] = pkH[nPk] - 1.5;
    const totalPts = nPk + 2;
    let seg = 0;
    for (let b = 0; b < V5_N_BINS; b++) {
      const fb = b * df;
      while (seg + 2 < totalPts && pkF[seg + 1] < fb) seg++;
      const f0 = pkF[seg];
      const f1 = pkF[seg + 1];
      const u = f1 > f0 ? clamp((fb - f0) / (f1 - f0), 0, 1) : 0;
      hRaw[b * frames + t] = pkH[seg] * (1 - u) + pkH[seg + 1] * u;
    }
  }

  // Cepstral smoothing (lifter=32, ramp=8)
  const lifter = 32;
  const ramp = 8;
  const wCep = new Float64Array(V5_N_FFT);
  for (let i = 0; i < lifter; i++) wCep[i] = 1.0;
  for (let i = 0; i < ramp; i++) {
    const tv = 0.5 * (1.0 + Math.cos((Math.PI * i) / (ramp - 1)));
    wCep[lifter + i] = tv;
    wCep[V5_N_FFT - lifter - ramp + 1 + i] = 0.5 * (1.0 + Math.cos((Math.PI * (ramp - 1 - i)) / (ramp - 1)));
  }
  for (let i = V5_N_FFT - lifter + 1; i < V5_N_FFT; i++) wCep[i] = 1.0;

  const hSm = new Float32Array(V5_N_BINS * frames);
  const col = new Float64Array(V5_N_BINS);
  const cep = new Float64Array(V5_N_FFT);
  const outRe = new Float64Array(V5_N_BINS);
  const outIm = new Float64Array(V5_N_BINS);
  const workRe = new Float64Array(V5_N_FFT);
  const workIm = new Float64Array(V5_N_FFT);
  for (let t = 0; t < frames; t++) {
    for (let b = 0; b < V5_N_BINS; b++) col[b] = hRaw[b * frames + t];
    irfft1024(col, null, cep, workRe, workIm);
    for (let i = 0; i < V5_N_FFT; i++) cep[i] *= wCep[i];
    rfft1024(cep, outRe, outIm, workRe, workIm);
    for (let b = 0; b < V5_N_BINS; b++) hSm[b * frames + t] = outRe[b];
  }

  const hFlux = new Float32Array(frames);
  if (frames >= 2) {
    const bLo = Math.max(1, Math.ceil(300.0 / df));
    const bHi = Math.min(V5_N_BINS - 1, Math.floor(6000.0 / df));
    const nBand = Math.max(1, bHi - bLo + 1);
    const dAdj = new Float32Array(frames - 1);
    for (let t = 0; t < frames - 1; t++) {
      let sq = 0;
      for (let b = bLo; b <= bHi; b++) {
        const diff = hSm[b * frames + (t + 1)] - hSm[b * frames + t];
        sq += diff * diff;
      }
      const dVal = Math.sqrt(sq / nBand);
      dAdj[t] = dVal;
      if (dVal > hFlux[t]) hFlux[t] = dVal;
      if (dVal > hFlux[t + 1]) hFlux[t + 1] = dVal;
    }
    if (frames >= 3) {
      const invSig2 = 1.0 / (HIGH_F0_LOGH_EDGE_SIGMA * HIGH_F0_LOGH_EDGE_SIGMA);
      const wL = new Float32Array(frames);
      const wR = new Float32Array(frames);
      for (let t = 0; t < frames - 1; t++) {
        const sim = Math.exp(-(dAdj[t] * dAdj[t]) * invSig2);
        wR[t] = 0.20 * sim;
        wL[t + 1] = 0.20 * sim;
      }
      const out = new Float32Array(V5_N_BINS * frames);
      for (let b = 0; b < V5_N_BINS; b++) {
        const row = b * frames;
        for (let t = 0; t < frames; t++) {
          const tm = t > 0 ? t - 1 : 0;
          const tp = t + 1 < frames ? t + 1 : frames - 1;
          const wl = wL[t];
          const wr = wR[t];
          const wc = 1.0 - wl - wr;
          out[row + t] = wl * hSm[row + tm] + wc * hSm[row + t] + wr * hSm[row + tp];
        }
      }
      return { logH: out, hFlux };
    }
  }
  return { logH: hSm, hFlux };
}

/**
 * Exact 1:1 mirror of `engine/m33_onnx_runtime.py:_compute_high_f0_consonant_gates_100hz`.
 * Computes 100 Hz `(consProt, steadyW)` gates protecting voicing onsets, stop closures/releases,
 * and broadband 2.5-9 kHz oral turbulence while leaving steady high-F0 vowels strictly untouched.
 */
export function computeHighF0ConsonantGates100Hz(
  hFlux100: ArrayLike<number>,
  nlmPOut: ArrayLike<number>,
  v100: ArrayLike<number>,
  frames: number,
): { consProt: Float32Array<ArrayBuffer>; steadyW: Float32Array<ArrayBuffer> } {
  const consProt = new Float32Array(frames);
  const steadyW = new Float32Array(frames);
  if (frames <= 0) return { consProt, steadyW };

  const onsetProt = new Float32Array(frames);
  const onsetSteady = new Float32Array(frames);
  let age = v100[0] >= 0.35 ? 999 : 0;
  for (let f = 0; f < frames; f++) {
    if (v100[f] < 0.35) {
      age = 0;
      onsetProt[f] = 1.0;
      onsetSteady[f] = 0.0;
    } else {
      const uP = clamp((age - 1.0) / 3.5, 0, 1);
      onsetProt[f] = 0.5 * (1.0 + Math.cos(Math.PI * uP));
      const uS = clamp((age - 1.0) / 3.0, 0, 1);
      onsetSteady[f] = 0.5 * (1.0 - Math.cos(Math.PI * uS));
      if (age < 999) age++;
    }
  }

  const df = V5_SR / V5_N_FFT;
  const bLo = Math.max(1, Math.ceil(2500.0 / df));
  const bHi = Math.min(V5_N_BINS - 1, Math.floor(9000.0 / df));
  const nHf = Math.max(1, bHi - bLo + 1);

  for (let f = 0; f < frames; f++) {
    let fLoc = hFlux100[f];
    if (f > 0) {
      const lVal = 0.75 * hFlux100[f - 1];
      if (lVal > fLoc) fLoc = lVal;
    }
    if (f + 1 < frames) {
      const rVal = 0.75 * hFlux100[f + 1];
      if (rVal > fLoc) fLoc = rVal;
    }
    const fluxProt = clamp((fLoc - HIGH_F0_CONSONANT_FLUX_LO) / HIGH_F0_CONSONANT_FLUX_SPAN, 0, 1);

    let hfMax = -1e9;
    for (let b = bLo; b <= bHi; b++) {
      const v = nlmPOut[b * frames + f];
      if (v > hfMax) hfMax = v;
    }
    let expSum = 0;
    for (let b = bLo; b <= bHi; b++) {
      expSum += Math.exp(2.0 * (nlmPOut[b * frames + f] - hfMax));
    }
    const hfLogRms = hfMax + 0.5 * Math.log(expSum / nHf + 1e-12);
    const turbProt = clamp((hfLogRms - HIGH_F0_CONSONANT_TURB_LO) / HIGH_F0_CONSONANT_TURB_SPAN, 0, 1);

    const oralEvent = fluxProt > turbProt ? fluxProt : turbProt;
    consProt[f] = onsetProt[f] > oralEvent ? onsetProt[f] : oralEvent;
    steadyW[f] = onsetSteady[f] * (1.0 - oralEvent);
  }
  return { consProt, steadyW };
}

function applySopranoFormantTuning24k(
  logH: Float32Array<ArrayBuffer>,
  f0Hz: ArrayLike<number>,
  voiced: ArrayLike<number>,
  frames: number,
  steadyW100?: ArrayLike<number>,
): Float32Array<ArrayBuffer> {
  const T = f0Hz.length;
  const df = V5_SR / V5_N_FFT;
  const out = new Float32Array(logH);
  const denom = Math.max(frames - 1, 1);
  const bLo = Math.ceil(280.0 / df);
  const bHi = Math.floor(3800.0 / df);

  for (let t = 0; t < frames; t++) {
    const tIdx = clamp(Math.round((t * (T - 1)) / denom), 0, T - 1);
    const ft = f0Hz[tIdx];
    if (voiced[tIdx] < 0.25 || ft <= 560.0) continue;
    const sw = steadyW100 ? steadyW100[t] : 1.0;
    const u = clamp((ft - 560.0) / 280.0, 0, 1);
    const tuneW = 0.5 * (1.0 - Math.cos(Math.PI * u)) * sw;
    let hRef = -1e9;
    for (let b = bLo; b <= bHi; b++) {
      const v = out[b * frames + t];
      if (v > hRef) hRef = v;
    }
    const f0Bin = clamp(Math.round(ft / df), 1, V5_N_BINS - 2);
    const hAtF0 = out[f0Bin * frames + t];
    const deficit = Math.max(0.0, (hRef - 0.45) - hAtF0);
    const boost = (deficit > 0.05 && tuneW > 1e-5) ? Math.min(deficit, 2.3) * tuneW : 0.0;
    const invSig2 = boost > 0 ? -0.5 / (Math.max(130.0, 0.24 * ft) ** 2) : 0;
    const sfW = clamp((ft - 820.0) / 500.0, 0, 1) * clamp((2300.0 - ft) / 700.0, 0.35, 1.0);
    const whistleW = clamp((ft - 720.0) / 700.0, 0, 1) * sw;

    for (let b = 0; b < V5_N_BINS; b++) {
      const fb = b * df;
      let delta = 0;
      if (boost > 0) delta += boost * Math.exp((fb - ft) * (fb - ft) * invSig2);
      if (sfW > 0) delta += 0.38 * sfW * Math.exp(-0.5 * ((fb - 3150.0) / 680.0) ** 2);
      if (whistleW > 1e-5 && fb > 4800.0) delta -= 0.60 * whistleW * Math.min((fb - 4800.0) / 4200.0, 1.8);
      out[b * frames + t] += delta;
    }
  }
  return out;
}

export function synthesizeTract2VoxV5WidePost(
  m33Norm: Float32Array,
  f0Hz: Float32Array,
  voiced: Float32Array,
  excStft: V5ExcitationStft,
  outputs: V5OnnxOutputs,
  excHi: Float32Array,
  probeLm: Float32Array,
  probeElm: Float32Array,
  probeNlm: Float32Array,
  nWb: ArrayLike<number>,
  params: Readonly<M33V5NsfParams> = DEFAULT_M33_V5_NSF_PARAMS,
  lowCreakProbeLm?: Float32Array,
): Float32Array<ArrayBuffer> {
  const T = voiced.length;
  const F = excStft.frames;
  const L = T * params.hop_ctrl;

  let lmV5: Float32Array = lowCreakProbeLm
    ? applyLowF0SpeakerEnvelopeAnchor(outputs.log_mag, lowCreakProbeLm, f0Hz, voiced, F)
    : outputs.log_mag;
  let nlmOut: Float32Array = outputs.noise_log_mag;

  const lhVtlnScale = clamp(params.runtime_lh_vtln_scale ?? 1.0, 0.0, 2.0);
  let alphaT: Float64Array | null = null;
  let needVtln = false;
  if (lhVtlnScale > 1e-4) {
    for (let t = 0; t < T; t++) {
      if (Math.abs(m33Norm[t * M33_WIDTH + 19]) > 0.15) {
        needVtln = true;
        break;
      }
    }
  }
  if (needVtln && T >= 1) {
    alphaT = new Float64Array(F);
    const denom = Math.max(F - 1, 1);
    let anyWarp = false;
    for (let f = 0; f < F; f++) {
      const tIdx = clamp(Math.round((f * (T - 1)) / denom), 0, T - 1);
      const lh = m33Norm[tIdx * M33_WIDTH + 19];
      const mag = clamp((Math.abs(lh) - 0.15) / 0.85, 0, 1);
      const a = Math.exp(0.22 * lhVtlnScale * (lh >= 0 ? 1 : -1) * mag);
      alphaT[f] = a;
      if (Math.abs(a - 1.0) > 1e-4) anyWarp = true;
    }
    if (anyWarp) {
      lmV5 = warpLogMagVtln2d(lmV5, F, alphaT, 22);
      nlmOut = warpLogMagVtln2d(nlmOut, F, alphaT, 0);
    } else {
      alphaT = null;
    }
  }

  lmV5 = applyMidHighF0HarmonicValleyGuard24k(lmV5, excStft.excLogMag, m33Norm, f0Hz, voiced, F, params);

  // Standard V5 harmonic waveform (used 100% <= 600 Hz and smoothly blended 600-690 Hz)
  const totalBins = V5_N_BINS * F;
  const specRe = new Float64Array(totalBins);
  const specIm = new Float64Array(totalBins);
  const { excUCos, excUSin } = excStft;
  const { delta_cos: dCos, delta_sin: dSin, free_cos: fCos, free_sin: fSin } = outputs;
  for (let idx = 0; idx < totalBins; idx++) {
    const ec = excUCos[idx];
    const es = excUSin[idx];
    const rotCos = ec * dCos[idx] - es * dSin[idx];
    const rotSin = es * dCos[idx] + ec * dSin[idx];
    const outCos = rotCos + fCos[idx];
    const outSin = rotSin + fSin[idx];
    const outNorm = Math.sqrt(outCos * outCos + outSin * outSin + 1e-7);
    const mag = Math.exp(lmV5[idx]);
    specRe[idx] = mag * (outCos / outNorm);
    specIm[idx] = mag * (outSin / outNorm);
  }
  const wavHarV5 = istft100HzCenter(specRe, specIm, F, L);

  // Deconvolved neural tract FIR harmonic path
  const deconv = extractDeconvTractLogH24k(probeLm, probeElm, F, HIGH_F0_PROBE_HZ);
  let logH = deconv.logH;
  const hFlux100 = deconv.hFlux;
  let nlmProbeOut: Float32Array = probeNlm;
  if (alphaT) {
    logH = warpLogMagVtln2d(logH, F, alphaT, 0);
    nlmProbeOut = warpLogMagVtln2d(nlmProbeOut, F, alphaT, 0);
  }
  const vClip = new Float64Array(T);
  for (let t = 0; t < T; t++) vClip[t] = clamp(voiced[t], 0, 1);
  const v100 = interp1dAlignFalse(vClip, F);
  const { consProt: consProt100, steadyW: steadyW100 } = computeHighF0ConsonantGates100Hz(
    hFlux100,
    nlmProbeOut,
    v100,
    F,
  );
  logH = applySopranoFormantTuning24k(logH, f0Hz, voiced, F, steadyW100);

  const wavHarHi = tdMinphaseFirNoiseFilter(logH, F, excHi, params, 4.2, 5.0);

  // Parseval RMS calibration anchored to probe & 420-680 Hz V5 level
  const rmsRef100 = new Float64Array(F);
  const parsevalDen = V5_N_FFT * 384.0;
  for (let f = 0; f < F; f++) {
    let s = 0;
    for (let b = 0; b < V5_N_BINS; b++) {
      const w = (b === 0 || b === V5_N_BINS - 1) ? 1.0 : 2.0;
      const lm = clamp(probeLm[b * F + f], -11.5, 4.5);
      s += w * Math.exp(2.0 * lm);
    }
    rmsRef100[f] = Math.sqrt(s / parsevalDen + 1e-10);
  }
  const rmsRef50 = new Float64Array(T);
  const rmsV5_50 = new Float64Array(T);
  const rmsHi50 = new Float64Array(T);
  const ratios: number[] = [];
  for (let t = 0; t < T; t++) {
    let rSum = 0;
    let rCnt = 0;
    for (let j = 2 * t; j < Math.min(F, 2 * t + 3); j++) {
      rSum += rmsRef100[j];
      rCnt++;
    }
    rmsRef50[t] = rCnt > 0 ? rSum / rCnt : 1e-5;
    let sqV5 = 0;
    let sqHi = 0;
    const s0 = t * params.hop_ctrl;
    for (let i = 0; i < params.hop_ctrl; i++) {
      const a = wavHarV5[s0 + i];
      const b = wavHarHi[s0 + i];
      sqV5 += a * a;
      sqHi += b * b;
    }
    rmsV5_50[t] = Math.sqrt(sqV5 / params.hop_ctrl + 1e-10);
    rmsHi50[t] = Math.sqrt(sqHi / params.hop_ctrl + 1e-10);
    if (voiced[t] > 0.4 && f0Hz[t] >= 420.0 && f0Hz[t] <= 680.0 && rmsRef50[t] > 1e-3 && rmsV5_50[t] > 1e-3) {
      ratios.push(rmsV5_50[t] / rmsRef50[t]);
    }
  }
  if (ratios.length >= 3) {
    ratios.sort((a, b) => a - b);
    const mid = ratios.length >> 1;
    const med = (ratios.length & 1) === 1 ? ratios[mid] : 0.5 * (ratios[mid - 1] + ratios[mid]);
    const anchor = clamp(med, 0.55, 2.20);
    for (let t = 0; t < T; t++) rmsRef50[t] *= anchor;
  }
  const rawGain50 = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    const g = (voiced[t] > 0.25 && rmsHi50[t] > 1e-3) ? rmsRef50[t] / Math.max(rmsHi50[t], 1e-3) : 1.0;
    rawGain50[t] = clamp(g, 0.45, 2.80);
  }
  // Edge-aware voiced-interior gain smoothing (1:1 mirror of Python):
  // never bleeds across unvoiced->voiced boundaries or stop release energy steps.
  const smoothGain50 = new Float64Array(T);
  if (T >= 3) {
    const k5 = [0.1, 0.2, 0.4, 0.2, 0.1];
    const logRef = new Float64Array(T);
    for (let t = 0; t < T; t++) logRef[t] = Math.log(Math.max(rmsRef50[t], 1e-4));
    const invGs2 = 1.0 / (HIGH_F0_GAIN_STEP_SIGMA * HIGH_F0_GAIN_STEP_SIGMA);
    for (let t = 0; t < T; t++) {
      if (voiced[t] <= 0.25) {
        smoothGain50[t] = rawGain50[t];
        continue;
      }
      let acc = 0;
      let wSum = 0;
      const lr0 = logRef[t];
      for (let d = -2; d <= 2; d++) {
        const idx = t + d;
        if (idx < 0 || idx >= T) continue;
        const step = d > 0 ? 1 : -1;
        let crossed = false;
        for (let j = t; j !== idx; ) {
          j += step;
          if (voiced[j] <= 0.25) {
            crossed = true;
            break;
          }
        }
        if (crossed) continue;
        const dl = logRef[idx] - lr0;
        const wE = k5[d + 2] * Math.exp(-(dl * dl) * invGs2);
        acc += rawGain50[idx] * wE;
        wSum += wE;
      }
      smoothGain50[t] = wSum > 1e-6 ? acc / wSum : rawGain50[t];
    }
  } else {
    smoothGain50.set(rawGain50);
  }
  const gain24k = interp1dAlignFalse(smoothGain50, L);
  for (let i = 0; i < L; i++) wavHarHi[i] *= gain24k[i];

  // 600-690 Hz cosine crossover + per-island phase alignment
  const f0Fill = fillUnvoicedF0Smooth(f0Hz, voiced, F0_SYNTH_MAX);
  const w50 = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    const u = clamp((f0Fill[t] - HIGH_F0_XOVER_LO) / (HIGH_F0_XOVER_HI - HIGH_F0_XOVER_LO), 0, 1);
    w50[t] = 0.5 * (1.0 - Math.cos(Math.PI * u));
  }
  const w24k = interp1dAlignFalse(w50, L);

  const wavHarHiAligned = new Float32Array(wavHarHi);
  let iPos = 0;
  while (iPos < L) {
    if (w24k[iPos] <= 1e-5) {
      iPos++;
      continue;
    }
    const sI = iPos;
    while (iPos < L && w24k[iPos] > 1e-5) iPos++;
    const eI = iPos;
    const xIdx: number[] = [];
    for (let idx = Math.max(12, sI); idx < Math.min(L - 12, eI); idx++) {
      if (w24k[idx] > 0.05 && w24k[idx] < 0.95) xIdx.push(idx);
    }
    let bestLag = 0;
    if (xIdx.length >= 48) {
      let normA = 0;
      for (let j = 0; j < xIdx.length; j++) {
        const a = wavHarV5[xIdx[j]];
        normA += a * a;
      }
      normA = Math.sqrt(normA) + 1e-9;
      let bestC = -2.0;
      for (let lag = -10; lag <= 10; lag++) {
        let dot = 0;
        let normB = 0;
        for (let j = 0; j < xIdx.length; j++) {
          const idx = xIdx[j];
          const b = wavHarHi[idx + lag];
          dot += wavHarV5[idx] * b;
          normB += b * b;
        }
        const cval = dot / (normA * (Math.sqrt(normB) + 1e-9));
        if (cval > bestC) {
          bestC = cval;
          bestLag = lag;
        }
      }
    }
    if (bestLag !== 0) {
      for (let idx = sI; idx < eI; idx++) {
        wavHarHiAligned[idx] = wavHarHi[clamp(idx + bestLag, 0, L - 1)];
      }
    }
  }

  // Clean noise branch on high frames (<= 600 Hz and explicit breathy/whisper untouched;
  // voiceless consonants use in-distribution 240 Hz probe noise; voiced obstruents & voicing
  // onsets release >2.5 kHz oral burst/frication energy while keeping <f0 suppression intact).
  const w100 = interp1dAlignFalse(w50, F);
  const expBreath50 = new Float64Array(T);
  const caRange = M33_MAX[23] - M33_MIN[23];
  const aspRange = M33_MAX[30] - M33_MIN[30];
  const aspTiltInHarm = params.asp_tilt_in_harm !== false;
  for (let t = 0; t < T; t++) {
    const base = t * M33_WIDTH;
    const aspPhys = (m33Norm[base + 30] + 1) * 0.5 * aspRange + M33_MIN[30];
    const caPhys = (m33Norm[base + 23] + 1) * 0.5 * caRange + M33_MIN[23];
    const legacyExpBreath = clamp((aspPhys - 0.42) / 0.18, 0, 1) * clamp((caPhys - 0.045) / 0.025, 0, 1);
    expBreath50[t] = aspTiltInHarm
      ? legacyExpBreath
      : Math.max(legacyExpBreath, clamp((aspPhys - 0.25) / 0.25, 0, 1));
  }
  const f0100 = interp1dAlignFalse(f0Fill, F);
  const expBreath100 = interp1dAlignFalse(expBreath50, F);
  const nlmClean = new Float32Array(V5_N_BINS * F);
  const df = V5_SR / V5_N_FFT;
  for (let f = 0; f < F; f++) {
    const bn = w100[f];
    const cleanGate = w100[f] * v100[f] * (1.0 - expBreath100[f]);
    const ft = f0100[f];
    const hiDepth = clamp((ft - HIGH_F0_XOVER_LO) / 780.0, 0, 1);
    const baseAtten = 1.35 + 0.80 * hiDepth;
    const subDen = Math.max(0.18 * ft, 80.0);
    const cp = consProt100[f];
    for (let b = 0; b < V5_N_BINS; b++) {
      const idx = b * F + f;
      const fb = b * df;
      const subMask = clamp((0.92 * ft - fb) / subDen, 0, 1);
      const hfRel = clamp((fb - HIGH_F0_NOISE_HF_RELEASE_LO_HZ) / HIGH_F0_NOISE_HF_RELEASE_SPAN_HZ, 0, 1);
      const hfKeep = 1.0 - HIGH_F0_NOISE_HF_RELEASE_MAX * cp * hfRel;
      const npClean = nlmProbeOut[idx] - cleanGate * (baseAtten * hfKeep + 1.20 * subMask);
      nlmClean[idx] = (1.0 - bn) * nlmOut[idx] + bn * npClean;
    }
  }
  const nlmGuarded = applyV5NoiseSpikeGuard24k(nlmClean, m33Norm, voiced, F);
  const wavNoi = tdMinphaseFirNoiseFilter(nlmGuarded, F, nWb, params);
  const v24k = interp1dAlignFalse(vClip, L);

  const wav24k = new Float32Array(L);
  for (let i = 0; i < L; i++) {
    const w = w24k[i];
    const har = (1.0 - w) * wavHarV5[i] + w * wavHarHiAligned[i];
    const noiScale = 1.0 - (w * v24k[i]) * (1.0 - Math.min(gain24k[i], 1.0));
    wav24k[i] = har + wavNoi[i] * noiScale;
  }

  return applyV5AerodynamicSilenceGate24k(wav24k, m33Norm, voiced);
}
