# VoxFigura 模型接入与接口规范（MODEL_INTERFACE_SPEC）

> 版本 2.3 · 更新于 2026-12-26（v1.2.1 · Core 2.3 M33 · V5.1-Hybrid-TD-FIR 24 kHz）
> 适用范围：`packages/model-adapters/`、`engine/`、公共代理 `server/proxy.mjs`、开源版入口 `server/index.mjs`、便携入口 `server/portable.mjs`、公网托管 AI 入口 `server/hosted-ai.mjs` 与 VoxFigura Core 本地推理

## 0. 全局单位、时间网格、物理边界与安全契约

| 量纲 / 概念 | 前端 & TS Adapter 层 | Python `engine/` & 原生边界 |
| --- | --- | --- |
| 声门下压 `PR` | **`Pa`**（`0.0 .. 1600.0 Pa`，越界拒绝不夹紧） | **`dPa`**（`0.0 .. 16000.0 dPa`，`dPa = Pa * 10`） |
| 基频 `F0` | **`Hz`**（调度/神经合成支持任意正有限值 `> 0 Hz`；VTL 2.4 物理声门保留原生边界 `40.0 .. 600.0 Hz`） | **`Hz`**（分析 `WideF0` 覆盖 `20.0 .. 1200.0 Hz`；v1.0.1 神经声码器合成扩展至 `F0_SYNTH_MAX = 3200.0 Hz`，`80..330 Hz`（`IPA2Tract-Lite`）与 `80..360 Hz`（`Tract2Vox-Lite`）保持原生单程快路径，`330–600 Hz` 启用中高基频防沙哑守卫，`> 600 Hz` 启用宽域带限合成，`< 80 Hz` 启用极低嘎裂共振峰锚定） |
| 音频采样率与时间 | `48000 Hz` 整数采样 `_smp`，半开区间 `[start_smp, end_smp)` | VTL 合成输出 `48000 Hz`；`Vox2Tract-Lite` / `Vox2Align-Lite v2` 输入 `16000 Hz`；`Tract2Vox-Lite`（V5-Hybrid-TD-FIR）直出 **`24000 Hz`**（密轨与重建按需重采样至 `48000 Hz` / `16000 Hz` 兼容字段） |
| 控制帧率 | 自由手绘/调度密数组（不受 201 点限制） | M33 神经模型统一 **`50 Hz`**（hop `320 @ 16k` = `480 @ 24k` = `960 @ 48k` = `20 ms/frame`）；VTL 原生管段步长 `200 Hz` / `5 ms` |
| 控制维度（M33 与 M27 投影） | UI / 适配器同时传递 33 维 M33（`m33_50hz_phys`）与 27 维视觉兼容投影（`m27_50hz_pa`） | M33 原生 33 维 = R21 20 维声道（含 `TRX`/`TRY`/`LH`）+ G2019 13 维声源（另配外置 `F0` + `voiced`）；27 维兼容性顺序：`[0..16]` 17 维声道、`[17]` `F0`、`[18]` `PR (dPa)`；`[19..26]` 8 维声门/微扰 `XB, XT, CA, LAG, RA, PS, FL, SHIM` |

**JD2 19 维与 17 维声道映射**：JD2 原生声道参数共 19 维，其中 `TRX`（下标 14）与 `TRY`（下标 15）在非 `manual_root` 模式下由引擎自动计算；`TRACT_17_TO_19_IDX = [0,1,2,3,4,5,6,7,8,9,10,11,12,13,16,17,18]`。

**声门帧维数与数值溢出校验（`engine/validation.py`）**：
- `glottis_frames` 标准契约为 **8 维** `[xb_cm, xt_cm, ca_cm2, lag_rad, ra, ps, fl, shim]`；为保持向后兼容，校验器与下游桥接层（`dense_channel` / `m27_bridge` / `keyframe_lite`）接受历史 **7 维输入**并统一按缺省 `shim = 0.0` 处理。
- 数值转换会拦截布尔值、`NaN/Inf` 以及超大 JSON 整数引发的 `OverflowError`，一律返回 HTTP `400` 标准 `out_of_range` 契约 JSON，不落入 500。

**音量增益、超时、引擎锁与跨站安全契约**：
- 合成和重合成请求可加 `audio_gain`（`peak` | `original`）。使用 `peak` 时在边界淡入淡出和静音处理完成后将整条波形按同一倍率归一至 `0.8` 绝对峰值（静音保持原电平）；`original` 保留引擎处理后电平；省略时沿用各路由默认值。
- **超时分级**：Node 代理默认转发超时 `120 s`，`/api/m27/reconstruct` 放宽至 `185 s`（匹配前端适配器 `180 s` 超时）；Python 引擎 HTTP socket 超时为 `200 s`。
- **说话人锁超时**：VTL 原生引擎按说话人加锁，默认等待 `VOCALCUT_ENGINE_LOCK_TIMEOUT_S = 30.0 s`；超时抛出 `EngineBusyError` 并返回 HTTP `503` `{ ok: false, error: { code: "engine_busy", field: "speaker", value: speaker, hint }, hint }`。并行分块（`_run_chunk` / `_exec_block`）与 `lease` 均在 `try/finally` 中复位 `section_count`、`perturbation` 与 `flutter`。
- **回环来源防护与引擎令牌**：`server/proxy.mjs` 默认仅绑定 `127.0.0.1`（非回环需显式 `VOCALCUT_ALLOW_NON_LOOPBACK=1`），代理与引擎均强制校验回环 `Host` 白名单、拒绝 `Sec-Fetch-Site: cross-site`、校验白名单 `Origin`（及非 GET 无 Origin 时的 `Referer`），拒绝 `text/plain` / `application/x-www-form-urlencoded` / `multipart/form-data`（HTTP `415`），JSON 写路由强制 `Content-Type: application/json`。开发态 `scripts/start-engine.mjs` 未显式设置 `VOCALCUT_ENGINE_TOKEN` 时自动生成 32 字节随机令牌写入 `.cache/local-engine.token`（权限 `0o600`，退出自动清理），代理按 `VOCALCUT_ENGINE_TOKEN` → `.cache/local-engine.token` 顺序读取并附带 `X-VoxFigura-Engine-Token` 请求头。
- **便携缓存与更新检查接口（代理侧）**：
  - `/api/portable/cache*` 仅在便携运行时（设置 `VOCALCUT_PORTABLE_ROOT`）开放，非便携态统一返回 HTTP `404`；清理严格走白名单（已知版本目录且含 `bundle-manifest.json`、`.u-*`、`*.incomplete-*`、已知版本 `.lock`），其余标为 `foreign` 永不删除，并跳过持锁（`locked: true`）实例；文件夹选择器通过环境变量 `VF_INIT_DIR` 传入 `-LiteralPath`，避免脚本拼接注入。
  - `GET /api/app/update-check` 仅使用 HTTPS 清单地址（默认 `https://www.phonetictoolbox.com/voxfigura/updates/latest.json`，无明文 HTTP 回落），并校验清单内 `download_url` / `page_url` 属于 HTTPS 白名单域名及 `sha256` 为 64 位十六进制。
  - `GET /api/app/announcements` 拉取公开只读公告清单（默认 `https://www.phonetictoolbox.com/voxfigura/updates/announcements.json`，可由 `VOXFIGURA_ANNOUNCEMENTS_URL` 覆盖且须为受信任域名 HTTPS，上限 64 KiB，`schema: "voxfigura-announcements/1"`），零凭据、零设备信息回传，每条未读公告仅首次自动展示并在展示前写入本机已读。

---

## 1. VTL 2.4 物理声道引擎（已就绪）

### 1.1 双传输路由优先级
`VocalEngineTransport` 按以下优先级自动切换（界面与上层业务无感知）：
1. **浏览器本地 Wasm Worker**（静态网页 `__APP_STATIC_WEB__` 主路径）：由 `scripts/browser-vtl-runtime.ts` 与 `BrowserVtlClient` 直接拉起 Pyodide 0.29.3 + Emscripten 编译的 VTL 2.4 Worker 运行，不依赖后端 HTTP 服务，也不再发送无效的 `/vocal-wasm/manifest.json` 探测请求。
2. **本地 Python 原生 DLL 服务**（桌面与本地引擎主通道）：探测 `GET /api/vtl/meta`（由 Node 代理转发至 `http://127.0.0.1:8765/vtl/meta`），基于 `VocalTractLabApi.dll`、`VocalTractLabAnalysis.dll`、`geometry_p2.dll` 与 `JD2/W02/M01.speaker`。
3. **预热缓存兜底**：当上述两者均不可用时，读取 `publicAssetUrl('/prewarm/*')` 中的真实 VTL 预渲染结果，并在状态栏标明当前为预热只读兜底。

### 1.2 HTTP JSON Schema（`engine/server.py`）

- `GET /vtl/meta` -> 返回说话人列表、默认几何版本、65 截面配置与 19/27 维参数范围（`PR` 返回字段以 `pressure_pa` 标明）。
- `POST /vtl/pose`：
  - **请求**：`{ "speaker": "JD2" | "W02" | "JD2-2D" | "W02-2D", "params": number[19], "tongue_shape"?: number[4], "lip_shape"?: number[4], "larynx_height"?: number, "manual_root"?: boolean, "lip_width"?: number, "glottis"?: Record<string, number> }`
  - **响应**：`{ "ok": true, "state": { /* embed.mjs 兼容完整轮廓/网格 state */ }, "area_cm2": number[65], "oral_min_area_cm2": number, "transfer_db": number[], "formants_hz": [number, number, number] }`
- `POST /vtl/synthesize`（绕开 `trajectory.py` 201 点上限的密集控制序列通道，支持 `synth_mode: "physical" | "neural"`）：
  - **请求**：`speaker`、`step_hz`（或 `frame_step_ms`）、`f0_hz`、`pressure_pa`、`tract_frames`、`glottis_frames`、`predict_articulation`、`articulation_spans`、`synth_mode`、`device`。
  - **边界校验**：`f0_hz`、`pressure_pa`、`tract_frames`、`glottis_frames`、`lip_width_frames`、`larynx_height_frames`、`shimmer`、`flutter`、`fps` 任何维度越界、出现 `NaN/Inf`、超大整数溢出或布尔误传，均直接返回 `400` `{ "ok": false, "error": { "code": "out_of_range" | "validation_error", "allowed": ..., "hint": ... } }`，严禁静默夹紧。
  - **响应**：返回 `48000 Hz` `wav_base64`、`duration_s`、`sample_rate_hz: 48000`、`synth_mode`、`source_badge` 及可选 `geometry_frames` / `m27_control_50hz_pa` / `tract_control_50hz`。
- `POST /vtl/synthesize-stream`：低首字延迟流式分段合成通道，接收与 `/vtl/synthesize` 相同的请求体（支持 `synth_mode: "neural" | "physical"` 与 `predict_articulation`），以 `application/x-ndjson` 分块传输（依次推送 `meta` → `chunk 0..K-1` → `done`）；由 `server/proxy.mjs` 透明流式转发（`X-Accel-Buffering: no`）。
- `POST /vtl/live-pull`：在按说话人隔离的实时 VTL 2.4 会话上拉取连续 `1..12` 块（每块 960 采样 @ 48 kHz）实时声道音频。接收 `speaker`、`blocks`（1..12）、`reset`（布尔）、`params`（19 维）与声门控制；当 `rel_amp <= 0`（清音帧、无周期声带振动）时，内部 VTL 声门 `g[0]` 置为 `125.0 Hz` 作为中性占位，不影响清音声学输出。
- `POST /vtl/batch-contours`：批量提取 `1..64` 帧 19 维构型（`speaker`、`poses: number[][19]`）的真实 VTL 2.4 正中矢状面轮廓、`oral_min_area_cm2` 与 `F1/F2/F3`（用于连续统矩阵等批量视图）。
- `POST /vtl/high-pitch-preview` 提供持续元音高音试听后端接口（前端独立试听面板已撤下，后端路由与单测继续保留）。
  - **请求**为 `vowel`（`a`、`i`、`u`）、`target_f0_hz`（550–800 Hz）和 `duration_ms`（300–3000 的整数）。使用 JD2 定姿元音和 800 Pa 声门下压。引擎从目标基频与原生上限的较低值开始，随后尝试更低的 10 Hz 档位，并核查稳态区间的基频与周期性。
  - **响应**包括 48 kHz 单声道 `wav_base64`、`sample_count`、物理载波的指令与实测基频、输出实测基频，以及 `method`（`vtl` 或 `td-psola`）。移调时另返回等长的原始 `carrier_wav_base64` 供对听。
  - **移调方法**在时域移动按基音周期提取的波形片段，保持时长，尽量保留原频率轴上的谱包络。高基频下谐波间隔变大，同一谱包络也可能呈现不同的谐波幅度。该接口用于持续元音；编曲和神经声道轨迹支持任意正有限基频（`> 0 Hz`），VTL 2.4 物理引擎保留 `40..600 Hz` 原生硬件声门边界。[Moulines 与 Charpentier（1990）](https://doi.org/10.1016/0167-6393(90)90021-Z)

---

## 2. 声道反演、引导对齐与转写

### 2.1 来源与零 PyTorch 懒加载隔离
- Core 2.3 M33 内置 `engine/model_bundle/models/Vox2Tract-Lite/vox2tract_lite.onnx`（`v23` M33 Student XL 33 维声道声门反演）与独立 252 音标集严式歌唱与抗室内噪声对齐权重 `engine/model_bundle/models/Vox2Align-Lite/vox2align_lite_v2.onnx`（`v2.3` / `v3_robust`，伴生词表 `vox2align_m33_vocab.json`，推理侧由 `engine/onnx_guided_alignment.py` 执行中/英/日/韩 4 语种同位音类 LogSumExp 发射与纯帧后验单调 Viterbi 解码），两者均为纯 ONNX Runtime 推理。 [入包锁文件](../scripts/portable/inputs.lock.json)
- 声学前端：`engine/onnx_frontends.py` 提供纯 NumPy/SciPy 的 50 Hz log-Mel 特征计算（`165` 维声学特征 + `4` 维音高特征，逐句归一化与发声态线索）+ `SwiftF0` ONNX（`46.875..2093.75 Hz`）+ `WideF0` 外延。超过 `9.6 s` 的音频经 `plan_silence_chunks` 按静音分块，推理后拼接结果。
- **懒加载与热插拔隔离**：全部 9 个活跃模型槽位由 `engine/model_registry_runtime.py`（`LocalModelManager`）统一按需创建和释放 `onnxruntime.InferenceSession`；首次调用 `/vtl/*`（未触发神经模块）不加载 ONNX 会话；`engine/m33_onnx_runtime.py` 复用 `LOCAL_MODEL_MANAGER` 会话池。卸载中的模型被调用时返回 `503` `{ "ok": false, "error": { "code": "model_unloaded", "model": "...", "hint": "..." } }`。

### 2.2 HTTP JSON Schema
- `POST /m27/reconstruct`：传入 `wav_base64`、`text?`、`lang?`、`alignment_mode?`、`synth_mode`、`device`，返回 50 Hz `m27_50hz_pa`（`PR` 已换算为 `Pa`）、`tract_glottis_anim`、`vtl_48k_wav_base64`、`neural_16k_wav_base64` 与 `alignment`。
- `POST /m27/extract-anim`：传入 50 Hz `m27_50hz_pa`（1..3000 帧，`F0` 须为正有限值 `> 0 Hz`）与 `fps`（5..50，默认 25），严格校验并在引擎内换算 `dPa` 后返回 `{ ok: true, anim }` 矢状面与声门动画序列。
- `POST /m27/realtime-speaker`：传入 `speaker_wav_base64`（或 `speaker_ref_wav_base64`），基于 `Vox2Spk-Lite` 预提取并缓存 512 维音色嵌入，同时用 `SwiftF0` 估算参考音色的有效浊音中位基频，返回 `{ ok: true, speaker_key, cached, extract_ms, median_f0_hz }`（无法提取时 `median_f0_hz` 为 `null`）。
- `POST /m27/realtime-step`：低延迟滑窗实时声道反演与神经音色合成单步接口；接收滑窗 16 kHz PCM 音频、`session_id`、`speaker_key?`、`include_tract_geometry`、`use_timbre_model`、`synthesize_audio` 与可选预热标记 `warmup`（`warmup_window_frames` 12..100），经原生 M33 管线输出 50 Hz 33 维控制帧（`m33_50hz_phys` / `m33_f0_hz` / `m33_voiced` 及只读兼容投影 `m27_50hz_pa`）、可选 2D/3D 声道几何及带 15 ms 交叉淡入重叠加长的 24 kHz 音频块（`audio_sr: 24000`）。
- `POST /m27/align`：传入 `wav_base64` 与原文 `text`，返回 `alignment`（TextGrid 与音素/音节区间）。
- `POST /m27/transcribe` 使用本地 SenseVoice-Small。请求含 `wav_base64`（80 ms–60 s）、可选 `lang`（`auto`、`zh`、`en`、`ja`、`ko`、`yue`）、`model`（`sensevoice-small`）及 `device`（`cpu`）。成功返回 `{ ok, text, lang, model, device_effective, duration_s }`。缺少运行库或权重时返回 `503 model_unavailable`，无语音时返回 `400 no_speech`，另有识别任务运行时返回 `409 asr_busy`。
- `POST /api/ai/deepseek-asr`：Node 代理接收 `audio/wav` 与本页 AI 助手的 DeepSeek BYOK 请求头，调用 [DeepSeek 语音识别接口](https://api-docs.deepseek.com/zh-cn/guides/asr/) 并返回 `{ ok, text }`。在设置中启用后，点击「自动识别文本」发送当前录音的 16 kHz 单声道 PCM WAV。DeepSeek 自动判断语种，单次上限为 120 秒、8 MiB。

### 2.3 按需安装本地语音识别

开发态和 Windows 便携版默认开放 SenseVoice-Small 下载与转写路由。开发时可在引擎环境设 `VOCALCUT_DISABLE_LOCAL_ASR=1` 关闭。便携版复用包内 NumPy 与 ONNX Runtime，模型及词表由用户按需下载。 [Windows 打包规范](./PACKAGING_WINDOWS.md)

- `GET /m27/asr-install?model=sensevoice-small` 返回模型列表及 `missing`、`installing`、`ready` 或 `failed` 状态，可附下载进度和提示。前端经 `/api/m27/asr-install` 调用，`GET /health` 的 `speech_to_text` 字段亦报告可用状态。
- `POST /m27/asr-install` 接收 `{ model?, action? }`，默认模型为 `sensevoice-small`，默认动作 `install`。后台下载返回 `202`，已经就绪返回 `200`。`action: "remove"` 移除缓存中的模型，下载期间返回 `409`。
- 下载器按地区在 HF-Mirror、ModelScope 与 Hugging Face 间切换，并校验文件大小和 SHA-256。权重与词表存到 `VOCALCUT_ASR_CACHE_DIR` 下的 `sensevoice-small/`，开发态默认为 `.cache/asr/`，便携版默认为 `%LOCALAPPDATA%/VoxFigura/ASR/`。研发可执行 `npm run setup:asr` 预下载，引擎支持 `VOCALCUT_ASR_DOWNLOAD_HOST` 与 `VOCALCUT_ASR_MODEL_DIR` 覆盖下载源和已有模型目录。

---

## 3. `Tract2Vox-Lite`（V5.1-Hybrid-TD-FIR 24 kHz）与 `Vox2Spk-Lite`

### 3.1 模型组件与精确张量形状
- **`Vox2Spk-Lite`**（`Vox2Spk-v3.4`，`models/Vox2Spk-Lite/vox2spk_lite.onnx`）：跨发声态与抗信道退化解耦声纹编码器，80 维 CMN log-mel → `e_spk: (B, 512)` L2 归一化音色向量；默认讲解声纹位于 `engine/model_bundle/speakers/jingjing-lecture.spk.json`。
- **`Tract2Vox-Lite`**（**V5.1-Hybrid-TD-FIR 24 kHz**，`models/Tract2Vox-Lite/tract2vox_lite.onnx` + `tract2vox_m33_24k_nsf_params.json`）：
  - **已废弃删除 V6 HiFiGAN**，严禁回退或引入 HiFiGAN 变体路径。
  - 输入：`m33_norm: (B, T, 33)`（20 维 R21 声道 + 13 维 G2019 声源）、`f0_hz: (B, T)`、`voiced: (B, T)`、`spk_emb: (B, 512)`、`exc_log_mag: (B, 513, stft_frames)`，配合 `GlottisNSF24kV5` 在前端生成 24 kHz 谐波激发信号，经过 Conformer-320 + FiLM 调制。
  - 合成核心：100 Hz 复数谐波 Vocos 枝 + 因果纯时域最小相位 FIR 噪源滤波器（`fir_len=384`），彻底消除 STFT 相位水声与静音停顿底噪。
  - **宽域高基频（`> 600 Hz`，支持至 `3200 Hz`）、中高基频防沙哑守卫（`330–600 Hz`）与极低嘎裂音色保持（`< 80 Hz`）（v1.0.1，桌面 Python 与浏览器纯网页 Worker 同步实现）**：
    - `80..360 Hz` 常规语音区间严格走单程原生快路径（零额外 ONNX 前向，与历史基线逐比特一致）；`> 360 Hz`（`360–430 Hz` 平滑过渡）在纯净常态浊声有声帧（`ASP_G <= 0.32`、`DP <= 0.25`、`voiced > 0.35`）上，利用声门激励谱 `exc_log_mag` 局部峰谷落差，零额外推理地压制 V5 `log_mag` 中 `> 550 Hz` 宽阔泛音空谷的非谐波漏噪（所有谐波峰及其展宽主瓣、清辅音及显式气声/耳语/嘎裂均原样保留），并同步覆盖 `<= 600 Hz` 单程与 `> 600 Hz` 宽域两条分支。
    - `> 600 Hz` 区间采用 `600–690 Hz` 零频率失配平滑过渡：通过 `240 Hz` 常态浊声声门探测（完整保留目标声道几何与说话人向量）反卷积提取宽带神经声道包络，配合带宽受限 `Glottis-NSF`、花腔女高音 `F1` 共振峰调谐、按高音岛独立的相干对齐与稀疏谐波漏噪抑制（完整保留清辅音及显式 VoQS 气声/耳语 `ASP_G > 0.42 & CA > 0.045`），合成清晰稳定的 `600–3200 Hz` 高音。
    - `< 80 Hz` 极低嘎裂区在 `160 Hz` 中性基频下探测说话人共振峰包络，仅对 `> 650 Hz` 高次共振峰（F2/F3/F4）施加平滑锚定，在极低频嘎裂下保持女声/男声原有声道音色且不削弱低频冲击感。
  - 输出：原生 `24000 Hz` 音频（`/vtl/synthesize` 交付 `48000 Hz`，`audio_gain` 支持 `"original"` 与 `"peak"`，`voice_morph_bridge.py` 统一将旧别名归一至 `"original"`）。

### 3.2 HTTP JSON Schema
- `POST /m27/resynthesize`：接收 50 Hz `m27_50hz_pa`（全 27 维严格校验、禁止静默夹紧）、`synth_mode: "vtl" | "neural" | "both"`、`tube_hz: 50 | 100 | 200`、`speaker_ref_wav_base64?`、`device`，返回 `device_effective`、动画帧与音频。
- `POST /m27/hold-preview`：接收 27 维常量与 `25..150` 帧数，校验全部 27 维物理范围并补齐高通与斜坡，返回 `16 kHz` 持音试听 WAV。

---

## 4. `IPA2Tract-Lite` 与 `Tract2Area-Proxy`（协同构音轨迹规划，已就绪）

### 4.1 架构与物理护栏对齐
- 模型权重（ONNX）：`models/IPA2Tract-Lite/ipa2tract_lite.onnx`（`v4.2`，统一塞音与塞擦音三相位闭塞/除阻/送气契约，配套 `canonical_m33_poses_narrow.json` 与 `ref_dynamic_m33_bank.json`）与 `models/IPA2Tract-Lite/tract2area_proxy.onnx`。
- **输入与输出张量（M33 v4 现行主契约）**：
  - `cond_108: (B, T, 108)` float32 @ 50 Hz（含 33 维掩码目标、33 维器官锁、对数 `f0_norm`、显式 5 维相位含 `is_sil`、4 维塞音/塞擦音子相位阻塞事件、32 维严式 IPA 构音特征等）。
  - `x_base_33: (B, T, 33)` float32（3 阶临界阻尼 qTA 异步基线）与 `pin_mask_33: (B, T, 33)` float32 → 输出 `m33_norm: (B, T, 33)`。
  - **高基频未锁定常态浊声声源守卫（`engine/keyframe_lite.py`，桌面与浏览器 Pyodide 同源）**：`<= 330 Hz` 常规语音、清音帧、显式 VoQS / 发声态锁与实录锚点保持单程快路径逐比特不变；未锁定常态浊声有声帧高于 `330 Hz` 时（`330–390 Hz` 余弦平滑过渡），仅将声源维 `20..32` 锚定至 `200 Hz` 常态浊声参考前向，完整保留高音自然声道几何 `0..19`，消除高音歌唱中的气声假声漂移。
  - 兼容外置历史 Batch-2 权重时，运行时自动探测 111/121 维条件输入回退路径。
- **`Tract2Area-Proxy` v2**：输入 `tract20_norm: (B, T, 20)`，输出 `area_cm2: (B, T, 6)`（6 区最小截面积）与 `areas50_cm2: (B, T, 50)`（50 管截面积）。
- **链路 B 调用约定与兼容路由**：`/vtl/synthesize`（开启 `predict_articulation`）和 `POST /models/ipa-default-poses` 使用同一 `PoseBank`。采用当前 IPA 构型的片段通过 `pose_source: "custom"` 和 `articulation_spans[].pose_target_19` 传入编辑器保存的 19 维目标。引擎在音段中心对主要发音器官应用余弦过渡，对塞音优先使用实录闭塞及释放相位，并用 `Tract2Area-Proxy` 检查局部收窄。模型默认值和显式编辑分别沿用默认相位目标及手动约束。`GET /models/kf2tract`（探测权重就绪）与 `POST /models/kf2tract`（使用历史字段名 `cond_111`，接受 111 或 121 维条件帧，返回协同构音和 `Tract2Area-Proxy` 截面积结果）均为 **`IPA2Tract-Lite` 的历史兼容路由名**。

---

## 5. `Text2Prosody-Lite`、语音分析/迁移与参考库路由（已就绪）

### 5.1 `Text2Prosody-Lite`（中英自然韵律预测）

- 权重（ONNX）：`models/Text2Prosody-Lite/text2prosody_lite.onnx`。
- `POST /models/text-prosody`：接收中英混排文本及可选参数 `lang`、`base_f0`、`speed_scale`、`pitch_scale`、`f0_min_hz`（可选正值下界保护，默认不额外夹紧上限），返回 `syllables`、`keyframes`（含显式 `sil`）与 `f0_knots`。
- **模型输出后处理语义**：对模型原始预测仅保留正有限值护栏（不再对高于 600 Hz 或低于 60 Hz 的合法预测做硬截断），并通过响应字段 `f0_floor_hz` 与 `f0_adjusted_count` 显式回报可选下界调整。

### 5.2 声音调制/迁移、降噪、基频前端与参考库路由

- **时变发声态调制与双人声音迁移（`engine/voice_morph_bridge.py`）**：
  - `GET /models/voice-morph`：返回内置与用户自定义发声态预设元数据。出口预设在 Python 引擎边界统一完成 `dPa → Pa` 换算，返回 `source9_phys_pa`（长度 9，第 0 维 `pr_pa` 范围 `0..1600 Pa`）及具名对象 `source_params: { pr_pa, xb_cm, xt_cm, ca_cm2, lag_rad, ra, ps, fl_pct, shim_pct }`，不再对外暴露未带单位的 `dPa` 数组。
  - `POST /models/voice-morph`：分发时变发声态分析、曲线调制与预设保存/删除操作。
  - `POST /models/voice-transfer`：执行双人声道/声门/基频/音色多器官迁移渲染（`speaker`、`tract_all`、`glottis`、`f0_pr`）。
- **降噪与基频提取（ONNX CPU）**：
  - `POST /models/dpdfnet?audio_gain=peak|original`（请求体为原始 WAV 字节）：调用 `DPDFNet` 对 48 kHz 音频按声道降噪，返回 `audio/wav`。
  - `POST /models/swift-f0`（请求体 JSON `{ pcm16le: string }`，20 ms–120 s 的 16 kHz 单声道 PCM）：调用 `SwiftF0` ONNX 提取 50 Hz（`step_ms: 20`，原生范围 `46.875..2093.75 Hz`）基频轨迹，返回 `{ model: "SwiftF0", step_ms: 20, duration, hz }`。
- **IPA / VoQS 正式参考库、逐帧校正与全库打包导出**：
  - `GET /models/ipa-references/index`：返回全部已索引 IPA/VoQS 实录与时间原点元数据。
  - `GET /models/ipa-references/poses`：返回参考库已校构型列表；`GET /models/ipa-references/trill-demos` 返回颤音合成演示列表。
  - `GET /models/ipa-references/vowel-formants?source=recorded|transfer&speaker=JD2`：返回 28 个元音的实录 Burg 共振峰测量或当前 VTL 解剖模型传递函数测量；`POST /models/ipa-references/vowel-poses` 实时测算保存构型的传递函数共振峰。
  - `GET /models/ipa-references/<id>/(audio|animation|reconstruction|bundle|bundle-video)?audio_gain=peak|original`：读取指定实录的音频、反演动画、`Tract2Vox-Lite` 重建音或单音资料包（可选附声带视频）。
  - `GET /models/ipa-references/<id>/(voqs-track|voqs-reconstruction)?speaker=...&height_cm=...&audio_gain=peak|original`：读取 VoQS 50 Hz 声门反演轨或原生 VTL `[ə]` 管腔重合成音。
  - `GET /models/ipa-references/library-bundle`、`POST /models/ipa-references/library-bundle`、`GET /models/ipa-references/library-bundle/download`：查询、触发异步构建与流式下载全库 ZIP 资料包（支持 `video=0|1`、`audio_gain=peak|original`）。
  - `GET /models/ipa-recording-edits/limits`、`POST /models/ipa-recording-edits/render`：返回实录逐帧关键帧校正的 27 维边界（`F0 > 0 Hz`、`PR 0..1600 Pa`）并按关键帧局部混合后重渲染整轨。

---

## 5.5 本地 ONNX 模型热插拔与外置权重装载接口

- `GET /health`：返回引擎运行状态（`vtl`、`m27`、`speech_to_text` 与本地模型就绪信息）。
- `GET /models/local`：返回 9 个模型注册槽位的体积、参数量、装载状态（`loaded`、`in_memory`）、外置来源标记（`is_external`、`external_label`）及 ONNX Runtime 运行时信息。
- `POST /models/local/load`：接收 `{ "name": string, "eager"?: boolean, "device"?: "cpu" | "cuda" }` 或 `{ "all": true }`，启用并按需立即载入 `InferenceSession`。
- `POST /models/local/unload`：接收 `{ "name": string }` 或 `{ "all": true }`，立即释放内存中的 `InferenceSession` 并停用该槽位。
- `POST /models/local/mount`：接收 `{ "name"?: string, "path"?: string, "folder_path"?: string, "eager"?: boolean }`，校验目标 `.onnx` 张量输入输出契约后挂载单个外置文件或批量扫描整个文件夹。
- `POST /models/local/mount-binary`：接收原始 `.onnx` 二进制请求体（查询参数 `name`、`filename`、`eager`），校验契约并持久化至 `.cache/custom-models/` 后热切换。
- `POST /models/local/reset`：接收 `{ "name": string }` 或 `{ "all": true }`，恢复默认内置 ONNX 模型。

> 注册表统一管理 9 个活跃纯 ONNX 槽位（7 项自研 M33 模型 + `DPDFNet` + `SwiftF0`），按需热插拔或由 `POST /models/local/mount-binary`（单文件上限 `256 MiB`）与 `mount`（同时兼容 `path` 与 `folder_path`）外置加载。`/models/kf2tract` 保留为历史兼容路由名。

---

## 6. Core 2.3 M33 生产基线与端侧同步说明（2026-12-26 · v1.2.1）

- **本地桌面与 Python 引擎**：使用 9 槽位 Core 2.3 M33 全量套件（`Vox2Tract-Lite` v23 M33 Student XL、`Vox2Align-Lite v2` v2.3 252 严式歌唱与抗房噪对齐、`Tract2Vox-Lite` V5.1-Hybrid-TD-FIR 24 kHz、`Vox2Spk-Lite` v3.4、`IPA2Tract-Lite` v4.2、`Text2Prosody-Lite` v3.1、`Tract2Area-Proxy` v2、`DPDFNet`、`SwiftF0`，共 `81.46 M` / `161.58 MiB`），配套统一三相位塞音/塞擦音时序（`speechStopTiming`、`isCoda: !hasFollowingVowel`）、`330–600 Hz` 中高基频防沙哑守卫、`600–3200 Hz` 宽域高基频带限合成、`< 80 Hz` 极低嘎裂音色保持路径及三轨清辅音 `RA <= -0.04` 同步（豁免吴语 `pʱ/b̥ʱ` 浊送气段）。
- **静态网页版（`__APP_STATIC_WEB__`）**：在浏览器端运行 Pyodide VTL 2.4 WASM 与 `assets/web-synthesis/inputs.lock.json`（及 SwiftF0）锁定的**同源 9 槽位 Core 2.3 M33 24 kHz ONNX 模型**，通过 `src/data/browser-ipa2tract-bridge.py`、`src/data/browser-m33.ts`、`src/data/browser-vocoder-v5-dsp.ts` 与 `src/data/browser-vocoder.worker.ts` 与桌面引擎同步运行中高基频防沙哑守卫、动态音色锚点裁剪（`ANCHOR_SILENCE_TRIM_PAD_FRAMES = 3`、`ANCHOR_MAX_TRAIL_SIL_FRAMES = 6`）及 V5.1-Hybrid-TD-FIR 24 kHz 宽域高低基频路径（由 `tests/browser-m33-dsp-parity.test.ts` 跨端对齐守卫），且具备纯浏览器 GIF/MP4 发音卡编码器（`src/components/phonetic-card/card/browser-card-encoder.ts`）。
- **已验证合成基线保持**：`IPA2Tract-Lite v4.2` 32D 严式特征配套 `canonical_m33_poses_narrow.json`、`Text2Prosody-Lite v3.1` 无标调 `[IPA]` 韵律直通与自动等时长不锁定直接 `[IPA]`、`speechRegisterRatio` 在 `applyVoqsRegister` 之前执行一次性中位基频比例平移、`isAutomaticProsodyPin` 同时识别单句与多句前缀 `s<n>_prosody`，以及所有入口显式透传 `ipaPoseSource` 与 `voiceAutoGain`。

---

## 7. M33 模型训练与推理强制防回归清单（历次线上事故沉淀，改代码前必查）

> 2026-12-04 经实证排查锁定。今后凡涉及声学/构音/声码器/对齐/韵律任意模型的**训练脚本、数据预处理、构型库导出、ONNX 封装、推理桥接或预设调参**，开工前与交付前必须逐条核对本清单，严禁重犯以下错误：

### 7.1 `IPA2Tract-Lite` 与协同构音（训练端 + 推理端）
1. **禁止用简易平滑滤波替代许毅 3 阶临界阻尼 qTA 基线**：
   - 训练端（`train_ipa2tract_m33.py`）与推理端（`engine/m33_onnx_runtime.py`、`engine/keyframe_lite.py`）必须共用同一套按器官时间常数与前瞻偏移定义的 **3 阶临界阻尼 qTA（`compute_m33_qta_baseline_50hz`）** 作为 `x_base_33`，严禁使用 3 帧盒式滤波 `[0.25, 0.50, 0.25]` 等粗糙平均。
   - 50 Hz 升频至 200 Hz 供声道动画渲染时，必须经过 3 阶临界阻尼 qTA 平滑（或等价生理带宽滤波），禁止在神经模式下直接线性插值跳变导致声道视觉抽搐。
2. **塞音/塞擦音必须显式建模子相位，禁止全段均值混洗与 `pos4` 反复归零**：
   - 模型条件输入必须包含显式塞音/塞擦音子相位通道 `[is_closure, is_release, is_aspiration, is_voiced]`，训练端须按 `Tract2Area-Proxy` 最小口腔截面积帧（或声学爆破点）将塞音/塞擦音切分为真闭塞段与除阻/送气段，严禁把整段混成一个均值目标。
   - 推理端 `engine/keyframe_lite.py` 接收到前端拆分的 `closure / release / aspiration` 微区间时，严禁把同一个塞音的 `pos4` 归零重置三次，也禁止让短至 10 ms 的 `release` 用 `nearest` 覆写相邻 50 Hz 帧覆盖闭塞。
3. **塞音闭塞构型库必须取真最小截面积帧，严禁取前 40% 中位数**：
   - 生成 `canonical_m33_poses_narrow.json` 的 `closure_poses_norm` 时，必须按主构音区截面积最小（目标 `< 0.05 cm²`）筛选真闭塞帧，并单独统计送气/除阻态的 `ASP_G` 目标。导出后必须自动验收双唇/齿龈/软腭闭塞面积（如 `[pʰ]` 唇距 `LD <= 0.05 cm`、截面积 `< 0.05 cm²`，`[tʰ/kʰ/tɕʰ]` 主区截面积 `< 0.05 cm²`），禁止把开口释放帧混入闭塞库造成大舌头。
4. **清浊门控严格一致与有符号物理通道零点核对**：
   - 清塞音/清塞擦音/清擦音（`voiced=0`）推理输出必须守住清音门控，禁止向清音闭塞段泄漏 `RA > 0.1` 或误设 `voiced=1` 导致清音浊化或与声码器门控打架产生断层。
   - **有符号物理通道严禁按 `[0, 1]` 换算阈值**：M33 中 `RA`（`[-1, +1]`）、`CA`（`[-0.25, +0.25] cm²`）、`SKEW`（`[-0.5, +0.5]`）、`ASP_TILT`（`[-1, +1]`）均为以 `0.0` 为中心的对称有符号通道，归一化 `0.0` 即物理 `0.0`（绝非 `[0, 1]` 通道那样 `-1.0` 对应物理 `0`）。写任何 mask 或惩罚项前必须核对 `denormalize_m33` 并在 smoke test 中打印实际命中帧数（严禁出现命中率 0% 的静默死 loss）。
5. **强制对齐句首清塞音闭塞回填、真闭塞门控与高刚度 qTA**：
   - MFA / CTC 强制对齐常将句首或停顿后清塞音的静音持阻闭塞切入前导 `sil` 末尾；构建训练相位缓存时必须回看前导 `sil` 末尾（主区截面积 `<= 0.14 cm²`）并将真闭塞帧归还该塞音，且严禁将 Teacher 张嘴帧（主区截面积 `> 0.18 cm²`）标入 `BIT_CLOSURE` 污染闭塞监督。
   - 许毅 qTA 基线在塞音闭塞期须使用高刚度闭塞时间常数（`M33_CLOSURE_TAU_SEC`，如舌背 `8.5 ms`、唇/舌尖 `6 ms`），防止普通元音 `26 ms` 滤波把 40–60 ms 闭塞抹开。
6. **构型来源透传全入口统一**：
   - 任何神经 IPA 合成入口（包括语音合成页、发音探索页、发音卡、编曲台）均须显式透传 `ipaPoseSource`（默认 `'model'`）与 `voiceAutoGain`，禁止省略参数导致 `resolveSyllablePoseSource(undefined)` 静默回退到 `'current'` 并用静态 JD2 构型覆写模型流形。

### 7.2 `Tract2Vox-Lite` 24 kHz 与发声调音台（训练端 + 推理端）
7. **双流 HNM `noise_mag_head` 必须受物理清浊与高频滚降约束，严禁放任 6–12 kHz 白噪爆炸**：
   - 训练双流噪声头时，必须在全部数据通道（含 Lane C 反事实 VoQS 调制样本）显式约束：1）纯浊音低气声状态（`modal / pressed / creaky / creak / falsetto`，`voiced=1` 且 `ASP_G < 0.08`、`CA < 0.04 cm²`）下 4–12 kHz 噪声幅值受上限压制（杜绝 `N/H > 1` 的白噪爆炸）；2）`whisper / whispery / breathy` 气噪频谱服从声道共振峰着色与 6–12 kHz 自然滚降，禁止输出平谱/上扬刺耳白噪；3）清塞音除阻与送气瞬态须保留清晰 2–8 kHz 能量，杜绝 `-30..-56 dB` 静音黑洞。
   - **关键教训**：切勿仅靠 16 kHz（0–7.6 kHz）循环一致性与窄带尖峰惩罚来监督 24 kHz 噪声头——7.6–12 kHz 宽带白噪完全处于 16 kHz 教师的听觉盲区。
8. **声门激励脉冲衰减与单点微扰原则**：
   - `GlottisNSF24kV5` 的嘎裂脉冲谐波权重必须具有自然高频滚降（禁止过平的 `exp(-0.022*k)` 制造金属高频毛刺），且与 `engine/m33_onnx_runtime.py` 及 `src/data/browser-vocoder-v5-dsp.ts` 经参数文件 `tract2vox_m33_24k_nsf_params.json` 版本标记逐位同步。
   - F0 微扰（jitter）只允许在单处生成（由声码器 NSF 内部或上层曲线择一控制），严禁在 `engine/m33_voice_morph.py` 与 `GlottisNSF24kV5` 两处叠加双重随机抖动。
9. **Lane C VoQS 训练覆盖、14 档发声预设基线与耳语清辅音保护**：
   - 声码器 Lane C 必须完整覆盖全部发声态锚点（包括 `modal`、`pressed`、`breathy`、`whispery`、`whisper`、`creaky`、`creak`、`falsetto` 及复合发声态），且噪声强度严格单调：`modal/pressed < breathy < whispery < whisper`。
   - 发声调音台内置预设现行冻结为 14 档（已移除 `diplophonia`，严禁无故恢复）；`whisper` 预设默认保持 `is_voiceless_target = False`（基于浊音门控保护原有清辅音爆破/擦音不被耳语噪声覆写），`breathy` 保持低张力松弛闭合（负 `SKEW`、高 `H1-A3` 倾斜）以与 `whispery` 的清透后声门耳语摩擦明显区分（桌面 `engine/m33_voice_morph.py` 与浏览器 `src/data/browser-voice-mixer.ts` 同步）。
   - 更新 `engine/m33_voqs_presets.json` 后必须跑自动声学指标矩阵核对：确认 `pressed` 与 `modal` 有清晰频谱倾斜区分、`breathy` 比 `whispery` 更柔和温暖、`whisper` 保留清辅音瞬态清晰度、`falsetto` 高频柔和不尖刺、`creaky_falsetto` 保持高 `REG` 与次谐波、`creaky` 6–8 kHz 无白噪抬头。
10. **宽域高低基频与中高基频防沙哑运行时跨端同步守卫**：
    - 凡修改 `IPA2Tract-Lite` `> 330 Hz` 未锁定常态浊声声源锚定（`330–390 Hz` 过渡）、`Tract2Vox-Lite V5` `> 360 Hz` 纯净常态浊声泛音空谷漏噪压制（`360–430 Hz` 过渡）、`> 600 Hz` 宽域高音或 `< 80 Hz` 极低嘎裂共振峰锚定，必须同步更新 Python（`engine/keyframe_lite.py`、`engine/m33_onnx_runtime.py`）与浏览器侧（`src/data/browser-ipa2tract-bridge.py`、`src/data/browser-m33.ts`、`src/data/browser-vocoder-v5-dsp.ts`、`src/data/browser-vocoder.worker.ts`），确保 `80..330 Hz` 常规朗读与显式 VoQS 锁零改动，并通过 `engine/tests/test_wideband_f0_synthesis.py` 与 `tests/browser-m33-dsp-parity.test.ts` 跨端对齐断言。

### 7.3 推理端联调与发包前强制量化验收
11. **不得只看训练 `val_mel` 或静态单测就上线模型**：
   - 任何新权重在写入 `.cache/custom-models/`、更新 `.cache/local-model-registry.json` 或进入便携包前，必须完成三项端到端量化回归：1）塞音/塞擦音连接音节实测（闭塞截面积、`ASP_G`、爆破相对电平、二阶加速度平滑度）；2）发声调音台 14 档全预设分频带（`<1k / 1-4k / 4-6k / 6-8k / 8-12k`）与 `N/H` 审计（同步覆盖 `< 80 Hz` 极低嘎裂音色保持、`330–600 Hz` 中高基频防沙哑与 `> 600 Hz` 宽域高音回归）；3）本地运行中的 `engine/server.py` 需核对实际加载路径与 `.cache/local-model-registry.json` 一致，防止旧进程继续持有过期权重。
12. **上游 `Vox2Tract-Lite` 是否需随声码器重训的判断边界**：
   - 仅当 33 维物理契约定义或真实人声反演分布发生改变时，才需重训或微调 `Vox2Tract-Lite`；若仅在冻住同一教师 33 维流形下修复下游 `Tract2Vox-Lite` 的噪声头/激励缺陷，无需对 `Vox2Tract-Lite` 做非线性 AbS 微调，以免引入坐标漂移。

### 7.4 `Vox2Align-Lite v2`（训练端 + 推理端防回归）
13. **严禁仅用 120 ms 紧裁静音样本训练对齐模型，必须保持长静音与彩色房噪抗误报门控**：
   - 训练或微调 `Vox2Align-Lite v2` 时，必须保留非对称长静音无缝彩色房噪增广（`0.2..1.6 s` 前后静音、`−60..−20 dB` 平缓彩噪、纯噪负样本，以及静音帧 `lang_tgt = -100` 掩码），并在每个验证点实测 `+0.8 s −36 dB` 房噪压力集（要求 `val_noise_sp_fp <= 0.01`，当前基线 `0.0002`）。
   - **关键教训**：只用紧裁短静音语料训练时，虽然常规验证集 `val_timit_mae_ms` 看似很低，但在真实麦克风录音的前后 0.5–1.5 s 房间底噪区间会触发 `speech_prob ≈ 0.5..0.8` 误报，把静音吸进首尾音素或造成盲测幻觉。
14. **M33 252 严式词表引导对齐严禁退回粗标直查、CTC 混权与压低静音项**：
   - `engine/onnx_guided_alignment.py` 对齐普通话/英语/日语/韩语文本时，必须按当前 252 严式词表做同位音类 LogSumExp 聚合发射（覆盖如普通话 `/ɕ/ → {ɕ, ç}`、`/a/ → {a, ɑ, ɐ, æ, ä}`、零声母及双元音分拆合并显示等），严禁直接将宽标 G2P 映射到稀疏死槽位。
   - M33 模型帧级分类头与边界监督已对齐真值边界，引导 Viterbi 必须使用纯帧级后验 `1.0 * frame_log_probs`；严禁重新叠加 `0.28 * ctc_log_probs` 尖峰发射或用 `sp_p_eff = speech_prob^0.65` 强行压低静音发射，以免把词首吸进底噪并造成 20–40 ms 系统漂移。
