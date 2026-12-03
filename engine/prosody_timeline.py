"""Shared NumPy preparation and decoding for desktop and browser Text2Prosody-Lite."""
from __future__ import annotations

from collections import defaultdict
import re
import time
from typing import Any, Dict, List, Tuple

import numpy as np


def _sigmoid(x: np.ndarray) -> np.ndarray:
    x64 = np.clip(np.asarray(x, dtype=np.float64), -60.0, 60.0)
    return (1.0 / (1.0 + np.exp(-x64))).astype(np.float32)


_VOWEL_CHARS = set("aeiouyɑæɐɒɔəɚɛɜɝɤɨɪɵøœʉʊʌɿʅʮʯɯ")
_LANG_ZH, _LANG_EN, _LANG_IPA, _LANG_JA, _LANG_KO, _LANG_AR, _LANG_FA = 1, 2, 3, 4, 5, 6, 7
_LANG_STR_MAP = {"zh": _LANG_ZH, "en": _LANG_EN, "ipa": _LANG_IPA, "ja": _LANG_JA, "ko": _LANG_KO, "ar": _LANG_AR, "fa": _LANG_FA}
_TONE_NONE, _TONE_ZH_1, _TONE_ZH_2, _TONE_ZH_3, _TONE_ZH_4, _TONE_ZH_5 = 0, 1, 2, 3, 4, 5
_STRESS_EN_1, _STRESS_EN_2, _STRESS_EN_0 = 7, 8, 9
_PUNCT_NONE, _PUNCT_COMMA, _PUNCT_PERIOD, _PUNCT_QUESTION, _PUNCT_EXCLAIM = 0, 1, 2, 3, 4
_ROLE_NORMAL = 0
_DUR_REF_MS, _PAUSE_REF_MS = 80.0, 120.0
_PUNCT_MAP = {
    ",": _PUNCT_COMMA, "，": _PUNCT_COMMA, "、": _PUNCT_COMMA, ";": _PUNCT_COMMA, "；": _PUNCT_COMMA, ":": _PUNCT_COMMA, "：": _PUNCT_COMMA,
    ".": _PUNCT_PERIOD, "。": _PUNCT_PERIOD,
    "?": _PUNCT_QUESTION, "？": _PUNCT_QUESTION,
    "!": _PUNCT_EXCLAIM, "！": _PUNCT_EXCLAIM,
}
_ZH_TONE_TO_ID = {
    "55": _TONE_ZH_1, "35": _TONE_ZH_2, "214": _TONE_ZH_3, "21": _TONE_ZH_3, "51": _TONE_ZH_4, "0": _TONE_ZH_5,
    "1": _TONE_ZH_1, "2": _TONE_ZH_2, "3": _TONE_ZH_3, "4": _TONE_ZH_4, "5": _TONE_ZH_5,
}
_ZH_DIPHTHONG_MERGE = {
    ("a", "ɪ"): "aɪ", ("ɑ", "ɪ"): "aɪ", ("a", "ʊ"): "aʊ", ("ɑ", "ʊ"): "aʊ",
    ("e", "ɪ"): "eɪ", ("ɛ", "ɪ"): "eɪ", ("o", "ʊ"): "oʊ", ("ə", "ʊ"): "oʊ", ("ɤ", "ʊ"): "oʊ",
}


def _semitone_rel_to_hz(st: np.ndarray, base_hz: float) -> np.ndarray:
    safe_base = max(1e-3, float(base_hz))
    st_c = np.clip(np.asarray(st, dtype=np.float64), -14.0, 16.0)
    return np.maximum(safe_base * (2.0 ** (st_c / 12.0)), 1e-3).astype(np.float32)


def _extract_punct_by_syllable(text: str, n_syls: int) -> Tuple[List[int], int]:
    punct_by_syl = [_PUNCT_NONE] * max(1, n_syls)
    s = (text or "").strip()
    utt_punct = _PUNCT_PERIOD
    for ch in reversed(s):
        if ch in _PUNCT_MAP:
            utt_punct = _PUNCT_MAP[ch]
            break
        if ch.strip():
            break
    tokens = re.findall(r"\[[^\]]+\]|[\u4e00-\u9fff]|[A-Za-z]+(?:'[A-Za-z]+)?|[,，、;；:：.。?？!！]", s)
    cur_idx = -1
    content_cnt = sum(1 for t in tokens if t not in _PUNCT_MAP)
    for tok in tokens:
        if tok in _PUNCT_MAP:
            if cur_idx >= 0 and content_cnt > 0:
                mapped = min(n_syls - 1, max(0, int(round((cur_idx + 1) * n_syls / content_cnt)) - 1))
                punct_by_syl[mapped] = _PUNCT_MAP[tok]
        else:
            cur_idx += 1
    if n_syls > 0 and punct_by_syl[-1] == _PUNCT_NONE:
        punct_by_syl[-1] = utt_punct
    return punct_by_syl, utt_punct


def prosody_inference_steps(
    text: str,
    *,
    phon_feat_dim: int,
    model_file: str,
    lang: str = "zh",
    base_f0: float = 165.0,
    speed_scale: float = 1.0,
    pitch_scale: float = 1.35,
    tone_sandhi: bool = True,
):
    """Yield one ONNX request, then produce the desktop timing and F0 contract."""
    from kf_ipa_synth.phonetics import ipa_to_phon_features, ipa_to_phon_features_32, is_ipa_voiced
    from kf_ipa_synth.text2ipa import convert_text_to_timeline

    t0 = time.perf_counter()
    tl_rule = convert_text_to_timeline(text, lang=lang, bpm=108.0, base_f0=float(base_f0), tone_sandhi=tone_sandhi)
    kfs_rule: List[Dict[str, Any]] = [dict(k) for k in tl_rule.get("keyframes", [])]
    syls: List[Dict[str, Any]] = tl_rule.get("syllables", [])
    syl_by_id = {str(s["id"]): (idx, s) for idx, s in enumerate(syls)}
    n_syls = max(1, len(syls))
    punct_by_syl, utt_punct = _extract_punct_by_syllable(text, n_syls)

    logical_phones: List[Dict[str, Any]] = []
    i = 0
    while i < len(kfs_rule):
        kf = kfs_rule[i]
        ipa = str(kf.get("ipa", ""))
        role = str(kf.get("role", "normal"))
        if ipa in ("sil", "") or role == "silence":
            i += 1
            continue
        member_idxs = [i]
        sid_str = str(kf.get("syl_id", ""))
        syl_idx, s_obj = syl_by_id.get(sid_str, (0, {}))
        s_lang = str(s_obj.get("lang", lang)).lower()
        lid = next((v for k, v in _LANG_STR_MAP.items() if s_lang.startswith(k)), _LANG_IPA)
        if role == "closure" and (i + 1) < len(kfs_rule):
            nxt = kfs_rule[i + 1]
            if str(nxt.get("role", "")) in ("release", "aspiration") and str(nxt.get("syl_id", "")) == sid_str:
                member_idxs.append(i + 1)
                i += 1
        elif lid == _LANG_ZH and (i + 1) < len(kfs_rule):
            nxt = kfs_rule[i + 1]
            n_ipa = str(nxt.get("ipa", ""))
            if str(nxt.get("syl_id", "")) == sid_str and (ipa, n_ipa) in _ZH_DIPHTHONG_MERGE:
                ipa = _ZH_DIPHTHONG_MERGE[(ipa, n_ipa)]
                member_idxs.append(i + 1)
                i += 1

        if lid == _LANG_ZH:
            tid = _ZH_TONE_TO_ID.get(str(s_obj.get("tone", "55")), _TONE_ZH_1)
        elif lid == _LANG_EN:
            t_str = str(s_obj.get("tone", ""))
            if "主" in t_str or "1" in t_str or float(kf.get("f0_hz", base_f0)) > base_f0 * 1.05:
                tid = _STRESS_EN_1
            elif "次" in t_str or "2" in t_str:
                tid = _STRESS_EN_2
            else:
                tid = _STRESS_EN_0
        else:
            tid = _TONE_NONE

        logical_phones.append({
            "ipa": ipa, "member_idxs": member_idxs, "syl_idx": syl_idx,
            "lang_id": lid, "tone_id": tid,
            "is_vowel": any(ch in _VOWEL_CHARS for ch in ipa),
            "syl_text": str(s_obj.get("text", ipa)),
        })
        i += 1

    if not logical_phones:
        return {"ok": False, "error": "文本未能解析出有效音素"}

    n_phones = len(logical_phones)
    syl_to_lps: Dict[int, List[int]] = defaultdict(list)
    for li, lp in enumerate(logical_phones):
        syl_to_lps[lp["syl_idx"]].append(li)
    syl_ids_sorted = sorted(syl_to_lps.keys())
    n_s = max(1, len(syl_ids_sorted))
    syl_rank = {sid: k for k, sid in enumerate(syl_ids_sorted)}

    phrase_groups: List[List[int]] = [[]]
    for sid in syl_ids_sorted:
        phrase_groups[-1].append(sid)
        if sid < len(punct_by_syl) and punct_by_syl[sid] != _PUNCT_NONE:
            phrase_groups.append([])
    if not phrase_groups[-1]:
        phrase_groups.pop()
    syl_phrase_pos: Dict[int, float] = {}
    for grp in phrase_groups:
        denom = max(1, len(grp) - 1)
        for k, sid in enumerate(grp):
            syl_phrase_pos[sid] = float(k) / float(denom) if len(grp) > 1 else 1.0

    phon_feat = np.zeros((1, n_phones, phon_feat_dim), dtype=np.float32)
    pos_struct = np.zeros((1, n_phones, 10), dtype=np.float32)
    lang_arr = np.zeros((1, n_phones), dtype=np.int64)
    tone_arr = np.zeros((1, n_phones), dtype=np.int64)
    punct_arr = np.zeros((1, n_phones), dtype=np.int64)
    role_arr = np.full((1, n_phones), _ROLE_NORMAL, dtype=np.int64)
    log_utt_syls = float(np.clip(np.log(max(1, n_s)) / np.log(32.0), 0.0, 1.0))

    for li, lp in enumerate(logical_phones):
        sid = lp["syl_idx"]
        s_lps = syl_to_lps[sid]
        p_pos = float(s_lps.index(li)) / float(max(1, len(s_lps) - 1)) if len(s_lps) > 1 else 0.5
        r_s = syl_rank[sid]
        u_pos = float(r_s) / float(max(1, n_s - 1)) if n_s > 1 else 0.5
        sw_pos = float(r_s % 2) if n_s > 1 else 0.5
        log_w = float(np.clip(np.log(2.0) / np.log(8.0), 0.0, 1.0)) if n_s > 1 else 0.0
        p_code = punct_by_syl[sid] if sid < len(punct_by_syl) else _PUNCT_NONE
        is_syl_end = li == s_lps[-1]
        brk_minor = 1.0 if (is_syl_end and p_code >= _PUNCT_COMMA) else 0.0
        brk_major = 1.0 if (is_syl_end and p_code in (_PUNCT_PERIOD, _PUNCT_QUESTION, _PUNCT_EXCLAIM)) else 0.0
        phon_feat[0, li] = ipa_to_phon_features_32(lp["ipa"]) if phon_feat_dim == 32 else ipa_to_phon_features(lp["ipa"])
        pos_struct[0, li] = np.array(
            [0.0, 1.0 if lp["is_vowel"] else 0.0, p_pos, sw_pos, syl_phrase_pos.get(sid, u_pos), u_pos, log_utt_syls, log_w, brk_minor, brk_major],
            dtype=np.float32,
        )
        lang_arr[0, li] = lp["lang_id"]
        tone_arr[0, li] = lp["tone_id"]
        is_last_two = (n_s - 1 - r_s) <= 1
        if is_syl_end and p_code != _PUNCT_NONE:
            punct_arr[0, li] = p_code
        elif is_last_two and utt_punct in (_PUNCT_QUESTION, _PUNCT_EXCLAIM):
            punct_arr[0, li] = utt_punct
        elif li == n_phones - 1:
            punct_arr[0, li] = utt_punct

    t_net = time.perf_counter()
    log_dur_o, f0_st3_o, voiced_lgt_o, pause_lgt_o, log_pause_o = yield (
        ["log_dur", "f0_st3", "voiced_logit", "pause_logit", "log_pause_dur"],
        {
            "phon_feat": phon_feat, "pos_struct": pos_struct,
            "lang_id": lang_arr, "tone_stress_id": tone_arr,
            "punct_id": punct_arr, "role_id": role_arr,
        },
    )
    prosody_ms = (time.perf_counter() - t_net) * 1000.0

    pred_dur_ms = np.clip(_DUR_REF_MS * np.exp(log_dur_o[0]) / max(0.4, float(speed_scale)), 25.0, 750.0)
    pred_st3 = f0_st3_o[0] * float(pitch_scale)
    pred_voi = _sigmoid(voiced_lgt_o[0])
    pred_p_prob = _sigmoid(pause_lgt_o[0])
    pred_p_ms = np.clip(_PAUSE_REF_MS * np.exp(log_pause_o[0]) / max(0.4, float(speed_scale)), 55.0, 480.0)

    kfs_neural: List[Dict[str, Any]] = [
        {"ipa": "sil", "duration_ms": 60, "f0_hz": round(float(base_f0), 1), "phonation": "auto", "role": "silence", "syl_id": ""}
    ]
    f0_knots_neural: List[Dict[str, float]] = []
    cursor_s = 0.060
    phone_cards: List[Dict[str, Any]] = []

    for li, lp in enumerate(logical_phones):
        total_d = float(pred_dur_ms[li])
        hz3 = _semitone_rel_to_hz(pred_st3[li], base_f0)
        is_v = bool(pred_voi[li] >= 0.40 or lp["is_vowel"])
        mid_hz = float(hz3[1])
        m_idxs = lp["member_idxs"]
        if len(m_idxs) == 2:
            k0, k1 = dict(kfs_rule[m_idxs[0]]), dict(kfs_rule[m_idxs[1]])
            r_sum = max(1.0, float(k0.get("duration_ms", 50)) + float(k1.get("duration_ms", 50)))
            ratio0 = float(np.clip(float(k0.get("duration_ms", 50)) / r_sum, 0.35, 0.68))
            d0 = max(25.0, round(total_d * ratio0, 1))
            d1 = max(20.0, round(total_d - d0, 1))
            k0["duration_ms"], k1["duration_ms"] = int(round(d0)), int(round(d1))
            if lp["is_vowel"]:
                k0["f0_hz"], k1["f0_hz"] = round(float(hz3[0]), 1), round(float(hz3[2]), 1)
            else:
                k0["f0_hz"] = k1["f0_hz"] = round(mid_hz, 1)
            kfs_neural.extend([k0, k1])
            actual_d = (k0["duration_ms"] + k1["duration_ms"]) / 1000.0
        else:
            k0 = dict(kfs_rule[m_idxs[0]])
            k0["duration_ms"] = int(round(total_d))
            k0["f0_hz"] = round(mid_hz, 1)
            kfs_neural.append(k0)
            actual_d = k0["duration_ms"] / 1000.0

        sid_cur = lp["syl_idx"]
        s_lps_cur = syl_to_lps[sid_cur]
        is_onset_cons = (not lp["is_vowel"]) and (li == s_lps_cur[0]) and any(logical_phones[x]["is_vowel"] for x in s_lps_cur)
        if is_v and not is_onset_cons and (lp["is_vowel"] or is_ipa_voiced(lp["ipa"])):
            for frac, hz_v in ((0.12, float(hz3[0])), (0.50, float(hz3[1])), (0.88, float(hz3[2]))):
                f0_knots_neural.append({"t": round(cursor_s + frac * actual_d, 4), "hz": round(hz_v, 1)})

        phone_cards.append({
            "ipa": lp["ipa"], "syl_text": lp["syl_text"],
            "lang": "zh" if lp["lang_id"] == _LANG_ZH else ("en" if lp["lang_id"] == _LANG_EN else "ipa"),
            "start_s": round(cursor_s, 4), "end_s": round(cursor_s + actual_d, 4),
            "dur_ms": round(actual_d * 1000.0, 1),
            "f0_start": round(float(hz3[0]), 1), "f0_mid": round(float(hz3[1]), 1), "f0_end": round(float(hz3[2]), 1),
            "voiced": is_v,
        })
        cursor_s += actual_d

        sid = lp["syl_idx"]
        is_syl_end = li == syl_to_lps[sid][-1]
        p_code = punct_by_syl[sid] if sid < len(punct_by_syl) else _PUNCT_NONE
        if li < n_phones - 1 and is_syl_end and (p_code != _PUNCT_NONE or pred_p_prob[li] >= 0.88):
            p_ms = int(round(max(110.0, float(pred_p_ms[li])) if p_code != _PUNCT_NONE else float(pred_p_ms[li])))
            kfs_neural.append({"ipa": "sil", "duration_ms": p_ms, "f0_hz": round(mid_hz, 1), "phonation": "auto", "role": "silence", "syl_id": ""})
            phone_cards.append({"ipa": "sil", "syl_text": "停", "lang": "sil", "start_s": round(cursor_s, 4), "end_s": round(cursor_s + p_ms / 1000.0, 4), "dur_ms": float(p_ms), "voiced": False})
            cursor_s += p_ms / 1000.0

    kfs_neural.append({"ipa": "sil", "duration_ms": 80, "f0_hz": round(float(base_f0), 1), "phonation": "auto", "role": "silence", "syl_id": ""})
    cursor_s += 0.080

    rule_pts: List[Dict[str, float]] = []
    r_cur = 0.0
    for kf in kfs_rule:
        dm = float(kf.get("duration_ms", 80)) / 1000.0
        if str(kf.get("ipa", "")) not in ("sil", "") and str(kf.get("role", "")) != "silence":
            rule_pts.append({"t": round(r_cur + 0.5 * dm, 4), "hz": round(float(kf.get("f0_hz", base_f0)), 1)})
        r_cur += dm

    return {
        "ok": True,
        "model_meta": {"file": model_file, "runtime": "onnx"},
        "prosody_cpu_ms": round(prosody_ms, 2),
        "total_prep_ms": round((time.perf_counter() - t0) * 1000.0, 1),
        "neural_total_sec": round(cursor_s, 3),
        "rule_total_sec": round(r_cur, 3),
        "keyframes_neural": kfs_neural,
        "f0_knots_neural": f0_knots_neural,
        "keyframes_rule": kfs_rule,
        "f0_knots_rule": tl_rule.get("f0_points", rule_pts),
        "syllables": syls,
        "phone_cards": phone_cards,
        "rule_curve": rule_pts,
    }

