"""Unit tests for VoxFigura M33 14-dim Voice Mixer presets, CRUD store, validation, and modulation."""
from __future__ import annotations

import json
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np

ENGINE = Path(__file__).resolve().parents[1]
if str(ENGINE) not in sys.path:
    sys.path.insert(0, str(ENGINE))

from m33_onnx_runtime import HOP_16K, M33_INDEX, M33_NEUTRAL, extract_m33_wide_f0_np, normalize_m33, run_vox2tract_m33_onnx
from m33_voice_morph import (
    M33CustomPresetStore,
    M33PresetMorphConfig,
    M33_SOURCE14_SPECS,
    apply_m33_dual_speaker_morph,
    apply_m33_preset_phonation_morph,
    compute_audio_energy_gate_50hz,
    compute_m33_gates,
    extract_m33_source14_from_phys,
    load_m33_builtin_presets,
)
from validation import validate_m33_source14_pa


class M33VoiceMixerTest(unittest.TestCase):
    def test_builtin_m33_presets_are_valid_14dim_with_voqs_extractions(self):
        presets = load_m33_builtin_presets()
        self.assertGreaterEqual(len(presets), 15)
        self.assertNotIn("diplophonia", presets)
        self.assertEqual(len(M33_SOURCE14_SPECS), 14)
        for spec in M33_SOURCE14_SPECS:
            self.assertTrue(spec["label_zh"].strip())
        extracted_cnt = 0
        for pid, p in presets.items():
            vec = p["source14_phys_pa"]
            arr, err = validate_m33_source14_pa(vec, field=f"preset.{pid}")
            self.assertIsNone(err, f"Builtin preset {pid} failed validation: {err}")
            self.assertIsNotNone(arr)
            if p.get("source_origin") == "m33_voqs_extracted":
                extracted_cnt += 1
        self.assertGreaterEqual(extracted_cnt, 14)

    def test_validate_m33_source14_rejects_out_of_range_and_non_finite(self):
        valid = [800.0, 0.05, 0.05, 0.02, 1.22, 0.9, 10.0, 0.0, 0.15, 0.1, 0.0, 0.0, 0.0, 0.0]
        arr, err = validate_m33_source14_pa(valid)
        self.assertIsNone(err)
        self.assertEqual(arr.shape, (14,))

        bad_pr = list(valid)
        bad_pr[0] = 1800.0
        _, err_pr = validate_m33_source14_pa(bad_pr)
        self.assertEqual(err_pr["error"]["code"], "out_of_range")
        self.assertIn("PR", err_pr["error"]["field"])

        bad_lh = list(valid)
        bad_lh[13] = -1.5
        _, err_lh = validate_m33_source14_pa(bad_lh)
        self.assertEqual(err_lh["error"]["code"], "out_of_range")
        self.assertIn("LH", err_lh["error"]["field"])

        bad_nan = list(valid)
        bad_nan[7] = float("nan")
        _, err_nan = validate_m33_source14_pa(bad_nan)
        self.assertEqual(err_nan["error"]["code"], "out_of_range")

        bad_bool = list(valid)
        bad_bool[5] = True  # type: ignore[assignment]
        _, err_bool = validate_m33_source14_pa(bad_bool)
        self.assertEqual(err_bool["error"]["code"], "out_of_range")

    def test_custom_preset_store_crud_and_legacy_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            m33_path = Path(tmp) / "presets_m33.json"
            legacy_path = Path(tmp) / "presets.json"
            legacy_path.write_text(
                json.dumps(
                    {
                        "legacy_1": {
                            "id": "legacy_1",
                            "label": "旧版气声",
                            "source9_phys": [8500.0, 0.08, 0.06, 0.08, 1.5, 0.35, -0.2, 40.0, 20.0],
                            "f0_shift_semitones": -1.0,
                            "is_voiceless_target": False,
                            "builtin": False,
                        }
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )
            store = M33CustomPresetStore(m33_path, legacy_path=legacy_path)
            loaded = store.load_all()
            self.assertIn("legacy_1", loaded)
            self.assertEqual(len(loaded["legacy_1"]["source14_phys_pa"]), 14)
            self.assertAlmostEqual(loaded["legacy_1"]["source14_phys_pa"][0], 850.0, places=2)

            src14 = [950.0, 0.06, 0.04, 0.08, 1.4, 0.3, 12.0, 0.25, 0.05, 0.4, 0.45, 0.1, 18.0, 0.25]
            saved = store.save_custom(
                "my_custom_1",
                label="实验轻气嘎裂",
                source14_phys_pa=src14,
                f0_target_hz=110.0,
                default_f0_coupling=True,
                is_voiceless_target=False,
            )
            self.assertEqual(saved["label"], "实验轻气嘎裂")
            self.assertFalse(saved["builtin"])

            updated = store.update_custom(
                "my_custom_1",
                label="实验轻气嘎裂（修订）",
                source14_phys_pa=[*src14[:7], 0.65, *src14[8:13], -0.35],
                is_voiceless_target=True,
            )
            self.assertEqual(updated["label"], "实验轻气嘎裂（修订）")
            self.assertAlmostEqual(updated["source14_phys_pa"][7], 0.65, places=3)
            self.assertAlmostEqual(updated["source14_phys_pa"][13], -0.35, places=3)
            self.assertTrue(updated["is_voiceless_target"])

            with self.assertRaises(ValueError):
                store.update_custom("breathy", label="不可修改内置")
            self.assertFalse(store.delete_custom("breathy"))
            self.assertTrue(store.delete_custom("my_custom_1"))
            self.assertNotIn("my_custom_1", store.load_all())

    def test_m33_live_override_voiceless_and_lh_modulation(self):
        n = 20
        phys = np.tile(M33_NEUTRAL, (n, 1)).astype(np.float32)
        phys[:, M33_INDEX["PR"]] = 1000.0
        phys[:, M33_INDEX["RA"]] = 0.9
        m33_norm = normalize_m33(phys)
        f0 = np.full(n, 160.0, dtype=np.float32)
        voiced = np.ones(n, dtype=np.float32)
        # First 5 frames unvoiced speech (like fricative) to verify is_voiceless_target gating
        voiced[:5] = 0.0
        phys[:5, M33_INDEX["RA"]] = 0.0
        m33_norm = normalize_m33(phys)

        custom14 = [1050.0, 0.08, 0.05, 0.09, 1.7, 0.0, 5.0, 0.5, 0.0, 0.6, 0.65, 0.25, 30.0, 0.60]
        preset = load_m33_builtin_presets()["modal"]
        cfg = M33PresetMorphConfig(
            preset_id="modal",
            knots=[{"t": 0.0, "v": 1.0}, {"t": 1.0, "v": 1.0}],
            enable_voicing_gate=True,
            smooth_ms=0.0,
            enable_f0_coupling=True,
            f0_target_hz=280.0,
        )
        res = apply_m33_preset_phonation_morph(
            m33_norm,
            f0,
            voiced,
            cfg,
            preset_dict=preset,
            custom_source14_pa=custom14,
            is_voiceless_override=True,
        )
        out_p = res["m33_phys"]
        # Voiceless override allows modulation even on initial unvoiced speech frames
        self.assertGreater(float(out_p[2, M33_INDEX["ASP_G"]]), 0.45)
        self.assertAlmostEqual(float(out_p[12, M33_INDEX["DP"]]), 0.5, delta=0.05)
        self.assertAlmostEqual(float(out_p[12, M33_INDEX["REG"]]), 0.6, delta=0.05)
        self.assertAlmostEqual(float(out_p[12, M33_INDEX["LH"]]), 0.6, delta=0.05)
        self.assertAlmostEqual(float(np.median(res["f0_hz"][8:])), 280.0, delta=5.0)
        # RA=0 target suppresses voicing on modulated frames
        self.assertLess(float(res["voiced"][12]), 0.1)

        extracted = extract_m33_source14_from_phys(out_p, f0)
        self.assertEqual(len(extracted["source14_phys_pa"]), 14)

    def test_voqs_recordings_and_m33_presets_parity_and_validation(self):
        from validation import validate_voqs_hy_delta_50hz, validate_voqs_m33_source14_50hz

        presets = load_m33_builtin_presets()
        # Monotonic breathy/whispery aspiration & distinct voiced vs pure-voiceless regimes
        self.assertLess(presets["modal"]["source14_params"]["ASP_G"], 0.05)
        self.assertLess(presets["pressed"]["source14_params"]["ASP_G"], 0.05)
        self.assertGreater(presets["breathy"]["source14_params"]["ASP_G"], 0.30)
        self.assertLess(presets["breathy"]["source14_params"]["ASP_G"], 0.50)
        self.assertLessEqual(presets["breathy"]["source14_params"]["SKEW"], -0.25)
        self.assertGreater(
            presets["whispery"]["source14_params"]["ASP_G"],
            presets["breathy"]["source14_params"]["ASP_G"],
        )
        self.assertGreaterEqual(presets["whispery"]["source14_params"]["RA"], 0.14)
        self.assertLessEqual(presets["whisper"]["source14_params"]["RA"], -0.80)
        self.assertGreaterEqual(presets["whisper"]["source14_params"]["LH"], 0.20)
        self.assertFalse(presets["whisper"]["is_voiceless_target"])
        self.assertGreaterEqual(presets["voiceless"]["source14_params"]["XB"], 0.25)
        self.assertGreaterEqual(presets["voiceless"]["source14_params"]["XT"], 0.25)
        self.assertGreaterEqual(presets["voiceless"]["source14_params"]["CA"], 0.20)
        self.assertGreaterEqual(presets["creaky_falsetto"]["source14_params"]["DP"], 0.75)
        self.assertGreaterEqual(presets["whispery_creaky_falsetto"]["source14_params"]["DP"], 0.75)
        self.assertGreaterEqual(presets["whispery_creaky_falsetto"]["source14_params"]["ASP_G"], 0.70)
        self.assertGreater(
            presets["pressed"]["source14_params"]["SKEW"],
            presets["modal"]["source14_params"]["SKEW"],
        )

        # Partial-weight (61%) whisper must completely remove periodic voicing while whispery keeps it
        n = 16
        phys = np.tile(M33_NEUTRAL, (n, 1)).astype(np.float32)
        phys[:, M33_INDEX["PR"]] = 1000.0
        phys[:, M33_INDEX["RA"]] = 0.90
        m33_norm = normalize_m33(phys)
        f0 = np.full(n, 150.0, dtype=np.float32)
        voiced = np.ones(n, dtype=np.float32)
        w_cfg = M33PresetMorphConfig(preset_id="whisper", knots=[{"t": 0.0, "v": 0.61}, {"t": 1.0, "v": 0.61}], smooth_ms=0.0)
        res_w = apply_m33_preset_phonation_morph(m33_norm, f0, voiced, w_cfg, preset_dict=presets["whisper"])
        self.assertLess(float(res_w["voiced"][8]), 0.01)
        self.assertLess(float(res_w["m33_phys"][8, M33_INDEX["RA"]]), -0.50)
        wy_cfg = M33PresetMorphConfig(preset_id="whispery", knots=[{"t": 0.0, "v": 0.61}, {"t": 1.0, "v": 0.61}], smooth_ms=0.0)
        res_wy = apply_m33_preset_phonation_morph(m33_norm, f0, voiced, wy_cfg, preset_dict=presets["whispery"])
        self.assertGreater(float(res_wy["voiced"][8]), 0.95)

        # Built-in whisper preserves voiceless fricative/obstruent frames (e.g. /ʂ/) when voicing gate is enabled
        phys_fric = np.tile(M33_NEUTRAL, (20, 1)).astype(np.float32)
        phys_fric[:, M33_INDEX["PR"]] = 1000.0
        phys_fric[:, M33_INDEX["RA"]] = 0.85
        phys_fric[:6, M33_INDEX["PR"]] = 1480.0
        phys_fric[:6, M33_INDEX["XB"]] = 0.118
        phys_fric[:6, M33_INDEX["CA"]] = 0.038
        phys_fric[:6, M33_INDEX["RA"]] = -0.03
        phys_fric[:6, M33_INDEX["ASP_G"]] = 0.14
        f0_fric = np.full(20, 150.0, dtype=np.float32)
        f0_fric[:6] = 0.0
        v_fric = np.ones(20, dtype=np.float32)
        v_fric[:6] = 0.0
        full_w_cfg = M33PresetMorphConfig(preset_id="whisper", knots=[{"t": 0.0, "v": 1.0}, {"t": 1.0, "v": 1.0}], smooth_ms=0.0, enable_voicing_gate=True)
        res_fric = apply_m33_preset_phonation_morph(normalize_m33(phys_fric), f0_fric, v_fric, full_w_cfg, preset_dict=presets["whisper"])
        # Voiceless fricative core (frame 2) keeps its open glottis and high PR untouched
        self.assertGreater(float(res_fric["m33_phys"][2, M33_INDEX["PR"]]), 1400.0)
        self.assertLess(float(res_fric["m33_phys"][2, M33_INDEX["ASP_G"]]), 0.25)
        # Voiced vowel core (frame 14) becomes pure whisper with zero voicing and elevated LH
        self.assertLess(float(res_fric["voiced"][14]), 0.01)
        self.assertLess(float(res_fric["m33_phys"][14, M33_INDEX["RA"]]), -0.80)
        self.assertGreater(float(res_fric["m33_phys"][14, M33_INDEX["ASP_G"]]), 0.80)

        # Every profile in src/data/voqs-recordings.json must match engine/m33_voqs_presets.json
        voqs_json = json.loads((ENGINE.parent / "src/data/voqs-recordings.json").read_text(encoding="utf-8"))
        sym_to_key = {
            "V": "modal", "V͈": "pressed", "V̤": "breathy", "Ṿ": "whispery", "W": "whisper",
            "V̰": "creaky", "C": "creak", "V̰̣": "whispery_creaky",
            "F": "falsetto", "F̣": "whispery_falsetto", "F̰": "creaky_falsetto", "F̰̣": "whispery_creaky_falsetto",
            "L̝": "raised_larynx", "L̞": "lowered_larynx",
        }
        for prof in voqs_json:
            pid = sym_to_key[prof["symbol"]]
            vec = prof.get("m33_source14")
            self.assertIsNotNone(vec, f"Missing m33_source14 on {prof['symbol']}")
            self.assertEqual(len(vec), 14)
            for a, b in zip(vec, presets[pid]["source14_phys_pa"]):
                self.assertAlmostEqual(float(a), float(b), places=3, msg=f"Mismatch on {pid}")

        # Strict validation rejects out-of-range native 50 Hz VoQS source14 overrides
        breathy_vec = presets["breathy"]["source14_phys_pa"]
        arr, mask, err = validate_voqs_m33_source14_50hz([None, breathy_vec, None], 3)
        self.assertIsNone(err)
        self.assertEqual(mask.tolist(), [False, True, False])
        self.assertAlmostEqual(float(arr[1, 10]), float(breathy_vec[10]), places=4)

        bad_vec = list(breathy_vec)
        bad_vec[10] = 1.5  # ASP_G > 1.0
        _, _, err_bad = validate_voqs_m33_source14_50hz([bad_vec], 1)
        self.assertEqual(err_bad["error"]["code"], "out_of_range")

        hy_arr, hy_err = validate_voqs_hy_delta_50hz([0.0, 0.65, -0.65], 3)
        self.assertIsNone(hy_err)
        self.assertAlmostEqual(float(hy_arr[1]), 0.65, places=3)
        _, hy_bad = validate_voqs_hy_delta_50hz([2.5], 1)
        self.assertEqual(hy_bad["error"]["code"], "out_of_range")

    def test_m33_dual_speaker_timing_and_speaker_curve(self):
        from m33_voice_morph import apply_m33_dual_speaker_morph

        na, nb = 25, 40
        phys_a = np.tile(M33_NEUTRAL, (na, 1)).astype(np.float32)
        phys_a[:, M33_INDEX["PR"]] = 900.0
        phys_a[:, M33_INDEX["RA"]] = 0.85
        phys_b = np.tile(M33_NEUTRAL, (nb, 1)).astype(np.float32)
        phys_b[:, M33_INDEX["PR"]] = 1050.0
        phys_b[:, M33_INDEX["RA"]] = 0.90
        f0_a = np.full(na, 120.0, dtype=np.float32)
        f0_b = np.full(nb, 240.0, dtype=np.float32)
        v_a = np.ones(na, dtype=np.float32)
        v_b = np.ones(nb, dtype=np.float32)
        spk_a = np.zeros(512, dtype=np.float32)
        spk_a[0] = 1.0
        spk_b = np.zeros(512, dtype=np.float32)
        spk_b[1] = 1.0

        res = apply_m33_dual_speaker_morph(
            normalize_m33(phys_a),
            f0_a,
            v_a,
            normalize_m33(phys_b),
            f0_b,
            v_b,
            spk_emb_a=spk_a,
            spk_emb_b=spk_b,
            anchors_sec=[{"t_a": 0.25, "t_b": 0.40}],
            group_curves={
                "timing": [{"t": 0.0, "v": 1.0}, {"t": 1.0, "v": 1.0}],
                "speaker": [{"t": 0.0, "v": 0.0}, {"t": 0.45, "v": 0.0}, {"t": 0.55, "v": 1.0}, {"t": 1.0, "v": 1.0}],
            },
            smooth_ms=0.0,
        )
        self.assertEqual(res["m33_phys"].shape[0], nb)
        self.assertEqual(res["spk_seq"].shape, (nb, 512))
        self.assertAlmostEqual(float(res["spk_seq"][0, 0]), 1.0, places=4)
        self.assertAlmostEqual(float(res["spk_seq"][-1, 1]), 1.0, places=4)
        self.assertAlmostEqual(float(res["out_dur_sec"]), nb / 50.0, places=2)

    def test_m33_energy_gate_and_ra_support_suppress_silence_and_voiceless_spikes(self):
        sr = 16000
        hop = HOP_16K
        n_frames = 30
        rng = np.random.default_rng(123)
        wav = rng.normal(0.0, 0.004, size=n_frames * hop).astype(np.float32)
        t = np.arange(12 * hop, dtype=np.float32) / float(sr)
        # Frames 10..21 carry speech energy (RMS ~ 0.14); frames 0..9 & 22..29 carry room noise
        wav[10 * hop : 22 * hop] += 0.20 * np.sin(2.0 * np.pi * 180.0 * t)
        # Single-frame creak pulse dip at frame 15 should be bridged, while silence edges stay 0
        wav[15 * hop : 16 * hop] *= 0.02

        e_gate = compute_audio_energy_gate_50hz(wav, n_frames)
        self.assertEqual(e_gate.shape, (n_frames,))
        self.assertLess(float(np.max(e_gate[:9])), 0.05)
        self.assertLess(float(np.max(e_gate[23:])), 0.05)
        self.assertGreater(float(e_gate[12]), 0.95)
        self.assertGreater(float(e_gate[15]), 0.80)

        # Pure-speech slice without silence must not falsely treat speech as noise floor
        pure_speech = 0.18 * np.sin(2.0 * np.pi * 160.0 * np.arange(15 * hop, dtype=np.float32) / float(sr))
        pure_gate = compute_audio_energy_gate_50hz(pure_speech, 15)
        self.assertGreater(float(np.min(pure_gate)), 0.95)

        # Even if Vox2Tract predicts high PR + false f0_voiced on silence, energy_gate + ra_support suppress it
        phys = np.tile(M33_NEUTRAL, (n_frames, 1)).astype(np.float32)
        phys[:, M33_INDEX["PR"]] = 950.0
        phys[:10, M33_INDEX["RA"]] = -0.05
        phys[10:14, M33_INDEX["RA"]] = 0.01  # voiceless fricative/aspiration
        phys[14:22, M33_INDEX["RA"]] = 0.55  # voiced breathy/modal vowel
        phys[22:, M33_INDEX["RA"]] = -0.05
        f0_v = np.ones(n_frames, dtype=np.float32)

        vg, sg = compute_m33_gates(phys, f0_voiced=f0_v, energy_gate=e_gate, fps=50.0)
        self.assertLess(float(np.max(vg[:8])), 0.05)
        self.assertLess(float(np.max(sg[:8])), 0.05)
        self.assertLess(float(np.max(vg[24:])), 0.05)
        self.assertLess(float(np.max(sg[24:])), 0.05)
        # Voiceless speech (frames 11..12): speech_gate high, voiced_gate suppressed by ra_support
        self.assertGreater(float(sg[11]), 0.85)
        self.assertLess(float(vg[11]), 0.08)
        # Voiced vowel core (frames 16..20) stays open
        self.assertGreater(float(np.min(vg[16:21])), 0.85)

        # Verify preset & dual morph forward energy_gate identically to w_eff
        preset = load_m33_builtin_presets()["breathy"]
        cfg = M33PresetMorphConfig(
            preset_id="breathy",
            knots=[{"t": 0.0, "v": 1.0}, {"t": 1.0, "v": 1.0}],
            enable_voicing_gate=True,
            smooth_ms=0.0,
        )
        res_p = apply_m33_preset_phonation_morph(
            normalize_m33(phys),
            np.full(n_frames, 150.0, dtype=np.float32),
            f0_v,
            cfg,
            preset_dict=preset,
            energy_gate=e_gate,
        )
        np.testing.assert_allclose(res_p["w_eff"], vg, atol=1e-5)

        spk = np.zeros(512, dtype=np.float32)
        spk[0] = 1.0
        res_d = apply_m33_dual_speaker_morph(
            normalize_m33(phys),
            np.full(n_frames, 150.0, dtype=np.float32),
            f0_v,
            normalize_m33(phys),
            np.full(n_frames, 180.0, dtype=np.float32),
            f0_v,
            spk_emb_a=spk,
            spk_emb_b=spk,
            anchors_sec=[{"t_a": 0.20, "t_b": 0.20}],
            group_curves={
                "timing": [{"t": 0.0, "v": 1.0}, {"t": 1.0, "v": 1.0}],
                "glottis": [{"t": 0.0, "v": 1.0}, {"t": 1.0, "v": 1.0}],
            },
            enable_voicing_gate=True,
            smooth_ms=0.0,
            energy_gate_a=e_gate,
            energy_gate_b=e_gate,
        )
        self.assertLess(float(np.max(res_d["applied_curves"]["glottis"][:8])), 0.05)
        self.assertGreater(float(np.min(res_d["applied_curves"]["glottis"][16:21])), 0.85)

    def test_wide_f0_local_guard_rejects_silence_and_fricative_bleed_while_preserving_creak(self):
        sr = 16000
        hop = HOP_16K
        n_frames = 70  # 1.40 s
        rng = np.random.default_rng(7)
        wav = rng.normal(0.0, 0.004, size=n_frames * hop).astype(np.float32)
        # Frames 20..27 (0.40..0.56 s): high-frequency voiceless fricative noise
        fric_len = 8 * hop
        raw_fric = rng.normal(0.0, 0.08, size=fric_len).astype(np.float32)
        wav[20 * hop : 28 * hop] += np.diff(raw_fric, prepend=raw_fric[0])
        # Frames 28..49 (0.56..1.00 s): strong 140 Hz vowel next door
        t_v = np.arange(22 * hop, dtype=np.float32) / float(sr)
        wav[28 * hop : 50 * hop] += 0.25 * np.sin(2.0 * np.pi * 140.0 * t_v)

        _, voiced = extract_m33_wide_f0_np(wav)
        # Silence boundary frames near the vowel (16..19 and 51..54) and fricative (20..26) must stay unvoiced
        self.assertEqual(int(np.sum(voiced[:19])), 0)
        self.assertEqual(int(np.sum(voiced[20:27])), 0)
        self.assertEqual(int(np.sum(voiced[52:])), 0)

        demo_path = ENGINE.parent / "public" / "onboarding" / "demo_zh_spkA.mp3"
        if demo_path.is_file():
            from math import gcd
            from scipy.signal import resample_poly
            import soundfile as sf

            audio, orig_sr = sf.read(demo_path, dtype="float32")
            if audio.ndim > 1:
                audio = audio.mean(axis=1)
            g = gcd(orig_sr, sr)
            w16 = resample_poly(audio, sr // g, orig_sr // g).astype(np.float32)
            nf = len(w16) // hop
            w16 = w16[: nf * hop]
            _, m33_phys, _, voiced_b = run_vox2tract_m33_onnx(w16, device="cpu")
            e_gate = compute_audio_energy_gate_50hz(w16, nf)
            vg, sg = compute_m33_gates(m33_phys, f0_voiced=voiced_b.astype(np.float32), energy_gate=e_gate)

            # Leading silence (0.00..0.24s), pause (2.34..2.62s), trailing silence (4.66..4.84s)
            sil_indices = list(range(0, 12)) + list(range(118, 132)) + list(range(233, min(nf, 242)))
            self.assertLess(float(np.max(vg[sil_indices])), 0.15)
            self.assertLess(float(np.max(sg[sil_indices])), 0.15)
            # Authentic creaky tail on '月' (3.60..3.66 s -> frames 180..183) remains voiced
            self.assertGreater(float(np.min(vg[180:184])), 0.50)

        # Empty energy_gate array must not crash compute_m33_gates when len(pr) > 0
        phys_empty = np.tile(M33_NEUTRAL, (n_frames, 1)).astype(np.float32)
        phys_empty[:, M33_INDEX["PR"]] = 950.0
        f0_v_empty = np.ones(n_frames, dtype=np.float32)
        empty_eg = np.zeros(0, dtype=np.float32)
        vg_empty, sg_empty = compute_m33_gates(phys_empty, f0_voiced=f0_v_empty, energy_gate=empty_eg, fps=50.0)
        self.assertEqual(vg_empty.shape, (n_frames,))
        self.assertEqual(sg_empty.shape, (n_frames,))


if __name__ == "__main__":
    unittest.main()
