import {
  PRESSURE_LIMIT_PA,
  msToSamples,
  type Clip,
  type F0PinPoint,
  type Syllable,
} from '@vocalcut/core';
import {
  EXTIPA_TIMED_PAUSE_MAX_MS,
  IPA_SPACE_PAUSE_MS,
  extractChunkOnlyPause,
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
  poseLookupIpa,
} from '@/data/ipa-segments';
import {
  computePhraseDeclinationSt,
  connectedRuleDurationScale,
  isSegmentVoicedAt,
  resolveSyllableToneAnchors,
  speechPhoneDurations,
} from '@/data/speech-timing';
import { fetchIpaReferences, findTargetInterval, ipaReferenceUrl, matchingIpaReferences } from '@/data/ipa-reference-library';
import { findQuickIpaTake } from '@/components/research/quick-ipa';
import { listIpaPersonalRecordings } from '@/data/ipa-personal-recordings';
import {
  RECORDED_IPA_SET_ID,
  isUserModifiedIpaPose,
  loadModelDefaultIpaPoses,
  selectedIpaPoseSetId,
} from '@/data/ipa-pose-sets';
import { DEFAULT_TRACT_EXTRAS } from '@/data/ptb-ipa-presets';
import {
  resolveSyllablePoseSource,
  type AnnotationIpaPoseSource,
} from '@/components/research/annotation-audio';
import { textPoseSource } from '@/data/ipa-pose-source';
import { synthesisGainMode } from '@/data/voice-renderer';
import {
  applySuprasegmentalOverlayToF0Pin,
  calibrateNeuralSuprasegmentalDurations,
  computeSuprasegmentalProsodyPlan,
} from '@/data/suprasegmental-prosody';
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
import { normalizeSourceIpa } from './explore-content';

const EMPTY_LEXICON = new Map<string, string[]>();

/**
 * Format an IPA token from Phonetic Explore for neural speech synthesis.
 * Standalone non-vowel, non-syllabic consonants (e.g. `ŋ`, `pʰ`, `s`) are padded
 * with flanking `[a]` (`aCa`) so they run through the same `Text2Prosody-Lite`
 * + `IPA2Tract-Lite` + `Tract2Vox-Lite` neural pipeline as Speech Synthesis.
 */
export function formatSourceIpaForSynthesis(ipa: string): string {
  const normalized = normalizeSourceIpa(ipa);
  if (!normalized) return '';
  const stripped = normalized.replace(/^[\[［]|[\]］]$/gu, '').trim();
  if (!stripped || /[\s.,·|‖{}]/u.test(stripped)) return normalized;
  const phones = splitIpaToPhonemes(stripped);
  if (phones.length === 1) {
    const traits = phoneTraits(phones[0]);
    if (!traits.vowel && !traits.syllabic) {
      return `a${phones[0]}a`;
    }
  }
  return normalized;
}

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
      'UntPhesoca宽',
      EMPTY_LEXICON,
      EMPTY_LEXICON,
      undefined,
      { continuesSentence: chunk.continuesSentence },
    );
    const valid = chunkRows.filter((r) => r.word.trim().length > 0);
    if (valid.length === 0) {
      const chunkPause = extractChunkOnlyPause(chunk.text);
      if (chunkPause && scopedRows.length > 0) {
        const prev = scopedRows[scopedRows.length - 1].row;
        if (!prev.linkedToNext) {
          prev.pause = Math.max(prev.pause, chunkPause.durationMs);
          if (chunkPause.phraseEnd) prev.phraseEnd = true;
          if (chunkPause.timed) prev.explicitTimedPause = true;
        }
      }
      continue;
    }
    const prevRow = scopedRows.at(-1)?.row;
    if (prevRow && !prevRow.linkedToNext && valid[0].leadingPause) {
      prevRow.pause = Math.max(prevRow.pause, valid[0].leadingPause);
      if (valid[0].leadingPausePhraseEnd) prevRow.phraseEnd = true;
      if (valid[0].leadingPauseTimed) prevRow.explicitTimedPause = true;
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
      const gapMs =
        row.linkedToNext || supraseg.linkedAfter
          ? 0
          : Math.min(row.explicitTimedPause ? EXTIPA_TIMED_PAUSE_MAX_MS : 350, row.pause);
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
  const clampPa = (v: number) => Math.max(PRESSURE_LIMIT_PA.min, Math.min(PRESSURE_LIMIT_PA.max, Math.round(v)));
  const prosodyCoveredRows = new Set<number>();
  prosodyOverrides?.mixedProsodyByRun?.forEach(({ run }) => {
    for (let i = run.startIndex; i < run.endIndex; i++) prosodyCoveredRows.add(i);
  });
  const declinationsSt = computePhraseDeclinationSt(
    speechRows.map(({ row, supraseg, gapMs }, index) => {
      const isLast = index + 1 >= speechRows.length;
      const predictedGapMs = prosodyOverrides?.predictedPauseMsByRow?.get(index) ?? 0;
      const effGapMs = isLast
        ? 0
        : row.linkedToNext || supraseg.linkedAfter
          ? 0
          : row.explicitTimedPause
            ? Math.min(EXTIPA_TIMED_PAUSE_MAX_MS, gapMs)
            : Math.min(380, Math.max(gapMs * safeScale, predictedGapMs));
      const hasAnyTone = Boolean(
        supraseg.effectiveTone ||
          supraseg.neutralTone ||
          supraseg.stress > 0 ||
          supraseg.stepOffsetSt !== 0 ||
          supraseg.globalIntonation !== undefined,
      );
      return {
        gapAfterMs: effGapMs,
        phraseEnd: row.phraseEnd,
        pinnedByProsody: prosodyCoveredRows.has(index) || !hasAnyTone,
      };
    }),
  );

  const supraPlan = computeSuprasegmentalProsodyPlan(
    speechRows.map(({ row, supraseg, phonemes, gapMs }, index) => {
      const effectiveScale = connectedRuleDurationScale(phonemes, supraseg.durationScale, 'ipa');
      const naturalMs = estimateSyllableNaturalDurationMs(phonemes, effectiveScale, safeScale, phoneDurationsList[index]);
      const durMs = prosodyOverrides?.predictedDurMsByRow?.get(index) ?? naturalMs;
      return {
        supraseg,
        phraseEndAfter: Boolean(
          row.phraseEnd || (!row.linkedToNext && !supraseg.linkedAfter && gapMs >= 180),
        ),
        applyNeuralStressOverlay: true,
        durationMs: durMs,
      };
    }),
  );

  const firstLeadMs = speechRows[0]?.row.leadingPause ?? 0;
  const initialLeadMs =
    firstLeadMs > 0
      ? speechRows[0]?.row.leadingPauseTimed
        ? Math.min(EXTIPA_TIMED_PAUSE_MAX_MS, firstLeadMs)
        : Math.min(380, firstLeadMs * safeScale)
      : 0;
  cursorSmp = msToSamples(initialLeadMs);

  speechRows.forEach(({ row, voqsState, supraseg, phonemes, gapMs }, index) => {
    const id = `source_${index + 1}`;
    const rowSupra = supraPlan[index];
    const phoneMs = prosodyOverrides?.predictedPhoneMsByRow?.get(index) ?? phoneDurationsList[index];
    const predictedMs = prosodyOverrides?.predictedDurMsByRow?.get(index);
    const isStandaloneStop =
      phonemes.length === 1 && (phoneTraits(phonemes[0]).stop || phoneTraits(phonemes[0]).affricate);
    const standaloneStopMinMs = isStandaloneStop
      ? Math.round((phonemes[0].includes('ʰ') ? 135 : 105) * safeScale)
      : 0;
    const floorMs = Math.max(
      standaloneStopMinMs,
      phonemes.reduce((sum, sym) => sum + (phoneTraits(sym).stop ? 12 : 15), 0),
    );
    const effectiveScale = connectedRuleDurationScale(phonemes, supraseg.durationScale, 'ipa');
    const naturalMs = estimateSyllableNaturalDurationMs(phonemes, effectiveScale, safeScale, phoneDurationsList[index]);
    const durMs = predictedMs !== undefined ? Math.max(floorMs, predictedMs) : Math.max(floorMs, naturalMs);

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
        : [
            { u: 0, pressure_pa: 640 },
            { u: 0.35, pressure_pa: 840 },
            { u: 0.85, pressure_pa: 760 },
            { u: 1, pressure_pa: 500 },
          ];

    const nucIdx = Math.max(0, segments.findIndex((segment) => segment.role === 'nucleus'));
    const toneAnchors = resolveSyllableToneAnchors(segments, start, end);
    syllableOrder.push(id);
    syllables[id] = {
      id,
      text: row.word,
      ipa: phonemes,
      start_smp: start,
      end_smp: end,
      nucleus_index: nucIdx,
      tone_levels: supraseg.effectiveTone,
      anchor: { policy: 'nucleus_on_beat', lead_ms: nucIdx > 0 ? 70 : 0, bias_ms: 0 },
      segments,
      targets: buildSyllableQtaTargets(id, start, end, {
        effectiveTone: supraseg.effectiveTone,
        stress: supraseg.stress,
        stepOffsetSt: rowSupra.cumulativeStepSt,
        globalIntonationStartSt: rowSupra.globalIntonationStartSt,
        globalIntonationEndSt: rowSupra.globalIntonationEndSt,
        declinationSt:
          Math.abs(rowSupra.globalIntonationStartSt) > 1e-4 || Math.abs(rowSupra.globalIntonationEndSt) > 1e-4
            ? 0
            : (declinationsSt[index] ?? 0),
        fRefHz: f0Hz,
        voiced: segments.some((segment) => isSegmentVoicedAt(segment, segment.end_smp - 1)),
        checked: supraseg.checked,
        neutralTone: supraseg.neutralTone,
        voicedStartSmp: toneAnchors.voicedStartSmp,
      }),
      overrides: {
        poses: [],
        pressure: pressureEnv,
        f0_resid: [],
        glottis: [{ u0: 0, u1: 1, preset: 'modal', blend: 1 }],
      },
    };

    voqsSyllableItems.push({ syllableId: id, startSmp: start, endSmp: end, state: voqsState });

    const isLast = index + 1 >= speechRows.length;
    if (isLast) {
      cursorSmp = end;
    } else {
      const predictedGapMs = prosodyOverrides?.predictedPauseMsByRow?.get(index) ?? 0;
      const effectiveGapMs =
        row.linkedToNext || supraseg.linkedAfter
          ? 0
          : row.explicitTimedPause
            ? Math.min(EXTIPA_TIMED_PAUSE_MAX_MS, gapMs)
            : Math.min(380, Math.max(gapMs * safeScale, predictedGapMs));
      cursorSmp = end + msToSamples(effectiveGapMs);
    }
  });

  const voqsAnchors = buildPhonationAnchorsFromVoqsSyllables(voqsSyllableItems);
  const f0Pins: Array<{ id: string; points: F0PinPoint[] }> = [];
  prosodyOverrides?.mixedProsodyByRun?.forEach(({ run, prediction }, runIdx) => {
    const targetSyls = syllableOrder
      .slice(run.startIndex, run.endIndex)
      .map((id) => syllables[id])
      .filter((s): s is Syllable => Boolean(s));
    const runRows = speechRows.slice(run.startIndex, run.endIndex).map((s) => s.row);
    const rawPoints = mapProsodyRunPitchToTimeline(prediction, targetSyls, runRows);
    const runRowPlans = supraPlan.slice(run.startIndex, run.endIndex);
    const points =
      targetSyls.length === runRowPlans.length
        ? applySuprasegmentalOverlayToF0Pin(rawPoints, targetSyls, runRowPlans)
        : rawPoints;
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

export async function buildSourcePronunciationWithProsody(
  ipa: string,
  speaker: string,
  voiceId: string,
  f0Hz: number,
  durationScale = 1,
  options?: { useNeuralProsody?: boolean; poseSource?: AnnotationIpaPoseSource; signal?: AbortSignal },
): Promise<Clip> {
  const speechRows = parseSourcePronunciationRows(ipa);
  if (speechRows.length === 0) {
    return assembleSourceClip(speechRows, speaker, voiceId, f0Hz, durationScale);
  }
  const useProsody = options?.useNeuralProsody ?? textProsodyEnabled.value;
  const poseSource = options?.poseSource ?? textPoseSource.value;
  const safeScale = Number.isFinite(durationScale) && durationScale > 0 ? durationScale : 1;

  const applyModelPoses = async (clip: Clip): Promise<Clip> => {
    if (poseSource === 'current' || !['JD2', 'JD2-2D'].includes(speaker)) return clip;
    try {
      const segments = clip.syllable_order.flatMap((id) => {
        const syllable = clip.syllables[id];
        if (!syllable || resolveSyllablePoseSource(poseSource, syllable) !== 'model') return [];
        return poseSource === 'auto'
          ? syllable.segments.filter((seg) => !isUserModifiedIpaPose(seg.ipa))
          : syllable.segments;
      });
      if (!segments.length) return clip;
      const phones = new Map<string, { ipa: string; closure: boolean }>();
      const keys = segments.map((segment) => {
        const phone = { ipa: poseLookupIpa(segment.ipa), closure: Boolean(segment.stop_timing) };
        const key = JSON.stringify(phone);
        phones.set(key, phone);
        return key;
      });
      const poses = await loadModelDefaultIpaPoses([...phones.values()]);
      options?.signal?.throwIfAborted();
      const byKey = new Map([...phones.keys()].map((key, index) => [key, poses[index]]));
      segments.forEach((segment, index) => {
        const pose = byKey.get(keys[index]);
        if (!pose) return;
        segment.params = [...pose];
        segment.lip_width = DEFAULT_TRACT_EXTRAS.lip_width;
        segment.larynx_height_cm = DEFAULT_TRACT_EXTRAS.larynx_height;
        segment.manual_root = DEFAULT_TRACT_EXTRAS.manual_root;
        segment.tongue_shape = [...DEFAULT_TRACT_EXTRAS.tongue_shape];
        segment.lip_shape = [...DEFAULT_TRACT_EXTRAS.lip_shape];
      });
    } catch {
      // Keep fallback poses if model default poses are unavailable.
    }
    return clip;
  };

  if (!useProsody) {
    return applyModelPoses(assembleSourceClip(speechRows, speaker, voiceId, f0Hz, safeScale));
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
        /[⁰¹²³⁴⁵˥˦˧˨˩꜒꜓꜔꜕꜖]/u.test(row.word);
      const isUntrainedOrToned = row.language === 'yue' || row.language === 'es' || hasExplicitToneMark;
      const canPredict = phonemes.length > 0 && !isUntrainedOrToned;
      return {
        word: row.word,
        language: 'ipa',
        ipaPhones: phonemes,
        prosodyTone: supraseg.effectiveTone,
        explicitTone: Boolean(row.explicitAnnotation),
        endsWithQuestion: row.endsWithQuestion,
        sourceWord: row.sourceWord,
        explicitAnnotation: row.explicitAnnotation,
        syllableIndex: row.syllableIndex,
        syllableCount: row.syllableCount,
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
          ? predictSpeechProsody(run.text, speaker, safeScale, 'ipa', undefined, { ipaSyllables: run.ipaSyllables })
          : predictSpeechProsody(run.text, speaker, safeScale, 'ipa', undefined),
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
      runSlice.forEach((item, offset) => {
        const rowIdx = run.startIndex + offset;
        const cal = calibrateNeuralSuprasegmentalDurations(
          item.phonemes,
          item.supraseg,
          predictedPhoneMsByRow.get(rowIdx),
          predictedDurMsByRow.get(rowIdx),
          { applyStress: true },
        );
        if (cal.phoneMs) predictedPhoneMsByRow.set(rowIdx, cal.phoneMs);
        if (cal.sylMs !== undefined) predictedDurMsByRow.set(rowIdx, cal.sylMs);
      });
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

  return applyModelPoses(
    assembleSourceClip(speechRows, speaker, voiceId, f0Hz, safeScale, {
      predictedDurMsByRow,
      predictedPhoneMsByRow,
      predictedPauseMsByRow,
      mixedProsodyByRun,
    }),
  );
}

let referenceIndex: ReturnType<typeof fetchIpaReferences> | undefined;

export async function loadSourcePhoneRecording(
  ipa: string,
  decoder: BaseAudioContext,
  signal: AbortSignal,
): Promise<{ buffer: AudioBuffer; start: number; end: number } | undefined> {
  referenceIndex ??= fetchIpaReferences()
    .then((items) => {
      if (!items.length) referenceIndex = undefined;
      return items;
    })
    .catch(() => {
      referenceIndex = undefined;
      return [];
    });
  const setId = selectedIpaPoseSetId.value;
  const [references, personal] = await Promise.all([
    referenceIndex,
    setId === RECORDED_IPA_SET_ID ? undefined : listIpaPersonalRecordings(setId).catch(() => undefined),
  ]);
  signal.throwIfAborted();
  const matching = matchingIpaReferences(references, [ipa], false, (id) => Boolean(personal?.has(id)));
  const own = matching.find((item) => personal?.has(item.id));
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
