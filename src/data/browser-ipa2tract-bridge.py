"""Host the desktop M33 annotation controller with ONNX Runtime Web tensor calls."""
import gzip
import json
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace
import unicodedata

import numpy as np
from pyodide.ffi import run_sync
from browser_inference import run_model

_ENGINE = Path("/app/engine")
_BUNDLE = _ENGINE / "model_bundle"
_MODELS = _BUNDLE / "models"
_PACKAGE = _BUNDLE / "packages" / "kf_ipa_synth"
_ASSETS = _PACKAGE / "assets"
sys.path[:0] = [str(_ENGINE), str(_PACKAGE)]


class _WebSession:
    def __init__(self, name):
        self.name = name

    def get_inputs(self):
        if self.name == "Tract2Area-Proxy":
            return [SimpleNamespace(name="tract20_norm", shape=(None, None, 20))]
        return [
            SimpleNamespace(name="cond_108", shape=(None, None, 108)),
            SimpleNamespace(name="x_base_33", shape=(None, None, 33)),
            SimpleNamespace(name="pin_mask_33", shape=(None, None, 33)),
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
        return name + "/web-m33/frozen"

    def active_path(self, name):
        if name == "IPA2Tract-Lite":
            return _MODELS / "IPA2Tract-Lite" / "ipa2tract_lite.onnx"
        if name == "Tract2Area-Proxy":
            return _MODELS / "IPA2Tract-Lite" / "tract2area_proxy.onnx"
        return _ASSETS / (name + ".onnx")


def _register(name, **values):
    module = sys.modules.get(name) or ModuleType(name)
    vars(module).update(values)
    sys.modules[name] = module
    return module


_reg_mod = _register(
    "model_registry_runtime",
    LOCAL_MODEL_MANAGER=_WebRegistry(),
    PARALLEL_CHUNK_WORKERS=1,
    TT3_ROOT=_BUNDLE,
    ModelUnloadedError=type("ModelUnloadedError", (RuntimeError,), {}),
)
if "onnx_inference" in sys.modules:
    _oi_mod = sys.modules["onnx_inference"]
    _oi_mod.LOCAL_MODEL_MANAGER = _reg_mod.LOCAL_MODEL_MANAGER
    _oi_mod.ModelUnloadedError = _reg_mod.ModelUnloadedError
    _oi_mod.TT3_ROOT = _reg_mod.TT3_ROOT
_register("m27_bridge", TT3_ROOT=_BUNDLE, M27Bridge=SimpleNamespace(ensure_tt3_imports=lambda: None))
_register("soundfile")


def _apply_creak_irregularity_to_synthesis_50hz(
    m33_phys,
    f0_hz,
    voiced,
    creak_mask_50hz,
    *,
    fps=50.0,
    f0_range_hz=(20.0, 3200.0),
):
    """Pure-numpy mirror of engine/m33_voice_morph.py::apply_creak_irregularity_to_synthesis_50hz."""
    from m33_onnx_runtime import M33_INDEX

    phys = np.asarray(m33_phys, dtype=np.float32).copy()
    f0 = np.asarray(f0_hz, dtype=np.float32).reshape(-1).copy()
    v = np.asarray(voiced, dtype=np.float32).reshape(-1)
    mask = np.asarray(creak_mask_50hz, dtype=bool).reshape(-1)
    n_frames = len(phys)
    if n_frames == 0 or not np.any(mask):
        return phys, f0

    dp = phys[:, M33_INDEX["DP"]].astype(np.float64)
    pr = phys[:, M33_INDEX["PR"]].astype(np.float64)
    reg = phys[:, M33_INDEX["REG"]].astype(np.float64)
    asp_g = phys[:, M33_INDEX["ASP_G"]].astype(np.float64)
    active = mask & (dp > 0.08) & (pr > 30.0) & (v > 0.25) & (f0 > 1.0)
    if not np.any(active):
        return phys, f0

    is_falsetto_creak = reg > 0.35
    is_whispery_creak = (~is_falsetto_creak) & (asp_g > 0.30)
    is_deep_creak = (~is_falsetto_creak) & (~is_whispery_creak) & ((f0 < 50.0) | (dp >= 0.45))

    f0_jit_ratio = np.where(
        is_falsetto_creak,
        0.09,
        np.where(is_whispery_creak, 0.09, np.where(is_deep_creak, 0.12, 0.08)),
    )
    pr_pls_ratio = np.where(
        is_falsetto_creak,
        0.28,
        np.where(is_whispery_creak, 0.16, np.where(is_deep_creak, 0.28, 0.18)),
    )
    ref_dp = np.where(
        is_falsetto_creak,
        0.80,
        np.where(is_whispery_creak, 0.56, np.where(is_deep_creak, 0.52, 0.38)),
    )

    creak_w = np.where(active, np.clip(dp / np.maximum(ref_dp, 1e-3), 0.0, 1.0), 0.0)
    j_gate = creak_w * np.clip(v.astype(np.float64) / 0.75, 0.0, 1.0)

    shim_floor = (0.8 + (10.5 - 0.8) * creak_w).astype(np.float32)
    phys[:, M33_INDEX["SHIM"]] = np.where(
        active,
        np.maximum(phys[:, M33_INDEX["SHIM"]], shim_floor),
        phys[:, M33_INDEX["SHIM"]],
    )

    t_sec = np.arange(n_frames, dtype=np.float64) / float(fps)
    f0_wave = (
        0.50 * np.sin(2.0 * np.pi * 17.3 * t_sec + 0.4)
        + 0.32 * np.sin(2.0 * np.pi * 11.1 * t_sec + 1.9)
        + 0.18 * np.sin(2.0 * np.pi * 5.7 * t_sec + 3.1)
    )
    pr_wave = (
        0.55 * np.sin(2.0 * np.pi * 13.7 * t_sec + 1.1)
        + 0.30 * np.sin(2.0 * np.pi * 8.3 * t_sec + 2.5)
        + 0.15 * np.sin(2.0 * np.pi * 4.9 * t_sec + 0.2)
    )
    lo_j, hi_j = f0_range_hz
    f0_next = f0.astype(np.float64) * np.exp(j_gate * f0_jit_ratio * f0_wave)
    f0_out = np.where(active, np.clip(f0_next, lo_j, hi_j), f0).astype(np.float32)

    pr_mod = np.clip(1.0 + j_gate * pr_pls_ratio * pr_wave, 0.35, 1.35)
    phys[:, M33_INDEX["PR"]] = np.where(
        active,
        np.clip(pr * pr_mod, 0.0, 1600.0),
        pr,
    ).astype(np.float32)
    return phys, f0_out


_register(
    "m33_voice_morph",
    apply_creak_irregularity_to_synthesis_50hz=_apply_creak_irregularity_to_synthesis_50hz,
)

from keyframe_lite import apply_annotation_trajectory


def _ensure_legacy_pose_bank_from_m33():
    """Populate sibling canonical_ipa_poses_narrow.json for PoseBank from M33 canonical poses."""
    m33_dir = _MODELS / "IPA2Tract-Lite"
    m33_path = m33_dir / "canonical_m33_poses_narrow.json"
    legacy_path = m33_dir / "canonical_ipa_poses_narrow.json"
    if legacy_path.is_file() or not m33_path.is_file():
        return
    from kf_ipa_synth.baseline import m27_to_kf26
    from kf_ipa_synth.m27_contract import normalize_m27
    from m33_onnx_runtime import (
        _M33_RECOMPOSE_CLOSURE_FROM_BASE,
        denormalize_m33,
        load_canonical_m33_poses,
        lookup_canonical_m33_pose_norm,
        m33_phys_to_m27_dpa,
    )

    raw = json.loads(m33_path.read_text(encoding="utf-8"))
    bank = load_canonical_m33_poses(m33_path)
    f0_one = np.array([130.0], dtype=np.float32)

    def _convert_map(src, *, is_closure=False):
        out = {}
        for sym, vec in (src or {}).items():
            if not isinstance(vec, list) or len(vec) != 33:
                continue
            if is_closure and unicodedata.normalize("NFC", sym) in _M33_RECOMPOSE_CLOSURE_FROM_BASE:
                pose_norm = lookup_canonical_m33_pose_norm(bank, sym, is_closure=True)
            else:
                pose_norm = np.asarray(vec, dtype=np.float32)
            phys33 = denormalize_m33(pose_norm)
            m27 = m33_phys_to_m27_dpa(phys33[None, :], f0_one)
            kf26 = m27_to_kf26(normalize_m27(m27))[0]
            out[sym] = [round(float(v), 5) for v in kf26]
        return out

    converted = {
        "poses": _convert_map(raw.get("poses_norm")),
        "closure_poses": _convert_map(raw.get("closure_poses_norm"), is_closure=True),
    }
    legacy_path.write_text(json.dumps(converted, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


_ensure_legacy_pose_bank_from_m33()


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
    req = json.loads(request)
    if not include_physical_controls:
        req.setdefault("synth_mode", "neural")
    payload, rows, metadata = apply_annotation_trajectory(req)
    rows[:, 18] /= 10.0
    result = {
        "pressure": payload["pressure_pa"],
        "rows": rows.tolist(),
        "articulationSpans": payload.get("articulation_spans", []),
        "metadata": metadata,
    }
    m33_phys = payload.get("_m33_50hz_phys")
    if m33_phys is not None:
        result["m33Phys"] = np.asarray(m33_phys, dtype=np.float32).tolist()
        m33_f0 = payload.get("_m33_50hz_f0")
        m33_voiced = payload.get("_m33_50hz_voiced")
        if m33_f0 is not None:
            result["m33F0"] = np.asarray(m33_f0, dtype=np.float32).reshape(-1).tolist()
        if m33_voiced is not None:
            result["m33Voiced"] = np.asarray(m33_voiced, dtype=np.float32).reshape(-1).tolist()
    visual_tract = payload.get("_visual_tract19_50hz")
    if visual_tract is not None:
        vt_arr = np.asarray(visual_tract, dtype=np.float64)
        if vt_arr.ndim == 2 and vt_arr.shape[1] == 19 and len(vt_arr) == len(rows):
            result["visualTract19"] = np.round(vt_arr, 6).tolist()
            vlh = payload.get("_visual_larynx_height_50hz")
            if vlh is not None:
                vlh_arr = np.asarray(vlh, dtype=np.float64).reshape(-1)
                if len(vlh_arr) == len(rows) and float(np.max(np.abs(vlh_arr))) > 1e-3:
                    result["visualLarynxHeight"] = np.round(vlh_arr, 6).tolist()
            vmr = payload.get("_visual_manual_root_50hz")
            if vmr is not None:
                vmr_arr = np.asarray(vmr, dtype=bool).reshape(-1)
                if len(vmr_arr) == len(rows) and bool(np.any(vmr_arr)):
                    result["visualManualRoot"] = [bool(v) for v in vmr_arr]
    if include_physical_controls:
        # Send the desktop's completed 200 Hz VTL payload. The 50 Hz M27
        # rows alone lack the original tongue root and per-frame transitions.
        fields = ("tract_frames", "f0_hz", "pressure_pa", "glottis_frames",
                  "bell_modulated", "trill_modulated", "trill_spans")
        result["physicalControls"] = {field: payload[field] for field in fields if field in payload}
    return json.dumps(result, allow_nan=False)
