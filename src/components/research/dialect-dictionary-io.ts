import { createIpaPoseSet, ipaPoseSets, RECORDED_IPA_SET_ID, selectIpaPoseSet, selectedIpaPoseSetId } from '@/data/ipa-pose-sets';
import type { DialectLexiconEntry, SavedDialect } from '@/data/dialect-user-library';
import { sanitizeSavedEntryProsody } from '@/data/lexicon-prosody';
import { validatedDialectPitchRange } from '@/data/pronunciation-dictionaries';
import { poseOverridesForSet, saveCustomIpaPose } from './research-utils';
import { t } from '@/i18n';

function poseLibrary(id?: string) {
  const set = ipaPoseSets.value.find(row => row.id === id && row.id !== RECORDED_IPA_SET_ID);
  return set ? { ...set, overrides: poseOverridesForSet(set.id) } : undefined;
}

function restorePoseLibrary(id: string | undefined, library: ReturnType<typeof poseLibrary>): string {
  const existing = ipaPoseSets.value.find(item => item.id === id);
  if (!library) return existing?.id ?? RECORDED_IPA_SET_ID;
  if (!library.poses || typeof library.name !== 'string' || !Object.values(library.poses).every(row =>
    Array.isArray(row) && row.length === 19 && row.every(Number.isFinite))) throw new Error(t('research.dict.io.errPoseBank'));
  const overrides = library.overrides ?? [];
  if (!Array.isArray(overrides) || !overrides.every(row => row && typeof row.symbol === 'string'
    && typeof row.id === 'string' && row.params && Object.values(row.params).every(Number.isFinite))) throw new Error(t('research.dict.io.errPoseRev'));
  const signature = (rows: typeof overrides) => JSON.stringify(rows.map(({ savedAt, ...pose }) => pose).sort((a, b) => a.id.localeCompare(b.id)));
  if (existing && JSON.stringify(existing.poses) === JSON.stringify(library.poses)
    && signature(poseOverridesForSet(existing.id)) === signature(overrides)) return existing.id;
  let name = library.name;
  for (let i = 2; ipaPoseSets.value.some(item => item.name === name); i++) name = `${library.name} · ${i}`;
  const previous = selectedIpaPoseSetId.value;
  const next = createIpaPoseSet(name, library.poses);
  if (!next) throw new Error(t('research.dict.io.errImportPoseSet'));
  try {
    for (const override of overrides) saveCustomIpaPose(override);
  } finally { selectIpaPoseSet(previous); }
  return next;
}

function isDialectRow(value: unknown): value is DialectLexiconEntry {
  if (!value || typeof value !== 'object') return false;
  const row = value as DialectLexiconEntry;
  return typeof row.text === 'string' && typeof row.ipa === 'string' && typeof row.note === 'string'
    && (row.tone === undefined || typeof row.tone === 'string');
}

function normalizeDialectRow(row: DialectLexiconEntry): DialectLexiconEntry {
  const prosody = row.prosody !== undefined ? sanitizeSavedEntryProsody(row.prosody) : undefined;
  return {
    text: row.text,
    ipa: row.ipa,
    note: row.note,
    ...(row.tone ? { tone: row.tone } : {}),
    ...(prosody ? { prosody } : {}),
  };
}

export function parseDialectDictionary(raw: unknown): Omit<SavedDialect, 'id'> {
  const data = raw as Partial<SavedDialect> & {
    format?: string;
    phrases?: Record<string, unknown>;
    poseLibrary?: ReturnType<typeof poseLibrary>;
  };
  if (data?.format !== 'vocalcut.dialect/1' || typeof data.name !== 'string' || !data.name.trim()
    || !Array.isArray(data.tones) || !data.tones.length || !data.tones.every(t => t && typeof t.name === 'string'
      && typeof t.chao === 'string' && Array.isArray(t.pts) && t.pts.length === 3 && t.pts.every(Number.isFinite))
    || !Array.isArray(data.sandhi) || !data.sandhi.every(r => r && ['pair', 'lexical', 'word_pattern'].includes(r.type)
      && typeof r.trig === 'string' && typeof r.out === 'string')) throw new Error(t('research.dict.io.errInvalidDialect'));
  let lexicon: DialectLexiconEntry[];
  if (Array.isArray(data.lexicon) && data.lexicon.every(isDialectRow)) {
    lexicon = data.lexicon.map(normalizeDialectRow);
  } else if (data.phrases && typeof data.phrases === 'object' && Object.values(data.phrases)
    .every(value => Array.isArray(value) && value.length === 2 && value.every(cell => typeof cell === 'string'))) {
    lexicon = Object.entries(data.phrases as Record<string, [string, string]>).map(([text, [ipa, note]]) => ({ text, ipa, note }));
  } else {
    throw new Error(t('research.dict.io.errInvalidEntries'));
  }
  const callAliases = Array.isArray(data.callAliases) && data.callAliases.every(item => typeof item === 'string')
    ? data.callAliases.map(item => item.trim()).filter(Boolean)
    : undefined;
  return {
    base: typeof data.base === 'string' ? data.base : 'new', name: data.name, tones: data.tones, sandhi: data.sandhi,
    lexicon, pitchRangeHz: validatedDialectPitchRange(data.pitchRangeHz), poseSetId: restorePoseLibrary(data.poseSetId, data.poseLibrary),
    ...(callAliases?.length ? { callAliases } : {}),
  };
}

export function exportDialectDictionary(profile: SavedDialect): string {
  return JSON.stringify({
    ...profile, format: 'vocalcut.dialect/1', poseLibrary: poseLibrary(profile.poseSetId),
    phrases: Object.fromEntries(profile.lexicon.map(row => [row.text, [row.ipa, row.note]])),
  }, null, 2);
}
