import { gunzipSync } from 'fflate';
import { browserModelBytes, browserModelCatalog } from './browser-models';
import { browserSession } from './browser-onnx';
import AreaWorker from './browser-tract-area.worker?worker';
import type { AreaRequest } from './browser-tract-area.worker';
import { runArticulationModel } from './browser-articulation-inference';
import { synthesisWorkerCall } from './browser-synthesis-worker';
import { loadBrowserPython, type BrowserPython, type BrowserPythonPackage } from './browser-python';
import bridge from './browser-ipa2tract-bridge.py?raw';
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

interface PythonRuntime extends BrowserPython {
  registerJsModule(name: string, module: object): void;
  globals: { set(name: string, value: string): void; delete(name: string): void };
  runPythonAsync(code: string): Promise<string>;
}

interface Request {
  id: number;
  operation: 'poses' | 'trajectory' | 'prepare';
  payloadJson: string;
  includePhysicalControls?: boolean;
}

// ORT Web owns a single thread pool per Worker. The area proxy has its own
// native-equivalent light pool while IPA2Tract uses the heavy pool.
const callArea = synthesisWorkerCall<AreaRequest, string>(() => new AreaWorker(), 'Tract2Area-Proxy', undefined, false, true);
function runModel(name: string, namesJson: string, inputsJson: string): Promise<string> {
  if (name === 'Tract2Area-Proxy') return callArea({ namesJson, inputsJson });
  return runArticulationModel(name, namesJson, inputsJson);
}

const engine = '/app/engine';
const m33ModelsDir = engine + '/model_bundle/models/IPA2Tract-Lite';
const packagePath = engine + '/model_bundle/packages/kf_ipa_synth';
const packageCode = packagePath + '/kf_ipa_synth';
const packageAssets = packagePath + '/assets';

let posesReady: Promise<PythonRuntime> | undefined;
function posesRuntime(firstPackage: BrowserPythonPackage = 'scipy'): Promise<PythonRuntime> {
  posesReady ??= initializePoses(firstPackage).catch((error) => {
    posesReady = undefined;
    throw error;
  });
  return posesReady;
}

async function initializePoses(firstPackage: BrowserPythonPackage): Promise<PythonRuntime> {
  const [python, canonicalM33] = await Promise.all([
    loadBrowserPython(firstPackage),
    browserModelBytes('canonical-m33-poses-narrow'),
  ]);
  const py = python as PythonRuntime;
  py.FS.mkdirTree(packageCode);
  py.FS.mkdirTree(packageAssets);
  py.FS.mkdirTree(m33ModelsDir);
  for (const [name, source] of Object.entries({
    __init__: '', baseline, m27_contract: contract, phonetics, pose_bank: poseBank, schema, tract_backend: tractBackend,
  })) {
    py.FS.writeFile(packageCode + '/' + name + '.py', source);
  }
  for (const [name, source] of Object.entries({
    m33_onnx_runtime: m33OnnxRuntime,
    onnx_inference: onnxInference,
    onnx_frontends: onnxFrontends,
    audio_io: audioIo,
    prosody_timeline: prosodyTimeline,
    onnx_guided_alignment: onnxGuidedAlignment,
    validation,
  })) {
    py.FS.writeFile(engine + '/' + name + '.py', source);
  }
  py.FS.writeFile(m33ModelsDir + '/canonical_m33_poses_narrow.json', canonicalM33);
  py.FS.writeFile(packageAssets + '/jd2_starter_fallback_poses.json', fallbackPoses);
  py.runPython(`import json
from pathlib import Path
import sys
from types import ModuleType
import numpy as np
sys.path[:0] = ["${engine}", "${packagePath}"]
if "soundfile" not in sys.modules:
    sys.modules["soundfile"] = ModuleType("soundfile")
if "model_registry_runtime" not in sys.modules:
    _stub = ModuleType("model_registry_runtime")
    _stub.LOCAL_MODEL_MANAGER = None
    _stub.PARALLEL_CHUNK_WORKERS = 1
    _stub.TT3_ROOT = Path("${engine}/model_bundle")
    _stub.ModelUnloadedError = type("ModelUnloadedError", (RuntimeError,), {})
    sys.modules["model_registry_runtime"] = _stub
from m33_onnx_runtime import M33_TO_VTL19, denormalize_m33, load_canonical_m33_poses, lookup_canonical_m33_pose_norm
from validation import TRACT19_JD2_MAX, TRACT19_JD2_MIN
_vf_m33_bank = load_canonical_m33_poses(Path("${m33ModelsDir}/canonical_m33_poses_narrow.json"))
def browser_default_poses(request):
    out = []
    for phone in json.loads(request)["phones"]:
        pose_norm = lookup_canonical_m33_pose_norm(_vf_m33_bank, str(phone["ipa"]), is_closure=bool(phone["closure"]))
        phys33 = denormalize_m33(pose_norm)
        tract19 = np.clip(phys33[M33_TO_VTL19].astype(np.float64), TRACT19_JD2_MIN, TRACT19_JD2_MAX)
        out.append([round(float(v), 6) for v in tract19])
    return json.dumps({"poses": out}, allow_nan=False)
`);
  return py;
}

async function initializeTrajectory(): Promise<PythonRuntime> {
  const python = posesRuntime('scipy');
  const catalog = await browserModelCatalog();
  const [py, references, refBankPacked, recordedPoses] = await Promise.all([
    python,
    catalog['ipa-reference-evidence'] ? browserModelBytes('ipa-reference-evidence') : undefined,
    catalog['ref-dynamic-m33-bank'] ? browserModelBytes('ref-dynamic-m33-bank') : undefined,
    catalog['ipa-recorded-poses'] ? browserModelBytes('ipa-recorded-poses') : undefined,
    browserSession('IPA2Tract-Lite'),
    callArea({ prepare: true }),
  ]);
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
    py.FS.writeFile(engine + '/' + name + '.py', source);
  }
  if (references) py.FS.writeFile(engine + '/ipa-reference-evidence.json.gz', references);
  if (refBankPacked) {
    py.FS.mkdirTree(m33ModelsDir);
    py.FS.writeFile(m33ModelsDir + '/ref_dynamic_m33_bank.json', gunzipSync(refBankPacked));
  }
  if (recordedPoses) {
    py.FS.mkdirTree(engine + '/reference_library');
    py.FS.writeFile(engine + '/reference_library/poses.json', recordedPoses);
  }
  py.registerJsModule('browser_inference', { run_model: runModel });
  py.runPython(bridge);
  return py;
}

let trajectoryReady: Promise<PythonRuntime> | undefined;
function trajectoryRuntime(): Promise<PythonRuntime> {
  trajectoryReady ??= initializeTrajectory().catch((error) => {
    trajectoryReady = undefined;
    throw error;
  });
  return trajectoryReady;
}

let queue = Promise.resolve();
const queued = new Set<number>();
const worker = self as unknown as Pick<Worker, 'onmessage' | 'postMessage'>;
worker.onmessage = ({ data }: MessageEvent<Request | { cancel: number }>) => {
  if ('cancel' in data) {
    queued.delete(data.cancel);
    return;
  }
  const work = async () => {
    try {
      if (data.operation !== 'poses' && (!('Suspending' in WebAssembly) || !('promising' in WebAssembly))) {
        throw new Error('IPA2Tract-Lite 网页协同构音需要支持 WebAssembly JSPI 的浏览器。');
      }
      const py = await (data.operation === 'poses' ? posesRuntime() : trajectoryRuntime());
      if (data.operation === 'prepare') {
        worker.postMessage({ id: data.id, result: { ready: true } });
        return;
      }
      py.globals.set('browser_payload', data.payloadJson);
      try {
        const json = data.operation === 'poses'
          ? py.runPython('browser_default_poses(browser_payload)')
          : await py.runPythonAsync(data.includePhysicalControls ? 'browser_annotation(browser_payload, True)' : 'browser_annotation(browser_payload)');
        worker.postMessage({ id: data.id, result: JSON.parse(json) });
      } finally {
        py.globals.delete('browser_payload');
      }
    } catch (error) {
      worker.postMessage({ id: data.id, error: String(error) });
    }
  };
  if (data.operation === 'prepare') void work();
  else {
    queued.add(data.id);
    queue = queue.then(() => {
      if (!queued.delete(data.id)) return;
      return work();
    });
  }
};
