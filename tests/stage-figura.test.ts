import { describe, expect, it } from 'vitest';
import type { Clip, VcProject } from '@vocalcut/core';
import { figuraKeyLabel, figuraRollNotes, figuraTitleFor } from '../src/components/studio/stage-figura';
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

describe('Figura stage look', () => {
  it('is the default stage look and listed first', () => {
    expect(DEFAULT_STAGE_CINEMA.look).toBe('figura');
    expect(STAGE_LOOK_OPTIONS[0].value).toBe('figura');
    expect(DEFAULT_STAGE_CINEMA.pianoRoll).toBe(true);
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
    expect(cfg.pianoRoll).toBe(true);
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
