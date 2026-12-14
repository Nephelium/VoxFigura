"""Regressions for selected IPA targets and sub-frame articulation events."""

from pathlib import Path
import sys
import unittest
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ipa_articulation import normalize_tract, preserve_stop_transients
from ipa_reference_library import poses
from ipa_reference_trajectory import prepare_reference_trajectories, protection_weights
from keyframe_lite import apply_annotation_trajectory, default_poses
from validation import M27_MIN_PA


class IpaArticulationTest(unittest.TestCase):
    def test_selected_vowel_tracks_its_primary_tract_and_keeps_model_default(self):
        recorded = next(entry["params"] for entry in poses() if entry["symbol"] == "a")
        n = 30
        span = {"start_frame": 0, "end_frame": n, "ipa": "a", "phase": "normal"}
        payload = {
            "step_hz": 200, "speaker": "JD2", "synth_mode": "neural",
            "f0_hz": [130] * n, "pressure_pa": [620] * n,
            "tract_frames": [recorded] * n,
            "glottis_frames": [[0.04, 0.04, 0.04, 1.2, 0, 0.4, 0, 0]] * n,
            "articulation_spans": [span],
        }
        baseline, _, _ = apply_annotation_trajectory(payload)
        current, _, _ = apply_annotation_trajectory({
            **payload, "pose_source": "custom",
            "articulation_spans": [{**span, "pose_target_19": recorded}],
        })
        primary = [3, 4, 5, 7, 8, 9]
        desired = np.asarray(recorded)[primary]
        actual = np.asarray(current["tract_frames"])[14, primary]
        original = np.asarray(baseline["tract_frames"])[14, primary]
        self.assertLess(np.linalg.norm(actual - desired), 0.4 * np.linalg.norm(original - desired))

        model = default_poses({"phones": [{"ipa": "a", "closure": False}]})["poses"][0]
        model_anchored, _, _ = apply_annotation_trajectory({
            **payload, "pose_source": "stored",
            "articulation_spans": [{**span, "pose_target_19": model}],
        })
        np.testing.assert_array_equal(model_anchored["tract_frames"], baseline["tract_frames"])

    def test_lateral_endings_survive_both_control_rates(self):
        from onnx_inference import active_ipa2tract_cond_dim

        recorded = {entry["symbol"]: entry["params"] for entry in poses()}
        lateral = np.array(recorded["l"])
        vowel = np.array(recorded["a"])
        targets = np.vstack((
            np.tile(lateral, (34, 1)),
            np.linspace(lateral, vowel, 6),
            np.tile(vowel, (20, 1)),
        ))
        spans = [
            {"start_frame": 0, "end_frame": 20, "ipa": "l", "phase": "normal", "lateral_ending": "hold"},
            {"start_frame": 20, "end_frame": 40, "ipa": "l", "phase": "normal", "lateral_ending": "release"},
            {"start_frame": 40, "end_frame": 60, "ipa": "a", "phase": "normal"},
        ]
        payload = {
            "step_hz": 200, "speaker": "JD2", "f0_hz": [130] * 60, "pressure_pa": [620] * 60,
            "tract_frames": targets.tolist(), "articulation_spans": spans,
            "glottis_frames": [[0.04, 0.04, 0.04, 1.2, 0, 0.4, 0, 0]] * 60,
        }
        # Physical VTL mode and explicit custom-pose neural mode both preserve the planned lateral hold/release.
        for mode, pose_source in (("physical", None), ("neural", "custom")):
            with self.subTest(mode=mode, pose_source=pose_source):
                req = {**payload, "synth_mode": mode}
                if pose_source:
                    req["pose_source"] = pose_source
                rendered, rows_50, _ = apply_annotation_trajectory(req)
                dense = np.asarray(rendered["tract_frames"])
                np.testing.assert_allclose(dense[:40, [11, 18]], targets[:40, [11, 18]], atol=1e-6)
                centers = np.arange(2, 40, 4)
                np.testing.assert_allclose(rows_50[:len(centers), [11, 16]], targets[centers][:, [11, 18]], atol=1e-6)
                self.assertTrue(np.all(np.asarray(rendered["pressure_pa"])[5:40] > 0))
                ordinary_spans = [{key: value for key, value in span.items() if key != "lateral_ending"} for span in spans]
                ordinary_req = {**req, "articulation_spans": ordinary_spans}
                ordinary, _, _ = apply_annotation_trajectory(ordinary_req)
                np.testing.assert_array_equal(dense[40:], ordinary["tract_frames"][40:])

        # M33 neural model-default mode keeps IPA2Tract-Lite's in-manifold /l/ instead of clobbering with VTL JD2 poses.
        if active_ipa2tract_cond_dim() in (104, 108):
            rendered_m33, rows_50_m33, _ = apply_annotation_trajectory({
                **payload, "synth_mode": "neural", "pose_source": "model",
            })
            ordinary_spans = [{key: value for key, value in span.items() if key != "lateral_ending"} for span in spans]
            ordinary_m33, ordinary_50_m33, _ = apply_annotation_trajectory({
                **payload, "synth_mode": "neural", "pose_source": "model", "articulation_spans": ordinary_spans,
            })
            np.testing.assert_allclose(rows_50_m33, ordinary_50_m33, atol=1e-6)
            self.assertFalse(np.allclose(rows_50_m33[:5, [11, 16]], targets[np.arange(2, 20, 4)][:, [11, 18]], atol=0.1))
            # default_poses returns M33 canonical /l/ when M33 is active (not out-of-manifold VTL TTY=+0.74/TS3=-0.74)
            m33_l = default_poses({"phones": [{"ipa": "l", "closure": False}]})["poses"][0]
            self.assertLess(m33_l[11], 0.3)
            self.assertGreater(m33_l[18], -0.4)

    def test_reference_selection_distinguishes_onset_and_intervocalic_affricates(self):
        requests = [
            {"ipa": "p͡ɸ", "start_smp": 0, "end_smp": 3600, "affricate": True,
             "position": "onset", "right_vowel": "a"},
            {"ipa": "pɸ", "start_smp": 7200, "end_smp": 12000, "affricate": True,
             "position": "intervocalic", "left_vowel": "a", "right_vowel": "a"},
            {"ipa": "pɸ̥", "start_smp": 12000, "end_smp": 14400, "affricate": True,
             "position": "intervocalic"},
        ]
        refs, missing = prepare_reference_trajectories(requests, 14400, 240, 60)
        self.assertEqual(missing, ["pɸ̥"])
        self.assertEqual([ref.info["reference_position"] for ref in refs], ["onset", "intervocalic"])
        self.assertLess(refs[0].info["source_end_s"], refs[1].info["source_start_s"])
        self.assertGreater(np.ptp(refs[1].controls_pa[:, 5]), 0)

    def test_reference_and_protected_pose_preserve_synth_mode_and_sync_50hz(self):
        vowel = next(entry["params"] for entry in poses() if entry["symbol"] == "a")
        protected = [*vowel]
        protected[5] = 1.7
        n = 66
        requests = [{
            "ipa": "ɸ", "start_smp": 20 * 240, "end_smp": 46 * 240,
            "position": "intervocalic", "left_vowel": "a", "right_vowel": "a",
        }]
        payload = {
            "step_hz": 200, "speaker": "JD2", "synth_mode": "neural",
            "f0_hz": list(range(135, 135 + n)), "pressure_pa": [620] * n,
            "pressure_locks": [True] * n,
            "tract_frames": [protected] * 20 + [vowel] * (n - 20),
            "glottis_frames": [[0.04, 0.04, 0.04, 1.2, 0, 0.4, 0, 0]] * n,
            "articulation_spans": [
                {"start_frame": 0, "end_frame": 20, "ipa": "a", "phase": "normal", "locked": True,
                 "pose_protected": True, "pressure_locked": True},
                {"start_frame": 20, "end_frame": 46, "ipa": "ɸ", "phase": "normal", "voiced": False,
                 "pressure_locked": True},
                {"start_frame": 46, "end_frame": n, "ipa": "a", "phase": "normal", "pressure_locked": True},
            ],
            "reference_spans": requests,
        }
        resolved, rows_50, info = apply_annotation_trajectory(payload)
        self.assertEqual(resolved["synth_mode"], "neural")
        self.assertEqual(info["protected_ipa_poses"], ["a"])
        self.assertEqual(info["recorded_articulation"][0]["reference_position"], "intervocalic")
        weights = protection_weights(0, 20 * 240, slice(0, 20), 240)
        self.assertEqual(weights[0], 0)
        self.assertEqual(weights[-1], 0)
        raw = np.asarray(resolved["tract_frames"])
        indices = list(range(14)) + [16, 17, 18]
        np.testing.assert_allclose(raw[:20][weights == 1], [protected] * int(np.sum(weights == 1)), atol=1e-7)

        refs, _ = prepare_reference_trajectories(requests, n * 240, 240, n)
        core = refs[0].weights == 1
        np.testing.assert_allclose(raw[20:46, indices][core], refs[0].controls_pa[core, :17], atol=1e-8)

        # 50 Hz neural control rows receive both the protected pose and the reference trajectory.
        centers = np.minimum(np.arange((n + 3) // 4) * 4 + 2, n - 1)
        prot_50 = (centers < 20) & (weights[np.minimum(centers, 19)] == 1)
        self.assertTrue(np.any(prot_50))
        np.testing.assert_allclose(
            rows_50[prot_50, :17],
            np.repeat(np.asarray(protected)[indices][None, :], int(np.sum(prot_50)), axis=0),
            atol=1e-6,
        )
        ref_50_core = (centers >= 20) & (centers < 46)
        ref_50_core[ref_50_core] &= core[centers[ref_50_core] - 20]
        self.assertTrue(np.any(ref_50_core))
        np.testing.assert_allclose(rows_50[ref_50_core, :17], raw[centers[ref_50_core]][:, indices], atol=1e-6)

        normal, _, _ = apply_annotation_trajectory({**payload, "reference_spans": []})
        for key in ("tract_frames", "pressure_pa", "glottis_frames"):
            for edge in (20, 45, 46, 47):
                np.testing.assert_array_equal(resolved[key][edge], normal[key][edge])
        np.testing.assert_array_equal(resolved["f0_hz"], payload["f0_hz"])
        np.testing.assert_allclose(resolved["pressure_pa"], payload["pressure_pa"], atol=1e-6)

        # Physical mode remains physical when explicitly requested.
        phys, _, _ = apply_annotation_trajectory({**payload, "synth_mode": "physical"})
        self.assertEqual(phys["synth_mode"], "physical")

    def test_reference_trajectory_aligns_pressure_and_preserves_host_voice_quality(self):
        vowel = next(entry["params"] for entry in poses() if entry["symbol"] == "a")
        n = 96
        payload = {
            "step_hz": 200, "speaker": "JD2", "synth_mode": "neural",
            "f0_hz": [155.0] * n, "pressure_pa": [750.0] * n,
            "tract_frames": [vowel] * n,
            "glottis_frames": [[0.04, 0.04, 0.02, 1.22, 1.0, 0.5, 20.0, 0.0]] * n,
            "articulation_spans": [
                {"start_frame": 0, "end_frame": 32, "ipa": "a", "phase": "normal"},
                {"start_frame": 32, "end_frame": 62, "ipa": "ʎ", "phase": "normal", "voiced": True},
                {"start_frame": 62, "end_frame": n, "ipa": "a", "phase": "normal"},
            ],
            "reference_spans": [{
                "ipa": "ʎ", "start_smp": 32 * 240, "end_smp": 62 * 240,
                "position": "intervocalic", "left_vowel": "a", "right_vowel": "a",
            }],
        }
        resolved, _, _ = apply_annotation_trajectory(payload)
        baseline, _, _ = apply_annotation_trajectory({**payload, "reference_spans": []})
        pr = np.asarray(resolved["pressure_pa"])
        gl = np.asarray(resolved["glottis_frames"])
        gl_base = np.asarray(baseline["glottis_frames"])
        # No +100 Pa single-frame cliff at the reference boundary.
        self.assertLess(float(np.max(np.abs(np.diff(pr[10:-5])))), 45.0)
        # Voiced lateral preserves host glottal quality (LAG, RA, PS, FL, SHIM).
        np.testing.assert_allclose(gl[:, 3:], gl_base[:, 3:], atol=1e-6)

    def test_short_articulator_targets_do_not_inject_single_frame_spikes(self):
        from ipa_articulation import ArticulatorTarget, apply_articulator_targets
        from keyframe_lite import raised_cosine_bell

        rows = np.zeros((10, 27), dtype=np.float64)
        rows[:, :17] = M27_MIN_PA[:17] + 0.5
        target_pose = np.ones(17, dtype=np.float64)
        weights = np.ones(17, dtype=np.float64)
        before = rows.copy()
        apply_articulator_targets(rows, [ArticulatorTarget(4, 5, target_pose, weights, None)], raised_cosine_bell, lambda x: x)
        apply_articulator_targets(rows, [ArticulatorTarget(4, 6, target_pose, weights, None)], raised_cosine_bell, lambda x: x)
        np.testing.assert_array_equal(rows, before)

    def test_protection_ramp_preserves_release_and_uses_full_uncropped_bounds(self):
        step = 240
        weights = protection_weights(0, 24 * step, slice(0, 24), step, 20 * step)
        self.assertEqual(weights[0], 0.)
        self.assertEqual(weights[20], 1.)
        self.assertEqual(weights[21], 1.)
        self.assertEqual(weights[23], 0.)
        cropped = protection_weights(-18 * step, 6 * step, slice(0, 6), step, 2 * step)
        np.testing.assert_array_equal(cropped, weights[18:])

    def test_sub_grid_release_and_explicit_locks_preserve_peak_without_leaking(self):
        dense = np.repeat(M27_MIN_PA[None, :], 12, axis=0)
        dense[6, 5] = 0.4
        dense[6, 18:24] = [520, 0.1, 0.1, 0.1, 1.2, 0.1]
        control = np.repeat(M27_MIN_PA[None, :], 3, axis=0)
        control[:, 17] = 180
        control[1, 5] = 0.75
        control[1, 18] = 200
        before = control.copy()
        target = M27_MIN_PA[:17].copy()
        target[5] = 0.3
        weights = np.zeros(17)
        weights[5] = 1
        locked = np.zeros(control.shape, dtype=bool)
        locked[1, 18] = True
        events = [
            {"phase": "closure", "start_frame": 0, "end_frame": 4},
            {"phase": "release", "start_frame": 5, "end_frame": 5,
             "start_sample": 1008, "end_sample": 1152},
            {"phase": "release", "start_frame": 6, "end_frame": 8},
            {"phase": "release", "start_frame": 8, "end_frame": 10},
        ]
        preserve_stop_transients(
            control, dense, events, 4, [False, False, True], locks_50=locked,
            short_targets={1: (normalize_tract(target), weights)}, step_samples=240,
        )
        self.assertAlmostEqual(control[1, 5], 0.3, places=5)
        self.assertEqual(control[1, 18], 200)
        np.testing.assert_array_equal(control[:, 17], before[:, 17])
        np.testing.assert_array_equal(control[2], before[2])

        control = before.copy()
        preserve_stop_transients(control, dense, events[2:], 4, [False, False, True], locks_50=locked)
        self.assertEqual(control[1, 5], 0.4)
        self.assertEqual(control[1, 18], 200)
        self.assertEqual(control[1, 19], 0.1)

    def test_connected_lateral_and_nasal_custom_poses_stay_smooth(self):
        recorded = {entry["symbol"]: entry["params"] for entry in poses()}
        a_pose, l_pose, m_pose = recorded["a"], recorded["l"], recorded["m"]

        # 1) Prevocalic onset lateral [a l a] without hard lateral_ending overwrite stays smooth (no flap cliff).
        n_lat = 56
        lat_payload = {
            "step_hz": 200, "speaker": "JD2", "synth_mode": "neural", "pose_source": "custom",
            "f0_hz": [150.0] * n_lat, "pressure_pa": [800.0] * n_lat,
            "tract_frames": [a_pose] * 20 + [l_pose] * 16 + [a_pose] * 20,
            "glottis_frames": [[0.01, 0.01, 0.05, 1.22, 0.2, 0.0, 0.25, 0.0]] * n_lat,
            "articulation_spans": [
                {"start_frame": 0, "end_frame": 20, "ipa": "a", "phase": "normal", "pose_target_19": a_pose},
                {"start_frame": 20, "end_frame": 36, "ipa": "l", "phase": "normal", "lateral_ending": "release", "pose_target_19": l_pose},
                {"start_frame": 36, "end_frame": n_lat, "ipa": "a", "phase": "normal", "pose_target_19": a_pose},
            ],
        }
        lat_out, _, _ = apply_annotation_trajectory(lat_payload)
        lat_tr = np.asarray(lat_out["tract_frames"])
        self.assertLess(float(np.max(np.abs(np.diff(lat_tr[:, 11])))), 0.18)

        # 2) Intervocalic nasal [a m a] keeps soft lip closure and preserves anticipatory/carryover velum coupling.
        n_nas = 60
        nas_payload = {
            "step_hz": 200, "speaker": "JD2", "synth_mode": "neural", "pose_source": "custom",
            "f0_hz": [150.0] * n_nas, "pressure_pa": [800.0] * n_nas,
            "tract_frames": [a_pose] * 20 + [m_pose] * 20 + [a_pose] * 20,
            "glottis_frames": [[0.01, 0.01, 0.05, 1.22, 0.2, 0.0, 0.25, 0.0]] * n_nas,
            "articulation_spans": [
                {"start_frame": 0, "end_frame": 20, "ipa": "a", "phase": "normal", "pose_target_19": a_pose},
                {"start_frame": 20, "end_frame": 40, "ipa": "m", "phase": "normal", "pose_target_19": m_pose},
                {"start_frame": 40, "end_frame": n_nas, "ipa": "a", "phase": "normal", "pose_target_19": a_pose},
            ],
        }
        nas_out, _, _ = apply_annotation_trajectory(nas_payload)
        nas_tr = np.asarray(nas_out["tract_frames"])
        # Velum stays coupled across nasal release instead of slamming shut to -0.10 immediately.
        self.assertGreater(float(nas_tr[41, 7]), 0.15)
        # Lip motion inside the nasal closure [20..38] stays smooth without harsh flap/plosive snaps.
        self.assertLess(float(np.max(np.abs(np.diff(nas_tr[20:39, 5])))), 0.25)

    def test_english_narrow_aspiration_for_stops_and_ch(self):
        bundle_pkg = Path(__file__).resolve().parents[1] / "model_bundle" / "packages" / "kf_ipa_synth"
        if str(bundle_pkg) not in sys.path:
            sys.path.insert(0, str(bundle_pkg))
        from kf_ipa_synth.phonetics import ipa_to_phon_features, is_ipa_aspirated
        from kf_ipa_synth.text2ipa import _arpabet_or_timit_to_ipa_stresses

        self.assertTrue(is_ipa_aspirated("tʃʰ"))
        self.assertFalse(is_ipa_aspirated("tʃ"))
        self.assertEqual(float(ipa_to_phon_features("tʃʰ")[18]), 1.0)

        speech_ipa, _ = _arpabet_or_timit_to_ipa_stresses(["S", "P", "IY1", "CH"], is_cmu=True)
        bitch_ipa, _ = _arpabet_or_timit_to_ipa_stresses(["B", "IH1", "CH"], is_cmu=True)
        switch_ipa, _ = _arpabet_or_timit_to_ipa_stresses(["S", "W", "IH1", "CH"], is_cmu=True)
        paper_ipa, _ = _arpabet_or_timit_to_ipa_stresses(["P", "EY1", "P", "ER0"], is_cmu=True)
        apart_ipa, _ = _arpabet_or_timit_to_ipa_stresses(["AH0", "P", "AA1", "R", "T"], is_cmu=True)
        tsunami_ipa, _ = _arpabet_or_timit_to_ipa_stresses(["T", "S", "UW0", "N", "AA1", "M", "IY0"], is_cmu=True)

        self.assertEqual(speech_ipa, ["s", "p", "i", "tʃʰ"])
        self.assertEqual(bitch_ipa, ["b", "ɪ", "tʃʰ"])
        self.assertEqual(switch_ipa, ["s", "w", "ɪ", "tʃʰ"])
        self.assertEqual(paper_ipa, ["pʰ", "eɪ", "p", "ɚ"])
        self.assertEqual(apart_ipa, ["ə", "pʰ", "ɑ", "ɹ", "t"])
        self.assertEqual(tsunami_ipa, ["t", "s", "u", "n", "ɑ", "m", "i"])

    def test_mixed_auto_payload_applies_custom_targets_only_to_ipa_spans(self):
        recorded_a = next(entry["params"] for entry in poses() if entry["symbol"] == "a")
        n = 90
        base_spans = [
            {"start_frame": 0, "end_frame": 30, "ipa": "a", "phase": "normal"},
            {"start_frame": 30, "end_frame": 60, "ipa": "sil", "phase": "silence", "voiced": False},
            {"start_frame": 60, "end_frame": 90, "ipa": "a", "phase": "normal"},
        ]
        payload = {
            "step_hz": 200, "speaker": "JD2", "synth_mode": "neural",
            "f0_hz": [130] * n, "pressure_pa": [620] * 30 + [0] * 30 + [620] * 30,
            "tract_frames": [recorded_a] * n,
            "glottis_frames": [[0.04, 0.04, 0.04, 1.2, 0, 0.4, 0, 0]] * n,
            "articulation_spans": base_spans,
        }
        model_baseline, _, _ = apply_annotation_trajectory(payload)
        mixed_auto, _, _ = apply_annotation_trajectory({
            **payload,
            "pose_source": "custom",
            "articulation_spans": [
                base_spans[0],  # plain-text span: no pose_target_19 -> stays on model default
                base_spans[1],
                {**base_spans[2], "pose_target_19": recorded_a},  # [IPA] span: tracks custom pose
            ],
        })
        primary = [3, 4, 5, 7, 8, 9]
        desired = np.asarray(recorded_a)[primary]
        base_tr = np.asarray(model_baseline["tract_frames"])
        mixed_tr = np.asarray(mixed_auto["tract_frames"])

        # Span 0 (plain text without pose_target_19) stays on the model trajectory instead of snapping to recorded_a.
        text_drift = float(np.linalg.norm(mixed_tr[14, primary] - base_tr[14, primary]))
        model_gap = float(np.linalg.norm(base_tr[14, primary] - desired))
        self.assertLess(text_drift, 0.15 * model_gap)

        # Span 2 ([IPA] with pose_target_19) tracks the custom recorded_a target closely.
        ipa_err = float(np.linalg.norm(mixed_tr[74, primary] - desired))
        ipa_base_err = float(np.linalg.norm(base_tr[74, primary] - desired))
        self.assertLess(ipa_err, 0.4 * ipa_base_err)

    def test_voicing_and_devoicing_diacritics_map_to_counterparts_and_respect_validity(self):
        from kf_ipa_synth.phonetics import ipa_to_phon_features_32_checked, resolve_voicing_counterpart, validate_ipa_diacritics
        from onnx_inference import active_ipa2tract_cond_dim

        self.assertEqual(resolve_voicing_counterpart("t\u032c"), "d")
        self.assertEqual(resolve_voicing_counterpart("s\u032c"), "z")
        self.assertEqual(resolve_voicing_counterpart("h\u032c"), "ɦ")
        self.assertEqual(resolve_voicing_counterpart("d\u0325"), "t")
        self.assertEqual(resolve_voicing_counterpart("z\u0325"), "s")
        self.assertEqual(resolve_voicing_counterpart("ɡ\u0325"), "k")
        # Voicing on voiced/vowel/glottal stop is ignored; devoicing on sonorants/vowels is kept
        self.assertEqual(resolve_voicing_counterpart("d\u032c"), "d")
        self.assertEqual(resolve_voicing_counterpart("a\u032c"), "a")
        self.assertEqual(resolve_voicing_counterpart("t\u0325"), "t")
        self.assertEqual(resolve_voicing_counterpart("ŋ\u030a"), "ŋ\u030a")
        self.assertEqual(resolve_voicing_counterpart("l\u0325"), "l\u0325")
        self.assertIn("\u032c", validate_ipa_diacritics("a\u032c")["ignored_diacritics"])
        self.assertIn("\u0325", validate_ipa_diacritics("t\u0325")["ignored_diacritics"])

        f_tv, ok_tv = ipa_to_phon_features_32_checked("t\u032c")
        f_d, ok_d = ipa_to_phon_features_32_checked("d")
        self.assertTrue(ok_tv and ok_d)
        np.testing.assert_allclose(f_tv, f_d, atol=1e-6)

        for cl in (False, True):
            p_tv = default_poses({"phones": [{"ipa": "t\u032c", "closure": cl}]})["poses"][0]
            p_d = default_poses({"phones": [{"ipa": "d", "closure": cl}]})["poses"][0]
            np.testing.assert_allclose(p_tv, p_d, atol=1e-6)
            p_df = default_poses({"phones": [{"ipa": "d\u0325", "closure": cl}]})["poses"][0]
            p_t = default_poses({"phones": [{"ipa": "t", "closure": cl}]})["poses"][0]
            np.testing.assert_allclose(p_df, p_t, atol=1e-6)

        if active_ipa2tract_cond_dim() in (104, 108):
            m33_l = default_poses({"phones": [{"ipa": "l\u0325", "closure": False}]})["poses"][0]
            self.assertEqual(len(m33_l), 19)

    def test_syllable_onset_velar_nasal_closes_while_coda_stays_free(self):
        from m33_onnx_runtime import normalize_m33
        from onnx_inference import LOCAL_MODEL_MANAGER, active_ipa2tract_cond_dim, predict_tract_area_cm2

        if active_ipa2tract_cond_dim() not in (104, 108) or not LOCAL_MODEL_MANAGER.is_enabled("IPA2Tract-Lite"):
            self.skipTest("M33 IPA2Tract-Lite not active")

        neutral = default_poses({"phones": [{"ipa": "a", "closure": False}]})["poses"][0]
        segs = [
            ("m", 16, True, True),
            ("i", 20, True, False),
            ("ɛ", 20, True, False),
            ("ŋ", 20, True, False),   # syllable 1 coda
            ("ŋ", 18, True, True),    # syllable 2 onset
            ("w", 16, True, False),
            ("i", 20, True, False),
            ("ɐ", 24, True, False),
        ]
        spans = []
        cur = 0
        for ipa, dur, voiced, is_onset in segs:
            span = {
                "start_frame": cur,
                "end_frame": cur + dur,
                "ipa": ipa,
                "phase": "normal",
                "voiced": voiced,
            }
            if is_onset:
                span["syllable_onset"] = True
            spans.append(span)
            cur += dur

        payload = {
            "step_hz": 200,
            "speaker": "JD2",
            "synth_mode": "neural",
            "f0_hz": [135.0] * cur,
            "pressure_pa": [620.0] * cur,
            "tract_frames": [neutral] * cur,
            "glottis_frames": [[0.04, 0.04, 0.04, 1.2, 0.0, 0.4, 0.0, 0.0]] * cur,
            "articulation_spans": spans,
        }
        updated, _, _ = apply_annotation_trajectory(payload)
        m33_phys = np.asarray(updated["_m33_50hz_phys"], dtype=np.float32)
        tract_200 = np.asarray(updated["tract_frames"], dtype=np.float32)
        areas_50 = predict_tract_area_cm2(normalize_m33(m33_phys)[..., :20])

        coda_span = spans[3]
        onset_span = spans[4]
        c0, c1 = coda_span["start_frame"] // 4, coda_span["end_frame"] // 4
        o0, o1 = onset_span["start_frame"] // 4, onset_span["end_frame"] // 4

        onset_dor_min = float(np.min(areas_50[o0:o1, 3]))
        coda_dor_min = float(np.min(areas_50[c0:c1, 3]))
        onset_vo_max = float(np.max(tract_200[onset_span["start_frame"]:onset_span["end_frame"], 7]))

        self.assertLess(onset_dor_min, 0.03)
        self.assertLess(coda_dor_min, 0.03)
        self.assertGreater(onset_vo_max, 0.0)

        # Verify gated onset-nasal canonical pin: if a predictor leaves onset frames open (> 0.03 cm2)
        # while leaving one frame already tightly sealed (< 0.01 cm2), only the open frames are pulled closed.
        import chunked_synthesis
        from m33_onnx_runtime import load_canonical_m33_poses, lookup_canonical_m33_pose_norm

        bank = load_canonical_m33_poses(LOCAL_MODEL_MANAGER.active_path("IPA2Tract-Lite"))
        open_vowel = lookup_canonical_m33_pose_norm(bank, "a", is_closure=False)
        sealed_baseline = normalize_m33(m33_phys).copy()
        sealed_frame = sealed_baseline[o0].copy()
        sealed_area_o0 = float(areas_50[o0, 3])
        self.assertLess(sealed_area_o0, 0.015)

        def _fake_predict(cond_in, x_base_in, pin_in, **kwargs):
            out = sealed_baseline.copy()
            out[o0] = sealed_frame
            out[o0 + 1 : o1, :20] = open_vowel[:20]
            return out

        with patch.object(chunked_synthesis, "predict_ipa2tract_m33_chunked", side_effect=_fake_predict):
            patched_out, _, _ = apply_annotation_trajectory(payload)

        patched_norm = normalize_m33(np.asarray(patched_out["_m33_50hz_phys"], dtype=np.float32))
        patched_areas = predict_tract_area_cm2(patched_norm[..., :20])
        self.assertAlmostEqual(float(patched_areas[o0, 3]), sealed_area_o0, places=5)
        self.assertLess(float(np.min(patched_areas[o0 + 1 : o1, 3])), 0.03)

    def test_nasal_to_stop_and_uvular_transitions_smooth_vo_cliff(self):
        from onnx_inference import LOCAL_MODEL_MANAGER, active_ipa2tract_cond_dim

        if active_ipa2tract_cond_dim() not in (104, 108) or not LOCAL_MODEL_MANAGER.is_enabled("IPA2Tract-Lite"):
            self.skipTest("M33 IPA2Tract-Lite not active")

        neutral = default_poses({"phones": [{"ipa": "a", "closure": False}]})["poses"][0]
        segs = [
            ("a", 20, True, False),
            ("n", 20, True, False),
            ("q", 16, False, True),
            ("ɔː", 24, True, False),
            ("ŋ", 20, True, False),
            ("dʐ", 18, True, True),
            ("χ", 16, False, True),
            ("ə", 24, True, False),
        ]
        spans = []
        cur = 0
        for ipa, dur, voiced, is_onset in segs:
            span = {
                "start_frame": cur,
                "end_frame": cur + dur,
                "ipa": ipa,
                "phase": "normal",
                "voiced": voiced,
            }
            if is_onset:
                span["syllable_onset"] = True
            spans.append(span)
            cur += dur

        payload = {
            "step_hz": 200,
            "speaker": "JD2",
            "synth_mode": "neural",
            "f0_hz": [135.0] * cur,
            "pressure_pa": [620.0] * cur,
            "tract_frames": [neutral] * cur,
            "glottis_frames": [[0.04, 0.04, 0.04, 1.2, 0.0, 0.4, 0.0, 0.0]] * cur,
            "articulation_spans": spans,
        }
        updated, _, _ = apply_annotation_trajectory(payload)
        tract_200 = np.asarray(updated["tract_frames"], dtype=np.float32)
        vo_200 = tract_200[:, 7]

        # n -> q and ŋ -> dʐ velic transitions must not show a 1-frame step cliff
        n_q_mid = (spans[1]["start_frame"] + spans[1]["end_frame"]) // 2
        q_mid = (spans[2]["start_frame"] + spans[2]["end_frame"]) // 2
        ng_mid = (spans[4]["start_frame"] + spans[4]["end_frame"]) // 2
        dz_mid = (spans[5]["start_frame"] + spans[5]["end_frame"]) // 2

        self.assertLessEqual(float(np.max(np.abs(np.diff(vo_200[n_q_mid : q_mid + 1])))), 0.10)
        self.assertLessEqual(float(np.max(np.abs(np.diff(vo_200[ng_mid : dz_mid + 1])))), 0.10)
        # Oral stop interior remains sealed against nasal coupling
        self.assertLessEqual(float(vo_200[dz_mid]), -0.09)
        self.assertTrue(np.all(np.isfinite(tract_200)))




