import { describe, expect, it } from 'vitest';
import { msToSamples, samplesToMs } from '@vocalcut/core';
import { compileArrangement, minPhoneSmp, phoneBoundaryLimits } from '@/components/studio/arranger-compile';
import {
  buildEditedPhoneBoundaries,
  DEFAULT_EQUALIZE_PHONE_EXCLUDE,
  equalizeSyllableSegments,
  isPhoneExcludedFromEqualize,
} from '@/components/studio/arranger-phone-timing';
import {
  classifyArrangerCoda,
  predictArrangerPhoneDurations,
  resolveArrangerSegmentTiming,
} from '@/components/studio/arranger-prosody';
import { buildSegmentsForSyllable } from '@/components/research/research-utils';
import { phoneTraits, splitPhoneNotation } from '@/data/ipa-segments';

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

function compileSingleSyllableAtDuration(
  char: string,
  ipa: string,
  durationMs: number,
  options?: { bpm?: number; leadEnabled?: boolean; readingStandard?: string },
) {
  const bpm = options?.bpm ?? 90;
  const lead = msToSamples(180);
  const durSmp = msToSamples(durationMs);
  const roll = {
    ok: true,
    issueMsg: '',
    notes: [{
      rowIdx: 0,
      hz: 261.63,
      startSmp: lead,
      endSmp: lead + durSmp,
      dynamic: 0,
      pressurePa: 800,
    }],
    endSmp: lead + durSmp,
    voice: {
      rows: [{ char, ipa, phraseEnd: true }],
      lyricsText: char,
      fullScoreStr: '《1》',
    },
  };
  const res = compileArrangement(roll, {
    clipId: `clip_${char}_${durationMs}`,
    speakerId: 'v1',
    speaker: 'JD2',
    bpm,
    tonic: 'C3',
    readingStandard: options?.readingStandard ?? 'builtin:ltc-unt',
    referenceHz: 220,
    leadEnabled: options?.leadEnabled ?? true,
    leadMs: 75,
    biasMs: 0,
    dampingRate: 28,
    vibrato: false,
  });
  expect(res.clip, `compile ${char} [${ipa}] @ ${durationMs}ms`).toBeDefined();
  const syl = res.clip!.syllables.syl_1;
  // Verify exact half-open interval contiguity & positive durations
  let cursor = syl.start_smp;
  for (const seg of syl.segments) {
    expect(seg.start_smp).toBe(cursor);
    expect(seg.end_smp).toBeGreaterThan(seg.start_smp);
    if (seg.stop_timing) {
      expect(seg.stop_timing.closure_ms).toBeGreaterThanOrEqual(10);
      expect(seg.stop_timing.release_ms).toBeGreaterThanOrEqual(1);
    }
    cursor = seg.end_smp;
  }
  expect(cursor).toBe(syl.end_smp);
  expect(syl.end_smp).toBe(lead + durSmp);
  return syl;
}

describe('arranger dictionary coda timing: open/glide/nasal/other vs entering-tone stops', () => {
  it('classifies entering-tone stops, open/glide offglides, nasals, sonorants, and fricatives accurately', () => {
    for (const p of ['p̚', 't̚', 'k̚', 'q̚', 'ʔ', 'p', 't', 'k', 'q', 'b', 'd', 'ɡ']) {
      expect(classifyArrangerCoda(p), p).toBe('stop');
    }
    for (const p of ['i', 'u', 'ɪ', 'ʊ', 'y', 'e', 'o', 'a', 'j', 'w', 'ɥ', 'ɰ', 'i̯', 'u̯', 'ĩ', 'ũ']) {
      expect(classifyArrangerCoda(p), p).toBe('open_glide');
    }
    for (const p of ['m', 'n', 'ŋ', 'ɲ', 'ɳ', 'ȵ', 'ɴ', 'ɱ']) {
      expect(classifyArrangerCoda(p), p).toBe('nasal');
    }
    for (const p of ['l', 'r', 'ɹ', 'ɻ', 'β̞', 'ð̞', 'ɣ̞']) {
      expect(classifyArrangerCoda(p), p).toBe('sonorant');
    }
    for (const p of ['s', 'h', 'z', 'f', 'ʃ', 'ts']) {
      expect(classifyArrangerCoda(p), p).toBe('fricative');
    }
  });

  it('keeps entering-tone stop codas short while giving open/glide and nasal codas generous singing durations across short/medium/long notes', () => {
    const durations = [167, 333, 667, 1333, 2000] as const;

    for (const durMs of durations) {
      // Open monophthong (no coda): vowel holds the full in-beat note
      const openMono = compileSingleSyllableAtDuration('歌', 'qɑ', durMs);
      const monoNuc = openMono.segments.find((s) => s.role === 'nucleus')!;
      expect(samplesToMs(monoNuc.end_smp - monoNuc.start_smp)).toBeCloseTo(durMs, 0);

      // Diphthong / glide codas (unt `-w`/`-j`, Taiwanese `-u`, Cantonese `-i`)
      const glideW = compileSingleSyllableAtDuration('萧', 's̙ew', durMs);
      const glideJ = compileSingleSyllableAtDuration('梅', 'muj', durMs);
      const vowelU = compileSingleSyllableAtDuration('头', 'tʰau', durMs);
      const vowelI = compileSingleSyllableAtDuration('开', 'hɔːi', durMs);

      // Nasal codas (`-m`, `-n`, `-ŋ`)
      const nasalM = compileSingleSyllableAtDuration('深', 'ɕim', durMs);
      const nasalN = compileSingleSyllableAtDuration('弦', 'tɕin', durMs);
      const nasalNg = compileSingleSyllableAtDuration('东', 't̙uŋ', durMs);

      // Entering-tone stop codas (`-p̚`, `-t̚`, `-k̚`, `-ʔ`)
      const stopP = compileSingleSyllableAtDuration('泣', 'kʰəp̚', durMs);
      const stopT = compileSingleSyllableAtDuration('瑟', 'tʂʰit̚', durMs);
      const stopK = compileSingleSyllableAtDuration('客', 'xɨk̚', durMs);
      const stopGlottal = compileSingleSyllableAtDuration('落', 'loʔ', durMs);

      const codaMsOf = (syl: ReturnType<typeof compileSingleSyllableAtDuration>) => {
        const last = syl.segments[syl.segments.length - 1];
        expect(last.role).toBe('coda');
        return samplesToMs(last.end_smp - last.start_smp);
      };
      const nucMsOf = (syl: ReturnType<typeof compileSingleSyllableAtDuration>) => {
        const nuc = syl.segments.find((s) => s.role === 'nucleus')!;
        return samplesToMs(nuc.end_smp - nuc.start_smp);
      };

      // Entering-tone stop codas stay crisp and short across ALL note lengths (never stretched to 100+ ms)
      for (const syl of [stopP, stopT, stopK, stopGlottal]) {
        const cMs = codaMsOf(syl);
        expect(cMs, `${syl.text}@${durMs}ms stop coda`).toBeGreaterThanOrEqual(24);
        expect(cMs, `${syl.text}@${durMs}ms stop coda`).toBeLessThanOrEqual(65);
      }

      // Open/glide and nasal codas are strictly longer than entering-tone stop codas
      const maxStopMs = Math.max(codaMsOf(stopP), codaMsOf(stopT), codaMsOf(stopK), codaMsOf(stopGlottal));
      for (const syl of [glideW, glideJ, vowelU, vowelI, nasalM, nasalN, nasalNg]) {
        const cMs = codaMsOf(syl);
        const nMs = nucMsOf(syl);
        expect(cMs, `${syl.text}@${durMs}ms > stop`).toBeGreaterThan(maxStopMs);
        // Main vowel nucleus remains clearly dominant over the coda
        expect(nMs, `${syl.text}@${durMs}ms nucleus > coda`).toBeGreaterThan(cMs);
      }

      if (durMs === 667) {
        // Medium 1-beat note: unt `-w` & `-n/-ŋ` are no longer crushed to ~52-95 ms
        expect(codaMsOf(glideW)).toBeGreaterThanOrEqual(200);
        expect(codaMsOf(glideJ)).toBeGreaterThanOrEqual(180);
        expect(codaMsOf(vowelU)).toBeGreaterThanOrEqual(200);
        expect(codaMsOf(nasalM)).toBeGreaterThanOrEqual(180);
        expect(codaMsOf(nasalN)).toBeGreaterThanOrEqual(180);
        expect(codaMsOf(nasalNg)).toBeGreaterThanOrEqual(180);
      }

      if (durMs >= 1333) {
        // Long sustained notes MUST break past the legacy 180 ms scheduler cap!
        expect(codaMsOf(glideW)).toBeGreaterThan(350);
        expect(codaMsOf(vowelU)).toBeGreaterThan(350);
        expect(codaMsOf(nasalM)).toBeGreaterThan(300);
        expect(codaMsOf(nasalN)).toBeGreaterThan(300);
        expect(codaMsOf(nasalNg)).toBeGreaterThan(300);
      }
    }
  });

  it('handles other non-entering codas (liquids/fricatives), multi-segment codas, and Cantonese vowel length cleanly', () => {
    // Old Chinese liquid `-r`/`-l` and fricative `-h`/`-s` are not entering-tone stops -> longer than `-k̚`
    const stopK = compileSingleSyllableAtDuration('客', 'xɨk̚', 667);
    const ocR = compileSingleSyllableAtDuration('难', 'nˤar', 667);
    const ocS = compileSingleSyllableAtDuration('去', 'kʰas', 667);
    const ocH = compileSingleSyllableAtDuration('数', 'sroh', 667);
    const stopKMs = samplesToMs(stopK.segments.at(-1)!.end_smp - stopK.segments.at(-1)!.start_smp);
    expect(samplesToMs(ocR.segments.at(-1)!.end_smp - ocR.segments.at(-1)!.start_smp)).toBeGreaterThan(150);
    expect(samplesToMs(ocS.segments.at(-1)!.end_smp - ocS.segments.at(-1)!.start_smp)).toBeGreaterThan(stopKMs * 2.5);
    expect(samplesToMs(ocH.segments.at(-1)!.end_smp - ocH.segments.at(-1)!.start_smp)).toBeGreaterThan(stopKMs * 2.5);

    // Multi-segment codas: `tɨwŋ` (glide + nasal) shares coda budget while keeping nucleus dominant;
    // `rˤawk̚` (glide + entering-tone stop) keeps `w` sustained and `k̚` crisp & short
    const tiwng = compileSingleSyllableAtDuration('中', 'tɨwŋ', 667);
    const tiwngNucMs = samplesToMs(tiwng.segments[1].end_smp - tiwng.segments[1].start_smp);
    const tiwngWMs = samplesToMs(tiwng.segments[2].end_smp - tiwng.segments[2].start_smp);
    const tiwngNgMs = samplesToMs(tiwng.segments[3].end_smp - tiwng.segments[3].start_smp);
    expect(tiwngNucMs).toBeGreaterThan(tiwngWMs + tiwngNgMs);
    expect(tiwngWMs).toBeGreaterThan(90);
    expect(tiwngNgMs).toBeGreaterThan(90);

    const rawk = compileSingleSyllableAtDuration('乐', 'rˤawk̚', 667);
    const rawkWMs = samplesToMs(rawk.segments[2].end_smp - rawk.segments[2].start_smp);
    const rawkKMs = samplesToMs(rawk.segments[3].end_smp - rawk.segments[3].start_smp);
    expect(rawkWMs).toBeGreaterThan(150);
    expect(rawkKMs).toBeLessThanOrEqual(55);

    // Cantonese vowel-length contrast (`saːm` vs `sɐm`): both keep generous `-m`, with `aː` keeping slightly more nucleus share
    const yueLong = compileSingleSyllableAtDuration('三', 'saːm', 667, { readingStandard: 'builtin:yue-full' });
    const yueShort = compileSingleSyllableAtDuration('心', 'sɐm', 667, { readingStandard: 'builtin:yue-full' });
    const longMMs = samplesToMs(yueLong.segments[2].end_smp - yueLong.segments[2].start_smp);
    const shortMMs = samplesToMs(yueShort.segments[2].end_smp - yueShort.segments[2].start_smp);
    expect(longMMs).toBeGreaterThan(150);
    expect(shortMMs).toBeGreaterThan(longMMs);

    // Direct resolveArrangerSegmentTiming check: entering-tone stop omits preserve_preferred_ms, non-stop sets it
    const kPoses = buildSegmentsForSyllable('k1', ['x', 'ɨ', 'k̚'], 0, msToSamples(1333), 'JD2');
    const kRes = resolveArrangerSegmentTiming({
      poses: kPoses,
      spanMs: 1333,
      bpm: 90,
      breath: false,
      anticipates: true,
      leadMs: 75,
      rowIpa: 'xɨk̚',
    });
    expect(kRes.segments[2].preferred_ms).toBeLessThanOrEqual(65);
    expect(kRes.segments[2].preserve_preferred_ms).toBeUndefined();

    const wPoses = buildSegmentsForSyllable('w1', ['s̙', 'e', 'w'], 0, msToSamples(1333), 'JD2');
    const wRes = resolveArrangerSegmentTiming({
      poses: wPoses,
      spanMs: 1333,
      bpm: 90,
      breath: false,
      anticipates: true,
      leadMs: 75,
      rowIpa: 's̙ew',
    });
    expect(wRes.segments[2].preferred_ms).toBeGreaterThan(350);
    expect(wRes.segments[2].preserve_preferred_ms).toBe(true);
  });

  it('skips Mandarin Text2Prosody patching for Sinitic dialect Hanzi rows (language="ipa")', async () => {
    const patches = await predictArrangerPhoneDurations(
      [
        { char: '头', ipa: 'tʰau˨˦', language: 'ipa' },
        { char: '客', ipa: 'kʰek̚˧˨', language: 'ipa' },
      ],
      '头客',
      'JD2',
      { bpm: 90, primaryLang: 'zh' },
    );
    expect(patches.size).toBe(0);
  });

  it('allows dragging stop/affricate phone boundaries in both directions without ratchet-locking', () => {
    // 1. Unaspirated voiced affricate onset: 时 [dʑɨ˨] on a 167 ms note (mirrors screenshot)
    const shiInit = compileSingleSyllableAtDuration('时', 'dʑɨ˨', 167);
    const [dzInit, vowInit] = shiInit.segments;
    const initLimits = phoneBoundaryLimits(dzInit, vowInit);
    // Must allow shortening dʑ down to 11 ms rigid stop floor (NOT locked at its current ~87 ms width!)
    expect(samplesToMs(initLimits.minSmp - dzInit.start_smp)).toBeCloseTo(11, 1);
    expect(initLimits.minSmp).toBeLessThan(vowInit.start_smp - msToSamples(40));

    // Stretch dʑ right to ~130 ms, then drag it back left to ~40 ms
    const commonOpts = {
      clipId: 'clip_shi_drag',
      speakerId: 'v1',
      speaker: 'JD2',
      bpm: 90,
      tonic: 'C3' as const,
      readingStandard: 'builtin:ltc-unt',
      referenceHz: 220,
      leadEnabled: true,
      leadMs: 75,
      biasMs: 0,
      dampingRate: 28,
      vibrato: false,
    };
    const makeShiRoll = (phoneBoundaries?: ReturnType<typeof buildEditedPhoneBoundaries>) => {
      const lead = msToSamples(180);
      const dur = msToSamples(167);
      return {
        ok: true,
        issueMsg: '',
        notes: [{ rowIdx: 0, hz: 261.63, startSmp: lead, endSmp: lead + dur, dynamic: 0, pressurePa: 800 }],
        endSmp: lead + dur,
        voice: {
          rows: [{ char: '时', ipa: 'dʑɨ˨', phraseEnd: true, phoneBoundaries }],
          lyricsText: '时',
          fullScoreStr: '《1》',
        },
      };
    };

    const stretchedBounds = buildEditedPhoneBoundaries('dʑɨ˨', shiInit.segments, 1, dzInit.start_smp + msToSamples(130));
    const stretchedRes = compileArrangement(makeShiRoll(stretchedBounds), commonOpts);
    expect(stretchedRes.clip).toBeDefined();
    const [dzLong, vowShort] = stretchedRes.clip!.syllables.syl_1.segments;
    expect(samplesToMs(dzLong.end_smp - dzLong.start_smp)).toBeCloseTo(130, 0);

    // Even after stretching to 130 ms, minSmp must stay at 11 ms (no ratchet lock!)
    const longLimits = phoneBoundaryLimits(dzLong, vowShort);
    expect(samplesToMs(longLimits.minSmp - dzLong.start_smp)).toBeCloseTo(11, 1);

    const shortenedBounds = buildEditedPhoneBoundaries('dʑɨ˨', stretchedRes.clip!.syllables.syl_1.segments, 1, dzLong.start_smp + msToSamples(40));
    const shortenedRes = compileArrangement(makeShiRoll(shortenedBounds), commonOpts);
    expect(shortenedRes.clip).toBeDefined();
    const [dzShort, vowLong] = shortenedRes.clip!.syllables.syl_1.segments;
    expect(samplesToMs(dzShort.end_smp - dzShort.start_smp)).toBeCloseTo(40, 0);
    expect(samplesToMs(vowLong.end_smp - vowLong.start_smp)).toBeCloseTo(127, 0);
    expect(dzShort.stop_timing?.closure_ms).toBeGreaterThanOrEqual(10);
    expect(dzShort.stop_timing?.release_ms).toBeGreaterThanOrEqual(1);

    // 2. Entering-tone stop coda: 客 [xɨk̚] must allow dragging boundary right to shorten k̚ down to 11 ms
    const keSyl = compileSingleSyllableAtDuration('客', 'xɨk̚', 333);
    const [, keVow, keStop] = keSyl.segments;
    const keLimits = phoneBoundaryLimits(keVow, keStop);
    expect(samplesToMs(keStop.end_smp - keLimits.maxSmp)).toBeCloseTo(11, 1);
    expect(keLimits.maxSmp).toBeGreaterThan(keStop.start_smp + msToSamples(15));

    // 3. Aspirated affricate onset: 曲 [tɕʰy] allows shortening down to 16 ms (10 closure + 1 release + 5 aspiration)
    const quSyl = compileSingleSyllableAtDuration('曲', 'tɕʰy', 333);
    const [quOnset, quVow] = quSyl.segments;
    const quLimits = phoneBoundaryLimits(quOnset, quVow);
    expect(samplesToMs(quLimits.minSmp - quOnset.start_smp)).toBeCloseTo(16, 1);
    expect(quLimits.minSmp).toBeLessThan(quVow.start_smp - msToSamples(30));

    // 4. Explicitly locked stop_timing still preserves its current width
    const lockedStop = { ...dzLong, stop_timing: { ...dzLong.stop_timing!, locked: true } };
    expect(minPhoneSmp(lockedStop)).toBe(lockedStop.end_smp - lockedStop.start_smp);
  });

  it('keeps ATR/RTR affricates unified (t̙s̙ʰ/t̙s̙/d̙z̙) with full stop_timing and rejects opposing tongue-root marks', () => {
    expect(splitPhoneNotation('t̙s̙ʰet̚˦')).toEqual(['t̙s̙ʰ', 'e', 't̚']);
    expect(splitPhoneNotation('d̙z̙əw˨')).toEqual(['d̙z̙', 'ə', 'w']);
    expect(splitPhoneNotation('t̙s̙ɑk̚˦')).toEqual(['t̙s̙', 'ɑ', 'k̚']);
    expect(splitPhoneNotation('t̙s̙ʰwən˦')).toEqual(['t̙s̙ʰ', 'w', 'ə', 'n']);
    expect(splitPhoneNotation('d̙z̙wɑ˨˥')).toEqual(['d̙z̙', 'w', 'ɑ']);
    expect(splitPhoneNotation('t̘s̘a')).toEqual(['t̘s̘', 'a']);
    // Plain stop + vowel and opposing ATR/RTR marks must NOT merge
    expect(splitPhoneNotation('t̙ɑ˦')).toEqual(['t̙', 'ɑ']);
    expect(splitPhoneNotation('t̘s̙a')).toEqual(['t̘', 's̙', 'a']);

    expect(phoneTraits('t̙s̙ʰ')).toMatchObject({ affricate: true, stop: true, aspirated: true, voiced: false });
    expect(phoneTraits('d̙z̙')).toMatchObject({ affricate: true, stop: true, aspirated: false, voiced: true });

    const qie = compileSingleSyllableAtDuration('切', 't̙s̙ʰet̚˦', 463);
    expect(qie.ipa).toEqual(['t̙s̙ʰ', 'e', 't̚']);
    expect(qie.segments[0].stop_timing?.closure_ms).toBeGreaterThanOrEqual(10);
    expect(qie.segments[0].stop_timing?.aspiration_ms).toBeGreaterThanOrEqual(25);
    expect(samplesToMs(qie.segments[2].end_smp - qie.segments[2].start_smp)).toBeLessThanOrEqual(45);

    const cao = compileSingleSyllableAtDuration('嘈', 'd̙z̙əw˨', 659);
    expect(cao.ipa).toEqual(['d̙z̙', 'ə', 'w']);
    expect(cao.segments[0].stop_timing?.release_ms).toBeGreaterThanOrEqual(15);
    expect(samplesToMs(cao.segments[2].end_smp - cao.segments[2].start_smp)).toBeGreaterThan(180);
  });

  it('preserves crisp voiced/compound onsets on 167 ms 16th-note runs without next-syllable fricative swallowing', () => {
    const durSmp = msToSamples(167);
    const lead = msToSamples(160);
    const rows = [
      { char: '别', ipa: 'bɹet̚˨' },
      { char: '荻', ipa: 'd̙ek̚˨' },
      { char: '花', ipa: 'χwaˤ˦' },
      { char: '琶', ipa: 'b̙aˤ˨' },
      { char: '声', ipa: 'ɕaŋ˦' },
      { char: '尽', ipa: 'dzin˨˥' },
      { char: '心', ipa: 'sim˦', phraseEnd: true },
    ];
    const notes = rows.map((_, rowIdx) => ({
      rowIdx,
      hz: 261.63,
      startSmp: lead + rowIdx * durSmp,
      endSmp: lead + (rowIdx + 1) * durSmp,
      dynamic: 0,
      pressurePa: 800,
    }));
    const res = compileArrangement(
      { ok: true, issueMsg: '', notes, endSmp: lead + rows.length * durSmp, voice: { rows, lyricsText: rows.map((r) => r.char).join(''), fullScoreStr: '' } },
      {
        clipId: 'clip_fast_clarity',
        speakerId: 'v1',
        speaker: 'JD2',
        bpm: 90,
        tonic: 'G3',
        readingStandard: 'builtin:ltc-unt',
        referenceHz: 165,
        leadEnabled: true,
        leadMs: 80,
        biasMs: 0,
        dampingRate: 52,
        vibrato: false,
      },
    );
    expect(res.clip).toBeDefined();
    const syls = res.clip!.syllable_order.map((id) => res.clip!.syllables[id]);

    // Compound onset `b + ɹ` in 别 must keep an audible bilabial burst (>= 22 ms, release >= 4 ms)
    const bieB = syls[0].segments[0];
    expect(samplesToMs(bieB.end_smp - bieB.start_smp)).toBeGreaterThanOrEqual(22);
    expect(bieB.stop_timing?.release_ms ?? 0).toBeGreaterThanOrEqual(4);

    // Rapid 16th-note voiced-onset syllables followed by voiceless fricatives (`荻→花`, `琶→声`, `尽→心`)
    // must keep >= 110 ms total duration and crisp >= 32 ms voiced stop/affricate onsets
    for (const idx of [1, 3, 5]) {
      const syl = syls[idx];
      const totMs = samplesToMs(syl.end_smp - syl.start_smp);
      const onsetSeg = syl.segments[0];
      const onsetMs = samplesToMs(onsetSeg.end_smp - onsetSeg.start_smp);
      expect(totMs, `${syl.text} total >= 110ms`).toBeGreaterThanOrEqual(110);
      expect(onsetMs, `${syl.text} onset >= 32ms`).toBeGreaterThanOrEqual(32);
      expect(onsetSeg.stop_timing?.release_ms ?? 0, `${syl.text} release >= 4ms`).toBeGreaterThanOrEqual(4);
    }
  });
});
