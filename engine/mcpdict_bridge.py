"""Zero-bundled local read-only bridge for user-provided osfans/MCPDict APK/SQLite databases."""
from __future__ import annotations

from collections import deque
import contextlib
import gzip
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
import threading
import time
import unicodedata
from urllib.parse import quote
import zipfile
from typing import Any


CLEANER_VERSION = 4
APK_DB_MEMBER = "assets/databases/mcpdict.db"
MAX_APK_DB_UNCOMPRESSED_BYTES = 1_500_000_000  # 1.5 GB anti-zip-bomb cap
SQLITE_MAGIC = b"SQLite format 3\x00"
ZIP_MAGICS = (b"PK\x03\x04", b"PK\x05\x06")
ALLOWED_EXTENSIONS = {".apk", ".db", ".sqlite", ".sqlite3"}

NON_IPA_INFO_RE = re.compile(
    r"漢字|字典|字書|康熙|說文|漢大|匯纂|集韻|反切|音韻地位|地位|"
    r"倉頡|五筆|鄭碼|四角|筆畫|總筆畫|異體|檢字|兩分|山人|部件|"
    r"拼音|羅馬字|注音|粵拼|台羅|教羅|白話字|平話字|假名|諺文|國語字|喃字|八思巴"
)
NON_SINITIC_OR_ORTHO_PART_RE = re.compile(
    r"域外|現代標準漢語|现代标准汉语|普通話|普通话|國語|国语|日語|日语|"
    r"朝鮮|朝鲜|韓國|韩国|越南|吳音|漢音|唐音|慣用音|中世韓"
)
IPA_EXEMPT_NAME_RE = re.compile(r"\bIPA\b|國際音標|国际音标", re.I)
HISTORICAL_INFO_RE = re.compile(
    r"歷史音|历史音|上古|中古|近代|切韻|切韵|廣韻|广韵|韻圖|韵图|韻書|韵书|"
    r"中原音韻|中原音韵|中唐|盛唐|北宋|蒙古字韻|蒙古字韵|洪武正韻|老國音|老国音|"
    r"西儒耳目資|西儒耳目资|1792宜興|1792宜兴|鄭張上古|郑张上古|白[－\-—]?沙上古"
)

GY_PACKED_SLOTS: tuple[tuple[int, str, str, str, str], ...] = (
    # (slot_index, name, shortName, duplicateBuiltinId, duplicateKind)
    (4, "廣韻 · 高本漢擬音", "高本漢", "builtin:ltc-karlgren", "exact"),
    (5, "廣韻 · 王力（1957）擬音", "王力1957", "builtin:ltc-wangli", "exact"),
    (6, "廣韻 · 王力（1985）擬音", "王力1985", "", ""),
    (7, "廣韻 · 李榮擬音", "李榮", "", ""),
    (8, "廣韻 · 邵榮芬擬音", "邵榮芬", "", ""),
    (9, "廣韻 · 蒲立本擬音", "蒲立本", "", ""),
    (10, "廣韻 · 鄭張尚芳擬音", "鄭張中古", "builtin:ltc-zhengzhang", "exact"),
    (11, "廣韻 · 潘悟雲（2000）擬音", "潘悟雲2000", "", ""),
    (12, "廣韻 · 潘悟雲（2013）擬音", "潘悟雲2013", "", ""),
    (13, "廣韻 · 潘悟雲（2023）擬音", "潘悟雲2023", "builtin:ltc-panwuyun", "exact"),
    (14, "廣韻字表 · unt（2026 切韻擬音 RTR）", "unt切韻RTR", "builtin:ltc-unt", "exact"),
    (15, "廣韻字表 · unt（2026 切韻擬音 ATR）", "unt切韻ATR", "", ""),
    (16, "廣韻字表 · unt（2023 切韻通俗擬音）", "unt通俗", "", ""),
    (17, "廣韻 · msoeg 擬音", "msoeg", "builtin:ltc-msoeg", "exact"),
)

ZT_PACKED_SLOTS: tuple[tuple[int, str, str, str, str], ...] = (
    (0, "中唐（韻圖）· unt 擬音", "中唐unt", "builtin:ltc-mid-tang", "exact"),
    (1, "中唐（韻圖）· 辛克擬音", "中唐辛克", "", ""),
)

ZYYY_PACKED_SLOTS: tuple[tuple[int, str, str, str, str], ...] = (
    (0, "中原音韻 · 楊耐思擬音", "中原楊耐思", "", ""),
    (1, "中原音韻 · 寧繼福擬音", "中原寧繼福", "", ""),
    (2, "中原音韻 · 薛鳳生（音位）", "中原薛鳳生", "", ""),
    (3, "中原音韻 · unt（音位）", "中原unt音位", "", ""),
    (4, "中原音韻 · unt 擬音", "中原unt", "builtin:ltc-zhongyuan", "exact"),
)

GY_FOUR_TONE_CHAO = {"平": "˧", "上": "˧˥", "去": "˥˩", "入": "˧"}
ZYYY_DEFAULT_TONES: dict[str, tuple[str, str]] = {
    "1": ("33", "阴平"),
    "2": ("35", "阳平"),
    "3": ("214", "上声"),
    "4": ("51", "去声"),
}
ZT_DEFAULT_TONES: dict[str, tuple[str, str]] = {
    "1": ("33", "平声"),
    "2": ("35", "上声"),
    "3": ("51", "去声"),
    "4": ("33", "入声"),
}

BUILTIN_HISTORICAL_DUPLICATE_RULES: tuple[tuple[re.Pattern[str], str, str], ...] = (
    (re.compile(r"鄭張上古|郑张上古|^SG$"), "builtin:ltc-zhengzhang-oc", "upgrade"),
    (re.compile(r"白[－\-—]?沙上古|白一平"), "builtin:ltc-sagart2019-oc", "upgrade"),
    (re.compile(r"老國音|老国音"), "builtin:ltc-onp", "exact"),
    (re.compile(r"盛唐|平水韻"), "builtin:ltc-high-tang", "exact"),
    (re.compile(r"北宋|聲音唱和"), "builtin:ltc-n-song", "exact"),
    (re.compile(r"蒙古字韻"), "builtin:ltc-mongol", "exact"),
    (re.compile(r"pboc|nulll", re.I), "builtin:ltc-pboc", "exact"),
    (re.compile(r"許思萊.*上古|\bocm\b", re.I), "builtin:ltc-schuessler-oc", "exact"),
    (re.compile(r"(?:許思萊.*(?:東漢|後漢)|\blhan\b)", re.I), "builtin:ltc-schuessler-lhan", "exact"),
    (re.compile(r"王力上古"), "builtin:ltc-wangli-oc", "exact"),
    (re.compile(r"李方桂"), "builtin:ltc-lifangkuei-oc", "exact"),
    (re.compile(r"古韻實用|polyhedron", re.I), "builtin:ltc-polyhedron", "exact"),
)

BUILTIN_DIALECT_DUPLICATE_RULES: tuple[tuple[re.Pattern[str], str, str], ...] = (
    (re.compile(r"^(?:臺北|台北)(?:話|话)?$"), "builtin:dia-nan-tw", "complementary"),
    (re.compile(r"^(?:梅縣|梅县)(?:話|话)?$"), "builtin:dia-hak-mh", "complementary"),
    (re.compile(r"^(?:成都)(?:話|话)?$"), "builtin:dia-cmn-cd", "complementary"),
    (re.compile(r"^(?:上海)(?:閒話|闲话|話|话)?$"), "builtin:dia-wuu-sh", "complementary"),
)

MAX_DOWNLOAD_SCAN_DEPTH = 3
MAX_DOWNLOAD_SCAN_DIRS = 200
MAX_DOWNLOAD_SCAN_FILES = 80
MAX_DOWNLOAD_CANDIDATES = 10
HTML_TAG_RE = re.compile(r"<[^>]+>")

STANDALONE_HISTORICAL_KEYS = {
    "廣韻", "GY", "中唐", "ZT", "中原音韻", "ZYYY", "鄭張上古", "SG",
    "白－沙上古", "白沙上古", "BA", "老國音", "西儒耳目資", "1792宜興",
}

VARIANT_TAG_LABELS = {
    "=": "文读",
    "\\": "口语",
    "-": "白读",
    "/": "书面",
    "+": "又读",
    "*": "俗读",
    "@": "训读",
    "?": "存疑",
}
VARIANT_CODE_TO_TAG = {
    "=": "wen",
    "-": "bai",
    "\\": "colloquial",
    "/": "written",
    "+": "alt",
    "*": "vulgar",
    "@": "xundu",
    "?": "uncertain",
}
VARIANT_PRIORITY = {
    "": 0,
    "-": 1,
    "\\": 1,
    "=": 1,
    "/": 2,
    "+": 3,
    "*": 4,
    "@": 5,
    "?": 6,
}

_TECH_NOTE_PREFIX_RE = re.compile(r"^(?:原式|原调值|原調值|多调值|多調值|连读|連讀|未定义调类|未定義調類|变调|變調|又音)[:：]")
_PURE_TONE_NOTE_RE = re.compile(r"^(?:[阴陰阳陽]?[平上去入][声聲]?|轻声|輕聲|调值|調值)$")
_NOTE_SPLIT_RE = re.compile(r"[,，、;；·\s/]+")
_SINGLE_CHAR_NOTE_TAG = {
    "文": "wen",
    "白": "bai",
    "老": "old",
    "旧": "old",
    "舊": "old",
    "新": "new",
    "又": "alt",
    "俗": "vulgar",
    "训": "xundu",
    "訓": "xundu",
    "口": "colloquial",
    "书": "written",
    "書": "written",
}
_TWO_CHAR_COMBO_TAGS: dict[str, tuple[str, ...]] = {
    "老文": ("old", "wen"),
    "老白": ("old", "bai"),
    "新文": ("new", "wen"),
    "新白": ("new", "bai"),
    "旧文": ("old", "wen"),
    "舊文": ("old", "wen"),
    "旧白": ("old", "bai"),
    "舊白": ("old", "bai"),
    "文老": ("wen", "old"),
    "白老": ("bai", "old"),
    "文新": ("wen", "new"),
    "白新": ("bai", "new"),
    "文旧": ("wen", "old"),
    "文舊": ("wen", "old"),
    "白旧": ("bai", "old"),
    "白舊": ("bai", "old"),
    "又文": ("alt", "wen"),
    "又白": ("alt", "bai"),
    "文又": ("wen", "alt"),
    "白又": ("bai", "alt"),
    "老又": ("old", "alt"),
    "新又": ("new", "alt"),
    "俗白": ("vulgar", "bai"),
    "白俗": ("bai", "vulgar"),
    "老俗": ("old", "vulgar"),
    "次文": ("wen",),
    "次白": ("bai",),
    "古文": ("old", "wen"),
    "今文": ("new", "wen"),
    "古白": ("old", "bai"),
    "今白": ("new", "bai"),
}
_MULTI_CHAR_NOTE_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"文[读讀音]|[读讀][书書]音|文言音?"), "wen"),
    (re.compile(r"白[读讀音]|[话話]音|白[话話]音?"), "bai"),
    (re.compile(r"老派|老[读讀音]|旧派|舊派|旧[读讀音]|舊[读讀音]|古[读讀音]|[传傳][统統][读讀音]"), "old"),
    (re.compile(r"新派|新[读讀音]|青派|青年[读讀音]?|少派"), "new"),
    (re.compile(r"又[读讀音]|亦[读讀音]|或[读讀音]"), "alt"),
    (re.compile(r"俗[读讀音]"), "vulgar"),
    (re.compile(r"[训訓][读讀音]"), "xundu"),
    (re.compile(r"口[语語]音?"), "colloquial"),
    (re.compile(r"[书書]面[语語音]?"), "written"),
    (re.compile(r"存疑|待考"), "uncertain"),
)
_PURE_MULTI_LAYER_SEG_RE = re.compile(
    r"^(?:老派|新派|旧派|舊派|青派|青年|少派|[传傳][统統]|文[读讀音]?|白[读讀音]?|[读讀][书書]音|[话話]音|"
    r"老[读讀音]?|新[读讀音]?|旧[读讀音]?|舊[读讀音]?|古[读讀音]|又[读讀音]?|亦[读讀音]|或[读讀音]|"
    r"俗[读讀音]?|[训訓][读讀音]?|口[语語]音?|[书書]面[语語音]?|存疑|待考|次文|次白)+$"
)


def extract_reading_tags_from_note(raw_note: str) -> tuple[list[str], str]:
    """1:1 mirror of `extractReadingTagsFromNote` in `src/data/reading-layer-filter.ts`."""
    text = (raw_note or "").strip()
    if not text:
        return [], ""
    tags: list[str] = []
    kept: list[str] = []

    def _add(tag: str) -> None:
        if tag and tag not in tags:
            tags.append(tag)

    for seg in (s.strip() for s in _NOTE_SPLIT_RE.split(text)):
        if not seg:
            continue
        if _TECH_NOTE_PREFIX_RE.match(seg) or _PURE_TONE_NOTE_RE.match(seg):
            continue
        single = _SINGLE_CHAR_NOTE_TAG.get(seg)
        if single:
            _add(single)
            continue
        combo = _TWO_CHAR_COMBO_TAGS.get(seg)
        if combo:
            for t in combo:
                _add(t)
            continue
        matched = False
        for pat, tag in _MULTI_CHAR_NOTE_PATTERNS:
            if pat.search(seg):
                _add(tag)
                matched = True
        if matched and _PURE_MULTI_LAYER_SEG_RE.match(seg):
            continue
        kept.append(seg)

    gloss = " · ".join(kept)[:40].strip()
    return tags, gloss

CHAO_MAP = {"1": "˩", "2": "˨", "3": "˧", "4": "˦", "5": "˥"}
SUPER_CHAO_MAP = {"¹": "˩", "²": "˨", "³": "˧", "⁴": "˦", "⁵": "˥"}
CHAO_CHARS = set("˩˨˧˦˥⁰")
PINYIN_DIGRAM_RE = re.compile(r"(?:^|[^a-z])(?:zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw]?(?:iang|uang|iong|ang|eng|ing|ong|iao|uai|uei|ian|uan|uen))(?:$|[^a-z])", re.I)
ROMANIZATION_DIGRAM_RE = re.compile(
    r"(?:^|[^a-z])(?:zh|ch|sh|tsh|gw|kw|jyu?|ph|th|kh|[bpmfdtnlgkhjqxrzcsyw]?(?:iang|uang|iong|ang|eng|ing|ong|iao|uai|uei|ian|uan|uen))"
    r"|(?:ng|aa|oe|eo|oo)(?=[0-9a-z=\\/*+@?-]|$)",
    re.I,
)
ASCII_ONLY_READING_RE = re.compile(r"^[a-z0-9\s,'\-./=\\+*?@]+$", re.I)
IPA_EXCLUSIVE_RE = re.compile(r"[ŋɕʂʐʑɲɳȵɴɬɮɸβθðɣχʁħʕɦʔɿʅʮʯᴀᴇɔɛɤœøæɑɒʌəɜɞɨʉɯʊɪʏɓɗɠʄʛʰʱʷʲˠˤ˞̩̍̚]")
HAN_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\U00020000-\U0003347f]")
NON_IPA_SCRIPT_RE = re.compile(r"[\u3040-\u30ff\u3100-\u312f\uac00-\ud7af\u1100-\u11ff\u0110\u0111\u01a0\u01a1\u01af\u01b0\u1ea0-\u1ebb\u1ebe-\u1ef7]")
SUPER_GLIDE_MAP = {"\u1d58": "ʷ", "\u2071": "ʲ", "\u02b8": "ᶣ"}
SUPER_GLIDE_POST_VOWEL_MAP = {"\u1d58": "u̯", "\u2071": "i̯", "\u02b8": "y̯"}
HOMOGLYPH_MAP = str.maketrans({"g": "ɡ", "ǝ": "ə", "ɂ": "ʔ", "ş": "ʂ", "ł": "ɬ"})
UNREGISTERED_SUPER_RE = re.compile(r"[ᶻᵛᶾᶡᶽˢᶿˣᶠᶴᶹᵑᵐᵇᵊⱼᶶᵃᵉᵒᵋᵓ]")
SOLE_SUPER_VOWEL_MAP = {"ᵃ": "a", "ᵉ": "e", "ᵒ": "o", "ᵋ": "ɛ", "ᵓ": "ɔ"}
VOWEL_CHAR_CLASS = r"aeiouɑɔəɛɪʊɯʌæøœyɿʅʮʯɨʉɜɞɐɒɘɵɶɤᴀᴇɚɝ"
HAS_ORDINARY_VOWEL_RE = re.compile(f"[{VOWEL_CHAR_CLASS}]")
POST_VOWEL_SUPER_GLIDE_RE = re.compile(f"([{VOWEL_CHAR_CLASS}][\u0300-\u036fːˑ]*)([\u1d58\u2071\u02b8])")
VOWEL_SUPER_NASAL_RE = re.compile(f"([{VOWEL_CHAR_CLASS}][\u0300-\u036fːˑ]*)ⁿ")
VOWEL_SUPER_VELAR_NASAL_RE = re.compile(f"([{VOWEL_CHAR_CLASS}][\u0300-\u036fːˑ]*)ᵑ")
SYLL_DOT_RE = re.compile(r"([mnŋlv])syll\.")
MURMUR_STOP_RE = re.compile(r"([pbtdʈɖcɟkɡqɢʦʣʧʤʨʥ]|d͡?[zʑʐʒ]|t͡?[sɕʂʃ])ɦ")
STOP_FINAL_RE = re.compile(r"([ptkq])(?=$|[˩˨˧˦˥⁰]+$)")
OUTER_PAREN_RE = re.compile(r"(\{[^}]*\}|\([^)]*\)|（[^）]*）|\[[^\]]*\]|〚[^〛]*〛)")
PURE_CHAO_PAREN_RE = re.compile(r"^[(\（]([1-5˩˨˧˦˥⁰\-~/]+)[)\）]$")
TONE_CHARS_TAIL_RE = re.compile(r"([˩˨˧˦˥⁰]+)$")
TRAILING_VARIANT_RE = re.compile(r"([=\\/\+\*\?@-]+)$")
TRAILING_TONE_RUN_RE = re.compile(r"(\d+[a-z]?)$", re.I)
SUPERSCRIPT_DIGITS_RE = re.compile(r"[¹²³⁴⁵]+")
WHITESPACE_ONLY_RE = re.compile(r"\s+")
ASCII_DIGIT_OR_CTRL_RE = re.compile(r"[0-9\x00-\x1f]")
VALID_IPA_LETTER_RE = re.compile(r"[a-zA-Zæøœɐɑɒɓɔɕɖɗɘəɚɛɜɞɟɠɡɢɣɤɥɦɧɨɩɪɫɬɭɮɯɰɱɲɳɴɵɶɷɸɹɺɻɼɽɾʀʁʂʃʄʅʆʇʈʉʊʋʌʍʎʏʐʑʒʓʔʕʘʙʛʜʝʞʟʠʡʢʣʤʥʦʧʨʩʪʫɿʮʯᴀᴇŋçðθβχȵȶȡ]")
_OC_FIRST_VOWEL_RE = re.compile(r"[aeiouɑɔəɛɪʊɯʌæøœy]")
_BAISHA_N_PREFIX_RE = re.compile(r"(?:^|\b)N-?")


def _default_cache_dir() -> Path:
    env_dir = (os.environ.get("VOCALCUT_LEXICON_CACHE_DIR") or "").strip()
    if env_dir:
        return Path(env_dir).expanduser()
    repo_root = Path(__file__).resolve().parents[1]
    return repo_root / ".cache" / "external-lexicons" / "mcpdict"


def _strip_quotes(raw: str) -> str:
    s = (raw or "").strip()
    if len(s) >= 2 and ((s[0] == '"' and s[-1] == '"') or (s[0] == "'" and s[-1] == "'")):
        return s[1:-1].strip()
    return s


def _validate_local_file_path(raw_path: str) -> Path:
    cleaned = _strip_quotes(raw_path)
    if not cleaned:
        raise ValueError("请提供本地 MCPDict.APK 或 mcpdict.db 文件路径")
    if any(ord(c) < 32 for c in cleaned):
        raise ValueError("文件路径包含非法控制字符")
    if cleaned.startswith("\\\\") or cleaned.startswith("//"):
        raise ValueError("安全限制：拒绝网络共享 UNC 路径，请使用本机磁盘文件")
    p = Path(cleaned).expanduser()
    if not p.is_absolute():
        raise ValueError("请提供完整的本机绝对路径")
    if p.is_symlink():
        raise ValueError("安全限制：不支持符号链接文件")
    try:
        resolved = p.resolve(strict=True)
    except FileNotFoundError:
        raise FileNotFoundError(f"找不到文件：{p}")
    resolved_str = str(resolved)
    if resolved_str.startswith("\\\\") or resolved_str.startswith("//") or resolved.drive.startswith("\\\\"):
        raise ValueError("安全限制：拒绝网络共享 UNC 路径，请使用本机磁盘文件")
    if resolved.suffix.lower() not in ALLOWED_EXTENSIONS:
        raise ValueError("仅支持 .apk、.db、.sqlite、.sqlite3 本地文件")
    if not resolved.is_file():
        raise ValueError("目标路径不是普通文件")
    return resolved


def _read_magic(path: Path, n: int = 16) -> bytes:
    with path.open("rb") as f:
        return f.read(n)


def _sqlite_ro_uri(path: Path) -> str:
    posix = path.resolve().as_posix()
    if not posix.startswith("/"):
        posix = "/" + posix
    return f"file:{quote(posix, safe='/:')}?mode=ro&immutable=1"


def _verify_mcpdict_candidate(path: Path) -> str | None:
    """Strictly read-only verify whether `path` is a valid MCPDict APK or SQLite DB."""
    try:
        if path.is_symlink() or not path.is_file():
            return None
        ext = path.suffix.lower()
        if ext not in ALLOWED_EXTENSIONS:
            return None
        if ext == ".apk":
            if _read_magic(path, 4) not in ZIP_MAGICS:
                return None
            with zipfile.ZipFile(path, "r") as zf:
                return "apk" if APK_DB_MEMBER in zf.namelist() else None
        if _read_magic(path, 16) != SQLITE_MAGIC:
            return None
        conn = sqlite3.connect(_sqlite_ro_uri(path), uri=True)
        try:
            conn.execute("PRAGMA query_only = ON")
            row = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type IN ('table', 'view') AND name = 'info' LIMIT 1"
            ).fetchone()
            return "db" if row is not None else None
        finally:
            conn.close()
    except Exception:
        return None


def _parse_tones_json(raw_tones: Any) -> dict[str, tuple[str, str]]:
    """Return mapping tone_key -> (tone_value, tone_name)."""
    if not raw_tones:
        return {}
    if isinstance(raw_tones, str):
        try:
            data = json.loads(raw_tones)
        except Exception:
            return {}
    elif isinstance(raw_tones, dict):
        data = raw_tones
    else:
        return {}
    out: dict[str, tuple[str, str]] = {}
    if not isinstance(data, dict):
        return out
    for k, v in data.items():
        key = str(k).strip().lower()
        if not key:
            continue
        if isinstance(v, (list, tuple)) and len(v) >= 1:
            val = str(v[0] or "").strip()
            name = str(v[3] or "").strip() if len(v) >= 4 else ""
            out[key] = (val, name)
        elif isinstance(v, str):
            out[key] = (v.strip(), "")
    return out


_MC_YINYANG_NAME_TONES: tuple[tuple[str, str], ...] = (
    ("陰平", "44"), ("阴平", "44"),
    ("陽平", "22"), ("阳平", "22"),
    ("陰上", "35"), ("阴上", "35"),
    ("陽上", "13"), ("阳上", "13"),
    ("陰去", "51"), ("阴去", "51"),
    ("陽去", "31"), ("阳去", "31"),
    ("陰入", "4"), ("阴入", "4"),
    ("陽入", "2"), ("阳入", "2"),
)
_MC_FOUR_NAME_TONES: tuple[tuple[str, str], ...] = (
    ("平", "33"), ("上", "35"), ("去", "51"), ("入", "3"),
)


def _fill_historical_empty_tones(
    tones_map: dict[str, tuple[str, str]],
    profile: str,
) -> dict[str, tuple[str, str]]:
    """Fill empty tone values in historical `info.聲調` dicts semantically by tone name, then key."""
    if profile == "zyyy":
        if not tones_map:
            return dict(ZYYY_DEFAULT_TONES)
        filled: dict[str, tuple[str, str]] = {}
        for k, (val, name) in tones_map.items():
            if val:
                filled[k] = (val, name)
                continue
            resolved = ""
            if "陰平" in name or "阴平" in name:
                resolved = "33"
            elif "陽" in name or "阳" in name:
                resolved = "35"
            elif "上" in name:
                resolved = "214"
            elif "去" in name:
                resolved = "51"
            elif "入" in name:
                resolved = "33"
            if not resolved and k in ZYYY_DEFAULT_TONES:
                resolved, fallback_name = ZYYY_DEFAULT_TONES[k]
                name = name or fallback_name
            filled[k] = (resolved, name)
        return filled

    #profile == "mc" (Middle Chinese / Tang / Song / Mongol etc.)
    if not tones_map:
        return dict(ZT_DEFAULT_TONES)
    has_yinyang = any(("陰" in n or "陽" in n or "阴" in n or "阳" in n) for _, n in tones_map.values() if n)
    filled = {}
    for k, (val, name) in tones_map.items():
        if val:
            filled[k] = (val, name)
            continue
        resolved = ""
        if name:
            if has_yinyang:
                for token, bar in _MC_YINYANG_NAME_TONES:
                    if token in name:
                        resolved = bar
                        break
            if not resolved:
                for token, bar in _MC_FOUR_NAME_TONES:
                    if token in name:
                        resolved = bar
                        break
        if not resolved and k in ZT_DEFAULT_TONES:
            resolved, fallback_name = ZT_DEFAULT_TONES[k]
            name = name or fallback_name
        filled[k] = (resolved, name)
    return filled


def _digits_to_chao(raw_val: str) -> tuple[str, bool]:
    """Convert tone digits (1..5, 0, 6) into Chao tone bars; returns (chao, clamped_6).

    Standalone `"0"` maps to neutral tone `"⁰"`; mid-contour `"0"` (e.g. `3204`, `034`, `104`)
    marks an ultra-low / glottalized dip and maps to low `"˩"` so it never warps to mid level 3.
    """
    trimmed = raw_val.strip()
    if trimmed == "0":
        return "⁰", False
    clamped = False
    out: list[str] = []
    for ch in trimmed:
        if ch in CHAO_MAP:
            out.append(CHAO_MAP[ch])
        elif ch == "0":
            out.append("˩")
        elif ch == "6":
            out.append("˥")
            clamped = True
        elif ch in CHAO_CHARS:
            out.append(ch)
    return "".join(out), clamped


def _normalize_homoglyphs(text: str) -> str:
    return text.translate(HOMOGLYPH_MAP).replace("ǳ", "dz")


def _apply_vowel_nasal_super(body: str) -> str:
    def _repl(match: re.Match[str]) -> str:
        seg = match.group(1)
        if "\u0303" in unicodedata.normalize("NFD", seg):
            return seg
        return unicodedata.normalize("NFC", seg + "\u0303")
    body = VOWEL_SUPER_NASAL_RE.sub(_repl, body)
    body = VOWEL_SUPER_VELAR_NASAL_RE.sub(r"\1ŋ", body)
    return body


def _apply_super_glides(body: str) -> str:
    body = POST_VOWEL_SUPER_GLIDE_RE.sub(
        lambda m: m.group(1) + SUPER_GLIDE_POST_VOWEL_MAP.get(m.group(2), m.group(2)),
        body,
    )
    for sup_ch, glide_ch in SUPER_GLIDE_MAP.items():
        body = body.replace(sup_ch, glide_ch)
    return body


def _strip_or_promote_unregistered_supers(body: str) -> str:
    if not UNREGISTERED_SUPER_RE.search(body):
        return body
    if not HAS_ORDINARY_VOWEL_RE.search(body):
        for sup_v, full_v in SOLE_SUPER_VOWEL_MAP.items():
            if sup_v in body:
                body = body.replace(sup_v, full_v, 1)
                break
    return UNREGISTERED_SUPER_RE.sub("", body)


def _is_valid_synth_ipa(ipa: str) -> bool:
    if not ipa:
        return False
    if HAN_RE.search(ipa) or NON_IPA_SCRIPT_RE.search(ipa):
        return False
    if ASCII_DIGIT_OR_CTRL_RE.search(ipa):
        return False
    if any(ch in ipa for ch in "()（）{}[]<>/\\*`~·・"):
        return False
    return bool(VALID_IPA_LETTER_RE.search(unicodedata.normalize("NFD", ipa)))


def _split_outer_tokens_with_mid_slash(text: str) -> list[str]:
    """Split readings outside brackets/parens; also split on `/` when strictly medial between two segments."""
    chunks: list[str] = []
    buf: list[str] = []
    depth = 0
    s = (text or "").strip()
    delims = {",", "、", ";", "；", "\t", "\n", " "}
    n = len(s)
    for idx, ch in enumerate(s):
        if ch in "({[（〚":
            depth += 1
            buf.append(ch)
        elif ch in ")}]）〛":
            depth = max(0, depth - 1)
            buf.append(ch)
        elif depth == 0 and ch in delims:
            tok = "".join(buf).strip()
            if tok:
                chunks.append(tok)
            buf = []
        elif (
            depth == 0
            and ch == "/"
            and buf
            and idx + 1 < n
            and s[idx + 1] not in delims
            and s[idx + 1] not in ("/", ")")
        ):
            tok = "".join(buf).strip()
            if tok:
                chunks.append(tok)
            buf = []
        else:
            buf.append(ch)
    last_tok = "".join(buf).strip()
    if last_tok:
        chunks.append(last_tok)
    return chunks


def normalize_mcpdict_cell(raw_cell: str, tones_map: dict[str, tuple[str, str]] | None = None) -> list[dict[str, Any]]:
    """Run the 9-step phonological normalization pipeline on a raw MCPDict cell."""
    text = (raw_cell or "").strip()
    if not text or text in ("□", "-", "—", "/"):
        return []
    tones = tones_map or {}

    # Step 2 (pre-scan): split readings outside brackets/parens (including strictly medial `/`)
    chunks = _split_outer_tokens_with_mid_slash(text)

    normalized_items: list[dict[str, str]] = []
    seen_ipa: set[str] = set()

    for raw_tok in chunks:
        if not raw_tok or raw_tok in ("□", "-", "—"):
            continue
        notes: list[str] = []
        paren_notes: list[str] = []
        sandhi_suffix = ""

        # Step 1: Extract outer annotations (preserving trailing pure Chao sandhi parens)
        def _strip_paren(match: re.Match[str]) -> str:
            nonlocal sandhi_suffix
            seg = match.group(0)
            if PURE_CHAO_PAREN_RE.match(seg) and match.end() == len(raw_tok):
                inner = seg[1:-1]
                chao_inner, _ = _digits_to_chao(SUPERSCRIPT_DIGITS_RE.sub(lambda m: "".join(SUPER_CHAO_MAP.get(c, c) for c in m.group(0)), inner))
                if chao_inner:
                    sandhi_suffix = chao_inner
                return ""
            inner_clean = seg[1:-1].strip()
            if inner_clean:
                notes.append(inner_clean)
                paren_notes.append(inner_clean)
            return ""

        body = OUTER_PAREN_RE.sub(_strip_paren, raw_tok).strip()
        if not body:
            continue

        # Step 3: Variant marker & layer tag extraction
        variant_code = ""
        reading_tags: list[str] = []
        m_var = TRAILING_VARIANT_RE.search(body)
        if m_var:
            run = m_var.group(1)
            variant_code = run[0] if run else ""
            body = body[: len(body) - len(run)].strip()
            for ch in run:
                c_tag = VARIANT_CODE_TO_TAG.get(ch, "")
                if c_tag and c_tag not in reading_tags:
                    reading_tags.append(c_tag)
                v_label = VARIANT_TAG_LABELS.get(ch, "")
                if v_label:
                    notes.append(v_label)

        gloss_parts: list[str] = []
        for p_note in paren_notes:
            p_tags, p_gloss = extract_reading_tags_from_note(p_note)
            for t in p_tags:
                if t not in reading_tags:
                    reading_tags.append(t)
            if p_gloss and p_gloss not in gloss_parts:
                gloss_parts.append(p_gloss)

        # Normalize superscript digits first
        body = SUPERSCRIPT_DIGITS_RE.sub(
            lambda m: "".join(SUPER_CHAO_MAP.get(c, c) for c in m.group(0)), body
        )

        # Step 4: Tone key lookup via info.聲調 or direct Chao digits
        tone_class = ""
        tone_name = ""
        tone_bars = ""
        m_tkey = TRAILING_TONE_RUN_RE.search(body)
        if m_tkey:
            cand_key = m_tkey.group(1).lower()
            if tones and cand_key in tones:
                tone_class = cand_key
                t_val, tone_name = tones[cand_key]
                body = body[: len(body) - len(cand_key)]
                if t_val == "0" or (not t_val and cand_key == "0"):
                    tone_bars = "⁰"
                elif t_val:
                    primary_val = re.split(r"[/~]", t_val)[0]
                    if "/" in t_val or "~" in t_val:
                        notes.append(f"多调值:{t_val}")
                    if "-" in primary_val:
                        cit_part = primary_val.split("-", 1)[0]
                        notes.append(f"连读:{primary_val}")
                        primary_val = cit_part
                    primary_val = primary_val.strip("_").strip()
                    tone_bars, clamped6 = _digits_to_chao(primary_val)
                    if clamped6:
                        notes.append(f"原调值:{t_val}")
            elif (not tones and re.fullmatch(r"[1-6]{1,4}|0", cand_key)) or (
                tones and re.fullmatch(r"[1-6]{2,4}|0", cand_key)
            ):
                body = body[: len(body) - len(cand_key)]
                if cand_key == "0":
                    tone_bars = "⁰"
                else:
                    tone_bars, clamped6 = _digits_to_chao(cand_key)
                    if clamped6:
                        notes.append(f"原调值:{cand_key}")
            elif tones and re.fullmatch(r"[1-9][a-z]?", cand_key):
                # Unmapped tone-class key when tonesMap exists: strip key without fabricating a fake Chao pitch
                body = body[: len(body) - len(cand_key)]
                tone_class = cand_key
                notes.append(f"未定义调类:{cand_key}")
        else:
            m_existing_tone = TONE_CHARS_TAIL_RE.search(body)
            if m_existing_tone:
                tone_bars = m_existing_tone.group(1)
                body = body[: len(body) - len(tone_bars)]

        if sandhi_suffix and tone_bars:
            notes.append(f"变调:({sandhi_suffix})")

        # Faithful scholarly display IPA (before acoustic synthesis adaptations)
        display_body = _normalize_homoglyphs(body).replace("ʻ", "ʰ")
        display_body = SYLL_DOT_RE.sub("\\1\u030d", display_body)
        display_body = re.sub(r"(tɕ|tʂ|tʃ|ts|dʑ|dʐ|dʒ|dz|pf|kx|[pbtdʈɖcɟkɡqɢʦʣʧʤʨʥ])'", r"\1ʰ", display_body)
        display_ipa = unicodedata.normalize("NFC", display_body + tone_bars).strip()

        # Step 5: Sinological symbol normalization for acoustic synthesis
        body = display_body
        body = re.sub(r"z[\u0329\u030d]", "ɿ", body)
        body = re.sub(r"ʐ[\u0329\u030d]", "ʅ", body)
        body = re.sub(r"([mnŋlv])\u030d", "\\1\u0329", body)

        # Step 6: Unreleased oral stop codas (synthesis only)
        body = STOP_FINAL_RE.sub(r"\1̚", body)
        body = body.replace("ʔ̚", "ʔ").replace("ʔʰ", "ʔ")

        # Step 7: Wu / Old Xiang murmured stop `ɦ` -> `ʱ`
        if MURMUR_STOP_RE.search(body):
            notes.append(f"原式:{raw_tok}")
            body = MURMUR_STOP_RE.sub(r"\1ʱ", body)

        # Map superscript glide vowels (post-vocalic -> diphthong glide, post-consonantal -> secondary articulation)
        prev_body = body
        body = _apply_super_glides(body)
        if body != prev_body:
            notes.append(f"原式:{raw_tok}")

        # Map vowel superscript nasal `Vⁿ` -> `Ṽ`
        prev_body = body
        body = _apply_vowel_nasal_super(body)
        if body != prev_body:
            notes.append(f"原式:{raw_tok}")

        if "·" in body or "・" in body:
            notes.append(f"原式:{raw_tok}")
            body = body.replace("·", "").replace("・", "")

        # Step 8: Strip unregistered superscript fricativization letters (promoting sole superscript vowel first)
        if UNREGISTERED_SUPER_RE.search(body):
            notes.append(f"原式:{raw_tok}")
            body = _strip_or_promote_unregistered_supers(body)

        # Step 9: Unicode NFC + validity gate
        ipa = unicodedata.normalize("NFC", body + tone_bars).strip()
        if not _is_valid_synth_ipa(ipa):
            continue
        if ipa in seen_ipa:
            continue
        seen_ipa.add(ipa)

        dedup_notes: list[str] = []
        for n in notes:
            if n and n not in dedup_notes:
                dedup_notes.append(n)
        item_out: dict[str, Any] = {
            "ipa": ipa,
            "displayIpa": display_ipa,
            "raw": raw_tok,
            "toneClass": tone_class,
            "toneName": tone_name,
            "variantTag": VARIANT_TAG_LABELS.get(variant_code, ""),
            "note": "；".join(dedup_notes),
            "_priority": str(VARIANT_PRIORITY.get(variant_code, 9)),
        }
        if reading_tags:
            item_out["tags"] = reading_tags
        if gloss_parts:
            item_out["gloss"] = " · ".join(gloss_parts)[:40]
        normalized_items.append(item_out)

    normalized_items.sort(key=lambda item: int(item["_priority"]))
    for item in normalized_items:
        item.pop("_priority", None)
    return normalized_items


def _split_outer_tokens(text: str) -> list[str]:
    chunks: list[str] = []
    buf: list[str] = []
    depth = 0
    for ch in (text or "").strip():
        if ch in "({[（〚":
            depth += 1
            buf.append(ch)
        elif ch in ")}]）〛":
            depth = max(0, depth - 1)
            buf.append(ch)
        elif depth == 0 and ch in (",", "、", ";", "；", "\t", "\n", " "):
            tok = "".join(buf).strip()
            if tok:
                chunks.append(tok)
            buf = []
        else:
            buf.append(ch)
    last_tok = "".join(buf).strip()
    if last_tok:
        chunks.append(last_tok)
    return chunks


def _strip_combining_tone_accents(text: str) -> str:
    nfd = unicodedata.normalize("NFD", text)
    cleaned = "".join(ch for ch in nfd if ch not in ("\u0301", "\u0300", "\u0302", "\u0304", "\u030c"))
    return unicodedata.normalize("NFC", cleaned)


def _normalize_gy_packed_cell(raw_cell: str, slot: int) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    seen_ipa: set[str] = set()
    for tok in _split_outer_tokens(raw_cell):
        if "/" not in tok:
            continue
        ss = tok.split("/")
        if len(ss) <= slot:
            continue
        slot_raw = ss[slot].strip()
        if not slot_raw or slot_raw in ("□", "-", "—"):
            continue
        desc = ss[18].strip() if len(ss) > 18 else ""
        fanqie = ss[23].strip() if len(ss) > 23 else ""
        tone_char = desc[-1] if desc else ""
        tone_bar = GY_FOUR_TONE_CHAO.get(tone_char, "")

        body = slot_raw.replace("*", "")
        display_ipa = unicodedata.normalize("NFC", _normalize_homoglyphs(body).replace("ʻ", "ʰ")).strip()
        # Extract existing tone bars if any
        m_chao = TONE_CHARS_TAIL_RE.search(body)
        if m_chao:
            if not tone_bar:
                tone_bar = m_chao.group(1)
            body = body[: len(body) - len(m_chao.group(1))]
        else:
            body = _strip_combining_tone_accents(body)
            # Strip Middle Chinese tone suffix letters (X/H; or q/h/d for msoeg/unt in 上/去)
            # NOTE: entering-tone `-q` in msoeg (slot 17) is a genuine IPA uvular plosive [q], NEVER glottal ʔ!
            if body.endswith(("X", "H")):
                if not tone_bar:
                    tone_bar = "˧˥" if body.endswith("X") else "˥˩"
                body = body[:-1]
            elif tone_char == "上" and body.endswith(("q", "ʔ")):
                body = body[:-1]
            elif tone_char == "去" and (body.endswith("h") or (body.endswith("d") and slot in (14, 15, 16, 17))):
                body = body[:-1]
            elif not tone_bar and body.endswith(("q", "h")) and slot in (14, 15, 16, 17):
                if body.endswith("q"):
                    tone_bar = "˧˥"
                    body = body[:-1]
                elif body.endswith("h"):
                    tone_bar = "˥˩"
                    body = body[:-1]

        body = _normalize_homoglyphs(body).replace("ʻ", "ʰ").replace("'", "ʰ")
        body = _apply_super_glides(body)
        body = _apply_vowel_nasal_super(body)
        body = re.sub(r"z[\u0329\u030d]", "ɿ", body)
        body = re.sub(r"ʐ[\u0329\u030d]", "ʅ", body)
        body = re.sub(r"([mnŋlv])\u030d", "\\1\u0329", body)
        body = MURMUR_STOP_RE.sub(r"\1ʱ", body)
        body = _strip_or_promote_unregistered_supers(body)
        body = STOP_FINAL_RE.sub(r"\1̚", body)
        body = body.replace("ʔ̚", "ʔ").replace("ʔʰ", "ʔ")

        ipa = unicodedata.normalize("NFC", body + tone_bar).strip()
        if not _is_valid_synth_ipa(ipa) or ipa in seen_ipa:
            continue
        seen_ipa.add(ipa)
        notes = [desc, f"{fanqie}切" if fanqie and not fanqie.endswith("切") else fanqie, f"原式:{slot_raw}"]
        out.append(
            {
                "ipa": ipa,
                "displayIpa": display_ipa,
                "raw": slot_raw,
                "toneClass": tone_char,
                "toneName": f"{tone_char}聲" if tone_char else "",
                "variantTag": "",
                "note": " · ".join(n for n in notes if n),
            }
        )
    return out


def _normalize_packed_zyyy_or_zt(
    raw_cell: str,
    slot: int,
    kind: str,
    tones_map: dict[str, tuple[str, str]],
) -> list[dict[str, Any]]:
    eff_tones = _fill_historical_empty_tones(tones_map, "zyyy" if kind == "zyyy" else "mc")
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for tok in _split_outer_tokens(raw_cell):
        extra_note = ""
        clean_tok = tok
        if clean_tok.startswith("**") and clean_tok.endswith("**") and len(clean_tok) > 4:
            clean_tok = clean_tok[2:-2]
            extra_note = "入派三聲/去作陽"
        parts = clean_tok.split("/")
        if len(parts) <= slot:
            continue
        sub_raw = parts[slot].strip()
        if not sub_raw or sub_raw in ("□", "-", "—"):
            continue
        for item in normalize_mcpdict_cell(sub_raw, eff_tones):
            if item["ipa"] in seen:
                continue
            seen.add(item["ipa"])
            if extra_note:
                item["note"] = f"{extra_note}；{item['note']}" if item["note"] else extra_note
            out.append(item)
    return out


def _convert_oc_voiceless_onset(body: str) -> str:
    m_v = _OC_FIRST_VOWEL_RE.search(body)
    split_at = m_v.start() if m_v else len(body)
    onset = body[:split_at]
    rest = body[split_at:]
    for src, dst in (("hng", "ŋ̊"), ("hŋ", "ŋ̊"), ("hm", "m̥"), ("hn", "n̥"), ("hl", "l̥"), ("hr", "r̥"), ("hw", "w̥")):
        if src in onset:
            onset = onset.replace(src, dst)
    return onset + rest


def _assimilate_baisha_n_prefix(body: str) -> str:
    if "N" not in body:
        return body

    def _repl(match: re.Match[str]) -> str:
        nxt = match.group(1)
        if nxt in "pbm":
            return "m" + nxt
        if nxt in "kɡŋ":
            return "ŋ" + nxt
        if nxt in "qɢ":
            return "ɴ" + nxt
        if nxt in "tdszlrn":
            return "n" + nxt
        return "ɴ" + nxt

    return re.sub(r"(?:^|(?<=[.\s-]))N-?([a-zɡɢʔʁɦ])", _repl, body)


def _normalize_historical_oc_cell(raw_cell: str, oc_kind: str) -> list[dict[str, Any]]:
    text = (raw_cell or "").strip()
    if not text or text in ("□", "-", "—", "/"):
        return []
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for tok in _split_outer_tokens_with_mid_slash(text):
        notes: list[str] = [f"原式:{tok}"]
        body = (
            tok.replace("．", ".")
            .replace("－", "-")
            .replace("（", "(")
            .replace("）", ")")
            .replace("［", "[")
            .replace("］", "]")
            .replace("〈", "<")
            .replace("〉", ">")
        )
        m_var = TRAILING_VARIANT_RE.search(body)
        v_tag = ""
        oc_tags: list[str] = []
        oc_gloss_parts: list[str] = []
        if m_var:
            run = m_var.group(1)
            v_tag = VARIANT_TAG_LABELS.get(run[0] if run else "", "")
            for ch in run:
                c_tag = VARIANT_CODE_TO_TAG.get(ch, "")
                if c_tag and c_tag not in oc_tags:
                    oc_tags.append(c_tag)
                lbl = VARIANT_TAG_LABELS.get(ch, "")
                if lbl:
                    notes.append(lbl)
            body = body[: len(body) - len(run)]

        def _strip_oc_meta(match: re.Match[str]) -> str:
            seg = match.group(0)
            if seg.startswith("["):
                return seg
            # Preserve Baxter-Sagart phonetic uncertainty parens like `(r)` or `(s)`; strip only glosses/annotations
            if oc_kind == "baisha" and seg.startswith("(") and not HAN_RE.search(seg):
                return seg
            inner = seg[1:-1].strip()
            if inner:
                notes.append(inner)
                p_tags, p_gloss = extract_reading_tags_from_note(inner)
                for t in p_tags:
                    if t not in oc_tags:
                        oc_tags.append(t)
                if p_gloss and p_gloss not in oc_gloss_parts:
                    oc_gloss_parts.append(p_gloss)
            return ""

        body = OUTER_PAREN_RE.sub(_strip_oc_meta, body)
        # Preserve faithful scholarly display form (normalize fullwidth/homoglyphs, keep Cə./C./[x]/(r)/· intact, NO forced ̚)
        disp_raw = body.replace("*", "").replace("~", "").strip()
        if oc_kind == "baisha":
            disp_raw = disp_raw.replace("G", "ɢ").replace("ˁ", "ˤ").replace("@", "ə")
        display_ipa = unicodedata.normalize("NFC", _normalize_homoglyphs(disp_raw)).strip()

        body = body.replace("*", "").replace("~", "").replace("·", "").replace("・", "")
        if oc_kind == "baisha":
            # Map G->ɢ before g->ɡ, drop uncertain `(r)` for synthesis, unwrap `[x]`/`<x>`, assimilate `N-`, drop `Cə.`/`C.`
            body = re.sub(r"\([^)]*\)", "", body)
            body = body.replace("[", "").replace("]", "").replace("<", "").replace(">", "")
            body = body.replace("G", "ɢ").replace("ˁ", "ˤ").replace("@", "ə")
            body = re.sub(r"(?:^|\b)C(?:ə[.-]?|[.-])", "", body)
            body = _assimilate_baisha_n_prefix(body)
            body = body.replace("-", "").replace(".", "")
            body = re.sub(r"([ptkq])h", r"\1ʰ", body)
            body = body.replace("ng", "ŋ")
        else:
            # Drop PBOC/OC unknown pre-initial placeholder `C.` (e.g. `C.rˤah` -> `rˤah`) for synthesis
            body = re.sub(r"(?:^|\b)C(?:ə[.-]?|[.-])", "", body)
            body = body.replace("[", "").replace("]", "").replace("<", "").replace(">", "").replace("-", "").replace(".", "")
            body = re.sub(r"([ptk])h", r"\1ʰ", body)
            body = _convert_oc_voiceless_onset(body)
            body = body.replace("ng", "ŋ")
            body = re.sub(r"q$", "ʔ", body)

        body = SUPERSCRIPT_DIGITS_RE.sub(
            lambda m: "".join(SUPER_CHAO_MAP.get(c, c) for c in m.group(0)), body
        )
        # Never convert `ʼ` (ejective) to `ʰ`; in Zhengzhang OC `'` is NOT aspiration (strip cleanly in synth)
        body = _normalize_homoglyphs(body).replace("ʻ", "ʰ").replace("'", "")
        body = body.replace("ẘ", "w̥")
        body = _apply_super_glides(body)
        body = _apply_vowel_nasal_super(body)
        body = MURMUR_STOP_RE.sub(r"\1ʱ", body)
        body = _strip_or_promote_unregistered_supers(body)
        # Old Chinese reconstructions do NOT force unreleased `̚` on final -p/-t/-k
        body = body.replace("ʔ̚", "ʔ").replace("ʔʰ", "ʔ")

        ipa = unicodedata.normalize("NFC", body).strip()
        if not _is_valid_synth_ipa(ipa) or ipa in seen:
            continue
        seen.add(ipa)
        oc_item: dict[str, Any] = {
            "ipa": ipa,
            "displayIpa": display_ipa or ipa,
            "raw": tok,
            "toneClass": "",
            "toneName": "",
            "variantTag": v_tag,
            "note": " · ".join(n for n in notes if n),
        }
        if oc_tags:
            oc_item["tags"] = oc_tags
        if oc_gloss_parts:
            oc_item["gloss"] = " · ".join(oc_gloss_parts)[:40]
        out.append(oc_item)
    return out


def normalize_mcpdict_item_cell(item: dict[str, Any], raw_cell: str) -> list[dict[str, Any]]:
    packed_kind = item.get("packedKind") or ""
    packed_slot = int(item.get("packedSlot") or 0)
    if packed_kind == "gy":
        return _normalize_gy_packed_cell(raw_cell, packed_slot)
    if packed_kind in ("zyyy", "zt"):
        return _normalize_packed_zyyy_or_zt(raw_cell, packed_slot, packed_kind, item.get("tonesMap") or {})
    hist_kind = item.get("historicalKind") or ""
    if hist_kind in ("baisha", "old_chinese"):
        return _normalize_historical_oc_cell(raw_cell, hist_kind)
    return normalize_mcpdict_cell(raw_cell, item.get("tonesMap"))


class McpDictBridge:
    """Thread-safe local read-only SQLite/APK manager for user-provided MCPDict files."""

    def __init__(self, cache_dir: Path | None = None) -> None:
        self._cache_dir = cache_dir or _default_cache_dir()
        self._lock = threading.Lock()
        self._cond = threading.Condition(self._lock)
        self._active_readers = 0
        self._generation = 0

        self._db_path: Path | None = None
        self._source_path: str = ""
        self._source_kind: str = ""  # 'db' | 'apk'
        self._db_fingerprint: str = ""
        self._schema: dict[str, Any] = {}
        self._info_rows: list[dict[str, Any]] = []
        self._info_by_key: dict[str, dict[str, Any]] = {}
        self._probe_cache: dict[str, dict[str, Any]] = {}
        self._char_variants: dict[str, set[str]] | None = None
        self._zh_fold_table: dict[int, str] | None = None

        self._extract_state: dict[str, Any] = {
            "state": "idle",  # idle | extracting | ready | error
            "progress": 0.0,
            "message": "",
            "error": "",
        }
        self._restore_saved_mount()

    @property
    def cache_dir(self) -> Path:
        return self._cache_dir

    def _state_file(self) -> Path:
        return self._cache_dir / "mount-state.json"

    def _probe_cache_file(self) -> Path:
        return self._cache_dir / "probe-cache.json"

    def _cached_db_file(self) -> Path:
        return self._cache_dir / "mcpdict.db"

    def _wait_for_readers_locked(self, timeout: float = 5.0) -> None:
        self._generation += 1
        self._db_path = None
        deadline = time.monotonic() + timeout
        while self._active_readers > 0:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            self._cond.wait(timeout=remaining)

    @contextlib.contextmanager
    def _open_ro_conn(self):
        with self._lock:
            db_path = self._db_path
            if db_path is None or not db_path.is_file():
                raise FileNotFoundError("尚未挂载本地汉字音典数据库")
            self._active_readers += 1
        conn: sqlite3.Connection | None = None
        try:
            conn = sqlite3.connect(_sqlite_ro_uri(db_path), uri=True)
            conn.execute("PRAGMA query_only = ON")
            yield conn
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass
            with self._lock:
                self._active_readers = max(0, self._active_readers - 1)
                if self._active_readers == 0:
                    self._cond.notify_all()

    def _load_char_variants(self) -> dict[str, set[str]]:
        if self._char_variants is not None:
            return self._char_variants
        mapping: dict[str, set[str]] = {}
        chars_gz = Path(__file__).resolve().parents[1] / "public" / "vocal-tract" / "assets" / "mc-qieyun-v1" / "chars.tsv.gz"
        if chars_gz.is_file():
            try:
                with gzip.open(chars_gz, "rt", encoding="utf-8") as f:
                    next(f, None)
                    for line in f:
                        parts = line.rstrip("\n").split("\t")
                        if len(parts) >= 2:
                            ch = parts[0].strip()
                            trads = [t.strip() for t in parts[1].split("/") if len(t.strip()) == 1]
                            if len(ch) == 1 and trads:
                                mapping.setdefault(ch, set()).add(ch)
                                for t in trads:
                                    mapping[ch].add(t)
                                    mapping.setdefault(t, set()).update((t, ch))
            except Exception:
                pass
        self._char_variants = mapping
        self._zh_fold_table = None
        return mapping

    def _fold_zh(self, text: str) -> str:
        if not text:
            return ""
        if self._zh_fold_table is None:
            variants_map = self._load_char_variants()
            parent: dict[str, str] = {}

            def find(x: str) -> str:
                root = x
                while parent.get(root, root) != root:
                    root = parent[root]
                while parent.get(x, x) != root:
                    nxt = parent[x]
                    parent[x] = root
                    x = nxt
                return root

            for ch, group in variants_map.items():
                if len(ch) != 1:
                    continue
                parent.setdefault(ch, ch)
                for other in group:
                    if len(other) != 1:
                        continue
                    parent.setdefault(other, other)
                    ra, rb = find(ch), find(other)
                    if ra != rb:
                        if ra < rb:
                            parent[rb] = ra
                        else:
                            parent[ra] = rb

            fold_tbl: dict[int, str] = {}
            for ch in parent:
                canon = find(ch)
                if canon != ch:
                    fold_tbl[ord(ch)] = canon
            self._zh_fold_table = fold_tbl
        return text.translate(self._zh_fold_table).lower()

    def _inspect_and_index_db(self, db_path: Path) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        if _read_magic(db_path, 16) != SQLITE_MAGIC:
            raise ValueError("文件不是有效的 SQLite 3 数据库")
        conn = sqlite3.connect(_sqlite_ro_uri(db_path), uri=True)
        try:
            conn.execute("PRAGMA query_only = ON")
            tables = {
                row[0]
                for row in conn.execute("SELECT name FROM sqlite_master WHERE type IN ('table', 'view')").fetchall()
            }
            if "info" not in tables:
                raise ValueError("数据库缺少汉字音典 info 元数据表")
            has_mcpdict = "mcpdict" in tables
            has_langs = "langs" in tables
            if not has_mcpdict and not has_langs:
                raise ValueError("数据库缺少 mcpdict 或 langs 字音表")

            info_cols = [r[1] for r in conn.execute("PRAGMA table_info(info)").fetchall()]
            mcp_cols = [r[1] for r in conn.execute("PRAGMA table_info(mcpdict)").fetchall()] if has_mcpdict else []
            langs_cols = [r[1] for r in conn.execute("PRAGMA table_info(langs)").fetchall()] if has_langs else []
            langs_is_fts5 = False
            if has_langs:
                row_sql = conn.execute("SELECT sql FROM sqlite_master WHERE name = 'langs' LIMIT 1").fetchone()
                langs_is_fts5 = bool(row_sql and "using fts5" in str(row_sql[0] or "").lower())

            cur = conn.execute(f"SELECT {', '.join(self._quote_ident(c) for c in info_cols)} FROM info")
            raw_rows = cur.fetchall()
            items: list[dict[str, Any]] = []
            mcp_col_set = set(mcp_cols)
            for idx, r in enumerate(raw_rows):
                rec = dict(zip(info_cols, r))
                short_name = str(rec.get("簡稱") or rec.get("简称") or "").strip()
                name = str(rec.get("語言") or rec.get("语言") or short_name).strip()
                if not name and not short_name:
                    continue
                # Determine identifier key in wide table / langs table
                lang_key = short_name or name
                if lang_key in ("漢字", "汉字", "unicode", "hz", "variants", "說文", "說文解字"):
                    continue
                if has_mcpdict and lang_key not in mcp_col_set and name in mcp_col_set:
                    lang_key = name
                if not has_mcpdict and not has_langs:
                    continue
                # Skip summary row 0 if it has no partition and no tones and no column
                if idx == 0 and has_mcpdict and not has_langs and lang_key not in mcp_col_set and not rec.get("地圖集二分區") and not rec.get("聲調"):
                    continue

                atlas_part = str(rec.get("地圖集二分區") or "").strip()
                yindian_part = str(rec.get("音典分區") or "").strip()
                location = str(rec.get("地點") or rec.get("地点") or "").strip()
                raw_prov = str(rec.get("省") or "").strip()
                if raw_prov:
                    province = raw_prov
                elif "/" in location:
                    province = location.split("/", 1)[0].strip() or "未标行政区"
                else:
                    province = self._extract_province(location)
                word_count = self._safe_int(rec.get("字數") or rec.get("字数"))
                map_level = self._safe_int(rec.get("地圖級別") or rec.get("地图级别"))
                admin_level = str(rec.get("行政區級別") or rec.get("行政区级别") or "").strip()
                island_raw = str(rec.get("方言島") or rec.get("方言岛") or "").strip()
                is_island = island_raw in ("1", "true", "True", "是")
                tones_raw = rec.get("聲調") or rec.get("声调") or ""
                tones_map = _parse_tones_json(tones_raw)
                source_book = HTML_TAG_RE.sub("", str(rec.get("字表來源") or rec.get("字表来源") or "")).strip()
                reference = HTML_TAG_RE.sub("", str(rec.get("參考文獻") or rec.get("参考文献") or "")).strip()

                core_meta = f"{name} {short_name} {yindian_part} {atlas_part}"
                is_hist_key = lang_key in STANDALONE_HISTORICAL_KEYS or name in STANDALONE_HISTORICAL_KEYS
                is_historical = is_hist_key or bool(HISTORICAL_INFO_RE.search(core_meta))
                if is_historical:
                    is_non_ipa_meta = False
                elif NON_IPA_INFO_RE.search(core_meta):
                    is_non_ipa_meta = True
                elif NON_SINITIC_OR_ORTHO_PART_RE.search(core_meta) and not IPA_EXEMPT_NAME_RE.search(f"{name} {short_name}"):
                    is_non_ipa_meta = True
                else:
                    is_non_ipa_meta = False
                is_micro = 0 < word_count < 500
                in_wide = lang_key in mcp_col_set

                # Unpack MCPDict packed historical columns (`廣韻` / `中唐` / `中原音韻`)
                if lang_key in ("廣韻", "GY") or name == "廣韻":
                    for slot_idx, v_name, v_short, dup_id, dup_kind in GY_PACKED_SLOTS:
                        v_loc = location or "切韻 / 廣韻音系"
                        v_part = yindian_part or atlas_part or "歷史音－中古切韻"
                        items.append(
                            {
                                "langKey": f"廣韻::{slot_idx}",
                                "sourceColumn": lang_key,
                                "packedKind": "gy",
                                "packedSlot": slot_idx,
                                "historicalKind": "",
                                "name": v_name,
                                "shortName": v_short,
                                "location": v_loc,
                                "province": "历史音",
                                "atlasPartition": atlas_part or "歷史音－中古切韻",
                                "partition": v_part,
                                "wordCount": word_count,
                                "mapLevel": map_level,
                                "adminLevel": admin_level,
                                "isIsland": False,
                                "origIdx": len(items),
                                "tonesMap": tones_map,
                                "toneSummary": "平˧ 上˧˥ 去˥˩ 入˧",
                                "sourceBook": source_book,
                                "reference": reference,
                                "inWideTable": in_wide,
                                "isNonIpaMeta": False,
                                "isHistorical": True,
                                "isMicro": False,
                                "duplicateBuiltinId": dup_id,
                                "duplicateKind": dup_kind,
                                "nameFold": self._fold_zh(v_name),
                                "shortFold": self._fold_zh(v_short),
                                "hayFold": self._fold_zh(f"{v_name} {v_short} {v_loc} {v_part}"),
                            }
                        )
                    continue

                if lang_key in ("中唐", "ZT") or name == "中唐":
                    zt_tones = _fill_historical_empty_tones(tones_map, "mc")
                    zt_summary = ", ".join(f"{k}:{v[0]}" for k, v in list(zt_tones.items())[:8] if v[0]) or "平˧ 上˧˥ 去˥˩ 入˧"
                    for slot_idx, v_name, v_short, dup_id, dup_kind in ZT_PACKED_SLOTS:
                        v_loc = location or "中唐韻圖音系"
                        v_part = yindian_part or atlas_part or "歷史音－中唐韻圖"
                        items.append(
                            {
                                "langKey": f"中唐::{slot_idx}",
                                "sourceColumn": lang_key,
                                "packedKind": "zt",
                                "packedSlot": slot_idx,
                                "historicalKind": "",
                                "name": v_name,
                                "shortName": v_short,
                                "location": v_loc,
                                "province": "历史音",
                                "atlasPartition": atlas_part or "歷史音－中唐韻圖",
                                "partition": v_part,
                                "wordCount": word_count,
                                "mapLevel": map_level,
                                "adminLevel": admin_level,
                                "isIsland": False,
                                "origIdx": len(items),
                                "tonesMap": zt_tones,
                                "toneSummary": zt_summary,
                                "sourceBook": source_book,
                                "reference": reference,
                                "inWideTable": in_wide,
                                "isNonIpaMeta": False,
                                "isHistorical": True,
                                "isMicro": False,
                                "duplicateBuiltinId": dup_id,
                                "duplicateKind": dup_kind,
                                "nameFold": self._fold_zh(v_name),
                                "shortFold": self._fold_zh(v_short),
                                "hayFold": self._fold_zh(f"{v_name} {v_short} {v_loc} {v_part}"),
                            }
                        )
                    continue

                if lang_key in ("中原音韻", "ZYYY") or name == "中原音韻":
                    zy_tones = _fill_historical_empty_tones(tones_map, "zyyy")
                    zy_summary = ", ".join(f"{k}:{v[0]}" for k, v in list(zy_tones.items())[:8] if v[0]) or "陰平˧ 陽平˧˥ 上˨˩˦ 去˥˩"
                    for slot_idx, v_name, v_short, dup_id, dup_kind in ZYYY_PACKED_SLOTS:
                        v_loc = location or "元代北曲官話"
                        v_part = yindian_part or atlas_part or "歷史音－中原音韻"
                        items.append(
                            {
                                "langKey": f"中原音韻::{slot_idx}",
                                "sourceColumn": lang_key,
                                "packedKind": "zyyy",
                                "packedSlot": slot_idx,
                                "historicalKind": "",
                                "name": v_name,
                                "shortName": v_short,
                                "location": v_loc,
                                "province": "历史音",
                                "atlasPartition": atlas_part or "歷史音－近代官話",
                                "partition": v_part,
                                "wordCount": word_count,
                                "mapLevel": map_level,
                                "adminLevel": admin_level,
                                "isIsland": False,
                                "origIdx": len(items),
                                "tonesMap": zy_tones,
                                "toneSummary": zy_summary,
                                "sourceBook": source_book,
                                "reference": reference,
                                "inWideTable": in_wide,
                                "isNonIpaMeta": False,
                                "isHistorical": True,
                                "isMicro": False,
                                "duplicateBuiltinId": dup_id,
                                "duplicateKind": dup_kind,
                                "nameFold": self._fold_zh(v_name),
                                "shortFold": self._fold_zh(v_short),
                                "hayFold": self._fold_zh(f"{v_name} {v_short} {v_loc} {v_part}"),
                            }
                        )
                    continue

                hist_kind = ""
                if re.search(r"白[－\-—]?沙上古|^BA$", f"{name} {short_name} {lang_key}"):
                    hist_kind = "baisha"
                elif re.search(r"鄭張上古|郑张上古|^SG$", f"{name} {short_name} {lang_key}") or (
                    is_historical and re.search(r"上古", f"{name} {yindian_part}")
                ):
                    hist_kind = "old_chinese"

                if is_historical and not hist_kind and tones_map and any(not v[0] for v in tones_map.values()):
                    tones_map = _fill_historical_empty_tones(tones_map, "mc")

                dup_builtin_id = ""
                dup_kind = ""
                if is_historical:
                    if not location and not raw_prov:
                        province = "历史音"
                    hist_hay = f"{name} {short_name} {lang_key}"
                    for pat, b_id, d_kind in BUILTIN_HISTORICAL_DUPLICATE_RULES:
                        if pat.search(hist_hay):
                            dup_builtin_id = b_id
                            dup_kind = d_kind
                            break
                else:
                    for pat, b_id, d_kind in BUILTIN_DIALECT_DUPLICATE_RULES:
                        if pat.match(lang_key) or pat.match(name):
                            dup_builtin_id = b_id
                            dup_kind = d_kind
                            break

                is_toneless_meta = bool((not is_historical) and bool(tones_map) and not any(v[0] for v in tones_map.values()))
                disp_name = name or lang_key
                disp_short = short_name or name or lang_key
                disp_part = yindian_part or atlas_part or ("歷史音" if is_historical else "")
                items.append(
                    {
                        "langKey": lang_key,
                        "sourceColumn": lang_key,
                        "packedKind": "",
                        "packedSlot": 0,
                        "historicalKind": hist_kind,
                        "name": disp_name,
                        "shortName": disp_short,
                        "location": location,
                        "province": province,
                        "atlasPartition": atlas_part,
                        "partition": disp_part,
                        "wordCount": word_count,
                        "mapLevel": map_level,
                        "adminLevel": admin_level,
                        "isIsland": is_island,
                        "origIdx": len(items),
                        "tonesMap": tones_map,
                        "toneSummary": ", ".join(f"{k}:{v[0]}" for k, v in list(tones_map.items())[:8] if v[0]),
                        "sourceBook": source_book,
                        "reference": reference,
                        "inWideTable": in_wide,
                        "isNonIpaMeta": is_non_ipa_meta,
                        "isHistorical": is_historical,
                        "isMicro": is_micro,
                        "isTonelessMeta": is_toneless_meta,
                        "duplicateBuiltinId": dup_builtin_id,
                        "duplicateKind": dup_kind,
                        "nameFold": self._fold_zh(disp_name),
                        "shortFold": self._fold_zh(disp_short),
                        "hayFold": self._fold_zh(f"{disp_name} {disp_short} {location} {disp_part} {atlas_part}"),
                    }
                )

            schema = {
                "hasMcpdict": has_mcpdict,
                "hasLangs": has_langs,
                "langsIsFts5": langs_is_fts5,
                "infoCols": info_cols,
                "mcpCols": mcp_cols,
                "langsCols": langs_cols,
                "charCol": self._pick_col(mcp_cols, ("漢字", "汉字", "字", "hz", "char", "unicode")),
                "langsWordCol": self._pick_col(langs_cols, ("字組", "字组", "漢字", "汉字", "字", "hz")),
                "langsLangCol": self._pick_col(langs_cols, ("語言", "语言", "簡稱", "简称", "lang")),
                "langsIpaCol": self._pick_col(langs_cols, ("讀音", "读音", "ipa", "音")),
                "langsNoteCol": self._pick_col(langs_cols, ("註釋", "注释", "note")),
            }
            return schema, items
        finally:
            conn.close()

    @staticmethod
    def _quote_ident(ident: str) -> str:
        return '"' + ident.replace('"', '""') + '"'

    @staticmethod
    def _pick_col(cols: list[str], candidates: tuple[str, ...]) -> str:
        col_set = set(cols)
        for c in candidates:
            if c in col_set:
                return c
        return cols[0] if cols else ""

    @staticmethod
    def _safe_int(val: Any) -> int:
        try:
            return int(float(val))
        except Exception:
            return 0

    @staticmethod
    def _extract_province(location: str) -> str:
        if not location:
            return "未标行政区"
        # Often formatted like "浙江省 杭州市" / "浙江杭州" / "廣東省 廣州市"
        m = re.match(r"^([^\s省市縣區州盟旗]+?(?:省|市|自治區|自治区|特別行政區|特别行政区))", location)
        if m:
            return m.group(1)
        head = re.split(r"[\s,，/]+", location)[0]
        return head[:8] if head else "未标行政区"

    def _restore_saved_mount(self) -> None:
        sf = self._state_file()
        if not sf.is_file():
            return
        try:
            saved = json.loads(sf.read_text(encoding="utf-8"))
            db_path = Path(str(saved.get("db_path") or ""))
            if not db_path.is_file():
                return
            schema, items = self._inspect_and_index_db(db_path)
            st = db_path.stat()
            fp = f"{db_path}:{st.st_size}:{st.st_mtime_ns}"
            probe_cache = {}
            pcf = self._probe_cache_file()
            if pcf.is_file():
                try:
                    raw_pc = json.loads(pcf.read_text(encoding="utf-8"))
                    if raw_pc.get("fingerprint") == fp and raw_pc.get("cleanerVersion") == CLEANER_VERSION and isinstance(raw_pc.get("probes"), dict):
                        probe_cache = raw_pc["probes"]
                except Exception:
                    pass
            with self._lock:
                self._db_path = db_path
                self._source_path = str(saved.get("source_path") or db_path)
                self._source_kind = str(saved.get("source_kind") or "db")
                self._db_fingerprint = fp
                self._schema = schema
                self._info_rows = items
                self._info_by_key = {item["langKey"]: item for item in items}
                self._probe_cache = probe_cache
                self._extract_state = {"state": "ready", "progress": 1.0, "message": f"已挂载 {len(items)} 个方言/语言点", "error": ""}
        except Exception:
            pass

    def _save_mount_state(
        self,
        source_path: str,
        source_kind: str,
        db_path: Path,
        source_meta: dict[str, Any] | None = None,
        expected_gen: int | None = None,
    ) -> None:
        payload = {
            "source_path": source_path,
            "source_kind": source_kind,
            "db_path": str(db_path),
            "source_meta": source_meta or {},
            "updated_at": time.time(),
        }
        with self._lock:
            if expected_gen is not None and expected_gen != self._generation:
                return
            if not self._db_path or str(self._db_path) != str(db_path):
                return
            self._cache_dir.mkdir(parents=True, exist_ok=True)
            self._state_file().write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    def _save_probe_cache(self, expected_gen: int | None = None) -> None:
        try:
            with self._lock:
                if expected_gen is not None and expected_gen != self._generation:
                    return
                if not self._db_path or not self._db_fingerprint:
                    return
                fp = self._db_fingerprint
                snapshot = dict(self._probe_cache)
                self._cache_dir.mkdir(parents=True, exist_ok=True)
                self._probe_cache_file().write_text(
                    json.dumps({"fingerprint": fp, "cleanerVersion": CLEANER_VERSION, "probes": snapshot}, ensure_ascii=False),
                    encoding="utf-8",
                )
        except Exception:
            pass

    @staticmethod
    def _default_downloads_dir() -> Path:
        if sys.platform == "win32":
            try:
                import winreg  # type: ignore[import-not-found]

                with winreg.OpenKey(
                    winreg.HKEY_CURRENT_USER,
                    r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders",
                ) as key:
                    val, _ = winreg.QueryValueEx(key, "{374DE290-123F-4565-9164-39C4925E467B}")
                    if isinstance(val, str) and val.strip():
                        expanded = os.path.expandvars(val.strip())
                        p = Path(expanded).expanduser()
                        if p.is_dir():
                            return p
            except Exception:
                pass
        return Path.home() / "Downloads"

    def scan_downloads(self, filename_hint: str = "", extra_dirs: list[Path] | None = None) -> dict[str, Any]:
        """Strictly read-only bounded-depth scan for local MCPDict APK/DB downloads."""
        hint_raw = (filename_hint or "").strip()
        hint_name = Path(hint_raw).name.lower() if hint_raw else ""
        if extra_dirs is not None:
            search_roots = [Path(d) for d in extra_dirs]
        else:
            search_roots = [self._default_downloads_dir()]
            if hint_name:
                search_roots.append(Path.home() / "Desktop")

        raw_files: list[tuple[int, int, int, Path]] = []
        seen_paths: set[Path] = set()
        visited_dirs: set[Path] = set()
        dirs_visited = 0

        for root in search_roots:
            if not root.is_dir() or root.is_symlink():
                continue
            try:
                resolved_root = root.resolve()
            except OSError:
                continue
            if resolved_root in visited_dirs:
                continue
            visited_dirs.add(resolved_root)
            queue: deque[tuple[Path, int]] = deque([(root, 0)])
            while queue and dirs_visited < MAX_DOWNLOAD_SCAN_DIRS:
                cur_dir, depth = queue.popleft()
                dirs_visited += 1
                try:
                    entries = list(os.scandir(cur_dir))
                except OSError:
                    continue
                for entry in entries:
                    if entry.is_symlink():
                        continue
                    name = entry.name
                    if name.startswith("."):
                        continue
                    entry_path = Path(entry.path)
                    try:
                        if entry.is_dir(follow_symlinks=False):
                            if depth < MAX_DOWNLOAD_SCAN_DEPTH:
                                resolved_dir = entry_path.resolve()
                                if resolved_dir not in visited_dirs:
                                    visited_dirs.add(resolved_dir)
                                    queue.append((entry_path, depth + 1))
                            continue
                        if not entry.is_file(follow_symlinks=False):
                            continue
                    except OSError:
                        continue
                    ext = entry_path.suffix.lower()
                    if ext not in ALLOWED_EXTENSIONS:
                        continue
                    try:
                        resolved = entry_path.resolve()
                        if resolved in seen_paths:
                            continue
                        st = resolved.stat()
                        seen_paths.add(resolved)
                        lname = resolved.name.lower()
                        exact_rank = 0 if (hint_name and lname == hint_name) else 1
                        priority_rank = 0 if (ext == ".apk" or "mcpdict" in lname or "音典" in lname or "漢字" in lname) else 1
                        raw_files.append((exact_rank, priority_rank, -st.st_mtime_ns, resolved))
                    except OSError:
                        continue

        raw_files.sort(key=lambda item: (item[0], item[1], item[2]))
        candidates: list[dict[str, Any]] = []
        for exact_rank, _, _, resolved in raw_files[:MAX_DOWNLOAD_SCAN_FILES]:
            kind = _verify_mcpdict_candidate(resolved)
            if not kind:
                continue
            try:
                st = resolved.stat()
            except OSError:
                continue
            candidates.append(
                {
                    "path": str(resolved),
                    "name": resolved.name,
                    "sizeBytes": st.st_size,
                    "mtimeMs": int(st.st_mtime * 1000),
                    "kind": kind,
                    "exactMatch": bool(hint_name and exact_rank == 0),
                }
            )
            if len(candidates) >= MAX_DOWNLOAD_CANDIDATES:
                break

        return {
            "ok": True,
            "downloadsDir": str(search_roots[0]) if search_roots else "",
            "candidates": candidates,
        }

    def status(self) -> dict[str, Any]:
        with self._lock:
            return {
                "ok": True,
                "mounted": self._db_path is not None and self._db_path.is_file(),
                "sourcePath": self._source_path,
                "sourceKind": self._source_kind,
                "dbPath": str(self._db_path) if self._db_path else "",
                "dialectCount": len(self._info_rows),
                "cacheDir": str(self._cache_dir),
                "extraction": dict(self._extract_state),
            }

    def mount(self, raw_path: str) -> tuple[int, dict[str, Any]]:
        path = _validate_local_file_path(raw_path)
        ext = path.suffix.lower()

        if ext in (".db", ".sqlite", ".sqlite3"):
            if _read_magic(path, 16) != SQLITE_MAGIC:
                raise ValueError("文件不是有效的 SQLite 3 数据库")
            schema, items = self._inspect_and_index_db(path)
            st = path.stat()
            fp = f"{path}:{st.st_size}:{st.st_mtime_ns}"
            with self._lock:
                self._wait_for_readers_locked()
                self._db_path = path
                self._source_path = str(path)
                self._source_kind = "db"
                self._db_fingerprint = fp
                self._schema = schema
                self._info_rows = items
                self._info_by_key = {item["langKey"]: item for item in items}
                self._probe_cache = {}
                self._extract_state = {"state": "ready", "progress": 1.0, "message": f"已挂载 {len(items)} 个方言/语言点", "error": ""}
            self._save_mount_state(str(path), "db", path)
            return 200, self.status()

        # APK mount
        magic = _read_magic(path, 4)
        if magic not in ZIP_MAGICS:
            raise ValueError("APK 文件不是有效的 ZIP 归档")
        st = path.stat()
        source_meta = {"size": st.st_size, "mtime_ns": st.st_mtime_ns}

        with zipfile.ZipFile(path, "r") as zf:
            if APK_DB_MEMBER not in zf.namelist():
                raise ValueError(f"该 APK 未包含 {APK_DB_MEMBER}，请确认是否为汉字音典官方 APK")
            info = zf.getinfo(APK_DB_MEMBER)
            if ".." in info.filename or "\\" in info.filename or info.filename.startswith("/"):
                raise ValueError("APK 内数据库路径不安全")
            if info.file_size > MAX_APK_DB_UNCOMPRESSED_BYTES:
                raise ValueError("APK 内数据库超过 1.5 GB 解压安全上限")

        cached_db = self._cached_db_file()
        sf = self._state_file()
        if cached_db.is_file() and sf.is_file():
            try:
                saved = json.loads(sf.read_text(encoding="utf-8"))
                sm = saved.get("source_meta") or {}
                if (
                    saved.get("source_path") == str(path)
                    and sm.get("size") == st.st_size
                    and sm.get("mtime_ns") == st.st_mtime_ns
                ):
                    schema, items = self._inspect_and_index_db(cached_db)
                    fp = f"{cached_db}:{cached_db.stat().st_size}:{cached_db.stat().st_mtime_ns}"
                    restored_probes = {}
                    pcf = self._probe_cache_file()
                    if pcf.is_file():
                        try:
                            raw_pc = json.loads(pcf.read_text(encoding="utf-8"))
                            if raw_pc.get("fingerprint") == fp and raw_pc.get("cleanerVersion") == CLEANER_VERSION and isinstance(raw_pc.get("probes"), dict):
                                restored_probes = raw_pc["probes"]
                        except Exception:
                            pass
                    with self._lock:
                        self._wait_for_readers_locked()
                        self._db_path = cached_db
                        self._source_path = str(path)
                        self._source_kind = "apk"
                        self._db_fingerprint = fp
                        self._schema = schema
                        self._info_rows = items
                        self._info_by_key = {item["langKey"]: item for item in items}
                        if restored_probes:
                            self._probe_cache = restored_probes
                        self._extract_state = {"state": "ready", "progress": 1.0, "message": f"已复用缓存数据库（{len(items)} 点）", "error": ""}
                    return 200, self.status()
            except Exception:
                pass

        with self._lock:
            if self._extract_state.get("state") == "extracting":
                active_src = str(self._extract_state.get("sourcePath") or "")
                if active_src == str(path):
                    return 202, self.status()
            self._wait_for_readers_locked()
            extract_gen = self._generation
            self._db_path = None
            self._source_path = ""
            self._source_kind = ""
            self._db_fingerprint = ""
            self._schema = {}
            self._info_rows = []
            self._info_by_key = {}
            self._probe_cache = {}
            self._extract_state = {
                "state": "extracting",
                "progress": 0.0,
                "message": "正在从 APK 提取 mcpdict.db…",
                "error": "",
                "sourcePath": str(path),
            }

        def _extract_worker() -> None:
            active_gen = extract_gen
            tmp_db = self._cache_dir / f"mcpdict.{active_gen}.db.tmp"
            try:
                self._cache_dir.mkdir(parents=True, exist_ok=True)
                if tmp_db.exists():
                    tmp_db.unlink()
                cancelled = False
                with zipfile.ZipFile(path, "r") as zf:
                    zinfo = zf.getinfo(APK_DB_MEMBER)
                    total = max(1, zinfo.file_size)
                    written = 0
                    with zf.open(zinfo, "r") as src, tmp_db.open("wb") as dst:
                        while True:
                            with self._lock:
                                if active_gen != self._generation:
                                    cancelled = True
                                    break
                            chunk = src.read(4 * 1024 * 1024)
                            if not chunk:
                                break
                            written += len(chunk)
                            if written > MAX_APK_DB_UNCOMPRESSED_BYTES:
                                raise ValueError("APK 数据库解压超过 1.5 GB 安全上限")
                            dst.write(chunk)
                            with self._lock:
                                if active_gen != self._generation:
                                    cancelled = True
                                    break
                                self._extract_state["progress"] = min(0.95, round(written / total, 3))
                if cancelled:
                    if tmp_db.exists():
                        try:
                            tmp_db.unlink()
                        except Exception:
                            pass
                    return
                schema, items = self._inspect_and_index_db(tmp_db)
                with self._lock:
                    if active_gen != self._generation:
                        if tmp_db.exists():
                            try:
                                tmp_db.unlink()
                            except Exception:
                                pass
                        return
                    expected_gen = active_gen + 1
                    self._wait_for_readers_locked()
                    if self._generation != expected_gen:
                        if tmp_db.exists():
                            try:
                                tmp_db.unlink()
                            except Exception:
                                pass
                        return
                    active_gen = expected_gen
                    os.replace(tmp_db, cached_db)
                    fp = f"{cached_db}:{cached_db.stat().st_size}:{cached_db.stat().st_mtime_ns}"
                    self._db_path = cached_db
                    self._source_path = str(path)
                    self._source_kind = "apk"
                    self._db_fingerprint = fp
                    self._schema = schema
                    self._info_rows = items
                    self._info_by_key = {item["langKey"]: item for item in items}
                    self._probe_cache = {}
                    self._extract_state = {"state": "ready", "progress": 1.0, "message": f"已就绪（{len(items)} 个方言/语言点）", "error": ""}
                self._save_mount_state(str(path), "apk", cached_db, source_meta, expected_gen=active_gen)
            except Exception as exc:
                if tmp_db.exists():
                    try:
                        tmp_db.unlink()
                    except Exception:
                        pass
                with self._lock:
                    if active_gen == self._generation:
                        self._extract_state = {"state": "error", "progress": 0.0, "message": "APK 提取失败", "error": str(exc)}

        threading.Thread(target=_extract_worker, daemon=True).start()
        return 202, self.status()

    def unmount(self, delete_cache: bool = False) -> dict[str, Any]:
        failed_deletes: list[str] = []
        with self._lock:
            self._wait_for_readers_locked()
            self._db_path = None
            self._source_path = ""
            self._source_kind = ""
            self._db_fingerprint = ""
            self._schema = {}
            self._info_rows = []
            self._info_by_key = {}
            self._probe_cache = {}
            self._extract_state = {"state": "idle", "progress": 0.0, "message": "已卸载", "error": ""}
            if self._state_file().exists():
                try:
                    self._state_file().unlink()
                except OSError as exc:
                    failed_deletes.append(f"{self._state_file().name}: {exc}")
            if delete_cache:
                targets = [self._cached_db_file(), self._probe_cache_file(), self._cache_dir / "mcpdict.db.tmp"]
                if self._cache_dir.exists():
                    targets.extend(self._cache_dir.glob("mcpdict.*.db.tmp"))
                for p in dict.fromkeys(targets):
                    if p.exists():
                        try:
                            p.unlink()
                        except OSError as exc:
                            failed_deletes.append(f"{p.name}: {exc}")
            if failed_deletes:
                self._extract_state["message"] = f"已卸载（部分缓存删除受阻：{len(failed_deletes)} 项）"
                self._extract_state["warning"] = "; ".join(failed_deletes)
        return self.status()

    def _probe_dialect(self, item: dict[str, Any], conn: sqlite3.Connection | None = None) -> dict[str, Any]:
        lang_key = item["langKey"]
        with self._lock:
            cached = self._probe_cache.get(lang_key)
        if cached is not None:
            return cached

        if item.get("isNonIpaMeta"):
            res = {"synthTier": "lookup_only", "probeReason": "词表元数据标注为字书/编码或非 IPA 拼写方案"}
            with self._lock:
                self._probe_cache[lang_key] = res
            return res

        with self._lock:
            schema = dict(self._schema)
        src_col = str(item.get("sourceColumn") or lang_key)
        samples: list[str] = []

        def _fetch_samples(active_conn: sqlite3.Connection) -> list[str]:
            if item.get("inWideTable") and schema.get("hasMcpdict"):
                if src_col not in set(schema.get("mcpCols") or []):
                    return []
                col_q = self._quote_ident(src_col)
                cur = active_conn.execute(
                    f"SELECT {col_q} FROM mcpdict WHERE {col_q} IS NOT NULL AND {col_q} != '' LIMIT 120"
                )
                return [str(r[0]) for r in cur.fetchall() if r and r[0]]
            if schema.get("hasLangs"):
                lcol = self._quote_ident(schema["langsLangCol"])
                icol = self._quote_ident(schema["langsIpaCol"])
                if schema.get("langsIsFts5"):
                    fts_lang = '"' + src_col.replace('"', '""') + '"'
                    try:
                        cur = active_conn.execute(
                            f"SELECT {icol} FROM langs WHERE {lcol} MATCH ? AND {lcol} = ? AND {icol} IS NOT NULL AND {icol} != '' LIMIT 120",
                            (fts_lang, src_col),
                        )
                        return [str(r[0]) for r in cur.fetchall() if r and r[0]]
                    except sqlite3.OperationalError:
                        # Fall back to equality query only if MATCH syntax fails; never do full scan on valid FTS5 empty hit
                        pass
                cur = active_conn.execute(
                    f"SELECT {icol} FROM langs WHERE {lcol} = ? AND {icol} IS NOT NULL AND {icol} != '' LIMIT 120",
                    (src_col,),
                )
                return [str(r[0]) for r in cur.fetchall() if r and r[0]]
            return []

        if item.get("inWideTable") and schema.get("hasMcpdict") and src_col not in set(schema.get("mcpCols") or []):
            return {"synthTier": "lookup_only", "probeReason": "数据表列白名单未收录"}

        if conn is not None:
            samples = _fetch_samples(conn)
        else:
            with self._open_ro_conn() as ro_conn:
                samples = _fetch_samples(ro_conn)

        if not samples:
            res = {"synthTier": "lookup_only", "probeReason": "无可用读音样本"}
            with self._lock:
                self._probe_cache[lang_key] = res
            return res

        tones_map: dict[str, tuple[str, str]] = item.get("tonesMap") or {}
        if item.get("packedKind") or item.get("historicalKind"):
            valid_packed = sum(1 for cell in samples if normalize_mcpdict_item_cell(item, cell))
            if valid_packed / len(samples) >= 0.65:
                res = {"synthTier": "ipa_ready", "probeReason": ""}
            else:
                res = {"synthTier": "lookup_only", "probeReason": f"历史音标有效解析率 {round(100 * valid_packed / len(samples))}% 低于阈值"}
            with self._lock:
                self._probe_cache[lang_key] = res
            return res

        hanzi_count = 0
        non_ipa_script_count = 0
        pinyin_digram_count = 0
        roman_digram_count = 0
        ascii_only_count = 0
        ipa_exclusive_count = 0
        tone_key_total = 0
        tone_key_hits = 0
        valid_normalized = 0
        with_chao_tone = 0
        total_readings = 0

        for cell in samples:
            stripped = OUTER_PAREN_RE.sub("", cell).strip()
            if not stripped:
                continue
            total_readings += 1
            if HAN_RE.search(stripped):
                hanzi_count += 1
            if NON_IPA_SCRIPT_RE.search(stripped):
                non_ipa_script_count += 1
            if PINYIN_DIGRAM_RE.search(stripped):
                pinyin_digram_count += 1
            if ROMANIZATION_DIGRAM_RE.search(stripped):
                roman_digram_count += 1
            if ASCII_ONLY_READING_RE.match(stripped):
                ascii_only_count += 1
            if IPA_EXCLUSIVE_RE.search(stripped):
                ipa_exclusive_count += 1
            clean_var = TRAILING_VARIANT_RE.sub("", stripped.split(",")[0].split()[0]).strip()
            m_tk = TRAILING_TONE_RUN_RE.search(clean_var)
            if tones_map and m_tk:
                tone_key_total += 1
                tk = m_tk.group(1).lower()
                if tk in tones_map or bool(re.fullmatch(r"[1-6]{2,4}|0", tk)):
                    tone_key_hits += 1
            norm = normalize_mcpdict_cell(cell, tones_map)
            if norm:
                valid_normalized += 1
                if any(TONE_CHARS_TAIL_RE.search(r["ipa"]) for r in norm):
                    with_chao_tone += 1

        is_toneless = bool(
            (not item.get("isHistorical"))
            and (
                bool(item.get("isTonelessMeta"))
                or (valid_normalized > 0 and (with_chao_tone / valid_normalized) < 0.20)
            )
        )

        if total_readings == 0:
            res = {"synthTier": "lookup_only", "probeReason": "无有效样本条目", "isToneless": is_toneless}
        elif hanzi_count / total_readings > 0.05:
            res = {"synthTier": "lookup_only", "probeReason": "含汉字反切/直音或释义，非纯 IPA 表", "isToneless": is_toneless}
        elif non_ipa_script_count / total_readings > 0.05:
            res = {"synthTier": "lookup_only", "probeReason": "含假名/谚文/国语字等非 IPA 文字", "isToneless": is_toneless}
        elif (pinyin_digram_count / total_readings > 0.25 or roman_digram_count / total_readings > 0.12) and ipa_exclusive_count == 0:
            res = {"synthTier": "lookup_only", "probeReason": "疑似粤拼/台罗/拼音等纯拉丁罗马字拼写方案，非标准 IPA", "isToneless": is_toneless}
        elif tones_map and tone_key_total >= 10 and (tone_key_hits / tone_key_total) < 0.70:
            res = {"synthTier": "lookup_only", "probeReason": "读音调类与声调调值定义匹配度低于 70%", "isToneless": is_toneless}
        elif valid_normalized / total_readings < 0.90:
            res = {"synthTier": "lookup_only", "probeReason": f"音标规范准入率 {round(100 * valid_normalized / total_readings)}% 低于阈值", "isToneless": is_toneless}
        else:
            res = {"synthTier": "ipa_ready", "probeReason": "", "isToneless": is_toneless}

        with self._lock:
            self._probe_cache[lang_key] = res
        return res

    @staticmethod
    def _rank_item_for_query(item: dict[str, Any], q_raw: str, q_fold: str) -> tuple[Any, ...]:
        name_l = str(item.get("name") or "").lower()
        short_l = str(item.get("shortName") or "").lower()
        name_f = str(item.get("nameFold") or name_l)
        short_f = str(item.get("shortFold") or short_l)
        suffixes = ("", "話", "话", "閒話", "闲话", "白話", "白话", "話語", "话语")
        exact_raw = (short_l == q_raw) or any(name_l == f"{q_raw}{s}" for s in suffixes)
        exact_fold = (short_f == q_fold) or any(name_f == f"{q_fold}{s}" for s in suffixes)
        if exact_raw or exact_fold:
            tier = 0
        elif short_l.startswith(q_raw) or name_l.startswith(q_raw) or short_f.startswith(q_fold) or name_f.startswith(q_fold):
            tier = 1
        elif q_raw in short_l or q_raw in name_l or q_fold in short_f or q_fold in name_f:
            tier = 2
        else:
            tier = 3

        is_island = 1 if item.get("isIsland") else 0
        map_level = int(item.get("mapLevel") or 0)
        admin = str(item.get("adminLevel") or "")
        admin_rank = 0 if any(k in admin for k in ("省會", "省会", "省級", "省级", "地級", "地级")) else 1
        word_count = int(item.get("wordCount") or 0)
        orig_idx = int(item.get("origIdx") or 0)
        return (tier, is_island, -map_level, admin_rank, len(name_l), -word_count, orig_idx)

    def _public_item_meta(self, item: dict[str, Any], with_probe: bool = False, conn: sqlite3.Connection | None = None) -> dict[str, Any]:
        probe = self._probe_dialect(item, conn=conn) if with_probe else self._probe_cache.get(item["langKey"])
        if probe is None:
            synth_tier = "lookup_only" if item.get("isNonIpaMeta") else "ipa_ready"
            probe_reason = "词表元数据标注为非 IPA 方案" if item.get("isNonIpaMeta") else ""
        else:
            synth_tier = probe["synthTier"]
            probe_reason = probe.get("probeReason", "")
        return {
            "langKey": item["langKey"],
            "name": item["name"],
            "shortName": item["shortName"],
            "location": item["location"],
            "province": item["province"],
            "atlasPartition": item["atlasPartition"],
            "partition": item["partition"],
            "wordCount": item["wordCount"],
            "toneSummary": item["toneSummary"],
            "sourceBook": item["sourceBook"],
            "reference": item["reference"],
            "isHistorical": item["isHistorical"],
            "isMicro": item["isMicro"],
            "isToneless": bool(probe.get("isToneless")) if probe is not None and "isToneless" in probe else bool(item.get("isTonelessMeta")),
            "synthTier": synth_tier,
            "probeReason": probe_reason,
            "duplicateBuiltinId": item.get("duplicateBuiltinId") or "",
            "duplicateKind": item.get("duplicateKind") or "",
        }

    def get_catalog(
        self,
        *,
        group_by: str = "province",
        region: str = "",
        partition: str = "",
        query: str = "",
        ipa_only: bool = True,
        history_only: bool = False,
        hide_builtin_dups: bool = False,
        lang_keys: list[str] | None = None,
        limit: int = 120,
        offset: int = 0,
    ) -> dict[str, Any]:
        with self._lock:
            rows = list(self._info_rows)
            probe_snap = dict(self._probe_cache)
        if not rows:
            return {"ok": True, "total": 0, "facets": [], "items": []}

        q_raw = query.strip().lower()
        q_fold = self._fold_zh(query.strip()) if q_raw else ""
        key_set = {k.strip() for k in lang_keys if k and k.strip()} if lang_keys is not None else None
        filtered: list[dict[str, Any]] = []
        facet_counts: dict[str, int] = {}

        for item in rows:
            if key_set is not None and item["langKey"] not in key_set:
                continue
            cached_probe = probe_snap.get(item["langKey"])
            if ipa_only:
                if item.get("isNonIpaMeta"):
                    continue
                if cached_probe is not None and cached_probe.get("synthTier") == "lookup_only":
                    continue
            if history_only and not item.get("isHistorical"):
                continue
            if hide_builtin_dups and item.get("duplicateKind") == "exact":
                continue
            facet_val = (
                item["province"]
                if group_by == "province"
                else (item["atlasPartition"] or "未分区" if group_by == "atlas" else (item["partition"] or "未分区"))
            )
            facet_counts[facet_val] = facet_counts.get(facet_val, 0) + 1
            if region and item["province"] != region:
                continue
            if partition and item["atlasPartition"] != partition and item["partition"] != partition:
                continue
            if q_raw:
                hay_raw = f"{item['name']} {item['shortName']} {item['location']} {item['partition']} {item['atlasPartition']}".lower()
                hay_fold = item.get("hayFold") or hay_raw
                if q_raw not in hay_raw and q_fold not in hay_fold:
                    continue
            filtered.append(item)

        if q_raw and filtered:
            filtered.sort(key=lambda it: self._rank_item_for_query(it, q_raw, q_fold))

        facets = [{"name": k, "count": v} for k, v in sorted(facet_counts.items(), key=lambda kv: (-kv[1], kv[0]))]
        safe_offset = max(0, offset)
        safe_limit = max(1, min(300, limit))
        sliced = filtered[safe_offset : safe_offset + safe_limit]
        out_items = [self._public_item_meta(item, with_probe=False) for item in sliced]
        return {
            "ok": True,
            "total": len(filtered),
            "facets": facets,
            "items": out_items,
        }

    def lookup_char(
        self,
        raw_char: str,
        *,
        region: str = "",
        partition: str = "",
        query: str = "",
        ipa_only: bool = True,
        history_only: bool = False,
        hide_builtin_dups: bool = False,
        lang_keys: list[str] | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> dict[str, Any]:
        ch = (raw_char or "").strip()
        if not ch:
            return {"ok": True, "char": "", "variants": [], "total": 0, "totalApproximate": False, "items": []}
        first_ch = ch[0]
        variants_map = self._load_char_variants()
        cand_chars = [first_ch]
        for v in sorted(variants_map.get(first_ch, set())):
            if v not in cand_chars:
                cand_chars.append(v)

        key_set = {k.strip() for k in lang_keys if k and k.strip()} if lang_keys is not None else None
        raw_rows_by_lang: dict[str, list[tuple[str, str]]] = {}
        cand_set = set(cand_chars)

        with self._lock:
            schema = dict(self._schema)
            info_rows = list(self._info_rows)
            probe_snap = dict(self._probe_cache)
        has_wide_dialects = any(i.get("inWideTable") for i in info_rows)

        probe_dirty = False
        emitted: list[dict[str, Any]] = []
        remaining_approx = 0
        total_approximate = False
        safe_offset = max(0, offset)
        safe_limit = max(1, min(300, limit))
        target_count = safe_offset + safe_limit

        with self._open_ro_conn() as conn:
            if schema.get("hasMcpdict") and schema.get("charCol") and has_wide_dialects:
                char_col = self._quote_ident(schema["charCol"])
                placeholders = ", ".join("?" for _ in cand_chars)
                rows = conn.execute(
                    f"SELECT * FROM mcpdict WHERE {char_col} IN ({placeholders})",
                    cand_chars,
                ).fetchall()
                cols = schema["mcpCols"]
                rows_sorted = sorted(rows, key=lambda r: 0 if r[cols.index(schema["charCol"])] == first_ch else 1)
                for row in rows_sorted:
                    rec = dict(zip(cols, row))
                    for col, val in rec.items():
                        if col == schema["charCol"] or not val:
                            continue
                        raw_rows_by_lang.setdefault(col, []).append((str(val), ""))

            if schema.get("hasLangs"):
                wcol = self._quote_ident(schema["langsWordCol"])
                lcol = self._quote_ident(schema["langsLangCol"])
                icol = self._quote_ident(schema["langsIpaCol"])
                ncol_name = schema.get("langsNoteCol") or ""
                note_select = f", {self._quote_ident(ncol_name)}" if ncol_name else ", ''"
                rows = []
                if schema.get("langsIsFts5"):
                    fts_q = " OR ".join('"' + c.replace('"', '""') + '"' for c in cand_chars)
                    try:
                        rows = conn.execute(
                            f"SELECT {wcol}, {lcol}, {icol}{note_select} FROM langs WHERE {wcol} MATCH ?",
                            (fts_q,),
                        ).fetchall()
                    except sqlite3.OperationalError:
                        rows = []
                if not rows and not schema.get("langsIsFts5"):
                    placeholders = ", ".join("?" for _ in cand_chars)
                    rows = conn.execute(
                        f"SELECT {wcol}, {lcol}, {icol}{note_select} FROM langs WHERE {wcol} IN ({placeholders})",
                        cand_chars,
                    ).fetchall()

                matched_exact: list[tuple[str, str, str]] = []
                matched_variants: list[tuple[str, str, str]] = []
                for w_val, lang_k, ipa_v, note_v in rows:
                    tokens = [t for t in str(w_val or "").split() if t and t != "□"]
                    if not any(tok in cand_set for tok in tokens):
                        continue
                    lk = str(lang_k or "").strip()
                    iv = str(ipa_v or "").strip()
                    nv = str(note_v or "").strip()
                    if not lk or not iv:
                        continue
                    if first_ch in tokens:
                        matched_exact.append((lk, iv, nv))
                    else:
                        matched_variants.append((lk, iv, nv))
                for lk, iv, nv in matched_exact + matched_variants:
                    raw_rows_by_lang.setdefault(lk, []).append((iv, nv))

            q_raw = query.strip().lower()
            q_fold = self._fold_zh(query.strip()) if q_raw else ""
            candidates: list[tuple[dict[str, Any], list[tuple[str, str]]]] = []
            for item in info_rows:
                lk = item["langKey"]
                if key_set is not None and lk not in key_set:
                    continue
                if history_only and not item.get("isHistorical"):
                    continue
                if hide_builtin_dups and item.get("duplicateKind") == "exact":
                    continue
                if ipa_only:
                    if item.get("isNonIpaMeta"):
                        continue
                    cached_p = probe_snap.get(lk)
                    if cached_p is not None and cached_p.get("synthTier") == "lookup_only":
                        continue
                src_col = item.get("sourceColumn") or lk
                row_cells = raw_rows_by_lang.get(src_col)
                if not row_cells:
                    continue
                if region and item["province"] != region:
                    continue
                if partition and item["atlasPartition"] != partition and item["partition"] != partition:
                    continue
                if q_raw:
                    hay_raw = f"{item['name']} {item['shortName']} {item['location']} {item['partition']} {item['atlasPartition']}".lower()
                    hay_fold = item.get("hayFold") or hay_raw
                    if q_raw not in hay_raw and q_fold not in hay_fold:
                        continue
                candidates.append((item, row_cells))

            if q_raw and candidates:
                candidates.sort(key=lambda pair: self._rank_item_for_query(pair[0], q_raw, q_fold))

            stop_idx = len(candidates)
            for idx, (item, row_cells) in enumerate(candidates):
                if len(emitted) >= target_count:
                    stop_idx = idx
                    break
                lk = item["langKey"]
                was_cached = lk in probe_snap
                probe = self._probe_dialect(item, conn=conn)
                if not was_cached:
                    probe_dirty = True
                if ipa_only and probe["synthTier"] != "ipa_ready":
                    continue

                readings: list[dict[str, str]] = []
                seen_ipas: set[str] = set()
                for cell_text, row_note in row_cells:
                    for rd in normalize_mcpdict_item_cell(item, cell_text):
                        if rd["ipa"] in seen_ipas:
                            continue
                        seen_ipas.add(rd["ipa"])
                        if row_note and row_note not in rd.get("note", ""):
                            rd["note"] = f"{row_note}；{rd['note']}" if rd.get("note") else row_note
                        readings.append(rd)

                raw_cell = " / ".join(c for c, _ in row_cells[:6])
                if ipa_only and not readings:
                    continue
                if not readings:
                    readings = [
                        {
                            "ipa": raw_cell.strip(),
                            "raw": raw_cell.strip(),
                            "toneClass": "",
                            "toneName": "",
                            "variantTag": "",
                            "note": probe.get("probeReason") or "原始条目（未转可合成 IPA）",
                        }
                    ]
                meta = self._public_item_meta(item, with_probe=True, conn=conn)
                meta["readings"] = readings
                meta["rawCell"] = raw_cell
                emitted.append(meta)

            if stop_idx < len(candidates):
                for rem_item, _ in candidates[stop_idx:]:
                    cached_p = probe_snap.get(rem_item["langKey"])
                    if cached_p is None:
                        if not ipa_only or not rem_item.get("isNonIpaMeta"):
                            remaining_approx += 1
                            total_approximate = True
                    elif not ipa_only or cached_p.get("synthTier") == "ipa_ready":
                        remaining_approx += 1

        if probe_dirty:
            self._save_probe_cache()
        sliced = emitted[safe_offset : safe_offset + safe_limit]
        return {
            "ok": True,
            "char": first_ch,
            "variants": cand_chars,
            "total": len(emitted) + remaining_approx,
            "totalApproximate": total_approximate,
            "items": sliced,
        }

    def export_dialect(self, lang_key: str) -> dict[str, Any]:
        lk = (lang_key or "").strip()
        if not lk:
            raise ValueError("请指定要导出的方言标识符")
        with self._lock:
            item = self._info_by_key.get(lk)
            schema = dict(self._schema)
            was_cached = lk in self._probe_cache
        if not item:
            raise ValueError(f"汉字音典中未找到方言点：{lk}")

        variants_map = self._load_char_variants()
        src_col = str(item.get("sourceColumn") or lk)
        char_readings: dict[str, list[dict[str, Any]]] = {}
        total_rows = 0
        skipped_rows = 0

        def _merge_reading_into_bucket(bucket: list[dict[str, Any]], r: dict[str, Any]) -> None:
            for existing in bucket:
                if existing["ipa"] == r["ipa"]:
                    r_tags = r.get("tags") or []
                    if r_tags:
                        merged = list(existing.get("tags") or [])
                        for tag in r_tags:
                            if tag not in merged:
                                merged.append(tag)
                        existing["tags"] = merged
                    if r.get("gloss") and not existing.get("gloss"):
                        existing["gloss"] = r["gloss"]
                    return
            cloned = dict(r)
            if "tags" in r:
                cloned["tags"] = list(r["tags"])
            bucket.append(cloned)

        with self._open_ro_conn() as conn:
            self._probe_dialect(item, conn=conn)
            meta = self._public_item_meta(item, with_probe=True, conn=conn)
            if item.get("inWideTable") and schema.get("hasMcpdict") and schema.get("charCol"):
                if src_col not in set(schema.get("mcpCols") or []):
                    raise ValueError(f"安全校验拒绝未在表列白名单中的方言键：{src_col}")
                char_q = self._quote_ident(schema["charCol"])
                col_q = self._quote_ident(src_col)
                cur = conn.execute(
                    f"SELECT {char_q}, {col_q} FROM mcpdict WHERE {col_q} IS NOT NULL AND {col_q} != ''"
                )
                for raw_ch, raw_cell in cur:
                    ch = str(raw_ch or "").strip()
                    if not ch:
                        continue
                    total_rows += 1
                    norms = normalize_mcpdict_item_cell(item, str(raw_cell))
                    if not norms:
                        skipped_rows += 1
                        continue
                    bucket = char_readings.setdefault(ch, [])
                    for r in norms:
                        _merge_reading_into_bucket(bucket, r)
            elif schema.get("hasLangs"):
                wcol = self._quote_ident(schema["langsWordCol"])
                lcol = self._quote_ident(schema["langsLangCol"])
                icol = self._quote_ident(schema["langsIpaCol"])
                ncol_name = schema.get("langsNoteCol") or ""
                note_select = f", {self._quote_ident(ncol_name)}" if ncol_name else ", ''"
                cur = None
                if schema.get("langsIsFts5"):
                    fts_lang = '"' + src_col.replace('"', '""') + '"'
                    try:
                        cur = conn.execute(
                            f"SELECT {wcol}, {icol}{note_select} FROM langs WHERE {lcol} MATCH ? AND {lcol} = ? AND {icol} IS NOT NULL AND {icol} != ''",
                            (fts_lang, src_col),
                        )
                    except sqlite3.OperationalError:
                        cur = None
                if cur is None:
                    cur = conn.execute(
                        f"SELECT {wcol}, {icol}{note_select} FROM langs WHERE {lcol} = ? AND {icol} IS NOT NULL AND {icol} != ''",
                        (src_col,),
                    )
                if cur is not None:
                    for raw_w, raw_cell, raw_note in cur:
                        words = [t.strip() for t in str(raw_w or "").split() if t.strip() and t.strip() != "□"]
                        if not words:
                            continue
                        total_rows += 1
                        norms = normalize_mcpdict_item_cell(item, str(raw_cell))
                        if not norms:
                            skipped_rows += 1
                            continue
                        row_note = str(raw_note or "").strip()
                        if row_note:
                            row_tags, row_gloss = extract_reading_tags_from_note(row_note)
                            for r in norms:
                                if row_tags:
                                    merged = list(r.get("tags") or [])
                                    for tag in row_tags:
                                        if tag not in merged:
                                            merged.append(tag)
                                    r["tags"] = merged
                                if row_gloss:
                                    prev_g = str(r.get("gloss") or "")
                                    if row_gloss not in prev_g:
                                        r["gloss"] = f"{prev_g} · {row_gloss}"[:40] if prev_g else row_gloss
                                if row_note not in r.get("note", ""):
                                    r["note"] = f"{row_note}；{r['note']}" if r.get("note") else row_note
                        for w in words:
                            bucket = char_readings.setdefault(w, [])
                            for r in norms:
                                _merge_reading_into_bucket(bucket, r)
            else:
                raise ValueError("数据库不包含可导出的方言字表列")

        if not was_cached:
            self._save_probe_cache()

        # Add simplified/traditional alias entries where single-char variant is missing
        expanded: dict[str, list[dict[str, Any]]] = dict(char_readings)
        for ch, list_r in char_readings.items():
            if len(ch) != 1:
                continue
            for v in variants_map.get(ch, set()):
                if v != ch and len(v) == 1 and v not in expanded:
                    expanded[v] = list_r

        entries_out: list[dict[str, Any]] = []
        for word, list_r in expanded.items():
            primary = list_r[0]
            alts = [r["ipa"] for r in list_r[1:]]
            note_parts = [primary["note"]] if primary["note"] else []
            if len(list_r) > 1:
                note_parts.append("又音：" + " / ".join(alts[:4]))
            has_any_tag = any(bool(r.get("tags")) for r in list_r)
            has_multi_gloss = len(list_r) > 1 and any(bool(r.get("gloss")) for r in list_r)
            row_out: dict[str, Any] = {
                "word": word,
                "ipa": primary["ipa"],
                "altIpas": alts,
                "note": "；".join(p for p in note_parts if p),
            }
            if has_any_tag or has_multi_gloss:
                readings_meta: list[dict[str, Any]] = []
                for r in list_r:
                    rm: dict[str, Any] = {"ipa": r["ipa"]}
                    if r.get("tags"):
                        rm["tags"] = list(r["tags"])
                    if r.get("gloss"):
                        rm["note"] = str(r["gloss"])
                    readings_meta.append(rm)
                row_out["readings"] = readings_meta
            entries_out.append(row_out)

        return {
            "ok": True,
            "dialect": meta,
            "totalRows": total_rows,
            "validCount": len(entries_out),
            "skippedCount": skipped_rows,
            "cleanerVersion": CLEANER_VERSION,
            "entries": entries_out,
        }


MCPDICT_BRIDGE = McpDictBridge()
