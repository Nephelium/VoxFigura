"""Extract canonical M33 14-dim phonation presets & 50 Hz curves from verified VoQS reference recordings.

Uses the latest trained Vox2Tract-M33 inversion model (default: stage4_r2_trill teacher on CPU so
ongoing GPU training is never disturbed, or `--model student` for the ONNX student) to analyze all
14 built-in VoQS reference recordings, computing:
  1. Robust median 14-dim M33 phonation vector from the middle 40% steady frames:
     [PR(Pa), XB(cm), XT(cm), CA(cm2), LAG(rad), RA, FL(%), DP, SKEW, REG, ASP_G, ASP_TILT, SHIM(%), LH(cm)]
  2. Active-span 48-point 14-dim curves for `src/data/voqs-preset-curves.ts` hover cards
  3. Structured JSON report at `engine/m33_voqs_presets.json`
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
from math import gcd
from pathlib import Path
import sys
from typing import Any, Dict, List, Tuple

import numpy as np
from scipy.signal import resample_poly
import soundfile as sf

REPO_ROOT = Path(__file__).resolve().parents[1]
ENGINE_DIR = REPO_ROOT / "engine"
M33_EXP_DIR = REPO_ROOT / "experiments" / "m33_v2"
M42_EXP_DIR = REPO_ROOT / "experiments" / "m42_smoke"
for p in (str(ENGINE_DIR), str(M33_EXP_DIR), str(M42_EXP_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import ipa_reference_library as ref_lib  # noqa: E402
import m33_onnx_runtime as rt  # noqa: E402
import onnx_frontends as ofr  # noqa: E402

VOQS_PRESET_RECORDINGS: Tuple[Tuple[str, str, str, bool], ...] = (
    # (preset_id, recording_id, display_title, is_unvoiced_span)
    ("modal",                    "main-T249",       "V · 常态浊声",       False),
    ("breathy",                  "main-T250",       "V̤ · 气声",           False),
    ("pressed",                  "main-T256",       "V͈ · 挤喉发声/紧声",  False),
    ("creaky",                   "main-T257",       "V̰ · 嘎裂声",         False),
    ("falsetto",                 "main-T253",       "F · 假声",           False),
    ("whispery",                 "main-T251",       "Ṿ · 耳语声",         False),
    ("whisper",                  "main-T252",       "W · 耳语",           True),
    ("creak",                    "supplement-S020", "C · 嘎裂",           False),
    ("whispery_creaky",          "supplement-S031", "V̰̣ · 耳语嘎裂声",     False),
    ("whispery_falsetto",        "supplement-S025", "F̣ · 耳语假声",       False),
    ("creaky_falsetto",          "supplement-S026", "F̰ · 嘎裂假声",       False),
    ("whispery_creaky_falsetto", "supplement-S033", "F̰̣ · 耳语嘎裂假声",   False),
    ("raised_larynx",            "main-T259",       "L̝ · 喉位偏高声",     False),
    ("lowered_larynx",           "main-T260",       "L̞ · 喉位偏低声",     False),
)

SOURCE14_META = [
    {"key": "PR",       "name": "声门下压",     "unit": "Pa",  "min": 0.0,   "max": 1600.0, "decimals": 0},
    {"key": "XB",       "name": "声带下缘位移", "unit": "cm",  "min": -0.05, "max": 0.30,   "decimals": 3},
    {"key": "XT",       "name": "声带上缘位移", "unit": "cm",  "min": -0.05, "max": 0.30,   "decimals": 3},
    {"key": "CA",       "name": "后声门裂面积", "unit": "cm²", "min": -0.25, "max": 0.25,   "decimals": 3},
    {"key": "LAG",      "name": "上下缘相位滞后","unit": "rad", "min": 0.0,   "max": 3.1415, "decimals": 2},
    {"key": "RA",       "name": "周期振动振幅", "unit": "",    "min": -1.0,  "max": 1.0,    "decimals": 2},
    {"key": "FL",       "name": "低频自然微颤", "unit": "%",   "min": 0.0,   "max": 100.0,  "decimals": 0},
    {"key": "DP",       "name": "规律双脉冲",   "unit": "",    "min": 0.0,   "max": 1.0,    "decimals": 2},
    {"key": "SKEW",     "name": "声门闭合偏度", "unit": "",    "min": -0.5,  "max": 0.5,    "decimals": 2},
    {"key": "REG",      "name": "声带厚薄声区", "unit": "",    "min": 0.0,   "max": 1.0,    "decimals": 2},
    {"key": "ASP_G",    "name": "气声湍流噪声", "unit": "",    "min": 0.0,   "max": 1.0,    "decimals": 2},
    {"key": "ASP_TILT", "name": "气声噪声明暗", "unit": "",    "min": -1.0,  "max": 1.0,    "decimals": 2},
    {"key": "SHIM",     "name": "随机振幅微扰", "unit": "%",   "min": 0.0,   "max": 100.0,  "decimals": 0},
    {"key": "LH",       "name": "独立喉高",     "unit": "cm",  "min": -1.0,  "max": 1.0,    "decimals": 2},
]


def _load_wav_16k(path: Path) -> np.ndarray:
    data, sr = sf.read(str(path), dtype="float32", always_2d=False)
    mono = ofr.extract_speech_mono(np.asarray(data, dtype=np.float32), int(sr))
    if int(sr) != 16000:
        g = gcd(int(sr), 16000)
        mono = resample_poly(mono, 16000 // g, int(sr) // g).astype(np.float32)
    n_frames = max(2, len(mono) // 320)
    return np.ascontiguousarray(mono[: n_frames * 320], dtype=np.float32)


def _infer_teacher_cpu(wav_16k: np.ndarray, ckpt_path: Path, cache: Dict[str, Any]) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    import torch
    import torch.nn.functional as F
    from transformers import AutoModel
    from m38_frozen_features import ENCODERS
    import train_m33_inverter as tm

    if "teacher" not in cache:
        enc_spec = ENCODERS[0]
        enc_model = AutoModel.from_pretrained(
            enc_spec.snapshot,
            local_files_only=True,
            use_safetensors=False,
            trust_remote_code=False,
            weights_only=True,
            dtype=torch.float32,
            attn_implementation="eager",
        ).requires_grad_(False).eval().to(device="cpu", dtype=torch.float32)
        receptive, stride = 1, 1
        for kernel, step in zip(enc_model.config.conv_kernel, enc_model.config.conv_stride, strict=True):
            receptive += (kernel - 1) * stride
            stride *= step
        enc_pad = (receptive - stride) // 2

        ck = torch.load(str(ckpt_path), map_location="cpu", weights_only=False)
        model = tm.Vox2TractM33Teacher(hidden=320, blocks=6, heads=8, conv_k=31, dropout=0.1).eval().to("cpu")
        model.load_state_dict(ck.get("model_state", ck.get("model", ck)), strict=True)
        cache["teacher"] = (enc_model, enc_pad, model)

    enc_model, enc_pad, model = cache["teacher"]
    f0_hz, voiced = rt.extract_m33_wide_f0_np(wav_16k)
    ac_np = rt.extract_m33_acoustic_165_np(wav_16k)
    pc_np = rt.compute_m33_pitch_cues_np(wav_16k, f0_hz, voiced)
    T = len(f0_hz)

    with torch.inference_mode():
        w = torch.from_numpy(wav_16k[None, :]).float()
        w = (w - w.mean(dim=-1, keepdim=True)) / (w.var(dim=-1, correction=0, keepdim=True) + 1e-7).sqrt()
        w_pad = F.pad(w.unsqueeze(1), (enc_pad, enc_pad), mode="reflect").squeeze(1)
        out = enc_model(w_pad, output_hidden_states=True, return_dict=True)
        layers = (*out.hidden_states[:-1], out.last_hidden_state)
        wl = torch.stack(layers, dim=1)[:, :, :T, :].float()
        ac_t = torch.from_numpy(ac_np).float()
        pc_t = torch.from_numpy(pc_np).float()
        vt = torch.ones((1, T), dtype=torch.bool)
        pred_norm, _ = model(wl, ac_t, pc_t, vt)
        m33_phys = rt.denormalize_m33(pred_norm[0].numpy())
    return m33_phys, f0_hz, voiced


def _active_span(wav_16k: np.ndarray, m33_phys: np.ndarray, voiced: np.ndarray, is_unvoiced: bool) -> Tuple[int, int]:
    n = len(m33_phys)
    # Frame RMS energy @ 50 Hz
    frames = wav_16k[: n * 320].reshape(n, 320)
    rms = np.sqrt(np.mean(frames * frames, axis=1) + 1e-12)
    rms_thr = max(float(np.percentile(rms, 90)) * 0.14, 1e-3)
    pr = m33_phys[:, rt.M33_INDEX["PR"]]

    if is_unvoiced:
        active = (rms >= rms_thr) & (pr >= 50.0)
    else:
        active = (rms >= rms_thr) & (voiced | (pr >= 120.0))
    idx = np.flatnonzero(active)
    if len(idx) < 8:
        idx = np.flatnonzero(rms >= rms_thr)
    if len(idx) < 6:
        return 0, n
    return int(idx[0]), int(idx[-1]) + 1


def _resample_48(arr_2d: np.ndarray, n_pts: int = 48) -> List[List[float]]:
    t_in = len(arr_2d)
    if t_in <= 0:
        return [[0.0] * n_pts for _ in range(arr_2d.shape[1])]
    x_src = np.linspace(0.0, 1.0, t_in)
    x_dst = np.linspace(0.0, 1.0, n_pts)
    out = []
    for c in range(arr_2d.shape[1]):
        vals = np.interp(x_dst, x_src, arr_2d[:, c].astype(np.float64))
        dec = SOURCE14_META[c]["decimals"]
        # Keep 1 extra digit on curves for smooth sparklines
        out.append([round(float(v), min(4, dec + 1)) for v in vals])
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", choices=("teacher", "student", "both"), default="teacher")
    ap.add_argument("--write", action="store_true", help="Write engine/m33_voqs_presets.json and src/data/voqs-preset-curves.ts")
    args = ap.parse_args()

    idx_by_id = {e["id"]: e for e in ref_lib.index()}
    teacher_ckpt = M33_EXP_DIR / "outputs" / "checkpoints" / "vox2tract_m33_stage4_r2_trill" / "best.pt"
    if not teacher_ckpt.is_file():
        teacher_ckpt = M33_EXP_DIR / "outputs" / "checkpoints" / "vox2tract_m33_stage4_xl" / "best.pt"
    teacher_cache: Dict[str, Any] = {}

    extracted_presets: Dict[str, Any] = {}
    curve_snapshots: Dict[str, Any] = {}

    header = f"{'preset':24s} {'rec':16s} {'F0':>5s} {'PR':>5s} {'XB':>6s} {'XT':>6s} {'CA':>6s} {'LAG':>5s} {'RA':>5s} {'FL':>4s} {'DP':>5s} {'SKEW':>6s} {'REG':>5s} {'ASPG':>5s} {'ASPT':>6s} {'SHIM':>4s} {'LH':>6s}"
    print(header)
    print("-" * len(header))

    for preset_id, rec_id, title, is_unv in VOQS_PRESET_RECORDINGS:
        entry = idx_by_id.get(rec_id)
        if entry is None:
            raise FileNotFoundError(f"Missing index.json entry: {rec_id}")
        wav_path = ref_lib.recording_path(entry)
        wav_16k = _load_wav_16k(wav_path)

        if args.model in ("teacher", "both"):
            m33_phys, f0_hz, voiced = _infer_teacher_cpu(wav_16k, teacher_ckpt, teacher_cache)
            model_tag = f"vox2tract_m33_stage4_r2_trill ({teacher_ckpt.parent.name})"
        else:
            _, m33_phys, f0_hz, voiced = rt.run_vox2tract_m33_onnx(wav_16k, device="cpu")
            model_tag = f"vox2tract_m33_lite_onnx ({rt.resolve_m33_model_paths()['inverter']})"

        i0, i1 = _active_span(wav_16k, m33_phys, voiced, is_unv)
        span_src14 = m33_phys[i0:i1, list(rt.SOURCE14_M33_INDICES)]
        span_v = voiced[i0:i1]
        span_f0 = f0_hz[i0:i1]
        m = len(span_src14)
        keep = max(1, int(round(m * 0.40)))
        c0 = (m - keep) // 2
        steady = span_src14[c0 : c0 + keep]
        steady_f0 = span_f0[c0 : c0 + keep]
        steady_v = span_v[c0 : c0 + keep]
        # For sparse-pulse creak / whispery_creaky takes where wide-F0 flags most inter-pulse gaps unvoiced,
        # extract steady median from the voiced or top-RA pulse frames so synthesized phonation stays audible.
        if (not is_unv) and (np.mean(steady_v) < 0.25):
            if int(np.sum(span_v)) >= 5:
                steady = span_src14[span_v]
                steady_f0 = span_f0[span_v]
                steady_v = span_v[span_v]
            else:
                ra_col = span_src14[:, 5]
                ra_thr = float(np.percentile(ra_col, 70))
                top_mask = ra_col >= ra_thr
                if np.any(top_mask):
                    steady = span_src14[top_mask]
                    steady_f0 = span_f0[top_mask]
                    steady_v = span_v[top_mask]
        med14 = np.median(steady, axis=0)
        med_f0 = float(np.median(steady_f0[steady_v])) if np.any(steady_v & (steady_f0 > 1.0)) else 0.0

        vals_rounded = [
            round(float(med14[c]), min(4, SOURCE14_META[c]["decimals"] + (1 if SOURCE14_META[c]["decimals"] == 0 else 0)))
            for c in range(14)
        ]
        print(
            f"{preset_id:24s} {rec_id:16s} {med_f0:5.0f} "
            f"{med14[0]:5.0f} {med14[1]:6.3f} {med14[2]:6.3f} {med14[3]:6.3f} {med14[4]:5.2f} "
            f"{med14[5]:5.2f} {med14[6]:4.0f} {med14[7]:5.2f} {med14[8]:6.2f} {med14[9]:5.2f} "
            f"{med14[10]:5.2f} {med14[11]:6.2f} {med14[12]:4.0f} {med14[13]:+6.2f}"
        )

        if args.model == "both":
            _, m33_s, f0_s, v_s = rt.run_vox2tract_m33_onnx(wav_16k, device="cpu")
            s_span = m33_s[i0:i1, list(rt.SOURCE14_M33_INDICES)]
            s_med = np.median(s_span[c0 : c0 + keep], axis=0)
            print(
                f"{'  [student_onnx]':24s} {'':16s} {'':5s} "
                f"{s_med[0]:5.0f} {s_med[1]:6.3f} {s_med[2]:6.3f} {s_med[3]:6.3f} {s_med[4]:5.2f} "
                f"{s_med[5]:5.2f} {s_med[6]:4.0f} {s_med[7]:5.2f} {s_med[8]:6.2f} {s_med[9]:5.2f} "
                f"{s_med[10]:5.2f} {s_med[11]:6.2f} {s_med[12]:4.0f} {s_med[13]:+6.2f}"
            )

        extracted_presets[preset_id] = {
            "recording_id": rec_id,
            "recording_title": title,
            "duration_sec": round(len(wav_16k) / 16000.0, 3),
            "active_frames": [i0, i1],
            "steady_frames": [i0 + c0, i0 + c0 + keep],
            "median_f0_hz": round(med_f0, 1) if med_f0 > 0 else None,
            "source14_phys_pa": vals_rounded,
            "source14_params": {rt.SOURCE14_NAMES[c]: vals_rounded[c] for c in range(14)},
        }
        curve_snapshots[preset_id] = {
            "recordingId": rec_id,
            "recordingTitle": title,
            "durationSec": round(len(wav_16k) / 16000.0, 2),
            "source14": _resample_48(span_src14, n_pts=48),
        }

    if args.write:
        json_out = ENGINE_DIR / "m33_voqs_presets.json"
        payload = {
            "schema": "voxfigura_m33_voqs_presets_v1",
            "extracted_at": datetime.now(timezone.utc).isoformat(),
            "model_source": model_tag,
            "columns": list(rt.SOURCE14_NAMES),
            "presets": extracted_presets,
        }
        json_out.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"\nWrote {json_out}")

        ts_out = REPO_ROOT / "src" / "data" / "voqs-preset-curves.ts"
        ts_lines = [
            "// Extracted from VoQS reference recordings via Vox2Tract-M33 (active utterance span, 48-point curves)",
            "// Columns (14): [PR(Pa), XB(cm), XT(cm), CA(cm²), LAG(rad), RA, FL(%), DP, SKEW, REG, ASP_G, ASP_TILT, SHIM(%), LH(cm)]",
            "",
            "export interface VoqsSourceDimMeta {",
            "  readonly key: string;",
            "  readonly name: string;",
            "  readonly unit: string;",
            "  readonly min: number;",
            "  readonly max: number;",
            "  readonly decimals: number;",
            "}",
            "",
            "export interface VoqsPresetCurveSnapshot {",
            "  recordingId: string;",
            "  recordingTitle: string;",
            "  durationSec: number;",
            "  source14: Array<Array<number | null>>;",
            "}",
            "",
            "export const VOQS_M33_SOURCE14_META: readonly VoqsSourceDimMeta[] = " + json.dumps(SOURCE14_META, indent=2, ensure_ascii=False) + " as const;",
            "",
            "export const VOQS_PRESET_CURVES: Record<string, VoqsPresetCurveSnapshot> = " + json.dumps(curve_snapshots, indent=2, ensure_ascii=False) + ";",
            "",
        ]
        ts_out.write_text("\n".join(ts_lines), encoding="utf-8")
        print(f"Wrote {ts_out}")


if __name__ == "__main__":
    main()
