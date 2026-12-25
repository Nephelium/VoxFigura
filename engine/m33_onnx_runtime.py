"""Zero-PyTorch pure-NumPy / ONNX Runtime inference engine for VoxFigura M33 (33 motor dims + 24 kHz Conformer Vocos).

Provides:
  - Canonical M33 33-dim motor contract + 14-dim phonation control contract (13 G2019 source + LH)
  - Exact pure-NumPy 165-dim 50 Hz acoustic frontend matching TorchAcoustic165Frontend
  - Exact pure-NumPy/SciPy wide-range F0 frontend (20..1200 Hz, LP-residual DP detector) + 4-ch pitch cues
  - ONNX Runtime sessions for Vox2Tract-M33, Vox2Spk-v3, and Tract2Vox-M33-24k (with 64-harmonic Glottis-NSF + 100 Hz iSTFT)
  - Optional native VocalTractLabM33.dll 200 Hz physical synthesis (zero mutation of external read-only baselines)
"""
from __future__ import annotations

from collections import OrderedDict
import ctypes as C
from dataclasses import dataclass
import json
import math
import os
from pathlib import Path
import re
import shutil
import tempfile
import threading
from typing import Any, Dict, List, Optional, Sequence, Tuple
import unicodedata as _unicodedata
import xml.etree.ElementTree as ET

import numpy as np
try:
    import onnxruntime as ort
except ImportError:  # Browser Pyodide WASM executes ONNX via onnxruntime-web
    ort = None  # type: ignore[assignment]
from scipy.signal import correlate, find_peaks, lfilter

import onnx_frontends as ofr

REPO_ROOT = Path(__file__).resolve().parents[1]
M33_BUNDLE_ROOT = REPO_ROOT / "engine" / "model_bundle" / "models"
M33_CKPT_ROOT = REPO_ROOT / "experiments" / "m33_v2" / "outputs" / "checkpoints"
M33_V1_ROOT = REPO_ROOT / ".cache" / "custom-models" / "m33_v1"
M33_CUSTOM_ROOT = REPO_ROOT / ".cache" / "custom-models" / "m33"
M33_NATIVE_ROOT = REPO_ROOT / "experiments" / "m33_v2" / "outputs"

SR_16K = 16000
HOP_16K = 320
SR_24K = 24000
HOP_24K = 480
HOP_STFT_24K = 240
N_FFT_24K = 1024
SR_48K = 48000
STEP_200HZ_SAMPLES = SR_48K // 200  # 240 samples = 5 ms

F0_NATIVE_MIN = 40.0
F0_NATIVE_MAX = 600.0
F0_WIDE_MIN = 20.0
F0_WIDE_MAX = 1200.0
F0_SYNTH_MAX = 3200.0
HIGH_F0_XOVER_LO = 600.0
HIGH_F0_XOVER_HI = 690.0
HIGH_F0_PROBE_HZ = 240.0
HIGH_F0_LOGH_EDGE_SIGMA = 0.42
HIGH_F0_GAIN_STEP_SIGMA = 0.65
HIGH_F0_CONSONANT_FLUX_LO = 0.35
HIGH_F0_CONSONANT_FLUX_SPAN = 0.55
HIGH_F0_CONSONANT_TURB_LO = -3.55
HIGH_F0_CONSONANT_TURB_SPAN = 1.05
HIGH_F0_NOISE_HF_RELEASE_LO_HZ = 1800.0
HIGH_F0_NOISE_HF_RELEASE_SPAN_HZ = 1000.0
HIGH_F0_NOISE_HF_RELEASE_MAX = 0.88
LOW_F0_TIMBRE_HI = 80.0
LOW_F0_PROBE_HZ = 160.0
MID_HIGH_VALLEY_GUARD_LO = 360.0
MID_HIGH_VALLEY_GUARD_HI = 430.0
MID_HIGH_VALLEY_GUARD_MAX_ATTEN = 2.6
MID_HIGH_VALLEY_GUARD_RAD = 15
V5_NOISE_SPIKE_RAD = 3
V5_NOISE_VOICED_FREQ_CAP = 0.70
V5_NOISE_ALL_FREQ_CAP = 1.15
V5_NOISE_VOICED_TIME_CAP = 0.70
V5_NOISE_SOFT_KNEE = -0.15
V5_NOISE_SOFT_CAP = 0.20
_LOG_F0_MIN = float(np.log(F0_NATIVE_MIN))
_LOG_F0_MAX = float(np.log(F0_NATIVE_MAX))


@dataclass(frozen=True)
class M33DimSpec:
    index: int
    name: str
    group: str  # "tract20" | "source13"
    unit: str
    min_val: float
    max_val: float
    neutral: float
    label_zh: str


M33_SPECS: Tuple[M33DimSpec, ...] = (
    # --- 0..19: 20 native R21 supraglottal tract dims (base 17 + TRX, TRY, LH) ---
    M33DimSpec(0,  "HX",       "tract20",  "ratio",  0.0,    1.0,    0.50,  "舌骨前后"),
    M33DimSpec(1,  "HY",       "tract20",  "cm",    -6.0,   -3.5,   -4.75,  "舌骨高低"),
    M33DimSpec(2,  "JX",       "tract20",  "cm",    -0.5,    0.0,   -0.10,  "下颌前后"),
    M33DimSpec(3,  "JA",       "tract20",  "deg",   -7.0,    0.0,   -2.50,  "下颌开口"),
    M33DimSpec(4,  "LP",       "tract20",  "ratio", -1.0,    1.0,    0.00,  "唇前突"),
    M33DimSpec(5,  "LD",       "tract20",  "cm",    -2.0,    4.0,    0.90,  "唇开度"),
    M33DimSpec(6,  "VS",       "tract20",  "ratio",  0.0,    1.0,    0.40,  "软腭形态"),
    M33DimSpec(7,  "VO",       "tract20",  "ratio", -0.1,    1.5,   -0.10,  "腭咽开口"),
    M33DimSpec(8,  "TCX",      "tract20",  "cm",    -3.0,    4.0,    0.10,  "舌体中心前后"),
    M33DimSpec(9,  "TCY",      "tract20",  "cm",    -3.0,    1.0,   -1.40,  "舌体中心高低"),
    M33DimSpec(10, "TTX",      "tract20",  "cm",     1.5,    7.5,    4.20,  "舌尖前后"),
    M33DimSpec(11, "TTY",      "tract20",  "cm",    -3.0,    2.5,   -1.00,  "舌尖高低"),
    M33DimSpec(12, "TBX",      "tract20",  "cm",    -3.0,    6.5,    2.20,  "舌叶前后"),
    M33DimSpec(13, "TBY",      "tract20",  "cm",    -3.0,    5.0,    0.00,  "舌叶高低"),
    M33DimSpec(14, "TS1",      "tract20",  "ratio",  0.0,    1.0,    0.20,  "舌后侧缘"),
    M33DimSpec(15, "TS2",      "tract20",  "ratio",  0.0,    1.0,    0.00,  "舌中侧缘"),
    M33DimSpec(16, "TS3",      "tract20",  "ratio", -1.0,    1.0,    0.00,  "舌尖侧缘"),
    M33DimSpec(17, "TRX",      "tract20",  "cm",    -4.0,    2.0,   -1.80,  "舌根前后"),
    M33DimSpec(18, "TRY",      "tract20",  "cm",    -6.0,    0.0,   -2.40,  "舌根高低"),
    M33DimSpec(19, "LH",       "tract20",  "cm",    -1.0,    1.0,    0.00,  "独立喉位高度"),
    # --- 20..32: 13 native G2019 source dims (PR in Pa, orthogonal native SHIM) ---
    M33DimSpec(20, "PR",       "source13", "Pa",     0.0, 1600.0,  800.00,  "声门下压"),
    M33DimSpec(21, "XB",       "source13", "cm",   -0.05,   0.30,    0.05,  "声带下缘位移"),
    M33DimSpec(22, "XT",       "source13", "cm",   -0.05,   0.30,    0.05,  "声带上缘位移"),
    M33DimSpec(23, "CA",       "source13", "cm²",  -0.25,   0.25,    0.02,  "后声门裂面积"),
    M33DimSpec(24, "LAG",      "source13", "rad",    0.0, 3.1415,   1.222,  "上下缘相位滞后"),
    M33DimSpec(25, "RA",       "source13", "ratio", -1.0,    1.0,    1.00,  "周期振动振幅"),
    M33DimSpec(26, "FL",       "source13", "%",      0.0,  100.0,   20.00,  "低频自然微颤"),
    M33DimSpec(27, "DP",       "source13", "ratio",  0.0,    1.0,    0.00,  "规律双脉冲"),
    M33DimSpec(28, "SKEW",     "source13", "ratio", -0.5,    0.5,    0.15,  "声门闭合偏度"),
    M33DimSpec(29, "REG",      "source13", "ratio",  0.0,    1.0,    0.15,  "声带厚薄声区"),
    M33DimSpec(30, "ASP_G",    "source13", "ratio",  0.0,    1.0,    0.00,  "气声湍流噪声"),
    M33DimSpec(31, "ASP_TILT", "source13", "ratio", -1.0,    1.0,    0.00,  "气声噪声明暗"),
    M33DimSpec(32, "SHIM",     "source13", "%",      0.0,  100.0,    0.00,  "随机振幅微扰"),
)

M33_NAMES: Tuple[str, ...] = tuple(s.name for s in M33_SPECS)
M33_INDEX: Dict[str, int] = {s.name: s.index for s in M33_SPECS}
M33_MIN = np.array([s.min_val for s in M33_SPECS], dtype=np.float32)
M33_MAX = np.array([s.max_val for s in M33_SPECS], dtype=np.float32)
M33_NEUTRAL = np.array([s.neutral for s in M33_SPECS], dtype=np.float32)

# Canonical 14-dim phonation vector layout: indices 20..32 (13 source dims) + index 19 (LH)
SOURCE14_M33_INDICES: Tuple[int, ...] = (20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 19)
SOURCE14_NAMES: Tuple[str, ...] = tuple(M33_NAMES[i] for i in SOURCE14_M33_INDICES)
M33_TO_VTL19 = np.array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 17, 18, 14, 15, 16], dtype=np.int64)


def normalize_m33(phys: np.ndarray) -> np.ndarray:
    raw = np.asarray(phys, dtype=np.float32)
    clipped = np.clip(raw, M33_MIN, M33_MAX)
    return (2.0 * (clipped - M33_MIN) / (M33_MAX - M33_MIN) - 1.0).astype(np.float32)


def denormalize_m33(norm: np.ndarray) -> np.ndarray:
    raw = np.clip(np.asarray(norm, dtype=np.float32), -1.0, 1.0)
    return (0.5 * (raw + 1.0) * (M33_MAX - M33_MIN) + M33_MIN).astype(np.float32)


# Calibrated JD2 schwa resting tract + silent G2019 glottis (matching REST_M27_PHYS)
REST_M33_PHYS = np.array(
    [
        0.2826, -4.875404, -0.0711, -4.032121, 0.204001, 0.229023, 0.5615, -0.1,
        0.076805, -2.158131, 4.170966, -0.291514, 2.079013, -0.776175, 0.1763, 0.1265, 0.0314,
        -1.80, -2.40, 0.00,
        0.0, 0.0, 0.0, 0.12, 0.0, 0.0, 0.0, 0.0, 0.15, 0.15, 0.0, 0.0, 0.0,
    ],
    dtype=np.float32,
)
REST_M33_NORM = normalize_m33(REST_M33_PHYS)

TIMBRE_ANCHOR_VOWELS: Tuple[str, ...] = ("a", "i", "u", "e", "o", "ə")
# Exact 33-D physical poses for the 6 canonical vowels from canonical_m33_poses_narrow.json
# with LH (index 19) zeroed so the discarded global anchor never triggers VTLN formant warp.
CANONICAL_ANCHOR_VOWEL_M33_PHYS = np.array(
    [
        [
            0.24805, -4.40212, -0.08887, -5.7967, -0.1855, 1.6387, 0.40185, -0.08,
            0.49055, -2.0938, 3.5448, -1.23835, 2.51997, -0.7108, 0.2344, 0.10255, 0.1484,
            -2.3536, -2.6748, 0.0,
            901.2, 0.044, 0.044, 0.0174, 1.3223, 0.8828, 9.18, 0.0137, 0.189, 0.0293, 0.0293, 0.0017, 2.54,
        ],
        [
            0.8467, -4.90687, -0.1162, -3.40095, -0.0464, 1.0498, 0.5624, -0.08,
            2.4278, -0.6602, 4.5318, -0.92677, 3.62388, 0.8752, 0.23045, 0.0547, 0.1348,
            -0.6163, -1.0548, 0.0,
            835.76, 0.046, 0.0478, 0.0151, 1.2685, 0.9062, 9.18, 0.0117, 0.1895, 0.0371, 0.0293, -0.0138, 1.955,
        ],
        [
            0.5703, -5.2065, -0.05175, -4.29975, 0.5664, 0.2413, 0.5453, -0.08,
            -0.2931, -1.289, 3.126, -0.99662, 1.7747, -0.2228, 0.18555, 0.084, 0.0862,
            -1.3954, -3.2358, 0.0,
            941.44, 0.0481, 0.0481, 0.0176, 1.2456, 0.832, 9.96, 0.0195, 0.1665, 0.0664, 0.0391, -0.0301, 3.32,
        ],
        [
            0.49195, -4.58887, -0.1162, -4.97315, -0.2324, 1.3384, 0.464, -0.05624,
            1.79885, -1.4454, 3.9888, -1.0233, 2.82635, -0.0508, 0.17285, 0.1172, 0.1699,
            -1.4425, -1.6992, 0.0,
            871.84, 0.0409, 0.0416, 0.0135, 1.313, 0.9141, 9.765, 0.0137, 0.2021, 0.043, 0.0254, -0.0247, 3.71,
        ],
        [
            0.3965, -5.0185, -0.09863, -4.85345, 0.3516, 0.622, 0.58275, -0.05936,
            -0.51185, -1.7734, 3.4893, -1.09315, 1.9286, -0.9064, 0.1836, 0.0879, 0.1013,
            -1.9786, -3.3939, 0.0,
            860.96, 0.0433, 0.044, 0.0137, 1.2924, 0.8867, 9.67, 0.0195, 0.1944, 0.0469, 0.0234, -0.0645, 2.735,
        ],
        [
            0.40675, -4.913, -0.11132, -4.9287, 0.0361, 0.9544, 0.5525, -0.08,
            0.09855, -1.9376, 3.7794, -0.72273, 2.32048, -0.6328, 0.1953, 0.0957, 0.1348,
            -1.9813, -2.9247, 0.0,
            903.52, 0.0426, 0.0437, 0.0137, 1.3039, 0.8906, 9.765, 0.0166, 0.1885, 0.0527, 0.0293, -0.0441, 4.005,
        ],
    ],
    dtype=np.float32,
)


def build_timbre_anchor_m33_50hz(anchor: Dict[str, Any]) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Expand a validated song-wide `timbre_anchor` into `(m33_norm[A,33], f0_hz[A], voiced[A])` @ 50 Hz."""
    f0_qs = [float(v) for v in anchor["f0_quantiles_hz"]]
    pr_qs = [float(v) for v in anchor["pressure_quantiles_pa"]]
    n_steps = len(f0_qs)
    frames_per_step = int(anchor.get("frames_per_step", 25))
    silence_frames = int(anchor.get("silence_frames", 25))
    total = n_steps * frames_per_step + silence_frames

    phys = np.empty((total, 33), dtype=np.float32)
    f0_arr = np.empty(total, dtype=np.float32)
    v_arr = np.empty(total, dtype=np.float32)
    cursor = 0
    for i in range(n_steps):
        row = CANONICAL_ANCHOR_VOWEL_M33_PHYS[i % len(CANONICAL_ANCHOR_VOWEL_M33_PHYS)].copy()
        row[19] = np.float32(0.0)
        row[20] = np.float32(np.clip(pr_qs[i], float(M33_MIN[20]), float(M33_MAX[20])))
        row[25] = np.float32(max(float(row[25]), 0.88))
        row[27] = np.float32(0.0)
        row[30] = np.float32(min(float(row[30]), 0.04))
        row = np.clip(row, M33_MIN, M33_MAX).astype(np.float32)
        phys[cursor : cursor + frames_per_step] = row[None, :]
        f0_arr[cursor : cursor + frames_per_step] = np.float32(f0_qs[i])
        v_arr[cursor : cursor + frames_per_step] = np.float32(1.0 if float(row[20]) > 30.0 else 0.0)
        cursor += frames_per_step

    rest = REST_M33_PHYS.copy()
    rest[19] = np.float32(0.0)
    phys[cursor:] = rest[None, :]
    f0_arr[cursor:] = np.float32(f0_qs[n_steps // 2])
    v_arr[cursor:] = np.float32(0.0)
    return normalize_m33(phys), f0_arr, v_arr


def m33_phys_to_m27_dpa(m33_phys: np.ndarray, f0_hz: np.ndarray) -> np.ndarray:
    """Project 33-dim M33 physical trajectory (PR in Pa) + F0 (Hz) to legacy 27-dim M27 (PR in dPa)."""
    m = np.asarray(m33_phys, dtype=np.float32)
    squeeze = m.ndim == 1
    if squeeze:
        m = m[None, :]
    T = m.shape[0]
    f0 = np.asarray(f0_hz, dtype=np.float32).reshape(-1)
    if f0.size == 1 and T > 1:
        f0 = np.full(T, float(f0[0]), dtype=np.float32)
    f0 = f0[:T]
    out = np.zeros((T, 27), dtype=np.float32)
    out[:, :17] = m[:, :17]
    out[:, 17] = np.where(np.isfinite(f0) & (f0 > 0.0), f0, np.float32(130.0))
    out[:, 18] = np.clip(m[:, 20], 0.0, 1600.0) * np.float32(10.0)  # Pa -> dPa
    out[:, 19:24] = m[:, 21:26]  # XB, XT, CA, LAG, RA
    out[:, 24] = m[:, 27]        # DP -> PS
    out[:, 25] = m[:, 26]        # FL
    out[:, 26] = m[:, 32]        # SHIM
    return out[0] if squeeze else out


def m27_dpa_to_m33_phys(
    m27_dpa: np.ndarray,
    *,
    trx_try_lh: Optional[np.ndarray] = None,
    voiced_override: Optional[np.ndarray] = None,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Lift legacy 27-dim M27 (PR in dPa) to `(m33_phys, f0_hz, voiced_f32)` with VoQS-aware source mapping."""
    arr = np.asarray(m27_dpa, dtype=np.float32)
    squeeze = arr.ndim == 1
    if squeeze:
        arr = arr[None, :]
    T = arr.shape[0]
    out = np.broadcast_to(M33_NEUTRAL[None, :], (T, 33)).copy()
    out[:, :17] = arr[:, :17]
    if trx_try_lh is not None:
        ext = np.asarray(trx_try_lh, dtype=np.float32)
        if ext.ndim == 1:
            ext = np.broadcast_to(ext[None, :], (T, ext.shape[0]))
        if ext.shape[1] >= 2:
            out[:, 17:19] = ext[:T, :2]
        if ext.shape[1] >= 3:
            out[:, 19] = ext[:T, 2]

    f0_hz = np.where(np.isfinite(arr[:, 17]) & (arr[:, 17] > 0.0), arr[:, 17], np.float32(130.0)).astype(np.float32)
    pr_pa = np.clip(arr[:, 18] / np.float32(10.0), 0.0, 1600.0)
    xb = arr[:, 19]
    xt = arr[:, 20]
    ca = arr[:, 21]
    lag = arr[:, 22]
    ra = arr[:, 23]
    ps_raw = np.clip(arr[:, 24], -1.0, 1.0)
    fl = np.clip(arr[:, 25], 0.0, 100.0)
    shim = np.clip(arr[:, 26], 0.0, 100.0)

    # Physically faithful derivation of native M33 source controls from legacy M27
    # NOTE: M27 col 24 is pressedness `PS` in [-1, 1] (modal=0.5, pressed=0.85, breathy=-0.25, creaky=0.88),
    # NOT G2019 double-pulsing `DP`! Never copy modal/pressed PS into DP or V3 will fry modal speech.
    is_active = pr_pa > 30.0
    is_voiced = ((ra > 0.12) & is_active) if voiced_override is None else (np.asarray(voiced_override, dtype=np.float32).reshape(-1)[:T] > 0.5)
    # Require genuine glottal opening (CA/XB) for whisper turbulence so voiceless obstruents
    # and voiced/unvoiced transition frames do not suffer sharp 0 -> 0.58 asp_g clicks.
    is_whisper = is_active & (~is_voiced) & ((ca > 0.04) | (xb > 0.08))
    is_creaky_m27 = is_voiced & ((f0_hz < 80.0) | ((shim >= 35.0) & (fl >= 45.0)))
    is_breathy_m27 = is_voiced & (~is_creaky_m27) & (ca >= 0.06) & (ps_raw < 0.0)

    # DP (double pulsing): strictly 0 on modal/pressed/breathy/falsetto/whisper; active only on genuine creak cues
    dp_from_f0 = np.clip((80.0 - f0_hz) / 35.0, 0.0, 1.0) * np.float32(0.58)
    dp_from_pert = np.clip((shim - 30.0) / 50.0, 0.0, 1.0) * np.clip((fl - 40.0) / 40.0, 0.0, 1.0) * np.float32(0.60)
    dp = np.where(is_creaky_m27, np.maximum(dp_from_f0, dp_from_pert), np.float32(0.0)).astype(np.float32)

    # Gently temper M27 breathy RA (VTL breathy uses ra=0.85+ca=0.085; M33 breathy uses RA~0.42)
    # and cap legacy M27 creak SHIM=100% so V3 GlottisNSF24kV3 (0.38*shim + internal jitter) stays organic
    ra_eff = np.where(is_breathy_m27, np.minimum(ra, np.float32(0.45)), ra).astype(np.float32)
    shim_eff = np.where(is_creaky_m27 & (shim > 35.0), np.float32(35.0) + (shim - np.float32(35.0)) * np.float32(0.15), shim).astype(np.float32)

    out[:, 20] = pr_pa
    out[:, 21] = xb
    out[:, 22] = xt
    out[:, 23] = ca
    out[:, 24] = lag
    out[:, 25] = ra_eff
    out[:, 26] = fl
    out[:, 27] = dp
    out[:, 32] = shim_eff

    # REG (0=thick chest, 1=thin falsetto): require low LAG (<0.65) or high F0+low LAG so breathy (lag=0.75, 125 Hz) stays modal
    reg_lag = np.clip((0.85 - lag) / 0.70, 0.0, 1.0)
    is_falsetto_m27 = is_voiced & (~is_breathy_m27) & (~is_creaky_m27) & ((lag < 0.60) | ((lag < 0.95) & (f0_hz > 210.0)))
    reg = np.where(is_falsetto_m27, np.clip(0.25 + reg_lag * 0.65, 0.20, 0.92), np.float32(0.05))
    reg = np.where((xb < 0.025) & (ca < 0.01), np.minimum(reg, 0.05), reg)
    reg = np.where(is_creaky_m27, np.minimum(reg, 0.05), reg)

    # SKEW (-0.5=soft/breathy, +0.5=sharp/pressed/creaky): driven cleanly by M27 PS + XB/CA
    skew = np.float32(0.15) + (ps_raw - np.float32(0.45)) * np.float32(0.38)
    skew -= np.clip((ca - 0.04) * 2.0, 0.0, 0.40)
    skew -= np.clip((reg - 0.25) * 0.35, 0.0, 0.25)
    skew += np.clip((0.035 - xb) * 3.5, 0.0, 0.22)
    skew = np.where(is_creaky_m27, np.maximum(skew, 0.28), skew)
    skew = np.clip(skew, -0.5, 0.5)

    # ASP_G & ASP_TILT: breathy glottal chink vs whisper turbulence (smoothed across 3 frames to prevent step clicks)
    asp_g = np.clip((ca - 0.035) * 3.8 + np.maximum(0.0, xb - 0.07) * 2.2, 0.0, 0.85)
    asp_g = np.where(is_breathy_m27, np.clip(np.maximum(asp_g, 0.42), 0.0, 0.85), asp_g)
    asp_g = np.where(is_whisper, np.clip(0.58 + np.maximum(0.0, ca) * 1.6, 0.50, 0.95), asp_g)
    asp_g = np.where(is_active, asp_g, np.float32(0.0)).astype(np.float32)
    if T >= 3:
        asp_pad = np.pad(asp_g, (1, 1), mode="edge")
        asp_g = (0.2 * asp_pad[:-2] + 0.6 * asp_pad[1:-1] + 0.2 * asp_pad[2:]).astype(np.float32)
    asp_tilt = np.where(is_whisper, np.float32(-0.10), np.where(asp_g > 0.15, np.float32(-0.15), np.float32(0.0)))

    out[:, 28] = skew
    out[:, 29] = reg
    out[:, 30] = asp_g
    out[:, 31] = asp_tilt
    out = np.clip(out, M33_MIN, M33_MAX).astype(np.float32)
    if voiced_override is None:
        # Soft voicing ramp on RA avoids binary 0/1 frame-boundary transients in Glottis-NSF
        voiced_f = np.where(is_active, np.clip((ra - np.float32(0.06)) / np.float32(0.14), 0.0, 1.0), np.float32(0.0)).astype(np.float32)
    else:
        voiced_f = np.clip(np.asarray(voiced_override, dtype=np.float32).reshape(-1)[:T], 0.0, 1.0)
    if squeeze:
        return out[0], f0_hz[0:1], voiced_f[0:1]
    return out, f0_hz, voiced_f


# ---------------------------------------------------------------------------
# Pure-NumPy 165-dim Acoustic Frontend (exact replica of TorchAcoustic165Frontend)
# ---------------------------------------------------------------------------

_AC165_CACHE_LOCK = threading.Lock()
_AC165_CACHE: Optional[Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]] = None
_AC165_VTLN_CACHE: "OrderedDict[Tuple[float, float, float], Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]]" = OrderedDict()
_AC165_VTLN_CACHE_MAX = 32

VTLN_DEFAULT_BREAK_HZ = 1800.0
VTLN_ALPHA_PHARYNX_MIN = 0.75
VTLN_ALPHA_PHARYNX_MAX = 1.25
VTLN_ALPHA_ORAL_MIN = 0.80
VTLN_ALPHA_ORAL_MAX = 1.25
VTLN_BREAK_HZ_MIN = 1000.0
VTLN_BREAK_HZ_MAX = 3000.0
VTLN_MODES = ("off", "auto", "female", "female_low", "male")


def _warp_vtln_freqs(
    freqs_hz: np.ndarray,
    alpha_pharynx: float,
    alpha_oral: float,
    f_break_hz: float,
) -> np.ndarray:
    """Piecewise two-slope Fitch-Giedd vocal tract length frequency warp."""
    if not math.isfinite(float(alpha_pharynx)) or float(alpha_pharynx) <= 0.0:
        raise ValueError(f"alpha_pharynx must be finite and > 0, got {alpha_pharynx}")
    if not math.isfinite(float(alpha_oral)) or float(alpha_oral) <= 0.0:
        raise ValueError(f"alpha_oral must be finite and > 0, got {alpha_oral}")
    f = np.asarray(freqs_hz, dtype=np.float64)
    if abs(alpha_pharynx - 1.0) < 1e-4 and abs(alpha_oral - 1.0) < 1e-4:
        return f
    s_p = 1.0 / float(alpha_pharynx)
    s_o = 1.0 / float(alpha_oral)
    f_b = float(f_break_hz)
    y_b = f_b * s_p
    f_hi = min(6500.0, f_b + max(500.0, (7750.0 - y_b) / max(s_o, 0.5)))
    y_hi = y_b + (f_hi - f_b) * s_o
    tail_slope = (7950.0 - y_hi) / max(1.0, 7950.0 - f_hi)
    out = np.where(
        f <= f_b,
        f * s_p,
        np.where(
            f <= f_hi,
            y_b + (f - f_b) * s_o,
            y_hi + (f - f_hi) * tail_slope,
        ),
    )
    return np.clip(out, 0.0, 7990.0)


def _get_ac165_tables(
    alpha_pharynx: float = 1.0,
    alpha_oral: float = 1.0,
    f_break_hz: float = VTLN_DEFAULT_BREAK_HZ,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    global _AC165_CACHE
    is_identity = abs(float(alpha_pharynx) - 1.0) < 1e-4 and abs(float(alpha_oral) - 1.0) < 1e-4
    key = (round(float(alpha_pharynx), 4), round(float(alpha_oral), 4), round(float(f_break_hz), 1))
    with _AC165_CACHE_LOCK:
        if is_identity and _AC165_CACHE is not None:
            return _AC165_CACHE
        if not is_identity and key in _AC165_VTLN_CACHE:
            val = _AC165_VTLN_CACHE[key]
            _AC165_VTLN_CACHE.move_to_end(key)
            return val

    n_fft = 1024
    n_freqs = n_fft // 2 + 1
    fft_freqs = np.linspace(0.0, 8000.0, n_freqs)
    m_lo = 2595.0 * np.log10(1.0 + 40.0 / 700.0)
    m_hi = 2595.0 * np.log10(1.0 + 7600.0 / 700.0)
    base_hz = 700.0 * (10.0 ** (np.linspace(m_lo, m_hi, 82) / 2595.0) - 1.0)
    hz = base_hz if is_identity else _warp_vtln_freqs(base_hz, float(alpha_pharynx), float(alpha_oral), float(f_break_hz))
    fb = np.zeros((80, n_freqs), dtype=np.float32)
    for i in range(80):
        lo, mid, hi = hz[i], hz[i + 1], hz[i + 2]
        up = (fft_freqs - lo) / max(mid - lo, 1e-6)
        dn = (hi - fft_freqs) / max(hi - mid, 1e-6)
        fb[i] = np.maximum(0.0, np.minimum(up, dn))
    fb *= (2.0 / np.maximum(hz[2:] - hz[:-2], 1e-6))[:, None]
    hann = np.hanning(640).astype(np.float32)
    if is_identity:
        b1, b2, b3, b4, b5 = 40.0, 400.0, 2000.0, 4000.0, 7600.0
    else:
        warped_edges = _warp_vtln_freqs(
            np.array([40.0, 400.0, 2000.0, 4000.0, 7600.0], dtype=np.float64),
            float(alpha_pharynx),
            float(alpha_oral),
            float(f_break_hz),
        )
        b1, b2, b3, b4, b5 = [float(v) for v in warped_edges]
    m_low = ((fft_freqs >= b1) & (fft_freqs <= b2)).astype(np.float32)
    m_mid = ((fft_freqs >= b2) & (fft_freqs <= b3)).astype(np.float32)
    m_sng = ((fft_freqs >= b3) & (fft_freqs <= b4)).astype(np.float32)
    m_hi_b = ((fft_freqs >= b4) & (fft_freqs <= b5)).astype(np.float32)
    tables = (hann, fb.T.copy(), m_low, m_mid, m_sng, m_hi_b)
    with _AC165_CACHE_LOCK:
        if is_identity:
            _AC165_CACHE = tables
        else:
            _AC165_VTLN_CACHE[key] = tables
            _AC165_VTLN_CACHE.move_to_end(key)
            while len(_AC165_VTLN_CACHE) > _AC165_VTLN_CACHE_MAX:
                _AC165_VTLN_CACHE.popitem(last=False)
    return tables


def estimate_fitch_giedd_vtln_np(
    f0_hz: np.ndarray,
    voiced: np.ndarray,
    *,
    mode: str = "auto",
    alpha_pharynx: Optional[float] = None,
    alpha_oral: Optional[float] = None,
    f_break_hz: float = VTLN_DEFAULT_BREAK_HZ,
) -> Dict[str, Any]:
    """Resolve physiological two-slope Fitch-Giedd VTLN factors from F0 statistics or explicit overrides."""
    f0_arr = np.asarray(f0_hz, dtype=np.float64).reshape(-1)
    v_arr = np.asarray(voiced, dtype=np.float64).reshape(-1)
    n = min(len(f0_arr), len(v_arr))
    f0_arr = f0_arr[:n]
    v_arr = v_arr[:n]
    valid = f0_arr[(v_arr > 0.5) & np.isfinite(f0_arr) & (f0_arr >= 65.0) & (f0_arr <= 500.0)]
    f0_p60: Optional[float] = float(np.percentile(valid, 60)) if len(valid) >= 4 else None

    if alpha_pharynx is not None or alpha_oral is not None:
        ap = float(alpha_pharynx if alpha_pharynx is not None else 1.0)
        ao = float(alpha_oral if alpha_oral is not None else 1.0)
        mode_eff = "custom"
    else:
        mode_norm = str(mode or "auto").strip().lower()
        if mode_norm not in VTLN_MODES:
            raise ValueError(f"Unsupported vtln mode: {mode!r}")
        mode_eff = mode_norm
        if mode_norm in ("off", "male"):
            ap, ao = 1.0, 1.0
        elif mode_norm == "female":
            ap, ao = 0.86, 0.94
        elif mode_norm == "female_low":
            ap, ao = 0.91, 0.96
        else:
            if f0_p60 is None or f0_p60 <= 150.0:
                ap, ao = 1.0, 1.0
            elif f0_p60 <= 215.0:
                u = (f0_p60 - 150.0) / 65.0
                s = u * u * (3.0 - 2.0 * u)
                ap = round(1.0 - 0.14 * s, 4)
                ao = round(1.0 - 0.06 * s, 4)
            else:
                extra = min(1.0, (f0_p60 - 215.0) / 55.0)
                ap = round(0.86 - 0.04 * extra, 4)
                ao = round(0.94 - 0.03 * extra, 4)

    active = abs(ap - 1.0) >= 1e-4 or abs(ao - 1.0) >= 1e-4
    return {
        "mode": mode_eff,
        "alpha_pharynx": float(ap),
        "alpha_oral": float(ao),
        "f_break_hz": float(f_break_hz),
        "f0_p60_hz": round(f0_p60, 1) if f0_p60 is not None else None,
        "active": bool(active),
    }


def _extract_m33_spectral_core_np(
    wav_16k: np.ndarray,
    *,
    alpha_pharynx: float = 1.0,
    alpha_oral: float = 1.0,
    f_break_hz: float = VTLN_DEFAULT_BREAK_HZ,
) -> Optional[Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]]:
    wav = np.asarray(wav_16k, dtype=np.float32).reshape(-1)
    n_frames = len(wav) // HOP_16K
    if n_frames <= 0:
        return None
    wav = wav[: n_frames * HOP_16K]
    hann, mel_fb_t, m_low, m_mid, m_sng, m_hi = _get_ac165_tables(alpha_pharynx, alpha_oral, f_break_hz)

    pad = 320
    mode = "reflect" if len(wav) > pad + 160 else "edge"
    x = np.pad(wav, (pad, pad + 160), mode=mode)
    end_idx = 160 + (n_frames - 1) * HOP_16K + 640
    if len(x) < end_idx:
        x = np.pad(x, (0, end_idx - len(x)), mode="edge")
    x_off = np.ascontiguousarray(x[160:end_idx], dtype=np.float32)
    s0 = x_off.strides[0]
    frames = np.lib.stride_tricks.as_strided(x_off, shape=(n_frames, 640), strides=(s0 * HOP_16K, s0))
    w_frames = frames * hann[None, :]

    spec = (np.abs(np.fft.rfft(w_frames, n=1024, axis=-1)) ** 2).astype(np.float32)  # (T, 513)
    mel = np.matmul(spec, mel_fb_t)
    log_mel = ((np.log(np.maximum(mel, np.float32(1e-10))) + 8.0) / 4.0).astype(np.float32)
    energy = (np.log(np.mean(w_frames * w_frames, axis=-1, keepdims=True) + np.float32(1e-10)) / 4.0).astype(np.float32)
    return spec, log_mel, energy, m_low, m_mid, m_sng, m_hi


def compute_m33_log_mel_mean_np(
    wav_16k: np.ndarray,
    *,
    alpha_pharynx: float = 1.0,
    alpha_oral: float = 1.0,
    f_break_hz: float = VTLN_DEFAULT_BREAK_HZ,
) -> Optional[np.ndarray]:
    """Compute per-band log-mel mean `(80,)` over active speech frames for short-utterance reference."""
    core = _extract_m33_spectral_core_np(
        wav_16k, alpha_pharynx=alpha_pharynx, alpha_oral=alpha_oral, f_break_hz=f_break_hz,
    )
    if core is None:
        return None
    _, log_mel, energy, _, _, _, _ = core
    if len(log_mel) < 4:
        return None
    e_ref = float(np.quantile(energy[:, 0], 0.95))
    active = energy[:, 0] >= (e_ref - 1.5)
    sel = log_mel[active] if int(np.sum(active)) >= 4 else log_mel
    return sel.mean(axis=0).astype(np.float32)


def extract_m33_acoustic_165_np(
    wav_16k: np.ndarray,
    *,
    alpha_pharynx: float = 1.0,
    alpha_oral: float = 1.0,
    f_break_hz: float = VTLN_DEFAULT_BREAK_HZ,
    mel_mean_ref: Optional[np.ndarray] = None,
) -> np.ndarray:
    """Exact pure-NumPy replica of `TorchAcoustic165Frontend`, returning `(1, T, 165)` float32."""
    core = _extract_m33_spectral_core_np(
        wav_16k, alpha_pharynx=alpha_pharynx, alpha_oral=alpha_oral, f_break_hz=f_break_hz,
    )
    if core is None:
        return np.zeros((1, 0, 165), dtype=np.float32)
    spec, log_mel, energy, m_low, m_mid, m_sng, m_hi = core
    n_frames = int(log_mel.shape[0])

    delta = np.zeros_like(log_mel)
    if n_frames > 1:
        delta[1:-1] = 0.5 * (log_mel[2:] - log_mel[:-2])
        delta[0] = log_mel[1] - log_mel[0]
        delta[-1] = log_mel[-1] - log_mel[-2]

    def _band(mask: np.ndarray) -> np.ndarray:
        denom = max(1.0, float(mask.sum()))
        return (np.log((np.sum(spec * mask[None, :], axis=-1, keepdims=True) / denom) + np.float32(1e-10)) / 4.0).astype(np.float32)

    b_low, b_mid, b_sng, b_hi = _band(m_low), _band(m_mid), _band(m_sng), _band(m_hi)
    spec_cues = np.concatenate([b_mid - b_low, b_sng - b_low, b_hi - b_low, b_hi - b_mid], axis=-1)

    if mel_mean_ref is not None:
        ref_arr = np.asarray(mel_mean_ref, dtype=np.float32).reshape(-1)
        if ref_arr.shape != (80,) or not np.all(np.isfinite(ref_arr)):
            raise ValueError("mel_mean_ref must be a finite 80-dim log-mel vector")
        rel_mel = (log_mel - ref_arr[None, :]).astype(np.float32)
    else:
        rel_mel = log_mel - log_mel.mean(axis=0, keepdims=True)
    e_ref = float(np.quantile(energy[:, 0], 0.95))
    rel_energy = energy - np.float32(e_ref)

    feats = np.concatenate([rel_mel, delta, rel_energy, spec_cues], axis=-1)
    return np.ascontiguousarray(feats[None, :, :], dtype=np.float32)


# ---------------------------------------------------------------------------
# Pure-NumPy/SciPy Wide-Range F0 Frontend (20..1200 Hz) + 4-ch Pitch Cues
# ---------------------------------------------------------------------------

def _levinson_durbin(r: np.ndarray, order: int) -> np.ndarray:
    a = np.zeros(order + 1, dtype=np.float64)
    a[0] = 1.0
    e = float(r[0])
    if e <= 1e-12:
        return a
    for k in range(1, order + 1):
        acc = float(r[k])
        if k > 1:
            acc += float(np.dot(a[1:k], r[k - 1 : 0 : -1]))
        refl = max(-0.995, min(0.995, -acc / max(e, 1e-12)))
        prev = a[1:k].copy()
        a[k] = refl
        if k > 1:
            a[1:k] = prev + refl * prev[::-1]
        e *= max(1e-6, 1.0 - refl * refl)
    return a


def _lp_residual(block: np.ndarray, order: int = 18) -> np.ndarray:
    x = np.asarray(block, dtype=np.float64)
    x = x - np.mean(x)
    x_pre = np.empty_like(x)
    x_pre[0] = x[0]
    x_pre[1:] = x[1:] - 0.95 * x[:-1]
    win = x_pre * np.hanning(len(x_pre))
    n_fft = 1 << int(math.ceil(math.log2(len(win) * 2)))
    spec = np.fft.rfft(win, n=n_fft)
    r = np.fft.irfft(spec.real * spec.real + spec.imag * spec.imag, n=n_fft)[: order + 1]
    r[0] *= 1.0001
    a = _levinson_durbin(r, order)
    res = lfilter(a, [1.0], x_pre)
    res[: order + 2] = 0.0
    return res


def _analyze_subharmonic_vs_single_pulse(block: np.ndarray, lag_rep: int, sr: int = SR_16K) -> bool:
    f_rep = float(sr) / float(lag_rep)
    res = _lp_residual(block, order=18)
    n = len(res)
    if n < 1200 or float(np.mean(res * res)) < 1e-12:
        return False
    n_fft = 16384
    mag2 = np.abs(np.fft.rfft(res * np.hanning(n), n=n_fft)) ** 2
    df = sr / float(n_fft)
    max_k = min(28, int(3500.0 / max(f_rep, 10.0)))
    even_e = 0.0
    odd_e = 0.0
    n_pairs = 0
    for m in range(1, max_k // 2 + 1):
        f_o = (2 * m - 1) * f_rep
        f_e = (2 * m) * f_rep
        if f_e > 3500.0:
            break
        bw_bins = max(2, int(round(max(4.0, 0.12 * f_rep) / df)))
        io = int(round(f_o / df))
        ie = int(round(f_e / df))
        odd_e += float(np.max(mag2[max(1, io - bw_bins) : min(len(mag2), io + bw_bins + 1)]))
        even_e += float(np.max(mag2[max(1, ie - bw_bins) : min(len(mag2), ie + bw_bins + 1)]))
        n_pairs += 1
    even_odd_db = 10.0 * math.log10((even_e + 1e-15) / (odd_e + 1e-15)) if n_pairs >= 2 else 0.0

    abs_r = np.abs(res)
    sm_k = max(5, int(round(0.0012 * sr)))
    kernel = np.hanning(sm_k)
    kernel /= kernel.sum()
    env = np.convolve(abs_r, kernel, mode="same")
    env_sub = np.maximum(0.0, env - np.percentile(env, 25))
    if float(np.max(env_sub)) <= 1e-12:
        return False

    n_cycles = (n - 40) // lag_rep
    half_ratio = 0.0
    if n_cycles >= 3:
        start = (n - n_cycles * lag_rep) // 2
        folded = env_sub[start : start + n_cycles * lag_rep].reshape(n_cycles, lag_rep)
        prof = np.median(folded, axis=0)
        main_idx = int(np.argmax(prof))
        main_val = float(prof[main_idx])
        if main_val > 1e-12:
            prof_rot = np.roll(prof, -main_idx)
            lo_h = int(round(0.44 * lag_rep))
            hi_h = int(round(0.56 * lag_rep))
            mid_peak = float(np.max(prof_rot[lo_h : hi_h + 1]))
            q1 = prof_rot[int(round(0.22 * lag_rep)) : int(round(0.36 * lag_rep))]
            q2 = prof_rot[int(round(0.64 * lag_rep)) : int(round(0.78 * lag_rep))]
            quiet = float(np.median(np.concatenate([q1, q2]))) if (len(q1) and len(q2)) else 0.0
            half_ratio = max(0.0, mid_peak - quiet) / max(main_val - quiet, 1e-12)
    return bool((even_odd_db >= 2.3 and half_ratio >= 0.10) or (even_odd_db >= 5.0 and half_ratio >= 0.06))


def _norm_autocorr_lags(block: np.ndarray, max_lag: int = 802) -> np.ndarray:
    x = np.asarray(block, dtype=np.float64)
    x = x - np.mean(x)
    n = len(x)
    if n <= max_lag + 2:
        return np.zeros(max_lag + 1, dtype=np.float64)
    energy = np.r_[0.0, np.cumsum(x * x)]
    lags = np.arange(max_lag + 1)
    denom = np.sqrt(np.maximum(energy[n - lags] * (energy[-1] - energy[lags]), 0.0))
    corr = correlate(x, x, method="fft")[n - 1 : n + max_lag]
    return corr / np.maximum(denom, 1e-12)


def _veto_ambiguous_high(
    wave: np.ndarray,
    hz: np.ndarray,
    voiced: np.ndarray,
    *,
    min_hz: float = 600.0,
) -> np.ndarray:
    ambiguous = np.zeros_like(voiced, dtype=bool)
    for frame in np.flatnonzero(voiced & (hz > float(min_hz))):
        centre = frame * HOP_16K + HOP_16K // 2
        x = wave[max(0, centre - 1280) : centre + 1280].astype(np.float64)
        if len(x) < 640:
            ambiguous[frame] = True
            continue
        power = np.abs(np.fft.rfft((x - x.mean()) * np.hanning(len(x)), 8192))
        peaks = find_peaks(power)[0]
        if not len(peaks):
            ambiguous[frame] = True
            continue
        freqs = peaks * (SR_16K / 8192.0)
        f = float(hz[frame])
        carrier = np.abs(freqs - f) <= max(12.0, 0.025 * f)
        if not carrier.any():
            ambiguous[frame] = True
            continue
        strong = power[peaks] >= power[peaks[carrier]].max() * 0.126
        for order in range(2, 9):
            lower = f / order
            if lower < 45.0:
                continue
            if np.any(strong & (np.abs(freqs - lower) < max(6.0, 0.02 * lower))):
                ambiguous[frame] = True
                break
    return ambiguous


def _resolve_ambiguous_high(
    wave: np.ndarray,
    hz: np.ndarray,
    voiced: np.ndarray,
    *,
    min_hz: float = 600.0,
) -> Tuple[np.ndarray, np.ndarray]:
    """Detect harmonic octave-doubling above `min_hz` and snap to the true subharmonic when periodic.

    Returns `(veto_mask, corrected_hz)` where `corrected_hz[t] > 0` holds the verified fundamental
    (keeping the frame voiced instead of dropping it to 0) and `veto_mask[t]` marks only genuinely
    aperiodic/unresolvable high-F0 hallucinations to be cleared.
    """
    veto = np.zeros_like(voiced, dtype=bool)
    corrected = np.zeros(len(hz), dtype=np.float32)
    for frame in np.flatnonzero(voiced & (hz > float(min_hz))):
        centre = frame * HOP_16K + HOP_16K // 2
        x = wave[max(0, centre - 1280) : centre + 1280].astype(np.float64)
        if len(x) < 640:
            veto[frame] = True
            continue
        power = np.abs(np.fft.rfft((x - x.mean()) * np.hanning(len(x)), 8192))
        peaks = find_peaks(power)[0]
        if not len(peaks):
            veto[frame] = True
            continue
        freqs = peaks * (SR_16K / 8192.0)
        f = float(hz[frame])
        carrier = np.abs(freqs - f) <= max(12.0, 0.025 * f)
        if not carrier.any():
            veto[frame] = True
            continue
        strong = power[peaks] >= power[peaks[carrier]].max() * 0.126

        # Find all strong subharmonic orders; check largest order first so e.g. 4x doubling snaps to F0, not 2*F0.
        matched_sub_freqs: List[float] = []
        for order in range(8, 1, -1):
            lower = f / order
            if lower < 46.875:
                continue
            hit = strong & (np.abs(freqs - lower) < max(6.0, 0.025 * lower))
            if np.any(hit):
                hit_idx = np.flatnonzero(hit)
                best_k = hit_idx[int(np.argmax(power[peaks[hit_idx]]))]
                matched_sub_freqs.append(float(freqs[best_k]))

        if not matched_sub_freqs:
            continue

        # Verify periodicity of the candidate subharmonic on a local 80 ms block before snapping.
        blk = wave[max(0, centre - 640) : min(len(wave), centre + 640)].astype(np.float64)
        max_lag = min(380, max(40, len(blk) - 4))
        ac = _norm_autocorr_lags(blk, max_lag=max_lag) if len(blk) >= 320 else np.zeros(0, dtype=np.float64)
        snapped = 0.0
        for f_sub in matched_sub_freqs:
            lag = int(round(SR_16K / f_sub))
            if 10 <= lag < len(ac) - 1:
                lo_l = max(10, lag - 2)
                hi_l = min(len(ac) - 1, lag + 2)
                best_ac = float(np.max(ac[lo_l : hi_l + 1]))
                if best_ac >= 0.55:
                    snapped = f_sub
                    break
        if snapped > 0.0:
            corrected[frame] = np.float32(snapped)
        else:
            veto[frame] = True
    return veto, corrected


def extract_m33_wide_f0_np(wav_16k: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Extract wide-range pulse F0 (20..1200 Hz) and boolean voiced mask at 50 Hz using ONNX SwiftF0 + LP residual."""
    from onnx_inference import extract_swift_f0_50hz

    wav = np.asarray(wav_16k, dtype=np.float32).reshape(-1)
    n_frames = len(wav) // HOP_16K
    if n_frames <= 0:
        return np.zeros(0, dtype=np.float32), np.zeros(0, dtype=bool)
    wav = wav[: n_frames * HOP_16K]

    hz_sw, v_sw = extract_swift_f0_50hz(wav, fmin=46.875, fmax=1200.0, num_frames=n_frames)
    hz_sw = np.asarray(hz_sw, dtype=np.float32)[:n_frames]
    v_sw = np.asarray(v_sw, dtype=bool)[:n_frames]

    f0_pulse = np.where(v_sw, hz_sw, 0.0).astype(np.float32)
    amb_veto, corrected_hi = _resolve_ambiguous_high(wav, f0_pulse, v_sw)
    fixed_hi = corrected_hi > 0.0
    if fixed_hi.any():
        f0_pulse[fixed_hi] = corrected_hi[fixed_hi]
    if amb_veto.any():
        f0_pulse[amb_veto] = 0.0
        v_sw = v_sw & (~amb_veto)

    # Rescue >450 Hz mid-high & soprano F0 when SwiftF0 drops out
    hi_proposals = np.zeros(n_frames, dtype=np.float32)
    for t in np.flatnonzero((~v_sw) & (~amb_veto)):
        centre = t * HOP_16K + HOP_16K // 2
        blk = wav[max(0, centre - 640) : min(len(wav), centre + 640)].astype(np.float64)
        if len(blk) < 640 or float(np.mean(blk * blk)) < 1e-7:
            continue
        ac_hi = _norm_autocorr_lags(blk, max_lag=44)
        p_hi = find_peaks(ac_hi)[0]
        p_hi = p_hi[(p_hi >= 13) & (p_hi <= 36) & (ac_hi[p_hi] >= 0.86)]
        if len(p_hi):
            best_lag = int(p_hi[np.argmax(ac_hi[p_hi])])
            f_cand = SR_16K / float(best_lag)
            if 450.0 < f_cand <= F0_WIDE_MAX:
                res_hi = _lp_residual(blk, order=18)
                ac_res_hi = _norm_autocorr_lags(res_hi, max_lag=44)
                if float(ac_res_hi[best_lag]) < 0.42:
                    continue
                tmp_hz = np.zeros(n_frames, dtype=np.float32)
                tmp_v = np.zeros(n_frames, dtype=bool)
                tmp_hz[t] = f_cand
                tmp_v[t] = True
                if not _veto_ambiguous_high(wav, tmp_hz, tmp_v, min_hz=420.0)[t]:
                    hi_proposals[t] = float(f_cand)
    if n_frames >= 3 and np.any(hi_proposals > 0):
        win3_h = np.lib.stride_tricks.sliding_window_view(hi_proposals, 3)
        coh_h = (win3_h.min(axis=1) > 0.0) & (win3_h.max(axis=1) <= win3_h.min(axis=1) * (2.0 ** (1.0 / 12.0)))
        cov_h = np.zeros(n_frames, dtype=bool)
        for off in range(3):
            cov_h[off : off + len(coh_h)] |= coh_h
        confirm_hi = cov_h & (hi_proposals > 0)
        if confirm_hi.any():
            f0_pulse[confirm_hi] = hi_proposals[confirm_hi]
            v_sw = v_sw | confirm_hi

    # Inspect low / unvoiced frames with 200 ms LP residual (matches upgraded wide_f0_frontend.py)
    frames20 = wav.reshape(n_frames, HOP_16K)
    rms20 = np.sqrt(np.mean(frames20 * frames20, axis=1) + np.float32(1e-12))
    rms_p95 = float(np.percentile(rms20, 95)) if n_frames >= 5 else float(np.max(rms20))
    p15 = float(np.percentile(rms20, 15)) if n_frames >= 10 else 0.0
    noise_floor = p15 if p15 < 0.15 * rms_p95 else 0.0
    local_rms_floor = max(0.005, noise_floor * 2.0, rms_p95 * 0.045)
    core_rms_floor = max(0.0035, noise_floor * 1.6, rms_p95 * 0.030)

    low_proposals = np.zeros(n_frames, dtype=np.float32)
    low_is_dp = np.zeros(n_frames, dtype=bool)
    dp_pulse_hz = np.zeros(n_frames, dtype=np.float32)
    for t in range(n_frames):
        if v_sw[t] and float(f0_pulse[t]) >= 95.0:
            continue
        centre = t * HOP_16K + HOP_16K // 2
        blk = wav[max(0, centre - 1600) : min(len(wav), centre + 1600)].astype(np.float64)
        if len(blk) < 2400 or float(np.mean(blk * blk)) < 1e-8:
            continue
        blk_rms = float(np.sqrt(np.mean(blk * blk) + 1e-12))
        if (not v_sw[t]) and blk_rms >= 0.005:
            # Local 40/60 ms window guard: prevent 200 ms wide-window boundary leakage and mains hum false positives
            blk60 = wav[max(0, centre - 480) : min(len(wav), centre + 480)].astype(np.float64)
            blk40 = wav[max(0, centre - 320) : min(len(wav), centre + 320)].astype(np.float64)
            r60 = float(np.sqrt(np.mean(blk60 * blk60) + 1e-12)) if len(blk60) else 0.0
            r40 = float(np.sqrt(np.mean(blk40 * blk40) + 1e-12)) if len(blk40) else 0.0
            if r60 < local_rms_floor or r40 < core_rms_floor:
                continue
            if r60 < 0.25 * blk_rms or r40 < 0.20 * blk_rms:
                continue
            spec60 = np.abs(np.fft.rfft((blk60 - blk60.mean()) * np.hanning(len(blk60)), 1024)) ** 2
            e60_tot = float(spec60.sum()) + 1e-12
            lo500_60 = float(spec60[:33].sum()) / e60_tot
            mid_formant_60 = float(spec60[33:257].sum()) / e60_tot  # 500..4000 Hz vocal tract formants
            res60 = _lp_residual(blk60, order=14)
            res60_crest = float(np.percentile(np.abs(res60), 99) / (np.sqrt(np.mean(res60 * res60)) + 1e-12))
            if lo500_60 < 0.22 and res60_crest < 3.6:
                continue
            if mid_formant_60 < 0.015 and res60_crest < 3.0:
                continue

            ac = _norm_autocorr_lags(blk, max_lag=802)
            peaks = find_peaks(ac)[0]
            if not len(peaks):
                continue
            spec_b = np.abs(np.fft.rfft((blk - blk.mean()) * np.hanning(len(blk)), 4096)) ** 2
            e_tot = float(spec_b.sum()) + 1e-12
            e_lo500 = float(spec_b[:129].sum())
            hi_formant_ac = float(ac[13:60].max()) if len(ac) > 60 else 0.0
            res_lo = _lp_residual(blk, order=18)
            res_rms = float(np.sqrt(np.mean(res_lo * res_lo)) + 1e-12)
            res_crest = float(np.percentile(np.abs(res_lo), 99) / res_rms)
            if (e_lo500 / e_tot) < 0.03 and res_crest < 3.25:
                continue

            lag0 = 0
            ac0 = 0.0
            p_lo = peaks[(peaks >= 213) & (peaks <= 800)]
            if len(p_lo):
                mx_lo = float(ac[p_lo].max())
                if mx_lo >= 0.50 and mx_lo >= hi_formant_ac - 0.06:
                    c_lo = p_lo[ac[p_lo] >= max(0.50, mx_lo - 0.06)]
                    lag0 = int(c_lo[0])
                    ac0 = float(ac[lag0])
            if ac0 < 0.56:
                blk100 = wav[max(0, centre - 800) : min(len(wav), centre + 800)].astype(np.float64)
                if len(blk100) >= 1400:
                    ac100 = _norm_autocorr_lags(blk100, max_lag=560)
                    hi100_ac = float(ac100[13:60].max()) if len(ac100) > 60 else 0.0
                    p100 = find_peaks(ac100)[0]
                    p100 = p100[(p100 >= 213) & (p100 <= 560)]
                    if len(p100):
                        mx100 = float(ac100[p100].max())
                        if mx100 >= 0.50 and mx100 > ac0 and mx100 >= hi100_ac - 0.06:
                            c100 = p100[ac100[p100] >= max(0.50, mx100 - 0.05)]
                            lag0 = int(c100[0])
                            ac0 = float(ac100[lag0])
            if ac0 < 0.56 and res_crest >= 3.25:
                k_env = np.hanning(32)
                k_env /= k_env.sum()
                env_lo = np.convolve(np.abs(res_lo), k_env, mode="same")
                ac_env = _norm_autocorr_lags(env_lo, max_lag=802)
                p_env = find_peaks(ac_env)[0]
                p_env = p_env[(p_env >= 213) & (p_env <= 800)]
                if len(p_env):
                    mx_env = float(ac_env[p_env].max())
                    if mx_env >= 0.48:
                        c_env = p_env[ac_env[p_env] >= max(0.48, mx_env - 0.06)]
                        lag0 = int(c_env[0])
                        ac0 = float(ac_env[lag0])

            if lag0 >= 213 and ac0 >= 0.48:
                f_rep = SR_16K / float(lag0)
                is_dp = _analyze_subharmonic_vs_single_pulse(blk, lag0, SR_16K)
                if is_dp and lag0 >= 300:
                    low_is_dp[t] = True
                    dp_pulse_hz[t] = float(2.0 * f_rep)
                    low_proposals[t] = float(f_rep)
                elif lag0 >= 341 or ac0 >= 0.50:
                    low_proposals[t] = float(f_rep)

    dp_rescue = low_is_dp & (dp_pulse_hz >= 40.0) & (dp_pulse_hz <= 200.0)
    if dp_rescue.any():
        f0_pulse[dp_rescue] = dp_pulse_hz[dp_rescue]
        v_sw = v_sw | dp_rescue

    single_cand = (low_proposals > 0.0) & (~low_is_dp) & (low_proposals <= 75.0)
    if n_frames >= 2 and single_cand.any():
        cont = np.where(v_sw, f0_pulse, np.where(single_cand, low_proposals, 0.0))
        win2 = np.lib.stride_tricks.sliding_window_view(cont, 2)
        coherent = (win2.min(axis=1) > 0.0) & (win2.max(axis=1) <= win2.min(axis=1) * (2.0 ** (3.0 / 12.0)))
        covered = np.zeros(n_frames, dtype=bool)
        for off in range(2):
            covered[off : off + len(coherent)] |= coherent
        confirm_low = covered & single_cand
        if confirm_low.any():
            f0_pulse[confirm_low] = low_proposals[confirm_low]
            v_sw = v_sw | confirm_low

    return f0_pulse.astype(np.float32), v_sw.astype(bool)


def compute_m33_pitch_cues_np(wav_16k: np.ndarray, f0_pulse_hz: np.ndarray, voiced: np.ndarray) -> np.ndarray:
    """Exact pure-NumPy replica of `compute_pitch_cues_torch`, returning `(1, T, 4)` float32."""
    wav = np.asarray(wav_16k, dtype=np.float32).reshape(-1)
    f0 = np.asarray(f0_pulse_hz, dtype=np.float32).reshape(-1)
    v_bool = np.asarray(voiced, dtype=bool).reshape(-1)
    T = len(f0)
    if T == 0:
        return np.zeros((1, 0, 4), dtype=np.float32)

    f0_eff = np.where(v_bool & (f0 > 1.0), f0, np.float32(125.0))
    f0_eff = np.clip(f0_eff, F0_WIDE_MIN, F0_WIDE_MAX)
    log_f0 = (2.0 * (np.log(f0_eff) - _LOG_F0_MIN) / (_LOG_F0_MAX - _LOG_F0_MIN) - 1.0).astype(np.float32)
    log_f0 = np.where(v_bool, log_f0, np.float32(0.0))

    max_lag = 960
    win = 480
    pad_l = max_lag + win // 2
    pad_r = max_lag + win // 2 + HOP_16K
    w_pad = np.pad(wav[: max(len(wav), T * HOP_16K)], (pad_l, pad_r), mode="constant", constant_values=0.0)
    if len(w_pad) < T * HOP_16K + pad_l + pad_r:
        w_pad = np.pad(w_pad, (0, T * HOP_16K + pad_l + pad_r - len(w_pad)), mode="constant", constant_values=0.0)

    centres = np.arange(T, dtype=np.int64) * HOP_16K + (HOP_16K // 2) + pad_l
    rel = np.arange(-win // 2, win // 2, dtype=np.int64)
    x0 = w_pad[centres[:, None] + rel[None, :]]  # (T, win)
    x0 = x0 - x0.mean(axis=-1, keepdims=True)
    n0 = np.maximum(np.linalg.norm(x0, axis=-1), np.float32(1e-7))

    lag1 = np.clip(np.rint(float(SR_16K) / f0_eff).astype(np.int64), 13, max_lag)
    lag2 = np.clip(lag1 * 2, 26, max_lag)

    def _corr_at(lags: np.ndarray) -> np.ndarray:
        x1 = w_pad[centres[:, None] + lags[:, None] + rel[None, :]]
        x1 = x1 - x1.mean(axis=-1, keepdims=True)
        n1 = np.maximum(np.linalg.norm(x1, axis=-1), np.float32(1e-7))
        return np.clip(np.sum(x0 * x1, axis=-1) / (n0 * n1), -1.0, 1.0).astype(np.float32)

    ac1 = np.where(v_bool, _corr_at(lag1), np.float32(0.0))
    valid_2t = v_bool & ((lag1 * 2) <= max_lag)
    ac2 = np.where(valid_2t, _corr_at(lag2), ac1)
    cues = np.stack([log_f0, v_bool.astype(np.float32), ac1, ac2], axis=-1)
    return np.ascontiguousarray(cues[None, :, :], dtype=np.float32)


# ---------------------------------------------------------------------------
# Pure-NumPy 24 kHz Glottis-NSF + 100 Hz Complex Vocos STFT / iSTFT
# ---------------------------------------------------------------------------

def _periodic_hann(n_fft: int) -> np.ndarray:
    k = np.arange(n_fft, dtype=np.float64)
    return (0.5 - 0.5 * np.cos(2.0 * np.pi * k / float(n_fft))).astype(np.float32)


def _stft_100hz_center(wav_24k: np.ndarray, n_fft: int = N_FFT_24K, hop: int = HOP_STFT_24K) -> np.ndarray:
    """Exact replica of `torch.stft(..., n_fft=1024, hop_length=240, window=torch.hann_window(1024), center=True)`."""
    x = np.asarray(wav_24k, dtype=np.float32).reshape(-1)
    pad = n_fft // 2
    mode = "reflect" if len(x) > pad else "constant"
    padded = np.ascontiguousarray(np.pad(x, (pad, pad), mode=mode), dtype=np.float32)
    n_frames = 1 + (len(padded) - n_fft) // hop
    s0 = padded.strides[0]
    frames = np.lib.stride_tricks.as_strided(padded, shape=(n_frames, n_fft), strides=(s0 * hop, s0))
    win = _periodic_hann(n_fft)
    spec = np.fft.rfft(frames * win[None, :], n=n_fft, axis=-1)  # (F_t, 513)
    return np.ascontiguousarray(spec.T, dtype=np.complex64)  # (513, F_t)


def _istft_100hz_center(spec: np.ndarray, length: int, n_fft: int = N_FFT_24K, hop: int = HOP_STFT_24K) -> np.ndarray:
    """Exact overlap-add replica of `torch.istft(..., center=True, length=length)`."""
    # spec: (513, F_t)
    win = _periodic_hann(n_fft).astype(np.float64)
    n_frames = spec.shape[1]
    frames_time = np.fft.irfft(spec.T, n=n_fft, axis=-1).astype(np.float64) * win[None, :]  # (F_t, n_fft)
    out_len = n_fft + hop * max(0, n_frames - 1)
    y = np.zeros(out_len, dtype=np.float64)
    win_sq = np.zeros(out_len, dtype=np.float64)
    w2 = win * win
    for i in range(n_frames):
        s = i * hop
        y[s : s + n_fft] += frames_time[i]
        win_sq[s : s + n_fft] += w2
    pad = n_fft // 2
    y_trim = y[pad : pad + length]
    w_trim = win_sq[pad : pad + length]
    return np.ascontiguousarray(y_trim / np.maximum(w_trim, 1e-8), dtype=np.float32)


def _upsample_linear_align_false(arr_t: np.ndarray, target_len: int) -> np.ndarray:
    """Exact replica of `F.interpolate(x, size=target_len, mode='linear', align_corners=False)`."""
    t_len = len(arr_t)
    if t_len == 0 or target_len == 0:
        return np.zeros(target_len, dtype=np.float32)
    if t_len == 1:
        return np.full(target_len, float(arr_t[0]), dtype=np.float32)
    coord = (np.arange(target_len, dtype=np.float64) + 0.5) * (float(t_len) / float(target_len)) - 0.5
    coord = np.clip(coord, 0.0, float(t_len - 1))
    return np.interp(coord, np.arange(t_len, dtype=np.float64), arr_t.astype(np.float64)).astype(np.float32)


def _fill_unvoiced_f0_smooth_np(f0_hz: np.ndarray, voiced: np.ndarray, *, f0_max: float = F0_WIDE_MAX) -> np.ndarray:
    """Exact NumPy replica of `_fill_unvoiced_f0_smooth` (smoothly bridges voiced F0 across unvoiced gaps)."""
    f0 = np.clip(np.asarray(f0_hz, dtype=np.float32).reshape(-1), F0_WIDE_MIN, f0_max)
    v = np.asarray(voiced, dtype=np.float32).reshape(-1) > 0.5
    T = len(f0)
    if T <= 1:
        return np.where(v, f0, np.float32(120.0)).astype(np.float32)
    idx = np.arange(T, dtype=np.int64)
    fwd_idx = np.maximum.accumulate(np.where(v, idx, -1))
    rev_v = v[::-1]
    rev_idx = np.maximum.accumulate(np.where(rev_v, idx, -1))
    bwd_idx = (T - 1) - rev_idx[::-1]
    fwd_valid = fwd_idx >= 0
    bwd_valid = rev_idx[::-1] >= 0
    f0_fwd = f0[np.clip(fwd_idx, 0, T - 1)]
    f0_bwd = f0[np.clip(bwd_idx, 0, T - 1)]
    both = fwd_valid & bwd_valid
    dist_l = np.maximum(idx - fwd_idx, 0).astype(np.float32)
    dist_r = np.maximum(bwd_idx - idx, 0).astype(np.float32)
    alpha = dist_l / (dist_l + dist_r + np.float32(1e-6))
    f0_bridge = (1.0 - alpha) * f0_fwd + alpha * f0_bwd
    filled = np.where(
        v,
        f0,
        np.where(both, f0_bridge, np.where(fwd_valid, f0_fwd, np.where(bwd_valid, f0_bwd, np.float32(120.0)))),
    )
    return np.clip(filled, F0_WIDE_MIN, f0_max).astype(np.float32)


def synthesize_glottis_nsf_24k_np(
    m33_norm: np.ndarray,
    f0_hz: np.ndarray,
    voiced: np.ndarray,
    nsf_params: Dict[str, Any],
    *,
    seed: int = 20261203,
) -> np.ndarray:
    """Pure-NumPy exact V2-Clean replica of `GlottisNSF24k` producing `(T * 480,)` float32 @ 24 kHz."""
    m = np.asarray(m33_norm, dtype=np.float32)
    f0 = np.asarray(f0_hz, dtype=np.float32).reshape(-1)
    v = np.asarray(voiced, dtype=np.float32).reshape(-1)
    T = m.shape[0]
    L = T * HOP_24K
    if T == 0:
        return np.zeros(0, dtype=np.float32)

    pr_01 = np.clip((m[:, M33_INDEX["PR"]] + 1.0) * 0.5, 0.0, 1.0)
    ra_01 = np.clip((m[:, M33_INDEX["RA"]] + 1.0) * 0.5, 0.0, 1.0)
    dp_01 = np.clip((m[:, M33_INDEX["DP"]] + 1.0) * 0.5, 0.0, 1.0)
    skew_m11 = np.clip(m[:, M33_INDEX["SKEW"]], -1.0, 1.0)
    reg_01 = np.clip((m[:, M33_INDEX["REG"]] + 1.0) * 0.5, 0.0, 1.0)
    asp_g = np.clip((m[:, M33_INDEX["ASP_G"]] + 1.0) * 0.5, 0.0, 1.0)
    asp_tilt = np.clip(m[:, M33_INDEX["ASP_TILT"]], -1.0, 1.0)
    shim_01 = np.clip((m[:, M33_INDEX["SHIM"]] + 1.0) * 0.5, 0.0, 1.0)

    v_gate = np.clip(np.clip(v, 0.0, 1.0) * ra_01 * (pr_01 > 0.02).astype(np.float32), 0.0, 1.0)
    v2_clean = bool(nsf_params.get("v2_clean_nsf", False))
    if v2_clean:
        f0_safe = _fill_unvoiced_f0_smooth_np(f0, v)
    else:
        f0_safe = np.where(v > 0.5, np.clip(f0, F0_WIDE_MIN, F0_WIDE_MAX), np.float32(125.0))

    f0_up = _upsample_linear_align_false(f0_safe, L)
    v_up = _upsample_linear_align_false(v_gate, L)
    pr_up = _upsample_linear_align_false(pr_01, L)
    dp_up = _upsample_linear_align_false(dp_01, L)
    skew_up = _upsample_linear_align_false(skew_m11, L)
    reg_up = _upsample_linear_align_false(reg_01, L)
    asp_g_up = _upsample_linear_align_false(asp_g, L)
    asp_t_up = _upsample_linear_align_false(asp_tilt, L)
    shim_up = _upsample_linear_align_false(shim_01, L)

    step_cycles = f0_up.astype(np.float64) / float(SR_24K)
    cum_cycles = np.cumsum(step_cycles)
    frac_cycles = np.remainder(cum_cycles, 1.0).astype(np.float32)

    harm_w = np.asarray(nsf_params["harm_mix_weight"], dtype=np.float32).reshape(-1)
    n_harm = len(harm_w)
    taper = np.ones(n_harm, dtype=np.float32)
    if v2_clean and n_harm >= 16:
        k0 = n_harm - 12
        u = np.linspace(0.0, math.pi, n_harm - k0, dtype=np.float32)
        taper[k0:] = (0.5 * (1.0 + np.cos(u))).astype(np.float32)
    creak_imp = (
        np.clip(dp_up * np.float32(0.9) + (np.clip(np.float32(75.0) - f0_up, 0.0, 55.0) / np.float32(55.0)) * np.float32(0.65), 0.0, 0.70)
        if v2_clean
        else None
    )
    tilt_slope = np.clip(0.045 + 0.07 * reg_up - 0.03 * skew_up, 0.015, 0.16)
    exc_harm = np.zeros(L, dtype=np.float32)
    two_pi = np.float32(2.0 * math.pi)
    nyq_hi = np.float32(0.48 * SR_24K)
    nyq_bw = np.float32(0.04 * SR_24K)
    base_phase = two_pi * frac_cycles
    for k_idx in range(n_harm):
        k_val = np.float32(k_idx + 1)
        freqs = f0_up * k_val
        nyq_mask = np.clip((nyq_hi - freqs) / nyq_bw, 0.0, 1.0)
        if not np.any(nyq_mask):
            break
        w_eff = harm_w[k_idx] * taper[k_idx]
        if w_eff == 0.0:
            continue
        tilt_w = np.exp(-tilt_slope * np.float32(k_idx))
        phase_k = base_phase * k_val
        if creak_imp is not None:
            basis = (np.float32(1.0) - creak_imp) * np.sin(phase_k) + creak_imp * np.cos(phase_k)
        else:
            basis = np.sin(phase_k)
        exc_harm += (w_eff * basis * nyq_mask * tilt_w).astype(np.float32)

    p_half = (two_pi * np.remainder(cum_cycles * 0.5, 1.0).astype(np.float32)).astype(np.float32)
    p_third = (two_pi * np.remainder(cum_cycles / 3.0, 1.0).astype(np.float32)).astype(np.float32)
    sub_gain = float(np.clip(float(nsf_params["sub_gain"]), 0.08, 1.2))
    asp_gain = float(np.clip(float(nsf_params["asp_gain"]), 0.08, 1.2))
    unv_gain = float(np.clip(float(nsf_params["unv_gain"]), 0.02, 0.5))
    sub_wave = (0.75 * np.sin(p_half) + 0.25 * np.sin(p_third)) * (dp_up * sub_gain)
    odd_even_mod = 1.0 - 0.45 * dp_up * (0.5 * (1.0 - np.cos(p_half)))

    rng = np.random.default_rng(seed)
    cycle_idx = np.remainder(np.floor(cum_cycles).astype(np.int64), 4096)
    rand_table = (rng.random(4096, dtype=np.float32) * 2.0 - 1.0).astype(np.float32)
    shim_mod = 1.0 + 0.22 * shim_up * rand_table[cycle_idx]
    voiced_exc = (exc_harm * odd_even_mod * shim_mod + sub_wave) * v_up * (0.3 + 0.7 * pr_up)

    w_noise = rng.standard_normal(L).astype(np.float32)
    w_pad = np.pad(w_noise, (2, 2), mode="reflect")
    lo_noise = np.convolve(w_pad, np.full(5, 0.2, dtype=np.float32), mode="valid")
    hi_noise = w_noise - lo_noise
    bright_mix = np.clip((asp_t_up + 1.0) * 0.5, 0.0, 1.0)
    shaped_asp = (bright_mix * hi_noise + (1.0 - bright_mix) * lo_noise) * (asp_g_up * pr_up * asp_gain)
    unvoiced_noise = hi_noise * ((1.0 - v_up) * pr_up * unv_gain)

    exc = voiced_exc + shaped_asp + unvoiced_noise
    return np.ascontiguousarray(np.clip(exc, -1.5, 1.5), dtype=np.float32)


def synthesize_glottis_nsf_v3_24k_np(
    m33_norm: np.ndarray,
    f0_hz: np.ndarray,
    voiced: np.ndarray,
    *,
    nsf_params: Optional[Dict[str, Any]] = None,
    seed: int = 20261203,
    jit_rand_100hz: Optional[np.ndarray] = None,
    shim_rand_table: Optional[np.ndarray] = None,
    w_noise: Optional[np.ndarray] = None,
) -> Tuple[np.ndarray, np.ndarray]:
    """Pure-NumPy exact replica of `GlottisNSF24kV3` (V3.1 & V3.2-Clean) returning `(exc_har, exc_noi)` @ 24 kHz."""
    m = np.asarray(m33_norm, dtype=np.float32)
    f0 = np.asarray(f0_hz, dtype=np.float32).reshape(-1)
    v = np.asarray(voiced, dtype=np.float32).reshape(-1)
    T = m.shape[0]
    L = T * HOP_24K
    if T == 0:
        z = np.zeros(0, dtype=np.float32)
        return z, z

    cfg = nsf_params or {}
    v3_clean = bool(cfg.get("v3_clean_nsf", False))
    w_imp_decay = float(cfg.get("w_imp_decay", 0.055 if v3_clean else 0.022))
    jit_fl = float(cfg.get("jit_fl", 0.015 if v3_clean else 0.025))
    jit_dp = float(cfg.get("jit_dp", 0.032 if v3_clean else 0.055))
    jit_rescue = float(cfg.get("jit_rescue", 0.045 if v3_clean else 0.080))
    jit_cap = float(cfg.get("jit_cap", 0.085 if v3_clean else 0.140))

    pr_01 = np.clip((m[:, M33_INDEX["PR"]] + 1.0) * 0.5, 0.0, 1.0)
    ra_raw = np.clip(m[:, M33_INDEX["RA"]], -1.0, 1.0)
    fl_01 = np.clip((m[:, M33_INDEX["FL"]] + 1.0) * 0.5, 0.0, 1.0)
    dp_01 = np.clip((m[:, M33_INDEX["DP"]] + 1.0) * 0.5, 0.0, 1.0)
    skew_m11 = np.clip(m[:, M33_INDEX["SKEW"]], -1.0, 1.0)
    reg_01 = np.clip((m[:, M33_INDEX["REG"]] + 1.0) * 0.5, 0.0, 1.0)
    shim_01 = np.clip((m[:, M33_INDEX["SHIM"]] + 1.0) * 0.5, 0.0, 1.0)

    v_in = np.clip(v, 0.0, 1.0)
    creak_rescue = (
        np.clip((dp_01 - 0.10) / 0.16, 0.0, 1.0)
        * np.clip((ra_raw - 0.10) / 0.18, 0.0, 1.0)
        * (pr_01 > 0.08).astype(np.float32)
    )
    v_eff = np.maximum(v_in, creak_rescue)
    ra_drive = np.clip((ra_raw + 0.25) / 1.25, 0.0, 1.0)
    v_gate = np.clip(v_eff * ra_drive * (pr_01 > 0.02).astype(np.float32), 0.0, 1.0)

    f0_filled = _fill_unvoiced_f0_smooth_np(f0, v)
    f0_fry_cap = np.clip(np.float32(58.0) - np.float32(20.0) * dp_01, 32.0, 62.0)
    is_rescued_only = (v_in < 0.5) & (creak_rescue > 0.05) & (f0_filled > 95.0)
    f0_safe = np.where(is_rescued_only, f0_fry_cap, f0_filled).astype(np.float32)

    f0_up = _upsample_linear_align_false(f0_safe, L)
    v_up = _upsample_linear_align_false(v_gate, L)
    pr_up = _upsample_linear_align_false(pr_01, L)
    fl_up = _upsample_linear_align_false(fl_01, L)
    dp_up = _upsample_linear_align_false(dp_01, L)
    skew_up = _upsample_linear_align_false(skew_m11, L)
    reg_up = _upsample_linear_align_false(reg_01, L)
    shim_up = _upsample_linear_align_false(shim_01, L)
    rescue_up = _upsample_linear_align_false(creak_rescue, L)

    rng = np.random.default_rng(seed)
    if jit_rand_100hz is None:
        jit_rand_100hz = rng.standard_normal(T * 2).astype(np.float32)
    else:
        jit_rand_100hz = np.asarray(jit_rand_100hz, dtype=np.float32).reshape(-1)
    jit_up = np.clip(_upsample_linear_align_false(jit_rand_100hz, L), -2.0, 2.0)
    jit_depth = np.clip(
        jit_fl * np.clip(fl_up - 0.25, 0.0, 0.75) + jit_dp * dp_up + jit_rescue * rescue_up,
        0.0,
        jit_cap,
    )
    f0_jit = np.clip(f0_up * (1.0 + jit_depth * jit_up), F0_WIDE_MIN, F0_WIDE_MAX).astype(np.float32)

    step_cycles = f0_jit.astype(np.float64) / float(SR_24K)
    cum_cycles = np.cumsum(step_cycles)
    frac_cycles = np.remainder(cum_cycles, 1.0).astype(np.float32)

    n_harm = 64
    taper = np.ones(n_harm, dtype=np.float32)
    k0 = n_harm - 12
    taper[k0:] = (0.5 * (1.0 + np.cos(np.linspace(0.0, math.pi, n_harm - k0, dtype=np.float32)))).astype(np.float32)
    ks = np.arange(1, n_harm + 1, dtype=np.float32)
    w_modal = np.power(ks, -0.85)
    w_modal = (w_modal / w_modal.sum()).astype(np.float32)
    w_imp = np.exp(-np.float32(w_imp_decay) * (ks - 1.0))
    w_imp = (w_imp / w_imp.sum()).astype(np.float32)

    tilt_slope = np.clip(0.042 + 0.075 * reg_up - 0.028 * skew_up, 0.015, 0.16)
    modal_harm = np.zeros(L, dtype=np.float32)
    imp_harm = np.zeros(L, dtype=np.float32)
    two_pi = np.float32(2.0 * math.pi)
    nyq_hi = np.float32(0.48 * SR_24K)
    nyq_bw = np.float32(0.04 * SR_24K)
    base_phase = two_pi * frac_cycles
    for k_idx in range(n_harm):
        k_val = np.float32(k_idx + 1)
        freqs = f0_jit * k_val
        nyq_mask = np.clip((nyq_hi - freqs) / nyq_bw, 0.0, 1.0)
        if not np.any(nyq_mask):
            break
        tp = taper[k_idx]
        if tp == 0.0:
            continue
        tilt_w = np.exp(-tilt_slope * np.float32(k_idx)) * tp
        phase_k = base_phase * k_val
        modal_harm += (np.sin(phase_k) * nyq_mask * tilt_w * w_modal[k_idx]).astype(np.float32)
        imp_harm += (np.cos(phase_k) * nyq_mask * tp * w_imp[k_idx]).astype(np.float32)

    creak_amt = np.clip(
        dp_up * np.float32(1.15)
        + (np.clip(np.float32(78.0) - f0_jit, 0.0, 58.0) / np.float32(58.0)) * np.float32(0.85)
        + rescue_up * np.float32(0.70),
        0.0,
        1.0,
    )
    exc_core = (np.float32(1.0) - creak_amt) * modal_harm + creak_amt * (imp_harm * np.float32(1.35))

    p_half = (two_pi * np.remainder(cum_cycles * 0.5, 1.0).astype(np.float32)).astype(np.float32)
    p_third = (two_pi * np.remainder(cum_cycles / 3.0, 1.0).astype(np.float32)).astype(np.float32)
    odd_even_mod = 1.0 - 0.82 * dp_up * (0.5 * (1.0 - np.cos(p_half)))
    hi_f0_gate = np.clip(f0_jit - np.float32(160.0), 0.0, 140.0) / np.float32(140.0)
    tri_mod = 1.0 - 0.42 * dp_up * hi_f0_gate * (0.5 * (1.0 - np.cos(p_third)))
    sub_wave = (0.75 * np.sin(p_half) + 0.25 * np.sin(p_third)) * (0.16 * dp_up)

    cycle_idx = np.remainder(np.floor(cum_cycles).astype(np.int64), 4096)
    if shim_rand_table is None:
        rand_table = (rng.random(4096, dtype=np.float32) * 2.0 - 1.0).astype(np.float32)
    else:
        rand_table = np.asarray(shim_rand_table, dtype=np.float32).reshape(-1)
    shim_mod = np.clip(1.0 + 0.38 * shim_up * rand_table[cycle_idx], 0.35, 1.65)

    exc_har = (exc_core * odd_even_mod * tri_mod * shim_mod + sub_wave) * v_up * (0.3 + 0.7 * pr_up)

    # High-register creaky falsetto pulse train gating (active strictly when REG > 0.35, DP > 0.30, F0 > 180 Hz):
    # At falsetto F0 (~300-400 Hz), 0.5x subharmonic alone still sounds tonal; adding an organic ~44 Hz glottal
    # pulse gate renders unmistakable creaky pulses atop the thin high-register carrier without affecting modal/creaky/falsetto.
    hi_creak_gate = (
        np.clip((reg_up - np.float32(0.35)) / np.float32(0.25), 0.0, 1.0)
        * np.clip((dp_up - np.float32(0.30)) / np.float32(0.40), 0.0, 1.0)
        * np.clip((f0_jit - np.float32(180.0)) / np.float32(80.0), 0.0, 1.0)
    )
    if bool(np.any(hi_creak_gate > np.float32(1e-3))):
        t_sec = np.arange(L, dtype=np.float64) / float(SR_24K)
        pulse_hz = 44.0 + 4.5 * np.sin(2.0 * math.pi * 3.7 * t_sec + 0.6) + 2.5 * np.sin(2.0 * math.pi * 7.1 * t_sec + 1.9)
        pulse_frac = np.remainder(np.cumsum(pulse_hz / float(SR_24K)), 1.0).astype(np.float32)
        pulse_env = np.float32(0.20) + np.float32(0.80) * np.power(
            np.float32(0.5) * (np.float32(1.0) + np.cos(two_pi * pulse_frac)),
            np.float32(2.4),
        )
        exc_har = exc_har * (np.float32(1.0) - hi_creak_gate + hi_creak_gate * (pulse_env * np.float32(1.35)))

    exc_har = np.ascontiguousarray(np.clip(exc_har, -1.5, 1.5), dtype=np.float32)

    if w_noise is None:
        w_noise = rng.standard_normal(L).astype(np.float32)
    else:
        w_noise = np.asarray(w_noise, dtype=np.float32).reshape(-1)
    exc_noi = np.ascontiguousarray(np.clip(w_noise * np.float32(0.25), -1.5, 1.5), dtype=np.float32)
    return exc_har, exc_noi


# ---------------------------------------------------------------------------
# Model Path Resolution & Thread-Safe ONNX Runtime Cache
# ---------------------------------------------------------------------------

def _first_existing(candidates: Sequence[Optional[Path]]) -> Optional[Path]:
    for path in candidates:
        if path is not None and path.is_file():
            return path
    return None


def _slot_active_path(slot_name: str) -> Optional[Path]:
    try:
        from model_registry_runtime import LOCAL_MODEL_MANAGER
        p = LOCAL_MODEL_MANAGER.active_path(slot_name)
        return p if p.is_file() else None
    except Exception:
        return None


def find_vocoder_nsf_sidecar(voc_path: Optional[Path]) -> Optional[Path]:
    if voc_path is None:
        return None
    direct = _first_existing((
        voc_path.with_name("tract2vox_m33_24k_nsf_params.json"),
        voc_path.parent / "tract2vox_m33_24k_nsf_params.json",
    ))
    if direct is not None:
        return direct
    try:
        resolved = voc_path.resolve()
        for root in (M33_V1_ROOT, M33_CKPT_ROOT, M33_CUSTOM_ROOT):
            if root.exists() and resolved.is_relative_to(root.resolve()):
                hit = _first_existing((M33_V1_ROOT / "tract2vox_m33_24k_nsf_params.json",))
                if hit is not None:
                    return hit
    except Exception:
        pass
    return _first_existing((M33_BUNDLE_ROOT / "Tract2Vox-Lite" / "tract2vox_m33_24k_nsf_params.json",))


_M33_SIG_CACHE: Dict[Tuple[str, int, Tuple[str, ...]], bool] = {}


def _read_onnx_input_names_pb(path: Path) -> Optional[set[str]]:
    """Parse ONNX protobuf GraphProto.input names without instantiating an ORT InferenceSession."""
    from model_registry_runtime import _read_varint

    raw = path.read_bytes()
    pos, end = 0, len(raw)
    names: set[str] = set()
    found_graph = False
    while pos < end:
        tag, pos = _read_varint(raw, pos)
        fn, wire = tag >> 3, tag & 7
        if wire == 0:
            _, pos = _read_varint(raw, pos)
        elif wire == 1:
            pos += 8
        elif wire == 5:
            pos += 4
        elif wire == 2:
            ln, pos = _read_varint(raw, pos)
            sub_end = min(end, pos + ln)
            if fn == 7:
                found_graph = True
                g_pos = pos
                while g_pos < sub_end:
                    gtag, g_pos = _read_varint(raw, g_pos)
                    gfn, gwire = gtag >> 3, gtag & 7
                    if gwire == 0:
                        _, g_pos = _read_varint(raw, g_pos)
                    elif gwire == 1:
                        g_pos += 8
                    elif gwire == 5:
                        g_pos += 4
                    elif gwire == 2:
                        tln, g_pos = _read_varint(raw, g_pos)
                        tend = min(sub_end, g_pos + tln)
                        if gfn == 11:
                            vpos = g_pos
                            while vpos < tend:
                                vtag, vpos = _read_varint(raw, vpos)
                                vfn, vwire = vtag >> 3, vtag & 7
                                if vwire == 0:
                                    _, vpos = _read_varint(raw, vpos)
                                elif vwire == 1:
                                    vpos += 8
                                elif vwire == 5:
                                    vpos += 4
                                elif vwire == 2:
                                    sln, vpos = _read_varint(raw, vpos)
                                    if vfn == 1:
                                        names.add(raw[vpos : min(tend, vpos + sln)].decode("utf-8", errors="replace"))
                                        break
                                    vpos += sln
                                else:
                                    break
                        g_pos = tend
                    else:
                        break
            pos = sub_end
        else:
            break
    return names if found_graph else None


def _is_m33_onnx_path(path: Optional[Path], required_inputs: Tuple[str, ...]) -> bool:
    if path is None or not path.is_file():
        return False
    try:
        mtime = path.stat().st_mtime_ns
    except OSError:
        return False
    key = (str(path), mtime, required_inputs)
    with _SESSION_LOCK:
        cached = _M33_SIG_CACHE.get(key)
        if cached is not None:
            return cached
    try:
        names = _read_onnx_input_names_pb(path)
        if names is None:
            ok = False
        else:
            ok = all(req in names for req in required_inputs)
    except Exception:
        ok = False
    with _SESSION_LOCK:
        _M33_SIG_CACHE[key] = ok
    return ok


def resolve_m33_model_paths() -> Dict[str, Optional[Path]]:
    """Locate active M33 ONNX models via LOCAL_MODEL_MANAGER first (works in both dev & portable EXE)."""
    inv_slot = _slot_active_path("Vox2Tract-Lite")
    voc_slot = _slot_active_path("Tract2Vox-Lite")
    spk_slot = _slot_active_path("Vox2Spk-Lite")

    # Prefer active registry slots whenever their ONNX graph carries M33 signatures; fallback to staged m33_v1 / checkpoints
    inverter = _first_existing((
        inv_slot if _is_m33_onnx_path(inv_slot, ("acoustic_165", "pitch_4")) else None,
        M33_V1_ROOT / "vox2tract_m33_lite_fp16s.onnx",
        M33_CKPT_ROOT / "vox2tract_m33_student_xl" / "vox2tract_m33_lite_fp16s.onnx",
        M33_CUSTOM_ROOT / "vox2tract_m33_lite_fp16s.onnx",
        M33_CKPT_ROOT / "vox2tract_m33_student" / "vox2tract_m33_lite_fp16s.onnx",
    ))
    vocoder = _first_existing((
        voc_slot if (_is_m33_onnx_path(voc_slot, ("m33_norm", "exc_log_mag")) and find_vocoder_nsf_sidecar(voc_slot) is not None) else None,
        M33_V1_ROOT / "tract2vox_m33_24k_fp16s.onnx",
        M33_CKPT_ROOT / "tract2vox_m33_24k_hybrid_v5" / "tract2vox_m33_24k_fp16s.onnx",
        M33_CUSTOM_ROOT / "tract2vox_m33_24k_fp16s.onnx",
    ))
    vocoder_nsf = find_vocoder_nsf_sidecar(vocoder)
    speaker = _first_existing((
        spk_slot,
        M33_V1_ROOT / "vox2spk_v3_web_fp16s.onnx",
        M33_CKPT_ROOT / "vox2spk_v3_3_global" / "vox2spk_v3_web_fp16s.onnx",
        M33_CKPT_ROOT / "vox2spk_v3_2_xl" / "vox2spk_v3_web_fp16s.onnx",
        M33_CUSTOM_ROOT / "vox2spk_v3_web_fp16s.onnx",
    ))
    native_dll = _first_existing((
        M33_NATIVE_ROOT / "native_m33_avx2" / "VocalTractLabM33.dll",
        M33_NATIVE_ROOT / "native_m33" / "VocalTractLabM33.dll",
    ))
    return {
        "inverter": inverter,
        "vocoder": vocoder,
        "vocoder_nsf": vocoder_nsf,
        "speaker": speaker,
        "native_dll": native_dll,
    }


def is_m33_voice_morph_available() -> bool:
    paths = resolve_m33_model_paths()
    return all(paths[k] is not None for k in ("inverter", "vocoder", "vocoder_nsf", "speaker"))


_SESSION_LOCK = threading.Lock()
_SESSIONS: Dict[Tuple[str, str, int], ort.InferenceSession] = {}
_NSF_CACHE: Dict[Tuple[str, int], Dict[str, Any]] = {}
_CANONICAL_M33_CACHE: Dict[Tuple[str, int], Dict[str, Any]] = {}
_REF_DYNAMIC_M33_CACHE: Dict[Tuple[str, int], Dict[str, Any]] = {}
_ALIGN_VOCAB_CACHE: Dict[Tuple[str, int], Dict[str, Any]] = {}


def clear_m33_caches() -> None:
    """Clear cached M33 ONNX sessions and sidecars on model hot-swap or unload."""
    with _SESSION_LOCK:
        _SESSIONS.clear()
        _NSF_CACHE.clear()
        _CANONICAL_M33_CACHE.clear()
        _REF_DYNAMIC_M33_CACHE.clear()
        _ALIGN_VOCAB_CACHE.clear()
        _M33_SIG_CACHE.clear()


def _require_m33_slot_session(slot_name: str, fallback_path: Path, device: str) -> ort.InferenceSession:
    try:
        from model_registry_runtime import LOCAL_MODEL_MANAGER, ModelUnloadedError

        if not LOCAL_MODEL_MANAGER.is_enabled(slot_name):
            raise ModelUnloadedError(slot_name)
        active = LOCAL_MODEL_MANAGER.active_path(slot_name)
        if active.is_file() and active.resolve() == fallback_path.resolve():
            sess, _ = LOCAL_MODEL_MANAGER.require_session(slot_name, device=device)
            return sess
    except ImportError:
        pass
    return _get_session(fallback_path, device)


def _get_session(path: Path, device: str) -> ort.InferenceSession:
    if ort is None:
        raise RuntimeError("onnxruntime is not available in this Python runtime")
    mtime = path.stat().st_mtime_ns
    key = (str(path), device, mtime)
    with _SESSION_LOCK:
        sess = _SESSIONS.get(key)
        if sess is not None:
            return sess
        opts = ort.SessionOptions()
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        providers = ["CUDAExecutionProvider", "CPUExecutionProvider"] if device == "cuda" else ["CPUExecutionProvider"]
        sess = ort.InferenceSession(str(path), sess_options=opts, providers=providers)
        _SESSIONS[key] = sess
        return sess


def get_nsf_params(path: Path) -> Dict[str, Any]:
    mtime = path.stat().st_mtime_ns
    key = (str(path), mtime)
    with _SESSION_LOCK:
        cached = _NSF_CACHE.get(key)
        if cached is None:
            cached = json.loads(path.read_text(encoding="utf-8"))
            _NSF_CACHE[key] = cached
        return cached


_get_nsf_params = get_nsf_params


# ---------------------------------------------------------------------------
# Session-Driven M33 Helpers (Shared across LOCAL_MODEL_MANAGER & Bridges)
# ---------------------------------------------------------------------------

def is_vox2tract_m33_session(sess: Any) -> bool:
    names = {getattr(i, "name", "") for i in sess.get_inputs()}
    return "acoustic_165" in names and "pitch_4" in names


def is_tract2vox_m33_session(sess: Any) -> bool:
    names = {getattr(i, "name", "") for i in sess.get_inputs()}
    return "m33_norm" in names and "exc_log_mag" in names


def is_tract2area_m33_session(sess: Any) -> bool:
    names = {getattr(i, "name", "") for i in sess.get_inputs()}
    return "tract20_norm" in names


def is_ipa2tract_m33_session(sess: Any) -> bool:
    names = {getattr(i, "name", "") for i in sess.get_inputs()}
    return ("cond_108" in names or "cond_104" in names) and "x_base_33" in names and "pin_mask_33" in names


def is_vox2align_m33_session(sess: Any) -> bool:
    names = {getattr(i, "name", "") for i in sess.get_inputs()}
    return "acoustic_165" in names and "pitch_4" in names and "lang_id" in names


def _build_symmetric_chunk_spans(
    n_frames: int,
    chunk_frames: int,
    min_tail_frames: int,
    *,
    energy_1d: Optional[np.ndarray] = None,
    search_back: int = 0,
    search_fwd: int = 0,
) -> List[Tuple[int, int]]:
    """Partition `[0, n_frames)` into spans with short-tail merge and optional low-energy split search."""
    if n_frames <= 0:
        return []
    if n_frames <= chunk_frames + min_tail_frames:
        return [(0, n_frames)]

    spans: List[Tuple[int, int]] = []
    pos = 0
    while pos < n_frames:
        if n_frames - pos <= chunk_frames + min_tail_frames:
            spans.append((pos, n_frames))
            break
        split = pos + chunk_frames
        if energy_1d is not None and (search_back > 0 or search_fwd > 0):
            lo = max(pos + min_tail_frames, split - search_back)
            hi = min(n_frames - min_tail_frames, split + search_fwd)
            if lo <= hi:
                best_idx = split
                best_e = float("inf")
                for t in range(lo, hi + 1):
                    s0 = max(0, t - 2)
                    s1 = min(n_frames, t + 3)
                    avg_e = float(np.mean(energy_1d[s0:s1]))
                    if avg_e < best_e:
                        best_e = avg_e
                        best_idx = t
                split = best_idx
        spans.append((pos, split))
        pos = split
    return spans


def _chunk_blend_weights(k0: int, k1: int, fade: int, is_first: bool, is_last: bool) -> np.ndarray:
    """Raised-cosine partition-of-unity crossfade weights matching `browser-vox2tract.ts` 1:1."""
    length = k1 - k0
    w = np.ones(length, dtype=np.float32)
    if (not is_first) and fade > 0:
        n_l = min(fade, length)
        ramp_l = 0.5 * (1.0 - np.cos(math.pi * (np.arange(n_l, dtype=np.float64) + 0.5) / float(fade)))
        w[:n_l] *= ramp_l.astype(np.float32)
    if (not is_last) and fade > 0:
        n_r = min(fade, length)
        ramp_r = 0.5 * (1.0 + np.cos(math.pi * (np.arange(n_r, dtype=np.float64) + 0.5) / float(fade)))
        w[length - n_r :] *= ramp_r.astype(np.float32)
    return w


def run_vox2tract_m33_session(
    sess: Any,
    wav_16k: np.ndarray,
    *,
    f0_hz: Optional[np.ndarray] = None,
    voiced: Optional[np.ndarray] = None,
    ac_full: Optional[np.ndarray] = None,
    pc_full: Optional[np.ndarray] = None,
    chunk_frames: int = 200,
    alpha_pharynx: float = 1.0,
    alpha_oral: float = 1.0,
    f_break_hz: float = VTLN_DEFAULT_BREAK_HZ,
    mel_mean_ref: Optional[np.ndarray] = None,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Run M33 `Vox2Tract-Lite` session, returning `(m33_norm, m33_phys, f0_hz, voiced, ac_full, pc_full)`."""
    wav = np.asarray(wav_16k, dtype=np.float32).reshape(-1)
    n_frames = len(wav) // HOP_16K
    wav = wav[: n_frames * HOP_16K]
    if f0_hz is None or voiced is None:
        f0_hz, voiced = extract_m33_wide_f0_np(wav)
    if ac_full is None:
        ac_full = extract_m33_acoustic_165_np(
            wav,
            alpha_pharynx=alpha_pharynx,
            alpha_oral=alpha_oral,
            f_break_hz=f_break_hz,
            mel_mean_ref=mel_mean_ref,
        )
    if pc_full is None:
        pc_full = compute_m33_pitch_cues_np(wav, f0_hz, voiced)

    if n_frames <= chunk_frames:
        ctrl_out = sess.run(["m33_norm"], {"acoustic_165": ac_full, "pitch_4": pc_full})[0][0]
    else:
        ctx = 24
        fade = min(16, max(4, chunk_frames // 4))
        min_tail = min(64, max(16, chunk_frames // 2))
        spans = _build_symmetric_chunk_spans(n_frames, chunk_frames, min_tail)
        acc: Optional[np.ndarray] = None
        w_sum = np.zeros(n_frames, dtype=np.float32)
        half_fade = fade // 2
        for s_idx, (s_start, s_end) in enumerate(spans):
            is_first = s_idx == 0
            is_last = s_idx == len(spans) - 1
            k0 = 0 if is_first else max(0, s_start - half_fade)
            k1 = n_frames if is_last else min(n_frames, s_end + half_fade)
            c0 = max(0, k0 - ctx)
            c1 = min(n_frames, k1 + ctx)
            out_c = sess.run(["m33_norm"], {"acoustic_165": ac_full[:, c0:c1, :], "pitch_4": pc_full[:, c0:c1, :]})[0][0]
            sub = out_c[k0 - c0 : k1 - c0]
            if acc is None:
                acc = np.zeros((n_frames,) + sub.shape[1:], dtype=np.float32)
            w = _chunk_blend_weights(k0, k1, fade, is_first, is_last)
            acc[k0:k1] += sub * w[:, None]
            w_sum[k0:k1] += w
        ctrl_out = acc / np.maximum(w_sum[:, None], np.float32(1e-6))

    m33_norm = np.clip(ctrl_out.astype(np.float32), -1.0, 1.0)
    m33_phys = denormalize_m33(m33_norm)
    return m33_norm, m33_phys, f0_hz, voiced, ac_full, pc_full


def _minphase_unit_phase_2d(log_mag_2d: np.ndarray, n_fft: int = N_FFT_24K) -> np.ndarray:
    """Compute causal minimum-phase unit complex factor `exp(j * phi_min)` from `(n_fft//2+1, F_t)` log magnitude."""
    cep = np.fft.irfft(log_mag_2d, n=n_fft, axis=0)
    w = np.zeros(n_fft, dtype=np.float32)
    w[0] = 1.0
    w[1 : n_fft // 2] = 2.0
    w[n_fft // 2] = 1.0
    spec_min = np.fft.rfft(cep * w[:, None], n=n_fft, axis=0)
    phi = spec_min.imag.astype(np.float32)
    return (np.cos(phi) + 1j * np.sin(phi)).astype(np.complex64)


def _smooth_tract_env_2d(log_mag_2d: np.ndarray, lifter: int = 24, n_fft: int = N_FFT_24K) -> np.ndarray:
    """Cepstrally smooth harmonic log-magnitude spectrum to obtain the underlying vocal-tract formant envelope."""
    cep = np.fft.irfft(log_mag_2d, n=n_fft, axis=0)
    cep[lifter : n_fft - lifter + 1, :] = 0.0
    return np.fft.rfft(cep, n=n_fft, axis=0).real.astype(np.float32)


def _warp_log_mag_vtln_2d(env_2d: np.ndarray, alpha_t: np.ndarray) -> np.ndarray:
    """Physically warp spectral envelope frequency axis per frame (`H_new(f) = H_old(f / alpha)`)
    so independent larynx height (`LH`) shifts all formants smoothly up/down while keeping F0 untouched."""
    n_bins, n_frames = env_2d.shape
    out = env_2d.copy()
    k_idx = np.arange(n_bins, dtype=np.float32)
    for t in range(n_frames):
        a = float(alpha_t[t])
        if abs(a - 1.0) < 1e-4:
            continue
        src_k = np.clip(k_idx / a, 0.0, float(n_bins - 1))
        out[:, t] = np.interp(src_k, k_idx, env_2d[:, t])
    return out


def td_minphase_fir_noise_filter_np(
    noise_log_mag: np.ndarray,
    n_wb: np.ndarray,
    *,
    hop: int = HOP_STFT_24K,
    n_fft: int = N_FFT_24K,
    fir_len: int = 384,
    tail: int = 48,
    lm_min: float = -11.5,
    lm_max: float = 2.5,
    exp_max: float = 3.0,
) -> np.ndarray:
    """Exact pure-NumPy 1:1 causal minimum-phase overlap-save FIR filter for V5 noise & wideband vocal-tract synthesis."""
    lm_t = np.clip(np.asarray(noise_log_mag, dtype=np.float32), lm_min, lm_max).T  # (N_fr+1, 513)
    n_f = np.asarray(n_wb, dtype=np.float32).reshape(-1)
    N_fr = lm_t.shape[0] - 1
    L = N_fr * hop
    if N_fr <= 0 or L <= 0:
        return np.zeros(0, dtype=np.float32)

    mp_w = np.zeros(n_fft, dtype=np.float32)
    mp_w[0] = 1.0
    mp_w[1 : n_fft // 2] = 2.0
    mp_w[n_fft // 2] = 1.0
    taper = np.ones(fir_len, dtype=np.float32)
    taper[-tail:] = (0.5 * (1.0 + np.cos(np.linspace(0.0, math.pi, tail, dtype=np.float32)))).astype(np.float32)
    fade = (0.5 * (1.0 - np.cos(np.linspace(0.0, math.pi, hop, dtype=np.float32)))).astype(np.float32)

    ceps = np.fft.irfft(lm_t, n=n_fft, axis=-1).astype(np.float32)
    spec_min = np.fft.rfft(ceps * mp_w[None, :], n=n_fft, axis=-1)
    H_min = np.exp(np.clip(spec_min.real, -12.0, exp_max) + 1j * spec_min.imag)
    h_full = np.fft.irfft(H_min, n=n_fft, axis=-1).astype(np.float32)
    h_fir = h_full[:, :fir_len] * taper[None, :]
    H_spec = np.fft.rfft(h_fir, n=n_fft, axis=-1)

    pad_right = n_fft - hop - fir_len
    if pad_right < 0:
        raise ValueError(f"fir_len ({fir_len}) + hop ({hop}) exceeds n_fft ({n_fft})")
    if len(n_f) < L:
        n_f = np.pad(n_f, (0, L - len(n_f)), mode="constant")
    n_pad = np.pad(n_f[:L], (fir_len, pad_right), mode="constant")
    n_blk = np.lib.stride_tricks.sliding_window_view(n_pad, window_shape=n_fft)[::hop][:N_fr]
    N_spec = np.fft.rfft(n_blk, n=n_fft, axis=-1)

    y_left = np.fft.irfft(N_spec * H_spec[:-1], n=n_fft, axis=-1)[:, fir_len : fir_len + hop]
    y_right = np.fft.irfft(N_spec * H_spec[1:], n=n_fft, axis=-1)[:, fir_len : fir_len + hop]
    y_blk = y_left * (1.0 - fade[None, :]) + y_right * fade[None, :]
    return np.ascontiguousarray(y_blk.reshape(L), dtype=np.float32)


def synthesize_glottis_nsf_v4_24k_np(
    m33_norm: np.ndarray,
    f0_hz: np.ndarray,
    voiced: np.ndarray,
    *,
    nsf_params: Optional[Dict[str, Any]] = None,
    seed: int = 20261203,
    jit_rand_100hz: Optional[np.ndarray] = None,
    shim_rand_table: Optional[np.ndarray] = None,
    w_noise: Optional[np.ndarray] = None,
) -> Tuple[np.ndarray, np.ndarray]:
    """Exact pure-NumPy 1:1 replica of `GlottisNSF24kV4`/`GlottisNSF24kV5` returning `(exc_har, n_wb)` @ 24 kHz."""
    m = np.asarray(m33_norm, dtype=np.float32)
    f0 = np.asarray(f0_hz, dtype=np.float32).reshape(-1)
    v = np.asarray(voiced, dtype=np.float32).reshape(-1)
    T = m.shape[0]
    L = T * HOP_24K
    if T == 0:
        z = np.zeros(0, dtype=np.float32)
        return z, z

    cfg = nsf_params or {}
    w_imp_decay = float(cfg.get("w_imp_decay", 0.085))
    jit_fl = float(cfg.get("jit_fl", 0.018))
    jit_dp = float(cfg.get("jit_dp", 0.036 if cfg.get("v5_td_fir_hnm") else 0.038))
    jit_rescue = float(cfg.get("jit_rescue", 0.048 if cfg.get("v5_td_fir_hnm") else 0.050))
    jit_cap = float(cfg.get("jit_cap", 0.090 if cfg.get("v5_td_fir_hnm") else 0.095))

    pr_01 = np.clip((m[:, M33_INDEX["PR"]] + 1.0) * 0.5, 0.0, 1.0)
    ra_raw = np.clip(m[:, M33_INDEX["RA"]], -1.0, 1.0)
    fl_01 = np.clip((m[:, M33_INDEX["FL"]] + 1.0) * 0.5, 0.0, 1.0)
    dp_01 = np.clip((m[:, M33_INDEX["DP"]] + 1.0) * 0.5, 0.0, 1.0)
    skew_m11 = np.clip(m[:, M33_INDEX["SKEW"]], -1.0, 1.0)
    reg_01 = np.clip((m[:, M33_INDEX["REG"]] + 1.0) * 0.5, 0.0, 1.0)
    asp_01 = np.clip((m[:, M33_INDEX["ASP_G"]] + 1.0) * 0.5, 0.0, 1.0)
    shim_01 = np.clip((m[:, M33_INDEX["SHIM"]] + 1.0) * 0.5, 0.0, 1.0)

    v_in = np.clip(v, 0.0, 1.0)
    creak_rescue = (
        np.clip((dp_01 - 0.10) / 0.16, 0.0, 1.0)
        * np.clip((ra_raw - 0.10) / 0.18, 0.0, 1.0)
        * (pr_01 > 0.08).astype(np.float32)
    )
    v_eff = np.maximum(v_in, creak_rescue)
    ra_drive = np.clip((ra_raw + 0.25) / 1.25, 0.0, 1.0)
    v_gate = np.clip(v_eff * ra_drive * (pr_01 > 0.02).astype(np.float32), 0.0, 1.0)

    f0_filled = _fill_unvoiced_f0_smooth_np(f0, v)
    f0_fry_cap = np.clip(np.float32(58.0) - np.float32(20.0) * dp_01, 32.0, 62.0)
    is_rescued_only = (v_in < 0.5) & (creak_rescue > 0.05) & (f0_filled > 95.0)
    f0_safe = np.where(is_rescued_only, f0_fry_cap, f0_filled).astype(np.float32)

    f0_up = _upsample_linear_align_false(f0_safe, L)
    v_up = _upsample_linear_align_false(v_gate, L)
    pr_up = _upsample_linear_align_false(pr_01, L)
    fl_up = _upsample_linear_align_false(fl_01, L)
    dp_up = _upsample_linear_align_false(dp_01, L)
    skew_up = _upsample_linear_align_false(skew_m11, L)
    reg_up = _upsample_linear_align_false(reg_01, L)
    asp_up = _upsample_linear_align_false(asp_01, L)
    shim_up = _upsample_linear_align_false(shim_01, L)
    rescue_up = _upsample_linear_align_false(creak_rescue, L)

    rng = np.random.default_rng(seed)
    if jit_rand_100hz is None:
        jit_rand_100hz = rng.standard_normal(T * 2).astype(np.float32)
    else:
        jit_rand_100hz = np.asarray(jit_rand_100hz, dtype=np.float32).reshape(-1)
    jit_up = np.clip(_upsample_linear_align_false(jit_rand_100hz, L), -2.0, 2.0)
    jit_depth = np.clip(
        jit_fl * np.clip(fl_up - 0.25, 0.0, 0.75) + jit_dp * dp_up + jit_rescue * rescue_up,
        0.0,
        jit_cap,
    )
    f0_jit = np.clip(f0_up * (1.0 + jit_depth * jit_up), F0_WIDE_MIN, F0_WIDE_MAX).astype(np.float32)

    step_cycles = f0_jit.astype(np.float64) / float(SR_24K)
    cum_cycles = np.cumsum(step_cycles)
    frac_cycles = np.remainder(cum_cycles, 1.0).astype(np.float32)

    n_harm = 64
    taper = np.ones(n_harm, dtype=np.float32)
    k0 = n_harm - 12
    taper[k0:] = (0.5 * (1.0 + np.cos(np.linspace(0.0, math.pi, n_harm - k0, dtype=np.float32)))).astype(np.float32)
    ks = np.arange(1, n_harm + 1, dtype=np.float32)
    w_modal = np.power(ks, -0.85)
    w_modal = (w_modal / w_modal.sum()).astype(np.float32)
    w_imp = np.exp(-np.float32(w_imp_decay) * (ks - 1.0))
    w_imp = (w_imp / w_imp.sum()).astype(np.float32)

    asp_tilt_in_harm = bool(cfg.get("asp_tilt_in_harm", True))
    asp_tilt_term = (np.float32(0.085) * asp_up) if asp_tilt_in_harm else np.float32(0.0)
    tilt_slope = np.clip(0.042 + 0.080 * reg_up + asp_tilt_term - 0.028 * skew_up, 0.015, 0.24)
    creak_amt = np.clip(
        dp_up * np.float32(1.15)
        + (np.clip(np.float32(78.0) - f0_jit, 0.0, 58.0) / np.float32(58.0)) * np.float32(0.85)
        + rescue_up * np.float32(0.70),
        0.0,
        1.0,
    )
    need_imp = bool(np.any(creak_amt > np.float32(1e-4)))
    modal_harm = np.zeros(L, dtype=np.float32)
    imp_harm = np.zeros(L, dtype=np.float32)
    two_pi = np.float32(2.0 * math.pi)
    nyq_hi = np.float32(0.48 * SR_24K)
    nyq_bw = np.float32(0.04 * SR_24K)
    base_phase64 = (2.0 * math.pi) * frac_cycles.astype(np.float64)
    s1 = np.sin(base_phase64)
    c1 = np.cos(base_phase64)
    sk = s1.copy()
    ck = c1.copy()
    for k_idx in range(n_harm):
        k_val = np.float32(k_idx + 1)
        freqs = f0_jit * k_val
        nyq_mask = np.clip((nyq_hi - freqs) / nyq_bw, 0.0, 1.0)
        if not np.any(nyq_mask):
            break
        tp = taper[k_idx]
        if tp != 0.0:
            tilt_w = np.exp(-tilt_slope * np.float32(k_idx)) * tp
            modal_harm += (sk.astype(np.float32) * nyq_mask * tilt_w * w_modal[k_idx]).astype(np.float32)
            if need_imp:
                imp_harm += (ck.astype(np.float32) * nyq_mask * tp * w_imp[k_idx]).astype(np.float32)
        if k_idx + 1 < n_harm:
            sk_next = sk * c1 + ck * s1
            ck_next = ck * c1 - sk * s1
            sk, ck = sk_next, ck_next

    exc_core = (np.float32(1.0) - creak_amt) * modal_harm + creak_amt * (imp_harm * np.float32(1.25))

    p_half = (two_pi * np.remainder(cum_cycles * 0.5, 1.0).astype(np.float32)).astype(np.float32)
    p_third = (two_pi * np.remainder(cum_cycles / 3.0, 1.0).astype(np.float32)).astype(np.float32)
    odd_even_mod = 1.0 - 0.80 * dp_up * (0.5 * (1.0 - np.cos(p_half)))
    hi_f0_gate = np.clip(f0_jit - np.float32(160.0), 0.0, 140.0) / np.float32(140.0)
    tri_mod = 1.0 - 0.40 * dp_up * hi_f0_gate * (0.5 * (1.0 - np.cos(p_third)))
    sub_wave = (0.75 * np.sin(p_half) + 0.25 * np.sin(p_third)) * (0.14 * dp_up)

    cycle_idx = np.remainder(np.floor(cum_cycles).astype(np.int64), 4096)
    if shim_rand_table is None:
        rand_table = (rng.random(4096, dtype=np.float32) * 2.0 - 1.0).astype(np.float32)
    else:
        rand_table = np.asarray(shim_rand_table, dtype=np.float32).reshape(-1)
    shim_mod = np.clip(1.0 + 0.36 * shim_up * rand_table[cycle_idx], 0.35, 1.65)

    exc_har = (exc_core * odd_even_mod * tri_mod * shim_mod + sub_wave) * v_up * (0.3 + 0.7 * pr_up)

    # High-register creaky falsetto pulse train gating (active strictly when REG > 0.35, DP > 0.30, F0 > 180 Hz):
    # At falsetto F0 (~300-400 Hz), 0.5x subharmonic alone still sounds tonal; adding an organic ~44 Hz glottal
    # pulse gate renders unmistakable creaky pulses atop the thin high-register carrier without affecting modal/creaky/falsetto.
    hi_creak_gate = (
        np.clip((reg_up - np.float32(0.35)) / np.float32(0.25), 0.0, 1.0)
        * np.clip((dp_up - np.float32(0.30)) / np.float32(0.40), 0.0, 1.0)
        * np.clip((f0_jit - np.float32(180.0)) / np.float32(80.0), 0.0, 1.0)
    )
    if bool(np.any(hi_creak_gate > np.float32(1e-3))):
        t_sec = np.arange(L, dtype=np.float64) / float(SR_24K)
        pulse_hz = 44.0 + 4.5 * np.sin(2.0 * math.pi * 3.7 * t_sec + 0.6) + 2.5 * np.sin(2.0 * math.pi * 7.1 * t_sec + 1.9)
        pulse_frac = np.remainder(np.cumsum(pulse_hz / float(SR_24K)), 1.0).astype(np.float32)
        pulse_env = np.float32(0.20) + np.float32(0.80) * np.power(
            np.float32(0.5) * (np.float32(1.0) + np.cos(two_pi * pulse_frac)),
            np.float32(2.4),
        )
        exc_har = exc_har * (np.float32(1.0) - hi_creak_gate + hi_creak_gate * (pulse_env * np.float32(1.35)))

    exc_har = np.ascontiguousarray(np.clip(exc_har, -1.5, 1.5), dtype=np.float32)
    if w_noise is None:
        n_wb = np.ascontiguousarray(rng.standard_normal(L).astype(np.float32), dtype=np.float32)
    else:
        n_wb = np.ascontiguousarray(np.asarray(w_noise, dtype=np.float32).reshape(-1)[:L], dtype=np.float32)
    return exc_har, n_wb


def _synthesize_wideband_glottis_exc_v5_24k_np(
    m33_norm: np.ndarray,
    f0_hz: np.ndarray,
    voiced: np.ndarray,
    *,
    nsf_params: Optional[Dict[str, Any]] = None,
    seed: int = 20261203,
    jit_rand_100hz: Optional[np.ndarray] = None,
    shim_rand_table: Optional[np.ndarray] = None,
    w_noise: Optional[np.ndarray] = None,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Wideband band-limited GlottisNSF24kV5 supporting F0 up to `F0_SYNTH_MAX` (3200 Hz).

    Returns `(exc_base, exc_hi, n_wb)` sharing one continuous phase trajectory so the 600-690 Hz
    crossover is phase-locked, while frames `<= 600 Hz` keep original jitter/shimmer/DP intact.
    """
    m = np.asarray(m33_norm, dtype=np.float32)
    f0 = np.asarray(f0_hz, dtype=np.float32).reshape(-1)
    v = np.asarray(voiced, dtype=np.float32).reshape(-1)
    T = m.shape[0]
    L = T * HOP_24K
    if T == 0:
        z = np.zeros(0, dtype=np.float32)
        return z, z, z

    cfg = nsf_params or {}
    w_imp_decay = float(cfg.get("w_imp_decay", 0.085))
    jit_fl = float(cfg.get("jit_fl", 0.018))
    jit_dp = float(cfg.get("jit_dp", 0.036 if cfg.get("v5_td_fir_hnm") else 0.038))
    jit_rescue = float(cfg.get("jit_rescue", 0.048 if cfg.get("v5_td_fir_hnm") else 0.050))
    jit_cap = float(cfg.get("jit_cap", 0.090 if cfg.get("v5_td_fir_hnm") else 0.095))

    pr_01 = np.clip((m[:, M33_INDEX["PR"]] + 1.0) * 0.5, 0.0, 1.0)
    ra_raw = np.clip(m[:, M33_INDEX["RA"]], -1.0, 1.0)
    fl_01 = np.clip((m[:, M33_INDEX["FL"]] + 1.0) * 0.5, 0.0, 1.0)
    dp_01 = np.clip((m[:, M33_INDEX["DP"]] + 1.0) * 0.5, 0.0, 1.0)
    skew_m11 = np.clip(m[:, M33_INDEX["SKEW"]], -1.0, 1.0)
    reg_01 = np.clip((m[:, M33_INDEX["REG"]] + 1.0) * 0.5, 0.0, 1.0)
    asp_01 = np.clip((m[:, M33_INDEX["ASP_G"]] + 1.0) * 0.5, 0.0, 1.0)
    shim_01 = np.clip((m[:, M33_INDEX["SHIM"]] + 1.0) * 0.5, 0.0, 1.0)

    v_in = np.clip(v, 0.0, 1.0)
    creak_rescue = (
        np.clip((dp_01 - 0.10) / 0.16, 0.0, 1.0)
        * np.clip((ra_raw - 0.10) / 0.18, 0.0, 1.0)
        * (pr_01 > 0.08).astype(np.float32)
    )
    v_eff = np.maximum(v_in, creak_rescue)
    ra_drive = np.clip((ra_raw + 0.25) / 1.25, 0.0, 1.0)
    v_gate = np.clip(v_eff * ra_drive * (pr_01 > 0.02).astype(np.float32), 0.0, 1.0)

    ca_phys = (m[:, M33_INDEX["CA"]] + np.float32(1.0)) * np.float32(0.5) * np.float32(
        M33_MAX[M33_INDEX["CA"]] - M33_MIN[M33_INDEX["CA"]]
    ) + np.float32(M33_MIN[M33_INDEX["CA"]])
    asp_phys = (m[:, M33_INDEX["ASP_G"]] + np.float32(1.0)) * np.float32(0.5) * np.float32(
        M33_MAX[M33_INDEX["ASP_G"]] - M33_MIN[M33_INDEX["ASP_G"]]
    ) + np.float32(M33_MIN[M33_INDEX["ASP_G"]])
    asp_tilt_in_harm = bool(cfg.get("asp_tilt_in_harm", True))
    ca_breath_50 = np.clip((ca_phys - np.float32(0.045)) / np.float32(0.025), 0.0, 1.0)
    if asp_tilt_in_harm:
        explicit_breath_50 = np.clip((asp_phys - np.float32(0.42)) / np.float32(0.18), 0.0, 1.0) * ca_breath_50
    else:
        explicit_breath_50 = ca_breath_50

    f0_filled = _fill_unvoiced_f0_smooth_np(f0, v, f0_max=F0_SYNTH_MAX)
    hi_ra_w = np.clip((f0_filled - np.float32(HIGH_F0_XOVER_LO)) / np.float32(HIGH_F0_XOVER_HI - HIGH_F0_XOVER_LO), 0.0, 1.0)
    hi_ra_w = (0.5 * (1.0 - np.cos(math.pi * hi_ra_w))) * (np.float32(1.0) - explicit_breath_50)
    ra_drive_hi = (np.float32(1.0) - hi_ra_w) * ra_drive + hi_ra_w * np.maximum(ra_drive, np.float32(0.85))
    v_gate_hi = np.clip(v_eff * ra_drive_hi * (pr_01 > 0.02).astype(np.float32), 0.0, 1.0)

    f0_fry_cap = np.clip(np.float32(58.0) - np.float32(20.0) * dp_01, 32.0, 62.0)
    is_rescued_only = (v_in < 0.5) & (creak_rescue > 0.05) & (f0_filled > 95.0)
    f0_safe = np.where(is_rescued_only, f0_fry_cap, f0_filled).astype(np.float32)

    f0_up = _upsample_linear_align_false(f0_safe, L)
    v_up = _upsample_linear_align_false(v_gate, L)
    v_up_hi = _upsample_linear_align_false(v_gate_hi, L)
    pr_up = _upsample_linear_align_false(pr_01, L)
    fl_up = _upsample_linear_align_false(fl_01, L)
    dp_up = _upsample_linear_align_false(dp_01, L)
    skew_up = _upsample_linear_align_false(skew_m11, L)
    reg_up = _upsample_linear_align_false(reg_01, L)
    asp_up = _upsample_linear_align_false(asp_01, L)
    shim_up = _upsample_linear_align_false(shim_01, L)
    rescue_up = _upsample_linear_align_false(creak_rescue, L)

    # Onset & rapid-articulation clarity window for >4.8 kHz excitation roll-off:
    # Delays air_roll by ~25-35 ms after 0->1 voicing onset and opens during fast oral releases,
    # while staying 1.0 (bit-identical) throughout steady sustained high-F0 vowels.
    air_steady_50 = np.ones(T, dtype=np.float32)
    age_v50 = 999 if (T > 0 and float(v_in[0]) >= 0.35) else 0
    for t_i in range(T):
        if float(v_in[t_i]) < 0.35:
            age_v50 = 0
            onset_s = 0.0
        else:
            onset_s = 0.0 if age_v50 == 0 else (0.5 if age_v50 == 1 else 1.0)
            if age_v50 < 999:
                age_v50 += 1
        d_prev = float(np.sqrt(np.mean((m[t_i, :19] - m[t_i - 1, :19]) ** 2))) if t_i > 0 else 0.0
        d_next = float(np.sqrt(np.mean((m[t_i + 1, :19] - m[t_i, :19]) ** 2))) if (t_i + 1) < T else 0.0
        t_vel = max(d_prev, d_next)
        tract_s = 1.0 - min(1.0, max(0.0, (t_vel - 0.06) / 0.12))
        air_steady_50[t_i] = np.float32(onset_s * tract_s)
    air_steady_up = _upsample_linear_align_false(air_steady_50, L)

    rng = np.random.default_rng(seed)
    if jit_rand_100hz is None:
        jit_rand_100hz = rng.standard_normal(T * 2).astype(np.float32)
    else:
        jit_rand_100hz = np.asarray(jit_rand_100hz, dtype=np.float32).reshape(-1)
    jit_up = np.clip(_upsample_linear_align_false(jit_rand_100hz, L), -2.0, 2.0)
    hi_clean_01 = np.clip((f0_up - np.float32(HIGH_F0_XOVER_LO)) / np.float32(360.0), 0.0, 1.0)
    hi_clean_01 = (0.5 * (1.0 - np.cos(math.pi * hi_clean_01))).astype(np.float32)
    hi_jit_damp = np.float32(1.0) - np.float32(0.92) * hi_clean_01
    jit_depth = np.clip(
        (jit_fl * np.clip(fl_up - 0.25, 0.0, 0.75) + jit_dp * dp_up + jit_rescue * rescue_up) * hi_jit_damp,
        0.0,
        jit_cap,
    )
    f0_jit = np.clip(f0_up * (1.0 + jit_depth * jit_up), F0_WIDE_MIN, F0_SYNTH_MAX).astype(np.float32)

    step_cycles = f0_jit.astype(np.float64) / float(SR_24K)
    cum_cycles = np.cumsum(step_cycles)
    frac_cycles = np.remainder(cum_cycles, 1.0).astype(np.float32)

    n_harm = 64
    taper = np.ones(n_harm, dtype=np.float32)
    k0 = n_harm - 12
    taper[k0:] = (0.5 * (1.0 + np.cos(np.linspace(0.0, math.pi, n_harm - k0, dtype=np.float32)))).astype(np.float32)
    ks = np.arange(1, n_harm + 1, dtype=np.float32)
    w_modal = np.power(ks, -0.85)
    w_modal = (w_modal / w_modal.sum()).astype(np.float32)
    w_imp = np.exp(-np.float32(w_imp_decay) * (ks - 1.0))
    w_imp = (w_imp / w_imp.sum()).astype(np.float32)

    asp_tilt_term = (np.float32(0.085) * asp_up) if asp_tilt_in_harm else np.float32(0.0)
    tilt_base = np.clip(0.042 + 0.080 * reg_up + asp_tilt_term - 0.028 * skew_up, 0.015, 0.24)
    hi_reg_01 = np.clip((f0_jit - np.float32(780.0)) / np.float32(1400.0), 0.0, 1.0)
    tilt_hi = tilt_base + np.float32(0.15) * hi_reg_01

    creak_amt = np.clip(
        dp_up * np.float32(1.15)
        + (np.clip(np.float32(78.0) - f0_jit, 0.0, 58.0) / np.float32(58.0)) * np.float32(0.85)
        + rescue_up * np.float32(0.70),
        0.0,
        1.0,
    )
    need_imp = bool(np.any(creak_amt > np.float32(1e-4)))

    modal_base = np.zeros(L, dtype=np.float32)
    modal_hi = np.zeros(L, dtype=np.float32)
    imp_harm = np.zeros(L, dtype=np.float32)
    two_pi = np.float32(2.0 * math.pi)
    nyq_hi = np.float32(0.475 * SR_24K)
    nyq_bw = np.float32(0.045 * SR_24K)
    base_phase64 = (2.0 * math.pi) * frac_cycles.astype(np.float64)
    s1 = np.sin(base_phase64)
    c1 = np.cos(base_phase64)
    sk = s1.copy()
    ck = c1.copy()
    for k_idx in range(n_harm):
        k_val = np.float32(k_idx + 1)
        freqs = f0_jit * k_val
        nyq_mask = np.clip((nyq_hi - freqs) / nyq_bw, 0.0, 1.0)
        if not np.any(nyq_mask):
            break
        tp = taper[k_idx]
        if tp != 0.0:
            sk32 = sk.astype(np.float32) * nyq_mask * np.float32(w_modal[k_idx] * tp)
            modal_base += sk32 * np.exp(-tilt_base * np.float32(k_idx))
            air_roll = np.exp(
                -np.float32(0.55)
                * (hi_clean_01 * air_steady_up)
                * np.clip((freqs - np.float32(4800.0)) / np.float32(3600.0), 0.0, 2.2)
            )
            modal_hi += sk32 * np.exp(-tilt_hi * np.float32(k_idx)) * air_roll
            if need_imp:
                imp_harm += (ck.astype(np.float32) * nyq_mask * np.float32(w_imp[k_idx] * tp))
        if k_idx + 1 < n_harm:
            sk, ck = sk * c1 + ck * s1, ck * c1 - sk * s1

    exc_core_base = (np.float32(1.0) - creak_amt) * modal_base + creak_amt * (imp_harm * np.float32(1.25))
    exc_core_hi = (np.float32(1.0) - creak_amt) * modal_hi + creak_amt * (imp_harm * np.float32(1.25))

    p_half = (two_pi * np.remainder(cum_cycles * 0.5, 1.0).astype(np.float32)).astype(np.float32)
    p_third = (two_pi * np.remainder(cum_cycles / 3.0, 1.0).astype(np.float32)).astype(np.float32)
    odd_even_mod = 1.0 - 0.80 * dp_up * (0.5 * (1.0 - np.cos(p_half)))
    hi_f0_gate = np.clip(f0_jit - np.float32(160.0), 0.0, 140.0) / np.float32(140.0)
    tri_mod = 1.0 - 0.40 * dp_up * hi_f0_gate * (0.5 * (1.0 - np.cos(p_third)))
    sub_wave = (0.75 * np.sin(p_half) + 0.25 * np.sin(p_third)) * (0.14 * dp_up)

    cycle_idx = np.remainder(np.floor(cum_cycles).astype(np.int64), 4096)
    if shim_rand_table is None:
        rand_table = (rng.random(4096, dtype=np.float32) * 2.0 - 1.0).astype(np.float32)
    else:
        rand_table = np.asarray(shim_rand_table, dtype=np.float32).reshape(-1)
    shim_mod_base = np.clip(1.0 + 0.36 * shim_up * rand_table[cycle_idx], 0.35, 1.65)
    creak_keep = np.clip((dp_up - np.float32(0.20)) / np.float32(0.25), 0.0, 1.0)
    hi_purity_gate = np.float32(1.0) - hi_clean_01 * (np.float32(1.0) - creak_keep)
    hi_shim_scale = np.float32(0.08) + np.float32(0.92) * hi_purity_gate
    shim_mod_hi = np.clip(1.0 + 0.36 * (shim_up * hi_shim_scale) * rand_table[cycle_idx], 0.35, 1.65)
    dp_hi = dp_up * hi_purity_gate
    odd_even_hi = 1.0 - 0.80 * dp_hi * (0.5 * (1.0 - np.cos(p_half)))
    tri_mod_hi = 1.0 - 0.40 * dp_hi * hi_f0_gate * (0.5 * (1.0 - np.cos(p_third)))
    sub_wave_hi = (0.75 * np.sin(p_half) + 0.25 * np.sin(p_third)) * (0.14 * dp_hi)

    gain_env_base = v_up * (0.3 + 0.7 * pr_up)
    gain_env_hi = v_up_hi * (0.3 + 0.7 * pr_up)
    exc_base = (exc_core_base * odd_even_mod * tri_mod * shim_mod_base + sub_wave) * gain_env_base
    exc_hi = (exc_core_hi * odd_even_hi * tri_mod_hi * shim_mod_hi + sub_wave_hi) * gain_env_hi

    hi_creak_gate = (
        np.clip((reg_up - np.float32(0.35)) / np.float32(0.25), 0.0, 1.0)
        * np.clip((dp_up - np.float32(0.30)) / np.float32(0.40), 0.0, 1.0)
        * np.clip((f0_jit - np.float32(180.0)) / np.float32(80.0), 0.0, 1.0)
    )
    if bool(np.any(hi_creak_gate > np.float32(1e-3))):
        t_sec = np.arange(L, dtype=np.float64) / float(SR_24K)
        pulse_hz = 44.0 + 4.5 * np.sin(2.0 * math.pi * 3.7 * t_sec + 0.6) + 2.5 * np.sin(2.0 * math.pi * 7.1 * t_sec + 1.9)
        pulse_frac = np.remainder(np.cumsum(pulse_hz / float(SR_24K)), 1.0).astype(np.float32)
        pulse_env = np.float32(0.20) + np.float32(0.80) * np.power(
            np.float32(0.5) * (np.float32(1.0) + np.cos(two_pi * pulse_frac)),
            np.float32(2.4),
        )
        pulse_mul = np.float32(1.0) - hi_creak_gate + hi_creak_gate * (pulse_env * np.float32(1.35))
        exc_base = exc_base * pulse_mul
        exc_hi = exc_hi * pulse_mul

    exc_base = np.ascontiguousarray(np.clip(exc_base, -1.5, 1.5), dtype=np.float32)
    exc_hi = np.ascontiguousarray(np.clip(exc_hi, -1.5, 1.5), dtype=np.float32)
    if w_noise is None:
        n_wb = np.ascontiguousarray(rng.standard_normal(L).astype(np.float32), dtype=np.float32)
    else:
        n_wb = np.ascontiguousarray(np.asarray(w_noise, dtype=np.float32).reshape(-1)[:L], dtype=np.float32)
    return exc_base, exc_hi, n_wb


def _extract_deconv_tract_log_h_24k(
    lm_probe: np.ndarray,
    elm_probe: np.ndarray,
    f0_probe_50: np.ndarray,
    *,
    sr: int = SR_24K,
    n_fft: int = N_FFT_24K,
    return_flux: bool = False,
) -> Any:
    """Deconvolve smooth vocal-tract log transfer function H(f, t) = log|Y_probe| - log|E_probe| at harmonic peaks.

    Uses edge-aware bilateral 3-frame temporal smoothing so steady vowel interiors retain smooth
    [0.20, 0.60, 0.20] tracking while sharp voicing onsets and stop closure/release edges are not blurred.
    """
    n_bins, F_t = lm_probe.shape
    freqs = np.fft.rfftfreq(n_fft, 1.0 / float(sr)).astype(np.float32)
    T50 = len(f0_probe_50)
    t_idx = np.clip(np.round(np.linspace(0, T50 - 1, F_t)).astype(np.int64), 0, T50 - 1)
    f0_100 = f0_probe_50[t_idx]
    H_raw = np.empty((n_bins, F_t), dtype=np.float32)
    df = float(freqs[1] - freqs[0])
    for t in range(F_t):
        fp = float(max(80.0, f0_100[t]))
        lm = lm_probe[:, t]
        elm = elm_probe[:, t]
        max_k = int(11200.0 / fp)
        pk_f: List[float] = []
        pk_h: List[float] = []
        hw = max(1, int(round(0.32 * fp / df)))
        for k in range(1, max_k + 1):
            fc = k * fp
            c = int(round(fc / df))
            lo = max(1, c - hw)
            hi = min(n_bins - 1, c + hw + 1)
            i_pk = lo + int(np.argmax(elm[lo:hi]))
            e_val = float(elm[i_pk])
            if e_val < -4.5:
                break
            y_val = float(np.max(lm[max(1, i_pk - 1) : min(n_bins - 1, i_pk + 2)]))
            pk_f.append(float(freqs[i_pk]))
            pk_h.append(y_val - e_val)
        if len(pk_f) < 3:
            H_raw[:, t] = -6.0
            continue
        kf = np.array([0.0, *pk_f, 12000.0], dtype=np.float32)
        kv = np.array([pk_h[0] - 0.8, *pk_h, pk_h[-1] - 1.5], dtype=np.float32)
        H_raw[:, t] = np.interp(freqs, kf, kv).astype(np.float32)

    cep = np.fft.irfft(H_raw, n=n_fft, axis=0)
    lifter = 32
    ramp = 8
    w = np.zeros(n_fft, dtype=np.float32)
    w[:lifter] = 1.0
    taper = (0.5 * (1.0 + np.cos(np.linspace(0.0, math.pi, ramp, dtype=np.float32)))).astype(np.float32)
    w[lifter : lifter + ramp] = taper
    w[n_fft - lifter - ramp + 1 : n_fft - lifter + 1] = taper[::-1]
    w[n_fft - lifter + 1 :] = 1.0
    H_sm = np.fft.rfft(cep * w[:, None], n=n_fft, axis=0).real.astype(np.float32)

    h_flux = np.zeros(F_t, dtype=np.float32)
    if F_t >= 2:
        b_lo = max(1, int(math.ceil(300.0 / df)))
        b_hi = min(n_bins - 1, int(math.floor(6000.0 / df)))
        diff_band = H_sm[b_lo : b_hi + 1, 1:] - H_sm[b_lo : b_hi + 1, :-1]
        d_adj = np.sqrt(np.mean(diff_band * diff_band, axis=0)).astype(np.float32)
        h_flux[1:] = np.maximum(h_flux[1:], d_adj)
        h_flux[:-1] = np.maximum(h_flux[:-1], d_adj)
        if F_t >= 3:
            inv_sig2 = np.float32(1.0 / (HIGH_F0_LOGH_EDGE_SIGMA * HIGH_F0_LOGH_EDGE_SIGMA))
            edge_sim = np.exp(-(d_adj * d_adj) * inv_sig2).astype(np.float32)
            w_l = np.zeros(F_t, dtype=np.float32)
            w_r = np.zeros(F_t, dtype=np.float32)
            w_l[1:] = np.float32(0.20) * edge_sim
            w_r[:-1] = np.float32(0.20) * edge_sim
            w_c = np.float32(1.0) - w_l - w_r
            H_pad = np.pad(H_sm, ((0, 0), (1, 1)), mode="edge")
            H_sm = (
                w_l[None, :] * H_pad[:, :-2]
                + w_c[None, :] * H_pad[:, 1:-1]
                + w_r[None, :] * H_pad[:, 2:]
            ).astype(np.float32)
    if return_flux:
        return H_sm, h_flux
    return H_sm


def _compute_high_f0_consonant_gates_100hz(
    h_flux_100: np.ndarray,
    nlm_p_out: np.ndarray,
    v_100: np.ndarray,
    *,
    sr: int = SR_24K,
    n_fft: int = N_FFT_24K,
) -> Tuple[np.ndarray, np.ndarray]:
    """Compute 100 Hz `(cons_prot_100, steady_w_100)` gates for wideband >600 Hz consonant clarity.

    - `cons_prot_100` in [0, 1]: high during 0->1 voicing onsets (~35 ms), rapid vocal-tract transitions
      (voiced stop closures/releases, affricates), and broadband 2.5-9 kHz oral turbulence (voiced
      sibilants/fricatives), and strictly 0.0 on steady vowel interiors.
    - `steady_w_100` in [0, 1]: delays soprano F1 boost and >4.8 kHz whistle roll-off across the first
      ~30 ms of voicing onset and avoids active oral constriction/transient frames.
    """
    n_bins, F_t = nlm_p_out.shape
    if F_t == 0:
        z = np.zeros(0, dtype=np.float32)
        return z, z

    onset_prot = np.zeros(F_t, dtype=np.float32)
    onset_steady = np.ones(F_t, dtype=np.float32)
    age = 999 if float(v_100[0]) >= 0.35 else 0
    for f in range(F_t):
        if float(v_100[f]) < 0.35:
            age = 0
            onset_prot[f] = 1.0
            onset_steady[f] = 0.0
        else:
            u_p = min(1.0, max(0.0, (float(age) - 1.0) / 3.5))
            onset_prot[f] = np.float32(0.5 * (1.0 + math.cos(math.pi * u_p)))
            u_s = min(1.0, max(0.0, (float(age) - 1.0) / 3.0))
            onset_steady[f] = np.float32(0.5 * (1.0 - math.cos(math.pi * u_s)))
            if age < 999:
                age += 1

    # ±10 ms weighted dilation of deconvolved-tract spectral flux captures voiced stop closures & bursts
    # while dying to strictly 0 inside steady vowels (where h_flux is ~0.08..0.18 < 0.35).
    flux_loc = h_flux_100.astype(np.float32, copy=True)
    if F_t >= 2:
        flux_loc[1:] = np.maximum(flux_loc[1:], np.float32(0.75) * h_flux_100[:-1])
        flux_loc[:-1] = np.maximum(flux_loc[:-1], np.float32(0.75) * h_flux_100[1:])
    flux_prot = np.clip(
        (flux_loc - np.float32(HIGH_F0_CONSONANT_FLUX_LO)) / np.float32(HIGH_F0_CONSONANT_FLUX_SPAN),
        0.0,
        1.0,
    ).astype(np.float32)

    # Broadband 2.5-9 kHz oral turbulence log-RMS amplitude on the 240 Hz in-distribution probe noise head
    df = float(sr) / float(n_fft)
    b_lo = max(1, int(math.ceil(2500.0 / df)))
    b_hi = min(n_bins - 1, int(math.floor(9000.0 / df)))
    hf_slice = nlm_p_out[b_lo : b_hi + 1, :].astype(np.float64)
    hf_max = np.max(hf_slice, axis=0)
    hf_log_rms = (hf_max + 0.5 * np.log(np.mean(np.exp(2.0 * (hf_slice - hf_max[None, :])), axis=0) + 1e-12)).astype(np.float32)
    turb_prot = np.clip(
        (hf_log_rms - np.float32(HIGH_F0_CONSONANT_TURB_LO)) / np.float32(HIGH_F0_CONSONANT_TURB_SPAN),
        0.0,
        1.0,
    ).astype(np.float32)

    oral_event = np.maximum(flux_prot, turb_prot)
    cons_prot = np.maximum(onset_prot, oral_event).astype(np.float32)
    steady_w = (onset_steady * (np.float32(1.0) - oral_event)).astype(np.float32)
    return cons_prot, steady_w


def _apply_soprano_formant_tuning_24k(
    log_H: np.ndarray,
    f0_50: np.ndarray,
    voiced_50: np.ndarray,
    *,
    sr: int = SR_24K,
    n_fft: int = N_FFT_24K,
    steady_w_100: Optional[np.ndarray] = None,
) -> np.ndarray:
    """Physiological soprano F1 tracking & upper-partial smoothing above 560 Hz on deconvolved tract H(f, t)."""
    n_bins, F_t = log_H.shape
    freqs = np.fft.rfftfreq(n_fft, 1.0 / float(sr)).astype(np.float32)
    T50 = len(f0_50)
    t_idx = np.clip(np.round(np.linspace(0, T50 - 1, F_t)).astype(np.int64), 0, T50 - 1)
    f0_100 = f0_50[t_idx]
    v_100 = voiced_50[t_idx]

    out = log_H.copy()
    band_ref = (freqs >= 280.0) & (freqs <= 3800.0)
    df = sr / float(n_fft)
    for t in range(F_t):
        ft = float(f0_100[t])
        if float(v_100[t]) < 0.25 or ft <= 560.0:
            continue
        sw = float(steady_w_100[t]) if steady_w_100 is not None else 1.0
        tune_w = float(np.clip((ft - 560.0) / 280.0, 0.0, 1.0))
        tune_w = 0.5 * (1.0 - math.cos(math.pi * tune_w)) * sw
        h_col = out[:, t]
        h_ref = float(np.max(h_col[band_ref]))
        f0_bin = int(np.clip(round(ft / df), 1, n_bins - 2))
        h_at_f0 = float(h_col[f0_bin])
        deficit = max(0.0, (h_ref - 0.45) - h_at_f0)
        if deficit > 0.05 and tune_w > 1e-5:
            boost = min(deficit, 2.3) * tune_w
            sigma = max(130.0, 0.24 * ft)
            bump = boost * np.exp(-0.5 * ((freqs - ft) / sigma) ** 2).astype(np.float32)
            out[:, t] = h_col + bump
        sf_w = float(np.clip((ft - 820.0) / 500.0, 0.0, 1.0)) * float(np.clip((2300.0 - ft) / 700.0, 0.35, 1.0))
        if sf_w > 0.0:
            sf_bump = (0.38 * sf_w) * np.exp(-0.5 * ((freqs - 3150.0) / 680.0) ** 2).astype(np.float32)
            out[:, t] = out[:, t] + sf_bump
        whistle_w = float(np.clip((ft - 720.0) / 700.0, 0.0, 1.0)) * sw
        if whistle_w > 1e-5:
            hi_tame = -0.60 * whistle_w * np.clip((freqs - 4800.0) / 4200.0, 0.0, 1.8).astype(np.float32)
            out[:, t] = out[:, t] + hi_tame
    return out


def _apply_low_f0_speaker_envelope_anchor_24k(
    sess: Any,
    nsf_params: Dict[str, Any],
    m: np.ndarray,
    f0: np.ndarray,
    v: np.ndarray,
    spk_vec: np.ndarray,
    lm_v5: np.ndarray,
    *,
    seed: int = 20261203,
) -> np.ndarray:
    """Preserve speaker vocal-tract timbre (F2/F3/F4 > 650 Hz) during ultra-low F0 creak (< 80 Hz).

    Leaves frames >= 80 Hz bit-identical (zero weight) and keeps 0-650 Hz low-end creak punch and
    all fine creaky harmonic/phase structure intact while preventing male-heavy low-F0 training bias
    from pulling female speakers' upper formants downward.
    """
    T = m.shape[0]
    F_t = lm_v5.shape[1]
    lo_mask = (v > np.float32(0.15)) & (f0 > np.float32(1.0)) & (f0 < np.float32(LOW_F0_TIMBRE_HI))
    if not bool(np.any(lo_mask)):
        return lm_v5

    m_p_phys = denormalize_m33(m).copy()
    m_p_phys[lo_mask, M33_INDEX["DP"]] = np.float32(0.0)
    m_p_phys[lo_mask, M33_INDEX["RA"]] = np.maximum(m_p_phys[lo_mask, M33_INDEX["RA"]], np.float32(0.85))
    m_p_norm = normalize_m33(m_p_phys)
    f0_p = np.where(lo_mask, np.float32(LOW_F0_PROBE_HZ), np.minimum(f0, np.float32(HIGH_F0_XOVER_LO))).astype(np.float32)

    ep, _ = synthesize_glottis_nsf_v4_24k_np(m_p_norm, f0_p, v, nsf_params=nsf_params, seed=seed)
    esp = _stft_100hz_center(ep, n_fft=N_FFT_24K, hop=HOP_STFT_24K)
    elmp = np.log(np.maximum(np.sqrt(esp.real * esp.real + esp.imag * esp.imag + np.float32(1e-7)), np.float32(1e-5))).astype(np.float32)
    (lmp,) = sess.run(
        ["log_mag"],
        {
            "m33_norm": np.ascontiguousarray(m_p_norm[None, :, :], dtype=np.float32),
            "f0_hz": np.ascontiguousarray(f0_p[None, :], dtype=np.float32),
            "voiced": np.ascontiguousarray(v[None, :], dtype=np.float32),
            "spk_emb": np.ascontiguousarray(spk_vec[None, :], dtype=np.float32),
            "exc_log_mag": np.ascontiguousarray(elmp[None, :, :], dtype=np.float32),
        },
    )
    env_cur = _smooth_tract_env_2d(lm_v5, lifter=22, n_fft=N_FFT_24K)
    env_ref = _smooth_tract_env_2d(lmp[0].astype(np.float32, copy=False), lifter=22, n_fft=N_FFT_24K)

    freqs = np.fft.rfftfreq(N_FFT_24K, 1.0 / float(SR_24K)).astype(np.float32)
    mid_m = (freqs >= np.float32(700.0)) & (freqs <= np.float32(4500.0))
    delta = env_ref - env_cur
    delta = delta - np.mean(delta[mid_m, :], axis=0, keepdims=True)
    delta = np.clip(delta, np.float32(-1.6), np.float32(1.6))

    f_w = np.clip((freqs - np.float32(650.0)) / np.float32(550.0), 0.0, 1.0)[:, None].astype(np.float32)
    f0_100 = _upsample_linear_align_false(np.where(f0 > 1.0, f0, np.float32(LOW_F0_TIMBRE_HI)), F_t)
    v_100 = _upsample_linear_align_false(np.clip(v, 0.0, 1.0), F_t)
    lo_u = np.clip((np.float32(LOW_F0_TIMBRE_HI) - f0_100) / np.float32(25.0), 0.0, 1.0)
    lo_w = (np.float32(0.5) * (np.float32(1.0) - np.cos(np.float32(math.pi) * lo_u)) * v_100 * np.float32(0.78))[None, :].astype(np.float32)
    return (lm_v5 + lo_w * f_w * delta).astype(np.float32)


def _apply_mid_high_f0_harmonic_valley_guard_24k(
    lm_v5: np.ndarray,
    exc_log_mag: np.ndarray,
    m: np.ndarray,
    f0: np.ndarray,
    v: np.ndarray,
    nsf_params: Optional[Dict[str, Any]] = None,
) -> np.ndarray:
    """Suppress V5 inter-harmonic valley leakage in mid-high F0 (> 360 Hz) clean modal singing.

    At F0 > 360 Hz (especially 440-600 Hz where harmonic spacing spans 19-26 STFT bins), the
    V5 Conformer log_mag can fill wide inter-harmonic valleys with broadband residual energy,
    producing audible hoarseness even with a clean modal glottis. Using the excitation spectrum's
    own local peak-to-valley drop (which is strictly ~0 on every harmonic peak and its mainlobe,
    even under vibrato/glissando), gently attenuate ONLY deep inter-harmonic valleys above 550 Hz.

    Leaves <= 360 Hz speech, voiceless consonants, breathy/whisper (ASP_G > 0.32), and creak
    (DP > 0.25) strictly bit-identical with zero extra ONNX inference.
    """
    cfg = nsf_params or {}
    valley_guard_scale = float(np.clip(float(cfg.get("valley_guard_scale", 1.0)), 0.0, 2.0))
    if valley_guard_scale <= 1e-4:
        return lm_v5
    asp_tilt_in_harm = bool(cfg.get("asp_tilt_in_harm", True))

    n_bins, F_t = lm_v5.shape
    if F_t == 0 or not bool(np.any((v > np.float32(0.35)) & (f0 > np.float32(MID_HIGH_VALLEY_GUARD_LO)))):
        return lm_v5

    f0_100 = _upsample_linear_align_false(np.where(f0 > 1.0, f0, np.float32(0.0)), F_t)
    v_100 = _upsample_linear_align_false(np.clip(v, 0.0, 1.0), F_t)
    asp_50 = np.float32(0.5) * (np.clip(m[:, M33_INDEX["ASP_G"]], -1.0, 1.0) + np.float32(1.0))
    dp_50 = np.float32(0.5) * (np.clip(m[:, M33_INDEX["DP"]], -1.0, 1.0) + np.float32(1.0))
    asp_100 = _upsample_linear_align_false(asp_50, F_t)
    dp_100 = _upsample_linear_align_false(dp_50, F_t)

    u_f0 = np.clip(
        (f0_100 - np.float32(MID_HIGH_VALLEY_GUARD_LO))
        / np.float32(MID_HIGH_VALLEY_GUARD_HI - MID_HIGH_VALLEY_GUARD_LO),
        0.0,
        1.0,
    )
    w_f0 = np.float32(0.5) * (np.float32(1.0) - np.cos(np.float32(math.pi) * u_f0))
    w_v = np.clip((v_100 - np.float32(0.35)) / np.float32(0.35), 0.0, 1.0)
    dp_clean = np.clip((np.float32(0.25) - dp_100) / np.float32(0.15), 0.0, 1.0)
    if asp_tilt_in_harm:
        w_clean = np.clip((np.float32(0.32) - asp_100) / np.float32(0.16), 0.0, 1.0) * dp_clean
    else:
        w_clean = dp_clean
    w_frame = (w_f0 * w_v * w_clean).astype(np.float32)
    if not bool(np.any(w_frame > np.float32(1e-4))):
        return lm_v5

    rad = int(MID_HIGH_VALLEY_GUARD_RAD)
    padded = np.pad(exc_log_mag, ((rad, rad), (0, 0)), mode="edge")
    local_peak = padded[rad : rad + n_bins].copy()
    for d in range(1, rad + 1):
        np.maximum(local_peak, padded[rad - d : rad - d + n_bins], out=local_peak)
        np.maximum(local_peak, padded[rad + d : rad + d + n_bins], out=local_peak)

    exc_drop = np.maximum(np.float32(0.0), local_peak - exc_log_mag)
    valley_w = np.clip((exc_drop - np.float32(1.8)) / np.float32(2.2), 0.0, 1.0)
    freqs = np.fft.rfftfreq(N_FFT_24K, 1.0 / float(SR_24K)).astype(np.float32)
    f_w = np.clip((freqs - np.float32(550.0)) / np.float32(450.0), 0.0, 1.0)[:, None]
    atten = (np.float32(MID_HIGH_VALLEY_GUARD_MAX_ATTEN * valley_guard_scale) * valley_w * f_w * w_frame[None, :]).astype(np.float32)
    return (lm_v5 - atten).astype(np.float32)


def _apply_v5_noise_spike_guard_24k(
    nlm_v5: np.ndarray,
    m: np.ndarray,
    v: np.ndarray,
) -> np.ndarray:
    """Suppress pathological 1-bin narrowband whistles and single-frame voicing-onset noise spikes in V5 TD-FIR.

    At female F0 (~150-340 Hz), Tract2Vox-Lite V5 can emit an isolated +30..+55 dB single-bin / single-frame
    spike ~20 ms after a 0->1 voicing transition (e.g. [pa], [ta], [aka], [o], [dz], [dʐ], [ɡɣ]) or a
    Q>50 single-bin metallic whistle on high-pressure palatal/velar consonants.
    - Pass 1: 7-bin (rad=3) local spectral median clamp (+0.70 neper / ~6.1 dB on clean modal voiced frames;
      +1.15 neper / ~10.0 dB on all other frames, leaving broadband fricatives & aspirations untouched).
    - Pass 2: isolated single-frame temporal jump clamp (+0.70 neper above both neighbors t-1 and t+1)
      strictly on clean modal voiced frames (`voiced > 0.5 & ASP_G < 0.25 & CA < 0.055`), leaving
      voiceless consonants and explicit VoQS breathy/whisper frames bit-identical.
    """
    n_bins, F_t = nlm_v5.shape
    T = m.shape[0]
    if n_bins == 0 or F_t == 0 or T == 0:
        return nlm_v5

    # Exact integer floor mapping identical across Python and JS/TS browser DSP
    t_idx = np.minimum(T - 1, (np.arange(F_t, dtype=np.int64) * T) // F_t)
    asp_g_50 = np.float32(0.5) * (np.clip(m[:, M33_INDEX["ASP_G"]], -1.0, 1.0) + np.float32(1.0))
    ca_50 = np.float32(0.25) * np.clip(m[:, M33_INDEX["CA"]], -1.0, 1.0)
    modal_50 = (v > np.float32(0.5)) & (asp_g_50 < np.float32(0.25)) & (ca_50 < np.float32(0.055))
    is_modal_voiced = modal_50[t_idx]

    rad = int(V5_NOISE_SPIKE_RAD)
    padded = np.pad(nlm_v5, ((rad, rad), (0, 0)), mode="edge")
    win = np.lib.stride_tricks.sliding_window_view(padded, 2 * rad + 1, axis=0)
    med7 = np.median(win, axis=-1).astype(np.float32)
    freq_cap = np.where(
        is_modal_voiced[None, :],
        np.float32(V5_NOISE_VOICED_FREQ_CAP),
        np.float32(V5_NOISE_ALL_FREQ_CAP),
    )
    nlm1 = np.minimum(nlm_v5, med7 + freq_cap).astype(np.float32)

    if F_t >= 3 and bool(np.any(is_modal_voiced[1:-1])):
        nbr_max = np.maximum(nlm1[:, :-2], nlm1[:, 2:])
        mid_clamped = np.minimum(nlm1[:, 1:-1], nbr_max + np.float32(V5_NOISE_VOICED_TIME_CAP))
        nlm2 = nlm1.copy()
        nlm2[:, 1:-1] = np.where(is_modal_voiced[None, 1:-1], mid_clamped, nlm1[:, 1:-1])
    else:
        nlm2 = nlm1

    # Pass 3: smooth physical soft-knee saturation above -0.15 neper (-1.3 dB) -> asymptote +0.20 neper (+1.74 dB).
    # Leaves 100% of healthy fricatives/aspirations/breathy/whisper speech (all <= -0.5 dB) virtually untouched while
    # cleanly capping multi-bin female Conformer narrowband whistles (e.g. [cʰi] +21.4 dB @ 2.7 kHz).
    knee = np.float32(V5_NOISE_SOFT_KNEE)
    span = np.float32(V5_NOISE_SOFT_CAP - V5_NOISE_SOFT_KNEE)
    over = nlm2 > knee
    if bool(np.any(over)):
        nlm3 = nlm2.copy()
        nlm3[over] = knee + span * np.tanh((nlm2[over] - knee) / span)
        return nlm3

    if np.array_equal(nlm2, nlm_v5):
        return nlm_v5
    return nlm2


def synthesize_tract2vox_m33_24k_session(
    sess: Any,
    nsf_params: Dict[str, Any],
    m33_norm: np.ndarray,
    f0_hz: np.ndarray,
    voiced: np.ndarray,
    spk_emb: np.ndarray,
    *,
    seed: int = 20261203,
    jit_rand_100hz: Optional[np.ndarray] = None,
    shim_rand_table: Optional[np.ndarray] = None,
    w_noise: Optional[np.ndarray] = None,
    apply_silence_gate: bool = True,
) -> np.ndarray:
    """Run M33 24 kHz Vocoder ONNX session (V5 Conformer-Hybrid+TD-FIR, V4, or V3/V2 Vocos)."""
    m = np.asarray(m33_norm, dtype=np.float32)
    if m.ndim == 3:
        m = m[0]
    T = m.shape[0]
    L = T * HOP_24K
    if T == 0:
        return np.zeros(0, dtype=np.float32)
    f0 = np.asarray(f0_hz, dtype=np.float32).reshape(T)
    v = np.asarray(voiced, dtype=np.float32).reshape(T)

    spk = np.asarray(spk_emb, dtype=np.float32)
    if spk.ndim == 3:
        spk_vec = spk[0].mean(axis=0)
    elif spk.ndim == 2:
        spk_vec = spk.mean(axis=0)
    else:
        spk_vec = spk.reshape(512)
    spk_norm = float(np.linalg.norm(spk_vec))
    if spk_norm > 1e-6:
        spk_vec = spk_vec / spk_norm

    fir_len = int(nsf_params.get("fir_len", 384))
    fir_tail = int(nsf_params.get("fir_tail", 48))

    if bool(nsf_params.get("v5_td_fir_hnm", False)):
        # Route A (V5): Conformer-Hybrid-HNM-24k — Complex-Vocos Harmonic + Pure Time-Domain Causal MinPhase-FIR Noise
        # Strictly bit-identical fast path when all voiced frames lie in the normal 80..600 Hz range!
        has_high = bool(np.any((v > np.float32(0.10)) & (f0 > np.float32(HIGH_F0_XOVER_LO))))
        has_low_creak = bool(np.any((v > np.float32(0.15)) & (f0 > np.float32(1.0)) & (f0 < np.float32(LOW_F0_TIMBRE_HI))))

        if not has_high:
            exc_wav, n_wb = synthesize_glottis_nsf_v4_24k_np(
                m, f0, v, nsf_params=nsf_params, seed=seed,
                jit_rand_100hz=jit_rand_100hz, shim_rand_table=shim_rand_table, w_noise=w_noise,
            )
            exc_spec = _stft_100hz_center(exc_wav, n_fft=N_FFT_24K, hop=HOP_STFT_24K)
            exc_mag = np.sqrt(exc_spec.real * exc_spec.real + exc_spec.imag * exc_spec.imag + np.float32(1e-7))
            exc_log_mag = np.log(np.maximum(exc_mag, np.float32(1e-5))).astype(np.float32)
            exc_u_cos = (exc_spec.real / exc_mag).astype(np.float32)
            exc_u_sin = (exc_spec.imag / exc_mag).astype(np.float32)

            feed_v5 = {
                "m33_norm": np.ascontiguousarray(m[None, :, :], dtype=np.float32),
                "f0_hz": np.ascontiguousarray(f0[None, :], dtype=np.float32),
                "voiced": np.ascontiguousarray(v[None, :], dtype=np.float32),
                "spk_emb": np.ascontiguousarray(spk_vec[None, :], dtype=np.float32),
                "exc_log_mag": np.ascontiguousarray(exc_log_mag[None, :, :], dtype=np.float32),
            }
            log_mag, d_u_cos, d_u_sin, f_cos, f_sin, noise_log_mag = sess.run(
                ["log_mag", "delta_cos", "delta_sin", "free_cos", "free_sin", "noise_log_mag"],
                feed_v5,
            )
            lm_v5 = log_mag[0].astype(np.float32, copy=False)
            nlm_v5 = noise_log_mag[0].astype(np.float32, copy=False)

            if has_low_creak:
                lm_v5 = _apply_low_f0_speaker_envelope_anchor_24k(
                    sess, nsf_params, m, f0, v, spk_vec, lm_v5, seed=seed
                )

            # Physical VTLN formant envelope scaling driven by independent larynx height LH (index 19, [-1, +1] cm).
            # Deadzone |LH| <= 0.15 cm keeps modal and all non-larynx presets bit-identical while making raised/lowered
            # larynx shift all formants cleanly up/down without altering F0 or harmonic phase coherence.
            lh_vtln_scale = float(np.clip(float(nsf_params.get("runtime_lh_vtln_scale", 1.0)), 0.0, 2.0))
            lh_50 = m[:, M33_INDEX["LH"]]
            if lh_vtln_scale > 1e-4 and bool(np.any(np.abs(lh_50) > np.float32(0.15))):
                F_t = lm_v5.shape[1]
                t_idx = np.clip(np.round(np.linspace(0, T - 1, F_t)).astype(np.int64), 0, T - 1)
                lh_100 = lh_50[t_idx]
                lh_eff = np.sign(lh_100) * np.clip((np.abs(lh_100) - np.float32(0.15)) / np.float32(0.85), 0.0, 1.0)
                alpha_t = np.exp(np.float32(0.22 * lh_vtln_scale) * lh_eff).astype(np.float32)
                if bool(np.any(np.abs(alpha_t - np.float32(1.0)) > np.float32(1e-4))):
                    env_v5 = _smooth_tract_env_2d(lm_v5, lifter=22, n_fft=N_FFT_24K)
                    fine_v5 = lm_v5 - env_v5
                    lm_v5 = fine_v5 + _warp_log_mag_vtln_2d(env_v5, alpha_t)
                    nlm_v5 = _warp_log_mag_vtln_2d(nlm_v5, alpha_t)

            lm_v5 = _apply_mid_high_f0_harmonic_valley_guard_24k(lm_v5, exc_log_mag, m, f0, v, nsf_params=nsf_params)
            nlm_v5 = _apply_v5_noise_spike_guard_24k(nlm_v5, m, v)

            mag = np.exp(lm_v5)
            rot_cos = exc_u_cos * d_u_cos[0] - exc_u_sin * d_u_sin[0]
            rot_sin = exc_u_sin * d_u_cos[0] + exc_u_cos * d_u_sin[0]
            out_cos = rot_cos + f_cos[0]
            out_sin = rot_sin + f_sin[0]
            out_norm = np.sqrt(out_cos * out_cos + out_sin * out_sin + np.float32(1e-7))
            spec_har = (mag * (out_cos / out_norm) + 1j * mag * (out_sin / out_norm)).astype(np.complex64)
            wav_har = _istft_100hz_center(spec_har, length=L, n_fft=N_FFT_24K, hop=HOP_STFT_24K)
            wav_noi = td_minphase_fir_noise_filter_np(
                nlm_v5, n_wb, hop=HOP_STFT_24K, n_fft=N_FFT_24K, fir_len=fir_len, tail=fir_tail
            )
            wav_24k = wav_har + wav_noi
        else:
            # High-F0 extension (> 600 Hz): Neural Vocal-Tract Envelope + Wideband Band-Limited Glottis-NSF
            # + Causal MinPhase Time-Domain FIR with seamless 600-690 Hz zero-mismatch crossover (<= 600 Hz untouched).
            exc_base, exc_hi, n_wb = _synthesize_wideband_glottis_exc_v5_24k_np(
                m, f0, v, nsf_params=nsf_params, seed=seed,
                jit_rand_100hz=jit_rand_100hz, shim_rand_table=shim_rand_table, w_noise=w_noise,
            )
            exc_spec = _stft_100hz_center(exc_base, n_fft=N_FFT_24K, hop=HOP_STFT_24K)
            exc_mag = np.sqrt(exc_spec.real * exc_spec.real + exc_spec.imag * exc_spec.imag + np.float32(1e-7))
            exc_log_mag = np.log(np.maximum(exc_mag, np.float32(1e-5))).astype(np.float32)
            exc_u_cos = (exc_spec.real / exc_mag).astype(np.float32)
            exc_u_sin = (exc_spec.imag / exc_mag).astype(np.float32)

            # Exact f0 throughout <= 690 Hz (zero frequency mismatch in crossover); soft-cap only above 690 Hz
            f0_nn_safe = np.where(
                f0 > np.float32(HIGH_F0_XOVER_HI),
                np.float32(HIGH_F0_XOVER_HI) + np.float32(60.0) * np.tanh((f0 - np.float32(HIGH_F0_XOVER_HI)) / np.float32(160.0)),
                f0,
            ).astype(np.float32)
            log_mag_v5, d_u_cos, d_u_sin, f_cos, f_sin, nlm_v5_raw = sess.run(
                ["log_mag", "delta_cos", "delta_sin", "free_cos", "free_sin", "noise_log_mag"],
                {
                    "m33_norm": np.ascontiguousarray(m[None, :, :], dtype=np.float32),
                    "f0_hz": np.ascontiguousarray(f0_nn_safe[None, :], dtype=np.float32),
                    "voiced": np.ascontiguousarray(v[None, :], dtype=np.float32),
                    "spk_emb": np.ascontiguousarray(spk_vec[None, :], dtype=np.float32),
                    "exc_log_mag": np.ascontiguousarray(exc_log_mag[None, :, :], dtype=np.float32),
                },
            )
            lm_v5 = log_mag_v5[0].astype(np.float32, copy=False)
            nlm_out = nlm_v5_raw[0].astype(np.float32, copy=False)

            if has_low_creak:
                lm_v5 = _apply_low_f0_speaker_envelope_anchor_24k(
                    sess, nsf_params, m, f0, v, spk_vec, lm_v5, seed=seed
                )

            asp_tilt_in_harm = bool(nsf_params.get("asp_tilt_in_harm", True))
            lh_vtln_scale = float(np.clip(float(nsf_params.get("runtime_lh_vtln_scale", 1.0)), 0.0, 2.0))
            lh_50 = m[:, M33_INDEX["LH"]]
            alpha_lh_100: Optional[np.ndarray] = None
            if lh_vtln_scale > 1e-4 and bool(np.any(np.abs(lh_50) > np.float32(0.15))):
                F_t = lm_v5.shape[1]
                t_idx = np.clip(np.round(np.linspace(0, T - 1, F_t)).astype(np.int64), 0, T - 1)
                lh_100 = lh_50[t_idx]
                lh_eff = np.sign(lh_100) * np.clip((np.abs(lh_100) - np.float32(0.15)) / np.float32(0.85), 0.0, 1.0)
                alpha_lh_100 = np.exp(np.float32(0.22 * lh_vtln_scale) * lh_eff).astype(np.float32)
                if bool(np.any(np.abs(alpha_lh_100 - np.float32(1.0)) > np.float32(1e-4))):
                    env_v5 = _smooth_tract_env_2d(lm_v5, lifter=22, n_fft=N_FFT_24K)
                    lm_v5 = (lm_v5 - env_v5) + _warp_log_mag_vtln_2d(env_v5, alpha_lh_100)
                    nlm_out = _warp_log_mag_vtln_2d(nlm_out, alpha_lh_100)

            lm_v5 = _apply_mid_high_f0_harmonic_valley_guard_24k(lm_v5, exc_log_mag, m, f0, v, nsf_params=nsf_params)

            mag_v5 = np.exp(lm_v5)
            rot_cos = exc_u_cos * d_u_cos[0] - exc_u_sin * d_u_sin[0]
            rot_sin = exc_u_sin * d_u_cos[0] + exc_u_cos * d_u_sin[0]
            out_cos = rot_cos + f_cos[0]
            out_sin = rot_sin + f_sin[0]
            out_norm = np.sqrt(out_cos * out_cos + out_sin * out_sin + np.float32(1e-7))
            spec_har_v5 = (mag_v5 * (out_cos / out_norm) + 1j * mag_v5 * (out_sin / out_norm)).astype(np.complex64)
            wav_har_v5 = _istft_100hz_center(spec_har_v5, length=L, n_fft=N_FFT_24K, hop=HOP_STFT_24K)

            # 240 Hz modal-glottis probe to deconvolve unbiased vocal-tract transfer H(f, t)
            m_probe_phys = denormalize_m33(m).copy()
            f0_fill = _fill_unvoiced_f0_smooth_np(f0, v, f0_max=F0_SYNTH_MAX)
            p_w = np.clip((f0_fill - np.float32(540.0)) / np.float32(160.0), 0.0, 1.0)
            p_w = (0.5 * (1.0 - np.cos(math.pi * p_w))).astype(np.float32)
            p_ca_breath = np.clip((m_probe_phys[:, M33_INDEX["CA"]] - np.float32(0.045)) / np.float32(0.025), 0.0, 1.0)
            if asp_tilt_in_harm:
                p_explicit_breath = (
                    np.clip((m_probe_phys[:, M33_INDEX["ASP_G"]] - np.float32(0.42)) / np.float32(0.18), 0.0, 1.0)
                    * p_ca_breath
                )
            else:
                p_explicit_breath = p_ca_breath
            pw = (p_w * np.clip(v, 0.0, 1.0) * (np.float32(1.0) - p_explicit_breath)).astype(np.float32)
            if bool(np.any(pw > np.float32(1e-4))):
                m_probe_phys[:, M33_INDEX["RA"]] = (1.0 - pw) * m_probe_phys[:, M33_INDEX["RA"]] + pw * np.maximum(m_probe_phys[:, M33_INDEX["RA"]], np.float32(0.90))
                m_probe_phys[:, M33_INDEX["CA"]] = (1.0 - pw) * m_probe_phys[:, M33_INDEX["CA"]] + pw * np.minimum(m_probe_phys[:, M33_INDEX["CA"]], np.float32(0.022))
                m_probe_phys[:, M33_INDEX["REG"]] = (1.0 - pw) * m_probe_phys[:, M33_INDEX["REG"]] + pw * np.minimum(m_probe_phys[:, M33_INDEX["REG"]], np.float32(0.08))
                if asp_tilt_in_harm:
                    m_probe_phys[:, M33_INDEX["ASP_G"]] = (1.0 - pw) * m_probe_phys[:, M33_INDEX["ASP_G"]] + pw * np.minimum(m_probe_phys[:, M33_INDEX["ASP_G"]], np.float32(0.032))
                m_probe_phys[:, M33_INDEX["FL"]] = (1.0 - pw) * m_probe_phys[:, M33_INDEX["FL"]] + pw * np.minimum(m_probe_phys[:, M33_INDEX["FL"]], np.float32(10.0))
                m_probe_phys[:, M33_INDEX["SHIM"]] = (1.0 - pw) * m_probe_phys[:, M33_INDEX["SHIM"]] + pw * np.minimum(m_probe_phys[:, M33_INDEX["SHIM"]], np.float32(4.0))
            m_probe = normalize_m33(m_probe_phys)

            f0_probe = np.full(T, HIGH_F0_PROBE_HZ, dtype=np.float32)
            exc_p, _ = synthesize_glottis_nsf_v4_24k_np(m_probe, f0_probe, v, nsf_params=nsf_params, seed=seed)
            es_p = _stft_100hz_center(exc_p, n_fft=N_FFT_24K, hop=HOP_STFT_24K)
            em_p = np.sqrt(es_p.real * es_p.real + es_p.imag * es_p.imag + np.float32(1e-7))
            elm_p = np.log(np.maximum(em_p, np.float32(1e-5))).astype(np.float32)
            lm_p, nlm_p = sess.run(
                ["log_mag", "noise_log_mag"],
                {
                    "m33_norm": np.ascontiguousarray(m_probe[None, :, :], dtype=np.float32),
                    "f0_hz": np.ascontiguousarray(f0_probe[None, :], dtype=np.float32),
                    "voiced": np.ascontiguousarray(v[None, :], dtype=np.float32),
                    "spk_emb": np.ascontiguousarray(spk_vec[None, :], dtype=np.float32),
                    "exc_log_mag": np.ascontiguousarray(elm_p[None, :, :], dtype=np.float32),
                },
            )
            log_H, h_flux_100 = _extract_deconv_tract_log_h_24k(lm_p[0], elm_p, f0_probe, return_flux=True)
            nlm_p_out = nlm_p[0].astype(np.float32, copy=False)
            if alpha_lh_100 is not None and bool(np.any(np.abs(alpha_lh_100 - np.float32(1.0)) > np.float32(1e-4))):
                log_H = _warp_log_mag_vtln_2d(log_H, alpha_lh_100)
                nlm_p_out = _warp_log_mag_vtln_2d(nlm_p_out, alpha_lh_100)
            F_n = nlm_out.shape[1]
            v_100 = _upsample_linear_align_false(np.clip(v, 0.0, 1.0), F_n)
            cons_prot_100, steady_w_100 = _compute_high_f0_consonant_gates_100hz(h_flux_100, nlm_p_out, v_100)
            log_H = _apply_soprano_formant_tuning_24k(log_H, f0, v, steady_w_100=steady_w_100)

            wav_har_hi = td_minphase_fir_noise_filter_np(
                log_H, exc_hi, hop=HOP_STFT_24K, n_fft=N_FFT_24K, fir_len=fir_len, tail=fir_tail,
                lm_min=-11.5, lm_max=4.2, exp_max=5.0,
            )

            # Parseval-anchored smooth RMS calibration matched to probe & crossover V5 level
            mag_p_sq = np.exp(2.0 * np.clip(lm_p[0], -11.5, 4.5))
            weights_p = np.full((N_FFT_24K // 2 + 1, 1), 2.0, dtype=np.float32)
            weights_p[0, 0] = 1.0
            weights_p[-1, 0] = 1.0
            rms_ref_100 = np.sqrt(np.sum(mag_p_sq * weights_p, axis=0) / float(N_FFT_24K * 384.0) + 1e-10)
            rms_ref_50 = np.array([float(np.mean(rms_ref_100[2 * i : 2 * i + 3])) for i in range(T)], dtype=np.float32)
            v5_frames = wav_har_v5.reshape(T, HOP_24K)
            rms_v5_50 = np.sqrt(np.mean(v5_frames * v5_frames, axis=1) + 1e-10).astype(np.float32)
            anchor_mask = (v > 0.4) & (f0 >= 420.0) & (f0 <= 680.0) & (rms_ref_50 > 1e-3) & (rms_v5_50 > 1e-3)
            if int(np.count_nonzero(anchor_mask)) >= 3:
                anchor_scale = float(np.clip(np.median(rms_v5_50[anchor_mask] / rms_ref_50[anchor_mask]), 0.55, 2.20))
                rms_ref_50 = (rms_ref_50 * np.float32(anchor_scale)).astype(np.float32)
            hi_frames = wav_har_hi.reshape(T, HOP_24K)
            rms_hi_50 = np.sqrt(np.mean(hi_frames * hi_frames, axis=1) + 1e-10).astype(np.float32)
            raw_gain_50 = np.where((v > 0.25) & (rms_hi_50 > 1e-3), rms_ref_50 / np.maximum(rms_hi_50, 1e-3), 1.0).astype(np.float32)
            raw_gain_50 = np.clip(raw_gain_50, 0.45, 2.80)
            # Edge-aware voiced-interior gain smoothing: smooths continuously inside steady vowels
            # without bleeding across unvoiced->voiced onset edges or stop release energy steps.
            if T >= 3:
                k5 = (0.1, 0.2, 0.4, 0.2, 0.1)
                log_ref = np.log(np.maximum(rms_ref_50, np.float32(1e-4)))
                inv_gs2 = 1.0 / (HIGH_F0_GAIN_STEP_SIGMA * HIGH_F0_GAIN_STEP_SIGMA)
                smooth_gain_50 = np.empty(T, dtype=np.float32)
                for t_g in range(T):
                    if float(v[t_g]) <= 0.25:
                        smooth_gain_50[t_g] = raw_gain_50[t_g]
                        continue
                    acc_g = 0.0
                    w_sum_g = 0.0
                    lr0 = float(log_ref[t_g])
                    for d_g in (-2, -1, 0, 1, 2):
                        idx_g = t_g + d_g
                        if idx_g < 0 or idx_g >= T:
                            continue
                        step_g = 1 if d_g > 0 else -1
                        crossed = False
                        j_g = t_g
                        while j_g != idx_g:
                            j_g += step_g
                            if float(v[j_g]) <= 0.25:
                                crossed = True
                                break
                        if crossed:
                            continue
                        dl = float(log_ref[idx_g]) - lr0
                        w_e = k5[d_g + 2] * math.exp(-(dl * dl) * inv_gs2)
                        acc_g += float(raw_gain_50[idx_g]) * w_e
                        w_sum_g += w_e
                    smooth_gain_50[t_g] = np.float32(acc_g / w_sum_g) if w_sum_g > 1e-6 else raw_gain_50[t_g]
                raw_gain_50 = smooth_gain_50
            gain_24k = _upsample_linear_align_false(raw_gain_50, L)
            wav_har_hi = (wav_har_hi * gain_24k).astype(np.float32)

            # 600-690 Hz cosine crossover with per-island phase alignment
            u_50 = np.clip((f0_fill - np.float32(HIGH_F0_XOVER_LO)) / np.float32(HIGH_F0_XOVER_HI - HIGH_F0_XOVER_LO), 0.0, 1.0)
            w_50 = (0.5 * (1.0 - np.cos(math.pi * u_50))).astype(np.float32)
            w_24k = _upsample_linear_align_false(w_50, L)

            active_hi = w_24k > np.float32(1e-5)
            padded_act = np.concatenate(([False], active_hi, [False]))
            starts = np.flatnonzero(padded_act[1:] & ~padded_act[:-1])
            ends = np.flatnonzero(~padded_act[1:] & padded_act[:-1])
            wav_har_hi_aligned = wav_har_hi.copy()
            for s_i, e_i in zip(starts, ends):
                xmask_i = (w_24k[s_i:e_i] > 0.05) & (w_24k[s_i:e_i] < 0.95)
                idx_i = np.flatnonzero(xmask_i) + s_i
                idx_i = idx_i[(idx_i >= 12) & (idx_i < L - 12)]
                lag_i = 0
                if len(idx_i) >= 48:
                    a_x = wav_har_v5[idx_i]
                    na = float(np.linalg.norm(a_x)) + 1e-9
                    best_c = -2.0
                    for lag in range(-10, 11):
                        b_x = wav_har_hi[idx_i + lag]
                        cval = float(np.dot(a_x, b_x)) / (na * (float(np.linalg.norm(b_x)) + 1e-9))
                        if cval > best_c:
                            best_c = cval
                            lag_i = lag
                if lag_i != 0:
                    src_idx = np.clip(np.arange(s_i, e_i, dtype=np.int64) + lag_i, 0, L - 1)
                    wav_har_hi_aligned[s_i:e_i] = wav_har_hi[src_idx]
            wav_har = (np.float32(1.0) - w_24k) * wav_har_v5 + w_24k * wav_har_hi_aligned

            # Clean noise branch on high frames (<= 600 Hz & explicit VoQS breathy/whisper untouched):
            # - Voiceless consonants at >600 Hz use the in-distribution 240 Hz probe noise spectrum
            #   (zero noise_atten since v_100 == 0) instead of OOD 750 Hz nlm_out.
            # - Voiced obstruents and 0->1 voicing onsets release >2.5 kHz oral burst/frication energy
            #   while keeping full <f0 sub-fundamental suppression and full steady-vowel noise attenuation.
            w_100 = _upsample_linear_align_false(w_50, F_n)
            f0_100 = _upsample_linear_align_false(f0_fill, F_n)
            asp_phys_50 = (m[:, M33_INDEX["ASP_G"]] + np.float32(1.0)) * np.float32(0.5) * np.float32(
                M33_MAX[M33_INDEX["ASP_G"]] - M33_MIN[M33_INDEX["ASP_G"]]
            ) + np.float32(M33_MIN[M33_INDEX["ASP_G"]])
            ca_phys_50 = (m[:, M33_INDEX["CA"]] + np.float32(1.0)) * np.float32(0.5) * np.float32(
                M33_MAX[M33_INDEX["CA"]] - M33_MIN[M33_INDEX["CA"]]
            ) + np.float32(M33_MIN[M33_INDEX["CA"]])
            legacy_breath_50_n = np.clip((asp_phys_50 - np.float32(0.42)) / np.float32(0.18), 0.0, 1.0) * np.clip(
                (ca_phys_50 - np.float32(0.045)) / np.float32(0.025), 0.0, 1.0
            )
            if asp_tilt_in_harm:
                explicit_breath_50_n = legacy_breath_50_n
            else:
                explicit_breath_50_n = np.maximum(
                    legacy_breath_50_n,
                    np.clip((asp_phys_50 - np.float32(0.25)) / np.float32(0.25), 0.0, 1.0),
                )
            explicit_breath_100 = _upsample_linear_align_false(explicit_breath_50_n, F_n)
            clean_gate_100 = (w_100 * v_100 * (np.float32(1.0) - explicit_breath_100)).astype(np.float32)

            freqs_n = np.fft.rfftfreq(N_FFT_24K, 1.0 / float(SR_24K)).astype(np.float32)[:, None]
            sub_f0_mask = np.clip(
                (np.float32(0.92) * f0_100[None, :] - freqs_n) / np.maximum(np.float32(0.18) * f0_100[None, :], np.float32(80.0)),
                0.0,
                1.0,
            )
            hf_release_mask = np.clip(
                (freqs_n - np.float32(HIGH_F0_NOISE_HF_RELEASE_LO_HZ)) / np.float32(HIGH_F0_NOISE_HF_RELEASE_SPAN_HZ),
                0.0,
                1.0,
            )
            hi_depth_100 = np.clip((f0_100 - np.float32(HIGH_F0_XOVER_LO)) / np.float32(780.0), 0.0, 1.0)
            base_atten = np.float32(1.35) + np.float32(0.80) * hi_depth_100[None, :]
            hf_keep_scale = np.float32(1.0) - np.float32(HIGH_F0_NOISE_HF_RELEASE_MAX) * cons_prot_100[None, :] * hf_release_mask
            noise_atten = clean_gate_100[None, :] * (base_atten * hf_keep_scale + np.float32(1.20) * sub_f0_mask)
            nlm_p_clean = (nlm_p_out - noise_atten).astype(np.float32)

            blend_n = w_100[None, :]
            nlm_clean = (np.float32(1.0) - blend_n) * nlm_out + blend_n * nlm_p_clean
            nlm_clean = _apply_v5_noise_spike_guard_24k(nlm_clean, m, v)
            wav_noi = td_minphase_fir_noise_filter_np(
                nlm_clean, n_wb, hop=HOP_STFT_24K, n_fft=N_FFT_24K, fir_len=fir_len, tail=fir_tail
            )
            v_24k = _upsample_linear_align_false(np.clip(v, 0.0, 1.0), L)
            noi_scale_24k = np.float32(1.0) - (w_24k * v_24k) * (np.float32(1.0) - np.minimum(gain_24k, np.float32(1.0)))
            wav_noi = (wav_noi * noi_scale_24k).astype(np.float32)
            wav_24k = wav_har + wav_noi
    else:
        sess_out_names = {o.name for o in sess.get_outputs()}
        has_noise_head = "noise_log_mag" in sess_out_names
        if bool(nsf_params.get("v3_phonation_nsf", False)) and not has_noise_head:
            raise ValueError("Tract2Vox-M33-24k NSF 侧车声明为 V3 双流，但当前 ONNX 权重缺少 noise_log_mag 输出头")
        is_v3 = has_noise_head

        if is_v3:
            exc_wav, exc_noi = synthesize_glottis_nsf_v3_24k_np(m, f0, v, nsf_params=nsf_params, seed=seed)
            noi_spec = _stft_100hz_center(exc_noi, n_fft=N_FFT_24K, hop=HOP_STFT_24K)
            noi_cg = (noi_spec * np.float32(4.0 / math.sqrt(0.375 * N_FFT_24K))).astype(np.complex64)
        else:
            exc_wav = synthesize_glottis_nsf_24k_np(m, f0, v, nsf_params, seed=seed)
            noi_cg = None

        exc_spec = _stft_100hz_center(exc_wav, n_fft=N_FFT_24K, hop=HOP_STFT_24K)  # (513, 2T+1)
        exc_mag = np.sqrt(exc_spec.real * exc_spec.real + exc_spec.imag * exc_spec.imag + np.float32(1e-7))
        exc_log_mag = np.log(np.maximum(exc_mag, np.float32(1e-5))).astype(np.float32)
        exc_u_cos = (exc_spec.real / exc_mag).astype(np.float32)
        exc_u_sin = (exc_spec.imag / exc_mag).astype(np.float32)

        feed = {
            "m33_norm": np.ascontiguousarray(m[None, :, :], dtype=np.float32),
            "f0_hz": np.ascontiguousarray(f0[None, :], dtype=np.float32),
            "voiced": np.ascontiguousarray(v[None, :], dtype=np.float32),
            "spk_emb": np.ascontiguousarray(spk_vec[None, :], dtype=np.float32),
            "exc_log_mag": np.ascontiguousarray(exc_log_mag[None, :, :], dtype=np.float32),
        }
        if is_v3:
            log_mag, d_u_cos, d_u_sin, f_cos, f_sin, noise_log_mag = sess.run(
                ["log_mag", "delta_cos", "delta_sin", "free_cos", "free_sin", "noise_log_mag"],
                feed,
            )
        else:
            log_mag, d_u_cos, d_u_sin, f_cos, f_sin = sess.run(
                ["log_mag", "delta_cos", "delta_sin", "free_cos", "free_sin"],
                feed,
            )
            noise_log_mag = None

        lm = log_mag[0].astype(np.float32, copy=True)
        nlm = noise_log_mag[0].astype(np.float32, copy=True) if (is_v3 and noise_log_mag is not None) else None

        if is_v3 and nlm is not None:
            F_t = lm.shape[1]
            freqs = np.fft.rfftfreq(N_FFT_24K, 1.0 / float(SR_24K)).astype(np.float32)
            t_idx = np.clip(np.round(np.linspace(0, T - 1, F_t)).astype(np.int64), 0, T - 1)
            ra_100 = m[t_idx, M33_INDEX["RA"]]
            asp_100 = (m[t_idx, M33_INDEX["ASP_G"]] + np.float32(1.0)) * np.float32(0.5)
            aspt_100 = m[t_idx, M33_INDEX["ASP_TILT"]]
            dp_100 = (m[t_idx, M33_INDEX["DP"]] + np.float32(1.0)) * np.float32(0.5)
            xb_100 = (m[t_idx, M33_INDEX["XB"]] + np.float32(1.0)) * np.float32(0.5) * np.float32(0.35) - np.float32(0.05)
            v_100 = v[t_idx]
            f0_100 = f0[t_idx]

            breathy_deg = (
                np.clip((asp_100 - np.float32(0.08)) / np.float32(0.40), 0.0, 1.0)
                * np.clip((np.float32(0.72) - ra_100) / np.float32(0.55), 0.0, 1.0)
                * np.clip((v_100 - np.float32(0.10)) / np.float32(0.20), 0.0, 1.0)
            )
            if np.any(breathy_deg > 1e-3):
                f_hi = np.clip((freqs - np.float32(900.0)) / np.float32(3100.0), 0.0, 2.2)[:, None]
                tract_env = _smooth_tract_env_2d(lm, lifter=24, n_fft=N_FFT_24K)
                lm = lm - breathy_deg[None, :] * (np.float32(1.90) * f_hi + np.float32(0.55))
                asp_band = (
                    -np.float32(0.95) * np.clip((np.float32(550.0) - freqs[:, None]) / np.float32(450.0), 0.0, 1.0)
                    - (np.float32(1.10) - np.float32(0.30) * aspt_100[None, :])
                    * np.clip((freqs[:, None] - np.float32(3000.0)) / np.float32(3000.0), 0.0, 2.5)
                )
                asp_gain = np.float32(-0.52) + np.float32(0.32) * np.clip((np.float32(0.30) - ra_100) / np.float32(0.25), 0.0, 1.0)
                tract_noi_lm = tract_env + asp_band + asp_gain[None, :]
                nlm = np.log(np.exp(nlm) + breathy_deg[None, :] * np.exp(tract_noi_lm) + np.float32(1e-8)).astype(np.float32)

            unv_deg = (
                np.clip((np.float32(0.08) - ra_100) / np.float32(0.12), 0.0, 1.0)
                * np.clip((np.float32(0.25) - v_100) / np.float32(0.25), 0.0, 1.0)
            )
            if np.any(unv_deg > 1e-3):
                open_deg = np.clip((xb_100 - np.float32(0.11)) / np.float32(0.08), 0.0, 1.0)
                f_roll = np.clip((freqs - np.float32(3000.0)) / np.float32(3500.0), 0.0, 2.5)[:, None]
                unv_tilt = -unv_deg[None, :] * (
                    (np.float32(0.55) + np.float32(0.85) * open_deg[None, :] - np.float32(0.30) * aspt_100[None, :]) * f_roll
                )
                nlm = nlm + unv_tilt

            creak_deg = (
                np.clip(
                    np.maximum(
                        (dp_100 - np.float32(0.22)) / np.float32(0.40),
                        np.clip((np.float32(72.0) - f0_100) / np.float32(35.0), 0.0, 1.0)
                        * (dp_100 > np.float32(0.12)).astype(np.float32),
                    ),
                    0.0,
                    1.0,
                )
                * np.clip((v_100 - np.float32(0.10)) / np.float32(0.20), 0.0, 1.0)
            )
            if np.any(creak_deg > 1e-3):
                f_cr = np.clip((freqs - np.float32(1800.0)) / np.float32(2600.0), 0.0, 2.5)[:, None]
                lm = lm - creak_deg[None, :] * (np.float32(1.25) * f_cr)

        mag = np.exp(lm)
        rot_cos = exc_u_cos * d_u_cos[0] - exc_u_sin * d_u_sin[0]
        rot_sin = exc_u_sin * d_u_cos[0] + exc_u_cos * d_u_sin[0]
        out_cos = rot_cos + f_cos[0]
        out_sin = rot_sin + f_sin[0]
        out_norm = np.sqrt(out_cos * out_cos + out_sin * out_sin + np.float32(1e-7))
        real = mag * (out_cos / out_norm)
        imag = mag * (out_sin / out_norm)
        if is_v3 and nlm is not None and noi_cg is not None:
            n_mag = np.exp(nlm)
            mp_phase = _minphase_unit_phase_2d(nlm, n_fft=N_FFT_24K)
            n_spec = n_mag * mp_phase * noi_cg
            real = real + n_spec.real
            imag = imag + n_spec.imag
        spec_out = (real + 1j * imag).astype(np.complex64)
        wav_24k = _istft_100hz_center(spec_out, length=L, n_fft=N_FFT_24K, hop=HOP_STFT_24K)
    # Soft-knee aerodynamic silence gate: eliminate residual vocoder hiss (-35 dB) inside deep silence
    # valleys while letting pause boundaries and breathy tails taper organically instead of binary chopping.
    pr_pa_50 = (m[:, M33_INDEX["PR"]] + np.float32(1.0)) * np.float32(0.5) * np.float32(M33_MAX[M33_INDEX["PR"]] - M33_MIN[M33_INDEX["PR"]]) + np.float32(M33_MIN[M33_INDEX["PR"]])
    soft_pr = np.clip((pr_pa_50 - np.float32(5.0)) / np.float32(55.0), 0.0, 1.0)
    soft_v = np.clip(v / np.float32(0.35), 0.0, 1.0)
    active_50 = np.maximum(soft_pr, soft_v).astype(np.float32)
    if apply_silence_gate and np.any(active_50 < np.float32(0.999)):
        gate_24k = np.repeat(active_50, HOP_24K)[:L]
        # Dilate active region slightly (5 ms / 120 samples) using max-filter so burst onsets stay crisp,
        # preserving continuous soft-knee values, then apply an 18 ms (432-sample) Hann transition.
        pad_dil = 120
        if pad_dil > 0 and L > 0:
            try:
                from scipy.ndimage import maximum_filter1d

                gate_24k = maximum_filter1d(gate_24k, size=2 * pad_dil + 1, mode="nearest").astype(np.float32)
            except Exception:
                pass
        win_len = 432  # 18 ms @ 24 kHz
        if L >= win_len:
            k = np.hanning(win_len).astype(np.float32)
            k_sum = float(k.sum())
            if k_sum > 0:
                k /= k_sum
            gate_24k = np.convolve(np.pad(gate_24k, (win_len // 2, win_len - 1 - win_len // 2), mode="edge"), k, mode="valid")[:L]
        wav_24k = wav_24k * gate_24k
    return np.ascontiguousarray(np.clip(wav_24k, -1.0, 1.0), dtype=np.float32)


def load_vox2align_m33_vocab(onnx_path: Optional[Path] = None) -> Dict[str, Any]:
    """Load sibling `vox2align_m33_vocab.json` (252/182 narrow-IPA symbols + 10 lang names + 32d matrix)."""
    cands: List[Optional[Path]] = []
    if onnx_path is not None:
        cands.append(onnx_path.with_name("vox2align_m33_vocab.json"))
        cands.append(onnx_path.parent / "vox2align_m33_vocab.json")
    cands.extend((
        M33_V1_ROOT / "vox2align_m33_vocab.json",
        M33_CKPT_ROOT / "vox2align_m33_v3_robust" / "vox2align_m33_vocab.json",
        M33_CKPT_ROOT / "vox2align_m33_v2_strict" / "vox2align_m33_vocab.json",
        M33_CKPT_ROOT / "vox2align_m33" / "vox2align_m33_vocab.json",
        M33_BUNDLE_ROOT / "Vox2Align-Lite" / "vox2align_m33_vocab.json",
    ))
    p = _first_existing(cands)
    if p is None:
        raise FileNotFoundError("未找到 vox2align_m33_vocab.json 词表文件")
    key = (str(p), p.stat().st_mtime_ns)
    with _SESSION_LOCK:
        cached = _ALIGN_VOCAB_CACHE.get(key)
        if cached is None:
            raw = json.loads(p.read_text(encoding="utf-8"))
            vocab = tuple(raw["vocab"])
            cached = {
                "vocab": vocab,
                "sym_to_id": {s: i for i, s in enumerate(vocab)},
                "lang_names": tuple(raw["lang_names"]),
                "lang_to_id": {s: i for i, s in enumerate(raw["lang_names"])},
                "feat32_matrix": np.asarray(raw["feat32_matrix"], dtype=np.float32),
            }
            _ALIGN_VOCAB_CACHE[key] = cached
        return cached


def run_vox2align_m33_session(
    sess: Any,
    ac_full: np.ndarray,
    pc_full: np.ndarray,
    *,
    lang: str = "auto",
    chunk_frames: int = 480,
) -> Dict[str, np.ndarray]:
    """Run standalone `Vox2Align-M33` session -> phone_frame_logits, phone_ctc_logits, feat32_logits, bnd_logits, speech_logit, lang_logits."""
    # Exact ID order from `vox2align_m33_vocab.py` & `vox2align_m33_vocab.json`:
    # 0=auto_ipa, 1=zh, 2=en, 3=ja, 4=ko, 5=fa, 6=ar, 7=world, 8=singing_zh, 9=singing_en
    lang_map = {
        "auto": 0, "auto_ipa": 0, "ipa": 0, "zh": 1, "en": 2, "ja": 3, "ko": 4,
        "fa": 5, "ar": 6, "world": 7, "singing_zh": 8, "singing_en": 9,
    }
    lid = np.array([lang_map.get((lang or "auto").strip().lower(), 0)], dtype=np.int64)
    n_f = int(ac_full.shape[1])
    out_names = ["phone_frame_logits", "phone_ctc_logits", "feat32_logits", "bnd_logits", "speech_logit", "lang_logits"]
    if n_f <= chunk_frames:
        outs = sess.run(out_names, {"acoustic_165": ac_full, "pitch_4": pc_full, "lang_id": lid})
        return {k: v[0] for k, v in zip(out_names, outs)}
    ctx = 32
    fade = min(20, max(4, chunk_frames // 4))
    min_tail = min(96, max(16, chunk_frames // 2))
    energy_1d = ac_full[0, :, 160] if ac_full.shape[-1] > 160 else None
    spans = _build_symmetric_chunk_spans(
        n_f,
        chunk_frames,
        min_tail,
        energy_1d=energy_1d,
        search_back=min(60, chunk_frames // 4),
        search_fwd=min(40, chunk_frames // 4),
    )
    acc: Dict[str, np.ndarray] = {}
    w_sum = np.zeros(n_f, dtype=np.float32)
    half_fade = fade // 2
    for s_idx, (s_start, s_end) in enumerate(spans):
        is_first = s_idx == 0
        is_last = s_idx == len(spans) - 1
        k0 = 0 if is_first else max(0, s_start - half_fade)
        k1 = n_f if is_last else min(n_f, s_end + half_fade)
        c0 = max(0, k0 - ctx)
        c1 = min(n_f, k1 + ctx)
        outs_c = sess.run(out_names, {"acoustic_165": ac_full[:, c0:c1, :], "pitch_4": pc_full[:, c0:c1, :], "lang_id": lid})
        w = _chunk_blend_weights(k0, k1, fade, is_first, is_last)
        w_sum[k0:k1] += w
        for k, v in zip(out_names, outs_c):
            sub = v[0, k0 - c0 : k1 - c0]
            if k not in acc:
                acc[k] = np.zeros((n_f,) + sub.shape[1:], dtype=np.float32)
            w_view = w if sub.ndim == 1 else w.reshape((-1,) + (1,) * (sub.ndim - 1))
            acc[k][k0:k1] += sub * w_view
    inv_w = np.float32(1.0) / np.maximum(w_sum, np.float32(1e-6))
    return {
        k: (arr * (inv_w if arr.ndim == 1 else inv_w.reshape((-1,) + (1,) * (arr.ndim - 1)))).astype(np.float32)
        for k, arr in acc.items()
    }


def load_canonical_m33_poses(onnx_path: Optional[Path] = None) -> Dict[str, Any]:
    """Load sibling `canonical_m33_poses_narrow.json` (252/182-vocab normalized 33d poses + stop closures)."""
    cands: List[Optional[Path]] = []
    if onnx_path is not None:
        cands.append(onnx_path.with_name("canonical_m33_poses_narrow.json"))
        cands.append(onnx_path.parent / "canonical_m33_poses_narrow.json")
    cands.extend((
        M33_BUNDLE_ROOT / "IPA2Tract-Lite" / "canonical_m33_poses_narrow.json",
        M33_V1_ROOT / "canonical_m33_poses_narrow.json",
        M33_CKPT_ROOT / "ipa2tract_m33_v4_qta" / "canonical_m33_poses_narrow.json",
        M33_CKPT_ROOT / "ipa2tract_m33_v3_strict" / "canonical_m33_poses_narrow.json",
        M33_CKPT_ROOT / "ipa2tract_m33" / "canonical_m33_poses_narrow.json",
    ))
    p = _first_existing(cands)
    if p is None:
        raise FileNotFoundError("未找到 canonical_m33_poses_narrow.json 严式 33 维构型库")
    key = (str(p), p.stat().st_mtime_ns)
    with _SESSION_LOCK:
        cached = _CANONICAL_M33_CACHE.get(key)
        if cached is None:
            import unicodedata

            raw = json.loads(p.read_text(encoding="utf-8"))
            poses_dict: Dict[str, np.ndarray] = {}
            for k, v in raw["poses_norm"].items():
                arr = np.asarray(v, dtype=np.float32)
                poses_dict[k] = arr
                k_nfc = unicodedata.normalize("NFC", k)
                if k_nfc not in poses_dict:
                    poses_dict[k_nfc] = arr
            closure_dict: Dict[str, np.ndarray] = {}
            for k, v in (raw.get("closure_poses_norm") or {}).items():
                arr = np.asarray(v, dtype=np.float32)
                closure_dict[k] = arr
                k_nfc = unicodedata.normalize("NFC", k)
                if k_nfc not in closure_dict:
                    closure_dict[k_nfc] = arr
            aspiration_dict: Dict[str, np.ndarray] = {}
            for k, v in (raw.get("aspiration_poses_norm") or {}).items():
                arr = np.asarray(v, dtype=np.float32)
                aspiration_dict[k] = arr
                k_nfc = unicodedata.normalize("NFC", k)
                if k_nfc not in aspiration_dict:
                    aspiration_dict[k_nfc] = arr
            # Precompute stripped-diacritic aliases and feature table for OOV narrow symbols
            from onnx_inference import ensure_pure_numpy_imports
            ensure_pure_numpy_imports()
            from kf_ipa_synth.phonetics import ipa_to_phon_features_32
            syms = [s for s in poses_dict.keys() if s not in ("<blank>", "sil")]
            feats = np.stack([ipa_to_phon_features_32(s) for s in syms], axis=0).astype(np.float32) if syms else np.zeros((0, 32), dtype=np.float32)
            norms = np.maximum(np.linalg.norm(feats, axis=1), 1e-6)
            cached = {
                "path": p,
                "poses_norm": poses_dict,
                "closure_poses_norm": closure_dict,
                "aspiration_poses_norm": aspiration_dict,
                "sil_pose": poses_dict.get("sil", REST_M33_NORM.copy()),
                "syms": syms,
                "feats_unit": feats / norms[:, None] if len(syms) else feats,
            }
            _CANONICAL_M33_CACHE[key] = cached
        return cached


def load_ref_dynamic_m33_bank(onnx_path: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    """Optionally load sibling `ref_dynamic_m33_bank.json` (212 IPA+ 16x33 dynamic prototypes + 20D DAC masks)."""
    cands: List[Optional[Path]] = []
    if onnx_path is not None:
        cands.append(onnx_path.with_name("ref_dynamic_m33_bank.json"))
        cands.append(onnx_path.parent / "ref_dynamic_m33_bank.json")
    cands.extend((
        M33_V1_ROOT / "ref_dynamic_m33_bank.json",
        M33_CKPT_ROOT / "ipa2tract_m33_v4_qta" / "ref_dynamic_m33_bank.json",
        M33_CKPT_ROOT / "ipa2tract_m33_v3_strict" / "ref_dynamic_m33_bank.json",
        M33_BUNDLE_ROOT / "IPA2Tract-Lite" / "ref_dynamic_m33_bank.json",
    ))
    p = _first_existing(cands)
    if p is None:
        return None
    key = (str(p), p.stat().st_mtime_ns)
    with _SESSION_LOCK:
        cached = _REF_DYNAMIC_M33_CACHE.get(key)
        if cached is None:
            import unicodedata

            raw = json.loads(p.read_text(encoding="utf-8"))
            templates: Dict[str, Dict[str, Any]] = {}
            for sym, entry in (raw.get("templates") or {}).items():
                traj = np.asarray(entry["traj_16x33_norm"], dtype=np.float32)
                org20 = np.asarray(entry.get("organ_mask_20") or np.ones(20, dtype=np.float32), dtype=np.float32)
                item = {
                    "symbol": sym,
                    "vocab_id": entry.get("vocab_id"),
                    "median_frames_50hz": int(entry.get("median_frames_50hz", 8)),
                    "organ_mask_20": np.clip(org20[:20], 0.0, 1.0),
                    "traj_16x33_norm": np.clip(traj, -1.0, 1.0),
                }
                templates[sym] = item
                sym_nfc = unicodedata.normalize("NFC", sym)
                if sym_nfc not in templates:
                    templates[sym_nfc] = item
            cached = {"path": p, "templates": templates}
            _REF_DYNAMIC_M33_CACHE[key] = cached
        return cached


# Rare/corpus-scarce IPA consonants that exist in the 252 vocab (or collide with broad symbols)
# yet have too few tokens in natural 98h corpora; inject their verified 33D human dynamic templates
# from `ref_dynamic_m33_bank.json` so articulator geometry (e.g. `ɬ` lateral frication) never collapses.
# Note: `q`, `qʰ`, `c` are excluded because their 2-take templates lack tight stop closure
# (`Amin = 0.08..0.46 cm²`); `cʰ` is routed through `_M33_FORCE_REF_USE_CANONICAL_POSE` so its
# release/aspiration uses the cleaned in-manifold canonical pose while closure stays tight (`0.01 cm²`).
_M33_COLLISION_FORCE_REF_DYN = frozenset({
    "ʜ", "ⱱ̟",
    "ɬ", "ɮ", "tɬ", "dɮ",
    "ʎ", "ʟ", "ɭ",
    "ɢ", "cʰ", "ɟ", "kx", "kxʰ",
    "ɸ", "β", "β̞", "χ", "ʁ", "ħ", "ʕ", "ʡ",
    "ʙ", "ʀ",
})
# Symbols in `_M33_COLLISION_FORCE_REF_DYN` whose 2-take `ref_dynamic_m33_bank.json` trajectory
# exhibits an anomalous cavity trough or female resonance cliff (`χ`, `cʰ`), so release/continuant
# pinning uses their verified canonical pose in `canonical_m33_poses_narrow.json` instead.
_M33_FORCE_REF_USE_CANONICAL_POSE = frozenset({"χ", "cʰ"})
_PHONATION_DIACRITICS_NFD = frozenset({"\u0324", "\u0330", "\u0325", "\u030a", "\u032c", "\u0348", "ʱ", "ʼ", "ˀ"})
_DIRECT_CAL_CHARS_NFD = frozenset({"\u0348", "ⁿ", "ˡ", "\u0303", "\u0324", "ʱ", "ʰ", "\u0330"})
_PHONETICS_API: Optional[Dict[str, Any]] = None

_SPACING_CLEAN_TRANS = str.maketrans({
    "˔": "\u031d",
    "˕": "\u031e",
    "˖": "\u031f",
    "˗": "\u0320",
    "˒": "\u0339",
    "˓": "\u031c",
    "\u0357": "\u0339",
    "\u0351": "\u031c",
    "˚": "\u0325",
    "ˬ": "\u032c",
    "˘": "",
    "\u0306": "",
    "\u0300": "",
    "\u0301": "",
    "\u0302": "",
    "\u0304": "",
    "\u030b": "",
    "\u030c": "",
    "\u030f": "",
    "\u1dc4": "",
    "\u1dc5": "",
    "\u1dc6": "",
    "\u1dc7": "",
    "\u1dc8": "",
    "\u1dc9": "",
    "˥": "",
    "˦": "",
    "˧": "",
    "˨": "",
    "˩": "",
    "꜒": "",
    "꜓": "",
    "꜔": "",
    "꜕": "",
    "꜖": "",
    "⁰": "",
    "¹": "",
    "²": "",
    "³": "",
    "⁴": "",
    "⁵": "",
    "ꜛ": "",
    "ꜜ": "",
    "↗": "",
    "↘": "",
    "͡": "",
    "͜": "",
    "͢": "",
    "ː": "",
    "ˑ": "",
    "ˈ": "",
    "ˌ": "",
})


def _get_phonetics_api() -> Dict[str, Any]:
    global _PHONETICS_API
    if _PHONETICS_API is not None:
        return _PHONETICS_API
    from onnx_inference import ensure_pure_numpy_imports
    ensure_pure_numpy_imports()
    from kf_ipa_synth.phonetics import (
        _IPA_DIACRITIC_RE,
        _canonicalize_ipa_input,
        _classify_ipa_for_diacritics,
        apply_diacritics_to_phys27,
        canonicalize_affricate_ipa,
        canonicalize_ipa_lookup,
        default_organ_mask,
        ipa_to_phon_features_32,
        ipa_to_phon_features_32_checked,
        parse_fricativized_vowel,
        strip_ipa_diacritics,
        validate_ipa_diacritics,
    )
    _PHONETICS_API = {
        "_IPA_DIACRITIC_RE": _IPA_DIACRITIC_RE,
        "_canonicalize_ipa_input": _canonicalize_ipa_input,
        "_classify_ipa_for_diacritics": _classify_ipa_for_diacritics,
        "apply_diacritics_to_phys27": apply_diacritics_to_phys27,
        "canonicalize_affricate_ipa": canonicalize_affricate_ipa,
        "canonicalize_ipa_lookup": canonicalize_ipa_lookup,
        "default_organ_mask": default_organ_mask,
        "ipa_to_phon_features_32": ipa_to_phon_features_32,
        "ipa_to_phon_features_32_checked": ipa_to_phon_features_32_checked,
        "parse_fricativized_vowel": parse_fricativized_vowel,
        "strip_ipa_diacritics": strip_ipa_diacritics,
        "validate_ipa_diacritics": validate_ipa_diacritics,
    }
    return _PHONETICS_API


def _clean_m33_lookup_key(s_raw: str) -> str:
    if not s_raw:
        return ""
    has_cedilla = "ç" in s_raw
    work = s_raw.replace("ç", "\ue000") if has_cedilla else s_raw
    work = _unicodedata.normalize("NFD", work).translate(_SPACING_CLEAN_TRANS)
    if has_cedilla:
        work = work.replace("\ue000", "ç")
    return _unicodedata.normalize("NFC", work)


def _strip_ignored_diacritics_nfc(s_clean: str, ignored: Sequence[str]) -> str:
    if not ignored:
        return s_clean
    ign = set(ignored)
    has_cedilla = "ç" in s_clean
    work = s_clean.replace("ç", "\ue000") if has_cedilla else s_clean
    kept = "".join(ch for ch in _unicodedata.normalize("NFD", work) if ch not in ign)
    if has_cedilla:
        kept = kept.replace("\ue000", "ç")
    return _clean_m33_lookup_key(kept)


def has_phonation_diacritics(symbol: str) -> bool:
    """Return True when an IPA symbol carries explicit active phonation/voicing diacritics."""
    api = _get_phonetics_api()
    s_raw = api["canonicalize_ipa_lookup"]((symbol or "").strip())
    if not s_raw:
        return False
    s = _unicodedata.normalize("NFD", s_raw)
    if not any(ch in _PHONATION_DIACRITICS_NFD for ch in s) and "ʰ" not in s:
        return False
    val = api["validate_ipa_diacritics"](s)
    ignored = set(val["ignored_diacritics"])  # type: ignore[arg-type]
    if any((ch in _PHONATION_DIACRITICS_NFD and ch not in ignored) for ch in s):
        return True
    if "ʰ" in s and "ʰ" not in ignored:
        base_info = api["_classify_ipa_for_diacritics"](str(val["base"]))
        if bool(base_info.get("voiced")) and bool(base_info.get("is_plosive_or_affric")):
            return True
    return False


def compute_m33_organ_mask_20(symbol: str) -> np.ndarray:
    """Compute Recasens (1997) DAC 20-dim supraglottal organ constraint weights in [0, 1] for M33."""
    api = _get_phonetics_api()
    w20 = np.zeros(20, dtype=np.float32)
    s = api["canonicalize_ipa_lookup"]((symbol or "").strip())
    if not s or s.lower() in ("<blank>", "sil", "sp", "pau"):
        return w20
    w26 = api["default_organ_mask"](s)
    w20[:17] = np.clip(np.asarray(w26[:17], dtype=np.float32), 0.0, 1.0)
    f32, ok = api["ipa_to_phon_features_32_checked"](s)
    s_nfd = _unicodedata.normalize("NFD", s)
    is_root = (
        (ok and (float(f32[25]) >= 0.35 or float(f32[24]) >= 0.5))
        or any(ch in s_nfd for ch in ("ˤ", "ˁ", "ʶ", "\u0318", "\u0319", "\u0334", "ħ", "ʕ", "ʡ", "ʜ", "ʢ"))
    )
    if is_root:
        w20[17] = 0.90
        w20[18] = 0.85
        w20[19] = 0.65
    elif ok and float(f32[1]) >= 0.5 and float(f32[2]) < 0.5:
        w20[17] = 0.45
        w20[18] = 0.45
        w20[19] = 0.25
    if float(w20.max()) < 0.15:
        w20[7] = 0.75
    return w20


_M33_DYN_BANK_ALIASES: Dict[str, str] = {
    "pfʰ": "p̪fʰ",
}


def lookup_ref_dynamic_m33_template(dyn_bank: Optional[Dict[str, Any]], symbol: str) -> Optional[Dict[str, Any]]:
    """Lookup exact/NFC/tie-stripped dynamic 16x33 prototype from `ref_dynamic_m33_bank.json`."""
    if not dyn_bank:
        return None
    api = _get_phonetics_api()
    s_raw = api["canonicalize_ipa_lookup"]((symbol or "").strip())
    if not s_raw or s_raw.lower() in ("sil", "sp", "pau", "<blank>"):
        return None
    tmpls = dyn_bank["templates"]
    if s_raw in tmpls:
        return tmpls[s_raw]
    s_nfc = _unicodedata.normalize("NFC", s_raw)
    if s_nfc in tmpls:
        return tmpls[s_nfc]
    s_clean = _clean_m33_lookup_key(s_raw)
    if s_clean in tmpls:
        return tmpls[s_clean]
    aliased = _M33_DYN_BANK_ALIASES.get(s_clean)
    if aliased and aliased in tmpls:
        return tmpls[aliased]
    return None


def is_exact_canonical_m33_symbol(bank: Dict[str, Any], symbol: str) -> bool:
    """Return True when `symbol` hits a trained in-vocab entry in `canonical_m33_poses_narrow.json`."""
    api = _get_phonetics_api()
    s_raw = api["canonicalize_ipa_lookup"]((symbol or "").strip())
    if not s_raw or s_raw.lower() in ("sil", "sp", "pau", "<blank>"):
        return True
    poses = bank["poses_norm"]
    if s_raw in poses:
        return True
    s_nfc = _unicodedata.normalize("NFC", s_raw)
    if s_nfc in poses:
        return True
    s_clean = _clean_m33_lookup_key(s_raw)
    if s_clean in poses:
        return True
    aliased = _M33_LOOKUP_ALIASES.get(s_clean)
    if aliased and aliased in poses:
        return True
    val = api["validate_ipa_diacritics"](s_clean)
    if val["ignored_diacritics"]:
        s_valid = _strip_ignored_diacritics_nfc(s_clean, val["ignored_diacritics"])  # type: ignore[arg-type]
        if s_valid in poses:
            return True
        aliased_v = _M33_LOOKUP_ALIASES.get(s_valid)
        if aliased_v and aliased_v in poses:
            return True
    return False


_M33_LOOKUP_ALIASES_RAW: Dict[str, str] = {
    "g": "ɡ", "gʲ": "ɡʲ", "gʷ": "ɡʷ", "gʰ": "ɡʰ", "g̚": "ɡ̚", "g̥": "ɡ̥",
    "ɻ̩": "ɻ̍", "ɹ̍": "ɹ̩", "ɹ̟̍": "ɹ̩", "ɹ̠̩": "ɻ̍", "ɹ̩̠": "ɻ̍", "ɹ̠̍": "ɻ̍", "ɿ": "ɹ̩", "ʅ": "ɻ̍",
    "ʈʂ": "tʂ", "ʈʂʰ": "tʂʰ", "ɖʐ": "dʐ",
    "lˠ": "ɫ", "l̴": "ɫ", "ə˞": "ɚ",
    "ḛ": "ḛ", "ḭ": "ḭ", "ṵ": "ṵ", "ṳ": "ṳ",
    "ɯ̟̈ᵝ": "ɯ̟ᵝ", "ɯ̟̥̈ᵝ": "ɯ̟̥ᵝ",
    "ɹ̠̹": "ɹ̠ꟹ", "ɹ̠̹̊": "ɹ̠̊ꟹ", "ɹ̠ʷ": "ɹ̠ꟹ", "ɹ̠̊ʷ": "ɹ̠̊ꟹ",
    "ʃ̹": "ʃꟹ", "ʒ̹": "ʒꟹ", "tʃ̹": "tʃꟹ", "tʃʰ̹": "tʃꟹʰ", "tʃ̹ʰ": "tʃꟹʰ", "tʃʰꟹ": "tʃꟹʰ", "dʒ̹": "dʒꟹ",
    "tʃʰ̺": "tʃ̺ʰ",
    "ȶ": "tʲ", "ȶʰ": "tʲʰ", "ȡ": "dʲ", "ȵ": "ɲ",
    "ȶɕ": "tɕ", "ȶɕʰ": "tɕʰ", "ȡʑ": "dʑ", "p̪f": "pf",
    "ʦ": "ts", "ʦʰ": "tsʰ", "ʣ": "dz",
    "ʧ": "tʃ", "ʧʰ": "tʃʰ", "ʧꟹʰ": "tʃꟹʰ", "ʤ": "dʒ",
    "ʨ": "tɕ", "ʨʰ": "tɕʰ", "ʨ͈": "tɕ͈", "ʥ": "dʑ",
    "ꭧ": "tʂ", "ꭧʰ": "tʂʰ", "ꭦ": "dʐ",
    "ᴇ": "e̞",
    "m̊": "m̥", "n̊": "n̥", "l̊": "l̥", "r̊": "r̥", "ŋ̥": "ŋ̊",
}
_M33_LOOKUP_ALIASES: Dict[str, str] = {
    _unicodedata.normalize("NFC", k): _unicodedata.normalize("NFC", v)
    for k, v in _M33_LOOKUP_ALIASES_RAW.items()
}

_M33_RECOMPOSE_FROM_VOICED = frozenset({
    _unicodedata.normalize("NFC", s)
    for s in ("ɯ̥̈ᵝ", "ɯ̟̥ᵝ", "ɹ̠̊ꟹ")
})

_M33_RECOMPOSE_FROM_BASE = frozenset({
    _unicodedata.normalize("NFC", s)
    for s in (
        "õ", "œ̃", "ɡʷ", "kʷ", "qʷ", "χʷ",
        "e̞", "o̞", "tʃ̺", "ʃ̺",
        "m̥", "n̥", "ŋ̊",
        "i̥", "ɯ̥̈ᵝ", "ɯ̟̥ᵝ", "ɹ̠̊ꟹ",
    )
})

# Canonical closure entries with corrupted dorsal occlusion in `canonical_m33_poses_narrow.json`
# (`kʷ` dorsal 1.276 cm², `qʷ` dorsal 0.553 cm²): recompose closures from base stop closures (`k`/`q`)
# plus supraglottal labialization while enforcing voiceless glottal sealing (`RA <= -0.15`).
# Defensive note: raw `ɡ̥` in the frozen closure bank also has loose dorsal area (0.506 cm²), but is
# currently unreachable at runtime because `resolve_voicing_counterpart("ɡ̥") == "k"` routes it to `k`;
# if future PF35 voicing separation exposes `ɡ̥` directly, include it here as well.
_M33_RECOMPOSE_CLOSURE_FROM_BASE = frozenset({
    _unicodedata.normalize("NFC", s)
    for s in ("kʷ", "qʷ")
})


def needs_m33_recompose_pin(symbol: str) -> bool:
    """Return True when an in-vocab canonical symbol has corrupted median geometry and needs runtime pinning."""
    api = _get_phonetics_api()
    s_raw = api["canonicalize_ipa_lookup"]((symbol or "").strip())
    if not s_raw:
        return False
    s_clean = _clean_m33_lookup_key(s_raw)
    aliased = _M33_LOOKUP_ALIASES.get(s_clean, "")
    return (s_clean in _M33_RECOMPOSE_FROM_BASE) or (aliased in _M33_RECOMPOSE_FROM_BASE)

# Calibrated V5-Hybrid-TD-FIR creaky voice (V̰ / ◌̰) 13D G2019 source vector
# [PR(Pa), XB, XT, CA, LAG, RA, FL(%), DP, SKEW, REG, ASP_G, ASP_TILT, SHIM(%)],
# matching `m33_voqs_presets.json["presets"]["creaky"]` + VoiceMixer default SHIM floor (10.5%).
_CALIBRATED_CREAKY_SOURCE13 = np.array(
    [780.0, 0.030, 0.028, 0.004, 1.58, 0.84, 10.0, 0.38, 0.24, 0.01, 0.00, -0.25, 10.5],
    dtype=np.float32,
)

# Calibrated V5-Hybrid-TD-FIR voiced/murmured aspiration (bʱ/dʱ/ɡʱ/bʰ/dʰ/ɡʰ/dʑʱ & pʱ/b̥ʱ) 13D source vectors
# [PR(Pa), XB, XT, CA, LAG, RA, FL(%), DP, SKEW, REG, ASP_G, ASP_TILT, SHIM(%)]:
# aligned with VoiceMixer `breathy` manifold (avoiding legacy 27D FL=28 / SHIM=18 roughness).
_CALIBRATED_VOICED_ASP_SOURCE13 = np.array(
    [1040.0, 0.098, 0.082, 0.120, 1.32, 0.32, 6.5, 0.02, -0.18, 0.06, 0.78, 0.06, 1.2],
    dtype=np.float32,
)
_CALIBRATED_VOICED_ASP_AFFRIC_REL_SOURCE13 = np.array(
    [1050.0, 0.084, 0.070, 0.088, 1.22, 0.45, 6.0, 0.02, -0.10, 0.04, 0.56, 0.06, 1.0],
    dtype=np.float32,
)
_CALIBRATED_VOICED_ASP_CARRYOVER_SOURCE13 = np.array(
    [980.0, 0.086, 0.072, 0.102, 1.35, 0.42, 6.2, 0.02, -0.16, 0.05, 0.66, 0.05, 1.1],
    dtype=np.float32,
)


def classify_voiced_aspiration(symbol: str) -> Optional[Dict[str, Any]]:
    """Classify voiced/murmured aspiration consonants (`bʱ/dʱ/ɡʱ/dʑʱ/bʰ/dʰ/ɡʰ` and Wu-style `pʱ/b̥ʱ`).

    Returns None for plain segments, plain voiceless aspirates (`pʰ/tʰ/kʰ`), and breathy vowels (`a̤`).
    """
    api = _get_phonetics_api()
    s_raw = api["canonicalize_ipa_lookup"]((symbol or "").strip())
    if not s_raw:
        return None
    s = _unicodedata.normalize("NFD", api["canonicalize_affricate_ipa"](s_raw))
    if "ʱ" not in s and "ʰ" not in s:
        return None
    val = api["validate_ipa_diacritics"](s)
    ignored = set(val["ignored_diacritics"])  # type: ignore[arg-type]
    base = str(val["base"])
    base_info = api["_classify_ipa_for_diacritics"](base)

    def _act(ch: str) -> bool:
        return (ch in s) and (ch not in ignored)

    has_murmur = _act("ʱ")
    has_asp = _act("ʰ")
    if not has_murmur and not has_asp:
        return None
    is_stop_or_aff = bool(base_info.get("is_plosive_or_affric"))
    is_affricate = str(base_info.get("manner", "")) == "affricate"
    base_voiced = bool(base_info.get("voiced"))
    has_devoice = _act("\u0325") or _act("\u030a")
    has_voice = _act("\u032c")
    if has_murmur:
        is_true_voiced = (base_voiced or has_voice) and (not has_devoice)
        is_voiceless_murmur = not is_true_voiced
    elif has_asp and is_stop_or_aff and (base_voiced or has_voice) and (not has_devoice):
        is_true_voiced = True
        is_voiceless_murmur = False
    else:
        return None
    return {
        "base": base,
        "is_stop_or_aff": is_stop_or_aff,
        "is_affricate": is_affricate,
        "is_true_voiced": is_true_voiced,
        "is_voiceless_murmur": is_voiceless_murmur,
        "has_devoice": has_devoice,
        "s_nfd": s,
        "ignored": ignored,
    }


def _has_active_creaky_diacritic(ipa_sym: str) -> bool:
    api = _get_phonetics_api()
    s = _unicodedata.normalize("NFD", api["canonicalize_affricate_ipa"]((ipa_sym or "").strip()))
    if "\u0330" not in s or "\u0324" in s:
        return False
    val = api["validate_ipa_diacritics"](s)
    ignored = set(val["ignored_diacritics"])  # type: ignore[arg-type]
    return "\u0330" not in ignored


def apply_diacritics_to_phys33(phys33: np.ndarray, ipa_sym: str) -> np.ndarray:
    """Apply Place x Manner x DAC 27D articulatory diacritic rules plus native M33 TRX/TRY/LH & 13D glottis rules."""
    api = _get_phonetics_api()

    phys33_in = np.asarray(phys33, dtype=np.float32)
    out = phys33_in.copy()
    s = _unicodedata.normalize("NFD", api["canonicalize_affricate_ipa"]((ipa_sym or "").strip()))
    if not s:
        return out

    val = api["validate_ipa_diacritics"](s)
    ignored = set(val["ignored_diacritics"])  # type: ignore[arg-type]
    base_info = api["_classify_ipa_for_diacritics"](str(val["base"]))

    def _active(ch: str) -> bool:
        return (ch in s) and (ch not in ignored)

    # 1. Reuse verified 27D supraglottal + core glottis rules (PR converted Pa -> dPa -> Pa)
    # Apply only delta on tract17 so unmodified M33 channels above M27 caps (VO/TTX/TBX) are not clipped down
    m27 = np.zeros(27, dtype=np.float32)
    m27[:17] = out[:17]
    m27[17] = 130.0
    m27[18] = float(out[20]) * 10.0  # PR Pa -> dPa
    m27[19] = float(out[21])  # XB
    m27[20] = float(out[22])  # XT
    m27[21] = float(out[23])  # CA
    m27[22] = float(out[24])  # LAG
    m27[23] = float(out[25])  # RA
    m27[24] = 0.0             # PS (M27 only)
    m27[25] = float(out[26])  # FL
    m27[26] = float(out[32])  # SHIM
    apply_diacritics_to_phys27 = api["apply_diacritics_to_phys27"]
    m27_base_clipped = apply_diacritics_to_phys27(m27, str(val["base"]))
    m27_mod = apply_diacritics_to_phys27(m27, s)
    out[:17] = out[:17] + (m27_mod[:17] - m27_base_clipped[:17])
    out[20] = float(m27_mod[18]) / 10.0
    out[21] = float(m27_mod[19])
    out[22] = float(m27_mod[20])
    out[23] = float(m27_mod[21])
    out[24] = float(m27_mod[22])
    out[25] = float(m27_mod[23])
    out[26] = float(m27_mod[25])
    out[32] = float(m27_mod[26])

    # 2. Native M33 tongue-root (17=TRX, 18=TRY) & independent larynx height (19=LH)
    if _active("\u0318"):  # ATR (̘)
        out[17] += 0.45
        out[18] += 0.15
        out[19] -= 0.12
    if _active("\u0319"):  # RTR (̙)
        rtr_scale = 1.0
        if str(base_info.get("kind")) == "vowel":
            # Synchronize back/low vowel pharyngeal attenuation with `phonetics.py` to avoid wall pinch.
            tcx0, tcy0 = float(phys33_in[8]), float(phys33_in[9])
            if tcx0 > -0.15:
                rtr_scale = 1.0
            elif tcy0 < -2.25:
                rtr_scale = 0.25
            elif tcy0 < -2.15:
                rtr_scale = 0.35
            else:
                rtr_scale = 0.36
        out[17] -= 0.45 * rtr_scale
        out[18] -= 0.18 * rtr_scale
        out[19] += 0.12 * rtr_scale
    if _active("ˤ") or _active("ˁ"):  # pharyngealized (ˤ / ˁ)
        out[17] -= 0.65
        out[18] -= 0.25
        out[19] += 0.18
    if _active("ʶ") and not (_active("ˤ") or _active("ˁ")):  # uvularized / retracted tongue root (ʶ)
        out[17] -= 0.40
        out[18] -= 0.14
        out[19] += 0.10
    if _active("ᵚ"):  # high-back unrounded offglide / light velarization (ᵚ)
        out[17] -= 0.18
    if _active("\u0334"):  # velarized/pharyngealized (̴)
        out[17] -= 0.35
        out[18] -= 0.10
    if _active("ʼ"):  # ejective (ʼ): raised larynx piston
        out[19] = max(float(out[19]) + 0.55, 0.45)
        out[20] = max(float(out[20]), 950.0)
        out[25] = 0.0

    # 3. Native M33 G2019 source dims (27=DP, 28=SKEW, 29=REG, 30=ASP_G, 31=ASP_TILT, 32=SHIM)
    is_voiced_asp_stop = _active("ʰ") and bool(base_info["voiced"]) and bool(base_info["is_plosive_or_affric"])
    if _active("\u0348"):  # Korean fortis / strong (͈)
        out[19] = max(float(out[19]) + 0.15, 0.12)
        out[20] = max(float(out[20]), 900.0)
        out[21] = min(float(out[21]), 0.015)
        out[22] = min(float(out[22]), 0.015)
        out[23] = min(float(out[23]), 0.0)
        out[24] = max(float(out[24]), 1.55)
        out[28] = max(float(out[28]), 0.30)
        out[29] = min(float(out[29]), 0.10)
        out[30] = min(float(out[30]), 0.04)
    if _active("\u0324") or _active("ʱ") or is_voiced_asp_stop:  # breathy (̤) / murmured aspiration (ʱ, bʰ/dʰ/ɡʰ)
        if _active("ʱ") or is_voiced_asp_stop:
            # Align murmured aspiration with V5 calibrated breathy manifold (avoiding legacy 27D FL=28 / SHIM=18 roughness)
            va_src = (
                _CALIBRATED_VOICED_ASP_AFFRIC_REL_SOURCE13
                if (str(base_info.get("manner", "")) == "affricate" and not _active("\u0324"))
                else _CALIBRATED_VOICED_ASP_SOURCE13
            )
            out[20:33] = va_src
            out[20] = max(float(phys33_in[20]), float(va_src[0]))
            if not (_active("ʼ") or _active("\u0319") or _active("ˤ") or _active("ˁ")):
                out[19] = float(out[19]) - 0.12
        else:
            is_rounded_breathy_vowel = (
                _active("\u0324")
                and str(base_info.get("kind")) == "vowel"
                and str(val["base"]) in {"o", "u", "ɔ", "ʊ", "ø", "œ", "ɒ", "ɵ", "ʉ", "y", "ʏ", "ɶ"}
            )
            out[21] = max(float(out[21]), 0.075)
            out[22] = max(float(out[22]), 0.054)
            out[23] = max(float(out[23]), 0.095 if is_rounded_breathy_vowel else 0.075)
            out[25] = min(float(out[25]), 0.36 if is_rounded_breathy_vowel else 0.42)
            out[28] = min(float(out[28]), -0.04)
            out[30] = max(float(out[30]), 0.68 if is_rounded_breathy_vowel else 0.52)
            out[31] = 0.05 if is_rounded_breathy_vowel else 0.03
            if is_rounded_breathy_vowel:
                out[20] = max(float(out[20]), 1060.0)
    if _active("ˀ") and not _active("\u0330") and not bool(base_info.get("is_glottal_stop")):  # pre/post-glottalized (ˀ)
        out[21] = min(float(out[21]), 0.015)
        out[22] = min(float(out[22]), 0.015)
        out[23] = min(float(out[23]), 0.006)
        out[24] = max(float(out[24]), 1.50)
        out[27] = max(float(out[27]), 0.25)
        out[28] = max(float(out[28]), 0.28)
    if _active("\u0330"):  # creaky (̰): use calibrated V5-Hybrid-TD-FIR creaky voice source (matching VoiceMixer `creaky`)
        out[20:33] = _CALIBRATED_CREAKY_SOURCE13
    if _active("\u0325") or _active("\u030a"):  # voiceless (̥ / ̊): wide open glottis aligned with VoiceMixer `voiceless`
        if bool(base_info.get("is_nasal")):
            # In-manifold voiceless nasal airflow: open velum + moderate voiceless glottis avoids oral+velic choke
            out[6] = max(float(out[6]), 0.82)
            out[7] = max(float(out[7]), 0.85)
            out[20] = max(float(out[20]), 1060.0)
            out[21] = 0.130
            out[22] = 0.135
            out[23] = 0.072
            out[25] = -0.06
            out[30] = max(float(out[30]), 0.72)
            out[31] = -0.18
        else:
            out[25] = -0.40
            if not bool(base_info["is_plosive_or_affric"]) and base_info.get("manner") != "fricative":
                out[21] = max(float(out[21]), 0.28)
                out[22] = max(float(out[22]), 0.28)
                out[23] = max(float(out[23]), 0.23)
                out[30] = max(float(out[30]), 0.26)
                out[31] = min(float(out[31]), -0.58)
            else:
                out[30] = max(float(out[30]), 0.26)
    if _active("\u032c"):  # voiced (̬)
        out[20] = max(float(out[20]), 780.0)
        out[25] = max(float(out[25]), 0.90)
        out[21] = min(float(out[21]), 0.042)
        out[22] = min(float(out[22]), 0.042)
        out[23] = min(float(out[23]), 0.025)
    if _active("\u031a"):  # unreleased (̚)
        out[20] = min(float(out[20]), 320.0)
        out[30] = 0.0

    return np.clip(out, M33_MIN, M33_MAX).astype(np.float32)


def lookup_canonical_m33_pose_norm(
    bank: Dict[str, Any],
    symbol: str,
    *,
    is_closure: bool = False,
    is_aspiration: bool = False,
) -> np.ndarray:
    """Return normalized `(33,)` canonical M33 pose for any narrow IPA symbol (with closure & aspiration banks).

    Order: closure bank (when is_closure) -> aspiration bank (when is_aspiration) -> exact/NFC/alias ->
    tie/len-stripped -> base + `apply_diacritics_to_phys33()` -> tie-bar limb blend -> 32D cosine nearest neighbor.
    """
    api = _get_phonetics_api()
    s_raw = api["canonicalize_ipa_lookup"](symbol)
    if not s_raw or s_raw.lower() in ("sil", "sp", "pau", "<blank>"):
        return bank["sil_pose"].copy()
    s_nfc = _unicodedata.normalize("NFC", s_raw)
    s_clean = _clean_m33_lookup_key(s_raw)
    va_info = classify_voiced_aspiration(s_clean)
    if is_closure:
        closures = bank.get("closure_poses_norm") or {}
        if va_info is not None:
            # 3-phase voiced aspiration: keep closure clean (true voiced bar for bʱ/dʱ/ɡʱ/bʰ/dʰ/ɡʰ,
            # clean voiceless seal for Wu-style pʱ/b̥ʱ), NEVER leaking breathy murmur or FL=28 into closure!
            va_base = str(va_info["base"])
            base_cl_hit = closures.get(va_base)
            if base_cl_hit is None:
                base_cl_hit = closures.get(_M33_LOOKUP_ALIASES.get(va_base, ""))
            if base_cl_hit is None:
                for cand in (s_raw, s_nfc, s_clean, _M33_LOOKUP_ALIASES.get(s_clean, "")):
                    if cand and cand in closures:
                        base_cl_hit = closures[cand]
                        break
            if base_cl_hit is None:
                base_cl_hit = (bank.get("poses_norm") or {}).get(va_base)
            if base_cl_hit is not None:
                cl_phys = denormalize_m33(base_cl_hit)
                # Strip aspiration/murmur marks so secondary oral diacritics (e.g. bʲʱ, bʷʱ) still apply cleanly.
                non_asp_sym = _unicodedata.normalize(
                    "NFC",
                    "".join(ch for ch in str(va_info["s_nfd"]) if ch not in ("ʱ", "ʰ", "\u0324")),
                )
                if non_asp_sym and non_asp_sym != va_base:
                    cl_phys = apply_diacritics_to_phys33(cl_phys, non_asp_sym)
                if bool(va_info["is_true_voiced"]):
                    cl_phys[20] = float(np.clip(cl_phys[20], 700.0, 860.0))
                    cl_phys[21] = min(float(cl_phys[21]), 0.048)
                    cl_phys[22] = min(float(cl_phys[22]), 0.048)
                    cl_phys[23] = min(float(cl_phys[23]), 0.022)
                    cl_phys[25] = float(np.clip(cl_phys[25], 0.58, 0.78))
                    cl_phys[26] = min(float(cl_phys[26]), 3.0)
                    cl_phys[30] = min(float(cl_phys[30]), 0.04)
                    cl_phys[32] = min(float(cl_phys[32]), 1.0)
                    cl_phys[19] = float(cl_phys[19]) - 0.10
                else:
                    cl_phys[25] = min(float(cl_phys[25]), -0.10)
                    cl_phys[26] = min(float(cl_phys[26]), 2.0)
                    cl_phys[30] = min(float(cl_phys[30]), 0.03)
                    cl_phys[32] = min(float(cl_phys[32]), 0.5)
                return normalize_m33(np.clip(cl_phys, M33_MIN, M33_MAX).astype(np.float32))
        canonical_cl_key = _M33_LOOKUP_ALIASES.get(s_clean, s_clean)
        recompose_cl_sym = (
            canonical_cl_key
            if canonical_cl_key in _M33_RECOMPOSE_CLOSURE_FROM_BASE
            else (s_clean if s_clean in _M33_RECOMPOSE_CLOSURE_FROM_BASE else "")
        )
        if recompose_cl_sym:
            cl_base = api["strip_ipa_diacritics"](recompose_cl_sym)
            base_cl_hit = closures.get(cl_base)
            if base_cl_hit is None:
                base_cl_hit = closures.get(_M33_LOOKUP_ALIASES.get(cl_base, ""))
            if base_cl_hit is not None:
                base_phys = denormalize_m33(base_cl_hit)
                mod_phys = apply_diacritics_to_phys33(base_phys, recompose_cl_sym)
                mod_phys[20:33] = base_phys[20:33]
                mod_phys[25] = min(float(mod_phys[25]), -0.15)
                return normalize_m33(mod_phys)
        for cand in (s_raw, s_nfc, s_clean, _M33_LOOKUP_ALIASES.get(s_clean, "")):
            if cand and cand in closures:
                return closures[cand].copy()
    elif is_aspiration:
        aspirations = bank.get("aspiration_poses_norm") or {}
        for cand in (s_raw, s_nfc, s_clean, _M33_LOOKUP_ALIASES.get(s_clean, "")):
            if cand and cand in aspirations:
                asp_hit = aspirations[cand].copy()
                if va_info is not None:
                    # Calibrate corpus-median modal bʰ/dʰ/ɡʰ aspiration poses onto V5 breathy-murmur manifold
                    asp_phys = denormalize_m33(asp_hit)
                    asp_phys[20:33] = _CALIBRATED_VOICED_ASP_SOURCE13
                    asp_phys[19] = float(asp_phys[19]) - 0.12
                    return normalize_m33(np.clip(asp_phys, M33_MIN, M33_MAX).astype(np.float32))
                return asp_hit
    poses = bank["poses_norm"]
    canonical_key = _M33_LOOKUP_ALIASES.get(s_clean, s_clean)
    recompose_sym = (
        canonical_key
        if canonical_key in _M33_RECOMPOSE_FROM_BASE
        else (s_clean if s_clean in _M33_RECOMPOSE_FROM_BASE else "")
    )
    if recompose_sym and not is_closure and not is_aspiration:
        seed_hit: Optional[np.ndarray] = None
        from_voiced = False
        if recompose_sym in _M33_RECOMPOSE_FROM_VOICED:
            voiced_src = _unicodedata.normalize(
                "NFC",
                "".join(ch for ch in _unicodedata.normalize("NFD", recompose_sym) if ch not in ("\u0325", "\u030a")),
            )
            seed_hit = poses.get(voiced_src)
            if seed_hit is None:
                seed_hit = poses.get(_M33_LOOKUP_ALIASES.get(voiced_src, ""))
            from_voiced = seed_hit is not None
        if seed_hit is None:
            r_base = api["strip_ipa_diacritics"](recompose_sym)
            seed_hit = poses.get(r_base)
            if seed_hit is None:
                seed_hit = poses.get(_M33_LOOKUP_ALIASES.get(r_base, ""))
        if seed_hit is not None:
            # _M33_RECOMPOSE_FROM_VOICED seeds already contain supraglottal diacritics; only apply devoicing.
            apply_sym = (api["strip_ipa_diacritics"](recompose_sym) + "\u0325") if from_voiced else recompose_sym
            phys33 = apply_diacritics_to_phys33(denormalize_m33(seed_hit), apply_sym)
            r_base_info = api["_classify_ipa_for_diacritics"](api["strip_ipa_diacritics"](recompose_sym))
            if bool(r_base_info.get("is_nasal")) and ("\u0325" in _unicodedata.normalize("NFD", recompose_sym) or "\u030a" in _unicodedata.normalize("NFD", recompose_sym)):
                phys33[6] = max(float(phys33[6]), 0.82)
                phys33[7] = max(float(phys33[7]), 0.85)
                phys33[20] = max(float(phys33[20]), 1060.0)
                phys33[21] = 0.130
                phys33[22] = 0.135
                phys33[23] = 0.072
                phys33[25] = -0.06
                phys33[30] = max(float(phys33[30]), 0.72)
                phys33[31] = -0.18
            elif recompose_sym in ("tʃ̺", "ʃ̺"):
                phys33[25] = min(float(phys33[25]), -0.04)
            return normalize_m33(phys33)
    direct_hit: Optional[np.ndarray] = None
    if s_raw in poses:
        direct_hit = poses[s_raw].copy()
    elif s_nfc in poses:
        direct_hit = poses[s_nfc].copy()
    elif s_clean in poses:
        direct_hit = poses[s_clean].copy()
    else:
        aliased = _M33_LOOKUP_ALIASES.get(s_clean)
        if aliased and aliased in poses:
            direct_hit = poses[aliased].copy()
    if direct_hit is not None and not is_closure:
        if not is_aspiration:
            s_nfd = _unicodedata.normalize("NFD", api["canonicalize_affricate_ipa"](s_clean))
            if not any(ch in _DIRECT_CAL_CHARS_NFD for ch in s_nfd):
                return direct_hit
            val_d = api["validate_ipa_diacritics"](s_nfd)
            ignored_d = set(val_d["ignored_diacritics"])  # type: ignore[arg-type]
            base_info_d = api["_classify_ipa_for_diacritics"](str(val_d["base"]))

            def _act_d(ch: str) -> bool:
                return (ch in s_nfd) and (ch not in ignored_d)

            phys33 = denormalize_m33(direct_hit)
            calibrated = False
            needs_full_cal = (
                _act_d("\u0348")
                or (_act_d("ⁿ") and not _act_d("\u031a") and not _act_d("ˡ"))
                or (_act_d("ˡ") and not _act_d("\u031a") and not _act_d("ⁿ"))
            )
            if needs_full_cal:
                phys33 = apply_diacritics_to_phys33(phys33, s_nfd)
                calibrated = True
            if _act_d("\u0303") and str(base_info_d.get("kind")) == "vowel":
                phys33[6] = max(float(phys33[6]), 0.90)
                phys33[7] = max(float(phys33[7]), 0.50)
                calibrated = True
            is_voiced_asp = _act_d("ʰ") and bool(base_info_d.get("voiced")) and bool(base_info_d.get("is_plosive_or_affric"))
            if (_act_d("\u0324") or _act_d("ʱ") or is_voiced_asp) and not needs_full_cal:
                src_cal = apply_diacritics_to_phys33(phys33, s_nfd)
                phys33[20:33] = src_cal[20:33]
                calibrated = True
            if _act_d("\u0330") and not _act_d("\u0324"):
                # Canonical bank entries for creaky vowels (e.g. a̰, ḛ, o̰) carry near-modal DP (~0.01) from corpus medians;
                # keep their 20D supraglottal tract geometry while aligning the 13D glottal source with calibrated VoiceMixer `creaky`.
                phys33[20:33] = _CALIBRATED_CREAKY_SOURCE13
                calibrated = True
            if calibrated:
                return normalize_m33(phys33)
        elif va_info is not None:
            phys33 = denormalize_m33(direct_hit)
            phys33[20:33] = _CALIBRATED_VOICED_ASP_SOURCE13
            phys33[19] = float(phys33[19]) - 0.12
            return normalize_m33(np.clip(phys33, M33_MIN, M33_MAX).astype(np.float32))
        return direct_hit

    # Fricativized vowels (tie-bar `i͡ʝ`/`i͡ʑ` or fricative superscript `iᶨ`/`iᶽ`/`yᶽ`/`uᵛ`/`iᶻ`):
    # blend homorganic/secondary fricative constriction & voiced aerodynamic turbulence while preserving vowel formants.
    fv_hit = api["parse_fricativized_vowel"](s_raw)
    if fv_hit is not None:
        v_part, f_part, fw = fv_hit
        # Lenited voiced non-sibilant fricatives (ʝ, v, ð, ɣ, β) have approximant-wide corpus medians;
        # use their voiceless homorganic cognate for oral constriction geometry while retaining voiced glottis.
        _cog_map = {"ʝ": "ç", "v": "f", "ð": "θ", "ɣ": "x", "β": "ɸ"}
        f_tract_sym = _cog_map.get(f_part, f_part)
        used_cog = f_tract_sym != f_part
        p_v = lookup_canonical_m33_pose_norm(bank, v_part, is_closure=False, is_aspiration=False)
        p_f = lookup_canonical_m33_pose_norm(bank, f_part, is_closure=False, is_aspiration=False)
        p_ft = lookup_canonical_m33_pose_norm(bank, f_tract_sym, is_closure=False, is_aspiration=False) if used_cog else p_f
        phys_v = denormalize_m33(p_v)
        phys_f = denormalize_m33(p_f)
        phys_ft = denormalize_m33(p_ft)
        alpha = float(fw)  # 0.48 tie-bar, 0.40 superscript
        w_f20 = compute_m33_organ_mask_20(f_part)
        tract_alpha = (0.34 if alpha < 0.45 else 0.44) if used_cog else alpha
        alpha_20 = np.where(w_f20 >= np.float32(0.70), np.float32(min(0.62, tract_alpha + 0.14)), np.float32(tract_alpha))
        out_phys = phys_v.copy()
        out_phys[:20] = (np.float32(1.0) - alpha_20) * phys_v[:20] + alpha_20 * phys_ft[:20]
        # Labiodental fricativized vowels (uᵛ/yᵛ): keep lip aperture in V5's audible labiodental regime
        # (over-closing LD below 0.25 collapses V5 noise into plain rounded [u]) while slightly retracting LP.
        if f_part in ("v", "f"):
            out_phys[4] = min(float(out_phys[4]), -0.12)
            out_phys[5] = float(np.clip(max(float(out_phys[5]), 0.40 if alpha >= 0.45 else 0.36), 0.34, 0.50))
        # Keep velum closed unless vowel is explicitly nasalized
        if "\u0303" not in _unicodedata.normalize("NFD", v_part):
            out_phys[7] = min(float(phys_v[7]), float(phys_f[7]))
        # Source 13D: preserve strong vowel harmonics while injecting clear voiced frication safely below female PR cliff
        v_nfd = _unicodedata.normalize("NFD", v_part)
        v_devoiced = ("\u0325" in v_nfd) or ("\u030a" in v_nfd)
        out_phys[20] = float(np.clip(max(float(phys_v[20]), 940.0 + 100.0 * alpha), 700.0, 1020.0))
        if v_devoiced:
            out_phys[25] = min(float(phys_v[25]), -0.08)
            out_phys[21] = max(float(phys_v[21]), 0.115)
            out_phys[22] = max(float(phys_v[22]), 0.120)
            out_phys[23] = max(float(phys_v[23]), 0.045)
            out_phys[30] = max(float(phys_v[30]), float(phys_f[30]), 0.24)
        else:
            out_phys[25] = max(0.70, (1.0 - 0.25 * alpha) * float(phys_v[25]) + 0.25 * alpha * max(float(phys_f[25]), 0.60))
            out_phys[23] = max(float(phys_v[23]), 0.062 if f_part in ("v", "f") else (0.036 if used_cog else 0.028))
            if f_part in ("v", "f"):
                base_aspg = 0.58 if alpha >= 0.45 else 0.52
            else:
                base_aspg = (0.24 if alpha >= 0.45 else 0.18) if used_cog else (0.14 if alpha >= 0.45 else 0.10)
            out_phys[30] = max(float(phys_v[30]), base_aspg, 0.65 * float(phys_f[30]))
            out_phys[31] = 0.08 if f_part in ("v", "f") else (0.05 if used_cog else 0.5 * (float(phys_v[31]) + float(phys_f[31])))
        return normalize_m33(np.clip(out_phys, M33_MIN, M33_MAX).astype(np.float32))

    # Strip diacritics to locate base pose, then apply full 33D physical diacritic rules!
    strip_ipa_diacritics = api["strip_ipa_diacritics"]
    base = strip_ipa_diacritics(s_clean)
    base_hit = None
    if base:
        s_nfd_fb = _unicodedata.normalize("NFD", api["canonicalize_affricate_ipa"](s_clean))
        val_fb = api["validate_ipa_diacritics"](s_nfd_fb)
        ignored_fb = set(val_fb["ignored_diacritics"])  # type: ignore[arg-type]
        base_info_fb = api["_classify_ipa_for_diacritics"](base)
        has_voiceless_asp = (
            ("ʰ" in s_nfd_fb)
            and ("ʰ" not in ignored_fb)
            and (not bool(base_info_fb.get("voiced")))
        )
        asp_cand = (base + "ʰ") if has_voiceless_asp else ""
        asp_alias = _M33_LOOKUP_ALIASES.get(asp_cand, "") if asp_cand else ""

        if is_closure:
            closures = bank.get("closure_poses_norm") or {}
            if asp_cand:
                base_hit = closures.get(asp_cand)
                if base_hit is None and asp_alias:
                    base_hit = closures.get(asp_alias)
            if base_hit is None:
                base_hit = closures.get(base)
            if base_hit is None:
                base_alias = _M33_LOOKUP_ALIASES.get(base)
                if base_alias:
                    base_hit = closures.get(base_alias)
            if base_hit is None and direct_hit is not None:
                return direct_hit
        elif is_aspiration and asp_cand:
            aspirations = bank.get("aspiration_poses_norm") or {}
            base_hit = aspirations.get(asp_cand)
            if base_hit is None and asp_alias:
                base_hit = aspirations.get(asp_alias)
        if base_hit is None and asp_cand:
            base_hit = poses.get(asp_cand)
            if base_hit is None and asp_alias:
                base_hit = poses.get(asp_alias)
        if base_hit is None:
            base_hit = poses.get(base)
        if base_hit is None:
            base_alias = _M33_LOOKUP_ALIASES.get(base)
            if base_alias:
                base_hit = poses.get(base_alias)
    elif is_closure and direct_hit is not None:
        return direct_hit
    if base_hit is not None:
        if base != s_clean:
            phys33 = denormalize_m33(base_hit)
            phys33 = apply_diacritics_to_phys33(phys33, s_clean)
            if va_info is not None:
                if is_aspiration:
                    # Pure voiced-aspiration tail (including Wu-style pʱ/b̥ʱ) uses full breathy murmur source
                    phys33[20:33] = _CALIBRATED_VOICED_ASP_SOURCE13
                elif bool(va_info["is_affricate"]):
                    phys33[20:33] = _CALIBRATED_VOICED_ASP_AFFRIC_REL_SOURCE13
                else:
                    phys33[20:33] = _CALIBRATED_VOICED_ASP_SOURCE13
                phys33[19] = float(denormalize_m33(base_hit)[19]) - 0.12
            return normalize_m33(np.clip(phys33, M33_MIN, M33_MAX).astype(np.float32))
        return base_hit.copy()

    # Compose multi-limb tie-bar articulations (e.g. k͡pʷ, ɡ͡b, ŋ͡m, t͡p):
    # use Recasens DAC organ-salience weighting so heterorganic double articulations keep BOTH constrictions tight
    # instead of averaging both open by 50%.
    if "͡" in s_nfc or "͜" in s_nfc:
        limbs = [p.strip() for p in re.split(r"[͜͡]", s_nfc) if p.strip()]
        if len(limbs) == 2:
            p1 = lookup_canonical_m33_pose_norm(bank, limbs[0], is_closure=is_closure, is_aspiration=is_aspiration)
            p2 = lookup_canonical_m33_pose_norm(bank, limbs[1], is_closure=is_closure, is_aspiration=is_aspiration)
            w1 = compute_m33_organ_mask_20(limbs[0])
            w2 = compute_m33_organ_mask_20(limbs[1])
            w1_sq = w1 * w1
            w2_sq = w2 * w2
            denom = w1_sq + w2_sq + np.float32(1e-6)
            active = np.maximum(w1, w2) >= np.float32(0.40)
            a1 = np.where(active, w1_sq / denom, np.float32(0.5))
            out_n = np.empty(33, dtype=np.float32)
            out_n[:20] = a1 * p1[:20] + (np.float32(1.0) - a1) * p2[:20]
            # For glottal source 20..32: voiceless limb dominates voicing if mixed; otherwise average
            if float(p1[25]) < 0.0 and float(p2[25]) >= 0.0:
                out_n[20:] = p1[20:]
            elif float(p2[25]) < 0.0 and float(p1[25]) >= 0.0:
                out_n[20:] = p2[20:]
            else:
                out_n[20:] = np.float32(0.5) * (p1[20:] + p2[20:])
            return np.clip(out_n, -1.0, 1.0).astype(np.float32)

    # Nearest neighbor in 32-dim articulatory/phonatory feature space
    q = np.asarray(api["ipa_to_phon_features_32"](s_nfc), dtype=np.float32)
    qn = float(np.linalg.norm(q))
    if qn > 1e-5 and len(bank["syms"]) > 0:
        sims = bank["feats_unit"] @ (q / qn)
        best_sym = bank["syms"][int(np.argmax(sims))]
        best_pose = poses[best_sym].copy()
        if best_sym != s_clean and strip_ipa_diacritics(s_clean) != s_clean:
            _ipa_re = api["_IPA_DIACRITIC_RE"]
            _canon_inp = api["_canonicalize_ipa_input"]
            best_diacs = set(_ipa_re.findall(_canon_inp(best_sym)))
            missing_diacs = [
                ch for ch in _ipa_re.findall(_canon_inp(s_clean))
                if ch not in best_diacs
            ]
            if missing_diacs:
                phys33 = denormalize_m33(best_pose)
                phys33 = apply_diacritics_to_phys33(phys33, strip_ipa_diacritics(s_clean) + "".join(missing_diacs))
                return normalize_m33(phys33)
        return best_pose
    return bank["sil_pose"].copy()


def run_ipa2tract_m33_session(
    sess: Any,
    cond_m33: np.ndarray,
    x_base_33: np.ndarray,
    pin_mask_33: np.ndarray,
) -> np.ndarray:
    """Run `IPA2Tract-M33` ONNX session `(B,T,108|104)+(B,T,33)+(B,T,33) -> (B,T,33)` float32."""
    c = np.ascontiguousarray(cond_m33, dtype=np.float32)
    b = np.ascontiguousarray(x_base_33, dtype=np.float32)
    p = np.ascontiguousarray(pin_mask_33, dtype=np.float32)
    squeeze = c.ndim == 2
    if squeeze:
        c, b, p = c[None, :, :], b[None, :, :], p[None, :, :]
    in_name = "cond_108" if c.shape[-1] == 108 else "cond_104"
    get_inputs = getattr(sess, "get_inputs", None)
    if callable(get_inputs):
        in_names = [i.name for i in get_inputs()]
        if "cond_108" in in_names:
            in_name = "cond_108"
        elif "cond_104" in in_names:
            in_name = "cond_104"
    out = sess.run(["m33_norm"], {in_name: c, "x_base_33": b, "pin_mask_33": p})[0]
    out = np.clip(out.astype(np.float32), -1.0, 1.0)
    return out[0] if squeeze else out


def run_vox2tract_m33_onnx(
    wav_16k: np.ndarray,
    *,
    device: str = "cpu",
    chunk_frames: int = 200,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Invert 16 kHz mono audio into `(m33_norm, m33_phys, f0_pulse_hz, voiced_bool)` at 50 Hz."""
    paths = resolve_m33_model_paths()
    inv_path = paths["inverter"]
    if inv_path is None:
        raise FileNotFoundError("未找到 Vox2Tract-M33 ONNX 模型权重")
    sess = _require_m33_slot_session("Vox2Tract-Lite", inv_path, device)
    m33_norm, m33_phys, f0_hz, voiced, _, _ = run_vox2tract_m33_session(sess, wav_16k, chunk_frames=chunk_frames)
    return m33_norm, m33_phys, f0_hz, voiced


def extract_vox2spk_v3_onnx(wav_16k: np.ndarray, *, device: str = "cpu") -> np.ndarray:
    """Extract L2-normalized 512-dim Vox2Spk-v3 speaker embedding."""
    paths = resolve_m33_model_paths()
    spk_path = paths["speaker"]
    if spk_path is None:
        raise FileNotFoundError("未找到 Vox2Spk-v3 ONNX 模型权重")
    sess = _require_m33_slot_session("Vox2Spk-Lite", spk_path, device)
    log_mel = ofr.extract_cmn_logmel_spk(wav_16k)
    emb = sess.run(None, {"log_mel": log_mel})[0][0].astype(np.float32)
    norm = float(np.linalg.norm(emb))
    if norm > 1e-6:
        emb = emb / norm
    return np.ascontiguousarray(emb, dtype=np.float32)


def synthesize_tract2vox_m33_24k_onnx(
    m33_norm: np.ndarray,
    f0_hz: np.ndarray,
    voiced: np.ndarray,
    spk_emb: np.ndarray,
    *,
    device: str = "cpu",
    seed: int = 20261203,
) -> Tuple[np.ndarray, int]:
    """Synthesize 24 kHz audio using Tract2Vox-M33-24k ONNX + exact Glottis-NSF & 100 Hz Complex Vocos iSTFT."""
    paths = resolve_m33_model_paths()
    voc_path = paths["vocoder"]
    nsf_path = paths["vocoder_nsf"]
    if voc_path is None or nsf_path is None:
        raise FileNotFoundError("未找到 Tract2Vox-M33-24k ONNX 或 NSF 配置文件")
    sess = _require_m33_slot_session("Tract2Vox-Lite", voc_path, device)
    nsf_params = get_nsf_params(nsf_path)
    wav_24k = synthesize_tract2vox_m33_24k_session(sess, nsf_params, m33_norm, f0_hz, voiced, spk_emb, seed=seed)
    return wav_24k, SR_24K


# ---------------------------------------------------------------------------
# Optional Native VocalTractLabM33.dll Physical Synthesis (48 kHz)
# ---------------------------------------------------------------------------

_NATIVE_M33_LOCK = threading.Lock()
_NATIVE_M33_CTX: Optional[Dict[str, Any]] = None


def _ensure_g2019_speaker_local() -> Path:
    """Create a local G2019 JD2.speaker copy under `.cache/vtl-m33/` without touching read-only baselines."""
    cache_dir = REPO_ROOT / ".cache" / "vtl-m33"
    cache_dir.mkdir(parents=True, exist_ok=True)
    dst_spk = cache_dir / "JD2_g2019.speaker"
    if dst_spk.is_file() and dst_spk.stat().st_size > 1000:
        return dst_spk
    existing = M33_NATIVE_ROOT / "native_m33" / "res_g2019" / "JD2.speaker"
    if existing.is_file():
        shutil.copyfile(existing, dst_spk)
        return dst_spk
    src_spk = REPO_ROOT / "engine" / "vtl_native" / "native" / "JD2.speaker"
    tree = ET.parse(src_spk)
    root = tree.getroot()
    for gm in root.findall(".//glottis_model"):
        gm.set("selected", "1" if gm.get("type") == "Geometric glottis 2019" else "0")
    troot = root.find("vocal_tract_model/anatomy/tongue/root")
    if troot is not None:
        troot.set("automatic_calc", "0")
    tree.write(dst_spk, encoding="utf-8", xml_declaration=False)
    return dst_spk


def _get_native_m33_lib() -> Optional[Any]:
    global _NATIVE_M33_CTX
    dll_path = resolve_m33_model_paths()["native_dll"]
    if dll_path is None:
        return None
    if _NATIVE_M33_CTX is not None:
        return _NATIVE_M33_CTX["lib"]
    spk_path = _ensure_g2019_speaker_local()
    tmp = tempfile.TemporaryDirectory(prefix="voxfigura_vtl_m33_", ignore_cleanup_errors=True)
    dll_copy = Path(tmp.name) / "VocalTractLabM33.dll"
    shutil.copyfile(dll_path, dll_copy)
    lib = C.CDLL(str(dll_copy))
    D = C.POINTER(C.c_double)
    I = C.POINTER(C.c_int)
    for name, argtypes, restype in (
        ("vtlInitialize", [C.c_char_p], C.c_int),
        ("vtlClose", [], C.c_int),
        ("vtlResetTractSynthesis", [], C.c_int),
        ("vtlSynthesisAddTube", [C.c_int, D, D, D, I, C.c_double, C.c_double, C.c_double, D], C.c_int),
        ("vtlSetM33SourceControls", [C.c_double, C.c_double, C.c_double, C.c_double, C.c_uint, C.c_int], C.c_int),
    ):
        fn = getattr(lib, name)
        fn.argtypes = argtypes
        fn.restype = restype
    rc = lib.vtlInitialize(str(spk_path).encode("mbcs"))
    if rc != 0:
        raise RuntimeError(f"VocalTractLabM33 vtlInitialize failed: {rc}")
    _NATIVE_M33_CTX = {"lib": lib, "tmp": tmp}
    return lib


def synthesize_vtl_m33_physical(
    m33_phys_50hz: np.ndarray,
    f0_50hz: np.ndarray,
    *,
    dense_manager: Any,
    seed: int = 20261203,
) -> Optional[Tuple[np.ndarray, int]]:
    """Render 48 kHz physical audio from 50 Hz M33 trajectories via VocalTractLabM33.dll + dense_manager.lease."""
    if resolve_m33_model_paths()["native_dll"] is None or dense_manager is None:
        return None
    import sys as _sys
    vtl_native_dir = str(REPO_ROOT / "engine" / "vtl_native")
    if vtl_native_dir not in _sys.path:
        _sys.path.insert(0, vtl_native_dir)
    from phonetic_core.vocal_tract.engine import dp, ip

    arr50 = np.asarray(m33_phys_50hz, dtype=np.float64)
    f0_50 = np.asarray(f0_50hz, dtype=np.float64).reshape(-1)
    n50 = arr50.shape[0]
    if n50 <= 0:
        return np.zeros(0, dtype=np.float32), SR_48K

    # Upsample 50 Hz -> 200 Hz (4x)
    n200 = n50 * 4
    t50 = (np.arange(n50, dtype=np.float64) + 0.5) / 50.0
    t200 = (np.arange(n200, dtype=np.float64) + 0.5) / 200.0
    m33_200 = np.empty((n200, 33), dtype=np.float64)
    for col in range(33):
        m33_200[:, col] = np.interp(t200, t50, arr50[:, col])
    if not np.all(np.isfinite(f0_50)):
        raise ValueError("f0_50hz contains non-finite values")
    voiced_f0 = f0_50[f0_50 > 1.0]
    if voiced_f0.size > 0:
        bad_mask = (voiced_f0 < F0_NATIVE_MIN) | (voiced_f0 > F0_NATIVE_MAX)
        if np.any(bad_mask):
            bad_val = float(voiced_f0[bad_mask][0])
            raise ValueError(f"VTL M33 F0 ({bad_val:.1f} Hz) out of native range [{F0_NATIVE_MIN}, {F0_NATIVE_MAX}] Hz")
    f0_safe = np.where(f0_50 > 1.0, f0_50, 125.0)
    f0_200 = np.interp(t200, t50, f0_safe)

    with _NATIVE_M33_LOCK:
        lib = _get_native_m33_lib()
        if lib is None:
            return None
        if lib.vtlResetTractSynthesis() != 0:
            raise RuntimeError("VocalTractLabM33 vtlResetTractSynthesis failed")
        out_chunks: List[np.ndarray] = []
        with dense_manager.lease("JD2", manual_root=True, section_count=65) as eng:
            for idx in range(n200):
                row = m33_200[idx]
                tract19 = row[M33_TO_VTL19]
                lh = float(row[M33_INDEX["LH"]])
                tube = eng.prepare_tube(tract19, larynx_height=lh)
                g10 = np.ascontiguousarray(
                    np.array(
                        [
                            float(f0_200[idx]),
                            float(row[M33_INDEX["PR"]]) * 10.0,
                            float(row[M33_INDEX["XB"]]),
                            float(row[M33_INDEX["XT"]]),
                            float(row[M33_INDEX["CA"]]),
                            float(row[M33_INDEX["LAG"]]),
                            float(row[M33_INDEX["RA"]]),
                            float(row[M33_INDEX["DP"]]),
                            float(row[M33_INDEX["SKEW"]]),
                            float(row[M33_INDEX["FL"]]),
                        ],
                        dtype=np.float64,
                    )
                )
                lib.vtlSetM33SourceControls(
                    float(row[M33_INDEX["REG"]]),
                    float(row[M33_INDEX["ASP_G"]]),
                    float(row[M33_INDEX["ASP_TILT"]]),
                    float(row[M33_INDEX["SHIM"]]),
                    int(seed),
                    1 if idx == 0 else 0,
                )
                if idx == 0:
                    dummy = np.empty(1, dtype=np.float64)
                    lib.vtlSynthesisAddTube(
                        0, dp(dummy), dp(tube["lengths"]), dp(tube["areas"]), ip(tube["articulators"]),
                        float(tube["extras"][0]), float(tube["extras"][1]), float(tube["extras"][2]), dp(g10),
                    )
                buf = np.empty(STEP_200HZ_SAMPLES, dtype=np.float64)
                rc = lib.vtlSynthesisAddTube(
                    STEP_200HZ_SAMPLES, dp(buf), dp(tube["lengths"]), dp(tube["areas"]), ip(tube["articulators"]),
                    float(tube["extras"][0]), float(tube["extras"][1]), float(tube["extras"][2]), dp(g10),
                )
                if rc != 0:
                    raise RuntimeError(f"VocalTractLabM33 vtlSynthesisAddTube failed at step {idx}: {rc}")
                out_chunks.append(buf)
        wav_48k = np.concatenate(out_chunks).astype(np.float32)
        return np.ascontiguousarray(wav_48k, dtype=np.float32), SR_48K
