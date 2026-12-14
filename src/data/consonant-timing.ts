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
import { mapPiecewiseTime, speechStopTiming, type PiecewiseTimePoint } from './speech-timing';

export type ConsonantFloorMode = 'off' | 'min_ms' | 'min_ratio';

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
  if (traits.aspirated) return true;
  return traits.fricative && !normalizedPhone(trimmed).includes('\u031e');
}

export function isAspiratedOrFricativeSegment(seg: Pick<SegmentAnchor, 'ipa' | 'role'>): boolean {
  if (seg.role === 'rest') return false;
  if (seg.role === 'aspiration') return true;
  return isAspiratedOrFricativePhone(seg.ipa);
}

/** Compute the requested consonant floor duration (ms) for a syllable span; returns `0` when disabled. */
export function computeConsonantFloorTargetMs(
  config: ConsonantFloorConfig | undefined,
  spanMs: number,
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
    return Math.min(MAX_CONSONANT_FLOOR_MS, Math.round(spanMs * (config.minRatioPct / 100)));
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

function rescaleOrRebuildStopTiming(seg: SegmentAnchor, nextDurMs: number, origDurMs: number): StopTiming {
  const existing = seg.stop_timing!;
  const safeMs = Math.max(11, Math.round(nextDurMs));
  if (existing.auto_generated && !existing.locked && Math.abs(safeMs - Math.round(origDurMs)) >= 1) {
    return speechStopTiming(seg.ipa, safeMs);
  }
  const factor = origDurMs > 0 ? safeMs / origDurMs : 1;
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
  /** Effective per-syllable duration (ms) when `equalDuration.enabled` is true. */
  effectiveEqualSyllableMs?: number;
}

/**
 * Apply speech-synthesis timing constraints — equal syllable duration (scaled by speech rate)
 * and/or aspirated & fricative minimum duration or minimum syllable share — to a clip while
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
  const equalEnabled = Boolean(options.equalDuration?.enabled);
  const useSkeleton = skeletonMatchesClip(options.skeleton, nextClip);

  const isNoOp =
    !nextClip.syllable_order.length ||
    (!floorActive && !equalEnabled && !useSkeleton && Math.abs(safeFactor - 1) < 1e-6);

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
    baseSegDursSmp: number[];
    baseFloorsSmp: number[];
    matchedMask: boolean[];
    nucIdx: number;
  }

  const plans: SylPlan[] = [];
  let prevOrigSylEnd = nextClip.start_smp;
  let leadingGapSmp = 0;

  for (const sid of nextClip.syllable_order) {
    const syl = nextClip.syllables[sid];
    if (!syl || !syl.segments.length) continue;
    const skel = skeletonById.get(sid);
    const rawGapBefore =
      plans.length === 0
        ? 0
        : skel
          ? Math.round(skel.gapBeforeSmp * safeFactor)
          : Math.round(Math.max(0, syl.start_smp - prevOrigSylEnd) * safeFactor);
    if (plans.length === 0) {
      leadingGapSmp =
        useSkeleton && options.skeleton
          ? Math.round(options.skeleton.leadingGapSmp * safeFactor)
          : Math.round(Math.max(0, syl.start_smp - nextClip.start_smp) * safeFactor);
    }
    const baseFloorsSmp = syl.segments.map(segmentBaseFloorSmp);
    const baseSegDursSmp = syl.segments.map((seg, idx) => {
      const raw = skel ? (skel.segmentDursSmp[idx] ?? Math.max(1, seg.end_smp - seg.start_smp)) : Math.max(1, seg.end_smp - seg.start_smp);
      return Math.max(baseFloorsSmp[idx], Math.round(raw * safeFactor));
    });
    const matchedMask = syl.segments.map((seg) => isAspiratedOrFricativeSegment(seg));
    const nucIdx = Math.max(0, Math.min(syl.segments.length - 1, syl.nucleus_index));
    plans.push({
      sid,
      gapBeforeSmp: Math.max(0, rawGapBefore),
      baseSegDursSmp,
      baseFloorsSmp,
      matchedMask,
      nucIdx,
    });
    prevOrigSylEnd = syl.end_smp;
  }

  const trailingGapSmp =
    useSkeleton && options.skeleton
      ? Math.round(options.skeleton.trailingGapSmp * safeFactor)
      : Math.round(Math.max(0, nextClip.end_smp - prevOrigSylEnd) * safeFactor);

  // When equal syllable duration is ON, determine the single uniform sample count shared by all syllables.
  let uniformSylSmp: number | undefined;
  const softVowelFloorSmp = msToSamples(40);

  if (equalEnabled) {
    const baseMs =
      typeof options.equalDuration?.baseMs === 'number' && Number.isFinite(options.equalDuration.baseMs)
        ? options.equalDuration.baseMs
        : EQUAL_SYLLABLE_BASE_MS_RANGE.default;
    const requestedSmp = msToSamples(Math.max(55, Math.round(baseMs * safeRateScale)));
    let maxMinRequiredSmp = 0;

    for (const plan of plans) {
      const syl = nextClip.syllables[plan.sid];
      let minNeed = 0;
      for (let j = 0; j < syl.segments.length; j++) {
        if (floorActive && floorCfg.mode === 'min_ms' && plan.matchedMask[j]) {
          minNeed += Math.max(plan.baseFloorsSmp[j], msToSamples(Math.min(MAX_CONSONANT_FLOOR_MS, floorCfg.minMs)));
        } else if (
          floorActive &&
          floorCfg.mode === 'min_ms' &&
          !plan.matchedMask[j] &&
          syl.segments[j].role === 'nucleus'
        ) {
          minNeed += Math.max(plan.baseFloorsSmp[j], msToSamples(35));
        } else {
          minNeed += plan.baseFloorsSmp[j];
        }
      }
      if (minNeed > maxMinRequiredSmp) maxMinRequiredSmp = minNeed;
    }

    uniformSylSmp = Math.max(requestedSmp, maxMinRequiredSmp);
  }

  const warp: PiecewiseTimePoint[] = [{ orig: 0, next: 0 }];
  let prevOrig = 0;
  let cursor = Math.max(0, leadingGapSmp);

  for (let pIdx = 0; pIdx < plans.length; pIdx++) {
    const plan = plans[pIdx];
    const syl = nextClip.syllables[plan.sid];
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

    const baseTotalSmp = plan.baseSegDursSmp.reduce((a, b) => a + b, 0);
    const targetSylSmp = uniformSylSmp ?? baseTotalSmp;
    const widths = scaleWidthsToTotal(plan.baseSegDursSmp, plan.baseFloorsSmp, targetSylSmp, plan.nucIdx);

    if (floorActive && plan.matchedMask.some(Boolean)) {
      const reqFloors = syl.segments.map((_, j) => {
        if (!plan.matchedMask[j]) return plan.baseFloorsSmp[j];
        const targetMs = computeConsonantFloorTargetMs(floorCfg, samplesToMs(targetSylSmp));
        return Math.max(plan.baseFloorsSmp[j], msToSamples(targetMs));
      });

      // If `min_ratio` sums over multiple matched segments exceed room inside `targetSylSmp`, scale matched excess proportionally.
      if (floorCfg.mode === 'min_ratio') {
        const nonMatchedMin = reqFloors.reduce((acc, f, j) => acc + (plan.matchedMask[j] ? 0 : f), 0);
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
        if (widths[j] < reqFloors[j]) {
          excess += reqFloors[j] - widths[j];
          widths[j] = reqFloors[j];
          lockedMask[j] = true;
        } else if (plan.matchedMask[j]) {
          // Never shrink a matched segment below its requested floor when borrowing for another matched segment.
          lockedMask[j] = widths[j] <= reqFloors[j];
        }
      }

      if (excess > 0) {
        const softMins = syl.segments.map((seg, j) =>
          seg.role === 'nucleus' && !plan.matchedMask[j]
            ? Math.max(reqFloors[j], softVowelFloorSmp)
            : reqFloors[j],
        );
        excess = borrowProportionally(widths, softMins, lockedMask, excess);

        // In equal-duration mode or min-ratio mode, keep exact syllable span by borrowing down to hard floors if needed.
        if (excess > 0 && (equalEnabled || floorCfg.mode === 'min_ratio')) {
          excess = borrowProportionally(widths, reqFloors, lockedMask, excess);
        }
        // In non-equal `min_ms` mode, leave remaining `excess` as gentle syllable expansion so the vowel stays >= 40 ms.
      }
    }

    const newSylStart = cursor;
    for (let j = 0; j < syl.segments.length; j++) {
      const seg = syl.segments[j];
      const origSegStart = seg.start_smp;
      const origSegEnd = seg.end_smp;
      const origDurMs = samplesToMs(Math.max(1, origSegEnd - origSegStart));
      const durSmp = Math.max(plan.baseFloorsSmp[j], widths[j]);

      if (origSegStart > prevOrig) {
        warp.push({ orig: origSegStart, next: cursor });
        prevOrig = origSegStart;
      }

      seg.start_smp = cursor;
      seg.end_smp = cursor + durSmp;
      if (seg.stop_timing) {
        seg.stop_timing = rescaleOrRebuildStopTiming(seg, samplesToMs(durSmp), origDurMs);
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
    ...(uniformSylSmp !== undefined ? { effectiveEqualSyllableMs: Math.round(samplesToMs(uniformSylSmp)) } : {}),
  };
}
