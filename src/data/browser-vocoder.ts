import VocoderWorker from './browser-vocoder.worker?worker';
import { synthesisWorkerCall } from './browser-synthesis-worker';
import { browserSynthesisThreads } from './browser-synthesis-threads';
import { planBrowserVocoderStream, VOCODER_CONTEXT_FRAMES, VOCODER_HOP_24K, type BrowserVocoderChunk } from './browser-vocoder-chunks';
import type { VocoderRenderRequest, VocoderRequest } from './browser-vocoder.worker';
import { m27PaToM33Phys } from './browser-m33';
import type { SynthesisTimbreAnchor } from './timbre-anchor';

const createRenderer = () => synthesisWorkerCall<VocoderRenderRequest, Float32Array<ArrayBuffer> | void>(
  () => new VocoderWorker(), 'Tract2Vox-Lite', undefined, true, true,
);
const render = createRenderer();
// Each slot has its own Worker and ORT runtime. The pool is initialized only when a request splits.
const parallel = [createRenderer(), createRenderer(), createRenderer()];
const MAX_SHIFT_24K = 96;

function bestPhaseShift24k(ref: Float32Array, candidate: Float32Array, from: number, maxShift: number): number {
  let referencePower = 0;
  for (let i = 0; i < ref.length; i++) referencePower += ref[i] * ref[i];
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

export function prepareBrowserVocoder(signal?: AbortSignal) {
  return render({ prepare: true }, signal);
}

export async function renderBrowserVocoder(
  rows: VocoderRequest['rows'],
  embedding: VocoderRequest['embedding'],
  spans: VocoderRequest['spans'],
  stepHz: number,
  signal?: AbortSignal,
  m33?: { m33Rows: number[][]; f0Hz: Float32Array | number[]; voiced: Float32Array | number[] },
  timbreAnchor?: SynthesisTimbreAnchor,
): Promise<Float32Array> {
  const maxWorkers = Math.min(browserSynthesisThreads().parallelWorkers, parallel.length);
  const totalFrames = m33?.m33Rows?.length ?? rows.length;
  // For long multi-chunk renders (> 10 s, e.g. Arranger songs), dispatch chunks in parallel across workers.
  if (maxWorkers > 1 && totalFrames > 520) {
    const resolved = m33 && m33.m33Rows.length > 0
      ? {
          m33Rows: m33.m33Rows,
          f0Hz: m33.f0Hz instanceof Float32Array ? m33.f0Hz : Float32Array.from(m33.f0Hz),
          voiced: m33.voiced instanceof Float32Array ? m33.voiced : Float32Array.from(m33.voiced),
        }
      : (() => {
          const lifted = m27PaToM33Phys(rows);
          return { m33Rows: lifted.m33Phys, f0Hz: lifted.f0Hz, voiced: lifted.voiced };
        })();
    const chunks = planBrowserVocoderStream(resolved.m33Rows, spans, stepHz);
    if (chunks.length > 1) {
      const slots = parallel.slice(0, Math.min(chunks.length, maxWorkers));
      const controller = new AbortController();
      const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      const tasks = new Map<number, Promise<Float32Array<ArrayBuffer>>>();
      const compute = async (index: number): Promise<Float32Array<ArrayBuffer>> => {
        const chunk = chunks[index];
        const first = Math.max(0, chunk.start - VOCODER_CONTEXT_FRAMES);
        const last = Math.min(resolved.m33Rows.length, chunk.end + VOCODER_CONTEXT_FRAMES);
        const raw24k = await slots[index % slots.length]({
          operation: 'slice',
          m33Rows: resolved.m33Rows.slice(first, last),
          f0Hz: resolved.f0Hz.slice(first, last),
          voiced: resolved.voiced.slice(first, last),
          embedding,
          profile: 'parallel-chunk',
          timbreAnchor,
        }, requestSignal);
        if (!raw24k) throw new Error('声码器未返回音频');
        return raw24k;
      };
      const launch = (index: number) => {
        if (index >= chunks.length) return;
        const p = compute(index);
        void p.catch(() => {});
        tasks.set(index, p);
      };
      try {
        requestSignal.throwIfAborted();
        for (let s = 0; s < slots.length; s++) launch(s);
        const waveform = new Float32Array(resolved.m33Rows.length * VOCODER_HOP_24K);
        let previousTail: Float32Array = new Float32Array(0);
        for (let index = 0; index < chunks.length; index++) {
          const rendered = await tasks.get(index)!;
          tasks.delete(index);
          requestSignal.throwIfAborted();
          launch(index + slots.length);
          const { start, end, leftSilent } = chunks[index];
          const first = Math.max(0, start - VOCODER_CONTEXT_FRAMES);
          const normalStart = (start - first) * VOCODER_HOP_24K;
          const coreLength = (end - start) * VOCODER_HOP_24K;
          const dst = start * VOCODER_HOP_24K;
          const overlap = Math.min(VOCODER_HOP_24K, previousTail.length, normalStart, coreLength);
          const maxShift = Math.min(MAX_SHIFT_24K, normalStart, rendered.length - normalStart - coreLength);
          const reference = previousTail.subarray(0, overlap);
          const shifted = normalStart + (!leftSilent && overlap >= 64 ? bestPhaseShift24k(reference, rendered, normalStart, maxShift) : 0);
          waveform.set(rendered.subarray(shifted, shifted + coreLength), dst);
          if (!leftSilent && overlap >= 64) {
            for (let i = 0; i < overlap; i++) {
              const weight = 0.5 * (1 - Math.cos(Math.PI * (i + 0.5) / overlap));
              waveform[dst + i] = (1 - weight) * previousTail[i] + weight * waveform[dst + i];
            }
          } else if (leftSilent && dst >= 48 && Math.abs(waveform[dst - 1] - waveform[dst]) > 0.02) {
            for (let i = 0; i < 48; i++) {
              waveform[dst - 48 + i] *= 1 - i / 47;
              waveform[dst + i] *= i / 47;
            }
          }
          previousTail = rendered.subarray(normalStart + coreLength, normalStart + coreLength + VOCODER_HOP_24K);
        }
        return waveform;
      } finally {
        controller.abort();
      }
    }
  }

  const samples = await render({
    rows,
    ...(m33 ? { m33Rows: m33.m33Rows, f0Hz: m33.f0Hz, voiced: m33.voiced } : {}),
    embedding,
    spans,
    stepHz,
    timbreAnchor,
  }, signal);
  if (!samples) throw new Error('声码器未返回音频');
  return samples;
}

export interface BrowserVocoderSlice extends BrowserVocoderChunk {
  contextLeftFrames: number;
  raw24k: Float32Array<ArrayBuffer>;
}

export async function streamBrowserVocoder(
  { rows, m33Rows, f0Hz, voiced, embedding, spans, stepHz, timbreAnchor }: VocoderRequest,
  edgeFrames: number,
  onChunk: (slice: BrowserVocoderSlice) => void,
  signal?: AbortSignal,
): Promise<{ chunks: number; parallelWorkers: number }> {
  const resolved = m33Rows && m33Rows.length === rows.length && f0Hz && voiced
    ? {
        m33Rows,
        f0Hz: f0Hz instanceof Float32Array ? f0Hz : Float32Array.from(f0Hz),
        voiced: voiced instanceof Float32Array ? voiced : Float32Array.from(voiced),
      }
    : (() => {
        const lifted = m27PaToM33Phys(rows);
        return { m33Rows: lifted.m33Phys, f0Hz: lifted.f0Hz, voiced: lifted.voiced };
      })();

  const chunks = planBrowserVocoderStream(resolved.m33Rows.slice(edgeFrames, resolved.m33Rows.length - edgeFrames), spans, stepHz);
  const parallelWorkers = Math.min(chunks.length, browserSynthesisThreads().parallelWorkers, parallel.length);
  const useParallel = parallelWorkers > 1;
  const slots = useParallel ? parallel : [render];
  const controller = new AbortController();
  const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const tasks = new Map<number, Promise<BrowserVocoderSlice>>();
  async function compute(index: number): Promise<BrowserVocoderSlice> {
    const chunk = chunks[index];
    const start = chunk.start + edgeFrames;
    const first = Math.max(0, start - VOCODER_CONTEXT_FRAMES);
    const last = Math.min(resolved.m33Rows.length, chunk.end + edgeFrames + VOCODER_CONTEXT_FRAMES);
    const send = slots[index % slots.length];
    const raw24k = await send({
      operation: 'slice',
      m33Rows: resolved.m33Rows.slice(first, last),
      f0Hz: resolved.f0Hz.slice(first, last),
      voiced: resolved.voiced.slice(first, last),
      embedding,
      profile: useParallel ? 'parallel-chunk' : undefined,
      timbreAnchor,
    }, requestSignal);
    if (!raw24k) throw new Error('Tract2Vox-Lite 未返回流式音频。');
    return { ...chunk, contextLeftFrames: start - first, raw24k };
  }
  function launch(index: number) {
    if (index >= chunks.length) return;
    const pending = compute(index);
    // A later slice may reject before the first slice is consumed.
    void pending.catch(() => {});
    tasks.set(index, pending);
  }
  try {
    requestSignal.throwIfAborted();
    for (let slot = 0; slot < slots.length; slot++) launch(slot);
    for (let index = 0; index < chunks.length; index++) {
      const chunk = await tasks.get(index)!;
      tasks.delete(index);
      requestSignal.throwIfAborted();
      onChunk(chunk);
      requestSignal.throwIfAborted();
      launch(index + slots.length);
    }
  } finally {
    controller.abort();
  }
  return { chunks: chunks.length, parallelWorkers: slots.length };
}
