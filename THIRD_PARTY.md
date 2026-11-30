# 第三方组件与素材声明（THIRD_PARTY）

| 名称 | 版本 / 来源 | 许可协议 | 用途 | 备注 |
| --- | --- | --- | --- | --- |
| VocalTractLab 2.4 (`VocalTractLabApi.dll`, `VocalTractLabAnalysis.dll`, `geometry_p2.dll`, `*.speaker`) | `vocaltractlab.de` / PhoneticToolbox v3 | GPL-3.0-or-later | 声道几何求解、面积函数与 48 kHz 物理声学合成 | 核心物理引擎 |
| VocalTractLab 2.4 Wasm / PhoneticToolbox m10/r21 | [PhoneticToolbox 网页运行包](https://www.phonetictoolbox.com/app/vocal-wasm/vocal-runtime.zip)，Emscripten 4.0.9 | GPL-3.0-or-later | 浏览器声道几何、声学与 48 kHz 物理合成 | 构建核验运行包摘要，网页同时提供 `vocal-wasm/corresponding-source.zip`，仓库随附[对应源码](packages/model-adapters/src/browser-vtl-assets/corresponding-source.zip)，含 VTL 原始源码、PTB 补丁、构建脚本和许可 |
| Pyodide、CPython、NumPy、SciPy、OpenBLAS | [Pyodide 0.29.3](https://github.com/pyodide/pyodide/tree/0.29.3)，CPython 3.13.2，NumPy 2.2.5，SciPy 1.14.1，OpenBLAS 0.3.26 | MPL-2.0（Pyodide）、PSF（CPython）、BSD-3-Clause 及各组件附带声明（NumPy / SciPy / OpenBLAS） | 浏览器 Python 和 VTL 计算依赖 | 网页构建按[资源锁](scripts/browser-vtl-runtime.ts)核验官方发布字节，并附 Pyodide、CPython、OpenBLAS 许可，NumPy 和 SciPy 声明保留于原始 wheel 内 |
| Three.js & OrbitControls (`vendor/three.module.js`, `vendor/OrbitControls.js`) | Three.js (MIT) | MIT | 3D 声道模型渲染与交互相机 | 随 `vocal-tract-view` 独立打包 |
| MediaPipe Canonical Face Model | [MediaPipe v0.10.14](https://github.com/google-ai-edge/mediapipe/blob/v0.10.14/mediapipe/modules/face_geometry/data/canonical_face_model.obj) | [Apache-2.0](public/mediapipe-0.10.14/LICENSE) | 三维人头的标准脸几何与三角拓扑 | 原始 OBJ 随本地摄像头资源分发 |
| MediaPipe Tasks Vision / Face Landmarker | [SDK v0.10.14](https://github.com/google-ai-edge/mediapipe/tree/v0.10.14) / [float16/1 模型包](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task) | SDK 为 Apache-2.0；[Face Mesh V2 模型卡](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20MediaPipe%20Face%20Mesh%20V2.pdf)标注 Apache-2.0，完整 task 包许可范围待核实 | 摄像头面部追踪 | 本地模型 SHA-256 为 `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff` |
| Vue 3 / Vite / TypeScript / Vitest | npm 开源依赖 | MIT / BSD-2-Clause | 前端运行、构建与测试 | Vue 用于前端运行，其余为开发构建或测试工具（Node 代理使用原生 `--env-file`，原未用依赖 `dotenv` 已移除） |
| Apache ECharts | [上游工程](https://github.com/apache/echarts) | [Apache-2.0，含第三方声明](https://github.com/apache/echarts/blob/master/LICENSE) | 工作台图表 | 随前端构建使用 |
| faster-whisper / CTranslate2 | [faster-whisper](https://github.com/SYSTRAN/faster-whisper) / [CTranslate2](https://github.com/OpenNMT/CTranslate2) | MIT；模型及其他依赖分别适用其上游条款 | 仅开发态可选本地 Whisper 转写（不入 Windows 免安装/安装包） | 开发态按需安装，模型来源及固定版本见 `engine/asr_models.py`；Windows 发包严禁装入其权重、下载入口及专用 PyAV 解码依赖 |
| SwiftF0 | [0.3.0](https://github.com/lars76/swift-f0) | [MIT](public/licenses/swift-f0-mit.txt) | 网页和桌面端方言采录基频提取 | 共用锁定权重 |
| ONNX Runtime Web | [1.22.0](https://github.com/microsoft/onnxruntime/tree/v1.22.0) | [MIT](public/licenses/onnxruntime-web-mit.txt)、[第三方声明](public/licenses/onnxruntime-web-third-party-notices.txt) | 浏览器端 WASM 推理 | npm 锁定版本 |
| DPDFNet2 | [上游工程](https://github.com/ceva-ip/DPDFNet) | Apache-2.0 | 可选本地语音降噪 | 通过 PhoneticToolbox 的推理接口和本地模型使用 |
| KaTeX | 0.19.1，[上游项目](https://github.com/KaTeX/KaTeX) | MIT | 知乎摘录与刘看山对话的公式排版 | 参赛版依赖 |
| Doulos SIL (`DoulosSIL-Regular.ttf`) | SIL International (`Doulos-OFL.txt`) | SIL OFL 1.1 | IPA 国际音标排版 | 保留 OFL 许可文件 |
| PTBIPAPlus (`PTBIPAPlus-Regular.ttf`) | PhoneticToolbox (`OFL-PTBIPAPlus.txt`) | SIL OFL 1.1 | IPA / extIPA / VoQS 扩展音标显示 | 保留 OFL 许可文件 |
| JetBrains Mono (`JetBrainsMono-Regular.woff2`) | JetBrains (`JetBrainsMono-OFL.txt`) | SIL OFL 1.1 | 时间码、采样号与参数等宽数字显示 | 保留 OFL 许可文件 |
| midi-file | 1.2.4，Carter Thaxton | MIT | 读取 Standard MIDI File | [源码与许可](https://github.com/carter-thaxton/midi-file) |
| fflate | 0.8.2，Arjun Barrett | MIT | 分轨音频 ZIP 导出 | [源码与许可](https://github.com/101arrowz/fflate) |
| CMUdict (`cmudict.dict`) | Carnegie Mellon University Speech Group | BSD-2-Clause | 英语音素转 IPA 词典 | 随 `public/vocal-tract/assets/` 分发 |
| Salamander Grand Piano v3 | Alexander Holm，[上游录音](https://github.com/sfzinstruments/SalamanderGrandPiano/tree/3382bf9496bba2486f5ab0de55a264d1dfc38404) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Yamaha C5 钢琴试听 | 两层键击交叉混合、动态琴槌滤波、释键共鸣与立体声厅堂混响 |
| The Synthesis ToolKit in C++ | Perry R. Cook、Gary P. Scavone，[上游实现](https://github.com/thestk/stk/tree/6aacd357d76250bb7da2b1ddf675651828784bbc) | [STK 授权文本](public/licenses/stk.txt) | 笛子、洞箫、小提琴、二胡、古筝、琵琶、吉他 | TypeScript 重构三阶分数延迟波导、精确闭环相位补偿、竹笛非线性笛膜、二胡蟒皮模态、Cremona 提琴模态及交换双极化色散弦模型 |
| Japanese MFA Dictionary v3 (`ja-mfa-v3/*`) | [Japanese MFA dictionary v3.0.0](https://github.com/MontrealCorpusTools/mfa-models/releases/tag/dictionary-japanese_mfa-v3.0.0) / PhoneticToolbox v3 子集 | CC BY 4.0 | 日语假名切分与发音查询 | 纯假名筛选分片；源地址、SHA-256 与修改说明见 `public/vocal-tract/assets/ja-mfa-v3/manifest.json` |
| Japanese Pitch-Accent Compact Dictionary (`ja-accent-v1/*`) | Open JTalk / NAIST-JDIC 只读精简抽取（408,422 词条） | [Modified BSD License](public/licenses/naist-jdic.txt) | 日语汉字/假名离线东京高低音调标注与 F0 轮廓生成 | 16 个 `.tsv.gz` 分片共 2.34 MB，源 `sys.dic` SHA-256 与各分片校验见 `public/vocal-tract/assets/ja-accent-v1/manifest.json` |
| Rime Cantonese 粤拼词库子集 (`yue-jyutping-v1/*`) | [rime/rime-cantonese](https://github.com/rime/rime-cantonese) v2026.08.10（`@CanCLID` 粤语计算语言学基础建设组），仅提取 `jyut6ping3.chars.dict.yaml` 与 `jyut6ping3.words.dict.yaml`（严格排除 ODbL 的 `jyut6ping3.maps`） | [CC BY 4.0](public/licenses/rime-cantonese-cc-by-4.0.txt) | 粤语汉字频率排序粤拼读音与多音词消歧（31,952 条多音词） | 经压缩重组为 `chars.tsv.gz` 与 `words.tsv.gz`（共 453 KB），源文件 SHA-256 与修改说明见 `public/vocal-tract/assets/yue-jyutping-v1/manifest.json` |
| Unicode Unihan Database (`kCantonese` & `Unihan_Variants`) | [Unicode Consortium Unihan](https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip) | [Unicode License V3](public/licenses/unicode-license-v3.txt) | 补充粤语简繁体全字符集读音（合并后共 32,694 汉字）与简繁变体映射 | 与 Rime Cantonese 组合构建离线粤语窄式 IPA 查表，许可全文随包附于 `public/licenses/unicode-license-v3.txt` |
| Mandarin MFA pronunciation dictionaries | [中国普通话 v3.0.0](https://mfa-models.readthedocs.io/en/latest/dictionary/Mandarin/Mandarin%20(China)%20MFA%20dictionary%20v3_0_0.html) / [普通话 v2.0.0a](https://mfa-models.readthedocs.io/en/latest/dictionary/Mandarin/Mandarin%20MFA%20dictionary%20v2_0_0a.html) | CC BY 4.0 | 引擎普通话文字转音素与对齐 | 本地两个词典的 SHA-256 与相应上游发行文件一致 |
| TIMIT pronunciation dictionary | [TIMIT LDC93S1](https://catalog.ldc.upenn.edu/LDC93S1) | 非开放 LDC 协议（禁止未经授权再分发原始语料或词典） | 仅训练阶段研究语料背景 | 已从 Git 仓库与 Windows 免安装包严格排除 `TIMITDIC.TXT`；运行时英语词典及对齐统一使用 BSD-2-Clause 的 `CMUdict` |
| IPA / extIPA / VoQS 数据目录 | IPA Chart 2026 / extIPA 2025 / Ball et al. (2018) / Zenodo 10206204 | 按各来源分别标注：IPA 图表 CC BY-SA 4.0，extIPA 图表 CC BY-SA 3.0，VoQS 中文译表 CC BY 4.0；论文版权另计 | 655 入口音标目录与双语释义 | 详见 `public/data/ipa-plus-catalog.json` 内 `sources` 字段；上游原图是否随包分发以各来源说明为准 |
| 刘看山官方动态 GIF 与三视图 | 知乎黑客松 S3 官方素材包 | 赛事限定非商用展示许可 | 知乎发音探索实验室陪伴与舞台立绘 | 仅限参赛作品展示 |
| TensorTract3 (`F:\TensorTract3_Train`) | Krug et al. (2026) 架构衍生自训模型 | 仅作后端只读推理接口对接 | `Vox2Tract-Lite` 27 维声道反演与 `Tract2Vox-Lite` 神经重合成 | 不随仓库分发 1.18 GB WavLM 底座 |
| Vox2Align-Lite v2 | 井井提供的 TensorTract3 正式 FP16、20,000 步导出及 v2 SDK | 用户授权本地集成。上游未附模型单独的公开分发许可证 | 普通话和英语原文引导对齐 | 权重、SDK 来源和词表 SHA-256 见 `engine/model_bundle/models/manifest.json` |
| Pillow | 12.1.1，[PyPI CPython 3.11 Windows x86-64 wheel](https://pypi.org/project/pillow/12.1.1/#pillow-12.1.1-cp311-cp311-win_amd64.whl) | MIT-CMU | 国际音标资源包的声带视频离屏绘图 | 本地引擎依赖。保留 wheel 的原始许可及附带组件声明 |
| FFmpeg (`imageio-ffmpeg`) | 0.8.1 wheel 内置构建，[imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg) / [FFmpeg](https://ffmpeg.org/) | LGPL-2.1-or-later / GPL（依上游构建配置） | Windows 免安装包本地音视频编码 | 随包附 `licenses/imageio-ffmpeg/` 许可文本；公开发布二进制须按对应 GPL/LGPL 条款提供源码获取方式 |
| 7-Zip (`7zr.exe`) | 26.06，[ip7z/7zip](https://github.com/ip7z/7zip) | LGPL-2.1-or-later（及 LZMA SDK Public Domain） | Windows 单文件免安装启动壳自解压归档 | 构建校验 SHA-256 锁定于 `scripts/portable/inputs.lock.json` |

界面可选 Noto Sans SC、Noto Serif SC、Inter 和 Lora，均来自 [Google Fonts](https://github.com/google/fonts/tree/main/ofl)，随包提供 WOFF2 格式及各字体原始 OFL 1.1 许可（public/fonts/*-OFL.txt）。
