import { describe, expect, it } from 'vitest';
import type { Clip, VcProject } from '@vocalcut/core';
import { figuraKeyLabel, figuraRollNotes, figuraTitleFor } from '../src/components/studio/stage-figura';
import {
  buildSpeechSentenceUnits,
  formatSentenceSegmentText,
  hasSpokenSyllables,
  resolveFiguraStageMode,
  segmentSpeechSentenceUnits,
} from '../src/components/studio/stage-figura-speech';
import { DEFAULT_STAGE_CINEMA, STAGE_LOOK_OPTIONS, readStageCinemaConfig } from '../src/components/studio/stage-fx';
import {
  isMandarinStandardLabel,
  resolveSpeechLabelsFromContext,
  resolveStageSpeechDisplay,
} from '../src/components/studio/stage-speech-label';

function phrase(): Clip {
  const target = (id: string, start: number, end: number, st: number, voiced = true) => ({
    id, span_id: id, start_smp: start, end_smp: end, voiced,
    candidates: { score: { source: 'score' as const, b_end_st: st, m_st_per_s: 0, lambda_per_s: 32 } },
  });
  const syl = (id: string, text: string, targets: ReturnType<typeof target>[]) => ({
    id, text, ipa: [], nucleus_index: 0, start_smp: targets[0].start_smp, end_smp: targets.at(-1)!.end_smp,
    anchor: {} as never, segments: [], targets, overrides: {} as never,
  });
  return {
    id: 'p1', kind: 'phrase', start_smp: 0, end_smp: 48000,
    syllable_order: ['b', 'a'],
    syllables: {
      a: syl('a', '浔', [target('t1', 0, 8000, 0)]),
      b: syl('b', '阳', [target('t2', 8000, 16000, -1), target('t3', 16000, 24000, 2), target('t4', 24000, 30000, 5, false)]),
    },
  } as unknown as Clip;
}

function speechPhrase(): Clip {
  const syl = (id: string, text: string, start: number, end: number, tone: string, segs: Array<[string, number, number]>) => ({
    id,
    text,
    ipa: segs.map(s => s[0]),
    nucleus_index: segs.length - 1,
    start_smp: start,
    end_smp: end,
    tone_levels: tone,
    anchor: {} as never,
    segments: segs.map(([ipa, s, e], idx) => ({
      id: `${id}_${idx}`,
      ipa,
      start_smp: s,
      end_smp: e,
      role: idx === segs.length - 1 ? 'nucleus' : 'onset',
      elastic: true,
      voiced: true,
    })),
    targets: [{
      id: `t_${id}`,
      span_id: id,
      start_smp: start,
      end_smp: end,
      voiced: true,
      candidates: { default: { source: 'default' as const, b_end_st: -1, m_st_per_s: 0, lambda_per_s: 45 } },
    }],
    overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
  });
  return {
    id: 'sp1',
    kind: 'phrase',
    start_smp: 0,
    end_smp: 28800,
    source: { lyrics: '路漫' },
    syllable_order: ['s1', 's2'],
    syllables: {
      s1: syl('s1', '路', 0, 14400, '51', [['l', 0, 4800], ['u', 4800, 14400]]),
      s2: syl('s2', '漫', 14400, 28800, '51', [['m', 14400, 19200], ['a', 19200, 25000], ['n', 25000, 28800]]),
    },
  } as unknown as Clip;
}

describe('Figura stage look', () => {
  it('is the default stage look and listed first', () => {
    expect(DEFAULT_STAGE_CINEMA.look).toBe('figura');
    expect(STAGE_LOOK_OPTIONS[0].value).toBe('figura');
    expect(DEFAULT_STAGE_CINEMA.pianoRoll).toBe(true);
    expect(DEFAULT_STAGE_CINEMA.speechStage).toBe(true);
    expect(DEFAULT_STAGE_CINEMA.velumBadge).toBe(true);
    expect(DEFAULT_STAGE_CINEMA.lookSeal).toBe('');
    expect(DEFAULT_STAGE_CINEMA.speechFootnote).toBe('');
  });

  it('keeps explicitly saved looks and fills the new fields for older saved configs', () => {
    const project = {
      layer_order: ['bg'],
      layers: { bg: { id: 'bg', kind: 'background', z_index: 0, visible: true, keys: { cinema_fx: [{ t_smp: 0, frame: JSON.stringify({ look: 'paper' }) }] } } },
      tracks: {}, track_order: [],
    } as unknown as VcProject;
    const cfg = readStageCinemaConfig(project);
    expect(cfg.look).toBe('paper');
    expect(cfg.lookTitle).toBe('');
    expect(cfg.lookSeal).toBe('');
    expect(cfg.pianoRoll).toBe(true);
    expect(cfg.speechStage).toBe(true);
    expect(cfg.speechFootnote).toBe('');
    expect(cfg.velumBadge).toBe(true);
  });

  it('automatically distinguishes singing mode from speech mode under the Figura look', () => {
    const sung = phrase();
    const spoken = speechPhrase();
    expect(hasSpokenSyllables(spoken)).toBe(true);
    expect(hasSpokenSyllables(undefined)).toBe(false);
    expect(figuraRollNotes(spoken)).toEqual([]);

    expect(resolveFiguraStageMode(DEFAULT_STAGE_CINEMA, sung, false, figuraRollNotes(sung).length)).toBe('singing');
    expect(resolveFiguraStageMode(DEFAULT_STAGE_CINEMA, spoken, false, figuraRollNotes(spoken).length)).toBe('speech');
    expect(resolveFiguraStageMode({ ...DEFAULT_STAGE_CINEMA, speechStage: false }, spoken, false, 0)).toBe('title-only');
    expect(resolveFiguraStageMode({ ...DEFAULT_STAGE_CINEMA, pianoRoll: false }, sung, false, 3)).toBe('title-only');
    expect(resolveFiguraStageMode(DEFAULT_STAGE_CINEMA, spoken, true, 0)).toBe('none');
    expect(resolveFiguraStageMode({ ...DEFAULT_STAGE_CINEMA, look: 'midnight' }, spoken, false, 0)).toBe('none');
  });

  it('extracts score-pitched notes in time order with the syllable text on the first note only', () => {
    const notes = figuraRollNotes(phrase());
    expect(notes.map(n => [n.startSmp, n.st, n.text])).toEqual([
      [0, 0, '浔'], [8000, -1, '阳'], [16000, 2, ''],
    ]);
    expect(figuraRollNotes(undefined)).toEqual([]);
  });

  it('labels piano keys as note names, JE jianpu degrees with octave dots, or Hz', () => {
    const refHz = 440 * 2 ** ((64 - 69) / 12); // st 0 = E4
    expect(figuraKeyLabel(0, { refHz, keyLabel: 'note' })).toEqual({ text: 'E4', dots: 0 });
    expect(figuraKeyLabel(5, { refHz, keyLabel: 'note' }).text).toBe('A4');
    expect(figuraKeyLabel(5, { refHz, keyLabel: 'hz' }).text).toBe('440');
    // 1 = E3: middle-octave 1 is E4, E5 is 1 with one dot above, D♯4 is 7 with one dot below
    expect(figuraKeyLabel(0, { refHz, tonicMidi: 52, keyLabel: 'jianpu' })).toEqual({ text: '1', dots: 0 });
    expect(figuraKeyLabel(12, { refHz, tonicMidi: 52, keyLabel: 'jianpu' })).toEqual({ text: '1', dots: 1 });
    expect(figuraKeyLabel(-1, { refHz, tonicMidi: 52, keyLabel: 'jianpu' })).toEqual({ text: '7', dots: -1 });
    expect(figuraKeyLabel(1, { refHz, tonicMidi: 52, keyLabel: 'jianpu' }).text).toBe('♯1');
    expect(figuraKeyLabel(0, { refHz, keyLabel: 'jianpu' }).text).toBe('');
  });

  it('falls back to project name then active clip title while hiding untitled or generic placeholders', () => {
    expect(figuraTitleFor({ name: '琵琶行' } as VcProject, '')).toBe('琵琶行');
    expect(figuraTitleFor({ name: '未命名工程' } as VcProject, '')).toBe('');
    expect(figuraTitleFor({ name: '未命名工程' } as VcProject, '', '琵琶行.wav')).toBe('琵琶行');
    expect(figuraTitleFor({ name: '未命名工程' } as VcProject, '', '琵琶行 · 洞箫伴奏 (2)')).toBe('琵琶行');
    expect(figuraTitleFor({ name: '未命名工程' } as VcProject, '', '主声部')).toBe('');
    expect(figuraTitleFor({ name: '未命名工程' } as VcProject, '', '[the north wind and the s')).toBe('');
    expect(figuraTitleFor({ name: '未命名工程' } as VcProject, ' 长恨歌 ', '琵琶行')).toBe('长恨歌');
  });

  it('persists lookTitle up to 24 characters for English and longer Chinese titles', () => {
    const longTitle = 'The North Wind & The Sun Extra';
    const project = {
      layer_order: ['bg'],
      layers: {
        bg: {
          id: 'bg',
          kind: 'background',
          z_index: 0,
          visible: true,
          keys: { cinema_fx: [{ t_smp: 0, frame: JSON.stringify({ look: 'figura', lookTitle: longTitle }) }] },
        },
      },
      tracks: {},
      track_order: [],
    } as unknown as VcProject;
    expect(readStageCinemaConfig(project).lookTitle).toBe(longTitle.slice(0, 24));
  });

  it('adapts speech poster header labels from explicit directives and rule recognition without leaking UntPhesoca onto non-Mandarin inputs', () => {
    expect(isMandarinStandardLabel('UntPhesoca · 宽式 · 朗读声形')).toBe(true);
    expect(isMandarinStandardLabel('UntPhesoca')).toBe(true);
    expect(isMandarinStandardLabel('北京官话 · 严式')).toBe(true);
    expect(isMandarinStandardLabel('吴语 · 苏州 · 朗读声形')).toBe(false);

    // 1. Pure Mandarin Hanzi keeps the Mandarin standard
    const mandarin = resolveSpeechLabelsFromContext({
      lyrics: '北风与太阳',
      mandarinSchemeLabel: 'UntPhesoca宽',
    });
    expect(mandarin.isMandarinStandardApplicable).toBe(true);
    expect(mandarin.bannerSubtitle).toBe('UntPhesoca · 宽式 · 朗读声形');

    // 2. Pure English omits UntPhesoca completely
    const english = resolveSpeechLabelsFromContext({
      lyrics: 'The north wind and the sun were disputing.',
      mandarinSchemeLabel: 'UntPhesoca宽',
    });
    expect(english.isMandarinStandardApplicable).toBe(false);
    expect(english.bannerSubtitle).toBe('英语 · 朗读声形');
    expect(english.bannerSubtitle).not.toContain('UntPhesoca');

    // 3. Bracketed IPA (like `[the north wind and the sun]` or `[pʰa˥ tʰa˧˥]`) resolves to IPA
    const bracketIpa = resolveSpeechLabelsFromContext({
      lyrics: '[the north wind and the sun]',
      mandarinSchemeLabel: 'UntPhesoca宽',
    });
    expect(bracketIpa.isMandarinStandardApplicable).toBe(false);
    expect(bracketIpa.bannerSubtitle).toBe('国际音标 · IPA');
    expect(bracketIpa.shortTitle).toBe('国际音标');

    const narrowIpa = resolveSpeechLabelsFromContext({
      lyrics: 'kʰɛ˥ ɕin˥ tɕjəʊ˦˩',
      mandarinSchemeLabel: 'UntPhesoca宽',
    });
    expect(narrowIpa.isMandarinStandardApplicable).toBe(false);
    expect(narrowIpa.bannerSubtitle).toBe('国际音标 · IPA');

    // 4. Explicit dialect / Cantonese / historical directives override Mandarin standard
    const yue = resolveSpeechLabelsFromContext({
      lyrics: '【粤语】北风同太阳',
      mandarinSchemeLabel: 'UntPhesoca宽',
    });
    expect(yue.isMandarinStandardApplicable).toBe(false);
    expect(yue.bannerSubtitle).toBe('粤语 · 朗读声形');

    const dialectGlobal = resolveSpeechLabelsFromContext({
      lyrics: '白日依山尽',
      selectedDialectName: '吴语 · 苏州（自定义）',
      mandarinSchemeLabel: 'UntPhesoca宽',
    });
    expect(dialectGlobal.isMandarinStandardApplicable).toBe(false);
    expect(dialectGlobal.bannerSubtitle).toBe('吴语 · 苏州 · 朗读声形');

    // 5. Explicit directive + multi-language mixing
    const mixed = resolveSpeechLabelsFromContext({
      lyrics: '你好 hello',
      mandarinSchemeLabel: 'UntPhesoca宽',
    });
    expect(mixed.isMandarinStandardApplicable).toBe(false);
    expect(mixed.bannerSubtitle).toBe('普通话 / 英语 · 朗读声形');
    expect(mixed.bannerSubtitle).not.toContain('UntPhesoca');

    // 6. Korean & Japanese rule detection
    const korean = resolveSpeechLabelsFromContext({
      lyrics: '안녕하세요',
      mandarinSchemeLabel: 'UntPhesoca宽',
    });
    expect(korean.bannerSubtitle).toBe('韩语 · 朗读声形');

    const japanese = resolveSpeechLabelsFromContext({
      lyrics: 'こんにちは世界',
      mandarinSchemeLabel: 'UntPhesoca宽',
    });
    expect(japanese.bannerSubtitle).toBe('日语 · 朗读声形');
  });

  it('auto-corrects legacy stage clips that mistakenly stored UntPhesoca metadata on IPA/English clips', () => {
    const ipaClip: Clip = {
      ...speechPhrase(),
      source: {
        lyrics: '[the north wind and the sun]',
        lang: 'mixed',
        transcription: 'UntPhesoca宽',
      },
      syllable_order: ['s1', 's2'],
      syllables: {
        s1: { ...speechPhrase().syllables.s1, text: '[making]', tone_levels: undefined },
        s2: { ...speechPhrase().syllables.s2, text: '[the]', tone_levels: undefined },
      },
    };
    const resolved = resolveStageSpeechDisplay(ipaClip, {
      speechMeta: {
        title: 'UntPhesoca',
        subtitle: 'UntPhesoca · 宽式 · 朗读声形',
      },
    });
    expect(resolved.bannerSubtitle).toBe('国际音标 · IPA');
    expect(resolved.shortTitle).toBe('国际音标');
    expect(resolved.bannerSubtitle).not.toContain('UntPhesoca');

    // Explicit custom dialect speechMeta is preserved verbatim
    const dialectResolved = resolveStageSpeechDisplay(speechPhrase(), {
      speechMeta: {
        title: '中山粤语',
        subtitle: '中山粤语 · 朗读声形',
      },
    });
    expect(dialectResolved.bannerSubtitle).toBe('中山粤语 · 朗读声形');
    expect(dialectResolved.shortTitle).toBe('中山粤语');
  });

  it('merges contiguous bracketed IPA words under one bracket pair in bottom sentences while preserving top syllable text', () => {
    const makeSyl = (id: string, text: string, start: number, end: number) => ({
      ...speechPhrase().syllables.s1,
      id,
      text,
      start_smp: start,
      end_smp: end,
      tone_levels: undefined,
    });
    const sylList = [
      makeSyl('s1', '[This]', 0, 10000),
      makeSyl('s2', '[is]', 10000, 20000),
      makeSyl('s3', '[a]', 20000, 28000),
      makeSyl('s4', '[simple]', 28000, 44000),
      makeSyl('s5', '[example]', 44000, 62000),
      // 373 ms clause pause after comma
      makeSyl('s6', '[it]', 79904, 89000),
      makeSyl('s7', '[is]', 89000, 98000),
      makeSyl('s8', '[so]', 98000, 108000),
      makeSyl('s9', '[easy]', 108000, 124000),
    ];
    const ipaClip: Clip = {
      ...speechPhrase(),
      source: { lyrics: '[This is a simple example, it is so easy]' },
      syllable_order: sylList.map(s => s.id),
      syllables: Object.fromEntries(sylList.map(s => [s.id, s])),
    };

    const units = buildSpeechSentenceUnits(ipaClip, sylList);
    // Original syllable texts (used by top pitch roll & spotlight card) remain bracketed
    expect(sylList[0].text).toBe('[This]');
    expect(sylList[8].text).toBe('[easy]');

    // Wide line keeps the full sentence under a single `[...]` pair with natural spaces and no `][`
    const single = segmentSpeechSentenceUnits(units, 900);
    expect(single).toHaveLength(1);
    expect(formatSentenceSegmentText(single[0])).toBe('[This is a simple example, it is so easy]');
    expect(formatSentenceSegmentText(single[0])).not.toContain('][');

    // Narrower line splits automatically by length, preferring the comma + 373 ms pause boundary
    const split = segmentSpeechSentenceUnits(units, 560);
    expect(split).toHaveLength(2);
    expect(split.map(formatSentenceSegmentText)).toEqual([
      '[This is a simple example],',
      '[it is so easy]',
    ]);
  });

  it('auto-segments long IPA, mixed Chinese+IPA, bare IPA, and Chinese sentences cleanly by length', () => {
    const makeSyl = (id: string, text: string, start: number, end: number) => ({
      ...speechPhrase().syllables.s1,
      id,
      text,
      start_smp: start,
      end_smp: end,
      tone_levels: undefined,
    });

    // 1. Mixed Chinese + bracketed IPA only groups contiguous IPA tokens
    const mixedSyls = [
      makeSyl('m1', '你', 0, 8000),
      makeSyl('m2', '好', 8000, 16000),
      makeSyl('m3', '[pʰa˥]', 16000, 26000),
      makeSyl('m4', '[tʰa˧˥]', 26000, 36000),
      makeSyl('m5', '世', 52000, 60000),
      makeSyl('m6', '界', 60000, 68000),
    ];
    const mixedClip: Clip = {
      ...speechPhrase(),
      source: { lyrics: '你好 [pʰa˥ tʰa˧˥]，世界' },
      syllable_order: mixedSyls.map(s => s.id),
      syllables: Object.fromEntries(mixedSyls.map(s => [s.id, s])),
    };
    const mixedUnits = buildSpeechSentenceUnits(mixedClip, mixedSyls);
    expect(formatSentenceSegmentText(mixedUnits)).toBe('你好 [pʰa˥ tʰa˧˥]，世界');

    // 2. Bare IPA without brackets stays unbracketed with word spacing
    const bareSyls = [
      makeSyl('b1', 'kʰɛ˥', 0, 10000),
      makeSyl('b2', 'ɕin˥', 10000, 20000),
      makeSyl('b3', 'tɕjəʊ˦˩', 20000, 32000),
    ];
    const bareClip: Clip = {
      ...speechPhrase(),
      source: { lyrics: 'kʰɛ˥ ɕin˥ tɕjəʊ˦˩' },
      syllable_order: bareSyls.map(s => s.id),
      syllables: Object.fromEntries(bareSyls.map(s => [s.id, s])),
    };
    expect(formatSentenceSegmentText(buildSpeechSentenceUnits(bareClip, bareSyls))).toBe('kʰɛ˥ ɕin˥ tɕjəʊ˦˩');

    // 3. Long unpunctuated IPA sentence splits into balanced multi-word segments without orphan tail
    const longWords = [
      '[ðə]', '[nɔːθ]', '[wɪnd]', '[ænd]', '[ðə]', '[sʌn]', '[wɜː]', '[dɪˈspjuːtɪŋ]',
      '[wɪtʃ]', '[wɒz]', '[ðə]', '[ˈstrɒŋɡə]', '[wɛn]', '[ə]', '[ˈtrævlə]', '[keɪm]',
    ];
    const longSyls = longWords.map((w, i) => makeSyl(`l${i}`, w, i * 10000, (i + 1) * 10000));
    const longClip: Clip = {
      ...speechPhrase(),
      source: { lyrics: `[${longWords.map(w => w.slice(1, -1)).join(' ')}]` },
      syllable_order: longSyls.map(s => s.id),
      syllables: Object.fromEntries(longSyls.map(s => [s.id, s])),
    };
    const longSegs = segmentSpeechSentenceUnits(buildSpeechSentenceUnits(longClip, longSyls), 760);
    expect(longSegs.length).toBeGreaterThanOrEqual(2);
    for (const seg of longSegs) {
      expect(seg.length).toBeGreaterThanOrEqual(2);
      const rendered = formatSentenceSegmentText(seg);
      expect(rendered.startsWith('[')).toBe(true);
      expect(rendered.endsWith(']')).toBe(true);
      expect(rendered).not.toContain('][');
    }

    // 4. Long Chinese poem prefers punctuation boundary when wrapping
    const poemChars = [...'路漫漫其修远兮吾将上下而求索'];
    const poemSyls = poemChars.map((ch, i) => makeSyl(`p${i}`, ch, i * 10000, (i + 1) * 10000));
    const poemClip: Clip = {
      ...speechPhrase(),
      source: { lyrics: '路漫漫其修远兮，吾将上下而求索。' },
      syllable_order: poemSyls.map(s => s.id),
      syllables: Object.fromEntries(poemSyls.map(s => [s.id, s])),
    };
    const poemSegs = segmentSpeechSentenceUnits(buildSpeechSentenceUnits(poemClip, poemSyls), 360);
    expect(poemSegs.map(formatSentenceSegmentText)).toEqual([
      '路漫漫其修远兮，',
      '吾将上下而求索。',
    ]);
  });
});
