"""VoxFigura M33 14-dim phonation presets, user preset CRUD store, and time-varying modulation engine.

Canonical 14-dim phonation vector (PR strictly in Pa, matching M33 contract indices 20..32 + 19):
  [PR(Pa), XB(cm), XT(cm), CA(cm2), LAG(rad), RA, FL(%), DP, SKEW, REG, ASP_G, ASP_TILT, SHIM(%), LH(cm)]
"""
from __future__ import annotations

from dataclasses import dataclass, field
import json
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np

from onnx_inference import ensure_pure_numpy_imports

ensure_pure_numpy_imports()

from m27_voice_morph.alignment import (
    _interp_trajectory_by_map,
    align_m27_anchors,
    align_m27_dtw,
    build_timing_morphed_maps,
)
from m27_voice_morph.curves import (
    F0ShiftOutOfRange,
    apply_f0_semitone_coupling,
    sample_curve_50hz,
    slerp_speaker_sequence,
    smooth_curve_anti_click,
)
from m27_voice_morph.morpher import DIPLOPHONIA_MODES
from m33_onnx_runtime import (
    F0_SYNTH_MAX,
    F0_WIDE_MAX,
    F0_WIDE_MIN,
    M33_INDEX,
    M33_MAX,
    M33_MIN,
    M33_NEUTRAL,
    SOURCE14_M33_INDICES,
    SOURCE14_NAMES,
    denormalize_m33,
    normalize_m33,
)

ENGINE_DIR = Path(__file__).resolve().parent
VOQS_M33_JSON_PATH = ENGINE_DIR / "m33_voqs_presets.json"

M33_SOURCE14_SPECS: Tuple[Dict[str, Any], ...] = (
    {
        "index": 0, "key": "PR", "label_zh": "声门下压", "unit": "Pa",
        "min": 0.0, "max": 1600.0, "neutral": 800.0, "step": 10.0, "decimals": 0,
        "group": "drive", "group_label": "驱动与喉位",
        "hint": "肺部向上推动声带的气压（Pa）；越高声音越响亮紧实，过低趋于轻声或停振",
    },
    {
        "index": 1, "key": "XB", "label_zh": "声带下缘位移", "unit": "cm",
        "min": -0.05, "max": 0.30, "neutral": 0.05, "step": 0.002, "decimals": 3,
        "group": "geometry", "group_label": "声门几何与闭合",
        "hint": "声带下缘静止开合度（cm）；负值表示内收挤压（紧声），增大表示声门张开漏气（气声/清化）",
    },
    {
        "index": 2, "key": "XT", "label_zh": "声带上缘位移", "unit": "cm",
        "min": -0.05, "max": 0.30, "neutral": 0.05, "step": 0.002, "decimals": 3,
        "group": "geometry", "group_label": "声门几何与闭合",
        "hint": "声带上缘静止开合度（cm）；与下缘差值决定声门收敛/发散角及闭合锐度",
    },
    {
        "index": 3, "key": "CA", "label_zh": "后声门裂面积", "unit": "cm²",
        "min": -0.25, "max": 0.25, "neutral": 0.02, "step": 0.005, "decimals": 3,
        "group": "geometry", "group_label": "声门几何与闭合",
        "hint": "杓状软骨间后部裂隙面积（cm²）；增大显著增加持续漏气感（气声/耳语声）",
    },
    {
        "index": 4, "key": "LAG", "label_zh": "上下缘相位滞后", "unit": "rad",
        "min": 0.0, "max": 3.1415, "neutral": 1.222, "step": 0.02, "decimals": 2,
        "group": "geometry", "group_label": "声门几何与闭合",
        "hint": "声带黏膜波下缘领先上缘的相位差（rad）；假声较低，厚重胸声或嘎裂声较高",
    },
    {
        "index": 5, "key": "RA", "label_zh": "周期振动振幅", "unit": "",
        "min": -1.0, "max": 1.0, "neutral": 1.0, "step": 0.01, "decimals": 2,
        "group": "vibration", "group_label": "周期振动与声区",
        "hint": "声带周期性振动的相对振幅；1 为充分浊音，0 或负值关闭周期振动（耳语/清化）",
    },
    {
        "index": 6, "key": "FL", "label_zh": "低频自然微颤", "unit": "%",
        "min": 0.0, "max": 100.0, "neutral": 20.0, "step": 1.0, "decimals": 0,
        "group": "perturbation", "group_label": "噪声与不规则微扰",
        "hint": "基频的慢速自然起伏微颤（Flutter，%）；适度提升自然度，过高呈颤抖感",
    },
    {
        "index": 7, "key": "DP", "label_zh": "规律双脉冲", "unit": "",
        "min": 0.0, "max": 1.0, "neutral": 0.0, "step": 0.01, "decimals": 2,
        "group": "perturbation", "group_label": "噪声与不规则微扰",
        "hint": "奇偶周期交替振幅（周期倍增 / 0.5× 次谐波），决定真嘎裂声与低频脉冲粗糙感",
    },
    {
        "index": 8, "key": "SKEW", "label_zh": "声门闭合偏度", "unit": "",
        "min": -0.5, "max": 0.5, "neutral": 0.15, "step": 0.01, "decimals": 2,
        "group": "vibration", "group_label": "周期振动与声区",
        "hint": "声门气流脉冲的倾斜偏度；正值闭合更陡峭明亮（高频谐波强），负值更柔和暗沉",
    },
    {
        "index": 9, "key": "REG", "label_zh": "声带厚薄声区", "unit": "",
        "min": 0.0, "max": 1.0, "neutral": 0.15, "step": 0.01, "decimals": 2,
        "group": "vibration", "group_label": "周期振动与声区",
        "hint": "声带振动有效厚度（0 为厚实胸声，1 为轻薄假声边缘振动）",
    },
    {
        "index": 10, "key": "ASP_G", "label_zh": "气声湍流噪声", "unit": "",
        "min": 0.0, "max": 1.0, "neutral": 0.0, "step": 0.01, "decimals": 2,
        "group": "perturbation", "group_label": "噪声与不规则微扰",
        "hint": "独立声门气声/耳语湍流噪声强度；增大后增强呼吸感与气擦声",
    },
    {
        "index": 11, "key": "ASP_TILT", "label_zh": "气声噪声明暗", "unit": "",
        "min": -1.0, "max": 1.0, "neutral": 0.0, "step": 0.02, "decimals": 2,
        "group": "perturbation", "group_label": "噪声与不规则微扰",
        "hint": "气声噪声的频谱倾斜（负值偏低沉暗暖，正值偏明亮清脆；需配合气声噪声生效）",
    },
    {
        "index": 12, "key": "SHIM", "label_zh": "随机振幅微扰", "unit": "%",
        "min": 0.0, "max": 100.0, "neutral": 0.0, "step": 1.0, "decimals": 0,
        "group": "perturbation", "group_label": "噪声与不规则微扰",
        "hint": "逐周期独立随机振幅抖动（Shimmer，%）；带来非规律沙哑微粗糙感，与双脉冲正交",
    },
    {
        "index": 13, "key": "LH", "label_zh": "独立喉位高度", "unit": "cm",
        "min": -1.0, "max": 1.0, "neutral": 0.0, "step": 0.02, "decimals": 2,
        "group": "drive", "group_label": "驱动与喉位",
        "hint": "独立喉头垂直高度偏移（cm）；正值抬高喉位缩短声道变亮，负值压低喉位拉长声道变浑厚",
    },
)

M33_ORGAN_GROUPS: Dict[str, Dict[str, Any]] = {
    "glottis": {
        "id": "glottis",
        "label": "声门发声态 (12维)",
        "desc": "XB, XT, CA, LAG, RA, FL, DP, SKEW, REG, ASP_G, ASP_TILT, SHIM：决定气声/紧声/嘎裂/假声等声源形态",
        "indices": list(range(21, 33)),
        "recommended_delta": False,
        "coupling_note": "高独立性：M33 原生 G2019 声源与声道滤波器解耦，适合任意混合",
    },
    "f0_pr": {
        "id": "f0_pr",
        "label": "音高与声门下压 (F0 + PR)",
        "desc": "宽音域基频轮廓（训练 20–1200 Hz，运行时扩展至 F0_SYNTH_MAX = 3200 Hz）与声门下压驱动包络",
        "indices": [20],
        "includes_f0": True,
        "recommended_delta": False,
        "coupling_note": "高独立性：决定语调起伏与响度强弱",
    },
    "timing": {
        "id": "timing",
        "label": "时长与韵律 (标注对齐)",
        "desc": "逐音节/音素迁移时长与停顿节律（需 A、B 完成文字或音节标注对齐）",
        "indices": [],
        "is_timing": True,
        "requires_alignment": True,
        "recommended_delta": False,
        "coupling_note": "需双人文字或音节标注对齐：0% 保持 A 的节律时长，100% 迁移 B 的时长与停顿韵律",
    },
    "tract_all": {
        "id": "tract_all",
        "label": "整套声道滤波器 (20维)",
        "desc": "全部 20 维口腔/咽腔/唇/软腭/舌根/独立喉位高度构音轨迹",
        "indices": list(range(0, 20)),
        "recommended_delta": False,
        "coupling_note": "整体替换安全：完整移植第二人的构音方式与口音",
    },
    "lips": {
        "id": "lips",
        "label": "唇部构型 (LP, LD)",
        "desc": "双唇前突与开合度",
        "indices": [4, 5],
        "recommended_delta": False,
        "coupling_note": "较独立：适合移植圆唇/展唇与提前圆唇协同发音",
    },
    "velum": {
        "id": "velum",
        "label": "软腭与鼻化 (VS, VO)",
        "desc": "软腭形状与腭咽口面积",
        "indices": [6, 7],
        "recommended_delta": False,
        "coupling_note": "高独立性：无损控制鼻化程度与软腭早开时机",
    },
    "larynx": {
        "id": "larynx",
        "label": "喉位与舌骨 (HX, HY, LH)",
        "desc": "舌骨前后高低与独立喉位高度偏移，改变声道总长与音色明暗",
        "indices": [0, 1, 19],
        "recommended_delta": True,
        "coupling_note": "较独立：建议开启相对偏移以适配个体解剖基准",
    },
    "tongue_jaw": {
        "id": "tongue_jaw",
        "label": "舌颌与舌根组 (JX, JA, TC, TT, TB, TS, TR)",
        "desc": "下颌、舌体/舌尖/舌叶/舌侧缘与独立舌根联动整体",
        "indices": [2, 3, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18],
        "recommended_delta": True,
        "coupling_note": "强耦合组：整组替换或开启相对偏移可避免舌腭穿模与漏气",
    },
    "speaker": {
        "id": "speaker",
        "label": "说话人音色 (Vox2Spk-Lite)",
        "desc": "512 维发声态解耦静态音色身份，在时间轴上球面插值",
        "indices": [],
        "is_speaker": True,
        "recommended_delta": False,
        "coupling_note": "仅作用于 Tract2Vox-Lite，用于句内音色过渡",
    },
}

# Built-in VoQS metadata definitions. Where `m33_voqs_presets.json` has an extracted recording entry,
# its 14-dim steady-state M33 vector overrides `fallback_source14_pa` directly.
_BUILTIN_PRESET_TEMPLATES: Tuple[Dict[str, Any], ...] = (
    {
        "id": "modal",
        "label": "常态浊声 (Modal · V)",
        "desc": "自然均衡的常态浊声（V5-Hybrid-TD-FIR 校准版，贴近 M33 实录反演锚点）",
        "fallback_source14_pa": [1020.0, 0.037, 0.036, 0.013, 1.36, 0.93, 7.0, 0.00, 0.22, 0.015, 0.01, 0.06, 0.8, 0.05],
        "f0_shift_semitones": 0.0,
        "default_f0_coupling": False,
        "is_voiceless_target": False,
        "builtin": True,
    },
    {
        "id": "breathy",
        "label": "气声 (Breathy · V̤)",
        "desc": "贴近语音学弛声/气嗓音（murmur）的低张力松弛闭合（SKEW −0.34、高 H1−A3 陡倾斜）与柔和内敛气噪",
        "fallback_source14_pa": [920.0, 0.074, 0.056, 0.072, 1.45, 0.55, 6.8, 0.00, -0.34, 0.18, 0.38, 0.08, 0.9, -0.04],
        "f0_shift_semitones": -0.5,
        "default_f0_coupling": False,
        "is_voiceless_target": False,
        "builtin": True,
    },
    {
        "id": "pressed",
        "label": "紧声 (Pressed · V͈)",
        "desc": "适度声门内收、提升闭合偏度 SKEW 与轻抬喉，紧实明亮且自然不刺耳（V5-Hybrid-TD-FIR 校准版）",
        "fallback_source14_pa": [1220.0, 0.020, 0.020, 0.002, 1.52, 0.94, 5.5, 0.00, 0.34, 0.00, 0.00, 0.00, 0.5, 0.12],
        "f0_shift_semitones": 1.0,
        "default_f0_coupling": False,
        "is_voiceless_target": False,
        "builtin": True,
    },
    {
        "id": "creaky",
        "label": "嘎裂声 (Creaky · V̰)",
        "desc": "自然柔和的双脉冲（DP）与紧凑闭合，默认自动压低基频至约 66 Hz（V5-Hybrid-TD-FIR 校准版）",
        "fallback_source14_pa": [780.0, 0.030, 0.028, 0.004, 1.58, 0.84, 10.0, 0.38, 0.24, 0.01, 0.00, -0.25, 1.5, 0.00],
        "f0_shift_semitones": -12.0,
        "f0_target_hz": 66.0,
        "f0_jitter_ratio": 0.08,
        "pr_pulse_ratio": 0.18,
        "supports_creak_irregularity": True,
        "default_creak_irregularity": 0.30,
        "default_f0_coupling": True,
        "is_voiceless_target": False,
        "builtin": True,
    },
    {
        "id": "falsetto",
        "label": "假声 (Falsetto · F)",
        "desc": "清亮贴近实录的薄声带高声区（REG 约 0.60）与低相位滞后，自动抬高基频（V5-Hybrid-TD-FIR 校准版）",
        "fallback_source14_pa": [880.0, 0.046, 0.046, 0.020, 0.76, 0.68, 7.0, 0.00, 0.05, 0.60, 0.03, 0.00, 0.5, 0.04],
        "f0_shift_semitones": 10.0,
        "f0_target_hz": 400.0,
        "f0_min_lift_semitones": 8.0,
        "default_f0_coupling": True,
        "is_voiceless_target": False,
        "builtin": True,
    },
    {
        "id": "whispery",
        "label": "耳语声 (Whispery · Ṿ)",
        "desc": "清透后声门耳语摩擦（ASP_G 0.90、ASP_TILT +0.45、微提喉 LH +0.16）叠加清晰可辨的底层浊音（RA 0.15），与纯耳语自然衔接",
        "fallback_source14_pa": [1000.0, 0.102, 0.068, 0.130, 1.68, 0.15, 7.0, 0.00, -0.14, 0.03, 0.90, 0.45, 0.8, 0.16],
        "f0_shift_semitones": 0.0,
        "default_f0_coupling": False,
        "is_voiceless_target": False,
        "builtin": True,
    },
    {
        "id": "whisper",
        "label": "耳语 (Whisper · W)",
        "desc": "彻底关闭周期浊音振动（RA = −0.85），清透微提喉耳语气流（ASP_G 0.86、ASP_TILT +0.48、LH +0.22）并默认保护原有清辅音",
        "fallback_source14_pa": [880.0, 0.098, 0.064, 0.115, 1.70, -0.85, 0.0, 0.00, 0.00, 0.00, 0.86, 0.48, 0.0, 0.22],
        "f0_shift_semitones": 0.0,
        "default_f0_coupling": False,
        "is_voiceless_target": False,
        "builtin": True,
    },
    {
        "id": "voiceless",
        "label": "清化 (Voiceless)",
        "desc": "声门完全张开（XB/XT 0.28 cm、CA 0.23 cm²）且关闭周期振动，气流顺畅通透通过",
        "fallback_source14_pa": [680.0, 0.280, 0.280, 0.230, 1.22, -0.40, 0.0, 0.00, 0.00, 0.00, 0.26, -0.58, 0.0, 0.00],
        "pr_modulation_ratio": 0.72,
        "f0_shift_semitones": 0.0,
        "default_f0_coupling": False,
        "is_voiceless_target": True,
        "builtin": True,
    },
    {
        "id": "creak",
        "label": "嘎裂 (Creak · C)",
        "desc": "极低频木质离散脉冲与规律双脉冲微扰，默认自动压低基频至约 34 Hz（V5-Hybrid-TD-FIR 校准版）",
        "fallback_source14_pa": [640.0, 0.032, 0.032, 0.004, 1.74, 0.72, 12.0, 0.52, 0.24, 0.01, 0.00, -0.35, 1.8, -0.10],
        "f0_shift_semitones": -12.0,
        "f0_target_hz": 34.0,
        "f0_jitter_ratio": 0.12,
        "pr_pulse_ratio": 0.28,
        "supports_creak_irregularity": True,
        "default_creak_irregularity": 0.30,
        "default_f0_coupling": True,
        "is_voiceless_target": False,
        "experimental": False,
        "builtin": True,
    },
    {
        "id": "whispery_creaky",
        "label": "耳语嘎裂声 (Whispery Creaky · V̰̣)",
        "desc": "约 60 Hz 双脉冲嘎裂叠加充沛宽裂隙耳语摩擦（V5-Hybrid-TD-FIR 校准版）",
        "fallback_source14_pa": [1280.0, 0.066, 0.046, 0.076, 1.74, 0.50, 12.0, 0.56, 0.10, 0.02, 0.68, 0.12, 2.8, -0.06],
        "f0_shift_semitones": -12.0,
        "f0_target_hz": 60.0,
        "f0_jitter_ratio": 0.09,
        "pr_pulse_ratio": 0.16,
        "supports_creak_irregularity": True,
        "default_creak_irregularity": 0.30,
        "default_f0_coupling": True,
        "is_voiceless_target": False,
        "experimental": False,
        "builtin": True,
    },
    {
        "id": "whispery_falsetto",
        "label": "耳语假声 (Whispery Falsetto · F̣)",
        "desc": "薄声带假声（REG 约 0.64）与持续耳语气擦均衡并存，自适应抬高基频（V5-Hybrid-TD-FIR 校准版）",
        "fallback_source14_pa": [1060.0, 0.076, 0.052, 0.076, 0.78, 0.30, 8.0, 0.00, -0.14, 0.64, 0.52, 0.12, 1.1, 0.00],
        "f0_shift_semitones": 8.0,
        "f0_target_hz": 360.0,
        "f0_min_lift_semitones": 7.0,
        "default_f0_coupling": True,
        "is_voiceless_target": False,
        "experimental": False,
        "builtin": True,
    },
    {
        "id": "creaky_falsetto",
        "label": "嘎裂假声 (Creaky Falsetto · F̰)",
        "desc": "薄声带高声区（REG 约 0.68）叠加分明低频嘎裂脉冲（DP 约 0.82）与自然微扰",
        "fallback_source14_pa": [820.0, 0.036, 0.036, 0.014, 0.88, 0.72, 16.0, 0.82, 0.05, 0.68, 0.02, -0.12, 18.0, 0.03],
        "f0_shift_semitones": 7.0,
        "f0_target_hz": 340.0,
        "f0_min_lift_semitones": 6.0,
        "f0_jitter_ratio": 0.09,
        "pr_pulse_ratio": 0.28,
        "supports_creak_irregularity": True,
        "default_creak_irregularity": 0.30,
        "default_f0_coupling": True,
        "is_voiceless_target": False,
        "experimental": True,
        "builtin": True,
    },
    {
        "id": "whispery_creaky_falsetto",
        "label": "耳语嘎裂假声 (Whispery Creaky Falsetto · F̰̣)",
        "desc": "薄声带高声区叠加清晰嘎裂脉冲（DP 约 0.80）与充沛耳语气层（ASP_G 约 0.80）",
        "fallback_source14_pa": [1080.0, 0.092, 0.064, 0.125, 1.02, 0.28, 15.0, 0.80, -0.08, 0.62, 0.80, 0.06, 16.0, 0.00],
        "f0_shift_semitones": 6.5,
        "f0_target_hz": 310.0,
        "f0_min_lift_semitones": 5.5,
        "f0_jitter_ratio": 0.09,
        "pr_pulse_ratio": 0.28,
        "supports_creak_irregularity": True,
        "default_creak_irregularity": 0.30,
        "default_f0_coupling": True,
        "is_voiceless_target": False,
        "experimental": True,
        "builtin": True,
    },
    {
        "id": "raised_larynx",
        "label": "喉位偏高声 (Raised Larynx · L̝)",
        "desc": "独立喉位高度 LH +0.85 cm 与舌骨 HY +0.25 cm 协同缩短声道，全部共振峰物理上移清亮紧凑",
        "fallback_source14_pa": [1080.0, 0.036, 0.036, 0.014, 1.38, 0.93, 6.5, 0.00, 0.28, 0.02, 0.01, 0.08, 0.8, 0.85],
        "lh_override_cm": 0.85,
        "larynx_hy_delta_cm": 0.25,
        "f0_shift_semitones": 1.2,
        "default_f0_coupling": False,
        "is_voiceless_target": False,
        "experimental": False,
        "builtin": True,
    },
    {
        "id": "lowered_larynx",
        "label": "喉位偏低声 (Lowered Larynx · L̞)",
        "desc": "独立喉位高度 LH −0.85 cm 与舌骨 HY −0.25 cm 协同拉长声道，全部共振峰物理下移宽厚深沉",
        "fallback_source14_pa": [980.0, 0.048, 0.048, 0.017, 1.26, 0.89, 8.5, 0.00, 0.16, 0.03, 0.01, -0.12, 1.5, -0.85],
        "lh_override_cm": -0.85,
        "larynx_hy_delta_cm": -0.25,
        "f0_shift_semitones": -1.2,
        "default_f0_coupling": False,
        "is_voiceless_target": False,
        "experimental": False,
        "builtin": True,
    },
)


def source14_to_dict(vec14: Sequence[float]) -> Dict[str, float]:
    return {SOURCE14_NAMES[i]: round(float(vec14[i]), 4) for i in range(14)}


def load_m33_builtin_presets() -> Dict[str, Dict[str, Any]]:
    """Build canonical M33 built-in VoQS presets, overlaying fresh `m33_voqs_presets.json` extractions."""
    extracted: Dict[str, Any] = {}
    model_source = "fallback"
    if VOQS_M33_JSON_PATH.is_file():
        try:
            raw = json.loads(VOQS_M33_JSON_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict) and isinstance(raw.get("presets"), dict):
                extracted = raw["presets"]
                model_source = str(raw.get("model_source", "vox2tract_m33"))
        except (OSError, ValueError):
            extracted = {}

    out: Dict[str, Dict[str, Any]] = {}
    for tpl in _BUILTIN_PRESET_TEMPLATES:
        pid = tpl["id"]
        entry = {k: v for k, v in tpl.items() if k not in ("fallback_source14_pa", "lh_override_cm")}
        rec = extracted.get(pid)
        if isinstance(rec, dict) and isinstance(rec.get("source14_phys_pa"), list) and len(rec["source14_phys_pa"]) == 14:
            src14 = [float(x) for x in rec["source14_phys_pa"]]
            if "lh_override_cm" in tpl:
                src14[13] = float(tpl["lh_override_cm"])
            entry["source_origin"] = "m33_voqs_extracted"
            entry["recording_id"] = rec.get("recording_id")
            entry["extraction_model"] = model_source
        else:
            src14 = [float(x) for x in tpl["fallback_source14_pa"]]
            entry["source_origin"] = "m33_physical_anchor"
        entry["source14_phys_pa"] = [round(x, 4) for x in src14]
        entry["source14_params"] = source14_to_dict(src14)
        out[pid] = entry
    return out


def _migrate_legacy_source9_dpa_to_source14_pa(src9_dpa: Sequence[float]) -> List[float]:
    """Map legacy M27 [PR(dPa), XB, XT, CA, LAG, RA, PS, FL, SHIM] to approximate M33 14-dim Pa."""
    pr_pa = float(np.clip(float(src9_dpa[0]) / 10.0, 0.0, 1600.0))
    xb = float(np.clip(float(src9_dpa[1]), -0.05, 0.30))
    xt = float(np.clip(float(src9_dpa[2]), -0.05, 0.30))
    ca = float(np.clip(float(src9_dpa[3]), -0.25, 0.25))
    lag = float(np.clip(float(src9_dpa[4]), 0.0, 3.1415))
    ra = float(np.clip(float(src9_dpa[5]), -1.0, 1.0))
    ps = float(np.clip(float(src9_dpa[6]), -1.0, 1.0))
    fl = float(np.clip(float(src9_dpa[7]), 0.0, 100.0))
    shim = float(np.clip(float(src9_dpa[8]), 0.0, 100.0))
    skew = float(np.clip(ps * 0.35, -0.5, 0.5))
    reg = float(np.clip(0.5 - 0.5 * ps if lag < 0.9 else 0.05, 0.0, 1.0))
    asp_g = float(np.clip(max(0.0, (ca - 0.025) * 4.0), 0.0, 0.85))
    return [round(x, 4) for x in (pr_pa, xb, xt, ca, lag, ra, fl, 0.0, skew, reg, asp_g, 0.0, shim, 0.0)]


class M33CustomPresetStore:
    """JSON persistence for user custom M33 14-dim phonation presets (create / update / delete)."""

    def __init__(self, path: Path, legacy_path: Optional[Path] = None) -> None:
        self.path = Path(path)
        self.legacy_path = Path(legacy_path) if legacy_path is not None else None

    def _read_dict(self, p: Path) -> Dict[str, Any]:
        if not p.is_file():
            return {}
        try:
            raw = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, UnicodeError, ValueError) as error:
            raise ValueError("无法读取本地发声预设文件，请检查该文件。") from error
        if not isinstance(raw, dict):
            raise ValueError("本地发声预设文件格式无效。")
        return raw

    def _write_dict(self, data: Dict[str, Any]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp.json")
        tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        tmp.replace(self.path)

    def load_all(self) -> Dict[str, Dict[str, Any]]:
        out = load_m33_builtin_presets()
        custom_raw: Dict[str, Any] = {}
        if self.path.is_file():
            try:
                custom_raw = self._read_dict(self.path)
            except ValueError:
                custom_raw = {}
        # Migrate legacy 9-dim user presets gently on read without mutating legacy file
        if self.legacy_path is not None and self.legacy_path.is_file():
            try:
                legacy_raw = self._read_dict(self.legacy_path)
            except ValueError:
                legacy_raw = {}
            for k, v in legacy_raw.items():
                if k in out or k in custom_raw or not isinstance(v, dict):
                    continue
                s9 = v.get("source9_phys")
                if isinstance(s9, list) and len(s9) == 9 and all(isinstance(x, (int, float)) and np.isfinite(x) for x in s9):
                    s14 = _migrate_legacy_source9_dpa_to_source14_pa(s9)
                    custom_raw[k] = {
                        "id": k,
                        "label": str(v.get("label", "旧版预设")),
                        "desc": str(v.get("desc", "由旧版 9 维预设自动映射至 M33 14 维")),
                        "source14_phys_pa": s14,
                        "source14_params": source14_to_dict(s14),
                        "f0_shift_semitones": float(v.get("f0_shift_semitones", 0.0)),
                        "f0_target_hz": v.get("f0_target_hz"),
                        "default_f0_coupling": bool(v.get("default_f0_coupling", False)),
                        "is_voiceless_target": bool(v.get("is_voiceless_target", False)),
                        "source_origin": "migrated_legacy",
                        "builtin": False,
                    }

        for k, v in custom_raw.items():
            if k in out or not isinstance(v, dict):
                continue
            label = v.get("label")
            s14 = v.get("source14_phys_pa")
            if (
                isinstance(label, str)
                and label.strip()
                and isinstance(s14, list)
                and len(s14) == 14
                and all(type(x) in (int, float) and np.isfinite(x) for x in s14)
            ):
                clean14 = [round(float(x), 4) for x in s14]
                out[k] = {
                    **v,
                    "id": k,
                    "label": label.strip(),
                    "source14_phys_pa": clean14,
                    "source14_params": source14_to_dict(clean14),
                    "builtin": False,
                }
        return out

    def save_custom(
        self,
        preset_id: str,
        *,
        label: str,
        source14_phys_pa: Sequence[float],
        desc: str = "自定义 14 维 M33 声门发声预设",
        f0_shift_semitones: float = 0.0,
        f0_target_hz: Optional[float] = None,
        default_f0_coupling: bool = False,
        is_voiceless_target: bool = False,
        ref_f0_hz: Optional[float] = None,
        source_origin: str = "custom_manual",
    ) -> Dict[str, Any]:
        clean14 = [round(float(x), 4) for x in source14_phys_pa]
        if len(clean14) != 14:
            raise ValueError("source14_phys_pa 长度须为 14")
        cur = self._read_dict(self.path)
        entry: Dict[str, Any] = {
            "id": preset_id,
            "label": label.strip(),
            "desc": desc.strip() or "自定义 14 维 M33 声门发声预设",
            "source14_phys_pa": clean14,
            "source14_params": source14_to_dict(clean14),
            "f0_shift_semitones": round(float(f0_shift_semitones), 2),
            "f0_target_hz": round(float(f0_target_hz), 1) if f0_target_hz is not None else None,
            "default_f0_coupling": bool(default_f0_coupling),
            "is_voiceless_target": bool(is_voiceless_target),
            "source_origin": source_origin,
            "builtin": False,
        }
        if ref_f0_hz is not None and np.isfinite(ref_f0_hz):
            entry["ref_f0_hz"] = round(float(ref_f0_hz), 1)
        cur[preset_id] = entry
        self._write_dict(cur)
        return entry

    def update_custom(
        self,
        preset_id: str,
        *,
        label: Optional[str] = None,
        desc: Optional[str] = None,
        source14_phys_pa: Optional[Sequence[float]] = None,
        f0_shift_semitones: Optional[float] = None,
        f0_target_hz: Any = ...,
        default_f0_coupling: Optional[bool] = None,
        is_voiceless_target: Optional[bool] = None,
    ) -> Dict[str, Any]:
        builtins = load_m33_builtin_presets()
        if preset_id in builtins:
            raise ValueError("内置 VoQS 标准发声态不可修改，请另存为自定义预设")
        cur = self._read_dict(self.path)
        existing = cur.get(preset_id)
        if existing is None:
            # Support updating a migrated legacy preset by materializing it into presets_m33.json
            all_p = self.load_all()
            if preset_id not in all_p or all_p[preset_id].get("builtin"):
                raise ValueError("未找到要修改的自定义预设")
            existing = dict(all_p[preset_id])

        updated = dict(existing)
        if label is not None:
            updated["label"] = label.strip()
        if desc is not None:
            updated["desc"] = desc.strip() or updated.get("desc", "自定义 14 维 M33 声门发声预设")
        if source14_phys_pa is not None:
            clean14 = [round(float(x), 4) for x in source14_phys_pa]
            if len(clean14) != 14:
                raise ValueError("source14_phys_pa 长度须为 14")
            updated["source14_phys_pa"] = clean14
            updated["source14_params"] = source14_to_dict(clean14)
        if f0_shift_semitones is not None:
            updated["f0_shift_semitones"] = round(float(f0_shift_semitones), 2)
        if f0_target_hz is not ...:
            updated["f0_target_hz"] = round(float(f0_target_hz), 1) if f0_target_hz is not None else None
        if default_f0_coupling is not None:
            updated["default_f0_coupling"] = bool(default_f0_coupling)
        if is_voiceless_target is not None:
            updated["is_voiceless_target"] = bool(is_voiceless_target)
        updated["id"] = preset_id
        updated["builtin"] = False
        cur[preset_id] = updated
        self._write_dict(cur)
        return updated

    def delete_custom(self, preset_id: str) -> bool:
        if preset_id in load_m33_builtin_presets():
            return False
        removed = False
        if self.path.is_file():
            cur = self._read_dict(self.path)
            if preset_id in cur:
                del cur[preset_id]
                self._write_dict(cur)
                removed = True
        if self.legacy_path is not None and self.legacy_path.is_file():
            try:
                leg = self._read_dict(self.legacy_path)
                if preset_id in leg:
                    del leg[preset_id]
                    tmp = self.legacy_path.with_suffix(".tmp.json")
                    tmp.write_text(json.dumps(leg, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
                    tmp.replace(self.legacy_path)
                    removed = True
            except ValueError:
                pass
        return removed


# ---------------------------------------------------------------------------
# Gating, Extraction & Time-Varying M33 Modulation
# ---------------------------------------------------------------------------

def compute_audio_energy_gate_50hz(
    wav_16k: np.ndarray,
    n_frames: Optional[int] = None,
    *,
    hop_samples: int = 320,
) -> np.ndarray:
    """Compute a soft `[0, 1]` acoustic energy gate at 50 Hz with adaptive noise-floor tracking."""
    w = np.asarray(wav_16k, dtype=np.float32).reshape(-1)
    n = int(n_frames) if n_frames is not None else (len(w) // hop_samples)
    if n <= 0:
        return np.zeros(0, dtype=np.float32)
    need = n * hop_samples
    if len(w) < need:
        w = np.pad(w, (0, need - len(w)), mode="constant")
    frames = w[:need].reshape(n, hop_samples)
    rms = np.sqrt(np.mean(frames * frames, axis=1) + np.float32(1e-12)).astype(np.float32)
    # Bridge isolated 1-frame low-F0 creak inter-pulse dips without dilating silence boundaries
    if n >= 3:
        rms_eff = rms.copy()
        rms_eff[1:-1] = np.maximum(rms[1:-1], np.float32(0.85) * np.minimum(rms[:-2], rms[2:]))
    else:
        rms_eff = rms
    rms_p95 = float(np.percentile(rms_eff, 95)) if n >= 5 else float(np.max(rms_eff))
    if rms_p95 <= 1e-4:
        return np.zeros(n, dtype=np.float32)
    p15 = float(np.percentile(rms_eff, 15)) if n >= 10 else 0.0
    noise_floor = p15 if p15 < 0.15 * rms_p95 else 0.0
    lo_thr = max(1.5e-3, noise_floor * 2.0, rms_p95 * 0.032)
    hi_thr = max(lo_thr * 2.2, rms_p95 * 0.085)
    return np.clip((rms_eff - lo_thr) / max(hi_thr - lo_thr, 1e-5), 0.0, 1.0).astype(np.float32)


def _resample_gate_by_map(gate: Optional[np.ndarray], frame_map: np.ndarray, orig_len: int) -> Optional[np.ndarray]:
    if gate is None or orig_len <= 0:
        return None
    arr = np.asarray(gate, dtype=np.float64).reshape(-1)
    if len(arr) == 0:
        return None
    if len(arr) < orig_len:
        arr = np.pad(arr, (0, orig_len - len(arr)), mode="edge")
    else:
        arr = arr[:orig_len]
    return np.clip(np.interp(frame_map, np.arange(orig_len, dtype=np.float64), arr), 0.0, 1.0).astype(np.float32)


def compute_m33_gates(
    m33_phys: np.ndarray,
    f0_voiced: Optional[np.ndarray] = None,
    *,
    energy_gate: Optional[np.ndarray] = None,
    fps: float = 50.0,
) -> Tuple[np.ndarray, np.ndarray]:
    """Compute smooth `(voiced_gate, speech_gate)` in `[0, 1]` from 50 Hz M33 trajectories (PR in Pa)."""
    pr = m33_phys[:, M33_INDEX["PR"]].astype(np.float32)
    ra = m33_phys[:, M33_INDEX["RA"]].astype(np.float32)

    pr_gate = np.clip((pr - 80.0) / 220.0, 0.0, 1.0)
    if energy_gate is not None and len(pr) > 0:
        eg = np.asarray(energy_gate, dtype=np.float32).reshape(-1)
        if len(eg) > 0:
            if len(eg) < len(pr):
                eg = np.pad(eg, (0, len(pr) - len(eg)), mode="edge")
            pr_gate = pr_gate * np.clip(eg[: len(pr)], 0.0, 1.0)

    ra_gate = np.clip((ra - 0.12) / 0.30, 0.0, 1.0)
    ra_support = np.clip((ra - 0.02) / 0.16, 0.0, 1.0)
    speech_gate = smooth_curve_anti_click(pr_gate, smooth_ms=18.0, fps=fps)

    if f0_voiced is not None:
        v_f0 = np.asarray(f0_voiced, dtype=np.float32).reshape(-1)[: len(pr)]
        v_raw = np.clip(pr_gate * (0.75 * v_f0 * ra_support + 0.25 * ra_gate), 0.0, 1.0)
    else:
        v_raw = np.clip(pr_gate * ra_gate, 0.0, 1.0)
    voiced_gate = smooth_curve_anti_click(v_raw, smooth_ms=18.0, fps=fps)
    return voiced_gate.astype(np.float32), speech_gate.astype(np.float32)


def extract_m33_source14_from_phys(
    m33_phys: np.ndarray,
    f0_hz: np.ndarray,
    *,
    voiced_mask: Optional[np.ndarray] = None,
    speech_mask: Optional[np.ndarray] = None,
    center_fraction: float = 0.4,
) -> Dict[str, Any]:
    """Extract robust median 14-dim M33 phonation vector from the middle 40% steady active frames."""
    arr = np.asarray(m33_phys, dtype=np.float32)
    f0 = np.asarray(f0_hz, dtype=np.float32).reshape(-1)[: len(arr)]
    pr = arr[:, M33_INDEX["PR"]]
    ra = arr[:, M33_INDEX["RA"]]

    if voiced_mask is not None and np.any(voiced_mask):
        mask = np.asarray(voiced_mask, dtype=bool)
    elif speech_mask is not None and np.any(speech_mask):
        mask = np.asarray(speech_mask, dtype=bool)
    else:
        vm = (pr > 120.0) & (ra > 0.22)
        mask = vm if np.any(vm) else (pr > 60.0)
    active_idx = np.flatnonzero(mask)
    if len(active_idx) == 0:
        active_idx = np.arange(len(arr))

    m = len(active_idx)
    if 0.0 < center_fraction < 1.0 and m >= 3:
        keep = max(1, int(round(m * center_fraction)))
        c0 = (m - keep) // 2
        active_idx = active_idx[c0 : c0 + keep]

    steady_src14 = arr[active_idx][:, list(SOURCE14_M33_INDICES)]
    med14 = np.median(steady_src14, axis=0)
    f0_sel = f0[active_idx]
    f0_pos = f0_sel[f0_sel > 1.0]
    med_f0 = float(np.median(f0_pos)) if len(f0_pos) else 150.0
    is_voiceless = bool(med14[5] < 0.15)  # RA < 0.15
    return {
        "source14_phys_pa": [round(float(x), 4) for x in med14.tolist()],
        "ref_f0_hz": round(med_f0, 1),
        "is_voiceless_target": is_voiceless,
        "frames_used": int(len(active_idx)),
    }


@dataclass
class M33PresetMorphConfig:
    preset_id: str = "breathy"
    knots: List[Dict[str, float]] = field(default_factory=lambda: [{"t": 0.0, "v": 1.0}, {"t": 1.0, "v": 1.0}])
    interp_mode: str = "smoothstep"
    enable_voicing_gate: bool = True
    smooth_ms: float = 25.0
    enable_f0_coupling: bool = False
    f0_shift_semitones: Optional[float] = None
    f0_target_hz: Optional[float] = None
    f0_coupling_strength: float = 1.0
    pr_modulation_ratio: float = 0.65
    creak_irregularity: float = 0.30
    diplophonia_mode: str = "parallel"
    diplophonia_ratio: float = 0.73
    fps: float = 50.0
    output_f0_range_hz: Optional[Tuple[float, float]] = None
    time_offset_sec: float = 0.0


def _shift_f0_register_m33(
    f0_hz: np.ndarray,
    curve: np.ndarray,
    voiced_gate: np.ndarray,
    config: M33PresetMorphConfig,
    target_hz: float,
    *,
    min_lift_semitones: float = 0.0,
) -> Tuple[np.ndarray, float, float]:
    if config.output_f0_range_hz is not None:
        lo, hi = config.output_f0_range_hz
        if not lo <= target_hz <= hi:
            raise F0ShiftOutOfRange(target_hz)
    else:
        lo, hi = F0_WIDE_MIN, F0_SYNTH_MAX

    voiced = (voiced_gate >= 0.5) & (curve > 1e-4) & (f0_hz > 1.0)
    if not np.any(voiced) or config.f0_coupling_strength <= 0.0:
        return f0_hz, 0.0, target_hz

    full_weight = 0.8
    ref_frames = voiced & (curve >= min(full_weight, 0.9 * float(np.max(curve[voiced]))))
    reference_hz = float(np.median(f0_hz[ref_frames]))
    lowering = target_hz < reference_hz
    effective_target_hz = float(target_hz)
    if (not lowering) and min_lift_semitones > 0.0:
        adaptive_hz = reference_hz * float(2.0 ** (min_lift_semitones / 12.0))
        if config.output_f0_range_hz is not None:
            adaptive_hz = min(adaptive_hz, hi * 0.96)
        else:
            adaptive_hz = min(adaptive_hz, F0_WIDE_MAX * 0.92)
        effective_target_hz = max(effective_target_hz, adaptive_hz)

    mix = np.minimum(curve / full_weight, 1.0)
    if config.enable_voicing_gate:
        mix *= np.minimum(voiced_gate / 0.75, 1.0)
    safe_f0 = np.where(f0_hz > 1.0, f0_hz.astype(np.float64), reference_hz)
    pitch_octaves = np.log2(np.maximum(safe_f0, 1e-3) / max(reference_hz, 1e-3))
    register_shift = np.log2(effective_target_hz / max(reference_hz, 1e-3))

    if lowering:
        floor_hz = lo if config.output_f0_range_hz is not None else min(28.0, max(F0_WIDE_MIN, effective_target_hz * 0.80))
        low_exc = float(np.min(pitch_octaves[mix > 0.0]))
        footroom = np.log2(min(floor_hz, effective_target_hz) / effective_target_hz)
        c_scale = max(0.0, footroom / low_exc) if (low_exc < footroom and abs(low_exc) > 1e-9) else 1.0
        shift_octaves = np.minimum(0.0, register_shift + (c_scale - 1.0) * pitch_octaves)
    else:
        high_exc = float(np.max(pitch_octaves[mix > 0.0]))
        headroom = np.log2(hi / max(effective_target_hz, 1e-3))
        c_scale = headroom / high_exc if (high_exc > headroom and high_exc > 1e-9) else 1.0
        shift_octaves = np.maximum(0.0, register_shift + (c_scale - 1.0) * pitch_octaves)

    applied_octaves = mix * min(config.f0_coupling_strength, 1.0) * shift_octaves
    shifted = np.where(f0_hz > 1.0, safe_f0 * np.exp2(applied_octaves), f0_hz).astype(np.float32)
    return shifted, float(12.0 * np.median(applied_octaves[ref_frames])), round(effective_target_hz, 1)


def apply_creak_irregularity_to_synthesis_50hz(
    m33_phys: np.ndarray,
    f0_hz: np.ndarray,
    voiced: np.ndarray,
    creak_mask_50hz: np.ndarray,
    *,
    fps: float = 50.0,
    f0_range_hz: Tuple[float, float] = (F0_WIDE_MIN, F0_SYNTH_MAX),
) -> Tuple[np.ndarray, np.ndarray]:
    """Apply VoiceMixer-aligned organic low-frequency glottal pulse modulation (F0 drift + PR pulse + SHIM floor)
    to 50 Hz neural synthesis frames marked creaky (`C`, `V̰`, `V̰̣`, `F̰`, `F̰̣`, or IPA diacritic `◌̰`).
    """
    phys = np.asarray(m33_phys, dtype=np.float32).copy()
    f0 = np.asarray(f0_hz, dtype=np.float32).reshape(-1).copy()
    v = np.asarray(voiced, dtype=np.float32).reshape(-1)
    mask = np.asarray(creak_mask_50hz, dtype=bool).reshape(-1)
    n_frames = len(phys)
    if n_frames == 0 or not np.any(mask):
        return phys, f0

    dp = phys[:, M33_INDEX["DP"]].astype(np.float64)
    pr = phys[:, M33_INDEX["PR"]].astype(np.float64)
    reg = phys[:, M33_INDEX["REG"]].astype(np.float64)
    asp_g = phys[:, M33_INDEX["ASP_G"]].astype(np.float64)
    active = mask & (dp > 0.08) & (pr > 30.0) & (v > 0.25) & (f0 > 1.0)
    if not np.any(active):
        return phys, f0

    # Per-frame preset-matched jitter/PR pulse ratios mirroring `_BUILTIN_PRESET_TEMPLATES` at default irreg=0.30
    is_falsetto_creak = reg > 0.35
    is_whispery_creak = (~is_falsetto_creak) & (asp_g > 0.30)
    is_deep_creak = (~is_falsetto_creak) & (~is_whispery_creak) & ((f0 < 50.0) | (dp >= 0.45))

    f0_jit_ratio = np.where(
        is_falsetto_creak,
        0.09,
        np.where(is_whispery_creak, 0.09, np.where(is_deep_creak, 0.12, 0.08)),
    )
    pr_pls_ratio = np.where(
        is_falsetto_creak,
        0.28,
        np.where(is_whispery_creak, 0.16, np.where(is_deep_creak, 0.28, 0.18)),
    )
    ref_dp = np.where(
        is_falsetto_creak,
        0.80,
        np.where(is_whispery_creak, 0.56, np.where(is_deep_creak, 0.52, 0.38)),
    )

    creak_w = np.where(active, np.clip(dp / np.maximum(ref_dp, 1e-3), 0.0, 1.0), 0.0)
    j_gate = creak_w * np.clip(v.astype(np.float64) / 0.75, 0.0, 1.0)

    # Ensure VoiceMixer default creak SHIM floor (10.5% scaled by creak weight) on active creaky frames
    shim_floor = (0.8 + (10.5 - 0.8) * creak_w).astype(np.float32)
    phys[:, M33_INDEX["SHIM"]] = np.where(
        active,
        np.maximum(phys[:, M33_INDEX["SHIM"]], shim_floor),
        phys[:, M33_INDEX["SHIM"]],
    )

    t_sec = np.arange(n_frames, dtype=np.float64) / float(fps)
    f0_wave = (
        0.50 * np.sin(2.0 * np.pi * 17.3 * t_sec + 0.4)
        + 0.32 * np.sin(2.0 * np.pi * 11.1 * t_sec + 1.9)
        + 0.18 * np.sin(2.0 * np.pi * 5.7 * t_sec + 3.1)
    )
    pr_wave = (
        0.55 * np.sin(2.0 * np.pi * 13.7 * t_sec + 1.1)
        + 0.30 * np.sin(2.0 * np.pi * 8.3 * t_sec + 2.5)
        + 0.15 * np.sin(2.0 * np.pi * 4.9 * t_sec + 0.2)
    )
    lo_j, hi_j = f0_range_hz
    f0_next = f0.astype(np.float64) * np.exp(j_gate * f0_jit_ratio * f0_wave)
    f0_out = np.where(active, np.clip(f0_next, lo_j, hi_j), f0).astype(np.float32)

    pr_mod = np.clip(1.0 + j_gate * pr_pls_ratio * pr_wave, 0.35, 1.35)
    phys[:, M33_INDEX["PR"]] = np.where(
        active,
        np.clip(pr * pr_mod, 0.0, 1600.0),
        pr,
    ).astype(np.float32)
    return phys, f0_out


def apply_m33_preset_phonation_morph(
    m33_norm: np.ndarray,
    f0_hz: np.ndarray,
    voiced: np.ndarray,
    config: M33PresetMorphConfig,
    *,
    preset_dict: Dict[str, Any],
    custom_source14_pa: Optional[Sequence[float]] = None,
    is_voiceless_override: Optional[bool] = None,
    energy_gate: Optional[np.ndarray] = None,
) -> Dict[str, Any]:
    """Time-varying 14-dim M33 phonation modulation with optional real-time custom slider override."""
    norm_in = np.asarray(m33_norm, dtype=np.float32)
    phys_in = denormalize_m33(norm_in)
    n_frames = phys_in.shape[0]
    f0_in = np.asarray(f0_hz, dtype=np.float32).reshape(n_frames).copy()
    v_in = np.asarray(voiced, dtype=np.float32).reshape(n_frames).copy()

    src14 = np.asarray(
        custom_source14_pa if custom_source14_pa is not None else preset_dict["source14_phys_pa"],
        dtype=np.float32,
    )
    target_pr = float(src14[0])
    target_glot12 = src14[1:13].copy()  # XB..SHIM (M33 indices 21..32)
    target_lh = float(src14[13])
    has_custom_override = custom_source14_pa is not None

    use_speech_gate = (
        bool(is_voiceless_override)
        if is_voiceless_override is not None
        else bool(preset_dict.get("is_voiceless_target", False))
    )
    is_diplophonia = bool(preset_dict.get("supports_diplophonia", False)) and (not has_custom_override)

    w_raw = sample_curve_50hz(
        config.knots, n_frames, fps=config.fps, default_value=0.0, interp_mode=config.interp_mode
    )
    w_smooth = smooth_curve_anti_click(w_raw, smooth_ms=config.smooth_ms, fps=config.fps)
    voiced_gate, speech_gate = compute_m33_gates(
        phys_in, f0_voiced=v_in, energy_gate=energy_gate, fps=config.fps
    )

    if config.enable_voicing_gate:
        active_gate = speech_gate if use_speech_gate else voiced_gate
        w_eff = (w_smooth * active_gate).astype(np.float32)
    else:
        w_eff = w_smooth.copy()

    phys_out = phys_in.copy()
    voiced_out = v_in.copy()

    if not is_diplophonia:
        w_col = w_eff[:, None]
        # 1. Blend 12-dim G2019 glottis source (XB..SHIM)
        phys_out[:, 21:33] = (1.0 - w_col) * phys_in[:, 21:33] + w_col * target_glot12[None, :]

        # 2. Blend independent larynx height LH (index 19)
        phys_out[:, M33_INDEX["LH"]] = (
            (1.0 - w_eff) * phys_in[:, M33_INDEX["LH"]] + w_eff * target_lh
        ).astype(np.float32)
        if not has_custom_override:
            hy_delta = preset_dict.get("larynx_hy_delta_cm")
            if isinstance(hy_delta, (int, float)) and abs(float(hy_delta)) > 1e-5:
                phys_out[:, M33_INDEX["HY"]] = np.clip(
                    phys_in[:, M33_INDEX["HY"]] + w_eff * float(hy_delta),
                    float(M33_MIN[M33_INDEX["HY"]]),
                    float(M33_MAX[M33_INDEX["HY"]]),
                )

        # 3. Modulate PR (Pa) while preserving natural prosodic envelope and silence
        modal_pr = 1072.0
        pr_mod_ratio = float(preset_dict.get("pr_modulation_ratio", config.pr_modulation_ratio))
        if has_custom_override:
            # Give manual PR slider strong, direct authority while still preserving silence frames
            pr_mod_ratio = max(pr_mod_ratio, 0.85)
        if target_pr <= 120.0:
            # Very low manual PR: directly attenuate active PR toward target_pr while keeping silent frames at 0 Pa
            src_pr = phys_in[:, M33_INDEX["PR"]]
            blended_pr = (1.0 - w_eff * pr_mod_ratio) * src_pr + (w_eff * pr_mod_ratio) * target_pr
            phys_out[:, M33_INDEX["PR"]] = np.where(
                src_pr > 5.0,
                np.clip(np.minimum(src_pr, blended_pr), 0.0, 1600.0),
                src_pr,
            )
        else:
            pr_ratio = float(np.clip(target_pr / modal_pr, 0.15, 1.85))
            pr_scale = 1.0 + w_eff * (pr_ratio - 1.0) * float(np.clip(pr_mod_ratio, 0.0, 1.0))
            phys_out[:, M33_INDEX["PR"]] = np.clip(phys_in[:, M33_INDEX["PR"]] * pr_scale, 0.0, 1600.0)

        # 4. Suppress voicing flag cleanly when target RA closes periodic oscillation (whisper / voiceless).
        # For true voiceless targets (RA <= 0), complete voicing shutoff by w_eff >= 0.35 so moderate curves
        # (e.g. 50-70% in mixer or VoQS default spans) never leak residual modal voicing into pure whisper.
        if target_glot12[4] <= 0.0:
            w_shutoff = np.clip(w_eff / 0.35, 0.0, 1.0)
            v_shutoff = np.clip(np.maximum(w_eff, w_smooth * (v_in > 0.1).astype(np.float32)) / 0.35, 0.0, 1.0)
            voiced_out = (voiced_out * (1.0 - v_shutoff)).astype(np.float32)
            ra_col = M33_INDEX["RA"]
            phys_out[:, ra_col] = ((1.0 - w_shutoff) * phys_in[:, ra_col] + w_shutoff * float(target_glot12[4])).astype(np.float32)
        elif target_glot12[4] <= 0.08:
            unv_atten = np.clip(1.0 - w_eff * (1.0 - max(0.0, float(target_glot12[4])) / 0.08), 0.0, 1.0)
            voiced_out = (voiced_out * unv_atten).astype(np.float32)

    # 5. Optional F0 coupling (user explicit override > preset target/shift)
    f0_out = f0_in.copy()
    applied_semitones = 0.0
    applied_target_hz: Optional[float] = None
    explicit_shift = config.f0_shift_semitones
    explicit_target_hz = config.f0_target_hz
    preset_target_hz = preset_dict.get("f0_target_hz") if (explicit_shift is None and explicit_target_hz is None) else explicit_target_hz
    semitones = float(explicit_shift) if explicit_shift is not None else float(preset_dict.get("f0_shift_semitones", 0.0))
    min_lift_st = float(preset_dict.get("f0_min_lift_semitones") or 0.0) if explicit_target_hz is None else 0.0

    if config.enable_f0_coupling and preset_target_hz is not None:
        f0_out, applied_semitones, eff_target = _shift_f0_register_m33(
            f0_in, w_smooth, voiced_gate, config, float(preset_target_hz), min_lift_semitones=min_lift_st
        )
        if abs(applied_semitones) > 1e-4:
            applied_target_hz = eff_target
    elif config.enable_f0_coupling and abs(semitones) > 1e-4:
        f0_gate = w_smooth * voiced_gate if config.enable_voicing_gate else w_smooth
        pos_mask = f0_in > 1.0
        if np.any(pos_mask):
            f0_safe = np.where(pos_mask, f0_in, np.float32(125.0))
            shifted = apply_f0_semitone_coupling(
                f0_safe,
                f0_gate,
                semitones=semitones,
                strength=config.f0_coupling_strength,
                output_range_hz=config.output_f0_range_hz or (F0_WIDE_MIN, F0_SYNTH_MAX),
            )
            f0_out = np.where(pos_mask, shifted, f0_in).astype(np.float32)
            applied_semitones = semitones * config.f0_coupling_strength

    # 6. Creak irregularity control (scales DP / SHIM / FL and gentle sub-Nyquist F0 flutter for creaky presets)
    if (not has_custom_override) and bool(preset_dict.get("supports_creak_irregularity")) and n_frames > 0:
        irreg = float(np.clip(config.creak_irregularity, 0.0, 1.0))
        irreg_scale = irreg / 0.30 if irreg <= 0.30 else (1.0 + (irreg - 0.30) / 0.70 * 0.65)
        dp_target = float(np.clip(target_glot12[6] * (0.45 + 0.55 * irreg_scale), 0.0, 1.0))
        fl_target = float(np.clip(target_glot12[5] * (0.35 + 0.65 * irreg_scale), 0.0, 100.0))
        shim_target = float(np.clip(max(target_glot12[11], irreg * 35.0), 0.0, 100.0))
        phys_out[:, M33_INDEX["DP"]] = ((1.0 - w_eff) * phys_in[:, M33_INDEX["DP"]] + w_eff * dp_target).astype(np.float32)
        phys_out[:, M33_INDEX["FL"]] = ((1.0 - w_eff) * phys_in[:, M33_INDEX["FL"]] + w_eff * fl_target).astype(np.float32)
        phys_out[:, M33_INDEX["SHIM"]] = ((1.0 - w_eff) * phys_in[:, M33_INDEX["SHIM"]] + w_eff * shim_target).astype(np.float32)

        # Gentle organic low-frequency glottal pulse modulation (F0 micro-drift + PR pulse variation)
        # scaled cleanly by user's `creak_irregularity` slider (0 -> steady, 0.3 -> natural human creak).
        f0_jitter_ratio = float(preset_dict.get("f0_jitter_ratio") or 0.0)
        pr_pulse_ratio = float(preset_dict.get("pr_pulse_ratio") or 0.0)
        if (f0_jitter_ratio > 1e-4 or pr_pulse_ratio > 1e-4) and irreg > 1e-4:
            t_sec = float(config.time_offset_sec) + np.arange(n_frames, dtype=np.float64) / float(config.fps)
            j_gate = (w_smooth * np.minimum(voiced_gate / 0.75, 1.0)).astype(np.float64) if config.enable_voicing_gate else w_smooth.astype(np.float64)
            if f0_jitter_ratio > 1e-4:
                f0_wave = (
                    0.50 * np.sin(2.0 * np.pi * 17.3 * t_sec + 0.4)
                    + 0.32 * np.sin(2.0 * np.pi * 11.1 * t_sec + 1.9)
                    + 0.18 * np.sin(2.0 * np.pi * 5.7 * t_sec + 3.1)
                )
                pos = f0_out > 1.0
                f0_next = f0_out.astype(np.float64) * np.exp(j_gate * (f0_jitter_ratio * irreg_scale) * f0_wave)
                lo_j, hi_j = config.output_f0_range_hz or (F0_WIDE_MIN, F0_SYNTH_MAX)
                f0_out = np.where(pos, np.clip(f0_next, lo_j, hi_j), f0_out).astype(np.float32)
            if pr_pulse_ratio > 1e-4:
                pr_wave = (
                    0.55 * np.sin(2.0 * np.pi * 13.7 * t_sec + 1.1)
                    + 0.30 * np.sin(2.0 * np.pi * 8.3 * t_sec + 2.5)
                    + 0.15 * np.sin(2.0 * np.pi * 4.9 * t_sec + 0.2)
                )
                pr_mod = np.clip(1.0 + j_gate * (pr_pulse_ratio * irreg_scale) * pr_wave, 0.35, 1.35)
                phys_out[:, M33_INDEX["PR"]] = np.clip(
                    phys_out[:, M33_INDEX["PR"]].astype(np.float64) * pr_mod, 0.0, 1600.0
                ).astype(np.float32)

    # 7. Dual-source shared-tract diplophonia (V‼)
    diplophonia_payload: Optional[Dict[str, Any]] = None
    if is_diplophonia:
        dip_mode = config.diplophonia_mode if config.diplophonia_mode in DIPLOPHONIA_MODES else str(
            preset_dict.get("default_diplophonia_mode", "parallel")
        )
        spec = DIPLOPHONIA_MODES[dip_mode]
        ratio = float(config.diplophonia_ratio)
        if not np.isfinite(ratio) or ratio <= 0.0:
            raise F0ShiftOutOfRange(ratio)
        v_mask = (voiced_gate >= 0.5) & (f0_out > 1.0)
        med_f0 = float(np.median(f0_out[v_mask])) if np.any(v_mask) else 150.0
        tracking = float(spec["contour_tracking"])
        base_contour = (1.0 - tracking) * med_f0 + tracking * np.where(f0_out > 1.0, f0_out, med_f0)
        f0_sec = base_contour * ratio
        slow_drift = float(spec["slow_drift"])
        if slow_drift > 0.0 and n_frames > 0:
            t_sec = float(config.time_offset_sec) + np.arange(n_frames, dtype=np.float64) / float(config.fps)
            f0_sec = f0_sec * (1.0 + slow_drift * np.sin(2.0 * np.pi * 2.7 * t_sec) + 0.6 * slow_drift * np.sin(2.0 * np.pi * 6.3 * t_sec + 1.1))
        active_v = v_mask & (w_smooth > 1e-4)
        if config.output_f0_range_hz is not None and np.any(active_v):
            lo_d, hi_d = config.output_f0_range_hz
            if float(np.min(f0_sec[active_v])) < lo_d:
                raise F0ShiftOutOfRange(float(np.min(f0_sec[active_v])))
            if float(np.max(f0_sec[active_v])) > hi_d:
                raise F0ShiftOutOfRange(float(np.max(f0_sec[active_v])))
        lo_c, hi_c = config.output_f0_range_hz or (F0_WIDE_MIN, F0_SYNTH_MAX)
        f0_sec_out = np.where(f0_out > 1.0, np.clip(f0_sec, lo_c, hi_c), 0.0).astype(np.float32)

        phys_sec = phys_out.copy()
        sec_blend = float(spec["source_blend"]) * w_eff[:, None]
        phys_sec[:, 21:33] = (1.0 - sec_blend) * phys_out[:, 21:33] + sec_blend * target_glot12[None, :]
        diplophonia_payload = {
            "mode": dip_mode,
            "ratio": round(ratio, 3),
            "m33_secondary_phys": phys_sec,
            "m33_secondary_norm": normalize_m33(phys_sec),
            "f0_secondary_hz": f0_sec_out,
            "voiced_secondary": voiced_out.copy(),
            "mix_curve_50hz": w_eff.astype(np.float32),
            "f_b_50hz": f0_sec_out.astype(np.float32),
            "ratio_b_max": float(spec["ratio_b_max"]),
            "am_depth_max": float(spec["am_depth_max"]),
        }

    phys_out = np.clip(phys_out, M33_MIN, M33_MAX).astype(np.float32)
    return {
        "m33_phys": phys_out,
        "m33_norm": normalize_m33(phys_out),
        "f0_hz": f0_out,
        "voiced": voiced_out,
        "w_eff": w_eff,
        "applied_semitones": round(float(applied_semitones), 2),
        "f0_target_hz": applied_target_hz,
        "diplophonia": diplophonia_payload,
    }


def apply_m33_dual_speaker_morph(
    m33_norm_a: np.ndarray,
    f0_a: np.ndarray,
    voiced_a: np.ndarray,
    m33_norm_b: np.ndarray,
    f0_b: np.ndarray,
    voiced_b: np.ndarray,
    *,
    spk_emb_a: np.ndarray,
    spk_emb_b: np.ndarray,
    group_curves: Dict[str, List[Dict[str, float]]],
    delta_groups: Sequence[str] = (),
    anchors_sec: Sequence[Dict[str, float]] = (),
    interp_mode: str = "smoothstep",
    smooth_ms: float = 25.0,
    enable_voicing_gate: bool = True,
    enable_f0_coupling: bool = False,
    output_f0_range_hz: Optional[Tuple[float, float]] = None,
    energy_gate_a: Optional[np.ndarray] = None,
    energy_gate_b: Optional[np.ndarray] = None,
    fps: float = 50.0,
) -> Dict[str, Any]:
    """Dual-speaker M33 time-varying organ & speaker transplantation."""
    a_norm = np.asarray(m33_norm_a, dtype=np.float32)
    b_norm = np.asarray(m33_norm_b, dtype=np.float32)
    a_phys = denormalize_m33(a_norm)
    b_phys = denormalize_m33(b_norm)
    t_a, t_b = len(a_norm), len(b_norm)

    # Align on the 17 base tract dims (indices 0..16) reusing proven DTW / TextGrid anchor alignment
    if anchors_sec:
        b_aligned_norm, map_b, align_info = align_m27_anchors(a_norm[:, :17], b_norm[:, :17], list(anchors_sec), fps=fps)
        # Re-interpolate full 33 dims + F0 + voiced using map_b
        b_al_norm = _interp_trajectory_by_map(b_norm, map_b)
        b_al_phys = denormalize_m33(b_al_norm)
        f0_b_al = np.interp(map_b, np.arange(t_b, dtype=np.float64), f0_b.astype(np.float64)).astype(np.float32)
        v_b_al = np.interp(map_b, np.arange(t_b, dtype=np.float64), voiced_b.astype(np.float64)).astype(np.float32)
        e_b_al = _resample_gate_by_map(energy_gate_b, map_b, t_b)
        _ = b_aligned_norm
    else:
        _, map_b, align_info = align_m27_dtw(a_norm[:, :17], b_norm[:, :17])
        b_al_norm = _interp_trajectory_by_map(b_norm, map_b)
        b_al_phys = denormalize_m33(b_al_norm)
        f0_b_al = np.interp(map_b, np.arange(t_b, dtype=np.float64), f0_b.astype(np.float64)).astype(np.float32)
        v_b_al = np.interp(map_b, np.arange(t_b, dtype=np.float64), voiced_b.astype(np.float64)).astype(np.float32)
        e_b_al = _resample_gate_by_map(energy_gate_b, map_b, t_b)

    # Optional timing & rhythm warping when anchors + timing curve are enabled
    timing_knots = group_curves.get("timing")
    timing_engaged = bool(anchors_sec) and bool(timing_knots and any(float(k.get("v", 0)) > 0.005 for k in timing_knots))
    if timing_engaged and timing_knots is not None:
        w_t_raw = sample_curve_50hz(timing_knots, t_a, fps=fps, default_value=0.0, interp_mode=interp_mode)
        w_t = smooth_curve_anti_click(w_t_raw, smooth_ms=smooth_ms, fps=fps)
        map_a_out, map_b_out, timing_info = build_timing_morphed_maps(t_a, t_b, list(anchors_sec), w_t, fps=fps)
        a_phys_work = denormalize_m33(_interp_trajectory_by_map(a_norm, map_a_out))
        b_phys_work = denormalize_m33(_interp_trajectory_by_map(b_norm, map_b_out))
        f0_a_work = np.interp(map_a_out, np.arange(t_a, dtype=np.float64), f0_a.astype(np.float64)).astype(np.float32)
        v_a_work = np.interp(map_a_out, np.arange(t_a, dtype=np.float64), voiced_a.astype(np.float64)).astype(np.float32)
        e_a_work = _resample_gate_by_map(energy_gate_a, map_a_out, t_a)
        f0_b_work = np.interp(map_b_out, np.arange(t_b, dtype=np.float64), f0_b.astype(np.float64)).astype(np.float32)
        v_b_work = np.interp(map_b_out, np.arange(t_b, dtype=np.float64), voiced_b.astype(np.float64)).astype(np.float32)
        e_b_work = _resample_gate_by_map(energy_gate_b, map_b_out, t_b)
        n_out = int(len(map_a_out))
        align_info = timing_info
    else:
        a_phys_work, b_phys_work = a_phys, b_al_phys
        f0_a_work, v_a_work = f0_a.copy(), voiced_a.astype(np.float32).copy()
        e_a_work = np.clip(np.asarray(energy_gate_a, dtype=np.float32), 0.0, 1.0) if energy_gate_a is not None else None
        f0_b_work, v_b_work = f0_b_al, v_b_al
        e_b_work = e_b_al
        n_out = t_a

    voiced_gate, speech_gate = compute_m33_gates(a_phys_work, f0_voiced=v_a_work, energy_gate=e_a_work, fps=fps)
    phys_out = a_phys_work.copy()
    f0_out = f0_a_work.copy()
    applied_curves: Dict[str, np.ndarray] = {}
    delta_set = set(delta_groups)

    # Active speech medians for delta-mode relative offsets
    _, speech_gate_b = compute_m33_gates(b_phys_work, f0_voiced=v_b_work, energy_gate=e_b_work, fps=fps)
    active_a = speech_gate > 0.35
    active_b = speech_gate_b > 0.35
    med_a = np.median(a_phys_work[active_a], axis=0) if np.any(active_a) else M33_NEUTRAL
    med_b = np.median(b_phys_work[active_b], axis=0) if np.any(active_b) else M33_NEUTRAL

    for grp_id, knots in group_curves.items():
        if grp_id not in M33_ORGAN_GROUPS:
            continue
        w_raw = sample_curve_50hz(knots, n_out, fps=fps, default_value=0.0, interp_mode=interp_mode)
        w_sm = smooth_curve_anti_click(w_raw, smooth_ms=smooth_ms, fps=fps)
        if grp_id == "timing":
            applied_curves[grp_id] = w_sm
            continue
        if grp_id == "speaker":
            applied_curves[grp_id] = w_sm
            continue
        gate = voiced_gate if (enable_voicing_gate and grp_id in ("glottis", "f0_pr")) else (speech_gate if enable_voicing_gate else np.ones(n_out, dtype=np.float32))
        w_eff = (w_sm * gate).astype(np.float32)
        applied_curves[grp_id] = w_eff
        cols = M33_ORGAN_GROUPS[grp_id]["indices"]
        if cols:
            if grp_id in delta_set:
                target_cols = a_phys_work[:, cols] + (b_phys_work[:, cols] - med_b[cols][None, :])
            else:
                target_cols = b_phys_work[:, cols]
            phys_out[:, cols] = (1.0 - w_eff[:, None]) * phys_out[:, cols] + w_eff[:, None] * target_cols
        if grp_id == "f0_pr":
            va = f0_a_work > 1.0
            vb = f0_b_work > 1.0
            both = va & vb
            if np.any(both):
                log_blend = (1.0 - w_eff[both]) * np.log(f0_a_work[both]) + w_eff[both] * np.log(f0_b_work[both])
                f0_out[both] = np.exp(log_blend).astype(np.float32)
            if output_f0_range_hz is not None:
                lo_f0, hi_f0 = output_f0_range_hz
                active_f0 = (f0_out > 1.0) & (w_eff > 1e-4)
                if np.any(active_f0):
                    min_f0 = float(np.min(f0_out[active_f0]))
                    max_f0 = float(np.max(f0_out[active_f0]))
                    if min_f0 < lo_f0:
                        raise F0ShiftOutOfRange(min_f0)
                    if max_f0 > hi_f0:
                        raise F0ShiftOutOfRange(max_f0)

    # Optional register shift when f0_coupling is checked in dual mode
    auto_shift_st = 0.0
    if enable_f0_coupling and ("f0_pr" not in applied_curves):
        ref_w = applied_curves.get("speaker")
        if ref_w is None:
            ref_w = applied_curves.get("glottis")
        if ref_w is not None and float(np.max(ref_w)) > 1e-4:
            va = f0_a_work > 1.0
            vb = f0_b_work > 1.0
            if np.any(va) and np.any(vb):
                med_f0_a = float(np.median(f0_a_work[va]))
                med_f0_b = float(np.median(f0_b_work[vb]))
                st = float(np.clip(12.0 * np.log2(max(med_f0_b, 1e-3) / max(med_f0_a, 1e-3)), -12.0, 12.0))
                f0_gate = ref_w * voiced_gate if enable_voicing_gate else ref_w
                f0_safe = np.where(va, f0_out, np.float32(125.0))
                shifted = apply_f0_semitone_coupling(
                    f0_safe, f0_gate, semitones=st, strength=1.0,
                    output_range_hz=output_f0_range_hz or (F0_WIDE_MIN, F0_SYNTH_MAX),
                )
                f0_out = np.where(va, shifted, f0_out).astype(np.float32)
                auto_shift_st = round(st, 2)

    # Speaker embedding SLERP
    if "speaker" in applied_curves:
        spk_seq = slerp_speaker_sequence(spk_emb_a, spk_emb_b, applied_curves["speaker"])
    else:
        spk_seq = spk_emb_a

    phys_out = np.clip(phys_out, M33_MIN, M33_MAX).astype(np.float32)
    voiced_out = v_a_work.copy()
    if "glottis" in applied_curves:
        wg = applied_curves["glottis"]
        voiced_out = ((1.0 - wg) * v_a_work + wg * v_b_work).astype(np.float32)
    # Keep voiced flag physically consistent with morphed RA for V3 GlottisFiLM
    ra_out = phys_out[:, M33_INDEX["RA"]]
    voiced_out = np.where(ra_out <= 0.05, np.minimum(voiced_out, np.clip(ra_out / 0.05, 0.0, 1.0)), voiced_out).astype(np.float32)
    return {
        "m33_phys": phys_out,
        "m33_norm": normalize_m33(phys_out),
        "f0_hz": f0_out,
        "voiced": voiced_out,
        "spk_seq": spk_seq,
        "applied_curves": applied_curves,
        "auto_f0_shift_semitones": auto_shift_st,
        "out_dur_sec": round(n_out / float(fps), 3),
        "align_info": align_info,
    }
