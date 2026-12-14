import type { M27Alignment, M27AlignmentLanguage } from '@vocalcut/model-adapters';
import { browserModelBytes } from './browser-models';
import { loadBrowserPhoneticPython, prepareBrowserPhoneticLexicons } from './browser-phonetic-python';
import type { BrowserPython } from './browser-python';
import decoder from '../../engine/onnx_guided_alignment.py?raw';
import mandarin from '../../engine/model_bundle/src/tt3/mandarin_unt_ipa.py?raw';

export interface TractGuide { text: string; lang: M27AlignmentLanguage; mode?: 'guided' | 'blind' }
export interface GuidedTractResult { alignment?: M27Alignment; alignmentError?: { code: string; hint: string } }
export interface JointTractLogits {
  frame: Float32Array;
  ctc: Float32Array;
  boundary: Float32Array;
  speech: Float32Array;
}

const ALIGN_VOCAB_DIR = '/app/engine/model_bundle/models/Vox2Align-Lite';
const ALIGN_VOCAB_PATH = ALIGN_VOCAB_DIR + '/vox2align_m33_vocab.json';

let ready: Promise<BrowserPython> | undefined;
function python(): Promise<BrowserPython> {
  return ready ??= Promise.all([
    loadBrowserPhoneticPython(),
    browserModelBytes('vox2align-m33-vocab'),
  ]).then(([py, vocabBytes]) => {
    py.FS.mkdirTree('/app/tt3');
    py.FS.mkdirTree(ALIGN_VOCAB_DIR);
    py.FS.writeFile('/app/tt3/mandarin_unt_ipa.py', mandarin);
    py.FS.writeFile(ALIGN_VOCAB_PATH, vocabBytes);
    py.FS.writeFile('/app/onnx_guided_alignment.py', decoder);
    py.runPython([
      'import json, sys, unicodedata',
      'from pathlib import Path',
      'from types import ModuleType, SimpleNamespace',
      'import numpy as np',
      '_M33_LOOKUP_ALIASES_RAW = {',
      '    "g": "ɡ", "gʲ": "ɡʲ", "gʷ": "ɡʷ", "gʰ": "ɡʰ", "g̚": "ɡ̚", "g̥": "ɡ̥",',
      '    "ɻ̩": "ɻ̍", "ɹ̍": "ɹ̩", "ɹ̟̍": "ɹ̩", "ɹ̠̩": "ɻ̍", "ɹ̩̠": "ɻ̍", "ɹ̠̍": "ɻ̍", "ɿ": "ɹ̩", "ʅ": "ɻ̍",',
      '    "ʈʂ": "tʂ", "ʈʂʰ": "tʂʰ", "ɖʐ": "dʐ",',
      '    "lˠ": "ɫ", "l̴": "ɫ", "ə˞": "ɚ",',
      '    "ḛ": "ḛ", "ḭ": "ḭ", "ṵ": "ṵ", "ṳ": "ṳ",',
      '    "ɯ̟̈ᵝ": "ɯ̟ᵝ", "ɯ̟̥̈ᵝ": "ɯ̟̥ᵝ",',
      '    "ɹ̠̹": "ɹ̠ꟹ", "ɹ̠̹̊": "ɹ̠̊ꟹ", "ɹ̠ʷ": "ɹ̠ꟹ", "ɹ̠̊ʷ": "ɹ̠̊ꟹ",',
      '    "ʃ̹": "ʃꟹ", "ʒ̹": "ʒꟹ", "tʃ̹": "tʃꟹ", "tʃʰ̹": "tʃꟹʰ", "tʃ̹ʰ": "tʃꟹʰ", "tʃʰꟹ": "tʃꟹʰ", "dʒ̹": "dʒꟹ",',
      '    "tʃʰ̺": "tʃ̺ʰ",',
      '    "ȶ": "tʲ", "ȶʰ": "tʲʰ", "ȡ": "dʲ", "ȵ": "ɲ",',
      '    "ȶɕ": "tɕ", "ȶɕʰ": "tɕʰ", "ȡʑ": "dʑ", "p̪f": "pf",',
      '    "ʦ": "ts", "ʦʰ": "tsʰ", "ʣ": "dz",',
      '    "ʧ": "tʃ", "ʧʰ": "tʃʰ", "ʧꟹʰ": "tʃꟹʰ", "ʤ": "dʒ",',
      '    "ʨ": "tɕ", "ʨʰ": "tɕʰ", "ʨ͈": "tɕ͈", "ʥ": "dʑ",',
      '    "ꭧ": "tʂ", "ꭧʰ": "tʂʰ", "ꭦ": "dʐ", "ᴇ": "e̞",',
      '    "m̊": "m̥", "n̊": "n̥", "l̊": "l̥", "r̊": "r̥", "ŋ̥": "ŋ̊",',
      '}',
      '_M33_LOOKUP_ALIASES = {unicodedata.normalize("NFC", k): unicodedata.normalize("NFC", v) for k, v in _M33_LOOKUP_ALIASES_RAW.items()}',
      'def _load_vox2align_m33_vocab(onnx_path=None):',
      `    raw = json.loads(Path("${ALIGN_VOCAB_PATH}").read_text(encoding="utf-8"))`,
      '    vocab = tuple(raw["vocab"])',
      '    return {"vocab": vocab, "sym_to_id": {s: i for i, s in enumerate(vocab)}, "lang_names": tuple(raw["lang_names"]), "lang_to_id": {s: i for i, s in enumerate(raw["lang_names"])}, "feat32_matrix": np.asarray(raw["feat32_matrix"], dtype=np.float32)}',
      '_m33_mod = ModuleType("m33_onnx_runtime")',
      '_m33_mod._M33_LOOKUP_ALIASES = _M33_LOOKUP_ALIASES',
      '_m33_mod.load_vox2align_m33_vocab = _load_vox2align_m33_vocab',
      'sys.modules["m33_onnx_runtime"] = _m33_mod',
      '_reg_mod = ModuleType("model_registry_runtime")',
      `_reg_mod.LOCAL_MODEL_MANAGER = SimpleNamespace(active_path=lambda name: Path("${ALIGN_VOCAB_DIR}/vox2align_lite_v2.onnx"))`,
      'sys.modules["model_registry_runtime"] = _reg_mod',
      'from onnx_guided_alignment import decode_browser_joint',
      'def _decode_tract_guide(request_json):',
      '    request = json.loads(request_json)',
      "    n = request['frames']",
      "    wave, frame, ctc, boundary, speech = [np.fromfile('/tmp/vox-guidance-' + key, dtype='<f4') for key in ('wave', 'frame', 'ctc', 'boundary', 'speech')]",
      "    return json.dumps(decode_browser_joint(wave, request['text'], request['lang'], frame.reshape(n, -1), ctc.reshape(n, -1), boundary.reshape(n, 2), speech, alignment_mode=request.get('mode')))",
    ].join('\n'));
    return py;
  }).catch((error) => { ready = undefined; throw error; });
}

export async function decodeJointTractGuide(
  samples: Float32Array, guide: TractGuide, logits: JointTractLogits, checkpoint: () => void,
): Promise<GuidedTractResult> {
  const py = await python();
  checkpoint();
  const useGuidedLexicon = guide.mode !== 'blind' && guide.lang !== 'ipa' && guide.text.trim().length > 0;
  if (useGuidedLexicon) {
    await prepareBrowserPhoneticLexicons(py, guide.text.normalize('NFKC').replaceAll('’', "'"), guide.lang);
    checkpoint();
  }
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
    try { py.globals.delete('vox_guide_request'); } catch { /* ignore */ }
    for (const path of paths) py.FS.unlink(path);
  }
}
