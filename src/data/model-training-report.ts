/**
 * VoxFigura Core 2.2 (M33 · 24 kHz 正式冻结基线) 与 Core 1.0.0 底座技术报告数据源
 * 包含：9 槽位运行时矩阵、33 维 M33 物理控制空间与外置宽范围基频参数定义、
 * 32/35 维严式国际音标（IPA）发音特征、共享声学前端与网络结构、两阶段训练配方、
 * 语料来源与防泄漏隔离规范、Core 1.0.0 / Core 2.1 / Core 2.2 三代盲测与客观评测、
 * ONNX 张量契约、复现指令与本地加载接口。
 *
 * 当前桌面引擎、免安装便携版与纯静态网页版已统一冻结为 Core 2.2 正式权重
 * （5 项核心自研模型微调升级 + 2 项自研沿用 + 2 项第三方前置）。
 */

import { currentLocale, ensureNamespace, t } from '@/i18n';
import { APP_BRAND_NAME } from './app-branding';

function rp(key: string, fallback: string, params?: Record<string, string | number>): string {
  const loc = currentLocale.value;
  if (loc === 'zh-CN') {
    if (!params) return fallback;
    return fallback.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (m, k) =>
      Object.prototype.hasOwnProperty.call(params, k) ? String(params[k]) : m,
    );
  }
  void ensureNamespace('prose', loc);
  return t(key, params, fallback);
}

function bindField(obj: object, prop: string, key: string): void {
  const rec = obj as Record<string, unknown>;
  const fallback = rec[prop];
  if (typeof fallback !== 'string') return;
  Object.defineProperty(obj, prop, {
    enumerable: true,
    configurable: true,
    get: () => rp(key, fallback),
  });
}

function bindStringList(obj: object, prop: string, keyPrefix: string): void {
  const rec = obj as Record<string, unknown>;
  const fallback = rec[prop];
  if (!Array.isArray(fallback)) return;
  const orig = [...fallback] as string[];
  Object.defineProperty(obj, prop, {
    enumerable: true,
    configurable: true,
    get: () => orig.map((item, idx) => rp(`${keyPrefix}${idx}`, item)),
  });
}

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
 * 9 槽位本地纯 ONNX 运行时矩阵（用于设置页、浏览器模型面板及技术报告第 1 章）。
 * 含 7 项自研 M33 模型（5 项 Core 2.2 升级 + 2 项 Core 1.0 沿用）与 2 项第三方开源前置模块。
 */
export const LOCAL_MODEL_SPECS: readonly LocalModelSpec[] = [
  {
    name: 'Vox2Tract-Lite',
    paramsM: 12.04,
    sizeMb: 23.17,
    precision: 'ONNX',
    role: '16 kHz 语音反演为 50 Hz 33 维 M33 声道与声门动态轨迹及由原生 50 段口咽主声管线性插值对齐至 65 点网格的截面积（不含独立 19 段鼻腔旁路，无 WavLM 依赖）',
    pipelineStage: '33D 声道反演',
    cpuLatencyMs: 27.32,
    trainSteps: 'Core 1.0 104,000 步蒸馏 → Core 2.2 15,000 步部位与声源精调（选用第 14,000 步）',
    bestMetric: '验证集全辅音部位 0.9315 · 塞音 0.9820 · 软腭 0.9391 · EMA 下颌开口 PCC 0.5112 · EGG AUC 0.7711',
    webModules: '声道重建与切音 · 发声调音台 · 实时麦克风反演',
  },
  {
    name: 'Vox2Align-Lite v2',
    paramsM: 19.29,
    sizeMb: 37.1,
    precision: 'ONNX',
    role: '多语种 252 音标集严式 IPA 音素边界强制对齐、无文本自动标音与语音活动检测（VAD）',
    pipelineStage: '252 严式 IPA 对齐',
    cpuLatencyMs: 33.99,
    trainSteps: 'Core 1.0 抗噪微调 16,000 步 → Core 2.2 上下文变体路由微调 12,000 步',
    bestMetric: '引导 82.07% / 自动标音 81.91% · TIMIT MAE 7.99 ms · 中文 8.76 ms · -36 dB 噪底误报 0.00365',
    webModules: '声道重建原文对齐与 TextGrid · 发声调音台原文对齐 · 录音切音准备',
  },
  {
    name: 'Tract2Vox-Lite',
    paramsM: 22.75,
    sizeMb: 43.57,
    precision: 'ONNX',
    role: '33 维声道声门轨迹与 512 维说话人嵌入驱动的 24 kHz V5-Hybrid-TD-FIR 混合时域神经声码器',
    pipelineStage: '24 kHz 神经声码器',
    cpuLatencyMs: 38.66,
    trainSteps: 'Core 1.0 V5 16,000 步 → Core 2.2 域不变闭塞精调 3,000 步',
    bestMetric: 'JVS 验证集 Mel24 0.5088 · WavLM-L24 0.9086 · 5 曲闭环 PESQ 1.819 · E2E CPU 109.97 ms (RTF 0.0367 · 纯前向参考 38.66 ms)',
    webModules: '语音合成工作台 · 发声调音台 · 编曲工作台 · 声道重建重合成 · 发音卡 · 实时变声',
  },
  {
    name: 'Vox2Spk-Lite',
    paramsM: 4.6,
    sizeMb: 8.79,
    precision: 'ONNX',
    role: '跨发声态解耦的 512 维说话人音色嵌入编码器（沿用 Core 1.0 冻结 v3.1 权重）',
    pipelineStage: '说话人音色编码',
    cpuLatencyMs: 5.44,
    trainSteps: '多语种跨发声态与 DPDFNet 双视角对比精调 10,000 步（Core 2.2 冻结沿用）',
    bestMetric: 'EER 3.03% · 跨发声态分离边界 +0.5468 · DPDFNet 跨视角 EER 0.00%',
    webModules: '工作台参考音色提取 · 发声调音台双音色插值 · 实时变声目标音色',
  },
  {
    name: 'IPA2Tract-Lite',
    paramsM: 11.11,
    sizeMb: 21.35,
    precision: 'ONNX',
    role: '基于 32 维严式 IPA 特征、4 维塞音阶段与三阶临界阻尼 qTA 基线的 33 维协同发音轨迹规划',
    pipelineStage: '33D 协同发音规划',
    cpuLatencyMs: 19.6,
    trainSteps: 'Core 1.0 v4 28,000 步 → Core 2.2 级联声道几何引导微调 8,000 步（选用第 1,000 步）',
    bestMetric: 'val MAE33 0.06918 · 闭塞区间 0.1913 cm² · 中古汉语疑母 /ŋ-/ 舌背面积 0.0294 cm²',
    webModules: '工作台文本与 IPA 协同发音 · 关键帧锁定编辑 · 动态发音构型查询',
  },
  {
    name: 'DPDFNet',
    paramsM: 2.58,
    sizeMb: 10.01,
    precision: 'ONNX',
    role: '实录语料前端 48 kHz 实时宽带语音增强与底噪抑制（第三方开源前置增强）',
    pipelineStage: '音频前端降噪',
    cpuLatencyMs: 1.33,
    trainSteps: '预训练开源流式 ONNX（10 ms 帧长，Core 2.2 冻结沿用）',
    bestMetric: '48 kHz 实时宽带降噪 · 3.0 s 样本 300 帧累计前向耗时 398.8 ms',
  },
  {
    name: 'Text2Prosody-Lite',
    paramsM: 6.37,
    sizeMb: 12.31,
    precision: 'ONNX',
    role: '8 类语言与记音槽位（中/英/日/韩/阿/波斯语、通用严式 IPA 与静音）音长、长短音与相对半音韵律预测',
    pipelineStage: '多语与 IPA 韵律',
    cpuLatencyMs: 3.55,
    trainSteps: 'Core 1.0 v3 36,000 步 → Core 2.2 零泄漏与韩语重音短语（AP）微调 8,000 步（选用第 4,000 步）',
    bestMetric: 'val_score 2.7540 · 日语 18.63 ms (r=0.8526) · 中文 22.30 ms (r=0.7865) · 韩语 AP r=0.5643',
    webModules: '主工作台多语与无标调 [IPA] 韵律预测 · 编曲工作台节拍音素时长',
  },
  {
    name: 'Tract2Area-Proxy',
    paramsM: 1.51,
    sizeMb: 2.91,
    precision: 'ONNX',
    role: '百万级 R21 构型 20 维声道→6 维声道收窄区最小截面积与 50 段口咽主声道截面积可微物理代理',
    pipelineStage: '可微截面积代理',
    cpuLatencyMs: 1.69,
    trainSteps: '80 epochs / 1,000,000 训练构型 + 30,000 验证构型（Core 2.2 冻结沿用）',
    bestMetric: '6 区均值 R² 0.99805 · 收窄区间 MAE 0.00975 cm² · 50 段口咽主声道 MAE 0.04279 cm²',
    webModules: '关键帧 6 区最小截面积实时代理检验 · 协同发音训练期闭塞约束',
  },
  {
    name: 'SwiftF0',
    paramsM: 0.03,
    sizeMb: 0.13,
    precision: 'ONNX',
    role: '轻量化低延迟基频估计前端（第三方开源基频模块，配合 WideF0 LP 残差外延至 20–1200 Hz）',
    pipelineStage: '基频提取前端',
    cpuLatencyMs: 6.96,
    trainSteps: '预训练开源 ONNX 0.3.0（Core 2.2 冻结沿用）',
    bestMetric: '29.9K 参数 · 50 Hz 帧同步提取 + WideF0 周期倍增与高基频谐波校验',
  },
] as const;

/** 全 9 项运行时 ONNX 槽位均已在当前桌面、便携与网页同源矩阵中激活。 */
export const OPTIONAL_LOCAL_MODEL_SPECS: readonly LocalModelSpec[] = [] as const;

export const LOCAL_MODEL_TOTALS = {
  count: LOCAL_MODEL_SPECS.length,
  totalParamsText: '80.28 M',
  totalSizeText: '159.34 MiB',
} as const;

/**
 * 7 项自研 M33 纯 ONNX 模型（精确测量总计 77,669,998 ≈ 77.67 M 参数，156,450,663 B ≈ 149.20 MiB FP16s）。
 */
export const SELF_TRAINED_MODEL_SPECS: readonly LocalModelSpec[] = LOCAL_MODEL_SPECS.filter(
  (m) => m.name !== 'DPDFNet' && m.name !== 'SwiftF0',
);

export const SELF_TRAINED_MODEL_TOTALS = {
  count: SELF_TRAINED_MODEL_SPECS.length,
  totalParamsText: '77.67 M',
  totalSizeText: '149.20 MiB',
} as const;

export const MODEL_TRAINING_REPORT_META = {
  version: '技术报告 · VoxFigura Core 2.2 (M33 · 24 kHz 正式基线) (2026-12-13)',
  suiteName: 'VoxFigura Core 2.2（M33 · 24 kHz 自研 7 项模型体系：5 项级联微调升级 + 2 项冻结沿用 + 运行时信号处理扩展）',
  geometryStandard:
    'VocalTractLab 2.4 原生 R21 20 维声道参数（含独立舌根 TRX / TRY 与独立喉位高度 LH）与 G2019 13 维几何声门参数（含 DP / SKEW / REG / ASP_G / ASP_TILT / SHIM），辅以外置对数基频 F0 轨（声学分析 20–1200 Hz，VTL 2.4 原生物理声门 40–600 Hz，运行时神经声码外推扩展至 3200 Hz）。三采样率帧同步：50 Hz 神经控制（16 kHz / hop 320）、200 Hz 物理声管步进与 24 kHz 神经直接合成输出 / 48 kHz 工程整数采样。',
  hardwareEnv:
    '单卡 NVIDIA GeForce RTX 5090 Laptop GPU (24 GB VRAM) · Python 3.11 · PyTorch + CUDA · 本地桌面版与静态网页端统一基于 ONNX Runtime / Web 纯 CPU 推理（无 PyTorch 运行时依赖）',
  cpuBenchmarkProtocol:
    '统一基于 ONNX Runtime（CPUExecutionProvider，Core 2.2 正式冻结权重位于 engine/model_bundle/models/，桌面版、免安装便携版与纯静态网页端同源同步；单网络孤立导出验证与全栈 9 槽位联调均运行于纯 CPU 进程）：Core 2.2 升级模型 3.0 s / 150 帧（Text2Prosody 取 40 音素）孤立 ONNX 前向耗时依次为 Vox2Tract-Lite 27.32 ms、Vox2Align-Lite v2 33.99 ms、IPA2Tract-Lite 19.60 ms、Text2Prosody-Lite 3.55 ms；Tract2Vox-Lite V5 纯模型前向 38.66 ms（沿用 Core 1.0 同结构参考），含 24 kHz GlottisNSF24kV5 激励、100 Hz iSTFT 与纯时域因果最小相位 FIR 滤波的 3.0 s 全链路端到端 CPU 耗时在导出脚本下为 109.97 ms（RTF 0.0367），在 9 槽位并发联调基准下中位为 193.08 ms（RTF 0.0644）。',
  updatedNote:
    '本报告完整记录 VoxFigura 自 Core 1.0.0 基座预训练演进至 Core 2.2（M33 · 24 kHz）级联声道几何监督微调的全流程，涵盖 7 项自研纯 ONNX 模型（合计 77,669,998 ≈ 77.67 M 参数、149.20 MiB FP16s，连同 2 项第三方前置模块总计 80.28 M 参数、159.34 MiB）。Core 2.2 以自 Core 1.0 重新微调的 Vox2Tract-Lite 重构声道参数及无模型波形物理判据为客观约束，依次完成 252 严式 IPA 对齐与上下文音位变体归并、韩语强音附加符号 U+0348 剥离、中古汉语疑母 /ŋ-/ 腭咽闭合分化、24 kHz 混合时域声码器域不变精调，以及 Core 1.0.0、Core 2.1 与 Core 2.2 三代对照盲测验收。',
} as const;

export interface ModelZooRow {
  name: string;
  tier: 'Core 2.2 升级' | 'Core 1.0 沿用';
  arch: string;
  params: string;
  weightSize: string;
  schedule: string;
  webUsage: string;
  metrics: string;
}

export const FULL_MODEL_ZOO: readonly ModelZooRow[] = [
  {
    name: 'Vox2Tract-Lite',
    tier: 'Core 2.2 升级',
    arch: '169D Stem(2×Conv1d) + 8×Conformer-224 (heads=4, k=31, MaskedGN=8) + 2×ConvNeXt1D(k=15)',
    params: '12.04 M',
    weightSize: '23.17 MiB (FP16s)',
    schedule: 'Core 1.0 104k 蒸馏 → Core 2.2 15k 部位/声源精调（第 14,000 步）',
    webUsage: '声道重建与切音、发声调音台、实时麦克风声道反演',
    metrics: '真声全辅音部位 0.9315 · 塞音 0.9820 · 软腭 0.9391 · dev R² 0.7307 · EMA JA PCC 0.5112 · EGG AUC 0.7711 · ORT 27.32 ms',
  },
  {
    name: 'Vox2Align-Lite v2',
    tier: 'Core 2.2 升级',
    arch: '169D Stem + lang_emb(10) + 10×Conformer-256 (heads=4, k=31) + 2×ConvNeXt1D + 6 输出头（训期挂接 CCPALRouter）',
    params: '19.29 M',
    weightSize: '37.10 MiB (FP16s)',
    schedule: 'Core 1.0 16k 抗噪 → Core 2.2 12k 变体路由与 U+0348 归并精调',
    webUsage: '声道重建原文对齐与 TextGrid 导出、发声调音台原文对齐、录音切音',
    metrics: '引导 82.07% / 自动标音 81.91% · 语种 99.77% · 35D F1 0.8857 · TIMIT MAE 7.99 ms · 中文 8.76 ms · -36 dB E1 误报 0.00365 · ORT 33.99 ms',
  },
  {
    name: 'Tract2Vox-Lite',
    tier: 'Core 2.2 升级',
    arch: 'GlottisNSF24kV5 + 6×Conformer-320 + 7×SpeakerFiLM + GlottisFiLM + up_2x + 复数谐波 Vocos & 纯时域最小相位 FIR (fir_len=384)',
    params: '22.75 M',
    weightSize: '43.57 MiB (FP16s)',
    schedule: 'Core 1.0 V5 16k → Core 2.2 3k 跨域闭塞不变精调',
    webUsage: '主工作台语音合成、发声调音台、编曲工作台、声道重建重合成、发音卡与实时变声',
    metrics: 'JVS val Mel24 0.5088 / L24 0.9086 · 5 曲闭环 PESQ 1.819 / STOI 0.7879 / 停顿 SNR 26.36 dB · VCV [ata] 0.8751 · E2E 109.97 ms',
  },
  {
    name: 'Vox2Spk-Lite',
    tier: 'Core 1.0 沿用',
    arch: 'ECAPA-TDNN（80-Mel 逐句均值归一化 + 3×SE-Res2Block C=512 + MFA 640 + ASP → 512D L2 嵌入）',
    params: '4.60 M',
    weightSize: '8.79 MiB (FP16s)',
    schedule: 'v3.1 多发声态与 DPDFNet 双视角对比精调 10,000 步（冻结沿用）',
    webUsage: '工作台参考音色提取（配 SwiftF0 中位基频匹配）、调音台双音色插值、实时变声',
    metrics: 'EER 3.03% · JVS 跨发声态分离边界 +0.5468 · 同说话人跨发声态 0.7269 · DPDFNet 跨视角 EER 0.00% · ORT 5.44 ms',
  },
  {
    name: 'IPA2Tract-Lite',
    tier: 'Core 2.2 升级',
    arch: '108D 阶段条件 + 6×Conformer-256 (k=15) + BiGRU(128×2) + 零初始化残差 + Xu Yi 3 阶 qTA',
    params: '11.11 M',
    weightSize: '21.35 MiB (FP16s)',
    schedule: 'Core 1.0 v4 28k → Core 2.2 8k 级联重标定精调（第 1,000 步）',
    webUsage: '工作台文本与 IPA 协同发音规划、关键帧锁定编辑、252 音标集动态与闭塞构型查询',
    metrics: 'val MAE33 0.06918 · 闭塞区间误差 0.1913 cm² · 浊软腭 [ɡ] 均 p=0.9634 · 中古汉语疑母 [ŋa] 0.0294 cm² · ORT 19.60 ms',
  },
  {
    name: 'Text2Prosody-Lite',
    tier: 'Core 2.2 升级',
    arch: '114D (32D IPA + 10D 结构 + 4 嵌入) → 6×Conformer-192 (k=7) + BiGRU(96×2) → 时长条件化级联输出头',
    params: '6.37 M',
    weightSize: '12.31 MiB (FP16s)',
    schedule: 'Core 1.0 v3 36k → Core 2.2 8k 零泄漏与韩语 AP 精调（第 4,000 步）',
    webUsage: '主工作台多语与无标调 [IPA] 自然音长/韵律预测、编曲工作台节拍音素时长',
    metrics: 'val_score 2.7540 · 日语 18.63 ms (r=0.8526) · 中文 22.30 ms (r=0.7865) · 韩语 AP 25.22 ms (r=0.5643) · ORT 3.55 ms',
  },
  {
    name: 'Tract2Area-Proxy',
    tier: 'Core 1.0 沿用',
    arch: 'Linear(20→384)+GELU + 5×ResMLP(384) + LN + 6 区 / 50 段 Softplus(β=6) 双输出头',
    params: '1.51 M',
    weightSize: '2.91 MiB (FP16s)',
    schedule: '80 epochs / 1,000,000 训练构型 + 30,000 验证构型（冻结沿用）',
    webUsage: '关键帧 6 区最小截面积实时代理检验、协同发音训练期闭塞约束',
    metrics: '6 区均值 R² 0.99805 (腭咽口 0.99992 / 舌背 0.99919) · 收窄区间 MAE 0.00975 cm² · 50 段声道 MAE 0.04279 cm² · ORT 1.69 ms',
  },
];

export interface Core22CascadeStageRow {
  stage: string;
  target: string;
  upstreamDeps: string;
  objectiveAndMethod: string;
  verificationOutcome: string;
}

export const CORE22_CASCADE_STAGES: readonly Core22CascadeStageRow[] = [
  {
    stage: '阶段 1 · 声道反演精度重塑',
    target: 'Vox2Tract-Lite（从 Core 1.0 Student XL 重启精调）',
    upstreamDeps: '独立精调，不依赖上游对齐模型，切断错误对齐向声道几何的反向传播',
    objectiveAndMethod: '引入 MaskedGroupNorm 消除填充漂移；75% 纯净真声多调音部位截面积与声源约束，25% 物理与重合成迁移批，保持 65 段口咽主声道输出不变',
    verificationOutcome: '验证集全辅音部位 0.9315、软腭 0.9391、EMA 下颌开口 PCC 0.5112、UCLA EGG AUC 0.7711',
  },
  {
    stage: '阶段 2 · 反事实锚点与洁净契约构建',
    target: '三向喉部对立锚点集 & 多语物理契约数据集',
    upstreamDeps: '阶段 1 Vox2Tract-Lite 实测轨迹 + 16 kHz 无模型短窗能量比（wav_low_rel_p25 / lh_ratio）',
    objectiveAndMethod: '构建 2,754 条非目标维严格零偏移的三向对立锚点（102 分片）；构建 78,009 训 / 2,582 验洁净缓存并剥离 78,459 帧韩语 U+0348',
    verificationOutcome: '三向清浊短窗能量比 ROC-AUC 1.0000；清塞异常浊声拦截 124 处，U+0348 残留归零',
  },
  {
    stage: '阶段 3 · 上下文变体路由对齐精调',
    target: 'Vox2Align-Lite v2（新增训期 CCPALRouter）',
    upstreamDeps: '阶段 2 三向对立锚点集 + 洁净物理契约集（跨语种防泄漏黑名单去重）',
    objectiveAndMethod: '训期挂接上下文音位变体路由器，冻结 [81..86] 韩语紧音偏置为 -24.0，对真声清塞施以双筛选 KL 锚定，导出 80,591 条软重标注',
    verificationOutcome: '引导 82.07% / 自动 81.91%，TIMIT MAE 7.99 ms，韩语 U+0348 预测 0 帧，留出 15 人日语 /ɡ/→[ŋ] 迁移 0.5419',
  },
  {
    stage: '阶段 4A · 级联协同发音轨迹重标定',
    target: 'IPA2Tract-Lite（cond_108 + 混合构型库）',
    upstreamDeps: '阶段 1 声道与声源指导 + 阶段 3 软重标注（跳过非肺部及歌唱，geom_only 屏蔽声源梯度）',
    objectiveAndMethod: '20/13 独立通道归一化，引入单侧闭塞合页损失与中古汉语疑母 /ŋ-/ 词首软腭闭合惩罚，配套合并 U+0348 的洁净构型库',
    verificationOutcome: '第 1,000 步选定 val MAE33 0.06918，[ɡ] 均 p=0.9634，中古汉语疑母 [ŋa] 舌背面积 0.0294 cm²',
  },
  {
    stage: '阶段 4B · 多语长短音与韩语 AP 韵律精调',
    target: 'Text2Prosody-Lite（114D + 重音短语 AP 与音系词 pWord）',
    upstreamDeps: '仅吸收阶段 3 边界时长划分（禁止将声道几何特征逆传回文本前端）',
    objectiveAndMethod: '重置韩语 THLH 嵌入并按 4 分支正交上下文丢弃，重构 142,666 / 15,495 零泄漏双盲缓存（0 紧音，日语 HTS 音素序列动态规划匹配率 100.0%）',
    verificationOutcome: '第 4,000 步全 7 语种超越 Step-0 基线；韩语 AP 基频相关性由 0.5291 升至 0.5643（无标记盲态 0.5491）',
  },
  {
    stage: '阶段 5 · 跨域闭塞域不变声码器精调',
    target: 'Tract2Vox-Lite V5（Core 2.2 域不变闭塞精调版）',
    upstreamDeps: '阶段 1、阶段 3 与阶段 4A（65% 新版 Vox2Tract-Lite + 25% 教师 + 10% Core 1.0 学生在线混合输入）',
    objectiveAndMethod: '真声宿主闭塞拼接、验证闭塞段参考替换梯度阻断与 10 ms 短窗统一尺度低频抑噪（抑制 nlm 0–492 Hz 泄漏），结合 WavLM 感知监督与跨说话人迁移',
    verificationOutcome: '第 3,000 步全 9 轮指标达标，[ata] 由 0.026 提升至 0.8751，闭塞浊声降至 -32..-39 dB，5 曲闭环 PESQ 达 1.819',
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

/** 自研 7 项 M33 模型模块层级规模精确统计（直接测量于导出网络结构）。 */
export const MODEL_ARCHITECTURE_LAYERS: readonly ModelArchLayerRow[] = [
  {
    name: 'Vox2Tract-Lite',
    stage: '链路 A · 33D 反演',
    params: '12.04 M (12,039,874)',
    family: 'Conformer + ConvNeXt1D（无 WavLM / 无 RNN）',
    cnn: '28 层 Conv1d（含 2×ConvNeXt1D k=15）',
    rnn: '0（无 RNN）',
    attention: '8 层 ConformerBlock (d=224, h=4, k=31, MaskedGN=8)',
    linear: '54 层',
    highlight: '165D 声学 + 4D WideF0 周期特征驱动 8 层 Conformer（Core 2.2 改用掩码组归一化避免填充偏移），输出 33D 控制轨与 65 段口咽主声道截面积',
  },
  {
    name: 'Vox2Align-Lite v2',
    stage: '链路 A · 252 严式对齐',
    params: '19.29 M (19,292,325)',
    family: 'Conformer + ConvNeXt1D（无 RNN）',
    cnn: '34 层 Conv1d（含 2×ConvNeXt1D k=15）',
    rnn: '0（无 RNN）',
    attention: '10 层 ConformerBlock (d=256, h=4, k=31)',
    linear: '70 层',
    highlight: 'lang_emb(10) 与 6 路多任务头协同推理（Core 2.2 训期外挂 CCPALRouter 路由，推理图零新增开销，[81..86] 偏置冻结为 -24.0）',
  },
  {
    name: 'Tract2Vox-Lite',
    stage: '链路 C · 24 kHz 声码器',
    params: '22.75 M (22,752,951 ONNX / 22,754,871 PT)',
    family: 'ConformerHybridHNM24k（谐波复数 Vocos + 纯时域最小相位 FIR）',
    cnn: '25 层 Conv1d + 1 层 ConvTranspose1d (×2)',
    rnn: '0（无 RNN）',
    attention: '6 层 ConformerBlock (d=320, h=8, k=15) + 7 路 SpeakerFiLM + GlottisFiLM',
    linear: '56 层（含控制投影与谐波/相位/FIR 双流输出头）',
    highlight: 'GlottisNSF24kV5 物理激励 + 100 Hz 复数 Vocos 谐波流 + 纯时域因果最小相位 FIR 噪声流 (fir_len=384, -100 dB 静音)',
  },
  {
    name: 'Vox2Spk-Lite',
    stage: '声纹 · 跨发声态解耦',
    params: '4.60 M (4,595,072 ONNX / 4,600,960 PT)',
    family: 'ECAPA-TDNN（纯 CNN + 注意力统计池化，冻结沿用）',
    cnn: '25 层 Conv1d（C=512, 3×SE-Res2Block d=2/3/4）',
    rnn: '0（无 RNN）',
    attention: '0（ASP 注意力统计池化 1920→128→640）',
    linear: '1 层（1280→512 + BN + L2）',
    highlight: '逐句对数梅尔谱均值归一化保留共振峰比例，SubCenter-AAM 与 DPDFNet 双视角约束保持 EER 3.03% 与跨发声态分离边界 +0.5468',
  },
  {
    name: 'IPA2Tract-Lite',
    stage: '链路 B · 33D 协同发音',
    params: '11.11 M (11,112,097)',
    family: '残差 Conformer + BiGRU + Xu Yi qTA 解析基线',
    cnn: '18 层 Conv1d（Conformer 深度卷积）',
    rnn: '1 层 BiGRU (h=128×2)',
    attention: '6 层 ConformerBlock (d=256, h=4, k=15)',
    linear: '39 层',
    highlight: '108D 阶段条件融合三阶临界阻尼 qTA 基线并预测残差；Core 2.2 配套合并韩语 U+0348 的洁净混合构型库并施加词首 /ŋ-/ 闭塞约束',
  },
  {
    name: 'Text2Prosody-Lite',
    stage: '链路 B · 多语种韵律',
    params: '6.37 M (6,365,047)',
    family: 'Conformer + 残差 BiGRU',
    cnn: '18 层 Conv1d（Conformer 深度卷积）',
    rnn: '1 层 BiGRU (h=96×2)',
    attention: '6 层 ConformerBlock (d=192, h=4, k=7)',
    linear: '43 层',
    highlight: '114D 多源音系特征（含重音短语 AP 与长音 is_long 位），时长条件级联拼接后预测停顿与 3 点相对半音基频轮廓',
  },
  {
    name: 'Tract2Area-Proxy',
    stage: '物理约束 · 截面积代理',
    params: '1.51 M (1,512,632)',
    family: '残差 MLP（纯线性物理代理，冻结沿用）',
    cnn: '0',
    rnn: '0',
    attention: '0',
    linear: '13 层（in_proj + 5×ResMLP-384 + 双输出头）',
    highlight: '20 维 R21 声道控制量→6 区最小截面积（R²=0.99805）与 50 段口咽主声道截面积（cm²），ORT 前向 1.69 ms',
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

export interface M33ParamSpec {
  idx: number;
  code: string;
  group: '声道 20 维' | '声源 13 维' | '外置宽范围基频';
  min: string;
  max: string;
  neutral: string;
  unit: string;
  norm: string;
  meaning: string;
}

/** M33 33 维物理控制契约及外置宽范围基频参数表（保持旧版类型别名兼容外部引用）。 */
export type M27ParamSpec = M33ParamSpec;

export const M33_PARAMETER_SPECS: readonly M33ParamSpec[] = [
  // --- 0..19: 20 维原生 R21 声门上声道参数 ---
  { idx: 0, code: 'HX', group: '声道 20 维', min: '0.0', max: '1.0', neutral: '0.50', unit: 'ratio', norm: '线性 [-1,1]', meaning: '舌骨前后位移比例（调控喉咽前后拉伸）' },
  { idx: 1, code: 'HY', group: '声道 20 维', min: '-6.0', max: '-3.5', neutral: '-4.75', unit: 'cm', norm: '线性 [-1,1]', meaning: '舌骨垂直高度' },
  { idx: 2, code: 'JX', group: '声道 20 维', min: '-0.5', max: '0.0', neutral: '-0.10', unit: 'cm', norm: '线性 [-1,1]', meaning: '下颌水平前伸位移' },
  { idx: 3, code: 'JA', group: '声道 20 维', min: '-7.0', max: '0.0', neutral: '-2.50', unit: 'deg', norm: '线性 [-1,1]', meaning: '下颌开口角度（负值为张口下拉，对应 EMA 传感器 JAWy）' },
  { idx: 4, code: 'LP', group: '声道 20 维', min: '-1.0', max: '1.0', neutral: '0.00', unit: 'ratio', norm: '线性 [-1,1]', meaning: '唇前突与圆唇度（-1 展唇，+1 圆唇）' },
  { idx: 5, code: 'LD', group: '声道 20 维', min: '-2.0', max: '4.0', neutral: '0.90', unit: 'cm', norm: '线性 [-1,1]', meaning: '上下唇垂直间距（负值为双唇挤压闭合，对应 EMA LipAperture）' },
  { idx: 6, code: 'VS', group: '声道 20 维', min: '0.0', max: '1.0', neutral: '0.40', unit: 'ratio', norm: '线性 [-1,1]', meaning: '软腭形状参数（velum shape）' },
  { idx: 7, code: 'VO', group: '声道 20 维', min: '-0.1', max: '1.5', neutral: '-0.10', unit: 'ratio', norm: '线性 [-1,1]', meaning: '腭咽开口度（velic opening，> 0 时开启腭咽口形成鼻腔声学耦合）' },
  { idx: 8, code: 'TCX', group: '声道 20 维', min: '-3.0', max: '4.0', neutral: '0.10', unit: 'cm', norm: '线性 [-1,1]', meaning: '舌体中心前后坐标（前元音为正，后元音为负；主要决定舌背拱点前后位置，对应 EMA TDx）' },
  { idx: 9, code: 'TCY', group: '声道 20 维', min: '-3.0', max: '1.0', neutral: '-1.40', unit: 'cm', norm: '线性 [-1,1]', meaning: '舌体中心高低坐标（高元音为正，低元音为负；主要决定舌背在硬腭至软腭区的抬升高度，对应 EMA TDy）' },
  { idx: 10, code: 'TTX', group: '声道 20 维', min: '1.5', max: '7.5', neutral: '4.20', unit: 'cm', norm: '线性 [-1,1]', meaning: '舌尖前后坐标（齿音、齿龈音与卷舌音主要调音定位，对应 EMA TTx）' },
  { idx: 11, code: 'TTY', group: '声道 20 维', min: '-3.0', max: '2.5', neutral: '-1.00', unit: 'cm', norm: '线性 [-1,1]', meaning: '舌尖垂直高低坐标（对应 EMA TTy）' },
  { idx: 12, code: 'TBX', group: '声道 20 维', min: '-3.0', max: '6.5', neutral: '2.20', unit: 'cm', norm: '线性 [-1,1]', meaning: '舌叶（Tongue Blade）前后坐标（对应 EMA TBx）' },
  { idx: 13, code: 'TBY', group: '声道 20 维', min: '-3.0', max: '5.0', neutral: '0.00', unit: 'cm', norm: '线性 [-1,1]', meaning: '舌叶垂直高低坐标（对应 EMA TBy）' },
  { idx: 14, code: 'TS1', group: '声道 20 维', min: '0.0', max: '1.0', neutral: '0.20', unit: 'ratio', norm: '线性 [-1,1]', meaning: '舌后侧缘高度（调控边音侧通道与舌面纵沟）' },
  { idx: 15, code: 'TS2', group: '声道 20 维', min: '0.0', max: '1.0', neutral: '0.00', unit: 'ratio', norm: '线性 [-1,1]', meaning: '舌中侧缘高度' },
  { idx: 16, code: 'TS3', group: '声道 20 维', min: '-1.0', max: '1.0', neutral: '0.00', unit: 'ratio', norm: '线性 [-1,1]', meaning: '舌尖侧缘高度' },
  { idx: 17, code: 'TRX', group: '声道 20 维', min: '-4.0', max: '2.0', neutral: '-1.80', unit: 'cm', norm: '线性 [-1,1]', meaning: 'M33 独立舌根前后坐标（脱离自动耦合，精细调控咽化与舌根前伸/后缩 ATR/RTR）' },
  { idx: 18, code: 'TRY', group: '声道 20 维', min: '-6.0', max: '0.0', neutral: '-2.40', unit: 'cm', norm: '线性 [-1,1]', meaning: 'M33 独立舌根高低坐标（调节咽腔共鸣容积）' },
  { idx: 19, code: 'LH', group: '声道 20 维', min: '-1.0', max: '1.0', neutral: '0.00', unit: 'cm', norm: '线性 [-1,1]', meaning: 'M33 独立喉位高度（驱动高喉位嗓音 L̝ 与低喉位嗓音 L̞ 的声道长度与共振峰整体偏移）' },
  // --- 20..32: 13 维原生 G2019 声源参数 ---
  { idx: 20, code: 'PR', group: '声源 13 维', min: '0.0', max: '1600.0', neutral: '800.00', unit: 'Pa', norm: '线性 [-1,1]', meaning: '声门下压（UI 与适配器统一采用 Pa，仅在原生 VTL 边界换算为 dPa = 10 × Pa）' },
  { idx: 21, code: 'XB', group: '声源 13 维', min: '-0.05', max: '0.30', neutral: '0.05', unit: 'cm', norm: '线性 [-1,1]', meaning: '声带下缘静止位移（紧声取负值，气声与耳语取正值）' },
  { idx: 22, code: 'XT', group: '声源 13 维', min: '-0.05', max: '0.30', neutral: '0.05', unit: 'cm', norm: '线性 [-1,1]', meaning: '声带上缘静止位移（控制声门聚合与发散倾角）' },
  { idx: 23, code: 'CA', group: '声源 13 维', min: '-0.25', max: '0.25', neutral: '0.02', unit: 'cm²', norm: '线性 [-1,1]', meaning: '后声门裂隙面积（正值产生气声与耳语湍流；负值 [-0.25, 0) 表征预发声内收紧压裕量，用于紧喉与清塞持阻闭锁）' },
  { idx: 24, code: 'LAG', group: '声源 13 维', min: '0.0', max: '3.1415', neutral: '1.222', unit: 'rad', norm: '线性 [-1,1]', meaning: '声带上下缘黏膜波相位滞后' },
  { idx: 25, code: 'RA', group: '声源 13 维', min: '-1.0', max: '1.0', neutral: '1.00', unit: 'ratio', norm: '线性 [-1,1]', meaning: '相对周期振幅：VTL 原生物理声门在 RA ≤ 0 时停止周期振荡；V5 神经声门激励公式 ra_drive = clip((RA+0.25)/1.25, 0, 1)，仅当 RA ≤ -0.25 时周期谐波严格归零' },
  { idx: 26, code: 'FL', group: '声源 13 维', min: '0.0', max: '100.0', neutral: '20.00', unit: '%', norm: '线性 [-1,1]', meaning: '低频自然微颤（Flutter / F0 生理性缓慢波动）' },
  { idx: 27, code: 'DP', group: '声源 13 维', min: '0.0', max: '1.0', neutral: '0.00', unit: 'ratio', norm: '线性 [-1,1]', meaning: '周期倍增参数：原生 G2019 驱动奇偶周期交替 0.5× 次谐波；V5 激励层在 F0 > 160 Hz 时额外激活 1/3× 调制，并在 REG > 0.35、DP > 0.30 且 F0 > 180 Hz 时叠加约 44 Hz 假声嘎裂脉冲调制' },
  { idx: 28, code: 'SKEW', group: '声源 13 维', min: '-0.5', max: '0.5', neutral: '0.15', unit: 'ratio', norm: '线性 [-1,1]', meaning: '声门脉冲闭合偏度（正值闭合陡峭且高频谐波较强，负值脉冲趋向对称正弦化）' },
  { idx: 29, code: 'REG', group: '声源 13 维', min: '0.0', max: '1.0', neutral: '0.15', unit: 'ratio', norm: '线性 [-1,1]', meaning: '喉振动机制与声区参数（0 为 M1 胸声机制，高频谐波丰富；1 为 M2 假声机制，高频谐波滚降更陡）' },
  { idx: 30, code: 'ASP_G', group: '声源 13 维', min: '0.0', max: '1.0', neutral: '0.00', unit: 'ratio', norm: '线性 [-1,1]', meaning: '声门送气与气声宽带湍流噪声强度' },
  { idx: 31, code: 'ASP_TILT', group: '声源 13 维', min: '-1.0', max: '1.0', neutral: '0.00', unit: 'ratio', norm: '线性 [-1,1]', meaning: '气声噪声频谱倾斜（负值能量偏向低频且频谱倾斜更陡，正值高频湍流成分更强）' },
  { idx: 32, code: 'SHIM', group: '声源 13 维', min: '0.0', max: '100.0', neutral: '0.00', unit: '%', norm: '线性 [-1,1]', meaning: '正交随机周期振幅微扰（50 h 四象限正交数据专项解耦，实测对 DP 串扰为 0.0000）' },
  // --- 外置宽范围基频轨 ---
  { idx: 33, code: 'F0', group: '外置宽范围基频', min: '20.0', max: '1200.0 (分析) / 3200.0 (神经合成)', neutral: '130.0', unit: 'Hz', norm: '对数 ln(F0) 仿射 (40..600 → [-1,1]，平滑外延 20..1200)', meaning: '外置宽范围基频轨（分析前端支持 20–1200 Hz，VTL 2.4 原生声门保留 40–600 Hz，运行时神经声码通过反卷积与共振峰调谐外推至 3200 Hz）' },
] as const;

export interface Ipa32FeatureSpec {
  idx: number;
  key: string;
  group: '基础类别 (3)' | '调音部位 (10)' | '调音方式 (8)' | '嗓音与元音 (5)' | '严式扩展 (6)';
  range: string;
  examples: string;
  meaning: string;
}

/** 32 维严式 IPA 发音特征向量精确定义（对照 `kf_ipa_synth/phonetics.py`）。 */
export const IPA32_FEATURE_SPECS: readonly Ipa32FeatureSpec[] = [
  { idx: 0, key: 'is_sil', group: '基础类别 (3)', range: '0 / 1', examples: 'sil, pau', meaning: '静音或停顿边界标记' },
  { idx: 1, key: 'is_vowel', group: '基础类别 (3)', range: '0..1', examples: '[i, a, u, ə, ɹ̩, ɻ̍]', meaning: '元音与成音节响音（含以成音节近音表记的舌尖元音）标记' },
  { idx: 2, key: 'is_consonant', group: '基础类别 (3)', range: '0..1', examples: '[p, s, m, l, j(0.5), w(0.5)]', meaning: '辅音音段标记（半元音/近音 [j, ɰ, w, ɥ] 按连续滑音权重取 0.5）' },
  { idx: 3, key: 'place_labial', group: '调音部位 (10)', range: '0..1', examples: '[p, b, m, f, v, ʙ]', meaning: '双唇与唇齿调音部位（唇齿音 [f, v, ɱ, ʋ] 亦激活为 1.0）' },
  { idx: 4, key: 'place_labiodent', group: '调音部位 (10)', range: '0 / 1', examples: '[f, v, ɱ, ʋ]', meaning: '下唇贴合上齿的唇齿调音部位' },
  { idx: 5, key: 'place_coronal', group: '调音部位 (10)', range: '0..1', examples: '[t, s, n, l, ʃ]', meaning: '齿、齿龈、龈后与卷舌等舌冠调音部位' },
  { idx: 6, key: 'place_retroflex', group: '调音部位 (10)', range: '0..1', examples: '[ʈ, ʂ, ʐ, ɻ, ɚ, ʃ(0.6)]', meaning: '卷舌与儿化调音特征（龈后音同时取 0.6 过渡权重）' },
  { idx: 7, key: 'place_palatal', group: '调音部位 (10)', range: '0..1', examples: '[tɕ, ɕ, c, ɲ, j, ʃ(0.4)]', meaning: '龈腭与硬腭舌面抬升部位（龈后音同时取 0.4 过渡权重）' },
  { idx: 8, key: 'place_velar', group: '调音部位 (10)', range: '0..1', examples: '[k, ɡ, ŋ, x, ɫ, q(1.0)]', meaning: '软腭与软腭化次要调音部位（小舌音亦保留 1.0 层次邻近权重）' },
  { idx: 9, key: 'place_glottal', group: '调音部位 (10)', range: '0..1', examples: '[ʔ, h, ɦ]', meaning: '声门调音部位' },
  { idx: 10, key: 'manner_stop', group: '调音方式 (8)', range: '0..1', examples: '[p, t, k, ʔ] (塞擦 0.5)', meaning: '完全闭塞的塞音调音方式' },
  { idx: 11, key: 'manner_fric', group: '调音方式 (8)', range: '0..1', examples: '[f, s, ʃ, x, ɬ]', meaning: '窄缝湍流擦音调音方式' },
  { idx: 12, key: 'manner_affric', group: '调音方式 (8)', range: '0..1', examples: '[ts, tʃ, tʂ, tɕ]', meaning: '闭塞接续同部位摩擦的塞擦音调音方式' },
  { idx: 13, key: 'manner_nasal', group: '调音方式 (8)', range: '0..1', examples: '[m, n, ŋ, ã]', meaning: '鼻音与鼻化元音（腭咽通道开启）' },
  { idx: 14, key: 'manner_lateral', group: '调音方式 (8)', range: '0..1', examples: '[l, ɫ, ɭ, ʎ, ɬ, tˡ(0.5)]', meaning: '舌侧气流通道（边近音、边擦音与边除阻塞音 [tˡ/dˡ]=0.5）' },
  { idx: 15, key: 'manner_approx', group: '调音方式 (8)', range: '0..1', examples: '[ɹ, j, w, ʋ, ɰ]', meaning: '无湍流近音与半元音' },
  { idx: 16, key: 'manner_tap_trill', group: '调音方式 (8)', range: '0..1', examples: '[ɾ, ɽ, r, ʙ, ʀ, ʢ(0.7)]', meaning: '闪音、弹音与辅音颤音调音方式' },
  { idx: 17, key: 'voiced', group: '嗓音与元音 (5)', range: '0..1', examples: '[b, z, m, a] vs [p, s], [ə̥](0.2)', meaning: '声带清浊状态（响应清化 ◌̥ 与浊化 ◌̬ 附加符号）' },
  { idx: 18, key: 'aspirated', group: '嗓音与元音 (5)', range: '0 / 1', examples: '[pʰ, tʰ, kʰ, t͡ʃʰ]', meaning: '送气特征（驱动长嗓音起始时间 VOT 与送气阶段构型）' },
  { idx: 19, key: 'rounded', group: '嗓音与元音 (5)', range: '0..1', examples: '[u, o, y, ʃꟹ, tʷ]', meaning: '圆唇度、唇化 ◌ʷ 与开圆唇化 ◌ꟹ 次要调音' },
  { idx: 20, key: 'vowel_height', group: '嗓音与元音 (5)', range: '0..1', examples: '低 [a]=0 · 中 [ə]=0.5 · 高 [i, u]=1', meaning: '元音舌位高低连续坐标（响应舌位升高 ◌̝ 与降低 ◌̞）' },
  { idx: 21, key: 'vowel_backness', group: '嗓音与元音 (5)', range: '0..1', examples: '前 [i, a]=0 · 央 [ə]=0.5 · 后 [u, ɑ]=1', meaning: '元音舌位前后连续坐标（响应舌位前移 ◌̟ 与后移 ◌̠）' },
  { idx: 22, key: 'place_dental', group: '调音部位 (10)', range: '0..1', examples: '[θ, ð, t̪, d̪, n̪]', meaning: '严式扩展：区分齿音与齿龈音（含部分齿-齿龈过渡权重 0.5/0.8/1.0）' },
  { idx: 23, key: 'manner_sibilant', group: '调音方式 (8)', range: '0 / 1', examples: '[s, z, ʃ, ʂ, ɕ, ts]', meaning: '严式扩展：区分咝音（含咝擦音与咝塞擦音）与非咝擦音 [θ, f, ç]' },
  { idx: 24, key: 'place_uvular', group: '调音部位 (10)', range: '0 / 1', examples: '[q, ɢ, ɴ, ʀ, χ, ʁ]', meaning: '严式扩展：区分小舌音与软腭音' },
  { idx: 25, key: 'place_pharyngeal', group: '调音部位 (10)', range: '0..1', examples: '[ħ, ʕ, ʜ, ʢ, ʡ, tˤ]', meaning: '严式扩展：咽音、会厌音与咽化 ◌ˤ 次要调音（连续权重 0.35..1.0）' },
  { idx: 26, key: 'is_syllabic', group: '严式扩展 (6)', range: '0 / 1', examples: '[n̩, l̩, m̩, ɫ̩, ɹ̩, ɻ̍]', meaning: '成音节辅音标记（含以 [ɹ̩, ɻ̍] 表记的舌尖元音）' },
  { idx: 27, key: 'is_unreleased', group: '严式扩展 (6)', range: '0 / 1', examples: '[p̚, t̚, k̚, b̚, d̚, ɡ̚]', meaning: '无闻除阻（唯闭音）标记，含汉语方言入声塞音韵尾' },
  { idx: 28, key: 'phonation_breathy', group: '严式扩展 (6)', range: '0..1', examples: '[ɦ, h(0.6), bʱ, dʱ, ɡʱ, a̤]', meaning: '音段级气声发声态（含气声浊擦音、[h]、浊送气塞音及气声化元音）' },
  { idx: 29, key: 'phonation_creaky', group: '严式扩展 (6)', range: '0..1', examples: '[ʔ, ʡ, ˀ(0.70), a̰, ɤ̰, ɹ̩̰]', meaning: '音段级嘎裂声与喉塞音特征（含喉塞音、声门化 ˀ 与嘎裂化音段；32D 下 U+0348 曾占 0.35）' },
  { idx: 30, key: 'airstream_glottalic', group: '严式扩展 (6)', range: '-1 / 0 / +1', examples: '内爆 [ɓ, ɗ, ɠ]=-1 · 喷音 [pʼ, tʼ]=+1', meaning: '声门气流机制特征编码（仅限符号与分类层，VTL 2.4 物理求解器限定于肺部呼气气流）' },
  { idx: 31, key: 'airstream_velaric', group: '严式扩展 (6)', range: '0 / 1', examples: '[ʘ, ǀ, ǃ, ǂ, ǁ]', meaning: '软腭吸气气流机制特征编码（搭嘴音，亦称啧音，不参与当前纯肺部物理建模）' },
];

export interface Ipa35ExtensionSpec {
  idx: number;
  key: string;
  range: string;
  examples: string;
  purpose: string;
}

/** Core 2.2 训练期无特征重叠 35 维 IPA 扩展特征（`PHON_FEAT_NAMES_35`，消除 32 维空间标签重叠）。 */
export const IPA35_TRAINING_EXTENSION_SPECS: readonly Ipa35ExtensionSpec[] = [
  { idx: 32, key: 'phonation_stiff', range: '0..1', examples: '[p͈, t͈, k͈]（剥离 U+0348 前原标记）', purpose: '将喉部紧喉张力与嘎裂声（idx 29）完全解耦，并在韩语标音归并后维持标签统计洁净' },
  { idx: 33, key: 'manner_trill', range: '0 / 1', examples: '[ʙ, r, ʀ, r̥, ʙ̥, ʀ̥]', purpose: '从闪音/弹音（idx 16）中独立出周期颤音特征，防止连读闪音误触发颤音动力学' },
  { idx: 34, key: 'is_lenis_devoiced', range: '0..1', examples: '词首或清化松音 [b̥, d̥, ɡ̥]', purpose: '区分音系上带清化附加符的浊/松塞音与固有纯清不送气塞音，避免清塞音误转浊音' },
] as const;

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
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite',
    notes: '基于 R21 20 维声道与 G2019 13 维声源实时求解；M33 清洗阶段移除 83 个全坏分片及 25,076 条（14.01 h）VENT!=0 伪影样本，保证无室带（假声带）振动污染',
    sources: LOCAL_VTL_SYNTH_SOURCES,
    sourceNote: '由开源物理引擎 VocalTractLab 2.4 本地离线合成生成',
  },
  {
    name: 'VocalTractLab 2.4 G2019 SHIM × DP 正交及宽范围基频物理合成库',
    category: '本地物理合成',
    scale: '1,734 分片（55,488 条四象限正交及极高/极低基频物理样本）',
    durationOrSpk: '50.045 小时（SHIM 5–80% / 中低 DP / 四象限交叉 / 20–46 Hz 与 540–1160 Hz）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite / 闭环重合成增广池（33,000 条）',
    notes: '基于独立隔离原生声学引擎构建四象限 SHIM × DP 正交组，测试集测得 SHIM40 对 DP 的串扰为 0.0000（四舍五入至四位小数）；宽音域子集直接覆盖极低嘎裂与高音区',
    sources: LOCAL_VTL_SYNTH_SOURCES,
    sourceNote: '由开源物理引擎 VocalTractLab 2.4（扩展 M33 引擎）本地离线合成生成',
  },
  {
    name: 'VocalTractLab 2.4 G2025 多发声态掩码回放物理语料库',
    category: '本地物理合成',
    scale: '3,411 分片（170,550 条多发声态物理样本）',
    durationOrSpk: '179.89 小时（通过维度掩码重放基础 17 维声道 + PR + LH=0 + DP=0）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite / 跨代通用 18 维对齐评测',
    notes: '与前两项物理合成库汇总构成 464.45 h M33 物理合成主池（共 14,859 分片），提供 7 种典型发声态与句内动态渐变先验',
    sources: LOCAL_VTL_SYNTH_SOURCES,
    sourceNote: '由开源物理引擎 VocalTractLab 2.4 本地离线合成生成',
  },
  {
    name: 'VocalTractLab 2.4 纯肺部呼气严式 IPA 与 12 类辅音颤音物理合成集',
    category: '本地物理合成',
    scale: '训 7.47 h / 验 0.53 h（含 2,400 条物理颤音锚点）',
    durationOrSpk: '8.00 小时（221 个纯肺部呼气音标预设 + 18.0–23.5 Hz 无混叠 200 Hz 周期辅音颤音）',
    usedBy: 'Vox2Tract-Lite / IPA2Tract-Lite / Tract2Area-Proxy / Tract2Vox-Lite',
    notes: '专项覆盖 6 个调音部位 × 清浊对立共 12 类辅音颤音（[ʙ, ʙ̥, r̼, r̼̊, r̪, r̪̊, r, r̥, r̠, r̠̊, ʀ, ʀ̥]）与强收窄构型，每 7 步向 IPA2Tract-Lite 注入物理颤音约束',
    sources: LOCAL_VTL_SYNTH_SOURCES,
    sourceNote: '由开源物理引擎 VocalTractLab 2.4 本地离线合成生成',
  },
  {
    name: 'VocalTractLab 2.4 R21 百万构型声道截面积解析计算集',
    category: '本地物理合成',
    scale: '训 1,000,000 构型 / 验 30,000 构型（--n-val 30000 实测）',
    durationOrSpk: '48% M33 轨迹 + 16% 颤音收窄构型 + 20% 局域收窄高斯扰动 + 16% 参数盒均匀采样',
    usedBy: 'Tract2Area-Proxy',
    notes: '12 进程直调 R21 只读几何接口计算 6 个声道收窄区（口腔主声道、唇部、舌冠、舌背、咽腔、腭咽口）最小截面积与 50 段口咽主声道截面积函数',
    sources: LOCAL_VTL_SYNTH_SOURCES,
    sourceNote: '由开源物理引擎 VocalTractLab 2.4 本地离线计算',
  },

  // --- 2. 开源朗读语料 (8) ---
  {
    name: 'AISHELL-3（Multi-speaker Mandarin TTS Corpus · OpenSLR 93）',
    category: '开源朗读语料',
    scale: '原始切分 174 训（74,328 条）/ 44 测（13,707 条）→ 对齐增补 +7,053 条（+7.22 h）· 协同发音 6,557/6,778 · 韵律 22,199 训',
    durationOrSpk: '44.1 kHz 源（14 名留出验证说话人零交集；离线大池早期归档标注 68,614 条 / 59.61 h）',
    usedBy: '全部 6 项语音训练模型',
    notes: 'Apache-2.0；严式对齐与协同发音采用 8 项声学质量筛选并保留至多 0.60 s 真实首尾静音以防边界误截',
    sources: [
      { label: 'AISHELL-3 (OpenSLR 93)', url: 'https://www.openslr.org/93/' },
      { label: 'Interspeech 2021', url: 'https://www.isca-archive.org/interspeech_2021/shi21c_interspeech.html' },
      { label: 'DOI', url: 'https://doi.org/10.21437/Interspeech.2021-755' },
    ],
  },
  {
    name: 'KeSpeech（Phase 2 Clean Subset · 普通话及八大方言洁净朗读）',
    category: '开源朗读语料',
    scale: '原始 Phase 2 Clean 92,921 条（12,450 人）→ 质量筛选 81,776 训（129.18 h）/ dev 4,561 / test 4,361',
    durationOrSpk: '16 kHz 单声道 PCM16 · blake2b(speaker)%20 说话人哈希隔离（主池离线汇总标注 82,102 条 / 106.29 h）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite / Vox2Spk-Lite（取约 600 名高 SNR 说话人；不进入对齐与韵律池）',
    notes: '非商业研究许可；核查建库审计确认实训来源为 Phase 2 洁净环境子集（Clean Subset），满足无削波、低底噪 ≤0.0022 与 P80 信噪比 ≥32×',
    sources: [
      { label: 'KeSpeech (GitHub)', url: 'https://github.com/tzyll/KeSpeech' },
      { label: 'NeurIPS 2021 论文', url: 'https://datasets-benchmarks-proceedings.neurips.cc/paper_files/paper/2021/hash/0336dcbab05b9d5ad24f4333c7658a0e-Abstract-round2.html' },
      { label: '数据许可', url: 'https://github.com/tzyll/KeSpeech/blob/main/dataset_license.md' },
    ],
  },
  {
    name: 'LibriSpeech ASR Corpus（train-clean-100 & train-clean-360）',
    category: '开源朗读语料',
    scale: '原始 clean-100（251 人）+ clean-360（921 人）→ 协同发音筛选 4,136/5,064 · 韵律 32,091 训',
    durationOrSpk: '16 kHz FLAC（dev-* 与 test-* 集完全隔离；主池离线汇总标注 108,505 条 / 196.60 h）',
    usedBy: '全部 6 项语音训练模型',
    notes: 'CC BY 4.0（OpenSLR 12）；英语多说话人主力基座，严式对齐与协同发音采用二阶声学质量筛选子集（保留率 81.7%）并纳入英语词中闪音化上下文样本',
    sources: [
      { label: 'LibriSpeech (OpenSLR 12)', url: 'https://www.openslr.org/12/' },
      { label: 'ICASSP 2015 DOI', url: 'https://doi.org/10.1109/ICASSP.2015.7178964' },
    ],
  },
  {
    name: 'JSUT Corpus（Tokyo Japanese Speech Corpus, ver. 1.1）',
    category: '开源朗读语料',
    scale: '原始 5,000 句东京日语朗读 → 长句切分后协同发音保留 5,509 条',
    durationOrSpk: '48 kHz 录音室单女声（主池离线汇总标注 9.91 h；在 Core 2.2 跨库切分中核验与 JVS 重名 0 处）',
    usedBy: '全部 6 项语音训练模型',
    notes: 'CC BY-SA 4.0；结合 SwiftF0 校核日语清化元音（[i̥, ɯ̥̈ᵝ]）、鼻音同化及无闻除阻（[p̚, t̚, k̚]），并与 JVS 联合提供东京日语 HTS 高低重音标注',
    sources: [
      { label: 'JSUT 官网', url: 'https://sites.google.com/site/shinnosuketakamichi/publication/jsut' },
      { label: 'arXiv 论文', url: 'https://arxiv.org/abs/1711.00354' },
    ],
  },
  {
    name: 'JVS Corpus（Japanese Versatile Speech Corpus, ver. 1）',
    category: '开源朗读语料',
    scale: '100 名专业声优（jvs001..085 训 / jvs086..100 严格保留验证；协同发音 16,577 条；1,695 条假声/耳语入稀有集）',
    durationOrSpk: '24 kHz 原生采样（含常态、耳语与假声子集；与 JSUT 合计 24,471 句进韵律池，主池离线标注 20.74 h）',
    usedBy: '全部 6 项语音训练模型 + 24 kHz 未见说话人声码器验证集（120 条）及留出 15 人词中 /ɡ/ 变体评测',
    notes: '学术与非商业研究许可；剔除日语时界异常清单 7 条文件，17,734 份原生 HTS 全上下文音系标注匹配率 100.0%，留出 jvs086..100 不进入任何训练',
    sources: [
      { label: 'JVS 官网', url: 'https://sites.google.com/site/shinnosuketakamichi/research-topics/jvs_corpus' },
      { label: 'arXiv 论文', url: 'https://arxiv.org/abs/1908.06248' },
    ],
  },
  {
    name: 'Arabic Speech Corpus（Modern Standard Arabic Studio）',
    category: '开源朗读语料',
    scale: '对齐训 3.753 h / 验 0.272 h · 协同发音 2,450 条 · 韵律 2,809 训',
    durationOrSpk: '48 kHz 单男声录音室语音（官方 test 子集隔离；主池离线标注 4.06 h，2× 表现力加权）',
    usedBy: '全部 6 项语音训练模型',
    notes: '南安普顿大学学术许可；提供咽化辅音（[tˤ, dˤ, sˤ, ðˤ]）及音位长短音对立（is_long 特征位）监督，显著改善阿拉伯语长短元音时长分布',
    sources: [
      { label: 'Arabic Speech Corpus', url: 'http://en.arabicspeechcorpus.com/' },
    ],
  },
  {
    name: 'Persian Speech Corpus（Tehran Persian Studio）',
    category: '开源朗读语料',
    scale: '对齐训 2.109 h / 验 0.133 h · 协同发音 1,954 条 · 韵律 1,940 训',
    durationOrSpk: '22.05 kHz 单说话人（末尾 30 句严格保留验证；主池离线标注 2.08 h，2× 加权）',
    usedBy: '全部 6 项语音训练模型',
    notes: 'CC BY-NC-SA 4.0；涵盖波斯语送气塞音（[pʰ, tʰ, kʰ, cʰ]）、浊硬腭塞音 [ɟ]、小舌浊擦/颤音变体及元音长短对立',
    sources: [
      { label: 'Persian Speech Corpus', url: 'http://www.persianspeechcorpus.com/' },
    ],
  },
  {
    name: 'DoReCo（Language Documentation Reference Corpus, v1.2 / v2.0）',
    category: '开源朗读语料',
    scale: '严格筛入 18 个纯肺部呼气气流语种（10% 未见语种保留验证）· 协同发音 5,800 条',
    durationOrSpk: '44.1 / 48 kHz 田野独白与叙事（357/357 X-SAMPA→严式 IPA 零回退映射；主池离线标注 6.10 h，2× 加权）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite / Vox2Spk-Lite（仅独白）/ Vox2Align-Lite v2 / Text2Prosody-Lite（无 F0 损失）/ IPA2Tract-Lite',
    notes: 'CC BY 4.0 / CC BY-NC-SA 4.0（随分库）；严格剔除含非肺部气流音段（搭嘴音、喷音、内爆音）语种与双人对话',
    sources: [
      { label: 'DoReCo (Huma-Num)', url: 'https://doreco.huma-num.fr/' },
    ],
  },

  // --- 3. 受限授权语料 (4) ---
  {
    name: 'VoxAngeles（Allophonic Multilingual Speech Corpus · 27 个纯肺部 Tier-A 分包）',
    category: '受限授权语料',
    scale: '生产池仅保留 27 个纯肺部 Tier-A 分包（剔除 15 个非肺部分包与 6 个标音冲突分包）；协同发音保留 994 条',
    durationOrSpk: '16 kHz（与 DoReCo 共同构成跨语种 19.460 h 对齐池与 14,000 句韵律分桶；10% 未见分包保留验证）',
    usedBy: 'Vox2Align-Lite v2 / Text2Prosody-Lite（仅时长与停顿损失）/ IPA2Tract-Lite（994 条）',
    notes: 'arXiv:2403.19509；须与早期词表扫描时的 95 语种统计区分，严式记音全流程仅纳入高质量纯肺部 Tier-A 子集',
    sources: [
      { label: 'VoxAngeles (GitHub)', url: 'https://github.com/pacscilab/voxangeles' },
      { label: 'arXiv:2403.19509', url: 'https://arxiv.org/abs/2403.19509' },
    ],
  },
  {
    name: 'Seoul Corpus（The Korean Corpus of Spontaneous Speech · OpenSLR 113）',
    category: '受限授权语料',
    scale: '40 名韩语自发语音说话人（s01..s36 训 / s37..s40 严格验证）；对齐 23.721 h · 韵律 36,000 训 · 协同发音 14,350',
    durationOrSpk: '16 kHz FLAC（40,754 条韵律句；主池离线汇总标注裁剪切片 3.31 h）',
    usedBy: 'Vox2Align-Lite v2 / Text2Prosody-Lite / IPA2Tract-Lite / Vox2Tract-Lite / Tract2Vox-Lite / Vox2Spk-Lite',
    notes: 'OpenSLR 113 学术条款；在声道物理与对齐韵律流程严格隔离 s37..s40（例外说明：冻结沿用的 Vox2Spk-v3.1 脚本曾全量读取 40 人）；Core 2.2 对本库剥离 U+0348 并改由 pWord/AP 韵律建模',
    sources: [
      { label: 'Seoul Corpus (OpenSLR 113)', url: 'https://www.openslr.org/113/' },
      { label: 'KCI 论文', url: 'http://dspace.kci.go.kr/handle/kci/164209' },
    ],
  },
  {
    name: 'TIMIT Acoustic-Phonetic Continuous Speech Corpus（LDC93S1）',
    category: '受限授权语料',
    scale: '官方 4,620 训 / 1,680 测（协同发音保留 4,966 条；固定 350 条未见测试句作边界精度基准，test 说话人与训练集零重叠）',
    durationOrSpk: '16 kHz · 630 名美式英语说话人（含人工精标持阻段 *cl 与闪音、鼻除阻等音位变体）',
    usedBy: 'Vox2Align-Lite v2 / Text2Prosody-Lite / IPA2Tract-Lite（不进入声纹编码器与声码器主池）',
    notes: 'LDC 非开源学术许可：音频原件、词典与标注文件不进入 Git 仓库或任何安装包分发；Core 2.2 再次核验训练池与 test 说话人交集为空',
    sources: [
      { label: 'TIMIT (LDC93S1)', url: 'https://catalog.ldc.upenn.edu/LDC93S1' },
      { label: 'DOI', url: 'https://doi.org/10.35111/17gk-bn40' },
    ],
  },
  {
    name: 'Ainu Folklore Audio Corpus（阿伊努语口传叙事语料 · 早期声纹子集）',
    category: '受限授权语料',
    scale: '2 名说话人（每人上限采样 16 条）',
    durationOrSpk: '16 kHz 口传故事录音（本地多语资料库子集，仅加载于冻结沿用的 Vox2Spk-v3.1）',
    usedBy: 'Vox2Spk-Lite（v3.1 冻结生产权重专属，不进入其余 6 项模型与任何 Core 2.2 微调池）',
    notes: '核查历史声纹训练脚本证实其曾参与 v3.1 权重训练，为完整披露语料边界而单列于此',
    sourceNote: '来自本地受限多语口传语音存档（Ainu_Folklore），不随开源仓库或安装包分发',
  },

  // --- 4. 研究情感/表现语料 (6) ---
  {
    name: 'ESD（Emotional Speech Dataset · 10 中 + 10 英）',
    category: '研究情感/表现语料',
    scale: '20 名说话人（中 10 / 英 10）× 5 种情绪（主池离线归档标注 33,520 条）',
    durationOrSpk: '16 kHz（主池离线标注 25.03 h）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite（16 kHz 轨道）/ Vox2Spk-Lite（不进入对齐与韵律池）',
    notes: '非商业学术研究许可；提供跨情绪条件下喉部紧缩与基频剧烈起伏的表现性发声真实语音样本',
    sources: [
      { label: 'ESD (GitHub)', url: 'https://github.com/HLTSingapore/Emotional-Speech-Data' },
      { label: 'Speech Comm 2022 DOI', url: 'https://doi.org/10.1016/j.specom.2021.11.006' },
    ],
  },
  {
    name: 'Expresso（Discrete Expressive Speech Benchmark · Meta AI）',
    category: '研究情感/表现语料',
    scale: '北美英语 4 名说话人（ex01..ex04）· 含 1,396 条自然耳语 · 协同发音 7,067/7,609（92.9%）；Core 2.2 隔离 ex04',
    durationOrSpk: '48 kHz 原录（重采样 16 kHz 入库并 2× 表现力加权；主池离线标注 9,385 条 / 10.67 h）',
    usedBy: '全部 6 项语音训练模型（Core 2.2 对齐/韵律/协同发音严格屏蔽 ex04 说话人，避免跨集重名混淆）',
    notes: 'CC BY-NC 4.0；1,396 条耳语样本按说话人常态嗓音质心（default centroid）配对监督跨发声态合成',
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
    durationOrSpk: '16 kHz 中文多情绪独白朗读',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite / Vox2Spk-Lite',
    notes: 'Apache-2.0；经说话人编号正则校验并满足时长 ≥1.0 s、RMS ≥0.008 与无削波（peak < 0.995）后纳入训练',
    sources: [
      { label: 'Hugging Face', url: 'https://huggingface.co/datasets/ATH-MaaS/CSEMOTIONS' },
    ],
  },
  {
    name: 'EmoV-DB（Emotional Voices Database · OpenSLR 115）',
    category: '研究情感/表现语料',
    scale: '4 名英语说话人（bea / jenie / josh / sam）× 5 种情绪',
    durationOrSpk: '16 kHz 英语情感语音',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite / Vox2Spk-Lite',
    notes: 'OpenSLR 115 / CC BY-SA 4.0；增强低沉、紧绷与低能量发声态覆盖',
    sources: [
      { label: 'EmoV-DB (OpenSLR 115)', url: 'https://www.openslr.org/115/' },
      { label: 'arXiv 论文', url: 'https://arxiv.org/abs/1806.09514' },
    ],
  },
  {
    name: 'RAVDESS（Ryerson Audio-Visual Database of Emotional Speech and Song · 朗读子集）',
    category: '研究情感/表现语料',
    scale: '24 名专业演员（a01..a24）情绪朗读子集',
    durationOrSpk: '48 kHz 降采样至 16 kHz',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite / Vox2Spk-Lite',
    notes: 'CC BY-NC-SA 4.0（Zenodo 1188976）；仅使用纯独白语音轨并经无削波与响度校验',
    sources: [
      { label: 'RAVDESS (Zenodo)', url: 'https://zenodo.org/records/1188976' },
      { label: 'PLoS ONE DOI', url: 'https://doi.org/10.1371/journal.pone.0196391' },
    ],
  },
  {
    name: 'Jingju a Cappella Singing Dataset（Part 1 / Part 2 / Part 3）',
    category: '研究情感/表现语料',
    scale: 'Part 1 / 2 / 3（京剧无伴奏清唱；Part 2 含 11 名核验独唱者）',
    durationOrSpk: '44.1 kHz → 16 kHz（3× 表现力加权；剔除 __s00.wav 伴奏片段）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite / Vox2Spk-v3.1（仅 Part 2 11 名独唱者）',
    notes: 'CC BY-NC 4.0（CompMusic）；高喉位与假声唱段改善高基频控制，Part 1/3 无单人标签不进声纹配对',
    sources: [
      { label: 'Part 1 (Zenodo 1323561)', url: 'https://zenodo.org/records/1323561' },
      { label: 'Part 2 (Zenodo 1421692)', url: 'https://zenodo.org/records/1421692' },
      { label: 'Part 3 (Zenodo 1286350)', url: 'https://zenodo.org/records/1286350' },
    ],
  },

  // --- 5. 研究歌唱/特殊发声 (8) ---
  {
    name: 'UCLA Phonetics Lab Voice Quality / EGG Corpus（非保留说话人训练子集）',
    category: '研究歌唱/特殊发声',
    scale: '107 名非保留说话人进声纹编码 · 3,595 条紧裁剪元音进对齐与协同发音 · ~1,200 条进 24 kHz 稀有发声态集',
    durationOrSpk: '22.05 / 44.1 kHz → 24 kHz / 16 kHz（不进入句级韵律训练；12 名盲测保留说话人在全流程中严格隔离）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite / Vox2Spk-Lite / Vox2Align-Lite v2 / IPA2Tract-Lite',
    notes: 'UCLA Phonetics Lab 学术用途；提供自然气声、嘎裂声、紧声等发声态最小对立材料',
    sources: [
      { label: 'UCLA Voice Quality Project', url: 'http://www.phonetics.ucla.edu/voiceproject/voice.html' },
    ],
  },
  {
    name: 'GTSinger（Global Multi-Technique Singing Corpus）',
    category: '研究歌唱/特殊发声',
    scale: '中英双语多唱法子集（主池离线归档标注 21,987 条）',
    durationOrSpk: '48 kHz 降采样至 24 kHz（主池离线标注 37.98 h；Vox2Spk 取 5 名代表歌手）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite / Vox2Spk-Lite（严式对齐、韵律与协同发音零混入）',
    notes: 'CC BY-NC-SA 4.0（NeurIPS 2024）；涵盖混声、气声、假声、咽音与滑音，拓宽声道与声源高频动态范围',
    sources: [
      { label: 'GTSinger (GitHub)', url: 'https://github.com/GTSinger/GTSinger' },
      { label: 'NeurIPS 2024 论文', url: 'https://proceedings.neurips.cc/paper_files/paper/2024/hash/023d2c1a17cf35b11a0cbb43a0677c91-Abstract-Datasets_and_Benchmarks_Track.html' },
    ],
  },
  {
    name: 'M4Singer（Multi-Style Multi-Singer Mandarin Singing Corpus）',
    category: '研究歌唱/特殊发声',
    scale: '20 名中文歌手（与 Opencpop 离线合计标注 24,274 条）',
    durationOrSpk: '48 kHz → 24 kHz（与 Opencpop 离线合计标注 29.02 h；严式对齐与韵律池零混入）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite / Vox2Spk-Lite',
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
    scale: '1 名流行女声（与 M4Singer 并入 24 kHz 歌声音源轨道）',
    durationOrSpk: '48 kHz → 24 kHz（遵循 CC BY-NC-ND 4.0 条款，不随开源仓库或桌面安装包分发原始或衍生音频）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite / Vox2Spk-Lite（严式对齐、韵律与协同发音零混入）',
    notes: '仅用于本地离线声学特征与物理重建监督参考，不对外分发衍生音频片段',
    sources: [
      { label: 'Opencpop 官网', url: 'https://wenet-e2e.github.io/opencpop/' },
      { label: 'Interspeech 2022 论文', url: 'https://www.isca-archive.org/interspeech_2022/wang22b_interspeech.html' },
      { label: 'Interspeech 2022 DOI', url: 'https://doi.org/10.21437/Interspeech.2022-48' },
    ],
  },
  {
    name: 'VocalSet（Singing Voice Techniques Dataset · ISMIR 2018）',
    category: '研究歌唱/特殊发声',
    scale: '20 名英语专业歌手（11 女 / 9 男）多种发声技巧（主池离线标注 4,802 条）',
    durationOrSpk: '44.1 kHz → 16 kHz（主池离线标注 6.79 h，2× 加权）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite / Vox2Spk-Lite（严式对齐与韵律池零混入）',
    notes: 'CC BY 4.0（Zenodo 1442513）；涵盖歌唱颤音（vibrato，区分于辅音颤音 trill）、气声唱、vocal fry、强声（belt）与双唇颤音等技巧',
    sources: [
      { label: 'VocalSet (Zenodo)', url: 'https://zenodo.org/records/1442513' },
      { label: 'ISMIR 2018 DOI', url: 'https://doi.org/10.5281/zenodo.1492453' },
    ],
  },
  {
    name: 'Overtone Focusing in Biphonic Tuvan Throat Singing（Zenodo 4966580 / eLife 2020）',
    category: '研究歌唱/特殊发声',
    scale: '图瓦呼麦双音泛音唱法（主池离线标注 84 条 / 0.12 h）',
    durationOrSpk: '16 kHz 泛音唱法子集（8× 重采样加权，声纹训练中标为不配对样本）',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite（不进入声纹编码、严式对齐与韵律模型）',
    notes: 'CC BY 4.0（Zenodo 4966580 / eLife 2020）；强化极低基频次谐波与尖锐共振峰调制表达，严守对齐链路零污染',
    sources: [
      { label: 'Tuvan Khoomei (Zenodo 4966580)', url: 'https://zenodo.org/records/4966580' },
      { label: 'eLife 2020 DOI', url: 'https://doi.org/10.7554/eLife.50476' },
    ],
  },
  {
    name: 'Harmonic Frontier Audio Vocal Primitives Previews',
    category: '研究歌唱/特殊发声',
    scale: '19 组多发声态基础发声样本预览集（121 条 / 0.18 h）',
    durationOrSpk: '16 kHz 次谐波嘎裂、泛音、紧声、气声与吸气发声预览片段',
    usedBy: 'Vox2Tract-Lite / Tract2Vox-Lite（辅助扩展声门发声类型覆盖；不入声纹与严式对齐池）',
    notes: 'CC BY-NC 4.0（Hugging Face）；扩展罕见声门发声类型样本边界',
    sources: [
      { label: 'Harmonic Frontier Audio (Hugging Face)', url: 'https://huggingface.co/Harmonic-Frontier-Audio' },
    ],
  },
  {
    name: '作者实验室自录跨发声态麦克风洁净子集与普通话四声单字/严式韵母录音语料',
    category: '研究歌唱/特殊发声',
    scale: '跨发声态左声道单麦 832 条（剔除 145 削波）· 普通话单字四声 1,800 串接（入声码器）/ 14,925（入韵律）/ 3,987+6,120（入协同发音）',
    durationOrSpk: '44.1 / 24 / 16 kHz 自建录音室 30 人四声对比与同韵母对立（78% 上声/去声嘎裂 + 22% 阴平/阳平常态嗓音）',
    usedBy: 'Tract2Vox-Lite / Vox2Align-Lite v2 / Text2Prosody-Lite / IPA2Tract-Lite（跨发声态独白严格排除出声纹编码）',
    notes: '仅提取左声道麦克风（消除 EGG 串音）且削波率 ≤0.05%，与 Expresso、JVS、UCLA 共同构成 9,323 条（7.92 h）24 kHz 稀有发声态训练池',
    sourceNote: '作者实验室内部语音学自录研究存档，不公开分发原始录音；仅随同静态模型参数进入训练闭环',
  },

  // --- 6. 独立盲测/自录评测 (3) ---
  {
    name: 'UCLA-EGG Phonation Benchmark（7 语种 12 名保留说话人盲测集）',
    category: '独立盲测/自录评测',
    scale: '由 1,083 对音频+EGG 筛出 161 条盲测切片（常态嗓音 60 + 嘎裂 DP 60 + 发声对立 41 · 10,048 帧）',
    durationOrSpk: '200.96 秒（严格覆盖僰语/绿春哈尼语/彝语/普通话/苗语/古吉拉特语/萨波特克语 12 名训练禁用说话人）',
    usedBy: 'Vox2Tract-Lite 独立生理与发声态盲测（零训练泄漏）',
    notes: '注意其中的 Bo 经 UCLA 田野档案核定为藏缅语族彝语支僰语（并非藏语）；全仓库所有训练集均强制剔除该 12 名保留说话人，严防泄漏',
    sources: [
      { label: 'UCLA Voice Quality / EGG Corpus', url: 'http://www.phonetics.ucla.edu/voiceproject/voice.html' },
    ],
  },
  {
    name: 'USC-TIMIT Multimodal EMA Database（电磁发音仪 8 通道盲测集）',
    category: '独立盲测/自录评测',
    scale: '32 份多句 .mat 文件（4 名说话人 f1/f5/m1/m3 各 8 份 · 35,725 帧 / 18,837 语音帧）',
    durationOrSpk: '714.50 秒（100.08 Hz EMA 表面传感器轨迹重采样至 50 Hz 评估 8 条舌唇颌运动轨迹）',
    usedBy: 'Vox2Tract-Lite 客观运动学皮尔逊相关系数（PCC）及 9-DOF 说话人标定盲测（0% 参与训练）',
    notes: '同步对比 JAWy↔JA、LipAperture↔LD、TDx/y↔TCX/Y、TBx/y↔TBX/Y、TTx/y↔TTX/Y 生理传感点轨迹，其中 TD 为舌背传感器，映射 VTL 舌体中心参数 TC',
    sources: [
      { label: 'USC-TIMIT 官网', url: 'https://sail.usc.edu/span/usc-timit/' },
      { label: 'JASA 2014 DOI', url: 'https://doi.org/10.1121/1.4890284' },
    ],
  },
  {
    name: '自录 236 条标准国际音标与 VoQS 发声态声学参考实录库',
    category: '独立盲测/自录评测',
    scale: '236 条录音室标准实录（212 条纯肺部呼气 IPA 最小对立 + 23 条 VoQS 发声态对照 + 1 条扩展；含 266 份标注 TextGrid）',
    durationOrSpk: '213 条 IPA 实录及 9 条真人 EGG VoQS 在 Core 2.2 盲测中执行零泄漏独立评测（已从 Core 2.2 韵律池剔除 225 条参考条目）',
    usedBy: '独立闭环盲测评测与软件内置 192 kbps MP3 示例音频基准',
    notes: '本参考库为纯声学录音与手工标注边界（不含同步 EMA/rtMRI 物理传感信号），不随安装包分发原始可重混素材',
    sources: [
      { label: 'PhoneticToolbox 参考库', url: 'https://www.phonetictoolbox.com/' },
      { label: 'VoxFigura 仓库', url: 'https://github.com/Nephelium/VoxFigura' },
    ],
  },

  // --- 7. 派生任务缓存 (5) ---
  {
    name: '多语种多发声态纯净人类实录双轨训练池（24 kHz 轨道 A + 16 kHz 轨道 B）',
    category: '派生任务缓存',
    scale: '397,326 训 + 146 验（24 kHz 292 分片 + 16 kHz 491 分片；另含未见 JVS 120 条验证）',
    durationOrSpk: '532.59 小时（24 kHz 174.39 h + 16 kHz 358.21 h + val_jvs 0.24 h）',
    usedBy: 'Tract2Vox-Lite / Vox2Tract-Lite / 声纹消融池',
    notes: '由上述 16 个公开与自录语料经 SwiftF0 帧同步、静音裁切、纯净度筛选及跨说话人统计归一化汇流而成（部分早期分源小时统计转引自离线归档清单）',
    sourceNote: '派生自上述多语种公开、授权及自建录音室实录语料，非新增独立原语料',
  },
  {
    name: '基频-声区匹配神经重合成闭环增广数据集（Core 1.0 底座池）',
    category: '派生任务缓存',
    scale: '625 分片 / 79,572 条闭环重合成样本（含 33,000 SHIM、27,000 物理主库、20,000 跨说话人转换；经 DPDFNet 3 项信号筛选净留 4,978 条）',
    durationOrSpk: '51.6723 小时（匹配 604 名真人说话人、3,621 条嵌入向量，F0 差控制在 ±35–38 Hz 内）',
    usedBy: 'Vox2Tract-Lite Core 1.0 蒸馏阶段（104k）及 Core 2.2 25% 物理迁移批',
    notes: '利用 24 kHz 神经声码器反向渲染物理 M33 轨迹，弥合 VTL 纯物理声管与真实录音之间的声学域偏移',
    sourceNote: '由本系统物理轨迹经 24 kHz 神经声码器与 DPDFNet 双视角流离线构建',
  },
  {
    name: '多语种 252 音标集纯肺部呼气严式 IPA 对齐底座池',
    category: '派生任务缓存',
    scale: '训 105.7174 h / 验 11.208 h（7 语种均衡分桶 + 2,245 条固定未见验证句，零歌唱语料）',
    durationOrSpk: 'ja 24.275h · ko 23.721h · world 19.460h · en 16.917h · zh 15.482h · ar 3.753h · fa 2.109h',
    usedBy: 'Vox2Align-Lite v2（Core 1.0 抗噪底座）',
    notes: '包含 7,053 条保留至多 0.60 s 真实首尾静音的 AISHELL-3 连续普通话增补与非对称有色室内背景噪声增广',
    sourceNote: '派生自 AISHELL-3、LibriSpeech、JSUT、JVS、Seoul Corpus、DoReCo、VoxAngeles (27 Tier-A) 与 TIMIT 训练池',
  },
  {
    name: '三向喉部对立合成物理锚点集（Core 2.2 清/浊/送气对比池）',
    category: '派生任务缓存',
    scale: '102 分片 / 2,754 条合成对照样本（VCV 与词首 #CV 上下文）',
    durationOrSpk: '1.53 小时（仅在目标塞音区间改变声源清浊送气参数，非目标维 20D 声道几何严格零偏移）',
    usedBy: 'Core 2.2 Vox2Align-Lite v2 与 Tract2Vox-Lite V5',
    notes: '经无模型短窗能量比检验清浊分离 ROC-AUC 达 1.0000，零截断退化样本，专用于消除清塞音向浊塞音漂移',
    sourceNote: '由 Core 2.2 声道及声源物理边界条件受控重合成生成',
  },
  {
    name: '多语种无紧音附加符物理-波形洁净契约数据集（Core 2.2 全栈级联池）',
    category: '派生任务缓存',
    scale: '78,009 训 / 2,582 验（集成 14,904 训 / 998 验反事实物理锚点；剔除全部 78,459 帧韩语 U+0348）',
    durationOrSpk: '核验全部 10 个多说话人语料库 UID 与说话人交集为空（uid_overlap=0, timit_spk_overlap=[], jsut_jvs_overlap=0）',
    usedBy: 'Core 2.2 Vox2Align-Lite v2 / IPA2Tract-Lite / Text2Prosody-Lite（142,666 训 / 15,495 验零泄漏缓存）',
    notes: '集成阶段 1 Vox2Tract-Lite 实测声道物理量与 16 kHz 无模型波形能量比，执行英语闪音化与日语词中鼻浊音化条件软重标注，拦截 124 处清转浊异常标注',
    sourceNote: '由多语种严式对齐底座池经 Core 2.2 全栈防泄漏清洗与物理判据过滤重构生成',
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

/** Core 2.2 真实训练收敛轨迹、三代基准评测与物理验证真源集合（对照 Core 2.2 训练日志与基准评估结果）。 */
export const TRAINING_CURVES = {
  /** 从 Core 2.2 outputs/metrics/*.jsonl 实测抽样的真实损失收敛曲线 */
  lossCurves: [
    {
      id: 'vox2tract_c22',
      label: 'Vox2Tract-Lite Core 2.2 (15k 部位与声源精调 · 验证全辅音 0.9315)',
      steps: [50, 1200, 2350, 3500, 4650, 5800, 6950, 8100, 9250, 10400, 11550, 12700, 13850, 15000],
      values: [0.19931, 0.14693, 0.13359, 0.13885, 0.1207, 0.1222, 0.14044, 0.11755, 0.11705, 0.11994, 0.10215, 0.10414, 0.10175, 0.09856],
      unit: 'Total Loss',
    },
    {
      id: 'vox2align_c22',
      label: 'Vox2Align-Lite v2 Core 2.2 (12k 变体路由 · 引导 82.07% / TIMIT 7.99 ms)',
      steps: [50, 950, 1900, 2800, 3750, 4650, 5550, 6500, 7400, 8300, 9250, 10150, 11100, 12000],
      values: [1.62583, 0.94432, 0.93758, 1.02517, 0.83886, 0.86424, 0.81843, 0.80505, 0.69243, 0.77679, 0.93413, 0.81202, 0.76374, 0.78211],
      unit: 'CE+CTC+Router',
    },
    {
      id: 'ipa2tract_c22',
      label: 'IPA2Tract-Lite Core 2.2 (8k 重标定 · 选用第 1,000 步 val MAE33=0.06918)',
      steps: [100, 700, 1300, 1900, 2500, 3100, 3700, 4400, 5000, 5600, 6200, 6800, 7400, 8000],
      values: [0.2488, 0.16577, 0.15573, 0.15424, 0.15145, 0.15223, 0.14718, 0.14834, 0.14689, 0.14765, 0.14528, 0.1397, 0.14474, 0.14242],
      unit: 'Pos+Area+Src',
    },
    {
      id: 'prosody_c22',
      label: 'Text2Prosody-Lite Core 2.2 (8k AP+零泄漏 · 第 4,000 步 val_score=2.754)',
      steps: [100, 700, 1300, 1900, 2500, 3100, 3700, 4400, 5000, 5600, 6200, 6800, 7400, 8000],
      values: [1.92974, 1.8963, 1.91018, 1.9049, 1.89419, 1.87004, 1.88359, 1.87751, 1.87443, 1.8808, 1.88736, 1.87137, 1.88886, 1.87296],
      unit: 'Dur+F0+Pause',
    },
    {
      id: 'vocoder_c22',
      label: 'Tract2Vox-Lite Core 2.2 V5 (3k 验证集 Mel24 收敛 · 第 3,000 步=0.50876)',
      steps: [0, 250, 500, 750, 1000, 1250, 1500, 1750, 2000, 2250, 2500, 2750, 3000],
      values: [0.52555, 0.51063, 0.51000, 0.51114, 0.50954, 0.50913, 0.50969, 0.50962, 0.50960, 0.50958, 0.50935, 0.50902, 0.50876],
      unit: '24k Mel L1',
    },
  ],

  /** Tract2Area-Proxy v2 验证收敛抽样（epochs 5..80） */
  tract2areaEpochCurve: [
    { epoch: 5, mae6z: 0.07254, maeTight: 0.02706, r2: 0.98537 },
    { epoch: 15, mae6z: 0.04525, maeTight: 0.01891, r2: 0.99337 },
    { epoch: 25, mae6z: 0.03242, maeTight: 0.01512, r2: 0.99598 },
    { epoch: 40, mae6z: 0.02604, maeTight: 0.01289, r2: 0.99688 },
    { epoch: 60, mae6z: 0.02378, maeTight: 0.01231, r2: 0.99719 },
    { epoch: 80, mae6z: 0.01878, maeTight: 0.00975, r2: 0.99805 },
  ],

  /** Vox2Tract 高精度教师基座 33 维逐维实测 R²（均值 R²=0.7768；Core 2.2 精调后学生模型 dev R²=0.7307） */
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

  /** Text2Prosody-Lite Core 2.2 (第 4,000 步) 零泄漏双盲留出验证集各语种实测 */
  prosody7Lang: [
    { domain: '日语 (JA · 东京高低重音)', durMaeMs: 18.63, f0MaeSt: 1.602, f0Corr: 0.8526 },
    { domain: '中文 (ZH · 普通话声调)', durMaeMs: 22.30, f0MaeSt: 1.139, f0Corr: 0.7865 },
    { domain: '英语 (EN · 词汇重音)', durMaeMs: 22.57, f0MaeSt: 1.860, f0Corr: 0.5263 },
    { domain: '阿拉伯语 (AR · 长短音)', durMaeMs: 24.19, f0MaeSt: 1.049, f0Corr: 0.6915 },
    { domain: '波斯语 (FA · 长短音)', durMaeMs: 24.37, f0MaeSt: 0.736, f0Corr: 0.7175 },
    { domain: '韩语 (KO · 重音短语 AP)', durMaeMs: 25.22, f0MaeSt: 1.964, f0Corr: 0.5643 },
    { domain: '韩语 (KO · 无标记盲态)', durMaeMs: 25.34, f0MaeSt: 1.988, f0Corr: 0.5491 },
  ],

  /** USC-TIMIT 8 通道电磁发音仪盲测预览与基线对比 */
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

  /** Tract2Vox-Lite Core 1.0.0 V5 基线 vs Core 2.2 V5 同管线实测对照（供图 6 使用） */
  vocoderHead2Head: [
    { metric: '女声中文 STOI ↑', legacy: 0.8933, v5: 0.8913 },
    { metric: '男声中文 STOI ↑', legacy: 0.8969, v5: 0.8935 },
    { metric: '英语示例 STOI ↑', legacy: 0.8896, v5: 0.8942 },
    { metric: '5 曲均 STOI ↑', legacy: 0.7869, v5: 0.7879 },
    { metric: '5 曲 SpkCos ↑', legacy: 0.9096, v5: 0.9111 },
    { metric: '9人VoQS STOI ↑', legacy: 0.4741, v5: 0.4772 },
    { metric: '闭环 VCV [ata] ↑', legacy: 0.0262, v5: 0.8751 },
    { metric: '闭环 VCV [apa] ↑', legacy: 0.5599, v5: 0.9551 },
    { metric: '闭环 VCV [oɡo] ↑', legacy: 0.2006, v5: 0.9831 },
  ],

  /** Tract2Vox V5 与 Core 2.2 综合评测关键值（保留字段名供 Markdown 引用；vcAB/vcBA 沿用 Core 1.0 V5 说话人转换基准） */
  vocoderV5Metrics: {
    valMel24k: 0.5088,
    valWavlmL24: 0.9086,
    valWavlmL6: 0.8464,
    valSpkCos: 0.8117,
    valCycleM33: 0.0138,
    e2eCorr: 0.999724,
    e2eWavMae: 0.000608,
    spkALsdBefore: 10.82,
    spkALsdAfter: 9.58,
    spkBLsdBefore: 14.28,
    spkBLsdAfter: 11.77,
    enLsdBefore: 15.06,
    enLsdAfter: 12.04,
    whisperSnrBefore: 18.6,
    whisperSnrAfter: 16.3,
    voicelessSnrBefore: 12.6,
    voicelessSnrAfter: 19.0,
    vcABBefore: 0.488,
    vcABAfter: 0.6743,
    vcBABefore: 0.5783,
    vcBAAfter: 0.7042,
    realVoqsBefore: 0.4741,
    realVoqsAfter: 0.4772,
  },

  /** IPA2Tract Core 2.2 (第 1,000 步，含历史 Core 1.0 v4 对照探针字段) */
  ipa2tractV4Metrics: {
    qtaBaselineMae33: 0.0901,
    v4Mae33: 0.06918,
    gainPct: 23.22,
    valAreaCm2: 0.3152,
    valClosureAreaCm2: 0.1913,
    valClosureOralMedCm2: 0.0097, // Core 2.2 软腭清塞 k_cl_dor_max_cm2（Core 1.0 v4 口腔中位曾为 0.0119 cm²）
    valUnvoicedRaMed: -0.0183, // Core 1.0 v4 清塞 RA 中位历史参考
  },

  /** Core 2.2 核心生理与声学客观检验指标汇总 */
  physioGates: [
    { name: 'USC-TIMIT EMA 辅音 9-DOF 舌位相关性 ↑', value: 0.6081, target: 'Core 1.0: 0.6054 / Core 2.1: 0.6017', status: '通过基准' },
    { name: 'USC-TIMIT EMA JA 下颌开口相关性 ↑', value: 0.5112, target: 'Core 1.0: 0.5085', status: '通过基准' },
    { name: 'UCLA-EGG 7 语种周期倍增 ROC-AUC ↑', value: 0.7711, target: 'Core 1.0: 0.7639（常态嗓音误报 0.0）', status: '通过基准' },
    { name: 'IPA 213 实录闭环软腭/小舌/龈后部位准确率 (n=60) ↑', value: 0.7833, target: 'Core 1.0: 0.5167 / Core 2.1: 0.7667', status: '通过基准' },
    { name: 'SHIM40 对 DP 正交串扰 ↓', value: 0.0000, target: '≤ 0.015', status: '零串扰实测' },
    { name: 'Vox2Spk-v3.1 EER ↓', value: 0.0303, target: '3.03% (跨发声态分离 +0.5468)', status: '沿用冻结' },
    { name: 'DPDFNet 跨视角验证 EER ↓', value: 0.0000, target: '0.00%', status: '通过基准' },
    { name: '5 曲真声闭环重合成 PESQ ↑', value: 1.819, target: 'Core 1.0: 1.798 / Core 2.1: 1.731', status: '通过基准' },
    { name: '5 曲真声停顿信噪比 SNR (dB) ↑', value: 26.36, target: 'Core 1.0: 24.10 dB (+2.26 dB)', status: '通过基准' },
    { name: 'Tract2Vox V5 JVS WavLM-L24 ↑', value: 0.9086, target: 'Core 1.0 V3.3: 0.8975', status: '通过基准' },
    { name: 'Tract2Area-Proxy 6 区 R² 均值 ↑', value: 0.99805, target: '≥ 0.995（收窄区间 MAE 0.00975 cm²）', status: '通过基准' },
    { name: 'Vox2Align Core 2.2 -36 dB 噪底误报 ↓', value: 0.00365, target: 'Core 1.0: 0.03958 / Core 2.1: 0.04427', status: '通过基准' },
  ],

  /** 兼容测试与历史图表键 */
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
    sourcePath: 'Core 2.2 165D 声学前端规范 & engine/m33_onnx_runtime.py',
    formulaOrSpec: 'x_165 = [rel_mel(80), delta_mel(80), rel_energy(1), spec_cues(4)]',
    details: [
      '分帧参数：16 kHz 输入经对称反射填充 (320, 480) 与中心偏移 160 后做 40 ms 汉宁窗短时傅里叶变换（50 Hz 帧率），对齐 PyTorch 训练与 NumPy/TS 推理数值。',
      'rel_mel (80)：40–7600 Hz 80 通道 Slaney 对数梅尔谱，按 (log(max(mel, 1e-10)) + 8.0) / 4.0 缩放后做逐句均值归一化。',
      'delta_mel (80)：中心差分 0.5 · (log_mel[t+1] − log_mel[t−1])，首尾采用前向与后向差分。',
      'rel_energy (1) 与 spec_cues (4)：log(mean(w²)+1e-10)/4 − P95(energy)，叠加 [40–400, 400–2000, 2000–4000, 4000–7600] Hz 宽带频谱倾斜特征（spectral tilt cues）。',
    ],
  },
  {
    id: 'fe-widef0',
    title: 'WideF0 宽范围基频校正与 4 维周期线索前端',
    badge: '分析范围 20–1200 Hz · 4 通道音高特征',
    sourcePath: 'Core 2.2 WideF0 算法规范 & engine/m33_onnx_runtime.py',
    formulaOrSpec: 'pitch_4 = [log_f0_wide, voiced_flag, ac_1T, ac_2T]',
    details: [
      'SwiftF0 底座（fmin=46.875 Hz, fmax=1200 Hz）叠加高音假声区间（600–1200 Hz）：8192 点 FFT 检验 2..8 阶次谐波否决阈值 0.126，结合 18 阶 Levinson-Durbin 线性预测残差自相关 ≥0.42 与 3 帧 1 半音连续性校验。',
      '周期倍增（DP）与极低频（20–75 Hz）修正：计算 3500 Hz 内奇偶谐波落差与半周期线性预测残差显著度，并对阻塞段低频浊音杠（voice bar）设定 (e_lo500/e_tot)<0.03 且残差波峰因数 <3.25 的滤除条件。',
      '4 通道周期线索：log_f0 = 2·(ln(f0)−ln(40))/(ln(600)−ln(40))−1（清音段置 0），30 ms（480 样点）自相关分别在 lag1 与 2·lag1 处提取 ac_1T 与 ac_2T。',
    ],
  },
  {
    id: 'fe-dpdf-aug',
    title: '无模型波形物理判据、DPDFNet 质量筛选与信道增广',
    badge: '波形判据 · 3 项质控指标 · 在线通道退化',
    sourcePath: 'Core 2.2 物理契约清洗与信道增广规范（无模型短窗校验）',
    formulaOrSpec: 'wav_low_rel_p25 · wav_lh_ratio · rms_d/rms_c ≥ 0.35',
    details: [
      'Core 2.2 无模型波形物理判据：在 16 kHz 短窗上直接提取不依赖神经网络的低频相对能量 wav_low_rel_p25 与高低频能量比 wav_lh_ratio，联合持阻段周期振幅 RA 裁决塞音清浊与送气状态，阻断级联伪标签误差放大。',
      'DPDFNet 三项信号存活筛选：经 48 kHz DPDFNet 降噪后需同时满足 rms_d/rms_c ≥ 0.35、有效语音帧塌陷率 ≤ 0.15 且 40-Mel 有效帧 MAE ≤ 6.5 dB。',
      '在线 GPU 信道随机增广：p_gain=0.85（−24 至 +6 dB 增益及 ADC 本底噪）、p_noise=0.25（三抽头有色噪声，SNR 12–28 dB）、p_eq=0.25（单极点频谱倾斜 α∈[−0.20, +0.20]）、p_clip=0.09（饱和削波 ±0.985）与软维纳滚降模拟。',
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
    name: 'Vox2Tract-Lite (Core 1.0 蒸馏底座 → Core 2.2 部位与声源精调)',
    stageLabel: '底座 104,000 步蒸馏 → Core 2.2 15,000 步精调（选用第 14,000 步）',
    scriptPath: 'Core 2.2 声道与声源反演训练流程（Vox2Tract-Lite）',
    initSource: 'Core 1.0 经高精度教师模型在物理合成、实录语音与闭环重合成数据上蒸馏 104,000 步建立物理流形；Core 2.2 从冻结 Student XL 权重初始化并用 MaskedGroupNorm 替代标准组归一化',
    optimizer: 'AdamW(weight_decay=1e-4, fused=True)；4 组分层学习率衰减 LLRD（0.15× / 0.40× / 0.75× / 1.00×），基础 lr=5.2e-5',
    lrSchedule: '线性预热后余弦退火至 2.0e-6；指数滑动平均 EMA decay=0.995',
    batchPrecision: '前向 bf16 混合精度 + TF32，所有物理与部位损失严格在 fp32 下计算；batch_size=32',
    stepsAndClip: 'Core 2.2 共运行 15,000 步（grad_clip=1.5），依据独立验证集真声部位准确率与 EMA 指标选定第 14,000 步检查点',
    lossFormula: 'L_real = 0.62·l_place + 0.35·l_close + 0.15·l_oral_vo + 1.90·l_ref_src + 0.18·l_ref_log_pr + 1.40·l_anchor_bg + 0.30·l_anchor_act + 0.45·l_vowel_az + 0.35·l_anchor_vel + 0.30·l_feat_kd',
    lossTerms: [
      'l_place / l_close：经冻结 Tract2Area-Proxy 对 6 个声道收窄区计算真声辅音调音部位与持阻闭合收窄度惩罚，抑制软腭音误判为双唇音。',
      'l_ref_src / l_ref_log_pr：分项约束参考样本的声门声源轨迹与声门下压对数包络，保护气声、耳语及清浊对立。',
      'l_anchor_bg / l_anchor_act / l_vowel_az / l_feat_kd：对非目标背景器官与元音空间截面积施加选择性锚定，防止精调破坏元音共振峰与喉位结构。',
    ],
    samplingAndAug: [
      '75% 纯净多语种人类实录与参考批 + 25% 物理合成与重合成迁移批（底座阶段基于 464.45 h 物理池与 79,572 条重合成池构建）。',
      '验证集测得全辅音部位准确率 0.9315、塞音 0.9820、擦音 0.9560、软腭 0.9391，软腭误判双唇降至 0.0102。',
    ],
    ablationOrNotes: '脱离对上游对齐模型与 WavLM 底座的依赖后，不仅避免错误对齐回传造成的部位偏移，且单次 CPU 前向耗时由 34.07 ms 降至 27.32 ms，在 USC-TIMIT EMA（JA PCC 0.5112）与 UCLA EGG（AUC 0.7711）上实现双项提升。',
  },
  {
    id: 'rec-vox2align',
    name: 'Vox2Align-Lite v2 (Core 1.0 抗噪底座 → Core 2.2 音位变体路由)',
    stageLabel: '底座 v3_robust 16,000 步 → Core 2.2 12,000 步精调',
    scriptPath: 'Core 2.2 三向对立锚点与上下文音位变体对齐微调流程（Vox2Align-Lite v2）',
    initSource: 'Core 1.0 在 105.72 h 严式记音与非对称室内噪声数据上精调 16,000 步；Core 2.2 以该检查点为起点，训期挂接上下文音位变体路由器（CCPALRouter）',
    optimizer: 'AdamW(lr=1.6e-4, weight_decay=1e-4, fused=True)；CCPALRouter 参数施加 5.0× 学习率，投影权重箝位 W_eff ∈ [−2.2, 2.2]',
    lrSchedule: '线性预热后余弦退火至 1.0e-5；推理导出时剥离路由器，保持 6 输出头纯洁契约',
    batchPrecision: 'Conformer 主干 bf16 混合精度，6 项加权损失与 CTC Loss 严格在 fp32 下计算；batch_size=64',
    stepsAndClip: 'Core 2.2 微调 12,000 步（grad_clip=2.5），选用第 12,000 步检查点并输出 80,591 条洁净软重标注缓存',
    lossFormula: 'L = l_ce + 0.55·l_ctc + 0.50·l_f35 + 0.45·l_f32 + 0.50·l_bnd + 0.45·l_sp + 0.15·l_lang + 0.25·l_router + 0.18·l_kl',
    lossTerms: [
      'l_ce / l_ctc：252 类帧级交叉熵与纯 fp32 CTC 序列对齐损失；将 [81..86] 韩语强音附加符输出偏置锁定为 −24.0 并显式清零对应梯度。',
      'l_f35 / l_f32：同步监督 35 维无特征重叠扩展特征与 32 维兼容性发音特征（跨方言验证 F1 提升至 0.8857）。',
      'l_kl / l_router：对清塞音施加经物理与波形双筛选的 KL 锚定，防止三向喉部对立中清塞音向浊塞音漂移。',
    ],
    samplingAndAug: [
      '纳入 2,754 条三向喉部对立合成锚点集（清不送气、清送气、浊塞音非目标维 20D 声道零偏移）与 78,009 条剥离 U+0348 的洁净多语缓存。',
      '22% 语种 ID Dropout 支持无语种提示标音；继承 50/50 非对称长静音与 AR(1) 室内背景噪声增广（推理侧使用 4 语种 LogSumExp 纯帧 Viterbi）。',
    ],
    ablationOrNotes: '经全 15 名留出 JVS 说话人实测，词中 /ɡ/ 鼻浊音化（bidakuon）实现率为 0.5419（123/227 帧准确标为 [ŋ]，0 帧误判为擦音 [ɣ] 或近音 [ɰ]），韩语留出集 U+0348 误触发由 240 帧降至 0 帧，-36 dB 噪底误报降至 0.00365。',
  },
  {
    id: 'rec-tract2vox',
    name: 'Tract2Vox-Lite (Core 1.0 V5 底座 → Core 2.2 跨域闭塞不变精调)',
    stageLabel: '底座 V5 16,000 步 → Core 2.2 3,000 步精调',
    scriptPath: 'Core 2.2 跨域闭塞不变混合时域声码器微调流程（Tract2Vox-Lite V5）',
    initSource: 'Core 1.0 从 V3.3 迁移（施加 Parseval 偏置 −3.048892）微调训练 V5-Hybrid-TD-FIR 16,000 步（已弃用并移除 V6 HiFiGAN）；Core 2.2 自冻结 V5 EMA 检查点微调',
    optimizer: 'AdamW(betas=(0.8, 0.99), weight_decay=1e-4, fused=True)；生成网络 lr=1.5e-5，noise_mag_head 0.85×（1.275e-5）；判别网络 lr=1.5e-5',
    lrSchedule: '余弦退火至 3.0e-6；gan_start=300；生成器 EMA 衰减从 0.996 平滑升至 0.999',
    batchPrecision: '生成器与 MPD/MRD 判别器全程严格 FP32 + TF32（保护 100 Hz 复数谐波相位与因果 FIR 滤波精度）；batch A=10 / B=6 / C=8',
    stepsAndClip: 'Core 2.2 精调 3,000 步（选用第 3,000 步），所有 9 个间隔验证点综合基准达标',
    lossFormula: 'L_G = 45·L_mel24 + 35·L_mel16 + 4.5·L_spk + 4.5·L_lin24 + 2.5·L_lin16 + 1.5·L_env24 + 0.75·L_env16 + 8·L_dc + 9.5·L_w6 + 10.0·L_w24 + 1.6·L_cyc + 1.8·L_obs + L_active_rms + 0.7·L_v32_noise + L_unv_cl(10ms) + L_adv',
    lossTerms: [
      'L_unv_cl (10 ms 统一尺度清塞抑噪)：直接约束清塞音闭塞段低频噪声能量（修复前代 V5 0–492 Hz 频点噪声泄漏引发的浊音杠伪影），配合真实语音核验闭塞段参考波形替换梯度阻断。',
      'L_w6 / L_w24：冻结 WavLM-Large 第 6 层与第 24 层特征匹配（9.5× / 10.0×），保障真声自然度与辅音清晰度。',
      'L_cyc + 跨说话人 VC：经冻结声道反演模型构建 1.6× 闭环物理一致约束（防止 Conformer 自注意力记忆合成域分布捷径），每 3 步施加跨说话人转换监督。',
    ],
    samplingAndAug: [
      '在线混合输入分布：65% 采自新版 Vox2Tract-Lite、25% 采自高精度教师模型、10% 保留 Core 1.0 学生反演（保障跨代后向兼容）。',
      '结合真声宿主口腔闭塞拼接与闭塞段声门参考随机化，覆盖 26,707 条 24k A 轨、6,167 条 16k B 轨与 4,800 条物理对比轨。',
    ],
    ablationOrNotes: '消融证实低频噪声漏能与局部非物理快捷路径是前代 VCV [ata] 对齐后验仅 0.0262 的根因；Core 2.2 在保持 5 曲真声闭环 PESQ 1.819 与停顿 SNR 26.36 dB 的同时，将 [ata] 对齐后验提升至 0.8751，清塞闭塞周期能量压至 −34.61 dB。',
  },
  {
    id: 'rec-vox2spk',
    name: 'Vox2Spk-Lite (v3.1 全库跨发声态与 DPDFNet 解耦)',
    stageLabel: 'v2.1 迁移与关系蒸馏 → v3.1 10,000 步（Core 2.2 冻结沿用）',
    scriptPath: 'Core 1.0 v3.1 跨发声态与 DPDFNet 双视角对比训练流程（Vox2Spk-Lite）',
    initSource: '由 v2.1 声纹检查点初始化，并复制冻结参考编码器计算关系 Gram 矩阵蒸馏',
    optimizer: 'AdamW(weight_decay=1e-4, fused=True)；主干 lr=3.2e-4，SubCenter-AAM-Softmax 分类头 2.5×（8.0e-4）',
    lrSchedule: 'CosineAnnealingLR(T_max=10000, eta_min=1.0e-5)（无预热）',
    batchPrecision: 'bf16 自动混合精度；每步 64 名说话人配对（共 128 条 2.5 s 裁剪语音）',
    stepsAndClip: '10,000 步（grad_clip=3.0）；SubCenter-AAM 参数 k=3, scale=30.0, margin=0.25',
    lossFormula: 'L = L_AAM(k=3, s=30, m=0.25) + 2.0·L_pull + 0.55·L_NCE(τ=0.07) + 0.35·L_rel',
    lossTerms: [
      'L_pull：同一说话人正样本余弦距离 ((1−cos)·(1 + 1.5·is_cross))，对跨发声态样本对施加 2.5× 聚合权重。',
      'L_NCE：批内 64×64 对称 InfoNCE 对比损失（温度 τ=0.07），扩大不同说话人嵌入间距。',
      'L_rel：冻结 v2.1 参考关系矩阵蒸馏 smooth_l1(emb·embᵀ, emb_t·emb_tᵀ)，维持身份流形拓扑。',
    ],
    samplingAndAug: [
      'DPDFNet 双视角配对池（约 450 名训练说话人各 1 条配对片段，50% 纯净直通 / 50% 叠噪后经 3 项质控 DPDFNet）；35% 跨发声态配对 + 65% 开放集。',
      '在线信道增广与 SpecAugment（频域 2–8 通道、时域 4–14 帧遮蔽）。',
    ],
    ablationOrNotes: '对比 11,317 说话人全库消融版本虽将 EER 压至 2.27%，但跨发声态同说话人分离边界由 +0.5468 降至 +0.4052，综合验收准则选择冻结并沿用跨发声态稳定性更高的 v3.1。',
  },
  {
    id: 'rec-ipa2tract',
    name: 'IPA2Tract-Lite (Core 1.0 v4 → Core 2.2 级联声道与声源重标定)',
    stageLabel: '底座 v4 28,000 步 → Core 2.2 8,000 步精调（选用第 1,000 步）',
    scriptPath: 'Core 2.2 级联协同发音重标定训练流程 & engine/m33_qta_baseline.py',
    initSource: 'Core 1.0 由 104 维扩展至 108 维（含 4 维塞音阶段）预训 28,000 步；Core 2.2 自该检查点继续级联重标定精调',
    optimizer: 'AdamW(lr=1.0e-4, weight_decay=2e-4, fused=True)',
    lrSchedule: '线性预热后余弦退火至 8.0e-6；基于分段常目标 3 阶临界阻尼 qTA G(s)=λ³/(s+λ)³ 解析基线（闭塞切换 C¹ 平滑过渡）',
    batchPrecision: '前向 bf16 混合精度，损失与 Tract2Area-Proxy 代理调用严格 fp32；batch_size=64',
    stepsAndClip: 'Core 2.2 精调 8,000 步（grad_clip=2.0），经合成与对齐联合探针优选第 1,000 步检查点',
    lossFormula: 'L = L_pos + 0.50·L_vel + 0.28·L_acc + 0.40·L_pin + 0.25·L_c22_cons_guide + 0.30·L_area + 0.45·L_stop_src + 0.40·L_asp_floor + 0.30·L_shunt + 1.35·L_unv_leak + 0.60·L_cl_hinge + 0.80·L_vcl_hinge + 0.55·L_nasal_cl',
    lossTerms: [
      'L_c22_cons_guide：引入阶段 1 Vox2Tract-Lite 输出的口腔 8 维调音引导；对仅具备声道几何可信度的样本屏蔽声源梯度并做 20/13 独立通道归一化。',
      'L_cl_hinge / L_vcl_hinge / L_unv_leak：单侧闭塞截面积合页与清浊渗漏惩罚，同时设定归一化送气参数 ASP_G ≥ −0.82（对应物理值 +0.09）与清塞闭塞段归一化 RA ≤ −0.15 约束。',
      'L_nasal_cl：针对音节首及词首软腭鼻音 /ŋ-/（如中古汉语疑母 [ŋa]）施加口腔闭塞截面积惩罚（目标 ≤ 0.030 cm²），并对元音后韵尾弱化鼻音豁免强迫拉伸。',
    ],
    samplingAndAug: [
      '使用 78,009 条 Core 2.2 重标定语音（62,105 全匹配 + 15,904 纯声道几何引导）及 2,400 条 12 类辅音颤音样本；配套剥离 U+0348 的洁净混成构型库。',
      '继承 12% 中立构型 Dropout、12% 邻音漂移、36% 关键帧多模式锁定模拟及前向边界最长 60 ms 静音帧回收策略（缩短持阻段时间常数 τ 以提高刚度 λ）。',
    ],
    ablationOrNotes: '第 1,000 步实测 val_mae33=0.06918（仍明显低于纯 qTA 基线 0.09010）、[ɡ] 平均识别概率 0.9634，并将 [ŋa] 词首舌背最小截面积从前代的 0.3686 cm² 压缩至 0.0294 cm²（腭咽口中位开启 0.3620 cm²）。',
  },
  {
    id: 'rec-text2prosody',
    name: 'Text2Prosody-Lite (Core 1.0 v3 → Core 2.2 零泄漏与韩语 AP 精调)',
    stageLabel: '底座 v3 36,000 步 → Core 2.2 8,000 步精调（选用第 4,000 步）',
    scriptPath: 'Core 2.2 零泄漏双盲与韩语 AP 韵律精调流程（Text2Prosody-Lite）',
    initSource: '自 Core 1.0 v3 检查点初始化，剥离 156,508 帧韩语 U+0348 附加符并重新随机初始化韩语声调槽位 tone_emb[13:16] ~ N(0, 0.05)',
    optimizer: 'AdamW(lr=1.0e-4, weight_decay=3e-4, fused=True)',
    lrSchedule: '线性预热后余弦退火至 8.0e-6；前序时长特征经条件级联驱动停顿与 3 点相对半音基频',
    batchPrecision: 'bf16 混合精度前向 + fp32 损失计算；ConformerBlock(d=192, k=7) + BiGRU(96×2)；batch_size=96',
    stepsAndClip: 'Core 2.2 微调 8,000 步（grad_clip=2.0），全 8 轮验收通过后选定第 4,000 步检查点',
    lossFormula: 'L = 2.0·L_dur + 1.0·L_f0 + 0.65·L_slope + 0.35·L_trans + 0.25·L_voi + 0.25·L_pflag + 0.30·L_pdur + 0.05·L_kd',
    lossTerms: [
      'L_dur / L_f0 / L_slope / L_trans：监督对数时长（基准 80 ms）及 3 点相对半音 F0 轮廓、斜率与跨边界连贯性（DoReCo 与 VoxAngeles 等无调类标注语料 F0 掩蔽）。',
      'L_kd：来自底座模型的 0.05 权重知识蒸馏项，保持已学会的 7 语种长短音（is_long）与日语高低重音知识不遗忘。',
      'L_voi / L_pflag / L_pdur：清浊概率、短语末尾停顿概率与停顿时长约束。',
    ],
    samplingAndAug: [
      '构建 142,666 训 / 15,495 验零泄漏双盲缓存（剔除 225 条自录参考及 4,049 处日语提示词重叠，修正 18,133 处 F0 异常跳变并实现日语 HTS 音素序列半全局动态规划匹配率 100.0%）。',
      '韩语执行 4 分支正交音系词（pWord）上下文随机丢弃（30% 保留完整 AP / 45% 随机消融 / 15% 保留词界 / 10% 无标记盲态），兼容推理端无词界输入。',
    ],
    ablationOrNotes: '第 4,000 步在全 7 语种上均优于或持平 Step-0 基线，尤其韩语带重音短语（AP）F0 相关性从 0.5291 提升至 0.5643（无标记盲态亦达 0.5491），40 音素纯 CPU 耗时 3.55 ms。',
  },
  {
    id: 'rec-tract2area',
    name: 'Tract2Area-Proxy (百万级 R21 声道截面积可微物理代理)',
    stageLabel: '80 epochs 全量收敛（6 区均值 R² 0.99805，Core 2.2 冻结沿用）',
    scriptPath: 'Core 1.0 v2 百万级 R21 解析几何代理训练流程（Tract2Area-Proxy）',
    initSource: '在 1,000,000 训练构型与 30,000 验证构型 R21 解析几何真值上从头拟合物理前向映射',
    optimizer: 'AdamW(lr=1.5e-3, weight_decay=1e-5, fused=True)',
    lrSchedule: '无预热，逐 epoch 余弦退火至 1.0e-5（共 80 epochs，~39,040 步）',
    batchPrecision: '全程严格 FP32 + TF32（禁用 bf16 以保持极窄缝隙数值灵敏度）；batch_size=2,048',
    stepsAndClip: '80 epochs（RTX 5090 单卡训练耗时 134.6 s；grad_clip=2.0）',
    lossFormula: 'L = L_zone + 0.35·L_zone_log + 0.50·L_tube',
    lossTerms: [
      'L_zone：对 6 个声道收窄区使用指数收窄度加权 SmoothL1(β=0.04)，重点约束极窄缝隙与完全闭塞边界。',
      'L_zone_log：对数截面积变形 L1(log1p(pred·5), log1p(true·5))，提升小截面积区间的相对误差敏感度。',
      'L_tube：50 段口咽主声道截面积曲线 SmoothL1(β=0.06)，双头均经 Softplus(β=6.0) 确保物理截面积非负。',
    ],
    samplingAndAug: [
      '训练配比：48% M33 主库轨迹 + 16% 12 类辅音颤音与收窄构型 + 20% 局部收窄高斯扰动 + 16% 20D 边界盒均匀采样。',
      '验证配比：30,000 构型覆盖 45% M33 验证 + 20% 颤音验证 + 35% 全参数空间均匀分布。',
    ],
    ablationOrNotes: 'ORT 导出检验 6 区偏差仅 0.00016 cm²，在截面积 ≤ 0.30 cm² 关键收窄区间上相对于 VTL 解析几何的 MAE 为 0.00975 cm²，作为 Core 2.2 声道反演与协同发音训练中的可微物理面积约束模块冻结沿用。',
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

/** 运行时信号处理后处理约束与多语种音位变体解码机制（保留导出名兼容现有组件与测试）。 */
export const RUNTIME_DSP_GUARD_SPECS: readonly RuntimeDspGuardSpec[] = [
  {
    id: 'dsp-ipa2tract-330',
    name: '高基频下未锁定常态嗓音的声源锚定（v1.0.1）',
    triggerRange: '未锁定语音帧 F0 > 330 Hz（330–390 Hz 余弦过渡）',
    targetSide: '桌面 Python 与浏览器 Pyodide 同构引擎',
    extraOnnxPass: '80–330 Hz 零额外开销；>330 Hz 混入 1 次 200 Hz 参考声源前向',
    mechanism: '保留高基频条件下的 0–19 维真实声道口腔形态，仅把未显式锁定的 20–32 维声门参数锚定至 200 Hz 常态嗓音参考前向并做余弦混合，抑制高基频外推引起的喉部紧缩伪影',
    sourceRef: 'engine/keyframe_lite.py & src/data/browser-ipa2tract-bridge.py',
  },
  {
    id: 'dsp-valley-360',
    name: 'V5 中高基频谐波间谷区宽带噪声抑制（v1.0.1）',
    triggerRange: '常态嗓音帧 F0 > 360 Hz（360–430 Hz 渐变；ASP_G≤0.32 且 DP≤0.25）',
    targetSide: '桌面 Python 与浏览器 WebDSP 同构引擎',
    extraOnnxPass: '无额外 ONNX 推理（纯频域轻量运算）',
    mechanism: '沿 ±15 频点窗口计算激励谱峰谷落差 drop，将 550 Hz 以上谐波间谷区的谐波对数幅值 log_mag（lm_v5）最多衰减 2.6 Np（自然对数幅度单位，约合 22.6 dB；按 drop 线性激活），清除中高基频下伴随的沙哑谷区漏能',
    sourceRef: 'engine/m33_onnx_runtime.py & src/data/browser-vocoder-v5-dsp.ts',
  },
  {
    id: 'dsp-wideband-3200',
    name: 'V5 高基频与哨音声区带限反卷积合成扩展（v1.0.1）',
    triggerRange: 'F0 600–3200 Hz（600–690 Hz 平滑过渡至 F0_SYNTH_MAX = 3200 Hz）',
    targetSide: '桌面 Python 与浏览器 WebDSP 同构引擎',
    extraOnnxPass: '触发时增执行 1 次 240 Hz 常态嗓音探测提取声道共振峰包络',
    mechanism: '对 690 Hz 以上基频执行软饱和映射，利用 240 Hz 探测信号在 11.2 kHz 内逐谐波反卷积提取倒谱声道包络（lifter=32），结合高音女高音 F1–F0 共振峰调谐与 3150 Hz 歌手共振峰补偿（显式气声/耳语保留），经宽带激励与按连续有声段互相关相位对齐输出哨音声区（M3）合成语音',
    sourceRef: 'engine/m33_onnx_runtime.py & src/data/browser-vocoder-v5-dsp.ts',
  },
  {
    id: 'dsp-low-f0-80',
    name: 'V5 极低嘎裂基频说话人共振峰包络重锚（v1.0.1）',
    triggerRange: '浊声帧 1 < F0 < 80 Hz（55–80 Hz 余弦过渡）',
    targetSide: '桌面 Python 与浏览器 WebDSP 同构引擎',
    extraOnnxPass: '触发时增执行 1 次 160 Hz 中性常态嗓音探测（DP=0, RA≥0.85）',
    mechanism: '提取 160 Hz 探测态与当前极低基频输出之间的 22 阶倒谱包络差（在 700–4500 Hz 均值去偏并限幅至 ±1.6），以最高 0.78 权重回填至 ≥650 Hz 高次共振峰区间，维持男低音与女声说话人在极低嘎裂区间的音色辨识度',
    sourceRef: 'engine/m33_onnx_runtime.py & src/data/browser-vocoder-v5-dsp.ts',
  },
  {
    id: 'dsp-align-viterbi',
    name: 'Vox2Align 4 语种音位变体等价类 LogSumExp Viterbi 解码（v1.0.1）',
    triggerRange: '全部中/英/日/韩文本引导对齐与 TextGrid 切分',
    targetSide: '桌面 Python 与浏览器端统一对齐管线',
    extraOnnxPass: '单次 ONNX 前向后的纯解码器计算',
    mechanism: '覆盖中文 18 组、英语 30 组、日语 23 组、韩语 18 组音位变体等价类与 6 个双元音拆解；采用 1.0× 纯帧对数概率经精确 LogSumExp 归并，并在句首尾与音节边界显式配置可跳过静音状态，消除 CTC 尖峰引起的边界漂移',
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
    reason: '包含大量双说话人自然对话及交叉笑叹声，易导致单说话人音色嵌入混淆',
    policy: '在多采样率统一训练池与声纹训练清单中全局过滤剔除',
  },
  {
    corpus: 'EMVD (Extreme Metal Vocals)',
    reason: '极端金属乐非模态发声存在非周期室带（假声带）与杓会厌襞极端发声，脱离常规声带力学流形',
    policy: '从主物理-实录双轨池、声纹编码与全部严式对齐模型中严格排除',
  },
  {
    corpus: 'AVP & BaDumTss',
    reason: '人类打击乐口技包含非言语喷气与唇齿冲击，会扰乱音素边界与连续声道轨迹',
    policy: '在流式构建阶段按源目录前缀过滤拦截',
  },
  {
    corpus: 'isiXhosa (OpenSLR 32)',
    reason: '包含搭嘴音（软腭吸气气流机制 [ǀ, ǃ, ǁ]），不适用现行纯肺部呼气气流物理模型',
    policy: '在声纹编码与严式对齐/协同发音全语料链路严格剔除',
  },
  {
    corpus: 'DoReCo / VoxAngeles 非肺部与盲测保留集最大并集隔离',
    reason: 'Core 2.2 整合历代 4 套防泄漏黑名单最大并集，剔除非肺部气流语种、歌唱语料对对齐/韵律池的混入及全部盲测保留说话人',
    policy: '严格剔除 user_ref_ipa（225 条）、expresso:ex04（1,600 条）、timit_test、UCLA 12 名盲测说话人、JVS 086–100 及多说话人语料交叉重名；Seoul s37–40 除历史冻结 Vox2Spk-v3.1 外全面隔离',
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
    metric: 'ONNX FP16s 体积 / 3.0 s CPU E2E 耗时',
    legacyV33: '43.56 MiB / 127.4 ms',
    frozenV5: '43.57 MiB / 109.97 ms (RTF 0.0367 · 联调中位 193.08 ms)',
    discardedV6: '30.74 MiB / 684.4 ms (RTF 0.228)',
    notes: 'V6 HiFiGAN 方案因推理较慢且多项指标不及 V5 已正式弃用并从代码库移除',
  },
  {
    metric: 'JVS 未见验证集 val_mel_24k ↓ / WavLM-L24 ↑',
    legacyV33: '0.58417 / 0.8975',
    frozenV5: '0.50876 / 0.9086（Core 2.2 第 3,000 步）',
    discardedV6: '0.58761 / 0.8646',
    notes: 'Core 2.2 V5 验证集 WavLM-L6 0.8464、SpkCos 0.8117、Cycle T20 0.01376',
  },
  {
    metric: '5 曲真声闭环重合成 PESQ ↑ · STOI ↑ · 停顿 SNR ↑',
    legacyV33: 'Core 1.0 V5: 1.798 / 0.7869 / 24.10 dB',
    frozenV5: 'Core 2.2 V5: 1.819 / 0.7879 / 26.36 dB',
    discardedV6: 'Core 2.1 V5: 1.731 / 0.7816 / 25.32 dB',
    notes: 'Core 2.2 的 50 Hz 伪影显著度 CB 压至 6.27 dB、4–12 kHz Bark 谱距离降至 10.093 dB，同时全句 LSD 为 16.97 dB',
  },
  {
    metric: '零样本跨说话人音色转换目标相似度 A→B / B→A ↑',
    legacyV33: '0.4880 / 0.5783',
    frozenV5: '0.6743 / 0.7042（底座 V5 对比）',
    discardedV6: '0.5803 / 0.6754',
    notes: 'V5 引入跨说话人对比与 WavLM-L24 监督，减少源说话人音色残留（source-speaker timbre carryover）',
  },
  {
    metric: '9 条真人 EGG VoQS 闭环重合成 STOI ↑ / 形状 LSD ↓',
    legacyV33: 'V3.3: 0.4385 / — · Core 1.0 V5: 0.4741 / 11.85 dB',
    frozenV5: 'Core 2.2 V5: 0.4772 / 11.82 dB（SpkCos 0.9482）',
    discardedV6: 'Core 2.1 V5: 0.4628 / 12.00 dB',
    notes: '未做电平归一化的 active_lsd_db 为 16.77 dB（因平均响度偏高 +0.88 dB），电平对齐后包络误差优于前代',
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
  { preset: '常态嗓音 (modal, V)', v33StoiSnr: '0.7786 / 22.9 dB', v5StoiSnr: '0.7799 / 22.3 dB', v6StoiSnr: '0.7358 / 21.0 dB', v5Hi4_8k: 'Core 2.2 nh=-2.81 / CB 1.59 dB' },
  { preset: '气声 (breathy, V̤)', v33StoiSnr: '0.7459 / 24.3 dB', v5StoiSnr: '0.7261 / 22.8 dB', v6StoiSnr: '0.6725 / 19.8 dB', v5Hi4_8k: '8–12k +3.86 dB / CB 2.04 dB' },
  { preset: '耳语声 (whispery, Ṿ)', v33StoiSnr: '0.7474 / 22.7 dB', v5StoiSnr: '0.7375 / 23.6 dB', v6StoiSnr: '0.6258 / 19.0 dB', v5Hi4_8k: 'Core 2.2 nh=+0.13 / CB 1.19 dB' },
  { preset: '耳语 (whisper, W)', v33StoiSnr: '0.6482 / 18.6 dB', v5StoiSnr: '0.6254 / 21.5 dB (+2.9)', v6StoiSnr: '0.5791 / 18.9 dB', v5Hi4_8k: 'Core 2.2 nh=+5.68 / CB 0.80 dB' },
  { preset: '清发声态 (voiceless)', v33StoiSnr: '0.6294 / 12.6 dB', v5StoiSnr: '0.5883 / 13.7 dB (+1.1)', v6StoiSnr: '0.5491 / 6.0 dB', v5Hi4_8k: 'Core 2.2 nh=+5.25 / CB 3.16 dB' },
  { preset: '嘎裂声 (creaky, V̰)', v33StoiSnr: '0.6282 / 18.2 dB', v5StoiSnr: '0.6763 / 19.5 dB (+1.3)', v6StoiSnr: '0.6456 / 17.4 dB', v5Hi4_8k: 'Core 2.2 nh=+3.26 / CB 8.17 dB' },
  { preset: '纯嘎裂 (creak, C)', v33StoiSnr: '0.5283 / 15.5 dB', v5StoiSnr: '0.5680 / 17.7 dB (+2.2)', v6StoiSnr: '0.5082 / 14.7 dB', v5Hi4_8k: 'Core 2.2 nh=+4.38 / CB 5.45 dB' },
  { preset: '假声 (falsetto, F)', v33StoiSnr: '0.3290 / 16.7 dB', v5StoiSnr: '0.3523 / 17.1 dB (+0.4)', v6StoiSnr: '0.3165 / 15.8 dB', v5Hi4_8k: 'Core 2.2 nh=-5.59 / CB 2.51 dB' },
];

export const VOCODER_ORT_PARITY_ROWS = [
  { frames: 'T = 40 帧 (0.80 s)', ortCpuMs: '仅验数值等价（未单测限定线程基准）', rtf: '—', wavCorr: '0.999711 (lh0)', maxWavMae: '5.32e-4 (lh0)' },
  { frames: 'T = 100 帧 (2.00 s)', ortCpuMs: '仅验数值等价（未单测限定线程基准）', rtf: '—', wavCorr: '0.999653 (lh0)', maxWavMae: '7.07e-4 (lh0)' },
  { frames: 'T = 150 帧 (3.00 s)', ortCpuMs: '109.97 ms (联调 193.08 ms)', rtf: '0.0367 (0.0644)', wavCorr: '0.999724 (lh0)', maxWavMae: '6.08e-4 (lh0)' },
] as const;

export const TRACT2AREA_ZONE_METRICS = [
  { zone: 'min_oral（口腔主声道最小截面积）', valR2: 0.99787, role: '段 16..49：闭塞与元音收窄检验核心指标' },
  { zone: 'min_labial（唇部调音区最小截面积）', valR2: 0.99494, role: '段 46..49：[p, b, m, f, v] 与圆唇收窄约束' },
  { zone: 'min_coronal（舌冠调音区最小截面积）', valR2: 0.99748, role: '段 36..45：[t, d, s, z, ʃ, r] 齿龈闭塞与颤音约束' },
  { zone: 'min_dorsal（舌背调音区最小截面积）', valR2: 0.99919, role: '段 22..35：硬腭与软腭 [c, ɟ, ɲ, k, ɡ, x, ŋ] 闭塞与收窄' },
  { zone: 'min_pharynx（咽腔调音区最小截面积）', valR2: 0.99892, role: '段 6..21：TRX/TRY 咽腔收窄与小舌擦颤音约束' },
  { zone: 'nasal_port（腭咽口截面积）', valR2: 0.99992, role: '腭咽通道耦合开合与开口度 VO 精确校核' },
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
    variant: 'Core 1.0 v3_robust（16k 抗噪声底座）',
    trainHours: '105.72 h',
    guidedAcc: '80.68%',
    autoAcc: '80.45%',
    langAcc: '99.50%',
    feat32F1: '0.8715',
    bnd20F1: '0.8681',
    timitMae: '8.25 ms (中位 0.0)',
    zhPhoneMae: '8.96 ms (音节 11.6 ms)',
    multiMae: '19.66 ms',
    noiseStress: '内部 sp_fp 0.0002 / 留出 E1 -36 dB 0.03958 / 紧音 240 帧',
  },
  {
    variant: 'Core 2.2 (12,000 步音位变体路由精调)',
    trainHours: '105.72 h + 三向锚点',
    guidedAcc: '82.07%',
    autoAcc: '81.91%',
    langAcc: '99.77%',
    feat32F1: '0.8857 (35D)',
    bnd20F1: '0.8787',
    timitMae: '7.99 ms',
    zhPhoneMae: '8.76 ms',
    multiMae: '22.64 ms',
    noiseStress: '内部 sp_fp 0.0001 / 留出 E1 -36 dB 0.00365 / 紧音 0 帧',
  },
] as const;

export const VOX2SPK_ABLATION_ROWS = [
  {
    variant: 'Vox2Spk-v3.1（当前冻结沿用）',
    unseenEer: '3.03%',
    crossPhon: '0.7269',
    jvsMargin: '+0.5468',
    sameGen: '0.7015',
    diffCos: '0.1801',
    dpdfCos: '0.9214 (EER 0.00%)',
    decision: '跨发声态分离边界最高，Core 1.0 与 Core 2.2 均冻结沿用',
  },
  {
    variant: 'Vox2Spk-v3.3（11,317 人全库 6k 最小 EER）',
    unseenEer: '2.27%',
    crossPhon: '0.4452',
    jvsMargin: '+0.3898',
    sameGen: '0.6033',
    diffCos: '0.0553',
    dpdfCos: '0.8968 (EER 0.00%)',
    decision: 'EER 较低但跨发声态分离边界下降 0.1570，未获采用',
  },
  {
    variant: 'Vox2Spk-v3.3（11,317 人全库 14k 终步）',
    unseenEer: '3.03%',
    crossPhon: '0.4478 (s=13k)',
    jvsMargin: '+0.4052 (s=13k)',
    sameGen: '0.5997 (s=13k)',
    diffCos: '0.0425',
    dpdfCos: '0.8976 (EER 0.00%)',
    decision: '显示扩大说话人池在跨发声态下存在聚类边界收缩代价',
  },
] as const;

export const UCLA_EGG_7LANG_ROWS = [
  { lang: '僰语 (Bo，彝语支)', bannedSpks: 'F1, M1', activeSpks: 'M1', clips: 47, modal: 23, creakyDp: 9, contrast: 15, frames: '1,819 (1,198)', sec: '36.38 s' },
  { lang: '绿春哈尼语 (Luchun Hani)', bannedSpks: 'F1, M1', activeSpks: 'F1, M1', clips: 53, modal: 25, creakyDp: 10, contrast: 18, frames: '1,578 (1,493)', sec: '31.56 s' },
  { lang: '彝语 (Yi)', bannedSpks: 'F1, M1', activeSpks: 'F1, M1', clips: 27, modal: 10, creakyDp: 10, contrast: 7, frames: '991 (842)', sec: '19.82 s' },
  { lang: '汉语普通话 (Mandarin)', bannedSpks: 'F1, M1', activeSpks: 'F1, M1', clips: 13, modal: 2, creakyDp: 10, contrast: 1, frames: '510 (459)', sec: '10.20 s' },
  { lang: '苗语 (Miao)', bannedSpks: 'liuhua', activeSpks: 'liuhua', clips: 10, modal: 0, creakyDp: 10, contrast: 0, frames: '2,403 (2,356)', sec: '48.06 s' },
  { lang: '古吉拉特语 (Gujarati)', bannedSpks: 'F2', activeSpks: 'F2', clips: 9, modal: 0, creakyDp: 9, contrast: 0, frames: '2,700 (2,556)', sec: '54.00 s' },
  { lang: '萨波特克语 (Zapotec)', bannedSpks: 'Speaker1, Speaker2', activeSpks: 'Speaker1', clips: 2, modal: 0, creakyDp: 2, contrast: 0, frames: '47 (45)', sec: '0.94 s' },
] as const;

export const USC_EMA_TEACHER_VS_M27_ROWS = [
  { pair: 'JAWy ↔ JA（下颌开口度）', m27AbsR: '0.3786', m33TeacherAbsR: '0.4543', delta: '+0.0756', note: 'Core 2.2 提升至 0.5112（Core 1.0 学生模型 0.5085）' },
  { pair: 'LipAperture ↔ LD（双唇间距）', m27AbsR: '0.7254', m33TeacherAbsR: '0.6821', delta: '-0.0433', note: '双唇闭塞与唇廓动态对齐' },
  { pair: 'TDx ↔ TCX（舌背前后 ↔ 舌体中心前后）', m27AbsR: '0.4934', m33TeacherAbsR: '0.4832', delta: '-0.0101', note: '前后元音舌体水平位移' },
  { pair: 'TDy ↔ TCY（舌背高低 ↔ 舌体中心高低）', m27AbsR: '0.6641', m33TeacherAbsR: '0.5935', delta: '-0.0706', note: '舌背在硬软腭区的垂向拱高运动' },
  { pair: 'TBx ↔ TBX（舌体前部 ↔ 舌叶前后）', m27AbsR: '0.5496', m33TeacherAbsR: '0.4572', delta: '-0.0924', note: '硬腭区舌叶动态推移' },
  { pair: 'TBy ↔ TBY（舌体前部 ↔ 舌叶高低）', m27AbsR: '0.5796', m33TeacherAbsR: '0.7057', delta: '+0.1261', note: 'M33 独立舌根参数使舌叶垂向相关性提升' },
  { pair: 'TTx ↔ TTX（舌尖前后）', m27AbsR: '0.6653', m33TeacherAbsR: '0.6128', delta: '-0.0525', note: '齿龈与卷舌前移控制' },
  { pair: 'TTy ↔ TTY（舌尖高低）', m27AbsR: '0.4328 (abs 0.4352)', m33TeacherAbsR: '0.4441', delta: '+0.0089', note: '齿龈塞音与闪/颤音抬升' },
] as const;

export interface Core22ThreeGenRow {
  benchmark: string;
  core1: string;
  core21: string;
  core22: string;
  note: string;
}

/** Core 1.0.0 / Core 2.1 / Core 2.2 三代盲测关键对比（源自 core22_eval_results.json）。 */
export const CORE22_THREE_GEN_PHYSIO_ROWS: readonly Core22ThreeGenRow[] = [
  { benchmark: 'EMA 4 人 JA 下颌开口相关性 (PCC ↑)', core1: '0.5085', core21: '0.5123', core22: '0.5112', note: '高于 Core 1.0.0 基线' },
  { benchmark: 'EMA 留出说话人 0-DOF 6 通道 / 8 通道 PCC ↑', core1: '0.3835 / 0.3776', core21: '0.3969 / 0.3950', core22: '0.3912 / 0.3871', note: '跨说话人免标定相关性稳定优于 Core 1.0.0' },
  { benchmark: 'EMA 辅音 9-DOF 舌位相关性 (PCC ↑)', core1: '0.6054', core21: '0.6017', core22: '0.6081', note: '三代盲测最高，且方言音色保持从 0.8934 恢复至 0.9207' },
  { benchmark: 'rtMRI 10 人原始轮廓相关性 (mean r ↑)', core1: '0.3808', core21: '0.3991', core22: '0.3861', note: 'DPDFNet 降噪后三代依次为 0.3984 / 0.3981 / 0.3969' },
  { benchmark: 'rtMRI F5 / M5 元音空间面积 (VSA ↑)', core1: '0.1676 / 0.1570', core21: '0.1473 / 0.1205', core22: '0.1629 / 0.1550', note: '修复了 Core 2.1 的元音空间面积压缩问题' },
  { benchmark: 'UCLA EGG 7 语种周期倍增 ROC-AUC ↑', core1: '0.7639', core21: '0.7344', core22: '0.7711', note: '三代对照最高，常态嗓音误报率维持 0.0（中位数 0.0135）' },
  { benchmark: '5 曲真声闭环重合成 PESQ ↑ / 停顿 SNR ↑', core1: '1.798 / 24.10 dB', core21: '1.731 / 25.32 dB', core22: '1.819 / 26.36 dB', note: '50 Hz 伪影显著度 CB 压至 6.27 dB；全句 LSD 为 16.97 dB' },
  { benchmark: '2×2 正交消融（C22 T3+V5 vs C1 T3+C22 V5 PESQ）', core1: '1.798 (C1+C1)', core21: '1.765 (C22+C1)', core22: '1.819 (C22+C22)', note: 'C1 T3+C22 V5 后向兼容组合 PESQ 1.815 / STOI 0.7903' },
];

export const CORE22_BY_PLACE_9_ROWS: readonly Core22ThreeGenRow[] = [
  { benchmark: '双唇 (Bilabial, n=68)', core1: '0.8676', core21: '0.8824', core22: '0.8676', note: '基于 50 段口咽主声道截面积定位' },
  { benchmark: '齿音与齿龈音 (Dental/Alveolar, n=40)', core1: '0.7500', core21: '0.8250', core22: '0.7250', note: '50 段截面积部位定位准确率' },
  { benchmark: '卷舌音 (Retroflex, n=30)', core1: '0.6667', core21: '0.5667', core22: '0.6333', note: '较 Core 2.1 回升 +0.0666' },
  { benchmark: '龈后音 (Postalveolar, n=30)', core1: '0.9000', core21: '0.8000', core22: '0.9000', note: '恢复至 0.9000 基线' },
  { benchmark: '龈腭音 (Alveolo-palatal, n=2)', core1: '1.0000', core21: '1.0000', core22: '1.0000', note: '样本量 n=2，全对' },
  { benchmark: '硬腭音 (Palatal, n=28)', core1: '0.1429', core21: '0.2857', core22: '0.1429', note: '受 50 段口咽声道分区边界（段 33..37）与舌背合并评测制约' },
  { benchmark: '软腭音 (Velar, n=30)', core1: '0.3000', core21: '0.8333', core22: '0.8333', note: '较 Core 1.0 提升 +0.5333（误判双唇由 0.6333 降至 0.1333）' },
  { benchmark: '小舌音 (Uvular, n=28)', core1: '0.4286', core21: '0.9643', core22: '0.8571', note: '显著优于 Core 1.0 基线' },
  { benchmark: '咽音与声门塞音 (Pharyngeal/Glottal, e14 n=8)', core1: '1.0000', core21: '0.6250', core22: '0.7500', note: '按咽声门塞音 8 条独立 e14 几何定位口径统计（tube 计为 0）' },
  { benchmark: 'IPA 213 总体闭环软腭/小舌/龈后部位 (n=60) ↑', core1: '0.5167', core21: '0.7667', core22: '0.7833', note: '全辅音截面积部位准确率依次为 0.6289 / 0.7578 / 0.7305' },
];

export const CORE22_PHONETIC_PROBES_ROWS: readonly Core22ThreeGenRow[] = [
  { benchmark: '浊软腭塞音 [aɡa / oɡo / uɡu] 对齐后验 ↑', core1: '0.895 / 0.201 / 0.025', core21: '0.943 / 0.941 / 0.950', core22: '0.940 / 0.983 / 0.968', note: 'Core 2.2 非预期腭咽闭合泄漏后验 ≤0.0007，软腭闭塞稳定' },
  { benchmark: '清不送气塞音 [apa / ata / aka] 对齐后验 ↑', core1: '0.560 / 0.026 / 0.875', core21: '0.719 / 0.013 / 0.839', core22: '0.955 / 0.875 / 0.942', note: 'Core 2.2 闭塞持阻期低频浊声泄漏降至 -32.1..-32.5 dB' },
  { benchmark: '清送气塞音 [apʰa (60ms VOT) / atʰa / akʰa] ↑', core1: '0.313 / 0.797 / 0.577', core21: '0.400 / 0.721 / 0.397', core22: '0.270 / 0.811 / 0.583', note: '闭塞段能量压至 -36.9..-38.9 dB；80–100 ms VOT [apʰa] 达 0.704–0.756，句首 #pʰa 0.891' },
  { benchmark: '韩语归并 U+0348 后阻音 [ap͈a / at͈a / ak͈a -> 松音] ↑', core1: '0.000 / 0.000 / 0.000', core21: '0.620 / 0.021 / 0.476', core22: '0.947 / 0.886 / 0.937', note: 'U+0348 预测帧为 0，在松音对应槽位稳定激活' },
  { benchmark: '7 组清擦音能量与对齐后验 [f/θ/x/h/s/ʂ/ɕ]', core1: 'aʂa=0.045 / aɕa=0.428', core21: '—', core22: 'asa=0.988 / afa=0.951 / aɕa=0.599 / aʂa=0.418', note: '全 7 组高频湍流维持（-24.5..-15.4 dB）；非咝弱擦音 θ/x/h 后验仍低（0.120/0.202/0.068）' },
  { benchmark: '中古汉语疑母 [ŋa / ŋɔ] 与韵尾 [aŋ] 舌背闭塞面积 ↓', core1: '0.3686 / 0.3764 / 0.3614', core21: '0.5484 (onset_nga)', core22: '0.0294 / 0.0162 / 0.0154 cm²', note: '腭咽口中位开启 0.3620 cm²；清软腭鼻音 [ŋ̊] 达 0.0106 cm²' },
  { benchmark: '60 ms 短停顿 [a sil a] 相对残余 RMS ↓', core1: '-13.15 dB', core21: '-12.00 dB', core22: '-13.81 dB', note: '残余峰值 0.14781，优于前两代基线' },
  { benchmark: '宽范围基频 55 / 240 / 440 / 645 / 880 / 1568 Hz HNR (dB)', core1: '18.8 / 23.8 / 37.8 / 35.8 / 37.5 / 39.4', core21: '19.4 / 24.4 / 38.0 / 35.9 / 40.6 / 44.4', core22: '18.5 / 23.8 / 37.9 / 35.1 / 38.8 / 41.6', note: '600→690 Hz 过渡跳变 0.75 dB，各频点基频偏差 < 3%' },
];

export const REPORT_LIMITATIONS: readonly { title: string; detail: string }[] = [
  {
    title: '1. 纯肺部呼气气流、分段常目标 qTA 与韩语韵律替换边界',
    detail: 'VocalTractLab 2.4 与 M33 训练数据均严格限定于肺部呼气气流（pulmonic egressive）音段，32 维特征中的声门气流与软腭吸气气流（搭嘴音）仅作符号解析兼容，不具备对应非肺部腔室压缩模拟能力；qTA 基线采用零阶保持分段常目标（C¹ 过渡），跨音段斜率由神经网络残差补偿；韩语去除段级 U+0348 后，紧音的高喉部紧喉质地简化为不送气松音与重音短语（AP）首音音高抬升的组合近似。',
  },
  {
    title: '2. 600–3200 Hz 超高基频与 < 80 Hz 极低嘎裂的物理外推性质',
    detail: '实测训练数据覆盖 20–1200 Hz；神经声码器在 600–3200 Hz（哨音声区与高音女高音）采用 240 Hz 探测反卷积与经验性 F1–F0 共振峰调谐及 3150 Hz 歌手共振峰增益，在 < 80 Hz 极低嘎裂区采用 160 Hz 中性探测包络重锚，均属于工程物理外推；此外前代 Core 1.0 V5 基座在连续突变扫描中的采样最大跳变为 1.1321（实合成流通过 5–60 Pa 软膝衰减与 18 ms 汉宁平滑抑制瞬态不连续伪影），且全仓评测均为客观声学与生理指标，未组织外部人类主观 MOS 众测。',
  },
  {
    title: '3. 跨说话人 EMA / rtMRI 映射及 50 段声道硬腭分区边界效应',
    detail: 'EMA（4 人）与 rtMRI（10 人）评估均基于规范化 JD2 相对几何空间的线性或 9-DOF 仿射标定，未针对测试说话人重构个体三维下颌与硬腭穹隆结构；另外 213 条 IPA 实录的 50 段声道定位检验中硬腭区仍存在段 33..37 边界归并效应（Core 2.2 硬腭部位准确率为 0.1429）。',
  },
  {
    title: '4. Core 2.2 独立三代盲测中 2 项未达预设阈值的透明披露（60 / 62 达标）',
    detail: '① 9 条真人 EGG VoQS 闭环重合成激活段绝对谱距离 real_voqs_active_lsd_db 实测为 16.77 dB（超出 <= Core 1.0 16.01 + 0.50 dB 容差计 0.26 dB），主因整体相对原录音电平增益偏高 +0.88 dB（+14.64 vs +13.76 dB），而电平对齐后的频谱包络误差 active_shape_lsd_db 为 11.82 dB，优于 Core 1.0（11.85 dB）与 Core 2.1（12.00 dB）；② 留出 15 名 JVS 说话人 227 处词中 /ɡ/ 的鼻浊音化（bidakuon）检出率为 0.5419（123 处纯 [ŋ]，0 处 [ɣ/ɰ] 误判），低于预设 0.60 阈值，但如实反映了现代东京日语词中 /ɡ/ 与 [ŋ] 并存的语言学变体分布（Core 2.1 的 0.9339 中混杂了 130 帧擦音 [ɣ] 误判）。',
  },
  {
    title: '5. 特定音段与极端发声态下的 5 项已知性能局限',
    detail: '① 极端紧声实录 main-T256（V͈）在 Core 2.2 下的说话人余弦相似度从 Core 1.0 的 0.9187 降至 0.8280（其余 8 条分布在 0.8793..0.9958，含 main-T250 为 0.8793、main-T249 为 0.9351，其余 6 条位于 0.9638..0.9958，全集均值 0.9482）；② 60 ms 短除阻双唇送气 [apʰa] 单窗对齐后验为 0.2699（80–100 ms 长 VOT 恢复至 0.7035–0.7563，句首 #pʰa 达 0.8905）；③ 40 ms 短除阻合成 [ada] 闭塞期浊声稳定（+6.29 dB），但 Core 2.2 音素对齐模型产生边音 [l] 竞争（p_d=0.5529 vs p_l=0.8693）；④ 清齿龈鼻音 [a n̥ a] 口腔闭合达 0.0017 cm²，但腭咽口开度中位数为 0.0404 cm²，窄于 [m̥]（0.1319 cm²）与 [ŋ̊]（0.1365 cm²）；⑤ 非咝弱清擦音 [θ/x/h] 虽保持湍流声能，但帧级对齐后验偏低（0.1200 / 0.2022 / 0.0684）。',
  },
  {
    title: '6. 语料统计溯源与声纹子集历史例外披露',
    detail: '多语大池的早期第三方分源小时统计（如 AISHELL-3 59.61 h 与 KeSpeech 106.29 h）转引自建库归档清单，未重写已挂载外盘；Seoul Corpus 在 Core 2.2 对齐、韵律与协同发音全管线中严格隔离 s37..s40，而冻结沿用的 Vox2Spk-v3.1 脚本曾使用全量 40 人及受限 Ainu Folklore 2 人子集（各不进入其余 6 模型与发行包）。',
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

/** 9 项 ONNX 槽位输入输出张量契约（严格匹配 `engine/model_registry_runtime.py`）。 */
export const ONNX_SLOT_CONTRACTS: readonly OnnxSlotContractRow[] = [
  {
    name: 'Vox2Tract-Lite',
    slug: 'vox2tract_lite',
    inputs: 'acoustic_165 (B,T,165) float32 + pitch_4 (B,T,4) float32',
    outputs: 'm33_norm (B,T,33) float32, areas65_log1p (B,T,65) float32',
    patterns: 'vox2tract / inverter / m27_invert',
    fallback: '卸载后声道反演接口返回 503 model_unloaded（运行时保留向后兼容旧 27D 接口）',
  },
  {
    name: 'Vox2Align-Lite v2',
    slug: 'vox2align_lite_v2',
    inputs: 'acoustic_165 (B,T,165) float32 + pitch_4 (B,T,4) float32 + lang_id (B,) int64',
    outputs: 'phone_frame_logits (B,T,252), phone_ctc_logits (B,T,252), feat32_logits (B,T,32), bnd_logits (B,T,2), speech_logit (B,T), lang_logits (B,T,10)（兼容旧版 boundary_logits / speech_mask_logit）',
    patterns: 'vox2align / align_v2 / align_m33 / aligner',
    fallback: '默认装载执行 252 严式 IPA 对齐与语音活动检测（VAD）；支持针对方言微调后独立替换',
  },
  {
    name: 'Tract2Vox-Lite',
    slug: 'tract2vox_lite',
    inputs: 'm33_norm (B,T,33) + f0_hz (B,T) + voiced (B,T) + spk_emb (B,512) + exc_log_mag (B,513,2T+1) float32',
    outputs: 'log_mag (B,513,2T+1), delta_cos (B,513,2T+1), delta_sin (B,513,2T+1), free_cos (B,513,2T+1), free_sin (B,513,2T+1), noise_log_mag (B,513,2T+1)',
    patterns: 'tract2vox / vocoder',
    fallback: '由纯 NumPy / TypeScript 在计算图外执行因果最小相位 TD-FIR 噪声滤波与 24 kHz iSTFT；卸载后退回 VTL 2.4 原生物理声道合成',
  },
  {
    name: 'Vox2Spk-Lite',
    slug: 'vox2spk_lite',
    inputs: 'log_mel (B,80,T) float32（逐句对数梅尔谱均值归一化）',
    outputs: 'spk_emb (B,512) float32（L2 归一化单位球面说话人嵌入）',
    patterns: 'vox2spk / spk_enc / speaker',
    fallback: '卸载后仅可使用内置 .spk.json 说话人音色档案',
  },
  {
    name: 'IPA2Tract-Lite',
    slug: 'ipa2tract_lite',
    inputs: 'cond_108 (B,T,108) + x_base_33 (B,T,33) + pin_mask_33 (B,T,33) float32',
    outputs: 'm33_norm (B,T,33) float32（输出限幅至 [-1, 1]）',
    patterns: 'ipa2tract / keyframe_tract',
    fallback: '卸载后协同发音自动退回 Xu Yi 3 阶临界阻尼 qTA 解析物理基线（兼容 104 维历史输入）',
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
    fallback: '卸载后文本编译自动切换至规则音长与韵律策略',
  },
  {
    name: 'Tract2Area-Proxy',
    slug: 'tract2area_proxy',
    inputs: 'tract20_norm (B,T,20) float32',
    outputs: 'area_cm2 (B,T,6) float32（6 区最小截面积）, areas50_cm2 (B,T,50) float32（50 段口咽主声道截面积）',
    patterns: 'tract2area / tube_proxy / area_proxy',
    fallback: '卸载后跳过局部收窄与声道轮廓自相交检验（兼容 17 维历史输入）',
  },
  {
    name: 'SwiftF0',
    slug: 'swiftf0',
    inputs: 'audio (1,L) float32 + fmin scalar float32 + fmax scalar float32',
    outputs: 'pitch (1,T) float64 + confidence (1,T) float32',
    patterns: 'swift-f0 / swift_f0 / swiftf0',
    fallback: '卸载后声道反演与实录分析无法自动追踪基频曲线',
  },
];

export const SELF_TRAINED_ONNX_CONTRACTS: readonly OnnxSlotContractRow[] = ONNX_SLOT_CONTRACTS.filter(
  (c) => c.slug !== 'dpdfnet' && c.slug !== 'swiftf0',
);

export interface RetrainingRecipe {
  id: string;
  scenario: string;
  difficulty: 'Core 2.2 · 上游分析与规划' | 'Core 2.2 · 声码器微调与全栈盲测';
  targetModels: string;
  corpusReq: string;
  steps: string[];
  commands: string;
}

export const RETRAINING_RECIPES: readonly RetrainingRecipe[] = [
  {
    id: 'rec-core22-upstream',
    scenario: '场景 A · 复现 Core 2.2 上游声道反演、反事实契约构建、音素对齐与协同发音/韵律精调',
    difficulty: 'Core 2.2 · 上游分析与规划',
    targetModels: 'Vox2Tract-Lite (12.04M) + Vox2Align-Lite v2 (19.29M) + IPA2Tract-Lite (11.11M) + Text2Prosody-Lite (6.37M)',
    corpusReq: 'Core 1.0 冻结检查点、16 kHz / 24 kHz 多语实录池及物理合成池；单卡 24 GB VRAM 按单向无环顺序依次执行与导出。',
    steps: [
      '从冻结 Core 1.0 权重执行 train_vox2tract_core22.py（15,000 步）重构声道部位与声源精调检查点并导出 ONNX。',
      '运行 build_d2_v22_f2b.py 生成 2,754 条三向喉部对立合成锚点集，再运行 prep_core22_clean_cache.py 提取无模型波形物理判据并生成 78,009 / 2,582 洁净契约数据。',
      '依次执行 train_vox2align_core22.py（12,000 步）、train_ipa2tract_core22.py（8,000 步）与 train_text2prosody_core22.py（8,000 步）完成级联微调与 ONNX 导出。',
    ],
    commands: `# 1. 阶段 1：Vox2Tract-Lite Core 2.2 精调与导出
python -B experiments/m33_v2/train_vox2tract_core22.py --steps 15000 --lr 5.2e-5

# 2. 阶段 2：构建三向对立锚点与多语洁净契约缓存
python -B experiments/m33_v2/build_d2_v22_f2b.py
python -B experiments/m33_v2/prep_core22_clean_cache.py

# 3. 阶段 3 & 4：Vox2Align-Lite v2、IPA2Tract-Lite 与 Text2Prosody-Lite 级联精调
python -B experiments/m33_v2/train_vox2align_core22.py --steps 12000 --lr 1.6e-4
python -B experiments/m33_v2/train_ipa2tract_core22.py --steps 8000 --lr 1.0e-4
python -B experiments/m33_v2/train_text2prosody_core22.py --steps 8000 --lr 1.0e-4`,
  },
  {
    id: 'rec-core22-vocoder-eval',
    scenario: '场景 B · 复现 Core 2.2 24 kHz 混合时域声码器精调、9 槽位联调与三代独立盲测',
    difficulty: 'Core 2.2 · 声码器微调与全栈盲测',
    targetModels: 'Tract2Vox-Lite V5-Hybrid-TD-FIR (22.75M) + 全 9 槽位暂存集成与三代评测',
    corpusReq: '阶段 1–4 产出检查点、24 kHz/16 kHz 多发声态池与独立保留盲测集（EMA / rtMRI / UCLA-EGG / 213 IPA 实录）。',
    steps: [
      '运行 train_tract2vox_core22.py（3,000 步）执行跨域闭塞域不变微调，导出 FP16s ONNX 与含 v5_td_fir_hnm: true 的参数侧写 JSON。',
      '运行 verify_core22_staging.py 在纯 CPU 与零 PyTorch 环境下验证全部 9 槽位张量契约与三条端到端链路。',
      '运行 eval_core22_e1.py 在完全未训练的独立盲测集上对比 Core 1.0.0、Core 2.1 与 Core 2.2 的四大科学评测维度与 2×2 正交消融。',
    ],
    commands: `# 1. 阶段 5：Tract2Vox-Lite Core 2.2 V5 跨域闭塞不变精调与导出
python -B experiments/m33_v2/train_tract2vox_core22.py --steps 3000 --lr 1.5e-5

# 2. 阶段 6：9 槽位纯 CPU 暂存联调与三代独立盲测对照评测
python -B experiments/m33_v2/verify_core22_staging.py
python -B experiments/m33_v2/eval_core22_e1.py`,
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
    purpose: '查询本地 ONNX 模型槽位状态、参数量、内存驻留与外置来源（含 7 项自研 M33 模型）',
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
    payload: '单文件：{ "path": "<local-path>.onnx", "name"?: "slot" }；目录：{ "folder": "<local-dir>", "mount": true }',
  },
  {
    method: 'POST',
    path: '/api/models/local/mount-binary',
    purpose: '接收浏览器上传的 .onnx 二进制流，自动校验契约并暂存至本地缓存',
    payload: 'Query: ?filename=custom.onnx&name=<slot>，Body: octet-stream（1 KB – 64 MiB）',
  },
  {
    method: 'POST',
    path: '/api/models/local/reset',
    purpose: '解除外置覆盖，恢复对应槽位或全部槽位为内置默认 M33 ONNX 权重',
    payload: '{ "name": "Tract2Vox-Lite" } 或 { "all": true }',
  },
];

const SOURCE_LABEL_KEYS: Record<string, string> = {
  'VTL 后端源码': 'repd.srclbl.vtlBackend',
  'VoxFigura 仓库': 'repd.srclbl.vfRepo',
  'NeurIPS 2021 论文': 'repd.srclbl.neurips21',
  '数据许可': 'repd.srclbl.dataLic',
  'JSUT 官网': 'repd.srclbl.jsutWeb',
  'arXiv 论文': 'repd.srclbl.arxiv',
  'JVS 官网': 'repd.srclbl.jvsWeb',
  'KCI 论文': 'repd.srclbl.kci',
  'Expresso 官网': 'repd.srclbl.expressoWeb',
  'Interspeech 2023 论文': 'repd.srclbl.is23',
  'NeurIPS 2024 论文': 'repd.srclbl.neurips24',
  'M4Singer 官网': 'repd.srclbl.m4Web',
  'NeurIPS 2022 论文': 'repd.srclbl.neurips22',
  'Opencpop 官网': 'repd.srclbl.openWeb',
  'Interspeech 2022 论文': 'repd.srclbl.is22',
  'USC-TIMIT 官网': 'repd.srclbl.uscWeb',
  'PhoneticToolbox 参考库': 'repd.srclbl.ptbRef',
};

function initLocalizedReportBindings(): void {
  // 1. LOCAL_MODEL_SPECS (and shared SELF_TRAINED_MODEL_SPECS)
  const localSlugs = ['v2t', 'v2a', 't2v', 'v2s', 'i2t', 'dpdf', 't2p', 't2a', 'sf0'] as const;
  LOCAL_MODEL_SPECS.forEach((m, i) => {
    const slug = localSlugs[i];
    if (!slug) return;
    bindField(m, 'role', `repd.local.${slug}.role`);
    bindField(m, 'pipelineStage', `repd.local.${slug}.stage`);
    bindField(m, 'trainSteps', `repd.local.${slug}.steps`);
    bindField(m, 'bestMetric', `repd.local.${slug}.metric`);
    if (m.webModules) bindField(m, 'webModules', `repd.local.${slug}.web`);
  });

  // 2. MODEL_TRAINING_REPORT_META
  bindField(MODEL_TRAINING_REPORT_META, 'version', 'repd.meta.version');
  bindField(MODEL_TRAINING_REPORT_META, 'suiteName', 'repd.meta.suiteName');
  bindField(MODEL_TRAINING_REPORT_META, 'geometryStandard', 'repd.meta.geometryStandard');
  bindField(MODEL_TRAINING_REPORT_META, 'hardwareEnv', 'repd.meta.hardwareEnv');
  bindField(MODEL_TRAINING_REPORT_META, 'cpuBenchmarkProtocol', 'repd.meta.cpuBenchmarkProtocol');
  bindField(MODEL_TRAINING_REPORT_META, 'updatedNote', 'repd.meta.updatedNote');

  // 3. FULL_MODEL_ZOO
  const zooSlugs = ['v2t', 'v2a', 't2v', 'v2s', 'i2t', 't2p', 't2a'] as const;
  FULL_MODEL_ZOO.forEach((m, i) => {
    const slug = zooSlugs[i];
    if (!slug) return;
    bindField(m, 'arch', `repd.zoo.${slug}.arch`);
    bindField(m, 'schedule', `repd.zoo.${slug}.sched`);
    bindField(m, 'webUsage', `repd.zoo.${slug}.usage`);
    bindField(m, 'metrics', `repd.zoo.${slug}.metrics`);
  });

  // 4. CORE22_CASCADE_STAGES
  CORE22_CASCADE_STAGES.forEach((st, i) => {
    bindField(st, 'stage', `repd.cascade.${i}.stage`);
    bindField(st, 'target', `repd.cascade.${i}.target`);
    bindField(st, 'upstreamDeps', `repd.cascade.${i}.deps`);
    bindField(st, 'objectiveAndMethod', `repd.cascade.${i}.method`);
    bindField(st, 'verificationOutcome', `repd.cascade.${i}.out`);
  });

  // 5. MODEL_ARCHITECTURE_LAYERS
  MODEL_ARCHITECTURE_LAYERS.forEach((a, i) => {
    const slug = zooSlugs[i];
    if (!slug) return;
    bindField(a, 'stage', `repd.layer.${slug}.stage`);
    bindField(a, 'family', `repd.layer.${slug}.fam`);
    if (slug !== 't2a') bindField(a, 'cnn', `repd.layer.${slug}.cnn`);
    if (slug === 'v2t' || slug === 'v2a' || slug === 't2v' || slug === 'v2s') {
      bindField(a, 'rnn', 'repd.layer.v2t.rnn');
    } else if (slug === 'i2t' || slug === 't2p') {
      bindField(a, 'rnn', `repd.layer.${slug}.rnn`);
    }
    if (slug !== 't2a') bindField(a, 'attention', `repd.layer.${slug}.attn`);
    bindField(a, 'linear', `repd.layer.${slug}.lin`);
    bindField(a, 'highlight', `repd.layer.${slug}.high`);
  });

  // 6. M33_PARAMETER_SPECS (keep `group` canonical for filters)
  M33_PARAMETER_SPECS.forEach((p) => {
    const codeKey = p.code.toLowerCase();
    bindField(p, 'meaning', `repd.m33.${codeKey}`);
    if (p.idx === 33) {
      bindField(p, 'max', 'repd.m33.f0.max');
      bindField(p, 'norm', 'repd.m33.f0.norm');
    } else {
      bindField(p, 'norm', 'repd.m33.norm.lin');
    }
  });

  // 7. IPA32_FEATURE_SPECS (keep `group` canonical for filters)
  const ipa32ExKeys = new Set(['manner_stop', 'vowel_height', 'vowel_backness', 'airstream_glottalic']);
  IPA32_FEATURE_SPECS.forEach((f) => {
    bindField(f, 'meaning', `repd.ipa32.${f.key}`);
    if (ipa32ExKeys.has(f.key)) bindField(f, 'examples', `repd.ipa32.${f.key}.ex`);
  });

  // 8. IPA35_TRAINING_EXTENSION_SPECS
  const ipa35Slugs = ['stiff', 'trill', 'lenis'] as const;
  IPA35_TRAINING_EXTENSION_SPECS.forEach((e, i) => {
    const slug = ipa35Slugs[i];
    if (!slug) return;
    bindField(e, 'purpose', `repd.ipa35.${slug}.purp`);
    if (slug === 'stiff' || slug === 'lenis') bindField(e, 'examples', `repd.ipa35.${slug}.ex`);
  });

  // 9. FULL_CORPUS_INVENTORY (keep `category` canonical for filters & tests)
  const corpusNameIndices = new Set([0, 1, 2, 3, 4, 6, 13, 16, 23, 30, 31, 32, 33, 34, 35, 36, 37, 38]);
  const corpusUsedKeyMap: Record<number, string> = {
    1: 'repd.c.1.used',
    2: 'repd.c.2.used',
    5: 'repd.c.5.used',
    6: 'repd.c.6.used',
    7: 'repd.c.5.used',
    8: 'repd.c.5.used',
    9: 'repd.c.9.used',
    10: 'repd.c.5.used',
    11: 'repd.c.5.used',
    12: 'repd.c.12.used',
    13: 'repd.c.13.used',
    15: 'repd.c.15.used',
    16: 'repd.c.16.used',
    17: 'repd.c.17.used',
    18: 'repd.c.18.used',
    22: 'repd.c.22.used',
    24: 'repd.c.24.used',
    26: 'repd.c.24.used',
    27: 'repd.c.27.used',
    28: 'repd.c.28.used',
    29: 'repd.c.29.used',
    30: 'repd.c.30.used',
    31: 'repd.c.31.used',
    32: 'repd.c.32.used',
    33: 'repd.c.33.used',
    34: 'repd.c.34.used',
    35: 'repd.c.35.used',
    36: 'repd.c.36.used',
    37: 'repd.c.37.used',
    38: 'repd.c.38.used',
  };
  const corpusSrcKeyMap: Record<number, string> = {
    0: 'repd.c.0.src',
    1: 'repd.c.1.src',
    2: 'repd.c.0.src',
    3: 'repd.c.0.src',
    4: 'repd.c.4.src',
    16: 'repd.c.16.src',
    30: 'repd.c.30.src',
    34: 'repd.c.34.src',
    35: 'repd.c.35.src',
    36: 'repd.c.36.src',
    37: 'repd.c.37.src',
    38: 'repd.c.38.src',
  };
  const seenSources = new WeakSet<object>();
  FULL_CORPUS_INVENTORY.forEach((c, i) => {
    if (corpusNameIndices.has(i)) bindField(c, 'name', `repd.c.${i}.name`);
    bindField(c, 'scale', `repd.c.${i}.scale`);
    if (i !== 36) bindField(c, 'durationOrSpk', `repd.c.${i}.dur`);
    if (corpusUsedKeyMap[i]) bindField(c, 'usedBy', corpusUsedKeyMap[i]);
    bindField(c, 'notes', `repd.c.${i}.notes`);
    if (corpusSrcKeyMap[i]) bindField(c, 'sourceNote', corpusSrcKeyMap[i]);
    if (c.sources) {
      for (const s of c.sources) {
        if (seenSources.has(s)) continue;
        seenSources.add(s);
        const lblKey = SOURCE_LABEL_KEYS[s.label];
        if (lblKey) bindField(s, 'label', lblKey);
      }
    }
  });

  // 10. CORPUS_FAMILY_BREAKDOWN
  const famNameKeys: Record<number, string> = {
    4: 'repd.fam.4',
    6: 'repd.fam.6',
    7: 'repd.fam.7',
    8: 'repd.fam.8',
    9: 'repd.fam.9',
  };
  CORPUS_FAMILY_BREAKDOWN.forEach((row, i) => {
    if (famNameKeys[i]) bindField(row, 'name', famNameKeys[i]);
    bindField(row, 'group', i < 7 ? 'repd.fam.grpReal' : 'repd.fam.grpPhys');
  });

  // 11. TRAINING_CURVES
  TRAINING_CURVES.lossCurves.forEach((c) => {
    bindField(c, 'label', `repd.curve.${c.id}`);
  });
  TRAINING_CURVES.prosody7Lang.forEach((row, i) => {
    bindField(row, 'domain', `repd.pros.${i}`);
  });
  TRAINING_CURVES.vocoderHead2Head.forEach((row, i) => {
    bindField(row, 'metric', `repd.h2h.${i}`);
  });
  const gateNameIndices = [0, 1, 2, 3, 4, 6, 7, 8, 10, 11];
  const gateTargetIndices = new Set([2, 5, 10]);
  TRAINING_CURVES.physioGates.forEach((g, i) => {
    if (gateNameIndices.includes(i)) bindField(g, 'name', `repd.gate.${i}.name`);
    if (gateTargetIndices.has(i)) bindField(g, 'target', `repd.gate.${i}.tgt`);
  });

  // 12. FRONTEND_AND_ROBUSTNESS_SPECS
  const feSlugs = ['165d', 'wf0', 'dpdf'] as const;
  FRONTEND_AND_ROBUSTNESS_SPECS.forEach((fe, i) => {
    const slug = feSlugs[i];
    if (!slug) return;
    bindField(fe, 'title', `repd.fe.${slug}.title`);
    if (slug !== '165d') bindField(fe, 'badge', `repd.fe.${slug}.badge`);
    bindField(fe, 'sourcePath', `repd.fe.${slug}.src`);
    bindStringList(fe, 'details', `repd.fe.${slug}.d`);
  });

  // 13. MODEL_TRAINING_RECIPES_DETAIL
  const recSlugs = ['v2t', 'v2a', 't2v', 'v2s', 'i2t', 't2p', 't2a'] as const;
  MODEL_TRAINING_RECIPES_DETAIL.forEach((rec, i) => {
    const slug = recSlugs[i];
    if (!slug) return;
    bindField(rec, 'name', `repd.rec.${slug}.name`);
    bindField(rec, 'stageLabel', `repd.rec.${slug}.stage`);
    bindField(rec, 'scriptPath', `repd.rec.${slug}.script`);
    bindField(rec, 'initSource', `repd.rec.${slug}.init`);
    if (slug !== 'i2t' && slug !== 't2p' && slug !== 't2a') {
      bindField(rec, 'optimizer', `repd.rec.${slug}.opt`);
    }
    bindField(rec, 'lrSchedule', `repd.rec.${slug}.lrs`);
    bindField(rec, 'batchPrecision', `repd.rec.${slug}.bp`);
    bindField(rec, 'stepsAndClip', `repd.rec.${slug}.sc`);
    bindStringList(rec, 'lossTerms', `repd.rec.${slug}.l`);
    bindStringList(rec, 'samplingAndAug', `repd.rec.${slug}.s`);
    bindField(rec, 'ablationOrNotes', `repd.rec.${slug}.ab`);
  });

  // 14. RUNTIME_DSP_GUARD_SPECS
  const dspSlugs = ['330', '360', '3200', '80', 'viterbi'] as const;
  RUNTIME_DSP_GUARD_SPECS.forEach((d, i) => {
    const slug = dspSlugs[i];
    if (!slug) return;
    bindField(d, 'name', `repd.dsp.${slug}.name`);
    bindField(d, 'triggerRange', `repd.dsp.${slug}.trig`);
    if (slug === '330' || slug === 'viterbi') {
      bindField(d, 'targetSide', `repd.dsp.${slug}.side`);
    } else {
      bindField(d, 'targetSide', 'repd.dsp.360.side');
    }
    bindField(d, 'extraOnnxPass', `repd.dsp.${slug}.cost`);
    bindField(d, 'mechanism', `repd.dsp.${slug}.mech`);
  });

  // 15. EXCLUDED_CORPUS_HYGIENE_RULES
  EXCLUDED_CORPUS_HYGIENE_RULES.forEach((ex, i) => {
    if (i === 4) bindField(ex, 'corpus', 'repd.excl.4.corpus');
    bindField(ex, 'reason', `repd.excl.${i}.reason`);
    bindField(ex, 'policy', `repd.excl.${i}.policy`);
  });

  // 16. VOCODER_FULL_BENCHMARK_ROWS, VOCODER_VOQS_8PRESET_ROWS, VOCODER_ORT_PARITY_ROWS
  VOCODER_FULL_BENCHMARK_ROWS.forEach((r, i) => {
    bindField(r, 'metric', `repd.voc.${i}.m`);
    if (i === 0 || i === 1 || i === 3) bindField(r, 'frozenV5', `repd.voc.${i}.v5`);
    bindField(r, 'notes', `repd.voc.${i}.n`);
  });
  VOCODER_VOQS_8PRESET_ROWS.forEach((r, i) => {
    bindField(r, 'preset', `repd.voqs.${i}`);
  });
  VOCODER_ORT_PARITY_ROWS.forEach((r, i) => {
    bindField(r, 'frames', `repd.ort.${i}.f`);
    bindField(r, 'ortCpuMs', i === 2 ? 'repd.ort.2.ms' : 'repd.ort.numOnly');
  });

  // 17. TRACT2AREA_ZONE_METRICS
  TRACT2AREA_ZONE_METRICS.forEach((r, i) => {
    bindField(r, 'zone', `repd.t2a.${i}.z`);
    bindField(r, 'role', `repd.t2a.${i}.r`);
  });

  // 18. VOX2ALIGN_VERSION_COMPARE & VOX2SPK_ABLATION_ROWS
  VOX2ALIGN_VERSION_COMPARE.forEach((r, i) => {
    bindField(r, 'variant', `repd.v2a.${i}.v`);
    if (i === 3) bindField(r, 'trainHours', 'repd.v2a.3.h');
    if (i === 1 || i === 2) bindField(r, 'timitMae', `repd.v2a.${i}.t`);
    if (i === 2) bindField(r, 'zhPhoneMae', 'repd.v2a.2.z');
    bindField(r, 'noiseStress', `repd.v2a.${i}.n`);
  });
  VOX2SPK_ABLATION_ROWS.forEach((r, i) => {
    bindField(r, 'variant', `repd.v2s.${i}.v`);
    bindField(r, 'decision', `repd.v2s.${i}.d`);
  });

  // 19. UCLA_EGG_7LANG_ROWS & USC_EMA_TEACHER_VS_M27_ROWS
  UCLA_EGG_7LANG_ROWS.forEach((r, i) => {
    bindField(r, 'lang', `repd.ucla.${i}`);
  });
  USC_EMA_TEACHER_VS_M27_ROWS.forEach((r, i) => {
    bindField(r, 'pair', `repd.ema.${i}.p`);
    bindField(r, 'note', `repd.ema.${i}.n`);
  });

  // 20. Three-gen tables & limitations
  CORE22_THREE_GEN_PHYSIO_ROWS.forEach((r, i) => {
    bindField(r, 'benchmark', `repd.g3.${i}.b`);
    bindField(r, 'note', `repd.g3.${i}.n`);
  });
  CORE22_BY_PLACE_9_ROWS.forEach((r, i) => {
    bindField(r, 'benchmark', `repd.pl9.${i}.b`);
    bindField(r, 'note', `repd.pl9.${i}.n`);
  });
  CORE22_PHONETIC_PROBES_ROWS.forEach((r, i) => {
    bindField(r, 'benchmark', `repd.prb.${i}.b`);
    bindField(r, 'note', `repd.prb.${i}.n`);
  });
  REPORT_LIMITATIONS.forEach((r, i) => {
    bindField(r, 'title', `repd.lim.${i}.t`);
    bindField(r, 'detail', `repd.lim.${i}.d`);
  });

  // 21. ONNX_SLOT_CONTRACTS (and shared SELF_TRAINED_ONNX_CONTRACTS)
  const slotInSet = new Set(['vox2spk_lite']);
  const slotOutSet = new Set(['vox2align_lite_v2', 'vox2spk_lite', 'ipa2tract_lite', 'tract2area_proxy']);
  ONNX_SLOT_CONTRACTS.forEach((c) => {
    if (slotInSet.has(c.slug)) bindField(c, 'inputs', `repd.slot.${c.slug}.in`);
    if (slotOutSet.has(c.slug)) bindField(c, 'outputs', `repd.slot.${c.slug}.out`);
    bindField(c, 'fallback', `repd.slot.${c.slug}.fb`);
  });

  // 22. RETRAINING_RECIPES
  const retSlugs = ['up', 'voc'] as const;
  RETRAINING_RECIPES.forEach((r, i) => {
    const slug = retSlugs[i];
    if (!slug) return;
    bindField(r, 'scenario', `repd.ret.${slug}.sc`);
    bindField(r, 'difficulty', `repd.ret.${slug}.diff`);
    if (slug === 'voc') bindField(r, 'targetModels', 'repd.ret.voc.tgt');
    bindField(r, 'corpusReq', `repd.ret.${slug}.req`);
    bindStringList(r, 'steps', `repd.ret.${slug}.s`);
  });

  // 23. ENGINE_LOADING_ENDPOINTS
  ENGINE_LOADING_ENDPOINTS.forEach((ep, i) => {
    bindField(ep, 'purpose', `repd.ep.${i}.p`);
    bindField(ep, 'payload', `repd.ep.${i}.y`);
  });
}

initLocalizedReportBindings();

export function getLocalizedCorpusCategory(category: CorpusRow['category']): string {
  return rp(`rep.cat.${category}`, category);
}

export function getLocalizedM33Group(group: M33ParamSpec['group']): string {
  return rp(`rep.m33grp.${group}`, group);
}

export function getLocalizedIpa32Group(group: Ipa32FeatureSpec['group']): string {
  return rp(`rep.ipaGrp.${group}`, group);
}

export function getLocalizedModelTier(tier: ModelZooRow['tier']): string {
  return rp(`rep.tier.${tier}`, tier);
}

export function getLocalizedGateStatus(status: string): string {
  return rp(`rep.gateStatus.${status}`, status);
}

export function getLocalizedReport() {
  return {
    meta: MODEL_TRAINING_REPORT_META,
    localModels: LOCAL_MODEL_SPECS,
    selfTrainedModels: SELF_TRAINED_MODEL_SPECS,
    modelZoo: FULL_MODEL_ZOO,
    cascadeStages: CORE22_CASCADE_STAGES,
    architectureLayers: MODEL_ARCHITECTURE_LAYERS,
    m33Params: M33_PARAMETER_SPECS,
    ipa32Features: IPA32_FEATURE_SPECS,
    ipa35Extensions: IPA35_TRAINING_EXTENSION_SPECS,
    corpora: FULL_CORPUS_INVENTORY,
    corpusFamilyBreakdown: CORPUS_FAMILY_BREAKDOWN,
    trainingCurves: TRAINING_CURVES,
    frontends: FRONTEND_AND_ROBUSTNESS_SPECS,
    recipes: MODEL_TRAINING_RECIPES_DETAIL,
    runtimeDspGuards: RUNTIME_DSP_GUARD_SPECS,
    excludedCorpora: EXCLUDED_CORPUS_HYGIENE_RULES,
    vocoderBenchmarks: VOCODER_FULL_BENCHMARK_ROWS,
    vocoderVoqsPresets: VOCODER_VOQS_8PRESET_ROWS,
    vocoderOrtParity: VOCODER_ORT_PARITY_ROWS,
    tract2AreaZones: TRACT2AREA_ZONE_METRICS,
    vox2AlignCompare: VOX2ALIGN_VERSION_COMPARE,
    vox2SpkAblations: VOX2SPK_ABLATION_ROWS,
    uclaEgg7Lang: UCLA_EGG_7LANG_ROWS,
    uscEmaCompare: USC_EMA_TEACHER_VS_M27_ROWS,
    threeGenPhysio: CORE22_THREE_GEN_PHYSIO_ROWS,
    byPlace9: CORE22_BY_PLACE_9_ROWS,
    phoneticProbes: CORE22_PHONETIC_PROBES_ROWS,
    limitations: REPORT_LIMITATIONS,
    onnxContracts: SELF_TRAINED_ONNX_CONTRACTS,
    retrainingRecipes: RETRAINING_RECIPES,
    engineEndpoints: ENGINE_LOADING_ENDPOINTS,
  };
}

export function buildTrainingReportMarkdown(): string {
  const v5 = TRAINING_CURVES.vocoderV5Metrics;
  const iv4 = TRAINING_CURVES.ipa2tractV4Metrics;
  const sep = currentLocale.value === 'en' ? '; ' : '；';
  const lines: string[] = [
    rp('repd.md.title', `# {brand} · Core 2.2 (M33) 模型训练与技术报告`, { brand: APP_BRAND_NAME }),
    '',
    rp('repd.md.docVer', `> 文档版本：{v}`, { v: MODEL_TRAINING_REPORT_META.version }),
    rp('repd.md.suite', `> 模型体系：{v}`, { v: MODEL_TRAINING_REPORT_META.suiteName }),
    rp('repd.md.geom', `> 物理控制基准：{v}`, { v: MODEL_TRAINING_REPORT_META.geometryStandard }),
    rp('repd.md.env', `> 训练与推理环境：{v}`, { v: MODEL_TRAINING_REPORT_META.hardwareEnv }),
    '',
    rp('repd.md.h1', '## 1. VoxFigura Core 2.2 (M33 · 24 kHz) 自研 7 模型体系与级联依赖'),
    '',
    `| ${rp('rep.zoo.cModel', '模型名')} | ${rp('rep.zoo.cTier', '演进定位')} | ${rp('rep.zoo.cArch', '核心网络结构')} | ${rp('rep.zoo.cParams', '参数量')} | ${rp('rep.zoo.cSize', '导出体积')} | ${rp('rep.zoo.cSched', '训练与精调周期')} | ${rp('rep.zoo.cUsage', '应用模块')} | ${rp('rep.zoo.cMetrics', '实测核心指标')} |`,
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...FULL_MODEL_ZOO.map(
      (m) => `| ${m.name} | ${getLocalizedModelTier(m.tier)} | ${m.arch} | ${m.params} | ${m.weightSize} | ${m.schedule} | ${m.webUsage} | ${m.metrics} |`,
    ),
    '',
    rp('repd.md.totals', '> 自研 {count} 项纯 ONNX 模型合计 **{params}** 参数、**{size}**（连同第三方前置共 {allParams} / {allSize}），无 PyTorch 运行时依赖。', {
      count: SELF_TRAINED_MODEL_TOTALS.count,
      params: SELF_TRAINED_MODEL_TOTALS.totalParamsText,
      size: SELF_TRAINED_MODEL_TOTALS.totalSizeText,
      allParams: LOCAL_MODEL_TOTALS.totalParamsText,
      allSize: LOCAL_MODEL_TOTALS.totalSizeText,
    }),
    rp('repd.md.bench', '> 延迟测定口径：{v}', { v: MODEL_TRAINING_REPORT_META.cpuBenchmarkProtocol }),
    '',
    rp('repd.md.h1b', '### Core 2.2 单向无环级联监督阶段'),
    '',
    `| ${rp('rep.cascade.cStage', '阶段')} | ${rp('rep.cascade.cTarget', '目标模块')} | ${rp('rep.cascade.cDeps', '上游依赖与隔离边界')} | ${rp('rep.cascade.cMethod', '核心方法')} | ${rp('rep.cascade.cOutcome', '验收结论')} |`,
    '| --- | --- | --- | --- | --- |',
    ...CORE22_CASCADE_STAGES.map(
      (s) => `| ${s.stage} | ${s.target} | ${s.upstreamDeps} | ${s.objectiveAndMethod} | ${s.verificationOutcome} |`,
    ),
    '',
    rp('repd.md.h2', '## 2. 33 维 M33 物理控制空间、外置基频与 32/35 维严式 IPA 特征'),
    '',
    `| ${rp('rep.m33.cIdx', '下标')} | ${rp('rep.m33.cCode', '缩写')} | ${rp('rep.m33.cGroup', '分组')} | ${rp('rep.m33.cMin', '下界')} | ${rp('rep.m33.cMax', '上界')} | ${rp('rep.m33.cNeu', '中立值')} | ${rp('rep.m33.cUnit', '单位')} | ${rp('rep.m33.cNorm', '归一化')} | ${rp('rep.m33.cMean', '生理与声学意义')} |`,
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...M33_PARAMETER_SPECS.map(
      (p) => `| ${p.idx} | ${p.code} | ${getLocalizedM33Group(p.group)} | ${p.min} | ${p.max} | ${p.neutral} | ${p.unit} | ${p.norm} | ${p.meaning} |`,
    ),
    '',
    rp('repd.md.h2b', '### 32 维严式 IPA 特征向量与 35 维训练期无特征重叠扩展'),
    '',
    `| ${rp('rep.m33.cIdx', '下标')} | ${rp('rep.ipa32.cKey', '特征键名')} | ${rp('rep.m33.cGroup', '分组')} | ${rp('rep.ipa32.cRange', '取值')} | ${rp('rep.ipa32.cEx', '代表音标')} | ${rp('rep.ipa32.cMean', '语音学意义')} |`,
    '| --- | --- | --- | --- | --- | --- |',
    ...IPA32_FEATURE_SPECS.map(
      (f) => `| ${f.idx} | ${f.key} | ${getLocalizedIpa32Group(f.group)} | ${f.range} | ${f.examples} | ${f.meaning} |`,
    ),
    '',
    ...IPA35_TRAINING_EXTENSION_SPECS.map((e) =>
      rp('repd.md.ipa35Line', '- 训练扩展第 {idx} 维 `{key}`（{range}，示例 {examples}）：{purpose}', {
        idx: e.idx,
        key: e.key,
        range: e.range,
        examples: e.examples,
        purpose: e.purpose,
      }),
    ),
    '',
    rp('repd.md.h3', '## 3. 共享声学前端、自研 7 模型神经网络架构与拓扑'),
    '',
    ...FRONTEND_AND_ROBUSTNESS_SPECS.flatMap((fe) => [
      `### ${fe.title} (${fe.badge})`,
      rp('repd.md.feSrc', '- 源码实现：`{v}`', { v: fe.sourcePath }),
      rp('repd.md.feSpec', '- 表达式 / 契约：`{v}`', { v: fe.formulaOrSpec }),
      ...fe.details.map((d) => `- ${d}`),
      '',
    ]),
    `| ${rp('rep.s3.cModel', '模型')} | ${rp('rep.s3.cStage', '阶段')} | ${rp('rep.s3.cParams', '精确参数量')} | ${rp('rep.s3.cFamily', '架构家族')} | ${rp('rep.s3.cCnn', 'CNN 卷积层')} | ${rp('rep.s3.cRnn', 'RNN 层')} | ${rp('rep.s3.cAttn', 'Attention / Conformer')} | ${rp('rep.s3.cLin', 'Linear 层')} | ${rp('rep.s3.cHigh', 'Core 2.2 架构特征')} |`,
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...MODEL_ARCHITECTURE_LAYERS.map(
      (a) => `| ${a.name} | ${a.stage} | ${a.params} | ${a.family} | ${a.cnn} | ${a.rnn} | ${a.attention} | ${a.linear} | ${a.highlight} |`,
    ),
    '',
    rp('repd.md.h4', '## 4. 自研 7 模型训练配方、数学目标与运行时信号后处理'),
    '',
    ...MODEL_TRAINING_RECIPES_DETAIL.flatMap((r) => [
      `### ${r.name} (${r.stageLabel})`,
      rp('repd.md.recInit', '- 训练脚本与初始化：`{script}`；{init}', { script: r.scriptPath, init: r.initSource }),
      rp('repd.md.recOpt', '- 优化器与学习率：{opt}；{lrs}', { opt: r.optimizer, lrs: r.lrSchedule }),
      rp('repd.md.recBp', '- 批规模、精度与步数：{bp}；{sc}', { bp: r.batchPrecision, sc: r.stepsAndClip }),
      rp('repd.md.recLoss', '- 目标函数：`{v}`', { v: r.lossFormula }),
      ...r.lossTerms.map((term) => `  - ${term}`),
      ...r.samplingAndAug.map((s) => rp('repd.md.recSamp', '- 采样与增广：{v}', { v: s })),
      rp('repd.md.recAbl', '- 消融与选型：{v}', { v: r.ablationOrNotes }),
      '',
    ]),
    rp('repd.md.h4b', '### 运行时高频与极低基频信号后处理及多语音位变体解码'),
    '',
    `| ${rp('rep.s4.cMech', '后处理与解码机制')} | ${rp('rep.s4.cTrig', '触发与生效频域')} | ${rp('rep.s4.cSide', '端侧同构实现')} | ${rp('rep.s4.cCost', '额外推理开销')} | ${rp('rep.s4.cPrin', '信号处理原理与物理边界')} |`,
    '| --- | --- | --- | --- | --- |',
    ...RUNTIME_DSP_GUARD_SPECS.map(
      (g) => `| ${g.name} | ${g.triggerRange} | ${g.targetSide} | ${g.extraOnnxPass} | ${g.mechanism} |`,
    ),
    '',
    rp('repd.md.h5', '## 5. 训练语料、物理合成数据与隔离排除规范'),
    '',
    `| ${rp('rep.s5.cName', '数据集名称')} | ${rp('rep.s5.cCat', '类别')} | ${rp('rep.s5.cScale', '规模')} | ${rp('rep.s5.cDur', '时长 / 构成')} | ${rp('rep.s5.cUsed', '服务模型')} | ${rp('rep.s5.cNotes', '说明')} | ${rp('rep.s5.cSrc', '来源链接')} |`,
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...FULL_CORPUS_INVENTORY.map((c) => {
      const links = (c.sources ?? []).map((s) => `[${s.label}](${s.url})`).join(' · ');
      const sourceText = [links, c.sourceNote].filter(Boolean).join(sep) || '-';
      return `| ${c.name} | ${getLocalizedCorpusCategory(c.category)} | ${c.scale} | ${c.durationOrSpk} | ${c.usedBy} | ${c.notes} | ${sourceText} |`;
    }),
    '',
    rp('repd.md.h5b', '### 显式排除语料与隔离规范'),
    '',
    `| ${rp('rep.s5.cExObj', '排除 / 隔离对象')} | ${rp('rep.s5.cExReason', '排除语音学与声学理由')} | ${rp('rep.s5.cExPolicy', '全仓执行策略')} |`,
    '| --- | --- | --- |',
    ...EXCLUDED_CORPUS_HYGIENE_RULES.map((ex) => `| ${ex.corpus} | ${ex.reason} | ${ex.policy} |`),
    '',
    rp('repd.md.h6', '## 6. 训练收敛与三代（Core 1.0.0 / Core 2.1 / Core 2.2）客观盲测评测'),
    '',
    rp('repd.md.b6_t2v', '- **Tract2Vox-Lite V5-Hybrid-TD-FIR (Core 2.2)**：微调 3,000 步实现未见 JVS 验证集 `val_mel_24k={mel}`、`WavLM-L24={l24}`、`WavLM-L6={l6}`、`val_spk_cos={spk}`；5 曲真声闭环重合成 PESQ 1.819、STOI 0.7879、说话人余弦 0.9111、停顿 SNR 26.36 dB（50 Hz 伪影显著度 CB 6.27 dB），9 条真人 EGG VoQS 重合成均值 STOI 升至 `{voqs}`、形状包络 LSD 11.82 dB，VCV `[ata]` 对齐后验由 0.0262 提升至 0.8751。', {
      mel: v5.valMel24k,
      l24: v5.valWavlmL24,
      l6: v5.valWavlmL6,
      spk: v5.valSpkCos,
      voqs: v5.realVoqsAfter,
    }),
    rp('repd.md.b6_i2t', '- **IPA2Tract-Lite (Core 2.2)**：第 1,000 步验证集 `val_mae33={mae}`（较分段常目标 3 阶 qTA 基线 `{qta}` 降低 `{gain}%`），闭塞区间误差 `{cl} cm²`，中古汉语疑母 `[ŋa]` 舌背最小截面积收缩至 `0.0294 cm²`（腭咽口中位 0.3620 cm²）。', {
      mae: iv4.v4Mae33,
      qta: iv4.qtaBaselineMae33,
      gain: iv4.gainPct,
      cl: iv4.valClosureAreaCm2,
    }),
    rp('repd.md.b6_t2p', '- **Text2Prosody-Lite (Core 2.2)**：142,666 训 / 15,495 验零泄漏缓存 `val_score=2.7540`，日语时长 MAE `18.63 ms`（F0 `r=0.8526`），中文时长 MAE `22.30 ms`（F0 `r=0.7865`），韩语重音短语（AP）F0 相关性由 `0.5291` 提升至 `0.5643`。'),
    rp('repd.md.b6_v2a', '- **Vox2Align-Lite v2 (Core 2.2)**：引导准确率 `82.07%`、无文本标音 `81.91%`、语种 `99.77%`、35 维特征 F1 `0.8857`、TIMIT 边界 MAE `7.99 ms`、留出 -36 dB 噪底误报率 `0.00365`、韩语 `U+0348` 预测 `0` 帧、留出 15 位日语说话人词中 `/ɡ/→[ŋ]` 实现率 `0.5419`（零 `[ɣ]` 误判）。'),
    rp('repd.md.b6_t2a', '- **Tract2Area-Proxy v2 6 区 R²**：口腔主声道 `0.99787` / 唇部 `0.99494` / 舌冠 `0.99748` / 舌背 `0.99919` / 咽腔 `0.99892` / 腭咽口 `0.99992`（均值 `0.99805`，收窄区间 MAE `0.00975 cm²`）。'),
    '',
    rp('repd.md.h6b', '### 人类生理盲测、9 调音部位定位与语音学探针汇总'),
    '',
    `| ${rp('rep.t3g.cBench', '盲测基准与评价指标')} | Core 1.0.0 | Core 2.1 | Core 2.2 | ${rp('rep.t3g.cNote', '客观演进说明')} |`,
    '| --- | --- | --- | --- | --- |',
    ...CORE22_THREE_GEN_PHYSIO_ROWS.map((r) => `| ${r.benchmark} | ${r.core1} | ${r.core21} | ${r.core22} | ${r.note} |`),
    ...CORE22_PHONETIC_PROBES_ROWS.map((r) => `| ${r.benchmark} | ${r.core1} | ${r.core21} | ${r.core22} | ${r.note} |`),
    '',
    rp('repd.md.h6c', '### 生理与声学客观指标总览'),
    '',
    `| ${rp('rep.tgates.cItem', '客观评测项')} | ${rp('rep.tgates.cVal', 'Core 2.2 实测数值')} | ${rp('rep.tgates.cRef', '对照基线 / 检验要求')} | ${rp('rep.tgates.cStat', '检验状态')} |`,
    '| --- | --- | --- | --- |',
    ...TRAINING_CURVES.physioGates.map((g) => `| ${g.name} | ${g.value} | ${g.target} | ${getLocalizedGateStatus(g.status)} |`),
    '',
    rp('repd.md.h6d', '### 研究限制与透明声明'),
    '',
    ...REPORT_LIMITATIONS.map((lim) => `- **${lim.title}**：${lim.detail}`),
    '',
    rp('repd.md.h7', '## 7. 自研 7 项 ONNX 槽位输入输出张量契约与复现指南'),
    '',
    `| ${rp('rep.s7.cSlot', '槽位名称')} | ${rp('rep.s7.cIn', '输入张量契约')} | ${rp('rep.s7.cOut', '输出张量契约')} | ${rp('rep.s7.cPat', '目录匹配关键词')} | ${rp('rep.s7.cFall', '运行时协同与回退说明')} |`,
    '| --- | --- | --- | --- | --- |',
    ...SELF_TRAINED_ONNX_CONTRACTS.map(
      (c) => `| ${c.name} | \`${c.inputs}\` | \`${c.outputs}\` | \`${c.patterns}\` | ${c.fallback} |`,
    ),
    '',
    ...RETRAINING_RECIPES.flatMap((r) => [
      `### ${r.scenario} (${r.difficulty})`,
      '',
      `- ${rp('rep.s7.recTarget', '目标模型：')}${r.targetModels}`,
      `- ${rp('rep.s7.recCorpus', '语料与算力：')}${r.corpusReq}`,
      ...r.steps.map((s, i) => `${i + 1}. ${s}`),
      '',
      '```powershell',
      r.commands,
      '```',
      '',
    ]),
    rp('repd.md.h7b', '### 动态加载与模型替换 HTTP API'),
    '',
    `| ${rp('rep.s7.cMethod', '方法')} | ${rp('rep.s7.cPath', '接口路径')} | ${rp('rep.s7.cPurp', '功能职责')} | ${rp('rep.s7.cPay', '载荷 / 返回说明')} |`,
    '| --- | --- | --- | --- |',
    ...ENGINE_LOADING_ENDPOINTS.map(
      (e) => `| \`${e.method}\` | \`${e.path}\` | ${e.purpose} | ${e.payload} |`,
    ),
  ];
  return lines.join('\n');
}
