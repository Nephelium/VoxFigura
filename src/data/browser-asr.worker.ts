import { browserSession, Tensor } from './browser-onnx';
import { browserModelBytes } from './browser-models';
import { modelMetadata } from './browser-model-metadata';
import { loadBrowserPython } from './browser-python';
import features from '../../engine/asr_features.py?raw';

async function transcribe(samples: Float32Array, lang: string) {
  const [session, metadata, tokens, py] = await Promise.all([
    browserSession('SenseVoice-Small'),
    browserModelBytes('SenseVoice-Small').then(modelMetadata),
    browserModelBytes('sensevoice-tokens'), loadBrowserPython(),
  ]);
  py.runPython(features);
  py.FS.writeFile('/tmp/samples.f32', new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength));
  py.FS.writeFile('/tmp/tokens.txt', tokens);
  py.globals.set('metadata_json', JSON.stringify(Object.fromEntries(metadata)));
  py.runPython(`import json
meta = json.loads(metadata_json)
x = _apply_lfr(_extract_kaldi_fbank(np.fromfile('/tmp/samples.f32', dtype='<f4')),
               int(meta.get('lfr_window_size', 7)), int(meta.get('lfr_window_shift', 6)))
mean, scale = _parse_float_meta(meta, 'neg_mean'), _parse_float_meta(meta, 'inv_stddev')
if mean is not None and scale is not None:
    x = (x + mean) * scale
x.astype('<f4').tofile('/tmp/features.f32')
`);
  const dims = JSON.parse(py.runPython('json.dumps(x.shape)')) as number[];
  const bytes = py.FS.readFile('/tmp/features.f32');
  const x = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  const inputInt = (v: number) => new Tensor('int32', Int32Array.of(v), [1]);
  const feeds = {
    x: new Tensor('float32', x, [1, ...dims]),
    x_length: inputInt(dims[0]),
    language: inputInt(Number(metadata.get('lang_' + lang) ?? 0)),
    text_norm: inputInt(Number(metadata.get('with_itn') ?? 14)),
  };
  let result: Record<string, Tensor> | undefined;
  let ids: Int32Array;
  try {
    result = await session.run(feeds);
    const logits = result[session.outputNames[0]];
    const values = logits.data as Float32Array;
    const [, frames, vocab] = logits.dims;
    ids = new Int32Array(frames);
    for (let t = 0; t < frames; t++) {
      const offset = t * vocab;
      let best = 0;
      for (let k = 1; k < vocab; k++) if (values[offset + k] > values[offset + best]) best = k;
      ids[t] = best;
    }
  } finally {
    for (const tensor of Object.values(feeds)) tensor.dispose();
    if (result) {
      for (const tensor of Object.values(result)) tensor.dispose();
    }
  }
  py.FS.writeFile('/tmp/ids.i32', new Uint8Array(ids.buffer));
  const [text, detected] = JSON.parse(py.runPython(`
pairs = [line.strip().rsplit(' ', 1) for line in open('/tmp/tokens.txt', encoding='utf-8')]
table = {int(p[1]): p[0] for p in pairs if len(p) == 2}
vocab = [table.get(i, '') for i in range(max(table) + 1)]
json.dumps(_clean_sensevoice_text(vocab, np.fromfile('/tmp/ids.i32', dtype='<i4')), ensure_ascii=False)`));
  if (!text) throw new Error('未检测到清晰语音');
  return { text, lang: lang === 'auto' ? detected : lang };
}

self.onmessage = ({ data }) => {
  void transcribe(data.samples, data.lang).then(
    result => self.postMessage({ result }), error => self.postMessage({ error: String(error) }),
  );
};
