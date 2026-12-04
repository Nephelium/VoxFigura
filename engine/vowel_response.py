"""Measure the first three stable VTL transfer peaks in annotated IPA vowel cores."""
from __future__ import annotations

from collections import OrderedDict
import hashlib
import json
import math
from pathlib import Path
import re
import threading
import unicodedata
import xml.etree.ElementTree as ET

import numpy as np

from dense_channel import VTL_NATIVE_DIR
from phonetic_core.vocal_tract.engine import Engine
from phonetic_core.vocal_tract.preset_adaptation import VOWELS

SECTION_COUNT = 65
CORE_FRACTIONS = (.3, .7)
CONTROL_HZ = 50
NASAL_PORT_CM2 = .01
MIN_STABLE_FRAMES = 4
SPEAKERS = ('JD2', 'W02', 'M01', 'JD2-2D', 'W02-2D')
METHOD = 'vtl-hf-textgrid-core-v1'
GEOMETRY = 'm10/r21'
DEFAULT_FILE = 'vowel-transfer-jd2-65.json'
_VOWELS = frozenset('iyɨʉɯuɪʏʊeøɘɵɤoəɛœɜɞʌɔæɐaᴀɶɑɒɚɝɿʅ') | {'a\u0308'}
_ID = re.compile(r'[A-Za-z0-9_-]+')
_cache = OrderedDict()
_track_cache = OrderedDict()
_TRACK_CACHE_MAX = 64
_lock = threading.Lock()
_speaker_locks = {speaker: threading.Lock() for speaker in SPEAKERS}


def _vowel_mark(record):
    match = re.match(r'^\[([^]]+)\]', record.get('title', ''))
    symbol = unicodedata.normalize('NFC', match[1]) if match else ''
    base = unicodedata.normalize('NFD', symbol).removesuffix('\u0303')
    return symbol if base in _VOWELS else ''


def _candidates(records, library):
    result = []
    for record in records:
        if record.get('excluded') or record.get('voqs') or not _ID.fullmatch(record.get('id', '')):
            continue
        symbol = _vowel_mark(record)
        if not symbol or '元音' not in record.get('group', ''):
            continue
        phones = [phone for phone in record.get('phones', [])
                  if unicodedata.normalize('NFC', phone['label']) == symbol]
        path = library / (record['id'] + '.json')
        mark = [phones[0]['start_s'], phones[0]['end_s']] if len(phones) == 1 else None
        result.append((record['id'], symbol, mark, path))
    return result


def _signature(candidates):
    h = hashlib.sha256(METHOD.encode())
    for identifier, symbol, mark, path in candidates:
        h.update(json.dumps([identifier, symbol, mark], ensure_ascii=False).encode())
        if path.is_file():
            h.update(hashlib.sha256(path.read_bytes()).digest())
    return h.hexdigest()


class _AnatomicalTransfer:
    """Carry deviations from common native landmarks to the requested anatomy."""
    def __init__(self, engine):
        self.engine = engine

        def read_shapes(path):
            shapes = ET.parse(path).findall('.//vocal_tract_model/shapes/shape')
            return {shape.get('name'): {param.get('name'): float(param.get('value'))
                                       for param in shape.findall('param')} for shape in shapes}

        baseline, target = read_shapes(engine.resource_dir / 'JD2.speaker'), read_shapes(engine.speaker_path)
        self.keys = sorted(baseline.keys() & target.keys())
        self.source = np.array([[baseline[key][name] for name in engine.names] for key in self.keys])
        self.target = np.array([[target[key][name] for name in engine.names] for key in self.keys])

    def apply(self, frame, symbol):
        native = VOWELS.get(symbol, symbol)
        if native in self.keys:
            index = self.keys.index(native)
        else:
            differences = (self.source - frame) / (self.engine.maximum - self.engine.minimum)
            differences[:, 14:16] = 0  # M27 estimates 17 independent controls with automatic root.
            index = int(np.argmin(np.linalg.norm(differences, axis=1)))
        return self.target[index] + (frame - self.source[index])


def _measure_span(engine, rows, start, end, symbol, transfer):
    pairs, ports = [], []
    available = 0
    first = max(0, math.ceil(start * CONTROL_HZ))
    last = min(len(rows), math.ceil(end * CONTROL_HZ))
    for row in rows[first:last]:
        if not np.isfinite(row[:17]).all():
            continue
        available += 1
        frame = np.r_[row[:14], engine.neutral[14:16], row[14:17]]
        if transfer is not None:
            frame = transfer.apply(frame, symbol)
        peaks, area = engine.reference_formants(frame, 1., 0., None, None)
        if peaks is not None and len(peaks) >= 3 and math.isfinite(area) and 100 <= peaks[0] < peaks[1] <= 5000 and peaks[1] < peaks[2] <= 6000:
            pairs.append(peaks[:3])
            ports.append(area)
    if len(pairs) < MIN_STABLE_FRAMES:
        return None, available
    values = np.asarray(pairs)
    port = np.asarray(ports)
    nasal = bool(np.median(port) > NASAL_PORT_CM2)
    same_coupling = (port > NASAL_PORT_CM2) == nasal
    values, port = values[same_coupling], port[same_coupling]
    center = np.median(values, axis=0)
    mad = np.median(abs(values - center), axis=0)
    keep = np.all(abs(values - center) <= np.maximum([75, 150, 225], 4 * mad), axis=1)
    stable = values[keep]
    if len(stable) < MIN_STABLE_FRAMES:
        return None, available
    f1, f2, f3 = np.median(stable, axis=0)
    return {
        'f1': round(float(f1), 1), 'f2': round(float(f2), 1), 'f3': round(float(f3), 1),
        'frames': len(stable), 'nasal': nasal, 'nasal_port_cm2': round(float(np.median(port[keep])), 5),
        'core_start_s': round(start, 5), 'core_end_s': round(end, 5),
    }, available


def _measure(candidates, speaker, signature):
    records, omitted = [], []
    engine = None
    try:
        for identifier, symbol, mark, path in candidates:
            entry = {'id': identifier, 'symbol': symbol}
            if not mark or not all(math.isfinite(n) for n in mark) or mark[0] < 0 or mark[1] <= mark[0]:
                omitted.append({**entry, 'code': 'missing_annotation'})
                continue
            if not path.is_file():
                omitted.append({**entry, 'code': 'missing_track'})
                continue
            try:
                rows = np.asarray(json.loads(path.read_text(encoding='utf-8'))['m27_50hz_pa'], dtype=float)
                if rows.ndim != 2 or rows.shape[1] != 27:
                    raise ValueError('Invalid M27 controls')
            except (OSError, ValueError, KeyError, TypeError):
                omitted.append({**entry, 'code': 'missing_track'})
                continue
            if engine is None:
                engine = Engine(speaker, resource_dir=VTL_NATIVE_DIR)
                engine.set_section_count(SECTION_COUNT)
                engine.set_manual_root(False)
                adaptation = _AnatomicalTransfer(engine) if speaker.removesuffix('-2D') != 'JD2' else None
            start, end = mark
            left, right = (start + (end - start) * fraction for fraction in CORE_FRACTIONS)
            data, available = _measure_span(engine, rows, left, right, symbol, adaptation)
            if data:
                records.append({**entry, **data})
            else:
                omitted.append({**entry, 'code': 'missing_track' if available < MIN_STABLE_FRAMES else 'missing_peaks'})
    finally:
        if engine is not None:
            engine.close()
    return {
        'method': METHOD, 'geometry_method': GEOMETRY, 'speaker': speaker, 'section_count': SECTION_COUNT,
        'source_geometry': 'JD2', 'anatomy_adaptation': 'native_landmarks' if speaker.removesuffix('-2D') != 'JD2' else 'none',
        'signature': signature, 'core_fraction': CORE_FRACTIONS, 'step_hz': CONTROL_HZ, 'records': records, 'omitted': omitted,
    }


def measures(records, library: Path, speaker: str, *, force=False):
    if speaker not in SPEAKERS:
        raise ValueError('不支持的解剖说话人')
    with _speaker_locks[speaker]:
        candidates = _candidates(records, library)
        signature = _signature(candidates)
        key = speaker, signature, library
        with _lock:
            if key in _cache and not force:
                _cache.move_to_end(key)
                return _cache[key]
        precomputed = library / DEFAULT_FILE
        content = None
        if speaker == 'JD2' and precomputed.is_file() and not force:
            try:
                asset = json.loads(precomputed.read_text(encoding='utf-8'))
                # Transitional assets also carry the signature understood by an already running engine.
                asset_signature = asset.get('full_signature', asset['signature'])
                if (asset['method'], asset['geometry_method'], asset['speaker'], asset['section_count'], asset_signature) == (
                    METHOD, GEOMETRY, speaker, SECTION_COUNT, signature,
                ) and all('f3' in r for r in asset.get('records', ())):
                    content = asset
            except (OSError, KeyError, ValueError, TypeError):
                pass
        if content is None:
            content = _measure(candidates, speaker, signature)
        with _lock:
            _cache[key] = content
            _cache.move_to_end(key)
            if len(_cache) > len(SPEAKERS):
                _cache.popitem(last=False)
        return content


def measure_saved_poses(speaker, poses, dense_manager=None):
    """Check explicitly authored kit poses reusing the pooled engine when available."""
    if speaker not in SPEAKERS:
        raise ValueError('不支持的解剖说话人')
    if not isinstance(poses, list) or not 1 <= len(poses) <= 40:
        raise ValueError('每批参考构型数量应为 1 至 40')
    records, omitted = [], []

    def _run(eng):
        for pose in poses:
            if not isinstance(pose, dict) or not isinstance(pose.get('symbol'), str):
                raise ValueError('无效的参考构型')
            symbol = pose['symbol']
            try:
                eng.set_manual_root(bool(pose.get('manual_root', False)))
                peaks, port = eng.reference_formants(
                    pose.get('params'), float(pose.get('lip_width', 1)),
                    pose.get('larynx_height', 0), pose.get('tongue_shape'), pose.get('lip_shape'),
                )
            except (ValueError, TypeError, KeyError):
                omitted.append({'symbol': symbol, 'code': 'invalid_pose'})
                continue
            if peaks and len(peaks) >= 3 and math.isfinite(port):
                records.append({'symbol': symbol, 'f1': peaks[0], 'f2': peaks[1], 'f3': peaks[2], 'nasal': port > NASAL_PORT_CM2})
            else:
                omitted.append({'symbol': symbol, 'code': 'missing_peaks'})

    if dense_manager is not None:
        with dense_manager.lease(speaker, manual_root=False, section_count=SECTION_COUNT) as eng:
            _run(eng)
    else:
        eng = Engine(speaker, resource_dir=VTL_NATIVE_DIR)
        try:
            eng.set_section_count(SECTION_COUNT)
            _run(eng)
        finally:
            eng.close()
    return {'speaker': speaker, 'section_count': SECTION_COUNT, 'records': records, 'omitted': omitted}


def _track_signature(speaker: str, symbol: str, rows_arr: np.ndarray) -> str:
    h = hashlib.sha256(f'{METHOD}:track:{speaker}:{symbol}:{rows_arr.shape}'.encode('utf-8'))
    h.update(np.round(rows_arr, 4).astype(np.float32).tobytes())
    return h.hexdigest()


def _interpolate_track_frames(sampled: dict[int, dict | None], total: int) -> list[dict | None]:
    frames: list[dict | None] = [None] * total
    indices = sorted(sampled.keys())
    for idx in indices:
        frames[idx] = sampled[idx]
    for left, right in zip(indices, indices[1:]):
        if right - left <= 1:
            continue
        p0, p1 = sampled[left], sampled[right]
        if p0 is None or p1 is None:
            continue
        span = right - left
        for idx in range(left + 1, right):
            t = (idx - left) / span
            f3 = None
            if p0.get('f3') is not None and p1.get('f3') is not None:
                f3 = round(float(p0['f3'] + (p1['f3'] - p0['f3']) * t), 1)
            frames[idx] = {
                'f1': round(float(p0['f1'] + (p1['f1'] - p0['f1']) * t), 1),
                'f2': round(float(p0['f2'] + (p1['f2'] - p0['f2']) * t), 1),
                **({'f3': f3} if f3 is not None else {}),
                'nasal': bool(p0['nasal'] if t < 0.5 else p1['nasal']),
            }
    return frames


def measure_vowel_track(speaker, rows, symbol='', dense_manager=None):
    """Compute a cached 50 Hz F1-F3 formant trajectory for real-time vowel chart tracking."""
    if speaker not in SPEAKERS:
        raise ValueError('不支持的解剖说话人')
    if not isinstance(rows, list) or not 1 <= len(rows) <= 400:
        raise ValueError('动态元音轨迹帧数应在 1 至 400 之间')
    try:
        arr = np.asarray(rows, dtype=float)
    except (TypeError, ValueError) as exc:
        raise ValueError('无效的动态轨迹参数矩阵') from exc
    if arr.ndim != 2 or arr.shape[1] < 17:
        raise ValueError('动态轨迹每帧需至少包含 17 维声道参数')
    tract17 = arr[:, :17]
    sym = symbol if isinstance(symbol, str) else ''
    cache_key = _track_signature(speaker, sym, tract17)
    with _lock:
        cached = _track_cache.get(cache_key)
        if cached is not None:
            _track_cache.move_to_end(cache_key)
            return cached

    total = len(tract17)
    stride = 1 if total <= 30 else 2
    sample_indices = sorted(set(range(0, total, stride)) | {0, total // 2, total - 1})
    sampled: dict[int, dict | None] = {}

    def _run(eng):
        eng.set_manual_root(False)
        adaptation = _AnatomicalTransfer(eng) if speaker.removesuffix('-2D') != 'JD2' else None
        prev_row = None
        prev_result = None
        for idx in sample_indices:
            row = tract17[idx]
            if not np.isfinite(row).all():
                sampled[idx] = None
                prev_row = None
                prev_result = None
                continue
            if prev_row is not None and float(np.max(np.abs(row - prev_row))) < 1e-3:
                sampled[idx] = prev_result
                continue
            frame = np.r_[row[:14], eng.neutral[14:16], row[14:17]]
            if adaptation is not None:
                frame = adaptation.apply(frame, sym)
            peaks, area = eng.reference_formants(frame, 1.0, 0.0, None, None)
            if (
                peaks is not None
                and len(peaks) >= 3
                and math.isfinite(area)
                and 100 <= peaks[0] < peaks[1] <= 5000
                and peaks[1] < peaks[2] <= 6000
            ):
                res = {
                    'f1': round(float(peaks[0]), 1),
                    'f2': round(float(peaks[1]), 1),
                    'f3': round(float(peaks[2]), 1),
                    'nasal': bool(area > NASAL_PORT_CM2),
                }
            else:
                res = None
            sampled[idx] = res
            prev_row = row
            prev_result = res

    if dense_manager is not None:
        with dense_manager.lease(speaker, manual_root=False, section_count=SECTION_COUNT) as eng:
            _run(eng)
    else:
        eng = Engine(speaker, resource_dir=VTL_NATIVE_DIR)
        try:
            eng.set_section_count(SECTION_COUNT)
            _run(eng)
        finally:
            eng.close()

    result = {
        'speaker': speaker,
        'section_count': SECTION_COUNT,
        'fps': CONTROL_HZ,
        'frames': _interpolate_track_frames(sampled, total),
    }
    with _lock:
        _track_cache[cache_key] = result
        _track_cache.move_to_end(cache_key)
        while len(_track_cache) > _TRACK_CACHE_MAX:
            _track_cache.popitem(last=False)
    return result


# ---------------------------------------------------------------------------
# Speaker-Adaptive & Lobanov-Normalized Acoustic Vowel Space (M33 / Neural)
# ---------------------------------------------------------------------------

_SPEAKER_ANCHOR_VOWELS = ('i', 'æ', 'ɑ', 'u')
_SPEAKER_SPACE_CACHE: OrderedDict = OrderedDict()
_SPEAKER_SPACE_CACHE_MAX = 32


def _levinson_durbin(r: np.ndarray, order: int) -> np.ndarray:
    """Solve Yule-Walker equations for autocorrelation vector `r` (pure NumPy)."""
    a = np.zeros(order + 1, dtype=np.float64)
    a[0] = 1.0
    e = float(r[0])
    if e <= 1e-12:
        return a
    for k in range(1, order + 1):
        acc = float(r[k])
        for j in range(1, k):
            acc += a[j] * float(r[k - j])
        lam = -acc / e
        prev = a.copy()
        for j in range(1, k):
            a[j] = prev[j] + lam * prev[k - j]
        a[k] = lam
        e *= max(1e-12, 1.0 - lam * lam)
    return a


def _extract_lpc_formants_steady(wav_24k: np.ndarray, median_f0_hz: float) -> dict | None:
    """Extract steady-state (F1, F2, F3) via Praat-equivalent LPC root analysis (pure NumPy/SciPy)."""
    from scipy.signal import resample_poly

    if wav_24k.size < 2400:
        return None
    # Match Praat standard ceiling: 5500 Hz for higher-pitched voices (>=180 Hz), 5000 Hz otherwise
    target_sr = 11000 if median_f0_hz >= 180.0 else 10000
    g = math.gcd(24000, target_sr)
    sig = resample_poly(wav_24k.astype(np.float64), target_sr // g, 24000 // g)
    # Trim edges to keep clean steady-state middle [25%, 78%]
    n = sig.size
    sig = sig[int(n * 0.25) : int(n * 0.78)]
    if sig.size < int(target_sr * 0.06):
        return None

    # 50 Hz pre-emphasis
    pre_a = math.exp(-2.0 * math.pi * 50.0 / target_sr)
    sig = np.append(sig[0], sig[1:] - pre_a * sig[:-1])

    win_len = int(round(0.025 * target_sr))
    hop_len = int(round(0.010 * target_sr))
    if sig.size < win_len:
        return None
    win = np.hanning(win_len)
    order = 12
    f_max_valid = target_sr * 0.5 - 250.0
    frames_f123 = []

    for start in range(0, sig.size - win_len + 1, hop_len):
        frame = sig[start : start + win_len] * win
        if float(np.sqrt(np.mean(frame * frame))) < 1e-4:
            continue
        r_full = np.correlate(frame, frame, mode='full')[win_len - 1 : win_len + order]
        if r_full[0] <= 1e-10:
            continue
        a = _levinson_durbin(r_full, order)
        roots = np.roots(a)
        roots = roots[np.imag(roots) >= 0.0]
        ang = np.arctan2(np.imag(roots), np.real(roots))
        freqs = ang * (target_sr / (2.0 * math.pi))
        bws = -0.5 * (target_sr / math.pi) * np.log(np.maximum(np.abs(roots), 1e-9))
        valid = [
            float(f)
            for f, bw in zip(freqs, bws)
            if 110.0 <= f <= f_max_valid and 10.0 <= bw <= 650.0
        ]
        valid.sort()
        if len(valid) >= 2:
            f1 = valid[0]
            f2 = valid[1]
            f3 = valid[2] if len(valid) >= 3 else min(f_max_valid, f2 + 800.0)
            if 130.0 <= f1 <= 1150.0 and f1 + 120.0 <= f2 <= 3500.0:
                frames_f123.append((f1, f2, f3))

    if len(frames_f123) < 3:
        return None
    arr = np.asarray(frames_f123, dtype=np.float64)
    return {
        'f1': round(float(np.median(arr[:, 0])), 1),
        'f2': round(float(np.median(arr[:, 1])), 1),
        'f3': round(float(np.median(arr[:, 2])), 1),
    }


def _synthesize_anchor_vowels_m33(spk_emb: np.ndarray, median_f0_hz: float) -> dict[str, dict[str, float]]:
    """Synthesize the 4 corner vowels [i, æ, ɑ, u] with active M33 Tract2Vox-Lite and measure F1/F2/F3."""
    from model_registry_runtime import LOCAL_MODEL_MANAGER
    from m33_onnx_runtime import (
        get_nsf_params,
        load_canonical_m33_poses,
        lookup_canonical_m33_pose_norm,
        synthesize_tract2vox_m33_24k_onnx,
        synthesize_tract2vox_m33_24k_session,
    )

    ipa_path = LOCAL_MODEL_MANAGER.active_path('IPA2Tract-Lite')
    bank = load_canonical_m33_poses(ipa_path)
    voc_path = LOCAL_MODEL_MANAGER.active_path('Tract2Vox-Lite')
    nsf_path = voc_path.with_name('tract2vox_m33_24k_nsf_params.json')

    frames_per_vowel = 18  # 360 ms per anchor vowel @ 50 Hz
    gap_frames = 4         # 80 ms clean separation
    sil_pose = lookup_canonical_m33_pose_norm(bank, 'sil')
    blocks = []
    v_blocks = []
    slices: dict[str, tuple[int, int]] = {}
    cursor = 0
    for sym in _SPEAKER_ANCHOR_VOWELS:
        pose = lookup_canonical_m33_pose_norm(bank, sym)
        pose_arr = np.repeat(pose[None, :], frames_per_vowel, axis=0)
        blocks.append(pose_arr)
        v_blocks.append(np.ones(frames_per_vowel, dtype=np.float32))
        slices[sym] = (cursor * 480, (cursor + frames_per_vowel) * 480)
        cursor += frames_per_vowel
        blocks.append(np.repeat(sil_pose[None, :], gap_frames, axis=0))
        v_blocks.append(np.zeros(gap_frames, dtype=np.float32))
        cursor += gap_frames

    m_norm = np.concatenate(blocks, axis=0).astype(np.float32)
    v_arr = np.concatenate(v_blocks, axis=0).astype(np.float32)
    f0_val = float(np.clip(median_f0_hz if median_f0_hz and median_f0_hz > 0 else 165.0, 85.0, 320.0))
    f0_arr = np.full(m_norm.shape[0], f0_val, dtype=np.float32)
    if nsf_path.is_file():
        sess, _ = LOCAL_MODEL_MANAGER.require_session('Tract2Vox-Lite', device='cpu')
        nsf_params = get_nsf_params(nsf_path)
        wav_24k = synthesize_tract2vox_m33_24k_session(sess, nsf_params, m_norm, f0_arr, v_arr, spk_emb, seed=20261204)
    else:
        wav_24k, _ = synthesize_tract2vox_m33_24k_onnx(m_norm, f0_arr, v_arr, spk_emb, device='cpu', seed=20261204)

    anchors: dict[str, dict[str, float]] = {}
    for sym in _SPEAKER_ANCHOR_VOWELS:
        s0, s1 = slices[sym]
        meas = _extract_lpc_formants_steady(wav_24k[s0:s1], f0_val)
        if meas is not None:
            anchors[sym] = meas
    return anchors


def _reference_anchor_baseline() -> dict[str, dict[str, float]]:
    """Read baseline [i, æ, ɑ, u] F1/F2 from the recorded reference vowel library (fallback standard Peterson-Barney)."""
    fallback = {
        'i': {'f1': 285.0, 'f2': 2290.0, 'f3': 2980.0},
        'æ': {'f1': 660.0, 'f2': 1720.0, 'f3': 2410.0},
        'ɑ': {'f1': 730.0, 'f2': 1090.0, 'f3': 2440.0},
        'u': {'f1': 310.0, 'f2': 870.0, 'f3': 2240.0},
    }
    try:
        import ipa_reference_library
        data = ipa_reference_library.vowel_formants()
        by_sym = {}
        for rec in data.get('records', []):
            sym = unicodedata.normalize('NFC', str(rec.get('symbol') or '').strip())
            if sym in _SPEAKER_ANCHOR_VOWELS and sym not in by_sym:
                by_sym[sym] = {
                    'f1': float(rec['f1']),
                    'f2': float(rec['f2']),
                    'f3': float(rec.get('f3') or 2500.0),
                }
        for sym in _SPEAKER_ANCHOR_VOWELS:
            if sym in by_sym:
                fallback[sym] = by_sym[sym]
    except Exception:
        pass
    return fallback


def measure_speaker_vowel_space(
    speaker_wav_b64: str | None = None,
    *,
    realtime_m27=None,
) -> dict:
    """Measure active neural speaker's corner vowel space [i, æ, ɑ, u] for adaptive & Lobanov normalization."""
    from model_registry_runtime import LOCAL_MODEL_MANAGER
    from onnx_inference import load_speaker_profile_embedding
    from realtime_m27 import DEFAULT_TIMBRE_PROFILE

    median_f0_hz = 165.0
    is_default = True
    if speaker_wav_b64 and isinstance(speaker_wav_b64, str) and speaker_wav_b64.strip() and realtime_m27 is not None:
        prep = realtime_m27.prepare_speaker({'speaker_wav_base64': speaker_wav_b64.strip()})
        if not prep.get('ok'):
            raise ValueError(prep.get('error', {}).get('hint') or '无法提取参考声纹特征')
        spk_key = str(prep['speaker_key'])
        spk_emb = realtime_m27._get_cached_speaker(spk_key)
        if spk_emb is None:
            raise ValueError('声纹向量缓存不可用')
        if prep.get('median_f0_hz') and float(prep['median_f0_hz']) > 0:
            median_f0_hz = float(prep['median_f0_hz'])
        is_default = False
    else:
        spk_emb = (
            realtime_m27._get_default_speaker()
            if realtime_m27 is not None
            else load_speaker_profile_embedding(DEFAULT_TIMBRE_PROFILE)
        )

    spk_emb = np.asarray(spk_emb, dtype=np.float32).reshape(512)
    voc_ver = LOCAL_MODEL_MANAGER.model_version_key('Tract2Vox-Lite')
    spk_hash = hashlib.sha256(spk_emb.tobytes()).hexdigest()[:16]
    cache_key = f'{voc_ver}:{spk_hash}:{round(median_f0_hz, 1)}'

    with _lock:
        cached = _SPEAKER_SPACE_CACHE.get(cache_key)
        if cached is not None:
            _SPEAKER_SPACE_CACHE.move_to_end(cache_key)
            return {**cached, 'cached': True}

    anchors = _synthesize_anchor_vowels_m33(spk_emb, median_f0_hz)
    ref_anchors = _reference_anchor_baseline()
    shared = [s for s in _SPEAKER_ANCHOR_VOWELS if s in anchors and s in ref_anchors]
    if len(shared) < 3:
        raise RuntimeError('声纹锚点元音共振峰提取不足（少于 3 个角元音）')

    ref_f1 = np.array([ref_anchors[s]['f1'] for s in shared], dtype=np.float64)
    ref_f2 = np.array([ref_anchors[s]['f2'] for s in shared], dtype=np.float64)
    spk_f1 = np.array([anchors[s]['f1'] for s in shared], dtype=np.float64)
    spk_f2 = np.array([anchors[s]['f2'] for s in shared], dtype=np.float64)

    def _log_affine(ref_arr: np.ndarray, spk_arr: np.ndarray) -> dict[str, float]:
        lr = np.log(np.maximum(ref_arr, 50.0))
        ls = np.log(np.maximum(spk_arr, 50.0))
        mr, ms = float(np.mean(lr)), float(np.mean(ls))
        sr_sd = float(np.std(lr))
        ss_sd = float(np.std(ls))
        slope = float(np.clip(ss_sd / max(sr_sd, 1e-4), 0.72, 1.38))
        return {'ref_mean': round(mr, 6), 'spk_mean': round(ms, 6), 'slope': round(slope, 4)}

    log_affine_f1 = _log_affine(ref_f1, spk_f1)
    log_affine_f2 = _log_affine(ref_f2, spk_f2)

    result = {
        'ok': True,
        'speaker_hash': spk_hash,
        'is_default_speaker': is_default,
        'median_f0_hz': round(median_f0_hz, 1),
        'anchors': anchors,
        'baseline_anchors': {s: ref_anchors[s] for s in shared},
        'scale_ratio': {
            'f1': round(float(np.exp(log_affine_f1['spk_mean'] - log_affine_f1['ref_mean'])), 3),
            'f2': round(float(np.exp(log_affine_f2['spk_mean'] - log_affine_f2['ref_mean'])), 3),
        },
        'log_affine': {'f1': log_affine_f1, 'f2': log_affine_f2},
        'lobanov_spk': {
            'mu_f1': round(float(np.mean(spk_f1)), 1),
            'sd_f1': round(max(25.0, float(np.std(spk_f1))), 1),
            'mu_f2': round(float(np.mean(spk_f2)), 1),
            'sd_f2': round(max(80.0, float(np.std(spk_f2))), 1),
        },
        'lobanov_ref': {
            'mu_f1': round(float(np.mean(ref_f1)), 1),
            'sd_f1': round(max(25.0, float(np.std(ref_f1))), 1),
            'mu_f2': round(float(np.mean(ref_f2)), 1),
            'sd_f2': round(max(80.0, float(np.std(ref_f2))), 1),
        },
        'cached': False,
    }
    with _lock:
        _SPEAKER_SPACE_CACHE[cache_key] = result
        _SPEAKER_SPACE_CACHE.move_to_end(cache_key)
        while len(_SPEAKER_SPACE_CACHE) > _SPEAKER_SPACE_CACHE_MAX:
            _SPEAKER_SPACE_CACHE.popitem(last=False)
    return result


