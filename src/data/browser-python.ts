export type BrowserPythonPackage = 'numpy' | 'scipy';

export interface BrowserPython {
  FS: {
    mkdirTree(path: string): void;
    writeFile(path: string, content: string | Uint8Array): void;
    readFile(path: string): Uint8Array<ArrayBuffer>;
    unlink(path: string): void;
  };
  loadPackage(name: string | string[], options?: { errorCallback: (message: string) => void }): Promise<void>;
  globals: { set(name: string, value: string): void };
  runPython(code: string): string;
}

export async function loadBrowserPythonPackage(py: BrowserPython, name: BrowserPythonPackage): Promise<void> {
  const check = name === 'scipy' ? 'from scipy.signal import resample_poly' : 'import numpy';
  for (let attempt = 0; attempt < 2; attempt++) {
    const errors: string[] = [];
    try {
      const packages = attempt > 0 && name === 'scipy' ? ['numpy', 'libopenblas', 'scipy'] : name;
      await py.loadPackage(packages, { errorCallback: message => errors.push(message) });
      // Pyodide can resolve loadPackage after reporting a failed download.
      py.runPython(check);
      return;
    } catch (error) {
      if (attempt === 1) {
        throw new Error(`网页 Python 科学运行库 ${name} 初始化失败 · ${errors.join(' / ') || String(error)}`, { cause: error });
      }
    }
  }
}

export async function loadBrowserPython(firstPackage: BrowserPythonPackage = 'numpy'): Promise<BrowserPython> {
  const base = new URL(import.meta.env.BASE_URL, self.location.origin);
  const runtime = new URL('vocal-wasm/runtime/', base).href;
  const { loadPyodide } = await import(/* @vite-ignore */ runtime + 'pyodide.mjs');
  const py: BrowserPython = await loadPyodide({ indexURL: runtime, stdLibURL: runtime + 'python_stdlib.vfpack' });
  await loadBrowserPythonPackage(py, firstPackage);
  return py;
}
