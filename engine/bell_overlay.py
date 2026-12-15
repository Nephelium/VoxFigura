"""Raised-cosine bell overlay helpers for 19-D JD2 physical tract trajectories."""
from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from validation import (
    CONTROL_TOL,
    TRACT19_JD2_MAX,
    TRACT19_JD2_MIN,
    TRACT19_JD2_NAMES,
    out_of_range_error,
    validate_pose_target_or_delta,
    validate_scalar_range,
    validation_error,
)


def raised_cosine_bell(length: int, target_u: float = 0.5) -> np.ndarray:
    """Construct an asymmetric C1-smooth raised-cosine bell window on ``length`` frames.

    Peaks at ``1.0`` at ``target_u`` (default ``0.5``) and decays smoothly to ``0.0`` at
    segment boundaries so coarticulatory transitions at neighbors are preserved.
    """
    if length <= 0:
        return np.zeros(0, dtype=np.float64)
    if length == 1:
        return np.ones(1, dtype=np.float64)
    if length == 2:
        u0 = float(np.clip(target_u, 0.0, 1.0))
        w = np.array([1.0 - 0.5 * u0, 0.5 + 0.5 * u0], dtype=np.float64)
        return w / float(np.max(w))
    u = np.linspace(0.0, 1.0, length, dtype=np.float64)
    eps = 0.5 / float(length - 1)
    u0 = float(np.clip(target_u, eps, 1.0 - eps))
    w = np.where(
        u <= u0,
        0.5 * (1.0 - np.cos(np.pi * (u / u0))),
        0.5 * (1.0 - np.cos(np.pi * ((1.0 - u) / (1.0 - u0)))),
    )
    w[0] = 0.0
    w[-1] = 0.0
    peak_idx = int(np.clip(round(float(target_u) * (length - 1)), 0, length - 1))
    if float(target_u) <= 1e-6:
        w[0] = 1.0
    elif float(target_u) >= 1.0 - 1e-6:
        w[-1] = 1.0
    else:
        peak_idx = int(np.clip(round(u0 * (length - 1)), 1, length - 2))
        if w[peak_idx] > 1e-8:
            w = np.minimum(1.0, w / float(w[peak_idx]))
        w[peak_idx] = 1.0
    return w


def apply_keyframe_bell_overlays_tract19(
    tract_arr: np.ndarray,
    spans: List[Dict[str, Any]],
    *,
    field_prefix: str = "articulation_spans",
) -> Tuple[Optional[np.ndarray], Optional[Dict[str, Any]]]:
    """Superimpose raised-cosine target_params / pose_delta onto a reference (T, 19) JD2 trajectory."""
    out = np.asarray(tract_arr, dtype=np.float64).copy()
    size = len(out)
    for idx, span in enumerate(spans):
        if not isinstance(span, dict):
            continue
        tgt_raw = span.get("target_params")
        dlt_raw = span.get("pose_delta") if span.get("pose_delta") is not None else span.get("pose_deltas")
        if tgt_raw is None and dlt_raw is None:
            continue
        a, b = span.get("start_frame"), span.get("end_frame")
        if type(a) is not int or type(b) is not int or not 0 <= a < b <= size:
            return None, validation_error(f"{field_prefix}[{idx}]", "微调音段帧区间 [start_frame, end_frame) 无效")
        u_raw = span.get("target_u", 0.5)
        err = validate_scalar_range(f"{field_prefix}[{idx}].target_u", u_raw, 0.0, 1.0, "ratio")
        if err:
            return None, err
        parsed, err = validate_pose_target_or_delta(tgt_raw, dlt_raw, field_prefix=f"{field_prefix}[{idx}]")
        if err:
            return None, err
        assert parsed is not None
        seg_len = b - a
        u0 = float(u_raw)
        bell = raised_cosine_bell(seg_len, u0)
        peak_rel = int(np.argmax(bell))
        peak_abs = a + peak_rel
        delta19 = np.zeros(19, dtype=np.float64)
        for col, val in parsed["t19_target"].items():
            delta19[col] = val - float(out[peak_abs, col])
        for col, dval in parsed["t19_delta"].items():
            delta19[col] += dval
            peak_val = float(out[peak_abs, col]) + delta19[col]
            lo, hi = float(TRACT19_JD2_MIN[col]), float(TRACT19_JD2_MAX[col])
            if peak_val < lo - CONTROL_TOL or peak_val > hi + CONTROL_TOL:
                return None, out_of_range_error(
                    f"{field_prefix}[{idx}].pose_delta[{TRACT19_JD2_NAMES[col]}]",
                    round(peak_val, 5),
                    lo,
                    hi,
                    "vtl",
                    f"微调峰值帧 {TRACT19_JD2_NAMES[col]} ({peak_val:.4f}) 超出合法范围 [{lo}, {hi}]",
                )
        out[a:b] = np.clip(out[a:b] + bell[:, None] * delta19[None, :], TRACT19_JD2_MIN, TRACT19_JD2_MAX)
    return out, None
