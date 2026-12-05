import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = process.argv[2] ? resolve(process.argv[2]) : join(root, 'dist-public');
const lock = JSON.parse(await readFile(join(root, 'scripts/portable/inputs.lock.json'), 'utf8'));

async function findModels(directory) {
  const paths = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) paths.push(...await findModels(path));
    else if (/\.onnx(?:_data)?$/i.test(entry.name)) paths.push(path);
  }
  return paths;
}

const catalog = JSON.parse(await readFile(join(output, 'browser-models/manifest.json'), 'utf8'));
const local = process.argv[3] === 'web-local';
if (!local) {
  const approved = {
    'IPA2Tract-Lite': 'onnx', 'Text2Prosody-Lite': 'onnx',
    'Tract2Area-Proxy': 'onnx', 'Tract2Vox-Lite': 'onnx',
    'Vox2Spk-Lite': 'onnx', 'Vox2Tract-Lite': 'onnx',
    'Vox2Align-Lite': 'onnx', 'DPDFNet': 'onnx',
    'canonical-m33-poses-narrow': 'json', 'ref-dynamic-m33-bank': 'vfpack',
    'vox2align-m33-vocab': 'json', 'tract2vox-m33-nsf-params': 'json',
    'default-ipa-poses': 'vfpack',
    'phonetic-lexicon-mandarin': 'vfpack', 'phonetic-lexicon-english': 'vfpack',
    'synthesis-preview-embedding': 'f32',
    'synthesis-female-embedding': 'f32', 'ipa-recorded-poses': 'json',
    'ipa-reference-evidence': 'vfpack', 'formants-recorded': 'json',
    'formants-transfer-JD2': 'json', 'formants-transfer-W02': 'json',
    'formants-transfer-M01': 'json', 'formants-transfer-JD2-2D': 'json',
    'formants-transfer-W02-2D': 'json',
  };
  const publicLock = JSON.parse(await readFile(join(root, 'assets/web-synthesis/inputs.lock.json'), 'utf8'));
  if (Object.keys(catalog).length !== Object.keys(approved).length) throw new Error('Unexpected public model catalog size');
  for (const [id, extension] of Object.entries(approved)) {
    const entry = catalog[id];
    if (!entry || !publicLock[id] || entry.sha256 !== publicLock[id].sha256 || entry.bytes !== publicLock[id].bytes ||
        entry.path !== `browser-models/${id}-${entry.sha256.slice(0, 16)}.${extension}`) {
      throw new Error('Unexpected public synthesis asset: ' + id);
    }
  }
  if (catalog['synthesis-preview-embedding'].bytes !== 512 * 4 ||
      catalog['synthesis-female-embedding'].bytes !== 512 * 4) {
    throw new Error('Public speaker assets must contain exactly 512 float32 values');
  }
}
const catalogModels = new Set();
const expectedFiles = new Set(['manifest.json']);
for (const [id, item] of Object.entries(catalog)) {
  if (!/^browser-models\/[\w.-]+$/.test(item.path)) throw new Error('Invalid model path: ' + id);
  const path = join(output, item.path);
  expectedFiles.add(item.path.slice('browser-models/'.length));
  const data = await readFile(path);
  if (data.length !== item.bytes || createHash('sha256').update(data).digest('hex') !== item.sha256)
    throw new Error('Invalid model bytes: ' + id);
  if (path.endsWith('.onnx')) catalogModels.add(path);
}
if (!local) {
  for (const entry of await readdir(join(output, 'browser-models'))) {
    if (!expectedFiles.has(entry)) throw new Error('Unlisted asset in public browser model directory: ' + entry);
  }
}
if (local) {
  for (const id of ['DPDFNet', 'IPA2Tract-Lite', 'Text2Prosody-Lite', 'Tract2Area-Proxy', 'Tract2Vox-Lite', 'Vox2Spk-Lite', 'Vox2Tract-Lite', 'Vox2Align-Lite']) {
    if (!catalog[id]?.path.endsWith('.onnx')) throw new Error('Missing local model: ' + id);
  }
  for (const [id, ext] of [
    ['canonical-m33-poses-narrow', '.json'],
    ['ref-dynamic-m33-bank', '.vfpack'],
    ['vox2align-m33-vocab', '.json'],
    ['tract2vox-m33-nsf-params', '.json'],
    ['default-ipa-poses', '.vfpack'],
  ]) {
    if (!catalog[id]?.path.endsWith(ext)) throw new Error('Missing local M33 sidecar: ' + id);
  }
}
if (local) {
  for (const lang of ['mandarin', 'english']) {
    const id = 'phonetic-lexicon-' + lang;
    if (!catalog[id]?.path.endsWith('.vfpack')) throw new Error('Missing local phonetic lexicon: ' + id);
  }
}
const models = (await findModels(output)).filter(path => !catalogModels.has(path));
if (models.length !== 1) {
  throw new Error(`Expected exactly one SwiftF0 ONNX file in the static site, found ${models.length}`);
}
const source = 'engine/model_bundle/ptb/resources/neural/swift-f0-0.3.0.onnx';
const expected = lock.onnx_models[source];
const bytes = await readFile(models[0]);
if (bytes.length !== expected.bytes || createHash('sha256').update(bytes).digest('hex') !== expected.sha256) {
  throw new Error('Static SwiftF0 model differs from the Windows input lock');
}
console.log(`Verified static SwiftF0 against the Windows lock (${bytes.length} bytes).`);
