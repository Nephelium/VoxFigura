# VoxFigura 工程与代码规范（CODING_STANDARDS）

> 文档版本：1.4 · 2026-12-07（v1.0.1）
> 配合 [AGENTS.md](../AGENTS.md)、[ARCHITECTURE.md](./ARCHITECTURE.md) 与 [02-ui-spec.md](./specs/02-ui-spec.md) 共同生效

## 1. 模型官方命名铁律

1. 代码注释、文档、界面文案、错误提示、类型定义与接口说明中，**一律使用 VoxFigura Core 1.0.0（M33）官方模型名**：
   - `Vox2Tract-Lite`（M33 Student XL；取代旧称 `Stage 4` / `BrowserLightM27Inverter`）
   - `Tract2Vox-Lite`（**仅允许 V5-Hybrid-TD-FIR 24 kHz Conformer-Vocos + TD-FIR 构型**；已彻底移除废弃的 V6 HiFiGAN，取代旧称 `Stage 5` / `ConditionalHiFiGenerator27`）
   - `IPA2Tract-Lite`（M33 v4；取代旧称 `KF2Tract` / `KF2Tract27`）
   - `Tract2Area-Proxy`（M33 v2；取代旧称 `TubeAreaProxy27`）
   - `Vox2Spk-Lite`（Vox2Spk-v3.1；取代旧称 `BrowserLightSpeakerEncoder`）
   - `Text2Prosody-Lite`（M33 v3，8 语种含 `LANG_IPA` 与长音对比）
   - `Vox2Align-Lite v2`（M33 252 音标集严式对齐）
2. 例外仅限上游序列化兼容键或兼容路由（如 `m27_50hz_pa` 兼容投影、`/models/kf2tract`）或学术历史综述。新增代码中严禁使用 `Stage 4`、`Stage 5` 或恢复 V6 HiFiGAN 称呼模型。

## 2. 单位、时间轴与区间铁律

1. **48 kHz 整数采样与半开区间**：全部时间轴编辑与调度使用 `SAMPLE_RATE_HZ = 48000` 整数采样和 `[start_smp, end_smp)`。字段命名必须带单位后缀（`_smp`, `_ms`, `_st`, `_hz`, `_pa`, `_cm`）。
2. **气压单位隔离**：UI、前端状态、核心库、Model Adapters、HTTP JSON 请求与响应中气压一律使用帕斯卡 `Pa`（`0..1600 Pa`）。仅在 Python `engine/` 与 VTL 原生 DLL / M27 契约的边界换算 `dPa = pa * 10`，**禁止**在 `packages/` 或前端层执行 `* 10` 换算。
3. **帧率与时间对齐**：模型控制轨为 `50 Hz`（20 ms/帧，帧中心 `(k + 0.5) / 50` s）；VTL 物理控制为 `200 Hz`（5 ms/帧 = `240` 采样 @ 48 kHz）；前后端对 50 Hz 动画帧索引统一按帧中心 `t * 50 - 0.5` 取样，不得引入 10 ms 半帧偏差。

## 3. 越界即拒绝（Zero Silent Clamping）

1. 所有用户可输入或外部传入的参数进入归一化（`normalize_m27`）、神经网络或 VTL 原生层前，必须通过集中校验器校验：
   - 后端统一使用 `engine/validation.py`（`validate_m27_pa`、`validate_tract19_array`、`validate_glottis_array`、`validate_scalar_range`）。
   - 前端与内核统一使用 `packages/core-ts` 的 `assertInRange` / `outOfRange`。
2. 必须同时检查：`type(v) is not bool`、`isfinite(v)`（拦截 `NaN` / `Inf`）以及上下限范围。
3. 越界一律返回标准契约 `{ ok: false, error: { code: 'out_of_range', field, value, allowed: { min, max, unit }, hint } }` 与 HTTP `400`。前端 Adapter（`M27Adapter`、`VocalEngineTransport`）必须原样透传 `out_of_range` 与 `allowed`，禁止压平为 `validation_error`。

## 4. 引擎并发、锁边界与 VTL 作用域租借

1. **VTL 原生引擎租借**：任何需要调用 `VocalTractLab` 原生几何或声道的对象，必须通过 `with DENSE_MANAGER.lease(speaker, manual_root=..., section_count=...):` 获取，严禁在业务代码直接持有 `eng` 后修改 `manual_root` 或 `section_count` 而不复位。
2. **共享缓存线程安全**：跨请求缓存在按说话人加锁的前提下独立持有（如 `_resonance_caches[speaker]`），缓存键必须包含完整几何上下文 `(speaker, section_count, manual_root, pose)`。
3. **细粒度锁与共享模型池**：I/O 解码、音频重采样不得持推理锁；反演锁与声码器锁分离；`VoiceMorphBridge` 必须复用 `M27Bridge` 共享的 `VoiceMorphEngine`；`Tract2Vox-Lite` 模型按设备字典缓存，避免 CUDA/CPU 单槽互踢。
4. **HTTP、代理防线与托管配额隔离**：Python 服务绑定 socket 超时（`200 s`）、限制请求体上限（`64 MiB`）、静默处理空闲保活断连异常、CORS 限制为回环来源。Node 代理默认转发超时 `120 s`（`/api/m27/reconstruct` 为 `185 s`），对全部 `/api/(vtl|m27|models)/*` 透传 `AbortController` 并限制 `64 MiB` 包体；默认托管大模型与知乎免登录配额由 `server/hosted-quota.mjs` 统一执行单 IP 每日限流、并发与续轮令牌守卫，托管密钥仅存服务端环境变量、严禁下发前端或写入日志，用户自带 BYOK 请求头不扣减托管配额且全程零落盘。

## 5. 前端异步安全、资源回收与 G2P/简谱约定

1. **防竞态与取消链**：所有会触发状态写回的 `fetch` 必须绑定 `AbortController` 与 `AbortSignal.timeout(...)`；有顺序依赖的操作使用单调递增序列号或单飞复用；组件 `onBeforeUnmount` 必须递增序列号、中止在途请求并释放资源。
2. **WebGL 与媒体回收**：异步 `mountVocalTract` 返回后必须复检 `disposed`，若已卸载立即 `destroy()`；`sessionMedia` 在素材移除或工程切换时必须调用 `URL.revokeObjectURL` 并清除引用。
3. **音频解析禁止硬编码偏移**：解析 WAV 时按 RIFF 子块（`fmt ` / `data`）遍历定位，或直接读取接口返回 `sample_count` / `duration_s`。
4. **命令总线、静态子路径与网页守卫约定**：
   - `applyJsonPatch`（`packages/core-ts/src/command-bus.ts`）必须拒绝 `__proto__`、`constructor`、`prototype` 键路径与越界/非整数数组下标；
   - 所有指向 `public/` 与 `/api/` 的前端资源请求均须经 `publicAssetUrl()`（或 `import.meta.env.BASE_URL`）解析，确保子路径部署（`/VoxFigura/`、`/voxfigura/app/`）零 404；
   - 依赖本地代理/FFmpeg 编码的模块（DeepSeek ASR、AI 对话代理、剪辑台 FFmpeg 转码与 FLAC/MP3 音频转码）必须在入口加 `__APP_STATIC_WEB__` 守卫，静态网页版提供清晰提示或自动选用浏览器原生编码路径（发音卡工坊与剪辑台均通过 `src/utils/browser-mp4-encoder.ts` 支持零后端 WebCodecs MP4，同时保留浏览器 WebM 与 WAV 导出）。
5. **通用简谱与音标切分**：
   - 简谱支持通用键盘记号（`1-7`、`0` 休止、`'`/`+` 高八度、`,`/`-` 低八度、`/`/`_` 减时、`.` 附点、`*`/独立 `-` 增时、`(3//5//)` 多音连奏、`p/pp/ppp/f/ff/fff` 及 `(1p23)ff`），序列化优先输出标准时值符号与无竖线连奏括号，从语音导入时量化至 1/4 拍网格（非标准时值最多保留 2 位小数）。
   - IPA 音标切分（`splitPhoneNotation`）仅合并双字符塞擦音对，不将双元音强行合并为单符号；录音构型查表在别名与剥离附加符回退时不泄露 PTB 工厂非默认 `tongue_shape`/`lip_shape` 通道。
   - **塞擦音等价保护规则**：同调音部位的塞擦音记写变体（含 `dʑ ≡ ȡʑ ≡ ʥ`、`tɕ ≡ ȶɕ ≡ ʨ`、`tʂ ≡ ʈʂ ≡ ꭧ`、`dʐ ≡ ɖʐ ≡ ꭦ`、`pf ≡ p̪f`、`b̪v ≡ bv`、`t̪θ ≡ tθ`、`d̪ð ≡ dð`、`ɡɣ ≡ gɣ`、连字符/去连字符、单侧/双侧附加位标如 `t̪s̪ ≡ t̪s ≡ ts̪`，以及对应带气/紧喉/清浊变体）在特征提取、构型查表、动态模板、参考库匹配、对齐词表与声道合成中保持唯一真源规范化等价（Python 侧 `kf_ipa_synth.phonetics.canonicalize_affricate_ipa`、TS 侧 `src/data/ipa-segments.ts` `canonicalizeAffricateIpa`），同时保留用户标注界面上的原始拼写。
6. **长曲编曲窗口化合成与钢琴卷帘虚拟化（`src/components/studio/`）**：
   - 长曲人声合成须经 `arranger-audio.ts` 分段重叠窗口（默认首窗 `8 s` 起播 + 后续 `<= 20 s` 窗，内部接缝采用 80 ms 余弦交叉淡入淡出 `applyRaisedCosineTaper`）与有界窗口级 LRU 缓存（`computeArrangementWindowKey`，上限 48 窗 / 360 s 采样），由 `windowHasVoiceContent` 跳过纯器乐或静音间奏窗，并支持任意 `[rangeStartSmp, rangeEndSmp)` 局部选区渲染，严禁为单音符微调或短选区试听触发全曲重算。
   - 长曲钢琴卷帘与曲线渲染须经 `piano-roll-window.ts` 滞回横向渲染窗口（`computeHorizontalRenderWindow`）、恒速网格合并（`coalesceGridSections`）与二分切片（`sliceSortedBySampleRange`），禁止全量挂载长曲 DOM。
7. **剪辑画面 Canvas 2D / SVG 预览与导出同源约束**：
   - 画面视觉风格（默认 `figura`「声形海报」及其他 `StageLookId`）须由 `stage-scene.ts`、`stage-figura.ts`、`stage-fx.ts`、`stage-caption.ts` 使用纯 Canvas 2D 与序列化 SVG 统一渲染，使用固定导出色表（不跟随 UI 皮肤 token）并在绘制前经 `ensureStageFontsReady` 显式触发字体加载，确保监控预览与 MP4/WebM 导出画面一致。
   - 未获再分发许可的商业字体（如方正清刻本悦宋）仅允许作为用户本机优先回退栈声明（如 `LYRIC_FONT_STACK`），严禁入仓或随包分发，必须稳定回退至随包思源宋体（`VC Noto Serif SC`）。

## 6. 界面与代码质量守则

### 6.1 界面实现（以 [AGENTS.md §5](../AGENTS.md) 为准）

- **零 UI Emoji 与界面库禁用**：严禁引入 Element Plus / Ant Design Vue / Naive UI；严禁出现任何 UI Emoji 装饰（如 `⏸`），静音统一使用 `'sil'` 或空文本；乐理记号 `♯` `♭` 属于文本允许使用。
- **真源与必须复用件**：样式真源顺序为 `src/styles/tokens.css` > `src/styles/base.css` > `src/components/common/` > `docs/specs/02-ui-spec.md`。动手前先检索已有共享实现：
  - 图标统一使用 `IconSvg`，禁止内联 SVG 路径与图标字体；
  - 下拉统一使用 `CustomSelect` 或 `.vc-sel` / `.vc-sel-btn` / `.vc-sel-opt`（浮层 `#vcSelectMenu`），禁止新增原生 `<select>`；
  - 滑杆用 `CompactSlider`，分栏用 `SplitPane`；
  - 按钮用 `.btn` 及变体 `primary / success / danger / active / icon-only / sm / xs`，禁止新建 `*-btn` 视觉类；
  - 分段用 `.seg` / `.seg.control-seg`，输入用 `.inp`，面板用 `.panel` + `.p-head` + `.p-body`，数据展示用 `.mini-tbl` / `.metric-chip`，模态用 `.export-modal-mask` + `.export-modal-card`（`var(--overlay)`、`var(--z-modal)`）。
- **颜色、尺寸与皮肤约束**：
  - 新增或修改的 UI 壳层样式中禁止出现 `#hex`、`rgb()`、`rgba()`、`hsl()` 字面量，一律使用 `var(--token)`；透明度使用 `color-mix(in srgb, var(--accent) 20%, transparent)`；仅 Canvas 2D / SVG 成片画面渲染器（`stage-figura.ts`、`stage-fx.ts`、`stage-caption.ts`）可使用独立固定导出色表；
  - 禁止新增 `var(--x, #fallback)` 硬编码回退色，禁止在组件内重定义 `--text`、`--accent` 等全局 token；
  - 圆角、阴影、动效、层级分别复用 `--r-*`、`--panel-shadow / --ctrl-shadow / --ctrl-inset`、`--dur-fast / --dur-med / --ease-out-expo`、`--z-*`；
  - 首次启动默认外观真源为 `src/styles/skin-registry.ts`（`light` + `neumorphism` + `radar` 叠色套印 + `original` 原始配色；共 8 套皮肤、12 档背景）；新界面按 `2560×1600` 桌面基准设计，须在默认（`neumorphism`）、`glass`、`brutal` 三种皮肤及明暗双主题下复核。存量偏离不顺手大改，触及相关文件时只迁移改动区块。
- **交付前界面自检（PowerShell，仅检查本次改动，UI 壳层新增命中须清零，Canvas 成片导出色表等合理例外须逐条说明）**：
  - `git diff -U0 -- src | Select-String '^\+' | Select-String '#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\('`
  - `git diff -U0 -- src | Select-String '^\+' | Select-String '<select\b|z-index:\s*\d'`
  - `git diff -U0 -- src | Select-String '^\+' | Select-String 'class="[^"]*-btn\b'`

### 6.2 代码质量与变更验证基线

- **超大文件治理边界**：新编写的 TS/Python 模块单个功能函数保持单一职责、浅层嵌套；对现存 >1000 行的 Vue 单文件组件，新增独立逻辑优先抽入 `.ts` composable 或纯函数工具模块，不继续膨胀单文件。
- **变更验证基线**：任何实质改动交付前，必须实跑并通过 `npm run typecheck`、`npm test`、`npm run check:i18n`、Python `unittest`（`python -B -m unittest discover -s engine/tests`），以及标准版构建 `npm run build`、`npm run build:engine`（均须各自通过 `scripts/check-edition.mjs` 与 `scripts/check-i18n.mjs --build` 检查）与 `npm run check:publish-guard`。

### 6.3 多语言与术语一致性守则（`zh-CN` / `en` / `ja`）

- **全量同步外置**：面向用户的文本（Vue 组件、TS 业务提示、Canvas/SVG 导出画布、官网与致谢页、桌面启动页与文档说明）必须统一外置到对应语言表（`src/i18n/locales/{zh-CN,en,ja}/*.ts` 与 `website/editions/locales/{zh-CN,en,ja}.json`），同一 PR / 提交内原子补齐三语，禁止仅写中文。
- **术语真源与语料边界**：所有语音学与产品核心术语以 [docs/i18n-glossary.md](./i18n-glossary.md) 为真源；IPA / extIPA / VoQS 符号与标记语法、官方模型名、物理单位、参数代号与回归测试样句原样保留不译；诗词、方言、历史音系等语言学研究语料保留原文与原标音，仅翻译界面框架与学术注释。
- **整句参数化与布局弹性**：禁止拼接语言碎片（须使用带 `{param}` 变量的完整句键以兼容英语与日语语序差异）；英文/日文标签长度通常为中文的 1.4–2.2 倍，新增按钮、导航、表格与弹窗必须在 `2560×1600` 基准及窄屏下验证不截断、不重叠。
