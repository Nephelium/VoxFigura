"""Bind the existing VoxFigura dense engine to the browser's preloaded VTL side modules."""
import ctypes
import json
from pathlib import Path

import dense_channel as dense
from phonetic_core.vocal_tract.engine import Engine
from validation import validation_error


class BrowserEngine(Engine):
    def _load_native_module(self, source):
        # The worker preloads these exact paths into Pyodide. Each execution
        # context owns one speaker and does not use the desktop DLL clone pool.
        return ctypes.CDLL(str(source))


dense.Engine = BrowserEngine
dense.VTL_PARALLEL_WORKERS = 1
_MANAGER = dense.DenseEngineManager(Path("/vtl-native"))
_ACTIVE_SPEAKER = None


def _error(code, field, hint):
    return {"ok": False, "error": {"code": code, "field": field, "hint": hint}}


def _request(method, body):
    global _ACTIVE_SPEAKER
    speaker = body.get("speaker") or "JD2"
    if not isinstance(speaker, str) or speaker not in ("JD2", "W02", "M01", "JD2-2D", "W02-2D"):
        return validation_error("speaker", "无效的声道模型标识")
    if speaker != _ACTIVE_SPEAKER:
        _MANAGER.close_all()
        _ACTIVE_SPEAKER = speaker
    if method == "meta":
        return _MANAGER.metadata(speaker)
    if method == "pose":
        return _MANAGER.pose_snapshot(body)
    if method == "pose-batch":
        return _MANAGER.pose_snapshots_batch(body)
    if method == "batch-contours":
        return _MANAGER.batch_contours(body)
    if method == "live-pull":
        return _MANAGER.live_pull(body)
    if method == "synthesize":
        if body.get("synth_mode", "physical") != "physical":
            return _error("model_unavailable", "synth_mode", "所选神经合成需要相应模型，浏览器 VTL 仅生成物理声管音频")
        result = _MANAGER.synthesize_dense(body)
        if result.get("ok"):
            result.update(synth_mode="physical", device_effective="wasm-cpu", source_badge="VTL 2.4 物理声管")
            if body.get("predict_articulation") and body.get("articulation_spans"):
                result.update(articulation_model=None, articulation_status="unloaded_fallback")
        return result
    return _error("device_unavailable", method, "浏览器 VTL 暂未提供此操作")


def dispatch(method, payload):
    try:
        result = _request(method, json.loads(payload))
        return json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    except (ValueError, TypeError, KeyError, OverflowError) as error:
        return json.dumps(validation_error(method, str(error)), ensure_ascii=False)
