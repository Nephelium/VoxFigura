import type { BrowserVocoderSlice } from './browser-vocoder';

export const VOCODER_HOP_48K = 960;
const STREAM_OVERLAP_SAMPLES = 480;
const STREAM_EDGE_FADE_SAMPLES = 96;
const SILENCE_SMOOTH_SAMPLES = 576;
const LIMITER_KNEE = 0.85;
const LIMITER_HEADROOM = 0.96 - LIMITER_KNEE;

// 3× scipy.signal.resample_poly prototype, Kaiser beta=5, in ascending lag order.
const RESAMPLE_HALF = [
  1.0006061735537772, 0.8254431680368013, 0.40965664542719293, 0, -0.19878971632537748,
  -0.1554842755609361, 0, 0.10452401639616771, 0.08802311522562575, 0, -0.06415748892890788,
  -0.05519546524492623, 0, 0.04107201093341541, 0.035422909390598674, 0, -0.026187339432258414,
  -0.022401865780791327, 0, 0.016148241240210318, 0.01357926810407566, 0, -0.00936349772317343,
  -0.007655070624446125, 0, 0.004908977260882869, 0.0038274927836526077, 0, -0.0021514845240351004,
  -0.0015227274306600937, 0,
];

export interface BrowserSynthesisChunk {
  startSample: number;
  samples: Float32Array<ArrayBuffer>;
  overlapLeftSamples: number;
}

export function resampleVocoderSample(raw16k: Float32Array, resampleIndex: number): number {
  let value = 0;
  const first = Math.max(0, Math.ceil((resampleIndex - 30) / 3));
  const last = Math.min(raw16k.length - 1, Math.floor((resampleIndex + 30) / 3));
  for (let j = first; j <= last; j++) {
    value += raw16k[j] * RESAMPLE_HALF[Math.abs(resampleIndex - j * 3)];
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

// Match the desktop streaming bridge's centered 4 ms pressure gate. The prefix
// sum works on control frames, so the original control cadence stays intact.
export function pressureGate(pressure: number[], stepSamples: number, sampleCount: number) {
  const gate = Float32Array.from(pressure, (pa) => Math.min(1, Math.max(0, (Math.fround(pa) - 2) / 48)));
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
  return ({ start, end, leftSilent, contextLeftFrames, raw16k }: BrowserVocoderSlice): BrowserSynthesisChunk => {
    const coreStart = start * VOCODER_HOP_48K;
    const coreEnd = Math.min(sampleCount, end * VOCODER_HOP_48K);
    const overlapLeftSamples = leftSilent ? 0 : Math.min(coreStart, STREAM_OVERLAP_SAMPLES);
    const startSample = coreStart - overlapLeftSamples;
    const resampleStart = contextLeftFrames * VOCODER_HOP_48K - overlapLeftSamples;
    const samples = new Float32Array(coreEnd - startSample);
    for (let i = 0; i < samples.length; i++) {
      let value = resampleVocoderSample(raw16k, resampleStart + i);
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
