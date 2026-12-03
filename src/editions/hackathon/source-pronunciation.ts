import {
  PRESSURE_LIMIT_PA,
  msToSamples,
  type Clip,
  type F0PinPoint,
  type Syllable,
} from '@vocalcut/core';
import {
  IPA_LONG_PAUSE_MS,
  IPA_SPACE_PAUSE_MS,
  reviewText,
  type ReadingRow,
} from '@vocalcut/g2p';
import {
  buildSegmentsForSyllable,
  estimateSyllableNaturalDurationMs,
  splitIpaToPhonemes,
} from '@/components/research/research-utils';
import {
  buildSyllableQtaTargets,
  parseIpaSuprasegmentals,
  phoneTraits,
  usesTrialReferenceTrajectory,
} from '@/data/ipa-segments';
import { connectedRuleDurationScale, speechPhoneDurations } from '@/data/speech-timing';
import { fetchIpaReferences, findTargetInterval, ipaReferenceUrl, matchingIpaReferences } from '@/data/ipa-reference-library';
import { findQuickIpaTake } from '@/components/research/quick-ipa';
import { listIpaPersonalRecordings } from '@/data/ipa-personal-recordings';
import { RECORDED_IPA_SET_ID, selectedIpaPoseSetId } from '@/data/ipa-pose-sets';
import { synthesisGainMode } from '@/data/voice-renderer';
import {
  extractMixedProsodyRuns,
  mapProsodyRunDurationsMs,
  mapProsodyRunPhoneDurationsMs,
  mapProsodyRunPitchToTimeline,
  mapProsodyRunTrailingPausesMs,
  predictSpeechProsody,
  textProsodyEnabled,
} from '@/data/prosody-model';
import {
  buildPhonationAnchorsFromVoqsSyllables,
  parseVoqsScopedText,
  voqsReadingChunks,
  type ActiveVoqsState,
} from '@/data/voqs-parser';
import { normalizeSourceIpa } from './zhihu-content';

const EMPTY_LEXICON = new Map<string, string[]>();

interface ParsedSourceRow {
  row: ReadingRow;
  voqsState: ActiveVoqsState | null;
  supraseg: ReturnType<typeof parseIpaSuprasegmentals>;
  phonemes: string[];
  gapMs: number;
}

function parseSourcePronunciationRows(ipa: string): ParsedSourceRow[] {
  const normalized = normalizeSourceIpa(ipa);
  if (!normalized) return [];
  const wrapped = normalized.startsWith('[') || normalized.startsWith('［') ? normalized : `[${normalized}]`;
  let voqsParsed: ReturnType<typeof parseVoqsScopedText>;
  try {
    voqsParsed = parseVoqsScopedText(wrapped);
  } catch {
    voqsParsed = { chunks: [{ text: wrapped, state: null }], plainText: wrapped, skippedSymbols: [], hasBraces: false };
  }

  const scopedRows: Array<{ row: ReadingRow; voqsState: ActiveVoqsState | null }> = [];
  for (const chunk of voqsReadingChunks(voqsParsed)) {
    if (!chunk.text.trim()) {
      if (!chunk.syntheticSpace && scopedRows.length > 0) {
        const prev = scopedRows[scopedRows.length - 1].row;
        if (prev.language === 'ipa' && !prev.linkedToNext) {
          prev.pause = Math.max(prev.pause, IPA_SPACE_PAUSE_MS);
        }
      }
      continue;
    }
    const chunkRows = reviewText(
      chunk.text,
      'Standard Chinese (Beijing)',
      EMPTY_LEXICON,
      EMPTY_LEXICON,
      undefined,
      { continuesSentence: chunk.continuesSentence },
    );
    const valid = chunkRows.filter((r) => r.word.trim().length > 0);
    if (valid.length === 0) {
      if (/[,，、：:;；.·!?。！？…|‖]/u.test(chunk.text) && scopedRows.length > 0) {
        const prev = scopedRows[scopedRows.length - 1].row;
        if (!prev.linkedToNext) {
          const pMs = /[.·!?。！？…‖]/u.test(chunk.text) ? IPA_LONG_PAUSE_MS : 180;
          prev.pause = Math.max(prev.pause, pMs);
          prev.phraseEnd = true;
        }
      }
      continue;
    }
    const prevRow = scopedRows.at(-1)?.row;
    if (prevRow && !prevRow.linkedToNext && valid[0].leadingPause) {
      prevRow.pause = Math.max(prevRow.pause, valid[0].leadingPause);
      prevRow.phraseEnd = true;
    }
    for (const r of valid) {
      scopedRows.push({ row: r, voqsState: chunk.state });
    }
  }

  return scopedRows
    .map(({ row, voqsState }) => {
      const rawIpa = row.ipa || row.word || '';
      const supraseg = parseIpaSuprasegmentals(rawIpa, { allowAsciiDigits: true });
      const phonemes = splitIpaToPhonemes(rawIpa);
      const gapMs = row.linkedToNext || supraseg.linkedAfter ? 0 : Math.min(350, row.pause);
      return { row, voqsState, supraseg, phonemes, gapMs };
    })
    .filter((entry) => entry.phonemes.length > 0);
}

function assembleSourceClip(
  speechRows: readonly ParsedSourceRow[],
  speaker: string,
  voiceId: string,
  f0Hz: number,
  durationScale: number,
  prosodyOverrides?: {
    predictedDurMsByRow?: ReadonlyMap<number, number>;
    predictedPhoneMsByRow?: ReadonlyMap<number, number[]>;
    predictedPauseMsByRow?: ReadonlyMap<number, number>;
    mixedProsodyByRun?: ReadonlyArray<{
      run: { startIndex: number; endIndex: number; text: string };
      prediction: Awaited<ReturnType<typeof predictSpeechProsody>>;
    }>;
  },
): Clip {
  const safeScale = Number.isFinite(durationScale) && durationScale > 0 ? durationScale : 1;
  const phoneDurationsList = speechRows.map(({ phonemes, gapMs }, idx) => {
    const left = speechRows[idx - 1];
    return speechPhoneDurations(
      phonemes,
      left?.gapMs === 0 ? left.phonemes.at(-1) : undefined,
      gapMs === 0 ? speechRows[idx + 1]?.phonemes[0] : undefined,
    );
  });

  const syllables: Record<string, Syllable> = {};
  const syllableOrder: string[] = [];
  const voqsSyllableItems: Array<{
    syllableId: string;
    startSmp: number;
    endSmp: number;
    state: ActiveVoqsState | null;
  }> = [];

  let cursorSmp = 0;
  let cumulativeStepOffsetSt = 0;
  const clampPa = (v: number) => Math.max(PRESSURE_LIMIT_PA.min, Math.min(PRESSURE_LIMIT_PA.max, Math.round(v)));

  speechRows.forEach(({ row, voqsState, supraseg, phonemes, gapMs }, index) => {
    const id = `source_${index + 1}`;
    cumulativeStepOffsetSt += supraseg.stepOffsetSt;
    const phoneMs = prosodyOverrides?.predictedPhoneMsByRow?.get(index) ?? phoneDurationsList[index];
    const predictedMs = prosodyOverrides?.predictedDurMsByRow?.get(index);
    const floorMs = phonemes.reduce((sum, sym) => sum + (phoneTraits(sym).stop ? 12 : 15), 0);
    const effectiveScale = connectedRuleDurationScale(phonemes, supraseg.durationScale, 'ipa');
    const naturalMs = estimateSyllableNaturalDurationMs(phonemes, effectiveScale, safeScale, phoneDurationsList[index]);
    const durMs = predictedMs !== undefined ? Math.max(floorMs, predictedMs) : naturalMs;

    const start = cursorSmp;
    const end = start + msToSamples(durMs);
    const segments = buildSegmentsForSyllable(id, phonemes, start, end, speaker, selectedIpaPoseSetId.value, {
      speechPhoneMs: phoneMs,
      larynxHeightOverrideCm: voqsState?.larynxHeightCm,
    });
    const finalStop = segments.at(-1)?.stop_timing;
    if (supraseg.checked && finalStop) {
      finalStop.release_ms = 1;
      finalStop.aspiration_ms = 0;
      finalStop.vot_ms = Math.min(1, finalStop.vot_ms);
    }

    const pDelta = supraseg.pressureDeltaPa;
    const pressureEnv =
      pDelta !== 0
        ? [
            { u: 0, pressure_pa: clampPa(640 + pDelta * 0.5) },
            { u: 0.35, pressure_pa: clampPa(840 + pDelta) },
            { u: 0.85, pressure_pa: clampPa(760 + pDelta * 0.8) },
            { u: 1, pressure_pa: clampPa(500 + pDelta * 0.4) },
          ]
        : [];

    syllableOrder.push(id);
    syllables[id] = {
      id,
      text: row.word,
      ipa: phonemes,
      start_smp: start,
      end_smp: end,
      nucleus_index: Math.max(0, segments.findIndex((segment) => segment.role === 'nucleus')),
      tone_levels: supraseg.effectiveTone,
      anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
      segments,
      targets: buildSyllableQtaTargets(id, start, end, {
        effectiveTone: supraseg.effectiveTone,
        stress: supraseg.stress,
        stepOffsetSt: cumulativeStepOffsetSt,
        fRefHz: f0Hz,
        voiced: segments.some((segment) => segment.voiced),
      }),
      overrides: { poses: [], pressure: pressureEnv, f0_resid: [], glottis: [] },
    };

    voqsSyllableItems.push({ syllableId: id, startSmp: start, endSmp: end, state: voqsState });

    const isLast = index + 1 >= speechRows.length;
    if (isLast) {
      cursorSmp = end;
    } else {
      const predictedGapMs = prosodyOverrides?.predictedPauseMsByRow?.get(index) ?? 0;
      const scaledRuleGapMs = gapMs * safeScale;
      const effectiveGapMs =
        row.linkedToNext || supraseg.linkedAfter ? 0 : Math.min(380, Math.max(scaledRuleGapMs, predictedGapMs));
      cursorSmp = end + msToSamples(effectiveGapMs);
    }
    if (row.phraseEnd) cumulativeStepOffsetSt = 0;
  });

  const voqsAnchors = buildPhonationAnchorsFromVoqsSyllables(voqsSyllableItems);
  const f0Pins: Array<{ id: string; points: F0PinPoint[] }> = [];
  prosodyOverrides?.mixedProsodyByRun?.forEach(({ run, prediction }, runIdx) => {
    const targetSyls = syllableOrder
      .slice(run.startIndex, run.endIndex)
      .map((id) => syllables[id])
      .filter((s): s is Syllable => Boolean(s));
    const points = mapProsodyRunPitchToTimeline(prediction, targetSyls);
    if (points.length >= 2) {
      f0Pins.push({ id: `prosody-explore-run-${runIdx + 1}`, points });
    }
  });

  const clip: Clip = {
    id: 'explore-source',
    kind: 'phrase',
    voice_id: voiceId,
    start_smp: 0,
    end_smp: cursorSmp,
    syllable_order: syllableOrder,
    syllables,
    variants: ['synth'],
    active_variant: 'synth',
  };

  if (voqsAnchors.length > 0 || f0Pins.length > 0) {
    const phonationAnchors: Record<string, (typeof voqsAnchors)[number]> = {};
    for (const anchor of voqsAnchors) phonationAnchors[anchor.id] = anchor;
    clip.annotation_controls = {
      phonation_anchor_order: voqsAnchors.map((a) => a.id),
      phonation_anchors: phonationAnchors,
      f0_pins: f0Pins.map((pin) => ({
        id: pin.id,
        start_smp: pin.points[0].t_smp,
        end_smp: pin.points[pin.points.length - 1].t_smp,
        transition_ms: 0,
        exit_fit_ms: 0,
        points: pin.points,
      })),
    };
  }
  return clip;
}

/**
 * Synchronous IPA clip builder sharing the exact Speech Synthesis parser & delimiter semantics:
 * - Tight `.` (`pʰa.tʰa`) and `‿` -> 0 ms continuous syllable break
 * - Space (`pʰa tʰa`) -> `IPA_SPACE_PAUSE_MS` (110 ms) coherent short pause without `phraseEnd`
 * - `,` / `|` -> 180 ms minor phrase pause; trailing `.` / `·` / `‖` -> 350 ms major pause
 * - Contiguous tone-marked IPA (`kʰɛ˥ɕin˥`) -> automatic 0 ms syllable split
 * - `{VoQS}` scopes -> phonation anchors & larynx height overrides
 */
export function buildSourcePronunciation(
  ipa: string,
  speaker: string,
  voiceId: string,
  f0Hz: number,
  durationScale = 1,
): Clip {
  const speechRows = parseSourcePronunciationRows(ipa);
  return assembleSourceClip(speechRows, speaker, voiceId, f0Hz, durationScale);
}

/**
 * Full Speech-Synthesis-parity async builder for Zhihu Explore: runs the same
 * `extractMixedProsodyRuns` + `Text2Prosody-Lite` (`LANG_IPA=3`) duration, phone timing,
 * trailing micro-pause, and F0 contour prediction as `ResearchMainView::compileRuleSentence`.
 */
export async function buildSourcePronunciationWithProsody(
  ipa: string,
  speaker: string,
  voiceId: string,
  f0Hz: number,
  durationScale = 1,
  options?: { useNeuralProsody?: boolean; signal?: AbortSignal },
): Promise<Clip> {
  const speechRows = parseSourcePronunciationRows(ipa);
  if (speechRows.length === 0) {
    return assembleSourceClip(speechRows, speaker, voiceId, f0Hz, durationScale);
  }
  const useProsody = options?.useNeuralProsody ?? textProsodyEnabled.value;
  const safeScale = Number.isFinite(durationScale) && durationScale > 0 ? durationScale : 1;
  if (!useProsody) {
    return assembleSourceClip(speechRows, speaker, voiceId, f0Hz, safeScale);
  }

  const phoneDurationsList = speechRows.map(({ phonemes, gapMs }, idx) => {
    const left = speechRows[idx - 1];
    return speechPhoneDurations(
      phonemes,
      left?.gapMs === 0 ? left.phonemes.at(-1) : undefined,
      gapMs === 0 ? speechRows[idx + 1]?.phonemes[0] : undefined,
    );
  });
  const naturalDurationWeightsMs = speechRows.map(({ supraseg, phonemes }, idx) =>
    estimateSyllableNaturalDurationMs(
      phonemes,
      connectedRuleDurationScale(phonemes, supraseg.durationScale, 'ipa'),
      safeScale,
      phoneDurationsList[idx],
    ),
  );

  const runs = extractMixedProsodyRuns(
    speechRows.map(({ row, voqsState, supraseg, phonemes }) => {
      const hasExplicitToneMark =
        supraseg.effectiveTone !== undefined ||
        /[⁰¹²³⁴⁵˥˦˧˨˩꜒꜓꜔꜕꜖ꜛꜜ]/u.test(row.word);
      const canPredict = !phonemes.some(usesTrialReferenceTrajectory) && phonemes.length > 0;
      const isTonedIpaTimingOnly = hasExplicitToneMark && canPredict;
      return {
        word: row.word,
        language: 'ipa',
        ipaPhones: phonemes,
        ipaTone: isTonedIpaTimingOnly ? supraseg.effectiveTone : undefined,
        ipaTimingOnly: isTonedIpaTimingOnly || undefined,
        pause: row.pause,
        phraseEnd: row.phraseEnd,
        linkedToNext: row.linkedToNext,
        eligible: canPredict,
        groupKey: voqsState ? `${voqsState.phonation?.symbol ?? ''}:${voqsState.larynxHeightCm ?? ''}` : 'plain',
      };
    }),
  );

  const predictedDurMsByRow = new Map<number, number>();
  const predictedPhoneMsByRow = new Map<number, number[]>();
  const predictedPauseMsByRow = new Map<number, number>();
  const mixedProsodyByRun: Array<{
    run: { startIndex: number; endIndex: number; text: string };
    prediction: Awaited<ReturnType<typeof predictSpeechProsody>>;
  }> = [];

  if (runs.length > 0) {
    const settled = await Promise.allSettled(
      runs.map((run) =>
        run.ipaSyllables?.length
          ? predictSpeechProsody(run.text, speaker, safeScale, 'ipa', f0Hz, { ipaSyllables: run.ipaSyllables })
          : predictSpeechProsody(run.text, speaker, safeScale, 'ipa', f0Hz),
      ),
    );
    options?.signal?.throwIfAborted();
    settled.forEach((result, runIdx) => {
      if (result.status !== 'fulfilled') return;
      const run = runs[runIdx];
      const prediction = result.value;
      const runSlice = speechRows.slice(run.startIndex, run.endIndex);
      const mappedDurs = mapProsodyRunDurationsMs(
        runSlice.map((s) => s.row),
        prediction,
        naturalDurationWeightsMs.slice(run.startIndex, run.endIndex),
      );
      if (mappedDurs) {
        mappedDurs.forEach((ms, offset) => predictedDurMsByRow.set(run.startIndex + offset, ms));
      }
      const mappedPhones = mapProsodyRunPhoneDurationsMs(
        runSlice.map((s) => ({
          sourceWord: s.row.sourceWord,
          syllableIndex: s.row.syllableIndex,
          syllableCount: s.row.syllableCount,
          phonemeCount: s.phonemes.length,
        })),
        prediction,
      );
      if (mappedPhones) {
        mappedPhones.forEach((pMs, offset) => {
          if (pMs) predictedPhoneMsByRow.set(run.startIndex + offset, pMs);
        });
      }
      const mappedPauses = mapProsodyRunTrailingPausesMs(
        runSlice.map((s) => s.row),
        prediction,
      );
      if (mappedPauses) {
        mappedPauses.forEach((pMs, offset) => {
          if (pMs > 0) predictedPauseMsByRow.set(run.startIndex + offset, pMs);
        });
      }
      if (!run.timingOnly) {
        mixedProsodyByRun.push({ run, prediction });
      }
    });
  }

  return assembleSourceClip(speechRows, speaker, voiceId, f0Hz, safeScale, {
    predictedDurMsByRow,
    predictedPhoneMsByRow,
    predictedPauseMsByRow,
    mixedProsodyByRun,
  });
}

let referenceIndex: ReturnType<typeof fetchIpaReferences> | undefined;

export async function loadSourcePhoneRecording(
  ipa: string, decoder: BaseAudioContext, signal: AbortSignal,
): Promise<{ buffer: AudioBuffer; start: number; end: number } | undefined> {
  referenceIndex ??= fetchIpaReferences().then(items => {
    if (!items.length) referenceIndex = undefined;
    return items;
  }).catch(() => {
    referenceIndex = undefined;
    return [];
  });
  const setId = selectedIpaPoseSetId.value;
  const [references, personal] = await Promise.all([
    referenceIndex,
    setId === RECORDED_IPA_SET_ID ? undefined : listIpaPersonalRecordings(setId).catch(() => undefined),
  ]);
  signal.throwIfAborted();
  const matching = matchingIpaReferences(references, [ipa], false, id => !!personal?.has(id));
  const own = matching.find(item => personal?.has(item.id));
  const vowel = phoneTraits(ipa).vowel;
  const medial = vowel || own ? undefined : findQuickIpaTake(matching, { symbol: ipa, category: 'consonant', nameZh: ipa });
  const reference = own ?? medial?.reference ?? matching[0];
  if (!reference) return undefined;
  let recording = personal?.get(reference.id);
  if (!recording) {
    const url = ipaReferenceUrl(reference.id, 'audio', synthesisGainMode.value);
    const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
    if (!response.ok) return undefined;
    recording = await response.blob();
  }
  const buffer = await decoder.decodeAudioData(await recording.arrayBuffer());
  signal.throwIfAborted();
  const target = vowel && !own ? findTargetInterval(reference, false) : undefined;
  const start = medial?.start ?? target?.start_s ?? 0;
  const end = Math.min(buffer.duration, medial?.end ?? target?.end_s ?? buffer.duration);
  return end > start ? { buffer, start, end } : undefined;
}
