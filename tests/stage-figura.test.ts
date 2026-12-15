import { describe, expect, it } from 'vitest';
import type { Clip, VcProject } from '@vocalcut/core';
import { figuraKeyLabel, figuraRollNotes, figuraTitleFor } from '../src/components/studio/stage-figura';
import { hasSpokenSyllables, resolveFiguraStageMode } from '../src/components/studio/stage-figura-speech';
import { DEFAULT_STAGE_CINEMA, STAGE_LOOK_OPTIONS, readStageCinemaConfig } from '../src/components/studio/stage-fx';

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
    expect(figuraTitleFor({ name: '未命名工程' } as VcProject, ' 长恨歌 ', '琵琶行')).toBe('长恨歌');
  });
});
