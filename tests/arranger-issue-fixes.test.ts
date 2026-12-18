import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BPM_LIMIT, parseScoreNotation } from '@vocalcut/core';
import { parseCmu, reviewText } from '@vocalcut/g2p';
import { findOverlappingNoteIds, resolveOnsetWinsOverlaps, type EventNote } from '../src/components/studio/midi-score';
import { moveArrangerPitchPins } from '../src/components/studio/arranger-pitch';

const cmuDict = parseCmu(
  fs.readFileSync(path.resolve(process.cwd(), 'public/vocal-tract/assets/cmudict.dict'), 'utf8'),
);

function makeNote(id: string, midi: number, startSmp: number, endSmp: number, lyricId?: string): EventNote {
  return { id, midi, startSmp, endSmp, velocity: 86, lyricId };
}

describe('issue #3 arranger & G2P fixes', () => {
  it('unifies BPM_LIMIT to 20..300 and enforces it in parseScoreNotation', () => {
    expect(BPM_LIMIT).toEqual({ min: 20, max: 300, unit: 'BPM' });
    const atMin = parseScoreNotation('1', 'C3', 20, false);
    expect('ok' in atMin ? atMin.ok : true).toBe(true);
    const atMax = parseScoreNotation('1', 'C3', 300, false);
    expect('ok' in atMax ? atMax.ok : true).toBe(true);
    const belowMin = parseScoreNotation('1', 'C3', 19, false);
    expect('ok' in belowMin && belowMin.ok).toBe(false);
    const aboveMax = parseScoreNotation('1', 'C3', 301, false);
    expect('ok' in aboveMax && aboveMax.ok).toBe(false);
  });

  it('parses lowercase "ba" as a single syllable while keeping uppercase "BA" as acronym', () => {
    const stubStd = 'Standard Chinese (Beijing)' as const;
    const zhRows = reviewText('ba', stubStd, cmuDict, new Map(), undefined, { primaryLang: 'zh', singing: true });
    expect(zhRows).toHaveLength(1);
    expect(zhRows[0].word).toBe('ba');
    expect(zhRows[0].ipa).toBe('ˈbɑ');

    const enRows = reviewText('ba', stubStd, cmuDict, new Map(), undefined, { primaryLang: 'en', singing: true });
    expect(enRows).toHaveLength(1);
    expect(enRows[0].word).toBe('ba');
    expect(enRows[0].ipa).toBe('ˈbɑ');

    const acronymRows = reviewText('BA', stubStd, cmuDict, new Map(), undefined, { primaryLang: 'en', singing: true });
    expect(acronymRows).toHaveLength(2);
    expect(acronymRows[0].ipa).toBe('ˌbi');
    expect(acronymRows[1].ipa).toBe('ˈeɪ');

    const possRows = reviewText("ba's", stubStd, cmuDict, new Map(), undefined, { primaryLang: 'en', singing: true });
    expect(possRows).toHaveLength(1);
    expect(possRows[0].ipa).toBe('ˈbɑz');
  });

  it('shifts and transposes overlapping pitchPins alongside moveRange without losing unmoved segments', () => {
    const pins = [
      {
        id: 'pin-1',
        start_smp: 0,
        end_smp: 10000,
        transition_ms: 0,
        exit_fit_ms: 0,
        points: [
          { t_smp: 0, f0_hz: 220 },
          { t_smp: 5000, f0_hz: 220 },
          { t_smp: 9999, f0_hz: 220 },
        ],
      },
    ];
    const moved = moveArrangerPitchPins(pins, [{ startSmp: 4000, endSmp: 8000 }], 2000, 12);
    expect(moved).not.toBeNull();
    expect(moved!).toHaveLength(3);
    const shifted = moved!.find((p) => p.start_smp === 6000);
    expect(shifted?.end_smp).toBe(10000);
    expect(shifted?.points.every((pt) => Math.abs(pt.f0_hz - 440) < 0.01)).toBe(true);
    const head = moved!.find((p) => p.start_smp === 0);
    expect(head?.end_smp).toBe(4000);
    expect(head?.points.every((pt) => Math.abs(pt.f0_hz - 220) < 0.01)).toBe(true);
    const tail = moved!.find((p) => p.start_smp === 8000);
    expect(tail?.end_smp).toBe(10000);
    expect(tail?.points.every((pt) => Math.abs(pt.f0_hz - 220) < 0.01)).toBe(true);
  });

  it('detects and trims overlapping instrument notes per MIDI lane with onset-wins rule', () => {
    const notes = [
      makeNote('a', 60, 0, 10000),
      makeNote('b', 60, 6000, 14000),
      makeNote('c', 64, 2000, 9000),
    ];
    expect([...findOverlappingNoteIds(notes, false)].sort()).toEqual(['a', 'b']);

    const resolved = resolveOnsetWinsOverlaps(notes, false, new Set(['b']));
    expect(resolved.trimmedCount).toBe(1);
    expect(resolved.notes.find((n) => n.id === 'a')?.endSmp).toBe(6000);
    expect(resolved.notes.find((n) => n.id === 'b')?.startSmp).toBe(6000);
    expect(findOverlappingNoteIds(resolved.notes, false).size).toBe(0);
  });

  it('handles nested and triple overlaps on vocal tracks without silently deleting same-start notes', () => {
    const notes = [
      makeNote('a', 60, 0, 10000, 'l1'),
      makeNote('b', 62, 0, 6000, 'l2'),
      makeNote('c', 64, 3000, 9000, 'l3'),
    ];
    expect([...findOverlappingNoteIds(notes, true)].sort()).toEqual(['a', 'b', 'c']);

    const resolved = resolveOnsetWinsOverlaps(notes, true);
    expect(resolved.notes.find((n) => n.id === 'a')?.endSmp).toBe(3000);
    expect(resolved.notes.find((n) => n.id === 'b')?.endSmp).toBe(3000);
    expect(resolved.notes.find((n) => n.id === 'c')?.startSmp).toBe(3000);
    expect(resolved.remainingSameStart).toBeGreaterThanOrEqual(1);
    expect(resolved.notes).toHaveLength(3);
  });
});
