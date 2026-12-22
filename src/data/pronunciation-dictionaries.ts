import {
  SINITIC_DIALECT_SCHEMES,
  arpaToIpaSyllables, basicKanaInventory, convertText, japaneseWordInventory, jyutpingToNarrowIpa, koreanWordInventory,
  listHistoricalChineseCatalogEntries, listSiniticDialectCatalogEntries, loadCantoneseDictionary, loadCmu,
  loadHistoricalChineseDictionary, loadSiniticDialectDictionary, mandarinCharacters,
  mappingStandards, normalizeJapaneseWord, normalizeKoreanWord, variantsFor,
  type HistoricalChineseSchemeId, type MappingStandard, type SiniticDialectId,
} from '@vocalcut/g2p';
import { DIALECT_PACKS } from './dialect-packs';
import type { DialectLexiconEntry, SavedDialect } from './dialect-user-library';
import { isValidSpeakerPitchRange } from './dialect-exchange';
import { parseIpaSuprasegmentals, splitPhoneNotation, stripIpaToneDiacritics } from './ipa-segments';
import { makeUserLexiconEntry, userLexiconEntryKey, type LexiconLang, type UserLexiconEntry, type UserLexiconBook, type UserLexiconReadingMeta } from './user-lexicon';
import { ensureCustomOcRuleLexicon } from './custom-oc-rules';
import { t } from '@/i18n';

export const DEFAULT_MANDARIN_STANDARD: MappingStandard = 'UntPhesoca宽';

export const visibleMandarinStandards: readonly MappingStandard[] = [
  'UntPhesoca宽',
  'UntPhesoca严',
  'Standard Chinese (Beijing)',
  'Standard Chinese (Beijing)严',
];

const MANDARIN_STANDARD_LABEL_KEYS: Partial<Record<MappingStandard, string>> = {
  'UntPhesoca宽': 'research.dict.mandarin.untBroad',
  'Standard Chinese (Beijing)': 'research.dict.mandarin.bjBroad',
  'Standard Chinese (Beijing)严': 'research.dict.mandarin.bjNarrow',
  'UntPhesoca严': 'research.dict.mandarin.untNarrow',
};

export const mandarinDictionaryOptions = visibleMandarinStandards.map(value => ({
  value,
  get label(): string {
    const key = MANDARIN_STANDARD_LABEL_KEYS[value];
    return key ? t(key) : value;
  },
}));

export interface DictionaryRow {
  id: string;
  word: string;
  ipa: string;
  variants?: string[];
  note?: string;
  tone?: string;
  entry?: UserLexiconEntry;
  dialectEntry?: DialectLexiconEntry;
}

export interface BuiltinDictionary {
  kind: 'mandarin' | 'english' | 'kana' | 'japanese' | 'korean' | 'cantonese' | 'historical' | 'sinitic';
  standard?: MappingStandard;
  schemeId?: HistoricalChineseSchemeId;
  dialectId?: SiniticDialectId;
}

export interface DictionaryCatalog {
  keys: readonly string[];
  read: (key: string) => DictionaryRow | undefined;
  query: (query: string) => string;
}

function catalogue(keys: readonly string[], read: DictionaryCatalog['read'], query = (value: string) => value.normalize('NFC').toLowerCase()): DictionaryCatalog {
  return { keys, read, query };
}

export async function loadDictionaryCatalog(source: BuiltinDictionary): Promise<DictionaryCatalog> {
  if (source.kind === 'mandarin') {
    const standard = source.standard!;
    return catalogue(mandarinCharacters(), word => {
      const token = convertText(word, standard)[0];
      if (token?.kind !== 'mapped') return undefined;
      const variants = variantsFor(token, standard).map(variant => variant.value).filter(value => value && value !== '?');
      return variants.length ? { id: word, word, ipa: variants[0], variants, note: token.entry.pinyin } : undefined;
    });
  }
  if (source.kind === 'english') {
    const cmu = await loadCmu();
    return catalogue([...cmu.keys()], word => {
      const variants: string[] = [];
      for (const arpa of cmu.get(word) ?? []) {
        try {
          const ipa = arpaToIpaSyllables(arpa).join('');
          if (ipa && !variants.includes(ipa)) variants.push(ipa);
        } catch { /* A dictionary line outside the supported ARPAbet inventory has no IPA reading. */ }
      }
      return variants.length ? { id: word, word, ipa: variants[0], variants } : undefined;
    });
  }
  if (source.kind === 'cantonese') {
    const yue = await loadCantoneseDictionary();
    const isCommonCjk = (text: string) => {
      const code = text.codePointAt(0) ?? 0;
      return code >= 0x4E00 && code <= 0x9FFF;
    };
    const rawKeys = [...new Set([...yue.chars.keys(), ...yue.words.keys()])];
    const commonKeys = rawKeys.filter(isCommonCjk);
    const extKeys = rawKeys.filter((k) => !isCommonCjk(k));
    const keys = [...commonKeys, ...extKeys];
    return catalogue(keys, (word) => {
      const wordJps = yue.words.get(word);
      if (wordJps?.length) {
        const ipas = wordJps.map((jp) => jyutpingToNarrowIpa(jp, true)).filter((v): v is string => Boolean(v));
        if (ipas.length === wordJps.length) {
          const ipa = ipas.join(' ');
          return { id: word, word, ipa, variants: [ipa], note: wordJps.join(' ') };
        }
      }
      const charJps = yue.chars.get(word) ?? [];
      const variants: string[] = [];
      for (const jp of charJps) {
        const ipa = jyutpingToNarrowIpa(jp, true);
        if (ipa && !variants.includes(ipa)) variants.push(ipa);
      }
      if (!variants.length) return undefined;
      return { id: word, word, ipa: variants[0], variants, note: charJps.join(' / ') };
    });
  }
  if (source.kind === 'historical') {
    const schemeId = source.schemeId ?? 'unt';
    const ltc = await loadHistoricalChineseDictionary(schemeId);
    const entries = listHistoricalChineseCatalogEntries(ltc);
    const byWord = new Map<string, DictionaryRow>();
    const keys: string[] = [];
    for (const item of entries) {
      const notes = item.details.map((d) => {
        const metaPart = d.meta
          ? `${d.meta.desc}${d.meta.fanqie ? t('research.dict.fanqieSuffix', { fanqie: d.meta.fanqie }) : ''}`
          : d.posId;
        const originPart = item.tradOrigin && item.tradOrigin !== item.word ? t('research.dict.tradOriginTag', { trad: item.tradOrigin }) : '';
        return `${d.ipa} ${metaPart}${originPart}${d.extraNote ? ` · ${d.extraNote}` : ''}`;
      });
      keys.push(item.word);
      byWord.set(item.word, {
        id: item.word,
        word: item.word,
        ipa: item.choices[0],
        variants: [...item.choices],
        note: notes.join(' | '),
      });
    }
    return catalogue(keys, (word) => byWord.get(word));
  }
  if (source.kind === 'sinitic') {
    const dialectId = source.dialectId ?? SINITIC_DIALECT_SCHEMES[0]?.id ?? 'nan-tw';
    const lex = await loadSiniticDialectDictionary(dialectId);
    const entries = listSiniticDialectCatalogEntries(lex);
    const byWord = new Map<string, DictionaryRow>();
    const keys: string[] = [];
    for (const item of entries) {
      keys.push(item.word);
      byWord.set(item.word, {
        id: item.word,
        word: item.word,
        ipa: item.ipas[0],
        variants: [...item.ipas],
        note: item.note,
      });
    }
    return catalogue(keys, (word) => byWord.get(word));
  }
  if (source.kind === 'kana') {
    const kana = new Map(basicKanaInventory());
    return catalogue([...kana.keys()], word => ({ id: word, word, ipa: kana.get(word)! }),
      value => normalizeJapaneseWord(value) || value);
  }
  if (source.kind === 'korean') {
    const korean = await koreanWordInventory();
    return catalogue(korean.words, word => {
      const entry = korean.lookup(word);
      const variants = entry?.readings.filter(Boolean) ?? [];
      return variants.length ? { id: word, word, ipa: variants[0], variants } : undefined;
    }, value => normalizeKoreanWord(value) || value.normalize('NFC').trim());
  }
  const japanese = await japaneseWordInventory();
  return catalogue(japanese.words, word => {
    const entry = japanese.lookup(word);
    const variants = entry?.moras.map(moras => moras.join(' ')).filter(Boolean) ?? [];
    return variants.length ? { id: word, word, ipa: variants[0], variants } : undefined;
  }, value => normalizeJapaneseWord(value) || value);
}

export function builtInDialectProfile(id: string): SavedDialect {
  const base = DIALECT_PACKS[id];
  return {
    id, base: id, name: base?.name ?? t('research.dict.newDialectName'),
    tones: base?.tones ?? [{ name: t('dialect.tone.midLevel'), chao: '33', pts: [62, 62, 62], checked: false }],
    sandhi: base?.sandhi ?? [],
    lexicon: Object.entries(base?.phrases ?? {}).map(([text, [ipa, note]]) => ({ text, ipa, note })),
  };
}

export const dialectDraftKey = (id: string) => 'vocalcut.dialect.pack.' + id;

/** Read the original workspace's local draft when recovering a preset or an older named dictionary. */
export function readDialectDraft(id: string): Partial<SavedDialect> {
  try {
    const draft = JSON.parse(localStorage.getItem(dialectDraftKey(id)) ?? 'null') as Partial<SavedDialect> | null;
    return draft && typeof draft === 'object' ? draft : {};
  } catch { return {}; }
}

export function validatedDialectPitchRange(range: unknown): [number, number] | undefined {
  if (!Array.isArray(range) || range.length !== 2 || !isValidSpeakerPitchRange({ minHz: range[0], maxHz: range[1] })) return undefined;
  return [range[0], range[1]];
}

const separators = /([\s.·]+)/u;
const leadingMarks = /^[ˈˌꜛꜜ]+/u;
const trailingTone = /(?:(?:[˥˦˧˨˩꜒꜓꜔꜕꜖][\u0330\u0324]*|[⁰¹²³⁴⁵⁶⁷⁸⁹0-5])+(?:⁻(?:[˥˦˧˨˩꜒꜓꜔꜕꜖][\u0330\u0324]*|[⁰¹²³⁴⁵⁶⁷⁸⁹0-5])+)?|(?:\((?:[˥˦˧˨˩꜒꜓꜔꜕꜖][\u0330\u0324]*|[⁰¹²³⁴⁵⁶⁷⁸⁹0-5])+\)))*(?:\((?:[˥˦˧˨˩꜒꜓꜔꜕꜖][\u0330\u0324]*|[⁰¹²³⁴⁵⁶⁷⁸⁹0-5])+\))?‿?$/u;
export const bareIpa = (ipa: string) => ipa.trim().replace(/^[\[［/]+|[\]］/]+$/gu, '').trim();

export function sameDictionaryIpa(left: string, right: string): boolean {
  return bareIpa(left) === bareIpa(right);
}

export function dictionaryIpaUnits(ipa: string): string[] {
  return bareIpa(ipa).split(separators).filter((part, index) => index % 2 === 0 && part !== '');
}

function ipaUnitPhones(ipa: string): string[] {
  return splitPhoneNotation(stripIpaToneDiacritics(ipa.replace(trailingTone, '')));
}

export function ipaUnitKey(ipa: string): string {
  return ipaUnitPhones(ipa).join('\u0000');
}

export function isDictionaryIpa(ipa: string): boolean {
  const clean = bareIpa(ipa);
  const units = dictionaryIpaUnits(clean);
  return /^[\p{L}\p{M}\p{Nd} ͜͡ꜛꜜ\-().'˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹⁻‿·˞˔˕˖˗˓˒˘˚ˬ˭ʶˀˁᵚᶤ]+$/u.test(clean)
    && units.length > 0 && units.every(unit => ipaUnitPhones(unit).length > 0);
}

export function replaceDictionaryUnits(ipa: string, indexes: readonly number[], replacement: string, preserveProsody: boolean): string {
  const parts = bareIpa(ipa).split(separators);
  if (parts.at(-1) === '') parts.pop();
  const trimmed = bareIpa(replacement);
  for (const index of indexes) {
    const original = parts[index * 2];
    if (!original) continue;
    if (!preserveProsody) {
      parts[index * 2] = trimmed;
      continue;
    }
    const suffix = original.match(trailingTone)?.[0] ?? '';
    const combiningTone = suffix.replace(/‿$/u, '') ? '' : parseIpaSuprasegmentals(original).effectiveTone ?? '';
    const chao = [...combiningTone].map(level => '˩˨˧˦˥'[Number(level) - 1] ?? '').join('');
    parts[index * 2] = (original.match(leadingMarks)?.[0] ?? '')
      + stripIpaToneDiacritics(trimmed.replace(leadingMarks, '').replace(trailingTone, '')).normalize('NFC') + chao + suffix;
  }
  return parts.join('');
}

export function personalEntryForReading(
  word: string,
  language: LexiconLang,
  ipa: string,
  scope: Pick<UserLexiconEntry, 'standard' | 'syllableIndex' | 'syllableCount'> = {},
  previous?: UserLexiconEntry,
  note?: string,
  altIpas?: readonly string[],
  readingMeta?: readonly UserLexiconReadingMeta[],
): UserLexiconEntry | null {
  if (!isDictionaryIpa(ipa)) return null;
  const clean = bareIpa(ipa);
  const prosody = parseIpaSuprasegmentals(clean);
  const ipaPhones = dictionaryIpaUnits(clean).flatMap(ipaUnitPhones);
  const mergedAlts = altIpas ?? previous?.altIpas;
  const mergedReadingMeta = readingMeta ?? previous?.readingMeta;
  const entry = makeUserLexiconEntry({
    ...scope,
    word,
    language,
    ipaPhones,
    altIpas: mergedAlts,
    readingMeta: mergedReadingMeta,
    stress: prosody.stress,
    toneLevels: prosody.effectiveTone ?? (clean === previous?.ipaJoined ? previous.toneLevels : undefined),
    preferredDurationMs: previous?.preferredDurationMs,
    poseSetId: previous?.poseSetId,
    note: note ?? previous?.note,
  });
  if (!entry) return null;
  entry.ipaJoined = language === 'en' ? dictionaryIpaUnits(clean).join('') : clean;
  if (previous?.ipaPhones.length === ipaPhones.length) {
    entry.segmentRatios = previous.segmentRatios;
    if (previous.segmentPoses?.every((pose, i) => pose.ipa === ipaPhones[i])) entry.segmentPoses = previous.segmentPoses;
    if (previous.f0Contour?.length) {
      entry.f0Contour = previous.f0Contour;
      entry.f0RefHz = previous.f0RefHz;
    }
    if (previous.pressure?.length) entry.pressure = previous.pressure;
    if (previous.phonation?.length) entry.phonation = previous.phonation;
  }
  if (previous?.entryProsody && clean === previous.ipaJoined) {
    entry.entryProsody = previous.entryProsody;
  }
  return entry;
}

export function builtInReadingScope(source: BuiltinDictionary, index: number, count: number) {
  const language: LexiconLang =
    source.kind === 'mandarin' ? 'zh'
    : source.kind === 'english' ? 'en'
    : source.kind === 'korean' ? 'ko'
    : source.kind === 'cantonese' ? 'yue'
    : source.kind === 'historical' ? 'ltc'
    : source.kind === 'sinitic' ? 'ipa'
    : 'ja';
  const standard =
    source.kind === 'historical' ? `builtin:ltc-${source.schemeId ?? 'unt'}`
    : source.kind === 'sinitic' ? `builtin:dia-${source.dialectId ?? SINITIC_DIALECT_SCHEMES[0]?.id ?? 'nan-tw'}`
    : source.standard;
  const indexed = count > 1 && language !== 'zh' && language !== 'yue' && language !== 'ltc' && language !== 'ipa';
  return { language, standard, syllableIndex: indexed ? index : undefined, syllableCount: indexed ? count : undefined };
}

export function effectiveBuiltinRow(row: DictionaryRow, source: BuiltinDictionary, book: UserLexiconBook): DictionaryRow {
  if (source.kind === 'historical') {
    const std = `builtin:ltc-${source.schemeId ?? 'unt'}`;
    const entry = book.entries[userLexiconEntryKey(row.word, 'ltc', { standard: std })];
    const ipa = entry?.ipaJoined || row.ipa;
    return ipa === row.ipa ? row : { ...row, ipa, variants: [...new Set([ipa, ...(row.variants ?? [row.ipa])])] };
  }
  if (source.kind === 'sinitic') {
    const std = `builtin:dia-${source.dialectId ?? SINITIC_DIALECT_SCHEMES[0]?.id ?? 'nan-tw'}`;
    const entry = book.entries[userLexiconEntryKey(row.word, 'ipa', { standard: std })];
    const ipa = entry?.ipaJoined || row.ipa;
    return ipa === row.ipa ? row : { ...row, ipa, variants: [...new Set([ipa, ...(row.variants ?? [row.ipa])])] };
  }
  if (source.kind === 'cantonese') {
    const wholeYue = book.entries[userLexiconEntryKey(row.word, 'yue')];
    const ipa = wholeYue?.ipaJoined || row.ipa;
    return ipa === row.ipa ? row : { ...row, ipa, variants: [...new Set([ipa, ...(row.variants ?? [row.ipa])])] };
  }
  if (source.kind === 'korean') {
    const wholeKorean = book.entries[userLexiconEntryKey(row.word, 'ko')];
    if (wholeKorean?.ipaJoined) {
      const ipa = wholeKorean.ipaJoined;
      return ipa === row.ipa ? row : { ...row, ipa, variants: [...new Set([ipa, ...(row.variants ?? [row.ipa])])] };
    }
  }
  const wholeEnglish = source.kind === 'english' ? book.entries[userLexiconEntryKey(row.word, 'en')] : undefined;
  if (wholeEnglish?.ipaJoined) {
    const ipa = source.kind === 'english' ? bareIpa(wholeEnglish.ipaJoined).replace(/\./gu, '') : wholeEnglish.ipaJoined;
    return ipa === row.ipa ? row : { ...row, ipa, variants: [...new Set([ipa, ...(row.variants ?? [row.ipa])])] };
  }
  const units = dictionaryIpaUnits(row.ipa);
  const overrides = units.map((ipa, index) => {
    const scope = builtInReadingScope(source, index, units.length);
    return book.entries[userLexiconEntryKey(row.word, scope.language, scope)]?.ipaJoined || ipa;
  });
  const keepDots = source.kind === 'english' && row.ipa.includes('.');
  const ipa = overrides.join(source.kind === 'english' ? (keepDots ? '.' : '') : ' ');
  return ipa === row.ipa ? row : { ...row, ipa, variants: [...new Set([ipa, ...(row.variants ?? [row.ipa])])] };
}

/**
 * Compile a custom-rule personal dictionary dynamically into a searchable 21k-char catalog,
 * overlaying any manual per-character overrides stored in `book.entries`.
 */
export async function loadCustomOcRuleCatalog(book: UserLexiconBook): Promise<DictionaryCatalog | null> {
  if (!book.customOcRules) return null;
  const ltc = await ensureCustomOcRuleLexicon(book.id, book.customOcRules);
  if (!ltc) return null;
  const items = listHistoricalChineseCatalogEntries(ltc);
  const byWord = new Map<string, DictionaryRow>();
  const keys: string[] = [];

  for (const item of items) {
    const notes = item.details.map((d) => {
      const originPart = item.tradOrigin && item.tradOrigin !== item.word ? t('research.dict.tradOriginTag', { trad: item.tradOrigin }) : '';
      return `${d.ipa}${originPart}${d.extraNote ? ` · ${d.extraNote}` : ''}`;
    });
    keys.push(item.word);
    byWord.set(item.word, {
      id: item.word,
      word: item.word,
      ipa: item.choices[0],
      variants: [...item.choices],
      note: notes.join(' | '),
    });
  }
  const keySet = new Set(keys);
  for (const entry of Object.values(book.entries)) {
    if (!keySet.has(entry.word)) {
      keySet.add(entry.word);
      keys.unshift(entry.word);
    }
    const existing = byWord.get(entry.word);
    const variants = [entry.ipaJoined, ...(entry.altIpas ?? []), ...(existing?.variants ?? [])];
    byWord.set(entry.word, {
      id: entry.word,
      word: entry.word,
      ipa: entry.ipaJoined,
      variants: [...new Set(variants)],
      note: entry.note || existing?.note,
      entry,
    });
  }

  return catalogue(keys, (word) => byWord.get(word));
}
