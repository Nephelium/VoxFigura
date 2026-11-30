import VocoderWorker from './browser-vocoder.worker?worker';
import { synthesisWorkerCall } from './browser-synthesis-worker';
import { browserSynthesisThreads } from './browser-synthesis-threads';
import { planBrowserVocoderStream, VOCODER_CONTEXT_FRAMES, type BrowserVocoderChunk } from './browser-vocoder-chunks';
import type { VocoderRenderRequest, VocoderRequest } from './browser-vocoder.worker';

const createRenderer = () => synthesisWorkerCall<VocoderRenderRequest, Float32Array<ArrayBuffer> | void>(
  () => new VocoderWorker(), 'Tract2Vox-Lite', undefined, true,
);
const render = createRenderer();
// Each slot has its own Worker and ORT runtime. The pool is initialized only when a request splits.
const parallel = [createRenderer(), createRenderer()];

export function prepareBrowserVocoder(signal?: AbortSignal) {
  return render({ prepare: true }, signal);
}

export async function renderBrowserVocoder(
  rows: VocoderRequest['rows'],
  embedding: VocoderRequest['embedding'],
  spans: VocoderRequest['spans'],
  stepHz: number,
  signal?: AbortSignal,
): Promise<Float32Array> {
  const samples = await render({ rows, embedding, spans, stepHz }, signal);
  if (!samples) throw new Error('声码器未返回音频');
  return samples;
}

export interface BrowserVocoderSlice extends BrowserVocoderChunk {
  contextLeftFrames: number;
  raw16k: Float32Array<ArrayBuffer>;
}

export async function streamBrowserVocoder(
  { rows, embedding, spans, stepHz }: VocoderRequest,
  edgeFrames: number,
  onChunk: (slice: BrowserVocoderSlice) => void,
  signal?: AbortSignal,
): Promise<{ chunks: number; parallelWorkers: number }> {
  const chunks = planBrowserVocoderStream(rows.slice(edgeFrames, rows.length - edgeFrames), spans, stepHz);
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
    const last = Math.min(rows.length, chunk.end + edgeFrames + VOCODER_CONTEXT_FRAMES);
    const send = slots[index % slots.length];
    const raw16k = await send({
      operation: 'slice', rows: rows.slice(first, last), embedding,
      profile: useParallel ? 'parallel-chunk' : undefined,
    }, requestSignal);
    if (!raw16k) throw new Error('Tract2Vox-Lite 未返回流式音频。');
    return { ...chunk, contextLeftFrames: start - first, raw16k };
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
