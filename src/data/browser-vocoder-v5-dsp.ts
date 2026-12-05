import { F0_WIDE_MAX, F0_WIDE_MIN, M33_WIDTH } from './browser-m33';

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

export function fillUnvoicedF0Smooth(f0Hz: ArrayLike<number>, voiced: ArrayLike<number>): Float32Array<ArrayBuffer> {
  const T = f0Hz.length;
  const out = new Float32Array(T);
  if (T === 0) return out;
  if (T === 1) {
    out[0] = voiced[0] > 0.5 ? clamp(f0Hz[0], F0_WIDE_MIN, F0_WIDE_MAX) : 120.0;
    return out;
  }
  const f0Clip = new Float32Array(T);
  const vMask = new Uint8Array(T);
  let voicedCount = 0;
  for (let i = 0; i < T; i++) {
    f0Clip[i] = clamp(f0Hz[i], F0_WIDE_MIN, F0_WIDE_MAX);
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
    tiltSlope[i] = clamp(0.042 + 0.080 * regUp[i] + 0.085 * aspUp[i] - 0.028 * skewUp[i], 0.015, 0.24);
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
      lmCol[k] = clamp(noiseLogMag[k * frames + t], -11.5, 2.5);
    }
    irfft1024(lmCol, null, ceps, workRe, workIm);
    for (let i = 0; i < V5_N_FFT; i++) ceps[i] *= MP_WEIGHTS_1024[i];
    rfft1024(ceps, specMinRe, specMinIm, workRe, workIm);
    for (let k = 0; k < V5_N_BINS; k++) {
      const mag = Math.exp(clamp(specMinRe[k], -12.0, 3.0));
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

export function synthesizeTract2VoxV5Post(
  m33Norm: ArrayLike<number>,
  voiced: ArrayLike<number>,
  excStft: V5ExcitationStft,
  outputs: V5OnnxOutputs,
  nWb: ArrayLike<number>,
  params: Readonly<M33V5NsfParams> = DEFAULT_M33_V5_NSF_PARAMS,
): Float32Array<ArrayBuffer> {
  const T = voiced.length;
  const F = excStft.frames;
  const L = T * params.hop_ctrl;

  let lmV5 = outputs.log_mag;
  let nlmV5 = outputs.noise_log_mag;

  // VTLN formant warping when |LH| > 0.15
  let needVtln = false;
  for (let t = 0; t < T; t++) {
    if (Math.abs(m33Norm[t * M33_WIDTH + 19]) > 0.15) {
      needVtln = true;
      break;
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
      alphaT[f] = Math.exp(0.22 * lhEff);
    }
    lmV5 = warpLogMagVtln2d(lmV5, F, alphaT, 22);
    nlmV5 = warpLogMagVtln2d(nlmV5, F, alphaT, 0);
  }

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
