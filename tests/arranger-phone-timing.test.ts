import { describe, expect, it } from 'vitest';
import { msToSamples, samplesToMs } from '@vocalcut/core';
import { compileArrangement, minPhoneSmp } from '@/components/studio/arranger-compile';
import {
  buildEditedPhoneBoundaries,
  DEFAULT_EQUALIZE_PHONE_EXCLUDE,
  equalizeSyllableSegments,
  isPhoneExcludedFromEqualize,
} from '@/components/studio/arranger-phone-timing';

function buildTwoSyllableRoll(
  rows: Array<{ char: string; ipa: string; phoneBoundaries?: ReturnType<typeof buildEditedPhoneBoundaries> }>,
  bpm = 90,
) {
  const spb = Math.round((48000 * 60) / bpm); // 32000 smp = 666.67 ms
  const lead = msToSamples(105);
  const notes = rows.map((_, rowIdx) => ({
    rowIdx,
    hz: 261.63,
    startSmp: lead + rowIdx * spb,
    endSmp: lead + (rowIdx + 1) * spb,
    dynamic: 0,
    pressurePa: 800,
  }));
  return {
    ok: true,
    issueMsg: '',
    notes,
    endSmp: lead + rows.length * spb,
    voice: {
      rows: rows.map((r, i) => ({
        char: r.char,
        ipa: r.ipa,
        phraseEnd: i === rows.length - 1,
        phoneBoundaries: r.phoneBoundaries,
      })),
      lyricsText: rows.map((r) => r.char).join(''),
      fullScoreStr: rows.map(() => '《1》').join(' '),
    },
  };
}

describe('arranger phone timing: edited consonant preemption & syllable phoneme equalization', () => {
  it('uses the user-adjusted consonant duration when enabling consonant preemption', () => {
    const baseRows = [
      { char: '浔', ipa: 'ɕyn' },
      { char: '江', ipa: 'kɔŋ' },
      { char: '头', ipa: 'dəu' },
    ];
    const commonOpts = {
      clipId: 'clip_preempt_edit',
      speakerId: 'v1',
      bpm: 90,
      tonic: 'C3' as const,
      referenceHz: 220,
      leadMs: 60,
      biasMs: 0,
      dampingRate: 28,
      vibrato: false,
    };

    // 1. Compile without preemption first (mirrors screenshot 1)
    const unpreempted = compileArrangement(buildTwoSyllableRoll(baseRows), {
      ...commonOpts,
      leadEnabled: false,
    });
    expect(unpreempted.clip).toBeDefined();
    const jiangUnpreempted = unpreempted.clip!.syllables.syl_2;
    const origKMs = samplesToMs(jiangUnpreempted.segments[0].end_smp - jiangUnpreempted.segments[0].start_smp);
    expect(origKMs).toBeLessThan(100);

    // 2. Drag boundary 1 (between k and ɔ) to stretch k to ~240 ms
    const targetKMs = 240;
    const newBoundarySmp = jiangUnpreempted.segments[0].start_smp + msToSamples(targetKMs);
    const editedBoundaries = buildEditedPhoneBoundaries('kɔŋ', jiangUnpreempted.segments, 1, newBoundarySmp);
    expect(editedBoundaries?.durationsMs?.[0]).toBeCloseTo(targetKMs, 0);

    // 3. Recompile WITH consonant preemption enabled
    const editedRows = [
      baseRows[0],
      { ...baseRows[1], phoneBoundaries: editedBoundaries },
      baseRows[2],
    ];
    const preempted = compileArrangement(buildTwoSyllableRoll(editedRows), {
      ...commonOpts,
      leadEnabled: true,
    });
    expect(preempted.clip).toBeDefined();
    const jiangPreempted = preempted.clip!.syllables.syl_2;
    const beatSmp = msToSamples(105) + Math.round((48000 * 60) / 90);
    const preemptedK = jiangPreempted.segments[0];
    const preemptedNucleus = jiangPreempted.segments[1];

    // Consonant k must preempt by the edited ~240 ms (NOT the original ~30-50 ms!), with nucleus aligned on the beat
    const preemptedKMs = samplesToMs(preemptedK.end_smp - preemptedK.start_smp);
    expect(preemptedKMs).toBeGreaterThan(200);
    expect(preemptedKMs).toBeCloseTo(targetKMs, -1);
    expect(Math.abs(samplesToMs(preemptedNucleus.start_smp - beatSmp))).toBeLessThan(2);
    expect(preemptedK.start_smp).toBeLessThan(beatSmp - msToSamples(200));
  });

  it('also respects legacy ratio-only phoneBoundaries when toggling consonant preemption', () => {
    const baseRows = [
      { char: '浔', ipa: 'ɕyn' },
      { char: '江', ipa: 'kɔŋ' },
    ];
    const legacyEditedRows = [
      baseRows[0],
      { char: '江', ipa: 'kɔŋ', phoneBoundaries: { ipa: 'kɔŋ', ratios: { 1: 0.35 } } },
    ];
    const res = compileArrangement(buildTwoSyllableRoll(legacyEditedRows), {
      clipId: 'clip_legacy_ratios',
      speakerId: 'v1',
      bpm: 90,
      tonic: 'C3',
      referenceHz: 220,
      leadEnabled: true,
      leadMs: 60,
      biasMs: 0,
      dampingRate: 28,
      vibrato: false,
    });
    expect(res.clip).toBeDefined();
    const kSeg = res.clip!.syllables.syl_2.segments[0];
    const kMs = samplesToMs(kSeg.end_smp - kSeg.start_smp);
    // 0.35 * 666.67 ms ≈ 233 ms (far above original ~30-50 ms)
    expect(kMs).toBeGreaterThan(190);
  });

  it('classifies stops, fricatives, and affricates orthogonally for equalization exclusion', () => {
    // Plain stops
    for (const p of ['p', 'b', 't', 'd', 'k', 'kʰ', 'ɡ', 'q', 'ʔ', 't̚']) {
      expect(isPhoneExcludedFromEqualize(p, { excludeStops: true, excludeFricatives: false, excludeAffricates: false }), p).toBe(true);
      expect(isPhoneExcludedFromEqualize(p, { excludeStops: false, excludeFricatives: true, excludeAffricates: true }), p).toBe(false);
    }
    // Affricates must NOT be conflated with plain stops when excludeStops=true & excludeAffricates=false
    for (const p of ['ts', 'tsʰ', 'tɕ', 'tɕʰ', 'dʑ', 'tʂʰ', 'pf', 't͡s']) {
      expect(isPhoneExcludedFromEqualize(p, { excludeStops: false, excludeFricatives: false, excludeAffricates: true }), p).toBe(true);
      expect(isPhoneExcludedFromEqualize(p, { excludeStops: true, excludeFricatives: true, excludeAffricates: false }), p).toBe(false);
    }
    // Fricatives (excluding lowered approximants like β̞ / ð̞ / ɣ̞)
    for (const p of ['f', 'v', 's', 'z', 'ɕ', 'ʑ', 'ʂ', 'x', 'h']) {
      expect(isPhoneExcludedFromEqualize(p, { excludeStops: false, excludeFricatives: true, excludeAffricates: false }), p).toBe(true);
    }
    expect(isPhoneExcludedFromEqualize('β̞', DEFAULT_EQUALIZE_PHONE_EXCLUDE)).toBe(false);
    // Vowels, nasals, glides, liquids are never excluded
    for (const p of ['a', 'ɔ', 'i', 'm', 'n', 'ŋ', 'l', 'j', 'w', 'r']) {
      expect(isPhoneExcludedFromEqualize(p, DEFAULT_EQUALIZE_PHONE_EXCLUDE), p).toBe(false);
    }
  });

  it('equalizes non-obstruent phonemes by default while keeping stop/fricative/affricate durations fixed', () => {
    const res = compileArrangement(
      buildTwoSyllableRoll([
        { char: '江', ipa: 'kɔŋ' },
        { char: '风', ipa: 'fəŋ' },
        { char: '青', ipa: 'tɕʰiŋ' },
      ]),
      {
        clipId: 'clip_eq_default',
        speakerId: 'v1',
        bpm: 90,
        tonic: 'C3',
        referenceHz: 220,
        leadEnabled: false,
        leadMs: 60,
        biasMs: 0,
        dampingRate: 28,
        vibrato: false,
      },
    );
    expect(res.clip).toBeDefined();
    const jiang = res.clip!.syllables.syl_1;
    const origKMs = samplesToMs(jiang.segments[0].end_smp - jiang.segments[0].start_smp);

    const eqDefault = equalizeSyllableSegments('kɔŋ', jiang.segments, DEFAULT_EQUALIZE_PHONE_EXCLUDE, minPhoneSmp);
    expect(eqDefault).not.toBeNull();
    // k stays at its original duration; ɔ and ŋ split the remainder evenly
    expect(eqDefault!.durationsMs[0]).toBeCloseTo(origKMs, 0);
    expect(Math.abs(eqDefault!.durationsMs[1] - eqDefault!.durationsMs[2])).toBeLessThan(0.5);

    // When user unchecks all exclusions, all 3 segments split total duration evenly
    const eqAll = equalizeSyllableSegments(
      'kɔŋ',
      jiang.segments,
      { excludeStops: false, excludeFricatives: false, excludeAffricates: false },
      minPhoneSmp,
    );
    expect(eqAll).not.toBeNull();
    expect(Math.abs(eqAll!.durationsMs[0] - eqAll!.durationsMs[1])).toBeLessThan(0.5);
    expect(Math.abs(eqAll!.durationsMs[1] - eqAll!.durationsMs[2])).toBeLessThan(0.5);
  });
});
