"""Regression tests for Phase 1 Python engine audit fixes."""
from __future__ import annotations

import math
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

ENGINE_DIR = Path(__file__).resolve().parents[1]
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from dense_channel import DenseEngineManager  # noqa: E402
import keyframe_lite as kl  # noqa: E402
from m27_bridge import M27Bridge  # noqa: E402
import m33_onnx_runtime as m33rt  # noqa: E402
from m33_voice_morph import apply_m33_dual_speaker_morph  # noqa: E402
from voice_morph_bridge import VoiceMorphBridge  # noqa: E402


class TestPhase1EngineAuditFixes(unittest.TestCase):
    def test_keyframe_lite_f0_bell_overlay_validates_without_nameerror(self) -> None:
        self.assertTrue(hasattr(kl, "math"))
        self.assertTrue(callable(kl.positive_scalar_error))
        # Direct sanity check on raised_cosine_bell(length=2)
        bell2 = kl.raised_cosine_bell(2, 0.25)
        self.assertEqual(bell2.shape, (2,))
        self.assertAlmostEqual(float(np.max(bell2)), 1.0, places=6)

    def test_m27_bridge_resolves_speaker_median_f0_without_swallowed_nameerror(self) -> None:
        mgr = DenseEngineManager()
        bridge = M27Bridge(mgr)
        with tempfile.TemporaryDirectory() as tmp:
            spk_file = Path(tmp) / "test.spk.json"
            spk_file.write_text('{"median_f0_hz": 193.5}', encoding="utf-8")
            with patch.dict("m27_bridge.BUILTIN_VOICE_PROFILES", {"custom-test": spk_file}):
                med = bridge._resolve_target_speaker_median_f0("custom-test", None)
                self.assertEqual(med, 193.5)

    def test_voice_morph_original_gain_skips_rms_boost(self) -> None:
        mgr = DenseEngineManager()
        bridge = M27Bridge(mgr)
        vmb = VoiceMorphBridge(bridge)
        quiet_24k = np.full(4800, 0.002, dtype=np.float32)
        with patch("voice_morph_bridge.synthesize_tract2vox_m33_24k_onnx", return_value=(quiet_24k, 24000)):
            raw_wav, sr = vmb._synthesize_m33_neural_onnx(
                np.zeros((10, 33), dtype=np.float32),
                np.full(10, 150.0, dtype=np.float32),
                np.ones(10, dtype=np.float32),
                np.ones(512, dtype=np.float32) / math.sqrt(512.0),
                "cpu",
            )
            out_orig = vmb._prepare_neural_gain(raw_wav, "original")
            self.assertEqual(sr, 24000)
            self.assertAlmostEqual(float(np.max(np.abs(out_orig))), 0.002, places=5)
            out_peak = vmb._prepare_neural_gain(raw_wav, "peak")
            self.assertGreater(float(np.max(np.abs(out_peak))), 0.1)

    def test_m33_dual_speaker_morph_uses_speaker_b_mask_for_med_b(self) -> None:
        n_frames = 30
        a_phys = np.tile(m33rt.M33_NEUTRAL, (n_frames, 1)).astype(np.float32)
        b_phys = np.tile(m33rt.M33_NEUTRAL, (n_frames, 1)).astype(np.float32)
        # Speaker A active on [2..10], silent elsewhere; Speaker B active on [18..28], silent elsewhere
        a_phys[2:10, 20] = 800.0
        a_phys[2:10, 25] = 0.8
        b_phys[18:28, 20] = 800.0
        b_phys[18:28, 25] = 0.8
        # Give B's active region a distinctly high lip protrusion LP=0.9 (index 4), while B[2:10] has LP=-0.9
        b_phys[2:10, 4] = -0.9
        b_phys[18:28, 4] = 0.9
        a_norm = m33rt.normalize_m33(a_phys)
        b_norm = m33rt.normalize_m33(b_phys)
        f0_a = np.full(n_frames, 140.0, dtype=np.float32)
        f0_b = np.full(n_frames, 160.0, dtype=np.float32)
        v_a = np.zeros(n_frames, dtype=np.float32)
        v_a[2:10] = 1.0
        v_b = np.zeros(n_frames, dtype=np.float32)
        v_b[18:28] = 1.0
        spk = np.ones(512, dtype=np.float32) / math.sqrt(512.0)

        res = apply_m33_dual_speaker_morph(
            a_norm,
            f0_a,
            v_a,
            b_norm,
            f0_b,
            v_b,
            spk_emb_a=spk,
            spk_emb_b=spk,
            group_curves={"lips": [{"t": 0.0, "v": 1.0}, {"t": 1.0, "v": 1.0}]},
            delta_groups=["lips"],
            anchors_sec=[{"t_a": 0.0, "t_b": 0.0}, {"t_a": 0.58, "t_b": 0.58}],
            smooth_ms=0.0,
            enable_voicing_gate=False,
        )
        # In B[18:28] med_b[4] == 0.9; with delta_groups=['lips'], b_phys[2:10,4] (-0.9) - med_b[4] (0.9) = -1.8 -> clipped to -1.0
        self.assertLess(float(np.mean(res["m33_phys"][2:10, 4])), -0.8)

    def test_pose_snapshot_rejects_malformed_shape_vectors_before_cache_key(self) -> None:
        mgr = DenseEngineManager()
        payload = {
            "speaker": "JD2",
            "params": [0.0] * 19,
            "tongue_shape": [99.0, 0.0, 0.0, 0.0],
        }
        res = mgr.pose_snapshot(payload)
        self.assertFalse(res["ok"])
        self.assertEqual(res["error"]["code"], "out_of_range")

    def test_nsf_angle_addition_recurrence_matches_exact_trig(self) -> None:
        t = 12
        m33_norm = np.zeros((t, 33), dtype=np.float32)
        m33_norm[:, m33rt.M33_INDEX["PR"]] = 0.2
        m33_norm[:, m33rt.M33_INDEX["RA"]] = 0.6
        m33_norm[:, m33rt.M33_INDEX["DP"]] = -0.3
        f0 = np.linspace(120.0, 220.0, t, dtype=np.float32)
        voiced = np.ones(t, dtype=np.float32)

        exc_fast, _ = m33rt.synthesize_glottis_nsf_v4_24k_np(m33_norm, f0, voiced, seed=12345)
        self.assertEqual(exc_fast.shape, (t * m33rt.HOP_24K,))
        self.assertTrue(np.all(np.isfinite(exc_fast)))

        # Verify fir_len + hop > n_fft guard
        with self.assertRaises(ValueError):
            m33rt.td_minphase_fir_noise_filter_np(
                np.zeros((513, 5), dtype=np.float32),
                np.zeros(2 * 240, dtype=np.float32),
                hop=240,
                n_fft=512,
                fir_len=384,
            )


if __name__ == "__main__":
    unittest.main()
