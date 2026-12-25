"""Zero-PyTorch ONNX Runtime inference engine for all 9 VoxFigura Core local models.

Routes every model invocation through `LOCAL_MODEL_MANAGER` so hot-plug load/unload and external
`.onnx` model mounting take effect immediately across the entire server with zero `import torch`.
"""
from __future__ import annotations

import base64
from collections import defaultdict
import importlib.util
import json
from pathlib import Path
import re
import sys
import threading
import time
import unicodedata
import weakref
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np

from model_registry_runtime import LOCAL_MODEL_MANAGER, ModelUnloadedError, TT3_ROOT
import onnx_frontends as ofr

ENGINE_DIR = Path(__file__).resolve().parent
TT3_SRC = TT3_ROOT / "src"
KF_PKG_ROOT = TT3_ROOT / "packages" / "kf_ipa_synth"
MORPH_PKG_ROOT = TT3_ROOT / "m27_voice_morph" / "src"
PTB_CORE_SRC = TT3_ROOT / "ptb" / "packages" / "phonetic_core" / "src"


def ensure_pure_numpy_imports() -> None:
    """Add pure-NumPy helper packages to `sys.path` without touching any PyTorch modules."""
    sys.dont_write_bytecode = True
    for directory in (KF_PKG_ROOT, MORPH_PKG_ROOT, TT3_SRC):
        s = str(directory)
        if s not in sys.path:
            sys.path.insert(0, s)


# ---------------------------------------------------------------------------
# Pure-NumPy activation & math helpers
# ---------------------------------------------------------------------------

from prosody_timeline import _sigmoid, prosody_inference_steps
from onnx_guided_alignment import (
    ALANG_EN, ALANG_ZH, ALIGN_V2_IPA_TO_ID, ALIGN_V2_VOWEL_SET, ALIGN_VOCAB_V2, ATONE_EN_1, V2_BLANK_ID, V2_SIL_ID,
    _export_praat_textgrid, _log_softmax, _softmax, _viterbi_guided_align_v2, blind_decode_m33_narrow_island,
    decode_guided_alignment,
)


# ---------------------------------------------------------------------------
# Speaker Profile JSON Loader (zero-torch replacement for speaker_store.py)
# ---------------------------------------------------------------------------

def load_speaker_profile_embedding(path: Path) -> np.ndarray:
    """Load a 512-dim L2-normalized speaker embedding from `.spk.json` without importing PyTorch."""
    raw = json.loads(Path(path).read_text(encoding="utf-8"))
    if "embedding_fp16_b64" in raw:
        vec = np.frombuffer(base64.b64decode(raw["embedding_fp16_b64"]), dtype=np.float16).astype(np.float32)
    elif "embedding_fp32_b64" in raw:
        vec = np.frombuffer(base64.b64decode(raw["embedding_fp32_b64"]), dtype=np.float32).copy()
    elif "embedding" in raw:
        vec = np.asarray(raw["embedding"], dtype=np.float32).reshape(-1)
    else:
        raise ValueError(f"声纹档案缺少 embedding 字段：{path}")
    norm = float(np.linalg.norm(vec))
    if vec.shape != (512,) or not np.isfinite(vec).all() or norm < 1e-6:
        raise ValueError("默认声纹档案需要有效的 512 维向量")
    return np.ascontiguousarray(vec / norm, dtype=np.float32)


# ---------------------------------------------------------------------------
# Pure-NumPy Release-Mode & Soft-Onset Helpers (mirroring kf_ipa_synth.engine)
# ---------------------------------------------------------------------------

def apply_soft_onset_200hz(m27_200: np.ndarray, leading_sil_sec: float) -> np.ndarray:
    arr = np.asarray(m27_200, dtype=np.float64).copy()
    n200 = arr.shape[0]
    if n200 < 2:
        return arr
    if leading_sil_sec >= 0.02:
        ramp_sec = min(0.045, max(0.020, leading_sil_sec * 0.70))
        n_ramp = min(n200, max(4, int(round(ramp_sec / 0.005))))
        u = np.linspace(0.0, 1.0, n_ramp, dtype=np.float64)
        arr[:n_ramp, 18] *= 0.5 * (1.0 - np.cos(np.pi * u))
        half_r = max(2, n_ramp // 2)
        arr[:half_r, 23] = np.minimum(arr[:half_r, 23], 0.0)
    else:
        n_ramp = min(n200, 4)
        u = np.linspace(0.0, 1.0, n_ramp, dtype=np.float64)
        arr[:n_ramp, 18] *= 0.5 * (1.0 - np.cos(np.pi * u))
    return arr


def enforce_release_modes_50hz(
    m27_50: np.ndarray,
    segments: Sequence[Any],
    role_by_idx: Sequence[str],
    frame_t: np.ndarray,
) -> np.ndarray:
    from kf_ipa_synth.phonetics import validate_ipa_diacritics

    arr = np.asarray(m27_50, dtype=np.float32).copy()
    for idx_s, seg in enumerate(segments):
        role = role_by_idx[idx_s] if idx_s < len(role_by_idx) else "normal"
        seg_ipa = str(getattr(seg, "ipa", "") or "")
        is_normal_lat = False
        if role == "normal" and "ˡ" in seg_ipa and "\u031a" not in seg_ipa and "ⁿ" not in seg_ipa:
            ignored = validate_ipa_diacritics(seg_ipa)["ignored_diacritics"]
            is_normal_lat = "ˡ" not in ignored
        if role not in ("nasal_release", "lateral_release") and not is_normal_lat:
            continue
        idxs = np.flatnonzero((frame_t >= seg.start_sec) & (frame_t < seg.end_sec))
        if idxs.size == 0:
            nearest = int(np.clip(np.floor(0.5 * (seg.start_sec + seg.end_sec) / 0.02), 0, arr.shape[0] - 1))
            idxs = np.array([nearest], dtype=np.int64)
        if role == "nasal_release":
            arr[idxs, 7] = np.maximum(arr[idxs, 7], 0.70)
            arr[idxs, 6] = np.maximum(arr[idxs, 6], 0.85)
            if idx_s > 0 and role_by_idx[idx_s - 1] == "closure":
                p_seg = segments[idx_s - 1]
                p_idx = np.flatnonzero((frame_t >= p_seg.start_sec) & (frame_t < p_seg.end_sec))
                if p_idx.size:
                    arr[p_idx, 7] = np.minimum(arr[p_idx, 7], -0.05)
        elif role == "lateral_release" or is_normal_lat:
            target_ts3 = -0.90 if role == "lateral_release" else -0.85
            arr[idxs, 16] = np.minimum(arr[idxs, 16], target_ts3)
            arr[idxs, 15] = 0.0
            if role == "lateral_release" and idx_s > 0 and role_by_idx[idx_s - 1] == "closure":
                p_seg = segments[idx_s - 1]
                p_idx = np.flatnonzero((frame_t >= p_seg.start_sec) & (frame_t < p_seg.end_sec))
                if p_idx.size:
                    arr[p_idx, 16] = np.maximum(arr[p_idx, 16], 0.0)
    return arr


def is_unreleased_coda_glottal_stop(
    segments: Sequence[Any],
    role_by_idx: Sequence[str],
    idx_s: int,
) -> bool:
    """True for post-vocalic/coda glottal stop `ʔ` without an audible release phase.

    Excludes syllable-initial hard-attack `ʔ` (preceded by start or silence), standalone `[ʔ]`,
    and released intervocalic `ʔ` (followed by a `ʔ` release/aspiration span, or `normal` before
    a non-silence phone).
    """
    if idx_s <= 0 or idx_s >= len(segments):
        return False
    seg = segments[idx_s]
    if getattr(seg, "is_sil", False):
        return False
    role = role_by_idx[idx_s] if idx_s < len(role_by_idx) else "normal"
    if role not in ("closure", "hold", "normal"):
        return False
    if getattr(segments[idx_s - 1], "is_sil", False):
        return False
    ensure_pure_numpy_imports()
    from kf_ipa_synth.phonetics import validate_ipa_diacritics

    seg_ipa = str(getattr(seg, "ipa", "") or "")
    if str(validate_ipa_diacritics(seg_ipa).get("base", "")) != "ʔ":
        return False
    nxt_idx = idx_s + 1
    if "\u031a" in seg_ipa:
        return True
    if role in ("closure", "hold"):
        if nxt_idx < len(segments) and not getattr(segments[nxt_idx], "is_sil", False):
            nxt_role = role_by_idx[nxt_idx] if nxt_idx < len(role_by_idx) else "normal"
            if nxt_role in ("release", "aspiration", "nasal_release", "lateral_release"):
                nxt_ipa = str(getattr(segments[nxt_idx], "ipa", "") or "")
                if str(validate_ipa_diacritics(nxt_ipa).get("base", "")) == "ʔ":
                    return False
        return True
    # `role == "normal"` (e.g. TextGrid or multi-syllable token without stop subphases):
    # treat pre-pause, utterance-final, and pre-consonantal post-vocalic `ʔ` (`Vʔ#`, `VʔC`) as unreleased coda,
    # while keeping intervocalic `normal` `VʔV` released.
    if nxt_idx >= len(segments) or bool(getattr(segments[nxt_idx], "is_sil", False)):
        return True
    nxt_ipa = str(getattr(segments[nxt_idx], "ipa", "") or "")
    nxt_val = validate_ipa_diacritics(nxt_ipa)
    from kf_ipa_synth.phonetics import _classify_ipa_for_diacritics
    nxt_info = _classify_ipa_for_diacritics(str(nxt_val.get("base", "")))
    return str(nxt_info.get("kind", "")) != "vowel"


def apply_unreleased_zero_pressure_200hz(
    m27_200: np.ndarray,
    segments: Sequence[Any],
    role_by_idx: Sequence[str],
) -> np.ndarray:
    ensure_pure_numpy_imports()
    from kf_ipa_synth.phonetics import validate_ipa_diacritics

    arr = np.asarray(m27_200, dtype=np.float64).copy()
    n200 = arr.shape[0]
    if n200 < 2:
        return arr
    for idx_s, seg in enumerate(segments):
        role = role_by_idx[idx_s] if idx_s < len(role_by_idx) else "normal"
        is_coda_glottal = is_unreleased_coda_glottal_stop(segments, role_by_idx, idx_s)
        if not is_coda_glottal:
            if role not in ("closure", "hold", "normal") or ("\u031a" not in seg.ipa):
                continue
            val_d = validate_ipa_diacritics(seg.ipa)
            if ("\u031a" in val_d["ignored_diacritics"]) or str(val_d.get("base", "")) in {"m", "ɱ", "n", "ɳ", "ɲ", "ŋ", "ɴ"}:  # type: ignore[operator]
                continue
        i0 = max(0, min(n200, int(round(seg.start_sec / 0.005))))
        i1 = max(i0 + 1, min(n200, int(round(seg.end_sec / 0.005))))
        if is_coda_glottal:
            # Glottal stop coda has no oral seal: airflow stops at the glottis on entry (`i0`)
            # with vocal folds staying adducted rather than abducting wide like oral voiceless stops.
            arr[i0:i1, 18] = 0.0
            arr[i0:i1, 19] = np.minimum(arr[i0:i1, 19], 0.045)
            arr[i0:i1, 20] = np.minimum(arr[i0:i1, 20], 0.045)
            arr[i0:i1, 21] = np.minimum(arr[i0:i1, 21], 0.015)
            arr[i0:i1, 23] = np.minimum(arr[i0:i1, 23], -0.04)
        else:
            seg_len = i1 - i0
            n_decay = max(4, int(round(seg_len * 0.55)))
            d0 = max(i0, i1 - n_decay)
            u = np.linspace(0.0, 1.0, i1 - d0, dtype=np.float64)
            arr[d0:i1, 18] *= 0.5 * (1.0 + np.cos(np.pi * u))
            ra0 = max(i0, i1 - max(3, int(round(seg_len * 0.40))))
            u_ra = np.linspace(0.0, 1.0, i1 - ra0, dtype=np.float64)
            arr[ra0:i1, 23] *= 0.5 * (1.0 + np.cos(np.pi * u_ra))
        nxt_is_sil = (idx_s + 1 >= len(segments)) or segments[idx_s + 1].is_sil
        if nxt_is_sil and i1 < n200:
            if idx_s + 1 < len(segments):
                sil_end = min(n200, int(round(segments[idx_s + 1].end_sec / 0.005)))
                has_more_speech = any(not s.is_sil for s in segments[idx_s + 2 :])
                if has_more_speech and (sil_end - i1) > 6:
                    ramp_k = min(5, (sil_end - i1) // 2)
                    arr[i1 : sil_end - ramp_k, 18] = 0.0
                    arr[i1 : sil_end - ramp_k, 23] = 0.0
                    u_up = np.linspace(0.0, 1.0, ramp_k, dtype=np.float64)
                    arr[sil_end - ramp_k : sil_end, 18] *= 0.5 * (1.0 - np.cos(np.pi * u_up))
                else:
                    arr[i1:sil_end, 18] = 0.0
                    arr[i1:sil_end, 23] = 0.0
            else:
                arr[i1:n200, 18] = 0.0
                arr[i1:n200, 23] = 0.0
    return arr


# ---------------------------------------------------------------------------
# 1. Tract2Area-Proxy (ONNX)
# ---------------------------------------------------------------------------

def predict_tract_area_cm2(tract17_norm: np.ndarray) -> np.ndarray:
    """Predict 6-zone vocal tract cross-sectional areas (cm²) from normalized tract17 or tract20."""
    from m33_onnx_runtime import M33_NEUTRAL, is_tract2area_m33_session, normalize_m33

    arr = np.asarray(tract17_norm, dtype=np.float32)
    orig_ndim = arr.ndim
    if orig_ndim == 1:
        inp = arr[None, None, :]
    elif orig_ndim == 2:
        inp = arr[None, :, :]
    else:
        inp = arr
    sess, _ = LOCAL_MODEL_MANAGER.require_session("Tract2Area-Proxy", device="cpu")
    if is_tract2area_m33_session(sess):
        if inp.shape[-1] == 17:
            pad3 = np.broadcast_to(normalize_m33(M33_NEUTRAL)[17:20][None, None, :], inp.shape[:-1] + (3,)).astype(np.float32)
            inp20 = np.ascontiguousarray(np.concatenate([inp, pad3], axis=-1), dtype=np.float32)
        else:
            inp20 = np.ascontiguousarray(inp[..., :20], dtype=np.float32)
        out = sess.run(["area_cm2"], {"tract20_norm": inp20})[0]
    else:
        out = sess.run(["area_cm2"], {"tract17_norm": np.ascontiguousarray(inp[..., :17], dtype=np.float32)})[0]
    if orig_ndim == 1:
        return out[0, 0]
    if orig_ndim == 2:
        return out[0]
    return out


# ---------------------------------------------------------------------------
# 2. IPA2Tract-Lite (ONNX)
# ---------------------------------------------------------------------------

def active_ipa2tract_cond_dim() -> int:
    """Return the active `IPA2Tract-Lite` ONNX `cond` channel width (108 for M33 v4, 104 for M33 v3, 121 for M27 v4, 111 legacy)."""
    sess, _ = LOCAL_MODEL_MANAGER.require_session("IPA2Tract-Lite", device="cpu")
    shape = sess.get_inputs()[0].shape
    if len(shape) >= 3 and isinstance(shape[2], int) and shape[2] in (104, 108, 111, 121):
        return int(shape[2])
    return 111


def predict_ipa2tract(
    cond_111: np.ndarray,
    x_base_26: np.ndarray,
    alpha: float = 1.0,
    *,
    articulation_spans: Optional[Sequence[Dict[str, Any]]] = None,
    step_hz: int = 200,
) -> np.ndarray:
    """Predict 50 Hz coarticulated 26-dim trajectory via `IPA2Tract-Lite` ONNX (<=10s chunked + cached)."""
    from chunked_synthesis import predict_ipa2tract_chunked

    return predict_ipa2tract_chunked(
        cond_111,
        x_base_26,
        alpha=alpha,
        articulation_spans=articulation_spans,
        step_hz=step_hz,
    )


# ---------------------------------------------------------------------------
# 3. Vox2Spk-Lite (ONNX)
# ---------------------------------------------------------------------------

def extract_speaker_embedding(
    wav_16k: np.ndarray,
    *,
    device: str = "cpu",
    power: Optional[np.ndarray] = None,
) -> Tuple[np.ndarray, str]:
    """Extract L2-normalized `(512,)` speaker embedding via `Vox2Spk-Lite` ONNX."""
    log_mel = ofr.extract_cmn_logmel_spk(wav_16k, power=power)
    sess, actual = LOCAL_MODEL_MANAGER.require_session("Vox2Spk-Lite", device=device)
    emb = sess.run(["spk_emb"], {"log_mel": log_mel})[0][0]
    norm = float(np.linalg.norm(emb))
    if norm > 1e-6:
        emb = emb / norm
    return np.ascontiguousarray(emb, dtype=np.float32), actual


# ---------------------------------------------------------------------------
# 4. Tract2Vox-Lite (ONNX)
# ---------------------------------------------------------------------------

def synthesize_tract2vox(
    m27_norm: np.ndarray,
    spk_emb_or_seq: np.ndarray,
    *,
    m27_phys_dpa: Optional[np.ndarray] = None,
    articulation_spans: Optional[Sequence[Dict[str, Any]]] = None,
    step_hz: int = 200,
    device: str = "cpu",
    seed: int = 20261122,
    allow_parallel: bool = True,
) -> Tuple[np.ndarray, str]:
    """Synthesize 16 kHz mono float32 waveform `(T * 320,)` via `Tract2Vox-Lite` ONNX.

    Automatically applies <=10s smart chunking, per-chunk content-hash caching, and multi-core parallelism.
    Accepts either a static `(512,)` / `(1, 512)` speaker vector OR time-varying `(T, 512)` / `(1, T, 512)` sequence.
    """
    from chunked_synthesis import synthesize_tract2vox_chunked

    wav, actual, _ = synthesize_tract2vox_chunked(
        m27_norm,
        spk_emb_or_seq,
        m27_phys_dpa=m27_phys_dpa,
        articulation_spans=articulation_spans,
        step_hz=step_hz,
        device=device,
        seed=seed,
        allow_parallel=allow_parallel,
    )
    return wav, actual


# ---------------------------------------------------------------------------
# 5. SwiftF0 & DPDFNet (existing ONNX routed through hot-plug manager)
# ---------------------------------------------------------------------------

_PTB_NEURAL_LOCK = threading.Lock()
_PTB_NEURAL_MODULE = None


def _get_ptb_neural_module():
    global _PTB_NEURAL_MODULE
    if _PTB_NEURAL_MODULE is not None:
        return _PTB_NEURAL_MODULE
    with _PTB_NEURAL_LOCK:
        if _PTB_NEURAL_MODULE is not None:
            return _PTB_NEURAL_MODULE
        src = PTB_CORE_SRC / "phonetic_core" / "acoustic" / "neural.py"
        if not src.is_file():
            raise FileNotFoundError(f"缺少 PhoneticToolbox 声学神经模块：{src}")
        mod_name = "_vocalcut_ptb_acoustic_onnx"
        spec = importlib.util.spec_from_file_location(mod_name, str(src))
        if spec is None:
            raise ImportError(f"无法加载 {src}")
        module = importlib.util.module_from_spec(spec)
        sys.modules[mod_name] = module
        exec(compile(src.read_bytes(), str(src), "exec"), module.__dict__)
        _PTB_NEURAL_MODULE = module
        return module


def extract_swift_f0_50hz(
    wav_16k: np.ndarray,
    *,
    fmin: float = 46.875,
    fmax: float = 2093.75,
    num_frames: Optional[int] = None,
) -> Tuple[np.ndarray, np.ndarray]:
    """Extract 50 Hz aligned F0 (Hz) and voiced mask using hot-pluggable `SwiftF0` ONNX."""
    x = np.asarray(wav_16k, dtype=np.float32).reshape(-1)
    if num_frames is None:
        num_frames = max(1, len(x) // ofr.HOP_SAMPLES_16K)
    sess, _ = LOCAL_MODEL_MANAGER.require_session("SwiftF0", device="cpu")
    neural_mod = _get_ptb_neural_module()
    target_times = (np.arange(num_frames, dtype=np.float64) + 0.5) * 0.020
    pitch = neural_mod.swift_pitch(x, ofr.SAMPLE_RATE_16K, sess, low=float(fmin), high=float(fmax))

    if len(pitch.times) == 0:
        return np.full(num_frames, 120.0, dtype=np.float32), np.zeros(num_frames, dtype=bool)
    raw_valid = np.isfinite(pitch.values)
    if not raw_valid.any():
        return np.full(num_frames, 120.0, dtype=np.float32), np.zeros(num_frames, dtype=bool)

    # Filter out isolated ultra-low-energy silence/noise false pitch detections
    # (e.g. faint -38 dB leading room tone triggering a 1500 Hz harmonic spike under wide fmax).
    valid = raw_valid.copy()
    if len(x) >= 160:
        half_win = 160  # ±10 ms @ 16 kHz
        frame_rms = np.empty(len(pitch.times), dtype=np.float64)
        for i, t_sec in enumerate(pitch.times):
            c = int(round(float(t_sec) * ofr.SAMPLE_RATE_16K))
            lo = max(0, c - half_win)
            hi = min(len(x), c + half_win)
            seg = x[lo:hi]
            frame_rms[i] = float(np.sqrt(np.mean(seg * seg))) if len(seg) else 0.0
        peak_rms = float(np.max(frame_rms)) if len(frame_rms) else 0.0
        if peak_rms > 1e-4:
            rms_floor = max(0.004, peak_rms * 0.035)
            gated = valid & (frame_rms >= rms_floor)
            if gated.any():
                valid = gated

    # Also drop tiny 1–2 frame isolated extreme octave-jump glitches surrounded by unvoiced gaps
    if int(np.sum(valid)) >= 4:
        med_f0 = float(np.median(pitch.values[valid]))
        idx = 0
        n_pts = len(valid)
        cleaned = valid.copy()
        while idx < n_pts:
            if not valid[idx]:
                idx += 1
                continue
            end = idx
            while end < n_pts and valid[end]:
                end += 1
            if end - idx <= 2:
                seg_vals = pitch.values[idx:end]
                if np.all((seg_vals > med_f0 * 2.4) | (seg_vals < med_f0 / 2.4)):
                    cleaned[idx:end] = False
            idx = end
        if cleaned.any():
            valid = cleaned

    f0_interp = np.interp(target_times, pitch.times[valid], pitch.values[valid])
    f0_interp = np.clip(f0_interp, float(fmin), float(fmax)).astype(np.float32)
    voiced_prob = np.interp(target_times, pitch.times, valid.astype(np.float64))
    return f0_interp, (voiced_prob >= 0.5)


def denoise_channel_dpdfnet(channel: np.ndarray, rate: int) -> np.ndarray:
    """Denoise one audio channel via hot-pluggable `DPDFNet` ONNX."""
    sess, _ = LOCAL_MODEL_MANAGER.require_session("DPDFNet", device="cpu")
    neural_mod = _get_ptb_neural_module()
    return neural_mod.dpdfnet(channel, rate, sess)


# ---------------------------------------------------------------------------
# 6. Vox2Tract-Lite & Vox2Align-Lite v2 (ONNX + Shared STFT + Viterbi)
# ---------------------------------------------------------------------------

# Calibrated JD2 schwa [ə] resting vocal-tract posture (from factory/JD2/ipa.json `@jd2:ə`) + silent glottis
REST_M27_PHYS = np.array(
    [
        0.2826, -4.875404, -0.0711, -4.032121, 0.204001, 0.229023, 0.5615, -0.1,
        0.076805, -2.158131, 4.170966, -0.291514, 2.079013, -0.776175, 0.1763, 0.1265, 0.0314,
        130.0, 0.0, 0.0, 0.0, 0.12, 0.0, 0.0, 0.0, 0.0, 0.0,
    ],
    dtype=np.float32,
)
_EN_LEXICON_CACHE: Optional[Dict[Tuple[str, ...], str]] = None


def _get_en_lexicon() -> Dict[Tuple[str, ...], str]:
    """Load BSD-2-Clause CMUdict word pronunciations mapped to US English IPA sequences."""
    global _EN_LEXICON_CACHE
    if _EN_LEXICON_CACHE is not None:
        return _EN_LEXICON_CACHE
    ensure_pure_numpy_imports()
    from tt3.mandarin_unt_ipa import arpabet_to_en_ipa_and_stress

    tbl: Dict[Tuple[str, ...], str] = {}
    cand = ENGINE_DIR.parent / "public" / "vocal-tract" / "assets" / "cmudict.dict"
    if cand.is_file():
        for ln in cand.read_text(encoding="utf-8", errors="replace").splitlines():
            fields = ln.partition("#")[0].split()
            if len(fields) < 2 or fields[0].startswith(";"):
                continue
            w = re.sub(r"\([0-9]+\)$", "", fields[0].lower())
            if not re.match(r"^[a-z][a-z'\-]*$", w):
                continue
            seq: List[str] = []
            for tok in fields[1:]:
                ipa, _ = arpabet_to_en_ipa_and_stress(tok)
                if ipa != "sil":
                    seq.append(ipa)
            if seq and tuple(seq) not in tbl:
                tbl[tuple(seq)] = w
    _EN_LEXICON_CACHE = tbl
    return tbl


def apply_speech_mask_to_m27(
    m27_phys: np.ndarray,
    speech_prob: np.ndarray,
    *,
    threshold: float = 0.42,
    ramp_frames: int = 2,
) -> Tuple[np.ndarray, np.ndarray]:
    arr = np.asarray(m27_phys, dtype=np.float32).copy()
    p = np.asarray(speech_prob, dtype=np.float32).reshape(-1)
    t_len = min(arr.shape[0], p.shape[0])
    if t_len == 0:
        return arr, p
    soft = np.clip((p[:t_len] - 0.22) / max(0.05, float(threshold) - 0.14), 0.0, 1.0).astype(np.float32)
    if ramp_frames > 0 and t_len > 2:
        k = int(ramp_frames)
        win = np.hanning(2 * k + 3)[1:-1].astype(np.float32)
        win /= np.maximum(win.sum(), 1e-6)
        gate = np.convolve(np.pad(soft, (k, k), mode="edge"), win, mode="valid")
        gate = np.where(p[:t_len] < 0.15, gate * 0.25, gate)
        gate = np.clip(gate, 0.0, 1.0).astype(np.float32)
    else:
        gate = soft
    g_col = gate[:, None]
    arr[:t_len, :17] = g_col * arr[:t_len, :17] + (1.0 - g_col) * REST_M27_PHYS[None, :17]
    arr[:t_len, 18:] = g_col * arr[:t_len, 18:] + (1.0 - g_col) * REST_M27_PHYS[None, 18:]
    return arr, gate


def _rescue_low_energy_speech_prob(
    wav_16k: np.ndarray,
    sp_p: np.ndarray,
    *,
    raw_pr_pa: Optional[np.ndarray] = None,
    voiced_mask: Optional[np.ndarray] = None,
) -> np.ndarray:
    """Rescue low-energy non-modal speech (creaky / breathy / whisper) from modal-biased silence gating.

    `Vox2Align-Lite v2` was trained predominantly on modal speech, so quiet creaky/breathy tails
    (12-20 dB below preceding modal speech) can receive `sp_p ~ 0`, wiping PR -> 0 Pa and RA -> 0.
    True silence has negligible RMS and stays gated to 0.
    """
    p = np.asarray(sp_p, dtype=np.float32).reshape(-1).copy()
    n_f = len(p)
    if n_f == 0:
        return p
    n_samp = n_f * ofr.HOP_SAMPLES_16K
    w = np.asarray(wav_16k, dtype=np.float32).reshape(-1)
    if len(w) < n_samp:
        w = np.pad(w, (0, n_samp - len(w)), mode="constant")
    frames = w[:n_samp].reshape(n_f, ofr.HOP_SAMPLES_16K)
    rms = np.sqrt(np.mean(frames * frames, axis=1) + np.float32(1e-12)).astype(np.float32)
    rms_p95 = float(np.percentile(rms, 95)) if n_f >= 5 else float(np.max(rms))
    if rms_p95 <= 1e-4:
        return p

    # Estimate background noise floor from quietest 15% frames, guarding against digital silence
    rms_floor = float(np.percentile(rms, 15)) if n_f >= 10 else 0.0
    lo_thr = max(1.2e-3, rms_floor * 2.2, rms_p95 * 0.020)
    hi_thr = max(lo_thr * 2.2, rms_p95 * 0.055)
    energy_soft = np.clip((rms - lo_thr) / max(hi_thr - lo_thr, 1e-5), 0.0, 1.0).astype(np.float32)

    # Dilate by +-2 frames (40 ms) so individual low-F0 creak pulse gaps (25-40 ms) stay continuous
    if n_f >= 5:
        padded = np.pad(energy_soft, (2, 2), mode="edge")
        win5 = np.lib.stride_tricks.sliding_window_view(padded, 5)
        energy_bridged = np.max(win5, axis=1).astype(np.float32)
    else:
        energy_bridged = energy_soft

    evidence = np.zeros(n_f, dtype=np.float32)
    if raw_pr_pa is not None and len(raw_pr_pa) >= n_f:
        pr = np.asarray(raw_pr_pa[:n_f], dtype=np.float32)
        evidence = np.maximum(evidence, np.clip((pr - 140.0) / 260.0, 0.0, 1.0))
    if voiced_mask is not None and len(voiced_mask) >= n_f:
        vm = np.asarray(voiced_mask[:n_f], dtype=np.float32)
        evidence = np.maximum(evidence, np.clip(vm, 0.0, 1.0))

    rescue = (0.94 * energy_bridged * evidence).astype(np.float32)
    return np.maximum(p, rescue).astype(np.float32)


def _quiet_pause_speech_mask(wav_16k: np.ndarray) -> np.ndarray:
    """Find sustained low-energy pauses at 50 Hz when phone alignment is disabled."""
    frames = wav_16k.reshape(-1, ofr.HOP_SAMPLES_16K)
    rms = np.sqrt(np.mean(frames * frames, axis=1))
    quiet = rms <= max(1e-5, min(10 ** (-50 / 20), float(rms.max()) * 0.02))
    edges = np.flatnonzero(np.diff(np.r_[False, quiet, False]))
    speech = np.ones(len(frames), dtype=np.float32)
    for start, end in edges.reshape(-1, 2):
        # Require longer gaps inside speech so ordinary stop closures retain their gestures.
        min_frames = 3 if start == 0 or end == len(frames) else 6
        if end - start >= min_frames:
            speech[start:end] = 0
    return speech


def _blind_decode_en_island(
    frame_lp: np.ndarray,
    bnd_p: np.ndarray,
    sp_p: np.ndarray,
    tone_p: np.ndarray,
    t_offset: int,
    hop_sec: float = 0.02,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    t_len, v_len = frame_lp.shape
    em = frame_lp.astype(np.float64).copy()
    em[:, V2_BLANK_ID] = -1e9
    sp = np.clip(sp_p.astype(np.float64), 1e-4, 1.0 - 1e-4)
    em[:, V2_SIL_ID] += 0.65 * np.log(1.0 - sp)
    em[:, 2:] += 0.35 * np.log(sp)[:, None]
    bnd = np.clip(bnd_p[:, 0].astype(np.float64), 0.01, 0.99)
    dyn_pen = 1.10 * (1.0 - 0.80 * bnd)
    dp = np.full((t_len, v_len), -1e18, dtype=np.float64)
    bp = np.zeros((t_len, v_len), dtype=np.int32)
    dp[0] = em[0]
    for t in range(1, t_len):
        prev = dp[t - 1]
        best_i = int(np.argmax(prev))
        sw = prev[best_i] - dyn_pen[t]
        use_sw = sw > prev
        dp[t] = np.where(use_sw, sw, prev) + em[t]
        bp[t] = np.where(use_sw, best_i, np.arange(v_len, dtype=np.int32))
    path = np.zeros(t_len, dtype=np.int32)
    path[t_len - 1] = int(np.argmax(dp[t_len - 1]))
    for t in range(t_len - 1, 0, -1):
        path[t - 1] = int(bp[t, path[t]])

    segs: List[Tuple[int, int, int]] = []
    cur_p, cur_s = int(path[0]), 0
    for t in range(1, t_len):
        if int(path[t]) != cur_p:
            segs.append((cur_s, t, cur_p))
            cur_s, cur_p = t, int(path[t])
    segs.append((cur_s, t_len, cur_p))

    phones: List[Dict[str, Any]] = []
    for s, e, pid in segs:
        if pid <= V2_SIL_ID:
            continue
        sym = ALIGN_VOCAB_V2[pid]
        conf = float(np.exp(np.clip(np.mean(frame_lp[s:e, pid]), -10.0, 0.0)))
        w0, w1 = max(0, s - 1), min(t_len, s + 2)
        syl_p = float(np.max(bnd_p[w0:w1, 1])) if s > 0 else 1.0
        t_m = tone_p[s:e].mean(axis=0)
        tid = int(np.argmax(t_m[6:])) + 6
        phones.append({
            "ipa": sym, "pid": pid,
            "start_s": round((t_offset + s) * hop_sec, 4),
            "end_s": round((t_offset + e) * hop_sec, 4),
            "dur_ms": round((e - s) * hop_sec * 1000.0, 1),
            "conf": round(conf, 3), "is_sil": False,
            "is_vowel": sym in ALIGN_V2_VOWEL_SET,
            "lang": "en", "tone_id": tid, "syl_onset_prob": syl_p,
        })
    if not phones:
        return [], []
    groups: List[List[Dict[str, Any]]] = [[phones[0]]]
    for ph in phones[1:]:
        if any(x["is_vowel"] for x in groups[-1]) and ph["syl_onset_prob"] >= 0.45:
            groups.append([ph])
        else:
            groups[-1].append(ph)
    merged: List[List[Dict[str, Any]]] = []
    for g in groups:
        if not any(x["is_vowel"] for x in g) and merged:
            merged[-1].extend(g)
        else:
            merged.append(g)
    lex = _get_en_lexicon()
    syllables: List[Dict[str, Any]] = []
    for grp in merged:
        seq = tuple(x["ipa"] for x in grp)
        matched_w = lex.get(seq)
        stressed = any(x["tone_id"] == ATONE_EN_1 for x in grp if x["is_vowel"])
        ipa_str = ("ˈ" if stressed else "") + "/" + "".join(seq) + "/"
        lbl = f"{matched_w} ({ipa_str})" if matched_w else ipa_str
        syllables.append({
            "label": lbl, "sub_label": matched_w or "", "lang": "en",
            "start_s": grp[0]["start_s"], "end_s": grp[-1]["end_s"],
            "dur_ms": round((grp[-1]["end_s"] - grp[0]["start_s"]) * 1000.0, 1),
            "phones": grp, "is_sil": False,
        })
    return syllables, phones


_JOINT_ALIGN_OUT_NAMES: Tuple[str, ...] = (
    "zh_syl_ctc_logits",
    "phone_frame_logits",
    "phone_ctc_logits",
    "boundary_logits",
    "speech_mask_logit",
    "tone_logits",
    "lang_logits",
)


def _vox2tract_has_joint_align(sess: Any) -> bool:
    out_names = {o.name for o in sess.get_outputs()}
    return all(name in out_names for name in _JOINT_ALIGN_OUT_NAMES)


def run_vox2tract_chunk(
    wav_chunk_16k: np.ndarray,
    f0_norm_chunk: np.ndarray,
    *,
    device: str = "cpu",
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, str]:
    """Run `Vox2Tract-Lite` ONNX (M33 or legacy M27) on a single chunk, returning `(tr17, pr1, gl8, h_bb, ac, dev)`."""
    from m33_onnx_runtime import is_vox2tract_m33_session, m33_phys_to_m27_dpa, run_vox2tract_m33_session

    sess, actual = LOCAL_MODEL_MANAGER.require_session("Vox2Tract-Lite", device=device)
    if is_vox2tract_m33_session(sess):
        ensure_pure_numpy_imports()
        from kf_ipa_synth.m27_contract import normalize_m27

        _, m33_phys, f0_hz, _, ac_full, _ = run_vox2tract_m33_session(sess, wav_chunk_16k)
        m27_dpa = m33_phys_to_m27_dpa(m33_phys, f0_hz)
        m27_n = normalize_m27(m27_dpa)[None, :, :]
        n_f = m27_n.shape[1]
        h_zero = np.zeros((1, n_f, 192), dtype=np.float32)
        return m27_n[:, :, :17], m27_n[:, :, 18:19], m27_n[:, :, 19:27], h_zero, ac_full, actual

    power = ofr.compute_stft_power_50hz(wav_chunk_16k)
    mel_feats = ofr.extract_pure_logmel_50hz(wav_chunk_16k, power=power)
    vq_cues = ofr.extract_vq_cues_50hz(wav_chunk_16k, power=power)
    f0_in = np.asarray(f0_norm_chunk, dtype=np.float32)
    if f0_in.ndim == 1:
        f0_in = f0_in[None, :]
    tr17, pr1, gl8, h_bb = sess.run(
        ["tract17", "pr1", "glot8", "h_backbone"],
        {"mel_feats": mel_feats, "vq_cues": vq_cues, "f0_norm": np.ascontiguousarray(f0_in)},
    )
    return tr17, pr1, gl8, h_bb, mel_feats, actual


def _run_vox2tract_joint_chunk(
    wav_chunk_16k: np.ndarray,
    f0_norm_chunk: np.ndarray,
    *,
    device: str = "cpu",
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, Tuple[np.ndarray, ...], np.ndarray, str]:
    """Run unified `Vox2TractAlign` ONNX in a single pass, returning tract outputs + 7 alignment tensors."""
    power = ofr.compute_stft_power_50hz(wav_chunk_16k)
    mel_feats = ofr.extract_pure_logmel_50hz(wav_chunk_16k, power=power)
    vq_cues = ofr.extract_vq_cues_50hz(wav_chunk_16k, power=power)
    f0_in = np.asarray(f0_norm_chunk, dtype=np.float32)
    if f0_in.ndim == 1:
        f0_in = f0_in[None, :]
    sess, actual = LOCAL_MODEL_MANAGER.require_session("Vox2Tract-Lite", device=device)
    outs = sess.run(
        ["tract17", "pr1", "glot8", "h_backbone", *_JOINT_ALIGN_OUT_NAMES],
        {"mel_feats": mel_feats, "vq_cues": vq_cues, "f0_norm": np.ascontiguousarray(f0_in)},
    )
    return outs[0], outs[1], outs[2], outs[3], tuple(outs[4:]), mel_feats, actual


def _pack_m27_norm(tr17: np.ndarray, f0_norm: np.ndarray, pr1: np.ndarray, gl8: np.ndarray) -> np.ndarray:
    f0 = f0_norm[..., None] if f0_norm.ndim == 2 else f0_norm
    return np.ascontiguousarray(np.concatenate([tr17, f0, pr1, gl8], axis=-1), dtype=np.float32)


def _decode_mandarin_blind_island(
    syl_lp_isl: np.ndarray,
    frame_lp_isl: np.ndarray,
    ctc_lp_isl: np.ndarray,
    bnd_p_isl: np.ndarray,
    sp_p_isl: np.ndarray,
    tone_p_full: np.ndarray,
    *,
    ia: int,
    ib: int,
    n_f: int,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]], float]:
    """Decode a Mandarin speech island `[ia, ib)` in blind mode with tone-consistent phoneme templates."""
    ensure_pure_numpy_imports()
    from tt3.mandarin_unt_ipa import ZH_ID_TO_SYL, ZH_SYL_BLANK_ID, add_pinyin_tone_mark, pinyin_to_unt_phones

    ids = syl_lp_isl.argmax(axis=-1)
    py_seq: List[Tuple[str, int]] = []
    prev = ZH_SYL_BLANK_ID
    for t_rel, cid in enumerate(ids.tolist()):
        if cid != prev and cid >= 2 and cid in ZH_ID_TO_SYL:
            py_seq.append((ZH_ID_TO_SYL[cid], t_rel))
        prev = cid
    if not py_seq:
        return [], [], 0.0

    def _build_zh_island_groups(tone_seq: Sequence[int]):
        groups, flat_pids, opt_sil = [], [], []
        for (base_py, _), t_val in zip(py_seq, tone_seq):
            unt_phs = pinyin_to_unt_phones(base_py, tone=t_val)
            pids_s = [ALIGN_V2_IPA_TO_ID[p] for p in unt_phs if p in ALIGN_V2_IPA_TO_ID]
            if not pids_s:
                continue
            groups.append((base_py, t_val, [ALIGN_VOCAB_V2[x] for x in pids_s], pids_s))
            for k_i, pid_x in enumerate(pids_s):
                flat_pids.append(pid_x)
                opt_sil.append(k_i == len(pids_s) - 1)
        return groups, flat_pids, opt_sil

    def _decode_group_tones(groups, spans_loc):
        out_tones: List[int] = []
        cursor = 0
        for _, _, _, pids_s in groups:
            s_first = round(ia * 0.02 + spans_loc[cursor][0], 4)
            e_last = round(ia * 0.02 + spans_loc[cursor + len(pids_s) - 1][1], 4)
            cursor += len(pids_s)
            tf0 = max(0, min(n_f - 1, int(round(s_first / 0.02))))
            tf1 = max(tf0 + 1, min(n_f, int(round(e_last / 0.02))))
            out_tones.append(int(np.argmax(tone_p_full[tf0:tf1, 1:6].mean(axis=0))) + 1)
        return out_tones

    init_tones: List[int] = []
    for idx_py, (_, t_rel) in enumerate(py_seq):
        t_next = py_seq[idx_py + 1][1] if idx_py + 1 < len(py_seq) else (ib - ia)
        ra = max(0, min(ib - ia - 1, t_rel))
        rb = max(ra + 1, min(ib - ia, t_next))
        init_tones.append(int(np.argmax(tone_p_full[ia + ra : ia + rb, 1:6].mean(axis=0))) + 1)

    s_groups_b, f_pids_b, o_sil_b = _build_zh_island_groups(init_tones)
    if not f_pids_b:
        return [], [], 0.0
    sp_loc, sc_loc = _viterbi_guided_align_v2(
        frame_lp_isl, ctc_lp_isl, bnd_p_isl, sp_p_isl, f_pids_b, optional_sil_after=o_sil_b
    )
    refined_tones = _decode_group_tones(s_groups_b, sp_loc)
    if len(refined_tones) == len(py_seq):
        prev_ipas = [g[2] for g in s_groups_b]
        s_groups_2, f_pids_2, o_sil_2 = _build_zh_island_groups(refined_tones)
        if f_pids_2 and [g[2] for g in s_groups_2] != prev_ipas:
            sp_loc_2, sc_loc_2 = _viterbi_guided_align_v2(
                frame_lp_isl, ctc_lp_isl, bnd_p_isl, sp_p_isl, f_pids_2, optional_sil_after=o_sil_2
            )
            tones_after_2 = _decode_group_tones(s_groups_2, sp_loc_2)
            if tones_after_2 == refined_tones:
                s_groups_b, sp_loc, sc_loc = s_groups_2, sp_loc_2, sc_loc_2
            else:
                s_groups_3, f_pids_3, o_sil_3 = _build_zh_island_groups(tones_after_2)
                if f_pids_3:
                    sp_loc, sc_loc = _viterbi_guided_align_v2(
                        frame_lp_isl, ctc_lp_isl, bnd_p_isl, sp_p_isl, f_pids_3, optional_sil_after=o_sil_3
                    )
                    s_groups_b = s_groups_3
        else:
            s_groups_b = [
                (base_py, t_fin, ipas_s, pids_s)
                for (base_py, _, ipas_s, pids_s), t_fin in zip(s_groups_b, refined_tones)
            ]

    syllables_out: List[Dict[str, Any]] = []
    phones_out: List[Dict[str, Any]] = []
    ci = 0
    for base_py, t_num, ipas_s, pids_s in s_groups_b:
        sub_p: List[Dict[str, Any]] = []
        for pid_x, ipa_x in zip(pids_s, ipas_s):
            ls, le, _, lsc = sp_loc[ci]
            ci += 1
            s_abs = round(ia * 0.02 + ls, 4)
            e_abs = round(ia * 0.02 + le, 4)
            ph_o = {
                "ipa": ipa_x, "pid": pid_x, "start_s": s_abs, "end_s": e_abs,
                "dur_ms": round((e_abs - s_abs) * 1000.0, 1),
                "conf": round(float(np.exp(np.clip(lsc, -8.0, 0.0))), 3),
                "is_sil": False, "is_vowel": ipa_x in ALIGN_V2_VOWEL_SET, "lang": "zh",
            }
            sub_p.append(ph_o)
            phones_out.append(ph_o)
        py_mark = add_pinyin_tone_mark(base_py, t_num)
        syllables_out.append({
            "label": py_mark, "sub_label": f"{base_py}{t_num}", "lang": "zh", "tone_id": t_num,
            "start_s": sub_p[0]["start_s"], "end_s": sub_p[-1]["end_s"],
            "dur_ms": round((sub_p[-1]["end_s"] - sub_p[0]["start_s"]) * 1000.0, 1),
            "phones": sub_p, "is_sil": False,
        })
    return syllables_out, phones_out, float(sc_loc)


_blind_decode_m33_narrow_island = blind_decode_m33_narrow_island


def analyze_waveform_onnx(
    wav_16k: np.ndarray,
    *,
    text: str = "",
    lang: str = "auto",
    apply_silence_mask: bool = True,
    alignment_mode: Optional[str] = None,
    device: str = "cpu",
    vtln_mode: str = "off",
    vtln_alpha_pharynx: Optional[float] = None,
    vtln_alpha_oral: Optional[float] = None,
    vtln_f_break_hz: float = 1800.0,
    mel_mean_ref: Optional[np.ndarray] = None,
    mel_ref_wav_16k: Optional[np.ndarray] = None,
) -> Tuple[Dict[str, Any], str]:
    """Pure-ONNX end-to-end `SwiftF0/WideF0` + `Vox2Tract-Lite` (M33 or M27) + `Vox2Align` (M33 or v2) analysis."""
    ensure_pure_numpy_imports()
    from kf_ipa_synth.m27_contract import denormalize_m27, normalize_f0_m27
    from m33_onnx_runtime import (
        M33_INDEX,
        REST_M33_PHYS,
        compute_m33_log_mel_mean_np,
        compute_m33_pitch_cues_np,
        estimate_fitch_giedd_vtln_np,
        extract_m33_acoustic_165_np,
        extract_m33_wide_f0_np,
        is_vox2align_m33_session,
        is_vox2tract_m33_session,
        load_vox2align_m33_vocab,
        m33_phys_to_m27_dpa,
        run_vox2align_m33_session,
        run_vox2tract_m33_session,
    )

    t0 = time.perf_counter()
    w = np.asarray(wav_16k, dtype=np.float32).reshape(-1)
    n_f = len(w) // ofr.HOP_SAMPLES_16K
    if n_f < 4:
        return {"ok": False, "error": "音频过短（不足 80 ms）"}, "cpu"
    w = np.ascontiguousarray(w[: n_f * ofr.HOP_SAMPLES_16K], dtype=np.float32)
    total_sec = n_f * 0.02

    # Ensure required models are enabled up-front before running work
    vt_sess, actual_dev = LOCAL_MODEL_MANAGER.require_session("Vox2Tract-Lite", device=device)
    vt_is_m33 = is_vox2tract_m33_session(vt_sess)
    joint_align = (not vt_is_m33) and _vox2tract_has_joint_align(vt_sess)
    need_align = alignment_mode != "none" or apply_silence_mask
    has_custom_aligner = (
        LOCAL_MODEL_MANAGER.is_enabled("Vox2Align-Lite v2")
        and LOCAL_MODEL_MANAGER.slot_status("Vox2Align-Lite v2").get("source") == "external"
    )
    use_joint_align = (
        joint_align
        and not has_custom_aligner
        and (
            alignment_mode in ("guided", "blind")
            or (need_align and LOCAL_MODEL_MANAGER.is_enabled("Vox2Align-Lite v2"))
        )
    )
    v2_sess = None
    v2_is_m33 = False
    if need_align and not use_joint_align:
        if (alignment_mode in ("guided", "blind") and not joint_align) or LOCAL_MODEL_MANAGER.is_enabled("Vox2Align-Lite v2"):
            v2_sess, _ = LOCAL_MODEL_MANAGER.require_session("Vox2Align-Lite v2", device=device)
            v2_is_m33 = is_vox2align_m33_session(v2_sess)

    t_net = time.perf_counter()
    ac165_full: Optional[np.ndarray] = None
    pc4_full: Optional[np.ndarray] = None
    m33_phys_raw: Optional[np.ndarray] = None
    cached_full_mel: Optional[np.ndarray] = None
    joint_align_outputs: Optional[Tuple[np.ndarray, ...]] = None
    h_bb: Optional[np.ndarray] = None
    m27_norm_for_v2: Optional[np.ndarray] = None

    anatomy_vtln_meta: Optional[Dict[str, Any]] = None
    if vt_is_m33:
        f0_hz, vm_f0 = extract_m33_wide_f0_np(w)
        pc4_full = compute_m33_pitch_cues_np(w, f0_hz, vm_f0)
        vtln_cfg = estimate_fitch_giedd_vtln_np(
            f0_hz,
            vm_f0,
            mode=vtln_mode,
            alpha_pharynx=vtln_alpha_pharynx,
            alpha_oral=vtln_alpha_oral,
            f_break_hz=vtln_f_break_hz,
        )
        mel_ref_vec = mel_mean_ref
        if mel_ref_vec is None and mel_ref_wav_16k is not None:
            mel_ref_vec = compute_m33_log_mel_mean_np(
                mel_ref_wav_16k,
                alpha_pharynx=vtln_cfg["alpha_pharynx"],
                alpha_oral=vtln_cfg["alpha_oral"],
                f_break_hz=vtln_cfg["f_break_hz"],
            )
        use_custom_ac = bool(vtln_cfg["active"] or mel_ref_vec is not None)
        need_v2_m33 = v2_sess is not None and v2_is_m33
        # Keep Vox2Align-Lite v2 inputs strictly unwarped even when two-slope VTLN warps Vox2Tract-Lite inputs.
        ac165_align = extract_m33_acoustic_165_np(w) if (need_v2_m33 or not use_custom_ac) else None
        ac165_tract = (
            extract_m33_acoustic_165_np(
                w,
                alpha_pharynx=vtln_cfg["alpha_pharynx"],
                alpha_oral=vtln_cfg["alpha_oral"],
                f_break_hz=vtln_cfg["f_break_hz"],
                mel_mean_ref=mel_ref_vec,
            )
            if use_custom_ac
            else ac165_align
        )
        _, m33_phys_raw, f0_hz, vm_f0, _, pc4_full = run_vox2tract_m33_session(
            vt_sess, w, f0_hz=f0_hz, voiced=vm_f0, ac_full=ac165_tract, pc_full=pc4_full,
        )
        ac165_full = ac165_align
        anatomy_vtln_meta = {**vtln_cfg, "used_mel_ref": bool(mel_ref_vec is not None)}
        m27_raw = m33_phys_to_m27_dpa(m33_phys_raw, f0_hz)
    else:
        f0_hz, vm_f0 = extract_swift_f0_50hz(w, fmin=46.875, fmax=2093.75, num_frames=n_f)
        f0_norm = normalize_f0_m27(f0_hz)
        f0_align_norm = normalize_f0_m27(np.clip(f0_hz, 55.0, 550.0))
        if n_f <= 240:
            if use_joint_align:
                tr17, pr1, gl8, h_bb, joint_align_outputs, cached_full_mel, actual_dev = _run_vox2tract_joint_chunk(
                    w, f0_norm, device=device
                )
            else:
                tr17, pr1, gl8, h_bb, cached_full_mel, actual_dev = run_vox2tract_chunk(w, f0_norm, device=device)
            m27_norm = _pack_m27_norm(tr17, f0_norm[None, :], pr1, gl8)
            m27_norm_for_v2 = _pack_m27_norm(tr17, f0_align_norm[None, :], pr1, gl8)
        else:
            chunks = ofr.plan_silence_chunks(w, sr=ofr.SAMPLE_RATE_16K, max_chunk_sec=4.8, min_chunk_sec=1.6, target_chunk_sec=3.8)
            ctx_f = 20
            h_parts, m_parts, mv2_parts = [], [], []
            j_parts: List[List[np.ndarray]] = [[] for _ in range(len(_JOINT_ALIGN_OUT_NAMES))]
            for ch in chunks:
                f0_i = int(ch["start_16k"]) // ofr.HOP_SAMPLES_16K
                f1_i = int(ch["end_16k"]) // ofr.HOP_SAMPLES_16K
                if f1_i <= f0_i:
                    continue
                cf0 = max(0, f0_i - ctx_f)
                cf1 = min(n_f, f1_i + ctx_f)
                if use_joint_align:
                    tr_c, pr_c, gl_c, h_c, j_c, _, actual_dev = _run_vox2tract_joint_chunk(
                        w[cf0 * ofr.HOP_SAMPLES_16K : cf1 * ofr.HOP_SAMPLES_16K],
                        f0_norm[cf0:cf1],
                        device=device,
                    )
                else:
                    tr_c, pr_c, gl_c, h_c, _, actual_dev = run_vox2tract_chunk(
                        w[cf0 * ofr.HOP_SAMPLES_16K : cf1 * ofr.HOP_SAMPLES_16K],
                        f0_norm[cf0:cf1],
                        device=device,
                    )
                    j_c = None
                s_off = f0_i - cf0
                s_end = s_off + (f1_i - f0_i)
                h_parts.append(h_c[:, s_off:s_end])
                m_parts.append(_pack_m27_norm(tr_c[:, s_off:s_end], f0_norm[None, f0_i:f1_i], pr_c[:, s_off:s_end], gl_c[:, s_off:s_end]))
                mv2_parts.append(_pack_m27_norm(tr_c[:, s_off:s_end], f0_align_norm[None, f0_i:f1_i], pr_c[:, s_off:s_end], gl_c[:, s_off:s_end]))
                if j_c is not None:
                    for ji, arr_j in enumerate(j_c):
                        j_parts[ji].append(arr_j[:, s_off:s_end])
            h_bb = np.concatenate(h_parts, axis=1)
            m27_norm = np.concatenate(m_parts, axis=1)
            m27_norm_for_v2 = np.concatenate(mv2_parts, axis=1)
            if use_joint_align and j_parts[0]:
                joint_align_outputs = tuple(np.concatenate(parts, axis=1) for parts in j_parts)
        m27_raw = denormalize_m27(m27_norm[0])
    t_vt = time.perf_counter()

    m33_align_vocab: Optional[Dict[str, Any]] = None
    if joint_align_outputs is not None:
        syl_lp = _log_softmax(joint_align_outputs[0][0], axis=-1)
        frame_lp = _log_softmax(joint_align_outputs[1][0], axis=-1)
        ctc_lp = _log_softmax(joint_align_outputs[2][0], axis=-1)
        bnd_p = _sigmoid(joint_align_outputs[3][0])
        sp_p = _sigmoid(joint_align_outputs[4][0])
        tone_p = _softmax(joint_align_outputs[5][0], axis=-1)
        lang_p = _softmax(joint_align_outputs[6][0], axis=-1)
    elif v2_sess is not None and v2_is_m33:
        if ac165_full is None:
            ac165_full = extract_m33_acoustic_165_np(w)
        if pc4_full is None:
            pc4_full = compute_m33_pitch_cues_np(w, f0_hz, vm_f0)
        m33_out = run_vox2align_m33_session(v2_sess, ac165_full, pc4_full, lang=lang)
        m33_align_vocab = load_vox2align_m33_vocab(LOCAL_MODEL_MANAGER.active_path("Vox2Align-Lite v2"))
        syl_lp = np.zeros((n_f, 415), dtype=np.float32)
        frame_lp = _log_softmax(m33_out["phone_frame_logits"], axis=-1)
        ctc_lp = _log_softmax(m33_out["phone_ctc_logits"], axis=-1)
        bnd_p = _sigmoid(m33_out["bnd_logits"])
        sp_p = _sigmoid(m33_out["speech_logit"])
        tone_p = np.zeros((n_f, 8), dtype=np.float32)
        lang_p = _softmax(m33_out["lang_logits"], axis=-1)
    elif v2_sess is not None:
        assert h_bb is not None and m27_norm_for_v2 is not None
        v2_out_names = [
            "zh_syl_ctc_logits", "phone_frame_logits", "phone_ctc_logits",
            "boundary_logits", "speech_mask_logit", "tone_logits", "lang_logits",
        ]
        if n_f <= 480:
            mel_v2 = cached_full_mel if cached_full_mel is not None else ofr.extract_pure_logmel_50hz(w)
            outs = v2_sess.run(
                v2_out_names,
                {
                    "mel_feats": np.ascontiguousarray(mel_v2, dtype=np.float32),
                    "h_backbone": np.ascontiguousarray(h_bb, dtype=np.float32),
                    "m27_norm": np.ascontiguousarray(m27_norm_for_v2, dtype=np.float32),
                },
            )
            syl_lp = _log_softmax(outs[0][0], axis=-1)
            frame_lp = _log_softmax(outs[1][0], axis=-1)
            ctc_lp = _log_softmax(outs[2][0], axis=-1)
            bnd_p = _sigmoid(outs[3][0])
            sp_p = _sigmoid(outs[4][0])
            tone_p = _softmax(outs[5][0], axis=-1)
            lang_p = _softmax(outs[6][0], axis=-1)
        else:
            v2_chunks = ofr.plan_silence_chunks(w, sr=ofr.SAMPLE_RATE_16K, max_chunk_sec=9.6, min_chunk_sec=3.0, target_chunk_sec=7.5)
            ctx_v2 = 25
            syl_l, frm_l, ctc_l, bnd_l, sp_l, ton_l, lng_l = [], [], [], [], [], [], []
            for ch in v2_chunks:
                f0_i = int(ch["start_16k"]) // ofr.HOP_SAMPLES_16K
                f1_i = int(ch["end_16k"]) // ofr.HOP_SAMPLES_16K
                if f1_i <= f0_i:
                    continue
                cf0 = max(0, f0_i - ctx_v2)
                cf1 = min(n_f, f1_i + ctx_v2)
                mel_c = ofr.extract_pure_logmel_50hz(w[cf0 * ofr.HOP_SAMPLES_16K : cf1 * ofr.HOP_SAMPLES_16K])
                outs_c = v2_sess.run(
                    v2_out_names,
                    {
                        "mel_feats": np.ascontiguousarray(mel_c, dtype=np.float32),
                        "h_backbone": np.ascontiguousarray(h_bb[:, cf0:cf1], dtype=np.float32),
                        "m27_norm": np.ascontiguousarray(m27_norm_for_v2[:, cf0:cf1], dtype=np.float32),
                    },
                )
                s_off = f0_i - cf0
                s_end = s_off + (f1_i - f0_i)
                syl_l.append(_log_softmax(outs_c[0][0, s_off:s_end], axis=-1))
                frm_l.append(_log_softmax(outs_c[1][0, s_off:s_end], axis=-1))
                ctc_l.append(_log_softmax(outs_c[2][0, s_off:s_end], axis=-1))
                bnd_l.append(_sigmoid(outs_c[3][0, s_off:s_end]))
                sp_l.append(_sigmoid(outs_c[4][0, s_off:s_end]))
                ton_l.append(_softmax(outs_c[5][0, s_off:s_end], axis=-1))
                lng_l.append(_softmax(outs_c[6][0, s_off:s_end], axis=-1))
            syl_lp = np.concatenate(syl_l, axis=0)
            frame_lp = np.concatenate(frm_l, axis=0)
            ctc_lp = np.concatenate(ctc_l, axis=0)
            bnd_p = np.concatenate(bnd_l, axis=0)
            sp_p = np.concatenate(sp_l, axis=0)
            tone_p = np.concatenate(ton_l, axis=0)
            lang_p = np.concatenate(lng_l, axis=0)
    else:
        syl_lp = np.zeros((n_f, 415), dtype=np.float32)
        frame_lp = np.zeros((n_f, len(ALIGN_VOCAB_V2)), dtype=np.float32)
        ctc_lp = np.zeros((n_f, len(ALIGN_VOCAB_V2)), dtype=np.float32)
        bnd_p = np.zeros((n_f, 2), dtype=np.float32)
        sp_p = _quiet_pause_speech_mask(w) if apply_silence_mask else np.ones(n_f, dtype=np.float32)
        tone_p = np.zeros((n_f, 8), dtype=np.float32)
        lang_p = np.zeros((n_f, 3), dtype=np.float32)
    t_al = time.perf_counter()

    raw_pr_pa = (
        m33_phys_raw[:, M33_INDEX["PR"]]
        if m33_phys_raw is not None
        else (m27_raw[:, 18] / np.float32(10.0))
    )
    sp_p_eff = _rescue_low_energy_speech_prob(
        w,
        sp_p,
        raw_pr_pa=raw_pr_pa,
        voiced_mask=vm_f0.astype(np.float32),
    )

    m27_masked, smooth_gate = apply_speech_mask_to_m27(m27_raw, sp_p_eff)
    m33_phys_masked: Optional[np.ndarray] = None
    if m33_phys_raw is not None:
        g_col = smooth_gate[: len(m33_phys_raw), None]
        m33_phys_masked = (g_col * m33_phys_raw + (1.0 - g_col) * REST_M33_PHYS[None, :]).astype(np.float32)

    sil_idx = sp_p_eff < 0.35
    if int(np.sum(sil_idx)) >= 3:
        tongue_cols = [8, 9, 10, 11]
        raw_sil_jitter = float(np.mean(np.std(m27_raw[sil_idx][:, tongue_cols], axis=0)))
        msk_sil_jitter = float(np.mean(np.std(m27_masked[sil_idx][:, tongue_cols], axis=0)))
    else:
        raw_sil_jitter = msk_sil_jitter = 0.0

    text_clean = unicodedata.normalize("NFKC", text or "").replace("’", "'").strip()
    mode = alignment_mode or ("guided" if text_clean else "blind")
    if lang == "ipa" and mode == "guided":
        mode = "blind"
    if v2_sess is None and joint_align_outputs is None:
        mode = "none"
    alignment_error = None
    align_score = 0.0
    phones: List[Dict[str, Any]] = []
    syllables: List[Dict[str, Any]] = []
    english_word_spans: List[Tuple[float, float, str]] = []

    if mode == "guided":
        mode, alignment_error, phones, syllables, english_word_spans, align_score = decode_guided_alignment(
            w, text_clean, lang, frame_lp, ctc_lp, bnd_p, sp_p_eff, strict=alignment_mode == "guided",
        )
        # Protect any guided-aligned non-silence phone whose waveform carries audible energy
        # (e.g. very soft creaky/breathy/whispered syllables at the end of an utterance).
        if phones:
            frames_w = w[: n_f * ofr.HOP_SAMPLES_16K].reshape(n_f, ofr.HOP_SAMPLES_16K)
            rms_w = np.sqrt(np.mean(frames_w * frames_w, axis=1) + np.float32(1e-12))
            rms_p95_w = float(np.percentile(rms_w, 95)) if n_f >= 5 else float(np.max(rms_w))
            min_aud_rms = max(8e-4, rms_p95_w * 0.012)
            lifted = False
            sp_guided = sp_p_eff.copy()
            for ph in phones:
                if ph.get("is_sil"):
                    continue
                i0 = max(0, int(round(float(ph["start_s"]) * 50.0)))
                i1 = min(n_f, int(round(float(ph["end_s"]) * 50.0)))
                if i1 <= i0:
                    continue
                seg_rms = rms_w[i0:i1]
                if float(np.max(seg_rms)) >= min_aud_rms:
                    aud_mask = seg_rms >= (min_aud_rms * 0.5)
                    if np.any(aud_mask):
                        sp_guided[i0:i1] = np.where(aud_mask, np.maximum(sp_guided[i0:i1], np.float32(0.92)), sp_guided[i0:i1])
                        lifted = True
            if lifted:
                sp_p_eff = sp_guided
                m27_masked, smooth_gate = apply_speech_mask_to_m27(m27_raw, sp_p_eff)
                if m33_phys_raw is not None:
                    g_col = smooth_gate[: len(m33_phys_raw), None]
                    m33_phys_masked = (g_col * m33_phys_raw + (1.0 - g_col) * REST_M33_PHYS[None, :]).astype(np.float32)
    if mode == "blind":
        islands: List[Tuple[int, int]] = []
        in_isl, i0, sil_run = False, 0, 0
        for t in range(n_f):
            if sp_p_eff[t] >= 0.38:
                if not in_isl:
                    i0 = max(0, t - 1)
                    in_isl = True
                sil_run = 0
            elif in_isl:
                sil_run += 1
                if sil_run >= 6:
                    islands.append((i0, min(n_f, t - sil_run + 2)))
                    in_isl = False
        if in_isl:
            islands.append((i0, n_f))

        for ia, ib in islands:
            if ib - ia < 3:
                continue
            if v2_is_m33 and m33_align_vocab is not None:
                isl_syls, isl_phs = blind_decode_m33_narrow_island(
                    frame_lp[ia:ib], bnd_p[ia:ib], sp_p_eff[ia:ib], lang_p[ia:ib],
                    m33_align_vocab["vocab"], m33_align_vocab["lang_names"], t_offset=ia,
                    force_lang="ipa" if lang == "ipa" else None,
                )
                syllables.extend(isl_syls)
                phones.extend(isl_phs)
            elif lang == "ipa":
                isl_syls, isl_phs = blind_decode_m33_narrow_island(
                    frame_lp[ia:ib], bnd_p[ia:ib], sp_p_eff[ia:ib], lang_p[ia:ib],
                    ALIGN_VOCAB_V2, ("auto_ipa", "zh", "en"), t_offset=ia, force_lang="ipa",
                )
                syllables.extend(isl_syls)
                phones.extend(isl_phs)
            elif float(lang_p[ia:ib, ALANG_ZH].sum()) >= float(lang_p[ia:ib, ALANG_EN].sum()):
                zh_syls, zh_phs, sc_loc = _decode_mandarin_blind_island(
                    syl_lp[ia:ib],
                    frame_lp[ia:ib],
                    ctc_lp[ia:ib],
                    bnd_p[ia:ib, 0],
                    sp_p_eff[ia:ib],
                    tone_p,
                    ia=ia,
                    ib=ib,
                    n_f=n_f,
                )
                if zh_syls:
                    align_score = sc_loc
                    syllables.extend(zh_syls)
                    phones.extend(zh_phs)
            else:
                en_syls, en_phs = _blind_decode_en_island(frame_lp[ia:ib], bnd_p[ia:ib], sp_p_eff[ia:ib], tone_p[ia:ib], t_offset=ia)
                syllables.extend(en_syls)
                phones.extend(en_phs)

    sp_spans: List[Tuple[float, float, str]] = []
    in_sp = bool(sp_p_eff[0] >= 0.42)
    s0 = 0
    for fi in range(1, n_f):
        cur_sp = bool(sp_p_eff[fi] >= 0.42)
        if cur_sp != in_sp:
            sp_spans.append((s0 * 0.02, fi * 0.02, "speech" if in_sp else "sil"))
            s0 = fi
            in_sp = cur_sp
    sp_spans.append((s0 * 0.02, n_f * 0.02, "speech" if in_sp else "sil"))

    tg_str = _export_praat_textgrid(
        total_sec, syllables, phones, speech_spans=sp_spans, english_word_spans=english_word_spans
    ) if mode != "none" else ""
    if joint_align_outputs is not None:
        v2_file = LOCAL_MODEL_MANAGER.active_path("Vox2Tract-Lite").name
        align_ver = "joint-v4" if "v4" in v2_file.lower() else "joint-v3"
        align_step = 10000 if align_ver == "joint-v4" else 35000
    elif v2_is_m33:
        v2_file = LOCAL_MODEL_MANAGER.active_path("Vox2Align-Lite v2").name
        v_sz = len(m33_align_vocab["vocab"]) if m33_align_vocab is not None else int(frame_lp.shape[-1])
        align_ver = f"m33-{v_sz}"
        align_step = 24000
    else:
        v2_file = LOCAL_MODEL_MANAGER.active_path("Vox2Align-Lite v2").name
        align_ver = "v2"
        align_step = 20000
    out_dict: Dict[str, Any] = {
        "ok": True,
        "mode": mode,
        "alignment_error": alignment_error,
        "model_meta": {"version": align_ver, "step": align_step, "file": v2_file, "runtime": "onnx"},
        "total_sec": round(total_sec, 3),
        "n_frames": n_f,
        "vt_ms": round((t_vt - t_net) * 1000.0, 1),
        "align_ms": round((t_al - t_vt) * 1000.0, 1),
        "total_ms": round((time.perf_counter() - t0) * 1000.0, 1),
        "align_score": round(align_score, 3),
        "syllables": syllables,
        "phones": phones,
        "speech_mask": [round(float(x), 3) for x in smooth_gate],
        "phone_bnd_prob": [round(float(x), 3) for x in bnd_p[:, 0]],
        "syl_bnd_prob": [round(float(x), 3) for x in bnd_p[:, 1]],
        "f0_hz": [round(float(f0_hz[i]), 1) if vm_f0[i] else 0.0 for i in range(n_f)],
        "tract_compare": {
            "t": [round((i + 0.5) * 0.02, 3) for i in range(n_f)],
            "raw_ttx": [round(float(v), 3) for v in m27_raw[:, 10]],
            "raw_tty": [round(float(v), 3) for v in m27_raw[:, 11]],
            "raw_tcx": [round(float(v), 3) for v in m27_raw[:, 8]],
            "raw_tcy": [round(float(v), 3) for v in m27_raw[:, 9]],
            "masked_ttx": [round(float(v), 3) for v in m27_masked[:, 10]],
            "masked_tty": [round(float(v), 3) for v in m27_masked[:, 11]],
            "masked_tcx": [round(float(v), 3) for v in m27_masked[:, 8]],
            "masked_tcy": [round(float(v), 3) for v in m27_masked[:, 9]],
            "raw_sil_jitter_cm": round(raw_sil_jitter, 4),
            "masked_sil_jitter_cm": round(msk_sil_jitter, 4),
        },
        "m27_phys": m27_masked if apply_silence_mask else m27_raw,
        "textgrid": tg_str,
    }
    if m33_phys_raw is not None:
        out_dict["m33_phys"] = m33_phys_masked if (apply_silence_mask and m33_phys_masked is not None) else m33_phys_raw
        out_dict["m33_f0_hz"] = f0_hz.astype(np.float32)
        out_dict["m33_voiced"] = vm_f0.astype(np.float32)
    if anatomy_vtln_meta is not None:
        out_dict["anatomy_vtln"] = anatomy_vtln_meta
    return out_dict, actual_dev


# ---------------------------------------------------------------------------
# 7. Text2Prosody-Lite (ONNX, zero-torch)
# ---------------------------------------------------------------------------

_PROSODY_VOCAB_LIMITS_CACHE: "weakref.WeakKeyDictionary[Any, Tuple[int, int]]" = weakref.WeakKeyDictionary()


def clear_prosody_vocab_cache() -> None:
    """Clear cached Text2Prosody vocab limit probes on model hot-swap or unload."""
    _PROSODY_VOCAB_LIMITS_CACHE.clear()


def _detect_prosody_vocab_limits(session: Any, phon_feat_dim: int) -> Tuple[int, int]:
    """Detect whether loaded Text2Prosody ONNX genuinely distinguishes extended Japanese pitch-accent IDs."""
    try:
        cached = _PROSODY_VOCAB_LIMITS_CACHE.get(session)
        if cached is not None:
            return cached
    except TypeError:
        pass
    try:
        phon_feat = np.zeros((1, 2, phon_feat_dim), dtype=np.float32)
        phon_feat[0, :, 1] = 1.0
        pos_struct = np.zeros((1, 2, 10), dtype=np.float32)
        pos_struct[0, :, 1] = 1.0
        pos_struct[0, 1, 2] = 1.0
        pos_struct[0, 1, 5] = 1.0
        common = {
            "phon_feat": phon_feat,
            "pos_struct": pos_struct,
            "lang_id": np.array([[4, 4]], dtype=np.int64),
            "punct_id": np.array([[0, 2]], dtype=np.int64),
            "role_id": np.zeros((1, 2), dtype=np.int64),
        }
        f0_hl = np.asarray(
            session.run(["f0_st3"], {**common, "tone_stress_id": np.array([[12, 10]], dtype=np.int64)})[0],
            dtype=np.float32,
        )
        f0_lh = np.asarray(
            session.run(["f0_st3"], {**common, "tone_stress_id": np.array([[10, 11]], dtype=np.int64)})[0],
            dtype=np.float32,
        )
        max_diff = float(np.max(np.abs(f0_hl - f0_lh)))
        limits = (7, 15) if max_diff > 0.05 else (3, 9)
    except Exception:
        limits = (3, 9)
    try:
        _PROSODY_VOCAB_LIMITS_CACHE[session] = limits
    except TypeError:
        pass
    return limits


def predict_prosody_timeline_onnx(
    text: str,
    *,
    lang: str = "zh",
    base_f0: float = 165.0,
    speed_scale: float = 1.0,
    pitch_scale: float = 1.35,
    tone_sandhi: bool = True,
    ja_moras: Optional[List[Dict[str, Any]]] = None,
    ipa_syllables: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    ensure_pure_numpy_imports()
    session, _ = LOCAL_MODEL_MANAGER.require_session("Text2Prosody-Lite", device="cpu")
    shape = session.get_inputs()[0].shape
    dimension = shape[2] if len(shape) >= 3 and shape[2] in (22, 32) else 22
    max_lang_id, max_tone_id = _detect_prosody_vocab_limits(session, dimension)
    steps = prosody_inference_steps(
        text, phon_feat_dim=dimension, model_file=LOCAL_MODEL_MANAGER.active_path("Text2Prosody-Lite").name,
        lang=lang, base_f0=base_f0, speed_scale=speed_scale, pitch_scale=pitch_scale, tone_sandhi=tone_sandhi,
        ja_moras=ja_moras, ipa_syllables=ipa_syllables, max_lang_id=max_lang_id, max_tone_id=max_tone_id,
    )
    try:
        names, feeds = next(steps)
        steps.send(session.run(names, feeds))
    except StopIteration as result:
        return result.value
    raise RuntimeError("Unexpected additional prosody inference step")


__all__ = [
    "ModelUnloadedError",
    "analyze_waveform_onnx",
    "apply_soft_onset_200hz",
    "apply_speech_mask_to_m27",
    "apply_unreleased_zero_pressure_200hz",
    "denoise_channel_dpdfnet",
    "enforce_release_modes_50hz",
    "ensure_pure_numpy_imports",
    "extract_speaker_embedding",
    "extract_swift_f0_50hz",
    "is_unreleased_coda_glottal_stop",
    "load_speaker_profile_embedding",
    "predict_ipa2tract",
    "predict_prosody_timeline_onnx",
    "predict_tract_area_cm2",
    "run_vox2tract_chunk",
    "synthesize_tract2vox",
]
