"""Prepare & lock complete browser web parity assets (embeddings, formants, evidence, lazy ONNX, and IPA/VoQS MP3+anim)."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from math import gcd
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

import numpy as np
import onnxruntime as ort
from scipy.signal import resample_poly
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
ENGINE_DIR = ROOT / "engine"
WEB_SYNTH = ROOT / "assets" / "web-synthesis"
WEB_IPA = ROOT / "assets" / "web-ipa-references"
LOCK_FILE = WEB_SYNTH / "inputs.lock.json"

sys.path.insert(0, str(ENGINE_DIR))
import ipa_reference_library  # noqa: E402
import onnx_frontends as ofr  # noqa: E402
import voqs_reference  # noqa: E402

SPEAKER_MODEL = ROOT / ".cache" / "custom-models" / "batch2_v4" / "vox2spk_v2_1_web_fp16s.onnx"
TRANSCODE_KBPS = "192k"

ASSET_SPECS = [
    ("IPA2Tract-Lite", "onnx"),
    ("Text2Prosody-Lite", "onnx"),
    ("Tract2Area-Proxy", "onnx"),
    ("Tract2Vox-Lite", "onnx"),
    ("Vox2Spk-Lite", "onnx"),
    ("Vox2Tract-Lite", "onnx"),
    ("DPDFNet", "onnx"),
    ("canonical-ipa-poses-narrow", "json"),
    ("default-ipa-poses", "vfpack"),
    ("phonetic-lexicon-mandarin", "vfpack"),
    ("phonetic-lexicon-english", "vfpack"),
    ("tract2vox-noise", "f32"),
    ("synthesis-preview-embedding", "f32"),
    ("synthesis-female-embedding", "f32"),
    ("ipa-recorded-poses", "json"),
    ("ipa-reference-evidence", "vfpack"),
    ("formants-recorded", "json"),
    ("formants-transfer-JD2", "json"),
    ("formants-transfer-W02", "json"),
    ("formants-transfer-M01", "json"),
    ("formants-transfer-JD2-2D", "json"),
    ("formants-transfer-W02-2D", "json"),
]


def _extract_speaker_f32(sess: ort.InferenceSession, audio_path: Path, out_path: Path) -> None:
    wav, sr = sf.read(str(audio_path), dtype="float32")
    if wav.ndim > 1:
        wav = wav.mean(axis=1)
    if sr != 16000:
        g = gcd(sr, 16000)
        wav = resample_poly(wav, 16000 // g, sr // g).astype(np.float32)
    max_len = 10 * 16000
    start = max(0, (len(wav) - max_len) // 2)
    clip = np.ascontiguousarray(wav[start : start + max_len], dtype=np.float32)
    log_mel = ofr.extract_cmn_logmel_spk(clip)
    emb = sess.run(["spk_emb"], {"log_mel": log_mel})[0][0].astype(np.float32)
    norm = float(np.linalg.norm(emb))
    if emb.shape != (512,) or not np.isfinite(norm) or norm < 1e-6:
        raise RuntimeError(f"Invalid speaker embedding extracted from {audio_path}")
    emb = (emb / norm).astype("<f4")
    out_path.write_bytes(emb.tobytes())
    print(f"Exported speaker embedding: {out_path.name} ({out_path.stat().st_size} bytes)")


def _round_floats(obj: object, digits: int = 4) -> object:
    if isinstance(obj, float):
        return round(obj, digits)
    if isinstance(obj, list):
        return [_round_floats(item, digits) for item in obj]
    if isinstance(obj, dict):
        return {k: _round_floats(v, digits) for k, v in obj.items()}
    return obj


def _write_minified_json(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False),
        encoding="utf-8",
    )


def prepare_web_synthesis() -> None:
    WEB_SYNTH.mkdir(parents=True, exist_ok=True)
    if not SPEAKER_MODEL.is_file():
        raise FileNotFoundError(f"Missing batch2 web speaker model: {SPEAKER_MODEL}")
    sess = ort.InferenceSession(str(SPEAKER_MODEL), providers=["CPUExecutionProvider"])
    _extract_speaker_f32(
        sess,
        ROOT / "public" / "onboarding" / "demo_zh_spkA.mp3",
        WEB_SYNTH / "synthesis-preview-embedding.f32",
    )
    _extract_speaker_f32(
        sess,
        ROOT / "public" / "onboarding" / "demo_zh_spkB.mp3",
        WEB_SYNTH / "synthesis-female-embedding.f32",
    )

    subprocess.run([sys.executable, "-B", str(ROOT / "scripts" / "prepare-browser-measurements.py")], cwd=str(ROOT), check=True)
    meas_dir = ROOT / ".cache" / "browser-measurements"
    shutil.copy2(meas_dir / "recorded.json", WEB_SYNTH / "formants-recorded.json")
    for spk in ("JD2", "W02", "M01", "JD2-2D", "W02-2D"):
        shutil.copy2(meas_dir / f"transfer-{spk}.json", WEB_SYNTH / f"formants-transfer-{spk}.json")

    shutil.copy2(ENGINE_DIR / "reference_library" / "poses.json", WEB_SYNTH / "ipa-recorded-poses.json")
    subprocess.run(
        [
            sys.executable, "-B",
            str(ROOT / "scripts" / "prepare-browser-ipa-reference.py"),
            "--output", str(WEB_SYNTH / "ipa-reference-evidence.vfpack"),
        ],
        cwd=str(ROOT),
        check=True,
    )

    model_copies = [
        (SPEAKER_MODEL, WEB_SYNTH / "Vox2Spk-Lite.onnx"),
        (ROOT / ".cache" / "custom-models" / "batch2_v4" / "vox2tract_align_v4_flywheel_fp16s.onnx", WEB_SYNTH / "Vox2Tract-Lite.onnx"),
        (ENGINE_DIR / "model_bundle" / "ptb" / "resources" / "neural" / "dpdfnet2_48khz_hr.onnx", WEB_SYNTH / "DPDFNet.onnx"),
    ]
    for src, dst in model_copies:
        if not src.is_file():
            raise FileNotFoundError(f"Missing model file: {src}")
        shutil.copy2(src, dst)
        print(f"Copied lazy model: {dst.name} ({dst.stat().st_size} bytes)")

    lock_data: dict[str, dict[str, object]] = {}
    for asset_id, ext in ASSET_SPECS:
        file_path = WEB_SYNTH / f"{asset_id}.{ext}"
        if not file_path.is_file():
            raise FileNotFoundError(f"Expected locked web-synthesis asset missing: {file_path}")
        raw = file_path.read_bytes()
        lock_data[asset_id] = {
            "extension": ext,
            "bytes": len(raw),
            "sha256": sha256(raw).hexdigest(),
        }
    LOCK_FILE.write_text(json.dumps(lock_data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Updated {LOCK_FILE} with {len(lock_data)} assets.")


def prepare_web_ipa_references() -> None:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg not found on PATH; required to encode web IPA MP3 references")

    if WEB_IPA.exists():
        shutil.rmtree(WEB_IPA)
    (WEB_IPA / "audio").mkdir(parents=True, exist_ok=True)
    (WEB_IPA / "anim").mkdir(parents=True, exist_ok=True)
    (WEB_IPA / "voqs").mkdir(parents=True, exist_ok=True)
    (WEB_IPA / "trill-demos").mkdir(parents=True, exist_ok=True)

    playback_records = ipa_reference_library.playback_index()
    trill_records = ipa_reference_library.trill_demos()
    _write_minified_json(WEB_IPA / "index.json", {"ok": True, "records": playback_records})
    _write_minified_json(WEB_IPA / "trill-demos" / "index.json", {"ok": True, "records": trill_records})

    by_id = {entry["id"]: entry for entry in playback_records}
    target_ids: list[str] = [entry["id"] for entry in playback_records if entry.get("exists")]
    for demo in trill_records:
        if demo["id"] not in target_ids:
            target_ids.append(demo["id"])

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_root = Path(tmpdir)

        def export_one(entry_id: str) -> tuple[bool, bool, bool]:
            got_audio = False
            got_anim = False
            got_voqs = False
            audio_res = ipa_reference_library.load_resource(entry_id, "audio", None, audio_gain="peak")
            if audio_res is not None:
                wav_bytes, _ = audio_res
                src_wav = tmp_root / f"{entry_id}.wav"
                src_wav.write_bytes(wav_bytes)
                dst_mp3 = WEB_IPA / "audio" / f"{entry_id}.mp3"
                subprocess.run(
                    [
                        ffmpeg, "-y", "-nostdin", "-hide_banner", "-loglevel", "error",
                        "-i", str(src_wav),
                        "-map", "0:a:0", "-map_metadata", "-1", "-id3v2_version", "0",
                        "-c:a", "libmp3lame", "-b:a", TRANSCODE_KBPS,
                        str(dst_mp3),
                    ],
                    check=True,
                )
                got_audio = True

            anim_res = ipa_reference_library.load_resource(entry_id, "animation", None)
            if anim_res is not None:
                anim_bytes, _ = anim_res
                anim_obj = json.loads(anim_bytes.decode("utf-8"))
                _write_minified_json(WEB_IPA / "anim" / f"{entry_id}.json", _round_floats(anim_obj, 4))
                got_anim = True

            entry = by_id.get(entry_id)
            if entry and entry.get("voqs"):
                track_obj = voqs_reference.track(entry_id)
                if track_obj is not None:
                    _write_minified_json(WEB_IPA / "voqs" / f"{entry_id}.json", _round_floats(track_obj, 4))
                    got_voqs = True

            return got_audio, got_anim, got_voqs

        with ThreadPoolExecutor(max_workers=8) as pool:
            stats = list(pool.map(export_one, target_ids))

    total_bytes = sum(p.stat().st_size for p in WEB_IPA.rglob("*") if p.is_file())
    print(
        f"Exported web-ipa-references: {sum(a for a, _, _ in stats)} MP3 audio, "
        f"{sum(b for _, b, _ in stats)} animations, {sum(c for _, _, c in stats)} VoQS tracks "
        f"({total_bytes / (1024 * 1024):.2f} MiB total)"
    )


if __name__ == "__main__":
    prepare_web_synthesis()
    prepare_web_ipa_references()
