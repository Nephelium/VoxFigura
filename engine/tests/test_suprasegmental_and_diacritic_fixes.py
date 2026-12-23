"""Regression tests for IPA diacritic feature/physics fixes (ᶣ, ʴ, unknown extIPA Mn fallback)."""
from __future__ import annotations

import base64
import json
import sys
import unittest
from pathlib import Path

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
ENGINE_DIR = REPO_ROOT / "engine"
KF_PKG_DIR = ENGINE_DIR / "model_bundle" / "packages" / "kf_ipa_synth"
for p in (str(ENGINE_DIR), str(KF_PKG_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from kf_ipa_synth.phonetics import (  # noqa: E402
    KF26_INDEX,
    apply_diacritics_to_phys27,
    default_organ_mask,
    ipa_to_phon_features_32_checked,
    ipa_to_phon_features_35_checked,
    ipa_to_phon_features_checked,
    validate_ipa_diacritics,
)
from m33_onnx_runtime import M33_TO_VTL19, REST_M33_PHYS, normalize_m33, synthesize_tract2vox_m33_24k_session  # noqa: E402
import keyframe_lite as kl  # noqa: E402
import onnxruntime as ort  # noqa: E402


class SuprasegmentalAndDiacriticFixesTest(unittest.TestCase):
    def test_labial_palatal_rhotic_and_unknown_extipa_diacritics(self) -> None:
        # 1. ᶣ (labial-palatalized): sets BOTH rounded=1.0 and place_palatal>=0.7 across 22D/32D/35D
        for fn in (ipa_to_phon_features_checked, ipa_to_phon_features_32_checked, ipa_to_phon_features_35_checked):
            vec, ok = fn("tᶣ")
            self.assertTrue(ok)
            self.assertGreaterEqual(float(vec[19]), 0.99)  # rounded
            self.assertGreaterEqual(float(vec[7]), 0.69)   # place_palatal
            self.assertGreaterEqual(float(vec[10]), 0.99)  # manner_stop preserved

        # ᶣ conflicts with less-rounded (̜) just like ʷ
        val_conflict = validate_ipa_diacritics("tᶣ\u031c")
        self.assertFalse(val_conflict["valid"])

        # ᶣ shifts both LP (rounding) and TCX/TBX (palatalization) in phys27 + pins them in organ mask
        base_phys27 = np.zeros(27, dtype=np.float32)
        base_phys27[8] = 0.5   # TCX
        base_phys27[9] = -1.6  # TCY
        base_phys27[12] = 2.0  # TBX
        base_phys27[13] = 0.0  # TBY
        base_phys27[4] = 0.0   # LP
        base_phys27[5] = 0.8   # LD
        shifted = apply_diacritics_to_phys27(base_phys27, "tᶣ")
        self.assertGreater(float(shifted[4]), 0.6)   # lip protrusion LP increased
        self.assertGreater(float(shifted[8]), 1.4)   # dorsum fronted TCX
        mask_tq = default_organ_mask("tᶣ")
        self.assertGreaterEqual(float(mask_tq[KF26_INDEX["LP"]]), 0.9)
        self.assertGreaterEqual(float(mask_tq[KF26_INDEX["TBX"]]), 0.8)

        # 2. ʴ (superscript rhoticized): mirrors ˞ in 22D/32D/35D + organ mask
        for fn in (ipa_to_phon_features_checked, ipa_to_phon_features_32_checked, ipa_to_phon_features_35_checked):
            vec_r, ok_r = fn("aʴ")
            self.assertTrue(ok_r)
            self.assertGreaterEqual(float(vec_r[6]), 0.84)  # place_retroflex
        mask_ar = default_organ_mask("aʴ")
        self.assertGreaterEqual(float(mask_ar[KF26_INDEX["TTX"]]), 0.85)

        # 3. Unknown extIPA combining marks (Unicode Mn: s͎ U+034E, t͉ U+0349) preserve base consonant
        v_s, ok_s = ipa_to_phon_features_32_checked("s")
        v_sw, ok_sw = ipa_to_phon_features_32_checked("s\u034e")
        self.assertTrue(ok_s and ok_sw)
        np.testing.assert_allclose(v_sw, v_s, atol=1e-6)

        v_t, ok_t = ipa_to_phon_features_32_checked("t")
        v_tw, ok_tw = ipa_to_phon_features_32_checked("t\u0349")
        self.assertTrue(ok_t and ok_tw)
        np.testing.assert_allclose(v_tw, v_t, atol=1e-6)

    def test_24k_m33_synthesis_for_labial_palatal_rhotic_and_unknown_mn(self) -> None:
        model_root = ENGINE_DIR / "model_bundle"
        sess = ort.InferenceSession(
            str(model_root / "models" / "Tract2Vox-Lite" / "tract2vox_lite.onnx"),
            providers=["CPUExecutionProvider"],
        )
        nsf = json.loads(
            (model_root / "models" / "Tract2Vox-Lite" / "tract2vox_m33_24k_nsf_params.json").read_text(encoding="utf-8")
        )
        spk_d = json.loads((model_root / "speakers" / "jingjing-lecture.spk.json").read_text(encoding="utf-8"))
        spk_emb = np.frombuffer(base64.b64decode(spk_d["embedding_fp16_b64"]), dtype=np.float16).astype(np.float32)
        spk_emb = spk_emb / max(1e-8, float(np.linalg.norm(spk_emb)))

        def _synth(spans_ms: list[tuple[str, int, int]], total_ms: int) -> np.ndarray:
            nf = max(8, int(round(total_ms * 200 / 1000.0)))
            rest19 = REST_M33_PHYS[M33_TO_VTL19].tolist()
            payload = {
                "step_hz": 200,
                "tract_frames": [rest19 for _ in range(nf)],
                "glottis_frames": [[0.037, 0.037, 0.013, 1.22, 0.90, 0.0, 0.0, 0.0] for _ in range(nf)],
                "f0_hz": [165.0] * nf,
                "pressure_pa": [800.0] * nf,
                "articulation_spans": [
                    {"ipa": sym, "start_frame": int(round(a * 0.2)), "end_frame": int(round(b * 0.2))}
                    for sym, a, b in spans_ms
                ],
                "pose_source": "model",
                "use_m33_vocoder": True,
            }
            out_p = kl.apply_annotation_trajectory(payload)
            if isinstance(out_p, tuple):
                out_p = out_p[0]
            return synthesize_tract2vox_m33_24k_session(
                sess,
                nsf,
                normalize_m33(np.asarray(out_p["_m33_50hz_phys"], dtype=np.float32)),
                np.asarray(out_p["_m33_50hz_f0"], dtype=np.float32),
                np.asarray(out_p["_m33_50hz_voiced"], dtype=np.float32),
                spk_emb,
            )

        w_t = _synth([("t", 0, 80), ("a", 80, 260)], 260)
        w_tq = _synth([("tᶣ", 0, 80), ("a", 80, 260)], 260)
        w_a = _synth([("a", 0, 220)], 220)
        w_ar = _synth([("aʴ", 0, 220)], 220)
        w_sw = _synth([("s\u034e", 0, 120), ("a", 120, 260)], 260)

        for wav in (w_t, w_tq, w_a, w_ar, w_sw):
            self.assertTrue(np.all(np.isfinite(wav)))
            self.assertGreater(float(np.max(np.abs(wav))), 0.05)

        spec_t_tq = float(
            np.mean(np.abs(20.0 * np.log10(np.abs(np.fft.rfft(w_t)) + 1e-6) - 20.0 * np.log10(np.abs(np.fft.rfft(w_tq)) + 1e-6)))
        )
        spec_a_ar = float(
            np.mean(np.abs(20.0 * np.log10(np.abs(np.fft.rfft(w_a)) + 1e-6) - 20.0 * np.log10(np.abs(np.fft.rfft(w_ar)) + 1e-6)))
        )
        self.assertGreater(spec_t_tq, 2.5)
        self.assertGreater(spec_a_ar, 2.5)


if __name__ == "__main__":
    unittest.main()
