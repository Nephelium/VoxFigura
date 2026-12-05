"""Export exact JD2 default tract poses from the shared M33 IPA2Tract pose bank."""
import json
from pathlib import Path
import sys

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
ENGINE = ROOT / "engine"
PACKAGE = ENGINE / "model_bundle/packages/kf_ipa_synth"
sys.path[:0] = [str(ENGINE), str(PACKAGE)]

from kf_ipa_synth.phonetics import _EXTRA_32_SPECS, _IPA_SPECS, _OVERRIDE_32_SPECS
from m33_onnx_runtime import (
    M33_TO_VTL19,
    denormalize_m33,
    load_canonical_m33_poses,
    lookup_canonical_m33_pose_norm,
)
from validation import TRACT19_JD2_MAX, TRACT19_JD2_MIN


def main():
    canonical = Path(sys.argv[1])
    bank = load_canonical_m33_poses(canonical)
    path = ROOT / "public/data/ipa-plus-catalog.json"
    entries = json.loads(path.read_text(encoding="utf-8"))["entries"]
    symbols = set(bank.get("poses_norm", {}).keys()) | set(bank.get("closure_poses_norm", {}).keys())
    symbols.update(_IPA_SPECS.keys() | _EXTRA_32_SPECS.keys() | _OVERRIDE_32_SPECS.keys())
    for entry in entries:
        if entry.get("system") not in ("ipa", "extipa"):
            continue
        for field in ("insertText", "display"):
            value = entry.get(field)
            if isinstance(value, str) and value and len(value) <= 64:
                symbols.add(value)
    ordered = sorted(symbols)

    def _lookup_19(ipa: str, is_closure: bool) -> list[float]:
        pose_norm = lookup_canonical_m33_pose_norm(bank, ipa, is_closure=is_closure)
        phys33 = denormalize_m33(pose_norm)
        tract19 = np.clip(phys33[M33_TO_VTL19].astype(np.float64), TRACT19_JD2_MIN, TRACT19_JD2_MAX)
        return [round(float(v), 6) for v in tract19]

    output = {ipa: [_lookup_19(ipa, False), _lookup_19(ipa, True)] for ipa in ordered}
    sys.stdout.write(json.dumps(output, ensure_ascii=False, allow_nan=False, separators=(",", ":")))


if __name__ == "__main__":
    main()
