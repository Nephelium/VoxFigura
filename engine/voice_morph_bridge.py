"""Zero-PyTorch ONNX bridge to M27 Voice Morph Studio (time-varying phonation & dual-speaker morphing)."""
from __future__ import annotations

from base64 import b64encode
from collections import OrderedDict
from dataclasses import dataclass, field
from io import BytesIO
import json
from math import gcd
from pathlib import Path
from threading import Lock
import time
from typing import Any, Dict, List, Optional, Tuple
from uuid import uuid4

import numpy as np
from scipy.signal import resample_poly
import soundfile as sf

from audio_io import AudioDurationError, decode_audio_bytes
from dense_channel import apply_synthesis_gain, pcm_float_to_wav_bytes
from keyframe_lite import AnnotationControlError
from m27_bridge import M27Bridge
from model_registry_runtime import LOCAL_MODEL_MANAGER, ModelUnloadedError, ort_cuda_available
import onnx_frontends as ofr
from onnx_inference import (
    ensure_pure_numpy_imports,
    extract_speaker_embedding,
    extract_swift_f0_50hz,
    run_vox2tract_chunk,
    synthesize_tract2vox,
)
from validation import (
    decode_base64_payload,
    is_finite_number,
    validate_m27_pa,
    validate_m33_source14_pa,
    validate_scalar_range,
    validation_error,
)
from m33_onnx_runtime import (
    M33_INDEX,
    extract_vox2spk_v3_onnx,
    is_m33_voice_morph_available,
    resolve_m33_model_paths,
    run_vox2tract_m33_onnx,
    synthesize_tract2vox_m33_24k_onnx,
    synthesize_vtl_m33_physical,
)
from m33_voice_morph import (
    M33CustomPresetStore,
    M33PresetMorphConfig,
    M33_ORGAN_GROUPS,
    M33_SOURCE14_SPECS,
    apply_m33_dual_speaker_morph,
    apply_m33_preset_phonation_morph,
    compute_audio_energy_gate_50hz,
    compute_m33_gates,
    extract_m33_source14_from_phys,
)

GROUPS = {"speaker", "tract_all", "glottis", "f0_pr"}
MAX_FRAMES = 750
MAX_ANALYZED_CLIPS = 12
SYNTHESIZERS = {"neural": "Tract2Vox-Lite 神经合成", "physical": "VTL 2.4 物理合成"}
SYNTHESIZERS_M33 = {"neural": "Tract2Vox-M33 24kHz 神经合成", "physical": "VTL M33 物理合成"}


def _normalize_playback(wav: np.ndarray, target_rms: float = 0.12, max_peak: float = 0.92) -> np.ndarray:
    arr = np.asarray(wav, dtype=np.float32).reshape(-1)
    if arr.size == 0:
        return arr
    arr = np.nan_to_num(arr, nan=0.0, posinf=0.0, neginf=0.0)
    rms = float(np.sqrt(np.mean(arr * arr)))
    if rms > 1e-5:
        arr = arr * (target_rms / rms)
    peak = float(np.max(np.abs(arr)))
    if peak > max_peak:
        arr = arr * (max_peak / peak)
    return np.ascontiguousarray(arr, dtype=np.float32)


def _waveform_envelope_peaks(wav_16k: np.ndarray, n_bins: int = 240) -> List[float]:
    arr = np.asarray(wav_16k, dtype=np.float32).reshape(-1)
    if arr.size == 0:
        return [0.0] * n_bins
    n_bins = max(16, min(n_bins, arr.size))
    edges = np.linspace(0, arr.size, n_bins + 1, dtype=np.int64)
    peaks = [float(np.max(np.abs(arr[edges[i] : max(edges[i] + 1, edges[i + 1])]))) for i in range(n_bins)]
    mx = max(max(peaks), 1e-5)
    return [round(p / mx, 4) for p in peaks]


@dataclass
class AnalyzedClip:
    clip_id: str
    name: str
    wav_16k: np.ndarray
    m27_norm: np.ndarray
    m27_phys: np.ndarray
    f0_voiced: np.ndarray
    voiced_gate: np.ndarray
    speech_gate: np.ndarray
    spk_emb: np.ndarray
    dur_sec: float
    n_frames: int
    invert_ms: float
    baseline_cache: Dict[Tuple[str, str, str], Tuple[bytes, int]] = field(default_factory=dict)
    m33_norm: Optional[np.ndarray] = None
    m33_phys: Optional[np.ndarray] = None
    f0_hz_m33: Optional[np.ndarray] = None
    voiced_m33: Optional[np.ndarray] = None
    spk_emb_v3: Optional[np.ndarray] = None
    steady_source14_pa: Optional[List[float]] = None
    energy_gate: Optional[np.ndarray] = None

    def to_public_meta(self) -> Dict[str, Any]:
        is_m33 = self.m33_norm is not None and self.m33_phys is not None
        f0_series = self.f0_hz_m33 if (is_m33 and self.f0_hz_m33 is not None) else self.m27_phys[:, 17]
        pr_series = self.m33_norm[:, M33_INDEX["PR"]] if is_m33 else self.m27_norm[:, 18]
        meta: Dict[str, Any] = {
            "clip_id": self.clip_id,
            "name": self.name,
            "engine_mode": "m33" if is_m33 else "m27",
            "dur_sec": round(self.dur_sec, 3),
            "n_frames": int(self.n_frames),
            "invert_ms": round(self.invert_ms, 1),
            "waveform_peaks": _waveform_envelope_peaks(self.wav_16k, n_bins=240),
            "voiced_gate": [round(float(x), 3) for x in self.voiced_gate.tolist()],
            "speech_gate": [round(float(x), 3) for x in self.speech_gate.tolist()],
            "f0_hz": [round(float(x), 1) for x in f0_series.tolist()],
            "pr_norm": [round(float(x), 3) for x in pr_series.tolist()],
        }
        if self.steady_source14_pa is not None:
            meta["steady_source14_pa"] = list(self.steady_source14_pa)
        return meta


class VoiceMorphBridge:
    def __init__(self, native_engine: M27Bridge):
        self.native_engine = native_engine
        self.voqs_profiles = None
        self.clips: OrderedDict[str, AnalyzedClip] = OrderedDict()
        self.lock = Lock()
        self._preset_lock = Lock()
        self._preset_store = None
        self._m33_preset_store: Optional[M33CustomPresetStore] = None

    @staticmethod
    def _use_m33() -> bool:
        return is_m33_voice_morph_available()

    def _get_preset_store(self):
        with self._preset_lock:
            if self._preset_store is None:
                ensure_pure_numpy_imports()
                from m27_voice_morph.presets import CustomPresetStore

                work = Path(__file__).resolve().parents[1] / ".cache" / "voice-morph"
                work.mkdir(parents=True, exist_ok=True)
                self._preset_store = CustomPresetStore(work / "presets.json")
            return self._preset_store

    def _get_m33_preset_store(self) -> M33CustomPresetStore:
        with self._preset_lock:
            if self._m33_preset_store is None:
                work = Path(__file__).resolve().parents[1] / ".cache" / "voice-morph"
                work.mkdir(parents=True, exist_ok=True)
                self._m33_preset_store = M33CustomPresetStore(
                    work / "presets_m33.json",
                    legacy_path=work / "presets.json",
                )
            return self._m33_preset_store

    def _presets(self, *, prefer_m33: Optional[bool] = None):
        use_m33 = self._use_m33() if prefer_m33 is None else prefer_m33
        if use_m33:
            store = self._get_m33_preset_store()
            with self._preset_lock:
                return store.load_all()
        store = self._get_preset_store()
        with self._preset_lock:
            return store.load_all()

    @staticmethod
    def _public_preset(preset):
        out = {key: preset.get(key) for key in (
            "id", "label", "desc", "f0_shift_semitones", "f0_target_hz", "default_f0_coupling",
            "is_voiceless_target", "larynx_hy_delta_cm", "supports_creak_irregularity",
            "default_creak_irregularity", "supports_diplophonia", "default_diplophonia_mode",
            "default_diplophonia_ratio", "experimental", "builtin",
            "source_origin", "recording_id", "extraction_model",
        )}
        raw_src14 = preset.get("source14_phys_pa")
        if isinstance(raw_src14, (list, tuple)) and len(raw_src14) == 14:
            out["source14_phys_pa"] = [round(float(x), 4) for x in raw_src14]
            if isinstance(preset.get("source14_params"), dict):
                out["source14_params"] = dict(preset["source14_params"])
        raw_src9 = preset.get("source9_phys")
        if isinstance(raw_src9, (list, tuple)) and len(raw_src9) == 9:
            # Convert internal dPa -> public Pa strictly at the Python engine boundary.
            pr_pa = round(float(raw_src9[0]) / 10.0, 2)
            tail = [round(float(x), 5) for x in raw_src9[1:]]
            out["source9_phys_pa"] = [pr_pa, *tail]
            out["source_params"] = {
                "pr_pa": pr_pa,
                "xb_cm": tail[0],
                "xt_cm": tail[1],
                "ca_cm2": tail[2],
                "lag_rad": tail[3],
                "ra": tail[4],
                "ps": tail[5],
                "fl_pct": tail[6],
                "shim_pct": tail[7],
            }
        return out

    @staticmethod
    def _decode_audio_16k(wav_bytes: bytes, max_sec: float = 15.0) -> np.ndarray:
        audio, _ = decode_audio_bytes(
            wav_bytes,
            target_sr=ofr.SAMPLE_RATE_16K,
            mono=True,
            max_duration_sec=max_sec,
            allow_truncate=True,
        )
        n_frames = max(1, len(audio) // ofr.HOP_SAMPLES_16K)
        return np.ascontiguousarray(audio[: n_frames * ofr.HOP_SAMPLES_16K], dtype=np.float32)

    def metadata(self):
        ensure_pure_numpy_imports()
        if self._use_m33():
            paths = resolve_m33_model_paths()
            phys_label = SYNTHESIZERS_M33["physical"] if paths["native_dll"] is not None else SYNTHESIZERS["physical"]
            synthesizers = [
                {"id": "neural", "label": SYNTHESIZERS_M33["neural"]},
                {"id": "physical", "label": phys_label},
            ]
            presets = self._presets(prefer_m33=True)
            return {
                "ok": True,
                "engine_mode": "m33",
                "source_dim": 14,
                "source_specs": [dict(s) for s in M33_SOURCE14_SPECS],
                "presets": [self._public_preset(p) for p in presets.values()],
                "groups": [
                    {key: g.get(key) for key in ("id", "label", "desc", "recommended_delta", "coupling_note", "is_speaker", "is_timing", "requires_alignment")}
                    for g in M33_ORGAN_GROUPS.values()
                ],
                "model_source": "m33_bundle",
                "synthesizers": synthesizers,
                "cuda_available": ort_cuda_available(),
            }

        from m27_voice_morph.presets import ORGAN_GROUPS

        for model_name in ("Vox2Tract-Lite", "Vox2Spk-Lite"):
            if not LOCAL_MODEL_MANAGER.active_path(model_name).is_file():
                raise FileNotFoundError(f"项目模型包缺少 {model_name} 权重")
        synthesizers = [{"id": "physical", "label": SYNTHESIZERS["physical"]}]
        if LOCAL_MODEL_MANAGER.is_enabled("Tract2Vox-Lite") and LOCAL_MODEL_MANAGER.active_path("Tract2Vox-Lite").is_file():
            synthesizers.insert(0, {"id": "neural", "label": SYNTHESIZERS["neural"]})
        presets = self._presets(prefer_m33=False)
        return {
            "ok": True,
            "engine_mode": "m27",
            "source_dim": 9,
            "presets": [self._public_preset(p) for p in presets.values()],
            "groups": [
                {key: g.get(key) for key in ("id", "label", "desc", "recommended_delta", "coupling_note", "is_speaker", "is_timing", "requires_alignment")}
                for g in ORGAN_GROUPS.values()
            ],
            "model_source": "project_bundle",
            "synthesizers": synthesizers,
            "cuda_available": ort_cuda_available(),
        }

    @staticmethod
    def _m33_phys_to_legacy_m27_phys(m33_phys: np.ndarray, f0_hz: np.ndarray) -> np.ndarray:
        """Build a fallback 27-dim M27 physical array from M33 when native VTL M33 DLL is unavailable."""
        n = m33_phys.shape[0]
        m27 = np.zeros((n, 27), dtype=np.float32)
        m27[:, 0:17] = m33_phys[:, 0:17]
        m27[:, 17] = np.clip(np.where(f0_hz > 1.0, f0_hz, 125.0), 40.0, 600.0)
        m27[:, 18] = np.clip(m33_phys[:, M33_INDEX["PR"]] * 10.0, 0.0, 16000.0)
        m27[:, 19] = m33_phys[:, M33_INDEX["XB"]]
        m27[:, 20] = m33_phys[:, M33_INDEX["XT"]]
        m27[:, 21] = m33_phys[:, M33_INDEX["CA"]]
        m27[:, 22] = m33_phys[:, M33_INDEX["LAG"]]
        m27[:, 23] = m33_phys[:, M33_INDEX["RA"]]
        m27[:, 24] = np.clip(m33_phys[:, M33_INDEX["SKEW"]] * 1.6, -1.0, 1.0)
        m27[:, 25] = m33_phys[:, M33_INDEX["FL"]]
        m27[:, 26] = m33_phys[:, M33_INDEX["SHIM"]]
        return m27

    def _analyze(self, serialized, name, *, device="cpu") -> AnalyzedClip:
        if error := self.native_engine._validate_requested_device(device):
            raise AnnotationControlError(error)
        wav = decode_base64_payload(serialized, field=f"{name}.wav_base64", max_bytes=8 * 1024 * 1024)
        try:
            raw_16k, _ = decode_audio_bytes(
                wav,
                target_sr=ofr.SAMPLE_RATE_16K,
                mono=True,
                max_duration_sec=15.0,
                allow_truncate=False,
            )
        except AudioDurationError as error:
            raise ValueError(f"{name}片段时长须为 0.04–15 秒") from error
        except Exception as error:
            raise ValueError(f"{name}片段的音频格式无效") from error

        dur_sec = len(raw_16k) / float(ofr.SAMPLE_RATE_16K)
        if not 0.04 <= dur_sec <= 15.0:
            raise ValueError(f"{name}片段时长须为 0.04–15 秒")

        ensure_pure_numpy_imports()
        t0 = time.perf_counter()
        n_frames = len(raw_16k) // ofr.HOP_SAMPLES_16K
        wav_16k = np.ascontiguousarray(raw_16k[: n_frames * ofr.HOP_SAMPLES_16K], dtype=np.float32)
        if not 2 <= n_frames <= MAX_FRAMES:
            raise ValueError(f"{name}音频帧数不在可处理范围内")

        if self._use_m33():
            from m27_voice_morph.morpher import normalize_m27_phys

            m33_norm, m33_phys, f0_hz_m33, voiced_b = run_vox2tract_m33_onnx(wav_16k, device=device)
            spk_emb_v3 = extract_vox2spk_v3_onnx(wav_16k, device=device)
            voiced_f = voiced_b.astype(np.float32)
            energy_gate = compute_audio_energy_gate_50hz(wav_16k, n_frames)
            voiced_gate, speech_gate = compute_m33_gates(
                m33_phys, f0_voiced=voiced_f, energy_gate=energy_gate
            )
            steady = extract_m33_source14_from_phys(
                m33_phys,
                f0_hz_m33,
                voiced_mask=(voiced_gate > 0.5),
                speech_mask=(speech_gate > 0.5),
                center_fraction=0.4,
            )
            m27_phys_fb = self._m33_phys_to_legacy_m27_phys(m33_phys, f0_hz_m33)
            m27_norm_fb = normalize_m27_phys(m27_phys_fb)
            invert_ms = (time.perf_counter() - t0) * 1000.0
            return AnalyzedClip(
                clip_id=uuid4().hex,
                name=name,
                wav_16k=wav_16k,
                m27_norm=m27_norm_fb,
                m27_phys=m27_phys_fb,
                f0_voiced=voiced_f,
                voiced_gate=voiced_gate,
                speech_gate=speech_gate,
                spk_emb=spk_emb_v3[None, :],
                dur_sec=len(wav_16k) / float(ofr.SAMPLE_RATE_16K),
                n_frames=n_frames,
                invert_ms=invert_ms,
                m33_norm=m33_norm,
                m33_phys=m33_phys,
                f0_hz_m33=f0_hz_m33,
                voiced_m33=voiced_f,
                spk_emb_v3=spk_emb_v3,
                steady_source14_pa=steady["source14_phys_pa"],
                energy_gate=energy_gate,
            )

        from kf_ipa_synth.m27_contract import denormalize_m27, normalize_f0_m27
        from m27_voice_morph.curves import compute_voicing_and_speech_gates

        f0_hz, voiced = extract_swift_f0_50hz(wav_16k, fmin=46.875, fmax=2093.75, num_frames=n_frames)
        f0_norm = normalize_f0_m27(f0_hz)
        tr, pr, gl, _, _, _ = run_vox2tract_chunk(wav_16k, f0_norm, device=device)
        m27_norm = np.concatenate([tr[0], f0_norm[:, None], pr[0], gl[0]], axis=-1).astype(np.float32)
        m27_phys = denormalize_m27(m27_norm)
        spk_emb, _ = extract_speaker_embedding(wav_16k, device=device)
        voiced_f = np.asarray(voiced, dtype=np.float32).reshape(-1)[:n_frames]
        voiced_gate, speech_gate = compute_voicing_and_speech_gates(m27_phys, f0_voiced=voiced_f)
        invert_ms = (time.perf_counter() - t0) * 1000.0

        return AnalyzedClip(
            clip_id=uuid4().hex,
            name=name,
            wav_16k=wav_16k,
            m27_norm=m27_norm,
            m27_phys=m27_phys,
            f0_voiced=voiced_f,
            voiced_gate=voiced_gate,
            speech_gate=speech_gate,
            spk_emb=spk_emb,
            dur_sec=len(wav_16k) / float(ofr.SAMPLE_RATE_16K),
            n_frames=n_frames,
            invert_ms=invert_ms,
        )

    def _clip(self, data, key) -> AnalyzedClip:
        clip_id = data.get(key)
        with self.lock:
            if not isinstance(clip_id, str) or clip_id not in self.clips:
                raise ValueError("录音分析已失效，请重新分析音频。")
            self.clips.move_to_end(clip_id)
            return self.clips[clip_id]

    @staticmethod
    def _knots(knots, name):
        if not isinstance(knots, list) or not 2 <= len(knots) <= 50:
            raise ValueError(f"{name}曲线须包含 2–50 个节点")
        for i, knot in enumerate(knots):
            if not isinstance(knot, dict):
                raise ValueError(f"{name}曲线节点格式无效")
            for key in ("t", "v"):
                err = validate_scalar_range(f"{name}[{i}].{key}", knot.get(key), 0, 1, "ratio", tol=0)
                if err:
                    raise AnnotationControlError(err)
        if any(a["t"] >= b["t"] for a, b in zip(knots, knots[1:])):
            raise ValueError(f"{name}曲线节点时间须严格递增")
        return knots

    def _prepare_neural_gain(self, wav: np.ndarray, audio_gain: str | None) -> np.ndarray:
        prepared = np.asarray(wav, dtype=np.float32)
        if audio_gain != "original":
            prepared = _normalize_playback(prepared)
        return apply_synthesis_gain(prepared, audio_gain)

    def _synthesize_neural_onnx(self, m27_norm: np.ndarray, spk_seq: Optional[np.ndarray], device: str) -> Tuple[np.ndarray, int]:
        n_frames = m27_norm.shape[0]
        if spk_seq is None:
            e = np.zeros((n_frames, 512), dtype=np.float32)
            e[:, 0] = 1.0
        else:
            e = np.asarray(spk_seq, dtype=np.float32)
        with self.native_engine._vocoder_lock:
            wav_16k, _ = synthesize_tract2vox(m27_norm, e, device=device)
        return np.asarray(wav_16k, dtype=np.float32), ofr.SAMPLE_RATE_16K

    def _synthesize_m33_neural_onnx(
        self,
        m33_norm: np.ndarray,
        f0_hz: np.ndarray,
        voiced: np.ndarray,
        spk_emb: np.ndarray,
        device: str,
        *,
        spk_emb_b: Optional[np.ndarray] = None,
        spk_mix_curve_50hz: Optional[np.ndarray] = None,
    ) -> Tuple[np.ndarray, int]:
        with self.native_engine._vocoder_lock:
            if spk_emb_b is not None and spk_mix_curve_50hz is not None and len(spk_mix_curve_50hz) > 0:
                w_min = float(np.min(spk_mix_curve_50hz))
                w_max = float(np.max(spk_mix_curve_50hz))
            else:
                w_min, w_max = 0.0, 0.0
            if spk_emb_b is not None and spk_mix_curve_50hz is not None and w_min >= 0.999:
                wav, sr = synthesize_tract2vox_m33_24k_onnx(m33_norm, f0_hz, voiced, spk_emb_b, device=device)
            elif spk_emb_b is not None and spk_mix_curve_50hz is not None and w_max > 1e-4 and (w_max - w_min) <= 1e-3:
                ensure_pure_numpy_imports()
                from m27_voice_morph.morpher import slerp_speaker_sequence

                w_const = np.array([0.5 * (w_min + w_max)], dtype=np.float32)
                spk_mid = slerp_speaker_sequence(spk_emb, spk_emb_b, w_const)[0]
                wav, sr = synthesize_tract2vox_m33_24k_onnx(m33_norm, f0_hz, voiced, spk_mid, device=device)
            elif spk_emb_b is not None and spk_mix_curve_50hz is not None and w_max > 1e-4:
                # Same excitation seed keeps Glottis-NSF phase 100% locked across A and B for artifact-free crossfade
                wav_a, sr = synthesize_tract2vox_m33_24k_onnx(m33_norm, f0_hz, voiced, spk_emb, device=device, seed=20261203)
                wav_b, _ = synthesize_tract2vox_m33_24k_onnx(m33_norm, f0_hz, voiced, spk_emb_b, device=device, seed=20261203)
                n = min(len(wav_a), len(wav_b))
                t_f = (np.arange(len(spk_mix_curve_50hz), dtype=np.float64) + 0.5) / 50.0
                t_s = np.arange(n, dtype=np.float64) / float(sr)
                w_s = np.clip(np.interp(t_s, t_f, spk_mix_curve_50hz.astype(np.float64)), 0.0, 1.0).astype(np.float32)
                wav = (1.0 - w_s) * wav_a[:n] + w_s * wav_b[:n]
            else:
                wav, sr = synthesize_tract2vox_m33_24k_onnx(m33_norm, f0_hz, voiced, spk_emb, device=device)
        return np.asarray(wav, dtype=np.float32), sr

    def _synthesize_m33_physical(self, m33_phys: np.ndarray, f0_hz: np.ndarray, audio_gain: str) -> Tuple[bytes, int]:
        dense_mgr = getattr(self.native_engine, "_dense", None)
        rendered = synthesize_vtl_m33_physical(m33_phys, f0_hz, dense_manager=dense_mgr)
        if rendered is not None:
            wav_48k, rate = rendered
            prepared = wav_48k if audio_gain == "original" else _normalize_playback(wav_48k)
            return pcm_float_to_wav_bytes(apply_synthesis_gain(prepared, audio_gain), rate), rate
        m27_fb = self._m33_phys_to_legacy_m27_phys(m33_phys, f0_hz)
        return self.native_engine._synthesize_vtl_from_m27(m27_fb, audio_gain=audio_gain), 48_000

    def _synthesize_baseline_cached(
        self, clip: AnalyzedClip, synth: str, device: str, audio_gain: str
    ) -> Tuple[bytes, int]:
        eff_dev = device if synth == "neural" else "cpu"
        key = (synth, eff_dev, str(audio_gain))
        with self.lock:
            cached = clip.baseline_cache.get(key)
        if cached is not None:
            return cached
        is_m33 = clip.m33_norm is not None and clip.m33_phys is not None and clip.f0_hz_m33 is not None and clip.voiced_m33 is not None
        if synth == "neural":
            if error := self.native_engine._validate_requested_device(device):
                raise AnnotationControlError(error)
            if is_m33 and clip.spk_emb_v3 is not None:
                wav, rate = self._synthesize_m33_neural_onnx(clip.m33_norm, clip.f0_hz_m33, clip.voiced_m33, clip.spk_emb_v3, device)
            else:
                wav, rate = self._synthesize_neural_onnx(clip.m27_norm, clip.spk_emb, device)
            wav_bytes = pcm_float_to_wav_bytes(self._prepare_neural_gain(wav, audio_gain), rate)
        else:
            if is_m33:
                wav_bytes, rate = self._synthesize_m33_physical(clip.m33_phys, clip.f0_hz_m33, audio_gain)
            else:
                wav_bytes = self.native_engine._synthesize_vtl_from_m27(clip.m27_phys, audio_gain=audio_gain)
                rate = 48_000
        with self.lock:
            clip.baseline_cache[key] = (wav_bytes, rate)
        return wav_bytes, rate

    def _validate_custom_preset_fields(self, data: Dict[str, Any], *, require_label: bool, require_source: bool) -> Dict[str, Any]:
        out: Dict[str, Any] = {}
        if require_label or "label" in data:
            label = data.get("label")
            if not isinstance(label, str) or not 1 <= len(label.strip()) <= 40:
                raise ValueError("请填写 1–40 字的预设名称")
            out["label"] = label.strip()
        if "desc" in data and data.get("desc") is not None:
            desc = data.get("desc")
            if not isinstance(desc, str) or len(desc.strip()) > 160:
                raise ValueError("预设说明须为不超过 160 字的文本")
            out["desc"] = desc.strip()
        if require_source or "source14_phys_pa" in data:
            arr14, err = validate_m33_source14_pa(data.get("source14_phys_pa"), field="source14_phys_pa")
            if err:
                raise AnnotationControlError(err)
            assert arr14 is not None
            out["source14_phys_pa"] = arr14.tolist()
        if "f0_shift_semitones" in data and data.get("f0_shift_semitones") is not None:
            st = data.get("f0_shift_semitones")
            if err := validate_scalar_range("f0_shift_semitones", st, -24, 24, "st", tol=0):
                raise AnnotationControlError(err)
            out["f0_shift_semitones"] = float(st)
        if "f0_target_hz" in data:
            thz = data.get("f0_target_hz")
            if thz is None:
                out["f0_target_hz"] = None
            else:
                if err := validate_scalar_range("f0_target_hz", thz, 20, 1200, "Hz", tol=0):
                    raise AnnotationControlError(err)
                out["f0_target_hz"] = float(thz)
        if "default_f0_coupling" in data and data.get("default_f0_coupling") is not None:
            if not isinstance(data.get("default_f0_coupling"), bool):
                raise ValueError("基频联动选项须为布尔值")
            out["default_f0_coupling"] = bool(data["default_f0_coupling"])
        if "is_voiceless_target" in data and data.get("is_voiceless_target") is not None:
            if not isinstance(data.get("is_voiceless_target"), bool):
                raise ValueError("清音/全语音段门控选项须为布尔值")
            out["is_voiceless_target"] = bool(data["is_voiceless_target"])
        return out

    def dispatch(self, data):
        if not isinstance(data, dict):
            raise ValueError("发声调音台请求须为 JSON 对象")
        device = data.get("device", "cpu")
        if device not in ("cpu", "cuda"):
            raise AnnotationControlError(validation_error("device", "请选择本地 CPU 或 CUDA GPU"))
        action = data.get("action")
        if action == "analyze":
            clip = self._analyze(data.get("wav_base64"), "待分析", device=device)
            with self.lock:
                self.clips[clip.clip_id] = clip
                if len(self.clips) > MAX_ANALYZED_CLIPS:
                    self.clips.popitem(last=False)
            return {"ok": True, **clip.to_public_meta(), "device_effective": device}
        if action == "save_preset":
            fields = self._validate_custom_preset_fields(data, require_label=True, require_source=True)
            store = self._get_m33_preset_store()
            with self._preset_lock:
                entry = store.save_custom(
                    uuid4().hex,
                    label=fields["label"],
                    source14_phys_pa=fields["source14_phys_pa"],
                    desc=fields.get("desc", "由高级声门参数面板创建的自定义预设"),
                    f0_shift_semitones=fields.get("f0_shift_semitones", 0.0),
                    f0_target_hz=fields.get("f0_target_hz"),
                    default_f0_coupling=fields.get("default_f0_coupling", False),
                    is_voiceless_target=fields.get("is_voiceless_target", False),
                    source_origin="custom_manual",
                )
            return {"ok": True, "preset": self._public_preset(entry)}
        if action == "update_preset":
            preset_id = data.get("preset_id")
            if not isinstance(preset_id, str) or not preset_id.strip():
                raise ValueError("请指定要修改的自定义发声预设")
            fields = self._validate_custom_preset_fields(data, require_label=False, require_source=False)
            if not fields:
                raise ValueError("请提供至少一项要修改的预设名称或参数")
            store = self._get_m33_preset_store()
            with self._preset_lock:
                entry = store.update_custom(
                    preset_id.strip(),
                    label=fields.get("label"),
                    desc=fields.get("desc"),
                    source14_phys_pa=fields.get("source14_phys_pa"),
                    f0_shift_semitones=fields.get("f0_shift_semitones"),
                    f0_target_hz=fields["f0_target_hz"] if "f0_target_hz" in fields else ...,
                    default_f0_coupling=fields.get("default_f0_coupling"),
                    is_voiceless_target=fields.get("is_voiceless_target"),
                )
            return {"ok": True, "preset": self._public_preset(entry)}
        if action == "delete_preset":
            preset_id = data.get("preset_id")
            if not isinstance(preset_id, str) or not preset_id.strip():
                raise ValueError("请指定要删除的自定义发声态预设")
            pid = preset_id.strip()
            use_m33 = self._use_m33()
            m33_store = self._get_m33_preset_store() if use_m33 else None
            legacy_store = self._get_preset_store()
            with self._preset_lock:
                deleted = m33_store.delete_custom(pid) if m33_store is not None else False
                if not deleted:
                    deleted = legacy_store.delete_custom(pid)
            if not deleted:
                raise ValueError("仅可删除已保存的自定义发声态预设")
            return {"ok": True, "deleted_id": pid}
        if action not in ("extract_preset", "render_preset", "render_dual", "render_baseline"):
            raise ValueError("请选择发声调音台操作")

        clip = self._clip(data, "clip_id")
        if action == "render_baseline":
            synth = data.get("synth", "neural")
            if synth not in ("neural", "physical"):
                raise ValueError("合成音源无效")
            gain = data.get("audio_gain", "peak")
            wav_bytes, rate = self._synthesize_baseline_cached(clip, synth, device, gain)
            is_m33 = clip.m33_norm is not None
            labels = SYNTHESIZERS_M33 if is_m33 else SYNTHESIZERS
            return {
                "ok": True,
                "baseline_audio_base64": b64encode(wav_bytes).decode("ascii"),
                "baseline_rate_hz": rate,
                "label": labels[synth],
                "device_effective": device if synth == "neural" else "cpu",
            }
        if action == "extract_preset":
            label = data.get("label")
            if not isinstance(label, str) or not 1 <= len(label.strip()) <= 40:
                raise ValueError("请填写 1–40 字的预设名称")
            voiced = clip.voiced_gate > 0.5
            speech = clip.speech_gate > 0.5
            active_mask = voiced if np.any(voiced) else speech
            if not np.any(active_mask):
                raise ValueError("未找到可提取发声态的有效语音帧")
            if clip.m33_phys is not None and clip.f0_hz_m33 is not None:
                extracted = extract_m33_source14_from_phys(
                    clip.m33_phys,
                    clip.f0_hz_m33,
                    voiced_mask=voiced if np.any(voiced) else None,
                    speech_mask=speech if np.any(speech) else None,
                    center_fraction=0.4,
                )
                store = self._get_m33_preset_store()
                with self._preset_lock:
                    entry = store.save_custom(
                        uuid4().hex,
                        label=label.strip(),
                        source14_phys_pa=extracted["source14_phys_pa"],
                        desc="从录音中间 40% 稳态帧提取的 M33 14 维自定义预设",
                        ref_f0_hz=extracted["ref_f0_hz"],
                        is_voiceless_target=extracted["is_voiceless_target"],
                        source_origin="custom_extracted",
                    )
                return {"ok": True, "preset": self._public_preset(entry)}

            ensure_pure_numpy_imports()
            from m27_voice_morph.presets import extract_phonation_preset_from_m27_phys

            extracted = extract_phonation_preset_from_m27_phys(
                clip.m27_phys,
                voiced_mask=active_mask,
                center_fraction=0.4,
            )
            extracted.pop("frames_used")
            store = self._get_preset_store()
            with self._preset_lock:
                entry = store.save_custom(uuid4().hex, label=label.strip(), **extracted)
            return {"ok": True, "preset": self._public_preset(entry)}

        ensure_pure_numpy_imports()
        from m27_voice_morph.curves import F0ShiftOutOfRange

        try:
            if clip.m33_norm is not None and clip.m33_phys is not None and clip.f0_hz_m33 is not None and clip.voiced_m33 is not None:
                return self._render_mixer_m33(data, action, clip, device)
            return self._render_mixer(data, action, clip, device)
        except F0ShiftOutOfRange as error:
            err = validate_scalar_range("f0_hz", error.hz, 40, 600, "Hz", tol=0)
            if err is not None:
                err["error"]["hint"] = f"f0_hz ({error.hz:.1f} Hz) 超出 VTL 物理声门原生范围 [40, 600] Hz；请切换神经合成或调整移调"
                raise AnnotationControlError(err) from error
            raise AnnotationControlError(
                validation_error("f0_hz", f"f0_hz ({error.hz}) 超出 VTL 物理声门原生范围 [40, 600] Hz；请切换神经合成或调整移调")
            ) from error

    def _render_mixer_m33(self, data: Dict[str, Any], action: str, clip: AnalyzedClip, device: str) -> Dict[str, Any]:
        from m27_voice_morph.morpher import DIPLOPHONIA_MODES, mix_diplophonia_audio

        interp = data.get("interp_mode", "smoothstep")
        synth = data.get("synth", "neural")
        smooth = data.get("smooth_ms", 25)
        gate = data.get("voicing_gate", True)
        f0 = data.get("f0_coupling", False)
        if interp not in ("linear", "smoothstep") or synth not in ("neural", "physical"):
            raise ValueError("插值方式或合成音源无效")
        if not isinstance(gate, bool) or not isinstance(f0, bool):
            raise ValueError("门控与 F0 联动开关须为布尔值")
        if err := validate_scalar_range("smooth_ms", smooth, 0, 80, "ms", tol=0):
            raise AnnotationControlError(err)
        out_f0_range = (40.0, 600.0) if synth == "physical" else None

        assert clip.m33_norm is not None and clip.f0_hz_m33 is not None and clip.voiced_m33 is not None and clip.spk_emb_v3 is not None

        spk_b_mix: Optional[np.ndarray] = None
        spk_w_mix: Optional[np.ndarray] = None
        if action == "render_preset":
            preset_id = data.get("preset_id")
            presets = self._presets(prefer_m33=True)
            preset = presets.get(preset_id) if isinstance(preset_id, str) else None
            custom_src14: Optional[List[float]] = None
            if "custom_source14_pa" in data and data.get("custom_source14_pa") is not None:
                arr14, err = validate_m33_source14_pa(data.get("custom_source14_pa"), field="custom_source14_pa")
                if err:
                    raise AnnotationControlError(err)
                assert arr14 is not None
                custom_src14 = arr14.tolist()
            if preset is None:
                if custom_src14 is None:
                    raise ValueError("请选择可用的发声态预设")
                preset = {
                    "id": "custom_live",
                    "label": "自定义实时参数",
                    "source14_phys_pa": custom_src14,
                    "f0_shift_semitones": 0.0,
                    "default_f0_coupling": False,
                    "is_voiceless_target": False,
                }
            shift = data.get("f0_shift_semitones")
            if shift is not None and (err := validate_scalar_range("f0_shift_semitones", shift, -24, 24, "st", tol=0)):
                raise AnnotationControlError(err)
            f0_target = data.get("f0_target_hz")
            if f0_target is not None and (err := validate_scalar_range("f0_target_hz", f0_target, 20, 1200, "Hz", tol=0)):
                raise AnnotationControlError(err)
            voiceless_override: Optional[bool] = None
            if "is_voiceless_target" in data and data.get("is_voiceless_target") is not None:
                if not isinstance(data.get("is_voiceless_target"), bool):
                    raise ValueError("清音/全语音段门控选项须为布尔值")
                voiceless_override = bool(data["is_voiceless_target"])
            default_irreg = preset.get("default_creak_irregularity", 0.30)
            creak_irreg = data.get("creak_irregularity", default_irreg)
            if err := validate_scalar_range("creak_irregularity", creak_irreg, 0, 1, "ratio", tol=0):
                raise AnnotationControlError(err)
            dip_mode = data.get("diplophonia_mode", preset.get("default_diplophonia_mode", "parallel"))
            if dip_mode not in DIPLOPHONIA_MODES:
                raise ValueError("双音调耦合机制无效，须为 parallel、ventricular 或 vertical")
            default_dip_ratio = preset.get("default_diplophonia_ratio", DIPLOPHONIA_MODES[dip_mode]["default_ratio"])
            dip_ratio = data.get("diplophonia_ratio", default_dip_ratio)
            if err := validate_scalar_range("diplophonia_ratio", dip_ratio, 0.35, 2.00, "ratio", tol=0):
                raise AnnotationControlError(err)
            enable_f0 = f0 if "f0_coupling" in data else bool(preset.get("default_f0_coupling", False))
            config = M33PresetMorphConfig(
                preset_id=str(preset.get("id", "custom_live")),
                knots=self._knots(data.get("knots"), "发声态"),
                interp_mode=interp,
                enable_voicing_gate=gate,
                smooth_ms=float(smooth),
                enable_f0_coupling=enable_f0,
                f0_shift_semitones=float(shift) if shift is not None else None,
                f0_target_hz=float(f0_target) if f0_target is not None else None,
                creak_irregularity=float(creak_irreg),
                diplophonia_mode=str(dip_mode),
                diplophonia_ratio=float(dip_ratio),
                output_f0_range_hz=out_f0_range,
            )
            result = apply_m33_preset_phonation_morph(
                clip.m33_norm,
                clip.f0_hz_m33,
                clip.voiced_m33,
                config,
                preset_dict=preset,
                custom_source14_pa=custom_src14,
                is_voiceless_override=voiceless_override,
                energy_gate=clip.energy_gate,
            )
            extra: Dict[str, Any] = {
                "engine_mode": "m33",
                "applied_curves": {"preset": result["w_eff"].tolist()},
                "f0_shift_st": result["applied_semitones"],
            }
            if result["f0_target_hz"] is not None:
                extra["f0_target_hz"] = result["f0_target_hz"]
            if result.get("diplophonia") is not None:
                extra["diplophonia_mode"] = result["diplophonia"]["mode"]
                extra["diplophonia_ratio"] = result["diplophonia"]["ratio"]
        else:
            source = self._clip(data, "source_id")
            if source.m33_norm is None or source.f0_hz_m33 is None or source.voiced_m33 is None or source.spk_emb_v3 is None:
                raise ValueError("说话人 B 分析轨道版本不匹配，请重新加载说话人 B 音频")
            curves = data.get("curves")
            if not isinstance(curves, dict) or not curves.keys() <= M33_ORGAN_GROUPS.keys() or not curves:
                raise ValueError("请选择至少一项可混合的声音属性")
            for group, knots in curves.items():
                self._knots(knots, group)
            if synth == "physical" and "speaker" in curves:
                raise ValueError("音色轨需要 Tract2Vox-M33 神经合成")
            delta = data.get("delta_groups", [])
            if not isinstance(delta, list) or any(g not in M33_ORGAN_GROUPS or g in ("speaker", "timing") or g not in curves for g in delta):
                raise ValueError("相对偏移仅可用于已启用的声道或发声轨")
            anchors = self._mixer_anchors(data.get("anchors", []), clip.dur_sec, source.dur_sec)
            timing_engaged = any(float(k.get("v", 0)) > 0.005 for k in curves.get("timing", []))
            if timing_engaged and not anchors:
                raise ValueError("启用「时长与韵律」轨前，请先为说话人 A 与 B 完成文字或音节标注对齐")
            result = apply_m33_dual_speaker_morph(
                clip.m33_norm,
                clip.f0_hz_m33,
                clip.voiced_m33,
                source.m33_norm,
                source.f0_hz_m33,
                source.voiced_m33,
                spk_emb_a=clip.spk_emb_v3,
                spk_emb_b=source.spk_emb_v3,
                group_curves=curves,
                delta_groups=delta,
                anchors_sec=anchors,
                interp_mode=interp,
                smooth_ms=float(smooth),
                enable_voicing_gate=gate,
                enable_f0_coupling=f0,
                output_f0_range_hz=out_f0_range,
                energy_gate_a=clip.energy_gate,
                energy_gate_b=source.energy_gate,
            )
            if "speaker" in result["applied_curves"]:
                spk_b_mix = source.spk_emb_v3
                spk_w_mix = result["applied_curves"]["speaker"]
            extra = {
                "engine_mode": "m33",
                "applied_curves": {group: result["applied_curves"][group].tolist() for group in curves},
                "f0_shift_st": result["auto_f0_shift_semitones"],
                "out_dur_sec": result.get("out_dur_sec"),
                "align_mode": "textgrid" if anchors else "dtw",
                "align_info": result.get("align_info"),
            }

        gain = data.get("audio_gain", "peak")
        t_synth = time.perf_counter()
        dip = result.get("diplophonia")
        dip_active = dip is not None and float(np.max(dip["mix_curve_50hz"])) > 1e-4

        if synth == "neural":
            if error := self.native_engine._validate_requested_device(device):
                raise AnnotationControlError(error)
            wav, rate = self._synthesize_m33_neural_onnx(
                result["m33_norm"],
                result["f0_hz"],
                result["voiced"],
                clip.spk_emb_v3,
                device,
                spk_emb_b=spk_b_mix,
                spk_mix_curve_50hz=spk_w_mix,
            )
            if dip_active:
                wav_b, _ = self._synthesize_m33_neural_onnx(
                    dip["m33_secondary_norm"],
                    dip["f0_secondary_hz"],
                    dip["voiced_secondary"],
                    clip.spk_emb_v3,
                    device,
                )
                wav = mix_diplophonia_audio(
                    wav,
                    wav_b,
                    dip["mix_curve_50hz"],
                    dip["f_b_50hz"],
                    rate,
                    ratio_b_max=dip["ratio_b_max"],
                    am_depth_max=dip["am_depth_max"],
                )
            wav_bytes = pcm_float_to_wav_bytes(self._prepare_neural_gain(wav, gain), rate)
            eff_device = device
        else:
            if dip_active:
                bytes_a, rate_a = self._synthesize_m33_physical(result["m33_phys"], result["f0_hz"], "original")
                bytes_b, _ = self._synthesize_m33_physical(dip["m33_secondary_phys"], dip["f0_secondary_hz"], "original")
                wav_a, _ = sf.read(BytesIO(bytes_a), dtype="float32")
                wav_b, _ = sf.read(BytesIO(bytes_b), dtype="float32")
                mixed = mix_diplophonia_audio(
                    wav_a, wav_b, dip["mix_curve_50hz"], dip["f_b_50hz"], int(rate_a),
                    ratio_b_max=dip["ratio_b_max"], am_depth_max=dip["am_depth_max"],
                )
                wav_bytes = pcm_float_to_wav_bytes(apply_synthesis_gain(mixed, gain), int(rate_a))
                rate = int(rate_a)
            else:
                wav_bytes, rate = self._synthesize_m33_physical(result["m33_phys"], result["f0_hz"], gain)
            eff_device = "cpu"

        if bool(data.get("include_baseline")):
            base_bytes, base_rate = self._synthesize_baseline_cached(clip, synth, device, gain)
            extra["baseline_audio_base64"] = b64encode(base_bytes).decode("ascii")
            extra["baseline_rate_hz"] = base_rate
        synth_ms = round((time.perf_counter() - t_synth) * 1000.0, 1)
        return {
            "ok": True,
            "audio_base64": b64encode(wav_bytes).decode("ascii"),
            "rate_hz": rate,
            "label": SYNTHESIZERS_M33[synth],
            "device_effective": eff_device,
            "synth_ms": synth_ms,
            **extra,
        }

    def _render_mixer(self, data, action, clip, device):
        ensure_pure_numpy_imports()
        from m27_voice_morph.morpher import (
            DIPLOPHONIA_MODES,
            DualMorphConfig,
            PresetMorphConfig,
            apply_dual_speaker_morph,
            apply_preset_phonation_morph,
            apply_subharmonic_creaky_falsetto,
            apply_voiced_falsetto_softening,
            mix_diplophonia_audio,
        )
        from m27_voice_morph.presets import ORGAN_GROUPS

        interp = data.get("interp_mode", "smoothstep")
        synth = data.get("synth", "neural")
        smooth = data.get("smooth_ms", 25)
        gate = data.get("voicing_gate", True)
        f0 = data.get("f0_coupling", False)
        if interp not in ("linear", "smoothstep") or synth not in ("neural", "physical"):
            raise ValueError("插值方式或合成音源无效")
        if not isinstance(gate, bool) or not isinstance(f0, bool):
            raise ValueError("门控与 F0 联动开关须为布尔值")
        if err := validate_scalar_range("smooth_ms", smooth, 0, 80, "ms", tol=0):
            raise AnnotationControlError(err)
        options = dict(interp_mode=interp, smooth_ms=smooth, enable_voicing_gate=gate, enable_f0_coupling=f0,
                       output_f0_range_hz=(40.0, 600.0) if synth == "physical" else None)
        if action == "render_preset":
            preset_id = data.get("preset_id")
            preset = self._presets(prefer_m33=False).get(preset_id) if isinstance(preset_id, str) else None
            if preset is None:
                raise ValueError("请选择可用的发声态预设")
            shift = data.get("f0_shift_semitones")
            if shift is not None and (err := validate_scalar_range("f0_shift_semitones", shift, -12, 12, "st", tol=0)):
                raise AnnotationControlError(err)
            default_irreg = preset.get("default_creak_irregularity", 0.30)
            creak_irreg = data.get("creak_irregularity", default_irreg)
            if err := validate_scalar_range("creak_irregularity", creak_irreg, 0, 1, "ratio", tol=0):
                raise AnnotationControlError(err)
            dip_mode = data.get("diplophonia_mode", preset.get("default_diplophonia_mode", "parallel"))
            if dip_mode not in DIPLOPHONIA_MODES:
                raise ValueError("双音调耦合机制无效，须为 parallel、ventricular 或 vertical")
            default_dip_ratio = preset.get("default_diplophonia_ratio", DIPLOPHONIA_MODES[dip_mode]["default_ratio"])
            dip_ratio = data.get("diplophonia_ratio", default_dip_ratio)
            if err := validate_scalar_range("diplophonia_ratio", dip_ratio, 0.35, 2.00, "ratio", tol=0):
                raise AnnotationControlError(err)
            if "f0_coupling" not in data and preset.get("default_f0_coupling"):
                options["enable_f0_coupling"] = True
            config = PresetMorphConfig(
                preset_id=preset_id,
                knots=self._knots(data.get("knots"), "发声态"),
                f0_shift_semitones=shift,
                creak_irregularity=float(creak_irreg),
                diplophonia_mode=str(dip_mode),
                diplophonia_ratio=float(dip_ratio),
                **options,
            )
            result = apply_preset_phonation_morph(clip.m27_norm, config, preset_dict=preset, f0_voiced=clip.f0_voiced)
            speakers = clip.spk_emb
            extra = {"applied_curves": {"preset": result["w_eff"].tolist()}, "f0_shift_st": result["applied_semitones"]}
            if result["f0_target_hz"] is not None:
                extra["f0_target_hz"] = result["f0_target_hz"]
            if result.get("diplophonia") is not None:
                extra["diplophonia_mode"] = result["diplophonia"]["mode"]
                extra["diplophonia_ratio"] = result["diplophonia"]["ratio"]
        else:
            source = self._clip(data, "source_id")
            curves = data.get("curves")
            if not isinstance(curves, dict) or not curves.keys() <= ORGAN_GROUPS.keys() or not curves:
                raise ValueError("请选择至少一项可混合的声音属性")
            for group, knots in curves.items():
                self._knots(knots, group)
            if synth == "physical" and "speaker" in curves:
                raise ValueError("音色轨需要 Tract2Vox-Lite")
            delta = data.get("delta_groups", [])
            if not isinstance(delta, list) or any(g not in ORGAN_GROUPS or g in ("speaker", "timing") or g not in curves for g in delta):
                raise ValueError("相对偏移仅可用于已启用的声道或发声轨")
            anchors = self._mixer_anchors(data.get("anchors", []), clip.dur_sec, source.dur_sec)
            timing_engaged = any(float(k.get("v", 0)) > 0.005 for k in curves.get("timing", []))
            if timing_engaged and not anchors:
                raise ValueError("启用「时长与韵律」轨前，请先为说话人 A 与 B 完成文字或音节标注对齐")
            config = DualMorphConfig(align_mode="anchors" if anchors else "dtw", anchors_sec=anchors,
                                     group_curves=curves, delta_groups=delta, **options)
            result = apply_dual_speaker_morph(clip.m27_norm, source.m27_norm, config, spk_emb_a=clip.spk_emb,
                                              spk_emb_b=source.spk_emb, f0_voiced_a=clip.f0_voiced,
                                              f0_voiced_b=source.f0_voiced)
            speakers = result["spk_seq"]
            extra = {
                "applied_curves": {group: result["applied_curves"][group].tolist() for group in curves},
                "f0_shift_st": result["auto_f0_shift_semitones"],
                "out_dur_sec": result.get("out_dur_sec"),
                "align_mode": "textgrid" if anchors else "dtw",
                "align_info": result.get("align_info"),
            }

        gain = data.get("audio_gain", "peak")
        t_synth = time.perf_counter()
        dip = result.get("diplophonia")
        dip_active = dip is not None and float(np.max(dip["mix_curve_50hz"])) > 1e-4
        audio_post = result.get("audio_post") or {}
        has_post = bool(audio_post) and float(np.max(result["w_eff"])) > 1e-4

        def _apply_post_fx(wav_arr: np.ndarray, sample_rate: int, synth_mode: str) -> np.ndarray:
            out_w = wav_arr
            if "soft_falsetto" in audio_post:
                out_w = apply_voiced_falsetto_softening(out_w, result["w_eff"], sample_rate, **audio_post["soft_falsetto"])
            if "subharmonic_creak" in audio_post:
                out_w = apply_subharmonic_creaky_falsetto(
                    out_w, result["f0_after_hz"], result["w_eff"], sample_rate, **audio_post["subharmonic_creak"]
                )
            air_spec = audio_post.get("whisper_air")
            if air_spec is not None and float(np.max(air_spec["mix_curve_50hz"])) > 1e-4:
                if synth_mode == "neural":
                    wav_air, _ = self._synthesize_neural_onnx(air_spec["m27_whisper_norm"], speakers, device)
                else:
                    air_bytes = self.native_engine._synthesize_vtl_from_m27(air_spec["m27_whisper_phys"], audio_gain="original")
                    wav_air, _ = sf.read(BytesIO(air_bytes), dtype="float32")
                out_w = mix_diplophonia_audio(
                    out_w,
                    wav_air,
                    air_spec["mix_curve_50hz"],
                    result["f0_after_hz"],
                    sample_rate,
                    ratio_b_max=air_spec["ratio_b_max"],
                    am_depth_max=0.0,
                )
            return out_w

        if synth == "neural":
            if error := self.native_engine._validate_requested_device(device):
                raise AnnotationControlError(error)
            wav, rate = self._synthesize_neural_onnx(result["m27_norm"], speakers, device)
            if dip_active:
                wav_b, _ = self._synthesize_neural_onnx(dip["m27_secondary_norm"], speakers, device)
                wav = mix_diplophonia_audio(
                    wav,
                    wav_b,
                    dip["mix_curve_50hz"],
                    dip["f_b_50hz"],
                    rate,
                    ratio_b_max=dip["ratio_b_max"],
                    am_depth_max=dip["am_depth_max"],
                )
            if has_post:
                wav = _apply_post_fx(wav, rate, "neural")
            wav_bytes = pcm_float_to_wav_bytes(self._prepare_neural_gain(wav, gain), rate)
            eff_device = device
        else:
            if dip_active or has_post:
                bytes_a = self.native_engine._synthesize_vtl_from_m27(result["m27_phys"], audio_gain="original")
                wav_a, rate_a = sf.read(BytesIO(bytes_a), dtype="float32")
                out_p = wav_a
                if dip_active:
                    bytes_b = self.native_engine._synthesize_vtl_from_m27(dip["m27_secondary_phys"], audio_gain="original")
                    wav_b, _ = sf.read(BytesIO(bytes_b), dtype="float32")
                    out_p = mix_diplophonia_audio(
                        out_p,
                        wav_b,
                        dip["mix_curve_50hz"],
                        dip["f_b_50hz"],
                        int(rate_a),
                        ratio_b_max=dip["ratio_b_max"],
                        am_depth_max=dip["am_depth_max"],
                    )
                if has_post:
                    out_p = _apply_post_fx(out_p, int(rate_a), "physical")
                wav_bytes = pcm_float_to_wav_bytes(apply_synthesis_gain(out_p, gain), int(rate_a))
                rate = int(rate_a)
            else:
                wav_bytes = self.native_engine._synthesize_vtl_from_m27(result["m27_phys"], audio_gain=gain)
                rate = 48_000
            eff_device = "cpu"
        if bool(data.get("include_baseline")):
            base_bytes, base_rate = self._synthesize_baseline_cached(clip, synth, device, gain)
            extra["baseline_audio_base64"] = b64encode(base_bytes).decode("ascii")
            extra["baseline_rate_hz"] = base_rate
        synth_ms = round((time.perf_counter() - t_synth) * 1000.0, 1)
        return {
            "ok": True, "audio_base64": b64encode(wav_bytes).decode("ascii"),
            "rate_hz": rate, "label": SYNTHESIZERS[synth], "device_effective": eff_device, "synth_ms": synth_ms, **extra,
        }

    @staticmethod
    def _mixer_anchors(anchors, duration_a, duration_b):
        if not isinstance(anchors, list) or len(anchors) > 300:
            raise ValueError("TextGrid 对齐锚点格式无效或超过 300 个")
        previous = {"t_a": 0, "t_b": 0}
        for anchor in anchors:
            if not isinstance(anchor, dict) or not all(
                is_finite_number(anchor.get(key)) and previous[key] < anchor[key] < duration - 0.02
                for key, duration in (("t_a", duration_a), ("t_b", duration_b))
            ):
                raise ValueError("TextGrid 对齐锚点须在两段录音内分别严格递增")
            previous = anchor
        return anchors

    @staticmethod
    def _controls(value):
        if value is None:
            return None
        controls, err = validate_m27_pa(value, field="rows_pa", min_frames=2, max_frames=MAX_FRAMES)
        if err:
            raise AnnotationControlError(err)
        assert controls is not None
        return controls.astype(np.float32)

    def _operand(self, payload, name):
        ensure_pure_numpy_imports()
        from m27_voice_morph.morpher import normalize_m27_phys

        if not isinstance(payload, dict):
            raise ValueError(f"缺少{name}片段")
        controls = self._controls(payload.get("rows_pa"))
        serialized = payload.get("wav_base64")
        clip = None
        if serialized:
            clip = self._analyze(serialized, name)
        if controls is not None:
            physical = controls.copy()
            physical[:, 18] *= 10
            track = normalize_m27_phys(physical)
            voiced = None
        elif clip is not None:
            track, voiced = clip.m27_norm, clip.f0_voiced
        else:
            raise ValueError(f"{name}片段缺少音频或声道轨迹")
        return track, clip.spk_emb if clip else None, voiced, clip

    def _voqs_source(self, take_id, target):
        ensure_pure_numpy_imports()
        from m27_voice_morph.morpher import denormalize_m27_norm, normalize_m27_phys

        with self._preset_lock:
            if self.voqs_profiles is None:
                manifest = Path(__file__).resolve().parents[1] / "src" / "data" / "voqs-recordings.json"
                self.voqs_profiles = json.loads(manifest.read_text(encoding="utf-8"))
            profiles = self.voqs_profiles
        for profile in profiles:
            for take in profile["takes"]:
                if take["id"] != take_id:
                    continue
                if profile["group"] == "height":
                    raise ValueError("喉位参照需要独立的喉位控制，当前 M27 迁移不支持这两项")
                glottis = take["glottis"]
                controls = denormalize_m27_norm(target)
                controls[:, 17] = glottis["f0_hz"]
                controls[:, 18] = glottis["pr_pa"] * 10
                controls[:, 19:] = [glottis[key] for key in ("xb_cm", "xt_cm", "ca_cm2", "lag_rad", "ra", "ps", "fl", "shim")]
                return normalize_m27_phys(controls)
        raise ValueError("请选择已有的 VoQS 参考实录")

    def render(self, data):
        ensure_pure_numpy_imports()
        from m27_voice_morph.alignment import align_m27_anchors, align_m27_dtw
        from m27_voice_morph.morpher import DualMorphConfig, apply_dual_speaker_morph

        if not isinstance(data, dict):
            raise ValueError("请求须为 JSON 对象")
        device = data.get("device", "cpu")
        if device not in ("cpu", "cuda"):
            raise AnnotationControlError(validation_error("device", "请选择本地 CPU 或 CUDA GPU"))

        curves = data.get("curves", {})
        if not isinstance(curves, dict) or set(curves) - GROUPS:
            raise ValueError("存在不支持的声音属性")
        for group, knots in curves.items():
            if not isinstance(knots, list) or len(knots) > 50 or any(
                not isinstance(k, dict) or not all(type(k.get(key)) in (float, int) and 0 <= k[key] <= 1 for key in ("t", "v"))
                for k in knots
            ):
                raise ValueError(f"{group} 曲线的时间和权重须在 0–100%")
        rhythm = bool(data.get("rhythm"))
        if not rhythm and not any(k["v"] > 0 for knots in curves.values() for k in knots):
            raise ValueError("请至少启用一项迁移")
        target_payload = data.get("target")
        source_payload = data.get("source")
        a, emb_a, voiced_a, clip_a = self._operand(target_payload, "目标")
        voqs = data.get("voqs_source_id")
        clip_b = None
        if voqs:
            if rhythm or set(curves) - {"glottis", "f0_pr"}:
                raise ValueError("VoQS 来源支持声门和基频气压两项属性")
            b, emb_b, voiced_b = self._voqs_source(voqs, a), emb_a, voiced_a
        else:
            b, emb_b, voiced_b, clip_b = self._operand(source_payload, "来源")
        if any(k["v"] > 0 for k in curves.get("speaker", [])) and (emb_a is None or emb_b is None):
            raise ValueError("音色过渡需要来源和目标的参考音频。轨迹可迁移节奏、声道和声门。")
        anchors = [{"t_a": 0, "t_b": 0}] if voqs else data.get("anchors") or []
        if not isinstance(anchors, list) or len(anchors) > 300:
            raise ValueError("对齐锚点过多或格式不正确")
        if any(not isinstance(k, dict) or not all(type(k.get(key)) in (float, int) and np.isfinite(k[key]) and k[key] >= 0 for key in ("t_a", "t_b")) for k in anchors):
            raise ValueError("对齐锚点时间无效")
        if any(right["t_a"] <= left["t_a"] or right["t_b"] <= left["t_b"] for left, right in zip(anchors, anchors[1:])):
            raise ValueError("对齐锚点须分别在两条轨迹上递增")

        has_explicit_rows = (
            (isinstance(target_payload, dict) and target_payload.get("rows_pa") is not None)
            or (isinstance(source_payload, dict) and source_payload.get("rows_pa") is not None)
        )

        # Native 33D M33 24 kHz path when target (and non-VoQS source) carry native M33 inversions without manual rows_pa overrides
        can_use_m33_transfer = (
            not has_explicit_rows
            and self._use_m33()
            and clip_a is not None
            and clip_a.m33_norm is not None
            and clip_a.m33_phys is not None
            and clip_a.f0_hz_m33 is not None
            and clip_a.voiced_m33 is not None
            and clip_a.spk_emb_v3 is not None
            and (
                bool(voqs)
                or (
                    clip_b is not None
                    and clip_b.m33_norm is not None
                    and clip_b.f0_hz_m33 is not None
                    and clip_b.voiced_m33 is not None
                    and clip_b.spk_emb_v3 is not None
                )
            )
        )
        if can_use_m33_transfer:
            from m33_onnx_runtime import m27_dpa_to_m33_phys, normalize_m33
            from m33_voice_morph import _interp_trajectory_by_map

            if error := self.native_engine._validate_requested_device(device):
                raise AnnotationControlError(error)

            assert clip_a is not None and clip_a.m33_norm is not None and clip_a.m33_phys is not None
            assert clip_a.f0_hz_m33 is not None and clip_a.voiced_m33 is not None and clip_a.spk_emb_v3 is not None
            a_m33_norm = clip_a.m33_norm
            f0_a_m33 = clip_a.f0_hz_m33
            v_a_m33 = clip_a.voiced_m33
            if voqs:
                from m27_voice_morph.morpher import denormalize_m27_norm

                b_m27_dpa = denormalize_m27_norm(b)
                voqs_m33_phys, voqs_f0, voqs_v = m27_dpa_to_m33_phys(b_m27_dpa)
                b_m33_phys = clip_a.m33_phys.copy()
                b_m33_phys[:, 20:33] = voqs_m33_phys[: len(b_m33_phys), 20:33]
                b_m33_norm = normalize_m33(b_m33_phys)
                f0_b_m33 = voqs_f0[: len(b_m33_phys)]
                v_b_m33 = voqs_v[: len(b_m33_phys)]
                spk_b_v3 = clip_a.spk_emb_v3
            else:
                assert clip_b is not None and clip_b.m33_norm is not None and clip_b.f0_hz_m33 is not None
                assert clip_b.voiced_m33 is not None and clip_b.spk_emb_v3 is not None
                b_m33_norm = clip_b.m33_norm
                f0_b_m33 = clip_b.f0_hz_m33
                v_b_m33 = clip_b.voiced_m33
                spk_b_v3 = clip_b.spk_emb_v3

            target_map_m33 = np.arange(len(a_m33_norm), dtype=np.float64)
            if rhythm:
                swapped = [{"t_a": k["t_b"], "t_b": k["t_a"]} for k in anchors]
                if swapped:
                    _, target_map_m33, _ = align_m27_anchors(b_m33_norm[:, :17], a_m33_norm[:, :17], swapped)
                else:
                    _, target_map_m33, _ = align_m27_dtw(b_m33_norm[:, :17], a_m33_norm[:, :17])
                orig_len = len(a_m33_norm)
                a_m33_norm = _interp_trajectory_by_map(a_m33_norm, target_map_m33)
                f0_a_m33 = np.interp(target_map_m33, np.arange(orig_len, dtype=np.float64), f0_a_m33.astype(np.float64)).astype(np.float32)
                v_a_m33 = np.interp(target_map_m33, np.arange(orig_len, dtype=np.float64), v_a_m33.astype(np.float64)).astype(np.float32)

            m33_out = apply_m33_dual_speaker_morph(
                a_m33_norm,
                f0_a_m33,
                v_a_m33,
                b_m33_norm,
                f0_b_m33,
                v_b_m33,
                spk_emb_a=clip_a.spk_emb_v3,
                spk_emb_b=spk_b_v3,
                group_curves=curves,
                delta_groups=[],
                anchors_sec=[{"t_a": 0, "t_b": 0}] if rhythm else anchors,
                enable_voicing_gate=bool(data.get("voicing_gate", True)),
            )
            spk_w = m33_out["applied_curves"].get("speaker")
            transfer_gain = data.get("audio_gain", "peak")
            wav, rate = self._synthesize_m33_neural_onnx(
                m33_out["m33_norm"],
                m33_out["f0_hz"],
                m33_out["voiced"],
                clip_a.spk_emb_v3,
                device,
                spk_emb_b=spk_b_v3 if spk_w is not None else None,
                spk_mix_curve_50hz=spk_w,
            )
            wav_bytes = pcm_float_to_wav_bytes(self._prepare_neural_gain(wav, transfer_gain), rate)
            m27_phys_out = self._m33_phys_to_legacy_m27_phys(m33_out["m33_phys"], m33_out["f0_hz"])
            m27_phys_out[:, 18] /= 10.0
            return {
                "ok": True,
                "audio_base64": b64encode(wav_bytes).decode("ascii"),
                "rate_hz": rate,
                "label": SYNTHESIZERS_M33["neural"],
                "rows_pa": m27_phys_out.round(4).tolist(),
                "m33_50hz_phys": m33_out["m33_phys"].round(4).tolist(),
                "m33_f0_hz": m33_out["f0_hz"].round(3).tolist(),
                "m33_voiced": m33_out["voiced"].round(4).tolist(),
                "target_frame_map": target_map_m33.round(4).tolist(),
                "align_mode": "voqs" if voqs else "textgrid" if anchors else "dtw",
                "applied_curves": {group: samples.tolist() for group, samples in m33_out["applied_curves"].items()},
            }

        mode = "anchors" if anchors else "dtw"
        target_map = np.arange(len(a))
        if rhythm:
            swapped = [{"t_a": k["t_b"], "t_b": k["t_a"]} for k in anchors]
            if swapped:
                a, target_map, _ = align_m27_anchors(b, a, swapped)
            else:
                a, target_map, _ = align_m27_dtw(b, a)
            if voiced_a is not None:
                voiced_a = np.interp(target_map, np.arange(len(voiced_a)), voiced_a)
        config = DualMorphConfig(
            align_mode="anchors" if rhythm else mode,
            anchors_sec=[{"t_a": 0, "t_b": 0}] if rhythm else anchors,
            group_curves=curves, delta_groups=[],
            enable_voicing_gate=bool(data.get("voicing_gate", True)),
        )
        output = apply_dual_speaker_morph(
            a, b, config, spk_emb_a=emb_a, spk_emb_b=emb_b, f0_voiced_a=voiced_a, f0_voiced_b=voiced_b,
        )
        physical = output["m27_phys"].copy()
        if emb_a is not None:
            if error := self.native_engine._validate_requested_device(device):
                raise AnnotationControlError(error)
            transfer_gain = data.get("audio_gain", "peak")
            wav, rate = self._synthesize_neural_onnx(output["m27_norm"], output["spk_seq"], device)
            label = "Tract2Vox-Lite ONNX"
            wav_bytes = pcm_float_to_wav_bytes(self._prepare_neural_gain(wav, transfer_gain), rate)
        else:
            wav_bytes = self.native_engine._synthesize_vtl_from_m27(physical, audio_gain=data.get("audio_gain", "peak"))
            rate, label = 48_000, "VTL 2.4 物理声道 (48 kHz)"
        physical[:, 18] /= 10
        return {
            "ok": True,
            "audio_base64": b64encode(wav_bytes).decode("ascii"),
            "rate_hz": rate, "label": label,
            "rows_pa": physical.round(4).tolist(),
            "target_frame_map": target_map.round(4).tolist(),
            "align_mode": "voqs" if voqs else "textgrid" if anchors else "dtw",
            "applied_curves": {group: samples.tolist() for group, samples in output["applied_curves"].items()},
        }
