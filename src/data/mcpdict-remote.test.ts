import { afterEach, describe, expect, it, vi } from 'vitest';
import { MCPDICT_RELEASES_URL, findPinnedMcpDictBook, pinMcpDictDialect, unpinMcpDictDialect } from './mcpdict-client';
import {
  buildMcpExportFromTsv,
  normalizeMcpDictItemCell,
  parseMcpTonesJson,
  probeMcpDialectSamples,
  type McpIndexedItem,
} from './mcpdict-cleaner';
import {
  clearRemoteMcpCacheForTests,
  loadRemoteMcpIndex,
  lookupRemoteMcpDialectChar,
  queryRemoteMcpCatalog,
} from './mcpdict-remote';
import { deleteUserLexiconBook, userLexiconBooks } from './user-lexicon';

const SAMPLE_DETAILS_JSON = JSON.stringify({
  成都: {
    語言: '成都話',
    簡稱: '成都',
    地點: '四川省/成都市',
    省: '四川',
    地圖集二分區: '西南官話－川黔片',
    音典分區: '中上江－荆益－上江－川黔',
    字表來源: '《四川成都话音系词汇调查研究》',
    參考文獻: '成都音系文献',
    聲調: JSON.stringify({ '1': ['45', '1', '1a', '陰平'], '2': ['21', '2', '1b', '陽平'], '3': ['42', '3', '2', '上'], '5': ['213', '5', '3', '去'] }),
  },
  蘇州: {
    語言: '蘇州話',
    簡稱: '蘇州',
    地點: '江蘇省/蘇州市',
    省: '江蘇',
    地圖集二分區: '吳語－太湖片',
    音典分區: '兩浙－蘇滬嘉',
    字表來源: '《蘇州方言志》',
    聲調: JSON.stringify({ '1': ['44', '1', '1a', '陰平'], '5': ['523', '5', '3a', '陰去'] }),
  },
  香港: {
    語言: '香港粵語標準音',
    簡稱: '香港',
    地點: '香港',
    省: '香港',
    地圖集二分區: '粵語－廣府片',
    音典分區: '嶺南－粵語',
    聲調: JSON.stringify({ '1': ['55', '1', '1a', '陰平'], '2': ['35', '2', '2a', '陰上'], '4': ['11', '4', '1b', '陽平'], '6': ['22', '6', '3b', '陽去'] }),
  },
  鄭張上古: {
    語言: '上古擬音（鄭張尚芳）',
    簡稱: '鄭張上古',
    地圖集二分區: '歷史音',
    音典分區: '歷史音',
    聲調: '{}',
  },
  廣韻: {
    語言: '廣韻拼音和擬音',
    簡稱: '廣韻',
    地圖集二分區: '歷史音',
    音典分區: '歷史音',
    聲調: JSON.stringify({ '1': ['', '1', '1', '平'], '2': ['', '3', '2', '上'], '3': ['', '5', '3', '去'], '4': ['', '7', '4', '入'] }),
  },
});

const SAMPLE_CHENGDU_TSV = [
  '#漢字\t音標\t解釋',
  '水\tsuei3\t',
  '風\tfoŋ1\t',
  '成\ttsʰən2\t又讀',
  '都\ttu1\t',
].join('\n');

const SAMPLE_HK_JYUTPING_TSV = [
  '#漢字\t音標\t解釋',
  '一\tjat1\t',
  '二\tji6\t',
  '三\tsaam1\t',
  '四\tsei3\t',
  '水\tseoi2\t',
  '人\tjan4\t',
  '話\twaa6\t',
  '光\tgwong1\t',
  '誇\tkwaa1\t',
  '月\tjyut6\t',
].join('\n');

describe('MCPDict direct official-repository mode and pure TS phonological cleaner', () => {
  const createdIds: string[] = [];

  afterEach(() => {
    vi.unstubAllGlobals();
    clearRemoteMcpCacheForTests();
    while (createdIds.length > 0) {
      const id = createdIds.pop()!;
      const pinned = userLexiconBooks.value.find((b) => b.id === id);
      if (pinned?.sourceMeta?.provider === 'mcpdict') {
        unpinMcpDictDialect(id, 'delete');
      } else {
        deleteUserLexiconBook(id);
      }
    }
  });

  it('normalizes general dialects, packed historical columns, and Old Chinese on par with engine cleaner', () => {
    const shTones = parseMcpTonesJson({ '1': ['53', '1', '1', '阴平'], '5': ['34', '5', '3a', '阴去'], '7': ['55', '7', '4a', '阴入'] });
    const shItem = {
      packedKind: '' as const,
      packedSlot: 0,
      historicalKind: '' as const,
      tonesMap: shTones,
    };
    const shRes = normalizeMcpDictItemCell(shItem, 'sɿ5, bɦa1(白讀), ma1(33)');
    expect(shRes.map((r) => r.ipa)).toEqual(['sɿ˧˦', 'bʱa˥˧', 'ma˥˧']);
    expect(shRes[2].note).toContain('变调:(˧˧)');

    const zzOcItem = { packedKind: '' as const, packedSlot: 0, historicalKind: 'old_chinese' as const, tonesMap: {} };
    expect(normalizeMcpDictItemCell(zzOcItem, '*hljwiʔ〚書脂合〛')[0]?.ipa).toBe('l̥jwiʔ');

    const bsOcItem = { packedKind: '' as const, packedSlot: 0, historicalKind: 'baisha' as const, tonesMap: {} };
    expect(normalizeMcpDictItemCell(bsOcItem, '*N-pˤrak')[0]).toMatchObject({
      ipa: 'mpˤrak',
      displayIpa: 'N-pˤrak',
    });
    expect(normalizeMcpDictItemCell(bsOcItem, '［g］（r）u')[0]).toMatchObject({
      ipa: 'ɡu',
      displayIpa: '[ɡ](r)u',
    });

    const msoegItem = { packedKind: 'gy' as const, packedSlot: 17, historicalKind: '' as const, tonesMap: {} };
    const msoegRow = [...Array(17).fill('x'), 'sɑq', '心開一唐入', '宕', '開一宕心', '鐸', '鐸', '蘇各'].join('/');
    expect(normalizeMcpDictItemCell(msoegItem, msoegRow)[0]).toMatchObject({
      ipa: 'sɑq̚˧',
      displayIpa: 'sɑq',
    });

    const fixItem = {
      packedKind: '' as const,
      packedSlot: 0,
      historicalKind: '' as const,
      tonesMap: parseMcpTonesJson({ '1': ['3204', '1', '1a', '阴平'] }),
    };
    const fixed = normalizeMcpDictItemCell(fixItem, 'tɕʰʑᵉ1, mæⁿ1, łau1, nu4');
    expect(fixed.map((r) => [r.displayIpa, r.ipa])).toEqual([
      ['tɕʰʑᵉ˧˨˩˦', 'tɕʰʑe˧˨˩˦'],
      ['mæⁿ˧˨˩˦', 'mæ̃˧˨˩˦'],
      ['ɬau˧˨˩˦', 'ɬau˧˨˩˦'],
      ['nu', 'nu'],
    ]);

    const gy14Item = { packedKind: 'gy' as const, packedSlot: 14, historicalKind: '' as const, tonesMap: {} };
    const gySlots = [
      'sjwix', 'sywijX', 'sjwii2', 'syii2',
      'ɕwi˧˥', 'ɕi̯wi˧˥', 'ɕjwi˧˥', 'ɕiwi˧˥', 'ɕiwi˧˥', 'ɕjwiə˧˥',
      'ɕwiX', 'ɕjwiX', 'ɕwiX', 'ɕwiX',
      'ɕwiq', 'ɕwiq', 'ɕwiq', 'ɕwiq',
      '書脂合三上', '止', '合三止書', '旨', '旨', '式軌',
    ].join('/');
    expect(normalizeMcpDictItemCell(gy14Item, gySlots)[0]?.ipa).toBe('ɕwi˧˥');

    const zyyyItem = {
      packedKind: 'zyyy' as const,
      packedSlot: 4,
      historicalKind: '' as const,
      tonesMap: parseMcpTonesJson({ '3': ['214', '上聲'] }),
    };
    expect(normalizeMcpDictItemCell(zyyyItem, '**ʃiɛu3/ʂiau3/ʂjaw3/ʂjaw3/ʂjaw3**')[0]).toMatchObject({
      ipa: 'ʂjaw˨˩˦',
      note: expect.stringContaining('入派三聲/去作陽'),
    });
  });

  it('rejects Jyutping/Tailo romanizations, preserves genuine implosive/nasal IPA, and detects toneless tables', () => {
    const baseItem = {
      packedKind: '' as const,
      packedSlot: 0,
      historicalKind: '' as const,
      isNonIpaMeta: false,
      isHistorical: false,
      isTonelessMeta: false,
    };

    const hkProbe = probeMcpDialectSamples(
      { ...baseItem, tonesMap: parseMcpTonesJson({ '1': ['55'], '4': ['11'], '6': ['22'] }) },
      ['ling4', 'jau1', 'dou6', 'cat1', 'zim1', 'kwaa1'],
    );
    expect(hkProbe.synthTier).toBe('lookup_only');

    const khProbe = probeMcpDialectSamples(
      { ...baseItem, tonesMap: parseMcpTonesJson({ '1': ['55'], '4': ['3'], '7': ['33'], '8': ['5'] }) },
      ['it4', 'tsit8', 'ting1', 'tshit4', 'tng7'],
    );
    expect(khProbe.synthTier).toBe('lookup_only');

    const haikouProbe = probeMcpDialectSamples(
      { ...baseItem, tonesMap: parseMcpTonesJson({ '1': ['23'], '6': ['33'], '9': ['55'] }) },
      ['ɗi1', 'loŋ2', 'fi9', 'vi6', 'mi1'],
    );
    expect(haikouProbe.synthTier).toBe('ipa_ready');

    const tonelessProbe = probeMcpDialectSamples(
      { ...baseItem, isTonelessMeta: true, tonesMap: parseMcpTonesJson({ '1': [''], '5': [''] }) },
      ['it1', 'kʰau5', 'van5'],
    );
    expect(tonelessProbe.synthTier).toBe('ipa_ready');
    expect(tonelessProbe.isToneless).toBe(true);

    const directChaoProbe = probeMcpDialectSamples(
      { ...baseItem, isTonelessMeta: false, tonesMap: {} },
      ['ɕy35', 'ma213', 'pak55'],
    );
    expect(directChaoProbe.synthTier).toBe('ipa_ready');
    expect(directChaoProbe.isToneless).toBe(false);
  });

  it('loads upstream index with CDN->GitHub fallback, queries with trad/simp folding, and exports/pins remote dialects', async () => {
    const fetchedUrls: string[] = [];
    vi.stubGlobal('fetch', async (url: string | URL) => {
      const u = String(url);
      fetchedUrls.push(u);
      if (u.startsWith('https://cdn.jsdelivr.net/') && u.endsWith('_%E8%A9%B3%E6%83%85.json')) {
        return new Response('mirror down', { status: 503 });
      }
      if (u.startsWith('https://raw.githubusercontent.com/') && u.endsWith('_%E8%A9%B3%E6%83%85.json')) {
        return new Response(SAMPLE_DETAILS_JSON, { status: 200 });
      }
      if (u.endsWith('%E6%88%90%E9%83%BD.tsv')) {
        return new Response(SAMPLE_CHENGDU_TSV, { status: 200 });
      }
      if (u.endsWith('%E9%A6%99%E6%B8%AF.tsv')) {
        return new Response(SAMPLE_HK_JYUTPING_TSV, { status: 200 });
      }
      throw new Error(`Unexpected URL: ${u}`);
    });

    const idx = await loadRemoteMcpIndex();
    expect(idx.mirrorLabel).toBe('GitHub Raw');
    // 成都 + 蘇州 + 香港 + 鄭張上古 + 14 unpacked 廣韻 slots = 18 items
    expect(idx.total).toBe(18);
    expect(fetchedUrls.some((u) => u.startsWith('https://cdn.jsdelivr.net/'))).toBe(true);

    const suzSearch = queryRemoteMcpCatalog({ query: '苏州' });
    expect(suzSearch.items[0]?.langKey).toBe('蘇州');

    const cdSearch = queryRemoteMcpCatalog({ query: '成都' });
    expect(cdSearch.items[0]?.duplicateKind).toBe('complementary');
    expect(cdSearch.items[0]?.duplicateBuiltinId).toBe('builtin:dia-cmn-cd');

    const zzSearch = queryRemoteMcpCatalog({ query: '郑张上古', historyOnly: true });
    expect(zzSearch.items[0]?.duplicateKind).toBe('upgrade');

    // Preview single character in remote TSV and ensure variant expansion works on export
    const preview = await lookupRemoteMcpDialectChar('成都', '風');
    expect(preview.item.readings[0]?.ipa).toBe('foŋ˦˥');

    const { book, alreadyPinned } = await pinMcpDictDialect('成都', { source: 'remote' });
    createdIds.push(book.id);
    expect(alreadyPinned).toBe(false);
    expect(book.sourceMeta?.sourceOrigin).toBe('remote-repo');
    expect(book.sourceMeta?.sourceUrl).toContain('%E6%88%90%E9%83%BD.tsv');
    expect(findPinnedMcpDictBook('成都')?.id).toBe(book.id);

    // Jyutping table is rejected cleanly during remote pin and filtered from ipaOnly catalog afterwards
    await expect(pinMcpDictDialect('香港', { source: 'remote' })).rejects.toThrow(/仅支持查阅/u);
    const afterHk = queryRemoteMcpCatalog({ query: '香港', ipaOnly: true });
    expect(afterHk.items).toHaveLength(0);
    expect(MCPDICT_RELEASES_URL).toContain('github.com/osfans/MCPDict');

    const variants = new Map<string, Set<string>>([['風', new Set(['風', '风'])]]);
    const exp = buildMcpExportFromTsv(
      {
        langKey: '成都',
        sourceColumn: '成都',
        packedKind: '',
        packedSlot: 0,
        historicalKind: '',
        name: '成都話',
        shortName: '成都',
        location: '四川省 成都市',
        province: '四川',
        atlasPartition: '',
        partition: '',
        wordCount: 0,
        toneSummary: '',
        tonesMap: parseMcpTonesJson({ '1': ['45'], '2': ['21'], '3': ['42'] }),
        sourceBook: '',
        reference: '',
        isNonIpaMeta: false,
        isHistorical: false,
        isMicro: false,
        isTonelessMeta: false,
        synthTier: 'ipa_ready',
        probeReason: '',
        mapLevel: 0,
        adminLevel: '',
        isIsland: false,
        origIdx: 0,
        nameFold: '成都话',
        shortFold: '成都',
        hayFold: '成都',
      } satisfies McpIndexedItem,
      SAMPLE_CHENGDU_TSV,
      variants,
    );
    expect(exp.response.entries.some((e) => e.word === '风' && e.ipa === 'foŋ˦˥')).toBe(true);
  });
});
