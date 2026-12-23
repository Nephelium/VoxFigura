"""Tests for unified multi-format audio decoding (`engine/audio_io.py`)."""
from __future__ import annotations

from io import BytesIO
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import numpy as np
import soundfile as sf

ENGINE_DIR = Path(__file__).resolve().parents[1]
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from audio_io import (  # noqa: E402
    AudioDurationError,
    decode_audio_bytes,
    decode_audio_path,
    find_ffmpeg,
    has_recognized_audio_magic,
    safe_audio_suffix,
    transcode_to_wav_bytes,
    validate_audio_header_safe,
)
from onnx_frontends import load_audio_16k  # noqa: E402


def _make_sine(sr: int = 24000, duration_s: float = 0.25, freq_hz: float = 440.0, channels: int = 1) -> np.ndarray:
    t = np.arange(int(round(sr * duration_s)), dtype=np.float32) / float(sr)
    sig = 0.5 * np.sin(2.0 * np.pi * freq_hz * t).astype(np.float32)
    if channels == 1:
        return sig
    return np.column_stack([sig, 0.5 * sig])


def _encode_sf(sig: np.ndarray, sr: int, fmt: str, subtype: str | None = None) -> bytes:
    buf = BytesIO()
    sf.write(buf, sig, sr, format=fmt, subtype=subtype)
    return buf.getvalue()


def _encode_ffmpeg(wav_bytes: bytes, out_ext: str, codec_args: list[str]) -> bytes:
    ff = find_ffmpeg()
    if not ff:
        raise unittest.SkipTest("FFmpeg not available in test environment")
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / "in.wav"
        dst = Path(tmp) / f"out{out_ext}"
        src.write_bytes(wav_bytes)
        proc = subprocess.run(
            [ff, "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", str(src), *codec_args, str(dst)],
            capture_output=True,
            timeout=30,
            check=False,
        )
        if proc.returncode != 0 or not dst.is_file():
            raise unittest.SkipTest(f"FFmpeg encoder unavailable for {out_ext}: {proc.stderr.decode('utf-8', 'replace')}")
        return dst.read_bytes()


class AudioIoTests(unittest.TestCase):
    def test_soundfile_formats_flac_aiff_ogg_wav(self) -> None:
        sig = _make_sine(sr=44100, duration_s=0.3, channels=2)
        for fmt, subtype, ext in (
            ("WAV", "PCM_16", ".wav"),
            ("FLAC", "PCM_24", ".flac"),
            ("AIFF", "PCM_16", ".aiff"),
            ("OGG", "VORBIS", ".ogg"),
        ):
            raw = _encode_sf(sig, 44100, fmt, subtype)
            decoded, sr = decode_audio_bytes(raw, mono=False, filename=f"clip{ext}")
            self.assertEqual(sr, 44100, msg=fmt)
            self.assertEqual(decoded.shape[1], 2, msg=fmt)
            self.assertAlmostEqual(decoded.shape[0] / sr, 0.3, delta=0.03, msg=fmt)

            wav_out = transcode_to_wav_bytes(raw, filename=f"clip{ext}")
            self.assertEqual(wav_out[:4], b"RIFF")
            self.assertEqual(wav_out[8:12], b"WAVE")
            check, check_sr = sf.read(BytesIO(wav_out), dtype="float32", always_2d=True)
            self.assertEqual(check_sr, 44100)
            self.assertEqual(check.shape[1], 2)

            mono_16k, sr16 = decode_audio_bytes(raw, target_sr=16000, mono=True, filename=f"clip{ext}")
            self.assertEqual(sr16, 16000)
            self.assertEqual(mono_16k.ndim, 1)
            self.assertAlmostEqual(len(mono_16k) / 16000.0, 0.3, delta=0.03)

    def test_ffmpeg_fallback_formats_m4a_mp3_webm_wma(self) -> None:
        sig = _make_sine(sr=24000, duration_s=0.35, channels=1)
        src_wav = _encode_sf(sig, 24000, "WAV", "PCM_16")
        cases = [
            (".m4a", ["-c:a", "aac", "-b:a", "128k"]),
            (".m4a", ["-c:a", "alac"]),
            (".mp3", ["-c:a", "libmp3lame", "-b:a", "128k"]),
            (".webm", ["-c:a", "libopus", "-b:a", "96k"]),
            (".wma", ["-c:a", "wmav2", "-b:a", "128k"]),
        ]
        for ext, args in cases:
            encoded = _encode_ffmpeg(src_wav, ext, args)
            wav_out = transcode_to_wav_bytes(encoded, filename=f"sample{ext}")
            self.assertEqual(wav_out[:4], b"RIFF", msg=f"{ext} {args}")
            self.assertEqual(wav_out[8:12], b"WAVE", msg=f"{ext} {args}")
            mono_16k, sr16 = decode_audio_bytes(encoded, target_sr=16000, mono=True, filename=f"sample{ext}")
            self.assertEqual(sr16, 16000)
            self.assertGreater(len(mono_16k), 2500)
            self.assertGreater(float(np.max(np.abs(mono_16k))), 0.1)

    def test_load_audio_16k_accepts_flac_and_enforces_duration(self) -> None:
        sig = _make_sine(sr=48000, duration_s=0.5, channels=1)
        raw = _encode_sf(sig, 48000, "FLAC", "PCM_16")
        with tempfile.NamedTemporaryFile(suffix=".flac", delete=False) as tf:
            tf.write(raw)
            path = Path(tf.name)
        try:
            loaded = load_audio_16k(path, max_duration_sec=1.0)
            self.assertEqual(loaded.dtype, np.float32)
            self.assertAlmostEqual(len(loaded) / 16000.0, 0.5, delta=0.02)

            with self.assertRaises(AudioDurationError):
                load_audio_16k(path, max_duration_sec=0.2)

            truncated = load_audio_16k(path, max_duration_sec=0.2, allow_truncate=True)
            self.assertAlmostEqual(len(truncated) / 16000.0, 0.2, delta=0.02)
        finally:
            path.unlink(missing_ok=True)

    def test_security_rejects_playlists_and_unknown_magic_allows_amr_and_nist(self) -> None:
        for bad in (
            b"ffconcat version 1.0\nfile /etc/passwd\n",
            b"#EXTM3U\nhttp://example.invalid/a.mp3\n",
            b"<!DOCTYPE html><html></html>",
            b"#!/bin/sh\necho hi\n",
            b"random garbage bytes not audio header",
        ):
            with self.assertRaises(ValueError):
                validate_audio_header_safe(bad, "evil.bin", require_magic=True)
            with self.assertRaises(ValueError):
                decode_audio_bytes(bad, filename="evil.bin")

        self.assertTrue(has_recognized_audio_magic(b"#!AMR\n\x00\x00"))
        validate_audio_header_safe(b"#!AMR\n\x00\x00", "voice.amr", require_magic=True)
        self.assertTrue(has_recognized_audio_magic(b"NIST_1A\n   1024\n"))
        self.assertEqual(safe_audio_suffix("hello/../../evil.sh"), ".bin")
        self.assertEqual(safe_audio_suffix("recording.FLAC"), ".flac")
        self.assertEqual(safe_audio_suffix("sample.aiff"), ".aiff")

    def test_decode_audio_path_missing_raises_file_not_found(self) -> None:
        with self.assertRaises(FileNotFoundError):
            decode_audio_path(Path("nonexistent_audio_12345.flac"))


if __name__ == "__main__":
    unittest.main()
