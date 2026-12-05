import type { BrowserVocoderSlice } from './browser-vocoder';

export const VOCODER_HOP_48K = 960;
const STREAM_OVERLAP_SAMPLES = 480;
const STREAM_EDGE_FADE_SAMPLES = 96;
const SILENCE_SMOOTH_SAMPLES = 192;
const LIMITER_KNEE = 0.85;
const LIMITER_HEADROOM = 0.96 - LIMITER_KNEE;

// Exact 2× scipy.signal.resample_poly(x, 2, 1) prototype (Kaiser beta=5, half_len=20)
// in ascending lag order 0..20. Used to upsample M33 24 kHz vocoder output to 48 kHz.
const RESAMPLE_HALF_2X = [
  1.0005174705960602,
  0.6334006913606015,
  0,
  -0.20186039479546772,
  0,
  0.11057656782371404,
  0,
  -0.06868035976348984,
  0,
  0.04404624114814923,
  0,
  -0.0279799464768703,
  0,
  0.01711311800496281,
  0,
  -0.009789668678575142,
  0,
  0.005017933624295429,
  0,
  -0.002102917545350243,
  0,
];

export interface BrowserSynthesisChunk {
  startSample: number;
  samples: Float32Array<ArrayBuffer>;
  overlapLeftSamples: number;
}

export function resampleVocoderSample(raw24k: Float32Array, resampleIndex: number): number {
  if ((resampleIndex & 1) === 0) {
    const k = resampleIndex >> 1;
    return k >= 0 && k < raw24k.length ? Math.fround(raw24k[k] * RESAMPLE_HALF_2X[0]) : 0;
  }
  let value = 0;
  const first = Math.max(0, Math.ceil((resampleIndex - 20) / 2));
  const last = Math.min(raw24k.length - 1, Math.floor((resampleIndex + 20) / 2));
  for (let j = first; j <= last; j++) {
    value += raw24k[j] * RESAMPLE_HALF_2X[Math.abs(resampleIndex - j * 2)];
  }
  return Math.fround(value);
}

function pcm16Float(value: number): number {
  const magnitude = Math.abs(value);
  const limited = magnitude > LIMITER_KNEE
    ? LIMITER_KNEE + LIMITER_HEADROOM * Math.tanh((magnitude - LIMITER_KNEE) / LIMITER_HEADROOM)
    : magnitude;
  const scaled = limited * 32767;
  const whole = Math.floor(scaled);
  const rounded = scaled - whole === 0.5 && whole % 2 === 0 ? whole : Math.round(scaled);
  return Math.sign(value) * rounded / 32768;
}

// Match the desktop streaming bridge's centered 4 ms pressure gate ((pa - 2) / 18).
export function pressureGate(pressure: number[], stepSamples: number, sampleCount: number) {
  const gate = Float32Array.from(pressure, (pa) => Math.min(1, Math.max(0, (Math.fround(pa) - 2) / 18)));
  if (sampleCount < SILENCE_SMOOTH_SAMPLES) return (at: number) => gate[Math.floor(at / stepSamples)];
  const integral = new Float64Array(gate.length + 1);
  for (let i = 0; i < gate.length; i++) integral[i + 1] = integral[i] + gate[i] * stepSamples;
  function sumThrough(at: number) {
    const limit = Math.min(sampleCount, Math.max(0, at));
    const frame = Math.floor(limit / stepSamples);
    const inside = limit - frame * stepSamples;
    return integral[frame] + (inside ? gate[frame] * inside : 0);
  }
  const half = SILENCE_SMOOTH_SAMPLES / 2;
  const weight = Math.fround(1 / SILENCE_SMOOTH_SAMPLES);
  return (at: number) => Math.fround((sumThrough(at + half) - sumThrough(at - half)) * weight);
}

export function createBrowserVocoderStreamAudio(
  pressure: number[], stepSamples: number, sampleCount: number, output: Float32Array,
) {
  const gateAt = pressureGate(pressure, stepSamples, sampleCount);
  return ({ start, end, leftSilent, contextLeftFrames, raw24k }: BrowserVocoderSlice): BrowserSynthesisChunk => {
    const coreStart = start * VOCODER_HOP_48K;
    const coreEnd = Math.min(sampleCount, end * VOCODER_HOP_48K);
    const overlapLeftSamples = leftSilent ? 0 : Math.min(coreStart, STREAM_OVERLAP_SAMPLES);
    const startSample = coreStart - overlapLeftSamples;
    const resampleStart = contextLeftFrames * VOCODER_HOP_48K - overlapLeftSamples;
    const samples = new Float32Array(coreEnd - startSample);
    for (let i = 0; i < samples.length; i++) {
      let value = resampleVocoderSample(raw24k, resampleStart + i);
      if (samples.length >= STREAM_EDGE_FADE_SAMPLES) {
        if (coreStart === 0 && i < STREAM_EDGE_FADE_SAMPLES) {
          value = Math.fround(value * Math.fround(i / (STREAM_EDGE_FADE_SAMPLES - 1)));
        }
        const fromEnd = samples.length - 1 - i;
        if (coreEnd === sampleCount && fromEnd < STREAM_EDGE_FADE_SAMPLES) {
          value = Math.fround(value * Math.fround(fromEnd / (STREAM_EDGE_FADE_SAMPLES - 1)));
        }
      }
      samples[i] = pcm16Float(value * gateAt(startSample + i));
    }
    for (let i = 0; i < overlapLeftSamples; i++) {
      const weight = 0.5 * (1 - Math.cos(Math.PI * (i + 0.5) / overlapLeftSamples));
      const at = startSample + i;
      output[at] = (1 - weight) * output[at] + weight * samples[i];
    }
    output.set(samples.subarray(overlapLeftSamples), coreStart);
    return { startSample, samples, overlapLeftSamples };
  };
}
