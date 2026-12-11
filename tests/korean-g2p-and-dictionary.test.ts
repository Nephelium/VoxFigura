import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  koreanReadingsFor,
  koreanWordInventory,
  koreanWordToNarrowIpaSyllables,
  mixedSpeechTokens,
  planReading,
  reviewText,
  searchKoreanWords,
} from '@vocalcut/g2p';
import {
  BUILTIN_KOREAN_ID,
  directiveProsodyHint,
  directiveToBracketLanguageTag,
  findManagedDictionary,
  listActiveCallTagChips,
  resolveBracketDirective,
  splitTextByDictionaryDirectives,
} from '@/data/dictionary-registry';
import { splitPhoneNotation } from '@/data/ipa-segments';
import {
  builtInReadingScope,
  effectiveBuiltinRow,
  loadDictionaryCatalog,
} from '@/data/pronunciation-dictionaries';
import { extractMixedProsodyRuns } from '@/data/prosody-model';
import { splitTextIntoSentences } from '@/data/sentence-compiler';
import {
  detectWordLanguage,
  makeUserLexiconEntry,
  type UserLexiconBook,
} from '@/data/user-lexicon';
import {
  buildDictionaryEntryCompiledData,
  clipLangForDictionarySource,
} from '@/components/research/dictionary-synthesis';

const REPO_ROOT = resolve(__dirname, '..');
const M33_VOCAB_PATH = resolve(REPO_ROOT, 'engine/model_bundle/models/Vox2Align-Lite/vox2align_m33_vocab.json');
const M33_POSES_PATH = resolve(REPO_ROOT, 'engine/model_bundle/models/IPA2Tract-Lite/canonical_m33_poses_narrow.json');

const m33VocabJson = JSON.parse(readFileSync(M33_VOCAB_PATH, 'utf8')) as { vocab: string[] };
const m33VocabSet = new Set(m33VocabJson.vocab.filter((p) => p && p !== '<blank>' && p !== 'sil'));
const m33PosesJson = JSON.parse(readFileSync(M33_POSES_PATH, 'utf8')) as { poses_norm: Record<string, number[]> };
const m33PoseSet = new Set(Object.keys(m33PosesJson.poses_norm));

describe('Seoul M33 Korean strict narrow-IPA G2P & built-in dictionary', () => {
  it('loads the built-in 55,260-word ko-mfa-v2 catalog with strict M33 phones', async () => {
    const inventory = await koreanWordInventory();
    expect(inventory.words.length).toBeGreaterThanOrEqual(55_000);

    const catalog = await loadDictionaryCatalog({ kind: 'korean' });
    expect(catalog.keys.length).toBe(inventory.words.length);

    const sampleWords = [
      '안녕하세요',
      '감사합니다',
      '반갑습니다',
      '학교',
      '학생',
      '성격',
      '압구정',
      '결혼',
      '이후',
      '맛있다',
      '좋고',
      '김밥',
      '교과서',
      '물고기',
      '한국어',
      '없다',
      '없는',
    ];
    for (const word of sampleWords) {
      const row = catalog.read(word);
      expect(row, `missing dictionary row for ${word}`).toBeDefined();
      const syls = row!.ipa.split(/\s+/u).filter(Boolean);
      expect(syls.length).toBe([...word].length);
      for (const syl of syls) {
        expect(syl).not.toMatch(/[ːɨɭʎ\u0348]/u);
        const phones = splitPhoneNotation(syl);
        expect(phones.length).toBeGreaterThan(0);
        for (const ph of phones) {
          expect(m33VocabSet.has(ph), `phone "${ph}" in ${word} (${row!.ipa}) must be in M33 252 vocab`).toBe(true);
          expect(m33PoseSet.has(ph), `phone "${ph}" in ${word} (${row!.ipa}) must be in M33 canonical poses`).toBe(true);
        }
      }
    }
  });

  it('produces exact Seoul M33 narrow-IPA realizations for tricky phonological contexts', async () => {
    const cases: Array<[string, string]> = [
      ['안녕하세요', 'ɐn ɲjʌŋ ɦɐ se̞ jo'],
      ['감사합니다', 'kɐm sɐ ɦɐm ɲi dɐ'],
      ['반갑습니다', 'pɐn ɡɐp̚ sɯm ɲi dɐ'],
      ['학교', 'hɐk̚ kjo'],
      ['학생', 'hɐk̚ se̞ŋ'],
      ['성격', 'sʌŋ kjʌk̚'],
      ['압구정', 'ɐp̚ ku dʑʌŋ'],
      ['결혼', 'kjʌl hʷon'],
      ['이후', 'i hʷu'],
      ['맛있다', 'mɐ ɕit̚ tɐ'],
      ['좋고', 'tɕo kʰo'],
      ['김밥', 'kim pɐp̚'],
      ['국물', 'kuŋ mul'],
      ['신라', 'ɕil lɐ'],
      ['없는', 'ʌm nɯn'],
      ['한국어', 'hɐn ɡu ɡʌ'],
    ];

    const dict = await koreanReadingsFor(cases.map(([w]) => w).join(' '));
    for (const [word, expected] of cases) {
      const res = koreanWordToNarrowIpaSyllables(word, { dictionary: dict });
      expect(res, `failed to convert ${word}`).not.toBeNull();
      expect(res!.syllables.join(' '), `word=${word}`).toBe(expected);
    }

    // `ㄴ + wi` must NOT palatalize to `ɲ` (matching M33 `ko_fix_nn_wi_no_palatal`).
    const nwi = koreanWordToNarrowIpaSyllables('뉘');
    expect(nwi?.syllables).toEqual(['nwi']);

    // Prefix-guided OOV inflection preserves lexical voiceless stop/affricate tensification
    // without emitting U+0348 fortis diacritics (e.g. `성격이` -> `sʌŋ kjʌ ɡi`, `출신이에요` -> `tɕʰul ɕi ɲi e̞ jo`).
    const oovDict = await koreanReadingsFor('출신이에요 성격이');
    const oovRes = koreanWordToNarrowIpaSyllables('출신이에요', { dictionary: oovDict });
    expect(oovRes?.syllables.join(' ')).toBe('tɕʰul ɕi ɲi e̞ jo');
    const oovStopRes = koreanWordToNarrowIpaSyllables('성격이', { dictionary: oovDict });
    expect(oovStopRes?.syllables.join(' ')).toBe('sʌŋ kjʌ ɡi');
    for (const syl of [...oovRes!.syllables, ...oovStopRes!.syllables]) {
      expect(syl).not.toContain('\u0348');
      for (const ph of splitPhoneNotation(syl)) {
        expect(m33VocabSet.has(ph)).toBe(true);
      }
    }

    // `planReading` preserves U+0348 fortis diacritic without reporting missing marks.
    const plan = planReading(
      { word: '교', ipa: 'k͈jo', choices: ['k͈jo'], pause: 0, language: 'ko' },
      [...m33VocabSet],
    );
    expect(plan.missing).toEqual([]);
    expect(plan.units.map((u) => u.symbol)).toEqual(['k͈', 'j', 'o']);
  });

  it('supports both direct Hangul and 【韩语】 + Hangul across tokenization, directives, and LANG_KO prosody runs', async () => {
    const directText = '안녕하세요, 반갑습니다!';
    const taggedText = '【韩语】안녕하세요, 반갑습니다!';

    expect(mixedSpeechTokens(taggedText)).toEqual(['【韩语】', '안녕하세요', ',', '반갑습니다', '!']);

    const dir = resolveBracketDirective('【韩语】');
    expect(dir?.kind).toBe('language-route');
    expect(dir?.routedLang).toBe('ko');
    expect(dir?.dictionaryId).toBe(BUILTIN_KOREAN_ID);
    expect(directiveToBracketLanguageTag(dir)).toBe('ko');
    expect(directiveProsodyHint(dir)).toBe('ko');
    expect(findManagedDictionary(BUILTIN_KOREAN_ID)?.kind).toBe('korean');
    expect(listActiveCallTagChips().some((chip) => chip.tag === '【韩语】')).toBe(true);

    const splitDir = splitTextByDictionaryDirectives(taggedText);
    expect(splitDir.hasDirective).toBe(true);
    expect(splitDir.segments.length).toBe(1);
    expect(splitDir.segments[0].text).toBe(directText);
    expect(splitDir.segments[0].directive?.routedLang).toBe('ko');

    // Pure Hangul and mixed Hanzi+Hangul both route through the rule compiler so ko-mfa-v2 + LANG_KO run.
    expect(splitTextIntoSentences(directText)[0].language).toBe('rule');
    expect(splitTextIntoSentences('你好 안녕하세요')[0].language).toBe('rule');

    const koLex = await koreanReadingsFor(directText);
    const directRows = reviewText(directText, 'UntPhesoca宽', new Map(), new Map(), undefined, { koLexicon: koLex });
    const taggedRows = reviewText(taggedText, 'UntPhesoca宽', new Map(), new Map(), undefined, { koLexicon: koLex });
    expect(directRows.map((r) => [r.word, r.ipa, r.language, r.prosodyLangHint])).toEqual(
      taggedRows.map((r) => [r.word, r.ipa, r.language, r.prosodyLangHint]),
    );
    expect(directRows.map((r) => r.ipa)).toEqual(['ɐn', 'ɲjʌŋ', 'ɦɐ', 'se̞', 'jo', 'pɐn', 'ɡɐp̚', 'sɯm', 'ɲi', 'dɐ']);
    expect(directRows[4].pause).toBe(180);
    expect(directRows[4].phraseEnd).toBe(true);
    expect(directRows.every((r) => r.language === 'ko' && r.prosodyLangHint === 'ko')).toBe(true);

    const runs = extractMixedProsodyRuns(
      directRows.map((row) => ({
        word: row.word,
        language: 'ko' as const,
        ipaPhones: splitPhoneNotation(row.ipa),
        prosodyLangHint: row.prosodyLangHint,
        sourceWord: row.sourceWord,
        syllableIndex: row.syllableIndex,
        syllableCount: row.syllableCount,
        pause: row.pause,
        phraseEnd: row.phraseEnd,
        eligible: true,
        groupKey: 'plain',
      })),
    );
    expect(runs.length).toBe(1);
    expect(runs[0].ipaSyllables?.length).toBe(10);
    expect(runs[0].ipaSyllables?.every((s) => s.lang_hint === 'ko')).toBe(true);
    expect(runs[0].ipaSyllables?.[0].phones).toEqual(['ɐ', 'n']);
    expect(runs[0].ipaSyllables?.[7].phones).toEqual(['s', 'ɯ', 'm']);
  });

  it('honors Korean personal lexicon overrides and builds dictionary audition clips cleanly', async () => {
    expect(detectWordLanguage('안녕하세요')).toBe('ko');
    expect(clipLangForDictionarySource('korean')).toBe('ipa');

    const hits = await searchKoreanWords('학교');
    expect(hits.length).toBe(1);
    expect(hits[0].readings[0]).toBe('hɐk̚ kjo');

    const personalKo = new Map<string, string[]>([['학교', ['hɐk̚ ɡjo']]]);
    const koLex = await koreanReadingsFor('학교');
    const overridden = reviewText('학교', 'UntPhesoca宽', new Map(), new Map(), undefined, {
      koLexicon: koLex,
      personalByLang: { ko: personalKo },
    });
    expect(overridden.map((r) => r.ipa)).toEqual(['hɐk̚', 'ɡjo']);
    expect(overridden.every((r) => r.language === 'ko' && r.prosodyLangHint === 'ko')).toBe(true);

    const scope = builtInReadingScope({ kind: 'korean' }, 1, 2);
    expect(scope).toEqual({ language: 'ko', standard: undefined, syllableIndex: 1, syllableCount: 2 });
    const entry = makeUserLexiconEntry({
      word: '학교',
      language: 'ko',
      ipaPhones: ['ɡ', 'j', 'o'],
      ipaJoined: 'ɡjo',
      syllableIndex: 1,
      syllableCount: 2,
    })!;
    const book: UserLexiconBook = { id: 'test-book', name: 'Test', entries: { [entry.key]: entry } };
    const effective = effectiveBuiltinRow({ id: '학교', word: '학교', ipa: 'hɐk̚ kjo' }, { kind: 'korean' }, book);
    expect(effective.ipa).toBe('hɐk̚ ɡjo');

    const fragSyl = await buildDictionaryEntryCompiledData({
      sourceKind: 'korean',
      row: { id: '학교', word: '학교', ipa: 'hɐk̚ kjo' },
      mode: 'syllable',
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded-ipa',
      useTextProsody: false,
    });
    expect(fragSyl.syllableOrder.length).toBe(2);
    expect(fragSyl.syllables[fragSyl.syllableOrder[0]].ipa).toEqual(['h', 'ɐ', 'k̚']);
    expect(fragSyl.syllables[fragSyl.syllableOrder[1]].ipa).toEqual(['k', 'j', 'o']);

    const fragFlow = await buildDictionaryEntryCompiledData({
      sourceKind: 'korean',
      row: { id: '학교', word: '학교', ipa: 'hɐk̚ kjo' },
      mode: 'flow',
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded-ipa',
      useTextProsody: false,
    });
    expect(fragFlow.syllableOrder.length).toBe(2);
    expect(fragFlow.totalSmp).toBeLessThan(fragSyl.totalSmp);
  });
});
