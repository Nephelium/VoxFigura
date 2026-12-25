"""Project-local IPA2Tract-Lite inference for the 111-channel / 50 Hz trajectory adapter."""
from __future__ import annotations

import logging
import math
import threading
import time
from typing import Any, Dict, List, Optional, Tuple
import unicodedata

import numpy as np

from ipa_articulation import (
    ArticulatorTarget,
    STOP_PHASES,
    apply_articulator_targets,
    constriction_zone,
    normalize_tract,
    preserve_stop_transients,
    recorded_stop_poses,
)
from ipa_reference_trajectory import (
    apply_reference_trajectories,
    prepare_reference_trajectories,
    protection_weights,
)
from trills import apply_trill_to_m27, resolve_trill_place
from validation import (
    CONTROL_TOL,
    M27_MAX_PA,
    M27_MIN_PA,
    M27_PARAM_NAMES,
    M27_UNITS,
    TRACT19_JD2_MAX,
    TRACT19_JD2_MIN,
    TRACT19_JD2_NAMES,
    _safe_value_repr,
    is_finite_number,
    out_of_range_error,
    positive_scalar_error,
    validate_glottis_frames,
    validate_pose_target_or_delta,
    validate_positive_series,
    validate_scalar_range,
    validate_scalar_series,
    validate_timbre_anchor,
    validate_tract19_frames,
    validate_voqs_hy_delta_50hz,
    validate_voqs_m33_source14_50hz,
    validation_error,
)

_BANK_LOCK = threading.Lock()
_BUILTIN_M33_BANK_LOCK = threading.Lock()
_INFER_LOCK = threading.Lock()
_CACHED_BANK = None
_CACHED_BANK_KEY = None
_CACHED_BUILTIN_M33_BANK = None
_CACHED_BUILTIN_M33_CHECKED = False
_VOWELS_CH = frozenset("aeiouyɑæɐɒɔəɚɛɜɝɤɨɪɵøœʉʊʌɿʅʮʯɯᴀᴇɶ")


def _get_builtin_m33_pose_bank() -> Optional[Dict[str, Any]]:
    """Read-only cached fallback to built-in Core 1.0 narrow pose bank when an active custom bank omits oral nasal seals."""
    global _CACHED_BUILTIN_M33_BANK, _CACHED_BUILTIN_M33_CHECKED
    with _BUILTIN_M33_BANK_LOCK:
        if _CACHED_BUILTIN_M33_CHECKED:
            return _CACHED_BUILTIN_M33_BANK
        _CACHED_BUILTIN_M33_CHECKED = True
        try:
            from pathlib import Path
            from m33_onnx_runtime import load_canonical_m33_poses

            cand = Path(__file__).resolve().parent / "model_bundle" / "models" / "IPA2Tract-Lite" / "canonical_m33_poses_narrow.json"
            if cand.is_file():
                _CACHED_BUILTIN_M33_BANK = load_canonical_m33_poses(cand)
        except Exception:
            _CACHED_BUILTIN_M33_BANK = None
        return _CACHED_BUILTIN_M33_BANK


def _onset_nasal_closure_dims_and_zone(features: np.ndarray) -> Optional[Tuple[Tuple[int, ...], int]]:
    """Return oral-constriction M33 indices and Tract2Area zone for a nasal consonant (never locks VO/VS or rounding)."""
    if features.shape[0] < 14 or float(features[2]) < 0.5 or float(features[13]) < 0.5:
        return None
    if float(features[3]) >= 0.5 or float(features[4]) >= 0.5:
        return (3, 5), 1  # Bilabial / labiodental nasals: JA, LD
    if float(features[5]) >= 0.5:
        return (3, 10, 11, 12, 13), 2  # Coronal / retroflex nasals: JA, TTX, TTY, TBX, TBY
    if float(features[7]) >= 0.5 or float(features[8]) >= 0.5 or (features.shape[0] > 24 and float(features[24]) >= 0.5):
        return (3, 8, 9, 12, 13), 3  # Palatal / velar / uvular nasals: JA, TCX, TCY, TBX, TBY
    return None


def _smooth_velic_seal_weights(
    mask_200: np.ndarray,
    nasal_mask_200: np.ndarray,
    silence_mask_200: np.ndarray,
) -> np.ndarray:
    """Convert binary oral-stop velic seal mask into smooth [0, 1] weights across nasal transitions."""
    n = int(len(mask_200))
    w = mask_200.astype(np.float64).copy()
    if n == 0 or not np.any(mask_200):
        return w
    edges = np.flatnonzero(np.diff(np.r_[False, mask_200, False])).reshape(-1, 2)
    for a_i, b_i in edges:
        a = int(a_i)
        b = int(b_i)
        span = b - a
        if span <= 0:
            continue
        if a > 0 and np.any(nasal_mask_200[max(0, a - 4) : a]):
            pre = min(2, a)
            post = min(2, max(1, span - 1)) if span >= 2 else 1
            lo = a - pre
            hi = min(n, a + post)
            length = hi - lo
            if length >= 2:
                u = (np.arange(length, dtype=np.float64) + 1.0) / float(length + 1)
                ramp = 0.5 * (1.0 - np.cos(np.pi * u))
                w[a : a + post] = np.minimum(w[a : a + post], ramp[pre:])
                w[lo:a] = np.maximum(w[lo:a], ramp[:pre])
        if b < n and span >= 3 and (not mask_200[b]) and (not silence_mask_200[b]) and (not nasal_mask_200[b]):
            out_n = min(2, n - b)
            tail_u = np.arange(out_n, 0, -1, dtype=np.float64) / float(out_n + 1)
            tail_w = 0.5 * (1.0 - np.cos(np.pi * tail_u))
            w[b : b + out_n] = np.maximum(w[b : b + out_n], tail_w)
    return np.clip(w, 0.0, 1.0)

# High-F0 unmarked modal guard for IPA2Tract-Lite v4:
# Speech-heavy training data skews F0 > 330 Hz toward breathy falsetto (high ASP_G / low RA)
# and causes OOD articulatory drift above ~390 Hz (softening stop/affricate/fricative closures).
# On unmarked frames above 330 Hz (no VoQS / phonation lock / reference anchor):
# - Source dims (20..32) smoothly anchor to the 200 Hz modal-F0 pass over 330..390 Hz.
# - Supraglottal tract geometry (0..19, respecting explicit user tract/LH locks) smoothly anchors
#   to the same 200 Hz reference pass over 330..420 Hz (bridging up to 240 ms into adjacent
#   voiceless consonants so bidirectional Conformer context cannot soften closures/releases,
#   especially alveolo-palatal `tɕ/tɕʰ/ɕ` across the 390-440 Hz female singing tessitura).
# <= 330 Hz speech and explicit VoQS / phonation locks stay on the bit-identical single-pass path.
HIGH_F0_MODAL_START_HZ = 330.0
HIGH_F0_MODAL_FULL_HZ = 390.0
HIGH_F0_MODAL_CAP_HZ = 200.0
HIGH_F0_TRACT_START_HZ = 330.0
HIGH_F0_TRACT_FULL_HZ = 420.0
HIGH_F0_TRACT_BRIDGE_MAX_FRAMES = 12

# Jaw and tongue columns in the 17-dimensional tract used by both renderers.
_LATERAL_TRACT_COLS = (3, *range(8, 17))

_ARTICULATORY_DIACRITICS = frozenset(
    "ʷꟹᵝʲᶨˠˤʶˁᵚᶤ˞ʼˀⁿˡ\u0303\u0308\u0318\u0319\u031c\u031d\u031e\u031f\u0320\u032a\u0334\u0339\u033a\u033b\u033c\u033d\u0346\u0347\u0348"
)
# Explicit secondary-articulator diacritics that may be anchored post-hoc ONLY on 26D Web
# when an unseen symbol is missing from the canonical narrow pose bank (never overwrite M33 or native JA/EN phones).
_EXPLICIT_26D_ANCHOR_DIACS = frozenset(("\u0339", "\u031c", "ꟹ", "ʷ", "ˠ", "\u0334", "ˤ", "\u0318", "\u0319", "\u0303"))


def _active_articulatory_diacritics(symbol: str) -> set[str]:
    from kf_ipa_synth.phonetics import strip_ipa_diacritics, validate_ipa_diacritics

    base = strip_ipa_diacritics(symbol)
    if not base or base == symbol:
        return set()
    val = validate_ipa_diacritics(symbol)
    ignored = set(val["ignored_diacritics"])  # type: ignore[arg-type]
    return {ch for ch in val["diacritics"] if ch in _ARTICULATORY_DIACRITICS and ch not in ignored}  # type: ignore[union-attr]


def _secondary_diacritic_dims(active_diacs: set[str], features: np.ndarray) -> Tuple[int, ...]:
    """Return tract17 indices controlled by active secondary diacritics (orthogonal to primary stop closure)."""
    if not active_diacs:
        return ()
    dims: set[int] = set()
    is_primary_labial = float(features[3]) >= 0.8 or float(features[4]) >= 0.5
    is_primary_palatal = float(features[7]) >= 0.8
    is_primary_velar = float(features[8]) >= 0.8
    if "ʷ" in active_diacs or "ꟹ" in active_diacs or "ᵝ" in active_diacs or "\u0339" in active_diacs or "\u031c" in active_diacs:
        dims.add(4)  # LP
        if not is_primary_labial:
            dims.add(5)  # LD is secondary open rounding aperture on non-labial consonants
    if ("ʲ" in active_diacs or "ᶨ" in active_diacs) and not is_primary_palatal:
        dims.update((12, 13))
        if not is_primary_velar:
            dims.update((8, 9))
    if "ᶤ" in active_diacs:
        dims.update((8, 9, 12, 13))
    if ("ˠ" in active_diacs or "\u0334" in active_diacs or "ᵚ" in active_diacs) and not is_primary_velar:
        dims.update((8, 9))
        if "\u0334" in active_diacs:
            dims.add(0)
    if "ˤ" in active_diacs or "ˁ" in active_diacs or "ʶ" in active_diacs or "\u0318" in active_diacs or "\u0319" in active_diacs:
        dims.update((0, 1))
        if not is_primary_velar and not is_primary_palatal:
            dims.update((8, 9))
    if "\u0303" in active_diacs or "ⁿ" in active_diacs:
        dims.update((6, 7))
    if "ˡ" in active_diacs:
        dims.update((15, 16))
    return tuple(sorted(dims))


# Internal M33 single-pass state-conditioned vowel quality diacritic delta switch
# (default True; intentionally NOT exposed to HTTP API or UI).
_ENABLE_M33_VOWEL_DIACRITIC_DELTA = True

_M33_VOWEL_QUAL_DIACRITICS = frozenset("\u031d\u031e\u031f\u0320\u0308\u033d\u0318\u0319\u0339\u031c")
_M33_VOWEL_TONGUE_DIACRITICS = frozenset("\u031d\u031e\u031f\u0320\u0308\u033d")
_M33_ATR_RTR_DIACRITICS = frozenset("\u0318\u0319")
_M33_EXPLICIT_PHONATION_FOR_SRC_SKIP = frozenset("\u0324\u0330\u0325\u030a\u0348\u02c0")
_M33_CONS_ATR_RTR_FORBIDDEN = frozenset("ˤˁʶ\u0334ⁿˡ")
_M33_VOWEL_DELTA_ALLOWED_OTHER = frozenset("\u0303\u0330\u0324\u0325\u030a\u0306ːˑˈˌ˘")
_M33_VOWEL_DELTA_FORBIDDEN = frozenset("˞ʴᵝʷᶣʲˠˤˁʶ\u0334ᵚᶤꟹᶨ")

# Approved `OptB` ATR (U+0318) / RTR (U+0319) parameters (manifold vocal-tract refinement +
# restrained modal glottal coupling + consonant & unt Middle Chinese layered delta + CV carryover).
_OPTB_VOWEL_CFG: Dict[str, Dict[str, Any]] = {
    "atr": {
        "dHX": 0.13, "dHY": -0.40, "dTCX": 0.18, "dTCY": 0.15,
        "dTRX_extra": 0.06, "dTRY_extra": 0.02, "dLH": -0.24,
        "src": {20: -40.0, 21: 0.004, 22: 0.004, 24: -0.07},
    },
    "rtr": {
        "dHX": -0.18, "dHY": 0.36, "dTCX": -0.22, "dTCY": -0.16,
        "dTRX_extra": -0.10, "dTRY_extra": -0.02, "dLH": 0.20,
        "headroom_trx_lo": -2.75, "headroom_trx_span": 1.15, "headroom_min": 0.42,
        "src": {20: 75.0, 21: -0.002, 22: -0.002, 23: -0.005, 24: 0.03},
    },
}

_OPTB_CONS_CFG: Dict[str, Dict[str, Any]] = {
    "atr": {
        "dHX": 0.13, "dHY": -0.36, "dTCX": 0.18, "dTCY": 0.14,
        "dTRX_extra": 0.06, "dLH": -0.20,
        "tail_w": (0.65, 0.35, 0.12),
        "src": {20: -30.0, 21: 0.003, 22: 0.003, 24: -0.05},
    },
    "rtr": {
        "dHX": -0.18, "dHY": 0.34, "dTCX": -0.26, "dTCY": -0.15,
        "dTRX_extra": -0.12, "dLH": 0.18,
        "tail_w": (0.72, 0.40, 0.14),
        "src": {20: 60.0, 21: -0.0015, 22: -0.0015, 23: -0.004, 24: 0.025},
    },
}

_OPTB_SRC_MODAL_CLAMPS: Dict[int, Tuple[float, float]] = {
    20: (540.0, 1120.0),
    21: (0.032, 0.054),
    22: (0.032, 0.054),
    23: (0.004, 0.030),
    24: (1.12, 1.48),
}


def _optb_high_f0_taper(f0_arr: np.ndarray) -> np.ndarray:
    """Raised-cosine high-F0 taper for OptB modal glottal coupling: 1.0 <= 330 Hz, 0.0 >= 390 Hz."""
    u = np.clip((f0_arr - np.float32(330.0)) / np.float32(60.0), np.float32(0.0), np.float32(1.0))
    return (np.float32(0.5) * (np.float32(1.0) + np.cos(np.float32(np.pi) * u))).astype(np.float32)


def _compute_optb_vowel_atr_rtr_delta33(m_core: np.ndarray, is_atr: bool) -> np.ndarray:
    """Compute OptB manifold-aligned 33D ATR/RTR delta on a vowel steady-state `m_core`."""
    d33 = np.zeros(33, dtype=np.float32)
    hx0 = float(m_core[0])
    hy0 = float(m_core[1])
    tcx0 = float(m_core[8])
    tcy0 = float(m_core[9])
    trx0 = float(m_core[17])
    if is_atr:
        c = _OPTB_VOWEL_CFG["atr"]
        hx_room = float(np.clip((0.94 - hx0) / 0.24, 0.25, 1.0))
        hy_room = float(np.clip((hy0 - (-5.85)) / 0.55, 0.55, 1.0))
        tcx_room = float(np.clip((2.45 - tcx0) / 0.55, 0.0, 1.0))
        tcy_room = float(np.clip((-0.80 - tcy0) / 0.65, 0.0, 1.0))
        d_hx = c["dHX"] * hx_room
        d_hy = c["dHY"] * hy_room
        d_tcx = c["dTCX"] * tcx_room
        d_tcy = c["dTCY"] * tcy_room
        d_trx = -0.747 * d_hy + 0.226 * d_tcx + 0.738 * d_tcy + c["dTRX_extra"]
        d_try = -0.072 * d_hy + 0.799 * d_tcx + c["dTRY_extra"]
        d_tbx = 0.526 * d_tcx - 0.200 * d_tcy
        d_tby = 0.328 * d_tcx + 0.639 * d_tcy
        d_lh = c["dLH"]
        src_map = c["src"]
    else:
        c = _OPTB_VOWEL_CFG["rtr"]
        hr = float(np.clip((trx0 - c["headroom_trx_lo"]) / c["headroom_trx_span"], c["headroom_min"], 1.0))
        tcy_hr = float(np.clip((tcy0 - (-2.35)) / 0.65, 0.30, 1.0))
        hx_hr = float(np.clip((hx0 - 0.06) / 0.22, 0.25, 1.0))
        hy_hr = float(np.clip((-3.80 - hy0) / 0.65, 0.35, 1.0))
        d_hx = c["dHX"] * min(hr, hx_hr)
        d_hy = c["dHY"] * min(0.65 + 0.35 * hr, hy_hr)
        d_tcx = c["dTCX"] * hr
        d_tcy = c["dTCY"] * min(hr, tcy_hr)
        d_trx = -0.747 * d_hy + 0.226 * d_tcx + 0.738 * d_tcy + c["dTRX_extra"] * hr
        d_try = -0.072 * d_hy + 0.799 * d_tcx + c["dTRY_extra"] * hr
        d_tbx = 0.526 * d_tcx - 0.200 * d_tcy
        d_tby = 0.328 * d_tcx + 0.639 * d_tcy
        d_lh = c["dLH"] * (0.65 + 0.35 * hr)
        src_map = c["src"]
    d33[0], d33[1] = np.float32(d_hx), np.float32(d_hy)
    d33[8], d33[9] = np.float32(d_tcx), np.float32(d_tcy)
    d33[12], d33[13] = np.float32(d_tbx), np.float32(d_tby)
    d33[17], d33[18], d33[19] = np.float32(d_trx), np.float32(d_try), np.float32(d_lh)
    for dim_i, dv in src_map.items():
        d33[int(dim_i)] = np.float32(dv)
    return d33


def _compute_optb_cons_atr_rtr_deltas(
    ref_m33: np.ndarray,
    base_c: str,
    is_atr: bool,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, Tuple[float, ...], bool]:
    """Compute OptB layered consonant ATR/RTR deltas (closure, release/continuant, CV carryover tail)."""
    from kf_ipa_synth.phonetics import _classify_ipa_for_diacritics

    info = _classify_ipa_for_diacritics(base_c)
    # Use verified keys `primary_place`, `is_obstruent`, `is_sonorant` from `_classify_ipa_for_diacritics`.
    place = str(info.get("primary_place", ""))
    is_obs = bool(info.get("is_obstruent", False))
    is_son = bool(info.get("is_sonorant", False))
    c = _OPTB_CONS_CFG["atr" if is_atr else "rtr"]
    trx0 = float(ref_m33[17])
    hr = 1.0 if is_atr else float(np.clip((trx0 - (-2.75)) / 1.15, 0.48, 1.0))
    hy_lh_s = 1.0 if is_atr else (0.70 + 0.30 * hr)

    is_labial = place in ("bilabial", "labiodental")
    is_glottal = place == "glottal"
    is_coronal = place in ("coronal", "retroflex", "alveolopalatal")
    is_dorsal = place in ("velar", "uvular", "palatal")

    # 1. Closure delta: orthogonal pharyngeal/larynx only for coronal/dorsal stops (preserves <= 0.015 cm² seal);
    #    glottal keeps d_tcy=0 with restrained d_tcx so pharyngeal area z4 contracts cleanly under RTR.
    d_cl = np.zeros(33, dtype=np.float32)
    d_hx = c["dHX"] * hr
    d_hy = c["dHY"] * hy_lh_s
    if is_labial:
        d_tcx_cl, d_tcy_cl = c["dTCX"] * hr, c["dTCY"] * hr
        d_tbx_cl = 0.526 * d_tcx_cl - 0.200 * d_tcy_cl
        d_tby_cl = 0.328 * d_tcx_cl + 0.639 * d_tcy_cl
    elif is_glottal:
        d_tcx_cl, d_tcy_cl = c["dTCX"] * hr * 0.55, 0.0
        d_tbx_cl = d_tby_cl = 0.0
    else:
        d_tcx_cl = d_tcy_cl = d_tbx_cl = d_tby_cl = 0.0
    d_trx_cl = -0.747 * d_hy + 0.226 * d_tcx_cl + 0.738 * d_tcy_cl + c["dTRX_extra"] * hr
    d_try_cl = -0.072 * d_hy + 0.799 * d_tcx_cl
    d_cl[0], d_cl[1] = np.float32(d_hx), np.float32(d_hy)
    d_cl[8], d_cl[9] = np.float32(d_tcx_cl), np.float32(d_tcy_cl)
    d_cl[12], d_cl[13] = np.float32(d_tbx_cl), np.float32(d_tby_cl)
    d_cl[17], d_cl[18], d_cl[19] = np.float32(d_trx_cl), np.float32(d_try_cl), np.float32(c["dLH"] * hy_lh_s)

    # 2. Release / aspiration / fricative / sonorant delta.
    d_rel = np.zeros(33, dtype=np.float32)
    if is_labial:
        tcx_s, tcy_s, tb_s = 1.00, 0.90, 0.85
    elif is_glottal:
        tcx_s, tcy_s, tb_s = 0.55, 0.00, 0.00
    elif is_coronal:
        tcx_s, tcy_s, tb_s = (0.85, 0.65, 0.00) if is_obs else (0.95, 0.75, 0.30)
    elif is_dorsal:
        tcx_s, tcy_s, tb_s = 0.55, 0.00, 0.00
    else:
        tcx_s, tcy_s, tb_s = 0.70, 0.50, 0.00
    d_tcx_r = c["dTCX"] * hr * tcx_s
    d_tcy_r = c["dTCY"] * hr * tcy_s
    d_tbx_r = (0.526 * d_tcx_r - 0.200 * d_tcy_r) * tb_s
    d_tby_r = (0.328 * d_tcx_r + 0.639 * d_tcy_r) * tb_s
    d_trx_r = -0.747 * d_hy + 0.226 * d_tcx_r + 0.738 * d_tcy_r + c["dTRX_extra"] * hr
    d_try_r = -0.072 * d_hy + 0.799 * d_tcx_r
    d_rel[0], d_rel[1] = np.float32(d_hx), np.float32(d_hy)
    d_rel[8], d_rel[9] = np.float32(d_tcx_r), np.float32(d_tcy_r)
    d_rel[12], d_rel[13] = np.float32(d_tbx_r), np.float32(d_tby_r)
    d_rel[17], d_rel[18], d_rel[19] = np.float32(d_trx_r), np.float32(d_try_r), np.float32(c["dLH"] * hy_lh_s)
    if is_son:
        for dim_i, dv in c["src"].items():
            d_rel[int(dim_i)] = np.float32(dv)

    # 3. CV carryover tail delta into immediately following unmarked voiced vowel.
    d_tail = np.zeros(33, dtype=np.float32)
    d_tcx_t = c["dTCX"] * 0.85
    d_tcy_t = c["dTCY"] * 0.75
    d_tail[0], d_tail[1] = np.float32(c["dHX"] * 0.90), np.float32(c["dHY"] * 0.95)
    d_tail[8], d_tail[9] = np.float32(d_tcx_t), np.float32(d_tcy_t)
    d_tail[12] = np.float32(0.526 * d_tcx_t - 0.200 * d_tcy_t)
    d_tail[13] = np.float32(0.328 * d_tcx_t + 0.639 * d_tcy_t)
    d_tail[17] = np.float32(-0.747 * float(d_tail[1]) + 0.226 * d_tcx_t + 0.738 * d_tcy_t + c["dTRX_extra"] * 0.85)
    d_tail[18] = np.float32(-0.072 * float(d_tail[1]) + 0.799 * d_tcx_t)
    d_tail[19] = np.float32(c["dLH"] * 0.90)
    for dim_i, dv in c["src"].items():
        d_tail[int(dim_i)] = np.float32(dv * 0.75)

    return d_cl, d_rel, d_tail, tuple(c["tail_w"]), is_son


def _apply_optb_safe_source_delta(
    seg_base: np.ndarray,
    seg_out: np.ndarray,
    delta_33: np.ndarray,
    env: np.ndarray,
    scale: float,
    f0_seg: np.ndarray,
    vo_seg: np.ndarray,
    m33_min: np.ndarray,
    m33_max: np.ndarray,
    *,
    allow_source: bool,
    vo_locked_seg: Optional[np.ndarray] = None,
    pr_locked_seg: Optional[np.ndarray] = None,
) -> None:
    """Apply OptB restrained modal glottal coupling (PR/XB/XT/CA/LAG only; never touches RA/DP/SKEW/REG/ASP_G)."""
    if (not allow_source) or (not np.any(np.abs(delta_33[20:25]) > 1e-6)):
        return
    modal_ok = (vo_seg > 0.5) & (seg_base[:, 25] > 0.25) & (seg_base[:, 30] <= 0.20) & (seg_base[:, 27] <= 0.15)
    if vo_locked_seg is not None:
        modal_ok = modal_ok & (~vo_locked_seg)
    if not np.any(modal_ok):
        return
    taper = _optb_high_f0_taper(f0_seg)
    w_src = np.where(modal_ok, env * np.float32(scale) * taper, np.float32(0.0)).astype(np.float32)
    for dim_i, (lo_c, hi_c) in _OPTB_SRC_MODAL_CLAMPS.items():
        dv = float(delta_33[dim_i])
        if abs(dv) <= 1e-9:
            continue
        w_dim = w_src
        if dim_i == 20 and pr_locked_seg is not None and np.any(pr_locked_seg):
            w_dim = np.where(pr_locked_seg, np.float32(0.0), w_src)
        base_col = seg_base[:, dim_i]
        lo_eff = np.minimum(base_col, np.float32(lo_c))
        hi_eff = np.maximum(base_col, np.float32(hi_c))
        cand = np.clip(base_col + w_dim * np.float32(dv), lo_eff, hi_eff)
        seg_out[:, dim_i] = np.clip(cand, m33_min[dim_i], m33_max[dim_i]).astype(np.float32)


def _m33_secondary_diacritic_dims(active_diacs: set[str], features: np.ndarray) -> Tuple[int, ...]:
    """Return M33 tract20 indices controlled by orthogonal secondary diacritics (including native TRX/TRY/LH)."""
    dims = set(_secondary_diacritic_dims(active_diacs, features))
    is_primary_phar = (
        (features.shape[0] > 25 and float(features[25]) >= 0.5)
        or (features.shape[0] > 9 and float(features[9]) >= 0.5)
    )
    if (not is_primary_phar) and active_diacs.intersection({"ˤ", "ˁ", "ʶ", "\u0318", "\u0319", "\u0334"}):
        dims.update((17, 18, 19))
    return tuple(sorted(dims))


def _flat_top_secondary_env(length: int, peak: float = 0.88, edge_scale: float = 0.6) -> np.ndarray:
    """Single-arch flat-top envelope for orthogonal secondary diacritic dims with center-sampled 2-frame peak."""
    if length <= 1:
        return np.array([peak], dtype=np.float32)
    if length == 2:
        u = (np.arange(2, dtype=np.float32) + np.float32(0.5)) / np.float32(2.0)
        return (peak * (edge_scale + (1.0 - edge_scale) * np.sin(np.pi * u))).astype(np.float32)
    out = np.full(length, peak, dtype=np.float32)
    out[0] = np.float32(peak * edge_scale)
    out[-1] = np.float32(peak * edge_scale)
    return out


def _resolve_phase3_vowel_diacritic_job(
    eff_ipa: str,
    m33_bank: Dict[str, Any],
    parse_fric_fn: Any,
) -> Optional[Dict[str, Any]]:
    """Whitelist gate for M33 single-pass state-conditioned vowel quality diacritic delta."""
    from kf_ipa_synth.phonetics import (
        _classify_ipa_for_diacritics,
        _decompose_precomposed_ipa,
        canonicalize_affricate_ipa,
        validate_ipa_diacritics,
    )
    from m33_onnx_runtime import is_exact_canonical_m33_symbol, needs_m33_recompose_pin

    if parse_fric_fn(eff_ipa) is not None:
        return None
    eff_nfd = _decompose_precomposed_ipa(canonicalize_affricate_ipa(eff_ipa))
    if any(ch in _M33_VOWEL_DELTA_FORBIDDEN for ch in eff_nfd):
        return None
    val = validate_ipa_diacritics(eff_nfd)
    base = str(val["base"])
    info = _classify_ipa_for_diacritics(base)
    if str(info["kind"]) != "vowel":
        return None
    ignored = set(val["ignored_diacritics"])  # type: ignore[arg-type]
    active_all = [ch for ch in val["diacritics"] if ch not in ignored]  # type: ignore[union-attr]
    active_q = [ch for ch in active_all if ch in _M33_VOWEL_QUAL_DIACRITICS]
    if not active_q:
        return None
    # Preserve exact trained in-vocab non-recompose vowels (e.g. [ä], [e̝]) untouched.
    if is_exact_canonical_m33_symbol(m33_bank, eff_ipa) and (not needs_m33_recompose_pin(eff_ipa)):
        return None
    other_active = [ch for ch in active_all if ch not in _M33_VOWEL_QUAL_DIACRITICS]
    if any(ch not in _M33_VOWEL_DELTA_ALLOWED_OTHER for ch in other_active):
        return None
    stripped_q = unicodedata.normalize(
        "NFC", "".join(ch for ch in eff_nfd if ch not in _M33_VOWEL_QUAL_DIACRITICS),
    )
    if is_exact_canonical_m33_symbol(m33_bank, stripped_q) and (not needs_m33_recompose_pin(stripped_q)):
        model_sym = stripped_q
    else:
        if not (is_exact_canonical_m33_symbol(m33_bank, base) and (not needs_m33_recompose_pin(base))):
            return None
        model_sym = base
    return {
        "base": base,
        "active_q": tuple(active_q),
        "model_sym": model_sym,
        "qual_sym": unicodedata.normalize("NFC", base + "".join(active_q)),
        "has_atr_rtr": ("\u0318" in active_q) or ("\u0319" in active_q),
        "is_atr": ("\u0318" in active_q) and ("\u0319" not in active_q),
        "has_expl_phon": any(ch in _M33_EXPLICIT_PHONATION_FOR_SRC_SKIP for ch in eff_nfd),
        "orig_ipa": eff_ipa,
    }


def _resolve_phase3_cons_atr_rtr_job(
    eff_ipa: str,
    m33_bank: Dict[str, Any],
) -> Optional[Dict[str, Any]]:
    """Whitelist gate for OptB single-pass state-conditioned consonant ATR/RTR (incl. unt Middle Chinese)."""
    from kf_ipa_synth.phonetics import (
        _classify_ipa_for_diacritics,
        _decompose_precomposed_ipa,
        canonicalize_affricate_ipa,
        validate_ipa_diacritics,
    )
    from m33_onnx_runtime import is_exact_canonical_m33_symbol, needs_m33_recompose_pin

    eff_nfd = _decompose_precomposed_ipa(canonicalize_affricate_ipa(eff_ipa))
    if not any(ch in _M33_ATR_RTR_DIACRITICS for ch in eff_nfd):
        return None
    if any(ch in _M33_CONS_ATR_RTR_FORBIDDEN for ch in eff_nfd):
        return None
    val = validate_ipa_diacritics(eff_nfd)
    base = str(val["base"])
    info = _classify_ipa_for_diacritics(base)
    if str(info.get("kind", "")) == "vowel":
        return None
    if str(info.get("primary_place", "")) == "pharyngeal":
        return None
    ignored = set(val["ignored_diacritics"])  # type: ignore[arg-type]
    active_tr = [ch for ch in val["diacritics"] if ch in _M33_ATR_RTR_DIACRITICS and ch not in ignored]  # type: ignore[union-attr]
    if not active_tr:
        return None
    if is_exact_canonical_m33_symbol(m33_bank, eff_ipa) and (not needs_m33_recompose_pin(eff_ipa)):
        return None
    stripped_tr = unicodedata.normalize(
        "NFC", "".join(ch for ch in eff_nfd if ch not in _M33_ATR_RTR_DIACRITICS),
    )
    if not (is_exact_canonical_m33_symbol(m33_bank, stripped_tr) and (not needs_m33_recompose_pin(stripped_tr))):
        return None
    return {
        "base": base,
        "model_sym": stripped_tr,
        "is_atr": ("\u0318" in active_tr) and ("\u0319" not in active_tr),
        "has_expl_phon": any(ch in _M33_EXPLICIT_PHONATION_FOR_SRC_SKIP for ch in eff_nfd),
        "orig_ipa": eff_ipa,
    }


def _guard_diacritic_rounding_norm(
    selected_norm: np.ndarray,
    active_diacs: set[str],
    features: np.ndarray,
    role: str,
) -> np.ndarray:
    """Enforce physical rounding safety bounds on unlocked preset targets with ʷ / ꟹ / ̹ / ̜."""
    if not active_diacs.intersection({"ʷ", "ꟹ", "\u0339", "\u031c"}):
        return selected_norm
    tract_min = M27_MIN_PA[:17]
    tract_span = M27_MAX_PA[:17] - tract_min
    phys = (tract_min + (selected_norm.astype(np.float64) + 1.0) * 0.5 * tract_span).copy()
    is_vowel = float(features[1]) >= 0.5 and not (float(features[2]) >= 0.5 and float(features[15]) < 0.5)
    is_primary_labial = float(features[3]) >= 0.8 or float(features[4]) >= 0.5
    is_stop = float(features[10]) >= 0.5
    if "ʷ" in active_diacs or "ꟹ" in active_diacs or "\u0339" in active_diacs:
        is_strong_w = "ʷ" in active_diacs
        is_open_oe = "ꟹ" in active_diacs and not is_strong_w
        if is_vowel:
            is_open = phys[3] < -5.15 and phys[9] < -1.85
            phys[4] = max(float(phys[4]), 0.88 if is_strong_w else (0.76 if is_open_oe else 0.86))
            ld_max = (0.52 if is_strong_w else 0.58) if (is_open or is_open_oe) else 0.30
            phys[5] = float(np.clip(min(float(phys[5]), ld_max), 0.23, 0.60))
            if not is_open_oe and phys[8] > 2.48 and phys[9] > -1.45 and phys[13] > 1.05:
                phys[8] -= 0.14
                phys[13] -= 0.35
        elif is_primary_labial:
            phys[4] = max(float(phys[4]), 0.72 if is_strong_w else (0.52 if is_open_oe else 0.42))
            if role in ("release", "aspiration") and is_stop:
                phys[5] = max(float(phys[5]), 0.22)
        else:
            phys[4] = max(float(phys[4]), 0.74 if is_strong_w else (0.56 if is_open_oe else 0.48))
            phys[5] = float(np.clip(min(float(phys[5]), 0.46 if is_open_oe else 0.42), 0.32, 0.48))
    elif "\u031c" in active_diacs:
        if is_vowel:
            phys[4] = min(float(phys[4]), 0.15)
            phys[5] = max(float(phys[5]), 0.65)
    return normalize_tract(np.clip(phys, tract_min, M27_MAX_PA[:17]))


class AnnotationControlError(ValueError):
    def __init__(self, result: Dict[str, Any]) -> None:
        super().__init__(result["error"]["hint"])
        self.result = result


def models():
    """Return hot-pluggable ONNX availability handle (kept for backward compatibility)."""
    from model_registry_runtime import LOCAL_MODEL_MANAGER
    LOCAL_MODEL_MANAGER.require_session("IPA2Tract-Lite", device="cpu")
    return ("IPA2Tract-Lite", "Tract2Area-Proxy")


def _resolve_canonical_poses_path():
    """Select sibling narrow-IPA pose bank for mounted M33 (104-ch) or v4 (121-ch) IPA2Tract-Lite, else built-in."""
    from m27_bridge import TT3_ROOT
    from model_registry_runtime import LOCAL_MODEL_MANAGER

    assets = TT3_ROOT / "packages" / "kf_ipa_synth" / "assets"
    builtin_canonical = assets / "canonical_ipa_poses.json"
    fallback = assets / "jd2_starter_fallback_poses.json"
    try:
        from onnx_inference import active_ipa2tract_cond_dim

        dim = active_ipa2tract_cond_dim()
        active_onnx = LOCAL_MODEL_MANAGER.active_path("IPA2Tract-Lite")
        if dim == 121:
            narrow_sibling = active_onnx.parent / "canonical_ipa_poses_narrow.json"
            if narrow_sibling.is_file():
                return narrow_sibling, fallback
        elif dim in (104, 108):
            # Prefer sibling narrow 293-key legacy file if present for VTL PoseBank; M33 uses canonical_m33_poses_narrow.json directly
            narrow_sibling = active_onnx.parent / "canonical_ipa_poses_narrow.json"
            if narrow_sibling.is_file():
                return narrow_sibling, fallback
    except Exception:
        pass
    return builtin_canonical, fallback


def default_pose_bank():
    global _CACHED_BANK, _CACHED_BANK_KEY
    canonical, fallback = _resolve_canonical_poses_path()
    key = (str(canonical), str(fallback), canonical.stat().st_mtime if canonical.is_file() else 0.0)
    if _CACHED_BANK is not None and _CACHED_BANK_KEY == key:
        return _CACHED_BANK
    with _BANK_LOCK:
        if _CACHED_BANK is not None and _CACHED_BANK_KEY == key:
            return _CACHED_BANK
        from m27_bridge import M27Bridge
        M27Bridge.ensure_tt3_imports()
        from kf_ipa_synth.pose_bank import PoseBank

        if not canonical.is_file() or not fallback.is_file():
            raise FileNotFoundError("IPA2Tract-Lite 默认构型库不可用")
        _CACHED_BANK = PoseBank(canonical_json=canonical, fallback_json=fallback)
        _CACHED_BANK_KEY = key
        return _CACHED_BANK


def _lookup_m33_default_tract19(ipa: str, closure: bool) -> Optional[np.ndarray]:
    """Return canonical M33 19-dim JD2 tract pose when M33 IPA2Tract-Lite is active, else None."""
    try:
        from model_registry_runtime import LOCAL_MODEL_MANAGER
        from onnx_inference import active_ipa2tract_cond_dim

        if active_ipa2tract_cond_dim() not in (104, 108):
            return None
        from m33_onnx_runtime import (
            M33_TO_VTL19,
            denormalize_m33,
            load_canonical_m33_poses,
            lookup_canonical_m33_pose_norm,
        )

        active_onnx = LOCAL_MODEL_MANAGER.active_path("IPA2Tract-Lite")
        m33_bank = load_canonical_m33_poses(active_onnx)
        pose_norm = lookup_canonical_m33_pose_norm(m33_bank, ipa, is_closure=closure)
        phys33 = denormalize_m33(pose_norm)
        tract19 = np.clip(phys33[M33_TO_VTL19].astype(np.float64), TRACT19_JD2_MIN, TRACT19_JD2_MAX)
        return tract19
    except Exception:
        return None


def invalidate_pose_bank_cache() -> None:
    global _CACHED_BANK, _CACHED_BANK_KEY, _CACHED_BUILTIN_M33_BANK, _CACHED_BUILTIN_M33_CHECKED
    with _BANK_LOCK:
        _CACHED_BANK = None
        _CACHED_BANK_KEY = None
    with _BUILTIN_M33_BANK_LOCK:
        _CACHED_BUILTIN_M33_BANK = None
        _CACHED_BUILTIN_M33_CHECKED = False


def default_poses(payload: Dict[str, Any]) -> Dict[str, Any]:
    phones = payload.get("phones")
    if not isinstance(phones, list) or not 1 <= len(phones) <= 1024:
        raise ValueError("默认构型查询需要 1–1024 个音素")
    if any(not isinstance(phone, dict) or not isinstance(phone.get("ipa"), str)
           or not 1 <= len(phone["ipa"]) <= 64 or type(phone.get("closure")) is not bool
           for phone in phones):
        raise ValueError("默认构型查询需要 IPA 和闭塞状态")
    try:
        from model_registry_runtime import LOCAL_MODEL_MANAGER
        from onnx_inference import active_ipa2tract_cond_dim

        if active_ipa2tract_cond_dim() in (104, 108):
            from m33_onnx_runtime import (
                M33_TO_VTL19,
                denormalize_m33,
                load_canonical_m33_poses,
                lookup_canonical_m33_pose_norm,
            )

            active_onnx = LOCAL_MODEL_MANAGER.active_path("IPA2Tract-Lite")
            m33_bank = load_canonical_m33_poses(active_onnx)
            out_poses: List[List[float]] = []
            for phone in phones:
                pose_norm = lookup_canonical_m33_pose_norm(
                    m33_bank, str(phone["ipa"]), is_closure=bool(phone["closure"]),
                )
                phys33 = denormalize_m33(pose_norm)
                tract19 = np.clip(phys33[M33_TO_VTL19].astype(np.float64), TRACT19_JD2_MIN, TRACT19_JD2_MAX)
                out_poses.append([round(float(v), 6) for v in tract19])
            return {"ok": True, "poses": out_poses}
    except Exception:
        pass
    bank = default_pose_bank()
    with _BANK_LOCK:
        return {"ok": True, "poses": bank.lookup_tract19(phones)}


def _build_ipa2tract_anchor_prefix(
    timbre_anchor: Dict[str, Any],
    ipa_cond_dim: int,
    feat_fn: Any,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Build `(cond_anc, x_base_anc, pin_anc)` @ 50 Hz so every IPA2Tract-Lite chunk shares song-wide stats."""
    from m33_onnx_runtime import TIMBRE_ANCHOR_VOWELS, build_timbre_anchor_m33_50hz

    anc_m33_n, anc_f0, anc_v = build_timbre_anchor_m33_50hz(timbre_anchor)
    n_anc = int(anc_m33_n.shape[0])
    n_steps = len(timbre_anchor["f0_quantiles_hz"])
    fps = int(timbre_anchor.get("frames_per_step", 25))
    sil_n = int(timbre_anchor.get("silence_frames", 25))

    pf32 = np.zeros((n_anc, 32), dtype=np.float32)
    pos4 = np.zeros((n_anc, 4), dtype=np.float32)
    phase4 = np.zeros((n_anc, 4), dtype=np.float32)
    cursor = 0
    log_dur_v = float(np.clip(np.log((fps * 20.0) / 80.0), -2.0, 2.0))
    for i in range(n_steps):
        sym = TIMBRE_ANCHOR_VOWELS[i % len(TIMBRE_ANCHOR_VOWELS)]
        feat, _ = feat_fn(sym)
        feat_len = min(32, len(feat))
        pf32[cursor : cursor + fps, :feat_len] = feat[:feat_len]
        pos4[cursor : cursor + fps, 0] = np.linspace(0.0, 1.0, fps, dtype=np.float32) if fps > 1 else 0.5
        pos4[cursor : cursor + fps, 1] = log_dur_v
        pos4[cursor, 2] = 1.0
        pos4[cursor + fps - 1, 3] = 1.0
        cursor += fps
    if sil_n > 0:
        log_dur_s = float(np.clip(np.log((sil_n * 20.0) / 80.0), -2.0, 2.0))
        pos4[cursor:, 0] = np.linspace(0.0, 1.0, sil_n, dtype=np.float32) if sil_n > 1 else 0.5
        pos4[cursor:, 1] = log_dur_s
        pos4[cursor, 2] = 1.0
        pos4[-1, 3] = 1.0

    phase4[:, 3] = anc_v
    f0_n = np.where(
        anc_v > 0.5,
        np.clip(np.log2(np.maximum(20.0, anc_f0) / 150.0) / 2.0, -2.0, 2.0),
        0.0,
    ).astype(np.float32)
    f0v = np.stack([f0_n, anc_v], axis=-1)
    pin = np.zeros((n_anc, 33), dtype=np.float32)
    if ipa_cond_dim == 108:
        cond = np.concatenate([pf32, pos4, phase4, f0v, anc_m33_n, pin], axis=-1).astype(np.float32)
    else:
        cond = np.concatenate([pf32, pos4, f0v, anc_m33_n, pin], axis=-1).astype(np.float32)
    return cond[None, :, :], anc_m33_n[None, :, :], pin[None, :, :]


def _bridge_high_f0_for_tract_guard(
    f0_arr: np.ndarray,
    v_arr: np.ndarray,
    unmarked: np.ndarray,
    max_bridge_frames: int = HIGH_F0_TRACT_BRIDGE_MAX_FRAMES,
) -> np.ndarray:
    """Compute smooth local F0 (Hz) for supraglottal tract anchoring across short voiceless consonants.

    Voiced unmarked frames use their own F0; explicitly VoQS/locked voiced frames act as 0 Hz
    barriers; unvoiced frames smoothly bridge from neighboring voiced frames within
    `max_bridge_frames` (240 ms @ 50 Hz) so voiceless stops/affricates/fricatives adjacent to
    high-F0 vowels recover exact in-distribution 200 Hz closure tightness without affecting
    <= 330 Hz regions in mixed utterances.
    """
    n = int(len(f0_arr))
    f0_tract = np.zeros(n, dtype=np.float32)
    voiced_idx = np.flatnonzero(v_arr > 0.5)
    if voiced_idx.size == 0:
        return f0_tract
    f0_voiced_val = np.where(unmarked, f0_arr, np.float32(0.0)).astype(np.float32)
    f0_tract[voiced_idx] = f0_voiced_val[voiced_idx]

    # Bridge across unvoiced frames using nearest left/right voiced anchors
    pos = np.searchsorted(voiced_idx, np.arange(n, dtype=np.int64))
    max_span = 2 * max_bridge_frames
    for t in range(n):
        if v_arr[t] > 0.5:
            continue
        r_ptr = int(pos[t])
        l_ptr = r_ptr - 1
        has_l = l_ptr >= 0
        has_r = r_ptr < voiced_idx.size
        l_idx = int(voiced_idx[l_ptr]) if has_l else -1
        r_idx = int(voiced_idx[r_ptr]) if has_r else -1
        dl = (t - l_idx) if has_l else (max_bridge_frames + 1)
        dr = (r_idx - t) if has_r else (max_bridge_frames + 1)
        if has_l and has_r and (r_idx - l_idx) <= max_span:
            alpha = float(t - l_idx) / float(r_idx - l_idx)
            f0_tract[t] = np.float32((1.0 - alpha) * float(f0_voiced_val[l_idx]) + alpha * float(f0_voiced_val[r_idx]))
        elif has_l and dl <= max_bridge_frames:
            plateau = min(8, max_bridge_frames)
            if dl <= plateau:
                decay = 1.0
            else:
                decay = 0.5 * (1.0 + math.cos(math.pi * float(dl - plateau) / float(max(1, max_bridge_frames - plateau))))
            f0_tract[t] = np.float32(float(f0_voiced_val[l_idx]) * decay)
        elif has_r and dr <= max_bridge_frames:
            # Keep a flat plateau across leading voiceless onsets (up to 160 ms = 8 frames) so
            # utterance-initial / post-pause fricatives & aspirates (`ɕ`, `tɕʰ`, `s`, `pʰ`) never
            # experience an artificial mid-consonant OOD-to-anchored step jump at 390-440 Hz!
            plateau = min(8, max_bridge_frames)
            if dr <= plateau:
                decay = 1.0
            else:
                decay = 0.5 * (1.0 + math.cos(math.pi * float(dr - plateau) / float(max(1, max_bridge_frames - plateau))))
            f0_tract[t] = np.float32(float(f0_voiced_val[r_idx]) * decay)
    return f0_tract


def _predict_ipa2tract_m33_modal_guarded(
    predict_fn: Any,
    cond_m33: np.ndarray,
    x_base_33: np.ndarray,
    pin_m33: np.ndarray,
    raw_f0_50: np.ndarray,
    v_in_50: np.ndarray,
    *,
    vo_lk_50: Optional[np.ndarray] = None,
    pr_lk_50: Optional[np.ndarray] = None,
    tract_lk_50: Optional[np.ndarray] = None,
    anchor_50: Optional[np.ndarray] = None,
    articulation_spans: Optional[List[Dict[str, Any]]] = None,
    step_hz: int = 200,
    anchor_prefix: Optional[Tuple[np.ndarray, np.ndarray, np.ndarray]] = None,
    isolate_silence_frames: Optional[int] = None,
) -> np.ndarray:
    """Run IPA2Tract-Lite M33 with high-F0 (> 330 Hz) modal glottis & (> 390 Hz) tract geometry guard.

    Leaves <= 330 Hz normal speech, explicit VoQS/phonation locks, explicit user tract/LH locks,
    and reference inpaint anchors on the untouched single-pass bit-identical fast path.
    """
    predict_kwargs: Dict[str, Any] = {
        "articulation_spans": articulation_spans,
        "step_hz": step_hz,
    }
    if anchor_prefix is not None:
        predict_kwargs["anchor_prefix"] = anchor_prefix
    if isolate_silence_frames is not None:
        predict_kwargs["isolate_silence_frames"] = isolate_silence_frames
    out_base = predict_fn(
        cond_m33,
        x_base_33,
        pin_m33,
        **predict_kwargs,
    )
    f0_arr = np.asarray(raw_f0_50, dtype=np.float32).reshape(-1)
    v_arr = np.asarray(v_in_50, dtype=np.float32).reshape(-1)
    src_pin_max = np.asarray(pin_m33[:, 21:33], dtype=np.float32).max(axis=1)
    unmarked = (v_arr > 0.5) & (src_pin_max <= 0.05)
    if vo_lk_50 is not None:
        unmarked &= np.asarray(vo_lk_50, dtype=np.float64).reshape(-1) <= 1e-3
    if anchor_50 is not None:
        unmarked &= ~np.asarray(anchor_50, dtype=bool).reshape(-1)

    if not bool(np.any(unmarked & (f0_arr > HIGH_F0_MODAL_START_HZ))):
        return out_base

    cap_f0_in = np.float32(np.clip(np.log2(HIGH_F0_MODAL_CAP_HZ / 150.0) / 2.0, -2.0, 2.0))
    cond_modal = np.array(cond_m33, dtype=np.float32, copy=True)
    cap_mask = unmarked & (f0_arr > HIGH_F0_MODAL_CAP_HZ)
    cond_modal[cap_mask, -68] = cap_f0_in
    modal_kwargs = dict(predict_kwargs)
    if anchor_prefix is not None:
        anc_c_mod = np.array(anchor_prefix[0], dtype=np.float32, copy=True)
        anc_v_mask = anc_c_mod[..., -67] > 0.5
        anc_c_mod[..., -68] = np.where(anc_v_mask, np.minimum(anc_c_mod[..., -68], cap_f0_in), anc_c_mod[..., -68])
        modal_kwargs["anchor_prefix"] = (anc_c_mod, anchor_prefix[1], anchor_prefix[2])
    out_modal = predict_fn(
        cond_modal,
        x_base_33,
        pin_m33,
        **modal_kwargs,
    )

    u = np.clip(
        (f0_arr - HIGH_F0_MODAL_START_HZ) / max(1.0, HIGH_F0_MODAL_FULL_HZ - HIGH_F0_MODAL_START_HZ),
        0.0,
        1.0,
    )
    w_src = np.where(unmarked, 0.5 * (1.0 - np.cos(math.pi * u)), 0.0).astype(np.float32)
    pr_free = np.asarray(pin_m33[:, 20], dtype=np.float32) <= 0.05
    if pr_lk_50 is not None:
        pr_free &= np.asarray(pr_lk_50, dtype=np.float64).reshape(-1) <= 1e-3
    w_pr = np.where(pr_free, w_src, 0.0).astype(np.float32)

    out = np.array(out_base, dtype=np.float32, copy=True)
    out[:, 20] = (1.0 - w_pr) * out_base[:, 20] + w_pr * out_modal[:, 20]
    out[:, 21:33] = (1.0 - w_src[:, None]) * out_base[:, 21:33] + w_src[:, None] * out_modal[:, 21:33]

    # Supraglottal tract geometry fidelity anchor (dims 0..19) above HIGH_F0_TRACT_START_HZ (390..560 Hz):
    # Reuses the already-computed 200 Hz reference pass (zero extra ONNX call) to eliminate high-F0 OOD
    # consonant closure/constriction collapse while preserving explicit user tract / LH / VoQS locks.
    tract_eligible = ~((v_arr > 0.5) & (src_pin_max > 0.05))
    if vo_lk_50 is not None:
        tract_eligible &= np.asarray(vo_lk_50, dtype=np.float64).reshape(-1) <= 1e-3
    if anchor_50 is not None:
        tract_eligible &= ~np.asarray(anchor_50, dtype=bool).reshape(-1)

    f0_tract = _bridge_high_f0_for_tract_guard(f0_arr, v_arr, unmarked)
    if bool(np.any(tract_eligible & (f0_tract > HIGH_F0_TRACT_START_HZ))):
        u_tr = np.clip(
            (f0_tract - HIGH_F0_TRACT_START_HZ) / max(1.0, HIGH_F0_TRACT_FULL_HZ - HIGH_F0_TRACT_START_HZ),
            0.0,
            1.0,
        )
        w_tr = np.where(tract_eligible, 0.5 * (1.0 - np.cos(math.pi * u_tr)), 0.0).astype(np.float32)
        tract_free = np.ones((len(f0_arr), 20), dtype=np.float32)
        if tract_lk_50 is not None:
            lk17 = np.clip(np.asarray(tract_lk_50, dtype=np.float32), 0.0, 1.0)
            tract_free[:, :17] = np.float32(1.0) - lk17
            lk_max = lk17.max(axis=1)
            root_locked = (np.asarray(pin_m33[:, 17:19], dtype=np.float32) > 0.05) & (lk_max[:, None] > 1e-3)
            tract_free[:, 17:19] = np.where(root_locked, np.float32(1.0) - lk_max[:, None], np.float32(1.0))
        # Preserve explicit larynx_height_frames pin on LH (dim 19)
        tract_free[:, 19] = np.where(np.asarray(pin_m33[:, 19], dtype=np.float32) <= 0.05, np.float32(1.0), np.float32(0.0))
        w_tr20 = w_tr[:, None] * tract_free
        out[:, :20] = (np.float32(1.0) - w_tr20) * out_base[:, :20] + w_tr20 * out_modal[:, :20]
    return out


def _adapt_legacy_kf26_to_m33_predict(cond: np.ndarray, base_26: np.ndarray, alpha: float) -> np.ndarray:
    """Adapt legacy `(T, 111/121)` + `(T, 26)` keyframe prediction call cleanly onto `IPA2Tract-M33` (104/108) -> `(T, 26)`."""
    from chunked_synthesis import predict_ipa2tract_m33_chunked
    from m33_onnx_runtime import denormalize_m33, m27_dpa_to_m33_phys, m33_phys_to_m27_dpa, normalize_m33
    from m33_qta_baseline import compute_m33_qta_baseline_50hz
    from onnx_inference import active_ipa2tract_cond_dim
    from kf_ipa_synth.m27_contract import denormalize_m27, normalize_m27

    T = base_26.shape[0]
    f0_norm_m27 = cond[:, 78] if cond.shape[1] > 78 else np.zeros(T, dtype=np.float32)
    m27_base_norm = np.insert(base_26, 17, f0_norm_m27, axis=1)
    m27_base_dpa = denormalize_m27(m27_base_norm)
    m33_base_phys, f0_hz, voiced = m27_dpa_to_m33_phys(m27_base_dpa)
    x_base_33 = normalize_m33(m33_base_phys)
    pin_m = np.zeros((T, 33), dtype=np.float32)
    if cond.shape[1] >= 78:
        w26 = np.clip(cond[:, 52:78], 0.0, 1.0)
        pin_m[:, :17] = w26[:, :17]
        pin_m[:, 20] = w26[:, 17]
        pin_m[:, 21:26] = w26[:, 18:23]
        pin_m[:, 26] = w26[:, 24]
        pin_m[:, 32] = w26[:, 25]
    pf32 = np.zeros((T, 32), dtype=np.float32)
    if cond.shape[1] == 121:
        pf32 = cond[:, 88:120].astype(np.float32)
    elif cond.shape[1] == 111:
        pf32[:, :22] = cond[:, 88:110].astype(np.float32)
    pos4 = np.zeros((T, 4), dtype=np.float32)
    pos4[:, 0] = np.linspace(0.0, 1.0, T, dtype=np.float32) if T > 1 else 0.5
    f0_n = np.where(voiced > 0.5, np.clip(np.log2(np.maximum(20.0, f0_hz) / 150.0) / 2.0, -2.0, 2.0), 0.0).astype(np.float32)
    f0v = np.stack([f0_n, voiced.astype(np.float32)], axis=-1)
    if active_ipa2tract_cond_dim() == 108:
        phase4 = cond[:, 84:88].astype(np.float32).copy() if cond.shape[1] >= 88 else np.zeros((T, 4), dtype=np.float32)
        if not np.any(phase4[:, 3] > 0.5):
            phase4[:, 3] = voiced.astype(np.float32)
        x_qta = compute_m33_qta_baseline_50hz(x_base_33, is_closure_50hz=(phase4[:, 0] > 0.5))
        x_base_33 = (1.0 - pin_m) * x_qta + pin_m * x_base_33
        cond_m33 = np.concatenate([pf32, pos4, phase4, f0v, x_base_33, pin_m], axis=-1).astype(np.float32)
    else:
        cond_m33 = np.concatenate([pf32, pos4, f0v, x_base_33, pin_m], axis=-1).astype(np.float32)
    out_33_norm = _predict_ipa2tract_m33_modal_guarded(
        predict_ipa2tract_m33_chunked,
        cond_m33,
        x_base_33,
        pin_m,
        f0_hz,
        voiced,
    )
    blended_33 = (1.0 - alpha) * x_base_33 + alpha * out_33_norm
    m27_out_dpa = m33_phys_to_m27_dpa(denormalize_m33(blended_33), f0_hz)
    m27_out_norm = normalize_m27(m27_out_dpa)
    return np.delete(m27_out_norm, 17, axis=1).astype(np.float32)


def _contains_bool(val: Any) -> bool:
    if isinstance(val, (bool, np.bool_)):
        return True
    if isinstance(val, np.ndarray):
        return val.dtype == np.bool_
    if isinstance(val, (list, tuple)):
        return any(_contains_bool(item) for item in val)
    return False


def predict(payload: Dict[str, Any]) -> Dict[str, Any]:
    from model_registry_runtime import LOCAL_MODEL_MANAGER
    from onnx_inference import active_ipa2tract_cond_dim, predict_ipa2tract, predict_tract_area_cm2

    cond_raw = payload.get("cond_111")
    base_raw = payload.get("x_base_26")
    if _contains_bool(cond_raw) or _contains_bool(base_raw):
        raise ValueError("关键帧输入不能包含布尔值")
    cond = np.array(cond_raw, dtype=np.float32)
    base = np.array(base_raw, dtype=np.float32)
    alpha_raw = payload.get("alpha", 1.0)
    err = validate_scalar_range("alpha", alpha_raw, 0.0, 1.0, "ratio")
    if err:
        raise AnnotationControlError(err)
    alpha = float(alpha_raw)
    if (base.ndim != 2 or not 1 <= len(base) <= 3000 or base.shape[1] != 26
            or cond.ndim != 2 or cond.shape[0] != len(base) or cond.shape[1] not in (111, 121)
            or not np.isfinite(base).all() or not np.isfinite(cond).all()):
        raise ValueError("关键帧输入须包含 1–3000 个同长度的 111/121 维条件帧及 26 维基线帧")
    groups = {"lips": (4, 5), "jaw": (2, 3), "tongue_tip": (10, 11),
              "tongue_blade": (12, 13), "tongue_body": (8, 9), "velum": (6, 7)}
    raw_mask = payload.get("organ_mask")
    if raw_mask is not None and not isinstance(raw_mask, dict):
        raise ValueError("organ_mask 须为字典")
    mask = raw_mask if raw_mask is not None else {}
    for group, value in mask.items():
        if group not in groups and group != "tongue_root" or value not in ("free_0.0", "auto_coartic", "strong_1.0"):
            raise ValueError("未知的器官约束")
        if group == "tongue_root" and value != "auto_coartic":
            raise ValueError("JD2 的舌根由声道几何求解，不能单独指定舌根约束")
        if value != "auto_coartic":
            for i in groups.get(group, ()):
                cond[:, 52 + i] = float(value == "strong_1.0")
                cond[:, 26 + i] = base[:, i] * cond[:, 52 + i]
    with _INFER_LOCK:
        if active_ipa2tract_cond_dim() in (104, 108):
            out = _adapt_legacy_kf26_to_m33_predict(cond, base, alpha)
        else:
            out = predict_ipa2tract(cond, base, alpha=alpha)
        areas = predict_tract_area_cm2(out[..., :17]) if LOCAL_MODEL_MANAGER.is_enabled("Tract2Area-Proxy") else np.zeros((len(out), 6), dtype=np.float32)
    return {"ok": True, "status": "neural_ipa2tract", "x_hat_26": out.tolist(),
            "tube_area_proxy_6": areas.tolist()}


def _apply_locks(predicted: np.ndarray, raw: np.ndarray, weights: np.ndarray) -> np.ndarray:
    """Keep authored controls at their centers and match the model at edit edges."""
    return predicted + weights * (raw - predicted)


def _feather_boolean_locks(mask: np.ndarray, ramp_frames: int = 3) -> np.ndarray:
    """Convert a 1-D boolean lock mask into smooth [0, 1] weights with cosine ramps at edges."""
    weights = mask.astype(np.float64)
    n = len(mask)
    if n < 2 or ramp_frames <= 0 or not np.any(mask) or np.all(mask):
        return weights
    edges = np.flatnonzero(np.diff(np.r_[False, mask, False]))
    for a, b in edges.reshape(-1, 2):
        run_len = int(b - a)
        if run_len <= 0:
            continue
        left_ramp = min(ramp_frames, run_len // 2) if a > 0 else 0
        right_ramp = min(ramp_frames, run_len - left_ramp) if b < n else 0
        if left_ramp > 0:
            u = (np.arange(left_ramp, dtype=np.float64) + 1.0) / (left_ramp + 1.0)
            weights[a:a + left_ramp] = 0.5 * (1.0 - np.cos(np.pi * u))
        if right_ramp > 0:
            u = (np.arange(right_ramp, 0, -1, dtype=np.float64)) / (right_ramp + 1.0)
            weights[b - right_ramp:b] = 0.5 * (1.0 - np.cos(np.pi * u))
    return weights


from bell_overlay import apply_keyframe_bell_overlays_tract19, raised_cosine_bell


def apply_annotation_trajectory(payload: Dict[str, Any]) -> Tuple[Dict[str, Any], np.ndarray, Dict[str, Any]]:
    """Build the full M27 trajectory matching IPA2Tract-Lite reference inference and user locks."""
    started = time.perf_counter()
    raw_hz = payload.get("step_hz")
    if type(raw_hz) is not int or raw_hz != 200:
        raise AnnotationControlError(out_of_range_error("step_hz", raw_hz, 200, 200, "Hz", "协同构音需要 200 Hz 控制轨"))
    hz = raw_hz

    tract_in = payload.get("tract_frames")
    if not isinstance(tract_in, list) or len(tract_in) < 1:
        raise AnnotationControlError(out_of_range_error(
            "tract_frames.length", 0 if isinstance(tract_in, list) else -1, 1, 12000, "frames",
            "协同构音控制轨为空（0 帧），请先编译有效文本或选择非空音段后重试",
        ))
    if len(tract_in) > 12000:
        dur_s = len(tract_in) / float(hz)
        raise AnnotationControlError(out_of_range_error(
            "tract_frames.length", len(tract_in), 1, 12000, "frames",
            f"单次协同构音请求超出 60 秒单窗上限（当前 {len(tract_in)} 帧 @ {hz} Hz，约 {dur_s:.1f} 秒；上限 12000 帧）。请缩短片段、在时间轴框选 60 秒以内范围，或由工作台自动分段合成。",
        ))
    size = len(tract_in)

    tract_arr, err = validate_tract19_frames(
        tract_in, TRACT19_JD2_NAMES, TRACT19_JD2_MIN, TRACT19_JD2_MAX, field="tract_frames", expected_len=size,
    )
    if err:
        raise AnnotationControlError(err)

    f0_arr, err = validate_positive_series("f0_hz", payload.get("f0_hz"), size, "Hz")
    if err:
        raise AnnotationControlError(err)
    pr_arr, err = validate_scalar_series("pressure_pa", payload.get("pressure_pa"), size, 0.0, 1600.0, "Pa")
    if err:
        raise AnnotationControlError(err)
    glot_arr, err = validate_glottis_frames(payload.get("glottis_frames"), size, field="glottis_frames")
    if err:
        raise AnnotationControlError(err)
    assert tract_arr is not None and f0_arr is not None and pr_arr is not None and glot_arr is not None

    raw_flutter = payload.get("flutter")
    if raw_flutter is not None:
        err = validate_scalar_range("flutter", raw_flutter, 0.0, 100.0, "%")
        if err:
            raise AnnotationControlError(err)
    req_flutter = float(raw_flutter) if raw_flutter is not None else 0.0

    raw_shimmer = payload.get("shimmer")
    if raw_shimmer is not None:
        err = validate_scalar_range("shimmer", raw_shimmer, 0.0, 100.0, "%")
        if err:
            raise AnnotationControlError(err)
    req_shimmer = float(raw_shimmer) if raw_shimmer is not None else 0.0

    if glot_arr.shape[1] == 7:
        glot_arr = np.column_stack((glot_arr, np.full(size, req_shimmer, dtype=np.float64)))

    manual_root_raw = payload.get("manual_root_frames")
    if manual_root_raw is not None:
        if not isinstance(manual_root_raw, list) or len(manual_root_raw) != size or any(type(v) is not bool for v in manual_root_raw):
            raise AnnotationControlError(validation_error("manual_root_frames", "舌根模式控制帧须为等长布尔值列表"))
        manual_root_200 = np.asarray(manual_root_raw, dtype=bool)
    else:
        manual_root_200 = np.zeros(size, dtype=bool)

    lh_raw = payload.get("larynx_height_frames")
    if lh_raw is not None:
        lh_arr_200, err = validate_scalar_series("larynx_height_frames", lh_raw, size, -1.0, 1.0, "cm")
        if err:
            raise AnnotationControlError(err)
        assert lh_arr_200 is not None
        lh_frames_200 = lh_arr_200.astype(np.float32)
    else:
        lh_frames_200 = np.zeros(size, dtype=np.float32)

    timbre_anchor, ta_err = validate_timbre_anchor(payload.get("timbre_anchor"))
    if ta_err:
        raise AnnotationControlError(ta_err)

    indices = list(range(14)) + [16, 17, 18]
    raw = np.column_stack((tract_arr[:, indices], f0_arr, pr_arr * 10.0, glot_arr)).astype(np.float32)

    from model_registry_runtime import LOCAL_MODEL_MANAGER
    from onnx_inference import (
        active_ipa2tract_cond_dim,
        apply_soft_onset_200hz as _apply_soft_onset_200hz,
        apply_unreleased_zero_pressure_200hz as _apply_unreleased_zero_pressure_200hz,
        enforce_release_modes_50hz as _enforce_release_modes_50hz,
        ensure_pure_numpy_imports,
        is_unreleased_coda_glottal_stop as _is_unreleased_coda_glottal_stop,
        predict_ipa2tract,
        predict_tract_area_cm2,
    )

    ensure_pure_numpy_imports()
    ipa_cond_dim = active_ipa2tract_cond_dim()
    ipa_phon_dim = 32 if ipa_cond_dim in (104, 108, 121) else 22
    bank = default_pose_bank()
    from kf_ipa_synth.baseline import (
        build_condition_from_segments,
        compute_async_baseline_50hz,
        kf26_and_f0_to_m27,
    )
    from kf_ipa_synth.m27_contract import denormalize_m27, normalize_m27
    from kf_ipa_synth.phonetics import (
        SegmentEvent,
        canonicalize_affricate_ipa,
        canonicalize_ipa_lookup,
        ipa_to_phon_features_32_checked,
        ipa_to_phon_features_checked,
        validate_ipa_diacritics,
    )
    from kf_ipa_synth.schema import KeyframeSpec
    from kf_ipa_synth.tract_backend import qta_filter_m27_50_to_200
    feat_checked_fn = ipa_to_phon_features_32_checked if ipa_phon_dim == 32 else ipa_to_phon_features_checked

    normalized = normalize_m27(raw)
    segments: List[SegmentEvent] = []
    targets: Dict[int, np.ndarray] = {}
    masks: Dict[int, np.ndarray] = {}
    roles: List[str] = []
    allow_onset_nasal_flags: List[bool] = []
    locks = np.zeros((size, 27), dtype=np.float64)
    silence_mask_200 = np.zeros(size, dtype=bool)
    nasal_mask_200 = np.zeros(size, dtype=bool)
    previous_sample = 0
    samples_per_frame = 48000 // hz
    sample_count = payload.get("sample_count", size * samples_per_frame)
    if type(sample_count) is not int or not (size - 1) * samples_per_frame < sample_count <= size * samples_per_frame:
        raise AnnotationControlError(
            out_of_range_error("sample_count", sample_count, (size - 1) * samples_per_frame + 1, size * samples_per_frame, "samples")
        )
    references, missing_references = prepare_reference_trajectories(
        payload.get("reference_spans"), sample_count, samples_per_frame, size,
    )
    reference_covered_200 = np.zeros(size, dtype=bool)
    for ref in references:
        reference_covered_200[ref.frames] |= ref.weights > 0
    spans = payload["articulation_spans"]
    protected_weights = np.zeros(size)
    protected_ipa = set()
    pose_source = payload.get("pose_source")
    use_custom_pose = pose_source in ("custom", "stored")
    has_pose_targets = any(isinstance(span, dict) and "pose_target_19" in span for span in spans)
    reference_inpaint = bool(payload.get("reference_inpaint"))
    inpaint_spans_raw = payload.get("inpaint_spans") if reference_inpaint else None
    keep_ref_200 = np.ones(size, dtype=np.float64) if reference_inpaint else None
    if reference_inpaint and isinstance(inpaint_spans_raw, list) and keep_ref_200 is not None:
        buf_frames = 10  # 50 ms coarticulatory buffer at 200 Hz on each side of edited phones
        for raw_pair in inpaint_spans_raw:
            if not isinstance(raw_pair, (list, tuple)) or len(raw_pair) != 2:
                continue
            ia, ib = raw_pair[0], raw_pair[1]
            if type(ia) is not int or type(ib) is not int:
                continue
            ia = max(0, min(size, ia))
            ib = max(ia, min(size, ib))
            if ib <= ia:
                continue
            keep_ref_200[ia:ib] = 0.0
            left_start = max(0, ia - buf_frames)
            if left_start < ia:
                span_l = ia - left_start
                # 1.0 at outer edge -> 0.0 at edited boundary ia
                u_l = np.arange(span_l, 0, -1, dtype=np.float64) / float(span_l + 1)
                ramp_l = 0.5 * (1.0 - np.cos(np.pi * u_l))
                keep_ref_200[left_start:ia] = np.minimum(keep_ref_200[left_start:ia], ramp_l)
            right_end = min(size, ib + buf_frames)
            if ib < right_end:
                span_r = right_end - ib
                # 0.0 at edited boundary ib -> 1.0 at outer edge
                u_r = np.arange(1, span_r + 1, dtype=np.float64) / float(span_r + 1)
                ramp_r = 0.5 * (1.0 - np.cos(np.pi * u_r))
                keep_ref_200[ib:right_end] = np.minimum(keep_ref_200[ib:right_end], ramp_r)
        if np.all(keep_ref_200 >= 1.0 - 1e-6):
            reference_inpaint = False
            keep_ref_200 = None
    articulation_targets: List[ArticulatorTarget] = []
    lateral_frames = np.zeros(size, dtype=bool)
    visual_allow_spans: List[bool] = []
    custom_span_200 = np.zeros(size, dtype=bool)
    secondary_runs: List[Dict[str, Any]] = []
    short_phase_targets = {}
    recorded_phases = {}
    bell_overlays: List[Tuple[int, int, float, Dict[str, Dict[int, float]], int]] = []
    trill_spans: List[Tuple[float, float, str]] = []

    def _span_is_silent(idx_s: int) -> bool:
        if idx_s < 0 or idx_s >= len(spans):
            return True
        sp_s = spans[idx_s]
        return sp_s.get("phase") == "silence" or str(sp_s.get("ipa", "")) == "sil"

    def _span_is_nasal(idx_s: int) -> bool:
        if idx_s < 0 or idx_s >= len(spans) or _span_is_silent(idx_s):
            return False
        sym_s = str(spans[idx_s].get("ipa", ""))
        if "\u0303" in unicodedata.normalize("NFD", sym_s):
            return True
        feat_s, ok_s = feat_checked_fn(sym_s)
        return bool(ok_s and feat_s[2] >= 0.5 and feat_s[13] >= 0.5)

    def _is_oral_stop_requiring_velic_seal(
        sym_s: str,
        role_s: str,
        feat_s: np.ndarray,
        ok_s: bool,
        span_lang_s: str,
        req_lang_s: str,
        prev_sil_or_start: bool,
    ) -> bool:
        if role_s == "silence" or sym_s == "sil" or role_s == "nasal_release":
            return False
        s_nfd = unicodedata.normalize("NFD", sym_s)
        if "\u0303" in s_nfd or ("ⁿ" in sym_s and role_s != "closure"):
            return False
        if ok_s and float(feat_s[13]) >= 0.5:
            return False
        is_stop_or_affricate = (
            role_s in ("closure", "release", "aspiration")
            or (ok_s and (float(feat_s[10]) >= 0.5 or float(feat_s[12]) >= 0.5))
        )
        # Seal ALL non-nasal oral stops/affricates (including Japanese `[ɡ]`, which was previously
        # exempted and allowed Conformer nasal leakage from broad JSUT/JVS labels; explicit `[ŋ]`
        # still skips via `feat_s[13] >= 0.5`).
        return bool(is_stop_or_affricate)

    req_lang = str(payload.get("lang") or "").strip().lower()
    oral_stop_velic_200 = np.zeros(size, dtype=bool)
    bell_vo_override_200 = np.zeros(size, dtype=bool)

    def predict_area(tract):
        if not LOCAL_MODEL_MANAGER.is_enabled("Tract2Area-Proxy"):
            arr_t = np.asarray(tract, dtype=np.float32)
            return np.full(arr_t.shape[:-1] + (6,), 0.5, dtype=np.float32)
        with _INFER_LOCK:
            return predict_tract_area_cm2(tract)

    for span_idx, span in enumerate(spans):
        a, b = span["start_frame"], span["end_frame"]
        if type(a) is not int or type(b) is not int or not 0 <= a <= b <= size:
            raise ValueError("音素帧区间须有序且不能重叠")
        start = span.get("start_sample", a * samples_per_frame)
        end = span.get("end_sample", min(b * samples_per_frame, sample_count))
        if type(start) is not int or type(end) is not int or not previous_sample <= start < end <= sample_count:
            raise ValueError("音素采样区间须有序且不能重叠")
        previous_sample = end
        symbol = str(span["ipa"])
        canon_symbol = symbol if symbol == "sil" else canonicalize_affricate_ipa(symbol)
        role = span.get("phase", "normal")
        if role not in ("normal", "silence", "closure", "release", "aspiration", "nasal_release", "lateral_release"):
            raise ValueError("无法识别音素相位")
        voice_locked = bool(span.get("phonation_locked"))
        pressure_locked = bool(span.get("pressure_locked"))
        pose_locked = bool(span.get("locked"))
        silent = role == "silence" or symbol == "sil"
        pose_protected = span.get("pose_protected") is True and not silent
        if pose_protected and a < b:
            bounds = span.get("protected_phone", {"start_smp": start, "end_smp": end})
            if not isinstance(bounds, dict):
                raise ValueError("保护构型需要完整音段的采样区间")
            phone_start, phone_end = bounds.get("start_smp"), bounds.get("end_smp")
            release = bounds.get("release_smp")
            if (type(phone_start) is not int or type(phone_end) is not int
                    or not phone_start <= start < end <= phone_end
                    or phone_end - phone_start > 60 * 48000
                    or (release is not None and (type(release) is not int or not phone_start < release < phone_end))):
                raise ValueError("保护构型的音段或释放位置无效")
            weights = protection_weights(phone_start, phone_end, slice(a, b), samples_per_frame, release)
            if np.any(weights):
                protected_weights[a:b] = weights
                protected_ipa.add(symbol)

        tgt_raw = span.get("target_params")
        dlt_raw = span.get("pose_delta") if span.get("pose_delta") is not None else span.get("pose_deltas")
        has_bell_edit = (tgt_raw is not None) or (dlt_raw is not None)
        if has_bell_edit:
            u_raw = span.get("target_u", 0.5)
            err = validate_scalar_range(f"articulation_spans[{span_idx}].target_u", u_raw, 0.0, 1.0, "ratio")
            if err:
                raise AnnotationControlError(err)
            parsed_edit, err = validate_pose_target_or_delta(
                tgt_raw, dlt_raw, field_prefix=f"articulation_spans[{span_idx}]",
            )
            if err:
                raise AnnotationControlError(err)
            assert parsed_edit is not None
            if a < b:
                bell_overlays.append((a, b, float(u_raw), parsed_edit, span_idx))
                if 7 in parsed_edit["m27_target"] or 7 in parsed_edit["m27_delta"]:
                    bell_vo_override_200[a:b] = True

        active_diacs = set() if silent else _active_articulatory_diacritics(canon_symbol)
        features, matched = feat_checked_fn(canon_symbol) if not silent else (np.zeros(ipa_phon_dim, dtype=np.float32), False)
        default_voiced = (bool(features[17] >= 0.5) if (matched and ipa_phon_dim >= 18) else True)
        is_stop_or_aff = bool(matched and ipa_phon_dim >= 3 and float(features[2]) >= 0.5)
        seg = SegmentEvent(
            start / 48000.0,
            end / 48000.0,
            "sil" if silent else canon_symbol,
            is_sil=silent,
            is_closure=role in ("closure", "nasal_release", "lateral_release"),
            is_release=role in ("release", "aspiration", "nasal_release", "lateral_release"),
            is_aspiration=(role == "aspiration") or (role == "release" and is_stop_or_aff and ("ʰ" in canon_symbol or "ʱ" in canon_symbol)),
            is_voiced=not silent and bool(span.get("voiced", default_voiced)),
            phonation_pinned=voice_locked,
        )
        raw_trill_src = span.get("trill") or canon_symbol
        trill_place = None if (silent or seg.is_aspiration or role == "closure") else resolve_trill_place(raw_trill_src)
        if trill_place is not None and end > start:
            trill_spans.append((seg.start_sec, seg.end_sec, str(raw_trill_src)))

        mid = min(size - 1, (start + end) // (2 * samples_per_frame))
        kf_role = "silence" if silent else role
        kf_phonation = "silence" if silent else ("auto" if not voice_locked else "modal")
        spec = KeyframeSpec(
            ipa="sil" if silent else canon_symbol,
            duration_ms=max(20.0, (end - start) / 48.0),
            f0_hz=max(1e-3, float(raw[mid, 17])),
            phonation=kf_phonation,
            role=kf_role,
        )
        resolved = bank.resolve_keyframe(spec)
        kf26_target = resolved["kf26_norm"].copy()
        w26_mask = resolved["w_mask_26"].copy()

        # Explicit local edits take precedence over the selected set and preserve their original blend.
        authored_mid = np.delete(normalized[mid], 17)
        is_ref_anchor = reference_inpaint and bool(span.get("reference_anchor"))
        if is_ref_anchor:
            kf26_target[:] = authored_mid
            w26_mask[:] = 1.0
        elif pose_locked and not has_bell_edit:
            kf26_target[:17] = authored_mid[:17]
            w26_mask[:17] = 1.0
        span_uses_custom = use_custom_pose and ("pose_target_19" in span or not has_pose_targets)
        if span_uses_custom and a < b:
            custom_span_200[a:b] = True
        visual_allow_spans.append(
            (not silent)
            and (not span_uses_custom)
            and (not pose_locked)
            and (not pose_protected)
            and (not is_ref_anchor)
        )
        prev_lateral_hold = (
            span_idx > 0
            and canonicalize_affricate_ipa(str(spans[span_idx - 1].get("ipa", ""))) == canon_symbol
            and spans[span_idx - 1].get("lateral_ending") == "hold"
        )
        # In M33 neural model-default mode, keep IPA2Tract-Lite's in-manifold lateral trajectory
        # intact instead of overwriting TTY/TS3 with out-of-manifold VTL 2.4 static JD2 frames.
        m33_neural_model_mode = (
            ipa_cond_dim in (104, 108)
            and payload.get("synth_mode", "physical") == "neural"
            and not span_uses_custom
        )
        pin_lateral_raw = (
            role == "normal" and matched and features[14] >= 0.5 and features[15] >= 0.5
            and not pose_locked and not has_bell_edit
            and not m33_neural_model_mode
            and (
                span.get("lateral_ending") == "hold"
                or (span.get("lateral_ending") == "release" and prev_lateral_hold)
            )
        )
        if pin_lateral_raw:
            lateral_frames[a:b] = True
        sec_dims = _secondary_diacritic_dims(active_diacs, features) if matched else ()
        prev_silent = _span_is_silent(span_idx - 1)
        next_silent = _span_is_silent(span_idx + 1)
        same_prev = (span_idx > 0) and (canonicalize_affricate_ipa(str(spans[span_idx - 1].get("ipa", ""))) == canon_symbol)
        same_next = (span_idx + 1 < len(spans)) and (canonicalize_affricate_ipa(str(spans[span_idx + 1].get("ipa", ""))) == canon_symbol)
        prev_non_same_idx = span_idx - 1
        while prev_non_same_idx >= 0 and canonicalize_affricate_ipa(str(spans[prev_non_same_idx].get("ipa", ""))) == canon_symbol:
            prev_non_same_idx -= 1
        prev_sil_or_start = prev_non_same_idx < 0 or _span_is_silent(prev_non_same_idx)
        span_lang = str(span.get("lang") or "")
        if (
            not silent
            and not pose_locked
            and not is_ref_anchor
            and a < b
            and _is_oral_stop_requiring_velic_seal(canon_symbol, role, features, matched, span_lang, req_lang, prev_sil_or_start)
        ):
            oral_stop_velic_200[a:b] = True
        if not silent and a < b and (
            "\u0303" in unicodedata.normalize("NFD", canon_symbol)
            or ("ⁿ" in canon_symbol and "\u031a" not in unicodedata.normalize("NFD", canon_symbol) and role != "closure")
            or (matched and float(features[13]) >= 0.5)
        ):
            nasal_mask_200[a:b] = True
        allow_onset_nasal = (
            bool(span.get("syllable_onset"))
            and role == "normal"
            and (not silent)
            and (not pose_locked)
            and (not is_ref_anchor)
            and (not has_bell_edit)
            and matched
            and float(features[2]) >= 0.5
            and float(features[13]) >= 0.5
        )

        if span_uses_custom and not silent and not pose_locked and not has_bell_edit and not is_ref_anchor:
            selected = None
            if "pose_target_19" in span:
                target_arr, err = validate_tract19_frames(
                    [span["pose_target_19"]], TRACT19_JD2_NAMES, TRACT19_JD2_MIN, TRACT19_JD2_MAX,
                    field=f"articulation_spans[{span_idx}].pose_target_19", expected_len=1,
                )
                if err:
                    raise AnnotationControlError(err)
                assert target_arr is not None
                selected = normalize_tract(target_arr[0, indices])
                # Legacy stored poses do not carry an explicit source selection.
                if pose_source == "stored":
                    matches_legacy = any(
                        np.allclose(selected, bank.raw_lookup_kf26(symbol, closed)[:17], atol=2e-5)
                        for closed in (False, True)
                    )
                    matches_m33 = False
                    if not matches_legacy and ipa_cond_dim in (104, 108):
                        for closed in (False, True):
                            m33_def = _lookup_m33_default_tract19(symbol, closed)
                            if m33_def is not None and np.allclose(selected, normalize_tract(m33_def[indices]), atol=2e-5):
                                matches_m33 = True
                                break
                    if matches_legacy or matches_m33:
                        selected = None
            elif not has_pose_targets:
                selected = authored_mid[:17]

            if selected is not None and role in ("normal", "closure", "release", "aspiration"):
                if matched and active_diacs:
                    selected = _guard_diacritic_rounding_norm(selected, active_diacs, features, role)
                zone = constriction_zone(features) if matched else None
                is_fricative = matched and features[11] >= 0.5
                is_affricate = matched and features[12] >= 0.5
                is_nasal_consonant = matched and features[2] >= 0.5 and features[13] >= 0.5
                is_lateral_consonant = matched and features[14] >= 0.5 and features[15] >= 0.5
                is_primary_labial = matched and (features[3] >= 0.8 or features[4] >= 0.5)
                primary = w26_mask[:17] >= 0.65
                # Stop and affricate static poses provide a place of articulation. Their
                # recorded closure/release targets supply the change in constriction.
                phase_target = selected.copy()
                if is_nasal_consonant and role == "normal" and not active_diacs:
                    # Static nasal presets often carry over-tight oral closures (e.g. n TTY > t/d, m LD = -0.55)
                    # that trigger plosive/flap bursts in Tract2Vox-Lite and VTL. Blend gently with the
                    # model's in-distribution nasal pose while keeping the velic port generously open.
                    native_nasal = kf26_target[:17].copy()
                    phase_target = 0.25 * selected + 0.75 * native_nasal
                    phase_target[7] = max(float(selected[7]), float(native_nasal[7]))
                    phase_target[6] = 0.5 * float(selected[6]) + 0.5 * float(native_nasal[6])
                elif is_lateral_consonant and role == "normal" and not active_diacs and not pin_lateral_raw:
                    # Keep onset laterals smooth and coarticulated instead of slamming TTY to extreme peaks
                    # that sound like an alveolar tap/flap [ɾ] in connected speech.
                    native_lat = kf26_target[:17].copy()
                    phase_target = 0.30 * selected + 0.70 * native_lat
                if role in ("closure", "release", "aspiration"):
                    key = (canon_symbol, zone)
                    if key not in recorded_phases:
                        recorded_phases[key] = recorded_stop_poses(canon_symbol, zone, predict_area)
                    pair = recorded_phases[key]
                    native_target = pair[0 if role == "closure" else 1] if pair else kf26_target[:17]
                    phase_target = 0.35 * selected + 0.65 * native_target
                    # Preserve secondary diacritic organs (e.g. LP & non-labial LD on tʷ/kʷ, LP on pʷ)
                    # instead of averaging them down against plain unrounded stop recordings!
                    for d_sec in sec_dims:
                        phase_target[d_sec] = selected[d_sec]
                    if role in ("release", "aspiration") and is_primary_labial and "ʷ" in active_diacs:
                        # Labialized bilabial stop release (pʷ:r): keep lips open while protruding LP
                        ld_open_norm = float(normalize_tract(
                            np.where(np.arange(17) == 5, 0.24, M27_MIN_PA[:17])
                        )[5])
                        phase_target[5] = max(float(native_target[5]), ld_open_norm)
                    if role == "closure" and zone is not None:
                        candidates = np.stack((phase_target, selected, native_target, kf26_target[:17]))
                        # Ensure candidate closure evaluation respects secondary diacritic targets too
                        for d_sec in sec_dims:
                            candidates[:, d_sec] = selected[d_sec]
                        areas = predict_area(np.where(primary, candidates, kf26_target[:17]))[:, zone]
                        if areas[0] > max(0.04, float(areas.min()) + 0.018):
                            # Restore the narrower primary gesture, leaving other organs coarticulated.
                            phase_target = candidates[int(np.argmin(areas))].copy()
                kf26_target[:17] = np.where(primary, phase_target, kf26_target[:17])
                weights = np.where(primary, np.maximum(0.85, w26_mask[:17]), 0.0)
                w26_mask[:17] = np.maximum(w26_mask[:17], weights)
                if a < b and primary.any() and not np.any(reference_covered_200[a:b]):
                    narrow_zone = zone if role == "closure" or (
                        role == "normal" and is_fricative
                    ) or (role == "release" and is_affricate) else None
                    target_weights = weights.copy()
                    if is_nasal_consonant and role == "normal" and not active_diacs:
                        # Let IPA2Tract-Lite drive smooth nasal oral transitions; pin VO cleanly without harsh release cliffs.
                        oral_mask = (np.arange(17) != 6) & (np.arange(17) != 7)
                        target_weights = np.where(oral_mask, target_weights * 0.35, target_weights)
                    elif is_lateral_consonant and role == "normal" and not active_diacs and not pin_lateral_raw:
                        # Keep onset lateral tongue-tip motion smooth so connected-speech [l] never snaps like a flap.
                        tip_mask = (np.arange(17) == 10) | (np.arange(17) == 11) | (np.arange(17) == 12) | (np.arange(17) == 13)
                        target_weights = np.where(tip_mask, target_weights * 0.30, target_weights)
                    elif (
                        not is_nasal_consonant
                        and "\u0303" not in active_diacs
                        and (_span_is_nasal(span_idx - 1) or _span_is_nasal(span_idx + 1))
                    ):
                        # Preserve anticipatory/carryover velic coarticulation on segments adjacent to nasals
                        # so the velum never slams shut before oral release (which creates an epenthetic stop).
                        target_weights[6] = 0.0
                        target_weights[7] = 0.0
                    # Split continuous secondary-diacritic gestures across multi-phase stops (closure->release)
                    # so rounding/palatalization NEVER drops to 0 at the closure->release boundary!
                    if sec_dims and role in ("closure", "release", "aspiration") and (same_prev or same_next):
                        prim_weights = target_weights.copy()
                        sec_weights = np.zeros(17, dtype=np.float64)
                        for d_sec in sec_dims:
                            sec_weights[d_sec] = max(0.92, float(target_weights[d_sec]))
                            prim_weights[d_sec] = 0.0
                        if prim_weights.any():
                            articulation_targets.append(ArticulatorTarget(
                                a, b, phase_target.copy(), prim_weights, narrow_zone,
                                hold_left=prev_silent,
                                hold_right=next_silent,
                                ramp_left=1 if same_prev else 4,
                                ramp_right=1 if same_next else 4,
                                trapezoid=True,
                            ))
                        if secondary_runs and secondary_runs[-1]["symbol"] == canon_symbol and secondary_runs[-1]["end"] == a:
                            secondary_runs[-1]["end"] = b
                            secondary_runs[-1]["hold_right"] = next_silent
                        else:
                            secondary_runs.append({
                                "symbol": canon_symbol,
                                "start": a,
                                "end": b,
                                "pose": phase_target.copy(),
                                "weights": sec_weights,
                                "hold_left": prev_silent,
                                "hold_right": next_silent,
                            })
                    elif target_weights.any():
                        articulation_targets.append(ArticulatorTarget(
                            a, b, phase_target.copy(), target_weights, narrow_zone,
                            hold_left=prev_silent if active_diacs else False,
                            hold_right=next_silent if active_diacs else False,
                        ))
        elif (
            not span_uses_custom and not silent and not pose_locked and not has_bell_edit and not is_ref_anchor
            and ipa_cond_dim not in (104, 108)
            and matched and active_diacs and role in ("normal", "closure", "release", "aspiration")
            and symbol not in bank.poses and symbol != "ɹ̠ʷ"
            and bool(active_diacs & _EXPLICIT_26D_ANCHOR_DIACS)
            and a < b and not np.any(reference_covered_200[a:b])
        ):
            # Legacy 26D Web model-mode spans with explicit non-canonical secondary diacritics (e.g. a̹, i̹, tʷ):
            # anchor only OOV secondary-articulator organs so Japanese/English narrow phones stay smooth in-manifold.
            primary = w26_mask[:17] >= 0.65
            if primary.any():
                weights = np.where(primary, np.maximum(0.85, w26_mask[:17]), 0.0)
                if sec_dims and role in ("closure", "release", "aspiration") and (same_prev or same_next):
                    sec_weights = np.zeros(17, dtype=np.float64)
                    for d_sec in sec_dims:
                        sec_weights[d_sec] = max(0.92, float(weights[d_sec]))
                    if secondary_runs and secondary_runs[-1]["symbol"] == canon_symbol and secondary_runs[-1]["end"] == a:
                        secondary_runs[-1]["end"] = b
                        secondary_runs[-1]["hold_right"] = next_silent
                    else:
                        secondary_runs.append({
                            "symbol": canon_symbol,
                            "start": a,
                            "end": b,
                            "pose": kf26_target[:17].copy(),
                            "weights": sec_weights,
                            "hold_left": prev_silent,
                            "hold_right": next_silent,
                        })
                else:
                    articulation_targets.append(ArticulatorTarget(
                        a, b, kf26_target[:17].copy(), weights, None,
                        hold_left=prev_silent,
                        hold_right=next_silent,
                    ))
        if pressure_locked:
            kf26_target[17] = authored_mid[17]
            w26_mask[17] = 1.0
        if voice_locked:
            kf26_target[18:] = authored_mid[18:]
            w26_mask[18:] = 1.0

        targets[id(seg)] = kf26_target
        masks[id(seg)] = w26_mask
        segments.append(seg)
        roles.append(role)
        allow_onset_nasal_flags.append(allow_onset_nasal)
        if a == b:
            if role in STOP_PHASES:
                short_phase_targets[span_idx] = (
                    kf26_target[:17].copy(),
                    np.where(w26_mask[:17] >= 0.65, w26_mask[:17], 0.0),
                )
            continue
        if silent:
            silence_mask_200[a:b] = True
        if pose_locked and not pose_protected and not has_bell_edit:
            dist = np.minimum(np.arange(b - a) + 1, np.arange(b - a, 0, -1))
            locks[a:b, :17] = np.sin(np.minimum(1, dist / min(4, (b - a + 1) // 2)) * np.pi / 2)[:, None] ** 2
        if pressure_locked:
            locks[a:b, 18] = 1.0
        if voice_locked:
            locks[a:b, 19:] = 1.0

    for run in secondary_runs:
        articulation_targets.append(ArticulatorTarget(
            run["start"], run["end"], run["pose"], run["weights"], None,
            hold_left=run["hold_left"],
            hold_right=run["hold_right"],
            ramp_left=2,
            ramp_right=2,
            trapezoid=True,
        ))

    def mask_override(seg: SegmentEvent, _default: np.ndarray) -> np.ndarray:
        return masks[id(seg)].copy()

    for name in ("phonation_locks", "pressure_locks"):
        if name not in payload:
            continue
        rows = np.asarray(payload[name])
        if rows.shape != (size,) or rows.dtype != np.bool_:
            raise ValueError("声门和气压锁定须逐帧提供布尔值")
        feathered = _feather_boolean_locks(rows)
        if name == "phonation_locks":
            locks[:, 19:] = np.maximum(locks[:, 19:], feathered[:, None])
        else:
            locks[:, 18] = np.maximum(locks[:, 18], feathered)

    centers = np.arange((size + 3) // 4) * 4 + 2
    sample = np.minimum(centers, size - 1)
    f0 = normalized[sample, 17]
    m33_gen_phys: Optional[np.ndarray] = None
    m33_unv_clean_50: Optional[np.ndarray] = None
    voqs_s14_mask: Optional[np.ndarray] = None
    phase3_lh_base_50 = np.zeros(len(sample), dtype=np.float32)
    phase3_lh_delta_50 = np.zeros(len(sample), dtype=np.float32)
    voiced_asp_f0_st_50 = np.zeros(len(sample), dtype=np.float32)
    singing_obstr_scale_mask_50: Optional[np.ndarray] = None
    if ipa_cond_dim in (104, 108):
        from chunked_synthesis import predict_ipa2tract_m33_chunked
        from kf_ipa_synth.phonetics import ipa_to_phon_features_32, parse_fricativized_vowel
        from m33_onnx_runtime import (
            M33_MAX,
            M33_MIN,
            _CALIBRATED_VOICED_ASP_AFFRIC_REL_SOURCE13,
            _CALIBRATED_VOICED_ASP_CARRYOVER_SOURCE13,
            _CALIBRATED_VOICED_ASP_SOURCE13,
            _M33_COLLISION_FORCE_REF_DYN,
            _M33_FORCE_REF_USE_CANONICAL_POSE,
            _has_active_creaky_diacritic,
            classify_voiced_aspiration,
            compute_m33_organ_mask_20,
            denormalize_m33,
            has_phonation_diacritics,
            is_exact_canonical_m33_symbol,
            load_canonical_m33_poses,
            load_ref_dynamic_m33_bank,
            lookup_canonical_m33_pose_norm,
            lookup_ref_dynamic_m33_template,
            m27_dpa_to_m33_phys,
            m33_phys_to_m27_dpa,
            needs_m33_recompose_pin,
            normalize_m33,
        )
        from m33_qta_baseline import compute_m33_qta_baseline_50hz

        n_50 = len(sample)
        active_ipa_path = LOCAL_MODEL_MANAGER.active_path("IPA2Tract-Lite")
        m33_bank = load_canonical_m33_poses(active_ipa_path)
        dyn_bank = load_ref_dynamic_m33_bank(active_ipa_path)
        pf32 = np.zeros((n_50, 32), dtype=np.float32)
        pos4 = np.zeros((n_50, 4), dtype=np.float32)
        phase4 = np.zeros((n_50, 4), dtype=np.float32)
        raw_base_33 = np.broadcast_to(m33_bank["sil_pose"][None, :], (n_50, 33)).copy()
        pin_m33 = np.zeros((n_50, 33), dtype=np.float32)
        frame_t50 = centers / float(hz)

        # Precompute lifted M33 from authored/VoQS raw controls for locked spans & reference inpainting
        raw_m33_phys_50, raw_f0_50, raw_v_50 = m27_dpa_to_m33_phys(raw[sample])
        voqs_s14_arr: Optional[np.ndarray] = None
        voqs_s14_mask: Optional[np.ndarray] = None
        voqs_hy_delta_50: Optional[np.ndarray] = None
        raw_voqs_s14 = payload.get("voqs_m33_source14_50hz")
        if raw_voqs_s14 is not None:
            voqs_s14_arr, voqs_s14_mask, err = validate_voqs_m33_source14_50hz(raw_voqs_s14, n_50)
            if err is not None:
                raise AnnotationControlError(err)
            if voqs_s14_arr is not None and voqs_s14_mask is not None and np.any(voqs_s14_mask):
                raw_m33_phys_50[voqs_s14_mask, 20:33] = voqs_s14_arr[voqs_s14_mask, :13]
                raw_m33_phys_50[voqs_s14_mask, 19] = voqs_s14_arr[voqs_s14_mask, 13]
                ra_s14 = voqs_s14_arr[voqs_s14_mask, 5]
                pr_s14 = voqs_s14_arr[voqs_s14_mask, 0]
                raw_v_50[voqs_s14_mask] = np.where(
                    (pr_s14 <= 30.0) | (ra_s14 <= 0.0),
                    np.float32(0.0),
                    np.where(ra_s14 < 0.08, ra_s14 / np.float32(0.08), np.float32(1.0)),
                ).astype(np.float32)
        raw_voqs_hy = payload.get("voqs_hy_delta_50hz")
        if raw_voqs_hy is not None:
            voqs_hy_delta_50, err = validate_voqs_hy_delta_50hz(raw_voqs_hy, n_50)
            if err is not None:
                raise AnnotationControlError(err)
        manual_root_50 = manual_root_200[sample]
        lh_frames_50 = lh_frames_200[sample]
        if np.any(manual_root_50):
            raw_m33_phys_50[manual_root_50, 17:19] = tract_arr[sample[manual_root_50], 14:16].astype(np.float32)
        lh_active_50 = np.abs(lh_frames_50) > 1e-3
        if np.any(lh_active_50):
            raw_m33_phys_50[lh_active_50, 19] = lh_frames_50[lh_active_50]
        raw_m33_norm_50 = normalize_m33(raw_m33_phys_50)

        ref_m33_phys_50: Optional[np.ndarray] = None
        ref_m33_f0_50: Optional[np.ndarray] = None
        ref_m33_v_50: Optional[np.ndarray] = None
        raw_ref_m33 = payload.get("reference_m33_phys_50hz")
        if isinstance(raw_ref_m33, list) and len(raw_ref_m33) == n_50:
            try:
                cand_ref = np.asarray(raw_ref_m33, dtype=np.float32)
                if cand_ref.ndim == 2 and cand_ref.shape == (n_50, 33) and np.all(np.isfinite(cand_ref)):
                    ref_m33_phys_50 = cand_ref
            except Exception:
                ref_m33_phys_50 = None
        if ref_m33_phys_50 is not None:
            raw_ref_f0 = payload.get("reference_m33_f0_hz")
            if isinstance(raw_ref_f0, list) and len(raw_ref_f0) == n_50:
                try:
                    cand_rf0 = np.asarray(raw_ref_f0, dtype=np.float32).reshape(-1)
                    if np.all(np.isfinite(cand_rf0)):
                        ref_m33_f0_50 = cand_rf0
                except Exception:
                    ref_m33_f0_50 = None
            raw_ref_v = payload.get("reference_m33_voiced")
            if isinstance(raw_ref_v, list) and len(raw_ref_v) == n_50:
                try:
                    cand_rv = np.asarray(raw_ref_v, dtype=np.float32).reshape(-1)
                    if np.all(np.isfinite(cand_rv)):
                        ref_m33_v_50 = np.clip(cand_rv, 0.0, 1.0)
                except Exception:
                    ref_m33_v_50 = None
        seg_voiced_50 = np.zeros(n_50, dtype=np.float32)
        creak_diac_50 = np.zeros(n_50, dtype=bool)

        def _bell_env(length: int, peak: float, edge: float) -> np.ndarray:
            if length <= 1:
                return np.array([peak], dtype=np.float32)
            u = np.linspace(0.0, 1.0, length, dtype=np.float32)
            return (edge + (peak - edge) * np.sin(np.pi * u)).astype(np.float32)

        deferred_pins: List[Tuple[int, int, np.ndarray, np.ndarray]] = []
        deferred_src_pins: List[Tuple[int, int, np.ndarray, np.ndarray]] = []
        onset_nasal_pins: List[Tuple[int, int, Tuple[int, ...], int, np.ndarray, np.ndarray]] = []
        phase3_vowel_jobs: List[Dict[str, Any]] = []
        phase3_cons_atr_rtr_jobs: List[Dict[str, Any]] = []
        voiced_asp_jobs: List[Dict[str, Any]] = []
        alveolopalatal_jobs: List[Dict[str, Any]] = []
        singing_unv_unasp_rel_50 = np.zeros(n_50, dtype=bool)
        singing_unv_quiet_obstr_50 = np.zeros(n_50, dtype=bool)
        is_singing_req = bool(payload.get("is_singing", False))
        group_frame_bounds: List[Tuple[int, int]] = []
        unv_dyn_pr_cap_50 = np.zeros(n_50, dtype=bool)
        fv_post_aspg_50 = np.zeros(n_50, dtype=np.float32)

        # Group consecutive stop/affricate micro-phases (closure -> release -> aspiration) of the SAME phoneme
        # so whole-phoneme `pos4` NEVER resets 3x and sub-20ms `release` NEVER overwrites closure frames!
        phone_groups: List[List[Tuple[Any, str, bool]]] = []
        for seg, role, allow_onset_nas in zip(segments, roles, allow_onset_nasal_flags):
            if phone_groups:
                prev_seg, prev_role, _ = phone_groups[-1][-1]
                same_stop_phone = (
                    (not prev_seg.is_sil)
                    and (not seg.is_sil)
                    and (canonicalize_affricate_ipa(prev_seg.ipa) == canonicalize_affricate_ipa(seg.ipa))
                    and (prev_role in STOP_PHASES and role in STOP_PHASES)
                    and not (prev_role in ("release", "aspiration", "nasal_release", "lateral_release") and role == "closure")
                )
                if same_stop_phone:
                    phone_groups[-1].append((seg, role, allow_onset_nas))
                    continue
            phone_groups.append([(seg, role, allow_onset_nas)])

        qta_closure_50 = (phase4[:, 0] > 0.5).copy()

        for g_idx, group in enumerate(phone_groups):
            g_start_sec = group[0][0].start_sec
            g_end_sec = group[-1][0].end_sec
            g_idxs = np.flatnonzero((frame_t50 >= g_start_sec) & (frame_t50 < g_end_sec))
            if g_idxs.size == 0:
                nearest = int(np.clip(np.floor(0.5 * (g_start_sec + g_end_sec) * 50.0), 0, n_50 - 1))
                g_idxs = np.array([nearest], dtype=np.int64)
            g_s0, g_s1 = int(g_idxs[0]), int(g_idxs[-1]) + 1
            group_frame_bounds.append((g_s0, g_s1))
            g_span = max(1, g_s1 - g_s0)

            rep_seg = group[0][0]
            # Whole-phoneme pos4 (bit-exact match with IPA2Tract-M33 v4 training!)
            g_prog = np.linspace(0.0, 1.0, g_span, dtype=np.float32) if g_span > 1 else np.array([0.5], dtype=np.float32)
            pos4[g_s0:g_s1, 0] = g_prog
            pos4[g_s0:g_s1, 1] = float(np.clip(np.log(max(1.0, g_span * 20.0) / 80.0), -2.0, 2.5))
            pos4[g_s0, 2] = 1.0
            pos4[g_s1 - 1, 3] = 1.0

            p3_group_info: Optional[Dict[str, Any]] = None
            p3_cons_group_info: Optional[Dict[str, Any]] = None
            p3_cons_cl_spans: List[Tuple[int, int]] = []
            p3_cons_rel_spans: List[Tuple[int, int]] = []
            va_group_info: Optional[Dict[str, Any]] = None
            va_cl_spans: List[Tuple[int, int]] = []
            va_rel_spans: List[Tuple[int, int]] = []
            va_asp_spans: List[Tuple[int, int]] = []
            ap_kind: Optional[str] = None
            ap_rel_spans: List[Tuple[int, int]] = []
            ap_asp_spans: List[Tuple[int, int]] = []
            p2_ra_oov_entries: List[Tuple[str, int, int, int, np.ndarray, np.ndarray, str]] = []
            if not rep_seg.is_sil:
                pf32_sym = canonicalize_ipa_lookup(rep_seg.ipa)
                va_group_info = classify_voiced_aspiration(pf32_sym)
                pf32_canon_ap = canonicalize_affricate_ipa(pf32_sym)
                if (
                    str(payload.get("pose_source", "model")).strip().lower() != "custom"
                    and pf32_canon_ap in ("tɕ", "tɕʰ", "ɕ")
                ):
                    ap_kind = pf32_canon_ap
                # Align sinological alveolo-palatal stops/nasal with `_M33_LOOKUP_ALIASES`
                # so IPA2Tract-Lite v4 never feeds near-`cʰ` features that collapse aspiration.
                pf32_sym = {"ȶ": "tʲ", "ȶʰ": "tʲʰ", "ȡ": "dʲ", "ȵ": "ɲ"}.get(pf32_sym, pf32_sym)
                if (
                    _ENABLE_M33_VOWEL_DIACRITIC_DELTA
                    and str(payload.get("pose_source", "model")).strip().lower() != "custom"
                ):
                    s_idx_g = sample[g_s0:g_s1]
                    lk_blocked = (
                        bool(np.any(locks[s_idx_g, :17] > 1e-3))
                        or bool(np.any(custom_span_200[s_idx_g]))
                        or bool(np.any(protected_weights[s_idx_g] > 1e-3))
                        or bool(np.any(reference_covered_200[s_idx_g]))
                        or bool(reference_inpaint and keep_ref_200 is not None and np.any(keep_ref_200[s_idx_g] >= 0.99))
                        or bool(np.any(manual_root_50[g_s0:g_s1]))
                        or bool(np.any(lh_active_50[g_s0:g_s1]))
                    )
                    if not lk_blocked:
                        if len(group) == 1 and (not rep_seg.is_closure):
                            cand_p3 = _resolve_phase3_vowel_diacritic_job(pf32_sym, m33_bank, parse_fricativized_vowel)
                            if cand_p3 is not None:
                                p3_group_info = cand_p3
                                pf32_sym = cand_p3["model_sym"]
                        if p3_group_info is None and not any(r in ("nasal_release", "lateral_release") for _, r, _ in group):
                            cand_c3 = _resolve_phase3_cons_atr_rtr_job(pf32_sym, m33_bank)
                            if cand_c3 is not None:
                                p3_cons_group_info = cand_c3
                                pf32_sym = cand_c3["model_sym"]
                pf32[g_s0:g_s1] = ipa_to_phon_features_32(pf32_sym)
            g_voiced = any(s.is_voiced for s, _, _ in group) and (not rep_seg.is_sil)
            seg_voiced_50[g_s0:g_s1] = 1.0 if g_voiced else 0.0
            phase4[g_s0:g_s1, 3] = 1.0 if g_voiced else 0.0

            last_cl_end = g_s0
            has_sep_rel_and_asp = (
                any(r == "release" for _, r, _ in group)
                and any(r == "aspiration" for _, r, _ in group)
            )
            for seg, role, allow_onset_nas in group:
                eff_ipa_orig = "sil" if seg.is_sil else canonicalize_ipa_lookup(seg.ipa)
                if eff_ipa_orig in ("ȶ", "ȶʰ", "ȡ", "ȵ"):
                    eff_ipa_orig = {"ȶ": "tʲ", "ȶʰ": "tʲʰ", "ȡ": "dʲ", "ȵ": "ɲ"}[eff_ipa_orig]
                eff_ipa = (
                    p3_group_info["model_sym"]
                    if (p3_group_info is not None and not seg.is_sil)
                    else (
                        p3_cons_group_info["model_sym"]
                        if (p3_cons_group_info is not None and not seg.is_sil)
                        else eff_ipa_orig
                    )
                )
                idxs = np.flatnonzero((frame_t50 >= seg.start_sec) & (frame_t50 < seg.end_sec))
                if idxs.size > 0:
                    s0, s1 = int(idxs[0]), int(idxs[-1]) + 1
                    span = max(1, s1 - s0)
                    if not seg.is_sil:
                        seg_voiced_50[s0:s1] = 1.0 if seg.is_voiced else 0.0
                        phase4[s0:s1, 3] = 1.0 if seg.is_voiced else 0.0
                    if role == "closure":
                        phase4[s0:s1, 0] = 1.0
                        last_cl_end = max(last_cl_end, s1)
                        pose_n = lookup_canonical_m33_pose_norm(m33_bank, eff_ipa, is_closure=True)
                    elif role in ("nasal_release", "lateral_release"):
                        phase4[s0:s1, 0] = 1.0
                        phase4[s1 - 1, 1] = 1.0
                        last_cl_end = max(last_cl_end, s1)
                        pose_n = lookup_canonical_m33_pose_norm(m33_bank, eff_ipa, is_closure=True)
                    elif role == "release":
                        phase4[s0:s1, 1] = 1.0
                        if seg.is_aspiration:
                            phase4[s0:s1, 2] = 1.0
                        use_rel_asp_pose = bool(seg.is_aspiration) and not (
                            has_sep_rel_and_asp and va_group_info is not None and bool(va_group_info["is_affricate"])
                        )
                        pose_n = lookup_canonical_m33_pose_norm(
                            m33_bank,
                            eff_ipa,
                            is_closure=False,
                            is_aspiration=use_rel_asp_pose,
                        )
                    elif role == "aspiration":
                        phase4[s0:s1, 2] = 1.0
                        if not np.any(phase4[g_s0:g_s1, 1] > 0.5):
                            phase4[s0, 1] = 1.0
                        pose_n = lookup_canonical_m33_pose_norm(m33_bank, eff_ipa, is_closure=False, is_aspiration=True)
                    else:
                        pose_n = lookup_canonical_m33_pose_norm(
                            m33_bank, "sil" if seg.is_sil else eff_ipa, is_closure=bool(seg.is_closure),
                        )
                    raw_base_33[s0:s1] = pose_n
                else:
                    # Sub-20ms micro-phase fell between 50 Hz frame centers: place without clobbering closure!
                    if role == "closure":
                        s0, s1 = g_s0, g_s0 + 1
                        phase4[s0, 0] = 1.0
                        last_cl_end = max(last_cl_end, s1)
                        pose_n = lookup_canonical_m33_pose_norm(m33_bank, eff_ipa, is_closure=True)
                        raw_base_33[s0] = pose_n
                    elif role in ("release", "nasal_release", "lateral_release"):
                        rel_idx = min(last_cl_end, g_s1 - 1)
                        s0, s1 = rel_idx, rel_idx + 1
                        phase4[rel_idx, 1] = 1.0
                        if seg.is_aspiration:
                            phase4[rel_idx, 2] = 1.0
                        use_rel_asp_pose = bool(seg.is_aspiration) and not (
                            has_sep_rel_and_asp and va_group_info is not None and bool(va_group_info["is_affricate"])
                        )
                        pose_n = lookup_canonical_m33_pose_norm(
                            m33_bank,
                            eff_ipa,
                            is_closure=False,
                            is_aspiration=use_rel_asp_pose,
                        )
                        if rel_idx >= last_cl_end:
                            raw_base_33[rel_idx] = pose_n
                    elif role == "aspiration":
                        asp_idx = g_s1 - 1
                        s0, s1 = asp_idx, asp_idx + 1
                        phase4[asp_idx, 2] = 1.0
                        if not np.any(phase4[g_s0:g_s1, 1] > 0.5):
                            phase4[asp_idx, 1] = 1.0
                        pose_n = lookup_canonical_m33_pose_norm(m33_bank, eff_ipa, is_closure=False, is_aspiration=True)
                        if asp_idx >= last_cl_end:
                            raw_base_33[asp_idx] = pose_n
                    else:
                        s0, s1 = g_s0, g_s1
                        pose_n = lookup_canonical_m33_pose_norm(
                            m33_bank, "sil" if seg.is_sil else eff_ipa, is_closure=bool(seg.is_closure),
                        )
                        raw_base_33[s0:s1] = pose_n
                    span = max(1, s1 - s0)

                # Rare/OOV IPA+ dynamic prototype injection & unseen stacked-diacritic DAC organ-selective bell pinning
                if not seg.is_sil:
                    if p3_group_info is not None:
                        left_is_sil = (g_idx == 0) or bool(phone_groups[g_idx - 1][0][0].is_sil)
                        right_is_sil = (g_idx + 1 >= len(phone_groups)) or bool(phone_groups[g_idx + 1][0][0].is_sil)
                        phase3_vowel_jobs.append({
                            "s0": s0,
                            "s1": s1,
                            "left_is_sil": left_is_sil,
                            "right_is_sil": right_is_sil,
                            **p3_group_info,
                        })
                    elif p3_cons_group_info is not None:
                        if role == "closure":
                            p3_cons_cl_spans.append((s0, s1))
                        else:
                            p3_cons_rel_spans.append((s0, s1))
                    if va_group_info is not None:
                        if role == "closure":
                            va_cl_spans.append((s0, s1))
                            if bool(va_group_info["is_voiceless_murmur"]):
                                seg_voiced_50[s0:s1] = 0.0
                                phase4[s0:s1, 3] = 0.0
                        elif role == "aspiration":
                            va_asp_spans.append((s0, s1))
                            seg_voiced_50[s0:s1] = 1.0
                            phase4[s0:s1, 3] = 1.0
                        elif role in ("release", "normal"):
                            va_rel_spans.append((s0, s1))
                            if bool(va_group_info["is_true_voiced"]) or (not has_sep_rel_and_asp):
                                seg_voiced_50[s0:s1] = 1.0
                                phase4[s0:s1, 3] = 1.0
                    if ap_kind is not None:
                        if role == "aspiration":
                            ap_asp_spans.append((s0, s1))
                        elif role in ("release", "normal"):
                            ap_rel_spans.append((s0, s1))
                    if (
                        is_singing_req
                        and (not seg.is_voiced)
                        and (not seg.is_sil)
                        and role != "closure"
                        and ("\u031a" not in eff_ipa_orig)
                        and (
                            role in ("release", "aspiration")
                            or float(pf32[s0, 10]) >= 0.5
                            or float(pf32[s0, 11]) >= 0.5
                            or float(pf32[s0, 12]) >= 0.5
                        )
                    ):
                        singing_unv_quiet_obstr_50[s0:s1] = True
                        if role == "release" and (not seg.is_aspiration):
                            singing_unv_unasp_rel_50[s0:s1] = True
                    eff_nfd = unicodedata.normalize("NFD", canonicalize_affricate_ipa(eff_ipa_orig))
                    eff_ignored = set(validate_ipa_diacritics(eff_nfd)["ignored_diacritics"])  # type: ignore[arg-type]
                    recompose_pin = (not seg.is_closure) and needs_m33_recompose_pin(eff_ipa)
                    exact_in_vocab = is_exact_canonical_m33_symbol(m33_bank, eff_ipa)
                    if recompose_pin:
                        exact_in_vocab = False
                    tmpl = None if recompose_pin else lookup_ref_dynamic_m33_template(dyn_bank, eff_ipa)
                    use_dyn_ref = tmpl is not None and (
                        (tmpl.get("vocab_id") is None)
                        or (not exact_in_vocab)
                        or (str(tmpl.get("symbol", "")) in _M33_COLLISION_FORCE_REF_DYN)
                    )
                    if use_dyn_ref and tmpl is not None:
                        tmpl_sym = str(tmpl.get("symbol", ""))
                        use_canon_pose = tmpl_sym in _M33_FORCE_REF_USE_CANONICAL_POSE
                        if seg.is_closure and use_canon_pose:
                            # Do NOT overwrite tight IPA2Tract-Lite + canonical closure with unclosed 2-take template (e.g. cʰ)
                            use_dyn_ref = False
                    if use_dyn_ref and tmpl is not None:
                        org20 = tmpl["organ_mask_20"]
                        pin_edge = 0.45 if (use_canon_pose and not seg.is_closure) else (0.14 if span >= 3 else 0.28)
                        if (not seg.is_closure) and use_canon_pose:
                            dyn_20 = np.broadcast_to(pose_n[None, :20], (span, 20)).copy()
                            dyn_src_13 = np.broadcast_to(pose_n[None, 20:33], (span, 13)).copy()
                        else:
                            traj16 = tmpl["traj_16x33_norm"]
                            n_tr = len(traj16)
                            half_n = max(2, n_tr // 2)
                            if seg.is_closure and not seg.is_release:
                                cl_end = max(2, (n_tr * 3) // 8) if has_sep_rel_and_asp else half_n
                                traj_part = traj16[:cl_end]
                            elif role == "release" and has_sep_rel_and_asp:
                                r0 = max(2, (n_tr * 3) // 8)
                                r1 = max(r0 + 2, (n_tr * 5) // 8)
                                traj_part = traj16[r0:r1]
                            elif role == "aspiration" and has_sep_rel_and_asp:
                                a0 = max(4, (n_tr * 5) // 8)
                                traj_part = traj16[a0:]
                            elif seg.is_release and not seg.is_closure:
                                traj_part = traj16[n_tr - half_n :]
                            else:
                                traj_part = traj16
                            t_src = np.linspace(0.0, 1.0, len(traj_part), dtype=np.float32)
                            t_dst = np.linspace(0.0, 1.0, span, dtype=np.float32) if span > 1 else np.array([0.5], dtype=np.float32)
                            dyn_20 = np.stack([np.interp(t_dst, t_src, traj_part[:, d]) for d in range(20)], axis=-1).astype(np.float32)
                            dyn_src_13 = np.stack([np.interp(t_dst, t_src, traj_part[:, 20 + d]) for d in range(13)], axis=-1).astype(np.float32)
                        bell = _bell_env(span, peak=0.95, edge=pin_edge)[:, None]
                        pin_2d = bell * org20[None, :]
                        deferred_pins.append((s0, s1, dyn_20, pin_2d))
                        # Also gently anchor aerodynamic/glottal source channels (PR, XB, XT, CA, RA, ASP_G, ASP_TILT)
                        # from the human 33D template when no outer VoQS lock is present, so rare fricatives like `ɬ`
                        # retain authentic airflow instead of collapsing into a silent stop.
                        if not seg.is_voiced:
                            dyn_src_13[:, 5] = np.minimum(dyn_src_13[:, 5], np.float32(-0.04))  # signed RA <= -0.04
                            # Cap raw 2-take template PR <= 880 Pa (norm +0.10) so female V5 stays safely below
                            # the nonlinear >900 Pa resonance cliff; calibrated canonical poses (χ, cʰ) keep their calibrated PR.
                            if not use_canon_pose:
                                dyn_src_13[:, 0] = np.minimum(dyn_src_13[:, 0], np.float32(0.10))
                            if not seg.is_closure and (seg.is_release or seg.is_aspiration):
                                unv_dyn_pr_cap_50[s0:min(n_50, s1 + 1)] = True
                        if (not seg.is_closure) and tmpl_sym == "ʡ":
                            # Epiglottal stop `ʡ` 2-take template has PR~483 Pa -> -67 dB silence; keep audible release floor (~850 Pa)
                            dyn_src_13[:, 0] = np.maximum(dyn_src_13[:, 0], np.float32(0.0625))
                        src_mask_13 = np.zeros((1, 13), dtype=np.float32)
                        src_mask_13[0, [0, 1, 2, 3, 5, 10, 11]] = 1.0
                        bell_src = _bell_env(span, peak=0.86 if use_canon_pose else 0.82, edge=pin_edge)[:, None] * src_mask_13
                        deferred_src_pins.append((s0, s1, dyn_src_13, bell_src))
                    elif not exact_in_vocab and not seg.is_closure:
                        org20 = compute_m33_organ_mask_20(eff_ipa)
                        bell = _bell_env(span, peak=0.88, edge=0.14 if span >= 3 else 0.25)[:, None]
                        pin_2d = bell * org20[None, :]
                        fv_seg = parse_fricativized_vowel(eff_ipa)
                        if span == 2 and fv_seg is None and role not in ("nasal_release", "lateral_release"):
                            # Restore center-sampled peak for 2-frame OOV spans strictly on orthogonal secondary dims
                            # (never widens primary affricate/stop constrictions such as tsʷʰ / tʃʷʰ).
                            act_d_2 = _active_articulatory_diacritics(eff_ipa)
                            sec_dims_2 = _m33_secondary_diacritic_dims(act_d_2, pf32[s0])
                            if sec_dims_2:
                                sec_env_2 = _flat_top_secondary_env(2, peak=0.88, edge_scale=0.6)
                                for sd in sec_dims_2:
                                    pin_2d[:, sd] = sec_env_2 * org20[sd]
                        pose_20_target = pose_n[:20].copy()
                        if fv_seg is not None:
                            v_part, f_part, fw = fv_seg
                            if LOCAL_MODEL_MANAGER is None or LOCAL_MODEL_MANAGER.is_enabled("Tract2Area-Proxy"):
                                try:
                                    p_v_n = lookup_canonical_m33_pose_norm(m33_bank, v_part, is_closure=False, is_aspiration=False)
                                    p_f_n = lookup_canonical_m33_pose_norm(m33_bank, f_part, is_closure=False, is_aspiration=False)
                                    pv20 = denormalize_m33(p_v_n)[:20]
                                    pf20 = denormalize_m33(p_f_n)[:20]
                                    wf20 = compute_m33_organ_mask_20(f_part)
                                    # Check oral minimum area (zones 0..3: labial/coronal/palatal/velar) and bisect into [0.08, 0.16] cm²
                                    cur_a = float(np.min(predict_area(pose_20_target[None, :])[0, :4]))
                                    if cur_a < 0.06 or cur_a > 0.22:
                                        lo_a, hi_a = 0.18, 0.88
                                        best_p20 = pose_20_target
                                        best_err = abs(cur_a - 0.12)
                                        for _ in range(6):
                                            mid_a = 0.5 * (lo_a + hi_a)
                                            a_vec = np.where(wf20 >= np.float32(0.70), np.float32(min(0.92, mid_a + 0.10)), np.float32(mid_a * 0.75))
                                            cand_phys20 = (np.float32(1.0) - a_vec) * pv20 + a_vec * pf20
                                            cand_full = denormalize_m33(pose_n)
                                            cand_full[:20] = cand_phys20
                                            cand_n20 = normalize_m33(np.clip(cand_full, M33_MIN, M33_MAX).astype(np.float32))[:20]
                                            cand_a = float(np.min(predict_area(cand_n20[None, :])[0, :4]))
                                            err = abs(cand_a - 0.12)
                                            if err < best_err:
                                                best_err = err
                                                best_p20 = cand_n20
                                            if cand_a > 0.12:
                                                lo_a = mid_a
                                            else:
                                                hi_a = mid_a
                                        pose_20_target = best_p20
                                except Exception:
                                    pass
                            # Also anchor aerodynamic turbulence channels so fricativized vowels get crisp voiced frication
                            fv_src_13 = np.broadcast_to(pose_n[None, 20:33], (span, 13)).copy()
                            fv_src_mask = np.zeros((1, 13), dtype=np.float32)
                            fv_src_mask[0, [0, 3, 5, 10, 11]] = 1.0
                            fv_bell_src = _bell_env(span, peak=0.86 if f_part in ("v", "f") else 0.76, edge=0.25)[:, None] * fv_src_mask
                            deferred_src_pins.append((s0, s1, fv_src_13, fv_bell_src))
                            if f_part in ("v", "f"):
                                fv_post_aspg_50[s0:s1] = np.maximum(
                                    fv_post_aspg_50[s0:s1],
                                    _bell_env(span, peak=0.58 if fw >= 0.45 else 0.52, edge=0.22),
                                )
                        static_20 = np.broadcast_to(pose_20_target[None, :], (span, 20)).copy()
                        pin_idx_added = len(deferred_pins)
                        deferred_pins.append((s0, s1, static_20, pin_2d))
                        if (role in ("release", "aspiration")) and (not seg.is_closure) and (fv_seg is None):
                            p2_ra_oov_entries.append((role, s0, s1, pin_idx_added, pose_20_target.copy(), org20.copy(), eff_ipa))

                    # Pure velum opening (VO/VS) bell pin for nasalized vowels/continuants (\u0303) and nasal release (ⁿ),
                    # keeping oral articulators free while guaranteeing open velopharyngeal coupling without alveolar [n] closure.
                    if not seg.is_closure and "\u0303" in eff_nfd and "\u0303" not in eff_ignored:
                        vel_pose_n = (
                            lookup_canonical_m33_pose_norm(m33_bank, p3_group_info["base"] + "\u0303", is_closure=False)
                            if p3_group_info is not None
                            else pose_n
                        )
                        vel_20 = np.broadcast_to(vel_pose_n[None, :20], (span, 20)).copy()
                        vel_mask = np.zeros((span, 20), dtype=np.float32)
                        vel_mask[:, 6] = _bell_env(span, peak=0.88, edge=0.35)
                        vel_mask[:, 7] = _bell_env(span, peak=0.92, edge=0.35)
                        deferred_pins.append((s0, s1, vel_20, vel_mask))
                    elif (role == "nasal_release") or (not seg.is_closure and "ⁿ" in eff_nfd and "ⁿ" not in eff_ignored and "\u031a" not in eff_nfd and "ˡ" not in eff_nfd):
                        vel_rel_20 = np.broadcast_to(pose_n[None, :20], (span, 20)).copy()
                        target_vo_phys = 0.70 if role == "nasal_release" else 0.55
                        target_vo_norm = float(2.0 * (target_vo_phys - M33_MIN[7]) / (M33_MAX[7] - M33_MIN[7]) - 1.0)
                        vel_rel_20[:, 7] = np.maximum(vel_rel_20[:, 7], np.float32(target_vo_norm))
                        vel_rel_mask = np.zeros((span, 20), dtype=np.float32)
                        vel_rel_mask[:, 6] = _bell_env(span, peak=0.85, edge=0.40)
                        vel_rel_mask[:, 7] = _bell_env(span, peak=0.95, edge=0.45)
                        deferred_pins.append((s0, s1, vel_rel_20, vel_rel_mask))
                        if role == "nasal_release" and not seg.is_voiced:
                            nr_phys = denormalize_m33(pose_n)
                            nr_phys[20] = max(float(nr_phys[20]), 880.0)
                            nr_phys[21] = max(float(nr_phys[21]), 0.088)
                            nr_phys[22] = max(float(nr_phys[22]), 0.088)
                            nr_phys[23] = max(float(nr_phys[23]), 0.025)
                            nr_phys[25] = min(float(nr_phys[25]), -0.05)
                            nr_phys[30] = max(float(nr_phys[30]), 0.08)
                            nr_src = np.broadcast_to(normalize_m33(nr_phys)[None, 20:33], (span, 13)).copy()
                            nr_mask = np.zeros((span, 13), dtype=np.float32)
                            nr_mask[:, [0, 1, 2, 3, 5, 10]] = 0.78
                            deferred_src_pins.append((s0, s1, nr_src, nr_mask))
                    elif (role == "lateral_release") or (not seg.is_closure and "ˡ" in eff_nfd and "ˡ" not in eff_ignored and "\u031a" not in eff_nfd and "ⁿ" not in eff_nfd):
                        lat_rel_20 = np.broadcast_to(pose_n[None, :20], (span, 20)).copy()
                        ts2_norm = float(2.0 * (0.0 - M33_MIN[15]) / (M33_MAX[15] - M33_MIN[15]) - 1.0)
                        ts3_norm = float(2.0 * (-0.90 - M33_MIN[16]) / (M33_MAX[16] - M33_MIN[16]) - 1.0)
                        lat_rel_20[:, 15] = np.minimum(lat_rel_20[:, 15], np.float32(ts2_norm))
                        lat_rel_20[:, 16] = np.minimum(lat_rel_20[:, 16], np.float32(ts3_norm))
                        lat_rel_mask = np.zeros((span, 20), dtype=np.float32)
                        lat_rel_mask[:, 15] = _bell_env(span, peak=0.90, edge=0.40)
                        lat_rel_mask[:, 16] = _bell_env(span, peak=0.98, edge=0.55)
                        deferred_pins.append((s0, s1, lat_rel_20, lat_rel_mask))
                        if role == "lateral_release" and not seg.is_voiced:
                            lr_phys = denormalize_m33(pose_n)
                            lr_phys[20] = max(float(lr_phys[20]), 880.0)
                            lr_phys[21] = max(float(lr_phys[21]), 0.088)
                            lr_phys[22] = max(float(lr_phys[22]), 0.088)
                            lr_phys[23] = max(float(lr_phys[23]), 0.025)
                            lr_phys[25] = min(float(lr_phys[25]), -0.05)
                            lr_phys[30] = max(float(lr_phys[30]), 0.08)
                            lr_src = np.broadcast_to(normalize_m33(lr_phys)[None, 20:33], (span, 13)).copy()
                            lr_mask = np.zeros((span, 13), dtype=np.float32)
                            lr_mask[:, [0, 1, 2, 3, 5, 10]] = 0.78
                            deferred_src_pins.append((s0, s1, lr_src, lr_mask))
                    elif (not seg.is_closure) and (not seg.is_voiced) and float(pf32[s0, 13]) >= 0.5:
                        # Voiceless nasals (`m̥, n̥, ŋ̊, ɴ̥, ɲ̊`): guarantee open velum so oral seal never chokes nasal airflow
                        vn_20 = np.broadcast_to(pose_n[None, :20], (span, 20)).copy()
                        vn_vs_norm = float(2.0 * (0.82 - M33_MIN[6]) / (M33_MAX[6] - M33_MIN[6]) - 1.0)
                        vn_vo_norm = float(2.0 * (0.85 - M33_MIN[7]) / (M33_MAX[7] - M33_MIN[7]) - 1.0)
                        vn_20[:, 6] = np.maximum(vn_20[:, 6], np.float32(vn_vs_norm))
                        vn_20[:, 7] = np.maximum(vn_20[:, 7], np.float32(vn_vo_norm))
                        vn_mask = np.zeros((span, 20), dtype=np.float32)
                        vn_mask[:, 6] = _bell_env(span, peak=0.88, edge=0.40)
                        vn_mask[:, 7] = _bell_env(span, peak=0.95, edge=0.45)
                        deferred_pins.append((s0, s1, vn_20, vn_mask))
                    elif (not seg.is_closure) and (not seg.is_voiced) and eff_ipa in ("f", "θ"):
                        # Protect weak non-sibilant voiceless fricatives `f`/`θ` from female high-F0 lip pinch / silence drop
                        wk_src = np.broadcast_to(pose_n[None, 20:33], (span, 13)).copy()
                        wk_mask = np.zeros((span, 13), dtype=np.float32)
                        wk_mask[:, [0, 5, 10]] = _bell_env(span, peak=0.72, edge=0.25)[:, None]
                        deferred_src_pins.append((s0, s1, wk_src, wk_mask))
                        if eff_ipa == "f":
                            f_20 = np.broadcast_to(pose_n[None, :20], (span, 20)).copy()
                            ld_floor = float(2.0 * (0.42 - M33_MIN[5]) / (M33_MAX[5] - M33_MIN[5]) - 1.0)
                            f_20[:, 5] = np.maximum(f_20[:, 5], np.float32(ld_floor))
                            f_mask = np.zeros((span, 20), dtype=np.float32)
                            f_mask[:, 5] = _bell_env(span, peak=0.75, edge=0.25)
                            deferred_pins.append((s0, s1, f_20, f_mask))

                    # Restore sibilant frication release on voiced affricates `dʑ` (also `ȡʑ`/`ʥ`) and `dz` (`ʣ`)
                    # whose short release spans otherwise smooth into plain stop+vowel under IPA2Tract-Lite.
                    if (
                        not seg.is_closure
                        and not seg.is_aspiration
                        and seg.is_voiced
                        and role in ("release", "normal")
                        and not has_phonation_diacritics(eff_ipa)
                    ):
                        affric_clean = "".join(
                            ch
                            for ch in canonicalize_affricate_ipa(canonicalize_ipa_lookup(eff_ipa)).strip()
                            if ch not in "ːˑˈˌ˘"
                        )
                        if affric_clean in ("dʑ", "dz"):
                            if affric_clean == "dʑ":
                                tmpl_sib = (dyn_bank or {}).get("templates", {}).get("ʑ") if isinstance(dyn_bank, dict) else None
                                if tmpl_sib is not None and "traj_16x33_norm" in tmpl_sib:
                                    sib_pose_n = np.asarray(tmpl_sib["traj_16x33_norm"][4:12], dtype=np.float32).mean(axis=0).astype(np.float32)
                                else:
                                    sib_pose_n = m33_bank["poses_norm"].get("ʑ")
                                sib_pr_min, sib_ra_tgt = 1110.0, 0.58
                                sib_dims = ((8, 0.45), (10, 0.90), (11, 1.00), (12, 0.90), (13, 0.95), (15, 0.85), (16, 1.00))
                                sib_wt, sib_ws = 0.68, 0.45
                            else:
                                sib_pose_n = m33_bank["poses_norm"].get("z")
                                sib_pr_min, sib_ra_tgt = 1150.0, 0.54
                                sib_dims = ((10, 0.95), (11, 1.00), (12, 0.85), (13, 0.85), (15, 0.85), (16, 1.00))
                                sib_wt, sib_ws = 0.72, 0.50
                            if sib_pose_n is not None:
                                if span == 1:
                                    sib_env = np.array([1.0], dtype=np.float32)
                                elif role == "release":
                                    sib_env = np.linspace(1.0, 0.78, span, dtype=np.float32)
                                else:
                                    sib_env = _bell_env(span, peak=0.90, edge=0.30)
                                sib_20 = np.broadcast_to(sib_pose_n[None, :20], (span, 20)).copy()
                                sib_mask_20 = np.zeros((span, 20), dtype=np.float32)
                                for dim_i, dim_w in sib_dims:
                                    sib_mask_20[:, dim_i] = sib_env * np.float32(sib_wt * dim_w)
                                deferred_pins.append((s0, s1, sib_20, sib_mask_20))

                                sib_src_phys = denormalize_m33(sib_pose_n)
                                sib_src_phys[20] = max(float(sib_src_phys[20]), sib_pr_min)
                                sib_src_phys[25] = sib_ra_tgt
                                sib_src_n = normalize_m33(sib_src_phys)[20:33]
                                sib_src_13 = np.broadcast_to(sib_src_n[None, :], (span, 13)).copy()
                                sib_src_mask = np.zeros((span, 13), dtype=np.float32)
                                sib_src_mask[:, 0] = sib_env * np.float32(sib_ws)
                                sib_src_mask[:, 5] = sib_env * np.float32(sib_ws)
                                deferred_src_pins.append((s0, s1, sib_src_13, sib_src_mask))

                    if allow_onset_nas:
                        nas_cfg = _onset_nasal_closure_dims_and_zone(pf32[s0])
                        if nas_cfg is not None:
                            nas_dims, nas_zone = nas_cfg
                            closed_pose = pose_n.copy()
                            if LOCAL_MODEL_MANAGER is None or LOCAL_MODEL_MANAGER.is_enabled("Tract2Area-Proxy"):
                                try:
                                    area_val = float(predict_area(closed_pose[None, :20])[0, nas_zone])
                                except Exception:
                                    area_val = 0.0
                                if area_val > 0.03:
                                    builtin_bank = _get_builtin_m33_pose_bank()
                                    if builtin_bank is not None:
                                        cand_pose = lookup_canonical_m33_pose_norm(builtin_bank, eff_ipa, is_closure=False)
                                        try:
                                            cand_area = float(predict_area(cand_pose[None, :20])[0, nas_zone])
                                        except Exception:
                                            cand_area = area_val
                                        if cand_area < area_val:
                                            closed_pose = cand_pose.copy()
                            qta_closure_50[s0:s1] = True
                            if span > 1:
                                u_n = (np.arange(span, dtype=np.float32) + np.float32(0.5)) / np.float32(span)
                                sin_n = np.sin(np.float32(np.pi) * u_n)
                                sin_peak = max(float(np.max(sin_n)), 1e-4)
                                bell_n = np.clip(np.float32(0.35) + np.float32(0.65) * (sin_n / np.float32(sin_peak)), 0.0, 1.0)[:, None]
                            else:
                                bell_n = np.array([[1.0]], dtype=np.float32)
                            onset_nasal_pins.append((s0, s1, nas_dims, nas_zone, closed_pose[:20].copy(), bell_n))

                    if not seg.is_closure and has_phonation_diacritics(eff_ipa_orig):
                        bell_s = _bell_env(span, peak=0.90, edge=0.25)[:, None]
                        phon_pose_n = (
                            lookup_canonical_m33_pose_norm(m33_bank, eff_ipa_orig, is_closure=False)
                            if (
                                (p3_group_info is not None or p3_cons_group_info is not None)
                                and not has_phonation_diacritics(eff_ipa)
                            )
                            else pose_n
                        )
                        src_pose = phon_pose_n[20:33].copy()
                        # Korean fortis (`\u0348`) on voiceless stop/affricate release (`p͈, t͈, k͈, tɕ͈`):
                        # keep glottis open enough for the release burst/frication (XB>=0.085, CA>=0.024)
                        # instead of sealing it to XB=0.015/CA=0.0 which causes a -68..-96 dB silence black-hole in V5.
                        if (not seg.is_voiced) and ("\u0348" in eff_nfd) and ("\u0348" not in eff_ignored) and seg.is_release:
                            f_phys = denormalize_m33(phon_pose_n)
                            f_phys[20] = max(float(f_phys[20]), 920.0)
                            f_phys[21] = max(float(f_phys[21]), 0.085)
                            f_phys[22] = max(float(f_phys[22]), 0.085)
                            f_phys[23] = max(float(f_phys[23]), 0.024)
                            f_phys[25] = min(float(f_phys[25]), -0.06)
                            if float(pf32[s0, 12]) >= 0.5:  # fortis affricate (e.g. tɕ͈) needs audible sibilant release
                                f_phys[30] = max(float(f_phys[30]), 0.075)
                            src_pose = normalize_m33(f_phys)[20:33]
                        src_13 = np.broadcast_to(src_pose[None, :], (span, 13)).copy()
                        deferred_src_pins.append((s0, s1, src_13, np.broadcast_to(bell_s, (span, 13)).copy()))
                        if seg.is_voiced and _has_active_creaky_diacritic(eff_ipa_orig):
                            creak_diac_50[s0:s1] = True

                    # Protect voiceless aspirated stop/affricate release when NOT followed by a vowel:
                    # - Pre-consonantal (e.g. `[pʰtʰkʰ]`): keep crisp PR & ASP_G so the next closure never chokes the burst.
                    # - Pre-pausal (`nxt_is_sil`, e.g. coda `[sɑːtʰ]`, `[ɑːʈʰ]`): protect only the release burst
                    #   (preserving place-specific ASP_G instead of 4x boosting `ʈʰ`), and leave pure aspiration frames
                    #   free of any flat high-PR pin so `IPA2Tract-Lite v4` produces natural aerodynamic pressure decay.
                    if seg.is_aspiration and not seg.is_voiced and not seg.is_closure:
                        nxt_seg = phone_groups[g_idx + 1][0][0] if (g_idx + 1) < len(phone_groups) else None
                        nxt_is_sil = (nxt_seg is None) or bool(nxt_seg.is_sil)
                        nxt_is_vowel = bool(
                            nxt_seg is not None
                            and not nxt_seg.is_sil
                            and any(ch in _VOWELS_CH for ch in unicodedata.normalize("NFD", nxt_seg.ipa))
                        )
                        if not nxt_is_vowel:
                            asp_src_13 = np.broadcast_to(pose_n[None, 20:33], (span, 13)).copy()
                            asp_mask = np.zeros((span, 13), dtype=np.float32)
                            if not nxt_is_sil:
                                # Pre-consonantal: PR >= 960 Pa (+0.20), RA <= -0.04, ASP_G >= 0.10 (-0.80)
                                asp_src_13[:, 0] = np.maximum(asp_src_13[:, 0], np.float32(0.20))
                                asp_src_13[:, 5] = np.minimum(asp_src_13[:, 5], np.float32(-0.04))
                                asp_src_13[:, 10] = np.maximum(asp_src_13[:, 10], np.float32(-0.80))
                                asp_mask[:, 0] = 0.72
                                asp_mask[:, 5] = 0.85
                                asp_mask[:, 10] = 0.65
                            else:
                                is_asp_only = bool(np.any(phase4[s0:s1, 2] > 0.5)) and not bool(np.any(phase4[s0:s1, 1] > 0.5))
                                asp_src_13[:, 5] = np.minimum(asp_src_13[:, 5], np.float32(-0.04))
                                asp_mask[:, 5] = 0.85
                                if not is_asp_only:
                                    # Pre-pausal release burst protection without 4x ASP_G over-boosting
                                    asp_src_13[:, 0] = np.maximum(asp_src_13[:, 0], np.float32(0.15))
                                    pose_aspg_n = float(pose_n[30])
                                    gentle_aspg_n = min(-0.82, max(pose_aspg_n, pose_aspg_n + 0.06))
                                    asp_src_13[:, 10] = np.maximum(asp_src_13[:, 10], np.float32(gentle_aspg_n))
                                    asp_mask[:, 0] = 0.65
                                    asp_mask[:, 10] = 0.45
                            deferred_src_pins.append((s0, s1, asp_src_13, asp_mask))

            if p3_cons_group_info is not None and (p3_cons_cl_spans or p3_cons_rel_spans):
                phase3_cons_atr_rtr_jobs.append({
                    "group_idx": g_idx,
                    "cl_spans": p3_cons_cl_spans,
                    "rel_spans": p3_cons_rel_spans,
                    **p3_cons_group_info,
                })
            if va_group_info is not None and (va_cl_spans or va_rel_spans or va_asp_spans):
                voiced_asp_jobs.append({
                    "group_idx": g_idx,
                    "cl_spans": va_cl_spans,
                    "rel_spans": va_rel_spans,
                    "asp_spans": va_asp_spans,
                    "has_sep_rel_and_asp": has_sep_rel_and_asp,
                    **va_group_info,
                })
            if ap_kind is not None and (ap_rel_spans or ap_asp_spans):
                alveolopalatal_jobs.append({
                    "kind": ap_kind,
                    "rel_spans": ap_rel_spans,
                    "asp_spans": ap_asp_spans,
                    "has_sep_rel_and_asp": has_sep_rel_and_asp,
                })

            if p2_ra_oov_entries:
                rel_items = [e for e in p2_ra_oov_entries if e[0] == "release"]
                asp_items = [e for e in p2_ra_oov_entries if e[0] == "aspiration"]
                if rel_items and asp_items:
                    rep_ipa_p2 = rel_items[0][6]
                    act_d_p2 = _active_articulatory_diacritics(rep_ipa_p2)
                    sec_dims_p2 = _m33_secondary_diacritic_dims(act_d_p2, pf32[g_s0])
                    if sec_dims_p2:
                        u0 = min(e[1] for e in p2_ra_oov_entries)
                        u1 = max(e[2] for e in p2_ra_oov_entries)
                        span_ra = max(1, u1 - u0)
                        # Keep primary release/aspiration pins separated while merging orthogonal secondary
                        # diacritic dims (e.g. LP/LD on tʷ/kʷ/tʃʷʰ, TRX/TRY/LH on kˤ) into one flat-top arch.
                        for _, _, _, pidx, _, _, _ in p2_ra_oov_entries:
                            ps0, ps1, pt20, pm2d = deferred_pins[pidx]
                            pm2d_new = pm2d.copy()
                            for sd in sec_dims_p2:
                                pm2d_new[:, sd] = 0.0
                            deferred_pins[pidx] = (ps0, ps1, pt20, pm2d_new)
                        sec_env = _flat_top_secondary_env(span_ra, peak=0.88, edge_scale=0.6)
                        rel_pose20 = rel_items[0][4]
                        rel_org20 = rel_items[0][5]
                        sec_tgt = np.broadcast_to(rel_pose20[None, :], (span_ra, 20)).copy()
                        sec_mask = np.zeros((span_ra, 20), dtype=np.float32)
                        for sd in sec_dims_p2:
                            sec_mask[:, sd] = sec_env * np.float32(max(float(rel_org20[sd]), 0.85))
                        deferred_pins.append((u0, u1, sec_tgt, sec_mask))

        # Short-pause vocal-tract coarticulation bridge (<= 145 ms): keep articulators gliding between
        # adjacent syllables across brief breath/space pauses instead of snapping to neutral rest.
        for g_idx, group in enumerate(phone_groups):
            rep_seg = group[0][0]
            if not rep_seg.is_sil or g_idx == 0 or g_idx == len(phone_groups) - 1:
                continue
            gap_dur_sec = float(group[-1][0].end_sec - group[0][0].start_sec)
            if gap_dur_sec <= 0.0 or gap_dur_sec > 0.145:
                continue
            g_idxs = np.flatnonzero((frame_t50 >= group[0][0].start_sec) & (frame_t50 < group[-1][0].end_sec))
            if g_idxs.size == 0:
                continue
            g_s0, g_s1 = int(g_idxs[0]), int(g_idxs[-1]) + 1
            if g_s0 <= 0 or g_s1 >= n_50:
                continue
            left_20 = raw_base_33[g_s0 - 1, :20].copy()
            right_20 = raw_base_33[g_s1, :20].copy()
            g_span = g_s1 - g_s0
            u = np.linspace(1.0 / (g_span + 1), g_span / (g_span + 1), g_span, dtype=np.float32)
            w = (0.5 * (1.0 - np.cos(np.pi * u)))[:, None]
            glide_20 = (1.0 - w) * left_20[None, :] + w * right_20[None, :]
            if gap_dur_sec <= 0.085:
                raw_base_33[g_s0:g_s1, :20] = glide_20
            else:
                alpha_relax = np.float32(0.20 * (0.5 * (1.0 - np.cos(np.pi * np.linspace(0.0, 2.0, g_span, dtype=np.float32)))))[:, None]
                raw_base_33[g_s0:g_s1, :20] = (1.0 - alpha_relax) * glide_20 + alpha_relax * raw_base_33[g_s0:g_s1, :20]

        qta_closure_50 |= (phase4[:, 0] > 0.5)
        seal_velic_raw_200 = oral_stop_velic_200 & (~bell_vo_override_200) & (locks[:, 7] <= 1e-3) & (~reference_covered_200)
        if reference_inpaint and keep_ref_200 is not None:
            seal_velic_raw_200 &= keep_ref_200 < 0.99
        velic_w_200 = _smooth_velic_seal_weights(seal_velic_raw_200, nasal_mask_200, silence_mask_200)
        velic_w_50 = velic_w_200[sample].astype(np.float32)
        if np.any(velic_w_50 > 1e-4):
            raw_base_33[:, 7] = raw_base_33[:, 7] + velic_w_50 * (np.float32(-1.0) - raw_base_33[:, 7])

        # v4 (`cond_108`) uses exact Xu Yi 3rd-order critically damped asynchronous qTA (high ballistic closure stiffness);
        # legacy v3 (`cond_104`) retains its 3-frame box filter for exact checkpoint parity.
        if ipa_cond_dim == 108:
            x_base_33 = compute_m33_qta_baseline_50hz(raw_base_33, is_closure_50hz=qta_closure_50)
        elif n_50 >= 3:
            x_base_33 = raw_base_33.copy()
            x_base_33[1:-1] = 0.25 * raw_base_33[:-2] + 0.50 * raw_base_33[1:-1] + 0.25 * raw_base_33[2:]
        else:
            x_base_33 = raw_base_33.copy()

        # Apply deferred DAC / onset-nasal organ-selective tract pins via smooth weight blending
        for s0, s1, target_20, pin_2d in deferred_pins:
            w_p = np.clip(pin_2d, 0.0, 1.0).astype(np.float32)
            x_base_33[s0:s1, :20] = (np.float32(1.0) - w_p) * x_base_33[s0:s1, :20] + w_p * target_20
            pin_m33[s0:s1, :20] = np.maximum(pin_m33[s0:s1, :20], w_p)

        # Keep non-nasal oral stops/affricates velic-sealed before IPA2Tract-Lite inference (Japanese intervocalic /g/ excluded)
        if np.any(velic_w_50 > 1e-4):
            x_base_33[:, 7] = x_base_33[:, 7] + velic_w_50 * (np.float32(-1.0) - x_base_33[:, 7])
            pin_m33[:, 7] = np.maximum(pin_m33[:, 7], velic_w_50 * np.float32(0.95))

        # Apply segment-level phonation diacritic source pins on spans without outer user VoQS locks
        vo_lk_50 = locks[sample, 19:].max(axis=1)
        if voqs_s14_mask is not None and np.any(voqs_s14_mask):
            vo_lk_50 = np.maximum(vo_lk_50, voqs_s14_mask.astype(np.float64))
        for s0, s1, src_13, pin_13 in deferred_src_pins:
            free_voqs = (vo_lk_50[s0:s1] <= 1e-3)[:, None]
            if np.any(free_voqs):
                w_s = np.where(free_voqs, np.clip(pin_13, 0.0, 1.0), np.float32(0.0)).astype(np.float32)
                x_base_33[s0:s1, 20:33] = (np.float32(1.0) - w_s) * x_base_33[s0:s1, 20:33] + w_s * src_13
                pin_m33[s0:s1, 20:33] = np.maximum(pin_m33[s0:s1, 20:33], w_s)

        # Pin user/VoQS phonation & pressure locks cleanly onto M33 native source dims (20..32).
        # In singing/arranger mode:
        # 1) Unaspirated voiceless stop/affricate releases (`tɕ/ts/tʂ/p/t/k`) unlock `pr_lk_50` so
        #    `IPA2Tract-Lite v4` keeps its native crisp burst/sibilant release trajectory (preventing
        #    390-523 Hz `ji -> t/k` and `ju -> tʂ`), then scale gently by singing dynamic ratio.
        # 2) Steady voiceless fricatives (`ɕ/s/ʂ`) and aspirated releases keep `>= 780 Pa` envelopes
        #    intact, while gently lifting quiet dynamic markings (`p/pp < 780 Pa`) so frication never chokes.
        pr_lk_50 = locks[sample, 18].copy()
        singing_obstr_scale_mask_50 = np.zeros(n_50, dtype=bool)
        singing_quiet_lift_mask_50 = np.zeros(n_50, dtype=bool)
        if is_singing_req and np.any(singing_unv_unasp_rel_50):
            singing_obstr_scale_mask_50 = (
                singing_unv_unasp_rel_50
                & (pr_lk_50 > 1e-3)
                & (vo_lk_50 <= 1e-3)
                & (~reference_covered_200[sample])
            )
            if voqs_s14_mask is not None and np.any(voqs_s14_mask):
                singing_obstr_scale_mask_50 &= ~voqs_s14_mask
            if np.any(singing_obstr_scale_mask_50):
                pr_lk_50[singing_obstr_scale_mask_50] = 0.0
        if is_singing_req and np.any(singing_unv_quiet_obstr_50):
            raw_pr_pa_check = raw[sample, 18] / 10.0
            singing_quiet_lift_mask_50 = (
                singing_unv_quiet_obstr_50
                & (~singing_obstr_scale_mask_50)
                & (pr_lk_50 > 1e-3)
                & (raw_pr_pa_check > 30.0)
                & (raw_pr_pa_check < 780.0)
                & (vo_lk_50 <= 1e-3)
                & (~reference_covered_200[sample])
            )
            if voqs_s14_mask is not None and np.any(voqs_s14_mask):
                singing_quiet_lift_mask_50 &= ~voqs_s14_mask
            if np.any(singing_quiet_lift_mask_50):
                lifted_pa = np.clip(780.0 - 0.18 * (780.0 - raw_pr_pa_check[singing_quiet_lift_mask_50]), 740.0, 780.0).astype(np.float32)
                raw_m33_phys_50[singing_quiet_lift_mask_50, 20] = lifted_pa
                raw_m33_norm_50[singing_quiet_lift_mask_50, 20] = normalize_m33(raw_m33_phys_50[singing_quiet_lift_mask_50])[:, 20]
        if voqs_s14_mask is not None and np.any(voqs_s14_mask):
            pr_lk_50 = np.maximum(pr_lk_50, voqs_s14_mask.astype(np.float64))
        if np.any(pr_lk_50 > 1e-3):
            w_p = pr_lk_50.astype(np.float32)
            x_base_33[:, 20] = (1.0 - w_p) * x_base_33[:, 20] + w_p * raw_m33_norm_50[:, 20]
            pin_m33[:, 20] = np.maximum(pin_m33[:, 20], w_p)
        if np.any(vo_lk_50 > 1e-3):
            w_v = vo_lk_50[:, None].astype(np.float32)
            x_base_33[:, 21:33] = (1.0 - w_v) * x_base_33[:, 21:33] + w_v * raw_m33_norm_50[:, 21:33]
            pin_m33[:, 21:33] = np.maximum(pin_m33[:, 21:33], w_v)
        tract_lk_50 = locks[sample, :17]
        if np.any(tract_lk_50 > 1e-3):
            w_t = tract_lk_50.astype(np.float32)
            x_base_33[:, :17] = (1.0 - w_t) * x_base_33[:, :17] + w_t * raw_m33_norm_50[:, :17]
            pin_m33[:, :17] = np.maximum(pin_m33[:, :17], w_t)
            w_t_max = w_t.max(axis=1)
            root_pin = manual_root_50 & (w_t_max > 1e-3)
            if np.any(root_pin):
                w_r = w_t_max[root_pin, None]
                x_base_33[root_pin, 17:19] = (1.0 - w_r) * x_base_33[root_pin, 17:19] + w_r * raw_m33_norm_50[root_pin, 17:19]
                pin_m33[root_pin, 17:19] = np.maximum(pin_m33[root_pin, 17:19], w_r)
            lh_pin = lh_active_50 & (w_t_max > 1e-3)
            if np.any(lh_pin):
                w_lh = w_t_max[lh_pin]
                x_base_33[lh_pin, 19] = (1.0 - w_lh) * x_base_33[lh_pin, 19] + w_lh * raw_m33_norm_50[lh_pin, 19]
                pin_m33[lh_pin, 19] = np.maximum(pin_m33[lh_pin, 19], w_lh)

        anchor_50 = np.zeros(n_50, dtype=bool)
        if reference_inpaint and keep_ref_200 is not None:
            keep_ref_50 = keep_ref_200[sample]
            anchor_50 = keep_ref_50 >= 0.99
            if np.any(anchor_50):
                if ref_m33_phys_50 is not None:
                    x_base_33[anchor_50] = normalize_m33(ref_m33_phys_50[anchor_50])
                    if ref_m33_v_50 is not None:
                        raw_v_50[anchor_50] = ref_m33_v_50[anchor_50]
                    if ref_m33_f0_50 is not None:
                        raw_f0_50[anchor_50] = ref_m33_f0_50[anchor_50]
                else:
                    x_base_33[anchor_50] = raw_m33_norm_50[anchor_50]
                pin_m33[anchor_50] = 1.0

        zero_sil_50 = silence_mask_200[sample] | (raw[sample, 18] <= 0.0)
        # Honor segment voicing on unpinned spans (e.g. voiceless [s] during reference inpaint),
        # while preserving real/VoQS voicing on phonation-locked or untouched reference anchor frames.
        use_raw_v = (vo_lk_50 > 0.5) | anchor_50
        eff_voiced = np.where(use_raw_v, raw_v_50 > 0.5, seg_voiced_50 > 0.5)
        m33_unv_clean_50 = (~zero_sil_50) & (~use_raw_v) & (seg_voiced_50 <= 0.5)
        v_in_50 = ((~zero_sil_50) & eff_voiced).astype(np.float32)
        f0_in_50 = np.where(
            v_in_50 > 0.5,
            np.clip(np.log2(np.maximum(20.0, raw_f0_50) / 150.0) / 2.0, -2.0, 2.0),
            0.0,
        ).astype(np.float32)
        f0v_50 = np.stack([f0_in_50, v_in_50], axis=-1)
        if ipa_cond_dim == 108:
            cond_m33 = np.concatenate([pf32, pos4, phase4, f0v_50, x_base_33, pin_m33], axis=-1).astype(np.float32)
        else:
            cond_m33 = np.concatenate([pf32, pos4, f0v_50, x_base_33, pin_m33], axis=-1).astype(np.float32)

        ipa_anchor_prefix = (
            _build_ipa2tract_anchor_prefix(timbre_anchor, ipa_cond_dim, feat_checked_fn)
            if timbre_anchor is not None
            else None
        )
        with _INFER_LOCK:
            output_33_norm = _predict_ipa2tract_m33_modal_guarded(
                predict_ipa2tract_m33_chunked,
                cond_m33,
                x_base_33,
                pin_m33,
                raw_f0_50,
                v_in_50,
                vo_lk_50=vo_lk_50,
                pr_lk_50=pr_lk_50,
                tract_lk_50=tract_lk_50,
                anchor_50=anchor_50,
                articulation_spans=payload.get("articulation_spans") if isinstance(payload.get("articulation_spans"), list) else None,
                step_hz=int(hz),
                anchor_prefix=ipa_anchor_prefix,
                isolate_silence_frames=0 if reference_inpaint else None,
            )
        for s0, s1, nas_dims, nas_zone, closed_20_n, bell_n in onset_nasal_pins:
            try:
                pred_zone_area = predict_area(output_33_norm[s0:s1, :20])[:, nas_zone]
            except Exception:
                continue
            dims_list = list(nas_dims)
            unlocked_nas = ~np.any(tract_lk_50[s0:s1, dims_list] > 1e-3, axis=1)
            open_mask = (pred_zone_area > 0.03) & (~anchor_50[s0:s1]) & unlocked_nas
            if np.any(open_mask):
                w_n = np.zeros((s1 - s0, 20), dtype=np.float32)
                w_n[np.ix_(open_mask, dims_list)] = bell_n[open_mask]
                output_33_norm[s0:s1, :20] = (
                    (np.float32(1.0) - w_n) * output_33_norm[s0:s1, :20] + w_n * closed_20_n[None, :]
                )
        m33_gen_phys = denormalize_m33(output_33_norm)
        if _ENABLE_M33_VOWEL_DIACRITIC_DELTA and (phase3_vowel_jobs or phase3_cons_atr_rtr_jobs):
            from kf_ipa_synth.phonetics import _classify_ipa_for_diacritics, _decompose_precomposed_ipa
            from m33_onnx_runtime import apply_diacritics_to_phys33 as _p3_apply_diac

            vo_locked_all_50 = vo_lk_50 > 1e-3
            pr_locked_all_50 = pr_lk_50 > 1e-3

            for job in phase3_vowel_jobs:
                js0, js1 = int(job["s0"]), int(job["s1"])
                jspan = max(1, js1 - js0)
                seg_m33 = m33_gen_phys[js0:js1]
                if jspan == 1:
                    m_core = seg_m33[0].copy()
                elif jspan == 2:
                    m_core = np.mean(seg_m33, axis=0).astype(np.float32)
                else:
                    w_sin2 = (
                        np.sin(
                            np.pi
                            * (np.arange(jspan, dtype=np.float32) + np.float32(0.5))
                            / np.float32(jspan)
                        )
                        ** 2
                    )
                    m_core = (w_sin2[:, None] * seg_m33).sum(axis=0) / np.maximum(w_sin2.sum(), np.float32(1e-6))

                act_q_set = set(job["active_q"])
                non_tr_q = [ch for ch in job["active_q"] if ch not in _M33_ATR_RTR_DIACRITICS]
                delta_20 = np.zeros(20, dtype=np.float32)
                delta_33_src: Optional[np.ndarray] = None

                if non_tr_q:
                    non_tr_sym = unicodedata.normalize("NFC", job["base"] + "".join(non_tr_q))
                    m_mod = _p3_apply_diac(m_core, non_tr_sym)
                    delta_20 = (m_mod[:20] - m_core[:20]).astype(np.float32).copy()

                    # P3+HX+TBY anatomical coupling + extreme high-front retraction palatal-dome clearance.
                    act_tongue = [ch for ch in non_tr_q if ch in _M33_VOWEL_TONGUE_DIACRITICS]
                    if act_tongue:
                        tongue_sym = unicodedata.normalize("NFC", job["base"] + "".join(act_tongue))
                        m_tmod = m_mod if tongue_sym == non_tr_sym else _p3_apply_diac(m_core, tongue_sym)
                        d_tcx = float(m_tmod[8] - m_core[8])
                        d_tcy_base = float(m_tmod[9] - m_core[9])
                        is_palate_dip = (
                            ("\u031f" in act_q_set)
                            and (not act_q_set.intersection({"\u031d", "\u031e", "\u033d"}))
                            and (d_tcy_base < -1e-4)
                        )
                        d_tcy_no_dip = 0.0 if is_palate_dip else d_tcy_base
                        d_tcy_clear = 0.0
                        if "\u0320" in act_q_set:
                            wx = float(np.clip((float(m_core[8]) - 2.15) / 0.15, 0.0, 1.0))
                            wy = float(np.clip((float(m_core[9]) - (-0.85)) / 0.15, 0.0, 1.0))
                            d_tcy_clear = -0.25 * wx * wy
                            if abs(d_tcy_clear) > 1e-6:
                                delta_20[9] += np.float32(d_tcy_clear)
                        # Keep d_tcy_clear in TRX/TRY root coupling, but deduct it from HX (preserves female [i̠] F2 drop).
                        d_tcy_root = d_tcy_no_dip + d_tcy_clear
                        d_tcy_hx = d_tcy_no_dip
                        delta_20[17] += np.float32(1.09 * d_tcy_root)
                        delta_20[18] += np.float32(0.75 * d_tcx + 0.11 * d_tcy_root)
                        if not job["has_atr_rtr"]:
                            delta_20[0] += np.float32(0.36 * d_tcy_hx)
                        delta_20[13] += np.float32(0.26 * d_tcx)

                if job["has_atr_rtr"]:
                    d33_optb = _compute_optb_vowel_atr_rtr_delta33(m_core, bool(job["is_atr"]))
                    delta_20 = (delta_20 + d33_optb[:20]).astype(np.float32)
                    delta_33_src = d33_optb

                # Adaptive cosine trapezoid envelope: ramp = min(40 ms, 0.35 * dur), 1.0 on silence edges.
                dur_ms = jspan * 20.0
                ramp_ms = min(40.0, 0.35 * dur_ms)
                t_rel = (np.arange(jspan, dtype=np.float32) + np.float32(0.5)) * np.float32(20.0)
                if job["left_is_sil"] or ramp_ms <= 1e-3:
                    env_l = np.ones(jspan, dtype=np.float32)
                else:
                    env_l = (
                        0.5 * (1.0 - np.cos(np.pi * np.clip(t_rel / np.float32(ramp_ms), 0.0, 1.0)))
                    ).astype(np.float32)
                if job["right_is_sil"] or ramp_ms <= 1e-3:
                    env_r = np.ones(jspan, dtype=np.float32)
                else:
                    env_r = (
                        0.5
                        * (
                            1.0
                            - np.cos(
                                np.pi * np.clip((np.float32(dur_ms) - t_rel) / np.float32(ramp_ms), 0.0, 1.0)
                            )
                        )
                    ).astype(np.float32)
                env = (env_l * env_r).astype(np.float32)

                has_neg_ld = float(delta_20[5]) < -1e-6

                def _apply_p3_delta_20(base_phys20: np.ndarray, env_w: np.ndarray, scale: float) -> np.ndarray:
                    cand = base_phys20 + (env_w * np.float32(scale)) * delta_20
                    if has_neg_ld:
                        # Per-frame LD floor >= min(base_frame_LD, 0.23) prevents silence-edge lip pinch on [ɤ̹]/[e̹].
                        ld_floor = np.minimum(base_phys20[..., 5], np.float32(0.23))
                        cand[..., 5] = np.maximum(cand[..., 5], ld_floor)
                    return np.clip(cand, M33_MIN[:20], M33_MAX[:20]).astype(np.float32)

                # Tract2Area-Proxy bisection guard >= 0.20 cm² (all frames batched for ATR/RTR; 3-point otherwise).
                guard_scale = 1.0
                if LOCAL_MODEL_MANAGER is None or LOCAL_MODEL_MANAGER.is_enabled("Tract2Area-Proxy"):
                    try:
                        if job["has_atr_rtr"]:
                            probe_base_33 = seg_m33.astype(np.float32)
                            probe_env = env[:, None]
                        else:
                            probe_base_33 = (
                                np.stack([seg_m33[0], m_core, seg_m33[-1]], axis=0).astype(np.float32)
                                if jspan >= 2
                                else m_core[None, :].astype(np.float32)
                            )
                            probe_env = (
                                np.array([[env[0]], [1.0], [env[-1]]], dtype=np.float32)
                                if jspan >= 2
                                else np.array([[env[0]]], dtype=np.float32)
                            )
                        base_a6 = predict_area(normalize_m33(probe_base_33)[:, :20])
                        floor_probe = np.minimum(np.float32(0.20), np.min(base_a6[:, :5], axis=-1))

                        def _probes_ok(scale: float) -> bool:
                            cand_33 = probe_base_33.copy()
                            cand_33[:, :20] = _apply_p3_delta_20(probe_base_33[:, :20], probe_env, scale)
                            cand_a6 = predict_area(normalize_m33(cand_33)[:, :20])
                            return bool(np.all(np.min(cand_a6[:, :5], axis=-1) >= floor_probe - np.float32(1e-4)))

                        if not _probes_ok(1.0):
                            lo_s, hi_s = 0.0, 1.0
                            for _ in range(7):
                                mid_s = 0.5 * (lo_s + hi_s)
                                if _probes_ok(mid_s):
                                    lo_s = mid_s
                                else:
                                    hi_s = mid_s
                            guard_scale = lo_s
                    except Exception:
                        pass

                pre_seg_m33 = seg_m33.copy()
                pre_lh_seg = pre_seg_m33[:, 19].copy()
                applied_20 = _apply_p3_delta_20(pre_seg_m33[:, :20], env[:, None], guard_scale)
                voqs_seg_mask = voqs_s14_mask[js0:js1] if voqs_s14_mask is not None else None
                # Do not overwrite LH (19) on VoQS-locked frames.
                if voqs_seg_mask is not None and np.any(voqs_seg_mask):
                    applied_20[voqs_seg_mask, 19] = pre_lh_seg[voqs_seg_mask]
                m33_gen_phys[js0:js1, :20] = applied_20
                if delta_33_src is not None:
                    _apply_optb_safe_source_delta(
                        pre_seg_m33,
                        m33_gen_phys[js0:js1],
                        delta_33_src,
                        env,
                        guard_scale,
                        raw_f0_50[js0:js1],
                        v_in_50[js0:js1],
                        M33_MIN,
                        M33_MAX,
                        allow_source=(not bool(job["has_expl_phon"])),
                        vo_locked_seg=vo_locked_all_50[js0:js1],
                        pr_locked_seg=pr_locked_all_50[js0:js1],
                    )
                if job["has_atr_rtr"]:
                    lh_d = (env * np.float32(guard_scale) * delta_20[19]).astype(np.float32)
                    if voqs_seg_mask is not None and np.any(voqs_seg_mask):
                        lh_d[voqs_seg_mask] = np.float32(0.0)
                    phase3_lh_base_50[js0:js1] = pre_lh_seg
                    phase3_lh_delta_50[js0:js1] = lh_d

            # OptB Consonant & unt Middle Chinese ATR/RTR layered delta + CV carryover tail.
            for cjob in phase3_cons_atr_rtr_jobs:
                cl_spans = cjob["cl_spans"]
                rel_spans = cjob["rel_spans"]
                ref_f = min(n_50 - 1, max(0, int(rel_spans[0][0] if rel_spans else cl_spans[0][0])))
                d_cl, d_rel, d_tail, tail_w, is_son = _compute_optb_cons_atr_rtr_deltas(
                    m33_gen_phys[ref_f], str(cjob["base"]), bool(cjob["is_atr"]),
                )

                # 1. Closure spans (orthogonal pharyngeal/larynx only for coronal/dorsal stops).
                cl_end_max = max((cs1 for _, cs1 in cl_spans), default=0)
                cons_end_max = cl_end_max
                for cs0, cs1 in cl_spans:
                    if cs1 <= cs0:
                        continue
                    pre_cl = m33_gen_phys[cs0:cs1].copy()
                    pre_lh_cl = pre_cl[:, 19].copy()
                    cand_cl20 = np.clip(pre_cl[:, :20] + d_cl[None, :20], M33_MIN[:20], M33_MAX[:20]).astype(np.float32)
                    voqs_cl = voqs_s14_mask[cs0:cs1] if voqs_s14_mask is not None else None
                    if voqs_cl is not None and np.any(voqs_cl):
                        cand_cl20[voqs_cl, 19] = pre_lh_cl[voqs_cl]
                    m33_gen_phys[cs0:cs1, :20] = cand_cl20
                    lh_cl_d = np.full(cs1 - cs0, d_cl[19], dtype=np.float32)
                    if voqs_cl is not None and np.any(voqs_cl):
                        lh_cl_d[voqs_cl] = np.float32(0.0)
                    phase3_lh_base_50[cs0:cs1] = pre_lh_cl
                    phase3_lh_delta_50[cs0:cs1] = lh_cl_d

                # 2. Release / aspiration / fricative / sonorant spans with dual pharynx/oral-slit area guard.
                if rel_spans:
                    rs0 = max(0, min(s0 for s0, _ in rel_spans))
                    if cl_spans:
                        # Sub-20ms releases mapped back onto the trailing closure frame must not double-stack over d_cl.
                        rs0 = max(rs0, cl_end_max)
                    rs1 = min(n_50, max(s1 for _, s1 in rel_spans))
                    if rs1 > rs0:
                        cons_end_max = max(cons_end_max, rs1)
                        pre_rel = m33_gen_phys[rs0:rs1].copy()
                        env_rel = np.ones(rs1 - rs0, dtype=np.float32)
                        rel_scale = 1.0
                        if LOCAL_MODEL_MANAGER is None or LOCAL_MODEL_MANAGER.is_enabled("Tract2Area-Proxy"):
                            try:
                                ba6_r = predict_area(normalize_m33(pre_rel)[:, :20])
                                z4_fl = np.minimum(np.float32(0.20), ba6_r[:, 4])
                                oral_b = np.min(ba6_r[:, :4], axis=-1)
                                oral_fl = np.where(oral_b < np.float32(0.20), oral_b * np.float32(0.72), np.float32(0.16))

                                def _rel_ok(scale: float) -> bool:
                                    c33 = pre_rel.copy()
                                    c33[:, :20] = np.clip(
                                        pre_rel[:, :20] + np.float32(scale) * d_rel[None, :20],
                                        M33_MIN[:20],
                                        M33_MAX[:20],
                                    )
                                    ca = predict_area(normalize_m33(c33)[:, :20])
                                    return bool(
                                        np.all(ca[:, 4] >= z4_fl - np.float32(1e-4))
                                        and np.all(np.min(ca[:, :4], axis=-1) >= oral_fl - np.float32(1e-4))
                                    )

                                if not _rel_ok(1.0):
                                    lo_r, hi_r = 0.0, 1.0
                                    for _ in range(7):
                                        mid_r = 0.5 * (lo_r + hi_r)
                                        if _rel_ok(mid_r):
                                            lo_r = mid_r
                                        else:
                                            hi_r = mid_r
                                    rel_scale = lo_r
                            except Exception:
                                pass

                        pre_lh_rel = pre_rel[:, 19].copy()
                        cand_rel20 = np.clip(
                            pre_rel[:, :20] + np.float32(rel_scale) * d_rel[None, :20],
                            M33_MIN[:20],
                            M33_MAX[:20],
                        ).astype(np.float32)
                        voqs_rel = voqs_s14_mask[rs0:rs1] if voqs_s14_mask is not None else None
                        if voqs_rel is not None and np.any(voqs_rel):
                            cand_rel20[voqs_rel, 19] = pre_lh_rel[voqs_rel]
                        m33_gen_phys[rs0:rs1, :20] = cand_rel20
                        _apply_optb_safe_source_delta(
                            pre_rel,
                            m33_gen_phys[rs0:rs1],
                            d_rel,
                            env_rel,
                            rel_scale,
                            raw_f0_50[rs0:rs1],
                            v_in_50[rs0:rs1],
                            M33_MIN,
                            M33_MAX,
                            allow_source=(is_son and (not bool(cjob["has_expl_phon"]))),
                            vo_locked_seg=vo_locked_all_50[rs0:rs1],
                            pr_locked_seg=pr_locked_all_50[rs0:rs1],
                        )
                        lh_rel_d = np.full(rs1 - rs0, rel_scale * float(d_rel[19]), dtype=np.float32)
                        if voqs_rel is not None and np.any(voqs_rel):
                            lh_rel_d[voqs_rel] = np.float32(0.0)
                        phase3_lh_base_50[rs0:rs1] = pre_lh_rel
                        phase3_lh_delta_50[rs0:rs1] = lh_rel_d

                # 3. CV carryover tail into immediately following unmarked voiced vowel (<= 3 frames & <= 45% dur).
                nxt_g_idx = int(cjob["group_idx"]) + 1
                if nxt_g_idx < len(phone_groups) and nxt_g_idx < len(group_frame_bounds):
                    nxt_group = phone_groups[nxt_g_idx]
                    nxt_seg = nxt_group[0][0]
                    if (
                        len(nxt_group) == 1
                        and (not nxt_seg.is_sil)
                        and (not nxt_seg.is_closure)
                        and bool(nxt_seg.is_voiced)
                    ):
                        nxt_ipa_lk = canonicalize_ipa_lookup(nxt_seg.ipa)
                        nxt_nfd = _decompose_precomposed_ipa(canonicalize_affricate_ipa(nxt_ipa_lk))
                        if not any(ch in _M33_ATR_RTR_DIACRITICS for ch in nxt_nfd):
                            nxt_val = validate_ipa_diacritics(nxt_nfd)
                            nxt_info = _classify_ipa_for_diacritics(str(nxt_val["base"]))
                            if str(nxt_info.get("kind", "")) == "vowel":
                                v_g0, v_g1 = group_frame_bounds[nxt_g_idx]
                                v_frames = max(1, v_g1 - v_g0)
                                n_t = min(len(tail_w), max(1, int(v_frames * 0.45)))
                                tv0 = max(0, v_g0, cons_end_max)
                                tv1 = min(n_50, v_g1, tv0 + n_t)
                                if tv1 > tv0:
                                    s_idx_t = sample[tv0:tv1]
                                    tail_blocked = (
                                        bool(np.any(locks[s_idx_t, :17] > 1e-3))
                                        or bool(np.any(custom_span_200[s_idx_t]))
                                        or bool(np.any(protected_weights[s_idx_t] > 1e-3))
                                        or bool(np.any(reference_covered_200[s_idx_t]))
                                        or bool(
                                            reference_inpaint
                                            and keep_ref_200 is not None
                                            and np.any(keep_ref_200[s_idx_t] >= 0.99)
                                        )
                                        or bool(np.any(manual_root_50[tv0:tv1]))
                                        or bool(np.any(lh_active_50[tv0:tv1]))
                                    )
                                    if not tail_blocked:
                                        pre_tail = m33_gen_phys[tv0:tv1].copy()
                                        env_t = np.asarray(tail_w[: (tv1 - tv0)], dtype=np.float32)
                                        t_scale = 1.0
                                        if LOCAL_MODEL_MANAGER is None or LOCAL_MODEL_MANAGER.is_enabled("Tract2Area-Proxy"):
                                            try:
                                                ba6_t = predict_area(normalize_m33(pre_tail)[:, :20])
                                                fl_t = np.minimum(np.float32(0.20), np.min(ba6_t[:, :5], axis=-1))

                                                def _tail_ok(scale: float) -> bool:
                                                    c33 = pre_tail.copy()
                                                    c33[:, :20] = np.clip(
                                                        pre_tail[:, :20]
                                                        + (env_t[:, None] * np.float32(scale)) * d_tail[None, :20],
                                                        M33_MIN[:20],
                                                        M33_MAX[:20],
                                                    )
                                                    ca = predict_area(normalize_m33(c33)[:, :20])
                                                    return bool(np.all(np.min(ca[:, :5], axis=-1) >= fl_t - np.float32(1e-4)))

                                                if not _tail_ok(1.0):
                                                    lo_t, hi_t = 0.0, 1.0
                                                    for _ in range(7):
                                                        mid_t = 0.5 * (lo_t + hi_t)
                                                        if _tail_ok(mid_t):
                                                            lo_t = mid_t
                                                        else:
                                                            hi_t = mid_t
                                                    t_scale = lo_t
                                            except Exception:
                                                pass

                                        pre_lh_t = pre_tail[:, 19].copy()
                                        cand_t20 = np.clip(
                                            pre_tail[:, :20]
                                            + (env_t[:, None] * np.float32(t_scale)) * d_tail[None, :20],
                                            M33_MIN[:20],
                                            M33_MAX[:20],
                                        ).astype(np.float32)
                                        voqs_t = voqs_s14_mask[tv0:tv1] if voqs_s14_mask is not None else None
                                        if voqs_t is not None and np.any(voqs_t):
                                            cand_t20[voqs_t, 19] = pre_lh_t[voqs_t]
                                        m33_gen_phys[tv0:tv1, :20] = cand_t20
                                        nxt_has_expl_phon = any(
                                            ch in _M33_EXPLICIT_PHONATION_FOR_SRC_SKIP for ch in nxt_nfd
                                        )
                                        _apply_optb_safe_source_delta(
                                            pre_tail,
                                            m33_gen_phys[tv0:tv1],
                                            d_tail,
                                            env_t,
                                            t_scale,
                                            raw_f0_50[tv0:tv1],
                                            v_in_50[tv0:tv1],
                                            M33_MIN,
                                            M33_MAX,
                                            allow_source=(not bool(cjob["has_expl_phon"])) and (not nxt_has_expl_phon),
                                            vo_locked_seg=vo_locked_all_50[tv0:tv1],
                                            pr_locked_seg=pr_locked_all_50[tv0:tv1],
                                        )
                                        lh_t_d = (env_t * np.float32(t_scale) * d_tail[19]).astype(np.float32)
                                        if voqs_t is not None and np.any(voqs_t):
                                            lh_t_d[voqs_t] = np.float32(0.0)
                                        phase3_lh_base_50[tv0:tv1] = pre_lh_t
                                        phase3_lh_delta_50[tv0:tv1] = lh_t_d
        # 3-phase Voiced Aspiration refinement (closure -> murmured release/aspiration -> CV vowel-onset carryover):
        # Keeps true voiced closures clean (bʱ/dʱ/ɡʱ/bʰ/dʰ/ɡʰ/dʑʱ), Wu-style closures voiceless (pʱ/b̥ʱ),
        # delivers calibrated V5 breathy murmur on release/aspiration, and carries breathiness smoothly
        # 40-60 ms into the following unmarked vowel/sonorant (with optional speech-only mild F0 onset dip).
        if voiced_asp_jobs:
            from kf_ipa_synth.phonetics import _classify_ipa_for_diacritics, _decompose_precomposed_ipa

            va_vo_lk_50 = vo_lk_50 > 1e-3
            va_pr_lk_50 = pr_lk_50 > 1e-3
            va_ref_50 = reference_covered_200[sample] | anchor_50
            va_allow_f0_dip = (not bool(payload.get("pitch_authored", False))) and (not bool(payload.get("is_singing", False)))
            va_carry_sonorants = frozenset({"j", "w", "ɥ", "l", "ɭ", "ʎ", "ɹ", "ɻ", "r", "ʋ", "ɰ"})

            for vajob in voiced_asp_jobs:
                cl_spans = vajob["cl_spans"]
                rel_spans = vajob["rel_spans"]
                asp_spans = vajob["asp_spans"]
                is_true_voiced = bool(vajob["is_true_voiced"])
                is_affric_va = bool(vajob["is_affricate"])
                has_sep_ra = bool(vajob["has_sep_rel_and_asp"])
                cons_end_max = 0

                # Phase 1: Clean closure bar (no premature breathy noise / flutter contamination)
                for cs0, cs1 in cl_spans:
                    if cs1 <= cs0:
                        continue
                    cons_end_max = max(cons_end_max, cs1)
                    ok_cl = (~va_vo_lk_50[cs0:cs1]) & (~va_ref_50[cs0:cs1])
                    if not np.any(ok_cl):
                        continue
                    sl = slice(cs0, cs1)
                    if is_true_voiced:
                        m33_gen_phys[sl, 21] = np.where(ok_cl, np.minimum(m33_gen_phys[sl, 21], np.float32(0.052)), m33_gen_phys[sl, 21])
                        m33_gen_phys[sl, 22] = np.where(ok_cl, np.minimum(m33_gen_phys[sl, 22], np.float32(0.052)), m33_gen_phys[sl, 22])
                        m33_gen_phys[sl, 23] = np.where(ok_cl, np.minimum(m33_gen_phys[sl, 23], np.float32(0.024)), m33_gen_phys[sl, 23])
                        m33_gen_phys[sl, 25] = np.where(ok_cl, np.maximum(m33_gen_phys[sl, 25], np.float32(0.56)), m33_gen_phys[sl, 25])
                        m33_gen_phys[sl, 26] = np.where(ok_cl, np.minimum(m33_gen_phys[sl, 26], np.float32(3.5)), m33_gen_phys[sl, 26])
                        m33_gen_phys[sl, 30] = np.where(ok_cl, np.minimum(m33_gen_phys[sl, 30], np.float32(0.045)), m33_gen_phys[sl, 30])
                        m33_gen_phys[sl, 32] = np.where(ok_cl, np.minimum(m33_gen_phys[sl, 32], np.float32(1.2)), m33_gen_phys[sl, 32])
                    else:
                        m33_gen_phys[sl, 25] = np.where(ok_cl, np.minimum(m33_gen_phys[sl, 25], np.float32(-0.08)), m33_gen_phys[sl, 25])
                        m33_gen_phys[sl, 26] = np.where(ok_cl, np.minimum(m33_gen_phys[sl, 26], np.float32(2.5)), m33_gen_phys[sl, 26])
                        m33_gen_phys[sl, 30] = np.where(ok_cl, np.minimum(m33_gen_phys[sl, 30], np.float32(0.04)), m33_gen_phys[sl, 30])
                        m33_gen_phys[sl, 32] = np.where(ok_cl, np.minimum(m33_gen_phys[sl, 32], np.float32(0.8)), m33_gen_phys[sl, 32])

                # Phase 2: Calibrated breathy murmur on release & aspiration
                cl_end_max = max((cs1 for _, cs1 in cl_spans), default=0)
                phase2_specs = []
                for rs0, rs1 in rel_spans:
                    rs0_eff = max(rs0, cl_end_max) if (cl_spans and rs1 > cl_end_max) else rs0
                    if rs1 <= rs0_eff:
                        continue
                    cons_end_max = max(cons_end_max, rs1)
                    if is_affric_va and has_sep_ra:
                        phase2_specs.append((rs0_eff, rs1, _CALIBRATED_VOICED_ASP_AFFRIC_REL_SOURCE13, np.float32(0.82)))
                    elif is_true_voiced or (not has_sep_ra):
                        phase2_specs.append((rs0_eff, rs1, _CALIBRATED_VOICED_ASP_SOURCE13, np.float32(0.88)))
                for as0, as1 in asp_spans:
                    as0_eff = max(as0, cl_end_max) if (cl_spans and as1 > cl_end_max) else as0
                    if as1 <= as0_eff:
                        continue
                    cons_end_max = max(cons_end_max, as1)
                    phase2_specs.append((as0_eff, as1, _CALIBRATED_VOICED_ASP_SOURCE13, np.float32(0.90)))

                for ps0, ps1, tgt13, blend_w in phase2_specs:
                    ok_p = (~va_vo_lk_50[ps0:ps1]) & (~va_ref_50[ps0:ps1])
                    if not np.any(ok_p):
                        continue
                    sl = slice(ps0, ps1)
                    w_vec = np.where(ok_p, blend_w, np.float32(0.0))[:, None]
                    m33_gen_phys[sl, 21:33] = (np.float32(1.0) - w_vec) * m33_gen_phys[sl, 21:33] + w_vec * tgt13[None, 1:]
                    ok_pr = ok_p & (~va_pr_lk_50[sl])
                    if np.any(ok_pr):
                        pr_floor = np.float32(float(tgt13[0]))
                        m33_gen_phys[sl, 20] = np.where(ok_pr, np.maximum(m33_gen_phys[sl, 20], pr_floor), m33_gen_phys[sl, 20])
                    lh_ok = ok_p & (~lh_active_50[sl]) & (~voqs_s14_mask[sl] if voqs_s14_mask is not None else True)
                    if np.any(lh_ok):
                        pre_lh_p = m33_gen_phys[sl, 19].copy()
                        d_lh_p = np.where(lh_ok, np.float32(-0.10), np.float32(0.0))
                        m33_gen_phys[sl, 19] = np.clip(pre_lh_p + d_lh_p, M33_MIN[19], M33_MAX[19])
                        has_prev_d = np.abs(phase3_lh_delta_50[sl]) > 1e-6
                        phase3_lh_base_50[sl] = np.where(has_prev_d, phase3_lh_base_50[sl], pre_lh_p)
                        phase3_lh_delta_50[sl] = phase3_lh_delta_50[sl] + d_lh_p

                # Phase 3: Decaying breathy carryover (40-60 ms) into immediately following unmarked vowel/sonorant
                nxt_g_idx = int(vajob["group_idx"]) + 1
                if nxt_g_idx < len(phone_groups) and nxt_g_idx < len(group_frame_bounds):
                    nxt_group = phone_groups[nxt_g_idx]
                    nxt_seg = nxt_group[0][0]
                    if (
                        len(nxt_group) == 1
                        and (not nxt_seg.is_sil)
                        and (not nxt_seg.is_closure)
                        and bool(nxt_seg.is_voiced)
                    ):
                        nxt_ipa_lk = canonicalize_ipa_lookup(nxt_seg.ipa)
                        nxt_nfd = _decompose_precomposed_ipa(canonicalize_affricate_ipa(nxt_ipa_lk))
                        if not any(ch in _M33_EXPLICIT_PHONATION_FOR_SRC_SKIP for ch in nxt_nfd):
                            nxt_val = validate_ipa_diacritics(nxt_nfd)
                            nxt_base = str(nxt_val["base"])
                            nxt_info = _classify_ipa_for_diacritics(nxt_base)
                            is_carry_target = (str(nxt_info.get("kind", "")) == "vowel") or (nxt_base in va_carry_sonorants)
                            if is_carry_target:
                                v_g0, v_g1 = group_frame_bounds[nxt_g_idx]
                                v_frames = max(1, v_g1 - v_g0)
                                n_t = min(3, max(1, int(round(v_frames * 0.45))))
                                tv0 = max(0, v_g0, cons_end_max)
                                tv1 = min(n_50, v_g1, tv0 + n_t)
                                if tv1 > tv0:
                                    sl_t = slice(tv0, tv1)
                                    ok_t = (~va_vo_lk_50[sl_t]) & (~va_ref_50[sl_t])
                                    if np.any(ok_t):
                                        env_t = np.asarray((0.76, 0.44, 0.18)[: (tv1 - tv0)], dtype=np.float32)
                                        w_t = np.where(ok_t, env_t, np.float32(0.0))
                                        m33_gen_phys[sl_t, 21:33] = (
                                            (np.float32(1.0) - w_t[:, None]) * m33_gen_phys[sl_t, 21:33]
                                            + w_t[:, None] * _CALIBRATED_VOICED_ASP_CARRYOVER_SOURCE13[None, 1:]
                                        )
                                        ok_pr_t = ok_t & (~va_pr_lk_50[sl_t])
                                        if np.any(ok_pr_t):
                                            pr_tgt_t = (
                                                (np.float32(1.0) - w_t) * m33_gen_phys[sl_t, 20]
                                                + w_t * np.float32(_CALIBRATED_VOICED_ASP_CARRYOVER_SOURCE13[0])
                                            )
                                            m33_gen_phys[sl_t, 20] = np.where(
                                                ok_pr_t,
                                                np.maximum(m33_gen_phys[sl_t, 20], pr_tgt_t),
                                                m33_gen_phys[sl_t, 20],
                                            )
                                        lh_ok_t = ok_t & (~lh_active_50[sl_t]) & (~voqs_s14_mask[sl_t] if voqs_s14_mask is not None else True)
                                        if np.any(lh_ok_t):
                                            pre_lh_t = m33_gen_phys[sl_t, 19].copy()
                                            d_lh_t = np.where(lh_ok_t, np.float32(-0.08) * env_t, np.float32(0.0))
                                            m33_gen_phys[sl_t, 19] = np.clip(pre_lh_t + d_lh_t, M33_MIN[19], M33_MAX[19])
                                            has_prev_dt = np.abs(phase3_lh_delta_50[sl_t]) > 1e-6
                                            phase3_lh_base_50[sl_t] = np.where(has_prev_dt, phase3_lh_base_50[sl_t], pre_lh_t)
                                            phase3_lh_delta_50[sl_t] = phase3_lh_delta_50[sl_t] + d_lh_t
                                        if va_allow_f0_dip:
                                            dip_env = np.asarray((0.85, 0.45, 0.15)[: (tv1 - tv0)], dtype=np.float32)
                                            dip_st = np.where(ok_t, np.float32(-0.95) * dip_env, np.float32(0.0))
                                            voiced_asp_f0_st_50[sl_t] = np.minimum(voiced_asp_f0_st_50[sl_t], dip_st)

        # Singing voiceless obstruent aerodynamics:
        # 1) Scale unlocked unaspirated stop/affricate releases proportionally by dynamic ratio (keeping
        #    quiet `p/pp` notes crisp without pushing over V5's ~900 Pa cliff).
        # 2) Preserve quiet-note aerodynamic lift (`p/pp < 780 Pa`) on steady fricatives/aspirates.
        if singing_obstr_scale_mask_50 is not None and np.any(singing_obstr_scale_mask_50):
            s_mask = singing_obstr_scale_mask_50 & (~anchor_50)
            if np.any(s_mask):
                dyn_r = np.clip((raw[sample[s_mask], 18] / 10.0) / 800.0, 0.96, 1.12).astype(np.float32)
                scaled_pr = m33_gen_phys[s_mask, 20] * dyn_r
                m33_gen_phys[s_mask, 20] = np.clip(
                    scaled_pr,
                    M33_MIN[20],
                    np.minimum(M33_MAX[20], np.maximum(m33_gen_phys[s_mask, 20], np.float32(890.0))),
                )
        if np.any(singing_quiet_lift_mask_50):
            q_mask = singing_quiet_lift_mask_50 & (~anchor_50)
            if np.any(q_mask):
                m33_gen_phys[q_mask, 20] = np.maximum(m33_gen_phys[q_mask, 20], raw_m33_phys_50[q_mask, 20])
                singing_obstr_scale_mask_50 = singing_obstr_scale_mask_50 | q_mask

        # Keep `tɕʰ` aspiration tail clearly aspirated (distinguishing `qi` from unaspirated `ji`)
        # without pushing PR past V5's female >900 Pa resonance cliff or altering `tɕ`/`ɕ` tract geometry.
        if alveolopalatal_jobs:
            ap_vo_lk_50 = vo_lk_50 > 1e-3
            ap_ref_50 = reference_covered_200[sample] | anchor_50
            for apj in alveolopalatal_jobs:
                if str(apj["kind"]) != "tɕʰ":
                    continue
                for as0, as1 in apj["asp_spans"]:
                    if as1 <= as0:
                        continue
                    sl = slice(as0, as1)
                    ok_s = (~ap_vo_lk_50[sl]) & (~ap_ref_50[sl])
                    if np.any(ok_s):
                        m33_gen_phys[sl, 21] = np.where(ok_s, np.maximum(m33_gen_phys[sl, 21], np.float32(0.145)), m33_gen_phys[sl, 21])
                        m33_gen_phys[sl, 22] = np.where(ok_s, np.maximum(m33_gen_phys[sl, 22], np.float32(0.140)), m33_gen_phys[sl, 22])
                        m33_gen_phys[sl, 23] = np.where(ok_s, np.maximum(m33_gen_phys[sl, 23], np.float32(0.095)), m33_gen_phys[sl, 23])
                        m33_gen_phys[sl, 30] = np.where(ok_s, np.maximum(m33_gen_phys[sl, 30], np.float32(0.46)), m33_gen_phys[sl, 30])
                        m33_gen_phys[sl, 31] = np.where(ok_s, np.maximum(m33_gen_phys[sl, 31], np.float32(0.06)), m33_gen_phys[sl, 31])
                        m33_gen_phys[sl, 20] = np.where(
                            ok_s,
                            np.clip(np.maximum(m33_gen_phys[sl, 20], np.float32(840.0)), M33_MIN[20], np.float32(885.0)),
                            m33_gen_phys[sl, 20],
                        )

        # Keep unpinned voiceless ref-dynamic stop/affricate releases & aspirations (e.g. cʰ, kxʰ, t̪ʰ, p͆f͆ʰ)
        # safely below the female >900 Pa V5 resonance cliff even when IPA2Tract-Lite predicts an overshoot residual.
        unv_pr_guard = unv_dyn_pr_cap_50 & (pr_lk_50 <= 1e-3) & (vo_lk_50 <= 1e-3) & (~anchor_50)
        if np.any(unv_pr_guard):
            m33_gen_phys[unv_pr_guard, 20] = np.minimum(m33_gen_phys[unv_pr_guard, 20], np.float32(890.0))
        fv_aspg_guard = (fv_post_aspg_50 > 1e-3) & (vo_lk_50 <= 1e-3) & (~anchor_50)
        if np.any(fv_aspg_guard):
            m33_gen_phys[fv_aspg_guard, 30] = np.maximum(m33_gen_phys[fv_aspg_guard, 30], fv_post_aspg_50[fv_aspg_guard])
            m33_gen_phys[fv_aspg_guard, 23] = np.maximum(m33_gen_phys[fv_aspg_guard, 23], np.float32(0.062))
            m33_gen_phys[fv_aspg_guard, 5] = np.maximum(m33_gen_phys[fv_aspg_guard, 5], np.float32(0.36))
        generated = m33_phys_to_m27_dpa(m33_gen_phys, raw[sample, 17]).astype(np.float64)
    else:
        cond, base, w_mask_50, _ = build_condition_from_segments(
            segments, len(f0), f0, lambda seg: targets[id(seg)], mask_override=mask_override, phon_dim=ipa_phon_dim,
        )
        # Mirror short-pause coarticulation bridge (<= 145 ms) onto the 26D Web baseline.
        frame_t50_26 = centers / float(hz)
        for seg_idx, seg in enumerate(segments):
            if not seg.is_sil or seg_idx == 0 or seg_idx == len(segments) - 1 or seg.duration > 0.145:
                continue
            s_idxs = np.flatnonzero((frame_t50_26 >= seg.start_sec) & (frame_t50_26 < seg.end_sec))
            if s_idxs.size == 0:
                continue
            s0, s1 = int(s_idxs[0]), int(s_idxs[-1]) + 1
            if s0 <= 0 or s1 >= len(base):
                continue
            u = np.linspace(1.0 / (s1 - s0 + 1), (s1 - s0) / (s1 - s0 + 1), s1 - s0, dtype=np.float32)
            w = (0.5 * (1.0 - np.cos(np.pi * u)))[:, None]
            glide_17 = (1.0 - w) * base[s0 - 1 : s0, :17] + w * base[s1 : s1 + 1, :17]
            unlocked = w_mask_50[s0:s1, :17] < 0.05
            base[s0:s1, :17] = np.where(unlocked, glide_17, base[s0:s1, :17])
            cond[s0:s1, :17] = np.where(unlocked, glide_17, cond[s0:s1, :17])
        if reference_inpaint and keep_ref_200 is not None:
            keep_ref_50 = keep_ref_200[sample]
            ref_kf26_50 = np.clip(np.delete(normalized[sample], 17, axis=1), -1.0, 1.0).astype(np.float32)
            g_pose_50 = np.where(w_mask_50 > 1e-6, cond[:, 26:52] / np.maximum(w_mask_50, 1e-6), base).astype(np.float32)
            w_inpaint = w_mask_50.copy()
            anchor_50 = keep_ref_50 >= 0.99
            buffer_50 = (keep_ref_50 > 1e-3) & (~anchor_50)
            if np.any(anchor_50):
                g_pose_50[anchor_50] = ref_kf26_50[anchor_50]
                w_inpaint[anchor_50] = 1.0
            if np.any(buffer_50):
                w_inpaint[buffer_50] = 0.0
            base = compute_async_baseline_50hz(g_pose_50, w_inpaint)
            cond[:, :26] = base
            cond[:, 26:52] = g_pose_50 * w_inpaint
            cond[:, 52:78] = w_inpaint
        with _INFER_LOCK:
            output_26 = predict_ipa2tract(
                cond,
                base,
                alpha=1.0,
                articulation_spans=payload.get("articulation_spans") if isinstance(payload.get("articulation_spans"), list) else None,
                step_hz=int(hz),
            )
        generated = denormalize_m27(kf26_and_f0_to_m27(output_26, f0))
    generated = _enforce_release_modes_50hz(generated, segments, roles, centers / hz)
    seal_velic_200 = oral_stop_velic_200 & (~bell_vo_override_200) & (locks[:, 7] <= 1e-3) & (~reference_covered_200)
    if reference_inpaint and keep_ref_200 is not None:
        seal_velic_200 &= keep_ref_200 < 0.99
    if ipa_cond_dim in (104, 108):
        seal_w_200 = _smooth_velic_seal_weights(seal_velic_200, nasal_mask_200, silence_mask_200)
    else:
        seal_w_200 = seal_velic_200.astype(np.float64)
    seal_w_50 = seal_w_200[sample]
    if np.any(seal_w_50 > 1e-4):
        generated[:, 7] = generated[:, 7] + seal_w_50 * (np.minimum(generated[:, 7], -0.09) - generated[:, 7])

    leading_sil_sec = 0.0
    for seg in segments:
        if seg.is_sil:
            leading_sil_sec += seg.duration
        else:
            break

    eff_locks_50 = locks[sample].copy()
    if singing_obstr_scale_mask_50 is not None and np.any(singing_obstr_scale_mask_50):
        eff_locks_50[singing_obstr_scale_mask_50, 18] = 0.0
    rows_50 = _apply_locks(generated, raw[sample], eff_locks_50)
    rows_50[:, 17] = raw[sample, 17]
    zero_pr_50 = silence_mask_200[sample] | (raw[sample, 18] == 0)
    rows_50[zero_pr_50, 18] = 0.0

    if req_flutter > 0.0:
        rows_50[~zero_pr_50, 25] = np.maximum(rows_50[~zero_pr_50, 25], raw[sample, 25][~zero_pr_50])
    if req_shimmer > 0.0:
        rows_50[~zero_pr_50, 26] = np.maximum(rows_50[~zero_pr_50, 26], raw[sample, 26][~zero_pr_50])

    if payload.get("synth_mode", "physical") == "physical":
        rows_200 = qta_filter_m27_50_to_200(generated)[:size]
    else:
        from m33_qta_baseline import qta_filter_m27_anim_50_to_200
        rows_200 = qta_filter_m27_anim_50_to_200(generated, target_n200=size)
    rows_200_pre_unrel = _apply_soft_onset_200hz(rows_200, leading_sil_sec)
    rows_200 = _apply_unreleased_zero_pressure_200hz(
        rows_200_pre_unrel, segments, roles,
    )
    unrel_mod_200 = (
        (np.abs(rows_200[:, 18] - rows_200_pre_unrel[:, 18]) > 1e-3)
        | (np.abs(rows_200[:, 23] - rows_200_pre_unrel[:, 23]) > 1e-3)
    )
    rows_200 = _apply_locks(rows_200, raw, locks)
    apply_articulator_targets(rows_200, articulation_targets, raised_cosine_bell, predict_area)
    for target in articulation_targets:
        frame_mask = (sample >= target.start) & (sample < target.end)
        rows_50[frame_mask, :17] = rows_200[sample[frame_mask], :17]
    lateral_50 = lateral_frames[sample]
    if np.any(lateral_frames):
        # Preserve the planned oral hold or release after the model predicts coarticulation.
        rows_200[np.ix_(lateral_frames, _LATERAL_TRACT_COLS)] = raw[np.ix_(lateral_frames, _LATERAL_TRACT_COLS)]
        rows_50[np.ix_(lateral_50, _LATERAL_TRACT_COLS)] = rows_200[np.ix_(sample[lateral_50], _LATERAL_TRACT_COLS)]
    zero_pr_200 = silence_mask_200 | (raw[:, 18] == 0)
    rows_200[zero_pr_200, 18] = 0.0

    # Smooth aerodynamic pause-edge tapering (eliminate "戛然而止" pressure cliffs across silence gaps).
    # Excludes hard stop bursts/closures/unreleased marks, locked frames, and reference-inpaint frames,
    # while allowing gentle aerodynamic decay on pre-pausal `aspiration` spans!
    breathy_tail_50 = np.zeros(len(sample), dtype=bool)
    breathy_voicing_50 = np.zeros(len(sample), dtype=np.float32)
    stop_phases = {"closure", "release", "nasal_release", "lateral_release"}
    non_sil_bounds: List[Tuple[int, int, str, str, bool]] = []
    for sp in spans:
        sa = int(sp["start_frame"])
        sb = int(sp["end_frame"])
        ph = str(sp.get("phase", "normal"))
        sym = str(sp.get("ipa", ""))
        if ph == "silence" or sym == "sil" or sb <= sa:
            continue
        non_sil_bounds.append((sa, sb, ph, sym, bool(sp.get("voiced", True))))

    def _find_prev_span(sil_a: int):
        best = None
        for item in non_sil_bounds:
            if item[1] <= sil_a:
                best = item
            elif item[0] < sil_a < item[1]:
                return item
        return best

    def _find_next_span(sil_b: int):
        for item in non_sil_bounds:
            if item[0] >= sil_b:
                return item
        return None

    sil_runs: List[Tuple[int, int]] = []
    cur_idx = 0
    while cur_idx < size:
        if zero_pr_200[cur_idx]:
            end_idx = cur_idx + 1
            while end_idx < size and zero_pr_200[end_idx]:
                end_idx += 1
            sil_runs.append((cur_idx, end_idx))
            cur_idx = end_idx
        else:
            cur_idx += 1

    edge_taper_200 = np.zeros(size, dtype=bool)
    for sil_a, sil_b in sil_runs:
        is_short_internal = (sil_a > 0) and (sil_b < size) and ((sil_b - sil_a) <= 29)
        if sil_a > 0:
            prev_sp = _find_prev_span(sil_a)
            if prev_sp is not None:
                p_a, p_b, p_ph, p_sym, p_voiced = prev_sp
                prev_unlocked = not bool(np.any(locks[max(0, sil_a - 8) : sil_a, 18] > 0.5))
                prev_no_ref = not bool(np.any(reference_covered_200[max(0, sil_a - 8) : sil_a]))
                if (
                    p_ph not in stop_phases
                    and "\u031a" not in p_sym
                    and prev_unlocked
                    and prev_no_ref
                    and p_b > p_a
                ):
                    pre_pr = float(rows_200[sil_a - 1, 18])
                    if p_ph == "aspiration":
                        # Pre-pausal coda aspiration: smooth aerodynamic pressure decay across the trailing ~70%
                        # of the aspiration span down to a soft whisper edge so finish_synthesis never chops loud noise.
                        asp_len = max(1, sil_a - p_a)
                        fade_out = min(14, max(3, int(round(asp_len * 0.70))))
                        fade_out = min(fade_out, asp_len)
                        if fade_out >= 2 and sil_a - fade_out >= 0 and pre_pr > 30.0:
                            end_frac = 0.06
                            u_out = np.linspace(0.0, 1.0, fade_out, dtype=np.float64)
                            curve_out = 1.0 - (1.0 - end_frac) * (0.5 * (1.0 - np.cos(np.pi * u_out)))
                            rows_200[sil_a - fade_out : sil_a, 18] *= curve_out
                            edge_taper_200[sil_a - fade_out : sil_a] = True
                            if (sil_b - sil_a) >= 6 and not bool(np.any(locks[sil_a : sil_a + 2, 18] > 0.5)):
                                tail_n = 2
                                u_tail = np.linspace(1.0 / (tail_n + 1), 1.0, tail_n, dtype=np.float64)
                                tail_curve = end_frac * 0.5 * (1.0 + np.cos(np.pi * u_tail))
                                rows_200[sil_a : sil_a + tail_n, 18] = pre_pr * tail_curve
                                zero_pr_200[sil_a : sil_a + tail_n] = False
                                edge_taper_200[sil_a : sil_a + tail_n] = True
                    else:
                        fade_out = min(8, max(2, (sil_a - p_a) // 2))
                        if fade_out >= 2 and sil_a - fade_out >= 0 and pre_pr > 50.0:
                            end_frac = 0.26 if is_short_internal else 0.18
                            u_out = np.linspace(0.0, 1.0, fade_out, dtype=np.float64)
                            curve_out = 1.0 - (1.0 - end_frac) * (0.5 * (1.0 - np.cos(np.pi * u_out)))
                            rows_200[sil_a - fade_out : sil_a, 18] *= curve_out
                            edge_taper_200[sil_a - fade_out : sil_a] = True
                            if is_short_internal and (sil_b - sil_a) >= 8 and not bool(np.any(locks[sil_a : sil_a + 4, 18] > 0.5)):
                                tail_n = 4
                                u_tail = np.linspace(1.0 / (tail_n + 1), 1.0, tail_n, dtype=np.float64)
                                tail_curve = end_frac * 0.5 * (1.0 + np.cos(np.pi * u_tail))
                                rows_200[sil_a : sil_a + tail_n, 18] = pre_pr * tail_curve
                                zero_pr_200[sil_a : sil_a + tail_n] = False
                                edge_taper_200[sil_a : sil_a + tail_n] = True
                                if p_voiced:
                                    tail_50_mask = (sample >= sil_a) & (sample < sil_a + tail_n)
                                    breathy_tail_50 |= tail_50_mask
                                    breathy_voicing_50[tail_50_mask] = np.float32(0.28)
        if sil_a > 0 and sil_b < size:
            next_sp = _find_next_span(sil_b)
            if next_sp is not None:
                n_a, n_b, n_ph, _n_sym, n_voiced = next_sp
                next_unlocked = not bool(np.any(locks[sil_b : min(size, sil_b + 5), 18] > 0.5))
                next_no_ref = not bool(np.any(reference_covered_200[sil_b : min(size, sil_b + 5)]))
                if (
                    n_ph not in stop_phases
                    and n_voiced
                    and next_unlocked
                    and next_no_ref
                    and n_b > n_a
                ):
                    fade_in = min(5, max(2, (n_b - sil_b) // 2))
                    if fade_in >= 2 and sil_b + fade_in <= size:
                        u_in = np.linspace(0.0, 1.0, fade_in, dtype=np.float64)
                        curve_in = 0.28 + 0.72 * (0.5 * (1.0 - np.cos(np.pi * u_in)))
                        rows_200[sil_b : sil_b + fade_in, 18] *= curve_in
                        edge_taper_200[sil_b : sil_b + fade_in] = True

    zero_pr_50 = zero_pr_200[sample]
    rows_50[zero_pr_50, 18] = 0.0
    edge_50_sync = (edge_taper_200[sample]) & (~zero_pr_50)
    if np.any(edge_50_sync):
        rows_50[edge_50_sync, 18] = rows_200[sample[edge_50_sync], 18]
    unrel_50_sync = (unrel_mod_200[sample]) & (~zero_pr_50)
    if np.any(unrel_50_sync):
        rows_50[unrel_50_sync, 18] = rows_200[sample[unrel_50_sync], 18]
        rows_50[unrel_50_sync, 23] = rows_200[sample[unrel_50_sync], 23]

    # Seal unreleased coda glottal stop `ʔ` on exact 50 Hz centers (aligned with IPA2Tract-Lite
    # `frame_t50`) and 200 Hz physical/animation track: prevents open-tract voiceless glottal abduction
    # (`XB/XT/CA` flaring wide with ~800-1000 Pa subglottal pressure, including singing `pressure_locks`)
    # from synthesizing an audible `[h]` air-leak puff or glottal release burst.
    frame_t50_post = centers / float(hz)
    frame_t200_post = (np.arange(size, dtype=np.float64) + 0.5) / float(hz)
    coda_glot_50 = np.zeros(len(sample), dtype=bool)
    coda_glot_200 = np.zeros(size, dtype=bool)
    for idx_s, seg in enumerate(segments):
        if not _is_unreleased_coda_glottal_stop(segments, roles, idx_s):
            continue
        g_hit = (frame_t50_post >= seg.start_sec) & (frame_t50_post < seg.end_sec)
        if not np.any(g_hit):
            nearest = int(np.clip(np.round(0.5 * (seg.start_sec + seg.end_sec) * 50.0 - 0.5), 0, len(sample) - 1))
            if m33_unv_clean_50 is None or bool(m33_unv_clean_50[nearest]):
                g_hit[nearest] = True
        coda_glot_50 |= g_hit
        coda_glot_200 |= (frame_t200_post >= seg.start_sec) & (frame_t200_post < seg.end_sec)
    # Note: intentionally override syllable-level `pressure_locks` (locks[:, 18]) on unreleased coda `ʔ`
    # so arranger dynamic pressure envelopes never turn a glottal stop coda into an audible release burst.
    coda_glot_50 &= (
        (~zero_pr_50)
        & (locks[sample, 19:].max(axis=1) <= 1e-3)
        & (~reference_covered_200[sample])
    )
    coda_glot_200 &= (
        (~zero_pr_200)
        & (locks[:, 19:].max(axis=1) <= 1e-3)
        & (~reference_covered_200)
    )
    if reference_inpaint and keep_ref_200 is not None:
        coda_glot_50 &= keep_ref_200[sample] <= 1e-3
        coda_glot_200 &= keep_ref_200 <= 1e-3
    if voqs_s14_mask is not None and np.any(voqs_s14_mask):
        coda_glot_50 &= ~voqs_s14_mask
        voqs_s14_200 = np.repeat(voqs_s14_mask, 4)[:size]
        if len(voqs_s14_200) == size:
            coda_glot_200 &= ~voqs_s14_200
    if np.any(coda_glot_50):
        rows_50[coda_glot_50, 18] = 0.0
        rows_50[coda_glot_50, 19] = np.minimum(rows_50[coda_glot_50, 19], 0.045)
        rows_50[coda_glot_50, 20] = np.minimum(rows_50[coda_glot_50, 20], 0.045)
        rows_50[coda_glot_50, 21] = np.minimum(rows_50[coda_glot_50, 21], 0.015)
        rows_50[coda_glot_50, 23] = np.minimum(rows_50[coda_glot_50, 23], -0.04)
    if np.any(coda_glot_200):
        rows_200[coda_glot_200, 18] = 0.0
        rows_200[coda_glot_200, 19] = np.minimum(rows_200[coda_glot_200, 19], 0.045)
        rows_200[coda_glot_200, 20] = np.minimum(rows_200[coda_glot_200, 20], 0.045)
        rows_200[coda_glot_200, 21] = np.minimum(rows_200[coda_glot_200, 21], 0.015)
        rows_200[coda_glot_200, 23] = np.minimum(rows_200[coda_glot_200, 23], -0.04)

    if req_flutter > 0.0:
        rows_200[~zero_pr_200, 25] = np.maximum(rows_200[~zero_pr_200, 25], raw[~zero_pr_200, 25])
    if req_shimmer > 0.0:
        rows_200[~zero_pr_200, 26] = np.maximum(rows_200[~zero_pr_200, 26], raw[~zero_pr_200, 26])

    # T-21: Raised-cosine bell window superposition on 200 Hz & 50 Hz trajectories
    transient_locks = locks[sample] > 0
    transient_locks[np.ix_(lateral_50, _LATERAL_TRACT_COLS)] = True
    pre_bell_rows_200_17 = rows_200[:, :17].copy() if bell_overlays else None
    bell_applied_delta_17 = np.zeros((size, 17), dtype=np.float64)
    if bell_overlays:
        from kf_ipa_synth.m27_contract import M27_MAX, M27_MIN

        clip_min = M27_MIN.astype(np.float64).copy()
        clip_max = M27_MAX.astype(np.float64).copy()
        clip_min[17] = 1e-3
        clip_max[17] = np.inf
        for a, b, u0, parsed_edit, span_idx in bell_overlays:
            bell = raised_cosine_bell(b - a, u0)
            peak_abs = a + int(np.argmax(bell))
            inside = (sample >= a) & (sample < b)
            for col in parsed_edit["m27_target"].keys() | parsed_edit["m27_delta"].keys():
                transient_locks[inside, col] = True
            delta27 = np.zeros(27, dtype=np.float64)
            for m_col, val_pa in parsed_edit["m27_target"].items():
                native_val = val_pa * 10.0 if m_col == 18 else val_pa
                delta27[m_col] = native_val - float(rows_200[peak_abs, m_col])
            for m_col, dval_pa in parsed_edit["m27_delta"].items():
                native_d = dval_pa * 10.0 if m_col == 18 else dval_pa
                delta27[m_col] += native_d
                peak_native = float(rows_200[peak_abs, m_col]) + delta27[m_col]
                peak_ui = peak_native / 10.0 if m_col == 18 else peak_native
                if m_col == 17:
                    if not math.isfinite(peak_ui) or peak_ui <= 0.0:
                        safe_peak = round(peak_ui, 5) if math.isfinite(peak_ui) else _safe_value_repr(peak_ui)
                        raise AnnotationControlError(
                            positive_scalar_error(
                                f"articulation_spans[{span_idx}].pose_delta[F0]",
                                safe_peak,
                                "Hz",
                                f"微调峰值帧 F0 ({safe_peak}) 须为正有限值 (> 0 Hz)",
                            )
                        )
                else:
                    lo_ui = float(M27_MIN_PA[m_col])
                    hi_ui = float(M27_MAX_PA[m_col])
                    if not math.isfinite(peak_ui) or peak_ui < lo_ui - CONTROL_TOL or peak_ui > hi_ui + CONTROL_TOL:
                        safe_peak = round(peak_ui, 5) if math.isfinite(peak_ui) else _safe_value_repr(peak_ui)
                        raise AnnotationControlError(
                            out_of_range_error(
                                f"articulation_spans[{span_idx}].pose_delta[{M27_PARAM_NAMES[m_col]}]",
                                safe_peak,
                                lo_ui,
                                hi_ui,
                                M27_UNITS[m_col],
                                f"微调峰值帧 {M27_PARAM_NAMES[m_col]} ({safe_peak}) 超出合法范围 [{lo_ui}, {hi_ui}]",
                            )
                        )
            rows_200[a:b] = np.clip(rows_200[a:b] + bell[:, None] * delta27[None, :], clip_min, clip_max)
            if np.any(inside):
                rows_50[inside] = np.clip(
                    rows_50[inside] + bell[sample[inside] - a, None] * delta27[None, :],
                    clip_min,
                    clip_max,
                )
        rows_200[zero_pr_200, 18] = 0.0
        rows_50[zero_pr_50, 18] = 0.0
        if pre_bell_rows_200_17 is not None:
            bell_applied_delta_17 = rows_200[:, :17] - pre_bell_rows_200_17

    skip_v4_model_transient_overwrite = (
        ipa_cond_dim == 108
        and payload.get("synth_mode", "physical") != "physical"
        and not articulation_targets
        and not bell_overlays
        and not short_phase_targets
    )
    if not skip_v4_model_transient_overwrite:
        preserve_stop_transients(
            rows_50, rows_200, spans, 4, zero_pr_50, locks_50=transient_locks,
            short_targets=short_phase_targets, step_samples=samples_per_frame,
        )

    if protected_ipa:
        rows_200[:, :17] = _apply_locks(rows_200[:, :17], tract_arr[:, indices], protected_weights[:, None])
        prot_50 = protected_weights[sample] > 0
        if np.any(prot_50):
            rows_50[prot_50, :17] = rows_200[sample[prot_50], :17]
    # T-22: Physiological trill modulation on 200 Hz physical & 50 Hz neural control tracks
    trill_applied_delta_17 = np.zeros((size, 17), dtype=np.float64)
    if trill_spans:
        pre_trill_17 = rows_200[:, :17].copy()
        rows_200 = apply_trill_to_m27(rows_200, trill_spans, float(hz), modulate_aerodynamics_50hz=False)
        rows_50 = apply_trill_to_m27(rows_50, trill_spans, 50.0, modulate_aerodynamics_50hz=True)
        rows_200[zero_pr_200, 18] = 0.0
        rows_50[zero_pr_50, 18] = 0.0
        trill_applied_delta_17 = rows_200[:, :17] - pre_trill_17

    if references:
        apply_reference_trajectories(
            rows_200, references, (locks[:, 18] > 0) | zero_pr_200, locks[:, 19] > 0,
            silence_mask_200 | (protected_weights > 0),
        )
        ref_50 = reference_covered_200[sample] & ~(silence_mask_200[sample] | (protected_weights[sample] > 0))
        if np.any(ref_50):
            rows_50[ref_50, :17] = rows_200[sample[ref_50], :17]
            rows_50[ref_50, 18] = rows_200[sample[ref_50], 18]
            rows_50[ref_50, 19:] = rows_200[sample[ref_50], 19:]
            rows_50[zero_pr_50, 18] = 0.0

    if reference_inpaint and keep_ref_200 is not None:
        # Preserve untouched real human Vox2Tract-Lite frames verbatim and crossfade across the 50 ms collar.
        w200 = keep_ref_200[:, None]
        rows_200[:, :17] = rows_200[:, :17] * (1.0 - w200) + raw[:, :17] * w200
        rows_200[:, 18:] = rows_200[:, 18:] * (1.0 - w200) + raw[:, 18:] * w200
        w50 = keep_ref_200[sample, None]
        rows_50[:, :17] = rows_50[:, :17] * (1.0 - w50) + raw[sample, :17] * w50
        rows_50[:, 18:] = rows_50[:, 18:] * (1.0 - w50) + raw[sample, 18:] * w50
        rows_200[zero_pr_200, 18] = 0.0
        rows_50[zero_pr_50, 18] = 0.0

    if np.any(seal_w_200 > 1e-4):
        rows_200[:, 7] = rows_200[:, 7] + seal_w_200 * (np.minimum(rows_200[:, 7], -0.09) - rows_200[:, 7])
    if np.any(seal_w_50 > 1e-4):
        rows_50[:, 7] = rows_50[:, 7] + seal_w_50 * (np.minimum(rows_50[:, 7], -0.09) - rows_50[:, 7])
    for idx_s, seg in enumerate(segments):
        if roles[idx_s] != "nasal_release":
            continue
        nr_a = max(0, min(size, int(round(seg.start_sec * hz))))
        nr_b = max(nr_a, min(size, int(round(seg.end_sec * hz))))
        if nr_b > nr_a:
            nr_vo_ok = (locks[nr_a:nr_b, 7] <= 1e-3) & (~reference_covered_200[nr_a:nr_b])
            nr_vs_ok = (locks[nr_a:nr_b, 6] <= 1e-3) & (~reference_covered_200[nr_a:nr_b])
            rows_200[nr_a:nr_b, 7] = np.where(nr_vo_ok, np.maximum(rows_200[nr_a:nr_b, 7], 0.70), rows_200[nr_a:nr_b, 7])
            rows_200[nr_a:nr_b, 6] = np.where(nr_vs_ok, np.maximum(rows_200[nr_a:nr_b, 6], 0.85), rows_200[nr_a:nr_b, 6])
            nr_50_mask = (sample >= nr_a) & (sample < nr_b)
            if np.any(nr_50_mask):
                rows_50[nr_50_mask, 7] = np.where(
                    (locks[sample[nr_50_mask], 7] <= 1e-3) & (~reference_covered_200[sample[nr_50_mask]]),
                    np.maximum(rows_50[nr_50_mask, 7], 0.70),
                    rows_50[nr_50_mask, 7],
                )
                rows_50[nr_50_mask, 6] = np.where(
                    (locks[sample[nr_50_mask], 6] <= 1e-3) & (~reference_covered_200[sample[nr_50_mask]]),
                    np.maximum(rows_50[nr_50_mask, 6], 0.85),
                    rows_50[nr_50_mask, 6],
                )
        if idx_s > 0 and roles[idx_s - 1] == "closure":
            p_seg = segments[idx_s - 1]
            cl_a = max(0, min(size, int(round(p_seg.start_sec * hz))))
            cl_b = max(cl_a, min(size, int(round(p_seg.end_sec * hz))))
            if cl_b > cl_a:
                cl_vo_ok = (locks[cl_a:cl_b, 7] <= 1e-3) & (~reference_covered_200[cl_a:cl_b])
                rows_200[cl_a:cl_b, 7] = np.where(cl_vo_ok, np.minimum(rows_200[cl_a:cl_b, 7], -0.05), rows_200[cl_a:cl_b, 7])
                cl_50_mask = (sample >= cl_a) & (sample < cl_b)
                if np.any(cl_50_mask):
                    rows_50[cl_50_mask, 7] = np.where(
                        (locks[sample[cl_50_mask], 7] <= 1e-3) & (~reference_covered_200[sample[cl_50_mask]]),
                        np.minimum(rows_50[cl_50_mask, 7], -0.05),
                        rows_50[cl_50_mask, 7],
                    )

    result = tract_arr.copy()
    result[:, indices] = rows_200[:, :17]
    bell_root_200 = np.zeros(size, dtype=bool)
    bell_root_delta_14_15 = np.zeros((size, 2), dtype=np.float64)
    for a, b, u0, parsed_edit, _ in bell_overlays:
        if 14 in parsed_edit["t19_target"] or 15 in parsed_edit["t19_target"] or 14 in parsed_edit["t19_delta"] or 15 in parsed_edit["t19_delta"]:
            bell = raised_cosine_bell(b - a, u0)
            peak_abs = a + int(np.argmax(bell))
            bell_root_200[a:b] = True
            for r_i, r_col in enumerate((14, 15)):
                d_root = 0.0
                if r_col in parsed_edit["t19_target"]:
                    d_root = parsed_edit["t19_target"][r_col] - float(result[peak_abs, r_col])
                if r_col in parsed_edit["t19_delta"]:
                    d_root += parsed_edit["t19_delta"][r_col]
                prev_col = result[a:b, r_col].copy()
                result[a:b, r_col] = np.clip(prev_col + bell * d_root, TRACT19_JD2_MIN[r_col], TRACT19_JD2_MAX[r_col])
                bell_root_delta_14_15[a:b, r_i] += result[a:b, r_col] - prev_col

    m33_extras: Dict[str, Any] = {}
    if m33_gen_phys is not None:
        from m33_onnx_runtime import M33_MAX, M33_MIN, m27_dpa_to_m33_phys

        m33_final = m33_gen_phys.astype(np.float32).copy()
        # Sync post-processed tract17 & primary glottal/pressure edits from rows_50,
        # EXCEPT frames overwritten solely by legacy 27D `reference_spans` (M33 uses native 33D `ref_dynamic_m33_bank.json`).
        ref27_skip_50 = (
            reference_covered_200[sample]
            & ~(silence_mask_200[sample] | (protected_weights[sample] > 0))
            if references
            else np.zeros(len(sample), dtype=bool)
        )
        sync_50 = ~ref27_skip_50
        if np.any(sync_50):
            m33_final[sync_50, :17] = rows_50[sync_50, :17].astype(np.float32)
            m33_final[sync_50, 20] = np.clip(rows_50[sync_50, 18] / 10.0, 0.0, 1600.0).astype(np.float32)
            m33_final[sync_50, 21:26] = rows_50[sync_50, 19:24].astype(np.float32)
            m33_final[sync_50, 26] = rows_50[sync_50, 25].astype(np.float32)
            m33_final[sync_50, 32] = rows_50[sync_50, 26].astype(np.float32)
        tract_lk_max_50 = locks[sample, :17].max(axis=1).astype(np.float32)
        root_sync = manual_root_50 & (tract_lk_max_50 > 1e-3)
        if np.any(root_sync):
            w_r = tract_lk_max_50[root_sync, None]
            m33_final[root_sync, 17:19] = (1.0 - w_r) * m33_final[root_sync, 17:19] + w_r * tract_arr[sample[root_sync], 14:16].astype(np.float32)
        lh_sync = lh_active_50 & (tract_lk_max_50 > 1e-3)
        if np.any(lh_sync):
            w_lh = tract_lk_max_50[lh_sync]
            m33_final[lh_sync, 19] = (1.0 - w_lh) * m33_final[lh_sync, 19] + w_lh * lh_frames_50[lh_sync]
        # Blend VoQS/authored DP/SKEW/REG/ASP_G/ASP_TILT whenever voice/phonation locks are active
        voqs_m33, f0_50_final, voiced_50_final = m27_dpa_to_m33_phys(rows_50)
        if voqs_s14_arr is not None and voqs_s14_mask is not None and np.any(voqs_s14_mask):
            voqs_m33[voqs_s14_mask, 20:33] = voqs_s14_arr[voqs_s14_mask, :13]
            voqs_m33[voqs_s14_mask, 19] = voqs_s14_arr[voqs_s14_mask, 13]
            ra_s14 = voqs_s14_arr[voqs_s14_mask, 5]
            pr_s14 = voqs_s14_arr[voqs_s14_mask, 0]
            voiced_50_final[voqs_s14_mask] = np.where(
                (pr_s14 <= 30.0) | (ra_s14 <= 0.0),
                np.float32(0.0),
                np.where(ra_s14 < 0.08, ra_s14 / np.float32(0.08), np.float32(1.0)),
            ).astype(np.float32)
        if np.any(ref27_skip_50):
            voiced_50_final[ref27_skip_50] = (m33_gen_phys[ref27_skip_50, 25] > 0.05).astype(np.float32)
        if reference_inpaint and keep_ref_200 is not None and ref_m33_phys_50 is not None:
            # Preserve all 33 native Vox2Tract-Lite dims verbatim on untouched reference frames
            w50_ref = keep_ref_200[sample, None].astype(np.float32)
            m33_final = m33_final * (1.0 - w50_ref) + ref_m33_phys_50 * w50_ref
            if ref_m33_v_50 is not None:
                voiced_50_final = (
                    voiced_50_final * (1.0 - w50_ref[:, 0]) + ref_m33_v_50 * w50_ref[:, 0]
                ).astype(np.float32)
        vo_lk = locks[sample, 19:].max(axis=1).astype(np.float32)
        if voqs_s14_mask is not None and np.any(voqs_s14_mask):
            vo_lk = np.maximum(vo_lk, voqs_s14_mask.astype(np.float32))
        if np.any(vo_lk > 1e-3):
            w_vo = vo_lk[:, None]
            m33_final[:, 27:32] = (1.0 - w_vo) * m33_final[:, 27:32] + w_vo * voqs_m33[:, 27:32]
            m33_final[:, 21:27] = (1.0 - w_vo) * m33_final[:, 21:27] + w_vo * voqs_m33[:, 21:27]
            m33_final[:, 32] = (1.0 - vo_lk) * m33_final[:, 32] + vo_lk * voqs_m33[:, 32]
            if voqs_s14_mask is not None and np.any(voqs_s14_mask):
                w_lh_vo = np.where(voqs_s14_mask, vo_lk, np.float32(0.0))
                m33_final[:, 19] = (1.0 - w_lh_vo) * m33_final[:, 19] + w_lh_vo * voqs_m33[:, 19]
        if voqs_hy_delta_50 is not None and np.any(np.abs(voqs_hy_delta_50) > 1e-4):
            hy_w = np.where(~zero_pr_50, np.maximum(vo_lk, (np.abs(voqs_hy_delta_50) > 1e-4).astype(np.float32)), np.float32(0.0))
            m33_final[:, 1] = np.clip(m33_final[:, 1] + hy_w * voqs_hy_delta_50, M33_MIN[1], M33_MAX[1])
        pr_lk_final = locks[sample, 18].astype(np.float32)
        if singing_obstr_scale_mask_50 is not None and np.any(singing_obstr_scale_mask_50):
            pr_lk_final[singing_obstr_scale_mask_50] = np.float32(0.0)
        if voqs_s14_mask is not None and np.any(voqs_s14_mask):
            pr_lk_final = np.maximum(pr_lk_final, voqs_s14_mask.astype(np.float32))
        if np.any(pr_lk_final > 1e-3):
            pr_auth = np.clip(rows_50[:, 18] / 10.0, 0.0, 1600.0).astype(np.float32)
            if voqs_s14_arr is not None and voqs_s14_mask is not None and np.any(voqs_s14_mask):
                pr_auth = np.where(voqs_s14_mask & (~zero_pr_50), voqs_s14_arr[:, 0], pr_auth).astype(np.float32)
            m33_final[:, 20] = (1.0 - pr_lk_final) * m33_final[:, 20] + pr_lk_final * pr_auth
        m33_final[zero_pr_50, 20] = 0.0
        m33_final[zero_pr_50, 30] = 0.0
        unrel_zero_50 = unrel_50_sync & (m33_final[:, 20] <= 30.0)
        if np.any(unrel_zero_50):
            m33_final[unrel_zero_50, 30] = 0.0
            voiced_50_final[unrel_zero_50] = 0.0
        if np.any(coda_glot_50):
            m33_final[coda_glot_50, 20] = 0.0
            m33_final[coda_glot_50, 21] = np.minimum(m33_final[coda_glot_50, 21], np.float32(0.045))
            m33_final[coda_glot_50, 22] = np.minimum(m33_final[coda_glot_50, 22], np.float32(0.045))
            m33_final[coda_glot_50, 23] = np.minimum(m33_final[coda_glot_50, 23], np.float32(0.015))
            m33_final[coda_glot_50, 25] = np.minimum(m33_final[coda_glot_50, 25], np.float32(-0.04))
            m33_final[coda_glot_50, 30] = 0.0
            voiced_50_final[coda_glot_50] = 0.0
        if m33_unv_clean_50 is not None and np.any(m33_unv_clean_50):
            # Honor voiceless segment gating on unpinned voiceless consonants (prevents stop RA leakage)
            voiced_50_final[m33_unv_clean_50] = 0.0
            if ipa_cond_dim == 108:
                m33_final[m33_unv_clean_50, 25] = np.minimum(m33_final[m33_unv_clean_50, 25], np.float32(-0.04))
        if np.any(seal_w_50 > 1e-4):
            sw50 = seal_w_50.astype(np.float32)
            m33_final[:, 7] = m33_final[:, 7] + sw50 * (np.minimum(m33_final[:, 7], np.float32(-0.09)) - m33_final[:, 7])
        # Prevent cross-chunk IPA2Tract-Lite LH drift from accidentally crossing the +/-0.15 cm
        # VTLN formant-warping deadzone on unmarked singing frames when song-wide anchoring is active.
        if timbre_anchor is not None:
            unmarked_lh = ~lh_active_50
            if voqs_s14_mask is not None:
                unmarked_lh = unmarked_lh & (~voqs_s14_mask)
            if reference_inpaint and keep_ref_200 is not None:
                unmarked_lh = unmarked_lh & (keep_ref_200[sample] <= 1e-3)
            if np.any(unmarked_lh):
                p3_lh_mask = unmarked_lh & (np.abs(phase3_lh_delta_50) > 1e-6)
                plain_lh_mask = unmarked_lh & (~p3_lh_mask)
                if np.any(plain_lh_mask):
                    m33_final[plain_lh_mask, 19] = np.clip(
                        m33_final[plain_lh_mask, 19], np.float32(-0.14), np.float32(0.14),
                    )
                if np.any(p3_lh_mask):
                    # Clip unmarked pre-delta baseline LH into [-0.14, +0.14] first, then re-apply ATR/RTR delta
                    # so singing [e̘] < [e] < [e̙] preserves monotonic direction instead of exposing raw drift.
                    clipped_base_lh = np.clip(
                        phase3_lh_base_50[p3_lh_mask], np.float32(-0.14), np.float32(0.14),
                    )
                    m33_final[p3_lh_mask, 19] = np.clip(
                        clipped_base_lh + phase3_lh_delta_50[p3_lh_mask],
                        M33_MIN[19],
                        M33_MAX[19],
                    )
        m33_final = np.clip(m33_final, M33_MIN, M33_MAX).astype(np.float32)
        voiced_50_final[zero_pr_50] = 0.0
        if np.any(breathy_tail_50):
            bt_active = breathy_tail_50 & (~zero_pr_50)
            voiced_50_final[bt_active] = np.minimum(
                voiced_50_final[bt_active],
                np.maximum(voiced_50_final[bt_active] * np.float32(0.5), breathy_voicing_50[bt_active]),
            )
        if np.any(np.abs(voiced_asp_f0_st_50) > 1e-4):
            f0_dip_mask = (~zero_pr_50) & (voiced_50_final > 0.25) & (np.abs(voiced_asp_f0_st_50) > 1e-4)
            if np.any(f0_dip_mask):
                f0_50_final = np.where(
                    f0_dip_mask,
                    np.clip(
                        f0_50_final * np.power(np.float32(2.0), voiced_asp_f0_st_50 / np.float32(12.0)),
                        np.float32(20.0),
                        np.float32(3200.0),
                    ),
                    f0_50_final,
                ).astype(np.float32)
        if payload.get("synth_mode", "physical") == "neural":
            s14_creak_mask = voqs_s14_mask if voqs_s14_mask is not None else np.zeros(len(sample), dtype=bool)
            creak_mod_mask_50 = (~zero_pr_50) & (m33_final[:, 27] > 0.08) & (creak_diac_50 | s14_creak_mask)
            if np.any(creak_mod_mask_50):
                from m33_voice_morph import apply_creak_irregularity_to_synthesis_50hz

                m33_final, f0_50_final = apply_creak_irregularity_to_synthesis_50hz(
                    m33_final, f0_50_final, voiced_50_final, creak_mod_mask_50, fps=50.0,
                )
        m33_extras = {
            "_m33_50hz_phys": m33_final,
            "_m33_50hz_f0": f0_50_final,
            "_m33_50hz_voiced": voiced_50_final,
        }

    # Acoustic-visual decoupled anatomical retargeting for neural mode (AGENTS.md §6 compliant):
    # Acoustic tracks (`m33_final`, `rows_50`, `result`) remain bit-identical for Tract2Vox-Lite.
    visual_extras: Dict[str, Any] = {}
    visual_retargeting_applied = False
    if payload.get("synth_mode", "physical") == "neural":
        try:
            from visual_tract_retarget import (
                downsample_visual_tract_200_to_50,
                retarget_visual_tract_200hz,
            )

            vis_base_200 = result.copy()
            if bell_overlays or trill_spans:
                # Strip pre-applied acoustic bell/trill deltas on non-reference frames so visual retargeting
                # re-applies bell overlays cleanly after calibration and uses C² quintic trill envelopes.
                non_ref_200 = ~reference_covered_200
                if reference_inpaint and keep_ref_200 is not None:
                    non_ref_200 &= keep_ref_200 < 1.0 - 1e-6
                strip_17 = np.where(non_ref_200[:, None], bell_applied_delta_17 + trill_applied_delta_17, 0.0)
                vis_base_200[:, indices] = np.clip(
                    vis_base_200[:, indices] - strip_17,
                    TRACT19_JD2_MIN[indices],
                    TRACT19_JD2_MAX[indices],
                )
                if bell_overlays and np.any(bell_root_200):
                    vis_base_200[:, 14:16] = np.clip(
                        vis_base_200[:, 14:16] - np.where(non_ref_200[:, None], bell_root_delta_14_15, 0.0),
                        TRACT19_JD2_MIN[14:16],
                        TRACT19_JD2_MAX[14:16],
                    )

            free_mask_19 = np.ones((size, 19), dtype=np.float64)
            free_mask_19[:, indices] *= (1.0 - np.clip(locks[:, :17], 0.0, 1.0))
            if protected_ipa:
                free_mask_19 *= (1.0 - np.clip(protected_weights, 0.0, 1.0))[:, None]
            if np.any(reference_covered_200):
                free_mask_19 *= (~reference_covered_200).astype(np.float64)[:, None]
            if np.any(lateral_frames):
                free_mask_19 *= (~lateral_frames).astype(np.float64)[:, None]
            if np.any(custom_span_200):
                custom_w = _feather_boolean_locks(custom_span_200, ramp_frames=3)
                free_mask_19 *= (1.0 - custom_w)[:, None]
            if reference_inpaint and keep_ref_200 is not None:
                free_mask_19 *= (1.0 - np.clip(keep_ref_200, 0.0, 1.0))[:, None]

            voqs_hy_200: Optional[np.ndarray] = None
            if m33_gen_phys is not None and voqs_hy_delta_50 is not None and np.any(np.abs(voqs_hy_delta_50) > 1e-4):
                t_200_idx = np.arange(size, dtype=np.float64)
                voqs_hy_200 = np.interp(t_200_idx, sample.astype(np.float64), voqs_hy_delta_50.astype(np.float64))
                voqs_hy_200 = np.where(~zero_pr_200, voqs_hy_200, 0.0)

            vis_200, visual_retargeting_applied = retarget_visual_tract_200hz(
                vis_base_200,
                spans,
                free_mask_19_200=free_mask_19,
                allow_span_flags=visual_allow_spans,
                bell_overlays=bell_overlays if bell_overlays else None,
                voqs_hy_delta_200=voqs_hy_200,
                trill_spans=trill_spans if trill_spans else None,
                step_hz=int(hz),
            )
            if reference_inpaint and keep_ref_200 is not None:
                # Guarantee untouched real-human Vox2Tract-Lite frames stay verbatim
                w_ref_200 = np.clip(keep_ref_200, 0.0, 1.0)[:, None]
                vis_200 = vis_200 * (1.0 - w_ref_200) + result * w_ref_200
            if bell_overlays or trill_spans:
                # Preserve single-pass bell/trill deltas on locked reference frames that were not stripped above,
                # while keeping any VoQS hyoid delta on dim 1 (which is absent from `result`).
                ref_lock_200 = reference_covered_200
                if reference_inpaint and keep_ref_200 is not None:
                    ref_lock_200 = ref_lock_200 | (keep_ref_200 >= 1.0 - 1e-6)
                if np.any(ref_lock_200):
                    vis_200[ref_lock_200] = result[ref_lock_200]
                    if voqs_hy_200 is not None:
                        vis_200[ref_lock_200, 1] = np.clip(
                            vis_200[ref_lock_200, 1] + voqs_hy_200[ref_lock_200],
                            TRACT19_JD2_MIN[1],
                            TRACT19_JD2_MAX[1],
                        )

            vis_t19_50 = downsample_visual_tract_200_to_50(vis_200, sample)
            lh_in_50 = np.clip(lh_frames_200[sample].astype(np.float32), -1.0, 1.0)
            if m33_gen_phys is not None:
                vis_lh_50 = m33_final[:, 19].astype(np.float32).copy()
                if np.any(np.abs(lh_in_50) > 1e-3):
                    vis_lh_50 = np.where(np.abs(lh_in_50) > 1e-3, lh_in_50, vis_lh_50).astype(np.float32)
            else:
                vis_lh_50 = lh_in_50.copy()
            vis_mr_50 = (manual_root_200[sample] | bell_root_200[sample]).astype(bool)
            if reference_inpaint and keep_ref_200 is not None and ref_m33_phys_50 is not None:
                # Preserve native real-human TRX/TRY on untouched reference-inpaint frames
                ref_keep_50 = keep_ref_200[sample] >= 0.99
                if np.any(ref_keep_50):
                    vis_t19_50[ref_keep_50, 14:16] = np.clip(
                        ref_m33_phys_50[ref_keep_50, 17:19],
                        TRACT19_JD2_MIN[14:16],
                        TRACT19_JD2_MAX[14:16],
                    )
                    vis_mr_50[ref_keep_50] = True
            visual_extras = {
                "_visual_tract19_50hz": vis_t19_50,
                "_visual_larynx_height_50hz": vis_lh_50,
                "_visual_manual_root_50hz": vis_mr_50,
            }
        except Exception:
            logging.getLogger(__name__).warning("visual_tract_retarget failed; falling back to acoustic tract", exc_info=True)
            visual_extras = {}
            visual_retargeting_applied = False

    if (references or protected_ipa) and not bell_overlays:
        f0_out = f0_arr.tolist()
    elif references or protected_ipa:
        f0_tmp = f0_arr.copy()
        for a, b, u0, parsed_edit, _ in bell_overlays:
            if 17 in parsed_edit["m27_target"] or 17 in parsed_edit["m27_delta"]:
                bell = raised_cosine_bell(b - a, u0)
                peak_abs = a + int(np.argmax(bell))
                d_f0 = 0.0
                if 17 in parsed_edit["m27_target"]:
                    d_f0 = parsed_edit["m27_target"][17] - float(f0_tmp[peak_abs])
                if 17 in parsed_edit["m27_delta"]:
                    d_f0 += parsed_edit["m27_delta"][17]
                f0_tmp[a:b] = np.maximum(f0_tmp[a:b] + bell * d_f0, 1e-3)
        f0_out = f0_tmp.tolist()
    else:
        f0_out = rows_200[:, 17].tolist()

    result_payload = {
        **payload,
        "tract_frames": result.tolist(),
        "f0_hz": f0_out,
        "pressure_pa": (rows_200[:, 18] / 10.0).tolist(),
        "glottis_frames": rows_200[:, 19:].tolist(),
        "bell_modulated": bool(bell_overlays),
        "trill_modulated": bool(trill_spans or references),
        **({"trill_spans": [[s, e, pl] for s, e, pl in trill_spans]} if trill_spans else {}),
        **m33_extras,
        **visual_extras,
    }
    return result_payload, rows_50, {
        **({"protected_ipa_poses": sorted(protected_ipa)} if protected_ipa else {}),
        **({"recorded_articulation": [reference.info for reference in references]} if references else {}),
        **({"missing_recorded_articulation": missing_references} if missing_references else {}),
        "articulation_model": "IPA2Tract-Lite",
        "articulation_device": "cpu",
        "articulation_frames_50hz": len(rows_50),
        "articulation_model_dims": 33 if m33_gen_phys is not None else 26,
        "visual_retargeting_applied": bool(visual_retargeting_applied),
        "articulation_ms": round((time.perf_counter() - started) * 1000),
    }
