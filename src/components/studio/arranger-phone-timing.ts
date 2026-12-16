import { samplesToMs, type SegmentAnchor } from '@vocalcut/core';
import { normalizedPhone, phoneTraits } from '@/data/ipa-segments';

export interface PhoneBoundaryOverrides {
  ipa: string;
  /** Cumulative internal boundary positions in (0, 1) keyed by segment index 1..N-1. */
  ratios: Record<number, number>;
  /** Exact per-segment durations in ms recorded when the user dragged boundaries or equalized phonemes. */
  durationsMs?: number[];
  /** Per-segment duration shares summing to 1 (length === N) for proportional scaling. */
  segmentRatios?: number[];
}

export interface EqualizePhoneExcludeOptions {
  /** Keep oral/glottal stops (excluding affricates) at their current duration. */
  excludeStops: boolean;
  /** Keep true fricatives (excluding lowered approximants like β̞/ð̞/ɣ̞) at their current duration. */
  excludeFricatives: boolean;
  /** Keep affricates (e.g. ts, tɕ, tʂ, pf) at their current duration. */
  excludeAffricates: boolean;
}

export const DEFAULT_EQUALIZE_PHONE_EXCLUDE: Readonly<EqualizePhoneExcludeOptions> = {
  excludeStops: true,
  excludeFricatives: true,
  excludeAffricates: true,
};

/**
 * Determine whether a phoneme should retain its current duration during syllable phoneme equalization.
 * Affricates are classified separately from plain stops so toggling stops vs affricates is orthogonal.
 */
export function isPhoneExcludedFromEqualize(ipa: string, opts: EqualizePhoneExcludeOptions): boolean {
  const trimmed = ipa.trim();
  if (!trimmed || trimmed === 'sil') return true;
  const traits = phoneTraits(trimmed);
  if (traits.affricate) return opts.excludeAffricates;
  if (traits.stop) return opts.excludeStops;
  if (traits.fricative && !normalizedPhone(trimmed).includes('\u031e')) {
    return opts.excludeFricatives;
  }
  return false;
}

/** Build a normalized PhoneBoundaryOverrides record from explicit per-segment durations (ms). */
export function buildPhoneBoundariesFromDurations(
  ipa: string,
  durationsMs: readonly number[],
): PhoneBoundaryOverrides | undefined {
  if (!ipa.trim() || durationsMs.length < 2) return undefined;
  const clean = durationsMs.map((ms) => (Number.isFinite(ms) && ms > 0 ? Math.round(ms * 10) / 10 : 0));
  const total = clean.reduce((sum, ms) => sum + ms, 0);
  if (!(total > 0) || clean.some((ms) => ms <= 0)) return undefined;

  const segmentRatios = clean.map((ms) => ms / total);
  const ratios: Record<number, number> = {};
  let acc = 0;
  for (let i = 0; i < segmentRatios.length - 1; i++) {
    acc += segmentRatios[i];
    ratios[i + 1] = acc;
  }
  return {
    ipa,
    ratios,
    durationsMs: clean,
    segmentRatios,
  };
}

/**
 * Build updated PhoneBoundaryOverrides when the user drags internal boundary `boundaryIndex`
 * (between segment `boundaryIndex - 1` and segment `boundaryIndex`) to `boundarySample`.
 */
export function buildEditedPhoneBoundaries(
  ipa: string,
  segments: readonly Pick<SegmentAnchor, 'start_smp' | 'end_smp'>[],
  boundaryIndex: number,
  boundarySample: number,
): PhoneBoundaryOverrides | undefined {
  if (segments.length < 2 || boundaryIndex <= 0 || boundaryIndex >= segments.length) return undefined;
  const left = segments[boundaryIndex - 1];
  const right = segments[boundaryIndex];
  if (boundarySample <= left.start_smp || boundarySample >= right.end_smp) return undefined;

  const durationsMs = segments.map((seg, i) => {
    if (i === boundaryIndex - 1) return samplesToMs(boundarySample - seg.start_smp);
    if (i === boundaryIndex) return samplesToMs(seg.end_smp - boundarySample);
    return samplesToMs(seg.end_smp - seg.start_smp);
  });
  return buildPhoneBoundariesFromDurations(ipa, durationsMs);
}

/**
 * Evenly distribute available duration among non-excluded phonemes inside a single syllable,
 * keeping excluded phonemes at their current durations and respecting every segment's rigid floor.
 * Returns `null` when fewer than 2 phonemes participate in equalization (nothing to distribute).
 */
export function equalizeSyllableSegments(
  ipa: string,
  segments: readonly SegmentAnchor[],
  opts: EqualizePhoneExcludeOptions,
  minSegmentSmp: (seg: SegmentAnchor) => number,
): { boundaries: PhoneBoundaryOverrides; durationsMs: number[] } | null {
  const n = segments.length;
  if (n < 2) return null;

  const curMs = segments.map((seg) => Math.max(1, samplesToMs(seg.end_smp - seg.start_smp)));
  const floorMs = segments.map((seg) => Math.max(1, samplesToMs(minSegmentSmp(seg))));
  const totalMs = curMs.reduce((sum, ms) => sum + ms, 0);

  const flexIndices: number[] = [];
  let fixedSum = 0;
  for (let i = 0; i < n; i++) {
    if (isPhoneExcludedFromEqualize(segments[i].ipa, opts)) {
      fixedSum += curMs[i];
    } else {
      flexIndices.push(i);
    }
  }
  if (flexIndices.length < 2) return null;

  const remainingBudget = totalMs - fixedSum;
  const flexFloorSum = flexIndices.reduce((sum, i) => sum + floorMs[i], 0);
  if (remainingBudget <= flexFloorSum + 1e-3) return null;

  // Water-filling equalization: pin any segment whose rigid floor exceeds the equal share, then re-split.
  const nextMs = [...curMs];
  let active = [...flexIndices];
  let pool = remainingBudget;
  while (active.length > 0) {
    const share = pool / active.length;
    const pinned = active.filter((idx) => floorMs[idx] > share + 1e-6);
    if (!pinned.length) {
      for (const idx of active) nextMs[idx] = share;
      break;
    }
    for (const idx of pinned) {
      nextMs[idx] = floorMs[idx];
      pool -= floorMs[idx];
    }
    const pinnedSet = new Set(pinned);
    active = active.filter((idx) => !pinnedSet.has(idx));
  }

  const boundaries = buildPhoneBoundariesFromDurations(ipa, nextMs);
  if (!boundaries?.durationsMs) return null;
  return { boundaries, durationsMs: boundaries.durationsMs };
}

export interface ResolvedUserPhoneTiming {
  /** Explicit per-segment durations in ms from user boundary editing (if available). */
  durationsMs?: number[];
  /** Per-segment duration ratios summing to 1 (length === segment count). */
  segmentRatios?: number[];
  /** True when timing originates from a local row boundary edit rather than a dictionary default. */
  hasLocalEdit: boolean;
}

/**
 * Resolve per-segment user durations/ratios for arranger scheduling & preemption.
 * Local `row.phoneBoundaries` edits always take precedence over dictionary defaults and support
 * both explicit `durationsMs` and legacy partial cumulative `ratios` maps.
 */
export function resolveUserPhoneTimingInput(params: {
  editBoundaries?: PhoneBoundaryOverrides;
  rowIpa: string;
  segmentCount: number;
  spanMs: number;
  dictRatios?: readonly number[];
  /** Optional fallback segment durations (ms) used to fill unspecified boundaries in legacy partial `ratios` maps. */
  fallbackDurationsMs?: readonly number[];
}): ResolvedUserPhoneTiming {
  const { editBoundaries, rowIpa, segmentCount, spanMs, dictRatios, fallbackDurationsMs } = params;
  if (segmentCount <= 0) return { hasLocalEdit: false };

  if (editBoundaries && editBoundaries.ipa === rowIpa) {
    if (
      Array.isArray(editBoundaries.durationsMs)
      && editBoundaries.durationsMs.length === segmentCount
      && editBoundaries.durationsMs.every((d) => Number.isFinite(d) && d > 0)
    ) {
      const durationsMs = [...editBoundaries.durationsMs];
      const total = durationsMs.reduce((a, b) => a + b, 0);
      const segmentRatios =
        Array.isArray(editBoundaries.segmentRatios)
        && editBoundaries.segmentRatios.length === segmentCount
        && editBoundaries.segmentRatios.every((r) => Number.isFinite(r) && r > 0)
          ? [...editBoundaries.segmentRatios]
          : durationsMs.map((d) => d / total);
      return { durationsMs, segmentRatios, hasLocalEdit: true };
    }

    if (
      Array.isArray(editBoundaries.segmentRatios)
      && editBoundaries.segmentRatios.length === segmentCount
      && editBoundaries.segmentRatios.every((r) => Number.isFinite(r) && r > 0)
    ) {
      const sum = editBoundaries.segmentRatios.reduce((a, b) => a + b, 0);
      const segmentRatios = editBoundaries.segmentRatios.map((r) => r / sum);
      const durationsMs = segmentRatios.map((r) => Math.max(12, Math.round(spanMs * r * 10) / 10));
      return { durationsMs, segmentRatios, hasLocalEdit: true };
    }

    // Legacy partial `ratios: Record<number, number>` compatibility (cumulative positions at indices 1..N-1).
    const rawRatios = editBoundaries.ratios;
    if (rawRatios && Object.keys(rawRatios).length > 0 && segmentCount >= 2) {
      const fallbackSum = fallbackDurationsMs?.length === segmentCount
        ? fallbackDurationsMs.reduce((a, b) => a + Math.max(1, b), 0)
        : 0;
      const defaultCum: number[] = [0];
      if (fallbackSum > 0 && fallbackDurationsMs) {
        let acc = 0;
        for (let i = 0; i < segmentCount; i++) {
          acc += Math.max(1, fallbackDurationsMs[i]) / fallbackSum;
          defaultCum.push(i === segmentCount - 1 ? 1 : acc);
        }
      } else {
        for (let i = 1; i <= segmentCount; i++) defaultCum.push(i / segmentCount);
      }

      const cum: number[] = [0];
      for (let i = 1; i < segmentCount; i++) {
        const val = rawRatios[i];
        cum.push(typeof val === 'number' && Number.isFinite(val) ? val : defaultCum[i]);
      }
      cum.push(1);

      let valid = true;
      const segmentRatios: number[] = [];
      for (let i = 0; i < segmentCount; i++) {
        const diff = cum[i + 1] - cum[i];
        if (!(diff > 1e-4)) {
          valid = false;
          break;
        }
        segmentRatios.push(diff);
      }
      if (valid) {
        const durationsMs = segmentRatios.map((r) => Math.max(12, Math.round(spanMs * r * 10) / 10));
        return { durationsMs, segmentRatios, hasLocalEdit: true };
      }
    }
  }

  if (
    Array.isArray(dictRatios)
    && dictRatios.length === segmentCount
    && dictRatios.every((r) => Number.isFinite(r) && r > 0)
  ) {
    const sum = dictRatios.reduce((a, b) => a + b, 0);
    if (sum > 0) {
      return {
        segmentRatios: dictRatios.map((r) => r / sum),
        hasLocalEdit: false,
      };
    }
  }

  return { hasLocalEdit: false };
}
