import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BASE_PRESSURE_PA,
  DYNAMIC_STEP_PA,
  SAMPLE_RATE_HZ,
  msToSamples,
  parseScoreNotation,
} from '@vocalcut/core';
import { reviewText } from '@vocalcut/g2p';
import { ARRANGER_EXAMPLES, DEFAULT_ARRANGER_EXAMPLE, pipaXingExample } from '../src/components/studio/arranger-examples';
import { applyMandarinReadingOverrides, type LyricRow } from '../src/components/studio/arranger-edit';
import { compileArrangement } from '../src/components/studio/arranger-compile';
import { parseScoreToEvents } from '../src/components/studio/arranger-notation-sync';
import { arrangementInstrumentCues } from '../src/components/studio/arranger-audio';
import { fitMelody, gridBeat, instrumentPrograms, readMidiParts } from '../src/components/studio/midi-score';

function makeVocalRows(lyrics: string): LyricRow[] {
  const readings = reviewText(lyrics, 'UntPhesoca宽', new Map(), new Map());
  const rows: LyricRow[] = readings.map((r, i) => ({
    id: `row_${i}`,
    char: r.word,
    ipa: r.ipa,
    choices: r.choices,
    score: '',
    restBefore: 0,
    language: r.language,
    phraseEnd: r.phraseEnd,
  }));
  return applyMandarinReadingOverrides(rows, pipaXingExample.readingOverrides, 'UntPhesoca宽');
}

describe('Built-in《琵琶行》multi-track arrangement example', () => {
  it('is the default arranger example with E3, default-female, dampingRate 60, and exact 1:1 lyric alignment', () => {
    expect(DEFAULT_ARRANGER_EXAMPLE.id).toBe('pipa-xing');
    expect(ARRANGER_EXAMPLES[0]?.id).toBe('pipa-xing');
    expect(pipaXingExample.tonic).toBe('E3');
    expect(pipaXingExample.speakerReferenceId).toBe('default-female');
    expect(pipaXingExample.dampingRate).toBe(60);
    expect(pipaXingExample.vocalGain).toBe(2);

    const rows = makeVocalRows(pipaXingExample.lyrics);
    expect(rows.length).toBe(609);
    expect(rows.slice(-7).map((r) => r.char).join('')).toBe('江州司马青衫湿');
    expect(rows.every((r) => Boolean(r.ipa.trim()))).toBe(true);

    const parsedVocal = parseScoreNotation(
      pipaXingExample.score,
      pipaXingExample.tonic,
      pipaXingExample.bpm,
      true,
      rows.length,
      { notation: pipaXingExample.notation, maxSeconds: 900 },
    );
    expect(parsedVocal.ok).toBe(true);
    if (!parsedVocal.ok) return;
    expect(parsedVocal.syllableCount).toBe(rows.length);
    expect(parsedVocal.totalBeats).toBeCloseTo(115 * 4, 5);

    // Every accompaniment track must match the exact 115-bar (460-beat) structure
    expect(pipaXingExample.accompaniments).toHaveLength(2);
    const [xiaoSpec, pipaSpec] = pipaXingExample.accompaniments!;
    expect(xiaoSpec.instrument).toBe('xiao');
    expect(pipaSpec.instrument).toBe('pipa');
    expect(pipaSpec.tremoloMinBeats).toBeGreaterThanOrEqual(1.5);
    expect(pipaSpec.regions).toBeUndefined();

    for (const acc of pipaXingExample.accompaniments!) {
      const bars = acc.score
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
      expect(bars.length, `${acc.name} bar count`).toBe(115);
      bars.forEach((bar, idx) => {
        const barRes = parseScoreNotation(bar, pipaXingExample.tonic, pipaXingExample.bpm, false, undefined, {
          notation: pipaXingExample.notation,
          instrumental: true,
          midiRange: [21, 108],
          maxSeconds: 900,
        });
        expect(barRes.ok, `${acc.name} bar ${idx + 1}: ${bar}`).toBe(true);
        if (barRes.ok) {
          expect(barRes.totalBeats, `${acc.name} bar ${idx + 1} beats`).toBeCloseTo(4, 5);
        }
      });
    }
  });

  it('applies authentic Tang-poetry polyphonic Mandarin reading overrides accurately', () => {
    const rows = makeVocalRows(pipaXingExample.lyrics);
    const checks: Array<[number, string, string]> = [
      [60, '弹', 'tʰan˧˥'],
      [81, '重', 'tʂʰʊŋ˧˥'],
      [132, '弹', 'tʰan˧˥'],
      [144, '抹', 'mo˨˩˦'],
      [150, '裳', 'tʂʰɑŋ˧˥'],
      [163, '切', 'tɕʰjɛ˥˩'],
      [177, '弹', 'tʰan˧˥'],
      [196, '咽', 'jɛ˥˩'],
      [271, '悄', 'tɕʰjɑʊ˨˩˦'],
      [287, '少', 'ʂɑʊ˥˩'],
      [335, '朝', 'tʂɑʊ˥'],
      [395, '少', 'ʂɑʊ˥˩'],
      [404, '干', 'kan˥'],
      [419, '重', 'tʂʰʊŋ˧˥'],
      [456, '乐', 'ɥɛ˥˩'],
      [495, '朝', 'tʂɑʊ˥'],
      [513, '呕', 'oʊ˥'],
      [514, '哑', 'ja˥'],
      [515, '嘲', 'tʂɑʊ˥'],
      [530, '乐', 'ɥɛ˥˩'],
      [538, '弹', 'tʰan˧˥'],
      [541, '为', 'weɪ˥˩'],
      [577, '重', 'tʂʰʊŋ˧˥'],
    ];
    for (const [idx, ch, expectedIpa] of checks) {
      expect(rows[idx]?.char, `char at ${idx}`).toBe(ch);
      expect(rows[idx]?.ipa, `IPA for ${ch}@${idx}`).toBe(expectedIpa);
    }
  });

  it('preserves breathing gaps (>= 95 ms) between sentences, plays xiao & pipa simultaneously with vocals, and fits export budget', () => {
    const leadingSmp = msToSamples(105);
    const rows = makeVocalRows(pipaXingExample.lyrics);
    const vocalParsed = parseScoreToEvents(
      pipaXingExample.score,
      rows,
      pipaXingExample.tonic,
      pipaXingExample.bpm,
      pipaXingExample.notation,
      leadingSmp,
    );
    expect(vocalParsed.ok).toBe(true);
    if (!vocalParsed.ok) return;

    const beatMap = vocalParsed.beatMap!;
    expect(beatMap.length).toBeGreaterThan(100);

    // Count distinct phrase breath breaks >= 95 ms between consecutive vocal syllables
    const rowEndById = new Map<string, { startSmp: number; endSmp: number }>();
    for (const ev of vocalParsed.events) {
      if (!ev.lyricId) continue;
      const cur = rowEndById.get(ev.lyricId);
      if (!cur) rowEndById.set(ev.lyricId, { startSmp: ev.startSmp, endSmp: ev.endSmp });
      else {
        cur.startSmp = Math.min(cur.startSmp, ev.startSmp);
        cur.endSmp = Math.max(cur.endSmp, ev.endSmp);
      }
    }
    let breathGaps = 0;
    const minBreathSmp = msToSamples(95);
    for (let i = 0; i < rows.length - 1; i++) {
      const a = rowEndById.get(rows[i].id)!;
      const b = rowEndById.get(rows[i + 1].id)!;
      if (b.startSmp - a.endSmp >= minBreathSmp) breathGaps++;
    }
    expect(breathGaps).toBeGreaterThanOrEqual(55);

    // Bars 86, 87, 90, 91, 94, 95 rapid recitative phrase-end syllables must hold their full printed 0.5-beat duration
    const spbRecit = (SAMPLE_RATE_HZ * 60) / pipaXingExample.bpm;
    const halfBeatAnchors: Array<[number, string]> = [
      [428, '人'], // Bar 86: 沦落人（6̣//~6̣// 切分半拍）
      [435, '识'], // Bar 87: 识（1/ 完整半拍）
      [442, '京'], // Bar 87: 辞帝京（7̣/ 完整半拍）
      [470, '湿'], // Bar 90: 地低湿（6̣//~6̣// 切分半拍）
      [477, '生'], // Bar 91: 生（1/ 完整半拍）
      [484, '物'], // Bar 91: 闻何物（7̣/ 完整半拍）
      [512, '笛'], // Bar 94: 与村笛（3//~3// 切分半拍）
      [519, '听'], // Bar 95: 听（4/ 完整半拍）
      [526, '语'], // Bar 95: 琵琶语（4/ 完整半拍）
    ];
    for (const [idx, ch] of halfBeatAnchors) {
      expect(rows[idx]?.char, `half-beat char at ${idx}`).toBe(ch);
      const span = rowEndById.get(rows[idx].id)!;
      expect((span.endSmp - span.startSmp) / spbRecit, `${ch}@${idx} duration beats`).toBeCloseTo(0.5, 2);
    }

    // Compile full vocal track via compileArrangement without errors
    const rowIdxById = new Map(rows.map((r, idx) => [r.id, idx]));
    const vocalNotes = vocalParsed.events.map((ev) => ({
      rowIdx: rowIdxById.get(ev.lyricId!)!,
      hz: 440 * (2 ** ((ev.midi - 69) / 12)),
      startSmp: ev.startSmp,
      endSmp: ev.endSmp,
      dynamic: 0,
      pressurePa: DEFAULT_BASE_PRESSURE_PA + 0 * DYNAMIC_STEP_PA,
    }));
    const endSmp = Math.max(...vocalNotes.map((n) => n.endSmp));
    const compiled = compileArrangement(
      {
        ok: true,
        issueMsg: '',
        notes: vocalNotes,
        endSmp,
        voice: { rows, lyricsText: pipaXingExample.lyrics, fullScoreStr: pipaXingExample.score },
      },
      {
        clipId: 'test_pipa_xing',
        speakerId: 'voice_lead',
        speaker: 'JD2',
        bpm: pipaXingExample.bpm,
        tonic: pipaXingExample.tonic,
        notation: pipaXingExample.notation,
        referenceHz: 165,
        leadEnabled: true,
        leadMs: 75,
        biasMs: 0,
        dampingRate: 28,
        vibrato: true,
      },
    );
    expect(compiled.issue).toBeUndefined();
    expect(compiled.clip?.syllable_order.length).toBe(rows.length);

    // Parse xiao & pipa tracks on the shared beatMap and verify simultaneous BGM overlap with vocals + pipa-tremolo cues
    const [xiaoSpec, pipaSpec] = pipaXingExample.accompaniments!;
    const xiaoParsed = parseScoreToEvents(xiaoSpec.score, [], pipaXingExample.tonic, pipaXingExample.bpm, pipaXingExample.notation, leadingSmp, {
      instrumental: true,
      beatMap,
    });
    const pipaParsed = parseScoreToEvents(pipaSpec.score, [], pipaXingExample.tonic, pipaXingExample.bpm, pipaXingExample.notation, leadingSmp, {
      instrumental: true,
      beatMap,
    });
    expect(xiaoParsed.ok).toBe(true);
    expect(pipaParsed.ok).toBe(true);
    if (!xiaoParsed.ok || !pipaParsed.ok) return;

    // Verify all 13 audited low-octave dots (3̣ = G#3 MIDI 56, 2̣ = F#3 MIDI 54 at 1 = E3)
    const midiByRowIdx = new Map<number, number>();
    const rowIdxByIdCheck = new Map(rows.map((r, idx) => [r.id, idx]));
    for (const ev of vocalParsed.events) {
      const idx = ev.lyricId ? rowIdxByIdCheck.get(ev.lyricId) : undefined;
      if (idx !== undefined && !midiByRowIdx.has(idx)) midiByRowIdx.set(idx, ev.midi);
    }
    const lowOctaveChecks: Array<[number, string, number]> = [
      [5, '送', 56],   // Bar 1: 夜送客 3̣
      [12, '瑟', 56],  // Bar 1: 秋瑟瑟 3̣
      [19, '在', 54],  // Bar 2: 客在船 2̣
      [26, '管', 56],  // Bar 3: 无管弦 3̣
      [33, '将', 56],  // Bar 3: 惨将别 3̣
      [413, '叹', 56], // Bar 85: 已叹息 3̣
      [420, '唧', 56], // Bar 85: 重唧唧 3̣
      [427, '落', 56], // Bar 86: 沦落人 3̣
      [441, '帝', 56], // Bar 87: 辞帝京 3̣
      [455, '音', 56], // Bar 89: 无音乐 3̣
      [462, '竹', 56], // Bar 89: 丝竹声 3̣
      [469, '低', 56], // Bar 90: 地低湿 3̣
      [483, '何', 56], // Bar 91: 闻何物 3̣
    ];
    for (const [idx, ch, expectedMidi] of lowOctaveChecks) {
      expect(rows[idx]?.char, `low-octave char at ${idx}`).toBe(ch);
      expect(midiByRowIdx.get(idx), `low-octave MIDI for ${ch}@${idx}`).toBe(expectedMidi);
    }

    // Verify xiao plays simultaneously underneath vocals and stays in its warm register (<= G#5 / MIDI 80)
    const xiaoOverlappingVocal = xiaoParsed.events.filter((x) =>
      vocalParsed.events.some((v) => v.startSmp < x.endSmp && x.startSmp < v.endSmp),
    );
    expect(xiaoOverlappingVocal.length).toBeGreaterThan(200);
    expect(Math.max(...xiaoParsed.events.map((n) => n.midi))).toBeLessThanOrEqual(80);

    // Verify per-note pipa 轮指 applies strictly to long sustained notes (>= tremoloMinBeats), never to short notes
    const minBeats = pipaSpec.tremoloMinBeats!;
    const pipaNoteItems = pipaParsed.events.map((n, idx) => {
      const durBeats = gridBeat(n.endSmp, beatMap) - gridBeat(n.startSmp, beatMap);
      return {
        startSmp: n.startSmp,
        endSmp: n.endSmp,
        hz: 440 * (2 ** ((n.midi - 69) / 12)),
        dynamic: 0,
        noteIndex: idx,
        velocity: n.velocity,
        instrumental: true,
        tremolo: durBeats >= minBeats - 1e-3 ? true : undefined,
        durBeats,
      };
    });
    expect(pipaNoteItems.every((n) => (n.durBeats >= minBeats - 1e-3) === Boolean(n.tremolo))).toBe(true);
    expect(pipaNoteItems.filter((n) => n.tremolo && n.durBeats < 1.75)).toHaveLength(0);

    const maxEndSmp = Math.max(
      endSmp,
      ...xiaoParsed.events.map((n) => n.endSmp),
      ...pipaParsed.events.map((n) => n.endSmp),
    );
    const pipaCues = arrangementInstrumentCues(
      pipaNoteItems,
      { startSmp: 0, endSmp: maxEndSmp },
      'pipa',
      [],
      false,
    );
    expect(pipaCues.every((c) => c.instrument === 'pipa')).toBe(true);
    expect(pipaCues.some((c) => !c.tremolo)).toBe(true);
    expect(pipaCues.filter((c) => c.tremolo).length).toBeGreaterThanOrEqual(24);
    expect(pipaCues.filter((c) => c.tremolo).every((c) => c.duration >= 1.1)).toBe(true);

    // Verify 3-track offline export fits strictly within StudioArrangerView's 850 MB memory budget
    const exportSamples = maxEndSmp + Math.ceil(1.35 * SAMPLE_RATE_HZ);
    expect(exportSamples * 8 * (3 + 4)).toBeLessThanOrEqual(850_000_000);
  });

  it('round-trips public/examples/琵琶行.mid with 3 tracks (vocal + xiao + pipa) and exact section downbeats', () => {
    const midiPath = resolve(process.cwd(), 'public/examples/琵琶行.mid');
    expect(existsSync(midiPath)).toBe(true);
    const midiResult = readMidiParts(new Uint8Array(readFileSync(midiPath)));
    expect(midiResult.parts).toHaveLength(3);
    expect(midiResult.bpm).toBeCloseTo(pipaXingExample.bpm, 1);

    const melody = midiResult.parts.find((p) => p.lyrics?.length);
    expect(melody).toBeDefined();
    const extra = midiResult.parts.filter((p) => p !== melody);
    expect(extra.map((p) => p.program)).toEqual([instrumentPrograms.xiao, instrumentPrograms.pipa]);
    expect(extra.map((p) => p.instrument)).toEqual(['xiao', 'pipa']);

    const rows = makeVocalRows(pipaXingExample.lyrics);
    const fitted = fitMelody(rows, melody!.notes, melody!.lyrics);
    expect(fitted.length).toBe(melody!.notes.length);

    // Check key musical landmarks match printed measure downbeats exactly
    const spb = (SAMPLE_RATE_HZ * 60) / pipaXingExample.bpm;
    const landmarks: Array<[string, number]> = [
      ['浔', 0],
      ['移', 40],
      ['转', 56],
      ['低', 72],
      ['大', 88],
      ['间', 120],
      ['别', 136],
      ['五', 232],
      ['门', 264],
      ['去', 292],
      ['去', 296],
      ['我', 336],
      ['春', 368],
      ['莫', 384],
      ['座', 432],
    ];
    for (const [expectedChar, expectedBeat] of landmarks) {
      const hit = melody!.lyrics!.find((l) => Math.abs(l.sample / spb - expectedBeat) < 0.02);
      expect(hit?.text, `landmark beat ${expectedBeat}`).toBe(expectedChar);
    }
  });
});
