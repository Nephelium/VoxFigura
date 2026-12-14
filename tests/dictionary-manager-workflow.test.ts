import { afterEach, describe, expect, it } from 'vitest';
import {
  SAMPLE_RATE_HZ,
  evalF0,
  msToSamples,
  stToHz,
  type Clip,
  type F0PinSegment,
  type PhonationAnchor,
  type VcProject,
} from '@vocalcut/core';
import {
  BUILTIN_FULL_CANTONESE_ID,
  addDictionaryAlias,
  allManagedDictionaries,
  dictionaryAliasConfig,
  findAliasOwner,
  getLanguageRouteAliases,
  listActiveCallTagChips,
  removeDictionaryAlias,
  resetLanguageRouteAliases,
  resolveBracketDirective,
  setLanguageRouteAliases,
  splitTextByDictionaryDirectives,
} from '@/data/dictionary-registry';
import { deleteDialect, saveDialect, savedDialects } from '@/data/dialect-user-library';
import { builtInDialectProfile, loadDictionaryCatalog, sameDictionaryIpa } from '@/data/pronunciation-dictionaries';
import { buildSyllableQtaTargets, chaoLevelToSemitone, parseIpaSuprasegmentals } from '@/data/ipa-segments';
import { computePhraseDeclinationSt } from '@/data/speech-timing';
import { DEFAULT_FEMALE_SPEAKER_F0_HZ } from '@/data/synthesis-speaker';
import { classifySentenceLanguage } from '@/data/sentence-compiler';
import {
  activeUserLexiconBook,
  createUserLexiconBook,
  deleteUserLexiconBook,
  dictionaryPrefs,
  importUserLexiconJson,
  updateDictionaryPrefs,
  userLexiconBooks,
} from '@/data/user-lexicon';
import { sanitizePhonationPoints } from '@/data/lexicon-prosody';
import { exportDialectDictionary, parseDialectDictionary } from '@/components/research/dialect-dictionary-io';
import {
  DICTIONARY_DEFAULT_SYLLABLE_MS,
  DICTIONARY_FLOW_SYLLABLE_MS,
  SINGLE_SYLLABLE_GAP_MS,
  assertValidAuditionTiming,
  buildDictionaryEntryCompiledData,
  clipLangForDictionarySource,
  compileDialectTextFragment,
  dedupePhonationResetAnchors,
  sanitizeAuditionTiming,
  splitCompilationIpaUnits,
} from '@/components/research/dictionary-synthesis';
import { reviewText } from '@vocalcut/g2p';
import { hasSavedProsodyState } from '@/data/lexicon-prosody';
import {
  saveCurrentEntryToDictionary,
  saveCurrentSyllableToDictionary,
} from '@/components/research/dictionary-save';
import { buildSegmentsForSyllable } from '@/components/research/research-utils';
import { createInitialProject } from '@/stores/workbench';

const initialBooks = userLexiconBooks.value;
const initialPrefs = { ...dictionaryPrefs.value };
const initialDialects = savedDialects.value;
const initialAliases = JSON.parse(JSON.stringify(dictionaryAliasConfig.value));

afterEach(() => {
  userLexiconBooks.value = initialBooks;
  dictionaryPrefs.value = { ...initialPrefs };
  savedDialects.value = initialDialects;
  dictionaryAliasConfig.value = JSON.parse(JSON.stringify(initialAliases));
});

function buildSampleEditedProject(): { project: VcProject; clip: Clip } {
  const project = createInitialProject();
  const s1Start = 0;
  const s1End = msToSamples(220);
  const s2Start = msToSamples(280); // 60 ms pause between syllables
  const s2End = msToSamples(600); // 320 ms duration

  const segs1 = buildSegmentsForSyllable('syl_1', ['j', 'ɐ', 't̚'], s1Start, s1End, 'JD2', undefined, {
    segmentRatios: [0.2, 0.55, 0.25],
  });
  const segs2 = buildSegmentsForSyllable('syl_2', ['p', 'u', 'i'], s2Start, s2End, 'JD2', undefined, {
    segmentRatios: [0.25, 0.45, 0.3],
  });

  const clip: Clip = {
    id: 'clip_test',
    kind: 'phrase',
    voice_id: 'voice_1',
    start_smp: 0,
    end_smp: s2End,
    variants: ['synth'],
    active_variant: 'synth',
    source: { lyrics: '一杯', speech_rate: 'medium', lang: 'mixed' },
    syllable_order: ['syl_1', 'syl_2'],
    syllables: {
      syl_1: {
        id: 'syl_1',
        text: '一',
        ipa: ['j', 'ɐ', 't̚'],
        nucleus_index: 1,
        start_smp: s1Start,
        end_smp: s1End,
        tone_levels: '5',
        anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
        segments: segs1,
        targets: [],
        overrides: {
          poses: [],
          f0_resid: [],
          pressure: [
            { u: 0, pressure_pa: 640 },
            { u: 0.35, pressure_pa: 840 },
            { u: 0.85, pressure_pa: 760 },
            { u: 1, pressure_pa: 500 },
          ],
          glottis: [{ u0: 0, u1: 1, preset: 'modal', blend: 1 }],
        },
      },
      syl_2: {
        id: 'syl_2',
        text: '杯',
        ipa: ['p', 'u', 'i'],
        nucleus_index: 1,
        start_smp: s2Start,
        end_smp: s2End,
        tone_levels: '55',
        anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
        segments: segs2,
        targets: [],
        overrides: {
          poses: [],
          f0_resid: [],
          pressure: [
            { u: 0, pressure_pa: 640 },
            { u: 0.35, pressure_pa: 840 },
            { u: 0.85, pressure_pa: 760 },
            { u: 1, pressure_pa: 500 },
          ],
          glottis: [{ u0: 0, u1: 1, preset: 'modal', blend: 1 }],
        },
      },
    },
  };

  const pin: F0PinSegment = {
    id: 'user_drawn_1',
    start_smp: 0,
    end_smp: s2End,
    transition_ms: 25,
    exit_fit_ms: 30,
    points: [
      { t_smp: 0, f0_hz: 210 },
      { t_smp: msToSamples(150), f0_hz: 265 },
      { t_smp: msToSamples(350), f0_hz: 190 },
      { t_smp: s2End, f0_hz: 240 },
    ],
  };

  const anchor: PhonationAnchor = {
    id: 'ph_breathy',
    t_smp: s2Start,
    regime: 'breathy',
    blend: 0.8,
    syllable_id: 'syl_2',
    voqs: { symbol: 'V̤', source_id: 'test', t_s: 0 },
  };

  project.clips = { clip_test: clip };
  project.f0_pins = [pin];
  project.phonation_anchor_order = [anchor.id];
  project.phonation_anchors = { [anchor.id]: anchor };
  return { project, clip };
}

describe('dictionary manager, bracket directives & synthesis state persistence', () => {
  it('exposes all managed dictionaries and resolves custom bracket call aliases with override priority', () => {
    const ids = allManagedDictionaries.value.map((d) => d.id);
    expect(ids).toContain('mandarin:UntPhesoca宽');
    expect(ids).toContain('mandarin:UntPhesoca严');
    expect(ids).toContain('mandarin:Standard Chinese (Beijing)');
    expect(ids).toContain('mandarin:Standard Chinese (Beijing)严');
    expect(ids.indexOf('mandarin:UntPhesoca宽')).toBeLessThan(ids.indexOf('mandarin:Standard Chinese (Beijing)'));
    expect(ids).toContain('english');
    expect(ids).toContain('kana');
    expect(ids).toContain('japanese');
    expect(ids).toContain('yue');
    expect(ids).toContain(activeUserLexiconBook.value.id);

    // Default routed language tags work out of the box
    expect(resolveBracketDirective('【汉语】')?.routedLang).toBe('zh');
    expect(resolveBracketDirective('【中文】')?.routedLang).toBe('zh');
    expect(resolveBracketDirective('【英语】')?.routedLang).toBe('en');
    expect(resolveBracketDirective('【英文】')?.routedLang).toBe('en');
    expect(resolveBracketDirective('【日语】')?.routedLang).toBe('ja');
    expect(resolveBracketDirective('【粤语】')?.routedLang).toBe('yue');

    // User uploads/saves a custom Cantonese dialect dictionary and binds `【粤语】` to it
    const customYue = saveDialect({
      ...builtInDialectProfile('yue'),
      name: '我的广州粤语词典',
    });
    const bookId = createUserLexiconBook('科研专名表', undefined, undefined, false)!;
    try {
      expect(addDictionaryAlias(customYue.id, '【粤语】').ok).toBe(true);
      expect(addDictionaryAlias(bookId, '专名').ok).toBe(true);

      const resolvedYue = resolveBracketDirective('【粤语】');
      expect(resolvedYue?.kind).toBe('dictionary');
      expect(resolvedYue?.dictionaryId).toBe(customYue.id);
      expect(findAliasOwner('粤语')?.id).toBe(customYue.id);

      const split = splitTextByDictionaryDirectives('【汉语】欢迎【粤语】一杯白水【专名】声门【普通标注】');
      expect(split.hasDirective).toBe(true);
      expect(split.segments.map((s) => ({ text: s.text, dict: s.directive?.dictionaryId }))).toEqual([
        { text: '欢迎', dict: 'mandarin:UntPhesoca宽' },
        { text: '一杯白水', dict: customYue.id },
        { text: '声门【普通标注】', dict: bookId },
      ]);

      // Sentence containing `【粤语】` must be routed through directive compiler (`rule`), not Mandarin shortcut
      expect(classifySentenceLanguage('【粤语】一杯白水')).toBe('rule');

      // User can edit and reset language default trigger aliases
      setLanguageRouteAliases('zh', ['国语']);
      expect(getLanguageRouteAliases('zh')).toEqual(['国语']);
      expect(resolveBracketDirective('【国语】')?.routedLang).toBe('zh');
      expect(resolveBracketDirective('【汉语】')).toBeNull();
      resetLanguageRouteAliases('zh');
      expect(resolveBracketDirective('【汉语】')?.routedLang).toBe('zh');

      // Active tag chips reflect custom dictionary tags
      const chips = listActiveCallTagChips();
      expect(chips.some((c) => c.tag === '【粤语】' && c.targetId === customYue.id)).toBe(true);
      expect(chips.some((c) => c.tag === '【专名】' && c.targetId === bookId)).toBe(true);

      removeDictionaryAlias(customYue.id, '粤语');
      expect(resolveBracketDirective('【粤语】')?.routedLang).toBe('yue');
    } finally {
      deleteDialect(customYue.id);
      deleteUserLexiconBook(bookId);
    }
  });

  it('compiles single-syllable audition with inter-syllable pauses and flow audition with connected dialect sandhi', async () => {
    const yue = builtInDialectProfile('yue');
    const row = {
      id: '0',
      word: '一杯白水',
      ipa: '[jɐt̚⁵ pui⁵⁵ paːk̚² sɵy³⁵]',
      note: '入声 5/2 不除阻',
    };

    const single = await buildDictionaryEntryCompiledData({
      sourceKind: 'preset',
      row,
      mode: 'syllable',
      dialectProfile: yue,
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
      useTextProsody: false,
    });
    expect(single.syllableOrder.length).toBe(4);
    expect(single.syllableOrder[0].startsWith('s1_')).toBe(true);
    expect(single.syllableOrder[1].startsWith('s2_')).toBe(true);
    const gap01Ms = Math.round(
      ((single.syllables[single.syllableOrder[1]].start_smp - single.syllables[single.syllableOrder[0]].end_smp) /
        SAMPLE_RATE_HZ) *
        1000,
    );
    expect(gap01Ms).toBeGreaterThanOrEqual(SINGLE_SYLLABLE_GAP_MS - 2);

    const flow = await buildDictionaryEntryCompiledData({
      sourceKind: 'preset',
      row,
      mode: 'flow',
      dialectProfile: yue,
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
      useTextProsody: false,
    });
    expect(flow.syllableOrder.length).toBe(4);
    expect(flow.syllableOrder[0].startsWith('s1_')).toBe(false);
    const flowGap01 = flow.syllables[flow.syllableOrder[1]].start_smp - flow.syllables[flow.syllableOrder[0]].end_smp;
    expect(flowGap01).toBe(0);

    // Dialect sandhi (e.g. 53 + 55 -> 55 + 55 in Cantonese preset) fires in flow mode
    const sandhiProfile = {
      ...yue,
      tones: [
        ...yue.tones,
        { id: 'T_HIGH_FALL', name: '高降', chao: '53', pts: [22, 42, 62], checked: false },
      ],
      lexicon: [{ text: '测试', ipa: '[si⁵³ si⁵⁵]', note: '' }],
    };
    const sandhiFlow = compileDialectTextFragment(sandhiProfile, '测试', {
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
    });
    expect(sandhiFlow.syllables[sandhiFlow.syllableOrder[0]].tone_levels).toBe('55');
  });

  it('saves synthesis state (F0 contour, timing ratios, phonation) as whole entry or single syllable and restores it', async () => {
    const { project, clip } = buildSampleEditedProject();

    // 1. Save whole entry targeting read-only preset `yue` -> auto-creates editable dialect copy with prosody
    const entryRes = saveCurrentEntryToDictionary({
      project,
      clip,
      speaker: 'JD2',
      poseSetId: 'recorded',
      targetDictId: 'yue',
      word: '一杯',
    });
    expect(entryRes.ok).toBe(true);
    expect(entryRes.createdDialectCopy).toBeDefined();
    const copy = entryRes.createdDialectCopy!;
    try {
      const savedEntry = copy.lexicon.find((r) => r.text === '一杯');
      expect(savedEntry?.prosody).toBeDefined();
      expect(savedEntry?.prosody?.syllables.length).toBe(2);
      expect(savedEntry?.prosody?.syllables[0].durationMs).toBeCloseTo(220, -1);
      expect(savedEntry?.prosody?.syllables[0].pauseAfterMs).toBeCloseTo(60, -1);
      expect(savedEntry?.prosody?.syllables[1].durationMs).toBeCloseTo(320, -1);
      expect(savedEntry?.prosody?.f0Contour?.length).toBeGreaterThanOrEqual(20);
      expect(savedEntry?.prosody?.syllables[1].phonation?.some((p) => p.regime === 'breathy')).toBe(true);

      // Re-compiling the saved entry in flow mode restores F0 contour, durations, inter-syllable pause, and breathy VoQS
      const restored = await buildDictionaryEntryCompiledData({
        sourceKind: 'dialect',
        row: {
          id: entryRes.savedRowId!,
          word: savedEntry!.text,
          ipa: savedEntry!.ipa,
          note: savedEntry!.note,
          dialectEntry: savedEntry,
        },
        mode: 'flow',
        dialectProfile: copy,
        speaker: 'JD2',
        fRef: 165,
        rateScale: 1,
        poseSetId: 'recorded',
      });
      expect(restored.syllableOrder.length).toBe(2);
      expect(restored.f0Pins.length).toBeGreaterThanOrEqual(1);
      expect(restored.voqsAnchors.some((a) => a.regime === 'breathy')).toBe(true);
      const restoredGapMs = Math.round(
        ((restored.syllables[restored.syllableOrder[1]].start_smp -
          restored.syllables[restored.syllableOrder[0]].end_smp) /
          SAMPLE_RATE_HZ) *
          1000,
      );
      expect(restoredGapMs).toBeCloseTo(60, -1);

      // Export & re-import JSON preserves both `prosody` and `callAliases`
      const exported = exportDialectDictionary({ ...copy, callAliases: ['自定义粤语'] });
      const parsed = parseDialectDictionary(JSON.parse(exported));
      expect(parsed.callAliases).toEqual(['自定义粤语']);
      expect(parsed.lexicon.find((r) => r.text === '一杯')?.prosody?.syllables.length).toBe(2);

      // 2. Save only the selected syllable to personal dictionary -> preserves per-syllable F0 contour & segment ratios
      const sylRes = saveCurrentSyllableToDictionary({
        project,
        clip,
        syllable: clip.syllables.syl_2,
        speaker: 'JD2',
        poseSetId: 'recorded',
        targetDictId: activeUserLexiconBook.value.id,
        selection: {
          word: '杯',
          language: 'zh',
          ipaPhones: ['p', 'u', 'i'],
          toneLevels: '55',
        },
      });
      expect(sylRes.ok).toBe(true);
      expect(sylRes.savedEntry?.f0Contour?.length).toBeGreaterThanOrEqual(10);
      expect(sylRes.savedEntry?.preferredDurationMs).toBeCloseTo(320, -1);
      expect(sylRes.savedEntry?.segmentRatios?.length).toBe(3);

      // Also verify saving a whole multi-syllable entry into a personal book
      updateDictionaryPrefs({ zhDictionaryId: activeUserLexiconBook.value.id });
      const personalEntryRes = saveCurrentEntryToDictionary({
        project,
        clip,
        speaker: 'JD2',
        poseSetId: 'recorded',
        targetDictId: activeUserLexiconBook.value.id,
        word: '一杯',
        language: 'zh',
      });
      expect(personalEntryRes.ok).toBe(true);
      expect(personalEntryRes.savedEntry?.entryProsody?.syllables.length).toBe(2);
    } finally {
      deleteDialect(copy.id);
    }
  });

  it('preserves VoQS scopes across 【】 dialect directives, validates lexicon prosody on import, and preserves dialect VoQS/punctuation', () => {
    const splitRes = splitTextByDictionaryDirectives('{F 你好 【粤语】 一杯 F}');
    expect(splitRes.hasDirective).toBe(true);
    const segs = splitRes.segments;
    expect(segs.length).toBe(2);
    expect(segs[0].text).toBe('{F 你好 F}');
    expect(segs[1].text).toBe('{F 一杯 F}');
    expect(segs[1].directive?.routedLang).toBe('yue');

    // Out-of-range larynxHeightCm or invalid glottis is rejected by sanitizePhonationPoints (no silent clamping)
    expect(sanitizePhonationPoints([
      { u: 0.2, regime: 'breathy', blend: 0.7, larynxHeightCm: 2.5 },
    ])).toBeUndefined();
    expect(sanitizePhonationPoints([
      { u: 0.5, regime: 'pressed', blend: 0.6, larynxHeightCm: 0.4, glottis: { PR: 5000 } },
    ])).toBeUndefined();
    const validPhonation = sanitizePhonationPoints([
      { u: 0.8, regime: 'modal', blend: 0.5, larynxHeightCm: -0.3 },
    ]);
    expect(validPhonation?.[0].larynxHeightCm).toBe(-0.3);

    // importUserLexiconJson rejects invalid optional prosody (fail-closed) and preserves authored: true on valid segmentPoses
    const rejectedBook = importUserLexiconJson(JSON.stringify({
      version: 1,
      name: '非法韵律导入',
      entries: {
        'zh:测试': {
          key: 'zh:测试',
          word: '测试',
          language: 'zh',
          ipaPhones: ['t͡sʰ', 'ɤ'],
          ipaJoined: 't͡sʰɤ',
          phonation: [{ u: 0.5, regime: 'breathy', blend: 0.8, larynxHeightCm: 9.9 }],
        },
      },
    }));
    expect(rejectedBook).toBeNull();

    const importedBook = importUserLexiconJson(JSON.stringify({
      version: 1,
      name: '合法导入词典',
      entries: {
        'zh:测试': {
          key: 'zh:测试',
          word: '测试',
          language: 'zh',
          ipaPhones: ['t͡sʰ', 'ɤ'],
          ipaJoined: 't͡sʰɤ',
          segmentPoses: [
            { ipa: 'ɤ', params19: new Array<number>(19).fill(0), authored: true },
            { ipa: 't͡sʰ', params19: new Array<number>(19).fill(0) },
          ],
          phonation: [{ u: 0.5, regime: 'breathy', blend: 0.8, larynxHeightCm: -0.2 }],
        },
      },
    }));
    expect(importedBook).not.toBeNull();
    const importedEntry = importedBook?.entries['zh:测试'];
    expect(importedEntry?.segmentPoses?.[0].authored).toBe(true);
    expect(importedEntry?.segmentPoses?.[1].authored).toBeUndefined();
    expect(importedEntry?.phonation?.[0].larynxHeightCm).toBe(-0.2);

    // Dialect fragment preserves VoQS tags and trailing punctuation pause
    const yue = {
      ...builtInDialectProfile('yue'),
      lexicon: [{ text: '一杯', ipa: '[jɐt̚⁵ pui⁵⁵]', note: '' }],
    };
    const frag = compileDialectTextFragment(yue, '{F 一杯 F}。', {
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
    });
    expect(frag.syllableOrder.length).toBeGreaterThanOrEqual(2);
    expect(frag.voqsAnchors.some((a) => a.regime === 'falsetto')).toBe(true);
    const lastSyl = frag.syllables[frag.syllableOrder[frag.syllableOrder.length - 1]];
    const trailingPauseMs = Math.round(((frag.totalSmp - lastSyl.end_smp) / SAMPLE_RATE_HZ) * 1000);
    expect(trailingPauseMs).toBeGreaterThanOrEqual(300);
  });

  it('handles compound/no-space/right-only VoQS directives, dialect bracket equality, Japanese multi-mora & cross-language isolation', () => {
    // Compound VoQS, no-space Hanzi/Kana, and right-only VoQS tags across 【...】 directives
    const compound = splitTextByDictionaryDirectives('{L̝ 1V͈ 你好【英语】"hello" 1V͈ L̝}');
    expect(compound.segments.map((s) => s.text)).toEqual([
      '{L̝ 1V͈ 你好 1V͈ L̝}',
      '{L̝ 1V͈ "hello" 1V͈ L̝}',
    ]);
    const noSpaceZh = splitTextByDictionaryDirectives('{F你好【英语】"hello" F}');
    expect(noSpaceZh.segments.map((s) => s.text)).toEqual(['{F你好 F}', '{F "hello" F}']);
    const noSpaceJa = splitTextByDictionaryDirectives('{Fこんにちは 【汉语】你好 F}');
    expect(noSpaceJa.segments.map((s) => s.text)).toEqual(['{Fこんにちは F}', '{F 你好 F}']);
    const rightOnly = splitTextByDictionaryDirectives('{你好【英语】"hello" F}');
    expect(rightOnly.segments.map((s) => s.text)).toEqual(['{你好 F}', '{F "hello" F}']);

    // Dialect outer [...] brackets compare equal to bare IPA
    expect(sameDictionaryIpa('[si˥˥]', 'si˥˥')).toBe(true);
    expect(sameDictionaryIpa('[si˥˥]', 'si˧˧')).toBe(false);

    // dedupePhonationResetAnchors removes same-timestamp *_pa_voqs_restore_* collision
    const deduped = dedupePhonationResetAnchors([
      { id: 'p1_pa_voqs_1', t_smp: 0, regime: 'falsetto', blend: 1 },
      { id: 'p1_pa_voqs_restore_2', t_smp: 12000, regime: 'modal', blend: 1 },
      { id: 'p2_pa_voqs_1_syl_01', t_smp: 12000, regime: 'falsetto', blend: 1 },
    ]);
    expect(deduped.map((a) => a.id)).toEqual(['p1_pa_voqs_1', 'p2_pa_voqs_1_syl_01']);

    // Japanese multi-mora kana & kanji+kana personal entries match via mixedSpeechTokens; zh does not hijack yue/ja
    const personalByLang = {
      zh: new Map([['行', ['ɕiŋ˧˥']]]),
      ja: new Map([
        ['ありがとう', ['a ɾi ɡa toː']],
        ['食べる', ['ta be ɾɯ']],
      ]),
      yue: new Map<string, string[]>(),
      en: new Map<string, string[]>(),
    };
    const jaRows = reviewText('ありがとう 食べる', 'Standard Chinese (Beijing)', new Map(), new Map(), undefined, {
      primaryLang: 'ja',
      personalByLang,
    });
    expect(jaRows.map((r) => r.ipa)).toEqual(['a', 'ɾi', 'ɡa', 'toː', 'ta', 'be', 'ɾɯ']);
    expect(jaRows[0].sourceWord).toBe('ありがとう');
    expect(jaRows[4].sourceWord).toBe('食べる');

    const yueRows = reviewText('【粤语】行', 'Standard Chinese (Beijing)', new Map(), new Map(), undefined, {
      personalByLang,
    });
    expect(yueRows[0]?.ipa).not.toBe('ɕiŋ˧˥');

    // hasSavedProsodyState detects pressure-only and authored-pose-only single-syllable entries
    expect(hasSavedProsodyState({ pressure: [{ u: 0, pressure_pa: 700 }, { u: 1, pressure_pa: 600 }] })).toBe(true);
    expect(hasSavedProsodyState({ segmentPoses: [{ ipa: 'a', params19: new Array(19).fill(0), authored: true }] })).toBe(true);
    expect(hasSavedProsodyState({ segmentPoses: [{ ipa: 'a', params19: new Array(19).fill(0) }] })).toBe(false);
  });

  it('distinguishes syllable citation vs connected flow rhythm & tones while honoring saved prosody snapshots', async () => {
    const yue = builtInDialectProfile('yue');
    const row = {
      id: '0',
      word: '一杯白水',
      ipa: '[jɐt̚⁵ pui⁵⁵ paːk̚² sɵy³⁵]',
      note: '入声 5/2 不除阻',
    };
    const expectedSmp = msToSamples(DICTIONARY_DEFAULT_SYLLABLE_MS);
    expect(DICTIONARY_DEFAULT_SYLLABLE_MS).toBe(380);
    expect(DICTIONARY_FLOW_SYLLABLE_MS).toBe(250);

    const sylCompiled = await buildDictionaryEntryCompiledData({
      sourceKind: 'preset',
      row,
      mode: 'syllable',
      dialectProfile: yue,
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
      useTextProsody: false,
    });
    const sylDurs = sylCompiled.syllableOrder.map((id) => {
      const s = sylCompiled.syllables[id];
      return s.end_smp - s.start_smp;
    });
    // Checked syllables (一, 白) are shorter than open syllables (杯, 水) at 380 ms
    expect(sylDurs[1]).toBe(expectedSmp);
    expect(sylDurs[3]).toBe(expectedSmp);
    expect(sylDurs[0]).toBeLessThan(sylDurs[1]);
    expect(sylDurs[2]).toBeLessThan(sylDurs[3]);
    expect(sylCompiled.syllables[sylCompiled.syllableOrder[1]].start_smp - sylCompiled.syllables[sylCompiled.syllableOrder[0]].end_smp)
      .toBe(msToSamples(SINGLE_SYLLABLE_GAP_MS));

    const flowCompiled = await buildDictionaryEntryCompiledData({
      sourceKind: 'preset',
      row,
      mode: 'flow',
      dialectProfile: yue,
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
      useTextProsody: false,
    });
    const flowDurs = flowCompiled.syllableOrder.map((id) => {
      const s = flowCompiled.syllables[id];
      return s.end_smp - s.start_smp;
    });
    expect(flowCompiled.syllables[flowCompiled.syllableOrder[1]].start_smp - flowCompiled.syllables[flowCompiled.syllableOrder[0]].end_smp)
      .toBe(0);
    expect(flowDurs[1]).toBe(msToSamples(DICTIONARY_FLOW_SYLLABLE_MS));
    expect(flowDurs[3]).toBeGreaterThan(flowDurs[1]); // final open syllable lengthening
    expect(flowDurs[0]).toBeLessThan(flowDurs[1]); // checked shorter than open
    expect(flowCompiled.totalSmp).toBeLessThan(sylCompiled.totalSmp);

    const savedRow = {
      id: 'saved_1',
      word: '一杯',
      ipa: '[jɐt̚⁵ pui⁵⁵]',
      dialectEntry: {
        text: '一杯',
        ipa: '[jɐt̚⁵ pui⁵⁵]',
        note: '',
        prosody: {
          version: 1 as const,
          mode: 'flow' as const,
          totalDurationMs: 600,
          syllables: [
            { text: '一', ipa: 'jɐt̚⁵', ipaPhones: ['j', 'ɐ', 't̚'], toneLevels: '5', durationMs: 180 },
            { text: '杯', ipa: 'pui⁵⁵', ipaPhones: ['p', 'u', 'i'], toneLevels: '55', durationMs: 420 },
          ],
        },
      },
    };
    const fromSaved = await buildDictionaryEntryCompiledData({
      sourceKind: 'preset',
      row: savedRow,
      mode: 'flow',
      dialectProfile: yue,
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
      useTextProsody: false,
    });
    expect(fromSaved.syllables[fromSaved.syllableOrder[0]].end_smp - fromSaved.syllables[fromSaved.syllableOrder[0]].start_smp).toBe(msToSamples(180));
    expect(fromSaved.syllables[fromSaved.syllableOrder[1]].end_smp - fromSaved.syllables[fromSaved.syllableOrder[1]].start_smp).toBe(msToSamples(420));

    const narrowCompiled = await buildDictionaryEntryCompiledData({
      sourceKind: 'mandarin',
      row: { id: 'unt_1', word: '皑', ipa: 'a̠ɪ̯˥' },
      mode: 'syllable',
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
      useTextProsody: false,
    });
    const broadCompiled = await buildDictionaryEntryCompiledData({
      sourceKind: 'mandarin',
      row: { id: 'bj_1', word: '皑', ipa: 'aɪ˥' },
      mode: 'syllable',
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
      useTextProsody: false,
    });
    const nSyl = narrowCompiled.syllables[narrowCompiled.syllableOrder[0]];
    const bSyl = broadCompiled.syllables[broadCompiled.syllableOrder[0]];
    expect(nSyl.end_smp - nSyl.start_smp).toBe(expectedSmp);
    expect(bSyl.end_smp - bSyl.start_smp).toBe(expectedSmp);

    expect(clipLangForDictionarySource('japanese')).toBe('ja');
    expect(clipLangForDictionarySource('kana')).toBe('ja');
    expect(clipLangForDictionarySource('english')).toBe('en');
    expect(clipLangForDictionarySource('mandarin')).toBe('cmn');
    expect(clipLangForDictionarySource('preset')).toBe('ipa');
    expect(clipLangForDictionarySource('personal', 'ja')).toBe('ja');
    expect(clipLangForDictionarySource('personal', 'ipa')).toBe('ipa');
    expect(clipLangForDictionarySource('cantonese')).toBe('ipa');
  });

  it('compiles Beida 18-dialect entries into proper syllables, distinguishes citation vs sandhi & neutral tone, and prevents double-scaling on save', async () => {
    const beida = await loadDictionaryCatalog({ kind: 'sinitic', dialectId: 'beida-18' });
    const dny = beida.read('北京 · 大年三十')!;
    expect(dny.ipa).toBe('ta˥˩ njan˧˥ san˥˥ ʂʅ˞˧˥');
    const hefei = beida.read('合肥 · 年三十')!;
    expect(hefei.ipa).toContain('niĩ˥˥');

    const wanshang = beida.read('北京 · 三十晚上')!;
    expect(wanshang.ipa).toBe('san˥˥ ʂʅ˞˧˥ wan˨˩˦(˨˩) ʂaŋ⁰');

    // `⁰` marks neutralTone: true while `˧` keeps neutralTone: false
    expect(parseIpaSuprasegmentals('ʂaŋ⁰').neutralTone).toBe(true);
    expect(parseIpaSuprasegmentals('ʂaŋ˧').neutralTone).toBe(false);

    const wSyl = await buildDictionaryEntryCompiledData({
      sourceKind: 'sinitic',
      row: wanshang,
      mode: 'syllable',
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
      useTextProsody: false,
    });
    const wFlow = await buildDictionaryEntryCompiledData({
      sourceKind: 'sinitic',
      row: wanshang,
      mode: 'flow',
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
      useTextProsody: false,
    });
    expect(wSyl.syllableOrder).toHaveLength(4);
    expect(wFlow.syllableOrder).toHaveLength(4);
    // Syllable mode uses citation tone `214` for `晚`; flow mode uses sandhi tone `21`
    expect(wSyl.syllables[wSyl.syllableOrder[2]].tone_levels).toBe('214');
    expect(wFlow.syllables[wFlow.syllableOrder[2]].tone_levels).toBe('21');
    // Neutral tone `上` (ʂaŋ⁰) is shortened in both modes; flow mode is clearly faster overall
    const flowDur2 = wFlow.syllables[wFlow.syllableOrder[2]].end_smp - wFlow.syllables[wFlow.syllableOrder[2]].start_smp;
    const flowDur3 = wFlow.syllables[wFlow.syllableOrder[3]].end_smp - wFlow.syllables[wFlow.syllableOrder[3]].start_smp;
    expect(flowDur3).toBeLessThan(flowDur2);
    expect(wFlow.totalSmp).toBeLessThan(wSyl.totalSmp * 0.65);

    // Defensive unspaced splitter keeps sandhi parens intact while separating concatenated syllables
    expect(splitCompilationIpaUnits('pɤ˥˧(˦˦)mɔʔ˥')).toEqual(['pɤ˥˧(˦˦)', 'mɔʔ˥']);

    // Audition timing validation & extreme fast checked syllable stop-floor protection
    expect(() =>
      assertValidAuditionTiming({
        speed: 3.0,
        citationSyllableMs: 380,
        citationGapMs: 260,
        flowSyllableMs: 250,
      }),
    ).toThrow(/out|范围/u);
    expect(sanitizeAuditionTiming({ speed: -5, flowSyllableMs: 200 })).toEqual({
      speed: 1,
      citationSyllableMs: 380,
      citationGapMs: 260,
      flowSyllableMs: 200,
    });

    const extremeChecked = await buildDictionaryEntryCompiledData({
      sourceKind: 'sinitic',
      row: { id: 'chk', word: '北', ipa: 'pək̚⁵' },
      mode: 'flow',
      speaker: 'JD2',
      fRef: 165,
      rateScale: 0.5, // 2.0x speed
      poseSetId: 'recorded',
      useTextProsody: false,
      timing: { flowSyllableMs: 130 },
    });
    const chkSyl = extremeChecked.syllables[extremeChecked.syllableOrder[0]];
    for (const seg of chkSyl.segments) {
      if (seg.stop_timing) {
        expect(seg.stop_timing.closure_ms).toBeGreaterThanOrEqual(10);
        expect(seg.stop_timing.release_ms).toBeGreaterThanOrEqual(1);
      }
    }

    // Saving back from Synthesis view strips handoff rateScale (e.g. 0.75x -> rateScale 1.3333) so re-audition won't double-scale
    const proj = createInitialProject();
    const { project: sampleProj, clip: sampleClip } = buildSampleEditedProject();
    void proj;
    const bookId = createUserLexiconBook('倍率归一化验收')!;
    const appliedScale = 1 / 0.75;
    const scaledSyl1Dur = Math.round(220 * appliedScale);
    const scaledSyl2Dur = Math.round(320 * appliedScale);
    const scaledGap = Math.round(60 * appliedScale);
    const seg1 = buildSegmentsForSyllable('s1', ['j', 'ɐ', 't̚'], 0, msToSamples(scaledSyl1Dur));
    const seg2Start = msToSamples(scaledSyl1Dur + scaledGap);
    const seg2 = buildSegmentsForSyllable('s2', ['p', 'u', 'i'], seg2Start, seg2Start + msToSamples(scaledSyl2Dur));
    const handoffClip: Clip = {
      ...sampleClip,
      end_smp: seg2Start + msToSamples(scaledSyl2Dur),
      syllable_order: ['s1', 's2'],
      syllables: {
        s1: { ...sampleClip.syllables.syl_1, id: 's1', start_smp: 0, end_smp: msToSamples(scaledSyl1Dur), segments: seg1 },
        s2: { ...sampleClip.syllables.syl_2, id: 's2', start_smp: seg2Start, end_smp: seg2Start + msToSamples(scaledSyl2Dur), segments: seg2 },
      },
    };
    const unscaledProj: VcProject = { ...sampleProj, clips: { [handoffClip.id]: handoffClip }, clip_order: [handoffClip.id] };
    try {
      const saveRes = saveCurrentEntryToDictionary({
        project: unscaledProj,
        clip: handoffClip,
        speaker: 'JD2',
        poseSetId: 'recorded',
        targetDictId: bookId,
        word: '一杯',
        language: 'yue',
        activeTarget: {
          sourceId: bookId,
          sourceName: '倍率归一化验收',
          sourceKind: 'personal',
          rowId: '0',
          word: '一杯',
          ipa: 'jɐt̚⁵ pui⁵⁵',
          appliedRateScale: appliedScale,
        },
      });
      expect(saveRes.ok).toBe(true);
      expect(saveRes.savedEntry?.entryProsody?.syllables[0].durationMs).toBeCloseTo(220, -1);
      expect(saveRes.savedEntry?.entryProsody?.syllables[1].durationMs).toBeCloseTo(320, -1);
    } finally {
      deleteUserLexiconBook(bookId);
    }
  });

  it('exposes the full built-in Cantonese Jyutping dictionary in manager and keeps multi-syllable English words dotless & cohesive in audition', async () => {
    const ids = allManagedDictionaries.value.map((d) => d.id);
    expect(ids).toContain(BUILTIN_FULL_CANTONESE_ID);

    const yueCatalog = await loadDictionaryCatalog({ kind: 'cantonese' });
    expect(yueCatalog.keys.length).toBeGreaterThan(60000);
    const bank = yueCatalog.read('银行');
    expect(bank?.note).toBe('ngan4 hong4');
    expect(bank?.ipa.split(' ')).toHaveLength(2);
    expect(bank?.ipa).toContain('ŋ');
    const yueChar = yueCatalog.read('粤');
    expect(yueChar?.ipa).toBeTruthy();

    const enCatalog = await loadDictionaryCatalog({ kind: 'english' });
    const academy = enCatalog.read('academy')!;
    expect(academy.ipa.includes('.')).toBe(false);
    const academyCompiled = await buildDictionaryEntryCompiledData({
      sourceKind: 'english',
      row: academy,
      mode: 'syllable',
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
      useTextProsody: false,
    });
    expect(academyCompiled.syllableOrder).toHaveLength(1);
    const durMs = Math.round((academyCompiled.syllables[academyCompiled.syllableOrder[0]].end_smp / SAMPLE_RATE_HZ) * 1000);
    expect(durMs).toBeGreaterThan(450);

    // Even if a legacy personal English entry carries dots, audition compiles it as 1 cohesive word
    const legacyDottedCompiled = await buildDictionaryEntryCompiledData({
      sourceKind: 'english',
      row: { id: 'legacy_en', word: 'abnormalities', ipa: 'ˌæb.nɔɹ̠ʷ.ˈmæ.lə.tiz' },
      mode: 'syllable',
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
      useTextProsody: false,
    });
    expect(legacyDottedCompiled.syllableOrder).toHaveLength(1);

    // Multi-mora Japanese MFA dictionary flow audition uses natural mora pacing (~145 ms/mora) instead of 380 ms/mora
    const jaFlowCompiled = await buildDictionaryEntryCompiledData({
      sourceKind: 'japanese',
      row: { id: 'あいあいかご', word: 'あいあいかご', ipa: 'ä i ä i kä ɡo̞' },
      mode: 'flow',
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
      useTextProsody: false,
    });
    expect(jaFlowCompiled.syllableOrder).toHaveLength(6);
    const jaTotalMs = Math.round((jaFlowCompiled.totalSmp / SAMPLE_RATE_HZ) * 1000);
    expect(jaTotalMs).toBeGreaterThanOrEqual(750);
    expect(jaTotalMs).toBeLessThanOrEqual(1100);
  });

  it('calibrates Chao 1..5 tone scale, phrase declination, and onset/neutral qTA alignment', async () => {
    // 1. Uniform 1.8 st/step Chao scale keeping default female level 5 safely below 300 Hz (< 330 Hz modal guard)
    expect([1, 2, 3, 4, 5].map((lvl) => Number(chaoLevelToSemitone(lvl).toFixed(2)))).toEqual([
      -4.2, -2.4, -0.6, 1.2, 3.0,
    ]);
    const femaleLevel5Hz = stToHz(chaoLevelToSemitone(5), DEFAULT_FEMALE_SPEAKER_F0_HZ);
    expect(femaleLevel5Hz).toBeLessThan(300);

    // 2. Neutral tone uses weak stiffness (lambda = 26) toward level 2.6 rather than bouncing to mid level 3
    const neutralTargets = buildSyllableQtaTargets('syl_n', 0, msToSamples(160), {
      neutralTone: true,
      fRefHz: 165,
    });
    expect(neutralTargets).toHaveLength(1);
    expect(neutralTargets[0].candidates.default?.lambda_per_s).toBe(26);
    expect(neutralTargets[0].candidates.default?.b_end_st).toBeCloseTo(chaoLevelToSemitone(2.6), 2);

    // 3. Phrase declination normalizes long phrases (<= 1.2 st), resets at >=160 ms / phraseEnd, skips pinned runs
    const longDecl = computePhraseDeclinationSt(Array.from({ length: 8 }, () => ({ gapAfterMs: 0 })));
    expect(longDecl[0]).toBe(0);
    expect(Math.min(...longDecl)).toBeCloseTo(-1.2, 2);
    for (let i = 1; i < longDecl.length; i++) {
      expect(longDecl[i]).toBeLessThan(longDecl[i - 1]);
    }
    const pauseDecl = computePhraseDeclinationSt([
      { gapAfterMs: 0 },
      { gapAfterMs: 160 },
      { gapAfterMs: 0, phraseEnd: true },
      { gapAfterMs: 0 },
      { gapAfterMs: 0, pinnedByProsody: true },
    ]);
    expect(pauseDecl[0]).toBe(0);
    expect(pauseDecl[1]).toBeLessThan(0);
    expect(pauseDecl[2]).toBe(0);
    expect(pauseDecl[3]).toBe(0);
    expect(pauseDecl[4]).toBe(0);

    // 4. Sinitic beida-18 `福州 · 三十曫晡`: citation uses 52 with 0 declination; flow uses sandhi 44 + downstep
    const beidaCatalog = await loadDictionaryCatalog({ kind: 'sinitic', dialectId: 'beida-18' });
    const fuzhouKey = beidaCatalog.keys.find((k) => k.includes('福州') && k.includes('三十曫晡'));
    const fuzhouRow = fuzhouKey ? beidaCatalog.read(fuzhouKey) : undefined;
    expect(fuzhouRow).toBeTruthy();

    const fuzhouCitation = await buildDictionaryEntryCompiledData({
      sourceKind: 'sinitic',
      row: fuzhouRow!,
      mode: 'syllable',
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
      useTextProsody: false,
    });
    const fzCitSyl3 = fuzhouCitation.syllables[fuzhouCitation.syllableOrder[2]];
    expect(fzCitSyl3.tone_levels).toBe('52');
    expect(fzCitSyl3.targets).toHaveLength(1);
    expect(fzCitSyl3.targets[0].candidates.default?.m_st_per_s).toBeLessThan(0);
    const fzCitSyl1 = fuzhouCitation.syllables[fuzhouCitation.syllableOrder[0]];
    const fzCitSyl4 = fuzhouCitation.syllables[fuzhouCitation.syllableOrder[3]];
    expect(fzCitSyl1.targets.at(-1)?.candidates.default?.b_end_st).toBeCloseTo(chaoLevelToSemitone(4), 2);
    expect(fzCitSyl4.targets.at(-1)?.candidates.default?.b_end_st).toBeCloseTo(chaoLevelToSemitone(4), 2);

    const fuzhouFlow = await buildDictionaryEntryCompiledData({
      sourceKind: 'sinitic',
      row: fuzhouRow!,
      mode: 'flow',
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
      useTextProsody: false,
    });
    const flowTargets = fuzhouFlow.syllableOrder.map((id) => fuzhouFlow.syllables[id].targets.at(-1)?.candidates.default?.b_end_st ?? 0);
    expect(fuzhouFlow.syllables[fuzhouFlow.syllableOrder[2]].tone_levels).toBe('44');
    expect(flowTargets[0]).toBeCloseTo(1.2, 2);
    expect(flowTargets[1]).toBeLessThan(flowTargets[0]);
    expect(flowTargets[2]).toBeLessThan(flowTargets[1]);
    expect(flowTargets[3]).toBeLessThan(flowTargets[2]);
    expect(flowTargets[0] - flowTargets[3]).toBeLessThanOrEqual(1.201);

    // 5. `广州 · 年三十晚` voiceless [ʃ] pre-span, sonorant onset alignment, zero-onset single-span, clean evalF0
    const gzCompiled = await buildDictionaryEntryCompiledData({
      sourceKind: 'sinitic',
      row: { id: 'gz_ny', word: '广州 · 年三十晚', ipa: 'nin˨˨ ʃa˥˧ a˨˨ man˨˧' },
      mode: 'flow',
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
      useTextProsody: false,
    });
    expect(gzCompiled.syllableOrder).toHaveLength(4);
    const gzSyl1 = gzCompiled.syllables[gzCompiled.syllableOrder[0]]; // nin˨˨ (sonorant onset)
    const gzSyl2 = gzCompiled.syllables[gzCompiled.syllableOrder[1]]; // ʃa˥˧ (voiceless onset)
    const gzSyl3 = gzCompiled.syllables[gzCompiled.syllableOrder[2]]; // a˨˨ (pure vowel)
    const gzSyl4 = gzCompiled.syllables[gzCompiled.syllableOrder[3]]; // man˨˧ (sonorant onset)
    expect(gzSyl1.targets).toHaveLength(1);
    expect(gzSyl2.targets).toHaveLength(2);
    expect(gzSyl2.targets[0].voiced).toBe(false);
    expect(gzSyl2.targets[1].voiced).toBe(true);
    expect(gzSyl3.targets).toHaveLength(1);
    expect(gzSyl4.targets).toHaveLength(1);

    const allSpans = gzCompiled.syllableOrder.flatMap((id) => gzCompiled.syllables[id].targets);
    const evalRes = evalF0({
      total_smp: gzCompiled.totalSmp,
      step_smp: 240,
      f_ref_hz: 248.6,
      context: 'speech',
      speech_onset_from_target: true,
      spans: allSpans,
      pins: [],
    });
    expect(evalRes.ok).toBe(true);
    if (evalRes.ok) {
      expect(evalRes.value.speed_warnings ?? []).toHaveLength(0);
      const vowelSpan = gzSyl2.targets[1];
      const vowelIdxs = evalRes.value.times_smp
        .map((t, i) => (t >= vowelSpan.start_smp && t < vowelSpan.end_smp ? i : -1))
        .filter((i) => i >= 0);
      expect(vowelIdxs.length).toBeGreaterThanOrEqual(2);
      const startVowelHz = evalRes.value.f0_hz[vowelIdxs[0]];
      const endVowelHz = evalRes.value.f0_hz[vowelIdxs.at(-1)!];
      expect(startVowelHz).toBeGreaterThan(stToHz(1.5, 248.6));
      expect(startVowelHz).toBeGreaterThan(endVowelHz);
      expect(Math.max(...evalRes.value.f0_hz)).toBeLessThan(310);
    }

    // 6. Custom dialect fragment relies on qTA targets rather than linear 2-point f0Pins override
    const profile = {
      ...builtInDialectProfile('yue'),
      lexicon: [{ text: '测试', ipa: '[si⁵⁵ si⁵⁵]', note: '' }],
    };
    const diaCompiled = compileDialectTextFragment(profile, '测试', {
      mode: 'flow',
      speaker: 'JD2',
      fRef: 165,
      rateScale: 1,
      poseSetId: 'recorded',
    });
    expect(diaCompiled.syllableOrder).toHaveLength(2);
    expect(diaCompiled.f0Pins).toHaveLength(0);
    expect(diaCompiled.syllables[diaCompiled.syllableOrder[1]].targets[0].candidates.default?.b_end_st).toBeLessThan(
      chaoLevelToSemitone(5),
    );
  });
});
