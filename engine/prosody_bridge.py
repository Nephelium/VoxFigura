"""Zero-PyTorch ONNX Runtime bridge for Mandarin/English Text2Prosody-Lite."""
from __future__ import annotations

import math
from threading import Lock
from typing import Any, Dict

from onnx_inference import ensure_pure_numpy_imports, predict_prosody_timeline_onnx


class _OnnxProsodyPredictor:
    def predict_timeline(self, text: str, **kwargs: Any) -> Dict[str, Any]:
        return predict_prosody_timeline_onnx(text, **kwargs)


class ProsodyBridge:
    def __init__(self) -> None:
        self._lock = Lock()
        self._predictor = _OnnxProsodyPredictor()

    def _get_predictor(self) -> Any:
        return self._predictor

    def predict(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        raw_ja_moras = payload.get("ja_moras")
        ja_moras = None
        if raw_ja_moras is not None:
            if not isinstance(raw_ja_moras, list) or not raw_ja_moras or len(raw_ja_moras) > 400:
                raise ValueError("ja_moras 须为 1–400 拍的非空列表")
            ja_moras = []
            for idx, item in enumerate(raw_ja_moras):
                if not isinstance(item, dict):
                    raise ValueError(f"ja_moras[{idx}] 须为对象")
                ipa_val = str(item.get("ipa") or "").strip()
                if not ipa_val:
                    raise ValueError(f"ja_moras[{idx}].ipa 不能为空")
                raw_pause = item.get("pause_ms", 0.0)
                if isinstance(raw_pause, bool) or not isinstance(raw_pause, (int, float)) or not math.isfinite(float(raw_pause)) or float(raw_pause) < 0.0:
                    raise ValueError(f"ja_moras[{idx}].pause_ms 须为非负有限数值")
                ja_moras.append({
                    "text": str(item.get("text") or ""),
                    "ipa": ipa_val,
                    "tone": str(item.get("tone") or "L"),
                    "pause_ms": float(raw_pause),
                    "phrase_end": bool(item.get("phrase_end", False)),
                    "accent_phrase_end": bool(item.get("accent_phrase_end", False)),
                    "is_question": bool(item.get("is_question", False)),
                })

        raw_ipa_syllables = payload.get("ipa_syllables")
        ipa_syllables = None
        if raw_ipa_syllables is not None:
            if not isinstance(raw_ipa_syllables, list) or not raw_ipa_syllables or len(raw_ipa_syllables) > 400:
                raise ValueError("ipa_syllables 须为 1–400 音节的非空列表")
            ipa_syllables = []
            for idx, item in enumerate(raw_ipa_syllables):
                if not isinstance(item, dict):
                    raise ValueError(f"ipa_syllables[{idx}] 须为对象")
                raw_phones = item.get("phones")
                if not isinstance(raw_phones, list) or not raw_phones:
                    raise ValueError(f"ipa_syllables[{idx}].phones 须为非空音素列表")
                phones = [str(p or "").strip() for p in raw_phones if str(p or "").strip()]
                if not phones:
                    raise ValueError(f"ipa_syllables[{idx}].phones 不能为空")
                raw_pause = item.get("pause_ms", 0.0)
                if isinstance(raw_pause, bool) or not isinstance(raw_pause, (int, float)) or not math.isfinite(float(raw_pause)) or float(raw_pause) < 0.0:
                    raise ValueError(f"ipa_syllables[{idx}].pause_ms 须为非负有限数值")
                ipa_syllables.append({
                    "text": str(item.get("text") or "".join(phones)),
                    "phones": phones,
                    "tone": str(item.get("tone") or ""),
                    "lang_hint": str(item.get("lang_hint") or "ipa").strip().lower() or "ipa",
                    "pause_ms": float(raw_pause),
                    "phrase_end": bool(item.get("phrase_end", False)),
                    "accent_phrase_end": bool(item.get("accent_phrase_end", False)),
                    "is_question": bool(item.get("is_question", False)),
                    "explicit_tone": bool(item.get("explicit_tone", False)),
                })

        text = payload.get("text")
        if (not isinstance(text, str) or not text.strip()) and ja_moras:
            text = "".join(m["text"] for m in ja_moras).strip() or "ja"
        if (not isinstance(text, str) or not text.strip()) and ipa_syllables:
            text = " ".join(s["text"] for s in ipa_syllables).strip() or "ipa"
        if not isinstance(text, str) or not text.strip() or len(text) > 1200:
            raise ValueError("韵律预测支持 1–1200 字符的文本")

        lang = str(payload.get("lang") or ("ja" if ja_moras else ("ipa" if ipa_syllables else "auto")))
        if lang not in ("auto", "zh", "en", "ja", "ko", "ar", "fa", "ipa"):
            raise ValueError("Text2Prosody-Lite 语言支持 auto / zh / en / ja / ko / ar / fa / ipa")

        def _num_opt(name: str, default: float, lo: float, hi: float) -> float:
            raw = payload.get(name, default)
            if isinstance(raw, bool) or not isinstance(raw, (int, float)):
                raise ValueError(f"{name} 须为有限数值")
            try:
                val = float(raw)
            except OverflowError as exc:
                raise ValueError(f"{name} 数值溢出，超出允许范围 [{lo}, {hi}]") from exc
            if not math.isfinite(val):
                raise ValueError(f"{name} 须为有限数值")
            if val < lo or val > hi:
                raise ValueError(f"{name} ({val}) 超出允许范围 [{lo}, {hi}]")
            return val

        def _pos_opt(name: str, default: float) -> float:
            raw = payload.get(name, default)
            if isinstance(raw, bool) or not isinstance(raw, (int, float)):
                raise ValueError(f"{name} 须为有限正数")
            try:
                val = float(raw)
            except OverflowError as exc:
                raise ValueError(f"{name} 数值溢出，须为有限正数 (> 0)") from exc
            if not math.isfinite(val) or val <= 0.0:
                raise ValueError(f"{name} ({val}) 须为有限正数 (> 0)")
            return val

        base_f0 = _pos_opt("base_f0", 165.0)
        speed_scale = _num_opt("speed_scale", 1.0, 0.5, 2.0)
        pitch_scale = _num_opt("pitch_scale", 1.35, 0.5, 2.5)
        raw_floor = payload.get("f0_min_hz")
        f0_min_hz = _pos_opt("f0_min_hz", 0.0) if raw_floor is not None else None
        tone_sandhi = payload.get("tone_sandhi", True)
        if type(tone_sandhi) is not bool:
            raise ValueError("tone_sandhi 须为布尔值")

        with self._lock:
            result = self._get_predictor().predict_timeline(
                text,
                lang=lang,
                base_f0=base_f0,
                speed_scale=speed_scale,
                pitch_scale=pitch_scale,
                tone_sandhi=tone_sandhi,
                ja_moras=ja_moras,
                ipa_syllables=ipa_syllables,
            )
            if not result.get("ok") or not result.get("keyframes_neural"):
                raise ValueError("韵律模型没有返回可用的音段")

            syllables = result.get("syllables")
            if syllables is None:
                ensure_pure_numpy_imports()
                from kf_ipa_synth.text2ipa import convert_text_to_timeline
                syllables = convert_text_to_timeline(
                    text, lang=lang, bpm=108.0, base_f0=base_f0, tone_sandhi=tone_sandhi,
                )["syllables"]

        adjusted_count = 0
        knots = []
        for pt in result["f0_knots_neural"]:
            hz = float(pt["hz"])
            if f0_min_hz is not None and hz < f0_min_hz:
                hz = round(f0_min_hz, 1)
                adjusted_count += 1
            knots.append({"t": pt["t"], "hz": hz})

        keyframes = []
        for kf in result["keyframes_neural"]:
            item = dict(kf)
            if f0_min_hz is not None and isinstance(item.get("f0_hz"), (int, float)) and float(item["f0_hz"]) < f0_min_hz:
                item["f0_hz"] = round(f0_min_hz, 1)
            keyframes.append(item)

        return {
            "ok": True,
            "model": result["model_meta"]["file"],
            "ja_accent_native": bool(result.get("ja_accent_native", False)),
            "f0_floor_hz": f0_min_hz,
            "f0_adjusted_count": adjusted_count,
            "syllables": [
                {
                    "id": syl["id"],
                    "text": syl["text"],
                    **({"lang": syl["lang"]} if syl.get("lang") else {}),
                    "tone": syl["tone"],
                    "candidates": syl["candidates"],
                }
                for syl in syllables
            ],
            "keyframes": keyframes,
            "f0_knots": knots,
        }
