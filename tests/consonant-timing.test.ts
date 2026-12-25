import { describe, expect, it } from 'vitest';
import {
  msToSamples,
  samplesToMs,
  type Clip,
  type F0PinSegment,
  type PhonationAnchor,
} from '@vocalcut/core';
import {
  applySpeechTimingPolicy,
  captureSpeechTimingSkeleton,
  DEFAULT_CONSONANT_FLOOR,
  DEFAULT_EQUAL_SYLLABLE_DURATION,
  isAspiratedOrFricativePhone,
  validateConsonantFloorMs,
  validateConsonantFloorRatioPct,
  validateEqualSyllableBaseMs,
} from '@/data/consonant-timing';
import { buildSpeechProsodyClipData, type ProsodyPredictionPayload } from '@/data/prosody-model';
import { speechRateToDurationScale, speechStopTiming } from '@/data/speech-timing';
import { compileRuleSentenceSync } from '@/components/research/rule-sentence-compiler';
import { compileArrangement } from '@/components/studio/arranger-compile';

const SHORT_OBSTRUENT_PREDICTION: ProsodyPredictionPayload = {
  ok: true,
  syllables: [
    { id: 'syl_1', text: '曲', tone: '214', candidates: [{ ipa_display: 'tɕʰy' }] },
    { id: 'syl_2', text: '先', tone: '55', candidates: [{ ipa_display: 'ɕiɛn' }] },
    { id: 'syl_3', text: '马', tone: '214', candidates: [{ ipa_display: 'ma' }] },
  ],
  keyframes: [
    { ipa: 'tɕ', duration_ms: 15, f0_hz: 210, role: 'closure', syl_id: 'syl_1' },
    { ipa: 'tɕʰ', duration_ms: 15, f0_hz: 210, role: 'aspiration', syl_id: 'syl_1' },
    { ipa: 'y', duration_ms: 170, f0_hz: 205, role: 'nucleus', syl_id: 'syl_1' },
    { ipa: 'sil', duration_ms: 180, f0_hz: 205, role: 'silence', syl_id: '' },
    { ipa: 'ɕ', duration_ms: 30, f0_hz: 220, role: 'onset', syl_id: 'syl_2' },
    { ipa: 'i', duration_ms: 60, f0_hz: 222, role: 'onset', syl_id: 'syl_2' },
    { ipa: 'ɛ', duration_ms: 120, f0_hz: 225, role: 'nucleus', syl_id: 'syl_2' },
    { ipa: 'n', duration_ms: 90, f0_hz: 220, role: 'coda', syl_id: 'syl_2' },
    { ipa: 'm', duration_ms: 60, f0_hz: 195, role: 'onset', syl_id: 'syl_3' },
    { ipa: 'a', duration_ms: 130, f0_hz: 190, role: 'nucleus', syl_id: 'syl_3' },
  ],
  f0_knots: [
    { t: 0.05, hz: 210 },
    { t: 0.2, hz: 205 },
    { t: 0.55, hz: 225 },
    { t: 0.85, hz: 190 },
  ],
};

function buildTestSpeechClip(): {
  clip: Clip;
  anchors: Record<string, PhonationAnchor>;
  pins: F0PinSegment[];
} {
  const data = buildSpeechProsodyClipData(SHORT_OBSTRUENT_PREDICTION, 'JD2', 1);
  const clip: Clip = {
    id: 'clip_timing_test',
    kind: 'phrase',
    voice_id: 'voice_1',
    start_smp: 0,
    end_smp: data.totalSmp,
    variants: ['synth'],
    active_variant: 'synth',
    syllable_order: data.syllableOrder,
    syllables: data.syllables,
  };
  const anchors: Record<string, PhonationAnchor> = {
    a1: { id: 'a1', t_smp: data.syllables.syl_2.start_smp, regime: 'breathy', blend: 0.8 },
  };
  const pins: F0PinSegment[] = [
    { id: 'prosody-1', start_smp: 0, end_smp: data.totalSmp, points: data.pitch, transition_ms: 25, exit_fit_ms: 30 },
  ];
  return { clip, anchors, pins };
}

describe('consonant floor & equal syllable duration timing controls', () => {
  it('defaults both consonant floor and equal-duration mode to OFF', () => {
    expect(DEFAULT_CONSONANT_FLOOR.mode).toBe('off');
    expect(DEFAULT_EQUAL_SYLLABLE_DURATION.enabled).toBe(false);
    expect(DEFAULT_EQUAL_SYLLABLE_DURATION.baseMs).toBe(250);
  });

  it('matches aspirated stops/affricates and fricatives while excluding unaspirated stops, sonorants, vowels, and lowered approximants', () => {
    for (const phone of ['pʰ', 'tʰ', 'kʰ', 'tsʰ', 'tʂʰ', 'tɕʰ', 't͡ɕʰ', 'bʱ', 'f', 'v', 's', 'z', 'ʂ', 'ʐ', 'ɕ', 'ʃ', 'θ', 'x', 'h', 'ɬ']) {
      expect(isAspiratedOrFricativePhone(phone), phone).toBe(true);
    }
    for (const phone of ['p', 't', 'k', 'b', 'd', 'ɡ', 'ts', 'tʂ', 'tɕ', 'm', 'n', 'ŋ', 'l', 'j', 'w', 'ɹ', 'a', 'i', 'y', 'ə', 'ɿ', 'ʅ', 'β̞', 'ð̞', 'ɣ̞', 'sil', '']) {
      expect(isAspiratedOrFricativePhone(phone), phone).toBe(false);
    }
  });

  it('rejects out-of-range timing parameters with standard out_of_range errors (no silent clamping)', () => {
    expect(validateConsonantFloorMs(65).ok).toBe(true);
    const badMs = validateConsonantFloorMs(5);
    expect(badMs.ok).toBe(false);
    if (!badMs.ok) expect(badMs.error.code).toBe('out_of_range');

    expect(validateConsonantFloorRatioPct(30).ok).toBe(true);
    const badRatio = validateConsonantFloorRatioPct(85);
    expect(badRatio.ok).toBe(false);
    if (!badRatio.ok) expect(badRatio.error.code).toBe('out_of_range');

    expect(validateEqualSyllableBaseMs(250).ok).toBe(true);
    const badEqual = validateEqualSyllableBaseMs(40);
    expect(badEqual.ok).toBe(false);
    if (!badEqual.ok) expect(badEqual.error.code).toBe('out_of_range');
  });

  it('enforces minimum duration (ms) and minimum ratio (%) on aspirated/fricative consonants in arranger fast-note passages', () => {
    // Mirrors《琵琶行》Bar 15–16 at 90 BPM: 未(167ms) 成(167ms) 曲(333ms) 先(333ms) 情(833ms)
    const bpm = 90;
    const spb = Math.round((48000 * 60) / bpm); // 32000 smp = 666.67 ms per beat
    const lead = msToSamples(105);
    const rows = [
      { char: '未', ipa: 'wei', phraseEnd: false },
      { char: '成', ipa: 'tʂʰəŋ', phraseEnd: false },
      { char: '曲', ipa: 'tɕʰy', phraseEnd: false },
      { char: '先', ipa: 'ɕiɛn', phraseEnd: false },
      { char: '情', ipa: 'tɕʰiŋ', phraseEnd: true },
    ];
    const beats = [0.25, 0.25, 0.5, 0.5, 1.25];
    let cur = lead;
    const notes = beats.map((b, rowIdx) => {
      const dur = Math.round(b * spb);
      const item = { rowIdx, hz: 330, startSmp: cur, endSmp: cur + dur, dynamic: 0, pressurePa: 800 };
      cur += dur;
      return item;
    });
    const roll = {
      ok: true,
      issueMsg: '',
      voice: { rows, lyricsText: '未成曲先情', fullScoreStr: '' },
      notes,
      endSmp: cur,
    };
    const baseOpts = {
      clipId: 'arr_test',
      speakerId: 'voice_1',
      speaker: 'JD2',
      bpm,
      tonic: 'E3' as const,
      referenceHz: 220,
      leadEnabled: true,
      leadMs: 75,
      biasMs: 0,
      dampingRate: 60,
      vibrato: false,
    };

    // 1. mode='off' matches omitted consonantFloor identically
    const offDefault = compileArrangement(roll, baseOpts);
    const offExplicit = compileArrangement(roll, { ...baseOpts, consonantFloor: { ...DEFAULT_CONSONANT_FLOOR } });
    expect(offDefault.clip).toBeDefined();
    expect(offExplicit.clip).toBeDefined();
    expect(offExplicit.clip!.syllables.syl_3.segments[0].end_smp - offExplicit.clip!.syllables.syl_3.segments[0].start_smp)
      .toBe(offDefault.clip!.syllables.syl_3.segments[0].end_smp - offDefault.clip!.syllables.syl_3.segments[0].start_smp);

    // 2. min_ms=85 keeps tʂʰ (成), tɕʰ (曲), ɕ (先), tɕʰ (情) >= 85 ms with valid stop_timing and non-overlapping segments
    const flooredMs = compileArrangement(roll, {
      ...baseOpts,
      consonantFloor: { mode: 'min_ms', minMs: 85, minRatioPct: 25 },
    });
    expect(flooredMs.clip).toBeDefined();
    const clipMs = flooredMs.clip!;
    for (const sid of ['syl_2', 'syl_3', 'syl_4', 'syl_5']) {
      const onset = clipMs.syllables[sid].segments[0];
      const durMs = samplesToMs(onset.end_smp - onset.start_smp);
      expect(durMs, `${sid} (${onset.ipa})`).toBeGreaterThanOrEqual(84.5);
      if (onset.stop_timing) {
        expect(onset.stop_timing.closure_ms).toBeGreaterThanOrEqual(10);
        expect(onset.stop_timing.release_ms).toBeGreaterThanOrEqual(1);
        expect(onset.stop_timing.release_ms).toBeLessThanOrEqual(50);
        expect(onset.stop_timing.aspiration_ms).toBeGreaterThan(0);
      }
    }
    // Verify strictly contiguous non-overlapping segments across syllables
    let prevEnd = 0;
    for (const sid of clipMs.syllable_order) {
      const syl = clipMs.syllables[sid];
      expect(syl.start_smp).toBeGreaterThanOrEqual(prevEnd);
      let segCur = syl.start_smp;
      for (const seg of syl.segments) {
        expect(seg.start_smp).toBe(segCur);
        expect(seg.end_smp).toBeGreaterThan(seg.start_smp);
        segCur = seg.end_smp;
      }
      prevEnd = syl.end_smp;
    }

    // 3. min_ratio=30% gives 曲 (333 ms note) and 先 (333 ms note) >= ~100 ms onsets
    const flooredRatio = compileArrangement(roll, {
      ...baseOpts,
      consonantFloor: { mode: 'min_ratio', minMs: 65, minRatioPct: 30 },
    });
    expect(flooredRatio.clip).toBeDefined();
    const quOnsetMs = samplesToMs(
      flooredRatio.clip!.syllables.syl_3.segments[0].end_smp - flooredRatio.clip!.syllables.syl_3.segments[0].start_smp,
    );
    const xianOnsetMs = samplesToMs(
      flooredRatio.clip!.syllables.syl_4.segments[0].end_smp - flooredRatio.clip!.syllables.syl_4.segments[0].start_smp,
    );
    expect(quOnsetMs).toBeGreaterThanOrEqual(99);
    expect(xianOnsetMs).toBeGreaterThanOrEqual(99);

    // 4. Works with consonant lead OFF (`onset_on_beat`) as well
    const noLeadMs = compileArrangement(roll, {
      ...baseOpts,
      leadEnabled: false,
      consonantFloor: { mode: 'min_ms', minMs: 80, minRatioPct: 25 },
    });
    expect(noLeadMs.clip).toBeDefined();
    expect(
      samplesToMs(noLeadMs.clip!.syllables.syl_3.segments[0].end_smp - noLeadMs.clip!.syllables.syl_3.segments[0].start_smp),
    ).toBeGreaterThanOrEqual(79.5);
  });

  it('enforces consonant min_ms and min_ratio in speech synthesis while warping F0 pins and phonation anchors', () => {
    const { clip, anchors, pins } = buildTestSpeechClip();
    const skeleton = captureSpeechTimingSkeleton(clip, 1);

    // 1. min_ms = 80 raises short tɕʰ (30 ms) and ɕ (30 ms) to >= 80 ms without altering m (60 ms)
    const msRes = applySpeechTimingPolicy(
      clip,
      { phonation_anchors: anchors, f0_pins: pins },
      {
        consonantFloor: { mode: 'min_ms', minMs: 80, minRatioPct: 25 },
        equalDuration: { enabled: false, baseMs: 250 },
        rateScale: 1,
        skeleton,
        durationFactor: 1,
      },
    );
    const tshSeg = msRes.clip.syllables.syl_1.segments[0];
    const xSeg = msRes.clip.syllables.syl_2.segments[0];
    const mSeg = msRes.clip.syllables.syl_3.segments[0];
    expect(samplesToMs(tshSeg.end_smp - tshSeg.start_smp)).toBeGreaterThanOrEqual(79.5);
    expect(samplesToMs(xSeg.end_smp - xSeg.start_smp)).toBeGreaterThanOrEqual(79.5);
    expect(samplesToMs(mSeg.end_smp - mSeg.start_smp)).toBeCloseTo(60, 0);
    expect(tshSeg.stop_timing?.aspiration_ms).toBeGreaterThan(20);
    expect(msRes.retimed.f0_pins[0].end_smp).toBe(msRes.clip.end_smp);

    // 2. min_ratio = 35% raises tɕʰ (syl_1 = 200 ms -> 70 ms) and ɕ (syl_2 = 300 ms -> 105 ms)
    const ratioRes = applySpeechTimingPolicy(
      clip,
      { phonation_anchors: anchors, f0_pins: pins },
      {
        consonantFloor: { mode: 'min_ratio', minMs: 65, minRatioPct: 35 },
        equalDuration: { enabled: false, baseMs: 250 },
        rateScale: 1,
        skeleton,
        durationFactor: 1,
      },
    );
    const syl1Dur = ratioRes.clip.syllables.syl_1.end_smp - ratioRes.clip.syllables.syl_1.start_smp;
    const syl1Onset = ratioRes.clip.syllables.syl_1.segments[0].end_smp - ratioRes.clip.syllables.syl_1.segments[0].start_smp;
    expect(syl1Onset / syl1Dur).toBeGreaterThanOrEqual(0.345);

    const syl2Dur = ratioRes.clip.syllables.syl_2.end_smp - ratioRes.clip.syllables.syl_2.start_smp;
    const syl2Onset = ratioRes.clip.syllables.syl_2.segments[0].end_smp - ratioRes.clip.syllables.syl_2.start_smp;
    expect(syl2Onset / syl2Dur).toBeGreaterThanOrEqual(0.345);
  });

  it('forces exact equal syllable durations scaled by speech rate, preserves pauses, and restores natural timing when turned OFF', () => {
    const { clip, anchors, pins } = buildTestSpeechClip();
    const skeleton = captureSpeechTimingSkeleton(clip, 1);
    const origPauseSmp = clip.syllables.syl_2.start_smp - clip.syllables.syl_1.end_smp;
    expect(samplesToMs(origPauseSmp)).toBeCloseTo(180, 0);

    // 1. Equal duration ON at 1.0x -> every syllable strictly 250 ms, pause still 180 ms
    const eq1x = applySpeechTimingPolicy(
      clip,
      { phonation_anchors: anchors, f0_pins: pins },
      {
        consonantFloor: { mode: 'off', minMs: 65, minRatioPct: 25 },
        equalDuration: { enabled: true, baseMs: 250 },
        rateScale: speechRateToDurationScale(1),
        skeleton,
        durationFactor: 1,
      },
    );
    const expected1xSmp = msToSamples(250);
    for (const sid of eq1x.clip.syllable_order) {
      const syl = eq1x.clip.syllables[sid];
      expect(syl.end_smp - syl.start_smp).toBe(expected1xSmp);
    }
    expect(eq1x.clip.syllables.syl_2.start_smp - eq1x.clip.syllables.syl_1.end_smp).toBe(origPauseSmp);
    expect(eq1x.retimed.phonation_anchors.a1.t_smp).toBe(eq1x.clip.syllables.syl_2.start_smp);

    // 2. Speech rate 2.0x with equal duration ON -> every syllable strictly 125 ms, pause scales to 90 ms
    const eq2x = applySpeechTimingPolicy(
      eq1x.clip,
      eq1x.retimed,
      {
        consonantFloor: { mode: 'off', minMs: 65, minRatioPct: 25 },
        equalDuration: { enabled: true, baseMs: 250 },
        rateScale: speechRateToDurationScale(2),
        skeleton,
        durationFactor: speechRateToDurationScale(2) / speechRateToDurationScale(1),
      },
    );
    const expected2xSmp = msToSamples(125);
    for (const sid of eq2x.clip.syllable_order) {
      const syl = eq2x.clip.syllables[sid];
      expect(syl.end_smp - syl.start_smp).toBe(expected2xSmp);
    }
    expect(samplesToMs(eq2x.clip.syllables.syl_2.start_smp - eq2x.clip.syllables.syl_1.end_smp)).toBeCloseTo(90, 0);

    // 3. Equal duration combined with consonant min_ms=100 at 2.0x (125 ms target -> raised uniformly so ɕ+i+ɛ+n all fit)
    const combined = applySpeechTimingPolicy(
      eq1x.clip,
      eq1x.retimed,
      {
        consonantFloor: { mode: 'min_ms', minMs: 100, minRatioPct: 25 },
        equalDuration: { enabled: true, baseMs: 250 },
        rateScale: speechRateToDurationScale(2),
        skeleton,
        durationFactor: speechRateToDurationScale(2) / speechRateToDurationScale(1),
      },
    );
    const uniformCombinedSmp = combined.clip.syllables.syl_1.end_smp - combined.clip.syllables.syl_1.start_smp;
    for (const sid of combined.clip.syllable_order) {
      const syl = combined.clip.syllables[sid];
      expect(syl.end_smp - syl.start_smp).toBe(uniformCombinedSmp);
    }
    expect(samplesToMs(combined.clip.syllables.syl_1.segments[0].end_smp - combined.clip.syllables.syl_1.segments[0].start_smp))
      .toBeGreaterThanOrEqual(99.5);
    expect(samplesToMs(combined.clip.syllables.syl_2.segments[0].end_smp - combined.clip.syllables.syl_2.segments[0].start_smp))
      .toBeGreaterThanOrEqual(99.5);

    // 4. Turning equal duration OFF at 1.0x restores exact original natural syllable durations via skeleton
    const restored = applySpeechTimingPolicy(
      eq1x.clip,
      eq1x.retimed,
      {
        consonantFloor: { mode: 'off', minMs: 65, minRatioPct: 25 },
        equalDuration: { enabled: false, baseMs: 250 },
        rateScale: 1,
        skeleton,
        durationFactor: 1,
      },
    );
    for (const sid of clip.syllable_order) {
      expect(restored.clip.syllables[sid].start_smp).toBe(clip.syllables[sid].start_smp);
      expect(restored.clip.syllables[sid].end_smp).toBe(clip.syllables[sid].end_smp);
    }
  });

  it('switches min_ratio to absolute minMs on long syllables/notes so single fricatives or aspirates never bloat', () => {
    // 1. Arranger long note (833 ms): `情 tɕʰiŋ` under min_ratio=30% falls back to minMs=65 rather than 250 ms
    const bpm = 90;
    const spb = Math.round((48000 * 60) / bpm);
    const lead = msToSamples(105);
    const noteDur = Math.round(1.25 * spb); // 833 ms > 500 ms
    const roll = {
      ok: true,
      issueMsg: '',
      voice: { rows: [{ char: '情', ipa: 'tɕʰiŋ', phraseEnd: true }], lyricsText: '情', fullScoreStr: '' },
      notes: [{ rowIdx: 0, hz: 330, startSmp: lead, endSmp: lead + noteDur, dynamic: 0, pressurePa: 800 }],
      endSmp: lead + noteDur,
    };
    const res = compileArrangement(roll, {
      clipId: 'long_note_floor',
      speakerId: 'voice_1',
      speaker: 'JD2',
      bpm,
      tonic: 'E3' as const,
      referenceHz: 220,
      leadEnabled: true,
      leadMs: 75,
      biasMs: 0,
      dampingRate: 60,
      vibrato: false,
      consonantFloor: { mode: 'min_ratio', minMs: 75, minRatioPct: 30 },
    });
    expect(res.clip).toBeDefined();
    const onset = res.clip!.syllables.syl_1.segments[0];
    const onsetMs = samplesToMs(onset.end_smp - onset.start_smp);
    expect(onsetMs).toBeGreaterThanOrEqual(74.5);
    expect(onsetMs).toBeLessThan(180);

    // 2. Speech multi-phone long compound word (1700 ms, 3 × h): falls back to minMs=75 so h never balloons to 480 ms
    const phones = Array.from('huiniauwihamakitʃikihuk');
    let cur = 0;
    const segs = phones.map((ipa, i) => {
      const dur = msToSamples(75);
      const seg = {
        id: `seg_${i}`,
        ipa,
        role: (i === 0 ? 'onset' : 'nucleus') as 'onset' | 'nucleus',
        start_smp: cur,
        end_smp: cur + dur,
        voiced: ipa !== 'h' && ipa !== 'k' && ipa !== 't' && ipa !== 'ʃ',
        elastic: 'aeiouɨ'.includes(ipa),
      };
      cur += dur;
      return seg;
    });
    const longClip: Clip = {
      id: 'long_word_test',
      kind: 'phrase',
      voice_id: 'voice_1',
      start_smp: 0,
      end_smp: cur,
      variants: ['synth'],
      active_variant: 'synth',
      syllable_order: ['syl_1'],
      syllables: {
        syl_1: {
          id: 'syl_1',
          text: '6',
          ipa: phones,
          anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
          start_smp: 0,
          end_smp: cur,
          nucleus_index: 1,
          segments: segs,
          targets: [],
          overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
          coda_release: 'released',
        },
      },
    };
    const out = applySpeechTimingPolicy(
      longClip,
      { phonation_anchors: {}, f0_pins: [] },
      {
        consonantFloor: { mode: 'min_ratio', minMs: 75, minRatioPct: 30 },
        equalDuration: { enabled: false, baseMs: 250 },
        rateScale: 1,
      },
    );
    const outSegs = out.clip.syllables.syl_1.segments;
    for (const seg of outSegs) {
      const durMs = samplesToMs(seg.end_smp - seg.start_smp);
      if (seg.ipa === 'h') {
        expect(durMs).toBeGreaterThanOrEqual(74.5);
        expect(durMs).toBeLessThan(130);
      } else {
        expect(durMs, `non-fricative ${seg.ipa} must not be crushed to 15ms`).toBeGreaterThanOrEqual(50);
      }
    }
  });

  it('never locks unspaced continuous direct_ipa ([pʰaɕi], [pʰatʰakʰatɕʰi˥˥], [stɹɛŋθs]) to 250 ms under auto or on equalDuration', () => {
    const emptyPersonal = {
      zh: new Map(), en: new Map(), ja: new Map(), ko: new Map(), yue: new Map(), ltc: new Map(), ipa: new Map(),
    };
    const cases: Array<{ text: string; minNaturalMs: number; minEqualOnMs: number }> = [
      { text: '[pʰaɕi]', minNaturalMs: 320, minEqualOnMs: 460 },
      { text: '[pʰaɕi˥˥]', minNaturalMs: 320, minEqualOnMs: 460 },
      { text: '[pʰatʰakʰatɕʰi˥˥]', minNaturalMs: 650, minEqualOnMs: 900 },
      { text: '[stɹɛŋθs]', minNaturalMs: 520, minEqualOnMs: 450 },
    ];
    for (const item of cases) {
      const compiled = compileRuleSentenceSync(item.text, {
        activeZhStd: 'Standard Chinese (Beijing)',
        personalByLang: emptyPersonal,
        speaker: 'JD2',
        rateScale: 1,
        fRef: 165,
        poseSetId: 'model',
        clipId: 'ipa_unspaced',
      })!;
      const clip: Clip = {
        id: 'ipa_unspaced',
        kind: 'phrase',
        voice_id: 'JD2',
        start_smp: 0,
        end_smp: compiled.totalSmp,
        variants: ['synth'],
        active_variant: 'synth',
        syllable_order: compiled.syllableOrder,
        syllables: compiled.syllables,
      };
      const autoRes = applySpeechTimingPolicy(
        clip,
        { phonation_anchors: {}, f0_pins: [] },
        {
          aspirationGuard: true,
          equalDuration: { enabled: false, baseMs: 250, mode: 'auto' },
          syllableSourceKinds: compiled.syllableSourceKinds,
          neuralSyllableIds: [],
          rateScale: 1,
        },
      );
      const autoDurMs = samplesToMs(autoRes.clip.end_smp - autoRes.clip.start_smp);
      expect(autoRes.effectiveEqualSyllableMs).toBeUndefined();
      expect(autoDurMs, `${item.text} under auto must keep natural duration`).toBeGreaterThanOrEqual(item.minNaturalMs);

      const onRes = applySpeechTimingPolicy(
        clip,
        { phonation_anchors: {}, f0_pins: [] },
        {
          aspirationGuard: true,
          equalDuration: { enabled: true, baseMs: 250, mode: 'on' },
          syllableSourceKinds: compiled.syllableSourceKinds,
          neuralSyllableIds: [],
          rateScale: 1,
        },
      );
      const onDurMs = samplesToMs(onRes.clip.end_smp - onRes.clip.start_smp);
      expect(onDurMs, `${item.text} under equal=on must scale by multi-syllable/cluster span`).toBeGreaterThanOrEqual(item.minEqualOnMs);
    }

    // Smooth speechStopTiming across 55..65 ms (zero cliff at 58 ms) and >= 20 ms closure on >= 64 ms aspirated stops
    const st56 = speechStopTiming('pʰ', 56);
    const st58 = speechStopTiming('pʰ', 58);
    const st64 = speechStopTiming('pʰ', 64);
    expect(Math.abs(st58.release_ms - st56.release_ms)).toBeLessThanOrEqual(4);
    expect(st64.closure_ms).toBeGreaterThanOrEqual(20);
    expect(st64.release_ms).toBeGreaterThanOrEqual(20);
    expect(st64.aspiration_ms).toBeGreaterThanOrEqual(20);
  });

  it('treats prevocalic medial aspirated stops in [apʰa] and [pʰatʰakʰatɕʰi] as onset (isCoda=false), while keeping final [sɑːtʰ] as coda', () => {
    const emptyPersonal = {
      zh: new Map(), en: new Map(), ja: new Map(), ko: new Map(), yue: new Map(), ltc: new Map(), ipa: new Map(),
    };
    const compileAndPolicy = (text: string, rate = 1.0, equalMode: 'auto' | 'on' = 'auto') => {
      const rateScale = speechRateToDurationScale(rate);
      const compiled = compileRuleSentenceSync(text, {
        activeZhStd: 'Standard Chinese (Beijing)',
        personalByLang: emptyPersonal,
        speaker: 'JD2',
        rateScale,
        fRef: 165,
        poseSetId: 'model',
        clipId: 'medial_coda_check',
      })!;
      const clip: Clip = {
        id: 'medial_coda_check',
        kind: 'phrase',
        voice_id: 'JD2',
        start_smp: 0,
        end_smp: compiled.totalSmp,
        variants: ['synth'],
        active_variant: 'synth',
        syllable_order: compiled.syllableOrder,
        syllables: compiled.syllables,
      };
      const timed = applySpeechTimingPolicy(
        clip,
        { phonation_anchors: {}, f0_pins: [] },
        {
          aspirationGuard: true,
          equalDuration: { enabled: equalMode === 'on', baseMs: 250, mode: equalMode },
          syllableSourceKinds: compiled.syllableSourceKinds,
          neuralSyllableIds: [],
          rateScale,
        },
      );
      return timed.clip.syllables[timed.clip.syllable_order[0]];
    };

    // 1. VCV [apʰa]: medial pʰ has a following vowel -> onset aspiration split (not coda 52% closure / 30 ms asp)
    const apha = compileAndPolicy('[apʰa]', 1.0, 'auto');
    const aphaPh = apha.segments[1];
    expect(aphaPh.ipa).toBe('pʰ');
    expect(aphaPh.stop_timing!.release_ms).toBeGreaterThanOrEqual(23);
    expect(aphaPh.stop_timing!.aspiration_ms).toBeGreaterThanOrEqual(45);
    expect(aphaPh.stop_timing!.aspiration_ms).toBeGreaterThan(aphaPh.stop_timing!.closure_ms);

    // 2. Unspaced multi-syllable [pʰatʰakʰatɕʰi]: ALL medial tʰ / kʰ / tɕʰ keep onset aspiration both under auto and equal=on
    for (const mode of ['auto', 'on'] as const) {
      const multi = compileAndPolicy('[pʰatʰakʰatɕʰi]', 1.0, mode);
      const aspSegs = multi.segments.filter((s) => ['pʰ', 'tʰ', 'kʰ', 'tɕʰ'].includes(s.ipa));
      expect(aspSegs).toHaveLength(4);
      for (const seg of aspSegs) {
        const st = seg.stop_timing!;
        expect(st.closure_ms, `${seg.ipa} (${mode}) closure`).toBeGreaterThanOrEqual(20);
        expect(st.release_ms, `${seg.ipa} (${mode}) release`).toBeGreaterThanOrEqual(seg.ipa === 'tɕʰ' ? 36 : 23);
        expect(st.aspiration_ms, `${seg.ipa} (${mode}) aspiration must stay >= 2 frames`).toBeGreaterThanOrEqual(seg.ipa === 'tɕʰ' ? 40 : 35);
        expect(st.aspiration_ms, `${seg.ipa} (${mode}) onset split has aspiration > closure`).toBeGreaterThan(st.closure_ms);
      }
    }

    // 3. True word-final coda [sɑːtʰ]: NO following vowel -> preserves coda split (longer closure, compact aspiration)
    const sath = compileAndPolicy('[sɑːtʰ]', 1.0, 'auto');
    const codaTh = sath.segments.at(-1)!;
    const codaDurMs = samplesToMs(codaTh.end_smp - codaTh.start_smp);
    const expectedCoda = speechStopTiming('tʰ', codaDurMs, { isCoda: true });
    const counterOnset = speechStopTiming('tʰ', codaDurMs, { isCoda: false });
    expect(codaTh.ipa).toBe('tʰ');
    expect(codaTh.stop_timing!.closure_ms).toBe(expectedCoda.closure_ms);
    expect(codaTh.stop_timing!.aspiration_ms).toBe(expectedCoda.aspiration_ms);
    expect(codaTh.stop_timing!.closure_ms).toBeGreaterThan(counterOnset.closure_ms);
    expect(codaTh.stop_timing!.aspiration_ms).toBeLessThan(counterOnset.aspiration_ms);
    expect(codaTh.stop_timing!.release_ms).toBeGreaterThanOrEqual(23);
    const longCoda = speechStopTiming('tʰ', 110, { isCoda: true });
    expect(longCoda.closure_ms).toBeGreaterThanOrEqual(54);
    expect(longCoda.closure_ms).toBeGreaterThan(longCoda.aspiration_ms);
  });
});
