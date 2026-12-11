"""Build the offline Seoul-M33 strict narrow-IPA Korean pronunciation dictionary.

Reads the CC BY 4.0 Montreal Forced Aligner Korean dictionary v2.0.0a
(`korean_mfa.dict`, SHA-256 verified), extracts pure-Hangul headwords together
with lexical tensification / n-insertion signals encoded in the MFA lexicon,
repairs known upstream MFA conversion artifacts (post-obstruent fake aspiration,
broad vowel/liquid symbols, `β/ɸ` glottal quirks), and outputs syllable-aligned
Seoul Corpus M33 strict narrow-IPA shards into:

    public/vocal-tract/assets/ko-mfa-v2/
      0.tsv.gz .. f.tsv.gz
      manifest.json

Every emitted phone is verified against `vox2align_m33_vocab.json` and
`canonical_m33_poses_narrow.json` (Seoul Korean M33 training manifold):
  - Vowels: `ɐ` (ㅏ), `ʌ` (ㅓ), `o` (ㅗ), `u` (ㅜ), `ɯ` (ㅡ), `i` (ㅣ), `e̞` (ㅐ/ㅔ),
    split glides `j / w / ɰ` (no phonemic length `ː`).
  - Stops & affricates: voiceless plain (`p/t/k/tɕ`, covering word-initial lenis and
    fortis without U+0348 diacritic), aspirated (`pʰ/tʰ/kʰ/tɕʰ`), intervocalic/post-sonorant
    lenis voicing (`b/d/ɡ/dʑ`), and unreleased 7-coda neutralization (`p̚/t̚/k̚`).
  - Fricatives & sonorants: `s`, palatalized `ɕ` before `i/j/wi`,
    `h / ɦ / hʷ / ç`, `m / n / ɲ / ŋ`, flap `ɾ` vs coda/geminate `l`.

Row format (TSV, 16 hex shards by `ord(word[0]) % 16`):
    surface_hangul \t syllabified_narrow_ipa [\t alt_ipa ...]

License notes:
  - Source wordlist & lexical signals: Korean MFA dictionary v2.0.0a (CC BY 4.0)
  - Phonological & idiom rules reference: Korean Standard Pronunciation Regulations
    (표준발음법) and Kyubyong/g2pK (Apache-2.0)
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import gzip
from hashlib import sha256
import json
from pathlib import Path
import re
import urllib.request
from typing import Dict, List, Optional, Sequence, Set, Tuple

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUT = REPO_ROOT / "public" / "vocal-tract" / "assets" / "ko-mfa-v2"
VOCAB_PATH = REPO_ROOT / "engine" / "model_bundle" / "models" / "Vox2Align-Lite" / "vox2align_m33_vocab.json"
POSES_PATH = REPO_ROOT / "engine" / "model_bundle" / "models" / "IPA2Tract-Lite" / "canonical_m33_poses_narrow.json"

MFA_KO_V2_URL = (
    "https://github.com/MontrealCorpusTools/mfa-models/releases/download/"
    "dictionary-korean_mfa-v2.0.0a/korean_mfa.dict"
)
MFA_KO_V2_SHA256 = "87a47af163535d3430792a4fcaa4c74404e2cd25c80e565409115357d5f387da"

HANGUL_ONLY_RE = re.compile(r"^[\uac00-\ud7a3]+$")

L_LIST = tuple("ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ")
V_LIST = tuple("ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ")
T_LIST = ("",) + tuple("ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ")

L_IDX = {ch: i for i, ch in enumerate(L_LIST)}
V_IDX = {ch: i for i, ch in enumerate(V_LIST)}
T_IDX = {ch: i for i, ch in enumerate(T_LIST)}

LENIS_TO_FORTIS = {"ㄱ": "ㄲ", "ㄷ": "ㄸ", "ㅂ": "ㅃ", "ㅅ": "ㅆ", "ㅈ": "ㅉ"}

# Standard Korean Pronunciation Regulations (표준발음법) & Apache-2.0 g2pK idioms/exceptions
# where orthography alone cannot predict lexical tensification, n-insertion, or stem behavior.
LEXICAL_WORD_OVERRIDES: Dict[str, str] = {
    # g2pK idioms.txt: Sino-Korean n-assimilation of ㄹ
    "의견란": "의견난", "임진란": "임진난", "생산량": "생산냥", "결단력": "결딴녁",
    "공권력": "공꿘녁", "동원령": "동원녕", "상견례": "상견녜", "횡단로": "횡단노",
    "이원론": "이원논", "입원료": "이붠뇨", "구근류": "구근뉴",
    # g2pK idioms.txt: ㄹ + ㄷ/ㅅ/ㅈ Sino-Korean tensification
    "갈등": "갈뜽", "발동": "발똥", "절도": "절또", "말살": "말쌀",
    "불소": "불쏘", "일시": "일씨", "갈증": "갈쯩", "물질": "물찔",
    "발전": "발쩐", "몰상식": "몰쌍식", "불세출": "불쎄출",
    "발생": "발쌩", "필수": "필쑤", "결심": "결씸", "결정": "결쩡",
    "절대": "절때", "일정": "일쩡", "실제": "실쩨", "실수": "실쑤",
    "질서": "질써", "활동": "활똥", "열심": "열씸", "열심히": "열씨미",
    # g2pK idioms.txt: compound tensification
    "문고리": "문꼬리", "눈동자": "눈똥자", "신바람": "신빠람", "산새": "산쌔",
    "손재주": "손째주", "길가": "길까", "물동이": "물똥이", "발바닥": "발빠닥",
    "굴속": "굴쏙", "술잔": "술짠", "바람결": "바람껼", "그믐달": "그믐딸",
    "아침밥": "아침빱", "잠자리": "잠짜리", "강가": "강까", "초승달": "초승딸",
    "등불": "등뿔", "창살": "창쌀", "강줄기": "강쭐기",
    # High-frequency Sino-Korean & compound lexical tensifications (표준국어대사전)
    "성격": "성껵", "효과": "효꽈", "교과": "교꽈", "교과서": "교꽈서",
    "문법": "문뻡", "문자": "문짜", "한자": "한짜", "사건": "사껀",
    "조건": "조껀", "김밥": "김빱", "비빔밥": "비빔빱", "초밥": "초빱",
    "손등": "손뜽", "산불": "산뿔", "물고기": "물꼬기", "인기": "인끼",
    "여권": "여꿘", "인권": "인꿘", "정권": "정꿘", "주권": "주꿘",
    "눈빛": "눈삗", "불빛": "불삗", "별빛": "별삗", "달빛": "달삗",
    "햇빛": "해삗",
    # g2pK idioms.txt: n-insertion compounds
    "솜이불": "솜니불", "홑이불": "혼니불", "막일": "망닐", "삯일": "상닐",
    "맨입": "맨닙", "꽃잎": "꼰닙", "내복약": "내봉냑", "색연필": "생년필",
    "직행열차": "지캥녈차", "늑막염": "능망념", "콩엿": "콩녇", "담요": "담뇨",
    "눈요기": "눈뇨기", "영업용": "영엄뇽", "식용유": "시굥뉴", "국민윤리": "궁민뉼리",
    "밤윳": "밤뉻", "이죽이죽": "이중니죽", "야금야금": "야금냐금", "검열": "검녈",
    "욜랑욜랑": "욜랑뇰랑", "금융": "금늉", "들일": "들릴", "솔잎": "솔립",
    "설익다": "설릭따", "물약": "물략", "불여우": "불려우", "서울역": "서울력",
    "물엿": "물렫", "휘발유": "휘발류", "유들유들": "유들류들", "한일": "한닐",
    "옷입다": "온닙따", "서른여섯": "서른녀섣", "먹은엿": "머근녇", "할일": "할릴",
    "잘입다": "잘립따", "스물여섯": "스물려섣", "먹을엿": "머글렫", "송별연": "송벼련",
    "한여름": "한녀름", "나뭇잎": "나문닙", "깻잎": "깬닙", "베갯잇": "베갠닏",
    "도리깻열": "도리깬녈", "뒷윷": "뒨뉻",
    # g2pK idioms.txt: sai-siot compounds
    "냇가": "내까", "샛길": "새낄", "빨랫돌": "빨래똘", "콧등": "코뜽",
    "깃발": "기빨", "대팻밥": "대패빱", "햇살": "해쌀", "뱃속": "배쏙",
    "뱃전": "배쩐", "고갯짓": "고개찓", "콧날": "콘날", "아랫니": "아랜니",
    "툇마루": "퇸마루", "뱃머리": "밴머리",
    # g2pK idioms.txt: ㄹ-ending tensifications
    "할걸": "할껄", "할밖에": "할빠께", "할세라": "할쎄라", "할수록": "할쑤록",
    "할지라도": "할찌라도", "할지언정": "할찌언정", "할진대": "할찐대",
    # Everyday high-frequency irregulars
    "맛있다": "마싣따", "맛있어": "마시써", "맛있어요": "마시써요", "맛있는": "마신는",
    "멋있다": "머싣따", "멋있어": "머시써", "멋있어요": "머시써요", "멋있는": "머신는",
    "앉다": "안따", "앉고": "안꼬", "앉지": "안찌", "앉게": "안께",
    "얹다": "언따", "얹고": "언꼬", "얹지": "언찌",
    "닮다": "담따", "닮고": "담꼬", "닮지": "담찌",
    "젊다": "점따", "젊고": "점꼬", "젊지": "점찌",
    "삶다": "삼따", "삶고": "삼꼬", "삶지": "삼찌",
    "굶다": "굼따", "굶고": "굼꼬", "굶지": "굼찌",
    "넓다": "널따", "넓고": "널꼬", "넓지": "널찌",
    "신다": "신따", "신고": "신꼬", "안다": "안따", "안고": "안꼬",
    "감다": "감따", "감고": "감꼬", "남다": "남따", "남고": "남꼬",
    "넘다": "넘따", "넘고": "넘꼬", "심다": "심따", "심고": "심꼬",
    "삼다": "삼따", "삼고": "삼꼬",
    "읽고": "일꼬", "읽게": "일께", "읽거나": "일꺼나",
    "맑고": "말꼬", "맑게": "말께", "밝고": "발꼬", "밝게": "발께",
    "늙고": "늘꼬", "늙게": "늘께", "붉고": "불꼬", "굵고": "굴꼬",
    "여덟": "여덜", "시월": "시월", "유월": "유월",
}

# Essential conversational & phonetic-demo Hangul words to ensure presence even if absent in MFA v2.0.0a.
EXTRA_CORE_WORDS: Tuple[str, ...] = (
    "안녕하세요", "감사합니다", "고맙습니다", "고마워요", "죄송합니다", "미안해요",
    "사랑해요", "사랑합니다", "반갑습니다", "괜찮아", "괜찮아요", "좋아요", "좋아해요",
    "맛있어요", "멋있어요", "어디예요", "뭐예요", "이름이", "제이름은", "압구정",
    "서울역", "한여름", "나뭇잎", "깻잎", "꽃잎", "아침밥", "김밥", "비빔밥",
    "손등", "산불", "십만", "냇가", "뱃속", "성격", "효과", "교과서",
    "발생", "필수", "갈등", "발전", "문자", "한자", "문법", "사건", "조건",
    "학교", "학생", "한국어", "대한민국", "서울", "한글", "발음", "음성학",
)

# Sub-word stems that reliably keep lexical pronunciation when inflected (e.g. 성격이 -> 성껵이 -> 성껴기)
PREFIX_STEM_OVERRIDES: Tuple[Tuple[str, str], ...] = (
    ("결단력", "결딴녁"), ("공권력", "공꿘녁"), ("동원령", "동원녕"),
    ("상견례", "상견녜"), ("횡단로", "횡단노"), ("이원론", "이원논"),
    ("입원료", "이붠뇨"), ("구근류", "구근뉴"), ("의견란", "의견난"),
    ("임진란", "임진난"), ("생산량", "생산냥"), ("몰상식", "몰쌍식"),
    ("불세출", "불쎄출"), ("교과서", "교꽈서"), ("비빔밥", "비빔빱"),
    ("아침밥", "아침빱"), ("물고기", "물꼬기"), ("손재주", "손째주"),
    ("발바닥", "발빠닥"), ("눈동자", "눈똥자"), ("신바람", "신빠람"),
    ("초승달", "초승딸"), ("그믐달", "그믐딸"), ("바람결", "바람껼"),
    ("강줄기", "강쭐기"), ("서울역", "서울력"), ("나뭇잎", "나문닙"),
    ("한여름", "한녀름"), ("색연필", "생년필"), ("직행열차", "지캥녈차"),
    ("휘발유", "휘발류"), ("식용유", "시굥뉴"), ("영업용", "영엄뇽"),
    ("맛있", "마싣"), ("멋있", "머싣"), ("열심히", "열씨미"),
    ("갈등", "갈뜽"), ("발동", "발똥"), ("발생", "발쌩"), ("발전", "발쩐"),
    ("갈증", "갈쯩"), ("물질", "물찔"), ("결심", "결씸"), ("결정", "결쩡"),
    ("절대", "절때"), ("실수", "실쑤"), ("필수", "필쑤"), ("질서", "질써"),
    ("활동", "활똥"), ("성격", "성껵"), ("효과", "효꽈"), ("문법", "문뻡"),
    ("문자", "문짜"), ("한자", "한짜"), ("사건", "사껀"), ("조건", "조껀"),
    ("김밥", "김빱"), ("꽃잎", "꼰닙"), ("깻잎", "깬닙"), ("금융", "금늉"),
    ("검열", "검녈"), ("담요", "담뇨"), ("막일", "망닐"), ("맨입", "맨닙"),
    ("할일", "할릴"), ("솔잎", "솔립"), ("물약", "물략"), ("콧날", "콘날"),
    ("콧등", "코뜽"), ("햇살", "해쌀"), ("뱃속", "배쏙"), ("깃발", "기빨"),
    ("냇가", "내까"), ("샛길", "새낄"), ("아랫니", "아랜니"), ("뱃머리", "밴머리"),
    ("할수록", "할쑤록"), ("할지라도", "할찌라도"), ("할지언정", "할찌언정"),
    ("할밖에", "할빠께"), ("할걸", "할껄"),
)


def decompose_word(word: str) -> List[List[str]]:
    """Decompose a pure Hangul word into `[[L, V, T], ...]`."""
    out: List[List[str]] = []
    for ch in word:
        code = ord(ch) - 0xAC00
        out.append([L_LIST[code // 588], V_LIST[(code % 588) // 28], T_LIST[code % 28]])
    return out


def compose_syllable(l: str, v: str, t: str) -> str:
    return chr(0xAC00 + L_IDX[l] * 588 + V_IDX[v] * 28 + T_IDX[t])


def compose_word(syls: Sequence[Sequence[str]]) -> str:
    return "".join(compose_syllable(s[0], s[1], s[2]) for s in syls)


# MFA v2.0.0a phonetic token classes used to detect verified lexical tensification
MFA_VOWEL_BASES = set("ɐʌouɨieɛ")
MFA_SONORANT_CODAS = {"m", "n", "ɲ", "ŋ", "ɭ", "ʎ", "ɾ"}
MFA_VOICELESS_FORTIS_MARKERS = {
    "ㄱ": {"k", "k͈"},
    "ㄷ": {"t", "t͈"},
    "ㅂ": {"p", "p͈"},
    "ㅅ": {"s", "s͈", "ɕ͈"},
    "ㅈ": {"tɕ", "tɕ͈"},
}
MFA_LENIS_VOICED_MARKERS = {
    "ㄱ": {"ɡ"},
    "ㄷ": {"d"},
    "ㅂ": {"b"},
    "ㅅ": {"sʰ", "ɕʰ"},
    "ㅈ": {"dʑ"},
}
MFA_FORTIS_SET = {"k", "k͈", "t", "t͈", "p", "p͈", "s", "s͈", "ɕ͈", "tɕ", "tɕ͈"}


def _is_mfa_vowel(tok: str) -> bool:
    return bool(tok) and tok[0] in MFA_VOWEL_BASES


def extract_mfa_lexical_tensification_indices(word: str, mfa_phones: Sequence[str]) -> Set[int]:
    """Extract syllable indices (>0) where MFA v2.0.0a explicitly marks lexical tensification.

    In MFA Korean v2.0.0a, intervocalic / post-sonorant lenis stops & affricates are
    systematically voiced (`ɡ, d, b, dʑ`) and lenis `ㅅ` is aspirated (`sʰ, ɕʰ`).
    When MFA instead writes plain voiceless `k, t, p, tɕ, s` or fortis `s͈/ɕ͈` after a
    vowel or sonorant coda (for orthographic lenis `ㄱ, ㄷ, ㅂ, ㅅ, ㅈ`), it encodes genuine
    Standard Korean lexical tensification (e.g. 성격, 교과서, 인기, 결정, 실수, 질서, 김밥, 물고기).
    """
    syls = decompose_word(word)
    n = len(syls)
    if n < 2:
        return set()

    # Locate vowel-nucleus token positions in MFA phone list; only align when 1:1 with Hangul syllables.
    v_pos = [idx for idx, p in enumerate(mfa_phones) if _is_mfa_vowel(p)]
    if len(v_pos) != n:
        return set()

    # High-precision lexical tensification contexts (filters out upstream MFA voicing dropouts
    # on ordinary words such as `반갑습니다`, `가구가`, `반대`, `사병`):
    #   1. Rule 26: Sino-Korean `ㄹ` coda + `{ㄷ, ㅅ, ㅈ}` (e.g. 결정, 결심, 갈등, 실수, 질서, 일상)
    #   2. Explicit MFA fortis diacritic (`k͈/t͈/p͈/tɕ͈/s͈/ɕ͈`) after vowel/sonorant (e.g. 출신, 걸신)
    #   3. Productive Sino-Korean / compound tensifying morphemes (`권/법/성/격/증/건/밥/빛/불`, `ㄹ+거/것/걸/게/결`)
    explicit_fortis_tokens = {"k͈", "t͈", "p͈", "tɕ͈", "s͈", "ɕ͈"}
    sonorant_morphemes = {"권", "법", "성", "격", "증", "건", "밥", "빛", "불"}
    vowel_morphemes = {"권", "법", "건"}
    rl_k_morphemes = {"거", "것", "걸", "게", "결"}

    tensified: Set[int] = set()
    for i in range(1, n):
        prev_t = syls[i - 1][2]
        cur_l = syls[i][0]
        # Only check lexical tensification after vowel or sonorant coda (obstruent codas are handled by rule)
        if prev_t not in ("", "ㄴ", "ㄹ", "ㅁ", "ㅇ"):
            continue
        if cur_l not in LENIS_TO_FORTIS:
            continue
        # Skip `신고` ambiguity or cases where onset is preceded by glide inside same syllable
        between = list(mfa_phones[v_pos[i - 1] + 1 : v_pos[i]])
        # Strip trailing glide (j/w/ɰ/ɥ) belonging to syllable i's vowel nucleus
        while between and between[-1] in ("j", "w", "ɰ", "ɥ"):
            between.pop()
        if not between:
            continue
        onset_tok = between[-1]
        left_tok = between[-2] if len(between) >= 2 else mfa_phones[v_pos[i - 1]]
        left_is_sonorant_or_vowel = _is_mfa_vowel(left_tok) or (left_tok in MFA_SONORANT_CODAS)
        if not left_is_sonorant_or_vowel:
            continue
        if onset_tok not in MFA_VOICELESS_FORTIS_MARKERS[cur_l]:
            continue
        cur_ch = word[i]
        is_rl_dsj = prev_t == "ㄹ" and cur_l in ("ㄷ", "ㅅ", "ㅈ")
        is_explicit_fortis = onset_tok in explicit_fortis_tokens
        is_known_morpheme = (
            (prev_t in ("ㄴ", "ㅁ", "ㅇ", "ㄹ") and cur_ch in sonorant_morphemes)
            or (prev_t == "" and cur_ch in vowel_morphemes)
            or (prev_t == "ㄹ" and cur_ch in rl_k_morphemes)
        )
        if is_rl_dsj or is_explicit_fortis or is_known_morpheme:
            tensified.add(i)
    return tensified


def extract_mfa_n_insertion_indices(word: str, mfa_phones: Sequence[str]) -> Set[int]:
    """Detect syllable indices (>0) where MFA encodes `ㄴ`-insertion before `이/야/여/요/유`."""
    syls = decompose_word(word)
    n = len(syls)
    if n < 2:
        return set()
    v_pos = [idx for idx, p in enumerate(mfa_phones) if _is_mfa_vowel(p)]
    if len(v_pos) != n:
        return set()
    inserted: Set[int] = set()
    for i in range(1, n):
        if syls[i - 1][2] == "" or syls[i][0] != "ㅇ" or syls[i][1] not in ("ㅣ", "ㅑ", "ㅕ", "ㅛ", "ㅠ"):
            continue
        between = list(mfa_phones[v_pos[i - 1] + 1 : v_pos[i]])
        while between and between[-1] in ("j", "w", "ɰ", "ɥ"):
            between.pop()
        # If there are two nasals/liquids (e.g. `n ɲ`, `n n`, `m ɲ`, `ŋ ɲ`, `ɭ ɭ`, `ʎ ʎ`) instead of single liaison consonant
        if len(between) >= 2 and between[-1] in ("n", "ɲ", "ɭ", "ʎ"):
            inserted.add(i)
    return inserted


def apply_korean_phonology_hangul(
    word: str,
    *,
    tensify_indices: Optional[Set[int]] = None,
    n_insert_indices: Optional[Set[int]] = None,
) -> List[List[str]]:
    """Apply Korean Standard Pronunciation Regulations (표준발음법) on Hangul Jamo.

    Returns a 1:1 list of pronounced `[L, V, T]` syllables with exact same length as `word`.
    """
    # Step 0a: Exact lexical overrides
    if word in LEXICAL_WORD_OVERRIDES:
        work = LEXICAL_WORD_OVERRIDES[word]
        syls = decompose_word(work)
        use_mfa_hints = False
    else:
        work = word
        # Step 0b: Prefix/stem lexical overrides when length is preserved
        for src_stem, dst_stem in PREFIX_STEM_OVERRIDES:
            if len(src_stem) == len(dst_stem) and src_stem in work:
                work = work.replace(src_stem, dst_stem)
        syls = decompose_word(work)
        use_mfa_hints = True

    n = len(syls)

    # Step 0c: Apply verified lexical `ㄴ`-insertion & tensification hints from MFA v2.0.0a
    if use_mfa_hints and n_insert_indices:
        for i in n_insert_indices:
            if 0 < i < n and syls[i][0] == "ㅇ" and syls[i - 1][2] != "":
                syls[i][0] = "ㄴ"
    if use_mfa_hints and tensify_indices:
        for i in tensify_indices:
            if 0 < i < n and syls[i][0] in LENIS_TO_FORTIS:
                # Never overwrite if already coalescing with ㅎ
                if syls[i - 1][2] not in ("ㅎ", "ㄶ", "ㅀ"):
                    syls[i][0] = LENIS_TO_FORTIS[syls[i][0]]

    # Step 0d: Stem-specific `밟-` / `넓죽/넓둥` (Rule 10.1)
    for i in range(n):
        if syls[i][0] == "ㅂ" and syls[i][1] == "ㅏ" and syls[i][2] == "ㄼ":
            nxt_l = syls[i + 1][0] if i + 1 < n else ""
            if nxt_l not in ("ㅇ", "ㅎ"):
                syls[i][2] = "ㅂ"
        elif syls[i][0] == "ㄴ" and syls[i][1] == "ㅓ" and syls[i][2] == "ㄼ" and i + 1 < n:
            if syls[i + 1][0] in ("ㅈ", "ㅉ", "ㄷ", "ㄸ") and syls[i + 1][1] == "ㅜ":
                syls[i][2] = "ㅂ"

    # Step 1: Vowel simplification (Rules 5.1 - 5.4, Seoul speech)
    for i in range(n):
        l, v, _t = syls[i]
        # Rule 5.1: 져/쪄/쳐 -> 저/쩌/처
        if l in ("ㅈ", "ㅉ", "ㅊ") and v == "ㅕ":
            syls[i][1] = "ㅓ"
        elif l in ("ㅈ", "ㅉ", "ㅊ") and v == "ㅑ":
            syls[i][1] = "ㅏ"
        # Rule 5.2: ㅖ after consonants other than ㅇ/ㄹ -> ㅔ (colloquial & standard Seoul)
        elif v == "ㅖ" and l not in ("ㅇ", "ㄹ"):
            syls[i][1] = "ㅔ"
        # Rule 5.3: consonant + ㅢ -> ㅣ (희망, 무늬, 띄어)
        elif v == "ㅢ" and l != "ㅇ":
            syls[i][1] = "ㅣ"
        # Rule 5.4.1: non-initial 의 -> 이 (민주주의, 회의)
        elif v == "ㅢ" and l == "ㅇ" and i > 0:
            syls[i][1] = "ㅣ"

    # Step 2: Palatalization (구개음화, Rule 17)
    for i in range(n - 1):
        t = syls[i][2]
        nl, nv = syls[i + 1][0], syls[i + 1][1]
        if nl == "ㅇ" and nv in ("ㅣ", "ㅕ"):
            if t == "ㄷ":
                syls[i][2] = ""
                syls[i + 1][0] = "ㅈ"
                if nv == "ㅕ":
                    syls[i + 1][1] = "ㅓ"
            elif t == "ㅌ":
                syls[i][2] = ""
                syls[i + 1][0] = "ㅊ"
                if nv == "ㅕ":
                    syls[i + 1][1] = "ㅓ"
            elif t == "ㄾ":
                syls[i][2] = "ㄹ"
                syls[i + 1][0] = "ㅊ"
                if nv == "ㅕ":
                    syls[i + 1][1] = "ㅓ"
        elif nl == "ㅎ" and nv in ("ㅣ", "ㅕ") and t == "ㄷ":
            syls[i][2] = ""
            syls[i + 1][0] = "ㅊ"
            if nv == "ㅕ":
                syls[i + 1][1] = "ㅓ"

    # Step 3: ㅎ deletion before vowel (Rule 12.4) & Liaison (연음, Rules 13-14)
    SINGLE_LIAISON = {
        "ㄱ": "ㄱ", "ㄲ": "ㄲ", "ㄴ": "ㄴ", "ㄷ": "ㄷ", "ㄹ": "ㄹ", "ㅁ": "ㅁ",
        "ㅂ": "ㅂ", "ㅅ": "ㅅ", "ㅆ": "ㅆ", "ㅈ": "ㅈ", "ㅊ": "ㅊ", "ㅋ": "ㅋ",
        "ㅌ": "ㅌ", "ㅍ": "ㅍ",
    }
    DOUBLE_LIAISON = {
        "ㄳ": ("ㄱ", "ㅆ"), "ㄵ": ("ㄴ", "ㅈ"), "ㄺ": ("ㄹ", "ㄱ"), "ㄻ": ("ㄹ", "ㅁ"),
        "ㄼ": ("ㄹ", "ㅂ"), "ㄽ": ("ㄹ", "ㅆ"), "ㄾ": ("ㄹ", "ㅌ"), "ㄿ": ("ㄹ", "ㅍ"),
        "ㅄ": ("ㅂ", "ㅆ"),
    }
    for i in range(n - 1):
        t = syls[i][2]
        if not t or syls[i + 1][0] != "ㅇ":
            continue
        if t == "ㅎ":
            syls[i][2] = ""
        elif t == "ㄶ":
            syls[i][2] = ""
            syls[i + 1][0] = "ㄴ"
        elif t == "ㅀ":
            syls[i][2] = ""
            syls[i + 1][0] = "ㄹ"
        elif t in SINGLE_LIAISON:
            syls[i][2] = ""
            syls[i + 1][0] = SINGLE_LIAISON[t]
        elif t in DOUBLE_LIAISON:
            keep_t, move_l = DOUBLE_LIAISON[t]
            syls[i][2] = keep_t
            syls[i + 1][0] = move_l

    # Step 4: ㅎ Aspiration Coalescence (거센소리되기, Rule 12)
    for i in range(n - 1):
        t = syls[i][2]
        nl = syls[i + 1][0]
        if nl == "ㅎ":
            if t in ("ㄱ", "ㄲ", "ㅋ", "ㄳ"):
                syls[i][2] = ""
                syls[i + 1][0] = "ㅋ"
            elif t == "ㄺ":
                syls[i][2] = "ㄹ"
                syls[i + 1][0] = "ㅋ"
            elif t in ("ㄷ", "ㅌ", "ㅅ", "ㅆ"):
                syls[i][2] = ""
                syls[i + 1][0] = "ㅌ"
            elif t in ("ㅈ", "ㅊ"):
                syls[i][2] = ""
                syls[i + 1][0] = "ㅊ"
            elif t == "ㄵ":
                syls[i][2] = "ㄴ"
                syls[i + 1][0] = "ㅊ"
            elif t in ("ㅂ", "ㅍ", "ㅄ"):
                syls[i][2] = ""
                syls[i + 1][0] = "ㅍ"
            elif t in ("ㄼ", "ㄿ"):
                syls[i][2] = "ㄹ"
                syls[i + 1][0] = "ㅍ"
        elif t in ("ㅎ", "ㄶ", "ㅀ"):
            rem = "" if t == "ㅎ" else ("ㄴ" if t == "ㄶ" else "ㄹ")
            if nl == "ㄱ":
                syls[i][2] = rem
                syls[i + 1][0] = "ㅋ"
            elif nl == "ㄷ":
                syls[i][2] = rem
                syls[i + 1][0] = "ㅌ"
            elif nl == "ㅈ":
                syls[i][2] = rem
                syls[i + 1][0] = "ㅊ"
            elif nl == "ㅅ":
                syls[i][2] = rem
                syls[i + 1][0] = "ㅆ"
            elif nl == "ㄴ" and t == "ㅎ":
                syls[i][2] = "ㄴ"

    # Step 5: Coda Neutralization & Double-Coda Reduction (Rules 9-11)
    CODA_NEUTRALIZE = {
        "ㄲ": "ㄱ", "ㅋ": "ㄱ", "ㄳ": "ㄱ", "ㄺ": "ㄱ",
        "ㅅ": "ㄷ", "ㅆ": "ㄷ", "ㅈ": "ㄷ", "ㅊ": "ㄷ", "ㅌ": "ㄷ", "ㅎ": "ㄷ",
        "ㅍ": "ㅂ", "ㅄ": "ㅂ", "ㄿ": "ㅂ",
        "ㄵ": "ㄴ", "ㄶ": "ㄴ",
        "ㄻ": "ㅁ",
        "ㄼ": "ㄹ", "ㄽ": "ㄹ", "ㄾ": "ㄹ", "ㅀ": "ㄹ",
    }
    for i in range(n):
        t = syls[i][2]
        if t in CODA_NEUTRALIZE:
            # Rule 11.1: ㄺ before ㄱ in verb stems (already handled above for common stems;
            # keep standard ㄱ for nouns like 닭고기 -> 닥꼬기)
            syls[i][2] = CODA_NEUTRALIZE[t]

    # Step 6: Nasalization & Liquidization (비음화 & 유음화, Rules 18-20)
    for i in range(n - 1):
        t = syls[i][2]
        nl = syls[i + 1][0]
        # Rule 19: {ㄱ, ㄷ, ㅂ, ㅁ, ㅇ} + ㄹ -> ㄹ becomes ㄴ (then Rule 18 applies)
        if nl == "ㄹ" and t in ("ㄱ", "ㄷ", "ㅂ", "ㅁ", "ㅇ"):
            syls[i + 1][0] = "ㄴ"
            nl = "ㄴ"
        # Rule 18: obstruent + {ㄴ, ㅁ} -> homorganic nasal
        if nl in ("ㄴ", "ㅁ"):
            if t == "ㄱ":
                syls[i][2] = "ㅇ"
            elif t == "ㄷ":
                syls[i][2] = "ㄴ"
            elif t == "ㅂ":
                syls[i][2] = "ㅁ"
        # Rule 20: Liquidization (ㄴ + ㄹ -> ㄹ + ㄹ, ㄹ + ㄴ -> ㄹ + ㄹ)
        t = syls[i][2]
        nl = syls[i + 1][0]
        if t == "ㄴ" and nl == "ㄹ":
            syls[i][2] = "ㄹ"
        elif t == "ㄹ" and nl == "ㄴ":
            syls[i + 1][0] = "ㄹ"

    # Step 7: Post-Obstruent Tensification (경음화, Rule 23)
    for i in range(n - 1):
        if syls[i][2] in ("ㄱ", "ㄷ", "ㅂ") and syls[i + 1][0] in LENIS_TO_FORTIS:
            syls[i + 1][0] = LENIS_TO_FORTIS[syls[i + 1][0]]

    # Final vowel check after palatalization/coalescence (e.g., 갇혀 -> 가처)
    for i in range(n):
        if syls[i][0] in ("ㅈ", "ㅉ", "ㅊ") and syls[i][1] == "ㅕ":
            syls[i][1] = "ㅓ"

    return syls


# Exact Seoul Corpus M33 strict narrow-IPA vowel map (split glides)
SEOUL_M33_VOWEL: Dict[str, Tuple[str, ...]] = {
    "ㅏ": ("ɐ",),
    "ㅐ": ("e̞",),
    "ㅑ": ("j", "ɐ"),
    "ㅒ": ("j", "e̞"),
    "ㅓ": ("ʌ",),
    "ㅔ": ("e̞",),
    "ㅕ": ("j", "ʌ"),
    "ㅖ": ("j", "e̞"),
    "ㅗ": ("o",),
    "ㅘ": ("w", "ɐ"),
    "ㅙ": ("w", "e̞"),
    "ㅚ": ("w", "e̞"),
    "ㅛ": ("j", "o"),
    "ㅜ": ("u",),
    "ㅝ": ("w", "ʌ"),
    "ㅞ": ("w", "e̞"),
    "ㅟ": ("w", "i"),
    "ㅠ": ("j", "u"),
    "ㅡ": ("ɯ",),
    "ㅢ": ("ɰ", "i"),
    "ㅣ": ("i",),
}

SEOUL_M33_CODA: Dict[str, str] = {
    "": "",
    "ㄱ": "k̚",
    "ㄷ": "t̚",
    "ㅂ": "p̚",
    "ㄴ": "n",
    "ㅁ": "m",
    "ㅇ": "ŋ",
    "ㄹ": "l",
}

VOICED_LEFT_PHONES = frozenset({"ɐ", "ʌ", "o", "u", "ɯ", "i", "e̞", "m", "n", "ɲ", "ŋ", "l", "ɾ"})


def hangul_syls_to_seoul_m33_ipa(syls: Sequence[Sequence[str]], *, prev_phone: str = "") -> List[str]:
    """Convert pronounced Hangul `[L, V, T]` syllables into exact Seoul Corpus M33 strict narrow IPA.

    Returns one concatenated IPA syllable string per Hangul syllable (1:1 alignment),
    ready to be space-joined as e.g. `ɐn ɲjʌŋ ɦɐ se̞ jo`.
    """
    out_syls: List[str] = []
    left = prev_phone

    for l, v, t in syls:
        v_phones = SEOUL_M33_VOWEL[v]
        is_palatal_v = v_phones[0] in ("i", "j")
        is_palatal_sib_v = is_palatal_v or v_phones == ("w", "i")
        is_rounded_v = v_phones[0] in ("u", "o", "w")
        voiced_left = left in VOICED_LEFT_PHONES

        onset = ""
        if l == "ㅇ":
            onset = ""
        elif l == "ㄱ":
            onset = "ɡ" if voiced_left else "k"
        elif l == "ㄲ":
            onset = "k"
        elif l == "ㅋ":
            onset = "kʰ"
        elif l == "ㄷ":
            onset = "d" if voiced_left else "t"
        elif l == "ㄸ":
            onset = "t"
        elif l == "ㅌ":
            onset = "tʰ"
        elif l == "ㅂ":
            onset = "b" if voiced_left else "p"
        elif l == "ㅃ":
            onset = "p"
        elif l == "ㅍ":
            onset = "pʰ"
        elif l == "ㅈ":
            onset = "dʑ" if voiced_left else "tɕ"
        elif l == "ㅉ":
            onset = "tɕ"
        elif l == "ㅊ":
            onset = "tɕʰ"
        elif l == "ㅅ":
            onset = "ɕ" if is_palatal_sib_v else "s"
        elif l == "ㅆ":
            onset = "ɕ" if is_palatal_sib_v else "s"
        elif l == "ㄴ":
            # Matches `rules_clean.py` `ko_fix_nn_wi_no_palatal`: palatalize ONLY before i/j, never before wi!
            onset = "ɲ" if is_palatal_v else "n"
        elif l == "ㅁ":
            onset = "m"
        elif l == "ㄹ":
            onset = "l" if left == "l" else "ɾ"
        elif l == "ㅎ":
            if is_rounded_v:
                onset = "hʷ"
            elif is_palatal_v:
                onset = "ç"
            elif voiced_left:
                onset = "ɦ"
            else:
                onset = "h"

        coda = SEOUL_M33_CODA.get(t, "")
        phones: List[str] = []
        if onset:
            phones.append(onset)
        phones.extend(v_phones)
        if coda:
            phones.append(coda)

        out_syls.append("".join(phones))
        left = phones[-1]

    return out_syls


def word_to_seoul_m33_ipa(
    word: str,
    *,
    mfa_phones: Optional[Sequence[str]] = None,
) -> Tuple[str, List[str]]:
    """Convert one Hangul word to space-separated Seoul M33 strict narrow IPA + flat phone list."""
    tensify = extract_mfa_lexical_tensification_indices(word, mfa_phones) if mfa_phones else None
    n_ins = extract_mfa_n_insertion_indices(word, mfa_phones) if mfa_phones else None
    syls = apply_korean_phonology_hangul(word, tensify_indices=tensify, n_insert_indices=n_ins)
    ipa_syls = hangul_syls_to_seoul_m33_ipa(syls)

    # Also compute flat phone sequence for strict vocab verification
    flat_phones: List[str] = []
    left = ""
    for l, v, t in syls:
        v_phones = SEOUL_M33_VOWEL[v]
        is_palatal_v = v_phones[0] in ("i", "j")
        is_palatal_sib_v = is_palatal_v or v_phones == ("w", "i")
        is_rounded_v = v_phones[0] in ("u", "o", "w")
        voiced_left = left in VOICED_LEFT_PHONES
        onset = ""
        if l == "ㄱ": onset = "ɡ" if voiced_left else "k"
        elif l == "ㄲ": onset = "k"
        elif l == "ㅋ": onset = "kʰ"
        elif l == "ㄷ": onset = "d" if voiced_left else "t"
        elif l == "ㄸ": onset = "t"
        elif l == "ㅌ": onset = "tʰ"
        elif l == "ㅂ": onset = "b" if voiced_left else "p"
        elif l == "ㅃ": onset = "p"
        elif l == "ㅍ": onset = "pʰ"
        elif l == "ㅈ": onset = "dʑ" if voiced_left else "tɕ"
        elif l == "ㅉ": onset = "tɕ"
        elif l == "ㅊ": onset = "tɕʰ"
        elif l == "ㅅ": onset = "ɕ" if is_palatal_sib_v else "s"
        elif l == "ㅆ": onset = "ɕ" if is_palatal_sib_v else "s"
        elif l == "ㄴ": onset = "ɲ" if is_palatal_v else "n"
        elif l == "ㅁ": onset = "m"
        elif l == "ㄹ": onset = "l" if left == "l" else "ɾ"
        elif l == "ㅎ":
            if is_rounded_v: onset = "hʷ"
            elif is_palatal_v: onset = "ç"
            elif voiced_left: onset = "ɦ"
            else: onset = "h"
        coda = SEOUL_M33_CODA.get(t, "")
        if onset: flat_phones.append(onset)
        flat_phones.extend(v_phones)
        if coda: flat_phones.append(coda)
        left = flat_phones[-1]

    return " ".join(ipa_syls), flat_phones


def ensure_source_file(source: Optional[Path]) -> Path:
    if source and source.is_file():
        return source
    cache_dir = REPO_ROOT / ".cache"
    cache_dir.mkdir(parents=True, exist_ok=True)
    target = cache_dir / "korean_mfa_v2.0.0a.dict"
    if not target.is_file():
        print(f"Downloading Korean MFA dictionary v2.0.0a -> {target} ...")
        req = urllib.request.Request(MFA_KO_V2_URL, headers={"User-Agent": "VoxFigura"})
        data = urllib.request.urlopen(req, timeout=60).read()
        target.write_bytes(data)
    return target


def build_dictionary(source_path: Path, out_dir: Path) -> dict:
    raw_bytes = source_path.read_bytes()
    actual_sha = sha256(raw_bytes).hexdigest()
    if actual_sha != MFA_KO_V2_SHA256:
        raise RuntimeError(
            f"Source SHA-256 mismatch: expected {MFA_KO_V2_SHA256}, got {actual_sha}"
        )

    vocab_set = set(json.loads(VOCAB_PATH.read_text(encoding="utf-8"))["vocab"])
    poses_set = set(json.loads(POSES_PATH.read_text(encoding="utf-8"))["poses_norm"].keys())

    # Group MFA rows by pure-Hangul word, sorting variants by descending pronunciation probability
    mfa_by_word: Dict[str, List[Tuple[float, List[str]]]] = defaultdict(list)
    total_source_rows = 0
    for line in raw_bytes.decode("utf-8").splitlines():
        if not line.strip():
            continue
        total_source_rows += 1
        parts = line.split("\t")
        if len(parts) < 2:
            continue
        word = parts[0].strip()
        if not HANGUL_ONLY_RE.match(word) or len(word) > 32:
            continue
        prob = 1.0
        if len(parts) >= 3:
            try:
                prob = float(parts[1])
            except ValueError:
                prob = 1.0
        phones = parts[-1].strip().split()
        if not phones or "spn" in phones or "sil" in phones:
            continue
        mfa_by_word[word].append((prob, phones))

    entries: Dict[str, List[str]] = {}
    phone_counter: Counter[str] = Counter()
    lexical_tensification_hits = 0
    n_insertion_hits = 0
    invalid_phones: Set[str] = set()

    for word, variants in sorted(mfa_by_word.items()):
        variants.sort(key=lambda item: -item[0])
        readings: List[str] = []
        for _prob, mfa_phones in variants:
            t_idx = extract_mfa_lexical_tensification_indices(word, mfa_phones)
            n_idx = extract_mfa_n_insertion_indices(word, mfa_phones)
            if t_idx:
                lexical_tensification_hits += 1
            if n_idx:
                n_insertion_hits += 1
            ipa_str, flat = word_to_seoul_m33_ipa(word, mfa_phones=mfa_phones)
            for p in flat:
                phone_counter[p] += 1
                if p not in vocab_set or p not in poses_set:
                    invalid_phones.add(p)
            if ipa_str not in readings:
                readings.append(ipa_str)
        if readings:
            entries[word] = readings

    # Add curated core everyday words + override dictionary keys if absent from MFA
    extra_added = 0
    for word in sorted(set(EXTRA_CORE_WORDS) | set(LEXICAL_WORD_OVERRIDES.keys())):
        if not HANGUL_ONLY_RE.match(word):
            continue
        if word in entries:
            continue
        ipa_str, flat = word_to_seoul_m33_ipa(word)
        for p in flat:
            phone_counter[p] += 1
            if p not in vocab_set or p not in poses_set:
                invalid_phones.add(p)
        entries[word] = [ipa_str]
        extra_added += 1

    if invalid_phones:
        raise RuntimeError(f"Found phones outside M33 252 vocab/poses: {sorted(invalid_phones)}")

    # Partition into 16 hex shards by `ord(word[0]) % 16`
    shards: List[List[str]] = [[] for _ in range(16)]
    total_variants = 0
    for word in sorted(entries.keys()):
        readings = entries[word]
        total_variants += len(readings)
        shards[ord(word[0]) % 16].append("\t".join([word, *readings]))

    out_dir.mkdir(parents=True, exist_ok=True)
    files_meta: Dict[str, dict] = {}
    total_bytes = 0
    for idx in range(16):
        fname = f"{idx:x}.tsv.gz"
        payload = ("\n".join(shards[idx]) + "\n").encode("utf-8")
        gz_bytes = gzip.compress(payload, compresslevel=9, mtime=0)
        (out_dir / fname).write_bytes(gz_bytes)
        total_bytes += len(gz_bytes)
        files_meta[fname] = {
            "bytes": len(gz_bytes),
            "entries": len(shards[idx]),
            "sha256": sha256(gz_bytes).hexdigest(),
        }

    manifest = {
        "version": "2.0.0a-seoul-m33",
        "sourceUrl": MFA_KO_V2_URL,
        "sourceSha256": MFA_KO_V2_SHA256,
        "license": "CC BY 4.0",
        "licenseFile": "public/licenses/korean-mfa-cc-by-4.0.txt",
        "rulesReference": "Korean Standard Pronunciation Regulations (표준발음법) & Kyubyong/g2pK (Apache-2.0)",
        "narrowProfile": "VoxFigura Core 1.0.0 (M33) Seoul Corpus 252-vocab strict narrow IPA",
        "sourceRows": total_source_rows,
        "headwords": len(entries),
        "variants": total_variants,
        "extraCoreHeadwords": extra_added,
        "lexicalTensificationHits": lexical_tensification_hits,
        "nInsertionHits": n_insertion_hits,
        "uniquePhones": sorted(phone_counter.keys()),
        "totalCompressedBytes": total_bytes,
        "files": files_meta,
    }
    (out_dir / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=None, help="Path to korean_mfa.dict v2.0.0a")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="Output shard directory")
    args = parser.parse_args()

    src = ensure_source_file(args.source)
    manifest = build_dictionary(src, args.out)
    print(
        f"Built {manifest['headwords']} headwords ({manifest['variants']} variants, "
        f"{len(manifest['uniquePhones'])} strict M33 phones) -> {args.out} "
        f"({manifest['totalCompressedBytes'] / 1024:.1f} KiB)"
    )
    print("Unique phones:", manifest["uniquePhones"])


if __name__ == "__main__":
    main()
