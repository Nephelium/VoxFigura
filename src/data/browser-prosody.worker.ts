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
  jaMoras?: Array<{ text: string; ipa: string; tone: string; pause_ms?: number; phrase_end?: boolean; accent_phrase_end?: boolean; is_question?: boolean }>;
  ipaSyllables?: Array<{ text: string; phones: string[]; tone?: string; lang_hint?: string; pause_ms?: number; phrase_end?: boolean; accent_phrase_end?: boolean; is_question?: boolean }>;
}

async function detectLimits(session: Awaited<ReturnType<typeof browserSession>>) {
  const phonFeat = new Float32Array(2 * 32);
  phonFeat[1] = 1;
  phonFeat[32 + 1] = 1;
  const posStruct = new Float32Array(2 * 10);
  posStruct[1] = 1;
  posStruct[10 + 1] = 1;
  posStruct[10 + 2] = 1;
  posStruct[10 + 5] = 1;
  const shared = {
    phon_feat: new Tensor('float32', phonFeat, [1, 2, 32]),
    pos_struct: new Tensor('float32', posStruct, [1, 2, 10]),
    lang_id: new Tensor('int64', BigInt64Array.from([4n, 4n]), [1, 2]),
    punct_id: new Tensor('int64', BigInt64Array.from([0n, 2n]), [1, 2]),
    role_id: new Tensor('int64', BigInt64Array.from([0n, 0n]), [1, 2]),
  };
  const hlTone = new Tensor('int64', BigInt64Array.from([12n, 10n]), [1, 2]);
  const lhTone = new Tensor('int64', BigInt64Array.from([10n, 11n]), [1, 2]);
  try {
    const outHl = await session.run({ ...shared, tone_stress_id: hlTone }, ['f0_st3']);
    const dataHl = Float32Array.from(outHl.f0_st3.data as Float32Array);
    outHl.f0_st3.dispose();
    const outLh = await session.run({ ...shared, tone_stress_id: lhTone }, ['f0_st3']);
    const dataLh = Float32Array.from(outLh.f0_st3.data as Float32Array);
    outLh.f0_st3.dispose();
    let maxDiff = 0;
    for (let i = 0; i < Math.min(dataHl.length, dataLh.length); i++) {
      maxDiff = Math.max(maxDiff, Math.abs(dataHl[i] - dataLh[i]));
    }
    return maxDiff > 0.05 ? { maxLangId: 7, maxToneId: 15 } : { maxLangId: 3, maxToneId: 9 };
  } catch {
    return { maxLangId: 3, maxToneId: 9 };
  } finally {
    for (const tensor of [...Object.values(shared), hlTone, lhTone]) tensor.dispose();
  }
}

async function predict(request: Request) {
  const sessionTask = browserSession('Text2Prosody-Lite');
  if (!ready) {
    ready = initialize().catch((error) => {
      ready = undefined;
      throw error;
    });
  }
  const phoneticTask = ready.then(async (py) => {
    if (!request.jaMoras?.length && !request.ipaSyllables?.length) {
      await prepareBrowserPhoneticLexicons(py, request.text, request.lang);
    }
    return py;
  });
  const [session, py] = await Promise.all([sessionTask, phoneticTask]);
  const limits = await (detectedVocabLimits ??= detectLimits(session));
  py.globals.set('request_json', JSON.stringify({ ...request, ...limits }));
  py.runPython('steps, inputs = prepare(request_json)');
  const feeds: Record<string, Tensor> = {};
  let output: Record<string, Tensor> | undefined;
  try {
    const { names, tensors } = JSON.parse(py.runPython('inputs')) as { names: string[]; tensors: Record<string, Feature> };
    for (const [key, item] of Object.entries(tensors)) {
      feeds[key] = item.kind === 'int64'
        ? new Tensor('int64', BigInt64Array.from(item.values, BigInt), item.shape)
        : new Tensor('float32', Float32Array.from(item.values), item.shape);
    }
    output = await session.run(feeds, names);
    py.globals.set('result_json', JSON.stringify(names.map(key => ({
      shape: output![key].dims, values: Array.from(output![key].data as Float32Array),
    }))));
    return JSON.parse(py.runPython('decode(steps, result_json)'));
  } finally {
    for (const tensor of Object.values(feeds)) tensor.dispose();
    if (output) {
      for (const tensor of Object.values(output)) tensor.dispose();
    }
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
