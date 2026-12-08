/**
 * VoxFigura Core 1.0.0 (M33 · 24 kHz) + v1.0.1/v1.0.2 Runtime Extensions
 * Model Training Technical Report, Architecture Specs, 33D Physical Control Space,
 * 32D Strict-Narrow IPA Features, Official Multilingual & Physical Corpus Inventory,
 * Detailed 7-Model Training Recipes, Runtime DSP Guards, Benchmarks & ONNX Contracts.
 *
 * Covers the 7 self-trained M33 ONNX models bundled in `engine/model_bundle/models/<Slot>/`
 * (and mirrored to static web `assets/web-synthesis/inputs.lock.json`, with optional
 * override via `.cache/local-model-registry.json`).
 * Also maintains `LOCAL_MODEL_SPECS` (9 runtime slots incl. third-party DPDFNet / SwiftF0)
 * for `SettingsView.vue`.
 */

import { APP_BRAND_NAME } from './app-branding';

export interface LocalModelSpec {
  name: string;
  paramsM: number;
  sizeMb: number;
  precision: 'FP16' | 'FP32' | 'ONNX';
  role: string;
  pipelineStage: string;
  cpuLatencyMs: number;
  trainSteps: string;
  bestMetric: string;
  optionalSlot?: boolean;
  webModules?: string;
}

/**
 * Default 9-slot local pure-ONNX runtime matrix (used by SettingsView.vue;
 * includes third-party DPDFNet & SwiftF0 frontends alongside the 7 self-trained M33 models).
 */
export const LOCAL_MODEL_SPECS: readonly LocalModelSpec[] = [
  {
    name: 'Vox2Tract-Lite',
    paramsM: 12.04,
    sizeMb: 23.17,
    precision: 'ONNX',
    role: '16 kHz 语音反演为 50 Hz 33 维 M33 声道与声门动态轨迹及 65 段声道截面积（零 WavLM）',
    pipelineStage: '33D 声道反演',
    cpuLatencyMs: 34.07,
    trainSteps: 'Student XL 104,000 步蒸馏自 R2-Trill 教师',
    bestMetric: 'dev MAE 0.09238 · R²(33) 0.7299 · EMA JA PCC 0.5012',
    webModules: '声道重建与切音 · 发声调音台 · 实时麦克风反演',
  },
  {
    name: 'Vox2Align-Lite v2',
    paramsM: 19.29,
    sizeMb: 37.1,
    precision: 'ONNX',
    role: '多语种 252 音标集严式 IPA 音素边界强制对齐、无文本自动标音与静音门控',
    pipelineStage: '252 严式 IPA 对齐',
    cpuLatencyMs: 34.18,
    trainSteps: '10L Conformer v3_robust（105.72 h 严式记音 + 室内背景噪声鲁棒 · 不含歌唱）',
    bestMetric: 'AISHELL-3 音节 11.6 ms (93.8%) · TIMIT Phone MAE 8.25 ms · ZH 8.96 ms · 噪声 sp_fp 0.0002',
    webModules: '声道重建原文对齐与 TextGrid · 发声调音台原文对齐 · 录音切音准备',
  },
  {
    name: 'Tract2Vox-Lite',
    paramsM: 22.75,
    sizeMb: 43.57,
    precision: 'ONNX',
    role: '33 维声道声门轨迹与 512 维声纹驱动的 24 kHz V5-Hybrid-TD-FIR 混合时域神经声码器',
    pipelineStage: '24 kHz 神经声码器',
    cpuLatencyMs: 38.66,
    trainSteps: 'V5-Hybrid-TD-FIR 16,000 步（承接 V3.3-Whisper-Clean 6k · 纯时域最小相位 FIR）',
    bestMetric: 'PT val Mel24 0.51084 · WavLM-L24 0.9086 · Spk 0.8539 · ORT 142.2 ms E2E',
    webModules: '语音合成工作台 · 发声调音台 · 编曲工作台 · 声道重建重合成 · 发音卡 · 实时变声',
  },
  {
    name: 'Vox2Spk-Lite',
    paramsM: 4.59,
    sizeMb: 8.79,
    precision: 'ONNX',
    role: '跨发声态解耦的 512 维说话人声纹编码器（Vox2Spk-v3.1，保持跨发声态与 DPDF 鲁棒性）',
    pipelineStage: '音色声纹编码',
    cpuLatencyMs: 5.44,
    trainSteps: 'Vox2Spk-v3.1 全库跨发声态与 DPDFNet 双视角精调（10,000 步）',
    bestMetric: 'EER 3.03% · 跨发声态 JVS_m +0.5468 · DPDF 跨视角 EER 0.00%',
    webModules: '工作台参考音色提取 · 发声调音台双声纹混合 · 实时变声目标音色',
  },
  {
    name: 'IPA2Tract-Lite',
    paramsM: 11.11,
    sizeMb: 21.35,
    precision: 'ONNX',
    role: '基于 32 维严式 IPA 特征、4 维塞音构音子阶段与 3 阶临界阻尼 qTA 基线的 33 维协同构音规划（v4）',
    pipelineStage: '33D 协同构音规划',
    cpuLatencyMs: 55.09,
    trainSteps: 'v4 28,000 步（81,692 真人实录 + 2,400 颤音 + 最小截面积闭塞库）',
    bestMetric: 'val MAE33 0.06748（较 qTA 降 25.11%）· 闭塞中位 0.0119 cm²',
    webModules: '工作台文本/IPA 协同构音 · 关键帧固定编辑 · 动态发音构型查询',
  },
  {
    name: 'DPDFNet',
    paramsM: 2.58,
    sizeMb: 10.01,
    precision: 'ONNX',
    role: '实录语料前端 48 kHz 实时宽带语音增强与底噪抑制（第三方开源前置增强）',
    pipelineStage: '音频前端降噪',
    cpuLatencyMs: 1.33,
    trainSteps: '预训练开源流式 ONNX（10 ms 帧长）',
    bestMetric: '48 kHz 实时宽带降噪 · 3s/300 帧累计 ORT 398.8 ms',
  },
  {
    name: 'Text2Prosody-Lite',
    paramsM: 6.37,
    sizeMb: 12.31,
    precision: 'ONNX',
    role: '8 类语言与记音槽位（中/英/日/韩/阿/波斯语、通用严式 IPA 及静音占位）长音对比与相对半音韵律预测（v3）',
    pipelineStage: '多语与 IPA 韵律',
    cpuLatencyMs: 7.3,
    trainSteps: 'v3 36,000 步（148,622 训 / 18,260 验 · 东京日语高低重音 100%）',
    bestMetric: 'val_score 2.8494 · 日语时长 17.84 ms (F0 r=0.8866) · 中文 22.31 ms (F0 r=0.7653)',
    webModules: '主工作台多语与无标调 [IPA] 韵律预测 · 编曲工作台节拍音素时长',
  },
  {
    name: 'Tract2Area-Proxy',
    paramsM: 1.51,
    sizeMb: 2.91,
    precision: 'ONNX',
    role: '百万级 R21 构型 20 维声道→6 维紧缩区最小截面积与 50 段口咽声道截面积可微物理代理',
    pipelineStage: '可微物理守卫',
    cpuLatencyMs: 1.69,
    trainSteps: '80 epochs / 1,000,000 训练构型 + 30,000 验证构型',
    bestMetric: '6 区均值 R² 0.99805 · 紧缩区 MAE 0.00975 cm² · 50 管 0.04279 cm²',
    webModules: '关键帧 6 区最小截面积代理检查 · IPA2Tract v4 训练闭塞守卫',
  },
  {
    name: 'SwiftF0',
    paramsM: 0.03,
    sizeMb: 0.13,
    precision: 'ONNX',
    role: '超轻量低延迟基频估计前端（第三方开源基频前端，配合 WideF0 LP 残差外延至 20–1200 Hz）',
    pipelineStage: '基频提取前端',
    cpuLatencyMs: 6.96,
    trainSteps: '预训练开源 ONNX 0.3.0',
    bestMetric: '29.9K 参数 · 50 Hz 帧同步提取 + WideF0 周期倍增与高频鉴别',
  },
] as const;

/** All 9 runtime ONNX slots are active in VoxFigura Core 1.0.0 Settings matrix. */
export const OPTIONAL_LOCAL_MODEL_SPECS: readonly LocalModelSpec[] = [] as const;

export const LOCAL_MODEL_TOTALS = {
  count: LOCAL_MODEL_SPECS.length,
  totalParamsText: '80.27 M',
  totalSizeText: '159.34 MiB',
} as const;

/**
 * Strictly the 7 self-trained M33 ONNX models currently live on the web version
 * (measured directly from `.cache/custom-models/m33_v1/*.onnx`).
 */
export const SELF_TRAINED_MODEL_SPECS: readonly LocalModelSpec[] = LOCAL_MODEL_SPECS.filter(
  (m) => m.name !== 'DPDFNet' && m.name !== 'SwiftF0',
).map((m) => (m.name === 'Vox2Spk-Lite' ? { ...m, paramsM: 4.6 } : m));

export const SELF_TRAINED_MODEL_TOTALS = {
  count: SELF_TRAINED_MODEL_SPECS.length,
  totalParamsText: '77.67 M',
  totalSizeText: '149.20 MiB',
} as const;

export const MODEL_TRAINING_REPORT_META = {
  version: '技术报告 · Core 1.0.0 M33 + v1.0.2 运行时扩展 (2026-12-08)',
  suiteName: 'VoxFigura Core 1.0.0（M33 · 24 kHz 桌面与网页同源 7 模体系 + v1.0.1/v1.0.2 运行时守卫）',
  geometryStandard:
    'VocalTractLab 2.4 原生 R21 20 维声道（含独立舌根 TRX / TRY 与独立喉位高度 LH）+ G2019 13 维声源（含 DP / SKEW / REG / ASP_G / ASP_TILT / SHIM）+ 外置宽域对数 F0（声学分析 20–1200 Hz，VTL 2.4 物理声门 40–600 Hz，v1.0.1/v1.0.2 神经声码扩展至 3200 Hz）；50 Hz 神经帧率、200 Hz 物理声管步长、24 kHz 神经直出与 48 kHz 工程整数采样重采样',
  hardwareEnv:
    '单卡 NVIDIA GeForce RTX 5090 Laptop GPU (24 GB VRAM) · Python 3.11 · PyTorch + CUDA · 桌面与纯静态网页端统一运行纯 ONNX Runtime / Web（零 PyTorch 运行时依赖）',
  cpuBenchmarkProtocol:
    '统一 ONNX Runtime（CPUExecutionProvider，默认捆绑目录 engine/model_bundle/models/<Slot>/ 与静态网页同源 FP16s，可经 .cache/local-model-registry.json 热挂载；intra_op=4 / inter_op=1，ORT_ENABLE_ALL）实测标准 3.0 s / 150 帧（Text2Prosody 取 40 音素）纯前向中位耗时：Vox2Tract-Lite 34.07 ms（孤立导出验证 24.3 ms）、Vox2Align-Lite v2 (v3_robust) 34.18 ms、Tract2Vox-Lite V5 38.66 ms、Vox2Spk-Lite 5.44 ms（导出测 3.58 ms）、IPA2Tract-Lite v4 55.09 ms（导出测 55.97 ms）、Text2Prosody-Lite v3 7.30 ms（导出测 9.03 ms）、Tract2Area-Proxy v2 1.69 ms（导出测 1.27 ms）。其中 Tract2Vox-Lite V5 含 GlottisNSF24kV5 谐波激励、100 Hz iSTFT 与纯时域因果最小相位 FIR 滤波的 3.0 s 全链路端到端 CPU 耗时在 4 线程工作台实测为 110.78 ms，孤立导出校验 onnx_verify.json 为 142.22 ms（RTF 0.0474），A/B 基准环境为 152.2 ms，三路对照评测器下为 197.5 ms（RTF 0.0658）。',
  updatedNote:
    '本报告严格对应当前桌面引擎与静态网页端同源上线的 7 项自研纯 ONNX 模型（合计 77,669,998 ≈ 77.67 M 参数、149.20 MiB FP16s，零 PyTorch 依赖）：打通 33 维 M33 解耦物理控制、252 音标集严式 IPA 抗室内背景噪声对齐（v3_robust + 4 语种 LogSumExp Viterbi）、8 语种长短音与东京日语高低重音韵律、Xu Yi 3 阶临界阻尼 qTA 构音规划、Tract2Vox-Lite V5-Hybrid-TD-FIR 24 kHz 混合时域声码器，以及 v1.0.1/v1.0.2 中高基频防沙哑与 600–3200 Hz 宽域/极低嘎裂运行时 DSP 守卫。',
} as const;

export interface ModelZooRow {
  name: string;
  tier: '核心 7 模';
  arch: string;
  params: string;
  weightSize: string;
  schedule: string;
  webUsage: string;
  metrics: string;
}

export const FULL_MODEL_ZOO: readonly ModelZooRow[] = [
  {
    name: 'Vox2Tract-Lite (M33 Student XL)',
    tier: '核心 7 模',
    arch: '169D Stem(2×Conv1d) + 8×Conformer-224 (heads=4, k=31, GN=8) + 2×ConvNeXt1D(k=15)',
    params: '12.04 M',
    weightSize: '23.17 MiB (FP16s)',
    schedule: 'R2-Trill 教师 104,000 步蒸馏',
    webUsage: '声道重建与切音、发声调音台、实时麦克风声道反演',
    metrics: 'dev MAE 0.09238 · R²(33) 0.7299 (声道 0.7267 / 声源 0.7349) · EMA JA PCC 0.5012 · ORT 34.07 ms',
  },
  {
    name: 'Vox2Align-Lite v2 (M33 252 严式)',
    tier: '核心 7 模',
    arch: '169D Stem + lang_emb(10) + 10×Conformer-256 (heads=4, k=31) + 2×ConvNeXt1D + 6 头',
    params: '19.29 M',
    weightSize: '37.10 MiB (FP16s)',
    schedule: 'v3_robust（105.72 h 严式记音 + 非对称室内背景噪声/静音抑制精训 16,000 步）',
    webUsage: '声道重建原文对齐与 TextGrid 导出、发声调音台原文对齐、录音切音',
    metrics: '引导 80.68% / 无文本 80.45% · 语种 99.50% · TIMIT MAE 8.25 ms · ZH 8.96 ms (音节 11.6 ms) · 噪声 sp_fp 0.0002 · ORT 34.18 ms',
  },
  {
    name: 'Tract2Vox-Lite (V5-Hybrid-TD-FIR 24k)',
    tier: '核心 7 模',
    arch: 'GlottisNSF24kV5 + 6×Conformer-320 + 7×SpeakerFiLM + GlottisFiLM + up_2x + 复数谐波 Vocos & 纯时域最小相位 FIR (fir_len=384)',
    params: '22.75 M',
    weightSize: '43.57 MiB (FP16s)',
    schedule: '承接 V3.3-Whisper-Clean 6k → V5 16,000 步（WavLM-L6/L24 + 50% 学生闭环 + 纯净人声目标）',
    webUsage: '主工作台语音合成、发声调音台、编曲工作台、声道重建重合成、发音卡与实时变声',
    metrics: 'PT val Mel24 0.51084 / L24 0.9086 / Spk 0.8539（ONNX 0.51115 / 0.9079）· Cyc 0.01456 · E2E corr 0.999999 · ORT 38.66 ms (E2E 110.8–142.2 ms)',
  },
  {
    name: 'Vox2Spk-Lite (Vox2Spk-v3)',
    tier: '核心 7 模',
    arch: 'ECAPA-TDNN（80-Mel 类 CMN + 3×SE-Res2Block C=512 + MFA 640 + ASP → 512D L2 声纹）',
    params: '4.60 M',
    weightSize: '8.79 MiB (FP16s)',
    schedule: 'v3.1 多发声态/DPDF 精调（门控优选）',
    webUsage: '工作台参考音色提取（配 SwiftF0 中位基频匹配）、调音台双声纹插值、实时变声',
    metrics: 'EER 3.03% · JVS 跨发声态边界 +0.5468 · 跨发声态同说话人 0.7269 · DPDF 跨视角 EER 0.00% · ORT 5.44 ms',
  },
  {
    name: 'IPA2Tract-Lite (v4 · qTA + 构音阶段)',
    tier: '核心 7 模',
    arch: '108D 构音阶段条件 + 6×Conformer-256 (k=15) + BiGRU(128×2) + 零初始化残差 + Xu Yi 3 阶 qTA',
    params: '11.11 M',
    weightSize: '21.35 MiB (FP16s)',
    schedule: 'v3 → v4 28,000 步（81,692 训 + 2,583 验实录 + 2,400 颤音）',
    webUsage: '工作台文本/IPA 协同构音规划、关键帧固定编辑、252 音标集动态/闭塞构型查询',
    metrics: 'val MAE33 0.06748 (+25.11% vs qTA) · 闭塞面积 0.1885 cm² (口腔中位 0.0119) · 清音 RA -0.0183 · ORT 55.09 ms',
  },
  {
    name: 'Text2Prosody-Lite (v3 · 多语种)',
    tier: '核心 7 模',
    arch: '114D (32D IPA + 10D 结构 + 4 嵌入) → 6×Conformer-192 (k=7) + BiGRU(96×2) → 时长串联双头',
    params: '6.37 M',
    weightSize: '12.31 MiB (FP16s)',
    schedule: '36,000 步（148,622 训 / 18,260 验）',
    webUsage: '主工作台多语与无标调 [IPA] 自然时长/韵律预测、编曲工作台节拍音素时长',
    metrics: 'val_score 2.8494 · JA 时长 17.84 ms (F0 r=0.8866) · ZH 时长 22.31 ms (F0 r=0.7653) · 东京日语高低重音 100% · ORT 7.30 ms',
  },
  {
    name: 'Tract2Area-Proxy (v2 · 百万构型)',
    tier: '核心 7 模',
    arch: 'Linear(20→384)+GELU + 5×ResMLP(384) + LN + 6 区/50 管 Softplus(β=6) 双头',
    params: '1.51 M',
    weightSize: '2.91 MiB (FP16s)',
    schedule: '80 epochs / 1,000,000 训 + 30,000 验 R21 构型',
    webUsage: '关键帧 6 区最小截面积实时代理检验、IPA2Tract v4 训练期闭塞守卫',
    metrics: '6 区均值 R² 0.99805 (鼻咽 0.99992 / 舌背 0.99919) · 紧缩 MAE 0.00975 cm² · 50 段声道 0.04279 cm² · ORT 1.69 ms',
  },
];

export interface ModelArchLayerRow {
  name: string;
  stage: string;
  params: string;
  family: string;
  cnn: string;
  rnn: string;
  attention: string;
  linear: string;
  highlight: string;
}

/** Exact PyTorch module counts directly measured on the 7 self-developed M33 models. */
export const MODEL_ARCHITECTURE_LAYERS: readonly ModelArchLayerRow[] = [
  {
    name: 'Vox2Tract-Lite',
    stage: '链路 A · 33D 反演',
    params: '12.04 M (12,039,874)',
    family: 'Conformer + ConvNeXt1D（零 WavLM / 零 RNN）',
    cnn: '28 层 Conv1d（含 2×ConvNeXt1D k=15）',
    rnn: '0（无 RNN）',
    attention: '8 层 ConformerBlock (d=224, h=4, k=31)',
    linear: '54 层',
    highlight: '165D 声学 + 4D WideF0 共振峰/周期特征直接驱动 8 层 Conformer，单次前向输出 33D 轨迹与 65 段声道（含鼻腔支管）截面积',
  },
  {
    name: 'Vox2Align-Lite v2',
    stage: '链路 A · 252 严式对齐',
    params: '19.29 M (19,292,325)',
    family: 'Conformer + ConvNeXt1D（零 RNN）',
    cnn: '34 层 Conv1d（含 2×ConvNeXt1D k=15）',
    rnn: '0（无 RNN）',
    attention: '10 层 ConformerBlock (d=256, h=4, k=31)',
    linear: '70 层',
    highlight: 'lang_emb(10) 语种条件与 6 路多任务头（帧/CTC 252 音标集、32D 特征、双边界、静音、语种）统一端侧推理',
  },
  {
    name: 'Tract2Vox-Lite (V5-Hybrid-TD-FIR)',
    stage: '链路 C · 24k 声码器',
    params: '22.75 M (22,752,951 ONNX / 22,754,871 PT)',
    family: 'ConformerHybridHNM24k（谐波复数 Vocos + 纯时域最小相位 FIR，零 RNN）',
    cnn: '25 层 Conv1d + 1 层 ConvTranspose1d (×2)',
    rnn: '0（无 RNN）',
    attention: '6 层 ConformerBlock (d=320, h=8, k=15) + 7 路 SpeakerFiLM + GlottisFiLM',
    linear: '56 层（含额外控制投影与谐波/相位/FIR 双流输出头）',
    highlight: 'GlottisNSF24kV5 物理门控 64 谐波 + 100 Hz 复数 Vocos 谐波流 + 纯时域因果最小相位 FIR 噪声流 (fir_len=384, -100 dB 静音)',
  },
  {
    name: 'Vox2Spk-Lite (v3)',
    stage: '声纹 · 跨发声态解耦',
    params: '4.60 M (4,595,072 ONNX / 4,600,960 PT)',
    family: 'ECAPA-TDNN（纯 CNN + 注意力统计池化）',
    cnn: '25 层 Conv1d（C=512, 3×SE-Res2Block d=2/3/4）',
    rnn: '0（无 RNN）',
    attention: '0（ASP 注意力统计池化 1920→128→640）',
    linear: '1 层（1280→512 + BN + L2）',
    highlight: '仅用逐句对数梅尔谱均值归一化（类 CMN）保留共振峰比例，SubCenter-AAM 与 DPDF/跨发声态拉近保持 EER 3.03% 与 JVS_m +0.5468',
  },
  {
    name: 'IPA2Tract-Lite (v4)',
    stage: '链路 B · 33D 构音',
    params: '11.11 M (11,112,097)',
    family: '残差 Conformer + BiGRU + qTA 物理基线',
    cnn: '18 层 Conv1d（Conformer 深度卷积）',
    rnn: '1 层 BiGRU (h=128×2)',
    attention: '6 层 ConformerBlock (d=256, h=4, k=15)',
    linear: '39 层',
    highlight: '108D 条件新增 4 维塞音构音子阶段，基于 Xu Yi 3 阶临界阻尼 qTA 基线预测残差，训练期受 6 区最小截面积守卫',
  },
  {
    name: 'Text2Prosody-Lite (v3)',
    stage: '链路 B · 多语种韵律',
    params: '6.37 M (6,365,047)',
    family: 'Conformer + 残差 BiGRU',
    cnn: '18 层 Conv1d（Conformer 深度卷积）',
    rnn: '1 层 BiGRU (h=96×2)',
    attention: '6 层 ConformerBlock (d=192, h=4, k=7)',
    linear: '43 层',
    highlight: '114D 多源音系与韵律特征输入（含 8 类语言与记音槽位、东京日语高低重音与长音标记），串联预测时长条件驱动停顿与 3 点相对半音 F0',
  },
  {
    name: 'Tract2Area-Proxy (v2)',
    stage: '物理守卫 · 截面积',
    params: '1.51 M (1,512,632)',
    family: '残差 MLP（纯线性物理代理）',
    cnn: '0',
    rnn: '0',
    attention: '0',
    linear: '13 层（in_proj + 5×ResMLP-384 + 双输出头）',
    highlight: '20 维原生 R21 声道→6 区最小截面积（R²=0.99805）与 50 段口咽主声道截面积 cm²，工作台 ORT 前向 1.69 ms（导出测 1.27 ms）',
  },
];

export interface ModelArchCard {
  id: string;
  name: string;
  badge: string;
  summary: string;
  blocks: Array<{ label: string; detail: string; accent?: boolean }>;
  designNote: string;
}

export const MODEL_ARCHITECTURE_CARDS: readonly ModelArchCard[] = [
  {
    id: 'vox2tract-lite',
    name: 'Vox2Tract-Lite（33D M33 学生反演模型）',
    badge: '12.04 M · 8×Conformer-224 + 2×ConvNeXt1D',
    summary: '以 50 Hz 165 维声学特征与 4 维 WideF0 周期线索直接驱动轻量主干，零 WavLM 与零 RNN 依赖，单次前向预测 33 维 M33 控制轨与 65 段声道（含鼻腔支管）截面积。',
    blocks: [
      { label: '165D 声学 + 4D WideF0 前端', detail: '80 rel-Mel + 80 Δ + 1 相对能量 + 4 宽带谱倾（165D）拼接 WideF0 [logF0, voiced, ac_1T, ac_2T]（4D）' },
      { label: '2×Conv1d Stem + 8×Conformer-224', detail: 'k=5/3 → 224D，8 层 Conformer (heads=4, conv_k=31, GroupNorm=8)', accent: true },
      { label: '2×ConvNeXt1D 精修 + 双输出头', detail: 'k=15, exp=3 局部协同精细化 → control_head(33) 输出 m33_norm，area_head(65) 输出 areas65_log1p' },
    ],
    designNote: '由 R2-Trill 教师模型在 464.45 h 物理合成、532.59 h 真实语料与 79,572 条飞轮数据上联合蒸馏 104,000 步，并混入 Clean / 轻噪 / DPDFNet 鲁棒增广。',
  },
  {
    id: 'vox2align-v2',
    name: 'Vox2Align-Lite v2（252 音标集严式 IPA 多语对齐）',
    badge: '19.29 M · 10×Conformer-256 + 2×ConvNeXt1D',
    summary: '面向 252 个肺部气流严式 IPA 音段，支持文本引导 Viterbi 强制对齐与无文本自动音素识别解码，并同步预测 32 维发音特征、双边界、静音与语种。',
    blocks: [
      { label: '169D 前端 + 10 语种条件嵌入', detail: 'acoustic_165 + pitch_4 经 2 层 Conv1d 投影至 256D，叠加 lang_emb(10→256)（35% 训期 Dropout 支持无语种提示解码）' },
      { label: '10×Conformer-256 + 2×ConvNeXt1D', detail: 'heads=4, conv_k=31, GN=8 建模长程音系上下文与邻音协同过渡', accent: true },
      { label: '6 路多任务对齐输出头', detail: 'phone_frame(252)、phone_ctc(252)、feat32(32)、bnd(2: 音素/音节)、speech(1)、lang(10)' },
    ],
    designNote: '在纯肺部 252 严式 IPA 核心数据集上增补 7,053 条 8 门控 AISHELL-3 连续普通话（总计 105.72 h，不含歌唱语料），并经 50/50 非对称长静音与有色室内背景噪声增广精训 16,000 步（v3_robust），配合 4 语种同位音类 LogSumExp 纯帧后验 Viterbi：Step 16,000 best.pt TIMIT 边界 MAE 8.25 ms（中位数 0.0 ms）、ZH 验证 8.96 ms（端到端音节 11.6 ms，≤40 ms 占 93.8%）、+0.8 s −36 dB 噪声误报 sp_fp 降至 0.0002。',
  },
  {
    id: 'tract2vox-v5',
    name: 'Tract2Vox-Lite（V5-Hybrid-TD-FIR 24 kHz 混合时域声码器）',
    badge: '22.75 M · GlottisNSF24kV5 + 6×Conformer-320 + 复数 Vocos & 纯时域 FIR',
    summary: '在 V3.3 谐波双流基础上引入纯时域因果最小相位 FIR 噪声滤波（fir_len=384, tail=48），由 33 维 M33 轨迹与 512 维声纹直出 24 kHz 全发声态高保真语音。',
    blocks: [
      { label: 'GlottisNSF24kV5 物理激励', detail: '24 kHz float64 相位积分：1–64 谐波（w_imp_decay=0.085 高频衰减较缓的嘎裂脉冲模型）与连续高斯白噪 n_wb', accent: true },
      { label: '6×Conformer-320 + 双重条件 FiLM', detail: 'ctrl_in(35→320) 融合 exc_down(513→320) → 6 层 Conformer 配 7 路 SpeakerFiLM(512→320) 与 GlottisFiLM(16→128)' },
      { label: 'Path A 谐波 Vocos + Path B 纯时域 FIR', detail: 'Path A 100 Hz 复数 Vocos + DC/Nyquist 边界频点强制置底（-20） → iSTFT；Path B noise_log_mag → 因果最小相位 FIR 重叠保留线性卷积 (-100 dB 静音)' },
    ],
    designNote: '承接 V3.3-Whisper-Clean (6k) 热启动（Parseval 偏置 -3.0489）并结合 WavLM-L6/L24、50% 实时 Student XL 闭环与跨说话人声音转换监督精调 16,000 步，彻底消除 STFT 相位重建伪影与停顿底噪。',
  },
  {
    id: 'vox2spk-v3',
    name: 'Vox2Spk-Lite（跨发声态解耦声纹编码器 v3.1）',
    badge: '4.59 M (ONNX 4,595,072) · ECAPA-TDNN (C=512, mfa=640)',
    summary: '纯卷积多尺度架构将任意发声态与去噪后语音映射至 512 维 L2 单位球面嵌入，兼顾同一说话人常态浊声/假声/耳语/嘎裂声的音色一致与不同说话人区分度。',
    blocks: [
      { label: '80-Mel 类 CMN + TDNN Stem', detail: '16 kHz → 80 维 50 Hz Slaney Log-Mel 仅做逐句对数梅尔谱均值归一化，保留个体声道共振峰轮廓 → Conv1d(80→512, k=5)' },
      { label: '3×SE-Res2Block 多尺度空洞卷积', detail: 'dilation = 2 / 3 / 4, scale = 4 + 通道 Squeeze-Excitation，聚合短瞬态与长元音共振信息', accent: true },
      { label: 'MFA + ASP → 512D 单位球面', detail: '拼接 3 块输出 (1536→640) → 注意力统计池化 (均值+标准差 1280D) → Linear+BN+L2 归一化' },
    ],
    designNote: '严格剔除单一录音室配音片段防止声纹过拟合单一音色，并在真实 clean 与 DPDFNet 双视角上同时训练，实现 0.00% DPDF 跨视角 EER。',
  },
  {
    id: 'ipa2tract-v4',
    name: 'IPA2Tract-Lite v4（33D 严式 IPA 协同构音规划）',
    badge: '11.11 M · cond_108 + 6×Conformer-256 + BiGRU + qTA',
    summary: '以 Xu Yi 3 阶临界阻尼 qTA 作为解析物理基线，显式引入 4 维塞音/塞擦音构音子阶段并由冻结 Tract2Area-Proxy v2 守护闭塞最小截面积。',
    blocks: [
      { label: '108 维构音阶段条件输入', detail: 'pf32(32) + pos4(4) + phase4(4: closure/release/aspiration/voiced) + f0v(2) + x_base_33(33) + pin_mask_33(33)' },
      { label: 'Xu Yi 3 阶 qTA + 零初始化残差主干', detail: 'Linear(108→256) → 6×Conformer(k=15) → BiGRU(128×2) → 零初始化 delta_head(256→256→33)，支持 pin_mask 0.90 锁定', accent: true },
      { label: '252 严式 IPA 构型与闭塞面积守卫', detail: '配套 canonical_m33_poses_narrow.json（78 闭塞构型 + 80 送气构型）+ 冻结 Tract2Area-Proxy v2 约束闭塞紧度' },
    ],
    designNote: 'v4 显式引入塞音闭塞加硬 qTA 时间常数（M33_CLOSURE_TAU_SEC）与 +5.0× 闭塞面积紧缩惩罚（az < 0.25 cm²），使闭塞期口腔最小面积中位数收紧至 0.0119 cm²；推理阶段由 v1.0.1 高基频守卫（>330 Hz）将未锁定常态浊声的声源维锚定至 200 Hz 参考前向。',
  },
  {
    id: 'text2prosody-v3',
    name: 'Text2Prosody-Lite v3（多语种与严式 IPA 韵律模型）',
    badge: '6.37 M · 6×Conformer-192 + BiGRU · 114D 输入',
    summary: '统一编码 8 类语言与记音槽位及东京日语高低重音/长短音标记，按音素预测对数时长后串联预测停顿与 3 点相对半音 F0 曲线。',
    blocks: [
      { label: '114 维多源音系与韵律特征输入', detail: '32D IPA + 10D 结构（含 is_long 长音位）+ 4 嵌入：语种(8→20)、声调重音(16→28)、标点(5→16)、角色(4→8)' },
      { label: '6×Conformer-192 + 残差 BiGRU', detail: 'Linear(114→192) → 6×Conformer(heads=4, conv_k=7) → BiGRU(96×2) + 残差相加与 LayerNorm', accent: true },
      { label: '时长条件串联三头输出', detail: 'dur_head 输出 log_dur，拼接 h(192)+log_dur(1)=193D 后驱动 pause_head(2) 与 f0_head(4: f0_st3 + voiced_logit)' },
    ],
    designNote: '在 148,622 条多语严式记音句上训练，日语东京高低重音（HTS 标注）匹配达 100.0%，日语时长 MAE 17.84 ms、基频相关系数 r=0.8866，中文时长 MAE 22.31 ms、基频相关系数 r=0.7653。',
  },
  {
    id: 'tract2area-v2',
    name: 'Tract2Area-Proxy v2（可微声道截面积物理代理）',
    badge: '1.51 M · 5×ResMLP-384 · R²=0.99805',
    summary: '在百万级 R21 JD2 构型上拟合 20 维声道控制到 6 关键紧缩区最小面积与 50 段口咽主声道完整面积函数的可微精确映射，ORT 前向耗时 1.69 ms。',
    blocks: [
      { label: '20 维 R21 声道归一化输入', detail: 'tract20_norm (B, T, 20)：涵括 HX..TS3 17 维与 TRX / TRY / LH 3 维独立扩展' },
      { label: 'Linear(20→384) + 5×ResMLP(384)', detail: '纯残差多层感知机：每块 LayerNorm → Linear(384→384) → GELU → Linear(384→384) + 跳跃连接', accent: true },
      { label: 'Softplus(β=6) 非负双输出头', detail: 'zone_head(6: min_oral / labial / coronal / dorsal / pharynx / nasal_port cm²) 与 tube_head(50 管面积 cm²)' },
    ],
    designNote: '在 1,000,000 训练构型与 30,000 验证构型上加入 12 类颤音与高收窄度扰动样本，紧缩关键区（≤0.30 cm²）拟合误差压至 0.00975 cm²，为训练期与端侧实时物理门控提供亚平方毫米精度依据。',
  },
];

export interface M33ParamSpec {
  idx: number;
  code: string;
  group: '声道 20 维' | '声源 13 维' | '外置宽域基频';
  min: string;
  max: string;
  neutral: string;
  unit: string;
  norm: string;
  meaning: string;
}

/** Compatibility alias for M33 33-dim contract + external wide-range F0 (from `experiments/m33_v2/m33_contract.py`). */
export type M27ParamSpec = M33ParamSpec;

export const M33_PARAMETER_SPECS: readonly M33ParamSpec[] = [
  // --- 0..19: 20 native R21 supraglottal tract dims (base 17 + TRX, TRY, LH) ---
  { idx: 0, code: 'HX', group: '声道 20 维', min: '0.0', max: '1.0', neutral: '0.50', unit: 'ratio', norm: '线性 [-1,1]', meaning: '舌骨前后位移比例（调控喉咽前后拉伸）' },
  { idx: 1, code: 'HY', group: '声道 20 维', min: '-6.0', max: '-3.5', neutral: '-4.75', unit: 'cm', norm: '线性 [-1,1]', meaning: '舌骨垂直高度' },
  { idx: 2, code: 'JX', group: '声道 20 维', min: '-0.5', max: '0.0', neutral: '-0.10', unit: 'cm', norm: '线性 [-1,1]', meaning: '下颌水平前伸位移' },
  { idx: 3, code: 'JA', group: '声道 20 维', min: '-7.0', max: '0.0', neutral: '-2.50', unit: 'deg', norm: '线性 [-1,1]', meaning: '下颌开口角度（负值为张口下拉）' },
  { idx: 4, code: 'LP', group: '声道 20 维', min: '-1.0', max: '1.0', neutral: '0.00', unit: 'ratio', norm: '线性 [-1,1]', meaning: '唇前突与圆唇度（-1 展唇，+1 圆唇）' },
  { idx: 5, code: 'LD', group: '声道 20 维', min: '-2.0', max: '4.0', neutral: '0.90', unit: 'cm', norm: '线性 [-1,1]', meaning: '上下唇垂直间距（负值为双唇紧闭成阻）' },
  { idx: 6, code: 'VS', group: '声道 20 维', min: '0.0', max: '1.0', neutral: '0.40', unit: 'ratio', norm: '线性 [-1,1]', meaning: '软腭形态特征' },
  { idx: 7, code: 'VO', group: '声道 20 维', min: '-0.1', max: '1.5', neutral: '-0.10', unit: 'ratio', norm: '线性 [-1,1]', meaning: '腭咽开口（> 0 开启鼻腔耦合与鼻音）' },
  { idx: 8, code: 'TCX', group: '声道 20 维', min: '-3.0', max: '4.0', neutral: '0.10', unit: 'cm', norm: '线性 [-1,1]', meaning: '舌体中心前后坐标（前元音为正，后元音为负）' },
  { idx: 9, code: 'TCY', group: '声道 20 维', min: '-3.0', max: '1.0', neutral: '-1.40', unit: 'cm', norm: '线性 [-1,1]', meaning: '舌体中心高低坐标（高元音为正，低元音为负）' },
  { idx: 10, code: 'TTX', group: '声道 20 维', min: '1.5', max: '7.5', neutral: '4.20', unit: 'cm', norm: '线性 [-1,1]', meaning: '舌尖前后坐标（齿音/齿龈/卷舌成阻位置）' },
  { idx: 11, code: 'TTY', group: '声道 20 维', min: '-3.0', max: '2.5', neutral: '-1.00', unit: 'cm', norm: '线性 [-1,1]', meaning: '舌尖垂直高低坐标' },
  { idx: 12, code: 'TBX', group: '声道 20 维', min: '-3.0', max: '6.5', neutral: '2.20', unit: 'cm', norm: '线性 [-1,1]', meaning: '舌叶（Tongue Blade）前后坐标' },
  { idx: 13, code: 'TBY', group: '声道 20 维', min: '-3.0', max: '5.0', neutral: '0.00', unit: 'cm', norm: '线性 [-1,1]', meaning: '舌叶高低坐标' },
  { idx: 14, code: 'TS1', group: '声道 20 维', min: '0.0', max: '1.0', neutral: '0.20', unit: 'ratio', norm: '线性 [-1,1]', meaning: '舌后侧缘高度（调控边音侧通道）' },
  { idx: 15, code: 'TS2', group: '声道 20 维', min: '0.0', max: '1.0', neutral: '0.00', unit: 'ratio', norm: '线性 [-1,1]', meaning: '舌中侧缘高度' },
  { idx: 16, code: 'TS3', group: '声道 20 维', min: '-1.0', max: '1.0', neutral: '0.00', unit: 'ratio', norm: '线性 [-1,1]', meaning: '舌尖侧缘高度' },
  { idx: 17, code: 'TRX', group: '声道 20 维', min: '-4.0', max: '2.0', neutral: '-1.80', unit: 'cm', norm: '线性 [-1,1]', meaning: 'M33 独立舌根前后（脱离自动耦合，精准控制咽化及舌根前伸/后缩 ATR/RTR）' },
  { idx: 18, code: 'TRY', group: '声道 20 维', min: '-6.0', max: '0.0', neutral: '-2.40', unit: 'cm', norm: '线性 [-1,1]', meaning: 'M33 独立舌根高低（调节咽腔共鸣容积）' },
  { idx: 19, code: 'LH', group: '声道 20 维', min: '-1.0', max: '1.0', neutral: '0.00', unit: 'cm', norm: '线性 [-1,1]', meaning: 'M33 独立喉位高度（驱动喉位偏高声 L̝ / 喉位偏低声 L̞ 对应的声道长度变化与共振峰整体偏移）' },
  // --- 20..32: 13 native G2019 source dims ---
  { idx: 20, code: 'PR', group: '声源 13 维', min: '0.0', max: '1600.0', neutral: '800.00', unit: 'Pa', norm: '线性 [-1,1]', meaning: '声门下压（UI 统一为 Pa，原生 VTL 边界换算 dPa）' },
  { idx: 21, code: 'XB', group: '声源 13 维', min: '-0.05', max: '0.30', neutral: '0.05', unit: 'cm', norm: '线性 [-1,1]', meaning: '声带下缘静止位移（紧声负值，气声/耳语正值）' },
  { idx: 22, code: 'XT', group: '声源 13 维', min: '-0.05', max: '0.30', neutral: '0.05', unit: 'cm', norm: '线性 [-1,1]', meaning: '声带上缘静止位移（控制声门聚合/发散倾角）' },
  { idx: 23, code: 'CA', group: '声源 13 维', min: '-0.25', max: '0.25', neutral: '0.02', unit: 'cm²', norm: '线性 [-1,1]', meaning: '后声门裂隙面积（主导气声漏气与耳语）' },
  { idx: 24, code: 'LAG', group: '声源 13 维', min: '0.0', max: '3.1415', neutral: '1.222', unit: 'rad', norm: '线性 [-1,1]', meaning: '声带上下缘黏膜波相位滞后' },
  { idx: 25, code: 'RA', group: '声源 13 维', min: '-1.0', max: '1.0', neutral: '1.00', unit: 'ratio', norm: '线性 [-1,1]', meaning: '相对周期振幅（V5 声码器仅保留正值周期激励成分，<=0 时清音与纯耳语周期谐波归零）' },
  { idx: 26, code: 'FL', group: '声源 13 维', min: '0.0', max: '100.0', neutral: '20.00', unit: '%', norm: '线性 [-1,1]', meaning: '低频自然微颤（Flutter / F0 低频波动）' },
  { idx: 27, code: 'DP', group: '声源 13 维', min: '0.0', max: '1.0', neutral: '0.00', unit: 'ratio', norm: '线性 [-1,1]', meaning: 'G2019 周期倍增 / 双周期脉冲（驱动奇偶周期交替 0.5× / 1/3× 次谐波与嘎裂声）' },
  { idx: 28, code: 'SKEW', group: '声源 13 维', min: '-0.5', max: '0.5', neutral: '0.15', unit: 'ratio', norm: '线性 [-1,1]', meaning: '声门脉冲闭合偏度（正值闭合陡峭谐波强，负值正弦化）' },
  { idx: 29, code: 'REG', group: '声源 13 维', min: '0.0', max: '1.0', neutral: '0.15', unit: 'ratio', norm: '线性 [-1,1]', meaning: '发声声区参数（0 为胸声/M1 声区，高频谐波较丰富；1 为假声/M2 声区，高频谐波滚降更陡）' },
  { idx: 30, code: 'ASP_G', group: '声源 13 维', min: '0.0', max: '1.0', neutral: '0.00', unit: 'ratio', norm: '线性 [-1,1]', meaning: '声门送气与气声宽带湍流噪声强度' },
  { idx: 31, code: 'ASP_TILT', group: '声源 13 维', min: '-1.0', max: '1.0', neutral: '0.00', unit: 'ratio', norm: '线性 [-1,1]', meaning: '气声噪声频谱倾斜（负值能量偏低频、谱倾更陡，正值高频摩擦成分更强）' },
  { idx: 32, code: 'SHIM', group: '声源 13 维', min: '0.0', max: '100.0', neutral: '0.00', unit: '%', norm: '线性 [-1,1]', meaning: '正交随机周期振幅微扰（50 h 专项训练确保与 DP 串扰 0.0000）' },
  // --- External Wide-Range F0 Track (sidecar to M33) ---
  { idx: 33, code: 'F0', group: '外置宽域基频', min: '20.0', max: '1200.0 (分析) / 3200.0 (神经合成)', neutral: '130.0', unit: 'Hz', norm: '对数 ln(F0) 仿射 (40..600 -> [-1,1]，平滑外延 20..1200)', meaning: '外置宽域基频轨（分析前端支持 20–1200 Hz，VTL 2.4 物理声门保留 40–600 Hz，v1.0.1/v1.0.2 神经声码扩展至 F0_SYNTH_MAX = 3200 Hz）' },
] as const;

/** Kept as compatibility alias for callers expecting the previous constant name. */
export const M27_PARAMETER_SPECS: readonly M27ParamSpec[] = M33_PARAMETER_SPECS;

export interface Ipa32FeatureSpec {
  idx: number;
  key: string;
  group: '基础类别 (3)' | '构音部位 (10)' | '构音方式 (8)' | '嗓音与元音 (5)' | '严式扩展 (6)';
  range: string;
  examples: string;
  meaning: string;
}

/** Exact 32-dim PanPhon-enhanced IPA feature vector (`PHON_FEAT_NAMES_32` in `kf_ipa_synth/phonetics.py`). */
export const IPA32_FEATURE_SPECS: readonly Ipa32FeatureSpec[] = [
  { idx: 0, key: 'is_sil', group: '基础类别 (3)', range: '0 / 1', examples: 'sil, pau', meaning: '静音或停顿边界标记' },
  { idx: 1, key: 'is_vowel', group: '基础类别 (3)', range: '0..1', examples: '[i, a, u, ə, ɹ̩, ɻ̍]', meaning: '元音及成音节响音（含以成音节近音表记的舌尖元音）标记' },
  { idx: 2, key: 'is_consonant', group: '基础类别 (3)', range: '0 / 1', examples: '[p, s, m, l, ɹ]', meaning: '辅音音段标记' },
  { idx: 3, key: 'place_labial', group: '构音部位 (10)', range: '0..1', examples: '[p, b, m, f, ʙ]', meaning: '双唇与唇齿等唇部构音' },
  { idx: 4, key: 'place_labiodent', group: '构音部位 (10)', range: '0 / 1', examples: '[f, v, ɱ, ʋ]', meaning: '下唇贴上齿的唇齿构音' },
  { idx: 5, key: 'place_coronal', group: '构音部位 (10)', range: '0..1', examples: '[t, s, n, l, ʃ]', meaning: '齿、齿龈、龈后与卷舌舌冠区' },
  { idx: 6, key: 'place_retroflex', group: '构音部位 (10)', range: '0..1', examples: '[ʈ, ʂ, ʐ, ɻ, ɚ]', meaning: '卷舌与儿化构音特征' },
  { idx: 7, key: 'place_palatal', group: '构音部位 (10)', range: '0..1', examples: '[tɕ, ɕ, c, ɲ, j]', meaning: '龈腭与硬腭舌面抬升部位' },
  { idx: 8, key: 'place_velar', group: '构音部位 (10)', range: '0..1', examples: '[k, ɡ, ŋ, x, ɫ]', meaning: '软腭与软腭化次要构音部位' },
  { idx: 9, key: 'place_glottal', group: '构音部位 (10)', range: '0..1', examples: '[ʔ, h, ɦ]', meaning: '声门构音部位' },
  { idx: 10, key: 'manner_stop', group: '构音方式 (8)', range: '0..1', examples: '[p, t, k, ʔ] (塞擦 0.5)', meaning: '完全闭塞的塞音方式' },
  { idx: 11, key: 'manner_fric', group: '构音方式 (8)', range: '0..1', examples: '[f, s, ʃ, x, ɬ]', meaning: '窄缝湍流擦音方式' },
  { idx: 12, key: 'manner_affric', group: '构音方式 (8)', range: '0 / 1', examples: '[ts, tʃ, tʂ, tɕ]', meaning: '闭塞接续同部位摩擦的塞擦音' },
  { idx: 13, key: 'manner_nasal', group: '构音方式 (8)', range: '0..1', examples: '[m, n, ŋ, ã]', meaning: '鼻音与鼻化元音（腭咽通道开启）' },
  { idx: 14, key: 'manner_lateral', group: '构音方式 (8)', range: '0 / 1', examples: '[l, ɫ, ɭ, ʎ, ɬ]', meaning: '舌侧气流通道（边近音与边擦音）' },
  { idx: 15, key: 'manner_approx', group: '构音方式 (8)', range: '0..1', examples: '[ɹ, j, w, ʋ, ɰ]', meaning: '无湍流近音与半元音' },
  { idx: 16, key: 'manner_tap_trill', group: '构音方式 (8)', range: '0 / 1', examples: '[ɾ, ɽ, r, ʙ, ʀ]', meaning: '闪音、弹音与颤音构音方式' },
  { idx: 17, key: 'voiced', group: '嗓音与元音 (5)', range: '0 / 1', examples: '[b, z, m, a] vs [p, s]', meaning: '声带清浊状态（支持清化 ◌̥ / 浊化 ◌̬）' },
  { idx: 18, key: 'aspirated', group: '嗓音与元音 (5)', range: '0 / 1', examples: '[pʰ, tʰ, kʰ, t͡ʃʰ]', meaning: '送气特征（驱动长嗓音起始时间 VOT 与送气阶段构型）' },
  { idx: 19, key: 'rounded', group: '嗓音与元音 (5)', range: '0..1', examples: '[u, o, y, ʃꟹ, tʷ]', meaning: '圆唇度、唇化与开圆唇 ꟹ 附加符号' },
  { idx: 20, key: 'vowel_height', group: '嗓音与元音 (5)', range: '0..1', examples: '低 [a]=0 · 中 [ə]=0.5 · 高 [i, u]=1', meaning: '元音舌位高低连续坐标（响应 ◌̝/◌̞）' },
  { idx: 21, key: 'vowel_backness', group: '嗓音与元音 (5)', range: '0..1', examples: '前 [i, a]=0 · 央 [ə]=0.5 · 后 [u, ɑ]=1', meaning: '元音舌位前后连续坐标（响应 ◌̟/◌̠）' },
  { idx: 22, key: 'place_dental', group: '构音部位 (10)', range: '0 / 1', examples: '[θ, ð, t̪, d̪, n̪]', meaning: '严式扩展：区分齿音与齿龈音' },
  { idx: 23, key: 'manner_sibilant', group: '构音方式 (8)', range: '0 / 1', examples: '[s, z, ʃ, ʂ, ɕ, ts]', meaning: '严式扩展：区分咝音（含咝擦音与咝塞擦音）与非咝擦音 [θ, f, ç]' },
  { idx: 24, key: 'place_uvular', group: '构音部位 (10)', range: '0 / 1', examples: '[q, ɢ, ɴ, ʀ, χ, ʁ]', meaning: '严式扩展：解耦小舌音与软腭音' },
  { idx: 25, key: 'place_pharyngeal', group: '构音部位 (10)', range: '0 / 1', examples: '[ħ, ʕ, ʜ, ʢ, ʡ, tˤ]', meaning: '严式扩展：咽音、会厌音与咽化附加符号' },
  { idx: 26, key: 'is_syllabic', group: '严式扩展 (6)', range: '0 / 1', examples: '[n̩, l̩, m̩, ɫ̩, ɹ̩, ɻ̍]', meaning: '成音节辅音标记（含以 [ɹ̩, ɻ̍] 表记的舌尖元音）' },
  { idx: 27, key: 'is_unreleased', group: '严式扩展 (6)', range: '0 / 1', examples: '[p̚, t̚, k̚, b̚, d̚, ɡ̚]', meaning: '无声除阻标记（含汉语方言入声塞音韵尾）' },
  { idx: 28, key: 'phonation_breathy', group: '严式扩展 (6)', range: '0..1', examples: '[ɦ, a̤, e̤, ṳ]', meaning: '音段级气声发声态（含气声浊擦音及气声化音段）' },
  { idx: 29, key: 'phonation_creaky', group: '严式扩展 (6)', range: '0 / 1', examples: '[ʔ, ʡ, a̰, ɤ̰, ɹ̩̰]', meaning: '音段级嘎裂声与喉塞音特征（含独立喉塞音及嘎裂化音段）' },
  { idx: 30, key: 'airstream_glottalic', group: '严式扩展 (6)', range: '-1 / 0 / +1', examples: '内爆 [ɓ, ɗ, ɠ]=-1 · 喷音 [pʼ, tʼ]=+1', meaning: '声门气流机制（负值内爆，正值喷音）' },
  { idx: 31, key: 'airstream_velaric', group: '严式扩展 (6)', range: '0 / 1', examples: '[ʘ, ǀ, ǃ, ǂ, ǁ]', meaning: '软腭吸气音（啧音）气流机制' },
];

export interface CorpusSourceLink {
  label: string;
  url: string;
}

export interface CorpusRow {
  name: string;
  category: '本地物理合成' | '开源朗读语料' | '受限授权语料' | '研究情感/表现语料' | '研究歌唱/特殊发声' | '独立盲测/自录评测' | '派生任务缓存';
  scale: string;
  durationOrSpk: string;
  usedBy: string;
  notes: string;
  sources?: readonly CorpusSourceLink[];
  sourceNote?: string;
}

const LOCAL_VTL_SYNTH_SOURCES: readonly CorpusSourceLink[] = [
  { label: 'VocalTractLab 2.4', url: 'https://www.vocaltractlab.de/' },
  { label: 'VTL 后端源码', url: 'https://github.com/TUD-STKS/VocalTractLabBackend-dev' },
  { label: 'Birkholz 2006 (DOI)', url: 'https://doi.org/10.1109/ICASSP.2006.1660160' },
  { label: 'VoxFigura 仓库', url: 'https://github.com/Nephelium/VoxFigura' },
];

export const FULL_CORPUS_INVENTORY: readonly CorpusRow[] = [
  // --- 1. 本地物理合成 (5) ---
  {
    name: 'VocalTractLab 2.4 R21 + G2019 原生 M33 物理合成与单因子配对语料库',
    category: '本地物理合成',
    scale: '9,714 分片（416,322 条物理合成样本）',
    durationOrSpk: '234.52 小时（主库 233.52 h + 单因子控制配对 1.00 h，SHIM=0 基线）',
    usedBy: 'Vox2Tract-Lite（经教师蒸馏）/ Tract2Vox-Lite V5',
    notes: '基于 R21 20 维声道与 G2019 13 维声源实时求解；M33 清洗阶段物理移除 83 个全坏分片及 25,076 条（14.01 h）VENT!=0 伪影样本，保证 0 心室带振荡污染',
    sources: LOCAL_VTL_SYNTH_SOURCES,
    sourceNote: '由开源物理引擎 VocalTractLab 2.4 本地离线合成生成',
  },
  {
    name: 'VocalTractLab 2.4 G2019 SHIM × DP 正交及宽音域物理合成库',
    category: '本地物理合成',
    scale: '1,734 分片（55,488 条四元组与极高/极低基频物理样本）',
    durationOrSpk: '50.045 小时（Pack A 15h SHIM 5–80% / Pack B 10h 中低 DP / Pack C 18h 四象限 / Pack D 7h 20–46 Hz 与 540–1160 Hz）',
    usedBy: 'Vox2Tract-Lite（经教师蒸馏）/ Tract2Vox-Lite V5 / 自举飞轮（33,000 条）',
    notes: '基于独立隔离原生声学引擎构建四象限 SHIM × DP 正交组，实测 SHIM40→DP 串扰低至 0.0000（零串扰）；宽频带样本直接覆盖极低嘎裂与女高音音区',
    sources: LOCAL_VTL_SYNTH_SOURCES,
    sourceNote: '由开源物理引擎 VocalTractLab 2.4（扩展 M33 引擎）本地离线合成生成',
  },
  {
    name: 'VocalTractLab 2.4 G2025 多发声态掩码回放物理语料库',
    category: '本地物理合成',
    scale: '3,411 分片（170,550 条多发声态物理样本）',
    durationOrSpk: '179.89 小时（通过维度掩码重放基础 17 维声道 + PR + LH=0 + DP=0）',
    usedBy: 'Vox2Tract-Lite（经教师蒸馏）/ Tract2Vox-Lite V5 / 跨代通用 18 维对齐评测',
    notes: '与前两项物理合成库汇总构成 464.45 h M33 物理合成主池（共 14,859 分片），提供 7 种经典发声态与句内动态渐变先验',
    sources: LOCAL_VTL_SYNTH_SOURCES,
    sourceNote: '由开源物理引擎 VocalTractLab 2.4 本地离线合成生成',
  },
  {
    name: 'VocalTractLab 2.4 纯肺部严式 IPA 与 12 类生理颤音物理合成集',
    category: '本地物理合成',
    scale: '训 7.47 h / 验 0.53 h（含 2,400 条物理颤音锚点）',
    durationOrSpk: '8.00 小时（221 个纯肺部音标预设 + 18.0–23.5 Hz 无混叠 200 Hz 周期颤音）',
    usedBy: 'Vox2Tract-Lite / IPA2Tract-Lite v4 / Tract2Area-Proxy v2 / Tract2Vox-Lite V5',
    notes: '专项覆盖 6 部位 × 清浊对立共 12 类生理颤音（[ʙ, ʙ̥, r̼, r̼̊, r̪, r̪̊, r, r̥, r̠, r̠̊, ʀ, ʀ̥]）与极限紧缩构型，每 7 步向 IPA2Tract v4 注入纯物理颤音填补约束',
    sources: LOCAL_VTL_SYNTH_SOURCES,
    sourceNote: '由开源物理引擎 VocalTractLab 2.4 本地离线合成生成',
  },
  {
    name: 'VocalTractLab 2.4 R21 百万构型声道截面积解析计算集',
    category: '本地物理合成',
    scale: '训 1,000,000 构型 / 验 30,000 构型（--n-val 30000 实测）',
    durationOrSpk: '48% M33 轨迹 + 16% 颤音紧缩构型 + 20% 局域紧缩高斯扰动 + 16% 参数盒均匀采样',
    usedBy: 'Tract2Area-Proxy v2',
    notes: '12 进程直调 R21 只读几何接口计算 6 个关键紧缩区（唇/齿龈/硬腭/咽腔/口腔全段/腭咽口）最小截面积与 50 段主声道截面积真值',
    sources: LOCAL_VTL_SYNTH_SOURCES,
    sourceNote: '由开源物理引擎 VocalTractLab 2.4 本地离线计算',
  },

  // --- 2. 开源朗读语料 (8 个原名独立条目) ---
  {
    name: 'AISHELL-3（Multi-speaker Mandarin TTS Corpus · OpenSLR 93）',
    category: '开源朗读语料',
    scale: '174 训（74,328 条）/ 44 测（13,707 条）严格说话人隔离 · 另见下列各模型精选数',
    durationOrSpk: 'Align v3_robust 扩充 +7,053 条（+7.22 h）· IPA2Tract 6,557/6,778 · Text2Prosody 22,199 训 · 44.1 kHz 源',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5 / Vox2Spk-Lite / Vox2Align-Lite v2 / Text2Prosody-Lite v3 / IPA2Tract-Lite v4',
    notes: 'Apache-2.0；Align v3_robust 严守 14 名保留验证说话人零交集并保留至多 0.60 s 真实首尾静音；主库双轨汇总归档标注 68,614 条 / 59.61 h（源自离线归档清单）',
    sources: [
      { label: 'AISHELL-3 (OpenSLR 93)', url: 'https://www.openslr.org/93/' },
      { label: 'Interspeech 2021', url: 'https://www.isca-archive.org/interspeech_2021/shi21c_interspeech.html' },
      { label: 'DOI', url: 'https://doi.org/10.21437/Interspeech.2021-755' },
    ],
  },
  {
    name: 'KeSpeech（Phase 2 Clean Subset · 普通话及八大方言洁净朗读）',
    category: '开源朗读语料',
    scale: 'Phase 2 Clean 92,921 条（12,450 人）→ 门控筛选 81,776 训（129.18 h）/ dev 4,561 / test 4,361',
    durationOrSpk: '16 kHz 单声道 PCM16 · blake2b(speaker)%20 说话人哈希隔离（另主库离线汇总标注 82,102 条 / 106.29 h）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5 / Vox2Spk-Lite（Vox2Spk-v3.1 取约 600 名高 SNR 说话人；不入 Align/Prosody/IPA2Tract）',
    notes: '非商业研究许可；核查 kespeech_stream.py 与 kespeech_clean_audit.json 证实实训来源为 Phase 2 phase2.utt2env == "clean"，要求无削波、首尾低底噪 ≤0.0022 及 P80 信噪比 ≥32×',
    sources: [
      { label: 'KeSpeech (GitHub)', url: 'https://github.com/tzyll/KeSpeech' },
      { label: 'NeurIPS 2021 论文', url: 'https://datasets-benchmarks-proceedings.neurips.cc/paper_files/paper/2021/hash/0336dcbab05b9d5ad24f4333c7658a0e-Abstract-round2.html' },
      { label: '数据许可', url: 'https://github.com/tzyll/KeSpeech/blob/main/dataset_license.md' },
    ],
  },
  {
    name: 'LibriSpeech ASR Corpus（train-clean-100 & train-clean-360）',
    category: '开源朗读语料',
    scale: 'clean-100（251 人）+ clean-360（921 人）· IPA2Tract 4,136/5,064 · Text2Prosody 32,091 训',
    durationOrSpk: '16 kHz FLAC（dev-* 与 test-* 集完全隔离；离线主库归档标注 108,505 条 / 196.60 h）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5 / Vox2Spk-Lite / Vox2Align-Lite v2 / Text2Prosody-Lite v3 / IPA2Tract-Lite v4',
    notes: 'CC BY 4.0（OpenSLR 12）；英语多说话人主力基座，严式对齐与协同构音采用 Tier-2 声学门控精筛子集（保留率 81.7%）',
    sources: [
      { label: 'LibriSpeech (OpenSLR 12)', url: 'https://www.openslr.org/12/' },
      { label: 'ICASSP 2015 DOI', url: 'https://doi.org/10.1109/ICASSP.2015.7178964' },
    ],
  },
  {
    name: 'JSUT Corpus（Tokyo Japanese Speech Corpus, ver. 1.1）',
    category: '开源朗读语料',
    scale: '5,000 句东京日语朗读（长句切分后 IPA2Tract 保留 5,509 条）',
    durationOrSpk: '48 kHz 录音室单女声（jsut:studio01，离线主库归档标注 9.91 h）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5 / Vox2Spk-Lite / Vox2Align-Lite v2 / Text2Prosody-Lite v3 / IPA2Tract-Lite v4',
    notes: 'CC BY-SA 4.0；L3 SwiftF0 实测校核日语无声化元音（i̥/ɯ̥̈ᵝ）、鼻音同化及无声除阻（p̚/t̚/k̚），并与 JVS 联合提供东京日语 HTS 高低重音监督',
    sources: [
      { label: 'JSUT 官网', url: 'https://sites.google.com/site/shinnosuketakamichi/publication/jsut' },
      { label: 'arXiv 论文', url: 'https://arxiv.org/abs/1711.00354' },
    ],
  },
  {
    name: 'JVS Corpus（Japanese Versatile Speech Corpus, ver. 1）',
    category: '开源朗读语料',
    scale: '100 名专业声优（jvs001..085 训 / jvs086..100 严格未见验证；IPA2Tract 16,577 条；1,695 条假声/耳语入 24k 稀有集）',
    durationOrSpk: '24 kHz 原生采样（含 parallel100/nonpara30/whisper10/falset10；与 JSUT 联合共 24,471 句进 Text2Prosody，离线主库标注 20.74 h）',
    usedBy: '全部 6 项语音训练模型 + 核心 24 kHz 未见声码器验证集（120 条）及 JVS_m 跨发声态门控',
    notes: '学术/非商业研究许可；全流程剔除日语时界异常清单 7 条异常文件；17,734 份原生 HTS 全上下文音系标注匹配率达 100.0%，jvs086..100 绝不入训',
    sources: [
      { label: 'JVS 官网', url: 'https://sites.google.com/site/shinnosuketakamichi/research-topics/jvs_corpus' },
      { label: 'arXiv 论文', url: 'https://arxiv.org/abs/1908.06248' },
    ],
  },
  {
    name: 'Arabic Speech Corpus（Modern Standard Arabic Studio）',
    category: '开源朗读语料',
    scale: 'Align 训 3.753 h / 验 0.272 h · IPA2Tract 2,450 条 · Text2Prosody 2,809 训',
    durationOrSpk: '48 kHz 单男声录音室语音（官方 test 子集隔离；离线主库标注 4.06 h，2× 表现力加权）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5 / Vox2Spk-Lite / Vox2Align-Lite v2 / Text2Prosody-Lite v3 / IPA2Tract-Lite v4',
    notes: '南安普顿大学学术许可；提供咽化辅音（tˤ/dˤ/sˤ/ðˤ）及音位长短音对立（is_long 第 0 槽位）监督，修正阿拉伯语重读长音预测误差',
    sources: [
      { label: 'Arabic Speech Corpus', url: 'http://en.arabicspeechcorpus.com/' },
    ],
  },
  {
    name: 'Persian Speech Corpus（Tehran Persian Studio）',
    category: '开源朗读语料',
    scale: 'Align 训 2.109 h / 验 0.133 h · IPA2Tract 1,954 条 · Text2Prosody 1,940 训',
    durationOrSpk: '22.05 kHz 单说话人（末尾 30 句严格保留验证；离线主库标注 2.08 h，2× 加权）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5 / Vox2Spk-Lite / Vox2Align-Lite v2 / Text2Prosody-Lite v3 / IPA2Tract-Lite v4',
    notes: 'CC BY-NC-SA 4.0；涵盖波斯语强送气塞音（pʰ/tʰ/kʰ/cʰ）、浊硬腭塞音 ɟ、小舌浊擦/颤音变体及元音长短对比',
    sources: [
      { label: 'Persian Speech Corpus', url: 'http://www.persianspeechcorpus.com/' },
    ],
  },
  {
    name: 'DoReCo（Language Documentation Reference Corpus, v1.2 / v2.0）',
    category: '开源朗读语料',
    scale: 'Phase 3 严格筛入 18 个纯肺部气流语种（10% 未见语种保留验证）· IPA2Tract 5,800 条',
    durationOrSpk: '44.1 / 48 kHz 田野独白与叙事（357/357 X-SAMPA→严式 IPA 零回退映射；离线主库标注 6.10 h，2× 加权）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5 / Vox2Spk-Lite（仅独白）/ Vox2Align-Lite v2 / Text2Prosody-Lite v3（无基频）/ IPA2Tract-Lite v4',
    notes: 'CC BY 4.0 / CC BY-NC-SA 4.0（随分库）；严格剔除含啧音/喷音/内爆音非肺部语种（主库剔除 10 语种；Phase 3 剔除 7 非肺部 + 2 粗标语种）及双人对话',
    sources: [
      { label: 'DoReCo (Huma-Num)', url: 'https://doreco.huma-num.fr/' },
    ],
  },

  // --- 3. 受限授权语料 (4 个原名独立条目) ---
  {
    name: 'VoxAngeles（Allophonic Multilingual Speech Corpus · 27 个 Tier-A 纯肺部分包）',
    category: '受限授权语料',
    scale: '生产期严格仅筛入 27 个 Tier-A 纯肺部气流分包（剔除 15 非肺部 + 6 冲突分包与 Tier B/C）；IPA2Tract 保留 994 条',
    durationOrSpk: '16 kHz（与 DoReCo 共同构成 world 19.460 h 对齐与 14,000 句韵律分桶；10% 未见分包留作验证）',
    usedBy: 'Vox2Align-Lite v2 / Text2Prosody-Lite v3（f0_sup_weight=0.0 仅时长停顿）/ IPA2Tract-Lite v4（994 条）',
    notes: 'arXiv:2403.19509；须与早期 v1 词表扫描时的 95 语种/5,446 条区分——Phase 3 生产严式记音流程严格收敛至 27 个 Tier-A 纯肺部分包并覆盖对齐、韵律与构音三模',
    sources: [
      { label: 'VoxAngeles (GitHub)', url: 'https://github.com/pacscilab/voxangeles' },
      { label: 'arXiv:2403.19509', url: 'https://arxiv.org/abs/2403.19509' },
    ],
  },
  {
    name: 'Seoul Corpus（The Korean Corpus of Spontaneous Speech · OpenSLR 113）',
    category: '受限授权语料',
    scale: '40 人韩语自发语音（s01..s36 训 / s37..s40 严格验证）；Align 23.721 h 训 · Text2Prosody 36,000 训 · IPA2Tract 14,350',
    durationOrSpk: '16 kHz FLAC（40,754 条总韵律句；离线主库标注裁剪切片 3.31 h）',
    usedBy: 'Vox2Align-Lite v2 / Text2Prosody-Lite v3 / IPA2Tract-Lite v4 / Vox2Tract-Lite / Tract2Vox-Lite V5 / Vox2Spk-Lite',
    notes: 'OpenSLR 113 学术条款；精准区分韩语松音/紧音/送气音三向对立、词尾无声除阻与元音间浊化；提示：Vox2Spk-v3.1 脚本全取 40 人而物理/对齐流程隔离 s37..s40',
    sources: [
      { label: 'Seoul Corpus (OpenSLR 113)', url: 'https://www.openslr.org/113/' },
      { label: 'KCI 论文', url: 'http://dspace.kci.go.kr/handle/kci/164209' },
    ],
  },
  {
    name: 'TIMIT Acoustic-Phonetic Continuous Speech Corpus（LDC93S1）',
    category: '受限授权语料',
    scale: '4,620 训 / 1,680 测官方切分（IPA2Tract 全量保留 4,966 条；固定 350 条未见测试句作金标对齐评测）',
    durationOrSpk: '16 kHz · 630 名美式英语说话人（含人工精标 *cl 闭塞时段与 tⁿ/tˡ 同位音变体）',
    usedBy: 'Vox2Align-Lite v2（音素边界金标评测）/ Text2Prosody-Lite v3 / IPA2Tract-Lite v4（不入声纹与主声码器池）',
    notes: 'LDC 非开源商业/学术许可：音频原件、TIMITDIC 词典与标注文件绝不进入 Git 仓库或任何安装包分发',
    sources: [
      { label: 'TIMIT (LDC93S1)', url: 'https://catalog.ldc.upenn.edu/LDC93S1' },
      { label: 'DOI', url: 'https://doi.org/10.35111/17gk-bn40' },
    ],
  },
  {
    name: 'Ainu Folklore Audio Corpus（阿伊努语口传叙事语料 · 早期声纹子集）',
    category: '受限授权语料',
    scale: '2 名说话人（每人上限采样 16 条）',
    durationOrSpk: '16 kHz 口传故事录音（本地多语资料库子集，仅加载于冻结 Vox2Spk-v3.1）',
    usedBy: 'Vox2Spk-Lite（v3.1 冻结生产版专属；后续 v3.2/v3.3 消融已剔除，不入其他 6 模）',
    notes: '核查 train_vox2spk_v3_full.py L387-420 发现其实际参与冻结 v3.1 权重训练，为如实披露语料边界而单列于此',
    sourceNote: '来自本地受限多语口传语音存档（Ainu_Folklore），不随开源仓库或安装包分发',
  },

  // --- 4. 研究情感/表现语料 (6 个原名独立条目) ---
  {
    name: 'ESD（Emotional Speech Dataset · 10 中 + 10 英）',
    category: '研究情感/表现语料',
    scale: '20 名说话人（中 10 / 英 10）× 5 种情绪（离线主库归档标注 33,520 条）',
    durationOrSpk: '16 kHz（离线主库标注 25.03 h）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5（B 轨 16k）/ Vox2Spk-Lite（v3.1 & v3.3；不入 Phase 3 Align/Prosody/IPA2Tract）',
    notes: '非商业学术研究许可；提供跨情绪条件下的喉部紧缩与基频剧烈起伏声源真值样本',
    sources: [
      { label: 'ESD (GitHub)', url: 'https://github.com/HLTSingapore/Emotional-Speech-Data' },
      { label: 'Speech Comm 2022 DOI', url: 'https://doi.org/10.1016/j.specom.2021.11.006' },
    ],
  },
  {
    name: 'Expresso（Discrete Expressive Speech Benchmark · Meta AI）',
    category: '研究情感/表现语料',
    scale: '北美英语 4 名说话人（ex01..ex04）· 含 1,396 条自然耳语入 24k/16k 稀有集 · IPA2Tract 7,067/7,609（92.9%）',
    durationOrSpk: '48 kHz 原录（重采样 16 kHz 入 B 轨且 2× 表现力加权；离线主库标注 9,385 条 / 10.67 h）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5 / Vox2Spk-Lite / Vox2Align-Lite v2 / Text2Prosody-Lite v3 / IPA2Tract-Lite v4',
    notes: 'CC BY-NC 4.0；1,396 条 whisper 耳语样本按说话人常态默认风格声纹质心（default centroid）配对监督声码器跨发声态转换',
    sources: [
      { label: 'Expresso 官网', url: 'https://speechbot.github.io/expresso/' },
      { label: 'Interspeech 2023 论文', url: 'https://www.isca-archive.org/interspeech_2023/nguyen23_interspeech.html' },
      { label: 'Interspeech 2023 DOI', url: 'https://doi.org/10.21437/Interspeech.2023-1905' },
    ],
  },
  {
    name: 'CSEMOTIONS（Chinese Speech Emotion Dataset）',
    category: '研究情感/表现语料',
    scale: '10 名中文配音员（female1..5 / male1..5）',
    durationOrSpk: '16 kHz 中文多情绪独白朗读（与 EmoV-DB / RAVDESS / 京剧清唱等共同构成表现性 B 轨补全包）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5（B 轨 16k）/ Vox2Spk-Lite（v3.1 & v3.3）',
    notes: 'Apache-2.0；经说话人编号正则校验并要求时长 ≥1.0 s、RMS ≥0.008 且无削波（peak < 0.995）后入库',
    sources: [
      { label: 'Hugging Face', url: 'https://huggingface.co/datasets/ATH-MaaS/CSEMOTIONS' },
    ],
  },
  {
    name: 'EmoV-DB（Emotional Voices Database · OpenSLR 115）',
    category: '研究情感/表现语料',
    scale: '4 名英语说话人（bea / jenie / josh / sam）× 5 种情绪',
    durationOrSpk: '16 kHz 英语情感语音',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5（B 轨 16k）/ Vox2Spk-Lite（v3.1 & v3.3）',
    notes: 'OpenSLR 115 / CC BY-SA 4.0；增强低沉、愤怒压迫与倦怠发声态覆盖',
    sources: [
      { label: 'EmoV-DB (OpenSLR 115)', url: 'https://www.openslr.org/115/' },
      { label: 'arXiv 论文', url: 'https://arxiv.org/abs/1806.09514' },
    ],
  },
  {
    name: 'RAVDESS（Ryerson Audio-Visual Database of Emotional Speech and Song · 朗读子集）',
    category: '研究情感/表现语料',
    scale: '24 名专业演员（a01..a24）情绪朗读子集',
    durationOrSpk: '48 kHz 降采样至 16 kHz 进 B 轨与声纹平衡批',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5（B 轨 16k）/ Vox2Spk-Lite（v3.1 & v3.3）',
    notes: 'CC BY-NC-SA 4.0（Zenodo 1188976）；仅使用纯独白语音轨并经无削波与响度门控',
    sources: [
      { label: 'RAVDESS (Zenodo)', url: 'https://zenodo.org/records/1188976' },
      { label: 'PLoS ONE DOI', url: 'https://doi.org/10.1371/journal.pone.0196391' },
    ],
  },
  {
    name: 'Jingju a Cappella Singing Dataset（Part 1 / Part 2 / Part 3）',
    category: '研究情感/表现语料',
    scale: 'Part 1 / 2 / 3（京剧旦角/生角/净角无伴奏清唱；Part 2 含 11 名核验独唱者）',
    durationOrSpk: '44.1 kHz → 16 kHz（B 轨京剧清唱 3× 表现力加权；硬剔除 __s00.wav 乐器伴奏片段）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5（B 轨 16k）/ Vox2Spk-v3.1（仅 Part 2 11 名独唱者；v3.3 已标为 unpaired）',
    notes: 'CC BY-NC 4.0（CompMusic）；高喉位与假声唱段显著改善高音域协同控制，Part 1/3 因无明确单人标签在声纹训练中禁止配对',
    sources: [
      { label: 'Part 1 (Zenodo 1323561)', url: 'https://zenodo.org/records/1323561' },
      { label: 'Part 2 (Zenodo 1421692)', url: 'https://zenodo.org/records/1421692' },
      { label: 'Part 3 (Zenodo 1286350)', url: 'https://zenodo.org/records/1286350' },
    ],
  },

  // --- 5. 研究歌唱/特殊发声 (7 项独立条目) ---
  {
    name: 'UCLA Phonetics Lab Voice Quality / EGG Corpus（非保留说话人训练子集）',
    category: '研究歌唱/特殊发声',
    scale: '107 名非保留说话人进 Vox2Spk · 3,595 条紧裁剪发声态元音进 Align/IPA2Tract · ~1,200 条进 24k 稀有发声态集',
    durationOrSpk: '22.05 / 44.1 kHz → 24 kHz / 16 kHz（绝对禁止进入 Text2Prosody 句韵律，严禁任何通道保留 12 名盲测说话人）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5 / Vox2Spk-Lite / Vox2Align-Lite v2 / IPA2Tract-Lite v4',
    notes: 'UCLA Phonetics Lab 学术用途；提供自然气声、嘎裂声、紧喉等最小发声态对立，12 名独立保留评测说话人在全部脚本中硬隔离',
    sources: [
      { label: 'UCLA Voice Quality Project', url: 'http://www.phonetics.ucla.edu/voiceproject/voice.html' },
    ],
  },
  {
    name: 'GTSinger（Global Multi-Technique Singing Corpus）',
    category: '研究歌唱/特殊发声',
    scale: '中英双语多唱法子集（离线主库归档标注 21,987 条）',
    durationOrSpk: '48 kHz 降采样至 24 kHz A 轨（离线主库标注 37.98 h；Vox2Spk 取 5 名代表歌手）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5 / Vox2Spk-Lite（Phase 3 严式 Align / Prosody / IPA2Tract 严格零混入）',
    notes: 'CC BY-NC-SA 4.0（NeurIPS 2024）；涵盖美声混声、气声、假声、咽音与滑音，拓宽声道与声源高频动态表现范围',
    sources: [
      { label: 'GTSinger (GitHub)', url: 'https://github.com/GTSinger/GTSinger' },
      { label: 'NeurIPS 2024 论文', url: 'https://proceedings.neurips.cc/paper_files/paper/2024/hash/023d2c1a17cf35b11a0cbb43a0677c91-Abstract-Datasets_and_Benchmarks_Track.html' },
    ],
  },
  {
    name: 'M4Singer（Multi-Style Multi-Singer Mandarin Singing Corpus）',
    category: '研究歌唱/特殊发声',
    scale: '20 名专业中文歌手（女高音/女中音/男高音/男低音，与 Opencpop 离线合标 24,274 条）',
    durationOrSpk: '48 kHz → 24 kHz A 轨（与 Opencpop 离线合计标注 29.02 h；Phase 3 严式三模严格零混入）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5 / Vox2Spk-Lite',
    notes: 'CC BY-NC-SA 4.0（NeurIPS 2022）；强化高基频清亮持续元音下的声道反演稳定性',
    sources: [
      { label: 'M4Singer 官网', url: 'https://m4singer.github.io/' },
      { label: 'NeurIPS 2022 论文', url: 'https://proceedings.neurips.cc/paper_files/paper/2022/hash/2de60892dd329683ec21877a4e7c3091-Abstract-Datasets_and_Benchmarks.html' },
      { label: '数据许可', url: 'https://github.com/M4Singer/M4Singer/blob/master/dataset_license.md' },
    ],
  },
  {
    name: 'Opencpop（Chinese Popular Song Corpus · Interspeech 2022）',
    category: '研究歌唱/特殊发声',
    scale: '1 名专业流行女声（m4:opencpop_f1，与 M4Singer 并入 24k A 轨歌声音源）',
    durationOrSpk: '48 kHz → 24 kHz（严守 CC BY-NC-ND 4.0 条款，音频不随开源仓库或桌面安装包分发）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5 / Vox2Spk-Lite（Phase 3 严式三模严格零混入）',
    notes: '仅作离线声学特征与物理重建训练参考，绝不分发衍生音频',
    sources: [
      { label: 'Opencpop 官网', url: 'https://wenet-e2e.github.io/opencpop/' },
      { label: 'Interspeech 2022 论文', url: 'https://www.isca-archive.org/interspeech_2022/wang22b_interspeech.html' },
      { label: 'Interspeech 2022 DOI', url: 'https://doi.org/10.21437/Interspeech.2022-48' },
    ],
  },
  {
    name: 'VocalSet（Singing Voice Techniques Dataset · ISMIR 2018）',
    category: '研究歌唱/特殊发声',
    scale: '20 名英语专业歌手（11 女 / 9 男）多种发声唱法（离线主库标注 4,802 条）',
    durationOrSpk: '44.1 kHz → 16 kHz B 轨（离线主库标注 6.79 h，训练中 2× 表现力加权）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5 / Vox2Spk-Lite（Phase 3 严式三模严格零混入）',
    notes: 'CC BY 4.0（Zenodo 1442513）；提供颤音、气声唱、vocal fry、belt、lip trill 等专业歌唱发声态',
    sources: [
      { label: 'VocalSet (Zenodo)', url: 'https://zenodo.org/records/1442513' },
      { label: 'ISMIR 2018 DOI', url: 'https://doi.org/10.5281/zenodo.1492453' },
    ],
  },
  {
    name: 'Overtone Focusing in Biphonic Tuvan Throat Singing（Zenodo 4966580 / eLife 2020）',
    category: '研究歌唱/特殊发声',
    scale: '图瓦呼麦双音泛音唱法（离线主库标注 84 条 / 0.12 h）',
    durationOrSpk: '16 kHz B 轨泛音喉鸣发声态通道（8× 重采样加权，声纹训练中显式标为 unpaired 不配对）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5（硬禁止进入 Vox2Spk / Align / Prosody / IPA2Tract）',
    notes: 'CC BY 4.0（Zenodo 4966580 / eLife 2020）；借泛音喉鸣发声态通道入声码器/反演强化极低次谐波与尖锐共振峰调制表达，同时在声纹与严式对齐链路零污染',
    sources: [
      { label: 'Tuvan Khoomei (Zenodo 4966580)', url: 'https://zenodo.org/records/4966580' },
      { label: 'eLife 2020 DOI', url: 'https://doi.org/10.7554/eLife.50476' },
    ],
  },
  {
    name: 'Harmonic Frontier Audio Vocal Primitives Previews',
    category: '研究歌唱/特殊发声',
    scale: '19 组多发声态棚录基元预览扩展集（121 条 / 0.18 h，源自 Batch-2 语料审计）',
    durationOrSpk: '16 kHz 亚谐波嘎裂声、泛音、紧声、气声与吸气发声预览片（离线归档清单未单列精确切分比）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite V5（辅助扩展多发声态预览覆盖；不入 Vox2Spk 与 Phase 3 Align/Prosody/IPA2Tract）',
    notes: 'CC BY-NC 4.0（Hugging Face)；扩展罕见声门发声基元边界样本',
    sources: [
      { label: 'Harmonic Frontier Audio (Hugging Face)', url: 'https://huggingface.co/Harmonic-Frontier-Audio' },
    ],
  },
  {
    name: '作者博士研究跨发声态麦克风洁净子集与普通话四声单字/严式韵母录音棚语料',
    category: '研究歌唱/特殊发声',
    scale: '跨发声态左声道单麦 832 条（拒 145 削波）· 普通话单字四声 1,800 串接（入 V5）/ 14,925（入 Prosody）/ 3,987 + 6,120（入 IPA2Tract）',
    durationOrSpk: '44.1 / 24 / 16 kHz 自建录音室 30 人四声对比与严格同韵母对立（78% 三/四声嘎裂 + 22% 一/二声常态）',
    usedBy: 'Tract2Vox-Lite V5 / Vox2Align-Lite v2 / Text2Prosody-Lite v3 / IPA2Tract-Lite v4（跨发声态录音严格排除出 Vox2Spk）',
    notes: '博士研究跨发声态 7 个授权子文件夹仅取 ch0 麦克风（杜绝 ch1 EGG 串音）且削波率 ≤0.05%，专用于消除 V5 发声切换伪影而不让声纹过拟合单一音色；另与 Expresso/JVS/UCLA 共同构成 9,323 条（7.92 h）24 kHz 稀有发声态精编训练池',
    sourceNote: '作者实验室内部语音学自录研究存档，绝不公开分发；仅随同模型静态参数进入训练闭环',
  },

  // --- 6. 独立盲测/自录评测 (3 项) ---
  {
    name: 'UCLA-EGG Phonation Benchmark（7 语种 12 名保留说话人盲测集）',
    category: '独立盲测/自录评测',
    scale: '由 1,083 对音频+EGG 筛出 161 条盲测切片（常态浊声 60 + 嘎裂 DP 60 + 发声对立 41 · 10,048 帧）',
    durationOrSpk: '200.96 秒（严格覆盖藏语/绿春哈尼语/彝语/普通话/苗语/古吉拉特语/萨波特克语 12 名训练禁用说话人）',
    usedBy: 'Vox2Tract-Lite / Vox2Spk-Lite 客观生理与解耦门禁',
    notes: '全仓所有训练集（real / Align / IPA2Tract / Vox2Spk）均强制剔除该 12 名保留说话人，实现跨语种零训练泄露独立检验',
    sources: [
      { label: 'UCLA Voice Quality / EGG Corpus', url: 'http://www.phonetics.ucla.edu/voiceproject/voice.html' },
    ],
  },
  {
    name: 'USC-TIMIT Multimodal EMA Database（电磁发音仪 8 通道盲测集）',
    category: '独立盲测/自录评测',
    scale: '32 份多句 .mat 文件（4 名说话人 f1/f5/m1/m3 各 8 份 · 35,725 帧 / 18,837 语音帧）',
    durationOrSpk: '714.50 秒（100.08 Hz EMA 同步重采样至 50 Hz 评估 8 条肉点舌唇颌轨迹）',
    usedBy: 'Vox2Tract-Lite 客观肉点运动学相关系数（PCC）独立盲测（0% 参与训练）',
    notes: '同步对比 JAWy↔JA、LipAperture↔LD、TDx/y↔TCX/Y、TBx/y↔TBX/Y、TTx/y↔TTX/Y 真实生理器官轨迹',
    sources: [
      { label: 'USC-TIMIT 官网', url: 'https://sail.usc.edu/span/usc-timit/' },
      { label: 'JASA 2014 DOI', url: 'https://doi.org/10.1121/1.4890284' },
    ],
  },
  {
    name: '作者亲录 236 条标准国际音标与 VoQS 发声态参考实录库',
    category: '独立盲测/自录评测',
    scale: '236 条录音室标准实录（212 条纯肺部 IPA 最小对立实录 + 23 条 VoQS 发声态对照 + 1 条扩展；全库含 266 份标注 TextGrid）',
    durationOrSpk: 'IPA2Tract v4 取 213 条作高精度锚点 · Text2Prosody v3 取 187 句 · 9 条真人 VoQS 进 Tract2Vox V5 闭环盲测',
    usedBy: 'IPA2Tract-Lite v4 / Text2Prosody-Lite v3 / Tract2Vox-Lite V5 / 发音参考库基准',
    notes: '不随安装包分发原始可重混素材（内置示例已统一转为 192 kbps MP3）；为严式构音规划与闭环 VoQS 重合成提供逐帧物理真值参考',
    sources: [
      { label: 'PhoneticToolbox 参考库', url: 'https://www.phonetictoolbox.com/' },
      { label: 'VoxFigura 仓库', url: 'https://github.com/Nephelium/VoxFigura' },
    ],
  },

  // --- 7. 派生任务缓存 (3 项以清晰学术流程命名、绝不直接以内部目录代号冠名) ---
  {
    name: '多语种多发声态纯净人类实录双轨训练池（24 kHz A 轨 + 16 kHz B 轨）',
    category: '派生任务缓存',
    scale: '397,326 训 + 146 验（24 kHz 292 分片 + 16 kHz 491 分片；另带未见 JVS 120 条验证）',
    durationOrSpk: '532.59 小时（24 kHz A 轨 174.39 h + 16 kHz B 轨 358.21 h + val_jvs 0.24 h）',
    usedBy: 'Tract2Vox-Lite V5 / Vox2Tract-Lite / Vox2Spk-v3.3 消融（11,317 净化说话人）',
    notes: '由上述 16 个公开与自录语料经 SwiftF0 帧同步、静音裁切、纯净度门控及跨说话人统计归一化汇流而成（部分分源统计出自未挂载离线盘汇总清单）',
    sourceNote: '派生自上述多语种公开、授权及自建录音室实录语料，非新增独立原语料',
  },
  {
    name: '基频-声区匹配神经重合成自举飞轮集（F0-Register-Matched Neural Flywheel）',
    category: '派生任务缓存',
    scale: '625 分片 / 79,572 条闭环样本（33,000 SHIM + 27,000 条 R21+G2019 物理主库 + 20,000 跨说话人 VC；DPDFNet 3 门控筛净 4,978 条）',
    durationOrSpk: '51.6723 小时（匹配 604 名真人说话人、3,621 条嵌入向量，F0 差控制在 ±35–38 Hz 内）',
    usedBy: 'Vox2Tract-Lite（阶段三强教师与 Student XL 50% 混合反演蒸馏）',
    notes: '以 24 kHz 神经声码器反向渲染物理 M33 与跨人换声轨迹，弥合 VTL 纯物理声学管路与人类录音音色之间的分布鸿沟',
    sourceNote: '由本系统物理轨迹经 24 kHz 神经声码器与 DPDFNet 双视角流离线闭环构建',
  },
  {
    name: '多语种 252 音标集纯肺部严式 IPA 抗室内背景噪声对齐训练池',
    category: '派生任务缓存',
    scale: '训 105.7174 h / 验 11.208 h（7 语种均衡分桶 + 2,245 条固定未见验证句，不含歌唱语料）',
    durationOrSpk: 'ja 24.275h · ko 23.721h · world 19.460h · en 16.917h · zh 15.482h（含 +7.22 h 8 门控增量）· ar 3.753h · fa 2.109h',
    usedBy: 'Vox2Align-Lite v2 (v3_robust) / Text2Prosody-Lite v3（148,622 训）/ IPA2Tract-Lite v4（81,692 训）',
    notes: '在纯肺部严格清洗核心基础上增补 7,053 条保留至多 0.60 s 真实首尾静音的 AISHELL-3 连续普通话，训练期实时施加 50/50 非对称静音与有色室内背景噪声增广',
    sourceNote: '派生自 AISHELL-3、LibriSpeech、JSUT、JVS、Seoul Corpus、DoReCo、VoxAngeles (27 Tier-A)、TIMIT 等严式对齐语料',
  },
];

export const CORPUS_FAMILY_BREAKDOWN: readonly { name: string; hours: number; group: string }[] = [
  { name: 'LibriSpeech clean-100/360 (16k)', hours: 196.60, group: '真人实录 532.59 h' },
  { name: 'KeSpeech Phase 2 Clean (16k)', hours: 106.29, group: '真人实录 532.59 h' },
  { name: 'GTSinger + M4Singer / Opencpop + VocalSet + Tuvan Khoomei', hours: 73.91, group: '真人实录 532.59 h' },
  { name: 'AISHELL-3 Studio (24k)', hours: 59.61, group: '真人实录 532.59 h' },
  { name: 'ESD + Expresso + 情感/京剧精选', hours: 44.35, group: '真人实录 532.59 h' },
  { name: 'JVS + JSUT + Seoul Corpus', hours: 33.97, group: '真人实录 532.59 h' },
  { name: 'DoReCo + UCLA + Arabic + Persian (多语)', hours: 17.87, group: '真人实录 532.59 h' },
  { name: 'VTL 2.4 R21+G2019 主物理与配对合成库', hours: 234.52, group: '物理合成 464.45 h' },
  { name: 'VTL 2.4 G2025 多发声态掩码重放库', hours: 179.89, group: '物理合成 464.45 h' },
  { name: 'VTL 2.4 M33 SHIM×DP 正交专项库', hours: 50.04, group: '物理合成 464.45 h' },
];

/** Preserved alias for chart compatibility if referenced by external callers. */
export const SYNTH_180H_MODES = CORPUS_FAMILY_BREAKDOWN;

/** Real sampled training curves and verified M33 evaluation benchmarks from `experiments/m33_v2/outputs/` & V5 training log. */
export const TRAINING_CURVES = {
  /** Sampled real loss curves from training logs & `experiments/m33_v2/outputs/metrics/*.jsonl` */
  lossCurves: [
    {
      id: 'vocoder',
      label: 'Tract2Vox V5-Hybrid-TD-FIR (16k mel_24k · JVS val=0.5108)',
      steps: [50, 400, 1000, 2000, 3000, 4600, 6000, 7400, 9000, 10400, 12000, 13400, 15000, 16000],
      values: [0.5406, 0.4925, 0.5284, 0.5419, 0.5347, 0.5224, 0.5357, 0.5432, 0.5163, 0.5261, 0.536, 0.5148, 0.5124, 0.5106],
      unit: '24k Mel L1',
    },
    {
      id: 'student',
      label: 'Vox2Tract-Lite Student XL (104k 蒸馏损失)',
      steps: [50, 8200, 16400, 24550, 32750, 40900, 49100, 57250, 65450, 71250, 79450, 87600, 95800, 104000],
      values: [0.3893, 0.0715, 0.0545, 0.0425, 0.0495, 0.0463, 0.0463, 0.0399, 0.0423, 0.0357, 0.0307, 0.0280, 0.0311, 0.0345],
      unit: 'KD Loss',
    },
    {
      id: 'vox2align',
      label: 'Vox2Align-Lite v2 v3_robust (16k 抗噪声精训损失 · 误报 sp=0.0002)',
      steps: [50, 1300, 2500, 3750, 4950, 6200, 7400, 8650, 9850, 11100, 12300, 13550, 14750, 16000],
      values: [1.286, 1.138, 1.165, 1.057, 1.102, 1.181, 1.148, 0.938, 1.196, 0.951, 1.206, 0.959, 0.963, 1.074],
      unit: 'CE+CTC+32D',
    },
    {
      id: 'ipa2tract',
      label: 'IPA2Tract-Lite v4 (28k qTA+闭塞微调损失)',
      steps: [100, 2200, 4300, 6500, 8600, 10800, 12900, 15100, 17200, 19400, 21500, 23700, 25800, 28000],
      values: [0.1360, 0.1327, 0.1295, 0.1262, 0.1255, 0.1189, 0.1183, 0.1149, 0.1101, 0.1088, 0.1089, 0.1067, 0.1035, 0.1016],
      unit: 'Pos+Area+Src',
    },
    {
      id: 'prosody',
      label: 'Text2Prosody-Lite v3 (36k 多语损失)',
      steps: [100, 2800, 5600, 8300, 11100, 13900, 16600, 19400, 22100, 24900, 27700, 30400, 33200, 36000],
      values: [4.275, 2.612, 2.475, 2.370, 2.287, 2.198, 2.133, 2.085, 2.041, 2.000, 1.974, 1.952, 1.951, 1.940],
      unit: 'Dur+F0+Pause',
    },
  ],

  /** Sampled Tract2Area-Proxy v2 convergence (epochs 5..80) */
  tract2areaEpochCurve: [
    { epoch: 5, mae6z: 0.07254, maeTight: 0.02706, r2: 0.98537 },
    { epoch: 15, mae6z: 0.04525, maeTight: 0.01891, r2: 0.99337 },
    { epoch: 25, mae6z: 0.03242, maeTight: 0.01512, r2: 0.99598 },
    { epoch: 40, mae6z: 0.02604, maeTight: 0.01289, r2: 0.99688 },
    { epoch: 60, mae6z: 0.02378, maeTight: 0.01231, r2: 0.99719 },
    { epoch: 80, mae6z: 0.01878, maeTight: 0.00975, r2: 0.99805 },
  ],

  /** Vox2Tract R2-Trill Teacher (s=62k) exact 33-dim R² from `outputs/models/inverter.json` */
  m33PerDimR2: [
    { dim: 'RA', val: 0.9648, group: '声源' },
    { dim: 'XB', val: 0.9377, group: '声源' },
    { dim: 'XT', val: 0.9280, group: '声源' },
    { dim: 'TCX', val: 0.9255, group: '声道' },
    { dim: 'REG', val: 0.9060, group: '声源' },
    { dim: 'TRY', val: 0.8875, group: '声道' },
    { dim: 'VO', val: 0.8774, group: '声道' },
    { dim: 'TRX', val: 0.8753, group: '声道' },
    { dim: 'TCY', val: 0.8716, group: '声道' },
    { dim: 'CA', val: 0.8611, group: '声源' },
    { dim: 'DP', val: 0.8530, group: '声源' },
    { dim: 'HY', val: 0.8394, group: '声道' },
    { dim: 'ASP_G', val: 0.8315, group: '声源' },
    { dim: 'TTX', val: 0.8083, group: '声道' },
    { dim: 'SKEW', val: 0.8069, group: '声源' },
    { dim: 'PR', val: 0.8065, group: '声源' },
    { dim: 'TTY', val: 0.8013, group: '声道' },
    { dim: 'SHIM', val: 0.7975, group: '声源' },
    { dim: 'TS1', val: 0.7904, group: '声道' },
    { dim: 'LAG', val: 0.7844, group: '声源' },
    { dim: 'LH', val: 0.7815, group: '声道' },
    { dim: 'LP', val: 0.7486, group: '声道' },
    { dim: 'LD', val: 0.7416, group: '声道' },
    { dim: 'TBY', val: 0.7289, group: '声道' },
    { dim: 'HX', val: 0.7270, group: '声道' },
    { dim: 'JA', val: 0.7078, group: '声道' },
    { dim: 'TBX', val: 0.6894, group: '声道' },
    { dim: 'VS', val: 0.6462, group: '声道' },
    { dim: 'TS2', val: 0.6373, group: '声道' },
    { dim: 'JX', val: 0.6315, group: '声道' },
    { dim: 'TS3', val: 0.5858, group: '声道' },
    { dim: 'FL', val: 0.4699, group: '声源' },
    { dim: 'ASP_TILT', val: 0.3863, group: '声源' },
  ],

  /** Text2Prosody-Lite v3 (36k) 7-domain validation metrics from `text2prosody_m33_v3_strict/summary.json` */
  prosody7Lang: [
    { domain: '日语 (JA · 东京高低重音)', durMaeMs: 17.84, f0MaeSt: 1.476, f0Corr: 0.8866 },
    { domain: '中文 (ZH · 声调)', durMaeMs: 22.31, f0MaeSt: 1.193, f0Corr: 0.7653 },
    { domain: '英语 (EN · 重音)', durMaeMs: 22.56, f0MaeSt: 1.945, f0Corr: 0.5194 },
    { domain: '波斯语 (FA · 长音)', durMaeMs: 24.25, f0MaeSt: 0.744, f0Corr: 0.6922 },
    { domain: '阿拉伯语 (AR · 长音)', durMaeMs: 24.52, f0MaeSt: 1.035, f0Corr: 0.6838 },
    { domain: '韩语 (KO · 松/紧/送气三向对立)', durMaeMs: 25.30, f0MaeSt: 2.383, f0Corr: 0.5422 },
    { domain: '跨语系多语种综合 (World)', durMaeMs: 41.04, f0MaeSt: 2.683, f0Corr: 0.2335 },
  ],

  /** USC-TIMIT 8-channel EMA blind comparison (M27 vs M33 from `ipa_m33_preview/summary.json`) */
  uscEma8ChCompare: [
    { axis: 'TBy ↔ TBY', m27: 0.7235, m33: 0.7202 },
    { axis: 'LipAp ↔ LD', m27: 0.6768, m33: 0.6835 },
    { axis: 'TTx ↔ TTX', m27: 0.6151, m33: 0.6415 },
    { axis: 'TDy ↔ TCY', m27: 0.5738, m33: 0.6030 },
    { axis: 'TDx ↔ TCX', m27: 0.5138, m33: 0.4963 },
    { axis: 'TBx ↔ TBX', m27: 0.5167, m33: 0.4876 },
    { axis: 'TTy ↔ TTY', m27: 0.4470, m33: 0.4859 },
    { axis: 'JAWy ↔ JA', m27: 0.4965, m33: 0.4777 },
  ],

  /** Tract2Vox V5-Hybrid-TD-FIR (16k) vs Legacy V3.3 head-to-head (`head2head_routeA_vs_legacy.json`) */
  vocoderHead2Head: [
    { metric: '女声导览 STOI ↑', legacy: 0.8883, v5: 0.8919 },
    { metric: '男声导览 STOI ↑', legacy: 0.889, v5: 0.8963 },
    { metric: '英语导览 STOI ↑', legacy: 0.8829, v5: 0.8956 },
    { metric: '嘎裂 STOI ↑', legacy: 0.6282, v5: 0.6763 },
    { metric: '重嘎裂 STOI ↑', legacy: 0.5283, v5: 0.568 },
    { metric: '假声 STOI ↑', legacy: 0.329, v5: 0.3523 },
    { metric: '跨说话人 VC A→B ↑', legacy: 0.488, v5: 0.6743 },
    { metric: '跨说话人 VC B→A ↑', legacy: 0.5783, v5: 0.7042 },
    { metric: '9人实录VoQS STOI↑', legacy: 0.4385, v5: 0.4791 },
  ],

  /** Tract2Vox V5-Hybrid-TD-FIR verified eval & head2head highlights */
  vocoderV5Metrics: {
    valMel24k: 0.5108,
    valWavlmL24: 0.9086,
    valWavlmL6: 0.845,
    valSpkCos: 0.8539,
    valCycleM33: 0.0146,
    e2eCorr: 0.999999,
    e2eWavMae: 0.000061,
    spkALsdBefore: 10.82,
    spkALsdAfter: 9.5,
    spkBLsdBefore: 14.28,
    spkBLsdAfter: 11.87,
    enLsdBefore: 15.06,
    enLsdAfter: 11.77,
    whisperSnrBefore: 18.6,
    whisperSnrAfter: 21.5,
    voicelessSnrBefore: 12.6,
    voicelessSnrAfter: 13.7,
    vcABBefore: 0.488,
    vcABAfter: 0.6743,
    vcBABefore: 0.5783,
    vcBAAfter: 0.7042,
    realVoqsBefore: 0.4385,
    realVoqsAfter: 0.4791,
  },

  /** IPA2Tract v4 stop closure & qTA metrics (`ipa2tract_m33_v4_qta/summary.json`) */
  ipa2tractV4Metrics: {
    qtaBaselineMae33: 0.0901,
    v4Mae33: 0.06748,
    gainPct: 25.11,
    valAreaCm2: 0.3187,
    valClosureAreaCm2: 0.1885,
    valClosureOralMedCm2: 0.0119,
    valUnvoicedRaMed: -0.0183,
  },

  /** Physiological gate metrics (`inverter.json`, `vox2spk.json`, `tract2area_m33/summary.json`) */
  physioGates: [
    { name: '常态浊声 DP 中位数 ↓', value: 0.01172, target: '≤ 0.030', status: '通过' },
    { name: '常态浊声 DP P90 ↓', value: 0.01953, target: '≤ 0.080', status: '通过' },
    { name: 'UCLA EGG DP AUC (161 条 7 语种) ↑', value: 0.7460, target: 's=56k 峰值 0.7925', status: '实测记录' },
    { name: 'SHIM40 → DP 正交串扰 ↓', value: 0.0000, target: '≤ 0.015', status: '零串扰' },
    { name: 'Vox2Spk-v3.1 EER ↓', value: 0.0303, target: '3.03%', status: '通过' },
    { name: 'JVS 跨发声态 Cos 边界 (JVS_m) ↑', value: 0.5468, target: '+0.5468', status: '门控优选' },
    { name: 'DPDF 跨视角验证 EER ↓', value: 0.0000, target: '0.00%', status: '通过' },
    { name: 'Tract2Vox V5 JVS WavLM-L24 ↑', value: 0.9086, target: 'ONNX 0.9079 (Step 0: 0.8979)', status: '全线最优' },
    { name: 'Tract2Vox V5 JVS 声纹余弦 ↑', value: 0.8539, target: 'Step 0: 0.8451', status: '全线最优' },
    { name: 'Tract2Vox V5 ORT 端到端相关性 ↑', value: 0.999999, target: 'T=150 MAE 4.7e-5..6.7e-5', status: '通过' },
    { name: 'Tract2Area 6 区 R² 均值 ↑', value: 0.99805, target: '≥ 0.995 (紧缩 MAE 0.00975 cm²)', status: '通过' },
    { name: 'Vox2Align v3_robust 室内噪声误报 (sp_fp) ↓', value: 0.0002, target: '≤ 0.010', status: '通过' },
  ],

  /** Compatibility alias for tests or charts referencing prior property keys */
  v4PerDimPcc: [] as readonly { dim: string; val: number; group: string }[],
} as const;

export interface FrontendRobustnessSpec {
  id: string;
  title: string;
  badge: string;
  sourcePath: string;
  formulaOrSpec: string;
  details: readonly string[];
}

export const FRONTEND_AND_ROBUSTNESS_SPECS: readonly FrontendRobustnessSpec[] = [
  {
    id: 'fe-165d',
    title: '165 维统一 50 Hz 声学特征前端',
    badge: '16 kHz · n_fft=1024 · win=640 · hop=320',
    sourcePath: 'experiments/m33_v2/train_m33_inverter.py & engine/m33_onnx_runtime.py',
    formulaOrSpec: 'x_165 = [rel_mel(80), delta_mel(80), rel_energy(1), spec_cues(4)]',
    details: [
      '分帧参数：16 kHz 输入经对称反射填充 (320, 480) 与中心偏移 160 后做 40 ms 汉宁窗短时傅里叶变换（50 Hz 帧率），对齐 PyTorch 训练与 NumPy/TS 推理数值。',
      'rel_mel (80)：40–7600 Hz 80 通道 Slaney 对数梅尔谱，按 (log(max(mel, 1e-10)) + 8.0) / 4.0 缩放后做整句均值归一化。',
      'delta_mel (80)：中心差分 0.5 · (log_mel[t+1] − log_mel[t−1])（首尾采用前/后向差分）。',
      'rel_energy (1) 与 spec_cues (4)：log(mean(w²)+1e-10)/4 − P95(energy)，叠加 [40–400, 400–2000, 2000–4000, 4000–7600] Hz 宽带相对斜率 [b_mid−b_low, b_sng−b_low, b_hi−b_low, b_hi−b_mid]。',
    ],
  },
  {
    id: 'fe-widef0',
    title: 'WideF0 宽音域基频校正与 4 维周期线索前端',
    badge: '分析范围 20–1200 Hz · 4 通道音高特征',
    sourcePath: 'experiments/m33_v2/wide_f0_frontend.py & engine/m33_onnx_runtime.py',
    formulaOrSpec: 'pitch_4 = [log_f0_wide, voiced_flag, ac_1T, ac_2T]',
    details: [
      'SwiftF0 底座（fmin=46.875 Hz, fmax=1200 Hz）叠加女高音假声区（600–1200 Hz）：8192 点 FFT 检验 2..8 阶次谐波否决阈值 0.126，结合 18 阶 Levinson-Durbin 线性预测残差自相关 ≥0.42 与 3 帧 1 半音连续性校验。',
      '周期倍增（DP）与极低音（20–75 Hz）挽救：计算 3500 Hz 内奇偶谐波落差 even_odd_db 与半周期 |LP 残差| 相对显著度（(even_odd_db≥2.3 & half≥0.10) 或 (≥5.0 & ≥0.06)）；声带闭塞低频浊音杠剔除条件为 (e_lo500/e_tot)<0.03 且残差波峰因数 <3.25。',
      '4 通道周期线索：log_f0 = 2·(ln(f0)−ln(40))/(ln(600)−ln(40))−1（清音置 0）；30 ms（480 样点）自相关分别在 lag1 = clamp(round(16000/f0), 13, 960) 与 lag2 = clamp(2·lag1, 26, 960) 上求取 ac_1T 与 ac_2T。',
    ],
  },
  {
    id: 'fe-dpdf-aug',
    title: 'DPDFNet 3 门控存活筛选与在线 GPU 信道增广',
    badge: '前端降噪 3 门控 · 在线随机通道退化',
    sourcePath: 'experiments/m33_v2/input_robustness.py',
    formulaOrSpec: 'rms_d/rms_c ≥ 0.35 · 塌陷帧率 ≤ 0.15 · 40-Mel MAE ≤ 6.5 dB',
    details: [
      'DPDFNet 三项存活门控：经 48 kHz DPDFNet 降噪后须同时满足 (1) 均方根能量比 rms_d/rms_c ≥ 0.35；(2) 有效语音帧（frm_c ≥ 0.25·rms_c）塌陷比（frm_d < 0.15·frm_c）≤ 0.15；(3) 40-Mel 有效帧 MAE ≤ 6.5 dB（下限 -50 dB）。',
      '在线 GPU 信道随机增广默认分布：p_gain=0.85（−24 至 +6 dB 增益加 6.3e-4 ADC 本底噪）、p_noise=0.25（三抽头有色噪声 [0.5, 0.3, 0.2]，SNR 12–28 dB）、p_eq=0.25（单极点谱倾 α∈[−0.20, +0.20]）、p_clip=0.09（激励 1.18–1.85 削波 ±0.985）、p_denoise_sim=0.10（512-FFT 软维纳与高频滚降）。',
    ],
  },
];

export interface ModelTrainingRecipeDetail {
  id: string;
  name: string;
  stageLabel: string;
  scriptPath: string;
  initSource: string;
  optimizer: string;
  lrSchedule: string;
  batchPrecision: string;
  stepsAndClip: string;
  lossFormula: string;
  lossTerms: readonly string[];
  samplingAndAug: readonly string[];
  ablationOrNotes: string;
}

export const MODEL_TRAINING_RECIPES_DETAIL: readonly ModelTrainingRecipeDetail[] = [
  {
    id: 'rec-vox2tract',
    name: 'Vox2Tract-Lite (M33 Student XL) & R2-Trill 教师模型',
    stageLabel: '教师 62,000 步 → 学生 XL 104,000 步蒸馏',
    scriptPath: 'experiments/m33_v2/train_m33_stage5_student.py & train_m33_inverter.py / train_m33_stage4_final.py',
    initSource: '教师：基础物理反演阶段从头训至 25,000+ 步再经混合飞轮精调至累计 62,000 步；学生 XL：从头随机初始化蒸馏冻结 R2-Trill 教师模型',
    optimizer: 'AdamW(weight_decay=1e-4, fused=True)；教师基础阶段 lr=3e-4 → 混合精调 lr=1e-4；学生 lr=3.0e-4',
    lrSchedule: '500 步线性预热（min(1.0, rel_step/500)），余弦退火至 1.0e-5（教师混合精调为 400 步预热→1e-5）',
    batchPrecision: '前向 bf16 混合精度 + TF32，全部损失严格 fp32；脚本默认 batch=32，生产学生配置提至大批量并每 4 步插入真实流式长片段（100 帧）',
    stepsAndClip: '学生生产收官 104,000 步（grad_clip = 2.0）；教师累计 62,000 步（grad_clip = 2.0）',
    lossFormula: '真人步：L = l_kd_c + 0.35·l_kd_v + 0.10·l_kd_a；物理与飞轮步：L = 0.40·l_gt + 0.60·(l_kd_c + 0.30·l_kd_v + 0.10·l_kd_a)',
    lossTerms: [
      'l_kd_c：学生与教师 33D 控制轨迹 masked SmoothL1(β=0.08)；l_kd_v：一阶差分速度 SmoothL1(β=0.05)；l_kd_a：65 段截面积 SmoothL1(β=0.10)。',
      'l_gt（compute_m33_loss）：l_main + 0.30·l_vel + 0.12·l_acc + 0.35·l_quad + 0.10·l_area；仅对 [DP, SHIM, ASP_G] 施加稀疏反平方根加权 w∈[1.0, 2.0]，LH=1.0。',
      'l_quad：Pack C 四象限正交组相对于基线臂 0 的 DP 与 SHIM 增量 SmoothL1(β=0.05) 监督；教师可选 AbS 步每 4 步（12 条×64 帧）加入 0.35·(0.65·l_mel_r + 0.35·l_anc_r)。',
    ],
    samplingAndAug: [
      '50% 464.45 h 物理合成主池（含 8 h 颤音集按 ~0.14 配比）+ 50% 79,572 条自举飞轮集，每 4 步穿插 1 批真人实录流式批（35% 24k / 65% 16k）。',
      '非对称干净教师/加噪学生蒸馏：冻结教师模型始终读取纯净波形 waves_clean，学生读取经 p_gain=0.80 (-24..+6 dB)、p_noise=0.30 (12..28 dB)、p_clip=0.09、p_eq=0.25 扰动的 waves_stu（已过 DPDFNet 的飞轮样本跳过信道增广）。',
    ],
    ablationOrNotes: '去除 WavLM-Large 25L 与 BiLSTM 后参数由教师大幅压缩至 12.04 M（23.17 MiB FP16s），在独立 USC-TIMIT EMA 盲测上 JA 相关系数由教师 0.4867 反超至 0.5012（s=100k 峰值 0.5101）。',
  },
  {
    id: 'rec-vox2align',
    name: 'Vox2Align-Lite v2 (v3_robust · 252 严式 IPA)',
    stageLabel: 'v2_strict 热启动 → v3_robust 16,000 步收官',
    scriptPath: 'experiments/m33_v2/train_vox2align_m33.py & prep_aishell3_v3_extra_shards.py',
    initSource: '由 252 音标集 v2_strict 权重经 --warm-start 延续，挂载合并增量清单 manifest_align_m33_v3_robust.json（105.72 h）',
    optimizer: 'AdamW(lr=1.2e-4 [脚本默认 4.5e-4], weight_decay=1e-4, fused=True)',
    lrSchedule: '1,000 步线性预热（min(1.0, rel_step/1000)），余弦退火至 1.0e-5',
    batchPrecision: 'Conformer 主干 bf16 自动混合精度，6 项损失严格在 autocast 外以 fp32 计算（尤防 CTC 下溢）；batch_size=64（分桶填充浪费 <8%）',
    stepsAndClip: 'v3_robust 精调 16,000 步（grad_clip = 2.5）；best.pt 命中于 Step 16,000',
    lossFormula: 'L = l_ce + 0.55·l_ctc + 0.80·l_f32 + 0.50·l_bnd + 0.45·l_sp + 0.15·l_lang',
    lossTerms: [
      'l_ce：252 类逐帧交叉熵（--robust-sil-aug 下 label_smoothing=0.025 且 SIL 帧权重提升至 1.15×；标准为 0.03）。',
      'l_ctc：CTCLoss(blank=0, zero_infinity=True) 严格 fp32 监督盲解码单调序列。',
      'l_f32：仅在非静音有效音素帧计算的 32 维严式特征 BCEWithLogits；l_bnd：±1 帧 0.45 软化双边界目标 BCEWithLogits（pos_weight=[4.0, 5.0]）。',
      'l_sp：语音/静音掩码 BCEWithLogits（--robust-sil-aug 下权重由 0.25 升至 0.45 且静音帧错报惩罚 1.6×）；l_lang：10 语种识别交叉熵（SIL 帧掩码 -100）。',
    ],
    samplingAndAug: [
      '按 sqrt(count) 语种均衡采样；35% 语种 ID Dropout（lang_id→0，训练无语种自动标注）；12% 跨语种语码转换拼接（70% 概率插入 4..45 帧真实静音隙）。',
      '非对称长静音与有色室内背景噪声增广（_apply_robust_silence_aug）：1.5% 纯静音/纯噪声负样本（40..179 帧）、48% 双端独立 0..75 帧（最长 1.5 s）填充（20% 数字零 / 80% 一阶自回归 AR(1) α∈[0, 0.88] 室内背景噪声 + 25% 50/60 Hz 交流哼声；15% 边距注入 −40..−27 dB 呼吸气流负样例）。',
    ],
    ablationOrNotes: '推理侧配合 engine/onnx_guided_alignment.py 4 语种（中 18 / 英 30 / 日 23 / 韩 18 组 + 6 双元音）LogSumExp 纯帧 Viterbi，消除旧版 0.72/0.28 CTC 混合拖拽效应。',
  },
  {
    id: 'rec-tract2vox',
    name: 'Tract2Vox-Lite (V5-Hybrid-TD-FIR 24 kHz)',
    stageLabel: 'V3.3 (6k) Parseval 热启动 → V5 16,000 步混合时域',
    scriptPath: 'experiments/m33_v2/train_tract2vox_hybrid_hnm_24k.py & tract2vox_hybrid_hnm_24k.py',
    initSource: '承接收敛的 V3.3-Whisper-Clean 权重（gen_ema + MPD/MRD），初始化自动向 noise_mag_head.bias 施加实测 Parseval 偏置 -3.048892（ln(0.047494/1.001750)），避免阶跃爆音',
    optimizer: 'AdamW(betas=(0.8, 0.99), weight_decay=1e-4, fused=True)；生成网络主干 lr=8.0e-5，noise_mag_head 2.5×（2.0e-4）；判别网络 lr=8.0e-5',
    lrSchedule: '前 300 步热身倍率 0.15 + 0.85·(rel/300)，余弦退火至 lr_min=8.0e-6；生成器 EMA 衰减前 2,000 步 0.995、其后 0.999',
    batchPrecision: '生成器与三路判别器全程严格 FP32 + TF32（杜绝 bf16 对 100 Hz 复数谐波相位与因果 FIR 滤波精度破坏）；仅冻结辅助评分模型使用 bf16；batch A=10 / B=6 / C=4（每 2 步）',
    stepsAndClip: '16,000 步（gan_start=300；G 与 D 各自 grad_clip = 5.0）；验证指标以 s=16k EMAs 导出',
    lossFormula: 'L_G_core = 45·L_mel24 + 30·L_mel16 + 2.5·L_spk + 4·L_lin24 + 1·L_env24 + 8·L_dc + 2·L_obs + 4·L_sil_wav + 2·L_sil_nlm (+ 奇数步 WavLM + 偶数步闭环 VC)',
    lossTerms: [
      'L_D = LSGAN(MPD_24k[2,3,5,7,11]) + LSGAN(MRD_24k[2048,1024,512]) + 0.7·LSGAN(MRD_16k[1024,512,256])；对抗损失步（step≥300）：+ 1.0·l_adv24 + 2.0·l_fm24 + 0.7·(l_adv16 + 2.0·l_fm16)。',
      'L_lin24（4 分辨率 2048/1024/512/256 线性幅度 L1 + 0.5× 高于 6 kHz L1）、L_env24（2 ms/4 ms 对数均方根与差分 L1）、L_dc（8.0× 全局与 40 ms 窗直流抑制）、L_obs（清塞擦高频窗）、L_sil_wav / L_sil_nlm（将停顿压至 −100 dB）。',
      '奇数步注入 6.0·L_WavLM_L6 + 6.0·L_WavLM_L24；偶数步注入 12.0·L_cycle_C（经冻结 R2-Trill 教师重点加权 DP 2.6 / RA 2.4 / ASP_G 2.4）+ 2.0·L_sil_C，并每 2 步监督 4 对跨人声音转换：2.5·L_vc_spk + 4.5·L_vc_L24 + 0.35·L_vc_adv。',
    ],
    samplingAndAug: [
      'live_student_prob = 0.50：50% A/B 路真实样本的教师 M33 轨迹实时替换为 Vox2Tract-Lite Student XL 输出，使声码器原生适应学生反演的停顿 PR 分布。',
      'voqs_morph_prob = 0.50：50% C 路物理轨替换为 12 种发声态反事实变换（α∈[0.68, 1.0]）；A/B 路各 33% 抽取 9,323 条 24 kHz/16 kHz 稀有发声态集；开启 expressive_balance 加权。',
    ],
    ablationOrNotes: 'V5 将 Path B 替换为 n_fft=1024 实倒谱 Hilbert 因果最小相位纯时域 FIR（fir_len=384 = 16 ms，末尾 48 样点半汉宁窗平滑，10 ms 余弦交叉淡入），在三路盲比中完胜 V3.3 与被淘汰的 V6 HiFiGAN（已彻底移除，3.5×–4.8× 更慢且音质全面落后）。',
  },
  {
    id: 'rec-vox2spk',
    name: 'Vox2Spk-Lite (v3.1 全库跨发声态与 DPDF 解耦)',
    stageLabel: 'v2.1 热启动与关系蒸馏 → v3.1 10,000 步门控优选',
    scriptPath: 'experiments/m33_v2/train_vox2spk_v3_full.py',
    initSource: '由收敛的 v2.1 声纹检查点热启动，并复制一份冻结参考编码器提供关系 Gram 矩阵蒸馏',
    optimizer: 'AdamW(weight_decay=1e-4, fused=True)；主干 lr=3.2e-4，SubCenter-AAM-Softmax 分类头 2.5×（8.0e-4）',
    lrSchedule: 'CosineAnnealingLR(T_max=10000, eta_min=1.0e-5)（无预热）',
    batchPrecision: 'bf16 自动混合精度；每步 64 名说话人配对（共 128 条 2.5 s 裁剪语音）',
    stepsAndClip: '10,000 步（grad_clip = 3.0）；SubCenter-AAM 参数 k=3, scale=30.0, margin=0.25',
    lossFormula: 'L = L_AAM(k=3, s=30, m=0.25) + 2.0·L_pull + 0.55·L_NCE(τ=0.07) + 0.35·L_rel',
    lossTerms: [
      'L_pull：同一说话人正样本余弦距离 ((1−cos)·(1 + 1.5·is_cross))，对跨发声态对施加 2.5× 拉近权重。',
      'L_NCE：批内 64×64 对称 InfoNCE 对比损失（温度 τ=0.07），拉开不同说话人间距。',
      'L_rel：冻结 v2.1 参考矩阵关系蒸馏 smooth_l1(emb·embᵀ, emb_t·emb_tᵀ)，保持全库身份流形稳定。',
    ],
    samplingAndAug: [
      'DPDFNet 双视角配对池（450 名训练说话人 50% 洁净直过 / 50% 加 SNR 12–22 dB 噪声后过 3 门控 DPDFNet）；35% 跨风格/跨视角说话人配对（72% 选跨发声对）+ 65% 开放集。',
      '在线信道增广（p_gain=0.85, p_noise=0.25, p_clip=0.09, p_eq=0.25, p_denoise_sim=0.10）+ SpecAugment（p=0.55 频域 2–8 通道、时域 4–14 帧）。',
    ],
    ablationOrNotes: '严格剔除作者自录跨发声态独白子集、EmotionTalk、EMVD、图瓦呼麦及 12 名 UCLA-EGG 盲测保留说话人。随后扩展至 11,317 说话人的 v3.3 全局消融实验虽把 EER 压至 2.27%，却使 JVS 跨发声态同一说话人区分边界（JVS_m）由 +0.5468 暴跌至 +0.4052，故复合门控自动保留更稳健的 v3.1。',
  },
  {
    id: 'rec-ipa2tract',
    name: 'IPA2Tract-Lite v4 (qTA + 4 维塞音阶段 + 闭塞守卫)',
    stageLabel: 'v3_strict 热启动扩展 108D → v4 28,000 步',
    scriptPath: 'experiments/m33_v2/train_ipa2tract_m33_v4.py & engine/m33_qta_baseline.py',
    initSource: '由 ipa2tract_m33_v3_strict/best.pt 热启动，并将输入投影权重矩阵由 104 维扩充至 108 维（新增 phase4 列零初始化）',
    optimizer: 'AdamW(lr=3.2e-4, weight_decay=2e-4, fused=True)',
    lrSchedule: '500 步线性预热，余弦退火至 1.0e-5',
    batchPrecision: '前向 bf16 混合精度，损失与冻结 Tract2Area-Proxy 代理调用严格 fp32；脚本默认 batch=64（复现配置可用 48）',
    stepsAndClip: 'v4 生产收官 28,000 步（grad_clip = 2.0）；基于 Xu Yi 3 阶临界阻尼 qTA G(s)=λ³/(s+λ)³ 200 Hz 零阶保持 IIR 基线',
    lossFormula: 'L = L_pos + 0.50·L_vel + 0.28·L_acc + 0.40·L_pin + 0.28·L_area + 0.40·L_stop_src + 1.20·L_unv_leak',
    lossTerms: [
      'L_pos / L_vel / L_acc：对 14 个关键发音器官及声门通道（TTX/Y, TBX/Y, TCX/Y, LP, LD, VO, VS, PR, RA, DP, ASP_G）施加 1.50× 通道权重，并在塞音构音帧再施 1.65× 帧权重。',
      'L_area：冻结 Tract2Area-Proxy v2 实时评估 6 区截面积 SmoothL1(β=0.035)，加权 w_tight = 1.0 + 2.5·exp(−az_t/0.20) + 5.0·is_cl·(az_t < 0.25)（实测 +5.0× 紧缩惩罚）。',
      'L_stop_src（[PR, RA, ASP_G, ASP_TILT] 塞音气动与声源跟踪）+ L_unv_leak（清辅音段惩罚 relu(xh_RA + 0.02)²，彻底消除清音漏声）。',
    ],
    samplingAndAug: [
      '81,692 训 + 2,583 验（全量通过 Tier-2 QC）实录片段，每批必保 3 条作者标准 IPA 锚点，每 7 步（~14.3%）替换为 2,400 条物理 12 类颤音填补训练。',
      '条件增广：12% 中立构型 Dropout、12% 邻音 32D 漂移、36% 关键帧锁定模拟（Mode A 声源锁定 28% / Mode B1 动态钟形窗锁定 24% / Mode B2 偏移静态锁定 28% / Mode C 随机多维锁定 20%）、40% 纯净 qTA 基线。',
    ],
    ablationOrNotes: '闭塞时域回收策略自动向塞音前的 sil 帧最多借用 60 ms（a_k ≤ 0.14 且 PR ≥ 280 Pa），qTA 持阻时间常数显著硬化（例如 TTX/LD 由 13 ms 缩至 6 ms，PR/RA/ASP_G 由 6 ms 缩至 5 ms），使口腔闭塞最小截面积中位数压至 0.0119 cm²。',
  },
  {
    id: 'rec-text2prosody',
    name: 'Text2Prosody-Lite v3 (8 语种 + 长音 is_long 串联)',
    stageLabel: '7 语种主训 36,000 步 · val_score 2.8494',
    scriptPath: 'experiments/m33_v2/train_text2prosody_m33.py',
    initSource: '可选承接前序检查点或从头训练；数据涵盖 148,622 训练句 + 18,260 验证句（含 44,694 处显式长音标注）',
    optimizer: 'AdamW(lr=5.0e-4, weight_decay=3e-4, fused=True)',
    lrSchedule: '600 步线性预热，余弦退火至 1.0e-5',
    batchPrecision: 'bf16 自动混合精度前向 + fp32 损失；ConformerBlock(d=192, k=7, dropout=0.12) + 1 层 BiGRU(96×2)；batch_size = 96',
    stepsAndClip: 'v3 生产收官 36,000 步（grad_clip = 2.0）；前 65% 训练步中有 50% 概率使用真实 log_dur 做教师强制条件传递',
    lossFormula: 'L = 2.0·L_dur + 1.0·L_f0 + 0.65·L_slope + 0.35·L_trans + 0.25·L_voi + 0.25·L_pflag + 0.30·L_pdur',
    lossTerms: [
      'L_dur：log_dur SmoothL1(β=0.15)（基准时长 DUR_REF_MS = 80.0 ms）。',
      'L_f0 / L_slope / L_trans：3 点相对半音 F0（箝位 [-14, +16] st）、音段斜率 (p2−p0) 与曲率 (p1 − 0.5(p0+p2))，以及相邻音素衔接连贯性（world、中文纯时长分桶与英文纯时长分桶对 F0 损失设掩码权重 0）。',
      'L_voi（浊声概率 BCE）+ L_pflag（音末停顿概率 BCE，pos_weight=3.5）+ L_pdur（停顿对数时长 SmoothL1，基准 PAUSE_REF_MS = 120.0 ms）。',
    ],
    samplingAndAug: [
      '多语种采样权重：zh 0.25 / 普通话单字调分桶 0.03 / 中文纯时长分桶 0.04 / en 0.23 / 英文纯时长分桶 0.06 / 作者参考 IPA 分桶 0.015 / ja 0.23 / ko 0.08 / ar 0.03 / fa 0.02 / world 0.015（显式排除 UCLA 单字元音切片）。',
      '18% 中/英/日/韩跨语种句内拼接增广（上限 190 音素，首分句 +0.30 st / 次分句 −0.30 st 下倾偏置）+ 20% LANG_IPA 无语种记音 Dropout + 30% 普通话半三声向全三声扰动替换。',
    ],
    ablationOrNotes: '第 0 结构位显式引入 phonemic length 标记 is_long 后，阿拉伯语时长 MAE 由 29.85 ms 骤降 5.33 ms 至 24.52 ms（F0 r 0.6338 → 0.6838），日语依托 17,734 份原生 HTS 标签实现高低重音 100% 对齐与 F0 r=0.8866。',
  },
  {
    id: 'rec-tract2area',
    name: 'Tract2Area-Proxy v2 (百万构型截面积物理代理)',
    stageLabel: '80 epochs 全量收敛（6 区均值 R² 0.99805）',
    scriptPath: 'experiments/m33_v2/train_tract2area_m33.py',
    initSource: '从头在 1,000,000 训 + 30,000 验 R21 声道几何真值上直接拟合物理前向映射',
    optimizer: 'AdamW(lr=1.5e-3, weight_decay=1e-5, fused=True)',
    lrSchedule: '无预热，逐 epoch 余弦退火至 1.0e-5（共 80 epochs）',
    batchPrecision: '全程严格 FP32 + TF32（禁用 bf16 以维持 0.01 cm² 级紧缩边界亚毫米精度）；batch_size = 2,048',
    stepsAndClip: '80 epochs（~39,040 步，RTX 5090 全程耗时仅 134.6 s；grad_clip = 2.0）',
    lossFormula: 'L = L_zone + 0.35·L_zone_log + 0.50·L_tube',
    lossTerms: [
      'L_zone：6 紧缩区 SmoothL1(β=0.04) 按指数紧缩重加权 w_tight = 1.0 + 2.5·exp(−z_true / 0.25)，高权重锚定极狭缝与完全闭塞状态。',
      'L_zone_log：对数截面积变形 L1(log1p(pred·5), log1p(true·5))，放大微小面积相对比例敏感度。',
      'L_tube：50 段口咽主声道截面数组 SmoothL1(β=0.06)，双输出头均采用 Softplus(β=6.0) 确保物理面积严格非负。',
    ],
    samplingAndAug: [
      '训练配比：48% M33 主库 + 16% 12 类颤音与紧缩构型 + 20% 局部紧缩高斯扰动（σ = 0.14·span）+ 16% 20D 边界盒均匀采样。',
      '验证配比：30,000 构型涵盖 45% M33 验证 + 20% 颤音验证 + 35% 全参数空间均匀校验。',
    ],
    ablationOrNotes: 'ORT 导验 6 区偏差仅 0.00016 cm²、50 管 0.000463 cm²；在 ≤0.30 cm² 关键紧缩区内实测 MAE 低至 0.00975 cm²，成为 IPA2Tract v4 塞音闭塞守卫的唯一数值仲裁器。',
  },
];

export interface RuntimeDspGuardSpec {
  id: string;
  name: string;
  triggerRange: string;
  targetSide: string;
  extraOnnxPass: string;
  mechanism: string;
  sourceRef: string;
}

export const RUNTIME_DSP_GUARD_SPECS: readonly RuntimeDspGuardSpec[] = [
  {
    id: 'dsp-ipa2tract-330',
    name: '未锁定常态浊声高基频声源锚定（v1.0.1）',
    triggerRange: '未锁定语音帧 F0 > 330 Hz（330–390 Hz 余弦过渡）',
    targetSide: '桌面 Python 与浏览器 Pyodide 共用引擎',
    extraOnnxPass: '80–330 Hz 零额外开销；>330 Hz 仅对声源维混入 1 次 200 Hz 参考前向',
    mechanism: '保留高音下的 0–19 维真实声道口腔形变，仅把未显式锁定的 20–32 维声门参数锚定到 200 Hz 常态浊声输出并做余弦融合，消除 IPA2Tract 在女高音/假声基频外推引起的挤喉感',
    sourceRef: 'engine/keyframe_lite.py & src/data/browser-ipa2tract-bridge.py',
  },
  {
    id: 'dsp-valley-360',
    name: 'V5 中高基频泛音空谷漏噪压制（v1.0.1）',
    triggerRange: '常态浊声帧 F0 > 360 Hz（360–430 Hz 渐变；ASP_G≤0.32 & DP≤0.25）',
    targetSide: '桌面 Python 与浏览器 WebDSP 双端同构',
    extraOnnxPass: '零额外 ONNX 推理（纯频域轻量运算）',
    mechanism: '沿 ±15 频点窗口计算激励谱峰谷落差 drop，将 550 Hz 以上泛音空谷处的 noise_log_mag 最高衰减 2.6（按 drop 线性激活），清除中高音伴随的沙哑宽带泄漏',
    sourceRef: 'engine/m33_onnx_runtime.py & src/data/browser-vocoder-v5-dsp.ts',
  },
  {
    id: 'dsp-wideband-3200',
    name: 'V5 宽域高基频带限反卷积合成扩展（v1.0.1 / v1.0.2）',
    triggerRange: 'F0 600–3200 Hz（600–690 Hz 平滑过渡至 F0_SYNTH_MAX = 3200 Hz）',
    targetSide: '桌面 Python 与浏览器 WebDSP 双端同构',
    extraOnnxPass: '触发时增执行 1 次 240 Hz 常态浊声声门探测提取声道共振峰包络',
    mechanism: '对 690 Hz 以上做软饱和压缩（690 + 60·tanh((f0−690)/160)）；借 240 Hz 探测信号在 11.2 kHz 内逐谐波反卷积提取倒谱包络（lifter=32），结合花腔女高音 F1/F0 追踪与 3150 Hz 歌手共振峰补偿（显式气声/耳语 ASP_G>0.42 & CA>0.045 例外保留），经宽带激励与按声岛互相关相位对齐输出清晰超宽音域哨音与花腔',
    sourceRef: 'engine/m33_onnx_runtime.py & src/data/browser-vocoder-v5-dsp.ts',
  },
  {
    id: 'dsp-low-f0-80',
    name: 'V5 极低嘎裂基频说话人共振峰锚定（v1.0.1）',
    triggerRange: '浊声帧 1 < F0 < 80 Hz（55–80 Hz 余弦过渡）',
    targetSide: '桌面 Python 与浏览器 WebDSP 双端同构',
    extraOnnxPass: '触发时增执行 1 次 160 Hz 中性常态浊声声门探测（DP=0, RA≥0.85）',
    mechanism: '提取 160 Hz 探测态与当前极低基频输出间的 22 阶倒谱包络差（在 700–4500 Hz 均值去偏后箝位至 ±1.6），以最高 0.78 权重回填到 ≥650 Hz 高次共振峰区间，保证男女说话人在 <80 Hz 重嘎裂下维持各自声道音色不塌陷',
    sourceRef: 'engine/m33_onnx_runtime.py & src/data/browser-vocoder-v5-dsp.ts',
  },
  {
    id: 'dsp-align-viterbi',
    name: 'Vox2Align 4 语种同位音类 LogSumExp Viterbi 解码（v1.0.1）',
    triggerRange: '全部中/英/日/韩引导对齐与 TextGrid 切分',
    targetSide: '桌面 Python 与浏览器端统一对齐管线',
    extraOnnxPass: '单次 ONNX 前向后纯解码器处理',
    mechanism: '覆盖中文 18 组、英语 30 组、日语 23 组、韩语 18 组同位音等价类及 6 个双元音拆解；采用 1.0× 纯帧对数概率经精确 LogSumExp 归并，并在句首尾与音节末显式配置可跳过静音状态（移除旧版 0.72/0.28 CTC 拖动与边界偏置）',
    sourceRef: 'engine/onnx_guided_alignment.py',
  },
];

export interface ExcludedCorpusRule {
  corpus: string;
  reason: string;
  policy: string;
}

export const EXCLUDED_CORPUS_HYGIENE_RULES: readonly ExcludedCorpusRule[] = [
  {
    corpus: 'EmotionTalk',
    reason: '包含大量双说话人自然对话及交叉笑叹声，极易污染单人声纹聚集并造成多说话人嵌入混淆',
    policy: '在多轨大仓流式构建与声纹训练清单中全局硬剔除',
  },
  {
    corpus: 'EMVD (Extreme Metal Vocals)',
    reason: '极端金属嘶吼与撕裂嗓存在大量声门上非规律假声带/杓会厌襞湍流非线性，脱离常规声带力学流形',
    policy: '硬排除出主物理-实录双轨库、声纹编码与全部严式对齐模型',
  },
  {
    corpus: 'AVP & BaDumTss',
    reason: '人类打击乐口技（Beatbox）含大量非言语喷气与唇齿冲击，会误导音素边界与发声态连续流',
    policy: '在流式建库阶段按源前缀硬拦截拒绝',
  },
  {
    corpus: 'isiXhosa (OpenSLR 32)',
    reason: '包含软腭吸气音啧音 [ǀ, ǃ, ǁ]，不适用现行纯肺部气流 VTL 物理模型与 252 肺部严式音标表',
    policy: '在 Vox2Spk-v3.1/v3.3 与 Phase 3 全语料链路硬剔除',
  },
  {
    corpus: 'DoReCo / VoxAngeles 非肺部与冲突分包 + 歌唱集隔离',
    reason: 'DoReCo 含 7–10 门非肺部音类语种（喷音/内爆音/啧音）；VoxAngeles 含 15 非肺部 + 6 粗标冲突分包；GTSinger/M4/Opencpop/VocalSet 为歌唱旋律特征',
    policy: '非肺部语种分包在 Phase 3 剔除；歌唱语料零混入 Vox2Align/Text2Prosody/IPA2Tract，仅限 Vox2Tract/Tract2Vox/Vox2Spk；UCLA 12 名盲测说话人、JVS 086–100 与 Seoul s37–s40 全仓隔离',
  },
];

export interface VocoderBenchmarkCompareRow {
  metric: string;
  legacyV33: string;
  frozenV5: string;
  discardedV6: string;
  notes: string;
}

export const VOCODER_FULL_BENCHMARK_ROWS: readonly VocoderBenchmarkCompareRow[] = [
  {
    metric: 'ONNX FP16s 体积 / CPU 3s 耗时',
    legacyV33: '43.56 MiB / 127.4 ms',
    frozenV5: '43.57 MiB / 142.22 ms (导验) · 110.78 ms (工作台)',
    discardedV6: '30.74 MiB / 684.4 ms (0.228× RTF)',
    notes: '三路对比基准器下 V5 为 197.5 ms，V6 较 V5 慢 3.5×–4.8× 且全面落败已彻底删除',
  },
  {
    metric: 'JVS 32 句未见验证 val_mel_24k ↓ / L24 ↑',
    legacyV33: '0.58417 / 0.8975',
    frozenV5: '0.51115 (PT best.pt 0.51084) / 0.9079 (PT 0.9086)',
    discardedV6: '0.58761 / 0.8646',
    notes: 'V5 的 WavLM-L6 0.8462 (PT 0.8450)、SpkCos 0.8539、Cycle M33 0.01423 (PT 0.01456)',
  },
  {
    metric: '中文女/男/英语导览 STOI ↑ · LSD (dB) ↓',
    legacyV33: '0.888 / 0.889 / 0.883 · LSD 10.82 / 14.28 / 15.06',
    frozenV5: '0.8919 / 0.8963 / 0.8956 · LSD 9.50 / 11.87 / 11.77',
    discardedV6: '0.8489 / 0.8633 / 0.8488 · LSD 10.15 / 11.79 / 12.59',
    notes: 'V5 PESQ 1.658 / 1.821 / 1.940；高保真 0–12 kHz 全带宽谐波清晰度',
  },
  {
    metric: '零样本跨说话人声音转换目标相似度 A→B / B→A ↑',
    legacyV33: '0.4880 / 0.5783',
    frozenV5: '0.6743 / 0.7042（目标相似度提升 +0.1863 / +0.1259）',
    discardedV6: '0.5803 / 0.6754',
    notes: 'V5 直接引入跨说话人 VC 对比与 L24 监督，显著摆脱源说话人声道音色粘连',
  },
  {
    metric: '9 条真人 VoQS 实录闭环重合成 STOI ↑ / LSD',
    legacyV33: '0.4385 / 18.16 dB',
    frozenV5: '0.4791 / 18.32 dB（STOI 相对净增 +0.0406）',
    discardedV6: '0.3943 / 18.43 dB',
    notes: '覆盖常规、气声、轻度耳语、重嘎裂、假声等多种真人发声态实录重合成',
  },
];

export interface VocoderVoqsPresetRow {
  preset: string;
  v33StoiSnr: string;
  v5StoiSnr: string;
  v6StoiSnr: string;
  v5Hi4_8k: string;
}

export const VOCODER_VOQS_8PRESET_ROWS: readonly VocoderVoqsPresetRow[] = [
  { preset: '常态浊声 (modal)', v33StoiSnr: '0.7786 / 22.9 dB', v5StoiSnr: '0.7799 / 22.3 dB', v6StoiSnr: '0.7358 / 21.0 dB', v5Hi4_8k: '-29.1 dB (CB 2.6 dB)' },
  { preset: '气声 (breathy)', v33StoiSnr: '0.7459 / 24.3 dB', v5StoiSnr: '0.7261 / 22.8 dB', v6StoiSnr: '0.6725 / 19.8 dB', v5Hi4_8k: '-24.3 dB (CB 5.4 dB)' },
  { preset: '轻度耳语 (whispery)', v33StoiSnr: '0.7474 / 22.7 dB', v5StoiSnr: '0.7375 / 23.6 dB', v6StoiSnr: '0.6258 / 19.0 dB', v5Hi4_8k: '-17.6 dB (CB 3.1 dB)' },
  { preset: '耳语 (whisper)', v33StoiSnr: '0.6482 / 18.6 dB', v5StoiSnr: '0.6254 / 21.5 dB (+2.9)', v6StoiSnr: '0.5791 / 18.9 dB', v5Hi4_8k: '-11.1 dB (CB 3.8 dB)' },
  { preset: '清声门送气 (voiceless)', v33StoiSnr: '0.6294 / 12.6 dB', v5StoiSnr: '0.5883 / 13.7 dB (+1.1)', v6StoiSnr: '0.5491 / 6.0 dB', v5Hi4_8k: '-5.9 dB (CB 3.5 dB)' },
  { preset: '轻嘎裂声 (creaky)', v33StoiSnr: '0.6282 / 18.2 dB', v5StoiSnr: '0.6763 / 19.5 dB (+1.3)', v6StoiSnr: '0.6456 / 17.4 dB', v5Hi4_8k: '-26.1 dB (CB 0.5 dB)' },
  { preset: '重嘎裂声 (creak)', v33StoiSnr: '0.5283 / 15.5 dB', v5StoiSnr: '0.5680 / 17.7 dB (+2.2)', v6StoiSnr: '0.5082 / 14.7 dB', v5Hi4_8k: '-27.6 dB (CB 1.9 dB)' },
  { preset: '假声 (falsetto)', v33StoiSnr: '0.3290 / 16.7 dB', v5StoiSnr: '0.3523 / 17.1 dB (+0.4)', v6StoiSnr: '0.3165 / 15.8 dB', v5Hi4_8k: '-28.0 dB (CB 1.6 dB)' },
];

export const VOCODER_ORT_PARITY_ROWS = [
  { frames: 'T = 40 帧 (0.80 s)', ortCpuMs: '53.81 ms', rtf: '0.0673', wavCorr: '0.999999', maxWavMae: '4.7e-5 .. 6.7e-5' },
  { frames: 'T = 100 帧 (2.00 s)', ortCpuMs: '82.36 ms', rtf: '0.0412', wavCorr: '0.999999', maxWavMae: '4.7e-5 .. 6.7e-5' },
  { frames: 'T = 150 帧 (3.00 s)', ortCpuMs: '160.45 ms (中位 142.22 ms)', rtf: '0.0474', wavCorr: '0.999999', maxWavMae: '6.1e-5' },
] as const;

export const TRACT2AREA_ZONE_METRICS = [
  { zone: 'min_oral（口腔主段最小截面积）', valR2: 0.99787, role: '闭塞与元音狭缝守卫核心指标' },
  { zone: 'min_labial（双唇/唇齿窄度）', valR2: 0.99494, role: 'p/b/m/f/v 与圆唇紧缩监护' },
  { zone: 'min_coronal（舌尖/齿龈窄度）', valR2: 0.99748, role: 't/d/s/z/ʃ/r 齿龈闭塞与颤音监护' },
  { zone: 'min_dorsal（舌面/硬软腭窄度）', valR2: 0.99919, role: 'k/g/x/ɲ/ŋ 舌后腭化与软腭闭塞' },
  { zone: 'min_pharynx（喉咽窄度）', valR2: 0.99892, role: 'TRX/TRY 喉咽缩紧与小舌擦颤音' },
  { zone: 'nasal_port（腭咽口面积）', valR2: 0.99992, role: '鼻腔耦合通断 VO 二阶精算' },
] as const;

export const VOX2ALIGN_VERSION_COMPARE = [
  {
    variant: 'v1（早期含歌唱 182 音标）',
    trainHours: '145.85 h',
    guidedAcc: '81.03%',
    autoAcc: '80.85%',
    langAcc: '99.63%',
    feat32F1: '0.8658',
    bnd20F1: '0.8420',
    timitMae: '8.87 ms',
    zhPhoneMae: '—',
    multiMae: '18.22 ms',
    noiseStress: '未测',
  },
  {
    variant: 'v2_strict（纯肺部 252 严式 · 24k 步）',
    trainHours: '98.50 h',
    guidedAcc: '80.53%',
    autoAcc: '80.41%',
    langAcc: '99.76%',
    feat32F1: '0.8699',
    bnd20F1: '0.8688',
    timitMae: '8.33 ms (中位 0.0)',
    zhPhoneMae: '—',
    multiMae: '17.32 ms',
    noiseStress: '未含长静音增广',
  },
  {
    variant: 'v3_robust（Step 14,000 中途记录）',
    trainHours: '105.72 h',
    guidedAcc: '80.68%',
    autoAcc: '80.45%',
    langAcc: '99.58%',
    feat32F1: '0.8711',
    bnd20F1: '0.8688',
    timitMae: '8.22 ms (中位 0.0)',
    zhPhoneMae: '8.85 ms',
    multiMae: '20.16 ms',
    noiseStress: 'sp_fp 0.0002 · 起 9.00 / 终 13.00 / 总 10.67 ms',
  },
  {
    variant: 'v3_robust（Step 16,000 线上冻结 best.pt）',
    trainHours: '105.72 h',
    guidedAcc: '80.68%',
    autoAcc: '80.45%',
    langAcc: '99.50%',
    feat32F1: '0.8715',
    bnd20F1: '0.8681',
    timitMae: '8.25 ms (中位 0.0 · 词边界 ≤20ms 73.2%)',
    zhPhoneMae: '8.96 ms (端到端音节 11.6 ms · ≤40ms 93.8%)',
    multiMae: '19.66 ms',
    noiseStress: 'sp_fp 0.0002 · 起 9.00 / 终 12.67 / 总 10.62 ms（词 20.8 ms）',
  },
] as const;

export const VOX2SPK_ABLATION_ROWS = [
  {
    variant: 'Vox2Spk-v3.1（线上冻结生产权重）',
    unseenEer: '3.03%',
    crossPhon: '0.7269',
    jvsMargin: '+0.5468',
    sameGen: '0.7015',
    diffCos: '0.1801',
    dpdfCos: '0.9214 (EER 0.00%)',
    decision: '复合门控总分最高，正式冻结封装入包',
  },
  {
    variant: 'Vox2Spk-v3.3（11,317 人全库 6k 最小 EER）',
    unseenEer: '2.27%',
    crossPhon: '0.4452',
    jvsMargin: '+0.3898',
    sameGen: '0.6033',
    diffCos: '0.0553',
    dpdfCos: '0.8968 (EER 0.00%)',
    decision: 'EER 更低但 JVS_m 大幅窄化 -0.1570，遭复合门控拒收',
  },
  {
    variant: 'Vox2Spk-v3.3（11,317 人全库 14k 终步）',
    unseenEer: '3.03%',
    crossPhon: '0.4478 (s=13k)',
    jvsMargin: '+0.4052 (s=13k)',
    sameGen: '0.5997 (s=13k)',
    diffCos: '0.0425',
    dpdfCos: '0.8976 (EER 0.00%)',
    decision: '证明盲目扩大千人开放集说话人数反损跨发声态聚类能力',
  },
] as const;

export const UCLA_EGG_7LANG_ROWS = [
  { lang: '藏语 (Bo)', bannedSpks: 'F1, M1', activeSpks: 'M1', clips: 47, modal: 23, creakyDp: 9, contrast: 15, frames: '1,819 (1,198)', sec: '36.38 s' },
  { lang: '绿春哈尼语 (Luchun)', bannedSpks: 'F1, M1', activeSpks: 'F1, M1', clips: 53, modal: 25, creakyDp: 10, contrast: 18, frames: '1,578 (1,493)', sec: '31.56 s' },
  { lang: '彝语 (Yi)', bannedSpks: 'F1, M1', activeSpks: 'F1, M1', clips: 27, modal: 10, creakyDp: 10, contrast: 7, frames: '991 (842)', sec: '19.82 s' },
  { lang: '汉语普通话 (MandarinMa)', bannedSpks: 'F1, M1', activeSpks: 'F1, M1', clips: 13, modal: 2, creakyDp: 10, contrast: 1, frames: '510 (459)', sec: '10.20 s' },
  { lang: '苗语 (Miao)', bannedSpks: 'liuhua', activeSpks: 'liuhua', clips: 10, modal: 0, creakyDp: 10, contrast: 0, frames: '2,403 (2,356)', sec: '48.06 s' },
  { lang: '古吉拉特语 (Gujarati)', bannedSpks: 'F2', activeSpks: 'F2', clips: 9, modal: 0, creakyDp: 9, contrast: 0, frames: '2,700 (2,556)', sec: '54.00 s' },
  { lang: '萨波特克语 (Zapotec)', bannedSpks: 'Speaker1, Speaker2', activeSpks: 'Speaker1', clips: 2, modal: 0, creakyDp: 2, contrast: 0, frames: '47 (45)', sec: '0.94 s' },
] as const;

export const USC_EMA_TEACHER_VS_M27_ROWS = [
  { pair: 'JAWy ↔ JA（下颌开口度）', m27AbsR: '0.3786', m33TeacherAbsR: '0.4543', delta: '+0.0756', note: 'Student XL 最终升至 0.5012（s=100k 峰值 0.5101）' },
  { pair: 'LipAperture ↔ LD（双唇间距）', m27AbsR: '0.7254', m33TeacherAbsR: '0.6821', delta: '-0.0433', note: '闭塞与唇廓对齐' },
  { pair: 'TDx ↔ TCX（舌体前后）', m27AbsR: '0.4934', m33TeacherAbsR: '0.4832', delta: '-0.0101', note: '前后元音重心' },
  { pair: 'TDy ↔ TCY（舌体高低）', m27AbsR: '0.6641', m33TeacherAbsR: '0.5935', delta: '-0.0706', note: '舌体拱高运动' },
  { pair: 'TBx ↔ TBX（舌叶前后）', m27AbsR: '0.5496', m33TeacherAbsR: '0.4572', delta: '-0.0924', note: '硬腭区动态推移' },
  { pair: 'TBy ↔ TBY（舌叶高低）', m27AbsR: '0.5796', m33TeacherAbsR: '0.7057', delta: '+0.1261', note: 'M33 独立舌叶/舌根解耦明显优于 M27' },
  { pair: 'TTx ↔ TTX（舌尖前后）', m27AbsR: '0.6653', m33TeacherAbsR: '0.6128', delta: '-0.0525', note: '齿龈/卷舌前移' },
  { pair: 'TTy ↔ TTY（舌尖高低）', m27AbsR: '0.4328 (abs 0.4352)', m33TeacherAbsR: '0.4441', delta: '+0.0089', note: '塞音与闪/颤音抬升' },
] as const;

export const REPORT_LIMITATIONS: readonly { title: string; detail: string }[] = [
  {
    title: '1. 主观评测口径与物理指标边界',
    detail: '本报告全部数据直接采自本地日志、checkpoints/*.json 与盲测输出（不含未实测的外部人类众测 MOS 打分）。Tract2Vox V5 在连续发声态突变平滑扫描中的 max_sample_jump 为 1.1321（对比 V3.3 为 0.3910），虽经 18 ms 静音门控与包络校正未导致爆音，但极端瞬态连续扫描下的相干控制仍有继续收敛空间。',
  },
  {
    title: '2. 600–3200 Hz 超宽基频与 <80 Hz 的工程外推性质',
    detail: '20–1200 Hz 属于实际训练覆盖范围；600–3200 Hz 高音区与 <80 Hz 极低嘎裂稳态保持依靠 v1.0.1/v1.0.2 经 240 Hz / 160 Hz 参考探测反卷积与谐波重整实现的物理外推，而非海量女高音哨音语料直接有监督拟得，极端哨音下 3150 Hz 歌手共振峰增强系数为经验先验。',
  },
  {
    title: '3. 跨语种发声态门控权衡',
    detail: 'UCLA-EGG 7 语种盲测集上的电声门图（EGG）周期倍增（DP）判别 AUC 在教师 s=56k 曾达 0.7925、最终 s=62k 收官为 0.7460（以换取常态浊声去粗糙 DP 中位数 0.01172 与 EMA 舌颌相关性进一步提升），对藏语/绿春哈尼语等跨语系极低声门下压嘎裂仍有少量漏检。',
  },
  {
    title: '4. 韩语说话人全集复用与主库部分统计离线溯源',
    detail: 'Seoul Corpus 在物理、对齐与韵律管线中严格隔离 s37..s40，而早期封装的 Vox2Spk-v3.1 脚本全量读取 40 人（后续若更新声纹需补齐切分护栏）。另外，多轨大仓各第三方原语料的单源切片与小时分表（AISHELL-3 59.61 h 等）系转引自当时挂载在离线存储盘的原清点清单，未在本机重启重写。',
  },
];

export interface OnnxSlotContractRow {
  name: string;
  slug: string;
  inputs: string;
  outputs: string;
  patterns: string;
  fallback: string;
  optionalNote?: string;
}

/** Exact verified ONNX IO signatures from `engine/model_bundle/models/*.onnx` & `engine/model_registry_runtime.py`. */
export const ONNX_SLOT_CONTRACTS: readonly OnnxSlotContractRow[] = [
  {
    name: 'Vox2Tract-Lite',
    slug: 'vox2tract_lite',
    inputs: 'acoustic_165 (B,T,165) float32 + pitch_4 (B,T,4) float32',
    outputs: 'm33_norm (B,T,33) float32, areas65_log1p (B,T,65) float32',
    patterns: 'vox2tract / inverter / m27_invert',
    fallback: '卸载后声道反演接口返回 503 model_unloaded（运行时向后兼容旧 M27 双路接口）',
  },
  {
    name: 'Vox2Align-Lite v2',
    slug: 'vox2align_lite_v2',
    inputs: 'acoustic_165 (B,T,165) float32 + pitch_4 (B,T,4) float32 + lang_id (B,) int64',
    outputs: 'phone_frame_logits (B,T,252), phone_ctc_logits (B,T,252), feat32_logits (B,T,32), bnd_logits (B,T,2), speech_logit (B,T), lang_logits (B,T,10)（兼容旧版 boundary_logits / speech_mask_logit）',
    patterns: 'vox2align / align_v2 / align_m33 / aligner',
    fallback: '默认装载执行 252 严式 IPA 对齐与静音门控；支持按方言或小语种微调后一键换模',
  },
  {
    name: 'Tract2Vox-Lite',
    slug: 'tract2vox_lite',
    inputs: 'm33_norm (B,T,33) + f0_hz (B,T) + voiced (B,T) + spk_emb (B,512) + exc_log_mag (B,513,2T+1) float32',
    outputs: 'log_mag (B,513,2T+1), delta_cos (B,513,2T+1), delta_sin (B,513,2T+1), free_cos (B,513,2T+1), free_sin (B,513,2T+1), noise_log_mag (B,513,2T+1)',
    patterns: 'tract2vox / vocoder / hifigan',
    fallback: 'V5-Hybrid-TD-FIR 由纯 NumPy 在图外执行因果最小相位 TD-FIR 噪声滤波与 24 kHz iSTFT；卸载后退回 VTL 2.4 物理管段合成',
  },
  {
    name: 'Vox2Spk-Lite',
    slug: 'vox2spk_lite',
    inputs: 'log_mel (B,80,T) float32（逐句对数梅尔谱均值归一化，类 CMN）',
    outputs: 'spk_emb (B,512) float32（L2 归一化单位球面说话人嵌入）',
    patterns: 'vox2spk / spk_enc / speaker',
    fallback: '卸载后仅可使用随包内置 .spk.json 声纹预设档案',
  },
  {
    name: 'IPA2Tract-Lite',
    slug: 'ipa2tract_lite',
    inputs: 'cond_108 (B,T,108) + x_base_33 (B,T,33) + pin_mask_33 (B,T,33) float32',
    outputs: 'm33_norm (B,T,33) float32（输出裁剪至 [-1, 1]）',
    patterns: 'ipa2tract / keyframe_tract',
    fallback: '卸载后协同构音自动退回 Xu Yi 3 阶临界阻尼 qTA 物理基线（兼容 v3 104 维输入）',
  },
  {
    name: 'DPDFNet',
    slug: 'dpdfnet',
    inputs: 'spec (1,1,481,2) float32 + state_in (56436,) float32',
    outputs: 'spec_e (1,1,481,2) float32 + state_out (56436,) float32',
    patterns: 'dpdfnet / denoise',
    fallback: '卸载后跳过实录前端 48 kHz 宽带复数频谱降噪',
  },
  {
    name: 'Text2Prosody-Lite',
    slug: 'text2prosody_lite',
    inputs: 'phon_feat (B,L,32) + pos_struct (B,L,10) float32 + lang_id, tone_stress_id, punct_id, role_id (B,L) int64',
    outputs: 'log_dur (B,L), f0_st3 (B,L,3), voiced_logit (B,L), pause_logit (B,L), log_pause_dur (B,L)',
    patterns: 'text2prosody / prosody',
    fallback: '卸载后文本编译自动切换至规则时长与韵律策略',
  },
  {
    name: 'Tract2Area-Proxy',
    slug: 'tract2area_proxy',
    inputs: 'tract20_norm (B,T,20) float32',
    outputs: 'area_cm2 (B,T,6) float32（6 区最小截面积）, areas50_cm2 (B,T,50) float32（50 管完整截面积）',
    patterns: 'tract2area / tube_proxy / area_proxy',
    fallback: '卸载后跳过局部收窄与防穿模物理代理校验（兼容 17 维输入旧版）',
  },
  {
    name: 'SwiftF0',
    slug: 'swiftf0',
    inputs: 'audio (1,L) float32 + fmin scalar float32 + fmax scalar float32',
    outputs: 'pitch (1,T) float64 + confidence (1,T) float32',
    patterns: 'swift-f0 / swift_f0 / swiftf0',
    fallback: '卸载后反演与实录分析无法自动追踪基频曲线',
  },
];

export const SELF_TRAINED_ONNX_CONTRACTS: readonly OnnxSlotContractRow[] = ONNX_SLOT_CONTRACTS.filter(
  (c) => c.slug !== 'dpdfnet' && c.slug !== 'swiftf0',
);

export interface RetrainingRecipe {
  id: string;
  scenario: string;
  difficulty: '推荐入门 · 小时级' | '进阶全链 · 半天级';
  targetModels: string;
  corpusReq: string;
  steps: string[];
  commands: string;
}

export const RETRAINING_RECIPES: readonly RetrainingRecipe[] = [
  {
    id: 'rec-m33-phase3',
    scenario: '场景 A · 复现或微调 252 严式 IPA 对齐、多语种韵律与 v4 qTA 协同构音',
    difficulty: '推荐入门 · 小时级',
    targetModels: 'Vox2Align-Lite v2 (19.29M) + Text2Prosody-Lite v3 (6.37M) + IPA2Tract-Lite v4 (11.11M)',
    corpusReq: '16 kHz 单声道 WAV + 严式 IPA 音素序列 / TextGrid；单卡 16–24 GB VRAM 即可按流水线顺序完成训练与 ONNX 导出。',
    steps: [
      '运行 prep_aishell3_v3_extra_shards.py 打包 8 门控严格质检 AISHELL-3 增量普通话分片，由 v2_strict 检查点热启动执行 train_vox2align_m33.py --robust-sil-aug（50/50 非对称长静音与有色室内背景噪声增广，16,000 步）与 Text2Prosody-Lite v3 训练，自动导出 FP16s ONNX 并检验 ORT 数值一致性。',
      '以冻结 Tract2Area-Proxy v2 预构建 4 维塞音构音子阶段缓存与最小截面积闭塞库（canonical_m33_poses_narrow.json），训练 IPA2Tract-Lite v4（28,000 步）。',
      '将新导出的 .onnx 与伴生 JSON 放入目标目录，在「设置 → 声学引擎与模型」执行单槽换模或目录扫盘挂载。',
    ],
    commands: `# 1. 扩充 8 门控 AISHELL-3 严式 IPA 分片并从 v2_strict 热启动精训抗室内噪声 Vox2Align-Lite v2 (v3_robust)
python -B experiments/m33_v2/prep_aishell3_v3_extra_shards.py
python -B experiments/m33_v2/train_vox2align_m33.py --warm-start experiments/m33_v2/outputs/checkpoints/vox2align_m33_v2_strict/best.pt --manifest experiments/m33_v2/outputs/shards/vox2align_m33_shards_v3_zh_extra/manifest_align_m33_v3_robust.json --robust-sil-aug --steps 16000 --lr 1.2e-4

# 2. 训练多语种长音韵律与 IPA2Tract-Lite v4 (3阶临界阻尼 qTA + 4维塞音构音子阶段 + 最小截面积守卫)
python -B experiments/m33_v2/train_text2prosody_m33.py --steps 36000
python -B experiments/m33_v2/train_ipa2tract_m33_v4.py --steps 28000 --batch-size 48 --eval-every 2000`,
  },
  {
    id: 'rec-m33-vocoder-student',
    scenario: '场景 B · 复现或精调 24 kHz V5-Hybrid-TD-FIR 混合时域声码器与 33D 反演学生模型',
    difficulty: '进阶全链 · 半天级',
    targetModels: 'Tract2Vox-Lite V5-Hybrid-TD-FIR (22.75M) + Vox2Tract-Lite (12.04M) + Tract2Area-Proxy v2 (1.51M)',
    corpusReq: '24 kHz / 16 kHz 洁净实录语音分片 + 7,927 条 24k 稀有发声态子集 + 1,396 条 16k 耳语子集 + 3,606 条物理 M33 轨迹（RTX 5090 单卡约 2 小时完成 16,000 步）。',
    steps: [
      '以收敛的 V3.3-Whisper-Clean (6k) 热启动（自动施加 -3.048892 Parseval 偏置），联合 WavLM-L6/L24、50% 实时 Student XL 闭环与跨人变声监督训练 V5-Hybrid-TD-FIR 16,000 步。',
      '使用 export_vocoder_v5_v6_onnx.py 导出 6 输出 opset-17 FP16s ONNX 与含 v5_td_fir_hnm: true 的 nsf_params 伴生 JSON，并核验端到端波形相关性（0.999999）。',
      '如需更新声道反演或截面代理，可指定冻结 R2-Trill 教师权重运行 train_m33_stage5_student.py 与 train_tract2area_m33.py。',
    ],
    commands: `# 1. 训练 Tract2Vox-M33-24k V5-Hybrid-TD-FIR 并导出纯 ONNX + nsf_params.json
python -B experiments/m33_v2/train_tract2vox_hybrid_hnm_24k.py --steps 16000 --batch-size 10 --batch-b 6 --batch-c 4
python -B experiments/m33_v2/export_vocoder_v5_v6_onnx.py --ckpt experiments/m33_v2/outputs/checkpoints/tract2vox_m33_24k_hybrid_v5/best.pt --out-dir experiments/m33_v2/outputs/checkpoints/tract2vox_m33_24k_hybrid_v5

# 2. 蒸馏 Vox2Tract-Lite M33 学生模型 (104,000 步 -> 23.17 MiB FP16s ONNX)
python -B experiments/m33_v2/train_m33_stage5_student.py --teacher-ckpt experiments/m33_v2/outputs/checkpoints/vox2tract_m33_stage4_final/best.pt --steps 104000 --batch-size 80
python -B experiments/m33_v2/train_tract2area_m33.py --n-train 1000000 --n-val 30000 --epochs 80`,
  },
];

export interface EngineEndpointSpec {
  method: 'GET' | 'POST';
  path: string;
  purpose: string;
  payload: string;
}

export const ENGINE_LOADING_ENDPOINTS: readonly EngineEndpointSpec[] = [
  {
    method: 'GET',
    path: '/api/models/local',
    purpose: '查询本地 ONNX 模型槽位状态、参数量、内存驻留与外置来源（含报告所述 7 项自研 M33 模型）',
    payload: '返回 runtime_providers、cuda_available 与逐槽位 loaded/in_memory/load_ms',
  },
  {
    method: 'POST',
    path: '/api/models/local/load',
    purpose: '单个或批量将 ONNX 会话装载入内存（支持 CPU / CUDA 选择）',
    payload: '{ "name": "Vox2Tract-Lite", "device": "cpu" } 或 { "all": true }',
  },
  {
    method: 'POST',
    path: '/api/models/local/unload',
    purpose: '释放 InferenceSession 并立即触发 GC 回收内存，停用对应槽位',
    payload: '{ "name": "Vox2Align-Lite v2" } 或 { "all": true }',
  },
  {
    method: 'POST',
    path: '/api/models/local/mount',
    purpose: '按本机磁盘路径挂载单个 .onnx 或扫描目录（最大深度 2）批量匹配装载（上限 256 MiB）',
    payload: '单文件：{ "path": "D:\\\\m.onnx", "name"?: "slot" }；目录：{ "folder": "D:\\\\models", "mount": true }',
  },
  {
    method: 'POST',
    path: '/api/models/local/mount-binary',
    purpose: '接收浏览器上传的 .onnx 二进制流，自动校验契约并暂存至 .cache/custom-models/',
    payload: 'Query: ?filename=custom.onnx&name=<slot>，Body: octet-stream（1 KB – 64 MiB）',
  },
  {
    method: 'POST',
    path: '/api/models/local/reset',
    purpose: '解除外置覆盖，恢复对应槽位或全部槽位为随包内置默认 M33 ONNX 权重',
    payload: '{ "name": "Tract2Vox-Lite" } 或 { "all": true }',
  },
];

export function buildTrainingReportMarkdown(): string {
  const v5 = TRAINING_CURVES.vocoderV5Metrics;
  const iv4 = TRAINING_CURVES.ipa2tractV4Metrics;
  const lines: string[] = [
    `# ${APP_BRAND_NAME} · M33 模型训练与技术报告`,
    '',
    `> 文档版本：${MODEL_TRAINING_REPORT_META.version}`,
    `> 模型体系：${MODEL_TRAINING_REPORT_META.suiteName}`,
    `> 物理控制基准：${MODEL_TRAINING_REPORT_META.geometryStandard}`,
    `> 训练与推理环境：${MODEL_TRAINING_REPORT_META.hardwareEnv}`,
    '',
    '## 1. VoxFigura Core 1.0.0 (M33 · 24 kHz) 网页端上线自研 7 模型体系',
    '',
    '| 模型名 | 分层定位 | 核心网络结构 | 参数量 | 导出体积 | 训练周期 | 网页端应用模块 | 实测核心指标 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...FULL_MODEL_ZOO.map(
      (m) => `| ${m.name} | ${m.tier} | ${m.arch} | ${m.params} | ${m.weightSize} | ${m.schedule} | ${m.webUsage} | ${m.metrics} |`,
    ),
    '',
    `> 网页端上线自研 ${SELF_TRAINED_MODEL_TOTALS.count} 项纯 ONNX 模型合计 **${SELF_TRAINED_MODEL_TOTALS.totalParamsText}** 参数、**${SELF_TRAINED_MODEL_TOTALS.totalSizeText}**，零 PyTorch 运行时依赖。`,
    `> 延迟测定口径：${MODEL_TRAINING_REPORT_META.cpuBenchmarkProtocol}`,
    '',
    '## 2. 33 维 M33 物理控制空间、宽域 F0 与 32 维严式 IPA 特征',
    '',
    '| 下标 | 参数 | 分组 | 下界 | 上界 | 中立值 | 单位 | 归一化 | 生理与声学意义 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...M33_PARAMETER_SPECS.map(
      (p) => `| ${p.idx} | ${p.code} | ${p.group} | ${p.min} | ${p.max} | ${p.neutral} | ${p.unit} | ${p.norm} | ${p.meaning} |`,
    ),
    '',
    '### 32 维严式 IPA 特征向量（PHON_FEAT_NAMES_32）',
    '',
    '| 下标 | 特征键名 | 分组 | 取值范围 | 代表音标 | 语音学意义 |',
    '| --- | --- | --- | --- | --- | --- |',
    ...IPA32_FEATURE_SPECS.map(
      (f) => `| ${f.idx} | ${f.key} | ${f.group} | ${f.range} | ${f.examples} | ${f.meaning} |`,
    ),
    '',
    '## 3. 共享声学前端、自研 7 模型神经网络架构与拓扑',
    '',
    ...FRONTEND_AND_ROBUSTNESS_SPECS.flatMap((fe) => [
      `### ${fe.title}（${fe.badge}）`,
      `- 源码实现：\`${fe.sourcePath}\``,
      `- 表达式 / 契约：\`${fe.formulaOrSpec}\``,
      ...fe.details.map((d) => `- ${d}`),
      '',
    ]),
    '| 模型 | 阶段 | 参数量 | 架构家族 | CNN 卷积层 | RNN 层 | Attention / Conformer | Linear 层 | 核心特征 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...MODEL_ARCHITECTURE_LAYERS.map(
      (a) => `| ${a.name} | ${a.stage} | ${a.params} | ${a.family} | ${a.cnn} | ${a.rnn} | ${a.attention} | ${a.linear} | ${a.highlight} |`,
    ),
    '',
    '## 4. 自研 7 模型训练配方、数学目标与 v1.0.1/v1.0.2 运行时 DSP 守卫',
    '',
    ...MODEL_TRAINING_RECIPES_DETAIL.flatMap((r) => [
      `### ${r.name}（${r.stageLabel}）`,
      `- 训练脚本与初始化：\`${r.scriptPath}\`；${r.initSource}`,
      `- 优化器与学习率：${r.optimizer}；${r.lrSchedule}`,
      `- 批规模、精度与步数：${r.batchPrecision}；${r.stepsAndClip}`,
      `- 目标函数：\`${r.lossFormula}\``,
      ...r.lossTerms.map((t) => `  - ${t}`),
      ...r.samplingAndAug.map((s) => `- 采样与增广：${s}`),
      `- 消融与选型：${r.ablationOrNotes}`,
      '',
    ]),
    '### v1.0.1 / v1.0.2 运行时 DSP 守卫与 4 语种同位音类解码',
    '',
    '| 守卫机制 | 触发与生效范围 | 端侧覆盖 | 额外计算开销 | 核心物理与信号策略 |',
    '| --- | --- | --- | --- | --- |',
    ...RUNTIME_DSP_GUARD_SPECS.map(
      (g) => `| ${g.name} | ${g.triggerRange} | ${g.targetSide} | ${g.extraOnnxPass} | ${g.mechanism} |`,
    ),
    '',
    '## 5. M33 训练原始语料与物理数据清单（含隔离与排除规范）',
    '',
    '| 语料 / 数据集（原名/学术名） | 类别 | 规模 | 时长 / 构成 | 使用模型 | 说明 | 来源链接 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...FULL_CORPUS_INVENTORY.map((c) => {
      const links = (c.sources ?? []).map((s) => `[${s.label}](${s.url})`).join(' · ');
      const sourceText = [links, c.sourceNote].filter(Boolean).join('；') || '-';
      return `| ${c.name} | ${c.category} | ${c.scale} | ${c.durationOrSpk} | ${c.usedBy} | ${c.notes} | ${sourceText} |`;
    }),
    '',
    '### 显式排除语料与带宽屏蔽规范',
    '',
    '| 语料 / 集合 | 排除原因 | 隔离策略 |',
    '| --- | --- | --- |',
    ...EXCLUDED_CORPUS_HYGIENE_RULES.map((ex) => `| ${ex.corpus} | ${ex.reason} | ${ex.policy} |`),
    '',
    '## 6. M33 收敛曲线与独立实测评测',
    '',
    `- **Tract2Vox-Lite V5-Hybrid-TD-FIR**：16,000 步收官实现未见 JVS 验证 PyTorch \`val_mel_24k=${v5.valMel24k}\`、\`WavLM-L24=${v5.valWavlmL24}\`、\`WavLM-L6=${v5.valWavlmL6}\`、\`val_spk_cos=${v5.valSpkCos}\`、\`val_cycle_m33=${v5.valCycleM33}\`（ONNX FP16s 三路对比 \`0.51115 / 0.9079\`）；相对上代 \`legacy_v3\`（继承 V3.3-Whisper-Clean，已彻底淘汰 V6 HiFiGAN），女/男/英语导览 LSD 分别降至 \`${v5.spkALsdAfter} / ${v5.spkBLsdAfter} / ${v5.enLsdAfter} dB\`，耳语/清化停顿 SNR 升至 \`${v5.whisperSnrAfter} / ${v5.voicelessSnrAfter} dB\`，零样本跨说话人声音转换相似度由 \`${v5.vcABBefore} / ${v5.vcBABefore}\` 跃升至 \`${v5.vcABAfter} / ${v5.vcBAAfter}\`，9 条真人 VoQS 闭环重合成 STOI 均值由 \`${v5.realVoqsBefore}\` 升至 \`${v5.realVoqsAfter}\`，ONNX 端到端波形相关性 \`${v5.e2eCorr}\`。`,
    `- **IPA2Tract-Lite v4**：\`val_mae33=${iv4.v4Mae33}\`（较 Xu Yi 3 阶 qTA 基线 \`${iv4.qtaBaselineMae33}\` 降低 \`${iv4.gainPct}%\`），闭塞期 6 区误差 \`${iv4.valClosureAreaCm2} cm²\`、口腔闭塞中位截面积 \`${iv4.valClosureOralMedCm2} cm²\`、清音 RA 中位 \`${iv4.valUnvoicedRaMed}\`。`,
    `- **Text2Prosody-Lite v3**：8 类语言与记音槽位验证 \`val_score=2.8494\`，日语时长 MAE \`17.84 ms\`、基频相关系数 \`r=0.8866\`（东京日语高低重音 \`100.0%\`），中文时长 MAE \`22.31 ms\`、基频相关系数 \`r=0.7653\`，阿拉伯语时长因 \`is_long\` 由 \`29.85 ms\` 降至 \`24.52 ms\`（阿/波基频 \`r=0.6838 / 0.6922\`）。`,
    `- **Vox2Align-Lite v2 (v3_robust · Step 16,000 best.pt)**：105.72 h 严式记音 + 非对称室内背景噪声增广 252 音标集引导准确率 \`80.68%\`、无文本自动标音 \`80.45%\`、语种 \`99.50%\`、32 维特征 F1 \`0.8715\`、TIMIT 边界 MAE \`8.25 ms\`（中位数 \`0.0 ms\`）、中文验证音素 \`8.96 ms\`（生产端到端 AISHELL-3 音节 \`11.6 ms\`，\`<=40 ms\` 占 \`93.8%\`）、+0.8 s \`-36 dB\` 噪声误报 \`0.0002\`（起始边界 \`9.00 ms\` / 终止边界 \`12.67 ms\` / 整体 \`10.62 ms\`）。`,
    `- **Tract2Area-Proxy v2 6 区 R²**：口腔 \`0.99787\` / 双唇 \`0.99494\` / 舌尖 \`0.99748\` / 舌背 \`0.99919\` / 咽腔 \`0.99892\` / 腭咽 \`0.99992\`（均值 \`0.99805\`，紧缩区 \`<=0.30 cm²\` MAE \`0.00975 cm²\`，ORT 偏差 \`0.00016 cm²\`）。`,
    '',
    '### 生理与声学门禁指标汇总',
    '',
    '| 评测项 | 实测数值 | 参考指标 | 状态 |',
    '| --- | --- | --- | --- |',
    ...TRAINING_CURVES.physioGates.map((g) => `| ${g.name} | ${g.value} | ${g.target} | ${g.status} |`),
    '',
    '### 研究限制与透明声明',
    '',
    ...REPORT_LIMITATIONS.map((lim) => `- **${lim.title}**：${lim.detail}`),
    '',
    '## 7. 自研 7 项 ONNX 槽位输入输出张量契约与复现指南',
    '',
    '| 槽位名称 | 输入张量契约 | 输出张量契约 | 文件名匹配关键词 | 运行时协同与降级说明 |',
    '| --- | --- | --- | --- | --- |',
    ...SELF_TRAINED_ONNX_CONTRACTS.map(
      (c) => `| ${c.name} | \`${c.inputs}\` | \`${c.outputs}\` | \`${c.patterns}\` | ${c.fallback} |`,
    ),
    '',
    ...RETRAINING_RECIPES.flatMap((r) => [
      `### ${r.scenario}（${r.difficulty}）`,
      '',
      `- 目标模型：${r.targetModels}`,
      `- 语料与算力要求：${r.corpusReq}`,
      ...r.steps.map((s, i) => `${i + 1}. ${s}`),
      '',
      '```powershell',
      r.commands,
      '```',
      '',
    ]),
    '### 热插拔与外置模型装载 HTTP API',
    '',
    '| 方法 | 端点 | 用途 | 请求/响应说明 |',
    '| --- | --- | --- | --- |',
    ...ENGINE_LOADING_ENDPOINTS.map(
      (e) => `| \`${e.method}\` | \`${e.path}\` | ${e.purpose} | ${e.payload} |`,
    ),
  ];
  return lines.join('\n');
}
