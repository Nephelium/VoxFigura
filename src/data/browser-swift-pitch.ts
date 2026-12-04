import SwiftPitchWorker from './browser-swift-pitch.worker?worker';
import type { SwiftPitchOptions, SwiftPitchRequest, SwiftPitchResponse, SwiftPitchResult } from './browser-swift-pitch.worker';
import { trackForegroundModelAction } from './browser-model-activity';

const SAMPLE_RATE_HZ = 16000;
const REQUEST_TIMEOUT_MS = 60_000;
const pending = new Map<number, {
  resolve: (result: SwiftPitchResult) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}>();
let worker: Worker | undefined;
let nextId = 0;

function resetWorker(instance: Worker, error: Error): void {
  if (worker !== instance) return;
  worker = undefined;
  instance.terminate();
  for (const request of pending.values()) {
    clearTimeout(request.timeout);
    request.reject(error);
  }
  pending.clear();
}

function getWorker(): Worker {
  if (worker) return worker;
  const instance = new SwiftPitchWorker();
  instance.onmessage = ({ data }: MessageEvent<SwiftPitchResponse>) => {
    const request = pending.get(data.id);
    if (!request) return;
    if ('error' in data) {
      resetWorker(instance, new Error(data.error));
      return;
    }
    pending.delete(data.id);
    clearTimeout(request.timeout);
    request.resolve(data.result);
  };
  instance.onerror = (event) => resetWorker(instance, new Error(event.message || 'SwiftF0 浏览器推理进程启动失败'));
  instance.onmessageerror = () => resetWorker(instance, new Error('无法读取 SwiftF0 浏览器推理结果'));
  worker = instance;
  return instance;
}

export async function browserSwiftPitch(pcm: Int16Array, options?: SwiftPitchOptions): Promise<SwiftPitchResult> {
  if (pcm.length < 320 || pcm.length > SAMPLE_RATE_HZ * 120) {
    throw new RangeError('录音须为 20 毫秒至 120 秒的 16 kHz 单声道 PCM');
  }
  return await trackForegroundModelAction('SwiftF0 基频提取', () => {
    const instance = getWorker();
    const data: SwiftPitchRequest = { id: ++nextId, pcm: pcm.slice(), options };
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => resetWorker(instance, new Error('SwiftF0 浏览器推理超时')), REQUEST_TIMEOUT_MS);
      pending.set(data.id, { resolve, reject, timeout });
      try {
        instance.postMessage(data, [data.pcm.buffer]);
      } catch (error) {
        resetWorker(instance, error instanceof Error ? error : new Error(String(error)));
      }
    });
  });
}
