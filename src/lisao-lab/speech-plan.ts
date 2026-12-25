/**
 * Speech timing & qTA pitch compiler for the `/voxfigura/lisao/` Custom-Text Multi-Dialect Lab.
 *
 * Compiles a `CustomVarietyMatch` + `ParsedCustomSentence` into:
 *  1. An exact 200 Hz `apply_annotation_trajectory` request JSON compatible with
 *     `engine/keyframe_lite.py`, `src/data/browser-ipa2tract-bridge.py`, and `src/data/browser-synthesis.ts`
 *     (`speaker: 'JD2'`, `step_hz: 200`, `pressure_pa` in `0..1600 Pa`, `f0_hz > 0`, 19-dim tract,
 *      8-dim glottis, non-overlapping `articulation_spans` with stop phases & diphthongs).
 *  2. Exact `PlannedSyllable[]`, `PlannedToken[]`, `f0_50`, and `v_50` matching `website/lisao/lisao.js`.
 *
 * All timeline positions use 48 kHz integer samples and half-open intervals `[start_smp, end_smp)`.
 * Invalid option values are rejected explicitly without silent clamping.
 */

import {
  MAX_SEQUENCE_SECONDS,
  PHONATION_M27_ANCHORS,
  PRESSURE_LIMIT_PA,
  SAMPLE_RATE_HZ,
  TRACT_PARAM_LIMITS,
  assertInRange,
  assertValidF0Hz,
  evalF0,
  msToSamples,
  samplesToMs,
  stToHz,
  type Clip,
  type QtaTargetSpan,
  type SegmentAnchor,
  type StopTiming,
  type Syllable,
  type TractParamName,
} from '@vocalcut/core';
import {
  applySpeechTimingPolicy,
  isAspiratedOrFricativePhone,
  validateConsonantFloorRatioPct,
  validateEqualSyllableBaseMs,
} from '@/data/consonant-timing';
import {
  buildSyllableQtaTargets,
  parseIpaSuprasegmentals,
  phoneTraits,
  poseLookupIpa,
  resolveCodaReleaseForSyllable,
  splitDiphthongParts,
  splitPhoneNotation,
  usesTrialReferenceTrajectory,
} from '@/data/ipa-segments';
import {
  aspiratedFricativeSplitMs,
  aspiratedNonStopFallbackSplitMs,
  computePhraseDeclinationSt,
  connectedRuleDurationScale,
  releasedStopMinDurationMs,
  resolveSyllableToneAnchors,
  speechPhoneDurations,
  speechStopTiming,
} from '@/data/speech-timing';
import type {
  CustomVarietyMatch,
  ParsedCustomSentence,
  ScreenedSyllableReading,
} from './lexicon-hub';

export type LabVoiceId = 'male' | 'female';

export const DEFAULT_VOICE_REF_HZ: Readonly<Record<LabVoiceId, number>> = {
  male: 165,
  female: 248,
};

export const DEFAULT_LEADING_PAD_MS = 140;
export const DEFAULT_TRAILING_PAD_MS = 220;
export const DEFAULT_EQUAL_SYLLABLE_MS = 300;
export const DEFAULT_INTER_CHAR_GAP_MS = 0;
export const MAX_INTER_CHAR_GAP_MS = 1000;
export const DEFAULT_MIN_CONSONANT_PCT = 25;

const STEP_HZ = 200 as const;
const STEP_SMP = SAMPLE_RATE_HZ / STEP_HZ; // 240 samples = 5 ms @ 48 kHz
const MIN_PLACEHOLDER_RELEASE_SMP = msToSamples(2);

const TRACT_NAMES_ORDER: readonly TractParamName[] = [
  'HX', 'HY', 'JX', 'JA', 'LP', 'LD', 'VS', 'VO',
  'TCX', 'TCY', 'TTX', 'TTY', 'TBX', 'TBY', 'TRX', 'TRY',
  'TS1', 'TS2', 'TS3',
];

/** Neutral JD2 resting 19-dim vocal tract pose (verified within `TRACT_PARAM_LIMITS`). */
const REST_TRACT_19: readonly number[] = [
  0.2826, -4.8754, -0.0711, -4.0321, 0.204, 0.229, 0.5615, -0.1,
  0.0768, -2.1581, 4.171, -0.2915, 2.079, -0.7762, -1.8, -2.4, 0.1763, 0.1265, 0.0314,
];

const OPEN_VOWELS = new Set(Array.from('aɑɒæɐɶᴀ'));
const MID_VOWELS = new Set(Array.from('eɛoɔɤøœəɚɜɝʌɘɵᴇ'));
const CLOSE_VOWELS = new Set(Array.from('iyuɯɨʉɪʏʊɩɿʅʮʯ'));

export interface CustomSpeechPlanOptions {
  readonly voice?: LabVoiceId;
  /** Equal syllable duration in ms (`80..1000`), or `0` for natural timing. Defaults to `300`. */
  readonly equalMs?: number;
  /** Minimum aspirated/fricative syllable share in percent (`5..65`), or `0` to disable. Defaults to `25`. */
  readonly minConsonantPct?: number;
  /** Optional silence gap inserted between every adjacent pair of Hanzi in ms (`0..1000`). Defaults to `0`. */
  readonly interCharGapMs?: number;
  /** Optional explicit speaker reference F0 in Hz (> 0). Defaults to 165 Hz (male) / 248 Hz (female). */
  readonly refHz?: number;
  /** Silence padding before first syllable in ms (`0..5000`). Defaults to `140`. */
  readonly leadingPadMs?: number;
  /** Silence padding after last syllable in ms (`0..5000`). Defaults to `220`. */
  readonly trailingPadMs?: number;
}

export interface PlannedSegment {
  readonly ipa: string;
  readonly role: SegmentAnchor['role'];
  readonly start_s: number;
  readonly end_s: number;
  readonly dur_ms: number;
  readonly isAspOrFric: boolean;
  readonly start_smp: number;
  readonly end_smp: number;
  readonly voiced: boolean;
  readonly stop_timing?: StopTiming;
}

export interface PlannedSyllable {
  readonly idx: number;
  readonly char: string;
  readonly displayIpa: string;
  readonly rawIpa: string;
  readonly synthIpa: string;
  readonly toneLevels: string;
  readonly start_s: number;
  readonly end_s: number;
  readonly dur_ms: number;
  readonly start_smp: number;
  readonly end_smp: number;
  readonly segments: PlannedSegment[];
}

export type PlannedToken =
  | {
      readonly type: 'syl';
      readonly idx: number;
      readonly char: string;
      readonly syl: PlannedSyllable;
    }
  | {
      readonly type: 'punct';
      readonly char: string;
      readonly pauseMs: number;
    };

export interface AnnotationArticulationSpan {
  readonly start_frame: number;
  readonly end_frame: number;
  readonly start_sample: number;
  readonly end_sample: number;
  readonly ipa: string;
  readonly phase: 'silence' | 'normal' | 'closure' | 'release' | 'aspiration' | 'nasal_release' | 'lateral_release';
  readonly voiced: boolean;
  readonly syllable_onset?: boolean;
  readonly locked: boolean;
  readonly pose_protected: boolean;
  readonly pressure_locked: boolean;
  readonly phonation_locked: boolean;
  readonly phonation: string;
}

export interface AnnotationReferenceSpan {
  readonly ipa: string;
  readonly start_smp: number;
  readonly end_smp: number;
  readonly position: 'onset' | 'intervocalic';
  readonly left_vowel?: string;
  readonly right_vowel?: string;
  readonly affricate: boolean;
  readonly release_smp?: number;
}

export interface AnnotationTrajectoryRequest {
  readonly speaker: 'JD2';
  readonly step_hz: 200;
  readonly sample_count: number;
  readonly include_geometry: false;
  readonly per_frame_shimmer: true;
  readonly phonation: 'auto';
  readonly articulation_source: 'annotation';
  readonly synth_mode: 'neural';
  readonly predict_articulation: true;
  readonly pose_source: 'model';
  readonly reference_evidence_mode: 'auto';
  readonly shimmer: number;
  readonly flutter: number;
  readonly f0_hz: number[];
  readonly pressure_pa: number[];
  readonly tract_frames: number[][];
  readonly glottis_frames: number[][];
  readonly pressure_locks: boolean[];
  readonly phonation_locks: boolean[];
  readonly manual_root_frames: boolean[];
  readonly larynx_height_frames: number[];
  readonly articulation_spans: AnnotationArticulationSpan[];
  readonly reference_spans?: AnnotationReferenceSpan[];
}

export interface CustomSpeechPlan {
  readonly varietyId: string;
  readonly voice: LabVoiceId;
  readonly refHz: number;
  readonly isNaturalIntonation: boolean;
  readonly equalMs: number;
  readonly interCharGapMs: number;
  readonly minConsonantPct: number;
  readonly sampleCount: number;
  readonly duration: number;
  readonly duration_s: number;
  readonly syllables: PlannedSyllable[];
  readonly tokens: PlannedToken[];
  readonly f0_50: number[];
  readonly v_50: number[];
  readonly clip: Clip;
  readonly request: AnnotationTrajectoryRequest;
}

function round4(v: number): number {
  return Math.round(v * 10_000) / 10_000;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function throwValidationError(hint: string, code = 'out_of_range'): never {
  const err = new RangeError(hint) as RangeError & { code?: string };
  err.code = code;
  throw err;
}

function selectNucleusIndex(phones: readonly string[]): number {
  if (phones.length <= 1) return 0;
  let bestIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < phones.length; i++) {
    const traits = phoneTraits(phones[i]);
    const first = Array.from(traits.base)[0] ?? '';
    let score = 0;
    if (traits.vowel) {
      if (OPEN_VOWELS.has(first)) score = 30;
      else if (MID_VOWELS.has(first)) score = 20;
      else if (CLOSE_VOWELS.has(first)) score = 10;
      else score = 15;
      if (traits.nonSyllabic) score -= 12;
      if (phones[i].includes('ː') || phones[i].includes('ˑ')) score += 4;
    } else if (traits.syllabic) {
      score = 8;
    } else if (traits.sonorant) {
      score = 2;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Extract per-syllable punctuation pauses (ms) occurring strictly between Hanzi characters.
 * Trailing punctuation after the last Hanzi is preserved in `tokens` without adding an extra pause.
 */
function extractGapsAfterSyllables(sentence: ParsedCustomSentence): number[] {
  const hanCount = sentence.hanChars.length;
  const gaps = new Array<number>(hanCount).fill(0);
  let lastHanIdx = -1;
  let pendingPauseMs = 0;
  for (const tok of sentence.tokens) {
    if (tok.type === 'han') {
      if (lastHanIdx >= 0 && pendingPauseMs > 0) {
        gaps[lastHanIdx] = pendingPauseMs;
      }
      lastHanIdx = tok.hanIndex ?? (lastHanIdx + 1);
      pendingPauseMs = 0;
    } else if (tok.type === 'punct' && lastHanIdx >= 0) {
      pendingPauseMs = Math.max(pendingPauseMs, tok.pauseAfterMs ?? 220);
    }
  }
  return gaps;
}

interface BuiltInitialClip {
  clip: Clip;
  suprasegs: ReturnType<typeof parseIpaSuprasegmentals>[];
  gapsAfterMs: number[];
}

function buildInitialClip(
  variety: CustomVarietyMatch,
  sentence: ParsedCustomSentence,
  leadingPadMs: number,
  trailingPadMs: number,
  interCharGapMs = 0,
): BuiltInitialClip {
  const readings = variety.syllables;
  const punctGapsAfterMs = extractGapsAfterSyllables(sentence);
  const gapsAfterMs = punctGapsAfterMs.map((gap, i) =>
    i < readings.length - 1 ? Math.max(gap, interCharGapMs) : gap,
  );
  const parsedPhones: string[][] = readings.map((r) => {
    const phones = splitPhoneNotation(r.synthIpa);
    return phones.length > 0 ? phones : ['ə'];
  });
  const suprasegs = readings.map((r) => parseIpaSuprasegmentals(r.synthIpa));

  let cursorSmp = msToSamples(leadingPadMs);
  const syllableOrder: string[] = [];
  const syllables: Record<string, Syllable> = {};

  for (let i = 0; i < readings.length; i++) {
    const reading: ScreenedSyllableReading = readings[i];
    const phones = parsedPhones[i];
    const supra = suprasegs[i];
    const prevPhones = i > 0 && gapsAfterMs[i - 1] === 0 ? parsedPhones[i - 1] : undefined;
    const nextPhones = i + 1 < readings.length && gapsAfterMs[i] === 0 ? parsedPhones[i + 1] : undefined;
    const leftPhone = prevPhones ? prevPhones[prevPhones.length - 1] : undefined;
    const rightPhone = nextPhones ? nextPhones[0] : undefined;

    const rawDursMs = speechPhoneDurations(phones, leftPhone, rightPhone);
    const scale = connectedRuleDurationScale(phones, supra.durationScale, 'zh');
    const nucleusIdx = selectNucleusIndex(phones);

    const sylId = `syl_${i}`;
    const sylStartSmp = cursorSmp;
    const codaRelease = resolveCodaReleaseForSyllable(phones, {
      checked: supra.checked,
      allowImplicitStopCoda: !variety.isNaturalIntonation,
    });
    const segments: SegmentAnchor[] = [];

    for (let j = 0; j < phones.length; j++) {
      const ipa = phones[j];
      const traits = phoneTraits(ipa);
      const role: SegmentAnchor['role'] =
        j < nucleusIdx ? 'onset' : j === nucleusIdx ? 'nucleus' : 'coda';
      const isUnreleasedCoda =
        traits.unreleased ||
        (j === phones.length - 1 && (codaRelease === 'glottal' || codaRelease === 'unreleased'));
      const minMs = traits.stop
        ? releasedStopMinDurationMs(ipa, { unreleased: isUnreleasedCoda })
        : 15;
      const durMs = Math.max(minMs, Math.round(rawDursMs[j] * scale));
      const durSmp = msToSamples(durMs);
      const segStartSmp = cursorSmp;
      const segEndSmp = segStartSmp + durSmp;
      const hasFollowingVowel = phones.slice(j + 1).some((p) => {
        const tr = phoneTraits(p);
        return tr.vowel || tr.syllabic;
      });
      const stopTiming = traits.stop
        ? speechStopTiming(ipa, durMs, {
            unreleased: isUnreleasedCoda,
            isInitial: j === 0,
            isCoda: role === 'coda' && !hasFollowingVowel,
          })
        : undefined;

      segments.push({
        id: `${sylId}_seg_${j}`,
        ipa,
        start_smp: segStartSmp,
        end_smp: segEndSmp,
        role,
        elastic: role === 'nucleus' || (!traits.stop && (traits.vowel || traits.sonorant || traits.fricative)),
        voiced: traits.voiced,
        ...(stopTiming ? { stop_timing: stopTiming } : {}),
        ...(supra.stress ? { stress: supra.stress } : {}),
      });
      cursorSmp = segEndSmp;
    }

    const sylEndSmp = segments[segments.length - 1].end_smp;
    syllableOrder.push(sylId);
    syllables[sylId] = {
      id: sylId,
      text: reading.char,
      ipa: phones,
      nucleus_index: nucleusIdx,
      start_smp: sylStartSmp,
      end_smp: sylEndSmp,
      tone_levels: reading.toneLevels || supra.effectiveTone || undefined,
      checked: supra.checked,
      ...(codaRelease ? { coda_release: codaRelease } : {}),
      anchor: {
        policy: 'speech_timing',
        lead_ms: null,
        bias_ms: 0,
      },
      segments,
      targets: [],
      overrides: {
        poses: [],
        f0_resid: [],
        pressure: [],
        glottis: [],
      },
    };

    if (i < readings.length - 1 && gapsAfterMs[i] > 0) {
      cursorSmp += msToSamples(gapsAfterMs[i]);
    }
  }

  cursorSmp += msToSamples(trailingPadMs);
  const clip: Clip = {
    id: `lisao_${variety.id}`,
    kind: 'phrase',
    start_smp: 0,
    end_smp: Math.max(STEP_SMP, cursorSmp),
    syllable_order: syllableOrder,
    syllables,
  };
  return { clip, suprasegs, gapsAfterMs };
}

/**
 * Group syllables into prosodic clauses separated by pauses >= 150 ms.
 */
function splitProsodicClauses(syllables: readonly Syllable[]): Syllable[][] {
  const pauseResetSmp = msToSamples(150);
  const clauses: Syllable[][] = [];
  for (const syl of syllables) {
    const current = clauses[clauses.length - 1];
    if (current && syl.start_smp - current[current.length - 1].end_smp < pauseResetSmp) {
      current.push(syl);
    } else {
      clauses.push([syl]);
    }
  }
  return clauses;
}

/**
 * Build unified gentle natural intonation qTA targets for Old Chinese / toneless varieties.
 * Produces a smooth declarative phrase arch (~ -0.95 to +0.85 st around `refHz`,
 * matching our calibrated Old Chinese natural contour) with identical prosodic shape
 * across all toneless reconstructions for the same sentence & voice.
 */
function buildNaturalIntonationSpans(syllables: readonly Syllable[]): QtaTargetSpan[] {
  const clauses = splitProsodicClauses(syllables);
  const allSpans: QtaTargetSpan[] = [];
  const totalClauses = clauses.length;

  clauses.forEach((clause, cIdx) => {
    const n = clause.length;
    const isFinalClause = cIdx === totalClauses - 1;
    // Slight cross-clause downdrift so multi-clause poetry sounds natural without dragging too low
    const clauseBaseSt = totalClauses > 1 ? -0.35 * (cIdx / (totalClauses - 1)) : 0;

    for (let k = 0; k < n; k++) {
      const syl = clause[k];
      const hasVoiced = syl.segments.some((seg) => seg.voiced && seg.role !== 'rest');
      const { voicedStartSmp } = resolveSyllableToneAnchors(syl.segments, syl.start_smp, syl.end_smp);
      const durS = Math.max(0.04, (syl.end_smp - syl.start_smp) / SAMPLE_RATE_HZ);

      // Position fraction u in [0, 1] along this clause
      const uMid = n === 1 ? 0.5 : k / (n - 1);
      // Gentle citation arch peaking early-mid clause, with soft rhythmic cadence and gentle final fall
      const phraseArchSt = 0.72 * Math.sin(Math.PI * Math.pow(uMid, 0.78));
      const declinationSt = (isFinalClause ? -0.95 : -0.60) * (0.5 - 0.5 * Math.cos(Math.PI * uMid));
      // Subtle 2-syllable foot cadence so longer clauses stay lively rather than flat monotone
      const footLiftSt = n >= 4 ? 0.24 * Math.sin((Math.PI * (k + 0.5)) / 2.2) : 0;
      // Non-final clause pre-pause continuation lift on last syllable
      const prePauseLiftSt = !isFinalClause && n >= 2 && k === n - 1 ? 0.32 : 0;

      const bEndSt = Number((clauseBaseSt + phraseArchSt + declinationSt + footLiftSt + prePauseLiftSt).toFixed(3));
      const slopeStPerS =
        n === 1
          ? Number((-0.75 / durS).toFixed(2))
          : k === 0
            ? Number((0.45 / durS).toFixed(2))
            : k === n - 1 && isFinalClause
              ? Number((-0.55 / durS).toFixed(2))
              : 0;

      const preMinSmp = msToSamples(5);
      const voicedFloorSmp = msToSamples(45);
      let toneStartSmp = syl.start_smp;
      if (hasVoiced && voicedStartSmp > syl.start_smp + preMinSmp && voicedStartSmp < syl.end_smp) {
        const cand =
          syl.end_smp - voicedStartSmp >= voicedFloorSmp
            ? voicedStartSmp
            : Math.max(syl.start_smp, syl.end_smp - voicedFloorSmp);
        if (cand > syl.start_smp + preMinSmp) {
          toneStartSmp = cand;
        }
      }

      if (toneStartSmp > syl.start_smp) {
        allSpans.push({
          id: `${syl.id}_nat_pre`,
          span_id: `${syl.id}_pre`,
          start_smp: syl.start_smp,
          end_smp: toneStartSmp,
          voiced: false,
          candidates: {
            default: {
              m_st_per_s: 0,
              b_end_st: bEndSt,
              lambda_per_s: 36,
              source: 'default',
              rule: 'natural_intonation_pre',
            },
          },
        });
      }

      allSpans.push({
        id: `${syl.id}_nat`,
        span_id: syl.id,
        start_smp: toneStartSmp,
        end_smp: syl.end_smp,
        voiced: hasVoiced,
        candidates: {
          default: {
            m_st_per_s: slopeStPerS,
            b_end_st: bEndSt,
            lambda_per_s: 28,
            source: 'default',
            rule: 'natural_intonation',
          },
        },
      });
    }
  });

  return allSpans;
}

function stopPhaseBounds(phone: SegmentAnchor): { releaseStart: number; releaseEnd: number } | null {
  const timing = phone.stop_timing;
  if (!timing) return null;
  const releaseStart = Math.min(phone.end_smp, phone.start_smp + msToSamples(timing.closure_ms));
  const releaseEnd = Math.min(phone.end_smp, releaseStart + msToSamples(timing.release_ms));
  return { releaseStart, releaseEnd };
}

function buildGlottisFrame(phone: SegmentAnchor | undefined, f0Hz: number): number[] {
  const modal = PHONATION_M27_ANCHORS.modal;
  if (!phone || phone.role === 'rest') {
    return [0, 0, 0.12, 0, 0, 0, 0, 0];
  }
  const highPitchFactor = f0Hz > 200 ? Math.min(1, (f0Hz - 200) / 240) : 0;
  const effXb = modal.xb_cm * (1 - 0.32 * highPitchFactor);
  const effXt = modal.xt_cm * (1 - 0.35 * highPitchFactor);
  const voiced = phone.voiced !== false;
  const glottis = [
    effXb,
    effXt,
    modal.ca_cm2,
    modal.lag_rad,
    voiced ? modal.ra : 0,
    modal.ps,
    modal.fl,
    modal.shim,
  ];
  if (voiced) {
    const traits = phoneTraits(phone.ipa);
    if (traits.breathy) {
      glottis[0] = Math.max(glottis[0], 0.075);
      glottis[1] = Math.max(glottis[1], 0.054);
      glottis[2] = Math.max(glottis[2], 0.075);
      glottis[3] = Math.max(glottis[3], 1.49);
      glottis[4] = Math.min(glottis[4], 0.42);
      glottis[5] = Math.min(glottis[5], -0.08);
      glottis[6] = Math.max(glottis[6], 7.4);
      glottis[7] = Math.max(glottis[7], 1.1);
    } else if (traits.creaky) {
      glottis[0] = Math.min(glottis[0], 0.005);
      glottis[1] = Math.min(glottis[1], 0.005);
      glottis[2] = Math.min(glottis[2], 0);
      glottis[3] = Math.max(glottis[3], 2.2);
      glottis[5] = Math.max(glottis[5], 0.75);
      glottis[6] = Math.max(glottis[6], 70);
      glottis[7] = Math.max(glottis[7], 70);
    }
  }
  return glottis;
}

/**
 * Compile a screened historical/dialect variety and parsed custom sentence into a complete
 * 48 kHz speech timing plan and 200 Hz `apply_annotation_trajectory` synthesis payload.
 */
export function buildCustomSpeechPlan(
  variety: CustomVarietyMatch,
  sentence: ParsedCustomSentence,
  options: CustomSpeechPlanOptions = {},
): CustomSpeechPlan {
  if (!sentence.hanChars.length) {
    throwValidationError('自定义文本至少需要包含 1 个汉字', 'validation_error');
  }
  if (variety.syllables.length !== sentence.hanChars.length) {
    throwValidationError(
      `音节数 (${variety.syllables.length}) 与文本汉字数 (${sentence.hanChars.length}) 不一致`,
      'validation_error',
    );
  }

  const voice: LabVoiceId = options.voice ?? 'male';
  if (voice !== 'male' && voice !== 'female') {
    throwValidationError(`不支持的音色选项 ${String(voice)}`, 'validation_error');
  }

  const refHz = options.refHz ?? DEFAULT_VOICE_REF_HZ[voice];
  const refChk = assertValidF0Hz('refHz', refHz);
  if (!refChk.ok) throwValidationError(refChk.error.hint, refChk.error.code);

  const equalMs = options.equalMs ?? DEFAULT_EQUAL_SYLLABLE_MS;
  if (typeof equalMs !== 'number' || !Number.isFinite(equalMs)) {
    throwValidationError(`equalMs (${equalMs}) 须为有限数值`);
  }
  if (equalMs !== 0) {
    const eqChk = validateEqualSyllableBaseMs(equalMs);
    if (!eqChk.ok) throwValidationError(eqChk.error.hint, eqChk.error.code);
  }

  const minConsonantPct = options.minConsonantPct ?? DEFAULT_MIN_CONSONANT_PCT;
  if (typeof minConsonantPct !== 'number' || !Number.isFinite(minConsonantPct)) {
    throwValidationError(`minConsonantPct (${minConsonantPct}) 须为有限数值`);
  }
  if (minConsonantPct !== 0) {
    const pctChk = validateConsonantFloorRatioPct(minConsonantPct);
    if (!pctChk.ok) throwValidationError(pctChk.error.hint, pctChk.error.code);
  }

  const leadingPadMs = options.leadingPadMs ?? DEFAULT_LEADING_PAD_MS;
  const leadChk = assertInRange('leadingPadMs', leadingPadMs, 0, 5000, 'ms');
  if (!leadChk.ok) throwValidationError(leadChk.error.hint, leadChk.error.code);

  const trailingPadMs = options.trailingPadMs ?? DEFAULT_TRAILING_PAD_MS;
  const trailChk = assertInRange('trailingPadMs', trailingPadMs, 0, 5000, 'ms');
  if (!trailChk.ok) throwValidationError(trailChk.error.hint, trailChk.error.code);

  const interCharGapMs = options.interCharGapMs ?? DEFAULT_INTER_CHAR_GAP_MS;
  const gapChk = assertInRange('interCharGapMs', interCharGapMs, 0, MAX_INTER_CHAR_GAP_MS, 'ms');
  if (!gapChk.ok) throwValidationError(gapChk.error.hint, gapChk.error.code);

  // 1. Build initial 48 kHz integer-sample Clip with punctuation pauses & stop timings
  const { clip: rawClip, suprasegs, gapsAfterMs } = buildInitialClip(
    variety,
    sentence,
    leadingPadMs,
    trailingPadMs,
    interCharGapMs,
  );

  // 2. Apply equal-duration & aspirated/fricative floor policy while preserving rigid stop floors
  const timedResult = applySpeechTimingPolicy(
    rawClip,
    { phonation_anchors: {}, f0_pins: [] },
    {
      equalDuration: equalMs > 0 ? { enabled: true, baseMs: equalMs } : { enabled: false, baseMs: DEFAULT_EQUAL_SYLLABLE_MS },
      consonantFloor:
        minConsonantPct > 0
          ? { mode: 'min_ratio', minMs: 75, minRatioPct: minConsonantPct }
          : { mode: 'off', minMs: 75, minRatioPct: DEFAULT_MIN_CONSONANT_PCT },
      rateScale: 1,
    },
  );
  const clip = timedResult.clip;

  // Enforce total duration <= 60 s engine limit
  const totalSmp = clip.end_smp;
  const maxSmp = MAX_SEQUENCE_SECONDS * SAMPLE_RATE_HZ;
  const durChk = assertInRange('sample_count', totalSmp, 1, maxSmp, 'smp', `合成总时长须不超过 ${MAX_SEQUENCE_SECONDS} 秒`);
  if (!durChk.ok) throwValidationError(durChk.error.hint, durChk.error.code);

  const syllables: Syllable[] = clip.syllable_order.map((sid) => clip.syllables[sid]);
  const nFrames200 = Math.ceil(totalSmp / STEP_SMP);

  // 3. Build qTA targets on final retimed syllable boundaries and evaluate 3rd-order qTA F0
  const allTargets: QtaTargetSpan[] = [];
  if (variety.isNaturalIntonation) {
    const natSpans = buildNaturalIntonationSpans(syllables);
    const bySyl = new Map<string, QtaTargetSpan[]>();
    for (const sp of natSpans) {
      const baseId = sp.span_id.replace(/_pre$/u, '');
      const list = bySyl.get(baseId) ?? [];
      list.push(sp);
      bySyl.set(baseId, list);
      allTargets.push(sp);
    }
    for (const syl of syllables) {
      syl.targets = bySyl.get(syl.id) ?? [];
    }
  } else {
    const declItems = syllables.map((_, idx) => ({
      gapAfterMs: gapsAfterMs[idx] ?? 0,
      phraseEnd: idx === syllables.length - 1,
    }));
    const declinations = computePhraseDeclinationSt(declItems, 1.2);

    for (let i = 0; i < syllables.length; i++) {
      const syl = syllables[i];
      const reading = variety.syllables[i];
      const supra = suprasegs[i];
      const hasVoiced = syl.segments.some((seg) => seg.voiced && seg.role !== 'rest');
      const { voicedStartSmp } = resolveSyllableToneAnchors(syl.segments, syl.start_smp, syl.end_smp);
      const rawTone = (reading.toneLevels || supra.effectiveTone || '').trim();
      const isNeutral = rawTone === '0' || supra.neutralTone;

      const sylTargets = buildSyllableQtaTargets(syl.id, syl.start_smp, syl.end_smp, {
        effectiveTone: isNeutral ? undefined : rawTone || undefined,
        stress: supra.stress,
        stepOffsetSt: supra.stepOffsetSt,
        declinationSt: declinations[i] ?? 0,
        fRefHz: refHz,
        voiced: hasVoiced,
        checked: supra.checked,
        neutralTone: isNeutral,
        voicedStartSmp,
      });
      syl.targets = sylTargets;
      allTargets.push(...sylTargets);
    }
  }

  const f0Res = evalF0({
    spans: allTargets,
    total_smp: totalSmp,
    step_smp: STEP_SMP,
    f_ref_hz: refHz,
    context: 'speech',
    speech_onset_from_target: true,
    long_pause_reset_ms: 150,
  });
  if (!f0Res.ok) {
    throwValidationError(f0Res.error.hint, f0Res.error.code);
  }

  // Smooth phrase-level arch overlay for natural-intonation schemes (matches our calibrated OC contour)
  const f0Hz200 = f0Res.value.f0_hz.slice();
  if (variety.isNaturalIntonation) {
    const clauses = splitProsodicClauses(syllables);
    let clauseIdx = 0;
    for (let k = 0; k < f0Res.value.times_smp.length; k++) {
      const tSmp = f0Res.value.times_smp[k];
      while (clauseIdx < clauses.length && clauses[clauseIdx][clauses[clauseIdx].length - 1].end_smp <= tSmp) {
        clauseIdx++;
      }
      const clause = clauses[clauseIdx];
      if (!clause || tSmp < clause[0].start_smp) continue;
      const cStart = clause[0].start_smp;
      const cEnd = clause[clause.length - 1].end_smp;
      const u = Math.max(0, Math.min(1, (tSmp - cStart) / Math.max(1, cEnd - cStart)));
      const gentleArchSt = 0.28 * Math.sin(Math.PI * Math.pow(u, 0.80)) - 0.22 * (0.5 - 0.5 * Math.cos(Math.PI * u));
      const nextSt = f0Res.value.f0_st[k] + gentleArchSt;
      f0Hz200[k] = stToHz(nextSt, refHz);
    }
  }

  // Verify length & strict positive finite Hz on every 200 Hz frame (zero silent clamping)
  if (f0Hz200.length !== nFrames200) {
    throwValidationError(`qTA 基频帧数 (${f0Hz200.length}) 与 200 Hz 期望帧数 (${nFrames200}) 不一致`, 'validation_error');
  }
  for (let i = 0; i < nFrames200; i++) {
    const chk = assertValidF0Hz(`f0_hz[${i}]`, f0Hz200[i]);
    if (!chk.ok) throwValidationError(chk.error.hint, chk.error.code);
  }

  // Verify REST_TRACT_19 strictly inside TRACT_PARAM_LIMITS
  for (let j = 0; j < TRACT_NAMES_ORDER.length; j++) {
    const name = TRACT_NAMES_ORDER[j];
    const [lo, hi] = TRACT_PARAM_LIMITS[name];
    const chk = assertInRange(`tract[${name}]`, REST_TRACT_19[j], lo, hi, '');
    if (!chk.ok) throwValidationError(chk.error.hint, chk.error.code);
  }

  // 4. Build 200 Hz dense control rails (`pressure_pa`, `tract_frames`, `glottis_frames`)
  const phones = syllables.flatMap((syl) => syl.segments);
  const pressurePa: number[] = new Array(nFrames200);
  const tractFrames: number[][] = new Array(nFrames200);
  const glottisFrames: number[][] = new Array(nFrames200);
  const pressureLocks: boolean[] = new Array(nFrames200).fill(false);
  const phonationLocks: boolean[] = new Array(nFrames200).fill(false);
  const manualRootFrames: boolean[] = new Array(nFrames200).fill(false);
  const larynxHeightFrames: number[] = new Array(nFrames200).fill(0);

  let sylCursor = 0;
  let phoneCursor = 0;
  const modalPrPa = PHONATION_M27_ANCHORS.modal.pr_pa; // 800 Pa

  for (let frameIdx = 0; frameIdx < nFrames200; frameIdx++) {
    const sample = frameIdx * STEP_SMP;
    while (sylCursor < syllables.length && syllables[sylCursor].end_smp <= sample) sylCursor++;
    while (phoneCursor < phones.length && phones[phoneCursor].end_smp <= sample) phoneCursor++;

    const candSyl = syllables[sylCursor];
    const activeSyl = candSyl && candSyl.start_smp <= sample ? candSyl : undefined;
    const candPhone = phones[phoneCursor];
    const activePhone = candPhone && candPhone.start_smp <= sample ? candPhone : undefined;

    let pr = 0;
    if (activeSyl && activePhone && activePhone.role !== 'rest') {
      const supra = suprasegs[sylCursor];
      const delta = supra?.pressureDeltaPa ?? 0;
      const targetPr = modalPrPa + delta;
      if (targetPr < PRESSURE_LIMIT_PA.min || targetPr > PRESSURE_LIMIT_PA.max) {
        throwValidationError(`pressure_pa (${targetPr} Pa) 超出 [${PRESSURE_LIMIT_PA.min}, ${PRESSURE_LIMIT_PA.max}] Pa`);
      }
      pr = targetPr;
    }

    pressurePa[frameIdx] = pr;
    tractFrames[frameIdx] = REST_TRACT_19.slice();
    glottisFrames[frameIdx] = buildGlottisFrame(activeSyl ? activePhone : undefined, f0Hz200[frameIdx]);
  }

  // 5. Build ordered, non-overlapping `articulation_spans` (matching `annotation-audio.ts` & `keyframe_lite.py`)
  const frameAt = (sample: number) => Math.max(0, Math.min(nFrames200, Math.ceil(sample / STEP_SMP)));
  const rawSpans: AnnotationArticulationSpan[] = [];

  for (const syl of syllables) {
    const firstVowelIdx = syl.segments.findIndex((seg) => seg.role !== 'rest' && phoneTraits(seg.ipa).vowel);
    let lastNonRestIdx = -1;
    for (let k = syl.segments.length - 1; k >= 0; k--) {
      if (syl.segments[k].role !== 'rest') {
        lastNonRestIdx = k;
        break;
      }
    }
    for (let segIdx = 0; segIdx < syl.segments.length; segIdx++) {
      const phone = syl.segments[segIdx];
      const isSyllableOnset =
        phone.role !== 'rest' && (firstVowelIdx >= 0 ? segIdx < firstVowelIdx : phone.role === 'onset');
      const isLastNonRestSeg = segIdx === lastNonRestIdx;
      const traits = phoneTraits(phone.ipa);
      const stop = stopPhaseBounds(phone);

      const pushSpan = (
        startSample: number,
        endSample: number,
        phase: AnnotationArticulationSpan['phase'],
        voiced: boolean,
        ipaOverride?: string,
      ) => {
        const s0 = Math.max(0, startSample);
        const s1 = Math.min(totalSmp, endSample);
        if (s0 >= s1) return;
        const diacPhonation =
          phase === 'silence' || !voiced
            ? undefined
            : traits.breathy
              ? 'breathy'
              : traits.creaky
                ? 'creaky'
                : undefined;
        rawSpans.push({
          start_frame: frameAt(s0),
          end_frame: frameAt(s1),
          start_sample: s0,
          end_sample: s1,
          ipa: ipaOverride ?? poseLookupIpa(phone.ipa),
          phase,
          voiced,
          ...(isSyllableOnset && phase !== 'silence' ? { syllable_onset: true } : {}),
          locked: false,
          pose_protected: false,
          pressure_locked: false,
          phonation_locked: false,
          phonation: phase === 'silence' ? 'silence' : (diacPhonation ?? 'auto'),
        });
      };

      if (phone.role === 'rest') {
        pushSpan(phone.start_smp, phone.end_smp, 'silence', false, 'sil');
        continue;
      }

      if (!stop) {
        if (phone.role !== 'aspiration') {
          const fricSplit = aspiratedFricativeSplitMs(phone.ipa, samplesToMs(phone.end_smp - phone.start_smp));
          if (fricSplit && phone.end_smp - phone.start_smp >= msToSamples(20)) {
            const fricEnd = Math.min(
              phone.end_smp - 1,
              Math.max(phone.start_smp + 1, phone.start_smp + msToSamples(fricSplit.frication_ms)),
            );
            const rawLookup = poseLookupIpa(phone.ipa);
            const baseFricIpa = rawLookup.replace(/[ʰʱ]+/gu, '') || rawLookup;
            pushSpan(phone.start_smp, fricEnd, 'normal', fricSplit.isMurmured ? phone.voiced : false, baseFricIpa);
            pushSpan(fricEnd, phone.end_smp, 'normal', fricSplit.isMurmured, fricSplit.isMurmured ? 'ɦ' : 'h');
            continue;
          }
          const nonStopAspSplit = aspiratedNonStopFallbackSplitMs(phone.ipa, samplesToMs(phone.end_smp - phone.start_smp));
          if (nonStopAspSplit && phone.end_smp - phone.start_smp >= msToSamples(20)) {
            const baseEnd = Math.min(
              phone.end_smp - 1,
              Math.max(phone.start_smp + 1, phone.start_smp + msToSamples(nonStopAspSplit.base_ms)),
            );
            const rawLookup = poseLookupIpa(phone.ipa);
            const baseIpa = rawLookup.replace(/ʰ+/gu, '') || rawLookup;
            pushSpan(phone.start_smp, baseEnd, 'normal', phone.voiced, baseIpa);
            pushSpan(baseEnd, phone.end_smp, 'normal', false, 'h');
            continue;
          }
          const dipParts = splitDiphthongParts(phone.ipa);
          if (dipParts.length >= 2 && phone.end_smp - phone.start_smp >= msToSamples(40)) {
            const weights = dipParts.map((part) => (phoneTraits(part).nonSyllabic ? 1.0 : 1.5));
            const wSum = weights.reduce((a, b) => a + b, 0) || dipParts.length;
            const segSmp = phone.end_smp - phone.start_smp;
            let dipCursor = phone.start_smp;
            for (let dIdx = 0; dIdx < dipParts.length; dIdx++) {
              const segEnd =
                dIdx === dipParts.length - 1
                  ? phone.end_smp
                  : Math.min(
                      phone.end_smp - (dipParts.length - 1 - dIdx),
                      dipCursor + Math.max(1, Math.round((segSmp * weights[dIdx]) / wSum)),
                    );
              pushSpan(dipCursor, segEnd, 'normal', phone.voiced, poseLookupIpa(dipParts[dIdx]));
              dipCursor = segEnd;
            }
            continue;
          }
        }
        pushSpan(
          phone.start_smp,
          phone.end_smp,
          phone.role === 'aspiration' ? 'aspiration' : 'normal',
          phone.voiced,
        );
        continue;
      }

      const effectiveUnreleased =
        traits.unreleased ||
        (isLastNonRestSeg && (syl.coda_release === 'glottal' || syl.coda_release === 'unreleased'));
      const closureEnd = effectiveUnreleased ? phone.end_smp : stop.releaseStart;
      pushSpan(phone.start_smp, closureEnd, 'closure', phone.voiced);
      if (effectiveUnreleased) continue;

      const releasePhase: AnnotationArticulationSpan['phase'] =
        traits.releaseMode === 'nasal'
          ? 'nasal_release'
          : traits.releaseMode === 'lateral'
            ? 'lateral_release'
            : 'release';
      if (traits.aspirated && stop.releaseEnd - stop.releaseStart <= MIN_PLACEHOLDER_RELEASE_SMP) {
        pushSpan(stop.releaseStart, phone.end_smp, 'aspiration', phone.ipa.includes('ʱ') || phone.voiced);
      } else {
        pushSpan(stop.releaseStart, stop.releaseEnd, releasePhase, phone.voiced);
        pushSpan(
          stop.releaseEnd,
          phone.end_smp,
          traits.aspirated ? 'aspiration' : 'release',
          traits.aspirated ? (phone.ipa.includes('ʱ') || phone.voiced) : phone.voiced,
        );
      }
    }
  }

  rawSpans.sort((a, b) => a.start_sample - b.start_sample);

  const articulationSpans: AnnotationArticulationSpan[] = [];
  let spanCursorSmp = 0;
  for (const span of rawSpans) {
    if (span.start_sample - spanCursorSmp >= STEP_SMP) {
      const gapStartFrame = frameAt(spanCursorSmp);
      const gapEndFrame = frameAt(span.start_sample);
      if (gapEndFrame > gapStartFrame) {
        articulationSpans.push({
          start_frame: gapStartFrame,
          end_frame: gapEndFrame,
          start_sample: spanCursorSmp,
          end_sample: span.start_sample,
          ipa: 'sil',
          phase: 'silence',
          voiced: false,
          locked: false,
          pose_protected: false,
          pressure_locked: false,
          phonation_locked: false,
          phonation: 'silence',
        });
      }
    }
    articulationSpans.push(span);
    spanCursorSmp = Math.max(spanCursorSmp, span.end_sample);
  }
  if (totalSmp - spanCursorSmp >= STEP_SMP) {
    const gapStartFrame = frameAt(spanCursorSmp);
    const gapEndFrame = frameAt(totalSmp);
    if (gapEndFrame > gapStartFrame) {
      articulationSpans.push({
        start_frame: gapStartFrame,
        end_frame: gapEndFrame,
        start_sample: spanCursorSmp,
        end_sample: totalSmp,
        ipa: 'sil',
        phase: 'silence',
        voiced: false,
        locked: false,
        pose_protected: false,
        pressure_locked: false,
        phonation_locked: false,
        phonation: 'silence',
      });
    }
  }

  // Optional trial reference consonant spans (matches `annotation-audio.ts:971-992`)
  const referenceSpans: AnnotationReferenceSpan[] = [];
  for (let idx = 0; idx < phones.length; idx++) {
    const phone = phones[idx];
    if (!usesTrialReferenceTrajectory(phone.ipa)) continue;
    const prev = phones[idx - 1];
    const next = phones[idx + 1];
    const left = prev?.end_smp === phone.start_smp && phoneTraits(prev.ipa).vowel ? prev : undefined;
    const right = next?.start_smp === phone.end_smp && phoneTraits(next.ipa).vowel ? next : undefined;
    const traits = phoneTraits(phone.ipa);
    referenceSpans.push({
      ipa: phone.ipa,
      start_smp: phone.start_smp,
      end_smp: phone.end_smp,
      position: left && right ? 'intervocalic' : 'onset',
      ...(left ? { left_vowel: left.ipa } : {}),
      ...(right ? { right_vowel: right.ipa } : {}),
      affricate: traits.affricate,
    });
  }

  // 6. Compute 50 Hz `f0_50` and `v_50` matching `website/lisao/lisao.js` & `engine/keyframe_lite.py:1179`
  const nFrames50 = Math.ceil(nFrames200 / 4);
  const f0_50: number[] = new Array(nFrames50);
  const v_50: number[] = new Array(nFrames50);
  for (let k = 0; k < nFrames50; k++) {
    const centerIdx = Math.min(nFrames200 - 1, k * 4 + 2);
    f0_50[k] = round1(f0Hz200[centerIdx]);
    v_50[k] = pressurePa[centerIdx] > 0 ? 1 : 0;
  }

  // 7. Build UI-facing `PlannedSyllable[]` and `PlannedToken[]` matching `website/lisao/lisao.js`
  const plannedSyllables: PlannedSyllable[] = syllables.map((syl, idx) => {
    const reading = variety.syllables[idx];
    const startSec = round4(syl.start_smp / SAMPLE_RATE_HZ);
    const endSec = round4(syl.end_smp / SAMPLE_RATE_HZ);
    const durMs = Math.round(samplesToMs(syl.end_smp - syl.start_smp));
    const plannedSegs: PlannedSegment[] = syl.segments.map((seg) => ({
      ipa: seg.ipa,
      role: seg.role,
      start_s: round4(seg.start_smp / SAMPLE_RATE_HZ),
      end_s: round4(seg.end_smp / SAMPLE_RATE_HZ),
      dur_ms: Math.round(samplesToMs(seg.end_smp - seg.start_smp)),
      isAspOrFric: seg.role !== 'rest' && (seg.role === 'aspiration' || isAspiratedOrFricativePhone(seg.ipa)),
      start_smp: seg.start_smp,
      end_smp: seg.end_smp,
      voiced: seg.voiced,
      ...(seg.stop_timing ? { stop_timing: { ...seg.stop_timing } } : {}),
    }));
    return {
      idx,
      char: reading.char,
      displayIpa: reading.displayIpa,
      rawIpa: reading.rawIpa,
      synthIpa: reading.synthIpa,
      toneLevels: variety.isNaturalIntonation ? '' : reading.toneLevels,
      start_s: startSec,
      end_s: endSec,
      dur_ms: durMs,
      start_smp: syl.start_smp,
      end_smp: syl.end_smp,
      segments: plannedSegs,
    };
  });

  const plannedTokens: PlannedToken[] = [];
  let seenHan = 0;
  for (const tok of sentence.tokens) {
    if (tok.type === 'han') {
      const idx = tok.hanIndex ?? seenHan;
      const syl = plannedSyllables[idx];
      if (syl) {
        plannedTokens.push({ type: 'syl', idx, char: syl.char, syl });
      }
      seenHan++;
    } else if (tok.type === 'punct') {
      const hasFollowingHan = seenHan < plannedSyllables.length;
      plannedTokens.push({
        type: 'punct',
        char: tok.char,
        pauseMs: hasFollowingHan ? (tok.pauseAfterMs ?? 220) : 0,
      });
    }
  }

  const durationSec = round4(totalSmp / SAMPLE_RATE_HZ);
  const request: AnnotationTrajectoryRequest = {
    speaker: 'JD2',
    step_hz: STEP_HZ,
    sample_count: totalSmp,
    include_geometry: false,
    per_frame_shimmer: true,
    phonation: 'auto',
    articulation_source: 'annotation',
    synth_mode: 'neural',
    predict_articulation: true,
    pose_source: 'model',
    reference_evidence_mode: 'auto',
    shimmer: 0,
    flutter: 0,
    f0_hz: f0Hz200,
    pressure_pa: pressurePa,
    tract_frames: tractFrames,
    glottis_frames: glottisFrames,
    pressure_locks: pressureLocks,
    phonation_locks: phonationLocks,
    manual_root_frames: manualRootFrames,
    larynx_height_frames: larynxHeightFrames,
    articulation_spans: articulationSpans,
    ...(referenceSpans.length > 0 ? { reference_spans: referenceSpans } : {}),
  };

  return {
    varietyId: variety.id,
    voice,
    refHz,
    isNaturalIntonation: variety.isNaturalIntonation,
    equalMs,
    interCharGapMs,
    minConsonantPct,
    sampleCount: totalSmp,
    duration: durationSec,
    duration_s: durationSec,
    syllables: plannedSyllables,
    tokens: plannedTokens,
    f0_50,
    v_50,
    clip,
    request,
  };
}
