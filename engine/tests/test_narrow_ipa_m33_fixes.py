"""Regression tests for M33 narrow-IPA 32D/33D rules, vocab fixes, 121D->104D adapter, and toned [IPA] prosody."""
from __future__ import annotations

from pathlib import Path
import sys
import unittest

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
ENGINE = REPO_ROOT / "engine"
BUNDLE_PKG = ENGINE / "model_bundle" / "packages" / "kf_ipa_synth"
M33_DIR = REPO_ROOT / "experiments" / "m33_v2"
for p in (str(ENGINE), str(BUNDLE_PKG), str(M33_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from kf_ipa_synth.phonetics import (  # noqa: E402
    PHON_FEAT_NAMES_32,
    apply_diacritics_to_phys27,
    canonicalize_affricate_ipa,
    canonicalize_ipa_lookup,
    ipa_to_phon_features,
    ipa_to_phon_features_32,
    ipa_to_phon_features_32_checked,
    validate_ipa_diacritics,
)
from m33_onnx_runtime import (  # noqa: E402
    M33_INDEX,
    M33_NEUTRAL,
    apply_diacritics_to_phys33,
    compute_m33_organ_mask_20,
    denormalize_m33,
    is_exact_canonical_m33_symbol,
    load_canonical_m33_poses,
    load_ref_dynamic_m33_bank,
    lookup_canonical_m33_pose_norm,
    lookup_ref_dynamic_m33_template,
    normalize_m33,
)
from prosody_timeline import (  # noqa: E402
    _TONE_ZH_1,
    _TONE_ZH_3,
    _TONE_ZH_4,
    _map_ipa_tone_to_id,
    prosody_inference_steps,
)
try:
    import vox2align_m33_vocab as mv  # noqa: E402
except ImportError:
    mv = None  # type: ignore[assignment]

F32_IDX = {name: i for i, name in enumerate(PHON_FEAT_NAMES_32)}


class NarrowIpaM33FixesTest(unittest.TestCase):
    @unittest.skipIf(mv is None, "experiments/m33_v2 training vocab module not present")
    def test_vocab_p0_fixes_and_zero_train_runtime_mismatch(self) -> None:
        # P0-1: 'x' must NEVER map to silence
        self.assertEqual(mv.normalize_ipa_to_id("x"), mv.IPA_TO_ID["x"])
        self.assertNotEqual(mv.normalize_ipa_to_id("x"), mv.SIL_ID)

        # P0-2: U+0329 ɻ̩ and U+030D ɻ̍ unify cleanly
        self.assertEqual(mv.normalize_ipa_to_id("ɻ̩"), mv.IPA_TO_ID["ɻ̍"])
        self.assertEqual(mv.normalize_ipa_to_id("ɻ̍"), mv.IPA_TO_ID["ɻ̍"])
        self.assertEqual(mv.normalize_ipa_to_id("ɹ̟̍"), mv.IPA_TO_ID["ɹ̩"])

        # P0-3: Tie-bar affricates & harmful aliases fixed
        self.assertEqual(mv.normalize_ipa_to_id("ʈ͡ʂʰ"), mv.IPA_TO_ID["tʂʰ"])
        self.assertEqual(mv.normalize_ipa_to_id("ʈ͡ʂ"), mv.IPA_TO_ID["tʂ"])
        self.assertEqual(mv.normalize_ipa_to_id("ɖʐ"), mv.IPA_TO_ID["dʐ"])
        self.assertEqual(mv.normalize_ipa_to_id("lˠ"), mv.IPA_TO_ID["ɫ"])
        self.assertEqual(mv.normalize_ipa_to_id("ə˞"), mv.IPA_TO_ID["ɚ"])
        self.assertEqual(mv.normalize_ipa_to_id("l̥"), mv.IPA_TO_ID["l̥"])
        self.assertNotEqual(mv.normalize_ipa_to_id("l̥"), mv.IPA_TO_ID["ɬ"])
        self.assertEqual(mv.normalize_ipa_to_id("r̥"), mv.IPA_TO_ID["r̥"])
        self.assertNotEqual(mv.normalize_ipa_to_id("r̥"), mv.IPA_TO_ID["r"])
        self.assertNotEqual(mv.normalize_ipa_to_id("u̥"), mv.IPA_TO_ID["ɯ̥̈ᵝ"])

        # P0-4: Non-pulmonic detection includes ASCII apostrophe ejectives (VoxAngeles col)
        for bad in ("ǃ", "ǁʼ", "kʼ", "ɓ", "k'", "t͡ɬ'"):
            self.assertTrue(mv.is_non_pulmonic(bad), f"{bad} must be flagged non-pulmonic")
            self.assertIsNone(mv.normalize_ipa_to_id(bad))

        # English U+A7F9 open-rounded slots separate from bare & Mandarin apical slots
        self.assertEqual(mv.normalize_ipa_to_id("ɹ̠ꟹ"), mv.IPA_TO_ID["ɹ̠ꟹ"])
        self.assertEqual(mv.normalize_ipa_to_id("ɹ̠̹"), mv.IPA_TO_ID["ɹ̠ꟹ"])
        self.assertEqual(mv.normalize_ipa_to_id("ʃꟹ"), mv.IPA_TO_ID["ʃꟹ"])
        self.assertEqual(mv.normalize_ipa_to_id("ʃ̹"), mv.IPA_TO_ID["ʃꟹ"])
        self.assertEqual(mv.normalize_ipa_to_id("tʃꟹʰ"), mv.IPA_TO_ID["tʃꟹʰ"])
        self.assertEqual(mv.normalize_ipa_to_id("tʃʰꟹ"), mv.IPA_TO_ID["tʃꟹʰ"])
        self.assertEqual(mv.normalize_ipa_to_id("ʃ̺"), mv.IPA_TO_ID["ʃ̺"])
        self.assertEqual(mv.normalize_ipa_to_id("tʃ̺ʰ"), mv.IPA_TO_ID["tʃ̺ʰ"])
        self.assertEqual(mv.normalize_ipa_to_id("ɯ̟ᵝ"), mv.IPA_TO_ID["ɯ̟ᵝ"])
        self.assertEqual(mv.normalize_ipa_to_id("hʷ"), mv.IPA_TO_ID["hʷ"])
        self.assertTrue(mv.extract_length_flag("aː"))
        self.assertFalse(mv.extract_length_flag("a"))

        # Single source of truth: 0 train/runtime discrepancies across ALL 252 vocab entries (including sil!)
        self.assertEqual(mv.VOCAB_SIZE, 252)
        for ucla_cr in ("ɤ̰", "ɹ̩̰", "ɔ̰", "ɯ̰", "ṵ̃", "zʲ", "tⁿ", "dⁿ", "pⁿ", "bⁿ", "tˡ", "dˡ"):
            self.assertEqual(mv.normalize_ipa_to_id(ucla_cr), mv.IPA_TO_ID[ucla_cr])
        mat = mv.build_vocab_feat32_matrix()
        self.assertEqual(mat.shape, (mv.VOCAB_SIZE, 32))
        self.assertEqual(float(mat[mv.SIL_ID, 0]), 1.0)
        for idx, sym in enumerate(mv.ALIGN_M33_VOCAB):
            if idx == mv.BLANK_ID:
                continue
            rt_vec, ok = ipa_to_phon_features_32_checked(sym)
            self.assertTrue(ok, f"Runtime 32D failed for vocab[{idx}]={sym!r}")
            np.testing.assert_allclose(mat[idx], np.clip(rt_vec, -1.0, 1.0), atol=1e-6)

    def test_32d_phonetics_diacritic_contrasts(self) -> None:
        # Bare ʃ / ɹ are unrounded; ʃꟹ / ɹ̠ꟹ are open-rounded; ʃ̺ is apical retroflex & unrounded
        f_sh, _ = ipa_to_phon_features_32_checked("ʃ")
        f_sh_en, _ = ipa_to_phon_features_32_checked("ʃꟹ")
        f_sh_ap, _ = ipa_to_phon_features_32_checked("ʃ̺")
        self.assertEqual(float(f_sh[F32_IDX["rounded"]]), 0.0)
        self.assertAlmostEqual(float(f_sh_en[F32_IDX["rounded"]]), 0.75, places=5)
        self.assertEqual(float(f_sh_ap[F32_IDX["rounded"]]), 0.0)
        self.assertGreaterEqual(float(f_sh_ap[F32_IDX["place_retroflex"]]), 0.899)

        f_r_bare, _ = ipa_to_phon_features_32_checked("ɹ")
        f_r_en, _ = ipa_to_phon_features_32_checked("ɹ̠ꟹ")
        self.assertEqual(float(f_r_bare[F32_IDX["rounded"]]), 0.0)
        self.assertAlmostEqual(float(f_r_en[F32_IDX["rounded"]]), 0.75, places=5)
        self.assertGreater(float(f_r_en[F32_IDX["place_retroflex"]]), 0.3)

        # Korean fortis U+0348 now resolves cleanly (previously ok=False neutral vowel!)
        for fortis in ("p͈", "t͈", "k͈", "s͈", "ɕ͈", "tɕ͈"):
            diag = validate_ipa_diacritics(fortis)
            self.assertTrue(diag["valid"], f"{fortis} should validate: {diag}")
            vec, ok = ipa_to_phon_features_32_checked(fortis)
            self.assertTrue(ok)
            self.assertEqual(float(vec[F32_IDX["is_consonant"]]), 1.0)
            self.assertEqual(float(vec[F32_IDX["voiced"]]), 0.0)
            self.assertAlmostEqual(float(vec[F32_IDX["phonation_creaky"]]), 0.35, places=5)

        # Japanese post-coronal fronted ɯ̟ᵝ must be strictly more front than centralized ɯ̈ᵝ
        f_u_cen, _ = ipa_to_phon_features_32_checked("ɯ̈ᵝ")
        f_u_front, _ = ipa_to_phon_features_32_checked("ɯ̟ᵝ")
        self.assertLess(
            float(f_u_front[F32_IDX["vowel_backness"]]),
            float(f_u_cen[F32_IDX["vowel_backness"]]),
        )

        # Apical syllabic vowels ɻ̩ and ɻ̍ produce identical 32D vectors; stacked creaky ɹ̩̰ preserves vowel coords!
        f_zh1, _ = ipa_to_phon_features_32_checked("ɻ̩")
        f_zh2, _ = ipa_to_phon_features_32_checked("ɻ̍")
        np.testing.assert_allclose(f_zh1, f_zh2, atol=1e-6)
        f_ap_cr1, ok_cr1 = ipa_to_phon_features_32_checked("ɹ\u0329\u0330")
        f_ap_cr2, ok_cr2 = ipa_to_phon_features_32_checked("ɹ\u0330\u0329")
        self.assertTrue(ok_cr1 and ok_cr2)
        np.testing.assert_allclose(f_ap_cr1, f_ap_cr2, atol=1e-6)
        self.assertGreater(float(f_ap_cr1[F32_IDX["vowel_height"]]), 0.90)
        self.assertEqual(float(f_ap_cr1[F32_IDX["phonation_creaky"]]), 1.0)

        # ALL 32 official IPA UI diacritics + extra narrow marks + dotted circle + spacing variants resolve cleanly
        all_32_ui_diacritics_cases = [
            "d\u0325", "t\u032c", "tʰ", "o\u0339",
            "o\u031c", "u\u031f", "u\u0320", "u\u0308",
            "e\u033d", "n\u0329", "i\u032f", "ə˞",
            "a\u0324", "a\u0330", "t\u033c", "kʷ",
            "tʲ", "lˠ", "tˤ", "l\u0334",
            "e\u031d", "e\u031e", "e\u0318", "e\u0319",
            "t\u032a", "s\u033a", "s\u033b", "a\u0303",
            "tⁿ", "tˡ", "t\u031a", "ŋ\u030a",
            # Extra narrow/extIPA + dotted circle + spacing variants + precomposed Latin
            "ʃꟹ", "ɯᵝ", "bʱ", "p\u0348", "p\u0346", "t\u0347", "a\u25cc\u0339", "e˔", "u˖", "ă", "ā", "gɣ",
        ]
        for sym in all_32_ui_diacritics_cases:
            vec, ok = ipa_to_phon_features_32_checked(sym)
            self.assertTrue(ok, f"UI diacritic symbol {sym!r} failed 32D lookup!")
            self.assertGreater(float(np.abs(vec).sum()), 0.5)

        # Nasal release (tⁿ), lateral release (tˡ), and non-syllabic glide (i̯) have distinct 32D features
        f_tn, _ = ipa_to_phon_features_32_checked("tⁿ")
        f_tl, _ = ipa_to_phon_features_32_checked("tˡ")
        f_ig, _ = ipa_to_phon_features_32_checked("i\u032f")
        self.assertGreaterEqual(float(f_tn[F32_IDX["manner_nasal"]]), 0.349)
        self.assertGreaterEqual(float(f_tl[F32_IDX["manner_lateral"]]), 0.499)
        self.assertGreaterEqual(float(f_ig[F32_IDX["manner_approx"]]), 0.499)

        # Combination-order invariance across arbitrary diacritic permutations
        for group in (
            ("ɹ\u030a\u0320ꟹ", "ɹ\u0320\u030aꟹ", "ɹꟹ\u0320\u030a", "ɹ\u0325\u0320ꟹ"),
            ("ɯ\u0308\u0325ᵝ", "ɯ\u0325\u0308ᵝ", "ɯᵝ\u0325\u0308"),
            ("tʃꟹʰ", "tʃʰꟹ"),
            ("a\u0303\u0330", "a\u0330\u0303", "ã\u0330"),
            ("ɯ\u031f\u0325ᵝ", "ɯ\u0325\u031fᵝ", "ɯᵝ\u031f\u0325"),
        ):
            ref, ok0 = ipa_to_phon_features_32_checked(group[0])
            self.assertTrue(ok0)
            for alt in group[1:]:
                v, ok1 = ipa_to_phon_features_32_checked(alt)
                self.assertTrue(ok1, f"Failed {alt!r}")
                np.testing.assert_allclose(ref, v, atol=1e-6, err_msg=f"Order mismatch: {group[0]!r} vs {alt!r}")

        # Dynamic 2-target 32D split for explicit non-syllabic diphthongs (`aɪ̯`, `œʏ̯`) in baseline conditioning
        from kf_ipa_synth.baseline import build_condition_from_segments
        from kf_ipa_synth.phonetics import SegmentEvent

        segs_d = [SegmentEvent(start_sec=0.0, end_sec=0.20, ipa="aɪ\u032f")]
        cond_d, _, _, _ = build_condition_from_segments(
            segs_d,
            n_frames=10,
            f0_norm_50hz=np.zeros(10, dtype=np.float32),
            pose_lookup=lambda _s: np.zeros(26, dtype=np.float32),
            phon_dim=32,
        )
        pf_a, _ = ipa_to_phon_features_32_checked("a")
        pf_i_glide, _ = ipa_to_phon_features_32_checked("ɪ\u032f")
        np.testing.assert_allclose(cond_d[0, 88:120], pf_a, atol=1e-6)
        np.testing.assert_allclose(cond_d[-1, 88:120], pf_i_glide, atol=1e-6)

        # Unlisted 2-vowel diphthong fallback (`œʏ`) averages vowels (NOT broken max())
        f_oe, _ = ipa_to_phon_features_32_checked("œ")
        f_y, _ = ipa_to_phon_features_32_checked("ʏ")
        f_oey, ok_oey = ipa_to_phon_features_32_checked("œʏ")
        self.assertTrue(ok_oey)
        self.assertLess(float(f_oey[F32_IDX["vowel_height"]]), float(f_y[F32_IDX["vowel_height"]]))
        self.assertGreater(float(f_oey[F32_IDX["vowel_height"]]), float(f_oe[F32_IDX["vowel_height"]]))

        # 27D ɯ̟ᵝ must be strictly more front (larger TCX) than centralized ɯ̈ᵝ on back ɯ!
        back_u = np.zeros(27, dtype=np.float32)
        back_u[8] = -1.5
        back_u[9] = -0.8
        u_cen_27 = apply_diacritics_to_phys27(back_u, "ɯ\u0308ᵝ")
        u_frt_27 = apply_diacritics_to_phys27(back_u, "ɯ\u031fᵝ")
        self.assertGreater(float(u_frt_27[8]), float(u_cen_27[8]))

    def test_apply_diacritics_to_phys33_and_m33_lookup(self) -> None:
        base = M33_NEUTRAL.copy()
        # Open-rounded ʃꟹ protrudes LP without retracting TCX
        mod_sh = apply_diacritics_to_phys33(base, "ʃꟹ")
        self.assertGreater(float(mod_sh[M33_INDEX["LP"]]), float(base[M33_INDEX["LP"]]) + 0.45)
        self.assertAlmostEqual(float(mod_sh[M33_INDEX["TCX"]]), float(base[M33_INDEX["TCX"]]), places=5)

        # Pharyngealized tˤ retracts native TRX and elevates LH
        mod_ph = apply_diacritics_to_phys33(base, "tˤ")
        self.assertLess(float(mod_ph[M33_INDEX["TRX"]]), float(base[M33_INDEX["TRX"]]) - 0.5)
        self.assertGreater(float(mod_ph[M33_INDEX["LH"]]), float(base[M33_INDEX["LH"]]))

        # Creaky a̰ uses calibrated VoiceMixer `creaky` M33 source; breathy a̤ sets ASP_G & CA; fortis p͈ tightens glottis
        mod_cr = apply_diacritics_to_phys33(base, "a̰")
        self.assertAlmostEqual(float(mod_cr[M33_INDEX["PR"]]), 780.0, places=2)
        self.assertAlmostEqual(float(mod_cr[M33_INDEX["DP"]]), 0.38, places=3)
        self.assertAlmostEqual(float(mod_cr[M33_INDEX["SKEW"]]), 0.24, places=3)
        self.assertAlmostEqual(float(mod_cr[M33_INDEX["SHIM"]]), 10.5, places=2)
        self.assertAlmostEqual(float(mod_cr[M33_INDEX["FL"]]), 10.0, places=2)
        mod_br = apply_diacritics_to_phys33(base, "a̤")
        self.assertGreaterEqual(float(mod_br[M33_INDEX["ASP_G"]]), 0.449)
        self.assertGreaterEqual(float(mod_br[M33_INDEX["CA"]]), 0.099)
        mod_fo = apply_diacritics_to_phys33(base, "p͈")
        self.assertGreaterEqual(float(mod_fo[M33_INDEX["PR"]]), 899.9)
        self.assertGreaterEqual(float(mod_fo[M33_INDEX["SKEW"]]), 0.299)

        # lookup_canonical_m33_pose_norm applies 33D diacritic rules instead of returning raw base pose
        base_norm = normalize_m33(base)
        modal_a_creaky_stub = base.copy()
        modal_a_creaky_stub[M33_INDEX["TCX"]] = -0.65
        modal_a_creaky_stub[M33_INDEX["DP"]] = 0.01
        modal_a_creaky_stub[M33_INDEX["SHIM"]] = 1.5
        fake_bank = {
            "poses_norm": {
                "t": base_norm.copy(),
                "ʃ": base_norm.copy(),
                "ɻ̍": base_norm.copy(),
                "a̰": normalize_m33(modal_a_creaky_stub),
            },
            "sil_pose": base_norm.copy(),
            "syms": ["t", "ʃ", "ɻ̍", "a̰"],
            "feats_unit": np.ones((4, 32), dtype=np.float32) / np.sqrt(32.0),
        }
        out_tw = denormalize_m33(lookup_canonical_m33_pose_norm(fake_bank, "tʷ"))
        self.assertGreater(float(out_tw[M33_INDEX["LP"]]), float(base[M33_INDEX["LP"]]) + 0.5)
        out_she = denormalize_m33(lookup_canonical_m33_pose_norm(fake_bank, "ʃꟹ"))
        self.assertGreater(float(out_she[M33_INDEX["LP"]]), float(base[M33_INDEX["LP"]]) + 0.45)
        # In-vocab creaky entry (e.g. a̰ with near-modal DP=0.01) keeps 20D tract geometry and receives calibrated creaky source
        out_acr = denormalize_m33(lookup_canonical_m33_pose_norm(fake_bank, "a̰"))
        self.assertAlmostEqual(float(out_acr[M33_INDEX["TCX"]]), -0.65, places=3)
        self.assertAlmostEqual(float(out_acr[M33_INDEX["DP"]]), 0.38, places=3)
        self.assertAlmostEqual(float(out_acr[M33_INDEX["SHIM"]]), 10.5, places=2)
        self.assertAlmostEqual(float(out_acr[M33_INDEX["PR"]]), 780.0, places=2)

        # Organic 50 Hz creak pulse modulation preserves non-creaky frames and modulates active creaky frames
        from m33_voice_morph import apply_creak_irregularity_to_synthesis_50hz
        phys_seq = np.tile(mod_cr[None, :], (25, 1)).astype(np.float32)
        f0_seq = np.full(25, 34.0, dtype=np.float32)
        v_seq = np.ones(25, dtype=np.float32)
        mask_seq = np.zeros(25, dtype=bool)
        mask_seq[5:20] = True
        phys_mod, f0_mod = apply_creak_irregularity_to_synthesis_50hz(phys_seq, f0_seq, v_seq, mask_seq)
        np.testing.assert_allclose(f0_mod[:5], 34.0, atol=1e-5)
        self.assertGreater(float(np.std(f0_mod[5:20])), 0.5)
        self.assertGreater(float(np.std(phys_mod[5:20, M33_INDEX["PR"]])), 15.0)
        self.assertGreaterEqual(float(np.min(f0_mod[5:20])), 20.0)
        # Voiced aspirated stop bʰ triggers breathy G2019 offset & M33 VO>1.0 is preserved unclipped
        high_vo = base.copy()
        high_vo[M33_INDEX["VO"]] = 1.25
        mod_bh = apply_diacritics_to_phys33(high_vo, "bʰ")
        self.assertGreaterEqual(float(mod_bh[M33_INDEX["ASP_G"]]), 0.449)
        self.assertAlmostEqual(float(mod_bh[M33_INDEX["VO"]]), 1.25, places=4)

        # P0-3: _M33_LOOKUP_ALIASES is NFC-normalized (no dead keys) and lang_map matches vocab!
        import m33_onnx_runtime as m33rt
        import unicodedata as ud
        for raw_k in ("ɹ\u030a\u0320\u0339", "ɯ\u0308\u031fᵝ", "ɯ\u0308\u031f\u0325ᵝ"):
            self.assertIn(ud.normalize("NFC", raw_k), m33rt._M33_LOOKUP_ALIASES)

        # 27D physical rules also accept ꟹ, ͈, bʰ, tⁿ, tˡ cleanly
        m27 = np.zeros(27, dtype=np.float32)
        m27[18] = 8000.0
        m27_fo = apply_diacritics_to_phys27(m27, "p͈")
        self.assertGreaterEqual(float(m27_fo[18]), 8800.0)
        m27_tn = apply_diacritics_to_phys27(m27, "tⁿ")
        self.assertGreaterEqual(float(m27_tn[7]), 0.549)
        m27_tl = apply_diacritics_to_phys27(m27, "tˡ")
        self.assertLessEqual(float(m27_tl[16]), -0.819)

    def test_toned_ipa_syllables_prosody_steps_contract(self) -> None:
        self.assertEqual(_map_ipa_tone_to_id("55", "ipa", 15), _TONE_ZH_1)
        self.assertEqual(_map_ipa_tone_to_id("214", "ipa", 15), _TONE_ZH_3)
        self.assertEqual(_map_ipa_tone_to_id("51", "ipa", 15), _TONE_ZH_4)

        ipa_syls = [
            {"text": "[lu˥˩]", "phones": ["l", "u"], "tone": "51", "pause_ms": 0.0, "phrase_end": False},
            {"text": "[jɑŋ˥]", "phones": ["j", "ɑ", "ŋ"], "tone": "55", "pause_ms": 180.0, "phrase_end": True},
            {"text": "[wuo˨˩˦]", "phones": ["w", "u", "o"], "tone": "214", "pause_ms": 0.0, "phrase_end": False},
        ]
        gen = prosody_inference_steps(
            "[lu˥˩ jɑŋ˥, wuo˨˩˦]",
            phon_feat_dim=32,
            model_file="test.onnx",
            lang="ipa",
            ipa_syllables=ipa_syls,
            max_lang_id=7,
            max_tone_id=15,
        )
        names, feeds = next(gen)
        self.assertEqual(feeds["phon_feat"].shape, (1, 8, 32))
        self.assertEqual(feeds["tone_stress_id"][0].tolist(), [4, 4, 1, 1, 1, 3, 3, 3])
        # Send synthetic ONNX outputs and verify 1:1 syllable count + inserted pause silence
        n_p = 8
        fake_outputs = [
            np.zeros((1, n_p), dtype=np.float32),          # log_dur -> 80 ms each
            np.zeros((1, n_p, 3), dtype=np.float32),       # f0_st3
            np.full((1, n_p), 2.0, dtype=np.float32),      # voiced_logit
            np.full((1, n_p), -3.0, dtype=np.float32),     # pause_logit
            np.zeros((1, n_p), dtype=np.float32),          # log_pause_dur
        ]
        try:
            gen.send(fake_outputs)
            self.fail("Generator should have terminated")
        except StopIteration as done:
            res = done.value
            self.assertTrue(res["ok"])
            self.assertEqual(len(res["syllables"]), 3)
            # Comma pause inserted between ipa_02 and ipa_03
            sil_kfs = [kf for kf in res["keyframes_neural"] if kf["role"] == "silence"]
            self.assertGreaterEqual(len(sil_kfs), 3)  # leading + internal comma + trailing

    def test_chunked_synthesis_121d_to_104d_slice_alignment(self) -> None:
        from unittest.mock import patch
        import chunked_synthesis as cs

        c121 = np.zeros((1, 10, 121), dtype=np.float32)
        c121[:, :, 78] = 0.42           # exact f0 slot
        c121[:, :, 79:83] = [0.1, 0.2, 0.3, 0.4]  # exact pos4 (u, dt_start, dt_end, log_dur)
        c121[:, :, 87] = 1.0            # exact is_voiced slot
        c121[:, :, 88:120] = np.arange(32, dtype=np.float32) / 32.0  # exact pf32
        c121[:, :, 120] = 1.0           # has_phon
        x_base_26 = np.zeros((1, 10, 26), dtype=np.float32)
        captured = {}

        def fake_m33(cond_104, x_base_33, pin_33, **_kw):
            captured["cond_104"] = cond_104.copy()
            captured["x_base_33"] = x_base_33.copy()
            captured["pin_33"] = pin_33.copy()
            return x_base_33.copy()

        c121[:, :, 52:78] = 0.75  # w_mask active
        with patch.object(cs.LOCAL_MODEL_MANAGER, "require_session", return_value=(object(), None)), \
             patch("m33_onnx_runtime.is_ipa2tract_m33_session", return_value=True), \
             patch.object(cs, "predict_ipa2tract_m33_chunked", side_effect=fake_m33):
            out = cs.predict_ipa2tract_chunked(c121, x_base_26, alpha=1.0)
            self.assertEqual(out.shape, (1, 10, 26))

        got = captured["cond_104"]
        xb33_phys = denormalize_m33(captured["x_base_33"][0, 0])
        np.testing.assert_allclose(got[0, 0, :32], np.arange(32, dtype=np.float32) / 32.0, atol=1e-6)
        self.assertAlmostEqual(float(got[0, 0, 32]), 0.1, places=5)  # prog
        self.assertAlmostEqual(float(got[0, 0, 37]), 1.0, places=5)  # voiced
        # Unmapped M33 DP/REG/ASP_G sit at clean modal rest (NOT 0.5 heavy vocal fry / falsetto!)
        self.assertLess(float(xb33_phys[M33_INDEX["DP"]]), 0.1)
        self.assertLess(float(xb33_phys[M33_INDEX["REG"]]), 0.1)
        # w_mask propagates into pin_33 WITHOUT bleeding M27 PS into M33 DP
        self.assertAlmostEqual(float(captured["pin_33"][0, 0, 0]), 0.75, places=5)
        self.assertEqual(float(captured["pin_33"][0, 0, M33_INDEX["DP"]]), 0.0)

    def test_live_toned_ipa_prosody_onnx_bridge(self) -> None:
        from prosody_bridge import ProsodyBridge

        bridge = ProsodyBridge()
        # Real Chinese-like toned [IPA] phrase mirroring the user's screenshot example
        ipa_syls = [
            {"text": "[lu˥˩]", "phones": ["l", "u"], "tone": "51", "pause_ms": 0.0, "phrase_end": False},
            {"text": "[jɑŋ˥]", "phones": ["j", "ɑ", "ŋ"], "tone": "55", "pause_ms": 0.0, "phrase_end": False},
            {"text": "[tɕi˥˩]", "phones": ["tɕ", "i"], "tone": "51", "pause_ms": 0.0, "phrase_end": False},
            {"text": "[wuo˨˩˦]", "phones": ["w", "u", "o"], "tone": "214", "pause_ms": 180.0, "phrase_end": True},
            {"text": "[tɕi˥˩]", "phones": ["tɕ", "i"], "tone": "51", "pause_ms": 0.0, "phrase_end": False},
            {"text": "[kʰaɪ˥]", "phones": ["kʰ", "a", "ɪ"], "tone": "55", "pause_ms": 0.0, "phrase_end": False},
        ]
        res = bridge.predict({
            "text": "[lu˥˩ jɑŋ˥ tɕi˥˩ wuo˨˩˦, tɕi˥˩ kʰaɪ˥]",
            "lang": "ipa",
            "ipa_syllables": ipa_syls,
            "base_f0": 165.0,
        })
        self.assertTrue(res["ok"])
        self.assertEqual(len(res["syllables"]), len(ipa_syls))
        non_sil = [kf for kf in res["keyframes"] if kf["role"] != "silence"]
        self.assertEqual(len(non_sil), sum(len(s["phones"]) for s in ipa_syls))
        durs = [kf["duration_ms"] for kf in non_sil]
        # Model predicts varied contextual phoneme durations (not flat static constants)
        self.assertGreater(max(durs) - min(durs), 25)
        sil_kfs = [kf for kf in res["keyframes"] if kf["role"] == "silence"]
        self.assertGreaterEqual(len(sil_kfs), 3)  # leading + internal comma + trailing

    def test_mandarin_paren_overrides_and_refined_sandhi(self) -> None:
        from kf_ipa_synth.text2ipa import convert_text_to_timeline
        from prosody_timeline import prosody_inference_steps

        # 1. Explicit parenthetical tone/pinyin overrides (fullwidth & ASCII parens, tone marks, pure digits)
        tl_bu = convert_text_to_timeline("这道题不（bu2）对", lang="zh", tone_sandhi=True)
        self.assertTrue(tl_bu["ok"])
        self.assertEqual([s["text"] for s in tl_bu["syllables"]], ["这", "道", "题", "不", "对"])
        self.assertEqual(tl_bu["syllables"][3]["tone"], "35")
        self.assertEqual(tl_bu["syllables"][3]["tone_note"], "指定")

        tl_bank = convert_text_to_timeline("去银行（hang2）行不行？", lang="zh", tone_sandhi=True)
        self.assertTrue(tl_bank["ok"])
        self.assertEqual([s["text"] for s in tl_bank["syllables"]], ["去", "银", "行", "行", "不", "行"])
        self.assertEqual(tl_bank["syllables"][2]["tone"], "35")
        self.assertEqual(tl_bank["syllables"][2]["tone_note"], "指定")
        self.assertTrue(tl_bank["syllables"][2]["ipa_display"].startswith("x"))
        # Reduplication '行不行' turns middle '不' into neutral tone "0"
        self.assertEqual(tl_bank["syllables"][4]["tone"], "0")
        self.assertEqual(tl_bank["syllables"][4]["tone_note"], "轻声")

        # 2. Automatic '一' / '不' sandhi with ordinal, digit, date, and A一A exceptions
        tl_yi = convert_text_to_timeline("第一名一定要看一看", lang="zh", tone_sandhi=True)
        self.assertEqual([s["text"] for s in tl_yi["syllables"]], ["第", "一", "名", "一", "定", "要", "看", "一", "看"])
        self.assertEqual(tl_yi["syllables"][1]["tone"], "55")  # 第一 -> yi1 (ordinal)
        self.assertEqual(tl_yi["syllables"][3]["tone"], "35")  # 一定 -> yi2 (before 4th tone)
        self.assertEqual(tl_yi["syllables"][7]["tone"], "0")   # 看一看 -> neutral tone

        tl_yi4 = convert_text_to_timeline("一个人一月一日", lang="zh", tone_sandhi=True)
        self.assertEqual(tl_yi4["syllables"][0]["tone"], "35")  # 一个 (ge4) -> yi2
        self.assertEqual(tl_yi4["syllables"][3]["tone"], "55")  # 一月 -> yi1 (date)
        self.assertEqual(tl_yi4["syllables"][5]["tone"], "55")  # 一日 -> yi1 (date)

        # 3. Tone-marked pinyin and pure digit override feed exact tone_stress_id into prosody_inference_steps
        gen = prosody_inference_steps("去银行（háng）行不行？", phon_feat_dim=32, model_file="test", lang="zh", tone_sandhi=True)
        _, feeds = next(gen)
        # Ensure '行(háng)' has tone_stress_id=2 and middle '不' of '行不行' has neutral tone_stress_id=5
        tone_ids = feeds["tone_stress_id"][0].tolist()
        self.assertIn(2, tone_ids)
        self.assertIn(5, tone_ids)

    def test_m33_qta_baseline_ballistic_closure_and_anim_smooth(self) -> None:
        from m33_qta_baseline import compute_m33_qta_baseline_50hz, qta_filter_m27_anim_50_to_200

        raw = np.zeros((20, 33), dtype=np.float32)
        raw[:, 8] = -0.5  # TCX open vowel
        raw[7:10, 8] = 0.85  # 60 ms velar closure burst target
        cl_mask = np.zeros(20, dtype=bool)
        cl_mask[7:10] = True
        slow = compute_m33_qta_baseline_50hz(raw, is_closure_50hz=None)
        fast = compute_m33_qta_baseline_50hz(raw, is_closure_50hz=cl_mask)
        # Ballistic closure stiffness reaches significantly closer to the 60 ms closure target
        self.assertGreater(float(fast[7:10, 8].max()), float(slow[7:10, 8].max()) + 0.10)
        self.assertGreater(float(fast[7:10, 8].max()), 0.72)

        m27_50 = np.zeros((20, 27), dtype=np.float64)
        m27_50[:, 17] = 150.0
        m27_50[7:10, 5] = -0.8
        anim_200 = qta_filter_m27_anim_50_to_200(m27_50, target_n200=78)
        self.assertEqual(anim_200.shape, (78, 27))
        self.assertTrue(np.isfinite(anim_200).all())
        # Linear interpolation has sharp 2nd-order corners at every 50 Hz frame boundary; qTA keeps accel smooth
        lin_200 = np.interp(np.arange(78), np.arange(20) * 4 + 2, m27_50[:, 5])
        self.assertLess(
            float(np.max(np.abs(np.diff(anim_200[:, 5], n=2)))),
            float(np.max(np.abs(np.diff(lin_200, n=2)))),
        )

    def test_keyframe_lite_cond_108_whole_phone_pos4_and_short_release(self) -> None:
        from unittest.mock import patch
        import keyframe_lite as kl
        import chunked_synthesis as cs

        # 200 Hz (5 ms/frame): sil(16) + pʰ closure(12=60ms) + release(2=10ms) + aspiration(8=40ms) + a(16=80ms)
        n = 54
        tract_frame = [0.28, -4.87, -0.07, -4.03, 0.20, 0.23, 0.56, -0.10, 0.08, -2.16, 4.17, -0.29, 2.08, -0.78, -1.80, -2.40, 0.18, 0.13, 0.03]
        spans = [
            {"start_frame": 0, "end_frame": 16, "ipa": "sil", "phase": "silence", "voiced": False},
            {"start_frame": 16, "end_frame": 28, "ipa": "pʰ", "phase": "closure", "voiced": False},
            {"start_frame": 28, "end_frame": 30, "ipa": "pʰ", "phase": "release", "voiced": False},
            {"start_frame": 30, "end_frame": 38, "ipa": "pʰ", "phase": "aspiration", "voiced": False},
            {"start_frame": 38, "end_frame": 54, "ipa": "a", "phase": "normal", "voiced": True},
        ]
        payload = {
            "step_hz": 200,
            "speaker": "JD2",
            "synth_mode": "neural",
            "f0_hz": [140.0] * n,
            "pressure_pa": [0.0] * 16 + [900.0] * (n - 16),
            "tract_frames": [tract_frame] * n,
            "glottis_frames": [[0.04, 0.04, 0.02, 1.22, 0.8, 0.5, 10.0, 0.0]] * n,
            "articulation_spans": spans,
        }
        captured = {}

        def fake_m33_v4(cond_m33, x_base_33, pin_33, **_kw):
            captured["cond"] = cond_m33.copy()
            # Intentionally simulate a slightly leaky raw model RA (+0.15) to verify voiceless guard
            out = x_base_33.copy()
            out[:, M33_INDEX["RA"]] = 0.15
            return out

        with patch("onnx_inference.active_ipa2tract_cond_dim", return_value=108), \
             patch.object(cs, "predict_ipa2tract_m33_chunked", side_effect=fake_m33_v4):
            res, _, _ = kl.apply_annotation_trajectory(payload)

        cond = captured["cond"]
        self.assertEqual(cond.shape[1], 108)
        # Frames covering pʰ (200 Hz [16..38) -> 50 Hz centers 18,22,26,30,34 -> indices 4,5,6,7,8)
        pos_prog = cond[4:9, 32]
        # Whole-phoneme pos4 progresses strictly monotonically across closure->release->aspiration (NEVER resets 3x!)
        self.assertTrue(np.all(np.diff(pos_prog) > 0.0), f"pos4 reset inside stop: {pos_prog}")
        # Phase4 channels [36:40]: closure preserved on 4..6, release marked without wiping closure, aspiration on 7..8
        self.assertTrue(np.all(cond[4:7, 36] > 0.5), f"closure lost: {cond[4:9, 36]}")
        self.assertGreater(float(cond[4:9, 37].max()), 0.5, f"release missing: {cond[4:9, 37]}")
        self.assertGreater(float(cond[7:9, 38].max()), 0.5, f"aspiration missing: {cond[4:9, 38]}")
        # Voiceless guard keeps pʰ strictly unvoiced with non-positive RA
        self.assertTrue(np.all(res["_m33_50hz_voiced"][4:9] == 0.0))
        self.assertTrue(np.all(res["_m33_50hz_phys"][4:9, M33_INDEX["RA"]] <= -0.039))

    def test_glottis_nsf_v3_2_clean_params_applied(self) -> None:
        from m33_onnx_runtime import M33_NEUTRAL, normalize_m33, synthesize_glottis_nsf_v3_24k_np

        T = 25
        phys = np.repeat(M33_NEUTRAL[None, :], T, axis=0)
        phys[:, M33_INDEX["DP"]] = 0.65
        phys[:, M33_INDEX["RA"]] = 0.80
        phys[:, M33_INDEX["PR"]] = 750.0
        m_norm = normalize_m33(phys)
        f0 = np.full(T, 55.0, dtype=np.float32)
        v = np.ones(T, dtype=np.float32)

        har_v31, _ = synthesize_glottis_nsf_v3_24k_np(m_norm, f0, v, nsf_params={"v3_clean_nsf": False}, seed=42)
        har_v32, _ = synthesize_glottis_nsf_v3_24k_np(m_norm, f0, v, nsf_params={"v3_clean_nsf": True, "w_imp_decay": 0.055}, seed=42)
        # Measure 3-8 kHz vs <1 kHz spectral energy ratio: V3.2 natural impulse roll-off is strictly warmer
        spec31 = np.abs(np.fft.rfft(har_v31)) ** 2
        spec32 = np.abs(np.fft.rfft(har_v32)) ** 2
        freqs = np.fft.rfftfreq(len(har_v31), 1.0 / 24000.0)
        lo = (freqs >= 50.0) & (freqs <= 1000.0)
        hi = (freqs >= 3000.0) & (freqs <= 8000.0)
        ratio31 = float(spec31[hi].sum() / (spec31[lo].sum() + 1e-12))
        ratio32 = float(spec32[hi].sum() / (spec32[lo].sum() + 1e-12))
        self.assertLess(ratio32, ratio31 * 0.55)

    def test_decode_guided_alignment_252_vocab_no_name_error(self) -> None:
        src_pkg = str(ENGINE / "model_bundle" / "src")
        if src_pkg not in sys.path:
            sys.path.insert(0, src_pkg)
        from onnx_guided_alignment import decode_guided_alignment

        t_frames, vocab_sz = 40, 252
        flp = np.full((t_frames, vocab_sz), -5.0, dtype=np.float32)
        clp = np.full((t_frames, vocab_sz), -5.0, dtype=np.float32)
        bnd = np.zeros((t_frames, 2), dtype=np.float32)
        sp = np.ones((t_frames,), dtype=np.float32)
        wav = np.ones((t_frames * 320,), dtype=np.float32) * 0.1
        for text, lang in (("算", "zh"), ("swan", "en")):
            mode, err, phones, syls, _en_w, _sc = decode_guided_alignment(
                wav, text, lang, flp, clp, bnd, sp, strict=True,
            )
            self.assertEqual(mode, "guided")
            self.assertIsNone(err)
            self.assertGreater(len(phones), 0)
            self.assertGreater(len(syls), 0)

    @unittest.skipIf(mv is None, "experiments/m33_v2 training vocab module not present")
    def test_m33_allophone_logsumexp_guided_alignment_4_langs(self) -> None:
        src_pkg = str(ENGINE / "model_bundle" / "src")
        if src_pkg not in sys.path:
            sys.path.insert(0, src_pkg)
        from onnx_guided_alignment import decode_guided_alignment

        # Build synthetic narrow-only frame log-probs where broad dead slots (`ɑʊ`, `w`, `ɹ`, `ʃ`, `a` in JA/KO)
        # stay at -15.0 while the model fires ONLY on actual strict-narrow trained IDs (`ä`, `u`, `ɑ+ʊ`, `ɹ̠ꟹ`, `ʃꟹ`, `ɯ̈ᵝ`, `ɐ`, `e̞`).
        def _run_case(text: str, lang: str, seg_spec: list[tuple[int, int, str]]):
            n_f = max(e for _, e, _ in seg_spec) + 5
            flp = np.full((n_f, mv.VOCAB_SIZE), -15.0, dtype=np.float32)
            flp[:, mv.SIL_ID] = -0.1
            for s, e, sym in seg_spec:
                flp[s:e, mv.SIL_ID] = -15.0
                flp[s:e, mv.IPA_TO_ID[sym]] = -0.1
            clp = np.full((n_f, mv.VOCAB_SIZE), -15.0, dtype=np.float32)
            clp[:, mv.BLANK_ID] = -0.05
            bnd = np.zeros((n_f, 2), dtype=np.float32)
            sp = np.ones((n_f,), dtype=np.float32)
            wav = np.ones((n_f * 320,), dtype=np.float32) * 0.1
            return decode_guided_alignment(wav, text, lang, flp, clp, bnd, sp, strict=True)

        # ZH "好": x (5..10), ɑ (10..15), ʊ (15..20) -> G2P emits ['x', 'ɑʊ'], must align exactly [0.10, 0.20] & [0.20, 0.40]!
        m_zh, err_zh, ph_zh, _, _, _ = _run_case("好", "zh", [(5, 10, "x"), (10, 15, "ɑ"), (15, 20, "ʊ")])
        self.assertEqual(m_zh, "guided")
        self.assertIsNone(err_zh)
        self.assertEqual([(p["ipa"], p["start_s"], p["end_s"]) for p in ph_zh], [("x", 0.1, 0.2), ("ɑʊ", 0.2, 0.4)])

        # EN "she": ʃꟹ (6..12), i (12..20) -> G2P emits ['ʃ', 'i']
        m_en, err_en, ph_en, _, _, _ = _run_case("she", "en", [(6, 12, "ʃꟹ"), (12, 20, "i")])
        self.assertEqual(m_en, "guided")
        self.assertIsNone(err_en)
        self.assertEqual([(p["start_s"], p["end_s"]) for p in ph_en], [(0.12, 0.24), (0.24, 0.4)])

        # JA "す": s (4..10), ɯ̟ᵝ (10..18)
        m_ja, err_ja, ph_ja, _, _, _ = _run_case("す", "ja", [(4, 10, "s"), (10, 18, "ɯ̟ᵝ")])
        self.assertEqual(m_ja, "guided")
        self.assertIsNone(err_ja)
        self.assertEqual([(p["start_s"], p["end_s"]) for p in ph_ja], [(0.08, 0.2), (0.2, 0.36)])

        # KO "가": k (5..10), ɐ (10..18)
        m_ko, err_ko, ph_ko, _, _, _ = _run_case("가", "ko", [(5, 10, "k"), (10, 18, "ɐ")])
        self.assertEqual(m_ko, "guided")
        self.assertIsNone(err_ko)
        self.assertEqual([(p["start_s"], p["end_s"]) for p in ph_ko], [(0.1, 0.2), (0.2, 0.36)])

    def test_velic_seal_on_non_nasal_stops_including_japanese_g(self) -> None:
        from types import SimpleNamespace
        from ipa_reference_library import poses as jd2_poses
        from keyframe_lite import apply_annotation_trajectory
        from onnx_inference import apply_unreleased_zero_pressure_200hz

        recorded_a = next(entry["params"] for entry in jd2_poses() if entry["symbol"] == "a")

        def _neutral_tract(n: int) -> list[list[float]]:
            return [list(recorded_a) for _ in range(n)]

        def _neutral_glottis(n: int) -> list[list[float]]:
            return [[0.04, 0.04, 0.04, 1.2, 0.0, 0.4, 0.0, 0.0] for _ in range(n)]

        def _run_traj(
            spans: list[dict],
            total_200: int,
            lang: str | None = None,
        ) -> tuple[dict, np.ndarray, np.ndarray]:
            payload: dict = {
                "step_hz": 200,
                "speaker": "JD2",
                "synth_mode": "neural",
                "pose_source": "model",
                "predict_articulation": True,
                "f0_hz": [140.0] * total_200,
                "pressure_pa": [800.0] * total_200,
                "tract_frames": _neutral_tract(total_200),
                "glottis_frames": _neutral_glottis(total_200),
                "articulation_spans": spans,
            }
            if lang is not None:
                payload["lang"] = lang
            out, rows_50, meta = apply_annotation_trajectory(payload)
            self.assertEqual(meta.get("articulation_model_dims"), 33)
            return out, np.asarray(rows_50, dtype=np.float32), np.asarray(out["_m33_50hz_phys"], dtype=np.float32)

        def _max_vo_for_span(out: dict, rows50: np.ndarray, m33_50: np.ndarray, a200: int, b200: int) -> float:
            tract_vo = float(np.max(np.asarray(out["tract_frames"], dtype=np.float32)[a200:b200, 7]))
            a50 = a200 // 4
            b50 = max(a50 + 1, b200 // 4)
            vo50 = float(np.max(rows50[a50:b50, 7]))
            vo_m33 = float(np.max(m33_50[a50:b50, 7]))
            return max(tract_vo, vo50, vo_m33)

        # 1. English/generic `dip`: d (closure+release), I, p (closure+release) -> VO <= -0.09 across d & p
        dip_spans = [
            {"ipa": "d", "phase": "closure", "start_frame": 0, "end_frame": 16, "voiced": True},
            {"ipa": "d", "phase": "release", "start_frame": 16, "end_frame": 20, "voiced": True},
            {"ipa": "ɪ", "phase": "normal", "start_frame": 20, "end_frame": 44, "voiced": True},
            {"ipa": "p", "phase": "closure", "start_frame": 44, "end_frame": 60, "voiced": False},
            {"ipa": "p", "phase": "release", "start_frame": 60, "end_frame": 64, "voiced": False},
        ]
        out_dip, r50_dip, m33_dip = _run_traj(dip_spans, 64)
        self.assertLessEqual(_max_vo_for_span(out_dip, r50_dip, m33_dip, 0, 20), -0.09 + 1e-5)
        self.assertLessEqual(_max_vo_for_span(out_dip, r50_dip, m33_dip, 44, 64), -0.09 + 1e-5)

        # 2. Unspecified lang `[g, a]` and `[k, a_uml, g, a_uml]` -> non-nasal velar stop `g` keeps VO <= -0.09
        ga_spans = [
            {"ipa": "ɡ", "phase": "closure", "start_frame": 0, "end_frame": 16, "voiced": True},
            {"ipa": "ɡ", "phase": "release", "start_frame": 16, "end_frame": 20, "voiced": True},
            {"ipa": "a", "phase": "normal", "start_frame": 20, "end_frame": 48, "voiced": True},
        ]
        out_ga, r50_ga, m33_ga = _run_traj(ga_spans, 48)
        self.assertLessEqual(_max_vo_for_span(out_ga, r50_ga, m33_ga, 0, 20), -0.09 + 1e-5)

        kaga_spans = [
            {"ipa": "k", "phase": "closure", "start_frame": 0, "end_frame": 16, "voiced": False},
            {"ipa": "k", "phase": "release", "start_frame": 16, "end_frame": 20, "voiced": False},
            {"ipa": "ä", "phase": "normal", "start_frame": 20, "end_frame": 44, "voiced": True},
            {"ipa": "ɡ", "phase": "closure", "start_frame": 44, "end_frame": 60, "voiced": True},
            {"ipa": "ɡ", "phase": "release", "start_frame": 60, "end_frame": 64, "voiced": True},
            {"ipa": "ä", "phase": "normal", "start_frame": 64, "end_frame": 88, "voiced": True},
        ]
        out_kaga_noja, r50_kaga_noja, m33_kaga_noja = _run_traj(kaga_spans, 88, lang=None)
        self.assertLessEqual(_max_vo_for_span(out_kaga_noja, r50_kaga_noja, m33_kaga_noja, 44, 64), -0.09 + 1e-5)

        # 3. With explicit lang='ja', `k`, word-initial `g`, AND intervocalic strict IPA `ɡ` all stay sealed (VO <= -0.09);
        #    explicit nasal `[ŋ]` stays open (VO > 0.0).
        out_ga_ja, r50_ga_ja, m33_ga_ja = _run_traj(ga_spans, 48, lang="ja")
        self.assertLessEqual(_max_vo_for_span(out_ga_ja, r50_ga_ja, m33_ga_ja, 0, 20), -0.09 + 1e-5)

        out_kaga_ja, r50_kaga_ja, m33_kaga_ja = _run_traj(kaga_spans, 88, lang="ja")
        self.assertLessEqual(_max_vo_for_span(out_kaga_ja, r50_kaga_ja, m33_kaga_ja, 0, 20), -0.09 + 1e-5)
        self.assertLessEqual(_max_vo_for_span(out_kaga_ja, r50_kaga_ja, m33_kaga_ja, 44, 64), -0.09 + 1e-5)

        kanga_spans = [
            {"ipa": "k", "phase": "closure", "start_frame": 0, "end_frame": 16, "voiced": False},
            {"ipa": "k", "phase": "release", "start_frame": 16, "end_frame": 20, "voiced": False},
            {"ipa": "ä", "phase": "normal", "start_frame": 20, "end_frame": 44, "voiced": True},
            {"ipa": "ŋ", "phase": "normal", "start_frame": 44, "end_frame": 64, "voiced": True},
            {"ipa": "ä", "phase": "normal", "start_frame": 64, "end_frame": 88, "voiced": True},
        ]
        out_kanga_ja, r50_kanga_ja, m33_kanga_ja = _run_traj(kanga_spans, 88, lang="ja")
        self.assertGreater(_max_vo_for_span(out_kanga_ja, r50_kanga_ja, m33_kanga_ja, 44, 64), 0.0)

        # 4. Nasal release `[d^n, a]` and unreleased nasal `[n_unrel, a]` stay open and unchoked
        dn_spans = [
            {"ipa": "dⁿ", "phase": "closure", "start_frame": 0, "end_frame": 16, "voiced": True},
            {"ipa": "dⁿ", "phase": "nasal_release", "start_frame": 16, "end_frame": 20, "voiced": True},
            {"ipa": "a", "phase": "normal", "start_frame": 20, "end_frame": 44, "voiced": True},
        ]
        out_dn, _, m33_dn = _run_traj(dn_spans, 44)
        dn_t19 = np.asarray(out_dn["tract_frames"], dtype=np.float32)
        self.assertLessEqual(float(np.max(dn_t19[:16, 7])), -0.049)
        self.assertGreaterEqual(float(np.min(dn_t19[16:20, 7])), 0.65)
        self.assertLessEqual(float(np.max(np.asarray(m33_dn, dtype=np.float32)[:4, 7])), -0.049)

        n_unrel_spans = [
            {"ipa": "n̚", "phase": "normal", "start_frame": 0, "end_frame": 20, "voiced": True},
            {"ipa": "a", "phase": "normal", "start_frame": 20, "end_frame": 44, "voiced": True},
        ]
        out_nunrel, _, _ = _run_traj(n_unrel_spans, 44)
        self.assertGreater(float(np.max(np.asarray(out_nunrel["tract_frames"], dtype=np.float32)[:20, 7])), 0.0)
        self.assertGreater(float(np.min(np.asarray(out_nunrel["pressure_pa"], dtype=np.float32)[15:20])), 400.0)

        pr = np.zeros((44, 27), dtype=np.float64)
        pr[:, 18] = 8000.0
        pr_out = apply_unreleased_zero_pressure_200hz(
            pr,
            [
                SimpleNamespace(ipa="n̚", start_sec=0.0, end_sec=0.10, is_sil=False),
                SimpleNamespace(ipa="a", start_sec=0.10, end_sec=0.22, is_sil=False),
            ],
            ["hold", "normal"],
        )
        np.testing.assert_allclose(pr_out[:, 18], pr[:, 18])

    def test_short_space_pause_coarticulation_and_aerodynamic_edge_tapering(self) -> None:
        from ipa_reference_library import poses as jd2_poses
        from keyframe_lite import apply_annotation_trajectory

        recorded_a = next(entry["params"] for entry in jd2_poses() if entry["symbol"] == "a")
        glottis_frame = [0.04, 0.04, 0.04, 1.2, 0.0, 0.4, 0.0, 0.0]

        # 1. Vowel-to-vowel 60 ms space pause (`[x, w, a]` <60ms sil> `[y_non_syl, epsilon]`):
        #    aerodynamic pre-pause taper + 20ms breathy tail + quiet middle valley + post-pause swell + vocal tract coarticulation
        gap_f = 12  # 60 ms @ 200 Hz
        spans_vv = [
            {"ipa": "x", "phase": "normal", "start_frame": 0, "end_frame": 16, "voiced": False},
            {"ipa": "w", "phase": "normal", "start_frame": 16, "end_frame": 28, "voiced": True},
            {"ipa": "a", "phase": "normal", "start_frame": 28, "end_frame": 56, "voiced": True},
            {"ipa": "sil", "phase": "silence", "start_frame": 56, "end_frame": 56 + gap_f, "voiced": False},
            {"ipa": "y̯", "phase": "normal", "start_frame": 56 + gap_f, "end_frame": 56 + gap_f + 14, "voiced": True},
            {"ipa": "ɛ", "phase": "normal", "start_frame": 56 + gap_f + 14, "end_frame": 56 + gap_f + 44, "voiced": True},
        ]
        n_vv = 56 + gap_f + 44
        out_vv, r50_vv, _ = apply_annotation_trajectory({
            "step_hz": 200,
            "speaker": "JD2",
            "synth_mode": "neural",
            "pose_source": "model",
            "predict_articulation": True,
            "f0_hz": [190.0] * 56 + [165.0] * gap_f + [180.0] * 44,
            "pressure_pa": [800.0] * 56 + [0.0] * gap_f + [800.0] * 44,
            "tract_frames": [list(recorded_a)] * n_vv,
            "glottis_frames": [list(glottis_frame)] * n_vv,
            "articulation_spans": spans_vv,
        })
        pr200 = np.asarray(out_vv["pressure_pa"], dtype=np.float32)
        m33_50 = np.asarray(out_vv["_m33_50hz_phys"], dtype=np.float32)
        v_50 = np.asarray(out_vv["_m33_50hz_voiced"], dtype=np.float32)

        # Pre-pause pressure tapers downward instead of slamming 900 -> 0 in 1 frame
        self.assertLess(float(pr200[55]), float(pr200[48]) * 0.65)
        # First 20 ms of short internal pause carries soft breathy decay, followed by clean 0 Pa valley
        self.assertGreater(float(pr200[56]), 30.0)
        self.assertLess(float(pr200[56]), float(pr200[48]) * 0.45)
        self.assertAlmostEqual(float(pr200[60]), 0.0, places=3)
        self.assertAlmostEqual(float(pr200[67]), 0.0, places=3)
        self.assertAlmostEqual(float(v_50[16]), 0.0, places=4)
        # Post-pause voiced onset swells smoothly up instead of jumping straight to full pressure
        self.assertLess(float(pr200[68]), float(pr200[73]) * 0.70)
        # Articulator LP/TB glides smoothly across the 60 ms pause (intermediate frame stays between endpoints)
        lp_pre = float(m33_50[13, 2])
        lp_mid = float(m33_50[15, 2])
        lp_post = float(m33_50[17, 2])
        self.assertGreaterEqual(lp_mid, min(lp_pre, lp_post) - 0.15)
        self.assertLessEqual(lp_mid, max(lp_pre, lp_post) + 0.15)

        # 2. Stop followed by pause or pause followed by stop keeps closure/release edges untouched (crisp stop burst)
        spans_stop = [
            {"ipa": "t", "phase": "closure", "start_frame": 0, "end_frame": 16, "voiced": False},
            {"ipa": "t", "phase": "release", "start_frame": 16, "end_frame": 20, "voiced": False},
            {"ipa": "a", "phase": "normal", "start_frame": 20, "end_frame": 40, "voiced": True},
            {"ipa": "sil", "phase": "silence", "start_frame": 40, "end_frame": 52, "voiced": False},
            {"ipa": "p", "phase": "closure", "start_frame": 52, "end_frame": 68, "voiced": False},
            {"ipa": "p", "phase": "release", "start_frame": 68, "end_frame": 72, "voiced": False},
            {"ipa": "a", "phase": "normal", "start_frame": 72, "end_frame": 96, "voiced": True},
        ]
        n_st = 96
        out_st, _, _ = apply_annotation_trajectory({
            "step_hz": 200,
            "speaker": "JD2",
            "synth_mode": "neural",
            "pose_source": "model",
            "predict_articulation": True,
            "f0_hz": [165.0] * n_st,
            "pressure_pa": [800.0] * 40 + [0.0] * 12 + [800.0] * 44,
            "tract_frames": [list(recorded_a)] * n_st,
            "glottis_frames": [list(glottis_frame)] * n_st,
            "articulation_spans": spans_stop,
        })
        pr_st = np.asarray(out_st["pressure_pa"], dtype=np.float32)
        self.assertGreater(float(pr_st[52]), 500.0)

    def test_japanese_devoiced_vowels_no_fricative_keyerror(self) -> None:
        from m33_onnx_runtime import (
            M33_NEUTRAL,
            apply_diacritics_to_phys33,
            load_canonical_m33_poses,
            lookup_canonical_m33_pose_norm,
        )
        from model_registry_runtime import LOCAL_MODEL_MANAGER

        base_m33 = M33_NEUTRAL.copy()
        for sym in ("ɯ̈ᵝ̥", "ɯᵝ̥", "i̥", "s̥", "u̥"):
            phys = apply_diacritics_to_phys33(base_m33, sym)
            self.assertEqual(phys.shape, (33,))
            self.assertTrue(bool(np.all(np.isfinite(phys))))

        bank = load_canonical_m33_poses(LOCAL_MODEL_MANAGER.active_path("IPA2Tract-Lite"))
        for sym in ("kʲ", "o̞", "ɰᵝ", "ä", "i", "t", "e̞", "ŋ̩", "d", "s", "ɯ̈ᵝ̥", "n"):
            pose = lookup_canonical_m33_pose_norm(bank, sym)
            self.assertEqual(pose.shape, (33,))
            self.assertTrue(bool(np.all(np.isfinite(pose))))

    def test_japanese_english_diacritics_skip_legacy_posebank_overwrite(self) -> None:
        from pathlib import Path
        from unittest.mock import patch
        import onnxruntime as ort
        import keyframe_lite as kl
        import model_registry_runtime as mrr
        from validation import TRACT19_JD2_MAX, TRACT19_JD2_MIN

        tract_default = ((TRACT19_JD2_MIN + TRACT19_JD2_MAX) * 0.5).tolist()
        glottis_frame = [0.03, 0.03, 0.01, 1.2, 0.85, 0.5, 0.0, 0.0]

        def _build_spans(items, lang: str):
            spans = []
            cur = 0
            for ipa, ph, dur_ms, voiced in items:
                nf = dur_ms // 5
                spans.append({
                    "ipa": ipa,
                    "phase": ph,
                    "start_frame": cur,
                    "end_frame": cur + nf,
                    "start_sample": cur * 240,
                    "end_sample": (cur + nf) * 240,
                    "voiced": voiced,
                    "lang": lang,
                    "locked": False,
                    "pose_protected": False,
                    "pressure_locked": False,
                    "phonation_locked": False,
                    "phonation": "silence" if ph == "silence" else "auto",
                })
                cur += nf
            return spans, cur

        ja_items = [
            ("sil", "silence", 60, False),
            ("kʲ", "closure", 45, False), ("kʲ", "release", 20, False),
            ("j", "normal", 25, True), ("o̞", "normal", 85, True),
            ("o̞", "normal", 60, True), ("ɰᵝ", "normal", 60, True),
            ("ä", "normal", 65, True), ("i", "normal", 110, True),
            ("t", "closure", 55, False), ("t", "release", 20, False),
            ("e̞", "normal", 90, True), ("ŋ̩", "normal", 70, True),
            ("s", "normal", 110, False), ("ɯ̈ᵝ̥", "normal", 55, False),
            ("n", "normal", 80, True), ("e̞", "normal", 120, True),
            ("sil", "silence", 80, False),
        ]
        ja_spans, n_ja = _build_spans(ja_items, "ja")
        en_items = [
            ("sil", "silence", 60, False),
            ("ɹ̠ʷ", "normal", 75, True),
            ("a̠", "normal", 95, True),
            ("ɪ̯", "normal", 65, True),
            ("t", "closure", 50, False), ("t", "release", 20, False),
            ("sil", "silence", 80, False),
        ]
        en_spans, n_en = _build_spans(en_items, "en")

        def _make_payload(spans, n_f, lang: str):
            return {
                "speaker": "JD2",
                "step_hz": 200,
                "sample_count": n_f * 240,
                "f0_hz": [165.0] * n_f,
                "pressure_pa": [0.0 if sp["phase"] == "silence" else 750.0 for sp in spans for _ in range(sp["end_frame"] - sp["start_frame"])],
                "tract_frames": [tract_default] * n_f,
                "glottis_frames": [glottis_frame] * n_f,
                "articulation_spans": spans,
                "synth_mode": "neural",
                "pose_source": "model",
                "lang": lang,
            }

        captured_targets = []
        orig_apply = kl.apply_articulator_targets

        def _spy_apply(rows_200, targets, bell, predict_area):
            captured_targets.append(list(targets))
            return orig_apply(rows_200, targets, bell, predict_area)

        # 1. Local M33: Japanese & English diacritics must trigger zero legacy PoseBank targets (and zero KeyError)
        with patch.object(kl, "apply_articulator_targets", side_effect=_spy_apply):
            _, _, m_ja_m33 = kl.apply_annotation_trajectory(_make_payload(ja_spans, n_ja, "ja"))
            _, _, m_en_m33 = kl.apply_annotation_trajectory(_make_payload(en_spans, n_en, "en"))
        self.assertEqual(m_ja_m33["articulation_model_dims"], 33)
        self.assertEqual(m_en_m33["articulation_model_dims"], 33)
        self.assertEqual(len(captured_targets[-2]), 0)
        self.assertEqual(len(captured_targets[-1]), 0)

        # 2. Legacy 26D Web: Japanese & English diacritics skip PoseBank overwrite, while explicit OOV `a̹` stays anchored
        import chunked_synthesis as cs
        import onnx_inference as oi

        repo_root = Path(__file__).resolve().parents[2]
        web_dir = repo_root / "assets" / "web-synthesis"
        web_ipa = web_dir / "IPA2Tract-Lite.onnx"
        web_area = web_dir / "Tract2Area-Proxy.onnx"
        web_canonical = web_dir / "canonical-ipa-poses-narrow.json"
        if web_ipa.is_file() and web_area.is_file() and web_canonical.is_file():
            sess_ipa = ort.InferenceSession(str(web_ipa), providers=["CPUExecutionProvider"])
            sess_area = ort.InferenceSession(str(web_area), providers=["CPUExecutionProvider"])

            class _FakeWebReg:
                def require_session(self, name: str, *, device: str = "cpu"):
                    return (sess_ipa if name == "IPA2Tract-Lite" else sess_area), "cpu"

                def is_enabled(self, name: str) -> bool:
                    return name in ("IPA2Tract-Lite", "Tract2Area-Proxy")

                def model_version_key(self, name: str) -> str:
                    return f"{name}/web-test"

                def active_path(self, name: str) -> Path:
                    return web_dir / f"{name}.onnx"

            fake_reg = _FakeWebReg()
            oov_spans, n_oov = _build_spans([
                ("sil", "silence", 60, False),
                ("a̹", "normal", 160, True),
                ("sil", "silence", 80, False),
            ], "ipa")

            fallback_json = repo_root / "engine" / "model_bundle" / "packages" / "kf_ipa_synth" / "assets" / "jd2_starter_fallback_poses.json"
            with patch.object(mrr, "LOCAL_MODEL_MANAGER", fake_reg), \
                 patch.object(oi, "LOCAL_MODEL_MANAGER", fake_reg), \
                 patch.object(cs, "LOCAL_MODEL_MANAGER", fake_reg), \
                 patch.object(kl, "_resolve_canonical_poses_path", return_value=(web_canonical, fallback_json)), \
                 patch.object(kl, "apply_articulator_targets", side_effect=_spy_apply):
                captured_targets.clear()
                _, _, m_ja_26 = kl.apply_annotation_trajectory(_make_payload(ja_spans, n_ja, "ja"))
                _, _, m_en_26 = kl.apply_annotation_trajectory(_make_payload(en_spans, n_en, "en"))
                _, _, m_oov_26 = kl.apply_annotation_trajectory(_make_payload(oov_spans, n_oov, "ipa"))
            self.assertEqual(m_ja_26["articulation_model_dims"], 26)
            self.assertEqual(m_en_26["articulation_model_dims"], 26)
            self.assertEqual(m_oov_26["articulation_model_dims"], 26)
            self.assertEqual(len(captured_targets[0]), 0)
            self.assertEqual(len(captured_targets[1]), 0)
            self.assertGreater(len(captured_targets[2]), 0)

    def test_detect_prosody_vocab_limits_contrasts_ja_tones(self) -> None:
        from pathlib import Path
        import onnxruntime as ort
        import onnx_inference as oi

        repo_root = Path(__file__).resolve().parents[2]
        web_prosody = repo_root / "assets" / "web-synthesis" / "Text2Prosody-Lite.onnx"
        desk_prosody = repo_root / "engine" / "model_bundle" / "models" / "Text2Prosody-Lite" / "text2prosody_lite.onnx"
        oi.clear_prosody_vocab_cache()
        try:
            if web_prosody.is_file():
                sess_web = ort.InferenceSession(str(web_prosody), providers=["CPUExecutionProvider"])
                self.assertEqual(oi._detect_prosody_vocab_limits(sess_web, 32), (7, 15))
            if desk_prosody.is_file():
                sess_desk = ort.InferenceSession(str(desk_prosody), providers=["CPUExecutionProvider"])
                self.assertEqual(oi._detect_prosody_vocab_limits(sess_desk, 32), (7, 15))
        finally:
            oi.clear_prosody_vocab_cache()

    def test_prosody_timeline_ja_fixes_vowel_yoon_devoicing_and_tone_ids(self) -> None:
        from prosody_timeline import _is_vowel_or_syllabic, _map_ipa_tone_to_id, _pair_ja_yoon_phones, prosody_inference_steps

        # 1. NFD vowel & syllabic nasal detection (Bug J1/J2)
        self.assertTrue(_is_vowel_or_syllabic("ä"))
        self.assertTrue(_is_vowel_or_syllabic("ŋ̩"))
        self.assertFalse(_is_vowel_or_syllabic("kʲ"))

        # 2. Yōon pairing (Bug J3)
        self.assertEqual(_pair_ja_yoon_phones(["kʲ", "j", "o̞"]), [["kʲ", "j"], ["o̞"]])

        # 3. Tone mapping fixes: empty ja tone -> _TONE_NONE (0), no untrained 13..15 (Bug C)
        self.assertEqual(_map_ipa_tone_to_id("", "ja", 15), 0)
        self.assertNotIn(_map_ipa_tone_to_id("33", "ipa", 15), (13, 14, 15))
        self.assertNotIn(_map_ipa_tone_to_id("22", "ipa", 15), (13, 14, 15))

        # 4. Devoiced high vowel (ɯ̥̈ᵝ), precomposed ä, yōon kʲjo̞, and Desktop pitch_scale=1.0
        ja_moras = [
            {"text": "きょ", "ipa": "kʲjo̞", "tone": "H↘", "pause_ms": 0, "phrase_end": False, "accent_phrase_end": False},
            {"text": "わ", "ipa": "ɰᵝä", "tone": "L", "pause_ms": 0, "phrase_end": False, "accent_phrase_end": True},
            {"text": "す", "ipa": "sɯ̥̈ᵝ", "tone": "L", "pause_ms": 0, "phrase_end": True, "accent_phrase_end": True},
            {"text": "ん", "ipa": "ŋ̩", "tone": "L", "pause_ms": 0, "phrase_end": True, "accent_phrase_end": True},
        ]
        gen = prosody_inference_steps(
            "きょわすん",
            phon_feat_dim=32,
            model_file="test",
            lang="ja",
            pitch_scale=1.35,
            ja_moras=ja_moras,
            max_lang_id=7,
            max_tone_id=15,
        )
        _, feeds = next(gen)
        # Logical phones: [kʲ(paired w/ j), o̞, ɰᵝ, ä, s, ɯ̥̈ᵝ, ŋ̩] -> 7 logical phones
        self.assertEqual(int(feeds["pos_struct"].shape[1]), 7)
        # ä (index 3) and ŋ̩ (index 6) MUST have is_vowel == 1.0
        self.assertEqual(float(feeds["pos_struct"][0, 3, 1]), 1.0)
        self.assertEqual(float(feeds["pos_struct"][0, 6, 1]), 1.0)
        n_p = int(feeds["pos_struct"].shape[1])
        # High +10 st raw prediction would jump to +13.5 st if 1.35 applied; eff_pitch_scale=1.0 caps scaling.
        f0_st3 = np.full((1, n_p, 3), 10.0, dtype=np.float32)
        fake_outputs = [
            np.zeros((1, n_p), dtype=np.float32),
            f0_st3,
            np.full((1, n_p), 5.0, dtype=np.float32),
            np.full((1, n_p), -3.0, dtype=np.float32),
            np.zeros((1, n_p), dtype=np.float32),
        ]
        try:
            gen.send(fake_outputs)
            self.fail("Expected StopIteration")
        except StopIteration as done:
            res = done.value
            self.assertTrue(res["ok"])
            # Output keyframes preserve all expanded yōon phones (kʲ, j, o̞ -> 3 frames + 2+2+1 = 8 non-sil)
            non_sil = [kf for kf in res["keyframes_neural"] if kf["role"] != "silence"]
            self.assertEqual(len(non_sil), 8)
            # Desktop native JA eff_pitch_scale=1.0: 165 * 2^(10/12) = 294.0 Hz (NOT 359 Hz!)
            max_hz = max(pt["hz"] for pt in res["f0_knots_neural"])
            self.assertLess(max_hz, 300.0)
            # Devoiced vowel ɯ̥̈ᵝ (card index 5) must remain unvoiced with 0 F0 knots during its span
            devoiced_card = res["phone_cards"][5]
            self.assertEqual(devoiced_card["ipa"], "ɯ̥̈ᵝ")
            self.assertFalse(devoiced_card["voiced"])
            knots_in_devoiced = [
                pt for pt in res["f0_knots_neural"]
                if devoiced_card["start_s"] < pt["t"] < devoiced_card["end_s"]
            ]
            self.assertEqual(knots_in_devoiced, [])

    def test_affricate_equivalence_protection_rules(self) -> None:
        import json
        import keyframe_lite as kl

        bank = load_canonical_m33_poses()
        dyn_bank = load_ref_dynamic_m33_bank()
        pose_bank = kl.default_pose_bank()

        equiv_groups = [
            ("dʑ", "ȡʑ", "d͡ʑ", "ȡ͡ʑ", "d̠ʑ", "d̠͡ʑ", "ʥ"),
            ("tɕ", "ȶɕ", "t͡ɕ", "ȶ͡ɕ", "t̠ɕ", "t̠͡ɕ", "ʨ"),
            ("tɕʰ", "ȶɕʰ", "ʨʰ"),
            ("tɕ͈", "ȶɕ͈", "ʨ͈"),
            ("tʂ", "ʈʂ", "t͡ʂ", "ʈ͡ʂ", "t̠ʂ", "ꭧ"),
            ("tʂʰ", "ʈʂʰ", "ꭧʰ"),
            ("dʐ", "ɖʐ", "d͡ʐ", "ɖ͡ʐ", "d̠ʐ", "ꭦ"),
            ("ts", "t͡s", "ʦ"),
            ("tsʰ", "ʦʰ"),
            ("dz", "d͡z", "ʣ"),
            ("tʃ", "t͡ʃ", "t̠ʃ", "ʧ"),
            ("tʃʰ", "ʧʰ"),
            ("tʃꟹʰ", "ʧꟹʰ", "t̠ʃꟹʰ"),
            ("dʒ", "d͡ʒ", "d̠ʒ", "ʤ"),
            ("pf", "p͡f", "p̪f", "p̪͡f"),
            ("pfʰ", "p̪fʰ"),
            ("b̪v", "b̪͡v", "bv", "b͡v"),
            ("t̪θ", "t̪͡θ", "tθ", "t͡θ"),
            ("t̪θʰ", "tθʰ"),
            ("d̪ð", "d̪͡ð", "dð", "d͡ð"),
            ("ɡɣ", "gɣ", "ɡ͡ɣ", "g͡ɣ"),
            ("pɸ", "p͡ɸ"),
            ("bβ", "b͡β"),
            ("cç", "c͡ç"),
            ("ɟʝ", "ɟ͡ʝ"),
            ("kx", "k͡x"),
            ("qχ", "q͡χ"),
            ("ɢʁ", "ɢ͡ʁ"),
            ("ʡħ", "ʡ͡ħ"),
            ("ʡʕ", "ʡ͡ʕ"),
            ("tɬ", "t͡ɬ"),
            ("dɮ", "d͡ɮ"),
            ("ʈꞎ", "tꞎ", "ʈ͡ꞎ"),
            ("ɖ𝼅", "d𝼅", "ɖ͡𝼅"),
            ("t̪s̪", "t̪͡s̪", "t̪s", "ts̪"),
            ("d̪z̪", "d̪͡z̪", "d̪z", "dz̪"),
            ("t̠s̠", "t̠͡s̠", "t̠s", "ts̠"),
            ("d̠z̠", "d̠͡z̠", "d̠z", "dz̠"),
            ("t͇s͇", "t͇s", "ts͇"),
            ("d͇z͇", "d͇z", "dz͇"),
            ("p͆f͆", "p͆f", "pf͆"),
            ("b͆v͆", "b͆v", "bv͆"),
            ("t̼θ̼", "t̼θ", "tθ̼"),
            ("d̼ð̼", "d̼ð", "dð̼"),
            ("tɕ", "ȡʑ̥", "dʑ̥", "ʥ̥"),
            ("dʑ", "ȶɕ̬", "tɕ̬", "ʨ̬"),
            ("tʂ", "ɖʐ̥", "dʐ̥"),
            ("dʐ", "ʈʂ̬", "tʂ̬"),
        ]

        for group in equiv_groups:
            ref = group[0]
            ref_32 = ipa_to_phon_features_32(ref)
            ref_22 = ipa_to_phon_features(ref)
            ref_exact = is_exact_canonical_m33_symbol(bank, ref)
            ref_pose = lookup_canonical_m33_pose_norm(bank, ref)
            ref_cl = lookup_canonical_m33_pose_norm(bank, ref, is_closure=True)
            ref_asp = lookup_canonical_m33_pose_norm(bank, ref, is_aspiration=True)
            ref_dyn = lookup_ref_dynamic_m33_template(dyn_bank, ref)
            ref_dyn_key = ref_dyn.get("symbol") if ref_dyn else None
            ref_mask = compute_m33_organ_mask_20(ref)
            ref_kf26 = pose_bank.raw_lookup_kf26(ref)
            for cand in group[1:]:
                np.testing.assert_allclose(ipa_to_phon_features_32(cand), ref_32, atol=0.0, err_msg=f"32D mismatch: {ref} vs {cand}")
                np.testing.assert_allclose(ipa_to_phon_features(cand), ref_22, atol=0.0, err_msg=f"22D mismatch: {ref} vs {cand}")
                self.assertEqual(is_exact_canonical_m33_symbol(bank, cand), ref_exact, f"in-vocab mismatch: {ref} vs {cand}")
                np.testing.assert_allclose(lookup_canonical_m33_pose_norm(bank, cand), ref_pose, atol=0.0, err_msg=f"M33 pose mismatch: {ref} vs {cand}")
                np.testing.assert_allclose(lookup_canonical_m33_pose_norm(bank, cand, is_closure=True), ref_cl, atol=0.0, err_msg=f"M33 closure mismatch: {ref} vs {cand}")
                np.testing.assert_allclose(lookup_canonical_m33_pose_norm(bank, cand, is_aspiration=True), ref_asp, atol=0.0, err_msg=f"M33 aspiration mismatch: {ref} vs {cand}")
                cand_dyn = lookup_ref_dynamic_m33_template(dyn_bank, cand)
                cand_dyn_key = cand_dyn.get("symbol") if cand_dyn else None
                self.assertEqual(cand_dyn_key, ref_dyn_key, f"dyn bank mismatch: {ref} vs {cand}")
                np.testing.assert_allclose(compute_m33_organ_mask_20(cand), ref_mask, atol=0.0, err_msg=f"organ mask mismatch: {ref} vs {cand}")
                np.testing.assert_allclose(pose_bank.raw_lookup_kf26(cand), ref_kf26, atol=0.0, err_msg=f"kf26 pose mismatch: {ref} vs {cand}")

        # End-to-end trajectory parity when M33 IPA2Tract-Lite ONNX is available
        tract_frame = [0.28, -4.87, -0.07, -4.03, 0.20, 0.23, 0.56, -0.10, 0.08, -2.16, 4.17, -0.29, 2.08, -0.78, -1.80, -2.40, 0.18, 0.13, 0.03]

        def _run_e2e_pair(a: str, b: str, voiced: bool) -> None:
            def _make(sym: str) -> dict:
                spans = [
                    {"start_frame": 0, "end_frame": 10, "ipa": "sil", "phase": "silence", "voiced": False},
                    {"start_frame": 10, "end_frame": 22, "ipa": sym, "phase": "closure", "voiced": voiced},
                    {"start_frame": 22, "end_frame": 25, "ipa": sym, "phase": "release", "voiced": voiced},
                    {"start_frame": 25, "end_frame": 34, "ipa": sym, "phase": "aspiration", "voiced": voiced},
                    {"start_frame": 34, "end_frame": 50, "ipa": "a", "phase": "normal", "voiced": True},
                ]
                return {
                    "step_hz": 200,
                    "speaker": "JD2",
                    "synth_mode": "neural",
                    "f0_hz": [165.0] * 50,
                    "pressure_pa": [0.0] * 10 + [850.0] * 40,
                    "tract_frames": [tract_frame] * 50,
                    "glottis_frames": [[0.04, 0.04, 0.02, 1.22, 0.8, 0.5, 10.0, 0.0]] * 50,
                    "articulation_spans": spans,
                }

            ra, rows_a, _ = kl.apply_annotation_trajectory(_make(a))
            rb, rows_b, _ = kl.apply_annotation_trajectory(_make(b))
            np.testing.assert_allclose(ra["_m33_50hz_phys"], rb["_m33_50hz_phys"], atol=0.0, err_msg=f"e2e M33 mismatch: {a} vs {b}")
            np.testing.assert_allclose(rows_a, rows_b, atol=0.0, err_msg=f"e2e M27 rows mismatch: {a} vs {b}")
            np.testing.assert_allclose(np.asarray(ra["tract_frames"], dtype=np.float32), np.asarray(rb["tract_frames"], dtype=np.float32), atol=0.0, err_msg=f"e2e tract_frames mismatch: {a} vs {b}")

        for a, b, voiced in (
            ("dʑ", "ȡʑ", True),
            ("dʑ", "ʥ", True),
            ("tɕ", "ȶɕ", False),
            ("tɕ", "ʨ", False),
            ("tʂ", "ʈʂ", False),
            ("dʐ", "ɖʐ", True),
            ("pf", "p̪f", False),
            ("ɡɣ", "gɣ", True),
            ("pɸ", "p͡ɸ", False),
            ("t̪θ", "tθ", False),
            ("b̪v", "bv", True),
        ):
            _run_e2e_pair(a, b, voiced)

        # Non-collision protection guards
        validate_ipa_diacritics("t̠͡s̟")  # valid mixed-place affricate must NOT raise
        self.assertNotEqual(canonicalize_affricate_ipa("t̠͡s̟"), canonicalize_affricate_ipa("t̠s̠"))
        self.assertNotEqual(canonicalize_affricate_ipa("t̠s̟"), canonicalize_affricate_ipa("t̠s̠"))
        for solo in ("ȶ", "ȡ", "ȵ"):
            self.assertEqual(canonicalize_affricate_ipa(solo), solo)
            self.assertEqual(canonicalize_ipa_lookup(solo), solo)
            if dyn_bank and solo in (dyn_bank.get("templates") or {}):
                tmpl = lookup_ref_dynamic_m33_template(dyn_bank, solo)
                self.assertIsNotNone(tmpl)
                self.assertEqual(tmpl.get("symbol"), solo)
        self.assertGreater(float(np.max(np.abs(ipa_to_phon_features_32("tʃ") - ipa_to_phon_features_32("tɕ")))), 0.1)
        self.assertGreater(float(np.max(np.abs(ipa_to_phon_features_32("tʃ") - ipa_to_phon_features_32("tʂ")))), 0.1)
        self.assertGreater(float(np.max(np.abs(ipa_to_phon_features_32("tɕ") - ipa_to_phon_features_32("tʂ")))), 0.1)
        self.assertGreater(float(np.max(np.abs(ipa_to_phon_features_32("tʃ̺") - ipa_to_phon_features_32("tʂ")))), 0.05)

        vocab_path = ENGINE / "model_bundle" / "models" / "Vox2Align-Lite" / "vox2align_m33_vocab.json"
        if vocab_path.is_file():
            vocab_list = json.loads(vocab_path.read_text(encoding="utf-8"))["vocab"]
            for sym in vocab_list:
                self.assertEqual(canonicalize_affricate_ipa(sym), sym, f"ALIGN_M33_VOCAB entry mutated: {sym}")

    def test_plan_a_nasalized_vowels_and_all_diacritic_fixes(self) -> None:
        import keyframe_lite as kl
        from m27_bridge import _parse_neural_trill_spans
        from m33_onnx_runtime import (
            denormalize_m33,
            load_canonical_m33_poses,
            lookup_canonical_m33_pose_norm,
            normalize_m33,
        )
        from onnx_inference import predict_tract_area_cm2
        from trills import _is_voiceless_trill
        from validation import validate_tract19_frames

        from kf_ipa_synth.phonetics import PHON_FEAT_NAMES_32, ipa_to_phon_features_32

        tract_frame = [float(x) for x in (0.5 * (kl.TRACT19_JD2_MIN + kl.TRACT19_JD2_MAX))]

        def _run_seq(phones, *, mode: str = "neural"):
            spans = [{"start_frame": 0, "end_frame": 16, "ipa": "sil", "phase": "silence", "voiced": False}]
            cur = 16
            for item in phones:
                ipa, n_f = item[0], item[1]
                ph = item[2] if len(item) > 2 else "normal"
                v = item[3] if len(item) > 3 else True
                spans.append({"start_frame": cur, "end_frame": cur + n_f, "ipa": ipa, "phase": ph, "voiced": v})
                cur += n_f
            spans.append({"start_frame": cur, "end_frame": cur + 16, "ipa": "sil", "phase": "silence", "voiced": False})
            tot = cur + 16
            res, rows200, _ = kl.apply_annotation_trajectory({
                "step_hz": 200,
                "speaker": "JD2",
                "synth_mode": mode,
                "pose_source": "model",
                "f0_hz": [180.0] * tot,
                "pressure_pa": [0.0] * 16 + [800.0] * (tot - 32) + [0.0] * 16,
                "tract_frames": [tract_frame] * tot,
                "glottis_frames": [[0.04, 0.04, 0.02, 1.22, 0.8, 0.5, 10.0, 0.0]] * tot,
                "articulation_spans": spans,
            })
            return res, rows200

        # 1. Suzhou ȵiã (NFC & NFD) stays open in oral tract + open velum, never collapses into alveolar [n]
        res_nfc, _ = _run_seq([("ȵ", 16), ("i", 16), ("ã", 52)])
        res_nfd, _ = _run_seq([("ȵ", 16), ("i", 16), ("a\u0303", 52)])
        m33_nfc = np.asarray(res_nfc["_m33_50hz_phys"], dtype=np.float32)
        m33_nfd = np.asarray(res_nfd["_m33_50hz_phys"], dtype=np.float32)
        np.testing.assert_allclose(m33_nfc, m33_nfd, atol=1e-4)
        areas_nia = predict_tract_area_cm2(normalize_m33(m33_nfc)[:, :20])
        self.assertGreater(float(np.min(areas_nia[14:23, 2])), 1.0)
        self.assertGreater(float(np.median(m33_nfc[14:23, 7])), 0.35)
        self.assertGreater(float(np.median(areas_nia[14:23, 5])), 0.30)

        # Standalone non-high & high nasalized vowels retain open oral tract + open velum
        for sym in ("ã", "ẽ", "õ", "ũ", "ɑ̃", "ɛ̃", "ɔ̃", "ə̃", "æ̃", "ɐ̃", "œ̃", "ṵ̃", "ø̃", "ɯ̃", "ɤ̃", "ʌ̃"):
            r_v, _ = _run_seq([(sym, 40)])
            m_v = np.asarray(r_v["_m33_50hz_phys"], dtype=np.float32)
            a_v = predict_tract_area_cm2(normalize_m33(m_v)[:, :20])
            self.assertGreater(float(np.median(a_v[6:12, 2])), 0.30, f"Oral closure leak on {sym!r}")
            self.assertGreater(float(np.median(m_v[6:12, 7])), 0.30, f"Velum closure on {sym!r}")
        for sym in ("ĩ", "ɪ̃", "ỹ"):
            r_v, _ = _run_seq([(sym, 40)])
            m_v = np.asarray(r_v["_m33_50hz_phys"], dtype=np.float32)
            a_v = predict_tract_area_cm2(normalize_m33(m_v)[:, :20])
            self.assertGreater(float(np.median(a_v[6:12, 2])), 0.08, f"Nasal alveolar closure on {sym!r}")
            self.assertGreater(float(np.median(m_v[6:12, 7])), 0.30, f"Velum closure on {sym!r}")

        # 2. Bank calibrations: õ vs œ̃, p͈, i̤, bʰ, e̞, ɡʷ, m̥/n̥/ŋ̊
        bank = load_canonical_m33_poses()
        p_o = denormalize_m33(lookup_canonical_m33_pose_norm(bank, "õ"))
        p_oe = denormalize_m33(lookup_canonical_m33_pose_norm(bank, "œ̃"))
        self.assertGreater(abs(float(p_o[8]) - float(p_oe[8])), 1.0)
        self.assertGreater(float(p_o[7]), 0.45)
        self.assertGreater(float(p_oe[7]), 0.45)

        p_f = denormalize_m33(lookup_canonical_m33_pose_norm(bank, "p͈"))
        p_l = denormalize_m33(lookup_canonical_m33_pose_norm(bank, "p"))
        self.assertGreater(float(np.max(np.abs(p_f - p_l))), 1.0)
        self.assertLess(float(p_f[21]), float(p_l[21]))
        self.assertGreater(float(p_f[24]), float(p_l[24]))
        self.assertGreater(float(p_f[28]), float(p_l[28]))
        self.assertGreaterEqual(float(denormalize_m33(lookup_canonical_m33_pose_norm(bank, "i̤"))[30]), 0.45)
        self.assertGreaterEqual(float(denormalize_m33(lookup_canonical_m33_pose_norm(bank, "bʰ"))[30]), 0.45)
        self.assertLess(
            float(denormalize_m33(lookup_canonical_m33_pose_norm(bank, "e̞"))[3]),
            float(denormalize_m33(lookup_canonical_m33_pose_norm(bank, "e"))[3]),
        )
        p_gw = denormalize_m33(lookup_canonical_m33_pose_norm(bank, "ɡʷ"))
        self.assertGreater(float(p_gw[25]), 0.5)
        self.assertGreater(float(p_gw[4]), 0.7)

        for sym in ("m̥", "n̥", "ŋ̊"):
            r_vn, _ = _run_seq([("a", 16), (sym, 24, "normal", False), ("a", 16)])
            m_vn = np.asarray(r_vn["_m33_50hz_phys"], dtype=np.float32)
            self.assertGreater(float(np.median(m_vn[9:13, 7])), 0.10, f"Low VO on {sym!r}")
            self.assertGreater(float(np.median(m_vn[9:13, 30])), 0.25, f"Low ASP_G on {sym!r}")

        # 3. Release modes & unreleased stop sync: tˡ validation/neural/normal, dⁿ cl+nr (neural & physical), p̚/b̚ normal decay
        for tl_mode in ("neural", "physical"):
            res_tl, _ = _run_seq([("a", 16), ("tˡ", 12, "closure", False), ("tˡ", 12, "lateral_release", False), ("a", 16)], mode=tl_mode)
            _, err_tl = validate_tract19_frames(res_tl["tract_frames"], kl.TRACT19_JD2_NAMES, kl.TRACT19_JD2_MIN, kl.TRACT19_JD2_MAX)
            self.assertIsNone(err_tl)
            res_tl_norm, _ = _run_seq([("a", 16), ("tˡ", 16, "normal", False), ("a", 16)], mode=tl_mode)
            t19_tln = np.asarray(res_tl_norm["tract_frames"], dtype=np.float32)
            m33_tln = np.asarray(res_tl_norm["_m33_50hz_phys"], dtype=np.float32)
            self.assertLessEqual(float(np.min(m33_tln[8:12, 16])), -0.80)
            self.assertLessEqual(float(np.min(t19_tln[32:48, 18])), -0.65)
            self.assertGreaterEqual(float(np.min(t19_tln[:, 17])), 0.0)
            self.assertIsNone(validate_tract19_frames(t19_tln, kl.TRACT19_JD2_NAMES, kl.TRACT19_JD2_MIN, kl.TRACT19_JD2_MAX)[1])

        res_dn, _ = _run_seq([("a", 16), ("dⁿ", 16, "normal", True), ("a", 16)])
        self.assertGreater(float(np.max(np.asarray(res_dn["_m33_50hz_phys"], dtype=np.float32)[8:12, 7])), 0.35)

        for dn_mode in ("neural", "physical"):
            res_dn_cl, _ = _run_seq([("a", 32), ("dⁿ", 16, "closure", True), ("dⁿ", 16, "nasal_release", True), ("a", 32)], mode=dn_mode)
            t19_dn = np.asarray(res_dn_cl["tract_frames"], dtype=np.float32)
            m33_dn2 = np.asarray(res_dn_cl["_m33_50hz_phys"], dtype=np.float32)
            self.assertLessEqual(float(np.max(t19_dn[48:64, 7])), -0.049)
            self.assertLessEqual(float(np.max(m33_dn2[12:16, 7])), -0.049)
            self.assertGreaterEqual(float(np.min(t19_dn[64:80, 7])), 0.65)
            self.assertGreaterEqual(float(np.min(m33_dn2[16:20, 7])), 0.65)

        res_pu, _ = _run_seq([("a", 16), ("p̚", 24, "closure", False)])
        m_pu = np.asarray(res_pu["_m33_50hz_phys"], dtype=np.float32)
        self.assertLess(float(m_pu[13, 20]), 50.0)
        res_du, _ = _run_seq([("a", 16), ("d̚", 24, "closure", True)])
        m_du = np.asarray(res_du["_m33_50hz_phys"], dtype=np.float32)
        self.assertLess(float(m_du[13, 20]), 50.0)
        self.assertLess(float(m_du[13, 25]), 0.05)

        for unrel_s, unrel_v in (("p̚", False), ("b̚", True)):
            res_un_n, _ = _run_seq([("a", 16), (unrel_s, 24, "normal", unrel_v)])
            pr_n = np.asarray(res_un_n["_m33_50hz_phys"], dtype=np.float32)[8:14, 20]
            self.assertLess(float(np.max(pr_n)), 1050.0)
            self.assertLess(float(pr_n[-1]), 50.0)

        # 4. Feature & validator fixes: ˒ vs ˓, s̺ non-retroflex, illegal diacritics suppressed, r̥ trill preserved
        idx_rnd = PHON_FEAT_NAMES_32.index("rounded")
        idx_ret = PHON_FEAT_NAMES_32.index("place_retroflex")
        self.assertGreater(float(ipa_to_phon_features_32("i˒")[idx_rnd]), 0.5)
        self.assertLess(float(ipa_to_phon_features_32("o˓")[idx_rnd]), 0.8)
        self.assertLess(float(ipa_to_phon_features_32("s̺")[idx_ret]), 0.2)
        self.assertEqual(float(ipa_to_phon_features_32("pˡ")[PHON_FEAT_NAMES_32.index("manner_lateral")]), 0.0)
        self.assertEqual(float(ipa_to_phon_features_32("p̤")[PHON_FEAT_NAMES_32.index("phonation_breathy")]), 0.0)
        self.assertEqual(float(ipa_to_phon_features_32("m̚")[PHON_FEAT_NAMES_32.index("is_unreleased")]), 0.0)
        self.assertEqual(float(ipa_to_phon_features_32("k̪")[PHON_FEAT_NAMES_32.index("place_dental")]), 0.0)
        self.assertEqual(float(ipa_to_phon_features_32("ʔ̩")[PHON_FEAT_NAMES_32.index("is_syllabic")]), 0.0)

        trill_spans = _parse_neural_trill_spans(
            {"articulation_spans": [{"ipa": "r̥", "phase": "normal", "start_frame": 4, "end_frame": 20}]},
            30,
            200,
        )
        self.assertEqual(len(trill_spans), 1)
        self.assertTrue(_is_voiceless_trill(trill_spans[0][2]))

        # 5. Round 2 parity & edge regressions: t̬͈ mutual exclusion, ă/iʷ̜ exact lookup, e˕ recompose,
        # closure OOV stops (b̤/pʼ), PoseBank ȵ/ȶ/ȡ & NFD ḛ/ṳ, default_organ_mask NFD/p͆/t͇, custom ȵiã,
        # w̃/õ VTL clearance, and static-web default-ipa-poses.vfpack lock parity.
        import gzip
        import hashlib
        import json as _json
        from kf_ipa_synth.phonetics import default_organ_mask, resolve_voicing_counterpart
        from kf_ipa_synth.pose_bank import PoseBank
        from kf_ipa_synth.schema import KeyframeSpec
        from dense_channel import DenseEngineManager
        from m33_onnx_runtime import (
            M33_TO_VTL19,
            has_phonation_diacritics,
            is_exact_canonical_m33_symbol,
            load_canonical_m33_poses,
            needs_m33_recompose_pin,
        )

        self.assertEqual(resolve_voicing_counterpart("t̬͈"), "t̬͈")
        self.assertFalse(has_phonation_diacritics("t̬͈"))
        self.assertFalse(has_phonation_diacritics("p̚"))
        self.assertEqual(float(ipa_to_phon_features_32("t̬͈")[PHON_FEAT_NAMES_32.index("phonation_creaky")]), 0.0)

        can_path = ENGINE / "model_bundle" / "models" / "IPA2Tract-Lite" / "canonical_m33_poses_narrow.json"
        can_bank = load_canonical_m33_poses(can_path)
        for short_v in ("a\u0306", "e\u0306", "i\u0306", "o\u0306", "u\u0306"):
            self.assertTrue(is_exact_canonical_m33_symbol(can_bank, short_v))
        self.assertTrue(is_exact_canonical_m33_symbol(can_bank, "iʷ̜"))
        self.assertTrue(needs_m33_recompose_pin("e˕"))

        for oov_cl in ("b̤", "pʼ", "tʼ", "kʼ"):
            cl_p = lookup_canonical_m33_pose_norm(can_bank, oov_cl, is_closure=True)
            cl_ar = predict_tract_area_cm2(cl_p[None, :20])[0]
            self.assertLess(float(np.min(cl_ar)), 0.05, f"Closure leaked on {oov_cl!r}")

        pb = PoseBank(can_path)
        for sino_sym in ("ȵ", "ȶ", "ȡ"):
            self.assertGreater(float(np.max(np.abs(pb.raw_lookup_kf26(sino_sym)))), 0.05)
        self.assertTrue(pb.build_segment_event(KeyframeSpec(ipa="ḛ", duration_ms=100), 0.0, 0)[0].phonation_pinned)
        self.assertTrue(pb.build_segment_event(KeyframeSpec(ipa="ṳ", duration_ms=100), 0.0, 0)[0].phonation_pinned)

        np.testing.assert_allclose(default_organ_mask("ã"), default_organ_mask("a\u0303"), atol=1e-5)
        np.testing.assert_allclose(default_organ_mask("ḛ"), default_organ_mask("e\u0330"), atol=1e-5)
        self.assertGreater(float(np.max(default_organ_mask("p͆"))), 0.1)
        self.assertGreater(float(np.max(default_organ_mask("t͇"))), 0.1)

        custom_pose_19 = np.asarray(tract_frame, dtype=np.float32).tolist()
        custom_pose_19[6] = 0.90
        custom_pose_19[7] = 0.62
        for cust_mode in ("neural", "physical"):
            res_cust, _, _ = kl.apply_annotation_trajectory({
                "step_hz": 200,
                "speaker": "JD2",
                "synth_mode": cust_mode,
                "pose_source": "custom",
                "f0_hz": [180.0] * 40,
                "pressure_pa": [800.0] * 40,
                "tract_frames": [custom_pose_19] * 40,
                "glottis_frames": [[0.037, 0.037, 0.013, 1.22, 0.90, 0.0, 0.0, 0.0]] * 40,
                "articulation_spans": [
                    {"start_frame": 0, "end_frame": 16, "ipa": "ȵ", "phase": "normal", "voiced": True},
                    {"start_frame": 16, "end_frame": 28, "ipa": "i", "phase": "normal", "voiced": True},
                    {"start_frame": 28, "end_frame": 40, "ipa": "ã", "phase": "normal", "voiced": True},
                ],
            })
            a_cust = predict_tract_area_cm2(normalize_m33(np.asarray(res_cust["_m33_50hz_phys"], dtype=np.float32))[:, :20])
            self.assertGreater(float(np.min(a_cust[7:10, 2])), 0.80)
            self.assertGreater(float(np.median(np.asarray(res_cust["_m33_50hz_phys"], dtype=np.float32)[7:10, 7])), 0.45)

        vtl_mgr = DenseEngineManager()
        with vtl_mgr.lease("JD2") as vtl_eng:
            for nas_s in ("w̃", "õ"):
                p_nas = denormalize_m33(lookup_canonical_m33_pose_norm(can_bank, nas_s))
                t19_nas = np.clip(p_nas[M33_TO_VTL19], kl.TRACT19_JD2_MIN, kl.TRACT19_JD2_MAX)
                tb_nas = vtl_eng.prepare_tube(t19_nas)
                self.assertGreaterEqual(float(min(tb_nas["areas"][:34])), 0.12)

        def _synth_dense_trill(tr_sym: str) -> bytes:
            nf_tr = 28
            out_tr = vtl_mgr.synthesize_dense({
                "speaker": "JD2",
                "step_hz": 200,
                "include_geometry": False,
                "f0_hz": [160.0] * nf_tr,
                "pressure_pa": [800.0] * nf_tr,
                "tract_frames": [tract_frame] * nf_tr,
                "glottis_frames": [[0.037, 0.037, 0.013, 1.22, 0.90, 0.0, 0.0, 0.0]] * nf_tr,
                "trill_spans": [{"start_s": 0.02, "end_s": 0.12, "ipa": tr_sym}],
            })
            self.assertTrue(out_tr.get("ok"), out_tr)
            return str(out_tr["wav_base64"]).encode("ascii")

        self.assertNotEqual(_synth_dense_trill("r̥"), _synth_dense_trill("r"))

        vf_path = REPO_ROOT / "assets" / "web-synthesis" / "default-ipa-poses.vfpack"
        lock_path = REPO_ROOT / "assets" / "web-synthesis" / "inputs.lock.json"
        vf_bytes = vf_path.read_bytes()
        lock_json = _json.loads(lock_path.read_text(encoding="utf-8"))
        self.assertEqual(hashlib.sha256(vf_bytes).hexdigest(), lock_json["default-ipa-poses"]["sha256"])
        vf_map = _json.loads(gzip.decompress(vf_bytes).decode("utf-8"))
        for k_vf in ("ã", "dⁿ", "tˡ", "e̞", "o̞", "õ", "œ̃", "ɡʷ", "m̥", "n̥", "ŋ̊", "ʃ̺"):
            phys_k = denormalize_m33(lookup_canonical_m33_pose_norm(can_bank, k_vf))
            t19_k = np.clip(phys_k[M33_TO_VTL19].astype(np.float64), kl.TRACT19_JD2_MIN, kl.TRACT19_JD2_MAX)
            np.testing.assert_allclose(np.asarray(vf_map[k_vf][0], dtype=np.float64), t19_k, atol=1e-5)
        for k_cl in ("kʷ", "qʷ", "tʃ̺", "ɡʷ"):
            self.assertIn(k_cl, vf_map)
            phys_cl = denormalize_m33(lookup_canonical_m33_pose_norm(can_bank, k_cl, is_closure=True))
            t19_cl = np.clip(phys_cl[M33_TO_VTL19].astype(np.float64), kl.TRACT19_JD2_MIN, kl.TRACT19_JD2_MAX)
            np.testing.assert_allclose(np.asarray(vf_map[k_cl][1], dtype=np.float64), t19_cl, atol=1e-5)

    def test_uvular_fricative_chi_after_nasal_avoids_stop_burst(self) -> None:
        import keyframe_lite as kl
        from m33_onnx_runtime import normalize_m33, synthesize_tract2vox_m33_24k_onnx
        from onnx_inference import load_speaker_profile_embedding, predict_tract_area_cm2

        tract_frame = [float(x) for x in (0.5 * (kl.TRACT19_JD2_MIN + kl.TRACT19_JD2_MAX))]
        spk_path = ENGINE / "model_bundle" / "speakers" / "default-female.spk.json"
        spk_emb = load_speaker_profile_embedding(spk_path)

        def _synth(phones_ms):
            spans = []
            cur_f = 0
            f0 = []
            for ipa, dur_ms, voiced, hz in phones_ms:
                nf = max(1, int(round(dur_ms * 200 / 1000.0)))
                spans.append({
                    "start_frame": cur_f,
                    "end_frame": cur_f + nf,
                    "ipa": ipa,
                    "phase": "normal",
                    "voiced": voiced,
                })
                f0.extend([float(hz)] * nf)
                cur_f += nf
            res, _, _ = kl.apply_annotation_trajectory({
                "step_hz": 200,
                "speaker": "JD2",
                "synth_mode": "neural",
                "pose_source": "model",
                "f0_hz": f0,
                "pressure_pa": [800.0] * cur_f,
                "tract_frames": [tract_frame] * cur_f,
                "glottis_frames": [[0.037, 0.037, 0.013, 1.22, 0.90, 0.0, 0.0, 0.0]] * cur_f,
                "articulation_spans": spans,
            })
            m33_50 = np.asarray(res["_m33_50hz_phys"], dtype=np.float32)
            f0_50 = np.asarray(res["_m33_50hz_f0"], dtype=np.float32)
            v_50 = np.asarray(res["_m33_50hz_voiced"], dtype=np.float32)
            m33_n = normalize_m33(m33_50)
            areas = predict_tract_area_cm2(m33_n[:, :20])
            wav, sr = synthesize_tract2vox_m33_24k_onnx(m33_n, f0_50, v_50, spk_emb)
            return spans, areas, wav, sr

        # unt Qieyun `连海` (`n -> χ`)
        spans_lh, areas_lh, wav_lh, sr_lh = _synth([
            ("l", 65, True, 240),
            ("e", 96, True, 240),
            ("n", 88, True, 220),
            ("χ", 111, False, 200),
            ("ə", 83, True, 210),
            ("j", 56, True, 240),
        ])
        chi_sp = spans_lh[3]
        fs = int(round(chi_sp["start_frame"] / 4))
        fe = int(round(chi_sp["end_frame"] / 4))
        mid_av = areas_lh[fs + 1 : fe - 1, 3]
        self.assertGreaterEqual(float(np.min(mid_av)), 0.25)
        self.assertLessEqual(float(np.max(mid_av)), 1.40)

        hop20 = int(sr_lh * 0.02)
        mid_rms = [float(np.sqrt(np.mean(wav_lh[k * hop20 : (k + 1) * hop20] ** 2) + 1e-12)) for k in range(fs + 1, fe - 1)]
        self.assertGreaterEqual(min(mid_rms), 0.012)
        self.assertGreaterEqual(float(np.mean(mid_rms)), 0.020)
        seg_lh = wav_lh[fs * hop20 : fe * hop20]
        hop5 = int(sr_lh * 0.005)
        r5_lh = [float(np.sqrt(np.mean(seg_lh[j * hop5 : (j + 1) * hop5] ** 2) + 1e-12)) for j in range(len(seg_lh) // hop5)]
        self.assertLess(max(r5_lh) / (float(np.median(r5_lh)) + 1e-6), 4.0)

        # Intervocalic [aχa]
        spans_axa, areas_axa, wav_axa, sr_axa = _synth([
            ("a", 120, True, 180),
            ("χ", 120, False, 180),
            ("a", 120, True, 180),
        ])
        fs_a = int(round(spans_axa[1]["start_frame"] / 4))
        fe_a = int(round(spans_axa[1]["end_frame"] / 4))
        mid_av_a = areas_axa[fs_a + 1 : fe_a - 1, 3]
        self.assertGreaterEqual(float(np.min(mid_av_a)), 0.25)
        self.assertLessEqual(float(np.max(mid_av_a)), 1.40)
        seg_a = wav_axa[fs_a * int(sr_axa * 0.02) : fe_a * int(sr_axa * 0.02)]
        h5_a = int(sr_axa * 0.005)
        r5_a = [float(np.sqrt(np.mean(seg_a[j * h5_a : (j + 1) * h5_a] ** 2) + 1e-12)) for j in range(len(seg_a) // h5_a)]
        self.assertLess(max(r5_a) / (float(np.median(r5_a)) + 1e-6), 3.5)

    def test_voiced_sibilant_affricates_dz_and_d_alveolopalatal_release(self) -> None:
        import keyframe_lite as kl
        from m33_onnx_runtime import normalize_m33, synthesize_tract2vox_m33_24k_onnx
        from onnx_inference import load_speaker_profile_embedding

        tract_frame = [float(x) for x in (0.5 * (kl.TRACT19_JD2_MIN + kl.TRACT19_JD2_MAX))]
        spk_path = ENGINE / "model_bundle" / "speakers" / "default-female.spk.json"
        spk_emb = load_speaker_profile_embedding(spk_path)

        def _synth_affric(phases_ms):
            spans = []
            cur_f = 0
            f0 = []
            for ipa, dur_ms, phase, voiced, hz in phases_ms:
                nf = max(1, int(round(dur_ms * 200 / 1000.0)))
                spans.append({
                    "start_frame": cur_f,
                    "end_frame": cur_f + nf,
                    "ipa": ipa,
                    "phase": phase,
                    "voiced": voiced,
                })
                f0.extend([float(hz)] * nf)
                cur_f += nf
            res, _, _ = kl.apply_annotation_trajectory({
                "step_hz": 200,
                "speaker": "JD2",
                "synth_mode": "neural",
                "pose_source": "model",
                "f0_hz": f0,
                "pressure_pa": [800.0] * cur_f,
                "tract_frames": [tract_frame] * cur_f,
                "glottis_frames": [[0.037, 0.037, 0.013, 1.22, 0.90, 0.0, 0.0, 0.0]] * cur_f,
                "articulation_spans": spans,
            })
            m33_50 = np.asarray(res["_m33_50hz_phys"], dtype=np.float32)
            f0_50 = np.asarray(res["_m33_50hz_f0"], dtype=np.float32)
            v_50 = np.asarray(res["_m33_50hz_voiced"], dtype=np.float32)
            wav, sr = synthesize_tract2vox_m33_24k_onnx(normalize_m33(m33_50), f0_50, v_50, spk_emb)
            return spans, m33_50, wav, sr

        def _hf_ratio(wav: np.ndarray, sr: int, f_start_50: int, f_end_50: int) -> float:
            hop = int(round(sr * 0.02))
            seg = wav[f_start_50 * hop : max(f_start_50 + 1, f_end_50) * hop]
            spec = np.abs(np.fft.rfft(seg)) ** 2
            freqs = np.fft.rfftfreq(len(seg), 1.0 / sr)
            tot = float(np.sum(spec) + 1e-12)
            return float(np.sum(spec[(freqs >= 2500.0) & (freqs <= 10000.0)]) / tot)

        def _peak_frame_hf(wav: np.ndarray, sr: int, f_start_50: int, f_end_50: int) -> float:
            return max(_hf_ratio(wav, sr, k, k + 1) for k in range(f_start_50, max(f_start_50 + 1, f_end_50)))

        def _frame_rms(wav: np.ndarray, sr: int, f_start_50: int, f_end_50: int) -> float:
            hop = int(round(sr * 0.02))
            seg = wav[f_start_50 * hop : max(f_start_50 + 1, f_end_50) * hop]
            return float(np.sqrt(np.mean(seg ** 2) + 1e-12))

        # Short connected-speech `dʑiɛ` (32ms closure + 20ms release) as in Suzhou `傑`
        spans_short, m33_short, wav_short, sr_short = _synth_affric([
            ("sil", 40, "normal", False, 200),
            ("dʑ", 32, "closure", True, 180),
            ("dʑ", 20, "release", True, 180),
            ("iɛ", 140, "normal", True, 180),
            ("sil", 40, "normal", False, 180),
        ])
        rel_s0 = int(spans_short[2]["start_frame"] // 4)
        rel_s1 = max(rel_s0 + 1, int((spans_short[2]["end_frame"] + 3) // 4))
        cl_s0 = int(spans_short[1]["start_frame"] // 4)
        cl_s1 = max(cl_s0 + 1, int(spans_short[1]["end_frame"] // 4))
        self.assertGreaterEqual(float(np.max(m33_short[rel_s0:rel_s1, M33_INDEX["TS3"]])), 0.35)
        self.assertGreaterEqual(float(np.max(m33_short[rel_s0:rel_s1, M33_INDEX["PR"]])), 900.0)
        rel_hf_short = _peak_frame_hf(wav_short, sr_short, rel_s0, rel_s1)
        cl_hf_short = _hf_ratio(wav_short, sr_short, cl_s0, cl_s1)
        cl_rms_short = _frame_rms(wav_short, sr_short, cl_s0, cl_s1)
        rel_rms_short = _frame_rms(wav_short, sr_short, rel_s0, rel_s0 + 1)
        vw_hf_short = _hf_ratio(wav_short, sr_short, spans_short[3]["start_frame"] // 4 + 1, spans_short[3]["end_frame"] // 4 - 1)
        self.assertGreaterEqual(rel_hf_short, 0.30)
        self.assertLess(cl_rms_short, rel_rms_short * 0.65)
        self.assertGreater(rel_hf_short, cl_hf_short * 1.5)
        self.assertGreater(rel_hf_short * (rel_rms_short ** 2), cl_hf_short * (cl_rms_short ** 2) * 8.0)
        self.assertLess(vw_hf_short, 0.06)

        # Canonical `dʑa`, ligature `ʥa`, alveolar `dza`, and breathy `dʑʱa` (excluded from modal override)
        for sym, min_ts3, min_hf in (("dʑ", 0.35, 0.35), ("ʥ", 0.35, 0.35), ("ȡʑ", 0.35, 0.35), ("dz", 0.30, 0.25)):
            spans_c, m33_c, wav_c, sr_c = _synth_affric([
                ("sil", 40, "normal", False, 180),
                (sym, 65, "closure", True, 175),
                (sym, 45, "release", True, 175),
                ("a", 150, "normal", True, 175),
                ("sil", 40, "normal", False, 175),
            ])
            r0 = int(spans_c[2]["start_frame"] // 4)
            r1 = max(r0 + 1, int((spans_c[2]["end_frame"] + 3) // 4))
            self.assertGreaterEqual(float(np.max(m33_c[r0:r1, M33_INDEX["TS3"]])), min_ts3, sym)
            self.assertGreaterEqual(float(np.max(m33_c[r0:r1, M33_INDEX["PR"]])), 900.0, sym)
            self.assertGreaterEqual(float(np.min(m33_c[r0:r1, M33_INDEX["RA"]])), 0.25, sym)
            self.assertLessEqual(float(np.max(m33_c[r0:r1, M33_INDEX["RA"]])), 0.90, sym)
            self.assertGreaterEqual(_peak_frame_hf(wav_c, sr_c, r0, r1), min_hf, sym)

        spans_bh, m33_bh, _, _ = _synth_affric([
            ("sil", 40, "normal", False, 180),
            ("dʑʱ", 65, "closure", True, 175),
            ("dʑʱ", 45, "release", True, 175),
            ("a", 140, "normal", True, 175),
        ])
        bh_r0 = int(spans_bh[2]["start_frame"] // 4)
        bh_r1 = max(bh_r0 + 1, int((spans_bh[2]["end_frame"] + 3) // 4))
        self.assertGreaterEqual(float(np.max(m33_bh[bh_r0:bh_r1, M33_INDEX["ASP_G"]])), 0.30)

    def test_oov_aspirated_stops_with_secondary_diacritics_preserve_aspiration(self) -> None:
        can_bank = load_canonical_m33_poses(ENGINE / "model_bundle" / "models" / "IPA2Tract-Lite" / "ipa2tract_lite.onnx")
        p_plain = denormalize_m33(lookup_canonical_m33_pose_norm(can_bank, "pʰ", is_aspiration=True))
        p_plain_cls = denormalize_m33(lookup_canonical_m33_pose_norm(can_bank, "pʰ", is_closure=True))
        for sym in ("pʰʷ", "kʰʷ", "pʲʰ", "t̪ʰ", "ts̪ʰ"):
            p_asp = denormalize_m33(lookup_canonical_m33_pose_norm(can_bank, sym, is_aspiration=True))
            self.assertGreaterEqual(float(p_asp[M33_INDEX["PR"]]), min(980.0, float(p_plain[M33_INDEX["PR"]]) - 20.0), sym)
            self.assertLessEqual(float(p_asp[M33_INDEX["RA"]]), -0.02, sym)
            self.assertGreaterEqual(float(p_asp[M33_INDEX["ASP_G"]]), 0.07, sym)
            p_cls = denormalize_m33(lookup_canonical_m33_pose_norm(can_bank, sym, is_closure=True))
            self.assertGreaterEqual(float(p_cls[M33_INDEX["PR"]]), min(780.0, float(p_plain_cls[M33_INDEX["PR"]]) - 20.0), sym)

        pw = denormalize_m33(lookup_canonical_m33_pose_norm(can_bank, "pʰʷ", is_aspiration=True))
        self.assertGreater(float(pw[M33_INDEX["LP"]]), float(p_plain[M33_INDEX["LP"]]) + 0.35)
        pj = denormalize_m33(lookup_canonical_m33_pose_norm(can_bank, "pʲʰ", is_aspiration=True))
        self.assertGreater(float(pj[M33_INDEX["TCX"]]), float(p_plain[M33_INDEX["TCX"]]) + 0.25)

        # Voiced aspirated / murmured `bʰʷ` must stay voiced breathy rather than voiceless aspirated
        bhw = denormalize_m33(lookup_canonical_m33_pose_norm(can_bank, "bʰʷ", is_aspiration=True))
        self.assertGreaterEqual(float(bhw[M33_INDEX["ASP_G"]]), 0.45)
        self.assertGreater(float(bhw[M33_INDEX["RA"]]), 0.0)

    def test_audit_regressions_recompose_palatal_closure_nonpulmonic_align(self) -> None:
        import subprocess
        from m33_onnx_runtime import denormalize_m33, load_canonical_m33_poses, lookup_canonical_m33_pose_norm
        from kf_ipa_synth.phonetics import apply_diacritics_to_phys27, validate_ipa_diacritics

        can_bank = load_canonical_m33_poses(ENGINE / "model_bundle" / "models" / "IPA2Tract-Lite" / "ipa2tract_lite.onnx")

        # 1. _M33_RECOMPOSE_FROM_VOICED must NOT double-apply supraglottal rounding/centralization on top of voiced seed
        for voiced_sym, voiceless_sym in (("ɯ̈ᵝ", "ɯ̥̈ᵝ"), ("ɯ̟ᵝ", "ɯ̟̥ᵝ"), ("ɹ̠ꟹ", "ɹ̠̊ꟹ")):
            p_v = denormalize_m33(lookup_canonical_m33_pose_norm(can_bank, voiced_sym))
            p_vl = denormalize_m33(lookup_canonical_m33_pose_norm(can_bank, voiceless_sym))
            self.assertLess(float(np.max(np.abs(p_v[:20] - p_vl[:20]))), 1e-3, f"Supraglottal drifted on {voiceless_sym}")
            self.assertLess(float(p_vl[M33_INDEX["RA"]]), 0.0)

        # 2. Crossed-tail palatalization modifier `ᶨ` must NOT collapse to sil_pose and must raise tongue blade/body
        t_plain = denormalize_m33(lookup_canonical_m33_pose_norm(can_bank, "t"))
        for sym in ("pᶨ", "tᶨ", "kᶨ"):
            p_pal = denormalize_m33(lookup_canonical_m33_pose_norm(can_bank, sym))
            self.assertGreater(float(p_pal[M33_INDEX["PR"]]), 100.0, sym)
            if sym == "tᶨ":
                self.assertGreater(float(p_pal[M33_INDEX["TCX"]]), float(t_plain[M33_INDEX["TCX"]]))
        dummy27 = np.zeros(27, dtype=np.float32)
        dummy27[18] = 800.0
        p27_pal = apply_diacritics_to_phys27(dummy27, "tᶨ")
        self.assertGreater(float(p27_pal[8]), 1.5)

        # 3. is_closure=True uses exact closure hit when valid (`tʃ̺`, `tʃ̺ʰ`, `tʃʷ`), recomposes corrupted
        #    dorsal closures (`kʷ`, `qʷ`) from base closures with RA <= -0.15, and resolves unlisted modified
        #    stops (`ɡʷ`, `pʰʷ`) from base closures rather than open poses
        from m33_onnx_runtime import apply_diacritics_to_phys33, normalize_m33
        from onnx_inference import predict_tract_area_cm2

        for exact_cl in ("tʃ̺", "tʃ̺ʰ", "tʃʷ", "ɡʷ"):
            cl_exact = lookup_canonical_m33_pose_norm(can_bank, exact_cl, is_closure=True)
            self.assertLess(float(np.max(np.abs(cl_exact - can_bank["closure_poses_norm"][exact_cl]))), 1e-5, exact_cl)
        gw_area = predict_tract_area_cm2(lookup_canonical_m33_pose_norm(can_bank, "ɡʷ", is_closure=True)[:20])
        self.assertLess(float(gw_area[3]), 0.03, "ɡʷ dorsal closure area must be < 0.03 cm²")
        self.assertGreater(float(gw_area[1]), 0.25, "ɡʷ labial area must remain open during dorsal closure")
        for rc_cl, rc_base in (("kʷ", "k"), ("qʷ", "q")):
            cl_rc = lookup_canonical_m33_pose_norm(can_bank, rc_cl, is_closure=True)
            base_phys = denormalize_m33(can_bank["closure_poses_norm"][rc_base])
            exp_phys = apply_diacritics_to_phys33(base_phys, rc_cl)
            exp_phys[20:33] = base_phys[20:33]
            exp_phys[25] = min(float(exp_phys[25]), -0.15)
            self.assertLess(float(np.max(np.abs(cl_rc - normalize_m33(exp_phys)))), 1e-5, rc_cl)
            rc_area = predict_tract_area_cm2(cl_rc[:20])
            self.assertLess(float(rc_area[3]), 0.03, f"{rc_cl} dorsal closure area must be < 0.03 cm²")
            self.assertGreater(float(rc_area[1]), 0.25, f"{rc_cl} labial area must remain open during dorsal closure")
            self.assertLessEqual(float(denormalize_m33(cl_rc)[M33_INDEX["RA"]]), -0.15 + 1e-5, rc_cl)
        for closed_sym, base_sym in (("dʷ", "d"), ("pʰʷ", "pʰ")):
            cl_mod = lookup_canonical_m33_pose_norm(can_bank, closed_sym, is_closure=True)
            cl_base = can_bank["closure_poses_norm"][base_sym]
            expected_cl = normalize_m33(apply_diacritics_to_phys33(denormalize_m33(cl_base), closed_sym))
            self.assertLess(float(np.max(np.abs(cl_mod - expected_cl))), 1e-5, closed_sym)
            if closed_sym in can_bank["poses_norm"]:
                self.assertGreater(float(np.max(np.abs(cl_mod - can_bank["poses_norm"][closed_sym]))), 1e-2, closed_sym)

        # 4. Bare non-pulmonic consonants emit warning, and fortis+aspirated emits single consolidated error
        bare_impl = validate_ipa_diacritics("ɓ")
        self.assertTrue(bare_impl["valid"])
        self.assertTrue(any("非肺部气流音" in w for w in bare_impl["warnings"]))
        fortis_asp = validate_ipa_diacritics("t͈ʰ")
        self.assertFalse(fortis_asp["valid"])
        self.assertEqual(len(fortis_asp["errors"]), 1)

        # 5. _load_m33_align_vocab() succeeds in a fresh subprocess without pre-populating kf_ipa_synth on sys.path
        proc = subprocess.run(
            [
                sys.executable,
                "-B",
                "-c",
                (
                    f"import sys; sys.path.insert(0, {str(ENGINE)!r}); "
                    "import onnx_guided_alignment as oga; "
                    "vocab, norm_fn = oga._load_m33_align_vocab(); "
                    "assert vocab and norm_fn('ȶɕ') == norm_fn('tɕ')"
                ),
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr or proc.stdout)

    def test_labiodental_superscript_erhua_fu_features(self) -> None:
        from kf_ipa_synth.phonetics import ipa_to_phon_features_32

        base_feat = ipa_to_phon_features_32("ʊ˞")
        broad_fu = ipa_to_phon_features_32("ʊ˞ᶹ")
        narrow_fu = ipa_to_phon_features_32("ʊ̜˞ᶹ")
        self.assertGreaterEqual(float(broad_fu[6]), 0.8)
        self.assertGreaterEqual(float(narrow_fu[6]), 0.8)
        self.assertGreater(float(broad_fu[20]), 0.5)
        self.assertAlmostEqual(float(broad_fu[21]), float(base_feat[21]), places=4)

    def test_unreleased_coda_glottal_stop_seals_airflow_and_protects_onset_intervocalic(self) -> None:
        from types import SimpleNamespace
        from ipa_reference_library import poses as jd2_poses
        from keyframe_lite import apply_annotation_trajectory
        from onnx_inference import (
            apply_unreleased_zero_pressure_200hz,
            is_unreleased_coda_glottal_stop,
        )

        # 1. Predicate strictly distinguishes coda unreleased `ʔ` from onset / standalone / released intervocalic `ʔ`
        segs_onset = [
            SimpleNamespace(ipa="sil", start_sec=0.0, end_sec=0.06, is_sil=True),
            SimpleNamespace(ipa="ʔ", start_sec=0.06, end_sec=0.09, is_sil=False),
            SimpleNamespace(ipa="ʔ", start_sec=0.09, end_sec=0.10, is_sil=False),
            SimpleNamespace(ipa="a", start_sec=0.10, end_sec=0.26, is_sil=False),
        ]
        self.assertFalse(is_unreleased_coda_glottal_stop(segs_onset, ["silence", "closure", "release", "normal"], 1))

        segs_interv = [
            SimpleNamespace(ipa="a", start_sec=0.0, end_sec=0.16, is_sil=False),
            SimpleNamespace(ipa="ʔ", start_sec=0.16, end_sec=0.20, is_sil=False),
            SimpleNamespace(ipa="ʔ", start_sec=0.20, end_sec=0.21, is_sil=False),
            SimpleNamespace(ipa="a", start_sec=0.21, end_sec=0.37, is_sil=False),
        ]
        self.assertFalse(is_unreleased_coda_glottal_stop(segs_interv, ["normal", "closure", "release", "normal"], 1))

        segs_coda_sil = [
            SimpleNamespace(ipa="ə", start_sec=0.0, end_sec=0.16, is_sil=False),
            SimpleNamespace(ipa="ʔ", start_sec=0.16, end_sec=0.20, is_sil=False),
            SimpleNamespace(ipa="sil", start_sec=0.20, end_sec=0.32, is_sil=True),
        ]
        self.assertTrue(is_unreleased_coda_glottal_stop(segs_coda_sil, ["normal", "closure", "silence"], 1))
        self.assertTrue(is_unreleased_coda_glottal_stop(segs_coda_sil, ["normal", "normal", "silence"], 1))

        segs_coda_conn = [
            SimpleNamespace(ipa="ə", start_sec=0.0, end_sec=0.16, is_sil=False),
            SimpleNamespace(ipa="ʔ", start_sec=0.16, end_sec=0.20, is_sil=False),
            SimpleNamespace(ipa="ə", start_sec=0.20, end_sec=0.36, is_sil=False),
        ]
        self.assertTrue(is_unreleased_coda_glottal_stop(segs_coda_conn, ["normal", "closure", "normal"], 1))
        self.assertFalse(is_unreleased_coda_glottal_stop(segs_coda_conn, ["normal", "normal", "normal"], 1))

        # 2. 200 Hz zero-pressure helper zeroes PR and adducts glottis on coda `ʔ` without touching vowel
        m27 = np.zeros((64, 27), dtype=np.float64)
        m27[:, 18] = 9500.0
        m27[:, 19] = 0.12
        m27[:, 20] = 0.12
        m27[:, 21] = 0.06
        m27[:, 23] = 0.2
        out_200 = apply_unreleased_zero_pressure_200hz(m27, segs_coda_sil, ["normal", "closure", "silence"])
        self.assertEqual(float(np.max(out_200[32:40, 18])), 0.0)
        self.assertLessEqual(float(np.max(out_200[32:40, 19])), 0.045 + 1e-6)
        self.assertLessEqual(float(np.max(out_200[32:40, 21])), 0.015 + 1e-6)
        self.assertAlmostEqual(float(out_200[10, 18]), 9500.0)

        # 3. Full M33 trajectory seals coda `ʔ` (PR=0, ASP_G=0, XB/XT<=0.045, CA<=0.015, V=0)
        #    while keeping onset `ʔ` untouched and sinological `ȶʰ` aligned bit-exact with `tʲʰ`
        recorded_a = next(entry["params"] for entry in jd2_poses() if entry["symbol"] == "a")
        total_200 = 80
        pr_in = [0.0] * 10 + [800.0] * 50 + [0.0] * 20
        spans = [
            {"ipa": "sil", "phase": "silence", "start_frame": 0, "end_frame": 10, "voiced": False},
            {"ipa": "ʔ", "phase": "closure", "start_frame": 10, "end_frame": 16, "voiced": False},
            {"ipa": "ʔ", "phase": "release", "start_frame": 16, "end_frame": 18, "voiced": False},
            {"ipa": "i", "phase": "normal", "start_frame": 18, "end_frame": 34, "voiced": True},
            {"ipa": "ə", "phase": "normal", "start_frame": 34, "end_frame": 52, "voiced": True},
            {"ipa": "ʔ", "phase": "closure", "start_frame": 52, "end_frame": 60, "voiced": False},
            {"ipa": "sil", "phase": "silence", "start_frame": 60, "end_frame": 80, "voiced": False},
        ]
        res, _, _ = apply_annotation_trajectory({
            "step_hz": 200,
            "speaker": "JD2",
            "synth_mode": "neural",
            "pose_source": "model",
            "predict_articulation": True,
            "f0_hz": [150.0] * total_200,
            "pressure_pa": pr_in,
            "tract_frames": [list(recorded_a) for _ in range(total_200)],
            "glottis_frames": [[0.04, 0.04, 0.04, 1.2, 0.7, 0.4, 0.0, 0.0] for _ in range(total_200)],
            "articulation_spans": spans,
        })
        m33 = np.asarray(res["_m33_50hz_phys"], dtype=np.float32)
        v50 = np.asarray(res["_m33_50hz_voiced"], dtype=np.float32)
        # Coda `ʔ` frames: centers at 54 (f=13) and 58 (f=14)
        self.assertEqual(float(np.max(m33[13:15, 20])), 0.0)
        self.assertEqual(float(np.max(m33[13:15, 30])), 0.0)
        self.assertEqual(float(np.max(v50[13:15])), 0.0)
        self.assertLessEqual(float(np.max(m33[13:15, 21])), 0.045 + 1e-5)
        self.assertLessEqual(float(np.max(m33[13:15, 23])), 0.015 + 1e-5)
        # Onset `ʔ` frame f=3 (center=14 -> 0.070s) stays unsealed (> 200 Pa)
        self.assertGreater(float(m33[3, 20]), 200.0)

        # 4. Sinological `ȶʰ` matches `tʲʰ` bit-exact through IPA2Tract-Lite v4
        def _run_asp(sym: str) -> np.ndarray:
            out_a, _, _ = apply_annotation_trajectory({
                "step_hz": 200,
                "speaker": "JD2",
                "synth_mode": "neural",
                "pose_source": "model",
                "predict_articulation": True,
                "f0_hz": [150.0] * 60,
                "pressure_pa": [0.0] * 10 + [800.0] * 40 + [0.0] * 10,
                "tract_frames": [list(recorded_a) for _ in range(60)],
                "glottis_frames": [[0.04, 0.04, 0.04, 1.2, 0.7, 0.4, 0.0, 0.0] for _ in range(60)],
                "articulation_spans": [
                    {"ipa": "sil", "phase": "silence", "start_frame": 0, "end_frame": 10, "voiced": False},
                    {"ipa": sym, "phase": "closure", "start_frame": 10, "end_frame": 16, "voiced": False},
                    {"ipa": sym, "phase": "release", "start_frame": 16, "end_frame": 20, "voiced": False},
                    {"ipa": sym, "phase": "aspiration", "start_frame": 20, "end_frame": 34, "voiced": False},
                    {"ipa": "i", "phase": "normal", "start_frame": 34, "end_frame": 50, "voiced": True},
                    {"ipa": "sil", "phase": "silence", "start_frame": 50, "end_frame": 60, "voiced": False},
                ],
            })
            return np.asarray(out_a["_m33_50hz_phys"], dtype=np.float32)

        np.testing.assert_allclose(_run_asp("ȶʰ"), _run_asp("tʲʰ"), atol=1e-5)

    def test_prepausal_coda_aspiration_decay_cross_silence_isolation_and_double_aspiration_prosody(self) -> None:
        from ipa_reference_library import poses as jd2_poses
        from keyframe_lite import apply_annotation_trajectory
        import prosody_timeline as pt

        recorded_a = next(entry["params"] for entry in jd2_poses() if entry["symbol"] == "a")

        def _run_spans(spans: list[dict], total_200: int) -> np.ndarray:
            pr_in = [0.0] * total_200
            for sp in spans:
                if sp["phase"] != "silence":
                    for i in range(sp["start_frame"], sp["end_frame"]):
                        pr_in[i] = 900.0
            res, _, _ = apply_annotation_trajectory({
                "step_hz": 200,
                "speaker": "JD2",
                "synth_mode": "neural",
                "pose_source": "model",
                "predict_articulation": True,
                "f0_hz": [150.0] * total_200,
                "pressure_pa": pr_in,
                "tract_frames": [list(recorded_a) for _ in range(total_200)],
                "glottis_frames": [[0.04, 0.04, 0.04, 1.2, 0.7, 0.4, 0.0, 0.0] for _ in range(total_200)],
                "articulation_spans": spans,
            })
            return np.asarray(res["_m33_50hz_phys"], dtype=np.float32)

        # 1. Pre-pausal coda [ɑːʈʰ]: smooth aerodynamic pressure decay on aspiration tail (no brick-wall / reverse-crescendo)
        # 200 Hz: sil(0..20) + ɑ(20..68) + ʈʰ cl(68..80) + rel(80..85=25ms) + asp(85..95=50ms) + sil(95..135=200ms)
        solo_spans = [
            {"ipa": "sil", "phase": "silence", "start_frame": 0, "end_frame": 20, "voiced": False},
            {"ipa": "ɑ", "phase": "normal", "start_frame": 20, "end_frame": 68, "voiced": True},
            {"ipa": "ʈʰ", "phase": "closure", "start_frame": 68, "end_frame": 80, "voiced": False},
            {"ipa": "ʈʰ", "phase": "release", "start_frame": 80, "end_frame": 85, "voiced": False},
            {"ipa": "ʈʰ", "phase": "aspiration", "start_frame": 85, "end_frame": 95, "voiced": False},
            {"ipa": "sil", "phase": "silence", "start_frame": 95, "end_frame": 135, "voiced": False},
        ]
        m33_solo = _run_spans(solo_spans, 135)
        # Release center ~frame 20 (t=82), aspiration frames 21..23 (centers 86, 90, 94)
        pr_rel = float(m33_solo[20, M33_INDEX["PR"]])
        pr_asp_tail = float(m33_solo[23, M33_INDEX["PR"]])
        self.assertGreater(pr_rel, 350.0, f"Release pressure too weak: {pr_rel}")
        self.assertLess(pr_asp_tail, pr_rel * 0.75, f"Pre-pausal aspiration failed to decay smoothly: rel={pr_rel}, tail={pr_asp_tail}")

        # 2. Cross-silence isolation (>= 160 ms gap = 32 frames @ 200 Hz): swapping the following word
        # ([nəʊ] vs [kʰi]) across a 180 ms silence gap must cause ZERO leakage into word 1 [ɑːʈʰ]
        pair_a_spans = [
            {"ipa": "sil", "phase": "silence", "start_frame": 0, "end_frame": 20, "voiced": False},
            {"ipa": "ɑ", "phase": "normal", "start_frame": 20, "end_frame": 68, "voiced": True},
            {"ipa": "ʈʰ", "phase": "closure", "start_frame": 68, "end_frame": 80, "voiced": False},
            {"ipa": "ʈʰ", "phase": "release", "start_frame": 80, "end_frame": 85, "voiced": False},
            {"ipa": "ʈʰ", "phase": "aspiration", "start_frame": 85, "end_frame": 95, "voiced": False},
            {"ipa": "sil", "phase": "silence", "start_frame": 95, "end_frame": 131, "voiced": False},  # 180 ms silence
            {"ipa": "n", "phase": "normal", "start_frame": 131, "end_frame": 151, "voiced": True},
            {"ipa": "ə", "phase": "normal", "start_frame": 151, "end_frame": 175, "voiced": True},
            {"ipa": "ʊ", "phase": "normal", "start_frame": 175, "end_frame": 195, "voiced": True},
            {"ipa": "sil", "phase": "silence", "start_frame": 195, "end_frame": 215, "voiced": False},
        ]
        pair_b_spans = pair_a_spans[:6] + [
            {"ipa": "kʰ", "phase": "closure", "start_frame": 131, "end_frame": 143, "voiced": False},
            {"ipa": "kʰ", "phase": "release", "start_frame": 143, "end_frame": 148, "voiced": False},
            {"ipa": "kʰ", "phase": "aspiration", "start_frame": 148, "end_frame": 160, "voiced": False},
            {"ipa": "i", "phase": "normal", "start_frame": 160, "end_frame": 195, "voiced": True},
            {"ipa": "sil", "phase": "silence", "start_frame": 195, "end_frame": 215, "voiced": False},
        ]
        m33_pair_a = _run_spans(pair_a_spans, 215)
        m33_pair_b = _run_spans(pair_b_spans, 215)
        max_leak = float(np.max(np.abs(m33_pair_a[:25] - m33_pair_b[:25])))
        self.assertLess(max_leak, 1e-5, f"Cross-silence coarticulation leaked into word 1: max_abs_diff={max_leak}")

        # 3. Text2Prosody strong aspiration ʰʰ receives strictly longer predicted duration than single ʰ in identical context
        def _run_prosody_one(phones: list[str]) -> float:
            gen = pt.prosody_inference_steps(
                "",
                phon_feat_dim=32,
                model_file="test.onnx",
                lang="ipa",
                ipa_syllables=[{"text": f"[{''.join(phones)}]", "phones": phones, "tone": "55", "lang": "ipa"}],
            )
            _, feeds = next(gen)
            n_p = int(feeds["phon_feat"].shape[1])
            fake_out = (
                np.zeros((1, n_p), dtype=np.float32),
                np.zeros((1, n_p, 3), dtype=np.float32),
                np.zeros((1, n_p), dtype=np.float32),
                np.full((1, n_p), -5.0, dtype=np.float32),
                np.zeros((1, n_p), dtype=np.float32),
            )
            try:
                gen.send(fake_out)
            except StopIteration as stop:
                res = stop.value
                return float(res["phone_cards"][0]["dur_ms"])
            raise AssertionError("prosody_inference_steps did not terminate")

        d_th = _run_prosody_one(["tʰ", "a"])
        d_thh = _run_prosody_one(["tʰʰ", "a"])
        self.assertGreater(d_thh, d_th + 25.0, f"Expected tʰʰ ({d_thh}ms) > tʰ ({d_th}ms) + 25ms")

    def test_voiced_aspiration_three_phase_coda_glottal_and_arranger_jqx_m33(self) -> None:
        """Verify 3-phase voiced aspiration (bʱ/bʰ/pʱ), arranger-sealed coda ʔ, and singing ji/qi/xi clarity."""
        from keyframe_lite import TRACT19_JD2_MAX, TRACT19_JD2_MIN, apply_annotation_trajectory
        from onnx_inference import is_unreleased_coda_glottal_stop
        from types import SimpleNamespace

        recorded_a = [float(x) for x in (0.5 * (TRACT19_JD2_MIN + TRACT19_JD2_MAX))]

        def _run(items, *, f0_hz=150.0, pr_pa=800.0, pr_lock=False, is_singing=False, pitch_authored=False):
            spans, pressures, f0s, pr_lks = [], [], [], []
            cur = 0
            for ipa, phase, dur_ms, voiced in items:
                nf = max(1, int(round(dur_ms * 200 / 1000.0)))
                is_sil = phase == "silence" or ipa == "sil"
                spans.append({
                    "start_frame": cur,
                    "end_frame": cur + nf,
                    "ipa": ipa,
                    "phase": phase,
                    "voiced": voiced,
                    "pressure_locked": False if is_sil else pr_lock,
                })
                pressures.extend([0.0 if is_sil else float(pr_pa)] * nf)
                f0s.extend([float(f0_hz)] * nf)
                pr_lks.extend([False if is_sil else pr_lock] * nf)
                cur += nf
            res, _, _ = apply_annotation_trajectory({
                "step_hz": 200,
                "speaker": "JD2",
                "synth_mode": "neural",
                "pose_source": "model",
                "predict_articulation": True,
                "f0_hz": f0s,
                "pressure_pa": pressures,
                "pressure_locks": pr_lks,
                "tract_frames": [list(recorded_a) for _ in range(cur)],
                "glottis_frames": [[0.04, 0.04, 0.04, 1.2, 0.7, 0.0, 0.0, 0.0] for _ in range(cur)],
                "articulation_spans": spans,
                "is_singing": is_singing,
                "pitch_authored": pitch_authored,
            })
            return (
                np.asarray(res["_m33_50hz_phys"], dtype=np.float32),
                np.asarray(res["_m33_50hz_f0"], dtype=np.float32),
                np.asarray(res["_m33_50hz_voiced"], dtype=np.float32),
                np.asarray(res["pressure_pa"], dtype=np.float32),
                spans,
            )

        # 1. Voiced aspiration 3-phase: bʱa and bʰa align cleanly (clean closure, strong murmur asp, vowel onset carryover)
        for sym in ("bʱ", "bʰ"):
            m33, f0, v50, _, spans = _run([
                ("sil", "silence", 60, False),
                (sym, "closure", 45, True),
                (sym, "release", 20, True),
                (sym, "aspiration", 65, True),
                ("a", "normal", 240, True),
                ("sil", "silence", 60, False),
            ], f0_hz=140.0)
            c0, c1 = spans[1]["start_frame"] // 4, max(spans[1]["start_frame"] // 4 + 1, spans[1]["end_frame"] // 4)
            a0, a1 = spans[3]["start_frame"] // 4, max(spans[3]["start_frame"] // 4 + 1, spans[3]["end_frame"] // 4)
            v0 = spans[4]["start_frame"] // 4
            # Phase 1: clean low-frequency voice bar on closure (no breathy/flutter contamination)
            self.assertLessEqual(float(np.max(m33[c0:c1, 30])), 0.06, f"{sym} closure leaked ASP_G")
            self.assertLessEqual(float(np.max(m33[c0:c1, 26])), 4.0, f"{sym} closure leaked FL")
            self.assertGreaterEqual(float(np.min(m33[c0:c1, 25])), 0.52, f"{sym} closure lost voicing RA")
            # Phase 2: calibrated breathy murmur on aspiration (fixes previously modal bʰ)
            self.assertGreaterEqual(float(np.mean(m33[a0:a1, 30])), 0.65, f"{sym} aspiration ASP_G too weak")
            self.assertGreaterEqual(float(np.mean(m33[a0:a1, 23])), 0.10, f"{sym} aspiration CA too narrow")
            # Phase 3: decaying breathy carryover into vowel onset + recovery to modal by vowel mid + mild speech F0 dip
            self.assertGreaterEqual(float(m33[v0, 30]), 0.35, f"{sym} missing vowel-onset breathy carryover")
            self.assertLessEqual(float(m33[v0 + 6, 30]), 0.12, f"{sym} failed to return modal by vowel mid")
            self.assertLess(float(f0[v0]), 138.0, f"{sym} speech onset should have mild F0 dip")

        # 1b. Wu-style voiceless closure + murmured release/aspiration (`pʱa`) keeps closure voiceless
        m33_p, _, v50_p, _, spans_p = _run([
            ("sil", "silence", 60, False),
            ("pʱ", "closure", 45, False),
            ("pʱ", "release", 20, False),
            ("pʱ", "aspiration", 65, True),
            ("a", "normal", 240, True),
            ("sil", "silence", 60, False),
        ], f0_hz=140.0)
        pc0, pc1 = spans_p[1]["start_frame"] // 4, spans_p[1]["end_frame"] // 4
        pa0, pa1 = spans_p[3]["start_frame"] // 4, spans_p[3]["end_frame"] // 4
        self.assertEqual(float(np.max(v50_p[pc0:pc1])), 0.0)
        self.assertLessEqual(float(np.max(m33_p[pc0:pc1, 25])), -0.04)
        self.assertGreaterEqual(float(np.mean(m33_p[pa0:pa1, 30])), 0.65)
        self.assertGreaterEqual(float(np.mean(v50_p[pa0:pa1])), 0.5)

        # 1c. Singing/authored pitch keeps F0 strictly untouched on voiced aspirate
        _, f0_sing, _, _, spans_s = _run([
            ("sil", "silence", 60, False),
            ("bʱ", "closure", 45, True),
            ("bʱ", "release", 20, True),
            ("bʱ", "aspiration", 65, True),
            ("a", "normal", 240, True),
            ("sil", "silence", 60, False),
        ], f0_hz=330.0, pr_lock=True, is_singing=True, pitch_authored=True)
        sv0 = spans_s[4]["start_frame"] // 4
        self.assertAlmostEqual(float(f0_sing[sv0]), 330.0, places=3)

        # 2. Coda glottal stop `ʔ` stays strictly sealed under arranger `pressure_locks=True` (both 50 Hz M33 & 200 Hz VTL)
        #    and in pre-consonantal `VʔC` normal spans, while intervocalic normal `əʔə` stays released.
        m33_g, _, v50_g, pr200_g, spans_g = _run([
            ("sil", "silence", 60, False),
            ("p", "closure", 25, False),
            ("p", "release", 25, False),
            ("a", "normal", 140, True),
            ("ʔ", "closure", 60, False),
            ("sil", "silence", 100, False),
        ], f0_hz=330.0, pr_pa=800.0, pr_lock=True, is_singing=True, pitch_authored=True)
        g0, g1 = spans_g[4]["start_frame"] // 4, spans_g[4]["end_frame"] // 4
        self.assertEqual(float(np.max(m33_g[g0:g1, 20])), 0.0)
        self.assertEqual(float(np.max(m33_g[g0:g1, 30])), 0.0)
        self.assertEqual(float(np.max(v50_g[g0:g1])), 0.0)
        self.assertEqual(float(np.max(pr200_g[spans_g[4]["start_frame"]:spans_g[4]["end_frame"]])), 0.0)

        segs_vqc = [
            SimpleNamespace(ipa="a", start_sec=0.0, end_sec=0.12, is_sil=False),
            SimpleNamespace(ipa="ʔ", start_sec=0.12, end_sec=0.18, is_sil=False),
            SimpleNamespace(ipa="t", start_sec=0.18, end_sec=0.24, is_sil=False),
        ]
        self.assertTrue(is_unreleased_coda_glottal_stop(segs_vqc, ["normal", "normal", "closure"], 1))

        # 3. Singing 440 Hz `xi (ɕ i)` gets uniform plateau tract anchoring from frame 0 (no mid-fricative OOD cliff)
        #    and `qi (tɕʰ i)` keeps explicit aspiration airflow.
        m33_xi, _, _, _, spans_xi = _run([
            ("sil", "silence", 60, False),
            ("ɕ", "normal", 100, False),
            ("i", "normal", 240, True),
            ("sil", "silence", 60, False),
        ], f0_hz=440.0, pr_pa=800.0, pr_lock=True, is_singing=True, pitch_authored=True)
        x0 = spans_xi[1]["start_frame"] // 4
        self.assertLessEqual(float(m33_xi[x0, 9]), -1.10, "440 Hz ɕ onset TCY drifted into OOD palatal collapse")

        m33_qi, _, _, _, spans_qi = _run([
            ("sil", "silence", 60, False),
            ("tɕʰ", "closure", 20, False),
            ("tɕʰ", "release", 36, False),
            ("tɕʰ", "aspiration", 44, False),
            ("i", "normal", 240, True),
            ("sil", "silence", 60, False),
        ], f0_hz=440.0, pr_pa=800.0, pr_lock=True, is_singing=True, pitch_authored=True)
        t50_qi = (np.arange(len(m33_qi), dtype=np.float64) + 0.5) * 0.02
        qa_mask = (t50_qi >= spans_qi[3]["start_frame"] * 0.005) & (t50_qi < spans_qi[3]["end_frame"] * 0.005)
        self.assertTrue(bool(np.any(qa_mask)))
        # Native v4.2 keeps strong aspiration core (>= 0.18) while letting final VOT transition frame decay smoothly into /i/
        qa_asp_peak = float(np.max(m33_qi[qa_mask, 30]))
        self.assertGreaterEqual(qa_asp_peak, 0.18, "tɕʰ aspiration core ASP_G too weak")
        self.assertLessEqual(qa_asp_peak, 0.30, "tɕʰ aspiration ASP_G overloaded into hollow breathiness")

    def test_v121_articulation_phase4_affricate_release_and_unv_ra_sync(self) -> None:
        from keyframe_lite import apply_annotation_trajectory, invalidate_pose_bank_cache
        from m33_onnx_runtime import M33_INDEX, denormalize_m33, load_canonical_m33_poses, lookup_canonical_m33_pose_norm

        invalidate_pose_bank_cache()
        bank = load_canonical_m33_poses(ENGINE / "model_bundle" / "models" / "IPA2Tract-Lite" / "ipa2tract_lite.onnx")

        # 1. Restored pose bank natural aspiration PR & clean tɕʰ / alveolo-palatal geometry
        for sym, min_pr in (("pʰ", 1150.0), ("tʰ", 1150.0), ("kʰ", 1200.0), ("tsʰ", 1250.0), ("tʂʰ", 1350.0)):
            p_asp = denormalize_m33(lookup_canonical_m33_pose_norm(bank, sym, is_aspiration=True))
            self.assertGreaterEqual(float(p_asp[M33_INDEX["PR"]]), min_pr, f"{sym} aspiration PR crushed")
        tch_asp = denormalize_m33(lookup_canonical_m33_pose_norm(bank, "tɕʰ", is_aspiration=True))
        self.assertAlmostEqual(float(tch_asp[M33_INDEX["PR"]]), 1040.0, delta=5.0)
        self.assertAlmostEqual(float(tch_asp[M33_INDEX["ASP_G"]]), 0.24, delta=0.01)
        self.assertAlmostEqual(float(tch_asp[M33_INDEX["CA"]]), 0.048, delta=0.003)
        for sym in ("tɕ", "tɕʰ", "ɕ"):
            p_base = denormalize_m33(lookup_canonical_m33_pose_norm(bank, sym, is_closure=False))
            self.assertLessEqual(float(p_base[M33_INDEX["TTX"]]), 4.425, f"{sym} TTX too fronted")
            self.assertGreaterEqual(float(p_base[M33_INDEX["TBX"]]), 3.055, f"{sym} TBX too retracted")

        # 2. 3-phase voiceless aspirated plosives & affricates, unaspirated affricates (tɕ/tʂ/ts),
        #    and tʰ rapid coronal opening under native IPA2Tract-Lite v4.2 (zero outer PR/TTX crutches)
        def _run_seq(items, f0_hz=135.0):
            cur = 0
            spans = []
            for ipa, phase, dur_ms, voiced in items:
                nf = max(1, int(round(dur_ms / 5.0)))
                spans.append({"start_frame": cur, "end_frame": cur + nf, "ipa": ipa, "phase": phase, "voiced": voiced})
                cur += nf
            tract = [[0.5, -4.5, -0.25, -4.0, 0.0, 0.5, 0.0, -0.1, 1.0, -1.5, 3.5, -1.0, 2.5, -0.5, -1.0, -2.5, 0.0, 0.0, 0.0]] * cur
            f0 = [f0_hz] * cur
            pr = [0.0 if any(sp["phase"] == "silence" and sp["start_frame"] <= i < sp["end_frame"] for sp in spans) else 800.0 for i in range(cur)]
            glot = [[0.04, 0.04, 0.01, 1.3, 0.6, 0.0, 0.0]] * cur
            res, rows50, _ = apply_annotation_trajectory({
                "step_hz": 200, "tract_frames": tract, "f0_hz": f0, "pressure_pa": pr,
                "glottis_frames": glot, "articulation_spans": spans,
                "synth_mode": "neural", "pose_source": "model",
            })
            return res, rows50, spans

        res, rows50, spans = _run_seq([
            ("sil", "silence", 60, False),
            ("pʰ", "closure", 50, False),
            ("pʰ", "release", 22, False),
            ("pʰ", "aspiration", 60, False),
            ("a", "normal", 160, True),
            ("tɕʰ", "closure", 45, False),
            ("tɕʰ", "release", 40, False),
            ("tɕʰ", "aspiration", 55, False),
            ("i", "normal", 160, True),
            ("ɕ", "normal", 100, False),
            ("i", "normal", 160, True),
            ("sil", "silence", 60, False),
        ])
        m33 = np.asarray(res["_m33_50hz_phys"], dtype=np.float32)
        glot200 = np.asarray(res["glottis_frames"], dtype=np.float64)
        t50 = (np.arange(len(m33), dtype=np.float64) + 0.5) * 0.02

        def _mask50(sp):
            return (t50 >= sp["start_frame"] * 0.005) & (t50 < sp["end_frame"] * 0.005)

        # Native v4.2 pʰ release & aspiration hit V5.1 activation zone, natural ASP_G, RA <= -0.04 on all tracks
        m_ph_rel = _mask50(spans[2])
        m_ph_asp = _mask50(spans[3])
        self.assertGreaterEqual(float(np.mean(m33[m_ph_rel, 20])), 1040.0)
        self.assertGreaterEqual(float(np.mean(m33[m_ph_asp, 20])), 1060.0)
        self.assertGreaterEqual(float(np.max(m33[m_ph_asp, 30])), 0.14)
        for sp_unv in (spans[1], spans[2], spans[3], spans[5], spans[6], spans[7], spans[9]):
            mu = _mask50(sp_unv)
            self.assertLessEqual(float(np.max(m33[mu, 25])), -0.039, f"m33 RA leaked on {sp_unv}")
            self.assertLessEqual(float(np.max(rows50[mu, 23])), -0.039, f"rows50 RA leaked on {sp_unv}")
            self.assertLessEqual(float(np.max(glot200[sp_unv["start_frame"]:sp_unv["end_frame"], 4])), -0.039, f"glot200 RA leaked on {sp_unv}")

        # Native v4.2 tɕʰ & ɕ: clean frication release, balanced non-hollow aspiration, natural palatal cavity
        m_tch_rel = _mask50(spans[6])
        m_tch_asp = _mask50(spans[7])
        m_x = _mask50(spans[9])
        self.assertGreaterEqual(float(np.mean(m33[m_tch_rel, 20])), 1010.0)
        self.assertLessEqual(float(np.max(m33[m_tch_rel, 30])), 0.20, "tɕʰ release contaminated by aspiration pose")
        self.assertGreaterEqual(float(np.max(m33[m_tch_asp, 30])), 0.16)
        self.assertLessEqual(float(np.max(m33[m_tch_asp, 30])), 0.28)
        self.assertLessEqual(float(np.max(m33[m_tch_asp, 23])), 0.062)
        self.assertLessEqual(float(np.mean(m33[m_tch_rel, 10])), 4.55)
        self.assertGreaterEqual(float(np.min(m33[m_tch_rel, 12])), 3.05)
        self.assertLessEqual(float(np.mean(m33[m_x, 10])), 4.55)
        self.assertLessEqual(float(np.max(m33[m_x, 10])), 4.60)
        self.assertGreaterEqual(float(np.min(m33[m_x, 12])), 3.05)
        self.assertLessEqual(float(np.mean(m33[m_x, 20])), 1090.0)

        # 3. Native v4.2 unaspirated affricates (tɕ / tʂ / ts): release PR >= 1010 Pa (no 865 Pa crush)
        res_aff, _, spans_aff = _run_seq([
            ("sil", "silence", 60, False),
            ("a", "normal", 140, True),
            ("tɕ", "closure", 50, False),
            ("tɕ", "release", 55, False),
            ("i", "normal", 140, True),
            ("tʂ", "closure", 50, False),
            ("tʂ", "release", 55, False),
            ("a", "normal", 140, True),
            ("ts", "closure", 50, False),
            ("ts", "release", 55, False),
            ("a", "normal", 140, True),
            ("sil", "silence", 60, False),
        ])
        m33_aff = np.asarray(res_aff["_m33_50hz_phys"], dtype=np.float32)
        t50_aff = (np.arange(len(m33_aff), dtype=np.float64) + 0.5) * 0.02
        for aff_lbl, sp_idx in (("tɕ", 3), ("tʂ", 6), ("ts", 9)):
            sp_a = spans_aff[sp_idx]
            ma = (t50_aff >= sp_a["start_frame"] * 0.005) & (t50_aff < sp_a["end_frame"] * 0.005)
            self.assertGreaterEqual(float(np.mean(m33_aff[ma, 20])), 1010.0, f"{aff_lbl} release PR collapsed")

        # 4. Native v4.2 tʰ rapid coronal opening (prevents 60 ms closure drag -> tʂʰ confusion)
        from m33_onnx_runtime import normalize_m33
        from onnx_inference import predict_tract_area_cm2
        res_th, _, spans_th = _run_seq([
            ("sil", "silence", 60, False),
            ("t", "closure", 50, False),
            ("t", "release", 25, False),
            ("a", "normal", 140, True),
            ("tʰ", "closure", 50, False),
            ("tʰ", "release", 22, False),
            ("tʰ", "aspiration", 60, False),
            ("a", "normal", 160, True),
            ("sil", "silence", 60, False),
        ])
        m33_th = np.asarray(res_th["_m33_50hz_phys"], dtype=np.float32)
        t50_th = (np.arange(len(m33_th), dtype=np.float64) + 0.5) * 0.02
        sp_th_asp = spans_th[6]
        m_th_asp = (t50_th >= sp_th_asp["start_frame"] * 0.005) & (t50_th < sp_th_asp["end_frame"] * 0.005)
        ar_th = predict_tract_area_cm2(normalize_m33(m33_th[m_th_asp])[:, :20])
        self.assertGreaterEqual(float(np.mean(ar_th[:, 2])), 0.35, "tʰ aspiration coronal area stayed dragged closed")
        self.assertLessEqual(float(np.mean(m33_th[m_th_asp, 10])), 4.25, "tʰ aspiration TTX dragged too fronted")
        self.assertLessEqual(float(np.mean(m33_th[m_th_asp, 11])), -0.58, "tʰ aspiration TTY dragged too high")

        # 5. Wu-style voiced aspiration `pʱ` must NOT have its 200 Hz `glottis_frames` RA clamped to -0.04
        res_wu, rows50_wu, spans_wu = _run_seq([
            ("sil", "silence", 60, False),
            ("pʱ", "closure", 50, False),
            ("pʱ", "release", 20, False),
            ("pʱ", "aspiration", 60, False),
            ("a", "normal", 160, True),
            ("sil", "silence", 60, False),
        ])
        glot200_wu = np.asarray(res_wu["glottis_frames"], dtype=np.float64)
        asp_wu = spans_wu[3]
        self.assertGreater(
            float(np.max(glot200_wu[asp_wu["start_frame"]:asp_wu["end_frame"], 4])),
            0.0,
            "Wu pʱ 200 Hz glottis_frames RA was erroneously clamped by voiceless unv_clean_200",
        )


if __name__ == "__main__":
    unittest.main()
