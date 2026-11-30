import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Plugin } from 'vite';

const RELEASE = 'https://cdn.jsdelivr.net/pyodide/v0.29.3/full/';
const BASE_PATH = 'vocal-wasm/runtime/';
const files = {
  'pyodide-lock.json': '3256ffc76388de0e37f4b34d42ab484268d1afc675179ff97b2a5bb14f84ccac',
  'pyodide.js': '718d40f1c015dd25ec724cc8fc4e2325d6a45a92ae225121ff6953f224a16f72',
  'pyodide.mjs': '23213d27e9dacbda6f25f955fb38dabfc40ada082c04ee253047ea5dddcaa3b5',
  'pyodide.asm.js': '1263f02b5b26099b96112378156f242dd98b39a8201ba7765e5fe3d455c5ce91',
  'pyodide.asm.wasm': 'e2f4ee75b325e35eb31bfb8c613d4dd5098f5502c156a97847686875b5025480',
  'vocal-runtime.zip': 'e81c6156a36c5b3d1c7442909c7735e1fc8e1148b8cf7bff24e09cd092dee254',
  'python_stdlib.zip': '4298b6ee445cb724c3973437da47789752b9e6ff4e26619026b283ec801fc46b',
  'numpy-2.2.5-cp313-cp313-pyodide_2025_0_wasm32.whl': '6eaab6a7bb658d71ebe702911a3deab715323642462eb41b65565ca6a7cc23f1',
  'libopenblas-0.3.26.zip': 'f8f5db65c9367ed7f057d0ee853d94ddb3c007968aa8138253461dad42537fa2',
  'scipy-1.14.1-cp313-cp313-pyodide_2025_0_wasm32.whl': '96fbc718e81cf54ac7df7d8a2c24e370fa3c45086e917c3d58752207d85d21af',
  'LICENSE-CPython.txt': '78b12c3a81360b357002334f0e70ea0e92eebf7a9b358805c03c48484945f3bb',
  'LICENSE-OpenBLAS.txt': '190b5a9c8d9723fe958ad33916bd7346d96fab3c5ea90832bb02d854f620fcff',
  'LICENSE-Pyodide.txt': '1f256ecad192880510e84ad60474eab7589218784b9a50bc7ceee34c2b91f1d5',
} as const;

type Filename = keyof typeof files;
const runtimeNames: Partial<Record<Filename, string>> = {
  'python_stdlib.zip': 'python_stdlib.vfpack',
  'libopenblas-0.3.26.zip': 'libopenblas-0.3.26.vfpack',
  'numpy-2.2.5-cp313-cp313-pyodide_2025_0_wasm32.whl': 'numpy-2.2.5.vfpack',
  'scipy-1.14.1-cp313-cp313-pyodide_2025_0_wasm32.whl': 'scipy-1.14.1.vfpack',
  'vocal-runtime.zip': 'vtl-native.vfpack',
};
const outputNames = new Map((Object.keys(files) as Filename[]).map(name => [runtimeNames[name] ?? name, name]));
const licenseUrls: Partial<Record<Filename, string>> = {
  'LICENSE-CPython.txt': 'https://raw.githubusercontent.com/python/cpython/v3.13.2/LICENSE',
  'LICENSE-OpenBLAS.txt': 'https://raw.githubusercontent.com/OpenMathLib/OpenBLAS/v0.3.26/LICENSE',
  'LICENSE-Pyodide.txt': 'https://raw.githubusercontent.com/pyodide/pyodide/0.29.3/LICENSE',
};

function matches(bytes: Buffer, expected: string): boolean {
  return createHash('sha256').update(bytes).digest('hex') === expected;
}

export function browserVtlRuntime(root: string, enabled: boolean): Plugin {
  if (!enabled) {
    // Vite can emit a ?worker side asset while traversing an unreachable
    // dynamic import, before Rollup discards the unused client.
    const disabledWorker = '\0browser-runtime-disabled:worker';
    const disabledAsset = '\0browser-runtime-disabled:asset';
    return {
      name: 'browser-runtime-disabled',
      enforce: 'pre',
      resolveId(id) {
        if (/^\.\/browser-[a-z0-9-]+\.worker\?worker$/.test(id)) return disabledWorker;
        if (id === '../../engine/model_bundle/ptb/resources/neural/swift-f0-0.3.0.onnx?url' ||
            /^\.\.\/\.\.\/node_modules\/onnxruntime-web\/dist\/ort-wasm-[a-z0-9.-]+\?url$/.test(id)) return disabledAsset;
      },
      load(id) {
        if (id === disabledWorker) return 'export default class { constructor() { throw new Error("Browser worker is disabled"); } }';
        if (id === disabledAsset) return 'export default "";';
      },
    };
  }

  const cache = join(root, '.cache', 'pyodide-0.29.3');
  const archiveDir = join(root, 'packages', 'model-adapters', 'src', 'browser-vtl-assets');
  const pending = new Map<Filename, Promise<Buffer>>();

  async function readPinned(name: Filename): Promise<Buffer> {
    const expected = files[name];
    if (name === 'vocal-runtime.zip') {
      const bytes = await readFile(join(archiveDir, name));
      if (!matches(bytes, expected)) throw new Error('VTL browser runtime SHA-256 mismatch');
      return bytes;
    }
    const path = join(cache, name);
    const cached = await readFile(path).catch(() => null);
    if (cached && matches(cached, expected)) return cached;
    const url = licenseUrls[name] ?? RELEASE + name;
    const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`Pyodide resource ${name}: HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!matches(bytes, expected)) throw new Error(`Pyodide resource SHA-256 mismatch: ${name}`);
    await mkdir(cache, { recursive: true });
    await writeFile(path, bytes);
    return bytes;
  }

  function load(name: Filename): Promise<Buffer> {
    let promise = pending.get(name);
    if (!promise) {
      promise = readPinned(name).catch((error: unknown) => {
        pending.delete(name);
        throw error;
      });
      pending.set(name, promise);
    }
    return promise;
  }

  async function runtimeAsset(name: Filename): Promise<Buffer> {
    const bytes = await load(name);
    if (name !== 'pyodide-lock.json') return bytes;
    const lock = JSON.parse(bytes.toString('utf8')) as { packages: Record<string, { file_name: string }> };
    // The fragment stays in the installer's local filename, while the
    // browser requests the .vfpack URL without triggering download helpers.
    for (const id of ['libopenblas', 'numpy', 'scipy']) {
      const entry = lock.packages[id];
      const filename = entry.file_name as Filename;
      entry.file_name = runtimeNames[filename] + '#' + filename;
    }
    return Buffer.from(JSON.stringify(lock), 'utf8');
  }

  return {
    name: 'browser-vtl-runtime',
    configureServer(server) {
      const basePath = server.config.base + BASE_PATH;
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0];
        if (!path.startsWith(basePath) || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
        const assetName = path.slice(basePath.length);
        const name = outputNames.get(assetName);
        if (!name) return next();
        void runtimeAsset(name).then(bytes => {
          const type = name.endsWith('.wasm') ? 'application/wasm' :
            name.endsWith('.js') || name.endsWith('.mjs') ? 'text/javascript' :
            name.endsWith('.json') ? 'application/json' :
            name.endsWith('.txt') ? 'text/plain; charset=utf-8' :
            'application/octet-stream';
          res.setHeader('Content-Type', type);
          res.setHeader('Content-Length', bytes.length);
          res.end(req.method === 'HEAD' ? undefined : bytes);
        }).catch(next);
      });
    },
    async generateBundle() {
      await Promise.all([...outputNames].map(async ([assetName, name]) => {
        this.emitFile({ type: 'asset', fileName: BASE_PATH + assetName, source: await runtimeAsset(name) });
      }));
      const sourceBundle = join(archiveDir, 'corresponding-source.zip');
      const bytes = await readFile(sourceBundle);
      if (!matches(bytes, '536aec9abad66c1bc1b2d6c3d147fcff6669caae4832db982050e724950d5dd4')) {
        throw new Error('VTL corresponding source SHA-256 mismatch');
      }
      this.emitFile({ type: 'asset', fileName: 'vocal-wasm/corresponding-source.zip', source: bytes });
    },
  };
}
