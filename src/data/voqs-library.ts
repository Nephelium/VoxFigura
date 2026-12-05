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
  m33_source14: [480, 0.175, 0.175, 0.125, 1.22, -0.06, 0, 0, 0, 0, 0.08, -0.16, 0, 0],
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
        pr_pa: 480,
        xb_cm: 0.175,
        xt_cm: 0.175,
        ca_cm2: 0.125,
        lag_rad: 1.22,
        ra: 0,
        ps: 0.0,
        fl: 0,
        shim: 0,
      },
      m33_source14: [480, 0.175, 0.175, 0.125, 1.22, -0.06, 0, 0, 0, 0, 0.08, -0.16, 0, 0],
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

  const isHeightOnly = profile.group === 'height';
  const source14 = target14.map((val, i) =>
    isHeightOnly ? val : MODAL_M33_SOURCE14[i] + (val - MODAL_M33_SOURCE14[i]) * blend,
  );

  let hyDeltaCm = 0;
  if (anchor.larynx_height_cm !== undefined && Number.isFinite(anchor.larynx_height_cm) && Math.abs(anchor.larynx_height_cm) > 1e-4) {
    const lh = Math.max(-1, Math.min(1, anchor.larynx_height_cm));
    source14[13] = lh;
    const heightProf = voqsProfile(lh > 0 ? 'L̝' : 'L̞');
    const nominalLh = heightProf?.m33_source14?.[13] ?? (lh > 0 ? 0.78 : -0.75);
    const nominalHy = heightProf?.hy_delta_cm ?? (lh > 0 ? 0.65 : -0.65);
    hyDeltaCm = Math.max(-0.9, Math.min(0.9, (lh / (Math.abs(nominalLh) > 1e-3 ? Math.abs(nominalLh) : 0.75)) * Math.abs(nominalHy)));
  } else if (profile.hy_delta_cm !== undefined) {
    hyDeltaCm = profile.hy_delta_cm * blend;
  }

  // Only pure voiceless targets (W / V̥ with RA <= 0) deactivate voicing on all non-rest speech frames;
  // whispery voice (Ṿ, RA=0.062) remains voiced on vowels while leaving voiceless obstruents untouched.
  const isVoicelessTarget = target14[5] <= 0.0 && profile.legacy === 'whisper';
  if (isVoicelessTarget && blend >= 0.999) {
    source14[5] = target14[5];
  }

  return {
    source14: source14.map((v) => Math.round(v * 10000) / 10000),
    hyDeltaCm: Math.round(hyDeltaCm * 10000) / 10000,
    isVoicelessTarget,
  };
}
