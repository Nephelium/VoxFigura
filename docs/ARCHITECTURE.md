# VoxFigura 系统架构规范

> **English:** Layered system architecture specification covering the Vue 3 frontend, Node.js proxy, Python local engine (VTL 2.4 + Core 2.2 M33 ONNX), and headless packages (canonical specification below in Simplified Chinese). Root README: [English](../README.md) · [简体中文](../README.zh-CN.md) · [日本語](../README.ja.md) · Glossary: [i18n-glossary.md](./i18n-glossary.md).
> **日本語:** Vue 3 フロントエンド・Node.js プロキシ・Python ローカルエンジン（VTL 2.4 + Core 2.2 M33 ONNX）・独立パッケージを網羅するシステムアーキテクチャ仕様書です（正本は下記の簡体字中国語本文）。ルート README：[日本語](../README.ja.md) · [English](../README.md) · [简体中文](../README.zh-CN.md) · 用語集：[i18n-glossary.md](./i18n-glossary.md)。

> 文档版本：2.2 · 更新于 2026-12-07（v1.0.1 · Core 1.0.0 M33 基线）
> 适用范围：全仓前后端模块、Node 代理（含免安装入口）、Python 推理引擎与独立包
> **品牌与内部代号边界**：面向用户的界面与正式文档统一使用 **VoxFigura**；`VocalCut` 仅作为内部工程代号保留于包别名（`@vocalcut/*`）、事件名（`vocalcut:*`）、环境变量（`VOCALCUT_*`）与代理服务名（`vocalcut-node-proxy`）。

## 1. 分层架构总览

```mermaid
flowchart TD
  subgraph FE["Frontend (Vue 3 + TypeScript)"]
    UI["Views (ExploreLab / Research / Studio / Continuum / Dialect)"]
    Store["Stores & Media (workbench.ts / studio-media.ts)"]
    Client["Adapters & Clients (M27Adapter / VocalEngineTransport)"]
  end

  subgraph Proxy["Node Proxy (server/proxy.mjs + hosted-quota.mjs + portable.mjs / portable-cache.mjs / *-encoding.mjs)"]
    Limit["64 MiB Body + Host/Origin/CSRF Guard + Token + Per-Route Timeout + Hosted IP Quota + BYOK Isolation"]
    Contest["Contest Extension (server/contest-routes.mjs / hosted-zhihu.mjs / zhihu-oauth.mjs, Hackathon only)"]
  end

  subgraph Py["Python Engine (engine/, 127.0.0.1:8765 / Portable Dynamic Port)"]
    HTTP["HTTP/1.1 Server (200 s Socket Timeout + Loopback/Token Guard)"]
    Guard["Central Validator (engine/validation.py)"]
    VtlScope["VTL Scoped Lease (DenseEngineManager.lease + Lock Timeout + try/finally Reset)"]
    ModelPool["Model Pool (Shared VoiceMorphEngine + Per-Device Vocoder + Locks)"]
    LinkB["Link B Unified Service (PoseBank + Explicit sil + Lock Overlay)"]
  end

  subgraph Core["VoxFigura Core 1.0.0 M33 & VTL 2.4"]
    Models["7 Self-Trained M33 ONNX Models (V5-Hybrid-TD-FIR 24 kHz)"]
    Frontends["DPDFNet 48k & SwiftF0 Frontends + Optional SenseVoice-Small"]
    VTL["VTL 2.4 Native DLL (JD2 / W02 / JD2-2D / W02-2D / M01)"]
  end

  UI --> Store
  Store --> Client
  UI --> Client
  Client --> Limit
  Limit --> HTTP
  HTTP --> Guard
  Guard --> VtlScope
  Guard --> ModelPool
  Guard --> LinkB
  LinkB --> ModelPool
  VtlScope --> VTL
  ModelPool --> Models
  ModelPool --> Frontends
```

## 2. VoxFigura Core 1.0.0（M33）官方模型清单与运行参数

全仓统一使用下列官方命名，废弃历史阶段代号，并已彻底移除已淘汰的 V6 HiFiGAN 声码器：

| 官方名称 | 职责与定位 | 引擎模块与 ONNX 权重路径（相对于 `engine/model_bundle/`） | 采样率 / 控制帧率 | 运行设备 |
| --- | --- | --- | --- | --- |
| `Vox2Tract-Lite` | M33 Student XL 反演 33 维 M33 声道声门轨迹与 65 管截面积（`12.04 M` / `23.17 MiB`） | `onnx_inference.py` + `models/Vox2Tract-Lite/vox2tract_lite.onnx` | 输入 16 kHz / 输出 50 Hz（hop 320） | ORT CPU / CUDA |
| `Vox2Align-Lite v2` | M33 `v3_robust` 多语种 252 音标集严式 IPA 同位音引导对齐、无文本自动标音与抗室内混响噪声静音门控（`19.29 M` / `37.10 MiB`） | `onnx_inference.py` + `onnx_guided_alignment.py` + `models/Vox2Align-Lite/vox2align_lite_v2.onnx` | 输入 16 kHz / 50 Hz 帧与音素边界 | ORT CPU / CUDA |
| `Tract2Vox-Lite` | 24 kHz V5-Hybrid-TD-FIR（Conformer-Vocos + 纯时域最小相位 FIR；支持 `80–360 Hz` 单程原生快路径、`> 360 Hz` 常态浊声泛音空谷漏噪压制、`600–3200 Hz` 宽域带限激励与神经声道包络分解、`< 80 Hz` 极低嘎裂说话人高频共振峰锚定）神经声码器（`22.75 M` / `43.57 MiB`） | `m33_onnx_runtime.py` + `models/Tract2Vox-Lite/tract2vox_lite.onnx` + `tract2vox_m33_24k_nsf_params.json` | 控制 50 Hz / 直出 24 kHz（升采样至 48 kHz） | ORT CPU / CUDA / Web WASM |
| `Vox2Spk-Lite` | Vox2Spk-v3.1 跨发声态解耦 512 维说话人音色向量编码（`4.59 M` / `8.79 MiB`） | `onnx_inference.py` + `models/Vox2Spk-Lite/vox2spk_lite.onnx` | 输入 16 kHz / 80-Mel CMN | ORT CPU / CUDA |
| `IPA2Tract-Lite` | M33 v4 基于 32 维严式特征 IPA 与 3 阶临界阻尼 qTA 的 33 维协同构音轨迹规划（`<= 330 Hz` 单程快路径，未锁定常态浊声有声帧 `> 330 Hz` 锚定 `200 Hz` 常态浊声声源维 `20..32` 并保留高音声道几何 `0..19`，`11.11 M` / `21.35 MiB`） | `m33_onnx_runtime.py` + `keyframe_lite.py` + `models/IPA2Tract-Lite/ipa2tract_lite.onnx` | 50 Hz 协同规划 | ORT CPU / CUDA |
| `Tract2Area-Proxy` | M33 v2 20 维声道预测 6 区最小截面积与 50 管截面积可微物理守卫（`1.51 M` / `2.91 MiB`） | `keyframe_lite.py` + `models/IPA2Tract-Lite/tract2area_proxy.onnx` | 50 Hz 逐帧 | ORT CPU / CUDA |
| `Text2Prosody-Lite` | M33 v3 8 语种（中/英/日/韩/阿/波斯/IPA）含长音对比时长与相对半音韵律预测（`6.37 M` / `12.31 MiB`） | `prosody_bridge.py` + `models/Text2Prosody-Lite/text2prosody_lite.onnx` | 输出音素帧与正有限基频控制点 | ORT CPU / CUDA |
| `DPDFNet` | 48 kHz 实时宽带语音增强与底噪抑制（第三方开源前置，`2.58 M` / `10.01 MiB`） | `dpdf_audio.py` + `ptb/resources/neural/dpdfnet2_48khz_hr.onnx` | 保持 48 kHz | ORT CPU |
| `SwiftF0` | 超轻量低延迟基频提取前端（第三方开源前置，`0.03 M` / `0.13 MiB`） | `swift_pitch.py` + `ptb/resources/neural/swift-f0-0.3.0.onnx` | 输入 16 kHz / 输出 50 Hz | ORT CPU |

> `LocalModelManager` 统一管理表中全部 9 个活跃纯 ONNX 槽位（合计 `80.27 M` / `159.34 MiB`，含 7 项自研 M33 模型与 2 项开源前端）。静态网页端（`__APP_STATIC_WEB__`）在浏览器端运行 Pyodide VTL 2.4 WASM 与 `assets/web-synthesis/inputs.lock.json`（及 SwiftF0）锁定的同源 **9 槽位 M33 24 kHz ONNX 模型链**（`src/data/browser-ipa2tract-bridge.py`、`src/data/browser-m33.ts`、`src/data/browser-vocoder-v5-dsp.ts` 与 `src/data/browser-vocoder.worker.ts` 与桌面引擎同步实现 `330–600 Hz` 中高基频防沙哑守卫、`600–3200 Hz` 宽域高基频及 `< 80 Hz` 嘎裂音色保持）。包内发布权重与 sidecar JSON 按 [入包锁文件](../scripts/portable/inputs.lock.json) 核对，接口契约见 [模型接口规范](./MODEL_INTERFACE_SPEC.md)。

## 2.5 核心内核语义与模型适配器边界

1. **6 档发声态双语义约定（`packages/core-ts/src/phonation.ts`）**：
   - **分段保持（`heldPhonationAt` / `heldPhonationAtChecked`）**：用于工作台播放头与标注时间轴；每个锚点在半开区间 `[anchor_i.t_smp, anchor_{i+1}.t_smp)` 内保持不变，首个锚点之前默认取 `modal`。
   - **10 维直连线性插值（`evaluatePhonationAnchorsAt` / `evaluatePhonationTrackDense`）**：用于密集连续发声态轨迹；相邻锚点在 10 维 M27 声门空间直接线性插值（预排序 + 二分查找），不经过中间离散档位；首个锚点之前取首锚点，末锚点之后取末锚点。
   - **物理边界说明**：`creaky` 锚点 `f0_hz: 58` 仅对应 VoQS/M27 原生参考重心；核心与神经合成链路支持任意正有限基频（`> 0 Hz`），仅 VTL 2.4 C++ 物理声门保留原生 `40..600 Hz` 硬件边界；`blend` 越界一律拒绝为 `out_of_range`，禁止静默夹紧或回落。
2. **统一越界校验与调度/撤销语义（`packages/core-ts/` & `src/stores/workbench.ts`）**：
   - `packages/core-ts/src/types.ts` 提供统一越界工具 `checkRange(value, limit, field, unit?, hint?)`；`TRACT_PARAM_LIMITS`（含 `TRX: [-4, 2]`、`TRY: [-6, 0]`）与 `engine/validation.py`、`workbench.ts` 经跨语言单测断言 19 维逐维一致。
   - `scheduler.ts` 累计简谱休止符时值（`rest_before_beats` / `is_rest_after`）、冲突路径倒推韵尾防重叠、入口强制校验塞音刚性下限（闭塞 ≥ 10 ms、释放 ≥ 1 ms，`scaleStopTimingMs` 对 `< 11 ms` 返回 `rigid_floor`）；`qta.ts` Pin 采用严格半开区间 `[start_smp, end_smp)` 并一次性预排序。
   - `CommandBus` 与 `workbench.ts` 的 `revision` 在 undo/redo 后均严格单调递增，避免 ABA 冲突；`workbench.ts` 撤销快照剥离 `AudioBuffer` 改为有界缓存引用 ID，`artic.set_pose` 严格区分绝对 `params` 与相对 `delta`。
3. **模型适配器统一出口与实时抗混叠边界（`packages/model-adapters/`）**：
   - 前端 `src/` 对 `/api/vtl/*`（12 处）与 `/api/m27/*`（8 处）的全部调用已 100% 收敛至 `defaultVtlTransport`（`VocalEngineTransport`：`fetchMetaRaw` / `requestPoseRaw` / `requestBatchContours` / `requestSynthesizeRaw` / `requestSynthesizeStream` / `requestLivePull`）与 `defaultM27Adapter`（`M27Adapter`：`reconstructRaw` / `prepareRealtimeSpeaker` / `realtimeStep` / `holdPreview` / `transcribe` / `asrInstall`），并由 `tests/review-2026-11-26-fixes.test.ts` 守卫禁止 `src/` 直接 `fetch('/api/(m27|vtl)/')`。
   - 实时声道重建重采样使用跨块有状态 47-tap Blackman 多相 FIR 抗混叠重采样器（`src/components/research/m27-realtime.ts` `AntiAliasingResampler`，截止 ~7.2 kHz）。
   - 声门下压在前端与适配器层统一以 `Pa`（`0..1600 Pa`）传递（包括 `/api/models/voice-morph` 返回的 `source9_phys_pa` / `source_params.pr_pa`），仅在 Python `engine/` 与原生边界执行 `dPa = Pa * 10` 换算。

## 3. 五条核心工作流数据流

1. **链路 A · 录音声道重建与重合成**：
   前端录音/导入音频 → `M27Adapter.reconstruct` → `/api/m27/reconstruct` → `Vox2Tract-Lite` M33（33 维物理反演 + 65 管截面积）与独立 252 音标集 `Vox2Align-Lite v2`（`v3_robust` 抗室内混响与噪声 + 中/英/日/韩同位音类 LogSumExp 强制对齐，>9.6 s 按静音分块，SwiftF0 + WideF0 分析覆盖 20–1200 Hz）→ `50 Hz` M33 + `m27_50hz_pa` 兼容投影 + 矢状面动画 + VTL 2.4（48 kHz）+ `Tract2Vox-Lite` V5-Hybrid-TD-FIR（24 kHz，合成基频支持至 3200 Hz）。
2. **链路 B · 文字与标注协同构音合成**：
   前端歌词/TextGrid → `Text2Prosody-Lite` v3（8 语种含长音对比，保留显式 `sil` 与 F0 knots）+ `@vocalcut/g2p` → `buildAnnotationSynthesis`（`200 Hz` 控制轨、显式静音、构型目标与手动锁定）→ `/api/vtl/synthesize` → `keyframe_lite.apply_annotation_trajectory`（3 阶临界阻尼 qTA 基线与 `PoseBank` 相位目标）→ `IPA2Tract-Lite` v4 → VTL 2.4（48 kHz）或 `Tract2Vox-Lite` V5-Hybrid-TD-FIR（24 kHz 升采样至 48 kHz）。
3. **链路 C · 单构型、连续统与持音试听**：
   IPA / extIPA / VoQS 构型 → `resolveVtlPose` → `/api/vtl/pose`（VTL `lease`）；连续统网格 → `/api/vtl/batch-contours` + `/api/vtl/synthesize` 或 `/api/m27/resynthesize`；发音探索持音试听 → `/api/m27/hold-preview`（补齐高通与斜坡）。
4. **链路 D · 编曲简谱与舞台成片**：
   歌词 + 通用文本简谱 / 多轨 MIDI（默认多轨示范曲目为《琵琶行》`pipa-xing-example.ts`，支持按音符 `tremolo` 轮指/摇指与分段器乐伴奏；《长恨歌》与纯 MIDI 示范保留于示例列表）→ `parseNumberedScore`（`@vocalcut/core`）→ `compileArrangement`（48 kHz 整数采样与辅音抢拍，钢琴卷帘由 `piano-roll-window.ts` 执行滞回横向视口虚拟化与恒速网格合并）→ `arranger-audio.ts` 分段窗口合成（默认首窗 `8 s` 起播 + 后续 `<= 20 s` 窗、80 ms 余弦交叉淡入淡出接缝、跳过纯器乐/静音间奏窗、48 窗 / 360 s 上限的按窗哈希 LRU 缓存，以及任意 `[rangeStartSmp, rangeEndSmp)` 局部选区渲染与 `AbortController` 单飞取消）→ 舞台合成视频导出（默认「声形海报 `figura`」风格，经 `stage-figura.ts` / `stage-fx.ts` / `stage-scene.ts` / `stage-caption.ts` 以纯 Canvas 2D + 序列化 SVG 与固定导出色表保证预览与成片一致；桌面支持 FFmpeg MP4 / WebM，静态网页自动选用原生 WebM 与 WAV）。
5. **链路 E · 方言提取、降噪与双人声音迁移**：
   方言音频 → `SwiftF0` → 词条变调；降噪 → `DPDFNet`；双人迁移 → `M33VoiceMorphEngine` / `VoiceMorphBridge`（复用 `M27Bridge` 共享池，基于 33 维声道声源与 512 维音色向量平滑调制与跨人移植）。

## 4. 版本入口、静态网页、托管 AI 代理与免安装服务

- 单一开源标准版入口：`src/editions/public.ts`（`npm run dev` 5173 + `npm run server` 3001；静态构建 `npm run build` → `dist-public/`，同时部署至 GitHub Pages 与 `https://www.phonetictoolbox.com/voxfigura/app/`；本地引擎构建 `npm run build:engine` → `dist-public-engine/`）。默认进入首页，内置通用多格式「发音探索」工作区与发音卡工坊。
- **公网静态站托管 AI 代理与共享配额层（`server/hosted-ai.mjs` + `server/hosted-quota.mjs`）**：`server/hosted-ai.mjs` 部署于官网 Nginx `/voxfigura/app/api/ai/` 反代后（默认监听 `127.0.0.1:26763`）；`server/hosted-quota.mjs` 为 `server/proxy.mjs` 与 `server/hosted-ai.mjs` 共用的无状态内存配额模块（单 IP 每日限流、北京时间 00:00 重置、单 IP 最大并发 `3`、工具调用续轮令牌 TTL `2 min` 且最多 `5` 次续轮，仅在 `HOSTED_TRUST_PROXY=1` 时采信 `X-Real-Ip` / `X-Forwarded-For`），保护默认 DeepSeek 对话（默认 10 次/IP/日，经 `/api/ai/status` 与 `/api/ai/chat`）；用户自带 BYOK 密钥直通不扣减配额，单 IP 免费额度用尽后前端引导填写个人 API Key。
- **免安装桌面版入口（`server/portable.mjs` + `server/portable-cache.mjs`）**：由 Tauri 2 原生壳（`src-tauri/`）隐藏控制台拉起；按 `bundle-manifest.json` 监听固定回环端口（`26751`）并同时托管静态网页与 `/api/*` 代理；自动以 `ENGINE_PORT=0`、`VOCALCUT_CPU_ONLY=1`、`VOCALCUT_ENGINE_TOKEN`、`VOCALCUT_ENGINE_PARENT_PIPE=1` 启动包内嵌入式 Python 引擎，并设置 `VOCALCUT_ASR_CACHE_DIR` 保存用户按需下载的 SenseVoice-Small 权重。发音卡与剪辑媒体编码分别由 `server/card-encoding.mjs`、`server/studio-encoding.mjs` 提供。`server/portable-cache.mjs` 仅在便携态开放 `/api/portable/cache*`（非便携态返回 404），执行白名单清理、`.voxfigura-cache-root` 专属子目录保护与 `.lock` 持锁检测。
- 发音卡组件位于 `src/components/phonetic-card/`。桌面与本地代理端支持浏览器 PNG 与代理 FFmpeg 编码 MP4/GIF；静态网页端同时具备零后端纯浏览器动画编码器 `src/components/phonetic-card/card/browser-card-encoder.ts`（GIF89a 与 WebCodecs ISO-BMFF H.264/AAC MP4）。本地含演示音频时优先使用演示音频，云端构建或未随仓附带时回退 `public/prewarm/` 资源。
- 自定义工作区背景和应用图标按应用地址保存在浏览器 IndexedDB，上次选中项由本地偏好恢复。切回预设背景或默认图标后，已保存图片仍可在设置中选取。
- **用户词典持久备份（`server/user-data-store.mjs` + `src/data/user-lexicon-backup.ts`）**：浏览器存储按协议、主机与端口隔离，端口或地址变化后个人词典本、MCPDict 固定词典与自定义古音规则本会从当前源消失。前端在每次词典写入后防抖约 1.5 s，把书目元数据、各书词条、词典偏好与已存方言包推送到 `GET/PUT /api/user-data/lexicon`（清单）与 `GET/PUT /api/user-data/lexicon/book`（单书），启动时先读取备份再恢复缺失或更旧的书。服务端按书分文件原子写入（临时文件加 rename，保留 `.bak`），文件名取书 id 的 SHA-256 摘要，清单上限 16 MiB、单书上限 64 MiB，并要求 `X-VoxFigura-User-Data: 1` 请求头。合并规则为同 id 的 `updatedAt` 新者胜，空副本不覆盖非空副本，恢复不删除本地独有的书，无时间戳的旧书按词条合并。静态网页版与无该接口的服务静默跳过。

## 5. 目录与运行缓存边界

- `.cache/` **仅存放运行时按需缓存**：`.cache/ipa-neural-lite/`、`.cache/ipa-library-materials/`、`.cache/voice-morph/`、`.cache/ipa-references/`、`.cache/voqs-native/`、开发态临时引擎令牌 `.cache/local-engine.token` 与引擎日志。禁止在 `.cache/` 长期堆积历史构建备份或临时脚本；已通过审核的静态文档放入 `docs/`，设计文档归档于 `docs/specs/`。
- 外部基线目录 `D:\PhoneticToolbox\PhoneticToolbox_v3` 与 `F:\TensorTract3_Train` 为**绝对只读引用源**，任何脚本与服务禁止向其写入文件或字节码（Python 一律以 `-B` 启动）。

## 6. 环境变量总表

| 环境变量 | 适用模块 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `PORT` | `server/index.mjs` | `3001` | 开发态 Node 代理监听端口（免安装版固定 `26751`） |
| `HOST` | `server/proxy.mjs` | `127.0.0.1` | 代理监听地址；非回环绑定须同时设置 `VOCALCUT_ALLOW_NON_LOOPBACK=1` |
| `VOCALCUT_ALLOW_NON_LOOPBACK` | `server/proxy.mjs` | 未设置（禁用） | 设为 `1` 允许代理绑定非回环地址 |
| `VOCALCUT_PROXY_URL` | `vite.config.ts` | `http://127.0.0.1:3001` | 前端开发服务器 `/api` 反向代理目标 |
| `TENSORTRACT_API_URL` | `server/proxy.mjs` | `http://127.0.0.1:8765` | 代理转发本地 Python 推理引擎的基础地址 |
| `ENGINE_HOST` / `ENGINE_PORT` | `engine/server.py`、`server/portable.mjs` | `127.0.0.1` / `8765` | Python 引擎监听地址与端口；免安装版设为 `0` 分配动态端口 |
| `VOCALCUT_PYTHON` | `scripts/start-engine.mjs` | 未设置 | 最高优先级指定 `npm run engine` 所用 Python 解释器路径 |
| `VOCALCUT_ENGINE_TOKEN` | `scripts/start-engine.mjs`、`server/proxy.mjs`、`engine/server.py` | 开发态自动生成 | 引擎内部鉴权令牌（经 `X-VoxFigura-Engine-Token` 传递）；开发态未设置时自动写入 `.cache/local-engine.token`（`0o600`，退出自动清理） |
| `VOCALCUT_ENGINE_LOCK_TIMEOUT_S` | `engine/dense_channel.py` | `30.0` | 按说话人获取 VTL 引擎锁的最大等待秒数，超时返回 HTTP `503` `engine_busy` |
| `VOCALCUT_ENGINE_PARENT_PIPE` | `server/portable.mjs`、`engine/server.py` | 未设置（便携态 `1`） | 启用后监听父进程 stdin 管道，父进程关闭时自动终止引擎 |
| `VOCALCUT_CPU_ONLY` | `server/portable.mjs`、`engine/` | 未设置（便携态 `1`） | 强制纯 CPU ONNX Runtime 推理 |
| `VOCALCUT_DISABLE_LOCAL_ASR` | `engine/server.py` | 未设置（本地 ASR 路由启用） | 直接启动引擎时设为 `1` 可关闭本地 SenseVoice-Small 转写与下载路由 |
| `VOCALCUT_USER_DATA_DIR` | `server/user-data-store.mjs`、`server/portable.mjs` | 开发态 `.cache/user-data/`，便携态 `%LOCALAPPDATA%/VoxFigura/UserData` | 用户词典持久备份根目录（实际写入其下 `lexicon/`），不随版本缓存清理 |
| `VOCALCUT_ASR_CACHE_DIR` | `engine/asr_models.py`、`server/portable.mjs` | 开发态 `.cache/asr/`，便携态 `%LOCALAPPDATA%/VoxFigura/ASR` | 指定用户下载权重的缓存根目录 |
| `VOCALCUT_ASR_DOWNLOAD_HOST` / `VOCALCUT_ASR_MODEL_DIR` | `engine/asr_install.py`、`engine/speech_to_text.py` | 自动选源 / 使用缓存目录 | 引擎可指定下载源或已有的 SenseVoice-Small ONNX 权重与词表目录 |
| `VOCALCUT_FFMPEG` | `server/{portable,card-encoding,studio-encoding}.mjs`、`engine/` | 系统 `ffmpeg` | 指定锁定的 FFmpeg 可执行文件路径 |
| `VOCALCUT_PORTABLE` / `VOCALCUT_PORTABLE_ROOT` / `VOCALCUT_PORTABLE_ACTIVE` / `VOCALCUT_LAUNCHER_CONFIG` | `src-tauri/`、`server/portable.mjs`、`server/portable-cache.mjs` | 便携态自动注入 | 标识便携模式、用户缓存根目录、活动版本目录与启动器配置文件路径 |
| `VOXFIGURA_UPDATE_URL` / `VOXFIGURA_ANNOUNCEMENTS_URL` | `server/proxy.mjs` | 官方 HTTPS `latest.json` / `announcements.json` | 覆盖更新或公告清单 URL（仅接受白名单域名的 HTTPS 地址） |
| `DEEPSEEK_API_KEY` / `HOSTED_LLM_BASE_URL` / `HOSTED_LLM_MODEL` | `server/proxy.mjs`、`server/hosted-ai.mjs` | DeepSeek / `deepseek-flash` | 托管默认 DeepSeek 密钥与模型锁定配置（仅服务端环境变量注入，不进入前端） |
| `HOSTED_AI_DAILY_LIMIT` | `server/hosted-quota.mjs` | `10` | 官网免登录体验单 IP 每日限额（北京时间 00:00 重置；用户自带 BYOK 密钥不受限） |
| `HOSTED_TRUST_PROXY` / `HOSTED_ORIGINS` | `server/hosted-quota.mjs`、`server/hosted-ai.mjs` | 未设置 / 官方静态站白名单 | 设为 `1` 时信任反代传入的 `X-Real-Ip` / `X-Forwarded-For` 解析客户端 IP；`HOSTED_ORIGINS` 指定公网托管允许的前端 Origin 白名单 |
