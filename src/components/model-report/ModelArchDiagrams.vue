<script setup lang="ts">
import { computed, ref } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';

type NodeKind = 'io' | 'cnn' | 'attn' | 'rnn' | 'phys' | 'out';

interface ArchNode {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  lines: string[];
  kind: NodeKind;
  tag?: string;
}

interface ArchEdge {
  d: string;
  label?: string;
  lx?: number;
  ly?: number;
  dashed?: boolean;
  accent?: boolean;
}

interface ArchDiagramSpec {
  id: string;
  shortTitle: string;
  title: string;
  badge: string;
  summary: string;
  designNote: string;
  width: number;
  height: number;
  nodes: ArchNode[];
  edges: ArchEdge[];
}

const LEGEND_ITEMS: ReadonlyArray<{ kind: NodeKind; label: string }> = [
  { kind: 'io', label: '输入 / 条件特征' },
  { kind: 'cnn', label: 'CNN / ConvNeXt / Res2' },
  { kind: 'attn', label: 'Conformer / 注意力' },
  { kind: 'rnn', label: 'BiGRU / 残差 MLP' },
  { kind: 'phys', label: '物理声源 / 面积守卫' },
  { kind: 'out', label: '融合 / 输出头' },
];

const DIAGRAMS: readonly ArchDiagramSpec[] = [
  {
    id: 'vox2tract-lite',
    shortTitle: 'Vox2Tract-Lite',
    title: 'Vox2Tract-Lite（33D M33 零 WavLM 端侧声道声门反演模型）',
    badge: '12.04 M · 8×Conformer-224 + 2×ConvNeXt1D · ORT 34.07 ms',
    summary:
      '接收 50 Hz 165 维声学与 4 维 WideF0 周期特征，通过 8 层 Conformer 与 2 层 ConvNeXt1D 精修块直接反演 33 维 M33 轨迹与 65 段声道（含鼻腔支管）截面积，全链路零 WavLM 与零 RNN 延迟。',
    designNote:
      '由 R2-Trill 教师模型在 464.45 h 物理合成、532.59 h 洁净实录语音与 79,572 条飞轮闭环样本上联合蒸馏 104,000 步；dev R²(33)=0.7299，USC-EMA 下颌开口 PCC=0.5012。',
    width: 980,
    height: 590,
    nodes: [
      {
        id: 'in_ac',
        x: 40,
        y: 22,
        w: 430,
        h: 74,
        kind: 'io',
        tag: '50 Hz',
        title: 'acoustic_165 (B, T, 165)',
        lines: ['80 rel-Mel (逐句对数梅尔谱均值归一化) + 80 一阶差分 Δ', '+ 1 相对能量 + 4 宽带谱倾线索 (低/中/歌手共振峰/高频)'],
      },
      {
        id: 'in_p4',
        x: 510,
        y: 22,
        w: 430,
        h: 74,
        kind: 'io',
        tag: 'WideF0',
        title: 'pitch_4 (B, T, 4)',
        lines: ['[log_f0_wide, voiced, ac_1T, ac_2T]', '20–1200 Hz LP 残差外延与 1T/2T 交替脉冲鉴别'],
      },
      {
        id: 'stem',
        x: 170,
        y: 126,
        w: 640,
        h: 60,
        kind: 'cnn',
        tag: '169D → 224D',
        title: '前端 Stem · 2× Conv1d (k=5, k=3) + GELU + LayerNorm',
        lines: ['拼接 acoustic_165 与 pitch_4，局部感受野捕获爆破与喉脉冲起振瞬态'],
      },
      {
        id: 'conf8',
        x: 130,
        y: 216,
        w: 720,
        h: 72,
        kind: 'attn',
        tag: '核心主干',
        title: '8× ConformerBlock (dim=224, heads=4, conv_k=31, GN=8)',
        lines: ['Macaron FFN + 相对位置多头自注意力 + GroupNorm-8 门控深度卷积', '长程协同发音建模 · 纯 ONNX 端侧推理零 WavLM 负担'],
      },
      {
        id: 'convnext',
        x: 170,
        y: 318,
        w: 640,
        h: 64,
        kind: 'cnn',
        tag: '局部精修',
        title: '2× ConvNeXtBlock1D (dim=224, k=15, expansion=3) + out_norm',
        lines: ['替代高延迟 RNN 序列瓶颈，精细化声门开关与擦音临界收窄包络'],
      },
      {
        id: 'head_ctrl',
        x: 70,
        y: 416,
        w: 390,
        h: 78,
        kind: 'out',
        tag: '输出 1',
        title: 'control_head · Linear(224→33)',
        lines: ['m33_norm (B, T, 33) [-1, 1]', '20 维 R21 声道 (含 TRX/TRY/LH) + 13 维 G2019 声源'],
      },
      {
        id: 'head_area',
        x: 520,
        y: 416,
        w: 390,
        h: 78,
        kind: 'out',
        tag: '输出 2',
        title: 'area_head · Linear(224→65)',
        lines: ['areas65_log1p (B, T, 65)', '65 段声道（含鼻腔支管）对数截面积几何监督输出'],
      },
      {
        id: 'distill_note',
        x: 70,
        y: 518,
        w: 840,
        h: 50,
        kind: 'phys',
        tag: '抗噪蒸馏',
        title: '104,000 步跨库联合蒸馏（Clean / 轻噪 / DPDFNet 鲁棒输入）',
        lines: ['教师模型输入洁净波形、学生模型输入信道扰动波形，dev MAE=0.09238 · R²(33)=0.7299'],
      },
    ],
    edges: [
      { d: 'M 255 96 L 255 112 L 420 112 L 420 126' },
      { d: 'M 725 96 L 725 112 L 560 112 L 560 126' },
      { d: 'M 490 186 L 490 216', accent: true },
      { d: 'M 490 288 L 490 318', accent: true },
      { d: 'M 380 382 L 380 399 L 265 399 L 265 416', accent: true },
      { d: 'M 600 382 L 600 399 L 715 399 L 715 416' },
    ],
  },
  {
    id: 'vox2align-v2',
    shortTitle: 'Vox2Align-Lite v2',
    title: 'Vox2Align-Lite v2（252 音标集严式 IPA 多语强制对齐与无文本自动标音）',
    badge: '19.29 M · 10×Conformer-256 + 2×ConvNeXt1D · 6 头多任务',
    summary:
      '以 165D 声学、4D WideF0 与 10 维语种嵌入为输入，通过 10 层 Conformer 并联 6 路多任务输出头，统一承担 252 严式 IPA 音素引导对齐、无文本自动标音与静音门控。',
    designNote:
      '训练时实施 35% lang_id Dropout、12% 跨语拼接与 50/50 非对称长静音有色室内背景噪声增广（v3_robust），在 [IPA] 无文本模式下取得 80.45% 帧准率、0.8715 32 维严式特征 F1 与 0.0002 噪声误报率。',
    width: 980,
    height: 600,
    nodes: [
      {
        id: 'in_ac',
        x: 40,
        y: 22,
        w: 280,
        h: 72,
        kind: 'io',
        tag: '50 Hz',
        title: 'acoustic_165 (B, T, 165)',
        lines: ['与 Vox2Tract-Lite 共享', '精确零半帧漂移 165D 前端'],
      },
      {
        id: 'in_p4',
        x: 345,
        y: 22,
        w: 270,
        h: 72,
        kind: 'io',
        tag: 'WideF0',
        title: 'pitch_4 (B, T, 4)',
        lines: ['20–1200 Hz 宽域 F0 与', '1T/2T 周期自相关线索'],
      },
      {
        id: 'in_lang',
        x: 640,
        y: 22,
        w: 300,
        h: 72,
        kind: 'io',
        tag: '语种',
        title: 'lang_id → Emb(10, 256)',
        lines: ['0=AUTO/IPA, zh/en/ja/ko/fa/ar/world/sing', '35% Dropout 保障无语种提示推理'],
      },
      {
        id: 'stem',
        x: 120,
        y: 122,
        w: 495,
        h: 58,
        kind: 'cnn',
        title: 'Stem · 2× Conv1d (169→256, k=5, k=3) + LN',
        lines: ['输出叠加 lang_emb (B, 1, 256) 进入主干'],
      },
      {
        id: 'conf10',
        x: 120,
        y: 208,
        w: 740,
        h: 68,
        kind: 'attn',
        tag: '10L 主干',
        title: '10× ConformerBlock (dim=256, heads=4, conv_k=31, GN=8)',
        lines: ['105.72 h 严式记音 + 室内噪声增广训练（不含歌唱 · 252 肺部气流严式音段）'],
      },
      {
        id: 'convnext',
        x: 170,
        y: 304,
        w: 640,
        h: 58,
        kind: 'cnn',
        tag: '精修',
        title: '2× ConvNeXtBlock1D (dim=256, k=15, exp=3) + out_norm',
        lines: ['输出 256 维帧级音素表征 h → 并联送入 6 路线性解码头'],
      },
      {
        id: 'h_pf',
        x: 40,
        y: 402,
        w: 286,
        h: 74,
        kind: 'out',
        tag: '头 1',
        title: 'phone_frame_logits (252)',
        lines: ['帧级严式 IPA CE + 纯帧后验 Viterbi', '引导 80.68% / 无文本 80.45%'],
      },
      {
        id: 'h_ctc',
        x: 347,
        y: 402,
        w: 286,
        h: 74,
        kind: 'out',
        tag: '头 2',
        title: 'phone_ctc_logits (252)',
        lines: ['无文本 CTC 自动序列解码', '& 4 语种同位音类 LogSumExp 对齐'],
      },
      {
        id: 'h_f32',
        x: 654,
        y: 402,
        w: 286,
        h: 74,
        kind: 'out',
        tag: '头 3',
        title: 'feat32_logits (32)',
        lines: ['32 维严式构音发声特征', '跨方言迁移 F1 = 0.8715'],
      },
      {
        id: 'h_bnd',
        x: 40,
        y: 500,
        w: 286,
        h: 74,
        kind: 'phys',
        tag: '头 4',
        title: 'bnd_logits (2)',
        lines: ['音素 + 音节边界检测', 'TIMIT 8.25 ms · AISHELL-3 音节 11.6 ms'],
      },
      {
        id: 'h_sp',
        x: 347,
        y: 500,
        w: 286,
        h: 74,
        kind: 'phys',
        tag: '头 5',
        title: 'speech_logit (1)',
        lines: ['抗有色室内背景噪声 VAD 门控', '+0.8 s -36 dB 噪声 sp = 0.0002'],
      },
      {
        id: 'h_lg',
        x: 654,
        y: 500,
        w: 286,
        h: 74,
        kind: 'out',
        tag: '头 6',
        title: 'lang_logits (10)',
        lines: ['帧级语种自适应判别（静音掩码）', 'Step 16,000 best.pt 语种准确率 99.50%'],
      },
    ],
    edges: [
      { d: 'M 180 94 L 180 108 L 320 108 L 320 122' },
      { d: 'M 480 94 L 480 122' },
      { d: 'M 790 94 L 790 151 L 615 151', accent: true, label: '+lang_emb', lx: 672, ly: 143 },
      { d: 'M 490 180 L 490 208', accent: true },
      { d: 'M 490 276 L 490 304', accent: true },
      // Bus to 6 heads
      { d: 'M 490 362 L 490 384' },
      { d: 'M 183 384 L 797 384' },
      { d: 'M 183 384 L 183 402', accent: true },
      { d: 'M 490 384 L 490 402', accent: true },
      { d: 'M 797 384 L 797 402', accent: true },
      { d: 'M 333 384 L 333 488 L 183 488 L 183 500' },
      { d: 'M 490 476 L 490 500', dashed: true },
      { d: 'M 642 384 L 642 488 L 797 488 L 797 500' },
    ],
  },
  {
    id: 'tract2vox-v5',
    shortTitle: 'Tract2Vox-Lite V5',
    title: 'Tract2Vox-Lite（V5-Hybrid-TD-FIR 24 kHz 混合时域声码器）',
    badge: '22.75 M · GlottisNSF24kV5 + 6×Conformer-320 + 复数 Vocos & 纯时域 FIR',
    summary:
      'Path A 延续 100 Hz 复数源-滤波 Vocos 保障 0–12 kHz 谐波清晰度，Path B 用纯时域因果最小相位 FIR 重叠保留滤波彻底取代 STFT 噪声重叠相加，实现无相位重建伪影、无窄带蜂鸣与 -100 dB 停顿静音。',
    designNote:
      '承接 V3.3-Whisper-Clean (6k) 热启动并引入 WavLM-L6/L24 感知监督、50% 实时 Student XL 闭环与跨人变声训练 16,000 步；ORT 纯前向 38.66 ms，全链路 3 s CPU 端到端 110.8–142.2 ms（corr=0.999999）。',
    width: 980,
    height: 750,
    nodes: [
      {
        id: 'in_m33',
        x: 36,
        y: 18,
        w: 440,
        h: 66,
        kind: 'io',
        tag: '50 Hz',
        title: 'm33_norm(33) + f0_hz + voiced',
        lines: ['20D 声道 + 13D G2019 声源 + 外置 F0（训 20–1200 Hz / 合成扩展 ≤3200 Hz）'],
      },
      {
        id: 'in_spk',
        x: 520,
        y: 18,
        w: 424,
        h: 66,
        kind: 'io',
        tag: '512D 声纹',
        title: 'spk_emb (B, 512) L2 归一化',
        lines: ['来自 Vox2Spk-v3（跨常态浊声/假声/耳语/嘎裂声说话人不变性）'],
      },
      {
        id: 'gl_nsf',
        x: 36,
        y: 112,
        w: 356,
        h: 156,
        kind: 'phys',
        tag: 'V5 物理源',
        title: 'GlottisNSF24kV5 (24 kHz)',
        lines: [
          'float64 相位积分 · 1..64 谐波 + 顶 12 余弦滚降',
          '高频衰减较缓的嘎裂脉冲 exp(-0.085·(k-1)) · jit_cap=0.09',
          'v_eff 门控：纯耳语/清音谐波归零 + creak_rescue',
          '输出双源激励：',
          '① 谐波 STFT (exc_log_mag, U_har) ② 连续高斯白噪 n_wb',
        ],
      },
      {
        id: 'ctrl_enc',
        x: 422,
        y: 112,
        w: 224,
        h: 68,
        kind: 'cnn',
        title: 'ctrl_in (35→320)',
        lines: ['Linear + LayerNorm + SiLU', '编码 33D + logF0 + voiced'],
      },
      {
        id: 'exc_dn',
        x: 422,
        y: 200,
        w: 224,
        h: 68,
        kind: 'cnn',
        title: 'exc_down (513→320)',
        lines: ['Conv1d(k=4, stride=2) + SiLU', '100 Hz 激励谱下采样至 50 Hz'],
      },
      {
        id: 'gl_film',
        x: 676,
        y: 112,
        w: 268,
        h: 156,
        kind: 'phys',
        tag: '50/100 Hz',
        title: 'GlottisFiLM (16D)',
        lines: [
          '输入：[LH, source13, logF0, voiced]',
          '2× Conv1d(16→128, k=3) 独立编码',
          'proj_50 (2×320)：调制 50 Hz 主干',
          'proj_100 (2×320)：插值至 2T+1 帧',
          '保障假声/气声/嘎裂跨人可移植',
        ],
      },
      {
        id: 'pre_c',
        x: 240,
        y: 298,
        w: 390,
        h: 54,
        kind: 'cnn',
        title: 'pre_conv (640→320, k=5) + LN',
        lines: ['融合控制条件 h_ctrl 与谐波激励谱 h_exc'],
      },
      {
        id: 'conf6',
        x: 180,
        y: 380,
        w: 520,
        h: 68,
        kind: 'attn',
        tag: '6L + 7 FiLM',
        title: '6× Conformer (d=320, h=8, k=15, GN=8)',
        lines: ['每层均注入 SpeakerFiLM(512→320) + final_film + GlottisFiLM'],
      },
      {
        id: 'up2x',
        x: 210,
        y: 476,
        w: 460,
        h: 60,
        kind: 'cnn',
        tag: '100 Hz',
        title: 'up_2x · Deconv(×2) + Conv1d(k=5)',
        lines: ['上采样对齐至 2T+1 (10 ms) 并叠加 GlottisFiLM 100 Hz 调制'],
      },
      {
        id: 'h_mag',
        x: 36,
        y: 566,
        w: 282,
        h: 74,
        kind: 'out',
        tag: 'Path A · 谐波幅',
        title: 'mag_head (320→513)',
        lines: ['+ gate·exc_log_mag + edge_bin_bias(-20)', 'DC/Nyquist 边界频点置底 + √v_gate 抑制'],
      },
      {
        id: 'h_phs',
        x: 349,
        y: 566,
        w: 282,
        h: 74,
        kind: 'out',
        tag: 'Path A · 谐波相位',
        title: 'delta + free phase → iSTFT',
        lines: ['声道相对旋转 + 零初相自由相位', '100 Hz iSTFT 输出纯谐波 wav_har'],
      },
      {
        id: 'h_noi',
        x: 662,
        y: 566,
        w: 282,
        h: 74,
        kind: 'phys',
        tag: 'Path B · 纯时域 FIR',
        title: 'noise_mag_head → TD-FIR',
        lines: ['因果最小相位 FIR (fir_len=384, tail=48)', '重叠保留线性卷积 n_wb (-100 dB 静音)'],
      },
      {
        id: 'istft',
        x: 190,
        y: 672,
        w: 600,
        h: 58,
        kind: 'phys',
        tag: '24 kHz 波形',
        title: '双路时域直加 wav_24k = clamp(wav_har + wav_noi, -1, 1)',
        lines: ['ORT 38.66 ms · 3 s 全链路 E2E 110.8–142.2 ms · JVS val Mel24=0.5108 / L24=0.9086'],
      },
    ],
    edges: [
      { d: 'M 214 84 L 214 112', accent: true },
      { d: 'M 360 84 L 360 98 L 534 98 L 534 112' },
      { d: 'M 420 84 L 420 94 L 810 94 L 810 112', dashed: true },
      { d: 'M 392 234 L 422 234', accent: true, label: 'exc_log_mag', lx: 344, ly: 288 },
      { d: 'M 534 180 L 534 200', dashed: true },
      { d: 'M 534 268 L 534 284 L 435 284 L 435 298' },
      { d: 'M 435 352 L 435 380', accent: true },
      { d: 'M 732 84 L 732 98 L 656 98 L 656 414 L 700 414', dashed: true, label: '7×SpeakerFiLM', lx: 658, ly: 368 },
      { d: 'M 810 268 L 810 414 L 700 414', accent: true },
      { d: 'M 810 414 L 810 506 L 670 506', accent: true, label: 'GlottisFiLM 100 Hz', lx: 696, ly: 498 },
      { d: 'M 440 448 L 440 476', accent: true },
      { d: 'M 440 536 L 440 552' },
      { d: 'M 177 552 L 803 552' },
      { d: 'M 177 552 L 177 566' },
      { d: 'M 490 552 L 490 566' },
      { d: 'M 803 552 L 803 566' },
      { d: 'M 177 640 L 177 658 L 380 658 L 380 672' },
      { d: 'M 490 640 L 490 672', accent: true },
      { d: 'M 803 640 L 803 658 L 600 658 L 600 672', accent: true },
    ],
  },
  {
    id: 'vox2spk-v3',
    shortTitle: 'Vox2Spk-Lite v3',
    title: 'Vox2Spk-Lite（Vox2Spk-v3 跨发声态与 DPDFNet 解耦声纹编码器）',
    badge: '4.60 M · 纯 CNN ECAPA-TDNN (C=512, mfa=640) · ORT 5.44 ms',
    summary:
      '基于 80 维均值归一化 Slaney Log-Mel，利用 3 级多尺度空洞 SE-Res2Block 与注意力统计池化抽取 512 维 L2 单位球面嵌入，稳健适应常态浊声、假声、耳语、嘎裂声与 48k 降噪前后切换。',
    designNote:
      '综合门控从 11,317 说话人全局变量与全库跨发声态版本中优选 v3.1 权重：实现 EER=3.03%、JVS 跨发声态 Cos 边界 +0.5468 及 DPDF 跨视角 EER=0.00%。',
    width: 980,
    height: 495,
    nodes: [
      {
        id: 'mel_in',
        x: 34,
        y: 44,
        w: 230,
        h: 74,
        kind: 'io',
        tag: '输入',
        title: 'log_mel (B, 80, T)',
        lines: ['50 Hz Slaney Log-Mel (40–7600 Hz)', '仅均值 CMN 归一化，保留共振峰'],
      },
      {
        id: 'stem',
        x: 34,
        y: 152,
        w: 230,
        h: 64,
        kind: 'cnn',
        title: 'in_conv (80→512, k=5)',
        lines: ['+ BatchNorm1d + SiLU', '总计 25 层 Conv1d 纯卷积主干'],
      },
      {
        id: 'r1',
        x: 318,
        y: 30,
        w: 282,
        h: 64,
        kind: 'cnn',
        tag: 'd=2',
        title: 'SE-Res2Block #1 (C=512)',
        lines: ['k=3, dilation=2, scale=4 + SE 通道注意力'],
      },
      {
        id: 'r2',
        x: 318,
        y: 126,
        w: 282,
        h: 64,
        kind: 'cnn',
        tag: 'd=3',
        title: 'SE-Res2Block #2 (C=512)',
        lines: ['k=3, dilation=3, scale=4 + SE 通道注意力'],
      },
      {
        id: 'r3',
        x: 318,
        y: 222,
        w: 282,
        h: 64,
        kind: 'cnn',
        tag: 'd=4',
        title: 'SE-Res2Block #3 (C=512)',
        lines: ['k=3, dilation=4, scale=4 + SE 通道注意力'],
      },
      {
        id: 'mfa',
        x: 660,
        y: 78,
        w: 286,
        h: 66,
        kind: 'cnn',
        tag: '聚合',
        title: 'MFA (1536→640, k=1)',
        lines: ['拼接 #1+#2+#3 特征保留多尺度纹理'],
      },
      {
        id: 'asp',
        x: 660,
        y: 178,
        w: 286,
        h: 72,
        kind: 'attn',
        tag: '1280D',
        title: 'ASP 注意力统计池化',
        lines: ['1920→128→640 加权均值 μ + 标准差 σ', '支持任意变长输入零定长切片误差'],
      },
      {
        id: 'fc',
        x: 660,
        y: 284,
        w: 286,
        h: 74,
        kind: 'out',
        tag: '512D',
        title: 'fc (1280→512) + BN + L2',
        lines: ['spk_emb (B, 512) 单位球面向量', '同时配合 SwiftF0 匹配中位基频'],
      },
      {
        id: 'v3_obj',
        x: 34,
        y: 340,
        w: 566,
        h: 120,
        kind: 'phys',
        tag: 'Vox2Spk-v3 训练目标',
        title: '多语 + 跨发声态 + DPDFNet 双视角表征学习（严格剔除自录跨发声态独白子集）',
        lines: [
          '• 2,200+ 说话人：JVS 常态浊声/耳语/假声、UCLA、DoReCo 46 语种、LibriSpeech-360、KeSpeech',
          '• 真实 Clean ↔ DPDFNet 双视角一致性对齐，实测 DPDF 自余弦 0.9214、跨视角 EER 0.00%',
          '• 跨发声态同说话人 Cos 0.7269 · 不同说话人 Cos 0.1801 · 正负类边界 JVS_m = +0.5468',
        ],
      },
    ],
    edges: [
      { d: 'M 149 118 L 149 152' },
      { d: 'M 264 184 L 290 184 L 290 62 L 318 62' },
      { d: 'M 459 94 L 459 126' },
      { d: 'M 459 190 L 459 222' },
      { d: 'M 600 62 L 630 62 L 630 96 L 660 96', accent: true },
      { d: 'M 600 158 L 630 158 L 630 111 L 660 111', accent: true },
      { d: 'M 600 254 L 630 254 L 630 126 L 660 126', accent: true },
      { d: 'M 803 144 L 803 178' },
      { d: 'M 803 250 L 803 284' },
      { d: 'M 600 400 L 803 400 L 803 358', dashed: true, label: '球面对比约束', lx: 642, ly: 392 },
    ],
  },
  {
    id: 'ipa2tract-v4',
    shortTitle: 'IPA2Tract-Lite v4',
    title: 'IPA2Tract-Lite v4（108D 塞音构音阶段 + Xu Yi 3 阶 qTA + 最小截面积闭塞库）',
    badge: '11.11 M · 6×Conformer-256 + BiGRU(128×2) · MAE 0.06748',
    summary:
      '基于 Xu Yi 3 阶临界阻尼 qTA（引擎与训练共用同一纯 NumPy/SciPy 解析器），利用 4 维塞音构音子阶段与 6 层 Conformer 规划连续协同发音与锐利清晰的完全闭塞构音。',
    designNote:
      'v4 引入 252 音标集真最小面积闭塞库（78 闭塞 + 80 送气）与 +5.0× 闭塞面积惩罚（az < 0.25 cm²），口腔闭塞中位数收窄至 0.0119 cm²，较 qTA 基线降误差 +25.11%。',
    width: 980,
    height: 590,
    nodes: [
      {
        id: 'cond_108',
        x: 34,
        y: 22,
        w: 596,
        h: 82,
        kind: 'io',
        tag: '108 维条件',
        title: 'cond_108 (B, T, 108)',
        lines: [
          'pf32(32) + pos4(4: prog/log_dur/start/end) + phase4(4: cl/rel/asp/voiced) + f0v(2)',
          '+ x_base_33(33) + pin_mask_33(33) · 配套 252 音标集 78 闭塞 / 80 送气构型库',
        ],
      },
      {
        id: 'qta_base',
        x: 656,
        y: 22,
        w: 290,
        h: 82,
        kind: 'phys',
        tag: '零偏物理基线',
        title: 'Xu Yi 3 阶临界阻尼 qTA',
        lines: ['engine/m33_qta_baseline.py', '塞音启用高刚度 M33_CLOSURE_TAU_SEC'],
      },
      {
        id: 'in_proj',
        x: 112,
        y: 134,
        w: 440,
        h: 52,
        kind: 'cnn',
        title: 'in_proj · Linear(108→256) + LayerNorm + GELU',
        lines: ['将严式特征、构音阶段与基线轨迹投影至 256 维协同表征'],
      },
      {
        id: 'conf6',
        x: 112,
        y: 214,
        w: 440,
        h: 62,
        kind: 'attn',
        tag: '6L 主干',
        title: '6× Conformer (d=256, h=4, k=15)',
        lines: ['建模跨音节协同前瞻与塞音持阻→除阻→送气时序阶段'],
      },
      {
        id: 'bigru',
        x: 112,
        y: 304,
        w: 440,
        h: 54,
        kind: 'rnn',
        title: '1 层双向 BiGRU (h=128×2 → 256D) + 残差 + out_norm',
        lines: ['确保多器官连续平滑动态轨迹，消除帧阶跃'],
      },
      {
        id: 'delta_head',
        x: 112,
        y: 386,
        w: 440,
        h: 62,
        kind: 'out',
        tag: '零初始化',
        title: 'delta_head · 2× Linear(256→256→33)',
        lines: ['eff_delta = delta × (1 - 0.90 × pin_mask_33)', '保留用户 / VoQS 固定通道稳定可控'],
      },
      {
        id: 'res_out',
        x: 112,
        y: 482,
        w: 460,
        h: 74,
        kind: 'out',
        tag: '输出 33D',
        title: 'm33_norm = clamp(x_base_33 + eff_delta, -1, 1)',
        lines: ['81,692 真人实录 + 2,400 颤音训练 · val MAE33=0.06748 (+25.11%)', '口腔闭塞中位面积 0.0119 cm² · 清音 RA 中位 -0.0183'],
      },
      {
        id: 'area_guard',
        x: 656,
        y: 466,
        w: 290,
        h: 90,
        kind: 'phys',
        tag: '1.51 M 守卫',
        title: '冻结 Tract2Area-Proxy v2',
        lines: ['6 区最小截面积实时可微守卫', '+5.0× 闭塞误差惩罚 · cl_area=0.1885 cm²', '兼用于构建期提取构音阶段边界'],
      },
    ],
    edges: [
      { d: 'M 332 104 L 332 134', accent: true },
      { d: 'M 332 186 L 332 214', accent: true },
      { d: 'M 332 276 L 332 304', accent: true },
      { d: 'M 332 358 L 332 386', accent: true },
      { d: 'M 332 448 L 332 482', accent: true },
      { d: 'M 801 104 L 801 428 L 614 428 L 614 518 L 572 518', accent: true, label: 'x_base_33', lx: 676, ly: 420 },
      { d: 'M 572 542 L 656 542', dashed: true, label: '面积约束', lx: 580, ly: 534 },
    ],
  },
  {
    id: 'text2prosody-v3',
    shortTitle: 'Text2Prosody-Lite v3',
    title: 'Text2Prosody-Lite v3（多语种与严式 IPA + 长音 is_long + 东京日语高低重音韵律）',
    badge: '6.37 M · 6×Conformer-192 + BiGRU(96×2) · val_score 2.8494',
    summary:
      '零大语言模型依赖，将 32 维 IPA 特征、10 维位置结构与 4 路离散语言/重音/标点/角色嵌入映射为音素时长，并把预测时长串联至停顿头与 3 点相对半音 F0 头。',
    designNote:
      '覆盖中/英/日/韩/阿/波斯语、通用严式 IPA 与静音 8 槽位，148,622 句训练集包含东京日语高低重音（HTS 标注，100% 命中）与槽位 0 is_long 长音对比，40 音素 ORT CPU 仅 7.30 ms。',
    width: 980,
    height: 600,
    nodes: [
      {
        id: 'in_114',
        x: 90,
        y: 20,
        w: 800,
        h: 76,
        kind: 'io',
        tag: '114 维拼接',
        title: '音素级多维语言学输入（每音素 1 帧）',
        lines: [
          'phon_feat (32D 通用 IPA) + pos_struct (10D 含槽位 0 is_long_vowel/geminate 长音对比)',
          '+ 4 嵌入：lang(8→20) + tone_stress(16→28 含 JA_L/H/FALL) + punct(5→16) + role(4→8)',
        ],
      },
      {
        id: 'proj',
        x: 230,
        y: 124,
        w: 520,
        h: 52,
        kind: 'cnn',
        title: 'in_proj · Linear(114→192) + LayerNorm + GELU',
        lines: ['将音韵符号、位置拓扑与音段发音特征映射至 192 维'],
      },
      {
        id: 'conf6',
        x: 230,
        y: 204,
        w: 520,
        h: 58,
        kind: 'attn',
        tag: '6L 句级语调',
        title: '6× ConformerBlock (dim=192, heads=4, conv_k=7, GN=8)',
        lines: ['捕获跨词组音高下倾与阶梯下移、长短音节节奏与边界延长'],
      },
      {
        id: 'bigru',
        x: 230,
        y: 290,
        w: 520,
        h: 54,
        kind: 'rnn',
        title: '1 层双向 BiGRU (h=96×2→192) + 残差相加 + out_norm',
        lines: ['输出 192 维全句音素韵律上下文特征 h'],
      },
      {
        id: 'head1',
        x: 285,
        y: 372,
        w: 410,
        h: 54,
        kind: 'out',
        tag: 'Head 1 · 时长',
        title: 'dur_head · 2× Linear(192→96→1)',
        lines: ['输出 log_dur（相对 80 ms 基准音素时长）'],
      },
      {
        id: 'cat_dur',
        x: 310,
        y: 452,
        w: 360,
        h: 44,
        kind: 'phys',
        title: '条件串联 · concat(h, log_dur) → 193 维',
        lines: ['令停顿判别与基频轮廓感知音节时长分布'],
      },
      {
        id: 'head2',
        x: 90,
        y: 522,
        w: 360,
        h: 62,
        kind: 'out',
        tag: 'Head 2 · 停顿',
        title: 'pause_head (193→96→2)',
        lines: ['pause_logit + log_pause_dur', '预测词/短语级停顿概率与时长'],
      },
      {
        id: 'head3',
        x: 530,
        y: 522,
        w: 360,
        h: 62,
        kind: 'out',
        tag: 'Head 3 · 基频',
        title: 'f0_head (193→192→4)',
        lines: ['f0_st3 (起/中/尾 3 点相对半音) + voiced_logit', 'JA r=0.8866 / ZH r=0.7653'],
      },
    ],
    edges: [
      { d: 'M 490 96 L 490 124' },
      { d: 'M 490 176 L 490 204', accent: true },
      { d: 'M 490 262 L 490 290', accent: true },
      { d: 'M 490 344 L 490 372' },
      { d: 'M 490 426 L 490 452', accent: true },
      { d: 'M 230 317 L 180 317 L 180 474 L 310 474', dashed: true, label: 'h (192D)', lx: 112, ly: 398 },
      { d: 'M 415 496 L 415 510 L 270 510 L 270 522', accent: true },
      { d: 'M 565 496 L 565 510 L 710 510 L 710 522', accent: true },
    ],
  },
  {
    id: 'tract2area-v2',
    shortTitle: 'Tract2Area-Proxy v2',
    title: 'Tract2Area-Proxy v2（百万级 R21 声道 20 维 → 6 区最小与 50 管截面积代理）',
    badge: '1.51 M · 5×ResMLP-384 · R²=0.99805 · 紧缩 MAE 0.00975 cm² · ORT 1.69 ms',
    summary:
      '基于 1,000,000 训练与 30,000 验证 R21 原生构型，用纯残差多层感知机精确近似 VocalTractLab 声管几何解算，毫秒级输出 6 个收窄关键区最小面积与 50 管完整截面积。',
    designNote:
      '引入 8 h 12 类颤音与高收窄度扰动样本后，紧缩区（≤0.30 cm²）误差达亚平方毫米级别（0.00975 cm²），为 IPA2Tract v4 与实时渲染校验提供精确可微梯度。',
    width: 980,
    height: 465,
    nodes: [
      {
        id: 'in_20',
        x: 240,
        y: 22,
        w: 500,
        h: 64,
        kind: 'io',
        tag: '20D R21',
        title: 'tract20_norm (B, T, 20)',
        lines: ['HX, HY, JX, JA, LP, LD, VS, VO, TCX..TS3 (17D) + TRX, TRY, LH (3D)'],
      },
      {
        id: 'in_proj',
        x: 240,
        y: 114,
        w: 500,
        h: 52,
        kind: 'rnn',
        title: 'in_proj · Linear(20→384) + GELU',
        lines: ['无卷积无 RNN，纯逐帧独立高效张量投影'],
      },
      {
        id: 'res_mlp',
        x: 190,
        y: 194,
        w: 600,
        h: 96,
        kind: 'rnn',
        tag: '5× ResMLP',
        title: '5 级残差多层感知机 (dim=384) + out_norm',
        lines: [
          '每层结构：LayerNorm(384) → Linear(384→384) → GELU → Linear(384→384) + x',
          '80 epochs 训练于 1,000,000 构型（48% M33 + 16% 颤音 + 20% 微扰 + 16% 参数边界盒采样）',
        ],
      },
      {
        id: 'head_6z',
        x: 90,
        y: 326,
        w: 380,
        h: 112,
        kind: 'phys',
        tag: 'R²=0.998',
        title: 'zone_head (384→6) + Softplus',
        lines: [
          'area_cm2 (B, T, 6) 非负最小截面积（cm²）：',
          'min_oral · labial · coronal · dorsal · pharynx · nasal',
          '紧缩区 MAE 0.00975 cm² · 鼻腔 R²=0.99992',
        ],
      },
      {
        id: 'head_50t',
        x: 510,
        y: 326,
        w: 380,
        h: 112,
        kind: 'out',
        tag: '50 管函数',
        title: 'tube_head (384→50) + Softplus',
        lines: [
          'areas50_cm2 (B, T, 50) 完整 50 截面面积曲线',
          '全管 MAE 0.04279 cm² · ORT 误差 0.00046 cm²',
          '3s / 150 帧纯 CPU ORT 前向 1.69 ms（导验 1.27 ms）',
        ],
      },
    ],
    edges: [
      { d: 'M 490 86 L 490 114' },
      { d: 'M 490 166 L 490 194', accent: true },
      { d: 'M 410 290 L 410 308 L 280 308 L 280 326', accent: true },
      { d: 'M 570 290 L 570 308 L 700 308 L 700 326' },
    ],
  },
];

const activeDiagramId = ref<string>(DIAGRAMS[0].id);
const showAllDiagrams = ref<boolean>(false);

const visibleDiagrams = computed<readonly ArchDiagramSpec[]>(() => {
  if (showAllDiagrams.value) return DIAGRAMS;
  const found = DIAGRAMS.find((d) => d.id === activeDiagramId.value);
  return found ? [found] : [DIAGRAMS[0]];
});

function nodeTitleY(node: ArchNode): number {
  if (node.lines.length <= 2) return node.y + 22;
  return node.y + 21;
}

function nodeLineY(node: ArchNode, idx: number): number {
  const startY = node.lines.length >= 4 ? node.y + 42 : node.y + 41;
  const step = node.lines.length >= 4 ? 19 : 17;
  return startY + idx * step;
}
</script>

<template>
  <div class="arch-diagrams-wrap">
    <!-- Top toolbar: 7 M33 model tabs + expand-all toggle -->
    <div class="arch-toolbar">
      <div class="arch-tab-row">
        <button
          v-for="d in DIAGRAMS"
          :key="d.id"
          type="button"
          class="btn xs"
          :class="{ primary: !showAllDiagrams && activeDiagramId === d.id }"
          @click="
            showAllDiagrams = false;
            activeDiagramId = d.id;
          "
        >
          {{ d.shortTitle }}
        </button>
      </div>
      <div class="arch-tool-right">
        <button
          type="button"
          class="btn xs"
          :class="{ active: showAllDiagrams }"
          @click="showAllDiagrams = !showAllDiagrams"
        >
          <IconSvg name="layers" :size="12" />
          <span>{{ showAllDiagrams ? '切回单图精览' : `全部展开 (${DIAGRAMS.length} 图)` }}</span>
        </button>
      </div>
    </div>

    <div class="arch-legend">
      <span v-for="item in LEGEND_ITEMS" :key="item.kind" class="arch-legend-item">
        <i class="arch-dot" :class="`kind-${item.kind}`" />
        <span>{{ item.label }}</span>
      </span>
    </div>

    <div class="arch-list">
      <div v-for="diag in visibleDiagrams" :key="diag.id" class="editorial-card arch-diagram-card selectable">
        <div class="arch-card-head">
          <strong>{{ diag.title }}</strong>
          <span class="tree-tag mono">{{ diag.badge }}</span>
        </div>
        <p class="muted arch-summary">{{ diag.summary }}</p>

        <div class="arch-svg-frame">
          <svg
            :viewBox="`0 0 ${diag.width} ${diag.height}`"
            class="arch-svg"
            role="img"
            :aria-label="diag.title"
          >
            <defs>
              <marker
                :id="`arrow-${diag.id}`"
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6.5"
                markerHeight="6.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.2 L 8.8 5 L 0 8.8 z" class="arch-marker" />
              </marker>
              <marker
                :id="`arrow-accent-${diag.id}`"
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6.5"
                markerHeight="6.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.2 L 8.8 5 L 0 8.8 z" class="arch-marker-accent" />
              </marker>
            </defs>

            <!-- Connectors -->
            <g>
              <template v-for="(edge, eIdx) in diag.edges" :key="eIdx">
                <path
                  :d="edge.d"
                  fill="none"
                  class="arch-edge"
                  :class="{ dashed: edge.dashed, accent: edge.accent }"
                  :marker-end="edge.accent ? `url(#arrow-accent-${diag.id})` : `url(#arrow-${diag.id})`"
                />
                <text
                  v-if="edge.label && edge.lx != null && edge.ly != null"
                  :x="edge.lx"
                  :y="edge.ly"
                  class="arch-edge-label"
                >
                  {{ edge.label }}
                </text>
              </template>
            </g>

            <!-- Nodes -->
            <g v-for="node in diag.nodes" :key="node.id" :class="`arch-node kind-${node.kind}`">
              <rect
                :x="node.x"
                :y="node.y"
                :width="node.w"
                :height="node.h"
                rx="8"
                ry="8"
                class="arch-node-bg"
              />
              <rect
                :x="node.x"
                :y="node.y"
                width="4"
                :height="node.h"
                rx="2"
                class="arch-node-bar"
              />
              <text
                :x="node.x + 14"
                :y="nodeTitleY(node)"
                class="arch-node-title"
              >
                {{ node.title }}
              </text>
              <g v-if="node.tag">
                <text
                  :x="node.x + node.w - 10"
                  :y="nodeTitleY(node)"
                  text-anchor="end"
                  class="arch-node-tag"
                >
                  {{ node.tag }}
                </text>
              </g>
              <text
                v-for="(line, lIdx) in node.lines"
                :key="lIdx"
                :x="node.x + 14"
                :y="nodeLineY(node, lIdx)"
                class="arch-node-line"
              >
                {{ line }}
              </text>
            </g>
          </svg>
        </div>

        <div class="arch-design-note">
          <IconSvg name="info" :size="13" />
          <span>{{ diag.designNote }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.arch-diagrams-wrap {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.arch-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.arch-tab-row,
.arch-tool-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.arch-legend {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  font-size: 0.82rem;
  color: var(--muted);
  padding: 6px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 55%, var(--panel));
}

.arch-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.arch-dot {
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 2px;
}

.arch-dot.kind-io {
  background: var(--muted);
}
.arch-dot.kind-cnn {
  background: var(--teal);
}
.arch-dot.kind-attn {
  background: var(--accent);
}
.arch-dot.kind-rnn {
  background: var(--violet);
}
.arch-dot.kind-phys {
  background: var(--success);
}
.arch-dot.kind-out {
  background: var(--warning);
}

.arch-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.arch-diagram-card {
  box-shadow: none;
  gap: 10px;
}

.arch-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 0.96rem;
}

.arch-summary {
  margin: 0;
  font-size: 0.89rem;
  line-height: 1.58;
}

.arch-svg-frame {
  width: 100%;
  overflow-x: auto;
  border-radius: var(--r-panel);
  border: 1px solid var(--panel-border);
  background:
    radial-gradient(circle at 18% 12%, color-mix(in srgb, var(--accent) 5%, transparent), transparent 48%),
    color-mix(in srgb, var(--app) 76%, var(--panel));
  padding: 12px;
  box-sizing: border-box;
}

.arch-svg {
  display: block;
  width: 100%;
  min-width: 720px;
  max-width: 1060px;
  height: auto;
  margin: 0 auto;
  font-family: var(--font-ui, system-ui, sans-serif);
}

.arch-edge {
  stroke: color-mix(in srgb, var(--muted) 72%, var(--panel-border));
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.arch-edge.dashed {
  stroke-dasharray: 5 4;
}

.arch-edge.accent {
  stroke: color-mix(in srgb, var(--accent) 82%, var(--text));
  stroke-width: 2;
}

.arch-marker {
  fill: color-mix(in srgb, var(--muted) 78%, var(--panel-border));
}

.arch-marker-accent {
  fill: color-mix(in srgb, var(--accent) 88%, var(--text));
}

.arch-edge-label {
  font-size: 11px;
  font-weight: 600;
  fill: var(--muted);
  font-family: var(--font-mono, monospace);
}

.arch-node-bg {
  fill: color-mix(in srgb, var(--ctrl-bg) 88%, var(--panel));
  stroke: var(--panel-border);
  stroke-width: 1.25;
}

.arch-node.kind-io .arch-node-bar {
  fill: var(--muted);
}
.arch-node.kind-io .arch-node-bg {
  stroke: color-mix(in srgb, var(--muted) 45%, var(--panel-border));
}

.arch-node.kind-cnn .arch-node-bar {
  fill: var(--teal);
}
.arch-node.kind-cnn .arch-node-bg {
  fill: color-mix(in srgb, var(--teal) 7%, var(--ctrl-bg));
  stroke: color-mix(in srgb, var(--teal) 42%, var(--panel-border));
}

.arch-node.kind-attn .arch-node-bar {
  fill: var(--accent);
}
.arch-node.kind-attn .arch-node-bg {
  fill: color-mix(in srgb, var(--accent) 10%, var(--ctrl-bg));
  stroke: color-mix(in srgb, var(--accent) 52%, var(--panel-border));
}

.arch-node.kind-rnn .arch-node-bar {
  fill: var(--violet);
}
.arch-node.kind-rnn .arch-node-bg {
  fill: color-mix(in srgb, var(--violet) 8%, var(--ctrl-bg));
  stroke: color-mix(in srgb, var(--violet) 44%, var(--panel-border));
}

.arch-node.kind-phys .arch-node-bar {
  fill: var(--success);
}
.arch-node.kind-phys .arch-node-bg {
  fill: color-mix(in srgb, var(--success) 9%, var(--ctrl-bg));
  stroke: color-mix(in srgb, var(--success) 46%, var(--panel-border));
}

.arch-node.kind-out .arch-node-bar {
  fill: var(--warning);
}
.arch-node.kind-out .arch-node-bg {
  fill: color-mix(in srgb, var(--warning) 8%, var(--ctrl-bg));
  stroke: color-mix(in srgb, var(--warning) 46%, var(--panel-border));
}

.arch-node-title {
  font-size: 12.6px;
  font-weight: 700;
  fill: var(--text);
}

.arch-node-tag {
  font-size: 10.5px;
  font-weight: 700;
  fill: var(--accent);
  font-family: var(--font-mono, monospace);
}

.arch-node-line {
  font-size: 11.2px;
  fill: var(--muted);
  font-family: var(--font-mono, var(--font-ui, monospace));
}

.arch-design-note {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 7px 10px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--accent) 7%, var(--panel));
  border-left: 3px solid var(--accent);
  font-size: 0.86rem;
  line-height: 1.56;
  color: var(--text);
}

.arch-design-note :deep(svg) {
  flex: none;
  margin-top: 2px;
  color: var(--accent);
}
</style>
