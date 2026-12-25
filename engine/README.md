# VoxFigura Local Engine (`engine/`)

> Part of **VoxFigura v1.2.1 (Core 2.3 M33)** · Root README: [English](../README.md) | [简体中文](../README.zh-CN.md) | [日本語](../README.ja.md)

Python 3.11+ local acoustic physics & neural speech inference server powering **VoxFigura Core 2.3 (M33)** and **VocalTractLab 2.4**. Runs in pure **ONNX Runtime** on CPU or CUDA with zero runtime PyTorch dependency.

---

## Key Capabilities & Module Architecture

| Module | Responsibility |
| --- | --- |
| `server.py` | HTTP/1.1 inference daemon (`127.0.0.1:8765`, `ENGINE_PORT=0` dynamic port in portable builds); enforces loopback `Host` checks, `X-VoxFigura-Engine-Token` auth, CSRF header checks, and `200 s` socket timeouts |
| `validation.py` | Centralized boundary validator rejecting booleans, `NaN`/`Inf`, oversized ints, and out-of-range tract/glottis/pressure (`dPa = Pa * 10`) values with structured HTTP `400 out_of_range` responses |
| `dense_channel.py` | Thread-safe **VocalTractLab 2.4** native lease manager (`DENSE_MANAGER.lease`), 200 Hz physical synthesis, live pull streams, batch sagittal contours, and per-speaker area/resonance caches |
| `m33_onnx_runtime.py` | M33 33D + `WideF0` ONNX runtime implementing `Tract2Vox-Lite` (**V5.1-Hybrid-TD-FIR 24 kHz**: `GlottisNSF24kV5` + Route A+ decoupled Conformer-320 + 100 Hz complex harmonic Vocos + causal time-domain minimum-phase FIR noise filter), `IPA2Tract-Lite v4.2`, and `Vox2Tract-Lite v23` M33 Student XL with symmetric chunk crossfade |
| `m27_bridge.py` | Unified reconstruction (`/m27/reconstruct`), resynthesis (`/m27/resynthesize`), animation extraction (`/m27/extract-anim`), held-vowel preview, and dense neural streaming with backward-compatible 27D visualization projection |
| `keyframe_lite.py` | Articulatory trajectory planner (`PoseBank`), Xu Yi **3rd-order critically damped qTA** baseline (`m33_qta_baseline.py`), 32D narrow-IPA feature resolver, and `Tract2Area-Proxy` constriction guard |
| `onnx_inference.py`, `onnx_frontends.py` | Pure NumPy/SciPy acoustic frontends (50 Hz log-Mel + `SwiftF0` + silence chunker) and ONNX session inference |
| `onnx_guided_alignment.py` | 252-vocabulary narrow-IPA speech & singing forced alignment, text-free blind phonetic labeling, and room-noise silence gating (`Vox2Align-Lite v2` `v2.3`) |
| `voice_morph_bridge.py`, `m33_voice_morph.py` | Time-varying phonation regime morphing (calibrated `m33_voqs_presets.json`), DTW/TextGrid alignment, and multi-organ dual-speaker transfer |
| `model_registry_runtime.py` | `LocalModelManager`: lazy session creation, hot load/unload (`503 model_unloaded` when disabled), external `.onnx` file/folder/binary mounting (up to `256 MiB`) with strict IO tensor contract verification |
| `prosody_bridge.py`, `prosody_timeline.py` | Multilingual & un-toned `[IPA]` duration, unpunctuated pause, and relative-semitone F0 predictor (`Text2Prosody-Lite v3.1`) |
| `realtime_m27.py` | Low-latency sliding-window microphone inversion, speaker median-F0 estimation, and 24 kHz / 16 kHz cross-faded monitor streaming |
| `speech_to_text.py`, `asr_install.py`, `asr_models.py` | On-demand **SenseVoice-Small (int8 ONNX)** downloader (HF-Mirror / ModelScope / Hugging Face auto-selection) and offline transcription |
| `dpdf_audio.py`, `swift_pitch.py` | 48 kHz channel-wise wideband speech enhancement (`DPDFNet2`) and 50 Hz pitch extraction (`SwiftF0`) |
| `ipa_reference_library.py`, `ipa_materials.py`, `ipa_glottis_movie.py` | Curated IPA / extIPA / VoQS reference audio/TextGrid index, stroboscopic glottis video renderer, and ZIP bundle streaming |

---

## VoxFigura Core 2.3 (M33) — 9 Runtime ONNX Slots

Self-trained M33 weights (`78.85 M` params / `151.44 MiB` FP16s) plus 2 open-source frontends (`81.46 M` / `161.58 MiB` total), anchored in `engine/model_bundle/models/manifest.json`:

| Slot | Role | Format / Rate | Weight Path (under `engine/model_bundle/`) |
| --- | --- | --- | --- |
| `Vox2Tract-Lite` | `v23` M33 Student XL 33D inversion + 65-tube area function (`12.04 M / 23.17 MiB`) | ONNX · 16 kHz → 50 Hz | `models/Vox2Tract-Lite/vox2tract_lite.onnx` |
| `Vox2Align-Lite v2` | `v2.3` 252 narrow-IPA speech & singing alignment + noise gate (`19.29 M / 37.07 MiB`) | ONNX · 16 kHz → 50 Hz | `models/Vox2Align-Lite/vox2align_lite_v2.onnx` |
| `Tract2Vox-Lite` | **V5.1-Hybrid-TD-FIR** Route A+ decoupled neural vocoder + `tract2vox_m33_24k_nsf_params.json` (`23.93 M / 45.84 MiB`; preserves `600–3200 Hz` wideband high-F0 & `< 80 Hz` creak speaker preservation) | ONNX · 50 Hz → 24 kHz | `models/Tract2Vox-Lite/tract2vox_lite.onnx` |
| `Vox2Spk-Lite` | `Vox2Spk-v3.4` phonation- & channel-invariant 512-D speaker encoder (`4.60 M / 8.79 MiB`) | ONNX · 16 kHz → 512-D | `models/Vox2Spk-Lite/vox2spk_lite.onnx` |
| `IPA2Tract-Lite` | M33 `v4.2` 32D narrow-IPA 3-phase coarticulation + `canonical_m33_poses_narrow.json` + `ref_dynamic_m33_bank.json` (`11.11 M / 21.35 MiB`) | ONNX · 50 Hz | `models/IPA2Tract-Lite/ipa2tract_lite.onnx` |
| `Tract2Area-Proxy` | Differentiable 20D tract → 6-constriction & 50-tube area guard (`1.51 M / 2.91 MiB`) | ONNX · 50 Hz | `models/IPA2Tract-Lite/tract2area_proxy.onnx` |
| `Text2Prosody-Lite` | M33 `v3.1` 8-language (incl. `LANG_IPA`, unpunctuated pauses & length contrast) prosody (`6.37 M / 12.31 MiB`) | ONNX · Phoneme tokens | `models/Text2Prosody-Lite/text2prosody_lite.onnx` |
| `DPDFNet` | 48 kHz real-time wideband denoiser (`2.58 M / 10.01 MiB`) | ONNX · 48 kHz | `ptb/resources/neural/dpdfnet2_48khz_hr.onnx` |
| `SwiftF0` | Ultra-lightweight 50 Hz F0 extractor (`0.03 M / 0.13 MiB`) | ONNX · 16 kHz → 50 Hz | `ptb/resources/neural/swift-f0-0.3.0.onnx` |

*(V6 HiFiGAN paths have been completely removed from the codebase; `Tract2Vox-Lite` strictly executes V5.1-Hybrid-TD-FIR / Conformer-Vocos paths.)*

---

## Running & Testing

### Start the Local Engine
```bash
npm run engine
```
`scripts/start-engine.mjs` automatically discovers `VOCALCUT_PYTHON`, `.venv`, or system Python 3.11+, launches `python -B engine/server.py`, and generates `.cache/local-engine.token` (`0o600`).

### Run Unit Tests
```bash
python -B -m unittest discover -s engine/tests
```

### Selected HTTP Endpoints
- `GET /health` · `GET /models/local` · `POST /models/local/{load,unload,mount,mount-binary,reset}`
- `GET /vtl/meta` · `POST /vtl/{pose,batch-contours,synthesize,synthesize-stream,live-pull}`
- `POST /m27/{reconstruct,resynthesize,align,extract-anim,hold-preview,realtime-speaker,realtime-step,transcribe}`
- `GET|POST /m27/asr-install` · `POST /models/{text-prosody,dpdfnet,swift-f0,voice-morph,voice-transfer}`

See [docs/MODEL_INTERFACE_SPEC.md](../docs/MODEL_INTERFACE_SPEC.md) for exact request/response schemas and range contracts.
