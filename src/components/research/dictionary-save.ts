import type { Clip, Syllable, VcProject } from '@vocalcut/core';
import {
  saveDialect,
  savedDialects,
  type DialectLexiconEntry,
  type SavedDialect,
} from '@/data/dialect-user-library';
import {
  findManagedDictionary,
  resolveDialectProfileById,
} from '@/data/dictionary-registry';
import type { SavedEntryProsody } from '@/data/lexicon-prosody';
import { dialectDraftKey } from '@/data/pronunciation-dictionaries';
import {
  activeUserLexiconBook,
  detectWordLanguage,
  makeUserLexiconEntry,
  userLexiconBooks,
  writeUserLexiconEntries,
  type LexiconLang,
  type UserLexiconEntry,
} from '@/data/user-lexicon';
import type { DictionaryEntryEditTarget } from '@/data/workspace-transfer';
import {
  buildEntryIpaFromClip,
  buildSyllableIpaDisplay,
  captureEntryProsodyState,
  captureSyllableProsodyState,
} from './dictionary-synthesis';
import { t } from '@/i18n';

export interface SaveToDictionaryResult {
  ok: boolean;
  error?: string;
  targetName?: string;
  targetId?: string;
  createdDialectCopy?: SavedDialect;
  savedWord?: string;
  savedIpa?: string;
  savedRowId?: string;
  savedEntry?: UserLexiconEntry;
  savedDialectEntry?: DialectLexiconEntry;
}

function uniqueDialectCopyName(baseName: string): string {
  const existing = new Set(savedDialects.value.map((d) => d.name));
  const suffix = t('research.dict.save.copySuffix');
  let name = `${baseName}${suffix}`;
  for (let i = 2; existing.has(name); i++) {
    name = `${baseName}${suffix} ${i}`;
  }
  return name;
}

function resolveWritableDialect(targetDictId: string): { profile: SavedDialect; isNewCopy: boolean } | null {
  const existingSaved = savedDialects.value.find((item) => item.id === targetDictId);
  if (existingSaved) return { profile: existingSaved, isNewCopy: false };
  const builtIn = resolveDialectProfileById(targetDictId);
  if (!builtIn) return null;
  return {
    profile: {
      ...JSON.parse(JSON.stringify(builtIn)),
      name: uniqueDialectCopyName(builtIn.name),
    },
    isNewCopy: true,
  };
}

function resolveWritablePersonalBookId(targetDictId: string): string {
  const found = userLexiconBooks.value.find((book) => book.id === targetDictId);
  return found ? found.id : activeUserLexiconBook.value.id;
}

function cleanEntryWord(raw: string, clip: Clip): string {
  const cleaned = raw
    .replace(/【[^【】]{1,24}】/gu, '')
    .replace(/\{[^}]*\}/gu, '')
    .trim();
  if (cleaned) return cleaned;
  const fromSyls = clip.syllable_order
    .map((id) => clip.syllables[id]?.text.trim() ?? '')
    .filter(Boolean);
  if (!fromSyls.length) return '';
  const allCompact = fromSyls.every((t) => /^(?:\p{Script=Han}|[\uac00-\ud7a3])+$/u.test(t));
  if (allCompact) return fromSyls.join('');
  return fromSyls.join(' ').replace(/-\s+/gu, '');
}

/**
 * Save the entire current synthesis timeline (all syllables, F0 contour, durations, pauses,
 * segment ratios, vocal-tract poses, pressure, and VoQS phonation) into a dictionary entry.
 */
export function saveCurrentEntryToDictionary(params: {
  project: VcProject;
  clip: Clip;
  speaker: string;
  poseSetId: string;
  targetDictId: string;
  word: string;
  tone?: string;
  note?: string;
  standard?: string;
  language?: LexiconLang;
  activeTarget?: DictionaryEntryEditTarget | null;
}): SaveToDictionaryResult {
  const { project, clip, speaker, poseSetId, targetDictId, activeTarget } = params;
  const word = cleanEntryWord(params.word, clip);
  if (!word) return { ok: false, error: t('research.dict.save.errNoWord') };

  const dictInfo = findManagedDictionary(targetDictId);
  const isDialectTarget = dictInfo?.kind === 'dialect' || dictInfo?.kind === 'preset';
  const lang: LexiconLang = params.language ?? activeTarget?.language ?? detectWordLanguage(word);
  const rawProsody = captureEntryProsodyState(project, clip, speaker, poseSetId, lang);
  if (!rawProsody || !rawProsody.syllables.length) {
    return { ok: false, error: t('research.dict.save.errNoSyllables') };
  }
  const appliedScale = activeTarget?.appliedRateScale;
  const shouldUnscale =
    typeof appliedScale === 'number' &&
    Number.isFinite(appliedScale) &&
    appliedScale > 0 &&
    Math.abs(appliedScale - 1) > 1e-4;
  const prosody: SavedEntryProsody = shouldUnscale
    ? (() => {
        const syllables = rawProsody.syllables.map((s) => ({
          ...s,
          durationMs: Math.max(55, Math.round(s.durationMs / appliedScale)),
          pauseAfterMs: Math.max(0, Math.round((s.pauseAfterMs ?? 0) / appliedScale)),
        }));
        const totalDurationMs = Math.max(
          55,
          syllables.reduce((acc, s, idx) => acc + s.durationMs + (idx < syllables.length - 1 ? (s.pauseAfterMs ?? 0) : 0), 0),
        );
        return {
          ...rawProsody,
          totalDurationMs,
          syllables,
        };
      })()
    : rawProsody;

  const sep = !isDialectTarget && lang === 'en' ? '.' : ' ';
  const entryIpa = buildEntryIpaFromClip(clip, sep);
  if (!entryIpa) return { ok: false, error: t('research.dict.save.errNoIpa') };

  if (isDialectTarget) {
    const resolved = resolveWritableDialect(targetDictId);
    if (!resolved) return { ok: false, error: t('research.dict.save.errNoDialect') };
    const { profile, isNewCopy } = resolved;
    const rows = [...profile.lexicon];
    const nextRow: DialectLexiconEntry = {
      text: word,
      ipa: `[${entryIpa}]`,
      note: params.note ?? activeTarget?.note ?? '',
      ...(params.tone?.trim()
        ? { tone: params.tone.trim() }
        : activeTarget?.tone
          ? { tone: activeTarget.tone }
          : {}),
      prosody,
    };

    let targetIdx = -1;
    if (
      activeTarget &&
      (activeTarget.sourceId === targetDictId || (isNewCopy && activeTarget.sourceId === profile.base))
    ) {
      const idxNum = Number(activeTarget.rowId);
      if (Number.isInteger(idxNum) && idxNum >= 0 && idxNum < rows.length && rows[idxNum]?.text === word) {
        targetIdx = idxNum;
      }
    }
    if (targetIdx < 0) {
      targetIdx = rows.findIndex((r) => r.text.trim() === word);
    }
    if (targetIdx >= 0) {
      rows[targetIdx] = {
        ...rows[targetIdx],
        ...nextRow,
        note: nextRow.note || rows[targetIdx].note,
      };
    } else {
      rows.push(nextRow);
      targetIdx = rows.length - 1;
    }

    try {
      const saved = saveDialect({ ...profile, lexicon: rows }, isNewCopy ? undefined : profile.id);
      try { localStorage.removeItem(dialectDraftKey(saved.id)); } catch { /* ignore */ }
      return {
        ok: true,
        targetName: saved.name,
        targetId: saved.id,
        ...(isNewCopy ? { createdDialectCopy: saved } : {}),
        savedWord: word,
        savedIpa: entryIpa,
        savedRowId: String(targetIdx),
        savedDialectEntry: rows[targetIdx],
      };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : t('research.dict.save.errWriteDialect') };
    }
  }

  // Personal dictionary (or built-in dictionary -> writes into selected personal book).
  const bookId = resolveWritablePersonalBookId(targetDictId);
  const book = userLexiconBooks.value.find((item) => item.id === bookId) ?? activeUserLexiconBook.value;
  const singleSyl = prosody.syllables.length === 1 ? prosody.syllables[0] : undefined;
  const allPhones = singleSyl ? singleSyl.ipaPhones : prosody.syllables.flatMap((s) => s.ipaPhones);
  const preservedStandard =
    (lang === 'zh' || lang === 'ltc')
      ? activeTarget?.entry && activeTarget.sourceId === book.id && activeTarget.word === word
        ? activeTarget.entry.standard
        : params.standard
      : undefined;
  const entry = makeUserLexiconEntry({
    word,
    language: lang,
    standard: preservedStandard,
    ipaPhones: allPhones,
    ipaJoined: entryIpa,
    toneLevels: singleSyl?.toneLevels,
    stress: singleSyl?.stress,
    note: params.note ?? activeTarget?.note,
    segmentRatios: singleSyl?.segmentRatios,
    preferredDurationMs: prosody.totalDurationMs,
    poseSetId,
    segmentPoses: singleSyl?.segmentPoses,
    f0Contour: singleSyl?.f0Contour ?? prosody.f0Contour,
    f0RefHz: singleSyl?.f0RefHz ?? prosody.f0RefHz,
    pressure: singleSyl?.pressure,
    phonation: singleSyl?.phonation,
    entryProsody: prosody,
  });
  if (!entry) return { ok: false, error: t('research.dict.save.errBuildEntry') };
  if (!writeUserLexiconEntries(book.id, [entry])) {
    return { ok: false, error: t('research.dict.save.errWritePersonal') };
  }
  return {
    ok: true,
    targetName: book.name,
    targetId: book.id,
    savedWord: entry.word,
    savedIpa: entry.ipaJoined,
    savedRowId: entry.key,
    savedEntry: entry,
  };
}

/**
 * Save only the currently selected syllable (with its F0 contour, duration, per-phoneme ratios,
 * vocal-tract poses, pressure, and VoQS phonation) into the chosen dictionary.
 */
export function saveCurrentSyllableToDictionary(params: {
  project: VcProject;
  clip: Clip;
  syllable: Syllable;
  speaker: string;
  poseSetId: string;
  targetDictId: string;
  selection: {
    word: string;
    language: LexiconLang;
    standard?: string;
    syllableIndex?: number;
    syllableCount?: number;
    stress?: 0 | 1 | 2;
    toneLevels?: string;
    ipaPhones: string[];
  };
}): SaveToDictionaryResult {
  const { project, clip, syllable, speaker, poseSetId, targetDictId, selection } = params;
  const captured = captureSyllableProsodyState(project, clip, syllable, speaker, selection.language);
  if (!captured) return { ok: false, error: t('research.dict.save.errNoPhones') };

  const dictInfo = findManagedDictionary(targetDictId);
  const isDialectTarget = dictInfo?.kind === 'dialect' || dictInfo?.kind === 'preset';

  if (isDialectTarget) {
    const resolved = resolveWritableDialect(targetDictId);
    if (!resolved) return { ok: false, error: t('research.dict.save.errNoDialect') };
    const { profile, isNewCopy } = resolved;
    const sylWord = syllable.text.trim() || selection.word.trim();
    if (!sylWord) return { ok: false, error: t('research.dict.save.errNoWordText') };
    const sylIpa = buildSyllableIpaDisplay(syllable, 'ipa');
    const singleProsody: SavedEntryProsody = {
      version: 1,
      poseSetId,
      totalDurationMs: captured.durationMs,
      syllables: [{ ...captured, pauseAfterMs: 0 }],
      ...(captured.f0Contour ? { f0Contour: captured.f0Contour, f0RefHz: captured.f0RefHz } : {}),
    };

    const rows = [...profile.lexicon];
    const nextRow: DialectLexiconEntry = {
      text: sylWord,
      ipa: `[${sylIpa}]`,
      note: '',
      ...(captured.toneLevels ? { tone: captured.toneLevels } : {}),
      prosody: singleProsody,
    };
    let idx = rows.findIndex((r) => r.text.trim() === sylWord);
    if (idx >= 0) {
      rows[idx] = {
        ...rows[idx],
        ...nextRow,
        note: rows[idx].note || nextRow.note,
      };
    } else {
      rows.push(nextRow);
      idx = rows.length - 1;
    }

    try {
      const saved = saveDialect({ ...profile, lexicon: rows }, isNewCopy ? undefined : profile.id);
      try { localStorage.removeItem(dialectDraftKey(saved.id)); } catch { /* ignore */ }
      return {
        ok: true,
        targetName: saved.name,
        targetId: saved.id,
        ...(isNewCopy ? { createdDialectCopy: saved } : {}),
        savedWord: sylWord,
        savedIpa: sylIpa,
        savedRowId: String(idx),
        savedDialectEntry: rows[idx],
      };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : t('research.dict.save.errWriteDialect') };
    }
  }

  const bookId = resolveWritablePersonalBookId(targetDictId);
  const book = userLexiconBooks.value.find((item) => item.id === bookId) ?? activeUserLexiconBook.value;
  const entry = makeUserLexiconEntry({
    word: selection.word,
    language: selection.language,
    standard: selection.standard,
    syllableIndex: selection.syllableIndex,
    syllableCount: selection.syllableCount,
    ipaPhones: captured.ipaPhones,
    toneLevels: captured.toneLevels ?? selection.toneLevels,
    stress: captured.stress ?? selection.stress,
    segmentRatios: captured.segmentRatios,
    preferredDurationMs: captured.durationMs,
    poseSetId,
    segmentPoses: captured.segmentPoses,
    f0Contour: captured.f0Contour,
    f0RefHz: captured.f0RefHz,
    pressure: captured.pressure,
    phonation: captured.phonation,
  });
  if (!entry) return { ok: false, error: t('research.dict.save.errBuildSyl') };
  if (!writeUserLexiconEntries(book.id, [entry])) {
    return { ok: false, error: t('research.dict.save.errWritePersonal') };
  }
  return {
    ok: true,
    targetName: book.name,
    targetId: book.id,
    savedWord: entry.word,
    savedIpa: entry.ipaJoined,
    savedRowId: entry.key,
    savedEntry: entry,
  };
}
