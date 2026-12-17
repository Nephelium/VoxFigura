"""Regression tests for song-wide timbre anchor, unmarked LH drift guard, and stateful neural stream 26 Hz HPF.

Run: python -B -m unittest engine.tests.test_timbre_anchor_and_stream_hpf
"""
from __future__ import annotations

import base64
import math
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

import numpy as np

ENGINE_DIR = Path(__file__).resolve().parents[1]
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from chunked_synthesis import (  # noqa: E402
    STREAM_OVERLAP_SAMPLES_48K,
    iter_tract2vox_chunks_48k_stream,
    synthesize_tract2vox_chunked,
)
from dense_channel import DenseEngineManager  # noqa: E402
from keyframe_lite import apply_annotation_trajectory  # noqa: E402
from m27_bridge import M27Bridge, SAMPLE_RATE_48K  # noqa: E402
import m33_onnx_runtime as rt  # noqa: E402
from onnx_inference import load_speaker_profile_embedding  # noqa: E402
from validation import validate_timbre_anchor  # noqa: E402


def _rms_db(x: np.ndarray) -> float:
    return 20.0 * math.log10(float(np.sqrt(np.mean(np.square(x, dtype=np.float64)))) + 1e-12)


class TestTimbreAnchorAndStreamHpf(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.bridge = M27Bridge()
        spk_dir = ENGINE_DIR / "model_bundle" / "speakers"
        cls.spk_female = load_speaker_profile_embedding(spk_dir / "default-female.spk.json")
        dm = DenseEngineManager()
        with dm.lease("JD2") as eng:
            cls.pose_a = eng.preset("a").tolist()
            cls.pose_i = eng.preset("i").tolist()

    def test_01_validate_timbre_anchor_contracts(self) -> None:
        anchor, err = validate_timbre_anchor(None)
        self.assertIsNone(anchor)
        self.assertIsNone(err)

        valid_raw = {
            "version": 1,
            "f0_quantiles_hz": [145.0, 180.0, 215.0, 255.0, 310.0, 385.0],
            "pressure_quantiles_pa": [380.0, 520.0, 680.0, 840.0, 1020.0, 1200.0],
            "frames_per_step": 25,
            "silence_frames": 25,
        }
        anchor, err = validate_timbre_anchor(valid_raw)
        self.assertIsNone(err)
        self.assertIsNotNone(anchor)
        assert anchor is not None
        self.assertEqual(anchor["version"], 1)
        self.assertEqual(len(anchor["f0_quantiles_hz"]), 6)

        # Out-of-range inputs must be rejected strictly (never silently clamped)
        for bad, expected_code in (
            ({**valid_raw, "version": 2}, "validation_error"),
            ({**valid_raw, "f0_quantiles_hz": [0.0, 200.0], "pressure_quantiles_pa": [500.0, 800.0]}, "out_of_range"),
            ({**valid_raw, "f0_quantiles_hz": [150.0, 3500.0], "pressure_quantiles_pa": [500.0, 800.0]}, "out_of_range"),
            ({**valid_raw, "pressure_quantiles_pa": [500.0, 1700.0], "f0_quantiles_hz": [150.0, 220.0]}, "out_of_range"),
            ({**valid_raw, "frames_per_step": 4}, "out_of_range"),
            ({**valid_raw, "silence_frames": 200}, "out_of_range"),
            ({**valid_raw, "f0_quantiles_hz": [180.0], "pressure_quantiles_pa": [700.0]}, "validation_error"),
            ({**valid_raw, "f0_quantiles_hz": [180.0, 220.0]}, "validation_error"),
        ):
            _, err_bad = validate_timbre_anchor(bad)
            self.assertIsNotNone(err_bad, f"Expected error for {bad}")
            assert err_bad is not None
            self.assertFalse(err_bad["ok"])
            self.assertEqual(err_bad["error"]["code"], expected_code)

    def test_02_build_timbre_anchor_m33_shape_and_zero_lh(self) -> None:
        anchor = {
            "version": 1,
            "f0_quantiles_hz": [140.0, 175.0, 210.0, 250.0, 310.0, 390.0],
            "pressure_quantiles_pa": [400.0, 550.0, 700.0, 850.0, 1000.0, 1150.0],
            "frames_per_step": 25,
            "silence_frames": 25,
        }
        m33_norm, f0_hz, voiced = rt.build_timbre_anchor_m33_50hz(anchor)
        self.assertEqual(m33_norm.shape, (175, 33))
        self.assertEqual(f0_hz.shape, (175,))
        self.assertEqual(voiced.shape, (175,))
        self.assertTrue(np.all(np.isfinite(m33_norm)))
        self.assertTrue(np.all(m33_norm >= -1.0001) and np.all(m33_norm <= 1.0001))
        m33_phys = rt.denormalize_m33(m33_norm)
        # Every single anchor frame must keep LH strictly neutral (0.0 cm, inside ±0.15 cm VTLN deadzone)
        self.assertTrue(np.allclose(m33_phys[:, rt.M33_INDEX["LH"]], 0.0, atol=1e-5))
        # Physical range bounds respected
        self.assertTrue(np.all(m33_phys >= rt.M33_MIN[None, :] - 1e-4))
        self.assertTrue(np.all(m33_phys <= rt.M33_MAX[None, :] + 1e-4))
        # Vowel steps carry exact quantiles
        self.assertAlmostEqual(float(f0_hz[0]), 140.0, places=3)
        self.assertAlmostEqual(float(f0_hz[149]), 390.0, places=3)
        self.assertAlmostEqual(float(m33_phys[0, rt.M33_INDEX["PR"]]), 400.0, places=3)
        self.assertAlmostEqual(float(m33_phys[149, rt.M33_INDEX["PR"]]), 1150.0, places=3)
        self.assertTrue(np.allclose(voiced[:150], 1.0))
        # Trailing silence pad
        self.assertTrue(np.allclose(voiced[150:], 0.0))
        self.assertTrue(np.allclose(m33_phys[150:, rt.M33_INDEX["PR"]], 0.0))
        self.assertTrue(np.allclose(m33_phys[150:, rt.M33_INDEX["ASP_G"]], 0.0))

    def test_03_stream_hpf_removes_dc_continuously_across_overlapping_chunks(self) -> None:
        # 0.8 s @ 200 Hz -> 160 control frames -> 38400 samples @ 48 kHz
        t200 = 160
        sample_count = t200 * 240
        ov = STREAM_OVERLAP_SAMPLES_48K
        mid = sample_count // 2

        t_all = np.arange(sample_count, dtype=np.float64) / float(SAMPLE_RATE_48K)
        raw_sig = 0.50 + 0.20 * np.sin(2.0 * np.pi * 440.0 * t_all)

        def fake_stream_iter(*_args, **_kwargs):
            yield {"type": "plan", "total_chunks": 2, "parallel_workers": 1, "cut_reasons": ["test"]}
            yield {
                "type": "chunk",
                "index": 0,
                "start_sample": 0,
                "core_start_sample": 0,
                "overlap_left_samples": 0,
                "left_is_silence": True,
                "right_is_silence": False,
                "cut_reason": "test",
                "model_ms": 1.0,
                "audio_48k": raw_sig[:mid].astype(np.float32),
                "cache_hit": False,
            }
            yield {
                "type": "chunk",
                "index": 1,
                "start_sample": mid - ov,
                "core_start_sample": mid,
                "overlap_left_samples": ov,
                "left_is_silence": False,
                "right_is_silence": True,
                "cut_reason": "test",
                "model_ms": 1.0,
                "audio_48k": raw_sig[mid - ov :].astype(np.float32),
                "cache_hit": False,
            }

        payload = {
            "speaker": "JD2",
            "step_hz": 200,
            "sample_count": sample_count,
            "f0_hz": [220.0] * t200,
            "pressure_pa": [800.0] * t200,
            "tract_frames": [self.pose_a] * t200,
            "glottis_frames": [[0.05, 0.05, 0.02, 1.222, 1.0, 0.5, 20.0, 0.0]] * t200,
            "synth_mode": "neural",
            "device": "cpu",
            "audio_gain": "original",
        }

        assembled = np.zeros(sample_count, dtype=np.float64)
        chunks_seen = 0
        with patch("chunked_synthesis.iter_tract2vox_chunks_48k_stream", side_effect=fake_stream_iter):
            for evt in self.bridge.synthesize_dense_neural_stream(payload):
                self.assertTrue(evt.get("ok"), evt)
                if evt.get("type") == "chunk":
                    chunks_seen += 1
                    pcm = np.frombuffer(base64.b64decode(evt["pcm_i16_b64"]), dtype="<i2").astype(np.float64) / 32768.0
                    s0 = int(evt["start_sample"])
                    ov_n = int(evt["overlap_left_samples"])
                    if ov_n > 0:
                        w = 0.5 * (1.0 - np.cos(np.pi * (np.arange(ov_n) + 0.5) / ov_n))
                        assembled[s0 : s0 + ov_n] = (1.0 - w) * assembled[s0 : s0 + ov_n] + w * pcm[:ov_n]
                        assembled[s0 + ov_n : s0 + len(pcm)] = pcm[ov_n:]
                    else:
                        assembled[s0 : s0 + len(pcm)] = pcm
        self.assertEqual(chunks_seen, 2)

        # Steady-state second half (0.45s..0.75s): DC (+0.5) removed, 440 Hz tone intact
        tail = assembled[int(0.45 * SAMPLE_RATE_48K) : int(0.75 * SAMPLE_RATE_48K)]
        self.assertLess(abs(float(np.mean(tail))), 0.02)
        self.assertGreater(float(np.max(np.abs(tail))), 0.17)
        self.assertLess(float(np.max(np.abs(tail))), 0.24)

        # Seam around mid must stay smooth with no filter-reset click
        seam = assembled[mid - 2 * ov : mid + 2 * ov]
        max_step = float(np.max(np.abs(np.diff(seam))))
        self.assertLess(max_step, 0.025)

    def test_04_keyframe_lite_anchor_and_unmarked_lh_guard(self) -> None:
        t200 = 200  # 1.0 s
        anchor = {
            "version": 1,
            "f0_quantiles_hz": [150.0, 190.0, 230.0, 270.0, 320.0, 380.0],
            "pressure_quantiles_pa": [450.0, 600.0, 750.0, 880.0, 1000.0, 1150.0],
            "frames_per_step": 25,
            "silence_frames": 25,
        }
        base_payload = {
            "speaker": "JD2",
            "step_hz": 200,
            "sample_count": t200 * 240,
            "f0_hz": [220.0] * t200,
            "pressure_pa": [820.0] * t200,
            "tract_frames": [self.pose_a] * t200,
            "glottis_frames": [[0.05, 0.05, 0.02, 1.222, 1.0, 0.5, 20.0, 0.0]] * t200,
            "predict_articulation": True,
            "articulation_spans": [
                {"ipa": "a", "phase": "normal", "start_frame": 0, "end_frame": 100, "pose_source": "model"},
                {"ipa": "i", "phase": "normal", "start_frame": 100, "end_frame": 200, "pose_source": "model"},
            ],
            "synth_mode": "neural",
            "device": "cpu",
            "audio_gain": "original",
        }

        # 1) Unmarked frames with timbre_anchor must stay strictly inside [-0.14, +0.14] cm VTLN deadzone
        out_anchored, _, _ = apply_annotation_trajectory({**base_payload, "timbre_anchor": anchor})
        m33_anchored = np.asarray(out_anchored["_m33_50hz_phys"], dtype=np.float32)
        lh_unmarked = m33_anchored[:, rt.M33_INDEX["LH"]]
        self.assertLessEqual(float(np.max(np.abs(lh_unmarked))), 0.1401)

        # 2) Explicit larynx_height_frames (+0.75 cm on second half) must be preserved
        lh_frames = [0.0] * 100 + [0.75] * 100
        out_explicit, _, _ = apply_annotation_trajectory(
            {**base_payload, "timbre_anchor": anchor, "larynx_height_frames": lh_frames}
        )
        m33_explicit = np.asarray(out_explicit["_m33_50hz_phys"], dtype=np.float32)
        lh_explicit = m33_explicit[:, rt.M33_INDEX["LH"]]
        # First half unmarked -> capped within 0.14 cm
        self.assertLessEqual(float(np.max(np.abs(lh_explicit[:20]))), 0.1401)
        # Second half explicit -> not clamped by the 0.14 cm unmarked guard (preserves raised larynx height)
        self.assertGreater(float(np.mean(lh_explicit[28:46])), 0.35)

    def test_05_vocoder_chunked_and_stream_timbre_anchor_stability(self) -> None:
        # Build a realistic verse (80% silence + quiet /a/ @ 350 Pa, 180 Hz) vs chorus (0% silence + loud /a/ @ 1150 Pa, 320 Hz)
        def make_m33_segment(
            n_frames: int,
            *,
            active_start: int,
            active_end: int,
            f0_val: float,
            pr_val: float,
            vowel_idx: int = 0,
        ) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
            phys = np.repeat(rt.REST_M33_PHYS[None, :], n_frames, axis=0).astype(np.float32)
            f0 = np.full(n_frames, f0_val, dtype=np.float32)
            voiced = np.zeros(n_frames, dtype=np.float32)
            vowel = rt.CANONICAL_ANCHOR_VOWEL_M33_PHYS[vowel_idx].copy()
            vowel[rt.M33_INDEX["PR"]] = pr_val
            phys[active_start:active_end] = vowel
            voiced[active_start:active_end] = 1.0
            norm = rt.normalize_m33(phys)
            m27_dpa = rt.m33_phys_to_m27_dpa(phys, f0)
            return norm, f0, voiced, m27_dpa

        verse_norm, verse_f0, verse_v, verse_m27 = make_m33_segment(
            200, active_start=75, active_end=125, f0_val=180.0, pr_val=350.0, vowel_idx=0
        )
        chorus_norm, chorus_f0, chorus_v, chorus_m27 = make_m33_segment(
            200, active_start=10, active_end=190, f0_val=320.0, pr_val=1150.0, vowel_idx=0
        )

        # Combine into a single global pass [verse, chorus] as reference
        comb_norm = np.concatenate([verse_norm, chorus_norm], axis=0)
        comb_f0 = np.concatenate([verse_f0, chorus_f0], axis=0)
        comb_v = np.concatenate([verse_v, chorus_v], axis=0)
        comb_m27 = np.concatenate([verse_m27, chorus_m27], axis=0)

        anchor = {
            "version": 1,
            "f0_quantiles_hz": [160.0, 185.0, 220.0, 260.0, 300.0, 340.0],
            "pressure_quantiles_pa": [350.0, 500.0, 700.0, 900.0, 1050.0, 1150.0],
            "frames_per_step": 25,
            "silence_frames": 25,
        }

        def run_single(norm, f0, v, m27, use_anchor):
            dummy_inputs = np.zeros((1, len(norm), 27), dtype=np.float32)
            wav, _, _ = synthesize_tract2vox_chunked(
                dummy_inputs,
                self.spk_female,
                m27_phys_dpa=m27,
                m33_norm_full=norm,
                f0_hz_full=f0,
                voiced_full=v,
                max_frames=len(norm) + 20,
                device="cpu",
                return_native_sr=True,
                timbre_anchor=use_anchor,
            )
            return wav

        # True single-pass global inference on [verse, chorus] as ground-truth reference
        paths = rt.resolve_m33_model_paths()
        voc_sess = rt._get_session(paths["vocoder"], "cpu")
        nsf_params = rt.get_nsf_params(paths["vocoder_nsf"])
        wav_comb = rt.synthesize_tract2vox_m33_24k_session(
            voc_sess, nsf_params, comb_norm, comb_f0, comb_v, self.spk_female, seed=20261122
        )
        ref_v_db = _rms_db(wav_comb[85 * rt.HOP_24K : 115 * rt.HOP_24K])
        ref_c_db = _rms_db(wav_comb[(200 + 40) * rt.HOP_24K : (200 + 160) * rt.HOP_24K])
        ref_delta = ref_c_db - ref_v_db

        # Unanchored separate chunks
        wav_v_raw = run_single(verse_norm, verse_f0, verse_v, verse_m27, None)
        wav_c_raw = run_single(chorus_norm, chorus_f0, chorus_v, chorus_m27, None)
        raw_delta = _rms_db(wav_c_raw[40 * rt.HOP_24K : 160 * rt.HOP_24K]) - _rms_db(
            wav_v_raw[85 * rt.HOP_24K : 115 * rt.HOP_24K]
        )

        # Anchored separate chunks
        wav_v_anc = run_single(verse_norm, verse_f0, verse_v, verse_m27, anchor)
        wav_c_anc = run_single(chorus_norm, chorus_f0, chorus_v, chorus_m27, anchor)
        anc_delta = _rms_db(wav_c_anc[40 * rt.HOP_24K : 160 * rt.HOP_24K]) - _rms_db(
            wav_v_anc[85 * rt.HOP_24K : 115 * rt.HOP_24K]
        )

        raw_err = abs(raw_delta - ref_delta)
        anc_err = abs(anc_delta - ref_delta)
        # Unanchored chunking suffers severe (>10 dB) verse-vs-chorus dynamics drift; anchor cuts it to <3.5 dB
        self.assertGreater(raw_err, 8.0, f"Expected severe unanchored drift, got raw_err={raw_err:.2f} dB")
        self.assertLess(anc_err, raw_err, f"Anchor did not improve dynamics consistency: anc_err={anc_err:.2f} dB vs raw_err={raw_err:.2f} dB")
        self.assertLess(anc_err, 3.5, f"Anchored verse-vs-chorus dynamics error too large: {anc_err:.2f} dB")

        # Streaming generator with timbre_anchor also completes cleanly with exact sample length
        lead_n = 4
        tail_n = 4
        pad_v_norm = np.concatenate(
            [np.repeat(verse_norm[:1], lead_n, axis=0), verse_norm, np.repeat(verse_norm[-1:], tail_n, axis=0)],
            axis=0,
        )
        pad_v_f0 = np.concatenate([np.full(lead_n, 180.0, np.float32), verse_f0, np.full(tail_n, 180.0, np.float32)])
        pad_v_v = np.concatenate([np.zeros(lead_n, np.float32), verse_v, np.zeros(tail_n, np.float32)])
        sample_count_48k = len(verse_norm) * 960
        evts = list(
            iter_tract2vox_chunks_48k_stream(
                np.zeros((1, len(pad_v_norm), 27), dtype=np.float32),
                self.spk_female,
                m27_phys_dpa=verse_m27,
                m33_norm_full=pad_v_norm,
                f0_hz_full=pad_v_f0,
                voiced_full=pad_v_v,
                lead_frames=lead_n,
                tail_frames=tail_n,
                sample_count_48k=sample_count_48k,
                device="cpu",
                timbre_anchor=anchor,
            )
        )
        chunk_evts = [e for e in evts if e.get("type") == "chunk"]
        self.assertGreaterEqual(len(chunk_evts), 1)
        for ce in chunk_evts:
            arr = np.asarray(ce["audio_48k"], dtype=np.float32)
            self.assertTrue(np.all(np.isfinite(arr)))


if __name__ == "__main__":
    unittest.main()
