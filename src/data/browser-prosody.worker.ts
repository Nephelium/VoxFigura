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
let detectedVocabLimits: Promise<{ maxLangId: number; maxToneId: number }> | undefined;
type Feature = { shape: number[]; kind: string; values: number[] };
interface Request {
  id: number;
  text: string;
  lang: string;
  baseF0: number;
  speedScale?: number;
  jaMoras?: Array<{ text: string; ipa: string; tone: string; pause_ms?: number; phrase_end?: boolean; is_question?: boolean }>;
  ipaSyllables?: Array<{ text: string; phones: string[]; tone?: string; lang_hint?: string; pause_ms?: number; phrase_end?: boolean; is_question?: boolean }>;
}

async function detectLimits(session: Awaited<ReturnType<typeof browserSession>>) {
  try {
    await session.run({
      phon_feat: new Tensor('float32', new Float32Array(32), [1, 1, 32]),
      pos_struct: new Tensor('float32', new Float32Array(10), [1, 1, 10]),
      lang_id: new Tensor('int64', BigInt64Array.from([4n]), [1, 1]),
      tone_stress_id: new Tensor('int64', BigInt64Array.from([12n]), [1, 1]),
      punct_id: new Tensor('int64', BigInt64Array.from([0n]), [1, 1]),
      role_id: new Tensor('int64', BigInt64Array.from([0n]), [1, 1]),
    }, ['log_dur']);
    return { maxLangId: 7, maxToneId: 15 };
  } catch {
    return { maxLangId: 3, maxToneId: 9 };
  }
}

async function predict(request: Request) {
  const sessionTask = browserSession('Text2Prosody-Lite');
  const phoneticTask = (ready ??= initialize()).then(async (py) => {
    if (!request.jaMoras?.length && !request.ipaSyllables?.length) {
      await prepareBrowserPhoneticLexicons(py, request.text, request.lang);
    }
    return py;
  });
  const [session, py] = await Promise.all([sessionTask, phoneticTask]);
  const limits = await (detectedVocabLimits ??= detectLimits(session));
  py.globals.set('request_json', JSON.stringify({ ...request, ...limits }));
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
