import { describe, expect, it } from 'vitest';
import { msToSamples } from '@vocalcut/core';
import { compileArrangement, type ArrangementRoll } from '@/components/studio/arranger-compile';
import type { LyricRow } from '@/components/studio/arranger-edit';
import { collectMissingIpaSummary } from '@/components/studio/arranger-missing-ipa';
import {
  analyzeSyllableStructure,
  planPhonemeBatchTransform,
  planRestoreExperimentIpa,
  splitIpaEnvelope,
  validateReplacementIpaInput,
  type CompiledSyllableTimingHint,
} from '@/components/studio/arranger-phoneme-batch';

function makeRow(id: string, char: string, ipa: string, extra: Partial<LyricRow> = {}): LyricRow {
  return {
    id,
    char,
    ipa,
    choices: ipa ? [ipa] : [],
    score: '[1]/',
    restBefore: 0,
    ...extra,
  };
}

function makeRoll(rows: LyricRow[], beatMs = 400): ArrangementRoll {
  const beatSmp = msToSamples(beatMs);
  const notes = rows.map((row, idx) => ({
    rowIdx: idx,
    startSmp: idx * beatSmp,
    endSmp: (idx + 1) * beatSmp,
    hz: 261.63,
    midi: 60,
    dynamic: 0,
    pressurePa: 800,
    portamento: false,
  }));
  return {
    ok: true,
    issueMsg: '',
    voice: {
      rows,
      lyricsText: rows.map((r) => r.char).join(''),
      fullScoreStr: rows.map(() => '[1]/').join(' '),
    },
    notes,
    endSmp: rows.length * beatSmp,
  };
}

describe('Arranger phoneme batch shortcuts (onset & syllable internal experiments)', () => {
  it('preserves full suprasegmental envelopes (stress, step, Chao tones, sandhi, liaison)', () => {
    const cases = [
      { raw: 'ˈstɹ̠ʷit', leading: 'ˈ', body: 'stɹ̠ʷit', trailing: '' },
      { raw: 'mi˧˧(˦˥˦꜓꜓)', leading: '', body: 'mi', trailing: '˧˧(˦˥˦꜓꜓)' },
      { raw: 'ɓᴀk̚˥꜔', leading: '', body: 'ɓᴀk̚', trailing: '˥꜔' },
      { raw: 'a̠ɪ̯˥˩‿', leading: '', body: 'a̠ɪ̯', trailing: '˥˩‿' },
    ];
    for (const c of cases) {
      expect(splitIpaEnvelope(c.raw)).toEqual({
        leading: c.leading,
        body: c.body,
        trailing: c.trailing,
      });
    }

    const rows = [
      makeRow('r1', 'street', 'ˈstɹ̠ʷit'),
      makeRow('r2', '米', 'mi˧˧(˦˥˦꜓꜓)'),
      makeRow('r3', '百', 'ɓᴀk̚˥꜔'),
      makeRow('r4', '爱', 'a̠ɪ̯˥˩‿'),
    ];
    const rep = planPhonemeBatchTransform(rows, { kind: 'replace_syllable', replacementIpa: 'a' });
    expect(rep.ok).toBe(true);
    if (!rep.ok) return;
    expect(rep.patches.get('r1')?.ipa).toBe('ˈa');
    expect(rep.patches.get('r2')?.ipa).toBe('a˧˧(˦˥˦꜓꜓)');
    expect(rep.patches.get('r3')?.ipa).toBe('a˥꜔');
    expect(rep.patches.get('r4')?.ipa).toBe('a˥˩‿');
  });

  it('keeps affricates atomic on delete_onset and replace_onset', () => {
    const rows = [
      makeRow('r1', '青', 'tɕʰiŋ˥'),
      makeRow('r2', '家', 'd̥͡ʑ̥jä˥'),
      makeRow('r3', '春', 'tʂʰwən˥'),
      makeRow('r4', '吃', 't͡ʃʰi'),
      makeRow('r5', '翻', 'pfan'),
    ];
    const del = planPhonemeBatchTransform(rows, {
      kind: 'delete_onset',
      boundary: 'consonant_only',
      timingMode: 'fill_note',
    });
    expect(del.ok).toBe(true);
    if (!del.ok) return;
    expect(del.patches.get('r1')?.ipa).toBe('iŋ˥');
    expect(del.patches.get('r2')?.ipa).toBe('jä˥');
    expect(del.patches.get('r3')?.ipa).toBe('wən˥');
    expect(del.patches.get('r4')?.ipa).toBe('i');
    expect(del.patches.get('r5')?.ipa).toBe('an');

    const rep = planPhonemeBatchTransform(rows, {
      kind: 'replace_onset',
      replacementIpa: 'l',
      boundary: 'consonant_only',
      includeZeroOnset: true,
    });
    expect(rep.ok).toBe(true);
    if (!rep.ok) return;
    expect(rep.patches.get('r1')?.ipa).toBe('liŋ˥');
    expect(rep.patches.get('r2')?.ipa).toBe('ljä˥');
    expect(rep.patches.get('r3')?.ipa).toBe('lwən˥');
  });

  it('distinguishes consonant_only (preserves medials) vs all_pre_nucleus and deduplicates homorganic glides on zero-onset insertion', () => {
    const rows = [
      makeRow('r1', '家', 'tɕja˥'),
      makeRow('r2', '家标', 'tɕia˥'),
      makeRow('r3', '花', 'xwa˥'),
      makeRow('r4', '月', 'ɥɛ˥˩'),
      makeRow('r5', 'きょ', 'kʲjo̞'),
      makeRow('r6', '乌', 'wu˥'),
      makeRow('r7', '英', 'jiŋ˥'),
    ];
    const keepMedial = planPhonemeBatchTransform(rows, {
      kind: 'delete_onset',
      boundary: 'consonant_only',
      timingMode: 'fill_note',
    });
    expect(keepMedial.ok).toBe(true);
    if (!keepMedial.ok) return;
    expect(keepMedial.patches.get('r1')?.ipa).toBe('ja˥');
    expect(keepMedial.patches.get('r2')?.ipa).toBe('ia˥');
    expect(keepMedial.patches.get('r3')?.ipa).toBe('wa˥');
    expect(keepMedial.patches.has('r4')).toBe(false); // zero consonantal onset -> skipped
    expect(keepMedial.patches.get('r5')?.ipa).toBe('jo̞');
    expect(keepMedial.patches.has('r6')).toBe(false);

    const allPre = planPhonemeBatchTransform(rows, {
      kind: 'delete_onset',
      boundary: 'all_pre_nucleus',
      timingMode: 'fill_note',
    });
    expect(allPre.ok).toBe(true);
    if (!allPre.ok) return;
    expect(allPre.patches.get('r1')?.ipa).toBe('a˥');
    expect(allPre.patches.get('r3')?.ipa).toBe('a˥');
    expect(allPre.patches.get('r4')?.ipa).toBe('ɛ˥˩');

    const repM = planPhonemeBatchTransform(rows, {
      kind: 'replace_onset',
      replacementIpa: 'm',
      boundary: 'consonant_only',
      includeZeroOnset: true,
    });
    expect(repM.ok).toBe(true);
    if (!repM.ok) return;
    expect(repM.patches.get('r1')?.ipa).toBe('mja˥');
    expect(repM.patches.get('r4')?.ipa).toBe('mɥɛ˥˩');
    // Homorganic zero-onset glides (wu / jiŋ) deduplicate to mu / miŋ rather than mwu / mjiŋ
    expect(repM.patches.get('r6')?.ipa).toBe('mu˥');
    expect(repM.patches.get('r7')?.ipa).toBe('miŋ˥');
  });

  it('handles consonant clusters, apical vowels, syllabic nasals, and merged narrow diphthongs', () => {
    const rows = [
      makeRow('r1', 'street', 'ˈstɹ̠ʷit'),
      makeRow('r2', '知', 'tʂɻ̍˥'),
      makeRow('r3', '资', 'tsɹ̩˥'),
      makeRow('r4', '唔', 'm̩˨˩'),
      makeRow('r5', '爱', 'a̠ɪ̯˥˩'),
      makeRow('r6', '威', 'uɘ̹̑ɪ̯˥'),
    ];
    const del = planPhonemeBatchTransform(rows, {
      kind: 'delete_onset',
      boundary: 'consonant_only',
      timingMode: 'fill_note',
    });
    expect(del.ok).toBe(true);
    if (!del.ok) return;
    expect(del.patches.get('r1')?.ipa).toBe('ˈit');
    expect(del.patches.get('r2')?.ipa).toBe('ɻ̍˥');
    expect(del.patches.get('r3')?.ipa).toBe('ɹ̩˥');
    expect(del.patches.has('r4')).toBe(false); // syllabic nasal m̩ has zero onset

    const nuc = planPhonemeBatchTransform(rows, { kind: 'keep_nucleus_only', splitMergedDiphthong: true });
    expect(nuc.ok).toBe(true);
    if (!nuc.ok) return;
    expect(nuc.patches.get('r1')?.ipa).toBe('ˈi');
    expect(nuc.patches.get('r5')?.ipa).toBe('a̠˥˩');
    expect(nuc.patches.get('r6')?.ipa).toBe('u˥');

    const delCoda = planPhonemeBatchTransform(rows, { kind: 'delete_coda', splitMergedDiphthong: true });
    expect(delCoda.ok).toBe(true);
    if (!delCoda.ok) return;
    expect(delCoda.patches.get('r1')?.ipa).toBe('ˈstɹ̠ʷi');
    expect(delCoda.patches.get('r5')?.ipa).toBe('a̠˥˩');
  });

  it('skips control rows and synchronizes preceding cl geminate closure assimilation', () => {
    const rows = [
      makeRow('br1', 'br', 'h', { breath: true }),
      makeRow('cl1', 'cl', 'k̚', { clClosure: true }),
      makeRow('k1', 'か', 'ka'),
    ];
    const repP = planPhonemeBatchTransform(rows, {
      kind: 'replace_onset',
      replacementIpa: 'p',
      boundary: 'consonant_only',
      includeZeroOnset: true,
    });
    expect(repP.ok).toBe(true);
    if (!repP.ok) return;
    expect(repP.patches.has('br1')).toBe(false);
    expect(repP.patches.get('k1')?.ipa).toBe('pa');
    expect(repP.patches.get('cl1')?.ipa).toBe('p̚');

    const delK = planPhonemeBatchTransform(rows, {
      kind: 'delete_onset',
      boundary: 'consonant_only',
      timingMode: 'fill_note',
    });
    expect(delK.ok).toBe(true);
    if (!delK.ok) return;
    expect(delK.patches.get('k1')?.ipa).toBe('a');
    expect(delK.patches.get('cl1')?.ipa).toBe('ʔ');
  });

  it('compiles leadingSilenceMs and mutedSilence safely without breaking English ˈsil or missing-IPA detection', () => {
    const rows = [
      makeRow('r1', '妈', 'ma˥'),
      makeRow('r2', 'seal', 'ˈsil'),
      makeRow('r3', '巴', 'pa˥'),
    ];
    const baseRoll = makeRoll(rows, 400);
    const compiledBase = compileArrangement(baseRoll, {
      clipId: 'c1',
      speakerId: 'JD2',
      speaker: 'JD2',
      bpm: 120,
      tonic: 'C3',
      referenceHz: 261.63,
      leadEnabled: false,
      leadMs: 60,
      biasMs: 0,
      dampingRate: 25,
      vibrato: false,
    });
    expect(compiledBase.clip).toBeDefined();
    const baseClip = compiledBase.clip!;
    const hints = new Map<string, CompiledSyllableTimingHint>();
    baseClip.syllable_order.forEach((sid, idx) => {
      const syl = baseClip.syllables[sid];
      hints.set(rows[idx].id, {
        startSmp: syl.start_smp,
        noteStartSmp: baseRoll.notes[idx].startSmp,
        segments: syl.segments,
      });
    });

    // Delete onset with keep_silence_gap on r1 (on-beat onset -> positive leadingSilenceMs)
    const gapPlan = planPhonemeBatchTransform(rows, {
      kind: 'delete_onset',
      boundary: 'consonant_only',
      timingMode: 'keep_silence_gap',
    }, { targetRowIds: new Set(['r1']), compiledSyllables: hints });
    expect(gapPlan.ok).toBe(true);
    if (!gapPlan.ok) return;
    const leadSilMs = gapPlan.patches.get('r1')?.leadingSilenceMs ?? 0;
    expect(leadSilMs).toBeGreaterThan(20);

    // Mute r3 while leaving r2 ('ˈsil') untouched
    const mutePlan = planPhonemeBatchTransform(rows, { kind: 'mute_syllable' }, { targetRowIds: new Set(['r3']) });
    expect(mutePlan.ok).toBe(true);
    if (!mutePlan.ok) return;

    const updatedRows = rows.map((row) => ({
      ...row,
      ...(gapPlan.patches.get(row.id) ?? {}),
      ...(mutePlan.patches.get(row.id) ?? {}),
    }));
    expect(collectMissingIpaSummary(updatedRows).occurrences).toHaveLength(0);

    const compiledAfter = compileArrangement(makeRoll(updatedRows, 400), {
      clipId: 'c2',
      speakerId: 'JD2',
      speaker: 'JD2',
      bpm: 120,
      tonic: 'C3',
      referenceHz: 261.63,
      leadEnabled: false,
      leadMs: 60,
      biasMs: 0,
      dampingRate: 25,
      vibrato: false,
    });
    expect(compiledAfter.issue).toBeUndefined();
    const clipAfter = compiledAfter.clip!;
    expect(clipAfter.syllable_order).toHaveLength(3);
    // r1 start shifted later by leadingSilenceMs while remaining rime stays >= 40 ms
    const syl1 = clipAfter.syllables[clipAfter.syllable_order[0]];
    expect(syl1.start_smp).toBeGreaterThan(baseRoll.notes[0].startSmp);
    expect(syl1.end_smp - syl1.start_smp).toBeGreaterThanOrEqual(msToSamples(40));
    // r2 English 'ˈsil' remains 3 real phonemes ['s','i','l']
    const syl2 = clipAfter.syllables[clipAfter.syllable_order[1]];
    expect(syl2.segments.map((s) => s.ipa)).toEqual(['s', 'i', 'l']);
    // r3 mutedSilence compiles as 1 rest 'sil' segment with 0 Pa pressure
    const syl3 = clipAfter.syllables[clipAfter.syllable_order[2]];
    expect(syl3.segments).toHaveLength(1);
    expect(syl3.segments[0].ipa).toBe('sil');
    expect(syl3.segments[0].role).toBe('rest');
    expect(syl3.overrides.pressure.every((pt) => pt.pressure_pa === 0)).toBe(true);
  });

  it('rejects empty/invalid replacement inputs and stop rigid-floor violations without silent clamping', () => {
    expect(validateReplacementIpaInput('', 'onset').ok).toBe(false);
    expect(validateReplacementIpaInput('˥˩', 'onset').ok).toBe(false);
    expect(validateReplacementIpaInput('sil', 'syllable').ok).toBe(false);

    const tightRow = makeRow('r1', '妈', 'ma˥', {
      phoneBoundaries: { ipa: 'ma˥', ratios: {}, durationsMs: [8, 220] },
    });
    const res = planPhonemeBatchTransform([tightRow], {
      kind: 'replace_onset',
      replacementIpa: 'p',
      boundary: 'consonant_only',
      includeZeroOnset: true,
      preserveEqualLengthBoundaries: true,
    });
    expect(res.ok).toBe(false);
  });

  it('supports lossless multi-round experiment restore', () => {
    const orig = makeRow('r1', '长', 'tʂɑŋ˧˥');
    const step1 = planPhonemeBatchTransform([orig], {
      kind: 'delete_onset',
      boundary: 'consonant_only',
      timingMode: 'fill_note',
    });
    expect(step1.ok).toBe(true);
    if (!step1.ok) return;
    const after1: LyricRow = { ...orig, ...(step1.patches.get('r1') ?? {}) };
    expect(after1.ipa).toBe('ɑŋ˧˥');
    expect(after1.experimentSourceIpa).toBe('tʂɑŋ˧˥');

    const step2 = planPhonemeBatchTransform([after1], {
      kind: 'replace_onset',
      replacementIpa: 'm',
      boundary: 'consonant_only',
      includeZeroOnset: true,
    });
    expect(step2.ok).toBe(true);
    if (!step2.ok) return;
    const after2: LyricRow = { ...after1, ...(step2.patches.get('r1') ?? {}) };
    expect(after2.ipa).toBe('mɑŋ˧˥');
    expect(after2.experimentSourceIpa).toBe('tʂɑŋ˧˥');

    const restored = planRestoreExperimentIpa([after2]);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.patches.get('r1')?.ipa).toBe('tʂɑŋ˧˥');
    expect(restored.patches.get('r1')?.experimentSourceIpa).toBeUndefined();
    expect(analyzeSyllableStructure('tʂɑŋ˧˥')?.consonantOnsetEnd).toBe(1);
  });
});
