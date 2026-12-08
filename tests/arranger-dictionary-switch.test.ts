import { describe, expect, it } from 'vitest';
import {
  analyzeLyrics,
  applyMandarinReadingOverrides,
  mergeLyrics,
  readingStandard,
  rebindLyrics,
  visibleMandarinStandards,
  type LyricRow,
} from '../src/components/studio/arranger-edit';
import { pipaXingExample } from '../src/components/studio/pipa-xing-example';
import { createIpaPoseSet, deleteIpaPoseSet, getSelectedIpaPoseMatch } from '../src/data/ipa-pose-sets';
import { phoneTraits, splitPhoneNotation } from '../src/data/ipa-segments';
import { dictionaryPrefs } from '../src/data/user-lexicon';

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
});
