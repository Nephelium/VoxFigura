import { browserSession, Tensor } from './browser-onnx';
import { denormalizedBrowserM27, M27_REST_PA, M27_WIDTH } from './browser-m27';
import { decodeJointTractGuide, type GuidedTractResult, type JointTractLogits, type TractGuide } from './browser-guided-m27';
import { ANALYSIS_HOP_SAMPLES, ANALYSIS_SAMPLE_RATE_HZ, tractFrontends50Hz } from './browser-analysis-frontends';

const HOP = ANALYSIS_HOP_SAMPLES;
const RATE = ANALYSIS_SAMPLE_RATE_HZ;
const CONTEXT_FRAMES = 20;
const MAX_CHUNK_FRAMES = 240;
const MIN_CHUNK_FRAMES = 80;


export interface TractAnalysis extends GuidedTractResult {
  values: Float32Array;
  speechMask: Float32Array;
  frames: number;
}

function clamp(value: number, lower: number, upper: number): number {
  return Math.max(lower, Math.min(upper, value));
}

function percentile(sorted: Float64Array, p: number): number {
  const index = p * (sorted.length - 1);
  const a = sorted[Math.floor(index)];
  const b = sorted[Math.ceil(index)];
  return a + (b - a) * (index % 1);
}

function alignmentFrame(sample: number): number {
  const index = sample / HOP;
  const lower = Math.floor(index);
  return index - lower === 0.5 && lower % 2 === 0 ? lower : Math.round(index);
}

// Match engine/onnx_frontends.py::plan_silence_chunks at the reconstruction
// settings (1.6–4.8 s with a 3.8 s target and at least 100 ms of silence).
function planChunks(samples: Float32Array): Array<[number, number]> {
  const frames = samples.length / HOP;
  if (frames <= MAX_CHUNK_FRAMES) return [[0, frames]];
  const integrated = new Float64Array(samples.length + 1);
  for (let i = 0; i < samples.length; i++) integrated[i + 1] = integrated[i] + samples[i] ** 2;
  const window = 400;
  const step = 160;
  const count = 1 + Math.floor((samples.length - window) / step);
  const db = Float64Array.from({ length: count }, (_, i) => {
    const start = i * step;
    return 20 * Math.log10(Math.sqrt(Math.max(0, integrated[start + window] - integrated[start]) / window) + 1e-8);
  });
  const sorted = db.slice().sort();
  const silenceThreshold = clamp(Math.min(percentile(sorted, 0.85) - 18, Math.max(percentile(sorted, 0.10) + 8, -42)), -55, -24);
  const pauses: Array<{ first: number; last: number; minimum: number }> = [];
  for (let i = 0; i < db.length;) {
    if (db[i] > silenceThreshold) { i++; continue; }
    const start = i;
    let minimum = db[i];
    while (i < db.length && db[i] <= silenceThreshold) minimum = Math.min(minimum, db[i++]);
    if (i - start >= 10) pauses.push({ first: start * step, last: (i - 1) * step + window, minimum });
  }
  const chunks: Array<[number, number]> = [];
  let cursor = 0;
  while (frames - cursor > MAX_CHUNK_FRAMES) {
    const remaining = frames - cursor;
    const low = cursor + MIN_CHUNK_FRAMES;
    let high = cursor + MAX_CHUNK_FRAMES;
    let targetSec = 3.8;
    if (frames - high < 75 && remaining <= 1.5 * MAX_CHUNK_FRAMES) {
      const tailFloor = Math.min(high, frames - 75);
      if (tailFloor >= low) { high = tailFloor; targetSec = Math.max(1.6, remaining * 0.01); }
    }
    let score = -Infinity;
    let split: number | undefined;
    for (const pause of pauses) {
      const mid = 0.5 * (pause.first + pause.last);
      if (mid < low * HOP || mid > high * HOP) continue;
      const rank = 1.5 * (pause.last - pause.first) / RATE
        - 0.35 * Math.abs((mid - cursor * HOP) / RATE - targetSec) - 0.03 * pause.minimum;
      if (rank > score) { score = rank; split = clamp(alignmentFrame(mid), low, high); }
    }
    if (split === undefined) {
      let minimum = Infinity;
      for (let i = low; i <= high; i++) {
        const sample = i * HOP;
        const sum = integrated[sample + 200] - integrated[sample - 200];
        if (sum < minimum) { minimum = sum; split = i; }
      }
    }
    const next = split ?? high;
    chunks.push([cursor, next]);
    cursor = next;
  }
  chunks.push([cursor, frames]);
  return chunks;
}

function quietSpeechMask(samples: Float32Array, frames: number): Float32Array {
  const rms = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame++) {
    const hop = samples.subarray(frame * HOP, (frame + 1) * HOP);
    rms[frame] = Math.sqrt(hop.reduce((sum, sample) => sum + Math.fround(sample * sample), 0) / HOP);
  }
  const peak = rms.reduce((max, value) => Math.max(max, value), 0);
  const threshold = clamp(peak * 0.02, 1e-5, 10 ** (-50 / 20));
  const mask = new Float32Array(frames).fill(1);
  for (let i = 0; i < frames;) {
    if (rms[i] > threshold) { i++; continue; }
    const first = i;
    while (i < frames && rms[i] <= threshold) i++;
    if (i - first >= (first === 0 || i === frames ? 3 : 6)) mask.fill(0, first, i);
  }
  return mask;
}

const log40 = Math.log(40);
const logRange = Math.log(600) - log40;

export async function analyzeTract50Hz(
  samples: Float32Array,
  interpolatedHz: Float32Array,
  applyMask: boolean,
  checkpoint: () => void,
  guide?: TractGuide,
): Promise<TractAnalysis> {
  if (!samples.every(Number.isFinite)) throw new Error('Vox2Tract-Lite 需要有限单声道波形');
  const frames = Math.floor(samples.length / HOP);
  if (frames !== interpolatedHz.length || !interpolatedHz.every((hz) => Number.isFinite(hz) && hz > 0)) {
    throw new Error('Vox2Tract-Lite 的基频与录音帧数不一致');
  }
  const f0 = interpolatedHz.map((hz) => 2 * (Math.log(hz) - log40) / logRange - 1);
  const session = await browserSession('Vox2Tract-Lite');
  const values = new Float32Array(frames * M27_WIDTH);
  let logits: JointTractLogits | undefined;
  const outputs = ['tract17', 'pr1', 'glot8'];
  if (guide) {
    outputs.push('phone_frame_logits', 'phone_ctc_logits', 'boundary_logits', 'speech_mask_logit');
    if (!outputs.every((name) => session.outputNames.includes(name))) {
      throw new Error('Vox2Tract-Lite 当前权重缺少联合对齐输出');
    }
  }
  const speechMask = new Float32Array(frames);
  const smooth = [1 / 12, 1 / 4, 1 / 3, 1 / 4, 1 / 12];
  for (const [first, end] of planChunks(samples)) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    checkpoint();
    const ctxFirst = Math.max(0, first - CONTEXT_FRAMES);
    const ctxEnd = Math.min(frames, end + CONTEXT_FRAMES);
    const { frames: chunkFrames, melFeatures, vqCues } = tractFrontends50Hz(samples.subarray(ctxFirst * HOP, ctxEnd * HOP));
    const models = {
      mel_feats: new Tensor('float32', melFeatures, [1, chunkFrames, 163]),
      vq_cues: new Tensor('float32', vqCues, [1, chunkFrames, 3]),
      f0_norm: new Tensor('float32', f0.subarray(ctxFirst, ctxEnd), [1, chunkFrames]),
    };
    const result = await session.run(models, outputs)
      .finally(() => Object.values(models).forEach((tensor) => tensor.dispose()));
    try {
      const tract = result.tract17.data as Float32Array;
      const pressure = result.pr1.data as Float32Array;
      const glottis = result.glot8.data as Float32Array;
      if (guide) {
        const frameWidth = result.phone_frame_logits.size / chunkFrames;
        const ctcWidth = result.phone_ctc_logits.size / chunkFrames;
        logits ??= {
          frame: new Float32Array(frames * frameWidth), ctc: new Float32Array(frames * ctcWidth),
          boundary: new Float32Array(frames * 2), speech: new Float32Array(frames),
        };
        for (const [key, name, width] of [
          ['frame', 'phone_frame_logits', frameWidth], ['ctc', 'phone_ctc_logits', ctcWidth],
          ['boundary', 'boundary_logits', 2], ['speech', 'speech_mask_logit', 1],
        ] as const) {
          const part = result[name].data as Float32Array;
          logits[key].set(part.subarray((first - ctxFirst) * width, (end - ctxFirst) * width), first * width);
        }
      }
      for (let i = first; i < end; i++) {
        const local = i - ctxFirst;
        const physical = denormalizedBrowserM27([
          ...tract.subarray(local * 17, (local + 1) * 17), f0[i], pressure[local],
          ...glottis.subarray(local * 8, (local + 1) * 8),
        ]);
        values.set(physical, i * M27_WIDTH);
      }
    } finally { Object.values(result).forEach((tensor) => tensor.dispose()); }
  }
  const speech = logits ? logits.speech.map((value) => 1 / (1 + Math.exp(-clamp(value, -60, 60))))
    : applyMask ? quietSpeechMask(samples, frames) : new Float32Array(frames).fill(1);
  const soft = speech.map((value) => clamp((value - 0.22) / 0.28, 0, 1));
  for (let i = 0; i < frames; i++) {
    const mask = smooth.reduce((sum, weight, k) => sum + soft[clamp(i + k - 2, 0, frames - 1)] * weight, 0)
      * (speech[i] < 0.15 ? 0.25 : 1);
    speechMask[i] = mask;
    if (applyMask) for (let channel = 0; channel < M27_WIDTH; channel++) {
      if (channel === 17) continue;
      const at = i * M27_WIDTH + channel;
      values[at] = mask * values[at] + (1 - mask) * M27_REST_PA[channel];
    }
  }
  if (!values.every(Number.isFinite)) throw new Error('Vox2Tract-Lite 输出含非有限值');
  const guided = guide && logits ? await decodeJointTractGuide(samples, guide, logits, checkpoint) : undefined;
  return { values, speechMask, frames, ...guided };
}
