import { fftRadix2 } from '@/components/research/voice-quality-acoustics';
import { F0_WIDE_MAX, F0_WIDE_MIN } from './browser-m33';

export const ANALYSIS_SAMPLE_RATE_HZ = 16_000;
export const ANALYSIS_HOP_SAMPLES = 320;
const FFT_SIZE = 1024;
const WINDOW_LENGTH = 640;
const SPECTRUM_BINS = FFT_SIZE / 2 + 1;
const CENTER_PAD = (FFT_SIZE - ANALYSIS_HOP_SAMPLES) / 2;
const MEL_BANDS = 80;
const MEL_LOG_STEP = Math.log(6.4) / 27;

const window = Float32Array.from({ length: WINDOW_LENGTH }, (_, i) =>
  0.5 - 0.5 * Math.cos(2 * Math.PI * i / WINDOW_LENGTH));
const melEdges = Float64Array.from({ length: MEL_BANDS + 2 }, (_, i) => {
  const minMel = 40 * 3 / 200;
  const maxMel = 15 + Math.log(7600 / 1000) / MEL_LOG_STEP;
  const mel = minMel + (maxMel - minMel) * i / (MEL_BANDS + 1);
  return mel < 15 ? 200 / 3 * mel : 1000 * Math.exp(MEL_LOG_STEP * (mel - 15));
});
const melWeights = Array.from({ length: MEL_BANDS }, (_, i) => {
  const [left, center, right] = melEdges.subarray(i, i + 3);
  const binHz = ANALYSIS_SAMPLE_RATE_HZ / FFT_SIZE;
  const start = Math.ceil(left / binHz);
  const end = Math.floor(right / binHz);
  return {
    start,
    weights: Float32Array.from({ length: end - start + 1 }, (_, j) => {
      const hz = (j + start) * binHz;
      return Math.max(0, Math.min((hz - left) / (center - left), (right - hz) / (right - center)))
        * 2 / (right - left);
    }),
  };
});

// ---------------------------------------------------------------------------
// M33 165-dim Acoustic Frontend tables (exact replica of _get_ac165_tables)
// Symmetric np.hanning(640) + HTK Mel (40..7600 Hz, 80 bands, area-normalized)
// ---------------------------------------------------------------------------
const M33_HANN_640 = Float32Array.from({ length: WINDOW_LENGTH }, (_, i) =>
  0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINDOW_LENGTH - 1)));
const M33_HTK_EDGES = Float64Array.from({ length: MEL_BANDS + 2 }, (_, i) => {
  const mLo = 2595.0 * Math.log10(1.0 + 40.0 / 700.0);
  const mHi = 2595.0 * Math.log10(1.0 + 7600.0 / 700.0);
  const mel = mLo + ((mHi - mLo) * i) / (MEL_BANDS + 1);
  return 700.0 * (10.0 ** (mel / 2595.0) - 1.0);
});
const M33_HTK_WEIGHTS = Array.from({ length: MEL_BANDS }, (_, i) => {
  const lo = M33_HTK_EDGES[i];
  const mid = M33_HTK_EDGES[i + 1];
  const hi = M33_HTK_EDGES[i + 2];
  const binHz = ANALYSIS_SAMPLE_RATE_HZ / FFT_SIZE;
  const start = Math.max(0, Math.ceil(lo / binHz));
  const end = Math.min(SPECTRUM_BINS - 1, Math.floor(hi / binHz));
  const areaScale = 2.0 / Math.max(hi - lo, 1e-6);
  const weights = new Float32Array(Math.max(0, end - start + 1));
  for (let j = 0; j < weights.length; j++) {
    const hz = (start + j) * binHz;
    const up = (hz - lo) / Math.max(mid - lo, 1e-6);
    const dn = (hi - hz) / Math.max(hi - mid, 1e-6);
    weights[j] = Math.max(0, Math.min(up, dn)) * areaScale;
  }
  return { start, weights };
});
const M33_BAND_RANGES = (() => {
  const binHz = ANALYSIS_SAMPLE_RATE_HZ / FFT_SIZE;
  const range = (loHz: number, hiHz: number) => {
    const start = Math.max(0, Math.ceil(loHz / binHz));
    const end = Math.min(SPECTRUM_BINS - 1, Math.floor(hiHz / binHz));
    return { start, end, count: Math.max(1, end - start + 1) };
  };
  return {
    low: range(40, 400),
    mid: range(400, 2000),
    sng: range(2000, 4000),
    hi: range(4000, 7600),
  };
})();

function waveformNormalize(samples: Float32Array): Float32Array {
  const mean = Math.fround(samples.reduce((sum, value) => sum + value, 0) / samples.length);
  const centered = samples.map((value) => value - mean);
  const variance = Math.fround(centered.reduce((sum, value) => sum + Math.fround(value * value), 0) / centered.length);
  const scale = Math.fround(Math.sqrt(Math.fround(variance + Math.fround(1e-7))));
  return scale > 1e-4 ? centered.map((value) => value / scale) : centered;
}

interface Spectra50Hz {
  frames: number;
  logMel: Float32Array;
  energy: Float32Array;
  low: Float32Array;
  high: Float32Array;
}

// The Python engine's centered 40 ms periodic Hann has a 20 ms hop. Its
// padding puts frame centers at (frame + 0.5) * 20 ms.
function spectra50Hz(samples: Float32Array): Spectra50Hz {
  const source = waveformNormalize(samples);
  const frames = Math.max(1, Math.floor(source.length / ANALYSIS_HOP_SAMPLES));
  const logMel = new Float32Array(MEL_BANDS * frames);
  const energy = new Float32Array(frames);
  const low = new Float32Array(frames);
  const high = new Float32Array(frames);
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  const power = new Float32Array(SPECTRUM_BINS);
  const windowStart = (FFT_SIZE - WINDOW_LENGTH) / 2;
  const reflect = source.length > CENTER_PAD;
  const binHz = ANALYSIS_SAMPLE_RATE_HZ / FFT_SIZE;
  const lowStart = Math.ceil(60 / binHz);
  const lowEnd = Math.floor(1000 / binHz);
  const highStart = Math.ceil(2000 / binHz);
  const highEnd = Math.floor(7600 / binHz);
  for (let frame = 0; frame < frames; frame++) {
    re.fill(0);
    im.fill(0);
    const offset = frame * ANALYSIS_HOP_SAMPLES - CENTER_PAD + windowStart;
    for (let i = 0; i < WINDOW_LENGTH; i++) {
      let index = offset + i;
      if (reflect && index < 0) index = -index;
      if (reflect && index >= source.length) index = 2 * source.length - 2 - index;
      re[windowStart + i] = Math.fround((source[index] ?? 0) * window[i]);
    }
    fftRadix2(re, im);
    let sum = 0;
    for (let bin = 0; bin < SPECTRUM_BINS; bin++) {
      power[bin] = re[bin] ** 2 + im[bin] ** 2;
      sum += power[bin];
    }
    energy[frame] = sum / SPECTRUM_BINS;
    low[frame] = power.subarray(lowStart, lowEnd + 1).reduce((total, value) => total + value, 0)
      / (lowEnd - lowStart + 1);
    high[frame] = power.subarray(highStart, highEnd + 1).reduce((total, value) => total + value, 0)
      / (highEnd - highStart + 1);
    for (let mel = 0; mel < MEL_BANDS; mel++) {
      const { start, weights } = melWeights[mel];
      let value = 0;
      for (let i = 0; i < weights.length; i++) value += Math.fround(weights[i] * power[start + i]);
      logMel[mel * frames + frame] = Math.log(Math.max(Math.fround(value), Math.fround(1e-6)));
    }
  }
  return { frames, logMel, energy, low, high };
}

function centerLogMel(logMel: Float32Array, frames: number): void {
  for (let band = 0; band < MEL_BANDS; band++) {
    const row = logMel.subarray(band * frames, (band + 1) * frames);
    const mean = Math.fround(row.reduce((sum, value) => sum + value, 0) / frames);
    for (let frame = 0; frame < frames; frame++) row[frame] -= mean;
  }
}

export function speakerLogMel50Hz(samples: Float32Array): { frames: number; logMel: Float32Array } {
  const { frames, logMel } = spectra50Hz(samples);
  centerLogMel(logMel, frames);
  return { frames, logMel };
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

function quantileFloat32(values: Float32Array, q: number): number {
  const sorted = Float32Array.from(values).sort();
  if (sorted.length === 0) return 0;
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Exact pure-TS replica of engine/m33_onnx_runtime.py::extract_m33_acoustic_165_np.
 * Computes global utterance-level 165-dim features `(T, 165)` float32.
 */
export function extractM33Acoustic165(samples16k: Float32Array): {
  frames: number;
  acoustic165: Float32Array<ArrayBuffer>;
} {
  const frames = Math.floor(samples16k.length / ANALYSIS_HOP_SAMPLES);
  if (frames <= 0) return { frames: 0, acoustic165: new Float32Array(0) };
  const wavLen = frames * ANALYSIS_HOP_SAMPLES;
  const pad = 320;
  const padRight = pad + 160; // 480
  const useReflect = wavLen > padRight;

  // Build padded waveform matching np.pad(wav, (320, 480), mode=reflect|edge)
  const rawPadLen = wavLen + pad + padRight;
  const endIdx = 160 + (frames - 1) * ANALYSIS_HOP_SAMPLES + WINDOW_LENGTH;
  const paddedLen = Math.max(rawPadLen, endIdx);
  const padded = new Float32Array(paddedLen);
  for (let i = 0; i < pad; i++) {
    padded[i] = useReflect ? samples16k[pad - i] : samples16k[0];
  }
  padded.set(samples16k.subarray(0, wavLen), pad);
  for (let i = 0; i < padRight; i++) {
    padded[pad + wavLen + i] = useReflect ? samples16k[wavLen - 2 - i] : samples16k[wavLen - 1];
  }
  for (let i = rawPadLen; i < paddedLen; i++) {
    padded[i] = padded[rawPadLen - 1];
  }

  const logMel = new Float32Array(frames * MEL_BANDS);
  const energy = new Float32Array(frames);
  const specCues = new Float32Array(frames * 4);

  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  const power = new Float64Array(SPECTRUM_BINS);
  const { low, mid, sng, hi } = M33_BAND_RANGES;

  const bandLog = (r: { start: number; end: number; count: number }) => {
    let s = 0;
    for (let k = r.start; k <= r.end; k++) s += power[k];
    return Math.log(s / r.count + 1e-10) / 4.0;
  };

  for (let f = 0; f < frames; f++) {
    const start = 160 + f * ANALYSIS_HOP_SAMPLES;
    re.fill(0);
    im.fill(0);
    let sqSum = 0;
    for (let i = 0; i < WINDOW_LENGTH; i++) {
      const wv = padded[start + i] * M33_HANN_640[i];
      re[i] = wv;
      sqSum += wv * wv;
    }
    energy[f] = Math.log(sqSum / WINDOW_LENGTH + 1e-10) / 4.0;
    fftRadix2(re, im);
    for (let k = 0; k < SPECTRUM_BINS; k++) {
      power[k] = re[k] * re[k] + im[k] * im[k];
    }

    const melBase = f * MEL_BANDS;
    for (let m = 0; m < MEL_BANDS; m++) {
      const { start: bStart, weights } = M33_HTK_WEIGHTS[m];
      let acc = 0;
      for (let j = 0; j < weights.length; j++) acc += power[bStart + j] * weights[j];
      logMel[melBase + m] = (Math.log(Math.max(acc, 1e-10)) + 8.0) / 4.0;
    }

    const bLow = bandLog(low);
    const bMid = bandLog(mid);
    const bSng = bandLog(sng);
    const bHi = bandLog(hi);
    const cueBase = f * 4;
    specCues[cueBase] = bMid - bLow;
    specCues[cueBase + 1] = bSng - bLow;
    specCues[cueBase + 2] = bHi - bLow;
    specCues[cueBase + 3] = bHi - bMid;
  }

  // Global per-band mean across utterance
  const bandMean = new Float64Array(MEL_BANDS);
  for (let f = 0; f < frames; f++) {
    const melBase = f * MEL_BANDS;
    for (let m = 0; m < MEL_BANDS; m++) bandMean[m] += logMel[melBase + m];
  }
  for (let m = 0; m < MEL_BANDS; m++) bandMean[m] /= frames;

  const eRef = quantileFloat32(energy, 0.95);
  const acoustic165 = new Float32Array(frames * 165);

  for (let f = 0; f < frames; f++) {
    const outBase = f * 165;
    const melBase = f * MEL_BANDS;
    const prevBase = Math.max(0, f - 1) * MEL_BANDS;
    const nextBase = Math.min(frames - 1, f + 1) * MEL_BANDS;
    for (let m = 0; m < MEL_BANDS; m++) {
      acoustic165[outBase + m] = logMel[melBase + m] - bandMean[m];
      if (frames <= 1) {
        acoustic165[outBase + 80 + m] = 0;
      } else if (f === 0) {
        acoustic165[outBase + 80 + m] = logMel[nextBase + m] - logMel[melBase + m];
      } else if (f === frames - 1) {
        acoustic165[outBase + 80 + m] = logMel[melBase + m] - logMel[prevBase + m];
      } else {
        acoustic165[outBase + 80 + m] = 0.5 * (logMel[nextBase + m] - logMel[prevBase + m]);
      }
    }
    acoustic165[outBase + 160] = energy[f] - eRef;
    const cueBase = f * 4;
    acoustic165[outBase + 161] = specCues[cueBase];
    acoustic165[outBase + 162] = specCues[cueBase + 1];
    acoustic165[outBase + 163] = specCues[cueBase + 2];
    acoustic165[outBase + 164] = specCues[cueBase + 3];
  }

  return { frames, acoustic165 };
}

const LOG_F0_MIN = Math.log(40.0);
const LOG_F0_MAX = Math.log(600.0);

/**
 * Exact pure-TS replica of engine/m33_onnx_runtime.py::compute_m33_pitch_cues_np.
 * Returns `(T, 4)` float32: `[log_f0_norm, voiced_f32, ac1, ac2]`.
 */
export function computeM33PitchCues(
  samples16k: Float32Array,
  f0PulseHz: ArrayLike<number>,
  voiced: ArrayLike<number>,
): Float32Array<ArrayBuffer> {
  const T = f0PulseHz.length;
  if (T === 0) return new Float32Array(0);

  const maxLag = 960;
  const win = 480;
  const halfWin = win / 2;
  const padL = maxLag + halfWin;
  const padR = maxLag + halfWin + ANALYSIS_HOP_SAMPLES;
  const baseLen = Math.max(samples16k.length, T * ANALYSIS_HOP_SAMPLES);
  const wPad = new Float32Array(baseLen + padL + padR);
  wPad.set(samples16k, padL);

  const cues = new Float32Array(T * 4);
  const x0 = new Float64Array(win);
  const x1 = new Float64Array(win);

  const corrAt = (centre: number, lag: number, n0: number): number => {
    const start = centre + lag - halfWin;
    let mean1 = 0;
    for (let i = 0; i < win; i++) {
      const v = wPad[start + i];
      x1[i] = v;
      mean1 += v;
    }
    mean1 /= win;
    let dot = 0;
    let sq1 = 0;
    for (let i = 0; i < win; i++) {
      const c1 = x1[i] - mean1;
      dot += x0[i] * c1;
      sq1 += c1 * c1;
    }
    const n1 = Math.max(Math.sqrt(sq1), 1e-7);
    return clamp(dot / (n0 * n1), -1.0, 1.0);
  };

  for (let t = 0; t < T; t++) {
    const vBool = voiced[t] > 0.5;
    const rawF0 = f0PulseHz[t];
    const f0Eff = clamp(vBool && rawF0 > 1.0 ? rawF0 : 125.0, F0_WIDE_MIN, F0_WIDE_MAX);
    const logF0 = vBool ? (2.0 * (Math.log(f0Eff) - LOG_F0_MIN) / (LOG_F0_MAX - LOG_F0_MIN) - 1.0) : 0.0;

    let ac1 = 0.0;
    let ac2 = 0.0;
    if (vBool) {
      const centre = t * ANALYSIS_HOP_SAMPLES + (ANALYSIS_HOP_SAMPLES / 2) + padL;
      const start0 = centre - halfWin;
      let mean0 = 0;
      for (let i = 0; i < win; i++) {
        const v = wPad[start0 + i];
        x0[i] = v;
        mean0 += v;
      }
      mean0 /= win;
      let sq0 = 0;
      for (let i = 0; i < win; i++) {
        x0[i] -= mean0;
        sq0 += x0[i] * x0[i];
      }
      const n0 = Math.max(Math.sqrt(sq0), 1e-7);
      const lag1Raw = ANALYSIS_SAMPLE_RATE_HZ / f0Eff;
      const lag1Floor = Math.floor(lag1Raw);
      const lag1Rounded = (lag1Raw - lag1Floor === 0.5 && (lag1Floor & 1) === 0) ? lag1Floor : Math.round(lag1Raw);
      const lag1 = clamp(lag1Rounded, 13, maxLag);
      ac1 = corrAt(centre, lag1, n0);
      if (lag1 * 2 <= maxLag) {
        ac2 = corrAt(centre, lag1 * 2, n0);
      } else {
        ac2 = ac1;
      }
    }

    const base = t * 4;
    cues[base] = logF0;
    cues[base + 1] = vBool ? 1.0 : 0.0;
    cues[base + 2] = ac1;
    cues[base + 3] = ac2;
  }

  return cues;
}

export function tractFrontends50Hz(samples: Float32Array): {
  frames: number;
  melFeatures: Float32Array;
  vqCues: Float32Array;
} {
  const { frames, logMel, energy, low, high } = spectra50Hz(samples);
  const melFeatures = new Float32Array(frames * 163);
  const vqCues = new Float32Array(frames * 3);
  centerLogMel(logMel, frames);
  for (let band = 0; band < MEL_BANDS; band++) {
    const row = logMel.subarray(band * frames, (band + 1) * frames);
    const variance = Math.fround(row.reduce((sum, v) => sum + Math.fround(v * v), 0) / frames);
    const scale = Math.fround(Math.sqrt(Math.fround(variance + Math.fround(1e-5))));
    for (let i = 0; i < frames; i++) row[i] /= scale;
    for (let i = 0; i < frames; i++) {
      melFeatures[i * 163 + band] = row[i];
      melFeatures[i * 163 + MEL_BANDS + band] = 0.5 * (row[Math.min(i + 1, frames - 1)] - row[Math.max(i - 1, 0)]);
    }
  }
  const db = energy.map((value) => 10 * Math.log10(Math.max(value, 1e-10)));
  const sortedDb = db.slice().sort();
  const peakIndex = 0.95 * frames;
  const roundPeakIndex = Number.isInteger(peakIndex - 0.5) && Math.floor(peakIndex) % 2 === 0
    ? Math.floor(peakIndex) : Math.round(peakIndex);
  const peakDb = sortedDb[Math.max(0, roundPeakIndex - 1)];
  const relEnergy = db.map((value) => clamp(value - peakDb, -60, 0) / 30 + 1);
  const logRms = energy.map((value) => 0.5 * Math.log(Math.max(value, 1e-8)));
  const sortedLogRms = logRms.slice().sort();
  const refIndex = 0.95 * (frames - 1);
  const refLo = sortedLogRms[Math.floor(refIndex)];
  const refHi = sortedLogRms[Math.ceil(refIndex)];
  const reference = Math.fround(refLo + (refHi - refLo) * (refIndex % 1));
  for (let i = 0; i < frames; i++) {
    const prev = Math.max(0, i - 1);
    const next = Math.min(frames - 1, i + 1);
    const at = i * 163 + 160;
    melFeatures[at] = relEnergy[i];
    melFeatures[at + 1] = clamp(0.5 * (relEnergy[next] - relEnergy[prev]), -1, 1);
    melFeatures[at + 2] = clamp(10 * Math.log10((high[i] + 1e-10) / (low[i] + 1e-10)) / 30, -1, 1);
    vqCues[i * 3] = clamp((logRms[i] - reference) / 3, -2.5, 1);
    vqCues[i * 3 + 1] = clamp((Math.log(Math.max(high[i], 1e-8)) - Math.log(Math.max(low[i], 1e-8))) / 4, -2.5, 2.5);
    vqCues[i * 3 + 2] = clamp(Math.abs(0.5 * (logRms[next] - logRms[prev])), 0, 3);
  }
  return { frames, melFeatures, vqCues };
}
