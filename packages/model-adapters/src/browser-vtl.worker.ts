import bridge from './browser-vtl-assets/bridge.py?raw';

type VtlMethod = 'meta' | 'pose' | 'pose-batch' | 'batch-contours' | 'synthesize' | 'live-pull';
export interface BrowserVtlRequest {
  id: number;
  method: VtlMethod;
  body: object;
}

export interface BrowserVtlResponse {
  id: number;
  value?: Record<string, unknown>;
  failed?: string;
  fatal?: boolean;
}

type Pyodide = {
  loadPackage(names: readonly string[]): Promise<void>;
  unpackArchive(raw: ArrayBuffer, format: 'zip', options?: { extractDir?: string }): void;
  runPython(source: string): unknown;
  FS: { mkdirTree(path: string): void; writeFile(path: string, content: string): void };
  globals: { set(name: string, value: string): void; delete(name: string): void };
  _module: { loadDynamicLibrary(path: string, options: object): Promise<void> };
};

const worker = self as unknown as {
  location: Location;
  postMessage(response: BrowserVtlResponse): void;
  onmessage: (event: MessageEvent<BrowserVtlRequest>) => void;
};
const files = import.meta.glob<string>([
  '../../../engine/vtl_native/phonetic_core/**/*.py',
  '../../../engine/dense_channel.py',
  '../../../engine/audio_transitions.py',
  '../../../engine/keyframe_lite.py',
  '../../../engine/ipa_articulation.py',
  '../../../engine/ipa_reference_trajectory.py',
  '../../../engine/ipa_reference_library.py',
  '../../../engine/trills.py',
  '../../../engine/validation.py',
], { query: '?raw', import: 'default', eager: true });
const nativeDigest = 'e81c6156a36c5b3d1c7442909c7735e1fc8e1148b8cf7bff24e09cd092dee254';
let ready: Promise<Pyodide> | undefined;

async function initialize(): Promise<Pyodide> {
  const runtime = new URL(import.meta.env.BASE_URL + 'vocal-wasm/runtime/', worker.location.origin);
  const moduleUrl = new URL('pyodide.mjs', runtime).href;
  const { loadPyodide } = await import(/* @vite-ignore */ moduleUrl) as {
    loadPyodide(config: { indexURL: string; stdLibURL: string }): Promise<Pyodide>;
  };
  const python = await loadPyodide({ indexURL: runtime.href, stdLibURL: new URL('python_stdlib.vfpack', runtime).href });
  await python.loadPackage(['numpy', 'scipy']);

  const response = await fetch(new URL('vtl-native.vfpack', runtime));
  if (!response.ok) throw new Error(`VTL 浏览器运行包下载失败（HTTP ${response.status}）`);
  const archive = await response.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', archive);
  const actual = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  if (actual !== nativeDigest) throw new Error('VTL 浏览器运行包校验失败');
  python.unpackArchive(archive, 'zip', { extractDir: '/vtl-archive' });
  python.runPython('import os\nos.rename("/vtl-archive/vocal-native", "/vtl-native")');
  for (const name of ['libVocalTractLabApi.so', 'libVocalTractLabAnalysis.so', 'libgeometry_p2.so']) {
    await python._module.loadDynamicLibrary('/vtl-native/emscripten-wasm32/' + name, {
      loadAsync: true,
      global: false,
      nodelete: true,
    });
  }
  for (const [name, source] of Object.entries(files)) {
    const relative = name.slice('../../../engine/'.length);
    const path = '/vox-vtl/' + relative;
    python.FS.mkdirTree(path.slice(0, path.lastIndexOf('/')));
    python.FS.writeFile(path, source);
  }
  python.FS.writeFile('/vox-vtl/browser_vtl.py', bridge);
  python.runPython('import sys\nsys.path.insert(0, "/vox-vtl")\nfrom browser_vtl import dispatch');
  return python;
}

worker.onmessage = async ({ data: { id, method, body } }) => {
  let initialized = false;
  try {
    const python = await (ready ??= initialize());
    initialized = true;
    python.globals.set('_vtl_method', method);
    python.globals.set('_vtl_body', JSON.stringify(body));
    try {
      const value = JSON.parse(String(python.runPython('dispatch(_vtl_method, _vtl_body)'))) as Record<string, unknown>;
      worker.postMessage({ id, value });
    } finally {
      python.globals.delete('_vtl_method');
      python.globals.delete('_vtl_body');
    }
  } catch (error) {
    worker.postMessage({ id, failed: error instanceof Error ? error.message : String(error), fatal: !initialized });
  }
};
