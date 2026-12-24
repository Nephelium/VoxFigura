import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(__dirname, '..');
const ENGINE_DIR = resolve(REPO_ROOT, 'engine');

const PY_IMPORT_RE = /^(?:import\s+([A-Za-z_][A-Za-z0-9_]*)|from\s+([A-Za-z_][A-Za-z0-9_]*)\s+import\b)/gm;

function extractRawPyImports(workerSource: string): Map<string, string> {
  const map = new Map<string, string>();
  const re = /import\s+(\w+)\s+from\s+'([^']+\.py)\?raw'/g;
  for (const m of workerSource.matchAll(re)) {
    map.set(m[1], m[2]);
  }
  return map;
}

function extractMountedEngineModules(workerSource: string, anchor: string): Array<{ mod: string; varName: string }> {
  let matchedBody: string | null = null;
  for (const m of workerSource.matchAll(/Object\.entries\(\{([\s\S]*?)\}\)/g)) {
    if (m[1].includes(anchor)) {
      matchedBody = m[1];
      break;
    }
  }
  expect(matchedBody, `Object.entries block containing "${anchor}" not found`).not.toBeNull();
  const out: Array<{ mod: string; varName: string }> = [];
  for (const rawEntry of matchedBody!.split(/[,\n]/)) {
    const line = rawEntry.trim();
    if (!line) continue;
    const colon = line.indexOf(':');
    if (colon >= 0) {
      out.push({ mod: line.slice(0, colon).trim(), varName: line.slice(colon + 1).trim() });
    } else {
      out.push({ mod: line, varName: line });
    }
  }
  return out;
}

function collectTopLevelEngineDependencies(pyFilePath: string): string[] {
  const source = readFileSync(pyFilePath, 'utf8');
  const deps = new Set<string>();
  for (const m of source.matchAll(PY_IMPORT_RE)) {
    const mod = m[1] || m[2];
    if (!mod) continue;
    // Only flag imports that resolve to an actual top-level `engine/<mod>.py` file.
    if (existsSync(resolve(ENGINE_DIR, `${mod}.py`))) {
      deps.add(mod);
    }
  }
  return [...deps];
}

describe('Browser Pyodide worker engine mounts', () => {
  const cases = [
    {
      label: 'browser-ipa2tract.worker.ts (poses runtime)',
      workerPath: resolve(REPO_ROOT, 'src/data/browser-ipa2tract.worker.ts'),
      anchor: 'm33_onnx_runtime: m33OnnxRuntime,',
      stubbed: new Set(['model_registry_runtime']),
    },
    {
      label: 'browser-ipa2tract.worker.ts (trajectory runtime)',
      workerPath: resolve(REPO_ROOT, 'src/data/browser-ipa2tract.worker.ts'),
      anchor: 'keyframe_lite: keyframeLite,',
      stubbed: new Set(['model_registry_runtime', 'm27_bridge', 'm33_voice_morph']),
    },
    {
      label: 'lisao-lab/lab-planner-vtl.worker.ts',
      workerPath: resolve(REPO_ROOT, 'src/lisao-lab/lab-planner-vtl.worker.ts'),
      anchor: 'keyframe_lite: keyframeLite,',
      stubbed: new Set(['model_registry_runtime', 'm27_bridge', 'm33_voice_morph']),
    },
  ];

  for (const tc of cases) {
    it(`mounts every top-level engine/*.py dependency required by ${tc.label}`, () => {
      const workerSource = readFileSync(tc.workerPath, 'utf8');
      const rawImports = extractRawPyImports(workerSource);
      const mounted = extractMountedEngineModules(workerSource, tc.anchor);
      const mountedNames = new Set(mounted.map((item) => item.mod));
      const missing: string[] = [];

      for (const item of mounted) {
        const relPath = rawImports.get(item.varName);
        expect(relPath, `raw import missing for ${item.varName}`).toBeTruthy();
        const absPath = resolve(dirname(tc.workerPath), relPath!);
        expect(existsSync(absPath), `mounted source missing: ${absPath}`).toBe(true);
        for (const dep of collectTopLevelEngineDependencies(absPath)) {
          if (!mountedNames.has(dep) && !tc.stubbed.has(dep)) {
            missing.push(`${item.mod}.py -> ${dep}.py`);
          }
        }
      }

      expect(missing).toEqual([]);
    });
  }
});
