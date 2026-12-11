"""Unit tests for zero-retrain Fitch-Giedd two-slope VTLN and optional mel_mean_ref."""
from __future__ import annotations

import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

import numpy as np

ENGINE_DIR = Path(__file__).resolve().parents[1]
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from m33_onnx_runtime import (  # noqa: E402
    compute_m33_log_mel_mean_np,
    estimate_fitch_giedd_vtln_np,
    extract_m33_acoustic_165_np,
)


def _synth_vowel_wave(f0_hz: float = 180.0, sec: float = 0.8, sr: int = 16000) -> np.ndarray:
    t = np.arange(int(sec * sr), dtype=np.float32) / float(sr)
    wav = (
        0.45 * np.sin(2.0 * np.pi * f0_hz * t)
        + 0.25 * np.sin(2.0 * np.pi * (3.0 * f0_hz) * t)
        + 0.15 * np.sin(2.0 * np.pi * (5.0 * f0_hz) * t)
        + 0.08 * np.sin(2.0 * np.pi * (9.0 * f0_hz) * t)
    ).astype(np.float32)
    return wav


class TestFitchGieddVtln(unittest.TestCase):
    def test_identity_bit_identical_to_default(self) -> None:
        wav = _synth_vowel_wave(145.0, sec=1.0)
        base = extract_m33_acoustic_165_np(wav)
        explicit_one = extract_m33_acoustic_165_np(wav, alpha_pharynx=1.0, alpha_oral=1.0, f_break_hz=1800.0)
        self.assertEqual(base.shape, explicit_one.shape)
        self.assertTrue(np.array_equal(base, explicit_one))

    def test_auto_estimator_deadzone_monotonicity_and_creak_immunity(self) -> None:
        # 1) Adult males <= 150 Hz remain strictly unwarped
        male_f0 = np.full(40, 140.0, dtype=np.float32)
        v_all = np.ones(40, dtype=np.float32)
        m_res = estimate_fitch_giedd_vtln_np(male_f0, v_all, mode="auto")
        self.assertFalse(m_res["active"])
        self.assertEqual(m_res["alpha_pharynx"], 1.0)
        self.assertEqual(m_res["alpha_oral"], 1.0)

        # 2) Adult female ~215 Hz gets physiological two-slope alpha_pharynx < alpha_oral
        fem_f0 = np.full(40, 215.0, dtype=np.float32)
        f_res = estimate_fitch_giedd_vtln_np(fem_f0, v_all, mode="auto")
        self.assertTrue(f_res["active"])
        self.assertAlmostEqual(f_res["alpha_pharynx"], 0.86, places=4)
        self.assertAlmostEqual(f_res["alpha_oral"], 0.94, places=4)
        self.assertLess(f_res["alpha_pharynx"], f_res["alpha_oral"])

        # 3) Intermediate speaker (175 Hz) gets smooth intermediate scaling with alpha_pharynx < alpha_oral
        mid_f0 = np.full(40, 175.0, dtype=np.float32)
        mid_res = estimate_fitch_giedd_vtln_np(mid_f0, v_all, mode="auto")
        self.assertTrue(mid_res["active"])
        self.assertGreater(mid_res["alpha_pharynx"], 0.86)
        self.assertLess(mid_res["alpha_pharynx"], 1.0)
        self.assertLess(mid_res["alpha_pharynx"], mid_res["alpha_oral"])

        # 4) Phrase-final creak frames (< 65 Hz) are excluded from p60 computation
        creaky_mix = np.concatenate([np.full(15, 215.0), np.full(25, 52.0)]).astype(np.float32)
        c_res = estimate_fitch_giedd_vtln_np(creaky_mix, v_all, mode="auto")
        self.assertAlmostEqual(c_res["f0_p60_hz"], 215.0, places=1)
        self.assertAlmostEqual(c_res["alpha_pharynx"], 0.86, places=4)

    def test_mel_mean_ref_only_shifts_rel_mel_channels(self) -> None:
        short_wav = _synth_vowel_wave(210.0, sec=0.5)
        ref_wav = np.concatenate([_synth_vowel_wave(210.0, sec=0.8), _synth_vowel_wave(235.0, sec=0.8)])
        mel_ref = compute_m33_log_mel_mean_np(ref_wav, alpha_pharynx=0.86, alpha_oral=0.94)
        self.assertIsNotNone(mel_ref)
        assert mel_ref is not None
        self.assertEqual(mel_ref.shape, (80,))

        ac_self = extract_m33_acoustic_165_np(short_wav, alpha_pharynx=0.86, alpha_oral=0.94)
        ac_ref = extract_m33_acoustic_165_np(short_wav, alpha_pharynx=0.86, alpha_oral=0.94, mel_mean_ref=mel_ref)
        self.assertEqual(ac_self.shape, ac_ref.shape)
        self.assertFalse(np.allclose(ac_self[:, :, :80], ac_ref[:, :, :80]))
        # Delta log-mel + energy + band cues remain invariant when only CMVN baseline changes
        self.assertTrue(np.allclose(ac_self[:, :, 80:], ac_ref[:, :, 80:], atol=1e-6))

    def test_bridge_rejects_out_of_range_vtln_without_silent_clamping(self) -> None:
        import m27_bridge  # noqa: E402

        bridge = m27_bridge.M27Bridge()
        for bad_payload, code, field in (
            ({"anatomy_vtln_mode": "bogus"}, "validation_error", "anatomy_vtln_mode"),
            ({"anatomy_vtln_alpha_pharynx": 0.50}, "out_of_range", "anatomy_vtln_alpha_pharynx"),
            ({"anatomy_vtln_alpha_oral": 1.50}, "out_of_range", "anatomy_vtln_alpha_oral"),
            ({"anatomy_vtln_f_break_hz": 500.0}, "out_of_range", "anatomy_vtln_f_break_hz"),
        ):
            res = bridge.reconstruct({"wav_base64": "AAAA", **bad_payload})
            self.assertFalse(res["ok"])
            self.assertEqual(res["error"]["code"], code)
            self.assertEqual(res["error"]["field"], field)

    def test_analyze_waveform_isolates_warped_tract_from_unwarped_align(self) -> None:
        import onnx_inference  # noqa: E402

        captured: dict[str, np.ndarray] = {}

        class _FakeSession:
            def __init__(self, kind: str) -> None:
                self.kind = kind

        def _fake_is_vt_m33(sess) -> bool:
            return getattr(sess, "kind", "") == "vt"

        def _fake_is_va_m33(sess) -> bool:
            return getattr(sess, "kind", "") == "va"

        def _fake_run_vt(sess, wav, *, f0_hz=None, voiced=None, ac_full=None, pc_full=None, **kwargs):
            captured["vt_ac"] = np.array(ac_full, copy=True)
            n_f = len(wav) // 320
            return np.zeros((n_f, 33), dtype=np.float32), np.zeros((n_f, 33), dtype=np.float32), f0_hz, voiced, ac_full, pc_full

        def _fake_run_va(sess, ac_full, pc_full, lang="auto"):
            captured["va_ac"] = np.array(ac_full, copy=True)
            n_f = ac_full.shape[1]
            return {
                "phone_frame_logits": np.zeros((n_f, 252), dtype=np.float32),
                "phone_ctc_logits": np.zeros((n_f, 253), dtype=np.float32),
                "bnd_logits": np.zeros((n_f, 2), dtype=np.float32),
                "speech_logit": np.ones(n_f, dtype=np.float32) * 3.0,
                "lang_logits": np.zeros((n_f, 10), dtype=np.float32),
            }

        wav = _synth_vowel_wave(215.0, sec=0.5)
        n_f = len(wav) // 320
        f0 = np.full(n_f, 215.0, dtype=np.float32)
        vm = np.ones(n_f, dtype=bool)
        expected_unwarped = extract_m33_acoustic_165_np(wav)
        expected_warped = extract_m33_acoustic_165_np(wav, alpha_pharynx=0.86, alpha_oral=0.94)

        vt_fake = _FakeSession("vt")
        va_fake = _FakeSession("va")

        def _req(slot: str, device: str = "cpu"):
            return (vt_fake, "cpu") if slot == "Vox2Tract-Lite" else (va_fake, "cpu")

        with (
            patch.object(onnx_inference.LOCAL_MODEL_MANAGER, "require_session", side_effect=_req),
            patch.object(onnx_inference.LOCAL_MODEL_MANAGER, "is_enabled", return_value=True),
            patch.object(onnx_inference.LOCAL_MODEL_MANAGER, "slot_status", return_value={"source": "builtin"}),
            patch.object(onnx_inference.LOCAL_MODEL_MANAGER, "active_path", return_value=Path("fake_v2.onnx")),
            patch("m33_onnx_runtime.is_vox2tract_m33_session", side_effect=_fake_is_vt_m33),
            patch("m33_onnx_runtime.is_vox2align_m33_session", side_effect=_fake_is_va_m33),
            patch("m33_onnx_runtime.extract_m33_wide_f0_np", return_value=(f0, vm)),
            patch("m33_onnx_runtime.run_vox2tract_m33_session", side_effect=_fake_run_vt),
            patch("m33_onnx_runtime.run_vox2align_m33_session", side_effect=_fake_run_va),
            patch("m33_onnx_runtime.load_vox2align_m33_vocab", return_value={"vocab": ["sil"] * 252, "lang_names": ["auto"] * 10}),
        ):
            out, _ = onnx_inference.analyze_waveform_onnx(wav, alignment_mode="none", vtln_mode="auto")

        self.assertIn("vt_ac", captured)
        self.assertIn("va_ac", captured)
        self.assertTrue(np.allclose(captured["vt_ac"], expected_warped, atol=1e-6))
        self.assertTrue(np.allclose(captured["va_ac"], expected_unwarped, atol=1e-6))
        self.assertTrue(out["anatomy_vtln"]["active"])
        self.assertAlmostEqual(out["anatomy_vtln"]["alpha_pharynx"], 0.86, places=4)


if __name__ == "__main__":
    unittest.main()
