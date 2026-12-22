import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { HISTORICAL_CHINESE_SCHEMES, SINITIC_DIALECT_SCHEMES, loadTraditionalToVariantsMap } from '@vocalcut/g2p';
import {
  DIALECT_BYOD_NOTICE,
  defaultAliasForDialectByodPreset,
  detectDialectByodPreset,
  extractRimeHeaderNotice,
  loadSavedDialectSymbolPatches,
  parseDialectByodTable,
  saveDialectSymbolPatches,
  type DialectByodParseResult,
  type DialectByodPreset,
} from '@/data/dialect-byod-import';
import {
  cloneCustomOcRules,
  createCustomOcTemplate,
  ensureCustomOcRuleLexicon,
  type CustomOcRuleProfile,
} from '@/data/custom-oc-rules';
import {
  detectHistoricalTableColumns,
  fetchPublicHistoricalUrl,
  HISTORICAL_BYOD_NOTICE,
  isBaxterSagartTableHeader,
  loadSavedSymbolPatches,
  parseCldfZipBytes,
  parseHistoricalTable,
  parsePastedHistoricalText,
  parseRimeDictYaml,
  readXlsxRows,
  saveSymbolPatches,
  type HistoricalNotationPreset,
  type HistoricalTableParseResult,
} from '@/data/historical-import';
import { DIALECT_PACKS } from '@/data/dialect-packs';
import { readDialectTable } from '@/data/dialect-exchange';
import { deleteDialect, savedDialects, saveDialect, type SavedDialect } from '@/data/dialect-user-library';
import { resolveDictionaryCitations } from '@/data/dictionary-citations';
import {
  addDictionaryAlias,
  BUILTIN_FULL_CANTONESE_ID,
  BUILTIN_KOREAN_ID,
  DEFAULT_HISTORICAL_CHINESE_ID,
  findAliasOwner,
  getDictionaryCustomAliases,
  getLanguageRouteAliases,
  hasDefaultDictionaryAliases,
  historicalSchemeFromDictionaryId,
  isBuiltinDictionaryPinned,
  isDictionaryPinned,
  listAllPinnedDictionaries,
  localizedHistoricalSchemeDesc,
  localizedHistoricalSchemeName,
  localizedHistoricalSchemeShort,
  localizedSiniticDialectDesc,
  localizedSiniticDialectLicense,
  localizedSiniticDialectName,
  localizedSiniticDialectPhonology,
  localizedSiniticDialectShort,
  mandarinStandardFromDictionaryId,
  normalizeBracketAlias,
  pinnedBuiltinDictIds,
  registerImportedDictionaryAliases,
  removeAliasesForDeletedDictionary,
  removeDictionaryAlias,
  resetDictionaryCustomAliases,
  resetLanguageRouteAliases,
  resolveLegacyDictionaryId,
  routedLanguagesForDictionary,
  setLanguageRouteAliases,
  siniticDialectFromDictionaryId,
  supersededBuiltinDictIds,
  togglePinnedDictionary,
  type RoutedLanguageId,
} from '@/data/dictionary-registry';
import {
  fetchMcpDictCatalog,
  fetchMcpDictStatus,
  findPinnedMcpDictBook,
  isStaticWebMode,
  lookupMcpDictChar,
  MCPDICT_BYOD_NOTICE,
  MCPDICT_RELEASES_URL,
  MCPDICT_REPO_URL,
  mcpDictBookNeedsTagRefresh,
  mountMcpDictPath,
  pickLocalMcpDictFile,
  pinMcpDictDialect,
  refreshPinnedMcpDictBook,
  scanDownloadsForMcpDict,
  unmountMcpDict,
  unpinMcpDictDialect,
  type McpDictCatalogResponse,
  type McpDictDialectMeta,
  type McpDictDownloadCandidate,
  type McpDictLookupItem,
  type McpDictLookupResponse,
  type McpDictReading,
  type McpDictStatus,
} from '@/data/mcpdict-client';
import {
  loadRemoteMcpIndex,
  lookupRemoteMcpDialectChar,
  queryRemoteMcpCatalog,
} from '@/data/mcpdict-remote';
import { hasSavedProsodyState } from '@/data/lexicon-prosody';
import {
  builtInDialectProfile, builtInReadingScope, dialectDraftKey, dictionaryIpaUnits, effectiveBuiltinRow, ipaUnitKey,
  isDictionaryIpa, loadCustomOcRuleCatalog, loadDictionaryCatalog, mandarinDictionaryOptions, personalEntryForReading,
  readDialectDraft, replaceDictionaryUnits, sameDictionaryIpa, type BuiltinDictionary, type DictionaryCatalog, type DictionaryRow,
} from '@/data/pronunciation-dictionaries';
import {
  activeUserLexiconBook, createUserLexiconBook, deleteUserLexiconBook, detectWordLanguage, dictionaryPrefs,
  ensureUserLexiconBookLoaded, exportUserLexiconJson, importUserLexiconBook, importUserLexiconJson,
  isCustomOcRuleBook, isMcpDictBook, isMcpHistoricalBook, isPersonalOverrideBook, isPinnedMcpDictBook,
  isStandaloneDialectBook, isStandaloneHistoricalBook,
  isUserLexiconBookLoaded, personalOverrideBooks, removeUserLexiconEntry, renameUserLexiconBook,
  setUiSelectedLexiconBookId, setUserLexiconBookReadingFilter, updateDictionaryPrefs, updateUserLexiconBookRules, userLexiconBooks,
  userLexiconEntryKey, userLexiconRevision, writeUserLexiconEntries,
  type LexiconLang, type ReadingLayerFilter, type UserLexiconEntry,
} from '@/data/user-lexicon';
import {
  DEFAULT_READING_LAYER_FILTER,
  summarizeEntriesReadingTags,
} from '@/data/reading-layer-filter';
import {
  activeDictionaryEntryTarget,
  sendDictionaryEntryToSynthesis,
} from '@/data/workspace-transfer';
import { useWorkbenchStore } from '@/stores/workbench';
import {
  DEFAULT_AUDITION_TIMING,
  auditionDictionaryEntry,
  sanitizeAuditionTiming,
  type AuditionMode,
  type AuditionTimingConfig,
} from './dictionary-synthesis';
import { downloadTextFile } from './research-utils';
import { exportDialectDictionary, parseDialectDictionary } from './dialect-dictionary-io';
import { t } from '@/i18n';

export interface DictionarySource {
  id: string;
  name: string;
  kind: 'personal' | 'dialect' | 'preset' | 'mcpdict' | BuiltinDictionary['kind'];
  builtin?: BuiltinDictionary;
  keywords?: string;
  roleBadge?: string;
  isMcpPinned?: boolean;
}

export const MCPDICT_HUB_ID = 'mcpdict:hub';

interface EntryDraft {
  mode: 'edit' | 'add' | 'copy';
  row?: DictionaryRow;
  baseIpa: string;
  unit: number;
  editedUnits: Record<number, string>;
  word: string;
  ipa: string;
  note: string;
  tone: string;
  language: LexiconLang;
  standard: string;
}

const DEFAULT_DICTIONARY_ID = 'mandarin:UntPhesoca宽';
const selectedKey = 'vocalcut.pronunciation.active';
const pageSize = 32;
const initialSource = () => {
  try {
    const raw = localStorage.getItem(selectedKey) ?? localStorage.getItem('vocalcut.dialect.active');
    if (!raw) return null;
    return resolveLegacyDictionaryId(raw) ?? raw;
  } catch {
    return null;
  }
};
function buildBuiltinSources(): DictionarySource[] {
  return [
    ...mandarinDictionaryOptions.map(({ value, label }): DictionarySource => ({
      id: 'mandarin:' + value, name: label, kind: 'mandarin', builtin: { kind: 'mandarin', standard: value },
    })),
    { id: 'english', name: t('research.dict.builtin.english'), kind: 'english', builtin: { kind: 'english' } },
    { id: 'kana', name: t('research.dict.builtin.kana'), kind: 'kana', builtin: { kind: 'kana' } },
    { id: 'japanese', name: t('research.dict.builtin.japanese'), kind: 'japanese', builtin: { kind: 'japanese' } },
    { id: BUILTIN_KOREAN_ID, name: t('research.dict.builtin.korean'), kind: 'korean', builtin: { kind: 'korean' } },
    { id: BUILTIN_FULL_CANTONESE_ID, name: t('research.dict.builtin.cantonese'), kind: 'cantonese', builtin: { kind: 'cantonese' } },
  ];
}
function buildHistoricalBuiltinSources(): DictionarySource[] {
  return HISTORICAL_CHINESE_SCHEMES.map((scheme): DictionarySource => ({
    id: scheme.dictId,
    name: localizedHistoricalSchemeName(scheme.id, scheme.name),
    kind: 'historical',
    builtin: { kind: 'historical', schemeId: scheme.id },
  }));
}
function buildSiniticBuiltinSources(): DictionarySource[] {
  return SINITIC_DIALECT_SCHEMES.map((scheme): DictionarySource => ({
    id: scheme.dictId,
    name: localizedSiniticDialectName(scheme.id, scheme.name),
    kind: 'sinitic',
    builtin: { kind: 'sinitic', dialectId: scheme.id },
  }));
}

function uniqueName(base: string, names: readonly string[]): string {
  let name = base;
  for (let n = 2; names.includes(name); n++) name = `${base} · ${n}`;
  return name;
}

function storedDialectProfile(id: string): SavedDialect | undefined {
  const saved = savedDialects.value.find(item => item.id === id);
  if (saved?.updatedAt) return saved;
  if (!saved && !Object.hasOwn(DIALECT_PACKS, id) && id !== 'new') return undefined;
  const profile = saved ?? builtInDialectProfile(id);
  // Built-in presets stay clean and read-only; only recover local draft for saved dialects or legacy 'new' draft.
  if (!saved && id !== 'new') return profile;
  const draft = readDialectDraft(id);
  return {
    ...profile,
    name: typeof draft.name === 'string' && draft.name.trim() ? draft.name : profile.name,
    tones: draft.tones?.length ? draft.tones : profile.tones,
    sandhi: Array.isArray(draft.sandhi) ? draft.sandhi : profile.sandhi,
    lexicon: Array.isArray(draft.lexicon) ? draft.lexicon : profile.lexicon,
    poseSetId: draft.poseSetId ?? profile.poseSetId,
    pitchRangeHz: draft.pitchRangeHz ?? profile.pitchRangeHz,
  };
}

export function buildDialectGroupSources(
  saved: readonly SavedDialect[],
  hasLegacyDraft: boolean,
): DictionarySource[] {
  return [
    ...saved.map(pack => ({ id: pack.id, name: pack.name, kind: 'dialect' as const })),
    {
      id: 'yue',
      name: DIALECT_PACKS.yue.name,
      kind: 'preset' as const,
      roleBadge: t('research.dict.role.toneDemo'),
      keywords: '粤语 广州话 测试示例 自建方言 调型 变调 示例 cantonese tone sandhi demo',
    },
    ...(hasLegacyDraft ? [{ id: 'new', name: t('research.dict.legacyDraft'), kind: 'preset' as const }] : []),
  ];
}

export function usePronunciationDictionaries() {
  const store = useWorkbenchStore();
  const isStaticWeb = isStaticWebMode();
  const libraryQuery = ref('');

  const defaultBuiltinSources = computed<DictionarySource[]>(() => buildBuiltinSources());
  const allBuiltinSources = computed<DictionarySource[]>(() => [
    ...defaultBuiltinSources.value,
    ...buildHistoricalBuiltinSources(),
    ...buildSiniticBuiltinSources(),
  ]);

  const allDialectGroupSources = computed<DictionarySource[]>(() =>
    buildDialectGroupSources(savedDialects.value, Boolean(readDialectDraft('new').tones?.length)),
  );

  const historicalSourcesAll = computed<DictionarySource[]>(() =>
    HISTORICAL_CHINESE_SCHEMES.map((scheme): DictionarySource => {
      const locName = localizedHistoricalSchemeName(scheme.id, scheme.name);
      const locShort = localizedHistoricalSchemeShort(scheme.id, scheme.shortLabel);
      const locDesc = localizedHistoricalSchemeDesc(scheme.id, scheme.description);
      return {
        id: scheme.dictId,
        name: locName,
        kind: 'historical',
        builtin: { kind: 'historical', schemeId: scheme.id },
        keywords: `${scheme.name} ${scheme.shortLabel} ${locShort} ${scheme.defaultAliases.join(' ')} ${scheme.storageKind === 'qieyun' ? '切韵音系 广韵 qieyun guangyun ' : ''}${scheme.description} ${locDesc}`,
      };
    }),
  );
  const siniticSourcesAll = computed<DictionarySource[]>(() =>
    SINITIC_DIALECT_SCHEMES.map((scheme): DictionarySource => {
      const locName = localizedSiniticDialectName(scheme.id, scheme.name);
      const locShort = localizedSiniticDialectShort(scheme.id, scheme.shortLabel);
      const locDesc = localizedSiniticDialectDesc(scheme.id, scheme.description);
      return {
        id: scheme.dictId,
        name: locName,
        kind: 'sinitic',
        builtin: { kind: 'sinitic', dialectId: scheme.id },
        keywords: `${scheme.name} ${scheme.shortLabel} ${locShort} ${scheme.defaultAliases.join(' ')} ${scheme.description} ${locDesc}`,
      };
    }),
  );

  const supersededSources = computed<DictionarySource[]>(() => {
    const sup = supersededBuiltinDictIds.value;
    if (!sup.size) return [];
    return [
      ...historicalSourcesAll.value,
      ...siniticSourcesAll.value,
      ...allDialectGroupSources.value,
    ].filter((item) => sup.has(item.id));
  });

  function personalRoleBadge(b: (typeof userLexiconBooks.value)[number]): string | undefined {
    if (isPinnedMcpDictBook(b)) return t('research.dict.role.mcpPinned');
    if (isCustomOcRuleBook(b)) return t('research.dict.role.ocRule');
    if (isMcpHistoricalBook(b) || b.baseDictionaryId === 'external:ltc') return t('research.dict.role.extHist');
    if (isMcpDictBook(b) || b.baseDictionaryId === 'external:sinitic') return t('research.dict.role.extDialect');
    return undefined;
  }

  function mapManagedToSource(info: ReturnType<typeof listAllPinnedDictionaries>[number]): DictionarySource {
    if (info.kind === 'personal') {
      const b = userLexiconBooks.value.find((item) => item.id === info.id);
      const isMcp = isPinnedMcpDictBook(b);
      return {
        id: info.id,
        name: info.name,
        kind: 'personal',
        builtin: b?.baseDictionaryId ? allBuiltinSources.value.find((s) => s.id === b.baseDictionaryId)?.builtin : undefined,
        keywords: info.keywords,
        isMcpPinned: isMcp,
        roleBadge: isMcp ? t('research.dict.role.pinned') : (personalRoleBadge(b!) ?? t('research.dict.role.pinned')),
      };
    }
    if (info.kind === 'dialect' || info.kind === 'preset') {
      return {
        id: info.id,
        name: info.name,
        kind: info.kind,
        keywords: info.keywords,
        roleBadge: t('research.dict.role.frequent'),
      };
    }
    const matchedBuiltin = allBuiltinSources.value.find((s) => s.id === info.id);
    if (matchedBuiltin) {
      return { ...matchedBuiltin, roleBadge: t('research.dict.role.frequent') };
    }
    return {
      id: info.id,
      name: info.name,
      kind: 'mandarin',
      builtin: info.builtin,
      keywords: info.keywords,
      roleBadge: t('research.dict.role.frequent'),
    };
  }

  const allPinnedSources = computed<DictionarySource[]>(() =>
    listAllPinnedDictionaries().map(mapManagedToSource),
  );

  const pinnedIdSet = computed<Set<string>>(() =>
    new Set(allPinnedSources.value.map((s) => s.id)),
  );

  const rawGroups = computed<Array<{
    kind: 'mcpdict' | 'personal' | 'builtin' | 'historical' | 'sinitic' | 'dialect';
    title: string;
    collapsible: boolean;
    sources: DictionarySource[];
  }>>(() => {
    const sup = supersededBuiltinDictIds.value;
    const pinned = pinnedIdSet.value;
    return [
      {
        kind: 'mcpdict' as const,
        title: t('research.dict.group.mcp'),
        collapsible: false,
        sources: [
          {
            id: MCPDICT_HUB_ID,
            name: t('research.dict.mcp.name'),
            kind: 'mcpdict' as const,
            keywords: 'mcpdict 汉字音典 多方言 上古音 中古音 广韵 中原音韵 老国音 白沙 郑张 官方仓库 dialect historical',
          },
        ],
      },
      {
        kind: 'personal' as const,
        title: t('research.dict.group.personal'),
        collapsible: false,
        sources: userLexiconBooks.value
          .filter((b) => !pinned.has(b.id))
          .map((book) => ({
            id: book.id,
            name: book.name,
            kind: 'personal' as const,
            builtin: allBuiltinSources.value.find(item => item.id === book.baseDictionaryId)?.builtin,
            keywords: `${book.sourceMeta?.region ?? ''} ${book.sourceMeta?.partition ?? ''} ${(book.callAliases ?? []).join(' ')}`,
            roleBadge: personalRoleBadge(book),
          })),
      },
      {
        kind: 'dialect' as const,
        title: t('research.dict.group.dialect'),
        collapsible: false,
        sources: allDialectGroupSources.value,
      },
      { kind: 'builtin' as const, title: t('research.dict.group.builtin'), collapsible: false, sources: defaultBuiltinSources.value },
      {
        kind: 'historical' as const,
        title: t('research.dict.group.historical'),
        collapsible: true,
        sources: historicalSourcesAll.value.filter((item) => !sup.has(item.id)),
      },
      {
        kind: 'sinitic' as const,
        title: t('research.dict.group.sinitic'),
        collapsible: true,
        sources: siniticSourcesAll.value.filter((item) => !sup.has(item.id)),
      },
    ];
  });

  const groups = computed(() => {
    const q = libraryQuery.value.trim().normalize('NFC').toLowerCase();
    if (!q) return rawGroups.value;
    return rawGroups.value
      .map((g) => ({
        ...g,
        sources: g.sources.filter((item) =>
          `${item.name} ${item.id} ${item.keywords ?? ''}`.normalize('NFC').toLowerCase().includes(q),
        ),
      }))
      .filter((g) => g.sources.length > 0 || g.kind === 'mcpdict');
  });

  const pinnedSidebarSources = computed<DictionarySource[]>(() => {
    const q = libraryQuery.value.trim().normalize('NFC').toLowerCase();
    if (!q) return allPinnedSources.value;
    return allPinnedSources.value.filter((item) =>
      `${item.name} ${item.id} ${item.keywords ?? ''}`.normalize('NFC').toLowerCase().includes(q),
    );
  });

  function togglePinSource(dictId: string): boolean {
    const bookTarget = userLexiconBooks.value.find((b) => b.id === dictId);
    if (isPinnedMcpDictBook(bookTarget)) {
      requestUnpinMcpDialect(dictId);
      return false;
    }
    return togglePinnedDictionary(dictId);
  }

  const selectedId = ref(initialSource() ?? DEFAULT_DICTIONARY_ID);
  const source = computed<DictionarySource>(() => {
    const all = [
      ...allPinnedSources.value,
      ...rawGroups.value.flatMap(group => group.sources),
      ...supersededSources.value,
    ];
    return all.find(item => item.id === selectedId.value)
      ?? all.find(item => item.id === DEFAULT_DICTIONARY_ID)
      ?? all.find(item => item.kind !== 'mcpdict')
      ?? rawGroups.value[0].sources[0];
  });
  const isMcpDictHub = computed(() => source.value.id === MCPDICT_HUB_ID);
  const book = computed(() => userLexiconBooks.value.find(item => item.id === source.value.id));
  const dialect = computed(() => ['preset', 'dialect'].includes(source.value.kind) ? storedDialectProfile(source.value.id) : undefined);
  const selectedHistoricalMeta = computed(() => {
    const hid = source.value.builtin?.kind === 'historical' ? source.value.builtin.schemeId : undefined;
    const found = hid ? HISTORICAL_CHINESE_SCHEMES.find((s) => s.id === hid) : undefined;
    if (!found) return undefined;
    return {
      ...found,
      name: localizedHistoricalSchemeName(found.id, found.name),
      shortLabel: localizedHistoricalSchemeShort(found.id, found.shortLabel),
      description: localizedHistoricalSchemeDesc(found.id, found.description),
    };
  });
  const selectedSiniticMeta = computed(() => {
    const did = source.value.builtin?.kind === 'sinitic' ? source.value.builtin.dialectId : undefined;
    const found = did ? SINITIC_DIALECT_SCHEMES.find((s) => s.id === did) : undefined;
    if (!found) return undefined;
    return {
      ...found,
      name: localizedSiniticDialectName(found.id, found.name),
      shortLabel: localizedSiniticDialectShort(found.id, found.shortLabel),
      description: localizedSiniticDialectDesc(found.id, found.description),
      phonologyNote: localizedSiniticDialectPhonology(found.id, found.phonologyNote),
      license: localizedSiniticDialectLicense(found.id, found.license),
    };
  });
  const selectedCitations = computed(() =>
    resolveDictionaryCitations({
      id: source.value.id,
      kind: source.value.kind,
      name: source.value.name,
      book: book.value,
      dialect: dialect.value,
      historicalSchemeId:
        source.value.builtin?.schemeId ??
        historicalSchemeFromDictionaryId(book.value?.baseDictionaryId) ??
        undefined,
      siniticDialectId:
        source.value.builtin?.dialectId ??
        siniticDialectFromDictionaryId(book.value?.baseDictionaryId) ??
        undefined,
      mandarinStandard:
        source.value.builtin?.standard ??
        mandarinStandardFromDictionaryId(book.value?.baseDictionaryId),
    }),
  );
  const currentPersonal = activeUserLexiconBook;
  const personalOnly = ref(false);
  const builtinEditing = computed(() => source.value.builtin && !(book.value && personalOnly.value) ? source.value.builtin : undefined);
  const catalog = shallowRef<DictionaryCatalog>();
  const loading = ref(false);
  const catalogError = ref('');
  const query = ref('');
  const searchMode = ref<'word' | 'ipa'>('word');
  const appliedFilter = ref({ query: '', mode: 'word' });
  const page = ref(0);
  const draft = ref<EntryDraft | null>(null);
  const changeScope = ref<'single' | 'batch'>('single');
  const batch = shallowRef<{ row: DictionaryRow; indexes: number[] }[]>();
  const scanning = ref(false);
  const scanProgress = ref(0);
  let scanSequence = 0;
  let catalogSequence = 0;
  let importSequence = 0;
  let saveEntrySequence = 0;
  let saveRuleSequence = 0;
  let disposed = false;

  const localRows = computed<DictionaryRow[]>(() => {
    if (book.value) return Object.values(book.value.entries).map(entry => ({
      id: entry.key,
      word: entry.word,
      ipa: entry.ipaJoined,
      variants: entry.altIpas?.length ? [entry.ipaJoined, ...entry.altIpas] : undefined,
      note: entry.note,
      tone: entry.toneLevels,
      entry,
    }));
    return (dialect.value?.lexicon ?? []).map((row, index) => ({
      id: String(index), word: row.text, ipa: row.ipa, note: row.note, tone: row.tone, dialectEntry: row,
    }));
  });
  const hasRuleCatalog = computed(() => Boolean(book.value?.customOcRules && !personalOnly.value && catalog.value));
  const indexedLocalRows = computed(() => new Map(localRows.value.map(row => [row.id, row])));
  function readRow(id: string): DictionaryRow | undefined {
    const builtin = builtinEditing.value;
    if (builtin) {
      const row = catalog.value?.read(id);
      return row ? effectiveBuiltinRow(row, builtin, book.value ?? currentPersonal.value) : undefined;
    }
    if (hasRuleCatalog.value) {
      return catalog.value?.read(id) ?? indexedLocalRows.value.get(id);
    }
    return indexedLocalRows.value.get(id);
  }
  const rowKeys = computed(() => (builtinEditing.value || hasRuleCatalog.value) && catalog.value ? catalog.value.keys : localRows.value.map(row => row.id));
  const filteredKeys = computed(() => {
    const filter = appliedFilter.value.query.trim();
    if (!filter) return rowKeys.value;
    const key = ((builtinEditing.value || hasRuleCatalog.value) ? catalog.value?.query(filter) : undefined) ?? filter.normalize('NFC').toLowerCase();
    if ((builtinEditing.value || hasRuleCatalog.value) && catalog.value && appliedFilter.value.mode === 'word') {
      const rank = (id: string) => id === key ? 0 : id.startsWith(key) ? 1 : 2;
      return rowKeys.value.filter(id => id.includes(key)).sort((a, b) => rank(a) - rank(b));
    }
    return rowKeys.value.filter(id => {
      const row = readRow(id);
      const haystack = appliedFilter.value.mode === 'ipa' ? row?.ipa : `${row?.word ?? ''} ${row?.note ?? ''}`;
      return haystack?.normalize('NFC').toLowerCase().includes(key);
    });
  });
  const pageCount = computed(() => Math.max(1, Math.ceil(filteredKeys.value.length / pageSize)));
  const visibleRows = computed(() => filteredKeys.value.slice(page.value * pageSize, (page.value + 1) * pageSize)
    .map(readRow).filter((row): row is DictionaryRow => Boolean(row)));
  const editorUnits = computed(() => dictionaryIpaUnits(draft.value?.baseIpa ?? ''));
  const pendingUnitEdits = computed<Record<number, string>>(() => {
    const entry = draft.value;
    if (!entry || entry.mode !== 'edit') return {};
    const edits: Record<number, string> = { ...entry.editedUnits };
    const original = editorUnits.value[entry.unit] ?? '';
    if (entry.ipa.trim() !== original.trim()) edits[entry.unit] = entry.ipa;
    else delete edits[entry.unit];
    return edits;
  });
  const draftPreviewIpa = computed(() => {
    const entry = draft.value;
    if (!entry) return '';
    if (entry.mode !== 'edit') return entry.ipa.trim();
    let updated = entry.baseIpa;
    const edits = pendingUnitEdits.value;
    for (const [idxStr, replacement] of Object.entries(edits)) {
      if (replacement.trim()) updated = replaceDictionaryUnits(updated, [Number(idxStr)], replacement, false);
    }
    return updated.trim().replace(/^[\[［]|[\]］]$/gu, '');
  });
  const matchCount = computed(() => batch.value?.reduce((count, match) => count + match.indexes.length, 0));

  function clearBatch() {
    scanSequence++;
    scanning.value = false;
    scanProgress.value = 0;
    batch.value = undefined;
  }
  function clearEditor() {
    saveEntrySequence++;
    draft.value = null;
    changeScope.value = 'single';
    clearBatch();
  }
  function selectDictionary(id: string) {
    if (id.startsWith('mcp:')) {
      const langKey = id.slice(4);
      const pinned = findPinnedMcpDictBook(langKey);
      if (pinned) {
        selectedId.value = pinned.id;
        return;
      }
      selectedId.value = MCPDICT_HUB_ID;
      mcpSelectedLangKey.value = langKey;
      return;
    }
    const resolved = resolveLegacyDictionaryId(id);
    selectedId.value = resolved ?? id;
  }
  function applySearch() {
    page.value = 0;
    appliedFilter.value = { query: query.value, mode: searchMode.value };
  }
  watch(searchMode, () => {
    if (query.value.trim()) applySearch();
    else appliedFilter.value = { query: '', mode: searchMode.value };
  });
  watch(pageCount, count => { page.value = Math.min(page.value, count - 1); });
  watch([() => source.value.id, () => book.value?.customOcRules], async ([id, customRules], prev) => {
    const prevId = prev?.[0];
    const idChanged = id !== prevId;
    const sequence = ++catalogSequence;
    if (idChanged) {
      clearEditor();
      catalog.value = undefined;
      catalogError.value = '';
      query.value = '';
      searchMode.value = 'word';
      personalOnly.value = false;
      applySearch();
      try { localStorage.setItem(selectedKey, id); } catch { /* The current view remains usable. */ }
    }
    const builtin = source.value.builtin;
    const currentBook = book.value;
    setUiSelectedLexiconBookId(currentBook?.id ?? '');
    if (id === MCPDICT_HUB_ID) {
      catalog.value = undefined;
      loading.value = false;
      if (!isStaticWeb) {
        void initMcpHub();
      }
      return;
    }
    if (currentBook && !isUserLexiconBookLoaded(currentBook.id)) {
      loading.value = true;
      try {
        await ensureUserLexiconBookLoaded(currentBook.id);
      } catch (error) {
        if (sequence === catalogSequence) catalogError.value = error instanceof Error ? error.message : t('research.dict.err.loadLocal');
      }
      if (sequence !== catalogSequence) return;
    }
    const needsRuleCatalog = Boolean(!builtin && currentBook?.customOcRules && customRules);
    loading.value = Boolean(builtin || needsRuleCatalog);
    if (!builtin && !needsRuleCatalog) {
      loading.value = false;
      if (visibleRows.value[0]) openEntry(visibleRows.value[0]);
      return;
    }
    try {
      const loaded = builtin
        ? await loadDictionaryCatalog(builtin)
        : await loadCustomOcRuleCatalog(currentBook!);
      if (sequence === catalogSequence && loaded) {
        catalog.value = loaded;
        if (!draft.value && visibleRows.value[0]) openEntry(visibleRows.value[0]);
      }
    } catch (error) {
      if (sequence === catalogSequence) catalogError.value = error instanceof Error ? error.message : t('research.dict.err.loadLocal');
    } finally {
      if (sequence === catalogSequence) loading.value = false;
    }
  }, { immediate: true });
  watch(changeScope, scope => {
    clearBatch();
    if (scope === 'batch' && rowKeys.value.length <= 2000 && draft.value?.row) {
      void previewBatch();
    }
  });
  watch(personalOnly, () => {
    clearEditor();
    query.value = '';
    applySearch();
  }, { flush: 'sync' });

  function openEntry(row: DictionaryRow, mode: EntryDraft['mode'] = 'edit') {
    clearEditor();
    const isHistoricalBook = isStandaloneHistoricalBook(book.value);
    const isDialectBook = isStandaloneDialectBook(book.value);
    const defaultLang: LexiconLang =
      isHistoricalBook || source.value.kind === 'historical'
        ? 'ltc'
        : (source.value.kind === 'sinitic' || isDialectBook)
          ? 'ipa'
          : detectWordLanguage(row.word);
    draft.value = {
      mode, row, baseIpa: row.ipa, unit: 0, editedUnits: {}, word: row.word, ipa: mode === 'edit' ? dictionaryIpaUnits(row.ipa)[0] ?? '' : row.ipa,
      note: row.note ?? '', tone: row.tone ?? '', language: row.entry?.language ?? defaultLang,
      standard: row.entry?.standard ?? '',
    };
  }
  function addEntry() {
    if (book.value) personalOnly.value = true;
    clearEditor();
    const isHistoricalBook = isStandaloneHistoricalBook(book.value);
    const isDialectBook = isStandaloneDialectBook(book.value);
    const defaultLang: LexiconLang =
      isHistoricalBook
        ? 'ltc'
        : isDialectBook
          ? 'ipa'
          : 'zh';
    draft.value = { mode: 'add', baseIpa: '', unit: 0, editedUnits: {}, word: '', ipa: '', note: '', tone: '', language: defaultLang, standard: '' };
  }
  function selectVariant(ipa: string) {
    if (!draft.value) return;
    draft.value.baseIpa = ipa;
    draft.value.editedUnits = {};
    draft.value.unit = 0;
    draft.value.ipa = editorUnits.value[0] ?? '';
    clearBatch();
  }
  function selectUnit(index: number) {
    if (!draft.value || index === draft.value.unit) return;
    const prevIdx = draft.value.unit;
    const prevOriginal = editorUnits.value[prevIdx] ?? '';
    if (draft.value.ipa.trim() !== prevOriginal.trim()) {
      draft.value.editedUnits = { ...draft.value.editedUnits, [prevIdx]: draft.value.ipa };
    } else if (prevIdx in draft.value.editedUnits) {
      const nextEdits = { ...draft.value.editedUnits };
      delete nextEdits[prevIdx];
      draft.value.editedUnits = nextEdits;
    }
    draft.value.unit = index;
    draft.value.ipa = draft.value.editedUnits[index] ?? editorUnits.value[index] ?? '';
    clearBatch();
    if (changeScope.value === 'batch' && rowKeys.value.length <= 2000 && draft.value.row) {
      void previewBatch();
    }
  }

  async function previewBatch() {
    const entry = draft.value;
    if (!entry?.row) return;
    clearBatch();
    const signature = ipaUnitKey(editorUnits.value[entry.unit] ?? '');
    if (!signature) return;
    const sequence = scanSequence;
    scanning.value = true;
    scanProgress.value = 0;
    const total = Math.max(1, rowKeys.value.length);
    const matches: NonNullable<typeof batch.value> = [];
    for (const [index, id] of rowKeys.value.entries()) {
      if (index % 400 === 0) {
        scanProgress.value = Math.round((index / total) * 100);
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (sequence !== scanSequence) return;
      const row = id === entry.row.id ? { ...entry.row, ipa: entry.baseIpa } : readRow(id);
      if (!row) continue;
      const indexes = dictionaryIpaUnits(row.ipa).flatMap((unit, i) => ipaUnitKey(unit) === signature ? [i] : []);
      if (indexes.length) matches.push({ row, indexes });
    }
    batch.value = matches;
    scanProgress.value = 100;
    scanning.value = false;
  }

  const notifyError = (error: unknown) => store.pushToast(error instanceof Error ? error.message : String(error), 'warning');
  function saveDialectProfile(profile: SavedDialect, copy = false, name?: string): SavedDialect {
    const current = savedDialects.value.find(item => item.id === profile.id);
    const title = name ?? (copy || !current
      ? uniqueName(`${profile.name}${t('research.dict.save.copySuffix')}`, savedDialects.value.map(item => item.name)) : profile.name);
    const saved = saveDialect({ ...profile, name: title }, copy ? undefined : current?.id);
    try { localStorage.removeItem(dialectDraftKey(saved.id)); } catch { /* ignore */ }
    selectDictionary(saved.id);
    return saved;
  }
  function saveDialectTools(profile: SavedDialect, section: 'tone' | 'sandhi' | 'all') {
    try {
      saveDialectProfile(profile);
      const label = section === 'sandhi'
        ? t('research.dict.toast.savedSandhi')
        : section === 'tone'
          ? t('research.dict.toast.savedTone')
          : t('research.dict.toast.savedTools');
      store.pushToast(label, 'success');
    } catch (error) { notifyError(error); }
  }

  function changes(entry: EntryDraft) {
    if (entry.mode !== 'edit' || !entry.row) return [];
    if (changeScope.value === 'batch') return batch.value ?? [];
    return [{ row: { ...entry.row, ipa: entry.baseIpa }, indexes: [entry.unit] }];
  }

  function applyUnitEdits(baseIpa: string, edits: Record<number, string>): string {
    let updated = baseIpa;
    for (const [idxStr, replacement] of Object.entries(edits)) {
      updated = replaceDictionaryUnits(updated, [Number(idxStr)], replacement, false);
    }
    return updated;
  }

  function writeDialectDraft(entry: EntryDraft, profile: SavedDialect) {
    const all = changeScope.value === 'batch';
    const rows = [...profile.lexicon];
    const singleEdits = all ? {} : { ...pendingUnitEdits.value, [entry.unit]: entry.ipa };
    for (const { row, indexes } of changes(entry)) {
      const nextIpa = all ? replaceDictionaryUnits(row.ipa, indexes, entry.ipa, true) : applyUnitEdits(row.ipa, singleEdits);
      const prevRow = rows[Number(row.id)];
      rows[Number(row.id)] = {
        text: all ? row.word : entry.word.trim(),
        ipa: nextIpa,
        note: all ? row.note ?? '' : entry.note.trim(),
        tone: (all ? row.tone : entry.tone.trim()) || undefined,
        ...(prevRow?.prosody && sameDictionaryIpa(nextIpa, prevRow.ipa) ? { prosody: prevRow.prosody } : {}),
      };
    }
    if (entry.mode !== 'edit') rows.push({ text: entry.word.trim(), ipa: entry.ipa.trim(), note: entry.note.trim(), tone: entry.tone.trim() || undefined });
    const rowId = entry.mode === 'edit' ? entry.row?.id : String(rows.length - 1);
    saveDialectProfile({ ...profile, lexicon: rows });
    return rowId;
  }

  function makePersonalChanges(entry: EntryDraft, targetEntries: Record<string, UserLexiconEntry>) {
    const all = changeScope.value === 'batch';
    const builtin = builtinEditing.value;
    const entries: UserLexiconEntry[] = [];
    const singleEdits = all ? {} : { ...pendingUnitEdits.value, [entry.unit]: entry.ipa };
    const append = (word: string, language: LexiconLang, ipa: string, scope: Parameters<typeof personalEntryForReading>[3],
      previous?: UserLexiconEntry, note?: string) => {
      const key = userLexiconEntryKey(word, language, scope);
      const next = personalEntryForReading(word, language, ipa, scope, previous ?? targetEntries[key], note);
      if (!next) throw new Error(t('research.dict.err.checkWordIpa'));
      entries.push(next);
    };
    for (const { row, indexes } of changes(entry)) {
      const updated = all ? replaceDictionaryUnits(row.ipa, indexes, entry.ipa, true) : applyUnitEdits(row.ipa, singleEdits);
      if (builtin) {
        const output = dictionaryIpaUnits(updated);
        const count = dictionaryIpaUnits(row.ipa).length;
        if (builtin.kind === 'cantonese') {
          append(row.word, 'yue', output.join(' '), {});
          continue;
        }
        if (builtin.kind === 'sinitic') {
          const scope = builtInReadingScope(builtin, 0, count);
          append(row.word, 'ipa', output.join(' '), scope);
          continue;
        }
        const choseAlternate = builtin.kind === 'english' && row.id === entry.row?.id && row.ipa !== entry.row.ipa;
        if (choseAlternate) append(row.word, 'en', output.join(''), {});
        const editedIndexes = all ? indexes : Object.keys(singleEdits).map(Number);
        const positions = choseAlternate ? output.map((_, index) => index) : editedIndexes;
        for (const index of positions) {
          const scope = builtInReadingScope(builtin, index, count);
          append(row.word, scope.language, output[index] ?? '', scope);
        }
      } else if (row.entry) {
        const prior = row.entry;
        const language = all ? prior.language : entry.language;
        append(all ? row.word : entry.word, language, updated, {
          standard: (language === 'zh' || language === 'ltc' || language === 'ipa') ? (all ? prior.standard : entry.standard || undefined) : undefined,
          syllableIndex: language === prior.language ? prior.syllableIndex : undefined,
          syllableCount: language === prior.language ? prior.syllableCount : undefined,
        }, prior, all ? row.note : entry.note.trim());
      } else if (book.value?.customOcRules) {
        append(all ? row.word : entry.word, 'ltc', updated, {}, undefined, all ? row.note : entry.note.trim());
      }
    }
    if (entry.mode !== 'edit') append(entry.word, entry.language, entry.ipa, {
      standard: (entry.language === 'zh' || entry.language === 'ltc' || entry.language === 'ipa') ? entry.standard || undefined : undefined,
      syllableIndex: entry.row?.entry?.syllableIndex, syllableCount: entry.row?.entry?.syllableCount,
    }, entry.mode === 'copy' ? entry.row?.entry : undefined, entry.note.trim());
    return entries;
  }

  async function saveEntry(profile = dialect.value) {
    const entry = draft.value;
    if (!entry) return;
    const seq = ++saveEntrySequence;
    const all = changeScope.value === 'batch';
    try {
      const requireSingleUnit = entry.mode === 'edit' && (all || editorUnits.value.length > 1 || Boolean(builtinEditing.value));
      const allUnitValues = entry.mode === 'edit' && !all
        ? Object.values({ ...pendingUnitEdits.value, [entry.unit]: entry.ipa })
        : [entry.ipa];
      if (!entry.word.trim() || allUnitValues.some(val => !isDictionaryIpa(val))
        || (requireSingleUnit && allUnitValues.some(val => dictionaryIpaUnits(val).length !== 1))) {
        throw new Error(requireSingleUnit ? t('research.dict.err.singleUnitIpa') : t('research.dict.err.validWordIpa'));
      }
      if (all && !matchCount.value) throw new Error(t('research.dict.err.previewBatchFirst'));
      let rowId: string | undefined;
      if (profile) {
        rowId = writeDialectDraft(entry, profile);
      } else {
        const target = book.value ?? currentPersonal.value;
        const entries = makePersonalChanges(entry, target.entries);
        const previousKey = entry.mode === 'edit' ? entry.row?.entry?.key : undefined;
        if (!all && !builtinEditing.value && entries.some(next => next.key !== previousKey && target.entries[next.key])) {
          throw new Error(t('research.dict.err.dupEntry'));
        }
        if (!entries.length || !writeUserLexiconEntries(target.id, entries,
          previousKey && !all && previousKey !== entries[0].key ? [previousKey] : [])) throw new Error(t('research.dict.err.writePersonalStorage'));
        if (target.customOcRules && !personalOnly.value) {
          const refreshed = await loadCustomOcRuleCatalog(target);
          if (disposed || seq !== saveEntrySequence) return;
          if (refreshed) catalog.value = refreshed;
          rowId = entry.word.trim();
        } else {
          rowId = builtinEditing.value ? entry.row?.id : entries[0].key;
        }
      }
      const affected = all ? matchCount.value : 1;
      clearEditor();
      saveEntrySequence = seq;
      await nextTick();
      if (disposed || seq !== saveEntrySequence) return;
      const row = rowId ? readRow(rowId) : undefined;
      if (row) openEntry(row);
      store.pushToast(t('research.dict.toast.savedReadings', { count: affected }), 'success');
    } catch (error) {
      if (!disposed && seq === saveEntrySequence) notifyError(error);
    }
  }

  const nameDialog = ref<{ kind: 'personal' | 'dialect' | 'rename'; value: string }>();
  function beginCreate(kind: 'personal' | 'dialect') { nameDialog.value = { kind, value: '' }; }
  function beginRename() { nameDialog.value = { kind: 'rename', value: source.value.name }; }
  function submitName(profile = dialect.value) {
    const prompt = nameDialog.value;
    const name = prompt?.value.trim();
    if (!prompt || !name) return;
    try {
      if (prompt.kind === 'dialect') {
        saveDialectProfile(builtInDialectProfile('new'), true, name);
      } else if (prompt.kind === 'rename' && profile) {
        saveDialectProfile(profile, false, name);
      } else if (prompt.kind === 'rename' && book.value) {
        if (!renameUserLexiconBook(book.value.id, name)) throw new Error(t('research.dict.err.nameExistsOrStorage'));
      } else {
        const id = createUserLexiconBook(name);
        if (!id) throw new Error(t('research.dict.err.nameExistsOrStorage'));
        selectDictionary(id);
      }
      nameDialog.value = undefined;
      store.pushToast(t('research.dict.toast.savedBook', { name }), 'success');
    } catch (error) { notifyError(error); }
  }
  async function copyDictionary(profile = dialect.value) {
    try {
      if (profile) {
        const copy = saveDialectProfile(profile, true);
        store.pushToast(t('research.dict.toast.copiedBook', { name: copy.name }), 'success');
        return;
      }
      const targetBook = book.value;
      const targetSourceId = source.value.id;
      const targetSourceName = source.value.name;
      if (targetBook && !isUserLexiconBookLoaded(targetBook.id)) {
        await ensureUserLexiconBookLoaded(targetBook.id);
        if (disposed || source.value.id !== targetSourceId) return;
      }
      const name = uniqueName(`${targetSourceName}${t('research.dict.save.copySuffix')}`, userLexiconBooks.value.map(item => item.name));
      const id = createUserLexiconBook(name, targetBook?.id, targetBook ? undefined : targetSourceId, false);
      if (!id) throw new Error(t('research.dict.err.copyStorage'));
      selectDictionary(id);
      store.pushToast(t('research.dict.toast.copiedBook', { name }), 'success');
    } catch (error) { notifyError(error); }
  }
  const canSetPersonalActive = computed(() => Boolean(book.value && isPersonalOverrideBook(book.value)));

  const defaultRouteRole = computed<'ltc' | 'dialect' | null>(() => {
    if (source.value.id === MCPDICT_HUB_ID) return null;
    if (source.value.kind === 'historical' || isStandaloneHistoricalBook(book.value)) return 'ltc';
    if (
      (source.value.kind === 'sinitic' && !selectedSiniticMeta.value?.catalogOnly)
      || source.value.kind === 'dialect'
      || isStandaloneDialectBook(book.value)
    ) {
      return 'dialect';
    }
    return null;
  });

  const isDefaultRouteActive = computed(() => {
    if (defaultRouteRole.value === 'ltc') return dictionaryPrefs.value.ltcDictionaryId === source.value.id;
    if (defaultRouteRole.value === 'dialect') return dictionaryPrefs.value.dialectPackId === source.value.id;
    return false;
  });

  function useSelectedBook() {
    if (!book.value || !isPersonalOverrideBook(book.value)) return;
    const standard = source.value.builtin?.standard;
    updateDictionaryPrefs({ activeBookId: book.value.id, ...(standard ? { zhStandard: standard } : {}) });
    store.pushToast(t('research.dict.toast.activePersonal', { name: book.value.name }), 'success');
  }

  function setAsDefaultRoute() {
    const role = defaultRouteRole.value;
    if (!role) return;
    if (role === 'ltc') {
      updateDictionaryPrefs({ ltcDictionaryId: source.value.id });
      store.pushToast(t('research.dict.toast.defaultHistorical', { name: source.value.name }), 'success');
      return;
    }
    updateDictionaryPrefs({ dialectPackId: source.value.id });
    store.pushToast(t('research.dict.toast.defaultDialect', { name: source.value.name }), 'success');
  }

  function selectMcpHotDialect(keyword: string): void {
    const clean = keyword.trim();
    mcpActiveChar.value = '';
    mcpLookupResult.value = null;
    mcpSelectedFacet.value = '';
    mcpHistoryOnly.value = false;
    mcpPinnedOnly.value = false;
    mcpDialectQuery.value = mcpDialectQuery.value.trim() === clean ? '' : clean;
    void loadMcpCatalog(false);
  }

  function openMcpUpgradeSearch(keyword: string): void {
    selectDictionary(MCPDICT_HUB_ID);
    mcpSourceMode.value = !isStaticWeb && mcpStatus.value.mounted ? 'local' : 'remote';
    mcpActiveChar.value = '';
    mcpLookupResult.value = null;
    mcpRemotePreviewItem.value = null;
    mcpSelectedFacet.value = '';
    mcpHistoryOnly.value = true;
    mcpHideBuiltinDups.value = false;
    mcpPinnedOnly.value = false;
    mcpDialectQuery.value = keyword;
    void (mcpSourceMode.value === 'remote' ? ensureRemoteMcpCatalog(false) : loadMcpCatalog(false));
  }

  const deletion = ref<{ type: 'dictionary' | 'entry'; id: string; label: string }>();
  function beginDelete(type: 'dictionary' | 'entry') {
    if (type === 'dictionary') deletion.value = { type, id: source.value.id, label: source.value.name };
    else if (draft.value?.row) deletion.value = { type, id: draft.value.row.id, label: draft.value.row.word };
  }
  function confirmDelete(profile = dialect.value) {
    const request = deletion.value;
    if (!request) return;
    try {
      if (request.type === 'dictionary') {
        const isPersonal = Boolean(book.value);
        const deleted = isPersonal ? deleteUserLexiconBook(request.id) : deleteDialect(request.id);
        if (!deleted) throw new Error(t('research.dict.err.deleteKeepOne'));
        removeAliasesForDeletedDictionary(request.id);
        const prefsPatch: Partial<typeof dictionaryPrefs.value> = {};
        if (dictionaryPrefs.value.zhDictionaryId === request.id) {
          prefsPatch.zhDictionaryId = `mandarin:${dictionaryPrefs.value.zhStandard}`;
        }
        if (dictionaryPrefs.value.enDictionaryId === request.id) {
          prefsPatch.enDictionaryId = 'english';
        }
        if (dictionaryPrefs.value.jaDictionaryId === request.id) {
          prefsPatch.jaDictionaryId = 'japanese';
        }
        if (dictionaryPrefs.value.koDictionaryId === request.id) {
          prefsPatch.koDictionaryId = BUILTIN_KOREAN_ID;
        }
        if (dictionaryPrefs.value.yueDictionaryId === request.id) {
          prefsPatch.yueDictionaryId = '';
        }
        if (dictionaryPrefs.value.ltcDictionaryId === request.id) {
          prefsPatch.ltcDictionaryId = DEFAULT_HISTORICAL_CHINESE_ID;
        }
        if (dictionaryPrefs.value.dialectPackId === request.id) {
          prefsPatch.dialectPackId = '';
        }
        if (Object.keys(prefsPatch).length > 0) {
          updateDictionaryPrefs(prefsPatch);
        }
        if (activeDictionaryEntryTarget.value?.sourceId === request.id) {
          activeDictionaryEntryTarget.value = null;
        }
        if (!isPersonal) {
          try { localStorage.removeItem(dialectDraftKey(request.id)); } catch { /* The dictionary was removed from its library. */ }
        }
        selectDictionary(activeUserLexiconBook.value.id);
      } else if (book.value) {
        if (!removeUserLexiconEntry(request.id, book.value.id)) throw new Error(t('research.dict.err.deleteEntry'));
        if (activeDictionaryEntryTarget.value?.sourceId === book.value.id && activeDictionaryEntryTarget.value.rowId === request.id) {
          activeDictionaryEntryTarget.value = null;
        }
      } else if (profile && source.value.kind === 'dialect') {
        saveDialectProfile({ ...profile, lexicon: profile.lexicon.filter((_, index) => String(index) !== request.id) });
        if (activeDictionaryEntryTarget.value?.sourceId === profile.id && activeDictionaryEntryTarget.value.rowId === request.id) {
          activeDictionaryEntryTarget.value = null;
        }
      } else {
        throw new Error(t('research.dict.err.deleteEditableOnly'));
      }
      clearEditor();
      deletion.value = undefined;
      store.pushToast(t('research.dict.toast.deleted', { label: request.label }), 'success');
    } catch (error) { notifyError(error); }
  }

  async function exportDictionary(profile = dialect.value) {
    if (!profile && !book.value) return;
    const name = source.value.name.replace(/[\\/:*?"<>|]/gu, '_');
    const customAliases = getDictionaryCustomAliases(source.value.id);
    if (profile) {
      const cleanProfile: SavedDialect = { ...profile };
      if (customAliases.length) cleanProfile.callAliases = customAliases;
      else delete cleanProfile.callAliases;
      downloadTextFile(
        name + '.json',
        exportDialectDictionary(cleanProfile),
      );
      return;
    }
    const exportBook = book.value;
    if (exportBook) {
      try {
        if (!isUserLexiconBookLoaded(exportBook.id)) {
          await ensureUserLexiconBookLoaded(exportBook.id);
          if (disposed) return;
        }
        const exported = JSON.parse(exportUserLexiconJson(exportBook.id)) as { book?: { callAliases?: string[] } };
        if (exported.book) {
          if (customAliases.length) exported.book.callAliases = customAliases;
          else delete exported.book.callAliases;
        }
        downloadTextFile(name + '.json', JSON.stringify(exported, null, 2));
        if (exportBook.externalNotice) {
          store.pushToast(t('research.dict.toast.copyrightWarn'), 'warning', 5000);
        }
      } catch (error) {
        if (!disposed) notifyError(error);
      }
    }
  }

  function downloadImportExample() {
    const rows = ['字词,IPA,备注,调类', '詩,si˥˥,广州粤语,55', '史,si˧˥,广州粤语,35'];
    downloadTextFile(t('research.dict.csvSampleFile'), '\uFEFF' + rows.join('\r\n') + '\r\n', 'text/csv;charset=utf-8');
  }

  const importError = ref('');
  const importBusy = ref(false);
  const cachedTradVariants = shallowRef<ReadonlyMap<string, readonly string[]>>();
  const tableImport = ref<{
    name: string;
    rows: string[][];
    header: boolean;
    columns: number[];
    kind: 'personal' | 'dialect';
    profile?: SavedDialect;
    mode?: 'table' | 'historical' | 'dialect-byod';
    preset: HistoricalNotationPreset;
    dialectPreset: DialectByodPreset;
    expandTradVariants: boolean;
    languages: string[];
    selectedLanguageId: string;
    detectedLicense?: string;
    rimeHeaderNotice?: string;
    symbolPatches: Record<string, string>;
    historicalParsed?: HistoricalTableParseResult;
    dialectParsed?: DialectByodParseResult;
  }>();
  function cancelTableImport() {
    importSequence++;
    importBusy.value = false;
    tableImport.value = undefined;
    importError.value = '';
  }

  async function ensureTradVariants(): Promise<ReadonlyMap<string, readonly string[]> | undefined> {
    if (cachedTradVariants.value) return cachedTradVariants.value;
    try {
      const loaded = await loadTraditionalToVariantsMap();
      cachedTradVariants.value = loaded;
      return loaded;
    } catch {
      return undefined;
    }
  }

  async function reparseHistoricalImport() {
    const t = tableImport.value;
    if (!t || t.mode !== 'historical') return;
    const seq = ++importSequence;
    importError.value = '';
    const tradMap = t.expandTradVariants ? await ensureTradVariants() : undefined;
    if (disposed || seq !== importSequence || tableImport.value !== t) return;
    try {
      const parsed = parseHistoricalTable(t.rows, {
        preset: t.preset,
        wordCol: t.columns[0],
        ocCol: t.columns[1],
        glossCol: t.columns[2],
        langCol: t.columns[3],
        hasHeader: t.header,
        selectedLanguageId: t.selectedLanguageId || undefined,
        customSymbolMap: t.symbolPatches,
        expandTradVariants: t.expandTradVariants,
        tradToVariants: tradMap,
        detectedLicense: t.detectedLicense,
      });
      t.historicalParsed = parsed;
    } catch (error) {
      t.historicalParsed = undefined;
      importError.value = error instanceof Error ? error.message : String(error);
    }
  }

  function saveHistoricalSymbolPatches() {
    const tbl = tableImport.value;
    if (!tbl) return;
    saveSymbolPatches(tbl.symbolPatches);
    store.pushToast(t('research.dict.toast.savedHistPatch'), 'success', 2600);
  }

  async function reparseDialectByodImport() {
    const tbl = tableImport.value;
    if (!tbl || tbl.mode !== 'dialect-byod') return;
    const seq = ++importSequence;
    importError.value = '';
    const tradMap = tbl.expandTradVariants ? await ensureTradVariants() : undefined;
    if (disposed || seq !== importSequence || tableImport.value !== tbl) return;
    try {
      const combinedNotice = [tbl.rimeHeaderNotice, tbl.detectedLicense].filter(Boolean).join('；') || undefined;
      const parsed = parseDialectByodTable(tbl.rows, {
        preset: tbl.dialectPreset,
        wordCol: tbl.columns[0],
        readingCol: tbl.columns[1],
        noteCol: tbl.columns[2],
        hasHeader: tbl.header,
        customSymbolMap: tbl.symbolPatches,
        expandTradVariants: tbl.expandTradVariants,
        tradToVariants: tradMap,
        detectedLicense: combinedNotice,
      });
      tbl.dialectParsed = parsed;
    } catch (error) {
      tbl.dialectParsed = undefined;
      importError.value = error instanceof Error ? error.message : String(error);
    }
  }

  function saveDialectByodSymbolPatches() {
    const tbl = tableImport.value;
    if (!tbl) return;
    saveDialectSymbolPatches(tbl.symbolPatches);
    store.pushToast(t('research.dict.toast.savedDialectPatch'), 'success', 2600);
  }

  async function switchTableImportMode(nextMode: 'table' | 'historical' | 'dialect-byod') {
    const tbl = tableImport.value;
    if (!tbl || tbl.mode === nextMode) return;
    importError.value = '';
    tbl.mode = nextMode;
    if (nextMode === 'dialect-byod') {
      tbl.symbolPatches = loadSavedDialectSymbolPatches();
      await reparseDialectByodImport();
      return;
    }
    if (nextMode === 'historical') {
      const cols = detectHistoricalTableColumns(tbl.rows);
      tbl.columns = [cols.wordCol, cols.ocCol, cols.glossCol, cols.langCol];
      tbl.header = cols.hasHeader;
      tbl.symbolPatches = loadSavedSymbolPatches();
      await reparseHistoricalImport();
    }
  }

  async function stageTabularRows(
    baseName: string,
    rows: string[][],
    opts: {
      forceHistorical?: boolean;
      forceDialectByod?: boolean;
      dialectPreset?: DialectByodPreset;
      rimeName?: string;
      rimeHeaderNotice?: string;
      detectedLicense?: string;
      languages?: string[];
      defaultLanguageId?: string;
      profile?: SavedDialect;
    } = {},
  ) {
    if ((rows[0]?.length ?? 0) < 2) {
      throw new Error(t('research.dict.err.needTwoCols'));
    }
    const seq = ++importSequence;
    const cols = detectHistoricalTableColumns(rows);
    const sampleReadings = rows.slice(cols.hasHeader ? 1 : 0, 81).map((r) => (r[1] ?? '').trim()).filter(Boolean);
    const autoDialectPreset = opts.dialectPreset ?? detectDialectByodPreset(baseName, sampleReadings, opts.rimeName);
    const isHist = Boolean(!opts.forceDialectByod && (opts.forceHistorical || isBaxterSagartTableHeader(rows[0] ?? [])));
    const isDiaByod = Boolean(opts.forceDialectByod || (!isHist && !opts.profile && autoDialectPreset));
    if (isDiaByod) {
      const tradMap = await ensureTradVariants();
      if (disposed || seq !== importSequence) return;
      const patches = loadSavedDialectSymbolPatches();
      const preset = autoDialectPreset ?? 'shupin-sichuan';
      const hasHead = cols.hasHeader || /字词|读音|汉字|音标|IPA|词条|拼音|word/iu.test((rows[0] ?? []).join(' '));
      const combinedNotice = [opts.rimeHeaderNotice, opts.detectedLicense].filter(Boolean).join('；') || undefined;
      const parsed = parseDialectByodTable(rows, {
        preset,
        wordCol: 0,
        readingCol: 1,
        noteCol: (rows[0]?.length ?? 0) > 2 ? 2 : -1,
        hasHeader: hasHead,
        customSymbolMap: patches,
        expandTradVariants: true,
        tradToVariants: tradMap,
        detectedLicense: combinedNotice,
      });
      tableImport.value = {
        name: baseName || t('research.dict.defaultDialectByodName'),
        rows,
        header: hasHead,
        columns: [0, 1, (rows[0]?.length ?? 0) > 2 ? 2 : -1, -1],
        kind: 'personal',
        profile: undefined,
        mode: 'dialect-byod',
        preset: 'raw-ipa',
        dialectPreset: preset,
        expandTradVariants: true,
        languages: [],
        selectedLanguageId: '',
        detectedLicense: opts.detectedLicense,
        rimeHeaderNotice: opts.rimeHeaderNotice,
        symbolPatches: patches,
        dialectParsed: parsed,
      };
      return;
    }
    if (isHist) {
      const tradMap = await ensureTradVariants();
      if (disposed || seq !== importSequence) return;
      const patches = loadSavedSymbolPatches();
      const parsed = parseHistoricalTable(rows, {
        preset: 'auto',
        wordCol: cols.wordCol,
        ocCol: cols.ocCol,
        mcCol: cols.mcCol,
        glossCol: cols.glossCol,
        langCol: cols.langCol,
        hasHeader: cols.hasHeader,
        selectedLanguageId: opts.defaultLanguageId || undefined,
        customSymbolMap: patches,
        expandTradVariants: true,
        tradToVariants: tradMap,
        detectedLicense: opts.detectedLicense,
      });
      tableImport.value = {
        name: baseName || t('research.dict.defaultHistImportName'),
        rows,
        header: cols.hasHeader,
        columns: [cols.wordCol, cols.ocCol, cols.glossCol, cols.langCol],
        kind: 'personal',
        profile: undefined,
        mode: 'historical',
        preset: parsed.presetUsed,
        dialectPreset: 'shupin-sichuan',
        expandTradVariants: true,
        languages: opts.languages ?? [],
        selectedLanguageId: opts.defaultLanguageId ?? '',
        detectedLicense: opts.detectedLicense,
        rimeHeaderNotice: opts.rimeHeaderNotice,
        symbolPatches: patches,
        historicalParsed: parsed,
      };
      return;
    }
    const header = cols.hasHeader || /字词|读音|汉字|音标|IPA|词条|word/iu.test(rows[0].join(' '));
    tableImport.value = {
      name: baseName,
      rows,
      header,
      profile: opts.profile,
      kind: opts.profile ? 'dialect' : 'personal',
      mode: 'table',
      preset: 'raw-ipa',
      dialectPreset: 'shupin-sichuan',
      expandTradVariants: false,
      languages: [],
      selectedLanguageId: '',
      symbolPatches: {},
      columns: [
        0,
        1,
        header ? rows[0].findIndex((value) => /备注|note/iu.test(value)) : (rows[0].length > 2 ? 2 : -1),
        header ? rows[0].findIndex((value) => /调类|tone/iu.test(value)) : -1,
      ],
    };
  }

  async function processImportedBytes(fileName: string, buf: Uint8Array, profile = dialect.value) {
    const lower = fileName.toLowerCase();
    const baseName = fileName.replace(/\.(?:dict\.yaml|json|csv|tsv|txt|xlsx|ya?ml|zip)$/iu, '') || t('research.dict.defaultExtName');
    if (lower.endsWith('.xlsx')) {
      const rows = readXlsxRows(buf);
      await stageTabularRows(baseName, rows, { forceHistorical: isBaxterSagartTableHeader(rows[0] ?? []), profile });
      return;
    }
    if (lower.endsWith('.zip')) {
      const cldf = parseCldfZipBytes(buf);
      await stageTabularRows(baseName, cldf.rows, {
        forceHistorical: true,
        detectedLicense: cldf.detectedLicense,
        languages: cldf.languages,
        defaultLanguageId: cldf.defaultLanguageId,
      });
      return;
    }
    let raw: string;
    try { raw = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch { throw new Error(t('research.dict.err.utf8')); }

    if (lower.endsWith('.dict.yaml') || lower.endsWith('.yaml') || lower.endsWith('.yml')) {
      const rime = parseRimeDictYaml(raw);
      const rimeMeta = extractRimeHeaderNotice(raw);
      const sampleTokens = rime.rows.slice(1, 81).map((r) => (r[1] ?? '').trim()).filter(Boolean);
      const diaPreset = detectDialectByodPreset(fileName, sampleTokens, rimeMeta.rimeName);
      if (diaPreset) {
        await stageTabularRows(baseName, rime.rows, {
          forceDialectByod: true,
          dialectPreset: diaPreset,
          rimeName: rimeMeta.rimeName,
          rimeHeaderNotice: rimeMeta.headerNotice,
          detectedLicense: rime.detectedLicense,
        });
      } else {
        await stageTabularRows(baseName, rime.rows, {
          forceHistorical: true,
          rimeName: rimeMeta.rimeName,
          rimeHeaderNotice: rimeMeta.headerNotice,
          detectedLicense: rime.detectedLicense,
        });
      }
      return;
    }
    if (!lower.endsWith('.json')) {
      const rows = readDialectTable(raw);
      await stageTabularRows(baseName, rows, { profile });
      return;
    }
    let parsed;
    try { parsed = JSON.parse(raw); }
    catch { throw new Error(t('research.dict.err.jsonFormat')); }
    if (parsed?.format === 'vocalcut.dialect/1') {
      const imported = parseDialectDictionary(parsed);
      const name = uniqueName(imported.name, savedDialects.value.map(item => item.name));
      const saved = saveDialect({ ...imported, name });
      registerImportedDictionaryAliases(saved.id, imported.callAliases);
      selectDictionary(saved.id);
    } else {
      const imported = importUserLexiconJson(raw);
      if (!imported) throw new Error(t('research.dict.err.importPersonal'));
      registerImportedDictionaryAliases(imported.id, imported.callAliases);
      selectDictionary(imported.id);
    }
    store.pushToast(t('research.dict.toast.imported'), 'success');
  }

  async function importFile(file: File, profile = dialect.value) {
    cancelTableImport();
    const sequence = importSequence;
    importBusy.value = true;
    try {
      const ok = /\.(?:json|csv|tsv|txt|xlsx|yaml|yml|zip)$/iu.test(file.name);
      if (!ok) {
        throw new Error(t('research.dict.err.fileTypes'));
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (disposed || sequence !== importSequence) return;
      await processImportedBytes(file.name, bytes, profile);
    } catch (error) {
      if (!disposed && sequence === importSequence) importError.value = error instanceof Error ? error.message : String(error);
    } finally {
      if (!disposed && sequence === importSequence) importBusy.value = false;
    }
  }

  async function importPastedText(rawText: string, nameHint?: string) {
    cancelTableImport();
    const sequence = importSequence;
    importBusy.value = true;
    try {
      const pasted = parsePastedHistoricalText(rawText);
      if (disposed || sequence !== importSequence) return;
      await stageTabularRows(nameHint ?? t('research.dict.pasteDefaultName'), pasted.rows, {
        forceHistorical: pasted.isHistorical,
        detectedLicense: pasted.detectedLicense,
      });
    } catch (error) {
      if (!disposed && sequence === importSequence) importError.value = error instanceof Error ? error.message : String(error);
    } finally {
      if (!disposed && sequence === importSequence) importBusy.value = false;
    }
  }

  async function importRemoteUrl(rawUrl: string) {
    cancelTableImport();
    const sequence = importSequence;
    importBusy.value = true;
    try {
      const { fileName, bytes } = await fetchPublicHistoricalUrl(rawUrl);
      if (disposed || sequence !== importSequence) return;
      await processImportedBytes(fileName, bytes);
    } catch (error) {
      if (!disposed && sequence === importSequence) importError.value = error instanceof Error ? error.message : String(error);
    } finally {
      if (!disposed && sequence === importSequence) importBusy.value = false;
    }
  }

  function submitTableImport() {
    const table = tableImport.value;
    if (!table) return;
    importError.value = '';
    try {
      if (table.mode === 'dialect-byod' && table.dialectParsed) {
        const parsed = table.dialectParsed;
        if (!parsed.entries.length) {
          throw new Error(t('research.dict.err.noValidDialectEntries'));
        }
        const name = uniqueName(table.name, userLexiconBooks.value.map(item => item.name));
        const suggestedAlias = defaultAliasForDialectByodPreset(table.dialectPreset);
        const safeAliases = suggestedAlias && !findAliasOwner(suggestedAlias) ? [suggestedAlias] : [];
        const imported = importUserLexiconBook({
          name,
          baseDictionaryId: 'external:sinitic',
          externalNotice: parsed.externalNotice || DIALECT_BYOD_NOTICE,
          callAliases: safeAliases,
          entries: Object.fromEntries(parsed.entries.map(entry => [entry.key, entry])),
        });
        if (!imported) throw new Error(t('research.dict.err.writeDialectStorage'));
        registerImportedDictionaryAliases(imported.id, imported.callAliases);
        selectDictionary(imported.id);
        tableImport.value = undefined;
        const expandedMsg = parsed.expandedVariantChars
          ? t('research.dict.expandedVariants', { count: parsed.expandedVariantChars })
          : '';
        store.pushToast(
          t('research.dict.toast.importedDialect', {
            entries: parsed.entries.length,
            readings: parsed.validReadings,
            expanded: expandedMsg,
          }),
          'success',
          4600,
        );
        return;
      }
      if (table.mode === 'historical' && table.historicalParsed) {
        const parsed = table.historicalParsed;
        if (!parsed.entries.length) {
          throw new Error(t('research.dict.err.noValidHistEntries'));
        }
        const name = uniqueName(table.name, userLexiconBooks.value.map(item => item.name));
        const defaultAliases =
          parsed.presetUsed === 'zhengzhang'
            ? ['郑张上古']
            : parsed.presetUsed === 'starostin'
              ? ['斯塔罗斯金']
              : parsed.presetUsed === 'baxter-sagart'
                ? ['白一平', 'bs2014']
                : [];
        const imported = importUserLexiconBook({
          name,
          baseDictionaryId: 'external:ltc',
          externalNotice: parsed.externalNotice || HISTORICAL_BYOD_NOTICE,
          callAliases: defaultAliases,
          entries: Object.fromEntries(parsed.entries.map(entry => [entry.key, entry])),
        });
        if (!imported) throw new Error(t('research.dict.err.writeTableStorage'));
        registerImportedDictionaryAliases(imported.id, imported.callAliases);
        selectDictionary(imported.id);
        tableImport.value = undefined;
        const expandedMsg = parsed.expandedVariantChars
          ? t('research.dict.expandedVariants', { count: parsed.expandedVariantChars })
          : '';
        store.pushToast(
          t('research.dict.toast.importedHist', {
            entries: parsed.entries.length,
            readings: parsed.validReadings,
            expanded: expandedMsg,
          }),
          'success',
          4600,
        );
        return;
      }
      const isDialect = table.kind === 'dialect';
      const [text, ipa, note, tone = -1] = isDialect ? table.columns : table.columns.slice(0, 3);
      const assigned = [text, ipa, note, tone].filter(column => column >= 0);
      if (text < 0 || ipa < 0 || new Set(assigned).size !== assigned.length) throw new Error(t('research.dict.err.distinctCols'));
      const rows = table.rows.slice(table.header ? 1 : 0).filter(row => row[text]?.trim() || row[ipa]?.trim()).map(row => ({
        text: row[text]?.trim() ?? '', ipa: row[ipa]?.trim() ?? '', note: row[note]?.trim() ?? '', tone: row[tone]?.trim() || undefined,
      }));
      if (!rows.length || rows.some(row => !row.text || !isDictionaryIpa(row.ipa))) throw new Error(t('research.dict.err.invalidRows'));
      if (isDialect) {
        const title = uniqueName(table.name, savedDialects.value.map(item => item.name));
        saveDialectProfile({ ...(table.profile ?? builtInDialectProfile('new')), lexicon: rows }, true, title);
      } else {
        const name = uniqueName(table.name, userLexiconBooks.value.map(item => item.name));
        const entries = rows.map(row => {
          const entry = personalEntryForReading(row.text, detectWordLanguage(row.text), row.ipa, {}, undefined, row.note);
          if (!entry) throw new Error(t('research.dict.err.importRow', { word: row.text }));
          return entry;
        });
        if (new Set(entries.map(entry => entry.key)).size !== entries.length) throw new Error(t('research.dict.err.dupRows'));
        const imported = importUserLexiconBook({ name, entries: Object.fromEntries(entries.map(entry => [entry.key, entry])) });
        if (!imported) throw new Error(t('research.dict.err.writeTableStorage'));
        selectDictionary(imported.id);
      }
      tableImport.value = undefined;
      store.pushToast(t('research.dict.toast.importedRows', { count: rows.length }), 'success');
    } catch (error) { importError.value = error instanceof Error ? error.message : String(error); }
  }
  // ===== Entry Audition (Single-Syllable & Flow) + Fine Timing + Jump to Synthesis =====
  const AUDITION_TIMING_STORAGE_KEY = 'vocalcut.pronunciation.auditionTiming';
  function loadAuditionTiming(): AuditionTimingConfig {
    try {
      const raw = localStorage.getItem(AUDITION_TIMING_STORAGE_KEY);
      if (!raw) return { ...DEFAULT_AUDITION_TIMING };
      return sanitizeAuditionTiming(JSON.parse(raw));
    } catch {
      return { ...DEFAULT_AUDITION_TIMING };
    }
  }
  const auditionTiming = ref<AuditionTimingConfig>(loadAuditionTiming());
  watch(
    auditionTiming,
    (next) => {
      try {
        localStorage.setItem(AUDITION_TIMING_STORAGE_KEY, JSON.stringify(sanitizeAuditionTiming(next)));
      } catch {
        /* Keep reactive timing usable even if storage is full or disabled. */
      }
    },
    { deep: true },
  );
  const isDefaultAuditionTiming = computed(
    () =>
      Math.abs(auditionTiming.value.speed - DEFAULT_AUDITION_TIMING.speed) < 1e-4 &&
      auditionTiming.value.citationSyllableMs === DEFAULT_AUDITION_TIMING.citationSyllableMs &&
      auditionTiming.value.citationGapMs === DEFAULT_AUDITION_TIMING.citationGapMs &&
      auditionTiming.value.flowSyllableMs === DEFAULT_AUDITION_TIMING.flowSyllableMs,
  );
  const effectiveAuditionPreview = computed(() => {
    const rateScale = 1 / Math.max(0.4, auditionTiming.value.speed);
    return {
      citationMs: Math.max(55, Math.round(auditionTiming.value.citationSyllableMs * rateScale)),
      gapMs: Math.round(auditionTiming.value.citationGapMs * rateScale),
      flowMs: Math.max(55, Math.round(auditionTiming.value.flowSyllableMs * rateScale)),
    };
  });
  function setAuditionSpeed(speed: number): void {
    const clean = sanitizeAuditionTiming({ ...auditionTiming.value, speed });
    auditionTiming.value = { ...auditionTiming.value, speed: clean.speed };
  }
  function resetAuditionTiming(): void {
    auditionTiming.value = { ...DEFAULT_AUDITION_TIMING };
  }

  const auditionState = ref<{ rowId: string; mode: AuditionMode; busy: boolean } | null>(null);
  let auditionSequence = 0;
  let auditionAbort: AbortController | null = null;

  function stopRowAudition(): void {
    auditionSequence++;
    auditionAbort?.abort();
    auditionAbort = null;
    auditionState.value = null;
    store.stopPlayback();
  }

  async function playRowAudition(row: DictionaryRow, mode: AuditionMode, profile = dialect.value): Promise<void> {
    if (auditionState.value?.rowId === row.id && auditionState.value?.mode === mode) {
      stopRowAudition();
      return;
    }
    stopRowAudition();
    const seq = ++auditionSequence;
    const controller = new AbortController();
    auditionAbort = controller;
    auditionState.value = { rowId: row.id, mode, busy: true };
    const isCurrent = () => !disposed && seq === auditionSequence && !controller.signal.aborted;
    const timingSnapshot = sanitizeAuditionTiming(auditionTiming.value);
    const rateScale = 1 / timingSnapshot.speed;
    try {
      const played = await auditionDictionaryEntry(store, {
        sourceKind: source.value.kind === 'mcpdict' ? 'sinitic' : source.value.kind,
        row,
        mode,
        dialectProfile: profile,
        rateScale,
        timing: timingSnapshot,
        signal: controller.signal,
        isCurrent,
      });
      if (isCurrent()) {
        auditionState.value = played ? { rowId: row.id, mode, busy: false } : null;
      }
    } catch (error) {
      if (isCurrent()) {
        auditionState.value = null;
        notifyError(error);
      }
    } finally {
      if (auditionAbort === controller) auditionAbort = null;
    }
  }

  watch(
    () => store.isPlaying.value,
    (playing) => {
      if (!playing && auditionState.value && !auditionState.value.busy) {
        auditionState.value = null;
      }
    },
  );

  function editRowInSynthesis(row: DictionaryRow, profile = dialect.value): void {
    stopRowAudition();
    const timingSnapshot = sanitizeAuditionTiming(auditionTiming.value);
    const standard = row.entry?.standard ?? (
      source.value.builtin?.kind === 'sinitic'
        ? source.value.id
        : source.value.builtin?.standard
    );
    sendDictionaryEntryToSynthesis({
      sourceId: source.value.id,
      sourceName: source.value.name,
      sourceKind: source.value.kind === 'mcpdict' ? 'sinitic' : source.value.kind,
      rowId: row.id,
      word: row.word,
      ipa: row.ipa,
      tone: row.tone,
      note: row.note,
      language: row.entry?.language,
      standard,
      syllableIndex: row.entry?.syllableIndex,
      syllableCount: row.entry?.syllableCount,
      dialectProfile: profile,
      entry: row.entry,
      dialectEntry: row.dialectEntry,
      auditionTiming: timingSnapshot,
      appliedRateScale: 1 / timingSnapshot.speed,
    });
  }

  function rowHasSavedProsody(row: DictionaryRow | undefined): boolean {
    if (!row) return false;
    return hasSavedProsodyState(row.dialectEntry ?? row.entry);
  }

  function clearDraftSavedProsody(profile = dialect.value): void {
    const row = draft.value?.row;
    if (!row) return;
    if (profile && source.value.kind === 'dialect') {
      const idx = Number(row.id);
      if (!Number.isInteger(idx) || idx < 0 || idx >= profile.lexicon.length) return;
      const rows = [...profile.lexicon];
      const { prosody: _drop, ...rest } = rows[idx];
      rows[idx] = rest;
      saveDialectProfile({ ...profile, lexicon: rows });
      void nextTick(() => {
        const refreshed = readRow(row.id);
        if (refreshed) openEntry(refreshed);
      });
      store.pushToast(t('research.dict.toast.clearedProsody'), 'success');
      return;
    }
    if (book.value && row.entry) {
      const {
        f0Contour: _f0,
        f0RefHz: _ref,
        pressure: _pr,
        phonation: _ph,
        entryProsody: _ep,
        segmentRatios: _sr,
        preferredDurationMs: _dur,
        ...rest
      } = row.entry;
      if (writeUserLexiconEntries(book.value.id, [rest])) {
        void nextTick(() => {
          const refreshed = readRow(row.id);
          if (refreshed) openEntry(refreshed);
        });
        store.pushToast(t('research.dict.toast.clearedProsody'), 'success');
      }
    }
  }

  // ===== Dictionary Bracket Call Alias (`【...】`) Management =====
  const callAliasInput = ref('');
  const directCallAliases = computed(() => getDictionaryCustomAliases(source.value.id));
  const hasDefaultDirectAliases = computed(() => hasDefaultDictionaryAliases(source.value.id));
  const routedLanguages = computed(() =>
    routedLanguagesForDictionary(source.value.id).map((lang) => ({
      lang,
      aliases: getLanguageRouteAliases(lang),
    })),
  );
  const callAliasConflict = computed(() => {
    const clean = normalizeBracketAlias(callAliasInput.value);
    if (!clean) return null;
    const owner = findAliasOwner(clean);
    if (!owner) return null;
    if (owner.kind === 'dictionary' && owner.id === source.value.id) return null;
    return owner;
  });

  function submitCallAlias(): void {
    const res = addDictionaryAlias(source.value.id, callAliasInput.value);
    if (!res.ok) {
      store.pushToast(res.error ?? t('research.dict.toast.aliasAddFail'), 'warning');
      return;
    }
    callAliasInput.value = '';
    store.pushToast(t('research.dict.toast.aliasAdded', { alias: res.alias, name: source.value.name }), 'success', 2600);
  }

  function deleteCallAlias(alias: string): void {
    removeDictionaryAlias(source.value.id, alias);
    store.pushToast(t('research.dict.toast.aliasRemoved', { alias }), 'info', 2000);
  }

  function removeLanguageAlias(lang: RoutedLanguageId, alias: string): void {
    const current = getLanguageRouteAliases(lang);
    setLanguageRouteAliases(
      lang,
      current.filter((item) => item !== alias),
    );
    store.pushToast(t('research.dict.toast.defaultAliasRemoved', { alias }), 'info', 2000);
  }

  function restoreLanguageAliases(lang: RoutedLanguageId): void {
    resetLanguageRouteAliases(lang);
    store.pushToast(t('research.dict.toast.langAliasRestored'), 'success', 2000);
  }

  function restoreDictionaryAliases(): void {
    resetDictionaryCustomAliases(source.value.id);
    store.pushToast(t('research.dict.toast.dictAliasRestored'), 'success', 2000);
  }

  // ===== MCPDict (汉字音典) Dual-Mode Bridge (Official Repo + Local APK/DB) =====
  const mcpSourceMode = ref<'remote' | 'local'>('remote');
  const mcpRemoteReady = ref(false);
  const mcpRemoteLoading = ref(false);
  const mcpRemoteTotal = ref(0);
  const mcpRemoteMirror = ref('');
  const mcpRemoteFetchedAt = ref(0);
  const mcpRemoteLimit = ref(120);
  const mcpRemotePreviewChar = ref('水');
  const mcpRemotePreviewBusy = ref(false);
  const mcpRemotePreviewError = ref('');
  const mcpRemotePreviewItem = shallowRef<McpDictLookupItem | null>(null);
  const mcpStatus = ref<McpDictStatus>({
    ok: true,
    mounted: false,
    sourcePath: '',
    sourceKind: '',
    dbPath: '',
    dialectCount: 0,
    cacheDir: '',
    extraction: { state: 'idle', progress: 0, message: '', error: '' },
  });
  const mcpBusy = ref(false);
  const mcpScanningDownloads = ref(false);
  const mcpDownloadCandidates = ref<McpDictDownloadCandidate[]>([]);
  const mcpLastDownloadsDir = ref('');
  const mcpError = ref('');
  const mcpPathInput = ref('');
  const mcpCharQuery = ref('');
  const mcpActiveChar = ref('');
  const mcpDialectQuery = ref('');
  const mcpGroupBy = ref<'province' | 'atlas' | 'yindian'>('province');
  const mcpSelectedFacet = ref('');
  const mcpIpaOnly = ref(true);
  const mcpHistoryOnly = ref(false);
  const mcpHideBuiltinDups = ref(true);
  const mcpPinnedOnly = ref(false);
  const mcpCatalog = shallowRef<McpDictCatalogResponse | null>(null);
  const mcpLookupResult = shallowRef<McpDictLookupResponse | null>(null);
  const mcpSelectedLangKey = ref('');
  const mcpPinningLangKey = ref('');
  const mcpRefreshingTags = ref(false);
  const mcpUnpinPrompt = ref<{ bookId: string; name: string; userEdited: boolean } | null>(null);

  const selectedBookReadingSummary = computed(() => {
    void userLexiconRevision.value;
    return summarizeEntriesReadingTags(book.value?.entries);
  });
  const selectedBookReadingFilter = computed<ReadingLayerFilter>(() => {
    void userLexiconRevision.value;
    return book.value?.readingFilter ?? DEFAULT_READING_LAYER_FILTER;
  });
  const selectedBookNeedsTagRefresh = computed(() => {
    void userLexiconRevision.value;
    return mcpDictBookNeedsTagRefresh(book.value);
  });

  function onUpdateSelectedBookReadingFilter(next: ReadingLayerFilter): void {
    if (!book.value) return;
    setUserLexiconBookReadingFilter(book.value.id, next);
  }

  async function handleRefreshMcpTags(bookId?: string): Promise<void> {
    const targetId = bookId ?? book.value?.id;
    if (!targetId || mcpRefreshingTags.value) return;
    mcpRefreshingTags.value = true;
    try {
      const res = await refreshPinnedMcpDictBook(targetId);
      if (disposed) return;
      store.pushToast(
        t('research.readingFilter.toastRefreshed', { count: res.taggedEntries }),
        'success',
        3400,
      );
    } catch (err) {
      if (!disposed) notifyError(err);
    } finally {
      if (!disposed) mcpRefreshingTags.value = false;
    }
  }
  let mcpPollTimer: ReturnType<typeof setTimeout> | null = null;
  let mcpQuerySeq = 0;
  let mcpOpSeq = 0;
  let mcpQueryController: AbortController | null = null;

  function clearMcpPollTimer(): void {
    if (mcpPollTimer !== null) {
      clearTimeout(mcpPollTimer);
      mcpPollTimer = null;
    }
  }

  function scheduleMcpPoll(): void {
    clearMcpPollTimer();
    mcpPollTimer = setTimeout(() => {
      mcpPollTimer = null;
      if (!disposed) void pollMcpExtraction();
    }, 600);
  }

  async function pollMcpExtraction(): Promise<void> {
    try {
      const next = await fetchMcpDictStatus();
      if (disposed) return;
      mcpStatus.value = next;
      if (next.extraction.state === 'extracting') {
        scheduleMcpPoll();
        return;
      }
      if (next.extraction.state === 'error') {
        mcpError.value = next.extraction.error || next.extraction.message || t('research.dict.mcp.errApkUnpack');
        return;
      }
      if (next.mounted) {
        mcpPathInput.value = next.sourcePath || mcpPathInput.value;
        await loadMcpCatalog();
      }
    } catch (err) {
      if (!disposed) mcpError.value = err instanceof Error ? err.message : String(err);
    }
  }

  async function refreshMcpStatus(opts: { silent?: boolean } = {}): Promise<McpDictStatus | null> {
    if (isStaticWeb) return null;
    try {
      const next = await fetchMcpDictStatus();
      if (disposed) return null;
      mcpStatus.value = next;
      if (next.sourcePath && !mcpPathInput.value) {
        mcpPathInput.value = next.sourcePath;
      }
      if (next.extraction.state === 'extracting') {
        scheduleMcpPoll();
      }
      return next;
    } catch (err) {
      if (!disposed && !opts.silent) {
        mcpError.value = err instanceof Error ? err.message : String(err);
      }
      return null;
    }
  }

  async function ensureRemoteMcpCatalog(forceRefresh = false): Promise<void> {
    const seq = ++mcpQuerySeq;
    mcpQueryController?.abort();
    const controller = new AbortController();
    mcpQueryController = controller;
    if (forceRefresh || !mcpRemoteReady.value) {
      mcpRemoteLoading.value = true;
    }
    mcpBusy.value = true;
    mcpError.value = '';
    try {
      const meta = await loadRemoteMcpIndex({ forceRefresh, signal: controller.signal });
      if (disposed || seq !== mcpQuerySeq) return;
      mcpRemoteReady.value = true;
      mcpRemoteTotal.value = meta.total;
      mcpRemoteMirror.value = meta.mirrorLabel;
      mcpRemoteFetchedAt.value = meta.fetchedAt;
      if (mcpSourceMode.value === 'remote') {
        await loadMcpCatalog(false);
      }
      if (forceRefresh && !disposed && seq === mcpQuerySeq) {
        store.pushToast(t('research.dict.mcp.refreshedRemote', { total: meta.total, mirror: meta.mirrorLabel }), 'success', 2600);
      }
    } catch (err) {
      if (!disposed && seq === mcpQuerySeq && !(err instanceof Error && err.name === 'AbortError')) {
        mcpError.value = err instanceof Error ? err.message : String(err);
      }
    } finally {
      if (mcpQueryController === controller) mcpQueryController = null;
      if (!disposed && seq === mcpQuerySeq) {
        mcpRemoteLoading.value = false;
        mcpBusy.value = false;
      }
    }
  }

  async function refreshRemoteMcpIndex(): Promise<void> {
    await ensureRemoteMcpCatalog(true);
  }

  function setMcpSourceMode(mode: 'remote' | 'local'): void {
    mcpSourceMode.value = mode;
    mcpError.value = '';
    mcpActiveChar.value = '';
    mcpLookupResult.value = null;
    mcpSelectedFacet.value = '';
    mcpRemotePreviewItem.value = null;
    mcpRemotePreviewError.value = '';
    if (mode === 'remote') {
      void ensureRemoteMcpCatalog(false);
      return;
    }
    mcpCatalog.value = null;
    if (!isStaticWeb) {
      void refreshMcpStatus().then((st) => {
        if (!disposed && st?.mounted && mcpSourceMode.value === 'local') {
          void loadMcpCatalog(false);
        }
      });
    }
  }

  async function initMcpHub(): Promise<void> {
    if (!isStaticWeb) {
      const st = await refreshMcpStatus({ silent: true });
      if (disposed) return;
      if (st?.mounted) {
        mcpSourceMode.value = 'local';
        if (!mcpCatalog.value) {
          await loadMcpCatalog();
        }
        return;
      }
    }
    mcpSourceMode.value = 'remote';
    await ensureRemoteMcpCatalog(false);
  }

  function pinnedMcpLangKeys(): string[] {
    const out: string[] = [];
    for (const b of userLexiconBooks.value) {
      if (b.sourceMeta?.provider === 'mcpdict' && b.sourceMeta.pinned !== false && b.sourceMeta.langId) {
        out.push(b.sourceMeta.langId);
      }
    }
    return out;
  }

  function formatMcpCandidateSubpath(candPath: string): string {
    const normCand = candPath.replace(/\\/g, '/');
    const normDir = (mcpLastDownloadsDir.value || '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (normDir && normCand.toLowerCase().startsWith(`${normDir.toLowerCase()}/`)) {
      return normCand.slice(normDir.length + 1);
    }
    const parts = normCand.split('/').filter(Boolean);
    return parts.length >= 2 ? parts.slice(-2).join('/') : normCand;
  }

  function buildMcpFilterArgs() {
    const region = mcpGroupBy.value === 'province' ? mcpSelectedFacet.value : '';
    const partition = mcpGroupBy.value !== 'province' ? mcpSelectedFacet.value : '';
    const langKeys = mcpPinnedOnly.value ? pinnedMcpLangKeys() : undefined;
    return {
      groupBy: mcpGroupBy.value,
      region,
      partition,
      query: mcpDialectQuery.value.trim(),
      ipaOnly: mcpIpaOnly.value,
      historyOnly: mcpHistoryOnly.value,
      hideBuiltinDups: mcpHideBuiltinDups.value,
      langKeys,
    };
  }

  async function loadMcpCatalog(append = false): Promise<void> {
    const filters = buildMcpFilterArgs();
    if (mcpPinnedOnly.value && (!filters.langKeys || filters.langKeys.length === 0)) {
      ++mcpQuerySeq;
      mcpQueryController?.abort();
      mcpQueryController = null;
      mcpBusy.value = false;
      mcpCatalog.value = {
        ok: true,
        total: 0,
        facets: mcpCatalog.value?.facets ?? [],
        items: [],
      };
      return;
    }
    if (mcpSourceMode.value === 'remote') {
      if (!mcpRemoteReady.value) {
        await ensureRemoteMcpCatalog(false);
        return;
      }
      mcpError.value = '';
      mcpRemoteLimit.value = append ? mcpRemoteLimit.value + 100 : 120;
      const res = queryRemoteMcpCatalog({
        ...filters,
        limit: mcpPinnedOnly.value ? 300 : mcpRemoteLimit.value,
        offset: 0,
      });
      mcpCatalog.value = res;
      if (res.items.length > 0 && !res.items.some((i) => i.langKey === mcpSelectedLangKey.value)) {
        mcpSelectedLangKey.value = res.items[0].langKey;
      }
      return;
    }
    if (isStaticWeb || !mcpStatus.value.mounted) return;
    const currentItems = append ? (mcpCatalog.value?.items ?? []) : [];
    const seq = ++mcpQuerySeq;
    mcpQueryController?.abort();
    const controller = new AbortController();
    mcpQueryController = controller;
    mcpBusy.value = true;
    mcpError.value = '';
    try {
      const res = await fetchMcpDictCatalog({
        ...filters,
        limit: mcpPinnedOnly.value ? 300 : 100,
        offset: currentItems.length,
        signal: controller.signal,
      });
      if (disposed || seq !== mcpQuerySeq) return;
      if (append && mcpCatalog.value) {
        const seen = new Set(currentItems.map((i) => i.langKey));
        const merged = [...currentItems, ...res.items.filter((i) => !seen.has(i.langKey))];
        mcpCatalog.value = { ...res, items: merged };
      } else {
        mcpCatalog.value = res;
      }
      if (!mcpSelectedLangKey.value && mcpCatalog.value.items[0]) {
        mcpSelectedLangKey.value = mcpCatalog.value.items[0].langKey;
      }
    } catch (err) {
      if (!disposed && seq === mcpQuerySeq && !(err instanceof Error && err.name === 'AbortError')) {
        mcpError.value = err instanceof Error ? err.message : String(err);
      }
    } finally {
      if (mcpQueryController === controller) mcpQueryController = null;
      if (!disposed && seq === mcpQuerySeq) mcpBusy.value = false;
    }
  }

  async function runMcpCharLookup(append = false): Promise<void> {
    const ch = mcpCharQuery.value.trim();
    if (!ch) {
      await clearMcpCharLookup();
      return;
    }
    if (isStaticWeb || !mcpStatus.value.mounted) return;
    const filters = buildMcpFilterArgs();
    if (mcpPinnedOnly.value && (!filters.langKeys || filters.langKeys.length === 0)) {
      ++mcpQuerySeq;
      mcpQueryController?.abort();
      mcpQueryController = null;
      mcpBusy.value = false;
      mcpActiveChar.value = ch[0];
      mcpLookupResult.value = { ok: true, char: ch[0], variants: [ch[0]], total: 0, totalApproximate: false, items: [] };
      return;
    }
    const currentItems = append && mcpActiveChar.value === ch[0] ? (mcpLookupResult.value?.items ?? []) : [];
    const seq = ++mcpQuerySeq;
    mcpQueryController?.abort();
    const controller = new AbortController();
    mcpQueryController = controller;
    mcpBusy.value = true;
    mcpError.value = '';
    try {
      const res = await lookupMcpDictChar({
        char: ch,
        region: filters.region,
        partition: filters.partition,
        query: filters.query,
        ipaOnly: filters.ipaOnly,
        historyOnly: filters.historyOnly,
        hideBuiltinDups: filters.hideBuiltinDups,
        langKeys: filters.langKeys,
        limit: mcpPinnedOnly.value ? 300 : 100,
        offset: currentItems.length,
        signal: controller.signal,
      });
      if (disposed || seq !== mcpQuerySeq) return;
      mcpActiveChar.value = res.char || ch[0];
      if (append && mcpLookupResult.value && currentItems.length > 0) {
        const seen = new Set(currentItems.map((i) => i.langKey));
        const merged = [...currentItems, ...res.items.filter((i) => !seen.has(i.langKey))];
        mcpLookupResult.value = { ...res, items: merged };
      } else {
        mcpLookupResult.value = res;
      }
      if (!append && mcpLookupResult.value.items.length > 0 && !mcpLookupResult.value.items.some((i) => i.langKey === mcpSelectedLangKey.value)) {
        mcpSelectedLangKey.value = mcpLookupResult.value.items[0].langKey;
      }
    } catch (err) {
      if (!disposed && seq === mcpQuerySeq && !(err instanceof Error && err.name === 'AbortError')) {
        mcpError.value = err instanceof Error ? err.message : String(err);
      }
    } finally {
      if (mcpQueryController === controller) mcpQueryController = null;
      if (!disposed && seq === mcpQuerySeq) mcpBusy.value = false;
    }
  }

  async function clearMcpCharLookup(): Promise<void> {
    mcpCharQuery.value = '';
    mcpActiveChar.value = '';
    mcpLookupResult.value = null;
    await loadMcpCatalog();
  }

  async function pickAndMountMcpDict(): Promise<void> {
    if (isStaticWeb) return;
    const op = ++mcpOpSeq;
    mcpError.value = '';
    mcpBusy.value = true;
    try {
      const picked = await pickLocalMcpDictFile();
      if (disposed || op !== mcpOpSeq) return;
      if (picked.unsupported) {
        mcpError.value = picked.hint || t('research.dict.mcp.errEnterPath');
        return;
      }
      if (picked.cancelled || !picked.path) return;
      mcpPathInput.value = picked.path;
      await mountMcpDictFromInput();
    } catch (err) {
      if (!disposed && op === mcpOpSeq) mcpError.value = err instanceof Error ? err.message : String(err);
    } finally {
      if (!disposed && op === mcpOpSeq) mcpBusy.value = false;
    }
  }

  async function mountMcpDictFromInput(): Promise<void> {
    const path = mcpPathInput.value.trim();
    if (!path) {
      mcpError.value = t('research.dict.mcp.errNeedFileOrPath');
      return;
    }
    const op = ++mcpOpSeq;
    mcpError.value = '';
    mcpBusy.value = true;
    try {
      const { status: code, data } = await mountMcpDictPath(path);
      if (disposed || op !== mcpOpSeq) return;
      mcpStatus.value = data;
      mcpCatalog.value = null;
      mcpLookupResult.value = null;
      if (code === 202 || data.extraction.state === 'extracting') {
        scheduleMcpPoll();
        store.pushToast(t('research.dict.mcp.unpackingToast'), 'info', 3000);
        return;
      }
      if (data.mounted) {
        await loadMcpCatalog();
        if (!disposed && op === mcpOpSeq) {
          store.pushToast(t('research.dict.mcp.mountedToast', { count: data.dialectCount }), 'success', 2800);
        }
      }
    } catch (err) {
      if (!disposed && op === mcpOpSeq) mcpError.value = err instanceof Error ? err.message : String(err);
    } finally {
      if (!disposed && op === mcpOpSeq) mcpBusy.value = false;
    }
  }

  async function mountMcpDictCandidatePath(filePath: string): Promise<void> {
    mcpPathInput.value = filePath;
    mcpDownloadCandidates.value = [];
    await mountMcpDictFromInput();
  }

  async function scanAndMountMcpDictDownloads(filenameHint = ''): Promise<void> {
    if (isStaticWeb) return;
    const op = ++mcpOpSeq;
    mcpError.value = '';
    mcpScanningDownloads.value = true;
    try {
      const res = await scanDownloadsForMcpDict(filenameHint);
      if (disposed || op !== mcpOpSeq) return;
      mcpLastDownloadsDir.value = res.downloadsDir || '';
      const candidates = res.candidates ?? [];
      mcpDownloadCandidates.value = candidates;
      if (filenameHint.trim()) {
        const exact = candidates.find((c) => c.exactMatch);
        if (exact) {
          store.pushToast(t('research.dict.mcp.matchedLocalToast', { name: exact.name }), 'info', 2600);
          await mountMcpDictCandidatePath(exact.path);
          return;
        }
        mcpError.value = t('research.dict.mcp.dropNotFound');
        return;
      }
      if (candidates.length === 1) {
        store.pushToast(t('research.dict.mcp.autoMountToast', { name: candidates[0].name }), 'info', 2600);
        await mountMcpDictCandidatePath(candidates[0].path);
        return;
      }
      if (candidates.length > 1) {
        store.pushToast(t('research.dict.mcp.foundManyToast', { count: candidates.length }), 'info', 3000);
        return;
      }
      mcpError.value = t('research.dict.mcp.noneInDownloads');
    } catch (err) {
      if (!disposed && op === mcpOpSeq) mcpError.value = err instanceof Error ? err.message : String(err);
    } finally {
      if (!disposed) mcpScanningDownloads.value = false;
    }
  }

  async function handleMcpDropFile(file: File): Promise<void> {
    if (isStaticWeb) return;
    mcpError.value = '';
    if (!/\.(?:apk|db|sqlite|sqlite3)$/iu.test(file.name)) {
      mcpError.value = t('research.dict.mcp.errDropExt');
      return;
    }
    await scanAndMountMcpDictDownloads(file.name);
  }

  async function unmountMcpDictAction(deleteCache = false): Promise<void> {
    if (isStaticWeb) return;
    const op = ++mcpOpSeq;
    ++mcpQuerySeq;
    mcpQueryController?.abort();
    mcpQueryController = null;
    clearMcpPollTimer();
    mcpBusy.value = true;
    mcpError.value = '';
    try {
      const next = await unmountMcpDict(deleteCache);
      if (disposed || op !== mcpOpSeq) return;
      mcpStatus.value = next;
      mcpCatalog.value = null;
      mcpLookupResult.value = null;
      mcpSelectedLangKey.value = '';
      if (next.extraction?.warning) {
        store.pushToast(next.extraction.message || t('research.dict.mcp.unmountedWarn'), 'warning', 3200);
      } else {
        store.pushToast(
          deleteCache ? t('research.dict.mcp.unmountedClean') : t('research.dict.mcp.unmounted'),
          'success',
          2400,
        );
      }
    } catch (err) {
      if (!disposed && op === mcpOpSeq) mcpError.value = err instanceof Error ? err.message : String(err);
    } finally {
      if (!disposed && op === mcpOpSeq) mcpBusy.value = false;
    }
  }

  const mcpDisplayItems = computed<Array<McpDictDialectMeta | McpDictLookupItem>>(() => {
    const list = mcpActiveChar.value && mcpLookupResult.value
      ? mcpLookupResult.value.items
      : (mcpCatalog.value?.items ?? []);
    if (!mcpPinnedOnly.value) return list;
    return list.filter((item) => Boolean(findPinnedMcpDictBook(item.langKey)));
  });

  const mcpSelectedItem = computed<McpDictDialectMeta | McpDictLookupItem | null>(() => {
    const items = mcpDisplayItems.value;
    if (!items.length) return null;
    return items.find((i) => i.langKey === mcpSelectedLangKey.value) ?? items[0];
  });

  function selectMcpItem(langKey: string): void {
    mcpSelectedLangKey.value = langKey;
    mcpUnpinPrompt.value = null;
    if (mcpRemotePreviewItem.value && mcpRemotePreviewItem.value.langKey !== langKey) {
      mcpRemotePreviewItem.value = null;
      mcpRemotePreviewError.value = '';
    }
  }

  async function previewRemoteMcpChar(item = mcpSelectedItem.value): Promise<void> {
    if (!item || mcpSourceMode.value !== 'remote') return;
    const ch = mcpRemotePreviewChar.value.trim();
    if (!ch) {
      mcpRemotePreviewError.value = t('research.dict.mcp.errNeedChar');
      return;
    }
    mcpRemotePreviewBusy.value = true;
    mcpRemotePreviewError.value = '';
    try {
      const res = await lookupRemoteMcpDialectChar(item.langKey, ch);
      if (disposed) return;
      mcpRemotePreviewItem.value = res.item;
      await loadMcpCatalog(false);
    } catch (err) {
      if (!disposed) {
        mcpRemotePreviewError.value = err instanceof Error ? err.message : String(err);
      }
    } finally {
      if (!disposed) mcpRemotePreviewBusy.value = false;
    }
  }

  function loadMoreMcpItems(): void {
    if (mcpActiveChar.value) void runMcpCharLookup(true);
    else void loadMcpCatalog(true);
  }

  function refreshMcpQuery(): void {
    if (mcpActiveChar.value) void runMcpCharLookup(false);
    else void loadMcpCatalog(false);
  }

  watch(mcpGroupBy, () => {
    mcpSelectedFacet.value = '';
    refreshMcpQuery();
  });

  watch(mcpPinnedOnly, () => {
    refreshMcpQuery();
  });

  async function handlePinMcpDialect(item: McpDictDialectMeta): Promise<void> {
    if (mcpPinningLangKey.value) return;
    mcpPinningLangKey.value = item.langKey;
    try {
      const { book: pinnedBook, alreadyPinned, supersededNames } = await pinMcpDictDialect(item.langKey, {
        source: mcpSourceMode.value,
      });
      if (disposed) return;
      if (mcpSourceMode.value === 'remote') {
        await loadMcpCatalog(false);
      }
      if (alreadyPinned) {
        store.pushToast(t('research.dict.mcp.alreadyPinned', { name: pinnedBook.name }), 'info', 2200);
        return;
      }
      const supMsg = supersededNames.length
        ? t('research.dict.mcp.supersededSuffix', { names: supersededNames.join(', ') })
        : '';
      store.pushToast(
        t('research.dict.mcp.pinnedToast', {
          name: pinnedBook.name,
          count: pinnedBook.entryCount ?? 0,
          sup: supMsg,
        }),
        'success',
        4200,
      );
    } catch (err) {
      if (mcpSourceMode.value === 'remote') {
        void loadMcpCatalog(false);
      }
      if (!disposed) notifyError(err);
    } finally {
      if (!disposed) mcpPinningLangKey.value = '';
    }
  }

  function requestUnpinMcpDialect(bookId: string): void {
    const target = userLexiconBooks.value.find((b) => b.id === bookId);
    if (!target) return;
    if (target.sourceMeta?.userEdited) {
      mcpUnpinPrompt.value = { bookId: target.id, name: target.name, userEdited: true };
      return;
    }
    const res = unpinMcpDictDialect(target.id, 'delete');
    if (res.ok) {
      if (source.value.id === target.id) selectDictionary(MCPDICT_HUB_ID);
      store.pushToast(
        res.restoredIds.length
          ? t('research.dict.mcp.unpinnedRestored', { name: target.name })
          : t('research.dict.mcp.unpinned', { name: target.name }),
        'success',
        2600,
      );
    }
  }

  function confirmUnpinMcpDialect(mode: 'delete' | 'keep-personal'): void {
    const req = mcpUnpinPrompt.value;
    if (!req) return;
    const res = unpinMcpDictDialect(req.bookId, mode);
    mcpUnpinPrompt.value = null;
    if (!res.ok) {
      notifyError(new Error(t('research.dict.mcp.errUnpin')));
      return;
    }
    if (mode === 'delete' && source.value.id === req.bookId) {
      selectDictionary(MCPDICT_HUB_ID);
    }
    store.pushToast(
      mode === 'keep-personal'
        ? t('research.dict.mcp.unpinKeptPersonal', { name: req.name })
        : t('research.dict.mcp.unpinDeleted', { name: req.name }),
      'success',
      3000,
    );
  }

  function buildMcpSyntheticRow(item: McpDictDialectMeta, reading: McpDictReading): DictionaryRow {
    const ch =
      (mcpSourceMode.value === 'remote' ? Array.from(mcpRemotePreviewChar.value.trim())[0] ?? '' : mcpActiveChar.value) ||
      item.shortName ||
      '音';
    return {
      id: `mcp:${item.langKey}:${reading.ipa}`,
      word: ch,
      ipa: reading.ipa,
      note: [reading.toneName, reading.variantTag, reading.note].filter(Boolean).join(' · '),
    };
  }

  async function playMcpReadingAudition(
    item: McpDictDialectMeta,
    reading: McpDictReading,
    mode: AuditionMode,
  ): Promise<void> {
    if (item.synthTier === 'lookup_only') {
      store.pushToast(item.probeReason || t('research.dict.mcp.lookupOnlyAudition'), 'info', 2600);
      return;
    }
    const row = buildMcpSyntheticRow(item, reading);
    if (auditionState.value?.rowId === row.id && auditionState.value?.mode === mode) {
      stopRowAudition();
      return;
    }
    stopRowAudition();
    const seq = ++auditionSequence;
    const controller = new AbortController();
    auditionAbort = controller;
    auditionState.value = { rowId: row.id, mode, busy: true };
    const isCurrent = () => !disposed && seq === auditionSequence && !controller.signal.aborted;
    const timingSnapshot = sanitizeAuditionTiming(auditionTiming.value);
    try {
      const played = await auditionDictionaryEntry(store, {
        sourceKind: item.isHistorical ? 'historical' : 'sinitic',
        row,
        mode,
        rateScale: 1 / timingSnapshot.speed,
        timing: timingSnapshot,
        signal: controller.signal,
        isCurrent,
      });
      if (isCurrent()) {
        auditionState.value = played ? { rowId: row.id, mode, busy: false } : null;
      }
    } catch (error) {
      if (isCurrent()) {
        auditionState.value = null;
        notifyError(error);
      }
    } finally {
      if (auditionAbort === controller) auditionAbort = null;
    }
  }

  function sendMcpReadingToSynthesis(item: McpDictDialectMeta, reading: McpDictReading): void {
    if (item.synthTier === 'lookup_only') {
      store.pushToast(item.probeReason || t('research.dict.mcp.lookupOnlySend'), 'info', 2600);
      return;
    }
    stopRowAudition();
    const row = buildMcpSyntheticRow(item, reading);
    const timingSnapshot = sanitizeAuditionTiming(auditionTiming.value);
    sendDictionaryEntryToSynthesis({
      sourceId: `mcp:${item.langKey}`,
      sourceName: item.name,
      sourceKind: item.isHistorical ? 'historical' : 'sinitic',
      rowId: row.id,
      word: row.word,
      ipa: row.ipa,
      note: row.note,
      language: item.isHistorical ? 'ltc' : 'ipa',
      auditionTiming: timingSnapshot,
      appliedRateScale: 1 / timingSnapshot.speed,
    });
  }

  watch(() => source.value.id, () => {
    deletion.value = undefined;
    callAliasInput.value = '';
    mcpUnpinPrompt.value = null;
    stopRowAudition();
  });
  onBeforeUnmount(() => {
    disposed = true;
    clearMcpPollTimer();
    mcpQueryController?.abort();
    mcpQueryController = null;
    mcpOpSeq++;
    mcpQuerySeq++;
    catalogSequence++;
    scanSequence++;
    importSequence++;
    saveEntrySequence++;
    saveRuleSequence++;
    stopRowAudition();
  });
  if (!isStaticWeb && source.value.id !== MCPDICT_HUB_ID) {
    void refreshMcpStatus({ silent: true });
  }
  async function saveCustomOcRuleDictionary(payload: {
    existingBookId?: string;
    name: string;
    rules: CustomOcRuleProfile;
    callAlias?: string;
  }): Promise<boolean> {
    const cleanName = payload.name.trim();
    if (!cleanName) {
      store.pushToast(t('research.dict.oc.errNeedName'), 'warning');
      return false;
    }
    const seq = ++saveRuleSequence;
    const cloned = cloneCustomOcRules(payload.rules ?? createCustomOcTemplate('wangli-1985'));
    let bookId = payload.existingBookId;
    if (bookId) {
      const existing = userLexiconBooks.value.find((b) => b.id === bookId);
      if (!existing) return false;
      if (existing.name !== cleanName && !renameUserLexiconBook(bookId, cleanName)) {
        store.pushToast(t('research.dict.oc.errDupName'), 'warning');
        return false;
      }
      if (!updateUserLexiconBookRules(bookId, cloned)) {
        store.pushToast(t('research.dict.oc.errSaveStorage'), 'warning');
        return false;
      }
    } else {
      const uniqueBookName = uniqueName(cleanName, userLexiconBooks.value.map((b) => b.name));
      const createdId = createUserLexiconBook(uniqueBookName, undefined, 'custom-oc-rules', false);
      if (!createdId) {
        store.pushToast(t('research.dict.oc.errCreate'), 'warning');
        return false;
      }
      if (!updateUserLexiconBookRules(createdId, cloned)) {
        deleteUserLexiconBook(createdId);
        store.pushToast(t('research.dict.oc.errSaveFields'), 'warning');
        return false;
      }
      bookId = createdId;
    }
    const trimmedAlias = payload.callAlias?.trim() ?? '';
    if (trimmedAlias) {
      const owner = findAliasOwner(trimmedAlias);
      if (owner && owner.id !== bookId) {
        store.pushToast(t('research.dict.oc.aliasOccupied', { alias: trimmedAlias, owner: owner.label }), 'warning', 3200);
      } else {
        addDictionaryAlias(bookId, trimmedAlias);
      }
    }
    const lex = await ensureCustomOcRuleLexicon(bookId, cloned);
    if (disposed || seq !== saveRuleSequence) return false;
    if (!lex) {
      store.pushToast(t('research.dict.oc.errExpand'), 'warning');
      return false;
    }
    selectDictionary(bookId);
    const currentBook = userLexiconBooks.value.find((b) => b.id === bookId);
    if (!currentBook) return false;
    const loaded = await loadCustomOcRuleCatalog(currentBook);
    if (disposed || seq !== saveRuleSequence) return false;
    if (!loaded) {
      store.pushToast(t('research.dict.oc.errCatalog'), 'warning');
      return false;
    }
    catalog.value = loaded;
    store.pushToast(t('research.dict.oc.expandedToast', { name: cleanName }), 'success', 3200);
    return true;
  }

  return {
    groups, libraryQuery, pinnedSidebarSources, supersededSources, togglePinSource,
    isBuiltinDictionaryPinned, isDictionaryPinned,
    source, book, dialect, selectedHistoricalMeta, selectedSiniticMeta, selectedCitations, isMcpDictHub,
    currentPersonal, dictionaryPrefs, userLexiconBooks, personalOverrideBooks, builtinEditing, personalOnly,
    canSetPersonalActive, defaultRouteRole, isDefaultRouteActive, setAsDefaultRoute,
    openMcpUpgradeSearch, selectMcpHotDialect,
    query, searchMode, page, pageCount, visibleRows, filteredKeys, loading, catalogError,
    draft, editorUnits, pendingUnitEdits, draftPreviewIpa, changeScope, matchCount, scanning, scanProgress, selectDictionary, applySearch,
    openEntry, addEntry, selectVariant, selectUnit, clearEditor, clearBatch, previewBatch, saveEntry, saveDialectTools,
    nameDialog, beginCreate, beginRename, submitName, copyDictionary, useSelectedBook,
    deletion, beginDelete, confirmDelete, exportDictionary,
    tableImport, importError, importBusy, downloadImportExample, cancelTableImport, importFile, importPastedText, importRemoteUrl,
    reparseHistoricalImport, saveHistoricalSymbolPatches, reparseDialectByodImport, saveDialectByodSymbolPatches, switchTableImportMode, submitTableImport, saveCustomOcRuleDictionary,
    auditionTiming, isDefaultAuditionTiming, effectiveAuditionPreview, setAuditionSpeed, resetAuditionTiming,
    auditionState, playRowAudition, stopRowAudition, editRowInSynthesis, rowHasSavedProsody, clearDraftSavedProsody,
    callAliasInput, directCallAliases, hasDefaultDirectAliases, routedLanguages, callAliasConflict,
    submitCallAlias, deleteCallAlias, removeLanguageAlias, restoreLanguageAliases, restoreDictionaryAliases,
    isStaticWeb, MCPDICT_BYOD_NOTICE, MCPDICT_RELEASES_URL, MCPDICT_REPO_URL,
    mcpStatus, mcpBusy, mcpScanningDownloads, mcpDownloadCandidates, mcpLastDownloadsDir,
    mcpSourceMode, mcpRemoteReady, mcpRemoteLoading, mcpRemoteTotal, mcpRemoteMirror, mcpRemoteFetchedAt,
    mcpRemotePreviewChar, mcpRemotePreviewBusy, mcpRemotePreviewError, mcpRemotePreviewItem,
    setMcpSourceMode, refreshRemoteMcpIndex, previewRemoteMcpChar,
    mcpError, mcpPathInput, mcpCharQuery, mcpActiveChar, mcpDialectQuery,
    mcpGroupBy, mcpSelectedFacet, mcpIpaOnly, mcpHistoryOnly, mcpHideBuiltinDups, mcpPinnedOnly,
    mcpCatalog, mcpLookupResult, mcpDisplayItems, mcpSelectedItem, mcpPinningLangKey, mcpRefreshingTags, mcpUnpinPrompt,
    selectedBookReadingSummary, selectedBookReadingFilter, selectedBookNeedsTagRefresh,
    onUpdateSelectedBookReadingFilter, handleRefreshMcpTags,
    refreshMcpStatus, pickAndMountMcpDict, mountMcpDictFromInput, mountMcpDictCandidatePath, scanAndMountMcpDictDownloads, handleMcpDropFile, unmountMcpDictAction,
    formatMcpCandidateSubpath,
    loadMcpCatalog, runMcpCharLookup, clearMcpCharLookup, selectMcpItem, loadMoreMcpItems, refreshMcpQuery,
    findPinnedMcpDictBook, handlePinMcpDialect, requestUnpinMcpDialect, confirmUnpinMcpDialect,
    playMcpReadingAudition, sendMcpReadingToSynthesis,
  };
}
