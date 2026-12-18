"""Regression and anatomical quality tests for decoupled visual vocal-tract retargeting."""

from __future__ import annotations

from pathlib import Path
import sys
import unittest
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from dense_channel import DenseEngineManager
from keyframe_lite import apply_annotation_trajectory
from m27_bridge import M27Bridge
from validation import TRACT19_JD2_MAX, TRACT19_JD2_MIN
from visual_tract_retarget import (
    compute_visual_dac_mask_19,
    downsample_visual_tract_200_to_50,
    load_visual_pose_bank,
    resolve_visual_anatomical_pose_19,
    retarget_visual_tract_200hz,
)


def _neutral_tract19() -> list[float]:
    return [0.51, -4.699, -0.119, -4.507, -0.013, 0.875, 0.35, -0.1, 0.098, -1.73, 3.37, -0.96, 1.38, -0.62, 0.0, 0.0, 0.0, 0.0, 0.0]


def _make_phrase_payload(
    segments: list[tuple[str, int, str]],
    *,
    synth_mode: str = "neural",
    pose_source: str = "model",
    extra: dict | None = None,
) -> dict:
    """Build a 200 Hz annotation payload from [(ipa, duration_frames_200hz, phase), ...]."""
    total = sum(dur for _, dur, _ in segments)
    spans = []
    f0 = []
    pr = []
    glottis = []
    cursor = 0
    for ipa, dur, phase in segments:
        is_sil = ipa in ("sil", "") or phase == "silence"
        is_unvoiced = ipa in ("p", "t", "k", "s", "ʂ", "ɕ", "f", "ħ", "ʔ", "tɕ", "tɕʰ", "ts", "tɬ") or phase in ("closure", "aspiration")
        spans.append({
            "start_frame": cursor,
            "end_frame": cursor + dur,
            "ipa": ipa,
            "phase": phase,
            "voiced": (not is_sil) and (not is_unvoiced),
        })
        for _ in range(dur):
            f0.append(135.0)
            pr.append(0.0 if is_sil else 680.0)
            glottis.append([0.04, 0.04, 0.04, 1.2, 0.0, 0.0 if is_unvoiced or is_sil else 0.4, 0.0, 0.0])
        cursor += dur

    payload = {
        "step_hz": 200,
        "speaker": "JD2",
        "synth_mode": synth_mode,
        "pose_source": pose_source,
        "predict_articulation": True,
        "f0_hz": f0,
        "pressure_pa": pr,
        "tract_frames": [_neutral_tract19() for _ in range(total)],
        "glottis_frames": glottis,
        "articulation_spans": spans,
    }
    if extra:
        payload.update(extra)
    return payload


def _vtl_area_profile(tract19: np.ndarray, *, manual_root: bool = False) -> np.ndarray:
    eng, lock = DenseEngineManager().get_engine("JD2")
    with lock:
        eng.set_manual_root(bool(manual_root))
        p_valid = eng.validated(np.asarray(tract19, dtype=np.float64))
        tube = eng.prepare_tube(p_valid, 1.0, 0.0, (0.0, 0.0, 0.0, 0.0), (0.0, 0.0, 0.0, 0.0))
    # First 40 sections run glottis (0) -> pharynx (0..15) -> velar (16..26) -> alveolar (31..37) -> lips (38..39).
    return np.asarray(tube["areas"][:40], dtype=np.float64)


class VisualTractRetargetTest(unittest.TestCase):
    def test_acoustic_track_is_bit_identical_with_visual_retargeting(self):
        payload = _make_phrase_payload([
            ("sil", 20, "silence"),
            ("m", 24, "normal"),
            ("i", 40, "normal"),
            ("ŋ", 40, "normal"),
            ("sil", 20, "silence"),
        ])
        with_vis, rows_with, meta_with = apply_annotation_trajectory(payload)
        self.assertTrue(meta_with.get("visual_retargeting_applied"))
        self.assertIn("_visual_tract19_50hz", with_vis)

        with patch("visual_tract_retarget.retarget_visual_tract_200hz", side_effect=RuntimeError("disabled")):
            without_vis, rows_without, meta_without = apply_annotation_trajectory(payload)
        self.assertFalse(meta_without.get("visual_retargeting_applied"))
        self.assertNotIn("_visual_tract19_50hz", without_vis)

        np.testing.assert_array_equal(rows_with, rows_without)
        np.testing.assert_array_equal(with_vis["tract_frames"], without_vis["tract_frames"])
        np.testing.assert_array_equal(with_vis["_m33_50hz_phys"], without_vis["_m33_50hz_phys"])
        np.testing.assert_array_equal(with_vis["_m33_50hz_f0"], without_vis["_m33_50hz_f0"])
        np.testing.assert_array_equal(with_vis["_m33_50hz_voiced"], without_vis["_m33_50hz_voiced"])

    def test_m27_bridge_emits_decoupled_visual_track_and_identical_pcm(self):
        payload = _make_phrase_payload([
            ("sil", 16, "silence"),
            ("m", 20, "normal"),
            ("i", 32, "normal"),
            ("ŋ", 32, "normal"),
            ("sil", 16, "silence"),
        ])
        payload["return_control_track"] = True

        bridge = M27Bridge()
        ann_vis, rows_vis, _ = apply_annotation_trajectory(dict(payload))
        res_vis = bridge.synthesize_dense_neural(ann_vis, predicted_rows=rows_vis)
        self.assertTrue(res_vis.get("ok"))
        self.assertIn("m27_control_50hz_pa", res_vis)
        self.assertIn("tract_control_50hz", res_vis)

        with patch("visual_tract_retarget.retarget_visual_tract_200hz", side_effect=RuntimeError("disabled")):
            ann_base, rows_base, _ = apply_annotation_trajectory(dict(payload))
        res_base = bridge.synthesize_dense_neural(ann_base, predicted_rows=rows_base)
        self.assertTrue(res_base.get("ok"))

        self.assertEqual(res_vis["wav_base64"], res_base["wav_base64"])
        np.testing.assert_array_equal(
            np.asarray(res_vis["m27_control_50hz_pa"], dtype=np.float64),
            np.asarray(res_base["m27_control_50hz_pa"], dtype=np.float64),
        )
        vis_tract = np.asarray(res_vis["tract_control_50hz"], dtype=np.float64)
        base_m27 = np.asarray(res_vis["m27_control_50hz_pa"], dtype=np.float64)
        # During [ŋ] (frames 17..24 @ 50 Hz), visual VO must clearly exceed acoustic M27 VO.
        ng_slice = slice(18, 24)
        self.assertGreater(float(np.mean(vis_tract[ng_slice, 7])), 0.35)
        self.assertGreater(float(np.mean(vis_tract[ng_slice, 7]) - np.mean(base_m27[ng_slice, 7])), 0.15)

    def test_screenshot_case_ming_velar_nasal_anatomy(self):
        payload = _make_phrase_payload([
            ("sil", 20, "silence"),
            ("m", 24, "normal"),
            ("i", 40, "normal"),
            ("ŋ", 44, "normal"),
            ("sil", 20, "silence"),
        ])
        out, _, _ = apply_annotation_trajectory(payload)
        vis50 = np.asarray(out["_visual_tract19_50hz"], dtype=np.float64)
        # [ŋ] spans 200Hz [84, 128) -> 50Hz [21, 32), core ~ [24, 29]
        ng_pose = vis50[26]
        self.assertGreaterEqual(ng_pose[7], 0.40, f"Expected open velum for [ŋ], got VO={ng_pose[7]:.3f}")
        self.assertLessEqual(ng_pose[10], 3.90, f"Tongue tip should not jam teeth on [ŋ], got TTX={ng_pose[10]:.3f}")
        areas = _vtl_area_profile(ng_pose, manual_root=False)
        velar_min = float(np.min(areas[17:27]))
        alveolar_min = float(np.min(areas[31:38]))
        self.assertLess(velar_min, 0.25, f"Expected velar constriction for [ŋ], got min area={velar_min:.3f}")
        self.assertGreater(alveolar_min, velar_min + 0.15, "Alveolar region should stay wider than velar closure on [ŋ]")

    def test_screenshot_case_moons_nasals_and_sibilant_anatomy(self):
        payload = _make_phrase_payload([
            ("sil", 16, "silence"),
            ("m", 16, "normal"),
            ("oː", 44, "normal"),
            ("n", 18, "normal"),
            ("s", 32, "normal"),
            ("sil", 16, "silence"),
        ])
        out, _, _ = apply_annotation_trajectory(payload)
        vis50 = np.asarray(out["_visual_tract19_50hz"], dtype=np.float64)
        # 50 Hz frames: sil [0,4), m [4,8), oː [8,19), n [19,23.5), s [23.5,31.5), sil [31.5,35.5)
        m_vo = float(np.max(vis50[4:8, 7]))
        n_vo = float(np.max(vis50[19:24, 7]))
        s_pose = vis50[27]
        self.assertGreaterEqual(m_vo, 0.30, f"[m] velum should open, got VO={m_vo:.3f}")
        self.assertGreaterEqual(n_vo, 0.30, f"[n] velum should open, got VO={n_vo:.3f}")
        self.assertGreaterEqual(s_pose[3], -2.55, f"[s] jaw should be high/narrow, got JA={s_pose[3]:.3f}")
        self.assertLessEqual(s_pose[7], 0.08, f"[s] velum should close, got VO={s_pose[7]:.3f}")
        areas_s = _vtl_area_profile(s_pose, manual_root=False)
        alv_s = float(np.min(areas_s[34:40]))
        self.assertLess(alv_s, 0.35, f"[s] should form narrow alveolar groove, got min area={alv_s:.3f}")

    def test_manner_and_place_calibration_matrix(self):
        # Verify retroflex, alveolopalatal, lateral, labiodental, pharyngeal, glottal, trill, affricate.
        payload = _make_phrase_payload([
            ("sil", 16, "silence"),
            ("ʂ", 32, "normal"),
            ("a", 32, "normal"),
            ("ɕ", 32, "normal"),
            ("i", 28, "normal"),
            ("l", 32, "normal"),
            ("a", 28, "normal"),
            ("f", 32, "normal"),
            ("a", 28, "normal"),
            ("ħ", 32, "normal"),
            ("a", 28, "normal"),
            ("r", 36, "normal"),
            ("a", 28, "normal"),
            ("tɕ", 20, "closure"),
            ("tɕ", 24, "release"),
            ("i", 28, "normal"),
            ("sil", 16, "silence"),
        ])
        out, _, _ = apply_annotation_trajectory(payload)
        vis50 = np.asarray(out["_visual_tract19_50hz"], dtype=np.float64)
        self.assertTrue(np.all(np.isfinite(vis50)))
        self.assertTrue(np.all(vis50 >= TRACT19_JD2_MIN - 1e-6))
        self.assertTrue(np.all(vis50 <= TRACT19_JD2_MAX + 1e-6))

        # Locate span midpoints @ 50 Hz
        spans = payload["articulation_spans"]
        def mid_pose(idx: int) -> np.ndarray:
            sp = spans[idx]
            mid200 = (sp["start_frame"] + sp["end_frame"]) // 2
            return vis50[min(len(vis50) - 1, mid200 // 4)]

        sh_pose = mid_pose(1)   # ʂ
        cj_pose = mid_pose(3)   # ɕ
        l_pose = mid_pose(5)    # l
        f_pose = mid_pose(7)    # f
        h_pose = mid_pose(9)    # ħ
        r_sp = spans[11]        # r
        tc_clo = mid_pose(13)   # tɕ closure
        tc_rel = mid_pose(14)   # tɕ release

        # Retroflex ʂ: curled/retracted tongue tip raised
        self.assertGreater(sh_pose[11], 0.45, f"Expected raised curled tip on [ʂ], TTY={sh_pose[11]:.3f}")
        self.assertLess(sh_pose[10], 3.65, f"Expected retracted tip on [ʂ], TTX={sh_pose[10]:.3f}")
        # Alveolopalatal ɕ: raised front-dorsum blade
        self.assertGreater(cj_pose[13], 0.90, f"Expected raised blade on [ɕ], TBY={cj_pose[13]:.3f}")
        # Lateral l: lowered lateral tongue side TS3
        self.assertLess(l_pose[18], -0.45, f"Expected lateral side drop on [l], TS3={l_pose[18]:.3f}")
        # Labiodental f: retracted lower lip & non-zero fricative aperture
        self.assertLess(f_pose[4], -0.10, f"Expected retracted lip on [f], LP={f_pose[4]:.3f}")
        f_areas = _vtl_area_profile(f_pose, manual_root=False)
        self.assertGreater(float(np.min(f_areas[34:40])), 0.03, "Labiodental [f] must not pinch to 0.000 cm^2")
        # Pharyngeal ħ: retracted tongue body & hyoid yielding real pharyngeal constriction
        self.assertLess(h_pose[8], -0.25, f"Expected pharyngeal tongue retraction on [ħ], TCX={h_pose[8]:.3f}")
        self.assertLess(h_pose[0], 0.38, f"Expected pharyngeal hyoid retraction on [ħ], HX={h_pose[0]:.3f}")
        h_areas = _vtl_area_profile(h_pose, manual_root=False)
        self.assertLess(float(np.min(h_areas[6:16])), 0.45, f"Expected pharyngeal narrowing on [ħ], minA={np.min(h_areas[6:16]):.3f}")
        # Alveolar trill r: dynamic TTY modulation across the trill span
        r_slice = vis50[r_sp["start_frame"] // 4 : r_sp["end_frame"] // 4, 11]
        self.assertGreater(float(np.ptp(r_slice)), 0.08, f"Expected visible trill motion on [r], ptp={np.ptp(r_slice):.3f}")
        # Affricate tɕ: closure and release phases stay distinct and continuous
        self.assertGreater(float(np.linalg.norm(tc_clo - tc_rel)), 0.05)

    def test_five_mode_gating_and_wysiwyg_edits(self):
        # 1. Physical mode must NOT run visual retargeting.
        phys_payload = _make_phrase_payload([("m", 24, "normal"), ("i", 24, "normal")], synth_mode="physical")
        phys_out, _, phys_meta = apply_annotation_trajectory(phys_payload)
        self.assertNotIn("_visual_tract19_50hz", phys_out)
        self.assertFalse(phys_meta.get("visual_retargeting_applied", False))

        # 2. Custom pose span yields cleanly (does not overwrite custom-steered VO with 0.50).
        custom_pose = _neutral_tract19()
        custom_pose[7] = -0.08  # Closed velum override even on [ŋ]
        custom_pose[10] = 2.10
        custom_payload = _make_phrase_payload(
            [("i", 24, "normal"), ("ŋ", 36, "normal"), ("i", 24, "normal")],
            pose_source="custom",
        )
        custom_payload["articulation_spans"][1]["pose_target_19"] = custom_pose
        cust_out, cust_rows, _ = apply_annotation_trajectory(custom_payload)
        vis_cust = np.asarray(cust_out["_visual_tract19_50hz"], dtype=np.float64)
        # Midpoint of custom [ŋ] span must track base custom-steered VO closely (not retargeted to +0.50)
        self.assertLess(abs(float(vis_cust[10, 7]) - float(cust_rows[10, 7])), 0.03)

        # 2b. Locked pose span preserves exact user-locked coordinates.
        locked_payload = _make_phrase_payload([("i", 24, "normal"), ("ŋ", 36, "normal"), ("i", 24, "normal")])
        locked_payload["articulation_spans"][1]["pose_target_19"] = custom_pose
        locked_payload["articulation_spans"][1]["locked"] = True
        lock_out, lock_rows, _ = apply_annotation_trajectory(locked_payload)
        vis_lock = np.asarray(lock_out["_visual_tract19_50hz"], dtype=np.float64)
        self.assertLess(abs(float(vis_lock[10, 7]) - float(lock_rows[10, 7])), 0.03)

        # 3. Span bell overlay pose_delta shifts visual trajectory at peak.
        base_payload = _make_phrase_payload([("a", 60, "normal")])
        base_out, _, _ = apply_annotation_trajectory(base_payload)
        bell_payload = _make_phrase_payload([("a", 60, "normal")])
        bell_payload["articulation_spans"][0]["pose_delta"] = {"VO": 0.45}
        bell_out, _, _ = apply_annotation_trajectory(bell_payload)
        vis_base = np.asarray(base_out["_visual_tract19_50hz"], dtype=np.float64)
        vis_bell = np.asarray(bell_out["_visual_tract19_50hz"], dtype=np.float64)
        delta_vo = float(vis_bell[7, 7] - vis_base[7, 7])
        self.assertGreater(delta_vo, 0.30, f"Bell pose_delta must reflect on visual track, got delta_vo={delta_vo:.3f}")

        # 3b. Span target_params bell overlay hits target at peak cleanly.
        tgt_payload = _make_phrase_payload([("a", 60, "normal")])
        tgt_payload["articulation_spans"][0]["target_params"] = {"VO": 0.90}
        tgt_out, _, _ = apply_annotation_trajectory(tgt_payload)
        vis_tgt = np.asarray(tgt_out["_visual_tract19_50hz"], dtype=np.float64)
        self.assertGreater(float(vis_tgt[7, 7]), 0.78, f"Bell target_params must reach peak, got VO={vis_tgt[7, 7]:.3f}")

        # 4. Glottal stop /ʔ/ keeps all oral tract articulators unconstrained (zero spillover).
        w_glottal = compute_visual_dac_mask_19("ʔ")
        oral_dims = [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]
        self.assertEqual(float(np.max(w_glottal[oral_dims])), 0.0)

        # 5. VoQS HY delta and larynx_height_frames preserved on visual track.
        n = 48
        lh_payload = _make_phrase_payload(
            [("a", n, "normal")],
            extra={
                "larynx_height_frames": [0.35] * n,
                "voqs_hy_delta_50hz": [0.40] * (n // 4),
            },
        )
        lh_out, _, _ = apply_annotation_trajectory(lh_payload)
        self.assertIn("_visual_larynx_height_50hz", lh_out)
        vis_lh = np.asarray(lh_out["_visual_larynx_height_50hz"], dtype=np.float64)
        self.assertAlmostEqual(float(np.mean(vis_lh)), 0.35, places=2)

    def test_kinematic_smoothness_and_zero_spillover(self):
        # Smooth sustained transition a -> i -> u -> a must stay jerk-bounded and finite.
        bank = load_visual_pose_bank()
        self.assertGreaterEqual(len(bank), 210)
        pose_f = resolve_visual_anatomical_pose_19("f", bank=bank)
        self.assertIsNotNone(pose_f)
        self.assertLess(pose_f[4], -0.20)

        payload = _make_phrase_payload([
            ("sil", 20, "silence"),
            ("a", 40, "normal"),
            ("i", 40, "normal"),
            ("u", 40, "normal"),
            ("a", 40, "normal"),
            ("sil", 20, "silence"),
        ])
        out, _, _ = apply_annotation_trajectory(payload)
        vis50 = np.asarray(out["_visual_tract19_50hz"], dtype=np.float64)
        # Check frame-to-frame step sizes (no sudden teleportation)
        max_step_tcy = float(np.max(np.abs(np.diff(vis50[:, 9]))))
        max_step_vo = float(np.max(np.abs(np.diff(vis50[:, 7]))))
        self.assertLess(max_step_tcy, 0.45, f"Excessive TCY jump: {max_step_tcy:.3f}")
        self.assertLess(max_step_vo, 0.35, f"Excessive VO jump: {max_step_vo:.3f}")

        # Zero spillover test on synthetic flat base with unconstrained glottal span.
        base200 = np.tile(np.asarray(_neutral_tract19(), dtype=np.float64), (100, 1))
        spans = [{"start_frame": 20, "end_frame": 80, "ipa": "h", "phase": "normal"}]
        vis200, applied = retarget_visual_tract_200hz(base200, spans)
        self.assertTrue(applied)
        np.testing.assert_allclose(vis200, base200, atol=1e-6)
        idx_50 = np.arange(1, 100, 4, dtype=np.int64)
        vis50_ds = downsample_visual_tract_200_to_50(vis200, idx_50)
        self.assertEqual(vis50_ds.shape, (25, 19))

    def test_overlapping_bell_targets_override_without_double_offset(self):
        base200 = np.tile(np.asarray(_neutral_tract19(), dtype=np.float64), (80, 1))
        spans = [{"start_frame": 0, "end_frame": 80, "ipa": "a", "phase": "normal"}]
        overlays = [
            (10, 70, 0.5, {"m27_target": {7: 0.25}, "m27_delta": {}, "t19_target": {}, "t19_delta": {}}, 1),
            (10, 70, 0.5, {"m27_target": {7: 0.85}, "m27_delta": {}, "t19_target": {}, "t19_delta": {}}, 2),
        ]
        vis200, applied = retarget_visual_tract_200hz(base200, spans, bell_overlays=overlays)
        self.assertTrue(applied)
        # Peak frame is index 40: sequential override should land on ~0.85, not ~1.20 (VO max is 1.5).
        self.assertAlmostEqual(float(vis200[40, 7]), 0.85, delta=0.05)

        # Overlapping delta pushing past VO max (1.5) followed by target must compute against clamped value.
        clamped_overlays = [
            (10, 70, 0.5, {"m27_target": {}, "m27_delta": {7: 2.5}, "t19_target": {}, "t19_delta": {}}, 1),
            (10, 70, 0.5, {"m27_target": {7: 0.70}, "m27_delta": {}, "t19_target": {}, "t19_delta": {}}, 2),
        ]
        vis_clamped, _ = retarget_visual_tract_200hz(base200, spans, bell_overlays=clamped_overlays)
        self.assertAlmostEqual(float(vis_clamped[40, 7]), 0.70, delta=0.05)

        # Sequential non-overlapping spans in apply_annotation_trajectory keep acoustic & visual targets aligned.
        payload = _make_phrase_payload([("a", 40, "normal"), ("a", 40, "normal")])
        payload["articulation_spans"][0]["target_params"] = {"VO": 0.25}
        payload["articulation_spans"][1]["target_params"] = {"VO": 0.85}
        out, rows_50, _ = apply_annotation_trajectory(payload)
        ac200 = np.asarray(out["tract_frames"], dtype=np.float64)
        vis50 = np.asarray(out["_visual_tract19_50hz"], dtype=np.float64)
        self.assertAlmostEqual(float(ac200[20, 7]), 0.25, delta=0.05)
        self.assertAlmostEqual(float(ac200[60, 7]), 0.85, delta=0.05)
        self.assertAlmostEqual(float(rows_50[15, 7]), 0.85, delta=0.08)
        self.assertAlmostEqual(float(vis50[15, 7]), 0.85, delta=0.08)

    def test_plain_reference_frames_keep_locked_trajectory_with_bell_overlay(self):
        n = 66
        payload = _make_phrase_payload(
            [("a", 20, "normal"), ("ɸ", 26, "normal"), ("a", 20, "normal")],
            extra={
                "reference_spans": [{
                    "ipa": "ɸ",
                    "start_smp": 20 * 240,
                    "end_smp": 46 * 240,
                    "position": "intervocalic",
                    "left_vowel": "a",
                    "right_vowel": "a",
                }],
            },
        )
        payload["articulation_spans"][1]["pose_delta"] = {"VO": 0.40}
        out, _, info = apply_annotation_trajectory(payload)
        self.assertTrue(info.get("recorded_articulation"), "Expected reference take to resolve for ɸ")
        vis50 = np.asarray(out["_visual_tract19_50hz"], dtype=np.float64)
        ac200 = np.asarray(out["tract_frames"], dtype=np.float64)
        # Sample centers of the 50 Hz track strictly inside the locked reference core (frames 28..38 @ 200 Hz).
        idx_50 = np.minimum(np.arange(len(vis50)) * 4 + 2, n - 1)
        core_mask = (idx_50 >= 28) & (idx_50 <= 38)
        self.assertTrue(np.any(core_mask))
        max_vo_diff = float(np.max(np.abs(vis50[core_mask, 7] - ac200[idx_50[core_mask], 7])))
        self.assertLess(max_vo_diff, 0.05, f"Locked reference frame VO was altered by bell overlay: {max_vo_diff:.3f}")

        # Verify VoQS hyoid delta is preserved on locked reference frames even when an F0-only bell overlay exists.
        hy_payload = _make_phrase_payload(
            [("a", 20, "normal"), ("ɸ", 26, "normal"), ("a", 20, "normal")],
            extra={
                "reference_spans": [{
                    "ipa": "ɸ",
                    "start_smp": 20 * 240,
                    "end_smp": 46 * 240,
                    "position": "intervocalic",
                    "left_vowel": "a",
                    "right_vowel": "a",
                }],
                "voqs_hy_delta_50hz": [0.40] * ((n + 3) // 4),
            },
        )
        hy_payload["articulation_spans"][1]["pose_delta"] = {"F0": 15.0}
        hy_out, _, _ = apply_annotation_trajectory(hy_payload)
        hy_vis50 = np.asarray(hy_out["_visual_tract19_50hz"], dtype=np.float64)
        hy_ac200 = np.asarray(hy_out["tract_frames"], dtype=np.float64)
        self.assertGreater(float(np.mean(hy_vis50[core_mask, 1] - hy_ac200[idx_50[core_mask], 1])), 0.25)


if __name__ == "__main__":
    unittest.main()
