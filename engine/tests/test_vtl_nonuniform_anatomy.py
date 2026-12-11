"""Tests for 3-DOF MRI-grounded non-uniform VTL anatomy XML morph and landmark transfer."""
from __future__ import annotations

from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
EXP_DIR = REPO_ROOT / "experiments" / "m33_v2"
if str(EXP_DIR) not in sys.path:
    sys.path.insert(0, str(EXP_DIR))

from vtl_nonuniform_anatomy import (  # noqa: E402
    NATIVE_DIR,
    NonUniformAnatomicalTransfer,
    NonUniformAnatomySpec,
    build_nonuniform_speaker_xml,
    sample_nonuniform_anatomy,
    verify_speaker_xml_with_vtl,
)


class TestVtlNonUniformAnatomy(unittest.TestCase):
    def test_endpoints_and_nonuniform_morphs_produce_valid_vtl_formants_and_audio(self) -> None:
        specs = {
            "jd2_base": NonUniformAnatomySpec("JD2", 0.0, 0.0, 1.0, 0.0),
            "w02_base": NonUniformAnatomySpec("JD2", 1.0, 1.0, 1.0, 0.0),
            "m01_base": NonUniformAnatomySpec("M01", 0.0, 0.0, 1.0, 0.0),
            "female_nonuniform": NonUniformAnatomySpec("JD2", 1.0, 0.60, 1.0, 0.0),
            "short_pharynx_long_oral": NonUniformAnatomySpec("JD2", 0.95, 0.35, 1.0, 0.0),
            "tall_male": NonUniformAnatomySpec("M01", -0.20, -0.15, 0.95, -5.0),
            "domed_palate_female": NonUniformAnatomySpec("JD2", 0.85, 0.85, 1.10, 8.0),
        }
        results = {}
        with tempfile.TemporaryDirectory(prefix="vtl-test-") as td:
            td_path = Path(td)
            for name, spec in specs.items():
                xml_path = td_path / f"{name}.speaker"
                build_nonuniform_speaker_xml(spec, xml_path)
                res = verify_speaker_xml_with_vtl(xml_path)
                self.assertTrue(res["ok"], msg=f"{name} failed VTL verify: {res}")
                self.assertGreater(res["audio_rms"], 0.01, msg=f"{name} collapsed audio RMS={res['audio_rms']}")
                self.assertGreater(res["triangle_bark2"], 8.0, msg=f"{name} collapsed vowel triangle")
                results[name] = res

            # Confirm exact W02 (1.0, 1.0) reproduces native W02.speaker vowel lengths closely
            native_w02 = verify_speaker_xml_with_vtl(NATIVE_DIR / "W02.speaker")
            for v in ("i", "a", "u"):
                self.assertAlmostEqual(
                    results["w02_base"]["vowel_lengths_cm"][v],
                    native_w02["vowel_lengths_cm"][v],
                    delta=0.05,
                )

        # Physiological check: W02 female endpoint raises F1/F2/F3 relative to JD2 male endpoint
        self.assertGreater(results["w02_base"]["vowel_formants_hz"]["a"][0], results["jd2_base"]["vowel_formants_hz"]["a"][0])
        self.assertGreater(results["w02_base"]["vowel_formants_hz"]["i"][1], results["jd2_base"]["vowel_formants_hz"]["i"][1])
        self.assertGreater(results["w02_base"]["vowel_formants_hz"]["u"][0], results["jd2_base"]["vowel_formants_hz"]["u"][0])
        self.assertLess(results["w02_base"]["vowel_lengths_cm"]["u"], results["jd2_base"]["vowel_lengths_cm"]["u"])

    def test_landmark_transfer_maps_canonical_jd2_into_target_bounds(self) -> None:
        with tempfile.TemporaryDirectory(prefix="vtl-xfer-") as td:
            target_xml = Path(td) / "short_fem.speaker"
            build_nonuniform_speaker_xml(NonUniformAnatomySpec("JD2", 0.90, 0.55, 1.05, 4.0), target_xml)
            xfer = NonUniformAnatomicalTransfer(NATIVE_DIR / "JD2.speaker", target_xml)
            idx_a = xfer.keys.index("a")
            src_a = xfer.source[idx_a]
            mapped_a = xfer.apply(src_a, symbol="a")
            self.assertTrue(np.allclose(mapped_a, xfer.target[idx_a], atol=1e-5))
            self.assertTrue(np.all(mapped_a >= xfer.tgt_min - 1e-6))
            self.assertTrue(np.all(mapped_a <= xfer.tgt_max + 1e-6))

            rng = np.random.default_rng(20261210)
            for _ in range(8):
                spec = sample_nonuniform_anatomy(rng)
                self.assertIn(spec.male_anchor, ("JD2", "M01"))


if __name__ == "__main__":
    unittest.main()
