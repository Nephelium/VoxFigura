"""Unified safe multi-format audio decoding for the local VoxFigura Python engine.

Uses `soundfile` (libsndfile: WAV, FLAC, OGG/Vorbis/Opus, MP3, AIFF, CAF, AU, NIST Sphere, RF64, ...)
as the zero-subprocess fast path, and falls back to `ffmpeg` (`VOCALCUT_FFMPEG` -> PATH -> `imageio_ffmpeg`)
for containers libsndfile does not decode directly (M4A/AAC/ALAC, WMA, WebM, AMR, APE, WavPack, AC-3, ...).
"""
from __future__ import annotations

from io import BytesIO
from math import ceil, gcd
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from typing import Any, Dict, Optional, Tuple

import numpy as np
from scipy.signal import resample_poly
import soundfile as sf

SAMPLE_RATE_16K = 16000
SAMPLE_RATE_48K = 48000
MAX_DECODE_WAV_BYTES = 62 * 1024 * 1024

SAFE_AUDIO_EXTENSIONS = frozenset({
    ".wav", ".flac", ".mp3", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".webm",
    ".aif", ".aiff", ".aifc", ".wma", ".amr", ".wv", ".ape", ".caf", ".au",
    ".snd", ".sph", ".nist", ".mka", ".mp2", ".ac3", ".spx", ".tta", ".mpc",
    ".3gp", ".mp4", ".mov", ".mkv", ".w64", ".rf64", ".alac",
})

_BLOCKED_PLAYLIST_PREFIXES = (
    b"ffconcat",
    b"#extm3u",
    b"#ext-x-",
    b"[playlist]",
    b"<asx",
    b"<smil",
    b"#!",
    b"<?xml",
    b"<html",
    b"<!doctype",
)

_BLOCKED_PLAYLIST_SUBSTRINGS = (
    b"ffconcat",
    b"#extm3u",
    b"#ext-x-",
    b"[playlist]",
    b"<asx",
    b"<smil",
)

_MEDIA_MAGIC_PREFIXES = (
    b"RIFF",
    b"RF64",
    b"riff",  # Sony Wave64
    b"fLaC",
    b"OggS",
    b"ID3",
    b"FORM",
    b"caff",
    b".snd",
    b"#!AMR",
    b"wvpk",
    b"MAC ",
    b"MPCK",
    b"MP+",
    b"TTA1",
    b"NIST_1A",
    b"\x0b\x77",  # AC-3
    b"\x1a\x45\xdf\xa3",  # EBML (WebM / MKV / MKA)
    b"\x30\x26\xb2\x75\x8e\x66\xcf\x11",  # ASF (WMA)
)


class AudioDurationError(ValueError):
    """Raised when an audio clip exceeds the configured duration limit."""


def format_duration_exceeded(actual_sec: float, max_sec: float) -> str:
    actual_txt = f"{actual_sec:.1f}"
    max_txt = f"{max_sec:.1f}"
    if actual_txt == max_txt:
        actual_txt = f"{actual_sec:.2f}"
    return f"音频时长 {actual_txt}s 超过上限 {max_txt}s"


def safe_audio_suffix(filename: str) -> str:
    ext = Path(str(filename or "")).suffix.lower()
    return ext if ext in SAFE_AUDIO_EXTENSIONS else ".bin"


def find_ffmpeg() -> Optional[str]:
    """Locate FFmpeg binary via VOCALCUT_FFMPEG -> PATH -> imageio_ffmpeg."""
    env_ff = (os.environ.get("VOCALCUT_FFMPEG") or "").strip()
    if env_ff and Path(env_ff).is_file():
        return env_ff
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg  # type: ignore[import-untyped]

        candidate = imageio_ffmpeg.get_ffmpeg_exe()
        if candidate and Path(candidate).is_file():
            return candidate
    except Exception:
        pass
    return None


def has_recognized_audio_magic(head_raw: bytes) -> bool:
    """Return True if the file header matches a known audio/media container signature."""
    if not head_raw:
        return False
    if head_raw.startswith(_MEDIA_MAGIC_PREFIXES):
        return True
    if len(head_raw) >= 8 and head_raw[4:8] in (b"ftyp", b"moov", b"mdat", b"wide", b"free"):
        return True
    if len(head_raw) >= 2 and head_raw[0] == 0xFF and (head_raw[1] & 0xE0) == 0xE0:
        return True
    if len(head_raw) >= 2 and head_raw[0] == 0x56 and (head_raw[1] & 0xE0) == 0xE0:
        return True
    if head_raw.startswith(b"\x00\x00") and b"\xff" in head_raw[:512]:
        return True
    return False


def validate_audio_header_safe(
    head_raw: bytes,
    label: str = "audio",
    *,
    require_magic: bool = True,
) -> None:
    """Reject playlist/script payloads and (when required) unrecognized container headers."""
    if not head_raw:
        raise ValueError(f"输入音频为空 ({label})")
    head_stripped = head_raw.lstrip(b"\xef\xbb\xbf \t\r\n").lower()
    for bad_sig in _BLOCKED_PLAYLIST_PREFIXES:
        if head_stripped.startswith(bad_sig) or (
            bad_sig in _BLOCKED_PLAYLIST_SUBSTRINGS and bad_sig in head_stripped
        ):
            if bad_sig == b"#!" and head_raw.startswith(b"#!AMR"):
                continue
            raise ValueError(f"拒绝通过 ffmpeg 解码播放列表或脚本文件 ({label})")
    if require_magic and not has_recognized_audio_magic(head_raw):
        raise ValueError(f"拒绝通过 ffmpeg 解码未识别的容器格式 ({label})")


def extract_speech_mono(data: np.ndarray, sr: int) -> np.ndarray:
    """Convert mono or multi-channel audio to mono speech, stripping an EGG channel if present."""
    arr = np.asarray(data, dtype=np.float32)
    if arr.ndim == 1:
        return arr
    if arr.shape[1] == 1:
        return arr[:, 0]
    if arr.shape[1] == 2:
        c0, c1 = arr[:, 0], arr[:, 1]
        s0, s1 = float(np.std(c0)), float(np.std(c1))
        if s0 > 1e-7 and s1 > 1e-7:
            n = min(len(c0), 65536)
            corr = float(np.corrcoef(c0[:n], c1[:n])[0, 1])
            if corr < 0.85 and int(sr) >= 8000:
                freqs = np.fft.rfftfreq(n, 1.0 / float(sr))
                lo_m = (freqs >= 50.0) & (freqs < 500.0)
                hi_m = (freqs >= 1000.0) & (freqs < min(8000.0, 0.48 * float(sr)))
                if np.any(lo_m) and np.any(hi_m):
                    p0 = np.abs(np.fft.rfft(c0[:n])) ** 2
                    p1 = np.abs(np.fft.rfft(c1[:n])) ** 2
                    r0 = (float(np.sum(p0[hi_m])) + 1e-12) / (float(np.sum(p0[lo_m])) + 1e-12)
                    r1 = (float(np.sum(p1[hi_m])) + 1e-12) / (float(np.sum(p1[lo_m])) + 1e-12)
                    if r1 < 0.025 and r0 >= 5.0 * r1:
                        return c0
                    if r0 < 0.025 and r1 >= 5.0 * r0:
                        return c1
    return arr.mean(axis=1)


def _resample_array(arr: np.ndarray, src_sr: int, dst_sr: int) -> np.ndarray:
    if src_sr == dst_sr:
        return np.asarray(arr, dtype=np.float32)
    g = gcd(int(src_sr), int(dst_sr))
    up, down = int(dst_sr) // g, int(src_sr) // g
    if arr.ndim == 1:
        return resample_poly(arr, up, down).astype(np.float32)
    cols = [resample_poly(arr[:, ch], up, down).astype(np.float32) for ch in range(arr.shape[1])]
    return np.column_stack(cols)


def _decode_with_soundfile(
    sf_file: sf.SoundFile,
    *,
    max_duration_sec: Optional[float],
    allow_truncate: bool,
) -> Tuple[np.ndarray, int]:
    sr = int(sf_file.samplerate)
    if sr <= 0 or sf_file.channels <= 0:
        raise ValueError("导入文件缺少有效音轨")
    if max_duration_sec is not None:
        max_src_allowed = int(round(float(max_duration_sec) * sr))
        if allow_truncate:
            if sf_file.frames > max_src_allowed:
                start_frame = max(0, (sf_file.frames - max_src_allowed) // 2)
                try:
                    sf_file.seek(start_frame)
                except Exception:
                    pass
            data = sf_file.read(frames=max_src_allowed, dtype="float32", always_2d=True)
        elif sf_file.frames > 0 and sf_file.frames > max_src_allowed:
            raise AudioDurationError(format_duration_exceeded(sf_file.frames / float(sr), float(max_duration_sec)))
        else:
            max_src_frames = int(ceil((float(max_duration_sec) + 0.05) * sr))
            data = sf_file.read(frames=max_src_frames + 1, dtype="float32", always_2d=True)
    else:
        data = sf_file.read(dtype="float32", always_2d=True)
    return np.asarray(data, dtype=np.float32), sr


def _decode_path_ffmpeg(
    audio_path: Path,
    *,
    label: str,
    target_sr: Optional[int],
    mono: bool,
    max_duration_sec: Optional[float],
    allow_truncate: bool,
) -> Tuple[np.ndarray, int]:
    with audio_path.open("rb") as head_f:
        head_raw = head_f.read(4096)
    validate_audio_header_safe(head_raw, label, require_magic=True)
    ff = find_ffmpeg()
    if not ff:
        raise ValueError(f"soundfile 无法读取 {label} 且系统未找到 ffmpeg")

    run_kwargs: Dict[str, Any] = {"capture_output": True, "timeout": 120, "check": False}
    if sys.platform == "win32":
        run_kwargs["creationflags"] = 0x08000000

    cmd = [
        ff,
        "-nostdin",
        "-hide_banner",
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-i",
        str(audio_path.resolve()),
        "-vn",
        "-sn",
        "-dn",
        "-map",
        "0:a:0",
    ]
    if max_duration_sec is not None:
        ff_limit = float(max_duration_sec) if allow_truncate else float(max_duration_sec) + 1.0
        cmd.extend(["-t", f"{ff_limit:.3f}"])

    if target_sr is not None and mono:
        cmd.extend(["-ac", "1", "-ar", str(int(target_sr)), "-f", "f32le", "-"])
        proc = subprocess.run(cmd, **run_kwargs)
        if proc.returncode != 0 or not proc.stdout:
            err = proc.stderr.decode("utf-8", errors="replace").strip()
            raise ValueError(f"ffmpeg 解码失败 ({label}): {err[:240]}")
        pcm = np.frombuffer(proc.stdout, dtype="<f4").copy().reshape(-1, 1)
        return pcm, int(target_sr)

    if mono:
        cmd.extend(["-ac", "1"])
    if target_sr is not None:
        cmd.extend(["-ar", str(int(target_sr))])
    cmd.extend(["-f", "wav", "-c:a", "pcm_f32le", "-"])
    proc = subprocess.run(cmd, **run_kwargs)
    if proc.returncode != 0 or not proc.stdout:
        err = proc.stderr.decode("utf-8", errors="replace").strip()
        raise ValueError(f"ffmpeg 解码失败 ({label}): {err[:240]}")
    data, sr = sf.read(BytesIO(proc.stdout), dtype="float32", always_2d=True)
    return np.asarray(data, dtype=np.float32), int(sr)


def _finalize_decoded(
    data: np.ndarray,
    sr: int,
    *,
    target_sr: Optional[int],
    mono: bool,
    max_duration_sec: Optional[float],
    allow_truncate: bool,
) -> Tuple[np.ndarray, int]:
    arr = np.asarray(data, dtype=np.float32)
    if arr.ndim == 1:
        arr = arr[:, None]
    if not np.isfinite(arr).all():
        arr = np.nan_to_num(arr, nan=0.0, posinf=0.0, neginf=0.0)
    if mono:
        out: np.ndarray = extract_speech_mono(arr, sr)
    else:
        out = arr
    out_sr = int(sr)
    if target_sr is not None and out_sr != int(target_sr):
        out = _resample_array(out, out_sr, int(target_sr))
        out_sr = int(target_sr)
    if max_duration_sec is not None:
        max_samples = int(round(float(max_duration_sec) * out_sr))
        n_samples = out.shape[0]
        if n_samples > max_samples:
            if allow_truncate:
                out = np.ascontiguousarray(out[:max_samples], dtype=np.float32)
            else:
                raise AudioDurationError(format_duration_exceeded(n_samples / float(out_sr), float(max_duration_sec)))
    return np.ascontiguousarray(out, dtype=np.float32), out_sr


def decode_audio_path(
    path: Path,
    *,
    target_sr: Optional[int] = None,
    mono: bool = False,
    max_duration_sec: Optional[float] = None,
    allow_truncate: bool = False,
) -> Tuple[np.ndarray, int]:
    """Decode an audio file from disk via soundfile with safe FFmpeg fallback."""
    audio_path = Path(path)
    if not audio_path.is_file():
        raise FileNotFoundError(f"输入音频不存在: {audio_path}")
    with audio_path.open("rb") as head_f:
        head_raw = head_f.read(4096)
    validate_audio_header_safe(head_raw, audio_path.name, require_magic=False)

    try:
        with sf.SoundFile(str(audio_path)) as sf_file:
            data, sr = _decode_with_soundfile(
                sf_file,
                max_duration_sec=max_duration_sec,
                allow_truncate=allow_truncate,
            )
    except AudioDurationError:
        raise
    except Exception:
        data, sr = _decode_path_ffmpeg(
            audio_path,
            label=audio_path.name,
            target_sr=target_sr,
            mono=mono,
            max_duration_sec=max_duration_sec,
            allow_truncate=allow_truncate,
        )

    return _finalize_decoded(
        data,
        sr,
        target_sr=target_sr,
        mono=mono,
        max_duration_sec=max_duration_sec,
        allow_truncate=allow_truncate,
    )


def decode_audio_bytes(
    content: bytes,
    *,
    target_sr: Optional[int] = None,
    mono: bool = False,
    max_duration_sec: Optional[float] = None,
    allow_truncate: bool = False,
    filename: str = "audio",
) -> Tuple[np.ndarray, int]:
    """Decode in-memory audio bytes via soundfile with safe FFmpeg fallback."""
    if not content:
        raise ValueError("输入音频内容为空")
    label = Path(str(filename or "audio")).name or "audio"
    validate_audio_header_safe(content[:4096], label, require_magic=False)

    try:
        with sf.SoundFile(BytesIO(content)) as sf_file:
            data, sr = _decode_with_soundfile(
                sf_file,
                max_duration_sec=max_duration_sec,
                allow_truncate=allow_truncate,
            )
    except AudioDurationError:
        raise
    except Exception:
        validate_audio_header_safe(content[:4096], label, require_magic=True)
        suffix = safe_audio_suffix(label)
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tf:
            tf.write(content)
            tmp_path = Path(tf.name)
        try:
            data, sr = _decode_path_ffmpeg(
                tmp_path,
                label=label,
                target_sr=target_sr,
                mono=mono,
                max_duration_sec=max_duration_sec,
                allow_truncate=allow_truncate,
            )
        finally:
            tmp_path.unlink(missing_ok=True)

    return _finalize_decoded(
        data,
        sr,
        target_sr=target_sr,
        mono=mono,
        max_duration_sec=max_duration_sec,
        allow_truncate=allow_truncate,
    )


def transcode_to_wav_bytes(
    content: bytes,
    *,
    filename: str = "audio",
    max_duration_sec: Optional[float] = 600.0,
) -> bytes:
    """Decode any supported audio format into standard browser-playable 16-bit PCM WAV bytes."""
    data, sr = decode_audio_bytes(
        content,
        target_sr=None,
        mono=False,
        max_duration_sec=max_duration_sec,
        allow_truncate=False,
        filename=filename,
    )
    if data.shape[0] == 0:
        raise ValueError("音频没有采样")
    if data.ndim == 2 and data.shape[1] > 2:
        data = data.mean(axis=1, keepdims=True).astype(np.float32)
    if sr < 8000:
        data = _resample_array(data, sr, SAMPLE_RATE_16K)
        sr = SAMPLE_RATE_16K
    elif sr > 192000:
        data = _resample_array(data, sr, SAMPLE_RATE_48K)
        sr = SAMPLE_RATE_48K

    # Keep returned WAV within proxy transfer bounds when high-rate multi-channel inputs are long.
    channels = 1 if data.ndim == 1 else data.shape[1]
    est_bytes = 44 + data.shape[0] * channels * 2
    if est_bytes > MAX_DECODE_WAV_BYTES and sr > SAMPLE_RATE_48K:
        data = _resample_array(data, sr, SAMPLE_RATE_48K)
        sr = SAMPLE_RATE_48K
        est_bytes = 44 + data.shape[0] * channels * 2
    if est_bytes > MAX_DECODE_WAV_BYTES and channels > 1:
        data = data.mean(axis=1, keepdims=True).astype(np.float32)
        channels = 1
        est_bytes = 44 + data.shape[0] * channels * 2
    if est_bytes > MAX_DECODE_WAV_BYTES:
        raise ValueError("解码后的 WAV 体积超过传输上限，请分段导入较短音频")

    data = np.clip(data, -1.0, 1.0)
    output = BytesIO()
    sf.write(output, data, sr, format="WAV", subtype="PCM_16")
    return output.getvalue()
