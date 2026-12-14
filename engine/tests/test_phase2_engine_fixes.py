"""Targeted regression unit tests for Phase 2 Python engine & acoustic/ML fixes."""
from __future__ import annotations

import json
import math
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import asr_features  # noqa: E402
import asr_install  # noqa: E402
from chunked_synthesis import _BoundedBytesLRU  # noqa: E402
import ipa_materials  # noqa: E402
import ipa_recording_edits  # noqa: E402
import keyframe_lite  # noqa: E402
import m27_bridge  # noqa: E402
import m33_onnx_runtime as m33_rt  # noqa: E402
import m33_voice_morph  # noqa: E402
import onnx_guided_alignment as oga  # noqa: E402
from realtime_m27 import RealtimeM27Service  # noqa: E402
from tests.test_engine_safety import make_valid_m27_row  # noqa: E402
from validation import validate_m27_pa  # noqa: E402


class Phase2EngineFixesTest(unittest.TestCase):
    def test_validation_f0_partial_bounds_strict_positive_and_valid_json(self) -> None:
        base = make_valid_m27_row()
        low = list(base)
        low[17] = 10.0
        _, err = validate_m27_pa([low], f0_min=40.0, f0_max=None)
        self.assertIsNotNone(err)
        self.assertEqual(err["error"]["code"], "out_of_range")
        self.assertNotIn("max", err["error"]["allowed"])
        json.dumps(err, allow_nan=False)

        zero = list(base)
        zero[17] = 0.0
        _, err_zero = validate_m27_pa([zero], f0_min=None, f0_max=600.0)
        self.assertIsNotNone(err_zero)
        self.assertEqual(err_zero["error"]["code"], "out_of_range")
        self.assertTrue(err_zero["error"]["allowed"].get("exclusiveMin"))
        json.dumps(err_zero, allow_nan=False)

    def test_keyframe_lite_rejects_bool_nondict_and_invalid_trajectory_scalars(self) -> None:
        cond_bool = [[True] * 111]
        base = [[0.0] * 26]
        with self.assertRaises(ValueError):
            keyframe_lite.predict({"cond_111": cond_bool, "x_base_26": base})

        cond_ok = [[0.0] * 111]
        with self.assertRaises(ValueError):
            keyframe_lite.predict({"cond_111": cond_ok, "x_base_26": base, "organ_mask": ["bad"]})

        neutral = keyframe_lite.default_poses({"phones": [{"ipa": "a", "closure": False}]})["poses"][0]
        n = 8
        payload_base = {
            "step_hz": 200,
            "f0_hz": [135.0] * n,
            "pressure_pa": [620.0] * n,
            "tract_frames": [neutral] * n,
            "glottis_frames": [[0.04, 0.04, 0.04, 1.2, 0.0, 0.4, 0.0, 0.0]] * n,
            "articulation_spans": [{"start_frame": 0, "end_frame": n, "ipa": "a", "phase": "normal"}],
        }

        for bad_field, bad_val in (
            ("flutter", 150.0),
            ("shimmer", -5.0),
            ("manual_root_frames", [1] * n),
            ("larynx_height_frames", [2.5] * n),
        ):
            bad_payload = dict(payload_base)
            bad_payload[bad_field] = bad_val
            with self.assertRaises(keyframe_lite.AnnotationControlError):
                keyframe_lite.apply_annotation_trajectory(bad_payload)

        keyframe_lite.invalidate_pose_bank_cache()
        self.assertIsNone(keyframe_lite._CACHED_BUILTIN_M33_BANK)
        self.assertFalse(keyframe_lite._CACHED_BUILTIN_M33_CHECKED)

    def test_m33_runtime_guards_vtln_short_noise_and_no_duplicate_session(self) -> None:
        with self.assertRaises(ValueError):
            m33_rt._warp_vtln_freqs(np.array([500.0, 1000.0]), 0.0, 1.0, 1800.0)
        with self.assertRaises(ValueError):
            m33_rt._warp_vtln_freqs(np.array([500.0, 1000.0]), 1.0, -0.5, 1800.0)

        lm = np.zeros((513, 4), dtype=np.float32)
        short_noise = np.ones(100, dtype=np.float32)
        y = m33_rt.td_minphase_fir_noise_filter_np(lm, short_noise)
        self.assertEqual(y.shape, (3 * m33_rt.HOP_STFT_24K,))

        voc_path = Path(__file__).resolve().parents[1] / "model_bundle" / "models" / "Tract2Vox-Lite" / "tract2vox_lite.onnx"
        before_sessions = dict(m33_rt._SESSIONS)
        m33_rt._M33_SIG_CACHE.clear()
        self.assertTrue(m33_rt._is_m33_onnx_path(voc_path, ("m33_norm", "exc_log_mag")))
        self.assertFalse(m33_rt._is_m33_onnx_path(voc_path, ("nonexistent_input",)))
        self.assertEqual(len(m33_rt._SESSIONS), len(before_sessions))

        with patch.object(m33_rt, "resolve_m33_model_paths", return_value={"native_dll": Path("fake.dll")}):
            with self.assertRaises(ValueError):
                m33_rt.synthesize_vtl_m33_physical(
                    np.zeros((4, 33), dtype=np.float32),
                    np.array([800.0, 800.0, 800.0, 800.0], dtype=np.float32),
                    dense_manager=object(),
                )

    def test_bounded_lru_returns_isolated_copies(self) -> None:
        lru = _BoundedBytesLRU(max_entries=4, max_bytes=1024 * 1024)
        src = np.ones((2, 3), dtype=np.float32)
        lru.put("k", src)
        src.fill(99.0)
        got1 = lru.get("k")
        self.assertIsNotNone(got1)
        np.testing.assert_allclose(got1, 1.0)
        got1.fill(-7.0)
        got2 = lru.get("k")
        self.assertIsNotNone(got2)
        np.testing.assert_allclose(got2, 1.0)

    def test_m27_bridge_resynthesize_rejects_bool_reshaped_and_oob_m33(self) -> None:
        bridge = m27_bridge.M27Bridge()
        row = make_valid_m27_row()
        m33_ok = [m33_rt.M33_NEUTRAL.tolist(), m33_rt.M33_NEUTRAL.tolist()]

        bad_f0_bool = bridge.resynthesize({
            "m27_50hz_pa": [row, row],
            "m33_50hz_phys": m33_ok,
            "m33_f0_hz": [True, 140.0],
        })
        self.assertFalse(bad_f0_bool["ok"])

        bad_f0_2d = bridge.resynthesize({
            "m27_50hz_pa": [row, row],
            "m33_50hz_phys": m33_ok,
            "m33_f0_hz": [[140.0], [140.0]],
        })
        self.assertFalse(bad_f0_2d["ok"])

        bad_f0_high = bridge.resynthesize({
            "m27_50hz_pa": [row, row],
            "m33_50hz_phys": m33_ok,
            "m33_f0_hz": [4000.0, 140.0],
        })
        self.assertFalse(bad_f0_high["ok"])
        self.assertEqual(bad_f0_high["error"]["code"], "out_of_range")

        oob_m33 = [list(m33_ok[0]), list(m33_ok[1])]
        oob_m33[0][0] = 5.0
        bad_m33 = bridge.resynthesize({
            "m27_50hz_pa": [row, row],
            "m33_50hz_phys": oob_m33,
        })
        self.assertFalse(bad_m33["ok"])
        self.assertEqual(bad_m33["error"]["code"], "out_of_range")

    def test_realtime_m27_strict_booleans_and_b64_precheck(self) -> None:
        svc = RealtimeM27Service()
        res_bad_bool = svc.step({"warmup": True, "synthesize_audio": "false"})
        self.assertFalse(res_bad_bool["ok"])
        self.assertEqual(res_bad_bool["error"]["field"], "synthesize_audio")

        res_bad_geo = svc.step({"warmup": True, "include_tract_geometry": "false"})
        self.assertFalse(res_bad_geo["ok"])
        self.assertEqual(res_bad_geo["error"]["field"], "include_tract_geometry")

        huge_b64 = "A" * 200000
        res_big = svc.step({"pcm16le_base64": huge_b64})
        self.assertFalse(res_big["ok"])

    def test_asr_install_blocks_private_dns_and_unspecified(self) -> None:
        self.assertTrue(asr_install._is_private_or_local_ip("127.0.0.1"))
        self.assertTrue(asr_install._is_private_or_local_ip("0.0.0.0"))
        self.assertTrue(asr_install._is_private_or_local_ip("169.254.169.254"))
        with patch.object(asr_install.socket, "getaddrinfo", return_value=[(2, 1, 6, "", ("10.0.0.5", 0))]):
            self.assertTrue(asr_install._is_private_or_local_ip("internal.corp"))
        with patch.object(asr_install.socket, "getaddrinfo", return_value=[(2, 1, 6, "", ("93.184.216.34", 0))]):
            self.assertFalse(asr_install._is_private_or_local_ip("example.com"))

    def test_alignment_empty_nan_and_len_overflow_without_zero_ms_spans(self) -> None:
        n_f = 3
        v_sz = len(oga.ALIGN_VOCAB_V2)
        flp = np.full((n_f, v_sz), -4.0, dtype=np.float32)
        clp = np.full((n_f, v_sz), -4.0, dtype=np.float32)
        bnd = np.full((n_f, 2), 0.1, dtype=np.float32)
        sp = np.full(n_f, 0.9, dtype=np.float32)

        mode, err, phones, _, _, _ = oga.decode_guided_alignment(
            np.array([float("nan"), 0.1], dtype=np.float32),
            "hello world",
            "en",
            flp,
            clp,
            bnd,
            sp,
            strict=False,
        )
        self.assertEqual(mode, "blind")
        self.assertIsNone(err)
        self.assertEqual(phones, [])

        mode_empty, _, _, _, _, _ = oga.decode_guided_alignment(
            np.zeros(0, dtype=np.float32),
            "hello",
            "en",
            np.zeros((0, v_sz), dtype=np.float32),
            np.zeros((0, v_sz), dtype=np.float32),
            np.zeros((0, 2), dtype=np.float32),
            np.zeros(0, dtype=np.float32),
            strict=False,
        )
        self.assertEqual(mode_empty, "none")

    def test_asr_features_cache_keyed_by_params_and_ipa_materials_dt_guard(self) -> None:
        fb80 = asr_features._kaldi_mel_filterbank(sample_rate=16000, n_fft=512, num_bins=80)
        fb40 = asr_features._kaldi_mel_filterbank(sample_rate=16000, n_fft=512, num_bins=40)
        self.assertEqual(fb80.shape[0], 80)
        self.assertEqual(fb40.shape[0], 40)

        frames = [
            {"t": 0.0, "x": 1.0, "flag": True},
            {"t": 1.0, "x": 2.0, "flag": False},
        ]
        pose = ipa_materials._animation_pose(frames, [0.0, 1.0], 0.5)
        self.assertEqual(pose["x"], 1.5)
        self.assertIs(type(pose["flag"]), bool)

    def test_ipa_recording_edits_validates_audio_gain(self) -> None:
        with self.assertRaises(ipa_recording_edits.FrameEditError):
            ipa_recording_edits.render_revision(
                {"recording_id": "a", "mode": "neural", "audio_gain": "loud"},
                object(),
            )

    def test_m33_voice_morph_enforces_physical_f0_range_on_f0_pr_group(self) -> None:
        n = 10
        m33_n = np.repeat(m33_rt.normalize_m33(m33_rt.M33_NEUTRAL)[None, :], n, axis=0)
        f0_a = np.full(n, 150.0, dtype=np.float32)
        f0_b = np.full(n, 900.0, dtype=np.float32)
        v = np.ones(n, dtype=np.float32)
        spk = np.zeros(512, dtype=np.float32)
        spk[0] = 1.0
        with self.assertRaises(m33_voice_morph.F0ShiftOutOfRange):
            m33_voice_morph.apply_m33_dual_speaker_morph(
                m33_n,
                f0_a,
                v,
                m33_n,
                f0_b,
                v,
                spk_emb_a=spk,
                spk_emb_b=spk,
                group_curves={"f0_pr": [{"t": 0.0, "v": 1.0}, {"t": 1.0, "v": 1.0}]},
                output_f0_range_hz=(40.0, 600.0),
            )


if __name__ == "__main__":
    unittest.main()
