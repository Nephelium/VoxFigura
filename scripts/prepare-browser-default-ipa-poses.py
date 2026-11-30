"""Export exact JD2 default tract poses from the shared IPA2Tract pose bank."""
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / "engine/model_bundle/packages/kf_ipa_synth"
sys.path.insert(0, str(PACKAGE))

from kf_ipa_synth.phonetics import _EXTRA_32_SPECS, _IPA_SPECS, _OVERRIDE_32_SPECS
from kf_ipa_synth.pose_bank import PoseBank


def main():
    canonical = Path(sys.argv[1])
    fallback = PACKAGE / "assets/jd2_starter_fallback_poses.json"
    bank = PoseBank(canonical_json=canonical, fallback_json=fallback)
    path = ROOT / "public/data/ipa-plus-catalog.json"
    entries = json.loads(path.read_text(encoding="utf-8"))["entries"]
    symbols = set(bank.poses) | set(bank.closure_poses) | set(bank.fallback_poses)
    symbols.update(_IPA_SPECS.keys() | _EXTRA_32_SPECS.keys() | _OVERRIDE_32_SPECS.keys())
    for entry in entries:
        if entry.get("system") not in ("ipa", "extipa"):
            continue
        for field in ("insertText", "display"):
            value = entry.get(field)
            if isinstance(value, str) and value and len(value) <= 64:
                symbols.add(value)
    ordered = sorted(symbols)
    released = bank.lookup_tract19([{"ipa": ipa, "closure": False} for ipa in ordered])
    closed = bank.lookup_tract19([{"ipa": ipa, "closure": True} for ipa in ordered])
    output = {ipa: [release, closure] for ipa, release, closure in zip(ordered, released, closed)}
    sys.stdout.write(json.dumps(output, ensure_ascii=False, allow_nan=False, separators=(",", ":")))


if __name__ == "__main__":
    main()
