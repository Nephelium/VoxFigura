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

    def test_mid_high_440_to_587hz_singing_clean_without_hoarseness(self) -> None:
        def _comb_band_db(sig: np.ndarray, target_hz: float, f_lo: float, f_hi: float) -> float:
            seg = np.asarray(sig[int(0.14 * rt.SR_24K) : int(0.46 * rt.SR_24K)], dtype=np.float64)
            spec = np.abs(np.fft.rfft((seg - seg.mean()) * np.hanning(len(seg)))) ** 2
            fr = np.fft.rfftfreq(len(seg), 1.0 / float(rt.SR_24K))
            bw = max(25.0, 0.12 * target_hz)
            hm = np.zeros_like(fr, dtype=bool)
            k = 1
            while k * target_hz < 11500.0:
                hm |= np.abs(fr - k * target_hz) <= bw
                k += 1
            bd = (fr >= f_lo) & (fr <= f_hi)
            return 10.0 * math.log10((float(spec[bd & hm].sum()) + 1e-12) / (float(spec[bd & (~hm)].sum()) + 1e-12))

        for ipa, target_hz, min_hi_db in (
            ("a", 440.0, 14.0),
            ("a", 493.88, 14.0),
            ("i", 493.88, 14.0),
            ("o", 493.88, 13.0),
            ("ɛ", 587.33, 14.0),
        ):
            m_norm, f0_50, v_50 = self._build_vowel(ipa, target_hz, dur_s=0.60)
            phys = rt.denormalize_m33(m_norm)
            mid = phys[len(phys) // 4 : (3 * len(phys)) // 4]
            self.assertLess(float(mid[:, rt.M33_INDEX["ASP_G"]].mean()), 0.08, f"/{ipa}/@{target_hz} ASP_G drifted high")
            self.assertGreater(float(mid[:, rt.M33_INDEX["RA"]].mean()), 0.78, f"/{ipa}/@{target_hz} RA collapsed")

            counter = _CountingSession(self.sess)
            wf = rt.synthesize_tract2vox_m33_24k_session(counter, self.nsf, m_norm, f0_50, v_50, self.spk_female, seed=42)
            self.assertEqual(counter.calls, 1)
            self.assertGreater(_comb_band_db(wf, target_hz, 1500.0, 8000.0), min_hi_db, f"Female /{ipa}/@{target_hz} >1.5k HNR too low")
            self.assertGreater(_comb_band_db(wf, target_hz, 200.0, 11500.0), 25.0, f"Female /{ipa}/@{target_hz} full-band HNR too low")

        # Male speaker at 493.88 Hz /a/ must also stay clean
        m_norm, f0_50, v_50 = self._build_vowel("a", 493.88, dur_s=0.60)
        wm = rt.synthesize_tract2vox_m33_24k_session(self.sess, self.nsf, m_norm, f0_50, v_50, self.spk_male, seed=42)
        self.assertGreater(_comb_band_db(wm, 493.88, 1500.0, 8000.0), 14.0)
        self.assertGreater(_comb_band_db(wm, 493.88, 200.0, 11500.0), 25.0)

    def test_normal_speech_350hz_and_voqs_locked_494hz_remain_untouched(self) -> None:
        # 1) Valley guard must be a strict no-op (same array object) for F0 <= 360 Hz
        m_norm, f0_50, v_50 = self._build_vowel("a", 350.0, dur_s=0.40)
        exc_wav, _ = rt.synthesize_glottis_nsf_v4_24k_np(m_norm, f0_50, v_50, nsf_params=self.nsf, seed=42)
        exc_spec = rt._stft_100hz_center(exc_wav, n_fft=rt.N_FFT_24K, hop=rt.HOP_STFT_24K)
        exc_lm = np.log(np.maximum(np.abs(exc_spec), np.float32(1e-5))).astype(np.float32)
        lm_dummy = np.full_like(exc_lm, -2.0)
        lm_out = rt._apply_mid_high_f0_harmonic_valley_guard_24k(lm_dummy, exc_lm, m_norm, f0_50, v_50)
        self.assertIs(lm_out, lm_dummy)

        # 2) Explicit breathy/whisper ASP_G > 0.35 at 494 Hz must also remain untouched by valley guard
        m_phys = rt.denormalize_m33(m_norm)
        m_phys[:, rt.M33_INDEX["ASP_G"]] = 0.55
        m_breathy = rt.normalize_m33(m_phys)
        f0_494 = np.full_like(f0_50, 493.88)
        lm_breathy_out = rt._apply_mid_high_f0_harmonic_valley_guard_24k(lm_dummy, exc_lm, m_breathy, f0_494, v_50)
        self.assertIs(lm_breathy_out, lm_dummy)

        # 3) Explicit phonation_locks=True at 494 Hz must skip IPA2Tract high-F0 modal override
        t200 = 80
        payload = {
            "speaker": "JD2",
            "step_hz": 200,
            "sample_count": t200 * 240,
            "f0_hz": [493.88] * t200,
            "pressure_pa": [820.0] * t200,
            "tract_frames": [self.pose_a] * t200,
            "glottis_frames": [[0.08, 0.08, 0.10, 1.222, 0.35, 0.5, 20.0, 0.0]] * t200,
            "phonation_locks": [True] * t200,
            "predict_articulation": True,
            "articulation_spans": [{"ipa": "a", "phase": "normal", "start_frame": 0, "end_frame": t200, "pose_source": "model"}],
            "synth_mode": "neural",
            "device": "cpu",
            "audio_gain": "original",
        }
        out, _, _ = apply_annotation_trajectory(payload)
        phys_locked = np.asarray(out["_m33_50hz_phys"], dtype=np.float32)
        self.assertLess(float(phys_locked[5:-5, rt.M33_INDEX["RA"]].mean()), 0.50)

    def test_mixed_494hz_and_1319hz_slice_clean_across_crossover(self) -> None:
        m_norm, f0_50, v_50 = self._build_vowel("a", 493.88, dur_s=0.90)
        n = len(f0_50)
        f0_mix = np.full(n, 493.88, dtype=np.float32)
        f0_mix[n // 2 :] = 1318.51
        wav = rt.synthesize_tract2vox_m33_24k_session(self.sess, self.nsf, m_norm, f0_mix, v_50, self.spk_female, seed=42)
        self.assertEqual(len(wav), n * rt.HOP_24K)
        self.assertTrue(np.all(np.isfinite(wav)))
        # First half (493.88 Hz inside has_high path) should also be clean
        half = wav[: len(wav) // 2]
        seg = half[int(0.10 * rt.SR_24K) : int(0.36 * rt.SR_24K)].astype(np.float64)
        spec = np.abs(np.fft.rfft((seg - seg.mean()) * np.hanning(len(seg)))) ** 2
        fr = np.fft.rfftfreq(len(seg), 1.0 / float(rt.SR_24K))
        hm = np.zeros_like(fr, dtype=bool)
        for k in range(1, 24):
            hm |= np.abs(fr - k * 493.88) <= 60.0
        bd = (fr >= 1500.0) & (fr <= 8000.0)
        hi_db = 10.0 * math.log10((float(spec[bd & hm].sum()) + 1e-12) / (float(spec[bd & (~hm)].sum()) + 1e-12))
        self.assertGreater(hi_db, 14.0)

    def test_high_f0_consonant_gates_protect_onsets_and_turbulence_while_keeping_steady_vowels_pure(self) -> None:
        n_bins = rt.N_FFT_24K // 2 + 1
        F_t = 30
        freqs = np.fft.rfftfreq(rt.N_FFT_24K, 1.0 / float(rt.SR_24K)).astype(np.float32)
        hf_mask = (freqs >= 2500.0) & (freqs <= 9000.0)

        # 1) Pure steady vowel (all voiced, low flux 0.10, quiet noise -5.5): zero consonant protection, full steadiness
        h_flux_steady = np.full(F_t, 0.10, dtype=np.float32)
        nlm_steady = np.full((n_bins, F_t), -5.5, dtype=np.float32)
        v_steady = np.ones(F_t, dtype=np.float32)
        cp_s, sw_s = rt._compute_high_f0_consonant_gates_100hz(h_flux_steady, nlm_steady, v_steady)
        self.assertTrue(np.all(cp_s == 0.0))
        self.assertTrue(np.all(sw_s == 1.0))

        # 2) Voicing onset (0..5 unvoiced, 6..29 voiced), stop-release flux spike at frame 15, sibilant turbulence at 22..24
        v_mix = np.ones(F_t, dtype=np.float32)
        v_mix[:6] = 0.0
        h_flux_mix = np.full(F_t, 0.10, dtype=np.float32)
        h_flux_mix[15] = 1.25
        nlm_mix = np.full((n_bins, F_t), -5.5, dtype=np.float32)
        nlm_mix[hf_mask, 22:25] = -2.4
        cp_m, sw_m = rt._compute_high_f0_consonant_gates_100hz(h_flux_mix, nlm_mix, v_mix)

        # Voicing onset window (frames 6..8 = 0..20 ms after onset) protected & soprano tuning delayed
        self.assertGreater(float(cp_m[6]), 0.95)
        self.assertGreater(float(cp_m[7]), 0.95)
        self.assertLess(float(sw_m[6]), 0.05)
        self.assertLess(float(sw_m[7]), 0.05)
        # Steady vowel interior (frames 11..12 & 27..29) completely decays back to full purity
        self.assertEqual(float(cp_m[12]), 0.0)
        self.assertEqual(float(sw_m[12]), 1.0)
        self.assertEqual(float(cp_m[28]), 0.0)
        self.assertEqual(float(sw_m[28]), 1.0)
        # Stop transient (frame 15) & voiced sibilant turbulence (frames 22..24) protected
        self.assertGreater(float(cp_m[15]), 0.95)
        self.assertLess(float(sw_m[15]), 0.05)
        self.assertGreater(float(cp_m[23]), 0.95)
        self.assertLess(float(sw_m[23]), 0.05)

    def test_high_f0_cv_consonants_preserve_closure_and_burst_clarity_without_vowel_hoarseness(self) -> None:
        from onnx_inference import predict_tract_area_cm2

        def _band_db(sig: np.ndarray, f_lo: float, f_hi: float) -> float:
            seg = np.asarray(sig, dtype=np.float64)
            n_fft = max(1024, 1 << (len(seg) - 1).bit_length())
            w = np.hanning(len(seg))
            sp = np.abs(np.fft.rfft((seg - seg.mean()) * w, n=n_fft)) ** 2
            fr = np.fft.rfftfreq(n_fft, 1.0 / float(rt.SR_24K))
            mask = (fr >= f_lo) & (fr <= f_hi)
            wt = np.full(len(fr), 2.0)
            wt[0] = 1.0
            wt[-1] = 1.0
            return 10.0 * math.log10(float(np.sum(sp[mask] * wt[mask])) / (n_fft * float(np.sum(w * w)) + 1e-15) + 1e-15)

        # Build high-F0 (1175 Hz D6) syllable sequence: [t̙s̙ʰe] + [d̙z̙ə] + [se]
        # 200 Hz control grid: 340 frames = 1.70 s
        spans = [
            {"ipa": "sil", "phase": "silence", "start_frame": 0, "end_frame": 16, "voiced": False, "pose_source": "model"},
            {"ipa": "t̙s̙ʰ", "phase": "closure", "start_frame": 16, "end_frame": 24, "voiced": False, "pose_source": "model"},
            {"ipa": "t̙s̙ʰ", "phase": "release", "start_frame": 24, "end_frame": 32, "voiced": False, "pose_source": "model"},
            {"ipa": "t̙s̙ʰ", "phase": "aspiration", "start_frame": 32, "end_frame": 42, "voiced": False, "pose_source": "model"},
            {"ipa": "e", "phase": "normal", "start_frame": 42, "end_frame": 122, "voiced": True, "pose_source": "model"},
            {"ipa": "d̙z̙", "phase": "closure", "start_frame": 122, "end_frame": 134, "voiced": True, "pose_source": "model"},
            {"ipa": "d̙z̙", "phase": "release", "start_frame": 134, "end_frame": 144, "voiced": True, "pose_source": "model"},
            {"ipa": "ə", "phase": "normal", "start_frame": 144, "end_frame": 224, "voiced": True, "pose_source": "model"},
            {"ipa": "s", "phase": "normal", "start_frame": 224, "end_frame": 246, "voiced": False, "pose_source": "model"},
            {"ipa": "e", "phase": "normal", "start_frame": 246, "end_frame": 326, "voiced": True, "pose_source": "model"},
            {"ipa": "sil", "phase": "silence", "start_frame": 326, "end_frame": 340, "voiced": False, "pose_source": "model"},
        ]
        t200 = 340
        pr = [0.0 if (i < 16 or i >= 326) else 860.0 for i in range(t200)]
        payload = {
            "speaker": "JD2",
            "step_hz": 200,
            "sample_count": t200 * 240,
            "f0_hz": [1174.66] * t200,
            "pressure_pa": pr,
            "tract_frames": [self.pose_a] * t200,
            "glottis_frames": [[0.05, 0.05, 0.02, 1.222, 1.0, 0.5, 20.0, 0.0]] * t200,
            "predict_articulation": True,
            "articulation_spans": spans,
            "synth_mode": "neural",
            "device": "cpu",
            "audio_gain": "original",
        }
        out, _, _ = apply_annotation_trajectory(payload)
        m_norm = rt.normalize_m33(np.asarray(out["_m33_50hz_phys"], dtype=np.float32))
        f0_50 = np.asarray(out["_m33_50hz_f0"], dtype=np.float32)
        v_50 = np.asarray(out["_m33_50hz_voiced"], dtype=np.float32)
        areas = predict_tract_area_cm2(m_norm[:, :20])

        # Cut 1: both voiceless [t̙s̙ʰ] and voiced [d̙z̙] closures maintain tight oral seal (< 0.02 cm²) at 1175 Hz
        ts_clos_area = float(np.min(areas[4:6, :4]))
        dz_clos_area = float(np.min(areas[30:34, :4]))
        self.assertLess(ts_clos_area, 0.02, f"[t̙s̙ʰ] closure loosened at 1175 Hz: {ts_clos_area:.4f} cm²")
        self.assertLess(dz_clos_area, 0.02, f"[d̙z̙] closure loosened at 1175 Hz: {dz_clos_area:.4f} cm²")

        # Cut 2+3: crisp 2.5-9 kHz obstruent burst/frication energy + pure steady high vowels
        wav = rt.synthesize_tract2vox_m33_24k_session(self.sess, self.nsf, m_norm, f0_50, v_50, self.spk_female, seed=42)
        self.assertEqual(len(wav), len(f0_50) * rt.HOP_24K)
        self.assertTrue(np.all(np.isfinite(wav)))

        sr = rt.SR_24K
        ts_rel_hf = _band_db(wav[int(0.12 * sr) : int(0.21 * sr)], 2500.0, 9000.0)
        dz_rel_hf = _band_db(wav[int(0.67 * sr) : int(0.72 * sr)], 2500.0, 9000.0)
        s_hf = _band_db(wav[int(1.12 * sr) : int(1.23 * sr)], 2500.0, 9000.0)
        self.assertGreater(ts_rel_hf, -38.0, f"1175 Hz [t̙s̙ʰ] release/aspiration too weak: {ts_rel_hf:.1f} dB")
        self.assertGreater(dz_rel_hf, -34.0, f"1175 Hz [d̙z̙] release too weak: {dz_rel_hf:.1f} dB")
        self.assertGreater(s_hf, -36.0, f"1175 Hz [s] fricative too weak: {s_hf:.1f} dB")

        # Steady vowel interior ([e] 0.30..0.55s and [ə] 0.80..1.05s) stays pure > 24 dB HNR
        for t0, t1, v_lbl in ((0.30, 0.55, "e"), (0.80, 1.05, "ə")):
            seg = wav[int(t0 * sr) : int(t1 * sr)].astype(np.float64)
            spec = np.abs(np.fft.rfft((seg - seg.mean()) * np.hanning(len(seg)), n=16384)) ** 2
            fr = np.fft.rfftfreq(16384, 1.0 / float(sr))
            hm = np.zeros_like(fr, dtype=bool)
            for k in range(1, int(11500.0 / 1174.66) + 1):
                bw_k = min(0.28 * 1174.66, max(28.0, k * 1174.66 * 0.032))
                hm |= np.abs(fr - k * 1174.66) <= bw_k
            in_b = fr <= 11500.0
            hnr = 10.0 * math.log10((float(spec[hm & in_b].sum()) + 1e-15) / (float(spec[(~hm) & in_b].sum()) + 1e-15))
            self.assertGreater(hnr, 24.0, f"Steady high vowel /{v_lbl}/ @ 1175 Hz lost purity: HNR={hnr:.1f} dB")

    def test_ipa2tract_tract_guard_respects_explicit_lh_and_keeps_below_330hz_bit_identical(self) -> None:
        import keyframe_lite as kl

        # 1) Direct identity check: <= 330 Hz or VoQS-locked > 330 Hz returns out_base untouched (1 predict_fn call)
        T = 20
        calls = [0]
        base_out = np.linspace(-0.3, 0.3, T * 33, dtype=np.float32).reshape(T, 33)

        def fake_predict(cond, x_base, pin, **kwargs):
            calls[0] += 1
            return base_out if calls[0] == 1 else np.zeros_like(base_out)

        cond = np.zeros((T, 108), dtype=np.float32)
        x_base = np.zeros((T, 33), dtype=np.float32)
        pin = np.zeros((T, 33), dtype=np.float32)
        v = np.ones(T, dtype=np.float32)

        # <= 330 Hz -> exact same object, 1 call
        out_lo = kl._predict_ipa2tract_m33_modal_guarded(fake_predict, cond, x_base, pin, np.full(T, 320.0, dtype=np.float32), v)
        self.assertIs(out_lo, base_out)
        self.assertEqual(calls[0], 1)

        # Explicit VoQS lock at 480 Hz -> exact same object, still 1 call total
        calls[0] = 0
        out_voqs = kl._predict_ipa2tract_m33_modal_guarded(
            fake_predict, cond, x_base, pin, np.full(T, 480.0, dtype=np.float32), v, vo_lk_50=np.ones(T, dtype=np.float64)
        )
        self.assertIs(out_voqs, base_out)
        self.assertEqual(calls[0], 1)

        # Explicit LH pin (pin[:, 19] = 1.0) at 880 Hz -> dim 19 preserves out_base while unmarked tract dims 0..18 anchor to modal
        calls[0] = 0
        pin_lh = np.zeros((T, 33), dtype=np.float32)
        pin_lh[:, 19] = 1.0
        out_lh = kl._predict_ipa2tract_m33_modal_guarded(
            fake_predict, cond, x_base, pin_lh, np.full(T, 880.0, dtype=np.float32), v
        )
        self.assertEqual(calls[0], 2)
        np.testing.assert_allclose(out_lh[:, 19], base_out[:, 19], atol=1e-7)
        np.testing.assert_allclose(out_lh[:, :19], 0.0, atol=1e-7)


if __name__ == "__main__":
    unittest.main()
