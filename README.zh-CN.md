<div align="center">

<img src="./public/app-icon.png" alt="VoxFigura Logo" width="88" height="88" />

# VoxFigura

[English](./README.md) | **简体中文** | [日本語](./README.ja.md)

**物理声道驱动的实验语音学、发音标注、声道重建与声乐编曲工作台**

<br/>

<a href="https://www.phonetictoolbox.com/voxfigura/"><img src="https://img.shields.io/badge/%E9%A1%B9%E7%9B%AE%E5%AE%98%E7%BD%91_%C2%B7_%E5%A3%B0%E5%BD%A2%E6%BC%94%E7%A4%BA_(%E5%9B%BD%E5%86%85%E9%AB%98%E9%80%9F)-d94326?style=for-the-badge&logo=googlechrome&logoColor=white" height="36" alt="项目官网（国内高速）"/></a>&nbsp;
<a href="https://www.phonetictoolbox.com/voxfigura/app/"><img src="https://img.shields.io/badge/%E7%AB%8B%E5%8D%B3%E4%BD%93%E9%AA%8C%E5%9C%A8%E7%BA%BF%E5%B7%A5%E4%BD%9C%E5%8F%B0_(%E5%9B%BD%E5%86%85%E9%95%9C%E5%83%8F)-059669?style=for-the-badge&logo=vercel&logoColor=white" height="36" alt="立即体验在线工作台（国内镜像）"/></a>&nbsp;
<a href="https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-public-1.2.1-win-x64-cpu-api-local.exe"><img src="https://img.shields.io/badge/Windows_%E5%8D%95%E6%96%87%E4%BB%B6%E6%A1%8C%E9%9D%A2%E7%89%88_v1.2.1-1d4ed8?style=for-the-badge&logo=windows&logoColor=white" height="36" alt="Windows 单文件桌面版 v1.2.1 下载"/></a>&nbsp;
<a href="https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-android-1.2.1-offlineFull-release.apk"><img src="https://img.shields.io/badge/Android_%E7%A6%BB%E7%BA%BF%E5%AE%A2%E6%88%B7%E7%AB%AF_v1.2.1-0f766e?style=for-the-badge&logo=android&logoColor=white" height="36" alt="Android 离线客户端 v1.2.1 下载"/></a>&nbsp;
<a href="https://nephelium.github.io/VoxFigura/"><img src="https://img.shields.io/badge/GitHub_Pages_%E5%AE%98%E7%BD%91%E9%95%9C%E5%83%8F-4f46e5?style=for-the-badge&logo=github&logoColor=white" height="36" alt="GitHub Pages 官网镜像"/></a>

<br/><br/>

[![Version](https://img.shields.io/badge/version-v1.2.1-2563eb.svg)](https://github.com/Nephelium/VoxFigura)
[![Languages](https://img.shields.io/badge/i18n-zh--CN%20%7C%20en%20%7C%20ja-0ea5e9.svg)](./docs/i18n-glossary.md)
[![Project Home](https://img.shields.io/badge/Project%20Site-phonetictoolbox.com%2Fvoxfigura-d94326.svg)](https://www.phonetictoolbox.com/voxfigura/)
[![Web App Mirror](https://img.shields.io/badge/Live%20Web%20App-CN%20Mirror-10b981.svg)](https://www.phonetictoolbox.com/voxfigura/app/)
[![GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-Web%20App-6366f1.svg)](https://nephelium.github.io/VoxFigura/app/)
[![License: GPL v3](https://img.shields.io/badge/License-GPL--3.0--or--later-10b981.svg)](./LICENSE)
[![Frontend](https://img.shields.io/badge/Frontend-Vue%203%20%2B%20TypeScript%20%2B%20Three.js-42b883.svg)](./package.json)
[![Inference](https://img.shields.io/badge/Inference-Pure%20ONNX%20Runtime%20CPU%20%2B%20WASM-0284c7.svg)](#voxfigura-core-23-m33-端侧九模纯-onnx-体系)
[![Desktop](https://img.shields.io/badge/Windows%20x64-Tauri%202%20Portable-1d4ed8.svg)](#方式一windows-x64-单文件免安装桌面版v121)
[![Android](https://img.shields.io/badge/Android%208.0%2B-APK%20v1.2.1-0f766e.svg)](https://github.com/Nephelium/VoxFigura-Android/releases)

[项目官网（国内高速）](https://www.phonetictoolbox.com/voxfigura/) · [在线工作台（国内镜像）](https://www.phonetictoolbox.com/voxfigura/app/) · [致谢与文献](https://www.phonetictoolbox.com/voxfigura/credits/) · [GitHub Pages 官网](https://nephelium.github.io/VoxFigura/) · [GitHub Pages 工作台](https://nephelium.github.io/VoxFigura/app/) · [发音探索与使用说明](#发音探索文献阅读器与互动使用说明) · [九大科研创作模块](#九大核心模块详解与界面预览) · [M33 九模体系](#voxfigura-core-23-m33-端侧九模纯-onnx-体系) · [工程架构与模块文档](#工程架构与模块文档索引) · [快速开始与多端部署](#快速开始与多端部署)

</div>

---

**VoxFigura** 是一款面向语言学与实验语音学研究、声乐教学及语音科普创作的物理声道驱动一体化工作台。它将原本分散在三维声道仿真器（VocalTractLab 2.4）、Praat TextGrid 标注、神经声码器、方言田野调型分析、声乐简谱编曲与非线性音视频剪辑之间的工作流程整合入同一工程文件（`.vcproj`），围绕 **48,000 Hz 整数采样**与半开区间 `[start_smp, end_smp)` 构建零漂移时间轴。

在 **v1.2.1（Core 2.3 M33）** 中，VoxFigura 在保持全部 ONNX 输入输出契约零破坏的前提下，同步升级 **7 款自研核心模型中的 6 款**，构建 **端侧 9 槽位纯 ONNX Runtime 模型矩阵（合计 81.46 M 参数 · 161.58 MiB；自研 7 模 78.85 M · 151.44 MiB + 2 款第三方开源前置 `DPDFNet2` / `SwiftF0`）**，全链路运行于 **M33 33 维物理声道与声门动力学空间**。Core 2.3 在歌唱稳态、构音精度、发声解耦与声纹鲁棒性上实现全面跃升：**`Tract2Vox-Lite V5.1-Hybrid-TD-FIR`** 彻底消除 `ASP_G` 谐波串扰（`9.79 dB → 0.000 dB`）并将歌唱 50 Hz 周期伪影再降 `2.55 dB`（纯 CPU `RTF 0.038`）；**`Vox2Tract-Lite v23`** 将盲测 IPA-213 硬腭准确率提升至 `50.0%`（`14.3% → 50.0%`）、真人 EMA（`0.385 → 0.416`）与 10 人 rtMRI（`0.386 → 0.411`）同步改善、原生喉高 `r = 0.980`，并将 `>500 Hz` 歌唱声门崩塌压低至 `0.42%`（`13.0% → 0.42%`）；**`IPA2Tract-Lite v4.2`** 消除 `645 Hz` 常态浊声假性气声（`ASP_G 0.373 → 0.028`、`440–880 Hz` 稳定 `0.028–0.030`），统一塞音与塞擦音三相位训练推理分布，配合构型库声门下压恢复与 `speechStopTiming` 统一拆分，66 句端到端盲测普通话 21 声母识别召回达男声 `90.6%` / 女声 `91.1%`（不送气塞擦 `tɕ/tʂ/ts` `93.7% / 90.0%`、六送气 `87.0% / 91.1%`），英语 WER 降至 `6.9%`、日语 CER `0.0%`；**`Vox2Align-Lite v2.3`** 将 GTSinger 歌唱边界误差由 `416.3 ms` 压至 `18.6 ms`、歌词帧准由 `27.7%` 升至 `85.7%`、日语 `/g/` 异音识别由 `61.3%` 升至 `91.9%`，同时做到 `-36 dB` 房噪零误报与韩语零 `U+0348`；**`Vox2Spk-Lite v3.4`**（11,317 人清洗库）将 4 类信道退化均值 EER 由 `13.23%` 压至 `5.62%`、异说话人余弦降 `64%`；**`Text2Prosody-Lite v3.1`** 补齐中英日韩无标点自然停顿预测（汉 `78.3%` / 日 `75.2%` / 英 `60.8%` / 韩 `43.4%`）并强化日语长短音对比（`+35.6%`）。同步修复无空格连续 IPA 时长锁定与词中送气误判，配合 `600–3200 Hz` 宽域高音合成、`< 80 Hz` 嘎裂音色保持、Fitch-Giedd VTLN 与 3-DOF 解剖变形、全链路 IPA 超音段与附加符号、多格式统一音频解码、21 套古汉语拟音及《汉字音典》零内置双通道，**v1.2.1 实现网页端（WASM + Web ONNX）、Windows 单文件桌面版与 Android 离线客户端三端同源交付**。

![VoxFigura 工作台首页](./docs/media/screenshots/01-home.webp)

---

## 项目定位与核心亮点

传统实验语音学与声乐物理合成研究往往需要频繁跨软件倒手：在 Praat 中切分 TextGrid 与测共振峰、在独立仿真器里调校构音参数、在外部脚本中运行神经网络推理、再回到剪辑软件拼接声道动画与双行字幕。VoxFigura 通过统一的物理控制空间与前后端解耦架构打通全链路：

| 维度 | 传统分散工作流 | VoxFigura v1.2.1 一体化工作台 |
| :--- | :--- | :--- |
| **时间轴与物理量纲** | 多工具各自按毫秒浮点切分，反复重采样易累积偏移 | 全链路锁定 `48,000 Hz` 整数采样与 `[start_smp, end_smp)`，气压统一用 `Pa`（`0–1600 Pa`），越界即拒绝且绝不静默夹紧 |
| **控制空间与声源** | 物理声道机械或受限于 16 kHz 窄带声码器 | **VTL 2.4（48 kHz 65 截面物理声道，含 Fitch-Giedd 双斜率 VTLN 与 3-DOF 声道变形）** 与 **Tract2Vox-Lite V5.1（24 kHz 宽带 Route A+ 双路解耦 Glottis-NSF + 512 维声纹）** 一键实时对听 |
| **反演、对齐与韵律** | 依赖庞大的 WavLM 底座与外部 MFA 管线 | 端侧 **9 槽位纯 ONNX Runtime 矩阵**（自研 7 款 Core 2.3 模型 + 第三方开源 `DPDFNet2` 降噪与 `SwiftF0` 基频提取，共 `81.46 M` 参数 · `161.58 MiB`），零 PyTorch 依赖纯 CPU 离线推理 |
| **发音与方言体系** | 词典、调型、连读规则与音标构型分散在独立脚本 | 集成 **381 条标准 IPA 表**（另附 extIPA 与 VoQS）、10 套汉语注音、**21 套古汉语拟音（`mc-qieyun-v1`）**、**2.1 万字上古规则生成器**、**《汉字音典》3,000+ 方言/古音点零内置双通道接入**、韩语 `ko-mfa-v2`、粤/英/日离线词典、IndexedDB 离线大词典、五度调号独立字体栈、赵氏五度 PCHIP 双画布与三类非递归连读变调 |
| **科研到出版与三语闭环** | 实验图表需手工拼接，动画、字幕与多语文档难以精确对位 | 跨区数据与音频接力源一键直传，内置**发音探索文献阅读器**、**发音卡工坊**（浏览器端零后端 PNG/GIF/MP4）、**非线性剪辑台**（`V0–V3` + `A1–A12` + 双行卡拉 OK 字幕）、**简体中文 / English / 日本語全链路三语切换**与**网页 / Windows / Android 多端同源交付** |

---

## 动态演示与三维联合重建

### 声道连续统交互实机演示（前高不圆唇 `[i]` → 后高圆唇 `[u]` 五格矩阵）

下方动图由实机界面直接录制转制：在「声道连续统」中构建 5 格生理连续统，点击任意格即可实时联动 2D 矢状面轮廓、`A+B` 舌位叠影、`F1–F2` 元音空间轨迹与关键构音参数变化表，并可直接试听或导出感知实验刺激包。

![声道连续统实机演示](./docs/media/continuum-neural-demo.gif)

> 完整 1600×1000 H.264 MP4 演示视频：[点击查看或下载 continuum-neural-demo.mp4](./docs/media/continuum-neural-demo.mp4)

### 实时三维透视人头与声道联合重建、声门三视图（夜间深色主题实机）

依托浏览器本地 **MediaPipe Face Landmarker（468 点面部网格）** 与 **Three.js**，可在不上传任何摄像头画面的前提下完成面部姿态跟踪与透视人头变形，并与端侧 50 Hz **原生 33 维 M33 声道与声门实时反演 + 24 kHz `Tract2Vox-Lite V5.1` 滑动窗变声**同步联动，同屏呈献内部三维声道、声门俯视喉镜与 Cover–Body 冠状面黏膜波（支持 `3/4 透视`、`侧面声道`、`正面特征`、`聚焦声带`、`全头透视` 视角切换，桌面引擎与纯浏览器端均支持运行中零中断热切换参考音色与发声态）。

![实时三维透视人头与声道联合重建](./docs/screenshots/12-live-head-3d.png)

---

## 发音探索文献阅读器与互动使用说明

v1.1.0 起全面推出面向全端（官网在线工作台、GitHub Pages、Windows 单文件桌面版、Android 端）开放的通用**「发音探索」多格式文献阅读器**：
- **多格式本地文献直读**：支持拖入本地 **PDF**（内置 `pdf.js` 文本提取与 IPA 附加符粘合，单次最多提取 200 页）、**Word (`.docx`)**、**Excel (`.xlsx`)**（自动识别表头裸音标列并提供「音标列」一键开关）、**CSV / TSV**、**Markdown**、**HTML** 与纯文本，自动保护 `*kˤron` 等历史构拟星号不被误渲染为斜体。
- **中英文维基词典 / 维基百科内置检索**：默认定位「维基词典（英文）」，检索时将精确匹配的标准词条高亮并置顶显示，正文中的 `[IPA]` 与 `/IPA/` 自动转为可点击试听的音标按钮（同时提示维基词典记音多属宽式音位转写，如 `/ɹ/` 与严式语音实现存在差异）。遇到未加括号的裸音标时，鼠标划选即可触发「转为音标按钮并试听」（支持随时撤销）。
- **右侧常驻声道微调与 A/B 双音对比台**：左键点击任意音标即在右侧联动 2D / 3D 声道动画并试听，支持当场手绘 F0 曲线、拖拽调节单个音素时长或整体移调；右键可将音标快速填入 **A/B 双音对比台**，进行单音 / 双音对照 / 重叠对照、连续过渡滑杆调节、`0.5×` 慢放与 `H(f)` 共振峰谱对比。
- **实算交互导览**：内嵌基于真实本地引擎 / 浏览器 WASM 管线实算的「你想做什么？」场景导航卡、工作台蓝图热区图解与互动微演示。

| 探索工作区与双声道对照界面示例 | 交互式使用说明与工作流导航 |
| :---: | :---: |
| ![发音探索工作区界面](./docs/media/screenshots/02-explore-zhihu.webp) | ![交互式使用说明](./docs/media/screenshots/09-guide.webp) |

---

## 九大核心模块详解与界面预览

VoxFigura 由**三大能力集群、九大公共工作区**协同构成，任意工作区的音频、TextGrid、50 Hz 轨迹与构型状态均可跨区直传或一键汇入发音卡工坊。

| 能力集群 | 模块 | 核心能力摘要 |
| :--- | :--- | :--- |
| **00 文献探索** | **[发音探索文献阅读器](#发音探索文献阅读器与互动使用说明)** | PDF（200 页 + 附加符粘合）/ `.docx` / `.xlsx`（裸音标列开关）/ MD / 网页与中英文维基词典直读、划词转按钮、右侧声道手绘微调与 A/B 双音对比台 |
| **01 发音与重建** | **[语音合成与实时声学四联分析](#1-语音合成与实时声学四联分析)** | 中英日粤韩古汉语方言混排（含繁简兼容调用标签、普通话儿化自动合成与一键拆分）、日语手动高低核、`[IPA]`、`{VoQS}` 与 `.TextGrid` 编译；自动等长与 `ʰʰ` 强送气；108 维相位与 3 阶 qTA 协同构音（33D M33）；Fitch-Giedd 双斜率 VTLN 与 3-DOF 声道变形；65 截面 `A(x)` / `H(f)` / 唇形 / 元音空间四联图；含 Praat 宽带语谱图的可显隐/拖拽重排多轨时间轴、音素倒排/音频倒放、纯空白停顿段与按需 WAV 导出 |
| **01 发音与重建** | **[国际音标表 Plus](#2-国际音标表-plus381-条标准-ipa-表与实录库)** | 381 条标准 IPA 符号（另附 extIPA 与 VoQS）；308 项实录索引（276 份实录 + 267 份人工精修 TextGrid）；余弦升窗目标帧微调；单音/全库 ZIP（含声带视频）导出 |
| **01 发音与重建** | **[声道动态重建与三视图解剖](#3-声道动态重建与三视图解剖联动)** | 端侧 50 Hz 33 维 M33 反演、252 音标集严式 IPA 对齐 / **纯音素（不限语种）**对齐 / 无文本标音；9 轨全参数巡检；矢状面/喉镜/冠状面三视图；MediaPipe 3D 透视人头与原生 33D 24 kHz 实时滑动窗变声 |
| **02 调控与实验** | **[发声调音台（M33 14 维）](#4-发声调音台m33-14-维声门调制与双人器官迁移)** | 14 项 M33 标定 VoQS 预设、24 kHz 神经时变调制与高级 14 维声门精调弹窗；双人 9 轨器官/韵律/512 维音色 SLERP 混合；音频接力源选择与 12 项发声声学指标 CSV 导出 |
| **02 调控与实验** | **[声道连续统](#5-声道连续统感知实验刺激矩阵)** | 单轴（2–51 格）与双轴（2–16 × 2–8 格）阻音保护生理连续统；5 组构音锁定；`A+B` 叠影与 `F1–F2` 轨迹；PsychoPy/E-Prime 刺激包 ZIP 一键导出 |
| **02 调控与实验** | **[发音词典管理与方言工作室](#6-发音词典管理与方言调型工作室)** | UntPhesoca 宽式默认、IndexedDB 离线大词典、**21 套古汉语拟音 + 2.1 万字上古规则生成器**、**《汉字音典》3,000+ 方言/古音点零内置双通道**（在线按点搜索拉取 + 本地 APK/DB 只读挂载）+ 自备单表 BYOD；赵氏五度 PCHIP + Hz 双画布与三类非递归连读变调 |
| **03 编曲与导出** | **[声乐编曲台](#7-声乐编曲台五种简谱钢琴卷帘与辅音抢拍)** | JE 谱、Sparks NMN、jianpu-ly、jianpu-player、番茄简谱双向同步；`《...》` 单字包裹；**分级辅音抢拍规则面板**与**无损入声韵尾规则面板**；自然韵尾时长分类与塞音边界拖拽；空格键原地暂停/续播与选区播放；多词典实时切换与**缺字汇总同音查补**；Salamander 钢琴与 STK 数字波导伴奏；MIDI/VSQX/SVP 互通 |
| **03 编曲与导出** | **[非线性剪辑台](#8-非线性剪辑台多层合成运镜节拍卡点与成片)** | `V0–V3`（各最多 8 子轨）与 `A1–A12`（含 `A3` 伴奏）；**10 套调色**（默认声形海报 Figura + 9 套影棚调色）× 6 运镜 × 8 缓动 × 9 转场；声形海报右侧标题点击编辑与字号滑杆（`50%–160%`）；本地低频节拍识别卡点；1080p MP4/WebM（支持跳过缺失音频片段）& SRT/ASS |
| **03 编曲与导出** | **[发音卡工坊](#9-发音卡工坊嵌套分栏排版与多格式动图视频)** | 16 个跨区模块；递归分栏树与五区拖拽吸附；6 色板 × 8 风格 × 9 字体；支持浏览器端零后端 PNG / GIF / MP4 与桌面代理 FFmpeg 编码，上下文音源匹配与多平台自定义署名 |

---

### 1. 语音合成与实时声学四联分析

面向精细发音教学与可控物理语音合成的主工作台：
- **空间分区与快捷交互**：顶栏提供「打开文件」直载与按需滑出的「语料目录」抽屉；上半区三栏集成全高「音素替换」板（元音/辅音/附加符/收藏，按住 `Ctrl` 单击仅复制不改轨，内置 `/V/` 与 `/aCa/` 快捷试听）、2D/3D「声道剖面」（内建按需滑出的 19 维「精调参数」侧栏、浊/清切换与持续发声按钮、一键赋给音标与标准 IPA「复位」）以及默认四图全展开的「声学分析」。
- **多语混排、儿化韵律与声学解剖控制**：编译栏支持中、英、日、粤、韩、**21 套古汉语拟音**、方言词典与内联 `[IPA]` / `{VoQS}` 混排自动分句（支持繁简兼容方言/古音调用标签、**普通话儿化自动合成与一键拆分切换**、**自动等长与 `ʰʰ` 强送气**、全仓统一塞擦音等价规范化与五度调号独立字体栈，修正组合声调附加符退化问题并保证颤音 `[r / ʀ / ʙ]` 的生理振动时长）。日语同时支持离线分片词典自动定核与三种手动高低核标注（降核符 `あ＼め` / `はし↘`、数字重音型 `雨(1)` / `桜(0)`、逐拍高低串 `こころ(LHL)`），交由 `Text2Prosody-Lite` 预测自然音素时长与连续基频。物理与几何侧集成零重训 **Fitch-Giedd 双斜率 VTLN**（分开缩放咽腔与口腔比例）及 **3-DOF 非均匀声道解剖变形**。
- **四联实时声学求解**：实时绘制 **65 截面面积函数 `A(x)`**（支持拖动扫描任意截面位置与自动追踪最窄收窄点 `Amin`）、**传递函数 `H(f)`**（区分口腔峰 `F`、口鼻耦合峰 `P` 与反共振零点 `Z`，支持 `5 / 8 kHz` 切换）、**96 点横截面 & 正面唇形**（可直拖舌侧缘 `TS1–TS3` 与 `lip_width`）以及 **F1–F2 声学元音图**（原音 Burg 与构型 `H(f)` 双来源、对数/线性坐标、10 秒轨迹尾迹）。
- **48 kHz 通栏多轨联动时间轴与 Praat 宽带语谱图**：整合音节/TextGrid、音素、同步 **Praat 风格宽带语谱图**（支持宽/窄带与 `5 / 8 / 12 kHz` 上限切换）、构型关键帧菱形（弹窗支持 420–1200 ms 局部试听）、VoQS 发声态（9 通道快速编辑 + 近全屏 1×–6× 放大编辑器）以及 3 阶临界阻尼 qTA 基频与 `0–1600 Pa` 声门下压手绘包络，支持**轨道显隐/折叠与拖拽重排**并记忆默认状态；内置**音素倒排/音频倒放**、**纯空白停顿段**编辑、**按需 WAV 导出**，以及全站空格键原地暂停/续播与选区内播放。载入真实录音后支持「原音 / DPDFNet 降噪 / 编辑音频 / 重合成」四路切换、内联「声道重建并对齐」及原子级同步剪切。

![语音合成与声学四联分析](./docs/media/screenshots/03-synthesis.webp)

---

### 2. 国际音标表 Plus（381 条标准 IPA 表与实录库）

- **标准 IPA 主表与扩展体系**：以标准国际音标表 **381 条**为核心（另附 ICPLA 2025 临床扩展音标 extIPA `209` 项与 VoQS 音质符号 `65` 项作为独立标签页），配套 `PTBIPAPlus` / `Doulos SIL` 字体防附加符错位，支持符号/中英文名/别名/`U+` 码位跨表检索与悬停释义浮卡。
- **308 项实录语谱对照与目标帧精修**：内置 `276` 份有效本地实录与 `267` 份人工精修 TextGrid、16 点元音四边形、F1–F3 原音/声道共振峰对比表及 `20 ms` Hann 窗 `0–6 kHz` 语谱图。支持在「编辑方案构型 / 录音反演静态 / 动态构型」间切换，对具备 50 Hz 轨迹的实录可使用**余弦升窗增量叠加**微调目标帧并重合成。
- **安全派生与科研资料导出**：默认方案只读保护，一键派生自定义构型方案并支持麦克风无损录制个人示范音频（存入 IndexedDB）；支持将单音构型、附加符号或 VoQS 声门锚点直接写入主标注时间轴，以及导出单条或全库科研资料 ZIP（含原音 WAV、TextGrid、重建音 WAV、50 Hz 轨迹 JSON 与可选声带频闪 MP4）。

![国际音标表 Plus](./docs/media/screenshots/04-ipa-plus.webp)

---

### 3. 声道动态重建与三视图解剖联动

- **离线实录反演与 252 音标集严式 IPA 对齐**：导入 `WAV / MP3 / FLAC / OGG / M4A` 或现场录音，在纯 CPU 环境下由 `Vox2Tract-Lite`（M33 33 维反演 + 65 截面截面积）与 `Vox2Align-Lite v2`（252 音标集严式 IPA 多语种与歌唱对齐，提供**原文引导对齐**、**无文本自动标音**与**纯音素不限语种对齐**三种模式，亦可导入外部 `.TextGrid` 锁定人工边界）协同求解。中栏同步渲染 `0–8 kHz` 语谱图（1×–12× 缩放与 1 ms / 10 ms 边界微调）及 **9 轨完整 33 维 M33 声道与声门物理参数曲线**，右栏同步联动正中矢状面、声门喉镜俯视与 Cover–Body 冠状面三视图（支持频闪 / 实频模式）。
- **无损剪切、稳态赋值与按需转写**：支持「裁剪静音」「剪切选区 (`Ctrl+X`)」「撤销剪切 (`Ctrl+Z` 最多 8 步)」，可将播放头线性插值 19 维构型直接赋给国际音标构型库；录音转写支持手动填写、自配 DeepSeek API，或在界面按需一键下载本地 **`SenseVoice-Small`（int8 ONNX）** 至用户持久缓存离线识别。
- **原生 33 维实时麦克风合成与一键流转**：已全面迁入**原生 33 维声道与声门实时反演 + 24 kHz `Tract2Vox-Lite V5.1` 滑动窗合成**（桌面引擎与浏览器端同步支持，`0.3–1.2 s` 可调滑窗延迟），边说话边实时驱动三维透视人头与发声转换音频，支持运行中零中断热切换参考音色与 33 维发声态，并可一键将结果流转至语音合成页面、调音台、编曲台（保留真人动态咬字改唱旋律）、剪辑台或连续统端点。

![声道动态重建与完整参数轨迹](./docs/media/screenshots/05-reconstruct.webp)

---

### 4. 发声调音台（M33 14 维声门调制与双人器官迁移）

- **单人 M33 24 kHz 时变发声调制**：内置 **14 项 M33 实测标定 VoQS 发声预设**（常态 `V`、气声 `V̤`、紧声 `V͈`、嘎裂声 `V̰`、假声 `F`、耳语声 `Ṿ`、耳语 `W`、嘎裂 `C`、耳语嘎裂 `V̰̣`、耳语假声、嘎裂假声、耳语嘎裂假声、抬喉 `L̝` 与降喉 `L̞`），配合 `0–80 ms`（默认 `25 ms`）高斯防爆音平滑与 `voiced_gate / speech_gate` 软门控，保护句内清辅音与静音不被灌入周期振动；支持将任意当前录音的稳态特征一键复刻为自定义预设。
- **全新 M33 14 维高级声门精调弹窗**：点击左栏「高级声门参数调节 · 14 维 M33」即可分组精调全部 14 项物理发声维（驱动与喉位 `PR / LH`、声门几何 `XB / XT / CA / LAG`、周期振动与声区 `RA / SKEW / REG`、噪声与不规则微扰 `ASP_G / ASP_TILT / DP / SHIM / FL`），支持载入原声稳态、可选基频联动与自定义软门控区间，并可直接保存或更新为个人预设。
- **双人多器官属性移植、音频接力与 12 项声学验证**：支持免标注构音 DTW、模型对齐或 TextGrid 共享锚点，在左栏按 **9 条轨道**（声门、F0+PR、时长韵律、整套声道、唇部、软腭鼻化、喉位、舌颌、512 维说话人音色 SLERP）独立绘线并附幽灵参考线；支持**音频接力源选择**，可自选将原始录音、声道重建合成、调音成品或双人混合任意轨直接送往发音卡或下游工作区；按 `B` 键在原声、0% 重建基线与调音成品间无缝轮切，展开底部面板可查看窄/宽带语谱叠印、谱差 ΔdB 与经 Iseli-Alwan 共振峰校正的 **12 项发声声学指标**（`H1*−H2*`、`H1*−A1*/A2*/A3*`、Hillenbrand CPP、Boersma HNR、谱倾斜等）并导出 UTF-8 CSV。

![发声调音台 M33 24 kHz 实机界面](./docs/media/screenshots/06-voice-mixer.webp)

![发声调音台高级 14 维 M33 声门参数调节弹窗](./docs/screenshots/16-voice-mixer-m33.png)

---

### 5. 声道连续统（感知实验刺激矩阵）

- **单双轴正交刺激矩阵**：支持以预设实验端点、40+ 自由音素、声道重建帧或带标注/降噪的真实录音作为端点 A/B，构建单轴 `2–51` 格或双轴 `2–16 × 2–8` 格实验矩阵；可组合混合比、`F0`、VoQS 发声态、时长、`PR` 声门下压与 17 维 VTL 构音参数。
- **阻音保护与单变量锁定**：单帧静态混合按对数面积与主导闭塞保护处理跨方法/跨部位阻塞音，避免中间格成阻脱落；提供 5 组构音器官锁定（唇部、舌背、舌尖、软腭鼻化、下颌）与「端点等时长对齐」开关。
- **联合分析与实验包导出**：下方三栏面板提供 `A+B / A / B / 无叠影` 虚线对比、标准语音学坐标 `F1–F2` 元音空间轨迹与前 6 项主要变化参数表；一键导出包含全部 `.wav`、`manifest.json` 与 `acoustic_table.csv`（UTF-8 BOM）的 **ZIP 感知刺激包**、序列拼接 WAV 及 WebM 声道动画视频。

![声道连续统](./docs/media/screenshots/06b-continuum.webp)

---

### 6. 发音词典管理与方言调型工作室

- **三层词典优先级与多语历时底座**：普通话默认标音切为通用的 **UntPhesoca 宽式**，支持常用词典置顶、单音节/语流双模式试听，并将大体积个人词典与音典固定库全面迁入 **IndexedDB** 离线持久化。统一管理「个人词典（最高优先级）」「内置多语与历时词典（10 套汉语注音、英语 CMUdict、日语假名与声调分片 `ja-accent-v1`、韩语 43 音素 `ko-mfa-v2`、**21 套历时古汉语拟音 `mc-qieyun-v1`**，贯通上古至民国老国音，严守核心词源字表缺字边界而不混拼）」与「方言词典（`sinitic-dialects-v1`、自建方言及外部导入）」。内置**上古规则生成器**，预置王力 1985、李方桂 1971 与通用六元音模板，可自定义声母、韵部、二三等/合口介音与声调模式动态推导约 **2.1 万字**个人上古词典。
- **《汉字音典》（osfans/MCPDict）零内置合规双通道与 BYOD 转换**：出于版权与开源协议合规原则，**VoxFigura 零内置、不托管也不代理分发《汉字音典》及 BS2014 等受版权约束原表**，提供完全运行于用户本机的双通道入口（受版权保护词表仅限个人学习研究）：① **在线按点搜索拉取**（网页端与桌面端通用，由本机直连官方仓库 jsDelivr / GitHub raw，按需拉取几十 KB 单表经实时 IPA 校验与清洗存入 IndexedDB，无需下载整包即可解锁 **3,000+ 方言与古音点**）；② **本地整包只读挂载**（桌面端与 Android 端可自行前往官方发布页下载 `MCPDict.APK` 或 `mcpdict.db` 本机只读挂载并支持扫描下载目录）；③ **自备单表 BYOD 纯前端转换**（古汉语自动识别 / BS2014 / 郑张 ASCII / Starostin 与蜀拼、武汉汉腔、邵东湘语、台湾大埔客语、兴化平话字、音典单表规则转换）。
- **双画布手绘调型与确定性连读变调**：上画布采用保单调 **PCHIP** 三点插值编辑赵氏五度调值（1–5 度），下画布按说话人参考调域（石锋 T 值对数标度）在宽音域 `> 0 Hz` 上精修基频（支持采录拟合）；连读变调按 `lexical` → `word_pattern` → `pair` 单次扫描改写，并支持入声无闻除阻 `[◌̚]`。

![发音词典管理与方言调型工作室](./docs/media/screenshots/06c-dictionary.webp)

---

### 7. 声乐编曲台（五种简谱、钢琴卷帘与辅音抢拍）

- **五种主流简谱真源双向同步与多词典实时切换**：原生支持 **JE 谱**、**Sparks NMN**、**jianpu-ly**、**jianpu-player** 与 **番茄简谱 (`.jps`)**，统一使用 `《...》` 实现逐字音高对位，实时与钢琴卷帘双向同步（支持全站**空格键原地暂停/续播与选区内播放**、**自然韵尾时长分类**与修复后的塞音/塞擦音边界双向流畅拖拽及实时宽度预览），兼容 `ppp–fff` 力度映射声门下压。音轨支持实时切换古汉语拟音、多地方言、韩语或个人词典并即时刷新音标；遇到生僻字提供**缺字汇总与同音字一键查补**（含繁简兜底），内置《琵琶行》长曲演唱示例。
- **分级「辅音抢拍」规则、无损「入声韵尾」规则与物理乐器合奏**：受开源物理声道歌唱合成器 CHIMERA 启发，「辅音抢拍」由勾选框升级为**分级规则面板**——默认仅清音提前、支持按辅音类别分级配置，可一键切换「关闭 / 仅清音 / 清音 + 浊塞与浊塞擦 / 全部辅音」预设，或按清塞/清擦/浊塞/浊塞擦/浊擦/响音/介音分级勾选，帮助 `b/d/ɡ/dz/dʑ` 等浊塞音与浊塞擦音在除阻入韵时贴合 48 kHz 整数拍点，同时保持后续介音与主元音韵腹精准踩拍。配套**无损「入声韵尾」处理规则面板**，在不改动词典原 IPA 的前提下按上下文配置辅音前省略（全辅音/分类/同部位）、元音前轻除阻连读（含影母喉塞 `ʔ` 消解）以及句末/休止收口规则。伴奏支持 **Salamander Grand Piano v3** 采样与 **STK 数字波导乐器**（洞箫、竹笛、二胡、小提琴、古筝、琵琶、吉他等）。
- **真人咬字改唱与工程互通**：支持将「声道动态重建」提取的真人动态咬字轨迹送入编曲台由简谱/卷帘接管旋律改唱；完整支持标准多轨 `.mid`（自动识别 UTF-8/GB18030/Shift-JIS 歌词）、VOCALOID `.vsqx`、Synthesizer V `.svp` 双向导入导出及 Praat `.TextGrid` / `.PitchTier` 导出。

![声乐编曲台](./docs/media/screenshots/07-arranger.webp)

---

### 8. 非线性剪辑台（多层合成、运镜节拍卡点与成片）

- **多子轨音画同轴编排**：统一在 `48,000 Hz` 时间线上管理 `V0` 影棚背景（**10 套调色**：默认「声形海报 (Figura)」+ 9 套影棚调色，含透视地面 + 6 种运镜 + 手持漂移；「声形海报 (Figura)」支持右侧标题直接点击编辑与 **`50%–160%` 字号滑杆**）、`V1` 2D/3D 实时声道解剖（支持多声部同屏自动分栏与 6 种画风）、`V2` 角色立绘贴图、`V3` 卡拉 OK 柔边随读双行字幕（汉字 + 0.52× 字号 IPA，支持朗读声形海报智能 IPA 断句合并）与 `A1–A12`（含 `A3` 伴奏轨）混音轨，支持「同源联动」与「按文字切分」。
- **纯本地电影特效与节拍卡点**：内置 Newton–Raphson 三次贝塞尔 8 档缓动求解器、9 种 Canvas 2D 入出场转场、暗角/胶片颗粒/高光晕染后处理与 3 种蒙太奇片尾；「识别节拍」通过 `45–160 Hz` 低频能量包络与最小二乘回归纯前端提取 BPM 与强拍网格，支持磁吸卡点与脉冲缩放/频闪黑帧/落拍震屏特效。
- **同核成片导出**：1280×720 监看画面与 `1920×1080` MP4（H.264 30/60 fps，桌面代理 FFmpeg 与纯网页零后端 WebCodecs 均支持）/ WebM 导出共用同一渲染核，导出支持勾选**跳过缺失音频片段（按静音处理）**，并支持 `48 kHz` 序列总混音（WAV/FLAC/MP3/M4A）及多轨 `.srt` / `.ass` 字幕导出。

![非线性剪辑台](./docs/media/screenshots/08-editor.webp)

---

### 9. 发音卡工坊（嵌套分栏排版与多格式动图视频）

- **跨全工作台 16 模块元素库**：一键聚合声道剖面、声门与声带、横截面与唇形、`A(x)`、`H(f)`、声学元音图、构音参数表、波形语谱图、IPA 参考卡、合成时间轴、重建轨迹、调音台包络、连续统网格、方言五度、编曲简谱与剪辑轨道，并自动标注「实时联动 / 实录就绪 / 示范回退」状态徽章。
- **递归分栏树与五区吸附**：拖拽模块至目标槽位四条 24% 边缘区自动拆出嵌套子栏，拖入中央 52% 区域互换或填入「留白空槽」（导出时隐藏虚线框保留所见即所得留白），内置 40 步独立撤销栈与个人常用方案浏览器持久化。
- **三格式跨端导出与多平台自定义署名**：提供 6 套卡片配色 × 8 种风格 × 9 款字体、多平台自定义作者署名、上下文音源自动匹配与 `360–3840 px` 自定义分辨率。**PNG 静态卡**在浏览器毫秒级离屏渲染并支持一键复制进剪贴板；**MP4**（24/30 fps，可选 48 kHz AAC 音轨）与 **GIF**（12/15/20 fps 两遍调色板优化）同时支持**浏览器端零后端原生编码**与桌面代理 FFmpeg 封装（450 帧 / 15 s 上限），支持样片预览免重编直接落盘。

![发音卡排版与导出工坊](./docs/media/screenshots/14-card-studio.webp)

#### 发音卡工坊实机导出成品示例（静态高清卡 × 动态 GIF）

下方 4 张成品均由工作台「发音卡工坊」按真实语音合成、实录分析与连续统数据直接渲染导出，涵盖不同配色、画幅比例与动图格式：

| `[i]` 闭前不圆唇元音 · 科研四联卡（1:1 极简纯白 PNG） | `[i]` 声道 × 声门黏膜波 × 语谱同步动图（GIF · 12 fps） |
| :---: | :---: |
| ![发音卡成品：闭前不圆唇元音科研四联卡](./docs/media/screenshots/card-demo-ipa-quad.webp) | ![发音卡成品：声道与声门同步动态 GIF](./docs/media/card-demo-ipa-animated.gif) |

| 多语混排与 VoQS 假声/耳语时间轴（16:9 精密蓝晒横卡） | 「算」`[swan⁵¹]` → 「swan」`[swɒn]` 连续统（4:3 校样宣纸卡） |
| :---: | :---: |
| ![发音卡成品：多语语音合成与韵律时间轴蓝晒横卡](./docs/media/screenshots/card-demo-synth-blueprint.webp) | ![发音卡成品：声道连续统与声学元音图宣纸专题卡](./docs/media/screenshots/card-demo-continuum-paper.webp) |

---

## 核心语法速查与科研导出矩阵

<details>
<summary><strong>展开查看：混排文本、日语高低核、<code>[IPA]</code> 停顿、<code>{VoQS}</code> 嵌套与五种简谱语法速查</strong></summary>

### 1. 语音合成混排、日语高低核与 `[IPA]` / `{VoQS}` 语法

```text
# 一句话混排中/英/日 + 日语手动高低核 + 内联 [IPA] + VoQS 栈式嵌套
今天天气真好。What a gorgeous day! 今日はいい天気ですね。 あ＼め と 桜(0) と こころ(LHL)。 [ˈnɔməl ˈvɔɪs. {F "falsetto" F}. {W ˈwɪspəɹi W}]

# 日语高低核三种手标写法（先定核，再送 Text2Prosody-Lite 生成自然时长与连续基频）
- 行内降核符 : あ＼め (H↘ L) · はし↘ (L H↘) · はしꜜ (L H↘)
- 词尾数字型 : 雨(1) · 橋(2) · 桜(0) · 日本語(0)
- 逐拍高低串 : さくら(LHH) · あめ(H↘L) · こころ(LHL)

# [IPA] 括号内切分、停顿与连读规则
- 常规空格、词内紧贴 . (如 [ˈnɔ.məl]) 与连读弧 ‿ -> 0 ms 连续衔接
- 连续标调串 (如 [kʰɛ˥ɕin˥tɕjəʊ˦˩xaʊ˨˩])            -> 调符后自动 0 ms 切分音节
- 逗号 , 或 IPA 次要韵律界 |                        -> 180 ms 短停顿 (phraseEnd=true)
- 词尾/独立句点 .、中圆点 · 或主要语调界 ‖           -> 350 ms 长停顿 (phraseEnd=true)

# VoQS 标量度与多层嵌套（Ball, Esling & Dickson 2018）
- {1V̤ 轻度气声 1V̤}  /  {2V̤ 中度(默认) 2V̤}  /  {3V̤ 100% 气声 3V̤}
- 嵌套喉高与发声态：{L̝ 1V͈ ta˥˥ {2V̰ ta˨˩ 2V̰} 1V͈ L̝}
- 花括号内嵌中/英/日原词需加英文双引号：{F "falsetto" F} · {C "你好" C} · {W "こんにちは" W}
```

### 2. 编曲台五种简谱 `《...》` 单字包裹语法对比

| 记谱法 | 单字包裹与八度/时值典型写法 | 原生特性保留 |
| :--- | :--- | :--- |
| **JE 谱（默认）** | `《[3]/ [2]/》` · `(5)` 低八度 · `[1]` 高八度 · `[[1]]` 倍高 | 保留 `/` 减半、`.` 附点、`-` 延拍、`:N` 精确拍，支持 `汉《[3]/ [2]/》` 带字内联 |
| **Sparks NMN** | `《(3' 2')》` · `6,` 低八度 · `1'` 高八度 | 后置 `'` / `,` 升降八度，保留 `(...)` 减时分组与 `{<...>}` 小节属性 |
| **jianpu-ly** | `《q3' q2'》` · `s1` · `d2` · `3[ q1 q2 q3 ]` | `q/s/d/h` 时值前缀，支持 `~` 延音线、三连音与 `R{...}` 反复块 |
| **jianpu-player** | `《('3 '2)_》` · `.6` · `[1 3 5]` | 前置 `'` / `.` 八度，`(1 2)_` 共用减时，`[]` 和弦与 `{}` 多声部 |
| **番茄简谱 (`.jps`)** | `Q: 《3'/ 2'/》 5- &ff` | 后置 `'` / `,` 八度与 `/` `-` 时值，支持 `&p` / `&ff` 力度并自动跳过排版配置 |

</details>

<details>
<summary><strong>展开查看：全工作区科研与创作导入 / 导出产物矩阵</strong></summary>

| 工作区 | 支持导入格式 | 支持导出格式与科研载荷 |
| :--- | :--- | :--- |
| **发音探索** | `PDF`（最多 200 页）、`.docx`、`.xlsx`、`CSV/TSV`、`MD`、`HTML`、纯文本、中英文维基词典/百科 | 划词标记音标试听、声道/韵律微调后一键送入语音合成、A/B 双音对比卡、16:9 发音卡快照 |
| **语音合成** | `WAV / MP3 / FLAC / OGG / M4A`、`.TextGrid`、`.vcproj` | `.vcproj`、合奏/单句 `WAV / MP3`、Praat `.TextGrid`、`.PitchTier`、`50 Hz` 全帧 / 音段等分 / 单帧 CSV |
| **国际音标表 Plus** | 麦克风个人示范录音（IndexedDB） | 单音与全库科研资料 **ZIP**（人工对齐原音 `WAV`、`.TextGrid`、重建音 `WAV`、50 Hz 轨迹 `JSON`、`manifest.json`、可选声带频闪 `MP4`） |
| **声道动态重建** | 各类常见音频、`.TextGrid`、麦克风实时流（33D M33） | 校正后 `.TextGrid`、稳态帧线性插值写入可编辑 IPA 构型方案、一键送入下游 5 大工作区 |
| **发声调音台** | 0.04–15 s 干声、`.TextGrid`、音频接力源 | 无损 `WAV`（神经 24 kHz / 物理 48 kHz）、**12 项发声质量指标 UTF-8 BOM CSV**、同步裁剪 `.TextGrid` |
| **声道连续统** | 预设、自由音素、重建帧、录音（含标注裁剪） | **感知刺激包 ZIP**（`wav/*.wav` + `manifest.json` + `acoustic_table.csv`）、间隔 0.22 s 拼接 `WAV`、单格 `WAV`、WebM 声道视频、参数 `JSON` |
| **发音词典管理** | UTF-8 `CSV / TSV / XLSX / TXT`、词典 `JSON`、`《汉字音典》`按点拉取与本地 `APK / DB` 只读挂载、上古规则生成 | 个人词典 / 方言词典 `JSON`（`vocalcut.dialect/1`，含 19 维构型套装），本地 IndexedDB 持久化 |
| **声乐编曲台** | `.mid / .midi`、VOCALOID `.vsqx`、SynthV `.svp` | `.mid`、`.vsqx`、`.svp`、混音或分轨 `WAV / MP3`、单轨干声、`.TextGrid`、`.PitchTier`、`.vcproj` |
| **非线性剪辑** | 音视频、图片、`.srt / .ass`、`.TextGrid`、`.vcproj / .ptb-duet` | `1920×1080 MP4`（H.264 30/60 fps）、`WebM`、`48 kHz` 总混音（`WAV / FLAC / MP3 / M4A`）、多轨 `.srt / .ass` 双行字幕 |
| **发音卡工坊** | 跨工作区 16 模块实时快照与 7 路动态源 | 360–3840 px 离屏 `PNG`（支持直贴剪贴板）、`MP4`（H.264 + AAC，≤ 450 帧 / 15 s）、两遍调色板 `GIF` |

</details>

---

## VoxFigura Core 2.3 (M33) 端侧九模纯 ONNX 体系

工作台全链路推理锁定**纯 ONNX Runtime 本地 CPU 运行**（零 PyTorch 运行时依赖），支持卡片热插拔装卸、目录批量装载与外置换模。v1.2.1 默认配置 **9 个纯 ONNX 模型槽位**（合计 **81.46 M 参数 · 161.58 MiB**），由 **7 款自研核心声道/声学模型**（**78.85 M 参数 · 151.44 MiB**，Core 2.3 升级其中 6 款）与 **2 款第三方开源前置模型**（降噪模型 `DPDFNet2` 与基频提取模型 `SwiftF0`，非本项目自研）共同组成：

> **第三方开源模型特别说明**：下表中 **`DPDFNet2`**（降噪前置，来源 [ceva-ip/DPDFNet](https://github.com/ceva-ip/DPDFNet)，Apache-2.0）与 **`SwiftF0 0.3.0`**（基频提取前置，来源 [lars76/swift-f0](https://github.com/lars76/swift-f0)，MIT）均为集成的**第三方开源模型，非 VoxFigura 自研**，各自完整许可条款见 [THIRD_PARTY.md](./THIRD_PARTY.md)。

| 槽位 | Core 2.3 (M33) 正式模型 | 归属与架构 | 参数量 | 体积 (ONNX) | 核心职责与实测指标 |
| :--- | :--- | :--- | ---: | ---: | :--- |
| `Vox2Tract-Lite` | **Vox2Tract-Lite v23 XL (M33)** | 自研 · 零 WavLM 端侧蒸馏 33D 反演 | 12.04 M | 23.17 MiB | 16 kHz 语音 → 50 Hz 33 维 M33 轨迹（独立舌根 `TRX/TRY`、喉高 `LH`）及 65 管截面积；IPA-213 硬腭 `14.3% → 50.0%` · 八部位总准 `78.9%`（软腭 `90.0%`、小舌 `92.9%`）· EMA `0.385 → 0.416` · 10 人 rtMRI `0.386 → 0.411` · `>500 Hz` 异常 `13.0% → 0.42%` · 原生 `LH r = 0.980` · 3 s CPU `24.1 ms` |
| `Vox2Align-Lite v2` | **Vox2Align-Lite v2.3 (252 IPA)** | 自研 · 10L Conformer 252 严式 IPA 路由 | 19.29 M | 37.07 MiB | 252 音标集严式 IPA 语音与歌唱对齐；TIMIT MAE `8.01 ms` · 中文 `8.83 ms` · GTSinger 歌唱边界 `416.3 → 18.6 ms` / 帧准 `27.7% → 85.7%` · VocalSet `440–880 Hz` `60%–69%` · 日语 `/g/` 异音 `61.3% → 91.9%` · `-36 dB` 房噪 `0.00%` 误报 · 韩语零 `U+0348` · 3 s CPU `34.3 ms` |
| `Tract2Vox-Lite` | **Tract2Vox-Lite V5.1-Hybrid-TD-FIR 24k** | 自研 · Route A+ 双路解耦 Vocos + 因果最小相位 FIR 声码器 | 23.93 M | 45.84 MiB | 33 维声道声门轨迹 + 512 维声纹 + 纯时域最小相位 FIR（`fir_len=384`）→ 24 kHz 宽带语音；`ASP_G` 谐波串扰 `9.79 dB → 0.000 dB` · 歌唱 50 Hz 伪影降 `2.55 dB`（`8.01 → 5.46 dB`）· 5-Demo `PESQ 1.860` / `WavLM-L24 0.887` · 3 s E2E CPU `113.0 ms`（`RTF 0.038`） |
| `Vox2Spk-Lite` | **Vox2Spk-v3.4** | 自研 · 跨发声态与抗信道退化 ECAPA-TDNN（11,317 人库） | 4.60 M | 8.79 MiB | 512 维说话人音色向量，兼顾跨发声态、混响/噪声/电话信道与 DPDF 降噪；`EER 2.40%` · 4 项信道退化均值 EER `13.23% → 5.62%`（混响降 `68%`）· 异说话人余弦 `0.180 → 0.064`（`-64%`）· 嘎裂态 `S020 0.560 → 0.846` · `DPDF EER 0.00%` · 3 s CPU `2.8 ms` |
| `IPA2Tract-Lite` | **IPA2Tract-Lite v4.2 (M33)** | 自研 · 108D 三相位 + 3 阶 qTA + Conformer | 11.11 M | 21.35 MiB | 32 维严式特征 IPA + 统一三相位塞音/塞擦事件 + 252 构型库 + 12 类颤音锚点 → 33 维轨迹；`val MAE33 0.0621` · `645 Hz` 常态浊声 `ASP_G 0.373 → 0.028`（`440–880 Hz` `0.028–0.030`、`RA 0.90`）· 6 类清塞音 VCV 盲测 `87.0%` · 66 句端到端普通话 21 声母 `90.6%` 男 / `91.1%` 女（`tɕ/tʂ/ts 93.7%/90.0%`、六送气 `87.0%/91.1%`、英语 WER `6.9%`、日语 CER `0.0%`）· 鼻后跳变 `0.272` · 3 s CPU `20.6 ms` |
| `Text2Prosody-Lite` | **Text2Prosody-Lite v3.1** | 自研 · 8 语种槽位 Conformer 韵律预测 | 6.37 M | 12.31 MiB | 中/英/日/韩/阿/波斯/严式 `[IPA]` 时长、相对半音 F0 与自然停顿；无标点停顿 F1 汉 `78.3%` / 英 `60.8%` / 日 `75.2%` / 韩 `43.4%` · 日语 `ここ/こうこう` 长短音对比 `+7.9% → +35.6%`（`2.01×` 贴合真值 `1.99×`）· 韩语 AP F0 差 `0.447 st` · 40 音素 CPU `4.3 ms` |
| `Tract2Area-Proxy` | **Tract2Area-Proxy v2**（冻结沿用） | 自研 · 百万级构型 20D→6+50 管物理代理 | 1.51 M | 2.91 MiB | 20 维声道映射 6 区最小截面积与 50 管截面积物理守卫；`6 区 R² = 0.99805` · 紧缩区 `MAE 0.00975 cm²`（亚平方毫米精度） |
| `DPDFNet` | **DPDFNet2 48 kHz HR**（第三方开源） | 第三方开源（[ceva-ip/DPDFNet](https://github.com/ceva-ip/DPDFNet)，Apache-2.0，非自研） | 2.58 M | 10.01 MiB | 实录语料前端 48 kHz 宽带语音降噪与底噪抑制，完整保留高频擦音与爆破瞬态 |
| `SwiftF0` | **SwiftF0 0.3.0**（第三方开源） | 第三方开源（[lars76/swift-f0](https://github.com/lars76/swift-f0)，MIT，非自研） | 0.03 M | 0.13 MiB | 50 Hz 基频追踪前置，配合 WideF0 LP 残差外延覆盖 `20–1200 Hz` 宽音域 |

### 本地九模热插拔矩阵、矢量神经网络结构图与评测基准

内置完整的**模型训练与技术报告**页面（支持 5 张交互式矢量结构图、逐维 PCC、50 句离线 Whisper Large-v3-Turbo ASR 可懂度门禁、Text2Prosody 多域精度与 USC-TIMIT 真人 EMA 盲测雷达图）及设置页**实时九模 ONNX 热插拔矩阵**：

![本地轻量化九模 ONNX 矩阵](./docs/media/screenshots/10-settings-models.webp)

![M33 Core 2.3 神经网络架构与模型规模对照](./docs/media/screenshots/08-model-report.webp)

<details>
<summary><strong>展开查看：M33 33 维物理控制空间与 14 维发声调音契约定义</strong></summary>

- **20 维原生 R21 声道参数（下标 `0..19`）**：`HX`（舌骨前后 `0..1`）、`HY`（舌骨高低 `-6.0..-3.5 cm`）、`JX` / `JA`（下颌前伸 `-0.5..0 cm` 与开口度 `-7..0°`）、`LP` / `LD`（唇前突 `-1..1` 与唇开度 `-2..4 cm`）、`VS` / `VO`（软腭形态 `0..1` 与腭咽开口 `-0.1..1.5`）、`TCX` / `TCY`（舌体中心前后/高低）、`TTX` / `TTY`（舌尖前后/高低）、`TBX` / `TBY`（舌叶前后/高低）、`TS1` / `TS2` / `TS3`（三段舌侧缘高度）、**`TRX` / `TRY`（独立舌根前后 `-4..2 cm` 与高低 `-6..0 cm`）**、**`LH`（独立喉位高度 `-1..1 cm`）**。
- **13 维原生 G2019 声源与发声动力学参数（下标 `20..32`）**：`PR`（声门下压，工作台统一 `0–1600 Pa`，原生引擎边界换算 `dPa = Pa × 10`）、`XB` / `XT`（声带下缘/上缘静止位移 `-0.05..0.30 cm`）、`CA`（后声门裂面积 `-0.25..0.25 cm²`）、`LAG`（上下缘黏膜波相位滞后 `0..3.1415 rad`）、`RA`（周期振动振幅 `-1..1`，`≤ 0` 对应清音/耳语）、`FL`（低频自然微颤 `0–100%`）、**`DP`（规律双脉冲 `0..1`，次谐波嘎裂）**、**`SKEW`（声门闭合偏度 `-0.5..0.5`）**、**`REG`（声带厚薄声区 `0..1`，胸声至假声）**、**`ASP_G`（独立气声湍流噪声 `0..1`）**、**`ASP_TILT`（气声噪声明暗 `-1..1`）**、`SHIM`（正交随机振幅微扰 `0–100%`）。
- **发声调音台 14 维发声控制向量**：由 `20..32` 声源 13 维 + 下标 `19` 独立喉位高度 `LH` 组成，配合宽音域基频 `F0`（分析 `WideF0` 覆盖 `20–1200 Hz`，v1.0.1 神经声码器宽域合成支持至 `3200 Hz` 并在 `< 80 Hz` 极低嘎裂区保持说话人高次共振峰音色；VTL 2.4 物理声门保留 `40–600 Hz` 硬件边界）。
- **帧率与采样网格**：分析与神经控制统一 `50 Hz`（20 ms 帧移）；物理声道渲染步长 `200 Hz`（5 ms/帧 = `240` 采样 @ 48 kHz）；M33 神经声码器原生输出 `24 kHz` 并与时间轴 `48,000 Hz` 整数采样严格对齐。

</details>

### 科研可信度六条口径红线

1. 控制基频（`F0_ctl`）与实测输出音频基频分开标注，互不混用。
2. 声道传递函数 `H(f)` 极点频率与输出音频 LPC / Burg 实测共振峰分开标注。
3. 声道动态重建轨迹属于满足解剖边界的模型候选解，不等同于 EMA / rtMRI 真实生理舌位。
4. 60 fps 视觉插值动画帧与 50 Hz / 200 Hz 原生求解控制帧严格区分。
5. VTL 2.4 物理管段合成音频与 `Tract2Vox-Lite` 神经声码器音频始终保留独立来源标识。
6. 局部区间试听会重新初始化声道模型残余状态，不等同于整句连续协同定稿渲染。

### Core 2.3 (M33) 实测跃升与透明边界

- **全链路门禁实测（`G1–G10` 10/10 全通过 + 51/51 双端无崩坏质检）**：
  - **歌唱与高音稳态**：`Vox2Tract-Lite v23` 将 `>500 Hz` 盲测歌唱声门崩塌由 `13.0%` 压至 `0.42%`；`IPA2Tract-Lite v4.2` 消除 `645 Hz` 常态浊声假性气声（`ASP_G 0.373 → 0.028`，`440–880 Hz` 稳定 `0.028–0.030`、`RA 0.90`）；`Tract2Vox-Lite V5.1` 彻底消除 `ASP_G` 谐波串扰（`9.79 → 0.000 dB`）并将歌唱 50 Hz 周期伪影再降 `2.55 dB`（`8.01 → 5.46 dB`）；`Vox2Align-Lite v2.3` 将 GTSinger 歌唱边界误差由 `416.3 ms` 压至 `18.6 ms`、歌词帧准由 `27.7%` 升至 `85.7%`，VocalSet `440–880 Hz` 元音准确率达 `60%–69%`。
  - **构音、声纹与韵律跃升**：盲测 IPA-213 硬腭准确率翻 3.5 倍（`14.3% → 50.0%`，八部位均值 `78.9%`），USC-TIMIT EMA 升至 `0.416`（`0.385 → 0.416`），10 人 rtMRI 升至 `0.411`（`0.386 → 0.411`），原生 `LH r = 0.980`；`IPA2Tract-Lite v4.2` 联合三相位塞音/塞擦时序与恢复版构型库在 66 句端到端盲测中将普通话 21 声母召回提至男声 `90.6%` / 女声 `91.1%`（不送气塞擦 `tɕ/tʂ/ts` `93.7% / 90.0%`、六组送气 `87.0% / 91.1%`），英语 WER 降至 `6.9%`、日语 CER `0.0%`（`51/51` 双端声道几何与音频零崩坏、零削顶、零清音浊漏）；`Vox2Align-Lite v2.3` 将日语 `/g/` 异音检出率由 `61.3%` 提至 `91.9%`，实现 `-36 dB` 房噪零误报与韩语零 `U+0348`；`Vox2Spk-Lite v3.4` 将 4 项信道退化均值 EER 压至 `5.62%`（`13.23% → 5.62%`）、异说话人余弦降 `64%`；`Text2Prosody-Lite v3.1` 补齐无标点停顿预测（汉 `78.3%` / 日 `75.2%` / 英 `60.8%` / 韩 `43.4%`）并强化日语长短音对比（`+35.6%`）。3 秒音频纯 CPU 反演耗时 `24.1 ms`，端到端重合成耗时 `113.0 ms`（`RTF 0.038`）。
- **透明边界与适用范围**：合成与反演管线目前仅覆盖肺部呼气气流（搭嘴音、内爆音等非肺部音段仅做符号与元数据层兼容）；圆唇后元音语境中的浊软腭塞音（`[oɡo / uɡu]`）与孤立硬腭塞音 `[ca]` 仍难于舌尖/双唇塞音；真人 EGG VoQS 电平归一后频谱包络误差进一步改善（`11.86 → 11.56 dB`），未归一绝对 LSD（`18.68 dB`）偏高反映出模型恢复了更充分的 `4–12 kHz` 气声高频能量（对比 `-38..-42 dBFS` 的低电平历史实录）；`600–3200 Hz` 宽域高音与 `< 80 Hz` 极低嘎裂区属于基于探测包络的物理外推扩展；现有验证均为客观声学与生理指标，尚未组织外部大规模人类主观 MOS 盲听众测。

---

## 外观系统、多语言体验与 AI 协同工作流

### 表面材质体系：8 套设计风格 × 12 种壁纸底纹 × 30 套色板 × 明暗双主题

全面构建于 CSS Token 与专属材质图谱（`surface-art`）之上，可在 **轻新拟态（默认）、轻黏土、液态磨砂、极简仪器、Material、瑞士网格、包豪斯、轻新粗野** 8 种表面风格与 **5 种静谧底纹 + 7 组日夜间柔雾壁纸**间即时切换，提供 **30 套主题色板**、7 款中文字体 / 7 款西文字体、五度调号独立字体栈、三通道叠印配色、自定义应用图标以及「我的默认搭配」日夜间各 5 份方案保存（Tauri 桌面窗口图标会随主题配色动态同步）。

![设置中心外观与排版（8 套表面风格与 30 套主题色板）](./docs/media/screenshots/15-appearance-skins.webp)

### 全链路三语支持（简体中文 / English / 日本語）

官网专题页与致谢页、GitHub 仓库文档、2D/3D 声道视口组件以及 Web / Windows 桌面工作台统一提供 **简体中文（`zh-CN`）、English（`en`）、日本語（`ja`）** 全链路三语切换，并遵循权威语音学三语术语真源 [docs/i18n-glossary.md](./docs/i18n-glossary.md)（对齐国际语音学会 *Handbook of the IPA*、VoQS 与日本音声学会 PSJ 标准）。官网与工作台通过 `localStorage` 与 `?lang=zh|en|ja` 保持跨页语言连续性，所有版本均经 `npm run check:i18n` 自动化门禁校验。

### 内置 AI 助手（BYOK 与国内在线托管）

点击右上角「AI 助手」（快捷键 `Alt + /`）可填入自备 API Key（BYOK，纯本地配置与透明代理，密钥绝不写入仓库或日志），国内官网在线镜像另提供免配置限流托管 DeepSeek 助手；AI 通过结构化工具调用与 **RFC 6902** 正逆补丁命令总线直接协助修改工程音素、调整时间轴、`compile_score` 自动简谱对位编曲以及操作剪辑轨道，每步变更均完整纳入工作台单步撤销栈。

---

## 工程架构与模块文档索引

工程采用 **Headless-First（零 UI 耦合）** 分层架构，核心声学算法、多语 G2P、2D/3D 声道视口均可脱离前端框架独立复用，同一套前端同时支撑 **桌面本地引擎**、**纯静态浏览器 WebAssembly 推理** 与 **Android 离线端** 多端交付：

```mermaid
flowchart TD
  subgraph FE["Frontend (Vue 3 + TypeScript + Three.js + ECharts)"]
    UI["发音探索 / 9 大功能工作区 / 设置中心 / 技术报告 / 发音卡工坊"]
    Store["48 kHz 工程状态与命令总线 (workbench.ts / studio-media.ts)"]
    Client["标准化模型适配器 (VocalEngineTransport / M27Adapter)"]
    WasmRT["浏览器端 Worker 运行时 (ONNX Runtime Web + VTL WASM)"]
  end

  subgraph Proxy["Node Proxy (server/proxy.mjs + portable.mjs + *-encoding.mjs)"]
    GuardProxy["64 MiB 限流 + 回环 Host/Origin/CSRF 校验 + 令牌注入 + FFmpeg 编码"]
  end

  subgraph Py["Python Engine (engine/, 开发态 8765 / 免安装动态端口)"]
    Validator["统一量纲与越界守卫 (engine/validation.py)"]
    VtlPool["VTL 2.4 作用域租借池 (engine/dense_channel.py)"]
    OnnxPool["纯 ONNX Runtime M33 热插拔管理器 (9 核心槽位)"]
  end

  UI --> Store --> Client
  Client -->|桌面 / 本地开发| GuardProxy --> Validator
  Client -->|静态网页版| WasmRT
  Validator --> VtlPool
  Validator --> OnnxPool
```

<details>
<summary><strong>展开查看：仓库目录结构与四大核心独立包说明</strong></summary>

```text
VoxFigura/
├── src/                         # Vue 3 + TypeScript 工作台主界面与状态管理（含三语 i18n）
│   ├── assets/surface-art/      # 八套设计风格专属材质与导览纹理图谱
│   ├── components/              # 科研模块、14D M33 高级声门面板、编曲剪辑、发音卡工坊、AI 助手
│   ├── data/                    # 33D/27D 与 32D IPA 契约、浏览器推理 Worker、149 条 GB/T 7714 致谢
│   ├── editions/                # 单一开源版入口 (@vocalcut/edition: public)
│   ├── i18n/                    # 简体中文 / English / 日本語 工作台语言表与运行时切换
│   ├── styles/                  # CSS Token 真源、8 套皮肤、30 套色板、明暗主题与壁纸系统
│   └── views/                   # 首页、发音探索、关于、使用说明、技术报告与设置中心
├── packages/
│   ├── core-ts/                 # @vocalcut/core：48 kHz 整数采样、qTA、抢拍、VoQS、TextGrid、RFC 6902
│   ├── g2p-ts/                  # @vocalcut/g2p：10 套汉语注音、21 套古汉语拟音 (mc-qieyun-v1)、方言 (sinitic-dialects-v1)、韩语 (ko-mfa-v2)、CMUdict、日语声调与 5 种简谱 DSL
│   ├── vocal-tract-view/        # 零框架耦合 2D/3D 声道几何视口包 (mountVocalTract + demo.html + 三语标签)
│   └── model-adapters/          # @vocalcut/model-adapters：VocalEngineTransport 与 M27Adapter
├── server/                      # Node 本地代理 (鉴权、超时分级、发音卡/剪辑 FFmpeg 导出、免安装入口)
├── engine/                      # Python 本地物理与 ONNX 推理服务 (VTL 2.4 + M33 24kHz 9 模热插拔)
├── src-tauri/                   # Tauri 2 (WebView2) Windows x64 单文件桌面壳 (含 Job Object KILL_ON_JOB_CLOSE 进程清理)
├── website/                     # VoxFigura 三语官网静态页、致谢页、示例音视频及《离骚》/《诗经》专题演示
├── public/                      # 静态资源 (PTBIPAPlus/Doulos SIL/五度调号字体、JD2 资产、词典分片、MediaPipe WASM)
├── scripts/                     # 引擎启动、三语与发布守卫校验、词典构建与 Windows 免安装包组装/验收脚本
└── docs/                        # 架构规范、编码规范、三语术语表、双端同步规划、打包规范、媒体与界面截图
```

</details>

更多工程规范与各子模块独立开发者文档请参阅：

### 子模块独立文档（GitHub Module READMEs）
- [packages/core-ts/README.md](./packages/core-ts/README.md) — `@vocalcut/core`：48 kHz 整数采样、qTA、抢拍调度、`retime()` 与 RFC 6902 命令总线内核
- [packages/g2p-ts/README.md](./packages/g2p-ts/README.md) — `@vocalcut/g2p`：10 套汉语注音、21 套古汉语拟音（`mc-qieyun-v1`）、多地方言（`sinitic-dialects-v1`）、CMUdict、韩语 `ko-mfa-v2`、日语声调分片 `ja-accent-v1`、粤拼、西班牙语与简谱解析
- [packages/vocal-tract-view/README.md](./packages/vocal-tract-view/README.md) — `@vocalcut/vocal-tract-view`：零框架耦合 2D/3D 声道几何视口组件（附 `demo.html`、`manifest.json` 与三语标签）
- [packages/model-adapters/README.md](./packages/model-adapters/README.md) — `@vocalcut/model-adapters`：`VocalEngineTransport` 与 `M27Adapter` 双传输适配及量纲守卫
- [engine/README.md](./engine/README.md) — Python 3.11 本地 VTL 2.4 + VoxFigura Core 2.3（M33 · V5.1-Hybrid-TD-FIR 24 kHz）九模 ONNX 推理服务
- [server/README.md](./server/README.md) — Node.js 代理、FFmpeg 音视频编码、便携服务与托管 AI 代理 (`hosted-ai.mjs`)
- [src-tauri/README.md](./src-tauri/README.md) — Tauri 2 (WebView2) Windows x64 单文件自解压桌面启动壳
- [scripts/README.md](./scripts/README.md) — 开源版构建、三语校验、产物校验、网页模型锁校验与便携 EXE 打包验收脚本

### 工程规范、贡献指南与合规文档
- 贡献指南与多语言术语表：[CONTRIBUTING.md](./CONTRIBUTING.md) · [docs/i18n-glossary.md](./docs/i18n-glossary.md)
- 系统架构与接口契约：[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) · [docs/CODING_STANDARDS.md](./docs/CODING_STANDARDS.md) · [docs/MODEL_INTERFACE_SPEC.md](./docs/MODEL_INTERFACE_SPEC.md)
- 网页与桌面同源交付规划：[docs/browser-desktop-parity.md](./docs/browser-desktop-parity.md) · [docs/OPEN_SOURCE_REPRODUCIBILITY_GUIDE.md](./docs/OPEN_SOURCE_REPRODUCIBILITY_GUIDE.md)
- Windows 单文件免安装打包规范：[docs/PACKAGING_WINDOWS.md](./docs/PACKAGING_WINDOWS.md)
- 开源基线复用与创新披露：[DISCLOSURE.md](./DISCLOSURE.md) · [THIRD_PARTY.md](./THIRD_PARTY.md)

---

## 快速开始与多端部署

### 方式一：Windows x64 单文件免安装桌面版（v1.2.1）

内置基于 **Tauri 2（WebView2）+ 嵌入式 Python 3.11 + Node + 7zr LZMA2** 的单文件免安装桌面壳。用户双击单个 `.exe` 即可直接以独立桌面窗口启动（自动展开至 `%LOCALAPPDATA%/VoxFigura/Portable`、隐藏后端控制台终端、支持简中/英/日三语实时切换、任务栏图标随主题实时同步，并通过 Windows Job Object `KILL_ON_JOB_CLOSE` 在窗口退出或异常终止时自动清理本地代理与引擎进程），内置 VTL 2.4、Core 2.3（M33）全套 9 槽位纯 ONNX 模型（`81.46 M / 161.58 MiB`）、完整参考录音库、FFmpeg 音视频编码及本地《汉字音典》`APK / DB` 只读挂载，支持界面按需一键下载 `SenseVoice-Small` 离线转写模型。

- **直接下载（v1.2.1）**：[官网高速下载](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-public-1.2.1-win-x64-cpu-api-local.exe) · [GitHub Releases](https://github.com/Nephelium/VoxFigura/releases)
- **成品校验**：随 GitHub Releases 成品安装包附带 `.exe.sha256` 校验文件。

从源码构建单文件免安装版（需具备 Rust / MSVC 工具链及 `scripts/portable/inputs.lock.json` 锁定输入）：

```bash
npm run portable:public
```

### 方式二：Android 离线客户端（v1.2.1）

面向移动端和平板的原生打包版（Android 8.0+，ARM64 / x86_64），同步 **v1.2.1（Core 2.3 M33）**：全量版内置全部 9 个 Core 2.3 离线神经模型（`81.46 M / 161.58 MiB`）、全链路 IPA 超音段与附加符号及多格式音频解码、21 套古汉语拟音、Kotlin Float64 解耦 200 Hz 视觉声道重定向与多声部合唱海报、Android 原生 MediaCodec（H.264 硬件加速 + AAC-LC）Fast-Start 1080p MP4 成片与动态发音卡及 M4A 导出、持久化词典备份、内嵌 FTS5 原生 SQLite 与原生 C++ VTL 2.4 几何引擎，支持竖横屏与平板适配、长视频防息屏与内置自动更新：

- **直接下载（v1.2.1）**：[全量离线 APK](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-android-1.2.1-offlineFull-release.apk) · [精简按需版 APK](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-android-1.2.1-lite-release.apk) · [Nephelium/VoxFigura-Android Releases](https://github.com/Nephelium/VoxFigura-Android/releases)

### 方式三：从源码本地全栈开发运行

**环境要求**：
- **Node.js** `>= 20`（推荐 22 LTS 或 24）
- **Python** `3.11`（运行本地物理求解与 ONNX 引擎需要，核心依赖 `numpy`、`scipy`、`onnxruntime`、`soundfile`、`pillow`）
- **可选原生/模型组件**：依据仓库开源边界，大型 `.onnx` 权重、VTL `.dll` 原生库与个人参考录音不直接提交至 Git 源码库，可放置于 `engine/model_bundle/` 与 `engine/vtl_native/native/`，或启动后在「设置中心 → 声学引擎与模型」通过「从文件夹装载 / 换模」热挂载。

```bash
# 1. 克隆仓库并安装前端依赖
git clone https://github.com/Nephelium/VoxFigura.git
cd VoxFigura
npm install

# 2. 启动 Python 本地物理与 ONNX 推理引擎（端口 8765）
npm run engine

# 3. 另开终端启动公开版 Node 本地代理（端口 3001）
npm run server

# 4. 另开终端启动公开版前端开发服务器（默认 http://127.0.0.1:5173/）
npm run dev
```

如果仅需体验纯前端或纯浏览器推理，跳过第 2、3 步直接执行 `npm run dev:web` 即可打开静态网页工作台。

### 常用构建与验证命令

```bash
# TypeScript 全量类型检查、Vitest 单元测试、三语对账与发布守卫校验
npm run typecheck
npm test
npm run check:i18n
npm run check:publish-guard

# 本地体验纯浏览器推理，无须启动 Node 代理或 Python 引擎
npm run dev:web

# 构建官网与 GitHub Pages 自动部署的开源标准静态网页版（输出至 dist-public/，含产物与模型校验）
npm run build

# 如需用静态前端连接自托管引擎，使用 npm run build:engine（输出至 dist-public-engine/）

# Python 引擎单元测试
python -B -m unittest discover -s engine/tests
```

### 在本机体验完整模型静态网页版

已有工程模型注册表、冻结权重、参考库和桌面引擎 Python 环境时，可执行以下 PowerShell 命令准备派生资产并在纯浏览器中验收完整推理（访客打开成品时无须安装 Python）：

```powershell
python -B -X utf8 scripts/prepare-browser-measurements.py
python -B -X utf8 scripts/prepare-browser-ipa-reference.py
$env:VITE_BASE_URL='/VoxFigura/'
npm run build:web:local
npx vite preview --mode web-local --host 127.0.0.1 --port 4327 --strictPort
```

访问 `http://127.0.0.1:4327/VoxFigura/`。自托管静态版时，建议配置 `Cross-Origin-Opener-Policy: same-origin` 与 `Cross-Origin-Embedder-Policy: credentialless` 响应头以启用多线程 WASM（GitHub Pages 首次打开时由同源 Service Worker 自动刷新一次开启多线程，不支持隔离时自动退回单线程）。生成目录 `.cache/web-local/` 包含本机研究配置的个人声纹与参考数据，仅供本机使用。

### 方式四：多端部署方案对比

VoxFigura 的前端（Vue 3 + Three.js + ECharts + MediaPipe WASM + ONNX Runtime Web）与后端推理引擎天然解耦，项目已内置 `.github/workflows/pages.yml` 与 `VITE_BASE_URL` 子路径适配：

| 部署方案 | 核心定位与引擎 | 可直接使用的能力 | 入口 |
| :--- | :--- | :--- | :--- |
| **官网专题与国内在线镜像** | **开源标准静态网页版**（浏览器 Pyodide VTL 2.4 WASM + 同源 9 槽位 Core 2.3 M33 24 kHz ONNX 模型链）+ 免配置限流托管 AI + 简/英/日三语官网与致谢页 | 直达通用「发音探索」多格式文献阅读（PDF/Word/Excel/维基）、《汉字音典》按点搜索拉取与 2.1 万字上古规则生成器、24 kHz 流式合成（含 `600–3200 Hz` 与 `< 80 Hz` 扩展）、33D 实录反演、音标表、连续统、简谱编曲与浏览器零后端 PNG / GIF / MP4 发音卡及视频成片导出 | [官网首页](https://www.phonetictoolbox.com/voxfigura/) · [国内 App](https://www.phonetictoolbox.com/voxfigura/app/) · [致谢与文献](https://www.phonetictoolbox.com/voxfigura/credits/) |
| **GitHub Pages 海外镜像** | **同源开源标准静态网页版**（由 `.github/workflows/pages.yml` 自动校验 `check:i18n` 并构建 `website/` + `npm run build` 部署至 `VITE_BASE_URL=/VoxFigura/app/`） | 与国内官网 `/voxfigura/app/` 功能与三语路由（`/en/`、`/ja/`、`/credits/`）同源同步；首次访问自动开启多线程 WASM 与 IndexedDB 缓存，零安装开箱体验 | [GitHub Pages 官网](https://nephelium.github.io/VoxFigura/) · [GitHub Pages App](https://nephelium.github.io/VoxFigura/app/) · [致谢与文献](https://nephelium.github.io/VoxFigura/credits/) |
| **Windows 单文件桌面版 (v1.2.1)** | **完整端侧引擎**（Tauri 2 WebView2 + Job Object + Node + Python 3.11 + **Core 2.3 M33 24 kHz 九模 ONNX** + FFmpeg） | 100% 全功能：24 kHz V5.1-Hybrid-TD-FIR 神经合成、252 严式与歌唱对齐、14D VoQS 调音台、本地《汉字音典》`APK / DB` 只读挂载、按需 `SenseVoice-Small` 转写、1080p MP4/GIF/FLAC 导出 | [下载 EXE](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-public-1.2.1-win-x64-cpu-api-local.exe) · `npm run portable:public` |
| **Android 离线客户端 (v1.2.1)** | **移动端离线客户端**（Android 8.0+ · ARM64 / x86_64 · 全量 9 模 Core 2.3 + 原生 MediaCodec H.264/AAC MP4 + FTS5 原生 SQLite + 原生 C++ VTL 2.4） | Core 2.3 全量离线推理与 200 Hz 视觉声道重定向、全链路 IPA 超音段与 21 套古音、持久化词典备份、原生 1080p MP4/M4A 导出与自动更新 | [全量 APK](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-android-1.2.1-offlineFull-release.apk) · [Android Releases](https://github.com/Nephelium/VoxFigura-Android/releases) |
| **Linux / 自托管源码部署** | Vue 3 前端 + Node 代理 + Python ONNX 引擎 | 适合科研实验室工作站与教学课程集中部署 | [server/README.md](./server/README.md) · [engine/README.md](./engine/README.md) |

---

## 同源生态：PhoneticToolbox v3

**PhoneticToolbox（语音学工具箱）** 是由同一作者开发的桌面实验语音学平台（Vue 3 + PyQt6 / Qt WebEngine，GPL-3.0-or-later），集成录音采集、EGG 喉电图分析、Klatt 合成、批量参数提取、MFA 自动对齐、论文精读与中国方言地图等 19 个高频工具。VoxFigura 沿用了其中的国际音标表 Plus 体系、多语注音方案、2D/3D 声道组件与 `PTBIPAPlus` 字体。

- 官方网站：https://www.phonetictoolbox.com/
- 开源仓库：https://github.com/Nephelium/PhoneticToolbox

---

## 开源许可与学术致谢

- **主工程与核心独立包**：采用 [GPL-3.0-or-later](./LICENSE) 开源许可。
- **专用音标与界面字体**：`PTBIPAPlus`、`Doulos SIL`、`Noto Sans/Serif SC`、`Inter`、`Lora`、`JetBrains Mono` 均遵循 SIL OFL 1.1 随原许可文本分发。
- **上游研究与开源致谢**：本项目依托 **VocalTractLab 2.4**（Peter Birkholz 等）、**PhoneticToolbox v3**（井立文）、Ball / Esling / Dickson (2018) **VoQS** 体系、Prom-on et al. (2009) **qTA** 模型、Praat / Parselmouth、CHIMERA、SwiftF0、DPDFNet2、MediaPipe、SenseVoice-Small、`pdf.js`、Three.js、Apache ECharts、Salamander Grand Piano v3、STK、CMUdict、Open JTalk / NAIST-JDIC、Rime Cantonese 与 Unicode Unihan 等开源软件与公开语料构建，并对 **[《汉字音典》（osfans/MCPDict）](https://github.com/osfans/MCPDict)** 提供仅限用户端外链拉取或本地只读挂载的零内置桥接兼容（仓库本身零内置、不托管其原表）。工作台内置 **149 条** 可检索、可一键复制的 GB/T 7714 学术文献与开源致谢清单，并同步发布于官方在线致谢与文献页（[国内官网镜像](https://www.phonetictoolbox.com/voxfigura/credits/) · [GitHub Pages 镜像](https://nephelium.github.io/VoxFigura/credits/)）；完整第三方许可边界见 [THIRD_PARTY.md](./THIRD_PARTY.md) 与 [DISCLOSURE.md](./DISCLOSURE.md)。

### 引用建议

如果你在教学、论文或实验中使用了 VoxFigura，可按以下格式引用：

```bibtex
@software{jing2026voxfigura,
  author  = {Jing, Liwen},
  title   = {VoxFigura: A Physical Vocal-Tract-Driven Workbench for Experimental Phonetics, Articulation Inversion, and Vocal Synthesis},
  year    = {2026},
  version = {1.2.1},
  url     = {https://github.com/Nephelium/VoxFigura},
  license = {GPL-3.0-or-later}
}
```

---

## 联系方式与交流

- **邮箱**：[jinglw3@mail2.sysu.edu.cn](mailto:jinglw3@mail2.sysu.edu.cn)
- **QQ 交流群**：`PhoneticToolbox & VoxFigura`（群号：`698116028`）
