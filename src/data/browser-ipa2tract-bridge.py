"""Host the desktop annotation controller with ONNX Runtime Web tensor calls."""
import gzip
import json
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace

import numpy as np
from pyodide.ffi import run_sync
from browser_inference import run_model

_ENGINE = Path("/app/engine")
_BUNDLE = _ENGINE / "model_bundle"
_PACKAGE = _BUNDLE / "packages" / "kf_ipa_synth"
_ASSETS = _PACKAGE / "assets"
sys.path[:0] = [str(_ENGINE), str(_PACKAGE)]


class _WebSession:
    def __init__(self, name):
        self.name = name

    def get_inputs(self):
        if self.name == "Tract2Area-Proxy":
            return [SimpleNamespace(name="tract17_norm", shape=(None, None, 17))]
        return [
            SimpleNamespace(name="cond", shape=(None, None, 121)),
            SimpleNamespace(name="x_base", shape=(None, None, 26)),
            SimpleNamespace(name="alpha", shape=(1,)),
        ]

    def run(self, names, feeds):
        wire = {
            key: {"shape": value.shape, "data": value.reshape(-1).tolist()}
            for key, value in feeds.items()
        }
        reply = run_sync(run_model(self.name, json.dumps(names), json.dumps(wire)))
        return [
            np.asarray(value["data"], dtype=np.float32).reshape(value["shape"])
            for value in json.loads(reply)
        ]


class _WebRegistry:
    def require_session(self, name, *, device="cpu"):
        return _WebSession(name), "cpu"

    def is_enabled(self, name):
        return name in ("IPA2Tract-Lite", "Tract2Area-Proxy")

    def model_version_key(self, name):
        return name + "/web-local/frozen"

    def active_path(self, name):
        return _ASSETS / (name + ".onnx")


def _register(name, **values):
    module = ModuleType(name)
    vars(module).update(values)
    sys.modules[name] = module


_register(
    "model_registry_runtime",
    LOCAL_MODEL_MANAGER=_WebRegistry(),
    PARALLEL_CHUNK_WORKERS=1,
    TT3_ROOT=_BUNDLE,
    ModelUnloadedError=type("ModelUnloadedError", (RuntimeError,), {}),
)
_register("m27_bridge", TT3_ROOT=_BUNDLE, M27Bridge=SimpleNamespace(ensure_tt3_imports=lambda: None))
_register("soundfile")

from keyframe_lite import apply_annotation_trajectory


def _load_reference_evidence():
    path = _ENGINE / "ipa-reference-evidence.json.gz"
    if not path.is_file():
        return
    import ipa_articulation
    import ipa_reference_library
    import ipa_reference_trajectory

    with gzip.open(path, "rt", encoding="utf-8") as handle:
        evidence = json.load(handle)
    take_releases = {
        take: {(start, end): release for start, end, release in rows}
        for take, rows in evidence["releases"].items()
    }
    stop_windows = {
        key: [(np.asarray(closed, dtype=np.float32), np.asarray(released, dtype=np.float32))
              for closed, released in windows]
        for key, windows in evidence["stop_windows"].items()
    }

    def index():
        return evidence["index"]

    # Keep desktop take matching and interpolation. The audio reader supplies
    # the previously measured click time for a selected take and phone.
    def read_release_evidence(recording, **_):
        take = Path(recording).stem
        if take not in take_releases:
            raise OSError("No release measurements for this take")
        return SimpleNamespace(mean=lambda axis: take), None

    def cached_release(take, _rate, start, end):
        return take_releases[take].get((start, end))

    ipa_reference_library.LIBRARY.mkdir(parents=True, exist_ok=True)
    for take, rows in evidence["trajectories"].items():
        (ipa_reference_library.LIBRARY / (take + ".json")).write_text(
            json.dumps({"m27_50hz_pa": rows}, separators=(",", ":")), encoding="utf-8",
        )
    sys.modules["soundfile"].read = read_release_evidence
    ipa_reference_trajectory.index = index
    ipa_reference_trajectory._release_sample = cached_release
    ipa_articulation._stop_windows = lambda symbol: stop_windows.get(symbol, ())


_load_reference_evidence()


def browser_annotation(request, include_physical_controls=False):
    payload, rows, metadata = apply_annotation_trajectory(json.loads(request))
    rows[:, 18] /= 10.0
    result = {
        "pressure": payload["pressure_pa"],
        "rows": rows.tolist(),
        "articulationSpans": payload.get("articulation_spans", []),
        "metadata": metadata,
    }
    if include_physical_controls:
        # Send the desktop's completed 200 Hz VTL payload. The 50 Hz M27
        # rows alone lack the original tongue root and per-frame transitions.
        fields = ("tract_frames", "f0_hz", "pressure_pa", "glottis_frames",
                  "bell_modulated", "trill_modulated", "trill_spans")
        result["physicalControls"] = {field: payload[field] for field in fields if field in payload}
    return json.dumps(result, allow_nan=False)
