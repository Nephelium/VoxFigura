import {
  DEFAULT_SCORE_NOTATION,
  MAX_SEQUENCE_SECONDS, PRESSURE_LIMIT_PA, SAMPLE_RATE_HZ, STOP_RIGID_FLOOR, assertInRange, getPhonationAnchorParams, isValidF0Hz, msToSamples, samplesToMs, schedule,
  type Clip, type ClipSourceMeta, type F0PinSegment, type PerturbationConfig, type PhonationAnchor, type QtaTargetSpan,
  type ScheduledSyllable, type ScoreNotationId, type SegmentAnchor, type SongTonic, type Syllable,
} from '@vocalcut/core';
import { PORTAMENTO_RATE, arrangementPitchTargets, restrictArrangerPitchPins, withArrangerPitchPins } from './arranger-pitch';
import { buildSegmentsForSyllable, splitIpaToPhonemes } from '@/components/research/research-utils';
import { lookupUserLexiconReading, type UserLexiconEntry } from '@/data/user-lexicon';
import { isSyllableFinalGlottalStop, phoneTraits } from '@/data/ipa-segments';
import { voqsAnchorPatch, voqsProfile } from '@/data/voqs-library';
import {
  ARRANGER_LARYNX_HEIGHT_RANGE,
  isArrangerPhonationAllowed,
  type ArrangerPhonationMode,
  type LyricRow,
} from './arranger-edit';
import { resolveRowLexiconContext } from './arranger-dictionaries';
import { countPreBeatOnsetSegments, resolveArrangerSegmentTiming } from './arranger-prosody';
import { resolveUserPhoneTimingInput, type ResolvedUserPhoneTiming } from './arranger-phone-timing';
import {
  isCheckedCodaPolicyActive,
  resolveTrackCheckedCodas,
  type CheckedCodaPolicy,
} from './arranger-checked-coda';
import type { ConsonantLeadPolicy } from './arranger-consonant-lead';
import { isConsonantFloorActive, type ConsonantFloorConfig } from '@/data/consonant-timing';
import { speechStopTiming } from '@/data/speech-timing';
import { t } from '@/i18n';

export interface ReconstructedSyllableSpan {
  text: string;
  ipa: string;
  startSmp: number;
  endSmp: number;
  phones?: { ipa: string; startSmp: number; endSmp: number }[];
}

export interface ReconstructedVoiceRef {
  label: string;
  durationSmp: number;
  m27RowsPa: number[][];
  frames?: { u: number; params: number[] }[];
  syllableSpans: ReconstructedSyllableSpan[];
}

export interface ArrangementRoll {
  ok: boolean;
  issueMsg: string;
  voice: {
    rows: (Pick<LyricRow, 'char' | 'ipa' | 'tone' | 'phraseEnd' | 'vibratoCents' | 'diminuendo'
      | 'phonation' | 'phonationBlend' | 'larynxHeightCm' | 'phoneBoundaries'
      | 'predictedPhoneMs' | 'language' | 'sourceWord' | 'syllableIndex' | 'syllableCount'
      | 'breath' | 'clClosure' | 'leadingSilenceMs' | 'mutedSilence'> & { readingChoices?: string[] })[];
    lyricsText: string;
    fullScoreStr: string;
  };
  notes: { rowIdx: number; hz: number; startSmp: number; endSmp: number; dynamic: number; pressurePa: number }[];
  endSmp: number;
}

interface ArrangementOptions {
  clipId: string;
  speakerId: string;
  speaker?: string;
  bpm: number;
  tonic: SongTonic;
  notation?: ScoreNotationId;
  language?: ClipSourceMeta['lang'];
  readingStandard?: string;
  referenceHz: number;
  leadEnabled: boolean;
  leadMs: number;
  biasMs: number;
  dampingRate: number;
  pitchPins?: F0PinSegment[];
  vibrato: boolean;
  vibratoCents?: number;
  perturbation?: PerturbationConfig;
  /** Whether `br` breath notes render as gentle unvoiced breath `[h]` (default true; false renders silence). */
  renderBreath?: boolean;
  /** Visual-only layout mode: substitute `['ə']` so piano-roll lyric/phoneme rulers remain visible when some rows lack IPA. */
  allowMissingIpaPlaceholder?: boolean;
  /** Optional minimum duration (ms) or minimum syllable share (%) for aspirated consonants and fricatives. */
  consonantFloor?: ConsonantFloorConfig;
  /** Optional non-destructive contextual handling rules for checked-tone stop codas (-p̚/-t̚/-k̚/-q̚/-ʔ). */
  checkedCodaPolicy?: CheckedCodaPolicy;
  /** Optional class-level rules controlling which onset consonants anticipate before the musical beat. */
  consonantLeadPolicy?: ConsonantLeadPolicy;
}

export function minPhoneSmp(phone: SegmentAnchor): number {
  const durSmp = Math.max(0, phone.end_smp - phone.start_smp);
  if (phone.stop_timing) {
    const st = phone.stop_timing;
    if (st.locked) return durSmp;
    if (st.auto_generated === false) {
      return Math.min(durSmp, msToSamples(STOP_RIGID_FLOOR.closure_ms + st.release_ms + st.aspiration_ms));
    }
    const rigidMs = STOP_RIGID_FLOOR.closure_ms + STOP_RIGID_FLOOR.release_ms + (st.aspiration_ms > 0 ? 5 : 0);
    const hardFloorSmp = msToSamples(STOP_RIGID_FLOOR.closure_ms + STOP_RIGID_FLOOR.release_ms);
    return Math.max(hardFloorSmp, Math.min(durSmp, msToSamples(rigidMs)));
  }
  return Math.min(durSmp, msToSamples(12));
}

export function phoneBoundaryLimits(left: SegmentAnchor, right: SegmentAnchor) {
  const minSmp = left.start_smp + minPhoneSmp(left);
  const maxSmp = right.end_smp - minPhoneSmp(right);
  if (minSmp > maxSmp) {
    return { minSmp: right.start_smp, maxSmp: right.start_smp };
  }
  return { minSmp, maxSmp };
}

function matchingUserLexicon(row: ArrangementRoll['voice']['rows'][number], phones: readonly string[], standard?: string): UserLexiconEntry | undefined {
  const ctx = resolveRowLexiconContext({ language: row.language }, standard);
  const entry = lookupUserLexiconReading({ ...row, word: row.char }, ctx.standard, ctx.bookId, ctx.bypassPrefGate)
    ?? (ctx.bookId ? lookupUserLexiconReading({ ...row, word: row.char }, undefined, ctx.bookId, ctx.bypassPrefGate) : undefined);
  if (!entry) return undefined;
  const cleanRow = row.ipa.trim().replace(/^\[|\]$/gu, '');
  if (entry.ipaJoined === cleanRow || entry.ipaPhones.join('') === phones.join('')) {
    return entry;
  }
  return undefined;
}

export function compileArrangement(roll: ArrangementRoll, options: ArrangementOptions): { clip: Clip; issue?: never } | { clip?: never; issue: string } {
  const first = roll.notes[0];
  if (!roll.ok || !first) return { issue: roll.issueMsg || t('studio.compile.needScore') };
  if (roll.notes.some(note => !isValidF0Hz(note.hz))) return { issue: t('studio.compile.invalidPitch') };
  if (roll.notes.some(note => note.pressurePa < PRESSURE_LIMIT_PA.min || note.pressurePa > PRESSURE_LIMIT_PA.max)) return { issue: t('studio.compile.pressureRange') };
  const damping = assertInRange('damping_per_s', options.dampingRate, PORTAMENTO_RATE.min, PORTAMENTO_RATE.max, '1/s');
  if (!damping.ok) return { issue: damping.error.hint };
  const renderBreath = options.renderBreath !== false;
  const activeIndices: number[] = [];
  const activeRows: ArrangementRoll['voice']['rows'] = [];
  const rowIndexRemap = new Map<number, number>();
  roll.voice.rows.forEach((row, idx) => {
    const isBreath = Boolean(row.breath || /^br$/iu.test(row.char.trim()));
    if (!renderBreath && isBreath) return;
    rowIndexRemap.set(idx, activeRows.length);
    activeIndices.push(idx);
    activeRows.push(row);
  });
  const activeNotes = roll.notes
    .map((note) => {
      const mapped = rowIndexRemap.get(note.rowIdx);
      return mapped === undefined ? null : { ...note, rowIdx: mapped };
    })
    .filter((note): note is ArrangementRoll['notes'][number] => note !== null);
  if (!activeRows.length || !activeNotes.length) return { issue: t('studio.compile.noSyllables') };

  const groups: ArrangementRoll['notes'][] = activeRows.map(() => []);
  for (const note of activeNotes) groups[note.rowIdx]?.push(note);
  if (groups.some(group => !group.length)) return { issue: t('studio.compile.notAligned') };
  const isBreathRow = activeRows.map((row) => Boolean(row.breath || /^br$/iu.test(row.char.trim())));
  const isMutedRow = activeRows.map((row, idx) => !isBreathRow[idx] && Boolean(row.mutedSilence));
  const isMissingRow = activeRows.map((row, idx) => !isBreathRow[idx] && !isMutedRow[idx] && !row.ipa.trim());
  const rawPhonesByRow = activeRows.map((row, idx) => {
    if (isBreathRow[idx]) return ['h'];
    if (isMutedRow[idx]) return ['sil'];
    if (row.ipa.trim()) {
      const split = splitIpaToPhonemes(row.ipa);
      if (split.length) return split;
    }
    return options.allowMissingIpaPlaceholder ? ['ə'] : [];
  });
  if (!options.allowMissingIpaPlaceholder) {
    const unread = rawPhonesByRow.findIndex(phones => !phones.length);
    if (unread >= 0) return { issue: t('studio.compile.fillIpa', { char: activeRows[unread].char }) };
  }
  const lexByRow = activeRows.map((row, idx) => (isBreathRow[idx] || isMutedRow[idx] || isMissingRow[idx] ? undefined : matchingUserLexicon(row, rawPhonesByRow[idx], options.readingStandard)));
  const { clipId, speakerId, speaker, bpm, tonic, language = 'cmn', referenceHz, leadEnabled, leadMs, biasMs, dampingRate, vibrato } = options;
  const targetsByRow: QtaTargetSpan[][] = activeRows.map(() => []);
  arrangementPitchTargets(activeNotes, referenceHz, dampingRate).forEach((target, index) => {
    targetsByRow[activeNotes[index].rowIdx]?.push(target);
  });
  const samplesPerBeat = SAMPLE_RATE_HZ * 60 / bpm;
  const gapAfter = groups.map((group, index) => (
    (groups[index + 1]?.[0].startSmp ?? roll.endSmp) - group.at(-1)!.endSmp
  ));
  const restBreakAfter = gapAfter.map((gap, index) => gap >= msToSamples(95) || index === groups.length - 1);
  const checkedCodaResolved = isCheckedCodaPolicyActive(options.checkedCodaPolicy)
    ? resolveTrackCheckedCodas(
        activeRows.map((row, idx) => ({
          phones: rawPhonesByRow[idx],
          ipa: row.ipa,
          language: row.language,
          tone: row.tone,
          phraseEnd: row.phraseEnd,
          breath: isBreathRow[idx],
          muted: isMutedRow[idx] || isMissingRow[idx],
          breakAfter: restBreakAfter[idx],
        })),
        options.checkedCodaPolicy,
        { readingStandard: options.readingStandard, trackLanguage: language },
      )
    : undefined;
  const phonesByRow = checkedCodaResolved ? checkedCodaResolved.phonesByRow : rawPhonesByRow;
  const codaReleaseByRow: Array<'released' | 'unreleased' | 'glottal' | undefined> = phonesByRow.map((phones, idx) => {
    const resolved = checkedCodaResolved?.codaReleaseByRow[idx];
    if (resolved) return resolved;
    if (isSyllableFinalGlottalStop(phones)) return 'glottal';
    const last = phones.at(-1);
    if (last && phoneTraits(last).stop && phoneTraits(last).unreleased) return 'unreleased';
    return undefined;
  });
  const breakAfter = [...restBreakAfter];
  // Schedule short runs independently so the onset/coda budgets don't fill explicit rests.
  let runStart = 0;
  for (let index = 1; index < groups.length; index++) {
    if (groups[index].at(-1)!.endSmp - groups[runStart][0].startSmp > (MAX_SEQUENCE_SECONDS - 1) * SAMPLE_RATE_HZ) {
      breakAfter[index - 1] = true;
    }
    if (breakAfter[index - 1]) runStart = index;
  }
  const userTimingByRow = new Array<ResolvedUserPhoneTiming>(activeRows.length);
  const sylInputs = new Array<Parameters<typeof schedule>[0]['syllables'][number]>(activeRows.length);
  for (let index = activeRows.length - 1; index >= 0; index--) {
    const row = activeRows[index];
    const id = `syl_${index + 1}`;
    const firstNote = groups[index][0];
    const nextSmp = breakAfter[index] ? groups[index].at(-1)!.endSmp : groups[index + 1][0].startSmp;
    const spanMs = Math.max(80, samplesToMs(nextSmp - firstNote.startSmp));
    const prevSpanMs = index > 0 && !breakAfter[index - 1]
      ? Math.max(80, samplesToMs(firstNote.startSmp - groups[index - 1][0].startSmp))
      : undefined;
    const nextPreBeatLeadMs = !breakAfter[index] && index + 1 < sylInputs.length
      ? (sylInputs[index + 1]?.lead_ms ?? 0)
      : 0;
    const phones = phonesByRow[index];
    const lex = lexByRow[index];
    const breath = isBreathRow[index];
    const muted = isMutedRow[index];
    if (muted) {
      userTimingByRow[index] = { hasLocalEdit: false };
      sylInputs[index] = {
        id,
        text: row.char,
        segments: [{
          id: `${id}_sil`,
          ipa: 'sil',
          role: 'nucleus' as const,
          voiced: false,
          preferred_ms: spanMs,
          min_ms: Math.min(40, spanMs),
        }],
        note_hz: firstNote.hz,
        note_beats: (nextSmp - firstNote.startSmp) / samplesPerBeat,
        dynamic_level: -2,
        lead_policy: 'onset_on_beat' as const,
        lead_onset_count: 0,
        lead_ms: 0,
        bias_ms: 0,
        lambda_per_s: dampingRate,
      };
      continue;
    }
    const poses = buildSegmentsForSyllable(id, phones, 0, Math.max(msToSamples(80), nextSmp - firstNote.startSmp), speaker, lex?.poseSetId);
    const preBeatCount = countPreBeatOnsetSegments(poses, leadEnabled, breath, options.consonantLeadPolicy);
    const anticipates = preBeatCount > 0;
    const needsLegacyRatioFallback = Boolean(
      !breath
      && row.phoneBoundaries?.ipa === row.ipa
      && !row.phoneBoundaries.durationsMs?.length
      && !row.phoneBoundaries.segmentRatios?.length
      && Object.keys(row.phoneBoundaries.ratios ?? {}).length > 0,
    );
    const fallbackDurationsMs = needsLegacyRatioFallback
      ? resolveArrangerSegmentTiming({
          poses,
          spanMs,
          bpm,
          breath,
          anticipates,
          preBeatCount,
          leadMs,
          prevSpanMs,
          nextPreBeatLeadMs,
          predictedPhoneMs: row.predictedPhoneMs,
          rowIpa: row.ipa,
          consonantFloor: options.consonantFloor,
        }).segments.map((s) => s.preferred_ms)
      : undefined;
    const userTiming = breath
      ? { hasLocalEdit: false }
      : resolveUserPhoneTimingInput({
          editBoundaries: row.phoneBoundaries,
          rowIpa: row.ipa,
          segmentCount: poses.length,
          spanMs,
          dictRatios: lex?.segmentRatios,
          fallbackDurationsMs,
        });
    userTimingByRow[index] = userTiming;
    const resolvedTiming = resolveArrangerSegmentTiming({
      poses,
      spanMs,
      bpm,
      breath,
      anticipates,
      preBeatCount,
      leadMs,
      prevSpanMs,
      nextPreBeatLeadMs,
      userRatios: userTiming.segmentRatios,
      userDurationsMs: userTiming.durationsMs,
      predictedPhoneMs: row.predictedPhoneMs,
      rowIpa: row.ipa,
      consonantFloor: options.consonantFloor,
    });
    sylInputs[index] = {
      id,
      text: row.char,
      segments: resolvedTiming.segments,
      note_hz: firstNote.hz,
      note_beats: (nextSmp - firstNote.startSmp) / samplesPerBeat,
      dynamic_level: breath ? -2 : firstNote.dynamic,
      lead_policy: anticipates ? 'nucleus_on_beat' as const : 'onset_on_beat' as const,
      lead_onset_count: preBeatCount,
      lead_ms: resolvedTiming.lead_ms,
      bias_ms: anticipates ? Math.min(0, biasMs) : 0,
      lambda_per_s: dampingRate,
    };
  }
  const scheduledRows: ScheduledSyllable[] = [];
  let totalSmp = roll.endSmp;
  let start = 0;
  for (let end = 0; end < groups.length; end++) {
    if (!breakAfter[end]) continue;
    const availableLead = groups[start][0].startSmp - (scheduledRows.at(-1)?.end_smp ?? 0);
    const firstLead = sylInputs[start]?.lead_ms ?? leadMs;
    const reserve = Math.max(0, Math.min(availableLead, msToSamples(Math.max(leadMs, firstLead) + 30)));
    const offset = groups[start][0].startSmp - reserve;
    const result = schedule({
      syllables: sylInputs.slice(start, end + 1), bpm, leading_reserve_ms: samplesToMs(reserve), f_ref_hz: referenceHz,
      allow_vowel_delay_on_conflict: true, finalCodaWithinBeat: true, vibrato: { enabled: vibrato },
    });
    if (!result.ok) return { issue: result.error.hint };
    for (const row of result.value.syllables) {
      scheduledRows.push({
        ...row, start_smp: row.start_smp + offset, end_smp: row.end_smp + offset,
        beat_smp: row.beat_smp + offset, beat_anchor_smp: row.beat_anchor_smp + offset,
        nucleus_start_smp: row.nucleus_start_smp + offset,
        segments: row.segments.map(segment => ({
          ...segment, start_smp: segment.start_smp + offset, end_smp: segment.end_smp + offset,
        })),
      });
    }
    totalSmp = Math.max(totalSmp, offset + result.value.total_smp);
    start = end + 1;
  }
  const syllableOrder: string[] = [];
  const syllables: Record<string, Syllable> = {};
  for (const [index, scheduled] of scheduledRows.entries()) {
    const group = groups[index];
    const lex = lexByRow[index];
    const breath = isBreathRow[index];
    const muted = isMutedRow[index];
    const ipa = scheduled.segments.map((phone) => phone.ipa);
    const poses = muted
      ? buildSegmentsForSyllable(scheduled.id, ['ə'], scheduled.start_smp, scheduled.end_smp, speaker)
      : buildSegmentsForSyllable(scheduled.id, ipa, scheduled.start_smp, scheduled.end_smp, speaker, lex?.poseSetId);
    const segments = muted
      ? [{
          ...poses[0],
          ipa: 'sil',
          role: 'rest' as const,
          voiced: false,
          start_smp: scheduled.start_smp,
          end_smp: scheduled.end_smp,
          stop_timing: undefined,
        }]
      : scheduled.segments.map((phone, phoneIndex) => {
          const base = poses[phoneIndex];
          const userPose = lex?.segmentPoses?.[phoneIndex]?.ipa === phone.ipa
            ? lex.segmentPoses[phoneIndex]
            : lex?.segmentPoses?.find(sp => sp.ipa === phone.ipa);
          const customParams = userPose?.params19?.length === 19 ? [...userPose.params19] : base.params;
          const customExtras = userPose?.extras;
          return {
            ...base,
            voiced: breath ? false : base.voiced,
            params: customParams,
            lip_width: typeof customExtras?.lip_width === 'number' ? customExtras.lip_width : base.lip_width,
            larynx_height_cm: typeof customExtras?.larynx_height === 'number' ? customExtras.larynx_height : base.larynx_height_cm,
            manual_root: typeof customExtras?.manual_root === 'boolean' ? customExtras.manual_root : base.manual_root,
            tongue_shape: Array.isArray(customExtras?.tongue_shape) && customExtras.tongue_shape.length === 4
              ? [...customExtras.tongue_shape]
              : base.tongue_shape,
            lip_shape: Array.isArray(customExtras?.lip_shape) && customExtras.lip_shape.length === 4
              ? [...customExtras.lip_shape]
              : base.lip_shape,
            start_smp: phone.start_smp,
            end_smp: phone.end_smp,
            stop_timing: (() => {
              const candidate = phone.stop_timing ?? base.stop_timing;
              return !breath && candidate && phone.end_smp - phone.start_smp >= msToSamples(
                candidate.closure_ms + candidate.release_ms,
              ) ? candidate : undefined;
            })(),
          };
        });
    const edit = activeRows[index];
    const userTiming = userTimingByRow[index];
    const floorActive = isConsonantFloorActive(options.consonantFloor);
    const splitIdx = scheduled.pre_beat_count;
    const isPreempted = splitIdx > 0;
    const rowCodaRelease = codaReleaseByRow[index];
    const syncSegmentStopTiming = (phone: SegmentAnchor, segIdx?: number) => {
      if (breath) return;
      const traits = phoneTraits(phone.ipa);
      if (phone.stop_timing || traits.stop) {
        const durMs = samplesToMs(phone.end_smp - phone.start_smp);
        const isLastSeg = segIdx !== undefined ? segIdx === segments.length - 1 : phone === segments.at(-1);
        const unreleased =
          traits.unreleased ||
          (isLastSeg && (rowCodaRelease === 'glottal' || rowCodaRelease === 'unreleased'));
        const nextStop = speechStopTiming(phone.ipa, durMs, unreleased ? { unreleased: true } : undefined);
        phone.stop_timing = nextStop && phone.end_smp - phone.start_smp >= msToSamples(nextStop.closure_ms + nextStop.release_ms)
          ? nextStop
          : undefined;
      }
    };
    // Scale saved proportions to this occurrence; local boundary edits take priority.
    // When consonant preemption is active, the leading voiceless prefix `segments[0..splitIdx)` is already
    // placed before the beat by `schedule()` using the user-adjusted duration — redistribute the in-beat
    // tail `segments[splitIdx..)` (in-beat voiced onset/medial + nucleus + coda) so beat alignment is preserved verbatim.
    if (isPreempted) {
      const weights = userTiming.durationsMs ?? userTiming.segmentRatios;
      const shouldApplyTail = Boolean(weights && (userTiming.hasLocalEdit || !floorActive) && segments.length - splitIdx >= 2);
      if (shouldApplyTail && weights) {
        const tailWeights = weights.slice(splitIdx);
        const tailSum = tailWeights.reduce((a, b) => a + b, 0);
        const tailStart = segments[splitIdx].start_smp;
        const tailEnd = scheduled.end_smp;
        const tailSpan = tailEnd - tailStart;
        if (tailSum > 0 && tailSpan > 0) {
          const tailBounds: number[] = [tailStart];
          let acc = 0;
          for (let k = 0; k < tailWeights.length - 1; k++) {
            acc += tailWeights[k];
            tailBounds.push(Math.round(tailStart + (acc / tailSum) * tailSpan));
          }
          tailBounds.push(tailEnd);
          const tailSegs = segments.slice(splitIdx);
          if (tailSegs.every((phone, k) => tailBounds[k + 1] - tailBounds[k] >= minPhoneSmp(phone))) {
            tailSegs.forEach((phone, k) => {
              phone.start_smp = tailBounds[k];
              phone.end_smp = tailBounds[k + 1];
              syncSegmentStopTiming(phone);
            });
          }
        }
      }
    } else {
      const ratios = lex?.segmentRatios;
      const fromDictionary: number[] = [0];
      if (ratios?.length === segments.length) {
        let sum = 0;
        for (const ratio of ratios) { sum += ratio; fromDictionary.push(sum); }
        if (sum > 0) for (let i = 1; i < fromDictionary.length; i++) fromDictionary[i] /= sum;
      }
      const rawLocal = edit.phoneBoundaries?.ipa === edit.ipa ? edit.phoneBoundaries.ratios : undefined;
      const local = rawLocal && Object.keys(rawLocal).every((k) => {
        const idx = Number(k);
        return Number.isInteger(idx) && idx > 0 && idx < segments.length;
      }) ? rawLocal : undefined;
      const fromLocalSegmentRatios: number[] | undefined =
        userTiming.hasLocalEdit && userTiming.segmentRatios?.length === segments.length
          ? (() => {
              const cum = [0];
              let acc = 0;
              for (let i = 0; i < userTiming.segmentRatios!.length - 1; i++) {
                acc += userTiming.segmentRatios![i];
                cum.push(acc);
              }
              return cum;
            })()
          : undefined;
      const applyDictionaryRatios = fromDictionary.length > 1 && !floorActive;
      if (fromLocalSegmentRatios || local || applyDictionaryRatios) {
        const boundaries = [...segments.map((segment, i) => {
          const ratio = i
            ? (fromLocalSegmentRatios?.[i] ?? local?.[i] ?? (applyDictionaryRatios ? fromDictionary[i] : undefined))
            : undefined;
          return ratio === undefined
            ? segment.start_smp
            : Math.round(scheduled.start_smp + ratio * (scheduled.end_smp - scheduled.start_smp));
        }), scheduled.end_smp];
        if (segments.every((phone, i) => boundaries[i + 1] - boundaries[i] >= minPhoneSmp(phone))) {
          segments.forEach((phone, i) => {
            phone.start_smp = boundaries[i];
            phone.end_smp = boundaries[i + 1];
            syncSegmentStopTiming(phone);
          });
        }
      }
    }
    // Apply optional leading silence gap inside the note beat (from onset deletion in keep_silence_gap mode),
    // leaving at least 40 ms for the remaining rime without altering EventNote beat alignment.
    let effStartSmp = scheduled.start_smp;
    const reqLeadSilMs = !breath && !muted && typeof edit.leadingSilenceMs === 'number' && edit.leadingSilenceMs > 0
      ? edit.leadingSilenceMs
      : 0;
    if (reqLeadSilMs > 0 && segments.length > 0) {
      const fullSpanSmp = scheduled.end_smp - scheduled.start_smp;
      const minRimeSmp = Math.max(msToSamples(40), segments.reduce((sum, seg) => sum + minPhoneSmp(seg), 0));
      const maxGapSmp = Math.max(0, fullSpanSmp - minRimeSmp);
      const gapSmp = Math.min(msToSamples(reqLeadSilMs), maxGapSmp);
      if (gapSmp > 0) {
        effStartSmp = scheduled.start_smp + gapSmp;
        const newSpan = scheduled.end_smp - effStartSmp;
        const oldSpan = Math.max(1, fullSpanSmp);
        const bounds: number[] = [effStartSmp];
        for (let k = 0; k < segments.length - 1; k++) {
          const frac = (segments[k].end_smp - scheduled.start_smp) / oldSpan;
          bounds.push(Math.round(effStartSmp + frac * newSpan));
        }
        bounds.push(scheduled.end_smp);
        if (segments.every((seg, k) => bounds[k + 1] - bounds[k] >= minPhoneSmp(seg))) {
          segments.forEach((seg, k) => {
            seg.start_smp = bounds[k];
            seg.end_smp = bounds[k + 1];
            syncSegmentStopTiming(seg);
          });
        } else {
          effStartSmp = scheduled.start_smp;
        }
      }
    }

    const basePressure = group[0].pressurePa;
    const pressure = new Map<number, number>();
    if (muted) {
      pressure.set(0, 0);
      pressure.set(1, 0);
    } else if (breath) {
      // Gentle unvoiced breath envelope (soft airy inhalation/exhalation peaking ~190 Pa)
      const scale = Math.max(0.55, Math.min(1.25, basePressure / 800));
      pressure.set(0, 0);
      pressure.set(0.22, Math.round(150 * scale));
      pressure.set(0.55, Math.round(195 * scale));
      pressure.set(0.86, Math.round(105 * scale));
      pressure.set(1, 0);
    } else {
      pressure.set(0, basePressure);
      pressure.set(1, group.at(-1)!.pressurePa);
      const progress = (sample: number) => (sample - scheduled.start_smp) / (scheduled.end_smp - scheduled.start_smp);
      for (const note of group) {
        if (note.startSmp >= scheduled.start_smp && note.startSmp < scheduled.end_smp) pressure.set(progress(note.startSmp), note.pressurePa);
        if (note.endSmp > scheduled.start_smp && note.endSmp < scheduled.end_smp) pressure.set(progress(note.endSmp - 1), note.pressurePa);
      }
      if (activeRows[index].phraseEnd || gapAfter[index] >= msToSamples(75) || index === groups.length - 1) {
        const end = Math.min(scheduled.end_smp, group.at(-1)!.endSmp);
        const duration = Math.min(msToSamples(210), Math.round((end - scheduled.nucleus_start_smp) * .55));
        if (duration > 0) {
          const begin = end - duration;
          let pressurePa = basePressure;
          for (const note of group) {
            if (note.startSmp > begin) break;
            pressurePa = note.pressurePa;
          }
          for (const point of pressure.keys()) if (point >= progress(begin)) pressure.delete(point);
          [1, .84, .49, .16, 0].forEach((factor, point) => {
            pressure.set(progress(begin + Math.round(duration * point / 4)), pressurePa * factor);
          });
          pressure.set(1, 0);
        }
      }
    }
    syllableOrder.push(scheduled.id);
    // Keep glottis overrides empty and omit static speech phonation locks so singing high notes preserve auto glottal synergy (T-32).
    syllables[scheduled.id] = {
      id: scheduled.id, text: scheduled.text, ipa,
      nucleus_index: Math.max(0, segments.findIndex((phone) => phone.role === 'nucleus')),
      tone_levels: (breath || muted) ? undefined : (activeRows[index].tone ?? lex?.toneLevels),
      ...(codaReleaseByRow?.[index] ? { coda_release: codaReleaseByRow[index] } : {}),
      reading_candidates: activeRows[index].readingChoices?.map(choice => choice.startsWith('[') ? choice : '[' + choice + ']'),
      start_smp: effStartSmp, end_smp: scheduled.end_smp, segments,
      anchor: {
        policy: sylInputs[index].lead_policy === 'nucleus_on_beat' ? 'nucleus_on_beat' : 'speech_timing',
        lead_ms: Math.round(scheduled.lead_ms), bias_ms: biasMs,
      },
      targets: targetsByRow[index],
      overrides: {
        poses: [], f0_resid: [],
        pressure: [...pressure].sort(([a], [b]) => a - b).map(([u, pressure_pa]) => ({
          u, pressure_pa: pressure_pa * (1 - u * (edit.diminuendo ?? 0) / 100),
        })),
        glottis: [],
        vibrato: breath
          ? { enabled: false, depth_cents: 0, delay_ms: 0, fade_in_ms: 0, fade_out_ms: 0, min_hold_ms: 0 }
          : edit.vibratoCents === undefined ? undefined : {
            enabled: edit.vibratoCents > 0, depth_cents: edit.vibratoCents,
            delay_ms: 35, fade_in_ms: 70, fade_out_ms: 65, min_hold_ms: 150,
          },
      },
    };
  }
  const PHONATION_MODE_TO_VOQS: Record<ArrangerPhonationMode, string> = {
    modal: 'V',
    breathy: 'V̤',
    voiceless: 'V̥',
    pressed: 'V͈',
    falsetto: 'F',
    creaky: 'V̰',
  };
  const phonationByTime = new Map<number, PhonationAnchor>();
  let anchorSeq = 0;
  let needsModalResetAt: number | undefined;
  for (const [index, scheduled] of scheduledRows.entries()) {
    const edit = activeRows[index];
    const group = groups[index];
    const breath = isBreathRow[index];
    const sortedHz = group.map((n) => n.hz).sort((a, b) => a - b);
    const medianHz = sortedHz.length
      ? (sortedHz.length % 2 ? sortedHz[Math.floor(sortedHz.length / 2)] : Math.sqrt(sortedHz[sortedHz.length / 2 - 1] * sortedHz[sortedHz.length / 2]))
      : undefined;
    const rawMode: ArrangerPhonationMode = !breath && edit.phonation ? edit.phonation : 'modal';
    const effectiveMode: ArrangerPhonationMode = isArrangerPhonationAllowed(rawMode, medianHz) ? rawMode : 'modal';
    const larynxCm = !breath && typeof edit.larynxHeightCm === 'number' && Number.isFinite(edit.larynxHeightCm) && Math.abs(edit.larynxHeightCm) > 1e-3
      ? Math.max(ARRANGER_LARYNX_HEIGHT_RANGE.min, Math.min(ARRANGER_LARYNX_HEIGHT_RANGE.max, Number(edit.larynxHeightCm.toFixed(2))))
      : undefined;
    const isCustom = effectiveMode !== 'modal' || larynxCm !== undefined;

    if (needsModalResetAt !== undefined && (!isCustom || needsModalResetAt < scheduled.start_smp)) {
      const resetT = Math.min(needsModalResetAt, scheduled.start_smp);
      if (!phonationByTime.has(resetT)) {
        const modalProfile = voqsProfile('V');
        const modalPatch = modalProfile ? voqsAnchorPatch(modalProfile) : { regime: 'modal' as const, blend: 1, glottis: getPhonationAnchorParams('modal') };
        phonationByTime.set(resetT, {
          id: `arr_ph_${++anchorSeq}`,
          t_smp: resetT,
          ...modalPatch,
          larynx_height_cm: undefined,
        });
      }
      needsModalResetAt = undefined;
    }

    if (isCustom) {
      const sym = PHONATION_MODE_TO_VOQS[effectiveMode];
      const profile = voqsProfile(sym);
      const patch = profile
        ? voqsAnchorPatch(profile)
        : { regime: effectiveMode === 'voiceless' ? 'whisper' as const : effectiveMode, blend: 1, glottis: getPhonationAnchorParams(effectiveMode === 'voiceless' ? 'whisper' : effectiveMode) };
      const blendRatio = effectiveMode === 'modal'
        ? 1
        : Math.max(0, Math.min(1, (edit.phonationBlend ?? 80) / 100));
      phonationByTime.set(scheduled.start_smp, {
        id: `arr_ph_${++anchorSeq}`,
        t_smp: scheduled.start_smp,
        syllable_id: scheduled.id,
        ...patch,
        blend: blendRatio,
        larynx_height_cm: larynxCm,
      });
      needsModalResetAt = scheduled.end_smp;
    }
  }
  if (needsModalResetAt !== undefined && needsModalResetAt < totalSmp && !phonationByTime.has(needsModalResetAt)) {
    const modalProfile = voqsProfile('V');
    const modalPatch = modalProfile ? voqsAnchorPatch(modalProfile) : { regime: 'modal' as const, blend: 1, glottis: getPhonationAnchorParams('modal') };
    phonationByTime.set(needsModalResetAt, {
      id: `arr_ph_${++anchorSeq}`,
      t_smp: needsModalResetAt,
      ...modalPatch,
      larynx_height_cm: undefined,
    });
  }
  const sortedPhonationAnchors = [...phonationByTime.values()].sort((a, b) => a.t_smp - b.t_smp);
  const phonationAnchorOrder = sortedPhonationAnchors.map((a) => a.id);
  const phonationAnchorsMap: Record<string, PhonationAnchor> = {};
  for (const anc of sortedPhonationAnchors) phonationAnchorsMap[anc.id] = anc;

  const pitchPins = restrictArrangerPitchPins(options.pitchPins ?? [], activeNotes);
  return { clip: {
    id: clipId, kind: 'phrase', voice_id: speakerId, start_smp: 0,
    end_smp: totalSmp, variants: ['synth'], active_variant: 'synth',
    source: {
      lyrics: roll.voice.lyricsText, score: roll.voice.fullScoreStr, score_tonic: tonic,
      score_bpm: bpm, score_notation: options.notation ?? DEFAULT_SCORE_NOTATION,
      reading_standard: options.readingStandard, lang: language, transcription: 'jianpu-arranger',
    },
    syllable_order: syllableOrder, syllables,
    annotation_controls: withArrangerPitchPins({
      phonation_anchor_order: phonationAnchorOrder,
      phonation_anchors: phonationAnchorsMap,
      vibrato: {
        enabled: vibrato && options.vibratoCents !== 0, depth_cents: options.vibratoCents ?? 25, rate_hz: 5.5,
        delay_ms: 200, fade_in_ms: 120, fade_out_ms: 90, min_hold_ms: 400,
      },
      perturbation: options.perturbation,
    }, pitchPins),
  } };
}

function lerpRow(rows: readonly number[][], clock: number): number[] {
  const clamped = Math.max(0, Math.min(rows.length - 1, clock));
  const i0 = Math.floor(clamped);
  const i1 = Math.min(rows.length - 1, i0 + 1);
  const frac = clamped - i0;
  const a = rows[i0];
  const b = rows[i1];
  if (!b || frac <= 1e-6) return [...a];
  return a.map((v, idx) => v + ((b[idx] ?? v) - v) * frac);
}

function lerpPoseFrame(frames: readonly { u: number; params: number[] }[], u: number): number[] {
  const clamped = Math.max(0, Math.min(1, u));
  if (frames.length === 1 || clamped <= frames[0].u) return [...frames[0].params];
  const last = frames[frames.length - 1];
  if (clamped >= last.u) return [...last.params];
  let hi = frames.findIndex(f => f.u >= clamped);
  if (hi <= 0) hi = 1;
  const prev = frames[hi - 1];
  const next = frames[hi];
  const frac = (clamped - prev.u) / Math.max(1e-8, next.u - prev.u);
  return prev.params.map((v, idx) => v + ((next.params[idx] ?? v) - v) * frac);
}

/**
 * Piecewise linear time-warping of 50 Hz reconstructed vocal-tract trajectories (`m27RowsPa` & 19-D `frames`)
 * from original syllable spans `[s_i, e_i)` onto newly compiled score syllable spans `[S_i, E_i)` (T-50).
 */
export function warpReconstructedReference(
  ref: ReconstructedVoiceRef,
  clip: Clip,
): { m27RowsPa?: number[][]; frames?: { u: number; params: number[] }[]; durationSmp: number } | undefined {
  const hasRows = ref.m27RowsPa.length > 0 && ref.m27RowsPa[0]?.length === 27;
  const hasFrames = Boolean(ref.frames?.length && ref.frames[0]?.params.length === 19);
  if (!hasRows && !hasFrames) return undefined;

  const FRAME_SMP = SAMPLE_RATE_HZ / 50; // 960 samples @ 48 kHz
  const dstDurationSmp = Math.max(FRAME_SMP, clip.end_smp - clip.start_smp);
  const srcDurationSmp = Math.max(FRAME_SMP, ref.durationSmp || ref.m27RowsPa.length * FRAME_SMP);
  const dstSyls = clip.syllable_order
    .map(id => clip.syllables[id])
    .filter((s): s is Syllable => Boolean(s && s.end_smp > s.start_smp));
  const srcSyls = ref.syllableSpans.filter(s => s.endSmp > s.startSmp);

  const srcSpanForDstIndex = (dstIdx: number): Pick<ReconstructedSyllableSpan, 'startSmp' | 'endSmp' | 'phones'> => {
    if (srcSyls.length === 0) {
      const n = Math.max(1, dstSyls.length);
      return {
        startSmp: Math.round((dstIdx / n) * srcDurationSmp),
        endSmp: Math.round(((dstIdx + 1) / n) * srcDurationSmp),
      };
    }
    if (srcSyls.length === dstSyls.length) {
      return srcSyls[dstIdx];
    }
    const scaled = (dstIdx / Math.max(1, dstSyls.length)) * srcSyls.length;
    const sIdx = Math.min(srcSyls.length - 1, Math.floor(scaled));
    return srcSyls[sIdx];
  };

  const mapSample = (relDstSmp: number): { srcSmp: number; activeSyllable: boolean } => {
    const absDst = clip.start_smp + relDstSmp;
    if (dstSyls.length === 0) {
      return {
        srcSmp: (relDstSmp / dstDurationSmp) * srcDurationSmp,
        activeSyllable: true,
      };
    }
    for (let i = 0; i < dstSyls.length; i++) {
      const dSyl = dstSyls[i];
      if (absDst >= dSyl.start_smp && absDst < dSyl.end_smp) {
        const u = (absDst - dSyl.start_smp) / Math.max(1, dSyl.end_smp - dSyl.start_smp);
        const sSpan = srcSpanForDstIndex(i);
        if (sSpan.phones?.length === dSyl.segments.length
          && sSpan.phones.every((phone, index) => phone.ipa === dSyl.segments[index].ipa)) {
          const phoneIndex = dSyl.segments.findIndex(phone => phone.start_smp <= absDst && phone.end_smp > absDst);
          if (phoneIndex >= 0) {
            const srcPhone = sSpan.phones[phoneIndex];
            const dstPhone = dSyl.segments[phoneIndex];
            const fraction = (absDst - dstPhone.start_smp) / (dstPhone.end_smp - dstPhone.start_smp);
            return { srcSmp: srcPhone.startSmp + fraction * (srcPhone.endSmp - srcPhone.startSmp), activeSyllable: true };
          }
        }
        return {
          srcSmp: Math.max(0, Math.min(srcDurationSmp, sSpan.startSmp + u * (sSpan.endSmp - sSpan.startSmp))),
          activeSyllable: true,
        };
      }
    }
    // Outside active syllables (leading reserve, inter-syllable rest, or trailing rest):
    // smoothly interpolate articulators across the gap while silencing subglottal source pressure.
    if (absDst < dstSyls[0].start_smp) {
      const firstSrc = srcSpanForDstIndex(0);
      const u = (absDst - clip.start_smp) / Math.max(1, dstSyls[0].start_smp - clip.start_smp);
      return { srcSmp: Math.max(0, firstSrc.startSmp * Math.max(0, Math.min(1, u))), activeSyllable: false };
    }
    const lastIdx = dstSyls.length - 1;
    if (absDst >= dstSyls[lastIdx].end_smp) {
      const lastSrc = srcSpanForDstIndex(lastIdx);
      const u = (absDst - dstSyls[lastIdx].end_smp) / Math.max(1, clip.end_smp - dstSyls[lastIdx].end_smp);
      return {
        srcSmp: Math.min(srcDurationSmp, lastSrc.endSmp + Math.max(0, Math.min(1, u)) * (srcDurationSmp - lastSrc.endSmp)),
        activeSyllable: false,
      };
    }
    for (let i = 0; i < lastIdx; i++) {
      if (absDst >= dstSyls[i].end_smp && absDst < dstSyls[i + 1].start_smp) {
        const u = (absDst - dstSyls[i].end_smp) / Math.max(1, dstSyls[i + 1].start_smp - dstSyls[i].end_smp);
        const leftEnd = srcSpanForDstIndex(i).endSmp;
        const rightStart = srcSpanForDstIndex(i + 1).startSmp;
        return {
          srcSmp: Math.max(0, Math.min(srcDurationSmp, leftEnd + u * (rightStart - leftEnd))),
          activeSyllable: false,
        };
      }
    }
    return { srcSmp: 0, activeSyllable: false };
  };

  const dstFrameCount = Math.max(1, Math.round(dstDurationSmp / FRAME_SMP));
  const m27RowsPa: number[][] | undefined = hasRows ? [] : undefined;
  const sortedFrames = hasFrames ? [...ref.frames!].sort((a, b) => a.u - b.u) : undefined;
  const frames: { u: number; params: number[] }[] | undefined = sortedFrames ? [] : undefined;

  for (let f = 0; f < dstFrameCount; f++) {
    const relDstSmp = Math.min(dstDurationSmp - 1, (f + 0.5) * FRAME_SMP);
    const { srcSmp, activeSyllable } = mapSample(relDstSmp);
    if (m27RowsPa) {
      const srcClock = srcSmp / FRAME_SMP - 0.5;
      const warped = lerpRow(ref.m27RowsPa, srcClock);
      if (!activeSyllable) {
        warped[18] = 0; // 0 Pa during score rests so silence stays clean
        warped[23] = 0; // zero glottal relative amplitude during rests
      }
      m27RowsPa.push(warped);
    }
    if (frames && sortedFrames) {
      const srcU = srcSmp / srcDurationSmp;
      frames.push({
        u: relDstSmp / dstDurationSmp,
        params: lerpPoseFrame(sortedFrames, srcU),
      });
    }
  }

  return { m27RowsPa, frames, durationSmp: dstDurationSmp };
}

