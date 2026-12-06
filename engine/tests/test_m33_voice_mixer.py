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

from m33_onnx_runtime import M33_INDEX, M33_NEUTRAL, normalize_m33
from m33_voice_morph import (
    M33CustomPresetStore,
    M33PresetMorphConfig,
    M33_SOURCE14_SPECS,
    apply_m33_preset_phonation_morph,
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


if __name__ == "__main__":
    unittest.main()
