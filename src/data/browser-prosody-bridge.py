"""Thin adapter around the shared generator. JS executes the yielded ONNX request."""
import json
import numpy as np
from prosody_timeline import prosody_inference_steps


def prepare(request):
    data = json.loads(request)
    text = data.get("text") or ""
    ja_moras = data.get("jaMoras")
    ipa_syllables = data.get("ipaSyllables")
    if (not text.strip() and not ja_moras and not ipa_syllables) or len(text) > 1200:
        raise ValueError("韵律预测支持 1–1200 字符")
    steps = prosody_inference_steps(
        text,
        lang=data["lang"],
        base_f0=data["baseF0"],
        speed_scale=float(data.get("speedScale", 1.0)),
        phon_feat_dim=32,
        model_file="Text2Prosody-Lite",
        tone_sandhi=bool(data.get("toneSandhi", True)),
        ja_moras=ja_moras,
        ipa_syllables=ipa_syllables,
        max_lang_id=int(data.get("maxLangId", 3)),
        max_tone_id=int(data.get("maxToneId", 9)),
    )
    try:
        names, feeds = next(steps)
    except StopIteration as result:
        raise ValueError(result.value.get("error", "没有可用音段")) from None
    tensors = {k: dict(shape=v.shape, kind=str(v.dtype), values=v.ravel().tolist()) for k, v in feeds.items()}
    return steps, json.dumps(dict(names=names, tensors=tensors))


def decode(steps, outputs):
    values = [np.array(item["values"], dtype=np.float32).reshape(item["shape"])
              for item in json.loads(outputs)]
    try:
        steps.send(values)
    except StopIteration as done:
        result = done.value
        return json.dumps(dict(
            ok=True,
            ja_accent_native=bool(result.get("ja_accent_native", False)),
            syllables=result["syllables"],
            keyframes=result["keyframes_neural"],
            f0_knots=result["f0_knots_neural"],
        ), ensure_ascii=False)
    raise RuntimeError("韵律模型返回了额外的推理步骤")
