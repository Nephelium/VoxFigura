"""Shared Vox2TractAlign/Vox2Align guided-text decoding for NumPy runtimes."""
from __future__ import annotations

import re
import unicodedata
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np

from prosody_timeline import _sigmoid


V2_BLANK_ID = 0
V2_SIL_ID = 1
ALANG_SIL = 0
ALANG_ZH = 1
ALANG_EN = 2
ATONE_EN_1 = 7

ALIGN_VOCAB_V2: Tuple[str, ...] = (
    "<blank>", "sil",
    "p", "pʰ", "b", "t", "tʰ", "d", "k", "kʰ", "ɡ",
    "f", "v", "θ", "ð", "s", "z", "ʂ", "ɻ", "ʃ", "ʒ", "ɕ", "x", "h",
    "ts", "tsʰ", "tʂ", "tʂʰ", "tʃ", "dʒ", "tɕ", "tɕʰ",
    "m", "n", "ŋ", "l", "ɹ", "j", "w", "ɥ",
    "a", "ɑ", "æ", "ʌ", "ɛ", "ɤ", "ə", "ɚ", "ɝ",
    "i", "ɪ", "o", "ɔ", "u", "ʊ", "y", "ɹ̩", "ɻ̍", "ʋ̩",
    "aɪ", "aʊ", "ɑʊ", "eɪ", "oʊ", "ɔɪ",
)
ALIGN_V2_IPA_TO_ID: Dict[str, int] = {sym: idx for idx, sym in enumerate(ALIGN_VOCAB_V2)}
ALIGN_V2_VOWEL_SET = frozenset({
    "a", "ɑ", "æ", "ʌ", "ɛ", "ɤ", "ə", "ɚ", "ɝ",
    "i", "ɪ", "o", "ɔ", "u", "ʊ", "y", "ɹ̩", "ɻ̍", "ʋ̩",
    "aɪ", "aʊ", "ɑʊ", "eɪ", "oʊ", "ɔɪ",
})
_EN_NORM_V2 = {
    "g": "ɡ", "r": "ɹ", "ɜ": "ɝ", "ɚ": "ɝ", "ɨ": "ɪ", "ʉ": "u", "ɦ": "h",
    "ɾ": "t", "ʔ": "t", "ɾ̃": "n", "ə̥": "ə", "e": "eɪ", "o": "oʊ", "ɒ": "ɔ", "a": "ɑ",
    "l̩": "l", "m̩": "m", "n̩": "n", "ŋ̩": "ŋ",
}
_TONE_STR_TO_NUM = {"55": 1, "35": 2, "214": 3, "21": 3, "51": 4, "0": 5, "1": 1, "2": 2, "3": 3, "4": 4, "5": 5}
_EN_ONSETS = frozenset(
    "bl bɹ bj dɹ dw fl fɹ fj ɡl ɡɹ ɡj kl kɹ kw kj mj nj pl pɹ pj sk sl sm sn sp st sw tɹ tw tj θɹ ʃɹ skl skɹ skw spl spɹ stɹ".split()
)

def _log_softmax(x: np.ndarray, axis: int = -1) -> np.ndarray:
    arr = np.asarray(x, dtype=np.float64)
    m = np.max(arr, axis=axis, keepdims=True)
    shifted = arr - m
    lse = np.log(np.sum(np.exp(shifted), axis=axis, keepdims=True))
    return (shifted - lse).astype(np.float32)


def _softmax(x: np.ndarray, axis: int = -1) -> np.ndarray:
    arr = np.asarray(x, dtype=np.float64)
    m = np.max(arr, axis=axis, keepdims=True)
    ex = np.exp(arr - m)
    return (ex / np.sum(ex, axis=axis, keepdims=True)).astype(np.float32)


def _normalize_en_ipa_v2(ipa: str) -> str:
    s = (ipa or "").strip().replace("͡", "").replace("͜", "").replace("ʰ", "").replace("ː", "")
    if not s or s in ("sil", "sp", "pau", "h#", "epi", "<AP>", "<SP>", "AP", "SP"):
        return "sil"
    s = _EN_NORM_V2.get(s, s)
    if s in ALIGN_V2_IPA_TO_ID:
        return s
    s2 = _EN_NORM_V2.get(s.replace("̩", ""), s.replace("̩", ""))
    return s2 if s2 in ALIGN_V2_IPA_TO_ID else "sil"


def _export_praat_textgrid(
    total_sec: float,
    syllables: Sequence[Dict[str, Any]],
    phones: Sequence[Dict[str, Any]],
    *,
    speech_spans: Optional[Sequence[Tuple[float, float, str]]] = None,
    english_word_spans: Optional[Sequence[Tuple[float, float, str]]] = None,
) -> str:
    xmax = max(0.02, float(total_sec))

    def _fill_tier(items: Sequence[Tuple[float, float, str]]) -> List[Tuple[float, float, str]]:
        ivs: List[Tuple[float, float, str]] = []
        cur = 0.0
        for s, e, txt in items:
            s_c = max(cur, min(xmax, float(s)))
            e_c = max(s_c, min(xmax, float(e)))
            if s_c > cur + 1e-4:
                ivs.append((cur, s_c, ""))
            if e_c > s_c + 1e-4:
                ivs.append((s_c, e_c, str(txt)))
                cur = e_c
        if cur < xmax - 1e-4:
            ivs.append((cur, xmax, ""))
        return ivs or [(0.0, xmax, "")]

    tiers: List[Tuple[str, List[Tuple[float, float, str]]]] = [
        ("syllables", _fill_tier([(x["start_s"], x["end_s"], x.get("label", "")) for x in syllables if not x.get("is_sil")])),
        ("phones", _fill_tier([(x["start_s"], x["end_s"], "" if x.get("is_sil") else x.get("ipa", "")) for x in phones])),
    ]
    if speech_spans is not None:
        tiers.append(("speech_mask", _fill_tier(speech_spans)))
    if english_word_spans:
        tiers.append(("english_words", _fill_tier(english_word_spans)))

    lines = [
        'File type = "ooTextFile"', 'Object class = "TextGrid"', "",
        "xmin = 0", f"xmax = {xmax:.6f}", "tiers? <exists>", f"size = {len(tiers)}", "item []:",
    ]
    for ti, (tname, ivs) in enumerate(tiers, start=1):
        lines.extend([
            f"    item [{ti}]:", '        class = "IntervalTier"', f'        name = "{tname}"',
            "        xmin = 0", f"        xmax = {xmax:.6f}", f"        intervals: size = {len(ivs)}",
        ])
        for ii, (s, e, txt) in enumerate(ivs, start=1):
            esc = txt.replace('"', '""')
            lines.extend([
                f"        intervals [{ii}]:", f"            xmin = {s:.6f}",
                f"            xmax = {e:.6f}", f'            text = "{esc}"',
            ])
    return "\n".join(lines) + "\n"


def _viterbi_guided_align_v2(
    frame_log_probs: np.ndarray,
    ctc_log_probs: np.ndarray,
    phone_bnd_probs: np.ndarray,
    speech_probs: np.ndarray,
    target_phone_ids: Sequence[int],
    *,
    optional_sil_after: Optional[Sequence[bool]] = None,
    hop_sec: float = 0.02,
) -> Tuple[List[Tuple[float, float, int, float]], float]:
    t_len, _ = frame_log_probs.shape
    n_ph = len(target_phone_ids)
    if n_ph == 0 or t_len == 0:
        return [], -99.0

    em = 0.72 * frame_log_probs.astype(np.float64) + 0.28 * ctc_log_probs.astype(np.float64)
    sp = np.clip(speech_probs.astype(np.float64), 1e-4, 1.0 - 1e-4)
    em[:, V2_SIL_ID] += 1.05 * np.log(1.0 - sp)
    em[:, 2:] += 0.65 * np.log(sp)[:, None]

    b_log = np.log(np.clip(phone_bnd_probs.astype(np.float64), 1e-4, 1.0))
    nb_log = np.log(np.clip(1.0 - phone_bnd_probs.astype(np.float64), 1e-4, 1.0))

    states_pid: List[int] = [V2_SIL_ID]
    states_phone_idx: List[int] = [-1]
    for idx, pid in enumerate(target_phone_ids):
        states_pid.append(int(pid))
        states_phone_idx.append(idx)
        allow_sil = (idx == n_ph - 1) or (
            optional_sil_after is not None and idx < len(optional_sil_after) and optional_sil_after[idx]
        )
        if allow_sil:
            states_pid.append(V2_SIL_ID)
            states_phone_idx.append(-1)

    s_len = len(states_pid)
    st_pid = np.asarray(states_pid, dtype=np.int32)
    is_sil_state = np.asarray([p_idx < 0 for p_idx in states_phone_idx], dtype=bool)
    can_skip = np.zeros(s_len, dtype=bool)
    for s in range(2, s_len):
        if is_sil_state[s - 1] and not is_sil_state[s]:
            can_skip[s] = True
    sil_pen = np.zeros(s_len, dtype=np.float64)
    for s in range(1, s_len - 1):
        if is_sil_state[s]:
            sil_pen[s] = -0.10

    neg_inf = -1e18
    dp = np.full((t_len, s_len), neg_inf, dtype=np.float64)
    bp = np.zeros((t_len, s_len), dtype=np.int32)
    dp[0, 0] = em[0, V2_SIL_ID]
    if s_len > 1:
        dp[0, 1] = em[0, st_pid[1]]

    s_idx = np.arange(s_len, dtype=np.int32)
    w_bnd = 0.30
    for t in range(1, t_len):
        prev = dp[t - 1]
        stay = prev + w_bnd * nb_log[t]
        step1 = np.full(s_len, neg_inf, dtype=np.float64)
        step1[1:] = prev[:-1] + w_bnd * b_log[t]
        step2 = np.full(s_len, neg_inf, dtype=np.float64)
        if s_len > 2:
            step2[2:] = np.where(can_skip[2:], prev[:-2] + w_bnd * b_log[t], neg_inf)

        best = stay.copy()
        choice = s_idx.copy()
        m1 = step1 > best
        best = np.where(m1, step1, best)
        choice = np.where(m1, s_idx - 1, choice)
        m2 = step2 > best
        best = np.where(m2, step2, best)
        choice = np.where(m2, s_idx - 2, choice)
        dp[t] = best + em[t, st_pid] + sil_pen
        bp[t] = choice

    end_cands = [s_len - 1]
    if s_len >= 2 and is_sil_state[s_len - 1]:
        end_cands.append(s_len - 2)
    cur = max(end_cands, key=lambda c: dp[t_len - 1, c])
    total_score = float(dp[t_len - 1, cur])

    path = np.zeros(t_len, dtype=np.int32)
    path[t_len - 1] = cur
    for t in range(t_len - 1, 0, -1):
        cur = int(bp[t, cur])
        path[t - 1] = cur

    spans_by_idx: Dict[int, List[int]] = {}
    for t in range(t_len):
        p_idx = states_phone_idx[int(path[t])]
        if p_idx >= 0:
            spans_by_idx.setdefault(p_idx, []).append(t)

    out_spans: List[Tuple[float, float, int, float]] = []
    last_end = 0.0
    for idx, pid in enumerate(target_phone_ids):
        frames = spans_by_idx.get(idx)
        if frames:
            t0, t1 = frames[0], frames[-1] + 1
            sc = float(np.mean(em[frames, int(pid)]))
            s_sec, e_sec = t0 * hop_sec, t1 * hop_sec
            last_end = e_sec
            out_spans.append((s_sec, e_sec, int(pid), sc))
        else:
            return [], -1e18
    return out_spans, total_score / float(max(1, t_len))


# Diphthong decomposition & per-language narrow allophone classes for 252-vocab Vox2Align-M33.
# Training shards (`strict_narrow_clean_v1`) use split diphthongs and strict narrow allophones
# (e.g. ZH `ä/u/i/y`, EN `ɹ̠ꟹ/ʃꟹ/tʃꟹʰ/dʒꟹ/ɐ/ɾ/ɫ/t̚/ʔ`, JA `ä/e̞/o̞/ɯ̈ᵝ/ɯ̟ᵝ/ɰᵝ`, KO `ɐ/e̞/ɦ/ɲ`).
# At Viterbi time, each target phone emits `logsumexp` over its active narrow allophone IDs.
_M33_DIPHTHONG_SPLIT: Dict[str, Tuple[str, str]] = {
    "aɪ": ("a", "ɪ"),
    "aʊ": ("a", "ʊ"),
    "ɑʊ": ("ɑ", "ʊ"),
    "eɪ": ("e", "ɪ"),
    "oʊ": ("o", "ʊ"),
    "ɔɪ": ("ɔ", "ɪ"),
}

_M33_ALLO_BY_LANG: Dict[str, Dict[str, Tuple[str, ...]]] = {
    "zh": {
        "a": ("a", "ä"),
        "ɑ": ("ɑ", "a", "ä"),
        "w": ("u", "w", "ʊ"),
        "j": ("i", "j", "ɪ"),
        "ɥ": ("y", "ɥ", "i"),
        "ʋ̩": ("u", "ʋ̩"),
        "ɚ": ("ə", "ɚ", "ɻ", "ɝ"),
        "æ": ("ɛ", "a", "æ"),
        "ə": ("ə", "ɤ"),
        "ɤ": ("ɤ", "ə"),
        "e": ("e", "ɛ"),
        "ɛ": ("ɛ", "e"),
        "o": ("o", "ʊ", "ɔ"),
        "ʊ": ("ʊ", "u", "o"),
        "i": ("i", "ɪ", "j"),
        "u": ("u", "ʊ"),
        "ɹ̩": ("ɹ̩", "ɻ̍", "ɨ"),
        "ɻ̍": ("ɻ̍", "ɹ̩", "ɻ"),
    },
    "en": {
        "ɹ": ("ɹ̠ꟹ", "ɹ̠̊ꟹ", "ɹ", "ɝ", "ɚ"),
        "ʃ": ("ʃꟹ", "ʃ"),
        "ʒ": ("ʒꟹ", "ʒ"),
        "tʃ": ("tʃꟹ", "tʃꟹʰ", "tʃ", "tʃʰ"),
        "dʒ": ("dʒꟹ", "dʒ"),
        "ʌ": ("ɐ", "ʌ", "ə"),
        "ə": ("ə", "ɨ", "ɐ", "ɪ"),
        "ɪ": ("ɪ", "ɨ", "i"),
        "i": ("i", "ɪ", "ɨ"),
        "u": ("u", "ʉ", "ʊ"),
        "ɑ": ("ɑ", "a", "ɔ"),
        "ɔ": ("ɔ", "ɑ", "o"),
        "ɝ": ("ɝ", "ɚ", "ɹ̠ꟹ"),
        "ɚ": ("ɚ", "ɝ", "ə", "ɹ̠ꟹ"),
        "t": ("t", "tʰ", "t̚", "ɾ", "ʔ", "t̠", "t̠ʰ", "tⁿ", "tˡ"),
        "tʰ": ("tʰ", "t", "t̚", "ɾ", "ʔ", "t̠ʰ"),
        "d": ("d", "d̚", "ɾ", "d̥", "d̠", "dⁿ", "dˡ"),
        "p": ("p", "pʰ", "p̚", "pⁿ"),
        "pʰ": ("pʰ", "p", "p̚"),
        "b": ("b", "b̚", "b̥", "bⁿ"),
        "k": ("k", "kʰ", "k̚"),
        "kʰ": ("kʰ", "k", "k̚"),
        "ɡ": ("ɡ", "ɡ̚", "ɡ̥"),
        "l": ("l", "ɫ", "ɫ̩"),
        "h": ("h", "ɦ"),
        "n": ("n", "n̩"),
        "m": ("m", "m̩"),
        "a": ("a", "ɑ", "æ", "ɐ"),
        "e": ("e", "ɛ"),
        "o": ("o", "ɔ", "ʊ"),
    },
    "ja": {
        "a": ("ä", "a"),
        "e": ("e̞", "e"),
        "o": ("o̞", "o"),
        "u": ("ɯ̈ᵝ", "ɯ̟ᵝ", "ɯ̥̈ᵝ", "ɯ̟̥ᵝ", "ɯ", "u"),
        "ɯ": ("ɯ̈ᵝ", "ɯ̟ᵝ", "ɯ̥̈ᵝ", "ɯ̟̥ᵝ", "ɯ", "u"),
        "ɯ̈ᵝ": ("ɯ̈ᵝ", "ɯ̟ᵝ", "ɯ̥̈ᵝ", "ɯ̟̥ᵝ", "ɯ"),
        "i": ("i", "i̥"),
        "w": ("ɰᵝ", "w"),
        "n": ("n", "ɲ", "ɴ", "ɰ̃", "ŋ", "m"),
        "ɴ": ("ɴ", "ɰ̃", "n", "ŋ", "m"),
        "k": ("k", "kʲ", "k̚"),
        "ɡ": ("ɡ", "ɡʲ"),
        "t": ("t", "t̚"),
        "p": ("p", "pʲ", "p̚"),
        "b": ("b", "bʲ"),
        "m": ("m", "mʲ"),
        "ɾ": ("ɾ", "ɾʲ"),
        "h": ("h", "ç", "ɸ"),
        "z": ("z", "dz", "ʑ", "dʑ"),
        "s": ("s", "ɕ"),
        "tɕ": ("tɕ", "dʑ"),
    },
    "ko": {
        "a": ("ɐ", "a"),
        "e": ("e̞", "e"),
        "ɛ": ("e̞", "ɛ"),
        "ʌ": ("ʌ", "ɐ"),
        "h": ("h", "ɦ", "hʷ", "ç"),
        "n": ("n", "ɲ"),
        "s": ("s", "ɕ"),
        "s͈": ("s͈", "ɕ͈", "s", "ɕ"),
        "ɕ͈": ("ɕ͈", "s͈", "ɕ", "s"),
        "p͈": ("p͈", "p", "p̚"),
        "t͈": ("t͈", "t", "t̚"),
        "k͈": ("k͈", "k", "k̚"),
        "tɕ͈": ("tɕ͈", "tɕ"),
        "k": ("k", "ɡ", "k̚"),
        "ɡ": ("ɡ", "k"),
        "t": ("t", "d", "t̚"),
        "d": ("d", "t", "ɾ"),
        "p": ("p", "b", "p̚"),
        "b": ("b", "p"),
        "tɕ": ("tɕ", "dʑ"),
        "dʑ": ("dʑ", "tɕ"),
        "l": ("l", "ɾ"),
        "ɾ": ("ɾ", "l"),
    },
}


def _expand_m33_allophone_groups(
    syl_groups: Sequence[Dict[str, Any]],
    vocab_size: int,
    *,
    allow_diphthong_split: bool = True,
) -> Tuple[List[List[int]], List[bool], List[Tuple[int, int]]]:
    """Expand canonical syllable groups into HMM allophone-ID groups for 252-vocab M33 alignment.

    Returns `(hmm_pid_groups, hmm_opt_sil_after, phone_to_hmm_range)` where `phone_to_hmm_range[i]`
    gives the half-open `[start, end)` indices in `hmm_pid_groups` belonging to the `i`-th canonical
    phone (length 2 for split diphthongs, length 1 otherwise).
    """
    vpack = _load_m33_align_vocab()
    sym_to_id: Dict[str, int] = {}
    if vpack is not None:
        m33_vocab, _ = vpack
        for idx, sym in enumerate(m33_vocab):
            if idx < vocab_size:
                sym_to_id[str(sym)] = idx
                sym_to_id[unicodedata.normalize("NFC", str(sym))] = idx

    def _resolve_ids(syms: Sequence[str], fallback_pid: int) -> List[int]:
        ids: List[int] = []
        for s in syms:
            pid = sym_to_id.get(s)
            if pid is None:
                pid = sym_to_id.get(unicodedata.normalize("NFC", s))
            if pid is not None and V2_SIL_ID < pid < vocab_size and pid not in ids:
                ids.append(pid)
        if not ids and V2_SIL_ID < fallback_pid < vocab_size:
            ids.append(int(fallback_pid))
        return ids

    hmm_groups: List[List[int]] = []
    hmm_opt_sil: List[bool] = []
    phone_ranges: List[Tuple[int, int]] = []

    for sg in syl_groups:
        lg = str(sg.get("lang", "auto")).lower()
        allo_tbl = _M33_ALLO_BY_LANG.get(lg, {})
        ipas = sg["ipas"]
        pids = sg["pids"]
        n_sg = len(pids)
        for p_idx, (sym, pid) in enumerate(zip(ipas, pids)):
            is_last_in_syl = p_idx == n_sg - 1
            h_start = len(hmm_groups)
            if allow_diphthong_split and sym in _M33_DIPHTHONG_SPLIT:
                part_a, part_b = _M33_DIPHTHONG_SPLIT[sym]
                ga = _resolve_ids(allo_tbl.get(part_a, (part_a,)), pid)
                gb = _resolve_ids(allo_tbl.get(part_b, (part_b,)), pid)
                if ga and gb:
                    hmm_groups.append(ga)
                    hmm_opt_sil.append(False)
                    hmm_groups.append(gb)
                    hmm_opt_sil.append(is_last_in_syl)
                    phone_ranges.append((h_start, len(hmm_groups)))
                    continue
            allo_syms = allo_tbl.get(sym)
            grp = _resolve_ids(allo_syms, pid) if allo_syms else [int(pid)]
            hmm_groups.append(grp)
            hmm_opt_sil.append(is_last_in_syl)
            phone_ranges.append((h_start, len(hmm_groups)))

    return hmm_groups, hmm_opt_sil, phone_ranges


def _viterbi_guided_align_m33(
    frame_log_probs: np.ndarray,
    pid_groups: Sequence[Sequence[int]],
    *,
    optional_sil_after: Optional[Sequence[bool]] = None,
    hop_sec: float = 0.02,
) -> Tuple[List[Tuple[float, float, int, float]], float]:
    """Pure frame-log-prob monotonic Viterbi with allophone-class LogSumExp emissions for M33.

    Matches `train_vox2align_m33.py` evaluation (pure `1.0 * frame_log_probs`, zero CTC-spike
    distortion and zero `sp_p_eff` silence-crushing bias).
    """
    t_len, _ = frame_log_probs.shape
    n_ph = len(pid_groups)
    if n_ph == 0 or t_len == 0:
        return [], -99.0

    flp64 = frame_log_probs.astype(np.float64)
    grp_em = np.empty((t_len, n_ph), dtype=np.float64)
    for i, grp in enumerate(pid_groups):
        if len(grp) == 1:
            grp_em[:, i] = flp64[:, int(grp[0])]
        else:
            sub = flp64[:, list(grp)]
            m = np.max(sub, axis=1, keepdims=True)
            grp_em[:, i] = m[:, 0] + np.log(np.sum(np.exp(sub - m), axis=1))
    sil_em = flp64[:, V2_SIL_ID]

    states_phone_idx: List[int] = [-1]
    for idx in range(n_ph):
        states_phone_idx.append(idx)
        allow_sil = (idx == n_ph - 1) or (
            optional_sil_after is not None and idx < len(optional_sil_after) and optional_sil_after[idx]
        )
        if allow_sil:
            states_phone_idx.append(-1)

    s_len = len(states_phone_idx)
    is_sil_state = np.asarray([p_idx < 0 for p_idx in states_phone_idx], dtype=bool)
    can_skip = np.zeros(s_len, dtype=bool)
    for s in range(2, s_len):
        if is_sil_state[s - 1] and not is_sil_state[s]:
            can_skip[s] = True

    state_em = np.empty((t_len, s_len), dtype=np.float64)
    for s, p_idx in enumerate(states_phone_idx):
        state_em[:, s] = sil_em if p_idx < 0 else grp_em[:, p_idx]

    neg_inf = -1e18
    dp = np.full((t_len, s_len), neg_inf, dtype=np.float64)
    bp = np.zeros((t_len, s_len), dtype=np.int32)
    dp[0, 0] = state_em[0, 0]
    if s_len > 1:
        dp[0, 1] = state_em[0, 1]

    s_idx = np.arange(s_len, dtype=np.int32)
    for t in range(1, t_len):
        prev = dp[t - 1]
        best = prev.copy()
        choice = s_idx.copy()
        step1 = np.full(s_len, neg_inf, dtype=np.float64)
        step1[1:] = prev[:-1]
        m1 = step1 > best
        best = np.where(m1, step1, best)
        choice = np.where(m1, s_idx - 1, choice)
        if s_len > 2:
            step2 = np.full(s_len, neg_inf, dtype=np.float64)
            step2[2:] = np.where(can_skip[2:], prev[:-2], neg_inf)
            m2 = step2 > best
            best = np.where(m2, step2, best)
            choice = np.where(m2, s_idx - 2, choice)
        dp[t] = best + state_em[t]
        bp[t] = choice

    end_cands = [s_len - 1]
    if s_len >= 2 and is_sil_state[s_len - 1]:
        end_cands.append(s_len - 2)
    cur = max(end_cands, key=lambda c: dp[t_len - 1, c])
    total_score = float(dp[t_len - 1, cur])

    path = np.zeros(t_len, dtype=np.int32)
    path[t_len - 1] = cur
    for t in range(t_len - 1, 0, -1):
        cur = int(bp[t, cur])
        path[t - 1] = cur

    spans_by_idx: Dict[int, List[int]] = {}
    for t in range(t_len):
        p_idx = states_phone_idx[int(path[t])]
        if p_idx >= 0:
            spans_by_idx.setdefault(p_idx, []).append(t)

    out_spans: List[Tuple[float, float, int, float]] = []
    last_end = 0.0
    for idx, grp in enumerate(pid_groups):
        rep_pid = int(grp[0])
        frames = spans_by_idx.get(idx)
        if frames:
            t0, t1 = frames[0], frames[-1] + 1
            sc = float(np.mean(grp_em[frames, idx]))
            s_sec, e_sec = t0 * hop_sec, t1 * hop_sec
            last_end = e_sec
            out_spans.append((s_sec, e_sec, rep_pid, sc))
        else:
            return [], -1e18
    return out_spans, total_score / float(max(1, t_len))


_SUPPORTED_ALIGN_CHAR_RE = re.compile(r"[A-Za-z\u4e00-\u9fff\u3040-\u30ff\u30fc\uac00-\ud7a3]")
_KANA_RE = re.compile(r"[\u3040-\u30ff\u30fc]")
_HANGUL_RUN_RE = re.compile(r"([\uac00-\ud7a3]+)")

# Korean Hangul Unicode decomposition tables -> narrow IPA aligned with Vox2Align-M33 vocab
_KO_INITIAL_IPA: Tuple[str, ...] = (
    "k", "k͈", "n", "t", "t͈", "ɾ", "m", "p", "p͈", "s", "s͈", "", "tɕ", "tɕ͈", "tɕʰ", "kʰ", "tʰ", "pʰ", "h",
)
_KO_VOWEL_IPA: Tuple[Tuple[str, ...], ...] = (
    ("a",), ("ɛ",), ("j", "a"), ("j", "ɛ"), ("ʌ",), ("e",), ("j", "ʌ"), ("j", "e"),
    ("o",), ("w", "a"), ("w", "ɛ"), ("w", "e"), ("j", "o"), ("u",), ("w", "ʌ"), ("w", "e"),
    ("w", "i"), ("j", "u"), ("ɯ",), ("ɰ", "i"), ("i",),
)
# Final (jongseong) coda neutralization -> (coda_ipa, resyllabified_onset_ipa_before_vowel)
_KO_FINAL_IPA: Tuple[Tuple[str, str], ...] = (
    ("", ""),          # 0 none
    ("k̚", "ɡ"),       # 1 ㄱ
    ("k̚", "k͈"),       # 2 ㄲ
    ("k̚", "s"),       # 3 ㄳ
    ("n", "n"),        # 4 ㄴ
    ("n", "tɕ"),       # 5 ㄵ
    ("n", "n"),        # 6 ㄶ
    ("t̚", "d"),       # 7 ㄷ
    ("l", "ɾ"),        # 8 ㄹ
    ("k̚", "ɡ"),       # 9 ㄺ
    ("m", "m"),        # 10 ㄻ
    ("l", "b"),        # 11 ㄼ
    ("l", "s"),        # 12 ㄽ
    ("l", "tʰ"),       # 13 ㄾ
    ("p̚", "pʰ"),      # 14 ㄿ
    ("l", "ɾ"),        # 15 ㅀ
    ("m", "m"),        # 16 ㅁ
    ("p̚", "b"),       # 17 ㅂ
    ("p̚", "s"),       # 18 ㅄ
    ("t̚", "s"),       # 19 ㅅ
    ("t̚", "s͈"),       # 20 ㅆ
    ("ŋ", "ŋ"),        # 21 ㅇ
    ("t̚", "dʑ"),      # 22 ㅈ
    ("t̚", "tɕʰ"),     # 23 ㅊ
    ("k̚", "kʰ"),      # 24 ㅋ
    ("t̚", "tʰ"),      # 25 ㅌ
    ("p̚", "pʰ"),      # 26 ㅍ
    ("t̚", ""),        # 27 ㅎ
)


def _hangul_run_to_syllable_specs(text_run: str) -> List[Tuple[str, List[str]]]:
    """Convert a contiguous Hangul string into per-syllable `(char, narrow_ipa_phones)` pairs."""
    decomposed: List[Tuple[str, int, int, int]] = []
    for ch in text_run:
        code = ord(ch)
        if 0xAC00 <= code <= 0xD7A3:
            idx = code - 0xAC00
            decomposed.append((ch, idx // 588, (idx % 588) // 28, idx % 28))
    if not decomposed:
        return []
    out: List[Tuple[str, List[str]]] = []
    carry_onset = ""
    for i, (ch, l_idx, v_idx, t_idx) in enumerate(decomposed):
        phones: List[str] = []
        v_phones = list(_KO_VOWEL_IPA[v_idx])
        is_palatal_v = bool(v_phones and v_phones[0] in ("i", "j"))
        onset = carry_onset if (l_idx == 11 and carry_onset) else _KO_INITIAL_IPA[l_idx]
        carry_onset = ""
        # Intervocalic lenis voicing (approximate narrow Korean acoustics)
        if i > 0 and l_idx in (0, 3, 7, 12) and decomposed[i - 1][3] in (0, 4, 8, 16, 21):
            onset = {0: "ɡ", 3: "d", 7: "b", 12: "dʑ"}[l_idx]
        if onset == "s" and is_palatal_v:
            onset = "ɕ"
        elif onset == "s͈" and is_palatal_v:
            onset = "ɕ͈"
        if onset:
            phones.append(onset)
        phones.extend(v_phones)
        if t_idx > 0:
            coda_ipa, liaison_onset = _KO_FINAL_IPA[t_idx]
            next_is_vowel_init = (i + 1 < len(decomposed)) and (decomposed[i + 1][1] == 11)
            if next_is_vowel_init and t_idx != 21 and liaison_onset:
                # Liaison into next syllable (except ㅇ=ŋ which stays as coda)
                carry_onset = liaison_onset
            elif coda_ipa:
                phones.append(coda_ipa)
        out.append((ch, phones))
    return out


def _validate_guided_text(text: str) -> Optional[Dict[str, str]]:
    if not text:
        return {"code": "text_required", "hint": "请提供与录音一致的原文（支持普通话、英语、日语、韩语）"}
    if len(text) > 4000:
        return {"code": "text_too_long", "hint": "单次对齐最多输入 4000 个字符，请分段处理"}
    spoken = re.sub(r"(?<=[A-Za-z])[1-5](?!\w)", "", text)
    if any(ch.isdecimal() for ch in spoken):
        return {"code": "unsupported_text", "hint": "请把数字按录音中的实际读法写成对应文字"}
    if not _SUPPORTED_ALIGN_CHAR_RE.search(spoken) or any(
        not (ch.isspace() or unicodedata.category(ch).startswith("P") or _SUPPORTED_ALIGN_CHAR_RE.fullmatch(ch))
        for ch in spoken
    ):
        return {"code": "unsupported_text", "hint": "此模型支持普通话、英语、日语与韩语原文，请检查输入文字"}
    return None


def _split_aligned_english_word(phones: List[Dict[str, Any]]) -> List[List[Dict[str, Any]]]:
    nuclei = [i for i, phone in enumerate(phones) if phone["is_vowel"]]
    starts = [0]
    for previous, current in zip(nuclei, nuclei[1:]):
        onset = current
        if current > previous + 1 and phones[current - 1]["ipa"] != "ŋ":
            onset -= 1
            while onset > previous + 1 and "".join(p["ipa"] for p in phones[onset - 1 : current]) in _EN_ONSETS:
                onset -= 1
        starts.append(onset)
    return [phones[start:end] for start, end in zip(starts, starts[1:] + [len(phones)])]


def _load_m33_align_vocab() -> Optional[Tuple[Tuple[str, ...], Any]]:
    """Load expanded M33 narrow-IPA vocabulary (works in both workspace and portable bundles)."""
    try:
        from pathlib import Path
        import sys
        import unicodedata

        kf_pkg_root = str(Path(__file__).resolve().parent / "model_bundle" / "packages" / "kf_ipa_synth")
        if kf_pkg_root not in sys.path:
            sys.path.insert(0, kf_pkg_root)
        from kf_ipa_synth.phonetics import canonicalize_affricate_ipa
        from m33_onnx_runtime import _M33_LOOKUP_ALIASES, load_vox2align_m33_vocab
        from model_registry_runtime import LOCAL_MODEL_MANAGER

        active_p = LOCAL_MODEL_MANAGER.active_path("Vox2Align-Lite v2")
        vpack = load_vox2align_m33_vocab(active_p)
        vocab = tuple(vpack["vocab"])
        sym_to_id = {str(s): i for i, s in enumerate(vocab)}
        nfc_to_id = {unicodedata.normalize("NFC", str(s)): i for i, s in enumerate(vocab)}

        def _norm_from_json(raw_sym: str) -> Optional[int]:
            s = canonicalize_affricate_ipa((raw_sym or "").strip()).replace("͡", "").replace("͜", "").replace("ː", "").replace("ˑ", "").replace("ˈ", "").replace("ˌ", "")
            if not s:
                return V2_SIL_ID
            hit = sym_to_id.get(s)
            if hit is not None:
                return hit
            s_nfc = unicodedata.normalize("NFC", s)
            hit = nfc_to_id.get(s_nfc)
            if hit is not None:
                return hit
            aliased = _M33_LOOKUP_ALIASES.get(s_nfc)
            if aliased:
                hit = nfc_to_id.get(aliased)
                if hit is not None:
                    return hit
            nfd = unicodedata.normalize("NFD", s_nfc)
            keep_core = {"ʰ", "͈", "\u0348", "̚", "\u031a", "ᵝ", "ꟹ", "ⁿ", "ˡ", "\u0303", "\u030a", "\u030d", "\u0324", "\u0325", "\u0329", "\u0330", "\u033a"}
            core = unicodedata.normalize("NFC", "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn" or ch in keep_core))
            core = _M33_LOOKUP_ALIASES.get(core, core)
            hit = nfc_to_id.get(core)
            if hit is not None:
                return hit
            base_only = unicodedata.normalize("NFC", "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn" and ch not in "ʲʷꟹˤˠʱᵝ"))
            base_only = _M33_LOOKUP_ALIASES.get(base_only, base_only)
            return nfc_to_id.get(base_only)

        return vocab, _norm_from_json
    except Exception:
        return None


def _text_to_v2_target_hierarchy(
    text: str,
    lang: str = "auto",
    *,
    vocab_size: int = len(ALIGN_VOCAB_V2),
) -> Tuple[List[Dict[str, Any]], List[int], List[bool]]:
    from kf_ipa_synth.text2ipa import convert_text_to_timeline
    from tt3.mandarin_unt_ipa import add_pinyin_tone_mark, normalize_mandarin_pinyin, pinyin_to_unt_phones

    m33_vocab_pack = _load_m33_align_vocab() if int(vocab_size) > len(ALIGN_VOCAB_V2) else None

    def _map_narrow_phone_for_m33(raw_p: str) -> Tuple[int, str]:
        if m33_vocab_pack is not None:
            m33_vocab, norm_fn = m33_vocab_pack
            pid_m33 = norm_fn(raw_p)
            if pid_m33 is not None and V2_SIL_ID < int(pid_m33) < int(vocab_size):
                return int(pid_m33), str(m33_vocab[int(pid_m33)])
        np_ipa = _normalize_en_ipa_v2(raw_p)
        return ALIGN_V2_IPA_TO_ID.get(np_ipa, V2_SIL_ID), np_ipa

    syl_groups: List[Dict[str, Any]] = []

    def _append_non_hangul_chunk(chunk_text: str) -> None:
        chunk_clean = chunk_text.strip()
        if not chunk_clean:
            return
        chunk_lang = "ja" if (lang == "ja" or (lang == "auto" and _KANA_RE.search(chunk_clean))) else (
            "auto" if lang == "ko" else lang
        )
        tl = convert_text_to_timeline(chunk_clean, lang=chunk_lang, base_f0=165.0, tone_sandhi=True)
        kfs = tl.get("keyframes", [])
        syl_by_id = {str(s["id"]): s for s in tl.get("syllables", [])}

        cur_sid: Optional[str] = None
        cur_ipas: List[str] = []
        cur_meta: Dict[str, Any] = {}

        def _flush() -> None:
            if not cur_ipas and not cur_meta:
                return
            s_lang = str(cur_meta.get("lang", chunk_lang)).lower()
            if s_lang.startswith("zh"):
                lg = "zh"
            elif s_lang.startswith("en"):
                lg = "en"
            elif s_lang.startswith("ja"):
                lg = "ja"
            elif s_lang.startswith("ko"):
                lg = "ko"
            else:
                lg = "ja" if chunk_lang == "ja" else "auto"
            txt_lbl = str(cur_meta.get("text", "")).strip()
            py_raw = str(cur_meta.get("pinyin", "")).strip()
            if not py_raw and lg == "zh":
                cands = cur_meta.get("candidates") or []
                ac = int(cur_meta.get("active_candidate", 0) or 0)
                if cands and 0 <= ac < len(cands):
                    lbl_c = str(cands[ac].get("label", "")).strip()
                    if lbl_c:
                        py_raw = lbl_c.split()[0]
            t_str = str(cur_meta.get("tone", ""))
            norm_ipas: List[str] = []
            pids: List[int] = []
            py_display = ""
            if lg == "zh" and py_raw:
                base_py, parsed_t = normalize_mandarin_pinyin(py_raw)
                t_num = _TONE_STR_TO_NUM.get(t_str, parsed_t)
                unt_phs = pinyin_to_unt_phones(base_py, tone=t_num, char=txt_lbl[:1])
                py_display = add_pinyin_tone_mark(base_py, t_num)
                for p in unt_phs:
                    if m33_vocab_pack is not None:
                        pid, disp_p = _map_narrow_phone_for_m33(p)
                    else:
                        pid, disp_p = ALIGN_V2_IPA_TO_ID.get(p, V2_SIL_ID), p
                    if pid > V2_SIL_ID:
                        pids.append(pid)
                        norm_ipas.append(disp_p)
            else:
                for p in cur_ipas:
                    raw_p = p
                    if lg == "ja":
                        if raw_p == "r":
                            raw_p = "ɾ"
                        elif raw_p in ("u", "ɯ") and m33_vocab_pack is not None:
                            raw_p = "ɯ̈ᵝ"
                        elif raw_p == "N" and m33_vocab_pack is not None:
                            raw_p = "ɴ"
                    if m33_vocab_pack is not None:
                        pid, disp_p = _map_narrow_phone_for_m33(raw_p)
                    else:
                        disp_p = _normalize_en_ipa_v2(raw_p)
                        pid = ALIGN_V2_IPA_TO_ID.get(disp_p, V2_SIL_ID)
                    if pid > V2_SIL_ID:
                        pids.append(pid)
                        norm_ipas.append(disp_p)
            if pids:
                syl_groups.append({
                    "text": txt_lbl or "".join(norm_ipas),
                    "pinyin": py_display, "lang": lg, "tone": t_str, "pids": pids, "ipas": norm_ipas,
                })

        for kf in kfs:
            ipa = str(kf.get("ipa", ""))
            role = str(kf.get("role", "normal"))
            if ipa in ("sil", "") or role in ("silence", "closure"):
                continue
            sid = str(kf.get("syl_id", ""))
            if sid != cur_sid:
                _flush()
                cur_sid = sid
                cur_ipas = []
                cur_meta = syl_by_id.get(sid, {})
            cur_ipas.append(ipa)
        _flush()

    for part in _HANGUL_RUN_RE.split(text):
        if not part:
            continue
        if _HANGUL_RUN_RE.fullmatch(part):
            for ch_txt, ko_phones in _hangul_run_to_syllable_specs(part):
                pids: List[int] = []
                norm_ipas: List[str] = []
                for kp in ko_phones:
                    if m33_vocab_pack is not None:
                        pid, disp_p = _map_narrow_phone_for_m33(kp)
                    else:
                        disp_p = _normalize_en_ipa_v2(kp)
                        pid = ALIGN_V2_IPA_TO_ID.get(disp_p, V2_SIL_ID)
                    if pid > V2_SIL_ID:
                        pids.append(pid)
                        norm_ipas.append(disp_p)
                if pids:
                    syl_groups.append({
                        "text": ch_txt,
                        "pinyin": "",
                        "lang": "ko",
                        "tone": "",
                        "pids": pids,
                        "ipas": norm_ipas,
                    })
        else:
            _append_non_hangul_chunk(part)

    flat_pids: List[int] = []
    opt_sil_after: List[bool] = []
    for sg in syl_groups:
        for idx_p, pid in enumerate(sg["pids"]):
            flat_pids.append(pid)
            opt_sil_after.append(idx_p == len(sg["pids"]) - 1)
    return syl_groups, flat_pids, opt_sil_after


def decode_guided_alignment(
    w: np.ndarray,
    text_clean: str,
    lang: str,
    frame_lp: np.ndarray,
    ctc_lp: np.ndarray,
    bnd_p: np.ndarray,
    sp_p: np.ndarray,
    *,
    strict: bool,
) -> Tuple[str, Optional[Dict[str, str]], List[Dict[str, Any]], List[Dict[str, Any]], List[Tuple[float, float, str]], float]:
    """Decode joint or separate alignment output with the same text and timing contract."""
    n_f = len(sp_p)
    mode = 'guided'
    alignment_error = _validate_guided_text(text_clean)
    align_score = 0.0
    phones: List[Dict[str, Any]] = []
    syllables: List[Dict[str, Any]] = []
    english_word_spans: List[Tuple[float, float, str]] = []
    if mode == "guided" and not alignment_error:
        vocab_sz = int(frame_lp.shape[-1]) if frame_lp.ndim >= 2 else len(ALIGN_VOCAB_V2)
        syl_groups, flat_pids, opt_sil = _text_to_v2_target_hierarchy(text_clean, lang=lang, vocab_size=vocab_sz)
        w_arr = np.asarray(w, dtype=np.float32)
        w_finite = np.nan_to_num(w_arr, nan=0.0, posinf=0.0, neginf=0.0) if w_arr.size > 0 else np.zeros(0, dtype=np.float32)
        w_has_speech = (w_finite.size > 0) and (float(np.max(np.abs(w_finite))) >= 1e-5)
        if strict:
            han = re.findall(r"[\u4e00-\u9fff]", text_clean)
            aligned_han = re.findall(r"[\u4e00-\u9fff]", "".join(g["text"] for g in syl_groups))
            is_ja_context = lang == "ja" or bool(_KANA_RE.search(text_clean))
            han_mismatch = (not is_ja_context) and (han != aligned_han)
            if not flat_pids or han_mismatch or any(
                g["lang"] not in ("zh", "en", "ja", "ko") or (lang != "auto" and g["lang"] != lang) for g in syl_groups
            ):
                alignment_error = {"code": "unsupported_text", "hint": "原文无法转换为所选语言可用的音素（支持普通话、英语、日语、韩语）"}
            elif n_f <= 0 or len(flat_pids) > n_f:
                alignment_error = {"code": "text_too_long", "hint": "原文的音素数超过录音可用帧数，请核对原文或分段对齐"}
            elif not w_has_speech or np.count_nonzero(sp_p >= 0.42) < 2:
                alignment_error = {"code": "no_speech", "hint": "模型未检测到可对齐的语音，请检查录音和所选范围"}
        elif n_f <= 0 or not w_has_speech:
            mode = "none"
        elif not flat_pids or len(flat_pids) > n_f:
            mode = "blind"

    if mode == "guided" and not alignment_error:
        spans = []
        align_score = -1e18
        if vocab_sz > len(ALIGN_VOCAB_V2):
            hmm_groups, hmm_opt_sil, phone_ranges = _expand_m33_allophone_groups(
                syl_groups, vocab_sz, allow_diphthong_split=True,
            )
            if len(hmm_groups) > n_f:
                hmm_groups, hmm_opt_sil, phone_ranges = _expand_m33_allophone_groups(
                    syl_groups, vocab_sz, allow_diphthong_split=False,
                )
            if len(hmm_groups) <= n_f:
                raw_spans, align_score = _viterbi_guided_align_m33(
                    frame_lp, hmm_groups, optional_sil_after=hmm_opt_sil,
                )
                if len(raw_spans) == len(hmm_groups):
                    for p_i, (h0, h1) in enumerate(phone_ranges):
                        sub = raw_spans[h0:h1]
                        s_sec = sub[0][0]
                        e_sec = sub[-1][1]
                        sc_mean = float(np.mean([x[3] for x in sub]))
                        spans.append((s_sec, e_sec, int(flat_pids[p_i]), sc_mean))
        else:
            spans, align_score = _viterbi_guided_align_v2(
                frame_lp, ctc_lp, bnd_p[:, 0], sp_p, flat_pids, optional_sil_after=opt_sil,
            )
        bad_guided = (
            not np.isfinite(align_score) or align_score < -1e12 or len(spans) != len(flat_pids)
            or any(end <= start for start, end, _, _ in spans)
        )
        if bad_guided:
            if strict:
                alignment_error = {"code": "alignment_failed", "hint": "模型无法为原文匹配完整的音素边界，请核对原文与录音"}
            else:
                mode = "blind"
    if alignment_error:
        mode = "none"

    if mode == "guided":
        cur_idx = 0
        for sg in syl_groups:
            sub_phones: List[Dict[str, Any]] = []
            for pid, ipa_s in zip(sg["pids"], sg["ipas"]):
                s_s, e_s, _, sc = spans[cur_idx]
                cur_idx += 1
                is_v = ipa_s in ALIGN_V2_VOWEL_SET
                if not is_v and vocab_sz > len(ALIGN_VOCAB_V2):
                    from kf_ipa_synth.phonetics import ipa_to_phon_features_32_checked
                    fv, ok_v = ipa_to_phon_features_32_checked(ipa_s)
                    is_v = bool(ok_v and float(fv[1]) >= 0.5)
                ph_obj = {
                    "ipa": ipa_s, "pid": pid,
                    "start_s": round(s_s, 4), "end_s": round(e_s, 4),
                    "dur_ms": round((e_s - s_s) * 1000.0, 1),
                    "conf": round(float(np.exp(np.clip(sc, -8.0, 0.0))), 3),
                    "is_sil": False, "is_vowel": is_v,
                    "lang": sg["lang"],
                }
                sub_phones.append(ph_obj)
                phones.append(ph_obj)
            lbl = sg["text"]
            if sg["pinyin"] and sg["lang"] == "zh":
                lbl = f"{sg['text']} ({sg['pinyin']})" if sg["text"] != sg["pinyin"] else sg["pinyin"]
            if sg["lang"] == "en":
                english_word_spans.append((sub_phones[0]["start_s"], sub_phones[-1]["end_s"], lbl))
                groups = _split_aligned_english_word(sub_phones)
            else:
                groups = [sub_phones]
            for group in groups:
                start, end = group[0]["start_s"], group[-1]["end_s"]
                label = lbl if len(groups) == 1 else "/" + "".join(p["ipa"] for p in group) + "/"
                syllables.append({
                    "label": label, "sub_label": sg["pinyin"] or sg["tone"], "lang": sg["lang"],
                    "start_s": start, "end_s": end, "dur_ms": round((end - start) * 1000.0, 1),
                    "phones": group, "is_sil": False,
                    **({"word": lbl} if sg["lang"] == "en" else {}),
                })
    return mode, alignment_error, phones, syllables, english_word_spans, align_score


def blind_decode_m33_narrow_island(
    frame_lp: np.ndarray,
    bnd_p: np.ndarray,
    sp_p: np.ndarray,
    lang_p: Optional[np.ndarray],
    vocab: Sequence[str],
    lang_names: Sequence[str],
    t_offset: int,
    hop_sec: float = 0.02,
    force_lang: Optional[str] = None,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Decode any language/singing speech island into strict narrow IPA using Vox2Align-M33."""
    t_len, v_len = frame_lp.shape
    em = frame_lp.astype(np.float64).copy()
    em[:, V2_BLANK_ID] = -1e9
    sp = np.clip(sp_p.astype(np.float64), 1e-4, 1.0 - 1e-4)
    em[:, V2_SIL_ID] += 0.65 * np.log(1.0 - sp)
    em[:, 2:] += 0.35 * np.log(sp)[:, None]
    bnd = np.clip(bnd_p[:, 0].astype(np.float64), 0.01, 0.99)
    dyn_pen = 1.05 * (1.0 - 0.80 * bnd)
    dp = np.full((t_len, v_len), -1e18, dtype=np.float64)
    bp = np.zeros((t_len, v_len), dtype=np.int32)
    dp[0] = em[0]
    for t in range(1, t_len):
        prev = dp[t - 1]
        best_i = int(np.argmax(prev))
        sw = prev[best_i] - dyn_pen[t]
        use_sw = sw > prev
        dp[t] = np.where(use_sw, sw, prev) + em[t]
        bp[t] = np.where(use_sw, best_i, np.arange(v_len, dtype=np.int32))
    path = np.zeros(t_len, dtype=np.int32)
    path[t_len - 1] = int(np.argmax(dp[t_len - 1]))
    for t in range(t_len - 1, 0, -1):
        path[t - 1] = int(bp[t, path[t]])

    segs: List[Tuple[int, int, int]] = []
    cur_p, cur_s = int(path[0]), 0
    for t in range(1, t_len):
        if int(path[t]) != cur_p:
            segs.append((cur_s, t, cur_p))
            cur_s, cur_p = t, int(path[t])
    segs.append((cur_s, t_len, cur_p))

    if force_lang:
        dom_lang = force_lang
    elif lang_p is not None and lang_p.size > 0:
        lang_mean = lang_p.mean(axis=0)
        dom_lang_idx = int(np.argmax(lang_mean[1:])) + 1 if len(lang_mean) > 1 else 0
        dom_lang = str(lang_names[dom_lang_idx]) if dom_lang_idx < len(lang_names) else "ipa"
    else:
        dom_lang = "ipa"
    vowels_ch = set("aeiouyɑæɐɒɔəɚɛɜɝɤɨɪɵøœʉʊʌɿʅʮʯɯ")

    phones: List[Dict[str, Any]] = []
    for s, e, pid in segs:
        if pid <= V2_SIL_ID or pid >= len(vocab):
            continue
        sym = str(vocab[pid])
        conf = float(np.exp(np.clip(np.mean(frame_lp[s:e, pid]), -10.0, 0.0)))
        w0, w1 = max(0, s - 1), min(t_len, s + 2)
        syl_p = float(np.max(bnd_p[w0:w1, 1])) if s > 0 else 1.0
        phones.append({
            "ipa": sym, "pid": pid,
            "start_s": round((t_offset + s) * hop_sec, 4),
            "end_s": round((t_offset + e) * hop_sec, 4),
            "dur_ms": round((e - s) * hop_sec * 1000.0, 1),
            "conf": round(conf, 3), "is_sil": False,
            "is_vowel": (sym in ALIGN_V2_VOWEL_SET) or any(ch in vowels_ch for ch in sym),
            "lang": dom_lang, "syl_onset_prob": syl_p,
        })
    if not phones:
        return [], []
    groups: List[List[Dict[str, Any]]] = [[phones[0]]]
    for ph in phones[1:]:
        if any(x["is_vowel"] for x in groups[-1]) and ph["syl_onset_prob"] >= 0.45:
            groups.append([ph])
        else:
            groups[-1].append(ph)
    merged: List[List[Dict[str, Any]]] = []
    for g in groups:
        if not any(x["is_vowel"] for x in g) and merged:
            merged[-1].extend(g)
        else:
            merged.append(g)
    syllables: List[Dict[str, Any]] = []
    for grp in merged:
        ipa_str = "[" + "".join(x["ipa"] for x in grp) + "]"
        syllables.append({
            "label": ipa_str, "sub_label": dom_lang, "lang": dom_lang,
            "start_s": grp[0]["start_s"], "end_s": grp[-1]["end_s"],
            "dur_ms": round((grp[-1]["end_s"] - grp[0]["start_s"]) * 1000.0, 1),
            "phones": grp, "is_sil": False,
        })
    return syllables, phones


def decode_blind_m33_alignment(
    frame_lp: np.ndarray,
    bnd_p: np.ndarray,
    sp_p: np.ndarray,
    *,
    vocab: Sequence[str],
    lang_names: Sequence[str] = (),
    lang_p: Optional[np.ndarray] = None,
    force_lang: Optional[str] = None,
    hop_sec: float = 0.02,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Segment speech islands and decode narrow IPA phones across the whole utterance."""
    n_f = len(sp_p)
    islands: List[Tuple[int, int]] = []
    in_isl, i0, sil_run = False, 0, 0
    for t in range(n_f):
        if sp_p[t] >= 0.38:
            if not in_isl:
                i0 = max(0, t - 1)
                in_isl = True
            sil_run = 0
        elif in_isl:
            sil_run += 1
            if sil_run >= 6:
                islands.append((i0, min(n_f, t - sil_run + 2)))
                in_isl = False
    if in_isl:
        islands.append((i0, n_f))

    syllables: List[Dict[str, Any]] = []
    phones: List[Dict[str, Any]] = []
    for ia, ib in islands:
        if ib - ia < 3:
            continue
        isl_syls, isl_phs = blind_decode_m33_narrow_island(
            frame_lp[ia:ib],
            bnd_p[ia:ib],
            sp_p[ia:ib],
            lang_p[ia:ib] if lang_p is not None else None,
            vocab,
            lang_names,
            t_offset=ia,
            hop_sec=hop_sec,
            force_lang=force_lang,
        )
        syllables.extend(isl_syls)
        phones.extend(isl_phs)
    return syllables, phones


def decode_browser_joint(
    wave,
    text,
    lang,
    frame_logits,
    ctc_logits,
    boundary_logits,
    speech_logits,
    *,
    alignment_mode: Optional[str] = None,
):
    """Decode actual joint ONNX output and export the desktop guided/blind response shape."""
    speech = _sigmoid(speech_logits.reshape(-1))
    text_clean = unicodedata.normalize('NFKC', text or '').replace('’', "'").strip()
    frame_lp = _log_softmax(frame_logits)
    bnd_p = _sigmoid(boundary_logits)
    is_m33 = int(frame_logits.shape[-1]) > len(ALIGN_VOCAB_V2)

    changes = np.flatnonzero(np.diff(speech >= 0.42)) + 1
    edges = [0, *changes.tolist(), len(speech)]
    speech_spans = [(a * 0.02, b * 0.02, 'speech' if speech[a] >= 0.42 else 'sil')
                    for a, b in zip(edges, edges[1:])]

    if lang == 'ipa' or alignment_mode == 'blind' or (alignment_mode is None and not text_clean):
        vpack = _load_m33_align_vocab() if is_m33 else None
        vocab = vpack[0] if vpack is not None else ALIGN_VOCAB_V2
        syllables, phones = decode_blind_m33_alignment(
            frame_lp,
            bnd_p,
            speech,
            vocab=vocab,
            force_lang='ipa' if lang == 'ipa' else None,
        )
        if not phones:
            return {'alignmentError': {'code': 'no_speech', 'hint': '模型未检测到可识别的语音音素，请检查录音与音量'}}
        return {'alignment': {
            'mode': 'blind',
            'model': 'Vox2Align-Lite v2' if is_m33 else 'Vox2Tract-Lite',
            'model_version': 'm33' if is_m33 else 'joint-v4',
            'model_step': None if is_m33 else 10000,
            'phones': phones,
            'syllables': syllables,
            'align_score': 0.0,
            'textgrid': _export_praat_textgrid(
                len(speech) * 0.02, syllables, phones, speech_spans=speech_spans,
            ),
        }}

    mode, error, phones, syllables, words, score = decode_guided_alignment(
        wave,
        text_clean,
        lang,
        frame_lp,
        _log_softmax(ctc_logits),
        bnd_p,
        speech,
        strict=True,
    )
    if error:
        return {'alignmentError': error}
    if mode != 'guided':
        return {'alignmentError': {'code': 'alignment_failed', 'hint': '模型未返回引导对齐结果'}}
    return {'alignment': {
        'mode': 'guided',
        'model': 'Vox2Align-Lite v2' if is_m33 else 'Vox2Tract-Lite',
        'model_version': 'm33' if is_m33 else 'joint-v4',
        'model_step': None if is_m33 else 10000,
        'phones': phones, 'syllables': syllables, 'align_score': round(score, 3),
        'textgrid': _export_praat_textgrid(len(speech) * 0.02, syllables, phones, speech_spans=speech_spans,
                                          english_word_spans=words),
    }}
