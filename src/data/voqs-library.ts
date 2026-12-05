import { PHONATION_REGIME_LABELS, type GlottisM27Params, type PhonationAnchor, type PhonationRegime } from '@vocalcut/core';
import data from './voqs-recordings.json';
import { ipaReferenceUrl } from './ipa-reference-library';
import { synthesisGainMode } from './voice-renderer';

export interface VoqsTake {
  id: string;
  file: string;
  frame: number;
  t_s: number;
  tagged: boolean;
  candidate_frames: number;
  glottis: GlottisM27Params;
  /** Native 14-dim M33 phonation vector [PR(Pa), XB, XT, CA, LAG, RA, FL, DP, SKEW, REG, ASP_G, ASP_TILT, SHIM, LH]. */
  m33_source14?: readonly number[];
}

export interface VoqsProfile {
  symbol: string;
  label: string;
  group: string;
  group_label: string;
  legacy: PhonationRegime;
  takes: VoqsTake[];
  /** Native 14-dim M33 phonation vector calibrated for Tract2Vox-Lite V5-Hybrid-TD-FIR. */
  m33_source14?: readonly number[];
  /** Optional hyoid-height delta (cm) coupled with independent larynx height LH for L̝ / L̞. */
  hy_delta_cm?: number;
}

export interface VoqsGroup {
  id: string;
  label: string;
  profiles: VoqsProfile[];
}

export const VOQS_PROFILES: readonly VoqsProfile[] = data as VoqsProfile[];
const normalize = (symbol: string) => symbol.normalize('NFD');
function buildVoqsGroups(profiles: readonly VoqsProfile[]): VoqsGroup[] {
  return [...new Set(profiles.map(profile => profile.group))].map(group => {
    const grouped = profiles.filter(profile => profile.group === group);
    return { id: group, label: grouped[0].group_label, profiles: grouped };
  });
}
export const VOQS_GROUPS: readonly VoqsGroup[] = buildVoqsGroups(VOQS_PROFILES);

export const SYNTHESIS_VOQS_SYMBOLS = ['V͈', 'V', 'V̤', 'W', 'V̥', 'V̰', 'C', 'V̰̣', 'F'] as const;

const VOICELESS_SYNTHESIS_PROFILE: VoqsProfile = {
  symbol: 'V̥',
  label: '清化',
  group: 'closure',
  group_label: '声门压紧、周期振动与漏气',
  legacy: 'whisper',
  m33_source14: [680, 0.28, 0.28, 0.23, 1.22, -0.4, 0, 0, 0, 0, 0.26, -0.58, 0, 0],
  takes: [
    {
      id: 'preset-voiceless',
      file: '',
      frame: 0,
      t_s: 0,
      tagged: false,
      candidate_frames: 1,
      glottis: {
        f0_hz: 165,
        pr_pa: 680,
        xb_cm: 0.28,
        xt_cm: 0.28,
        ca_cm2: 0.23,
        lag_rad: 1.22,
        ra: 0,
        ps: 0.0,
        fl: 0,
        shim: 0,
      },
      m33_source14: [680, 0.28, 0.28, 0.23, 1.22, -0.4, 0, 0, 0, 0, 0.26, -0.58, 0, 0],
    },
  ],
};

const ALL_LOOKUP_PROFILES: readonly VoqsProfile[] = [...VOQS_PROFILES, VOICELESS_SYNTHESIS_PROFILE];

export const SYNTHESIS_VOQS_PROFILES: readonly VoqsProfile[] = SYNTHESIS_VOQS_SYMBOLS.map((sym) => {
  const found = ALL_LOOKUP_PROFILES.find((profile) => normalize(profile.symbol) === normalize(sym));
  if (!found) throw new Error(`Missing synthesis VoQS profile for ${sym}`);
  return found;
});
export const SYNTHESIS_VOQS_GROUPS: readonly VoqsGroup[] = buildVoqsGroups(SYNTHESIS_VOQS_PROFILES);

const synthesisRegimeFallback: Record<PhonationRegime, string> = {
  pressed: 'V͈',
  modal: 'V',
  breathy: 'V̤',
  whisper: 'W',
  creaky: 'V̰',
  falsetto: 'F',
};

export function voqsSynthesisLaneIndex(anchorOrSymbol: Pick<PhonationAnchor, 'regime' | 'voqs'> | string): number {
  const symbol = typeof anchorOrSymbol === 'string' ? anchorOrSymbol : voqsLane(anchorOrSymbol);
  const exact = SYNTHESIS_VOQS_PROFILES.findIndex(profile => normalize(profile.symbol) === normalize(symbol));
  if (exact >= 0) return exact;
  if (typeof anchorOrSymbol !== 'string') {
    const fallbackSymbol = synthesisRegimeFallback[anchorOrSymbol.regime];
    const byRegime = SYNTHESIS_VOQS_PROFILES.findIndex(profile => profile.symbol === fallbackSymbol);
    if (byRegime >= 0) return byRegime;
  }
  return Math.max(0, SYNTHESIS_VOQS_PROFILES.findIndex(profile => profile.symbol === 'V'));
}

const legacyVoqs: Record<PhonationRegime, string> = {
  pressed: 'V͈', modal: 'V', breathy: 'V̤', whisper: 'W', creaky: 'V̰', falsetto: 'F',
};

export function voqsProfile(symbol: string): VoqsProfile | undefined {
  return ALL_LOOKUP_PROFILES.find(profile => normalize(profile.symbol) === normalize(symbol));
}

export function voqsLane(anchor: Pick<PhonationAnchor, 'regime' | 'voqs'>): string {
  return (anchor.voqs && voqsProfile(anchor.voqs.symbol)?.symbol) || legacyVoqs[anchor.regime];
}

export function voqsAnchorLabel(anchor: Pick<PhonationAnchor, 'regime' | 'voqs'>): string {
  if (!anchor.voqs) return `${voqsLane(anchor)} · ${PHONATION_REGIME_LABELS[anchor.regime].split(' · ')[0]}（旧工程）`;
  return `${anchor.voqs.symbol} · ${voqsProfile(anchor.voqs.symbol)?.label ?? '实录声门'}`;
}

export const defaultVoqsHeight = (symbol: string) => symbol === 'L̝' ? .5 : symbol === 'L̞' ? -.5 : undefined;

export function voqsAnchorPatch(profile: VoqsProfile, take = profile.takes[0], height = defaultVoqsHeight(profile.symbol)):
Pick<PhonationAnchor, 'regime' | 'blend' | 'glottis' | 'voqs' | 'larynx_height_cm'> {
  return { regime: profile.legacy, blend: 1, glottis: { ...take.glottis },
    voqs: { symbol: profile.symbol, source_id: take.id, t_s: take.t_s },
    larynx_height_cm: profile.group === 'height' ? height : undefined };
}

export const voqsAudioUrl = (take: VoqsTake) => ipaReferenceUrl(take.id, 'audio', synthesisGainMode.value);

const MODAL_M33_SOURCE14: readonly number[] =
  voqsProfile('V')?.m33_source14 ??
  [1020, 0.037, 0.036, 0.013, 1.36, 0.93, 7.0, 0.0, 0.22, 0.015, 0.01, 0.06, 0.8, 0.05];

export interface ResolvedVoqsM33Source {
  source14: number[];
  hyDeltaCm: number;
  isVoicelessTarget: boolean;
}

export interface CreakyRegisterSpec {
  presetId: 'creaky' | 'creak' | 'whispery_creaky' | 'creaky_falsetto' | 'whispery_creaky_falsetto';
  /** Calibrated neural M33 target median F0 (Hz), aligned with VoiceMixer `_BUILTIN_PRESET_TEMPLATES`. */
  f0TargetHz: number;
  /** VTL 2.4 physical target median F0 (Hz), safely above the 40 Hz hardware bound. */
  physicalF0TargetHz: number;
  /** Lower F0 footroom (Hz) for semitone excursion compression in neural mode. */
  floorHz: number;
  /** Lower F0 footroom (Hz) for semitone excursion compression in VTL physical mode (>= 40 Hz). */
  physicalFloorHz: number;
  /** Upper F0 ceiling (Hz) for semitone excursion compression in neural mode. */
  ceilHz: number;
  /** Upper F0 ceiling (Hz) for semitone excursion compression in VTL physical mode. */
  physicalCeilHz: number;
  /** True when the preset pulls pitch down into low creak register (false for falsetto creak F̰ / F̰̣). */
  lowersRegister: boolean;
  /** Default VoiceMixer `creak_irregularity = 0.30` SHIM floor (%). */
  shimmerFloorPct: number;
  /** Organic 50 Hz slow F0 pulse drift ratio. */
  f0JitterRatio: number;
  /** Organic 50 Hz slow PR pulse modulation ratio. */
  prPulseRatio: number;
}

const CREAKY_VOICE_SPEC: CreakyRegisterSpec = {
  presetId: 'creaky',
  f0TargetHz: 66,
  physicalF0TargetHz: 66,
  floorHz: 44,
  physicalFloorHz: 44,
  ceilHz: 92,
  physicalCeilHz: 92,
  lowersRegister: true,
  shimmerFloorPct: 10.5,
  f0JitterRatio: 0.08,
  prPulseRatio: 0.18,
};

const CREAK_SPEC: CreakyRegisterSpec = {
  presetId: 'creak',
  f0TargetHz: 34,
  physicalF0TargetHz: 44,
  floorHz: 27.2,
  physicalFloorHz: 40,
  ceilHz: 48,
  physicalCeilHz: 58,
  lowersRegister: true,
  shimmerFloorPct: 10.5,
  f0JitterRatio: 0.12,
  prPulseRatio: 0.28,
};

const WHISPERY_CREAKY_SPEC: CreakyRegisterSpec = {
  presetId: 'whispery_creaky',
  f0TargetHz: 60,
  physicalF0TargetHz: 60,
  floorHz: 42,
  physicalFloorHz: 42,
  ceilHz: 84,
  physicalCeilHz: 84,
  lowersRegister: true,
  shimmerFloorPct: 10.5,
  f0JitterRatio: 0.09,
  prPulseRatio: 0.16,
};

const CREAKY_FALSETTO_SPEC: CreakyRegisterSpec = {
  presetId: 'creaky_falsetto',
  f0TargetHz: 340,
  physicalF0TargetHz: 340,
  floorHz: 180,
  physicalFloorHz: 180,
  ceilHz: 600,
  physicalCeilHz: 600,
  lowersRegister: false,
  shimmerFloorPct: 18.0,
  f0JitterRatio: 0.09,
  prPulseRatio: 0.28,
};

const WHISPERY_CREAKY_FALSETTO_SPEC: CreakyRegisterSpec = {
  presetId: 'whispery_creaky_falsetto',
  f0TargetHz: 310,
  physicalF0TargetHz: 310,
  floorHz: 180,
  physicalFloorHz: 180,
  ceilHz: 600,
  physicalCeilHz: 600,
  lowersRegister: false,
  shimmerFloorPct: 16.0,
  f0JitterRatio: 0.09,
  prPulseRatio: 0.28,
};

export interface FalsettoRegisterSpec {
  presetId: 'falsetto' | 'whispery_falsetto' | 'creaky_falsetto' | 'whispery_creaky_falsetto';
  /** Calibrated VoiceMixer target median F0 (Hz). */
  f0TargetHz: number;
  /** Adaptive minimum upward lift (semitones) matching VoiceMixer `f0_min_lift_semitones`. */
  minLiftSemitones: number;
  /** Neural ceiling (Hz) matching M33 WideF0 headroom. */
  ceilHz: number;
  /** VTL 2.4 physical ceiling (Hz) strictly within 40..600 Hz hardware bound. */
  physicalCeilHz: number;
}

const FALSETTO_SPECS: Readonly<Record<FalsettoRegisterSpec['presetId'], FalsettoRegisterSpec>> = {
  falsetto: {
    presetId: 'falsetto',
    f0TargetHz: 400,
    minLiftSemitones: 8.0,
    ceilHz: 1100,
    physicalCeilHz: 576,
  },
  whispery_falsetto: {
    presetId: 'whispery_falsetto',
    f0TargetHz: 360,
    minLiftSemitones: 7.0,
    ceilHz: 1100,
    physicalCeilHz: 576,
  },
  creaky_falsetto: {
    presetId: 'creaky_falsetto',
    f0TargetHz: 340,
    minLiftSemitones: 6.0,
    ceilHz: 1100,
    physicalCeilHz: 576,
  },
  whispery_creaky_falsetto: {
    presetId: 'whispery_creaky_falsetto',
    f0TargetHz: 310,
    minLiftSemitones: 5.5,
    ceilHz: 1100,
    physicalCeilHz: 576,
  },
};

export function resolveFalsettoRegisterSpec(
  anchorOrSymbol: Pick<PhonationAnchor, 'regime' | 'voqs'> | string | undefined,
): FalsettoRegisterSpec | null {
  if (!anchorOrSymbol) return null;
  const rawSym = typeof anchorOrSymbol === 'string' ? anchorOrSymbol : anchorOrSymbol.voqs?.symbol;
  if (rawSym) {
    const nfd = normalize(rawSym.trim());
    if (nfd.startsWith('F')) {
      const hasTildeBelow = nfd.includes('\u0330');
      const hasDotBelow = nfd.includes('\u0323');
      if (hasTildeBelow && hasDotBelow) return FALSETTO_SPECS.whispery_creaky_falsetto;
      if (hasTildeBelow) return FALSETTO_SPECS.creaky_falsetto;
      if (hasDotBelow) return FALSETTO_SPECS.whispery_falsetto;
      return FALSETTO_SPECS.falsetto;
    }
    return null;
  }
  if (typeof anchorOrSymbol !== 'string' && anchorOrSymbol.regime === 'falsetto') {
    return FALSETTO_SPECS.falsetto;
  }
  return null;
}

export function resolveCreakyRegisterSpec(
  anchorOrSymbol: Pick<PhonationAnchor, 'regime' | 'voqs'> | string | undefined,
): CreakyRegisterSpec | null {
  if (!anchorOrSymbol) return null;
  const rawSym = typeof anchorOrSymbol === 'string' ? anchorOrSymbol : anchorOrSymbol.voqs?.symbol;
  if (rawSym) {
    const nfd = normalize(rawSym.trim());
    if (nfd === 'C' || nfd === 'C!') return CREAK_SPEC;
    const hasTildeBelow = nfd.includes('\u0330');
    const hasDotBelow = nfd.includes('\u0323');
    if (hasTildeBelow && nfd.startsWith('F')) {
      return hasDotBelow ? WHISPERY_CREAKY_FALSETTO_SPEC : CREAKY_FALSETTO_SPEC;
    }
    if (hasTildeBelow && nfd.startsWith('V')) {
      return hasDotBelow ? WHISPERY_CREAKY_SPEC : CREAKY_VOICE_SPEC;
    }
    return null;
  }
  if (typeof anchorOrSymbol !== 'string' && anchorOrSymbol.regime === 'creaky') {
    return CREAKY_VOICE_SPEC;
  }
  return null;
}

/**
 * Calibrated 14-dim M33 source vector for segment-level IPA creaky diacritic `◌̰` (e.g. `[a̰]`),
 * matching VoiceMixer `creaky` (V̰) with default `creak_irregularity = 0.30` shimmer floor (10.5%).
 */
export function resolveDiacriticCreakyM33Source14(): ResolvedVoqsM33Source {
  const base = voqsProfile('V̰')?.m33_source14
    ?? [780, 0.03, 0.028, 0.004, 1.58, 0.84, 10.0, 0.38, 0.24, 0.01, 0.0, -0.25, 1.5, 0.0];
  const source14 = [...base];
  source14[12] = Math.max(source14[12], CREAKY_VOICE_SPEC.shimmerFloorPct);
  return {
    source14: source14.map((v) => Math.round(v * 10000) / 10000),
    hyDeltaCm: 0,
    isVoicelessTarget: false,
  };
}

/**
 * Calibrated 14-dim M33 source vector for segment-level IPA breathy diacritic `◌̤` (e.g. `[a̤]`, `[ba̤]`),
 * matching VoiceMixer `breathy` (V̤) directly.
 */
export function resolveDiacriticBreathyM33Source14(): ResolvedVoqsM33Source {
  const base = voqsProfile('V̤')?.m33_source14
    ?? [1130, 0.075, 0.054, 0.075, 1.49, 0.42, 7.4, 0.0, -0.04, 0.05, 0.52, 0.03, 1.1, 0.0];
  return {
    source14: base.map((v) => Math.round(v * 10000) / 10000),
    hyDeltaCm: 0,
    isVoicelessTarget: false,
  };
}

const VOQS_FULL_DEGREE_BLEND = 0.70;

/**
 * Resolve native 14-dim M33 phonation vector [PR(Pa), XB, XT, CA, LAG, RA, FL, DP, SKEW, REG, ASP_G, ASP_TILT, SHIM, LH]
 * and optional coupled hyoid-height delta for any timeline PhonationAnchor (including degree blends 1/2/3 and L̝/L̞).
 */
export function resolveAnchorM33Source14(
  anchor: Pick<PhonationAnchor, 'regime' | 'blend' | 'voqs' | 'larynx_height_cm'> | undefined,
): ResolvedVoqsM33Source | null {
  if (!anchor) return null;
  const sym = anchor.voqs?.symbol ? voqsProfile(anchor.voqs.symbol)?.symbol : undefined;
  const profile = (sym ? voqsProfile(sym) : undefined) ?? voqsProfile(legacyVoqs[anchor.regime]);
  const target14 = profile?.m33_source14;
  if (!target14 || target14.length !== 14) return null;

  const blend = Math.max(0, Math.min(1, Number.isFinite(anchor.blend) ? anchor.blend : 1));
  const isModalOnly = profile.symbol === 'V' && !(anchor.larynx_height_cm !== undefined && Math.abs(anchor.larynx_height_cm) > 1e-4);
  if (isModalOnly) return null;

  const creakSpec = resolveCreakyRegisterSpec(profile.symbol);
  const falsettoSpec = resolveFalsettoRegisterSpec(profile.symbol);
  const effectiveTarget14 = creakSpec
    ? target14.map((val, i) => (i === 12 ? Math.max(val, creakSpec.shimmerFloorPct) : val))
    : target14;

  // Falsetto family (F, F̣, F̰, F̰̣) reaches full VoiceMixer timbre at default degree 2 (blend=0.70),
  // matching its F0 register lift while keeping degree 1 (0.35 -> 50%) as a lighter step.
  const effectiveBlend = falsettoSpec ? Math.min(1, blend / VOQS_FULL_DEGREE_BLEND) : blend;
  const isHeightOnly = profile.group === 'height';
  const source14 = effectiveTarget14.map((val, i) =>
    isHeightOnly ? val : MODAL_M33_SOURCE14[i] + (val - MODAL_M33_SOURCE14[i]) * effectiveBlend,
  );

  let hyDeltaCm = 0;
  if (anchor.larynx_height_cm !== undefined && Number.isFinite(anchor.larynx_height_cm) && Math.abs(anchor.larynx_height_cm) > 1e-4) {
    const lh = Math.max(-1, Math.min(1, anchor.larynx_height_cm));
    source14[13] = lh;
    const heightProf = voqsProfile(lh > 0 ? 'L̝' : 'L̞');
    const nominalLh = heightProf?.m33_source14?.[13] ?? (lh > 0 ? 0.85 : -0.85);
    const nominalHy = heightProf?.hy_delta_cm ?? (lh > 0 ? 0.25 : -0.25);
    hyDeltaCm = Math.max(-0.9, Math.min(0.9, (lh / (Math.abs(nominalLh) > 1e-3 ? Math.abs(nominalLh) : 0.85)) * Math.abs(nominalHy)));
  } else if (profile.hy_delta_cm !== undefined) {
    hyDeltaCm = profile.hy_delta_cm * blend;
  }

  // Only pure voiceless targets (W / V̥ with RA <= 0) deactivate voicing on all non-rest speech frames;
  // whispery voice (Ṿ, RA=0.16) remains voiced on vowels while leaving voiceless obstruents untouched.
  const isVoicelessTarget = target14[5] <= 0.0 && profile.legacy === 'whisper';
  if (isVoicelessTarget && blend >= 0.35) {
    // Eliminate modal voicing leakage on pure whisper / voiceless spans (including default degree 2 `{W ... W}`)
    source14[5] = target14[5];
  }

  return {
    source14: source14.map((v) => Math.round(v * 10000) / 10000),
    hyDeltaCm: Math.round(hyDeltaCm * 10000) / 10000,
    isVoicelessTarget,
  };
}
