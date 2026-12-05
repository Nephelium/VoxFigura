"""Prepare local-only browser reference measurements."""
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "engine"))
import ipa_reference_library as library
from vowel_response import measures, SPEAKERS

cache = root / ".cache"
folder = cache / "browser-measurements"
folder.mkdir(parents=True, exist_ok=True)

def write_json(name, data):
    (folder / name).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False), encoding="utf-8")

write_json("recorded.json", library.playback_measurements(library.vowel_formants()))
for speaker in SPEAKERS:
    result = measures(library.index(), library.LIBRARY, speaker)
    write_json("transfer-" + speaker + ".json", library.playback_measurements(result))
    print(speaker, len(result["records"]), flush=True)
