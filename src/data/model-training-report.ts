/**
 * VoxFigura Core 1.0.0 (M33 · 24 kHz) Model Training Technical Report,
 * Architecture Specs, 33D Physical Control Space + Wide-Range F0, 32D Narrow-IPA Features,
 * Multilingual & Physical Corpus Inventory, Real Training Logs & ONNX Contracts.
 *
 * Covers the 7 self-trained M33 ONNX models live on the web version (mounted via
 * `.cache/local-model-registry.json` from `.cache/custom-models/m33_v1/`, with
 * `Tract2Vox-Lite` V5-Hybrid-TD-FIR synced to `engine/model_bundle/models/Tract2Vox-Lite/`).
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
    bestMetric: 'AISHELL-3 11.6 ms (93.8%) · TIMIT MAE 8.22 ms · 噪声误报 sp 0.0002',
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
    bestMetric: 'val Mel24 0.5108 · WavLM-L24 0.9086 · Spk 0.8539 · 142.2 ms E2E',
    webModules: '语音合成工作台 · 发声调音台 · 编曲工作台 · 声道重建重合成 · 发音卡 · 实时变声',
  },
  {
    name: 'Vox2Spk-Lite',
    paramsM: 4.59,
    sizeMb: 8.79,
    precision: 'ONNX',
    role: '跨发声态解耦的 512 维说话人声纹编码器（Vox2Spk-v3，保持跨发声态与 DPDF 鲁棒性）',
    pipelineStage: '音色声纹编码',
    cpuLatencyMs: 5.44,
    trainSteps: 'Vox2Spk-v3.1 全库跨发声态与 DPDFNet 双视角精调',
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
    trainSteps: '80 epochs / 1,000,000 训练构型 + 20,000 验证构型',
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
  version: '技术报告 · Core 1.0.0 M33 (2026-12-05)',
  suiteName: 'VoxFigura Core 1.0.0（M33 · 24 kHz 网页端上线自研 7 模体系）',
  geometryStandard:
    'VocalTractLab 2.4 原生 R21 20 维声道（含独立舌根 TRX / TRY 与独立喉位高度 LH）+ G2019 13 维声源（含 DP / SKEW / REG / ASP_G / ASP_TILT / SHIM）+ 外置 20–1200 Hz 宽音域对数 F0；50 Hz 神经帧率、200 Hz 物理声管步长、24 kHz 神经直出与 48 kHz 工程整数采样重采样',
  hardwareEnv:
    '单卡 NVIDIA GeForce RTX 5090 Laptop GPU (24 GB VRAM) · Python 3.11 · PyTorch + CUDA · 网页后端纯 ONNX Runtime（零 PyTorch 运行时依赖）',
  cpuBenchmarkProtocol:
    '纯 ONNX Runtime（CPUExecutionProvider，intra_op=4 / inter_op=1，ORT_ENABLE_ALL）统一实测当前线上 .cache/custom-models/m33_v1/*.onnx 标准 3.0 s / 150 帧（Text2Prosody 取 40 音素）纯前向中位耗时：Vox2Tract-Lite 34.07 ms、Vox2Align-Lite v2 (v3_robust) 34.18 ms、Tract2Vox-Lite V5 38.66 ms、Vox2Spk-Lite 5.44 ms、IPA2Tract-Lite v4 55.09 ms、Text2Prosody-Lite v3 7.30 ms、Tract2Area-Proxy v2 1.69 ms；其中 Tract2Vox-Lite V5 含 GlottisNSF24kV5 谐波激励、100 Hz iSTFT 与纯时域因果最小相位 FIR 滤波的 3.0 s 全链路端到端 CPU 耗时为 110.78 ms（导出校验单线程 142.22 ms，对比基准 152.2 ms，约 20× 实时）。',
  updatedNote:
    '本报告严格对应当前网页端已上线的 7 项自研纯 ONNX 模型（合计 77,669,998 ≈ 77.67 M 参数、149.20 MiB FP16s，零 PyTorch 依赖）：打通 33 维 M33 解耦物理控制、252 音标集严式 IPA 抗室内背景噪声对齐（v3_robust）、多语种与长短音韵律、Xu Yi 3 阶临界阻尼 qTA 构音规划与 Tract2Vox-Lite V5-Hybrid-TD-FIR 24 kHz 混合时域声码器（以 100 Hz 复数谐波 Vocos 搭配纯时域因果最小相位 FIR 噪声滤波彻底消除 STFT 相位重建伪影与停顿底噪）。',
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
    schedule: 'v3_robust（105.72 h 严式记音 + 非对称室内背景噪声/静音抑制精训）',
    webUsage: '声道重建原文对齐与 TextGrid 导出、发声调音台原文对齐、录音切音',
    metrics: '引导 80.7% / 无文本 80.4% · 语种 99.6% · TIMIT MAE 8.22 ms · AISHELL-3 11.6 ms · 噪声误报 sp 0.0002 · ORT 34.18 ms',
  },
  {
    name: 'Tract2Vox-Lite (V5-Hybrid-TD-FIR 24k)',
    tier: '核心 7 模',
    arch: 'GlottisNSF24kV5 + 6×Conformer-320 + 7×SpeakerFiLM + GlottisFiLM + up_2x + 复数谐波 Vocos & 纯时域最小相位 FIR (fir_len=384)',
    params: '22.75 M',
    weightSize: '43.57 MiB (FP16s)',
    schedule: '承接 V3.3-Whisper-Clean 6k → V5 16,000 步（WavLM-L6/L24 + 50% 学生闭环 + 纯净人声目标）',
    webUsage: '主工作台语音合成、发声调音台、编曲工作台、声道重建重合成、发音卡与实时变声',
    metrics: 'JVS val Mel24 0.5108 · L24 0.9086 · Spk 0.8539 · Cyc 0.0146 · E2E corr 0.999999 · ORT 38.66 ms (E2E 110.8–142.2 ms)',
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
    schedule: 'v3 → v4 28,000 步（81.7k 真人实录 + 2.4k 颤音）',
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
    schedule: '80 epochs / 100 万训 + 2 万验 R21 构型',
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
    highlight: '20 维原生 R21 声道→6 区最小截面积（R²=0.99805）与 50 段口咽主声道截面积 cm²，ORT 前向耗时 1.69 ms',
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
    designNote: '在 strict_narrow_clean_v1 基础上增补 7,053 条 8 门控 AISHELL-3 连续普通话（总计 105.72 h，不含歌唱语料），并经 50/50 非对称长静音与有色室内背景噪声增广精训（v3_robust），配合 4 语种同位音类 LogSumExp 纯帧后验 Viterbi：TIMIT 边界 MAE 8.22 ms（中位数 0.0 ms）、AISHELL-3 实测 11.6 ms（≤40 ms 占 93.8%）、+0.8 s −36 dB 噪声误报 sp 降至 0.0002。',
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
    name: 'Vox2Spk-Lite（跨发声态解耦声纹编码器 v3）',
    badge: '4.59 M · ECAPA-TDNN (C=512, mfa=640)',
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
    designNote: 'v4 显式引入塞音闭塞加硬 qTA 时间常数（M33_CLOSURE_TAU_SEC）与 3.5× 闭塞面积惩罚，使闭塞期口腔最小面积中位数收紧至 0.0119 cm²。',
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
    designNote: '引入 12 类颤音与高收窄度扰动样本后，紧缩关键区（≤0.2 cm²）拟合误差压至 0.00975 cm²，为训练期与端侧实时物理门控提供亚平方毫米精度依据。',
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
  { idx: 33, code: 'F0', group: '外置宽域基频', min: '20.0', max: '1200.0', neutral: '130.0', unit: 'Hz', norm: '对数 ln(F0) 仿射 (40..600 -> [-1,1]，平滑外延 20..1200)', meaning: '外置宽域基频轨（VTL 物理声门保留 40–600 Hz，神经声码与宽域 LP 残差外延支持 20–1200 Hz）' },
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
  {
    name: 'm36_g2019_primary + m36_matched_pair（M33 原生声源库）',
    category: '本地物理合成',
    scale: '9,714 分片（416,322 条物理样本）',
    durationOrSpk: '234.52 小时（233.52 h 主库 + 1.00 h 配对样本）',
    usedBy: 'Vox2Tract-Lite (教师蒸馏) / Tract2Vox-Lite V5',
    notes: '基于 R21 20 维声道 + G2019 13 维声源实时合成，已物理清洗剔除全部 VENT!=0 片段保证零伪影',
    sources: LOCAL_VTL_SYNTH_SOURCES,
    sourceNote: '由开源物理引擎 VocalTractLab 2.4 本地离线合成生成',
  },
  {
    name: 'shards_m33_shim_50h（DP × SHIM 正交专项）',
    category: '本地物理合成',
    scale: '1,734 分片（55,488 条四元组与宽频带样本）',
    durationOrSpk: '50.04 小时（Pack A 15h / B 10h / C 18h / D 7h）',
    usedBy: 'Vox2Tract-Lite (教师蒸馏)',
    notes: '四象限正交解耦随机振幅微扰 SHIM 与周期倍增 DP，实测将 SHIM40→DP 串扰压至 0.0000',
    sources: LOCAL_VTL_SYNTH_SOURCES,
    sourceNote: '由开源物理引擎 VocalTractLab 2.4 本地离线合成生成',
  },
  {
    name: 'm27_g2025_180h（经典声门物理重放池）',
    category: '本地物理合成',
    scale: '3,411 分片（170,550 条多发声态样本）',
    durationOrSpk: '179.89 小时（掩码重放锚定）',
    usedBy: 'Vox2Tract-Lite (教师蒸馏) / Tract2Vox-Lite V5',
    notes: '汇总至 464.45 h M33 物理合成主库，提供 7 种单发声态与句内渐变基础先验',
    sources: LOCAL_VTL_SYNTH_SOURCES,
    sourceNote: '由开源物理引擎 VocalTractLab 2.4 本地离线合成生成',
  },
  {
    name: 'shards_m33_narrow_trill_8h（12 类颤音与极限紧缩包）',
    category: '本地物理合成',
    scale: '训 7.47 h / 验 0.53 h（含 2,400 锚点片段）',
    durationOrSpk: '8.00 小时（18.0–23.5 Hz 周期颤音 + 紧缩构型）',
    usedBy: 'Vox2Tract-Lite / IPA2Tract v4 / Tract2Area v2 / Tract2Vox V5',
    notes: '专项覆盖双唇 ʙ、齿龈 r、小舌 ʀ 等 12 类颤音与极限紧缩，显著提升颤音与闭塞保真度',
    sources: LOCAL_VTL_SYNTH_SOURCES,
    sourceNote: '由开源物理引擎 VocalTractLab 2.4 本地离线合成生成',
  },
  {
    name: 'R21 百万级声道截面积采样池（Tract2Area-Proxy v2）',
    category: '本地物理合成',
    scale: '训 1,000,000 构型 / 验 20,000 构型',
    durationOrSpk: '48% M33 + 16% 颤音紧缩构型 + 20% 微扰 + 16% 参数边界盒均匀采样',
    usedBy: 'Tract2Area-Proxy v2',
    notes: '12 进程直接调用只读 R21 引擎求取 6 区最小截面积与 50 段口咽主声道截面积 cm² 真值',
    sources: LOCAL_VTL_SYNTH_SOURCES,
    sourceNote: '由开源物理引擎 VocalTractLab 2.4 本地离线计算',
  },
  {
    name: 'AISHELL-3 + KeSpeech Clean（汉语 24k/16k 洁净实录语音）',
    category: '开源朗读语料',
    scale: '150,716 条净化流式切片（68,614 + 82,102）',
    durationOrSpk: '165.89 小时（AISHELL-3 59.61 h 24k + KeSpeech 106.29 h 16k）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox V5 / Vox2Spk / Align / Prosody',
    notes: 'KeSpeech 严格仅取 Phase 1 标准朗读并经 SNR >= 28 dB、无削波、低底噪门控流式清洗',
    sources: [
      { label: 'AISHELL-3 (OpenSLR 93)', url: 'https://www.openslr.org/93/' },
      { label: 'AISHELL-3 论文', url: 'https://www.isca-archive.org/interspeech_2021/shi21c_interspeech.html' },
      { label: 'KeSpeech (GitHub)', url: 'https://github.com/tzyll/KeSpeech' },
      { label: 'KeSpeech 论文', url: 'https://datasets-benchmarks-proceedings.neurips.cc/paper_files/paper/2021/hash/0336dcbab05b9d5ad24f4333c7658a0e-Abstract-round2.html' },
    ],
  },
  {
    name: 'LibriSpeech clean-100 + clean-360（英语多说话人）',
    category: '开源朗读语料',
    scale: '108,505 条切片（53,527 + 54,978）',
    durationOrSpk: '196.60 小时（clean-100 97.06 h + clean-360 99.54 h）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox V5 / Vox2Spk / Align / Prosody',
    notes: 'CC BY 4.0，直接在 1,000 h 流式建库时与 test/dev 严格隔离',
    sources: [
      { label: 'LibriSpeech (OpenSLR 12)', url: 'https://www.openslr.org/12/' },
      { label: '论文 (DOI)', url: 'https://doi.org/10.1109/ICASSP.2015.7178964' },
    ],
  },
  {
    name: 'JSUT + JVS Train + Arabic + Persian + DoReCo + VoxAngeles（多语净化）',
    category: '开源朗读语料',
    scale: '28,470 条 24k 切片（jvs086..100 保留不入训）+ VoxAngeles 5,446 条（95 语种）',
    durationOrSpk: '主库 42.77 小时（JVS 20.74 + JSUT 9.91 + DoReCo 6.10 + Ar 4.06 + Fa 2.08）；VoxAngeles 与 DoReCo 共同构成 world 对齐分桶',
    usedBy: 'Tract2Vox V5 / Vox2Align v2 / Text2Prosody v3 / Vox2Spk',
    notes: 'DoReCo 剔除含啧音/喷音/内爆音非肺部气流语种；日语直接解析东京日语高低重音（HTS 全上下文标注），JVS 后 15 人专作未见验证；VoxAngeles 仅入训严式音素对齐',
    sources: [
      { label: 'JSUT', url: 'https://sites.google.com/site/shinnosuketakamichi/publication/jsut' },
      { label: 'JSUT 论文', url: 'https://arxiv.org/abs/1711.00354' },
      { label: 'JVS', url: 'https://sites.google.com/site/shinnosuketakamichi/research-topics/jvs_corpus' },
      { label: 'JVS 论文', url: 'https://arxiv.org/abs/1908.06248' },
      { label: 'Arabic Speech Corpus', url: 'http://en.arabicspeechcorpus.com/' },
      { label: 'Persian Speech Corpus', url: 'http://www.persianspeechcorpus.com/' },
      { label: 'DoReCo', url: 'https://doreco.huma-num.fr/' },
      { label: 'VoxAngeles (GitHub)', url: 'https://github.com/pacscilab/voxangeles' },
      { label: 'VoxAngeles 论文', url: 'https://arxiv.org/abs/2403.19509' },
    ],
  },
  {
    name: 'Seoul Korean + TIMIT（受限/学术多语标注语料）',
    category: '受限授权语料',
    scale: 'Seoul 44,224 训 / 4,991 验 · TIMIT 4,620 训 / 1,680 测',
    durationOrSpk: 'Seoul 对齐 23.72 h (+ 16k 主库 3.31 h) · TIMIT 5.09 h',
    usedBy: 'Vox2Align-Lite v2 / Text2Prosody v3 / IPA2Tract v4',
    notes: '含 TIMIT 人工 *cl 闭塞边界标注；受原语料许可约束，音视频原件与词典不随仓库或安装包分发',
    sources: [
      { label: 'Seoul Corpus (OpenSLR 113)', url: 'https://www.openslr.org/113/' },
      { label: 'Seoul Corpus 论文', url: 'http://dspace.kci.go.kr/handle/kci/164209' },
      { label: 'TIMIT (LDC93S1)', url: 'https://catalog.ldc.upenn.edu/LDC93S1' },
      { label: 'TIMIT DOI', url: 'https://doi.org/10.35111/17gk-bn40' },
    ],
  },
  {
    name: 'ESD + Expresso + 情感语料与京剧清唱精选（表现性实录语音）',
    category: '研究情感/表现语料',
    scale: '52,205 条切片（ESD 33,520 + Expresso 9,385 + 精选 9,300）',
    durationOrSpk: '44.35 小时（含 Expresso 耳语 1,396 条入 24k 稀有发声态子集）',
    usedBy: 'Tract2Vox V5 / Vox2Tract-Lite / Vox2Spk-v3 / Align',
    notes: '覆盖多种情绪、强调与自然耳语；精选集包含 CSEMOTIONS、EmoV-DB、RAVDESS、Jingju a Cappella 与 Harmonic Frontier Audio；Vox2Spk 严格排除双人对话桶防止混叠',
    sources: [
      { label: 'ESD (GitHub)', url: 'https://github.com/HLTSingapore/Emotional-Speech-Data' },
      { label: 'ESD 论文', url: 'https://doi.org/10.1016/j.specom.2021.11.006' },
      { label: 'Expresso', url: 'https://speechbot.github.io/expresso/' },
      { label: 'Expresso 论文', url: 'https://www.isca-archive.org/interspeech_2023/nguyen23_interspeech.html' },
      { label: 'CSEMOTIONS', url: 'https://huggingface.co/datasets/ATH-MaaS/CSEMOTIONS' },
      { label: 'EmoV-DB (OpenSLR 115)', url: 'https://www.openslr.org/115/' },
      { label: 'RAVDESS (Zenodo)', url: 'https://zenodo.org/records/1188976' },
      { label: 'Jingju a Cappella Part 1', url: 'https://zenodo.org/records/1323561' },
      { label: 'Part 2', url: 'https://zenodo.org/records/1421692' },
      { label: 'Part 3', url: 'https://zenodo.org/records/1286350' },
      { label: 'Harmonic Frontier Audio', url: 'https://huggingface.co/Harmonic-Frontier-Audio' },
    ],
  },
  {
    name: 'GTSinger + M4Singer + Opencpop + VocalSet + 图瓦呼麦（双音泛音唱法）',
    category: '研究歌唱/特殊发声',
    scale: '51,147 条（GTSinger 21,987 + M4/Opencpop 24,274 + VocalSet 4,802 + 呼麦 84）',
    durationOrSpk: '73.91 小时（高音域常态浊声/假声混声、花腔与图瓦呼麦双音泛音唱法）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox V5 / Vox2Spk-v3（Align v2 与 IPA2Tract v4 严格剔除歌唱语料）',
    notes: '歌声扩展高音域至 1200 Hz，同时在 Phase 3 严式音素对齐与协同构音模型中做到完全不混入歌唱干扰',
    sources: [
      { label: 'GTSinger (GitHub)', url: 'https://github.com/GTSinger/GTSinger' },
      { label: 'M4Singer', url: 'https://m4singer.github.io/' },
      { label: 'Opencpop', url: 'https://wenet-e2e.github.io/opencpop/' },
      { label: 'VocalSet (Zenodo)', url: 'https://zenodo.org/records/1442513' },
      { label: '图瓦呼麦数据集 (Zenodo)', url: 'https://zenodo.org/records/4966580' },
      { label: 'eLife 论文', url: 'https://doi.org/10.7554/eLife.50476' },
    ],
  },
  {
    name: 'vocoder_phonation_pack_24k（24k 稀有发声态子集）',
    category: '研究歌唱/特殊发声',
    scale: '9,323 条切片（7,927 原生 24k + 1,396 16k 耳语）',
    durationOrSpk: '7.92 小时（自录跨发声态麦克风左声道洁净片段 832 + 自录普通话单字调 1,800 + JVS 假声/耳语 1,695 + UCLA 1,200 + 挖掘 2,400）',
    usedBy: 'Tract2Vox-Lite V5-Hybrid-TD-FIR（严格排除出 Vox2Spk 声纹训练清单）',
    notes: '逐片削波筛查与左声道麦克风严格提取（杜绝右声道 EGG 串音），在 V5 中以高配比混入 A/B 路批训练',
    sources: [
      { label: 'JVS', url: 'https://sites.google.com/site/shinnosuketakamichi/research-topics/jvs_corpus' },
      { label: 'Expresso', url: 'https://speechbot.github.io/expresso/' },
      { label: 'UCLA Voice Quality', url: 'http://www.phonetics.ucla.edu/voiceproject/voice.html' },
    ],
    sourceNote: '另含作者自录普通话单字调与跨发声态录音室麦克风单声道子集（不公开分发，严格排除出声纹训练）',
  },
  {
    name: 'UCLA-EGG Phonation Benchmark（7 语种生理盲测集）',
    category: '独立盲测/自录评测',
    scale: '161 条切片（7 语种 · 严格隔离说话人）',
    durationOrSpk: '200.96 秒（常态浊声对照 60 + 嘎裂声 DP 60 + 发声态最小对立对 41）',
    usedBy: 'Vox2Tract-Lite / Vox2Spk-v3 门禁',
    notes: '覆盖藏语、绿春哈尼语、彝语、汉语普通话、苗语、古吉拉特语与萨波特克语保留说话人，严禁训练期泄露',
    sources: [
      { label: 'UCLA Voice Quality / EGG Corpus', url: 'http://www.phonetics.ucla.edu/voiceproject/voice.html' },
    ],
  },
  {
    name: 'USC-TIMIT EMA & 236 条自录 IPA/VoQS 盲测集',
    category: '独立盲测/自录评测',
    scale: 'EMA 32 文件 (714.5 s, 4 人 8 通道) + 236 条 IPA/VoQS',
    durationOrSpk: '212 条配对音标 + 23 条 VoQS 发声态实录对比',
    usedBy: 'Vox2Tract-Lite / Tract2Vox V5 / IPA2Tract v4 客观与听感盲测',
    notes: '同步对比 JAWy/LipAp/TD/TB/TT 真实器官轨迹及 212 条音素/9 条实录 VoQS 闭环重合成',
    sources: [
      { label: 'USC-TIMIT 官网', url: 'https://sail.usc.edu/span/usc-timit/' },
      { label: 'USC-TIMIT 论文', url: 'https://doi.org/10.1121/1.4890284' },
      { label: 'PhoneticToolbox 参考库', url: 'https://www.phonetictoolbox.com/' },
      { label: 'VoxFigura 仓库', url: 'https://github.com/Nephelium/VoxFigura' },
    ],
  },
  {
    name: 'real_1000h_shards（532.59 h 洁净实录语音汇总主库）',
    category: '派生任务缓存',
    scale: '397,326 训 + 146 验（Lane A 24k 292 分片 + Lane B 16k 491 分片）',
    durationOrSpk: '532.59 小时（Lane A 174.39 h + Lane B 358.21 h + val_jvs 0.24 h）',
    usedBy: 'Tract2Vox V5 / Vox2Tract-Lite',
    notes: '全量经 SwiftF0 帧同步对齐、静音裁剪与纯净度门控，带 GPU 离线教师轨迹与声纹伴生缓存（V5 扩充表现性分片 316/571）',
    sourceNote: '派生自上述 AISHELL-3、KeSpeech、LibriSpeech、JVS、JSUT、Arabic、Persian、DoReCo、ESD、Expresso 等公开语料',
  },
  {
    name: 'shards_stage3_flywheel_full（51.67 h 神经重合成闭环缓存）',
    category: '派生任务缓存',
    scale: '625 分片（79,572 条闭环轨迹样本，dpdf_ok=4,978）',
    durationOrSpk: '51.67 小时（24k 声码器反向重合成闭环）',
    usedBy: 'Vox2Tract-Lite (经教师蒸馏)',
    notes: '用 24 kHz 神经声码器反向生成高自然度波形弥合 VTL 合成音色与真人实录语音分布差',
    sourceNote: '由本系统物理合成轨迹经 24 kHz 神经声码器反向重合成生成',
  },
  {
    name: 'vox2align_m33_shards_v2_strict + v3_zh_extra（252 严式 IPA 抗室内背景噪声对齐库）',
    category: '派生任务缓存',
    scale: '训 105.72 h / 验 11.21 h（7 语种，不含歌唱语料）',
    durationOrSpk: 'ja 24.28h · ko 23.72h · world 19.46h · en 16.92h · zh 15.48h · ar 3.75h · fa 2.11h',
    usedBy: 'Vox2Align-Lite v2 (v3_robust) / Text2Prosody-Lite v3 / IPA2Tract-Lite v4',
    notes: '在 strict_narrow_clean_v1 基础上扩充 +7.22 h（7,053 条）8 门控严格质检 AISHELL-3 连续普通话与 50/50 非对称长静音有色室内背景噪声增广，含阿/波/日长音 is_long 与英汉塞音持阻闭塞 is_closure 精准标注',
    sourceNote: '派生自 AISHELL-3、LibriSpeech、JSUT、JVS、Seoul Corpus、DoReCo、VoxAngeles、TIMIT 等公开/学术授权语料',
  },
];

export const CORPUS_FAMILY_BREAKDOWN: readonly { name: string; hours: number; group: string }[] = [
  { name: 'LibriSpeech 100+360 (16k)', hours: 196.60, group: '真人实录 532.59 h' },
  { name: 'KeSpeech Clean P1 (16k)', hours: 106.29, group: '真人实录 532.59 h' },
  { name: 'GTSinger + M4/Opencpop + VocalSet', hours: 73.79, group: '真人实录 532.59 h' },
  { name: 'AISHELL-3 Studio (24k)', hours: 59.61, group: '真人实录 532.59 h' },
  { name: 'ESD + Expresso + 情感/京剧精选', hours: 44.35, group: '真人实录 532.59 h' },
  { name: 'JVS + JSUT + Seoul KO', hours: 33.97, group: '真人实录 532.59 h' },
  { name: 'DoReCo + UCLA + Ar + Fa (多语)', hours: 17.87, group: '真人实录 532.59 h' },
  { name: 'M36+G2019 主体 + 配对物理合成', hours: 234.52, group: '物理合成 464.45 h' },
  { name: 'M27 声门 180h 掩码重放', hours: 179.89, group: '物理合成 464.45 h' },
  { name: 'M33 SHIM×DP 正交 50h 专项', hours: 50.04, group: '物理合成 464.45 h' },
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
    { name: 'UCLA EGG DP AUC (161 条 7 语种) ↑', value: 0.7460, target: '7 语种盲测', status: '实测记录' },
    { name: 'SHIM40 → DP 正交串扰 ↓', value: 0.0000, target: '≤ 0.015', status: '零串扰' },
    { name: 'Vox2Spk-v3.1 EER ↓', value: 0.0303, target: '3.03%', status: '通过' },
    { name: 'JVS 跨发声态 Cos 边界 (JVS_m) ↑', value: 0.5468, target: '+0.5468', status: '门控优选' },
    { name: 'DPDF 跨视角验证 EER ↓', value: 0.0000, target: '0.00%', status: '通过' },
    { name: 'Tract2Vox V5 JVS WavLM-L24 ↑', value: 0.9086, target: 'Step 0: 0.8979', status: '全线最优' },
    { name: 'Tract2Vox V5 JVS 声纹余弦 ↑', value: 0.8539, target: 'Step 0: 0.8451', status: '全线最优' },
    { name: 'Tract2Vox V5 ORT 端到端相关性 ↑', value: 0.999999, target: 'T=150 MAE 6.1e-5', status: '通过' },
    { name: 'Tract2Area 6 区 R² 均值 ↑', value: 0.99805, target: '≥ 0.995', status: '通过' },
    { name: 'Vox2Align v3_robust 室内噪声误报 (sp_fp) ↓', value: 0.0002, target: '≤ 0.010', status: '通过' },
  ],

  /** Compatibility alias for tests or charts referencing prior property keys */
  v4PerDimPcc: [] as readonly { dim: string; val: number; group: string }[],
} as const;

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
      '运行 prep_aishell3_v3_extra_shards.py 打包 8 门控严格质检 AISHELL-3 增量普通话分片，随后执行 train_vox2align_m33.py --robust-sil-aug（50/50 非对称长静音与有色室内背景噪声增广，16,000 步）与 Text2Prosody-Lite v3 训练，自动导出 FP16s ONNX 并检验 ORT 数值一致性。',
      '以冻结 Tract2Area-Proxy v2 预构建 4 维塞音构音子阶段缓存与最小截面积闭塞库（canonical_m33_poses_narrow.json），训练 IPA2Tract-Lite v4（28,000 步）。',
      '将新导出的 .onnx 与伴生 JSON 放入目标目录，在「设置 → 声学引擎与模型」执行单槽换模或目录扫盘挂载。',
    ],
    commands: `# 1. 扩充 8 门控 AISHELL-3 严式 IPA 分片并精训抗室内噪声 Vox2Align-Lite v2 (v3_robust)
python -B experiments/m33_v2/prep_aishell3_v3_extra_shards.py
python -B experiments/m33_v2/train_vox2align_m33.py --robust-sil-aug --steps 16000 --lr 1.2e-4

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
      '以收敛的 V3.3-Whisper-Clean (6k) 热启动（自动施加 -3.0489 Parseval 偏置），联合 WavLM-L6/L24、50% 实时 Student XL 闭环与跨人变声监督训练 V5-Hybrid-TD-FIR 16,000 步。',
      '使用 export_vocoder_v5_v6_onnx.py 导出 6 输出 opset-17 FP16s ONNX 与含 v5_td_fir_hnm: true 的 nsf_params 伴生 JSON，并核验端到端波形相关性（0.999999）。',
      '如需更新声道反演或截面代理，可重新运行 train_m33_stage5_student.py 与 train_tract2area_m33.py。',
    ],
    commands: `# 1. 训练 Tract2Vox-M33-24k V5-Hybrid-TD-FIR 并导出纯 ONNX + nsf_params.json
python -B experiments/m33_v2/train_tract2vox_hybrid_hnm_24k.py --steps 16000 --batch-size 12 --batch-b 6 --batch-c 4
python -B experiments/m33_v2/export_vocoder_v5_v6_onnx.py --ckpt experiments/m33_v2/outputs/checkpoints/tract2vox_m33_24k_hybrid_v5/best.pt --out-dir experiments/m33_v2/outputs/checkpoints/tract2vox_m33_24k_hybrid_v5

# 2. 蒸馏 Vox2Tract-Lite M33 学生模型 (104,000 步 -> 23.17 MiB FP16s ONNX)
python -B experiments/m33_v2/train_m33_stage5_student.py --steps 104000 --batch-size 80`,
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
    '## 3. 自研 7 模型神经网络架构分层拆解',
    '',
    '| 模型 | 阶段 | 参数量 | 架构家族 | CNN 卷积层 | RNN 层 | Attention / Conformer | Linear 层 | 核心特征 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...MODEL_ARCHITECTURE_LAYERS.map(
      (a) => `| ${a.name} | ${a.stage} | ${a.params} | ${a.family} | ${a.cnn} | ${a.rnn} | ${a.attention} | ${a.linear} | ${a.highlight} |`,
    ),
    '',
    '## 4. M33 训练语料与物理数据清单',
    '',
    '| 语料 / 数据集 | 类别 | 规模 | 时长 / 构成 | 使用模型 | 说明 | 来源链接 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...FULL_CORPUS_INVENTORY.map((c) => {
      const links = (c.sources ?? []).map((s) => `[${s.label}](${s.url})`).join(' · ');
      const sourceText = [links, c.sourceNote].filter(Boolean).join('；') || '-';
      return `| ${c.name} | ${c.category} | ${c.scale} | ${c.durationOrSpk} | ${c.usedBy} | ${c.notes} | ${sourceText} |`;
    }),
    '',
    '## 5. M33 实测评测与训练收敛亮点',
    '',
    `- **Tract2Vox-Lite V5-Hybrid-TD-FIR**：16,000 步收官实现未见 JVS 验证 \`val_mel_24k=${v5.valMel24k}\`、\`WavLM-L24=${v5.valWavlmL24}\`、\`WavLM-L6=${v5.valWavlmL6}\`、\`val_spk_cos=${v5.valSpkCos}\`、\`val_cycle_m33=${v5.valCycleM33}\`；相对上代 \`legacy_v3\`，女/男/英语导览 LSD 分别降至 \`${v5.spkALsdAfter} / ${v5.spkBLsdAfter} / ${v5.enLsdAfter} dB\`，耳语/清化停顿 SNR 升至 \`${v5.whisperSnrAfter} / ${v5.voicelessSnrAfter} dB\`，零样本跨说话人声音转换相似度由 \`${v5.vcABBefore} / ${v5.vcBABefore}\` 跃升至 \`${v5.vcABAfter} / ${v5.vcBAAfter}\`，9 条真人 VoQS 闭环重合成 STOI 均值由 \`${v5.realVoqsBefore}\` 升至 \`${v5.realVoqsAfter}\`，ONNX 端到端波形相关性 \`${v5.e2eCorr}\`。`,
    `- **IPA2Tract-Lite v4**：\`val_mae33=${iv4.v4Mae33}\`（较 Xu Yi qTA 基线 \`${iv4.qtaBaselineMae33}\` 降低 \`${iv4.gainPct}%\`），闭塞期 6 区误差 \`${iv4.valClosureAreaCm2} cm²\`、口腔闭塞中位截面积 \`${iv4.valClosureOralMedCm2} cm²\`、清音 RA 中位 \`${iv4.valUnvoicedRaMed}\`。`,
    `- **Text2Prosody-Lite v3**：8 类语言与记音槽位验证 \`val_score=2.8494\`，日语时长 MAE \`17.84 ms\`、基频相关系数 \`r=0.8866\`（东京日语高低重音 \`100.0%\`），中文时长 MAE \`22.31 ms\`、基频相关系数 \`r=0.7653\`，阿拉伯语/波斯语基频相关系数 \`0.6838 / 0.6922\`。`,
    `- **Vox2Align-Lite v2 (v3_robust)**：105.72 h 严式记音 + 非对称室内背景噪声增广 252 音标集引导准确率 \`80.68%\`、无文本自动标音 \`80.45%\`、语种 \`99.58%\`、32 维特征 F1 \`0.8715\`、TIMIT 边界 MAE \`8.22 ms\`（中位数 \`0.0 ms\`）、AISHELL-3 实测 \`11.6 ms\`（\`<=40 ms\` 占 \`93.8%\`）、+0.8 s \`-36 dB\` 噪声误报 \`0.0002\`（起始边界 \`9.0 ms\` / 终止边界 \`12.7 ms\`）。`,
    '',
    '### 生理与声学门禁指标汇总',
    '',
    '| 评测项 | 实测数值 | 参考指标 | 状态 |',
    '| --- | --- | --- | --- |',
    ...TRAINING_CURVES.physioGates.map((g) => `| ${g.name} | ${g.value} | ${g.target} | ${g.status} |`),
    '',
    '## 6. 自研 7 项 ONNX 槽位输入输出张量契约与复现指南',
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
