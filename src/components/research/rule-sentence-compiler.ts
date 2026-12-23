import {
  PRESSURE_LIMIT_PA,
  applyDialectSandhi,
  msToSamples,
  samplesToMs,
  type Clip,
  type F0PinPoint,
  type PhonationAnchor,
  type SandhiSyllableInput,
  type Syllable,
} from '@vocalcut/core';
import { t } from '@/i18n';
import {
  EXTIPA_TIMED_PAUSE_MAX_MS,
  IPA_SPACE_PAUSE_MS,
  analyzeJapaneseAccent,
  extractChunkOnlyPause,
  extractLastLanguageBracketTag,
  japaneseKanjiReadingsFor,
  reviewText,
  type BracketLanguageTag,
  type CantoneseLexicon,
  type HistoricalChineseLexicon,
  type HistoricalChineseSchemeId,
  type KanaLexicon,
  type KoreanLexicon,
  type Lexicon,
  type MappingStandard,
  type ReadingRow,
  type SiniticDialectId,
  type SiniticDialectLexicon,
} from '@vocalcut/g2p';
import { resolveSyllablePoseSource, type AnnotationIpaPoseSource } from './annotation-audio';
import {
  buildFragmentFromSavedProsody,
  dedupePhonationResetAnchors,
} from './dictionary-synthesis';
import {
  buildSegmentsForSyllable,
  estimateSyllableNaturalDurationMs,
  splitIpaToPhonemes,
} from './research-utils';
import {
  resolveDialectProfileById,
  routedLanguageDictionaryId,
} from '@/data/dictionary-registry';
import { coreDialect, toneDigits } from '@/data/dialect-user-library';
import {
  isUserModifiedIpaPose,
  loadModelDefaultIpaPoses,
} from '@/data/ipa-pose-sets';
import {
  buildSyllableQtaTargets,
  parseIpaSuprasegmentals,
  phoneTraits,
  poseLookupIpa,
  resolveCodaReleaseForSyllable,
} from '@/data/ipa-segments';
import { scaleContourForReferenceF0 } from '@/data/lexicon-prosody';
import { builtInDialectProfile } from '@/data/pronunciation-dictionaries';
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
} from '@/data/prosody-model';
import { DEFAULT_TRACT_EXTRAS } from '@/data/ptb-ipa-presets';
import {
  CHECKED_RIME_DURATION_SCALE,
  applyCheckedRimeShortening,
  classifySyllableSourceKind,
  computePhraseDeclinationSt,
  connectedRuleDurationScale,
  isOldChineseLtcStd,
  isSegmentVoicedAt,
  isSiniticCheckedSyllable,
  resolveSyllableToneAnchors,
  speechPhoneDurations,
  speechStopTiming,
  type SyllableSourceKind,
} from '@/data/speech-timing';

export {
  classifySyllableSourceKind,
  isOldChineseLtcStd,
  isSiniticCheckedSyllable,
  type SyllableSourceKind,
} from '@/data/speech-timing';
import {
  lookupUserLexiconEntry,
  lookupUserLexiconReading,
} from '@/data/user-lexicon';
import {
  buildPhonationAnchorsFromVoqsSyllables,
  parseVoqsScopedText,
  voqsReadingChunks,
  type ActiveVoqsState,
} from '@/data/voqs-parser';

export type HistoricalMissingItem = {
  word: string;
  schemeId?: HistoricalChineseSchemeId | SiniticDialectId;
};

export interface CompiledSentenceData {
  syllableOrder: string[];
  syllables: Record<string, Syllable>;
  totalSmp: number;
  f0Pins: Array<{ id: string; points: F0PinPoint[] }>;
  voqsAnchors: PhonationAnchor[];
  badge: string;
  appliedMixedProsodyRuns: number;
  skippedVoqsSymbols: string[];
  missingLexiconItems: HistoricalMissingItem[];
  /** Per-syllable origin classification (session-only metadata, never serialized to project Schema). */
  syllableSourceKinds?: Record<string, SyllableSourceKind>;
  /** Syllable IDs whose durations were produced by neural Text2Prosody-Lite. */
  neuralSyllableIds?: string[];
}

export interface CompileRuleSentenceOptions {
  activeZhStd: MappingStandard;
  activeLtcStd?: string;
  activeSiniticStd?: string;
  /** True when compiling against a custom Old Chinese rule book (excludes `-ʔ` from checked entering-tone shortening). */
  isCustomOcRule?: boolean;
  personalByLang: Record<'zh' | 'en' | 'ja' | 'ko' | 'yue' | 'ltc' | 'ipa', Lexicon>;
  cmuLexicon?: Lexicon;
  activeKana?: KanaLexicon;
  koLexicon?: KoreanLexicon;
  speaker: string;
  rateScale: number;
  fRef: number;
  poseSetId: string;
  clipId: string;
  useTextProsody: boolean;
  stillCurrent: () => boolean;
  initialBracketLang?: BracketLanguageTag | null;
  preferredPersonalBookId?: string;
  bypassPersonalPrefGate?: boolean;
  yueLexicon?: CantoneseLexicon;
  ltcLexicon?: HistoricalChineseLexicon;
  siniticLexicon?: SiniticDialectLexicon;
  languagePersonalBooks?: Partial<Record<'zh' | 'en' | 'ja' | 'ko' | 'yue' | 'ltc', string>>;
  /** Mandarin erhua mode passed to `reviewText` (`'unt'` on speech synthesis page). */
  erhuaMode?: 'off' | 'unt';
  /** Per-pair erhua merge/split user overrides keyed by `erhuaPairKey`. */
  erhuaOverrides?: Readonly<Record<string, boolean>>;
  /** Shared occurrence counter map across sentences/directives so `erhuaPairKey` stays invariant. */
  erhuaPairCounters?: Map<string, number>;
}

export type SyncCompileRuleSentenceOptions = Omit<
  CompileRuleSentenceOptions,
  'useTextProsody' | 'stillCurrent' | 'activeKana'
>;

export function normalizeSyllableToken(text: string): string {
  const cleaned = text.normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
  return cleaned || text.normalize('NFC').trim().toLowerCase();
}

export function lookupWholeWordEntryForReading(
  row: ReadingRow,
  bookId?: string,
  bypassGate = false,
): ReturnType<typeof lookupUserLexiconEntry> {
  if (!row.sourceWord || row.syllableIndex === undefined) return undefined;
  const lang =
    row.language === 'zh' ||
    row.language === 'en' ||
    row.language === 'ja' ||
    row.language === 'ko' ||
    row.language === 'yue' ||
    row.language === 'ltc'
      ? row.language
      : undefined;
  if (!lang) return undefined;
  return (
    lookupUserLexiconEntry(row.sourceWord, lang, {}, bookId, bypassGate) ??
    (bookId ? lookupUserLexiconEntry(row.sourceWord, lang) : undefined)
  );
}

/**
 * Apply IPA2Tract-Lite default JD2 poses onto compiled clip segments matching `poseSource`.
 * Preserves user-authored poses (`overrides.poses`) and handles partial/offline fallback cleanly.
 */
export async function applyModelIpaPosesToClip(
  clip: Clip,
  options: {
    poseSource: AnnotationIpaPoseSource;
    speaker: string;
    isCurrent?: () => boolean;
    respectUserModified?: boolean;
    onFallback?: (hint: string) => void;
  },
): Promise<boolean> {
  const isCurrent = options.isCurrent ?? (() => true);
  if (options.poseSource === 'current') return isCurrent();
  try {
    const segments = clip.syllable_order.flatMap((id) => {
      const syllable = clip.syllables[id];
      if (!syllable || resolveSyllablePoseSource(options.poseSource, syllable) !== 'model') return [];
      const authoredSegIds = new Set(
        (syllable.overrides?.poses ?? [])
          .map((p) => p.seg_id ?? syllable.segments[p.seg_index]?.id)
          .filter((sid): sid is string => Boolean(sid)),
      );
      return syllable.segments.filter((seg) => {
        if (authoredSegIds.has(seg.id)) return false;
        if (options.respectUserModified !== false && options.poseSource === 'auto') {
          return !isUserModifiedIpaPose(seg.ipa);
        }
        return true;
      });
    });
    if (!segments.length) return isCurrent();
    if (!['JD2', 'JD2-2D'].includes(options.speaker)) {
      throw new Error(t('research.compiler.errJd2Only'));
    }
    const phones = new Map<string, { ipa: string; closure: boolean }>();
    const keys = segments.map((segment) => {
      const phone = { ipa: poseLookupIpa(segment.ipa), closure: Boolean(segment.stop_timing) };
      const key = JSON.stringify(phone);
      phones.set(key, phone);
      return key;
    });
    if (!keys.length) return isCurrent();
    const poses = await loadModelDefaultIpaPoses([...phones.values()]);
    if (!isCurrent()) return false;
    const byKey = new Map([...phones.keys()].map((key, index) => [key, poses[index]]));
    segments.forEach((segment, index) => {
      segment.params = [...byKey.get(keys[index])!];
      segment.lip_width = DEFAULT_TRACT_EXTRAS.lip_width;
      segment.larynx_height_cm = DEFAULT_TRACT_EXTRAS.larynx_height;
      segment.manual_root = DEFAULT_TRACT_EXTRAS.manual_root;
      segment.tongue_shape = [...DEFAULT_TRACT_EXTRAS.tongue_shape];
      segment.lip_shape = [...DEFAULT_TRACT_EXTRAS.lip_shape];
    });
    return true;
  } catch (error) {
    if (!isCurrent()) return false;
    const hint = error instanceof Error ? error.message : t('research.compiler.errReadModelPose');
    options.onFallback?.(hint);
    return true;
  }
}

type ScopedRow = { row: ReadingRow; voqsState: ActiveVoqsState | null; jaTone?: string };

type SpeechRow = {
  idx: number;
  row: ReadingRow;
  jaTone?: string;
  voqsState: ActiveVoqsState | null;
  userEntry: ReturnType<typeof lookupUserLexiconReading>;
  supraseg: ReturnType<typeof parseIpaSuprasegmentals>;
  phonemes: string[];
  gapMs: number;
};

type MixedProsodyPrediction = Awaited<ReturnType<typeof predictSpeechProsody>>;
type MixedProsodyRun = { startIndex: number; endIndex: number; text: string };

function speechLangOf(lang: ReadingRow['language']): 'zh' | 'en' | 'ja' | 'ko' | 'ipa' | undefined {
  return lang === 'zh' || lang === 'en' || lang === 'ja' || lang === 'ko' || lang === 'ipa'
    ? lang
    : lang
      ? 'ipa'
      : undefined;
}

type PendingInitialPause = {
  durationMs: number;
  phraseEnd: boolean;
  timed: boolean;
};

function appendChunkRowsToScoped(
  chunk: ReturnType<typeof voqsReadingChunks>[number],
  chunkRows: ReadingRow[],
  jaToneByIndex: string[] | null,
  scopedRows: ScopedRow[],
  pendingInitialPause?: PendingInitialPause,
): void {
  const valid = chunkRows.flatMap((r, rIdx) =>
    r.word.trim().length > 0 ? [{ row: r, jaTone: jaToneByIndex?.[rIdx] }] : [],
  );
  if (valid.length === 0) {
    const chunkPause = extractChunkOnlyPause(chunk.text);
    if (chunkPause) {
      if (scopedRows.length > 0) {
        const prev = scopedRows[scopedRows.length - 1].row;
        if (!prev.linkedToNext) {
          prev.pause = Math.max(prev.pause, chunkPause.durationMs);
          if (chunkPause.phraseEnd) prev.phraseEnd = true;
          if (chunkPause.timed) prev.explicitTimedPause = true;
          if (chunkPause.isQuestion) prev.endsWithQuestion = true;
        }
      } else if (pendingInitialPause) {
        if (chunkPause.durationMs > pendingInitialPause.durationMs) {
          pendingInitialPause.durationMs = chunkPause.durationMs;
          pendingInitialPause.timed = chunkPause.timed;
        } else if (chunkPause.durationMs === pendingInitialPause.durationMs && chunkPause.timed) {
          pendingInitialPause.timed = true;
        }
        if (chunkPause.phraseEnd) pendingInitialPause.phraseEnd = true;
      }
    }
    return;
  }
  const prevRow = scopedRows.at(-1)?.row;
  if (prevRow && !prevRow.linkedToNext && valid[0].row.leadingPause) {
    prevRow.pause = Math.max(prevRow.pause, valid[0].row.leadingPause);
    if (valid[0].row.leadingPausePhraseEnd) prevRow.phraseEnd = true;
    if (valid[0].row.leadingPauseTimed) prevRow.explicitTimedPause = true;
  } else if (!prevRow && pendingInitialPause && pendingInitialPause.durationMs > 0) {
    const curLead = valid[0].row.leadingPause ?? 0;
    if (pendingInitialPause.durationMs > curLead) {
      valid[0].row.leadingPause = pendingInitialPause.durationMs;
      valid[0].row.leadingPauseTimed = pendingInitialPause.timed;
    } else if (pendingInitialPause.durationMs === curLead && pendingInitialPause.timed) {
      valid[0].row.leadingPauseTimed = true;
    }
    if (pendingInitialPause.phraseEnd) valid[0].row.leadingPausePhraseEnd = true;
    pendingInitialPause.durationMs = 0;
    pendingInitialPause.phraseEnd = false;
    pendingInitialPause.timed = false;
  }
  for (const item of valid) {
    scopedRows.push({ row: item.row, voqsState: chunk.state, jaTone: item.jaTone });
  }
}

function buildSpeechRowsFromScoped(
  scopedRows: readonly ScopedRow[],
  opts: SyncCompileRuleSentenceOptions,
): { speechRows: SpeechRow[]; missingLexiconItems: HistoricalMissingItem[] } {
  const speechRows: SpeechRow[] = [];
  const missingLexiconItems: HistoricalMissingItem[] = [];
  for (const { row, voqsState, jaTone } of scopedRows) {
    const langBookId =
      opts.preferredPersonalBookId ??
      (row.language === 'zh' ||
      row.language === 'en' ||
      row.language === 'ja' ||
      row.language === 'yue' ||
      row.language === 'ltc'
        ? opts.languagePersonalBooks?.[row.language]
        : undefined);
    const bypassGate = Boolean(opts.bypassPersonalPrefGate || langBookId);
    const lookupStd =
      row.language === 'ltc'
        ? (opts.activeLtcStd ?? routedLanguageDictionaryId('ltc'))
        : row.language === 'ipa' && opts.activeSiniticStd
          ? opts.activeSiniticStd
          : opts.activeZhStd;
    const userEntry =
      lookupUserLexiconReading(row, lookupStd, langBookId, bypassGate) ??
      (langBookId && !opts.preferredPersonalBookId ? lookupUserLexiconReading(row, lookupStd) : undefined);
    const rawIpa = userEntry?.ipaJoined || row.ipa || '';
    if (!rawIpa && row.missingInLexicon) {
      missingLexiconItems.push({ word: row.word, schemeId: row.missingSchemeId });
      continue;
    }
    const isUnstressedEn = row.language === 'en' && !/[ˈˌ]/u.test(rawIpa);
    const isSiniticCheckedDomain =
      Boolean(row.isSiniticDialect) ||
      row.language === 'yue' ||
      (row.language === 'ltc' && !opts.isCustomOcRule && !isOldChineseLtcStd(opts.activeLtcStd));
    const isNonSiniticLang =
      row.language === 'zh' ||
      row.language === 'en' ||
      row.language === 'ja' ||
      row.language === 'ko' ||
      row.language === 'es' ||
      row.bracketLangTag === 'other';
    const allowImplicitChecked = isSiniticCheckedDomain
      ? true
      : isNonSiniticLang || (row.language === 'ltc' && (opts.isCustomOcRule || isOldChineseLtcStd(opts.activeLtcStd)))
        ? false
        : undefined;
    const supraseg = parseIpaSuprasegmentals(rawIpa, {
      isUnstressedEnglish: isUnstressedEn,
      allowImplicitChecked,
    });
    const phonemes =
      userEntry?.ipaPhones?.length && rawIpa === userEntry.ipaJoined
        ? [...userEntry.ipaPhones]
        : splitIpaToPhonemes(rawIpa);
    const gapMs =
      row.linkedToNext || supraseg.linkedAfter
        ? 0
        : Math.min(row.explicitTimedPause ? EXTIPA_TIMED_PAUSE_MAX_MS : 350, row.pause);
    if (phonemes.length === 0) {
      // Never synthesize stray punctuation/stress marks as phantom `[ə]`; fold any trailing pause onto previous syllable.
      const prev = speechRows.at(-1);
      if (prev && gapMs > 0) {
        prev.gapMs = Math.max(prev.gapMs, gapMs);
        prev.row.pause = Math.max(prev.row.pause, row.pause);
        if (row.phraseEnd) prev.row.phraseEnd = true;
        if (row.explicitTimedPause) prev.row.explicitTimedPause = true;
        if (row.endsWithQuestion) prev.row.endsWithQuestion = true;
      }
      continue;
    }
    speechRows.push({
      idx: speechRows.length,
      row,
      jaTone,
      voqsState,
      userEntry,
      supraseg,
      phonemes,
      gapMs,
    });
  }
  return { speechRows, missingLexiconItems };
}

function computeYueSandhiOverrides(
  speechRows: readonly SpeechRow[],
): Map<number, { levels: string; checked: boolean }> {
  const yueSandhiOverrides = new Map<number, { levels: string; checked: boolean }>();
  const activeYueDictId = routedLanguageDictionaryId('yue');
  const yueSandhiProfile = resolveDialectProfileById(activeYueDictId) ?? builtInDialectProfile('yue');
  const yueCorePack = coreDialect(yueSandhiProfile);
  let idx = 0;
  while (idx < speechRows.length) {
    const startItem = speechRows[idx];
    if (startItem.row.language !== 'yue') {
      idx++;
      continue;
    }
    const startGroup = startItem.voqsState
      ? `${startItem.voqsState.phonation?.symbol ?? ''}:${startItem.voqsState.larynxHeightCm ?? ''}`
      : 'plain';
    let end = idx + 1;
    while (end < speechRows.length) {
      const prevItem = speechRows[end - 1];
      const curItem = speechRows[end];
      if (curItem.row.language !== 'yue') break;
      const curGroup = curItem.voqsState
        ? `${curItem.voqsState.phonation?.symbol ?? ''}:${curItem.voqsState.larynxHeightCm ?? ''}`
        : 'plain';
      if (curGroup !== startGroup) break;
      if (prevItem.row.phraseEnd || prevItem.gapMs >= 120) break;
      end++;
    }
    const group = speechRows.slice(idx, end);
    const inputs: SandhiSyllableInput[] = [];
    let allMapped = true;
    for (let gIdx = 0; gIdx < group.length; gIdx++) {
      const item = group[gIdx];
      const tone = toneDigits(item.supraseg.effectiveTone ?? item.userEntry?.toneLevels ?? '');
      if (!tone) {
        allMapped = false;
        break;
      }
      let cat = yueCorePack.categories.find((c) => c.levels === tone && !c.id.startsWith('level:'));
      if (!cat) {
        const cid = `level:${tone}`;
        cat = yueCorePack.categories.find((c) => c.id === cid);
        if (!cat) {
          cat = {
            id: cid,
            label: tone,
            levels: tone,
            dur_scale: item.supraseg.checked ? 0.55 : 1,
            checked: item.supraseg.checked,
            coda_release: item.supraseg.checked ? 'unreleased' : 'released',
          };
          yueCorePack.categories.push(cat);
        }
      }
      inputs.push({
        text: item.row.word,
        tone_id: cat.id,
        domain_id: '0',
        is_prepausal: gIdx === group.length - 1 || Boolean(item.row.phraseEnd),
      });
    }
    if (allMapped && inputs.length > 0) {
      const sandhiRes = applyDialectSandhi(yueCorePack, inputs);
      if (sandhiRes.ok) {
        sandhiRes.value.forEach((out, offset) => {
          yueSandhiOverrides.set(idx + offset, {
            levels: out.levels,
            checked: out.checked || group[offset].supraseg.checked,
          });
        });
      }
    }
    idx = end;
  }
  return yueSandhiOverrides;
}

function detectWholeWordEntries(
  speechRows: readonly SpeechRow[],
  opts: SyncCompileRuleSentenceOptions,
) {
  const wholeWordEntryByStartRow = new Map<
    number,
    { entry: NonNullable<ReturnType<typeof lookupUserLexiconEntry>>; spanCount: number }
  >();
  const rowsCoveredByWholeEntry = new Set<number>();
  for (let idx = 0; idx < speechRows.length; idx++) {
    if (rowsCoveredByWholeEntry.has(idx)) continue;
    const { row, userEntry } = speechRows[idx];
    if (userEntry?.entryProsody && userEntry.entryProsody.syllables.length > 1) {
      wholeWordEntryByStartRow.set(idx, { entry: userEntry, spanCount: 1 });
      rowsCoveredByWholeEntry.add(idx);
      continue;
    }
    if (
      row.sourceWord &&
      row.syllableIndex === 0 &&
      (row.syllableCount ?? 0) > 1 &&
      idx + row.syllableCount! <= speechRows.length
    ) {
      const spanCount = row.syllableCount!;
      const contiguousGroup = speechRows
        .slice(idx, idx + spanCount)
        .every(
          (item, offset) =>
            item.row.language === row.language &&
            item.row.sourceWord === row.sourceWord &&
            item.row.syllableIndex === offset,
        );
      if (contiguousGroup) {
        const langBookId =
          opts.preferredPersonalBookId ??
          (row.language === 'zh' ||
          row.language === 'en' ||
          row.language === 'ja' ||
          row.language === 'ko' ||
          row.language === 'yue' ||
          row.language === 'ltc'
            ? opts.languagePersonalBooks?.[row.language]
            : undefined);
        const bypassGate = Boolean(opts.bypassPersonalPrefGate || langBookId);
        const wholeEntry = lookupWholeWordEntryForReading(row, langBookId, bypassGate);
        if (wholeEntry?.entryProsody && wholeEntry.entryProsody.syllables.length > 1) {
          wholeWordEntryByStartRow.set(idx, { entry: wholeEntry, spanCount });
          for (let k = 0; k < spanCount; k++) rowsCoveredByWholeEntry.add(idx + k);
        }
      }
    }
  }
  return { wholeWordEntryByStartRow, rowsCoveredByWholeEntry };
}

function finalizeCompiledSpeechRows(params: {
  speechRows: readonly SpeechRow[];
  phoneDurationsList: readonly number[][];
  naturalDurationWeightsMs: readonly number[];
  yueSandhiOverrides: Map<number, { levels: string; checked: boolean }>;
  wholeWordEntryByStartRow: Map<
    number,
    { entry: NonNullable<ReturnType<typeof lookupUserLexiconEntry>>; spanCount: number }
  >;
  predictedDurMsByRow: Map<number, number>;
  predictedPhoneMsByRow: Map<number, number[]>;
  predictedPauseMsByRow: Map<number, number>;
  mixedProsodyByRun: ReadonlyArray<{ run: MixedProsodyRun; prediction: MixedProsodyPrediction }>;
  skippedVoqsSymbols: string[];
  missingLexiconItems: HistoricalMissingItem[];
  opts: SyncCompileRuleSentenceOptions;
}): CompiledSentenceData {
  const {
    speechRows,
    phoneDurationsList,
    naturalDurationWeightsMs,
    yueSandhiOverrides,
    wholeWordEntryByStartRow,
    predictedDurMsByRow,
    predictedPhoneMsByRow,
    predictedPauseMsByRow,
    mixedProsodyByRun,
    skippedVoqsSymbols,
    missingLexiconItems,
    opts,
  } = params;

  const prosodyCoveredRows = new Set<number>();
  for (const { run } of mixedProsodyByRun) {
    for (let i = run.startIndex; i < run.endIndex; i++) prosodyCoveredRows.add(i);
  }
  const declinationsSt = computePhraseDeclinationSt(
    speechRows.map(({ row, supraseg, userEntry, gapMs }, i) => {
      const predictedGapMs = predictedPauseMsByRow.get(i) ?? 0;
      const effGapMs =
        row.linkedToNext || supraseg.linkedAfter
          ? 0
          : row.explicitTimedPause
            ? Math.min(EXTIPA_TIMED_PAUSE_MAX_MS, gapMs)
            : Math.min(380, Math.max(gapMs * opts.rateScale, predictedGapMs));
      const hasAnyTone = Boolean(
        supraseg.effectiveTone ||
          userEntry?.toneLevels ||
          supraseg.neutralTone ||
          supraseg.stress > 0 ||
          supraseg.stepOffsetSt !== 0 ||
          supraseg.globalIntonation !== undefined,
      );
      return {
        gapAfterMs: effGapMs,
        phraseEnd: row.phraseEnd,
        pinnedByProsody: prosodyCoveredRows.has(i) || Boolean(userEntry?.f0Contour?.length) || !hasAnyTone,
      };
    }),
  );

  const supraPlan = computeSuprasegmentalProsodyPlan(
    speechRows.map(({ row, supraseg, userEntry, gapMs }, i) => {
      const durMs = userEntry?.preferredDurationMs
        ? Math.max(55, Math.round(userEntry.preferredDurationMs * opts.rateScale))
        : (predictedDurMsByRow.get(i) ?? naturalDurationWeightsMs[i] ?? 180);
      return {
        supraseg,
        phraseEndAfter: Boolean(
          row.phraseEnd || (!row.linkedToNext && !supraseg.linkedAfter && gapMs >= 180),
        ),
        applyNeuralStressOverlay: row.language === 'ipa',
        durationMs: durMs,
      };
    }),
  );

  const firstLeadingPauseMs = speechRows[0]?.row.leadingPause ?? 0;
  const initialGapMs =
    firstLeadingPauseMs > 0
      ? speechRows[0]?.row.leadingPauseTimed
        ? Math.min(EXTIPA_TIMED_PAUSE_MAX_MS, firstLeadingPauseMs)
        : Math.min(380, firstLeadingPauseMs * opts.rateScale)
      : 0;
  let curSmp = msToSamples(initialGapMs);
  const syllableOrder: string[] = [];
  const syllables: Record<string, Syllable> = {};
  const syllableSourceKinds: Record<string, SyllableSourceKind> = {};
  const neuralSyllableIds: string[] = [];
  const voqsSyllableItems: Array<{
    syllableId: string;
    startSmp: number;
    endSmp: number;
    state: ActiveVoqsState | null;
  }> = [];
  const savedEntryF0Pins: Array<{ id: string; points: F0PinPoint[] }> = [];
  const savedEntryAnchors: PhonationAnchor[] = [];
  const rowFirstSyllableIndex = new Map<number, number>();

  for (let idx = 0; idx < speechRows.length; idx++) {
    const { row, voqsState, userEntry, supraseg, phonemes, gapMs } = speechRows[idx];
    rowFirstSyllableIndex.set(idx, syllableOrder.length);

    const wholeHit = wholeWordEntryByStartRow.get(idx);
    const multiSylEntry =
      wholeHit?.entry ?? (userEntry?.entryProsody && userEntry.entryProsody.syllables.length > 1 ? userEntry : undefined);
    const consumedSpanRows = wholeHit?.spanCount ?? 1;

    if (multiSylEntry?.entryProsody && multiSylEntry.entryProsody.syllables.length > 1) {
      const sub = buildFragmentFromSavedProsody(multiSylEntry.entryProsody, {
        mode: 'flow',
        speaker: opts.speaker,
        fRef: opts.fRef,
        rateScale: opts.rateScale,
        poseSetId: multiSylEntry.poseSetId ?? opts.poseSetId,
        idPrefix: `lex_${idx + 1}`,
      });
      const shift = curSmp;
      for (let k = 1; k < consumedSpanRows; k++) {
        rowFirstSyllableIndex.set(
          idx + k,
          syllableOrder.length + Math.min(k, Math.max(0, sub.syllableOrder.length - 1)),
        );
      }
      const subSourceKind = classifySyllableSourceKind({
        inputOrigin: row.inputOrigin,
        language: row.language,
        bracketLangTag: row.bracketLangTag ?? opts.initialBracketLang,
        isSiniticDialect:
          row.isSiniticDialect ||
          Boolean(opts.activeSiniticStd && row.language === 'ipa' && row.inputOrigin !== 'direct_ipa'),
      });
      for (const subId of sub.syllableOrder) {
        const s = sub.syllables[subId];
        syllableOrder.push(subId);
        syllableSourceKinds[subId] = subSourceKind;
        syllables[subId] = {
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
          syllableId: subId,
          startSmp: s.start_smp + shift,
          endSmp: s.end_smp + shift,
          state: voqsState,
        });
      }
      for (const pin of sub.f0Pins) {
        savedEntryF0Pins.push({
          id: pin.id,
          points: pin.points.map((pt) => ({ ...pt, t_smp: pt.t_smp + shift })),
        });
      }
      if (!voqsState) {
        for (const anchor of sub.voqsAnchors) {
          savedEntryAnchors.push({ ...anchor, t_smp: anchor.t_smp + shift });
        }
      }
      const tailItem = speechRows[idx + consumedSpanRows - 1];
      const effectiveSpanGapMs = tailItem.row.explicitTimedPause
        ? Math.min(EXTIPA_TIMED_PAUSE_MAX_MS, tailItem.gapMs)
        : Math.min(380, tailItem.gapMs * opts.rateScale);
      curSmp = shift + sub.totalSmp + msToSamples(tailItem.row.linkedToNext ? 0 : effectiveSpanGapMs);
      idx += consumedSpanRows - 1;
      continue;
    }

    const sid = `syl_${String(idx + 1).padStart(2, '0')}`;
    const rowSupra = supraPlan[idx];
    const phoneDurations = predictedPhoneMsByRow.get(idx) ?? phoneDurationsList[idx];
    const predictedMs = predictedDurMsByRow.get(idx);
    const isStandaloneStop =
      phonemes.length === 1 && (phoneTraits(phonemes[0]).stop || phoneTraits(phonemes[0]).affricate);
    const standaloneStopMinMs = isStandaloneStop
      ? Math.round((phonemes[0].includes('ʰ') ? 135 : 105) * opts.rateScale)
      : 0;
    const floorMs = Math.max(
      standaloneStopMinMs,
      phonemes.reduce((sum, sym) => sum + (phoneTraits(sym).stop ? 12 : 15), 0),
    );
    const durMs = userEntry?.preferredDurationMs
      ? Math.max(55, Math.round(userEntry.preferredDurationMs * opts.rateScale))
      : predictedMs !== undefined
        ? Math.max(floorMs, predictedMs)
        : Math.max(floorMs, naturalDurationWeightsMs[idx]);
    const durSmp = msToSamples(durMs);
    const startSmp = curSmp;
    const endSmp = curSmp + durSmp;

    const segments = buildSegmentsForSyllable(
      sid,
      phonemes,
      startSmp,
      endSmp,
      opts.speaker,
      userEntry?.poseSetId ?? opts.poseSetId,
      {
        speechPhoneMs: phoneDurations,
        segmentRatios: userEntry?.segmentRatios,
        segmentPoses: userEntry?.segmentPoses,
        larynxHeightOverrideCm: voqsState?.larynxHeightCm,
      },
    );

    const yueOverride = yueSandhiOverrides.get(idx);
    const isSiniticRow = Boolean(
      row.isSiniticDialect ||
      (opts.activeSiniticStd && row.language === 'ipa' && row.inputOrigin !== 'direct_ipa'),
    );
    const isCheckedSyllable =
      Boolean(yueOverride?.checked) ||
      isSiniticCheckedSyllable({
        phones: phonemes,
        effectiveTone: yueOverride?.levels ?? supraseg.effectiveTone ?? userEntry?.toneLevels,
        language: row.language,
        inputOrigin: row.inputOrigin,
        isSiniticDialect: isSiniticRow,
        activeLtcStd: opts.activeLtcStd,
        isCustomOcRule: opts.isCustomOcRule,
        bracketLangTag: row.bracketLangTag ?? opts.initialBracketLang,
        explicitChecked: supraseg.checked,
      });
    const codaRelease = resolveCodaReleaseForSyllable(phonemes, {
      checked: isCheckedSyllable,
      allowImplicitStopCoda: isCheckedSyllable,
    });
    const lastSeg = segments.at(-1);
    if ((codaRelease === 'glottal' || codaRelease === 'unreleased' || isCheckedSyllable) && lastSeg?.stop_timing) {
      lastSeg.stop_timing = speechStopTiming(lastSeg.ipa, samplesToMs(lastSeg.end_smp - lastSeg.start_smp), {
        unreleased: true,
      });
    }
    const firstSeg = segments[0];
    if (firstSeg?.stop_timing && firstSeg !== lastSeg && firstSeg.stop_timing.auto_generated) {
      const prevRow = speechRows[idx - 1];
      const isInitial = idx === 0 || (prevRow !== undefined && prevRow.gapMs > 0);
      firstSeg.stop_timing = speechStopTiming(firstSeg.ipa, samplesToMs(firstSeg.end_smp - firstSeg.start_smp), {
        isInitial,
      });
    }

    const nucIdx = Math.max(0, segments.findIndex((s) => s.role === 'nucleus'));
    const effectiveTone = yueOverride?.levels ?? supraseg.effectiveTone ?? userEntry?.toneLevels;
    const hasVoicedSeg = segments.some((s) => isSegmentVoicedAt(s, s.end_smp - 1));
    const toneAnchors = resolveSyllableToneAnchors(segments, startSmp, endSmp);
    const hasGlobalIntonation =
      Math.abs(rowSupra.globalIntonationStartSt) > 1e-4 || Math.abs(rowSupra.globalIntonationEndSt) > 1e-4;
    const targets = buildSyllableQtaTargets(sid, startSmp, endSmp, {
      effectiveTone,
      stress: supraseg.stress,
      stepOffsetSt: rowSupra.cumulativeStepSt,
      globalIntonationStartSt: rowSupra.globalIntonationStartSt,
      globalIntonationEndSt: rowSupra.globalIntonationEndSt,
      declinationSt: hasGlobalIntonation ? 0 : (declinationsSt[idx] ?? 0),
      fRefHz: opts.fRef,
      voiced: hasVoicedSeg,
      checked: isCheckedSyllable,
      neutralTone: supraseg.neutralTone && !yueOverride?.levels,
      voicedStartSmp: toneAnchors.voicedStartSmp,
    });

    const clampPa = (v: number) => Math.max(PRESSURE_LIMIT_PA.min, Math.min(PRESSURE_LIMIT_PA.max, Math.round(v)));
    const pDelta = supraseg.pressureDeltaPa;
    const pressureEnv =
      userEntry?.pressure?.length
        ? userEntry.pressure.map((p) => {
            if (!Number.isFinite(p.pressure_pa) || p.pressure_pa < PRESSURE_LIMIT_PA.min || p.pressure_pa > PRESSURE_LIMIT_PA.max) {
              throw new Error(t('research.compiler.errPressureOob', {
                word: row.word,
                pa: p.pressure_pa,
                min: PRESSURE_LIMIT_PA.min,
                max: PRESSURE_LIMIT_PA.max,
              }));
            }
            return { u: p.u, pressure_pa: Math.round(p.pressure_pa) };
          })
        : pDelta !== 0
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

    const authoredPoses = segments
      .map((seg, segIdx) => (userEntry?.segmentPoses?.[segIdx]?.authored === true ? { seg_index: segIdx, seg_id: seg.id, delta: {} } : null))
      .filter((pose): pose is { seg_index: number; seg_id: string; delta: Record<string, never> } => Boolean(pose));

    syllableOrder.push(sid);
    syllableSourceKinds[sid] = classifySyllableSourceKind({
      inputOrigin: row.inputOrigin,
      language: row.language,
      bracketLangTag: row.bracketLangTag ?? opts.initialBracketLang,
      isSiniticDialect: isSiniticRow,
    });
    if (predictedDurMsByRow.has(idx)) {
      neuralSyllableIds.push(sid);
    }
    syllables[sid] = {
      id: sid,
      text: row.word,
      ipa: phonemes,
      nucleus_index: nucIdx,
      start_smp: startSmp,
      end_smp: endSmp,
      tone_levels: effectiveTone,
      ...(isCheckedSyllable ? { checked: true } : {}),
      ...(codaRelease ? { coda_release: codaRelease } : {}),
      reading_candidates: row.choices.length > 1 ? row.choices.map((c) => `[${c}]`) : undefined,
      anchor: { policy: 'nucleus_on_beat', lead_ms: nucIdx > 0 ? 70 : 0, bias_ms: 0 },
      segments,
      targets,
      overrides: {
        poses: authoredPoses,
        f0_resid: [],
        pressure: pressureEnv,
        glottis: [{ u0: 0, u1: 1, preset: 'modal', blend: 1 }],
      },
    };

    if (userEntry?.f0Contour?.length) {
      const scaled = scaleContourForReferenceF0(userEntry.f0Contour, userEntry.f0RefHz, opts.fRef);
      const pts: F0PinPoint[] = scaled.map((pt) => ({
        t_smp: startSmp + Math.round(pt.u * Math.max(1, durSmp - 1)),
        f0_hz: pt.hz,
      }));
      if (pts.length >= 2) {
        savedEntryF0Pins.push({ id: `${sid}_lex_f0`, points: pts });
      }
    }

    if (userEntry?.phonation?.length && !voqsState) {
      const span = Math.max(1, endSmp - startSmp);
      userEntry.phonation.forEach((pt, pIdx) => {
        savedEntryAnchors.push({
          id: `${sid}_lex_ph_${pIdx + 1}`,
          t_smp: startSmp + Math.round(pt.u * span),
          regime: pt.regime,
          blend: pt.blend,
          syllable_id: sid,
          ...(pt.larynxHeightCm !== undefined ? { larynx_height_cm: pt.larynxHeightCm } : {}),
          ...(pt.voqs ? { voqs: { ...pt.voqs } } : {}),
          ...(pt.glottis ? { glottis: { ...pt.glottis } } : {}),
        });
      });
      savedEntryAnchors.push({
        id: `${sid}_lex_ph_end`,
        t_smp: endSmp,
        regime: 'modal',
        blend: 1,
        syllable_id: sid,
      });
    }

    voqsSyllableItems.push({
      syllableId: sid,
      startSmp,
      endSmp,
      state: voqsState,
    });

    const predictedGapMs = predictedPauseMsByRow.get(idx) ?? 0;
    const effectiveScaledGapMs =
      row.linkedToNext || supraseg.linkedAfter
        ? 0
        : row.explicitTimedPause
          ? Math.min(EXTIPA_TIMED_PAUSE_MAX_MS, gapMs)
          : Math.min(380, Math.max(gapMs * opts.rateScale, predictedGapMs));
    curSmp = endSmp + msToSamples(effectiveScaledGapMs);
  }

  const voqsAnchors = dedupePhonationResetAnchors([
    ...buildPhonationAnchorsFromVoqsSyllables(voqsSyllableItems),
    ...savedEntryAnchors,
  ]);
  const f0Pins: Array<{ id: string; points: F0PinPoint[] }> = [...savedEntryF0Pins];
  let appliedMixedProsodyRuns = 0;
  let neuralPitchCoveredRows = 0;
  mixedProsodyByRun.forEach(({ run, prediction }, runIdx) => {
    const startOrderIdx = rowFirstSyllableIndex.get(run.startIndex) ?? run.startIndex;
    const endOrderIdx =
      run.endIndex < speechRows.length
        ? (rowFirstSyllableIndex.get(run.endIndex) ?? syllableOrder.length)
        : syllableOrder.length;
    const targetSyls = syllableOrder
      .slice(startOrderIdx, endOrderIdx)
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
      f0Pins.push({ id: `prosody-${opts.clipId}-run-${runIdx + 1}`, points });
      appliedMixedProsodyRuns++;
      neuralPitchCoveredRows += run.endIndex - run.startIndex;
    }
  });

  const uniqueSpeechLangs = new Set(speechRows.map((s) => speechLangOf(s.row.language)).filter(Boolean));
  const fullNeuralBadge =
    appliedMixedProsodyRuns > 0 && voqsAnchors.length === 0 && neuralPitchCoveredRows >= speechRows.length
      ? uniqueSpeechLangs.size > 1
        ? t('research.compiler.badgeMulti', { count: syllableOrder.length })
        : t('research.compiler.badgeSingle', { count: syllableOrder.length })
      : '';

  return {
    syllableOrder,
    syllables,
    totalSmp: curSmp,
    f0Pins,
    voqsAnchors,
    badge: fullNeuralBadge,
    appliedMixedProsodyRuns,
    skippedVoqsSymbols,
    missingLexiconItems,
    syllableSourceKinds,
    neuralSyllableIds,
  };
}

function emptyMissingCompilation(skippedVoqsSymbols: string[], missingLexiconItems: HistoricalMissingItem[]): CompiledSentenceData {
  return {
    syllableOrder: [],
    syllables: {},
    totalSmp: 0,
    f0Pins: [],
    voqsAnchors: [],
    badge: '',
    appliedMixedProsodyRuns: 0,
    skippedVoqsSymbols,
    missingLexiconItems,
    syllableSourceKinds: {},
    neuralSyllableIds: [],
  };
}

function buildDurationInputs(
  speechRows: readonly SpeechRow[],
  yueSandhiOverrides: Map<number, { levels: string; checked: boolean }>,
  rateScale: number,
  opts?: Pick<SyncCompileRuleSentenceOptions, 'activeLtcStd' | 'activeSiniticStd' | 'isCustomOcRule' | 'initialBracketLang'>,
) {
  const phoneDurationsList = speechRows.map(({ row, supraseg, userEntry, phonemes, gapMs }, idx) => {
    const left = speechRows[idx - 1];
    const baseDurs = speechPhoneDurations(
      phonemes,
      left?.gapMs === 0 ? left.phonemes.at(-1) : undefined,
      gapMs === 0 ? speechRows[idx + 1]?.phonemes[0] : undefined,
    );
    const yueOver = yueSandhiOverrides.get(idx);
    const isSiniticRow = Boolean(
      row.isSiniticDialect ||
      (opts?.activeSiniticStd && row.language === 'ipa' && row.inputOrigin !== 'direct_ipa'),
    );
    const isChecked =
      Boolean(yueOver?.checked) ||
      isSiniticCheckedSyllable({
        phones: phonemes,
        effectiveTone: yueOver?.levels ?? supraseg.effectiveTone ?? userEntry?.toneLevels,
        language: row.language,
        inputOrigin: row.inputOrigin,
        isSiniticDialect: isSiniticRow,
        activeLtcStd: opts?.activeLtcStd,
        isCustomOcRule: opts?.isCustomOcRule,
        bracketLangTag: row.bracketLangTag ?? opts?.initialBracketLang,
        explicitChecked: supraseg.checked,
      });
    // Checked entering tone: keep onset untouched (1.0×), shorten ONLY rime vowels gently (0.70×).
    return isChecked ? applyCheckedRimeShortening(phonemes, baseDurs, CHECKED_RIME_DURATION_SCALE) : baseDurs;
  });
  const naturalDurationWeightsMs = speechRows.map(({ row, supraseg, phonemes, gapMs }, idx) => {
    const unCheckedScale = supraseg.checked ? supraseg.durationScale / 0.65 : supraseg.durationScale;
    const effectiveScale = connectedRuleDurationScale(phonemes, unCheckedScale, speechLangOf(row.language));
    let estMs = estimateSyllableNaturalDurationMs(
      phonemes,
      effectiveScale,
      rateScale,
      phoneDurationsList[idx],
    );
    const nextRow = speechRows[idx + 1];
    const lastPhone = phonemes.at(-1);
    if (
      lastPhone &&
      phonemes.length >= 2 &&
      gapMs === 0 &&
      nextRow &&
      phoneTraits(nextRow.phonemes[0] ?? '').voiced
    ) {
      const lastTraits = phoneTraits(lastPhone);
      if (lastTraits.base === 'ʔ' || (lastTraits.stop && lastTraits.unreleased)) {
        const rawSum = phoneDurationsList[idx].reduce((a, b) => a + b, 0) || 1;
        const codaShare = phoneDurationsList[idx][phonemes.length - 1] / rawSum;
        if (estMs * codaShare < 30) {
          estMs = Math.max(estMs, Math.round(estMs + (30 - estMs * codaShare)));
        }
      }
    }
    return estMs;
  });
  return { phoneDurationsList, naturalDurationWeightsMs };
}

/**
 * Synchronous subset of `compileRuleSentence` for pure `[IPA]` / `{VoQS}` / Zh / En rule text
 * without async Text2Prosody-Lite or async Japanese accent lookup (used by principle charts & tests).
 */
export function compileRuleSentenceSync(
  sentenceText: string,
  opts: SyncCompileRuleSentenceOptions,
): CompiledSentenceData | null {
  const voqsParsed = parseVoqsScopedText(sentenceText);
  const scopedRows: ScopedRow[] = [];
  const pendingInitialPause: PendingInitialPause = { durationMs: 0, phraseEnd: false, timed: false };
  let activeBracketLang: BracketLanguageTag | null = opts.initialBracketLang ?? null;
  const cmu = opts.cmuLexicon ?? new Map();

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
    const hasBracketJa = activeBracketLang === 'ja' && !/^\s*[\[［]/u.test(chunk.text);
    const chunkRows = reviewText(
      chunk.text,
      opts.activeZhStd,
      cmu,
      new Map(),
      undefined,
      {
        continuesSentence: chunk.continuesSentence,
        primaryLang: hasBracketJa ? 'ja' : undefined,
        yueLexicon: opts.yueLexicon,
        ltcLexicon: opts.ltcLexicon,
        siniticLexicon: opts.siniticLexicon,
        koLexicon: opts.koLexicon,
        initialLanguageTag: activeBracketLang,
        personalByLang: opts.personalByLang,
        erhuaMode: opts.erhuaMode,
        erhuaOverrides: opts.erhuaOverrides,
        erhuaPairCounters: opts.erhuaPairCounters,
      },
    );
    const chunkLastTag = extractLastLanguageBracketTag(chunk.text);
    if (chunkLastTag !== null) {
      activeBracketLang = chunkLastTag === 'auto' ? null : chunkLastTag;
    }
    appendChunkRowsToScoped(chunk, chunkRows, null, scopedRows, pendingInitialPause);
  }

  if (scopedRows.length === 0) return null;
  const { speechRows, missingLexiconItems } = buildSpeechRowsFromScoped(scopedRows, opts);
  if (speechRows.length === 0) {
    return missingLexiconItems.length > 0
      ? emptyMissingCompilation(voqsParsed.skippedSymbols, missingLexiconItems)
      : null;
  }
  const yueSandhiOverrides = computeYueSandhiOverrides(speechRows);
  const { phoneDurationsList, naturalDurationWeightsMs } = buildDurationInputs(speechRows, yueSandhiOverrides, opts.rateScale, opts);
  const { wholeWordEntryByStartRow } = detectWholeWordEntries(speechRows, opts);

  return finalizeCompiledSpeechRows({
    speechRows,
    phoneDurationsList,
    naturalDurationWeightsMs,
    yueSandhiOverrides,
    wholeWordEntryByStartRow,
    predictedDurMsByRow: new Map(),
    predictedPhoneMsByRow: new Map(),
    predictedPauseMsByRow: new Map(),
    mixedProsodyByRun: [],
    skippedVoqsSymbols: voqsParsed.skippedSymbols,
    missingLexiconItems,
    opts,
  });
}

/**
 * Production rule-sentence compiler shared by `ResearchMainView.vue` and live guide demos.
 */
export async function compileRuleSentence(
  sentenceText: string,
  opts: CompileRuleSentenceOptions,
): Promise<CompiledSentenceData | null> {
  const voqsParsed = parseVoqsScopedText(sentenceText);
  const sentenceStartErhuaCounters = opts.erhuaPairCounters ? new Map(opts.erhuaPairCounters) : undefined;
  const scopedRows: ScopedRow[] = [];
  const pendingInitialPause: PendingInitialPause = { durationMs: 0, phraseEnd: false, timed: false };
  let activeBracketLang: BracketLanguageTag | null = opts.initialBracketLang ?? null;
  const cmu = opts.cmuLexicon ?? new Map();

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
    const hasBracketJa = activeBracketLang === 'ja' && !/^\s*[\[［]/u.test(chunk.text);
    const hasKana = !/^\s*[\[［]/u.test(chunk.text) && /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(chunk.text);
    const hasKanaAndHan = hasKana && /\p{Script=Han}/u.test(chunk.text);
    let chunkRows: ReadingRow[] | null = null;
    let jaToneByIndex: string[] | null = null;
    if ((hasBracketJa || hasKana) && opts.activeKana !== undefined) {
      try {
        const jaPlan = await analyzeJapaneseAccent(chunk.text);
        const allowPlan = hasBracketJa || (jaPlan.moras.length > 0 && jaPlan.warnings.length === 0);
        if (allowPlan && jaPlan.moras.length > 0) {
          chunkRows = jaPlan.moras.map((mora) => {
            const pHit = lookupUserLexiconEntry(mora.text, 'ja', {}, opts.languagePersonalBooks?.ja, Boolean(opts.languagePersonalBooks?.ja));
            return {
              word: mora.text,
              ipa: pHit?.ipaJoined || mora.ipa,
              language: 'ja' as const,
              prosodyLangHint: 'ja' as const,
              choices: [mora.ipa],
              pause: mora.pauseMs,
              phraseEnd: mora.phraseEnd,
              endsWithQuestion: mora.isQuestion,
            };
          });
          jaToneByIndex = jaPlan.moras.map((mora) => mora.tone);
        }
      } catch {
        // Fallback smoothly to japaneseKanjiReadingsFor + reviewText.
      }
    }
    if (!chunkRows) {
      const needsJaKanji = (hasBracketJa || hasKanaAndHan) && /\p{Script=Han}/u.test(chunk.text);
      const chunkJaKanji = needsJaKanji ? await japaneseKanjiReadingsFor(chunk.text).catch(() => undefined) : undefined;
      chunkRows = reviewText(
        chunk.text,
        opts.activeZhStd,
        cmu,
        new Map(),
        opts.activeKana,
        {
          continuesSentence: chunk.continuesSentence,
          primaryLang: hasBracketJa || chunkJaKanji?.size ? 'ja' : undefined,
          jaKanji: chunkJaKanji,
          yueLexicon: opts.yueLexicon,
          ltcLexicon: opts.ltcLexicon,
          siniticLexicon: opts.siniticLexicon,
          koLexicon: opts.koLexicon,
          initialLanguageTag: activeBracketLang,
          personalByLang: opts.personalByLang,
          erhuaMode: opts.erhuaMode,
          erhuaOverrides: opts.erhuaOverrides,
          erhuaPairCounters: opts.erhuaPairCounters,
        },
      );
    }
    const chunkLastTag = extractLastLanguageBracketTag(chunk.text);
    if (chunkLastTag !== null) {
      activeBracketLang = chunkLastTag === 'auto' ? null : chunkLastTag;
    }
    appendChunkRowsToScoped(chunk, chunkRows, jaToneByIndex, scopedRows, pendingInitialPause);
  }

  if (scopedRows.length === 0) return null;

  const { speechRows, missingLexiconItems } = buildSpeechRowsFromScoped(scopedRows, opts);
  if (speechRows.length === 0) {
    return missingLexiconItems.length > 0
      ? emptyMissingCompilation(voqsParsed.skippedSymbols, missingLexiconItems)
      : null;
  }

  const yueSandhiOverrides = computeYueSandhiOverrides(speechRows);
  const { phoneDurationsList, naturalDurationWeightsMs } = buildDurationInputs(
    speechRows,
    yueSandhiOverrides,
    opts.rateScale,
    opts,
  );
  const { wholeWordEntryByStartRow, rowsCoveredByWholeEntry } = detectWholeWordEntries(speechRows, opts);

  const mixedProsodyByRun: Array<{
    run: MixedProsodyRun;
    prediction: MixedProsodyPrediction;
  }> = [];
  const predictedDurMsByRow = new Map<number, number>();
  const predictedPhoneMsByRow = new Map<number, number[]>();
  const predictedPauseMsByRow = new Map<number, number>();

  if (opts.useTextProsody) {
    const defaultPlainRows = reviewText(
      voqsParsed.plainText,
      opts.activeZhStd,
      cmu,
      new Map(),
      opts.activeKana,
      {
        koLexicon: opts.koLexicon,
        erhuaMode: opts.erhuaMode,
        erhuaOverrides: opts.erhuaOverrides,
        erhuaPairCounters: sentenceStartErhuaCounters ? new Map(sentenceStartErhuaCounters) : undefined,
      },
    ).filter((r) => r.word.trim().length > 0);
    const runs = extractMixedProsodyRuns(
      speechRows.map(({ row, jaTone, voqsState, userEntry, supraseg, phonemes }, rowIdx) => {
        const hasSavedCustomProsody = Boolean(
          rowsCoveredByWholeEntry.has(rowIdx) ||
            userEntry?.f0Contour?.length ||
            userEntry?.entryProsody?.syllables.length,
        );
        const isUntrainedLang =
          row.language === 'yue' ||
          row.language === 'ltc' ||
          row.language === 'es' ||
          row.bracketLangTag === 'other' ||
          Boolean(row.isSiniticDialect);
        const isDirectIpaWithTone =
          row.language === 'ipa' &&
          (supraseg.effectiveTone !== undefined ||
            userEntry?.toneLevels !== undefined ||
            /[⁰¹²³⁴⁵˥˦˧˨˩꜒꜓꜔꜕꜖]/u.test(row.word));
        const defaultToneForWord = (() => {
          if (row.language !== 'zh') return undefined;
          const match = defaultPlainRows.find(
            (dr) => normalizeSyllableToken(dr.word) === normalizeSyllableToken(row.word),
          );
          return match ? parseIpaSuprasegmentals(match.ipa).effectiveTone : undefined;
        })();
        const userChangedTone =
          userEntry?.toneLevels !== undefined &&
          (row.language !== 'zh' || userEntry.toneLevels !== defaultToneForWord);
        const hasExplicitToneConflict =
          hasSavedCustomProsody ||
          isUntrainedLang ||
          isDirectIpaWithTone ||
          userChangedTone ||
          (row.language !== 'zh' && /[⁰¹²³⁴⁵˥˦˧˨˩꜒꜓꜔꜕꜖]/u.test(row.word));
        const canPredict = phonemes.length > 0 && !hasSavedCustomProsody;
        const lang = speechLangOf(row.language);
        const prosodyTone =
          lang === 'en' || (lang === 'ipa' && row.prosodyLangHint === 'en')
            ? String(supraseg.stress)
            : lang === 'ja'
              ? (jaTone ?? supraseg.effectiveTone ?? userEntry?.toneLevels)
              : (supraseg.effectiveTone ?? userEntry?.toneLevels);
        return {
          word: row.word,
          language: lang,
          ipaPhones: canPredict ? phonemes : undefined,
          prosodyTone,
          explicitTone: Boolean(row.explicitAnnotation || userChangedTone),
          prosodyLangHint: row.prosodyLangHint,
          endsWithQuestion: row.endsWithQuestion,
          sourceWord: row.sourceWord,
          explicitAnnotation: row.explicitAnnotation,
          syllableIndex: row.syllableIndex,
          syllableCount: row.syllableCount,
          pause: row.pause,
          phraseEnd: row.phraseEnd,
          linkedToNext: row.linkedToNext,
          eligible:
            (lang === 'zh' || lang === 'en' || lang === 'ja' || lang === 'ko' || lang === 'ipa') &&
            !hasExplicitToneConflict &&
            canPredict,
          groupKey: voqsState ? `${voqsState.phonation?.symbol ?? ''}:${voqsState.larynxHeightCm ?? ''}` : 'plain',
        };
      }),
    );
    if (runs.length > 0) {
      const settled = await Promise.allSettled(
        runs.map((run) => {
          if (run.ipaSyllables?.length) {
            const uniqueHints = new Set(
              run.ipaSyllables
                .map((s) => s.lang_hint)
                .filter((h): h is 'zh' | 'en' | 'ja' | 'ko' | 'ar' | 'fa' | 'ipa' => Boolean(h)),
            );
            const reqLang: 'auto' | 'zh' | 'en' | 'ja' | 'ko' | 'ar' | 'fa' | 'ipa' =
              uniqueHints.size === 1 ? [...uniqueHints][0] : 'auto';
            return predictSpeechProsody(run.text, opts.speaker, opts.rateScale, reqLang, undefined, {
              ipaSyllables: run.ipaSyllables,
            });
          }
          if (run.text.includes('[')) {
            return predictSpeechProsody(run.text, opts.speaker, opts.rateScale, 'auto');
          }
          const runHasHan = /\p{Script=Han}/u.test(run.text);
          const runHasLatin = /\p{Script=Latin}/u.test(run.text);
          const runLang: 'auto' | 'zh' | 'en' =
            runHasHan && !runHasLatin ? 'zh' : runHasLatin && !runHasHan ? 'en' : 'auto';
          return predictSpeechProsody(run.text, opts.speaker, opts.rateScale, runLang);
        }),
      );
      if (!opts.stillCurrent()) return null;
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
          mappedDurs.forEach((ms, offset) => {
            predictedDurMsByRow.set(run.startIndex + offset, ms);
          });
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
        // Calibrate neural durations for explicit IPA length (`ˑ`, `̆`, `ːː`) & direct-IPA stress (`ˈ`/`ˌ`)
        runSlice.forEach((item, offset) => {
          const rowIdx = run.startIndex + offset;
          const cal = calibrateNeuralSuprasegmentalDurations(
            item.phonemes,
            item.supraseg,
            predictedPhoneMsByRow.get(rowIdx),
            predictedDurMsByRow.get(rowIdx),
            { applyStress: item.row.language === 'ipa' },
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
  }

  return finalizeCompiledSpeechRows({
    speechRows,
    phoneDurationsList,
    naturalDurationWeightsMs,
    yueSandhiOverrides,
    wholeWordEntryByStartRow,
    predictedDurMsByRow,
    predictedPhoneMsByRow,
    predictedPauseMsByRow,
    mixedProsodyByRun,
    skippedVoqsSymbols: voqsParsed.skippedSymbols,
    missingLexiconItems,
    opts,
  });
}
