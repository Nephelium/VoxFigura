import { describe, expect, it } from 'vitest';
import { MAX_SEQUENCE_SECONDS, SAMPLE_RATE_HZ, type Clip, type Syllable } from '@vocalcut/core';
import { extractMixedProsodyRuns, type MixedProsodyRowInput } from './prosody-model';
import {
  classifySentenceLanguage,
  partitionClipSentenceWindows,
  partitionClipSynthesisWindows,
  splitTextIntoSentences,
} from './sentence-compiler';

function makeDummySyllable(id: string, startSmp: number, endSmp: number): Syllable {
  return {
    id,
    text: id,
    ipa: ['a'],
    nucleus_index: 0,
    start_smp: startSmp,
    end_smp: endSmp,
    anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
    segments: [
      {
        id: `${id}_seg`,
        ipa: 'a',
        role: 'nucleus',
        voiced: true,
        elastic: true,
        start_smp: startSmp,
        end_smp: endSmp,
      },
    ],
    targets: [],
    overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
  };
}

describe('sentence-compiler sentence splitting & per-language classification', () => {
  it('splits mixed Chinese, English, Japanese, and [IPA/{VoQS}] sentences without breaking inside brackets', () => {
    const input =
      '今天天气真好。Welcome to speech science. こんにちは。[ˈnɔ˞məl ˈvɔɪs. {F fɔlˈsɛtoʊ F}. {W ˈwɪspəɹʷi W}]';
    const chunks = splitTextIntoSentences(input);

    expect(chunks.map((c) => c.text)).toEqual([
      '今天天气真好。',
      'Welcome to speech science.',
      'こんにちは。',
      '[ˈnɔ˞məl ˈvɔɪs. {F fɔlˈsɛtoʊ F}. {W ˈwɪspəɹʷi W}]',
    ]);
    expect(chunks.map((c) => c.language)).toEqual(['zh', 'en', 'ja', 'rule']);
    expect(chunks.map((c) => c.trailingPauseMs)).toEqual([350, 350, 350, 0]);
  });

  it('protects decimals, abbreviations, ellipses, closing quotes, and outer VoQS blocks', () => {
    expect(splitTextIntoSentences('圆周率约等于 3.14。下一句。').map((c) => c.text)).toEqual([
      '圆周率约等于 3.14。',
      '下一句。',
    ]);
    expect(
      splitTextIntoSentences('Mr. Smith visited U.S.A. yesterday. Today he rested.').map((c) => c.text),
    ).toEqual([
      'Mr. Smith visited U.S.A. yesterday.',
      'Today he rested.',
    ]);
    expect(splitTextIntoSentences('今天真好……明天呢？').map((c) => c.text)).toEqual([
      '今天真好……',
      '明天呢？',
    ]);
    expect(splitTextIntoSentences('他说：“你好。”我笑了。').map((c) => c.text)).toEqual([
      '他说：“你好。”',
      '我笑了。',
    ]);

    const voqsWrapped = splitTextIntoSentences('{B 第一句。第二句。 B}');
    expect(voqsWrapped).toHaveLength(1);
    expect(voqsWrapped[0]?.language).toBe('rule');

    expect(classifySentenceLanguage('今天 Hello World')).toBe('zh_en');
    expect(classifySentenceLanguage('今日はいい天気ですね')).toBe('ja');
    expect(classifySentenceLanguage('bitch, speech, switch')).toBe('en');

    // Bare IPA with tight syllable dot before non-ASCII IPA letters or stress stays in ONE sentence
    for (const bareIpa of ['pʰa.ɕi', 'ˈnɔ.ˈməl', 'a.ə', 'pʰa.tɕʰa.tʂʰa']) {
      const split = splitTextIntoSentences(bareIpa);
      expect(split, bareIpa).toHaveLength(1);
      expect(split[0]?.text, bareIpa).toBe(bareIpa);
      expect(split[0]?.language, bareIpa).toBe('rule');
    }

    // extIPA dot/timed pauses outside brackets never split into separate sentences and route to `rule`
    for (const sample of ['你好 (.) 世界', 'hello (..) world', 'pʰa (...) tʰa', '你好 (1.3 sec) 世界']) {
      const split = splitTextIntoSentences(sample);
      expect(split, sample).toHaveLength(1);
      expect(split[0]?.text, sample).toBe(sample);
      expect(split[0]?.language, sample).toBe('rule');
    }

    // IPA prosodic breaks `|`, `‖`, and linking `‿` route plain text to `rule`
    expect(classifySentenceLanguage('你好 | 世界')).toBe('rule');
    expect(classifySentenceLanguage('你好 ‖ 世界')).toBe('rule');
    expect(classifySentenceLanguage('far ‿ away')).toBe('rule');
  });

  it('splits internal sentence boundaries inside extractMixedProsodyRuns on long pauses', () => {
    const rows: MixedProsodyRowInput[] = [
      { word: '你', language: 'zh', pause: 0, eligible: true, groupKey: 'breathy:' },
      { word: '好', language: 'zh', pause: 350, phraseEnd: true, eligible: true, groupKey: 'breathy:' },
      { word: 'hello', language: 'en', pause: 0, eligible: true, groupKey: 'breathy:' },
    ];
    const runs = extractMixedProsodyRuns(rows);
    expect(runs).toEqual([
      { startIndex: 0, endIndex: 2, text: '你好' },
      { startIndex: 2, endIndex: 3, text: 'hello' },
    ]);
  });

  it('partitions multi-sentence clips cleanly inside silence gaps and keeps touching sentences merged', () => {
    const syllables: Record<string, Syllable> = {
      s1_syl_01: makeDummySyllable('s1_syl_01', 2880, 14400),
      s1_syl_02: makeDummySyllable('s1_syl_02', 14400, 28800),
      s2_syl_01: makeDummySyllable('s2_syl_01', 45600, 62400),
      s3_syl_01: makeDummySyllable('s3_syl_01', 79200, 96000),
    };
    const clip: Pick<Clip, 'start_smp' | 'end_smp' | 'syllable_order' | 'syllables'> = {
      start_smp: 0,
      end_smp: 100800,
      syllable_order: ['s1_syl_01', 's1_syl_02', 's2_syl_01', 's3_syl_01'],
      syllables,
    };

    const windows = partitionClipSentenceWindows(clip);
    expect(windows).toHaveLength(3);
    expect(windows[0].startSmp).toBe(0);
    expect(windows[0].endSmp).toBe(windows[1].startSmp);
    expect(windows[1].endSmp).toBe(windows[2].startSmp);
    expect(windows[2].endSmp).toBe(100800);
    // Cuts sit strictly inside the inter-sentence silence gaps
    expect(windows[0].endSmp).toBeGreaterThanOrEqual(28800);
    expect(windows[0].endSmp).toBeLessThanOrEqual(45600);
    expect(windows[1].endSmp).toBeGreaterThanOrEqual(62400);
    expect(windows[1].endSmp).toBeLessThanOrEqual(79200);

    // Zero-gap touching sentences merge rather than slicing speech
    const tightClip: Pick<Clip, 'start_smp' | 'end_smp' | 'syllable_order' | 'syllables'> = {
      start_smp: 0,
      end_smp: 20000,
      syllable_order: ['s1_a', 's2_a'],
      syllables: {
        s1_a: makeDummySyllable('s1_a', 0, 10000),
        s2_a: makeDummySyllable('s2_a', 10200, 20000),
      },
    };
    expect(partitionClipSentenceWindows(tightClip)).toEqual([{ startSmp: 0, endSmp: 20000 }]);
  });

  it('auto-subdivides long (> 60 s, e.g. 180 s / 650 s) TextGrid, continuous, and single-syllable clips into <= 60 s windows', () => {
    const maxSmp = MAX_SEQUENCE_SECONDS * SAMPLE_RATE_HZ;

    // 1. 650 s clip with NO sentence prefixes (e.g. imported TextGrid) and periodic 200 ms pauses
    const pausedSyllables: Record<string, Syllable> = {};
    const pausedOrder: string[] = [];
    let cur = 0;
    for (let i = 0; i < 650; i++) {
      const id = `syl_${i + 1}`;
      pausedOrder.push(id);
      pausedSyllables[id] = makeDummySyllable(id, cur, cur + Math.round(0.8 * SAMPLE_RATE_HZ));
      cur += SAMPLE_RATE_HZ; // 200 ms pause after every 800 ms syllable
    }
    const clip650: Pick<Clip, 'start_smp' | 'end_smp' | 'syllable_order' | 'syllables'> = {
      start_smp: 0,
      end_smp: cur,
      syllable_order: pausedOrder,
      syllables: pausedSyllables,
    };
    const wins650 = partitionClipSynthesisWindows(clip650);
    expect(wins650.length).toBeGreaterThanOrEqual(11);
    expect(wins650[0].coreStartSmp).toBe(0);
    expect(wins650.at(-1)!.coreEndSmp).toBe(cur);
    for (let i = 0; i < wins650.length; i++) {
      const w = wins650[i];
      expect(w.endSmp - w.startSmp).toBeLessThanOrEqual(maxSmp);
      expect(Math.ceil((w.endSmp - w.startSmp) / 240)).toBeLessThanOrEqual(12000);
      // Clean pause cuts -> zero overlap
      expect(w.startSmp).toBe(w.coreStartSmp);
      expect(w.endSmp).toBe(w.coreEndSmp);
      if (i > 0) expect(w.coreStartSmp).toBe(wins650[i - 1].coreEndSmp);
    }

    // 2. 150 s continuous speech with ZERO pauses -> syllable-boundary cuts with 120 ms overlap
    const contSyllables: Record<string, Syllable> = {};
    const contOrder: string[] = [];
    for (let i = 0; i < 300; i++) {
      const id = `c_${i + 1}`;
      contOrder.push(id);
      contSyllables[id] = makeDummySyllable(id, i * (SAMPLE_RATE_HZ / 2), (i + 1) * (SAMPLE_RATE_HZ / 2));
    }
    const clip150: Pick<Clip, 'start_smp' | 'end_smp' | 'syllable_order' | 'syllables'> = {
      start_smp: 0,
      end_smp: 150 * SAMPLE_RATE_HZ,
      syllable_order: contOrder,
      syllables: contSyllables,
    };
    const wins150 = partitionClipSynthesisWindows(clip150);
    expect(wins150.length).toBe(3);
    expect(wins150[0].coreStartSmp).toBe(0);
    expect(wins150.at(-1)!.coreEndSmp).toBe(150 * SAMPLE_RATE_HZ);
    for (let i = 0; i < wins150.length; i++) {
      const w = wins150[i];
      expect(w.endSmp - w.startSmp).toBeLessThanOrEqual(maxSmp);
      expect(Math.ceil((w.endSmp - w.startSmp) / 240)).toBeLessThanOrEqual(12000);
      if (i > 0) {
        expect(w.coreStartSmp).toBe(wins150[i - 1].coreEndSmp);
        expect(wins150[i - 1].endSmp - w.startSmp).toBeGreaterThan(0);
      }
    }

    // 3. Extreme 90 s single sustained syllable -> safely split into 2 <= 60 s overlapping windows
    const longSingle: Pick<Clip, 'start_smp' | 'end_smp' | 'syllable_order' | 'syllables'> = {
      start_smp: 0,
      end_smp: 90 * SAMPLE_RATE_HZ,
      syllable_order: ['solo'],
      syllables: { solo: makeDummySyllable('solo', 0, 90 * SAMPLE_RATE_HZ) },
    };
    const wins90 = partitionClipSynthesisWindows(longSingle);
    expect(wins90.length).toBe(2);
    for (const w of wins90) {
      expect(w.endSmp - w.startSmp).toBeLessThanOrEqual(maxSmp);
    }
    expect(wins90[0].coreEndSmp).toBe(wins90[1].coreStartSmp);
  });
});
