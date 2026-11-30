import { gunzipSync } from 'fflate';
import { loadBrowserPython, type BrowserPython } from './browser-python';
import { browserModelBytes } from './browser-models';
import lexiconBridge from './browser-phonetic-lexicon.py?raw';
import timeline from '../../engine/prosody_timeline.py?raw';
import phonetics from '../../engine/model_bundle/packages/kf_ipa_synth/kf_ipa_synth/phonetics.py?raw';
import text2ipa from '../../engine/model_bundle/packages/kf_ipa_synth/kf_ipa_synth/text2ipa.py?raw';

type Language = 'mandarin' | 'english';
const lexicons = new WeakMap<BrowserPython, Map<Language, Promise<void>>>();

export async function loadBrowserPhoneticPython(): Promise<BrowserPython> {
  const py = await loadBrowserPython();
  const root = '/app/engine/model_bundle/packages/kf_ipa_synth';
  py.FS.mkdirTree(root + '/kf_ipa_synth');
  py.FS.writeFile(root + '/kf_ipa_synth/__init__.py', '');
  py.FS.writeFile(root + '/kf_ipa_synth/phonetics.py', phonetics);
  py.FS.writeFile(root + '/kf_ipa_synth/text2ipa.py', text2ipa);
  py.FS.writeFile('/app/prosody_timeline.py', timeline);
  py.runPython("import sys\nsys.path[:0] = ['/app', '/app/engine/model_bundle/packages/kf_ipa_synth']");
  py.runPython(lexiconBridge);
  lexicons.set(py, new Map());
  return py;
}

export async function prepareBrowserPhoneticLexicons(py: BrowserPython, text: string, lang: string): Promise<void> {
  py.globals.set('browser_lexicon_request', JSON.stringify({ text, lang }));
  const required = JSON.parse(py.runPython('browser_lexicon_requirements(browser_lexicon_request)')) as Language[];
  const pending = lexicons.get(py)!;
  await Promise.all(required.map((kind) => {
    const previous = pending.get(kind);
    if (previous) return previous;
    const request = browserModelBytes(`phonetic-lexicon-${kind}`).then((compressed) => {
      const path = `/tmp/vox-lexicon-${kind}.bin`;
      py.FS.writeFile(path, gunzipSync(compressed));
      try {
        py.globals.set('browser_lexicon_kind', kind);
        py.globals.set('browser_lexicon_path', path);
        py.runPython('load_browser_lexicon(browser_lexicon_kind, browser_lexicon_path)');
      } finally { py.FS.unlink(path); }
    }).catch((error) => { pending.delete(kind); throw error; });
    pending.set(kind, request);
    return request;
  }));
}
