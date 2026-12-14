import { describe, expect, it } from 'vitest';
import { HISTORICAL_CHINESE_SCHEMES, LYRICS_LANGUAGE_OPTIONS, SINITIC_DIALECT_SCHEMES } from '@vocalcut/g2p';
import {
  buildArrangerDialectOptions,
  buildArrangerDictionaryOptions,
  dictionaryIdForTrackLanguage,
  isDialectArrangerDictionary,
  isMandarinArrangerDictionary,
  resolveArrangerDictionary,
} from '../src/components/studio/arranger-dictionaries';
import {
  analyzeLyrics,
  applyMandarinReadingOverrides,
  mergeLyrics,
  readingStandard,
  rebindLyrics,
  visibleMandarinStandards,
  type LyricRow,
} from '../src/components/studio/arranger-edit';
import { parseBatchLyricsSlots } from '../src/components/studio/batch-lyrics';
import { pipaXingExample } from '../src/components/studio/pipa-xing-example';
import { deleteDialect, saveDialect } from '../src/data/dialect-user-library';
import { createIpaPoseSet, deleteIpaPoseSet, getSelectedIpaPoseMatch } from '../src/data/ipa-pose-sets';
import { phoneTraits, splitPhoneNotation } from '../src/data/ipa-segments';
import {
  createUserLexiconBook,
  deleteUserLexiconBook,
  dictionaryPrefs,
  saveSyllableToUserLexicon,
  updateDictionaryPrefs,
} from '../src/data/user-lexicon';

function makeRow(overrides: Partial<LyricRow> & { id: string; char: string; ipa: string }): LyricRow {
  return {
    choices: [overrides.ipa],
    score: '',
    restBefore: 0,
    ...overrides,
  };
}

describe('arranger dictionary switching and lyric rebinding', () => {
  it('preserves manual IPA edits on unchanged characters when refreshIpa is false', () => {
    const previous: LyricRow[] = [
      makeRow({
        id: 'r1',
        char: '司',
        ipa: 'sɿ˥',
        choices: ['sɿ˥', 'sɹ̩˥'],
        score: '[2]/',
        vibratoCents: 35,
        phonation: 'breathy',
        marks: ['@rit'],
        phoneBoundaries: { ipa: 'sɿ˥', ratios: { 0: 0.4 } },
      }),
      makeRow({
        id: 'r2',
        char: '马',
        ipa: 'ma˨˩˦',
        choices: ['ma˨˩˦'],
        score: '[3]/',
      }),
    ];

    const next: LyricRow[] = [
      makeRow({ id: 'n1', char: '司', ipa: 's̟ɹ̟̍˥', choices: ['s̟ɹ̟̍˥'] }),
      makeRow({ id: 'n2', char: '牛', ipa: 'njoʊ˧˥', choices: ['njoʊ˧˥'] }),
    ];

    const rebound = rebindLyrics(previous, next, { refreshIpa: false });
    expect(rebound).toHaveLength(2);
    expect(rebound[0].id).toBe('r1');
    expect(rebound[0].ipa).toBe('sɿ˥');
    expect(rebound[0].choices).toEqual(['sɿ˥', 'sɹ̩˥', 's̟ɹ̟̍˥']);
    expect(rebound[0].score).toBe('[2]/');
    expect(rebound[0].vibratoCents).toBe(35);
    expect(rebound[0].phonation).toBe('breathy');
    expect(rebound[0].marks).toEqual(['@rit']);
    expect(rebound[0].phoneBoundaries).toEqual({ ipa: 'sɿ˥', ratios: { 0: 0.4 } });

    expect(rebound[1].id).toBe('r2');
    expect(rebound[1].char).toBe('牛');
    expect(rebound[1].ipa).toBe('njoʊ˧˥');
    expect(rebound[1].score).toBe('[3]/');
    expect(rebound[1].phoneBoundaries).toBeUndefined();
  });

  it('replaces IPA and choices on dictionary switch while keeping musical state and clearing stale boundaries', () => {
    const previous: LyricRow[] = [
      makeRow({
        id: 'r1',
        char: '司',
        ipa: 'sɹ̩˥',
        choices: ['sɹ̩˥'],
        tone: '55',
        language: 'zh',
        score: '[2]/',
        vibratoCents: 28,
        phonation: 'modal',
        marks: ['@hold'],
        phoneBoundaries: { ipa: 'sɹ̩˥', ratios: { 0: 0.35 } },
        predictedPhoneMs: { ipa: 'sɹ̩˥', durationsMs: [120, 180], bpm: 90 },
        preferredSmp: 14400,
      }),
    ];

    const narrowNext: LyricRow[] = [
      makeRow({
        id: 'n1',
        char: '司',
        ipa: 's̟ɹ̟̍˥',
        choices: ['s̟ɹ̟̍˥'],
        language: 'zh',
      }),
    ];

    // Same-language Mandarin standard switch keeps tone when missing
    const switchedSameLang = rebindLyrics(previous, narrowNext, {
      refreshIpa: true,
      keepToneWhenMissing: true,
    });
    expect(switchedSameLang[0].id).toBe('r1');
    expect(switchedSameLang[0].score).toBe('[2]/');
    expect(switchedSameLang[0].vibratoCents).toBe(28);
    expect(switchedSameLang[0].phonation).toBe('modal');
    expect(switchedSameLang[0].marks).toEqual(['@hold']);
    expect(switchedSameLang[0].ipa).toBe('s̟ɹ̟̍˥');
    expect(switchedSameLang[0].choices).toEqual(['s̟ɹ̟̍˥']);
    expect(switchedSameLang[0].tone).toBe('55');
    expect(switchedSameLang[0].phoneBoundaries).toBeUndefined();
    expect(switchedSameLang[0].predictedPhoneMs).toBeUndefined();
    expect(switchedSameLang[0].preferredSmp).toBeUndefined();

    // Cross-language switch clears tone when language changes and new reading has no tone
    const crossLangNext: LyricRow[] = [
      makeRow({
        id: 'n2',
        char: '司',
        ipa: 'ɕi',
        choices: ['ɕi'],
        language: 'ja',
      }),
    ];
    const switchedCrossLang = rebindLyrics(previous, crossLangNext, {
      refreshIpa: true,
      keepToneWhenMissing: true,
    });
    expect(switchedCrossLang[0].ipa).toBe('ɕi');
    expect(switchedCrossLang[0].language).toBe('ja');
    expect(switchedCrossLang[0].tone).toBeUndefined();
  });

  it('refreshes matching characters in LCS mergeLyrics when refreshIpa is true', () => {
    const previous: LyricRow[] = [
      makeRow({ id: 'r1', char: '司', ipa: 'sɹ̩˥', score: '[2]/', language: 'zh' }),
      makeRow({ id: 'r2', char: '马', ipa: 'ma˨˩˦', score: '[3]/', language: 'zh' }),
    ];
    const next: LyricRow[] = [
      makeRow({ id: 'n1', char: '江', ipa: 't͡ɕjɑŋ˥', language: 'zh' }),
      makeRow({ id: 'n2', char: '司', ipa: 's̟ɹ̟̍˥', language: 'zh' }),
      makeRow({ id: 'n3', char: '马', ipa: 'mä˨˩˧', language: 'zh' }),
    ];

    const merged = mergeLyrics(previous, next, { refreshIpa: true, keepToneWhenMissing: false });
    expect(merged.map((r) => r.char)).toEqual(['江', '司', '马']);
    expect(merged[1].id).toBe('r1');
    expect(merged[1].score).toBe('[2]/');
    expect(merged[1].ipa).toBe('s̟ɹ̟̍˥');
    expect(merged[2].id).toBe('r2');
    expect(merged[2].score).toBe('[3]/');
    expect(merged[2].ipa).toBe('mä˨˩˧');
  });

  it('updates《琵琶行》syllable IPAs from UntPhesoca宽 to UntPhesoca严 while preserving row ids, scores, and polyphone overrides', async () => {
    const broadRaw = await analyzeLyrics(pipaXingExample.lyrics, 'UntPhesoca宽', 'JD2', false, {
      primaryLang: 'zh',
      singing: true,
      bpm: pipaXingExample.bpm,
    });
    const broadRows = applyMandarinReadingOverrides(
      broadRaw.map((row, idx) => ({ ...row, id: `pipa_${idx}`, score: `[${(idx % 5) + 1}]/`, tone: '55' })),
      pipaXingExample.readingOverrides,
      'UntPhesoca宽',
    );

    expect(broadRows).toHaveLength(609);
    expect(broadRows[604]?.char).toBe('司');
    expect(broadRows[604]?.ipa).toBe('sɹ̩˥');
    expect(broadRows[606]?.char).toBe('青');
    expect(broadRows[606]?.ipa).toBe('tɕʰiŋ˥');
    expect(broadRows[607]?.char).toBe('衫');
    expect(broadRows[607]?.ipa).toBe('ʂan˥');
    expect(broadRows[608]?.char).toBe('湿');
    expect(broadRows[608]?.ipa).toBe('ʂɻ̍˥');
    expect(broadRows[60]?.ipa).toBe('tʰan˧˥');
    expect(broadRows[81]?.ipa).toBe('tʂʰʊŋ˧˥');

    const narrowRaw = await analyzeLyrics(pipaXingExample.lyrics, 'UntPhesoca严', 'JD2', false, {
      primaryLang: 'zh',
      singing: true,
      bpm: pipaXingExample.bpm,
    });
    const narrowOverrides = applyMandarinReadingOverrides(
      narrowRaw,
      pipaXingExample.readingOverrides,
      'UntPhesoca严',
    );
    const updated = rebindLyrics(broadRows, narrowOverrides, {
      refreshIpa: true,
      keepToneWhenMissing: true,
    });

    expect(updated).toHaveLength(609);
    for (let i = 0; i < broadRows.length; i++) {
      expect(updated[i].id).toBe(broadRows[i].id);
      expect(updated[i].score).toBe(broadRows[i].score);
    }
    expect(updated[604]?.ipa).toBe('s̟ɹ̟̍˥');
    expect(updated[606]?.ipa).toBe('t͡ɕʰjɪŋ̚˥');
    expect(updated[607]?.ipa).toBe('ʂ̺a̠n̚˥');
    expect(updated[608]?.ipa).toBe('ʂ̺ɻ̺̍˥');
    // Tang-poetry polyphone overrides ('弹' tan2, '重' chong2) must also refresh to UntPhesoca严
    expect(updated[60]?.ipa).toBe('tʰa̠n̚˧˥');
    expect(updated[81]?.ipa).toBe('t͡ʂ̺ʰʷʊŋʷ̚˧˥');
  });

  it('defaults all dictionary settings to UntPhesoca宽, exposes narrow standards in UI, and maps retracted ɹ̠̩ to retroflex apical pose ʅ', async () => {
    expect(dictionaryPrefs.value.zhStandard).toBe('UntPhesoca宽');
    expect(dictionaryPrefs.value.zhDictionaryId).toBe('mandarin:UntPhesoca宽');
    expect(visibleMandarinStandards).toEqual([
      'UntPhesoca宽',
      'UntPhesoca严',
      'Standard Chinese (Beijing)',
      'Standard Chinese (Beijing)严',
    ]);
    expect(readingStandard(undefined)).toBe('UntPhesoca宽');
    expect(readingStandard('UntPhesoca严')).toBe('UntPhesoca严');
    expect(readingStandard('Standard Chinese (Beijing)严')).toBe('Standard Chinese (Beijing)严');
    expect(readingStandard('Standard Chinese (Beijing)')).toBe('Standard Chinese (Beijing)');

    expect(splitPhoneNotation('tʃ̺ɹ̠̩˥')).toEqual(['tʃ̺', 'ɹ̠̩']);
    expect(phoneTraits('ɹ̠̩').syllabic).toBe(true);

    const retroPose = Array.from({ length: 19 }, (_, i) => i * 0.05);
    const dentalPose = Array.from({ length: 19 }, (_, i) => -i * 0.05);
    const setId = createIpaPoseSet('test-retracted-apical', { 'ʅ': retroPose, 'ɿ': dentalPose });
    expect(setId).toBeTruthy();
    try {
      expect(getSelectedIpaPoseMatch('ɹ̠̩', setId)?.matchedKey).toBe('ʅ');
      expect(getSelectedIpaPoseMatch('ɹ̩̠', setId)?.matchedKey).toBe('ʅ');
      expect(getSelectedIpaPoseMatch('ɹ̩', setId)?.matchedKey).toBe('ɿ');
    } finally {
      if (setId) deleteIpaPoseSet(setId);
    }

    const untRows = await analyzeLyrics('知吃诗字词四', 'UntPhesoca宽', 'JD2', false);
    const bjRows = await analyzeLyrics('知吃诗字词四', 'Standard Chinese (Beijing)', 'JD2', false);
    const switched = rebindLyrics(untRows, bjRows, { refreshIpa: true, keepToneWhenMissing: true });
    expect(switched.map((r) => r.ipa)).toEqual(['tʃ̺ɹ̠̩˥', 'tʃ̺ʰɹ̠̩˥', 'ʃ̺ɹ̠̩˥', 'tsɹ̩˥˩', 'tsʰɹ̩˧˥', 'sɹ̩˥˩']);
  });

  it('resolves and lists every system dictionary including all 16 historical Chinese schemes, Cantonese, dialects, personal books, and foreign built-ins', () => {
    expect(LYRICS_LANGUAGE_OPTIONS.some((o) => o.id === 'ltc')).toBe(true);
    expect(LYRICS_LANGUAGE_OPTIONS.some((o) => o.id === 'ko')).toBe(true);

    expect(readingStandard('mandarin:UntPhesoca严')).toBe('UntPhesoca严');
    expect(readingStandard('builtin:ltc-unt')).toBe('builtin:ltc-unt');
    expect(readingStandard('builtin:ltc-high-tang')).toBe('builtin:ltc-high-tang');
    expect(readingStandard('builtin:ltc-pboc')).toBe('builtin:ltc-pboc');
    expect(readingStandard('builtin:yue-full')).toBe('builtin:yue-full');
    expect(readingStandard('yue')).toBe('yue');
    expect(readingStandard('english')).toBe('english');
    expect(readingStandard('japanese')).toBe('japanese');
    expect(readingStandard('kana')).toBe('kana');
    expect(readingStandard('korean')).toBe('korean');
    expect(readingStandard('nonexistent-dict-id')).toBe('UntPhesoca宽');

    expect(isMandarinArrangerDictionary('UntPhesoca宽')).toBe(true);
    expect(isMandarinArrangerDictionary('builtin:ltc-unt')).toBe(false);
    expect(isMandarinArrangerDictionary('builtin:yue-full')).toBe(false);

    const untResolved = resolveArrangerDictionary('builtin:ltc-unt');
    expect(untResolved.kind).toBe('historical');
    expect(untResolved.historicalScheme).toBe('unt');
    expect(untResolved.impliedPrimaryLang).toBe('ltc');

    expect(dictionaryIdForTrackLanguage('ltc', 'UntPhesoca宽')).toBe(dictionaryPrefs.value.ltcDictionaryId);
    expect(dictionaryIdForTrackLanguage('ltc', 'builtin:ltc-high-tang')).toBe('builtin:ltc-high-tang');
    expect(dictionaryIdForTrackLanguage('yue', 'UntPhesoca宽')).toBe('builtin:yue-full');

    const options = buildArrangerDictionaryOptions();
    for (const scheme of HISTORICAL_CHINESE_SCHEMES) {
      expect(options.some((o) => o.value === scheme.dictId && o.group === '古汉语拟音（上古至近代）')).toBe(true);
    }
    expect(options.some((o) => o.value === 'builtin:yue-full')).toBe(true);
    expect(options.some((o) => o.value === 'yue')).toBe(false);
    expect(options.some((o) => o.value === 'english')).toBe(true);
    expect(options.some((o) => o.value === 'japanese')).toBe(true);
    expect(options.some((o) => o.value === 'kana')).toBe(true);
    expect(options.some((o) => o.value === 'korean')).toBe(true);

    // Every option value in buildArrangerDictionaryOptions must be unique (no Vue duplicate keys)
    const optionValues = options.map((o) => o.value);
    expect(new Set(optionValues).size).toBe(optionValues.length);
    // Legacy retired dialect ID migrates cleanly to surviving flagship
    expect(resolveArrangerDictionary('builtin:dia-hak-mx').id).toBe('builtin:dia-hak-mh');
  });

  it('switches《琵琶行》opening to historical Chinese reconstructions without applying Mandarin overrides and works in batch fill', async () => {
    const snippet = '浔阳江头夜送客';
    const mandarinRows = (await analyzeLyrics(snippet, 'UntPhesoca宽', 'JD2', false, {
      primaryLang: 'zh',
      singing: true,
    })).map((r, idx) => ({ ...r, id: `m_${idx}`, score: '[1]/', tone: '35' }));

    const untRows = await analyzeLyrics(snippet, 'builtin:ltc-unt', 'JD2', false);
    const highTangRows = await analyzeLyrics(snippet, 'builtin:ltc-high-tang', 'JD2', false);
    const pbocRows = await analyzeLyrics(snippet, 'builtin:ltc-pboc', 'JD2', false);

    expect(untRows).toHaveLength(7);
    expect(untRows.every((r) => r.language === 'ltc' && r.ipa.length > 0)).toBe(true);
    expect(highTangRows.every((r) => r.language === 'ltc' && r.ipa.length > 0)).toBe(true);
    expect(pbocRows.every((r) => r.language === 'ltc' && r.ipa.length > 0)).toBe(true);
    expect(untRows.map((r) => r.ipa)).not.toEqual(mandarinRows.map((r) => r.ipa));
    expect(pbocRows.map((r) => r.ipa)).not.toEqual(untRows.map((r) => r.ipa));

    const rebound = rebindLyrics(mandarinRows, untRows, {
      refreshIpa: true,
      keepToneWhenMissing: false,
    });
    expect(rebound.map((r) => r.id)).toEqual(mandarinRows.map((r) => r.id));
    expect(rebound.map((r) => r.score)).toEqual(mandarinRows.map((r) => r.score));
    expect(rebound.every((r) => r.language === 'ltc' && r.tone === undefined)).toBe(true);

    const batchSlots = await parseBatchLyricsSlots('浔阳 - 客', 'builtin:ltc-unt', 'JD2', {
      primaryLang: 'ltc',
      singing: true,
    });
    expect(batchSlots.map((s) => s.kind)).toEqual(['lyric', 'lyric', 'continuation', 'lyric']);
    if (batchSlots[0]?.kind === 'lyric') {
      expect(batchSlots[0].language).toBe('ltc');
      expect(batchSlots[0].ipa).toBe(untRows[0]?.ipa);
    }
  });

  it('supports full Cantonese, Korean, kana-vs-MFA Japanese, partial custom dialects, and personal lexicon books', async () => {
    const yueRows = await analyzeLyrics('香港', 'builtin:yue-full', 'JD2', false);
    expect(yueRows.every((r) => r.language === 'yue' && r.ipa.length > 0)).toBe(true);

    const koRows = await analyzeLyrics('안녕', 'korean', 'JD2', false);
    expect(koRows.every((r) => r.language === 'ko' && r.ipa.length > 0)).toBe(true);

    const kanaOnlyRows = await analyzeLyrics('さくら', 'kana', 'JD2', false);
    const jaMfaRows = await analyzeLyrics('さくら', 'japanese', 'JD2', false);
    expect(kanaOnlyRows.map((r) => r.char)).toEqual(['さ', 'く', 'ら']);
    expect(jaMfaRows.map((r) => r.char)).toEqual(['さ', 'く', 'ら']);

    // Partial custom dialect: covered chars use dialect tone/sandhi, uncovered chars become empty/unresolved instead of retaining old Mandarin IPA
    const prevZhUsePersonal = dictionaryPrefs.value.zhUsePersonal;
    const prevActiveBookId = dictionaryPrefs.value.activeBookId;
    const dialect = saveDialect({
      name: `测试方言-${Date.now()}`,
      base: 'wuu',
      tones: [{ name: '阴平', chao: '55', pts: [22, 22, 22], checked: false }],
      sandhi: [],
      lexicon: [{ text: '江', ipa: 'kɑŋ˥˥', note: '' }],
    });
    const genericBookId = createUserLexiconBook(`测试通用词典-${Date.now()}`, undefined, undefined, false);
    const ltcBookId = createUserLexiconBook(`测试古音词典-${Date.now()}`, undefined, 'builtin:ltc-unt', false);

    try {
      const mandarinBase = await analyzeLyrics('江陌', 'UntPhesoca宽', 'JD2', false);
      const dialectRows = await analyzeLyrics('江陌', dialect.id, 'JD2', false);
      expect(dialectRows).toHaveLength(2);
      expect(dialectRows[0]?.ipa).toBe('kɑŋ˥˥');
      expect(dialectRows[1]?.ipa).toBe('');
      expect(dialectRows[1]?.unresolved).toBe(true);

      const reboundDialect = rebindLyrics(mandarinBase, dialectRows, {
        refreshIpa: true,
        keepToneWhenMissing: false,
      });
      expect(reboundDialect[0]?.ipa).toBe('kɑŋ˥˥');
      expect(reboundDialect[1]?.ipa).toBe('');

      // Explicit generic personal book applies even when zhUsePersonal is false
      expect(genericBookId).toBeTruthy();
      expect(ltcBookId).toBeTruthy();
      if (genericBookId && ltcBookId) {
        updateDictionaryPrefs({ zhUsePersonal: false });
        saveSyllableToUserLexicon({
          bookId: genericBookId,
          word: '江',
          language: 'zh',
          ipaPhones: ['k', 'ɑ', 'ŋ'],
          toneLevels: '55',
        });
        const customRows = await analyzeLyrics('江', genericBookId, 'JD2', false);
        expect(customRows[0]?.ipa).toBe('kɑŋ˥˥');

        // Personal book derived from historical Chinese inherits ltc base & overrides cleanly
        saveSyllableToUserLexicon({
          bookId: ltcBookId,
          word: '江',
          language: 'ltc',
          standard: 'builtin:ltc-unt',
          ipaPhones: ['k', 'ˤ', 'ɔ', 'ŋ'],
          toneLevels: '22',
        });
        const ltcCustomRows = await analyzeLyrics('江阳', ltcBookId, 'JD2', false);
        expect(ltcCustomRows[0]?.language).toBe('ltc');
        expect(ltcCustomRows[0]?.ipa).toBe('kˤɔŋ˨˨');
        expect(ltcCustomRows[1]?.language).toBe('ltc');
        expect(ltcCustomRows[1]?.ipa.length).toBeGreaterThan(0);
      }
    } finally {
      updateDictionaryPrefs({ zhUsePersonal: prevZhUsePersonal, activeBookId: prevActiveBookId });
      deleteDialect(dialect.id);
      if (genericBookId) deleteUserLexiconBook(genericBookId);
      if (ltcBookId) deleteUserLexiconBook(ltcBookId);
    }
  });

  it('marks uncovered historical Chinese Hanzi unresolved and clears unresolved flag when switching to PBOC', async () => {
    const ocmRows = await analyzeLyrics('隰有苌楚', 'builtin:ltc-schuessler-oc', 'JD2', false);
    expect(ocmRows.map((r) => r.ipa)).toEqual(['sləp̚', 'wəʔ', '', 'tsʰraʔ']);
    expect(ocmRows[2]?.language).toBe('ltc');
    expect(ocmRows[2]?.unresolved).toBe(true);

    const pbocRows = await analyzeLyrics('隰有苌楚', 'builtin:ltc-pboc', 'JD2', false);
    expect(pbocRows.map((r) => r.ipa)).toEqual(['sləp̚', 'wəʔ', 'draŋ', 'tsʰraʔ']);
    expect(pbocRows[2]?.unresolved).toBeUndefined();

    const switchedRefresh = rebindLyrics(ocmRows, pbocRows, {
      refreshIpa: true,
      keepToneWhenMissing: false,
    });
    expect(switchedRefresh[2]?.ipa).toBe('draŋ');
    expect(switchedRefresh[2]?.unresolved).toBeFalsy();

    const switchedKeepManual = rebindLyrics(ocmRows, pbocRows, {
      refreshIpa: false,
      keepToneWhenMissing: false,
    });
    expect(switchedKeepManual[2]?.ipa).toBe('draŋ');
    expect(switchedKeepManual[2]?.unresolved).toBeFalsy();
  });

  it('lists all built-in/custom dialect dictionaries, preserves dialect selection across track language checks, and applies dialects cleanly to tracks', async () => {
    const dialect = saveDialect({
      name: `测试自定义方言-${Date.now()}`,
      base: 'nan',
      tones: [{ name: '阴平', chao: '44', pts: [18, 18, 18], checked: false }],
      sandhi: [],
      lexicon: [{ text: '江', ipa: 'kaŋ˦˦', note: '' }],
    });
    const externalSiniticBookId = createUserLexiconBook(
      `外部方言词典-${Date.now()}`,
      undefined,
      'external:sinitic',
      false,
    );

    try {
      const diaOpts = buildArrangerDialectOptions();
      for (const scheme of SINITIC_DIALECT_SCHEMES.filter((s) => !s.catalogOnly)) {
        expect(diaOpts.some((o) => o.value === scheme.dictId && o.group === '内置方言词典')).toBe(true);
      }
      expect(diaOpts.some((o) => o.value === 'builtin:dia-beida-18')).toBe(false);
      expect(diaOpts.some((o) => o.value === 'builtin:yue-full' && o.group === '粤语与自定义方言')).toBe(true);
      expect(diaOpts.some((o) => o.value === 'yue')).toBe(false);
      expect(diaOpts.some((o) => o.value === dialect.id && o.group === '粤语与自定义方言')).toBe(true);
      if (externalSiniticBookId) {
        expect(diaOpts.some((o) => o.value === externalSiniticBookId && o.group === '导入 / 外挂方言词典')).toBe(true);
      }

      expect(isDialectArrangerDictionary('builtin:dia-nan-tw')).toBe(true);
      expect(isDialectArrangerDictionary('builtin:yue-full')).toBe(true);
      expect(isDialectArrangerDictionary('yue')).toBe(true);
      expect(isDialectArrangerDictionary(dialect.id)).toBe(true);
      if (externalSiniticBookId) {
        expect(isDialectArrangerDictionary(externalSiniticBookId)).toBe(true);
      }
      expect(isDialectArrangerDictionary('UntPhesoca宽')).toBe(false);
      expect(isDialectArrangerDictionary('builtin:ltc-unt')).toBe(false);
      expect(isDialectArrangerDictionary('english')).toBe(false);
      expect(isDialectArrangerDictionary('japanese')).toBe(false);

      expect(dictionaryIdForTrackLanguage('zh', 'builtin:dia-nan-tw')).toBe('builtin:dia-nan-tw');
      expect(dictionaryIdForTrackLanguage('ltc', 'builtin:dia-nan-tw')).toBe(dictionaryPrefs.value.ltcDictionaryId);

      // Even if a track previously had primaryLang='ja', applying a Sinitic dialect uses the dialect lexicon instead of Japanese Kanji
      const snippet = '浔阳江头夜送客';
      const mandarinRows = (await analyzeLyrics(snippet, 'UntPhesoca宽', 'JD2', false, {
        primaryLang: 'zh',
        singing: true,
      })).map((r, idx) => ({ ...r, id: `zh_${idx}`, score: '[1]/', tone: '55' }));

      const nanRows = await analyzeLyrics(snippet, 'builtin:dia-nan-tw', 'JD2', false, {
        primaryLang: 'ja',
        singing: true,
      });
      const mhRows = await analyzeLyrics(snippet, 'builtin:dia-hak-mh', 'JD2', false, {
        primaryLang: 'zh',
        singing: true,
      });
      expect(nanRows).toHaveLength(7);
      expect(nanRows.every((r) => r.language === 'ipa' && r.ipa.length > 0)).toBe(true);
      expect(nanRows.map((r) => r.ipa)).not.toEqual(mandarinRows.map((r) => r.ipa));
      expect(mhRows).toHaveLength(7);
      expect(mhRows.every((r) => r.language === 'ipa' && r.ipa.length > 0)).toBe(true);
      expect(mhRows.map((r) => r.ipa)).not.toEqual(nanRows.map((r) => r.ipa));

      const rebound = rebindLyrics(mandarinRows, nanRows, {
        refreshIpa: true,
        keepToneWhenMissing: false,
      });
      expect(rebound.map((r) => r.id)).toEqual(mandarinRows.map((r) => r.id));
      expect(rebound.map((r) => r.score)).toEqual(mandarinRows.map((r) => r.score));
      expect(rebound.every((r) => r.language === 'ipa' && r.tone === undefined)).toBe(true);

      const batchSlots = await parseBatchLyricsSlots('浔阳 - 客', 'builtin:dia-nan-tw', 'JD2', {
        primaryLang: 'zh',
        singing: true,
      });
      expect(batchSlots.map((s) => s.kind)).toEqual(['lyric', 'lyric', 'continuation', 'lyric']);
      if (batchSlots[0]?.kind === 'lyric') {
        expect(batchSlots[0].language).toBe('ipa');
        expect(batchSlots[0].ipa).toBe(nanRows[0]?.ipa);
      }

      // Partial dialect dictionary (Shanghai Wu) marks missing characters (`浔`) unresolved with empty IPA
      const shRows = await analyzeLyrics('浔阳', 'builtin:dia-wuu-sh', 'JD2', false, {
        primaryLang: 'zh',
        singing: true,
      });
      expect(shRows).toHaveLength(2);
      expect(shRows[0]?.ipa).toBe('');
      expect(shRows[0]?.unresolved).toBe(true);
      expect(shRows[1]?.ipa.length).toBeGreaterThan(0);
      expect(shRows[1]?.unresolved).toBeUndefined();
    } finally {
      deleteDialect(dialect.id);
      if (externalSiniticBookId) deleteUserLexiconBook(externalSiniticBookId);
    }
  });
});
