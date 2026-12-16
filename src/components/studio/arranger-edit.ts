import {
  DEFAULT_SCORE_NOTATION,
  SAMPLE_RATE_HZ,
  formatPitchInNotation,
  formatSingleNoteInNotation,
  formatSyllableInner,
  msToSamples,
  scoreSyllableSpans,
  stToHz,
  wrapSyllableGroup,
  type Clip,
  type ScoreNotationId,
  type SongTonic,
  type Syllable,
} from '@vocalcut/core';
import {
  japaneseKanjiReadingsFor,
  japaneseReadingsFor,
  koreanReadingsFor,
  loadCantoneseDictionary,
  loadCmu,
  loadHistoricalChineseDictionary,
  loadSiniticDialectDictionary,
  SINITIC_DIALECT_SCHEMES,
  mappingStandards,
  mixedSpeechTokens,
  needsEnglishDictionary,
  parseMandarinParenAnnotation,
  resolveMandarinPinyinOverride,
  reviewText,
  romajiToHiragana,
  startsIpa,
  type CantoneseLexicon,
  type HistoricalChineseLexicon,
  type HistoricalChineseSchemeId,
  type SiniticDialectId,
  type SiniticDialectLexicon,
  type KoreanLexicon,
  type LyricsLanguage,
  type MappingStandard,
  type ReadingRow,
} from '@vocalcut/g2p';
import {
  directiveToBracketLanguageTag,
  findManagedDictionary,
  historicalSchemeFromDictionaryId,
  mandarinStandardFromDictionaryId,
  routedLanguageDictionaryId,
  siniticDialectFromDictionaryId,
  splitTextByDictionaryDirectives,
} from '@/data/dictionary-registry';
import {
  DEFAULT_MANDARIN_STANDARD,
  visibleMandarinStandards,
} from '@/data/pronunciation-dictionaries';
import { planDialect, tokenizeDialect, type SavedDialect } from '@/data/dialect-user-library';
import {
  dictionaryPrefs,
  ensureUserLexiconBookLoaded,
  lookupUserLexiconEntry,
  lookupUserLexiconReading,
  type LexiconLang,
} from '@/data/user-lexicon';
import {
  buildArrangerPersonalMaps,
  isMcpHistoricalBook,
  resolveArrangerDictionary,
  resolveRowLexiconContext,
} from './arranger-dictionaries';
import { ensureCustomOcRuleLexicon } from '@/data/custom-oc-rules';
import { textProsodyEnabled } from '@/data/prosody-model';
import { absolutePianoNotes, isArrangedNote } from '@/components/research/control-pitch';
import { INSTRUMENT_MIDI_RANGE, readArrangerScore, type ScoreMark } from './arranger-score';
import { predictArrangerPhoneDurations, type PredictedPhoneDurations } from './arranger-prosody';
import type { PhoneBoundaryOverrides } from './arranger-phone-timing';

export const mandarinStandards = mappingStandards;
export { visibleMandarinStandards };
export function readingStandard(value?: string): string {
  return resolveArrangerDictionary(value).id;
}

export type ArrangerPhonationMode = 'modal' | 'breathy' | 'voiceless' | 'pressed' | 'falsetto' | 'creaky';

export const ARRANGER_FALSETTO_MIN_HZ = 240;
export const ARRANGER_CREAKY_MAX_HZ = 125;
export const ARRANGER_LARYNX_HEIGHT_RANGE = { min: -1.2, max: 1.2, default: 0 } as const;

export function isArrangerPhonationAllowed(mode: ArrangerPhonationMode, f0Hz?: number): boolean {
  if (mode === 'falsetto') return typeof f0Hz === 'number' && Number.isFinite(f0Hz) && f0Hz >= ARRANGER_FALSETTO_MIN_HZ;
  if (mode === 'creaky') return typeof f0Hz === 'number' && Number.isFinite(f0Hz) && f0Hz > 0 && f0Hz <= ARRANGER_CREAKY_MAX_HZ;
  return true;
}

export function hasCustomArrangerPhonation(row?: Pick<LyricRow, 'phonation' | 'larynxHeightCm'>): boolean {
  if (!row) return false;
  return Boolean(
    (row.phonation && row.phonation !== 'modal')
    || (typeof row.larynxHeightCm === 'number' && Math.abs(row.larynxHeightCm) > 1e-3),
  );
}

export interface LyricRow {
  id: string;
  char: string;
  ipa: string;
  choices: string[];
  tone?: string;
  preferredSmp?: number;
  score: string;
  restBefore: number;
  language?: LexiconLang | 'ipa';
  sourceWord?: string;
  syllableIndex?: number;
  syllableCount?: number;
  instrumental?: boolean;
  breath?: boolean;
  clClosure?: boolean;
  phraseEnd?: boolean;
  marks?: ScoreMark[];
  vibratoCents?: number;
  diminuendo?: number;
  phonation?: ArrangerPhonationMode;
  phonationBlend?: number;
  larynxHeightCm?: number;
  phoneBoundaries?: PhoneBoundaryOverrides;
  /** Natural per-phoneme durations (ms) predicted by Text2Prosody at the given BPM. */
  predictedPhoneMs?: PredictedPhoneDurations;
  /** Optional leading silence gap (ms) reserved inside the note beat after deleting an on-beat onset. */
  leadingSilenceMs?: number;
  /** When true, compile this syllable as pure 0 Pa silence without clearing `ipa` (syllable masking experiments). */
  mutedSilence?: boolean;
  /** Original pre-experiment IPA snapshot captured on first phoneme-batch transform for lossless one-click restore. */
  experimentSourceIpa?: string;
  /** True when a partial-coverage dictionary (e.g. dialect pack) had no entry for this token. */
  unresolved?: boolean;
}

export interface AnalyzeLyricsOptions {
  primaryLang?: LyricsLanguage;
  secondaryLang?: LyricsLanguage | '';
  /** Arranger singing defaults to true (disables Japanese Tokyo high-vowel devoicing). */
  singing?: boolean;
  /** Current score BPM so Text2Prosody predicts natural phoneme durations at the active tempo. */
  bpm?: number;
}

const CL_STOP_ONSET_RE = /^(?:[td]͡[ɕʑszʃʂ]|([pbtdkɡ]))/u;
const CL_FRIC_ONSET_RE = /^([sɕʃʂfɸhç])/u;

/**
 * Resolve SVP/Japanese `cl` (geminate closure / glottal stop) contextually from the following IPA:
 *  - Before a stop/affricate (`p/b/t/d/k/ɡ/t͡s/t͡ɕ/t͡ʃ/tʂ`): unreleased closure (`p̚/t̚/k̚/...`)
 *  - Before a voiceless fricative (`s/ɕ/ʃ/ʂ/f/ɸ/h/ç`): sustained frication hold
 *  - Phrase-final or before vowel/sonorant: glottal stop (`ʔ`)
 */
export function resolveClClosureIpa(nextIpa?: string): { ipa: string; choices: string[] } {
  const clean = (nextIpa ?? '').trim().replace(/^[ˈˌ\[［]+/u, '');
  if (clean) {
    const stopMatch = CL_STOP_ONSET_RE.exec(clean);
    if (stopMatch) {
      const stopBase = stopMatch[1] ?? clean[0];
      const closure = `${stopBase}̚`;
      return { ipa: closure, choices: [closure, 'ʔ'] };
    }
    const fricMatch = CL_FRIC_ONSET_RE.exec(clean);
    if (fricMatch) {
      return { ipa: fricMatch[1], choices: [fricMatch[1], 'ʔ'] };
    }
  }
  return { ipa: 'ʔ', choices: ['ʔ', 't̚', 'p̚', 'k̚'] };
}

export const midiHz = (midi: number) => 440 * (2 ** ((midi - 69) / 12));
const midiForHz = (hz: number) => Math.round(69 + 12 * Math.log2(hz / 440));

export function jianpuKeyLabel(
  midi: number,
  tonic: SongTonic,
  notation: ScoreNotationId = DEFAULT_SCORE_NOTATION,
): string {
  return formatPitchInNotation(midi, tonic, notation);
}

export function quantizeImportedBeats(beats: number): number {
  if (!Number.isFinite(beats) || beats <= 0) return 0.25;
  return Math.max(0.25, Math.round(beats * 4) / 4);
}

function quantizeRestBeats(beats: number): number {
  if (!Number.isFinite(beats) || beats < 0.125) return 0;
  return Math.round(beats * 4) / 4;
}

export function formatRestToken(beats: number, notation: ScoreNotationId = DEFAULT_SCORE_NOTATION): string {
  return formatSingleNoteInNotation(null, 'C3', beats, notation, 0);
}

export const MIN_MIDI = 0;
export const MAX_MIDI = 127;

export interface ArrangerTimeRange { startSmp: number; endSmp: number }

export function noteInRange(note: ArrangerTimeRange, range?: ArrangerTimeRange): boolean {
  return !!range && range.startSmp < range.endSmp && note.startSmp < range.endSmp && note.endSmp > range.startSmp;
}

export function noteTranspositionLimits(notes: readonly { midi: number; instrumental?: boolean }[], eventTrack = false) {
  let min = -Infinity;
  let max = Infinity;
  for (const note of notes) {
    const [low, high] = note.instrumental ? (eventTrack ? [0, 127] : INSTRUMENT_MIDI_RANGE) : [MIN_MIDI, MAX_MIDI];
    min = Math.max(min, low - note.midi);
    max = Math.min(max, high - note.midi);
  }
  return { min, max };
}

export interface TextSpan { start: number; end: number }

/**
 * Map vocal row IDs to exact `《...》` character spans inside the full score text.
 */
export function scoreRowSpans(score: string, vocalRowIds: readonly string[]): Map<string, TextSpan> {
  const groups = scoreSyllableSpans(score);
  const spans = new Map<string, TextSpan>();
  if (groups.length !== vocalRowIds.length) return spans;
  for (let i = 0; i < vocalRowIds.length; i++) {
    spans.set(vocalRowIds[i], groups[i]);
  }
  return spans;
}

export function lyricRowSpans(lyrics: string, rows: readonly LyricRow[]): Map<string, TextSpan> {
  const spans = new Map<string, TextSpan>();
  const folded = lyrics.toLowerCase();
  let cursor = 0;
  for (let index = 0; index < rows.length;) {
    const row = rows[index];
    const token = row.sourceWord || row.char;
    const run = row.sourceWord ? Math.min(rows.length - index, Math.max(1, (row.syllableCount ?? 1) - (row.syllableIndex ?? 0))) : 1;
    const start = token ? folded.indexOf(token.toLowerCase(), cursor) : -1;
    if (start >= 0) {
      const end = start + token.length;
      for (const item of rows.slice(index, index + run)) spans.set(item.id, { start, end });
      cursor = end;
    }
    index += run;
  }
  return spans;
}

export function numberedNote(
  midi: number,
  tonic: SongTonic,
  beats: number,
  dynamic = 0,
  notation: ScoreNotationId = DEFAULT_SCORE_NOTATION,
): string {
  return formatSingleNoteInNotation(midi, tonic, beats, notation, dynamic);
}

type FormattedScoreItem = { midi: number | null; beats: number; dynamic?: number };

export function formatScoreItems(
  items: readonly FormattedScoreItem[],
  tonic: SongTonic,
  notation: ScoreNotationId = DEFAULT_SCORE_NOTATION,
): string {
  return formatSyllableInner(items, tonic, notation);
}

export function editNoteInRow(
  row: LyricRow,
  noteIndex: number,
  tonic: SongTonic,
  bpm: number,
  edit: { midi?: number; beats?: number },
  notation: ScoreNotationId = DEFAULT_SCORE_NOTATION,
): string | null {
  if (edit.midi !== undefined && !(row.instrumental
    ? edit.midi >= INSTRUMENT_MIDI_RANGE[0] && edit.midi <= INSTRUMENT_MIDI_RANGE[1]
    : edit.midi >= MIN_MIDI && edit.midi <= MAX_MIDI)) return null;
  if (edit.beats !== undefined && (!Number.isFinite(edit.beats) || edit.beats <= 0)) return null;
  if (!row.score.trim()) {
    if (edit.midi === undefined) return null;
    const beats = quantizeImportedBeats(row.preferredSmp ? (row.preferredSmp / SAMPLE_RATE_HZ) * (bpm / 60) : 1);
    return numberedNote(edit.midi, tonic, edit.beats ?? beats, 0, notation);
  }
  const parsed = readArrangerScore(row.score, tonic, bpm, false, undefined, Boolean(row.instrumental), notation, true);
  if (!parsed.ok) return null;
  let index = -1;
  const items: FormattedScoreItem[] = parsed.score.notes.map((note) => {
    if (note.midi === null) return { midi: null, beats: note.beats };
    const selected = ++index === noteIndex;
    return {
      midi: selected ? (edit.midi ?? note.midi) : note.midi,
      beats: selected ? (edit.beats ?? note.beats) : note.beats,
      dynamic: note.dynamic,
    };
  });
  return formatScoreItems(items, tonic, notation);
}

export function scoreFromRows(
  rows: readonly LyricRow[],
  finalRest: number,
  notation: ScoreNotationId = DEFAULT_SCORE_NOTATION,
  includeInlineLyrics = false,
): string {
  return [
    ...rows.flatMap((row) => [
      row.restBefore > 0 ? formatRestToken(row.restBefore, notation) : '',
      row.score.trim()
        ? [
          row.marks?.join(' '),
          row.instrumental
            ? row.score.trim()
            : wrapSyllableGroup(row.score.trim(), includeInlineLyrics ? row.char : undefined),
        ].filter(Boolean).join(' ')
        : '',
    ]),
    finalRest > 0 ? formatRestToken(finalRest, notation) : '',
  ].filter(Boolean).join(' ');
}

export function distributeScore(
  source: string,
  tonic: SongTonic,
  bpm: number,
  rows: readonly LyricRow[],
  notation: ScoreNotationId = DEFAULT_SCORE_NOTATION,
) {
  const vocalRows = rows.filter((row) => !row.instrumental);
  const instrumentRows = rows.filter((row) => row.instrumental);
  const parsed = readArrangerScore(source, tonic, bpm, false, vocalRows.length || undefined, !vocalRows.length, notation);
  if (!parsed.ok) return parsed;
  const result: LyricRow[] = [];
  const rowItems: FormattedScoreItem[][] = [];
  let vocalIndex = 0;
  let instrumentIndex = 0;
  let rest = 0;

  let following = parsed.score.notes.length;
  const nextSound = parsed.score.notes.map(() => following);
  for (let i = parsed.score.notes.length - 1; i >= 0; i--) {
    nextSound[i] = following;
    if (parsed.score.notes[i].midi !== null) following = i;
  }

  parsed.score.notes.forEach((note, index) => {
    if (note.midi === null) {
      if (parsed.score.notes[nextSound[index]]?.carry && rowItems.length) {
        rowItems.at(-1)!.push({ midi: null, beats: note.beats });
      } else {
        rest += note.beats;
      }
      return;
    }
    if (!note.carry) {
      const row = note.instrumental
        ? { id: instrumentRows[instrumentIndex++]?.id ?? crypto.randomUUID(), char: '', ipa: '', choices: [], instrumental: true }
        : vocalRows[vocalIndex++];
      if (!row) return;
      result.push({ ...row, score: '', restBefore: rest, marks: note.marks });
      rowItems.push([]);
      rest = 0;
    }
    rowItems.at(-1)!.push({ midi: note.midi, beats: note.beats, dynamic: note.dynamic });
  });

  result.forEach((row, index) => {
    row.score = formatScoreItems(rowItems[index], tonic, notation);
  });
  return { ok: true as const, rows: result, finalRest: rest, inlineLyrics: parsed.inlineLyrics };
}

const sameWord = (text: string) => text.normalize('NFC').toLocaleLowerCase();
const cleanIpa = (text: string) => text.trim().replace(/^\[(.*)\]$/u, '$1');

function analyzeDialectSegment(
  text: string,
  dictionary: SavedDialect,
  overrideBookId?: string,
  hasGenericPersonalFallback = false,
): LyricRow[] {
  const dialectLang: LexiconLang = dictionary.base === 'yue' ? 'yue' : 'zh';
  const bypassPrefGate = Boolean(overrideBookId);
  const chunks = text
    .split(/(\[[^\[\]［］]*\]|［[^\[\]［］]*］|\b(?:br|cl)\b)/iu)
    .filter(Boolean);
  const rows: LyricRow[] = [];

  for (const chunk of chunks) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    if ((trimmed.startsWith('[') && trimmed.endsWith(']')) || (trimmed.startsWith('［') && trimmed.endsWith('］'))) {
      const inner = trimmed.slice(1, -1).trim().replace(/‿$/u, '').trim();
      if (inner) {
        rows.push({
          id: crypto.randomUUID(),
          char: `[${inner}]`,
          ipa: inner,
          choices: [inner],
          score: '',
          restBefore: 0,
          language: 'ipa',
        });
      }
      continue;
    }
    if (/^(?:br|cl)$/iu.test(trimmed)) {
      rows.push({
        id: crypto.randomUUID(),
        char: trimmed.toLowerCase(),
        ipa: '',
        choices: [],
        score: '',
        restBefore: 0,
        language: 'ipa',
      });
      continue;
    }

    const selected = tokenizeDialect(chunk, dictionary.lexicon);
    let idx = 0;
    while (idx < selected.length) {
      if (selected[idx].readings.length > 0) {
        let end = idx + 1;
        while (end < selected.length && selected[end].readings.length > 0) end++;
        const run = selected.slice(idx, end);
        const plan = planDialect(dictionary, run, {});
        plan.forEach((row, rIdx) => {
          const userEntry = lookupUserLexiconEntry(row.word, dialectLang, { standard: dictionary.id }, overrideBookId, bypassPrefGate)
            ?? (hasGenericPersonalFallback
              ? lookupUserLexiconEntry(row.word, dialectLang, {}, overrideBookId, bypassPrefGate)
              : undefined);
          const baseChoices = (run[rIdx]?.readings ?? []).map((choice) => choice.ipa);
          const choices = userEntry
            ? [userEntry.ipaJoined, ...baseChoices.filter((c) => c !== userEntry.ipaJoined)]
            : baseChoices;
          rows.push({
            id: crypto.randomUUID(),
            char: row.word,
            ipa: userEntry?.ipaJoined ?? row.ipa,
            tone: userEntry?.toneLevels ?? row.levels,
            choices,
            preferredSmp: userEntry?.preferredDurationMs
              ? msToSamples(userEntry.preferredDurationMs)
              : Math.round(SAMPLE_RATE_HZ * 0.16 * row.durScale),
            score: '',
            restBefore: 0,
            language: dialectLang,
          });
        });
        idx = end;
        continue;
      }

      const token = selected[idx];
      const userEntry = lookupUserLexiconEntry(token.text, dialectLang, { standard: dictionary.id }, overrideBookId, bypassPrefGate)
        ?? (hasGenericPersonalFallback
          ? lookupUserLexiconEntry(token.text, dialectLang, {}, overrideBookId, bypassPrefGate)
          : undefined);
      if (userEntry) {
        rows.push({
          id: crypto.randomUUID(),
          char: token.text,
          ipa: userEntry.ipaJoined,
          tone: userEntry.toneLevels,
          choices: [userEntry.ipaJoined],
          preferredSmp: userEntry.preferredDurationMs ? msToSamples(userEntry.preferredDurationMs) : undefined,
          score: '',
          restBefore: 0,
          language: dialectLang,
        });
      } else {
        rows.push({
          id: crypto.randomUUID(),
          char: token.text,
          ipa: '',
          choices: [],
          score: '',
          restBefore: 0,
          language: dialectLang,
          unresolved: true,
        });
      }
      idx++;
    }
  }

  return rows;
}

export async function analyzeLyrics(
  text: string,
  standard: string,
  speaker: string,
  useProsody = true,
  langOpts?: AnalyzeLyricsOptions,
): Promise<LyricRow[]> {
  if (!text.trim()) return [];
  const resolvedDict = resolveArrangerDictionary(standard);
  const effectivePrimaryLang: LyricsLanguage | undefined =
    resolvedDict.impliedPrimaryLang && resolvedDict.impliedPrimaryLang !== 'zh' && (!langOpts?.primaryLang || langOpts.primaryLang === 'zh')
      ? resolvedDict.impliedPrimaryLang
      : (langOpts?.primaryLang ?? resolvedDict.impliedPrimaryLang);
  const secondaryLang = langOpts?.secondaryLang || undefined;
  const singing = langOpts?.singing ?? true;
  const dictionary = resolvedDict.dialect;
  const overrideBookId = resolvedDict.personalBook?.id;
  if (overrideBookId) {
    await ensureUserLexiconBookLoaded(overrideBookId);
  }
  const hasGenericPersonalFallback = Boolean(resolvedDict.personalBook && !resolvedDict.personalBook.baseDictionaryId);

  const tokens = mixedSpeechTokens(text);
  const useEnDict = needsEnglishDictionary(tokens);
  const english = useEnDict ? await loadCmu() : new Map<string, string[]>();
  const wantsJaKanji =
    (!Boolean(resolvedDict.siniticDialect || resolvedDict.personalBook?.baseDictionaryId === 'external:sinitic' || resolvedDict.personalBook?.baseDictionaryId === 'external:mcpdict') || text.includes('【')) &&
    (effectivePrimaryLang === 'ja' || secondaryLang === 'ja') &&
    /[一-龯々]/u.test(text);
  const jaKanji = wantsJaKanji ? await japaneseKanjiReadingsFor(text) : undefined;
  const wantsYueDict = (effectivePrimaryLang === 'yue' || secondaryLang === 'yue' || resolvedDict.useFullCantonese) && /\p{Script=Han}/u.test(text);
  let yueLexicon: CantoneseLexicon | undefined;
  if (wantsYueDict) {
    try {
      yueLexicon = await loadCantoneseDictionary();
    } catch {
      /* Fall back to compact built-in Cantonese character map if offline asset is unavailable. */
    }
  }
  const romajiHira = tokens
    .filter((t) => !startsIpa(t) && /\p{Script=Latin}/u.test(t) && !/^(br|cl)$/iu.test(t))
    .map((t) => romajiToHiragana(t))
    .filter((h): h is string => Boolean(h))
    .join(' ');
  const kanjiHira = jaKanji
    ? [...jaKanji.values()].flatMap((segs) => segs.map((s) => s.reading)).filter(Boolean).join(' ')
    : '';
  const useJaMfa = !resolvedDict.jaKanaOnly && (resolvedDict.kind === 'japanese' || routedLanguageDictionaryId('ja') !== 'kana');
  const kana = useJaMfa
    ? await japaneseReadingsFor([text, romajiHira, kanjiHira].filter(Boolean).join(' '))
    : undefined;

  let koLexicon: KoreanLexicon | undefined;
  const wantsKoDict = (effectivePrimaryLang === 'ko' || secondaryLang === 'ko' || resolvedDict.useKoreanMfa || /[\uac00-\ud7a3]/u.test(text))
    && /[\uac00-\ud7a3]/u.test(text);
  if (wantsKoDict) {
    try {
      koLexicon = await koreanReadingsFor(text);
    } catch {
      /* Fall back to rule-based Seoul Korean G2P when offline shard is unavailable. */
    }
  }

  const effectiveStandard: MappingStandard = resolvedDict.mandarinStandard;
  const defaultLtcId = routedLanguageDictionaryId('ltc');
  const defaultLtcManaged = findManagedDictionary(defaultLtcId);
  const directPersonalLtcBook =
    resolvedDict.personalBook?.baseDictionaryId === 'external:ltc' ||
    resolvedDict.personalBook?.baseDictionaryId === 'custom-oc-rules' ||
    resolvedDict.personalBook?.customOcRules
      ? resolvedDict.personalBook
      : undefined;
  const activeCustomLtcBook = directPersonalLtcBook?.customOcRules
    ? directPersonalLtcBook
    : (!resolvedDict.personalBook && defaultLtcManaged?.kind === 'personal' && defaultLtcManaged.book?.customOcRules
        ? defaultLtcManaged.book
        : undefined);
  const activeIsMcpHistorical = isMcpHistoricalBook(resolvedDict.personalBook);
  const activeIsExternalLtc =
    directPersonalLtcBook?.baseDictionaryId === 'external:ltc' ||
    activeIsMcpHistorical ||
    (!resolvedDict.personalBook &&
      defaultLtcManaged?.kind === 'personal' &&
      defaultLtcManaged.book?.baseDictionaryId === 'external:ltc');
  const activeLtcScheme =
    activeCustomLtcBook || activeIsExternalLtc
      ? null
      : (resolvedDict.historicalScheme ??
        ((effectivePrimaryLang === 'ltc' || secondaryLang === 'ltc')
          ? (historicalSchemeFromDictionaryId(defaultLtcId) ?? 'unt')
          : null));
  let baseLtcLexicon: HistoricalChineseLexicon | undefined;
  if (activeCustomLtcBook?.customOcRules && /\p{Script=Han}/u.test(text)) {
    baseLtcLexicon = await ensureCustomOcRuleLexicon(activeCustomLtcBook.id, activeCustomLtcBook.customOcRules);
  } else if (activeLtcScheme && /\p{Script=Han}/u.test(text)) {
    try {
      baseLtcLexicon = await loadHistoricalChineseDictionary(activeLtcScheme);
    } catch {
      /* Graceful fallback if historical asset unavailable. */
    }
  }
  const baseLtcStd = activeLtcScheme
    ? `builtin:ltc-${activeLtcScheme}`
    : (activeCustomLtcBook?.id ?? defaultLtcId);
  const activeIsExternalSinitic =
    resolvedDict.personalBook?.baseDictionaryId === 'external:sinitic' ||
    (resolvedDict.personalBook?.baseDictionaryId === 'external:mcpdict' && !activeIsMcpHistorical);
  const activeSiniticId = activeIsExternalSinitic ? null : (resolvedDict.siniticDialect ?? null);
  const isCatalogOnlySinitic = (id: SiniticDialectId | null | undefined): boolean =>
    Boolean(id && SINITIC_DIALECT_SCHEMES.find((s) => s.id === id)?.catalogOnly);
  let baseSiniticLexicon: SiniticDialectLexicon | undefined;
  if (activeSiniticId && !isCatalogOnlySinitic(activeSiniticId) && /\p{Script=Han}/u.test(text)) {
    try {
      baseSiniticLexicon = await loadSiniticDialectDictionary(activeSiniticId);
    } catch {
      /* Graceful fallback if dialect shard unavailable. */
    }
  }
  const baseSiniticStd = activeSiniticId ? `builtin:dia-${activeSiniticId}` : undefined;

  const applyDurationPrediction = async (rows: LyricRow[]): Promise<LyricRow[]> => {
    if (!useProsody || !textProsodyEnabled.value) return rows;
    const patches = await predictArrangerPhoneDurations(rows, text, speaker, {
      bpm: langOpts?.bpm,
      primaryLang: effectivePrimaryLang,
    });
    if (!patches.size) return rows;
    return rows.map((row, idx) => {
      const patch = patches.get(idx);
      if (!patch) return row;
      return {
        ...row,
        tone: row.tone ?? patch.tone,
        preferredSmp: row.preferredSmp ?? patch.preferredSmp,
        predictedPhoneMs: patch.predictedPhoneMs,
      };
    });
  };

  const directiveSplit = splitTextByDictionaryDirectives(text);
  if (directiveSplit.hasDirective) {
    const mergedRows: LyricRow[] = [];
    const loadedLtc = new Map<HistoricalChineseSchemeId, HistoricalChineseLexicon>();
    const loadedSinitic = new Map<SiniticDialectId, SiniticDialectLexicon>();
    if (activeLtcScheme && baseLtcLexicon) {
      loadedLtc.set(activeLtcScheme, baseLtcLexicon);
    }
    if (activeSiniticId && baseSiniticLexicon) {
      loadedSinitic.set(activeSiniticId, baseSiniticLexicon);
    }
    for (const seg of directiveSplit.segments) {
      if (!seg.text.trim()) continue;
      const dir = seg.directive;
      const segBracketLang = directiveToBracketLanguageTag(dir);
      const managedDict = findManagedDictionary(dir?.dictionaryId);
      const segIsMcpHistorical =
        managedDict?.kind === 'personal' && isMcpHistoricalBook(managedDict.book);
      if (managedDict?.dialect && dir?.routedLang !== 'yue') {
        const dialectRows = analyzeDialectSegment(seg.text, managedDict.dialect, overrideBookId, hasGenericPersonalFallback);
        mergedRows.push(...dialectRows);
        continue;
      }
      if (!dir && dictionary && (!effectivePrimaryLang || effectivePrimaryLang === 'zh' || (dictionary.base === 'yue' && effectivePrimaryLang === 'yue'))) {
        const dialectRows = analyzeDialectSegment(seg.text, dictionary, overrideBookId, hasGenericPersonalFallback);
        mergedRows.push(...dialectRows);
        continue;
      }

      const segZhStd = mandarinStandardFromDictionaryId(dir?.dictionaryId)
        ?? mandarinStandardFromDictionaryId(managedDict?.book?.baseDictionaryId)
        ?? effectiveStandard;
      const segCustomLtcBook =
        managedDict?.kind === 'personal' && managedDict.book?.customOcRules
          ? managedDict.book
          : (!dir ? activeCustomLtcBook : undefined);
      const segIsExternalLtc =
        (managedDict?.kind === 'personal' && managedDict.book?.baseDictionaryId === 'external:ltc') ||
        segIsMcpHistorical ||
        (!dir && activeIsExternalLtc);
      const segLtcScheme =
        segCustomLtcBook || segIsExternalLtc
          ? null
          : (historicalSchemeFromDictionaryId(dir?.dictionaryId) ??
            ((dir?.routedLang === 'ltc' || segBracketLang === 'ltc')
              ? (activeCustomLtcBook || activeIsExternalLtc ? null : (historicalSchemeFromDictionaryId(defaultLtcId) ?? 'unt'))
              : (!dir ? activeLtcScheme : null)));
      let segLtcLex: HistoricalChineseLexicon | undefined;
      if (segCustomLtcBook?.customOcRules) {
        segLtcLex = await ensureCustomOcRuleLexicon(segCustomLtcBook.id, segCustomLtcBook.customOcRules);
      } else if ((dir?.routedLang === 'ltc' || segBracketLang === 'ltc') && activeCustomLtcBook?.customOcRules && !segIsExternalLtc && !segLtcScheme) {
        segLtcLex = await ensureCustomOcRuleLexicon(activeCustomLtcBook.id, activeCustomLtcBook.customOcRules);
      } else if (segLtcScheme) {
        segLtcLex = loadedLtc.get(segLtcScheme);
        if (!segLtcLex) {
          try {
            segLtcLex = await loadHistoricalChineseDictionary(segLtcScheme);
            loadedLtc.set(segLtcScheme, segLtcLex);
          } catch {
            /* Graceful fallback if historical asset unavailable. */
          }
        }
      }
      const segLtcStd = segLtcScheme ? `builtin:ltc-${segLtcScheme}` : baseLtcStd;
      let segYueLex = yueLexicon;
      if (!segYueLex && (dir?.routedLang === 'yue' || segBracketLang === 'yue' || dir?.dictionaryId === 'builtin:yue-full')) {
        try {
          segYueLex = await loadCantoneseDictionary();
        } catch {
          /* Ignore optional Cantonese offline load error. */
        }
      }
      const personalBookId = managedDict?.kind === 'personal' ? managedDict.id : overrideBookId;
      if (personalBookId) {
        await ensureUserLexiconBookLoaded(personalBookId);
      }
      const segIsExternalSinitic =
        (managedDict?.kind === 'personal' &&
          (managedDict.book?.baseDictionaryId === 'external:sinitic' ||
            (managedDict.book?.baseDictionaryId === 'external:mcpdict' && !segIsMcpHistorical))) ||
        (!dir && activeIsExternalSinitic);
      const segSiniticId = segIsExternalSinitic
        ? null
        : (siniticDialectFromDictionaryId(dir?.dictionaryId) ??
          siniticDialectFromDictionaryId(managedDict?.book?.baseDictionaryId) ??
          (!dir ? activeSiniticId : null));
      let segSiniticLex: SiniticDialectLexicon | undefined;
      if (segSiniticId && !isCatalogOnlySinitic(segSiniticId)) {
        segSiniticLex = loadedSinitic.get(segSiniticId);
        if (!segSiniticLex) {
          try {
            segSiniticLex = await loadSiniticDialectDictionary(segSiniticId);
            loadedSinitic.set(segSiniticId, segSiniticLex);
          } catch {
            /* Graceful fallback if dialect shard unavailable. */
          }
        }
      }
      const segSiniticStd = segSiniticId ? `builtin:dia-${segSiniticId}` : (!dir ? baseSiniticStd : undefined);
      const segPersonalByLang = buildArrangerPersonalMaps(segZhStd, segLtcStd, personalBookId, segSiniticStd);
      const segKana = managedDict?.kind === 'kana' ? undefined : kana;
      const segRows = reviewText(seg.text, segZhStd, english, new Map(), segKana, {
        singing,
        primaryLang: effectivePrimaryLang,
        secondaryLang,
        initialLanguageTag: segBracketLang ?? (segIsExternalSinitic && !dir ? 'ipa' : undefined),
        jaKanji,
        yueLexicon: segYueLex,
        ltcLexicon: segLtcLex,
        siniticLexicon: segSiniticLex,
        koLexicon,
        personalByLang: segPersonalByLang,
      });
      for (const r of segRows) {
        const rowStd = r.language === 'ltc' ? segLtcStd : (r.language === 'ipa' && segSiniticStd ? segSiniticStd : segZhStd);
        mergedRows.push(fromReading(r, rowStd, personalBookId, Boolean(personalBookId), hasGenericPersonalFallback));
      }
    }
    return await applyDurationPrediction(finalizeControlRows(mergedRows));
  }

  if (dictionary && (!effectivePrimaryLang || effectivePrimaryLang === 'zh' || (dictionary.base === 'yue' && effectivePrimaryLang === 'yue'))) {
    const dialectRows = analyzeDialectSegment(text, dictionary, overrideBookId, hasGenericPersonalFallback);
    if (dialectRows.length > 0) {
      return finalizeControlRows(dialectRows);
    }
  }

  const personalByLang = buildArrangerPersonalMaps(effectiveStandard, baseLtcStd, overrideBookId, baseSiniticStd);
  const readings = reviewText(text, effectiveStandard, english, new Map(), kana, {
    singing,
    primaryLang: effectivePrimaryLang,
    secondaryLang,
    initialLanguageTag: activeIsExternalSinitic ? 'ipa' : undefined,
    jaKanji,
    yueLexicon,
    ltcLexicon: baseLtcLexicon,
    siniticLexicon: baseSiniticLexicon,
    koLexicon,
    personalByLang,
  });

  const result = finalizeControlRows(
    readings.map((row) =>
      fromReading(
        row,
        row.language === 'ltc' ? baseLtcStd : (row.language === 'ipa' && baseSiniticStd ? baseSiniticStd : effectiveStandard),
        overrideBookId,
        Boolean(overrideBookId),
        hasGenericPersonalFallback,
      ),
    ),
  );
  return await applyDurationPrediction(result);
}

/**
 * Apply explicit 0-based Mandarin pinyin/tone overrides (e.g. `{ 19: 'zhang3' }` for 「初长成」)
 * onto analyzed `LyricRow[]` while keeping each row's displayed Hanzi `char` intact.
 */
export function applyMandarinReadingOverrides(
  rows: LyricRow[],
  overrides: Readonly<Record<number, string>> | undefined,
  standard: string,
): LyricRow[] {
  if (!overrides) return rows;
  const keys = Object.keys(overrides);
  if (!keys.length) return rows;
  const effectiveStandard: MappingStandard = mappingStandards.some((s) => s === standard)
    ? (standard as MappingStandard)
    : mappingStandards.some((s) => s === dictionaryPrefs.value.zhStandard)
      ? (dictionaryPrefs.value.zhStandard as MappingStandard)
      : 'UntPhesoca宽';

  return rows.map((row, idx) => {
    const rawOverride = overrides[idx];
    if (!rawOverride || row.instrumental || row.breath || row.clClosure) return row;
    const parsed = parseMandarinParenAnnotation(rawOverride);
    if (!parsed) return row;
    const resolved = resolveMandarinPinyinOverride(row.char, parsed, effectiveStandard);
    if (!resolved) return row;
    const choices = [
      resolved.primary,
      ...resolved.choices.filter((c) => c !== resolved.primary),
      ...row.choices.filter((c) => c !== resolved.primary && !resolved.choices.includes(c)),
    ];
    return {
      ...row,
      ipa: resolved.primary,
      choices,
      predictedPhoneMs: row.predictedPhoneMs?.ipa === resolved.primary ? row.predictedPhoneMs : undefined,
    };
  });
}

/** Recognize standalone singing control tokens (`br` breath, `cl` closure/glottal stop) across all languages. */
function finalizeControlRows(rows: LyricRow[]): LyricRow[] {
  const out = rows.map((row) => {
    const clean = row.char.trim();
    if (/^br$/iu.test(clean)) {
      return {
        ...row,
        char: 'br',
        ipa: 'h',
        choices: ['h'],
        language: 'ipa' as const,
        breath: true,
        clClosure: undefined,
      };
    }
    if (/^cl$/iu.test(clean)) {
      return {
        ...row,
        char: 'cl',
        ipa: 'ʔ',
        choices: ['ʔ', 't̚', 'p̚', 'k̚'],
        language: 'ipa' as const,
        clClosure: true,
        breath: undefined,
      };
    }
    return row;
  });
  for (let i = 0; i < out.length; i++) {
    if (out[i].clClosure) {
      const resolved = resolveClClosureIpa(out[i + 1]?.ipa);
      out[i].ipa = resolved.ipa;
      out[i].choices = resolved.choices;
    }
  }
  return out;
}

function fromReading(
  row: ReadingRow,
  standard: string,
  bookId?: string,
  bypassPrefGate = false,
  hasGenericPersonalFallback = false,
): LyricRow {
  const ctx = bookId ? { bookId, bypassPrefGate } : resolveRowLexiconContext({ language: row.language }, standard);
  const userEntry = lookupUserLexiconReading(row, standard, ctx.bookId, ctx.bypassPrefGate)
    ?? (hasGenericPersonalFallback && ctx.bookId
      ? lookupUserLexiconReading(row, undefined, ctx.bookId, ctx.bypassPrefGate)
      : undefined);
  const ipa = userEntry?.ipaJoined || row.ipa;
  const choices = userEntry
    ? [...new Set([userEntry.ipaJoined, ...(userEntry.altIpas ?? []), ...row.choices])]
    : row.choices;
  const unresolved = Boolean(row.missingInLexicon && !ipa);
  return {
    id: crypto.randomUUID(),
    char: row.word,
    ipa,
    choices,
    tone: userEntry?.toneLevels,
    preferredSmp: userEntry?.preferredDurationMs ? msToSamples(userEntry.preferredDurationMs) : undefined,
    score: '',
    restBefore: 0,
    language: row.language,
    ...(unresolved ? { unresolved: true } : {}),
    sourceWord: row.sourceWord,
    syllableIndex: row.syllableIndex,
    syllableCount: row.syllableCount,
    phraseEnd: row.phraseEnd,
  };
}

export interface MergeLyricsOptions {
  /** When true (e.g. dictionary, personal-lexicon pref, or track language changed), replace unchanged rows' IPA & choices with the freshly analyzed readings while preserving melody/expression fields. */
  refreshIpa?: boolean;
  /** When refreshIpa is true and the new reading has no explicit tone (e.g. fast Mandarin standard switch without prosody), retain previous tone only if language did not change. */
  keepToneWhenMissing?: boolean;
}

function combineMergedRow(
  old: LyricRow,
  current: LyricRow,
  options?: MergeLyricsOptions,
): LyricRow {
  const refreshIpa = Boolean(options?.refreshIpa);
  const nextIpa = refreshIpa ? (current.unresolved ? '' : (current.ipa || old.ipa)) : (old.ipa || current.ipa);
  const ipaChanged = nextIpa !== old.ipa;
  const sameLang = !old.language || !current.language || old.language === current.language;
  const nextTone = refreshIpa
    ? (current.tone !== undefined
        ? current.tone
        : (options?.keepToneWhenMissing && sameLang ? old.tone : undefined))
    : (old.tone ?? current.tone);
  const nextChoices = refreshIpa
    ? (current.choices.length ? [...current.choices] : (nextIpa ? [nextIpa] : []))
    : [...new Set([...old.choices, ...current.choices])];
  const nextPredictedPhoneMs =
    current.predictedPhoneMs?.ipa === nextIpa
      ? current.predictedPhoneMs
      : old.predictedPhoneMs?.ipa === nextIpa
        ? old.predictedPhoneMs
        : undefined;
  const nextPreferredSmp = refreshIpa
    ? (current.preferredSmp ?? (ipaChanged ? undefined : old.preferredSmp))
    : (old.preferredSmp ?? current.preferredSmp);

  if (refreshIpa) {
    return {
      ...current,
      id: old.id,
      score: old.score,
      restBefore: old.restBefore,
      vibratoCents: old.vibratoCents,
      diminuendo: old.diminuendo,
      phonation: old.phonation,
      phonationBlend: old.phonationBlend,
      larynxHeightCm: old.larynxHeightCm,
      marks: old.marks,
      ipa: nextIpa,
      choices: nextChoices,
      tone: nextTone,
      unresolved: nextIpa ? undefined : (current.unresolved ? true : undefined),
      phoneBoundaries: ipaChanged ? undefined : old.phoneBoundaries,
      predictedPhoneMs: nextPredictedPhoneMs,
      preferredSmp: nextPreferredSmp,
    };
  }

  return {
    ...current,
    ...old,
    char: current.char,
    ipa: nextIpa,
    unresolved: nextIpa ? undefined : (current.unresolved || old.unresolved || undefined),
    phraseEnd: current.phraseEnd,
    sourceWord: current.sourceWord,
    syllableIndex: current.syllableIndex,
    syllableCount: current.syllableCount,
    predictedPhoneMs: nextPredictedPhoneMs,
    preferredSmp: nextPreferredSmp,
    tone: nextTone,
    choices: nextChoices,
  };
}

/** Keep edits associated with words across insertions and deletions, including repeated words. */
export function mergeLyrics(
  previous: LyricRow[],
  next: LyricRow[],
  options?: MergeLyricsOptions,
) {
  const oldWords = previous.map((row) => sameWord(row.char));
  const newWords = next.map((row) => sameWord(row.char));
  const columns = next.length + 1;
  const length = new Uint16Array((previous.length + 1) * columns);
  for (let i = previous.length - 1; i >= 0; i--) {
    for (let j = next.length - 1; j >= 0; j--) {
      length[i * columns + j] = oldWords[i] === newWords[j] ? 1 + length[(i + 1) * columns + j + 1]
        : Math.max(length[(i + 1) * columns + j], length[i * columns + j + 1]);
    }
  }
  const result = [...next];
  let i = 0, j = 0;
  while (i < previous.length && j < next.length) {
    if (oldWords[i] === newWords[j]) {
      result[j] = combineMergedRow(previous[i++], result[j], options);
      j++;
    } else if (length[(i + 1) * columns + j] >= length[i * columns + j + 1]) i++;
    else j++;
  }
  return result;
}

/** Rebind lyric readings onto existing rows (order-preserving when syllable count matches, LCS otherwise). */
export function rebindLyrics(
  previous: LyricRow[],
  next: LyricRow[],
  options?: MergeLyricsOptions,
): LyricRow[] {
  if (previous.length > 0 && previous.length === next.length) {
    return next.map((nextRow, idx) => {
      const prevRow = previous[idx];
      const unchanged = sameWord(prevRow.char) === sameWord(nextRow.char);
      if (unchanged) {
        return combineMergedRow(prevRow, nextRow, options);
      }
      return {
        ...nextRow,
        id: prevRow.id,
        score: prevRow.score,
        restBefore: prevRow.restBefore,
        vibratoCents: prevRow.vibratoCents,
        diminuendo: prevRow.diminuendo,
        phonation: prevRow.phonation,
        phonationBlend: prevRow.phonationBlend,
        larynxHeightCm: prevRow.larynxHeightCm,
        marks: prevRow.marks,
        phoneBoundaries: undefined,
      };
    });
  }
  return mergeLyrics(previous, next, options);
}

const SILENCE_PHONE_TOKENS = new Set(['sil', 'sp', 'pau', '<sil>', '<eps>']);

function sourceRow(syllable: Syllable): LyricRow {
  const cleanPhones = syllable.ipa.filter((token) => {
    const trimmed = token.trim();
    return Boolean(trimmed) && !SILENCE_PHONE_TOKENS.has(trimmed.toLowerCase());
  });
  const isSilenceOnly =
    cleanPhones.length === 0
    && syllable.ipa.some((token) => SILENCE_PHONE_TOKENS.has(token.trim().toLowerCase()));
  return {
    id: syllable.id,
    char: syllable.text,
    ipa: cleanPhones.join(''),
    choices: syllable.reading_candidates?.map(cleanIpa) ?? [],
    tone: syllable.tone_levels,
    preferredSmp: syllable.end_smp - syllable.start_smp,
    score: '',
    restBefore: 0,
    ...(isSilenceOnly ? { mutedSilence: true } : {}),
  };
}

export function sourceArrangement(
  clip: Clip | undefined,
  tonic: SongTonic,
  bpm: number,
  referenceHz: number,
  pitchAt: (sample: number) => number | undefined,
  notation: ScoreNotationId = DEFAULT_SCORE_NOTATION,
) {
  const syllables = clip?.syllable_order.map((id) => clip.syllables[id]).filter(Boolean) ?? [];
  const rows = syllables.map(sourceRow);
  const source = clip?.source;
  const effectiveNotation = source?.score_notation ?? notation;
  const hasPianoOverrides = absolutePianoNotes(syllables, referenceHz).length > 0;
  if (source?.score && (rows.length || source.transcription === 'jianpu-arranger') && !hasPianoOverrides) {
    const data = distributeScore(source.score, tonic, bpm, rows, effectiveNotation);
    if (data.ok) {
      const phraseEnds = reviewText(source.lyrics ?? '', 'UntPhesoca宽', new Map(), new Map()).map((row) => row.phraseEnd);
      const vocal = data.rows.filter((row) => !row.instrumental);
      if (vocal.length === phraseEnds.length) vocal.forEach((row, index) => { row.phraseEnd = phraseEnds[index]; });
      return { rows: data.rows, finalRest: data.finalRest };
    }
  }
  const samplesPerBeat = (SAMPLE_RATE_HZ * 60) / bpm;
  let cursor = clip?.start_smp ?? 0;
  for (const [index, syllable] of syllables.entries()) {
    const row = rows[index];
    const fixed = absolutePianoNotes([syllable], referenceHz);
    const arranged = syllable.targets.filter(isArrangedNote);
    const pitchSpans = arranged.length
      ? arranged.map((target) => {
        const time = Math.round((target.start_smp + target.end_smp) / 2);
        return {
          startSmp: target.start_smp,
          endSmp: target.end_smp,
          hz: fixed.find((note) => note.startSmp <= time && time < note.endSmp)?.hz
            ?? stToHz(target.candidates.score!.b_end_st, referenceHz),
        };
      })
      : fixed.length
        ? fixed
        : [{
          startSmp: syllable.start_smp,
          endSmp: syllable.end_smp,
          hz: pitchAt(Math.round((syllable.start_smp + syllable.end_smp) / 2))
            ?? (syllable.targets[0]?.candidates.default
              ? stToHz(syllable.targets[0].candidates.default.b_end_st, referenceHz)
              : 0),
        }];
    const items: FormattedScoreItem[] = [];
    let end = pitchSpans[0].startSmp;
    row.restBefore = quantizeRestBeats(Math.max(0, end - cursor) / samplesPerBeat);
    for (const span of pitchSpans) {
      const midi = midiForHz(span.hz);
      if (!Number.isFinite(midi) || midi < MIN_MIDI || midi > MAX_MIDI) continue;
      const gapBeats = quantizeRestBeats((span.startSmp - end) / samplesPerBeat);
      if (gapBeats >= 0.25) items.push({ midi: null, beats: gapBeats });
      items.push({ midi, beats: quantizeImportedBeats((span.endSmp - span.startSmp) / samplesPerBeat) });
      end = span.endSmp;
    }
    row.score = formatScoreItems(items, tonic, effectiveNotation);
    cursor = Math.max(cursor, items.length ? end : syllable.end_smp);
  }
  return { rows, finalRest: quantizeRestBeats(Math.max(0, (clip?.end_smp ?? cursor) - cursor) / samplesPerBeat) };
}

// Preserve syllable timing and existing multi-note boundaries when transferring the annotation F0 track.
export function arrangementFromPitch(
  clip: Clip,
  tonic: SongTonic,
  bpm: number,
  referenceHz: number,
  points: readonly { t_smp: number; f0_hz: number }[],
  notation: ScoreNotationId = DEFAULT_SCORE_NOTATION,
) {
  const samplesPerBeat = (SAMPLE_RATE_HZ * 60) / bpm;
  let point = 0, cursor = clip.start_smp;
  const rows = clip.syllable_order.map((id) => {
    const syl = clip.syllables[id];
    const row = sourceRow(syl);
    const arranged = syl.targets.filter(isArrangedNote);
    const piano = absolutePianoNotes([syl], referenceHz);
    const breaks = [...new Set([
      syl.start_smp,
      syl.end_smp,
      ...arranged.flatMap((t) => [t.start_smp, t.end_smp]),
      ...piano.flatMap((t) => [t.startSmp, t.endSmp]),
    ])].filter((t) => t >= syl.start_smp && t <= syl.end_smp).sort((a, b) => a - b);
    row.restBefore = quantizeRestBeats(Math.max(0, syl.start_smp - cursor) / samplesPerBeat);
    cursor = syl.end_smp;
    const notes: FormattedScoreItem[] = [];
    let voiced = false;
    for (let i = 1; i < breaks.length; i++) {
      const from = breaks[i - 1], to = breaks[i], hz: number[] = [];
      while (point < points.length && points[point].t_smp < to) {
        if (points[point].t_smp >= from) hz.push(points[point].f0_hz);
        point++;
      }
      hz.sort((a, b) => a - b);
      const beats = quantizeImportedBeats((to - from) / samplesPerBeat);
      if (!hz.length) { notes.push({ midi: null, beats }); continue; }
      voiced = true;
      const center = Math.floor(hz.length / 2);
      const median = hz.length % 2 ? hz[center] : Math.sqrt(hz[center - 1] * hz[center]);
      const midi = midiForHz(median);
      const closest = Math.max(MIN_MIDI, Math.min(MAX_MIDI, midi));
      notes.push({ midi: closest, beats });
    }
    if (voiced) row.score = formatScoreItems(notes, tonic, notation);
    return row;
  });
  return { rows, finalRest: quantizeRestBeats(Math.max(0, clip.end_smp - cursor) / samplesPerBeat) };
}
