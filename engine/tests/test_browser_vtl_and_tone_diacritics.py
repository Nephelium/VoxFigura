"""Regression tests for browser VTL worker isolation and combining tone diacritic invariance."""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
ENGINE = REPO_ROOT / "engine"
BUNDLE_PKG = ENGINE / "model_bundle" / "packages" / "kf_ipa_synth"
for p in (str(ENGINE), str(BUNDLE_PKG)):
    if p not in sys.path:
        sys.path.insert(0, p)

from kf_ipa_synth.phonetics import (  # noqa: E402
    canonicalize_ipa_lookup,
    ipa_to_phon_features_32_checked,
    ipa_to_phon_features_checked,
    strip_ipa_tone_marks,
    validate_ipa_diacritics,
)
from m33_onnx_runtime import (  # noqa: E402
    compute_m33_organ_mask_20,
    is_exact_canonical_m33_symbol,
    load_canonical_m33_poses,
    lookup_canonical_m33_pose_norm,
)


class BrowserVtlWorkerIsolationTests(unittest.TestCase):
    def test_browser_vtl_worker_imports_and_applies_bell_overlays_without_kf_ipa_synth(self) -> None:
        worker_ts = (REPO_ROOT / "packages" / "model-adapters" / "src" / "browser-vtl.worker.ts").read_text(encoding="utf-8")
        glob_match = re.search(r"import\.meta\.glob<string>\(\[(.*?)\]", worker_ts, re.S)
        self.assertIsNotNone(glob_match)
        patterns = re.findall(r"'([^']+)'", glob_match.group(1))
        self.assertNotIn("../../../engine/keyframe_lite.py", patterns)
        self.assertNotIn("../../../engine/ipa_articulation.py", patterns)
        self.assertIn("../../../engine/bell_overlay.py", patterns)

        with tempfile.TemporaryDirectory() as tmp:
            stage = Path(tmp) / "vox-vtl"
            stage.mkdir(parents=True, exist_ok=True)
            for pat in patterns:
                rel = pat[len("../../../engine/"):]
                if "*" in rel:
                    base_dir = ENGINE / rel.split("*", 1)[0].rstrip("/")
                    for src_file in base_dir.rglob("*.py"):
                        dst_file = stage / src_file.relative_to(ENGINE)
                        dst_file.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copy2(src_file, dst_file)
                else:
                    src_file = ENGINE / rel
                    dst_file = stage / rel
                    dst_file.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(src_file, dst_file)

            shutil.copy2(
                REPO_ROOT / "packages" / "model-adapters" / "src" / "browser-vtl-assets" / "bridge.py",
                stage / "browser_vtl.py",
            )

            script = """
import sys
stage = sys.argv[1]
sys.path[:] = [p for p in sys.path if not p.endswith("engine") and "kf_ipa_synth" not in p]
sys.path.insert(0, stage)
import numpy as np
import dense_channel
from bell_overlay import apply_keyframe_bell_overlays_tract19
from validation import TRACT19_JD2_MIN, TRACT19_JD2_MAX

for forbidden in ("kf_ipa_synth", "keyframe_lite", "ipa_articulation"):
    try:
        __import__(forbidden)
        raise AssertionError(f"{forbidden} unexpectedly importable in isolated browser VTL dir")
    except ModuleNotFoundError:
        pass

base = np.tile(0.5 * (TRACT19_JD2_MIN + TRACT19_JD2_MAX), (20, 1))
# Plain articulation_spans without target_params/pose_delta (Explore physical mode payload)
out1, err1 = apply_keyframe_bell_overlays_tract19(
    base,
    [{"start_frame": 0, "end_frame": 10, "ipa": "w"}, {"start_frame": 10, "end_frame": 20, "ipa": "a"}],
    field_prefix="articulation_spans",
)
assert err1 is None and out1 is not None and np.allclose(out1, base)

# Span with pose_delta
out2, err2 = apply_keyframe_bell_overlays_tract19(
    base,
    [{"start_frame": 2, "end_frame": 14, "pose_delta": {"LP": 0.15}}],
    field_prefix="articulation_spans",
)
assert err2 is None and out2 is not None and out2[8, 4] > base[8, 4]

# Out-of-range pose_delta must still reject cleanly
out3, err3 = apply_keyframe_bell_overlays_tract19(
    base,
    [{"start_frame": 2, "end_frame": 14, "pose_delta": {"LP": 5.0}}],
    field_prefix="articulation_spans",
)
assert out3 is None and isinstance(err3, dict) and err3["error"]["code"] == "out_of_range"
print("ISOLATED_OK")
"""
            env = {k: v for k, v in os.environ.items() if k != "PYTHONPATH"}
            proc = subprocess.run(
                [sys.executable, "-B", "-c", script, str(stage)],
                cwd=tmp,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, msg=f"stdout={proc.stdout}\nstderr={proc.stderr}")
            self.assertIn("ISOLATED_OK", proc.stdout)


class ToneDiacriticInvarianceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.bank = load_canonical_m33_poses(
            ENGINE / "model_bundle" / "models" / "IPA2Tract-Lite" / "canonical_m33_poses_narrow.json"
        )

    def test_combining_and_suprasegmental_tone_marks_never_collapse_to_schwa(self) -> None:
        tone_marks = (
            "\u030b", "\u0301", "\u0304", "\u0300", "\u030f", "\u030c", "\u0302",
            "\u1dc4", "\u1dc5", "\u1dc6", "\u1dc7", "\u1dc8", "\u1dc9",
        )
        supra_marks = ("˥", "˩˥", "꜒", "⁵", "ꜜ", "ꜛ", "↗", "↘")
        bases = ("a", "i", "u", "ɑ", "ɛ", "ɔ", "y", "ɯ", "ã", "a̰", "a̤", "a̟", "ä", "ə˞", "m̩", "n̩", "ŋ̩", "eɪ", "aɪ", "tɕ", "dʑ")

        for base in bases:
            f22_b, ok22_b = ipa_to_phon_features_checked(base)
            f32_b, ok32_b = ipa_to_phon_features_32_checked(base)
            self.assertTrue(ok22_b, msg=base)
            self.assertTrue(ok32_b, msg=base)
            pose_b = lookup_canonical_m33_pose_norm(self.bank, base)
            exact_b = is_exact_canonical_m33_symbol(self.bank, base)
            mask_b = compute_m33_organ_mask_20(base)

            for mark in (*tone_marks, *supra_marks):
                sym = base + mark
                f22, ok22 = ipa_to_phon_features_checked(sym)
                f32, ok32 = ipa_to_phon_features_32_checked(sym)
                self.assertTrue(ok22, msg=f"22D failed for {sym!r}")
                self.assertTrue(ok32, msg=f"32D failed for {sym!r}")
                np.testing.assert_allclose(f22, f22_b, atol=0.0, err_msg=f"22D mismatch for {sym!r}")
                np.testing.assert_allclose(f32, f32_b, atol=0.0, err_msg=f"32D mismatch for {sym!r}")

                pose = lookup_canonical_m33_pose_norm(self.bank, sym)
                np.testing.assert_allclose(pose, pose_b, atol=0.0, err_msg=f"M33 pose mismatch for {sym!r}")
                self.assertEqual(is_exact_canonical_m33_symbol(self.bank, sym), exact_b, msg=sym)

                mask = compute_m33_organ_mask_20(sym)
                np.testing.assert_allclose(mask, mask_b, atol=0.0, err_msg=f"Organ mask mismatch for {sym!r}")

                val = validate_ipa_diacritics(sym)
                self.assertTrue(val["valid"], msg=f"Validation failed for {sym!r}: {val}")
                self.assertEqual(val["errors"], [], msg=sym)
                self.assertEqual(val["warnings"], [], msg=sym)

        self.assertEqual(canonicalize_ipa_lookup("ç\u0301"), "ç")
        self.assertEqual(strip_ipa_tone_marks("ç\u1dc8"), "ç")
        self.assertEqual(strip_ipa_tone_marks("ã\u1dc4"), "ã")

    def test_all_ipa_catalog_tone_items_preserve_vowel_poses(self) -> None:
        cat = json.loads((REPO_ROOT / "public" / "data" / "ipa-plus-catalog.json").read_text(encoding="utf-8"))
        entries = {e["id"]: e for e in cat["entries"]}
        tone_chart = next(c for c in cat["charts"]["ipa"] if c.get("id") == "tones")
        pose_a = lookup_canonical_m33_pose_norm(self.bank, "a")
        pose_i = lookup_canonical_m33_pose_norm(self.bank, "i")
        for eid in tone_chart["ids"]:
            e = entries.get(eid)
            if not e or e.get("isExample"):
                continue
            mark = e.get("insertText") or ""
            if not mark:
                continue
            np.testing.assert_allclose(lookup_canonical_m33_pose_norm(self.bank, "a" + mark), pose_a, atol=0.0, err_msg=eid)
            np.testing.assert_allclose(lookup_canonical_m33_pose_norm(self.bank, "i" + mark), pose_i, atol=0.0, err_msg=eid)


if __name__ == "__main__":
    unittest.main()
