import { describe, expect, it } from 'vitest';
import {
  extractLastLanguageBracketTag,
  mappingStandards,
  parseLanguageBracketTag,
  reviewText,
  splitIpaSpanTokens,
} from '@vocalcut/g2p';
import { extractMixedProsodyRuns } from '@/data/prosody-model';
import {
  adaptVowelPointForSpeaker,
  computeAdaptedVowelViewport,
  computeCollectionLobanovStats,
  lobanovNormalizeFormants,
  type SpeakerVowelSpace,
} from '@/data/ipa-vowel-measurements';

const emptyLexicon = new Map<string, string[]>();

describe('Chinese bracket language directives & phantom schwa elimination', () => {
  it('parses Chinese lenticular bracket language tags and suppresses them from spoken rows', () => {
    expect(parseLanguageBracketTag('【中文】')).toBe('zh');
    expect(parseLanguageBracketTag('【普通话】')).toBe('zh');
    expect(parseLanguageBracketTag('【英语】')).toBe('en');
    expect(parseLanguageBracketTag('【日语】')).toBe('ja');
    expect(parseLanguageBracketTag('【韩语】')).toBe('ko');
    expect(parseLanguageBracketTag('【阿拉伯语】')).toBe('ar');
    expect(parseLanguageBracketTag('【波斯语】')).toBe('fa');
    expect(parseLanguageBracketTag('【IPA】')).toBe('ipa');
    expect(parseLanguageBracketTag('【自动】')).toBe('auto');
    expect(parseLanguageBracketTag('【未知注释】')).toBeNull();
    expect(extractLastLanguageBracketTag('【中文】测试 【英语】hello')).toBe('en');

    const rows = reviewText(
      '【中文】舌气流 (velaric/lingual airstream): 仅见于搭嘴音 (clicks)。',
      mappingStandards[0],
      emptyLexicon,
      emptyLexicon,
    );
    const words = rows.map((r) => r.word);
    expect(words).not.toContain('【');
    expect(words).not.toContain('】');
    expect(words).not.toContain('中');
    expect(words).not.toContain('文');
    expect(words).not.toContain('/');
    expect(words).not.toContain('(');
    expect(words).not.toContain(')');
    expect(words[0]).toBe('舌');
    // Every emitted row has non-empty IPA (no empty row that could turn into phantom [ə])
    expect(rows.filter((r) => r.ipa.trim().length === 0)).toEqual([]);
  });

  it('propagates bracket language directives onto subsequent [IPA] prosody runs', () => {
    const rows = reviewText(
      '【中文】[tɕin tʰjɛn] 【英语】[ˈnɔ.məl ˈvɔɪs]',
      mappingStandards[0],
      emptyLexicon,
      emptyLexicon,
    );
    expect(rows.length).toBe(5);
    expect(rows[0].prosodyLangHint).toBe('zh');
    expect(rows[1].prosodyLangHint).toBe('zh');
    expect(rows[2].prosodyLangHint).toBe('en');
    expect(rows[3].prosodyLangHint).toBe('en');
    expect(rows[4].prosodyLangHint).toBe('en');

    const runs = extractMixedProsodyRuns(
      rows.map((r) => ({
        word: r.word,
        language: 'ipa',
        ipaPhones: r.ipa.replace(/[ˈˌ]/gu, '').split('').filter(Boolean),
        prosodyLangHint: r.prosodyLangHint,
        pause: r.pause,
        phraseEnd: r.phraseEnd,
        linkedToNext: r.linkedToNext,
        eligible: true,
        groupKey: 'plain',
      })),
    );
    expect(runs.length).toBe(2);
    expect(runs[0].timingOnly).toBeUndefined();
    expect(runs[0].ipaSyllables?.every((s) => s.lang_hint === 'zh')).toBe(true);
    expect(runs[1].ipaSyllables?.every((s) => s.lang_hint === 'en')).toBe(true);
  });

  it('merges orphan stress marks onto following IPA syllables and drops pure delimiter tokens', () => {
    expect(splitIpaSpanTokens('ˈ a')).toEqual(['[ˈa]']);
    expect(splitIpaSpanTokens('ˈ ˌ')).toEqual([]);
    expect(splitIpaSpanTokens('ˈnɔ.ˌməl')).toEqual(['[ˈnɔ]', '[ˌməl]']);
  });
});

describe('Speaker-adaptive & Lobanov vowel space transforms', () => {
  const highVoiceSpace: SpeakerVowelSpace = {
    ok: true,
    speaker_hash: 'female_test',
    is_default_speaker: false,
    median_f0_hz: 235,
    anchors: {
      i: { f1: 350, f2: 2750, f3: 3400 },
      æ: { f1: 790, f2: 2050, f3: 2950 },
      ɑ: { f1: 860, f2: 1250, f3: 2800 },
      u: { f1: 380, f2: 1020, f3: 2700 },
    },
    baseline_anchors: {
      i: { f1: 285, f2: 2290, f3: 2980 },
      æ: { f1: 660, f2: 1720, f3: 2410 },
      ɑ: { f1: 730, f2: 1090, f3: 2440 },
      u: { f1: 310, f2: 870, f3: 2240 },
    },
    scale_ratio: { f1: 1.2, f2: 1.18 },
    log_affine: {
      f1: { ref_mean: 6.13, spk_mean: 6.31, slope: 1.0 },
      f2: { ref_mean: 7.24, spk_mean: 7.41, slope: 1.0 },
    },
    lobanov_spk: { mu_f1: 595, sd_f1: 231, mu_f2: 1767.5, sd_f2: 685 },
    lobanov_ref: { mu_f1: 496.25, sd_f1: 200.8, mu_f2: 1492.5, sd_f2: 557.8 },
  };

  it('shifts vowel coordinates and auto-viewport upward cleanly for higher-formant speakers', () => {
    const basePts = [
      { f1: 285, f2: 2290, f3: 2980 },
      { f1: 660, f2: 1720, f3: 2410 },
      { f1: 730, f2: 1090, f3: 2440 },
      { f1: 310, f2: 870, f3: 2240 },
    ];
    const adapted = basePts.map((p) => adaptVowelPointForSpeaker(p, highVoiceSpace));
    expect(adapted[0].f1).toBeGreaterThan(basePts[0].f1);
    expect(adapted[0].f2).toBeGreaterThan(basePts[0].f2);
    expect(adapted[0].f2).toBeGreaterThan(adapted[3].f2); // preserves front-back ordering
    expect(adapted[2].f1).toBeGreaterThan(adapted[0].f1); // preserves high-low ordering

    const vp = computeAdaptedVowelViewport(adapted);
    expect(vp.f2Hi).toBeGreaterThan(2450);
    expect(vp.f1Hi).toBeGreaterThan(860);
  });

  it('produces zero-mean unit-variance Lobanov Z-scores', () => {
    const pts = [
      { f1: 300, f2: 2300 },
      { f1: 700, f2: 1700 },
      { f1: 750, f2: 1100 },
      { f1: 320, f2: 850 },
    ];
    const stats = computeCollectionLobanovStats(pts);
    const zs = pts.map((p) => lobanovNormalizeFormants(p, stats));
    const meanZ1 = zs.reduce((a, b) => a + b.z1, 0) / zs.length;
    const meanZ2 = zs.reduce((a, b) => a + b.z2, 0) / zs.length;
    expect(Math.abs(meanZ1)).toBeLessThan(1e-6);
    expect(Math.abs(meanZ2)).toBeLessThan(1e-6);
    expect(zs[0].z2).toBeGreaterThan(0); // front vowel [i] has positive Z2
    expect(zs[3].z2).toBeLessThan(0); // back vowel [u] has negative Z2
  });
});
