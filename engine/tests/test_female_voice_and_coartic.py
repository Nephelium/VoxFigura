"""Regression tests for female M33 voice fixes, fricativized vowels, coarticulation, and VTL 2.4 W02/W02-2D."""
from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path
import sys
import unittest
import numpy as np

REPO = Path(__file__).resolve().parents[2]
ENGINE_DIR = REPO / "engine"
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))
PKG_DIR = ENGINE_DIR / "model_bundle" / "packages" / "kf_ipa_synth"
if str(PKG_DIR) not in sys.path:
    sys.path.insert(0, str(PKG_DIR))

import keyframe_lite as kl
import m33_onnx_runtime as rt
from dense_channel import DenseEngineManager
from kf_ipa_synth.phonetics import parse_fricativized_vowel
from onnx_inference import load_speaker_profile_embedding, predict_tract_area_cm2
from vtl_native.phonetic_core.vocal_tract.trills import prepare_live_trill


def _db(x: np.ndarray) -> float:
    if x.size == 0:
        return -120.0
    return 20.0 * math.log10(float(np.sqrt(np.mean(x.astype(np.float64) ** 2))) + 1e-12)


class TestFemaleVoiceAndCoarticulation(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.paths = rt.resolve_m33_model_paths()
        cls.voc_sess = rt._get_session(cls.paths["vocoder"], "cpu")
        cls.nsf = rt.get_nsf_params(cls.paths["vocoder_nsf"])
        cls.spk_f = load_speaker_profile_embedding(REPO / "engine" / "model_bundle" / "speakers" / "default-female.spk.json")
        cls.dm = DenseEngineManager()
        with cls.dm.lease("JD2") as eng:
            cls.pose_a = eng.preset("a").tolist()

    def _synth_m33(self, spans_spec, f0_hz: float = 248.6):
        spans, f0, cur = [], [], 0
        for ipa, dur_ms, phase, voiced in spans_spec:
            nf = max(1, int(round(dur_ms * 200.0 / 1000.0)))
            spans.append({
                "start_frame": cur,
                "end_frame": cur + nf,
                "ipa": ipa,
                "phase": phase,
                "voiced": voiced,
                "pose_source": "model",
            })
            f0.extend([float(f0_hz)] * nf)
            cur += nf
        payload = {
            "speaker": "JD2",
            "step_hz": 200,
            "sample_count": cur * 240,
            "f0_hz": f0,
            "pressure_pa": [800.0] * cur,
            "tract_frames": [self.pose_a] * cur,
            "glottis_frames": [[0.04, 0.04, 0.02, 1.2, 0.85, 0.5, 10.0, 0.0]] * cur,
            "predict_articulation": True,
            "articulation_spans": spans,
            "synth_mode": "neural",
            "device": "cpu",
            "audio_gain": "original",
        }
        out, _, _ = kl.apply_annotation_trajectory(payload)
        m_phys = np.asarray(out["_m33_50hz_phys"], dtype=np.float32)
        m_norm = rt.normalize_m33(m_phys)
        f0_50 = np.asarray(out["_m33_50hz_f0"], dtype=np.float32)
        v_50 = np.asarray(out["_m33_50hz_voiced"], dtype=np.float32)
        exc_wav, n_wb = rt.synthesize_glottis_nsf_v4_24k_np(m_norm, f0_50, v_50, nsf_params=self.nsf, seed=20261203)
        exc_spec = rt._stft_100hz_center(exc_wav, n_fft=rt.N_FFT_24K, hop=rt.HOP_STFT_24K)
        exc_lm = np.log(np.maximum(np.sqrt(exc_spec.real ** 2 + exc_spec.imag ** 2 + np.float32(1e-7)), np.float32(1e-5))).astype(np.float32)
        _, _, _, _, _, nlm_raw = self.voc_sess.run(
            ["log_mag", "delta_cos", "delta_sin", "free_cos", "free_sin", "noise_log_mag"],
            {"m33_norm": m_norm[None], "f0_hz": f0_50[None], "voiced": v_50[None], "spk_emb": self.spk_f[None], "exc_log_mag": exc_lm[None]},
        )
        nlm_g = rt._apply_v5_noise_spike_guard_24k(nlm_raw[0].astype(np.float32), m_norm, v_50)
        wav_noi = rt.td_minphase_fir_noise_filter_np(nlm_g, n_wb, hop=rt.HOP_STFT_24K, n_fft=rt.N_FFT_24K, fir_len=384, tail=48)
        wav_full = rt.synthesize_tract2vox_m33_24k_session(self.voc_sess, self.nsf, m_norm, f0_50, v_50, self.spk_f, seed=20261203)
        return {
            "wav": wav_full,
            "har": wav_full - wav_noi,
            "noi": wav_noi,
            "nlm_g_db": float(np.max(nlm_g)) * 8.6858896,
            "m_norm": m_norm,
            "areas": predict_tract_area_cm2(m_norm[:, :20]),
        }

    def test_female_m33_ch_stops_and_vowel_spike_guard(self) -> None:
        for label, spec in [
            ("cʰa", [("sil", 60, "silence", False), ("cʰ", 55, "closure", False), ("cʰ", 20, "release", False), ("cʰ", 65, "aspiration", False), ("a", 180, "normal", True), ("sil", 60, "silence", False)]),
            ("cʰi", [("sil", 60, "silence", False), ("cʰ", 55, "closure", False), ("cʰ", 20, "release", False), ("cʰ", 65, "aspiration", False), ("i", 180, "normal", True), ("sil", 60, "silence", False)]),
            ("qʰa", [("sil", 60, "silence", False), ("qʰ", 55, "closure", False), ("qʰ", 20, "release", False), ("qʰ", 65, "aspiration", False), ("a", 180, "normal", True), ("sil", 60, "silence", False)]),
            ("kxʰa", [("sil", 60, "silence", False), ("kxʰ", 55, "closure", False), ("kxʰ", 20, "release", False), ("kxʰ", 65, "aspiration", False), ("a", 180, "normal", True), ("sil", 60, "silence", False)]),
            ("pa", [("sil", 60, "silence", False), ("p", 55, "closure", False), ("p", 20, "release", False), ("a", 180, "normal", True), ("sil", 60, "silence", False)]),
            ("o", [("sil", 60, "silence", False), ("o", 220, "normal", True), ("sil", 60, "silence", False)]),
        ]:
            res = self._synth_m33(spec)
            self.assertTrue(np.isfinite(res["wav"]).all(), label)
            self.assertLessEqual(res["nlm_g_db"], 1.85, f"{label} noise_log_mag exceeded soft cap: {res['nlm_g_db']:.2f} dB")
            if label in ("cʰa", "cʰi", "qʰa"):
                cl_min = float(np.min(res["areas"][3:6, :4]))
                self.assertLess(cl_min, 0.03, f"{label} closure did not seal: {cl_min:.4f}")

    def test_fricativized_vowels_and_heterorganic_double_articulations(self) -> None:
        self.assertEqual(parse_fricativized_vowel("iᶨ"), ("i", "ʝ", 0.40))
        self.assertEqual(parse_fricativized_vowel("iᶽ"), ("i", "ʑ", 0.40))
        self.assertEqual(parse_fricativized_vowel("i͡ʑ"), ("i", "ʑ", 0.48))

        def nh_db(sym: str) -> float:
            res = self._synth_m33([("sil", 60, "silence", False), (sym, 220, "normal", True), ("sil", 60, "silence", False)])
            mid_s, mid_e = int(0.11 * 24000), int(0.24 * 24000)
            return _db(res["noi"][mid_s:mid_e]) - _db(res["har"][mid_s:mid_e])

        nh_i = nh_db("i")
        nh_iz = nh_db("iᶽ")
        nh_itiez = nh_db("i͡ʑ")
        self.assertGreater(nh_iz, nh_i + 8.0, f"Expected iᶽ ({nh_iz:.1f}) noticeably more fricated than i ({nh_i:.1f})")
        self.assertGreater(nh_itiez, nh_iz + 1.0, f"Expected i͡ʑ ({nh_itiez:.1f}) >= iᶽ ({nh_iz:.1f})")

        bank = rt.load_canonical_m33_poses()
        for dbl in ("k͡p", "ɡ͡b"):
            cl = rt.lookup_canonical_m33_pose_norm(bank, dbl, is_closure=True)
            areas = predict_tract_area_cm2(cl[None, :20])[0]
            self.assertLess(float(areas[0]), 0.02, f"{dbl} labial closure leaked: {areas[0]:.4f}")
            self.assertLess(float(areas[3]), 0.03, f"{dbl} velar closure leaked: {areas[3]:.4f}")

    def test_vtl_w02_dual_grid_and_factory_mirror_parity(self) -> None:
        for spk in ("W02", "W02-2D", "JD2", "JD2-2D"):
            for fn in ("ipa.json", "pinyin.json"):
                p1 = REPO / "public" / "vocal-tract" / "factory" / spk / fn
                p2 = REPO / "packages" / "vocal-tract-view" / "factory" / spk / fn
                self.assertEqual(
                    hashlib.sha256(p1.read_bytes()).hexdigest(),
                    hashlib.sha256(p2.read_bytes()).hexdigest(),
                    f"Factory mirror mismatch on {spk}/{fn}",
                )

        for spk in ("W02", "W02-2D"):
            with self.dm.lease(spk) as eng:
                ipa = json.loads((REPO / "public/vocal-tract/factory" / spk / "ipa.json").read_text(encoding="utf-8"))
                by = {e["name"]: e for e in ipa["presets"]}
                # Stops must seal tightly
                for sym in ("c", "cʰ", "ɟ", "t̪", "t̪ʰ", "p̪͡f", "ʡ"):
                    e = by[sym]
                    eng.set_manual_root(bool(e.get("manual_root", False)))
                    a = float(np.min(eng.prepare_tube(eng.validated(e["params"]), e.get("lip_width", 1.0), e.get("larynx_height", 0.0), e.get("tongue_shape", [0,0,0,0]), e.get("lip_shape", [0,0,0,0]))["areas"]))
                    eng.set_manual_root(False)
                    self.assertLess(a, 0.015, f"{spk} stop {sym} leaked: {a:.5f}")
                # State-invariant labiodental f after s
                es = by["s"]; ef = by["f"]
                eng.prepare_tube(eng.validated(es["params"]), 1.0, 0.0, [0,0,0,0], [0,0,0,0])
                af = float(np.min(eng.prepare_tube(eng.validated(ef["params"]), 1.0, 0.0, [0,0,0,0], ef.get("lip_shape", [0,0,0,0]))["areas"]))
                self.assertGreaterEqual(af, 0.10, f"{spk} f pinched after s: {af:.5f}")
                # Formerly -120 dB black holes & starter vowels open
                for sym in ("ɰ", "ɣ̞", "ʎ", "ʟ", "ɹ̼", "x", "s", "ʃ", "ʂ"):
                    e = by[sym]
                    a = float(np.min(eng.prepare_tube(eng.validated(e["params"]))["areas"]))
                    self.assertGreater(a, 0.08, f"{spk} continuant {sym} pinched: {a:.5f}")
                starters = eng.starter_poses
                for vsym in ("ɜ", "ɨ", "ɶ"):
                    key = vsym if vsym in starters else f"@w02:{vsym}"
                    a = float(np.min(eng.prepare_tube(eng.validated(starters[key]["params"]))["areas"]))
                    self.assertGreater(a, 0.11, f"{spk} starter vowel {vsym} pinched: {a:.5f}")
                for tsym in ("r", "ʙ", "ʀ"):
                    key = tsym if tsym in starters else f"@w02:{tsym}"
                    self.assertIn("trill", starters[key])
                pl, tubes = prepare_live_trill(eng, {"params": by["r"]["params"], "lip_width": 1.0, "larynx_height": 0.0, "tongue_shape": [0,0,0,0], "lip_shape": [0,0,0,0]}, "alveolar")
                self.assertEqual(pl, "alveolar")
                self.assertEqual(len(tubes), 16)

        with self.dm.lease("JD2") as eng:
            jd2 = json.loads((REPO / "public/vocal-tract/factory/JD2/ipa.json").read_text(encoding="utf-8"))
            e_l = next(e for e in jd2["presets"] if e["name"] == "ʟ")
            a = float(np.min(eng.prepare_tube(eng.validated(e_l["params"]))["areas"]))
            self.assertGreater(a, 0.15, f"JD2 ʟ still pinched: {a:.5f}")

    def test_beijing_2075_ipa_inventory_and_overlong_error_message(self) -> None:
        from kf_ipa_synth import phonetics as ph

        # Creaky tone letter stripping preserves segmental creak while stripping ˨˩̰ cleanly
        self.assertEqual(ph.strip_ipa_tone_marks("ɜ˨˩̰"), "ɜ")
        self.assertEqual(ph.strip_ipa_tone_marks("a̰"), "a̰")

        # All representative UntPhesoca 2075 Beijing phones resolve cleanly in 32D features and M33 pose bank
        poses = rt.load_canonical_m33_poses()
        for tok in (
            "t͡ɕˢ", "t͡ɕˢʰ", "ɕˢ", "ɲ˖", "t͡ʃ˞", "t͡ʃ˞ʰ", "ʃ˞", "ɹ̠˞",
            "ɘʴ", "ɘ̻˞", "ɵ̻˞", "ȋ̞", "ɹ̩̃", "ɰ̃", "n̻̍ʲ", "ʌ˞", "ɵ̯˞", "ʋ", "q", "qʰ", "χ",
        ):
            _, matched = ph.ipa_to_phon_features_32_checked(tok)
            self.assertTrue(matched, f"2075 token {tok} failed 32D feature parse")
            self.assertIsNotNone(rt.lookup_canonical_m33_pose_norm(poses, tok), f"2075 token {tok} missing pose")

        # Synthesize a representative 2075 Beijing utterance on female voice ("拘泥资知花儿")
        out = self._synth_m33([
            ("t͡ɕˢ", 60, "closure", False), ("t͡ɕˢ", 50, "release", False), ("øʏ̯", 140, "normal", True),
            ("ɲ˖", 70, "normal", True), ("i̞", 130, "normal", True),
            ("t͡s", 60, "closure", False), ("t͡s", 40, "release", False), ("ɘʴ", 130, "normal", True),
            ("t͡ʃ˞", 60, "closure", False), ("t͡ʃ˞", 50, "release", False), ("ɘ̻˞", 130, "normal", True),
            ("χ", 80, "normal", False), ("w", 50, "normal", True), ("ɵ", 90, "normal", True), ("ɻ", 90, "normal", True),
        ])
        self.assertTrue(np.all(np.isfinite(out["wav"])))
        self.assertLessEqual(out["nlm_g_db"], 2.2, "2075 Beijing female utterance triggered noise spike")
        self.assertGreater(_db(out["wav"]), -30.0)

        # Overlong > 12000-frame direct trajectory call returns actionable structured out_of_range error
        n_over = 12001
        with self.assertRaises(kl.AnnotationControlError) as ctx:
            kl.apply_annotation_trajectory({
                "step_hz": 200,
                "tract_frames": [self.pose_a] * n_over,
                "f0_hz": [200.0] * n_over,
                "pressure_pa": [800.0] * n_over,
                "glottis_frames": [[0.04, 0.04, 0.02, 1.2, 0.85, 0.5, 10.0, 0.0]] * n_over,
            })
        err_payload = ctx.exception.result["error"]
        self.assertEqual(err_payload["code"], "out_of_range")
        self.assertIn("60 秒", err_payload["hint"])
        self.assertIn("12001", err_payload["hint"])


if __name__ == "__main__":
    unittest.main()
