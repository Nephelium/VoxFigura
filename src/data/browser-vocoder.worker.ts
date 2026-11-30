import { browserSession, Tensor } from './browser-onnx';
import { browserModelBytes } from './browser-models';
import { M27_WIDTH, normalizedBrowserM27 } from './browser-m27';
import { VOCODER_CONTEXT_FRAMES, VOCODER_HOP_16K } from './browser-vocoder-chunks';
import type { BrowserArticulationSpan } from './browser-ipa2tract';
import type { SynthesisWorkerReply } from './browser-synthesis-worker';

const SPEAKER_WIDTH = 512;
const HOP_16K = VOCODER_HOP_16K;
const EDGE_FRAMES = 4;
const MAX_CHUNK = 500;
const HARD_MAX_CHUNK = 600;
const MIN_CHUNK = 150;
const MIN_TAIL = 50;
const MAX_SHIFT = 64;
const SILENCE_PA = 1.5;

interface Chunk {
  start: number;
  end: number;
  leftSilent: boolean;
}

export interface VocoderRequest {
  rows: number[][];
  embedding: Float32Array;
  spans: readonly BrowserArticulationSpan[];
  stepHz: number;
}

export interface VocoderSliceRequest {
  operation: 'slice';
  rows: number[][];
  embedding: Float32Array;
  profile?: 'parallel-chunk';
}

export type VocoderRenderRequest = VocoderRequest | VocoderSliceRequest | { prepare: true };

let noiseTable: Promise<Float32Array> | undefined;

function bestPause(pauses: readonly [number, number][], left: number, right: number, preferred?: number): number {
  let best = -1;
  let score = -Infinity;
  for (const [start, end] of pauses) {
    const center = Math.floor((start + end) / 2);
    const candidate = (end - start) * 4 - (preferred === undefined ? 0 : Math.abs(center - preferred) * 0.15);
    if (center >= left && center <= right && candidate > score) {
      score = candidate;
      best = center;
    }
  }
  return best;
}

function roundEven(value: number): number {
  const whole = Math.floor(value);
  return value - whole === 0.5 && whole % 2 === 0 ? whole : Math.round(value);
}

function planChunks(controls: readonly number[][], spans: readonly BrowserArticulationSpan[], stepHz: number): Chunk[] {
  const pauses: [number, number][] = [];
  const silenceSpans: [number, number][] = [];
  const closureCenters: number[] = [];
  const boundaries: number[] = [];
  const scale = 50 / stepHz;
  for (const span of spans) {
    const start = Math.min(controls.length, roundEven(span.start_frame * scale) + EDGE_FRAMES);
    const end = Math.min(controls.length, roundEven(span.end_frame * scale) + EDGE_FRAMES);
    if (end <= start) continue;
    if (span.phase === 'silence' || ['sil', 'sp', 'pau', ''].includes(span.ipa.trim().toLowerCase())) {
      silenceSpans.push([start, end]);
    } else if (span.phase === 'closure') {
      closureCenters.push(Math.floor((start + end) / 2));
    }
    boundaries.push(start, end);
  }
  boundaries.sort((a, b) => a - b);
  for (let i = 0; i < controls.length;) {
    if (controls[i][18] > SILENCE_PA) {
      i++;
      continue;
    }
    let end = i + 1;
    while (end < controls.length && controls[end][18] <= SILENCE_PA) end++;
    if (end - i >= 4) pauses.push([i, end]);
    i = end;
  }
  const chunks: Chunk[] = [];
  let start = 0;
  let leftSilent = true;
  while (start < controls.length) {
    const remaining = controls.length - start;
    const searchEnd = Math.min(controls.length - MIN_TAIL, start + MAX_CHUNK);
    const preference = remaining > MAX_CHUNK ? start + Math.floor(MAX_CHUNK * 0.85) : undefined;
    const minSilence = preference === undefined ? 4 : 2;
    let end = -1;
    if (remaining >= MIN_CHUNK + MIN_TAIL) {
      end = bestPause(silenceSpans.filter(([a, b]) => b - a >= minSilence), start + MIN_CHUNK, searchEnd, preference);
      if (end < 0) end = bestPause(pauses, start + MIN_CHUNK, searchEnd, preference);
    }
    let endSilent = end >= 0;
    if (end < 0 && remaining <= HARD_MAX_CHUNK) end = controls.length;
    if (end < 0) {
      const searchStart = start + Math.floor(MAX_CHUNK * 0.6);
      const mid = start + Math.floor(MAX_CHUNK * 0.85);
      const closures = closureCenters.filter((i) => i >= searchStart && i <= searchEnd);
      const phones = boundaries.filter((i) => i >= searchStart && i <= searchEnd);
      const markerCandidates = closures.length ? closures : phones;
      const choices = markerCandidates.length ? markerCandidates
        : Array.from({ length: searchEnd - searchStart + 1 }, (_, i) => searchStart + i);
      let best = Infinity;
      for (const i of choices) {
        const current = controls[i];
        const previous = controls[i - 1];
        let velocity = 0;
        for (let col = 0; col < 17; col++) velocity += Math.abs(current[col] - previous[col]) / 17;
        const energy = velocity + 0.35 * Math.min(1.5, current[18] / 800)
          + (markerCandidates.length ? Math.abs(i - mid) * 0.001 : 0);
        if (energy < best) {
          best = energy;
          end = i;
        }
      }
      endSilent = controls[end][18] <= SILENCE_PA;
    }
    chunks.push({ start, end, leftSilent });
    start = end;
    leftSilent = endSilent;
  }
  return chunks;
}

function bestPhaseShift(ref: Float32Array, candidate: Float32Array, from: number, maxShift: number): number {
  const referencePower = ref.reduce((sum, sample) => sum + sample * sample, 0);
  if (referencePower < 1e-10 || maxShift < 4) return 0;
  let best = -2;
  let shift = 0;
  for (let lag = -maxShift; lag <= maxShift; lag++) {
    let dot = 0;
    let power = 0;
    for (let i = 0; i < ref.length; i++) {
      const sample = candidate[from + lag + i];
      dot += sample * ref[i];
      power += sample * sample;
    }
    if (power < 1e-10) continue;
    const score = dot / Math.sqrt(referencePower * power);
    if (score > best) {
      best = score;
      shift = lag;
    }
  }
  return shift;
}

function loadVocoderResources(profile?: 'parallel-chunk') {
  noiseTable ??= browserModelBytes('tract2vox-noise').then((bytes) => {
    if (bytes.byteLength % 4 !== 0) throw new Error('Tract2Vox-Lite 冻结噪声表长度无效。');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return Float32Array.from({ length: bytes.byteLength / 4 }, (_, index) => view.getFloat32(index * 4, true));
  }).catch((error) => {
    noiseTable = undefined;
    throw error;
  });
  return Promise.all([browserSession('Tract2Vox-Lite', profile), noiseTable] as const);
}

async function inferVocoderSlice(
  [session, noise]: Awaited<ReturnType<typeof loadVocoderResources>>, rows: number[][], embedding: Float32Array,
): Promise<Float32Array<ArrayBuffer>> {
  const count = rows.length;
  if (noise.length < count * 324) throw new Error('Tract2Vox-Lite 的冻结噪声表不足。');
  const spk = new Float32Array(count * SPEAKER_WIDTH);
  for (let i = 0; i < count; i++) spk.set(embedding, i * SPEAKER_WIDTH);
  const feeds = {
    m27_norm: new Tensor('float32', normalizedBrowserM27(rows), [1, count, M27_WIDTH]),
    spk_seq: new Tensor('float32', spk, [1, count, SPEAKER_WIDTH]),
    env_rand: new Tensor('float32', noise.subarray(0, count * 4), [1, 2, count * 2]),
    n_wb: new Tensor('float32', noise.subarray(count * 4, count * 324), [1, 1, count * HOP_16K]),
  };
  try {
    const { wav_16k: tensor } = await session.run(feeds);
    try {
      const rendered = new Float32Array(tensor.data as Float32Array);
      if (rendered.length !== count * HOP_16K || !rendered.every(Number.isFinite)) {
        throw new Error('Tract2Vox-Lite 返回的音频长度或数值无效。');
      }
      return rendered;
    } finally {
      tensor.dispose();
    }
  } finally {
    for (const tensor of Object.values(feeds)) tensor.dispose();
  }
}

async function renderVocoder(
  rows: number[][], embedding: Float32Array, spans: readonly BrowserArticulationSpan[], stepHz: number,
): Promise<Float32Array<ArrayBuffer>> {
  const resources = await loadVocoderResources();
  const chunks = planChunks(rows, spans, stepHz);
  const waveform = new Float32Array(rows.length * HOP_16K);
  let previousTail: Float32Array = new Float32Array(0);
  for (const { start, end, leftSilent } of chunks) {
    const first = Math.max(0, start - VOCODER_CONTEXT_FRAMES);
    const last = Math.min(rows.length, end + VOCODER_CONTEXT_FRAMES);
    const rendered = await inferVocoderSlice(resources, rows.slice(first, last), embedding);
    const normalStart = (start - first) * HOP_16K;
    const coreLength = (end - start) * HOP_16K;
    const dst = start * HOP_16K;
    const overlap = Math.min(HOP_16K, previousTail.length, normalStart, coreLength);
    const maxShift = Math.min(MAX_SHIFT, normalStart, rendered.length - normalStart - coreLength);
    const reference = previousTail.subarray(0, overlap);
    const shifted = normalStart + (!leftSilent && overlap >= 64 ? bestPhaseShift(reference, rendered, normalStart, maxShift) : 0);
    waveform.set(rendered.subarray(shifted, shifted + coreLength), dst);
    if (!leftSilent && overlap >= 64) {
      for (let i = 0; i < overlap; i++) {
        const weight = 0.5 * (1 - Math.cos(Math.PI * (i + 0.5) / overlap));
        waveform[dst + i] = (1 - weight) * previousTail[i] + weight * waveform[dst + i];
      }
    } else if (leftSilent && dst >= 32 && Math.abs(waveform[dst - 1] - waveform[dst]) > 0.02) {
      for (let i = 0; i < 32; i++) {
        waveform[dst - 32 + i] *= 1 - i / 31;
        waveform[dst + i] *= i / 31;
      }
    }
    previousTail = rendered.subarray(normalStart + coreLength, normalStart + coreLength + HOP_16K);
    if (chunks.length > 1) await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  return waveform;
}


let queue = Promise.resolve();
const queued = new Set<number>();
const worker = self as unknown as Pick<Worker, 'onmessage' | 'postMessage'>;
worker.onmessage = ({ data }: MessageEvent<(VocoderRenderRequest & { id: number }) | { cancel: number }>) => {
  if ('cancel' in data) {
    queued.delete(data.cancel);
    return;
  }
  queued.add(data.id);
  queue = queue.then(async () => {
    if (!queued.delete(data.id)) return;
    try {
      if ('prepare' in data) {
        await loadVocoderResources();
        worker.postMessage({ id: data.id, result: undefined } satisfies SynthesisWorkerReply<void>);
        return;
      }
      const samples = 'operation' in data
        ? await inferVocoderSlice(await loadVocoderResources(data.profile), data.rows, data.embedding)
        : await renderVocoder(data.rows, data.embedding, data.spans, data.stepHz);
      worker.postMessage({ id: data.id, result: samples } satisfies SynthesisWorkerReply<Float32Array>, [samples.buffer]);
    } catch (error) {
      worker.postMessage({
        id: data.id, error: error instanceof Error ? error.message : String(error),
      } satisfies SynthesisWorkerReply<Float32Array>);
    }
  });
};
