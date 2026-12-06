"""Regression tests for M33 wideband high-F0 (> 600 Hz) & ultra-low creak (< 80 Hz) synthesis extensions."""
from __future__ import annotations

import math
from pathlib import Path
import sys
import unittest

import numpy as np

ENGINE_DIR = Path(__file__).resolve().parents[1]
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from dense_channel import DenseEngineManager  # noqa: E402
from keyframe_lite import apply_annotation_trajectory  # noqa: E402
import m33_onnx_runtime as rt  # noqa: E402
from onnx_inference import load_speaker_profile_embedding  # noqa: E402


def _measure_hnr_and_peak_f0_24k(wav_24k: np.ndarray, target_f0: float) -> tuple[float, float]:
    seg = np.asarray(wav_24k[int(0.14 * rt.SR_24K) : int(0.46 * rt.SR_24K)], dtype=np.float64)
    spec = np.abs(np.fft.rfft((seg - seg.mean()) * np.hanning(len(seg)), n=16384)) ** 2
    fr = np.fft.rfftfreq(16384, 1.0 / float(rt.SR_24K))
    in_band = fr <= 11500.0
    hm = np.zeros_like(fr, dtype=bool)
    for k in range(1, int(11500.0 / target_f0) + 1):
        bw_k = min(0.28 * target_f0, max(28.0, k * target_f0 * 0.032))
        hm |= np.abs(fr - k * target_f0) <= bw_k
    hnr_db = 10.0 * math.log10((float(spec[hm & in_band].sum()) + 1e-15) / (float(spec[(~hm) & in_band].sum()) + 1e-15))
    h1_mask = (fr >= target_f0 * 0.85) & (fr <= target_f0 * 1.15)
    h1_idx = np.flatnonzero(h1_mask)
    peak_f0 = float(fr[h1_idx[int(np.argmax(spec[h1_idx]))]])
    return hnr_db, peak_f0


class _CountingSession:
    """Wraps an ONNX InferenceSession to assert the 80..600 Hz fast path executes exactly 1 run."""

    def __init__(self, inner):
        self._inner = inner
        self.calls = 0

    def run(self, *args, **kwargs):
        self.calls += 1
        return self._inner.run(*args, **kwargs)

    def get_outputs(self):
        return self._inner.get_outputs()


class TestWidebandF0Synthesis(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        paths = rt.resolve_m33_model_paths()
        cls.sess = rt._get_session(paths["vocoder"], "cpu")
        cls.nsf = rt.get_nsf_params(paths["vocoder_nsf"])
        spk_dir = ENGINE_DIR / "model_bundle" / "speakers"
        cls.spk_female = load_speaker_profile_embedding(spk_dir / "default-female.spk.json")
        cls.spk_male = load_speaker_profile_embedding(spk_dir / "default-male.spk.json")
        dm = DenseEngineManager()
        with dm.lease("JD2") as eng:
            cls.pose_a = eng.preset("a").tolist()
            cls.pose_i = eng.preset("i").tolist()

    def _build_vowel(self, ipa: str, f0_hz: float, dur_s: float = 0.60) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        pose = self.pose_i if ipa == "i" else self.pose_a
        t200 = int(round(dur_s * 200))
        payload = {
            "speaker": "JD2",
            "step_hz": 200,
            "sample_count": t200 * 240,
            "f0_hz": [float(f0_hz)] * t200,
            "pressure_pa": [820.0] * t200,
            "tract_frames": [pose] * t200,
            "glottis_frames": [[0.05, 0.05, 0.02, 1.222, 1.0, 0.5, 20.0, 0.0]] * t200,
            "predict_articulation": True,
            "articulation_spans": [{"ipa": ipa, "phase": "normal", "start_frame": 0, "end_frame": t200, "pose_source": "model"}],
            "synth_mode": "neural",
            "device": "cpu",
            "audio_gain": "original",
        }
        out, _, _ = apply_annotation_trajectory(payload)
        m_norm = rt.normalize_m33(np.asarray(out["_m33_50hz_phys"], dtype=np.float32))
        f0_50 = np.asarray(out["_m33_50hz_f0"], dtype=np.float32)
        v_50 = np.asarray(out["_m33_50hz_voiced"], dtype=np.float32)
        return m_norm, f0_50, v_50

    def test_normal_80_to_600hz_uses_untouched_single_pass_fast_path(self) -> None:
        m_norm, f0_50, v_50 = self._build_vowel("a", 240.0, dur_s=0.50)
        f0_sweep = np.linspace(85.0, 600.0, len(f0_50), dtype=np.float32)
        counter = _CountingSession(self.sess)
        wav = rt.synthesize_tract2vox_m33_24k_session(counter, self.nsf, m_norm, f0_sweep, v_50, self.spk_female, seed=42)
        self.assertEqual(counter.calls, 1)
        self.assertEqual(len(wav), len(f0_50) * rt.HOP_24K)
        self.assertTrue(np.all(np.isfinite(wav)))

    def test_high_f0_soprano_and_whistle_clear_and_in_tune_up_to_1976hz(self) -> None:
        for ipa, target_hz in (("a", 1568.0), ("a", 1975.53), ("i", 880.0), ("i", 1760.0)):
            m_norm, f0_50, v_50 = self._build_vowel(ipa, target_hz, dur_s=0.60)
            wav = rt.synthesize_tract2vox_m33_24k_session(self.sess, self.nsf, m_norm, f0_50, v_50, self.spk_female, seed=42)
            self.assertEqual(len(wav), len(f0_50) * rt.HOP_24K)
            self.assertTrue(np.all(np.isfinite(wav)))
            hnr_db, peak_f0 = _measure_hnr_and_peak_f0_24k(wav, target_hz)
            err_cents = abs(1200.0 * math.log2(max(peak_f0, 1.0) / target_hz))
            self.assertGreater(hnr_db, 24.0, f"/{ipa}/ at {target_hz} Hz HNR too low: {hnr_db:.1f} dB")
            self.assertLess(err_cents, 15.0, f"/{ipa}/ at {target_hz} Hz pitch error too high: {err_cents:.1f} cents")

    def test_ultra_low_creak_preserves_female_vs_male_upper_formant_separation(self) -> None:
        m_norm, f0_50, v_50 = self._build_vowel("a", 45.0, dur_s=0.70)
        m_phys = rt.denormalize_m33(m_norm)
        m_phys[:, rt.M33_INDEX["DP"]] = 0.45
        m_creak = rt.normalize_m33(m_phys)

        wf = rt.synthesize_tract2vox_m33_24k_session(self.sess, self.nsf, m_creak, f0_50, v_50, self.spk_female, seed=42)
        wm = rt.synthesize_tract2vox_m33_24k_session(self.sess, self.nsf, m_creak, f0_50, v_50, self.spk_male, seed=42)
        self.assertTrue(np.all(np.isfinite(wf)) and np.all(np.isfinite(wm)))

        # Measure upper-band (800..4500 Hz) mean-centered spectral envelope separation between female and male creak
        def _upper_env(sig: np.ndarray) -> np.ndarray:
            seg = sig[int(0.15 * rt.SR_24K) : int(0.55 * rt.SR_24K)].astype(np.float64)
            sp = np.abs(np.fft.rfft((seg - seg.mean()) * np.hanning(len(seg)), n=8192)) ** 2
            fr = np.fft.rfftfreq(8192, 1.0 / float(rt.SR_24K))
            lm = 0.5 * np.log(sp + 1e-12)
            cep = np.fft.irfft(lm, n=8192)
            w = np.zeros(8192)
            w[:56] = 1.0
            w[-55:] = 1.0
            env = np.fft.rfft(cep * w, n=8192).real
            sel = env[(fr >= 800.0) & (fr <= 4500.0)]
            return sel - sel.mean()

        diff_db = float(np.sqrt(np.mean((_upper_env(wf) - _upper_env(wm)) ** 2))) * 8.686
        self.assertGreater(diff_db, 2.65, f"Female vs male upper-formant separation at 45 Hz collapsed: {diff_db:.2f} dB")

    def test_mixed_ultra_low_normal_and_high_f0_in_same_slice(self) -> None:
        m_norm, f0_50, v_50 = self._build_vowel("a", 240.0, dur_s=0.90)
        n = len(f0_50)
        f0_mix = np.full(n, 220.0, dtype=np.float32)
        f0_mix[: n // 3] = 44.0
        f0_mix[(2 * n) // 3 :] = 1660.0
        wav = rt.synthesize_tract2vox_m33_24k_session(self.sess, self.nsf, m_norm, f0_mix, v_50, self.spk_female, seed=42)
        self.assertEqual(len(wav), n * rt.HOP_24K)
        self.assertTrue(np.all(np.isfinite(wav)))
        self.assertGreater(float(np.max(np.abs(wav))), 0.05)


if __name__ == "__main__":
    unittest.main()
