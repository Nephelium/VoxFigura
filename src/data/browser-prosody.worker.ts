import { browserSession, Tensor } from './browser-onnx';
import { loadBrowserPhoneticPython, prepareBrowserPhoneticLexicons } from './browser-phonetic-python';
import type { BrowserPython } from './browser-python';
import bridge from './browser-prosody-bridge.py?raw';

async function initialize(): Promise<BrowserPython> {
  const py = await loadBrowserPhoneticPython();
  py.runPython(bridge);
  return py;
}

let ready: Promise<BrowserPython> | undefined;
type Feature = { shape: number[]; kind: string; values: number[] };
interface Request { id: number; text: string; lang: string; baseF0: number }

async function predict(request: Request) {
  const sessionTask = browserSession('Text2Prosody-Lite');
  const phoneticTask = (ready ??= initialize()).then(async (py) => {
    await prepareBrowserPhoneticLexicons(py, request.text, request.lang);
    return py;
  });
  const [session, py] = await Promise.all([sessionTask, phoneticTask]);
  py.globals.set('request_json', JSON.stringify(request));
  py.runPython('steps, inputs = prepare(request_json)');
  try {
    const { names, tensors } = JSON.parse(py.runPython('inputs')) as { names: string[]; tensors: Record<string, Feature> };
    const feeds: Record<string, Tensor> = {};
    for (const [key, item] of Object.entries(tensors)) {
      feeds[key] = item.kind === 'int64'
        ? new Tensor('int64', BigInt64Array.from(item.values, BigInt), item.shape)
        : new Tensor('float32', Float32Array.from(item.values), item.shape);
    }
    const output = await session.run(feeds, names);
    py.globals.set('result_json', JSON.stringify(names.map(key => ({
      shape: output[key].dims, values: Array.from(output[key].data as Float32Array),
    }))));
    return JSON.parse(py.runPython('decode(steps, result_json)'));
  } finally {
    py.runPython('steps.close()\ndel steps, inputs');
  }
}

let queue = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<Request>) => {
  queue = queue.then(async () => {
    try { self.postMessage({ id: data.id, result: await predict(data) }); }
    catch (error) {
      self.postMessage({ id: data.id, error: String(error) });
    }
  });
};
