import { describe, expect, it } from 'vitest';
import {
  msToSamples,
  retime,
  samplesToMs,
  type Clip,
  type SegmentAnchor,
  type Syllable,
} from '@vocalcut/core';
import { createInitialProject } from '@/stores/workbench';
import {
  parseLanguageBracketTag,
  reviewText,
} from '@vocalcut/g2p';
import {
  neuralSpanLookupIpa,
  parseIpaSuprasegmentals,
  phoneTraits,
  poseLookupIpa,
  resolveCodaReleaseForSyllable,
  splitPhoneNotation,
} from '@/data/ipa-segments';
import {
  CHECKED_RIME_DURATION_SCALE,
  RELEASED_PLOSIVE_MIN_RELEASE_MS,
  applyCheckedRimeShortening,
  aspiratedFricativeSplitMs,
  aspiratedNonStopFallbackSplitMs,
  classifySyllableSourceKind,
  isSiniticCheckedSyllable,
  speechPhoneDurations,
  speechStopTiming,
} from '@/data/speech-timing';
import {
  applySpeechTimingPolicy,
  captureSpeechTimingSkeleton,
  isAspiratedGuardPhone,
} from '@/data/consonant-timing';
import { buildAnnotationSynthesis } from '@/components/research/annotation-audio';
import { compileRuleSentenceSync } from '@/components/research/rule-sentence-compiler';
import { directiveToBracketLanguageTag } from '@/data/dictionary-registry';

const EMPTY_PERSONAL = {
  zh: new Map<string, string[]>(),
  en: new Map<string, string[]>(),
  ja: new Map<string, string[]>(),
  ko: new Map<string, string[]>(),
  yue: new Map<string, string[]>(),
  ltc: new Map<string, string[]>(),
  ipa: new Map<string, string[]>(),
};

function makeSimpleClip(syllables: Syllable[]): Clip {
  const map: Record<string, Syllable> = {};
  const order: string[] = [];
  for (const s of syllables) {
    order.push(s.id);
    map[s.id] = s;
  }
  const endSmp = syllables.length ? syllables[syllables.length - 1].end_smp : msToSamples(100);
  return {
    id: 'clip_a1_test',
    kind: 'phrase',
    voice_id: 'voice_1',
    start_smp: 0,
    end_smp: endSmp,
    variants: ['synth'],
    active_variant: 'synth',
    syllable_order: order,
    syllables: map,
  };
}

function buildSpansForClip(clip: Clip) {
  const proj = createInitialProject();
  const baseVoice = Object.values(proj.voices)[0];
  proj.voices = {
    ...proj.voices,
    voice_1: {
      ...baseVoice,
      id: 'voice_1',
      speaker: 'JD2',
      dimension: '3d',
      geometry: 'm10/r21',
      f0_ref_hz: 160,
    },
  };
  const fallback = {
    f0Hz: 160,
    tract: Array(19).fill(0),
    releaseTract: Array(19).fill(0),
    lipWidth: 1,
    larynxHeight: 0,
  };
  const res = buildAnnotationSynthesis(proj, clip, [], clip.start_smp, clip.end_smp, fallback, undefined, 'model');
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error('buildAnnotationSynthesis failed');
  const val = res.value as { articulation_spans?: Array<{ ipa: string; phase: string; voiced: boolean }> };
  return val.articulation_spans ?? [];
}

describe('A1: source classification, foreign bracket tags, and Sinitic checked discrimination', () => {
  it('recognizes untrained foreign bracket tags and separates text vs direct_ipa vs Sinitic dialect', () => {
    for (const tag of ['【法语】', '【德语】', '【俄语】', '【泰语】', '【越南语】', '【意大利语】', '【葡萄牙语】', '【fr】', '【de】']) {
      expect(parseLanguageBracketTag(tag), tag).toBe('other');
    }

    const frRows = reviewText('【法语】 bonjour [sɛt]', 'UntPhesoca严', new Map(), new Map());
    expect(frRows.length).toBeGreaterThanOrEqual(2);
    expect(frRows[0].inputOrigin).toBe('text');
    expect(frRows[0].bracketLangTag).toBe('other');
    expect(
      classifySyllableSourceKind({
        inputOrigin: frRows[0].inputOrigin,
        language: frRows[0].language,
        bracketLangTag: frRows[0].bracketLangTag,
      }),
    ).toBe('untrained_lang');

    const ipaRow = frRows.at(-1)!;
    expect(ipaRow.inputOrigin).toBe('direct_ipa');
    expect(ipaRow.bracketLangTag).toBe('other');
    expect(
      classifySyllableSourceKind({
        inputOrigin: ipaRow.inputOrigin,
        language: ipaRow.language,
        bracketLangTag: ipaRow.bracketLangTag,
      }),
    ).toBe('direct_ipa');

    expect(classifySyllableSourceKind({ inputOrigin: 'text', language: 'zh' })).toBe('trained_text');
    expect(classifySyllableSourceKind({ inputOrigin: 'text', language: 'en' })).toBe('trained_text');
    expect(classifySyllableSourceKind({ inputOrigin: 'text', language: 'ja' })).toBe('trained_text');
    expect(classifySyllableSourceKind({ inputOrigin: 'text', language: 'ko' })).toBe('trained_text');
    expect(classifySyllableSourceKind({ inputOrigin: 'text', language: 'yue' })).toBe('untrained_lang');
    expect(classifySyllableSourceKind({ inputOrigin: 'text', language: 'ipa', isSiniticDialect: true })).toBe('untrained_lang');
    expect(classifySyllableSourceKind({ inputOrigin: 'text', language: 'zh', isDialectProfile: true })).toBe('untrained_lang');

    // directiveToBracketLanguageTag should NOT collapse non-Cantonese custom dialect presets to 'zh'
    expect(directiveToBracketLanguageTag({ rawTag: '【法语】', label: '法语', kind: 'system', systemTag: 'other' })).toBe('other');
  });

  it('prevents English -t, French/German/Korean/Arabic, and Old Chinese -ʔ from Sinitic checked shortening', () => {
    // parseIpaSuprasegmentals without tone must NOT mark English -t / French -t / Arabic -ʔ as checked
    expect(parseIpaSuprasegmentals('ˈkæt').checked).toBe(false);
    expect(parseIpaSuprasegmentals('sɛt').checked).toBe(false);
    expect(parseIpaSuprasegmentals('laʔ').checked).toBe(false);
    expect(parseIpaSuprasegmentals('pap̚').checked).toBe(false);
    // Toned Sinitic IPA still detected as checked
    expect(parseIpaSuprasegmentals('tɕʰiɪʔ˥').checked).toBe(true);
    expect(parseIpaSuprasegmentals('tsʰɐt̚˥').checked).toBe(true);
    expect(parseIpaSuprasegmentals('pɐk˥').checked).toBe(true);

    // isSiniticCheckedSyllable matrix
    expect(isSiniticCheckedSyllable({ phones: ['k', 'æ', 't'], language: 'en' })).toBe(false);
    expect(isSiniticCheckedSyllable({ phones: ['s', 'ɛ', 't'], inputOrigin: 'direct_ipa', bracketLangTag: 'other' })).toBe(false);
    expect(isSiniticCheckedSyllable({ phones: ['p', 'a', 'p̚'], language: 'ko' })).toBe(false);
    expect(isSiniticCheckedSyllable({ phones: ['l', 'a', 'ʔ'], inputOrigin: 'direct_ipa' })).toBe(false);
    // Old Chinese -ʔ is rising tone (上声), NOT checked
    expect(isSiniticCheckedSyllable({ phones: ['kˤ', 'ə', 'ʔ'], language: 'ltc', activeLtcStd: 'builtin:ltc-pboc' })).toBe(false);
    expect(isSiniticCheckedSyllable({ phones: ['k', 'l', 'oː', 'm', 'ʔ'], language: 'ltc', activeLtcStd: 'builtin:ltc-zhengzhang-oc' })).toBe(false);
    expect(isSiniticCheckedSyllable({ phones: ['k', 'ə', 'ʔ'], language: 'ltc', isCustomOcRule: true })).toBe(false);
    // Middle Chinese & Sinitic dialects & Cantonese & toned bare IPA ARE checked
    expect(isSiniticCheckedSyllable({ phones: ['t', 'ə', 'k'], language: 'ltc', activeLtcStd: 'builtin:ltc-unt' })).toBe(true);
    expect(isSiniticCheckedSyllable({ phones: ['tɕʰ', 'i', 'ɪ', 'ʔ'], isSiniticDialect: true })).toBe(true);
    expect(isSiniticCheckedSyllable({ phones: ['tsʰ', 'ɐ', 't̚'], language: 'yue' })).toBe(true);
    expect(isSiniticCheckedSyllable({ phones: ['tɕʰ', 'i', 'ɪ', 'ʔ'], effectiveTone: '5', inputOrigin: 'direct_ipa' })).toBe(true);
  });
});

describe('A1: double aspiration ʰʰ and aspirated oral fricatives (sʰ/ɕʰ/fʰ/xʰ/sʰʰ)', () => {
  it('preserves ʰʰ as single segment, tracks aspirationLevel=2, folds lookup IPA, and lengthens aspiration', () => {
    expect(splitPhoneNotation('pʰʰa')).toEqual(['pʰʰ', 'a']);
    expect(splitPhoneNotation('tɕʰʰi')).toEqual(['tɕʰʰ', 'i']);
    expect(splitPhoneNotation('sʰʰa')).toEqual(['sʰʰ', 'a']);

    expect(phoneTraits('p').aspirationLevel).toBe(0);
    expect(phoneTraits('pʰ').aspirationLevel).toBe(1);
    expect(phoneTraits('pʰʰ').aspirationLevel).toBe(2);
    expect(phoneTraits('tɕʰʰ').aspirationLevel).toBe(2);
    expect(phoneTraits('sʰʰ').aspirationLevel).toBe(2);

    // Engine / pose lookup folds ʰʰ -> ʰ to stay in canonical M33 vocab
    expect(neuralSpanLookupIpa('pʰʰ')).toBe('pʰ');
    expect(poseLookupIpa('tɕʰʰ')).toBe('tɕʰ');
    expect(neuralSpanLookupIpa('sʰʰ')).toBe('sʰ');

    // Duration prior & stop timing give significantly longer aspiration to ʰʰ without bloating closure
    const [p1] = speechPhoneDurations(['pʰ', 'a']);
    const [p2] = speechPhoneDurations(['pʰʰ', 'a']);
    expect(p2).toBeGreaterThan(p1 + 40);

    const st1 = speechStopTiming('pʰ', 100, { isInitial: true });
    const st2 = speechStopTiming('pʰʰ', 150, { isInitial: true });
    expect(st1.vot_ms).toBeGreaterThanOrEqual(35);
    expect(st2.aspiration_ms).toBeGreaterThan(st1.aspiration_ms + 30);
    expect(st2.closure_ms).toBeLessThanOrEqual(35);
  });

  it('splits aspirated oral fricatives into oral frication + h/ɦ open-tract normal spans with zero closure', () => {
    const [sPlain] = speechPhoneDurations(['s', 'a']);
    const [sAsp] = speechPhoneDurations(['sʰ', 'a']);
    const [sDouble] = speechPhoneDurations(['sʰʰ', 'a']);
    expect(sAsp).toBe(sPlain + 35);
    expect(sDouble).toBe(sPlain + 80);

    const split1 = aspiratedFricativeSplitMs('sʰ', 120);
    expect(split1).not.toBeNull();
    expect(split1!.frication_ms).toBeGreaterThanOrEqual(40);
    expect(split1!.aspiration_ms).toBeGreaterThanOrEqual(35);
    expect(split1!.frication_ms + split1!.aspiration_ms).toBe(120);

    const split2 = aspiratedFricativeSplitMs('sʰʰ', 160);
    expect(split2).not.toBeNull();
    expect(split2!.aspiration_ms).toBeGreaterThanOrEqual(65);
    expect(split2!.aspiration_ms).toBeGreaterThan(split1!.aspiration_ms);

    // Glottal h/ɦ and unaspirated fricatives return null
    expect(aspiratedFricativeSplitMs('s', 120)).toBeNull();
    expect(aspiratedFricativeSplitMs('h', 120)).toBeNull();
    expect(aspiratedFricativeSplitMs('tsʰ', 120)).toBeNull();

    // Verify annotation-audio emits two `normal` spans (`f` + `h`), NEVER a `closure` span
    const compiled = compileRuleSentenceSync('[fʰa]', {
      activeZhStd: 'UntPhesoca严',
      personalByLang: EMPTY_PERSONAL,
      speaker: 'JD2',
      rateScale: 1,
      fRef: 160,
      poseSetId: 'ptb-jd2',
      clipId: 'clip_f_asp',
    });
    expect(compiled).not.toBeNull();
    const clip = makeSimpleClip(compiled!.syllableOrder.map((id) => compiled!.syllables[id]));
    const articulationSpans = buildSpansForClip(clip);
    expect(articulationSpans.some((sp) => sp.phase === 'closure')).toBe(false);
    expect(articulationSpans.some((sp) => sp.ipa === 'f' && sp.phase === 'normal')).toBe(true);
    expect(articulationSpans.some((sp) => sp.ipa === 'h' && sp.phase === 'normal' && sp.voiced === false)).toBe(true);
  });
});

describe('A1: coda glottal stop ʔ unreleased & onset-untouched checked rime shortening', () => {
  it('marks coda ʔ as coda_release=glottal and emits closure-only span while keeping initial ʔ released', () => {
    // Shanghai 吃饭: [tɕʰiɪʔ˥ vE˩]
    const compiled = compileRuleSentenceSync('[tɕʰiɪʔ˥][vE˩]', {
      activeZhStd: 'UntPhesoca严',
      personalByLang: EMPTY_PERSONAL,
      speaker: 'JD2',
      rateScale: 1 / 0.7,
      fRef: 160,
      poseSetId: 'ptb-jd2',
      clipId: 'clip_shanghai',
    });
    expect(compiled).not.toBeNull();
    const chiSyl = compiled!.syllables[compiled!.syllableOrder[0]];
    const fanSyl = compiled!.syllables[compiled!.syllableOrder[1]];
    expect(chiSyl.checked).toBe(true);
    expect(chiSyl.coda_release).toBe('glottal');
    expect(fanSyl.coda_release).toBeUndefined();

    const glottalSeg = chiSyl.segments.at(-1)!;
    expect(glottalSeg.ipa).toBe('ʔ');
    expect(glottalSeg.stop_timing?.release_ms).toBe(1);
    expect(glottalSeg.stop_timing?.aspiration_ms).toBe(0);

    const clip = makeSimpleClip([chiSyl, fanSyl]);
    const articulationSpans = buildSpansForClip(clip);
    const glottalSpans = articulationSpans.filter((sp) => sp.ipa === 'ʔ');
    expect(glottalSpans.length).toBeGreaterThan(0);
    expect(glottalSpans.every((sp) => sp.phase === 'closure')).toBe(true);

    // Syllable-initial ʔ ([ʔa]) must NOT be marked glottal unreleased
    expect(resolveCodaReleaseForSyllable(['ʔ', 'a'])).toBeUndefined();
    const initCompiled = compileRuleSentenceSync('[ʔa]', {
      activeZhStd: 'UntPhesoca严',
      personalByLang: EMPTY_PERSONAL,
      speaker: 'JD2',
      rateScale: 1,
      fRef: 160,
      poseSetId: 'ptb-jd2',
      clipId: 'clip_init_glottal',
    });
    expect(initCompiled!.syllables[initCompiled!.syllableOrder[0]].coda_release).toBeUndefined();
    const initClip = makeSimpleClip([initCompiled!.syllables[initCompiled!.syllableOrder[0]]]);
    const initSpans = buildSpansForClip(initClip);
    expect(initSpans.some((sp) => sp.ipa === 'ʔ' && sp.phase === 'release')).toBe(true);
  });

  it('shortens only rime vowels (0.70x) while keeping onset untouched (1.0x)', () => {
    const phones = ['tsʰ', 'ɐ', 't̚'];
    const base = speechPhoneDurations(phones);
    const checked = applyCheckedRimeShortening(phones, base, CHECKED_RIME_DURATION_SCALE);
    expect(checked[0]).toBe(base[0]); // onset tsʰ untouched
    expect(checked[1]).toBe(Math.round(base[1] * CHECKED_RIME_DURATION_SCALE)); // rime ɐ shortened
    expect(checked[2]).toBe(base[2]); // coda stop untouched
  });
});

describe('A1: built-in aspiration guard, resplit bug fix, tone-class auto equal duration, and retime single-segment drag', () => {
  it('excludes voiced fricatives and glottals from aspiration guard, skips trained_text and manual stops, and preserves unreleased coda during timing policy', () => {
    expect(isAspiratedGuardPhone('pʰ')).toBe(true);
    expect(isAspiratedGuardPhone('tɕʰʰ')).toBe(true);
    expect(isAspiratedGuardPhone('bʱ')).toBe(true);
    expect(isAspiratedGuardPhone('sʰ')).toBe(true);
    expect(isAspiratedGuardPhone('v')).toBe(false);
    expect(isAspiratedGuardPhone('z')).toBe(false);
    expect(isAspiratedGuardPhone('ʑ')).toBe(false);
    expect(isAspiratedGuardPhone('h')).toBe(false);
    expect(isAspiratedGuardPhone('ɦ')).toBe(false);

    // Build a mixed clip: syl_1 (trained_text short pʰ 30ms), syl_2 (untrained_lang checked tɕʰiɪʔ), syl_3 (untrained_lang open vE)
    const makeSeg = (id: string, ipa: string, sMs: number, eMs: number, role: SegmentAnchor['role'], voiced: boolean, stop?: SegmentAnchor['stop_timing']): SegmentAnchor => ({
      id,
      ipa,
      start_smp: msToSamples(sMs),
      end_smp: msToSamples(eMs),
      role,
      elastic: role === 'nucleus',
      voiced,
      ...(stop ? { stop_timing: stop } : {}),
    });

    const sylTrained: Syllable = {
      id: 'syl_trained',
      text: '怕',
      ipa: ['pʰ', 'a'],
      nucleus_index: 1,
      start_smp: msToSamples(0),
      end_smp: msToSamples(180),
      tone_levels: '51',
      anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
      segments: [
        makeSeg('s1_0', 'pʰ', 0, 35, 'onset', false, speechStopTiming('pʰ', 35, { isInitial: true })),
        makeSeg('s1_1', 'a', 35, 180, 'nucleus', true),
      ],
      targets: [],
      overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
    };

    const sylChecked: Syllable = {
      id: 'syl_checked',
      text: '吃',
      ipa: ['tɕʰ', 'i', 'ɪ', 'ʔ'],
      nucleus_index: 2,
      start_smp: msToSamples(180),
      end_smp: msToSamples(340),
      tone_levels: '5',
      checked: true,
      coda_release: 'glottal',
      anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
      segments: [
        makeSeg('s2_0', 'tɕʰ', 180, 220, 'onset', false, speechStopTiming('tɕʰ', 40)),
        makeSeg('s2_1', 'i', 220, 270, 'nucleus', true),
        makeSeg('s2_2', 'ɪ', 270, 325, 'nucleus', true),
        makeSeg('s2_3', 'ʔ', 325, 340, 'coda', false, speechStopTiming('ʔ', 15, { unreleased: true })),
      ],
      targets: [],
      overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
    };

    const sylOpen: Syllable = {
      id: 'syl_open',
      text: '饭',
      ipa: ['v', 'E'],
      nucleus_index: 1,
      start_smp: msToSamples(340),
      end_smp: msToSamples(560),
      tone_levels: '23',
      anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
      segments: [
        makeSeg('s3_0', 'v', 340, 420, 'onset', true),
        makeSeg('s3_1', 'E', 420, 560, 'nucleus', true),
      ],
      targets: [],
      overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
    };

    const clip = makeSimpleClip([sylTrained, sylChecked, sylOpen]);
    const skeleton = captureSpeechTimingSkeleton(clip, 1);
    const res = applySpeechTimingPolicy(
      clip,
      { phonation_anchors: {}, f0_pins: [] },
      {
        aspirationGuard: true,
        equalDuration: { enabled: false, baseMs: 250, mode: 'auto' },
        syllableSourceKinds: {
          syl_trained: 'trained_text',
          syl_checked: 'untrained_lang',
          syl_open: 'untrained_lang',
        },
        neuralSyllableIds: ['syl_trained'],
        rateScale: 1,
        skeleton,
        durationFactor: 1,
      },
    );

    // 1. trained_text syllable is untouched (zero forced aspiration lengthening & skipped by auto equal duration)
    const outTrained = res.clip.syllables.syl_trained;
    expect(outTrained.end_smp - outTrained.start_smp).toBe(msToSamples(180));
    expect(outTrained.segments[0].end_smp - outTrained.segments[0].start_smp).toBe(msToSamples(35));

    // 2. untrained checked syllable: onset tɕʰ raised, coda ʔ raised to >= 30 ms (before voiced v) AND keeps release_ms=1, aspiration_ms=0 (resplit bug fixed!)
    const outChecked = res.clip.syllables.syl_checked;
    const outOpen = res.clip.syllables.syl_open;
    const tshMs = samplesToMs(outChecked.segments[0].end_smp - outChecked.segments[0].start_smp);
    const glottalMs = samplesToMs(outChecked.segments[3].end_smp - outChecked.segments[3].start_smp);
    expect(tshMs).toBeGreaterThanOrEqual(70);
    expect(glottalMs).toBeGreaterThanOrEqual(29.5);
    expect(outChecked.segments[3].stop_timing?.release_ms).toBe(1);
    expect(outChecked.segments[3].stop_timing?.aspiration_ms).toBe(0);
    // Checked syllable remains shorter than open syllable (tone-class aware, not flattened!)
    expect(outChecked.end_smp - outChecked.start_smp).toBeLessThan(outOpen.end_smp - outOpen.start_smp);

    // 3. Manual stop (`auto_generated: false`) is strictly exempt from aspiration guard
    const manualClip = JSON.parse(JSON.stringify(clip)) as Clip;
    manualClip.syllables.syl_checked.segments[0].stop_timing!.auto_generated = false;
    const manualRes = applySpeechTimingPolicy(
      manualClip,
      { phonation_anchors: {}, f0_pins: [] },
      {
        aspirationGuard: true,
        equalDuration: { enabled: false, baseMs: 250, mode: 'off' },
        syllableSourceKinds: {
          syl_trained: 'trained_text',
          syl_checked: 'untrained_lang',
          syl_open: 'untrained_lang',
        },
        rateScale: 1,
      },
    );
    expect(samplesToMs(manualRes.clip.syllables.syl_checked.segments[0].end_smp - manualRes.clip.syllables.syl_checked.segments[0].start_smp)).toBeCloseTo(40, 0);
    // 4. Reloaded saved clip with missing syllableSourceKinds must NOT trigger auto equal duration or aspiration guard
    const reloadedRes = applySpeechTimingPolicy(
      clip,
      { phonation_anchors: {}, f0_pins: [] },
      {
        aspirationGuard: true,
        equalDuration: { enabled: false, baseMs: 250, mode: 'auto' },
        rateScale: 1,
        durationFactor: 1,
      },
    );
    expect(reloadedRes.clip.syllables.syl_trained.end_smp - reloadedRes.clip.syllables.syl_trained.start_smp).toBe(msToSamples(180));
    expect(reloadedRes.clip.syllables.syl_trained.segments[0].end_smp - reloadedRes.clip.syllables.syl_trained.segments[0].start_smp).toBe(msToSamples(35));
    expect(reloadedRes.clip.syllables.syl_open.end_smp - reloadedRes.clip.syllables.syl_open.start_smp).toBe(msToSamples(220));
    expect(reloadedRes.effectiveEqualSyllableMs).toBeUndefined();
  });

  it('scales closure and aspiration proportionally on single-segment right-edge retime drag', () => {
    const stop = speechStopTiming('pʰ', 100, { isInitial: true });
    const syl: Syllable = {
      id: 'syl_drag',
      text: '怕',
      ipa: ['pʰ', 'a'],
      nucleus_index: 1,
      start_smp: 0,
      end_smp: msToSamples(260),
      anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
      segments: [
        {
          id: 'seg_ph',
          ipa: 'pʰ',
          start_smp: 0,
          end_smp: msToSamples(100),
          role: 'onset',
          elastic: false,
          voiced: false,
          stop_timing: { ...stop },
        },
        {
          id: 'seg_a',
          ipa: 'a',
          start_smp: msToSamples(100),
          end_smp: msToSamples(260),
          role: 'nucleus',
          elastic: true,
          voiced: true,
        },
      ],
      targets: [],
      overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
    };
    const clip = makeSimpleClip([syl]);

    // Stretch single segment pʰ from 100 ms -> 200 ms: aspiration should grow substantially, burst release_ms stays stable
    const stretched = retime(clip, {
      clip_id: clip.id,
      syllable_id: 'syl_drag',
      segment_id: 'seg_ph',
      new_end_smp: msToSamples(200),
    });
    expect(stretched.ok).toBe(true);
    if (stretched.ok) {
      const nextSt = stretched.value.clip.syllables.syl_drag.segments[0].stop_timing!;
      expect(nextSt.aspiration_ms).toBeGreaterThan(stop.aspiration_ms * 1.6);
      expect(nextSt.release_ms).toBeCloseTo(stop.release_ms, 1);
      expect(nextSt.closure_ms + nextSt.release_ms + nextSt.aspiration_ms).toBeCloseTo(200, 1);
      expect(nextSt.auto_generated).toBe(false);

      // Dragging the same segment shorter (200 -> 42 ms) succeeds and stays exempt from aspirationGuard
      const shortened = retime(stretched.value.clip, {
        clip_id: clip.id,
        syllable_id: 'syl_drag',
        segment_id: 'seg_ph',
        new_end_smp: msToSamples(42),
      });
      expect(shortened.ok).toBe(true);
      if (shortened.ok) {
        const shortSt = shortened.value.clip.syllables.syl_drag.segments[0].stop_timing!;
        expect(shortSt.auto_generated).toBe(false);
        const afterGuard = applySpeechTimingPolicy(
          shortened.value.clip,
          { phonation_anchors: {}, f0_pins: [] },
          {
            aspirationGuard: true,
            equalDuration: { enabled: false, baseMs: 250, mode: 'off' },
            syllableSourceKinds: { syl_drag: 'direct_ipa' },
            rateScale: 1,
          },
        );
        expect(
          samplesToMs(
            afterGuard.clip.syllables.syl_drag.segments[0].end_smp -
              afterGuard.clip.syllables.syl_drag.segments[0].start_smp,
          ),
        ).toBeCloseTo(42, 0);
      }
    }

    // Affricate tɕʰ stretched 100 -> 200 ms scales both frication release_ms (capped <= 50) and aspiration_ms
    const affStop = speechStopTiming('tɕʰ', 100, { isInitial: true });
    const affClip = makeSimpleClip([
      {
        ...syl,
        id: 'syl_aff',
        ipa: ['tɕʰ', 'a'],
        segments: [
          { ...syl.segments[0], id: 'seg_tch', ipa: 'tɕʰ', stop_timing: { ...affStop } },
          syl.segments[1],
        ],
      },
    ]);
    const affStretched = retime(affClip, {
      clip_id: affClip.id,
      syllable_id: 'syl_aff',
      segment_id: 'seg_tch',
      new_end_smp: msToSamples(200),
    });
    expect(affStretched.ok).toBe(true);
    if (affStretched.ok) {
      const nextAff = affStretched.value.clip.syllables.syl_aff.segments[0].stop_timing!;
      expect(nextAff.aspiration_ms).toBeGreaterThan(affStop.aspiration_ms * 1.5);
      expect(nextAff.release_ms).toBeGreaterThan(affStop.release_ms);
      expect(nextAff.release_ms).toBeLessThanOrEqual(50);
    }
  });
});

describe('Coda aspiration timing, non-stop +ʰ decomposition, release >= 23ms, and strong ʰʰ equal-duration scaling', () => {
  it('decomposes non-stop/non-fricative voiceless +ʰ into independent h/hː while preserving stops, fricatives, and voiced ʱ', () => {
    expect(splitPhoneNotation('mʰi')).toEqual(['m', 'h', 'i']);
    expect(splitPhoneNotation('mʰ')).toEqual(['m', 'h']);
    expect(splitPhoneNotation('mʰʰi')).toEqual(['m', 'hː', 'i']);
    expect(splitPhoneNotation('nʰa')).toEqual(['n', 'h', 'a']);
    expect(splitPhoneNotation('lʰu')).toEqual(['l', 'h', 'u']);
    expect(splitPhoneNotation('aʰ')).toEqual(['a', 'h']);
    expect(splitPhoneNotation('hʰa')).toEqual(['h', 'a']);
    // Stops, affricates, oral fricatives, and voiced breathy murmur ʱ stay intact
    expect(splitPhoneNotation('pʰʰa')).toEqual(['pʰʰ', 'a']);
    expect(splitPhoneNotation('sʰʰa')).toEqual(['sʰʰ', 'a']);
    expect(splitPhoneNotation('mʱa')).toEqual(['mʱ', 'a']);
    expect(splitPhoneNotation('bʱa')).toEqual(['bʱ', 'a']);

    // Fallback splitter for saved/manually edited mʰ segments emits [m, h] spans without closure
    const fb = aspiratedNonStopFallbackSplitMs('mʰ', 180);
    expect(fb).not.toBeNull();
    expect(fb!.base_ms).toBeGreaterThanOrEqual(45);
    expect(fb!.aspiration_ms).toBeGreaterThanOrEqual(40);
    expect(fb!.base_ms + fb!.aspiration_ms).toBe(180);
    expect(fb!.isDouble).toBe(false);
    expect(aspiratedNonStopFallbackSplitMs('pʰ', 180)).toBeNull();
    expect(aspiratedNonStopFallbackSplitMs('sʰ', 180)).toBeNull();
    expect(aspiratedNonStopFallbackSplitMs('mʱ', 180)).toBeNull();

    const legacySyl: Syllable = {
      id: 'syl_legacy_mh',
      text: '[mʰ]',
      ipa: ['mʰ'],
      nucleus_index: 0,
      start_smp: 0,
      end_smp: msToSamples(200),
      tone_levels: '55',
      anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
      segments: [
        {
          id: 'seg_legacy_mh',
          ipa: 'mʰ',
          start_smp: 0,
          end_smp: msToSamples(200),
          role: 'onset',
          elastic: false,
          voiced: true,
        },
      ],
      targets: [],
      overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
    };
    const spans = buildSpansForClip(makeSimpleClip([legacySyl]));
    expect(spans.some((sp) => sp.phase === 'closure')).toBe(false);
    expect(spans.some((sp) => sp.ipa === 'm' && sp.phase === 'normal' && sp.voiced === true)).toBe(true);
    expect(spans.some((sp) => sp.ipa === 'h' && sp.phase === 'normal' && sp.voiced === false)).toBe(true);
  });

  it('enforces >= 23ms plosive release, rebalances coda aspirated stops, and prevents misclassifying toned coda pʰ/tʰ/kʰ as checked', () => {
    expect(RELEASED_PLOSIVE_MIN_RELEASE_MS).toBeGreaterThanOrEqual(23);

    const onsetAsp = speechStopTiming('pʰ', 100, { isInitial: true });
    expect(onsetAsp.release_ms).toBeGreaterThanOrEqual(23);

    const codaAsp = speechStopTiming('ʈʰ', 120, { isCoda: true });
    expect(codaAsp.closure_ms).toBeGreaterThanOrEqual(54);
    expect(codaAsp.release_ms).toBeGreaterThanOrEqual(23);
    expect(codaAsp.aspiration_ms).toBeGreaterThanOrEqual(24);
    expect(codaAsp.closure_ms + codaAsp.release_ms + codaAsp.aspiration_ms).toBe(120);

    // Toned coda aspirated stops must NOT be turned into unreleased checked syllables
    expect(resolveCodaReleaseForSyllable(['s', 'ɑː', 'tʰ'], { checked: true, allowImplicitStopCoda: true })).toBeUndefined();
    expect(parseIpaSuprasegmentals('sɑːtʰ˥˥').checked).toBe(false);
    expect(isSiniticCheckedSyllable({ phones: ['s', 'ɑː', 'tʰ'], effectiveTone: '55', inputOrigin: 'direct_ipa' })).toBe(false);
    // Unaspirated toned coda stop remains checked as before
    expect(resolveCodaReleaseForSyllable(['p', 'ɐ', 'k'], { checked: true, allowImplicitStopCoda: true })).toBe('unreleased');
  });

  it('keeps strong aspiration [tʰʰa] strictly longer than [tʰa] under 500ms equal-duration scaling without bloating tʰ', () => {
    const makeSeg = (
      id: string,
      ipa: string,
      sMs: number,
      eMs: number,
      role: SegmentAnchor['role'],
      voiced: boolean,
      stop?: SegmentAnchor['stop_timing'],
    ): SegmentAnchor => ({
      id,
      ipa,
      start_smp: msToSamples(sMs),
      end_smp: msToSamples(eMs),
      role,
      elastic: role === 'nucleus',
      voiced,
      ...(stop ? { stop_timing: stop } : {}),
    });

    // Simulate the exact Text2Prosody non-final vs final asymmetry reproduced by user:
    // [tʰa] = 91ms + 72ms (163ms total), [tʰʰa] = 115ms + 198ms (313ms total)
    const s1: Syllable = {
      id: 'syl_tha',
      text: '[tʰa]',
      ipa: ['tʰ', 'a'],
      nucleus_index: 1,
      start_smp: 0,
      end_smp: msToSamples(163),
      tone_levels: '55',
      anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
      segments: [
        makeSeg('seg_th', 'tʰ', 0, 91, 'onset', false, speechStopTiming('tʰ', 91, { isInitial: true })),
        makeSeg('seg_a1', 'a', 91, 163, 'nucleus', true),
      ],
      targets: [],
      overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
    };
    const s2: Syllable = {
      id: 'syl_thha',
      text: '[tʰʰa]',
      ipa: ['tʰʰ', 'a'],
      nucleus_index: 1,
      start_smp: msToSamples(163),
      end_smp: msToSamples(476),
      tone_levels: '55',
      anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
      segments: [
        makeSeg('seg_thh', 'tʰʰ', 163, 278, 'onset', false, speechStopTiming('tʰʰ', 115, { isInitial: true })),
        makeSeg('seg_a2', 'a', 278, 476, 'nucleus', true),
      ],
      targets: [],
      overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
    };
    const clip = makeSimpleClip([s1, s2]);
    const res = applySpeechTimingPolicy(
      clip,
      { phonation_anchors: {}, f0_pins: [] },
      {
        aspirationGuard: true,
        equalDuration: { enabled: true, baseMs: 500, mode: 'on' },
        syllableSourceKinds: { syl_tha: 'direct_ipa', syl_thha: 'direct_ipa' },
        rateScale: 1,
      },
    );
    const thMs = samplesToMs(
      res.clip.syllables.syl_tha.segments[0].end_smp - res.clip.syllables.syl_tha.segments[0].start_smp,
    );
    const thhMs = samplesToMs(
      res.clip.syllables.syl_thha.segments[0].end_smp - res.clip.syllables.syl_thha.segments[0].start_smp,
    );
    expect(thMs).toBeLessThan(200);
    expect(thhMs).toBeGreaterThan(thMs + 20);
  });
});
