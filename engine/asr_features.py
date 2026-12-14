"""NumPy feature extraction and token decoding shared by SenseVoice-Small runtimes."""
from __future__ import annotations

import math
import re
import numpy as np

_SPECIAL_TAG_RE = re.compile(r"<\|[^|>]+\|>")
_LANG_TAG_RE = re.compile(r"<\|(zh|en|ja|ko|yue)\|>")
_MULTISPACE_RE = re.compile(r"\s+")
_CJK_SPACE_RE = re.compile(r"(?<=[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af])\s+(?=[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af])")

# Cached Kaldi mel filterbanks & Hamming windows keyed by parameters
_MEL_FILTERBANK_CACHE: dict[tuple[int, int, int, float, float], np.ndarray] = {}
_HAMMING_WIN_CACHE: dict[int, np.ndarray] = {}


def _hz_to_mel_kaldi(freq: np.ndarray | float) -> np.ndarray | float:
    return 1127.0 * np.log(1.0 + np.asarray(freq, dtype=np.float64) / 700.0)


def _kaldi_mel_filterbank(
    sample_rate: int = 16000,
    n_fft: int = 512,
    num_bins: int = 80,
    low_freq: float = 20.0,
    high_freq: float = 8000.0,
) -> np.ndarray:
    key = (int(sample_rate), int(n_fft), int(num_bins), float(low_freq), float(high_freq))
    cached = _MEL_FILTERBANK_CACHE.get(key)
    if cached is not None:
        return cached

    num_fft_bins = n_fft // 2
    fft_bin_width = sample_rate / float(n_fft)
    mel_low = float(_hz_to_mel_kaldi(low_freq))
    mel_high = float(_hz_to_mel_kaldi(high_freq))
    mel_delta = (mel_high - mel_low) / float(num_bins + 1)

    bins = np.zeros((num_bins, num_fft_bins + 1), dtype=np.float32)
    freqs = np.arange(num_fft_bins + 1, dtype=np.float64) * fft_bin_width
    mels = _hz_to_mel_kaldi(freqs)

    for b in range(num_bins):
        left = mel_low + b * mel_delta
        center = mel_low + (b + 1) * mel_delta
        right = mel_low + (b + 2) * mel_delta
        up = (mels - left) / (center - left)
        down = (right - mels) / (right - center)
        bins[b] = np.maximum(0.0, np.minimum(up, down)).astype(np.float32)

    _MEL_FILTERBANK_CACHE[key] = bins
    return bins


def _extract_kaldi_fbank(waveform: np.ndarray, sample_rate: int = 16000) -> np.ndarray:
    """Compute 80-dim Kaldi-compatible log mel filterbank features (snip_edges=True)."""
    global _HAMMING_WIN_CACHE
    frame_length = int(round(0.025 * sample_rate))  # 400
    frame_shift = int(round(0.010 * sample_rate))   # 160
    n_fft = 512

    # Scale float [-1, 1] waveform to 16-bit PCM range as expected by FunASR / kaldi-native-fbank
    sig = waveform.astype(np.float32, copy=False) * 32768.0
    if sig.size < frame_length:
        sig = np.pad(sig, (0, frame_length - sig.size), mode="constant")

    num_frames = 1 + (sig.size - frame_length) // frame_shift
    strides = (sig.strides[0] * frame_shift, sig.strides[0])
    frames = np.lib.stride_tricks.as_strided(sig, shape=(num_frames, frame_length), strides=strides).copy()

    # Remove DC offset per frame
    frames -= frames.mean(axis=1, keepdims=True)
    # Pre-emphasis (0.97)
    frames[:, 1:] = frames[:, 1:] - 0.97 * frames[:, :-1]
    frames[:, 0] *= 1.0 - 0.97

    win = _HAMMING_WIN_CACHE.get(frame_length)
    if win is None:
        win = np.hamming(frame_length).astype(np.float32)
        _HAMMING_WIN_CACHE[frame_length] = win
    frames *= win

    spec = np.fft.rfft(frames, n=n_fft, axis=1)
    power = (spec.real ** 2 + spec.imag ** 2).astype(np.float32)
    mel_fb = _kaldi_mel_filterbank(sample_rate=sample_rate, n_fft=n_fft, num_bins=80)
    mel_energy = np.matmul(power, mel_fb.T)
    return np.log(np.maximum(mel_energy, 1e-10)).astype(np.float32)


def _apply_lfr(feats: np.ndarray, lfr_m: int = 7, lfr_n: int = 6) -> np.ndarray:
    t, d = feats.shape
    t_lfr = int(math.ceil(t / float(lfr_n)))
    left_pad = np.repeat(feats[:1], (lfr_m - 1) // 2, axis=0)
    padded = np.vstack([left_pad, feats])
    t_pad = padded.shape[0]
    out = np.empty((t_lfr, d * lfr_m), dtype=np.float32)
    for i in range(t_lfr):
        start = i * lfr_n
        end = start + lfr_m
        if end <= t_pad:
            chunk = padded[start:end]
        else:
            tail = padded[start:]
            pad_cnt = lfr_m - tail.shape[0]
            chunk = np.vstack([tail, np.repeat(padded[-1:], pad_cnt, axis=0)])
        out[i] = chunk.reshape(-1)
    return out


def _parse_float_meta(meta: dict[str, str], key: str) -> np.ndarray | None:
    raw = meta.get(key)
    if not raw:
        return None
    parts = [p for p in raw.replace(",", " ").split() if p]
    return np.asarray([float(x) for x in parts], dtype=np.float32)


def _clean_sensevoice_text(tokens: list[str], raw_ids: np.ndarray) -> tuple[str, str]:
    detected_lang = "zh"
    # First 4 positions carry language / emotion / event / ITN prompt tokens
    for tid in raw_ids[:4]:
        idx = int(tid)
        if 0 <= idx < len(tokens):
            match = _LANG_TAG_RE.search(tokens[idx])
            if match:
                detected_lang = match.group(1)
                break

    # CTC greedy collapse on frames after the 4 prompt tokens (or all frames if shorter)
    body = raw_ids[4:] if len(raw_ids) > 4 else raw_ids
    pieces: list[str] = []
    prev = -1
    for tid in body:
        idx = int(tid)
        if idx == prev:
            continue
        prev = idx
        if idx == 0 or idx >= len(tokens):
            continue
        tok = tokens[idx]
        if tok in ("<unk>", "<s>", "</s>", "<blk>"):
            continue
        pieces.append(tok)

    raw_text = "".join(pieces)
    text = _SPECIAL_TAG_RE.sub("", raw_text)
    text = text.replace("\u2581", " ")
    text = _MULTISPACE_RE.sub(" ", text).strip()
    text = _CJK_SPACE_RE.sub("", text)
    return text, detected_lang


