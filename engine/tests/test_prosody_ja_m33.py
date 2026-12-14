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
    _LANG_EN,
    _LANG_IPA,
    _LANG_JA,
    _LANG_ZH,
    _STRESS_EN_0,
    _STRESS_EN_1,
    _STRESS_EN_2,
    _TONE_JA_FALL,
    _TONE_JA_H,
    _TONE_JA_L,
    _TONE_NONE,
    _TONE_ZH_2,
    _TONE_ZH_3,
    _is_trill_phone,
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

    def test_mixed_zh_en_ipa_syllables_lang_sandhi_and_en_stress(self) -> None:
        # Mixed ZH (你 好 -> 3+3 sandhi -> 2+3) + EN (Apple Store: primary '1', unstressed '0', primary '1')
        ipa_syls = [
            {"text": "你", "phones": ["n", "i"], "tone": "214", "lang_hint": "zh", "pause_ms": 0.0, "phrase_end": False},
            {"text": "好", "phones": ["x", "a", "ʊ"], "tone": "214", "lang_hint": "zh", "pause_ms": 0.0, "phrase_end": False},
            {"text": "Ap", "phones": ["æ"], "tone": "1", "lang_hint": "en", "pause_ms": 0.0, "phrase_end": False},
            {"text": "ple", "phones": ["p", "ə", "l"], "tone": "0", "lang_hint": "en", "pause_ms": 0.0, "phrase_end": False},
            {"text": "Store", "phones": ["s", "t", "ɔ", "ɹ"], "tone": "1", "lang_hint": "en", "pause_ms": 350.0, "phrase_end": True},
        ]
        steps = prosody_inference_steps(
            "你好 Apple Store",
            phon_feat_dim=32,
            model_file="text2prosody_m33_fp16s.onnx",
            lang="auto",
            tone_sandhi=True,
            ipa_syllables=ipa_syls,
            max_lang_id=7,
            max_tone_id=15,
        )
        _, feeds = next(steps)
        langs = feeds["lang_id"][0].tolist()
        tones = feeds["tone_stress_id"][0].tolist()
        # First 4 phones: 你(n, i -> T2 after 3+3 sandhi) + 好(x, aʊ -> T3), all LANG_ZH
        self.assertEqual(langs[:4], [_LANG_ZH, _LANG_ZH, _LANG_ZH, _LANG_ZH])
        self.assertEqual(tones[:4], [_TONE_ZH_2, _TONE_ZH_2, _TONE_ZH_3, _TONE_ZH_3])
        # Remaining phones: EN stress IDs (NOT ZH T1!), primary on 'Ap' and 'Store', unstressed on 'ple'
        self.assertEqual(langs[4:], [_LANG_EN] * 8)
        self.assertEqual(tones[4], _STRESS_EN_1)
        self.assertEqual(tones[5:8], [_STRESS_EN_0, _STRESS_EN_0, _STRESS_EN_0])
        self.assertEqual(tones[8:], [_STRESS_EN_1] * 4)

        # Secondary stress '2' maps to _STRESS_EN_2, and explicit_tone=True skips ZH sandhi
        steps_exp = prosody_inference_steps(
            "你好",
            phon_feat_dim=32,
            model_file="text2prosody_m33_fp16s.onnx",
            lang="auto",
            tone_sandhi=True,
            ipa_syllables=[
                {"text": "你", "phones": ["n", "i"], "tone": "214", "lang_hint": "zh", "explicit_tone": True},
                {"text": "好", "phones": ["x", "a", "ʊ"], "tone": "214", "lang_hint": "zh"},
                {"text": "to", "phones": ["t", "oʊ"], "tone": "2", "lang_hint": "en"},
            ],
            max_lang_id=7,
            max_tone_id=15,
        )
        _, feeds_exp = next(steps_exp)
        self.assertEqual(feeds_exp["tone_stress_id"][0].tolist()[:2], [_TONE_ZH_3, _TONE_ZH_3])
        self.assertEqual(feeds_exp["tone_stress_id"][0].tolist()[-2:], [_STRESS_EN_2, _STRESS_EN_2])

        # Direct text-mode English sentence must mark phrase-final stressed words with _STRESS_EN_1 (not _STRESS_EN_0)
        steps_en = prosody_inference_steps(
            "Hello world, blue sea.",
            phon_feat_dim=32,
            model_file="text2prosody_m33_fp16s.onnx",
            lang="en",
            max_lang_id=7,
            max_tone_id=15,
        )
        _, feeds_en = next(steps_en)
        self.assertIn(_STRESS_EN_1, feeds_en["tone_stress_id"][0].tolist()[-2:])

    def test_prosody_bridge_forwards_accent_phrase_end(self) -> None:
        from prosody_bridge import ProsodyBridge

        captured = {}

        class _StubPredictor:
            def predict_timeline(self, text, **kwargs):
                captured["ja_moras"] = kwargs.get("ja_moras")
                captured["ipa_syllables"] = kwargs.get("ipa_syllables")
                return {
                    "ok": True,
                    "ja_accent_native": True,
                    "model_meta": {"file": "text2prosody_m33_fp16s.onnx"},
                    "syllables": [{"id": "ja_01", "text": "わ", "tone": "L", "candidates": [{"ipa_display": "w a"}]}],
                    "keyframes_neural": [{"ipa": "a", "duration_ms": 80, "f0_hz": 165.0, "role": "normal", "syl_id": "ja_01"}],
                    "f0_knots_neural": [{"t": 0.04, "hz": 165.0}],
                }

        bridge = ProsodyBridge()
        bridge._predictor = _StubPredictor()
        bridge.predict({
            "text": "わい",
            "lang": "ja",
            "ja_moras": [
                {"text": "わ", "ipa": "w a", "tone": "L", "accent_phrase_end": True},
                {"text": "い", "ipa": "i", "tone": "H↘", "accent_phrase_end": False},
            ],
        })
        self.assertEqual([m["accent_phrase_end"] for m in captured["ja_moras"]], [True, False])

        bridge.predict({
            "text": "わい",
            "lang": "ja",
            "ipa_syllables": [
                {"text": "わ", "phones": ["w", "a"], "tone": "L", "lang_hint": "ja", "accent_phrase_end": True},
                {"text": "い", "phones": ["i"], "tone": "H↘", "lang_hint": "ja", "accent_phrase_end": False},
            ],
        })
        self.assertEqual([s["accent_phrase_end"] for s in captured["ipa_syllables"]], [True, False])

    def test_trill_phones_receive_physiological_duration_floor(self) -> None:
        for ph in ("r", "r̥", "r̪", "ʀ", "ʙ"):
            self.assertTrue(_is_trill_phone(ph), f"expected trill for {ph}")
        for ph in ("r\u0306", "r\u031e", "ɹ", "ɻ", "ɾ", "ʁ", "kˤ"):
            self.assertFalse(_is_trill_phone(ph), f"expected non-trill for {ph}")

        def run_with_speed(speed_scale: float) -> dict[str, int]:
            steps = prosody_inference_steps(
                "",
                lang="ipa",
                ipa_syllables=[{"text": "kˤron", "phones": ["kˤ", "r", "o", "n"], "lang_hint": "ipa"}],
                speed_scale=speed_scale,
                phon_feat_dim=32,
                model_file="text2prosody_m33_fp16s.onnx",
            )
            _, feeds = next(steps)
            n = feeds["phon_feat"].shape[1]
            # Simulate short ONNX prediction (~48 ms for r, ~96/119/148 ms for kˤ/o/n at 1x)
            log_dur = np.log(np.array([[96 / 80, 48 / 80, 119 / 80, 148 / 80]], dtype=np.float32) * speed_scale)
            outputs = [
                log_dur,
                np.zeros((1, n, 3), dtype=np.float32),
                np.full((1, n), 3.0, dtype=np.float32),
                np.full((1, n), -4.0, dtype=np.float32),
                np.zeros((1, n), dtype=np.float32),
            ]
            try:
                steps.send(outputs)
            except StopIteration as done:
                kfs = [kf for kf in done.value["keyframes_neural"] if kf["role"] != "silence"]
                return {kf["ipa"]: kf["duration_ms"] for kf in kfs}
            raise AssertionError("prosody generator did not finish")

        durs_1x = run_with_speed(1.0)
        self.assertEqual(durs_1x["kˤ"], 96)
        self.assertGreaterEqual(durs_1x["r"], 135)
        self.assertEqual(durs_1x["o"], 119)
        self.assertEqual(durs_1x["n"], 148)

        durs_fast = run_with_speed(1.5)
        self.assertLess(durs_fast["r"], durs_1x["r"])


if __name__ == "__main__":
    unittest.main()
