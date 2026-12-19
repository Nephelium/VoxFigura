import {
  PRESSURE_LIMIT_PA,
  SAMPLE_RATE_HZ,
  hzToSt,
  isValidF0Hz,
  msToSamples,
  samplesToMs,
  type Clip,
  type F0PinPoint,
  type F0PinSegment,
  type PhonationAnchor,
  type Syllable,
  type VcProject,
} from '@vocalcut/core';
import {
  EXTIPA_PAUSE_SOURCE,
  EXTIPA_TIMED_PAUSE_MAX_MS,
  IPA_LONG_PAUSE_MS,
  IPA_MEDIUM_PAUSE_MS,
  IPA_SPACE_PAUSE_MS,
  IPA_SPACE_PAUSE_TOKEN,
  extractChunkOnlyPause,
  longPause,
  parseExtIpaPause,
  pauseMark,
  splitIpaSpanTokens,
} from '@vocalcut/g2p';
import { planDialect, tokenizeDialect, toneDigits, type DialectLexiconEntry, type SavedDialect } from '@/data/dialect-user-library';
import { t } from '@/i18n';
import {
  RECORDED_IPA_SET_ID,
  isUserModifiedIpaPose,
  loadModelDefaultIpaPoses,
  prepareModelDefaultIpaSynthesis,
  selectedIpaPoseSetId,
} from '@/data/ipa-pose-sets';
import { textPoseSource } from '@/data/ipa-pose-source';
import {
  buildSyllableQtaTargets,
  parseIpaSuprasegmentals,
  phoneTraits,
  poseLookupIpa,
  resolveCodaReleaseForSyllable,
  writtenToneLevels,
} from '@/data/ipa-segments';
import {
  scaleContourForReferenceF0,
  type SavedEntryProsody,
  type SavedF0Point,
  type SavedPhonationPoint,
  type SavedPressurePoint,
  type SavedSyllableProsody,
} from '@/data/lexicon-prosody';
import { bareIpa, dictionaryIpaUnits, type DictionaryRow } from '@/data/pronunciation-dictionaries';
import { extractMixedProsodyRuns, mapProsodyRunDurationsMs, mapProsodyRunPhoneDurationsMs, mapProsodyRunPitchToTimeline, predictSpeechProsody, textProsodyEnabled } from '@/data/prosody-model';
import { DEFAULT_TRACT_EXTRAS } from '@/data/ptb-ipa-presets';
import {
  CHECKED_RIME_DURATION_SCALE,
  applyCheckedRimeShortening,
  classifySyllableSourceKind,
  computePhraseDeclinationSt,
  connectedRuleDurationScale,
  isSegmentVoicedAt,
  isSiniticCheckedSyllable,
  resolveSyllableToneAnchors,
  speechPhoneDurations,
  speechStopTiming,
  type SyllableSourceKind,
} from '@/data/speech-timing';
import {
  formatUserLexiconIpa,
  lookupUserLexiconEntry,
  type LexiconLang,
  type UserLexiconEntry,
} from '@/data/user-lexicon';
import { synthesisGainMode, voiceRenderMode } from '@/data/voice-renderer';
import {
  buildPhonationAnchorsFromVoqsSyllables,
  parseVoqsScopedText,
  voqsReadingChunks,
  type ActiveVoqsState,
} from '@/data/voqs-parser';
import type { ManagedDictionaryKind } from '@/data/dictionary-registry';
import type { WorkbenchStore } from '@/stores/workbench';
import { isExplicitNonModalAnchor, resolveSyllablePoseSource } from './annotation-audio';
import { evaluateControlPitch } from './control-pitch';
import {
  buildSegmentsForSyllable,
  estimateSyllableNaturalDurationMs,
  extractSegmentExtras,
  getFullPoseForIpa,
  splitIpaToPhonemes,
} from './research-utils';
import { synthesizeClipBySentences } from './sentence-synthesis';

export type AuditionMode = 'syllable' | 'flow';

export const SINGLE_SYLLABLE_GAP_MS = 260;
export const DICTIONARY_DEFAULT_SYLLABLE_MS = 380;
export const DICTIONARY_FLOW_SYLLABLE_MS = 250;

export interface AuditionTimingConfig {
  speed: number;
  citationSyllableMs: number;
  citationGapMs: number;
  flowSyllableMs: number;
}

export const AUDITION_TIMING_BOUNDS = {
  speed: { min: 0.4, max: 2.0, unit: '×' },
  citationSyllableMs: { min: 200, max: 700, unit: 'ms' },
  citationGapMs: { min: 80, max: 600, unit: 'ms' },
  flowSyllableMs: { min: 130, max: 450, unit: 'ms' },
} as const;

export const DEFAULT_AUDITION_TIMING: AuditionTimingConfig = {
  speed: 1,
  citationSyllableMs: DICTIONARY_DEFAULT_SYLLABLE_MS,
  citationGapMs: SINGLE_SYLLABLE_GAP_MS,
  flowSyllableMs: DICTIONARY_FLOW_SYLLABLE_MS,
};

function isInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

export function sanitizeAuditionTiming(raw: unknown): AuditionTimingConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_AUDITION_TIMING };
  const obj = raw as Record<string, unknown>;
  return {
    speed: isInRange(obj.speed, AUDITION_TIMING_BOUNDS.speed.min, AUDITION_TIMING_BOUNDS.speed.max)
      ? Number(obj.speed.toFixed(2))
      : DEFAULT_AUDITION_TIMING.speed,
    citationSyllableMs: isInRange(
      obj.citationSyllableMs,
      AUDITION_TIMING_BOUNDS.citationSyllableMs.min,
      AUDITION_TIMING_BOUNDS.citationSyllableMs.max,
    )
      ? Math.round(obj.citationSyllableMs)
      : DEFAULT_AUDITION_TIMING.citationSyllableMs,
    citationGapMs: isInRange(
      obj.citationGapMs,
      AUDITION_TIMING_BOUNDS.citationGapMs.min,
      AUDITION_TIMING_BOUNDS.citationGapMs.max,
    )
      ? Math.round(obj.citationGapMs)
      : DEFAULT_AUDITION_TIMING.citationGapMs,
    flowSyllableMs: isInRange(
      obj.flowSyllableMs,
      AUDITION_TIMING_BOUNDS.flowSyllableMs.min,
      AUDITION_TIMING_BOUNDS.flowSyllableMs.max,
    )
      ? Math.round(obj.flowSyllableMs)
      : DEFAULT_AUDITION_TIMING.flowSyllableMs,
  };
}

export function assertValidAuditionTiming(timing: AuditionTimingConfig): void {
  for (const key of ['speed', 'citationSyllableMs', 'citationGapMs', 'flowSyllableMs'] as const) {
    const val = timing[key];
    const bounds = AUDITION_TIMING_BOUNDS[key];
    if (!isInRange(val, bounds.min, bounds.max)) {
      throw new Error(t('research.dict.synth.errParamRange', { key, val, min: bounds.min, max: bounds.max, unit: bounds.unit }));
    }
  }
}

const COMPACT_SYL_TONE_RE =
  /[^˩˨˧˦˥꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁻()]+?(?:[˩˨˧˦˥꜒꜓꜔꜕꜖⁰¹²³⁴⁵]+(?:⁻[˩˨˧˦˥꜒꜓꜔꜕꜖⁰¹²³⁴⁵]+)?(?:\([˩˨˧˦˥꜒꜓꜔꜕꜖⁰¹²³⁴⁵]+\))?‿?|\([˩˨˧˦˥꜒꜓꜔꜕꜖⁰¹²³⁴⁵]+\)‿?)/gu;

/**
 * Defensive syllable boundary splitter used exclusively during dictionary compilation
 * (leaving editor unit indexing in `dictionaryIpaUnits` untouched). Splits unspaced multi-tone
 * transcriptions while keeping full sandhi parentheses `(...)` attached to the preceding syllable.
 */
export function splitCompilationIpaUnits(rawIpa: string): string[] {
  const units = dictionaryIpaUnits(rawIpa);
  if (units.length !== 1) return units;
  const single = units[0];
  COMPACT_SYL_TONE_RE.lastIndex = 0;
  const parts: string[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = COMPACT_SYL_TONE_RE.exec(single)) !== null) {
    parts.push(match[0]);
    lastIndex = COMPACT_SYL_TONE_RE.lastIndex;
  }
  if (lastIndex < single.length && lastIndex > 0) {
    const tail = single.slice(lastIndex).trim();
    if (tail) parts.push(tail);
  }
  if (parts.length >= 2 && parts.every((p) => splitIpaToPhonemes(p).length > 0)) {
    return parts;
  }
  return units;
}

export function stopSafeSyllableFloorMs(phones: readonly string[]): number {
  return phones.reduce((sum, sym) => sum + (phoneTraits(sym).stop ? 14 : 15), 0);
}

export function computeDictionarySyllableDurationMs(params: {
  phones: readonly string[];
  mode: AuditionMode;
  checked: boolean;
  neutralTone: boolean;
  isFinal: boolean;
  rateScale: number;
  timing?: Partial<AuditionTimingConfig>;
}): number {
  const { phones, mode, checked, neutralTone, isFinal, rateScale, timing } = params;
  const minFloorMs = Math.max(55, stopSafeSyllableFloorMs(phones));
  const base =
    mode === 'syllable'
      ? (timing?.citationSyllableMs ?? DICTIONARY_DEFAULT_SYLLABLE_MS)
      : (timing?.flowSyllableMs ?? DICTIONARY_FLOW_SYLLABLE_MS);
  if (checked) {
    // Checked entering tone: keep onset untouched (1.0×), shorten rime portion (~0.70×).
    const priors = speechPhoneDurations(phones);
    const totalPrior = priors.reduce((a, b) => a + b, 0) || 1;
    const onsetEnd = phones.findIndex((sym) => {
      const t = phoneTraits(sym);
      return (t.vowel && !t.nonSyllabic) || t.syllabic;
    });
    const onsetShare =
      onsetEnd > 0
        ? priors.slice(0, onsetEnd).reduce((a, b) => a + b, 0) / totalPrior
        : 0;
    const rimeScale = mode === 'syllable' ? 0.72 : CHECKED_RIME_DURATION_SCALE;
    const effectiveFactor = onsetShare + (1 - onsetShare) * rimeScale;
    return Math.max(minFloorMs, Math.round(base * effectiveFactor * rateScale));
  }
  const factor =
    mode === 'syllable'
      ? neutralTone
        ? 0.72
        : 1.0
      : neutralTone
        ? 0.62
        : isFinal
          ? 1.12
          : 1.0;
  return Math.max(minFloorMs, Math.round(base * factor * rateScale));
}

export function clipLangForDictionarySource(
  sourceKind: ManagedDictionaryKind,
  entryLang?: LexiconLang,
): 'cmn' | 'en' | 'ja' | 'ipa' {
  const g = guessProsodyLangForSource(sourceKind, entryLang);
  if (g === 'zh') return 'cmn';
  if (g === 'ko') return 'ipa';
  return g;
}

export interface CompiledClipFragment {
  syllableOrder: string[];
  syllables: Record<string, Syllable>;
  totalSmp: number;
  f0Pins: Array<{ id: string; points: F0PinPoint[] }>;
  voqsAnchors: PhonationAnchor[];
  badge: string;
  syllableSourceKinds?: Record<string, SyllableSourceKind>;
}

const DEFAULT_PRESSURE_ENVELOPE: ReadonlyArray<{ u: number; pressure_pa: number }> = [
  { u: 0, pressure_pa: 640 },
  { u: 0.35, pressure_pa: 840 },
  { u: 0.85, pressure_pa: 760 },
  { u: 1, pressure_pa: 500 },
];

function isDefaultPressureEnvelope(points: ReadonlyArray<{ u: number; pressure_pa: number }> | undefined): boolean {
  if (!points?.length) return true;
  if (points.length !== 4) return false;
  const us = [0, 0.35, 0.85, 1];
  const a = [640, 840, 760, 500];
  const b = [680, 860, 790, 520];
  return (
    points.every((pt, i) => Math.abs(pt.u - us[i]) < 1e-4) &&
    (points.every((pt, i) => pt.pressure_pa === a[i]) || points.every((pt, i) => pt.pressure_pa === b[i]))
  );
}

function samplePitchSeriesAt(
  times: readonly number[],
  hzList: readonly number[],
  targetSmp: number,
): number | undefined {
  if (!times.length || times.length !== hzList.length) return undefined;
  if (targetSmp <= times[0]) return isValidF0Hz(hzList[0]) ? hzList[0] : undefined;
  const lastIdx = times.length - 1;
  if (targetSmp >= times[lastIdx]) return isValidF0Hz(hzList[lastIdx]) ? hzList[lastIdx] : undefined;
  let lo = 0;
  let hi = lastIdx;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= targetSmp) lo = mid;
    else hi = mid;
  }
  const t0 = times[lo];
  const t1 = times[hi];
  const h0 = hzList[lo];
  const h1 = hzList[hi];
  if (!isValidF0Hz(h0) && !isValidF0Hz(h1)) return undefined;
  if (!isValidF0Hz(h0)) return h1;
  if (!isValidF0Hz(h1)) return h0;
  const w = (targetSmp - t0) / Math.max(1, t1 - t0);
  return h0 + (h1 - h0) * w;
}

function sampleContourFromPitch(
  times: readonly number[],
  hzList: readonly number[],
  startSmp: number,
  endSmp: number,
  sampleCount: number,
): SavedF0Point[] | undefined {
  if (endSmp <= startSmp || !times.length) return undefined;
  const span = Math.max(1, endSmp - startSmp);
  const count = Math.max(2, sampleCount);
  const pts: SavedF0Point[] = [];
  for (let i = 0; i < count; i++) {
    const u = i / (count - 1);
    const tSmp = startSmp + u * span;
    const hz = samplePitchSeriesAt(times, hzList, tSmp);
    if (hz !== undefined && isValidF0Hz(hz)) {
      pts.push({ u: Number(u.toFixed(4)), hz: Number(hz.toFixed(2)) });
    }
  }
  return pts.length >= 2 ? pts : undefined;
}

function extractPhonationInSpan(
  anchors: readonly PhonationAnchor[],
  startSmp: number,
  endSmp: number,
): SavedPhonationPoint[] | undefined {
  if (!anchors.length || endSmp <= startSmp) return undefined;
  const sorted = [...anchors].sort((a, b) => a.t_smp - b.t_smp);
  const span = Math.max(1, endSmp - startSmp);
  const out: SavedPhonationPoint[] = [];

  // Carry the anchor active right at startSmp if it is non-modal.
  let activeBefore: PhonationAnchor | undefined;
  for (const a of sorted) {
    if (a.t_smp <= startSmp) activeBefore = a;
    else break;
  }
  if (activeBefore && isExplicitNonModalAnchor(activeBefore)) {
    out.push({
      u: 0,
      regime: activeBefore.regime,
      blend: Number(activeBefore.blend.toFixed(4)),
      ...(activeBefore.larynx_height_cm !== undefined ? { larynxHeightCm: activeBefore.larynx_height_cm } : {}),
      ...(activeBefore.voqs ? { voqs: { ...activeBefore.voqs } } : {}),
      ...(activeBefore.glottis ? { glottis: { ...activeBefore.glottis } } : {}),
    });
  }

  for (const a of sorted) {
    if (a.t_smp <= startSmp || a.t_smp >= endSmp) continue;
    const u = Number(((a.t_smp - startSmp) / span).toFixed(4));
    out.push({
      u,
      regime: a.regime,
      blend: Number(a.blend.toFixed(4)),
      ...(a.larynx_height_cm !== undefined ? { larynxHeightCm: a.larynx_height_cm } : {}),
      ...(a.voqs ? { voqs: { ...a.voqs } } : {}),
      ...(a.glottis ? { glottis: { ...a.glottis } } : {}),
    });
  }

  // Drop trivial all-modal anchor lists.
  const hasNonModal = out.some(
    (p) => p.regime !== 'modal' || (p.voqs?.symbol && p.voqs.symbol !== 'V') || (p.larynxHeightCm !== undefined && Math.abs(p.larynxHeightCm) > 1e-4),
  );
  return hasNonModal ? out : undefined;
}

function evaluateClipPitch(project: VcProject, clip: Clip): { times: number[]; hz: number[]; fRef: number } {
  const voice = clip.voice_id ? project.voices[clip.voice_id] : Object.values(project.voices)[0];
  const fRef = voice?.f0_ref_hz ?? 165;
  const syllables = clip.syllable_order
    .map((id) => clip.syllables[id])
    .filter((s): s is Syllable => Boolean(s));
  const anchors = project.phonation_anchor_order
    .map((id) => project.phonation_anchors[id])
    .filter((a): a is PhonationAnchor => Boolean(a));
  const totalSmp = Math.max(
    clip.end_smp,
    ...syllables.map((s) => s.end_smp),
  );
  const res = evaluateControlPitch(project, syllables, totalSmp, fRef, true, true, anchors, {
    speechRegisterRatio: 1,
  });
  if (!res.ok) return { times: [], hz: [], fRef };
  return { times: res.value.times_smp, hz: res.value.f0_hz, fRef };
}

export function buildSyllableIpaDisplay(syllable: Syllable, language: LexiconLang = 'ipa'): string {
  const phones = syllable.segments
    .filter((seg) => seg.role !== 'rest' && seg.ipa.trim() !== '' && seg.ipa !== 'sil')
    .map((seg) => seg.ipa.replace(/['’]/gu, 'ˈ'));
  const markedStress = syllable.segments.find((seg) => seg.stress)?.stress;
  const stress = markedStress === 1 || markedStress === 2 ? markedStress : undefined;
  return formatUserLexiconIpa(phones, language, syllable.tone_levels, stress);
}

export function buildEntryIpaFromClip(clip: Clip | undefined, separator = ' '): string {
  if (!clip) return '';
  const parts: string[] = [];
  for (const id of clip.syllable_order) {
    const syl = clip.syllables[id];
    if (!syl) continue;
    const unit = buildSyllableIpaDisplay(syl, 'ipa');
    if (unit) parts.push(unit);
  }
  return parts.join(separator);
}

export function captureSyllableProsodyState(
  project: VcProject,
  clip: Clip,
  syllable: Syllable,
  speaker: string,
  language: LexiconLang = 'ipa',
): SavedSyllableProsody | null {
  const segments = syllable.segments.filter(
    (seg) => seg.role !== 'rest' && seg.ipa.trim() !== '' && seg.ipa !== 'sil',
  );
  if (!segments.length) return null;

  const pitch = evaluateClipPitch(project, clip);
  const anchors = project.phonation_anchor_order
    .map((id) => project.phonation_anchors[id])
    .filter((a): a is PhonationAnchor => Boolean(a));

  const durationsSmp = segments.map((s) => Math.max(1, s.end_smp - s.start_smp));
  const totalDurSmp = durationsSmp.reduce((a, b) => a + b, 0);
  const segmentRatios = durationsSmp.map((d) => Number((d / Math.max(1, totalDurSmp)).toFixed(4)));
  const authoredSegIds = new Set(
    (syllable.overrides?.poses ?? [])
      .map((p) => p.seg_id ?? syllable.segments[p.seg_index]?.id)
      .filter((id): id is string => Boolean(id)),
  );
  const segmentPoses = segments.map((seg) => ({
    ipa: seg.ipa,
    params19:
      seg.params && seg.params.length === 19
        ? [...seg.params]
        : [...getFullPoseForIpa(seg.ipa, undefined, speaker).params19],
    extras: extractSegmentExtras(seg, speaker),
    ...(authoredSegIds.has(seg.id) ? { authored: true } : {}),
  }));

  const f0Contour = sampleContourFromPitch(pitch.times, pitch.hz, syllable.start_smp, syllable.end_smp, 21);
  const pressure = !isDefaultPressureEnvelope(syllable.overrides?.pressure)
    ? syllable.overrides.pressure.map((p) => ({ u: Number(p.u.toFixed(4)), pressure_pa: Math.round(p.pressure_pa) }))
    : undefined;
  const phonation = extractPhonationInSpan(anchors, syllable.start_smp, syllable.end_smp);
  const markedStress = segments.find((seg) => seg.stress)?.stress;
  const stress = markedStress === 1 || markedStress === 2 ? markedStress : undefined;
  const ipaPhones = segments.map((seg) => seg.ipa);

  return {
    text: syllable.text.trim(),
    ipa: buildSyllableIpaDisplay(syllable, language),
    ipaPhones,
    ...(syllable.tone_levels ? { toneLevels: syllable.tone_levels } : {}),
    ...(stress ? { stress } : {}),
    durationMs: Math.max(1, Math.round(samplesToMs(syllable.end_smp - syllable.start_smp))),
    segmentRatios,
    segmentPoses,
    ...(f0Contour ? { f0Contour, f0RefHz: pitch.fRef } : {}),
    ...(pressure ? { pressure } : {}),
    ...(phonation ? { phonation } : {}),
  };
}

export function captureEntryProsodyState(
  project: VcProject,
  clip: Clip,
  speaker: string,
  poseSetId: string,
  language: LexiconLang = 'ipa',
): SavedEntryProsody | null {
  const ordered = clip.syllable_order
    .map((id) => clip.syllables[id])
    .filter((syl): syl is Syllable => Boolean(syl && syl.segments.some((s) => s.role !== 'rest' && s.ipa.trim() && s.ipa !== 'sil')));
  if (!ordered.length) return null;

  const pitch = evaluateClipPitch(project, clip);
  const anchors = project.phonation_anchor_order
    .map((id) => project.phonation_anchors[id])
    .filter((a): a is PhonationAnchor => Boolean(a));

  const captured: SavedSyllableProsody[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const syl = ordered[i];
    const next = ordered[i + 1];
    const segments = syl.segments.filter(
      (seg) => seg.role !== 'rest' && seg.ipa.trim() !== '' && seg.ipa !== 'sil',
    );
    if (!segments.length) continue;

    const durationsSmp = segments.map((s) => Math.max(1, s.end_smp - s.start_smp));
    const sumSmp = durationsSmp.reduce((a, b) => a + b, 0);
    const segmentRatios = durationsSmp.map((d) => Number((d / Math.max(1, sumSmp)).toFixed(4)));
    const authoredSegIds = new Set(
      (syl.overrides?.poses ?? [])
        .map((p) => p.seg_id ?? syl.segments[p.seg_index]?.id)
        .filter((id): id is string => Boolean(id)),
    );
    const segmentPoses = segments.map((seg) => ({
      ipa: seg.ipa,
      params19:
        seg.params && seg.params.length === 19
          ? [...seg.params]
          : [...getFullPoseForIpa(seg.ipa, undefined, speaker).params19],
      extras: extractSegmentExtras(seg, speaker),
      ...(authoredSegIds.has(seg.id) ? { authored: true } : {}),
    }));
    const f0Contour = sampleContourFromPitch(pitch.times, pitch.hz, syl.start_smp, syl.end_smp, 17);
    const pressure = !isDefaultPressureEnvelope(syl.overrides?.pressure)
      ? syl.overrides.pressure.map((p) => ({ u: Number(p.u.toFixed(4)), pressure_pa: Math.round(p.pressure_pa) }))
      : undefined;
    const phonation = extractPhonationInSpan(anchors, syl.start_smp, syl.end_smp);
    const pauseAfterMs = next ? Math.max(0, Math.round(samplesToMs(next.start_smp - syl.end_smp))) : 0;
    const markedStress = segments.find((seg) => seg.stress)?.stress;
    const stress = markedStress === 1 || markedStress === 2 ? markedStress : undefined;

    captured.push({
      text: syl.text.trim(),
      ipa: buildSyllableIpaDisplay(syl, language),
      ipaPhones: segments.map((s) => s.ipa),
      ...(syl.tone_levels ? { toneLevels: syl.tone_levels } : {}),
      ...(stress ? { stress } : {}),
      durationMs: Math.max(1, Math.round(samplesToMs(syl.end_smp - syl.start_smp))),
      pauseAfterMs,
      segmentRatios,
      segmentPoses,
      ...(f0Contour ? { f0Contour, f0RefHz: pitch.fRef } : {}),
      ...(pressure ? { pressure } : {}),
      ...(phonation ? { phonation } : {}),
    });
  }

  if (!captured.length) return null;
  const firstStart = ordered[0].start_smp;
  const lastEnd = ordered[ordered.length - 1].end_smp;
  const totalDurationMs = Math.max(1, Math.round(samplesToMs(lastEnd - firstStart)));
  const pointCount = Math.max(21, Math.min(65, captured.length * 11));
  const f0Contour = sampleContourFromPitch(pitch.times, pitch.hz, firstStart, lastEnd, pointCount);

  return {
    version: 1,
    poseSetId,
    totalDurationMs,
    syllables: captured,
    ...(f0Contour ? { f0Contour, f0RefHz: pitch.fRef } : {}),
  };
}

/**
 * Remove automatic trailing `*_ph_end` / `*_pa_voqs_restore_*` modal reset anchors whenever another
 * explicit phonation/VoQS anchor starts at the exact same sample timestamp (`t_smp`), preventing
 * same-timestamp ordering collisions and 40 ms fade dips across directive boundaries.
 */
function isAutoModalResetAnchor(anc: PhonationAnchor): boolean {
  return anc.id.endsWith('_ph_end') || /_pa_voqs_restore_\d+$/u.test(anc.id) || /^pa_voqs_restore_\d+$/u.test(anc.id);
}

export function dedupePhonationResetAnchors(anchors: readonly PhonationAnchor[]): PhonationAnchor[] {
  const explicitTimes = new Set<number>();
  for (const anc of anchors) {
    if (!isAutoModalResetAnchor(anc)) {
      explicitTimes.add(anc.t_smp);
    }
  }
  return anchors
    .filter((anc) => !(isAutoModalResetAnchor(anc) && explicitTimes.has(anc.t_smp)))
    .sort((a, b) => a.t_smp - b.t_smp);
}

function validateSavedPressurePoints(points: readonly SavedPressurePoint[] | undefined): SavedPressurePoint[] {
  if (!points?.length) return DEFAULT_PRESSURE_ENVELOPE.map((p) => ({ ...p }));
  return points.map((p) => {
    if (!Number.isFinite(p.u) || p.u < 0 || p.u > 1) {
      throw new Error(t('research.dict.synth.errPressureU', { u: p.u }));
    }
    if (!Number.isFinite(p.pressure_pa) || p.pressure_pa < PRESSURE_LIMIT_PA.min || p.pressure_pa > PRESSURE_LIMIT_PA.max) {
      throw new Error(t('research.dict.synth.errPressureVal', { pa: p.pressure_pa, min: PRESSURE_LIMIT_PA.min, max: PRESSURE_LIMIT_PA.max }));
    }
    return { u: p.u, pressure_pa: Math.round(p.pressure_pa) };
  });
}

function buildPhonationAnchorsFromSaved(
  points: readonly SavedPhonationPoint[],
  startSmp: number,
  endSmp: number,
  idPrefix: string,
  syllableId: string,
): PhonationAnchor[] {
  const span = Math.max(1, endSmp - startSmp);
  const out: PhonationAnchor[] = [];
  points.forEach((pt, idx) => {
    out.push({
      id: `${idPrefix}_ph_${idx + 1}`,
      t_smp: startSmp + Math.round(pt.u * span),
      regime: pt.regime,
      blend: pt.blend,
      syllable_id: syllableId,
      ...(pt.larynxHeightCm !== undefined ? { larynx_height_cm: pt.larynxHeightCm } : {}),
      ...(pt.voqs ? { voqs: { ...pt.voqs } } : {}),
      ...(pt.glottis ? { glottis: { ...pt.glottis } } : {}),
    });
  });
  // Restore modal phonation at end of syllable so it doesn't bleed across gaps unless next syllable overrides.
  out.push({
    id: `${idPrefix}_ph_end`,
    t_smp: endSmp,
    regime: 'modal',
    blend: 1,
    syllable_id: syllableId,
  });
  return out;
}

export function buildF0PinSegments(
  pins: ReadonlyArray<{ id: string; points: F0PinPoint[] }>,
): F0PinSegment[] {
  const out: F0PinSegment[] = [];
  for (const pin of pins) {
    if (pin.points.length < 2) continue;
    const sorted = [...pin.points]
      .filter((pt) => Number.isFinite(pt.t_smp) && isValidF0Hz(pt.f0_hz))
      .sort((a, b) => a.t_smp - b.t_smp);
    if (sorted.length < 2) continue;
    out.push({
      id: pin.id,
      start_smp: sorted[0].t_smp,
      end_smp: sorted[sorted.length - 1].t_smp,
      points: sorted,
      transition_ms: 25,
      exit_fit_ms: 30,
    });
  }
  return out;
}

/**
 * Rebuild a `CompiledClipFragment` directly from a saved `SavedEntryProsody` snapshot.
 * - `mode === 'flow'`: reproduces saved syllable durations, inter-syllable pauses, segment ratios, poses, F0 contour, pressure, and VoQS.
 * - `mode === 'syllable'`: keeps each syllable's internal timing/contour/poses, but isolates syllables with `SINGLE_SYLLABLE_GAP_MS` pauses and `s<n>_` prefixes.
 */
export function buildFragmentFromSavedProsody(
  prosody: SavedEntryProsody,
  options: {
    mode: AuditionMode;
    speaker: string;
    fRef: number;
    rateScale: number;
    poseSetId: string;
    idPrefix?: string;
    citationGapMs?: number;
  },
): CompiledClipFragment {
  const { mode, speaker, fRef, rateScale, poseSetId, idPrefix = 'saved', citationGapMs } = options;
  const syllableOrder: string[] = [];
  const syllables: Record<string, Syllable> = {};
  const f0Pins: Array<{ id: string; points: F0PinPoint[] }> = [];
  const voqsAnchors: PhonationAnchor[] = [];
  let cursor = 0;
  const savedDeclinations =
    mode === 'flow' && !prosody.f0Contour?.length
      ? computePhraseDeclinationSt(
          prosody.syllables.map((s, sIdx) => ({
            gapAfterMs: sIdx === prosody.syllables.length - 1 ? 0 : (s.pauseAfterMs ?? 0) * rateScale,
            pinnedByProsody: Boolean(s.f0Contour?.length || !s.toneLevels),
          })),
        )
      : prosody.syllables.map(() => 0);

  prosody.syllables.forEach((item, idx) => {
    const sylId = mode === 'syllable' ? `s${idx + 1}_${idPrefix}_syl_${idx + 1}` : `${idPrefix}_syl_${idx + 1}`;
    const phones = item.ipaPhones.length ? [...item.ipaPhones] : ['ə'];
    const durMs = Math.max(55, Math.round(item.durationMs * rateScale));
    const durSmp = msToSamples(durMs);
    const startSmp = cursor;
    const endSmp = startSmp + durSmp;

    const segments = buildSegmentsForSyllable(
      sylId,
      phones,
      startSmp,
      endSmp,
      speaker,
      prosody.poseSetId ?? poseSetId,
      {
        segmentRatios: item.segmentRatios,
        segmentPoses: item.segmentPoses,
      },
    );

    const pressure: SavedPressurePoint[] = validateSavedPressurePoints(item.pressure);

    const authoredPoses = segments
      .map((seg, segIdx) => (item.segmentPoses?.[segIdx]?.authored === true ? { seg_index: segIdx, seg_id: seg.id, delta: {} } : null))
      .filter((pose): pose is { seg_index: number; seg_id: string; delta: Record<string, never> } => Boolean(pose));

    const toneAnchors = resolveSyllableToneAnchors(segments, startSmp, endSmp);
    syllableOrder.push(sylId);
    syllables[sylId] = {
      id: sylId,
      text: item.text || item.ipa,
      ipa: phones,
      nucleus_index: Math.max(0, segments.findIndex((s) => s.role === 'nucleus')),
      start_smp: startSmp,
      end_smp: endSmp,
      tone_levels: item.toneLevels,
      anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
      segments,
      targets: buildSyllableQtaTargets(sylId, startSmp, endSmp, {
        effectiveTone: item.toneLevels,
        stress: item.stress,
        declinationSt: savedDeclinations[idx] ?? 0,
        fRefHz: fRef,
        voiced: segments.some((s) => isSegmentVoicedAt(s, s.end_smp - 1)),
        voicedStartSmp: toneAnchors.voicedStartSmp,
      }),
      overrides: {
        poses: authoredPoses,
        f0_resid: [],
        pressure,
        glottis: [{ u0: 0, u1: 1, preset: 'modal', blend: 1 }],
      },
    };

    if (item.f0Contour?.length && (mode === 'syllable' || !prosody.f0Contour?.length)) {
      const scaled = scaleContourForReferenceF0(item.f0Contour, item.f0RefHz ?? prosody.f0RefHz, fRef);
      const pts: F0PinPoint[] = scaled.map((pt) => ({
        t_smp: startSmp + Math.round(pt.u * Math.max(1, durSmp - 1)),
        f0_hz: pt.hz,
      }));
      if (pts.length >= 2) {
        f0Pins.push({ id: `${sylId}_f0`, points: pts });
      }
    }

    if (item.phonation?.length) {
      voqsAnchors.push(...buildPhonationAnchorsFromSaved(item.phonation, startSmp, endSmp, sylId, sylId));
    }

    const isLast = idx === prosody.syllables.length - 1;
    const gapMs = isLast
      ? 0
      : mode === 'syllable'
        ? (citationGapMs ?? SINGLE_SYLLABLE_GAP_MS) * rateScale
        : Math.max(0, item.pauseAfterMs ?? 0) * rateScale;
    cursor = endSmp + msToSamples(gapMs);
  });

  if (mode === 'flow' && prosody.f0Contour?.length && syllableOrder.length > 0) {
    const firstStart = syllables[syllableOrder[0]].start_smp;
    const lastEnd = syllables[syllableOrder[syllableOrder.length - 1]].end_smp;
    const span = Math.max(1, lastEnd - firstStart - 1);
    const scaled = scaleContourForReferenceF0(prosody.f0Contour, prosody.f0RefHz, fRef);
    const pts: F0PinPoint[] = scaled.map((pt) => ({
      t_smp: firstStart + Math.round(pt.u * span),
      f0_hz: pt.hz,
    }));
    if (pts.length >= 2) {
      f0Pins.push({ id: `${idPrefix}_entry_f0`, points: pts });
    }
  }

  return {
    syllableOrder,
    syllables,
    totalSmp: cursor,
    f0Pins,
    voqsAnchors: dedupePhonationResetAnchors(voqsAnchors),
    badge: t('research.dict.synth.restoredBadge', { count: syllableOrder.length }),
  };
}

function buildDialectSyllableCitation(
  profile: SavedDialect,
  word: string,
  ipa: string,
  toneSpec?: string,
  mode: AuditionMode = 'syllable',
): Array<{
  word: string;
  ipa: string;
  levels: string;
  durScale: number;
  f0?: Array<{ u: number; hz: number }>;
  checked: boolean;
  neutralTone: boolean;
}> {
  const units = splitCompilationIpaUnits(ipa);
  if (!units.length) return [];
  const chars = [...word.trim()];
  const declared = toneSpec?.split(/[,，+\s]+/u).filter(Boolean) ?? [];
  return units.map((unit, idx) => {
    const supraseg = parseIpaSuprasegmentals(unit, { allowAsciiDigits: true });
    const parsedTone =
      mode === 'syllable'
        ? (supraseg.citationTone ?? supraseg.effectiveTone)
        : (supraseg.sandhiTone ?? supraseg.citationTone ?? supraseg.effectiveTone);
    const toneToken = declared[idx] || parsedTone || toneDigits(unit).match(/[0-5]{1,3}$/u)?.[0] || '';
    const matchedTone = profile.tones.find(
      (t, tIdx) =>
        t.id === toneToken ||
        t.name === toneToken ||
        `T${tIdx + 1}` === toneToken ||
        (toneToken && t.chao === toneToken),
    );
    const levels = matchedTone?.chao || (/^[0-5]{1,3}$/u.test(toneToken) ? toneToken : '');
    const checked = Boolean(matchedTone?.checked || supraseg.checked);
    const neutralTone = !declared[idx] && (mode === 'syllable' ? supraseg.citationNeutral : supraseg.neutralTone);
    return {
      word: chars.length === units.length ? chars[idx] : word,
      ipa: unit,
      levels,
      durScale: checked ? 0.55 : 1,
      f0: matchedTone?.f0,
      checked,
      neutralTone,
    };
  });
}

function appendDialectRowsToFragment(
  profile: SavedDialect,
  rows: Array<{
    word: string;
    ipa: string;
    levels: string;
    durScale: number;
    f0?: Array<{ u: number; hz: number }>;
    checked: boolean;
    neutralTone?: boolean;
    pause: number;
    explicitTimedPause?: boolean;
    entry?: DialectLexiconEntry;
    entrySyllableIndex?: number;
    entrySyllableCount?: number;
    voqsState?: ActiveVoqsState | null;
  }>,
  options: {
    mode: AuditionMode;
    speaker: string;
    fRef: number;
    rateScale: number;
    poseSetId: string;
    idPrefix: string;
    usePersonalOverlay: boolean;
    uniformSyllableMs?: number;
    useDictionaryRhythm?: boolean;
    timing?: Partial<AuditionTimingConfig>;
  },
): CompiledClipFragment {
  const { mode, speaker, fRef, rateScale, poseSetId, idPrefix, usePersonalOverlay } = options;
  const syllableOrder: string[] = [];
  const syllables: Record<string, Syllable> = {};
  const f0Pins: Array<{ id: string; points: F0PinPoint[] }> = [];
  const voqsAnchors: PhonationAnchor[] = [];
  const voqsSyllableItems: Array<{ syllableId: string; startSmp: number; endSmp: number; state: ActiveVoqsState | null }> = [];
  let cursor = 0;

  // Group indices so if an entire multi-syllable DialectLexiconEntry has saved `prosody`,
  // flow mode can honor its complete prosody (pauses + continuous F0 contour) cleanly.
  const overlayLang = profile.base === 'yue' ? 'yue' : 'zh';
  const userEntries = rows.map((row) =>
    usePersonalOverlay ? lookupUserLexiconEntry(row.word, overlayLang, { standard: profile.id }) : undefined,
  );
  const phoneRows = rows.map((row, idx) => {
    const savedSyl =
      row.entry?.prosody && row.entrySyllableIndex !== undefined
        ? row.entry.prosody.syllables[row.entrySyllableIndex]
        : undefined;
    const phones = savedSyl?.ipaPhones?.length
      ? [...savedSyl.ipaPhones]
      : userEntries[idx]?.ipaPhones?.length
        ? [...userEntries[idx]!.ipaPhones]
        : splitIpaToPhonemes(row.ipa);
    return phones.length ? phones : ['ə'];
  });

  const customRange = profile.pitchRangeHz;
  const pitchRangeSt =
    customRange &&
    customRange.length === 2 &&
    isValidF0Hz(customRange[0]) &&
    isValidF0Hz(customRange[1]) &&
    customRange[1] > customRange[0]
      ? hzToSt(customRange[1], customRange[0])
      : undefined;
  const declinationsSt =
    mode === 'flow'
      ? computePhraseDeclinationSt(
          rows.map((r, rIdx) => {
            const hasExplicitF0 = Boolean(r.f0?.length || userEntries[rIdx]?.f0Contour?.length);
            const toneStr = userEntries[rIdx]?.toneLevels ?? r.levels ?? '';
            const hasToneDigits = /[1-5]/.test(toneStr);
            const isLast = rIdx === rows.length - 1;
            const gapAfterMs = isLast
              ? 0
              : r.explicitTimedPause
                ? Math.min(EXTIPA_TIMED_PAUSE_MAX_MS, r.pause)
                : r.pause * rateScale;
            return {
              gapAfterMs,
              pinnedByProsody: hasExplicitF0 || (!hasToneDigits && !r.neutralTone),
            };
          }),
        )
      : rows.map(() => 0);

  let idx = 0;
  while (idx < rows.length) {
    const row = rows[idx];
    const entryProsody = row.entry?.prosody;
    const canRestoreWholeEntry =
      Boolean(
        entryProsody &&
          row.entrySyllableIndex === 0 &&
          row.entrySyllableCount &&
          entryProsody.syllables.length === row.entrySyllableCount &&
          idx + row.entrySyllableCount <= rows.length &&
          rows.slice(idx, idx + row.entrySyllableCount).every((r, offset) => r.entry === row.entry && r.entrySyllableIndex === offset),
      );

    if (canRestoreWholeEntry && entryProsody) {
      const sub = buildFragmentFromSavedProsody(entryProsody, {
        mode,
        speaker,
        fRef,
        rateScale,
        poseSetId: profile.poseSetId ?? poseSetId,
        idPrefix: `${idPrefix}_e${idx + 1}`,
        citationGapMs: options.timing?.citationGapMs,
      });
      const shift = cursor;
      for (const sid of sub.syllableOrder) {
        const s = sub.syllables[sid];
        syllableOrder.push(sid);
        syllables[sid] = {
          ...s,
          start_smp: s.start_smp + shift,
          end_smp: s.end_smp + shift,
          segments: s.segments.map((seg) => ({
            ...seg,
            start_smp: seg.start_smp + shift,
            end_smp: seg.end_smp + shift,
          })),
          targets: s.targets.map((t) => ({
            ...t,
            start_smp: t.start_smp + shift,
            end_smp: t.end_smp + shift,
          })),
        };
        voqsSyllableItems.push({
          syllableId: sid,
          startSmp: s.start_smp + shift,
          endSmp: s.end_smp + shift,
          state: row.voqsState ?? null,
        });
      }
      for (const pin of sub.f0Pins) {
        f0Pins.push({
          id: pin.id,
          points: pin.points.map((pt) => ({ ...pt, t_smp: pt.t_smp + shift })),
        });
      }
      if (!row.voqsState) {
        for (const anchor of sub.voqsAnchors) {
          voqsAnchors.push({ ...anchor, t_smp: anchor.t_smp + shift });
        }
      }
      const lastRow = rows[idx + entryProsody.syllables.length - 1];
      const citationGapMs = options.timing?.citationGapMs ?? SINGLE_SYLLABLE_GAP_MS;
      const trailingPauseMs =
        idx + entryProsody.syllables.length < rows.length
          ? mode === 'syllable'
            ? citationGapMs
            : lastRow.pause
          : mode === 'syllable'
            ? 0
            : lastRow.pause;
      const effectiveTrailingMs =
        (mode === 'flow' || idx + entryProsody.syllables.length >= rows.length) && lastRow.explicitTimedPause
          ? Math.min(EXTIPA_TIMED_PAUSE_MAX_MS, trailingPauseMs)
          : trailingPauseMs * rateScale;
      cursor = shift + sub.totalSmp + msToSamples(effectiveTrailingMs);
      idx += entryProsody.syllables.length;
      continue;
    }

    const sylId = mode === 'syllable' ? `s${idx + 1}_${idPrefix}_syl_${idx + 1}` : `${idPrefix}_syl_${idx + 1}`;
    const userEntry = userEntries[idx];
    const ipa = phoneRows[idx];
    const rawPhoneDurations = speechPhoneDurations(
      ipa,
      mode === 'flow' && rows[idx - 1]?.pause === 0 ? phoneRows[idx - 1].at(-1) : undefined,
      mode === 'flow' && row.pause === 0 ? phoneRows[idx + 1]?.[0] : undefined,
    );
    const phoneDurations = row.checked
      ? applyCheckedRimeShortening(ipa, rawPhoneDurations, CHECKED_RIME_DURATION_SCALE)
      : rawPhoneDurations;
    const minFloorMs = Math.max(55, stopSafeSyllableFloorMs(ipa));
    const neutralTone = Boolean(row.neutralTone ?? parseIpaSuprasegmentals(row.ipa, { allowAsciiDigits: true }).neutralTone);
    const durMs = userEntry?.preferredDurationMs
      ? Math.max(minFloorMs, Math.round(userEntry.preferredDurationMs * rateScale))
      : options.useDictionaryRhythm
        ? computeDictionarySyllableDurationMs({
            phones: ipa,
            mode,
            checked: row.checked,
            neutralTone,
            isFinal: idx === rows.length - 1,
            rateScale,
            timing: options.timing,
          })
        : options.uniformSyllableMs && options.uniformSyllableMs > 0
          ? Math.max(minFloorMs, Math.round(options.uniformSyllableMs * rateScale))
          : estimateSyllableNaturalDurationMs(ipa, row.checked ? 1.0 : row.durScale, rateScale, phoneDurations);
    const durSmp = msToSamples(durMs);
    const startSmp = cursor;
    const endSmp = startSmp + durSmp;

    const segments = buildSegmentsForSyllable(
      sylId,
      ipa,
      startSmp,
      endSmp,
      speaker,
      userEntry?.poseSetId ?? profile.poseSetId ?? poseSetId ?? RECORDED_IPA_SET_ID,
      {
        speechPhoneMs: phoneDurations,
        segmentRatios: userEntry?.segmentRatios,
        segmentPoses: userEntry?.segmentPoses,
      },
    );
    const codaRelease = resolveCodaReleaseForSyllable(ipa, {
      checked: row.checked,
      allowImplicitStopCoda: row.checked,
    });
    const lastSeg = segments.at(-1);
    if ((codaRelease === 'glottal' || codaRelease === 'unreleased' || (row.checked && lastSeg?.role === 'coda')) && lastSeg?.stop_timing) {
      lastSeg.stop_timing = speechStopTiming(lastSeg.ipa, samplesToMs(lastSeg.end_smp - lastSeg.start_smp), {
        unreleased: true,
      });
    }

    const toneLevels = userEntry?.toneLevels ?? row.levels;
    if (userEntry?.f0Contour?.length) {
      const scaled = scaleContourForReferenceF0(userEntry.f0Contour, userEntry.f0RefHz, fRef);
      const pts = scaled.map((pt) => ({
        t_smp: startSmp + Math.round(pt.u * Math.max(1, durSmp - 1)),
        f0_hz: pt.hz,
      }));
      if (pts.length >= 2) f0Pins.push({ id: `${sylId}_f0`, points: pts });
    } else if (toneLevels === row.levels && row.f0?.length) {
      if (row.f0.some((p) => !isValidF0Hz(p.hz) || p.u < 0 || p.u > 1)) {
        throw new Error(t('research.dict.synth.errInvalidToneF0', { word: row.word }));
      }
      if (row.f0.length >= 2) {
        f0Pins.push({
          id: `${sylId}_f0`,
          points: row.f0.map((pt) => ({
            f0_hz: pt.hz,
            t_smp: startSmp + Math.round(pt.u * Math.max(1, durSmp - 1)),
          })),
        });
      }
    }

    if (userEntry?.phonation?.length && !row.voqsState) {
      voqsAnchors.push(...buildPhonationAnchorsFromSaved(userEntry.phonation, startSmp, endSmp, sylId, sylId));
    }

    const pressure = userEntry?.pressure?.length
      ? userEntry.pressure.map((p) => {
          if (!Number.isFinite(p.pressure_pa) || p.pressure_pa < PRESSURE_LIMIT_PA.min || p.pressure_pa > PRESSURE_LIMIT_PA.max) {
            throw new Error(t('research.dict.synth.errPressureVal', { pa: p.pressure_pa, min: PRESSURE_LIMIT_PA.min, max: PRESSURE_LIMIT_PA.max }));
          }
          return { u: p.u, pressure_pa: Math.round(p.pressure_pa) };
        })
      : DEFAULT_PRESSURE_ENVELOPE.map((p) => ({ ...p }));

    const authoredPoses = segments
      .map((seg, segIdx) => (userEntry?.segmentPoses?.[segIdx]?.authored === true ? { seg_index: segIdx, seg_id: seg.id, delta: {} } : null))
      .filter((pose): pose is { seg_index: number; seg_id: string; delta: Record<string, never> } => Boolean(pose));

    const toneAnchors = resolveSyllableToneAnchors(segments, startSmp, endSmp);
    syllableOrder.push(sylId);
    syllables[sylId] = {
      id: sylId,
      text: row.word,
      ipa,
      start_smp: startSmp,
      end_smp: endSmp,
      nucleus_index: Math.max(0, segments.findIndex((segment) => segment.role === 'nucleus')),
      tone_levels: toneLevels || undefined,
      ...(row.checked ? { checked: true } : {}),
      ...(codaRelease ? { coda_release: codaRelease } : {}),
      anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
      segments,
      targets: buildSyllableQtaTargets(sylId, startSmp, endSmp, {
        effectiveTone: toneLevels || undefined,
        declinationSt: declinationsSt[idx] ?? 0,
        fRefHz: fRef,
        voiced: segments.some((s) => isSegmentVoicedAt(s, s.end_smp - 1)),
        checked: Boolean(row.checked),
        neutralTone: Boolean(row.neutralTone),
        voicedStartSmp: toneAnchors.voicedStartSmp,
        pitchRangeSt,
      }),
      overrides: {
        poses: authoredPoses,
        pressure,
        f0_resid: [],
        glottis: [{ u0: 0, u1: 1, preset: 'modal', blend: 1 }],
      },
    };
    voqsSyllableItems.push({
      syllableId: sylId,
      startSmp,
      endSmp,
      state: row.voqsState ?? null,
    });

    const isLast = idx === rows.length - 1;
    const citationGapMs = options.timing?.citationGapMs ?? SINGLE_SYLLABLE_GAP_MS;
    const gapMs = isLast ? (mode === 'syllable' ? 0 : row.pause) : mode === 'syllable' ? citationGapMs : row.pause;
    const effectiveGapMs =
      (mode === 'flow' || isLast) && row.explicitTimedPause
        ? Math.min(EXTIPA_TIMED_PAUSE_MAX_MS, gapMs)
        : gapMs * rateScale;
    cursor = endSmp + msToSamples(effectiveGapMs);
    idx++;
  }

  const mergedVoqsAnchors = dedupePhonationResetAnchors([
    ...buildPhonationAnchorsFromVoqsSyllables(voqsSyllableItems),
    ...voqsAnchors,
  ]);
  const dialectSourceKinds: Record<string, SyllableSourceKind> = {};
  for (const sid of syllableOrder) {
    dialectSourceKinds[sid] = 'untrained_lang';
  }

  return {
    syllableOrder,
    syllables,
    totalSmp: cursor,
    f0Pins,
    voqsAnchors: mergedVoqsAnchors,
    badge: t('research.dict.synth.profileBadge', { name: profile.name, count: syllableOrder.length }),
    syllableSourceKinds: dialectSourceKinds,
  };
}

/**
 * Compile arbitrary dialect text (supporting `{VoQS}` scopes + inline `[IPA]` spans + dialect lexicon + tone & sandhi rules)
 * into a reusable `CompiledClipFragment`.
 */
export function compileDialectTextFragment(
  profile: SavedDialect,
  rawText: string,
  options: {
    choices?: Record<string, number>;
    speaker: string;
    fRef: number;
    rateScale: number;
    poseSetId: string;
    idPrefix?: string;
    mode?: AuditionMode;
    usePersonalOverlay?: boolean;
  },
): CompiledClipFragment {
  const mode = options.mode ?? 'flow';
  const idPrefix = options.idPrefix ?? 'dialect';
  const text = rawText.trim();
  if (!text) throw new Error(t('research.dict.synth.errEmptyText'));

  const voqsParsed = parseVoqsScopedText(text);
  const allRows: Array<{
    word: string;
    ipa: string;
    levels: string;
    durScale: number;
    f0?: Array<{ u: number; hz: number }>;
    checked: boolean;
    pause: number;
    explicitTimedPause?: boolean;
    entry?: DialectLexiconEntry;
    entrySyllableIndex?: number;
    entrySyllableCount?: number;
    voqsState?: ActiveVoqsState | null;
  }> = [];

  for (const voqsChunk of voqsReadingChunks(voqsParsed)) {
    const subText = voqsChunk.text;
    if (!subText.trim()) {
      if (!voqsChunk.syntheticSpace && allRows.length > 0) {
        allRows[allRows.length - 1].pause = Math.max(allRows[allRows.length - 1].pause, IPA_SPACE_PAUSE_MS);
      }
      continue;
    }
    // Support mixing inline `[IPA]` spans inside a dialect directive segment.
    const chunks = subText.match(/\[[^\[\]［］]+\]|［[^\[\]［］]+］|[^\[\]［］]+/gu) ?? [];
    for (const chunk of chunks) {
      const trimmed = chunk.trim();
      if (!trimmed) continue;
      if ((trimmed.startsWith('[') && trimmed.endsWith(']')) || (trimmed.startsWith('［') && trimmed.endsWith('］'))) {
        const inner = trimmed.slice(1, -1).trim();
        const tokens = splitIpaSpanTokens(inner, { preserveSpacePause: true });
        for (const tok of tokens) {
          if (tok === IPA_SPACE_PAUSE_TOKEN) {
            if (allRows.length) allRows[allRows.length - 1].pause = Math.max(allRows[allRows.length - 1].pause, IPA_SPACE_PAUSE_MS);
            continue;
          }
          if (tok === '‿') {
            if (allRows.length) allRows[allRows.length - 1].pause = 0;
            continue;
          }
          const extPause = parseExtIpaPause(tok);
          if (extPause) {
            if (allRows.length) {
              const prev = allRows[allRows.length - 1];
              prev.pause = Math.max(prev.pause, extPause.durationMs);
              if (extPause.timed) prev.explicitTimedPause = true;
            }
            continue;
          }
          if (pauseMark.test(tok)) {
            if (allRows.length) {
              const p = longPause.test(tok) ? IPA_LONG_PAUSE_MS : IPA_MEDIUM_PAUSE_MS;
              allRows[allRows.length - 1].pause = Math.max(allRows[allRows.length - 1].pause, p);
            }
            continue;
          }
          if (tok.startsWith('[') && tok.endsWith(']')) {
            const sylIpa = tok.slice(1, -1).replace(/‿$/u, '').trim();
            if (!sylIpa) continue;
            const cited = buildDialectSyllableCitation(profile, `[${sylIpa}]`, sylIpa, undefined, mode);
            for (const c of cited) {
              allRows.push({ ...c, pause: 0, voqsState: voqsChunk.state });
            }
          }
        }
        continue;
      }

      const tokens = tokenizeDialect(trimmed, profile.lexicon);
      if (!tokens.length) {
        const chunkPause = extractChunkOnlyPause(trimmed);
        if (chunkPause && allRows.length > 0) {
          const prev = allRows[allRows.length - 1];
          prev.pause = Math.max(prev.pause, chunkPause.durationMs);
          if (chunkPause.timed) prev.explicitTimedPause = true;
        }
        continue;
      }
      const planned = planDialect(profile, tokens, options.choices ?? {});
      for (const row of planned) {
        allRows.push({
          word: row.word,
          ipa: row.ipa,
          levels: row.levels,
          durScale: row.durScale,
          f0: row.f0,
          checked: row.checked,
          pause: row.pause,
          entry: row.entry,
          entrySyllableIndex: row.entrySyllableIndex,
          entrySyllableCount: row.entrySyllableCount,
          voqsState: voqsChunk.state,
        });
      }
      // Preserve punctuation / extIPA pause immediately after the last dialect token inside this chunk.
      const trailingRe = new RegExp(
        `((?:[,，、：:;；.!?。！？…|‖]|${EXTIPA_PAUSE_SOURCE})(?:[,，、：:;；.!?。！？…|‖\\s]|${EXTIPA_PAUSE_SOURCE})*)\\s*$`,
        'u',
      );
      const trailingPunct = trailingRe.exec(trimmed);
      if (trailingPunct && allRows.length > 0) {
        const trailingPause = extractChunkOnlyPause(trailingPunct[1]);
        if (trailingPause) {
          const prev = allRows[allRows.length - 1];
          prev.pause = Math.max(prev.pause, trailingPause.durationMs);
          if (trailingPause.timed) prev.explicitTimedPause = true;
        }
      }
    }
  }

  if (!allRows.length) throw new Error(t('research.dict.synth.errNotFound', { text, name: profile.name }));

  return appendDialectRowsToFragment(profile, allRows, {
    mode,
    speaker: options.speaker,
    fRef: options.fRef,
    rateScale: options.rateScale,
    poseSetId: options.poseSetId,
    idPrefix,
    usePersonalOverlay: options.usePersonalOverlay !== false,
  });
}

function guessProsodyLangForSource(
  sourceKind: ManagedDictionaryKind,
  entryLang?: LexiconLang,
): 'zh' | 'en' | 'ja' | 'ko' | 'ipa' {
  if (entryLang === 'zh' || entryLang === 'en' || entryLang === 'ja' || entryLang === 'ko') return entryLang;
  if (sourceKind === 'mandarin') return 'zh';
  if (sourceKind === 'english') return 'en';
  if (sourceKind === 'kana' || sourceKind === 'japanese') return 'ja';
  if (sourceKind === 'korean') return 'ko';
  return 'ipa';
}

/**
 * Compile any dictionary row (personal, built-in mandarin/english/kana/japanese, or dialect)
 * in either single-syllable citation mode (`'syllable'`) or connected flow mode (`'flow'`).
 */
export async function buildDictionaryEntryCompiledData(params: {
  sourceKind: ManagedDictionaryKind;
  row: DictionaryRow;
  mode: AuditionMode;
  dialectProfile?: SavedDialect;
  speaker: string;
  fRef: number;
  rateScale: number;
  poseSetId: string;
  useTextProsody?: boolean;
  timing?: Partial<AuditionTimingConfig>;
}): Promise<CompiledClipFragment> {
  const { sourceKind, row, mode, dialectProfile, speaker, fRef, rateScale, poseSetId, timing } = params;
  const savedProsody = row.dialectEntry?.prosody ?? row.entry?.entryProsody;

  // 1. If the entry carries a saved multi-syllable/entry prosody snapshot, honor it directly.
  if (savedProsody?.syllables.length) {
    return buildFragmentFromSavedProsody(savedProsody, {
      mode,
      speaker,
      fRef,
      rateScale,
      poseSetId: dialectProfile?.poseSetId ?? poseSetId,
      idPrefix: 'entry',
      citationGapMs: timing?.citationGapMs,
    });
  }

  // 2. Dialect dictionary entry (built-in preset or user dialect).
  if (dialectProfile) {
    const citationGapMs = timing?.citationGapMs ?? SINGLE_SYLLABLE_GAP_MS;
    if (mode === 'syllable') {
      const cited = buildDialectSyllableCitation(dialectProfile, row.word, row.ipa, row.tone, 'syllable').map((item) => ({
        ...item,
        pause: citationGapMs,
      }));
      if (!cited.length) throw new Error(t('research.dict.synth.errEmptyIpa'));
      return appendDialectRowsToFragment(dialectProfile, cited, {
        mode: 'syllable',
        speaker,
        fRef,
        rateScale,
        poseSetId: dialectProfile.poseSetId ?? poseSetId,
        idPrefix: 'dia_syl',
        usePersonalOverlay: false,
        useDictionaryRhythm: true,
        timing,
      });
    }

    // Flow mode: compile through dialect tone & sandhi rules using this exact row as the selected reading.
    const singleEntry: DialectLexiconEntry = {
      text: row.word,
      ipa: row.ipa,
      note: row.note ?? '',
      tone: row.tone,
    };
    const scopedProfile: SavedDialect = {
      ...dialectProfile,
      lexicon: [singleEntry],
    };
    try {
      const tokens = tokenizeDialect(row.word, [singleEntry]);
      if (tokens.length > 0 && tokens.every((t) => t.readings.length > 0)) {
        const planned = planDialect(scopedProfile, tokens, {});
        if (planned.length > 0) {
          return appendDialectRowsToFragment(
            dialectProfile,
            planned.map((item) => ({
              word: item.word,
              ipa: item.ipa,
              levels: item.levels,
              durScale: item.durScale,
              f0: item.f0,
              checked: item.checked,
              neutralTone: parseIpaSuprasegmentals(item.ipa, { allowAsciiDigits: true }).neutralTone,
              pause: item.pause,
            })),
            {
              mode: 'flow',
              speaker,
              fRef,
              rateScale,
              poseSetId: dialectProfile.poseSetId ?? poseSetId,
              idPrefix: 'dia_flow',
              usePersonalOverlay: false,
              useDictionaryRhythm: true,
              timing,
            },
          );
        }
      }
    } catch {
      // Fallback to direct syllable-level dialect rendering if word char count != IPA syllable count.
    }
    const cited = buildDialectSyllableCitation(dialectProfile, row.word, row.ipa, row.tone, 'flow').map((item) => ({
      ...item,
      pause: 0,
    }));
    if (!cited.length) throw new Error(t('research.dict.synth.errEmptyIpa'));
    return appendDialectRowsToFragment(dialectProfile, cited, {
      mode: 'flow',
      speaker,
      fRef,
      rateScale,
      poseSetId: dialectProfile.poseSetId ?? poseSetId,
      idPrefix: 'dia_flow',
      usePersonalOverlay: false,
      useDictionaryRhythm: true,
      timing,
    });
  }

  // 3. Personal or built-in Mandarin / English / Japanese / Cantonese dictionary entry.
  const entry = row.entry;
  const lang = guessProsodyLangForSource(sourceKind, entry?.language);
  const rawIpaForUnits = lang === 'en' ? bareIpa(row.ipa).replace(/\./gu, '') : row.ipa;
  const rawSpaceUnits = dictionaryIpaUnits(rawIpaForUnits);
  const units =
    lang === 'en' || (rawSpaceUnits.length === 1 && Boolean(entry?.ipaPhones?.length))
      ? rawSpaceUnits
      : splitCompilationIpaUnits(rawIpaForUnits);
  if (!units.length) throw new Error(t('research.dict.synth.errEmptyIpa'));
  const chars = [...row.word.trim()];

  const parsedUnits = units.map((unit, idx) => {
    const isUnstressedEn = lang === 'en' && !/[ˈˌ]/u.test(unit);
    const supraseg = parseIpaSuprasegmentals(unit, { isUnstressedEnglish: isUnstressedEn });
    const useDirectPhones = units.length === 1 && entry?.ipaPhones?.length;
    const phones = useDirectPhones ? [...entry.ipaPhones] : splitIpaToPhonemes(unit);
    const safePhones = phones.length ? phones : ['ə'];
    const label =
      chars.length === units.length && lang !== 'en'
        ? chars[idx]
        : units.length === 1
          ? row.word
          : `[${unit}]`;
    const effectiveTone =
      mode === 'syllable'
        ? (supraseg.citationTone ?? supraseg.effectiveTone ?? (units.length === 1 ? entry?.toneLevels : undefined))
        : (supraseg.sandhiTone ?? supraseg.citationTone ?? supraseg.effectiveTone ?? (units.length === 1 ? entry?.toneLevels : undefined));
    const neutralTone = mode === 'syllable' ? supraseg.citationNeutral : supraseg.neutralTone;
    return {
      unit,
      label,
      supraseg,
      phones: safePhones,
      effectiveTone,
      neutralTone,
    };
  });

  const isSiniticDictCheckedDomain =
    sourceKind === 'cantonese' ||
    sourceKind === 'sinitic' ||
    sourceKind === 'dialect' ||
    sourceKind === 'preset' ||
    sourceKind === 'historical' ||
    entry?.language === 'yue' ||
    entry?.language === 'ltc';

  const checkedUnits = parsedUnits.map((item) =>
    isSiniticCheckedSyllable({
      phones: item.phones,
      effectiveTone: item.effectiveTone,
      language: entry?.language ?? lang,
      isSiniticDialect: sourceKind === 'sinitic',
      isDialectProfile: sourceKind === 'dialect' || sourceKind === 'preset',
      activeLtcStd: entry?.standard,
      explicitChecked: item.supraseg.checked && isSiniticDictCheckedDomain,
    }),
  );

  const phoneDurationsList = parsedUnits.map((item, idx) => {
    const rawDurs = speechPhoneDurations(
      item.phones,
      mode === 'flow' && idx > 0 ? parsedUnits[idx - 1].phones.at(-1) : undefined,
      mode === 'flow' && idx + 1 < parsedUnits.length ? parsedUnits[idx + 1].phones[0] : undefined,
    );
    return checkedUnits[idx]
      ? applyCheckedRimeShortening(item.phones, rawDurs, CHECKED_RIME_DURATION_SCALE)
      : rawDurs;
  });
  const naturalWeightsMs = parsedUnits.map((item, idx) => {
    const unCheckedScale = item.supraseg.checked ? item.supraseg.durationScale / 0.65 : item.supraseg.durationScale;
    const scale = connectedRuleDurationScale(item.phones, unCheckedScale, lang);
    return estimateSyllableNaturalDurationMs(item.phones, scale, rateScale, phoneDurationsList[idx]);
  });

  // In flow mode, consult Text2Prosody-Lite for unmarked / English / Japanese entries (same as Synthesis page).
  const predictedDurMs = new Map<number, number>();
  const predictedPhoneMs = new Map<number, number[]>();
  const f0Pins: Array<{ id: string; points: F0PinPoint[] }> = [];
  let prosodyPrediction: Awaited<ReturnType<typeof predictSpeechProsody>> | undefined;
  let prosodyRunMeta: { startIndex: number; endIndex: number; timingOnly?: boolean } | undefined;

  const isUntrainedDictEntry =
    sourceKind === 'cantonese' ||
    sourceKind === 'historical' ||
    sourceKind === 'sinitic' ||
    entry?.language === 'yue' ||
    entry?.language === 'ltc' ||
    entry?.language === 'ipa';
  const canUseProsody =
    mode === 'flow' &&
    !isUntrainedDictEntry &&
    (params.useTextProsody ?? textProsodyEnabled.value) &&
    !(units.length === 1 && entry?.f0Contour?.length);

  if (canUseProsody) {
    const runs = extractMixedProsodyRuns(
      parsedUnits.map((item) => {
        const hasTone = item.effectiveTone !== undefined;
        const isTonedDirectIpa = lang === 'ipa' && hasTone;
        return {
          word: item.label,
          language: lang,
          ipaPhones: item.phones,
          prosodyTone: lang === 'en' ? String(item.supraseg.stress) : item.effectiveTone,
          explicitTone: hasTone,
          prosodyLangHint: lang,
          pause: 0,
          eligible: (!hasTone || lang === 'zh') && !isTonedDirectIpa,
          groupKey: 'plain',
        };
      }),
    );
    if (runs.length === 1 && runs[0].startIndex === 0 && runs[0].endIndex === parsedUnits.length) {
      const run = runs[0];
      try {
        const pred = await predictSpeechProsody(run.text, speaker, rateScale, lang, fRef, {
          ipaSyllables: run.ipaSyllables,
        });
        const pseudoRows = parsedUnits.map((_, uIdx) => ({
          sourceWord: lang === 'en' && parsedUnits.length > 1 ? row.word : undefined,
          syllableIndex: lang === 'en' && parsedUnits.length > 1 ? uIdx : undefined,
          syllableCount: lang === 'en' && parsedUnits.length > 1 ? parsedUnits.length : undefined,
        }));
        const durs = mapProsodyRunDurationsMs(pseudoRows, pred, naturalWeightsMs);
        if (durs) durs.forEach((ms, i) => predictedDurMs.set(i, ms));
        const pMs = mapProsodyRunPhoneDurationsMs(
          parsedUnits.map((u) => ({ phonemeCount: u.phones.length })),
          pred,
        );
        if (pMs) pMs.forEach((arr, i) => { if (arr) predictedPhoneMs.set(i, arr); });
        if (!run.timingOnly) {
          prosodyPrediction = pred;
          prosodyRunMeta = run;
        }
      } catch {
        // Fallback smoothly to natural rule timing & qTA contour.
      }
    }
  }

  const syllableOrder: string[] = [];
  const syllables: Record<string, Syllable> = {};
  const voqsAnchors: PhonationAnchor[] = [];
  let cursor = 0;

  const jaFlowMoraMs = Math.max(65, Math.round(145 * rateScale));
  const declinationsSt =
    mode === 'flow' && !prosodyPrediction
      ? computePhraseDeclinationSt(
          parsedUnits.map((item) => ({
            gapAfterMs: 0,
            pinnedByProsody: Boolean(
              (units.length === 1 && entry?.f0Contour?.length) ||
                (!item.effectiveTone && !item.neutralTone && item.supraseg.stress === 0),
            ),
          })),
        )
      : parsedUnits.map(() => 0);

  parsedUnits.forEach((item, idx) => {
    const sylId = mode === 'syllable' ? `s${idx + 1}_dict_syl_${idx + 1}` : `dict_syl_${idx + 1}`;
    const singleEntry = units.length === 1 ? entry : undefined;
    const isCohesiveEnglishWord = lang === 'en' && units.length === 1 && item.phones.length >= 2;
    const isJapaneseFlowMora = lang === 'ja' && mode === 'flow' && units.length > 1;
    const isKoreanFlowSyllable = lang === 'ko' && mode === 'flow';
    const rawJaFlowMs =
      predictedDurMs.get(idx) ??
      Math.round(jaFlowMoraMs * (item.supraseg.durationScale || 1));
    const isFinalNonLongJaMora =
      isJapaneseFlowMora &&
      idx === parsedUnits.length - 1 &&
      !item.phones.some((p) => p.includes('ː'));
    const clampedJaFlowMs = isFinalNonLongJaMora
      ? Math.min(rawJaFlowMs, Math.round(195 * rateScale))
      : rawJaFlowMs;
    const isCheckedUnit = checkedUnits[idx];
    const minFloorMs = Math.max(55, stopSafeSyllableFloorMs(item.phones));
    const rbtDurMs = computeDictionarySyllableDurationMs({
      phones: item.phones,
      mode,
      checked: isCheckedUnit,
      neutralTone: item.neutralTone,
      isFinal: idx === parsedUnits.length - 1,
      rateScale,
      timing,
    });
    const durMs = singleEntry?.preferredDurationMs
      ? Math.max(minFloorMs, Math.round(singleEntry.preferredDurationMs * rateScale))
      : isCohesiveEnglishWord || isKoreanFlowSyllable
        ? Math.max(minFloorMs, Math.round(predictedDurMs.get(idx) ?? naturalWeightsMs[idx]))
        : isJapaneseFlowMora
          ? Math.max(minFloorMs, Math.round(clampedJaFlowMs))
          : rbtDurMs;
    const durSmp = msToSamples(durMs);
    const startSmp = cursor;
    const endSmp = startSmp + durSmp;

    const segments = buildSegmentsForSyllable(
      sylId,
      item.phones,
      startSmp,
      endSmp,
      speaker,
      singleEntry?.poseSetId ?? poseSetId,
      {
        speechPhoneMs: predictedPhoneMs.get(idx) ?? phoneDurationsList[idx],
        segmentRatios: singleEntry?.segmentRatios,
        segmentPoses: singleEntry?.segmentPoses,
      },
    );

    const codaRelease = resolveCodaReleaseForSyllable(item.phones, {
      checked: isCheckedUnit,
      allowImplicitStopCoda: isCheckedUnit,
    });
    const lastSeg = segments.at(-1);
    if ((codaRelease === 'glottal' || codaRelease === 'unreleased' || isCheckedUnit) && lastSeg?.stop_timing) {
      lastSeg.stop_timing = speechStopTiming(lastSeg.ipa, samplesToMs(lastSeg.end_smp - lastSeg.start_smp), {
        unreleased: true,
      });
    }

    const pressure = validateSavedPressurePoints(singleEntry?.pressure);
    const authoredPoses = segments
      .map((seg, segIdx) => (singleEntry?.segmentPoses?.[segIdx]?.authored === true ? { seg_index: segIdx, seg_id: seg.id, delta: {} } : null))
      .filter((pose): pose is { seg_index: number; seg_id: string; delta: Record<string, never> } => Boolean(pose));

    const toneAnchors = resolveSyllableToneAnchors(segments, startSmp, endSmp);
    syllableOrder.push(sylId);
    syllables[sylId] = {
      id: sylId,
      text: item.label,
      ipa: item.phones,
      nucleus_index: Math.max(0, segments.findIndex((s) => s.role === 'nucleus')),
      start_smp: startSmp,
      end_smp: endSmp,
      tone_levels: item.effectiveTone,
      ...(isCheckedUnit ? { checked: true } : {}),
      ...(codaRelease ? { coda_release: codaRelease } : {}),
      anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
      segments,
      targets: buildSyllableQtaTargets(sylId, startSmp, endSmp, {
        effectiveTone: item.effectiveTone,
        stress: item.supraseg.stress,
        declinationSt: declinationsSt[idx] ?? 0,
        fRefHz: fRef,
        voiced: segments.some((s) => isSegmentVoicedAt(s, s.end_smp - 1)),
        checked: isCheckedUnit,
        neutralTone: item.neutralTone,
        voicedStartSmp: toneAnchors.voicedStartSmp,
      }),
      overrides: {
        poses: authoredPoses,
        f0_resid: [],
        pressure,
        glottis: [{ u0: 0, u1: 1, preset: 'modal', blend: 1 }],
      },
    };

    if (singleEntry?.f0Contour?.length) {
      const scaled = scaleContourForReferenceF0(singleEntry.f0Contour, singleEntry.f0RefHz, fRef);
      const pts = scaled.map((pt) => ({
        t_smp: startSmp + Math.round(pt.u * Math.max(1, durSmp - 1)),
        f0_hz: pt.hz,
      }));
      if (pts.length >= 2) f0Pins.push({ id: `${sylId}_f0`, points: pts });
    }

    if (singleEntry?.phonation?.length) {
      voqsAnchors.push(...buildPhonationAnchorsFromSaved(singleEntry.phonation, startSmp, endSmp, sylId, sylId));
    }

    const isLast = idx === parsedUnits.length - 1;
    const citationGapMs = timing?.citationGapMs ?? SINGLE_SYLLABLE_GAP_MS;
    const gapMs = isLast ? 0 : mode === 'syllable' ? citationGapMs : 0;
    cursor = endSmp + msToSamples(gapMs * rateScale);
  });

  if (prosodyPrediction && prosodyRunMeta && f0Pins.length === 0) {
    const targetSyls = syllableOrder.map((id) => syllables[id]).filter(Boolean);
    const pseudoRows = parsedUnits.map((_, uIdx) => ({
      sourceWord: lang === 'en' && parsedUnits.length > 1 ? row.word : undefined,
      syllableIndex: lang === 'en' && parsedUnits.length > 1 ? uIdx : undefined,
      syllableCount: lang === 'en' && parsedUnits.length > 1 ? parsedUnits.length : undefined,
    }));
    const points = mapProsodyRunPitchToTimeline(prosodyPrediction, targetSyls, pseudoRows);
    if (points.length >= 2) {
      f0Pins.push({ id: 'prosody-dict-audition', points });
    }
  }

  const entrySourceKind = classifySyllableSourceKind({
    inputOrigin: 'text',
    language: entry?.language ?? lang,
    isSiniticDialect: sourceKind === 'sinitic',
    isDialectProfile: sourceKind === 'dialect' || sourceKind === 'preset',
    isUntrainedExternalDict: isUntrainedDictEntry,
  });
  const entrySourceKinds: Record<string, SyllableSourceKind> = {};
  for (const sid of syllableOrder) {
    entrySourceKinds[sid] = entrySourceKind;
  }

  return {
    syllableOrder,
    syllables,
    totalSmp: cursor,
    f0Pins,
    voqsAnchors,
    badge: t('research.dict.synth.profileBadge', { name: row.word, count: syllableOrder.length }),
    syllableSourceKinds: entrySourceKinds,
  };
}

export async function applyModelPosesToClip(clip: Clip, speaker: string): Promise<void> {
  if (textPoseSource.value === 'current') return;
  if (!['JD2', 'JD2-2D'].includes(speaker)) return;
  const segments = clip.syllable_order.flatMap((id) => {
    const syl = clip.syllables[id];
    if (!syl || resolveSyllablePoseSource(textPoseSource.value, syl) !== 'model') return [];
    return textPoseSource.value === 'auto'
      ? syl.segments.filter((seg) => !isUserModifiedIpaPose(seg.ipa))
      : syl.segments;
  });
  if (!segments.length) return;
  const phones = new Map<string, { ipa: string; closure: boolean }>();
  const keys = segments.map((segment) => {
    const phone = { ipa: poseLookupIpa(segment.ipa), closure: Boolean(segment.stop_timing) };
    const key = JSON.stringify(phone);
    phones.set(key, phone);
    return key;
  });
  try {
    prepareModelDefaultIpaSynthesis();
    const poses = await loadModelDefaultIpaPoses([...phones.values()]);
    const byKey = new Map([...phones.keys()].map((key, idx) => [key, poses[idx]]));
    segments.forEach((segment, idx) => {
      const pose = byKey.get(keys[idx]);
      if (!pose) return;
      segment.params = [...pose];
      segment.lip_width = DEFAULT_TRACT_EXTRAS.lip_width;
      segment.larynx_height_cm = DEFAULT_TRACT_EXTRAS.larynx_height;
      segment.manual_root = DEFAULT_TRACT_EXTRAS.manual_root;
      segment.tongue_shape = [...DEFAULT_TRACT_EXTRAS.tongue_shape];
      segment.lip_shape = [...DEFAULT_TRACT_EXTRAS.lip_shape];
    });
  } catch {
    // Gracefully keep current IPA poses when model default pose endpoint is unavailable.
  }
}

/**
 * Audition a dictionary entry directly through the exact same synthesis & playback pipeline
 * used by the Speech Synthesis page (without mutating the user's active synthesis timeline).
 */
export async function auditionDictionaryEntry(
  store: WorkbenchStore,
  params: {
    sourceKind: ManagedDictionaryKind;
    row: DictionaryRow;
    mode: AuditionMode;
    dialectProfile?: SavedDialect;
    rateScale?: number;
    timing?: AuditionTimingConfig;
    signal?: AbortSignal;
    isCurrent: () => boolean;
  },
): Promise<boolean> {
  if (params.timing) {
    assertValidAuditionTiming(params.timing);
  }
  const safeRateScale =
    params.rateScale !== undefined && Number.isFinite(params.rateScale) && params.rateScale > 0
      ? params.rateScale
      : 1;
  const voice = store.project.value.voices[store.activeVoiceId.value];
  const speaker = voice?.speaker ?? 'JD2';
  const fRef = voice?.f0_ref_hz ?? 165;
  const fragment = await buildDictionaryEntryCompiledData({
    sourceKind: params.sourceKind,
    row: params.row,
    mode: params.mode,
    dialectProfile: params.dialectProfile,
    speaker,
    fRef,
    rateScale: safeRateScale,
    poseSetId: selectedIpaPoseSetId.value,
    timing: params.timing,
  });
  if (!params.isCurrent() || params.signal?.aborted) return false;

  const pinSegments = buildF0PinSegments(fragment.f0Pins);
  const anchorMap = Object.fromEntries(fragment.voqsAnchors.map((a) => [a.id, a]));
  const clip: Clip = {
    id: `dict_audition_${Date.now()}`,
    kind: 'phrase',
    voice_id: store.activeVoiceId.value,
    start_smp: 0,
    end_smp: Math.max(SAMPLE_RATE_HZ / 20, fragment.totalSmp),
    variants: ['synth'],
    active_variant: 'synth',
    source: {
      lyrics: params.row.word,
      speech_rate: 'medium',
      lang: clipLangForDictionarySource(params.sourceKind, params.row.entry?.language),
    },
    syllable_order: fragment.syllableOrder,
    syllables: fragment.syllables,
    annotation_controls: {
      f0_pins: pinSegments,
      phonation_anchor_order: fragment.voqsAnchors.map((a) => a.id),
      phonation_anchors: anchorMap,
      vibrato: store.project.value.vibrato,
      perturbation: store.project.value.perturbation,
    },
  };

  if (!(params.row.dialectEntry?.prosody || params.row.entry?.entryProsody || params.row.entry?.segmentPoses?.length)) {
    await applyModelPosesToClip(clip, speaker);
  }
  if (!params.isCurrent() || params.signal?.aborted) return false;

  const buf = await synthesizeClipBySentences(
    store,
    clip,
    {
      annotation: true,
      phrase: clip,
      mode: voiceRenderMode.value,
      cacheWaveform: false,
      ipaPoseSource: textPoseSource.value,
      signal: params.signal,
    },
    () => params.isCurrent() && !params.signal?.aborted,
  );
  if (!buf || !params.isCurrent() || params.signal?.aborted) return false;

  await store.playAudioBuffer(buf, {
    voiceAutoGain: synthesisGainMode.value === 'peak',
  });
  return true;
}
