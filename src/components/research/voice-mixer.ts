import { parseTextGrid, type TextGridDocument, type TextGridInterval } from '@vocalcut/core';
import type { CurveAlignInterval, MorphKnot } from '@/vendor/m27-voice-morph/curve-editor.js';
import {
  legacySource9PaToSource14Pa,
  type M33Source14Spec,
} from './voice-mixer-m33';
import { t, te } from '@/i18n';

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
    get label() { return t('research.mixer.diplo.parallel.label'); },
    defaultRatio: 0.73,
    get hint() { return t('research.mixer.diplo.parallel.hint'); },
  },
  {
    id: 'ventricular',
    get label() { return t('research.mixer.diplo.ventricular.label'); },
    defaultRatio: 0.58,
    get hint() { return t('research.mixer.diplo.ventricular.hint'); },
  },
  {
    id: 'vertical',
    get label() { return t('research.mixer.diplo.vertical.label'); },
    defaultRatio: 1.37,
    get hint() { return t('research.mixer.diplo.vertical.hint'); },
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
    get label() { return t('research.mixer.preset.modal.label'); },
    get desc() { return t('research.mixer.preset.modal.desc'); },
    source9_phys_pa: [1020.0, 0.037, 0.036, 0.013, 1.36, 0.93, 0.44, 7.0, 0.8],
    source14_phys_pa: [1020.0, 0.037, 0.036, 0.013, 1.36, 0.93, 7.0, 0.0, 0.22, 0.015, 0.01, 0.06, 0.8, 0.05],
    f0_shift_semitones: 0.0,
    default_f0_coupling: false,
  },
  breathy: {
    get label() { return t('research.mixer.preset.breathy.label'); },
    get desc() { return t('research.mixer.preset.breathy.desc'); },
    source9_phys_pa: [920.0, 0.074, 0.056, 0.072, 1.45, 0.55, -0.54, 6.8, 0.9],
    source14_phys_pa: [920.0, 0.074, 0.056, 0.072, 1.45, 0.55, 6.8, 0.0, -0.34, 0.18, 0.38, 0.08, 0.9, -0.04],
    f0_shift_semitones: -0.5,
    default_f0_coupling: false,
  },
  pressed: {
    get label() { return t('research.mixer.preset.pressed.label'); },
    get desc() { return t('research.mixer.preset.pressed.desc'); },
    source9_phys_pa: [1220.0, 0.02, 0.02, 0.002, 1.52, 0.94, 0.68, 5.5, 0.5],
    source14_phys_pa: [1220.0, 0.02, 0.02, 0.002, 1.52, 0.94, 5.5, 0.0, 0.34, 0.0, 0.0, 0.0, 0.5, 0.12],
    f0_shift_semitones: 1.0,
    default_f0_coupling: false,
  },
  creaky: {
    get label() { return t('research.mixer.preset.creaky.label'); },
    get desc() { return t('research.mixer.preset.creaky.desc'); },
    source9_phys_pa: [780.0, 0.03, 0.028, 0.004, 1.58, 0.84, 0.48, 10.0, 1.5],
    source14_phys_pa: [780.0, 0.03, 0.028, 0.004, 1.58, 0.84, 10.0, 0.38, 0.24, 0.01, 0.0, -0.25, 1.5, 0.0],
    f0_shift_semitones: -12.0,
    default_f0_coupling: true,
  },
  falsetto: {
    get label() { return t('research.mixer.preset.falsetto.label'); },
    get desc() { return t('research.mixer.preset.falsetto.desc'); },
    source9_phys_pa: [880.0, 0.046, 0.046, 0.02, 0.76, 0.68, -0.01, 7.0, 0.5],
    source14_phys_pa: [880.0, 0.046, 0.046, 0.02, 0.76, 0.68, 7.0, 0.0, 0.05, 0.6, 0.03, 0.0, 0.5, 0.04],
    f0_shift_semitones: 10.0,
    default_f0_coupling: true,
  },
  whispery: {
    get label() { return t('research.mixer.preset.whispery.label'); },
    get desc() { return t('research.mixer.preset.whispery.desc'); },
    source9_phys_pa: [1000.0, 0.102, 0.068, 0.13, 1.68, 0.15, -0.22, 7.0, 0.8],
    source14_phys_pa: [1000.0, 0.102, 0.068, 0.13, 1.68, 0.15, 7.0, 0.0, -0.14, 0.03, 0.9, 0.45, 0.8, 0.16],
    f0_shift_semitones: 0.0,
    default_f0_coupling: false,
  },
  whisper: {
    get label() { return t('research.mixer.preset.whisper.label'); },
    get desc() { return t('research.mixer.preset.whisper.desc'); },
    source9_phys_pa: [880.0, 0.098, 0.064, 0.115, 1.7, 0.0, 0.0, 0.0, 0.0],
    source14_phys_pa: [880.0, 0.098, 0.064, 0.115, 1.7, -0.85, 0.0, 0.0, 0.0, 0.0, 0.86, 0.48, 0.0, 0.22],
    f0_shift_semitones: 0.0,
    default_f0_coupling: false,
  },
  voiceless: {
    get label() { return t('research.mixer.preset.voiceless.label'); },
    get desc() { return t('research.mixer.preset.voiceless.desc'); },
    source9_phys_pa: [680.0, 0.28, 0.28, 0.23, 1.22, 0.0, 0.0, 0.0, 0.0],
    source14_phys_pa: [680.0, 0.28, 0.28, 0.23, 1.22, -0.4, 0.0, 0.0, 0.0, 0.0, 0.26, -0.58, 0.0, 0.0],
    f0_shift_semitones: 0.0,
    default_f0_coupling: false,
  },
  creak: {
    get label() { return t('research.mixer.preset.creak.label'); },
    get desc() { return t('research.mixer.preset.creak.desc'); },
    source9_phys_pa: [640.0, 0.032, 0.032, 0.004, 1.74, 0.72, 0.48, 12.0, 1.8],
    source14_phys_pa: [640.0, 0.032, 0.032, 0.004, 1.74, 0.72, 12.0, 0.52, 0.24, 0.01, 0.0, -0.35, 1.8, -0.1],
    f0_shift_semitones: -12.0,
    default_f0_coupling: true,
  },
  whispery_creaky: {
    get label() { return t('research.mixer.preset.whispery_creaky.label'); },
    get desc() { return t('research.mixer.preset.whispery_creaky.desc'); },
    source9_phys_pa: [1280.0, 0.066, 0.046, 0.076, 1.74, 0.5, 0.35, 12.0, 2.8],
    source14_phys_pa: [1280.0, 0.066, 0.046, 0.076, 1.74, 0.5, 12.0, 0.56, 0.1, 0.02, 0.68, 0.12, 2.8, -0.06],
    f0_shift_semitones: -12.0,
    default_f0_coupling: true,
  },
  whispery_falsetto: {
    get label() { return t('research.mixer.preset.whispery_falsetto.label'); },
    get desc() { return t('research.mixer.preset.whispery_falsetto.desc'); },
    source9_phys_pa: [1060.0, 0.076, 0.052, 0.076, 0.78, 0.3, -0.35, 8.0, 1.1],
    source14_phys_pa: [1060.0, 0.076, 0.052, 0.076, 0.78, 0.3, 8.0, 0.0, -0.14, 0.64, 0.52, 0.12, 1.1, 0.0],
    f0_shift_semitones: 8.0,
    default_f0_coupling: true,
  },
  creaky_falsetto: {
    get label() { return t('research.mixer.preset.creaky_falsetto.label'); },
    get desc() { return t('research.mixer.preset.creaky_falsetto.desc'); },
    source9_phys_pa: [820.0, 0.036, 0.036, 0.014, 0.88, 0.72, 0.1, 16.0, 18.0],
    source14_phys_pa: [820.0, 0.036, 0.036, 0.014, 0.88, 0.72, 16.0, 0.82, 0.05, 0.68, 0.02, -0.12, 18.0, 0.03],
    f0_shift_semitones: 7.0,
    default_f0_coupling: true,
  },
  whispery_creaky_falsetto: {
    get label() { return t('research.mixer.preset.whispery_creaky_falsetto.label'); },
    get desc() { return t('research.mixer.preset.whispery_creaky_falsetto.desc'); },
    source9_phys_pa: [1080.0, 0.092, 0.064, 0.125, 1.02, 0.28, -0.16, 15.0, 16.0],
    source14_phys_pa: [1080.0, 0.092, 0.064, 0.125, 1.02, 0.28, 15.0, 0.8, -0.08, 0.62, 0.8, 0.06, 16.0, 0.0],
    f0_shift_semitones: 6.5,
    default_f0_coupling: true,
  },
  raised_larynx: {
    get label() { return t('research.mixer.preset.raised_larynx.label'); },
    get desc() { return t('research.mixer.preset.raised_larynx.desc'); },
    source9_phys_pa: [1080.0, 0.036, 0.036, 0.014, 1.38, 0.93, 0.56, 6.5, 0.8],
    source14_phys_pa: [1080.0, 0.036, 0.036, 0.014, 1.38, 0.93, 6.5, 0.0, 0.28, 0.02, 0.01, 0.08, 0.8, 0.85],
    f0_shift_semitones: 1.2,
    default_f0_coupling: false,
  },
  lowered_larynx: {
    get label() { return t('research.mixer.preset.lowered_larynx.label'); },
    get desc() { return t('research.mixer.preset.lowered_larynx.desc'); },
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
  const presetId = preset.id;
  return {
    ...preset,
    get label() { return VOQS_BUILTIN_PRESET_DEFAULTS[presetId]?.label ?? preset.label; },
    get desc() { return VOQS_BUILTIN_PRESET_DEFAULTS[presetId]?.desc ?? preset.desc; },
    ...(resolved14 ? { source14_phys_pa: resolved14 } : {}),
    source9_phys_pa: resolved9 ?? fb.source9_phys_pa,
    f0_shift_semitones:
      preset.id === 'falsetto' && [5, 6].includes(preset.f0_shift_semitones)
        ? fb.f0_shift_semitones
        : preset.f0_shift_semitones,
    default_f0_coupling: preset.default_f0_coupling ?? fb.default_f0_coupling,
  };
}

export function localizeMixerGroup(group: MixerGroup): MixerGroup {
  const labelKey = `research.mixer.group.${group.id}.label`;
  const descKey = `research.mixer.group.${group.id}.desc`;
  const noteKey = `research.mixer.group.${group.id}.note`;
  return {
    ...group,
    get label() { return te(labelKey) ? t(labelKey) : group.label; },
    get desc() { return te(descKey) ? t(descKey) : group.desc; },
    get coupling_note() { return te(noteKey) ? t(noteKey) : group.coupling_note; },
  };
}

export function localizeMixerSynth(item: { id: MixerSynth; label: string }): { id: MixerSynth; label: string } {
  const key = `research.mixer.synth.${item.id}`;
  return {
    id: item.id,
    get label() { return te(key) ? t(key) : item.label; },
  };
}

export function formatGlottis9Specs(source9Pa: readonly number[] | undefined): PresetGlottisSpec[] {
  if (!source9Pa || source9Pa.length < 9) return [];
  const [prPa, xb, xt, ca, lag, ra, ps, fl, shim] = source9Pa;
  return [
    { key: 'PR', label: t('research.mixer.spec9.PR'), value: String(Math.round(prPa)), unit: 'Pa' },
    { key: 'XB', label: t('research.mixer.spec9.XB'), value: xb.toFixed(3), unit: 'cm' },
    { key: 'XT', label: t('research.mixer.spec9.XT'), value: xt.toFixed(3), unit: 'cm' },
    { key: 'CA', label: t('research.mixer.spec9.CA'), value: ca.toFixed(3), unit: 'cm²' },
    { key: 'LAG', label: t('research.mixer.spec9.LAG'), value: lag.toFixed(2), unit: 'rad' },
    { key: 'RA', label: t('research.mixer.spec9.RA'), value: ra.toFixed(2), unit: '' },
    { key: 'PS', label: t('research.mixer.spec9.PS'), value: ps.toFixed(2), unit: '' },
    { key: 'FL', label: t('research.mixer.spec9.FL'), value: fl.toFixed(0), unit: '%' },
    { key: 'SHIM', label: t('research.mixer.spec9.SHIM'), value: shim.toFixed(0), unit: '%' },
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
  get label() { return t('research.mixer.group.timing.label'); },
  get desc() { return t('research.mixer.group.timing.desc'); },
  recommended_delta: false,
  is_timing: true,
  requires_alignment: true,
  get coupling_note() { return t('research.mixer.group.timing.note'); },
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

export const mixerDeviceLabel = (device: MixerDevice) =>
  (device === 'cuda' ? t('research.mixer.device.gpu') : t('research.mixer.device.cpu'));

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
  if (response.status === 404) throw new Error(t('research.mixer.err.endpointMissing'));
  if (!response.ok || !data?.ok) {
    throw new Error(data?.hint ?? data?.error?.hint ?? t('research.mixer.err.connectFailed', { status: response.status }));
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
    throw new Error(t('research.mixer.err.tgEmpty'));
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
  if (!pair) throw new Error(t('research.mixer.err.tgMismatch'));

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
  if (!anchors.length) throw new Error(t('research.mixer.err.tgNoBounds'));
  if (anchors.length > 300) throw new Error(t('research.mixer.err.tgTooManyBounds'));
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
  const defaultStem = t('research.mixer.file.defaultStem');
  const baseStem = stripExt(params.baseName?.trim() || defaultStem) || defaultStem;

  if (params.source === 'output') {
    if (params.mode === 'preset') {
      const fallback = t('research.mixer.file.presetFallback');
      const presetTitle = parsePresetTitle(params.presetLabel ?? fallback).zh || fallback;
      return `${baseStem} · ${presetTitle}.wav`;
    }
    return `${baseStem} · ${t('research.mixer.file.dualSuffix')}.wav`;
  }
  if (params.source === 'baseline') {
    return params.mode === 'preset'
      ? `${baseStem} · ${t('research.mixer.file.baselineSingle')}.wav`
      : `${baseStem} · ${t('research.mixer.file.baselineDual')}.wav`;
  }
  if (params.source === 'sourceB') {
    return ensureExt(params.sourceBName?.trim() || t('research.mixer.file.sourceB'));
  }
  return ensureExt(params.baseName?.trim() || `${defaultStem}.wav`);
}
