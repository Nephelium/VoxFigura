"""Unit tests for M33 IPA diacritic synthesis rules (Phase 1 closure recompose, Phase 2 secondary flat-top
envelope & affricate groove protection, Phase 3 single-pass state-conditioned vowel delta + P3+HX+TBY +
empirical patches 1-4, and §6.9 exact invariance)."""
from __future__ import annotations

from pathlib import Path
import sys
import unittest
from unittest.mock import patch

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
ENGINE = REPO_ROOT / "engine"
BUNDLE_PKG = ENGINE / "model_bundle" / "packages" / "kf_ipa_synth"
for _p in (str(ENGINE), str(BUNDLE_PKG)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import keyframe_lite as kl  # noqa: E402
from kf_ipa_synth.phonetics import apply_diacritics_to_phys27  # noqa: E402
from m33_onnx_runtime import (  # noqa: E402
    M33_INDEX,
    M33_NEUTRAL,
    _M33_RECOMPOSE_CLOSURE_FROM_BASE,
    apply_diacritics_to_phys33,
    denormalize_m33,
    load_canonical_m33_poses,
    lookup_canonical_m33_pose_norm,
    normalize_m33,
)
from onnx_inference import predict_tract_area_cm2  # noqa: E402


_NEUTRAL_19 = [float(x) for x in (0.5 * (kl.TRACT19_JD2_MIN + kl.TRACT19_JD2_MAX))]
_MODAL_GLOT = [0.037, 0.037, 0.013, 1.22, 0.90, 0.0, 0.0, 0.0]


def _build_m33_payload(
    items: list[tuple[str, str, int, bool]],
    *,
    f0_hz: float = 150.0,
    pose_source: str = "model",
    timbre_anchor: dict | None = None,
    voqs_spans: list[tuple[int, int, list[float]]] | None = None,
    locked_span_indices: set[int] | None = None,
) -> tuple[dict, list[dict]]:
    """Build a 200 Hz `apply_annotation_trajectory` payload from `(ipa, phase, dur_ms, voiced)` tuples."""
    spans: list[dict] = []
    cur = 0
    pressures: list[float] = []
    f0s: list[float] = []
    locked_set = locked_span_indices or set()
    for idx, (ipa, phase, dur_ms, voiced) in enumerate(items):
        nf = max(1, int(round(dur_ms * 200 / 1000.0)))
        sp: dict = {
            "start_frame": cur,
            "end_frame": cur + nf,
            "start_sample": cur * 240,
            "end_sample": (cur + nf) * 240,
            "ipa": ipa,
            "phase": phase,
            "voiced": voiced,
        }
        if idx in locked_set:
            sp["locked"] = True
        spans.append(sp)
        pr = 0.0 if (phase == "silence" or ipa == "sil") else 800.0
        pressures.extend([pr] * nf)
        f0s.extend([float(f0_hz)] * nf)
        cur += nf

    payload: dict = {
        "speaker": "JD2",
        "step_hz": 200,
        "sample_count": cur * 240,
        "f0_hz": f0s,
        "pressure_pa": pressures,
        "tract_frames": [_NEUTRAL_19] * cur,
        "glottis_frames": [_MODAL_GLOT] * cur,
        "articulation_spans": spans,
        "synth_mode": "neural",
        "pose_source": pose_source,
    }
    if timbre_anchor is not None:
        payload["timbre_anchor"] = timbre_anchor
    if voqs_spans:
        n_50 = (cur + 3) // 4
        s14 = [None] * n_50
        for s0_50, s1_50, vec14 in voqs_spans:
            for t in range(max(0, s0_50), min(n_50, s1_50)):
                s14[t] = list(vec14)
        payload["voqs_m33_source14_50hz"] = s14
    return payload, spans


def _span_slice_50(sp: dict) -> tuple[int, int]:
    s0 = int(sp["start_frame"] // 4)
    s1 = max(s0 + 1, int((sp["end_frame"] + 3) // 4))
    return s0, s1


def _non_monotone_dip(series: np.ndarray) -> float:
    """Measure maximum interior dip below min(left_max, right_max) across a 1D curve."""
    arr = np.asarray(series, dtype=np.float64)
    if arr.size < 3:
        return 0.0
    best = 0.0
    for i in range(1, arr.size - 1):
        left_hi = float(np.max(arr[:i]))
        right_hi = float(np.max(arr[i + 1 :]))
        dip = min(left_hi, right_hi) - float(arr[i])
        if dip > best:
            best = dip
    return best


class IpaDiacriticRulesM33Test(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.bank = load_canonical_m33_poses(
            ENGINE / "model_bundle" / "models" / "IPA2Tract-Lite" / "ipa2tract_lite.onnx"
        )

    def test_phase1_kw_qw_closure_recompose_and_controls(self) -> None:
        self.assertEqual(_M33_RECOMPOSE_CLOSURE_FROM_BASE, frozenset({"kʷ", "qʷ"}))
        for sym, base in (("kʷ", "k"), ("qʷ", "q")):
            cl_norm = lookup_canonical_m33_pose_norm(self.bank, sym, is_closure=True)
            cl_phys = denormalize_m33(cl_norm)
            base_phys = denormalize_m33(lookup_canonical_m33_pose_norm(self.bank, base, is_closure=True))
            area = predict_tract_area_cm2(cl_norm[:20])
            # Tight dorsal seal (< 0.03 cm²), open rounded lips (> 0.25 cm²), voiceless RA <= -0.15
            self.assertLess(float(area[3]), 0.03, f"{sym} dorsal closure failed")
            self.assertGreater(float(area[1]), 0.25, f"{sym} labial area pinched")
            self.assertGreater(float(cl_phys[M33_INDEX["LP"]]), float(base_phys[M33_INDEX["LP"]]) + 0.35, sym)
            self.assertLessEqual(float(cl_phys[M33_INDEX["RA"]]), -0.15 + 1e-5, sym)
            np.testing.assert_allclose(cl_phys[20:25], base_phys[20:25], atol=1e-4)

        # Plain base stops remain bit-exact against raw closure bank
        for plain in ("k", "q", "ɡ"):
            got = lookup_canonical_m33_pose_norm(self.bank, plain, is_closure=True)
            np.testing.assert_allclose(got, self.bank["closure_poses_norm"][plain], atol=1e-6)

        # Devoiced `ɡ̥` remains safely sealed via `k`
        g_devoiced_cl = lookup_canonical_m33_pose_norm(self.bank, "ɡ̥", is_closure=True)
        g_area = predict_tract_area_cm2(g_devoiced_cl[:20])
        self.assertLess(float(g_area[3]), 0.03)
        self.assertLessEqual(float(denormalize_m33(g_devoiced_cl)[M33_INDEX["RA"]]), -0.15 + 1e-5)

    def test_phase2_secondary_flat_top_envelope_and_affricate_groove_protection(self) -> None:
        # 1. `tʷa` (rel 20+asp 60 & rel 40+asp 60) and `kʷa` (rel 40+asp 60): LP single arch with zero seam dip
        for stop_sym, rel_ms in (("tʷ", 20), ("tʷ", 40), ("kʷ", 40), ("qʷ", 40)):
            payload, spans = _build_m33_payload([
                ("sil", "silence", 60, False),
                (stop_sym, "closure", 60, False),
                (stop_sym, "release", rel_ms, False),
                (stop_sym, "aspiration", 60, False),
                ("a", "normal", 160, True),
                ("sil", "silence", 60, False),
            ])
            res, _, _ = kl.apply_annotation_trajectory(payload)
            m33 = np.asarray(res["_m33_50hz_phys"], dtype=np.float32)
            r0, _ = _span_slice_50(spans[2])
            _, a1 = _span_slice_50(spans[3])
            lp_curve = m33[r0:a1, M33_INDEX["LP"]]
            self.assertLessEqual(_non_monotone_dip(lp_curve), 0.02, f"{stop_sym} rel={rel_ms}ms LP dip: {lp_curve}")
            self.assertGreaterEqual(float(np.max(lp_curve)), 0.55, f"{stop_sym} rel={rel_ms}ms LP peak too low")

        # 2. Patch 1: OOV labialized affricates `tʃʷʰa` & `tsʷʰa` keep zero LP dip AND protect narrow sibilant groove
        #    (clean single-bit BIT_RELEASE keeps plain tʃʰ ~0.113 cm² and labialized tʃʷʰ ~0.131 cm² <= 0.15 cm²).
        for aff_sym, max_z2 in (("tʃʷʰ", 0.15), ("tsʷʰ", 0.19)):
            payload, spans = _build_m33_payload([
                ("sil", "silence", 60, False),
                (aff_sym, "closure", 60, False),
                (aff_sym, "release", 40, False),
                (aff_sym, "aspiration", 60, False),
                ("a", "normal", 160, True),
                ("sil", "silence", 60, False),
            ])
            res, _, _ = kl.apply_annotation_trajectory(payload)
            m33 = np.asarray(res["_m33_50hz_phys"], dtype=np.float32)
            r0, r1 = _span_slice_50(spans[2])
            _, a1 = _span_slice_50(spans[3])
            lp_curve = m33[r0:a1, M33_INDEX["LP"]]
            self.assertLessEqual(_non_monotone_dip(lp_curve), 0.02, f"{aff_sym} LP dip: {lp_curve}")
            self.assertGreaterEqual(float(np.max(lp_curve)), 0.55, aff_sym)
            rel_areas = predict_tract_area_cm2(normalize_m33(m33[r0:r1])[:, :20])
            self.assertLessEqual(
                float(np.min(rel_areas[:, 2])),
                max_z2,
                f"{aff_sym} primary coronal sibilant groove widened: {rel_areas[:, 2]}",
            )

        # 3. Single unmerged 2-frame (40 ms) OOV secondary span restores peak on secondary dims (`kʷ` rel, `lˤ`)
        p_kw, sp_kw = _build_m33_payload([
            ("sil", "silence", 60, False),
            ("kʷ", "closure", 60, False),
            ("kʷ", "release", 40, False),
            ("a", "normal", 160, True),
            ("sil", "silence", 60, False),
        ])
        p_k, sp_k = _build_m33_payload([
            ("sil", "silence", 60, False),
            ("k", "closure", 60, False),
            ("k", "release", 40, False),
            ("a", "normal", 160, True),
            ("sil", "silence", 60, False),
        ])
        m_kw = np.asarray(kl.apply_annotation_trajectory(p_kw)[0]["_m33_50hz_phys"], dtype=np.float32)
        m_k = np.asarray(kl.apply_annotation_trajectory(p_k)[0]["_m33_50hz_phys"], dtype=np.float32)
        kr0, kr1 = _span_slice_50(sp_kw[2])
        self.assertGreater(
            float(np.mean(m_kw[kr0:kr1, M33_INDEX["LP"]])),
            float(np.mean(m_k[kr0:kr1, M33_INDEX["LP"]])) + 0.35,
        )

        # 4. Nasal & lateral release (`tⁿ`, `tˡ`) stay excluded from merge and keep tight coronal closure + release cues
        for rel_sym, rel_phase, dim_name, check_gt in (
            ("tⁿ", "nasal_release", "VO", True),
            ("tˡ", "lateral_release", "TS3", False),
        ):
            payload, spans = _build_m33_payload([
                ("sil", "silence", 60, False),
                (rel_sym, "closure", 60, False),
                (rel_sym, rel_phase, 40, False),
                ("a", "normal", 160, True),
                ("sil", "silence", 60, False),
            ])
            res, _, _ = kl.apply_annotation_trajectory(payload)
            m33 = np.asarray(res["_m33_50hz_phys"], dtype=np.float32)
            c0, c1 = _span_slice_50(spans[1])
            r0, r1 = _span_slice_50(spans[2])
            cl_areas = predict_tract_area_cm2(normalize_m33(m33[c0:c1])[:, :20])
            self.assertLess(float(np.min(cl_areas[:, 2])), 0.05, rel_sym)
            vals = m33[r0:r1, M33_INDEX[dim_name]]
            if check_gt:
                self.assertGreater(float(np.max(vals)), 0.50, rel_sym)
            else:
                self.assertLess(float(np.min(vals)), -0.35, rel_sym)

    def test_phase3_rules_centralization_and_back_rtr_attenuation(self) -> None:
        # Centralization aligned to M33 [ə] (TCX=0.099, TBX=2.320, TCY=-1.938, JA=-4.929)
        u_phys = denormalize_m33(lookup_canonical_m33_pose_norm(self.bank, "u"))
        u_27 = np.zeros(27, dtype=np.float32)
        u_27[:17] = u_phys[:17]
        u_cen = apply_diacritics_to_phys27(u_27, "u\u0308")
        self.assertAlmostEqual(float(u_cen[8]), float(u_27[8]) + 0.40 * (0.099 - float(u_27[8])), places=4)
        self.assertAlmostEqual(float(u_cen[12]), float(u_27[12]) + 0.30 * (2.320 - float(u_27[12])), places=4)
        u_mcen = apply_diacritics_to_phys27(u_27, "u\u033d")
        self.assertAlmostEqual(float(u_mcen[9]), float(u_27[9]) + 0.40 * (-1.938 - float(u_27[9])), places=4)
        self.assertAlmostEqual(float(u_mcen[3]), float(u_27[3]) + 0.35 * (-4.929 - float(u_27[3])), places=4)

        # Back/low vowel RTR attenuation vs front vowel RTR in apply_diacritics_to_phys33
        e_phys = denormalize_m33(lookup_canonical_m33_pose_norm(self.bank, "e"))
        a_back_phys = denormalize_m33(lookup_canonical_m33_pose_norm(self.bank, "ɑ"))
        e_rtr = apply_diacritics_to_phys33(e_phys, "e\u0319")
        ab_rtr = apply_diacritics_to_phys33(a_back_phys, "ɑ\u0319")
        d_trx_front = abs(float(e_rtr[17] - e_phys[17]))
        d_trx_back = abs(float(ab_rtr[17] - a_back_phys[17]))
        self.assertAlmostEqual(d_trx_front, 0.45, places=3)
        self.assertLess(d_trx_back, 0.20)
        self.assertAlmostEqual(abs(float(ab_rtr[19] - a_back_phys[19])), 0.12 * (0.25 if float(a_back_phys[9]) < -2.25 else (0.35 if float(a_back_phys[9]) < -2.15 else 0.36)), places=4)

    def test_phase3_vowel_quality_directions_and_p3_hx_tby(self) -> None:
        def _mid_m33(sym: str) -> np.ndarray:
            payload, spans = _build_m33_payload([
                ("sil", "silence", 60, False),
                (sym, "normal", 200, True),
                ("sil", "silence", 60, False),
            ])
            res, _, _ = kl.apply_annotation_trajectory(payload)
            m33 = np.asarray(res["_m33_50hz_phys"], dtype=np.float32)
            s0, s1 = _span_slice_50(spans[1])
            return np.mean(m33[s0 + 2 : s1 - 2], axis=0)

        # Retraction [e̠], [a̠]: TCX strictly decreases, TRY/TBY decrease together
        for v in ("e", "a"):
            b = _mid_m33(v)
            r = _mid_m33(v + "\u0320")
            self.assertLess(float(r[M33_INDEX["TCX"]]), float(b[M33_INDEX["TCX"]]) - 0.15, v)
            self.assertLess(float(r[M33_INDEX["TRY"]]), float(b[M33_INDEX["TRY"]]) - 0.10, v)
            self.assertLess(float(r[M33_INDEX["TBY"]]), float(b[M33_INDEX["TBY"]]) - 0.05, v)

        # Raising [o̝]: TCY increases + TRX/HX coupled positively
        o_b = _mid_m33("o")
        o_up = _mid_m33("o\u031d")
        self.assertGreater(float(o_up[M33_INDEX["TCY"]]), float(o_b[M33_INDEX["TCY"]]) + 0.12)
        self.assertGreater(float(o_up[M33_INDEX["TRX"]]), float(o_b[M33_INDEX["TRX"]]) + 0.12)
        self.assertGreater(float(o_up[M33_INDEX["HX"]]), float(o_b[M33_INDEX["HX"]]) + 0.04)

        # Lowering [e̞], [o̞] (recompose vowels routed through Phase 3): TCY decreases cleanly
        for v in ("e", "o"):
            b = _mid_m33(v)
            lo = _mid_m33(v + "\u031e")
            self.assertLess(float(lo[M33_INDEX["TCY"]]), float(b[M33_INDEX["TCY"]]) - 0.15, v)

        # ATR / RTR on [e], [o]: TRX advances/retracts and LH lowers/raises monotonically
        for v in ("e", "o"):
            b = _mid_m33(v)
            atr = _mid_m33(v + "\u0318")
            rtr = _mid_m33(v + "\u0319")
            self.assertGreater(float(atr[M33_INDEX["TRX"]]), float(b[M33_INDEX["TRX"]]) + 0.20, v)
            self.assertLess(float(rtr[M33_INDEX["TRX"]]), float(b[M33_INDEX["TRX"]]) - 0.10, v)
            self.assertLess(float(atr[M33_INDEX["LH"]]), float(b[M33_INDEX["LH"]]) - 0.05, v)
            self.assertGreater(float(rtr[M33_INDEX["LH"]]), float(b[M33_INDEX["LH"]]) + 0.03, v)

    def test_phase3_patch4_high_front_retraction_clearance_no_false_trigger(self) -> None:
        def _vowel_mid_and_min_area(sym: str) -> tuple[np.ndarray, float]:
            payload, spans = _build_m33_payload([
                ("sil", "silence", 60, False),
                (sym, "normal", 200, True),
                ("sil", "silence", 60, False),
            ])
            res, _, _ = kl.apply_annotation_trajectory(payload)
            m33 = np.asarray(res["_m33_50hz_phys"], dtype=np.float32)
            s0, s1 = _span_slice_50(spans[1])
            seg = m33[s0:s1]
            areas = predict_tract_area_cm2(normalize_m33(seg)[:, :20])
            return np.mean(seg[2:-2], axis=0), float(np.min(areas[:, :5]))

        # [i̠]: extreme high-front triggers palatal-dome clearance (dTCY ~ -0.25), keeps TRX, deducts HX, opens airway
        i_b, _ = _vowel_mid_and_min_area("i")
        i_r, i_r_min_a = _vowel_mid_and_min_area("i\u0320")
        self.assertLess(float(i_r[M33_INDEX["TCX"]]), float(i_b[M33_INDEX["TCX"]]) - 0.35)
        self.assertLess(float(i_r[M33_INDEX["TCY"]]), float(i_b[M33_INDEX["TCY"]]) - 0.18)
        self.assertLess(float(i_r[M33_INDEX["TRX"]]), float(i_b[M33_INDEX["TRX"]]) - 0.18)
        self.assertLess(abs(float(i_r[M33_INDEX["HX"]] - i_b[M33_INDEX["HX"]])), 0.03)
        self.assertGreaterEqual(i_r_min_a, 0.25)

        # [y̠], [ɪ̠], [e̠]: w == 0.0 zero false trigger (TCY untouched while TCX retracts cleanly)
        for v in ("y", "ɪ", "e"):
            vb, _ = _vowel_mid_and_min_area(v)
            vr, _ = _vowel_mid_and_min_area(v + "\u0320")
            self.assertLess(float(vr[M33_INDEX["TCX"]]), float(vb[M33_INDEX["TCX"]]) - 0.20, v)
            self.assertLess(abs(float(vr[M33_INDEX["TCY"]] - vb[M33_INDEX["TCY"]])), 0.03, f"{v}̠ false dome dip")

    def test_phase3_patch2_more_rounded_edge_ld_floor_and_area_guard(self) -> None:
        for v in ("ɤ", "e"):
            p_base, sp_base = _build_m33_payload([
                ("sil", "silence", 60, False),
                (v, "normal", 200, True),
                ("sil", "silence", 60, False),
            ])
            p_rnd, sp_rnd = _build_m33_payload([
                ("sil", "silence", 60, False),
                (v + "\u0339", "normal", 200, True),
                ("sil", "silence", 60, False),
            ])
            m_base = np.asarray(kl.apply_annotation_trajectory(p_base)[0]["_m33_50hz_phys"], dtype=np.float32)
            m_rnd = np.asarray(kl.apply_annotation_trajectory(p_rnd)[0]["_m33_50hz_phys"], dtype=np.float32)
            s0, s1 = _span_slice_50(sp_rnd[1])
            seg_base = m_base[s0:s1]
            seg_rnd = m_rnd[s0:s1]

            # Per-frame LD floor >= min(base_frame_LD, 0.23) (no negative/pinched silence edge)
            expected_floor = np.minimum(seg_base[:, M33_INDEX["LD"]], np.float32(0.23))
            self.assertTrue(
                bool(np.all(seg_rnd[:, M33_INDEX["LD"]] >= expected_floor - np.float32(1e-4))),
                f"{v}̹ LD fell below floor: {seg_rnd[:, M33_INDEX['LD']]} vs {expected_floor}",
            )
            # 3-point Tract2Area guard guarantees >= 0.20 cm² across oral & pharynx zones (incl. edges)
            areas_base = predict_tract_area_cm2(normalize_m33(seg_base)[:, :20])
            areas_rnd = predict_tract_area_cm2(normalize_m33(seg_rnd)[:, :20])
            edge_and_mid = [0, len(seg_rnd) // 2, len(seg_rnd) - 1]
            for idx in edge_and_mid:
                floor_a = min(0.20, float(np.min(areas_base[idx, :5])))
                self.assertGreaterEqual(
                    float(np.min(areas_rnd[idx, :5])),
                    floor_a - 0.01,
                    f"{v}̹ frame {idx} pinched: {areas_rnd[idx, :5]}",
                )
            self.assertGreater(
                float(np.mean(seg_rnd[2:-2, M33_INDEX["LP"]])),
                float(np.mean(seg_base[2:-2, M33_INDEX["LP"]])) + 0.30,
                v,
            )

    def test_phase3_patch3_singing_timbre_anchor_lh_monotonic(self) -> None:
        anchor = {
            "f0_quantiles_hz": [160.0, 220.0, 300.0],
            "pressure_quantiles_pa": [750.0, 820.0, 900.0],
            "frames_per_step": 15,
            "silence_frames": 10,
        }
        lhs = {}
        for sym in ("e\u0318", "e", "e\u0319"):
            payload, spans = _build_m33_payload(
                [("sil", "silence", 60, False), (sym, "normal", 200, True), ("sil", "silence", 60, False)],
                f0_hz=220.0,
                timbre_anchor=anchor,
            )
            res, _, _ = kl.apply_annotation_trajectory(payload)
            m33 = np.asarray(res["_m33_50hz_phys"], dtype=np.float32)
            s0, s1 = _span_slice_50(spans[1])
            lhs[sym] = float(np.mean(m33[s0 + 2 : s1 - 2, M33_INDEX["LH"]]))

        self.assertLessEqual(abs(lhs["e"]), 0.1401)
        self.assertLess(lhs["e\u0318"], lhs["e"] - 0.08, f"ATR LH inverted under timbre_anchor: {lhs}")
        self.assertGreater(lhs["e\u0319"], lhs["e"] + 0.08, f"RTR LH inverted under timbre_anchor: {lhs}")

    def test_phase3_multi_diacritics_whitelist_voqs_high_f0_and_s69_invariance(self) -> None:
        # 1. Multi-diacritic combinations: [ẽ̠], [a̠̰], [õ̠], [e̠ː]
        def _mid(sym: str, **kwargs) -> np.ndarray:
            p, sp = _build_m33_payload(
                [("sil", "silence", 60, False), (sym, "normal", 200, True), ("sil", "silence", 60, False)],
                **kwargs,
            )
            m33 = np.asarray(kl.apply_annotation_trajectory(p)[0]["_m33_50hz_phys"], dtype=np.float32)
            s0, s1 = _span_slice_50(sp[1])
            return np.mean(m33[s0 + 2 : s1 - 2], axis=0)

        e_b, a_b, o_b = _mid("e"), _mid("a"), _mid("o")
        e_ret_nas = _mid("e\u0320\u0303")
        o_ret_nas = _mid("o\u0320\u0303")
        a_ret_crk = _mid("a\u0320\u0330")
        e_ret_lng = _mid("e\u0320ː")
        self.assertLess(float(e_ret_nas[M33_INDEX["TCX"]]), float(e_b[M33_INDEX["TCX"]]) - 0.15)
        self.assertGreater(float(e_ret_nas[M33_INDEX["VO"]]), 0.25)
        self.assertLess(float(o_ret_nas[M33_INDEX["TCX"]]), float(o_b[M33_INDEX["TCX"]]) - 0.06)
        self.assertGreater(float(o_ret_nas[M33_INDEX["VO"]]), 0.25)
        self.assertLess(float(a_ret_crk[M33_INDEX["TCX"]]), float(a_b[M33_INDEX["TCX"]]) - 0.15)
        self.assertGreaterEqual(float(a_ret_crk[M33_INDEX["DP"]]), 0.25)
        self.assertLess(float(e_ret_lng[M33_INDEX["TCX"]]), float(e_b[M33_INDEX["TCX"]]) - 0.15)

        # 1b. Extra-short breve variants (e̠˘ / ĕ̠) and spacing-modifier multi-diacritics (e˗̃ vs ẽ̠) exact parity
        def _full_m33(sym: str) -> np.ndarray:
            p, _ = _build_m33_payload(
                [("sil", "silence", 60, False), (sym, "normal", 200, True), ("sil", "silence", 60, False)],
            )
            return np.asarray(kl.apply_annotation_trajectory(p)[0]["_m33_50hz_phys"], dtype=np.float32)

        m_e_ret = _full_m33("e\u0320")
        m_e_ret_br1 = _full_m33("e\u0320˘")
        m_e_ret_br2 = _full_m33("e\u0320\u0306")
        self.assertEqual(float(np.max(np.abs(m_e_ret_br1 - m_e_ret))), 0.0)
        self.assertEqual(float(np.max(np.abs(m_e_ret_br2 - m_e_ret))), 0.0)
        m_e_ret_nas_comb = _full_m33("e\u0320\u0303")
        m_e_ret_nas_spac = _full_m33("e˗\u0303")
        self.assertEqual(float(np.max(np.abs(m_e_ret_nas_spac - m_e_ret_nas_comb))), 0.0)

        # 2. Strict whitelist exclusions: exact in-vocab [ä]/[e̝], fricativized [i̠ᶽ], rhotic [a̠˞], [ɯ̠ᵝ], custom, locked
        for excl_sym, kw in (
            ("ä", {}),
            ("e\u031d", {}),
            ("i\u0320ᶽ", {}),
            ("a\u0320˞", {}),
            ("ɯ\u0320ᵝ", {}),
            ("e\u0320", {"pose_source": "custom"}),
            ("e\u0320", {"locked_span_indices": {1}}),
        ):
            p, _ = _build_m33_payload(
                [("sil", "silence", 60, False), (excl_sym, "normal", 180, True), ("sil", "silence", 60, False)],
                **kw,
            )
            m_on = np.asarray(kl.apply_annotation_trajectory(p)[0]["_m33_50hz_phys"], dtype=np.float32)
            with patch.object(kl, "_ENABLE_M33_VOWEL_DIACRITIC_DELTA", False):
                m_off = np.asarray(kl.apply_annotation_trajectory(p)[0]["_m33_50hz_phys"], dtype=np.float32)
            self.assertEqual(float(np.max(np.abs(m_on - m_off))), 0.0, f"Whitelist leak on {excl_sym} {kw}")

        # 3. VoQS lock preservation ({F} source14 + LH): LH & RA stay locked while TCX still retracts
        falsetto_s14 = [820.0, 0.060, 0.055, 0.045, 1.32, 0.55, 0.0, 0.0, -0.05, 0.88, 0.35, 0.05, 0.0, 0.38]
        p_voqs, sp_voqs = _build_m33_payload(
            [("sil", "silence", 60, False), ("e\u0320\u0318", "normal", 200, True), ("sil", "silence", 60, False)],
            voqs_spans=[(3, 13, falsetto_s14)],
        )
        m_voqs = np.asarray(kl.apply_annotation_trajectory(p_voqs)[0]["_m33_50hz_phys"], dtype=np.float32)
        vs0, vs1 = _span_slice_50(sp_voqs[1])
        self.assertLess(float(np.max(np.abs(m_voqs[vs0:vs1, M33_INDEX["LH"]] - 0.38))), 1e-4)
        self.assertLess(float(np.max(np.abs(m_voqs[vs0:vs1, M33_INDEX["RA"]] - 0.55))), 1e-4)
        self.assertLess(float(np.mean(m_voqs[vs0 + 2 : vs1 - 2, M33_INDEX["TCX"]])), float(e_b[M33_INDEX["TCX"]]) - 0.15)

        # 4. High F0 (380 Hz, 700 Hz): 13D source matches base vowel to 1e-5 (v1.0.1 wide-F0 guard untouched)
        for hi_f0 in (380.0, 700.0):
            p_b, _ = _build_m33_payload(
                [("sil", "silence", 60, False), ("e", "normal", 180, True), ("sil", "silence", 60, False)],
                f0_hz=hi_f0,
            )
            p_q, _ = _build_m33_payload(
                [("sil", "silence", 60, False), ("e\u0320", "normal", 180, True), ("sil", "silence", 60, False)],
                f0_hz=hi_f0,
            )
            mb = np.asarray(kl.apply_annotation_trajectory(p_b)[0]["_m33_50hz_phys"], dtype=np.float32)
            mq = np.asarray(kl.apply_annotation_trajectory(p_q)[0]["_m33_50hz_phys"], dtype=np.float32)
            self.assertLess(float(np.max(np.abs(mq[:, 20:33] - mb[:, 20:33]))), 1e-5, f"F0={hi_f0} source drifted")

        # 5. AGENTS.md §6.9 benchmark sentence ['nɔməl 'vɔɪs. {F fɔl'sɛtoʊ F}. {W 'wɪspəɹi W}]: exact zero diff
        s69_items = [
            ("sil", "silence", 60, False),
            ("n", "normal", 70, True), ("ɔ", "normal", 100, True), ("m", "normal", 70, True),
            ("ə", "normal", 60, True), ("l", "normal", 70, True),
            ("v", "normal", 70, True), ("ɔɪ", "normal", 140, True), ("s", "normal", 110, False),
            ("sil", "silence", 120, False),
            ("f", "normal", 80, False), ("ɔ", "normal", 90, True), ("l", "normal", 60, True),
            ("s", "normal", 90, False), ("ɛ", "normal", 100, True),
            ("t", "closure", 50, False), ("t", "release", 20, False), ("t", "aspiration", 40, False),
            ("oʊ", "normal", 130, True),
            ("sil", "silence", 120, False),
            ("w", "normal", 70, True), ("ɪ", "normal", 80, True), ("s", "normal", 80, False),
            ("p", "closure", 50, False), ("p", "release", 20, False),
            ("ə", "normal", 60, True), ("ɹ", "normal", 60, True), ("i", "normal", 110, True),
            ("sil", "silence", 60, False),
        ]
        whisper_s14 = [860.0, 0.145, 0.135, 0.120, 1.05, -0.15, 0.0, 0.0, -0.08, 0.0, 0.78, -0.12, 0.0, 0.05]
        p_s69, sp_s69 = _build_m33_payload(s69_items, f0_hz=160.0)
        f_start = _span_slice_50(sp_s69[10])[0]
        f_end = _span_slice_50(sp_s69[18])[1]
        w_start = _span_slice_50(sp_s69[20])[0]
        w_end = _span_slice_50(sp_s69[27])[1]
        p_s69, _ = _build_m33_payload(
            s69_items,
            f0_hz=160.0,
            voqs_spans=[(f_start, f_end, falsetto_s14), (w_start, w_end, whisper_s14)],
        )
        m_s69_on = np.asarray(kl.apply_annotation_trajectory(p_s69)[0]["_m33_50hz_phys"], dtype=np.float32)
        with patch.object(kl, "_ENABLE_M33_VOWEL_DIACRITIC_DELTA", False):
            m_s69_off = np.asarray(kl.apply_annotation_trajectory(p_s69)[0]["_m33_50hz_phys"], dtype=np.float32)
        self.assertEqual(float(np.max(np.abs(m_s69_on - m_s69_off))), 0.0)

    def test_optb_vowel_atr_rtr_manifold_source_clamps_and_isolation(self) -> None:
        # 1. OptB vowel tract + restrained modal source (PR/XB/XT/CA/LAG only; dims 25..32 strictly untouched)
        for v in ("e", "o", "u"):
            p0, sp0 = _build_m33_payload([("sil", "silence", 60, False), (v, "normal", 260, True), ("sil", "silence", 60, False)], f0_hz=125.0)
            pa, _ = _build_m33_payload([("sil", "silence", 60, False), (v + "\u0318", "normal", 260, True), ("sil", "silence", 60, False)], f0_hz=125.0)
            pr, _ = _build_m33_payload([("sil", "silence", 60, False), (v + "\u0319", "normal", 260, True), ("sil", "silence", 60, False)], f0_hz=125.0)
            m0 = np.asarray(kl.apply_annotation_trajectory(p0)[0]["_m33_50hz_phys"], dtype=np.float32)
            ma = np.asarray(kl.apply_annotation_trajectory(pa)[0]["_m33_50hz_phys"], dtype=np.float32)
            mr = np.asarray(kl.apply_annotation_trajectory(pr)[0]["_m33_50hz_phys"], dtype=np.float32)
            s0, s1 = _span_slice_50(sp0[1])
            mid = (s0 + s1) // 2

            # Manifold HY/TRX/LH direction + back-rounded u/o RTR no longer collapsed
            self.assertLess(float(ma[mid, M33_INDEX["HY"]]), float(m0[mid, M33_INDEX["HY"]]) - 0.20, v)
            self.assertGreater(float(mr[mid, M33_INDEX["HY"]]), float(m0[mid, M33_INDEX["HY"]]) + 0.15, v)
            self.assertGreater(float(ma[mid, M33_INDEX["TRX"]]), float(m0[mid, M33_INDEX["TRX"]]) + 0.30, v)
            self.assertLess(float(mr[mid, M33_INDEX["TRX"]]), float(m0[mid, M33_INDEX["TRX"]]) - 0.25, v)
            self.assertLess(float(ma[mid, M33_INDEX["LH"]]), float(m0[mid, M33_INDEX["LH"]]) - 0.18, v)
            self.assertGreater(float(mr[mid, M33_INDEX["LH"]]), float(m0[mid, M33_INDEX["LH"]]) + 0.10, v)

            # Restrained modal source coupling on interior steady frame; dims 25..32 strictly bit-identical
            self.assertLess(float(ma[mid, M33_INDEX["PR"]]), float(m0[mid, M33_INDEX["PR"]]) - 15.0, v)
            self.assertGreater(float(mr[mid, M33_INDEX["PR"]]), float(m0[mid, M33_INDEX["PR"]]) + 30.0, v)
            self.assertLessEqual(float(ma[mid, M33_INDEX["LAG"]]), float(m0[mid, M33_INDEX["LAG"]]) - 0.02, v)
            self.assertEqual(float(np.max(np.abs(ma[s0:s1, 25:33] - m0[s0:s1, 25:33]))), 0.0, v)
            self.assertEqual(float(np.max(np.abs(mr[s0:s1, 25:33] - m0[s0:s1, 25:33]))), 0.0, v)

            # All frames maintain >= min(0.20, base_minA)
            a0 = predict_tract_area_cm2(normalize_m33(m0[s0:s1])[:, :20])
            for tag, mm in (("ATR", ma), ("RTR", mr)):
                am = predict_tract_area_cm2(normalize_m33(mm[s0:s1])[:, :20])
                fl = np.minimum(0.20, np.min(a0[:, :5], axis=-1))
                self.assertTrue(bool(np.all(np.min(am[:, :5], axis=-1) >= fl - 0.01)), f"{v} {tag} area pinched")

        # 2. Female [u̘] state-safe modal clamps protect LAG >= min(base, 1.12) & XB/XT <= max(base, 0.054)
        pu0, spu = _build_m33_payload([("sil", "silence", 60, False), ("u", "normal", 260, True), ("sil", "silence", 60, False)], f0_hz=220.0)
        pua, _ = _build_m33_payload([("sil", "silence", 60, False), ("u\u0318", "normal", 260, True), ("sil", "silence", 60, False)], f0_hz=220.0)
        mu0 = np.asarray(kl.apply_annotation_trajectory(pu0)[0]["_m33_50hz_phys"], dtype=np.float32)
        mua = np.asarray(kl.apply_annotation_trajectory(pua)[0]["_m33_50hz_phys"], dtype=np.float32)
        us0, us1 = _span_slice_50(spu[1])
        self.assertTrue(bool(np.all(mua[us0:us1, 24] >= np.minimum(mu0[us0:us1, 24], 1.12) - 1e-4)))
        self.assertTrue(bool(np.all(mua[us0:us1, 21] <= np.maximum(mu0[us0:us1, 21], 0.054) + 1e-4)))
        self.assertTrue(bool(np.all(mua[us0:us1, 22] <= np.maximum(mu0[us0:us1, 22], 0.054) + 1e-4)))

        # 3. Explicit phonation ([e̘̤], [e̙̰]) & VoQS ({W}, {C}, {F}) strictly skip OptB source coupling
        for base_p, tr_p in (("e\u0324", "e\u0318\u0324"), ("e\u0330", "e\u0319\u0330")):
            p1, sp1 = _build_m33_payload([("sil", "silence", 60, False), (base_p, "normal", 240, True), ("sil", "silence", 60, False)], f0_hz=125.0)
            p2, _ = _build_m33_payload([("sil", "silence", 60, False), (tr_p, "normal", 240, True), ("sil", "silence", 60, False)], f0_hz=125.0)
            m1 = np.asarray(kl.apply_annotation_trajectory(p1)[0]["_m33_50hz_phys"], dtype=np.float32)
            m2 = np.asarray(kl.apply_annotation_trajectory(p2)[0]["_m33_50hz_phys"], dtype=np.float32)
            es0, es1 = _span_slice_50(sp1[1])
            self.assertEqual(float(np.max(np.abs(m2[es0:es1, 20:33] - m1[es0:es1, 20:33]))), 0.0, tr_p)
            self.assertGreater(abs(float(m2[(es0 + es1) // 2, M33_INDEX["TRX"]] - m1[(es0 + es1) // 2, M33_INDEX["TRX"]])), 0.25, tr_p)

        whisper_s14 = [860.0, 0.145, 0.135, 0.120, 1.05, -0.15, 0.0, 0.0, -0.08, 0.0, 0.78, -0.12, 0.0, 0.05]
        creaky_s14 = [780.0, 0.030, 0.028, 0.004, 1.58, 0.84, 10.0, 0.38, 0.24, 0.01, 0.00, -0.25, 10.5, -0.20]
        for sym, s14_vec in (("e\u0318", whisper_s14), ("e\u0319", creaky_s14)):
            pv, spv = _build_m33_payload(
                [("sil", "silence", 60, False), (sym, "normal", 240, True), ("sil", "silence", 60, False)],
                f0_hz=125.0,
                voqs_spans=[(3, 15, s14_vec)],
            )
            mv = np.asarray(kl.apply_annotation_trajectory(pv)[0]["_m33_50hz_phys"], dtype=np.float32)
            vs0, vs1 = _span_slice_50(spv[1])
            self.assertLess(float(np.max(np.abs(mv[vs0:vs1, M33_INDEX["LH"]] - s14_vec[13]))), 1e-4, sym)
            self.assertLess(float(np.max(np.abs(mv[vs0:vs1, M33_INDEX["RA"]] - s14_vec[5]))), 1e-4, sym)

        # 4. High F0 source taper: 380 Hz cosine tail (~0.067x) & 700 Hz strictly 0.0 on all 13 source dims
        for hf, expect_zero in ((380.0, False), (700.0, True)):
            pb, spb = _build_m33_payload([("sil", "silence", 60, False), ("e", "normal", 240, True), ("sil", "silence", 60, False)], f0_hz=hf)
            pa, _ = _build_m33_payload([("sil", "silence", 60, False), ("e\u0318", "normal", 240, True), ("sil", "silence", 60, False)], f0_hz=hf)
            pr, _ = _build_m33_payload([("sil", "silence", 60, False), ("e\u0319", "normal", 240, True), ("sil", "silence", 60, False)], f0_hz=hf)
            mb = np.asarray(kl.apply_annotation_trajectory(pb)[0]["_m33_50hz_phys"], dtype=np.float32)
            ma = np.asarray(kl.apply_annotation_trajectory(pa)[0]["_m33_50hz_phys"], dtype=np.float32)
            mr = np.asarray(kl.apply_annotation_trajectory(pr)[0]["_m33_50hz_phys"], dtype=np.float32)
            hs0, hs1 = _span_slice_50(spb[1])
            mid = (hs0 + hs1) // 2
            if expect_zero:
                self.assertEqual(float(np.max(np.abs(ma[hs0:hs1, 20:33] - mb[hs0:hs1, 20:33]))), 0.0)
                self.assertEqual(float(np.max(np.abs(mr[hs0:hs1, 20:33] - mb[hs0:hs1, 20:33]))), 0.0)
            else:
                self.assertLess(abs(float(ma[mid, 20] - mb[mid, 20])), 4.0)
                self.assertGreater(abs(float(ma[mid, 20] - mb[mid, 20])), 1.0)
                self.assertEqual(float(np.max(np.abs(ma[hs0:hs1, 25:33] - mb[hs0:hs1, 25:33]))), 0.0)

        # 5. Singing timbre_anchor monotonic LH: OptB gives ~ -0.100 < +0.140 < +0.340
        anc = {"f0_quantiles_hz": [180.0, 220.0, 260.0], "pressure_quantiles_pa": [850.0, 880.0, 900.0], "frames_per_step": 15, "silence_frames": 15}
        lhs = {}
        for sym in ("e\u0318", "e", "e\u0319"):
            ps, sps = _build_m33_payload([("sil", "silence", 60, False), (sym, "normal", 260, True), ("sil", "silence", 60, False)], f0_hz=220.0, timbre_anchor=anc)
            ms = np.asarray(kl.apply_annotation_trajectory(ps)[0]["_m33_50hz_phys"], dtype=np.float32)
            ss0, ss1 = _span_slice_50(sps[1])
            lhs[sym] = float(np.median(ms[ss0 + 2 : ss1 - 2, M33_INDEX["LH"]]))
        self.assertLess(lhs["e\u0318"], lhs["e"] - 0.18)
        self.assertGreater(lhs["e\u0319"], lhs["e"] + 0.15)

    def test_optb_consonants_unt_middle_chinese_cv_tail_and_1175hz_redline(self) -> None:
        # 1. Oral stops/affricates (incl. unt `p̙ən`, `t̙s̙ʰen`, `d̙z̙a`, ATR `k̘e`) keep tight closure <= 0.015 cm²
        #    and impart directional CV carryover tail ONLY on the first <= 3 vowel frames (steady interior 0.0 diff).
        cases = [
            ("p", "p\u0319", "ə", "n", "stop_vl", False),
            ("tsʰ", "t\u0319s\u0319ʰ", "e", "n", "affric_vl_asp", False),
            ("dz", "d\u0319z\u0319", "a", None, "affric_vd", False),
            ("k", "k\u0318", "e", None, "stop_vl", True),
            ("s", "s\u0319", "e", "n", "fric_vl", False),
            ("l", "l\u0319", "e", "n", "sonorant", False),
            ("m", "m\u0319", "u", "ŋ", "sonorant", False),
            ("ʔ", "ʔ\u0319", "o", None, "glottal", False),
        ]
        for pc, mc, vw, coda, kind, is_atr in cases:
            def _mk(c_sym: str):
                items: list[tuple[str, str, int, bool]] = [("sil", "silence", 60, False)]
                if kind == "stop_vl":
                    items += [(c_sym, "closure", 60, False), (c_sym, "release", 40, False)]
                    v_idx = 3
                elif kind == "affric_vl_asp":
                    items += [(c_sym, "closure", 60, False), (c_sym, "release", 40, False), (c_sym, "aspiration", 40, False)]
                    v_idx = 4
                elif kind == "affric_vd":
                    items += [(c_sym, "closure", 60, True), (c_sym, "release", 40, True)]
                    v_idx = 3
                elif kind == "glottal":
                    items += [(c_sym, "closure", 60, False), (c_sym, "release", 20, False)]
                    v_idx = 3
                elif kind == "fric_vl":
                    items += [(c_sym, "normal", 100, False)]
                    v_idx = 2
                else:
                    items += [(c_sym, "normal", 100, True)]
                    v_idx = 2
                items.append((vw, "normal", 240, True))
                if coda is not None:
                    items.append((coda, "normal", 80, True))
                items.append(("sil", "silence", 60, False))
                return items, v_idx

            items_b, v_idx = _mk(pc)
            items_m, _ = _mk(mc)
            pb, spb = _build_m33_payload(items_b, f0_hz=125.0)
            pm, spm = _build_m33_payload(items_m, f0_hz=125.0)
            mb = np.asarray(kl.apply_annotation_trajectory(pb)[0]["_m33_50hz_phys"], dtype=np.float32)
            mm = np.asarray(kl.apply_annotation_trajectory(pm)[0]["_m33_50hz_phys"], dtype=np.float32)

            if kind in ("stop_vl", "affric_vl_asp", "affric_vd"):
                c0, c1 = _span_slice_50(spm[1])
                cl_areas = predict_tract_area_cm2(normalize_m33(mm[c0:c1])[:, :20])
                self.assertLessEqual(float(np.min(cl_areas[:, :4])), 0.015, f"{mc} closure loosened")

            if kind == "glottal":
                # unt `ʔ̙o` contracts pharynx cleanly (z4_ratio < 0.95) instead of expanding
                r0, r1 = _span_slice_50(spm[2])
                ab = predict_tract_area_cm2(normalize_m33(mb[r0:r1])[:, :20])
                am = predict_tract_area_cm2(normalize_m33(mm[r0:r1])[:, :20])
                self.assertLess(float(np.median(am[:, 4])) / max(float(np.median(ab[:, 4])), 1e-3), 0.95)

            vs0, vs1 = _span_slice_50(spm[v_idx])
            # CV carryover tail shifts first vowel frame in expected TRX direction; steady interior (>= +3) stays 0.0
            d_trx_tail = float(mm[vs0, M33_INDEX["TRX"]] - mb[vs0, M33_INDEX["TRX"]])
            if is_atr:
                self.assertGreater(d_trx_tail, 0.15, f"{mc}{vw} ATR CV tail missing")
            else:
                self.assertLess(d_trx_tail, -0.15, f"{mc}{vw} RTR CV tail missing")
            self.assertEqual(float(np.max(np.abs(mm[vs0 + 3 : vs1] - mb[vs0 + 3 : vs1]))), 0.0, f"{mc}{vw} steady vowel leaked")

            # Sonorants get restrained modal source coupling on consonant frames; obstruents keep source untouched
            if kind == "sonorant":
                cs0, cs1 = _span_slice_50(spm[1])
                self.assertGreater(float(np.mean(mm[cs0:cs1, M33_INDEX["PR"]] - mb[cs0:cs1, M33_INDEX["PR"]])), 20.0, mc)
                self.assertEqual(float(np.max(np.abs(mm[cs0:cs1, 25:33] - mb[cs0:cs1, 25:33]))), 0.0, mc)
            elif kind in ("stop_vl", "affric_vl_asp", "fric_vl", "glottal"):
                c_end = _span_slice_50(spm[v_idx - 1])[1]
                c_start = _span_slice_50(spm[1])[0]
                self.assertEqual(float(np.max(np.abs(mm[c_start:c_end, 20:33] - mb[c_start:c_end, 20:33]))), 0.0, mc)

        # 2. C̙V̙ anti-double-stacking: `p̙a̙` vs `pa̙` must be bit-identical on the entire `[a̙]` vowel!
        p_pa_r, sp_v = _build_m33_payload([
            ("sil", "silence", 60, False),
            ("p", "closure", 60, False), ("p", "release", 40, False),
            ("a\u0319", "normal", 240, True), ("sil", "silence", 60, False),
        ], f0_hz=125.0)
        p_pr_ar, _ = _build_m33_payload([
            ("sil", "silence", 60, False),
            ("p\u0319", "closure", 60, False), ("p\u0319", "release", 40, False),
            ("a\u0319", "normal", 240, True), ("sil", "silence", 60, False),
        ], f0_hz=125.0)
        m_pa_r = np.asarray(kl.apply_annotation_trajectory(p_pa_r)[0]["_m33_50hz_phys"], dtype=np.float32)
        m_pr_ar = np.asarray(kl.apply_annotation_trajectory(p_pr_ar)[0]["_m33_50hz_phys"], dtype=np.float32)
        avs0, avs1 = _span_slice_50(sp_v[3])
        self.assertEqual(float(np.max(np.abs(m_pr_ar[avs0:avs1] - m_pa_r[avs0:avs1]))), 0.0)
        self.assertLess(float(m_pr_ar[4, M33_INDEX["TRX"]]), float(m_pa_r[4, M33_INDEX["TRX"]]) - 0.20)

        # 3. Non-whitelist ATR/RTR stacked symbols fall back cleanly without crashing
        for fallback_sym in ("kʷ\u0319", "t\u0319ˤ", "m\u0319\u0325", "a˞\u0319"):
            pf, _ = _build_m33_payload([
                ("sil", "silence", 60, False), (fallback_sym, "normal", 160, True), ("sil", "silence", 60, False),
            ], f0_hz=140.0)
            mf = np.asarray(kl.apply_annotation_trajectory(pf)[0]["_m33_50hz_phys"], dtype=np.float32)
            self.assertTrue(bool(np.all(np.isfinite(mf))), fallback_sym)

        # 4. Sub-20ms unaspirated stop release (`cl=40ms + rel=10ms`) must NOT double-stack d_cl + d_rel on closure tail
        for pc_s, mc_s, is_cor_or_dor in (("t", "t\u0319", True), ("k", "k\u0319", True), ("p", "p\u0319", False)):
            p_sub_b, sp_sub = _build_m33_payload([
                ("sil", "silence", 60, False),
                (pc_s, "closure", 40, False), (pc_s, "release", 10, False),
                ("a", "normal", 200, True), ("sil", "silence", 60, False),
            ], f0_hz=125.0)
            p_sub_m, _ = _build_m33_payload([
                ("sil", "silence", 60, False),
                (mc_s, "closure", 40, False), (mc_s, "release", 10, False),
                ("a", "normal", 200, True), ("sil", "silence", 60, False),
            ], f0_hz=125.0)
            mb_s = np.asarray(kl.apply_annotation_trajectory(p_sub_b)[0]["_m33_50hz_phys"], dtype=np.float32)
            mm_s = np.asarray(kl.apply_annotation_trajectory(p_sub_m)[0]["_m33_50hz_phys"], dtype=np.float32)
            c0, c1 = _span_slice_50(sp_sub[1])
            d_hy_cl = mm_s[c0:c1, M33_INDEX["HY"]] - mb_s[c0:c1, M33_INDEX["HY"]]
            d_lh_cl = mm_s[c0:c1, M33_INDEX["LH"]] - mb_s[c0:c1, M33_INDEX["LH"]]
            # Every closure frame (including trailing f4 where sub-20ms rel falls) has 1x d_cl (<= 0.36 HY, <= 0.19 LH)
            self.assertLessEqual(float(np.max(np.abs(d_hy_cl))), 0.36, f"{mc_s} cl+sub20ms rel doubled HY: {d_hy_cl}")
            self.assertLessEqual(float(np.max(np.abs(d_lh_cl))), 0.19, f"{mc_s} cl+sub20ms rel doubled LH: {d_lh_cl}")
            if is_cor_or_dor:
                # Coronal/dorsal closure stays strictly orthogonal (ZERO TCX leakage) and <= 0.015 cm²
                d_tcx_cl = mm_s[c0:c1, M33_INDEX["TCX"]] - mb_s[c0:c1, M33_INDEX["TCX"]]
                self.assertLess(float(np.max(np.abs(d_tcx_cl))), 1e-4, f"{mc_s} leaked TCX into closure: {d_tcx_cl}")
                cl_a_sub = float(np.min(predict_tract_area_cm2(normalize_m33(mm_s[c0:c1])[:, :20])[:, :4]))
                self.assertLessEqual(cl_a_sub, 0.015, f"{mc_s} sub-20ms closure loosened: {cl_a_sub:.4f}")

        # 5. 1175 Hz redline: `[t̙s̙ʰe]` & `[d̙z̙ə]` keep closure < 0.02 cm² and zero source coupling (>= 390 Hz)
        for c_sym, vw, vd, has_asp in (("t\u0319s\u0319ʰ", "e", False, True), ("d\u0319z\u0319", "ə", True, False)):
            items_hi: list[tuple[str, str, int, bool]] = [
                ("sil", "silence", 60, False),
                (c_sym, "closure", 60, vd),
                (c_sym, "release", 40, vd),
            ]
            if has_asp:
                items_hi.append((c_sym, "aspiration", 40, False))
            items_hi += [(vw, "normal", 260, True), ("sil", "silence", 60, False)]
            p_hi, sp_hi = _build_m33_payload(items_hi, f0_hz=1174.66)
            m_hi = np.asarray(kl.apply_annotation_trajectory(p_hi)[0]["_m33_50hz_phys"], dtype=np.float32)
            c0, c1 = _span_slice_50(sp_hi[1])
            cl_a = float(np.min(predict_tract_area_cm2(normalize_m33(m_hi[c0:c1])[:, :20])[:, :4]))
            self.assertLess(cl_a, 0.02, f"1175 Hz {c_sym} closure area={cl_a:.4f}")


if __name__ == "__main__":
    unittest.main()
