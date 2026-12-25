import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import wasmUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import wasmModuleUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';
import { browserModelBytes } from './browser-models';

export interface SwiftPitchResult {
  hz: (number | null)[];
  duration: number;
  interpolatedHz?: Float32Array;
}
export interface SwiftPitchOptions {
  minHz?: number;
  maxHz?: number;
  includeInterpolatedTrack?: boolean;
}

export interface SwiftPitchRequest {
  id: number;
  pcm: Int16Array;
  options?: SwiftPitchOptions;
}
export type SwiftPitchResponse = { id: number } & ({ result: SwiftPitchResult } | { error: string });

const SAMPLE_RATE_HZ = 16000;
const MODEL_HOP_SAMPLES = 256;
const MODEL_STEP_S = MODEL_HOP_SAMPLES / SAMPLE_RATE_HZ;
const OUTPUT_HOP_SAMPLES = 320;
const OUTPUT_STEP_S = OUTPUT_HOP_SAMPLES / SAMPLE_RATE_HZ;
const MIN_HZ = 46.875;
const MAX_HZ = 2093.75;
const CHUNK_FRAMES = 1875;
let sessionPromise: Promise<InferenceSession> | undefined;

function getSession(): Promise<InferenceSession> {
  if (!sessionPromise) {
    env.wasm.numThreads = 1;
    env.wasm.proxy = false;
    env.wasm.wasmPaths = {
      wasm: new URL(wasmUrl, self.location.href).href,
      mjs: new URL(wasmModuleUrl, self.location.href).href,
    };
    sessionPromise = browserModelBytes('SwiftF0')
      .then(bytes => InferenceSession.create(bytes, { executionProviders: ['wasm'] }))
      .catch((error) => {
        sessionPromise = undefined;
        throw error;
      });
  }
  return sessionPromise;
}

function isAudibleHop(samples: Float32Array, frame: number): boolean {
  const start = frame * MODEL_HOP_SAMPLES;
  for (let i = start; i < start + MODEL_HOP_SAMPLES; i++) {
    if (Math.abs(samples[i]) >= 0.001) return true;
  }
  return false;
}

// Match PhoneticToolbox acoustic.neural.swift_pitch's 16 ms grid and chunk context.
async function nativePitch(samples: Float32Array, minHz: number, maxHz: number): Promise<Float64Array> {
  const session = await getSession();
  const count = Math.floor(samples.length / MODEL_HOP_SAMPLES);
  const hz = new Float64Array(count).fill(NaN);
  const fmin = new Tensor('float32', [minHz], []);
  const fmax = new Tensor('float32', [maxHz], []);

  try {
    for (let first = 0; first < count; first += CHUNK_FRAMES) {
      const last = Math.min(count, first + CHUNK_FRAMES);
      const left = Math.max(0, first - 11);
      const end = last < count ? (last + 10) * MODEL_HOP_SAMPLES : samples.length;
      const part = samples.subarray(left * MODEL_HOP_SAMPLES, end);
      const audio = new Tensor('float32', part, [1, part.length]);
      let pitch: Tensor | undefined;
      let confidence: Tensor | undefined;
      try {
        const outputs = await session.run({ audio, fmin, fmax }, ['pitch', 'confidence']);
        pitch = outputs.pitch;
        confidence = outputs.confidence;
        const frequencies = pitch.data as Float64Array;
        const scores = confidence.data as Float32Array;
        for (let i = first; i < last; i++) {
          const frequency = frequencies[i - left];
          if (scores[i - left] >= 0.5 && frequency >= minHz && frequency <= maxHz && isAudibleHop(samples, i)) {
            hz[i] = frequency;
          }
        }
      } finally {
        audio.dispose();
        pitch?.dispose();
        confidence?.dispose();
      }
    }
  } finally {
    fmin.dispose();
    fmax.dispose();
  }
  return hz;
}

function dftMagnitude(windowed: Float64Array, freqHz: number): number {
  const omega = (2 * Math.PI * freqHz) / SAMPLE_RATE_HZ;
  let re = 0;
  let im = 0;
  for (let n = 0; n < windowed.length; n++) {
    const angle = omega * n;
    const x = windowed[n];
    re += x * Math.cos(angle);
    im -= x * Math.sin(angle);
  }
  return Math.hypot(re, im);
}

function normAutocorrLag(centered: Float64Array, lag: number): number {
  if (lag <= 0 || lag >= centered.length - 4) return 0;
  let num = 0;
  let e1 = 0;
  let e2 = 0;
  const n = centered.length - lag;
  for (let i = 0; i < n; i++) {
    const a = centered[i];
    const b = centered[i + lag];
    num += a * b;
    e1 += a * a;
    e2 += b * b;
  }
  const denom = Math.sqrt(e1 * e2);
  return denom > 1e-12 ? num / denom : 0;
}

// Guard against SwiftF0 2x..6x harmonic octave-doubling above 600 Hz (e.g. 550 Hz -> 1102 Hz),
// which otherwise overflows the [40, 600] Hz log_f0 normalization in browser-analysis-frontends.
function correctHighOctaveDoubling(samples: Float32Array, hz: Float64Array, minHz: number): void {
  const halfWin = 512;
  for (let i = 0; i < hz.length; i++) {
    const f = hz[i];
    if (!Number.isFinite(f) || f <= 600) continue;
    const center = i * MODEL_HOP_SAMPLES + (MODEL_HOP_SAMPLES >> 1);
    const lo = Math.max(0, center - halfWin);
    const hi = Math.min(samples.length, center + halfWin);
    const len = hi - lo;
    if (len < 512) continue;

    let mean = 0;
    for (let n = 0; n < len; n++) mean += samples[lo + n];
    mean /= len;

    const centered = new Float64Array(len);
    const windowed = new Float64Array(len);
    let energy = 0;
    const invDenom = 1 / (len - 1);
    for (let n = 0; n < len; n++) {
      const v = samples[lo + n] - mean;
      centered[n] = v;
      energy += v * v;
      windowed[n] = v * 0.5 * (1 - Math.cos(2 * Math.PI * n * invDenom));
    }
    if (energy < 1e-7) continue;

    const carrierMag = dftMagnitude(windowed, f);
    if (carrierMag <= 1e-8) continue;
    const carrierLag = Math.round(SAMPLE_RATE_HZ / f);
    const carrierAc = normAutocorrLag(centered, carrierLag);

    for (let order = 6; order >= 2; order--) {
      const fSub = f / order;
      if (fSub < minHz) continue;
      const subMag = Math.max(
        dftMagnitude(windowed, fSub * 0.99),
        dftMagnitude(windowed, fSub),
        dftMagnitude(windowed, fSub * 1.01),
      );
      if (subMag < 0.14 * carrierMag) continue;
      const lag = Math.round(SAMPLE_RATE_HZ / fSub);
      const subAc = Math.max(
        normAutocorrLag(centered, lag - 1),
        normAutocorrLag(centered, lag),
        normAutocorrLag(centered, lag + 1),
      );
      if (subAc >= 0.62 && subAc >= carrierAc - 0.12) {
        hz[i] = fSub;
        break;
      }
    }
  }
}

function frameRms(samples: Float32Array, frame: number): number {
  const center = frame * MODEL_HOP_SAMPLES;
  const lo = Math.max(0, center - 160);
  const hi = Math.min(samples.length, center + 160);
  let sum = 0;
  for (let i = lo; i < hi; i++) sum += Math.fround(samples[i] * samples[i]);
  return Math.fround(Math.sqrt(Math.fround(sum / (hi - lo))));
}

function gateByEnergy(samples: Float32Array, hz: Float64Array, voiced: number[]): number[] {
  const rms = Float32Array.from(hz, (_, i) => frameRms(samples, i));
  const peak = rms.reduce((maximum, value) => Math.max(maximum, value), 0);
  if (peak <= 1e-4) return voiced;
  const floor = Math.max(0.004, peak * 0.035);
  const gated = voiced.filter((i) => rms[i] >= floor);
  return gated.length ? gated : voiced;
}

function removeIsolatedGlitches(hz: Float64Array, voiced: number[]): number[] {
  if (voiced.length < 4) return voiced;
  const sorted = voiced.map((i) => hz[i]).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const low = median / 2.4;
  const high = median * 2.4;
  const cleaned: number[] = [];
  for (let first = 0; first < voiced.length;) {
    let end = first + 1;
    while (end < voiced.length && voiced[end] === voiced[end - 1] + 1) end++;
    const segment = voiced.slice(first, end);
    if (segment.length > 2 || segment.some((i) => hz[i] >= low && hz[i] <= high)) {
      cleaned.push(...segment);
    }
    first = end;
  }
  return cleaned.length ? cleaned : voiced;
}

function roundedFrequency(hz: number): number {
  const cents = Math.fround(hz) * 100;
  const lower = Math.floor(cents);
  // The Python endpoint rounds float32 values to the nearest cent, with ties to even.
  return (cents - lower === 0.5 && lower % 2 === 0 ? lower : Math.round(cents)) / 100;
}

// Match engine/onnx_inference.py: interpolate pitch on voiced frames, and
// interpolate the voiced mask separately on all model frame centers.
function toOutputGrid(
  hz: Float64Array,
  voiced: number[],
  outputFrames: number,
  interpolatedHz?: Float32Array,
): SwiftPitchResult['hz'] {
  const output: SwiftPitchResult['hz'] = new Array(outputFrames).fill(null);
  if (!voiced.length) {
    interpolatedHz?.fill(120);
    return output;
  }
  const mask = new Uint8Array(hz.length);
  for (const index of voiced) mask[index] = 1;
  let modelFrame = 0;
  let voicedFrame = 0;
  for (let i = 0; i < outputFrames; i++) {
    const time = (i + 0.5) * OUTPUT_STEP_S;
    while (modelFrame + 1 < hz.length && (modelFrame + 1) * MODEL_STEP_S <= time) modelFrame++;
    const nextModel = Math.min(hz.length - 1, modelFrame + 1);
    const modelTime = modelFrame * MODEL_STEP_S;
    const probability = nextModel === modelFrame
      ? mask[modelFrame]
      : mask[modelFrame] + (time - modelTime) * (mask[nextModel] - mask[modelFrame])
        / (nextModel * MODEL_STEP_S - modelTime);
    if (probability < 0.5 && !interpolatedHz) continue;

    while (voicedFrame + 1 < voiced.length && voiced[voicedFrame + 1] * MODEL_STEP_S <= time) voicedFrame++;
    const previous = voiced[voicedFrame];
    const next = voiced[Math.min(voiced.length - 1, voicedFrame + 1)];
    const previousTime = previous * MODEL_STEP_S;
    const frequency = next === previous || time <= previousTime
      ? hz[previous]
      : hz[previous] + (time - previousTime) * (hz[next] - hz[previous]) / (next * MODEL_STEP_S - previousTime);
    if (interpolatedHz) interpolatedHz[i] = frequency;
    if (probability >= 0.5) output[i] = roundedFrequency(frequency);
  }
  return output;
}

async function extractPitch(pcm: Int16Array, options?: SwiftPitchOptions): Promise<SwiftPitchResult> {
  const minHz = options?.minHz ?? MIN_HZ;
  const maxHz = options?.maxHz ?? MAX_HZ;
  if (!(minHz >= MIN_HZ && maxHz <= MAX_HZ && maxHz >= minHz * (MAX_HZ / MIN_HZ) ** (1 / 94))) {
    throw new RangeError('SwiftF0 搜索范围须在 46.875–2093.75 Hz 内且包含一个模型频率格');
  }
  const samples = Float32Array.from(pcm, (sample) => sample / 32768);
  const hz = await nativePitch(samples, minHz, maxHz);
  correctHighOctaveDoubling(samples, hz, minHz);
  const voiced = Array.from(hz.keys()).filter((i) => Number.isFinite(hz[i]));
  const gated = voiced.length ? gateByEnergy(samples, hz, voiced) : voiced;
  const outputFrames = Math.floor(samples.length / OUTPUT_HOP_SAMPLES);
  const interpolatedHz = options?.includeInterpolatedTrack ? new Float32Array(outputFrames) : undefined;
  return {
    hz: toOutputGrid(hz, removeIsolatedGlitches(hz, gated), outputFrames, interpolatedHz),
    ...(interpolatedHz ? { interpolatedHz } : {}),
    duration: samples.length / SAMPLE_RATE_HZ,
  };
}

const worker = self as unknown as Pick<Worker, 'onmessage' | 'postMessage'>;
worker.onmessage = ({ data }: MessageEvent<SwiftPitchRequest>) => {
  void extractPitch(data.pcm, data.options).then(
    (result) => worker.postMessage({ id: data.id, result } satisfies SwiftPitchResponse),
    (error: unknown) => worker.postMessage({
      id: data.id,
      error: error instanceof Error ? error.message : String(error),
    } satisfies SwiftPitchResponse),
  );
};
