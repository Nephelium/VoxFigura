import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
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
    const models = bundle + 'models/';
    add('IPA2Tract-Lite', models + 'IPA2Tract-Lite/ipa2tract_lite.onnx', lock.onnx_models[models + 'IPA2Tract-Lite/ipa2tract_lite.onnx'].sha256);
    add('Text2Prosody-Lite', models + 'Text2Prosody-Lite/text2prosody_lite.onnx', lock.onnx_models[models + 'Text2Prosody-Lite/text2prosody_lite.onnx'].sha256);
    add('Tract2Area-Proxy', models + 'IPA2Tract-Lite/tract2area_proxy.onnx', lock.onnx_models[models + 'IPA2Tract-Lite/tract2area_proxy.onnx'].sha256);
    add('Tract2Vox-Lite', models + 'Tract2Vox-Lite/tract2vox_lite.onnx', lock.onnx_models[models + 'Tract2Vox-Lite/tract2vox_lite.onnx'].sha256);
    add('Vox2Spk-Lite', models + 'Vox2Spk-Lite/vox2spk_lite.onnx', lock.onnx_models[models + 'Vox2Spk-Lite/vox2spk_lite.onnx'].sha256);
    add('Vox2Tract-Lite', models + 'Vox2Tract-Lite/vox2tract_lite.onnx', lock.onnx_models[models + 'Vox2Tract-Lite/vox2tract_lite.onnx'].sha256);
    add('Vox2Align-Lite', models + 'Vox2Align-Lite/vox2align_lite_v2.onnx', lock.onnx_models[models + 'Vox2Align-Lite/vox2align_lite_v2.onnx'].sha256);
    add('DPDFNet', bundle + 'ptb/resources/neural/dpdfnet2_48khz_hr.onnx', lock.onnx_models[bundle + 'ptb/resources/neural/dpdfnet2_48khz_hr.onnx'].sha256);
    const canonical = models + 'IPA2Tract-Lite/canonical_m33_poses_narrow.json';
    add('canonical-m33-poses-narrow', canonical, lock.model_assets[canonical].sha256, 'json');
    const refBankPath = models + 'IPA2Tract-Lite/ref_dynamic_m33_bank.json';
    const refBankRaw = readFileSync(resolve(root, refBankPath));
    if (hash(refBankRaw) !== lock.model_assets[refBankPath].sha256) {
      throw new Error('网页模型资源与锁定版本不符：ref-dynamic-m33-bank');
    }
    addBytes('ref-dynamic-m33-bank', gzipSync(refBankRaw), 'vfpack');
    const alignVocab = models + 'Vox2Align-Lite/vox2align_m33_vocab.json';
    add('vox2align-m33-vocab', alignVocab, lock.model_assets[alignVocab].sha256, 'json');
    const nsfParams = models + 'Tract2Vox-Lite/tract2vox_m33_24k_nsf_params.json';
    add('tract2vox-m33-nsf-params', nsfParams, lock.model_assets[nsfParams].sha256, 'json');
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
    const cachedEvidence = '.cache/web-local-ipa-reference-evidence.json.gz';
    const evidencePath = existsSync(resolve(root, cachedEvidence))
      ? cachedEvidence
      : 'assets/web-synthesis/ipa-reference-evidence.vfpack';
    derived('ipa-reference-evidence', evidencePath, 'vfpack');
    for (const name of ['recorded', ...['JD2', 'W02', 'M01', 'JD2-2D', 'W02-2D'].map(s => 'transfer-' + s)]) {
      const cachedMeas = '.cache/browser-measurements/' + name + '.json';
      const measPath = existsSync(resolve(root, cachedMeas))
        ? cachedMeas
        : `assets/web-synthesis/formants-${name}.json`;
      derived('formants-' + name, measPath, 'json');
    }
    const profile = existsSync(resolve(root, bundle + 'speakers/default-male.spk.json'))
      ? bundle + 'speakers/default-male.spk.json'
      : bundle + 'speakers/jingjing-lecture.spk.json';
    add('synthesis-preview-embedding', profile, hash(readFileSync(resolve(root, profile))), 'json');
    const femaleProfile = bundle + 'speakers/default-female.spk.json';
    if (existsSync(resolve(root, femaleProfile))) {
      add('synthesis-female-embedding', femaleProfile, hash(readFileSync(resolve(root, femaleProfile))), 'json');
    }
  } else {
    const directory = 'assets/web-synthesis/';
    const entries: Record<string, { extension: string; sha256: string }> =
      JSON.parse(readFileSync(resolve(root, directory + 'inputs.lock.json'), 'utf8'));
    for (const [id, item] of Object.entries(entries)) {
      add(id, directory + id + '.' + item.extension, item.sha256, item.extension);
    }
  }
  const ipaRefDir = resolve(root, 'assets/web-ipa-references');
  if (existsSync(ipaRefDir)) {
    const walkIpaRefs = (dir: string, prefix: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) walkIpaRefs(full, rel);
        else {
          const ext = extname(entry.name).toLowerCase();
          const mime = ext === '.mp3' ? 'audio/mpeg' : ext === '.json' ? 'application/json; charset=utf-8' : 'application/octet-stream';
          files.set('ipa-references/' + rel, { bytes: readFileSync(full), mime });
        }
      }
    };
    walkIpaRefs(ipaRefDir, '');
  }
  files.set(manifestPath, { bytes: Buffer.from(JSON.stringify(catalog)), mime: 'application/json' });
  return {
    name: 'browser-model-pack',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = files.get((req.url ?? '').split('?')[0].replace(/^.*?((?:browser-models|ipa-references)\/)/, '$1'));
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
