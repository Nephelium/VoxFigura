"""Unit tests for Phase 2 strict narrow-IPA multilingual cleaning rules."""
from __future__ import annotations

from pathlib import Path
import sys
import unittest

REPO_ROOT = Path(__file__).resolve().parents[2]
CLEAN_DIR = REPO_ROOT / "experiments" / "m33_v2" / "clean_narrow_corpus"
if str(CLEAN_DIR) not in sys.path:
    sys.path.insert(0, str(CLEAN_DIR))

import rules_clean as rc  # noqa: E402


class CleanNarrowRulesTest(unittest.TestCase):
    def test_japanese_u_fronting_strictly_after_s_ts_z(self) -> None:
        segs = [
            {"narrow_ipa": "s", "rule_note": ""},
            {"narrow_ipa": "ɯ̈ᵝ", "rule_note": ""},       # s + u -> fronted ɯ̟ᵝ
            {"narrow_ipa": "t͡s", "rule_note": ""},
            {"narrow_ipa": "ɯ̥̈ᵝ", "rule_note": ""},     # ts + devoiced u -> ɯ̟̥ᵝ
            {"narrow_ipa": "n", "rule_note": ""},
            {"narrow_ipa": "ɯ̈ᵝ", "rule_note": ""},       # n + u -> MUST STAY ɯ̈ᵝ!
            {"narrow_ipa": "ɾ", "rule_note": ""},
            {"narrow_ipa": "ɯ̈ᵝ", "rule_note": ""},       # r + u -> MUST STAY ɯ̈ᵝ!
            {"narrow_ipa": "sː", "rule_note": ""},        # geminate fricative -> is_long=1
        ]
        out, st = rc.clean_japanese_utterance(segs)
        self.assertEqual(out[1]["narrow_ipa"], "ɯ̟ᵝ")
        self.assertEqual(out[3]["narrow_ipa"], "ɯ̟̥ᵝ")
        self.assertEqual(out[5]["narrow_ipa"], "ɯ̈ᵝ")
        self.assertEqual(out[7]["narrow_ipa"], "ɯ̈ᵝ")
        self.assertEqual(out[8]["is_long"], 1)
        self.assertEqual(st["jp_u_fronted"], 1)
        self.assertEqual(st["jp_u_devoiced_fronted"], 1)

    def test_persian_geminate_and_coda_aspiration_fixes(self) -> None:
        # xatte -> χ æ t̚ tʰ e (NEVER tʰ + tʰ!), skotland -> s k o t l æ n d, rg# -> ɾ ɡ (NOT ɟ!)
        segs = [
            {"source_label": "x", "narrow_ipa": "χ", "start_s": "0.0", "end_s": "0.08", "rule_note": ""},
            {"source_label": "a", "narrow_ipa": "æ", "start_s": "0.08", "end_s": "0.16", "rule_note": ""},
            {"source_label": "t", "narrow_ipa": "tʰ", "start_s": "0.16", "end_s": "0.24", "rule_note": ""},
            {"source_label": "t", "narrow_ipa": "tʰ", "start_s": "0.24", "end_s": "0.31", "rule_note": ""},
            {"source_label": "e", "narrow_ipa": "e", "start_s": "0.31", "end_s": "0.40", "rule_note": ""},
            {"source_label": "r", "narrow_ipa": "r", "start_s": "0.40", "end_s": "0.47", "rule_note": ""},
            {"source_label": "g", "narrow_ipa": "ɟ", "start_s": "0.47", "end_s": "0.55", "rule_note": ""},
        ]
        out, st = rc.clean_persian_utterance(segs)
        self.assertEqual(out[2]["narrow_ipa"], "t̚")
        self.assertEqual(out[3]["narrow_ipa"], "tʰ")
        self.assertEqual(out[6]["narrow_ipa"], "ɡ")
        self.assertEqual(st["fa_geminate_first_unrel"], 1)
        self.assertEqual(st["fa_prepausal_kg_fixed"], 1)

    def test_english_strict_narrow_fixes_diphthong_clear_l_and_open_rounded_oe(self) -> None:
        # "float | clouds | chose | catch | tree | street | always | water"
        segs = [
            {"ipa": "f", "start_sec": 0.00, "end_sec": 0.08, "is_sil": False},
            {"ipa": "l", "start_sec": 0.08, "end_sec": 0.14, "is_sil": False},
            {"ipa": "oʊ", "start_sec": 0.14, "end_sec": 0.28, "is_sil": False},
            {"ipa": "t", "start_sec": 0.28, "end_sec": 0.34, "is_sil": False},
            {"ipa": "sil", "start_sec": 0.34, "end_sec": 0.40, "is_sil": True},
            {"ipa": "k", "start_sec": 0.40, "end_sec": 0.50, "is_sil": False},
            {"ipa": "l", "start_sec": 0.50, "end_sec": 0.56, "is_sil": False},
            {"ipa": "aʊ", "start_sec": 0.56, "end_sec": 0.70, "is_sil": False},
            {"ipa": "l", "start_sec": 0.70, "end_sec": 0.78, "is_sil": False},
            {"ipa": "d", "start_sec": 0.78, "end_sec": 0.84, "is_sil": False},
            {"ipa": "sil", "start_sec": 0.84, "end_sec": 0.90, "is_sil": True},
            {"ipa": "tʃ", "start_sec": 0.90, "end_sec": 1.00, "is_sil": False},
            {"ipa": "oʊ", "start_sec": 1.00, "end_sec": 1.14, "is_sil": False},
            {"ipa": "tʃ", "start_sec": 1.14, "end_sec": 1.24, "is_sil": False},
            {"ipa": "m", "start_sec": 1.24, "end_sec": 1.32, "is_sil": False},
            {"ipa": "sil", "start_sec": 1.32, "end_sec": 1.36, "is_sil": True},
            {"ipa": "ʃ", "start_sec": 1.36, "end_sec": 1.44, "is_sil": False},
            {"ipa": "t", "start_sec": 1.44, "end_sec": 1.54, "is_sil": False},
            {"ipa": "ɹ", "start_sec": 1.54, "end_sec": 1.62, "is_sil": False},
            {"ipa": "i", "start_sec": 1.62, "end_sec": 1.74, "is_sil": False},
            {"ipa": "sil", "start_sec": 1.74, "end_sec": 1.80, "is_sil": True},
            {"ipa": "s", "start_sec": 1.80, "end_sec": 1.90, "is_sil": False},
            {"ipa": "t", "start_sec": 1.90, "end_sec": 2.00, "is_sil": False},
            {"ipa": "ɹ", "start_sec": 2.00, "end_sec": 2.08, "is_sil": False},
            {"ipa": "i", "start_sec": 2.08, "end_sec": 2.20, "is_sil": False},
            {"ipa": "sil", "start_sec": 2.20, "end_sec": 2.24, "is_sil": True},
            {"ipa": "ɔ", "start_sec": 2.24, "end_sec": 2.34, "is_sil": False},
            {"ipa": "l", "start_sec": 2.34, "end_sec": 2.40, "is_sil": False},
            {"ipa": "w", "start_sec": 2.40, "end_sec": 2.48, "is_sil": False},
            {"ipa": "ɑ", "start_sec": 2.48, "end_sec": 2.58, "is_sil": False},
            {"ipa": "t", "start_sec": 2.58, "end_sec": 2.62, "is_sil": False},
            {"ipa": "ɝ", "start_sec": 2.62, "end_sec": 2.74, "is_sil": False},
        ]
        out, st = rc.refine_en_broad_segments_strict(segs)
        ipas = [x["ipa"] for x in out if not x.get("is_sil")]
        self.assertEqual(st["en_diphthongs_split"], 3)
        # float -> f l o ʊ t̚ (clear l kept before diphthong, then oʊ split to o + ʊ!)
        self.assertEqual(ipas[:5], ["f", "l", "o", "ʊ", "t̚"])
        # clouds -> kʰ l a ʊ ɫ d̚ (clear l before aʊ, dark ɫ before d, short pre-pause d -> unreleased d̚!)
        self.assertEqual(ipas[5:11], ["kʰ", "l", "a", "ʊ", "ɫ", "d̚"])
        # chose + catch me -> pre-vocalic tʃꟹʰ, pre-consonantal coda tʃꟹ (unaspirated!)
        self.assertEqual(ipas[11:16], ["tʃꟹʰ", "o", "ʊ", "tʃꟹ", "m"])
        # tree -> ʃꟹ t̠ʰ ɹ̠̊ꟹ i; street -> s t̠ ɹ̠ꟹ i
        self.assertEqual(ipas[16:20], ["ʃꟹ", "t̠ʰ", "ɹ̠̊ꟹ", "i"])
        self.assertEqual(ipas[20:24], ["s", "t̠", "ɹ̠ꟹ", "i"])
        # always -> ɔ ɫ w (dark ɫ before w!); water -> ɑ ɾ ɝ (flapped t before ɝ!)
        self.assertEqual(ipas[24:30], ["ɔ", "ɫ", "w", "ɑ", "ɾ", "ɝ"])

        # TIMIT: NFC-reordered devoiced /r/, s+t[cl]+tʰ[rel], coda tʃ, real nasal/lateral release & diphthong split
        timit_segs = [
            {"ipa": "s", "start_sec": 0.00, "end_sec": 0.06, "is_sil": False},
            {"ipa": "t", "start_sec": 0.06, "end_sec": 0.11, "is_sil": False, "is_closure": True},
            {"ipa": "tʰ", "start_sec": 0.11, "end_sec": 0.15, "is_sil": False, "is_release": True},
            {"ipa": "ɹ\u030a\u0320\u0339", "start_sec": 0.15, "end_sec": 0.22, "is_sil": False},
            {"ipa": "aɪ", "start_sec": 0.22, "end_sec": 0.36, "is_sil": False},
            {"ipa": "t̚", "start_sec": 0.36, "end_sec": 0.42, "is_sil": False, "is_closure": True},
            {"ipa": "n̩", "start_sec": 0.42, "end_sec": 0.50, "is_sil": False},
            {"ipa": "d̚", "start_sec": 0.50, "end_sec": 0.56, "is_sil": False, "is_closure": True},
            {"ipa": "ɫ̩", "start_sec": 0.56, "end_sec": 0.64, "is_sil": False},
            {"ipa": "tʃ", "start_sec": 0.64, "end_sec": 0.72, "is_sil": False, "is_aspiration": True},
        ]
        tout, tst = rc.upgrade_timit_narrow_to_m33(timit_segs)
        tipas = [x["ipa"] for x in tout]
        self.assertEqual(tipas, ["s", "t", "t", "ɹ̠̊ꟹ", "a", "ɪ", "tⁿ", "n̩", "dˡ", "ɫ̩", "tʃꟹ"])
        self.assertEqual(tst["en_timit_s_cluster_fixed"], 1)
        self.assertEqual(tst["en_nasal_release"], 1)
        self.assertEqual(tst["en_lateral_release"], 1)
        self.assertEqual(tst["en_diphthongs_split"], 1)

    def test_arabic_onset_aspiration_and_length_preservation(self) -> None:
        segs = [
            {"narrow_ipa": "t", "start_s": "0.0", "end_s": "0.06", "rule_note": ""},
            {"narrow_ipa": "aː", "start_s": "0.06", "end_s": "0.20", "rule_note": ""},
            {"narrow_ipa": "tˤ", "start_s": "0.20", "end_s": "0.28", "rule_note": ""},
            {"narrow_ipa": "ɑ", "start_s": "0.28", "end_s": "0.36", "rule_note": ""},
            {"narrow_ipa": "k", "start_s": "0.36", "end_s": "0.42", "rule_note": ""},
            {"narrow_ipa": "sil", "start_s": "0.42", "end_s": "0.50", "rule_note": ""},
        ]
        out, st, dropped = rc.clean_arabic_utterance(segs)
        self.assertFalse(dropped)
        self.assertEqual(out[0]["narrow_ipa"], "tʰ")  # onset non-emphatic aspirated
        self.assertEqual(out[1]["is_long"], 1)         # long vowel flagged
        self.assertEqual(out[2]["narrow_ipa"], "tˤ")  # emphatic NEVER aspirated
        self.assertEqual(out[4]["narrow_ipa"], "k")   # coda k unaspirated
        self.assertEqual(st["ar_onset_tk_aspirated"], 1)
        self.assertEqual(st["ar_long_marked"], 1)


if __name__ == "__main__":
    unittest.main()
