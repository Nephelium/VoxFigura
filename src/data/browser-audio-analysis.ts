import type { TractGuide } from './browser-guided-m27';
import AnalysisWorker from './browser-audio-analysis.worker?worker';
import type { AnalysisRequest, AnalysisResponse, AnalysisTasks } from './browser-audio-analysis.worker';
import { browserSwiftPitch } from './browser-swift-pitch';
import {
  ANALYSIS_SAMPLE_RATE_HZ,
  ANALYSIS_HOP_SAMPLES,
  type AnatomyVtlnMode,
} from './browser-analysis-frontends';
import { trackForegroundModelAction } from './browser-model-activity';

const pending = new Map<number, { resolve: (value: AnalysisTasks[keyof AnalysisTasks]['result']) => void; reject: (error: unknown) => void }>();
let worker: Worker | undefined;
let nextId = 0;

function getWorker(): Worker {
  if (worker) return worker;
  const instance = new AnalysisWorker();
  worker = instance;
  function reset(error: Error): void {
    if (worker !== instance) return;
    worker = undefined;
    instance.terminate();
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  }
  instance.onmessage = ({ data }: MessageEvent<AnalysisResponse>) => {
    const request = pending.get(data.id);
    if (!request) return;
    if ('error' in data) request.reject(new Error(data.error));
    else request.resolve(data.result);
  };
  instance.onerror = (event) => reset(new Error(event.message || '浏览器分析进程启动失败'));
  instance.onmessageerror = () => reset(new Error('无法读取浏览器分析结果'));
  return instance;
}

async function run<K extends keyof AnalysisTasks>(
  kind: K,
  input: AnalysisTasks[K]['input'],
  transfer: Transferable[],
  signal: AbortSignal,
): Promise<AnalysisTasks[K]['result']> {
  signal.throwIfAborted();
  const instance = getWorker();
  const id = ++nextId;
  let cancel: () => void;
  return new Promise<AnalysisTasks[K]['result']>((resolve, reject) => {
    cancel = () => {
      instance.postMessage({ id, kind: 'cancel' });
      reject(signal.reason);
    };
    signal.addEventListener('abort', cancel, { once: true });
    pending.set(id, { resolve: (value) => resolve(value as AnalysisTasks[K]['result']), reject });
    instance.postMessage({ id, kind, ...input } as AnalysisRequest, transfer);
  }).finally(() => {
    pending.delete(id);
    signal.removeEventListener('abort', cancel);
  });
}

export async function decodeBrowserAnalysisAudio(file: Blob): Promise<Float32Array> {
  const decoder = new OfflineAudioContext(1, 1, ANALYSIS_SAMPLE_RATE_HZ);
  const audio = await decoder.decodeAudioData(await file.arrayBuffer());
  if (audio.numberOfChannels === 1) return audio.getChannelData(0);
  const mono = new Float32Array(audio.length);
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const samples = audio.getChannelData(channel);
    for (let i = 0; i < mono.length; i++) mono[i] += samples[i] / audio.numberOfChannels;
  }
  return mono;
}

function speakerClip(samples16k: Float32Array): Float32Array {
  if (samples16k.length < ANALYSIS_HOP_SAMPLES * 4 || !samples16k.every(Number.isFinite)) {
    throw new RangeError('参考音色录音至少需要 80 毫秒的有效单声道波形');
  }
  const maxSamples = 10 * ANALYSIS_SAMPLE_RATE_HZ;
  const start = Math.max(0, Math.floor((samples16k.length - maxSamples) / 2));
  return samples16k.slice(start, start + maxSamples);
}

export function extractBrowserSpeakerEmbedding(
  samples16k: Float32Array,
  signal = AbortSignal.timeout(60_000),
): Promise<Float32Array> {
  const pcm = speakerClip(samples16k);
  return trackForegroundModelAction('参考音色声纹提取', () =>
    run('speaker', { pcm }, [pcm.buffer], signal),
  );
}

function pitchPcm(samples: Float32Array): Int16Array {
  return Int16Array.from(samples, (value) => Math.round(Math.max(-32768, Math.min(32767, value * 32768))));
}

function median(values: number[]): number {
  const sorted = values.sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return (sorted[mid] + sorted[sorted.length % 2 ? mid : mid - 1]) / 2;
}

async function estimateSpeakerMedianF0(clip: Float32Array): Promise<number | null> {
  const { hz, interpolatedHz } = await browserSwiftPitch(pitchPcm(clip), { minHz: 55, maxHz: 650, includeInterpolatedTrack: true });
  const voiced = hz.flatMap((value, frame) => {
    if (value === null) return [];
    const hop = clip.subarray(frame * ANALYSIS_HOP_SAMPLES, (frame + 1) * ANALYSIS_HOP_SAMPLES);
    const rms = Math.sqrt(hop.reduce((sum, sample) => sum + sample * sample, 0) / hop.length + 1e-12);
    return [{ value: interpolatedHz?.[frame] ?? value, rms }];
  });
  if (voiced.length < 5) return null;
  const floor = Math.max(0.008, 0.15 * median(voiced.map(({ rms }) => rms)));
  const strong = voiced.filter(({ rms }) => rms >= floor);
  return Math.round(median((strong.length >= 5 ? strong : voiced).map(({ value }) => value)) * 10) / 10;
}

export async function prepareBrowserSpeakerReference(samples16k: Float32Array, signal?: AbortSignal): Promise<{
  embedding: Float32Array;
  medianF0Hz: number | null;
}> {
  return await trackForegroundModelAction('自定义音色分析', async () => {
    const clip = speakerClip(samples16k);
    const [embedding, medianF0Hz] = await Promise.all([
      extractBrowserSpeakerEmbedding(clip, signal),
      estimateSpeakerMedianF0(clip).catch(() => null),
    ]);
    signal?.throwIfAborted();
    return { embedding, medianF0Hz };
  });
}

export function denoiseBrowserChannels48k(
  channels: Float32Array[],
  normalize: boolean,
  signal = AbortSignal.timeout(90_000),
): Promise<Float32Array[]> {
  return trackForegroundModelAction('DPDFNet 音频降噪', () =>
    run('denoise', { channels, normalize }, channels.map((channel) => channel.buffer), signal),
  );
}

export async function analyzeBrowserTract50Hz(
  samples16k: Float32Array,
  applyMask: boolean,
  signal = AbortSignal.timeout(90_000),
  guide?: TractGuide,
  options?: { vtlnMode?: AnatomyVtlnMode; melRef16k?: Float32Array },
) {
  const frames = Math.floor(samples16k.length / ANALYSIS_HOP_SAMPLES);
  if (frames < 4) throw new RangeError('音频过短（不足 80 ms）');
  if (samples16k.length > ANALYSIS_SAMPLE_RATE_HZ * 60) throw new RangeError('单次处理最多 60 秒录音，请分段处理');
  return await trackForegroundModelAction('Vox2Tract 声道反演', async () => {
    signal.throwIfAborted();
    const pcm = samples16k.slice(0, frames * ANALYSIS_HOP_SAMPLES);
    const melRefPcm = options?.melRef16k ? options.melRef16k.slice() : undefined;
    const pitch = await browserSwiftPitch(pitchPcm(pcm), { minHz: 46.875, maxHz: 1200, includeInterpolatedTrack: true });
    const interpolatedHz = pitch.interpolatedHz!;
    const rawHz = Float32Array.from(pitch.hz, (hz) => hz ?? 0);
    const voicedMask = Uint8Array.from(pitch.hz, (hz) => (hz !== null ? 1 : 0));
    const transfer: Transferable[] = [pcm.buffer, interpolatedHz.buffer, rawHz.buffer, voicedMask.buffer];
    if (melRefPcm) transfer.push(melRefPcm.buffer);
    const result = await run(
      'tract',
      { pcm, interpolatedHz, rawHz, voicedMask, applyMask, guide, vtlnMode: options?.vtlnMode, melRefPcm },
      transfer,
      signal,
    );
    return { ...result, f0Hz: pitch.hz };
  });
}
