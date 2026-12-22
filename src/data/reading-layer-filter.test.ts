import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MCPDICT_CLEANER_VERSION,
  buildMcpExportFromTsv,
  normalizeMcpDictCell,
  type McpIndexedItem,
} from './mcpdict-cleaner';
import {
  mcpDictBookNeedsTagRefresh,
  pinMcpDictDialect,
  refreshPinnedMcpDictBook,
} from './mcpdict-client';
import {
  extractReadingTagsFromNote,
  filterReadingCandidates,
  summarizeEntriesReadingTags,
  type ReadingLayerFilter,
} from './reading-layer-filter';
import { lookupReadingCandidateBadgeFromBooks } from './reading-layer-ui';
import { personalEntryForReading } from './pronunciation-dictionaries';
import {
  buildPersonalG2pMap,
  deleteUserLexiconBook,
  importUserLexiconBook,
  setUserLexiconBookReadingFilter,
  userLexiconBooks,
} from './user-lexicon';

function makeDummyIndexedItem(): McpIndexedItem {
  return {
    langKey: 'nanc-test',
    sourceColumn: 'nanc-test',
    packedKind: '',
    packedSlot: 0,
    historicalKind: '',
    name: '南昌話（測試）',
    shortName: '南昌測試',
    location: '江西省 南昌市',
    province: '江西',
    atlasPartition: '贛語－昌都片',
    partition: '大江－贛語',
    wordCount: 1000,
    toneSummary: '1:42, 7:5',
    tonesMap: {
      '1': ['42', '陰平'],
      '2': ['24', '陽平'],
      '5': ['213', '陰去'],
      '7': ['5', '陰入'],
    },
    sourceBook: '測試字表',
    reference: '測試文獻',
    isNonIpaMeta: false,
    isHistorical: false,
    isMicro: false,
    isTonelessMeta: false,
    synthTier: 'ipa_ready',
    probeReason: '',
    mapLevel: 2,
    adminLevel: '省會',
    isIsland: false,
    origIdx: 0,
    nameFold: '南昌话',
    shortFold: '南昌',
    hayFold: '南昌话',
  };
}

describe('reading-layer tag extraction, filtering, and MCPDict end-to-end integration', () => {
  const createdBookIds: string[] = [];

  afterEach(() => {
    vi.unstubAllGlobals();
    while (createdBookIds.length > 0) {
      deleteUserLexiconBook(createdBookIds.pop()!);
    }
  });

  it('extracts layer tags from parenthetical notes without false positives on ordinary example glosses', () => {
    expect(extractReadingTagsFromNote('文讀')).toEqual({ tags: ['wen'], gloss: '' });
    expect(extractReadingTagsFromNote('白读')).toEqual({ tags: ['bai'], gloss: '' });
    expect(extractReadingTagsFromNote('老派文讀')).toEqual({ tags: ['wen', 'old'], gloss: '' });
    expect(extractReadingTagsFromNote('新派白读')).toEqual({ tags: ['bai', 'new'], gloss: '' });
    expect(extractReadingTagsFromNote('老文')).toEqual({ tags: ['old', 'wen'], gloss: '' });
    expect(extractReadingTagsFromNote('新白')).toEqual({ tags: ['new', 'bai'], gloss: '' });
    expect(extractReadingTagsFromNote('老派，指樹木')).toEqual({ tags: ['old'], gloss: '指樹木' });
    expect(extractReadingTagsFromNote('又讀、俗音')).toEqual({ tags: ['alt', 'vulgar'], gloss: '' });
    expect(extractReadingTagsFromNote('原式:pa1(白)')).toEqual({ tags: [], gloss: '' });

    // Ordinary glosses containing 白 / 老 / 新 / 文 / 書 / 口 / 訓 must NOT trigger false layer tags
    for (const gloss of ['白菜', '白頭', '老人', '新年', '文章', '讀書', '人口', '青菜', '訓話', '新書']) {
      const res = extractReadingTagsFromNote(gloss);
      expect(res.tags, `gloss "${gloss}" should not emit tags`).toEqual([]);
      expect(res.gloss).toBe(gloss);
    }
  });

  it('extracts trailing MCPDict markers (including compound runs) and parenthetical notes in normalizeMcpDictCell', () => {
    const tones = { '1': ['42', '陰平'], '7': ['5', '陰入'] } as const;
    const res = normalizeMcpDictCell('sak7-(老派), sɿk7=(新派), sɿk7==, pa1=+(古義)', tones);
    const byIpa = new Map(res.map((r) => [r.ipa, r]));
    expect(byIpa.get('sak̚˥')?.tags).toEqual(['bai', 'old']);
    expect(byIpa.get('sɿk̚˥')?.tags).toEqual(['wen', 'new']);
    expect(byIpa.get('pa˦˨')?.tags).toEqual(['wen', 'alt']);
    expect(byIpa.get('pa˦˨')?.gloss).toBe('古義');
  });

  it('builds compact readings metadata from MCPDict TSV including 3rd-column rowNote tags', () => {
    const item = makeDummyIndexedItem();
    const tsv = [
      '石\tsak7-, sɿk7=\t',
      '白\tpʰak7-(老派), pʰɛk7=\t',
      '白\tpʰak7\t新派白讀',
      '人\tȵin2\t',
      '落\tlɔk7-, lak7=, lɔ7+\t',
    ].join('\n');

    const { response } = buildMcpExportFromTsv(item, tsv);
    expect(response.cleanerVersion).toBe(MCPDICT_CLEANER_VERSION);
    const byWord = new Map(response.entries.map((e) => [e.word, e]));

    // Unmarked single-reading entry stays compact with no unnecessary readings array
    expect(byWord.get('人')?.readings).toBeUndefined();

    // Tagged entries preserve per-reading tags cleanly
    const shi = byWord.get('石')!;
    expect(shi.readings).toEqual([
      { ipa: 'sak̚˥', tags: ['bai'] },
      { ipa: 'sɿk̚˥', tags: ['wen'] },
    ]);

    // Multi-row duplicate IPA unions tags cleanly
    const bai = byWord.get('白')!;
    const baiCol = bai.readings?.find((r) => r.ipa === 'pʰak̚˥');
    expect(baiCol?.tags).toEqual(['bai', 'old', 'new']);
  });

  it('filters literary/colloquial, older/newer, and auxiliary tags with safe fallback', () => {
    const wenFilter: ReadingLayerFilter = {
      register: 'wen',
      era: 'all',
      hideOpposing: true,
      excludeTags: [],
    };
    const wenReorderOnly: ReadingLayerFilter = {
      register: 'wen',
      era: 'all',
      hideOpposing: false,
      excludeTags: [],
    };

    // Literary + colloquial -> literary only when hideOpposing=true
    const wenBaiEntry = {
      ipaJoined: 'sak̚˥',
      altIpas: ['sɿk̚˥'],
      readingMeta: [
        { ipa: 'sak̚˥', tags: ['bai'] },
        { ipa: 'sɿk̚˥', tags: ['wen'] },
      ],
    };
    expect(filterReadingCandidates(wenBaiEntry, wenFilter)).toEqual(['sɿk̚˥']);
    expect(filterReadingCandidates(wenBaiEntry, wenReorderOnly)).toEqual(['sɿk̚˥', 'sak̚˥']);

    // Unmarked + colloquial -> unmarked kept, colloquial hidden under Literary
    const unmarkedAndBai = {
      ipaJoined: 'la˥',
      altIpas: ['lo˥'],
      readingMeta: [
        { ipa: 'la˥' },
        { ipa: 'lo˥', tags: ['bai'] },
      ],
    };
    expect(filterReadingCandidates(unmarkedAndBai, wenFilter)).toEqual(['la˥']);

    // Colloquial-only character -> safe fallback, never empty!
    const baiOnly = {
      ipaJoined: 'kʰa˥',
      altIpas: ['kʰo˥'],
      readingMeta: [
        { ipa: 'kʰa˥', tags: ['bai'] },
        { ipa: 'kʰo˥', tags: ['bai'] },
      ],
    };
    expect(filterReadingCandidates(baiOnly, wenFilter)).toEqual(['kʰa˥', 'kʰo˥']);

    // 4-way stratum: 老文 / 新文 / 老白 / 新白
    const fourWay = {
      ipaJoined: 'a˥',
      altIpas: ['b˥', 'c˥', 'd˥'],
      readingMeta: [
        { ipa: 'a˥', tags: ['new', 'bai'] },
        { ipa: 'b˥', tags: ['old', 'bai'] },
        { ipa: 'c˥', tags: ['new', 'wen'] },
        { ipa: 'd˥', tags: ['old', 'wen'] },
      ],
    };
    expect(
      filterReadingCandidates(fourWay, {
        register: 'wen',
        era: 'old',
        hideOpposing: true,
        excludeTags: [],
      }),
    ).toEqual(['d˥']);

    // Exclude 又读 / 俗读 with safe fallback
    const withAlts = {
      ipaJoined: 'm˥',
      altIpas: ['n˥', 'p˥'],
      readingMeta: [
        { ipa: 'm˥', tags: ['alt'] },
        { ipa: 'n˥', tags: ['wen'] },
        { ipa: 'p˥', tags: ['vulgar'] },
      ],
    };
    expect(
      filterReadingCandidates(withAlts, {
        register: 'all',
        era: 'all',
        hideOpposing: true,
        excludeTags: ['alt', 'vulgar'],
      }),
    ).toEqual(['n˥']);

    // Future custom tags work seamlessly in both summary & filtering
    const customEntry = {
      ipaJoined: 'x˥',
      altIpas: ['y˥'],
      readingMeta: [
        { ipa: 'x˥', tags: ['本读'] },
        { ipa: 'y˥', tags: ['又读自定义'] },
      ],
    };
    expect(
      filterReadingCandidates(customEntry, {
        register: 'all',
        era: 'all',
        hideOpposing: true,
        excludeTags: ['又读自定义'],
      }),
    ).toEqual(['x˥']);
  });

  it('persists book readingFilter, invalidates G2P map cache, formats badges, and refreshes legacy MCPDict books preserving custom prosody', async () => {
    // 1. Simulate a legacy v3 pinned MCPDict book without readingMeta, with one user-edited prosody entry
    const legacyShi = personalEntryForReading('石', 'ipa', 'sak̚˥', {}, undefined, '旧版白读', ['sɿk̚˥']);
    expect(legacyShi).not.toBeNull();
    legacyShi!.preferredDurationMs = 310;
    const legacyBook = importUserLexiconBook({
      name: '南昌話（旧版测试）',
      baseDictionaryId: 'external:mcpdict',
      callAliases: ['南昌测试'],
      sourceMeta: {
        provider: 'mcpdict',
        langId: 'nanc-legacy',
        pinned: true,
        userEdited: false,
        cleanerVersion: 3,
        sourceOrigin: 'local-apk',
      },
      entries: { [legacyShi!.key]: legacyShi! },
    });
    expect(legacyBook).not.toBeNull();
    createdBookIds.push(legacyBook!.id);
    expect(mcpDictBookNeedsTagRefresh(legacyBook!)).toBe(true);

    // Mock local export-dialect returning v4 entries with `readings`
    vi.stubGlobal('fetch', async (url: string | URL) => {
      if (String(url).endsWith('/api/lexicons/mcpdict/export-dialect')) {
        return new Response(
          JSON.stringify({
            ok: true,
            dialect: {
              langKey: 'nanc-legacy',
              name: '南昌話（旧版测试）',
              shortName: '南昌測試',
              location: '江西省 南昌市',
              province: '江西',
              atlasPartition: '贛語－昌都片',
              partition: '大江－贛語',
              wordCount: 2,
              toneSummary: '7:5',
              sourceBook: '測試',
              reference: '測試',
              isHistorical: false,
              isMicro: false,
              synthTier: 'ipa_ready',
              probeReason: '',
            },
            totalRows: 2,
            validCount: 2,
            skippedCount: 0,
            cleanerVersion: MCPDICT_CLEANER_VERSION,
            entries: [
              {
                word: '石',
                ipa: 'sak̚˥',
                altIpas: ['sɿk̚˥'],
                note: '白读；又音：sɿk̚˥',
                readings: [
                  { ipa: 'sak̚˥', tags: ['bai', 'old'] },
                  { ipa: 'sɿk̚˥', tags: ['wen'] },
                ],
              },
              {
                word: '天',
                ipa: 'tʰiɛn˦˨',
                altIpas: [],
                note: '',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const refreshed = await refreshPinnedMcpDictBook(legacyBook!.id, { source: 'local' });
    expect(refreshed.taggedEntries).toBe(1);
    expect(mcpDictBookNeedsTagRefresh(refreshed.book)).toBe(false);
    expect(refreshed.book.sourceMeta?.userEdited).toBe(false);
    // Custom prosody on `石` must survive tag refresh!
    expect(refreshed.book.entries[legacyShi!.key]?.preferredDurationMs).toBe(310);
    expect(refreshed.book.entries[legacyShi!.key]?.readingMeta).toHaveLength(2);

    const summary = summarizeEntriesReadingTags(refreshed.book.entries);
    expect(summary.hasRegisterAxis).toBe(true);
    expect(summary.hasEraAxis).toBe(true);
    expect(summary.totalTaggedEntries).toBe(1);

    // Default filter returns both readings in original order
    const mapDefault = buildPersonalG2pMap('UntPhesoca宽', refreshed.book.id, true, new Set(['ipa']));
    expect(mapDefault.get('石')).toEqual(['sak̚˥', 'sɿk̚˥']);

    // Switching book filter to Literary invalidates WeakMap cache and hides colloquial reading
    expect(
      setUserLexiconBookReadingFilter(refreshed.book.id, {
        register: 'wen',
        era: 'all',
        hideOpposing: true,
        excludeTags: [],
      }),
    ).toBe(true);
    const mapWen = buildPersonalG2pMap('UntPhesoca宽', refreshed.book.id, true, new Set(['ipa']));
    expect(mapWen.get('石')).toEqual(['sɿk̚˥']);

    // Badge lookup resolves tags cleanly for polyphone menu
    const liveBook = userLexiconBooks.value.find((b) => b.id === refreshed.book.id)!;
    const badge = lookupReadingCandidateBadgeFromBooks('石', '[sak̚˥]', [liveBook]);
    expect(badge).toContain('白');
    expect(badge).toContain('老');

    // Pinning fresh MCPDict book directly preserves readingMeta too
    const pinned = await pinMcpDictDialect('nanc-fresh-pin', { source: 'local' });
    createdBookIds.push(pinned.book.id);
    expect(pinned.book.entries['ipa:石']?.readingMeta).toEqual([
      { ipa: 'sak̚˥', tags: ['bai', 'old'] },
      { ipa: 'sɿk̚˥', tags: ['wen'] },
    ]);
  });
});
