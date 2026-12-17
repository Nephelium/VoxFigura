import type { LyricsLanguage } from '@vocalcut/g2p';
import { splitIpaToPhonemes } from '@/components/research/research-utils';
import { arrangerDictionaryFullName } from './arranger-dictionaries';
import { analyzeLyrics, type LyricRow } from './arranger-edit';
import { t } from '@/i18n';

export interface MissingIpaOccurrence {
  rowId: string;
  char: string;
  /** 1-based ordinal among all non-instrumental rows in the track. */
  ordinal: number;
  boundToNote: boolean;
}

export interface MissingIpaGroup {
  char: string;
  count: number;
  boundCount: number;
  occurrences: MissingIpaOccurrence[];
}

export interface MissingIpaSummary {
  occurrences: MissingIpaOccurrence[];
  boundOccurrences: MissingIpaOccurrence[];
  groups: MissingIpaGroup[];
}

export interface HomophoneLookupResult {
  ok: boolean;
  queryChar: string;
  readings: string[];
  dictionaryName: string;
  message?: string;
}

export type ApplyMissingIpaResult =
  | {
      ok: true;
      ipa: string;
      phones: string[];
      updatedIds: string[];
      rows: LyricRow[];
    }
  | {
      ok: false;
      error: string;
    };

/** Collect missing-IPA occurrences and per-character groups across all vocal rows. */
export function collectMissingIpaSummary(
  rows: readonly LyricRow[],
  boundRowIds?: ReadonlySet<string>,
): MissingIpaSummary {
  const occurrences: MissingIpaOccurrence[] = [];
  const boundOccurrences: MissingIpaOccurrence[] = [];
  const groupsByChar = new Map<string, MissingIpaGroup>();
  let ordinal = 0;

  for (const row of rows) {
    if (row.instrumental) continue;
    ordinal++;
    if (row.breath || row.clClosure || row.mutedSilence || row.ipa.trim()) continue;
    const boundToNote = boundRowIds ? boundRowIds.has(row.id) : true;
    const occ: MissingIpaOccurrence = {
      rowId: row.id,
      char: row.char,
      ordinal,
      boundToNote,
    };
    occurrences.push(occ);
    if (boundToNote) boundOccurrences.push(occ);

    let group = groupsByChar.get(row.char);
    if (!group) {
      group = { char: row.char, count: 0, boundCount: 0, occurrences: [] };
      groupsByChar.set(row.char, group);
    }
    group.count++;
    if (boundToNote) group.boundCount++;
    group.occurrences.push(occ);
  }

  return {
    occurrences,
    boundOccurrences,
    groups: [...groupsByChar.values()],
  };
}

/** Format a compact human-readable preview of missing-IPA characters (e.g. "浔、荻、似 等 30 处"). */
export function formatMissingCharsPreview(groups: readonly MissingIpaGroup[], limit = 5): string {
  if (!groups.length) return '';
  const shown = groups.slice(0, Math.max(1, limit)).map((g) => g.char).join('、');
  const totalCount = groups.reduce((sum, g) => sum + g.count, 0);
  if (groups.length > limit) {
    return t('studio.missing.previewMore', { shown, chars: groups.length, count: totalCount });
  }
  return shown;
}

/** Look up a user-supplied homophone character inside the active arranger dictionary. */
export async function lookupHomophoneReadingsInDictionary(
  rawInput: string,
  dictId: string,
  options: {
    speaker: string;
    primaryLang?: LyricsLanguage;
    secondaryLang?: LyricsLanguage | '';
  },
): Promise<HomophoneLookupResult> {
  const dictionaryName = arrangerDictionaryFullName(dictId);
  const compact = rawInput.replace(/\s+/gu, '').trim();
  const queryChar = Array.from(compact)[0] ?? '';
  if (!queryChar) {
    return {
      ok: false,
      queryChar: '',
      readings: [],
      dictionaryName,
      message: t('studio.missing.enterHomophone'),
    };
  }

  const rows = await analyzeLyrics(queryChar, dictId, options.speaker, false, {
    primaryLang: options.primaryLang,
    secondaryLang: options.secondaryLang,
    singing: true,
  });

  const readings = [
    ...new Set(
      rows
        .filter((row) => !row.instrumental && !row.unresolved)
        .flatMap((row) => [row.ipa, ...row.choices])
        .map((ipa) => ipa.trim())
        .filter(Boolean),
    ),
  ];

  if (readings.length > 0) {
    return {
      ok: true,
      queryChar,
      readings,
      dictionaryName,
    };
  }

  return {
    ok: false,
    queryChar,
    readings: [],
    dictionaryName,
    message: t('studio.missing.homophoneNotFound', { dict: dictionaryName, char: queryChar }),
  };
}

/** Apply a validated IPA transcription onto the target missing row (and optionally all empty same-char rows). */
export function applyMissingIpaFix(
  rows: readonly LyricRow[],
  targetRowId: string,
  rawIpa: string,
  options?: { applyAllSameChar?: boolean },
): ApplyMissingIpaResult {
  const cleaned = rawIpa.trim().replace(/^[\[［]|[\]］]$/gu, '').trim();
  const phones = cleaned ? splitIpaToPhonemes(cleaned) : [];
  if (!cleaned || phones.length === 0) {
    return { ok: false, error: t('studio.missing.invalidIpa') };
  }
  const target = rows.find((r) => r.id === targetRowId);
  if (!target) {
    return { ok: false, error: t('studio.missing.rowNotFound') };
  }

  const applyAllSameChar = options?.applyAllSameChar !== false;
  const updatedIds: string[] = [];
  const nextRows = rows.map((row) => {
    const isTarget = row.id === targetRowId;
    const isSameEmptyChar =
      applyAllSameChar &&
      !row.instrumental &&
      !row.breath &&
      !row.clClosure &&
      row.char === target.char &&
      !row.ipa.trim();
    if (!isTarget && !isSameEmptyChar) return row;
    updatedIds.push(row.id);
    return {
      ...row,
      ipa: cleaned,
      unresolved: undefined,
      choices: [cleaned, ...row.choices.filter((c) => c !== cleaned)],
      phoneBoundaries: undefined,
      predictedPhoneMs: undefined,
      preferredSmp: undefined,
    };
  });

  return {
    ok: true,
    ipa: cleaned,
    phones,
    updatedIds,
    rows: nextRows,
  };
}
