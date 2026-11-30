import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Plugin } from 'vite';

type Asset = { bytes: Buffer; mime: string };
const manifestPath = 'browser-models/manifest.json';

export function browserModelPack(root: string, local: boolean): Plugin {
  const lock = JSON.parse(readFileSync(resolve(root, 'scripts/portable/inputs.lock.json'), 'utf8'));
  const files = new Map<string, Asset>();
  const catalog: Record<string, { path: string; bytes: number; sha256: string }> = {};
  const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  function add(id: string, source: string, expected: string, extension = 'onnx') {
    const bytes = readFileSync(resolve(root, source));
    if (hash(bytes) !== expected) throw new Error('网页模型与锁定版本不符：' + id);
    addBytes(id, bytes, extension);
  }
  function addBytes(id: string, bytes: Buffer, extension: string) {
    const sha256 = hash(bytes);
    const path = 'browser-models/' + id + '-' + sha256.slice(0, 16) + ('.' + extension);
    files.set(path, { bytes, mime: extension === 'json' ? 'application/json' : 'application/octet-stream' });
    catalog[id] = { path, bytes: bytes.length, sha256 };
  }
  if (local) {
    const bundle = 'engine/model_bundle/';
    const batch = '.cache/custom-models/batch2_v4/';
    const model = (id: string, file: string, canonical: string) =>
      add(id, file, lock.onnx_models[bundle + canonical].sha256);
    model('Vox2Tract-Lite', batch + 'vox2tract_align_v4_flywheel_fp16s.onnx', 'models/Vox2Tract-Lite/vox2tract_lite.onnx');
    model('Vox2Spk-Lite', batch + 'vox2spk_v2_1_web_fp16s.onnx', 'models/Vox2Spk-Lite/vox2spk_lite.onnx');
    model('IPA2Tract-Lite', batch + 'ipa2tract_lite_v4_32d_fp16s.onnx', 'models/IPA2Tract-Lite/ipa2tract_lite.onnx');
    model('Text2Prosody-Lite', batch + 'text2prosody_lite_v4_32d_fp16s.onnx', 'models/Text2Prosody-Lite/text2prosody_lite.onnx');
    model('Tract2Area-Proxy', bundle + 'models/IPA2Tract-Lite/tract2area_proxy.onnx', 'models/IPA2Tract-Lite/tract2area_proxy.onnx');
    model('DPDFNet', bundle + 'ptb/resources/neural/dpdfnet2_48khz_hr.onnx', 'ptb/resources/neural/dpdfnet2_48khz_hr.onnx');
    add('Tract2Vox-Lite', batch + 'tract2vox_large_v2_1_web_fp16s.onnx', '3c9a34c3a3da6be87472096e554552f1bf542a0e253762276a4d666f73c7cfdf');
    const canonical = batch + 'canonical_ipa_poses_narrow.json';
    add('canonical-ipa-poses-narrow', canonical, lock.model_assets[bundle + 'models/IPA2Tract-Lite/canonical_ipa_poses_narrow.json'].sha256, 'json');
    const projectPython = resolve(root, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
    const configuredPython = process.env.VOCALCUT_PYTHON || (existsSync(projectPython) ? projectPython : undefined);
    const useWindowsLauncher = process.platform === 'win32' && !configuredPython;
    const executable = configuredPython || (useWindowsLauncher ? 'py' : 'python3');
    const launcherArgs = useWindowsLauncher ? ['-3.11'] : [];
    const poses = spawnSync(executable, [...launcherArgs, '-B', '-X', 'utf8', 'scripts/prepare-browser-default-ipa-poses.py', canonical], { cwd: root, windowsHide: true });
    if (poses.error || poses.status !== 0) {
      throw new Error('网页默认 IPA 构型导出失败：' + (poses.error?.message ?? poses.stderr.toString('utf8')));
    }
    addBytes('default-ipa-poses', gzipSync(poses.stdout), 'vfpack');
    add('tract2vox-noise', '.cache/tract2vox-noise.f32', '4c19a0d1d7fb513f2ef84f6bee72112420d13d75c991c29145f32777100c5bac', 'f32');
    const lexiconRoot = bundle + 'packages/kf_ipa_synth/';
    const lexiconCompiler = 'scripts/compile-browser-lexicon.py';
    const sources = {
      mandarin: [
        [lexiconRoot + 'assets/lexicon/mandarin_beijing_ipa.json', '0213de35105d0251a4776f60461fee73b52a415620b711be1a69c1ac9343773f'],
        [lexiconRoot + 'assets/lexicon/mandarin_china_mfa.dict', '0881d4e338e26509d022992cb5b897ead24a176448f534481238cb3a7fe949f0'],
        [lexiconRoot + 'assets/lexicon/mandarin_mfa.dict', '6b71538ba4cd48d40f92561a129e4531ee256951fcf218ac1198da72ca13076e'],
      ],
      english: [
        ['public/vocal-tract/assets/cmudict.dict', '81917843c7f44ce2b094ac63873c2c7a4cf802040792c455ba3ca406891c3d22'],
      ],
    };
    const readers = [lexiconCompiler, lexiconRoot + 'kf_ipa_synth/text2ipa.py', lexiconRoot + 'kf_ipa_synth/phonetics.py'];
    const readerHashes = readers.map((file) => hash(readFileSync(resolve(root, file))));
    for (const [language, inputs] of Object.entries(sources)) {
      for (const [file, expected] of inputs) {
        if (hash(readFileSync(resolve(root, file))) !== expected) throw new Error('韵律词典版本不符：' + file);
      }
      const provenance = hash(Buffer.from([...readerHashes, ...inputs.map(([, sha]) => sha)].join('\n')));
      const compile = spawnSync(executable, [
        ...launcherArgs, '-B', '-X', 'utf8', lexiconCompiler, language, provenance,
      ], { cwd: root, maxBuffer: 40 * 1024 * 1024, windowsHide: true });
      if (compile.status !== 0 || !compile.stdout?.length) {
        const detail = compile.error?.message || compile.stderr?.toString('utf8').trim() || String(compile.status);
        throw new Error(`无法预编译网页 ${language} 词典（需要 Python 3.11+）：${detail}`);
      }
      addBytes('phonetic-lexicon-' + language, gzipSync(compile.stdout), 'vfpack');
    }
    if (existsSync(resolve(root, '.cache/asr/sensevoice-small/model.int8.onnx'))) {
      add('SenseVoice-Small', '.cache/asr/sensevoice-small/model.int8.onnx', 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51');
      add('sensevoice-tokens', '.cache/asr/sensevoice-small/tokens.txt', 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc', 'txt');
    }
    const derived = (id: string, path: string, extension: string) =>
      add(id, path, hash(readFileSync(resolve(root, path))), extension);
    derived('ipa-recorded-poses', 'engine/reference_library/poses.json', 'json');
    add('ipa-reference-evidence', '.cache/web-local-ipa-reference-evidence.json.gz', 'dec51939bdb37c83836efd42790f77a3ef9c8279e76a6ae8ee304cd57774a030', 'vfpack');
    for (const name of ['recorded', ...['JD2', 'W02', 'M01', 'JD2-2D', 'W02-2D'].map(s => 'transfer-' + s)]) {
      derived('formants-' + name, '.cache/browser-measurements/' + name + '.json', 'json');
    }
    const profile = bundle + 'speakers/jingjing-lecture.spk.json';
    add('synthesis-preview-embedding', profile, hash(readFileSync(resolve(root, profile))), 'json');
  } else {
    const directory = 'assets/web-synthesis/';
    const entries: Record<string, { extension: string; sha256: string }> =
      JSON.parse(readFileSync(resolve(root, directory + 'inputs.lock.json'), 'utf8'));
    for (const [id, item] of Object.entries(entries)) {
      add(id, directory + id + '.' + item.extension, item.sha256, item.extension);
    }
  }
  files.set(manifestPath, { bytes: Buffer.from(JSON.stringify(catalog)), mime: 'application/json' });
  return {
    name: 'browser-model-pack',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = files.get((req.url ?? '').split('?')[0].replace(/^.*?(browser-models\/)/, '$1'));
        if (!file || !['GET', 'HEAD'].includes(req.method ?? '')) return next();
        res.setHeader('Content-Type', file.mime);
        res.setHeader('Content-Length', file.bytes.length);
        res.end(req.method === 'HEAD' ? undefined : file.bytes);
      });
    },
    generateBundle() {
      for (const [fileName, { bytes }] of files) this.emitFile({ type: 'asset', fileName, source: bytes });
    },
  };
}
