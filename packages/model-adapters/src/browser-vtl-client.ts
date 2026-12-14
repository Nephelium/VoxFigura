import VtlWorker from './browser-vtl.worker?worker';
import type { BrowserVtlRequest, BrowserVtlResponse } from './browser-vtl.worker';

function createWorkerChannel() {
  const pending = new Map<number, (response: BrowserVtlResponse) => void>();
  let nextId = 0;
  let worker: Worker | undefined;

  function terminate(reason = '浏览器 VTL 工作线程已释放') {
    if (worker) {
      worker.terminate();
      worker = undefined;
    }
    for (const [id, finish] of [...pending.entries()]) finish({ id, failed: reason });
  }

  function prepareWorker(): Worker {
    if (worker) return worker;
    const instance = new VtlWorker();
    const reset = (failed: string) => {
      instance.terminate();
      if (worker === instance) worker = undefined;
      for (const [id, finish] of [...pending.entries()]) finish({ id, failed });
    };
    instance.onmessage = ({ data }: MessageEvent<BrowserVtlResponse>) => {
      if (data.fatal) reset(data.failed ?? '浏览器 VTL 加载失败');
      else pending.get(data.id)?.(data);
    };
    instance.onerror = event => reset(event.message || '浏览器 VTL 工作线程启动失败');
    instance.onmessageerror = () => reset('无法读取浏览器 VTL 工作线程响应');
    worker = instance;
    return instance;
  }

  const request = (
    method: BrowserVtlRequest['method'],
    body: object,
    signal?: AbortSignal,
  ): Promise<BrowserVtlResponse> => {
    const id = ++nextId;
    if (signal?.aborted) return Promise.resolve({ id, failed: '浏览器 VTL 请求已取消' });
    return new Promise((resolve) => {
      const finish = (result: BrowserVtlResponse) => {
        pending.delete(id);
        signal?.removeEventListener('abort', abort);
        resolve(result);
      };
      const abort = () => finish({ id, failed: '浏览器 VTL 请求已取消或超时' });
      pending.set(id, finish);
      signal?.addEventListener('abort', abort, { once: true });
      try {
        const plainBody = JSON.parse(JSON.stringify(body)) as object;
        prepareWorker().postMessage({ id, method, body: plainBody } satisfies BrowserVtlRequest);
      } catch (error) {
        finish({ id, failed: error instanceof Error ? error.message : String(error) });
      }
    });
  };

  return { request, terminate };
}

const render = createWorkerChannel();
const live = createWorkerChannel();

export function requestBrowserVtl(
  method: BrowserVtlRequest['method'],
  body: object,
  signal?: AbortSignal,
): Promise<BrowserVtlResponse> {
  // The live synthesizer keeps a tube and oscillator state between pulls.
  // Geometry, batch and full-render operations have their own native session.
  return (method === 'live-pull' ? live : render).request(method, body, signal);
}

export function terminateBrowserVtl(): void {
  render.terminate();
  live.terminate();
}
