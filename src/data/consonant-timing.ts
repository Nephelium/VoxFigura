import {
  assertInRange,
  msToSamples,
  samplesToMs,
  type Clip,
  type F0PinSegment,
  type PhonationAnchor,
  type Result,
  type SegmentAnchor,
  type StopTiming,
} from '@vocalcut/core';
import { normalizedPhone, phoneTraits } from './ipa-segments';
import {
  computeEqualDurationSuprasegmentalFactor,
  isExplicitlyLengthenedSegment,
} from './suprasegmental-prosody';
import {
  mapPiecewiseTime,
  releasedStopMinDurationMs,
  speechStopTiming,
  type PiecewiseTimePoint,
  type SyllableSourceKind,
} from './speech-timing';

export type ConsonantFloorMode = 'off' | 'min_ms' | 'min_ratio';
export type EqualSyllableDurationMode = 'auto' | 'on' | 'off';

export interface ConsonantFloorConfig {
  mode: ConsonantFloorMode;
  /** Minimum duration in ms when `mode === 'min_ms'` (`15..250 ms`). */
  minMs: number;
  /** Minimum share of syllable duration in percent when `mode === 'min_ratio'` (`5..65 %`). */
  minRatioPct: number;
}

export interface EqualSyllableDurationConfig {
  enabled: boolean;
  /** Base duration per syllable at 1.0× speech rate in ms (`80..1000 ms`), scaled by `1 / speechRate`. */
  baseMs: number;
  /**
   * Optional tri-state mode:
   *  - `'auto'`: applies tone-class-aware equal duration ONLY to untrained/rule syllables (neural syllables keep model rhythm)
   *  - `'on'`: applies tone-class-aware equal duration to all syllables
   *  - `'off'`: disabled
   * Defaults to `enabled ? 'on' : 'off'`.
   */
  mode?: EqualSyllableDurationMode;
}

export interface AspirationGuardConfig {
  enabled: boolean;
}

export const CONSONANT_FLOOR_MS_RANGE = {
  min: 15,
  max: 250,
  default: 65,
  step: 5,
  unit: 'ms',
} as const;

export const CONSONANT_FLOOR_RATIO_PCT_RANGE = {
  min: 5,
  max: 65,
  default: 25,
  step: 5,
  unit: '%',
} as const;

export const EQUAL_SYLLABLE_BASE_MS_RANGE = {
  min: 80,
  max: 1000,
  default: 250,
  step: 10,
  unit: 'ms',
} as const;

/** Hard safety cap so ratio-based floors on very long notes never violate `StopTiming.aspiration_ms <= 1000`. */
export const MAX_CONSONANT_FLOOR_MS = 1000;

/**
 * Syllables longer than this duration (ms) or with at least `LONG_SYLLABLE_PHONE_THRESHOLD` non-rest phones
 * (e.g. polysyllabic compound words or long sustained notes) bypass `min_ratio` percentage floors and fall back
 * to the absolute minimum duration (`minMs`) so single fricatives/aspirates never bloat to 400–800 ms.
 */
export const LONG_SYLLABLE_RATIO_THRESHOLD_MS = 500;
export const LONG_SYLLABLE_PHONE_THRESHOLD = 6;

export function isLongSyllableForConsonantRatio(spanMs: number, phoneCount?: number): boolean {
  if (Number.isFinite(spanMs) && spanMs > LONG_SYLLABLE_RATIO_THRESHOLD_MS) return true;
  if (typeof phoneCount === 'number' && Number.isFinite(phoneCount) && phoneCount >= LONG_SYLLABLE_PHONE_THRESHOLD) {
    return true;
  }
  return false;
}

export const DEFAULT_CONSONANT_FLOOR: Readonly<ConsonantFloorConfig> = {
  mode: 'off',
  minMs: CONSONANT_FLOOR_MS_RANGE.default,
  minRatioPct: CONSONANT_FLOOR_RATIO_PCT_RANGE.default,
};

export const DEFAULT_EQUAL_SYLLABLE_DURATION: Readonly<EqualSyllableDurationConfig> = {
  enabled: false,
  baseMs: EQUAL_SYLLABLE_BASE_MS_RANGE.default,
};

export const CONSONANT_FLOOR_MODE_OPTIONS: ReadonlyArray<{
  value: ConsonantFloorMode;
  label: string;
  badge?: string;
}> = [
  { value: 'off', label: '送气音/擦音设置 · 关', badge: '默认' },
  { value: 'min_ms', label: '送气音/擦音设置 · ms', badge: '最小时长' },
  { value: 'min_ratio', label: '送气音/擦音设置 · %', badge: '最小比例' },
];

export function isConsonantFloorMode(value: unknown): value is ConsonantFloorMode {
  return value === 'off' || value === 'min_ms' || value === 'min_ratio';
}

export function validateConsonantFloorMs(value: number): Result<number> {
  return assertInRange(
    'consonant_floor_ms',
    value,
    CONSONANT_FLOOR_MS_RANGE.min,
    CONSONANT_FLOOR_MS_RANGE.max,
    CONSONANT_FLOOR_MS_RANGE.unit,
    `送气音与擦音最小时长须在 ${CONSONANT_FLOOR_MS_RANGE.min}–${CONSONANT_FLOOR_MS_RANGE.max} ms 之间`,
  );
}

export function validateConsonantFloorRatioPct(value: number): Result<number> {
  return assertInRange(
    'consonant_floor_ratio_pct',
    value,
    CONSONANT_FLOOR_RATIO_PCT_RANGE.min,
    CONSONANT_FLOOR_RATIO_PCT_RANGE.max,
    CONSONANT_FLOOR_RATIO_PCT_RANGE.unit,
    `送气音与擦音最小比例须在 ${CONSONANT_FLOOR_RATIO_PCT_RANGE.min}–${CONSONANT_FLOOR_RATIO_PCT_RANGE.max}% 之间`,
  );
}

export function validateEqualSyllableBaseMs(value: number): Result<number> {
  return assertInRange(
    'equal_syllable_base_ms',
    value,
    EQUAL_SYLLABLE_BASE_MS_RANGE.min,
    EQUAL_SYLLABLE_BASE_MS_RANGE.max,
    EQUAL_SYLLABLE_BASE_MS_RANGE.unit,
    `等时长基准字长须在 ${EQUAL_SYLLABLE_BASE_MS_RANGE.min}–${EQUAL_SYLLABLE_BASE_MS_RANGE.max} ms 之间`,
  );
}

export function normalizeConsonantFloorConfig(raw?: Partial<ConsonantFloorConfig> | null): ConsonantFloorConfig {
  const mode: ConsonantFloorMode = isConsonantFloorMode(raw?.mode) ? raw!.mode : DEFAULT_CONSONANT_FLOOR.mode;
  const minMs =
    typeof raw?.minMs === 'number' &&
    Number.isFinite(raw.minMs) &&
    raw.minMs >= CONSONANT_FLOOR_MS_RANGE.min &&
    raw.minMs <= CONSONANT_FLOOR_MS_RANGE.max
      ? Math.round(raw.minMs)
      : DEFAULT_CONSONANT_FLOOR.minMs;
  const minRatioPct =
    typeof raw?.minRatioPct === 'number' &&
    Number.isFinite(raw.minRatioPct) &&
    raw.minRatioPct >= CONSONANT_FLOOR_RATIO_PCT_RANGE.min &&
    raw.minRatioPct <= CONSONANT_FLOOR_RATIO_PCT_RANGE.max
      ? Math.round(raw.minRatioPct)
      : DEFAULT_CONSONANT_FLOOR.minRatioPct;
  return { mode, minMs, minRatioPct };
}

/**
 * Match all IPA aspirated consonants (`ʰ`/`ʱ`, including aspirated stops and aspirated affricates)
 * and IPA fricatives (excluding silence, apical vowels `ɿ/ʅ`, and lowered approximants like `β̞/ð̞/ɣ̞`).
 */
export function isAspiratedOrFricativePhone(ipa: string): boolean {
  const trimmed = ipa.trim();
  if (!trimmed || trimmed === 'sil') return false;
  const traits = phoneTraits(trimmed);
  if (traits.aspirated && (traits.stop || traits.affricate || traits.fricative)) return true;
  return traits.fricative && !normalizedPhone(trimmed).includes('\u031e');
}

export function isAspiratedOrFricativeSegment(seg: Pick<SegmentAnchor, 'ipa' | 'role'>): boolean {
  if (seg.role === 'rest') return false;
  if (seg.role === 'aspiration') return true;
  return isAspiratedOrFricativePhone(seg.ipa);
}

const GUARD_SIBILANTS = 'szʃʒʂʐɕʑ';

/**
 * Match ONLY aspirated stops, aspirated affricates, and aspirated oral fricatives (`ʰ`/`ʱ`/`ʰʰ`),
 * strictly excluding unaspirated fricatives (`v/z/ʑ/f/s/...`), glottals (`h/ɦ/ʔ`), and lowered approximants.
 */
export function isAspiratedGuardPhone(ipa: string): boolean {
  const trimmed = ipa.trim();
  if (!trimmed || trimmed === 'sil') return false;
  const traits = phoneTraits(trimmed);
  if (!traits.aspirated) return false;
  const first = traits.base[0] ?? '';
  if (first === 'h' || first === 'ɦ' || first === 'ʔ') return false;
  if (traits.stop || traits.affricate) return true;
  return traits.fricative && !normalizedPhone(trimmed).includes('\u031e');
}

export function isAspiratedGuardSegment(seg: Pick<SegmentAnchor, 'ipa' | 'role'>): boolean {
  if (seg.role === 'rest') return false;
  if (seg.role === 'aspiration') return true;
  return isAspiratedGuardPhone(seg.ipa);
}

export interface AspirationGuardParams {
  targetMs: number;
  ratio: number;
  hardFloorMs: number;
}

/**
 * Compute speech-rate-coupled dual-constraint parameters `(A_eff, R, H)` for an aspirated segment:
 *  - Voiceless aspirated stop (`pʰ/tʰ/kʰ`): 70 ms / 0.35 / 45 ms (`ʰʰ`: 105 / 0.48 / 60)
 *  - Voiced/murmured aspirated stop (`bʱ/dʱ/ɡʱ`): 80 ms / 0.40 / 45 ms (`ʱʱ`: 120 / 0.50 / 60)
 *  - Aspirated affricate (`tsʰ/tɕʰ/tʂʰ`): 90 ms / 0.45 / 45 ms (`ʰʰ`: 135 / 0.55 / 60)
 *  - Aspirated oral fricative (`sʰ/ɕʰ/ʂʰ` vs `fʰ/xʰ`): 95/85 ms, 0.45/0.42, 70/65 ms (`ʰʰ`: 135 / 0.55 / 85)
 */
export function computeAspirationGuardParams(ipa: string, rateScale = 1): AspirationGuardParams {
  const safeRate = Number.isFinite(rateScale) && rateScale > 0 ? rateScale : 1;
  const rateMul = Math.max(0.85, Math.min(1.25, Math.sqrt(safeRate)));
  const traits = phoneTraits(ipa);
  const isDouble = traits.aspirationLevel >= 2;
  const isMurmured = traits.voiced || ipa.includes('ʱ');
  const first = traits.base[0] ?? '';

  let baseTargetMs: number;
  let ratio: number;
  let hardFloorMs: number;

  if (traits.affricate) {
    baseTargetMs = isDouble ? 135 : 98;
    ratio = isDouble ? 0.55 : 0.45;
    hardFloorMs = isDouble ? 60 : 45;
  } else if (traits.fricative && !traits.stop) {
    const isSibilant = !!first && GUARD_SIBILANTS.includes(first);
    baseTargetMs = isDouble ? 135 : isSibilant ? 95 : 85;
    ratio = isDouble ? 0.55 : isSibilant ? 0.45 : 0.42;
    hardFloorMs = isDouble ? 85 : isSibilant ? 70 : 65;
  } else if (isMurmured) {
    baseTargetMs = isDouble ? 120 : 84;
    ratio = isDouble ? 0.50 : 0.40;
    hardFloorMs = isDouble ? 60 : 45;
  } else {
    baseTargetMs = isDouble ? 105 : 78;
    ratio = isDouble ? 0.48 : 0.35;
    hardFloorMs = isDouble ? 60 : 45;
  }

  return {
    targetMs: Math.min(MAX_CONSONANT_FLOOR_MS, Math.round(baseTargetMs * rateMul)),
    ratio,
    hardFloorMs,
  };
}

export function resolveEqualDurationMode(cfg?: EqualSyllableDurationConfig | null): EqualSyllableDurationMode {
  if (!cfg) return 'off';
  if (cfg.mode === 'auto' || cfg.mode === 'on' || cfg.mode === 'off') return cfg.mode;
  return cfg.enabled ? 'on' : 'off';
}

/**
 * Compute the requested consonant floor duration (ms) for a syllable span; returns `0` when disabled.
 * In `min_ratio` mode, long syllables (`spanMs > 500 ms` or `phoneCount >= 6`) fall back to the
 * absolute minimum duration (`minMs`) instead of scaling proportionally with the entire word/note.
 */
export function computeConsonantFloorTargetMs(
  config: ConsonantFloorConfig | undefined,
  spanMs: number,
  phoneCount?: number,
): number {
  if (!config || config.mode === 'off') return 0;
  if (config.mode === 'min_ms') {
    if (!Number.isFinite(config.minMs) || config.minMs <= 0) return 0;
    return Math.min(MAX_CONSONANT_FLOOR_MS, Math.round(config.minMs));
  }
  if (config.mode === 'min_ratio') {
    if (!Number.isFinite(config.minRatioPct) || config.minRatioPct <= 0 || !Number.isFinite(spanMs) || spanMs <= 0) {
      return 0;
    }
    if (isLongSyllableForConsonantRatio(spanMs, phoneCount)) {
      const fallbackMs =
        Number.isFinite(config.minMs) && config.minMs > 0
          ? config.minMs
          : CONSONANT_FLOOR_MS_RANGE.default;
      return Math.min(MAX_CONSONANT_FLOOR_MS, Math.round(fallbackMs));
    }
    return Math.min(MAX_CONSONANT_FLOOR_MS, Math.ceil(spanMs * (config.minRatioPct / 100)));
  }
  return 0;
}

export function isConsonantFloorActive(config?: ConsonantFloorConfig | null): boolean {
  return Boolean(config && config.mode !== 'off');
}

export interface SpeechTimingSkeleton {
  clipId: string;
  structureKey: string;
  baseRate: number;
  leadingGapSmp: number;
  trailingGapSmp: number;
  syllables: Array<{
    id: string;
    gapBeforeSmp: number;
    segmentDursSmp: number[];
  }>;
}

export function computeClipStructureKey(clip: Pick<Clip, 'syllable_order' | 'syllables'>): string {
  return clip.syllable_order
    .map((sid) => {
      const syl = clip.syllables[sid];
      if (!syl) return sid;
      const segs = syl.segments.map((seg) => `${seg.id}:${seg.ipa}:${seg.role}`).join(',');
      return `${sid}[${segs}]`;
    })
    .join('|');
}

export function computeClipTimingStamp(clip: Pick<Clip, 'id' | 'start_smp' | 'end_smp' | 'syllable_order' | 'syllables'>): string {
  const syls = clip.syllable_order
    .map((sid) => {
      const syl = clip.syllables[sid];
      if (!syl) return '';
      const segs = syl.segments.map((s) => `${s.start_smp}-${s.end_smp}`).join(',');
      return `${sid}:${syl.start_smp}-${syl.end_smp}(${segs})`;
    })
    .join('|');
  return `${clip.id}#${clip.start_smp}-${clip.end_smp}#${syls}`;
}

export function captureSpeechTimingSkeleton(clip: Clip, baseRate: number): SpeechTimingSkeleton {
  const syllables: SpeechTimingSkeleton['syllables'] = [];
  let prevEnd = clip.start_smp;
  let leadingGapSmp = 0;

  for (let i = 0; i < clip.syllable_order.length; i++) {
    const sid = clip.syllable_order[i];
    const syl = clip.syllables[sid];
    if (!syl || !syl.segments.length) continue;
    const gap = Math.max(0, syl.start_smp - prevEnd);
    if (syllables.length === 0) {
      leadingGapSmp = gap;
    }
    syllables.push({
      id: sid,
      gapBeforeSmp: syllables.length === 0 ? 0 : gap,
      segmentDursSmp: syl.segments.map((seg) => Math.max(1, seg.end_smp - seg.start_smp)),
    });
    prevEnd = syl.end_smp;
  }

  return {
    clipId: clip.id,
    structureKey: computeClipStructureKey(clip),
    baseRate: Number.isFinite(baseRate) && baseRate > 0 ? baseRate : 1,
    leadingGapSmp,
    trailingGapSmp: Math.max(0, clip.end_smp - prevEnd),
    syllables,
  };
}

export function skeletonMatchesClip(skeleton: SpeechTimingSkeleton | null | undefined, clip: Clip): boolean {
  if (!skeleton || skeleton.clipId !== clip.id) return false;
  return skeleton.structureKey === computeClipStructureKey(clip);
}

function segmentBaseFloorSmp(seg: SegmentAnchor): number {
  if (seg.role === 'rest' || seg.ipa === 'sil') return msToSamples(10);
  if (seg.stop_timing || phoneTraits(seg.ipa).stop) return msToSamples(11);
  return msToSamples(15);
}

function rescaleOrRebuildStopTiming(
  seg: SegmentAnchor,
  nextDurMs: number,
  origDurMs: number,
  options?: { unreleased?: boolean; isInitial?: boolean; isCoda?: boolean },
): StopTiming {
  const existing = seg.stop_timing!;
  const safeMs = Math.max(11, Math.round(nextDurMs));
  const isUnreleased = Boolean(options?.unreleased || phoneTraits(seg.ipa).unreleased);
  if (existing.auto_generated && !existing.locked) {
    if (isUnreleased || options?.isCoda || Math.abs(safeMs - Math.round(origDurMs)) >= 1) {
      return speechStopTiming(seg.ipa, safeMs, {
        unreleased: isUnreleased,
        isInitial: options?.isInitial,
        isCoda: options?.isCoda,
      });
    }
  }
  const factor = origDurMs > 0 ? safeMs / origDurMs : 1;
  if (isUnreleased) {
    const closureMs = Math.max(10, Math.min(2999, safeMs - 1));
    const votMs =
      existing.vot_ms < 0
        ? -Math.min(closureMs, Math.max(1, Math.round(-existing.vot_ms * factor)))
        : 1;
    return {
      ...existing,
      closure_ms: closureMs,
      release_ms: 1,
      aspiration_ms: 0,
      vot_ms: votMs,
    };
  }
  const releaseMs = Math.max(1, Math.min(50, safeMs - 10, Math.round(existing.release_ms * factor)));
  const maxAsp = Math.max(0, Math.min(1000, safeMs - 10 - releaseMs));
  const aspirationMs = Math.max(0, Math.min(maxAsp, Math.round(existing.aspiration_ms * factor)));
  const closureMs = Math.max(10, Math.min(2999, safeMs - releaseMs - aspirationMs));
  const votMs =
    existing.vot_ms < 0
      ? -Math.min(closureMs, Math.max(1, Math.round(-existing.vot_ms * factor)))
      : existing.vot_ms === 0
        ? 0
        : Math.min(releaseMs + aspirationMs, Math.max(1, Math.round(existing.vot_ms * factor)));
  return {
    ...existing,
    closure_ms: closureMs,
    release_ms: releaseMs,
    aspiration_ms: aspirationMs,
    vot_ms: votMs,
  };
}

function scaleWidthsToTotal(
  weights: readonly number[],
  floors: readonly number[],
  targetTotal: number,
  nucleusIdx: number,
): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const floorSum = floors.reduce((a, b) => a + b, 0);
  const safeTotal = Math.max(floorSum, targetTotal);
  const weightSum = weights.reduce((a, b) => a + Math.max(1, b), 0) || n;
  const widths = weights.map((w, idx) => Math.max(floors[idx], Math.round((safeTotal * Math.max(1, w)) / weightSum)));

  let diff = safeTotal - widths.reduce((a, b) => a + b, 0);
  let guard = 0;
  while (diff !== 0 && guard++ < 256) {
    if (diff > 0) {
      const targetIdx = nucleusIdx >= 0 && nucleusIdx < n ? nucleusIdx : 0;
      widths[targetIdx] += diff;
      diff = 0;
    } else {
      let bestIdx = -1;
      let bestSlack = 0;
      for (let i = 0; i < n; i++) {
        const slack = widths[i] - floors[i];
        if (slack > bestSlack) {
          bestSlack = slack;
          bestIdx = i;
        }
      }
      if (bestIdx < 0) break;
      const take = Math.min(-diff, bestSlack);
      widths[bestIdx] -= take;
      diff += take;
    }
  }
  return widths;
}

function borrowProportionally(
  widths: number[],
  minAllowed: readonly number[],
  lockedMask: readonly boolean[],
  amountToBorrow: number,
): number {
  let remaining = amountToBorrow;
  if (remaining <= 0) return 0;

  let guard = 0;
  while (remaining > 0 && guard++ < 32) {
    const slacks = widths.map((w, i) => (lockedMask[i] ? 0 : Math.max(0, w - minAllowed[i])));
    const totalSlack = slacks.reduce((a, b) => a + b, 0);
    if (totalSlack <= 0) break;

    if (totalSlack <= remaining) {
      for (let i = 0; i < widths.length; i++) {
        if (slacks[i] > 0) {
          widths[i] -= slacks[i];
          remaining -= slacks[i];
        }
      }
      break;
    }

    let borrowedThisPass = 0;
    for (let i = 0; i < widths.length && remaining > 0; i++) {
      if (slacks[i] <= 0) continue;
      const share = Math.min(slacks[i], remaining, Math.max(1, Math.round((remaining * slacks[i]) / totalSlack)));
      widths[i] -= share;
      remaining -= share;
      borrowedThisPass += share;
    }
    if (borrowedThisPass <= 0) break;
  }
  return remaining;
}

export interface SpeechTimingPolicyOptions {
  consonantFloor?: ConsonantFloorConfig;
  equalDuration?: EqualSyllableDurationConfig;
  /** Built-in dual-constraint aspiration guard (only aspirated stops/affricates/oral fricatives; respects sourceKind & manual edits). */
  aspirationGuard?: boolean | AspirationGuardConfig;
  /** Per-syllable source kind map (`trained_text` receives zero forced aspiration lengthening and skips `auto` equal duration). */
  syllableSourceKinds?: Readonly<Record<string, SyllableSourceKind>>;
  /** Syllable IDs whose timing came from neural Text2Prosody-Lite (skipped by `auto` equal duration). */
  neuralSyllableIds?: ReadonlySet<string> | readonly string[];
  /** True when the clip originates from an imported TextGrid (exempts built-in aspiration guard per AGENTS §3.6). */
  isTextGridImported?: boolean;
  /** Timeline duration scale (`1 / speechRate`). Used to scale `equalDuration.baseMs`. */
  rateScale?: number;
  /** Optional natural-timing skeleton captured prior to constraint application. */
  skeleton?: SpeechTimingSkeleton | null;
  /** Relative scale factor applied to skeleton/clip durations (`targetRateScale / sourceRateScale`). */
  durationFactor?: number;
}

export interface SpeechTimingPolicyResult {
  clip: Clip;
  retimed: {
    phonation_anchors: Record<string, PhonationAnchor>;
    f0_pins: F0PinSegment[];
  };
  /** Effective per-syllable duration (ms) when `equalDuration` is active. */
  effectiveEqualSyllableMs?: number;
}

function isVocoidSegment(seg: Pick<SegmentAnchor, 'ipa' | 'role'>): boolean {
  if (seg.role === 'rest' || seg.role === 'aspiration') return false;
  const t = phoneTraits(seg.ipa);
  return (t.vowel && !t.nonSyllabic) || t.syllabic || seg.role === 'nucleus';
}

function isUnreleasedCodaSegment(
  syl: Pick<Clip['syllables'][string], 'coda_release' | 'segments'>,
  segIndex: number,
): boolean {
  const seg = syl.segments[segIndex];
  if (!seg) return false;
  if (phoneTraits(seg.ipa).unreleased) return true;
  const isLastNonRest =
    segIndex === syl.segments.length - 1 ||
    syl.segments.slice(segIndex + 1).every((s) => s.role === 'rest');
  return isLastNonRest && (syl.coda_release === 'glottal' || syl.coda_release === 'unreleased');
}

function distributeVocoidSoftMins(
  segments: readonly SegmentAnchor[],
  widths: readonly number[],
  baseFloors: readonly number[],
  excludedMask: readonly boolean[],
  aggregateBudgetSmp: number,
): number[] {
  const softMins = [...baseFloors];
  const vocoidIdxs: number[] = [];
  let vocoidWidthSum = 0;
  for (let j = 0; j < segments.length; j++) {
    if (!excludedMask[j] && isVocoidSegment(segments[j])) {
      vocoidIdxs.push(j);
      vocoidWidthSum += Math.max(1, widths[j]);
    }
  }
  if (!vocoidIdxs.length) return softMins;
  const baseVocoidSum = vocoidIdxs.reduce((acc, j) => acc + baseFloors[j], 0);
  if (aggregateBudgetSmp <= baseVocoidSum) return softMins;
  let remaining = aggregateBudgetSmp - baseVocoidSum;
  for (let k = 0; k < vocoidIdxs.length && remaining > 0; k++) {
    const j = vocoidIdxs[k];
    const extra =
      k === vocoidIdxs.length - 1
        ? remaining
        : Math.min(remaining, Math.round(((aggregateBudgetSmp - baseVocoidSum) * Math.max(1, widths[j])) / vocoidWidthSum));
    softMins[j] = baseFloors[j] + extra;
    remaining -= extra;
  }
  return softMins;
}

/**
 * Estimate how many phonological syllables an unspaced token spans so `equalMode === 'on'`
 * (or any active equal-duration rule) never crushes multi-syllable unspaced IPA like
 * `[pʰaɕi]` (2 vocalic nuclei) or `[pʰatʰakʰatɕʰi]` (4 nuclei) or dense 6+ phone clusters
 * like `[stɹɛŋθs]` down to a single 250 ms syllable slot.
 */
function estimateEqualDurationSpanFactor(
  syl: Pick<Clip['syllables'][string], 'segments'>,
  isDirectIpa: boolean,
): number {
  let vocalicGroups = 0;
  let inVocoid = false;
  let nonRestPhones = 0;
  for (const seg of syl.segments) {
    if (seg.role === 'rest' || seg.ipa === 'sil') {
      inVocoid = false;
      continue;
    }
    nonRestPhones++;
    const t = phoneTraits(seg.ipa);
    const vocoid = (t.vowel && !t.nonSyllabic) || t.syllabic;
    if (vocoid) {
      if (!inVocoid) vocalicGroups++;
      inVocoid = true;
    } else {
      inVocoid = false;
    }
  }
  if (vocalicGroups >= 2) {
    return vocalicGroups;
  }
  if (isDirectIpa && nonRestPhones >= 6) {
    return Number(Math.max(1.5, nonRestPhones / 3.5).toFixed(2));
  }
  return 1;
}

/**
 * Apply speech-synthesis timing constraints — tone-class-aware equal syllable duration (scaled by speech rate),
 * built-in aspiration dual-constraint guard, and/or legacy aspirated & fricative consonant floor — to a clip while
 * preserving 48 kHz half-open `[start_smp, end_smp)` invariants, rigid stop floors,
 * inter-syllable pauses, QTA targets, F0 pins, and phonation anchors.
 */
export function applySpeechTimingPolicy(
  clip: Clip,
  controls: {
    phonation_anchors: Record<string, PhonationAnchor>;
    f0_pins: F0PinSegment[];
  },
  options: SpeechTimingPolicyOptions,
): SpeechTimingPolicyResult {
  const nextClip = JSON.parse(JSON.stringify(clip)) as Clip;
  const safeRateScale =
    typeof options.rateScale === 'number' && Number.isFinite(options.rateScale) && options.rateScale > 0
      ? options.rateScale
      : 1;
  const safeFactor =
    typeof options.durationFactor === 'number' && Number.isFinite(options.durationFactor) && options.durationFactor > 0
      ? options.durationFactor
      : 1;
  const floorCfg = normalizeConsonantFloorConfig(options.consonantFloor);
  const floorActive = isConsonantFloorActive(floorCfg);
  const equalMode = resolveEqualDurationMode(options.equalDuration);
  const equalAnyEnabled = equalMode === 'on' || equalMode === 'auto';
  const aspirationGuardEnabled =
    Boolean(
      typeof options.aspirationGuard === 'boolean'
        ? options.aspirationGuard
        : options.aspirationGuard?.enabled,
    ) && !options.isTextGridImported;
  const useSkeleton = skeletonMatchesClip(options.skeleton, nextClip);
  const neuralSet: ReadonlySet<string> =
    options.neuralSyllableIds instanceof Set
      ? options.neuralSyllableIds
      : new Set(options.neuralSyllableIds ?? []);

  const isNoOp =
    !nextClip.syllable_order.length ||
    (!floorActive && !equalAnyEnabled && !aspirationGuardEnabled && !useSkeleton && Math.abs(safeFactor - 1) < 1e-6);

  if (isNoOp) {
    return {
      clip: nextClip,
      retimed: {
        phonation_anchors: JSON.parse(JSON.stringify(controls.phonation_anchors)) as Record<string, PhonationAnchor>,
        f0_pins: JSON.parse(JSON.stringify(controls.f0_pins)) as F0PinSegment[],
      },
    };
  }

  const skeletonById = new Map(
    useSkeleton && options.skeleton ? options.skeleton.syllables.map((s) => [s.id, s]) : [],
  );

  interface SylPlan {
    sid: string;
    gapBeforeSmp: number;
    origGapBeforeSmp: number;
    baseSegDursSmp: number[];
    origSegDursSmp: number[];
    baseFloorsSmp: number[];
    unreleasedMask: boolean[];
    manualStopMask: boolean[];
    matchedMask: boolean[];
    guardMatchedMask: boolean[];
    sourceKind?: SyllableSourceKind;
    isNeuralSyl: boolean;
    isCheckedSyl: boolean;
    hasLongVowel: boolean;
    isClosedSyl: boolean;
    followedByZeroGapVoiced: boolean;
    isPhraseFinal: boolean;
    onsetEndIdx: number;
    nucIdx: number;
  }

  const plans: SylPlan[] = [];
  let prevOrigSylEnd = nextClip.start_smp;
  let leadingGapSmp = 0;
  let origLeadingGapSmp = 0;

  for (const sid of nextClip.syllable_order) {
    const syl = nextClip.syllables[sid];
    if (!syl || !syl.segments.length) continue;
    const skel = skeletonById.get(sid);
    const origGapBefore = plans.length === 0 ? 0 : Math.max(0, syl.start_smp - prevOrigSylEnd);
    const rawGapBefore =
      plans.length === 0
        ? 0
        : skel
          ? Math.round(skel.gapBeforeSmp * safeFactor)
          : Math.round(origGapBefore * safeFactor);
    if (plans.length === 0) {
      origLeadingGapSmp = Math.max(0, syl.start_smp - nextClip.start_smp);
      leadingGapSmp =
        useSkeleton && options.skeleton
          ? Math.round(options.skeleton.leadingGapSmp * safeFactor)
          : Math.round(origLeadingGapSmp * safeFactor);
    }

    const origSegDursSmp = syl.segments.map((seg) => Math.max(1, seg.end_smp - seg.start_smp));
    const unreleasedMask = syl.segments.map((_, j) => isUnreleasedCodaSegment(syl, j));
    const manualStopMask = syl.segments.map((seg) =>
      Boolean(seg.stop_timing && (seg.stop_timing.locked || seg.stop_timing.auto_generated === false)),
    );
    const baseFloorsSmp = syl.segments.map(segmentBaseFloorSmp);
    const baseSegDursSmp = syl.segments.map((seg, idx) => {
      const raw = skel ? (skel.segmentDursSmp[idx] ?? origSegDursSmp[idx]) : origSegDursSmp[idx];
      return Math.max(baseFloorsSmp[idx], Math.round(raw * safeFactor));
    });
    const sourceKind = options.syllableSourceKinds?.[sid];
    const isNeuralSyl = neuralSet.has(sid);
    const matchedMask = syl.segments.map((seg, j) => !manualStopMask[j] && isAspiratedOrFricativeSegment(seg));
    const guardEligibleForSyl =
      aspirationGuardEnabled && (sourceKind === 'untrained_lang' || sourceKind === 'direct_ipa');
    const guardMatchedMask = syl.segments.map(
      (seg, j) => guardEligibleForSyl && !manualStopMask[j] && isAspiratedGuardSegment(seg),
    );

    const nucIdx = Math.max(0, Math.min(syl.segments.length - 1, syl.nucleus_index));
    const firstVocoidIdx = syl.segments.findIndex((seg) => isVocoidSegment(seg));
    const onsetEndIdx = firstVocoidIdx >= 0 ? firstVocoidIdx : nucIdx;
    const hasLongVowel = syl.segments.some((seg) => isVocoidSegment(seg) && seg.ipa.includes('ː'));
    const lastNonRest = [...syl.segments].reverse().find((s) => s.role !== 'rest');
    const isClosedSyl = Boolean(lastNonRest && !phoneTraits(lastNonRest.ipa).vowel);

    plans.push({
      sid,
      gapBeforeSmp: Math.max(0, rawGapBefore),
      origGapBeforeSmp: origGapBefore,
      baseSegDursSmp,
      origSegDursSmp,
      baseFloorsSmp,
      unreleasedMask,
      manualStopMask,
      matchedMask,
      guardMatchedMask,
      sourceKind,
      isNeuralSyl,
      isCheckedSyl: Boolean(syl.checked),
      hasLongVowel,
      isClosedSyl,
      followedByZeroGapVoiced: false,
      isPhraseFinal: false,
      onsetEndIdx,
      nucIdx,
    });
    prevOrigSylEnd = syl.end_smp;
  }

  const origTrailingGapSmp = Math.max(0, nextClip.end_smp - prevOrigSylEnd);
  const trailingGapSmp =
    useSkeleton && options.skeleton
      ? Math.round(options.skeleton.trailingGapSmp * safeFactor)
      : Math.round(origTrailingGapSmp * safeFactor);

  // Resolve inter-syllable context: zero-gap voiced follower (30 ms coda floor) & phrase-final flag.
  const phrasePauseThresholdSmp = msToSamples(150);
  const codaVoicedFloorSmp = msToSamples(30);
  const codaFastFloorSmp = msToSamples(15);

  for (let pIdx = 0; pIdx < plans.length; pIdx++) {
    const plan = plans[pIdx];
    const nextPlan = plans[pIdx + 1];
    plan.isPhraseFinal = !nextPlan || nextPlan.gapBeforeSmp >= phrasePauseThresholdSmp;
    if (nextPlan && nextPlan.gapBeforeSmp === 0) {
      const nextSyl = nextClip.syllables[nextPlan.sid];
      const nextFirst = nextSyl.segments.find((s) => s.role !== 'rest');
      if (nextFirst && (nextFirst.voiced || phoneTraits(nextFirst.ipa).voiced)) {
        plan.followedByZeroGapVoiced = true;
      }
    }
    const syl = nextClip.syllables[plan.sid];
    for (let j = 0; j < syl.segments.length; j++) {
      if (plan.unreleasedMask[j] && (syl.segments[j].stop_timing || phoneTraits(syl.segments[j].ipa).stop)) {
        // Coda closure floor: >= 30 ms before zero-gap voiced onset, >= 11 ms rigid floor before pause/utterance end.
        plan.baseFloorsSmp[j] = plan.followedByZeroGapVoiced ? codaVoicedFloorSmp : msToSamples(11);
      }
    }
  }

  // Per-syllable tone-class-aware equal duration targets
  const baseEqualMs =
    typeof options.equalDuration?.baseMs === 'number' && Number.isFinite(options.equalDuration.baseMs)
      ? options.equalDuration.baseMs
      : EQUAL_SYLLABLE_BASE_MS_RANGE.default;
  const baseOpenEqualMs = Math.max(55, Math.round(baseEqualMs * safeRateScale));
  // Auto equal duration applies ONLY to untrained monosyllabic lexicons (`untrained_lang`, e.g. Cantonese/Middle Chinese/dialects).
  // Direct IPA input (`direct_ipa`) keeps natural / neural phone-summed durations by default and is NEVER locked to 250 ms.
  const equalActiveMask = plans.map(
    (plan) =>
      equalMode === 'on' ||
      (equalMode === 'auto' && plan.sourceKind === 'untrained_lang'),
  );
  const anyEqualActive = equalActiveMask.some(Boolean);

  let legacyUniformMinNeedSmp = 0;
  if (equalMode === 'on' && floorActive && floorCfg.mode === 'min_ms') {
    for (const plan of plans) {
      const syl = nextClip.syllables[plan.sid];
      let minNeed = 0;
      for (let j = 0; j < syl.segments.length; j++) {
        if (plan.matchedMask[j]) {
          minNeed += Math.max(plan.baseFloorsSmp[j], msToSamples(Math.min(MAX_CONSONANT_FLOOR_MS, floorCfg.minMs)));
        } else if (!plan.matchedMask[j] && syl.segments[j].role === 'nucleus') {
          minNeed += Math.max(plan.baseFloorsSmp[j], msToSamples(35));
        } else {
          minNeed += plan.baseFloorsSmp[j];
        }
      }
      if (minNeed > legacyUniformMinNeedSmp) legacyUniformMinNeedSmp = minNeed;
    }
  }

  const softVowelFloorSmp = msToSamples(40);
  const fastVowelFloorSmp = msToSamples(30);

  // Pass 1: compute planned segment widths for every syllable so we can short-circuit true no-ops cleanly.
  const plannedWidthsBySyl: number[][] = [];
  let anyTimingChanged =
    leadingGapSmp !== origLeadingGapSmp || trailingGapSmp !== origTrailingGapSmp;

  for (let pIdx = 0; pIdx < plans.length; pIdx++) {
    const plan = plans[pIdx];
    const syl = nextClip.syllables[plan.sid];
    const equalForSyl = equalActiveMask[pIdx];

    if (plan.gapBeforeSmp !== plan.origGapBeforeSmp) anyTimingChanged = true;

    const baseTotalSmp = plan.baseSegDursSmp.reduce((a, b) => a + b, 0);
    let widths: number[];

    if (equalForSyl) {
      const { lengthFactor, stressFactor } = computeEqualDurationSuprasegmentalFactor(syl, {
        isClosedSyl: plan.isClosedSyl,
        isDirectIpa: plan.sourceKind === 'direct_ipa',
      });
      const phraseFinalFactor =
        equalMode === 'auto' && plans.length >= 2 && plan.isPhraseFinal && !plan.isCheckedSyl ? 1.15 : 1.0;
      const multiSpanFactor = estimateEqualDurationSpanFactor(syl, plan.sourceKind === 'direct_ipa');
      const openTargetMs = Math.round(baseOpenEqualMs * multiSpanFactor * lengthFactor * stressFactor * phraseFinalFactor);
      const openTargetSmp = Math.max(msToSamples(openTargetMs), legacyUniformMinNeedSmp);

      if (plan.isCheckedSyl && plan.onsetEndIdx > 0 && plan.onsetEndIdx < syl.segments.length) {
        // Checked entering tone: lock onset natural duration O (including aspiration & released-stop protection), shorten rime budget only.
        const onsetWidths = plan.baseSegDursSmp.slice(0, plan.onsetEndIdx).map((w, j) => {
          if (plan.guardMatchedMask[j]) {
            const p = computeAspirationGuardParams(syl.segments[j].ipa, safeRateScale);
            return Math.max(w, plan.baseFloorsSmp[j], msToSamples(Math.min(p.targetMs, Math.round(openTargetMs * p.ratio))));
          }
          const seg = syl.segments[j];
          const t = phoneTraits(seg.ipa);
          if (!plan.manualStopMask[j] && !plan.unreleasedMask[j] && t.stop && !t.aspirated) {
            const relMinMs = Math.min(releasedStopMinDurationMs(seg.ipa), Math.round(openTargetMs * 0.35));
            return Math.max(w, plan.baseFloorsSmp[j], msToSamples(relMinMs));
          }
          return Math.max(plan.baseFloorsSmp[j], w);
        });
        const onsetSumSmp = onsetWidths.reduce((a, b) => a + b, 0);
        const rimeBase = plan.baseSegDursSmp.slice(plan.onsetEndIdx);
        const rimeFloors = plan.baseFloorsSmp.slice(plan.onsetEndIdx);
        const rimeFloorSumSmp = Math.max(
          softVowelFloorSmp + (plan.unreleasedMask.at(-1) ? plan.baseFloorsSmp[plan.baseFloorsSmp.length - 1] : 0),
          rimeFloors.reduce((a, b) => a + b, 0),
        );
        const desiredRimeSmp = Math.max(
          rimeFloorSumSmp,
          Math.round(Math.max(0, openTargetSmp - onsetSumSmp) * 0.68),
        );
        const checkedCapSmp = Math.max(onsetSumSmp + rimeFloors.reduce((a, b) => a + b, 0), Math.round(openTargetSmp * 0.85));
        const targetCheckedSmp = Math.min(checkedCapSmp, onsetSumSmp + desiredRimeSmp);
        const targetRimeSmp = Math.max(rimeFloors.reduce((a, b) => a + b, 0), targetCheckedSmp - onsetSumSmp);
        const rimeNucIdx = Math.max(0, plan.nucIdx - plan.onsetEndIdx);
        const rimeWidths = scaleWidthsToTotal(rimeBase, rimeFloors, targetRimeSmp, rimeNucIdx);
        widths = [...onsetWidths, ...rimeWidths];
      } else if (plan.isCheckedSyl) {
        // Zero-onset checked syllable (e.g. 阿 ɐʔ): shorten rime directly while protecting floors.
        const rimeFloorSumSmp = Math.max(
          softVowelFloorSmp + (plan.unreleasedMask.at(-1) ? plan.baseFloorsSmp[plan.baseFloorsSmp.length - 1] : 0),
          plan.baseFloorsSmp.reduce((a, b) => a + b, 0),
        );
        const targetCheckedSmp = Math.min(
          Math.max(rimeFloorSumSmp, Math.round(openTargetSmp * 0.85)),
          Math.max(rimeFloorSumSmp, Math.round(openTargetSmp * 0.68)),
        );
        widths = scaleWidthsToTotal(plan.baseSegDursSmp, plan.baseFloorsSmp, targetCheckedSmp, plan.nucIdx);
      } else {
        widths = scaleWidthsToTotal(plan.baseSegDursSmp, plan.baseFloorsSmp, openTargetSmp, plan.nucIdx);
        // When stretching an open syllable UPWARD (e.g. 163 ms -> 500 ms equal duration), cap non-elastic
        // stop/affricate bloat and route surplus to elastic vowels, while preserving strong `ʰʰ` > single `ʰ`.
        if (openTargetSmp > baseTotalSmp && syl.segments.some((s) => s.elastic || isVocoidSegment(s))) {
          let reclaimedSmp = 0;
          for (let j = 0; j < widths.length; j++) {
            const seg = syl.segments[j];
            if (plan.manualStopMask[j] || seg.elastic || isVocoidSegment(seg) || isExplicitlyLengthenedSegment(seg.ipa)) continue;
            const t = phoneTraits(seg.ipa);
            if (!t.stop) continue;
            const baseMs = samplesToMs(plan.baseSegDursSmp[j]);
            const maxStopMs = !t.aspirated
              ? Math.max(baseMs, Math.min(Math.round(baseMs * 1.45), t.affricate ? 105 : 72))
              : t.aspirationLevel >= 2
                ? Math.max(baseMs, Math.min(Math.round(baseMs * 1.65), t.affricate ? 280 : 250))
                : Math.max(baseMs, Math.min(Math.round(baseMs * 1.45), t.affricate ? 190 : 155));
            const capSmp = Math.max(plan.baseFloorsSmp[j], msToSamples(maxStopMs));
            if (widths[j] > capSmp) {
              reclaimedSmp += widths[j] - capSmp;
              widths[j] = capSmp;
            }
          }
          if (reclaimedSmp > 0) {
            const elasticIdxs = syl.segments
              .map((s, idx) => (s.elastic || isVocoidSegment(s) ? idx : -1))
              .filter((idx) => idx >= 0);
            const recip = elasticIdxs.length ? elasticIdxs : [plan.nucIdx];
            const wSum = recip.reduce((acc, idx) => acc + Math.max(1, widths[idx]), 0);
            let rem = reclaimedSmp;
            recip.forEach((idx, k) => {
              const add = k === recip.length - 1 ? rem : Math.round((reclaimedSmp * Math.max(1, widths[idx])) / wSum);
              widths[idx] += add;
              rem -= add;
            });
          }
          // Ensure strong double-aspirated stops (`ʰʰ` / `ʱʱ`) stay visibly longer than single `ʰ` on long equal syllables.
          const strongIdxs = syl.segments
            .map((seg, j) => (!plan.manualStopMask[j] && phoneTraits(seg.ipa).stop && phoneTraits(seg.ipa).aspirationLevel >= 2 ? j : -1))
            .filter((j) => j >= 0);
          if (strongIdxs.length > 0 && openTargetMs >= 260) {
            const strongLocked = syl.segments.map((_, j) => plan.manualStopMask[j] || strongIdxs.includes(j));
            let strongExcess = 0;
            for (const j of strongIdxs) {
              const t = phoneTraits(syl.segments[j].ipa);
              const wantMs = Math.min(Math.round(openTargetMs * 0.44), t.affricate ? 240 : 210);
              const wantSmp = Math.max(plan.baseFloorsSmp[j], msToSamples(wantMs));
              if (widths[j] < wantSmp) {
                strongExcess += wantSmp - widths[j];
                widths[j] = wantSmp;
              }
            }
            if (strongExcess > 0) {
              const softMins = distributeVocoidSoftMins(syl.segments, widths, plan.baseFloorsSmp, strongLocked, softVowelFloorSmp);
              borrowProportionally(widths, softMins, strongLocked, strongExcess);
            }
          }
        }
        // Protect released onset stops & affricates (both unaspirated and aspirated) so equal-duration
        // scaling never compresses closure/release below the 50 Hz M33 frame grid (20 ms/frame).
        const relMask = syl.segments.map((seg, j) => {
          if (j >= plan.onsetEndIdx || plan.manualStopMask[j] || plan.unreleasedMask[j]) return false;
          const t = phoneTraits(seg.ipa);
          return t.stop && t.base !== 'ʔ';
        });
        if (relMask.some(Boolean)) {
          const curSylMs = samplesToMs(widths.reduce((a, b) => a + b, 0));
          const lockedMask = syl.segments.map((_, j) => plan.manualStopMask[j]);
          let relExcess = 0;
          for (let j = 0; j < widths.length; j++) {
            if (!relMask[j]) continue;
            const t = phoneTraits(syl.segments[j].ipa);
            const maxShareMs = Math.round(curSylMs * (t.aspirated ? 0.48 : 0.38));
            const reqSmp = Math.max(
              plan.baseFloorsSmp[j],
              msToSamples(Math.min(releasedStopMinDurationMs(syl.segments[j].ipa), maxShareMs)),
            );
            if (widths[j] < reqSmp) {
              relExcess += reqSmp - widths[j];
              widths[j] = reqSmp;
              lockedMask[j] = true;
            }
          }
          if (relExcess > 0) {
            const softMins = distributeVocoidSoftMins(syl.segments, widths, plan.baseFloorsSmp, relMask, softVowelFloorSmp);
            relExcess = borrowProportionally(widths, softMins, lockedMask, relExcess);
            if (relExcess > 0) {
              borrowProportionally(widths, plan.baseFloorsSmp, lockedMask, relExcess);
            }
          }
        }
      }
    } else {
      widths = scaleWidthsToTotal(plan.baseSegDursSmp, plan.baseFloorsSmp, baseTotalSmp, plan.nucIdx);
      // When live rate scaling compresses a clip faster (durationFactor < 1), keep released onset stops &
      // affricates above the 50 Hz frame-safe floor (borrowing from the vowel nucleus so syllable rhythm
      // stays intact) without touching unscaled (durationFactor === 1) clips or imported TextGrids.
      if (!options.isTextGridImported && safeFactor < 1 - 1e-4) {
        const fastRelMask = syl.segments.map((seg, j) => {
          if (j >= plan.onsetEndIdx || plan.manualStopMask[j] || plan.unreleasedMask[j]) return false;
          const t = phoneTraits(seg.ipa);
          return t.stop && t.base !== 'ʔ';
        });
        if (fastRelMask.some(Boolean)) {
          const curSylMs = samplesToMs(widths.reduce((a, b) => a + b, 0));
          const lockedMask = syl.segments.map((_, j) => plan.manualStopMask[j]);
          let relExcess = 0;
          for (let j = 0; j < widths.length; j++) {
            if (!fastRelMask[j]) continue;
            const t = phoneTraits(syl.segments[j].ipa);
            const origMs = samplesToMs(plan.origSegDursSmp[j]);
            const maxShareMs = Math.round(curSylMs * (t.aspirated ? 0.52 : 0.42));
            const targetMinMs = Math.min(origMs, releasedStopMinDurationMs(syl.segments[j].ipa), maxShareMs);
            const reqSmp = Math.max(plan.baseFloorsSmp[j], msToSamples(targetMinMs));
            if (widths[j] < reqSmp) {
              relExcess += reqSmp - widths[j];
              widths[j] = reqSmp;
              lockedMask[j] = true;
            }
          }
          if (relExcess > 0) {
            const softMins = distributeVocoidSoftMins(syl.segments, widths, plan.baseFloorsSmp, fastRelMask, fastVowelFloorSmp);
            borrowProportionally(widths, softMins, lockedMask, relExcess);
          }
        }
      }
    }

    // Legacy explicit consonant floor (used by StudioArrangerView, lisao-lab, and explicit min_ms/min_ratio callers)
    if (floorActive && plan.matchedMask.some(Boolean)) {
      const targetSylSmp = widths.reduce((a, b) => a + b, 0);
      const targetSylMs = samplesToMs(targetSylSmp);
      const nonRestCount = syl.segments.reduce((acc, seg) => acc + (seg.role === 'rest' ? 0 : 1), 0);
      const isLongRatioFallback =
        floorCfg.mode === 'min_ratio' && isLongSyllableForConsonantRatio(targetSylMs, nonRestCount);
      const reqFloors = syl.segments.map((seg, j) => {
        if (!plan.matchedMask[j]) return plan.baseFloorsSmp[j];
        let targetMs = computeConsonantFloorTargetMs(floorCfg, targetSylMs, nonRestCount);
        // Coda aspirated stops (only true post-vocalic codas with no following vowel) should not be
        // stretched to onset ratio levels at the expense of preceding vowels.
        const hasFollowingVowel = syl.segments.slice(j + 1).some((s) => {
          const tr = phoneTraits(s.ipa);
          return tr.vowel || tr.syllabic;
        });
        if (seg.role === 'coda' && !hasFollowingVowel && phoneTraits(seg.ipa).stop && phoneTraits(seg.ipa).aspirated) {
          targetMs = Math.min(targetMs, 120);
        }
        return Math.max(plan.baseFloorsSmp[j], msToSamples(targetMs));
      });

      if (floorCfg.mode === 'min_ratio') {
        const nonMatchedGuard = isLongRatioFallback
          ? distributeVocoidSoftMins(syl.segments, widths, plan.baseFloorsSmp, plan.matchedMask, softVowelFloorSmp)
          : reqFloors;
        const nonMatchedMin = nonMatchedGuard.reduce((acc, f, j) => acc + (plan.matchedMask[j] ? 0 : f), 0);
        const maxMatchedRoom = Math.max(0, targetSylSmp - nonMatchedMin);
        const matchedReqSum = reqFloors.reduce((acc, f, j) => acc + (plan.matchedMask[j] ? f : 0), 0);
        if (matchedReqSum > maxMatchedRoom) {
          const matchedBaseSum = plan.baseFloorsSmp.reduce((acc, f, j) => acc + (plan.matchedMask[j] ? f : 0), 0);
          const availExtra = Math.max(0, maxMatchedRoom - matchedBaseSum);
          const reqExtra = Math.max(1, matchedReqSum - matchedBaseSum);
          for (let j = 0; j < reqFloors.length; j++) {
            if (!plan.matchedMask[j]) continue;
            const extra = reqFloors[j] - plan.baseFloorsSmp[j];
            reqFloors[j] = plan.baseFloorsSmp[j] + Math.floor((extra * availExtra) / reqExtra);
          }
        }
      }

      let excess = 0;
      const lockedMask = new Array<boolean>(widths.length).fill(false);
      for (let j = 0; j < widths.length; j++) {
        if (plan.manualStopMask[j]) {
          lockedMask[j] = true;
          continue;
        }
        if (widths[j] < reqFloors[j]) {
          excess += reqFloors[j] - widths[j];
          widths[j] = reqFloors[j];
          lockedMask[j] = true;
        } else if (plan.matchedMask[j]) {
          lockedMask[j] = widths[j] <= reqFloors[j];
        }
      }

      if (excess > 0) {
        const softMins = distributeVocoidSoftMins(syl.segments, widths, reqFloors, plan.matchedMask, softVowelFloorSmp);
        excess = borrowProportionally(widths, softMins, lockedMask, excess);
        if (excess > 0 && (equalForSyl || (floorCfg.mode === 'min_ratio' && !isLongRatioFallback))) {
          excess = borrowProportionally(widths, reqFloors, lockedMask, excess);
        }
      }
    } else if (aspirationGuardEnabled && plan.guardMatchedMask.some(Boolean)) {
      // Built-in dual-constraint aspiration guard: T = min(room(stretch), max(H, min(A_eff, R * S)))
      const curSylSmp = widths.reduce((a, b) => a + b, 0);
      const curSylMs = samplesToMs(curSylSmp);
      const hasManualSeg = plan.manualStopMask.some(Boolean);
      const isFixedContext = equalForSyl || plan.isCheckedSyl || hasManualSeg;
      const stretch = isFixedContext ? 0 : 0.25;
      const maxStretchSmp = Math.round(curSylSmp * stretch);

      const softMins = distributeVocoidSoftMins(
        syl.segments,
        widths,
        plan.baseFloorsSmp,
        plan.guardMatchedMask,
        softVowelFloorSmp,
      );
      const totalSoftNonMatchedSmp = softMins.reduce(
        (acc, m, j) => acc + (plan.guardMatchedMask[j] ? 0 : m),
        0,
      );

      const reqFloors = [...plan.baseFloorsSmp];
      const hardFloors = [...plan.baseFloorsSmp];
      const matchedCount = plan.guardMatchedMask.filter(Boolean).length;
      const roomPerMatchedSmp = Math.max(
        0,
        Math.floor((curSylSmp + maxStretchSmp - totalSoftNonMatchedSmp) / Math.max(1, matchedCount)),
      );

      for (let j = 0; j < syl.segments.length; j++) {
        if (!plan.guardMatchedMask[j]) continue;
        const p = computeAspirationGuardParams(syl.segments[j].ipa, safeRateScale);
        const roomMs = Math.max(samplesToMs(plan.baseFloorsSmp[j]), samplesToMs(roomPerMatchedSmp));
        const targetMs = Math.min(roomMs, Math.max(p.hardFloorMs, Math.min(p.targetMs, p.ratio * curSylMs)));
        reqFloors[j] = Math.max(plan.baseFloorsSmp[j], msToSamples(Math.round(targetMs)));
        hardFloors[j] = Math.max(plan.baseFloorsSmp[j], msToSamples(p.hardFloorMs));
      }

      let excess = 0;
      const raisedDelta = new Array<number>(widths.length).fill(0);
      const lockedMask = new Array<boolean>(widths.length).fill(false);
      for (let j = 0; j < widths.length; j++) {
        if (plan.manualStopMask[j]) {
          lockedMask[j] = true;
          continue;
        }
        if (widths[j] < reqFloors[j]) {
          const delta = reqFloors[j] - widths[j];
          excess += delta;
          raisedDelta[j] = delta;
          widths[j] = reqFloors[j];
          lockedMask[j] = true;
        } else if (plan.guardMatchedMask[j]) {
          lockedMask[j] = widths[j] <= reqFloors[j];
        }
      }

      if (excess > 0) {
        // 1. Borrow from non-locked segments down to vocoid aggregate 40 ms & coda 30 ms soft floors.
        excess = borrowProportionally(widths, softMins, lockedMask, excess);

        // 2. In natural open syllables (stretch > 0), absorb up to +25% syllable expansion cleanly.
        if (excess > 0 && maxStretchSmp > 0) {
          const expandAbsorbed = Math.min(excess, maxStretchSmp);
          excess -= expandAbsorbed;
        }

        // 3. Fast-rate / fixed-context cascade: (a) coda -> 15 ms, (b) aspiration -> H (45 ms), (c) rime -> 30 ms -> hard base floor.
        if (excess > 0) {
          const codaRelaxedMins = softMins.map((m, j) =>
            plan.unreleasedMask[j] ? Math.min(m, codaFastFloorSmp) : m,
          );
          excess = borrowProportionally(widths, codaRelaxedMins, lockedMask, excess);
        }
        if (excess > 0) {
          for (let j = 0; j < widths.length && excess > 0; j++) {
            if (raisedDelta[j] <= 0) continue;
            const reducible = Math.max(0, widths[j] - Math.max(plan.baseFloorsSmp[j], hardFloors[j]));
            const take = Math.min(excess, reducible);
            widths[j] -= take;
            excess -= take;
          }
        }
        if (excess > 0) {
          const fastRimeMins = distributeVocoidSoftMins(
            syl.segments,
            widths,
            plan.baseFloorsSmp.map((f, j) => (plan.unreleasedMask[j] ? Math.min(f, codaFastFloorSmp) : f)),
            plan.guardMatchedMask,
            fastVowelFloorSmp,
          );
          excess = borrowProportionally(widths, fastRimeMins, lockedMask, excess);
        }
        if (excess > 0) {
          const absoluteHardMins = syl.segments.map((seg) => segmentBaseFloorSmp(seg));
          excess = borrowProportionally(widths, absoluteHardMins, lockedMask, excess);
        }
      }
    }

    // Check whether this syllable actually changed duration or requires an unreleased stop fixup.
    for (let j = 0; j < widths.length; j++) {
      const seg = syl.segments[j];
      const clampedW = Math.max(segmentBaseFloorSmp(seg), widths[j]);
      widths[j] = clampedW;
      if (clampedW !== plan.origSegDursSmp[j]) anyTimingChanged = true;
      if (
        seg.stop_timing &&
        plan.unreleasedMask[j] &&
        (seg.stop_timing.release_ms > 1 || seg.stop_timing.aspiration_ms > 0)
      ) {
        anyTimingChanged = true;
      }
    }
    plannedWidthsBySyl.push(widths);
  }

  // Fast no-op short-circuit: avoid unnecessary warp & stop_timing rewrites when no duration changed.
  if (!anyTimingChanged) {
    return {
      clip: nextClip,
      retimed: {
        phonation_anchors: JSON.parse(JSON.stringify(controls.phonation_anchors)) as Record<string, PhonationAnchor>,
        f0_pins: JSON.parse(JSON.stringify(controls.f0_pins)) as F0PinSegment[],
      },
      ...(anyEqualActive ? { effectiveEqualSyllableMs: baseOpenEqualMs } : {}),
    };
  }

  const warp: PiecewiseTimePoint[] = [{ orig: 0, next: 0 }];
  let prevOrig = 0;
  let cursor = Math.max(0, leadingGapSmp);

  for (let pIdx = 0; pIdx < plans.length; pIdx++) {
    const plan = plans[pIdx];
    const syl = nextClip.syllables[plan.sid];
    const widths = plannedWidthsBySyl[pIdx];
    const origSylStart = syl.start_smp;
    const origSylEnd = syl.end_smp;

    if (pIdx > 0) {
      cursor += plan.gapBeforeSmp;
    }
    if (origSylStart > prevOrig) {
      warp.push({ orig: origSylStart, next: cursor });
      prevOrig = origSylStart;
    } else if (origSylStart === 0 && cursor > 0) {
      warp[0] = { orig: 0, next: cursor };
    }

    const newSylStart = cursor;
    for (let j = 0; j < syl.segments.length; j++) {
      const seg = syl.segments[j];
      const origSegStart = seg.start_smp;
      const origSegEnd = seg.end_smp;
      const origDurMs = samplesToMs(Math.max(1, origSegEnd - origSegStart));
      const durSmp = Math.max(segmentBaseFloorSmp(seg), widths[j]);

      if (origSegStart > prevOrig) {
        warp.push({ orig: origSegStart, next: cursor });
        prevOrig = origSegStart;
      }

      seg.start_smp = cursor;
      seg.end_smp = cursor + durSmp;
      if (seg.stop_timing) {
        const isInitial = j === 0 && (pIdx === 0 || plan.gapBeforeSmp > 0);
        const hasFollowingVowel = syl.segments.slice(j + 1).some((s) => {
          const tr = phoneTraits(s.ipa);
          return tr.vowel || tr.syllabic;
        });
        const isCoda = seg.role === 'coda' && !hasFollowingVowel;
        seg.stop_timing = rescaleOrRebuildStopTiming(seg, samplesToMs(durSmp), origDurMs, {
          unreleased: plan.unreleasedMask[j],
          isInitial,
          isCoda,
        });
      }

      cursor = seg.end_smp;
      warp.push({ orig: origSegEnd, next: cursor });
      prevOrig = origSegEnd;
    }

    const newSylEnd = syl.segments[syl.segments.length - 1].end_smp;
    syl.start_smp = newSylStart;
    syl.end_smp = newSylEnd;

    const origSylDur = Math.max(1, origSylEnd - origSylStart);
    const actualSylScale = Math.max(0.05, (newSylEnd - newSylStart) / origSylDur);
    for (const target of syl.targets) {
      const mappedStart = Math.round(mapPiecewiseTime(warp, target.start_smp));
      const mappedEnd = Math.round(mapPiecewiseTime(warp, target.end_smp));
      target.start_smp = Math.max(newSylStart, Math.min(newSylEnd - 1, mappedStart));
      target.end_smp = Math.max(target.start_smp + 1, Math.min(newSylEnd, mappedEnd));
      for (const candidate of Object.values(target.candidates)) {
        if (candidate && Number.isFinite(candidate.m_st_per_s)) {
          candidate.m_st_per_s = Number((candidate.m_st_per_s / actualSylScale).toFixed(3));
        }
      }
    }
  }

  cursor += Math.max(0, trailingGapSmp);
  if (clip.end_smp > prevOrig) {
    warp.push({ orig: clip.end_smp, next: cursor });
  }
  nextClip.start_smp = 0;
  nextClip.end_smp = Math.max(1, cursor);

  const mapSmp = (smp: number) => Math.max(0, Math.min(nextClip.end_smp, Math.round(mapPiecewiseTime(warp, smp))));

  const nextAnchors: Record<string, PhonationAnchor> = {};
  for (const [id, anchor] of Object.entries(controls.phonation_anchors)) {
    nextAnchors[id] = {
      ...anchor,
      t_smp: mapSmp(anchor.t_smp),
    };
  }

  const nextPins: F0PinSegment[] = controls.f0_pins.map((seg) => {
    const points = seg.points.map((pt) => ({
      ...pt,
      t_smp: mapSmp(pt.t_smp),
    }));
    const startSmp = points.length ? points[0].t_smp : mapSmp(seg.start_smp);
    const endSmp = points.length
      ? Math.max(startSmp + 1, points[points.length - 1].t_smp)
      : Math.max(startSmp + 1, mapSmp(seg.end_smp));
    return {
      ...seg,
      start_smp: startSmp,
      end_smp: endSmp,
      points,
    };
  });

  return {
    clip: nextClip,
    retimed: {
      phonation_anchors: nextAnchors,
      f0_pins: nextPins,
    },
    ...(anyEqualActive ? { effectiveEqualSyllableMs: baseOpenEqualMs } : {}),
  };
}
