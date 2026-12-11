import {
  evalCurveAt,
  resolvePresetSource14Pa,
  VOQS_BUILTIN_PRESET_DEFAULTS,
  type MixerPreset,
} from '@/components/research/voice-mixer';
import type { MorphKnot } from '@/vendor/m27-voice-morph/curve-editor.js';
import { F0_SYNTH_MAX, F0_WIDE_MAX, F0_WIDE_MIN, M33_INDEX, M33_MAX, M33_MIN } from './browser-m33';

const CUSTOM_PRESETS_KEY = 'voxfigura.browser-voice-mixer-presets.v1';

export interface BrowserM33BuiltinPresetExtra {
  readonly f0_target_hz?: number;
  readonly f0_min_lift_semitones?: number;
  readonly f0_jitter_ratio?: number;
  readonly pr_pulse_ratio?: number;
  readonly pr_modulation_ratio?: number;
  readonly larynx_hy_delta_cm?: number;
  readonly supports_creak_irregularity?: boolean;
  readonly default_creak_irregularity?: number;
  readonly is_voiceless_target?: boolean;
  readonly experimental?: boolean;
}

/**
 * Built-in M33 preset metadata mirroring `engine/m33_voice_morph.py::_BUILTIN_PRESET_TEMPLATES`.
 * Note: `whisper` keeps `is_voiceless_target: false` so voiceless consonants remain protected by voicing gating.
 */
export const BROWSER_M33_BUILTIN_PRESET_EXTRAS: Readonly<Record<string, BrowserM33BuiltinPresetExtra>> = {
  modal: { is_voiceless_target: false },
  breathy: { is_voiceless_target: false },
  pressed: { is_voiceless_target: false },
  creaky: {
    f0_target_hz: 66.0,
    f0_jitter_ratio: 0.08,
    pr_pulse_ratio: 0.18,
    supports_creak_irregularity: true,
    default_creak_irregularity: 0.30,
    is_voiceless_target: false,
  },
  falsetto: {
    f0_target_hz: 400.0,
    f0_min_lift_semitones: 8.0,
    is_voiceless_target: false,
  },
  whispery: { is_voiceless_target: false },
  whisper: { is_voiceless_target: false },
  voiceless: {
    pr_modulation_ratio: 0.72,
    is_voiceless_target: true,
  },
  creak: {
    f0_target_hz: 34.0,
    f0_jitter_ratio: 0.12,
    pr_pulse_ratio: 0.28,
    supports_creak_irregularity: true,
    default_creak_irregularity: 0.30,
    is_voiceless_target: false,
  },
  whispery_creaky: {
    f0_target_hz: 60.0,
    f0_jitter_ratio: 0.09,
    pr_pulse_ratio: 0.16,
    supports_creak_irregularity: true,
    default_creak_irregularity: 0.30,
    is_voiceless_target: false,
  },
  whispery_falsetto: {
    f0_target_hz: 360.0,
    f0_min_lift_semitones: 7.0,
    is_voiceless_target: false,
  },
  creaky_falsetto: {
    f0_target_hz: 340.0,
    f0_min_lift_semitones: 6.0,
    f0_jitter_ratio: 0.09,
    pr_pulse_ratio: 0.28,
    supports_creak_irregularity: true,
    default_creak_irregularity: 0.30,
    is_voiceless_target: false,
    experimental: true,
  },
  whispery_creaky_falsetto: {
    f0_target_hz: 310.0,
    f0_min_lift_semitones: 5.5,
    f0_jitter_ratio: 0.09,
    pr_pulse_ratio: 0.28,
    supports_creak_irregularity: true,
    default_creak_irregularity: 0.30,
    is_voiceless_target: false,
    experimental: true,
  },
  raised_larynx: {
    larynx_hy_delta_cm: 0.25,
    is_voiceless_target: false,
  },
  lowered_larynx: {
    larynx_hy_delta_cm: -0.25,
    is_voiceless_target: false,
  },
};

export interface BrowserM33PresetRecord extends MixerPreset {
  f0_min_lift_semitones?: number;
  f0_jitter_ratio?: number;
  pr_pulse_ratio?: number;
  pr_modulation_ratio?: number;
}

export interface BrowserM33PhonationMorphConfig {
  preset: BrowserM33PresetRecord;
  knots?: readonly MorphKnot[];
  interpMode?: 'linear' | 'smoothstep';
  enableVoicingGate?: boolean;
  smoothMs?: number;
  enableF0Coupling?: boolean;
  f0ShiftSemitones?: number | null;
  f0TargetHz?: number | null;
  f0CouplingStrength?: number;
  prModulationRatio?: number;
  creakIrregularity?: number | null;
  customSource14Pa?: readonly number[];
  isVoicelessOverride?: boolean | null;
  fps?: number;
  timeOffsetSec?: number;
}

export interface BrowserM33PhonationMorphResult {
  m33Rows: number[][];
  f0Hz: Float32Array<ArrayBuffer>;
  voiced: Float32Array<ArrayBuffer>;
  wEff: Float32Array<ArrayBuffer>;
  appliedSemitones: number;
  f0TargetHz: number | null;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

function buildBuiltinM33Preset(id: string): BrowserM33PresetRecord | null {
  const def = VOQS_BUILTIN_PRESET_DEFAULTS[id];
  if (!def) return null;
  const extra = BROWSER_M33_BUILTIN_PRESET_EXTRAS[id] ?? {};
  return {
    id,
    label: def.label,
    desc: def.desc,
    f0_shift_semitones: def.f0_shift_semitones,
    ...(extra.f0_target_hz !== undefined ? { f0_target_hz: extra.f0_target_hz } : {}),
    ...(extra.f0_min_lift_semitones !== undefined ? { f0_min_lift_semitones: extra.f0_min_lift_semitones } : {}),
    ...(extra.f0_jitter_ratio !== undefined ? { f0_jitter_ratio: extra.f0_jitter_ratio } : {}),
    ...(extra.pr_pulse_ratio !== undefined ? { pr_pulse_ratio: extra.pr_pulse_ratio } : {}),
    ...(extra.pr_modulation_ratio !== undefined ? { pr_modulation_ratio: extra.pr_modulation_ratio } : {}),
    ...(extra.larynx_hy_delta_cm !== undefined ? { larynx_hy_delta_cm: extra.larynx_hy_delta_cm } : {}),
    ...(extra.supports_creak_irregularity !== undefined
      ? { supports_creak_irregularity: extra.supports_creak_irregularity }
      : {}),
    ...(extra.default_creak_irregularity !== undefined
      ? { default_creak_irregularity: extra.default_creak_irregularity }
      : {}),
    default_f0_coupling: def.default_f0_coupling,
    is_voiceless_target: Boolean(extra.is_voiceless_target),
    ...(extra.experimental !== undefined ? { experimental: extra.experimental } : {}),
    builtin: true,
    source9_phys_pa: [...def.source9_phys_pa],
    ...(def.source14_phys_pa ? { source14_phys_pa: [...def.source14_phys_pa] } : {}),
  };
}

function readCustomPresetsFromStorage(): MixerPreset[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as MixerPreset[]) : [];
  } catch {
    return [];
  }
}

/** Resolve built-in or user-saved M33 phonation preset by ID without mutating localStorage. */
export function resolveBrowserM33PhonationPreset(presetId: string): BrowserM33PresetRecord | null {
  const builtin = buildBuiltinM33Preset(presetId);
  if (builtin) return builtin;
  const custom = readCustomPresetsFromStorage().find((item) => item?.id === presetId);
  if (!custom) return null;
  const s14 = resolvePresetSource14Pa(custom);
  if (!s14 || s14.length !== 14) return null;
  return {
    ...custom,
    source14_phys_pa: s14,
  };
}

function sampleCurve50Hz(
  knots: readonly MorphKnot[] | undefined,
  nFrames: number,
  interpMode: 'linear' | 'smoothstep' = 'smoothstep',
  defaultValue = 0.0,
): Float32Array {
  const n = Math.max(1, nFrames);
  const out = new Float32Array(n);
  if (!knots || knots.length === 0) {
    out.fill(clamp(defaultValue, 0, 1));
    return out;
  }
  const sorted = [...knots]
    .map((k) => ({ t: clamp(Number(k.t ?? 0), 0, 1), v: clamp(Number(k.v ?? defaultValue), 0, 1) }))
    .sort((a, b) => a.t - b.t);
  const dedup: MorphKnot[] = [];
  for (const pt of sorted) {
    const prev = dedup[dedup.length - 1];
    if (prev && Math.abs(pt.t - prev.t) < 1e-6) {
      prev.v = 0.5 * (prev.v + pt.v);
    } else {
      dedup.push({ ...pt });
    }
  }
  if (dedup.length === 1) {
    out.fill(dedup[0].v);
    return out;
  }
  for (let i = 0; i < n; i++) {
    const u = n > 1 ? i / (n - 1) : 0;
    out[i] = clamp(evalCurveAt(dedup, u, interpMode), 0, 1);
  }
  return out;
}

function smoothCurveAntiClick(values: ArrayLike<number>, smoothMs = 25, fps = 50): Float32Array<ArrayBuffer> {
  const n = values.length;
  const out = new Float32Array(n);
  if (n <= 2 || smoothMs <= 0.5) {
    for (let i = 0; i < n; i++) out[i] = clamp(values[i], 0, 1);
    return out;
  }
  const sigmaFrames = Math.max(0.35, (smoothMs / 1000) * fps * 0.5);
  const radius = Math.min(Math.max(1, n - 1), Math.max(1, Math.ceil(3 * sigmaFrames)));
  const kernel = new Float64Array(2 * radius + 1);
  let sum = 0;
  for (let k = -radius; k <= radius; k++) {
    const w = Math.exp(-0.5 * (k / sigmaFrames) ** 2);
    kernel[k + radius] = w;
    sum += w;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) {
      const idx = clamp(i + k, 0, n - 1);
      acc += values[idx] * kernel[k + radius];
    }
    out[i] = clamp(acc, 0, 1);
  }
  return out;
}

/** Exact TS mirror of `engine/m33_voice_morph.py::compute_m33_gates`. */
export function computeM33Gates(
  m33Rows: readonly ArrayLike<number>[],
  f0Voiced?: ArrayLike<number> | null,
  fps = 50,
): { voicedGate: Float32Array<ArrayBuffer>; speechGate: Float32Array<ArrayBuffer> } {
  const n = m33Rows.length;
  const prGate = new Float32Array(n);
  const vRaw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = m33Rows[i];
    const pg = clamp((r[M33_INDEX.PR] - 80.0) / 220.0, 0, 1);
    const rg = clamp((r[M33_INDEX.RA] - 0.12) / 0.30, 0, 1);
    prGate[i] = pg;
    if (f0Voiced && i < f0Voiced.length) {
      const vf = f0Voiced[i];
      vRaw[i] = clamp(pg * (0.75 * vf + 0.25 * rg), 0, 1);
    } else {
      vRaw[i] = clamp(pg * rg, 0, 1);
    }
  }
  return {
    voicedGate: smoothCurveAntiClick(vRaw, 18.0, fps),
    speechGate: smoothCurveAntiClick(prGate, 18.0, fps),
  };
}

function medianOf(values: readonly number[]): number {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

function shiftF0RegisterM33(
  f0Hz: Float32Array,
  curve: Float32Array,
  voicedGate: Float32Array,
  enableVoicingGate: boolean,
  couplingStrength: number,
  targetHz: number,
  minLiftSemitones = 0.0,
): { f0Out: Float32Array<ArrayBuffer>; appliedSemitones: number; effectiveTargetHz: number } {
  const n = f0Hz.length;
  const f0Out = new Float32Array(f0Hz);
  const voicedMask = new Uint8Array(n);
  let maxCurveVoiced = 0;
  let anyVoiced = false;
  for (let i = 0; i < n; i++) {
    if (voicedGate[i] >= 0.5 && curve[i] > 1e-4 && f0Hz[i] > 1.0) {
      voicedMask[i] = 1;
      anyVoiced = true;
      if (curve[i] > maxCurveVoiced) maxCurveVoiced = curve[i];
    }
  }
  if (!anyVoiced || couplingStrength <= 0.0) {
    return { f0Out, appliedSemitones: 0.0, effectiveTargetHz: targetHz };
  }

  const fullWeight = 0.8;
  const curveThresh = Math.min(fullWeight, 0.9 * maxCurveVoiced);
  const refVals: number[] = [];
  const refIndices: number[] = [];
  for (let i = 0; i < n; i++) {
    if (voicedMask[i] && curve[i] >= curveThresh) {
      refVals.push(f0Hz[i]);
      refIndices.push(i);
    }
  }
  const referenceHz = medianOf(refVals);
  const lowering = targetHz < referenceHz;
  let effectiveTargetHz = targetHz;
  if (!lowering && minLiftSemitones > 0.0) {
    const adaptiveHz = Math.min(referenceHz * 2.0 ** (minLiftSemitones / 12.0), F0_WIDE_MAX * 0.92);
    effectiveTargetHz = Math.max(effectiveTargetHz, adaptiveHz);
  }

  const mix = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let m = Math.min(curve[i] / fullWeight, 1.0);
    if (enableVoicingGate) m *= Math.min(voicedGate[i] / 0.75, 1.0);
    mix[i] = m;
  }

  const safeRef = Math.max(referenceHz, 1e-3);
  const safeTarget = Math.max(effectiveTargetHz, 1e-3);
  const pitchOctaves = new Float64Array(n);
  let lowExc = Infinity;
  let highExc = -Infinity;
  for (let i = 0; i < n; i++) {
    const safeF0 = f0Hz[i] > 1.0 ? f0Hz[i] : referenceHz;
    const oct = Math.log2(Math.max(safeF0, 1e-3) / safeRef);
    pitchOctaves[i] = oct;
    if (mix[i] > 0.0) {
      if (oct < lowExc) lowExc = oct;
      if (oct > highExc) highExc = oct;
    }
  }
  const registerShift = Math.log2(safeTarget / safeRef);
  const strength = Math.min(couplingStrength, 1.0);
  const appliedOctaves = new Float64Array(n);

  if (lowering) {
    const floorHz = Math.min(28.0, Math.max(F0_WIDE_MIN, effectiveTargetHz * 0.80));
    const footroom = Math.log2(Math.min(floorHz, effectiveTargetHz) / safeTarget);
    const cScale = lowExc < footroom && Math.abs(lowExc) > 1e-9 ? Math.max(0.0, footroom / lowExc) : 1.0;
    for (let i = 0; i < n; i++) {
      const shiftOct = Math.min(0.0, registerShift + (cScale - 1.0) * pitchOctaves[i]);
      appliedOctaves[i] = mix[i] * strength * shiftOct;
    }
  } else {
    const headroom = Math.log2(F0_SYNTH_MAX / safeTarget);
    const cScale = highExc > headroom && highExc > 1e-9 ? headroom / highExc : 1.0;
    for (let i = 0; i < n; i++) {
      const shiftOct = Math.max(0.0, registerShift + (cScale - 1.0) * pitchOctaves[i]);
      appliedOctaves[i] = mix[i] * strength * shiftOct;
    }
  }

  for (let i = 0; i < n; i++) {
    if (f0Hz[i] > 1.0) {
      const safeF0 = f0Hz[i];
      f0Out[i] = safeF0 * 2.0 ** appliedOctaves[i];
    }
  }
  const medApplied = medianOf(refIndices.map((idx) => appliedOctaves[idx]));
  return {
    f0Out,
    appliedSemitones: 12.0 * medApplied,
    effectiveTargetHz: Number(effectiveTargetHz.toFixed(1)),
  };
}

/**
 * Time-varying 14-dim M33 phonation modulation in pure TypeScript.
 * Mirrors `engine/m33_voice_morph.py::apply_m33_preset_phonation_morph` (excluding deprecated diplophonia).
 */
export function applyM33PhonationMorph(
  m33Rows: readonly ArrayLike<number>[],
  f0Hz: ArrayLike<number>,
  voiced: ArrayLike<number>,
  config: BrowserM33PhonationMorphConfig,
): BrowserM33PhonationMorphResult {
  const nFrames = m33Rows.length;
  const physOut = m33Rows.map((r) => Array.from(r));
  const f0Out = new Float32Array(nFrames);
  const voicedOut = new Float32Array(nFrames);
  for (let i = 0; i < nFrames; i++) {
    f0Out[i] = f0Hz[i] ?? 0;
    voicedOut[i] = voiced[i] ?? 0;
  }
  if (nFrames === 0) {
    return {
      m33Rows: physOut,
      f0Hz: f0Out,
      voiced: voicedOut,
      wEff: new Float32Array(0),
      appliedSemitones: 0,
      f0TargetHz: null,
    };
  }

  const preset = config.preset;
  const hasCustomOverride = Array.isArray(config.customSource14Pa) && config.customSource14Pa.length === 14;
  const src14 = hasCustomOverride
    ? [...config.customSource14Pa!]
    : resolvePresetSource14Pa(preset) ?? new Array<number>(14).fill(0);
  const targetPr = src14[0];
  const targetGlot12 = src14.slice(1, 13); // XB..SHIM (M33 indices 21..32)
  const targetLh = src14[13];

  const fps = config.fps ?? 50.0;
  const interpMode = config.interpMode ?? 'smoothstep';
  const smoothMs = config.smoothMs ?? 25.0;
  const enableVoicingGate = config.enableVoicingGate !== false;
  const enableF0Coupling = Boolean(config.enableF0Coupling);
  const f0CouplingStrength = config.f0CouplingStrength ?? 1.0;
  const useSpeechGate =
    typeof config.isVoicelessOverride === 'boolean'
      ? config.isVoicelessOverride
      : Boolean(preset.is_voiceless_target);

  const wRaw = sampleCurve50Hz(config.knots, nFrames, interpMode, 0.0);
  const wSmooth = smoothCurveAntiClick(wRaw, smoothMs, fps);
  const { voicedGate, speechGate } = computeM33Gates(m33Rows, voicedOut, fps);
  const wEff = new Float32Array(nFrames);
  for (let i = 0; i < nFrames; i++) {
    const activeGate = useSpeechGate ? speechGate[i] : voicedGate[i];
    wEff[i] = enableVoicingGate ? wSmooth[i] * activeGate : wSmooth[i];
  }

  // 1. Blend 12-dim G2019 glottis source (XB..SHIM) & independent larynx height LH (index 19)
  const hyDelta = !hasCustomOverride && typeof preset.larynx_hy_delta_cm === 'number'
    ? preset.larynx_hy_delta_cm
    : 0.0;
  const modalPr = 1072.0;
  let prModRatio = preset.pr_modulation_ratio ?? config.prModulationRatio ?? 0.65;
  if (hasCustomOverride) prModRatio = Math.max(prModRatio, 0.85);
  const clampedPrMod = clamp(prModRatio, 0.0, 1.0);
  const targetRa = targetGlot12[4];

  for (let i = 0; i < nFrames; i++) {
    const rIn = m33Rows[i];
    const rOut = physOut[i];
    const w = wEff[i];
    for (let k = 0; k < 12; k++) {
      rOut[21 + k] = (1.0 - w) * rIn[21 + k] + w * targetGlot12[k];
    }
    rOut[M33_INDEX.LH] = (1.0 - w) * rIn[M33_INDEX.LH] + w * targetLh;
    if (Math.abs(hyDelta) > 1e-5) {
      rOut[M33_INDEX.HY] = clamp(rIn[M33_INDEX.HY] + w * hyDelta, M33_MIN[M33_INDEX.HY], M33_MAX[M33_INDEX.HY]);
    }

    // 3. Modulate PR (Pa) while preserving natural prosodic envelope and silence
    const srcPr = rIn[M33_INDEX.PR];
    if (targetPr <= 120.0) {
      const blendedPr = (1.0 - w * prModRatio) * srcPr + (w * prModRatio) * targetPr;
      rOut[M33_INDEX.PR] = srcPr > 5.0 ? clamp(Math.min(srcPr, blendedPr), 0.0, 1600.0) : srcPr;
    } else {
      const prRatio = clamp(targetPr / modalPr, 0.15, 1.85);
      const prScale = 1.0 + w * (prRatio - 1.0) * clampedPrMod;
      rOut[M33_INDEX.PR] = clamp(srcPr * prScale, 0.0, 1600.0);
    }

    // 4. Suppress voicing flag cleanly when target RA closes periodic oscillation (whisper / voiceless)
    if (targetRa <= 0.0) {
      const wShutoff = clamp(w / 0.35, 0.0, 1.0);
      const vShutoff = clamp(Math.max(w, wSmooth[i] * (voicedOut[i] > 0.1 ? 1.0 : 0.0)) / 0.35, 0.0, 1.0);
      voicedOut[i] = voicedOut[i] * (1.0 - vShutoff);
      rOut[M33_INDEX.RA] = (1.0 - wShutoff) * rIn[M33_INDEX.RA] + wShutoff * targetRa;
    } else if (targetRa <= 0.08) {
      const unvAtten = clamp(1.0 - w * (1.0 - Math.max(0.0, targetRa) / 0.08), 0.0, 1.0);
      voicedOut[i] = voicedOut[i] * unvAtten;
    }
  }

  // 5. Optional F0 coupling (explicit override > preset target/shift)
  let appliedSemitones = 0.0;
  let appliedTargetHz: number | null = null;
  const explicitShift = config.f0ShiftSemitones ?? null;
  const explicitTargetHz = config.f0TargetHz ?? null;
  const presetTargetHz =
    explicitShift === null && explicitTargetHz === null
      ? (preset.f0_target_hz ?? null)
      : explicitTargetHz;
  const semitones = explicitShift !== null ? explicitShift : (preset.f0_shift_semitones ?? 0.0);
  const minLiftSt = explicitTargetHz === null ? (preset.f0_min_lift_semitones ?? 0.0) : 0.0;

  if (enableF0Coupling && presetTargetHz !== null && Number.isFinite(presetTargetHz)) {
    const shifted = shiftF0RegisterM33(
      f0Out,
      wSmooth,
      voicedGate,
      enableVoicingGate,
      f0CouplingStrength,
      presetTargetHz,
      minLiftSt,
    );
    f0Out.set(shifted.f0Out);
    appliedSemitones = shifted.appliedSemitones;
    if (Math.abs(appliedSemitones) > 1e-4) {
      appliedTargetHz = shifted.effectiveTargetHz;
    }
  } else if (enableF0Coupling && Math.abs(semitones) > 1e-4) {
    const deltaSt = semitones * f0CouplingStrength;
    if (Math.abs(deltaSt) >= 1e-6) {
      let anyPos = false;
      for (let i = 0; i < nFrames; i++) {
        if (f0Out[i] > 1.0) {
          anyPos = true;
          const gateW = clamp(enableVoicingGate ? wSmooth[i] * voicedGate[i] : wSmooth[i], 0.0, 1.0);
          f0Out[i] = clamp(f0Out[i] * 2.0 ** ((gateW * deltaSt) / 12.0), F0_WIDE_MIN, F0_SYNTH_MAX);
        }
      }
      if (anyPos) appliedSemitones = deltaSt;
    }
  }

  // 6. Creak irregularity control (continuous scaling of DP / FL / SHIM + organic F0/PR micro-modulation)
  if (!hasCustomOverride && preset.supports_creak_irregularity && nFrames > 0) {
    const defaultIrreg = preset.default_creak_irregularity ?? 0.30;
    const irreg = clamp(config.creakIrregularity ?? defaultIrreg, 0.0, 1.0);
    const irregScale = irreg <= 0.30 ? irreg / 0.30 : 1.0 + ((irreg - 0.30) / 0.70) * 0.65;
    const dpTarget = clamp(targetGlot12[6] * (0.45 + 0.55 * irregScale), 0.0, 1.0);
    const flTarget = clamp(targetGlot12[5] * (0.35 + 0.65 * irregScale), 0.0, 100.0);
    const shimTarget = clamp(Math.max(targetGlot12[11], irreg * 35.0), 0.0, 100.0);

    for (let i = 0; i < nFrames; i++) {
      const rIn = m33Rows[i];
      const rOut = physOut[i];
      const w = wEff[i];
      rOut[M33_INDEX.DP] = (1.0 - w) * rIn[M33_INDEX.DP] + w * dpTarget;
      rOut[M33_INDEX.FL] = (1.0 - w) * rIn[M33_INDEX.FL] + w * flTarget;
      rOut[M33_INDEX.SHIM] = (1.0 - w) * rIn[M33_INDEX.SHIM] + w * shimTarget;
    }

    const f0JitterRatio = preset.f0_jitter_ratio ?? 0.0;
    const prPulseRatio = preset.pr_pulse_ratio ?? 0.0;
    if ((f0JitterRatio > 1e-4 || prPulseRatio > 1e-4) && irreg > 1e-4) {
      const tOffset = config.timeOffsetSec ?? 0.0;
      for (let i = 0; i < nFrames; i++) {
        const tSec = tOffset + i / fps;
        const jGate = enableVoicingGate ? wSmooth[i] * Math.min(voicedGate[i] / 0.75, 1.0) : wSmooth[i];
        if (f0JitterRatio > 1e-4 && f0Out[i] > 1.0) {
          const f0Wave =
            0.50 * Math.sin(2.0 * Math.PI * 17.3 * tSec + 0.4) +
            0.32 * Math.sin(2.0 * Math.PI * 11.1 * tSec + 1.9) +
            0.18 * Math.sin(2.0 * Math.PI * 5.7 * tSec + 3.1);
          const f0Next = f0Out[i] * Math.exp(jGate * (f0JitterRatio * irregScale) * f0Wave);
          f0Out[i] = clamp(f0Next, F0_WIDE_MIN, F0_SYNTH_MAX);
        }
        if (prPulseRatio > 1e-4) {
          const prWave =
            0.55 * Math.sin(2.0 * Math.PI * 13.7 * tSec + 1.1) +
            0.30 * Math.sin(2.0 * Math.PI * 8.3 * tSec + 2.5) +
            0.15 * Math.sin(2.0 * Math.PI * 4.9 * tSec + 0.2);
          const prMod = clamp(1.0 + jGate * (prPulseRatio * irregScale) * prWave, 0.35, 1.35);
          physOut[i][M33_INDEX.PR] = clamp(physOut[i][M33_INDEX.PR] * prMod, 0.0, 1600.0);
        }
      }
    }
  }

  for (let i = 0; i < nFrames; i++) {
    const r = physOut[i];
    for (let j = 0; j < 33; j++) {
      r[j] = clamp(r[j], M33_MIN[j], M33_MAX[j]);
    }
  }

  return {
    m33Rows: physOut,
    f0Hz: f0Out,
    voiced: voicedOut,
    wEff,
    appliedSemitones: Number(appliedSemitones.toFixed(2)),
    f0TargetHz: appliedTargetHz,
  };
}
