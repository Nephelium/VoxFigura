"""Xu Yi 3rd-order critically damped qTA baseline & 200 Hz animation smoother for M33 (33-dim).

Pure NumPy/SciPy (zero PyTorch dependency) so training (`experiments/m33_v2/train_ipa2tract_m33.py`)
and production inference (`engine/m33_onnx_runtime.py`, `engine/keyframe_lite.py`) stay bit-exact
with zero train/inference skew.
"""
from __future__ import annotations

from typing import Dict, Optional, Tuple

import numpy as np
try:
    from scipy.signal import lfilter as _scipy_lfilter, lfilter_zi as _scipy_lfilter_zi
except Exception:  # pragma: no cover
    _scipy_lfilter = None
    _scipy_lfilter_zi = None

M33_DIM = 33

# M33 canonical indices:
#   0..19 : HX, HY, JX, JA, LP, LD, VS, VO, TCX, TCY, TTX, TTY, TBX, TBY, TS1, TS2, TS3, TRX, TRY, LH
#   20..32: PR, XB, XT, CA, LAG, RA, FL, DP, SKEW, REG, ASP_G, ASP_TILT, SHIM
M33_TAU_SEC = np.array(
    [
        0.026, 0.026, 0.026, 0.026,  # HX, HY, JX, JA (slow vocalic backdrop)
        0.022, 0.013, 0.015, 0.022,  # LP (anticipatory), LD (fast labial), VS, VO (anticipatory)
        0.026, 0.026,                # TCX, TCY (slow tongue body)
        0.013, 0.013, 0.014, 0.014,  # TTX, TTY, TBX, TBY (fast tongue tip/blade constrictors)
        0.015, 0.015, 0.015,         # TS1, TS2, TS3
        0.024, 0.024, 0.022,         # TRX, TRY, LH (tongue root & larynx height)
        0.006, 0.006, 0.006, 0.006,  # PR, XB, XT, CA (fast aerodynamic/glottal valves)
        0.020, 0.006,                # LAG (slow), RA (fast voicing valve)
        0.020, 0.020, 0.020, 0.020,  # FL, DP, SKEW, REG (voice quality timbre)
        0.006, 0.020, 0.020,         # ASP_G (fast aspiration burst), ASP_TILT, SHIM
    ],
    dtype=np.float64,
)

# High-stiffness qTA time constants during stop/affricate closures (Xu Yi qTA ballistic closure stiffness):
# Prevents slow 26 ms tongue-body tau from smoothing out 60 ms velar/bilabial/coronal closures while staying C² smooth!
M33_CLOSURE_TAU_SEC = np.array(
    [
        0.016, 0.016, 0.012, 0.010,  # HX, HY, JX, JA
        0.014, 0.006, 0.010, 0.014,  # LP, LD (fast tight lip closure), VS, VO
        0.0085, 0.0085,              # TCX, TCY (fast ballistic dorsal closure for [k/kʰ/ɡ])
        0.006, 0.006, 0.0065, 0.0065,# TTX, TTY, TBX, TBY (fast coronal/blade closure)
        0.008, 0.008, 0.008,         # TS1, TS2, TS3
        0.014, 0.014, 0.014,         # TRX, TRY, LH
        0.005, 0.005, 0.005, 0.005,  # PR, XB, XT, CA
        0.014, 0.005,                # LAG, RA
        0.014, 0.014, 0.014, 0.014,  # FL, DP, SKEW, REG
        0.005, 0.014, 0.014,         # ASP_G, ASP_TILT, SHIM
    ],
    dtype=np.float64,
)

# Extra anticipatory coarticulation lookahead (seconds) on LP (lip rounding) & VO (nasalization)
M33_EXTRA_ANTICIPATION_SEC = np.zeros(M33_DIM, dtype=np.float64)
M33_EXTRA_ANTICIPATION_SEC[4] = 0.015  # LP
M33_EXTRA_ANTICIPATION_SEC[7] = 0.015  # VO

# Tighter 200 Hz animation smoothing time constants (preserves 5 ms stop bursts while eliminating 50 Hz jerk)
M33_ANIM_TAU_SEC = np.clip(0.55 * M33_TAU_SEC, 0.004, 0.014)

_QTA3_ZOH_CACHE: Dict[Tuple[float, float], Tuple[np.ndarray, np.ndarray, np.ndarray]] = {}


def _get_qta3_zoh_coeffs(dt: float, tau: float) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Exact zero-order-hold IIR coefficients for G(s) = lam^3 / (s + lam)^3."""
    key = (float(dt), float(tau))
    cached = _QTA3_ZOH_CACHE.get(key)
    if cached is not None:
        return cached
    lam = 1.0 / max(1e-4, float(tau))
    e = float(np.exp(-lam * dt))
    ld = lam * dt
    a = np.array([1.0, -3.0 * e, 3.0 * e * e, -e * e * e], dtype=np.float64)
    s1 = 1.0 - (1.0 + ld + 0.5 * ld * ld) * e
    s2 = 1.0 - (1.0 + 2.0 * ld + 2.0 * ld * ld) * (e * e)
    s3 = 1.0 - (1.0 + 3.0 * ld + 4.5 * ld * ld) * (e * e * e)
    h1, h2, h3 = s1, s2 - s1, s3 - s2
    b1 = h1
    b2 = h2 + a[1] * h1
    b3 = h3 + a[1] * h2 + a[2] * h1
    b = np.array([0.0, b1, b2, b3], dtype=np.float64)
    zi = _scipy_lfilter_zi(b, a)
    _QTA3_ZOH_CACHE[key] = (b, a, zi)
    return b, a, zi


def qta_3rd_order_1d(col: np.ndarray, dt: float, tau: float) -> np.ndarray:
    """Exact 3rd-order critically damped Xu Yi qTA filter on a 1-D target sequence."""
    col64 = np.asarray(col, dtype=np.float64).reshape(-1)
    n = col64.shape[0]
    if n == 0:
        return np.empty(0, dtype=np.float64)
    if _scipy_lfilter is not None and _scipy_lfilter_zi is not None:
        b, a, zi = _get_qta3_zoh_coeffs(dt, tau)
        out, _ = _scipy_lfilter(b, a, col64, zi=zi * float(col64[0]))
        return out
    out = np.empty(n, dtype=np.float64)
    lam = 1.0 / max(1e-4, float(tau))
    y0 = float(col64[0])
    yp0 = 0.0
    ypp0 = 0.0
    changes = np.flatnonzero(np.abs(np.diff(col64)) > 1e-7) + 1
    bounds = np.concatenate(([0], changes, [n]))
    for i in range(len(bounds) - 1):
        a_i, b_i = int(bounds[i]), int(bounds[i + 1])
        target_val = float(col64[a_i])
        t = np.arange(b_i - a_i, dtype=np.float64) * dt
        c0 = y0 - target_val
        c1 = yp0 + lam * c0
        c2 = 0.5 * ypp0 + lam * yp0 + 0.5 * (lam ** 2) * c0
        exp_lt = np.exp(-lam * t)
        out[a_i:b_i] = target_val + (c0 + c1 * t + c2 * (t ** 2)) * exp_lt

        t_end = float(b_i - a_i) * dt
        e_end = float(np.exp(-lam * t_end))
        p_end = c0 + c1 * t_end + c2 * (t_end ** 2)
        dp_end = c1 + 2.0 * c2 * t_end
        d2p_end = 2.0 * c2
        y0 = target_val + p_end * e_end
        yp0 = (dp_end - lam * p_end) * e_end
        ypp0 = (d2p_end - 2.0 * lam * dp_end + (lam ** 2) * p_end) * e_end
    return out


def bridge_masked_targets_m33_50hz(
    targets_33: np.ndarray,
    weights_33: np.ndarray,
    *,
    anchor_thresh: float = 0.25,
) -> np.ndarray:
    """Linearly bridge unconstrained (w < anchor_thresh) spans per channel without leaking raw target."""
    tgt = np.asarray(targets_33, dtype=np.float32)
    msk = np.clip(np.asarray(weights_33, dtype=np.float32), 0.0, 1.0)
    n_frames, n_dims = tgt.shape
    if n_frames == 0:
        return tgt.copy()
    out = np.empty((n_frames, n_dims), dtype=np.float32)
    idx_all = np.arange(n_frames, dtype=np.float64)
    for d in range(n_dims):
        w = msk[:, d]
        y = tgt[:, d]
        strong = np.flatnonzero(w >= anchor_thresh)
        if strong.size == 0:
            out[:, d] = y
            continue
        bridged = np.interp(idx_all, strong.astype(np.float64), y[strong].astype(np.float64))
        soft = (w > 1e-6) & (w < anchor_thresh)
        if np.any(soft):
            blend = (w[soft] / anchor_thresh).astype(np.float64)
            bridged[soft] = (1.0 - blend) * bridged[soft] + blend * y[soft].astype(np.float64)
        out[:, d] = bridged.astype(np.float32)
    return out


def _run_grouped_qta_200hz(
    held: np.ndarray,
    tau_sec: np.ndarray,
    extra_anticipation_sec: np.ndarray,
) -> np.ndarray:
    """Vectorized C-level 3rd-order zero-lag qTA filter over `(n200, 33)` grouped by unique `(tau, shift)`."""
    n200 = held.shape[0]
    dt = 0.005
    out200 = np.empty_like(held)
    if _scipy_lfilter is not None and _scipy_lfilter_zi is not None:
        groups: Dict[Tuple[float, int], list[int]] = {}
        for d in range(M33_DIM):
            tau = float(tau_sec[d])
            ant = float(extra_anticipation_sec[d])
            shift = max(0, int(round((2.5 * tau + ant) / dt)))
            groups.setdefault((tau, shift), []).append(d)
        for (tau, shift), dims in groups.items():
            b, a, zi = _get_qta3_zoh_coeffs(dt, tau)
            sub = held[:, dims]
            if shift > 0:
                if shift < n200:
                    sub_s = np.concatenate([sub[shift:, :], np.repeat(sub[-1:, :], shift, axis=0)], axis=0)
                else:
                    sub_s = np.repeat(sub[-1:, :], n200, axis=0)
            else:
                sub_s = sub
            zi_mat = zi[:, None] * sub_s[0:1, :]
            y_sub, _ = _scipy_lfilter(b, a, sub_s, axis=0, zi=zi_mat)
            out200[:, dims] = y_sub
    else:
        for d in range(M33_DIM):
            tau = float(tau_sec[d])
            ant = float(extra_anticipation_sec[d])
            shift = max(0, int(round((2.5 * tau + ant) / dt)))
            col = held[:, d]
            if shift > 0:
                if shift < n200:
                    col_shifted = np.concatenate([col[shift:], np.full(shift, col[-1], dtype=np.float64)])
                else:
                    col_shifted = np.full(n200, col[-1], dtype=np.float64)
            else:
                col_shifted = col
            out200[:, d] = qta_3rd_order_1d(col_shifted, dt, tau)
    return out200


def compute_m33_qta_baseline_50hz(
    raw_targets_33: np.ndarray,
    organ_weights_33: Optional[np.ndarray] = None,
    *,
    is_closure_50hz: Optional[np.ndarray] = None,
    tau_sec: np.ndarray = M33_TAU_SEC,
    closure_tau_sec: np.ndarray = M33_CLOSURE_TAU_SEC,
    extra_anticipation_sec: np.ndarray = M33_EXTRA_ANTICIPATION_SEC,
) -> np.ndarray:
    """Compute organ-asynchronous zero-lag 3rd-order critically damped qTA baseline at 50 Hz.

    Upsamples internally to 200 Hz (5 ms/step) with per-organ time constant `tau_d` and
    group-delay cancellation (`2.5 * tau_d + extra_anticipation_d`), then center-samples 50 Hz.
    When `is_closure_50hz` is provided, smoothly blends higher ballistic stiffness (`closure_tau_sec`)
    across stop/affricate closures so 40–60 ms bilabial/velar closures reach tight constriction
    without losing C² kinematic smoothness.
    """
    arr = np.asarray(raw_targets_33, dtype=np.float32)
    if arr.ndim != 2 or arr.shape[1] != M33_DIM:
        raise ValueError(f"Expected (T, 33) array, got {arr.shape}")
    if organ_weights_33 is not None:
        arr = bridge_masked_targets_m33_50hz(arr, organ_weights_33)
    n50 = arr.shape[0]
    if n50 <= 1:
        return np.clip(arr, -1.0, 1.0).astype(np.float32)

    held = np.repeat(arr.astype(np.float64), 4, axis=0)
    out200 = _run_grouped_qta_200hz(held, tau_sec, extra_anticipation_sec)

    if is_closure_50hz is not None:
        cl50 = (np.asarray(is_closure_50hz).reshape(-1)[:n50] > 0.5).astype(np.float64)
        if np.any(cl50 > 0.5):
            out200_fast = _run_grouped_qta_200hz(held, closure_tau_sec, extra_anticipation_sec)
            cl200 = np.repeat(cl50, 4)
            # Smooth 15 ms (3-step) Hann collar around closure frames for C¹ blend between vocalic & ballistic stiffness
            kern = np.array([0.15, 0.25, 0.20, 0.25, 0.15], dtype=np.float64)
            cl_dil = np.maximum(cl200, np.convolve(np.pad(cl200, (2, 2), mode="edge"), kern, mode="valid"))
            w_cl = np.clip(cl_dil, 0.0, 1.0)[:, None]
            out200 = (1.0 - w_cl) * out200 + w_cl * out200_fast

    return np.clip(out200[1::4], -1.0, 1.0).astype(np.float32)


def qta_filter_m33_50_to_200(
    m33_50hz: np.ndarray,
    *,
    target_n200: Optional[int] = None,
    tau_sec: np.ndarray = M33_ANIM_TAU_SEC,
) -> np.ndarray:
    """Physiological 3rd-order critically damped qTA upsampling from 50 Hz to 200 Hz (5 ms/step).

    Eliminates piecewise-linear 50 Hz corner acceleration spikes in 2D/3D vocal tract animation
    while preserving sub-20 ms stop closure/release dynamics via zero-lag anticipation.
    """
    arr = np.asarray(m33_50hz, dtype=np.float64)
    n50, n_dims = arr.shape
    n200 = int(target_n200) if target_n200 is not None else max(1, n50 * 4)
    if n50 == 0:
        return np.zeros((0, n_dims), dtype=np.float32)
    if n50 == 1 or n200 <= 1:
        return np.repeat(arr[:1], n200, axis=0).astype(np.float32)

    t50 = (np.arange(n50, dtype=np.float64) + 0.5) * 0.02
    t200 = (np.arange(n200, dtype=np.float64) + 0.5) * 0.005
    dt = 0.005
    out200 = np.empty((n200, n_dims), dtype=np.float64)
    for d in range(n_dims):
        tau = float(tau_sec[d]) if d < len(tau_sec) else 0.010
        if tau <= 1e-4:
            out200[:, d] = np.interp(t200, t50, arr[:, d])
            continue
        # Exact sub-frame zero-phase lead: continuous 3rd-order lag (3*tau) + ZOH half-step (0.5*dt)
        col_shifted = np.interp(t200 + (3.0 * tau + 0.5 * dt), t50, arr[:, d])
        out200[:, d] = qta_3rd_order_1d(col_shifted, dt, tau)
    return out200.astype(np.float32)


M27_ANIM_TAU_SEC = np.array(
    [
        *M33_ANIM_TAU_SEC[:17].tolist(),
        0.0,     # F0 (interpolated linearly)
        0.0045,  # PR (fast aerodynamic valve)
        0.0045, 0.0045, 0.0045,  # XB, XT, CA
        0.011,   # LAG
        0.0045,  # RA (fast voicing valve)
        0.011, 0.011, 0.011,     # PS, FL, SHIM
    ],
    dtype=np.float64,
)


def qta_filter_m27_anim_50_to_200(
    m27_50hz: np.ndarray,
    *,
    target_n200: Optional[int] = None,
    tau_sec: np.ndarray = M27_ANIM_TAU_SEC,
) -> np.ndarray:
    """Organ-asynchronous 3rd-order critically damped qTA upsampling (50 -> 200 Hz) for M27 animation.

    Eliminates piecewise-linear 50 Hz corner acceleration jerks in 2D/3D vocal tract animation
    while preserving 5–10 ms stop closure/release bursts via zero-lag anticipation.
    """
    arr = np.asarray(m27_50hz, dtype=np.float64)
    n50, n_dims = arr.shape
    n200 = int(target_n200) if target_n200 is not None else max(1, n50 * 4)
    if n50 == 0:
        return np.zeros((0, n_dims), dtype=np.float64)
    if n50 == 1 or n200 <= 1:
        return np.repeat(arr[:1], n200, axis=0)

    t50 = (np.arange(n50, dtype=np.float64) + 0.5) * 0.02
    t200 = (np.arange(n200, dtype=np.float64) + 0.5) * 0.005
    dt = 0.005
    out200 = np.empty((n200, n_dims), dtype=np.float64)
    for d in range(n_dims):
        tau = float(tau_sec[d]) if d < len(tau_sec) else 0.010
        if tau <= 1e-4:
            out200[:, d] = np.interp(t200, t50, arr[:, d])
            continue
        # Exact sub-frame zero-phase lead: continuous 3rd-order lag (3*tau) + ZOH half-step (0.5*dt)
        col_shifted = np.interp(t200 + (3.0 * tau + 0.5 * dt), t50, arr[:, d])
        out200[:, d] = qta_3rd_order_1d(col_shifted, dt, tau)
    return out200
