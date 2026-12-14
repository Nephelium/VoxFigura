"""Unit tests for language-agnostic pure-IPA alignment (`lang='ipa'`)."""
from __future__ import annotations

from pathlib import Path
import sys
import unittest
from unittest.mock import patch

import numpy as np

ENGINE_DIR = Path(__file__).resolve().parents[1]
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

import m27_bridge  # noqa: E402
import onnx_guided_alignment as oga  # noqa: E402
import onnx_inference  # noqa: E402


class TestPurePhoneAlignment(unittest.TestCase):
    def test_alignment_request_pure_ipa_contract(self) -> None:
        self.assertEqual(m27_bridge._alignment_request({"lang": "ipa"}, "none"), ("", "ipa", "none"))
        self.assertEqual(
            m27_bridge._alignment_request({"lang": "ipa", "text": "你好", "alignment_mode": "guided"}, "guided"),
            ("", "ipa", "blind"),
        )
        with self.assertRaises(m27_bridge.M27InputError) as ctx:
            m27_bridge._alignment_request({"lang": "invalid"}, "blind")
        self.assertEqual(ctx.exception.detail["code"], "unsupported_language")

    def test_decode_browser_joint_pure_ipa_blind_mode(self) -> None:
        n_f = 24
        n_vocab = 252
        frame_logits = np.full((n_f, n_vocab), -8.0, dtype=np.float32)
        ctc_logits = np.full((n_f, n_vocab + 1), -8.0, dtype=np.float32)
        boundary_logits = np.full((n_f, 2), -4.0, dtype=np.float32)
        speech_logits = np.full((n_f,), 4.0, dtype=np.float32)

        # Frames 0..9 -> 'p' (id=2), frames 10..23 -> 'a' (id=40)
        frame_logits[:10, 2] = 6.0
        frame_logits[10:, 40] = 6.0
        boundary_logits[10, 0] = 4.0
        wave = np.zeros(n_f * 320, dtype=np.float32)

        res = oga.decode_browser_joint(
            wave,
            "should be ignored",
            "ipa",
            frame_logits,
            ctc_logits,
            boundary_logits,
            speech_logits,
            alignment_mode="blind",
        )
        self.assertIn("alignment", res)
        align = res["alignment"]
        self.assertEqual(align["mode"], "blind")
        self.assertGreaterEqual(len(align["phones"]), 2)
        self.assertEqual([ph["ipa"] for ph in align["phones"]], ["p", "a"])
        self.assertTrue(all(ph["lang"] == "ipa" for ph in align["phones"]))
        self.assertIn('name = "phones"', align["textgrid"])

    def test_analyze_waveform_onnx_passes_ipa_lang_and_tags_phones(self) -> None:
        captured: dict[str, str] = {}

        class _FakeSession:
            def __init__(self, kind: str) -> None:
                self.kind = kind

        n_f = 24
        wav = np.full(n_f * 320, 0.05, dtype=np.float32)
        f0 = np.full(n_f, 180.0, dtype=np.float32)
        vm = np.ones(n_f, dtype=bool)
        vocab = ["<blank>", "sil"] + [f"p{i}" for i in range(2, 252)]
        vocab[2] = "p"
        vocab[40] = "a"

        def _fake_run_vt(sess, w, *, f0_hz=None, voiced=None, ac_full=None, pc_full=None, **kwargs):
            return np.zeros((n_f, 33), dtype=np.float32), np.zeros((n_f, 33), dtype=np.float32), f0_hz, voiced, ac_full, pc_full

        def _fake_run_va(sess, ac_full, pc_full, lang="auto"):
            captured["lang"] = lang
            frame_logits = np.full((n_f, 252), -8.0, dtype=np.float32)
            frame_logits[:10, 2] = 6.0
            frame_logits[10:, 40] = 6.0
            bnd_logits = np.full((n_f, 2), -4.0, dtype=np.float32)
            bnd_logits[10, 0] = 4.0
            lang_logits = np.zeros((n_f, 10), dtype=np.float32)
            lang_logits[:, 1] = 5.0  # Even if lang head leans zh, lang="ipa" must keep pure IPA
            return {
                "phone_frame_logits": frame_logits,
                "phone_ctc_logits": np.full((n_f, 253), -8.0, dtype=np.float32),
                "bnd_logits": bnd_logits,
                "speech_logit": np.full(n_f, 4.0, dtype=np.float32),
                "lang_logits": lang_logits,
            }

        vt_fake = _FakeSession("vt")
        va_fake = _FakeSession("va")

        def _req(slot: str, device: str = "cpu"):
            return (vt_fake, "cpu") if slot == "Vox2Tract-Lite" else (va_fake, "cpu")

        with (
            patch.object(onnx_inference.LOCAL_MODEL_MANAGER, "require_session", side_effect=_req),
            patch.object(onnx_inference.LOCAL_MODEL_MANAGER, "is_enabled", return_value=True),
            patch.object(onnx_inference.LOCAL_MODEL_MANAGER, "slot_status", return_value={"source": "builtin"}),
            patch.object(onnx_inference.LOCAL_MODEL_MANAGER, "active_path", return_value=Path("fake_v2.onnx")),
            patch("m33_onnx_runtime.is_vox2tract_m33_session", side_effect=lambda s: getattr(s, "kind", "") == "vt"),
            patch("m33_onnx_runtime.is_vox2align_m33_session", side_effect=lambda s: getattr(s, "kind", "") == "va"),
            patch("m33_onnx_runtime.extract_m33_wide_f0_np", return_value=(f0, vm)),
            patch("m33_onnx_runtime.run_vox2tract_m33_session", side_effect=_fake_run_vt),
            patch("m33_onnx_runtime.run_vox2align_m33_session", side_effect=_fake_run_va),
            patch("m33_onnx_runtime.load_vox2align_m33_vocab", return_value={"vocab": vocab, "lang_names": ["auto_ipa", "zh", "en"]}),
        ):
            out, _ = onnx_inference.analyze_waveform_onnx(wav, text="ignored", lang="ipa", alignment_mode="guided")

        self.assertEqual(captured.get("lang"), "ipa")
        self.assertEqual(out["mode"], "blind")
        self.assertEqual([ph["ipa"] for ph in out["phones"]], ["p", "a"])
        self.assertTrue(all(ph["lang"] == "ipa" for ph in out["phones"]))
        self.assertTrue(all(syl["lang"] == "ipa" for syl in out["syllables"]))


if __name__ == "__main__":
    unittest.main()
