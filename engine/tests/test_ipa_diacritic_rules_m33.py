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
        for aff_sym, max_z2 in (("tʃʷʰ", 0.11), ("tsʷʰ", 0.19)):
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


if __name__ == "__main__":
    unittest.main()
