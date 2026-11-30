import { fftRadix2 } from '@/components/research/voice-quality-acoustics';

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
