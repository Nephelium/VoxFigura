import { fftRadix2 } from '@/components/research/voice-quality-acoustics';
import { browserModelBytes } from './browser-models';
import { browserSession, Tensor } from './browser-onnx';

const MODEL = 'DPDFNet';
const WINDOW = 960;
const HOP = 480;
const BINS = HOP + 1;
const LATENCY_SAMPLES = 2 * WINDOW;
const RADIX = 15;
const SUB_FFT = WINDOW / RADIX;
const window = Float32Array.from({ length: WINDOW }, (_, i) =>
  Math.sin(0.5 * Math.PI * Math.sin(Math.PI * (i + 0.5) / WINDOW) ** 2));
const windowPower = window.map((value) => value * value);
const cosine = Float64Array.from({ length: WINDOW }, (_, i) => Math.cos(2 * Math.PI * i / WINDOW));
const sine = Float64Array.from({ length: WINDOW }, (_, i) => -Math.sin(2 * Math.PI * i / WINDOW));

import { modelMetadata } from './browser-model-metadata';

let initialStatePromise: Promise<Float32Array> | undefined;
function initialState(): Promise<Float32Array> {
  return initialStatePromise ??= browserModelBytes(MODEL).then((bytes) => {
    const metadata = modelMetadata(bytes);
    const stateSize = Number(metadata.get('state_size'));
    const erb = metadata.get('erb_norm_init')?.split(',').map(Number);
    const spec = metadata.get('spec_norm_init')?.split(',').map(Number);
    if (!Number.isSafeInteger(stateSize) || stateSize < 1 || !erb?.length || !spec?.length
      || erb.length + spec.length > stateSize || !erb.every(Number.isFinite) || !spec.every(Number.isFinite)) {
      throw new Error('DPDFNet 权重缺少有效的初始状态');
    }
    const state = new Float32Array(stateSize);
    state.set(erb);
    state.set(spec, erb.length);
    return state;
  }).catch((error) => { initialStatePromise = undefined; throw error; });
}

// Exact 960-point DFT using 15 interleaved 64-point radix-2 transforms.
// Keeping the native FFT size preserves the model's 481 frequency bins.
function fft960() {
  const re = new Float64Array(SUB_FFT);
  const im = new Float64Array(SUB_FFT);
  const intermediateRe = new Float64Array(WINDOW);
  const intermediateIm = new Float64Array(WINDOW);
  return (inputRe: Float64Array, inputIm: Float64Array, inverse = false): void => {
    for (let r = 0; r < RADIX; r++) {
      for (let i = 0; i < SUB_FFT; i++) {
        re[i] = inputRe[i * RADIX + r];
        im[i] = inverse ? -inputIm[i * RADIX + r] : inputIm[i * RADIX + r];
      }
      fftRadix2(re, im);
      intermediateRe.set(re, r * SUB_FFT);
      intermediateIm.set(im, r * SUB_FFT);
    }
    const bins = inverse ? WINDOW : BINS;
    for (let k = 0; k < bins; k++) {
      const blockBin = k % SUB_FFT;
      let outRe = 0;
      let outIm = 0;
      for (let r = 0; r < RADIX; r++) {
        const phase = (k * r) % WINDOW;
        const index = r * SUB_FFT + blockBin;
        outRe += intermediateRe[index] * cosine[phase] - intermediateIm[index] * sine[phase];
        outIm += intermediateRe[index] * sine[phase] + intermediateIm[index] * cosine[phase];
      }
      inputRe[k] = inverse ? outRe / WINDOW : outRe;
      inputIm[k] = inverse ? -outIm / WINDOW : outIm;
    }
  };
}

export async function denoiseChannel48k(samples: Float32Array, checkpoint: () => void): Promise<Float32Array> {
  if (!samples.length || !samples.every(Number.isFinite)) throw new Error('DPDFNet 需要非空、有限单声道波形');
  const [session, initialization] = await Promise.all([browserSession(MODEL), initialState()]);
  const frames = 1 + Math.floor((samples.length + WINDOW) / HOP);
  const size = (frames - 1) * HOP + WINDOW;
  const output = new Float64Array(size);
  const normalization = new Float64Array(size);
  const re = new Float64Array(WINDOW);
  const im = new Float64Array(WINDOW);
  const features = new Float32Array(BINS * 2);
  const fft = fft960();
  let state: Tensor = new Tensor('float32', initialization.slice(), [initialization.length]);
  try {
    for (let frame = 0; frame < frames; frame++) {
      if (frame % 25 === 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        checkpoint();
      }
      const start = frame * HOP;
      im.fill(0);
      for (let i = 0; i < WINDOW; i++) {
        // Model input has reflect padding before the waveform and two zero hops after it.
        const index = Math.abs(start + i - HOP);
        const sample = samples[index] ?? 0;
        const pcm16 = Math.round(Math.min(1, Math.max(-1, sample)) * (sample < 0 ? 32768 : 32767));
        re[i] = Math.fround(pcm16 / 32768 * window[i]);
      }
      fft(re, im);
      for (let k = 0; k < BINS; k++) {
        features[2 * k] = re[k];
        features[2 * k + 1] = im[k];
      }
      const spectrum = new Tensor('float32', features, [1, 1, BINS, 2]);
      const result = await session.run({ spec: spectrum, state_in: state }, ['spec_e', 'state_out'])
        .finally(() => spectrum.dispose());
      state.dispose();
      state = result.state_out;
      const enhanced = result.spec_e.data as Float32Array;
      for (let k = 0; k < BINS; k++) {
        re[k] = enhanced[2 * k];
        im[k] = enhanced[2 * k + 1];
      }
      result.spec_e.dispose();
      im[0] = im[HOP] = 0;
      for (let k = 1; k < HOP; k++) {
        re[WINDOW - k] = re[k];
        im[WINDOW - k] = -im[k];
      }
      fft(re, im, true);
      for (let i = 0; i < WINDOW; i++) {
        output[start + i] += re[i] * window[i];
        normalization[start + i] += windowPower[i];
      }
    }
  } finally { state.dispose(); }

  // Drop the STFT's center padding and the model's four-hop lookahead, and
  // recover the exact input length using the trailing zeros in the reference.
  const cleanLength = Math.min(samples.length, size - 2 * HOP - LATENCY_SAMPLES);
  const clean = new Float32Array(samples.length);
  for (let i = 0; i < cleanLength; i++) {
    const at = HOP + LATENCY_SAMPLES + i;
    clean[i] = output[at] / normalization[at];
  }
  if (!clean.every(Number.isFinite)) throw new Error('DPDFNet 输出含非有限值');
  return clean;
}
