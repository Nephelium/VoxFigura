"""Phonetics & M33 narrow pose tests for 16-scheme historical Chinese IPA symbols."""

from pathlib import Path
import sys
import unittest

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engine"))
sys.path.insert(0, str(ROOT / "engine" / "model_bundle" / "packages" / "kf_ipa_synth"))

from kf_ipa_synth.phonetics import (
    apply_diacritics_to_phys27,
    ipa_to_phon_features,
    ipa_to_phon_features_32_checked,
    validate_ipa_diacritics,
)
import m33_onnx_runtime as m33


class HistoricalIpaPhoneticsTest(unittest.TestCase):
    def test_sinological_symbols_and_diacritics_supported_without_errors(self) -> None:
        symbols = (
            "ȶ", "ȶʰ", "ȡ", "ȡʱ", "ȵ", "ȶɕ", "ȶɕʰ", "ȡʑ", "ᴇ",
            "q̚", "ʔ̙", "t̙s̙ʰ", "bʶ", "pʶʰ", "kᵚ", "ɦᶤ", "aˤ", "a˞", "ĕ", "ĭ", "o̯",
            "w̥", "ɻ̍", "iˤ", "ʎ", "kʷ̚", "ɡʷ", "ŋ̥ʷ", "ʔʷ", "xʷ", "l̥", "r̥",
        )
        bank = m33.load_canonical_m33_poses()
        for sym in symbols:
            val = validate_ipa_diacritics(sym)
            self.assertTrue(val["valid"], f"{sym} failed validate_ipa_diacritics: {val['errors']}")
            f22 = ipa_to_phon_features(sym)
            self.assertGreater(float(np.linalg.norm(f22)), 1e-5, f"{sym} 22D empty")
            f32, ok = ipa_to_phon_features_32_checked(sym)
            self.assertTrue(ok, f"{sym} failed 32D checked lookup")
            self.assertGreater(float(np.linalg.norm(f32)), 1e-5, f"{sym} 32D empty")
            p27 = apply_diacritics_to_phys27(np.zeros(27, dtype=np.float32), sym)
            self.assertTrue(np.all(np.isfinite(p27)), f"{sym} 27D non-finite")
            p33 = m33.lookup_canonical_m33_pose_norm(bank, sym)
            self.assertEqual(p33.shape, (33,))
            self.assertTrue(np.all(np.isfinite(p33)), f"{sym} 33D non-finite")
            w20 = m33.compute_m33_organ_mask_20(sym)
            self.assertEqual(w20.shape, (20,))
            self.assertTrue(np.all(np.isfinite(w20)), f"{sym} 20D mask non-finite")

    def test_nearest_neighbor_preserves_missing_diacritics_and_pharyngeal_mask(self) -> None:
        bank = m33.load_canonical_m33_poses()
        # tʰʲ is outside canonical 252 pose keys directly, so missing diacritic application must differentiate it from plain tʰ
        pose_th = m33.lookup_canonical_m33_pose_norm(bank, "tʰ")
        pose_thj = m33.lookup_canonical_m33_pose_norm(bank, "tʰʲ")
        self.assertGreater(float(np.linalg.norm(pose_thj - pose_th)), 1e-3)

        # uvularized/pharyngealized symbols activate tongue-root weight in 20D organ mask
        w_uv = m33.compute_m33_organ_mask_20("pʶ")
        w_ph = m33.compute_m33_organ_mask_20("pˁ")
        self.assertGreaterEqual(float(w_uv[17]), 0.85)
        self.assertGreaterEqual(float(w_ph[17]), 0.85)


if __name__ == "__main__":
    unittest.main()
