"""Regression tests for Plan A M33 fixes:
1. Rare narrow IPA consonants (`ɬ` etc.) stay in native 33D dynamic manifold (no 27D overwrite) and infer voiceless from 32D features.
2. Physical silence gate suppresses residual vocoder hiss in silence gaps of `[pʰ tʰ kʰ]`.
3. `measure_speaker_vowel_space` produces valid 4-corner acoustic anchors and caches results.
"""
from __future__ import annotations

from pathlib import Path
import sys
import unittest

import numpy as np

ENGINE_DIR = Path(__file__).resolve().parents[1]
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))


class TestPlanAM33Fixes(unittest.TestCase):
    def test_voiceless_lateral_fricative_infers_unvoiced_and_skips_legacy_27d_overwrite(self):
        from ipa_reference_library import poses
        from keyframe_lite import apply_annotation_trajectory

        vowel_a = next(p["params"] for p in poses() if p["symbol"] == "a")
        n = 112  # 560 ms @ 200 Hz
        payload = {
            "step_hz": 200,
            "speaker": "JD2",
            "synth_mode": "neural",
            "f0_hz": [165.0] * n,
            "pressure_pa": [0.0] * 12 + [900.0] * 88 + [0.0] * 12,
            "tract_frames": [vowel_a] * n,
            "glottis_frames": [[0.04, 0.04, 0.02, 1.22, 1.0, 0.5, 20.0, 0.0]] * n,
            "articulation_spans": [
                {"start_frame": 0, "end_frame": 12, "ipa": "sil", "phase": "silence"},
                # Intentionally omit `voiced` to verify 32D phonetic fallback detects voiceless `ɬ`
                {"start_frame": 12, "end_frame": 44, "ipa": "ɬ", "phase": "normal"},
                {"start_frame": 44, "end_frame": 100, "ipa": "a", "phase": "normal", "voiced": True},
                {"start_frame": 100, "end_frame": n, "ipa": "sil", "phase": "silence"},
            ],
            "reference_spans": [
                {"ipa": "ɬ", "start_smp": 12 * 240, "end_smp": 44 * 240, "position": "onset", "right_vowel": "a"},
            ],
        }
        resolved, _, info = apply_annotation_trajectory(payload)
        self.assertEqual(info["articulation_model_dims"], 33)
        m33 = resolved["_m33_50hz_phys"]
        voiced = resolved["_m33_50hz_voiced"]
        # 50 Hz frames 4..9 correspond to core of `ɬ` (200 Hz frames 16..38)
        self.assertTrue(np.all(voiced[4:9] < 0.5), f"Expected voiceless ɬ, got voiced={voiced[4:9]}")
        self.assertGreater(float(np.mean(m33[4:9, 20])), 750.0, "Expected strong oral airflow PR on ɬ")
        # Vowel `a` stays clearly voiced
        self.assertTrue(np.all(voiced[13:22] > 0.5))

    def test_silence_gate_silences_inter_stop_gaps_without_clipping_bursts(self):
        from ipa_reference_library import poses
        from keyframe_lite import apply_annotation_trajectory
        from m33_onnx_runtime import normalize_m33, synthesize_tract2vox_m33_24k_onnx
        from onnx_inference import load_speaker_profile_embedding
        from realtime_m27 import DEFAULT_TIMBRE_PROFILE

        vowel_a = next(p["params"] for p in poses() if p["symbol"] == "a")
        n = 160  # 800 ms @ 200 Hz
        pr = [0.0] * 12 + [950.0] * 24 + [0.0] * 24 + [950.0] * 24 + [0.0] * 24 + [950.0] * 24 + [0.0] * 28
        payload = {
            "step_hz": 200,
            "speaker": "JD2",
            "synth_mode": "neural",
            "f0_hz": [165.0] * n,
            "pressure_pa": pr,
            "tract_frames": [vowel_a] * n,
            "glottis_frames": [[0.04, 0.04, 0.02, 1.22, 0.0, 0.5, 20.0, 0.0]] * n,
            "articulation_spans": [
                {"start_frame": 0, "end_frame": 12, "ipa": "sil", "phase": "silence"},
                {"start_frame": 12, "end_frame": 24, "ipa": "pʰ", "phase": "closure", "voiced": False},
                {"start_frame": 24, "end_frame": 36, "ipa": "pʰ", "phase": "aspiration", "voiced": False},
                {"start_frame": 36, "end_frame": 60, "ipa": "sil", "phase": "silence"},
                {"start_frame": 60, "end_frame": 72, "ipa": "tʰ", "phase": "closure", "voiced": False},
                {"start_frame": 72, "end_frame": 84, "ipa": "tʰ", "phase": "aspiration", "voiced": False},
                {"start_frame": 84, "end_frame": 108, "ipa": "sil", "phase": "silence"},
                {"start_frame": 108, "end_frame": 120, "ipa": "kʰ", "phase": "closure", "voiced": False},
                {"start_frame": 120, "end_frame": 132, "ipa": "kʰ", "phase": "aspiration", "voiced": False},
                {"start_frame": 132, "end_frame": n, "ipa": "sil", "phase": "silence"},
            ],
        }
        resolved, _, _ = apply_annotation_trajectory(payload)
        spk = load_speaker_profile_embedding(DEFAULT_TIMBRE_PROFILE)
        wav, _ = synthesize_tract2vox_m33_24k_onnx(
            normalize_m33(resolved["_m33_50hz_phys"]),
            resolved["_m33_50hz_f0"],
            resolved["_m33_50hz_voiced"],
            spk,
        )
        # Middle of silence gap 1 (50 Hz frames 11..13 -> 220..280 ms) must be true silence (< -70 dB)
        sil_chunk = wav[11 * 480 : 13 * 480]
        sil_db = 20.0 * np.log10(float(np.sqrt(np.mean(sil_chunk ** 2) + 1e-12)))
        self.assertLess(sil_db, -70.0, f"Silence gap not cleanly gated: {sil_db:.1f} dB")
        # Each aspirated stop burst must remain clearly audible (> -45 dB)
        for name, f0_i, f1_i in (("pʰ", 6, 9), ("tʰ", 18, 21), ("kʰ", 30, 33)):
            seg = wav[f0_i * 480 : f1_i * 480]
            db = 20.0 * np.log10(float(np.sqrt(np.mean(seg ** 2) + 1e-12)))
            self.assertGreater(db, -45.0, f"{name} aspiration too weak: {db:.1f} dB")

    def test_speaker_vowel_space_returns_valid_anchors_and_caches(self):
        from realtime_m27 import RealtimeM27Service
        from vowel_response import measure_speaker_vowel_space

        rt = RealtimeM27Service()
        res1 = measure_speaker_vowel_space(None, realtime_m27=rt)
        self.assertTrue(res1["ok"])
        self.assertGreaterEqual(len(res1["anchors"]), 4)
        self.assertGreater(res1["anchors"]["i"]["f2"], res1["anchors"]["u"]["f2"])
        self.assertGreater(res1["anchors"]["ɑ"]["f1"], res1["anchors"]["i"]["f1"])
        res2 = measure_speaker_vowel_space(None, realtime_m27=rt)
        self.assertTrue(res2["cached"])


if __name__ == "__main__":
    unittest.main()
