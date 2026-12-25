"""Shared NumPy preparation and decoding for desktop and browser Text2Prosody-Lite."""
from __future__ import annotations

from collections import defaultdict
import re
import time
from typing import Any, Dict, List, Optional, Set, Tuple
import unicodedata

import numpy as np


def _sigmoid(x: np.ndarray) -> np.ndarray:
    x64 = np.clip(np.asarray(x, dtype=np.float64), -60.0, 60.0)
    return (1.0 / (1.0 + np.exp(-x64))).astype(np.float32)


_VOWEL_CHARS = set("aeiouyɑæɐɒɔəɚɛɜɝɤɨɪɵøœʉʊʌɿʅʮʯɯᴀᴇ")


def _is_vowel_or_syllabic(ph: str) -> bool:
    if not ph:
        return False
    nfd = unicodedata.normalize("NFD", ph)
    return any(ch in _VOWEL_CHARS for ch in nfd) or ("\u0329" in nfd) or ("\u030d" in nfd)


_AFFRICATE_BASES = frozenset({
    "ts", "dz", "tʂ", "dʐ", "tɕ", "dʑ", "tʃ", "dʒ", "ʈʂ", "ɖʐ",
    "pf", "bv", "kx", "ɡɣ", "cç", "ɟʝ", "tɬ", "dɮ", "tθ", "dð", "qχ",
})


def _strip_prosody_diacritics(ph: str) -> str:
    if not ph:
        return ""
    s = ph.replace("\u0361", "").replace("\u035c", "")
    out: List[str] = []
    for ch in s:
        if unicodedata.category(ch) == "Mn":
            continue
        if ch in "ʰʱʲʷꟹᵝˠˤːˑ̥̬̩̯̍̃̚˞ˈˌʼⁿˡ":
            continue
        out.append(ch)
    return "".join(out)


def _is_affricate_phone(ph: str) -> bool:
    if not ph:
        return False
    if "\u0361" in ph or "\u035c" in ph:
        return True
    return _strip_prosody_diacritics(ph) in _AFFRICATE_BASES


def _is_aspirated_phone(ph: str) -> bool:
    return bool(ph) and ("ʰ" in ph or "ʱ" in ph)


def _is_unreleased_stop_phone(ph: str) -> bool:
    if not ph:
        return False
    return ("\u031a" in ph) or _strip_prosody_diacritics(ph) == "ʔ"


_NON_TRILL_MODIFIERS = ("\u0306", "\u031e")  # extra-short tap (r̆/ʀ̆) or lowered approximant (r̞)


def _is_trill_phone(ph: str) -> bool:
    if not ph or ph in ("sil", "sp", "pau"):
        return False
    nfd = unicodedata.normalize("NFD", ph.strip())
    if not nfd or any(m in nfd for m in _NON_TRILL_MODIFIERS):
        return False
    lead = nfd.lstrip("ˈˌ")
    return bool(lead) and lead[0] in ("r", "ʀ", "ʙ")


def _pair_ja_yoon_phones(phones: List[str]) -> List[List[str]]:
    groups: List[List[str]] = []
    i = 0
    n = len(phones)
    while i < n:
        ph = phones[i]
        nxt = phones[i + 1] if i + 1 < n else ""
        if nxt == "j" and ("\u02b2" in ph or ph in ("ɲ", "ç")):
            groups.append([ph, nxt])
            i += 2
            continue
        if nxt in ("ɰᵝ", "ɰ") and ("\u02b7" in ph):
            groups.append([ph, nxt])
            i += 2
            continue
        groups.append([ph])
        i += 1
    return groups
_LANG_ZH, _LANG_EN, _LANG_IPA, _LANG_JA, _LANG_KO, _LANG_AR, _LANG_FA = 1, 2, 3, 4, 5, 6, 7
_LANG_STR_MAP = {"zh": _LANG_ZH, "en": _LANG_EN, "ipa": _LANG_IPA, "ja": _LANG_JA, "ko": _LANG_KO, "ar": _LANG_AR, "fa": _LANG_FA}
_LANG_ID_TO_STR = {v: k for k, v in _LANG_STR_MAP.items()}
_TONE_NONE, _TONE_ZH_1, _TONE_ZH_2, _TONE_ZH_3, _TONE_ZH_4, _TONE_ZH_5 = 0, 1, 2, 3, 4, 5
_STRESS_EN_1, _STRESS_EN_2, _STRESS_EN_0 = 7, 8, 9
_TONE_JA_L, _TONE_JA_H, _TONE_JA_FALL = 10, 11, 12
_TONE_GEN_H, _TONE_GEN_M, _TONE_GEN_L = 13, 14, 15
_PUNCT_NONE, _PUNCT_COMMA, _PUNCT_PERIOD, _PUNCT_QUESTION, _PUNCT_EXCLAIM = 0, 1, 2, 3, 4
_ROLE_NORMAL = 0
_DUR_REF_MS, _PAUSE_REF_MS = 80.0, 120.0
_JA_MODIFIERS = set("ʰʱʲʷꟹᵝˠˤːˑ̥̬̩̯̍̃̚˞")
_CHAO_CHAR_TO_DIGIT = str.maketrans({
    "˥": "5", "˦": "4", "˧": "3", "˨": "2", "˩": "1",
    "꜒": "5", "꜓": "4", "꜔": "3", "꜕": "2", "꜖": "1",
    "⁵": "5", "⁴": "4", "³": "3", "²": "2", "¹": "1", "⁰": "0",
})


_KO_AP_HIGH_INITIAL_INDICES = frozenset({1, 4, 8, 9, 10, 13, 14, 15, 16, 17, 18})  # ㄲ ㄸ ㅃ ㅅ ㅆ ㅉ ㅊ ㅋ ㅌ ㅍ ㅎ
_KO_AP_HIGH_IPA_RE = re.compile(r"^(?:p\u0348|t\u0348|k\u0348|s\u0348|ɕ\u0348|tɕ\u0348|pʰ|tʰ|kʰ|tɕʰ|s|ɕ|h|ç|ɦ)")


def _is_ko_ap_high_onset(text: str, phones: List[str]) -> bool:
    for ch in (text or "").strip():
        code = ord(ch) - 0xAC00
        if 0 <= code <= 11171:
            return (code // 588) in _KO_AP_HIGH_INITIAL_INDICES
    if phones:
        return bool(_KO_AP_HIGH_IPA_RE.match((phones[0] or "").strip()))
    return False


def _assign_ko_ap_thlh_ids(n_syls: int, init_high: bool) -> List[int]:
    if n_syls <= 0:
        return []
    t0 = _TONE_GEN_H if init_high else _TONE_GEN_L
    if n_syls == 1:
        return [t0]
    if n_syls == 2:
        return [t0, _TONE_GEN_H]
    if n_syls == 3:
        return [_TONE_GEN_H, _TONE_GEN_L, _TONE_GEN_H] if init_high else [_TONE_GEN_L, _TONE_GEN_H, _TONE_GEN_H]
    if n_syls == 4:
        return [t0, _TONE_GEN_H, _TONE_GEN_L, _TONE_GEN_H]
    return [t0, _TONE_GEN_H] + [_TONE_GEN_L] * (n_syls - 3) + [_TONE_GEN_H]


def _map_ipa_tone_to_id(tone: str, lang_hint: str, max_tone_id: int) -> int:
    raw = (tone or "").strip().translate(_CHAO_CHAR_TO_DIGIT)
    low = raw.lower()
    if lang_hint == "en":
        if "ˈ" in raw or "'" in raw or "1" in low or "主" in raw or "primary" in low:
            return _STRESS_EN_1 if _STRESS_EN_1 <= max_tone_id else _TONE_NONE
        if "ˌ" in raw or "2" in low or "次" in raw or "secondary" in low:
            return _STRESS_EN_2 if _STRESS_EN_2 <= max_tone_id else _TONE_NONE
        return _STRESS_EN_0 if _STRESS_EN_0 <= max_tone_id else _TONE_NONE
    if lang_hint == "ja":
        if not raw:
            return _TONE_NONE
        return _map_ja_tone_to_id(tone) if max_tone_id >= _TONE_JA_FALL else _TONE_NONE
    if lang_hint in ("ko", "ipa", "ar", "fa"):
        if raw in ("H", "h", "高", "↗") or low == "high":
            return _TONE_GEN_H if _TONE_GEN_H <= max_tone_id else _TONE_NONE
        if raw in ("M", "m", "中") or low == "mid":
            return _TONE_GEN_M if _TONE_GEN_M <= max_tone_id else _TONE_NONE
        if raw in ("L", "l", "低", "↘") or low == "low":
            return _TONE_GEN_L if _TONE_GEN_L <= max_tone_id else _TONE_NONE
        if lang_hint == "ko":
            return _TONE_NONE
    digits = "".join(ch for ch in raw if ch in "012345")
    if not digits:
        return _TONE_NONE
    if digits in ("0", "00"):
        return _TONE_ZH_5
    if digits in ("55", "5"):
        return _TONE_ZH_1
    if digits in ("35", "25", "34", "24", "45"):
        return _TONE_ZH_2
    if digits in ("214", "213", "21", "312", "211", "113", "212"):
        return _TONE_ZH_3
    if digits in ("51", "53", "52", "41", "42", "54"):
        return _TONE_ZH_4
    if lang_hint != "zh":
        return _TONE_NONE
    # Fallback onto closest Mandarin contour class for unmarked ZH-family tones
    first, last = int(digits[0]), int(digits[-1])
    if last - first >= 1:
        return _TONE_ZH_2
    if first - last >= 2:
        return _TONE_ZH_4
    if first <= 2 and last <= 2:
        return _TONE_ZH_3
    return _TONE_ZH_1


def _map_ja_tone_to_id(tone: str) -> int:
    raw = (tone or "").strip()
    low = raw.lower()
    if any(mark in raw for mark in ("↘", "↓", "\\", "＼", "ꜜ")) or low in ("fall", "h_fall", "drop", "kernel"):
        return _TONE_JA_FALL
    if "H" in raw or "h" in low or "高" in raw or "↗" in raw:
        return _TONE_JA_H
    return _TONE_JA_L


def _split_ipa_phones_simple(ipa_text: str) -> List[str]:
    text = (ipa_text or "").strip()
    if not text:
        return []
    if " " in text:
        return [tok.strip() for tok in text.split() if tok.strip()]
    out: List[str] = []
    i = 0
    n = len(text)
    while i < n:
        tok = text[i]
        i += 1
        while i < n:
            ch = text[i]
            if ch in ("͡", "͜") and i + 1 < n:
                tok += ch + text[i + 1]
                i += 2
                continue
            if ch in _JA_MODIFIERS or (0x0300 <= ord(ch) <= 0x036F):
                tok += ch
                i += 1
                continue
            break
        if tok.strip():
            out.append(tok)
    return out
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
    # Strip inline Hanzi parenthetical reading/tone annotations like `不（bu2）` or `行(hang2)` before counting syllables
    s_clean = re.sub(r"(?<=[\u4e00-\u9fff])[(\uff08][a-zA-Z\u00e0-\u01dcüÜvV:0-5]{1,10}[)\uff09]", "", s)
    tokens = re.findall(r"\[[^\]]+\]|[\u4e00-\u9fff]|[A-Za-z]+(?:'[A-Za-z]+)?|[,，、;；:：.。?？!！]", s_clean)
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


def _get_zh_word_lexicon() -> Tuple[Optional[Dict[str, Any]], int]:
    try:
        from kf_ipa_synth import text2ipa
        lex = getattr(text2ipa, "_ZH_LEXICON", None)
        max_len = int(getattr(text2ipa, "_ZH_MAX_WORD_LEN", 6) or 6)
        if lex is None:
            mfa_p = getattr(text2ipa, "_MANDARIN_CHINA_DICT", None)
            if mfa_p is not None and mfa_p.is_file():
                loaded = text2ipa._load_zh_lexicon()
                if isinstance(loaded, tuple) and len(loaded) >= 2:
                    lex, max_len = loaded[0], int(loaded[1])
                else:
                    lex = loaded
        if isinstance(lex, dict) and lex:
            return lex, max(2, max_len)
    except Exception:
        pass
    return None, 0


def _assign_word_group(
    group_sids: List[int],
    syl_word_pos: Dict[int, Tuple[float, float]],
) -> None:
    w = len(group_sids)
    if w <= 0:
        return
    lw = float(np.clip(np.log(float(min(8, max(1, w)))) / np.log(8.0), 0.0, 1.0))
    for k, sid in enumerate(group_sids):
        sw = float(k) / float(w - 1) if w > 1 else 0.5
        syl_word_pos[sid] = (sw, lw)


def _compute_zh_en_word_pos(
    syl_ids_sorted: List[int],
    syl_to_lps: Dict[int, List[int]],
    logical_phones: List[Dict[str, Any]],
    text: str,
    punct_by_syl: List[int],
    syl_word_pos: Dict[int, Tuple[float, float]],
) -> None:
    """Populate real `(sw_pos, log_w)` strictly for ZH and EN syllables (matching v4 training contract)."""
    n_s = len(syl_ids_sorted)
    if n_s == 0:
        return
    en_words = [
        re.sub(r"[^a-z]", "", tok.lower())
        for tok in re.findall(r"[A-Za-z]+(?:'[A-Za-z]+)?", text or "")
    ]
    en_words = [w for w in en_words if w]
    en_w_idx = 0
    zh_lex: Optional[Dict[str, Any]] = None
    zh_max_len = 0
    zh_lex_checked = False

    i = 0
    while i < n_s:
        sid0 = syl_ids_sorted[i]
        lid0 = int(logical_phones[syl_to_lps[sid0][0]]["lang_id"])
        if lid0 not in (_LANG_ZH, _LANG_EN):
            i += 1
            continue
        # Collect contiguous same-lang run broken at punctuation
        j = i
        while j < n_s:
            sj = syl_ids_sorted[j]
            if int(logical_phones[syl_to_lps[sj][0]]["lang_id"]) != lid0:
                break
            has_p = sj < len(punct_by_syl) and punct_by_syl[sj] != _PUNCT_NONE
            j += 1
            if has_p:
                break
        run_sids = syl_ids_sorted[i:j]

        if lid0 == _LANG_EN:
            k = 0
            m = len(run_sids)
            while k < m:
                st = re.sub(r"[^a-z]", "", str(logical_phones[syl_to_lps[run_sids[k]][0]].get("syl_text", "")).lower())
                matched_group = False
                if st and en_w_idx < len(en_words):
                    # Try aligning with current or next English word token from `text`
                    for probe in range(en_w_idx, min(len(en_words), en_w_idx + 3)):
                        target = en_words[probe]
                        if target == st:
                            en_w_idx = probe + 1
                            n_vow = sum(1 for li in syl_to_lps[run_sids[k]] if logical_phones[li]["is_vowel"])
                            lw = float(np.clip(np.log(float(min(6, max(1, n_vow)))) / np.log(8.0), 0.0, 1.0))
                            syl_word_pos[run_sids[k]] = (0.5, lw)
                            k += 1
                            matched_group = True
                            break
                        if target.startswith(st):
                            acc = st
                            end_k = k + 1
                            while end_k < m and len(acc) < len(target):
                                nxt_st = re.sub(
                                    r"[^a-z]", "", str(logical_phones[syl_to_lps[run_sids[end_k]][0]].get("syl_text", "")).lower()
                                )
                                if not nxt_st or not target.startswith(acc + nxt_st):
                                    break
                                acc += nxt_st
                                end_k += 1
                            if acc == target:
                                _assign_word_group(run_sids[k:end_k], syl_word_pos)
                                en_w_idx = probe + 1
                                k = end_k
                                matched_group = True
                                break
                if not matched_group:
                    _assign_word_group([run_sids[k]], syl_word_pos)
                    k += 1
        else:
            # _LANG_ZH: greedy longest-word match over Mandarin lexicon (falling back to 2-char prosodic feet)
            if not zh_lex_checked:
                zh_lex, zh_max_len = _get_zh_word_lexicon()
                zh_lex_checked = True
            chars = [str(logical_phones[syl_to_lps[s][0]].get("syl_text", "")).strip() for s in run_sids]
            k = 0
            m = len(run_sids)
            while k < m:
                best_len = 1
                if zh_lex and len(chars[k]) == 1 and "\u4e00" <= chars[k] <= "\u9fff":
                    max_try = min(zh_max_len, m - k)
                    for ln in range(max_try, 1, -1):
                        cand = "".join(chars[k : k + ln])
                        if len(cand) == ln and cand in zh_lex:
                            best_len = ln
                            break
                elif not zh_lex:
                    rem = m - k
                    best_len = 3 if rem == 3 else (2 if rem >= 2 else 1)
                _assign_word_group(run_sids[k : k + best_len], syl_word_pos)
                k += best_len
        i = j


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
    ja_moras: Optional[List[Dict[str, Any]]] = None,
    ipa_syllables: Optional[List[Dict[str, Any]]] = None,
    max_lang_id: int = 7,
    max_tone_id: int = 15,
):
    """Yield one ONNX request, then produce the desktop timing and F0 contract."""
    from kf_ipa_synth.phonetics import ipa_to_phon_features, ipa_to_phon_features_32, is_ipa_stop, is_ipa_voiced
    from kf_ipa_synth.text2ipa import convert_text_to_timeline

    t0 = time.perf_counter()
    ja_accent_native = bool(max_lang_id >= _LANG_JA and max_tone_id >= _TONE_JA_FALL)
    logical_phones: List[Dict[str, Any]] = []
    kfs_rule: List[Dict[str, Any]] = []
    syls: List[Dict[str, Any]] = []
    tl_rule: Dict[str, Any] = {}
    accent_breaks: Set[int] = set()

    if ja_moras:
        n_syls = len(ja_moras)
        punct_by_syl = [_PUNCT_NONE] * max(1, n_syls)
        utt_punct = _PUNCT_PERIOD
        use_lid = _LANG_JA if ja_accent_native else _LANG_IPA
        for idx, mora in enumerate(ja_moras):
            sid = f"ja_{idx + 1:02d}"
            m_text = str(mora.get("text") or "")
            m_ipa = str(mora.get("ipa") or "").strip()
            m_tone = str(mora.get("tone") or "L").strip() or "L"
            phones = _split_ipa_phones_simple(m_ipa) or ["a"]
            syls.append({
                "id": sid,
                "text": m_text or m_ipa,
                "lang": "ja",
                "tone": m_tone,
                "candidates": [{"ipa_display": " ".join(phones)}],
            })
            pause_ms = float(mora.get("pause_ms") or 0.0)
            is_q = bool(mora.get("is_question", False))
            if is_q:
                punct_by_syl[idx] = _PUNCT_QUESTION
            elif pause_ms >= 300.0:
                punct_by_syl[idx] = _PUNCT_PERIOD
            elif pause_ms >= 120.0 or bool(mora.get("phrase_end", False)):
                punct_by_syl[idx] = _PUNCT_COMMA
            if bool(mora.get("accent_phrase_end", False)):
                accent_breaks.add(idx)
            tid = _map_ja_tone_to_id(m_tone) if ja_accent_native else _TONE_NONE
            for grp in _pair_ja_yoon_phones(phones):
                if len(grp) == 2:
                    kf0 = len(kfs_rule)
                    kfs_rule.append({
                        "ipa": grp[0],
                        "duration_ms": 65,
                        "f0_hz": round(float(base_f0), 1),
                        "phonation": "auto",
                        "role": "normal",
                        "syl_id": sid,
                    })
                    kf1 = len(kfs_rule)
                    kfs_rule.append({
                        "ipa": grp[1],
                        "duration_ms": 30,
                        "f0_hz": round(float(base_f0), 1),
                        "phonation": "auto",
                        "role": "normal",
                        "syl_id": sid,
                    })
                    member_idxs = [kf0, kf1]
                else:
                    kf0 = len(kfs_rule)
                    kfs_rule.append({
                        "ipa": grp[0],
                        "duration_ms": 80,
                        "f0_hz": round(float(base_f0), 1),
                        "phonation": "auto",
                        "role": "normal",
                        "syl_id": sid,
                    })
                    member_idxs = [kf0]
                ph = grp[0]
                logical_phones.append({
                    "ipa": ph,
                    "member_idxs": member_idxs,
                    "syl_idx": idx,
                    "lang_id": use_lid,
                    "tone_id": tid,
                    "is_vowel": _is_vowel_or_syllabic(ph),
                    "syl_text": m_text or ph,
                })
        if n_syls > 0:
            if punct_by_syl[-1] == _PUNCT_NONE:
                if "?" in (text or "") or "？" in (text or ""):
                    punct_by_syl[-1] = _PUNCT_QUESTION
                elif "!" in (text or "") or "！" in (text or ""):
                    punct_by_syl[-1] = _PUNCT_EXCLAIM
                else:
                    punct_by_syl[-1] = _PUNCT_PERIOD
            utt_punct = punct_by_syl[-1]
    elif ipa_syllables:
        n_syls = len(ipa_syllables)
        punct_by_syl = [_PUNCT_NONE] * max(1, n_syls)
        utt_punct = _PUNCT_PERIOD
        resolved_items: List[Dict[str, Any]] = []
        for idx, item in enumerate(ipa_syllables):
            s_text = str(item.get("text") or "")
            raw_phones = item.get("phones") or []
            phones = [str(p or "").strip() for p in raw_phones if str(p or "").strip()] or ["ə"]
            s_tone = str(item.get("tone") or "").strip()
            lang_hint = str(item.get("lang_hint") or "ipa").strip().lower()
            hint_lid = _LANG_STR_MAP.get(lang_hint, _LANG_IPA)
            if hint_lid > max_lang_id:
                hint_lid = _LANG_IPA
            tid = _map_ipa_tone_to_id(s_tone, lang_hint, max_tone_id)
            if tid > max_tone_id:
                tid = _TONE_NONE
            pause_ms = float(item.get("pause_ms") or 0.0)
            is_q = bool(item.get("is_question", False))
            phrase_end = bool(item.get("phrase_end", False))
            if is_q:
                punct_by_syl[idx] = _PUNCT_QUESTION
            elif pause_ms >= 300.0:
                punct_by_syl[idx] = _PUNCT_PERIOD
            elif pause_ms >= 120.0 or phrase_end:
                punct_by_syl[idx] = _PUNCT_COMMA
            if bool(item.get("accent_phrase_end", False)):
                accent_breaks.add(idx)
            resolved_items.append({
                "text": s_text,
                "phones": phones,
                "tone": s_tone,
                "lang_hint": lang_hint,
                "hint_lid": hint_lid,
                "tid": tid,
                "explicit_tone": bool(item.get("explicit_tone", False)),
                "has_break": punct_by_syl[idx] != _PUNCT_NONE,
            })

        # Auto-assign Seoul Korean AP `THLH` (`_TONE_GEN_H=13 / _TONE_GEN_L=15`) when caller sends KO syllables without tones
        if max_tone_id >= _TONE_GEN_L:
            ko_i = 0
            while ko_i < n_syls:
                if resolved_items[ko_i]["hint_lid"] != _LANG_KO:
                    ko_i += 1
                    continue
                ko_j = ko_i
                while (
                    ko_j + 1 < n_syls
                    and resolved_items[ko_j + 1]["hint_lid"] == _LANG_KO
                    and (ko_j not in accent_breaks)
                    and not resolved_items[ko_j]["has_break"]
                ):
                    ko_j += 1
                if all(resolved_items[k]["tid"] == _TONE_NONE for k in range(ko_i, ko_j + 1)):
                    init_hi = _is_ko_ap_high_onset(resolved_items[ko_i]["text"], resolved_items[ko_i]["phones"])
                    seq = _assign_ko_ap_thlh_ids(ko_j - ko_i + 1, init_hi)
                    for k, tv in enumerate(seq):
                        resolved_items[ko_i + k]["tid"] = tv
                accent_breaks.add(ko_j)
                ko_i = ko_j + 1

        # Apply standard Mandarin sandhi across adjacent ZH syllables in mixed/structured runs
        if tone_sandhi:
            for idx in range(n_syls - 1):
                cur_it = resolved_items[idx]
                nxt_it = resolved_items[idx + 1]
                if cur_it["has_break"] or cur_it["explicit_tone"]:
                    continue
                if cur_it["hint_lid"] != _LANG_ZH or nxt_it["hint_lid"] != _LANG_ZH:
                    continue
                if cur_it["tid"] == _TONE_ZH_3 and nxt_it["tid"] == _TONE_ZH_3:
                    cur_it["tid"] = _TONE_ZH_2
                elif cur_it["text"] == "不" and cur_it["tid"] == _TONE_ZH_4 and nxt_it["tid"] == _TONE_ZH_4:
                    cur_it["tid"] = _TONE_ZH_2
                elif cur_it["text"] == "一" and cur_it["tid"] == _TONE_ZH_1:
                    if nxt_it["tid"] == _TONE_ZH_4:
                        cur_it["tid"] = _TONE_ZH_2
                    elif nxt_it["tid"] in (_TONE_ZH_1, _TONE_ZH_2, _TONE_ZH_3):
                        cur_it["tid"] = _TONE_ZH_4

        for idx, it in enumerate(resolved_items):
            sid = f"ipa_{idx + 1:02d}"
            s_text = it["text"]
            phones = it["phones"]
            hint_lid = it["hint_lid"]
            tid = it["tid"]
            syls.append({
                "id": sid,
                "text": s_text or "".join(phones),
                "lang": _LANG_ID_TO_STR.get(hint_lid, "ipa"),
                "tone": it["tone"],
                "candidates": [{"ipa_display": " ".join(phones)}],
            })
            if hint_lid == _LANG_JA:
                for grp in _pair_ja_yoon_phones(phones):
                    if len(grp) == 2:
                        kf0 = len(kfs_rule)
                        kfs_rule.append({
                            "ipa": grp[0],
                            "duration_ms": 65,
                            "f0_hz": round(float(base_f0), 1),
                            "phonation": "auto",
                            "role": "normal",
                            "syl_id": sid,
                        })
                        kf1 = len(kfs_rule)
                        kfs_rule.append({
                            "ipa": grp[1],
                            "duration_ms": 30,
                            "f0_hz": round(float(base_f0), 1),
                            "phonation": "auto",
                            "role": "normal",
                            "syl_id": sid,
                        })
                        member_idxs = [kf0, kf1]
                    else:
                        kf0 = len(kfs_rule)
                        kfs_rule.append({
                            "ipa": grp[0],
                            "duration_ms": 80,
                            "f0_hz": round(float(base_f0), 1),
                            "phonation": "auto",
                            "role": "normal",
                            "syl_id": sid,
                        })
                        member_idxs = [kf0]
                    model_ipa = grp[0]
                    logical_phones.append({
                        "ipa": model_ipa,
                        "member_idxs": member_idxs,
                        "syl_idx": idx,
                        "lang_id": hint_lid,
                        "tone_id": tid,
                        "is_vowel": _is_vowel_or_syllabic(model_ipa),
                        "syl_text": s_text or model_ipa,
                    })
                continue
            pi = 0
            while pi < len(phones):
                ph = phones[pi]
                kf_idx = len(kfs_rule)
                kfs_rule.append({
                    "ipa": ph,
                    "duration_ms": 80,
                    "f0_hz": round(float(base_f0), 1),
                    "phonation": "auto",
                    "role": "normal",
                    "syl_id": sid,
                })
                member_idxs = [kf_idx]
                model_ipa = ph
                if hint_lid == _LANG_ZH and (pi + 1) < len(phones):
                    n_ph = phones[pi + 1]
                    if (ph, n_ph) in _ZH_DIPHTHONG_MERGE:
                        kf_idx2 = len(kfs_rule)
                        kfs_rule.append({
                            "ipa": n_ph,
                            "duration_ms": 80,
                            "f0_hz": round(float(base_f0), 1),
                            "phonation": "auto",
                            "role": "normal",
                            "syl_id": sid,
                        })
                        member_idxs.append(kf_idx2)
                        model_ipa = _ZH_DIPHTHONG_MERGE[(ph, n_ph)]
                        pi += 1
                logical_phones.append({
                    "ipa": model_ipa,
                    "member_idxs": member_idxs,
                    "syl_idx": idx,
                    "lang_id": hint_lid,
                    "tone_id": tid,
                    "is_vowel": _is_vowel_or_syllabic(model_ipa),
                    "syl_text": s_text or model_ipa,
                })
                pi += 1
        if n_syls > 0:
            if punct_by_syl[-1] == _PUNCT_NONE:
                if "?" in (text or "") or "？" in (text or ""):
                    punct_by_syl[-1] = _PUNCT_QUESTION
                elif "!" in (text or "") or "！" in (text or ""):
                    punct_by_syl[-1] = _PUNCT_EXCLAIM
                else:
                    punct_by_syl[-1] = _PUNCT_PERIOD
            utt_punct = punct_by_syl[-1]
    else:
        tl_rule = convert_text_to_timeline(text, lang=lang, bpm=108.0, base_f0=float(base_f0), tone_sandhi=tone_sandhi)
        kfs_rule = [dict(k) for k in tl_rule.get("keyframes", [])]
        syls = tl_rule.get("syllables", [])
        syl_by_id = {str(s["id"]): (idx, s) for idx, s in enumerate(syls)}
        n_syls = max(1, len(syls))
        punct_by_syl, utt_punct = _extract_punct_by_syllable(text, n_syls)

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
            if lid > max_lang_id:
                lid = _LANG_IPA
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
                if "ˈ" in t_str or "主" in t_str or "1" in t_str:
                    tid = _STRESS_EN_1
                elif "ˌ" in t_str or "次" in t_str or "2" in t_str:
                    tid = _STRESS_EN_2
                elif "弱" in t_str or "0" in t_str:
                    tid = _STRESS_EN_0
                elif float(kf.get("f0_hz", base_f0)) > base_f0 * 1.05:
                    tid = _STRESS_EN_1
                else:
                    tid = _STRESS_EN_0
            elif lid == _LANG_JA and ja_accent_native:
                tid = _map_ja_tone_to_id(str(s_obj.get("tone", "L")))
            else:
                tid = _TONE_NONE
            if tid > max_tone_id:
                tid = _TONE_NONE

            logical_phones.append({
                "ipa": ipa, "member_idxs": member_idxs, "syl_idx": syl_idx,
                "lang_id": lid, "tone_id": tid,
                "is_vowel": _is_vowel_or_syllabic(ipa),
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
        if (sid < len(punct_by_syl) and punct_by_syl[sid] != _PUNCT_NONE) or (sid in accent_breaks):
            phrase_groups.append([])
    if not phrase_groups[-1]:
        phrase_groups.pop()
    syl_phrase_pos: Dict[int, float] = {}
    for grp in phrase_groups:
        denom = max(1, len(grp) - 1)
        for k, sid in enumerate(grp):
            syl_phrase_pos[sid] = float(k) / float(denom) if len(grp) > 1 else 1.0

    # Compute real word-internal `(sw_pos, log_w)` strictly for ZH and EN (matching prosody_dataset_v4_32d.pt),
    # while keeping JA/KO/AR/FA/IPA on the Core 2.2 training distribution (`r_s % 2`, `log(2)/log(8)`).
    syl_word_pos: Dict[int, Tuple[float, float]] = {}
    _compute_zh_en_word_pos(
        syl_ids_sorted,
        syl_to_lps,
        logical_phones,
        text,
        punct_by_syl,
        syl_word_pos,
    )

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
        if sid in syl_word_pos:
            sw_pos, log_w = syl_word_pos[sid]
        else:
            sw_pos = float(r_s % 2) if n_s > 1 else 0.5
            log_w = float(np.clip(np.log(2.0) / np.log(8.0), 0.0, 1.0)) if n_s > 1 else 0.0
        p_code = punct_by_syl[sid] if sid < len(punct_by_syl) else _PUNCT_NONE
        is_syl_end = li == s_lps[-1]
        brk_minor = 1.0 if (is_syl_end and p_code >= _PUNCT_COMMA) else 0.0
        brk_major = 1.0 if (is_syl_end and p_code in (_PUNCT_PERIOD, _PUNCT_QUESTION, _PUNCT_EXCLAIM)) else 0.0
        phon_feat[0, li] = ipa_to_phon_features_32(lp["ipa"]) if phon_feat_dim == 32 else ipa_to_phon_features(lp["ipa"])
        # Slot 0 of pos_struct was unused (0.0) in Batch-2 v4; M33 (ja_accent_native) uses it as explicit IPA length flag.
        is_long_flag = 1.0 if (ja_accent_native and ("\u02d0" in lp["ipa"] or "\u02d1" in lp["ipa"])) else 0.0
        pos_struct[0, li] = np.array(
            [is_long_flag, 1.0 if lp["is_vowel"] else 0.0, p_pos, sw_pos, syl_phrase_pos.get(sid, u_pos), u_pos, log_utt_syls, log_w, brk_minor, brk_major],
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

    has_native_ja = ja_accent_native and any(lp["lang_id"] == _LANG_JA for lp in logical_phones)
    eff_pitch_scale = 1.0 if (has_native_ja and abs(float(pitch_scale) - 1.35) < 1e-6) else float(pitch_scale)
    pred_dur_ms = np.clip(_DUR_REF_MS * np.exp(log_dur_o[0]) / max(0.4, float(speed_scale)), 25.0, 750.0)
    pred_st3 = f0_st3_o[0] * eff_pitch_scale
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
        if _is_trill_phone(lp["ipa"]):
            has_long = ("\u02d0" in lp["ipa"]) or ("\u02d1" in lp["ipa"])
            trill_base_ms = (185.0 if has_long else 140.0) / max(0.4, float(speed_scale))
            total_d = min(750.0, max(total_d, trill_base_ms + max(0.0, total_d - 45.0) * 0.4))
        if ("ʰʰ" in lp["ipa"]) or ("ʱʱ" in lp["ipa"]):
            # Text2Prosody-Lite has a binary aspiration feature; preserve strong-aspiration lengthening over single ʰ/ʱ.
            asp2_add_ms = 55.0 / max(0.4, float(speed_scale))
            total_d = min(750.0, max(total_d * 1.42, total_d + asp2_add_ms))
        hz3 = _semitone_rel_to_hz(pred_st3[li], base_f0)
        ipa_voiced = bool(is_ipa_voiced(lp["ipa"]))
        is_v = bool(ipa_voiced and (pred_voi[li] >= 0.40 or lp["is_vowel"]))
        mid_hz = float(hz3[1])
        m_idxs = lp["member_idxs"]
        inv_spd = 1.0 / max(0.5, float(speed_scale))
        if len(m_idxs) == 2:
            k0, k1 = dict(kfs_rule[m_idxs[0]]), dict(kfs_rule[m_idxs[1]])
            r_sum = max(1.0, float(k0.get("duration_ms", 50)) + float(k1.get("duration_ms", 50)))
            role0 = str(k0.get("role", ""))
            role1 = str(k1.get("role", ""))
            if role0 == "closure" and role1 in ("release", "aspiration"):
                is_aff = _is_affricate_phone(lp["ipa"])
                is_asp = (role1 == "aspiration") or _is_aspirated_phone(lp["ipa"])
                if is_asp and is_aff:
                    # Aspirated affricates (tɕʰ/tsʰ/tʂʰ/tʃʰ): reserve >= 80 ms post-closure (at 1.0x)
                    # so frontend splits into >= 36 ms sibilant release + >= 44 ms aspiration.
                    min_d0 = max(24.0, round(30.0 * inv_spd, 1))
                    min_d1 = max(72.0, round(82.0 * inv_spd, 1))
                    ratio0 = float(np.clip(float(k0.get("duration_ms", 50)) / r_sum, 0.28, 0.42))
                    d0 = max(min_d0, round(total_d * ratio0, 1))
                    d1 = max(min_d1, round(total_d - d0, 1))
                elif is_asp:
                    # Aspirated plosives (pʰ/tʰ/kʰ): reserve >= 65 ms post-closure (at 1.0x) so
                    # frontend splits into >= 23 ms burst release + >= 42 ms aspiration (no 1-frame collapse).
                    min_d0 = max(22.0, round(28.0 * inv_spd, 1))
                    min_d1 = max(58.0, round(66.0 * inv_spd, 1))
                    ratio0 = float(np.clip(float(k0.get("duration_ms", 50)) / r_sum, 0.30, 0.44))
                    d0 = max(min_d0, round(total_d * ratio0, 1))
                    d1 = max(min_d1, round(total_d - d0, 1))
                elif is_aff:
                    # Unaspirated affricates (tɕ/ts/tʂ/dʒ): fix historical 68%/32% closure/release
                    # inversion so sibilant frication release gets >= 38-42 ms (>= 2 frames @ 50 Hz).
                    min_d1 = max(38.0, round(42.0 * inv_spd, 1))
                    ratio0 = float(np.clip(float(k0.get("duration_ms", 40)) / r_sum, 0.36, 0.44))
                    d1 = max(min_d1, round(total_d * (1.0 - ratio0), 1))
                    d0 = max(22.0, round(max(total_d - d1, total_d * ratio0), 1))
                else:
                    # Unaspirated plosives (p/t/k/b/d/ɡ): >= 22 ms closure + >= 23 ms burst release.
                    ratio0 = float(np.clip(float(k0.get("duration_ms", 50)) / r_sum, 0.45, 0.62))
                    d1 = max(23.0, round(total_d * (1.0 - ratio0), 1))
                    d0 = max(22.0, round(total_d - d1, 1))
            else:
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
            if str(k0.get("role", "")) == "normal" and is_ipa_stop(lp["ipa"]) and not _is_unreleased_stop_phone(lp["ipa"]):
                is_aff = _is_affricate_phone(lp["ipa"])
                is_asp = _is_aspirated_phone(lp["ipa"])
                stop_floor = (
                    (96.0 if is_aff else 76.0)
                    if is_asp
                    else (62.0 if is_aff else 44.0)
                ) * min(1.0, inv_spd)
                total_d = max(total_d, stop_floor)
            k0["duration_ms"] = int(round(total_d))
            k0["f0_hz"] = round(mid_hz, 1)
            kfs_neural.append(k0)
            actual_d = k0["duration_ms"] / 1000.0

        sid_cur = lp["syl_idx"]
        s_lps_cur = syl_to_lps[sid_cur]
        is_onset_cons = (not lp["is_vowel"]) and (li == s_lps_cur[0]) and any(logical_phones[x]["is_vowel"] for x in s_lps_cur)
        if is_v and ipa_voiced and not is_onset_cons:
            for frac, hz_v in ((0.12, float(hz3[0])), (0.50, float(hz3[1])), (0.88, float(hz3[2]))):
                f0_knots_neural.append({"t": round(cursor_s + frac * actual_d, 4), "hz": round(hz_v, 1)})

        phone_cards.append({
            "ipa": lp["ipa"], "syl_text": lp["syl_text"],
            "lang": _LANG_ID_TO_STR.get(lp["lang_id"], "ipa"),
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
        "ja_accent_native": ja_accent_native,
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

