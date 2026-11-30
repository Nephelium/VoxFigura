"""Compile the exact bundled text2ipa lexicon records for browser lookup."""
from array import array
import importlib
import marshal
from pathlib import Path
import sys
from types import ModuleType


def packed_table(entries):
    words = sorted(entries)
    offsets = array("I", [0])
    values = bytearray()
    for word in words:
        values.extend(marshal.dumps(entries[word], 4))
        offsets.append(len(values))
    if offsets.itemsize != 4:
        raise RuntimeError("Browser lexicon format requires 32-bit offsets")
    if sys.byteorder != "little":
        offsets.byteswap()
    return words, offsets.tobytes(), bytes(values)


def main(kind, provenance):
    root = Path(__file__).resolve().parents[1]
    package_root = root / "engine/model_bundle/packages/kf_ipa_synth"
    # This matches the browser import without loading the package's synth-only modules.
    package = ModuleType("kf_ipa_synth")
    package.__path__ = [str(package_root / "kf_ipa_synth")]
    sys.modules[package.__name__] = package
    text = importlib.import_module("kf_ipa_synth.text2ipa")
    if kind == "mandarin":
        source = package_root / "assets/lexicon"
        # Build from the checked-in versions, independent of the desktop's dictionary overrides.
        text._STD_BEIJING_IPA_JSON = source / "mandarin_beijing_ipa.json"
        text._MANDARIN_CHINA_DICT = source / "mandarin_china_mfa.dict"
        text._MANDARIN_GEN_DICT = source / "mandarin_mfa.dict"
        mfa, max_len = text._load_zh_lexicon()
        data = (max_len, packed_table(text._load_zh_beijing_lexicon()), packed_table(mfa))
    elif kind == "english":
        data = packed_table(text._load_cmu_lexicon())
    else:
        raise ValueError(f"Unknown browser lexicon: {kind}")
    sys.stdout.buffer.write(marshal.dumps((1, kind, provenance, data), 4))


if __name__ == "__main__":
    main(*sys.argv[1:])
