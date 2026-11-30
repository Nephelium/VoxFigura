import type { M27Alignment, M27AlignmentLanguage } from '@vocalcut/model-adapters';
import { loadBrowserPhoneticPython, prepareBrowserPhoneticLexicons } from './browser-phonetic-python';
import type { BrowserPython } from './browser-python';
import decoder from '../../engine/onnx_guided_alignment.py?raw';
import mandarin from '../../engine/model_bundle/src/tt3/mandarin_unt_ipa.py?raw';

export interface TractGuide { text: string; lang: M27AlignmentLanguage }
export interface GuidedTractResult { alignment?: M27Alignment; alignmentError?: { code: string; hint: string } }
export interface JointTractLogits {
  frame: Float32Array;
  ctc: Float32Array;
  boundary: Float32Array;
  speech: Float32Array;
}

let ready: Promise<BrowserPython> | undefined;
function python(): Promise<BrowserPython> {
  return ready ??= loadBrowserPhoneticPython().then((py) => {
    py.FS.mkdirTree('/app/tt3');
    py.FS.writeFile('/app/tt3/mandarin_unt_ipa.py', mandarin);
    py.FS.writeFile('/app/onnx_guided_alignment.py', decoder);
    py.runPython([
      'import json',
      'import numpy as np',
      'from onnx_guided_alignment import decode_browser_joint',
      'def _decode_tract_guide(request_json):',
      '    request = json.loads(request_json)',
      "    n = request['frames']",
      "    wave, frame, ctc, boundary, speech = [np.fromfile('/tmp/vox-guidance-' + key, dtype='<f4') for key in ('wave', 'frame', 'ctc', 'boundary', 'speech')]",
      "    return json.dumps(decode_browser_joint(wave, request['text'], request['lang'], frame.reshape(n, -1), ctc.reshape(n, -1), boundary.reshape(n, 2), speech))",
    ].join('\n'));
    return py;
  }).catch((error) => { ready = undefined; throw error; });
}

export async function decodeJointTractGuide(
  samples: Float32Array, guide: TractGuide, logits: JointTractLogits, checkpoint: () => void,
): Promise<GuidedTractResult> {
  const py = await python();
  checkpoint();
  await prepareBrowserPhoneticLexicons(py, guide.text.normalize('NFKC').replaceAll('’', "'"), guide.lang);
  checkpoint();
  const paths: string[] = [];
  try {
    for (const [key, values] of Object.entries({ wave: samples, ...logits })) {
      const path = `/tmp/vox-guidance-${key}`;
      py.FS.writeFile(path, new Uint8Array(values.buffer, values.byteOffset, values.byteLength));
      paths.push(path);
    }
    py.globals.set('vox_guide_request', JSON.stringify({ ...guide, frames: logits.speech.length }));
    return JSON.parse(py.runPython('_decode_tract_guide(vox_guide_request)')) as GuidedTractResult;
  } finally {
    for (const path of paths) py.FS.unlink(path);
  }
}
