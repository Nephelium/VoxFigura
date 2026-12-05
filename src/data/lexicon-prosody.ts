import {
  PRESSURE_LIMIT_PA,
  isValidF0Hz,
  validateGlottisM27,
  type GlottisM27Params,
  type PhonationAnchor,
  type PhonationRegime,
} from '@vocalcut/core';
import type { TractPoseExtras } from './ptb-ipa-presets';

export interface SavedPhonePose {
  ipa: string;
  params19: number[];
  extras?: Partial<TractPoseExtras>;
  /** True only when the user explicitly authored/edited this phoneme's pose. */
  authored?: boolean;
}

export interface SavedF0Point {
  /** Normalized progress within the syllable or entry in [0, 1]. */
  u: number;
  /** Positive finite pitch in Hz. */
  hz: number;
}

export interface SavedPressurePoint {
  u: number;
  pressure_pa: number;
}

export interface SavedPhonationPoint {
  /** Normalized progress in [0, 1]. */
  u: number;
  regime: PhonationRegime;
  blend: number;
  larynxHeightCm?: number;
  voqs?: PhonationAnchor['voqs'];
  glottis?: GlottisM27Params;
}

export interface SavedSyllableProsody {
  text: string;
  ipa: string;
  ipaPhones: string[];
  toneLevels?: string;
  stress?: 0 | 1 | 2;
  /** Reference duration of this syllable at medium speech rate (ms). */
  durationMs: number;
  /** Pause immediately after this syllable inside a multi-syllable entry (ms). */
  pauseAfterMs?: number;
  /** Normalized per-phoneme duration ratios summing to 1.0. */
  segmentRatios?: number[];
  segmentPoses?: SavedPhonePose[];
  /** Relative F0 contour sampled across [0, 1] of this syllable. */
  f0Contour?: SavedF0Point[];
  /** Speaker reference F0 (Hz) when the contour was captured. */
  f0RefHz?: number;
  /** Optional authored lung-pressure envelope (Pa). */
  pressure?: SavedPressurePoint[];
  /** Optional explicit VoQS / phonation anchors inside this syllable. */
  phonation?: SavedPhonationPoint[];
}

export interface SavedEntryProsody {
  version: 1;
  poseSetId?: string;
  /** Total duration of the captured entry at medium rate (ms). */
  totalDurationMs: number;
  syllables: SavedSyllableProsody[];
  /** Continuous entry-wide F0 contour across [0, totalDurationMs]. */
  f0Contour?: SavedF0Point[];
  /** Speaker reference F0 (Hz) when the entry contour was captured. */
  f0RefHz?: number;
}

const VALID_REGIMES = new Set<PhonationRegime>([
  'pressed',
  'modal',
  'breathy',
  'whisper',
  'creaky',
  'falsetto',
]);

export function sanitizeF0Contour(points: unknown): SavedF0Point[] | undefined {
  if (!Array.isArray(points) || points.length < 2) return undefined;
  const out: SavedF0Point[] = [];
  for (const raw of points) {
    if (!raw || typeof raw !== 'object') return undefined;
    const pt = raw as Partial<SavedF0Point>;
    if (
      typeof pt.u !== 'number' ||
      !Number.isFinite(pt.u) ||
      pt.u < 0 ||
      pt.u > 1 ||
      typeof pt.hz !== 'number' ||
      !isValidF0Hz(pt.hz)
    ) {
      return undefined;
    }
    out.push({ u: Number(pt.u.toFixed(4)), hz: Number(pt.hz.toFixed(2)) });
  }
  out.sort((a, b) => a.u - b.u);
  return out;
}

export function sanitizePressureEnvelope(points: unknown): SavedPressurePoint[] | undefined {
  if (!Array.isArray(points) || points.length < 2) return undefined;
  const out: SavedPressurePoint[] = [];
  for (const raw of points) {
    if (!raw || typeof raw !== 'object') return undefined;
    const pt = raw as Partial<SavedPressurePoint>;
    if (
      typeof pt.u !== 'number' ||
      !Number.isFinite(pt.u) ||
      pt.u < 0 ||
      pt.u > 1 ||
      typeof pt.pressure_pa !== 'number' ||
      !Number.isFinite(pt.pressure_pa) ||
      pt.pressure_pa < PRESSURE_LIMIT_PA.min ||
      pt.pressure_pa > PRESSURE_LIMIT_PA.max
    ) {
      return undefined;
    }
    out.push({ u: Number(pt.u.toFixed(4)), pressure_pa: Math.round(pt.pressure_pa) });
  }
  out.sort((a, b) => a.u - b.u);
  return out;
}

export function sanitizePhonationPoints(points: unknown): SavedPhonationPoint[] | undefined {
  if (!Array.isArray(points) || points.length === 0) return undefined;
  const out: SavedPhonationPoint[] = [];
  for (const raw of points) {
    if (!raw || typeof raw !== 'object') return undefined;
    const pt = raw as Partial<SavedPhonationPoint>;
    if (
      typeof pt.u !== 'number' ||
      !Number.isFinite(pt.u) ||
      pt.u < 0 ||
      pt.u > 1 ||
      typeof pt.regime !== 'string' ||
      !VALID_REGIMES.has(pt.regime as PhonationRegime) ||
      typeof pt.blend !== 'number' ||
      !Number.isFinite(pt.blend) ||
      pt.blend < 0 ||
      pt.blend > 1
    ) {
      return undefined;
    }
    if (pt.larynxHeightCm !== undefined) {
      if (typeof pt.larynxHeightCm !== 'number' || !Number.isFinite(pt.larynxHeightCm) || pt.larynxHeightCm < -1 || pt.larynxHeightCm > 1) {
        return undefined;
      }
    }
    if (pt.glottis !== undefined) {
      if (!pt.glottis || typeof pt.glottis !== 'object' || !validateGlottisM27(pt.glottis).ok) {
        return undefined;
      }
    }
    out.push({
      u: Number(pt.u.toFixed(4)),
      regime: pt.regime as PhonationRegime,
      blend: Number(pt.blend.toFixed(4)),
      ...(typeof pt.larynxHeightCm === 'number'
        ? { larynxHeightCm: Number(pt.larynxHeightCm.toFixed(4)) }
        : {}),
      ...(pt.voqs && typeof pt.voqs === 'object' && typeof pt.voqs.symbol === 'string'
        ? { voqs: { ...pt.voqs } }
        : {}),
      ...(pt.glottis && typeof pt.glottis === 'object' ? { glottis: { ...pt.glottis } } : {}),
    });
  }
  out.sort((a, b) => a.u - b.u);
  return out;
}

export function sanitizeSavedPhonePoses(poses: unknown): SavedPhonePose[] | undefined {
  if (!Array.isArray(poses) || poses.length === 0) return undefined;
  const out: SavedPhonePose[] = [];
  for (const raw of poses) {
    if (!raw || typeof raw !== 'object') return undefined;
    const pose = raw as Partial<SavedPhonePose>;
    if (
      typeof pose.ipa !== 'string' ||
      !pose.ipa.trim() ||
      !Array.isArray(pose.params19) ||
      pose.params19.length !== 19 ||
      !pose.params19.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      return undefined;
    }
    out.push({
      ipa: pose.ipa,
      params19: [...pose.params19],
      ...(pose.extras && typeof pose.extras === 'object' ? { extras: { ...pose.extras } } : {}),
      ...(pose.authored === true ? { authored: true } : {}),
    });
  }
  return out;
}

export function sanitizeSavedSyllableProsody(raw: unknown): SavedSyllableProsody | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const item = raw as Partial<SavedSyllableProsody>;
  if (
    typeof item.text !== 'string' ||
    typeof item.ipa !== 'string' ||
    !Array.isArray(item.ipaPhones) ||
    item.ipaPhones.length === 0 ||
    !item.ipaPhones.every((p) => typeof p === 'string' && p.trim().length > 0) ||
    typeof item.durationMs !== 'number' ||
    !Number.isFinite(item.durationMs) ||
    item.durationMs < 1 ||
    item.durationMs > 600_000
  ) {
    return undefined;
  }
  const ratios =
    Array.isArray(item.segmentRatios) &&
    item.segmentRatios.length === item.ipaPhones.length &&
    item.segmentRatios.every((r) => typeof r === 'number' && Number.isFinite(r) && r > 0)
      ? item.segmentRatios.map((r) => Number(r.toFixed(4)))
      : undefined;
  const poses = sanitizeSavedPhonePoses(item.segmentPoses);
  const f0Contour = sanitizeF0Contour(item.f0Contour);
  const pressure = sanitizePressureEnvelope(item.pressure);
  const phonation = sanitizePhonationPoints(item.phonation);
  return {
    text: item.text,
    ipa: item.ipa,
    ipaPhones: [...item.ipaPhones],
    ...(typeof item.toneLevels === 'string' && item.toneLevels ? { toneLevels: item.toneLevels } : {}),
    ...(item.stress === 0 || item.stress === 1 || item.stress === 2 ? { stress: item.stress } : {}),
    durationMs: Math.round(item.durationMs),
    ...(typeof item.pauseAfterMs === 'number' && Number.isFinite(item.pauseAfterMs) && item.pauseAfterMs >= 0
      ? { pauseAfterMs: Math.round(item.pauseAfterMs) }
      : {}),
    ...(ratios ? { segmentRatios: ratios } : {}),
    ...(poses && poses.length === item.ipaPhones.length ? { segmentPoses: poses } : {}),
    ...(f0Contour ? { f0Contour } : {}),
    ...(typeof item.f0RefHz === 'number' && isValidF0Hz(item.f0RefHz) ? { f0RefHz: Number(item.f0RefHz.toFixed(2)) } : {}),
    ...(pressure ? { pressure } : {}),
    ...(phonation ? { phonation } : {}),
  };
}

export function sanitizeSavedEntryProsody(raw: unknown): SavedEntryProsody | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const item = raw as Partial<SavedEntryProsody>;
  if (
    item.version !== 1 ||
    !Array.isArray(item.syllables) ||
    item.syllables.length === 0 ||
    typeof item.totalDurationMs !== 'number' ||
    !Number.isFinite(item.totalDurationMs) ||
    item.totalDurationMs < 1 ||
    item.totalDurationMs > 600_000
  ) {
    return undefined;
  }
  const syllables: SavedSyllableProsody[] = [];
  for (const s of item.syllables) {
    const clean = sanitizeSavedSyllableProsody(s);
    if (!clean) return undefined;
    syllables.push(clean);
  }
  const f0Contour = sanitizeF0Contour(item.f0Contour);
  return {
    version: 1,
    ...(typeof item.poseSetId === 'string' && item.poseSetId ? { poseSetId: item.poseSetId } : {}),
    totalDurationMs: Math.round(item.totalDurationMs),
    syllables,
    ...(f0Contour ? { f0Contour } : {}),
    ...(typeof item.f0RefHz === 'number' && isValidF0Hz(item.f0RefHz) ? { f0RefHz: Number(item.f0RefHz.toFixed(2)) } : {}),
  };
}

/**
 * Scale a saved F0 contour from its capture reference pitch (`savedRefHz`) to a new speaker
 * reference pitch (`targetRefHz`) while keeping log-frequency pitch trend identical.
 */
export function scaleContourForReferenceF0(
  contour: readonly SavedF0Point[],
  savedRefHz: number | undefined,
  targetRefHz: number,
): SavedF0Point[] {
  const ratio =
    typeof savedRefHz === 'number' && isValidF0Hz(savedRefHz) && isValidF0Hz(targetRefHz)
      ? targetRefHz / savedRefHz
      : 1;
  if (Math.abs(ratio - 1) <= 1e-3) {
    return contour.map((pt) => ({ u: pt.u, hz: pt.hz }));
  }
  return contour.map((pt) => ({
    u: pt.u,
    hz: Number((pt.hz * ratio).toFixed(2)),
  }));
}

export function hasSavedProsodyState(
  entry?: {
    f0Contour?: readonly SavedF0Point[];
    segmentRatios?: readonly number[];
    preferredDurationMs?: number;
    entryProsody?: SavedEntryProsody;
    prosody?: SavedEntryProsody;
    phonation?: readonly SavedPhonationPoint[];
    pressure?: readonly SavedPressurePoint[];
    segmentPoses?: readonly SavedPhonePose[];
  } | null,
): boolean {
  if (!entry) return false;
  return Boolean(
    entry.prosody?.syllables.length ||
      entry.entryProsody?.syllables.length ||
      (entry.f0Contour && entry.f0Contour.length >= 2) ||
      (entry.segmentRatios && entry.segmentRatios.length > 0) ||
      typeof entry.preferredDurationMs === 'number' ||
      (entry.phonation && entry.phonation.length > 0) ||
      (entry.pressure && entry.pressure.length > 0) ||
      entry.segmentPoses?.some((p) => p.authored === true),
  );
}
