import { browserModelBytes, browserModelCatalog } from './browser-models';
import { browserSession } from './browser-onnx';
import AreaWorker from './browser-tract-area.worker?worker';
import type { AreaRequest } from './browser-tract-area.worker';
import { runArticulationModel } from './browser-articulation-inference';
import { synthesisWorkerCall } from './browser-synthesis-worker';
import { loadBrowserPython, loadBrowserPythonPackage, type BrowserPython, type BrowserPythonPackage } from './browser-python';
import bridge from './browser-ipa2tract-bridge.py?raw';
import keyframeLite from '../../engine/keyframe_lite.py?raw';
import m33OnnxRuntime from '../../engine/m33_onnx_runtime.py?raw';
import m33QtaBaseline from '../../engine/m33_qta_baseline.py?raw';
import onnxInference from '../../engine/onnx_inference.py?raw';
import onnxFrontends from '../../engine/onnx_frontends.py?raw';
import onnxGuidedAlignment from '../../engine/onnx_guided_alignment.py?raw';
import chunkedSynthesis from '../../engine/chunked_synthesis.py?raw';
import prosodyTimeline from '../../engine/prosody_timeline.py?raw';
import ipaArticulation from '../../engine/ipa_articulation.py?raw';
import ipaReferenceLibrary from '../../engine/ipa_reference_library.py?raw';
import ipaReferenceTrajectory from '../../engine/ipa_reference_trajectory.py?raw';
import trills from '../../engine/trills.py?raw';
import validation from '../../engine/validation.py?raw';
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
const callArea = synthesisWorkerCall<AreaRequest, string>(() => new AreaWorker(), 'Tract2Area-Proxy');
function runModel(name: string, namesJson: string, inputsJson: string): Promise<string> {
  if (name === 'Tract2Area-Proxy') return callArea({ namesJson, inputsJson });
  return runArticulationModel(name, namesJson, inputsJson);
}

const engine = '/app/engine';
const packagePath = engine + '/model_bundle/packages/kf_ipa_synth';
const packageCode = packagePath + '/kf_ipa_synth';
const packageAssets = packagePath + '/assets';

let posesReady: Promise<PythonRuntime> | undefined;
function posesRuntime(firstPackage: BrowserPythonPackage = 'numpy'): Promise<PythonRuntime> {
  posesReady ??= initializePoses(firstPackage).catch((error) => {
    posesReady = undefined;
    throw error;
  });
  return posesReady;
}

async function initializePoses(firstPackage: BrowserPythonPackage): Promise<PythonRuntime> {
  const [python, canonical] = await Promise.all([
    loadBrowserPython(firstPackage),
    browserModelBytes('canonical-ipa-poses-narrow'),
  ]);
  const py = python as PythonRuntime;
  py.FS.mkdirTree(packageCode);
  py.FS.mkdirTree(packageAssets);
  for (const [name, source] of Object.entries({
    __init__: '', baseline, m27_contract: contract, phonetics, pose_bank: poseBank, schema, tract_backend: tractBackend,
  })) {
    py.FS.writeFile(packageCode + '/' + name + '.py', source);
  }
  py.FS.writeFile(packageAssets + '/canonical_ipa_poses_narrow.json', canonical);
  py.FS.writeFile(packageAssets + '/jd2_starter_fallback_poses.json', fallbackPoses);
  py.runPython(`import json
from pathlib import Path
import sys
sys.path.insert(0, "${packagePath}")
from kf_ipa_synth.pose_bank import PoseBank
_vf_pose_bank = PoseBank(
    canonical_json=Path("${packageAssets}/canonical_ipa_poses_narrow.json"),
    fallback_json=Path("${packageAssets}/jd2_starter_fallback_poses.json"),
)
def browser_default_poses(request):
    return json.dumps({"poses": _vf_pose_bank.lookup_tract19(json.loads(request)["phones"])}, allow_nan=False)
`);
  return py;
}

async function initializeTrajectory(): Promise<PythonRuntime> {
  const baseStarted = Boolean(posesReady);
  const python = posesRuntime('scipy').then(async (py) => {
    if (baseStarted) await loadBrowserPythonPackage(py, 'scipy');
    return py;
  });
  const [py, references] = await Promise.all([
    python,
    browserModelCatalog().then((catalog) => catalog['ipa-reference-evidence']
      ? browserModelBytes('ipa-reference-evidence')
      : undefined),
    browserSession('IPA2Tract-Lite'),
    callArea({ prepare: true }),
  ]);
  for (const [name, source] of Object.entries({
    keyframe_lite: keyframeLite,
    m33_onnx_runtime: m33OnnxRuntime,
    m33_qta_baseline: m33QtaBaseline,
    onnx_inference: onnxInference,
    onnx_frontends: onnxFrontends,
    onnx_guided_alignment: onnxGuidedAlignment,
    chunked_synthesis: chunkedSynthesis,
    prosody_timeline: prosodyTimeline,
    ipa_articulation: ipaArticulation,
    ipa_reference_library: ipaReferenceLibrary,
    ipa_reference_trajectory: ipaReferenceTrajectory,
    trills,
    validation,
  })) {
    py.FS.writeFile(engine + '/' + name + '.py', source);
  }
  if (references) py.FS.writeFile(engine + '/ipa-reference-evidence.json.gz', references);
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
const worker = self as unknown as Pick<Worker, 'onmessage' | 'postMessage'>;
worker.onmessage = ({ data }: MessageEvent<Request>) => {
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
  else queue = queue.then(work);
};
