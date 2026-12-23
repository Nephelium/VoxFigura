import {
  hzToSt,
  isValidF0Hz,
  msToSamples,
  samplesToMs,
  stToHz,
  type F0PinPoint,
  type Syllable,
} from '@vocalcut/core';
import {
  normalizedPhone,
  phoneTraits,
  type GlobalIntonationDirection,
  type ParsedIpaSuprasegmentals,
} from './ipa-segments';

export interface SuprasegmentalPlanInput {
  supraseg: ParsedIpaSuprasegmentals;
  /** True when the syllable ends a prosodic group (`|`, `‖`, `,`, `.`, or pause >= 180 ms). */
  phraseEndAfter: boolean;
  /** True when stress F0/duration delta should be applied on top of neural prosody (direct IPA rows). */
  applyNeuralStressOverlay: boolean;
  /** Estimated or predicted syllable duration (ms) used to weight multi-syllable `↗`/`↘` spans. */
  durationMs: number;
}

export interface SuprasegmentalRowPlan {
  cumulativeStepSt: number;
  globalIntonationStartSt: number;
  globalIntonationEndSt: number;
  /** Stress F0 peak delta in semitones to overlay on neural prosody pins (0 for non-IPA neural rows). */
  neuralStressPeakSt: number;
}

/** Global intonation total F0 excursion (semitones) for IPA `↗` (rise) and `↘` (fall). */
export const GLOBAL_RISE_EXCURSION_ST = 4.5;
export const GLOBAL_FALL_START_ST = 0.5;
export const GLOBAL_FALL_EXCURSION_ST = -4.5;
/** Primary (`ˈ`) and secondary (`ˌ`) peak F0 prominence boost (semitones) on neural prosody pins. */
export const NEURAL_PRIMARY_STRESS_PEAK_ST = 3.2;
export const NEURAL_SECONDARY_STRESS_PEAK_ST = 1.5;

/**
 * Compute per-syllable cumulative upstep/downstep (`ꜛ`/`ꜜ`), span-level global intonation
 * (`↗`/`↘` ramps resetting at prosodic breaks), and neural stress prominence deltas.
 */
export function computeSuprasegmentalProsodyPlan(
  items: readonly SuprasegmentalPlanInput[],
): SuprasegmentalRowPlan[] {
  const n = items.length;
  const cumulativeStepSt = new Array<number>(n).fill(0);
  const globalIntonationStartSt = new Array<number>(n).fill(0);
  const globalIntonationEndSt = new Array<number>(n).fill(0);
  const neuralStressPeakSt = new Array<number>(n).fill(0);

  let cumStep = 0;
  for (let i = 0; i < n; i++) {
    const { supraseg, phraseEndAfter, applyNeuralStressOverlay } = items[i];
    cumStep += supraseg.stepOffsetSt;
    cumulativeStepSt[i] = cumStep;
    if (applyNeuralStressOverlay) {
      neuralStressPeakSt[i] =
        supraseg.stress === 1
          ? NEURAL_PRIMARY_STRESS_PEAK_ST
          : supraseg.stress === 2
            ? NEURAL_SECONDARY_STRESS_PEAK_ST
            : 0;
    }
    if (phraseEndAfter) {
      cumStep = 0;
    }
  }

  // Partition active `↗` / `↘` intonation spans (start at a marked syllable, end at phraseEnd, next mark, or utterance end).
  interface IntonationSpan {
    dir: GlobalIntonationDirection;
    startIdx: number;
    endIdx: number;
  }
  const spans: IntonationSpan[] = [];
  let activeSpan: IntonationSpan | null = null;
  for (let i = 0; i < n; i++) {
    const dir = items[i].supraseg.globalIntonation;
    if (dir) {
      if (activeSpan) spans.push(activeSpan);
      activeSpan = { dir, startIdx: i, endIdx: i };
    } else if (activeSpan) {
      activeSpan.endIdx = i;
    }
    if (activeSpan && (items[i].phraseEndAfter || i === n - 1)) {
      spans.push(activeSpan);
      activeSpan = null;
    }
  }
  if (activeSpan) spans.push(activeSpan);

  const evalSpanShiftSt = (dir: GlobalIntonationDirection, u: number): number => {
    const clamped = Math.max(0, Math.min(1, u));
    const curve = Math.pow(clamped, 1.15);
    return dir === 'rise'
      ? GLOBAL_RISE_EXCURSION_ST * curve
      : GLOBAL_FALL_START_ST + GLOBAL_FALL_EXCURSION_ST * curve;
  };

  for (const span of spans) {
    let totalDurMs = 0;
    for (let i = span.startIdx; i <= span.endIdx; i++) {
      totalDurMs += Math.max(40, items[i].durationMs);
    }
    let accMs = 0;
    for (let i = span.startIdx; i <= span.endIdx; i++) {
      const d = Math.max(40, items[i].durationMs);
      const u0 = accMs / totalDurMs;
      const u1 = (accMs + d) / totalDurMs;
      globalIntonationStartSt[i] = evalSpanShiftSt(span.dir, u0);
      globalIntonationEndSt[i] = evalSpanShiftSt(span.dir, u1);
      accMs += d;
    }
  }

  return items.map((_, i) => ({
    cumulativeStepSt: cumulativeStepSt[i],
    globalIntonationStartSt: globalIntonationStartSt[i],
    globalIntonationEndSt: globalIntonationEndSt[i],
    neuralStressPeakSt: neuralStressPeakSt[i],
  }));
}

/**
 * Calibrate neural `Text2Prosody-Lite` per-phone and syllable durations so explicit IPA length
 * (`ːː`, `ˑ`, `̆`) and stress (`ˈ`, `ˌ`) produce distinct, monotonic timing without double-scaling
 * single `ː` (which `Text2Prosody-Lite` already lengthens natively via `is_long_flag = 1.0`).
 */
export function calibrateNeuralSuprasegmentalDurations(
  phonemes: readonly string[],
  supraseg: ParsedIpaSuprasegmentals,
  predictedPhoneMs: readonly number[] | undefined,
  predictedSylMs: number | undefined,
  options: { applyStress: boolean },
): { phoneMs?: number[]; sylMs?: number } {
  if (predictedPhoneMs === undefined && predictedSylMs === undefined) {
    return {};
  }

  const stressMult = options.applyStress
    ? supraseg.stress === 1
      ? { nucleus: 1.26, nonNucleus: 1.12 }
      : supraseg.stress === 2
        ? { nucleus: 1.12, nonNucleus: 1.05 }
        : { nucleus: 1.0, nonNucleus: 1.0 }
    : { nucleus: 1.0, nonNucleus: 1.0 };

  const phoneMults = phonemes.map((sym) => {
    const traits = phoneTraits(sym);
    const norm = normalizedPhone(sym);
    const longCount = (sym.match(/ː/gu) ?? []).length;
    const hasHalfLong = sym.includes('ˑ');
    const hasExtraShort = norm.includes('\u0306') || sym.includes('˘');

    let lenMult = 1.0;
    if (hasExtraShort && longCount === 0 && !hasHalfLong) {
      // Model gives `̆` is_long=0.0 (same as plain) -> shorten explicitly
      lenMult = 0.62;
    } else if (hasHalfLong && longCount === 0) {
      // Model gives `ˑ` is_long=1.0 (identical to `ː`, ~1.7x-2.0x) -> pull back to ~1.30x of plain
      lenMult = 0.76;
    } else if (longCount >= 2) {
      // Model binary is_long=1.0 saturates at single `ː` -> extend extra-long `ːː`
      lenMult = 1.35;
    }

    const isNucleusLike = (traits.vowel && !traits.nonSyllabic) || traits.syllabic;
    const sMult = isNucleusLike ? stressMult.nucleus : stressMult.nonNucleus;
    return lenMult * sMult;
  });

  const anyChanged = phoneMults.some((m) => Math.abs(m - 1.0) > 1e-4);
  if (!anyChanged) {
    return {
      phoneMs: predictedPhoneMs ? [...predictedPhoneMs] : undefined,
      sylMs: predictedSylMs,
    };
  }

  if (predictedPhoneMs && predictedPhoneMs.length === phonemes.length) {
    const calibratedPhones = predictedPhoneMs.map((ms, j) => {
      const traits = phoneTraits(phonemes[j]);
      const norm = normalizedPhone(phonemes[j]);
      const hasExtraShort = norm.includes('\u0306') || phonemes[j].includes('˘');
      const floorMs = traits.stop ? 12 : hasExtraShort ? 15 : 20;
      return Math.max(floorMs, Math.round(ms * phoneMults[j]));
    });
    const nextSum = calibratedPhones.reduce((a, b) => a + b, 0);
    return { phoneMs: calibratedPhones, sylMs: nextSum };
  }

  if (predictedSylMs !== undefined) {
    const avgMult = phoneMults.reduce((a, b) => a + b, 0) / Math.max(1, phoneMults.length);
    const minSylMs = phonemes.reduce((sum, sym) => sum + (phoneTraits(sym).stop ? 12 : 15), 0);
    return {
      phoneMs: predictedPhoneMs ? [...predictedPhoneMs] : undefined,
      sylMs: Math.max(minSylMs, Math.round(predictedSylMs * avgMult)),
    };
  }

  return { phoneMs: predictedPhoneMs ? [...predictedPhoneMs] : undefined, sylMs: predictedSylMs };
}

function interpolateLogF0Hz(sortedPoints: readonly F0PinPoint[], tSmp: number): number {
  if (sortedPoints.length === 0) return 165;
  if (tSmp <= sortedPoints[0].t_smp) return sortedPoints[0].f0_hz;
  const last = sortedPoints[sortedPoints.length - 1];
  if (tSmp >= last.t_smp) return last.f0_hz;
  let lo = 0;
  let hi = sortedPoints.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedPoints[mid].t_smp <= tSmp) lo = mid;
    else hi = mid;
  }
  const p0 = sortedPoints[lo];
  const p1 = sortedPoints[hi];
  const span = Math.max(1, p1.t_smp - p0.t_smp);
  const alpha = Math.max(0, Math.min(1, (tSmp - p0.t_smp) / span));
  const st0 = hzToSt(p0.f0_hz, 165);
  const st1 = hzToSt(p1.f0_hz, 165);
  return stToHz(st0 + (st1 - st0) * alpha, 165);
}

/**
 * Overlay explicit IPA stress (`ˈ`/`ˌ`), cumulative upstep/downstep (`ꜛ`/`ꜜ`), and global
 * intonation (`↗`/`↘`) semitone deltas onto a neural `Text2Prosody-Lite` F0 pin polyline.
 * Returns the original points untouched when every syllable in the run has zero delta.
 */
export function applySuprasegmentalOverlayToF0Pin(
  basePoints: readonly F0PinPoint[],
  targetSyllables: readonly Pick<Syllable, 'start_smp' | 'end_smp'>[],
  rowPlans: readonly SuprasegmentalRowPlan[],
): F0PinPoint[] {
  if (basePoints.length < 2 || targetSyllables.length === 0 || targetSyllables.length !== rowPlans.length) {
    return [...basePoints];
  }
  const hasAnyDelta = rowPlans.some(
    (p) =>
      Math.abs(p.cumulativeStepSt) > 1e-4 ||
      Math.abs(p.globalIntonationStartSt) > 1e-4 ||
      Math.abs(p.globalIntonationEndSt) > 1e-4 ||
      Math.abs(p.neuralStressPeakSt) > 1e-4,
  );
  if (!hasAnyDelta) {
    return [...basePoints];
  }

  const sortedBase = [...basePoints].sort((a, b) => a.t_smp - b.t_smp);
  const knotTimes = new Set<number>();
  for (const pt of sortedBase) knotTimes.add(pt.t_smp);

  // Ensure enough dense knots inside each syllable for smooth stress arches and crisp step/ramp boundaries.
  const edgeInsetSmp = msToSamples(8);
  const sampleFracs = [0.18, 0.45, 0.72, 0.92];
  for (const syl of targetSyllables) {
    const dur = syl.end_smp - syl.start_smp;
    if (dur <= 2) continue;
    const inset = Math.min(edgeInsetSmp, Math.max(1, Math.floor(dur * 0.08)));
    knotTimes.add(syl.start_smp + inset);
    for (const u of sampleFracs) {
      knotTimes.add(syl.start_smp + Math.round(dur * u));
    }
    knotTimes.add(Math.max(syl.start_smp + inset + 1, syl.end_smp - inset));
  }

  const orderedTimes = [...knotTimes].sort((a, b) => a - b);

  const deltaStAt = (tSmp: number): number => {
    let sylIdx = -1;
    for (let i = 0; i < targetSyllables.length; i++) {
      const syl = targetSyllables[i];
      if (tSmp >= syl.start_smp && tSmp <= syl.end_smp) {
        // At exact zero-gap boundary `syl[i].end_smp === syl[i+1].start_smp`, prefer the syllable that owns the interior
        if (tSmp === syl.end_smp && i + 1 < targetSyllables.length && targetSyllables[i + 1].start_smp === tSmp) {
          sylIdx = i + 1;
        } else {
          sylIdx = i;
        }
        break;
      }
      if (tSmp < syl.start_smp) {
        sylIdx = i === 0 ? 0 : i - 1;
        break;
      }
    }
    if (sylIdx < 0) sylIdx = targetSyllables.length - 1;
    const syl = targetSyllables[sylIdx];
    const plan = rowPlans[sylIdx];
    const dur = Math.max(1, syl.end_smp - syl.start_smp);
    const u = Math.max(0, Math.min(1, (tSmp - syl.start_smp) / dur));

    const stepDelta = plan.cumulativeStepSt;
    const globalDelta =
      plan.globalIntonationStartSt + (plan.globalIntonationEndSt - plan.globalIntonationStartSt) * u;
    const stressDelta =
      plan.neuralStressPeakSt > 0
        ? plan.neuralStressPeakSt * (0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, u * 1.1)))
        : 0;
    return stepDelta + globalDelta + stressDelta;
  };

  const out: F0PinPoint[] = [];
  for (const tSmp of orderedTimes) {
    const baseHz = interpolateLogF0Hz(sortedBase, tSmp);
    if (!isValidF0Hz(baseHz)) continue;
    const shiftedHz = Math.round(stToHz(hzToSt(baseHz, 165) + deltaStAt(tSmp), 165) * 10) / 10;
    if (!isValidF0Hz(shiftedHz)) continue;
    const prev = out[out.length - 1];
    if (prev && prev.t_smp === tSmp) {
      prev.f0_hz = shiftedHz;
    } else {
      out.push({ t_smp: tSmp, f0_hz: shiftedHz });
    }
  }
  return out.length >= 2 ? out : [...basePoints];
}

/**
 * Compute extra duration factor for `equalSyllableDuration` ('auto' / 'on') so explicit IPA
 * length (`ː`, `ˑ`, `̆`, geminate consonants) and stress (`ˈ`, `ˌ`) are preserved instead of
 * flattened to identical durations.
 */
export function computeEqualDurationSuprasegmentalFactor(
  syl: Pick<Syllable, 'text' | 'segments'>,
  options: { isClosedSyl: boolean; isDirectIpa: boolean },
): { lengthFactor: number; stressFactor: number } {
  let hasLongVowel = false;
  let hasLongCons = false;
  let hasHalfLong = false;
  let hasExtraShortVowel = false;
  let hasExtraShortAny = false;
  let vowelCount = 0;

  for (const seg of syl.segments) {
    if (seg.role === 'rest' || seg.ipa === 'sil') continue;
    const traits = phoneTraits(seg.ipa);
    const norm = normalizedPhone(seg.ipa);
    const isLong = seg.ipa.includes('ː');
    const isHalf = seg.ipa.includes('ˑ');
    const isShort = norm.includes('\u0306') || seg.ipa.includes('˘');
    const isVocoid = traits.vowel || traits.syllabic;
    if (isVocoid) vowelCount++;
    if (isLong) {
      if (isVocoid) hasLongVowel = true;
      else hasLongCons = true;
    } else if (isHalf) {
      hasHalfLong = true;
    } else if (isShort) {
      hasExtraShortAny = true;
      if (isVocoid) hasExtraShortVowel = true;
    }
  }

  let lengthFactor = 1.0;
  if (hasLongVowel) {
    lengthFactor = options.isClosedSyl ? 1.15 : 1.30;
  } else if (hasLongCons) {
    lengthFactor = 1.22;
  } else if (hasHalfLong) {
    lengthFactor = options.isClosedSyl ? 1.08 : 1.16;
  } else if (hasExtraShortVowel || (hasExtraShortAny && vowelCount === 0)) {
    lengthFactor = 0.72;
  } else if (hasExtraShortAny) {
    lengthFactor = 0.88;
  }

  let stressFactor = 1.0;
  if (options.isDirectIpa) {
    const txt = syl.text ?? '';
    if (txt.includes('ˈ')) stressFactor = 1.22;
    else if (txt.includes('ˌ')) stressFactor = 1.10;
  }

  return { lengthFactor, stressFactor };
}

/** True when a syllable has any segment explicitly lengthened (`ː`/`ˑ`) so equal-duration stop caps won't crush geminates. */
export function isExplicitlyLengthenedSegment(ipa: string): boolean {
  return ipa.includes('ː') || ipa.includes('ˑ');
}

/** Utility for measuring median segment duration in ms (used by tests & diagnostics). */
export function syllableDurationMs(syl: Pick<Syllable, 'start_smp' | 'end_smp'>): number {
  return samplesToMs(Math.max(0, syl.end_smp - syl.start_smp));
}
