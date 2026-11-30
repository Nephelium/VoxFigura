"""Thin adapter around the shared generator. JS executes the yielded ONNX request."""
import json
import numpy as np
from prosody_timeline import prosody_inference_steps


def prepare(request):
    data = json.loads(request)
    text = data["text"]
    if not text.strip() or len(text) > 600:
        raise ValueError("韵律预测支持 1–600 字符")
    steps = prosody_inference_steps(text, lang=data["lang"], base_f0=data["baseF0"],
                                    phon_feat_dim=32, model_file="Text2Prosody-Lite", tone_sandhi=False)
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
        return json.dumps(dict(ok=True, syllables=result["syllables"], keyframes=result["keyframes_neural"],
                               f0_knots=result["f0_knots_neural"]), ensure_ascii=False)
    raise RuntimeError("韵律模型返回了额外的推理步骤")
