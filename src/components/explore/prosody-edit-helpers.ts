import {
  PHONATION_REGIME_LABELS,
  SAMPLE_RATE_HZ,
  activePhonationAnchorAt,
  isValidF0Hz,
  msToSamples,
  samplesToMs,
  type Clip,
  type F0PinPoint,
  type F0PinSegment,
  type PhonationAnchor,
  type SegmentAnchor,
  type Syllable,
  type VcProject,
} from '@vocalcut/core';
import { t } from '@/i18n';
import {
  evaluateControlPitch,
  type UnmarkedIpaPitchMode,
} from '@/components/research/control-pitch';
import { phoneTraits } from '@/data/ipa-segments';
import { isSegmentVoicedAt } from '@/data/speech-timing';
import { resolveAnchorM33Source14, voqsProfile } from '@/data/voqs-library';

export const MIN_STOP_CLOSURE_MS = 10;
export const MIN_STOP_RELEASE_MS = 1;
export const MIN_NON_STOP_PHONE_MS = 15;
export const MAX_SINGLE_PHONE_MS = 5000;
export const MIN_EDITABLE_F0_HZ = 20;
export const MAX_EDITABLE_F0_HZ = 3200;
export const PHYSICAL_VTL_F0_RANGE = { min: 40, max: 600 } as const;

export interface ExplorePitchEvalOptions {
  speechRegisterRatio?: number;
  synthMode?: 'neural' | 'physical';
  unmarkedPitchMode?: UnmarkedIpaPitchMode;
  includePianoNotes?: boolean;
}

export interface ExploreVoqsRegion {
  key: string;
  startSmp: number;
  endSmp: number;
  symbol: string;
  label: string;
  voiceless: boolean;
  kind: 'falsetto' | 'creaky' | 'voiceless' | 'other';
}

export interface FlatExplorePhone {
  flatIndex: number;
  syllableId: string;
  syllableIndex: number;
  segmentIndex: number;
  segment: SegmentAnchor;
  minMs: number;
  durationMs: number;
}

export function cloneExploreClip(clip: Clip): Clip {
  return JSON.parse(JSON.stringify(clip)) as Clip;
}

function sortedClipPhonationAnchors(clip: Clip): PhonationAnchor[] {
  return Object.values(clip.annotation_controls?.phonation_anchors ?? {}).sort((a, b) => a.t_smp - b.t_smp);
}

function normalizeRegisterRatio(ratio?: number): number {
  return typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

function interpolatePinHzAt(points: readonly F0PinPoint[], tSmp: number): number {
  if (!points.length) return 165;
  if (tSmp <= points[0].t_smp) return points[0].f0_hz;
  const last = points[points.length - 1];
  if (tSmp >= last.t_smp) return last.f0_hz;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const cur = points[i];
    if (tSmp <= cur.t_smp) {
      const span = Math.max(1, cur.t_smp - prev.t_smp);
      const u = Math.max(0, Math.min(1, (tSmp - prev.t_smp) / span));
      return prev.f0_hz + u * (cur.f0_hz - prev.f0_hz);
    }
  }
  return last.f0_hz;
}

function stripPinsOverlappingRange(
  pins: readonly F0PinSegment[],
  startSmp: number,
  endSmp: number,
): F0PinSegment[] {
  const out: F0PinSegment[] = [];
  for (const pin of pins) {
    if (pin.end_smp <= startSmp || pin.start_smp >= endSmp) {
      out.push(pin);
      continue;
    }
    const sorted = [...pin.points].sort((a, b) => a.t_smp - b.t_smp);
    if (pin.start_smp < startSmp) {
      const leftPts = sorted.filter((pt) => pt.t_smp < startSmp);
      const edgeSmp = Math.max(pin.start_smp + 1, startSmp - 1);
      if (leftPts.length > 0 && leftPts[leftPts.length - 1].t_smp < edgeSmp) {
        leftPts.push({
          t_smp: edgeSmp,
          f0_hz: Number(interpolatePinHzAt(sorted, startSmp).toFixed(2)),
        });
      }
      if (leftPts.length >= 2) {
        out.push({
          ...pin,
          id: `${pin.id}-L`,
          start_smp: leftPts[0].t_smp,
          end_smp: leftPts[leftPts.length - 1].t_smp,
          points: leftPts,
        });
      }
    }
    if (pin.end_smp > endSmp) {
      const rightPts = sorted.filter((pt) => pt.t_smp > endSmp);
      const edgeSmp = Math.min(pin.end_smp - 1, endSmp + 1);
      if (rightPts.length > 0 && rightPts[0].t_smp > edgeSmp) {
        rightPts.unshift({
          t_smp: edgeSmp,
          f0_hz: Number(interpolatePinHzAt(sorted, endSmp).toFixed(2)),
        });
      }
      if (rightPts.length >= 2) {
        out.push({
          ...pin,
          id: `${pin.id}-R`,
          start_smp: rightPts[0].t_smp,
          end_smp: rightPts[rightPts.length - 1].t_smp,
          points: rightPts,
        });
      }
    }
  }
  return out;
}

function isPureVoicelessVoqsAnchor(anchor: PhonationAnchor | undefined): boolean {
  if (!anchor) return false;
  const hasExplicitNonModal = anchor.regime !== 'modal' || Boolean(anchor.voqs?.symbol && anchor.voqs.symbol !== 'V');
  if (!hasExplicitNonModal) return false;
  const resolved = resolveAnchorM33Source14(anchor);
  const blend = Number.isFinite(anchor.blend) ? anchor.blend : 1;
  return Boolean(resolved?.isVoicelessTarget && blend >= 0.35);
}

export function isExploreSampleVoiced(
  clip: Clip,
  seg: SegmentAnchor | undefined,
  sampleSmp: number,
  anchors?: readonly PhonationAnchor[],
): boolean {
  if (seg) {
    if (seg.start_smp > sampleSmp || !isSegmentVoicedAt(seg, sampleSmp)) {
      return false;
    }
  } else if (clip.syllable_order.length > 0) {
    return false;
  }
  const active = activePhonationAnchorAt(anchors ?? sortedClipPhonationAnchors(clip), sampleSmp);
  if (isPureVoicelessVoqsAnchor(active)) return false;
  return true;
}

export function extractExploreVoqsRegions(clip: Clip): ExploreVoqsRegion[] {
  const anchors = sortedClipPhonationAnchors(clip);
  const endSmp = Math.max(0, clip.end_smp);
  const regions: ExploreVoqsRegion[] = [];

  for (let i = 0; i < anchors.length; i++) {
    const anchor = anchors[i];
    const next = anchors[i + 1];
    const start = Math.max(0, anchor.t_smp);
    const stop = Math.min(endSmp, next?.t_smp ?? endSmp);
    if (stop <= start) continue;

    const rawSymbol = anchor.voqs?.symbol;
    const isModalDefault = anchor.regime === 'modal' && (!rawSymbol || rawSymbol === 'V');
    if (isModalDefault) continue;

    const symbol =
      rawSymbol ??
      (anchor.regime === 'falsetto'
        ? 'F'
        : anchor.regime === 'whisper'
          ? 'W'
          : anchor.regime === 'creaky'
            ? 'V̰'
            : anchor.regime === 'breathy'
              ? 'V̤'
              : 'V͈');
    const voiceless = isPureVoicelessVoqsAnchor(anchor);
    const normSym = symbol.normalize('NFD');
    const kind: ExploreVoqsRegion['kind'] =
      anchor.regime === 'falsetto' || normSym.startsWith('F')
        ? 'falsetto'
        : voiceless
          ? 'voiceless'
          : anchor.regime === 'creaky' || symbol === 'C' || symbol === 'C!' || normSym.includes('\u0330')
            ? 'creaky'
            : 'other';
    const label =
      voqsProfile(symbol)?.label ??
      PHONATION_REGIME_LABELS[anchor.regime]?.split(' · ')[0] ??
      symbol;

    regions.push({
      key: `voqs_${i}_${start}_${stop}`,
      startSmp: start,
      endSmp: stop,
      symbol,
      label,
      voiceless,
      kind,
    });
  }

  // Merge segment-level IPA creaky diacritics (`◌̰`) not already inside an explicit VoQS region
  const rawCreakySegs: Array<{ startSmp: number; endSmp: number }> = [];
  for (const sid of clip.syllable_order) {
    const syl = clip.syllables[sid];
    if (!syl) continue;
    for (const seg of syl.segments) {
      if (seg.role === 'rest' || seg.voiced === false || seg.end_smp <= seg.start_smp) continue;
      if (!phoneTraits(seg.ipa).creaky) continue;
      const mid = Math.floor((seg.start_smp + seg.end_smp) / 2);
      const insideExplicit = regions.some((r) => mid >= r.startSmp && mid < r.endSmp);
      if (!insideExplicit) {
        rawCreakySegs.push({ startSmp: seg.start_smp, endSmp: seg.end_smp });
      }
    }
  }
  rawCreakySegs.sort((a, b) => a.startSmp - b.startSmp);
  const mergeGapSmp = msToSamples(5);
  const mergedCreaky: Array<{ startSmp: number; endSmp: number }> = [];
  for (const seg of rawCreakySegs) {
    const prev = mergedCreaky.at(-1);
    if (prev && seg.startSmp <= prev.endSmp + mergeGapSmp) {
      prev.endSmp = Math.max(prev.endSmp, seg.endSmp);
    } else {
      mergedCreaky.push({ ...seg });
    }
  }
  mergedCreaky.forEach((span, idx) => {
    regions.push({
      key: `diac_creak_${idx}_${span.startSmp}_${span.endSmp}`,
      startSmp: span.startSmp,
      endSmp: span.endSmp,
      symbol: '◌̰',
      label: t('explore.prosody.creakyDiacriticLabel'),
      voiceless: false,
      kind: 'creaky',
    });
  });

  return regions.sort((a, b) => a.startSmp - b.startSmp);
}

export function getSegmentMinDurationMs(seg: SegmentAnchor): number {
  if (seg.stop_timing) {
    return MIN_STOP_CLOSURE_MS + MIN_STOP_RELEASE_MS;
  }
  return MIN_NON_STOP_PHONE_MS;
}

export function flattenExplorePhones(clip: Clip): FlatExplorePhone[] {
  const result: FlatExplorePhone[] = [];
  let flatIndex = 0;
  clip.syllable_order.forEach((sylId, syllableIndex) => {
    const syl = clip.syllables[sylId];
    if (!syl) return;
    syl.segments.forEach((seg, segmentIndex) => {
      result.push({
        flatIndex: flatIndex++,
        syllableId: sylId,
        syllableIndex,
        segmentIndex,
        segment: seg,
        minMs: getSegmentMinDurationMs(seg),
        durationMs: Math.round(samplesToMs(Math.max(1, seg.end_smp - seg.start_smp))),
      });
    });
  });
  return result;
}

function updateClipTimelineWithAnchorMap(
  clip: Clip,
  oldDurationSmp: number,
  anchors: Array<{ oldStart: number; oldEnd: number; newStart: number; newEnd: number }>,
): void {
  const newDurationSmp = Math.max(msToSamples(15), anchors.at(-1)?.newEnd ?? oldDurationSmp);
  clip.end_smp = newDurationSmp;

  const mapTime = (oldT: number): number => {
    if (anchors.length === 0 || oldDurationSmp <= 0) return Math.round(oldT);
    const t = Math.max(0, Math.min(oldDurationSmp, oldT));
    for (const a of anchors) {
      if (t <= a.oldEnd || a === anchors.at(-1)) {
        const oldSpan = Math.max(1, a.oldEnd - a.oldStart);
        const u = Math.max(0, Math.min(1, (t - a.oldStart) / oldSpan));
        return Math.round(a.newStart + u * (a.newEnd - a.newStart));
      }
    }
    return Math.round((t / oldDurationSmp) * newDurationSmp);
  };

  if (clip.annotation_controls?.f0_pins?.length) {
    clip.annotation_controls.f0_pins = clip.annotation_controls.f0_pins.map((seg) => {
      const points = seg.points
        .map((pt) => ({ t_smp: Math.max(0, Math.min(newDurationSmp, mapTime(pt.t_smp))), f0_hz: pt.f0_hz }))
        .sort((a, b) => a.t_smp - b.t_smp);
      return {
        ...seg,
        start_smp: points[0]?.t_smp ?? 0,
        end_smp: points.at(-1)?.t_smp ?? newDurationSmp,
        points,
      };
    });
  }
  if (clip.annotation_controls?.phonation_anchors) {
    for (const key of Object.keys(clip.annotation_controls.phonation_anchors)) {
      const anchor = clip.annotation_controls.phonation_anchors[key];
      anchor.t_smp = Math.max(0, Math.min(newDurationSmp, mapTime(anchor.t_smp)));
    }
  }
}

export type ClipEditResult =
  | { ok: true; clip: Clip }
  | {
      ok: false;
      error: {
        code: 'out_of_range';
        field: string;
        value: number;
        allowed: { min: number; max: number; unit: string };
        hint: string;
      };
    };

/**
 * Update a single phoneme's duration in milliseconds, shifting subsequent segments and syllables
 * cleanly on the 48 kHz integer sample grid without silent clamping.
 */
function applySegmentStopTiming(seg: SegmentAnchor, rawDurationMs: number): void {
  if (!seg.stop_timing) return;
  // Preserve physical closure (>=10ms) & release (>=1ms) lower bounds; distribute remainder to aspiration or closure
  const releaseMs = Math.max(
    MIN_STOP_RELEASE_MS,
    Math.min(seg.stop_timing.release_ms ?? MIN_STOP_RELEASE_MS, rawDurationMs - MIN_STOP_CLOSURE_MS),
  );
  const closureMs = Math.max(
    MIN_STOP_CLOSURE_MS,
    Math.min(seg.stop_timing.closure_ms ?? MIN_STOP_CLOSURE_MS, rawDurationMs - releaseMs),
  );
  const remMs = Math.max(0, rawDurationMs - closureMs - releaseMs);
  seg.stop_timing.release_ms = Number(releaseMs.toFixed(2));
  if ((seg.stop_timing.aspiration_ms ?? 0) > 0) {
    seg.stop_timing.closure_ms = Number(closureMs.toFixed(2));
    seg.stop_timing.aspiration_ms = Math.round(remMs);
  } else {
    seg.stop_timing.closure_ms = Math.round(closureMs + remMs);
  }
  seg.stop_timing.vot_ms = seg.stop_timing.release_ms + (seg.stop_timing.aspiration_ms ?? 0);
}

export function resizeClipPhoneDurationMs(clip: Clip, flatIndex: number, rawDurationMs: number): ClipEditResult {
  const flat = flattenExplorePhones(clip);
  const target = flat[flatIndex];
  if (!target) {
    return {
      ok: false,
      error: {
        code: 'out_of_range',
        field: 'phoneme_index',
        value: flatIndex,
        allowed: { min: 0, max: Math.max(0, flat.length - 1), unit: 'index' },
        hint: t('explore.prosody.errPhoneNotFound'),
      },
    };
  }
  const minMs = target.minMs;
  if (!Number.isFinite(rawDurationMs) || rawDurationMs < minMs || rawDurationMs > MAX_SINGLE_PHONE_MS) {
    return {
      ok: false,
      error: {
        code: 'out_of_range',
        field: 'duration_ms',
        value: rawDurationMs,
        allowed: { min: minMs, max: MAX_SINGLE_PHONE_MS, unit: 'ms' },
        hint: target.segment.stop_timing
          ? t('explore.prosody.errStopDurRange', {
              ipa: target.segment.ipa,
              closure: MIN_STOP_CLOSURE_MS,
              release: MIN_STOP_RELEASE_MS,
              min: minMs,
              max: MAX_SINGLE_PHONE_MS,
            })
          : t('explore.prosody.errPhoneDurRange', {
              ipa: target.segment.ipa,
              min: minMs,
              max: MAX_SINGLE_PHONE_MS,
            }),
      },
    };
  }

  const next = cloneExploreClip(clip);
  const oldTotalSmp = Math.max(1, next.end_smp);
  const newDurSmp = msToSamples(rawDurationMs);
  const oldSegSmp = Math.max(1, target.segment.end_smp - target.segment.start_smp);
  const deltaSmp = newDurSmp - oldSegSmp;

  const anchors: Array<{ oldStart: number; oldEnd: number; newStart: number; newEnd: number }> = [];
  let passedTarget = false;

  for (const sylId of next.syllable_order) {
    const syl = next.syllables[sylId];
    if (!syl) continue;
    const sylOldStart = syl.start_smp;
    const sylOldEnd = syl.end_smp;
    if (passedTarget) {
      syl.start_smp += deltaSmp;
      syl.end_smp += deltaSmp;
    } else if (sylId === target.syllableId) {
      syl.end_smp += deltaSmp;
    }

    for (let sIdx = 0; sIdx < syl.segments.length; sIdx++) {
      const seg = syl.segments[sIdx];
      const oStart = seg.start_smp;
      const oEnd = seg.end_smp;
      if (sylId === target.syllableId && sIdx === target.segmentIndex) {
        seg.end_smp = seg.start_smp + newDurSmp;
        applySegmentStopTiming(seg, rawDurationMs);
        passedTarget = true;
      } else if (passedTarget) {
        seg.start_smp += deltaSmp;
        seg.end_smp += deltaSmp;
      }
      anchors.push({ oldStart: oStart, oldEnd: oEnd, newStart: seg.start_smp, newEnd: seg.end_smp });
    }

    // Re-scale syllable QTA target anchor timestamps proportionally to syllable stretch
    if (sylId === target.syllableId && Array.isArray(syl.targets)) {
      const oSpan = Math.max(1, sylOldEnd - sylOldStart);
      const nSpan = Math.max(1, syl.end_smp - syl.start_smp);
      for (const t of syl.targets) {
        const uStart = (t.start_smp - sylOldStart) / oSpan;
        const uEnd = (t.end_smp - sylOldStart) / oSpan;
        t.start_smp = Math.round(syl.start_smp + uStart * nSpan);
        t.end_smp = Math.max(t.start_smp + 1, Math.round(syl.start_smp + uEnd * nSpan));
      }
    } else if (passedTarget && Array.isArray(syl.targets)) {
      for (const t of syl.targets) {
        t.start_smp += deltaSmp;
        t.end_smp += deltaSmp;
      }
    }
  }

  updateClipTimelineWithAnchorMap(next, oldTotalSmp, anchors);
  return { ok: true, clip: next };
}

/**
 * Extract editable F0 knot points from `clip.annotation_controls.f0_pins`, or initialize
 * a clean multi-point contour sampled from the clip's underlying full pitch trajectory.
 */
export function extractEditableF0Points(
  clip: Clip,
  fallbackF0Hz = 165,
  opts?: ExplorePitchEvalOptions,
): F0PinPoint[] {
  const existing = clip.annotation_controls?.f0_pins?.flatMap((seg) => seg.points) ?? [];
  if (existing.length >= 2 && !opts) {
    return existing
      .map((p) => ({ t_smp: Math.round(p.t_smp), f0_hz: Number(p.f0_hz.toFixed(1)) }))
      .sort((a, b) => a.t_smp - b.t_smp);
  }
  const endSmp = Math.max(msToSamples(40), clip.end_smp);
  const count = Math.max(3, Math.min(12, clip.syllable_order.length * 2 + 1));
  const sampled = sampleClipF0Curve(clip, fallbackF0Hz, 480, opts);
  if (sampled.length >= 2) {
    const points: F0PinPoint[] = [];
    for (let i = 0; i < count; i++) {
      const idx = Math.round((i / (count - 1)) * (sampled.length - 1));
      const pt = sampled[idx];
      const f0 = Number.isFinite(pt.f0_hz) && pt.f0_hz > 0 ? pt.f0_hz : fallbackF0Hz;
      const tSmp = i === count - 1 ? endSmp : Math.round(pt.t_smp);
      points.push({ t_smp: tSmp, f0_hz: Number(f0.toFixed(1)) });
    }
    return points;
  }

  const points: F0PinPoint[] = [];
  for (let i = 0; i < count; i++) {
    const tSmp = Math.round((i / (count - 1)) * endSmp);
    points.push({ t_smp: tSmp, f0_hz: Number(fallbackF0Hz.toFixed(1)) });
  }
  return points;
}

/**
 * Sample a clip's active synthesis F0 contour via `evaluateControlPitch` across `[0, clip.end_smp]`,
 * including qTA targets, F0 pins, speaker register ratio, unmarked natural intonation, vibrato,
 * speech micro-flutter, and VoQS falsetto/creaky/diacritic register shifts.
 */
export function sampleClipF0Curve(
  clip: Clip,
  fallbackF0Hz = 165,
  stepSmp = 480,
  opts?: ExplorePitchEvalOptions,
): F0PinPoint[] {
  const safeFallback = Number.isFinite(fallbackF0Hz) && fallbackF0Hz > 0 ? fallbackF0Hz : 165;
  const endSmp = Math.max(msToSamples(20), clip.end_smp);
  const safeStep = Math.max(120, Math.round(stepSmp));
  const controls = clip.annotation_controls;
  const syllables = clip.syllable_order
    .map((id) => clip.syllables[id])
    .filter((s): s is Syllable => Boolean(s));
  const anchors = sortedClipPhonationAnchors(clip);

  const syntheticProject = {
    f0_pins: controls?.f0_pins ?? [],
    vibrato: controls?.vibrato,
    perturbation: controls?.perturbation,
    phonation_anchor_order: anchors.map((a) => a.id),
    phonation_anchors: controls?.phonation_anchors ?? {},
  } as unknown as VcProject;

  const evaluated = evaluateControlPitch(
    syntheticProject,
    syllables,
    endSmp,
    safeFallback,
    true,
    opts?.includePianoNotes ?? true,
    anchors,
    {
      speechRegisterRatio: opts?.speechRegisterRatio,
      synthMode: opts?.synthMode ?? 'neural',
      unmarkedPitchMode: opts?.unmarkedPitchMode,
    },
  );

  if (evaluated.ok && evaluated.value.times_smp.length >= 2) {
    const basePts: F0PinPoint[] = evaluated.value.times_smp.map((t, i) => {
      const hz = evaluated.value.f0_hz[i];
      return {
        t_smp: Math.round(t),
        f0_hz: Number((Number.isFinite(hz) && hz > 0 ? hz : safeFallback).toFixed(2)),
      };
    });
    const last = basePts.at(-1);
    if (last && last.t_smp < endSmp) {
      basePts.push({ t_smp: endSmp, f0_hz: last.f0_hz });
    }
    if (safeStep === 480) return basePts;

    const resampled: F0PinPoint[] = [];
    for (let t = 0; t < endSmp; t += safeStep) {
      resampled.push({
        t_smp: t,
        f0_hz: Number(interpolatePinHzAt(basePts, t).toFixed(2)),
      });
    }
    resampled.push({
      t_smp: endSmp,
      f0_hz: Number(interpolatePinHzAt(basePts, endSmp).toFixed(2)),
    });
    return resampled;
  }

  const out: F0PinPoint[] = [];
  for (let t = 0; t < endSmp; t += safeStep) {
    out.push({ t_smp: t, f0_hz: Number(safeFallback.toFixed(2)) });
  }
  out.push({ t_smp: endSmp, f0_hz: Number(safeFallback.toFixed(2)) });
  return out;
}

export function applyFreehandF0Stroke(
  clip: Clip,
  strokePts: readonly F0PinPoint[],
  opts?: {
    fallbackF0Hz?: number;
    physicalMode?: boolean;
    speechRegisterRatio?: number;
    synthMode?: 'neural' | 'physical';
  },
): ClipEditResult {
  const isPhysical = Boolean(opts?.physicalMode || opts?.synthMode === 'physical');
  const f0Bounds = isPhysical
    ? PHYSICAL_VTL_F0_RANGE
    : { min: MIN_EDITABLE_F0_HZ, max: MAX_EDITABLE_F0_HZ };

  for (const pt of strokePts) {
    if (!Number.isFinite(pt.f0_hz) || pt.f0_hz < f0Bounds.min || pt.f0_hz > f0Bounds.max) {
      return {
        ok: false,
        error: {
          code: 'out_of_range',
          field: 'f0_hz',
          value: pt.f0_hz,
          allowed: { min: f0Bounds.min, max: f0Bounds.max, unit: 'Hz' },
          hint: isPhysical
            ? t('explore.prosody.errPhysicalF0Range', { min: f0Bounds.min, max: f0Bounds.max })
            : t('explore.prosody.errNeuralF0Range', { min: f0Bounds.min, max: f0Bounds.max }),
        },
      };
    }
  }

  const sorted = strokePts
    .map((pt) => ({
      t_smp: Math.max(0, Math.min(clip.end_smp, Math.round(pt.t_smp))),
      f0_hz: Number(pt.f0_hz.toFixed(2)),
    }))
    .sort((a, b) => a.t_smp - b.t_smp);

  const deduped: F0PinPoint[] = [];
  for (const pt of sorted) {
    const prev = deduped.at(-1);
    if (prev && prev.t_smp === pt.t_smp) {
      prev.f0_hz = pt.f0_hz;
    } else {
      deduped.push(pt);
    }
  }

  if (deduped.length < 2 || deduped[deduped.length - 1].t_smp <= deduped[0].t_smp) {
    return {
      ok: false,
      error: {
        code: 'out_of_range',
        field: 'f0_stroke',
        value: deduped.length,
        allowed: { min: 2, max: 10000, unit: 'points' },
        hint: t('explore.prosody.errF0StrokeShort'),
      },
    };
  }

  // Light 3-point smoothing on interior stroke points while preserving exact stroke endpoints
  const smoothed = deduped.map((pt, idx) => {
    if (idx === 0 || idx === deduped.length - 1) return pt;
    const hz = 0.25 * deduped[idx - 1].f0_hz + 0.5 * pt.f0_hz + 0.25 * deduped[idx + 1].f0_hz;
    return { t_smp: pt.t_smp, f0_hz: Number(hz.toFixed(2)) };
  });

  // Store drawn points in pre-register-ratio pin coordinates so evaluateControlPitch renders exact drawn Hz
  const ratio = normalizeRegisterRatio(opts?.speechRegisterRatio);
  const convertedSmoothed: F0PinPoint[] = [];
  for (const pt of smoothed) {
    const pinHz = Number((pt.f0_hz / ratio).toFixed(2));
    if (!isValidF0Hz(pinHz)) {
      return {
        ok: false,
        error: {
          code: 'out_of_range',
          field: 'f0_hz',
          value: pinHz,
          allowed: { min: f0Bounds.min, max: f0Bounds.max, unit: 'Hz' },
          hint: t('explore.prosody.errF0StrokeOutOfRange'),
        },
      };
    }
    convertedSmoothed.push({ t_smp: pt.t_smp, f0_hz: pinHz });
  }

  const next = cloneExploreClip(clip);
  const strokeStart = convertedSmoothed[0].t_smp;
  const strokeEnd = convertedSmoothed[convertedSmoothed.length - 1].t_smp;
  const existingPins = next.annotation_controls?.f0_pins ?? [];
  const splicedPins = stripPinsOverlappingRange(existingPins, strokeStart, strokeEnd);
  splicedPins.push({
    id: `pin_explore_${strokeStart}_${strokeEnd}_${existingPins.length}`,
    start_smp: strokeStart,
    end_smp: strokeEnd,
    transition_ms: 30,
    exit_fit_ms: 35,
    points: convertedSmoothed,
  });
  splicedPins.sort((a, b) => a.start_smp - b.start_smp);

  next.annotation_controls = {
    phonation_anchor_order: next.annotation_controls?.phonation_anchor_order ?? [],
    phonation_anchors: next.annotation_controls?.phonation_anchors ?? {},
    ...(next.annotation_controls?.vibrato ? { vibrato: next.annotation_controls.vibrato } : {}),
    ...(next.annotation_controls?.perturbation ? { perturbation: next.annotation_controls.perturbation } : {}),
    f0_pins: splicedPins,
  };
  return { ok: true, clip: next };
}

export function setClipF0Points(
  clip: Clip,
  points: readonly F0PinPoint[],
  opts?: { physicalMode?: boolean },
): ClipEditResult {
  const f0Bounds = opts?.physicalMode
    ? PHYSICAL_VTL_F0_RANGE
    : { min: MIN_EDITABLE_F0_HZ, max: MAX_EDITABLE_F0_HZ };

  for (const pt of points) {
    if (!Number.isFinite(pt.f0_hz) || pt.f0_hz < f0Bounds.min || pt.f0_hz > f0Bounds.max) {
      return {
        ok: false,
        error: {
          code: 'out_of_range',
          field: 'f0_hz',
          value: pt.f0_hz,
          allowed: { min: f0Bounds.min, max: f0Bounds.max, unit: 'Hz' },
          hint: opts?.physicalMode
            ? t('explore.prosody.errPhysicalF0Range', { min: f0Bounds.min, max: f0Bounds.max })
            : t('explore.prosody.errNeuralF0Range', { min: f0Bounds.min, max: f0Bounds.max }),
        },
      };
    }
  }
  const sorted = points
    .map((pt) => ({
      t_smp: Math.max(0, Math.min(clip.end_smp, Math.round(pt.t_smp))),
      f0_hz: Number(pt.f0_hz.toFixed(2)),
    }))
    .sort((a, b) => a.t_smp - b.t_smp);

  // Deduplicate identical sample timestamps preserving the latest edited value
  const deduped: F0PinPoint[] = [];
  for (const pt of sorted) {
    const prev = deduped.at(-1);
    if (prev && prev.t_smp === pt.t_smp) {
      prev.f0_hz = pt.f0_hz;
    } else {
      deduped.push({ ...pt });
    }
  }
  if (deduped.length < 2) {
    const endSmp = Math.max(msToSamples(20), clip.end_smp);
    const baseHz = deduped[0]?.f0_hz ?? 165;
    deduped.splice(0, deduped.length, { t_smp: 0, f0_hz: baseHz }, { t_smp: endSmp, f0_hz: baseHz });
  }

  const next = cloneExploreClip(clip);
  const seg: F0PinSegment = {
    id: 'explore-f0-pin',
    start_smp: deduped[0].t_smp,
    end_smp: deduped.at(-1)!.t_smp,
    transition_ms: 0,
    exit_fit_ms: 0,
    points: deduped,
  };
  next.annotation_controls = {
    phonation_anchor_order: next.annotation_controls?.phonation_anchor_order ?? [],
    phonation_anchors: next.annotation_controls?.phonation_anchors ?? {},
    ...(next.annotation_controls?.vibrato ? { vibrato: next.annotation_controls.vibrato } : {}),
    ...(next.annotation_controls?.perturbation ? { perturbation: next.annotation_controls.perturbation } : {}),
    f0_pins: [seg],
  };
  return { ok: true, clip: next };
}

export function transposeClipF0Semitones(
  clip: Clip,
  semitones: number,
  fallbackF0Hz = 165,
  physicalMode = false,
  opts?: ExplorePitchEvalOptions,
): ClipEditResult {
  const effectiveSynthMode = opts?.synthMode ?? (physicalMode ? 'physical' : 'neural');
  const isPhysical = physicalMode || effectiveSynthMode === 'physical';
  const f0Bounds = isPhysical
    ? PHYSICAL_VTL_F0_RANGE
    : { min: MIN_EDITABLE_F0_HZ, max: MAX_EDITABLE_F0_HZ };
  const ratio = normalizeRegisterRatio(opts?.speechRegisterRatio);
  const effectiveCurve = sampleClipF0Curve(clip, fallbackF0Hz, 480, {
    ...opts,
    synthMode: effectiveSynthMode,
    speechRegisterRatio: ratio,
  });

  const mul = Math.pow(2, semitones / 12);
  const pinPoints: F0PinPoint[] = [];
  for (const p of effectiveCurve) {
    const shiftedEffectiveHz = Number((p.f0_hz * mul).toFixed(2));
    if (!Number.isFinite(shiftedEffectiveHz) || shiftedEffectiveHz < f0Bounds.min || shiftedEffectiveHz > f0Bounds.max) {
      return {
        ok: false,
        error: {
          code: 'out_of_range',
          field: 'f0_hz',
          value: shiftedEffectiveHz,
          allowed: { min: f0Bounds.min, max: f0Bounds.max, unit: 'Hz' },
          hint: isPhysical
            ? t('explore.prosody.errPhysicalF0Transpose', { min: f0Bounds.min, max: f0Bounds.max })
            : t('explore.prosody.errNeuralF0Transpose', { min: f0Bounds.min, max: f0Bounds.max }),
        },
      };
    }
    const pinHz = Number((shiftedEffectiveHz / ratio).toFixed(2));
    if (!isValidF0Hz(pinHz)) {
      return {
        ok: false,
        error: {
          code: 'out_of_range',
          field: 'f0_hz',
          value: pinHz,
          allowed: { min: f0Bounds.min, max: f0Bounds.max, unit: 'Hz' },
          hint: t('explore.prosody.errF0TransposeOutOfRange'),
        },
      };
    }
    pinPoints.push({ t_smp: p.t_smp, f0_hz: pinHz });
  }

  const next = cloneExploreClip(clip);
  const seg: F0PinSegment = {
    id: 'pin_explore_transpose',
    start_smp: pinPoints[0]?.t_smp ?? 0,
    end_smp: pinPoints.at(-1)?.t_smp ?? clip.end_smp,
    transition_ms: 0,
    exit_fit_ms: 0,
    points: pinPoints,
  };
  next.annotation_controls = {
    phonation_anchor_order: next.annotation_controls?.phonation_anchor_order ?? [],
    phonation_anchors: next.annotation_controls?.phonation_anchors ?? {},
    ...(next.annotation_controls?.vibrato ? { vibrato: next.annotation_controls.vibrato } : {}),
    ...(next.annotation_controls?.perturbation ? { perturbation: next.annotation_controls.perturbation } : {}),
    f0_pins: [seg],
  };
  return { ok: true, clip: next };
}

export function scaleClipDurationFactor(clip: Clip, factor: number): ClipEditResult {
  if (!Number.isFinite(factor) || factor < 0.25 || factor > 4) {
    return {
      ok: false,
      error: {
        code: 'out_of_range',
        field: 'duration_scale',
        value: factor,
        allowed: { min: 0.25, max: 4, unit: '×' },
        hint: t('explore.prosody.errSpeedRange'),
      },
    };
  }
  const flat = flattenExplorePhones(clip);
  const scaledMsByIndex = new Map<string, number>();
  for (const item of flat) {
    const scaledMs = Math.round(item.durationMs * factor);
    if (!Number.isFinite(scaledMs) || scaledMs < item.minMs || scaledMs > MAX_SINGLE_PHONE_MS) {
      return {
        ok: false,
        error: {
          code: 'out_of_range',
          field: 'duration_ms',
          value: scaledMs,
          allowed: { min: item.minMs, max: MAX_SINGLE_PHONE_MS, unit: 'ms' },
          hint: item.segment.stop_timing
            ? t('explore.prosody.errScaledStopDurRange', {
                ipa: item.segment.ipa,
                closure: MIN_STOP_CLOSURE_MS,
                release: MIN_STOP_RELEASE_MS,
                min: item.minMs,
                max: MAX_SINGLE_PHONE_MS,
              })
            : t('explore.prosody.errScaledPhoneDurRange', {
                ipa: item.segment.ipa,
                min: item.minMs,
                max: MAX_SINGLE_PHONE_MS,
              }),
        },
      };
    }
    scaledMsByIndex.set(`${item.syllableId}:${item.segmentIndex}`, scaledMs);
  }

  const working = cloneExploreClip(clip);
  const oldTotalSmp = Math.max(1, working.end_smp);
  const anchors: Array<{ oldStart: number; oldEnd: number; newStart: number; newEnd: number }> = [];
  let prevOldEnd = 0;
  let cursorSmp = 0;

  for (const sylId of working.syllable_order) {
    const syl = working.syllables[sylId];
    if (!syl) continue;
    const sylOldStart = syl.start_smp;
    const sylOldEnd = syl.end_smp;
    if (syl.segments.length > 0) {
      const gapBeforeFirst = Math.max(0, syl.segments[0].start_smp - prevOldEnd);
      cursorSmp += Math.round(gapBeforeFirst * factor);
      syl.start_smp = cursorSmp;
      for (let sIdx = 0; sIdx < syl.segments.length; sIdx++) {
        const seg = syl.segments[sIdx];
        const oStart = seg.start_smp;
        const oEnd = seg.end_smp;
        if (sIdx > 0) {
          cursorSmp += Math.max(0, Math.round((oStart - prevOldEnd) * factor));
        }
        const targetMs = scaledMsByIndex.get(`${sylId}:${sIdx}`) ?? Math.round(samplesToMs(Math.max(1, oEnd - oStart)) * factor);
        const newDurSmp = msToSamples(targetMs);
        seg.start_smp = cursorSmp;
        seg.end_smp = cursorSmp + newDurSmp;
        applySegmentStopTiming(seg, targetMs);
        cursorSmp = seg.end_smp;
        prevOldEnd = oEnd;
        anchors.push({ oldStart: oStart, oldEnd: oEnd, newStart: seg.start_smp, newEnd: seg.end_smp });
      }
      syl.end_smp = cursorSmp;
    } else {
      const gapBefore = Math.max(0, sylOldStart - prevOldEnd);
      cursorSmp += Math.round(gapBefore * factor);
      const sylDur = Math.max(1, Math.round((sylOldEnd - sylOldStart) * factor));
      syl.start_smp = cursorSmp;
      syl.end_smp = cursorSmp + sylDur;
      cursorSmp = syl.end_smp;
      prevOldEnd = sylOldEnd;
    }

    if (Array.isArray(syl.targets)) {
      const oSpan = Math.max(1, sylOldEnd - sylOldStart);
      const nSpan = Math.max(1, syl.end_smp - syl.start_smp);
      for (const t of syl.targets) {
        const uStart = (t.start_smp - sylOldStart) / oSpan;
        const uEnd = (t.end_smp - sylOldStart) / oSpan;
        t.start_smp = Math.round(syl.start_smp + uStart * nSpan);
        t.end_smp = Math.max(t.start_smp + 1, Math.round(syl.start_smp + uEnd * nSpan));
      }
    }
  }

  updateClipTimelineWithAnchorMap(working, oldTotalSmp, anchors);
  return { ok: true, clip: working };
}

export { SAMPLE_RATE_HZ };
