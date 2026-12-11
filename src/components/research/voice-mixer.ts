import { parseTextGrid, type TextGridDocument, type TextGridInterval } from '@vocalcut/core';
import type { CurveAlignInterval, MorphKnot } from '@/vendor/m27-voice-morph/curve-editor.js';
import {
  legacySource9PaToSource14Pa,
  type M33Source14Spec,
} from './voice-mixer-m33';

export interface PresetSourceParams {
  pr_pa: number;
  xb_cm: number;
  xt_cm: number;
  ca_cm2: number;
  lag_rad: number;
  ra: number;
  ps: number;
  fl_pct: number;
  shim_pct: number;
}

export type DiplophoniaMode = 'parallel' | 'ventricular' | 'vertical';

export interface DiplophoniaModeOption {
  id: DiplophoniaMode;
  label: string;
  defaultRatio: number;
  hint: string;
}

export const DIPLOPHONIA_MODE_OPTIONS: readonly DiplophoniaModeOption[] = [
  {
    id: 'parallel',
    label: '左右声带',
    defaultRatio: 0.73,
    hint: '左右声带并联不对称振动（纯线性叠加两套独立谐波族，默认频率比 0.73×）',
  },
  {
    id: 'ventricular',
    label: '声带+室襞',
    defaultRatio: 0.58,
    hint: '真声带与室襞（假声带）串联耦合振动（叠加 28% 周期调幅生成 f₁±f₂ 组合音边带，默认频率比 0.58×）',
  },
  {
    id: 'vertical',
    label: '声带上下段',
    defaultRatio: 1.37,
    hint: '声带上下段纵向异频轻度耦合振动（轻薄副声源叠加 16% 纵耦调幅，默认频率比 1.37×）',
  },
];

export interface MixerPreset {
  id: string;
  label: string;
  desc: string;
  f0_shift_semitones: number;
  f0_target_hz?: number | null;
  default_f0_coupling?: boolean;
  is_voiceless_target: boolean;
  larynx_hy_delta_cm?: number | null;
  supports_creak_irregularity?: boolean;
  default_creak_irregularity?: number | null;
  supports_diplophonia?: boolean;
  default_diplophonia_mode?: DiplophoniaMode | null;
  default_diplophonia_ratio?: number | null;
  experimental?: boolean;
  builtin: boolean;
  source_origin?: string | null;
  recording_id?: string | null;
  extraction_model?: string | null;
  /** Canonical M33 14-dim source vector with PR strictly in Pa: [PR, XB, XT, CA, LAG, RA, FL, DP, SKEW, REG, ASP_G, ASP_TILT, SHIM, LH] */
  source14_phys_pa?: number[];
  source14_params?: Record<string, number>;
  /** Legacy 9-dim source vector with PR strictly in Pa (0..1600 Pa): [pr_pa, xb_cm, xt_cm, ca_cm2, lag_rad, ra, ps, fl_pct, shim_pct] */
  source9_phys_pa?: number[];
  source_params?: PresetSourceParams;
}

export interface DisabledMixerPresetNotice {
  badge: string;
  title: string;
  message: string;
  suggestion: string;
}

/**
 * Permanently locked presets (currently empty after re-enabling creaky / whispery / voiceless for new model validation).
 */
export const DISABLED_BUILTIN_MIXER_PRESETS: Readonly<Record<string, DisabledMixerPresetNotice>> = {};

/**
 * Experimental VoQS presets grouped in the collapsible "实验调校中（灰度试听）" drawer.
 * Only creaky falsetto and whispery creaky falsetto remain in beta audition; whispery falsetto and all other VoQS presets are promoted.
 */
export const EXPERIMENTAL_BUILTIN_MIXER_PRESET_IDS: ReadonlySet<string> = new Set([
  'creaky_falsetto',
  'whispery_creaky_falsetto',
]);

export function getDisabledMixerPresetNotice(
  preset: Pick<MixerPreset, 'id' | 'builtin'> | null | undefined,
): DisabledMixerPresetNotice | null {
  if (!preset?.builtin) return null;
  return DISABLED_BUILTIN_MIXER_PRESETS[preset.id] ?? null;
}

export function isMixerPresetDisabled(
  preset: Pick<MixerPreset, 'id' | 'builtin'> | null | undefined,
): boolean {
  return Boolean(getDisabledMixerPresetNotice(preset));
}

export function isMixerPresetExperimental(
  preset: Pick<MixerPreset, 'id' | 'builtin' | 'experimental'> | null | undefined,
): boolean {
  if (!preset?.builtin) return false;
  return Boolean(preset.experimental || EXPERIMENTAL_BUILTIN_MIXER_PRESET_IDS.has(preset.id));
}

const CREAKY_PRESET_IDS: ReadonlySet<string> = new Set([
  'creaky',
  'creak',
  'whispery_creaky',
  'creaky_falsetto',
  'whispery_creaky_falsetto',
]);

export function isCreakyMixerPreset(
  preset: Pick<MixerPreset, 'id' | 'supports_creak_irregularity'> | null | undefined,
): boolean {
  if (!preset) return false;
  return Boolean(preset.supports_creak_irregularity || CREAKY_PRESET_IDS.has(preset.id));
}

export function isDiplophoniaMixerPreset(
  preset: Pick<MixerPreset, 'id' | 'supports_diplophonia'> | null | undefined,
): boolean {
  if (!preset) return false;
  return Boolean(preset.supports_diplophonia || preset.id === 'diplophonia');
}

export interface PresetGlottisSpec {
  key: string;
  label: string;
  value: string;
  unit: string;
}

/**
 * Canonical VoQS (2016 中英双语版) preset names & steady-state calibrated 9-dim source defaults
 * [PR(Pa), XB(cm), XT(cm), CA(cm²), LAG(rad), RA, PS, FL(%), SHIM(%)].
 * Mirrors `presets.py` / `voice_morph_bridge.py` with PR strictly in Pa (0..1600 Pa).
 */
export const VOQS_BUILTIN_PRESET_DEFAULTS: Record<
  string,
  {
    label: string;
    desc: string;
    source9_phys_pa: number[];
    source14_phys_pa?: number[];
    f0_shift_semitones: number;
    default_f0_coupling: boolean;
  }
> = {
  modal: {
    label: '常态浊声 (Modal · V)',
    desc: '自然均衡的常态浊声（V5-Hybrid-TD-FIR 校准版）',
    source9_phys_pa: [1020.0, 0.037, 0.036, 0.013, 1.36, 0.93, 0.44, 7.0, 0.8],
    source14_phys_pa: [1020.0, 0.037, 0.036, 0.013, 1.36, 0.93, 7.0, 0.0, 0.22, 0.015, 0.01, 0.06, 0.8, 0.05],
    f0_shift_semitones: 0.0,
    default_f0_coupling: false,
  },
  breathy: {
    label: '气声 (Breathy · V̤)',
    desc: '贴近语音学弛声/气嗓音（murmur）的低张力松弛闭合（SKEW −0.34、高 H1−A3 陡倾斜）与柔和内敛气噪',
    source9_phys_pa: [920.0, 0.074, 0.056, 0.072, 1.45, 0.55, -0.54, 6.8, 0.9],
    source14_phys_pa: [920.0, 0.074, 0.056, 0.072, 1.45, 0.55, 6.8, 0.0, -0.34, 0.18, 0.38, 0.08, 0.9, -0.04],
    f0_shift_semitones: -0.5,
    default_f0_coupling: false,
  },
  pressed: {
    label: '紧声 (Pressed · V͈)',
    desc: '适度声门内收、提升闭合偏度 SKEW 与轻抬喉，紧实明亮且自然不刺耳（V5-Hybrid-TD-FIR 校准版）',
    source9_phys_pa: [1220.0, 0.02, 0.02, 0.002, 1.52, 0.94, 0.68, 5.5, 0.5],
    source14_phys_pa: [1220.0, 0.02, 0.02, 0.002, 1.52, 0.94, 5.5, 0.0, 0.34, 0.0, 0.0, 0.0, 0.5, 0.12],
    f0_shift_semitones: 1.0,
    default_f0_coupling: false,
  },
  creaky: {
    label: '嘎裂声 (Creaky · V̰)',
    desc: '自然柔和的双脉冲（DP）与紧凑闭合，默认自动压低基频至约 66 Hz（V5-Hybrid-TD-FIR 校准版）',
    source9_phys_pa: [780.0, 0.03, 0.028, 0.004, 1.58, 0.84, 0.48, 10.0, 1.5],
    source14_phys_pa: [780.0, 0.03, 0.028, 0.004, 1.58, 0.84, 10.0, 0.38, 0.24, 0.01, 0.0, -0.25, 1.5, 0.0],
    f0_shift_semitones: -12.0,
    default_f0_coupling: true,
  },
  falsetto: {
    label: '假声 (Falsetto · F)',
    desc: '清亮贴近实录的薄声带高声区（REG 约 0.60）与低相位滞后，自动抬高基频（V5-Hybrid-TD-FIR 校准版）',
    source9_phys_pa: [880.0, 0.046, 0.046, 0.02, 0.76, 0.68, -0.01, 7.0, 0.5],
    source14_phys_pa: [880.0, 0.046, 0.046, 0.02, 0.76, 0.68, 7.0, 0.0, 0.05, 0.6, 0.03, 0.0, 0.5, 0.04],
    f0_shift_semitones: 10.0,
    default_f0_coupling: true,
  },
  whispery: {
    label: '耳语声 (Whispery · Ṿ)',
    desc: '清透后声门耳语摩擦（ASP_G 0.90、ASP_TILT +0.45、微提喉 LH +0.16）叠加清晰可辨的底层浊音（RA 0.15），与纯耳语自然衔接',
    source9_phys_pa: [1000.0, 0.102, 0.068, 0.13, 1.68, 0.15, -0.22, 7.0, 0.8],
    source14_phys_pa: [1000.0, 0.102, 0.068, 0.13, 1.68, 0.15, 7.0, 0.0, -0.14, 0.03, 0.9, 0.45, 0.8, 0.16],
    f0_shift_semitones: 0.0,
    default_f0_coupling: false,
  },
  whisper: {
    label: '耳语 (Whisper · W)',
    desc: '彻底关闭周期浊音振动（RA = −0.85），清透微提喉耳语气流（ASP_G 0.86、ASP_TILT +0.48、LH +0.22）并默认保护原有清辅音',
    source9_phys_pa: [880.0, 0.098, 0.064, 0.115, 1.7, 0.0, 0.0, 0.0, 0.0],
    source14_phys_pa: [880.0, 0.098, 0.064, 0.115, 1.7, -0.85, 0.0, 0.0, 0.0, 0.0, 0.86, 0.48, 0.0, 0.22],
    f0_shift_semitones: 0.0,
    default_f0_coupling: false,
  },
  voiceless: {
    label: '清化 (Voiceless)',
    desc: '声门完全张开（XB/XT 0.28 cm、CA 0.23 cm²）且关闭周期振动，气流顺畅通透通过',
    source9_phys_pa: [680.0, 0.28, 0.28, 0.23, 1.22, 0.0, 0.0, 0.0, 0.0],
    source14_phys_pa: [680.0, 0.28, 0.28, 0.23, 1.22, -0.4, 0.0, 0.0, 0.0, 0.0, 0.26, -0.58, 0.0, 0.0],
    f0_shift_semitones: 0.0,
    default_f0_coupling: false,
  },
  creak: {
    label: '嘎裂 (Creak · C)',
    desc: '极低频离散脉冲与周期倍增微扰，默认自动压低基频至约 34 Hz（V5-Hybrid-TD-FIR 校准版）',
    source9_phys_pa: [640.0, 0.032, 0.032, 0.004, 1.74, 0.72, 0.48, 12.0, 1.8],
    source14_phys_pa: [640.0, 0.032, 0.032, 0.004, 1.74, 0.72, 12.0, 0.52, 0.24, 0.01, 0.0, -0.35, 1.8, -0.1],
    f0_shift_semitones: -12.0,
    default_f0_coupling: true,
  },
  whispery_creaky: {
    label: '耳语嘎裂声 (Whispery Creaky · V̰̣)',
    desc: '约 60 Hz 双脉冲嘎裂叠加充沛宽裂隙耳语摩擦（V5-Hybrid-TD-FIR 校准版）',
    source9_phys_pa: [1280.0, 0.066, 0.046, 0.076, 1.74, 0.5, 0.35, 12.0, 2.8],
    source14_phys_pa: [1280.0, 0.066, 0.046, 0.076, 1.74, 0.5, 12.0, 0.56, 0.1, 0.02, 0.68, 0.12, 2.8, -0.06],
    f0_shift_semitones: -12.0,
    default_f0_coupling: true,
  },
  whispery_falsetto: {
    label: '耳语假声 (Whispery Falsetto · F̣)',
    desc: '薄声带假声（REG 约 0.64）与持续耳语气擦均衡并存，自适应抬高基频（V5-Hybrid-TD-FIR 校准版）',
    source9_phys_pa: [1060.0, 0.076, 0.052, 0.076, 0.78, 0.3, -0.35, 8.0, 1.1],
    source14_phys_pa: [1060.0, 0.076, 0.052, 0.076, 0.78, 0.3, 8.0, 0.0, -0.14, 0.64, 0.52, 0.12, 1.1, 0.0],
    f0_shift_semitones: 8.0,
    default_f0_coupling: true,
  },
  creaky_falsetto: {
    label: '嘎裂假声 (Creaky Falsetto · F̰)',
    desc: '薄声带高声区（REG 约 0.68）叠加分明低频嘎裂脉冲（DP 约 0.82）与自然微扰',
    source9_phys_pa: [820.0, 0.036, 0.036, 0.014, 0.88, 0.72, 0.1, 16.0, 18.0],
    source14_phys_pa: [820.0, 0.036, 0.036, 0.014, 0.88, 0.72, 16.0, 0.82, 0.05, 0.68, 0.02, -0.12, 18.0, 0.03],
    f0_shift_semitones: 7.0,
    default_f0_coupling: true,
  },
  whispery_creaky_falsetto: {
    label: '耳语嘎裂假声 (Whispery Creaky Falsetto · F̰̣)',
    desc: '薄声带高声区叠加清晰嘎裂脉冲（DP 约 0.80）与充沛耳语气层（ASP_G 约 0.80）',
    source9_phys_pa: [1080.0, 0.092, 0.064, 0.125, 1.02, 0.28, -0.16, 15.0, 16.0],
    source14_phys_pa: [1080.0, 0.092, 0.064, 0.125, 1.02, 0.28, 15.0, 0.8, -0.08, 0.62, 0.8, 0.06, 16.0, 0.0],
    f0_shift_semitones: 6.5,
    default_f0_coupling: true,
  },
  raised_larynx: {
    label: '喉位偏高声 (Raised Larynx · L̝)',
    desc: '独立喉位高度 LH +0.85 cm 与舌骨 HY +0.25 cm 协同缩短声道，全部共振峰物理上移清亮紧凑',
    source9_phys_pa: [1080.0, 0.036, 0.036, 0.014, 1.38, 0.93, 0.56, 6.5, 0.8],
    source14_phys_pa: [1080.0, 0.036, 0.036, 0.014, 1.38, 0.93, 6.5, 0.0, 0.28, 0.02, 0.01, 0.08, 0.8, 0.85],
    f0_shift_semitones: 1.2,
    default_f0_coupling: false,
  },
  lowered_larynx: {
    label: '喉位偏低声 (Lowered Larynx · L̞)',
    desc: '独立喉位高度 LH −0.85 cm 与舌骨 HY −0.25 cm 协同拉长声道，全部共振峰物理下移宽厚深沉',
    source9_phys_pa: [980.0, 0.048, 0.048, 0.017, 1.26, 0.89, 0.32, 8.5, 1.5],
    source14_phys_pa: [980.0, 0.048, 0.048, 0.017, 1.26, 0.89, 8.5, 0.0, 0.16, 0.03, 0.01, -0.12, 1.5, -0.85],
    f0_shift_semitones: -1.2,
    default_f0_coupling: false,
  },
};

export function resolvePresetSource9Pa(preset: Pick<MixerPreset, 'source9_phys_pa' | 'source_params'> | null | undefined): number[] | undefined {
  if (!preset) return undefined;
  if (preset.source9_phys_pa?.length === 9) return preset.source9_phys_pa;
  const p = preset.source_params;
  if (p) {
    return [p.pr_pa, p.xb_cm, p.xt_cm, p.ca_cm2, p.lag_rad, p.ra, p.ps, p.fl_pct, p.shim_pct];
  }
  return undefined;
}

export function resolvePresetSource14Pa(
  preset: Pick<MixerPreset, 'source14_phys_pa' | 'source9_phys_pa' | 'source_params'> | null | undefined,
): number[] | undefined {
  if (!preset) return undefined;
  if (preset.source14_phys_pa?.length === 14) return [...preset.source14_phys_pa];
  const src9 = resolvePresetSource9Pa(preset);
  if (src9) return legacySource9PaToSource14Pa(src9);
  return undefined;
}

export function normalizeMixerPreset(preset: MixerPreset): MixerPreset {
  const fb = preset.builtin ? VOQS_BUILTIN_PRESET_DEFAULTS[preset.id] : undefined;
  const resolved9 = resolvePresetSource9Pa(preset);
  const resolved14 = preset.source14_phys_pa?.length === 14 ? preset.source14_phys_pa : undefined;
  if (!fb) {
    return {
      ...preset,
      ...(resolved9 ? { source9_phys_pa: resolved9 } : {}),
      ...(resolved14 ? { source14_phys_pa: resolved14 } : {}),
    };
  }
  return {
    ...preset,
    label: preset.label?.trim() || fb.label,
    desc: preset.desc?.trim() || fb.desc,
    ...(resolved14 ? { source14_phys_pa: resolved14 } : {}),
    source9_phys_pa: resolved9 ?? fb.source9_phys_pa,
    f0_shift_semitones:
      preset.id === 'falsetto' && [5, 6].includes(preset.f0_shift_semitones)
        ? fb.f0_shift_semitones
        : preset.f0_shift_semitones,
    default_f0_coupling: preset.default_f0_coupling ?? fb.default_f0_coupling,
  };
}

export function formatGlottis9Specs(source9Pa: readonly number[] | undefined): PresetGlottisSpec[] {
  if (!source9Pa || source9Pa.length < 9) return [];
  const [prPa, xb, xt, ca, lag, ra, ps, fl, shim] = source9Pa;
  return [
    { key: 'PR', label: '声门下压', value: String(Math.round(prPa)), unit: 'Pa' },
    { key: 'XB', label: '下缘开度', value: xb.toFixed(3), unit: 'cm' },
    { key: 'XT', label: '上缘开度', value: xt.toFixed(3), unit: 'cm' },
    { key: 'CA', label: '后部隙', value: ca.toFixed(3), unit: 'cm²' },
    { key: 'LAG', label: '相位滞后', value: lag.toFixed(2), unit: 'rad' },
    { key: 'RA', label: '相对振幅', value: ra.toFixed(2), unit: '' },
    { key: 'PS', label: '脉冲形状', value: ps.toFixed(2), unit: '' },
    { key: 'FL', label: '微扰 FL', value: fl.toFixed(0), unit: '%' },
    { key: 'SHIM', label: '振幅抖动', value: shim.toFixed(0), unit: '%' },
  ];
}

export interface MixerGroup {
  id: string;
  label: string;
  desc: string;
  recommended_delta: boolean;
  coupling_note?: string;
  is_speaker?: boolean;
  is_timing?: boolean;
  requires_alignment?: boolean;
}

export const TIMING_PROSODY_GROUP: MixerGroup = {
  id: 'timing',
  label: '时长与韵律 (标注对齐)',
  desc: '逐音节/音素迁移时长与停顿节律（需 A、B 完成文字或音节标注对齐）',
  recommended_delta: false,
  is_timing: true,
  requires_alignment: true,
  coupling_note: '需双人文字或音节标注对齐：0% 保持 A 的节律时长，100% 迁移 B 的时长与停顿韵律',
};

export type MixerSynth = 'neural' | 'physical';
export type MixerDevice = 'cpu' | 'cuda';

export interface MixerMeta {
  model_source: 'project_bundle' | 'm33_bundle';
  engine_mode?: 'm33' | 'm27';
  source_dim?: number;
  source_specs?: M33Source14Spec[];
  cuda_available: boolean;
  presets: MixerPreset[];
  groups: MixerGroup[];
  synthesizers: { id: MixerSynth; label: string }[];
}

export interface MixerAnalysis {
  clip_id: string;
  engine_mode?: 'm33' | 'm27';
  dur_sec: number;
  n_frames: number;
  invert_ms?: number;
  device_effective: MixerDevice;
  waveform_peaks: number[];
  voiced_gate: number[];
  speech_gate: number[];
  f0_hz?: number[];
  pr_norm?: number[];
  steady_source14_pa?: number[];
}

export interface MixerAudio {
  name: string;
  url: string;
  file: Blob;
  duration: number;
  analysis?: MixerAnalysis;
}

export interface MixerAlignInfo {
  mode?: string;
  mean_cost?: number;
  num_anchors?: number;
  frames_a?: number;
  frames_b?: number;
  dur_ratio?: number;
}

export interface MixerRender {
  audio_base64: string;
  rate_hz: number;
  baseline_audio_base64?: string;
  baseline_rate_hz?: number;
  label: string;
  device_effective: MixerDevice;
  synth_ms?: number;
  out_dur_sec?: number;
  applied_curves: Record<string, number[]>;
  f0_shift_st: number;
  f0_target_hz?: number;
  align_mode?: 'textgrid' | 'dtw' | 'linear';
  align_info?: MixerAlignInfo;
}

export const mixerDeviceLabel = (device: MixerDevice) => (device === 'cuda' ? '本地 GPU' : '本地 CPU');

const API = '/api/models/voice-morph';

export async function mixerRequest<T>(body?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  if (__APP_STATIC_WEB__) {
    const { browserMixerRequest } = await import('@/data/browser-voice-mixer');
    return browserMixerRequest<T>(body, signal);
  }
  const response = await fetch(
    API,
    body
      ? {
          method: 'POST',
          signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : { signal },
  );
  const data = await response.json().catch(() => null);
  if (response.status === 404) throw new Error('当前运行的工作台引擎尚未加载发声调音台接口，请重启本地引擎。');
  if (!response.ok || !data?.ok) {
    throw new Error(data?.hint ?? data?.error?.hint ?? `发声调音台未能连接本地引擎（${response.status}）`);
  }
  return data as T;
}

export function parsePresetTitle(label: string): { zh: string; en: string } {
  const match = label.match(/^(.+?)\s*[（(]([^)）]+)[)）]\s*$/);
  if (!match) return { zh: label.trim(), en: '' };
  return { zh: match[1].trim(), en: match[2].trim() };
}

export function formatSemitoneShift(st: number): string {
  if (!Number.isFinite(st) || Math.abs(st) < 1e-4) return '0 st';
  const clean = Number(st.toFixed(1));
  return `${clean > 0 ? '+' : ''}${clean} st`;
}

export function isCurveEngaged(knots: readonly MorphKnot[] | undefined): boolean {
  return Boolean(knots?.some((k) => Number(k.v) > 0.005));
}

export function evalCurveAt(knots: readonly MorphKnot[], t: number, interpMode: 'smoothstep' | 'linear'): number {
  if (!knots.length) return 0;
  if (t <= knots[0].t) return knots[0].v;
  if (t >= knots[knots.length - 1].t) return knots[knots.length - 1].v;
  for (let i = 0; i < knots.length - 1; i++) {
    const a = knots[i];
    const b = knots[i + 1];
    if (t >= a.t && t <= b.t) {
      const span = Math.max(1e-6, b.t - a.t);
      let u = (t - a.t) / span;
      if (interpMode !== 'linear') u = 0.5 - 0.5 * Math.cos(Math.PI * u);
      return a.v + (b.v - a.v) * u;
    }
  }
  return knots[knots.length - 1].v;
}

export function curveSparklinePath(
  knots: readonly MorphKnot[] | undefined,
  interpMode: 'smoothstep' | 'linear' = 'smoothstep',
  width = 44,
  height = 14,
): string {
  const safe = knots?.length ? knots : [{ t: 0, v: 0 }, { t: 1, v: 0 }];
  const steps = 16;
  const padY = 1.5;
  const innerH = Math.max(2, height - padY * 2);
  const parts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const val = Math.max(0, Math.min(1, evalCurveAt(safe, u, interpMode)));
    const x = (u * width).toFixed(1);
    const y = (padY + (1 - val) * innerH).toFixed(1);
    parts.push(`${i === 0 ? 'M' : 'L'}${x} ${y}`);
  }
  return parts.join(' ');
}

export function formatAudioTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.00 s';
  if (sec < 60) return `${sec.toFixed(2)} s`;
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

export function parseTextGridContent(raw: string): TextGridDocument {
  const parsed = parseTextGrid(raw);
  if (!parsed.ok) throw new Error(parsed.error.hint);
  if (!parsed.value.tiers.some((tier) => tier.kind === 'IntervalTier' && tier.intervals.some((iv) => iv.text.trim()))) {
    throw new Error('TextGrid 中没有可用的区间标注');
  }
  return parsed.value;
}

export function extractAlignedIntervals(grid: TextGridDocument | null | undefined): CurveAlignInterval[] {
  if (!grid) return [];
  const tiers = grid.tiers.filter((tier) => tier.kind === 'IntervalTier');
  const preferred =
    tiers.find((tier) => /phone|phoneme|segment|\bseg\b|ipa|音素|音标/i.test(tier.name)) ??
    tiers.find((tier) => /syl|word|音节|词/i.test(tier.name)) ??
    tiers[0];
  if (!preferred || preferred.kind !== 'IntervalTier') return [];
  return preferred.intervals.map((iv) => ({ xmin: iv.xmin, xmax: iv.xmax, text: iv.text.trim() }));
}

export interface MixerAnchor {
  t_a: number;
  t_b: number;
}

export function mixerAnchors(a: TextGridDocument, b: TextGridDocument, durationA: number, durationB: number): MixerAnchor[] {
  const tiersA = a.tiers.filter((tier) => tier.kind === 'IntervalTier');
  const tiersB = b.tiers.filter((tier) => tier.kind === 'IntervalTier');
  const named = (name: string) => name.trim().normalize('NFC');
  const pairs = tiersA
    .flatMap((tierA) =>
      tiersB.map((tierB) => ({
        a: tierA.intervals.filter((interval) => interval.text.trim()),
        b: tierB.intervals.filter((interval) => interval.text.trim()),
        sameName: named(tierA.name).toLowerCase() === named(tierB.name).toLowerCase(),
      })),
    )
    .sort((left, right) => Number(right.sameName) - Number(left.sameName) || right.a.length - left.a.length);
  const inRange = (interval: TextGridInterval, duration: number) =>
    interval.xmin >= 0 && interval.xmin < interval.xmax && interval.xmax <= duration + 0.02;
  const pair = pairs.find(
    ({ a: x, b: y }) =>
      x.length &&
      x.length === y.length &&
      x.every((interval, i) => named(interval.text) === named(y[i].text) && inRange(interval, durationA) && inRange(y[i], durationB)),
  );
  if (!pair) throw new Error('两份 TextGrid 需要有标签序列一致的区间层，且时间须对应各自的录音。');

  const anchors: MixerAnchor[] = [];
  for (const [i, interval] of pair.a.entries()) {
    for (const edge of ['xmin', 'xmax'] as const) {
      const t_a = interval[edge];
      const t_b = pair.b[i][edge];
      // The engine supplies the start and end anchors on the 50 Hz analysis grid.
      if (t_a <= 0 || t_b <= 0 || t_a >= durationA - 0.02 || t_b >= durationB - 0.02) continue;
      const last = anchors.at(-1);
      if (!last || (t_a > last.t_a && t_b > last.t_b)) anchors.push({ t_a, t_b });
    }
  }
  if (!anchors.length) throw new Error('匹配的 TextGrid 区间层没有可用的内部边界。');
  if (anchors.length > 300) throw new Error('匹配的 TextGrid 区间层超过 300 个内部边界。');
  return anchors;
}

export type MixerHandoffSource = 'raw' | 'baseline' | 'output' | 'sourceB';

export interface MixerHandoffAvailability {
  mode: 'preset' | 'dual';
  hasRaw: boolean;
  hasBaseline: boolean;
  hasOutput: boolean;
  hasSourceB?: boolean;
}

function isHandoffSourceAvailable(source: MixerHandoffSource, avail: MixerHandoffAvailability): boolean {
  switch (source) {
    case 'output':
      return avail.hasOutput;
    case 'baseline':
      return avail.hasBaseline;
    case 'raw':
      return avail.hasRaw;
    case 'sourceB':
      return avail.mode === 'dual' && Boolean(avail.hasSourceB);
  }
}

/**
 * 解析当前调音台实际应发送的音频源：若用户偏好源可用则直接返回，否则按模式约定回退到首个可用音频源。
 */
export function resolveMixerHandoffSource(
  preferred: MixerHandoffSource,
  avail: MixerHandoffAvailability,
): MixerHandoffSource | null {
  if (isHandoffSourceAvailable(preferred, avail)) return preferred;
  const fallbackOrder: readonly MixerHandoffSource[] =
    avail.mode === 'dual' ? ['output', 'raw', 'sourceB', 'baseline'] : ['output', 'raw', 'baseline'];
  for (const candidate of fallbackOrder) {
    if (isHandoffSourceAvailable(candidate, avail)) return candidate;
  }
  return null;
}

/**
 * 生成调音台发送或导出音频时使用的规范化文件名。
 */
export function buildMixerHandoffFileName(params: {
  source: MixerHandoffSource;
  mode: 'preset' | 'dual';
  baseName?: string;
  sourceBName?: string;
  presetLabel?: string;
}): string {
  const stripExt = (n: string) => n.replace(/\.[^.]+$/, '');
  const ensureExt = (n: string) => (/\.[^.]+$/.test(n) ? n : `${n}.wav`);
  const baseStem = stripExt(params.baseName?.trim() || '发声调音台音频') || '发声调音台音频';

  if (params.source === 'output') {
    if (params.mode === 'preset') {
      const presetTitle = parsePresetTitle(params.presetLabel ?? '发声态调制').zh || '发声态调制';
      return `${baseStem} · ${presetTitle}.wav`;
    }
    return `${baseStem} · 双人器官混合.wav`;
  }
  if (params.source === 'baseline') {
    return params.mode === 'preset' ? `${baseStem} · 声道重建合成.wav` : `${baseStem} · A声道重建合成.wav`;
  }
  if (params.source === 'sourceB') {
    return ensureExt(params.sourceBName?.trim() || '说话人 B 原声.wav');
  }
  return ensureExt(params.baseName?.trim() || '发声调音台音频.wav');
}
