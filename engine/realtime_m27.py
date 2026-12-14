"""Low-latency sliding-window realtime M33 vocal tract inversion & 24 kHz neural synthesis (zero PyTorch).

Supports independent live toggles:
  - `include_tract_geometry`: solve native JD2 2D sagittal contours + glottis state for the emitted frames
  - `use_timbre_model`: load/cache 512-dim speaker embedding via `Vox2Spk-Lite` (once per reference or session)
  - `synthesize_audio`: synthesize 24 kHz audio via `Tract2Vox-Lite` (V5-Hybrid-TD-FIR) with 15 ms left overlap
"""
from __future__ import annotations

import base64
from collections import OrderedDict
import ctypes as C
import hashlib
import io
from pathlib import Path
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import soundfile as sf

from dense_channel import DenseEngineManager, PARTS, _soft_limit_audio, dp
from m27_bridge import DEFAULT_TIMBRE_PROFILE, M27Bridge, M27InputError, _decode_speaker_audio
from m33_onnx_runtime import (
    F0_SYNTH_MAX,
    F0_WIDE_MIN,
    HOP_24K,
    M33_INDEX,
    M33_MAX,
    M33_MIN,
    M33_TO_VTL19,
    REST_M33_PHYS,
    SR_24K,
    find_vocoder_nsf_sidecar,
    get_nsf_params,
    is_tract2vox_m33_session,
    is_vox2tract_m33_session,
    m33_phys_to_m27_dpa,
    normalize_m33,
    run_vox2tract_m33_session,
    synthesize_tract2vox_m33_24k_session,
)
from m33_voice_morph import (
    M33CustomPresetStore,
    M33PresetMorphConfig,
    VOQS_M33_JSON_PATH,
    apply_m33_preset_phonation_morph,
    compute_m33_gates,
)
from model_registry_runtime import LOCAL_MODEL_MANAGER, ModelUnloadedError
from onnx_inference import (
    ensure_pure_numpy_imports,
    extract_speaker_embedding,
    extract_swift_f0_50hz,
    load_speaker_profile_embedding,
)
from validation import out_of_range_error, validate_scalar_range, validation_error

SAMPLE_RATE_16K = 16000
HOP_16K = 320  # 20 ms @ 16 kHz (50 Hz control grid)
LIVE_AUDIO_OVERLAP_24K = 360  # 15 ms @ 24 kHz crossfade overlap
MAX_LIVE_WINDOW_SAMPLES = SAMPLE_RATE_16K * 3  # <= 3.0 s sliding window cap
MAX_EMIT_FRAMES = 64
MAX_LOOKAHEAD_FRAMES = 20
VOCODER_BASE_LEFT_CONTEXT_FRAMES = 10
VOCODER_MAX_LEFT_CONTEXT_FRAMES = 28
VOCODER_MAX_RIGHT_CONTEXT_FRAMES = 18
SILENCE_RMS_THRESHOLD = 0.0075
SPEECH_RMS_FULL = 0.028
DEFAULT_LECTURE_MEDIAN_F0_HZ = 165.0


def _estimate_speaker_median_f0_hz(wav_16k: np.ndarray) -> Optional[float]:
    """Estimate robust voiced median F0 (Hz) of a speaker reference clip via SwiftF0."""
    x = np.asarray(wav_16k, dtype=np.float32).reshape(-1)
    n_frames = len(x) // HOP_16K
    if n_frames < 5:
        return None
    try:
        f0_hz, voiced = extract_swift_f0_50hz(x, fmin=55.0, fmax=650.0, num_frames=n_frames)
    except Exception:
        return None
    frames = x[: n_frames * HOP_16K].reshape(n_frames, HOP_16K)
    rms = np.sqrt(np.mean(frames * frames, axis=1) + 1e-12)
    base_mask = np.asarray(voiced, dtype=bool) & np.isfinite(f0_hz) & (f0_hz >= 55.0) & (f0_hz <= 650.0)
    if int(np.count_nonzero(base_mask)) < 5:
        return None
    med_rms = float(np.median(rms[base_mask]))
    energy_floor = max(0.008, 0.15 * med_rms)
    strong_mask = base_mask & (rms >= energy_floor)
    use_mask = strong_mask if int(np.count_nonzero(strong_mask)) >= 5 else base_mask
    med_f0 = float(np.median(f0_hz[use_mask]))
    if not np.isfinite(med_f0) or med_f0 <= 0.0:
        return None
    return round(float(med_f0), 1)


class _RealtimeSessionState:
    __slots__ = (
        "last_m33_phys",
        "last_f0_hz",
        "last_voiced",
        "has_audio_predecessor",
        "self_spk_emb",
        "self_speech_buf",
        "self_f0_ref_hz",
        "emitted_frame_cursor",
        "updated_at",
    )

    def __init__(self) -> None:
        self.last_m33_phys: np.ndarray = REST_M33_PHYS.copy()
        self.last_f0_hz: float = 130.0
        self.last_voiced: float = 0.0
        self.has_audio_predecessor = False
        self.self_spk_emb: Optional[np.ndarray] = None
        self.self_speech_buf: list[np.ndarray] = []
        self.self_f0_ref_hz: Optional[float] = None
        self.emitted_frame_cursor: int = 0
        self.updated_at: float = time.monotonic()


def _parse_bool_flag(payload: Dict[str, Any], key: str, default: bool) -> Tuple[Optional[bool], Optional[Dict[str, Any]]]:
    if key not in payload or payload[key] is None:
        return default, None
    val = payload[key]
    if not isinstance(val, bool):
        return None, validation_error(key, f"{key} 须为布尔值")
    return val, None


class RealtimeM27Service:
    """Thread-safe pure-ONNX service for near-realtime sliding-window inversion & voice conversion."""

    def __init__(
        self,
        dense_manager: Optional[DenseEngineManager] = None,
        m27_bridge: Optional[M27Bridge] = None,
    ) -> None:
        self._dense = dense_manager or DenseEngineManager()
        self._m27 = m27_bridge or M27Bridge(self._dense)
        self._lock = threading.Lock()
        self._infer_lock = threading.Lock()
        self._sessions: OrderedDict[str, _RealtimeSessionState] = OrderedDict()
        self._spk_cache: OrderedDict[str, np.ndarray] = OrderedDict()
        self._spk_f0_cache: Dict[str, Optional[float]] = {}
        self._default_spk: Optional[np.ndarray] = None
        self._neutral_anim_cache: Optional[Dict[str, Any]] = None
        self._tract3d_topology_cache: Optional[List[Dict[str, Any]]] = None
        self._preset_store: Any = None
        self._preset_cache_mtime_ns: Optional[int] = None
        self._preset_cache: Optional[Dict[str, Dict[str, Any]]] = None

    def invalidate_model_caches(self) -> None:
        """Clear cached realtime speaker embeddings after local model hot-swap."""
        with self._lock:
            self._spk_cache.clear()
            self._spk_f0_cache.clear()
            self._default_spk = None

    def _get_phonation_presets(self) -> Dict[str, Dict[str, Any]]:
        """Load built-in + custom M33 VoQS phonation presets (mtime-cached, pure NumPy)."""
        work = Path(__file__).resolve().parents[1] / ".cache" / "voice-morph"
        m33_path = work / "presets_m33.json"
        legacy_path = work / "presets.json"
        try:
            m33_mtime = m33_path.stat().st_mtime_ns if m33_path.is_file() else -1
        except OSError:
            m33_mtime = -1
        try:
            legacy_mtime = legacy_path.stat().st_mtime_ns if legacy_path.is_file() else -1
        except OSError:
            legacy_mtime = -1
        try:
            voqs_mtime = VOQS_M33_JSON_PATH.stat().st_mtime_ns if VOQS_M33_JSON_PATH.is_file() else -1
        except OSError:
            voqs_mtime = -1
        cache_key = (m33_mtime, legacy_mtime, voqs_mtime)
        with self._lock:
            if self._preset_cache is not None and self._preset_cache_mtime_ns == cache_key:
                return self._preset_cache
            if self._preset_store is None:
                self._preset_store = M33CustomPresetStore(m33_path, legacy_path=legacy_path)
            loaded = self._preset_store.load_all()
            self._preset_cache = loaded
            self._preset_cache_mtime_ns = cache_key
            return loaded

    def _resolve_live_speaker_target_f0_hz(
        self,
        *,
        speaker_pitch_match: bool,
        use_timbre_model: bool,
        speaker_key: str,
        speaker_wav_b64: str,
        speaker_mode: str,
    ) -> Optional[float]:
        """Resolve target speaker's natural median F0 (Hz) for register matching (None for self/input voice)."""
        if not speaker_pitch_match:
            return None
        if not use_timbre_model or speaker_mode == "lecture":
            return DEFAULT_LECTURE_MEDIAN_F0_HZ
        if speaker_mode == "input":
            return None
        if speaker_key:
            with self._lock:
                cached_f0 = self._spk_f0_cache.get(speaker_key)
            if cached_f0 is not None and cached_f0 > 0.0:
                return float(cached_f0)
        if speaker_wav_b64:
            prep = self.prepare_speaker({"speaker_wav_base64": speaker_wav_b64})
            if prep.get("ok") and prep.get("median_f0_hz"):
                return float(prep["median_f0_hz"])
        return None

    @staticmethod
    def _apply_speaker_pitch_match(
        m33_phys_full: np.ndarray,
        f0_hz_full: np.ndarray,
        voiced_full: Optional[np.ndarray],
        *,
        target_f0_hz: Optional[float],
        session: _RealtimeSessionState,
    ) -> Tuple[np.ndarray, float]:
        """Proportionally shift speaker's natural F0 toward target speaker median F0 (preserving intonation contour)."""
        phys = np.asarray(m33_phys_full, dtype=np.float32)
        f0 = np.asarray(f0_hz_full, dtype=np.float32).reshape(-1)
        n_frames = phys.shape[0]
        if n_frames == 0:
            return f0.copy(), 1.0

        voiced_f = (
            np.asarray(voiced_full, dtype=np.float32).reshape(-1)[:n_frames]
            if voiced_full is not None
            else None
        )
        voiced_gate, _ = compute_m33_gates(phys, f0_voiced=voiced_f, fps=50.0)
        nat_voiced = (voiced_gate >= 0.5) & np.isfinite(f0) & (f0 > 40.0)
        n_nat = int(np.count_nonzero(nat_voiced))
        if n_nat >= 3:
            win_med = float(np.median(f0[nat_voiced]))
            if session.self_f0_ref_hz is None:
                session.self_f0_ref_hz = win_med
            else:
                session.self_f0_ref_hz = 0.75 * session.self_f0_ref_hz + 0.25 * win_med

        if target_f0_hz is None or not np.isfinite(target_f0_hz) or target_f0_hz <= 0.0:
            return f0.copy(), 1.0

        ref_hz = session.self_f0_ref_hz
        if ref_hz is None and n_nat >= 1:
            ref_hz = float(np.median(f0[nat_voiced]))
        if ref_hz is None or ref_hz <= 1e-3:
            return f0.copy(), 1.0

        ratio = float(np.clip(float(target_f0_hz) / ref_hz, 0.40, 2.50))
        if abs(ratio - 1.0) <= 1e-3:
            return f0.copy(), 1.0

        out = f0.copy()
        valid = np.isfinite(out) & (out > 1.0)
        if np.any(valid):
            out[valid] = np.clip(out[valid] * ratio, F0_WIDE_MIN, F0_SYNTH_MAX).astype(np.float32)
        return out, ratio

    @staticmethod
    def _apply_realtime_phonation(
        m33_phys_full: np.ndarray,
        f0_hz_full: np.ndarray,
        voiced_full: np.ndarray,
        *,
        preset_id: Optional[str],
        preset: Optional[Dict[str, Any]],
        strength: float,
        f0_coupling: Optional[bool],
        creak_irregularity: Optional[float],
        time_offset_sec: float = 0.0,
    ) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
        """Delegate realtime phonation modulation directly to M33 Voice Morph Studio's morpher."""
        phys_in = np.asarray(m33_phys_full, dtype=np.float32)
        f0_in = np.asarray(f0_hz_full, dtype=np.float32).reshape(-1)
        v_in = np.asarray(voiced_full, dtype=np.float32).reshape(-1)
        n_frames = phys_in.shape[0]
        if n_frames == 0 or preset is None or not preset_id or strength <= 1e-4:
            return phys_in.copy(), f0_in.copy(), v_in.copy()

        use_f0 = bool(preset.get("default_f0_coupling", False)) if f0_coupling is None else bool(f0_coupling)
        eff_irreg = (
            float(preset.get("default_creak_irregularity", 0.30))
            if creak_irregularity is None
            else float(creak_irregularity)
        )
        config = M33PresetMorphConfig(
            preset_id=preset_id,
            knots=[{"t": 0.0, "v": float(strength)}, {"t": 1.0, "v": float(strength)}],
            interp_mode="linear",
            enable_voicing_gate=True,
            smooth_ms=0.0,
            enable_f0_coupling=use_f0,
            creak_irregularity=eff_irreg,
            fps=50.0,
            output_f0_range_hz=None,
            time_offset_sec=float(time_offset_sec),
        )
        res = apply_m33_preset_phonation_morph(
            normalize_m33(phys_in),
            f0_in,
            v_in,
            config,
            preset_dict=preset,
        )
        return (
            np.asarray(res["m33_phys"], dtype=np.float32),
            np.asarray(res["f0_hz"], dtype=np.float32),
            np.asarray(res["voiced"], dtype=np.float32),
        )

    def _get_default_speaker(self) -> np.ndarray:
        with self._lock:
            vec = self._default_spk
        if vec is None:
            vec = load_speaker_profile_embedding(DEFAULT_TIMBRE_PROFILE)
            with self._lock:
                self._default_spk = vec
        return vec

    def _get_session(self, session_id: str) -> _RealtimeSessionState:
        now = time.monotonic()
        with self._lock:
            # Prune stale sessions (> 10 min idle)
            stale = [k for k, v in self._sessions.items() if now - v.updated_at > 600.0]
            for k in stale:
                self._sessions.pop(k, None)
            st = self._sessions.get(session_id)
            if st is None:
                st = _RealtimeSessionState()
                self._sessions[session_id] = st
            else:
                self._sessions.move_to_end(session_id)
                st.updated_at = now
            while len(self._sessions) > 16:
                self._sessions.popitem(last=False)
            return st

    def _get_cached_speaker(self, key: str) -> Optional[np.ndarray]:
        with self._lock:
            vec = self._spk_cache.get(key)
            if vec is not None:
                self._spk_cache.move_to_end(key)
            return vec

    def _put_cached_speaker(self, key: str, vec: np.ndarray, median_f0_hz: Optional[float] = None) -> None:
        with self._lock:
            self._spk_cache[key] = np.ascontiguousarray(vec, dtype=np.float32)
            self._spk_f0_cache[key] = median_f0_hz
            self._spk_cache.move_to_end(key)
            while len(self._spk_cache) > 24:
                old_k, _ = self._spk_cache.popitem(last=False)
                self._spk_f0_cache.pop(old_k, None)

    def prepare_speaker(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Pre-extract and cache a 512-dim speaker embedding + natural median F0 once before synthesis."""
        if not isinstance(payload, dict):
            return {"ok": False, "error": {"code": "validation_error", "hint": "请求体须为 JSON 对象"}}
        wav_b64 = payload.get("speaker_wav_base64") or payload.get("speaker_ref_wav_base64")
        if not isinstance(wav_b64, str) or not wav_b64.strip():
            return {"ok": False, "error": {"code": "validation_error", "hint": "缺少参考音色音频 speaker_wav_base64"}}

        ver = LOCAL_MODEL_MANAGER.model_version_key("Vox2Spk-Lite")
        key = hashlib.blake2b(f"{ver}|{wav_b64.strip()}".encode("utf-8"), digest_size=12).hexdigest()
        if self._get_cached_speaker(key) is not None:
            with self._lock:
                cached_f0 = self._spk_f0_cache.get(key)
            return {
                "ok": True,
                "speaker_key": key,
                "cached": True,
                "extract_ms": 0.0,
                "median_f0_hz": cached_f0,
            }

        t0 = time.perf_counter()
        try:
            wav_16k = _decode_speaker_audio(wav_b64, field="speaker_wav_base64")
        except M27InputError as exc:
            return {"ok": False, "error": exc.detail}
        if len(wav_16k) < 4 * HOP_16K:
            return {"ok": False, "error": {"code": "audio_too_short", "hint": "参考音色录音至少需要 80 毫秒"}}
        max_len = 10 * SAMPLE_RATE_16K
        start = max(0, (len(wav_16k) - max_len) // 2)
        clip = np.ascontiguousarray(wav_16k[start : start + max_len], dtype=np.float32)
        try:
            emb, _ = extract_speaker_embedding(clip, device="cpu")
        except ModelUnloadedError as exc:
            return {"ok": False, "error": {"code": exc.code, "model": exc.model_name, "hint": exc.hint}}
        median_f0 = _estimate_speaker_median_f0_hz(clip)
        self._put_cached_speaker(key, emb, median_f0_hz=median_f0)
        return {
            "ok": True,
            "speaker_key": key,
            "cached": False,
            "extract_ms": round((time.perf_counter() - t0) * 1000.0, 1),
            "median_f0_hz": median_f0,
        }

    def _extract_anim_fast(self, m27_50hz_dpa: np.ndarray, *, fps: int = 25) -> Dict[str, Any]:
        ensure_pure_numpy_imports()
        from tt3.tract_anim import extract_m27_animation

        with self._dense.lease("JD2") as eng:
            anim = extract_m27_animation(eng, m27_50hz_dpa, fps=fps, apply_qta=False)
        for frame in anim["frames"]:
            frame["pr_pa"] = round(frame.pop("pr") / 10.0, 1)
        return anim

    def _extract_tract_3d_fast(self, m33_row_phys: np.ndarray, *, include_topology: bool = False) -> Dict[str, Any]:
        """Extract compact 3D VTL organ vertices (~1 ms, ~27 KB base64) from native M33 19-dim + LH."""
        row = np.asarray(m33_row_phys, dtype=np.float64).reshape(-1)
        p19 = row[M33_TO_VTL19]
        lh = float(np.clip(row[M33_INDEX["LH"]], -1.0, 1.0))
        i_ptr_t = C.POINTER(C.c_int)
        with self._lock:
            cached_topo = self._tract3d_topology_cache
        need_topo = include_topology or cached_topo is None
        topo_built: Optional[List[Dict[str, Any]]] = [] if need_topo else None

        with self._dense.lease("JD2", manual_root=True) as eng:
            p_val = eng.validated(p19)
            with eng.geometry_lock:
                try:
                    eng.geom.p8_tongue_shape(0.0, 0.0)
                    eng.geom.p10_lip_shape(0.0, 0.0, 0.0, 0.0)
                    eng.geom.p4_larynx(lh)
                    limited = np.zeros(eng.ntract, dtype=np.float64)
                    eng.geom.p2_update(dp(p_val), 1.0, dp(limited))
                    vert_chunks: List[np.ndarray] = []
                    for idx, (nv, nf, nr, np_) in enumerate(eng.meshmeta):
                        v = np.empty((nv, 3), dtype=np.float64)
                        f = np.empty((nf, 3), dtype=np.int32)
                        counts = np.zeros(4, dtype=np.int32)
                        eng.geom.p0_mesh(idx, dp(v), f.ctypes.data_as(i_ptr_t), counts.ctypes.data_as(i_ptr_t))
                        vert_chunks.append(np.ascontiguousarray(v, dtype="<f4").ravel())
                        if topo_built is not None:
                            tri_u16 = np.ascontiguousarray(f.ravel(), dtype="<u2")
                            topo_built.append(
                                {
                                    "name": PARTS[idx],
                                    "nv": int(nv),
                                    "ribs": int(nr),
                                    "points": int(np_),
                                    "triangles_u16_b64": base64.b64encode(tri_u16.tobytes()).decode("ascii"),
                                }
                            )
                    contours = eng._current_contours()
                    _, _, nasal_port = eng._current_nasal()
                    floor_rib = int(eng.geom.p6_floor_rib())
                finally:
                    eng.geom.p4_larynx(0.0)
            names = eng.names

        if topo_built is not None:
            with self._lock:
                self._tract3d_topology_cache = topo_built
            cached_topo = topo_built

        packed_verts = np.concatenate(vert_chunks)
        out: Dict[str, Any] = {
            "vertices_f32_b64": base64.b64encode(packed_verts.tobytes()).decode("ascii"),
            "limited": np.round(limited, 5).tolist(),
            "tongue_floor_rib": floor_rib,
            "contours": {
                "upper_cover": contours["upper_cover"],
                "lower_cover": contours["lower_cover"],
                "upper_lip": contours["upper_lip"],
                "lower_lip": contours["lower_lip"],
                "upper_teeth": contours["upper_teeth"],
                "lower_teeth": contours["lower_teeth"],
                "tongue": contours["tongue"],
                "uvula": contours["uvula"],
                "epiglottis": contours["epiglottis"],
            },
            "nasal_port_area": round(float(nasal_port[1]), 5),
            "ja_deg": round(float(limited[names.index("JA")]), 4),
            "jx_cm": round(float(limited[names.index("JX")]), 4),
            "ld_cm": round(float(limited[names.index("LD")]), 4),
            "lp_cm": round(float(limited[names.index("LP")]), 4),
            "vo": round(float(limited[names.index("VO")]), 4),
            "tcy_cm": round(float(limited[names.index("TCY")]), 4),
            "tty_cm": round(float(limited[names.index("TTY")]), 4),
        }
        if include_topology and cached_topo is not None:
            out["topology"] = cached_topo
        return out

    def _get_neutral_anim(self, n_frames: int, fps: int = 25) -> Dict[str, Any]:
        with self._lock:
            base = self._neutral_anim_cache
        if base is None:
            rest_dpa = m33_phys_to_m27_dpa(REST_M33_PHYS[None, :], np.array([130.0], dtype=np.float32))
            base = self._extract_anim_fast(rest_dpa, fps=50)
            with self._lock:
                self._neutral_anim_cache = base
        stride = max(1, int(round(50.0 / max(5, min(50, int(fps))))))
        base_f = base["frames"][0]
        frames = []
        for idx in range(0, max(1, n_frames), stride):
            f_copy = dict(base_f)
            f_copy["t"] = round(idx * 0.02, 3)
            frames.append(f_copy)
        return {
            **base,
            "fps": round(50.0 / stride, 2),
            "duration_sec": round(n_frames * 0.02, 3),
            "frame_count": len(frames),
            "frames": frames,
        }

    def _resolve_live_speaker(
        self,
        *,
        use_timbre_model: bool,
        speaker_key: str,
        speaker_wav_b64: str,
        speaker_mode: str,
        session: _RealtimeSessionState,
        active_speech_16k: Optional[np.ndarray],
    ) -> Tuple[np.ndarray, str]:
        """Resolve a 512-dim speaker vector without per-frame Vox2Spk-Lite overhead."""
        if not use_timbre_model:
            return self._get_default_speaker(), "builtin-default"

        if speaker_key:
            cached = self._get_cached_speaker(speaker_key)
            if cached is not None:
                return cached, "reference-cached"

        if speaker_wav_b64:
            prep = self.prepare_speaker({"speaker_wav_base64": speaker_wav_b64})
            if prep.get("ok") and prep.get("speaker_key"):
                cached = self._get_cached_speaker(str(prep["speaker_key"]))
                if cached is not None:
                    return cached, "reference-cached"

        if speaker_mode == "lecture":
            return self._get_default_speaker(), "lecture-default"

        # speaker_mode == "input": auto-lock speaker's own voice once >= 0.8s active speech collected
        if session.self_spk_emb is not None:
            return session.self_spk_emb, "live-input-locked"

        if active_speech_16k is not None and len(active_speech_16k) >= HOP_16K:
            session.self_speech_buf.append(np.ascontiguousarray(active_speech_16k, dtype=np.float32))
            total_len = sum(len(x) for x in session.self_speech_buf)
            if total_len >= int(0.8 * SAMPLE_RATE_16K) and LOCAL_MODEL_MANAGER.is_enabled("Vox2Spk-Lite"):
                joined = np.concatenate(session.self_speech_buf)[-SAMPLE_RATE_16K * 2 :]
                emb, _ = extract_speaker_embedding(joined, device="cpu")
                session.self_spk_emb = emb
                session.self_speech_buf.clear()
                return emb, "live-input-locked"

        return self._get_default_speaker(), "warming-input"

    def step(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Run one low-latency realtime sliding-window step."""
        t0 = time.perf_counter()
        if not isinstance(payload, dict):
            return {"ok": False, "error": {"code": "validation_error", "hint": "请求体须为 JSON 对象"}}

        warmup, err = _parse_bool_flag(payload, "warmup", False)
        if err is not None:
            return err
        assert warmup is not None
        synthesize_audio, err = _parse_bool_flag(payload, "synthesize_audio", False)
        if err is not None:
            return err
        assert synthesize_audio is not None
        if warmup:
            warmup_frames = payload.get("warmup_window_frames", 85 if synthesize_audio else 35)
            max_window_frames = MAX_LIVE_WINDOW_SAMPLES // HOP_16K
            if type(warmup_frames) is not int:
                return validation_error("warmup_window_frames", f"warmup_window_frames 须为 12–{max_window_frames} 之间的整数")
            if not 12 <= warmup_frames <= max_window_frames:
                return out_of_range_error("warmup_window_frames", warmup_frames, 12, max_window_frames, "frames")
            t = np.arange(warmup_frames * HOP_16K, dtype=np.float32) / SAMPLE_RATE_16K
            wav_16k = 0.12 * np.sin(2.0 * np.pi * 160.0 * t)
        else:
            pcm_b64 = payload.get("pcm16le_base64")
            if not isinstance(pcm_b64, str) or not pcm_b64.strip():
                return {"ok": False, "error": {"code": "validation_error", "hint": "缺少 16 kHz PCM 音频窗 pcm16le_base64"}}
            pcm_b64_s = pcm_b64.strip()
            max_b64_len = (MAX_LIVE_WINDOW_SAMPLES * 2 * 4) // 3 + 64
            if len(pcm_b64_s) > max_b64_len:
                return {"ok": False, "error": {"code": "validation_error", "hint": "实时音频窗长度须为 80 ms–3.0 s 的 16 kHz 16-bit PCM"}}
            try:
                raw = base64.b64decode(pcm_b64_s, validate=True)
            except Exception:
                return {"ok": False, "error": {"code": "validation_error", "hint": "pcm16le_base64 解码失败"}}
            if len(raw) < 4 * HOP_16K * 2 or len(raw) > MAX_LIVE_WINDOW_SAMPLES * 2 or len(raw) % 2:
                return {"ok": False, "error": {"code": "validation_error", "hint": "实时音频窗长度须为 80 ms–3.0 s 的 16 kHz 16-bit PCM"}}
            wav_16k = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
        n_frames = len(wav_16k) // HOP_16K
        wav_16k = np.ascontiguousarray(wav_16k[: n_frames * HOP_16K], dtype=np.float32)

        raw_emit_frames = payload.get("emit_frames", 5)
        if type(raw_emit_frames) is not int:
            return validation_error("emit_frames", f"emit_frames 须为 1–{MAX_EMIT_FRAMES} 之间的整数")
        if not 1 <= raw_emit_frames <= MAX_EMIT_FRAMES:
            return out_of_range_error("emit_frames", raw_emit_frames, 1, MAX_EMIT_FRAMES, "frames")
        emit_frames = raw_emit_frames

        raw_lookahead_frames = payload.get("lookahead_frames", 3)
        if type(raw_lookahead_frames) is not int:
            return validation_error("lookahead_frames", f"lookahead_frames 须为 0–{MAX_LOOKAHEAD_FRAMES} 之间的整数")
        if not 0 <= raw_lookahead_frames <= MAX_LOOKAHEAD_FRAMES:
            return out_of_range_error("lookahead_frames", raw_lookahead_frames, 0, MAX_LOOKAHEAD_FRAMES, "frames")
        lookahead_frames = raw_lookahead_frames

        include_tract_geometry, err = _parse_bool_flag(payload, "include_tract_geometry", True)
        if err is not None:
            return err
        include_tract_3d, err = _parse_bool_flag(payload, "include_tract_3d", False)
        if err is not None:
            return err
        include_tract_3d_topology, err = _parse_bool_flag(payload, "include_tract_3d_topology", False)
        if err is not None:
            return err
        use_timbre_model, err = _parse_bool_flag(payload, "use_timbre_model", True)
        if err is not None:
            return err
        assert include_tract_geometry is not None and include_tract_3d is not None
        assert include_tract_3d_topology is not None and use_timbre_model is not None
        raw_fps = payload.get("fps", 25)
        if type(raw_fps) is not int:
            return validation_error("fps", "fps 须为 10–50 之间的整数")
        if not 10 <= raw_fps <= 50:
            return out_of_range_error("fps", raw_fps, 10, 50, "fps")
        fps = raw_fps
        session_id = str(payload.get("session_id") or "default")[:64]
        speaker_key = str(payload.get("speaker_key") or "").strip()
        speaker_wav_b64 = str(payload.get("speaker_wav_base64") or "").strip()
        speaker_mode = str(payload.get("speaker_mode") or "input").strip()

        raw_speaker_pitch_match = payload.get("speaker_pitch_match", True)
        if not isinstance(raw_speaker_pitch_match, bool):
            return validation_error("speaker_pitch_match", "speaker_pitch_match 须为布尔值")
        speaker_pitch_match: bool = raw_speaker_pitch_match

        raw_phonation = payload.get("phonation_preset")
        phonation_id: Optional[str] = None
        phonation_preset_dict: Optional[Dict[str, Any]] = None
        if raw_phonation is not None:
            if not isinstance(raw_phonation, str):
                return validation_error("phonation_preset", "phonation_preset 须为字符串预设标识")
            pid = raw_phonation.strip()
            if pid and pid.lower() != "none":
                presets = self._get_phonation_presets()
                preset_obj = presets.get(pid)
                if preset_obj is None:
                    return validation_error("phonation_preset", f"未知发声态预设: {pid}")
                phonation_id = pid
                phonation_preset_dict = preset_obj

        raw_strength = payload.get("phonation_strength", 0.85)
        if err := validate_scalar_range("phonation_strength", raw_strength, 0.0, 1.0, "ratio", tol=0):
            return err
        phonation_strength = float(raw_strength)

        raw_f0_coupling = payload.get("phonation_f0_coupling", None)
        if raw_f0_coupling is not None and not isinstance(raw_f0_coupling, bool):
            return validation_error("phonation_f0_coupling", "phonation_f0_coupling 须为布尔值或省略")
        phonation_f0_coupling: Optional[bool] = raw_f0_coupling

        raw_creak_irreg = payload.get("phonation_creak_irregularity", None)
        phonation_creak_irreg: Optional[float] = None
        if raw_creak_irreg is not None:
            if err := validate_scalar_range("phonation_creak_irregularity", raw_creak_irreg, 0.0, 1.0, "ratio", tol=0):
                return err
            phonation_creak_irreg = float(raw_creak_irreg)

        if not warmup and payload.get("reset_session") is True:
            with self._lock:
                self._sessions.pop(session_id, None)

        eff_lookahead = min(lookahead_frames, max(0, n_frames - 1))
        emit_b = max(1, n_frames - eff_lookahead)
        emit_a = max(0, emit_b - emit_frames)
        n_emit = emit_b - emit_a

        session = _RealtimeSessionState() if warmup else self._get_session(session_id)

        # Frame-level RMS energy for fast silence detection & smooth resting relaxation
        frame_wav = wav_16k.reshape(n_frames, HOP_16K)
        frame_rms = np.sqrt(np.mean(frame_wav * frame_wav, axis=1) + 1e-12).astype(np.float32)
        emit_rms_peak = float(np.max(frame_rms[max(0, emit_a - 2) : min(n_frames, emit_b + 2)]))
        window_rms_peak = float(np.max(frame_rms))

        # Fast-path silence bypass: < 1 ms CPU, zero tongue twitching, zero hallucinated breath noise
        if window_rms_peak < SILENCE_RMS_THRESHOLD or emit_rms_peak < SILENCE_RMS_THRESHOLD:
            # Smoothly relax from previous frame back to resting pose
            with self._lock:
                prev = session.last_m33_phys.copy()
                had_audio_pred = bool(session.has_audio_predecessor)
                emitted_m33 = np.empty((n_emit, 33), dtype=np.float32)
                pr_col = M33_INDEX["PR"]
                ra_col = M33_INDEX["RA"]
                asp_col = M33_INDEX["ASP_G"]
                dp_col = M33_INDEX["DP"]
                for k in range(n_emit):
                    alpha_relax = 0.45
                    prev = ((1.0 - alpha_relax) * prev + alpha_relax * REST_M33_PHYS).astype(np.float32)
                    prev[pr_col] = 0.0
                    prev[ra_col] = 0.0
                    prev[asp_col] = 0.0
                    prev[dp_col] = 0.0
                    emitted_m33[k] = prev
                session.last_m33_phys = emitted_m33[-1].copy()
                session.last_f0_hz = 130.0
                session.last_voiced = 0.0
                session.emitted_frame_cursor += n_emit
                session.has_audio_predecessor = synthesize_audio

            emitted_f0 = np.full(n_emit, 130.0, dtype=np.float32)
            emitted_v = np.zeros(n_emit, dtype=np.float32)
            emitted_dpa = m33_phys_to_m27_dpa(emitted_m33, emitted_f0)
            emitted_pa = emitted_dpa.copy()
            emitted_pa[:, 18] /= 10.0
            out: Dict[str, Any] = {
                "ok": True,
                "silent": True,
                "engine_mode": "m33",
                "emit_frames": n_emit,
                "m33_50hz_phys": np.round(emitted_m33, 4).tolist(),
                "m33_f0_hz": [round(float(x), 1) for x in emitted_f0.tolist()],
                "m33_voiced": [round(float(x), 3) for x in emitted_v.tolist()],
                "m27_50hz_pa": np.round(emitted_pa, 4).tolist(),
                "f0_hz": round(float(emitted_pa[-1, 17]), 1),
                "pr_pa": 0.0,
                "voiced": False,
                "timbre_status": "idle",
                "phonation_preset": phonation_id or "none",
                "speaker_f0_ratio": 1.0,
                "speaker_target_f0_hz": None,
                "compute_ms": round((time.perf_counter() - t0) * 1000.0, 1),
            }
            if include_tract_geometry:
                out["tract_glottis_anim"] = self._get_neutral_anim(n_emit, fps=fps)
            if include_tract_3d:
                out["tract_3d"] = self._extract_tract_3d_fast(
                    emitted_m33[-1],
                    include_topology=include_tract_3d_topology,
                )
            if synthesize_audio:
                # A zero-valued overlap fades the preceding voiced block into
                # silence on the same 24 kHz sample clock as voiced-to-voiced blocks.
                overlap_l = LIVE_AUDIO_OVERLAP_24K if had_audio_pred else 0
                out["audio_sr"] = SR_24K
                out["overlap_left_samples"] = overlap_l
                out["pcm16le_base64"] = base64.b64encode(
                    np.zeros(overlap_l + n_emit * HOP_24K, dtype="<i2").tobytes()
                ).decode("ascii")
            out["compute_ms"] = round((time.perf_counter() - t0) * 1000.0, 1)
            return out

        if synthesize_audio and use_timbre_model and not speaker_key and speaker_wav_b64:
            prep = self.prepare_speaker({"speaker_wav_base64": speaker_wav_b64})
            if prep.get("ok") and prep.get("speaker_key"):
                speaker_key = str(prep["speaker_key"])
                speaker_wav_b64 = ""

        applied_spk_f0_ratio = 1.0
        target_spk_f0_hz = self._resolve_live_speaker_target_f0_hz(
            speaker_pitch_match=speaker_pitch_match,
            use_timbre_model=use_timbre_model,
            speaker_key=speaker_key,
            speaker_wav_b64=speaker_wav_b64,
            speaker_mode=speaker_mode,
        )

        try:
            with self._infer_lock:
                # 1. Native M33 Vox2Tract-Lite inversion (wide-range F0 + 33-dim physical trajectory)
                vt_sess, _ = LOCAL_MODEL_MANAGER.require_session("Vox2Tract-Lite", device="cpu")
                if not is_vox2tract_m33_session(vt_sess):
                    return {
                        "ok": False,
                        "error": {
                            "code": "model_incompatible",
                            "model": "Vox2Tract-Lite",
                            "hint": "实时声道重建需要 M33 版 Vox2Tract-Lite 模型。",
                        },
                    }
                _, m33_phys_full, f0_hz_full, voiced_b, _, _ = run_vox2tract_m33_session(vt_sess, wav_16k)
                voiced_full = np.asarray(voiced_b, dtype=np.float32).reshape(-1)[:n_frames]
                f0_hz_full = np.asarray(f0_hz_full, dtype=np.float32).reshape(-1)[:n_frames]

                # 2. Soft RMS speech gate directly in M33 space to suppress mic-noise jitter on silent frames
                soft_gate = np.clip((frame_rms - SILENCE_RMS_THRESHOLD) / max(1e-4, SPEECH_RMS_FULL - SILENCE_RMS_THRESHOLD), 0.0, 1.0)
                if len(soft_gate) >= 3:
                    soft_gate = np.convolve(np.pad(soft_gate, (1, 1), mode="edge"), np.array([0.25, 0.5, 0.25], dtype=np.float32), mode="valid")
                    if synthesize_audio:
                        padded = np.pad(soft_gate, (2, 2), mode="edge")
                        nearby = np.maximum(padded[:-4], padded[4:])
                        soft_gate = np.maximum(soft_gate, 0.65 * nearby)
                g = soft_gate[:, None]
                m33_phys_full = (g * m33_phys_full + (1.0 - g) * REST_M33_PHYS[None, :]).astype(np.float32)
                voiced_full = (voiced_full * soft_gate).astype(np.float32)

                # 3a. Proportional F0 register matching to the selected target speaker
                f0_hz_full, applied_spk_f0_ratio = self._apply_speaker_pitch_match(
                    m33_phys_full,
                    f0_hz_full,
                    voiced_full,
                    target_f0_hz=target_spk_f0_hz,
                    session=session,
                )

                # 3b. Native 14-dim M33 VoQS phonation modulation (DP, SKEW, REG, ASP_G, ASP_TILT, LH, SHIM)
                window_start_sec = max(0, session.emitted_frame_cursor - emit_a) / 50.0
                m33_phys_full, f0_hz_full, voiced_full = self._apply_realtime_phonation(
                    m33_phys_full,
                    f0_hz_full,
                    voiced_full,
                    preset_id=phonation_id,
                    preset=phonation_preset_dict,
                    strength=phonation_strength,
                    f0_coupling=phonation_f0_coupling,
                    creak_irregularity=phonation_creak_irreg,
                    time_offset_sec=window_start_sec,
                )

                # Smooth continuity across step boundary with previous emitted frame (first 2 frames only)
                emitted_m33 = m33_phys_full[emit_a:emit_b].copy()
                emitted_f0 = f0_hz_full[emit_a:emit_b].copy()
                emitted_v = voiced_full[emit_a:emit_b].copy()
                prev_m33 = session.last_m33_phys
                prev_f0 = session.last_f0_hz
                prev_v = session.last_voiced
                pr_col = M33_INDEX["PR"]
                for k, (w_prev, w_f0) in enumerate(((0.45, 0.35), (0.20, 0.15))):
                    if k < len(emitted_m33):
                        emitted_m33[k] = (w_prev * prev_m33 + (1.0 - w_prev) * emitted_m33[k]).astype(np.float32)
                        emitted_v[k] = float(w_prev * prev_v + (1.0 - w_prev) * emitted_v[k])
                        if prev_m33[pr_col] > 150.0 and emitted_m33[k, pr_col] > 150.0 and prev_f0 > 20.0 and emitted_f0[k] > 20.0:
                            emitted_f0[k] = float(
                                np.exp(w_f0 * np.log(float(prev_f0)) + (1.0 - w_f0) * np.log(float(emitted_f0[k])))
                            )
                emitted_m33 = np.clip(emitted_m33, M33_MIN, M33_MAX).astype(np.float32)
                session.last_m33_phys = emitted_m33[-1].copy()
                session.last_f0_hz = float(emitted_f0[-1]) if emitted_f0[-1] > 1.0 else 130.0
                session.last_voiced = float(emitted_v[-1])
                session.emitted_frame_cursor += n_emit
                m33_phys_full[emit_a:emit_b] = emitted_m33
                f0_hz_full[emit_a:emit_b] = emitted_f0
                voiced_full[emit_a:emit_b] = emitted_v

                # 4. Optional realtime neural audio synthesis directly at 24 kHz via Tract2Vox-Lite (V5-Hybrid-TD-FIR)
                audio_pcm_b64: Optional[str] = None
                overlap_l = 0
                timbre_status = "off"
                if synthesize_audio:
                    if warmup and use_timbre_model and speaker_mode == "input" and LOCAL_MODEL_MANAGER.is_enabled("Vox2Spk-Lite"):
                        extract_speaker_embedding(wav_16k[: int(0.8 * SAMPLE_RATE_16K)], device="cpu")
                    active_slice = wav_16k[emit_a * HOP_16K : emit_b * HOP_16K] if emit_rms_peak >= SPEECH_RMS_FULL * 0.7 else None
                    spk_vec, timbre_status = self._resolve_live_speaker(
                        use_timbre_model=use_timbre_model,
                        speaker_key=speaker_key,
                        speaker_wav_b64=speaker_wav_b64,
                        speaker_mode=speaker_mode,
                        session=session,
                        active_speech_16k=active_slice,
                    )
                    voc_sess, _ = LOCAL_MODEL_MANAGER.require_session("Tract2Vox-Lite", device="cpu")
                    if not is_tract2vox_m33_session(voc_sess):
                        return {
                            "ok": False,
                            "error": {
                                "code": "model_incompatible",
                                "model": "Tract2Vox-Lite",
                                "hint": "实时语音合成需要 M33 V5 版 Tract2Vox-Lite 模型。",
                            },
                        }
                    ctx_l = min(VOCODER_MAX_LEFT_CONTEXT_FRAMES, VOCODER_BASE_LEFT_CONTEXT_FRAMES + eff_lookahead, emit_a)
                    ctx_r = min(VOCODER_MAX_RIGHT_CONTEXT_FRAMES, n_frames - emit_b)
                    sl_a = emit_a - ctx_l
                    sl_b = emit_b + ctx_r
                    n_voc = sl_b - sl_a

                    nsf_path = find_vocoder_nsf_sidecar(LOCAL_MODEL_MANAGER.active_path("Tract2Vox-Lite"))
                    if nsf_path is None:
                        raise FileNotFoundError("Tract2Vox-M33-24k 缺少 tract2vox_m33_24k_nsf_params.json")
                    wav_voc = synthesize_tract2vox_m33_24k_session(
                        voc_sess,
                        get_nsf_params(nsf_path),
                        normalize_m33(m33_phys_full[sl_a:sl_b]),
                        f0_hz_full[sl_a:sl_b],
                        voiced_full[sl_a:sl_b],
                        spk_vec,
                        seed=20261122,
                    )
                    expected_24 = n_voc * HOP_24K
                    if len(wav_voc) > expected_24:
                        wav_voc = wav_voc[:expected_24]
                    elif len(wav_voc) < expected_24:
                        wav_voc = np.pad(wav_voc, (0, expected_24 - len(wav_voc)))

                    base_s0 = ctx_l * HOP_24K
                    overlap_l = min(LIVE_AUDIO_OVERLAP_24K, base_s0)
                    seg_a = base_s0 - overlap_l
                    seg_b = base_s0 + n_emit * HOP_24K
                    seg = np.ascontiguousarray(wav_voc[seg_a:seg_b], dtype=np.float64)
                    # Interpolate frame-centered pressure (Pa) to avoid amplitude steps at 50 Hz.
                    pr_frame_env = np.clip((m33_phys_full[sl_a:sl_b, pr_col] - 2.0) / 18.0, 0.0, 1.0)
                    pr_samp = np.interp(
                        np.arange(seg_a, seg_b),
                        (np.arange(n_voc) + 0.5) * HOP_24K,
                        pr_frame_env,
                    )
                    seg = _soft_limit_audio(seg * pr_samp, knee=0.82, ceiling=0.95)
                    pcm16 = np.clip(np.round(seg * 32767.0), -32768, 32767).astype("<i2")
                    audio_pcm_b64 = base64.b64encode(pcm16.tobytes()).decode("ascii")
        except ModelUnloadedError as exc:
            return {"ok": False, "error": {"code": exc.code, "model": exc.model_name, "hint": exc.hint}}

        emitted_dpa = m33_phys_to_m27_dpa(emitted_m33, emitted_f0)
        emitted_pa = emitted_dpa.copy()
        emitted_pa[:, 18] /= 10.0
        last_row = emitted_pa[-1]
        last_m33 = emitted_m33[-1]
        last_v = float(emitted_v[-1])
        out = {
            "ok": True,
            "silent": False,
            "engine_mode": "m33",
            "emit_frames": n_emit,
            "m33_50hz_phys": np.round(emitted_m33, 4).tolist(),
            "m33_f0_hz": [round(float(x), 1) for x in emitted_f0.tolist()],
            "m33_voiced": [round(float(x), 3) for x in emitted_v.tolist()],
            "m27_50hz_pa": np.round(emitted_pa, 4).tolist(),
            "f0_hz": round(float(last_row[17]), 1),
            "pr_pa": round(float(last_row[18]), 1),
            "voiced": bool(last_m33[M33_INDEX["PR"]] > 150.0 and last_m33[M33_INDEX["RA"]] > 0.12 and last_v > 0.1),
            "timbre_status": timbre_status,
            "phonation_preset": phonation_id or "none",
            "speaker_f0_ratio": round(float(applied_spk_f0_ratio), 3),
            "speaker_target_f0_hz": round(float(target_spk_f0_hz), 1) if target_spk_f0_hz is not None else None,
        }
        if include_tract_geometry:
            out["tract_glottis_anim"] = self._extract_anim_fast(emitted_dpa, fps=fps)
        if include_tract_3d:
            out["tract_3d"] = self._extract_tract_3d_fast(
                last_m33,
                include_topology=include_tract_3d_topology,
            )
        if audio_pcm_b64 is not None:
            out["audio_sr"] = SR_24K
            out["overlap_left_samples"] = int(overlap_l)
            out["pcm16le_base64"] = audio_pcm_b64
        with self._lock:
            session.has_audio_predecessor = audio_pcm_b64 is not None
        out["compute_ms"] = round((time.perf_counter() - t0) * 1000.0, 1)
        if warmup:
            return {"ok": True, "compute_ms": out["compute_ms"]}
        return out
