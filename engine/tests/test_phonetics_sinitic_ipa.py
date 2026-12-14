"""Phonetics & M33 narrow pose tests for Sinitic dialect syllabic consonant aliases."""

from pathlib import Path
import sys
import unittest

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engine"))
sys.path.insert(0, str(ROOT / "engine" / "model_bundle" / "packages" / "kf_ipa_synth"))

from kf_ipa_synth.phonetics import (
    ipa_to_phon_features,
    ipa_to_phon_features_32_checked,
    validate_ipa_diacritics,
)


class SiniticIpaPhoneticsTest(unittest.TestCase):
    def test_syllabic_consonant_aliases_and_apical_vowels(self) -> None:
        base_apical_front, ok_front = ipa_to_phon_features_32_checked("ɿ")
        base_apical_back, ok_back = ipa_to_phon_features_32_checked("ʅ")
        self.assertTrue(ok_front)
        self.assertTrue(ok_back)

        for sym in ("z\u0329", "z\u030d"):
            val = validate_ipa_diacritics(sym)
            self.assertTrue(val["valid"], f"{sym} invalid: {val['errors']}")
            f32, ok = ipa_to_phon_features_32_checked(sym)
            self.assertTrue(ok, f"{sym} failed 32D lookup")
            np.testing.assert_allclose(f32, base_apical_front, atol=1e-6)

        for sym in ("ʐ\u0329", "ʐ\u030d"):
            val = validate_ipa_diacritics(sym)
            self.assertTrue(val["valid"], f"{sym} invalid: {val['errors']}")
            f32, ok = ipa_to_phon_features_32_checked(sym)
            self.assertTrue(ok, f"{sym} failed 32D lookup")
            np.testing.assert_allclose(f32, base_apical_back, atol=1e-6)

        for nas in ("m\u030d", "n\u030d", "ŋ\u030d", "l\u030d", "m\u0329", "n\u0329", "ŋ\u0329", "l\u0329"):
            val = validate_ipa_diacritics(nas)
            self.assertTrue(val["valid"], f"{nas} invalid: {val['errors']}")
            f22 = ipa_to_phon_features(nas)
            self.assertGreater(float(np.linalg.norm(f22)), 1e-5, f"{nas} 22D empty")
            f32, ok = ipa_to_phon_features_32_checked(nas)
            self.assertTrue(ok, f"{nas} failed 32D lookup")
            self.assertTrue(np.all(np.isfinite(f32)))


if __name__ == "__main__":
    unittest.main()
