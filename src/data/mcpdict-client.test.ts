import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeMcpDictCell, normalizeMcpDictItemCell } from './mcpdict-cleaner';
import {
  BUILTIN_DICTIONARY_SOURCES,
  addDictionaryAlias,
  getDictionaryCustomAliases,
  isDictionaryPinned,
  listActiveCallTagChips,
  listAllPinnedDictionaries,
  listPriorityCallTagChips,
  matchSupersededBuiltinDialects,
  resetDictionaryCustomAliases,
  resolveBracketDirective,
  setDictionaryAliases,
  supersededBuiltinDictIds,
  togglePinnedDictionary,
} from './dictionary-registry';
import { resolveDictionaryCitations } from './dictionary-citations';
import { MCPDICT_BYOD_NOTICE, pinMcpDictDialect, unpinMcpDictDialect } from './mcpdict-client';
import { personalEntryForReading } from './pronunciation-dictionaries';
import {
  activeUserLexiconBook,
  buildPersonalG2pMap,
  deleteUserLexiconBook,
  dictionaryPrefs,
  importUserLexiconBook,
  isPersonalOverrideBook,
  isStandaloneExternalBook,
  personalOverrideBooks,
  updateDictionaryPrefs,
  userLexiconBooks,
  writeUserLexiconEntries,
} from './user-lexicon';

describe('MCPDict pin superseding, lazy lexicon storage, and universal dictionary citations', () => {
  const createdBookIds: string[] = [];

  afterEach(() => {
    vi.unstubAllGlobals();
    while (createdBookIds.length > 0) {
      const id = createdBookIds.pop()!;
      deleteUserLexiconBook(id);
    }
    resetDictionaryCustomAliases('builtin:dia-wuu-sh');
    resetDictionaryCustomAliases('builtin:ltc-sagart2019-oc');
    resetDictionaryCustomAliases('builtin:ltc-onp');
  });

  it('tracks userEdited on MCPDict edits and invalidates buildPersonalG2pMap WeakMap cache', () => {
    const e1 = personalEntryForReading('海', 'ipa', 'he˧˦');
    expect(e1).not.toBeNull();
    const book = importUserLexiconBook({
      name: '合成音典测试点',
      baseDictionaryId: 'external:mcpdict',
      sourceMeta: { provider: 'mcpdict', langId: 'syn-test', pinned: true, userEdited: false },
      entries: { [e1!.key]: e1! },
    });
    expect(book).not.toBeNull();
    createdBookIds.push(book!.id);

    const map1 = buildPersonalG2pMap('UntPhesoca宽', book!.id, true, new Set(['ipa']));
    expect(map1.get('海')).toEqual(['he˧˦']);

    const e2 = personalEntryForReading('海', 'ipa', 'hɛ˧˦');
    expect(writeUserLexiconEntries(book!.id, [e2!])).toBe(true);
    const updatedBook = userLexiconBooks.value.find((b) => b.id === book!.id);
    expect(updatedBook?.sourceMeta?.userEdited).toBe(true);

    const map2 = buildPersonalG2pMap('UntPhesoca宽', book!.id, true, new Set(['ipa']));
    expect(map2.get('海')).toEqual(['hɛ˧˦']);
  });

  it('never folds away the `yue` dialect tone/sandhi example even when a legacy pinned MCPDict book lists it in supersedesDictIds', () => {
    const legacyBook = importUserLexiconBook({
      name: '廣州話（旧版固定）',
      baseDictionaryId: 'external:mcpdict',
      sourceMeta: {
        provider: 'mcpdict',
        langId: 'gz',
        pinned: true,
        supersedesDictIds: ['yue', 'builtin:dia-wuu-sh'],
      },
      entries: {},
    });
    expect(legacyBook).not.toBeNull();
    createdBookIds.push(legacyBook!.id);
    expect(supersededBuiltinDictIds.value.has('yue')).toBe(false);
    expect(supersededBuiltinDictIds.value.has('builtin:dia-wuu-sh')).toBe(true);
  });

  it('matches both modern dialects and historical schemes for superseding, and treats Zhengzhang OC as an upgrade over builtin derived rule table', () => {
    expect(matchSupersededBuiltinDialects('上海話', '上海市')).toContain('builtin:dia-wuu-sh');
    // Pinning MCPDict Guangzhou must NOT hide either the full Jyutping built-in or the `yue` DialectStudioView tone/sandhi example
    expect(matchSupersededBuiltinDialects('廣州白話', '廣東省 廣州市')).not.toContain('yue');
    expect(matchSupersededBuiltinDialects('廣州白話', '廣東省 廣州市')).not.toContain('builtin:yue-full');
    expect(matchSupersededBuiltinDialects('白－沙上古', '上古漢語')).toContain('builtin:ltc-sagart2019-oc');
    expect(matchSupersededBuiltinDialects('鄭張上古', '上古漢語')).toContain('builtin:ltc-zhengzhang-oc');
    expect(matchSupersededBuiltinDialects('成都話', '四川省 成都市')).toContain('builtin:dia-cmn-cd');
    expect(matchSupersededBuiltinDialects('廣韻 · 鄭張尚芳擬音', '切韻音系')).toContain('builtin:ltc-zhengzhang');
    expect(matchSupersededBuiltinDialects('老國音', '近代官話')).toContain('builtin:ltc-onp');
    expect(matchSupersededBuiltinDialects('廣韻 · unt（2026）擬音 RTR', '切韻 / 廣韻音系', ['unt切韻RTR', '廣韻::14'])).toContain('builtin:ltc-unt');
    // Pinning unt ATR or unt 通俗 must NEVER supersede built-in unt RTR (`builtin:ltc-unt`)
    expect(matchSupersededBuiltinDialects('廣韻 · unt（2026）擬音 ATR', '切韻 / 廣韻音系', ['unt切韻ATR', '廣韻::15'])).not.toContain('builtin:ltc-unt');
    expect(matchSupersededBuiltinDialects('廣韻 · unt 通俗擬音', '切韻 / 廣韻音系', ['unt通俗', '廣韻::16'])).not.toContain('builtin:ltc-unt');
  });

  it('never hides built-in unt Qieyun RTR even when a legacy pinned MCPDict unt ATR book persisted builtin:ltc-unt in supersedesDictIds', () => {
    const legacyUntAtr = importUserLexiconBook({
      name: '廣韻 · unt（2026）擬音 ATR',
      baseDictionaryId: 'external:mcpdict',
      sourceMeta: {
        provider: 'mcpdict',
        langId: '廣韻::15',
        langName: '廣韻 · unt（2026）擬音 ATR',
        shortName: 'unt切韻ATR',
        pinned: true,
        isHistorical: true,
        supersedesDictIds: ['builtin:ltc-unt'],
      },
      entries: {},
    });
    expect(legacyUntAtr).not.toBeNull();
    createdBookIds.push(legacyUntAtr!.id);
    expect(supersededBuiltinDictIds.value.has('builtin:ltc-unt')).toBe(false);
  });

  it('pins MCPDict dialect/historical tables, transfers aliases without permanent tombstones, and restores cleanly on unpin', async () => {
    vi.stubGlobal('fetch', async (url: string | URL) => {
      const u = String(url);
      if (u.endsWith('/api/lexicons/mcpdict/export-dialect')) {
        return new Response(
          JSON.stringify({
            ok: true,
            dialect: {
              langKey: 'shh',
              name: '上海話（市區）',
              shortName: '上海話',
              location: '上海市',
              province: '上海市',
              atlasPartition: '吳語－太湖片',
              partition: '兩浙－蘇滬嘉－上海',
              wordCount: 12000,
              toneSummary: '1:53',
              sourceBook: '合成吳語字表',
              reference: '合成吳語文獻',
              isHistorical: false,
              isMicro: false,
              synthTier: 'ipa_ready',
              probeReason: '',
              duplicateBuiltinId: '',
              duplicateKind: '',
            },
            totalRows: 1,
            validCount: 1,
            skippedCount: 0,
            cleanerVersion: 1,
            entries: [{ word: '海', ipa: 'he˧˦', altIpas: [], note: '阴上' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch URL: ${u}`);
    });

    const { book, alreadyPinned, supersededNames } = await pinMcpDictDialect('shh');
    createdBookIds.push(book.id);
    expect(alreadyPinned).toBe(false);
    expect(supersededNames.some((n) => n.includes('上海'))).toBe(true);
    expect(supersededBuiltinDictIds.value.has('builtin:dia-wuu-sh')).toBe(true);

    // Primary alias '上海话' now routes directly to the pinned MCPDict book, not builtin:dia-wuu-sh
    expect(resolveBracketDirective('【上海话】')?.dictionaryId).toBe(book.id);
    expect(getDictionaryCustomAliases('builtin:dia-wuu-sh')).not.toContain('上海话');
    expect(listActiveCallTagChips().some((c) => c.targetId === 'builtin:dia-wuu-sh')).toBe(false);
    expect(listPriorityCallTagChips().some((c) => c.targetId === book.id)).toBe(true);

    // Claiming another alias must not tombstone superseded built-in permanently
    setDictionaryAliases(book.id, ['上海话', '沪语']);

    // Unpin (delete) restores builtin:dia-wuu-sh & all its default aliases cleanly
    const unpinned = unpinMcpDictDialect(book.id, 'delete');
    expect(unpinned.ok).toBe(true);
    expect(supersededBuiltinDictIds.value.has('builtin:dia-wuu-sh')).toBe(false);
    expect(resolveBracketDirective('【上海话】')?.dictionaryId).toBe('builtin:dia-wuu-sh');
    expect(getDictionaryCustomAliases('builtin:dia-wuu-sh')).toContain('上海话');
    expect(listActiveCallTagChips().some((c) => c.targetId === 'builtin:dia-wuu-sh')).toBe(true);
  });

  it('provides explicit source citations for EVERY dictionary category in dictionary management', () => {
    // Every built-in dictionary source (Mandarin, English, Kana, Japanese, Korean, Cantonese, all 20 historical, all 20 sinitic)
    for (const item of BUILTIN_DICTIONARY_SOURCES) {
      const bundle = resolveDictionaryCitations({
        id: item.id,
        kind: item.kind,
        name: item.name,
        historicalSchemeId: item.builtin?.schemeId,
        siniticDialectId: item.builtin?.dialectId,
        mandarinStandard: item.builtin?.standard,
      });
      expect(bundle.summary.length, item.id).toBeGreaterThan(5);
      expect(bundle.licenseBadge.length, item.id).toBeGreaterThan(1);
      expect(bundle.items.length, `${item.id} citations`).toBeGreaterThan(0);
      expect(bundle.items[0].citation.length, `${item.id} citation text`).toBeGreaterThan(5);
    }

    // Legacy yue preset & MCPDict local hub
    for (const special of [
      { id: 'yue', kind: 'preset', name: '广州粤语 (yue-GZ) · 测试示例' },
      { id: 'mcpdict:hub', kind: 'mcpdict', name: '汉字音典 · 本地库 (MCPDict)' },
    ]) {
      const bundle = resolveDictionaryCitations(special);
      expect(bundle.items.length, special.id).toBeGreaterThan(0);
    }

    // Pinned MCPDict book preserves sourceBook & reference explicitly
    const pinnedBundle = resolveDictionaryCitations({
      id: 'ubook_mcp_demo',
      kind: 'personal',
      name: '蘇州話',
      book: {
        id: 'ubook_mcp_demo',
        name: '蘇州話',
        baseDictionaryId: 'external:mcpdict',
        externalNotice: MCPDICT_BYOD_NOTICE,
        sourceMeta: {
          provider: 'mcpdict',
          langId: 'suz',
          langName: '蘇州話',
          region: '江蘇省 蘇州市',
          partition: '兩浙－蘇滬嘉',
          sourceBook: '蘇州方言音系字表（示例）',
          reference: '葉祥苓《蘇州方言志》',
        },
        entries: {},
      },
    });
    expect(pinnedBundle.items[0].citation).toContain('蘇州方言音系字表（示例）');
    expect(pinnedBundle.items[0].citation).toContain('葉祥苓《蘇州方言志》');

    // Pure user book & custom dialect pack still have explicit local origin citations
    const userBookBundle = resolveDictionaryCitations({
      id: 'user-default',
      kind: 'personal',
      name: '我的自定义词典',
      book: { id: 'user-default', name: '我的自定义词典', entries: {} },
    });
    expect(userBookBundle.summary.length).toBeGreaterThan(5);
    expect(userBookBundle.items.length).toBeGreaterThan(0);

    const userDialectBundle = resolveDictionaryCitations({
      id: 'dia_custom',
      kind: 'dialect',
      name: '自建方言示例',
      dialect: {
        id: 'dia_custom',
        name: '自建方言示例',
        base: 'cmn',
        poseSetId: 'JD2',
        tones: [],
        sandhi: [],
        lexicon: [],
      },
    });
    expect(userDialectBundle.items.length).toBeGreaterThan(0);
  });

  it('deduplicates concurrent pinMcpDictDialect calls and parses non-JSON pickLocalMcpDictFile errors safely', async () => {
    const { pickLocalMcpDictFile } = await import('./mcpdict-client');
    let exportCalls = 0;
    vi.stubGlobal('fetch', async (url: string | URL) => {
      const u = String(url);
      if (u.endsWith('/api/lexicons/mcpdict/pick-file')) {
        return new Response('<html>502 Bad Gateway</html>', {
          status: 502,
          headers: { 'Content-Type': 'text/html' },
        });
      }
      if (u.endsWith('/api/lexicons/mcpdict/export-dialect')) {
        exportCalls += 1;
        await new Promise((r) => setTimeout(r, 10));
        return new Response(
          JSON.stringify({
            ok: true,
            dialect: {
              langKey: 'conc-test',
              name: '並發去重測試方言',
              shortName: '並發測試',
              location: '',
              province: '',
              atlasPartition: '',
              partition: '',
              wordCount: 1,
              toneSummary: '',
              sourceBook: '',
              reference: '',
              isHistorical: false,
              isMicro: false,
              synthTier: 'ipa_ready',
              probeReason: '',
              duplicateBuiltinId: '',
              duplicateKind: '',
            },
            totalRows: 1,
            validCount: 1,
            cleanerVersion: 1,
            entries: [{ word: '水', ipa: 'sy˥˥', altIpas: [], note: '阴平' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${u}`);
    });

    await expect(pickLocalMcpDictFile()).rejects.toThrow('打开文件选择器失败 (502)');

    const [p1, p2] = await Promise.all([
      pinMcpDictDialect('conc-test'),
      pinMcpDictDialect('conc-test'),
    ]);
    createdBookIds.push(p1.book.id);
    expect(exportCalls).toBe(1);
    expect(p1.book.id).toBe(p2.book.id);
  });

  it('treats Traditional and Simplified Chinese identically inside 【...】 directives and deduplicates twin chips', async () => {
    expect(resolveBracketDirective('【鄭張上古】')?.dictionaryId).toBe('builtin:ltc-zhengzhang-oc');
    expect(resolveBracketDirective('【郑张上古】')?.dictionaryId).toBe('builtin:ltc-zhengzhang-oc');
    expect(resolveBracketDirective('【老國音】')?.dictionaryId).toBe(
      resolveBracketDirective('【老国音】')?.dictionaryId,
    );
    expect(resolveBracketDirective('【粵語】')?.dictionaryId).toBe(
      resolveBracketDirective('【粤语】')?.dictionaryId,
    );
    expect(resolveBracketDirective('【閩南語】')?.dictionaryId).toBe(
      resolveBracketDirective('【闽南语】')?.dictionaryId,
    );

    const book = importUserLexiconBook({
      name: '佳木斯話（音典示例）',
      baseDictionaryId: 'external:mcpdict',
      callAliases: ['佳木斯話'],
      entries: {},
    });
    expect(book).not.toBeNull();
    if (!book) return;
    createdBookIds.push(book.id);

    setDictionaryAliases(book.id, ['佳木斯話']);
    expect(resolveBracketDirective('【佳木斯话】')?.dictionaryId).toBe(book.id);
    expect(resolveBracketDirective('【佳木斯話】')?.dictionaryId).toBe(book.id);

    const dupAdd = addDictionaryAlias(book.id, '佳木斯话');
    expect(dupAdd.ok).toBe(false);

    // Explicitly passing Trad+Simp twins or pinning MCPDict 鄭張上古 yields only 1 chip
    setDictionaryAliases(book.id, ['佳木斯話', '佳木斯话', '郑张上古', '鄭張上古']);
    const storedAliases = getDictionaryCustomAliases(book.id);
    expect(storedAliases).toEqual(['佳木斯話', '郑张上古']);
    const jmsChips = listActiveCallTagChips().filter((c) => c.targetId === book.id && c.label.includes('佳木斯'));
    expect(jmsChips).toHaveLength(1);
    expect(listPriorityCallTagChips().filter((c) => c.targetId === book.id && c.label.includes('佳木斯'))).toHaveLength(1);

    // Mock MCPDict pin for 鄭張上古 and verify only a single canonical chip exists
    vi.stubGlobal('fetch', async (url: string | URL) => {
      if (String(url).endsWith('/api/lexicons/mcpdict/export-dialect')) {
        return new Response(
          JSON.stringify({
            ok: true,
            dialect: {
              langKey: '鄭張上古',
              name: '上古擬音（鄭張尚芳）',
              shortName: '鄭張上古',
              location: '',
              province: '历史音',
              atlasPartition: '上古音',
              partition: '上古音',
              wordCount: 5000,
              toneSummary: '',
              sourceBook: '',
              reference: '',
              isHistorical: true,
              isMicro: false,
              synthTier: 'ipa_ready',
              probeReason: '',
              duplicateBuiltinId: 'builtin:ltc-zhengzhang-oc',
              duplicateKind: 'upgrade',
            },
            totalRows: 1,
            validCount: 1,
            cleanerVersion: 1,
            entries: [{ word: '水', ipa: 'l̥jwiʔ', altIpas: [], note: '上古' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    setDictionaryAliases(book.id, ['佳木斯話']);
    const pinnedZz = await pinMcpDictDialect('鄭張上古');
    createdBookIds.push(pinnedZz.book.id);
    const zzAliases = getDictionaryCustomAliases(pinnedZz.book.id);
    const zzMainCount = zzAliases.filter((a) => a === '郑张上古' || a === '鄭張上古').length;
    expect(zzMainCount).toBe(1);
    const zzChips = listPriorityCallTagChips().filter(
      (c) => c.targetId === pinnedZz.book.id && (c.label === '郑张上古' || c.label === '鄭張上古'),
    );
    expect(zzChips).toHaveLength(1);
  });

  it('guards activeBookId against standalone external/MCPDict books and unifies pinning across built-ins and personal books', async () => {
    const prevPrefs = { ...dictionaryPrefs.value };
    try {
      const mcpEntry = personalEntryForReading('老', 'ltc', 'lɑu˨˩˦');
      const histBook = importUserLexiconBook({
        name: '老國音',
        baseDictionaryId: 'external:mcpdict',
        sourceMeta: {
          provider: 'mcpdict',
          langId: '老國音',
          langName: '老國音',
          partition: '近代官話',
          isHistorical: true,
          pinned: true,
        },
        entries: mcpEntry ? { [mcpEntry.key]: mcpEntry } : {},
      });
      expect(histBook).not.toBeNull();
      createdBookIds.push(histBook!.id);

      expect(isPersonalOverrideBook(histBook!)).toBe(false);
      expect(isStandaloneExternalBook(histBook!)).toBe(true);
      expect(personalOverrideBooks.value.some((b) => b.id === histBook!.id)).toBe(false);

      // Even if a caller attempts to write a pinned MCPDict book ID into activeBookId, self-healing refuses it
      updateDictionaryPrefs({ activeBookId: histBook!.id });
      expect(dictionaryPrefs.value.activeBookId).not.toBe(histBook!.id);
      expect(isPersonalOverrideBook(activeUserLexiconBook.value)).toBe(true);

      // Unified pinning supports personal books and built-in dialects without creating duplicates
      const defaultPersonalId = activeUserLexiconBook.value.id;
      const wasPinned = isDictionaryPinned(defaultPersonalId);
      if (!wasPinned) togglePinnedDictionary(defaultPersonalId);
      try {
        const pinnedIds = listAllPinnedDictionaries().map((d) => d.id);
        expect(pinnedIds).toContain(histBook!.id);
        expect(pinnedIds).toContain(defaultPersonalId);
        expect(new Set(pinnedIds).size).toBe(pinnedIds.length);
      } finally {
        if (!wasPinned && isDictionaryPinned(defaultPersonalId)) {
          togglePinnedDictionary(defaultPersonalId);
        }
      }
    } finally {
      updateDictionaryPrefs(prevPrefs);
    }
  });

  it('normalizes post-vocalic superscript velar nasal ᵑ to ŋ and syll. to syllabic diacritic in parity with Python', () => {
    const toneMap = { '1': ['53', '陰平'], '4': ['51', '陽平'], '6': ['213', '陽去'] } as const;
    const coda = normalizeMcpDictCell('zaᵑ6', toneMap)[0];
    expect(coda.displayIpa).toBe('zaᵑ˨˩˧');
    expect(coda.ipa).toBe('zaŋ˨˩˧');
    const onset = normalizeMcpDictCell('ᵑɡa1', toneMap)[0];
    expect(onset.ipa).toBe('ɡa˥˧');
    const syll = normalizeMcpDictCell('ŋsyll.4', toneMap)[0];
    expect(syll.displayIpa).toBe('ŋ̍˥˩');
    expect(syll.ipa).toBe('ŋ̩˥˩');
    const en = normalizeMcpDictCell('me\u03036', toneMap)[0];
    expect(en.ipa).toBe('mẽ˨˩˧');
    const yn = normalizeMcpDictCell('y\u03031', toneMap)[0];
    expect(yn.ipa).toBe('ỹ˥˧');

    // Combining breve short vowels (Karlgren `pwăt` -> NFC `pwăt`) pass validation while Vietnamese-only letters stay rejected
    const gyKgBa = [...Array(4).fill('p'), 'pwa\u0306t', ...Array(13).fill('p'), '幫開二山入', '山', '開二山幫', '黠', '黠', '博拔'].join('/');
    const kgRes = normalizeMcpDictItemCell(
      { packedKind: 'gy', packedSlot: 4, historicalKind: '', tonesMap: {} },
      gyKgBa,
    );
    expect(kgRes).toHaveLength(1);
    expect(kgRes[0].ipa).toBe('pwăt̚˧');
    expect(normalizeMcpDictCell('đường1', toneMap)).toHaveLength(0);
    expect(normalizeMcpDictCell('mạ1', toneMap)).toHaveLength(0);
  });
});
