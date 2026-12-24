export type SynthesisWorkerReply<T> = { id: number } & ({ result: T } | { error: string });

export function synthesisWorkerCall<TRequest extends object, TReply>(
  create: () => Worker,
  model: string,
  onReset?: () => void,
  cancelQueued?: boolean,
  keepAliveOnAbort?: boolean,
): (request: TRequest, signal?: AbortSignal) => Promise<TReply> {
  const pending = new Map<number, (reply: SynthesisWorkerReply<TReply>) => void>();
  let worker: Worker | undefined;
  let sequence = 0;

  function retire(instance: Worker) {
    if (worker !== instance) return;
    instance.terminate();
    worker = undefined;
    onReset?.();
  }

  function getWorker() {
    if (worker) return worker;
    const instance = create();
    const reset = () => {
      if (worker !== instance) return;
      retire(instance);
      for (const [id, finish] of pending) finish({ id, error: model + ' 浏览器推理进程结束。' });
    };
    instance.onmessage = ({ data }: MessageEvent<SynthesisWorkerReply<TReply>>) => {
      pending.get(data.id)?.(data);
      if ('error' in data && !keepAliveOnAbort && pending.size === 0) reset();
    };
    instance.onerror = reset;
    instance.onmessageerror = reset;
    worker = instance;
    return instance;
  }

  return (request, signal) => {
    signal?.throwIfAborted();
    const id = ++sequence;
    const instance = getWorker();
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        pending.delete(id);
        signal?.removeEventListener('abort', abort);
      };
      const finish = (reply: SynthesisWorkerReply<TReply>) => {
        cleanup();
        if ('error' in reply) reject(new Error(reply.error));
        else resolve(reply.result);
      };
      const abort = () => {
        cleanup();
        if (cancelQueued) instance.postMessage({ cancel: id });
        if (!keepAliveOnAbort && pending.size === 0) retire(instance);
        reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
      };
      pending.set(id, finish);
      signal?.addEventListener('abort', abort, { once: true });
      try {
        instance.postMessage({ id, ...request });
      } catch (error) {
        cleanup();
        reject(error);
      }
    });
  };
}
