import { env, InferenceSession } from 'onnxruntime-web/wasm';
import wasm from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import mjs from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';
import { browserModelBytes } from './browser-models';
import { reportBrowserModelActivity } from './browser-model-activity';
import { browserSynthesisThreads } from './browser-synthesis-threads';
export { Tensor } from 'onnxruntime-web/wasm';

const sessions = new Map<string, Promise<InferenceSession>>();

if (typeof BroadcastChannel !== 'undefined') {
  try {
    const ch = new BroadcastChannel('voxfigura:browser-model-hotplug');
    ch.addEventListener('message', (ev: MessageEvent<{ type?: string; id?: string }>) => {
      if (ev.data?.type === 'reset-session' && typeof ev.data.id === 'string') {
        const prev = sessions.get(ev.data.id);
        sessions.delete(ev.data.id);
        if (prev) {
          void prev.then((s) => s.release?.()).catch(() => {});
        }
      }
    });
  } catch {
    // ignore unsupported BroadcastChannel
  }
}

export function browserSession(id: string, role?: 'parallel-chunk'): Promise<InferenceSession> {
  const existing = sessions.get(id);
  if (existing) return existing;
  const threads = browserSynthesisThreads();
  if (role === 'parallel-chunk') env.wasm.numThreads = threads.perParallelWorker;
  else if (id === 'Tract2Vox-Lite' || id === 'IPA2Tract-Lite') env.wasm.numThreads = threads.heavy;
  else if (id === 'Text2Prosody-Lite' || id === 'Tract2Area-Proxy' || id === 'Vox2Tract-Lite' || id === 'Vox2Align-Lite') {
    env.wasm.numThreads = threads.light;
  } else env.wasm.numThreads = 1;
  env.wasm.proxy = false;
  env.wasm.wasmPaths = {
    wasm: new URL(wasm, self.location.href).href,
    mjs: new URL(mjs, self.location.href).href,
  };
  const sessionId = 'session:' + id;
  const session = browserModelBytes(id).then(async (bytes) => {
    reportBrowserModelActivity({ type: 'prepare', id: sessionId });
    try {
      return await InferenceSession.create(bytes, { executionProviders: ['wasm'] });
    } finally {
      reportBrowserModelActivity({ type: 'done', id: sessionId });
    }
  }).catch(error => {
    sessions.delete(id);
    throw error;
  });
  sessions.set(id, session);
  return session;
}
