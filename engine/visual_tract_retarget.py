"""Anatomical visual vocal-tract retargeting & jerk-free kinematic steering for VoxFigura.

Decouples 2D/3D visual vocal-tract rendering from the frozen M33 neural vocoder
manifold (`AGENTS.md §6`):
  - The acoustic M33 trajectory sent to `Tract2Vox-Lite` stays bit-identical.
  - The 19-dim JD2 visual display trajectory (`tract_control_50hz`) is steered
    toward cleaned anatomical IPA targets (`engine/reference_library/poses.json`
    + compositional diacritic rules + affricate two-phase split + missing core
    symbols) strictly on each phone's primary Recasens (1997) DAC articulators.
  - Steering operates on a 200 Hz kinematic grid (`dt = 5 ms`) using:
      1. Core-mean residual errors with C² physiological deadzones and
         manner-dependent variance damping (preserves natural neural micro-motion).
      2. Lindblom (1963) duration-adaptive target undershoot for short segments.
      3. Organ-asynchronous zero-lag/anticipatory 2+2-order critically damped
         filtering (strictly non-negative kernel, zero overshoot, C² smooth).
      4. State-continuous time-varying-stiffness 3rd-order ODE for ballistic
         stop/affricate closures (eliminates dual-track phase-skew bounce).
      5. Physiological acceleration guard + C² tanh soft-wall parameter bounds.

Pure NumPy (+ optional SciPy `lfilter` acceleration) so desktop Python, browser
Pyodide (`browser-ipa2tract.worker.ts`), and `lisao-lab` run the exact same code.
"""
from __future__ import annotations

import json
import math
from pathlib import Path
import threading
from typing import Any, Dict, List, Optional, Sequence, Tuple
import unicodedata

import numpy as np

try:
    from scipy.signal import lfilter as _scipy_lfilter, lfilter_zi as _scipy_lfilter_zi
except Exception:  # pragma: no cover
    _scipy_lfilter = None
    _scipy_lfilter_zi = None

from validation import TRACT19_JD2_MAX, TRACT19_JD2_MIN

# 19-dim JD2 VTL tract layout:
#  0:HX  1:HY  2:JX  3:JA  4:LP  5:LD  6:VS  7:VO
#  8:TCX 9:TCY 10:TTX 11:TTY 12:TBX 13:TBY 14:TRX 15:TRY 16:TS1 17:TS2 18:TS3
TRACT17_TO_19 = np.array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 16, 17, 18], dtype=np.int64)
TRACT19_ACTIVE_17 = TRACT17_TO_19  # Indices excluding auto-root TRX(14), TRY(15)

_IDX_HX, _IDX_HY, _IDX_JX, _IDX_JA = 0, 1, 2, 3
_IDX_LP, _IDX_LD, _IDX_VS, _IDX_VO = 4, 5, 6, 7
_IDX_TCX, _IDX_TCY, _IDX_TTX, _IDX_TTY = 8, 9, 10, 11
_IDX_TBX, _IDX_TBY, _IDX_TRX, _IDX_TRY = 12, 13, 14, 15
_IDX_TS1, _IDX_TS2, _IDX_TS3 = 16, 17, 18

_T19_MIN = np.asarray(TRACT19_JD2_MIN, dtype=np.float64)
_T19_MAX = np.asarray(TRACT19_JD2_MAX, dtype=np.float64)
_T19_SPAN = _T19_MAX - _T19_MIN

# Organ-specific asymmetric 2+2-order critically damped time constants (seconds).
# For a 2+2-order forward+backward cascade, impulse std is sqrt(2*(tau_ant^2 + tau_car^2))
# and FWHM ~= 2.355 * std. Calibrated so 35-75 ms consonants (e.g. [m]/[n]/[s] in rapid speech)
# reach full anatomical closure/opening cleanly while preserving C² zero-overshoot motion.
_TAU_ANT_19 = np.array(
    [
        0.015, 0.015, 0.014, 0.014,  # HX, HY, JX, JA (smooth jaw/hyoid)
        0.020, 0.009, 0.012, 0.015,  # LP (anticipatory), LD (fast lip), VS, VO (anticipatory nasal)
        0.015, 0.015,                # TCX, TCY (tongue body)
        0.009, 0.009, 0.010, 0.010,  # TTX, TTY, TBX, TBY (fast tip/blade)
        0.015, 0.015,                # TRX, TRY (tongue root)
        0.011, 0.011, 0.011,         # TS1, TS2, TS3 (tongue sides)
    ],
    dtype=np.float64,
)

_TAU_CAR_19 = np.array(
    [
        0.016, 0.016, 0.015, 0.015,  # HX, HY, JX, JA
        0.013, 0.009, 0.012, 0.011,  # LP, LD, VS, VO
        0.014, 0.014,                # TCX, TCY
        0.009, 0.009, 0.010, 0.010,  # TTX, TTY, TBX, TBY
        0.014, 0.014,                # TRX, TRY
        0.011, 0.011, 0.011,         # TS1, TS2, TS3
    ],
    dtype=np.float64,
)

# High-stiffness ballistic closure time constants (seconds) for stop/affricate closures & obstruent velic seal
_TAU_CLOSURE_19 = np.array(
    [
        0.012, 0.012, 0.011, 0.009,  # HX, HY, JX, JA
        0.012, 0.006, 0.010, 0.0085, # LP, LD, VS, VO (fast levator seal on oral obstruents)
        0.0085, 0.0085,              # TCX, TCY
        0.0065, 0.0065, 0.0075, 0.0075,  # TTX, TTY, TBX, TBY
        0.012, 0.012,                # TRX, TRY
        0.0085, 0.0085, 0.0085,      # TS1, TS2, TS3
    ],
    dtype=np.float64,
)

# Lindblom (1963) duration-adaptive reach time constants (seconds)
_TAU_REACH_19 = np.array(
    [
        0.045, 0.045, 0.040, 0.042,  # HX, HY, JX, JA
        0.032, 0.020, 0.030, 0.032,  # LP, LD, VS, VO
        0.042, 0.042,                # TCX, TCY
        0.020, 0.020, 0.024, 0.024,  # TTX, TTY, TBX, TBY
        0.042, 0.042,                # TRX, TRY
        0.028, 0.028, 0.026,         # TS1, TS2, TS3
    ],
    dtype=np.float64,
)

# C² physiological deadzones (ignores tiny sub-perceptual drift)
_DEADZONE_19 = np.array(
    [
        0.025, 0.040, 0.015, 0.140,  # HX, HY, JX, JA
        0.025, 0.035, 0.025, 0.020,  # LP, LD, VS, VO
        0.040, 0.040,                # TCX, TCY
        0.040, 0.040, 0.040, 0.040,  # TTX, TTY, TBX, TBY
        0.040, 0.040,                # TRX, TRY
        0.025, 0.025, 0.025,         # TS1, TS2, TS3
    ],
    dtype=np.float64,
)

# Physiological maximum acceleration limits (units / s^2) for non-trill frames
_ACCEL_MAX_19 = np.array(
    [
        180.0, 120.0, 120.0, 260.0,  # HX, HY, JX, JA
        180.0, 220.0, 180.0, 180.0,  # LP, LD, VS, VO
        140.0, 140.0,                # TCX, TCY
        260.0, 260.0, 240.0, 240.0,  # TTX, TTY, TBX, TBY
        140.0, 140.0,                # TRX, TRY
        180.0, 180.0, 180.0,         # TS1, TS2, TS3
    ],
    dtype=np.float64,
)

# Standard affricate decomposition: affricate base -> (stop_base, fricative_base)
_AFFRICATE_SPLIT: Dict[str, Tuple[str, str]] = {
    "ts": ("t", "s"),
    "dz": ("d", "z"),
    "tʃ": ("t̠", "ʃ"),
    "dʒ": ("d̠", "ʒ"),
    "tʂ": ("ʈ", "ʂ"),
    "ʈʂ": ("ʈ", "ʂ"),
    "dʐ": ("ɖ", "ʐ"),
    "ɖʐ": ("ɖ", "ʐ"),
    "tɕ": ("ȶ", "ɕ"),
    "ȶɕ": ("ȶ", "ɕ"),
    "dʑ": ("ȡ", "ʑ"),
    "ȡʑ": ("ȡ", "ʑ"),
    "pf": ("p̪", "f"),
    "p̪f": ("p̪", "f"),
    "bv": ("b̪", "v"),
    "b̪v": ("b̪", "v"),
    "pɸ": ("p", "ɸ"),
    "bβ": ("b", "β"),
    "p͆f͆": ("p͆", "f͆"),
    "b͆v͆": ("b͆", "v͆"),
    "t̪s̪": ("t̪", "s̪"),
    "d̪z̪": ("d̪", "z̪"),
    "t̪θ": ("t̪", "θ"),
    "d̪ð": ("d̪", "ð"),
    "t̠s̠": ("t̠", "s̠"),
    "d̠z̠": ("d̠", "z̠"),
    "t̼θ̼": ("t̼", "θ̼"),
    "d̼ð̼": ("d̼", "ð̼"),
    "tɬ": ("t", "ɬ"),
    "dɮ": ("d", "ɮ"),
    "cç": ("c", "ç"),
    "ɟʝ": ("ɟ", "ʝ"),
    "kx": ("k", "x"),
    "ɡɣ": ("ɡ", "ɣ"),
    "qχ": ("q", "χ"),
    "ɢʁ": ("ɢ", "ʁ"),
    "ʡħ": ("ʡ", "ħ"),
    "ʡʕ": ("ʡ", "ʕ"),
}

_SIBILANT_BASES = frozenset(("s", "z", "ʃ", "ʒ", "ʂ", "ʐ", "ɕ", "ʑ", "s̪", "z̪", "s̠", "z̠"))
_SIBILANT_AFFRICATES = frozenset(("ts", "dz", "tʃ", "dʒ", "tʂ", "ʈʂ", "dʐ", "ɖʐ", "tɕ", "ȶɕ", "dʑ", "ȡʑ", "t̪s̪", "d̪z̪", "t̠s̠", "d̠z̠"))

_POSE_KEY_ALIASES: Dict[str, str] = {
    "g": "ɡ",
    "tʂ": "ʈʂ",
    "tʂʰ": "ʈʂʰ",
    "dʐ": "ɖʐ",
    "tɕ": "ȶɕ",
    "ȶɕʰ": "tɕʰ",
    "dʑ": "ȡʑ",
    "pf": "p̪f",
    "pfʰ": "p̪fʰ",
    "bv": "b̪v",
    "ä": "ᴀ",
    "a\u0308": "ᴀ",
    "m̥": "m̊",
    "n̥": "n̊",
    "ŋ̥": "ŋ̊",
    "ɳ̥": "ɳ̊",
    "ɲ̥": "ɲ̊",
    "l̥": "l̊",
    "ɹ̩": "ɿ",
    "ɹ̍": "ɿ",
    "z̩": "ɿ",
    "ɻ̩": "ʅ",
    "ɻ̍": "ʅ",
    "ɹ̠̩": "ʅ",
    "ɹ̩̠": "ʅ",
    "ɹ̠̍": "ʅ",
    "ʐ̩": "ʅ",
    "ɓ": "b",
    "ɗ": "d",
    "ᶑ": "ɖ",
    "ʄ": "ɟ",
    "ɠ": "ɡ",
    "ʛ": "ɢ",
}

_DOUBLE_ARTIC_BASES: Dict[str, Tuple[str, str]] = {
    "kp": ("k", "p"),
    "ɡb": ("ɡ", "b"),
    "ŋm": ("ŋ", "m"),
}

_BANK_LOCK = threading.Lock()
_CACHED_VISUAL_BANK: Optional[Dict[str, np.ndarray]] = None
_CACHED_VISUAL_BANK_KEY: Optional[Tuple[str, float]] = None
_QTA2_ZOH_CACHE: Dict[Tuple[float, float], Tuple[np.ndarray, np.ndarray, np.ndarray]] = {}


def _get_phonetics_api() -> Dict[str, Any]:
    from m33_onnx_runtime import _get_phonetics_api as _m33_phon_api

    return _m33_phon_api()


def _normalize_lookup_key(sym: str) -> str:
    s = unicodedata.normalize("NFC", (sym or "").strip())
    return s.replace("͡", "").replace("͜", "").replace("g", "ɡ")


def _clean_reference_pose_table(raw_map: Dict[str, np.ndarray]) -> Dict[str, np.ndarray]:
    """Apply audited anatomical cleanups and fill missing core IPA poses in memory.

    Never mutates `engine/reference_library/poses.json` on disk.
    """
    out: Dict[str, np.ndarray] = {k: np.clip(v.astype(np.float64), _T19_MIN, _T19_MAX) for k, v in raw_map.items()}

    # 1. Labiodental fricatives f/v: widen from 0.000 cm² complete seal to ~0.14 cm² authentic slit
    for sym in ("f", "v"):
        if sym in out:
            p = out[sym].copy()
            p[_IDX_LP] = -0.30
            p[_IDX_LD] = 0.68
            out[sym] = p

    # 2. Velar stops/nasals/lateral (k, ɡ, ŋ, ʟ): pull extreme TBX=-0.55..-0.60 to +0.20..+0.30
    #    Verified on VTL 2.4 JD2: preserves clean velar closure (~0.02 cm² @ sec26) while keeping
    #    palatal cavity open (0.10..0.41 cm²) and eliminating 3.5 cm blade whip in [iŋ]/[ki].
    for sym, tbx_val, tby_val in (
        ("k", 0.25, 0.55),
        ("kʰ", 0.25, 0.55),
        ("ɡ", 0.25, 0.55),
        ("ŋ", 0.30, 0.42),
        ("ŋ̊", 0.30, 0.42),
        ("ʟ", 0.25, 0.55),
    ):
        if sym in out:
            p = out[sym].copy()
            p[_IDX_TBX] = tbx_val
            p[_IDX_TBY] = tby_val
            out[sym] = p

    # 3. Dentolabial stops/nasals (p͆, b͆, m͆): tighten LD to genuine closure distinct from f͆/v͆
    for sym in ("p͆", "b͆", "m͆", "m̥͆"):
        if sym in out:
            p = out[sym].copy()
            p[_IDX_LD] = 0.05
            p[_IDX_LP] = -0.22
            if sym in ("m͆", "m̥͆"):
                p[_IDX_VO] = 0.50
            out[sym] = p

    # 4. Mis-placed t͇s͇ʰ (stored with postalveolar TT=3.80): restore alveolar sibilant target
    if "s" in out:
        out["t͇s͇ʰ"] = out["s"].copy()

    # 5. Moderate extreme non-primary HX / VS outliers on isolated entries
    for sym in ("t̪s̪", "t̪s̪ʰ", "d̪z̪", "t̪θ", "t̪θʰ", "d̪ð", "tɬ", "dɮ"):
        if sym in out:
            p = out[sym].copy()
            p[_IDX_HX] = min(float(p[_IDX_HX]), 0.65)
            out[sym] = p
    if "l̪" in out:
        p = out["l̪"].copy()
        p[_IDX_HX] = 0.45
        p[_IDX_VS] = 0.50
        p[_IDX_TCY] = -2.10
        out["l̪"] = p

    # 6. Synthesize missing core IPA symbols directly from audited reference anchors
    # 6a. Alveolar trill `r` (and voiceless `r̥`) from audited alveolar tap `ɾ`
    if "r" not in out and "ɾ" in out:
        p_r = out["ɾ"].copy()
        p_r[_IDX_TTY] = 0.48
        out["r"] = p_r
        out["r̥"] = p_r.copy()
        out["r̊"] = p_r.copy()

    # 6b. Velarized alveolar lateral `ɫ` (dark L): alveolar tip contact + lateral TS3 + dorsal retraction
    if "ɫ" not in out and "l" in out:
        p_dl = out["l"].copy()
        p_dl[_IDX_TCX] = -0.15
        p_dl[_IDX_TCY] = -1.15
        p_dl[_IDX_TBY] = -0.50
        p_dl[_IDX_TS3] = -0.80
        out["ɫ"] = p_dl

    # 6c. Sinological apical vowels `ɿ`, `ʅ`, `ʮ`, `ʯ` (vocalic aperture ~0.22..0.28 cm² with genuine apical/retroflex posture)
    if "ɿ" not in out and "s" in out:
        p_ap1 = out["s"].copy()
        p_ap1[_IDX_JA] = -2.35
        p_ap1[_IDX_TCX] = 0.65
        p_ap1[_IDX_TCY] = -1.55
        p_ap1[_IDX_TTX] = 4.22
        p_ap1[_IDX_TTY] = -0.26
        p_ap1[_IDX_TS3] = 0.14
        out["ɿ"] = p_ap1
        p_ap1r = p_ap1.copy()
        p_ap1r[_IDX_LP] = 0.78
        p_ap1r[_IDX_LD] = 0.30
        out["ʮ"] = p_ap1r

    if "ʅ" not in out and "ʂ" in out:
        p_ap2 = out["ʂ"].copy()
        p_ap2[_IDX_JA] = -2.35
        p_ap2[_IDX_TCX] = 0.40
        p_ap2[_IDX_TCY] = -1.65
        p_ap2[_IDX_TTX] = 3.20
        p_ap2[_IDX_TTY] = 0.92
        p_ap2[_IDX_TBX] = 3.80
        p_ap2[_IDX_TBY] = -0.25
        p_ap2[_IDX_TS3] = 0.12
        out["ʅ"] = p_ap2
        p_ap2r = p_ap2.copy()
        p_ap2r[_IDX_LP] = 0.78
        p_ap2r[_IDX_LD] = 0.30
        out["ʯ"] = p_ap2r

    # 6d. Rhotic central vowels `ɚ`, `ɝ`
    for sym, base_v in (("ɚ", "ə"), ("ɝ", "ɜ")):
        if sym not in out and base_v in out:
            p_rh = out[base_v].copy()
            p_rh[_IDX_TTX] = 3.35
            p_rh[_IDX_TTY] = 0.55
            p_rh[_IDX_TBX] = 3.45
            p_rh[_IDX_TBY] = -0.35
            p_rh[_IDX_LP] = max(float(p_rh[_IDX_LP]), 0.22)
            out[sym] = p_rh

    # 6e. Voiceless palatal/alveolopalatal/retroflex affricate stop bases if absent
    if "ȶ" not in out and "ȶɕ" in out:
        p_tp = out["ȶɕ"].copy()
        p_tp[_IDX_TBY] = 2.18
        p_tp[_IDX_TCY] = -0.35
        p_tp[_IDX_TS3] = 0.0
        out["ȶ"] = p_tp
    if "ȡ" not in out and "ȶ" in out:
        out["ȡ"] = out["ȶ"].copy()

    # Clamp all entries strictly inside JD2 bounds
    for k in list(out.keys()):
        out[k] = np.clip(out[k], _T19_MIN, _T19_MAX)
    return out


def _resolve_reference_poses_path() -> Optional[Path]:
    engine_dir = Path(__file__).resolve().parent
    cands = [
        engine_dir / "reference_library" / "poses.json",
        engine_dir.parent / "assets" / "web-synthesis" / "ipa-recorded-poses.json",
    ]
    for path in cands:
        if path.is_file():
            return path
    return None


def load_visual_pose_bank(poses_path: Optional[Path] = None) -> Dict[str, np.ndarray]:
    """Load and cache the cleaned 19-dim visual anatomical pose bank."""
    global _CACHED_VISUAL_BANK, _CACHED_VISUAL_BANK_KEY
    path = poses_path or _resolve_reference_poses_path()
    if path is None or not path.is_file():
        return {}
    key = (str(path), path.stat().st_mtime)
    if _CACHED_VISUAL_BANK is not None and _CACHED_VISUAL_BANK_KEY == key:
        return _CACHED_VISUAL_BANK
    with _BANK_LOCK:
        if _CACHED_VISUAL_BANK is not None and _CACHED_VISUAL_BANK_KEY == key:
            return _CACHED_VISUAL_BANK
        entries = json.loads(path.read_text(encoding="utf-8"))
        raw_map: Dict[str, np.ndarray] = {}
        if isinstance(entries, list):
            for entry in entries:
                if not isinstance(entry, dict):
                    continue
                sym = entry.get("symbol")
                params = entry.get("params")
                if isinstance(sym, str) and isinstance(params, list) and len(params) == 19:
                    arr = np.asarray(params, dtype=np.float64)
                    if np.all(np.isfinite(arr)):
                        raw_map[_normalize_lookup_key(sym)] = arr
        cleaned = _clean_reference_pose_table(raw_map)
        _CACHED_VISUAL_BANK = cleaned
        _CACHED_VISUAL_BANK_KEY = key
        return cleaned


def _lookup_raw_cleaned(bank: Dict[str, np.ndarray], key: str) -> Optional[np.ndarray]:
    k = _normalize_lookup_key(key)
    if not k:
        return None
    if k in bank:
        return bank[k].copy()
    aliased = _POSE_KEY_ALIASES.get(k)
    if aliased and aliased in bank:
        return bank[aliased].copy()
    no_len = k.replace("ː", "").replace("ˑ", "")
    if no_len in bank:
        return bank[no_len].copy()
    aliased_nl = _POSE_KEY_ALIASES.get(no_len)
    if aliased_nl and aliased_nl in bank:
        return bank[aliased_nl].copy()
    return None


def _apply_diacritics_to_tract19(base19: np.ndarray, full_symbol: str) -> np.ndarray:
    """Apply validated IPA 2020 supraglottal diacritic deltas onto a 19-dim JD2 visual pose."""
    from m33_onnx_runtime import M33_NEUTRAL, apply_diacritics_to_phys33

    phys33 = M33_NEUTRAL.astype(np.float32).copy()
    phys33[:14] = base19[:14].astype(np.float32)
    phys33[14:17] = base19[16:19].astype(np.float32)
    phys33[17:19] = base19[14:16].astype(np.float32)
    mod33 = apply_diacritics_to_phys33(phys33, full_symbol)
    out19 = base19.copy()
    out19[:14] = mod33[:14].astype(np.float64)
    out19[14:16] = mod33[17:19].astype(np.float64)
    out19[16:19] = mod33[14:17].astype(np.float64)
    return np.clip(out19, _T19_MIN, _T19_MAX)


def _relax_stop_for_release(pose19: np.ndarray, base_info: Dict[str, Any], is_aspiration: bool) -> np.ndarray:
    """Open the primary closure articulator along its anatomical release direction."""
    out = pose19.copy()
    place = str(base_info.get("primary_place", ""))
    scale = 1.15 if is_aspiration else 0.85
    if place in ("bilabial", "labiodental"):
        out[_IDX_LD] = max(float(out[_IDX_LD]), 0.32 * scale)
    elif place in ("coronal", "retroflex"):
        out[_IDX_TTY] = float(out[_IDX_TTY]) - 0.55 * scale
    elif place in ("alveolopalatal", "palatal"):
        out[_IDX_TBY] = float(out[_IDX_TBY]) - 0.50 * scale
        out[_IDX_TCY] = float(out[_IDX_TCY]) - 0.25 * scale
    elif place in ("velar", "uvular"):
        out[_IDX_TCY] = float(out[_IDX_TCY]) - 0.45 * scale
        out[_IDX_TBY] = float(out[_IDX_TBY]) - 0.25 * scale
    return np.clip(out, _T19_MIN, _T19_MAX)


def compute_visual_dac_mask_19(
    symbol: str,
    *,
    role: str = "normal",
    is_closure: bool = False,
    is_release: bool = False,
    is_aspiration: bool = False,
    prev_is_nasal: bool = False,
    next_is_nasal: bool = False,
    is_silent: bool = False,
) -> np.ndarray:
    """Return 19-dim Recasens (1997) visual DAC articulator weights in [0, 1].

    Fixes all 6 audited defects in legacy `default_organ_mask`:
      1. `is_tap` only constrains TTX/TTY on coronal/retroflex taps/trills (never ʙ/ⱱ/ʀ).
      2. Pharyngeal/epiglottal phones constrain HX/HY/TCX/TCY (auto-root pharynx closure).
      3. Non-coronal laterals (`ʎ`, `ʟ`) constrain lateral bypass `TS3` (and `TS2`).
      4. Sibilants (`s/z/ʃ/ʒ/ʂ/ʐ/ɕ/ʑ`) raise `JA` weight to 0.80–0.85 (lower-tooth jet).
      5. Bilabials (`p/b/m`) and palatal/velar glides (`j/ɰ`) leave `LP` free (0.0).
      6. Velars (`k/ɡ/ŋ/x/ɣ`) include moderate `TBX/TBY` guard to prevent palatal false seal,
         while vowels use context-aware velic (`VO`) softening near nasals.
    """
    w = np.zeros(19, dtype=np.float64)
    if is_silent:
        return w
    api = _get_phonetics_api()
    s_raw = api["canonicalize_ipa_lookup"]((symbol or "").strip())
    if not s_raw or s_raw.lower() in ("sil", "sp", "pau", "<blank>"):
        return w

    # Handle fricativized vowels (e.g. iᶨ, uᵛ)
    fv = api["parse_fricativized_vowel"](s_raw)
    if fv is not None:
        v_part, f_part, _ = fv
        w_v = compute_visual_dac_mask_19(
            v_part, role=role, is_closure=is_closure, is_release=is_release,
            is_aspiration=is_aspiration, prev_is_nasal=prev_is_nasal, next_is_nasal=next_is_nasal,
        )
        w_f = compute_visual_dac_mask_19(
            f_part, role="normal", is_closure=False, is_release=False, is_aspiration=False,
        )
        return np.maximum(w_v, 0.88 * w_f)

    # Handle double-articulated consonants (k͡p, ɡ͡b, ŋ͡m)
    s_clean = _normalize_lookup_key(s_raw)
    base_raw = api["strip_ipa_diacritics"](s_raw)
    if base_raw in _DOUBLE_ARTIC_BASES:
        l1, l2 = _DOUBLE_ARTIC_BASES[base_raw]
        w1 = compute_visual_dac_mask_19(l1, role=role, is_closure=is_closure, is_release=is_release, is_aspiration=is_aspiration)
        w2 = compute_visual_dac_mask_19(l2, role=role, is_closure=is_closure, is_release=is_release, is_aspiration=is_aspiration)
        return np.maximum(w1, w2)
    if ("͡" in s_raw or "͜" in s_raw) and base_raw not in _AFFRICATE_SPLIT:
        limbs = [p.strip() for p in s_raw.replace("͜", "͡").split("͡") if p.strip()]
        if len(limbs) == 2:
            w1 = compute_visual_dac_mask_19(limbs[0], role=role, is_closure=is_closure, is_release=is_release, is_aspiration=is_aspiration)
            w2 = compute_visual_dac_mask_19(limbs[1], role=role, is_closure=is_closure, is_release=is_release, is_aspiration=is_aspiration)
            return np.maximum(w1, w2)

    val = api["validate_ipa_diacritics"](s_raw)
    ignored = set(val["ignored_diacritics"])  # type: ignore[arg-type]
    base = str(val["base"])
    info = api["_classify_ipa_for_diacritics"](base)
    s_nfd = unicodedata.normalize("NFD", api["canonicalize_affricate_ipa"](s_raw))

    def _act(ch: str) -> bool:
        return (ch in s_nfd) and (ch not in ignored)

    def _set(indices: Sequence[int], value: float) -> None:
        for idx in indices:
            if value > w[idx]:
                w[idx] = value

    kind = str(info["kind"])
    place = str(info["primary_place"])
    manner = str(info["manner"])
    is_nasal = bool(info["is_nasal"])
    is_lateral = bool(info["is_lateral"])
    is_affric = manner == "affricate" or base in _AFFRICATE_SPLIT
    is_stop = manner in ("plosive", "implosive") or is_closure
    is_fric = manner in ("fricative", "lateral_fric")
    is_tap = manner == "tap_trill"
    is_sibilant = (base in _SIBILANT_BASES) or (base in _SIBILANT_AFFRICATES)

    if kind == "vowel":
        # Moderate-strong vowel targets preserve natural coarticulatory micro-motion
        # while reliably correcting under-rounded u/y/o/ø, mis-rounded ɯ/ʌ, and centralized low vowels.
        _set((_IDX_TCX, _IDX_TCY), 0.78)
        _set((_IDX_LP,), 0.88)
        _set((_IDX_LD,), 0.72)
        _set((_IDX_JA,), 0.68)
        _set((_IDX_HX, _IDX_HY), 0.30)
        _set((_IDX_TBX, _IDX_TBY), 0.28)
        # Apical & rhotic vowels strongly specify tongue tip/blade posture
        if base in ("ɿ", "ʅ", "ʮ", "ʯ", "ɚ", "ɝ"):
            _set((_IDX_TTX, _IDX_TTY, _IDX_TBX, _IDX_TBY), 0.92)
            _set((_IDX_TS3,), 0.55)
        # Context-aware velum weight: avoid slamming VO shut right next to nasals
        if _act("\u0303"):
            _set((_IDX_VO,), 0.95)
            _set((_IDX_VS,), 0.85)
        elif prev_is_nasal and next_is_nasal:
            _set((_IDX_VO,), 0.12)
        elif prev_is_nasal or next_is_nasal:
            _set((_IDX_VO,), 0.40)
        else:
            _set((_IDX_VO,), 0.88)
    elif base in ("w", "ɥ", "ʍ"):
        # Labial-velar / labial-palatal glides
        _set((_IDX_LP,), 0.92)
        _set((_IDX_LD,), 0.88)
        _set((_IDX_TCX, _IDX_TCY), 0.85)
        if base == "ɥ":
            _set((_IDX_TBX, _IDX_TBY), 0.82)
        _set((_IDX_JA,), 0.45)
        _set((_IDX_VO,), 0.92)
    elif base in ("j", "ɰ"):
        # Plain dorsal/palatal approximants: keep LP/LD free so [ju]/[jo] anticipate rounding!
        _set((_IDX_TCX, _IDX_TCY), 0.88)
        if base == "j":
            _set((_IDX_TBX, _IDX_TBY), 0.92)
        else:
            _set((_IDX_TBX, _IDX_TBY), 0.50)
        _set((_IDX_VO,), 0.92)
    else:
        # Consonants: strictly primary constriction + velic contrast; keep non-primary organs free!
        if place == "glottal":
            # [h, ɦ, ʔ]: oral tract completely free to bridge neighboring vowels!
            if not (prev_is_nasal or next_is_nasal):
                _set((_IDX_VO,), 0.65)
            return w

        _set((_IDX_VO,), 0.96 if (is_nasal or is_stop or is_fric or is_affric) else 0.88)
        if is_nasal:
            _set((_IDX_VS,), 0.85)

        if place == "bilabial":
            _set((_IDX_LD,), 1.00)
            if is_fric or is_tap:
                _set((_IDX_JA,), 0.35)
                _set((_IDX_LP,), 0.15)
            # Bilabial stops/nasals leave LP=0.0 and JA=0.0 (no /a/ jaw drop, full [mu] rounding!)
        elif place == "labiodental":
            _set((_IDX_JX,), 0.85)
            _set((_IDX_LP,), 0.88)
            _set((_IDX_LD,), 0.94)
            _set((_IDX_JA,), 0.45 if manner != "approximant" else 0.25)
        elif place == "coronal":
            _set((_IDX_TTX, _IDX_TTY), 1.00)
            _set((_IDX_TBX, _IDX_TBY), 0.78 if (is_sibilant or is_fric or is_affric) else 0.58)
            if is_sibilant:
                _set((_IDX_JA,), 0.85)
                _set((_IDX_TS3,), 0.92)
                _set((_IDX_TS2,), 0.65)
                if base in ("ʃ", "ʒ", "tʃ", "dʒ") and not _act("\u033a"):
                    _set((_IDX_LP,), 0.48)
                    _set((_IDX_TCX,), 0.40)
                    _set((_IDX_TCY,), 0.50)
            elif is_fric:
                _set((_IDX_JA,), 0.48)
                _set((_IDX_TS3,), 0.55)
            elif is_stop or is_nasal or is_tap:
                _set((_IDX_JA,), 0.20)
        elif place == "retroflex":
            # Must protect TTX < TBX true curled-tip retroflex geometry!
            _set((_IDX_TTX, _IDX_TTY), 1.00)
            _set((_IDX_TBX,), 0.95)
            _set((_IDX_TBY,), 0.85)
            _set((_IDX_TCX,), 0.30)
            _set((_IDX_TCY,), 0.35)
            if is_sibilant or is_fric or is_affric:
                _set((_IDX_JA,), 0.82)
                _set((_IDX_TS3,), 0.88)
            else:
                _set((_IDX_JA,), 0.30)
        elif place == "alveolopalatal":
            _set((_IDX_TBX, _IDX_TBY), 1.00)
            _set((_IDX_TCX,), 0.88)
            _set((_IDX_TCY,), 0.95)
            _set((_IDX_TTX, _IDX_TTY), 0.82)
            if is_sibilant or is_fric or is_affric:
                _set((_IDX_JA,), 0.82)
                _set((_IDX_TS2,), 0.82)
                _set((_IDX_TS3,), 0.88)
        elif place == "palatal":
            _set((_IDX_TCX,), 0.92)
            _set((_IDX_TCY,), 1.00)
            _set((_IDX_TBX, _IDX_TBY), 0.96)
            _set((_IDX_TS1, _IDX_TS2), 0.65)
            if is_fric or is_affric:
                _set((_IDX_JA,), 0.62)
                _set((_IDX_TTY,), 0.25)
        elif place == "velar":
            _set((_IDX_TCX,), 0.88)
            _set((_IDX_TCY,), 1.00)
            _set((_IDX_VS,), 0.72)
            # Pull blade and tip away from the hard palate/incisors (prevents [iŋ] false palatal/dental contact)
            # while still retaining natural vowel coarticulation between [iŋ] and [uŋ].
            _set((_IDX_TBX,), 0.82)
            _set((_IDX_TBY,), 0.72)
            _set((_IDX_TTX, _IDX_TTY), 0.58)
            _set((_IDX_TS1,), 0.45)
        elif place == "uvular":
            _set((_IDX_TCX,), 0.95)
            _set((_IDX_TCY,), 1.00)
            _set((_IDX_VS,), 0.95)
            _set((_IDX_HX,), 0.45)
            _set((_IDX_HY,), 0.40)
            _set((_IDX_TBX, _IDX_TBY), 0.50)
        elif place == "pharyngeal":
            # Auto-root pharyngeal/epiglottal constriction driven via HX/HY/TCX/TCY
            _set((_IDX_HX,), 0.92)
            _set((_IDX_HY,), 0.88)
            _set((_IDX_TCX,), 0.92)
            _set((_IDX_TCY,), 0.88)
            _set((_IDX_TBX, _IDX_TBY), 0.45)
            _set((_IDX_JA,), 0.35)

        # All laterals across ALL places (l, ɭ, ʎ, ʟ, ɬ, ɮ, ɫ, tɬ, dɮ) require negative TS3!
        if is_lateral:
            _set((_IDX_TS3,), 0.95)
            _set((_IDX_TS2,), 0.72)
            if base == "ɫ":
                _set((_IDX_TCX, _IDX_TCY), 0.80)
                _set((_IDX_TBY,), 0.55)

        # Phase modulation for plain stops & affricates
        if is_affric and is_closure and not is_release:
            # Affricate closure: keep full stop closure + pre-position jaw slightly if sibilant
            if is_sibilant:
                _set((_IDX_JA,), 0.75)
        elif (not is_affric) and is_aspiration and not is_closure:
            # Aspiration phase: oral articulators rapidly open into following vowel
            w[:19] *= 0.20
            w[_IDX_VO] = 0.90
        elif (not is_affric) and is_release and not is_closure:
            # Plain stop release: relax primary articulator smoothly
            w[:19] *= 0.45
            w[_IDX_VO] = 0.92

        # Nasal release / lateral release sub-phases
        if role == "nasal_release":
            _set((_IDX_VO,), 0.98)
            _set((_IDX_VS,), 0.88)
        elif role == "lateral_release":
            _set((_IDX_TS3,), 0.95)
            _set((_IDX_TS2,), 0.85)

    # Secondary diacritics (orthogonal Recasens DAC pinning)
    if _act("ʷ") or _act("ꟹ") or _act("ᵝ") or _act("\u0339") or _act("\u031c"):
        _set((_IDX_LP,), 0.94)
        if kind == "vowel" or place not in ("bilabial", "labiodental"):
            _set((_IDX_LD,), 0.86)
    if _act("ʲ") or _act("ᶨ") or _act("ᶤ"):
        _set((_IDX_TCX, _IDX_TCY, _IDX_TBX, _IDX_TBY), 0.85)
    if _act("ˠ") or _act("\u0334") or _act("ᵚ"):
        _set((_IDX_TCX, _IDX_TCY), 0.85)
        if _act("\u0334"):
            _set((_IDX_HX,), 0.65)
    if _act("ˤ") or _act("ˁ") or _act("ʶ") or _act("\u0318") or _act("\u0319"):
        _set((_IDX_HX, _IDX_HY), 0.85)
        if place not in ("velar", "palatal"):
            _set((_IDX_TCX, _IDX_TCY), 0.82)
    if _act("\u0303") or (_act("ⁿ") and not is_closure):
        _set((_IDX_VO,), 0.95)
        _set((_IDX_VS,), 0.85)
    if _act("ˡ") and not is_closure:
        _set((_IDX_TS3,), 0.95)
        _set((_IDX_TS2,), 0.82)
    if _act("\u032a") or _act("\u033a") or _act("\u033b") or _act("˞"):
        if place in ("coronal", "retroflex") or kind == "vowel":
            _set((_IDX_TTX, _IDX_TTY, _IDX_TBX, _IDX_TBY), 0.92)
        elif place == "bilabial" and _act("\u032a"):
            _set((_IDX_JX, _IDX_LP, _IDX_LD), 0.88)

    # Never pin auto-root TRX/TRY in visual retargeting; VTL computes continuous root from tongue body
    w[_IDX_TRX] = 0.0
    w[_IDX_TRY] = 0.0
    return np.clip(w, 0.0, 1.0)


def resolve_visual_anatomical_pose_19(
    symbol: str,
    *,
    role: str = "normal",
    is_closure: bool = False,
    is_release: bool = False,
    is_aspiration: bool = False,
    bank: Optional[Dict[str, np.ndarray]] = None,
) -> Optional[np.ndarray]:
    """Resolve the cleaned 19-dim JD2 anatomical visual target for any narrow IPA symbol."""
    pose_bank = bank if bank is not None else load_visual_pose_bank()
    if not pose_bank:
        return None
    api = _get_phonetics_api()
    s_raw = api["canonicalize_ipa_lookup"]((symbol or "").strip())
    if not s_raw or s_raw.lower() in ("sil", "sp", "pau", "<blank>"):
        return None

    # 1. Fricativized vowels (e.g. iᶨ, uᵛ): blend vowel + homorganic fricative on fricative DAC dims
    fv = api["parse_fricativized_vowel"](s_raw)
    if fv is not None:
        v_part, f_part, fw = fv
        pv = resolve_visual_anatomical_pose_19(v_part, bank=pose_bank)
        pf = resolve_visual_anatomical_pose_19(f_part, bank=pose_bank)
        if pv is not None and pf is not None:
            wf = compute_visual_dac_mask_19(f_part)
            alpha = np.where(wf >= 0.70, min(0.85, float(fw) + 0.15), float(fw) * 0.55)
            return np.clip((1.0 - alpha) * pv + alpha * pf, _T19_MIN, _T19_MAX)
        return pv if pv is not None else pf

    val = api["validate_ipa_diacritics"](s_raw)
    base = str(val["base"])
    s_clean = _normalize_lookup_key(s_raw)
    base_clean = _normalize_lookup_key(base)

    # 2. Double-articulated consonants (k͡p, ɡ͡b, ŋ͡m)
    if base_clean in _DOUBLE_ARTIC_BASES:
        l1, l2 = _DOUBLE_ARTIC_BASES[base_clean]
        p1 = resolve_visual_anatomical_pose_19(l1, role=role, is_closure=is_closure, is_release=is_release, is_aspiration=is_aspiration, bank=pose_bank)
        p2 = resolve_visual_anatomical_pose_19(l2, role=role, is_closure=is_closure, is_release=is_release, is_aspiration=is_aspiration, bank=pose_bank)
        if p1 is not None and p2 is not None:
            w1 = compute_visual_dac_mask_19(l1, role=role, is_closure=is_closure, is_release=is_release, is_aspiration=is_aspiration)
            w2 = compute_visual_dac_mask_19(l2, role=role, is_closure=is_closure, is_release=is_release, is_aspiration=is_aspiration)
            denom = w1 + w2
            merged = np.where(denom > 1e-4, (w1 * p1 + w2 * p2) / np.maximum(denom, 1e-4), 0.5 * (p1 + p2))
            if s_clean != base_clean:
                merged = _apply_diacritics_to_tract19(merged, s_raw)
            return np.clip(merged, _T19_MIN, _T19_MAX)

    # 3. Affricate explicit two-phase split (closure -> stop target; release/normal -> fricative target)
    if base_clean in _AFFRICATE_SPLIT:
        stop_sym, fric_sym = _AFFRICATE_SPLIT[base_clean]
        if is_closure and not is_release:
            p_stop = _lookup_raw_cleaned(pose_bank, stop_sym)
            p_fric = _lookup_raw_cleaned(pose_bank, fric_sym)
            if p_stop is not None:
                pose = p_stop.copy()
                # Pre-position jaw cleanly for sibilant affricates so release doesn't snap jaw
                if base_clean in _SIBILANT_AFFRICATES and p_fric is not None:
                    pose[_IDX_JA] = float(p_fric[_IDX_JA]) - 0.25
                if s_clean != base_clean:
                    pose = _apply_diacritics_to_tract19(pose, s_raw)
                return np.clip(pose, _T19_MIN, _T19_MAX)
        else:
            p_fric = _lookup_raw_cleaned(pose_bank, fric_sym)
            if p_fric is not None:
                pose = p_fric.copy()
                if s_clean != base_clean:
                    pose = _apply_diacritics_to_tract19(pose, s_raw)
                if is_aspiration:
                    info_f = api["_classify_ipa_for_diacritics"](fric_sym)
                    pose = _relax_stop_for_release(pose, info_f, is_aspiration=True)
                return np.clip(pose, _T19_MIN, _T19_MAX)

    # 4. Exact cleaned bank hit or base + compositional diacritics
    pose = _lookup_raw_cleaned(pose_bank, s_clean)
    if pose is None:
        base_pose = _lookup_raw_cleaned(pose_bank, base_clean)
        if base_pose is None:
            return None
        pose = _apply_diacritics_to_tract19(base_pose, s_raw) if s_clean != base_clean else base_pose

    info = api["_classify_ipa_for_diacritics"](base)
    if role == "nasal_release":
        pose[_IDX_VO] = max(float(pose[_IDX_VO]), 0.65)
        pose[_IDX_VS] = max(float(pose[_IDX_VS]), 0.85)
    elif role == "lateral_release":
        pose[_IDX_TS3] = min(float(pose[_IDX_TS3]), -0.80)
        pose[_IDX_TS2] = min(float(pose[_IDX_TS2]), 0.05)
    elif (is_release or is_aspiration) and not is_closure and bool(info.get("is_stop")):
        pose = _relax_stop_for_release(pose, info, is_aspiration=is_aspiration)

    return np.clip(pose, _T19_MIN, _T19_MAX)


def _get_qta2_zoh_coeffs(dt: float, tau: float) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Exact zero-order-hold IIR coefficients for 2nd-order critically damped G(s) = 1 / (1 + tau*s)^2."""
    key = (round(float(dt), 7), round(float(tau), 7))
    cached = _QTA2_ZOH_CACHE.get(key)
    if cached is not None:
        return cached
    tau_safe = max(1e-4, float(tau))
    beta = dt / tau_safe
    e = math.exp(-beta)
    a = np.array([1.0, -2.0 * e, e * e], dtype=np.float64)
    b1 = 1.0 - (1.0 + beta) * e
    b2 = e * (e - 1.0 + beta)
    b = np.array([0.0, b1, b2], dtype=np.float64)
    # Normalize DC gain to exact 1.0 against floating-point rounding
    dc = (b1 + b2) / (1.0 - 2.0 * e + e * e)
    if dc > 0.0:
        b /= dc
    if _scipy_lfilter_zi is not None:
        zi = _scipy_lfilter_zi(b, a)
    else:
        zi = np.array([1.0 - b[0], a[2] - b[2]], dtype=np.float64)
    _QTA2_ZOH_CACHE[key] = (b, a, zi)
    return b, a, zi


def _qta2_1d(col: np.ndarray, dt: float, tau: float) -> np.ndarray:
    x = np.asarray(col, dtype=np.float64).reshape(-1)
    n = x.shape[0]
    if n <= 1 or tau <= 1e-4:
        return x.copy()
    b, a, zi = _get_qta2_zoh_coeffs(dt, tau)
    if _scipy_lfilter is not None:
        y, _ = _scipy_lfilter(b, a, x, zi=zi * float(x[0]))
        return y
    # Pure-NumPy direct-form-II transposed fallback
    y = np.empty(n, dtype=np.float64)
    z1 = float(zi[0]) * float(x[0])
    z2 = float(zi[1]) * float(x[0])
    b0, b1, b2 = float(b[0]), float(b[1]), float(b[2])
    a1, a2 = float(a[1]), float(a[2])
    for i in range(n):
        xi = float(x[i])
        yi = b0 * xi + z1
        z1 = b1 * xi - a1 * yi + z2
        z2 = b2 * xi - a2 * yi
        y[i] = yi
    return y


def _asym_2plus2_crit_damped_1d(col: np.ndarray, dt: float, tau_ant: float, tau_car: float) -> np.ndarray:
    """Zero-overshoot, C²-smooth asymmetric 2+2-order critically damped filter.

    Anti-causal 2nd-order pass (`tau_ant`) followed by causal 2nd-order pass (`tau_car`):
      - Impulse response is strictly non-negative everywhere (zero ringing/overshoot).
      - Exact zero phase when `tau_ant == tau_car`; physiological anticipation when `tau_ant > tau_car`.
    """
    x = np.asarray(col, dtype=np.float64).reshape(-1)
    if x.shape[0] <= 2:
        return x.copy()
    pad = min(x.shape[0] - 1, max(8, int(round(4.0 * max(tau_ant, tau_car) / dt))))
    xp = np.pad(x, (pad, pad), mode="edge")
    # Anti-causal pass (anticipatory)
    if tau_ant > 1e-4:
        xp = _qta2_1d(xp[::-1], dt, tau_ant)[::-1]
    # Causal pass (carryover)
    if tau_car > 1e-4:
        xp = _qta2_1d(xp, dt, tau_car)
    return xp[pad : pad + x.shape[0]].copy()


def _quintic_smoothstep(u: np.ndarray) -> np.ndarray:
    uc = np.clip(u, 0.0, 1.0)
    return uc * uc * uc * (uc * (6.0 * uc - 15.0) + 10.0)


def _var_stiffness_qta3_ode_1d(
    target: np.ndarray,
    tau_series: np.ndarray,
    dt: float,
) -> np.ndarray:
    """State-continuous 3rd-order critically damped ODE with smooth time-varying stiffness.

    Eliminates phase-skew double-bounce produced by blending separate slow/fast qTA passes
    across stop closures. Guarantees C² continuity of position/velocity/acceleration.
    """
    u = np.asarray(target, dtype=np.float64).reshape(-1)
    tau = np.maximum(1e-3, np.asarray(tau_series, dtype=np.float64).reshape(-1))
    n = u.shape[0]
    if n <= 2:
        return u.copy()

    # Exact sub-frame lookahead at 50% step-midpoint lag (2.674 * tau(t))
    idx = np.arange(n, dtype=np.float64)
    lead_idx = np.clip(idx + (2.674 * tau) / dt, 0.0, float(n - 1))
    u_lead = np.interp(lead_idx, idx, u)

    # RK4 integration with 2 substeps (2.5 ms) for unconditionally stable stiffness down to tau=5 ms
    sub_n = 2
    h = dt / float(sub_n)
    y = float(u_lead[0])
    v = 0.0
    a = 0.0
    out = np.empty(n, dtype=np.float64)
    out[0] = y
    for i in range(n - 1):
        u0, u1 = float(u_lead[i]), float(u_lead[i + 1])
        t0, t1 = float(tau[i]), float(tau[i + 1])
        for s in range(sub_n):
            f0 = s / float(sub_n)
            f5 = (s + 0.5) / float(sub_n)
            f1 = (s + 1.0) / float(sub_n)
            ua = u0 + (u1 - u0) * f0
            um = u0 + (u1 - u0) * f5
            ub = u0 + (u1 - u0) * f1
            la = 1.0 / (t0 + (t1 - t0) * f0)
            lm = 1.0 / (t0 + (t1 - t0) * f5)
            lb = 1.0 / (t0 + (t1 - t0) * f1)

            k1_y = v
            k1_v = a
            k1_a = -(la ** 3) * (y - ua) - 3.0 * (la ** 2) * v - 3.0 * la * a

            y2 = y + 0.5 * h * k1_y
            v2 = v + 0.5 * h * k1_v
            a2 = a + 0.5 * h * k1_a
            k2_y = v2
            k2_v = a2
            k2_a = -(lm ** 3) * (y2 - um) - 3.0 * (lm ** 2) * v2 - 3.0 * lm * a2

            y3 = y + 0.5 * h * k2_y
            v3 = v + 0.5 * h * k2_v
            a3 = a + 0.5 * h * k2_a
            k3_y = v3
            k3_v = a3
            k3_a = -(lm ** 3) * (y3 - um) - 3.0 * (lm ** 2) * v3 - 3.0 * lm * a3

            y4 = y + h * k3_y
            v4 = v + h * k3_v
            a4 = a + h * k3_a
            k4_y = v4
            k4_v = a4
            k4_a = -(lb ** 3) * (y4 - ub) - 3.0 * (lb ** 2) * v4 - 3.0 * lb * a4

            y += (h / 6.0) * (k1_y + 2.0 * k2_y + 2.0 * k3_y + k4_y)
            v += (h / 6.0) * (k1_v + 2.0 * k2_v + 2.0 * k3_v + k4_v)
            a += (h / 6.0) * (k1_a + 2.0 * k2_a + 2.0 * k3_a + k4_a)
        out[i + 1] = y
    return out


def _soft_wall_clip_19(arr19: np.ndarray, margin_frac: float = 0.035) -> np.ndarray:
    """C²-smooth tanh soft-wall saturation near JD2 bounds to prevent clipping velocity corners."""
    x = np.asarray(arr19, dtype=np.float64)
    w = margin_frac * _T19_SPAN
    hi_knee = _T19_MAX - w
    lo_knee = _T19_MIN + w
    out = x.copy()
    hi_mask = x > hi_knee
    if np.any(hi_mask):
        z_hi = np.where(hi_mask, (x - hi_knee) / np.maximum(w, 1e-6), 0.0)
        out = np.where(hi_mask, hi_knee + w * np.tanh(z_hi), out)
    lo_mask = x < lo_knee
    if np.any(lo_mask):
        z_lo = np.where(lo_mask, (lo_knee - x) / np.maximum(w, 1e-6), 0.0)
        out = np.where(lo_mask, lo_knee - w * np.tanh(z_lo), out)
    return np.clip(out, _T19_MIN, _T19_MAX)


def _apply_accel_guard_1d(col: np.ndarray, dt: float, a_max: float, protect_mask: Optional[np.ndarray] = None) -> np.ndarray:
    """Locally relax residual spikes that exceed biomechanical acceleration limits while staying C²."""
    x = col.copy()
    n = x.shape[0]
    if n < 5 or a_max <= 0.0:
        return x
    inv_dt2 = 1.0 / (dt * dt)
    for _ in range(2):
        acc = np.abs(x[:-2] - 2.0 * x[1:-1] + x[2:]) * inv_dt2
        if protect_mask is not None and len(protect_mask) == n:
            acc = np.where(protect_mask[1:-1], 0.0, acc)
        peak = float(np.max(acc))
        if peak <= a_max * 1.15:
            break
        over = acc > a_max
        if not np.any(over):
            break
        # Dilate exceedance mask by +/- 3 frames (15 ms) and blend with gentle 2+2 pass
        m = np.zeros(n, dtype=np.float64)
        m[1:-1] = over.astype(np.float64)
        kern = np.array([0.1, 0.2, 0.35, 0.5, 0.7, 0.5, 0.35, 0.2, 0.1], dtype=np.float64)
        m = np.clip(np.convolve(np.pad(m, (4, 4), mode="edge"), kern, mode="valid"), 0.0, 1.0)
        if protect_mask is not None and len(protect_mask) == n:
            m = np.where(protect_mask, 0.0, m)
        scale = min(2.2, math.sqrt(peak / a_max))
        tau_fix = 0.008 * scale
        sm = _asym_2plus2_crit_damped_1d(x, dt, tau_fix, tau_fix)
        x = (1.0 - m) * x + m * sm
    return x


def _apply_c2_visual_trill_200hz(
    tract19_200: np.ndarray,
    trill_spans: Sequence[Tuple[float, float, str]],
    hz: float = 200.0,
) -> np.ndarray:
    """Apply C²-smooth quintic-enveloped physiological trill modulation onto visual 200 Hz tract."""
    if not trill_spans or len(tract19_200) < 4:
        return tract19_200
    from trills import TRILL_RATE_HZ, resolve_trill_place

    out = tract19_200.copy()
    n = len(out)
    t_all = (np.arange(n, dtype=np.float64) + 0.5) / float(hz)
    ramp_sec = 0.018  # 18 ms quintic C² attack/release (no initial derivative kick)
    for start_s, end_s, raw_sym in trill_spans:
        place = resolve_trill_place(raw_sym)
        if not place or end_s <= start_s:
            continue
        mask = (t_all >= start_s) & (t_all < end_s)
        idxs = np.flatnonzero(mask)
        if idxs.size < 2:
            continue
        dur = end_s - start_s
        local = t_all[idxs] - start_s
        rem = end_s - t_all[idxs]
        eff_ramp = min(ramp_sec, 0.45 * dur)
        env = _quintic_smoothstep(local / max(1e-4, eff_ramp)) * _quintic_smoothstep(rem / max(1e-4, eff_ramp))
        # Zero-slope start at phase 0: 0.5*(1 - cos(2*pi*f*t)) starts at 0 with 0 derivative!
        osc = 0.5 * (1.0 - np.cos(2.0 * math.pi * float(TRILL_RATE_HZ) * local))
        mod = env * osc
        if place == "bilabial":
            out[idxs, _IDX_LD] -= 0.45 * mod
        elif place == "uvular":
            out[idxs, _IDX_VS] += 0.20 * mod
            out[idxs, _IDX_TCY] += 0.16 * mod
        else:  # alveolar / postalveolar / linguolabial
            out[idxs, _IDX_TTY] += 0.34 * mod
            out[idxs, _IDX_TBY] -= 0.10 * mod
    return _soft_wall_clip_19(out)


def retarget_visual_tract_200hz(
    base_tract19_200: np.ndarray,
    spans: Sequence[Dict[str, Any]],
    *,
    free_mask_19_200: Optional[np.ndarray] = None,
    allow_span_flags: Optional[Sequence[bool]] = None,
    bell_overlays: Optional[Sequence[Tuple[int, int, float, Dict[str, Dict[int, float]], int]]] = None,
    voqs_hy_delta_200: Optional[np.ndarray] = None,
    trill_spans: Optional[Sequence[Tuple[float, float, str]]] = None,
    step_hz: int = 200,
    bank: Optional[Dict[str, np.ndarray]] = None,
) -> Tuple[np.ndarray, bool]:
    """Steer a 200 Hz 19-dim visual vocal-tract trajectory toward anatomical IPA targets.

    Args:
        base_tract19_200: `(N, 19)` float64 base trajectory (pre-trill, pre-bell-overlay).
        spans: `articulation_spans` list from `apply_annotation_trajectory`.
        free_mask_19_200: Optional `(N, 19)` in `[0, 1]` gating mask where `0` means
            user-locked / protected / custom / reference-anchored (complete yield).
        allow_span_flags: Optional per-span boolean flag (True = eligible model-default span).
        bell_overlays: Optional local slider overlays (`pose_delta` applied post-retarget;
            `target_params` yields calibration on edited dims via `1 - bell`).
        voqs_hy_delta_200: Optional `(N,)` VoQS hyoid offset preserved on `HY` (dim 1).
        trill_spans: Optional `(start_s, end_s, ipa)` spans modulated with C² trill envelope.
        step_hz: Internal grid rate (200 Hz).
        bank: Optional preloaded cleaned visual pose bank.

    Returns:
        `(visual_tract19_200, applied_bool)`.
    """
    base = np.asarray(base_tract19_200, dtype=np.float64)
    n = int(base.shape[0])
    if n == 0 or not spans:
        return base.copy(), False

    pose_bank = bank if bank is not None else load_visual_pose_bank()
    if not pose_bank:
        return base.copy(), False

    dt = 1.0 / float(step_hz)
    api = _get_phonetics_api()

    def _is_span_nasal(idx_s: int) -> bool:
        if idx_s < 0 or idx_s >= len(spans):
            return False
        sp_s = spans[idx_s]
        ph_s = str(sp_s.get("phase", "normal"))
        sym_s = str(sp_s.get("ipa", ""))
        if ph_s == "silence" or sym_s in ("", "sil", "sp", "pau"):
            return False
        if ph_s == "nasal_release":
            return True
        s_nfd = unicodedata.normalize("NFD", sym_s)
        if "\u0303" in s_nfd:
            return True
        feat_s, ok_s = api["ipa_to_phon_features_32_checked"](api["canonicalize_ipa_lookup"](sym_s))
        return bool(ok_s and float(feat_s[2]) >= 0.5 and float(feat_s[13]) >= 0.5)

    # Accumulate weighted residual drive signal u_d[n] and closure stiffness mask per active dim
    u_num = np.zeros((n, 19), dtype=np.float64)
    u_den = np.zeros((n, 19), dtype=np.float64)
    closure_ballistic_mask = np.zeros((n, 19), dtype=np.float64)
    any_target = False

    for idx_s, sp in enumerate(spans):
        if allow_span_flags is not None and (idx_s >= len(allow_span_flags) or not allow_span_flags[idx_s]):
            continue
        a = max(0, min(n, int(sp.get("start_frame", 0))))
        b = max(a, min(n, int(sp.get("end_frame", 0))))
        if b <= a:
            continue
        role = str(sp.get("phase", "normal"))
        sym = str(sp.get("ipa", "")).strip()
        is_sil = (role == "silence") or (sym.lower() in ("", "sil", "sp", "pau"))
        if is_sil:
            continue

        is_closure = role in ("closure", "nasal_release", "lateral_release")
        is_release = role in ("release", "aspiration", "nasal_release", "lateral_release")
        is_aspiration = (role == "aspiration") or (role == "release" and "ʰ" in sym)

        target19 = resolve_visual_anatomical_pose_19(
            sym,
            role=role,
            is_closure=is_closure,
            is_release=is_release,
            is_aspiration=is_aspiration,
            bank=pose_bank,
        )
        if target19 is None:
            continue

        prev_nas = _is_span_nasal(idx_s - 1)
        next_nas = _is_span_nasal(idx_s + 1)
        w19 = compute_visual_dac_mask_19(
            sym,
            role=role,
            is_closure=is_closure,
            is_release=is_release,
            is_aspiration=is_aspiration,
            prev_is_nasal=prev_nas,
            next_is_nasal=next_nas,
            is_silent=False,
        )
        if float(np.max(w19)) <= 1e-5:
            continue

        span_len = b - a
        dur_sec = span_len * dt
        seg_base = base[a:b]

        # Core-weighted mean (sin^2 window) preserves dynamic contour shape across segment
        if span_len == 1:
            phi = np.ones(1, dtype=np.float64)
        else:
            u_loc = (np.arange(span_len, dtype=np.float64) + 0.5) / float(span_len)
            phi = np.sin(math.pi * u_loc) ** 2
            phi_sum = float(np.sum(phi))
            if phi_sum <= 1e-8:
                phi = np.ones(span_len, dtype=np.float64)
        core_mean = np.sum(phi[:, None] * seg_base, axis=0) / max(1e-8, float(np.sum(phi)))

        # Raw error + C² physiological deadzone
        err = target19 - core_mean
        err_dz = err * (err * err) / (err * err + _DEADZONE_19 * _DEADZONE_19)

        # Manner-dependent variance damping rho (preserves neural micro-motion on vowels/glides,
        # stabilizes tight closure/fricative constriction against jitter)
        base_clean = _normalize_lookup_key(api["strip_ipa_diacritics"](api["canonicalize_ipa_lookup"](sym)))
        info = api["_classify_ipa_for_diacritics"](base_clean)
        manner = str(info.get("manner", ""))
        kind = str(info.get("kind", ""))

        is_ballistic_contact = is_closure or manner in ("plosive", "implosive", "nasal", "tap_trill")
        is_fric_manner = manner in ("fricative", "lateral_fric") or (manner == "affricate" and is_release)

        rho = np.zeros(19, dtype=np.float64)
        if is_ballistic_contact:
            rho = np.where(w19 >= 0.80, 0.72, 0.0)
        elif is_fric_manner:
            rho = np.where(w19 >= 0.80, 0.30, 0.0)

        # Lindblom (1963) duration-adaptive undershoot scaling S_d(L_k)
        s_scale = 1.0 - np.exp(-np.power(dur_sec / _TAU_REACH_19, 1.3))
        if is_ballistic_contact:
            # Ballistic closures & taps reach contact even at 25–40 ms
            contact_s = min(1.0, 0.86 + 0.14 * (dur_sec / 0.030))
            s_scale = np.where(w19 >= 0.85, np.maximum(s_scale, contact_s), s_scale)
        elif is_fric_manner:
            fric_s = min(1.0, 0.72 + 0.28 * (dur_sec / 0.045))
            s_scale = np.where(w19 >= 0.80, np.maximum(s_scale, fric_s), s_scale)

        eff_w = np.broadcast_to((w19 * s_scale)[None, :], (span_len, 19)).copy()

        # Context-aware vowel VO softening across the edge facing an adjacent nasal
        if kind == "vowel" and (prev_nas != next_nas) and ("\u0303" not in unicodedata.normalize("NFD", sym)):
            u_t = (np.arange(span_len, dtype=np.float64) + 0.5) / float(span_len)
            if next_nas:
                # Anticipatory nasalization over final 45% of vowel
                vo_env = np.where(u_t <= 0.55, 0.78, 0.78 - 0.66 * _quintic_smoothstep((u_t - 0.55) / 0.45))
            else:
                # Carryover nasalization over initial 35% of vowel
                vo_env = np.where(u_t >= 0.35, 0.78, 0.14 + 0.64 * _quintic_smoothstep(u_t / 0.35))
            eff_w[:, _IDX_VO] = vo_env * float(s_scale[_IDX_VO])

        # Residual drive for this span: r[n, d] = err_dz - rho * (x[n] - core_mean)
        r_span = err_dz[None, :] - rho[None, :] * (seg_base - core_mean[None, :])

        u_num[a:b] += eff_w * r_span
        u_den[a:b] += eff_w

        # Mark ballistic closure primary articulators for state-continuous ODE;
        # also activate fast levator velic seal on oral obstruents (Bell-Berti 1993) so [n-s-m] seals cleanly.
        if is_closure and not is_release:
            prim_cl = w19 >= 0.85
            if np.any(prim_cl):
                closure_ballistic_mask[a:b, prim_cl] = 1.0
        elif (is_fric_manner or manner in ("plosive", "affricate")) and manner != "nasal" and w19[_IDX_VO] >= 0.90:
            closure_ballistic_mask[a:b, _IDX_VO] = 1.0
            if w19[_IDX_JA] >= 0.80:
                closure_ballistic_mask[a:b, _IDX_JA] = 1.0
        any_target = True

    if not any_target:
        out_unchanged = base.copy()
        if voqs_hy_delta_200 is not None and len(voqs_hy_delta_200) == n:
            out_unchanged[:, _IDX_HY] = np.clip(out_unchanged[:, _IDX_HY] + voqs_hy_delta_200, _T19_MIN[_IDX_HY], _T19_MAX[_IDX_HY])
        if trill_spans:
            out_unchanged = _apply_c2_visual_trill_200hz(out_unchanged, trill_spans, float(step_hz))
        return out_unchanged, False

    u_drive = u_num / np.maximum(1.0, u_den)

    # Zero-overshoot C² smoothing per organ channel
    delta_smooth = np.zeros((n, 19), dtype=np.float64)
    # 15 ms quintic collar kernel for smooth time-varying stiffness transition on closure organs
    stiff_kern = _quintic_smoothstep(np.array([0.2, 0.5, 0.8, 1.0, 0.8, 0.5, 0.2], dtype=np.float64))
    stiff_kern /= float(np.sum(stiff_kern))

    for d in TRACT19_ACTIVE_17:
        col_u = u_drive[:, d]
        if float(np.max(np.abs(col_u))) <= 1e-6:
            continue
        if bool(np.any(closure_ballistic_mask[:, d] > 0.5)):
            cl_raw = closure_ballistic_mask[:, d]
            cl_sm = np.clip(
                np.maximum(cl_raw, np.convolve(np.pad(cl_raw, (3, 3), mode="edge"), stiff_kern, mode="valid")),
                0.0,
                1.0,
            )
            tau_base = 0.5 * (float(_TAU_ANT_19[d]) + float(_TAU_CAR_19[d]))
            tau_t = (1.0 - cl_sm) * tau_base + cl_sm * float(_TAU_CLOSURE_19[d])
            delta_smooth[:, d] = _var_stiffness_qta3_ode_1d(col_u, tau_t, dt)
        else:
            delta_smooth[:, d] = _asym_2plus2_crit_damped_1d(
                col_u, dt, float(_TAU_ANT_19[d]), float(_TAU_CAR_19[d]),
            )

    # Gate delta cleanly against user locks / custom poses / real-human reference frames
    if free_mask_19_200 is not None and free_mask_19_200.shape == (n, 19):
        gate = np.clip(free_mask_19_200, 0.0, 1.0)
    else:
        gate = np.ones((n, 19), dtype=np.float64)
    gate[:, _IDX_TRX] = 0.0
    gate[:, _IDX_TRY] = 0.0

    # Yield specifically on bell_overlays `target_params` columns so absolute user targets stay WYSIWYG
    from bell_overlay import raised_cosine_bell

    bell_protect_mask = np.zeros((n, 19), dtype=bool)
    if bell_overlays:
        for a_b, b_b, u0_b, parsed_edit, _ in bell_overlays:
            a_c = max(0, min(n, int(a_b)))
            b_c = max(a_c, min(n, int(b_b)))
            if b_c <= a_c:
                continue
            bell = raised_cosine_bell(b_c - a_c, float(u0_b))
            for m_col in parsed_edit.get("m27_target", {}).keys():
                if 0 <= int(m_col) < 17:
                    t19_col = int(TRACT17_TO_19[int(m_col)])
                    gate[a_c:b_c, t19_col] *= (1.0 - bell)
                    bell_protect_mask[a_c:b_c, t19_col] = True
            for m_col in parsed_edit.get("m27_delta", {}).keys():
                if 0 <= int(m_col) < 17:
                    bell_protect_mask[a_c:b_c, int(TRACT17_TO_19[int(m_col)])] = True

    visual = base + gate * delta_smooth

    # Re-apply bell_overlays sequentially onto calibrated visual track so overlapping m27_target edits override cleanly
    if bell_overlays:
        for a_b, b_b, u0_b, parsed_edit, _ in bell_overlays:
            a_c = max(0, min(n, int(a_b)))
            b_c = max(a_c, min(n, int(b_b)))
            if b_c <= a_c:
                continue
            bell = raised_cosine_bell(b_c - a_c, float(u0_b))
            peak_abs = a_c + int(np.argmax(bell))
            d19 = np.zeros(19, dtype=np.float64)
            for m_col, val_pa in parsed_edit.get("m27_target", {}).items():
                if 0 <= int(m_col) < 17:
                    t19_col = int(TRACT17_TO_19[int(m_col)])
                    d19[t19_col] = float(val_pa) - float(visual[peak_abs, t19_col])
            for m_col, dval_pa in parsed_edit.get("m27_delta", {}).items():
                if 0 <= int(m_col) < 17:
                    t19_col = int(TRACT17_TO_19[int(m_col)])
                    d19[t19_col] += float(dval_pa)
            for r_col in (_IDX_TRX, _IDX_TRY):
                if r_col in parsed_edit.get("t19_target", {}):
                    d19[r_col] = float(parsed_edit["t19_target"][r_col]) - float(visual[peak_abs, r_col])
                if r_col in parsed_edit.get("t19_delta", {}):
                    d19[r_col] += float(parsed_edit["t19_delta"][r_col])
            visual[a_c:b_c] = np.clip(visual[a_c:b_c] + bell[:, None] * d19[None, :], _T19_MIN, _T19_MAX)

    # Preserve VoQS {L̝/L̞} hyoid delta after retargeting
    if voqs_hy_delta_200 is not None and len(voqs_hy_delta_200) == n:
        visual[:, _IDX_HY] = visual[:, _IDX_HY] + voqs_hy_delta_200

    # Physiological acceleration guard (skip ballistic closure frames so tight stop snaps stay crisp)
    for d in TRACT19_ACTIVE_17:
        if float(np.max(np.abs(delta_smooth[:, d]))) <= 1e-6:
            continue
        prot = (closure_ballistic_mask[:, d] > 0.5) | bell_protect_mask[:, d]
        visual[:, d] = _apply_accel_guard_1d(visual[:, d], dt, float(_ACCEL_MAX_19[d]), protect_mask=prot)

    # Apply soft-wall compression ONLY where retargeting actually moved a coordinate
    # so unconstrained/untouched dimensions experience strictly zero spillover.
    soft_visual = _soft_wall_clip_19(visual)
    moved = np.abs(visual - base)
    span_ref = np.maximum(0.01 * (_T19_MAX - _T19_MIN), 1e-6)
    soft_act = np.clip(moved / span_ref[None, :], 0.0, 1.0)
    visual = np.clip(visual + soft_act * (soft_visual - visual), _T19_MIN, _T19_MAX)

    # Apply C² physiological trill modulation on top of calibrated baseline (e.g. alveolar `r`)
    if trill_spans:
        visual = _apply_c2_visual_trill_200hz(visual, trill_spans, float(step_hz))

    return visual, True


def downsample_visual_tract_200_to_50(visual_200: np.ndarray, sample_indices: np.ndarray) -> np.ndarray:
    """Anti-aliased 200 Hz -> 50 Hz visual tract downsampling preserving stop closure centers."""
    arr = np.asarray(visual_200, dtype=np.float64)
    idx = np.asarray(sample_indices, dtype=np.int64).reshape(-1)
    n = arr.shape[0]
    if n == 0 or idx.size == 0:
        return np.zeros((0, 19), dtype=np.float32)
    if n < 4:
        return np.clip(arr[np.clip(idx, 0, n - 1)], _T19_MIN, _T19_MAX).astype(np.float32)
    # Symmetric zero-phase anti-aliasing kernel [0.15, 0.35, 0.35, 0.15] centered around each 50 Hz bin
    i0 = np.clip(idx - 1, 0, n - 1)
    i1 = np.clip(idx, 0, n - 1)
    i2 = np.clip(idx + 1, 0, n - 1)
    i3 = np.clip(idx + 2, 0, n - 1)
    out = 0.15 * arr[i0] + 0.35 * arr[i1] + 0.35 * arr[i2] + 0.15 * arr[i3]
    return np.clip(out, _T19_MIN, _T19_MAX).astype(np.float32)
