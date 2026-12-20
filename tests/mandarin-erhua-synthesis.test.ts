import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { reviewText, untTranscription, type MappingStandard } from '@vocalcut/g2p';
import { parseIpaSuprasegmentals, splitPhoneNotation } from '@/data/ipa-segments';
import {
  extractErhuaReviewItems,
  pruneErhuaOverrides,
  setAllErhuaPairOverrides,
  toggleErhuaPairOverride,
} from '@/components/research/mandarin-erhua';
import { compileRuleSentenceSync } from '@/components/research/rule-sentence-compiler';

const emptyPersonalByLang = {
  zh: new Map<string, string[]>(),
  en: new Map<string, string[]>(),
  ja: new Map<string, string[]>(),
  ko: new Map<string, string[]>(),
  yue: new Map<string, string[]>(),
  ltc: new Map<string, string[]>(),
  ipa: new Map<string, string[]>(),
};

describe('Mandarin UntPhesoca erhua synthesis integration', () => {
  it('splits all 40 UntPhesoca broad & narrow erhua finals into non-empty valid phonemes without stray placeholders', () => {
    const raw = JSON.parse(
      readFileSync(resolve(process.cwd(), 'packages/g2p-ts/src/unt-rules.json'), 'utf8'),
    ) as { finals: Record<string, string[]> };

    const samplePinyinByFinal: Record<string, [string, number, string]> = {
      a: ['ba', 1, '巴'], ia: ['jia', 1, '家'], ua: ['hua', 1, '花'],
      o: ['bo', 2, '博'], uo: ['huo', 2, '活'], e: ['ge', 1, '歌'],
      ie: ['xie', 3, '写'], üe: ['xue', 3, '雪'], i: ['ji', 1, '鸡'],
      ï1: ['zi', 4, '字'], ï2: ['shi', 4, '事'], u: ['tu', 4, '兔'],
      fu: ['fu', 4, '妇'], ü: ['yu', 2, '鱼'], ai: ['gai', 4, '盖'],
      uai: ['kuai', 4, '块'], ei: ['bei', 4, '倍'], ui1: ['gui', 3, '鬼'],
      ui2: ['zui', 3, '嘴'], ao: ['bao', 1, '包'], iao: ['niao', 3, '鸟'],
      ou: ['tou', 2, '头'], iu: ['qiu', 2, '球'], an: ['pan', 2, '盘'],
      ian: ['dian', 3, '点'], uan: ['wan', 2, '玩'], üan: ['yuan', 4, '院'],
      en: ['men', 2, '门'], in: ['xin', 4, '信'], un1: ['gun', 3, '滚'],
      un2: ['cun', 4, '寸'], ün: ['qun', 2, '裙'], ang: ['bang', 1, '帮'],
      iang: ['liang', 4, '亮'], uang: ['kuang', 1, '筐'], eng: ['deng', 1, '灯'],
      ing: ['ping', 2, '瓶'], ueng: ['weng', 1, '翁'], ong: ['kong', 4, '空'],
      iong: ['xiong', 2, '熊'],
    };

    const erhuaFinals = Object.entries(raw.finals).filter(([, cols]) => cols.length >= 4);
    expect(erhuaFinals).toHaveLength(40);

    for (const [finalKey] of erhuaFinals) {
      const sample = samplePinyinByFinal[finalKey];
      expect(sample, `missing sample for final ${finalKey}`).toBeDefined();
      const [py, tone, ch] = sample;
      for (const narrow of [false, true]) {
        const rendered = untTranscription(py, tone, narrow, ch, true);
        expect(rendered, `${finalKey} narrow=${narrow}`).toBeTruthy();
        const supra = parseIpaSuprasegmentals(rendered!);
        expect(supra.effectiveTone, `${finalKey} tone`).toBeTruthy();
        const phones = splitPhoneNotation(rendered!);
        expect(phones.length, `${finalKey} narrow=${narrow} phones`).toBeGreaterThan(0);
        for (const p of phones) {
          expect(p).not.toContain('◌');
          expect(p).not.toMatch(/[˥˦˧˨˩]/u);
        }
      }
    }
  });

  it('extracts erhua review items and supports single & bulk split/merge state transitions', () => {
    const rows = reviewText('花儿和女儿', 'UntPhesoca宽', new Map(), new Map(), undefined, { erhuaMode: 'unt' });
    const items = extractErhuaReviewItems(rows);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      pairKey: '花#0',
      mergedWord: '花儿',
      mergedIpa: 'xwɐɚ˥',
      isMerged: true,
      defaultMerged: true,
    });
    expect(items[1]).toMatchObject({
      pairKey: '女#0',
      mergedWord: '女儿',
      mergedIpa: 'nyɚ˨˩˦',
      splitBaseIpa: 'ny˨˩˦',
      splitSuffixIpa: 'ɚ˧˥',
      isMerged: false,
      defaultMerged: false,
      matchedWord: '女儿',
    });

    const splitHua = toggleErhuaPairOverride({}, items[0]);
    expect(splitHua).toEqual({ '花#0': false });

    const allSplit = setAllErhuaPairOverrides(items, false);
    expect(allSplit).toEqual({ '花#0': false });

    const allMerged = setAllErhuaPairOverrides(items, true);
    expect(allMerged).toEqual({ '女#0': true });

    expect(pruneErhuaOverrides({ '花#0': false, '玩#0': false }, items)).toEqual({ '花#0': false });
  });

  it('compiles Mandarin erhua syllables via UntPhesoca rules and respects user split overrides', () => {
    const baseOpts = {
      activeZhStd: 'UntPhesoca宽' as MappingStandard,
      personalByLang: emptyPersonalByLang,
      speaker: 'JD2',
      rateScale: 1,
      fRef: 165,
      poseSetId: 'default',
      clipId: 'clip-erhua',
      erhuaMode: 'unt' as const,
    };

    const autoCompiled = compileRuleSentenceSync('花儿和女儿', baseOpts);
    expect(autoCompiled).not.toBeNull();
    const autoWords = autoCompiled!.syllableOrder.map((id) => autoCompiled!.syllables[id].text);
    expect(autoWords).toEqual(['花儿', '和', '女', '儿']);
    expect(autoCompiled!.syllables[autoCompiled!.syllableOrder[0]].ipa).toEqual(['x', 'w', 'ɐ', 'ɚ']);

    const splitCompiled = compileRuleSentenceSync('花儿和女儿', {
      ...baseOpts,
      erhuaOverrides: { '花#0': false },
    });
    expect(splitCompiled).not.toBeNull();
    const splitWords = splitCompiled!.syllableOrder.map((id) => splitCompiled!.syllables[id].text);
    expect(splitWords).toEqual(['花', '儿', '和', '女', '儿']);

    const mergedNvCompiled = compileRuleSentenceSync('女儿', {
      ...baseOpts,
      erhuaOverrides: { '女#0': true },
    });
    expect(mergedNvCompiled).not.toBeNull();
    expect(mergedNvCompiled!.syllableOrder.map((id) => mergedNvCompiled!.syllables[id].text)).toEqual(['女儿']);
    expect(mergedNvCompiled!.syllables[mergedNvCompiled!.syllableOrder[0]].ipa).toEqual(['n', 'y', 'ɚ']);
  });
});
