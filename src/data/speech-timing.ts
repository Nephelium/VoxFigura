import {
  msToSamples,
  samplesToMs,
  type Clip,
  type F0PinSegment,
  type PhonationAnchor,
  type SegmentAnchor,
  type StopTiming,
} from '@vocalcut/core';
import {
  isSyllableFinalGlottalStop,
  nasalPoseIpa,
  phoneTraits,
  splitDiphthongParts,
} from './ipa-segments';

/** Checked-tone rime shortening factor (onset stays 1.0×, only rime vocoids shorten). */
export const CHECKED_RIME_DURATION_SCALE = 0.70;

export type SyllableSourceKind = 'trained_text' | 'untrained_lang' | 'direct_ipa';

/** Languages present in Text2Prosody-Lite training data (excluding generic `LANG_IPA = 3`). */
export const TRAINED_TEXT_LANGS: ReadonlySet<string> = new Set(['zh', 'en', 'ja', 'ko', 'ar', 'fa']);

/** Old Chinese reconstruction schemes where final `-ʔ` denotes Middle Chinese rising tone (上声), not a checked entering tone. */
export const OLD_CHINESE_SCHEME_IDS: ReadonlySet<string> = new Set([
  'pboc',
  'sagart2019-oc',
  'schuessler-oc',
  'wangli-oc',
  'lifangkuei-oc',
  'zhengzhang-oc',
]);

const NON_SINITIC_CHECKED_EXCLUDED_LANGS: ReadonlySet<string> = new Set([
  'zh',
  'en',
  'ja',
  'ko',
  'ar',
  'fa',
  'es',
  'other',
]);

export function isOldChineseLtcStd(activeLtcStd?: string): boolean {
  if (!activeLtcStd) return false;
  if (activeLtcStd.startsWith('custom:oc') || activeLtcStd.includes('custom-oc')) return true;
  const id = activeLtcStd.startsWith('builtin:ltc-')
    ? activeLtcStd.slice('builtin:ltc-'.length)
    : activeLtcStd;
  return OLD_CHINESE_SCHEME_IDS.has(id);
}

/**
 * Single-source-of-truth syllable origin classifier:
 *  - `'direct_ipa'`: user typed `[...]` or bare IPA directly (aspirated marks always get duration protection)
 *  - `'trained_text'`: text G2P in Text2Prosody-Lite trained languages (`zh/en/ja/ko/ar/fa`), excluding dialects/untrained books
 *  - `'untrained_lang'`: Sinitic dialects, Cantonese, historical Chinese, Spanish, French/German/etc., or untrained custom dictionaries
 */
export function classifySyllableSourceKind(input: {
  inputOrigin?: 'text' | 'direct_ipa';
  language?: string;
  isSiniticDialect?: boolean;
  isDialectProfile?: boolean;
  isUntrainedExternalDict?: boolean;
  bracketLangTag?: string | null;
}): SyllableSourceKind {
  if (input.inputOrigin === 'direct_ipa') return 'direct_ipa';
  if (
    input.isDialectProfile ||
    input.isSiniticDialect ||
    input.isUntrainedExternalDict ||
    input.bracketLangTag === 'other'
  ) {
    return 'untrained_lang';
  }
  if (input.language && TRAINED_TEXT_LANGS.has(input.language)) {
    return 'trained_text';
  }
  return 'untrained_lang';
}

/**
 * Determine whether a syllable is a Sinitic/East-Asian checked entering-tone syllable eligible for
 * mild rime-only shortening (`CHECKED_RIME_DURATION_SCALE = 0.70`, onset untouched).
 * Strictly excludes foreign languages (English/French/German/Korean/Arabic/etc.), Mandarin,
 * and Old Chinese reconstructions (where `-ʔ` marks 上声 rather than 入声).
 */
export function isSiniticCheckedSyllable(input: {
  phones: readonly string[];
  effectiveTone?: string;
  language?: string;
  inputOrigin?: 'text' | 'direct_ipa';
  isSiniticDialect?: boolean;
  isDialectProfile?: boolean;
  activeLtcStd?: string;
  isCustomOcRule?: boolean;
  bracketLangTag?: string | null;
  explicitChecked?: boolean;
}): boolean {
  if (input.isCustomOcRule || (input.language === 'ltc' && isOldChineseLtcStd(input.activeLtcStd))) {
    return false;
  }
  const lastPhone = input.phones.at(-1);
  if (!lastPhone || input.phones.length < 2) {
    return Boolean(input.explicitChecked && input.isDialectProfile);
  }
  const lastTraits = phoneTraits(lastPhone);
  const hasStopCoda =
    (lastTraits.stop && lastTraits.unreleased) ||
    (!lastTraits.vowel && !lastTraits.affricate && !lastTraits.aspirated && ['p', 't', 'k', 'q', 'ʔ'].includes(lastTraits.base));
  if (!hasStopCoda) return false;

  if (
    input.isDialectProfile ||
    input.isSiniticDialect ||
    input.language === 'yue' ||
    input.language === 'ltc'
  ) {
    return true;
  }

  if (input.language && NON_SINITIC_CHECKED_EXCLUDED_LANGS.has(input.language)) {
    return false;
  }

  if (input.bracketLangTag && NON_SINITIC_CHECKED_EXCLUDED_LANGS.has(input.bracketLangTag)) {
    return false;
  }
  if (input.bracketLangTag === 'yue') return true;
  if (input.bracketLangTag === 'ltc') {
    return !isOldChineseLtcStd(input.activeLtcStd);
  }
  // Untagged direct IPA: require both explicit tone notation and stop coda
  return Boolean(input.effectiveTone);
}

/**
 * Shorten ONLY rime vocalic/medial segments of a checked syllable while keeping onset consonants
 * at 1.0× and preserving coda stop closure duration.
 */
export function applyCheckedRimeShortening(
  phones: readonly string[],
  durationsMs: readonly number[],
  rimeScale = CHECKED_RIME_DURATION_SCALE,
): number[] {
  if (phones.length !== durationsMs.length || phones.length < 2) {
    return [...durationsMs];
  }
  const onsetEnd = phones.findIndex((sym) => {
    const t = phoneTraits(sym);
    return (t.vowel && !t.nonSyllabic) || t.syllabic;
  });
  if (onsetEnd < 0) return [...durationsMs];

  return durationsMs.map((ms, idx) => {
    if (idx < onsetEnd) return ms;
    if (idx === phones.length - 1) {
      const t = phoneTraits(phones[idx]);
      if (t.stop && !t.affricate) return ms;
    }
    return Math.round(ms * rimeScale);
  });
}

export interface AspiratedFricativeSplit {
  frication_ms: number;
  aspiration_ms: number;
  isMurmured: boolean;
}

/**
 * Split an aspirated oral fricative (`sʰ / ɕʰ / ʂʰ / fʰ / xʰ`, including double `sʰʰ`) into its
 * two physiological phases (closure = 0): oral frication body + post-frication open-tract aspiration (`h`/`ɦ`).
 * Returns `null` for non-fricatives, unaspirated fricatives, affricates, and glottal `h/ɦ`.
 */
export function aspiratedFricativeSplitMs(
  ipa: string,
  durationMs: number,
): AspiratedFricativeSplit | null {
  const traits = phoneTraits(ipa);
  const first = traits.base[0] ?? '';
  if (
    !traits.fricative ||
    !traits.aspirated ||
    traits.stop ||
    traits.affricate ||
    first === 'h' ||
    first === 'ɦ'
  ) {
    return null;
  }
  const totalMs = Math.max(2, Math.round(durationMs));
  const isDouble = traits.aspirationLevel >= 2;
  const targetAspRatio = isDouble ? 0.55 : 0.42;
  const minFric = isDouble ? 45 : 40;
  const minAsp = isDouble ? 65 : 35;

  let aspMs = Math.round(totalMs * targetAspRatio);
  if (totalMs >= minFric + minAsp) {
    aspMs = Math.max(minAsp, Math.min(totalMs - minFric, aspMs));
  } else {
    aspMs = Math.max(1, Math.min(totalMs - 1, aspMs));
  }
  const fricMs = Math.max(1, totalMs - aspMs);
  return {
    frication_ms: fricMs,
    aspiration_ms: aspMs,
    isMurmured: traits.voiced || ipa.includes('ʱ'),
  };
}

export interface AspiratedNonStopSplit {
  base_ms: number;
  aspiration_ms: number;
  isDouble: boolean;
}

/**
 * Fallback splitter for any saved/manually-edited non-stop, non-fricative segment carrying
 * voiceless aspiration `ʰ` (e.g. `mʰ`, `nʰ`, `lʰ`, `aʰ`), splitting it into `[base, 'h']` spans.
 * Returns `null` for stops, affricates, fricatives, glottals, and voiced murmur `ʱ`.
 */
export function aspiratedNonStopFallbackSplitMs(
  ipa: string,
  durationMs: number,
): AspiratedNonStopSplit | null {
  if (!ipa.includes('ʰ')) return null;
  const traits = phoneTraits(ipa);
  const first = traits.base[0] ?? '';
  if (traits.stop || traits.affricate || traits.fricative || first === 'h' || first === 'ɦ' || first === 'ʔ') {
    return null;
  }
  const totalMs = Math.max(2, Math.round(durationMs));
  const isDouble = traits.aspirationLevel >= 2;
  const targetAspRatio = isDouble ? 0.50 : 0.36;
  const minBase = 45;
  const minAsp = isDouble ? 65 : 40;
  let aspMs = Math.round(totalMs * targetAspRatio);
  if (totalMs >= minBase + minAsp) {
    aspMs = Math.max(minAsp, Math.min(totalMs - minBase, aspMs));
  } else {
    aspMs = Math.max(1, Math.min(totalMs - 1, aspMs));
  }
  return {
    base_ms: Math.max(1, totalMs - aspMs),
    aspiration_ms: aspMs,
    isDouble,
  };
}

export const speechDurationScale = { slow: 1.7, medium: 1, fast: 0.58 } as const;
export type SpeechRatePreset = keyof typeof speechDurationScale;
export type SpeechRate = SpeechRatePreset | number;

export const SPEECH_RATE_MIN = 0.2;
export const SPEECH_RATE_MAX = 3.0;
export const SPEECH_RATE_STEP = 0.1;
export const DEFAULT_SPEECH_RATE_MULTIPLIER = 1.0;

/** Ordered speech rate multipliers from 0.2× to 3.0× in 0.1× increments. */
export const SPEECH_RATE_MULTIPLIERS: readonly number[] = Array.from(
  { length: Math.round((SPEECH_RATE_MAX - SPEECH_RATE_MIN) / SPEECH_RATE_STEP) + 1 },
  (_, idx) => Number((SPEECH_RATE_MIN + idx * SPEECH_RATE_STEP).toFixed(1)),
);

const LEGACY_PRESET_MULTIPLIERS: Record<SpeechRatePreset, number> = {
  slow: 0.6,
  medium: 1.0,
  fast: 1.7,
};

/** Convert a multiplier (`0.2..3.0`) or legacy preset into the timeline duration scale (`1 / rate`). */
export function speechRateToDurationScale(rate?: SpeechRate): number {
  if (typeof rate === 'number') {
    return Number.isFinite(rate) && rate > 0 ? 1 / rate : 1;
  }
  if (typeof rate === 'string' && Object.hasOwn(speechDurationScale, rate)) {
    return speechDurationScale[rate];
  }
  return 1;
}

/** Normalize a stored rate preset or number onto the quantized `0.2..3.0` (0.1 step) multiplier grid. */
export function normalizeSpeechRateMultiplier(rate?: SpeechRate): number {
  if (typeof rate === 'number' && Number.isFinite(rate) && rate > 0) {
    const snapped = Math.round(rate / SPEECH_RATE_STEP) * SPEECH_RATE_STEP;
    const clamped = Math.min(SPEECH_RATE_MAX, Math.max(SPEECH_RATE_MIN, snapped));
    return Number(clamped.toFixed(1));
  }
  if (typeof rate === 'string' && Object.hasOwn(LEGACY_PRESET_MULTIPLIERS, rate)) {
    return LEGACY_PRESET_MULTIPLIERS[rate];
  }
  return DEFAULT_SPEECH_RATE_MULTIPLIER;
}

/** Format a numeric speech rate multiplier for dropdown labels and toast feedback. */
export function formatSpeechRateLabel(rate: number): string {
  return `语速 · ${rate.toFixed(1)}×`;
}

export interface PiecewiseTimePoint {
  orig: number;
  next: number;
}

export function mapPiecewiseTime(points: readonly PiecewiseTimePoint[], origValue: number): number {
  if (!points.length) return origValue;
  if (origValue <= points[0].orig) return points[0].next;
  const last = points[points.length - 1];
  if (origValue >= last.orig) return last.next;
  let lo = 0;
  let hi = points.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].orig <= origValue) lo = mid;
    else hi = mid;
  }
  const a = points[lo];
  const b = points[hi];
  const span = b.orig - a.orig;
  if (span <= 0) return b.next;
  const u = (origValue - a.orig) / span;
  return a.next + u * (b.next - a.next);
}

function rescaleStopTiming(
  timing: StopTiming,
  scaledDurMs: number,
  factor: number,
  unreleased = false,
): StopTiming {
  const totalMs = Math.max(11, Math.round(scaledDurMs));
  if (unreleased) {
    const closureMs = Math.max(10, totalMs - 1);
    const votMs =
      timing.vot_ms < 0
        ? -Math.min(closureMs, Math.max(1, Math.round(-timing.vot_ms * factor)))
        : 1;
    return {
      ...timing,
      closure_ms: closureMs,
      release_ms: 1,
      aspiration_ms: 0,
      vot_ms: votMs,
    };
  }
  const minReleased =
    !unreleased && totalMs >= RELEASED_PLOSIVE_MIN_DUR_MS
      ? RELEASED_PLOSIVE_MIN_RELEASE_MS
      : 1;
  const minClosure =
    !unreleased && totalMs >= RELEASED_PLOSIVE_MIN_DUR_MS
      ? RELEASED_STOP_MIN_CLOSURE_MS
      : 10;
  const scaledRel = Math.round(timing.release_ms * factor);
  const releaseMs = Math.max(1, Math.min(50, totalMs - minClosure, Math.max(minReleased, scaledRel)));
  const maxAsp = Math.max(0, totalMs - minClosure - releaseMs);
  const aspirationMs = Math.max(0, Math.min(maxAsp, Math.round(timing.aspiration_ms * factor)));
  const closureMs = Math.max(10, totalMs - releaseMs - aspirationMs);
  const votMs =
    timing.vot_ms < 0
      ? -Math.min(closureMs, Math.max(1, Math.round(-timing.vot_ms * factor)))
      : timing.vot_ms === 0
        ? 0
        : Math.min(releaseMs + aspirationMs, Math.max(1, Math.round(timing.vot_ms * factor)));
  return {
    ...timing,
    closure_ms: closureMs,
    release_ms: releaseMs,
    aspiration_ms: aspirationMs,
    vot_ms: votMs,
  };
}

/**
 * Rescale all syllables, phoneme segments, stop timings, QTA targets, F0 pins,
 * and phonation anchors by `factor` while preserving 48 kHz integer half-open
 * `[start_smp, end_smp)` invariants and rigid stop floors (>= 10 ms closure, >= 1 ms release).
 */
export function rescaleClipForSpeechRate(
  clip: Clip,
  controls: {
    phonation_anchors: Record<string, PhonationAnchor>;
    f0_pins: F0PinSegment[];
  },
  factor: number,
): {
  clip: Clip;
  retimed: {
    phonation_anchors: Record<string, PhonationAnchor>;
    f0_pins: F0PinSegment[];
  };
} {
  const nextClip = JSON.parse(JSON.stringify(clip)) as Clip;
  if (!Number.isFinite(factor) || factor <= 0 || Math.abs(factor - 1) < 1e-6 || !nextClip.syllable_order.length) {
    return {
      clip: nextClip,
      retimed: {
        phonation_anchors: JSON.parse(JSON.stringify(controls.phonation_anchors)) as Record<string, PhonationAnchor>,
        f0_pins: JSON.parse(JSON.stringify(controls.f0_pins)) as F0PinSegment[],
      },
    };
  }

  const warp: PiecewiseTimePoint[] = [{ orig: 0, next: 0 }];
  let prevOrig = 0;
  let cursor = 0;

  for (const sid of nextClip.syllable_order) {
    const syl = nextClip.syllables[sid];
    if (!syl || !syl.segments.length) continue;

    const origSylStart = syl.start_smp;
    const origSylEnd = syl.end_smp;
    if (origSylStart > prevOrig) {
      cursor += Math.max(0, Math.round((origSylStart - prevOrig) * factor));
      warp.push({ orig: origSylStart, next: cursor });
      prevOrig = origSylStart;
    }

    const newSylStart = cursor;
    for (let segIdx = 0; segIdx < syl.segments.length; segIdx++) {
      const seg = syl.segments[segIdx];
      const origSegStart = seg.start_smp;
      const origSegEnd = seg.end_smp;
      if (origSegStart > prevOrig) {
        cursor += Math.max(0, Math.round((origSegStart - prevOrig) * factor));
        warp.push({ orig: origSegStart, next: cursor });
        prevOrig = origSegStart;
      }
      const isStop = Boolean(seg.stop_timing) || phoneTraits(seg.ipa).stop;
      const floorMs = isStop ? 11 : seg.role === 'rest' ? 10 : 15;
      const floorSmp = msToSamples(floorMs);
      const origDurSmp = Math.max(1, origSegEnd - origSegStart);
      const scaledDurSmp = Math.max(floorSmp, Math.round(origDurSmp * factor));

      seg.start_smp = cursor;
      seg.end_smp = cursor + scaledDurSmp;
      if (seg.stop_timing) {
        const isUnreleasedCoda =
          phoneTraits(seg.ipa).unreleased ||
          (segIdx === syl.segments.length - 1 &&
            (syl.coda_release === 'glottal' || syl.coda_release === 'unreleased'));
        seg.stop_timing = rescaleStopTiming(
          seg.stop_timing,
          samplesToMs(scaledDurSmp),
          factor,
          isUnreleasedCoda,
        );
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

  if (clip.end_smp > prevOrig) {
    cursor += Math.max(0, Math.round((clip.end_smp - prevOrig) * factor));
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
    const endSmp = points.length ? Math.max(startSmp + 1, points[points.length - 1].t_smp) : Math.max(startSmp + 1, mapSmp(seg.end_smp));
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
  };
}

const sibilants = 'szʃʒʂʐɕʑ';
const glides = ['j', 'w', 'ɥ', 'ɰ', 'ʋ'];

/** Medium-rate priors informed by the local CV/VCV IPA TextGrids.
 * VCV annotations include closure, while initial voiceless stops often start at the burst.
 * Use the local contrast and reserve enough time for synthesis to form the initial seal.
 */
export function speechPhoneDurations(
  phones: readonly string[],
  leftPhone?: string,
  rightPhone?: string,
): number[] {
  const traits = phones.map(phoneTraits);
  const leftEdge = leftPhone === undefined ? undefined : phoneTraits(leftPhone);
  const rightEdge = rightPhone === undefined ? undefined : phoneTraits(rightPhone);
  const lastVowel = traits.reduce((last, phone, index) => phone.vowel ? index : last, -1);
  return traits.map((phone, index) => {
    if (phones[index] === 'sil') return 100;
    const left = traits[index - 1] ?? leftEdge;
    const right = traits[index + 1] ?? rightEdge;
    const intervocalic = Boolean(left?.vowel && right?.vowel);
    const first = phone.base[0] ?? '';
    let durationMs = 100;
    if (phone.vowel && !phone.nonSyllabic) {
      const dipParts = splitDiphthongParts(phones[index]);
      if (dipParts.length >= 2) {
        const sumMs = dipParts.reduce((acc, part) => {
          const pt = phoneTraits(part);
          const f = pt.base[0] ?? '';
          const baseMs = pt.nonSyllabic
            ? 115
            : /^[əɐɘɵɚ]/u.test(f)
              ? 130
              : /^[iyɨʉɯuɪʏʊ]/u.test(f)
                ? 165
                : /^[aɑɒæɶ]/u.test(f)
                  ? 220
                  : 185;
          return acc + baseMs * pt.lengthScale;
        }, 0);
        durationMs = Math.round(sumMs * 0.85);
      } else {
        durationMs = /^[əɐɘɵɚ]/u.test(first) ? 130
          : /^[iyɨʉɯuɪʏʊ]/u.test(first) ? 165
          : /^[aɑɒæɶ]/u.test(first) ? 220 : 185;
        if (Array.from(phone.base).length > 1 && !/[˞]/u.test(phones[index])) durationMs += 28;
        if (right && !right.vowel && lastVowel > index + 1) durationMs *= 0.72;
      }
    } else if (phone.stop) {
      const isFinalGlottalCoda = index === phones.length - 1 && isSyllableFinalGlottalStop(phones);
      if (phone.unreleased || isFinalGlottalCoda) {
        durationMs = isFinalGlottalCoda ? 43 : intervocalic ? 69 : 43;
      } else if (phone.affricate) {
        durationMs = phone.aspirated
          ? (phone.aspirationLevel >= 2 ? 220 : 158)
          : phone.voiced
            ? 86
            : 64;
        if (intervocalic) durationMs += 48;
      } else {
        durationMs = phone.aspirated
          ? (phone.aspirationLevel >= 2 ? 165 : 108)
          : phone.voiced
            ? 54
            : 34;
        if (first === 'k' || first === 'q') durationMs += 5;
        if (intervocalic) durationMs += 56;
      }
    } else if (phone.nasal) {
      durationMs = first === 'm' || first === 'n' ? 170 : 150;
      if (phone.syllabic) durationMs += 28;
    } else if (phone.fricative) {
      const sibilant = !!first && sibilants.includes(first);
      durationMs = phone.voiced ? (sibilant ? 148 : 128) : (sibilant ? 195 : 174);
      if (phone.aspirated && first !== 'h' && first !== 'ɦ') {
        durationMs += phone.aspirationLevel >= 2 ? 80 : 35;
      }
    } else if (phone.nonSyllabic || glides.includes(phone.base)) {
      durationMs = 88;
    } else if (/^[ɾɽⱱ]/u.test(first) || (/^[rʀʙ]/u.test(first) && phones[index].normalize('NFD').includes('\u0306'))) {
      durationMs = 37;
    } else if (/^[rʀʙ]/u.test(first) && !phones[index].normalize('NFD').includes('\u031e')) {
      durationMs = 195;
    } else if (phone.sonorant) {
      durationMs = 126;
    }
    return durationMs * phone.lengthScale;
  });
}

/**
 * Connected-speech duration multiplier for rule-compiled IPA / VoQS / fallback syllables.
 * `speechPhoneDurations` reflects isolated VCV citation priors; multi-phone tokens compress
 * smoothly into natural connected-speech timing and avoid inflating every unstressed vowel in
 * un-dotted multi-syllable `[...]` tokens with a full `1.25x` primary-stress boost.
 */
export function connectedRuleDurationScale(
  phonemes: readonly string[],
  rawDurationScale = 1.0,
  language?: 'zh' | 'en' | 'ja' | 'ko' | 'ipa',
): number {
  const n = phonemes.length;
  let compression =
    n <= 1 ? 1.0 :
    n === 2 ? 0.72 :
    n === 3 ? 0.62 : 0.56;
  if (language === 'en') {
    compression = Math.min(compression, 0.58);
  }
  const safeStress = Number.isFinite(rawDurationScale) && rawDurationScale > 0 ? rawDurationScale : 1.0;
  let effectiveStress = safeStress;
  if (safeStress > 1.0) {
    const vowelCount = phonemes.reduce((cnt, sym) => {
      const t = phoneTraits(sym);
      return cnt + ((t.vowel && !t.nonSyllabic) || t.syllabic ? 1 : 0);
    }, 0);
    if (vowelCount >= 2) {
      effectiveStress = 1 + (safeStress - 1) * 0.32;
    }
  }
  return effectiveStress * compression;
}

/** Minimum closure duration (ms) for released stops/affricates on the 50 Hz M33 grid (1 full 20 ms frame). */
export const RELEASED_STOP_MIN_CLOSURE_MS = 20;
/** Minimum release duration (ms) for released plosives (strictly > 20 ms = 1 full 50 Hz M33 frame). */
export const RELEASED_PLOSIVE_MIN_RELEASE_MS = 23;
/** Minimum release duration (ms) for released unaspirated affricates (>= 2 full 50 Hz M33 frames). */
export const RELEASED_AFFRICATE_MIN_RELEASE_MS = 40;
/** Minimum release duration (ms) for released aspirated affricates (frication burst before aspiration). */
export const RELEASED_ASP_AFFRICATE_MIN_RELEASE_MS = 36;
/** Minimum total segment duration (ms) so a released plosive fits >= 20 ms closure + >= 23 ms release. */
export const RELEASED_PLOSIVE_MIN_DUR_MS = 43;
/** Minimum total segment duration (ms) so a released unaspirated affricate fits >= 22 ms closure + >= 40 ms release. */
export const RELEASED_AFFRICATE_MIN_DUR_MS = 62;
/** Minimum total segment duration (ms) so a released aspirated plosive fits >= 20 ms closure + >= 23 ms release + >= 32 ms aspiration. */
export const RELEASED_ASP_PLOSIVE_MIN_DUR_MS = 75;
/** Minimum total segment duration (ms) so a released aspirated affricate fits >= 20 ms closure + >= 36 ms release + >= 39 ms aspiration. */
export const RELEASED_ASP_AFFRICATE_MIN_DUR_MS = 95;

/**
 * Minimum safe total duration (ms) for a stop or affricate segment so neither closure nor
 * release falls below the 50 Hz M33 frame grid (20 ms/frame). Unreleased stop codas (`p̚/t̚/k̚/ʔ`)
 * keep the rigid 11 ms floor (`10 ms closure + 1 ms placeholder`).
 */
export function releasedStopMinDurationMs(
  ipa: string,
  options?: { unreleased?: boolean },
): number {
  const traits = phoneTraits(ipa);
  if (!traits.stop) return 15;
  if (options?.unreleased || traits.unreleased) return 11;
  if (traits.aspirated) {
    return traits.affricate ? RELEASED_ASP_AFFRICATE_MIN_DUR_MS : RELEASED_ASP_PLOSIVE_MIN_DUR_MS;
  }
  return traits.affricate ? RELEASED_AFFRICATE_MIN_DUR_MS : RELEASED_PLOSIVE_MIN_DUR_MS;
}

export function speechStopTiming(
  ipa: string,
  durationMs: number,
  options?: { unreleased?: boolean; isInitial?: boolean; isCoda?: boolean },
): StopTiming {
  const { affricate, aspirated, aspirationLevel, unreleased: traitUnreleased, voiced } = phoneTraits(ipa);
  const unreleased = Boolean(options?.unreleased || traitUnreleased);
  const availableMs = Math.max(11, durationMs);
  if (unreleased) {
    const closureMs = Math.max(10, availableMs - 1);
    return {
      closure_ms: closureMs,
      release_ms: 1,
      aspiration_ms: 0,
      vot_ms: voiced ? -Math.min(closureMs, Math.round(closureMs * 0.75), affricate ? 42 : 36) : 1,
      auto_generated: true,
    };
  }
  if (aspirated) {
    const isDouble = aspirationLevel >= 2;
    const isCoda = Boolean(options?.isCoda);
    if (isCoda) {
      // Coda aspirated stops (e.g. Marathi [sɑːtʰ], [ɑːʈʰ]): need full closure (~50-56% so retroflex/velar
      // seals cleanly), >= 23 ms burst release (surviving 50 Hz grid), and compact decaying aspiration puff.
      const minRel = affricate
        ? Math.min(40, Math.max(RELEASED_PLOSIVE_MIN_RELEASE_MS, Math.round(availableMs * 0.28)))
        : RELEASED_PLOSIVE_MIN_RELEASE_MS;
      const targetClo = availableMs >= 100
        ? Math.max(54, Math.round(availableMs * (isDouble ? 0.44 : 0.52)))
        : Math.max(15, Math.round(availableMs * 0.48));
      const maxPost = Math.max(1, availableMs - Math.min(targetClo, Math.max(10, availableMs - minRel - 12)));
      const releaseMs = Math.max(
        1,
        Math.min(50, maxPost, affricate ? Math.max(minRel, Math.round(availableMs * 0.28)) : Math.max(minRel, Math.min(26, Math.round(availableMs * 0.18)))),
      );
      const aspTarget = Math.round(availableMs * (isDouble ? 0.40 : 0.30));
      const maxAsp = Math.max(0, Math.min(1000, availableMs - 10 - releaseMs));
      const aspirationMs = Math.max(
        Math.min(maxAsp, isDouble ? 48 : 30),
        Math.min(maxAsp, maxPost - releaseMs, aspTarget),
      );
      const closureMs = Math.max(10, availableMs - releaseMs - aspirationMs);
      return {
        closure_ms: closureMs,
        release_ms: releaseMs,
        aspiration_ms: aspirationMs,
        vot_ms: voiced
          ? -Math.min(closureMs, Math.round(closureMs * 0.75), affricate ? 42 : 36)
          : releaseMs + aspirationMs,
        auto_generated: true,
      };
    }
    // Onset/medial aspirated stop: smoothly protect >= 20 ms closure (1 full 50 Hz frame),
    // >= 23 ms plosive / >= 36 ms affricate burst release, and clear aspiration VOT with zero cliff at 58 ms.
    const minClo = availableMs >= 64
      ? RELEASED_STOP_MIN_CLOSURE_MS
      : availableMs >= 40
        ? Math.max(10, Math.round(10 + ((availableMs - 40) / 24) * (RELEASED_STOP_MIN_CLOSURE_MS - 10)))
        : 10;
    const aspFrac = affricate ? (isDouble ? 0.54 : 0.42) : (isDouble ? 0.66 : 0.52);
    const relFrac = affricate ? (isDouble ? 0.26 : 0.36) : (isDouble ? 0.15 : 0.22);
    const maxPost = Math.max(1, availableMs - minClo);
    const minVotTarget = Math.min(maxPost, 35);
    const fullMinRel = affricate ? RELEASED_ASP_AFFRICATE_MIN_RELEASE_MS : RELEASED_PLOSIVE_MIN_RELEASE_MS;
    const minAspReserve = availableMs >= 64
      ? (affricate ? 26 : 22)
      : Math.max(0, Math.round(maxPost * 0.50));
    const maxRelForAsp = Math.max(1, maxPost - minAspReserve);
    const minAspRelease = availableMs >= 40
      ? Math.min(fullMinRel, maxRelForAsp)
      : Math.min(Math.max(1, Math.round(maxPost * 0.40)), maxPost);

    const releaseMs = Math.max(
      1,
      Math.min(50, maxPost, Math.max(minAspRelease, Math.min(maxRelForAsp, Math.round(availableMs * relFrac)))),
    );
    const rawAsp = Math.round(availableMs * aspFrac);
    const minAspForVot = Math.max(0, minVotTarget - releaseMs);
    const aspirationMs = Math.max(
      minAspForVot,
      Math.min(1000, maxPost - releaseMs, Math.max(rawAsp, minAspForVot)),
    );
    const clampedAsp = Math.max(0, Math.min(1000, availableMs - minClo - releaseMs, aspirationMs));
    const closureMs = Math.max(10, availableMs - releaseMs - clampedAsp);
    return {
      closure_ms: closureMs,
      release_ms: releaseMs,
      aspiration_ms: clampedAsp,
      vot_ms: voiced
        ? -Math.min(closureMs, Math.round(closureMs * 0.75), affricate ? 42 : 36)
        : releaseMs + clampedAsp,
      auto_generated: true,
    };
  }
  // Guarantee >= 20 ms closure + >= 23 ms release for released plosives and >= 20 ms closure +
  // >= 40 ms release for released unaspirated affricates whenever `availableMs` allows, while
  // strictly honoring `closure_ms >= 10` and schema `release_ms <= 50`.
  const targetMinClo = availableMs >= (affricate ? 60 : RELEASED_PLOSIVE_MIN_DUR_MS)
    ? RELEASED_STOP_MIN_CLOSURE_MS
    : availableMs >= 32
      ? Math.max(10, Math.round(availableMs * 0.42))
      : 10;
  const minReleaseMs = affricate ? RELEASED_AFFRICATE_MIN_RELEASE_MS : RELEASED_PLOSIVE_MIN_RELEASE_MS;
  const maxReleaseMs = affricate ? 48 : 28;
  const preferredReleaseMs = Math.round(availableMs * (affricate ? 0.58 : 0.42));
  const releaseMs = Math.max(
    1,
    Math.min(maxReleaseMs, availableMs - targetMinClo, Math.max(minReleaseMs, preferredReleaseMs)),
  );
  const closureMs = availableMs - releaseMs;
  return {
    closure_ms: closureMs,
    release_ms: releaseMs,
    aspiration_ms: 0,
    vot_ms: voiced
      ? -Math.min(closureMs, Math.round(closureMs * 0.75), affricate ? 42 : 36)
      : releaseMs,
    auto_generated: true,
  };
}

export function segmentVoicingStartSmp(phone: SegmentAnchor): number | undefined {
  if (nasalPoseIpa(phone.ipa) !== phone.ipa) {
    return phone.start_smp + Math.floor((phone.end_smp - phone.start_smp) * 0.72);
  }
  const timing = phone.stop_timing;
  if (phone.voiced && timing && timing.vot_ms < 0) {
    return Math.min(phone.end_smp, phone.start_smp + msToSamples(timing.closure_ms + timing.vot_ms));
  }
}

export function isSegmentVoicedAt(phone: SegmentAnchor, sample: number): boolean {
  const start = segmentVoicingStartSmp(phone);
  return start === undefined ? phone.voiced : sample >= start;
}

export interface SyllableToneAnchors {
  voicedStartSmp: number;
}

/**
 * Locate the voicing onset within a syllable's segments so qTA tone spans
 * mark voiceless onset pre-spans unvoiced and align contours cleanly to voicing onset.
 */
export function resolveSyllableToneAnchors(
  segments: ReadonlyArray<SegmentAnchor>,
  sylStartSmp: number,
  endSmp: number,
): SyllableToneAnchors {
  if (!segments.length) return { voicedStartSmp: sylStartSmp };

  let voicedStartSmp = endSmp;
  for (const seg of segments) {
    const start = segmentVoicingStartSmp(seg);
    if (start !== undefined) {
      if (start < seg.end_smp) {
        voicedStartSmp = Math.max(sylStartSmp, start);
        break;
      }
      continue;
    }
    if (seg.voiced) {
      voicedStartSmp = Math.max(sylStartSmp, seg.start_smp);
      break;
    }
  }
  if (voicedStartSmp >= endSmp) {
    voicedStartSmp = sylStartSmp;
  }

  return { voicedStartSmp };
}

export interface PhraseDeclinationItem {
  gapAfterMs?: number;
  phraseEnd?: boolean;
  pinnedByProsody?: boolean;
}

/**
 * Compute gentle phrase-normalized F0 declination (0 down to `-maxDropSt`, negative semitones)
 * for multi-syllable connected phrases. Resets at pauses >= 160 ms or `phraseEnd`,
 * yields 0 for single-syllable runs and prosody-pinned/unmarked runs.
 */
export function computePhraseDeclinationSt(
  items: ReadonlyArray<PhraseDeclinationItem>,
  maxDropSt = 1.2,
): number[] {
  const result = new Array<number>(items.length).fill(0);
  if (!items.length || !(maxDropSt > 0)) return result;

  let runIndices: number[] = [];
  const flushRun = () => {
    const len = runIndices.length;
    if (len >= 2) {
      const phraseDrop = Math.min(maxDropSt, 0.4 * (len - 1));
      for (let k = 0; k < len; k++) {
        const drop = k === 0 ? 0 : -(phraseDrop * (k / (len - 1)));
        result[runIndices[k]] = drop === 0 ? 0 : Number(drop.toFixed(3));
      }
    }
    runIndices = [];
  };

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.pinnedByProsody) {
      flushRun();
      result[i] = 0;
      continue;
    }
    runIndices.push(i);
    if (item.phraseEnd || (item.gapAfterMs ?? 0) >= 160) {
      flushRun();
    }
  }
  flushRun();

  return result;
}
