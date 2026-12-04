import ProsodyWorker from './browser-prosody.worker?worker';
import type { IpaProsodySyllableInput, JapaneseProsodyMoraInput, ProsodyPredictionPayload } from './prosody-model';
import { trackForegroundModelAction } from './browser-model-activity';

let worker: Worker | undefined;
let sequence = 0;
const pending = new Map<number, { resolve: (value: ProsodyPredictionPayload) => void; reject: (err: Error) => void }>();

function stop(instance: Worker, error: Error) {
  if (instance !== worker) return;
  instance.terminate();
  worker = undefined;
  for (const request of pending.values()) request.reject(error);
  pending.clear();
}

export async function browserProsody(
  text: string,
  lang = 'auto',
  baseF0 = 165,
  options?: { speedScale?: number; jaMoras?: JapaneseProsodyMoraInput[]; ipaSyllables?: IpaProsodySyllableInput[]; background?: boolean },
): Promise<ProsodyPredictionPayload> {
  return await trackForegroundModelAction(
    '韵律与时长预测',
    async () => {
      if (!worker) {
        const instance = new ProsodyWorker();
        worker = instance;
        instance.onmessage = ({ data }) => {
          if (data.error) { stop(instance, new Error(data.error)); return; }
          pending.get(data.id)?.resolve(data.result);
          pending.delete(data.id);
        };
        instance.onerror = event => stop(instance, new Error(event.message || '网页韵律模型启动失败'));
      }
      const instance = worker;
      const id = ++sequence;
      const timeout = setTimeout(() => stop(instance, new Error('韵律预测超时')), 180_000);
      try {
        return await new Promise<ProsodyPredictionPayload>((resolve, reject) => {
          pending.set(id, { resolve, reject });
          instance.postMessage({
            id,
            text,
            lang,
            baseF0,
            speedScale: options?.speedScale ?? 1.0,
            jaMoras: options?.jaMoras,
            ipaSyllables: options?.ipaSyllables,
          });
        });
      } finally {
        clearTimeout(timeout);
        pending.delete(id);
      }
    },
    { background: options?.background },
  );
}
