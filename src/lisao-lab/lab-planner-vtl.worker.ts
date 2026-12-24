/**
 * Combined IPA2Tract-Lite + VTL 2.4 Batch-Contours Web Worker for the
 * `/voxfigura/lisao/` Custom-Text Multi-Dialect Lab.
 *
 * Boots ONE Pyodide runtime from `${appBase}vocal-wasm/runtime/`, loads the
 * verified VTL 2.4 native side modules (`vtl-native.vfpack`), and runs:
 *  - JSPI-capable browsers: full `IPA2Tract-Lite` + `Tract2Area-Proxy` neural
 *    coarticulation (`browser-ipa2tract-bridge.py`) via local ORT Web sessions
 *    hydrated from the shared Cache API (`voxfigura-lisao-models-v1`).
 *  - Non-JSPI browsers: graceful 3rd-order critically damped qTA baseline
 *    (`m33_qta_baseline.py` + `canonical_m33_poses_narrow.json`).
 *
 * In both modes, converts the resulting 50 Hz M33 trajectory into 25 fps JD2
 * 19-dim tract poses (`M33_TO_VTL19`), evaluates VTL 2.4 `batch-contours` in
 * `<= 64`-frame chunks inside the SAME Pyodide instance, and packs the exact
 * 23-key `PackedStageFrame[]` consumed by `website/lisao/lisao.js`.
 */

import { gunzipSync } from 'fflate';
import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import { getOrtWasmPaths } from './ort-wasm-paths';
import { TRACT_PARAM_LIMITS, type TractParamName } from '@vocalcut/core';
import { M33_TO_VTL19, M33_WIDTH, m27PaToM33Phys } from '@/data/browser-m33';
import {
  computeSha256Hex,
  LISAO_MODEL_CACHE_NAME,
  loadLabAssetBytes,
  loadLabAssetManifest,
  resolveAppAssetsBase,
  resolveAppAssetUrl,
} from './lab-assets';
import {
  packVtlBatchContoursToStageFrames,
  type PackedStageFrame,
  type VtlBatchContoursResponse,
} from './tract-frame-packer';
import type { AnnotationTrajectoryRequest } from './speech-plan';
import { labT, setActiveLabLang, type LisaoLabLang } from './lab-i18n';

import vtlBridge from '../../packages/model-adapters/src/browser-vtl-assets/bridge.py?raw';
import ipa2tractBridge from '../data/browser-ipa2tract-bridge.py?raw';
import keyframeLite from '../../engine/keyframe_lite.py?raw';
import bellOverlay from '../../engine/bell_overlay.py?raw';
import m33OnnxRuntime from '../../engine/m33_onnx_runtime.py?raw';
import m33QtaBaseline from '../../engine/m33_qta_baseline.py?raw';
import onnxInference from '../../engine/onnx_inference.py?raw';
import onnxFrontends from '../../engine/onnx_frontends.py?raw';
import audioIo from '../../engine/audio_io.py?raw';
import onnxGuidedAlignment from '../../engine/onnx_guided_alignment.py?raw';
import chunkedSynthesis from '../../engine/chunked_synthesis.py?raw';
import prosodyTimeline from '../../engine/prosody_timeline.py?raw';
import ipaArticulation from '../../engine/ipa_articulation.py?raw';
import ipaReferenceLibrary from '../../engine/ipa_reference_library.py?raw';
import ipaReferenceTrajectory from '../../engine/ipa_reference_trajectory.py?raw';
import trills from '../../engine/trills.py?raw';
import validation from '../../engine/validation.py?raw';
import visualTractRetarget from '../../engine/visual_tract_retarget.py?raw';
import baseline from '../../engine/model_bundle/packages/kf_ipa_synth/kf_ipa_synth/baseline.py?raw';
import contract from '../../engine/model_bundle/packages/kf_ipa_synth/kf_ipa_synth/m27_contract.py?raw';
import phonetics from '../../engine/model_bundle/packages/kf_ipa_synth/kf_ipa_synth/phonetics.py?raw';
import poseBank from '../../engine/model_bundle/packages/kf_ipa_synth/kf_ipa_synth/pose_bank.py?raw';
import schema from '../../engine/model_bundle/packages/kf_ipa_synth/kf_ipa_synth/schema.py?raw';
import tractBackend from '../../engine/model_bundle/packages/kf_ipa_synth/kf_ipa_synth/tract_backend.py?raw';
import fallbackPoses from '../../engine/model_bundle/packages/kf_ipa_synth/assets/jd2_starter_fallback_poses.json?raw';

const VTL_NATIVE_DIGEST = 'e81c6156a36c5b3d1c7442909c7735e1fc8e1148b8cf7bff24e09cd092dee254';
const VTL_BATCH_MAX_POSES = 64;
const DEFAULT_FPS = 25;

const ENGINE_DIR = '/app/engine';
const M33_MODELS_DIR = `${ENGINE_DIR}/model_bundle/models/IPA2Tract-Lite`;
const PACKAGE_DIR = `${ENGINE_DIR}/model_bundle/packages/kf_ipa_synth`;
const PACKAGE_CODE_DIR = `${PACKAGE_DIR}/kf_ipa_synth`;
const PACKAGE_ASSETS_DIR = `${PACKAGE_DIR}/assets`;

const TRACT19_NAMES: readonly TractParamName[] = [
  'HX', 'HY', 'JX', 'JA', 'LP', 'LD', 'VS', 'VO',
  'TCX', 'TCY', 'TTX', 'TTY', 'TBX', 'TBY', 'TRX', 'TRY',
  'TS1', 'TS2', 'TS3',
];

const VTL_ENGINE_FILES = import.meta.glob<string>([
  '../../engine/vtl_native/phonetic_core/**/*.py',
  '../../engine/dense_channel.py',
  '../../engine/audio_transitions.py',
  '../../engine/bell_overlay.py',
  '../../engine/trills.py',
  '../../engine/validation.py',
], { query: '?raw', import: 'default', eager: true });

export type PlannerMode = 'neural' | 'qta-fallback';

export type LabPlannerVtlRequest =
  | {
      readonly id: number;
      readonly op: 'init';
      readonly appBase?: string;
      readonly lang?: LisaoLabLang;
    }
  | {
      readonly id: number;
      readonly op: 'plan';
      readonly appBase?: string;
      readonly request: AnnotationTrajectoryRequest | Record<string, unknown>;
      readonly fps?: number;
      readonly lang?: LisaoLabLang;
    };

export type LabPlannerVtlResponse =
  | {
      readonly id: number;
      readonly ok: true;
      readonly op: 'init';
      readonly jspi: boolean;
      readonly mode: PlannerMode;
    }
  | {
      readonly id: number;
      readonly ok: true;
      readonly op: 'plan';
      readonly mode: PlannerMode;
      readonly nFrames50: number;
      readonly m33PhysFlat: Float32Array;
      readonly m33F0: Float32Array;
      readonly m33Voiced: Float32Array;
      readonly frames25fps: PackedStageFrame[];
    }
  | {
      readonly id: number;
      readonly ok: false;
      readonly error: string;
    };

interface PyodideRuntime {
  loadPackage(
    names: string | readonly string[],
    options?: { errorCallback?: (message: string) => void },
  ): Promise<void>;
  unpackArchive(raw: ArrayBuffer, format: 'zip', options?: { extractDir?: string }): void;
  registerJsModule(name: string, module: object): void;
  runPython(code: string): unknown;
  runPythonAsync(code: string): Promise<unknown>;
  FS: {
    mkdirTree(path: string): void;
    writeFile(path: string, content: string | Uint8Array): void;
  };
  globals: {
    set(name: string, value: string): void;
    delete(name: string): void;
  };
  _module: {
    loadDynamicLibrary(path: string, options: object): Promise<void>;
  };
}

interface WireTensor {
  readonly shape: number[];
  readonly data: number[];
}

interface AnnotationJsonResult {
  readonly rows?: number[][];
  readonly m33Phys?: number[][];
  readonly m33F0?: number[];
  readonly m33Voiced?: number[];
  readonly visualTract19?: number[][];
  readonly visualLarynxHeight?: number[];
  readonly visualManualRoot?: boolean[];
}

interface InitializedRuntime {
  readonly appBase: string;
  readonly py: PyodideRuntime;
  readonly jspi: boolean;
  readonly mode: PlannerMode;
  readonly sessions: Map<string, InferenceSession>;
}

const QTA_FALLBACK_PY = `
import json
from pathlib import Path
import numpy as np
from m33_onnx_runtime import (
    M33_MAX,
    M33_MIN,
    REST_M33_NORM,
    denormalize_m33,
    load_canonical_m33_poses,
    lookup_canonical_m33_pose_norm,
)
from m33_qta_baseline import compute_m33_qta_baseline_50hz

_lab_m33_bank = load_canonical_m33_poses(Path("${M33_MODELS_DIR}/canonical_m33_poses_narrow.json"))

def browser_qta_fallback(payload_json):
    req = json.loads(payload_json)
    sample_count = max(960, int(req.get("sample_count", 48000)))
    step_hz = max(1.0, float(req.get("step_hz", 200.0)))
    n50 = max(1, int(round(sample_count * 50.0 / 48000.0)))

    f0_in = np.asarray(req.get("f0_hz") or [165.0], dtype=np.float64).reshape(-1)
    pr_in = np.asarray(req.get("pressure_pa") or [0.0], dtype=np.float64).reshape(-1)
    t_in = (np.arange(len(f0_in), dtype=np.float64) + 0.5) / step_hz
    t_50 = (np.arange(n50, dtype=np.float64) + 0.5) / 50.0
    f0_50 = np.interp(t_50, t_in, f0_in) if len(f0_in) > 1 else np.full(n50, float(f0_in[0]), dtype=np.float64)
    t_pr = (np.arange(len(pr_in), dtype=np.float64) + 0.5) / step_hz
    pr_50 = np.interp(t_50, t_pr, pr_in) if len(pr_in) > 1 else np.full(n50, float(pr_in[0]), dtype=np.float64)

    raw_targets = np.repeat(REST_M33_NORM[None, :], n50, axis=0).astype(np.float32)
    is_closure_50 = np.zeros(n50, dtype=np.float32)
    voiced_50 = np.zeros(n50, dtype=np.float32)
    silent_50 = np.ones(n50, dtype=bool)
    scale = 50.0 / step_hz

    for span in (req.get("articulation_spans") or []):
        s50 = max(0, min(n50, int(round(float(span.get("start_frame", 0)) * scale))))
        e50 = max(0, min(n50, int(round(float(span.get("end_frame", 0)) * scale))))
        if e50 <= s50:
            continue
        phase = str(span.get("phase", "normal")).strip().lower()
        ipa = str(span.get("ipa", "")).strip()
        if phase == "silence" or ipa.lower() in ("", "sil", "sp", "pau"):
            silent_50[s50:e50] = True
            voiced_50[s50:e50] = 0.0
            continue
        is_closure = phase == "closure"
        pose_norm = lookup_canonical_m33_pose_norm(_lab_m33_bank, ipa, is_closure=is_closure)
        raw_targets[s50:e50] = pose_norm
        silent_50[s50:e50] = False
        if is_closure:
            is_closure_50[s50:e50] = 1.0
        voiced_50[s50:e50] = 1.0 if bool(span.get("voiced", True)) else 0.0

    smooth_norm = compute_m33_qta_baseline_50hz(raw_targets, is_closure_50hz=is_closure_50)
    phys = denormalize_m33(smooth_norm)

    quiet = silent_50 | (pr_50 <= 1.5)
    active = ~quiet
    phys[:, 20] = np.where(active, np.clip(pr_50, 0.0, 1600.0), 0.0).astype(np.float32)
    phys[quiet, 25] = 0.0
    phys[quiet, 30] = 0.0
    voiced_out = np.where(active & (voiced_50 > 0.5), 1.0, 0.0).astype(np.float32)
    unvoiced_active = active & (voiced_out < 0.5)
    phys[unvoiced_active, 25] = np.minimum(phys[unvoiced_active, 25], 0.15)
    phys = np.clip(phys, M33_MIN, M33_MAX).astype(np.float32)
    f0_out = np.clip(f0_50, 20.0, 3200.0).astype(np.float32)

    out_payload = {
        "m33Phys": phys.tolist(),
        "m33F0": f0_out.tolist(),
        "m33Voiced": voiced_out.tolist(),
    }
    try:
        from m33_onnx_runtime import M33_TO_VTL19
        from visual_tract_retarget import (
            downsample_visual_tract_200_to_50,
            retarget_visual_tract_200hz,
        )
        n200 = max(1, int(round(sample_count * 200.0 / 48000.0)))
        t200 = (np.arange(n200, dtype=np.float64) + 0.5) / 200.0
        base19_50 = phys[:, M33_TO_VTL19].astype(np.float64)
        base19_200 = np.empty((n200, 19), dtype=np.float64)
        for _d in range(19):
            base19_200[:, _d] = np.interp(t200, t_50, base19_50[:, _d]) if n50 > 1 else base19_50[0, _d]
        spans_200 = []
        span_scale = 200.0 / step_hz
        for sp in (req.get("articulation_spans") or []):
            s2 = max(0, min(n200, int(round(float(sp.get("start_frame", 0)) * span_scale))))
            e2 = max(0, min(n200, int(round(float(sp.get("end_frame", 0)) * span_scale))))
            if e2 > s2:
                spans_200.append({**sp, "start_frame": s2, "end_frame": e2})
        vis19_200, _vis_ok = retarget_visual_tract_200hz(base19_200, spans_200)
        if _vis_ok:
            _idx_50 = np.minimum(n200 - 1, np.arange(n50, dtype=np.int64) * 4 + 1)
            vis19_50 = downsample_visual_tract_200_to_50(vis19_200, _idx_50)
            out_payload["visualTract19"] = np.round(vis19_50.astype(np.float64), 6).tolist()
            lh_50 = phys[:, 19].astype(np.float64)
            if float(np.max(np.abs(lh_50))) > 1e-3:
                out_payload["visualLarynxHeight"] = np.round(lh_50, 6).tolist()
    except Exception:
        pass

    return json.dumps(out_payload, allow_nan=False)
`;

function supportsWebAssemblyJspi(): boolean {
  return typeof WebAssembly !== 'undefined'
    && 'Suspending' in WebAssembly
    && 'promising' in WebAssembly;
}

function configureOrtWasm(): void {
  env.wasm.numThreads = 1;
  env.wasm.proxy = false;
  env.wasm.wasmPaths = getOrtWasmPaths();
}

async function fetchVerifiedVtlNativePack(runtimeBaseUrl: string): Promise<ArrayBuffer> {
  const url = `${runtimeBaseUrl}vtl-native.vfpack`;
  const cacheUrl = `${url}?sha256=${VTL_NATIVE_DIGEST}`;
  const cacheStorage = (globalThis as unknown as { caches?: CacheStorage }).caches;

  if (cacheStorage) {
    try {
      const cache = await cacheStorage.open(LISAO_MODEL_CACHE_NAME);
      const cached = await cache.match(cacheUrl);
      if (cached) {
        const buf = await cached.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const actual = await computeSha256Hex(bytes);
        if (actual === VTL_NATIVE_DIGEST) {
          return buf;
        }
        await cache.delete(cacheUrl).catch(() => {});
      }
    } catch {
      // Cache API unavailable or opaque origin; fall through to network fetch.
    }
  }

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(labT('errVtlDownload', { status: response.status, url }));
  }
  const buf = await response.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const actual = await computeSha256Hex(bytes);
  if (actual !== VTL_NATIVE_DIGEST) {
    throw new Error(
      labT('errVtlSha', {
        expected: VTL_NATIVE_DIGEST.slice(0, 12),
        actual: actual.slice(0, 12),
      }),
    );
  }

  if (cacheStorage) {
    try {
      const cache = await cacheStorage.open(LISAO_MODEL_CACHE_NAME);
      await cache.put(
        cacheUrl,
        new Response(bytes.slice().buffer, {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        }),
      );
    } catch {
      // Ignore storage quota errors; runtime still proceeds with verified bytes.
    }
  }

  return buf;
}

async function loadPyodideScientificPackages(py: PyodideRuntime): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const errors: string[] = [];
    try {
      const packages = attempt === 0 ? ['numpy', 'scipy'] : ['numpy', 'libopenblas', 'scipy'];
      await py.loadPackage(packages, {
        errorCallback: (message) => {
          errors.push(message);
        },
      });
      py.runPython('import numpy; from scipy.signal import lfilter, resample_poly');
      return;
    } catch (error) {
      if (attempt === 1) {
        throw new Error(
          labT('errPyodideInit', { detail: errors.join(' / ') || String(error) }),
          { cause: error },
        );
      }
    }
  }
}

function createRunModelBridge(sessions: Map<string, InferenceSession>) {
  return async (name: string, namesJson: string, inputsJson: string): Promise<string> => {
    const session = sessions.get(name);
    if (!session) {
      throw new Error(labT('errOnnxSession', { name }));
    }
    const outputNames = JSON.parse(namesJson) as string[];
    const wire = JSON.parse(inputsJson) as Record<string, WireTensor>;
    const feeds: Record<string, Tensor> = {};
    for (const [key, value] of Object.entries(wire)) {
      feeds[key] = new Tensor('float32', Float32Array.from(value.data), value.shape);
    }
    let outputs: InferenceSession.OnnxValueMapType;
    try {
      outputs = await session.run(feeds, outputNames);
    } finally {
      for (const tensor of Object.values(feeds)) {
        tensor.dispose();
      }
    }
    try {
      return JSON.stringify(
        outputNames.map((key) => ({
          shape: outputs[key].dims,
          data: Array.from(outputs[key].data as Float32Array),
        })),
      );
    } finally {
      for (const tensor of Object.values(outputs)) {
        tensor.dispose();
      }
    }
  };
}

let runtimePromise: Promise<InitializedRuntime> | undefined;
let runtimeAppBase: string | undefined;

async function initializeRuntime(rawAppBase?: string): Promise<InitializedRuntime> {
  const appBase = resolveAppAssetsBase(rawAppBase);
  const runtimeBaseUrl = resolveAppAssetUrl('vocal-wasm/runtime/', appBase);
  const jspi = supportsWebAssemblyJspi();
  const mode: PlannerMode = jspi ? 'neural' : 'qta-fallback';

  const pyodideBoot = (async (): Promise<PyodideRuntime> => {
    const { loadPyodide } = (await import(/* @vite-ignore */ `${runtimeBaseUrl}pyodide.mjs`)) as {
      loadPyodide(config: { indexURL: string; stdLibURL: string }): Promise<PyodideRuntime>;
    };
    const py = await loadPyodide({
      indexURL: runtimeBaseUrl,
      stdLibURL: `${runtimeBaseUrl}python_stdlib.vfpack`,
    });
    await loadPyodideScientificPackages(py);
    return py;
  })();

  const vtlPackPromise = fetchVerifiedVtlNativePack(runtimeBaseUrl);
  const manifestPromise = loadLabAssetManifest(appBase);
  const canonicalPosesPromise = loadLabAssetBytes('canonical-m33-poses-narrow', { appBase });
  const recordedPosesPromise = manifestPromise.then((manifest) =>
    manifest['ipa-recorded-poses']
      ? loadLabAssetBytes('ipa-recorded-poses', { appBase })
      : Promise.resolve(undefined),
  );

  const sessions = new Map<string, InferenceSession>();
  const neuralPrepPromise = jspi
    ? (async () => {
        configureOrtWasm();
        const manifest = await manifestPromise;
        const [ipa2tractBytes, areaProxyBytes, refEvidenceBytes, refBankPacked] = await Promise.all([
          loadLabAssetBytes('IPA2Tract-Lite', { appBase }),
          loadLabAssetBytes('Tract2Area-Proxy', { appBase }),
          manifest['ipa-reference-evidence']
            ? loadLabAssetBytes('ipa-reference-evidence', { appBase })
            : Promise.resolve(undefined),
          manifest['ref-dynamic-m33-bank']
            ? loadLabAssetBytes('ref-dynamic-m33-bank', { appBase })
            : Promise.resolve(undefined),
        ]);
        const [ipa2tractSession, areaProxySession] = await Promise.all([
          InferenceSession.create(ipa2tractBytes, { executionProviders: ['wasm'] }),
          InferenceSession.create(areaProxyBytes, { executionProviders: ['wasm'] }),
        ]);
        sessions.set('IPA2Tract-Lite', ipa2tractSession);
        sessions.set('Tract2Area-Proxy', areaProxySession);
        return { refEvidenceBytes, refBankPacked };
      })()
    : Promise.resolve({ refEvidenceBytes: undefined, refBankPacked: undefined });

  const [py, vtlArchive, canonicalPosesBytes, recordedPosesBytes, neuralExtras] = await Promise.all([
    pyodideBoot,
    vtlPackPromise,
    canonicalPosesPromise,
    recordedPosesPromise,
    neuralPrepPromise,
  ]);

  // 1. Mount VTL 2.4 native Emscripten side modules into Pyodide FS.
  py.unpackArchive(vtlArchive, 'zip', { extractDir: '/vtl-archive' });
  py.runPython(
    'import os, shutil\n'
    + 'if os.path.exists("/vtl-native"):\n'
    + '    shutil.rmtree("/vtl-native")\n'
    + 'os.rename("/vtl-archive/vocal-native", "/vtl-native")\n',
  );
  for (const soName of ['libVocalTractLabApi.so', 'libVocalTractLabAnalysis.so', 'libgeometry_p2.so']) {
    await py._module.loadDynamicLibrary(`/vtl-native/emscripten-wasm32/${soName}`, {
      loadAsync: true,
      global: false,
      nodelete: true,
    });
  }

  // 2. Mount unified `/app/engine` + `kf_ipa_synth` Python modules and M33 sidecar banks.
  py.FS.mkdirTree(ENGINE_DIR);
  py.FS.mkdirTree(M33_MODELS_DIR);
  py.FS.mkdirTree(PACKAGE_CODE_DIR);
  py.FS.mkdirTree(PACKAGE_ASSETS_DIR);

  for (const [globPath, source] of Object.entries(VTL_ENGINE_FILES)) {
    const marker = '../../engine/';
    const idx = globPath.indexOf(marker);
    const relative = idx >= 0 ? globPath.slice(idx + marker.length) : globPath;
    const target = `${ENGINE_DIR}/${relative}`;
    const lastSlash = target.lastIndexOf('/');
    if (lastSlash > 0) py.FS.mkdirTree(target.slice(0, lastSlash));
    py.FS.writeFile(target, source);
  }
  py.FS.writeFile(`${ENGINE_DIR}/browser_vtl.py`, vtlBridge);

  for (const [name, source] of Object.entries({
    __init__: '',
    baseline,
    m27_contract: contract,
    phonetics,
    pose_bank: poseBank,
    schema,
    tract_backend: tractBackend,
  })) {
    py.FS.writeFile(`${PACKAGE_CODE_DIR}/${name}.py`, source);
  }
  py.FS.writeFile(`${PACKAGE_ASSETS_DIR}/jd2_starter_fallback_poses.json`, fallbackPoses);

  for (const [name, source] of Object.entries({
    keyframe_lite: keyframeLite,
    bell_overlay: bellOverlay,
    m33_onnx_runtime: m33OnnxRuntime,
    m33_qta_baseline: m33QtaBaseline,
    onnx_inference: onnxInference,
    onnx_frontends: onnxFrontends,
    audio_io: audioIo,
    onnx_guided_alignment: onnxGuidedAlignment,
    chunked_synthesis: chunkedSynthesis,
    prosody_timeline: prosodyTimeline,
    ipa_articulation: ipaArticulation,
    ipa_reference_library: ipaReferenceLibrary,
    ipa_reference_trajectory: ipaReferenceTrajectory,
    trills,
    validation,
    visual_tract_retarget: visualTractRetarget,
  })) {
    py.FS.writeFile(`${ENGINE_DIR}/${name}.py`, source);
  }

  py.FS.writeFile(`${M33_MODELS_DIR}/canonical_m33_poses_narrow.json`, canonicalPosesBytes);
  if (recordedPosesBytes) {
    py.FS.mkdirTree(`${ENGINE_DIR}/reference_library`);
    py.FS.writeFile(`${ENGINE_DIR}/reference_library/poses.json`, recordedPosesBytes);
  }

  if (jspi) {
    if (neuralExtras.refEvidenceBytes) {
      py.FS.writeFile(`${ENGINE_DIR}/ipa-reference-evidence.json.gz`, neuralExtras.refEvidenceBytes);
    }
    if (neuralExtras.refBankPacked) {
      py.FS.writeFile(`${M33_MODELS_DIR}/ref_dynamic_m33_bank.json`, gunzipSync(neuralExtras.refBankPacked));
    }
    py.registerJsModule('browser_inference', { run_model: createRunModelBridge(sessions) });
    py.runPython(ipa2tractBridge);
  } else {
    py.runPython(
      'from pathlib import Path\n'
      + 'import sys\n'
      + 'from types import ModuleType\n'
      + `sys.path[:0] = ["${ENGINE_DIR}", "${PACKAGE_DIR}"]\n`
      + 'if "soundfile" not in sys.modules:\n'
      + '    sys.modules["soundfile"] = ModuleType("soundfile")\n'
      + 'if "model_registry_runtime" not in sys.modules:\n'
      + '    _stub = ModuleType("model_registry_runtime")\n'
      + '    _stub.LOCAL_MODEL_MANAGER = None\n'
      + '    _stub.PARALLEL_CHUNK_WORKERS = 1\n'
      + `    _stub.TT3_ROOT = Path("${ENGINE_DIR}/model_bundle")\n`
      + '    _stub.ModelUnloadedError = type("ModelUnloadedError", (RuntimeError,), {})\n'
      + '    sys.modules["model_registry_runtime"] = _stub\n',
    );
    py.runPython(QTA_FALLBACK_PY);
  }

  // Bind VTL 2.4 `dispatch` in the exact same Pyodide runtime.
  py.runPython(
    'import sys\n'
    + `if "${ENGINE_DIR}" not in sys.path:\n`
    + `    sys.path.insert(0, "${ENGINE_DIR}")\n`
    + 'from browser_vtl import dispatch as _lab_vtl_dispatch\n',
  );

  return { appBase, py, jspi, mode, sessions };
}

function ensureRuntime(appBase?: string): Promise<InitializedRuntime> {
  const resolved = resolveAppAssetsBase(appBase);
  if (runtimePromise && runtimeAppBase === resolved) {
    return runtimePromise;
  }
  runtimeAppBase = resolved;
  runtimePromise = initializeRuntime(resolved).catch((error) => {
    runtimePromise = undefined;
    runtimeAppBase = undefined;
    throw error;
  });
  return runtimePromise;
}

function extractM33Arrays(parsed: AnnotationJsonResult): {
  readonly nFrames50: number;
  readonly m33PhysFlat: Float32Array<ArrayBuffer>;
  readonly m33F0: Float32Array<ArrayBuffer>;
  readonly m33Voiced: Float32Array<ArrayBuffer>;
} {
  let rows33: number[][] | undefined = parsed.m33Phys;
  let f0Src: Float32Array | number[] | undefined = parsed.m33F0;
  let voicedSrc: Float32Array | number[] | undefined = parsed.m33Voiced;

  if (!rows33 || rows33.length === 0) {
    if (!parsed.rows || parsed.rows.length === 0) {
      throw new Error(labT('errPlannerEmpty'));
    }
    const lifted = m27PaToM33Phys(parsed.rows);
    rows33 = lifted.m33Phys;
    f0Src = lifted.f0Hz;
    voicedSrc = lifted.voiced;
  }

  const nFrames50 = rows33.length;
  const m33PhysFlat = new Float32Array(new ArrayBuffer(nFrames50 * M33_WIDTH * 4));
  const m33F0 = new Float32Array(new ArrayBuffer(nFrames50 * 4));
  const m33Voiced = new Float32Array(new ArrayBuffer(nFrames50 * 4));

  for (let i = 0; i < nFrames50; i++) {
    const row = rows33[i];
    const base = i * M33_WIDTH;
    for (let j = 0; j < M33_WIDTH; j++) {
      const val = Number(row[j]);
      m33PhysFlat[base + j] = Number.isFinite(val) ? val : 0;
    }
    const f0 = f0Src && i < f0Src.length ? Number(f0Src[i]) : 165;
    m33F0[i] = Number.isFinite(f0) && f0 > 0 ? f0 : 165;
    const v = voicedSrc && i < voicedSrc.length ? Number(voicedSrc[i]) : (m33PhysFlat[base + 20] > 1.5 ? 1 : 0);
    m33Voiced[i] = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
  }

  return { nFrames50, m33PhysFlat, m33F0, m33Voiced };
}

function sampleTract19AtFps(
  m33PhysFlat: Float32Array,
  nFrames50: number,
  fps: number,
  visualTract19?: readonly (readonly number[])[],
  visualLarynxHeight?: readonly number[],
  visualManualRoot?: readonly boolean[],
): {
  readonly poses: number[][];
  readonly larynxHeightFrames?: number[];
  readonly manualRootFrames?: boolean[];
} {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : DEFAULT_FPS;
  const indices: number[] = [];
  if (Math.abs(safeFps - 25) < 1e-6) {
    for (let k = 0; k < nFrames50; k += 2) {
      indices.push(k);
    }
  } else {
    const totalSec = nFrames50 / 50;
    const outCount = Math.max(1, Math.ceil(totalSec * safeFps));
    for (let i = 0; i < outCount; i++) {
      indices.push(Math.min(nFrames50 - 1, Math.round((i / safeFps) * 50)));
    }
  }
  if (indices.length === 0) indices.push(0);

  const hasVisual = Array.isArray(visualTract19) && visualTract19.length === nFrames50;
  const hasLh = Array.isArray(visualLarynxHeight) && visualLarynxHeight.length === nFrames50;
  const hasMr = Array.isArray(visualManualRoot) && visualManualRoot.length === nFrames50;

  const poses: number[][] = new Array(indices.length);
  const larynxHeightFrames: number[] | undefined = hasLh ? new Array(indices.length) : undefined;
  const manualRootFrames: boolean[] | undefined = hasMr ? new Array(indices.length) : undefined;
  for (let i = 0; i < indices.length; i++) {
    const k = indices[i];
    const base = k * M33_WIDTH;
    const pose = new Array<number>(19);
    const visRow = hasVisual ? visualTract19![k] : undefined;
    for (let d = 0; d < 19; d++) {
      const raw = visRow && visRow.length === 19 ? Number(visRow[d]) : m33PhysFlat[base + M33_TO_VTL19[d]];
      const [lo, hi] = TRACT_PARAM_LIMITS[TRACT19_NAMES[d]];
      const bounded = !Number.isFinite(raw) ? lo : raw < lo ? lo : raw > hi ? hi : raw;
      pose[d] = Math.round(bounded * 1e6) / 1e6;
    }
    poses[i] = pose;
    if (larynxHeightFrames) {
      const lh = Number(visualLarynxHeight![k]);
      larynxHeightFrames[i] = Number.isFinite(lh) ? Math.max(-1, Math.min(1, lh)) : 0;
    }
    if (manualRootFrames) {
      manualRootFrames[i] = Boolean(visualManualRoot![k]);
    }
  }
  return { poses, larynxHeightFrames, manualRootFrames };
}

function packStageFramesViaVtl(
  py: PyodideRuntime,
  tract19Frames: readonly (readonly number[])[],
  fps: number,
  larynxHeightFrames?: readonly number[],
  manualRootFrames?: readonly boolean[],
): PackedStageFrame[] {
  const allFrames: PackedStageFrame[] = [];
  for (let offset = 0; offset < tract19Frames.length; offset += VTL_BATCH_MAX_POSES) {
    const chunk = tract19Frames.slice(offset, offset + VTL_BATCH_MAX_POSES);
    const reqBody: Record<string, unknown> = {
      speaker: 'JD2',
      poses: chunk,
      with_resonances: false,
    };
    if (larynxHeightFrames) {
      reqBody.larynx_height_frames = larynxHeightFrames.slice(offset, offset + VTL_BATCH_MAX_POSES);
    }
    if (manualRootFrames) {
      reqBody.manual_root_frames = manualRootFrames.slice(offset, offset + VTL_BATCH_MAX_POSES);
    }
    py.globals.set('_lab_vtl_body', JSON.stringify(reqBody));
    let rawJson: string;
    try {
      rawJson = String(py.runPython('_lab_vtl_dispatch("batch-contours", _lab_vtl_body)'));
    } finally {
      py.globals.delete('_lab_vtl_body');
    }
    const parsed = JSON.parse(rawJson) as VtlBatchContoursResponse & {
      readonly error?: { readonly hint?: string; readonly code?: string };
    };
    if (parsed.ok === false || !Array.isArray(parsed.items)) {
      const hint = parsed.error?.hint ?? parsed.error?.code ?? 'unknown';
      throw new Error(labT('errVtlContours', { hint }));
    }
    const packed = packVtlBatchContoursToStageFrames(parsed, chunk, fps, offset / fps);
    for (const frame of packed) {
      allFrames.push(frame);
    }
  }
  return allFrames;
}

async function handlePlan(
  runtime: InitializedRuntime,
  request: AnnotationTrajectoryRequest | Record<string, unknown>,
  fps: number,
): Promise<{
  readonly mode: PlannerMode;
  readonly nFrames50: number;
  readonly m33PhysFlat: Float32Array<ArrayBuffer>;
  readonly m33F0: Float32Array<ArrayBuffer>;
  readonly m33Voiced: Float32Array<ArrayBuffer>;
  readonly frames25fps: PackedStageFrame[];
}> {
  const payloadJson = JSON.stringify(request);
  runtime.py.globals.set('_lab_plan_payload', payloadJson);
  let annotationJson: string;
  try {
    if (runtime.jspi) {
      annotationJson = String(await runtime.py.runPythonAsync('browser_annotation(_lab_plan_payload)'));
    } else {
      annotationJson = String(runtime.py.runPython('browser_qta_fallback(_lab_plan_payload)'));
    }
  } finally {
    runtime.py.globals.delete('_lab_plan_payload');
  }

  const parsed = JSON.parse(annotationJson) as AnnotationJsonResult;
  const { nFrames50, m33PhysFlat, m33F0, m33Voiced } = extractM33Arrays(parsed);
  const sampled = sampleTract19AtFps(
    m33PhysFlat,
    nFrames50,
    fps,
    parsed.visualTract19,
    parsed.visualLarynxHeight,
    parsed.visualManualRoot,
  );
  const frames25fps = packStageFramesViaVtl(
    runtime.py,
    sampled.poses,
    fps,
    sampled.larynxHeightFrames,
    sampled.manualRootFrames,
  );

  return {
    mode: runtime.mode,
    nFrames50,
    m33PhysFlat,
    m33F0,
    m33Voiced,
    frames25fps,
  };
}

let queue = Promise.resolve();
const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<LabPlannerVtlRequest>) => void) | null;
  postMessage(message: LabPlannerVtlResponse, transfer?: Transferable[]): void;
};

workerScope.onmessage = ({ data }: MessageEvent<LabPlannerVtlRequest>) => {
  queue = queue.then(async () => {
    try {
      if (data.lang) setActiveLabLang(data.lang);
      const runtime = await ensureRuntime(data.appBase);
      if (data.op === 'init') {
        workerScope.postMessage({
          id: data.id,
          ok: true,
          op: 'init',
          jspi: runtime.jspi,
          mode: runtime.mode,
        });
        return;
      }

      const fps = data.fps ?? DEFAULT_FPS;
      if (!Number.isFinite(fps) || fps <= 0) {
        throw new RangeError(`fps (${fps}) 须为正有限帧率`);
      }
      const planned = await handlePlan(runtime, data.request, fps);
      workerScope.postMessage(
        {
          id: data.id,
          ok: true,
          op: 'plan',
          mode: planned.mode,
          nFrames50: planned.nFrames50,
          m33PhysFlat: planned.m33PhysFlat,
          m33F0: planned.m33F0,
          m33Voiced: planned.m33Voiced,
          frames25fps: planned.frames25fps,
        },
        [planned.m33PhysFlat.buffer, planned.m33F0.buffer, planned.m33Voiced.buffer],
      );
    } catch (error) {
      workerScope.postMessage({
        id: data.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
};
