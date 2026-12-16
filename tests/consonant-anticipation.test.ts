import { describe, expect, it } from 'vitest';
import { msToSamples, samplesToMs, schedule } from '@vocalcut/core';
import { compileArrangement, type ArrangementRoll } from '@/components/studio/arranger-compile';
import { buildEditedPhoneBoundaries } from '@/components/studio/arranger-phone-timing';
import { planPhonemeBatchTransform } from '@/components/studio/arranger-phoneme-batch';
import type { LyricRow } from '@/components/studio/arranger-edit';
import { countPreBeatOnsetSegments } from '@/components/studio/arranger-prosody';
import { buildSegmentsForSyllable } from '@/components/research/research-utils';
import { phoneTraits } from '@/data/ipa-segments';

function makeRoll(
  specs: ReadonlyArray<{
    char: string;
    ipa: string;
    durationMs?: number;
    phonation?: 'modal' | 'breathy' | 'voiceless' | 'pressed' | 'falsetto' | 'creaky';
    phoneBoundaries?: ArrangementRoll['voice']['rows'][number]['phoneBoundaries'];
    leadingSilenceMs?: number;
  }>,
  startOffsetMs = 300,
): ArrangementRoll {
  let cursor = msToSamples(startOffsetMs);
  const notes = specs.map((spec, idx) => {
    const startSmp = cursor;
    const endSmp = startSmp + msToSamples(spec.durationMs ?? 500);
    cursor = endSmp;
    return {
      rowIdx: idx,
      hz: 261.63,
      startSmp,
      endSmp,
      dynamic: 0,
      pressurePa: 800,
    };
  });
  return {
    ok: true,
    issueMsg: '',
    voice: {
      rows: specs.map((spec) => ({
        char: spec.char,
        ipa: spec.ipa,
        phonation: spec.phonation,
        phoneBoundaries: spec.phoneBoundaries,
        leadingSilenceMs: spec.leadingSilenceMs,
      })),
      lyricsText: specs.map((s) => s.char).join(''),
      fullScoreStr: specs.map(() => '1').join(' '),
    },
    notes,
    endSmp: cursor,
  };
}

const BASE_OPTS = {
  clipId: 'voiceless-lead-test',
  speakerId: 'spk_test',
  speaker: 'JD2',
  bpm: 120,
  tonic: 'C3' as const,
  referenceHz: 220,
  leadEnabled: true,
  leadMs: 75,
  biasMs: 0,
  dampingRate: 30,
  vibrato: false,
};

describe('voiceless-only consonant anticipation & phoneTraits fixes', () => {
  it('classifies clicks, epiglottal affricates, palatal-labial glide, taps, and retroflex implosive accurately', () => {
    for (const click of ['ʘ', 'ǀ', 'ǃ', 'ǂ', 'ǁ']) {
      expect(phoneTraits(click).voiced, `click ${click}`).toBe(false);
    }
    expect(phoneTraits('ɡ͡ʘ').voiced).toBe(true);
    expect(phoneTraits('ŋ͡ǀ').voiced).toBe(true);

    expect(phoneTraits('ʡħ').affricate).toBe(true);
    expect(phoneTraits('ʡħ').voiced).toBe(false);
    expect(phoneTraits('ʡʕ').affricate).toBe(true);
    expect(phoneTraits('ʡʕ').voiced).toBe(true);

    for (const son of ['ɥ', 'ɾ', 'ɽ', 'ⱱ', 'ɺ']) {
      expect(phoneTraits(son).sonorant, `sonorant ${son}`).toBe(true);
      expect(phoneTraits(son).voiced, `voiced ${son}`).toBe(true);
    }
    expect(phoneTraits('ᶑ').stop).toBe(true);
    expect(phoneTraits('ᶑ').voiced).toBe(true);
  });

  it('places only the voiceless consonant before the beat and anchors Mandarin glides/medials on the beat', () => {
    const roll = makeRoll([
      { char: '船', ipa: 'tʂʰ w a n' },
      { char: '观', ipa: 'k w a n' },
      { char: '天', ipa: 'tʰ j ɛ n' },
      { char: '全', ipa: 'tɕʰ ɥ æ n' },
      { char: '花', ipa: 'x w a' },
      { char: '先', ipa: 'ɕ i ɛ n' },
      { char: '家', ipa: 'd̥͡ʑ̥ j ä' },
    ]);
    const res = compileArrangement(roll, BASE_OPTS);
    expect(res.clip).toBeDefined();
    const clip = res.clip!;

    roll.notes.forEach((note, idx) => {
      const syl = clip.syllables[clip.syllable_order[idx]];
      const [c0, medial, nuc] = syl.segments;
      expect(c0.voiced, `${syl.text} c0 voiceless`).toBe(false);
      expect(c0.start_smp, `${syl.text} c0 anticipates`).toBeLessThan(note.startSmp);
      expect(c0.end_smp, `${syl.text} c0 ends on beat`).toBe(note.startSmp);

      expect(medial.voiced, `${syl.text} medial voiced`).toBe(true);
      expect(medial.start_smp, `${syl.text} medial starts strictly on beat`).toBe(note.startSmp);
      expect(samplesToMs(medial.end_smp - medial.start_smp)).toBeGreaterThanOrEqual(25);
      expect(samplesToMs(medial.end_smp - medial.start_smp)).toBeLessThanOrEqual(75);

      expect(nuc.role).toBe('nucleus');
      expect(nuc.start_smp).toBe(medial.end_smp);
      expect(nuc.start_smp).toBeGreaterThan(note.startSmp);
      expect(syl.anchor.lead_ms).toBe(Math.round(samplesToMs(note.startSmp - syl.start_smp)));
    });

    const offRes = compileArrangement(roll, { ...BASE_OPTS, leadEnabled: false });
    expect(offRes.clip).toBeDefined();
    roll.notes.forEach((note, idx) => {
      const syl = offRes.clip!.syllables[offRes.clip!.syllable_order[idx]];
      expect(syl.start_smp).toBe(note.startSmp);
      expect(syl.anchor.lead_ms).toBe(0);
    });
  });

  it('never anticipates voiced obstruents, breathy stops, implosives, sonorants, or glides', () => {
    const voicedCases = [
      { char: '爸', ipa: 'b a' },
      { char: '达', ipa: 'd a' },
      { char: '哥', ipa: 'ɡ ɤ' },
      { char: 'v', ipa: 'v a' },
      { char: 'z', ipa: 'z a' },
      { char: 'ʒ', ipa: 'ʒ a' },
      { char: '日', ipa: 'ʐ ʅ' },
      { char: 'ʑ', ipa: 'ʑ i' },
      { char: '在', ipa: 'dz a ɪ' },
      { char: 'dʒ', ipa: 'dʒ a' },
      { char: '咸', ipa: 'ɦ ɛ' },
      { char: 'bʱ', ipa: 'bʱ a' },
      { char: 'ɓ', ipa: 'ɓ a' },
      { char: 't̬', ipa: 't̬ a' },
      { char: 'bwa', ipa: 'b w a' },
      { char: '妈', ipa: 'm a' },
      { char: '面', ipa: 'm j ɛ n' },
      { char: '软', ipa: 'ʐ w a n' },
      { char: '来', ipa: 'l a ɪ' },
      { char: '杨', ipa: 'j ɑ ŋ' },
      { char: '未', ipa: 'w e ɪ' },
      { char: '月', ipa: 'ɥ ɛ' },
      { char: '啊', ipa: 'a' },
    ];
    const roll = makeRoll(voicedCases);
    const res = compileArrangement(roll, BASE_OPTS);
    expect(res.clip).toBeDefined();
    const clip = res.clip!;

    roll.notes.forEach((note, idx) => {
      const syl = clip.syllables[clip.syllable_order[idx]];
      expect(syl.start_smp, `${syl.text} (${voicedCases[idx].ipa}) must start on beat`).toBe(note.startSmp);
      expect(syl.segments[0].start_smp).toBe(note.startSmp);
      expect(syl.anchor.policy).toBe('speech_timing');
      expect(syl.anchor.lead_ms).toBe(0);
    });
  });

  it('anticipates contiguous leading voiceless clusters and stops at the first voiced segment', () => {
    const roll = makeRoll([
      { char: 'star', ipa: 's t ɑ ɹ' },
      { char: 'spring', ipa: 's p ɹ ɪ ŋ' },
      { char: 'play', ipa: 'pʰ l e ɪ' },
      { char: 'smile', ipa: 's m a ɪ l' },
      { char: 'kl̥a', ipa: 'k l̥ a' },
      { char: 'mpa', ipa: 'm p a' },
    ]);
    const res = compileArrangement(roll, BASE_OPTS);
    expect(res.clip).toBeDefined();
    const clip = res.clip!;
    const syls = clip.syllable_order.map((id) => clip.syllables[id]);

    // star: [s, t] pre-beat, ɑ on beat
    expect(syls[0].segments[0].end_smp).toBeLessThan(roll.notes[0].startSmp);
    expect(syls[0].segments[1].end_smp).toBe(roll.notes[0].startSmp);
    expect(syls[0].segments[2].start_smp).toBe(roll.notes[0].startSmp);

    // spring: [s, p] pre-beat, ɹ on beat, ɪ after ɹ
    expect(syls[1].segments[1].end_smp).toBe(roll.notes[1].startSmp);
    expect(syls[1].segments[2].ipa).toBe('ɹ');
    expect(syls[1].segments[2].start_smp).toBe(roll.notes[1].startSmp);
    expect(syls[1].segments[3].start_smp).toBe(syls[1].segments[2].end_smp);

    // play: [pʰ] pre-beat, l on beat
    expect(syls[2].segments[0].end_smp).toBe(roll.notes[2].startSmp);
    expect(syls[2].segments[1].start_smp).toBe(roll.notes[2].startSmp);

    // smile: [s] pre-beat, m on beat
    expect(syls[3].segments[0].end_smp).toBe(roll.notes[3].startSmp);
    expect(syls[3].segments[1].start_smp).toBe(roll.notes[3].startSmp);

    // kl̥a: [k, l̥] contiguous voiceless prefix pre-beat, a on beat
    expect(syls[4].segments[1].end_smp).toBe(roll.notes[4].startSmp);
    expect(syls[4].segments[2].start_smp).toBe(roll.notes[4].startSmp);

    // mpa: leading voiced m blocks anticipation -> starts on beat
    expect(syls[5].start_smp).toBe(roll.notes[5].startSmp);
    expect(syls[5].anchor.lead_ms).toBe(0);
  });

  it('anticipates truly voiceless devoiced sonorants/obstruents, glottal stop, h, clicks, but not ɦ or syllable-level voiceless phonation on voiced onsets', () => {
    const voicelessLeadCases = [
      { char: 'l̥a', ipa: 'l̥ a' },
      { char: 'm̥a', ipa: 'm̥ a' },
      { char: 'ŋ̊a', ipa: 'ŋ̊ a' },
      { char: 'b̥a', ipa: 'b̥ a' },
      { char: 'd̥a', ipa: 'd̥ a' },
      { char: 'ɡ̊a', ipa: 'ɡ̊ a' },
      { char: 'ʔa', ipa: 'ʔ a' },
      { char: 'ha', ipa: 'h a' },
      { char: 'ʍa', ipa: 'ʍ a' },
      { char: 'ʘa', ipa: 'ʘ a' },
      { char: 'kɯ̥', ipa: 'k ɯ̥̈ᵝ' },
    ];
    const r1 = makeRoll(voicelessLeadCases);
    const c1 = compileArrangement(r1, BASE_OPTS);
    expect(c1.clip).toBeDefined();
    r1.notes.forEach((note, idx) => {
      const syl = c1.clip!.syllables[c1.clip!.syllable_order[idx]];
      expect(syl.start_smp, `${syl.text} should anticipate`).toBeLessThan(note.startSmp);
      expect(syl.segments[0].end_smp).toBe(note.startSmp);
      expect(syl.segments[1].start_smp).toBe(note.startSmp);
    });

    // Syllable-level `phonation: 'voiceless'` (whispered singing) must NOT pull voiced `m` or `w` before the beat
    const r2 = makeRoll([
      { char: '妈', ipa: 'm a', phonation: 'voiceless' },
      { char: '船', ipa: 'tʂʰ w a n', phonation: 'voiceless' },
    ]);
    const c2 = compileArrangement(r2, BASE_OPTS);
    expect(c2.clip).toBeDefined();
    const sMa = c2.clip!.syllables[c2.clip!.syllable_order[0]];
    const sChuan = c2.clip!.syllables[c2.clip!.syllable_order[1]];
    expect(sMa.start_smp).toBe(r2.notes[0].startSmp);
    expect(sChuan.segments[0].end_smp).toBe(r2.notes[1].startSmp);
    expect(sChuan.segments[1].start_smp).toBe(r2.notes[1].startSmp);
  });

  it('preserves user boundary drags on tʂʰ|w, w|a, and a|n without pulling w before the beat', () => {
    const baseSpec = [
      { char: '开', ipa: 'kʰ a ɪ', durationMs: 600 },
      { char: '船', ipa: 'tʂʰ w a n', durationMs: 600 },
    ];
    const baseRoll = makeRoll(baseSpec);
    const baseCompiled = compileArrangement(baseRoll, BASE_OPTS);
    expect(baseCompiled.clip).toBeDefined();
    const beat1 = baseRoll.notes[1].startSmp;
    const baseChuan = baseCompiled.clip!.syllables[baseCompiled.clip!.syllable_order[1]];
    expect(baseChuan.segments[0].end_smp).toBe(beat1);
    expect(baseChuan.segments[1].start_smp).toBe(beat1);

    // 1. Drag boundary 2 (w | a) rightward by +55 ms -> w grows in-beat, tʂʰ stays pre-beat
    const dragWA = buildEditedPhoneBoundaries(
      'tʂʰ w a n',
      baseChuan.segments,
      2,
      baseChuan.segments[2].start_smp + msToSamples(55),
    );
    expect(dragWA).toBeDefined();
    const rollWA = makeRoll([baseSpec[0], { ...baseSpec[1], phoneBoundaries: dragWA }]);
    const compWA = compileArrangement(rollWA, BASE_OPTS);
    expect(compWA.clip).toBeDefined();
    const sylWA = compWA.clip!.syllables[compWA.clip!.syllable_order[1]];
    expect(sylWA.segments[0].end_smp).toBe(beat1);
    expect(sylWA.segments[1].start_smp).toBe(beat1);
    expect(Math.abs(sylWA.segments[2].start_smp - (baseChuan.segments[2].start_smp + msToSamples(55)))).toBeLessThanOrEqual(96);

    // 2. Drag boundary 1 (tʂʰ | w) to lengthen tʂʰ by +25 ms -> tʂʰ grows leftward, w stays anchored on beat1
    const baseTshDur = baseChuan.segments[0].end_smp - baseChuan.segments[0].start_smp;
    const dragTshW = buildEditedPhoneBoundaries(
      'tʂʰ w a n',
      baseChuan.segments,
      1,
      baseChuan.segments[1].start_smp + msToSamples(25),
    );
    expect(dragTshW).toBeDefined();
    const rollTshW = makeRoll([baseSpec[0], { ...baseSpec[1], phoneBoundaries: dragTshW }]);
    const compTshW = compileArrangement(rollTshW, BASE_OPTS);
    expect(compTshW.clip).toBeDefined();
    const sylTshW = compTshW.clip!.syllables[compTshW.clip!.syllable_order[1]];
    expect(sylTshW.segments[0].end_smp).toBe(beat1);
    expect(sylTshW.segments[1].start_smp).toBe(beat1);
    expect(sylTshW.segments[0].end_smp - sylTshW.segments[0].start_smp).toBeGreaterThan(baseTshDur + msToSamples(18));

    // 3. Batch onset deletion with keep_silence_gap: consonant_only on tʂʰwan -> 0 ms silence; all_pre_nucleus -> dur(w) > 0 ms
    const batchRows: LyricRow[] = [
      { id: 'r0', char: '船', ipa: 'tʂʰ w a n', choices: ['tʂʰ w a n'], score: '1', restBefore: 0, language: 'zh' },
      { id: 'r1', char: '爸', ipa: 'b a', choices: ['b a'], score: '1', restBefore: 0, language: 'zh' },
    ];
    const rBatch = makeRoll(batchRows);
    const cBatch = compileArrangement(rBatch, BASE_OPTS);
    expect(cBatch.clip).toBeDefined();
    const hints = new Map(
      rBatch.notes.map((n, idx) => {
        const s = cBatch.clip!.syllables[cBatch.clip!.syllable_order[idx]];
        return [batchRows[idx].id, { startSmp: s.start_smp, noteStartSmp: n.startSmp, segments: s.segments }];
      }),
    );
    const planCons = planPhonemeBatchTransform(
      batchRows,
      { kind: 'delete_onset', boundary: 'consonant_only', timingMode: 'keep_silence_gap' },
      { compiledSyllables: hints },
    );
    expect(planCons.ok).toBe(true);
    if (planCons.ok) {
      expect(planCons.patches.get('r0')?.leadingSilenceMs ?? 0).toBe(0); // pre-beat tʂʰ deleted -> 0 ms in-beat gap
      expect(planCons.patches.get('r1')?.leadingSilenceMs ?? 0).toBeGreaterThan(20); // on-beat voiced b deleted -> >20 ms in-beat gap
    }

    const planAll = planPhonemeBatchTransform(
      batchRows,
      { kind: 'delete_onset', boundary: 'all_pre_nucleus', timingMode: 'keep_silence_gap' },
      { compiledSyllables: hints },
    );
    expect(planAll.ok).toBe(true);
    if (planAll.ok) {
      expect(planAll.patches.get('r0')?.leadingSilenceMs ?? 0).toBeGreaterThan(20); // on-beat medial w deleted -> >20 ms in-beat gap
    }
  });

  it('handles consonantFloor safely for voiceless pre-beat + voiced in-beat onsets even on short notes', () => {
    const roll = makeRoll([
      { char: '船', ipa: 'tʂʰ w a n', durationMs: 360 },
      { char: 'spring', ipa: 's p ɹ ɪ ŋ', durationMs: 360 },
      { char: 'va', ipa: 'v a', durationMs: 120 },
    ]);
    const res = compileArrangement(roll, {
      ...BASE_OPTS,
      consonantFloor: { mode: 'min_ms', minMs: 90, minRatioPct: 25 },
    });
    expect(res.clip).toBeDefined();
    const clip = res.clip!;
    const [chuan, spring, va] = clip.syllable_order.map((id) => clip.syllables[id]);

    // 船: pre-beat tʂʰ >= 90 ms, medial w starts on beat, zero overlap
    expect(samplesToMs(chuan.segments[0].end_smp - chuan.segments[0].start_smp)).toBeGreaterThanOrEqual(89.5);
    expect(chuan.segments[1].start_smp).toBe(roll.notes[0].startSmp);

    // spring: pre-beat s >= 90 ms, p also pre-beat, ɹ starts strictly on beat
    expect(samplesToMs(spring.segments[0].end_smp - spring.segments[0].start_smp)).toBeGreaterThanOrEqual(89.5);
    expect(spring.segments[1].end_smp).toBe(roll.notes[1].startSmp);
    expect(spring.segments[2].start_smp).toBe(roll.notes[1].startSmp);

    // va (120 ms short note): voiced v stays on beat and scales down to leave room for vowel nucleus
    expect(va.segments[0].start_smp).toBe(roll.notes[2].startSmp);
    expect(samplesToMs(va.segments[1].end_smp - va.segments[1].start_smp)).toBeGreaterThanOrEqual(20);
  });

  it('validates lead_onset_count strictly and preserves schedule() backwards compatibility', () => {
    const badRange = schedule({
      bpm: 120,
      f_ref_hz: 220,
      syllables: [{
        id: 's1',
        text: '船',
        lead_onset_count: 3,
        segments: [
          { id: 'p0', ipa: 'tʂʰ', role: 'onset', voiced: false, preferred_ms: 80 },
          { id: 'p1', ipa: 'w', role: 'onset', voiced: true, preferred_ms: 45 },
          { id: 'p2', ipa: 'a', role: 'nucleus', voiced: true, preferred_ms: 300 },
        ],
      }],
    });
    expect(badRange.ok).toBe(false);
    if (!badRange.ok) expect(badRange.error.code).toBe('out_of_range');

    const conflictPolicy = schedule({
      bpm: 120,
      f_ref_hz: 220,
      syllables: [{
        id: 's1',
        text: '船',
        lead_policy: 'onset_on_beat',
        lead_onset_count: 1,
        segments: [
          { id: 'p0', ipa: 'tʂʰ', role: 'onset', voiced: false, preferred_ms: 80 },
          { id: 'p1', ipa: 'a', role: 'nucleus', voiced: true, preferred_ms: 300 },
        ],
      }],
    });
    expect(conflictPolicy.ok).toBe(false);
    if (!conflictPolicy.ok) expect(conflictPolicy.error.code).toBe('validation_error');

    // Mixed onset directly in schedule(): pre_beat_count = 1, beat_anchor_smp = beat_smp, nucleus_start_smp = beat_smp + dur(w)
    const mixed = schedule({
      bpm: 120,
      f_ref_hz: 220,
      leading_reserve_ms: 150,
      syllables: [{
        id: 's1',
        text: '船',
        note_hz: 261.63,
        note_beats: 1,
        lead_policy: 'nucleus_on_beat',
        lead_onset_count: 1,
        segments: [
          { id: 'p0', ipa: 'tʂʰ', role: 'onset', voiced: false, preferred_ms: 80 },
          { id: 'p1', ipa: 'w', role: 'onset', voiced: true, preferred_ms: 50 },
          { id: 'p2', ipa: 'a', role: 'nucleus', voiced: true, preferred_ms: 300 },
          { id: 'p3', ipa: 'n', role: 'coda', voiced: true, preferred_ms: 60 },
        ],
      }],
    });
    expect(mixed.ok).toBe(true);
    if (!mixed.ok) return;
    const syl = mixed.value.syllables[0];
    expect(syl.pre_beat_count).toBe(1);
    expect(syl.beat_anchor_smp).toBe(syl.beat_smp);
    expect(syl.segments[0].end_smp).toBe(syl.beat_smp);
    expect(syl.segments[1].start_smp).toBe(syl.beat_smp);
    expect(syl.nucleus_start_smp).toBe(syl.segments[2].start_smp);
    expect(syl.nucleus_start_smp).toBe(syl.beat_smp + msToSamples(50));
    expect(Math.round(syl.lead_ms)).toBe(80);

    // countPreBeatOnsetSegments helper direct check
    expect(countPreBeatOnsetSegments(buildSegmentsForSyllable('x', ['tʂʰ', 'w', 'a', 'n'], 0, 24000, 'JD2'), true)).toBe(1);
    expect(countPreBeatOnsetSegments(buildSegmentsForSyllable('x', ['s', 'p', 'ɹ', 'ɪ', 'ŋ'], 0, 24000, 'JD2'), true)).toBe(2);
    expect(countPreBeatOnsetSegments(buildSegmentsForSyllable('x', ['m', 'p', 'a'], 0, 24000, 'JD2'), true)).toBe(0);
    expect(countPreBeatOnsetSegments(buildSegmentsForSyllable('x', ['b', 'a'], 0, 24000, 'JD2'), true)).toBe(0);
  });
});
