"""Prepare local-only IPA reference trajectory evidence for the browser build.

Run with the desktop engine Python from the repo root:
    python -B scripts/prepare-browser-ipa-reference.py

The output contains trajectories, release timestamps, and normalized stop pose
windows. Original recordings stay in the desktop reference library.
"""

import argparse
import gzip
from hashlib import sha256
import json
from pathlib import Path
import sys

import soundfile as sf


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUTPUT = ROOT / ".cache" / "web-local-ipa-reference-evidence.json.gz"
sys.path.insert(0, str(ROOT / "engine"))

from ipa_articulation import _references, _release_sample, _stop_windows
from ipa_reference_library import LIBRARY, index, recording_path


def export_references():
    bundle = {"index": [], "trajectories": {}, "releases": {}, "stop_windows": {}}
    for take in index():
        if not take["exists"] or take["excluded"] or not take["animation"]:
            continue
        take_id = take["id"]
        phones = [
            {name: phone[name] for name in ("label", "start_s", "end_s")}
            for phone in take["phones"]
        ]
        bundle["index"].append({"id": take_id, "exists": True, "excluded": False, "animation": True, "phones": phones})
        try:
            content = json.loads((LIBRARY / f"{take_id}.json").read_text(encoding="utf-8"))
            bundle["trajectories"][take_id] = content["m27_50hz_pa"]
        except (OSError, ValueError, KeyError, TypeError):
            continue
        try:
            audio, rate = sf.read(recording_path(take), dtype="float32", always_2d=True)
            audio = audio.mean(axis=1)
        except (OSError, RuntimeError, ValueError):
            continue
        evidence = []
        for phone in phones:
            start, end = phone["start_s"], phone["end_s"]
            release = _release_sample(audio, rate, start, end)
            if release is not None:
                evidence.append([start, end, release])
        if evidence:
            bundle["releases"][take_id] = evidence

    for key in sorted(_references()):
        windows = _stop_windows(key)
        if windows:
            bundle["stop_windows"][key] = [[closed.tolist(), release.tolist()] for closed, release in windows]
    return bundle


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    output = parser.parse_args().output.resolve()
    bundle = export_references()
    output.parent.mkdir(parents=True, exist_ok=True)
    # An empty embedded filename and fixed timestamp make repeated exports comparable.
    with output.open("wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as compressed:
        compressed.write(json.dumps(bundle, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8"))
    data = output.read_bytes()
    print(json.dumps({
        "takes": len(bundle["index"]),
        "trajectories": len(bundle["trajectories"]),
        "release_timestamps": sum(map(len, bundle["releases"].values())),
        "symbols_with_stop_windows": len(bundle["stop_windows"]),
        "bytes": len(data),
        "sha256": sha256(data).hexdigest(),
        "output": str(output),
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
