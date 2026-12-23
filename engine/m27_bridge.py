"""Local VoxFigura Core (Vox2Tract / Tract2Vox / Vox2Align / Vox2Spk) pure-ONNX inference and 48 kHz adapters."""
from __future__ import annotations

import base64
from collections import OrderedDict
import hashlib
import json
import math
from pathlib import Path
import sys
import tempfile
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from audio_io import safe_audio_suffix
from audio_transitions import finish_synthesis
from dense_channel import (
    DenseEngineManager,
    VTL_NATIVE_DIR,
    VTL_NATIVE_ROOT,
    apply_synthesis_gain,
    pcm_float_to_wav_bytes,
)
from ipa_articulation import preserve_stop_transients
from model_registry_runtime import LOCAL_MODEL_MANAGER, ModelUnloadedError, ort_cuda_available
import onnx_frontends as ofr
from onnx_inference import (
    analyze_waveform_onnx,
    ensure_pure_numpy_imports,
    extract_speaker_embedding,
    load_speaker_profile_embedding,
    synthesize_tract2vox,
)
from trills import apply_trill_to_m27, resolve_trill_place
from validation import (
    CONTROL_TOL,
    decode_base64_payload,
    is_finite_number,
    out_of_range_error,
    validate_glottis_frames,
    validate_m27_pa,
    validate_positive_series,
    validate_scalar_range,
    validate_scalar_series,
    validate_shape_frames,
    validate_timbre_anchor,
    validate_tract19_frames,
    validate_voqs_hy_delta_50hz,
    validate_voqs_m33_source14_50hz,
    validation_error,
)

TT3_ROOT = Path(__file__).resolve().parent / "model_bundle"
TT3_SRC = TT3_ROOT / "src"
DEFAULT_VOICE_ID = "default-male"
DEFAULT_FEMALE_VOICE_ID = "default-female"
_MALE_PROFILE_PATH = TT3_ROOT / "speakers" / "default-male.spk.json"
_LEGACY_MALE_PROFILE_PATH = TT3_ROOT / "speakers" / "jingjing-lecture.spk.json"
DEFAULT_TIMBRE_PROFILE = _MALE_PROFILE_PATH if _MALE_PROFILE_PATH.is_file() else _LEGACY_MALE_PROFILE_PATH
DEFAULT_FEMALE_TIMBRE_PROFILE = TT3_ROOT / "speakers" / "default-female.spk.json"
BUILTIN_VOICE_PROFILES: Dict[str, Path] = {
    "default": DEFAULT_TIMBRE_PROFILE,
    "default-male": DEFAULT_TIMBRE_PROFILE,
    "default-female": DEFAULT_FEMALE_TIMBRE_PROFILE,
    "jingjing-lecture": DEFAULT_TIMBRE_PROFILE,
}
VOX2ALIGN_LABEL = "Vox2Align-Lite v2"
MAX_INPUT_DURATION_S = 60.0

CONTROL_HZ_50 = 50
CONTROL_HZ_200 = 200

# PTB/VTL geometry extras that the 27-dim M27 control (and therefore Tract2Vox-Lite) has no channel for.
STAGE5_GEOMETRY_EXTRAS = (
    "lip_width_frames",
    "larynx_height_frames",
    "manual_root",
    "manual_root_frames",
    "tongue_shape",
    "lip_shape",
    "tongue_shape_frames",
    "lip_shape_frames",
)


def stage5_geometry_extras(payload: Dict[str, Any]) -> List[Dict[str, Any]]:
    """List non-default geometry extras (field and first frame) that M27 cannot represent."""
    found: List[Dict[str, Any]] = []
    for field in STAGE5_GEOMETRY_EXTRAS:
        if field not in payload or payload[field] is None:
            continue
        default = 1.0 if field == "lip_width_frames" else 0.0
        try:
            values = np.asarray(payload[field], dtype=np.float64)
        except (TypeError, ValueError):
            found.append({"field": field, "frame": None})
            continue
        rows = values.reshape(len(values), -1) if values.ndim >= 1 and len(values) else values.reshape(1, -1)
        bad = np.flatnonzero(~np.isclose(rows, default, atol=1e-7).all(axis=1))
        if bad.size:
            found.append({"field": field, "frame": int(bad[0]) if values.ndim >= 1 and field.endswith("_frames") else None})
    return found


SAMPLE_RATE_16K = 16000
SAMPLE_RATE_48K = 48000
WAVLM_HOP_SAMPLES = 320
SAMPLES_PER_FRAME_48K = 960

PARTS_ORDER = (
    "upper_cover",
    "lower_cover",
    "upper_teeth",
    "lower_teeth",
    "upper_lip",
    "lower_lip",
    "tongue",
    "uvula",
    "epiglottis",
)

_TRACT_17_TO_19_IDX = np.array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 16, 17, 18], dtype=np.int64)
_M27_TRACT17_MIN = np.array(
    [0.0, -6.0, -0.5, -7.0, -1.0, -2.0, 0.0, -0.1, -3.0, -3.0, 1.5, -3.0, -3.0, -3.0, 0.0, 0.0, -1.0],
    dtype=np.float64,
)
_M27_TRACT17_MAX = np.array(
    [1.0, -3.5, 0.0, 0.0, 1.0, 4.0, 1.0, 1.5, 4.0, 1.0, 7.5, 2.5, 6.5, 5.0, 1.0, 1.0, 1.0],
    dtype=np.float64,
)


def _contains_bool(val: Any) -> bool:
    if isinstance(val, (bool, np.bool_)):
        return True
    if isinstance(val, np.ndarray):
        return val.dtype == np.bool_
    if isinstance(val, (list, tuple)):
        return any(_contains_bool(item) for item in val)
    return False


def _parse_neural_trill_spans(payload: Dict[str, Any], count: int, step_hz: int) -> List[Tuple[float, float, str]]:
    spans_out: List[Tuple[float, float, str]] = []
    for item in (payload.get("trill_spans") or []):
        if isinstance(item, (list, tuple)) and len(item) == 3:
            pl = resolve_trill_place(str(item[2]))
            if pl and is_finite_number(item[0]) and is_finite_number(item[1]) and float(item[1]) > float(item[0]):
                spans_out.append((float(item[0]), float(item[1]), str(item[2])))
        elif isinstance(item, dict):
            raw_tr = item.get("trill") or item.get("ipa") or item.get("place")
            pl = resolve_trill_place(raw_tr)
            s_t, e_t = item.get("start_s"), item.get("end_s")
            if pl and is_finite_number(s_t) and is_finite_number(e_t) and float(e_t) > float(s_t):
                spans_out.append((float(s_t), float(e_t), str(raw_tr)))
    if not spans_out and isinstance(payload.get("articulation_spans"), list):
        for sp in payload["articulation_spans"]:
            if isinstance(sp, dict) and sp.get("phase", "normal") not in ("silence", "closure", "aspiration"):
                raw_tr = sp.get("trill") or sp.get("ipa")
                pl = resolve_trill_place(raw_tr)
                a_f, b_f = sp.get("start_frame"), sp.get("end_frame")
                if pl and type(a_f) is int and type(b_f) is int and 0 <= a_f < b_f <= count:
                    spans_out.append((a_f / float(step_hz), b_f / float(step_hz), str(raw_tr)))
    return spans_out


class M27InputError(ValueError):
    def __init__(self, code: str, hint: str) -> None:
        super().__init__(hint)
        self.detail = {"code": code, "hint": hint}


def _alignment_request(payload: Dict[str, Any], default_mode: str) -> Tuple[str, str, str]:
    text = payload.get("text")
    if text is not None and not isinstance(text, str):
        raise M27InputError("unsupported_text", "对齐原文须为字符串")
    text = (text or "").strip()
    mode = payload.get("alignment_mode", "guided" if text else default_mode)
    if mode not in ("none", "guided", "blind"):
        raise M27InputError("unsupported_mode", "支持原文引导对齐、无文本自动音素识别对齐或仅重建声道")
    lang = payload.get("lang") or "auto"
    if lang not in ("auto", "ipa", "zh", "en", "ja", "ko"):
        raise M27InputError("unsupported_language", "模型支持自动识别、纯音素（不限语种）、普通话、英语、日语与韩语")
    if lang == "ipa" and mode != "none":
        mode = "blind"
        text = ""
    return text, lang, mode


def _decode_input_audio(payload: Dict[str, Any]) -> np.ndarray:
    encoded = payload.get("wav_base64") or payload.get("audio_base64")
    if not isinstance(encoded, str) or not encoded:
        raise M27InputError("validation_error", "请提供待处理的音频")
    try:
        content = decode_base64_payload(encoded, field="wav_base64")
    except ValueError as exc:
        raise M27InputError("invalid_audio", str(exc)) from exc
    suffix = safe_audio_suffix(str(payload.get("filename") or "audio.wav"))
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tf:
        tf.write(content)
        tmp_path = Path(tf.name)
    try:
        wav = ofr.load_audio_16k(tmp_path, max_duration_sec=MAX_INPUT_DURATION_S)
    except ValueError as exc:
        if "超过上限" in str(exc):
            raise M27InputError("audio_too_long", "单次处理最多 60 秒录音，请分段处理") from exc
        if "有效时长不足" in str(exc):
            raise M27InputError("audio_too_short", "录音至少需要 80 毫秒") from exc
        raise M27InputError("invalid_audio", "无法解码音频，请重新导入受支持的录音文件") from exc
    finally:
        tmp_path.unlink(missing_ok=True)
    if len(wav) < 4 * WAVLM_HOP_SAMPLES:
        raise M27InputError("audio_too_short", "录音至少需要 80 毫秒")
    return wav


def _decode_speaker_audio(
    encoded: str,
    *,
    field: str = "speaker_ref_wav_base64",
    filename: str = "speaker.wav",
) -> np.ndarray:
    try:
        content = decode_base64_payload(encoded, field=field, max_bytes=32 * 1024 * 1024)
    except ValueError as exc:
        raise M27InputError("invalid_audio", str(exc)) from exc
    suffix = safe_audio_suffix(filename)
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tf:
        tf.write(content)
        tmp_path = Path(tf.name)
    try:
        return ofr.load_audio_16k(tmp_path, max_duration_sec=30.0, allow_truncate=True)
    except ValueError as exc:
        msg = str(exc)
        if "有效时长不足" in msg:
            raise M27InputError("audio_too_short", "参考音色录音至少需要 80 毫秒") from exc
        if "超过上限" in msg:
            raise M27InputError("audio_too_long", msg) from exc
        raise M27InputError("invalid_audio", f"无法解码参考音频: {msg}") from exc
    finally:
        tmp_path.unlink(missing_ok=True)


def _alignment_result(analysis: Dict[str, Any]) -> Dict[str, Any]:
    if analysis.get("alignment_error"):
        return {"alignment_error": analysis["alignment_error"]}
    if analysis.get("mode") not in ("guided", "blind"):
        return {}
    meta = analysis["model_meta"]
    return {
        "alignment": {
            **{key: analysis[key] for key in ("textgrid", "phones", "syllables", "mode", "align_score")},
            "model": "Vox2Tract-Lite" if meta["version"].startswith("joint-") else VOX2ALIGN_LABEL,
            "model_version": meta["version"],
            "model_step": meta.get("step"),
        }
    }


def _m27_to_tract19(m27_50hz: np.ndarray) -> np.ndarray:
    arr = np.asarray(m27_50hz, dtype=np.float64)
    tract17 = np.clip(arr[..., :17], _M27_TRACT17_MIN, _M27_TRACT17_MAX)
    tract19 = np.zeros(arr.shape[:-1] + (19,), dtype=np.float64)
    tract19[..., _TRACT_17_TO_19_IDX] = tract17
    return tract19


def _smooth_m27_for_retry(m27_200hz: np.ndarray) -> np.ndarray:
    if len(m27_200hz) < 3:
        return m27_200hz
    out = m27_200hz.copy()
    cols = list(range(17)) + list(range(19, 27))
    inner = (
        0.25 * m27_200hz[:-2, cols]
        + 0.5 * m27_200hz[1:-1, cols]
        + 0.25 * m27_200hz[2:, cols]
    )
    out[1:-1, cols] = inner
    return out


class M27Bridge:
    """Thread-safe zero-PyTorch ONNX manager for Vox2Tract-Lite, Vox2Align-Lite v2, Vox2Spk-Lite, and Tract2Vox-Lite."""

    def __init__(self, dense_manager: Optional[DenseEngineManager] = None) -> None:
        self._dense = dense_manager or DenseEngineManager()
        self._invert_lock = threading.Lock()
        self._vocoder_lock = threading.Lock()
        self._pool_lock = threading.Lock()
        self._loaded_device: Optional[str] = None
        self._stage5_loaded: Optional[str] = None
        self._preview_vec: Optional[np.ndarray] = None
        self._custom_spk_cache: OrderedDict[Tuple[str, str], np.ndarray] = OrderedDict()

    def invalidate_model_caches(self) -> None:
        """Clear cached speaker embeddings and chunked synthesis caches after local model hot-swap."""
        with self._pool_lock:
            self._preview_vec = None
            self._custom_spk_cache.clear()
        try:
            from chunked_synthesis import clear_synthesis_caches

            clear_synthesis_caches()
        except Exception:
            pass

    @classmethod
    def ensure_tt3_imports(cls) -> None:
        ensure_pure_numpy_imports()
        if str(VTL_NATIVE_ROOT) not in sys.path:
            sys.path.insert(0, str(VTL_NATIVE_ROOT))

    def _ensure_tt3_imports(self) -> None:
        self.ensure_tt3_imports()

    def _validate_requested_device(self, requested_device: Any) -> Optional[Dict[str, Any]]:
        if requested_device not in ("cpu", "cuda"):
            return validation_error("device", "请选择本地 CPU 或 CUDA GPU")
        if requested_device == "cuda" and not ort_cuda_available():
            return validation_error(
                "device",
                "当前 ONNX Runtime 环境未启用 CUDA Provider，请选择本地 CPU 后继续。",
                "device_unavailable",
            )
        return None

    def _preferred_vocoder_device(self) -> str:
        return "cuda" if (self._stage5_loaded == "cuda" and ort_cuda_available()) else "cpu"

    def probe_status(self) -> Dict[str, Any]:
        pr_ok = LOCAL_MODEL_MANAGER.is_enabled("Vox2Tract-Lite") and LOCAL_MODEL_MANAGER.active_path("Vox2Tract-Lite").is_file()
        has_aligner_file = LOCAL_MODEL_MANAGER.active_path("Vox2Align-Lite v2").is_file()
        motor_ok = LOCAL_MODEL_MANAGER.is_enabled("Vox2Align-Lite v2") and has_aligner_file
        joint_or_motor_ok = motor_ok or (pr_ok and not has_aligner_file)
        neural_ok = LOCAL_MODEL_MANAGER.is_enabled("Tract2Vox-Lite") and LOCAL_MODEL_MANAGER.active_path("Tract2Vox-Lite").is_file()
        cuda_avail = ort_cuda_available()
        return {
            "tt3_root_exists": TT3_ROOT.is_dir(),
            "stage4_ready": pr_ok and joint_or_motor_ok,
            "alignment_model": (
                VOX2ALIGN_LABEL
                if pr_ok and motor_ok
                else (LOCAL_MODEL_MANAGER.active_path("Vox2Tract-Lite").name if pr_ok and not has_aligner_file else None)
            ),
            "stage5_ready": neural_ok,
            "default_voice_profile": DEFAULT_TIMBRE_PROFILE.name,
            "default_voice_ready": DEFAULT_TIMBRE_PROFILE.is_file(),
            "cuda_available": cuda_avail,
            "runtime": "onnxruntime",
            "loaded_device": self._loaded_device,
            "stage5_loaded_device": self._stage5_loaded,
            "checkpoints": {
                "pr_encoder": pr_ok,
                "motor_natural": motor_ok,
                "neural_synth": neural_ok,
            },
        }

    def _load_tract2vox(self, requested_device: str = "cpu") -> Tuple[Dict[str, Any], str]:
        _, actual = LOCAL_MODEL_MANAGER.require_session("Tract2Vox-Lite", device=requested_device)
        self._stage5_loaded = actual

        def _gen_callable(m27_norm_batch: np.ndarray, spk_emb: np.ndarray) -> np.ndarray:
            arr = np.asarray(m27_norm_batch, dtype=np.float32)
            spk = np.asarray(spk_emb, dtype=np.float32)
            wav, _ = synthesize_tract2vox(arr, spk, device=actual)
            return wav[None, :]

        def _chunk_gen_callable(
            m27_norm_batch: np.ndarray,
            spk_emb: np.ndarray,
            *,
            m27_phys_dpa: Optional[np.ndarray] = None,
            m33_norm_full: Optional[np.ndarray] = None,
            f0_hz_full: Optional[np.ndarray] = None,
            voiced_full: Optional[np.ndarray] = None,
            return_native_sr: bool = True,
            articulation_spans: Optional[List[Dict[str, Any]]] = None,
            step_hz: int = 200,
            timbre_anchor: Optional[Dict[str, Any]] = None,
        ) -> Tuple[np.ndarray, Dict[str, Any]]:
            from chunked_synthesis import synthesize_tract2vox_chunked

            wav, _, stats = synthesize_tract2vox_chunked(
                np.asarray(m27_norm_batch, dtype=np.float32),
                np.asarray(spk_emb, dtype=np.float32),
                m27_phys_dpa=m27_phys_dpa,
                m33_norm_full=m33_norm_full,
                f0_hz_full=f0_hz_full,
                voiced_full=voiced_full,
                return_native_sr=return_native_sr,
                articulation_spans=articulation_spans,
                step_hz=step_hz,
                device=actual,
                timbre_anchor=timbre_anchor,
            )
            return wav, stats

        return {"device": actual, "gen": _gen_callable, "chunk_gen": _chunk_gen_callable}, actual

    @staticmethod
    def _interp_50_to_200(arr_50: np.ndarray) -> np.ndarray:
        n50 = arr_50.shape[0]
        n200 = n50 * 4
        if n50 <= 1:
            return np.repeat(arr_50, n200, axis=0)
        t50 = (np.arange(n50, dtype=np.float64) + 0.5) / float(CONTROL_HZ_50)
        t200 = (np.arange(n200, dtype=np.float64) + 0.5) / float(CONTROL_HZ_200)
        out = np.empty((n200, arr_50.shape[1]), dtype=np.float64)
        for d in range(arr_50.shape[1]):
            out[:, d] = np.interp(t200, t50, arr_50[:, d])
        return out

    def _extract_anim(self, m27_50hz_dpa: np.ndarray, fps: int = 25) -> Dict[str, Any]:
        self.ensure_tt3_imports()
        from tt3.tract_anim import extract_m27_animation

        with self._dense.lease("JD2") as engine:
            animation = extract_m27_animation(engine, m27_50hz_dpa, fps=fps)
        for frame in animation["frames"]:
            frame["pr_pa"] = frame.pop("pr") / 10.0
        return animation

    @staticmethod
    def _run_vtl_attempt(
        eng: Any,
        m27_200: np.ndarray,
        *,
        tube_hz: int,
        dense_manager: Optional[DenseEngineManager] = None,
    ) -> Optional[np.ndarray]:
        from kf_ipa_synth.m27_contract import m27_to_vtl19_glottis9_shimmer
        from dense_channel import DEFAULT_SECTIONS, _make_pose_cache_key

        stride = max(1, CONTROL_HZ_200 // tube_hz)
        tract19, glottis9, shimmer = m27_to_vtl19_glottis9_shimmer(m27_200)
        tract19 = np.clip(tract19, eng.minimum, eng.maximum)
        glottis9 = np.clip(glottis9, eng.gmin, eng.gmax)

        n_steps = tract19.shape[0]
        step_samples = 240  # 5 ms @ 48 kHz
        anchors = list(range(0, n_steps, stride))
        if anchors[-1] != n_steps - 1:
            anchors.append(n_steps - 1)

        try:
            tubes: Dict[int, Dict[str, Any]] = {}
            if dense_manager is not None and len(anchors) >= 12:
                anchor_keys: Dict[int, Tuple[Any, ...]] = {}
                pose_specs = []
                for idx in anchors:
                    cur_p = tract19[idx]
                    key = _make_pose_cache_key("JD2", DEFAULT_SECTIONS, False, cur_p, 1.0, 0.0, None, None)
                    anchor_keys[idx] = key
                    pose_specs.append((key, cur_p, 1.0, 0.0, None, None, False))
                tubes_by_key, _, _, _ = dense_manager.prepare_tubes_batch("JD2", pose_specs, section_count=DEFAULT_SECTIONS)
                for idx in anchors:
                    tubes[idx] = tubes_by_key[anchor_keys[idx]]
            else:
                prev_p: Optional[np.ndarray] = None
                prev_t: Optional[Dict[str, Any]] = None
                for idx in anchors:
                    cur_p = tract19[idx]
                    if prev_p is not None and float(np.max(np.abs(cur_p - prev_p))) < 1e-4:
                        tubes[idx] = prev_t
                    else:
                        prev_t = eng.prepare_tube(cur_p)
                        prev_p = cur_p
                        tubes[idx] = prev_t

            last_shim = float(shimmer[0])
            eng.configure_perturbation({"jitter": 0.0, "shimmer": last_shim, "seed": 700}, restart=True)
            first_tube = tubes[0]
            initial = glottis9[0].copy()
            initial[1] = 0.0
            eng.reset_tube(first_tube, np.ascontiguousarray(initial))
            chunks = [eng.block_tube(first_tube, np.ascontiguousarray(glottis9[0]), step_samples)]
            ai = 0
            n_anchors = len(anchors)
            for k in range(1, n_steps):
                cur_shim = float(shimmer[k])
                if abs(cur_shim - last_shim) > 1.0:
                    eng.configure_perturbation({"jitter": 0.0, "shimmer": cur_shim, "seed": 700}, restart=False)
                    last_shim = cur_shim
                if stride == 1:
                    tube = tubes[k]
                else:
                    while ai + 1 < n_anchors and k > anchors[ai + 1]:
                        ai += 1
                    a0 = anchors[ai]
                    a1 = anchors[ai + 1] if ai + 1 < n_anchors else a0
                    if a0 == a1 or k == a0:
                        tube = tubes[a0]
                    elif k == a1:
                        tube = tubes[a1]
                    else:
                        t0_d, t1_d = tubes[a0], tubes[a1]
                        if t0_d is t1_d:
                            tube = t0_d
                        else:
                            alpha = (k - a0) / (a1 - a0)
                            tube = {
                                "lengths": t0_d["lengths"] * (1.0 - alpha) + t1_d["lengths"] * alpha,
                                "areas": t0_d["areas"] * (1.0 - alpha) + t1_d["areas"] * alpha,
                                "articulators": t0_d["articulators"] if alpha < 0.5 else t1_d["articulators"],
                                "extras": t0_d["extras"] * (1.0 - alpha) + t1_d["extras"] * alpha,
                            }
                chunks.append(eng.block_tube(tube, np.ascontiguousarray(glottis9[k]), step_samples))
        except (RuntimeError, ValueError):
            return None

        wav_48k = np.concatenate(chunks)
        if not np.isfinite(wav_48k).all() or float(np.max(np.abs(wav_48k))) > 10.0:
            return None
        return wav_48k

    def _synthesize_vtl_from_m27(self, m27_50hz_dpa: np.ndarray, *, tube_hz: int = 100, audio_gain: str | None = None) -> bytes:
        self.ensure_tt3_imports()
        if tube_hz not in (50, 100, 200):
            raise ValueError(f"tube_hz 必须为 50、100 或 200，收到 {tube_hz}")

        m27_200 = self._interp_50_to_200(m27_50hz_dpa)
        smoothed = _smooth_m27_for_retry(m27_200)
        attempts = [
            (m27_200, tube_hz),
            (smoothed, tube_hz),
            (_smooth_m27_for_retry(smoothed), 200),
        ]
        step_samples = 240  # 5 ms @ 48 kHz
        with self._dense.lease("JD2") as eng:
            for candidate, cur_hz in attempts:
                wav_48k = self._run_vtl_attempt(eng, candidate, tube_hz=cur_hz, dense_manager=self._dense)
                if wav_48k is not None:
                    wav_f64 = apply_synthesis_gain(
                        finish_synthesis(wav_48k, m27_200[:, 18] / 10.0, step_samples, len(m27_200) * step_samples),
                        audio_gain,
                    )
                    return pcm_float_to_wav_bytes(wav_f64, SAMPLE_RATE_48K)
        raise RuntimeError("VTL 物理声道合成出现数值发散，请平滑过渡轨迹后重试")

    def _preview_timbre(self, models: Optional[Dict[str, Any]] = None, profile_id: Optional[str] = None) -> np.ndarray:
        del models
        key = str(profile_id or DEFAULT_VOICE_ID)
        path = BUILTIN_VOICE_PROFILES.get(key, DEFAULT_TIMBRE_PROFILE)
        if not path.is_file():
            path = DEFAULT_TIMBRE_PROFILE
        if path == DEFAULT_TIMBRE_PROFILE:
            with self._pool_lock:
                vec = self._preview_vec
            if vec is None:
                vec = load_speaker_profile_embedding(path)
                with self._pool_lock:
                    self._preview_vec = vec
            return vec[None, :]
        cache_key = (f"builtin:{path}", "profile")
        with self._pool_lock:
            cached = self._custom_spk_cache.get(cache_key)
            if cached is not None:
                self._custom_spk_cache.move_to_end(cache_key)
                return cached
        vec = load_speaker_profile_embedding(path)[None, :]
        with self._pool_lock:
            self._custom_spk_cache[cache_key] = vec
            self._custom_spk_cache.move_to_end(cache_key)
        return vec

    def _resolve_custom_timbre(self, models: Dict[str, Any], spk_b64: str, *, field: str = "speaker_wav_base64") -> np.ndarray:
        dev_key = str(models.get("device", "cpu"))
        active_spk = str(LOCAL_MODEL_MANAGER.active_path("Vox2Spk-Lite"))
        digest = hashlib.sha256(f"{active_spk}:{spk_b64.strip()}".encode("utf-8")).hexdigest()
        cache_key = (digest, dev_key)
        with self._pool_lock:
            cached = self._custom_spk_cache.get(cache_key)
            if cached is not None:
                self._custom_spk_cache.move_to_end(cache_key)
                return cached

        wav_16k = _decode_speaker_audio(spk_b64, field=field)
        if len(wav_16k) < 4 * WAVLM_HOP_SAMPLES:
            raise M27InputError("audio_too_short", "参考音色录音至少需要 80 毫秒")
        length = 10 * SAMPLE_RATE_16K
        start = max(0, (len(wav_16k) - length) // 2)
        clip = np.ascontiguousarray(wav_16k[start : start + length], dtype=np.float32)
        emb, _ = extract_speaker_embedding(clip, device=dev_key)
        e_spk = emb[None, :]
        with self._pool_lock:
            self._custom_spk_cache[cache_key] = e_spk
            self._custom_spk_cache.move_to_end(cache_key)
            while len(self._custom_spk_cache) > 16:
                self._custom_spk_cache.popitem(last=False)
        return e_spk

    def _resolve_target_speaker_median_f0(
        self,
        voice_profile: Optional[str],
        speaker_wav_16k: Optional[np.ndarray],
    ) -> Optional[float]:
        """Return target speaker's natural median F0 (Hz) for faithful cross-speaker conversion."""
        if voice_profile:
            key = str(voice_profile)
            path = BUILTIN_VOICE_PROFILES.get(key, DEFAULT_TIMBRE_PROFILE)
            if not path.is_file():
                path = DEFAULT_TIMBRE_PROFILE
            try:
                doc = json.loads(path.read_text(encoding="utf-8"))
                hz = float(doc.get("median_f0_hz") or 0.0)
                if math.isfinite(hz) and 40.0 <= hz <= 800.0:
                    return hz
            except Exception:
                pass
            if key == DEFAULT_FEMALE_VOICE_ID:
                return 248.6
            return 135.0
        if speaker_wav_16k is not None and len(speaker_wav_16k) >= 4 * WAVLM_HOP_SAMPLES:
            try:
                from m33_onnx_runtime import extract_m33_wide_f0_np

                length = 10 * SAMPLE_RATE_16K
                start = max(0, (len(speaker_wav_16k) - length) // 2)
                clip = np.ascontiguousarray(speaker_wav_16k[start : start + length], dtype=np.float32)
                f0_hz, vm = extract_m33_wide_f0_np(clip)
                valid = f0_hz[(vm > 0.5) & (f0_hz > 40.0) & (f0_hz < 900.0)]
                if len(valid) >= 3:
                    return float(np.median(valid))
            except Exception:
                pass
        return None

    def _synthesize_neural(
        self,
        m27_50hz_dpa: np.ndarray,
        speaker_wav_16k: Optional[np.ndarray],
        device: str,
        *,
        audio_gain: str | None = None,
        voice_profile: Optional[str] = None,
        m33_phys_50hz: Optional[np.ndarray] = None,
        m33_f0_hz: Optional[np.ndarray] = None,
        m33_voiced: Optional[np.ndarray] = None,
        match_speaker_f0: bool = False,
    ) -> Tuple[bytes, str]:
        self.ensure_tt3_imports()
        from kf_ipa_synth.m27_contract import normalize_m27
        from m33_onnx_runtime import normalize_m33

        m27_work = m27_50hz_dpa.astype(np.float32).copy()
        f0_work = np.asarray(m33_f0_hz, dtype=np.float32).reshape(-1).copy() if m33_f0_hz is not None else None
        v_work = np.asarray(m33_voiced, dtype=np.float32).reshape(-1).copy() if m33_voiced is not None else None

        if match_speaker_f0 and (voice_profile or speaker_wav_16k is not None):
            tgt_med = self._resolve_target_speaker_median_f0(voice_profile, speaker_wav_16k)
            if tgt_med is not None:
                src_f0_ref = f0_work if f0_work is not None else m27_work[:, 17]
                if v_work is not None:
                    src_v_mask = (v_work > 0.5) & (src_f0_ref > 40.0) & (src_f0_ref < 900.0)
                else:
                    src_v_mask = (m27_work[:, 18] > 120.0) & (m27_work[:, 23] > 0.15) & (src_f0_ref > 40.0) & (src_f0_ref < 900.0)
                valid_src = src_f0_ref[src_v_mask]
                if len(valid_src) >= 3:
                    src_med = float(np.median(valid_src))
                    if src_med > 40.0:
                        ratio = float(np.clip(tgt_med / src_med, 0.50, 2.25))
                        if abs(ratio - 1.0) > 0.03:
                            m27_work[:, 17] = np.clip(m27_work[:, 17] * ratio, 20.0, 3200.0)
                            if f0_work is not None:
                                f0_work = np.where(f0_work > 1.0, np.clip(f0_work * ratio, 20.0, 3200.0), f0_work).astype(np.float32)

        m27_norm = normalize_m27(m27_work)
        m33_norm_full = normalize_m33(m33_phys_50hz) if m33_phys_50hz is not None else None
        with self._vocoder_lock:
            s5, actual = self._load_tract2vox(device)
            if speaker_wav_16k is None:
                e_spk = self._preview_timbre(s5, profile_id=voice_profile)
            else:
                length = 10 * SAMPLE_RATE_16K
                start = max(0, (len(speaker_wav_16k) - length) // 2)
                clip = np.ascontiguousarray(speaker_wav_16k[start : start + length], dtype=np.float32)
                emb, _ = extract_speaker_embedding(clip, device=actual)
                e_spk = emb[None, :]
            chunk_gen = s5.get("chunk_gen")
            if callable(chunk_gen):
                wav_nat, st = chunk_gen(
                    m27_norm[None, :, :],
                    e_spk,
                    m27_phys_dpa=m27_work,
                    m33_norm_full=m33_norm_full,
                    f0_hz_full=f0_work,
                    voiced_full=v_work,
                    return_native_sr=True,
                )
                wav_f64 = np.asarray(wav_nat, dtype=np.float64).reshape(-1)
                out_sr = int(st.get("sample_rate_hz", SAMPLE_RATE_16K))
            else:
                wav_f64 = np.asarray(s5["gen"](m27_norm[None, :, :], e_spk)).reshape(-1).astype(np.float64)
                out_sr = SAMPLE_RATE_16K
        hop = out_sr // CONTROL_HZ_50
        expected = len(m27_work) * hop
        audio = finish_synthesis(wav_f64, m27_work[:, 18] / 10.0, hop, expected, out_sr)
        return pcm_float_to_wav_bytes(apply_synthesis_gain(audio, audio_gain), out_sr), actual

    def _resolve_dense_m33_arrays(
        self,
        payload: Dict[str, Any],
        rows_50: np.ndarray,
        count: int,
        factor: int,
        lead_n: int,
        tail_n: int,
        *,
        sync_tract17: bool = False,
    ) -> Tuple[Optional[np.ndarray], Optional[np.ndarray], Optional[np.ndarray]]:
        """Resolve native 33D M33 controls from either IPA2Tract-Lite (`_m33_50hz_phys`) or reconstructed reference (`reference_m33_phys_50hz`)."""
        raw_m33_phys = payload.get("_m33_50hz_phys")
        raw_m33_f0 = payload.get("_m33_50hz_f0")
        raw_m33_voiced = payload.get("_m33_50hz_voiced")
        from_reference = False

        if raw_m33_phys is None and payload.get("reference_m33_phys_50hz") is not None:
            cand_ref = payload.get("reference_m33_phys_50hz")
            if isinstance(cand_ref, list) and len(cand_ref) == len(rows_50):
                try:
                    cand_arr = np.asarray(cand_ref, dtype=np.float32)
                    if cand_arr.ndim == 2 and cand_arr.shape == (len(rows_50), 33) and np.all(np.isfinite(cand_arr)):
                        raw_m33_phys = cand_arr.copy()
                        from_reference = True
                        cand_f0 = payload.get("reference_m33_f0_hz")
                        if isinstance(cand_f0, list) and len(cand_f0) == len(rows_50):
                            f0_arr_c = np.asarray(cand_f0, dtype=np.float32).reshape(-1)
                            if np.all(np.isfinite(f0_arr_c)):
                                raw_m33_f0 = f0_arr_c
                        cand_v = payload.get("reference_m33_voiced")
                        if isinstance(cand_v, list) and len(cand_v) == len(rows_50):
                            v_arr_c = np.asarray(cand_v, dtype=np.float32).reshape(-1)
                            if np.all(np.isfinite(v_arr_c)):
                                raw_m33_voiced = np.clip(v_arr_c, 0.0, 1.0)
                except Exception:
                    raw_m33_phys = None

        if raw_m33_phys is None or len(raw_m33_phys) != len(rows_50):
            return None, None, None

        from m33_onnx_runtime import M33_MAX, M33_MIN, m27_dpa_to_m33_phys, normalize_m33

        m33_core = np.asarray(raw_m33_phys, dtype=np.float32).copy()
        if from_reference:
            centers = np.minimum(count - 1, np.arange(len(rows_50)) * factor + factor // 2)
            pr_locks = payload.get("pressure_locks")
            if isinstance(pr_locks, list) and len(pr_locks) == count:
                pr_l_50 = np.asarray(pr_locks, dtype=bool)[centers]
                if np.any(pr_l_50):
                    m33_core[pr_l_50, 20] = np.clip(rows_50[pr_l_50, 18] / 10.0, 0.0, 1600.0).astype(np.float32)
            vo_locks = payload.get("phonation_locks")
            if isinstance(vo_locks, list) and len(vo_locks) == count:
                vo_l_50 = np.asarray(vo_locks, dtype=bool)[centers]
                if np.any(vo_l_50):
                    vo_m33, _, vo_v = m27_dpa_to_m33_phys(rows_50[vo_l_50])
                    m33_core[vo_l_50, 20:33] = vo_m33[:, 20:33]
                    if raw_m33_voiced is not None:
                        raw_m33_voiced = np.asarray(raw_m33_voiced, dtype=np.float32).copy()
                        raw_m33_voiced[vo_l_50] = vo_v
            raw_voqs_s14 = payload.get("voqs_m33_source14_50hz")
            if raw_voqs_s14 is not None:
                s14_arr, s14_mask, s14_err = validate_voqs_m33_source14_50hz(raw_voqs_s14, len(rows_50))
                if s14_err is None and s14_arr is not None and s14_mask is not None and np.any(s14_mask):
                    m33_core[s14_mask, 20:33] = s14_arr[s14_mask, :13]
                    m33_core[s14_mask, 19] = s14_arr[s14_mask, 13]
                    ra_s14 = s14_arr[s14_mask, 5]
                    pr_s14 = s14_arr[s14_mask, 0]
                    v_s14 = np.where(
                        (pr_s14 <= 30.0) | (ra_s14 <= 0.0),
                        np.float32(0.0),
                        np.where(ra_s14 < 0.08, ra_s14 / np.float32(0.08), np.float32(1.0)),
                    ).astype(np.float32)
                    if raw_m33_voiced is None:
                        raw_m33_voiced = ((rows_50[:, 18] > 50.0) & (rows_50[:, 23] > 0.12)).astype(np.float32)
                    else:
                        raw_m33_voiced = np.asarray(raw_m33_voiced, dtype=np.float32).copy()
                    raw_m33_voiced[s14_mask] = v_s14
            raw_voqs_hy = payload.get("voqs_hy_delta_50hz")
            if raw_voqs_hy is not None:
                hy_arr, hy_err = validate_voqs_hy_delta_50hz(raw_voqs_hy, len(rows_50))
                if hy_err is None and hy_arr is not None and np.any(np.abs(hy_arr) > 1e-4):
                    active_hy = (rows_50[:, 18] > 0.0) & (np.abs(hy_arr) > 1e-4)
                    m33_core[active_hy, 1] = np.clip(m33_core[active_hy, 1] + hy_arr[active_hy], M33_MIN[1], M33_MAX[1])
            if sync_tract17:
                m33_core[:, :17] = rows_50[:, :17].astype(np.float32)
            zero_pr_50 = rows_50[:, 18] <= 0.0
            if np.any(zero_pr_50):
                m33_core[zero_pr_50, 20] = 0.0
                m33_core[zero_pr_50, 30] = 0.0
            m33_core = np.clip(m33_core, M33_MIN, M33_MAX).astype(np.float32)

        f0_core = np.asarray(raw_m33_f0 if raw_m33_f0 is not None else rows_50[:, 17], dtype=np.float32).reshape(-1)
        v_core = np.asarray(
            raw_m33_voiced
            if raw_m33_voiced is not None
            else ((rows_50[:, 18] > 50.0) & (rows_50[:, 23] > 0.12)),
            dtype=np.float32,
        ).reshape(-1)
        if from_reference:
            v_core = np.where(rows_50[:, 18] <= 0.0, 0.0, v_core).astype(np.float32)
            raw_voqs_s14_ref = payload.get("voqs_m33_source14_50hz")
            if raw_voqs_s14_ref is not None:
                _, s14_mask_ref, s14_err_ref = validate_voqs_m33_source14_50hz(raw_voqs_s14_ref, len(rows_50))
                if s14_err_ref is None and s14_mask_ref is not None:
                    creak_ref_mask = s14_mask_ref & (rows_50[:, 18] > 0.0) & (m33_core[:, 27] > 0.08)
                    if np.any(creak_ref_mask):
                        from m33_voice_morph import apply_creak_irregularity_to_synthesis_50hz

                        m33_core, f0_core = apply_creak_irregularity_to_synthesis_50hz(
                            m33_core, f0_core, v_core, creak_ref_mask, fps=50.0,
                        )
        m33_lead = np.repeat(m33_core[:1], lead_n, axis=0)
        m33_tail = np.repeat(m33_core[-1:], tail_n, axis=0)
        m33_lead[:, 20] = m33_tail[:, 20] = 0.0
        m33_lead[:, 30] = m33_tail[:, 30] = 0.0
        m33_norm_full = normalize_m33(np.concatenate((m33_lead, m33_core, m33_tail), axis=0))
        f0_hz_full = np.concatenate((np.repeat(f0_core[:1], lead_n), f0_core, np.repeat(f0_core[-1:], tail_n))).astype(np.float32)
        voiced_full = np.concatenate((np.zeros(lead_n, dtype=np.float32), v_core, np.zeros(tail_n, dtype=np.float32))).astype(np.float32)
        return m33_norm_full, f0_hz_full, voiced_full

    def synthesize_dense_neural(self, payload: Dict[str, Any], predicted_rows: Optional[np.ndarray] = None) -> Dict[str, Any]:
        """Decode the shared VTL control timeline with the local Tract2Vox-Lite ONNX neural vocoder."""
        speaker = payload.get("speaker", "JD2")
        if speaker not in ("JD2", "JD2-2D"):
            return validation_error(
                "speaker",
                "Tract2Vox-Lite 使用 JD2 构型与默认讲解音色。W02 或 M01 请选物理合成。",
                "unsupported_geometry",
            )
        step_hz = payload.get("step_hz", 200)
        if type(step_hz) is not int or step_hz not in (50, 100, 200):
            return validation_error("step_hz", "Tract2Vox-Lite 接收 50、100 或 200 Hz 的控制轨")

        f0_raw = payload.get("f0_hz")
        if not isinstance(f0_raw, list):
            return validation_error("f0_hz", "控制轨须包含 f0_hz 数值数组")
        count = len(f0_raw)
        max_frames = 60 * step_hz
        if count < 1:
            return out_of_range_error("f0_hz.length", count, 1, max_frames, "frames", "Tract2Vox-Lite 神经合成控制轨为空（0 帧），请先选择非空音段")
        if count > max_frames:
            return out_of_range_error(
                "f0_hz.length", count, 1, max_frames, "frames",
                f"单次 Tract2Vox-Lite 神经合成超出 60 秒单窗上限（当前 {count} 帧 @ {step_hz} Hz，约 {count / step_hz:.1f} 秒；上限 {max_frames} 帧）。请缩短片段、框选较短范围或由工作台自动分段合成。",
            )

        f0, err = validate_positive_series("f0_hz", f0_raw, count, "Hz")
        if err:
            return err
        pressure, err = validate_scalar_series("pressure_pa", payload.get("pressure_pa"), count, 0.0, 1600.0, "Pa")
        if err:
            return err
        tract, err = validate_tract19_frames(payload.get("tract_frames"), field="tract_frames", expected_len=count)
        if err:
            return err
        glottis, err = validate_glottis_frames(payload.get("glottis_frames"), count, field="glottis_frames")
        if err:
            return err
        assert f0 is not None and pressure is not None and tract is not None and glottis is not None

        if glottis.shape[1] == 7:
            shimmer_raw = payload.get("shimmer", 0.0)
            err = validate_scalar_range("shimmer", shimmer_raw, 0.0, 100.0, "%")
            if err:
                return err
            glottis = np.column_stack((glottis, np.full(count, float(shimmer_raw))))

        if payload.get("lip_width_frames") is not None:
            _, err = validate_scalar_series("lip_width_frames", payload["lip_width_frames"], count, 0.55, 1.6, "ratio")
            if err:
                return err
        if payload.get("larynx_height_frames") is not None:
            _, err = validate_scalar_series("larynx_height_frames", payload["larynx_height_frames"], count, -1.0, 1.0, "cm")
            if err:
                return err
        if payload.get("tongue_shape_frames") is not None:
            err = validate_shape_frames(payload["tongue_shape_frames"], count, field="tongue_shape_frames")
            if err:
                return err
        if payload.get("lip_shape_frames") is not None:
            err = validate_shape_frames(payload["lip_shape_frames"], count, field="lip_shape_frames")
            if err:
                return err
        expected_50_len = (count + (step_hz // 50) - 1) // (step_hz // 50)
        if payload.get("voqs_m33_source14_50hz") is not None:
            _, _, err = validate_voqs_m33_source14_50hz(payload["voqs_m33_source14_50hz"], expected_50_len)
            if err:
                return err
        if payload.get("voqs_hy_delta_50hz") is not None:
            _, err = validate_voqs_hy_delta_50hz(payload["voqs_hy_delta_50hz"], expected_50_len)
            if err:
                return err
        timbre_anchor, err = validate_timbre_anchor(payload.get("timbre_anchor"))
        if err:
            return err

        extras = stage5_geometry_extras(payload)
        if extras and predicted_rows is None:
            first = extras[0]
            where = f"第 {first['frame']} 帧的 " if first["frame"] is not None else ""
            return validation_error(
                first["field"],
                f"Tract2Vox-Lite 的 M27 控制不含唇宽、喉位、舌面/唇形局部偏移与手动舌根通道；"
                f"{where}{first['field']} 为非默认值。请开启 IPA2Tract 协同构音或改用 VTL 物理合成。",
                "unsupported_geometry",
            )

        step_samples = SAMPLE_RATE_48K // step_hz
        sample_count = payload.get("sample_count", count * step_samples)
        if type(sample_count) is not int or not (count - 1) * step_samples < sample_count <= count * step_samples:
            return out_of_range_error("sample_count", sample_count, (count - 1) * step_samples + 1, count * step_samples, "samples")

        device = payload.get("device", "cpu")
        dev_err = self._validate_requested_device(device)
        if dev_err:
            return dev_err

        raw_spk_b64 = payload.get("speaker_wav_base64")
        if raw_spk_b64 is None:
            raw_spk_b64 = payload.get("speaker_ref_wav_base64")
        if raw_spk_b64 is not None and not isinstance(raw_spk_b64, str):
            return validation_error("speaker_wav_base64", "speaker_wav_base64 须为 Base64 WAV 字符串")
        custom_spk_b64 = raw_spk_b64.strip() if isinstance(raw_spk_b64, str) else ""

        raw_spans = payload.get("segment_edits") or (payload.get("articulation_spans") if predicted_rows is None else None)
        if isinstance(raw_spans, list):
            from bell_overlay import apply_keyframe_bell_overlays_tract19

            tract_mod, bell_err = apply_keyframe_bell_overlays_tract19(
                tract, raw_spans, field_prefix="segment_edits" if "segment_edits" in payload else "articulation_spans",
            )
            if bell_err:
                return bell_err
            assert tract_mod is not None
            tract = tract_mod

        rows = np.column_stack((tract[:, _TRACT_17_TO_19_IDX], f0, pressure * 10.0, glottis))
        factor = step_hz // CONTROL_HZ_50
        target_count = (count + factor - 1) // factor
        missing = target_count * factor - count
        if missing:
            rows = np.pad(rows, ((0, missing), (0, 0)), mode="edge")
        grouped = rows.reshape(target_count, factor, 27)
        rows_50 = grouped.mean(axis=1)
        rows_50[:, 18] = np.median(grouped[:, :, 18], axis=1)
        if predicted_rows is not None:
            rows_50 = predicted_rows
        else:
            spans = payload.get("articulation_spans")
            if isinstance(spans, list):
                centers = np.minimum(count - 1, np.arange(target_count) * factor + factor // 2)
                protected = np.zeros(target_count, dtype=bool)
                for span in spans:
                    if isinstance(span, dict) and span.get("phase") == "silence":
                        lo, hi = span.get("start_frame"), span.get("end_frame")
                        if type(lo) is int and type(hi) is int:
                            protected |= (centers >= lo) & (centers < hi)
                preserve_stop_transients(rows_50, rows[:count], spans, factor, protected)
            neural_trill_spans = _parse_neural_trill_spans(payload, count, step_hz)
            if neural_trill_spans:
                rows_50 = apply_trill_to_m27(rows_50, neural_trill_spans, 50.0, modulate_aerodynamics_50hz=True)
            elif factor > 1:
                for ctl_col in (5, 6, 11):
                    ptp = np.ptp(grouped[:, :, ctl_col], axis=1)
                    osc = np.flatnonzero(ptp >= 0.25)
                    if osc.size >= 3:
                        for k_idx, g_idx in enumerate(osc):
                            rows_50[g_idx, ctl_col] = (
                                np.max(grouped[g_idx, :, ctl_col]) if k_idx % 2 == 0 else np.min(grouped[g_idx, :, ctl_col])
                            )

        lead = np.repeat(rows_50[:1], 4, axis=0)
        tail = np.repeat(rows_50[-1:], 4, axis=0)
        lead[:, 18] = tail[:, 18] = 0.0
        controls = np.concatenate((lead, rows_50, tail)).astype(np.float32)

        m33_norm_full, f0_hz_full, voiced_full = self._resolve_dense_m33_arrays(
            payload,
            rows_50,
            count,
            factor,
            len(lead),
            len(tail),
            sync_tract17=isinstance(raw_spans, list),
        )

        self.ensure_tt3_imports()
        from kf_ipa_synth.m27_contract import normalize_m27
        from scipy.signal import resample_poly

        before = time.perf_counter()
        chunk_stats: Optional[Dict[str, Any]] = None
        shifted_spans: Optional[List[Dict[str, Any]]] = None
        raw_art_spans = payload.get("articulation_spans")
        if isinstance(raw_art_spans, list) and raw_art_spans:
            lead_in_step = len(lead) * factor
            shifted_spans = []
            for sp in raw_art_spans:
                if isinstance(sp, dict) and type(sp.get("start_frame")) is int and type(sp.get("end_frame")) is int:
                    shifted_spans.append({
                        **sp,
                        "start_frame": sp["start_frame"] + lead_in_step,
                        "end_frame": sp["end_frame"] + lead_in_step,
                    })
        req_profile = str(payload.get("speaker_profile") or "").strip() or None
        effective_profile = req_profile if req_profile in BUILTIN_VOICE_PROFILES else DEFAULT_VOICE_ID
        try:
            with self._vocoder_lock:
                models, actual = self._load_tract2vox(str(device))
            e_spk = (
                self._resolve_custom_timbre(models, custom_spk_b64, field="speaker_wav_base64")
                if custom_spk_b64
                else self._preview_timbre(models, profile_id=effective_profile)
            )
            inputs = normalize_m27(controls)[None, :, :]
            chunk_gen = models.get("chunk_gen")
            with self._vocoder_lock:
                if callable(chunk_gen):
                    generated, chunk_stats = chunk_gen(
                        inputs,
                        e_spk,
                        m27_phys_dpa=controls,
                        m33_norm_full=m33_norm_full,
                        f0_hz_full=f0_hz_full,
                        voiced_full=voiced_full,
                        return_native_sr=True,
                        articulation_spans=shifted_spans,
                        step_hz=step_hz,
                        timbre_anchor=timbre_anchor,
                    )
                else:
                    generated = np.asarray(models["gen"](inputs, e_spk)).reshape(-1)
        except M27InputError as exc:
            return {"ok": False, "error": exc.detail}
        except ModelUnloadedError as exc:
            return {"ok": False, "error": {"code": exc.code, "model": exc.model_name, "hint": exc.hint}}
        gen_sr = int((chunk_stats or {}).get("sample_rate_hz", SAMPLE_RATE_16K))
        up_ratio = 2 if gen_sr == 24000 else 3
        audio = resample_poly(generated, up_ratio, 1)
        cropped = audio[len(lead) * SAMPLES_PER_FRAME_48K:]
        audio = finish_synthesis(cropped, pressure, step_samples, sample_count)
        wav = pcm_float_to_wav_bytes(apply_synthesis_gain(audio, payload.get("audio_gain")), SAMPLE_RATE_48K)
        result: Dict[str, Any] = {
            "ok": True,
            "wav_base64": base64.b64encode(wav).decode("ascii"),
            "duration_s": sample_count / SAMPLE_RATE_48K,
            "sample_rate_hz": SAMPLE_RATE_48K,
            "num_frames": count,
            "speaker": speaker,
            "device_effective": "cuda" if "cuda" in actual else "cpu",
            "model_ms": round((time.perf_counter() - before) * 1000),
            "source_badge": "Tract2Vox-Lite · 自定义音色" if custom_spk_b64 else "Tract2Vox-Lite 神经声码器",
            "synth_mode": "neural",
            "voice_profile": "custom-reference" if custom_spk_b64 else effective_profile,
        }
        if chunk_stats is not None:
            result["chunk_stats"] = chunk_stats
        if extras:
            result["ignored_geometry_fields"] = sorted({item["field"] for item in extras})
        if payload.get("return_control_track"):
            control_rows = rows_50.copy()
            control_rows[:, 18] /= 10.0
            result["m27_control_50hz_pa"] = control_rows.tolist()
            vis_tract = payload.get("_visual_tract19_50hz")
            if vis_tract is not None and len(vis_tract) == len(control_rows):
                result["tract_control_50hz"] = np.round(np.asarray(vis_tract, dtype=np.float64), 6).tolist()
            vis_lh = payload.get("_visual_larynx_height_50hz")
            if vis_lh is not None and len(vis_lh) == len(control_rows):
                lh_arr = np.asarray(vis_lh, dtype=np.float64).reshape(-1)
                if float(np.max(np.abs(lh_arr))) > 1e-3:
                    result["tract_larynx_height_50hz"] = np.round(lh_arr, 5).tolist()
            vis_mr = payload.get("_visual_manual_root_50hz")
            if vis_mr is not None and len(vis_mr) == len(control_rows):
                mr_arr = np.asarray(vis_mr, dtype=bool).reshape(-1)
                if bool(np.any(mr_arr)):
                    result["tract_manual_root_50hz"] = [bool(v) for v in mr_arr]
        return result

    def synthesize_dense_neural_stream(self, payload: Dict[str, Any], predicted_rows: Optional[np.ndarray] = None):
        """Yield streaming metadata + 48 kHz PCM chunks for immediate first-chunk playback & parallel follow-up."""
        speaker = payload.get("speaker", "JD2")
        if speaker not in ("JD2", "JD2-2D"):
            yield {"ok": False, "error": validation_error(
                "speaker",
                "Tract2Vox-Lite 使用 JD2 构型与默认讲解音色。W02 或 M01 请选物理合成。",
                "unsupported_geometry",
            )["error"]}
            return
        step_hz = payload.get("step_hz", 200)
        if type(step_hz) is not int or step_hz not in (50, 100, 200):
            yield validation_error("step_hz", "Tract2Vox-Lite 接收 50、100 或 200 Hz 的控制轨")
            return
        f0_raw = payload.get("f0_hz")
        if not isinstance(f0_raw, list):
            yield validation_error("f0_hz", "控制轨须包含 f0_hz 数值数组")
            return
        count = len(f0_raw)
        max_frames = 60 * step_hz
        if count < 1:
            yield out_of_range_error("f0_hz.length", count, 1, max_frames, "frames", "Tract2Vox-Lite 神经合成控制轨为空（0 帧），请先选择非空音段")
            return
        if count > max_frames:
            yield out_of_range_error(
                "f0_hz.length", count, 1, max_frames, "frames",
                f"单次 Tract2Vox-Lite 神经合成超出 60 秒单窗上限（当前 {count} 帧 @ {step_hz} Hz，约 {count / step_hz:.1f} 秒；上限 {max_frames} 帧）。请缩短片段、框选较短范围或由工作台自动分段合成。",
            )
            return
        f0, err = validate_positive_series("f0_hz", f0_raw, count, "Hz")
        if err:
            yield err
            return
        pressure, err = validate_scalar_series("pressure_pa", payload.get("pressure_pa"), count, 0.0, 1600.0, "Pa")
        if err:
            yield err
            return
        tract, err = validate_tract19_frames(payload.get("tract_frames"), field="tract_frames", expected_len=count)
        if err:
            yield err
            return
        glottis, err = validate_glottis_frames(payload.get("glottis_frames"), count, field="glottis_frames")
        if err:
            yield err
            return
        assert f0 is not None and pressure is not None and tract is not None and glottis is not None
        if glottis.shape[1] == 7:
            shimmer_raw = payload.get("shimmer", 0.0)
            err = validate_scalar_range("shimmer", shimmer_raw, 0.0, 100.0, "%")
            if err:
                yield err
                return
            glottis = np.column_stack((glottis, np.full(count, float(shimmer_raw))))
        if payload.get("lip_width_frames") is not None:
            _, err = validate_scalar_series("lip_width_frames", payload["lip_width_frames"], count, 0.55, 1.6, "ratio")
            if err:
                yield err
                return
        if payload.get("larynx_height_frames") is not None:
            _, err = validate_scalar_series("larynx_height_frames", payload["larynx_height_frames"], count, -1.0, 1.0, "cm")
            if err:
                yield err
                return
        if payload.get("tongue_shape_frames") is not None:
            err = validate_shape_frames(payload["tongue_shape_frames"], count, field="tongue_shape_frames")
            if err:
                yield err
                return
        if payload.get("lip_shape_frames") is not None:
            err = validate_shape_frames(payload["lip_shape_frames"], count, field="lip_shape_frames")
            if err:
                yield err
                return
        expected_50_len = (count + (step_hz // 50) - 1) // (step_hz // 50)
        if payload.get("voqs_m33_source14_50hz") is not None:
            _, _, err = validate_voqs_m33_source14_50hz(payload["voqs_m33_source14_50hz"], expected_50_len)
            if err:
                yield err
                return
        if payload.get("voqs_hy_delta_50hz") is not None:
            _, err = validate_voqs_hy_delta_50hz(payload["voqs_hy_delta_50hz"], expected_50_len)
            if err:
                yield err
                return
        timbre_anchor, err = validate_timbre_anchor(payload.get("timbre_anchor"))
        if err:
            yield err
            return
        extras = stage5_geometry_extras(payload)
        if extras and predicted_rows is None:
            first = extras[0]
            where = f"第 {first['frame']} 帧的 " if first["frame"] is not None else ""
            yield validation_error(
                first["field"],
                f"Tract2Vox-Lite 的 M27 控制不含唇宽、喉位、舌面/唇形局部偏移与手动舌根通道；"
                f"{where}{first['field']} 为非默认值。请开启 IPA2Tract 协同构音或改用 VTL 物理合成。",
                "unsupported_geometry",
            )
            return
        step_samples = SAMPLE_RATE_48K // step_hz
        sample_count = payload.get("sample_count", count * step_samples)
        if type(sample_count) is not int or not (count - 1) * step_samples < sample_count <= count * step_samples:
            yield out_of_range_error("sample_count", sample_count, (count - 1) * step_samples + 1, count * step_samples, "samples")
            return
        device = payload.get("device", "cpu")
        dev_err = self._validate_requested_device(device)
        if dev_err:
            yield dev_err
            return
        raw_spk_b64 = payload.get("speaker_wav_base64")
        if raw_spk_b64 is None:
            raw_spk_b64 = payload.get("speaker_ref_wav_base64")
        if raw_spk_b64 is not None and not isinstance(raw_spk_b64, str):
            yield validation_error("speaker_wav_base64", "speaker_wav_base64 须为 Base64 WAV 字符串")
            return
        custom_spk_b64 = raw_spk_b64.strip() if isinstance(raw_spk_b64, str) else ""

        raw_spans = payload.get("segment_edits") or (payload.get("articulation_spans") if predicted_rows is None else None)
        if isinstance(raw_spans, list):
            from bell_overlay import apply_keyframe_bell_overlays_tract19

            tract_mod, bell_err = apply_keyframe_bell_overlays_tract19(
                tract, raw_spans, field_prefix="segment_edits" if "segment_edits" in payload else "articulation_spans",
            )
            if bell_err:
                yield bell_err
                return
            assert tract_mod is not None
            tract = tract_mod

        rows = np.column_stack((tract[:, _TRACT_17_TO_19_IDX], f0, pressure * 10.0, glottis))
        factor = step_hz // CONTROL_HZ_50
        target_count = (count + factor - 1) // factor
        missing = target_count * factor - count
        if missing:
            rows = np.pad(rows, ((0, missing), (0, 0)), mode="edge")
        grouped = rows.reshape(target_count, factor, 27)
        rows_50 = grouped.mean(axis=1)
        rows_50[:, 18] = np.median(grouped[:, :, 18], axis=1)
        if predicted_rows is not None:
            rows_50 = predicted_rows
        else:
            spans = payload.get("articulation_spans")
            if isinstance(spans, list):
                centers = np.minimum(count - 1, np.arange(target_count) * factor + factor // 2)
                protected = np.zeros(target_count, dtype=bool)
                for span in spans:
                    if isinstance(span, dict) and span.get("phase") == "silence":
                        lo, hi = span.get("start_frame"), span.get("end_frame")
                        if type(lo) is int and type(hi) is int:
                            protected |= (centers >= lo) & (centers < hi)
                preserve_stop_transients(rows_50, rows[:count], spans, factor, protected)
            neural_trill_spans = _parse_neural_trill_spans(payload, count, step_hz)
            if neural_trill_spans:
                rows_50 = apply_trill_to_m27(rows_50, neural_trill_spans, 50.0, modulate_aerodynamics_50hz=True)
            elif factor > 1:
                for ctl_col in (5, 6, 11):
                    ptp = np.ptp(grouped[:, :, ctl_col], axis=1)
                    osc = np.flatnonzero(ptp >= 0.25)
                    if osc.size >= 3:
                        for k_idx, g_idx in enumerate(osc):
                            rows_50[g_idx, ctl_col] = (
                                np.max(grouped[g_idx, :, ctl_col]) if k_idx % 2 == 0 else np.min(grouped[g_idx, :, ctl_col])
                            )

        lead_n = 4
        tail_n = 4
        lead = np.repeat(rows_50[:1], lead_n, axis=0)
        tail = np.repeat(rows_50[-1:], tail_n, axis=0)
        lead[:, 18] = tail[:, 18] = 0.0
        controls = np.concatenate((lead, rows_50, tail)).astype(np.float32)

        self.ensure_tt3_imports()
        from audio_transitions import _high_pass
        from kf_ipa_synth.m27_contract import normalize_m27
        from scipy.signal import sosfilt
        from chunked_synthesis import STREAM_OVERLAP_SAMPLES_48K, iter_tract2vox_chunks_48k_stream
        from dense_channel import MIN_NORMALIZE_PEAK, _soft_limit_audio

        audio_gain_mode = payload.get("audio_gain")
        if audio_gain_mode is not None and audio_gain_mode not in ("peak", "original"):
            yield validation_error("audio_gain", "audio_gain 须为 'peak' 或 'original'")
            return

        req_profile = str(payload.get("speaker_profile") or "").strip() or None
        effective_profile = req_profile if req_profile in BUILTIN_VOICE_PROFILES else DEFAULT_VOICE_ID
        before = time.perf_counter()
        try:
            with self._vocoder_lock:
                models, actual = self._load_tract2vox(str(device))
            e_spk = (
                self._resolve_custom_timbre(models, custom_spk_b64, field="speaker_wav_base64")
                if custom_spk_b64
                else self._preview_timbre(models, profile_id=effective_profile)
            )
        except M27InputError as exc:
            yield {"ok": False, "error": exc.detail}
            return
        except ModelUnloadedError as exc:
            yield {"ok": False, "error": {"code": exc.code, "model": exc.model_name, "hint": exc.hint}}
            return

        inputs = normalize_m27(controls)[None, :, :]
        art_spans = payload.get("articulation_spans") if isinstance(payload.get("articulation_spans"), list) else None
        stream_m33_norm, stream_f0_hz, stream_voiced = self._resolve_dense_m33_arrays(
            payload,
            rows_50,
            count,
            factor,
            lead_n,
            tail_n,
            sync_tract17=isinstance(raw_spans, list),
        )

        stream_iter = iter_tract2vox_chunks_48k_stream(
            inputs,
            e_spk,
            m27_phys_dpa=rows_50,
            m33_norm_full=stream_m33_norm,
            f0_hz_full=stream_f0_hz,
            voiced_full=stream_voiced,
            lead_frames=lead_n,
            tail_frames=tail_n,
            sample_count_48k=sample_count,
            articulation_spans=art_spans,
            step_hz=step_hz,
            device=actual,
            timbre_anchor=timbre_anchor,
        )

        # Build per-sample silence gate envelope from pressure_pa so silent pauses stay dead-quiet
        pr_samples = np.repeat(pressure.astype(np.float32), step_samples)[:sample_count]
        if len(pr_samples) < sample_count:
            pr_samples = np.pad(pr_samples, (0, sample_count - len(pr_samples)), mode="edge")
        gate = np.clip((pr_samples - 2.0) / 18.0, 0.0, 1.0)
        # Smooth 4 ms moving average on gate to avoid clicks
        if len(gate) >= 192:
            k_win = np.ones(192, dtype=np.float32) / 192.0
            gate = np.convolve(gate, k_win, mode="same").astype(np.float32)

        cache_hits = 0
        total_chunks = 0
        parallel_workers = 1
        meta_base: Dict[str, Any] = {
            "ok": True,
            "type": "meta",
            "sample_rate_hz": SAMPLE_RATE_48K,
            "total_samples": sample_count,
            "duration_s": sample_count / SAMPLE_RATE_48K,
            "num_frames": count,
            "speaker": speaker,
            "device_effective": "cuda" if "cuda" in actual else "cpu",
            "source_badge": "Tract2Vox-Lite · 自定义音色" if custom_spk_b64 else "Tract2Vox-Lite 神经声码器",
            "synth_mode": "neural",
            "voice_profile": "custom-reference" if custom_spk_b64 else effective_profile,
        }
        if extras:
            meta_base["ignored_geometry_fields"] = sorted({item["field"] for item in extras})
        if payload.get("return_control_track"):
            control_rows = rows_50.copy()
            control_rows[:, 18] /= 10.0
            meta_base["m27_control_50hz_pa"] = control_rows.tolist()
            vis_tract = payload.get("_visual_tract19_50hz")
            if vis_tract is not None and len(vis_tract) == len(control_rows):
                meta_base["tract_control_50hz"] = np.round(np.asarray(vis_tract, dtype=np.float64), 6).tolist()
            vis_lh = payload.get("_visual_larynx_height_50hz")
            if vis_lh is not None and len(vis_lh) == len(control_rows):
                lh_arr = np.asarray(vis_lh, dtype=np.float64).reshape(-1)
                if float(np.max(np.abs(lh_arr))) > 1e-3:
                    meta_base["tract_larynx_height_50hz"] = np.round(lh_arr, 5).tolist()
            vis_mr = payload.get("_visual_manual_root_50hz")
            if vis_mr is not None and len(vis_mr) == len(control_rows):
                mr_arr = np.asarray(vis_mr, dtype=bool).reshape(-1)
                if bool(np.any(mr_arr)):
                    meta_base["tract_manual_root_50hz"] = [bool(v) for v in mr_arr]

        sos_hpf = _high_pass(SAMPLE_RATE_48K)
        hpf_zi = np.zeros((sos_hpf.shape[0], 2), dtype=np.float64)
        hpf_tail_zi: Optional[np.ndarray] = None
        hpf_tail_start = -1
        stream_gain: Optional[float] = None
        for evt in stream_iter:
            if evt["type"] == "plan":
                total_chunks = int(evt["total_chunks"])
                parallel_workers = int(evt["parallel_workers"])
                yield {
                    **meta_base,
                    "total_chunks": total_chunks,
                    "parallel_workers": parallel_workers,
                    "cut_reasons": evt.get("cut_reasons", []),
                }
                continue
            if evt["type"] == "chunk":
                seg = np.asarray(evt["audio_48k"], dtype=np.float64)
                s_start = int(evt["start_sample"])
                s_end = min(sample_count, s_start + len(seg))
                n_valid = max(0, s_end - s_start)
                if n_valid == 0:
                    continue
                seg_raw = seg[:n_valid]
                overlap_eff = min(max(0, int(evt["overlap_left_samples"])), n_valid)
                if overlap_eff > 0:
                    ov_zi = hpf_tail_zi.copy() if (hpf_tail_zi is not None and hpf_tail_start == s_start) else hpf_zi.copy()
                    seg_ov, _ = sosfilt(sos_hpf, seg_raw[:overlap_eff], zi=ov_zi)
                else:
                    seg_ov = None
                core_raw = seg_raw[overlap_eff:]
                core_n = len(core_raw)
                core_start_abs = s_start + overlap_eff
                if core_n >= STREAM_OVERLAP_SAMPLES_48K:
                    split_at = core_n - STREAM_OVERLAP_SAMPLES_48K
                    if split_at > 0:
                        c_head, hpf_zi = sosfilt(sos_hpf, core_raw[:split_at], zi=hpf_zi)
                    else:
                        c_head = None
                    hpf_tail_zi = hpf_zi.copy()
                    hpf_tail_start = core_start_abs + split_at
                    c_tail, hpf_zi = sosfilt(sos_hpf, core_raw[split_at:], zi=hpf_zi)
                    seg_core = np.concatenate((c_head, c_tail)) if c_head is not None else c_tail
                elif core_n > 0:
                    hpf_tail_zi = None
                    hpf_tail_start = -1
                    seg_core, hpf_zi = sosfilt(sos_hpf, core_raw, zi=hpf_zi)
                else:
                    seg_core = None
                if seg_ov is not None and seg_core is not None:
                    seg = np.concatenate((seg_ov, seg_core))
                elif seg_ov is not None:
                    seg = seg_ov
                elif seg_core is not None:
                    seg = seg_core
                else:
                    continue
                seg = seg * gate[s_start:s_end]
                if audio_gain_mode != "original":
                    if stream_gain is None:
                        pk = float(np.max(np.abs(seg))) if seg.size else 0.0
                        if pk >= MIN_NORMALIZE_PEAK:
                            stream_gain = min(14.0, 0.72 / max(pk, 0.03))
                    if stream_gain is not None:
                        seg = _soft_limit_audio(seg * stream_gain, knee=0.85, ceiling=0.96)
                    else:
                        seg = _soft_limit_audio(seg, knee=0.85, ceiling=0.96)
                else:
                    seg = _soft_limit_audio(seg, knee=0.92, ceiling=0.99)
                pcm16 = np.clip(np.round(seg * 32767.0), -32768, 32767).astype("<i2")
                if evt.get("cache_hit"):
                    cache_hits += 1
                yield {
                    "ok": True,
                    "type": "chunk",
                    "index": int(evt["index"]),
                    "total_chunks": total_chunks,
                    "start_sample": s_start,
                    "core_start_sample": int(evt["core_start_sample"]),
                    "sample_count": n_valid,
                    "overlap_left_samples": int(evt["overlap_left_samples"]),
                    "left_is_silence": bool(evt["left_is_silence"]),
                    "right_is_silence": bool(evt["right_is_silence"]),
                    "cut_reason": str(evt["cut_reason"]),
                    "cache_hit": bool(evt["cache_hit"]),
                    "model_ms": float(evt["model_ms"]),
                    "pcm_i16_b64": base64.b64encode(pcm16.tobytes()).decode("ascii"),
                }

        yield {
            "ok": True,
            "type": "done",
            "total_chunks": total_chunks,
            "cache_hits": cache_hits,
            "parallel_workers": parallel_workers,
            "model_ms": round((time.perf_counter() - before) * 1000),
        }

    def hold_preview(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Render a constant 50 Hz hold using Tract2Vox-Lite ONNX."""
        row = payload.get("controls")
        count = payload.get("frames")
        if type(count) is not int or not 25 <= count <= 150:
            return out_of_range_error("frames", count, 25, 150, "frames", "预览帧数须为 25–150 帧")
        arr, err = validate_m27_pa([row] if isinstance(row, list) else None, field="controls", min_frames=1, max_frames=1)
        if err:
            return err
        assert arr is not None

        raw_spk_b64 = payload.get("speaker_wav_base64")
        if raw_spk_b64 is None:
            raw_spk_b64 = payload.get("speaker_ref_wav_base64")
        if raw_spk_b64 is not None and not isinstance(raw_spk_b64, str):
            return validation_error("speaker_wav_base64", "speaker_wav_base64 须为 Base64 WAV 字符串")
        custom_spk_b64 = raw_spk_b64.strip() if isinstance(raw_spk_b64, str) and raw_spk_b64.strip() else None
        req_profile = str(payload.get("speaker_profile") or "").strip() or None
        effective_profile = req_profile if req_profile in BUILTIN_VOICE_PROFILES else DEFAULT_VOICE_ID

        self.ensure_tt3_imports()
        from kf_ipa_synth.m27_contract import normalize_m27

        start = time.perf_counter()
        controls = np.repeat(arr.astype(np.float32), count, axis=0)
        controls[:, 18] *= 10.0
        target_dev = self._preferred_vocoder_device()
        try:
            with self._vocoder_lock:
                models, actual = self._load_tract2vox(target_dev)
            e_spk = (
                self._resolve_custom_timbre(models, custom_spk_b64, field="speaker_wav_base64")
                if custom_spk_b64
                else self._preview_timbre(models, profile_id=effective_profile)
            )
            with self._vocoder_lock:
                normalized = normalize_m27(controls)[None, :, :]
                chunk_gen = models.get("chunk_gen")
                if callable(chunk_gen):
                    gen_wav, gen_st = chunk_gen(
                        normalized, e_spk, m27_phys_dpa=controls, return_native_sr=True,
                    )
                    generated = np.asarray(gen_wav, dtype=np.float64).reshape(-1)
                    out_sr = int(gen_st.get("sample_rate_hz", SAMPLE_RATE_16K))
                else:
                    generated = np.asarray(models["gen"](normalized, e_spk)).reshape(-1).astype(np.float64)
                    out_sr = SAMPLE_RATE_16K
        except M27InputError as exc:
            return {"ok": False, "error": exc.detail}
        except ModelUnloadedError as exc:
            return {"ok": False, "error": {"code": exc.code, "model": exc.model_name, "hint": exc.hint}}
        hop = out_sr // CONTROL_HZ_50
        audio = finish_synthesis(
            generated,
            np.full(count, float(arr[0, 18]), dtype=np.float64),
            hop,
            count * hop,
            out_sr,
        )
        pcm = pcm_float_to_wav_bytes(apply_synthesis_gain(audio, payload.get("audio_gain")), out_sr)
        return {
            "ok": True,
            "wav_base64": base64.b64encode(pcm).decode("ascii"),
            "model_ms": round((time.perf_counter() - start) * 1000),
            "device": "cuda" if "cuda" in actual else "cpu",
            "duration_s": count / CONTROL_HZ_50,
        }

    def align(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        req_dev = payload.get("device", "cpu")
        dev_err = self._validate_requested_device(req_dev)
        if dev_err:
            return dev_err
        try:
            text, lang, mode = _alignment_request(payload, "blind")
            if mode == "none":
                mode = "guided" if (text and lang != "ipa") else "blind"
            if mode == "guided" and (not text or lang == "ipa"):
                mode = "blind"
            self.ensure_tt3_imports()
            wav = _decode_input_audio(payload)
            with self._invert_lock:
                analysis, device = analyze_waveform_onnx(wav, text=text, lang=lang, alignment_mode=mode, device=str(req_dev))
                self._loaded_device = device
        except M27InputError as exc:
            return {"ok": False, "error": exc.detail}
        except ModelUnloadedError as exc:
            return {"ok": False, "error": {"code": exc.code, "model": exc.model_name, "hint": exc.hint}}
        except (FileNotFoundError, ImportError):
            return {"ok": False, "error": {"code": "model_unavailable", "hint": "本地 Vox2Align-Lite v2 模型或依赖不可用"}}
        result = _alignment_result(analysis)
        if "alignment" not in result:
            return {"ok": False, "error": result.get("alignment_error") or {
                "code": "alignment_failed", "hint": "模型未生成有效的音素边界"}}
        return {"ok": True, **result, "device_effective": "cuda" if "cuda" in device else "cpu"}

    def reconstruct(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        req_dev = payload.get("device", "cpu")
        dev_err = self._validate_requested_device(req_dev)
        if dev_err:
            return dev_err
        synth_mode = payload.get("synth_mode", "both")
        if synth_mode not in ("vtl", "neural", "both", "auto", "animation", "glottis"):
            return validation_error("synth_mode", "不支持的声道重建输出模式")
        fps = payload.get("fps", 25)
        if type(fps) is not int or not 5 <= fps <= 50:
            return out_of_range_error("fps", fps, 5, 50, "fps")
        tube_hz = payload.get("tube_hz", 100)
        if type(tube_hz) is not int or tube_hz not in (50, 100, 200):
            return validation_error("tube_hz", "tube_hz 须为 50、100 或 200")

        spk_b64 = payload.get("speaker_ref_wav_base64") or payload.get("speaker_ref_base64")
        voice_profile = payload.get("speaker_profile")
        if voice_profile is not None and (voice_profile not in BUILTIN_VOICE_PROFILES or spk_b64):
            return validation_error("speaker_profile", "请选择内置默认男声、默认女声或上传一个参考音")

        from m33_onnx_runtime import (
            VTLN_ALPHA_ORAL_MAX,
            VTLN_ALPHA_ORAL_MIN,
            VTLN_ALPHA_PHARYNX_MAX,
            VTLN_ALPHA_PHARYNX_MIN,
            VTLN_BREAK_HZ_MAX,
            VTLN_BREAK_HZ_MIN,
            VTLN_DEFAULT_BREAK_HZ,
            VTLN_MODES,
        )

        vtln_mode = payload.get("anatomy_vtln_mode", "off")
        if not isinstance(vtln_mode, str) or vtln_mode not in VTLN_MODES:
            return validation_error("anatomy_vtln_mode", f"anatomy_vtln_mode 须为 {', '.join(VTLN_MODES)}")

        raw_ap = payload.get("anatomy_vtln_alpha_pharynx")
        vtln_ap: Optional[float] = None
        if raw_ap is not None:
            err = validate_scalar_range(
                "anatomy_vtln_alpha_pharynx", raw_ap, VTLN_ALPHA_PHARYNX_MIN, VTLN_ALPHA_PHARYNX_MAX, "ratio",
            )
            if err:
                return err
            vtln_ap = float(raw_ap)

        raw_ao = payload.get("anatomy_vtln_alpha_oral")
        vtln_ao: Optional[float] = None
        if raw_ao is not None:
            err = validate_scalar_range(
                "anatomy_vtln_alpha_oral", raw_ao, VTLN_ALPHA_ORAL_MIN, VTLN_ALPHA_ORAL_MAX, "ratio",
            )
            if err:
                return err
            vtln_ao = float(raw_ao)

        raw_fb = payload.get("anatomy_vtln_f_break_hz")
        vtln_fb = VTLN_DEFAULT_BREAK_HZ
        if raw_fb is not None:
            err = validate_scalar_range(
                "anatomy_vtln_f_break_hz", raw_fb, VTLN_BREAK_HZ_MIN, VTLN_BREAK_HZ_MAX, "Hz",
            )
            if err:
                return err
            vtln_fb = float(raw_fb)

        mel_ref_b64 = payload.get("mel_ref_wav_base64")
        if mel_ref_b64 is not None and not isinstance(mel_ref_b64, str):
            return validation_error("mel_ref_wav_base64", "mel_ref_wav_base64 须为 Base64 字符串")

        alignment_problem: Dict[str, Any] = {}
        try:
            text, lang, alignment_mode = _alignment_request(payload, "none")
        except M27InputError as exc:
            text, lang, alignment_mode = "", "auto", "none"
            alignment_problem = {"alignment_error": exc.detail}

        self.ensure_tt3_imports()
        from kf_ipa_synth.m27_contract import M27_NAMES

        t0 = time.perf_counter()
        try:
            wav_16k = _decode_input_audio(payload)
            spk_wav_16k: Optional[np.ndarray] = None
            if (synth_mode in ("neural", "both", "auto") or spk_b64) and isinstance(spk_b64, str) and spk_b64:
                spk_wav_16k = _decode_speaker_audio(spk_b64)
            mel_ref_wav_16k: Optional[np.ndarray] = None
            if isinstance(mel_ref_b64, str) and mel_ref_b64:
                mel_ref_wav_16k = _decode_speaker_audio(mel_ref_b64)
        except M27InputError as exc:
            return {"ok": False, "error": exc.detail}

        n_frames = len(wav_16k) // WAVLM_HOP_SAMPLES
        wav_16k = np.ascontiguousarray(wav_16k[: n_frames * WAVLM_HOP_SAMPLES], dtype=np.float32)
        dur_sec = round(len(wav_16k) / float(SAMPLE_RATE_16K), 3)

        try:
            with self._invert_lock:
                analysis, dev_str = analyze_waveform_onnx(
                    wav_16k,
                    text=text,
                    lang=lang,
                    alignment_mode="none" if synth_mode == "glottis" else alignment_mode,
                    device=str(req_dev),
                    vtln_mode=vtln_mode,
                    vtln_alpha_pharynx=vtln_ap,
                    vtln_alpha_oral=vtln_ao,
                    vtln_f_break_hz=vtln_fb,
                    mel_ref_wav_16k=mel_ref_wav_16k,
                )
                self._loaded_device = dev_str
        except ModelUnloadedError as exc:
            return {"ok": False, "error": {"code": exc.code, "model": exc.model_name, "hint": exc.hint}}
        except (FileNotFoundError, ImportError):
            return {"ok": False, "error": {"code": "model_unavailable", "hint": "本地 Vox2Align-Lite v2 模型或依赖不可用"}}
        if not analysis.get("ok"):
            raise ValueError(analysis.get("error", "Vox2Align 分析失败"))

        m27_dpa = np.asarray(analysis["m27_phys"], dtype=np.float32)
        alignment = alignment_problem or _alignment_result(analysis)
        m27_pa = m27_dpa.copy()
        m27_pa[:, 18] = m27_dpa[:, 18] / 10.0

        if synth_mode == "glottis":
            return {
                "ok": True,
                "device_effective": "cuda" if "cuda" in dev_str else "cpu",
                "glottis_50hz_pa": np.round(m27_pa[:, 17:], 4).tolist(),
                "wall_seconds": round(time.perf_counter() - t0, 2),
            }

        anim = self._extract_anim(m27_dpa, fps=fps)
        audio_gain = payload.get("audio_gain")
        vtl_wav = None if synth_mode in ("animation", "neural") else self._synthesize_vtl_from_m27(
            m27_dpa, tube_hz=tube_hz, audio_gain=audio_gain,
        )

        neural_b64: Optional[str] = None
        if synth_mode in ("neural", "both", "auto") or spk_b64:
            eff_spk = None if voice_profile else (spk_wav_16k if spk_wav_16k is not None else wav_16k)
            use_target_speaker = bool(voice_profile or spk_wav_16k is not None)
            match_f0 = bool(payload.get("match_speaker_f0", use_target_speaker)) and use_target_speaker
            try:
                neural_wav, neural_dev = self._synthesize_neural(
                    m27_dpa,
                    eff_spk,
                    str(req_dev),
                    audio_gain=audio_gain,
                    voice_profile=voice_profile,
                    m33_phys_50hz=analysis.get("m33_phys"),
                    m33_f0_hz=analysis.get("m33_f0_hz"),
                    m33_voiced=analysis.get("m33_voiced"),
                    match_speaker_f0=match_f0,
                )
                neural_b64 = base64.b64encode(neural_wav).decode("ascii")
            except ModelUnloadedError as exc:
                return {"ok": False, "error": {"code": exc.code, "model": exc.model_name, "hint": exc.hint}}
        else:
            neural_dev = dev_str

        act = (m27_pa[:, 18] > 180.0) & (m27_pa[:, 23] > 0.25)
        rows = m27_pa[act] if np.any(act) else m27_pa
        summary = (
            f"F0均值 {float(np.mean(rows[:, 17])):.0f} Hz · "
            f"PR {float(np.mean(rows[:, 18])):.0f} Pa · "
            f"XB {float(np.mean(rows[:, 19])):.3f}/XT {float(np.mean(rows[:, 20])):.3f} · "
            f"CA {float(np.mean(rows[:, 21])):.3f}"
        )

        m33_phys_out = analysis.get("m33_phys")
        m33_f0_out = analysis.get("m33_f0_hz")
        m33_voiced_out = analysis.get("m33_voiced")
        m33_fields: Dict[str, Any] = {}
        if m33_phys_out is not None and len(m33_phys_out) == len(m27_pa):
            from m33_onnx_runtime import M33_NAMES

            m33_fields["m33_names"] = list(M33_NAMES)
            m33_fields["m33_50hz_phys"] = np.round(np.asarray(m33_phys_out, dtype=np.float32), 4).tolist()
            if m33_f0_out is not None and len(m33_f0_out) == len(m27_pa):
                m33_fields["m33_f0_hz"] = np.round(np.asarray(m33_f0_out, dtype=np.float32), 3).tolist()
            if m33_voiced_out is not None and len(m33_voiced_out) == len(m27_pa):
                m33_fields["m33_voiced"] = np.round(np.asarray(m33_voiced_out, dtype=np.float32), 3).tolist()

        anatomy_vtln_out = analysis.get("anatomy_vtln")
        inversion_note = f"反演轨迹为 Vox2Tract-Lite {'M33' if m33_fields else 'M27'} 模型候选解释，非实测器官运动"
        if isinstance(anatomy_vtln_out, dict) and anatomy_vtln_out.get("active"):
            inversion_note += (
                f"（Fitch-Giedd 双斜率 VTLN {float(anatomy_vtln_out['alpha_pharynx']):.2f}"
                f"/{float(anatomy_vtln_out['alpha_oral']):.2f}）"
            )

        effective_device = "cuda" if ("cuda" in dev_str or "cuda" in neural_dev) else "cpu"
        return {
            "ok": True,
            **alignment,
            "job_id": f"m27_{int(time.time() * 1000)}",
            "dur_sec": dur_sec,
            "device_effective": effective_device,
            "fps_hz": 50,
            "m27_names": list(M27_NAMES),
            "m27_50hz_pa": np.round(m27_pa, 4).tolist(),
            **m33_fields,
            **({"anatomy_vtln": anatomy_vtln_out} if anatomy_vtln_out is not None else {}),
            "tract_glottis_anim": anim,
            **({"vtl_48k_wav_base64": base64.b64encode(vtl_wav).decode("ascii")} if vtl_wav else {}),
            **({"neural_16k_wav_base64": neural_b64} if neural_b64 else {}),
            "glottis_summary": summary,
            **({"voice_profile": voice_profile} if neural_b64 and voice_profile else {}),
            "provenance": {
                "inversion_note": inversion_note,
                "physical_badge": "物理管段重合成 (VTL 2.4)",
                **({"neural_badge": "神经声码器渲染 (Tract2Vox-Lite ONNX)"} if neural_b64 else {}),
            },
            "wall_seconds": round(time.perf_counter() - t0, 2),
        }

    def resynthesize(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        raw_rows = payload.get("m27_50hz_pa") if payload.get("m27_50hz_pa") is not None else payload.get("trajectory_pa")
        synth_mode = payload.get("synth_mode", "both")
        if synth_mode not in ("vtl", "neural", "both"):
            return validation_error("synth_mode", "synth_mode 须为 vtl、neural 或 both")
        f0_bounds = (40.0, 600.0) if synth_mode in ("vtl", "both") else (None, None)
        arr_pa, err = validate_m27_pa(
            raw_rows,
            field="m27_50hz_pa",
            min_frames=1,
            max_frames=3000,
            f0_min=f0_bounds[0],
            f0_max=f0_bounds[1],
        )
        if err:
            if synth_mode in ("vtl", "both") and err["error"].get("code") == "out_of_range" and "[17]" in str(err["error"].get("field", "")):
                err["error"]["hint"] = (
                    f"{err['error']['hint']}（VTL 2.4 物理声门原生范围仅支持 40–600 Hz；"
                    "超宽域基频请切换为 Tract2Vox-Lite 神经合成）"
                )
            return err
        assert arr_pa is not None
        req_dev = payload.get("device", "cpu")
        if synth_mode in ("neural", "both"):
            dev_err = self._validate_requested_device(req_dev)
            if dev_err:
                return dev_err
        elif req_dev not in ("cpu", "cuda"):
            return validation_error("device", "请选择本地 CPU 或 CUDA GPU")

        fps = payload.get("fps", 25)
        if type(fps) is not int or not 5 <= fps <= 50:
            return out_of_range_error("fps", fps, 5, 50, "fps")
        tube_hz = payload.get("tube_hz", 100)
        if type(tube_hz) is not int or tube_hz not in (50, 100, 200):
            return validation_error("tube_hz", "tube_hz 须为 50、100 或 200")

        spk_b64 = payload.get("speaker_ref_wav_base64") or payload.get("speaker_ref_base64")
        voice_profile = payload.get("speaker_profile")
        if voice_profile is not None and (voice_profile not in BUILTIN_VOICE_PROFILES or spk_b64):
            return validation_error("speaker_profile", "请选择内置默认男声、默认女声或上传一个参考音")

        spk_wav: Optional[np.ndarray] = None
        if synth_mode in ("neural", "both") and isinstance(spk_b64, str) and spk_b64:
            try:
                spk_wav = _decode_speaker_audio(spk_b64)
            except M27InputError as exc:
                return {"ok": False, "error": exc.detail}

        arr_dpa = arr_pa.copy()
        arr_dpa[:, 18] = arr_pa[:, 18] * 10.0

        # Optional lossless 33D M33 trajectory (eliminates lossy 27D -> 33D heuristic clicks)
        m33_phys_50hz: Optional[np.ndarray] = None
        m33_f0_hz: Optional[np.ndarray] = None
        m33_voiced: Optional[np.ndarray] = None
        raw_m33 = payload.get("m33_50hz_phys")
        if raw_m33 is not None:
            if _contains_bool(raw_m33):
                return validation_error("m33_50hz_phys", "m33_50hz_phys 不能包含布尔值")
            try:
                cand_m33 = np.asarray(raw_m33, dtype=np.float32)
            except (TypeError, ValueError):
                return validation_error("m33_50hz_phys", "m33_50hz_phys 须为 (N, 33) 有限浮点数矩阵")
            if cand_m33.ndim != 2 or cand_m33.shape != (len(arr_pa), 33) or not np.all(np.isfinite(cand_m33)):
                return validation_error("m33_50hz_phys", f"m33_50hz_phys 形状须为 ({len(arr_pa)}, 33) 且全部为有限值")
            from m33_onnx_runtime import M33_MAX, M33_MIN, M33_SPECS
            tol33 = np.float32(CONTROL_TOL)
            bad_m33 = (cand_m33 < (M33_MIN[None, :] - tol33)) | (cand_m33 > (M33_MAX[None, :] + tol33))
            if np.any(bad_m33):
                r_bad, c_bad = np.argwhere(bad_m33)[0]
                spec_bad = M33_SPECS[int(c_bad)]
                return out_of_range_error(
                    f"m33_50hz_phys[{int(r_bad)}][{spec_bad.name}]",
                    float(cand_m33[r_bad, c_bad]),
                    float(spec_bad.min_val),
                    float(spec_bad.max_val),
                    spec_bad.unit,
                )
            m33_phys_50hz = np.clip(cand_m33, M33_MIN, M33_MAX)
        raw_m33_f0 = payload.get("m33_f0_hz")
        if raw_m33_f0 is not None:
            if not isinstance(raw_m33_f0, list) or _contains_bool(raw_m33_f0):
                return validation_error("m33_f0_hz", f"m33_f0_hz 须为长度 {len(arr_pa)} 的一维有限数值列表")
            try:
                cand_f0 = np.asarray(raw_m33_f0, dtype=np.float32)
            except (TypeError, ValueError):
                return validation_error("m33_f0_hz", "m33_f0_hz 须为等长正有限值数组")
            if cand_f0.ndim != 1 or cand_f0.shape != (len(arr_pa),) or not np.all(np.isfinite(cand_f0)):
                return validation_error("m33_f0_hz", f"m33_f0_hz 形状须为 ({len(arr_pa)},) 且全部为有限值")
            m33_f0_hz = cand_f0
        raw_m33_v = payload.get("m33_voiced")
        if raw_m33_v is not None:
            if not isinstance(raw_m33_v, list) or _contains_bool(raw_m33_v):
                return validation_error("m33_voiced", f"m33_voiced 须为长度 {len(arr_pa)} 的一维有限数值列表")
            try:
                cand_v = np.asarray(raw_m33_v, dtype=np.float32)
            except (TypeError, ValueError):
                return validation_error("m33_voiced", "m33_voiced 须为等长有限值数组")
            if cand_v.ndim != 1 or cand_v.shape != (len(arr_pa),) or not np.all(np.isfinite(cand_v)):
                return validation_error("m33_voiced", f"m33_voiced 形状须为 ({len(arr_pa)},) 且全部为有限值")
            bad_mask = (cand_v < -CONTROL_TOL) | (cand_v > 1.0 + CONTROL_TOL)
            if np.any(bad_mask):
                return out_of_range_error("m33_voiced", float(cand_v[bad_mask][0]), 0.0, 1.0, "ratio")
            m33_voiced = np.clip(cand_v, 0.0, 1.0)
        if m33_f0_hz is not None:
            voiced_mask = (m33_voiced > 0.5) if m33_voiced is not None else np.ones(len(arr_pa), dtype=bool)
            bad_low = (m33_f0_hz < -CONTROL_TOL) | (voiced_mask & (m33_f0_hz <= 0.0))
            bad_high = m33_f0_hz > 3200.0 + CONTROL_TOL
            if np.any(bad_low):
                bad_val = float(m33_f0_hz[bad_low][0])
                return out_of_range_error("m33_f0_hz", bad_val, 1e-3, 3200.0, "Hz", "浊音帧 m33_f0_hz 须 > 0 Hz")
            if np.any(bad_high):
                bad_val = float(m33_f0_hz[bad_high][0])
                return out_of_range_error("m33_f0_hz", bad_val, 1e-3, 3200.0, "Hz", "m33_f0_hz 不能超过 3200 Hz")

        use_target_speaker = bool(voice_profile or spk_wav is not None)
        match_f0 = bool(payload.get("match_speaker_f0", use_target_speaker)) and use_target_speaker

        out: Dict[str, Any] = {
            "ok": True,
            "device_effective": "cpu",
            "tract_glottis_anim": self._extract_anim(arr_dpa, fps=fps),
        }
        if synth_mode in ("vtl", "both"):
            vtl_wav = self._synthesize_vtl_from_m27(arr_dpa, tube_hz=tube_hz, audio_gain=payload.get("audio_gain"))
            out["vtl_48k_wav_base64"] = base64.b64encode(vtl_wav).decode("ascii")
        if synth_mode in ("neural", "both"):
            try:
                neural_wav, actual = self._synthesize_neural(
                    arr_dpa,
                    spk_wav,
                    str(req_dev),
                    audio_gain=payload.get("audio_gain"),
                    voice_profile=voice_profile,
                    m33_phys_50hz=m33_phys_50hz,
                    m33_f0_hz=m33_f0_hz,
                    m33_voiced=m33_voiced,
                    match_speaker_f0=match_f0,
                )
            except ModelUnloadedError as exc:
                return {"ok": False, "error": {"code": exc.code, "model": exc.model_name, "hint": exc.hint}}
            out["neural_16k_wav_base64"] = base64.b64encode(neural_wav).decode("ascii")
            out["device_effective"] = "cuda" if "cuda" in actual else "cpu"
            if voice_profile:
                out["voice_profile"] = voice_profile

        out["source_badge"] = (
            "物理 + 神经双通道对比"
            if synth_mode == "both"
            else ("神经声码器渲染 (Tract2Vox-Lite ONNX)" if synth_mode == "neural" else "物理管段通道 (VTL 2.4)")
        )
        return out

    def neural_reference_audio(self, rows_pa, speaker_path: Path) -> bytes:
        native, err = validate_m27_pa(rows_pa, field="m27_50hz_pa", min_frames=1, max_frames=3000)
        if err:
            raise ValueError(err["error"]["hint"])
        assert native is not None
        native = native.copy()
        native[:, 18] *= 10.0
        spk_wav = ofr.load_audio_16k(speaker_path, max_duration_sec=30.0, allow_truncate=True)
        wav_bytes, _ = self._synthesize_neural(native, spk_wav, self._preferred_vocoder_device(), audio_gain="peak")
        return wav_bytes
