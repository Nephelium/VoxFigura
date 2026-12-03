import sys
from pathlib import Path
import unittest
import numpy as np

ENGINE_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = ENGINE_DIR.parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from onnx_inference import ensure_pure_numpy_imports
from prosody_timeline import (
    _LANG_IPA,
    _LANG_JA,
    _TONE_JA_FALL,
    _TONE_JA_H,
    _TONE_JA_L,
    _TONE_NONE,
    prosody_inference_steps,
)


class TestProsodyJapaneseM33(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        ensure_pure_numpy_imports()

    def test_ja_moras_native_m33_vs_legacy_fallback(self) -> None:
        moras = [
            {"text": "あ", "ipa": "a", "tone": "H↘", "pause_ms": 0.0, "phrase_end": False, "is_question": False},
            {"text": "め", "ipa": "m e", "tone": "L", "pause_ms": 350.0, "phrase_end": True, "is_question": False},
        ]

        # M33 native model path: lang_id = 4 (JA), tone_stress_id = [12 (FALL), 10 (L), 10 (L)]
        steps_m33 = prosody_inference_steps(
            "あめ",
            phon_feat_dim=32,
            model_file="text2prosody_m33_fp16s.onnx",
            lang="ja",
            ja_moras=moras,
            max_lang_id=7,
            max_tone_id=15,
        )
        names, feeds = next(steps_m33)
        self.assertEqual(names, ["log_dur", "f0_st3", "voiced_logit", "pause_logit", "log_pause_dur"])
        self.assertEqual(feeds["lang_id"].tolist(), [[_LANG_JA, _LANG_JA, _LANG_JA]])
        self.assertEqual(feeds["tone_stress_id"].tolist(), [[_TONE_JA_FALL, _TONE_JA_L, _TONE_JA_L]])
        n = feeds["phon_feat"].shape[1]
        dummy = [
            np.zeros((1, n), dtype=np.float32),
            np.zeros((1, n, 3), dtype=np.float32),
            np.full((1, n), 3.0, dtype=np.float32),
            np.full((1, n), -3.0, dtype=np.float32),
            np.zeros((1, n), dtype=np.float32),
        ]
        try:
            steps_m33.send(dummy)
            self.fail("Expected StopIteration with final prosody dict")
        except StopIteration as done:
            res = done.value
            self.assertTrue(res["ok"])
            self.assertTrue(res["ja_accent_native"])
            self.assertEqual(len(res["syllables"]), 2)
            self.assertEqual(res["phone_cards"][0]["lang"], "ja")

        # Legacy v4 fallback path: clamps to LANG_IPA=3 and TONE_NONE=0 without out-of-bounds crash
        steps_v4 = prosody_inference_steps(
            "あめ",
            phon_feat_dim=32,
            model_file="text2prosody_lite_v4_32d_fp16s.onnx",
            lang="ja",
            ja_moras=moras,
            max_lang_id=3,
            max_tone_id=9,
        )
        _, feeds_v4 = next(steps_v4)
        self.assertEqual(feeds_v4["lang_id"].tolist(), [[_LANG_IPA, _LANG_IPA, _LANG_IPA]])
        self.assertEqual(feeds_v4["tone_stress_id"].tolist(), [[_TONE_NONE, _TONE_NONE, _TONE_NONE]])
        try:
            steps_v4.send(dummy)
            self.fail("Expected StopIteration")
        except StopIteration as done:
            self.assertFalse(done.value["ja_accent_native"])

    def test_real_m33_onnx_ja_pitch_contrast(self) -> None:
        onnx_path = REPO_ROOT / ".cache" / "custom-models" / "m33_v1" / "text2prosody_m33_fp16s.onnx"
        if not onnx_path.is_file():
            self.skipTest("M33 Text2Prosody ONNX not staged locally")
        import onnxruntime as ort

        sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])

        def _run_moras(tones):
            moras = [
                {"text": "あ", "ipa": "a", "tone": tones[0], "pause_ms": 0.0},
                {"text": "め", "ipa": "m e", "tone": tones[1], "pause_ms": 350.0, "phrase_end": True},
            ]
            st = prosody_inference_steps(
                "あめ", phon_feat_dim=32, model_file=onnx_path.name, lang="ja", ja_moras=moras,
                max_lang_id=7, max_tone_id=15,
            )
            names, feeds = next(st)
            outs = sess.run(names, feeds)
            try:
                st.send(outs)
            except StopIteration as done:
                return done.value
            raise AssertionError("unreachable")

        # Compare atamadaka `あ＼め` (H↘ L: rain) vs heiban `あめ` (L H: candy)
        rain = _run_moras(["H↘", "L"])
        candy = _run_moras(["L", "H"])
        self.assertTrue(rain["ja_accent_native"])
        # First mora vowel F0 should be higher for H↘ L (rain) than L H (candy), and second mora reversed
        rain_a = rain["phone_cards"][0]["f0_mid"]
        rain_e = rain["phone_cards"][2]["f0_mid"]
        candy_a = candy["phone_cards"][0]["f0_mid"]
        candy_e = candy["phone_cards"][2]["f0_mid"]
        self.assertGreater(rain_a - rain_e, candy_a - candy_e)


if __name__ == "__main__":
    unittest.main()
