import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import {
  affricateEquivalenceVariants,
  canonicalizeAffricateIpa,
  classifyContinuumPhone,
  combineIpaDiacritic,
  nasalPoseIpa,
  normalizedPhone,
  parseFricativizedVowel,
  parseIpaSuprasegmentals,
  phoneTraits,
  poseLookupIpa,
  recordedConsonantKey,
  resolveVoicingCounterpart,
  splitDiphthongParts,
  splitPhoneNotation,
  stripIpaToneDiacritics,
  usesTrialReferenceTrajectory,
  writtenToneLevels,
} from '../src/data/ipa-segments';
import { FALLBACK_TONE_GROUPS, quickIpaAliases, quickIpaKey } from '../src/components/research/quick-ipa';
import {
  createIpaPoseSet,
  deleteIpaPoseSet,
  getProtectedIpaPose,
  getSelectedIpaPoseMatch,
  setIpaPoseProtected,
} from '../src/data/ipa-pose-sets';
import { matchingIpaReferences, type IpaReference } from '../src/data/ipa-reference-library';
import { speechDurationScale, speechPhoneDurations, speechStopTiming } from '../src/data/speech-timing';
import {
  applyJd2DiacriticModifiers,
  preloadPtbIpaPresets,
  resolvePtbIpaPose,
} from '../src/data/ptb-ipa-presets';
import { mixedSpeechTokens, planReading, speechTokens } from '@vocalcut/g2p';
import { msToSamples } from '@vocalcut/core';
import { useWorkbenchStore } from '../src/stores/workbench';
import { buildAnnotationSynthesis } from '../src/components/research/annotation-audio';
import { buildSegmentsForSyllable, findSyllableNucleusIndex, ipaFavoriteKey } from '../src/components/research/research-utils';
import { lookupVfpackPose } from '../src/data/browser-ipa2tract';
import { vowelSymbolKey } from '../src/data/ipa-vowel-measurements';

describe('narrow IPA from user dictionaries', () => {
  it('retains the interval scope of combining marks, tie bars and release letters', () => {
    expect(splitPhoneNotation('[t̠͡s̟ʰa˞˧]')).toEqual(['t̠͡s̟ʰ', 'a˞']);
    expect(splitPhoneNotation('dⁿ.l̩ k͜pʼ aɪ̯')).toEqual(['dⁿ', 'l̩', 'k͜pʼ', 'aɪ̯']);
    expect(splitPhoneNotation('pʲa.tˤa')).toEqual(['pʲ','a','tˤ','a']);
    expect(normalizedPhone('ã')).toBe(normalizedPhone('ã'));
    expect(normalizedPhone('ɚ')).toBe(normalizedPhone('ə˞'));
    expect(normalizedPhone('ŋ̊')).toBe(normalizedPhone('ŋ̥'));
    expect(phoneTraits('ç')).toMatchObject({base:'ç', stop:false, voiced:false});
    expect(phoneTraits('n̍')).toMatchObject({syllabic:true});
    expect(phoneTraits('d̥')).toMatchObject({stop:true, voiced:false});
  });
  it('prefers known affricates within a span and honors written segment boundaries', () => {
    expect(splitPhoneNotation('[apɸa t̪͡s̪ʰa aɡɣa]')).toEqual(['a', 'pɸ', 'a', 't̪͡s̪ʰ', 'a', 'a', 'ɡɣ', 'a']);
    expect(splitPhoneNotation('p.ɸa t ɬa tka')).toEqual(['p', 'ɸ', 'a', 't', 'ɬ', 'a', 't', 'k', 'a']);
    expect(splitPhoneNotation('t̪s̪ʰ ȶɕ t̚s')).toEqual(['t̪s̪ʰ', 'ȶɕ', 't̚', 's']);
    expect(phoneTraits('ȶɕ')).toMatchObject({ stop: true, voiced: false });
  });
  it('limits automatic protection to selected rare stops, voiceless affricates and laterals', () => {
    expect(['q', 'p͡ɸ', 'tɬ', 'qχʰ', 'ɬ', 'ʎ'].every(usesTrialReferenceTrajectory)).toBe(true);
    expect(['p', 'tʃ', 'l', 'ɸ', 'β', 'ɮ', 'ʙ', 'ʀ̥', 'ʟ', 'bβ', 'dɮ'].some(usesTrialReferenceTrajectory)).toBe(false);
    expect(splitPhoneNotation('abβadɮa')).toEqual(['a', 'bβ', 'a', 'dɮ', 'a']);
  });
  it('reads written pitch independent of tongue height and place', () => {
    expect(writtenToneLevels('[ẽ́]')).toBe('4');
    expect(writtenToneLevels('[e̞˨˩˦]')).toBe('214');
    expect(writtenToneLevels('e̝')).toBeUndefined();
    expect(writtenToneLevels('a᷈')).toBe('342');
  });
});

describe('rule-based IPA speech timing', () => {
  it('distinguishes manner, voicing, aspiration, context and vowel length', () => {
    const [p, b, ph, ts, dz, tsh, s, m, voicelessM, a, i, schwa, longA] =
      ['p', 'b', 'pʰ', 'ts', 'dz', 'tsʰ', 's', 'm', 'm̥', 'a', 'i', 'ə', 'aː']
        .map(phone => speechPhoneDurations([phone])[0]);
    expect(p).toBeLessThan(35);
    expect(ts).toBeLessThan(s / 3);
    expect(b).toBeGreaterThan(p);
    expect(dz).toBeGreaterThan(ts);
    expect(ph).toBeGreaterThan(b);
    expect(tsh).toBeGreaterThan(s * 0.75);
    expect(voicelessM).toBe(m);
    expect(s).toBeGreaterThan(m);
    expect(longA).toBeCloseTo(a * 1.65);
    expect(a).toBeGreaterThan(i);
    expect(i).toBeGreaterThan(schwa);
    expect(speechPhoneDurations(['p'], 'a', 'a')[0]).toBeGreaterThan(p);
  });

  it.each(Object.keys(speechDurationScale) as Array<keyof typeof speechDurationScale>)(
    'allocates a legal closure, release and VOT at %s speed',
    rate => {
      const phones = ['p', 'ts', 'b', 'dz', 'pʰ', 'tsʰ'];
      const timings = phones.map(phone => {
        const duration = Math.round(speechPhoneDurations([phone])[0] * speechDurationScale[rate]);
        const timing = speechStopTiming(phone, duration);
        expect(timing.closure_ms).toBeGreaterThanOrEqual(10);
        expect(timing.release_ms).toBeGreaterThanOrEqual(1);
        expect(timing.closure_ms + timing.release_ms + timing.aspiration_ms).toBe(duration);
        return timing;
      });
      expect(timings[2].vot_ms).toBeLessThan(0);
      expect(timings[3].vot_ms).toBeLessThan(0);
      expect(timings[4].aspiration_ms).toBeGreaterThan(timings[0].release_ms);
      expect(timings[5].aspiration_ms).toBeGreaterThan(timings[1].release_ms);
    },
  );
});

describe('JD2 conditioned posture', () => {
  beforeAll(async () => {
    vi.stubGlobal('fetch', async (url:string) => new Response(readFileSync('public'+url,'utf8'), { headers: { 'Content-Type':'application/json' } }));
    expect(await preloadPtbIpaPresets('JD2')).toBe(true);
  });
  afterAll(() => vi.unstubAllGlobals());
  it('plans oral release only for the eligible lateral near the following phone', () => {
    const store = useWorkbenchStore();
    const neutral = resolvePtbIpaPose('ə').params19;
    const plan = (text: string, poseSource: 'current' | 'model' = 'current') => {
      const ipa = splitPhoneNotation(text);
      const endSmp = msToSamples(110 * ipa.length);
      const segments = buildSegmentsForSyllable('s0', ipa, 0, endSmp);
      const result = buildAnnotationSynthesis(store.project.value, {
        id: 'lateral', kind: 'phrase', voice_id: store.activeVoiceId.value,
        start_smp: 0, end_smp: endSmp, syllable_order: ['s0'], syllables: {
          s0: {
            id: 's0', text, ipa, nucleus_index: 0, segments, start_smp: 0, end_smp: endSmp,
            anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 }, targets: [],
            overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
          },
        },
      }, [], 0, endSmp, { f0Hz: 130, tract: neutral, releaseTract: neutral, lipWidth: 1, larynxHeight: 0 },
      undefined, poseSource);
      if (!result.ok || !('articulation_spans' in result.value)) throw new Error(`No articulation spans for ${text}`);
      return { ...result.value, segments };
    };

    for (const [ipa, expected] of [
      ['[la]', 'l:release'], ['[lja]', 'l:release'], ['[lwa]', 'l:release'],
      ['[lla]', 'l:hold l:release'], ['[llja]', 'l:hold l:release'],
      ['[all]', 'l:hold l:hold'], ['[allt]', 'l:hold l:hold'],
      ['[l]', 'l:hold'], ['[al]', 'l:hold'], ['[alt]', 'l:hold'],
      ['[al.a]', 'l:hold'], ['[al a]', 'l:hold'], ['[a.la]', 'l:release'],
      ['[l̩a]', 'l̩:hold'], ['[l̪a ʎj ɭt ʟ]', 'l̪:release ʎ:release ɭ:hold ʟ:hold'],
      ['[aɬaɫa]', ''],
    ]) {
      const { articulation_spans } = plan(ipa);
      expect(articulation_spans.flatMap(span => span.lateral_ending ? [`${span.ipa}:${span.lateral_ending}`] : [])
        .join(' '), ipa).toBe(expected);
    }

    const { articulation_spans, tract_frames, segments } = plan('[lla]', 'model');
    const [first, second, vowel] = articulation_spans;
    expect(first.phase).toBe('normal');
    expect(second.phase).toBe('normal');
    expect(tract_frames[first.end_frame - 1]).toEqual(tract_frames[second.start_frame]);
    expect(tract_frames[first.end_frame - 1][11]).toBe(segments[0].params![11]);
    const endOfRelease = tract_frames[second.end_frame - 1][11];
    const nextTty = segments[2].params![11];
    expect(Math.abs(endOfRelease - nextTty)).toBeLessThan(0.3 * Math.abs(segments[1].params![11] - nextTty));
    expect(tract_frames[vowel.start_frame]).toEqual(segments[2].params);
  });

  it('changes the vowel constriction and preserves larynx height for lowering', () => {
    const e=resolvePtbIpaPose('e').params;
    const lowered=resolvePtbIpaPose('e̞').params;
    expect(lowered.TCY).toBeLessThan(e.TCY);
    expect(lowered.HY).toBe(e.HY);
    expect(resolvePtbIpaPose('β̞').isFallback).toBe(false);
    expect(resolvePtbIpaPose('ã').params).toEqual(resolvePtbIpaPose('ã').params);
    expect(resolvePtbIpaPose('ã').params.VO).toBeGreaterThan(resolvePtbIpaPose('a').params.VO);
  });

  it('strips dotted-circle placeholders and never spawns phantom rounded vowels', () => {
    expect(splitPhoneNotation('a◌̹')).toEqual(['a̹']);
    expect(splitPhoneNotation('t◌ʷa')).toEqual(['tʷ', 'a']);
    expect(splitPhoneNotation('p◌ʷ')).toEqual(['pʷ']);
    expect(splitPhoneNotation('i◌̹')).toEqual(['i̹']);
    expect(splitPhoneNotation('d◌̚')).toEqual(['d̚']);
    expect(splitPhoneNotation('t̠͡s̟◌ʰ')).toEqual(['t̠͡s̟ʰ']);
    expect(splitPhoneNotation('a◌̹◌̃')).toEqual(['ã̹']);
    expect(splitPhoneNotation('aɪ◌̯')).toEqual(['aɪ̯']);
    expect(splitPhoneNotation('t◌̪s◌̪')).toEqual(['t̪s̪']);
    expect(splitPhoneNotation('◌̹')).toEqual([]);
    expect(splitPhoneNotation('a ◌̹')).toEqual(['a']);

    expect(speechTokens('[a◌̹]')).toEqual(['[a̹]']);
    expect(speechTokens('[a ◌̹]')).toEqual(['[a̹]']);
    expect(speechTokens('[t◌ʷa]')).toEqual(['[tʷa]']);
    expect(mixedSpeechTokens('a◌̹')).toEqual(['[a̹]']);

    expect(resolvePtbIpaPose('a◌̹').params).toEqual(resolvePtbIpaPose('a̹').params);
  });

  it('combines standalone diacritics onto existing phonemes without destroying the base', () => {
    expect(combineIpaDiacritic('a', '◌̹')).toBe('a̹');
    expect(combineIpaDiacritic('a̹', '̹')).toBe('a̹');
    expect(combineIpaDiacritic('ɔ̜', '◌̹')).toBe('ɔ̹');
    expect(combineIpaDiacritic('t', '◌ʷ')).toBe('tʷ');
    expect(combineIpaDiacritic('d̥', '◌̬')).toBe('d̬');
    expect(combineIpaDiacritic('ŋ̊', '◌̬')).toBe('ŋ̬');
    expect(combineIpaDiacritic('ŋ̊', '◌̥')).toBe('ŋ̊');
    expect(combineIpaDiacritic('n̩', '◌̯')).toBe('n̯');
    expect(combineIpaDiacritic('e̝', '◌̞')).toBe('e̞');
    expect(combineIpaDiacritic('u̟', '◌̠')).toBe('u̠');
    expect(combineIpaDiacritic('a̤', '◌̰')).toBe('a̰');
    expect(combineIpaDiacritic('dʰ', '◌̚')).toBe('d̚');
    expect(combineIpaDiacritic('dⁿ', '◌ˡ')).toBe('dˡ');
  });

  it('parses all voicing, phonation, nasalization, syllabicity and release traits cleanly', () => {
    expect(phoneTraits('s̬')).toMatchObject({ base: 's', voiced: true });
    expect(phoneTraits('d̥')).toMatchObject({ base: 'd', voiced: false });
    expect(phoneTraits('ŋ̊')).toMatchObject({ base: 'ŋ', voiced: false });
    // Conflicting voiceless+voiced falls back to base voicing
    expect(phoneTraits('d̥̬')).toMatchObject({ base: 'd', voiced: true });
    expect(phoneTraits('s̥̬')).toMatchObject({ base: 's', voiced: false });

    expect(phoneTraits('a̤')).toMatchObject({ base: 'a', breathy: true, creaky: false });
    expect(phoneTraits('b̤')).toMatchObject({ base: 'b', stop: true, breathy: true });
    expect(phoneTraits('a̰')).toMatchObject({ base: 'a', creaky: true, breathy: false });
    expect(phoneTraits('a̤̰')).toMatchObject({ breathy: false, creaky: false });

    expect(phoneTraits('ã')).toMatchObject({ base: 'a', nasalized: true });
    expect(phoneTraits('d̚')).toMatchObject({ base: 'd', unreleased: true, releaseMode: 'unreleased' });
    expect(phoneTraits('dⁿ')).toMatchObject({ base: 'd', nasalRelease: true, releaseMode: 'nasal' });
    expect(phoneTraits('dˡ')).toMatchObject({ base: 'd', lateralRelease: true, releaseMode: 'lateral' });
    expect(phoneTraits('dⁿˡ')).toMatchObject({ releaseMode: 'oral' });
    expect(phoneTraits('n̩')).toMatchObject({ syllabic: true, nonSyllabic: false });
    expect(phoneTraits('i̯')).toMatchObject({ syllabic: false, nonSyllabic: true });
    expect(phoneTraits('n̩̯')).toMatchObject({ syllabic: false, nonSyllabic: false });
    expect(phoneTraits('e˔')).toMatchObject({ base: 'e', vowel: true });
  });

  it('preserves all IPA 2020 diacritics in g2p planReading without dropping them', () => {
    const catalog = ['a', 'ɔ', 't', 'e', 'd', 's', 'l', 'n', 'i', 'p', 'k', 'ə'];
    const cases = ['a̹', 'ɔ̜', 'tʷ', 'ë', 'd̥', 's̬', 'a̤', 'a̰', 'l̴', 't̼', 'd̚', 'dⁿ', 'dˡ', 'n̩', 'i̯'];
    for (const ipa of cases) {
      const plan = planReading(
        { word: `[${ipa}]`, ipa, choices: [ipa], pause: 0, language: 'ipa' },
        catalog,
      );
      expect(plan.missing, `missing for ${ipa}`).toEqual([]);
      expect(plan.units, `unit count for ${ipa}`).toHaveLength(1);
      expect(normalizedPhone(plan.units[0].symbol), `symbol for ${ipa}`).toBe(normalizedPhone(ipa));
    }
    const dotted = planReading(
      { word: '[a◌̹]', ipa: 'a◌̹', choices: ['a◌̹'], pause: 0, language: 'ipa' },
      catalog,
    );
    expect(dotted.missing).toEqual([]);
    expect(dotted.units.map((u) => u.symbol)).toEqual(['a̹']);
  });

  it('applies Place x Manner conditioned modifiers across contrasting base classes safely', () => {
    // 1. Unrounded vowel (a, ᴀ) vs rounded vowel (ɔ, u)
    const a = resolvePtbIpaPose('a').params;
    const aRound = resolvePtbIpaPose('a̹').params;
    expect(aRound.LP).toBeGreaterThan(a.LP);
    expect(aRound.LD).toBeLessThan(a.LD);
    expect(aRound.LD).toBeGreaterThanOrEqual(0.20);

    const centralA = resolvePtbIpaPose('ᴀ').params;
    const centralARound = resolvePtbIpaPose('ᴀ̹').params;
    expect(centralARound.LP).toBeGreaterThan(centralA.LP + 0.40);
    expect(centralARound.LD).toBeLessThan(centralA.LD - 0.40);
    expect(centralARound.LD).toBeGreaterThanOrEqual(0.28);

    const oOpen = resolvePtbIpaPose('ɔ').params;
    const oMore = resolvePtbIpaPose('ɔ̹').params;
    const oLess = resolvePtbIpaPose('ɔ̜').params;
    expect(oMore.LP).toBeGreaterThan(oOpen.LP);
    expect(oLess.LP).toBeLessThan(oOpen.LP);
    expect(oLess.LD).toBeGreaterThan(oOpen.LD);

    const uMore = resolvePtbIpaPose('u̹').params;
    expect(uMore.LD).toBeGreaterThanOrEqual(0.20);

    // 2. Bilabial stop (p, b): unrounding & labialization NEVER break bilabial seal
    const p = resolvePtbIpaPose('p').params;
    const pLess = resolvePtbIpaPose('p̜').params;
    const pLab = resolvePtbIpaPose('pʷ').params;
    expect(pLess.LP).toBeLessThan(p.LP);
    expect(pLess.LD).toBeLessThanOrEqual(-0.15);
    expect(pLab.LP).toBeGreaterThan(p.LP);
    expect(pLab.LD).toBeLessThanOrEqual(-0.15);

    const bLess = resolvePtbIpaPose('b̜').params;
    expect(bLess.LD).toBeLessThanOrEqual(-0.15);

    // 3. Alveolar fricative (s), alveolar stop (t), velar stop (k): labialization NEVER seals lips (LD >= 0.24)
    for (const cons of ['s', 't', 'k']) {
      const base = resolvePtbIpaPose(cons).params;
      const lab = resolvePtbIpaPose(`${cons}ʷ`).params;
      expect(lab.LP, `${cons}ʷ LP`).toBeGreaterThan(base.LP);
      expect(lab.LD, `${cons}ʷ LD floor`).toBeGreaterThanOrEqual(0.24);
    }

    // 4. Lateral velarization/darkening (l̴, lˠ)
    const l = resolvePtbIpaPose('l').params;
    const darkL = resolvePtbIpaPose('l̴').params;
    expect(darkL.TCX).toBeLessThan(l.TCX);
    expect(darkL.TCY).toBeGreaterThan(l.TCY);
    expect(darkL.HX).toBeLessThan(l.HX);

    // 5. Multi-char affricates (tʃʷ, tsʷ, tɕʷ) receive labialization without sealing lips
    const baseAffr = resolvePtbIpaPose('t').params19;
    const tsLab = applyJd2DiacriticModifiers('tsʷ', baseAffr);
    expect(tsLab[4]).toBeGreaterThan(baseAffr[4]);
    expect(tsLab[5]).toBeGreaterThanOrEqual(0.24);

    // 6. Conflicting diacritic pairs cancel cleanly back to base
    expect(applyJd2DiacriticModifiers('a̟̠', resolvePtbIpaPose('a').params19)).toEqual(resolvePtbIpaPose('a').params19);
    expect(applyJd2DiacriticModifiers('ɔ̹̜', resolvePtbIpaPose('ɔ').params19)).toEqual(resolvePtbIpaPose('ɔ').params19);
    expect(applyJd2DiacriticModifiers('e̝̞', resolvePtbIpaPose('e').params19)).toEqual(resolvePtbIpaPose('e').params19);
  });

  it('propagates breathy (◌̤) and creaky (◌̰) segment diacritics in annotation synthesis when VoQS is unpinned', () => {
    const store = useWorkbenchStore();
    const project = store.project.value;
    const endSmp = msToSamples(240);
    const makeClip = (ipa: string) => ({
      id: 'c_diac',
      kind: 'phrase' as const,
      voice_id: store.activeVoiceId.value,
      start_smp: 0,
      end_smp: endSmp,
      syllable_order: ['s0'],
      syllables: {
        s0: {
          id: 's0',
          text: ipa,
          ipa: [ipa],
          nucleus_index: 0,
          start_smp: 0,
          end_smp: endSmp,
          anchor: { policy: 'speech_timing' as const, lead_ms: null, bias_ms: 0 },
          segments: [
            {
              id: 'seg_0',
              ipa,
              start_smp: 0,
              end_smp: endSmp,
              role: 'nucleus' as const,
              elastic: true,
              voiced: true,
              params: resolvePtbIpaPose('a').params19,
            },
          ],
          targets: [],
          overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
        },
      },
    });
    const fallback = {
      f0Hz: 140,
      tract: resolvePtbIpaPose('a').params19,
      releaseTract: resolvePtbIpaPose('ə').params19,
      lipWidth: 1,
      larynxHeight: 0,
    };

    const breathy = buildAnnotationSynthesis(project, makeClip('a̤'), [], 0, endSmp, fallback);
    expect(breathy.ok).toBe(true);
    if (breathy.ok && 'articulation_spans' in breathy.value) {
      expect(breathy.value.articulation_spans[0].phonation).toBe('breathy');
      expect(breathy.value.glottis_frames[10][0]).toBeGreaterThanOrEqual(0.075);
      expect(breathy.value.glottis_frames[10][2]).toBeGreaterThanOrEqual(0.075);
    }

    const creaky = buildAnnotationSynthesis(project, makeClip('a̰'), [], 0, endSmp, fallback);
    expect(creaky.ok).toBe(true);
    if (creaky.ok && 'articulation_spans' in creaky.value) {
      expect(creaky.value.articulation_spans[0].phonation).toBe('creaky');
      expect(creaky.value.glottis_frames[10][0]).toBeLessThanOrEqual(0.005);
      expect(creaky.value.glottis_frames[10][3]).toBeGreaterThanOrEqual(2.2);
    }
  });

  it('resolves voicing diacritic on voiceless consonants and devoicing diacritic on voiced obstruents symmetrically', () => {
    expect(resolveVoicingCounterpart('t̬')).toBe('d');
    expect(resolveVoicingCounterpart('s̬')).toBe('z');
    expect(resolveVoicingCounterpart('p̬')).toBe('b');
    expect(resolveVoicingCounterpart('k̬')).toBe('ɡ');
    expect(resolveVoicingCounterpart('t͡ʃ̬')).toBe('d͡ʒ');
    expect(resolveVoicingCounterpart('t̪̬')).toBe('d̪');
    expect(resolveVoicingCounterpart('tˬ')).toBe('d');

    expect(resolveVoicingCounterpart('d̥')).toBe('t');
    expect(resolveVoicingCounterpart('z̥')).toBe('s');
    expect(resolveVoicingCounterpart('b̥')).toBe('p');
    expect(resolveVoicingCounterpart('ɡ̥')).toBe('k');
    expect(resolveVoicingCounterpart('d͡ʒ̥')).toBe('t͡ʃ');

    // Voicing only modifies voiceless consonants; devoicing preserves sonorants/vowels and ignores voiceless consonants
    expect(resolveVoicingCounterpart('d̬')).toBe('d');
    expect(resolveVoicingCounterpart('a̬')).toBe('a');
    expect(resolveVoicingCounterpart('t̥')).toBe('t');
    expect(resolveVoicingCounterpart('ŋ̊')).toBe('ŋ̊');
    expect(resolveVoicingCounterpart('l̥')).toBe('l̥');
    expect(poseLookupIpa('m̥')).toBe('m');
    expect(poseLookupIpa('t̬')).toBe('d');

    // PTB preset resolution maps t̬ -> d and d̥ -> t (non-fallback) while keeping written symbol spelling
    const tvPose = resolvePtbIpaPose('t̬', 'JD2');
    const dPose = resolvePtbIpaPose('d', 'JD2');
    expect(tvPose.isFallback).toBe(false);
    expect(tvPose.params19).toEqual(dPose.params19);

    const dfPose = resolvePtbIpaPose('d̥', 'JD2');
    const tPose = resolvePtbIpaPose('t', 'JD2');
    expect(dfPose.isFallback).toBe(false);
    expect(dfPose.params19).toEqual(tPose.params19);
  });

  it('treats narrow falling and rising diphthongs as syllabic nuclei, distinguishes unreleased nasals from stops, and propagates language per span', async () => {
    expect(await preloadPtbIpaPresets('JD2')).toBe(true);

    expect(phoneTraits('a̠ɪ̯').nonSyllabic).toBe(false);
    expect(phoneTraits('i̯a').nonSyllabic).toBe(false);
    expect(phoneTraits('ɪ̯').nonSyllabic).toBe(true);

    expect(splitDiphthongParts('a̠ɪ̯')).toEqual(['a̠', 'ɪ̯']);
    expect(splitDiphthongParts('uɘ̹̑ɪ̯')).toEqual(['u', 'ɘ̹̑', 'ɪ̯']);
    expect(splitDiphthongParts('tʰ')).toEqual(['tʰ']);

    expect(parseIpaSuprasegmentals('a̠n̚˥').checked).toBe(false);
    expect(parseIpaSuprasegmentals('jɐt̚⁵').checked).toBe(true);

    const dipDur = speechPhoneDurations(['a̠ɪ̯'])[0];
    expect(dipDur).toBeGreaterThanOrEqual(240);
    expect(dipDur).toBeLessThanOrEqual(340);

    const store = useWorkbenchStore();
    const neutral = resolvePtbIpaPose('ə').params19;
    const endSmp = msToSamples(240);
    const clip = {
      id: 'dip_ja',
      kind: 'phrase' as const,
      voice_id: store.activeVoiceId.value,
      source: { lyrics: 'かが', lang: 'ja' as const },
      start_smp: 0,
      end_smp: endSmp,
      syllable_order: ['s0', 's1'],
      syllables: {
        s0: {
          id: 's0',
          text: 'か',
          ipa: ['k', 'a̠ɪ̯'],
          nucleus_index: 1,
          segments: buildSegmentsForSyllable('s0', ['k', 'a̠ɪ̯'], 0, msToSamples(120), 'JD2'),
          start_smp: 0,
          end_smp: msToSamples(120),
          anchor: { policy: 'speech_timing' as const, lead_ms: null, bias_ms: 0 },
          targets: [],
          overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
        },
        s1: {
          id: 's1',
          text: 'が',
          ipa: ['ɡ', 'a'],
          nucleus_index: 1,
          segments: buildSegmentsForSyllable('s1', ['ɡ', 'a'], msToSamples(120), endSmp, 'JD2'),
          start_smp: msToSamples(120),
          end_smp: endSmp,
          anchor: { policy: 'speech_timing' as const, lead_ms: null, bias_ms: 0 },
          targets: [],
          overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
        },
      },
    };
    const res = buildAnnotationSynthesis(
      store.project.value,
      clip,
      [],
      0,
      endSmp,
      { f0Hz: 140, tract: neutral, releaseTract: neutral, lipWidth: 1, larynxHeight: 0 },
      undefined,
      'model',
    );
    expect(res.ok).toBe(true);
    if (res.ok && 'articulation_spans' in res.value) {
      expect(res.value.lang).toBe('ja');
      const aSpanIdx = res.value.articulation_spans.findIndex((sp) => sp.ipa === 'a̠');
      expect(aSpanIdx).toBeGreaterThanOrEqual(0);
      expect(res.value.articulation_spans[aSpanIdx + 1]?.ipa).toBe('ɪ̯');
      expect(res.value.articulation_spans[aSpanIdx]?.phase).toBe('normal');
      expect(res.value.articulation_spans[aSpanIdx + 1]?.phase).toBe('normal');
      expect(res.value.articulation_spans.every((sp) => sp.lang === 'ja')).toBe(true);
    }
  });

  it('protects all equivalent affricate spellings while leaving English clusters and non-affricates split cleanly', () => {
    const groups = [
      ['dʑ', 'ȡʑ', 'd͡ʑ', 'ȡ͡ʑ', 'd̠ʑ', 'ʥ'],
      ['tɕ', 'ȶɕ', 't͡ɕ', 'ȶ͡ɕ', 't̠ɕ', 'ʨ'],
      ['tɕʰ', 'ȶɕʰ', 'ʨʰ'],
      ['tʂ', 'ʈʂ', 't͡ʂ', 'ʈ͡ʂ', 't̠ʂ', 'ꭧ'],
      ['dʐ', 'ɖʐ', 'd͡ʐ', 'ɖ͡ʐ', 'd̠ʐ', 'ꭦ'],
      ['pf', 'p͡f', 'p̪f', 'p̪͡f'],
      ['b̪v', 'b̪͡v', 'bv', 'b͡v'],
      ['t̪θ', 't̪͡θ', 'tθ', 't͡θ'],
      ['d̪ð', 'd̪͡ð', 'dð', 'd͡ð'],
      ['ɡɣ', 'gɣ', 'ɡ͡ɣ', 'g͡ɣ'],
      ['ts', 't͡s', 'ʦ'],
      ['dz', 'd͡z', 'ʣ'],
      ['tʃ', 't͡ʃ', 't̠ʃ', 'ʧ'],
      ['dʒ', 'd͡ʒ', 'd̠ʒ', 'ʤ'],
      ['pɸ', 'p͡ɸ'],
      ['tɬ', 't͡ɬ'],
      ['dɮ', 'd͡ɮ'],
    ];

    for (const [canon, ...variants] of groups) {
      expect(canonicalizeAffricateIpa(canon)).toBe(canon);
      const refPose = poseLookupIpa(canon);
      const refTraits = phoneTraits(canon);
      const { base: _refBase, ...refTraitFlags } = refTraits;
      const refQuick = quickIpaKey(canon);
      const refRec = recordedConsonantKey(canon);
      const aliases = quickIpaAliases(canon);
      for (const variant of variants) {
        expect(canonicalizeAffricateIpa(variant)).toBe(canon);
        expect(poseLookupIpa(variant)).toBe(refPose);
        const { base: _varBase, ...varTraitFlags } = phoneTraits(variant);
        expect(varTraitFlags).toEqual(refTraitFlags);
        expect(phoneTraits(canonicalizeAffricateIpa(variant))).toEqual(refTraits);
        expect(quickIpaKey(variant)).toBe(refQuick);
        expect(recordedConsonantKey(variant)).toBe(refRec);
        expect(aliases).toContain(variant);
      }
      expect(affricateEquivalenceVariants(canon).length).toBeGreaterThanOrEqual(variants.length);
    }

    // Non-affricates & conflicting places remain untouched
    for (const solo of ['ȶ', 'ȡ', 'ȵ', 'a', 't̠͡s̟']) {
      expect(canonicalizeAffricateIpa(solo)).toBe(solo);
    }

    // Bare untied English clusters stay split while explicit affricate pairs stay together
    expect(splitPhoneNotation('hɛlpfəl')).toEqual(['h', 'ɛ', 'l', 'p', 'f', 'ə', 'l']);
    expect(splitPhoneNotation('sʌbvɜːt')).toEqual(['s', 'ʌ', 'b', 'v', 'ɜː', 't']);
    expect(splitPhoneNotation('[p͡fa p̪fa]')).toEqual(['p͡f', 'a', 'p̪f', 'a']);
    expect(splitPhoneNotation('aȡʑa')).toEqual(['a', 'ȡʑ', 'a']);

    // Bidirectional pose-set lookup & protection across affricate spellings
    const mockPose = Array.from({ length: 19 }, (_, idx) => idx * 0.05);
    const setId = createIpaPoseSet('affricate-equiv-test', {});
    expect(setId).toBeDefined();
    try {
      expect(setId).toBeTruthy();
      expect(getProtectedIpaPose('ȡʑ', setId)).toBeUndefined();
      // Save under dʑ and verify lookup + protect under ȡʑ / ʥ and vice versa
      const savedPose = mockPose.map((v, idx) => (idx === 0 ? 0.42 : v));
      expect(getSelectedIpaPoseMatch('dʑ', setId)).toBeUndefined();
      expect(matchingIpaReferences([
        {
          id: 'ref_dq',
          title: '[ȡʑa]',
          prompt: '',
          group: '塞擦音',
          file: 'dq.mp3',
          exists: true,
          excluded: false,
          animation: true,
          phones: [{ start_s: 0.1, end_s: 0.25, label: 'ȡʑ' }],
          issue: '',
        } satisfies IpaReference,
      ], ['dʑ'], false).map((r) => r.id)).toEqual(['ref_dq']);
      expect(setIpaPoseProtected('dʑ', false, setId)).toBe(true);
      const setId2 = createIpaPoseSet('affricate-equiv-protect', { 'dʑ': savedPose }, ['dʑ']);
      expect(setId2).toBeDefined();
      try {
        expect(getProtectedIpaPose('ȡʑ', setId2)).toEqual(savedPose);
        expect(getProtectedIpaPose('ʥ', setId2)).toEqual(savedPose);
        expect(getSelectedIpaPoseMatch('ȡʑ', setId2)?.params).toEqual(savedPose);
        expect(getSelectedIpaPoseMatch('ȶɕ', setId2)).toBeUndefined();
      } finally {
        if (setId2) deleteIpaPoseSet(setId2);
      }
    } finally {
      if (setId) deleteIpaPoseSet(setId);
    }
  });

  it('covers Plan A & Round 2 diacritic normalization, rounding variants, voicing counterparts, release modes, W02 & vfpack parity', () => {
    // Rounding spacing variants match Unicode standard: ˒ (U+02D2 right half ring) = more rounded, ˓ (U+02D3) = less rounded
    expect(normalizedPhone('o˒')).toContain('\u0339');
    expect(normalizedPhone('o˓')).toContain('\u031c');

    // NFC precomposed vowels & precomposed non-syllabic inverted breve (ȋ/ȗ/ȏ) stay intact in falling & rising diphthongs
    expect(splitPhoneNotation('ãɪ̯')).toEqual(['ãɪ̯']);
    expect(splitPhoneNotation('aȋ')).toEqual(['aȋ']);
    expect(splitPhoneNotation('eȗ')).toEqual(['eȗ']);
    expect(splitDiphthongParts('äɪ̯')).toEqual(['ä', 'ɪ̯']);
    expect(splitPhoneNotation('t͡ɕʰj͗ȏ̜ʊ˧˥')).toEqual(['t͡ɕʰ', 'j͗', 'ȏ̜ʊ']);

    // Upper non-syllabic inverted breve U+0311 works symmetrically with U+032F
    expect(phoneTraits('e\u0311ɪ\u0311').nonSyllabic).toBe(true);
    expect(phoneTraits('aː̆').lengthScale).toBe(1.0);
    expect(phoneTraits('t̬˥').base).toBe('t');

    // stripIpaToneDiacritics returns canonical NFC so Suzhou ã matches Hub & vfpack
    expect(stripIpaToneDiacritics('ȵiã')).toBe('ȵiã');
    expect(stripIpaToneDiacritics('ȵia\u0303')).toBe('ȵiã');

    // resolveVoicingCounterpart handles Chao tone bars & parenthesized sandhi cleanly
    expect(resolveVoicingCounterpart('t̬˥')).toBe('d˥');
    expect(resolveVoicingCounterpart('t̬(˥)')).toBe('d(˥)');
    expect(resolvePtbIpaPose('t̬(˥)').isFallback).toBe(false);
    expect(poseLookupIpa('t̬͢s')).toBe('dz');
    expect(nasalPoseIpa('ŋ˚')).toBe('ŋ');
    expect(poseLookupIpa('m˚')).toBe('m');
    expect(combineIpaDiacritic('tᶣ', '\u031c')).toBe('t̜');

    // Release modifiers (ⁿ / ˡ) respect conflict resolution (dⁿ̚ unreleased wins, dⁿˡ cancels) on JD2 & W02
    const dPlain = resolvePtbIpaPose('d');
    const dNasalRel = resolvePtbIpaPose('dⁿ');
    const dLatRel = resolvePtbIpaPose('dˡ');
    const dUnrelConf = resolvePtbIpaPose('dⁿ̚');
    const dRelCancel = resolvePtbIpaPose('dⁿˡ');
    expect(dNasalRel.params.VO).toBeGreaterThan(dPlain.params.VO);
    expect(dNasalRel.params.VS).toBeGreaterThanOrEqual(0.85);
    expect(dLatRel.params.TS3).toBeLessThan(dPlain.params.TS3);
    expect(dLatRel.params.TS2).toBeGreaterThanOrEqual(0);
    expect(dUnrelConf.params.VO).toBeCloseTo(dPlain.params.VO, 4);
    expect(dRelCancel.params19).toEqual(dPlain.params19);

    const w02A = resolvePtbIpaPose('a', 'W02');
    const w02ARound = resolvePtbIpaPose('a̹', 'W02');
    const w02Dn = resolvePtbIpaPose('dⁿ', 'W02');
    const w02Tl = resolvePtbIpaPose('tˡ', 'W02');
    const w02P = resolvePtbIpaPose('p', 'W02');
    const w02Pf = resolvePtbIpaPose('p͆', 'W02');
    expect(w02ARound.params.LP).toBeGreaterThan(w02A.params.LP);
    expect(w02Dn.params.VO).toBeGreaterThanOrEqual(0.55);
    expect(w02Dn.params.VS).toBeGreaterThanOrEqual(0.85);
    expect(w02Tl.params.TS2).toBeGreaterThanOrEqual(0);
    expect(w02Tl.params.TS3).toBeLessThanOrEqual(-0.8);
    expect(w02Pf.params.LP).toBeLessThan(w02P.params.LP);
    expect(w02Pf.params.JX).toBeLessThanOrEqual(0);

    // Palatalized crossed-tail ᶨ stays attached; dentolabial/alveolar/labiopalatalized JD2 modifiers mutate directionally & in bounds
    expect(splitPhoneNotation('iᶨ˥˩')).toEqual(['iᶨ']);
    const pBase = resolvePtbIpaPose('p').params19;
    const pDentoLab = applyJd2DiacriticModifiers('p͆', pBase);
    expect(pDentoLab[3]).toBeGreaterThan(pBase[3]);
    expect(pDentoLab[4]).toBeLessThan(pBase[4]);
    expect(pDentoLab[2]).toBeLessThanOrEqual(0.0);
    const tBase = resolvePtbIpaPose('t').params19;
    const tAlveolar = applyJd2DiacriticModifiers('t͇', tBase);
    expect(tAlveolar[10]).toBeGreaterThan(tBase[10]);
    expect(tAlveolar[11]).toBeGreaterThan(tBase[11]);
    const tLabPal = applyJd2DiacriticModifiers('tᶣ', tBase);
    expect(tLabPal[4]).toBeGreaterThan(tBase[4]);
    expect(tLabPal[8]).toBeGreaterThan(tBase[8]);

    // Nucleus selection includes ø & ɤ at mid sonority rank
    expect(findSyllableNucleusIndex(['k', 'u', 'ɤ'])).toBe(2);
    expect(findSyllableNucleusIndex(['tɕ', 'i', 'ø'])).toBe(2);
    const segKuo = buildSegmentsForSyllable('s_kuo', ['k', 'u', 'ɤ'], 0, msToSamples(240));
    expect(segKuo.map((s) => `${s.ipa}:${s.role}`)).toEqual(['k:onset', 'u:onset', 'ɤ:nucleus']);

    // Refreshed jd2-ipa-modifiers.json includes Sinological ȵ
    const modifiersJson = JSON.parse(readFileSync('src/data/jd2-ipa-modifiers.json', 'utf8')) as { bases: Record<string, unknown> };
    expect(Object.hasOwn(modifiersJson.bases, 'ȵ')).toBe(true);

    // Browser default-ipa-poses.vfpack lookup covers spacing/ring/breve variants & matches fresh ã/dⁿ/tˡ calibration
    const vfRaw = JSON.parse(gunzipSync(readFileSync('assets/web-synthesis/default-ipa-poses.vfpack')).toString('utf8')) as Record<string, [number[], number[]]>;
    const vfTable = new Map(Object.entries(vfRaw));
    expect(lookupVfpackPose(vfTable, 'm̊')?.[0]).toEqual(vfRaw['m̥'][0]);
    expect(lookupVfpackPose(vfTable, 'ŋ̥')?.[0]).toEqual(vfRaw['ŋ̊'][0]);
    expect(lookupVfpackPose(vfTable, 'e˔')?.[0]).toEqual(vfRaw['e̝'][0]);
    expect(lookupVfpackPose(vfTable, 'e˕')?.[0]).toEqual(vfRaw['e̞'][0]);
    expect(lookupVfpackPose(vfTable, 'ɔ˒')?.[0]).toEqual(vfRaw['ɔ̹'][0]);
    expect(lookupVfpackPose(vfTable, 'ɔ˓')?.[0]).toEqual(vfRaw['ɔ̜'][0]);
    expect(lookupVfpackPose(vfTable, 'a˘')?.[0]).toEqual(vfRaw['a'][0]);
    expect(vfRaw['ã'][0][7]).toBeGreaterThanOrEqual(0.49);
    expect(vfRaw['ã'][0][6]).toBeGreaterThanOrEqual(0.89);
    expect(vfRaw['dⁿ'][0][7]).toBeGreaterThanOrEqual(0.54);
    expect(vfRaw['tˡ'][0][18]).toBeLessThanOrEqual(-0.8);

    // Retroflex lateral fricatives/affricates `ꞎ` / `𝼅`, NFD c+cedilla canonicalization, and fortis+voiced neutralization
    const voicelessLatAffr = phoneTraits('ʈꞎ');
    const voicedLatAffr = phoneTraits('ɖ𝼅');
    const voicelessLatFric = phoneTraits('ꞎ');
    expect(voicelessLatAffr.affricate).toBe(true);
    expect(voicedLatAffr.affricate).toBe(true);
    expect(voicelessLatFric.fricative).toBe(true);
    expect(voicelessLatFric.voiced).toBe(false);
    expect(classifyContinuumPhone('ʈꞎ').manner).toBe('affricate');
    expect(resolveVoicingCounterpart('ꞎ̬')).toBe('𝼅');
    expect(canonicalizeAffricateIpa('c\u0361c\u0327')).toBe('cç');
    expect(resolveVoicingCounterpart('t͈̬')).toBe('t');
    expect(poseLookupIpa('t͈̬')).toBe('t');
    expect(combineIpaDiacritic('t͈', 'ʰ')).toBe('tʰ');
    expect(combineIpaDiacritic('t͈', '̬')).toBe('t̬');

    // Modified affricate equivalents in PTB presets avoid double-applying inherent dental/postalveolar deltas
    for (const [modSym, canonSym] of [
      ['c̟ɕʷ', 'tɕʷ'],
      ['t̠ʃʷ', 'tʃʷ'],
      ['t̪θʷ', 'tθʷ'],
      ['d̪ðʷ', 'dðʷ'],
      ['t̠ɕʷ', 'tɕʷ'],
      ['t̠ʂʷ', 'tʂʷ'],
    ] as const) {
      const a = resolvePtbIpaPose(modSym, 'JD2');
      const b = resolvePtbIpaPose(canonSym, 'JD2');
      expect(a.matchedName).toBe(b.matchedName);
      expect(a.matchedName).not.toBe('ə');
      expect(a.params19).toEqual(b.params19);
    }

    // Symmetric setIpaPoseProtected across affricate aliases (e.g. `ȡʑ` vs `dʑ`)
    const poseVec = resolvePtbIpaPose('a').params19;
    const asymId1 = createIpaPoseSet('test_asym_unprotect', { 'ȡʑ': poseVec }, ['ȡʑ']);
    expect(asymId1).toBeDefined();
    expect(Boolean(getProtectedIpaPose('ȡʑ', asymId1!))).toBe(true);
    expect(setIpaPoseProtected('dʑ', false, asymId1!)).toBe(true);
    expect(getProtectedIpaPose('ȡʑ', asymId1!)).toBeUndefined();
    deleteIpaPoseSet(asymId1!);
    const asymId2 = createIpaPoseSet('test_asym_protect', { dʑ: poseVec }, []);
    expect(asymId2).toBeDefined();
    expect(setIpaPoseProtected('ȡʑ', true, asymId2!)).toBe(true);
    expect(Boolean(getProtectedIpaPose('ȡʑ', asymId2!))).toBe(true);
    deleteIpaPoseSet(asymId2!);
  });

  it('strips all 13 combining tone diacritics from pose/vowel lookups without breaking pitch parsing or favorite keys', () => {
    const toneMarks: ReadonlyArray<readonly [string, string]> = [
      ['\u030b', '5'],
      ['\u0301', '4'],
      ['\u0304', '3'],
      ['\u0300', '2'],
      ['\u030f', '1'],
      ['\u030c', '15'],
      ['\u0302', '51'],
      ['\u1dc4', '35'],
      ['\u1dc5', '13'],
      ['\u1dc6', '31'],
      ['\u1dc7', '53'],
      ['\u1dc8', '342'],
      ['\u1dc9', '424'],
    ];
    const vfRaw = JSON.parse(gunzipSync(readFileSync('assets/web-synthesis/default-ipa-poses.vfpack')).toString('utf8')) as Record<string, [number[], number[]]>;
    const vfTable = new Map(Object.entries(vfRaw));
    const poseA = resolvePtbIpaPose('a', 'JD2');
    const poseNasalA = resolvePtbIpaPose('ã', 'JD2');

    for (const [mark, digits] of toneMarks) {
      expect(writtenToneLevels(`a${mark}`)).toBe(digits);
      for (const base of ['a', 'i', 'u', 'ã', 'a̰', 'a̤', 'ç'] as const) {
        expect(poseLookupIpa(`${base}${mark}`)).toBe(poseLookupIpa(base));
      }
      expect(lookupVfpackPose(vfTable, `a${mark}`)?.[0]).toEqual(vfRaw['a'][0]);
      expect(lookupVfpackPose(vfTable, `ã${mark}`)?.[0]).toEqual(vfRaw['ã'][0]);
      expect(vowelSymbolKey(`a${mark}`)).toBe('a');
      expect(resolvePtbIpaPose(`a${mark}`, 'JD2').params19).toEqual(poseA.params19);
      expect(resolvePtbIpaPose(`ã${mark}`, 'JD2').params19).toEqual(poseNasalA.params19);
    }

    expect(poseLookupIpa('a˥')).toBe('a');
    expect(poseLookupIpa('ç\u0301')).toBe('ç');
    expect(stripIpaToneDiacritics('ç\u1dc8')).toBe('ç');

    const poseSetId = createIpaPoseSet('test_tone_pose_key', { 'a\u1dc8': poseA.params19 }, []);
    expect(poseSetId).toBeDefined();
    expect(getSelectedIpaPoseMatch('a', poseSetId!)?.exact).toBe(true);
    expect(getSelectedIpaPoseMatch('a\u1dc4', poseSetId!)?.exact).toBe(true);
    deleteIpaPoseSet(poseSetId!);

    const toneButtons = FALLBACK_TONE_GROUPS[1].items;
    const favKeys = new Set(toneButtons.map((item) => ipaFavoriteKey(item)));
    expect(favKeys.size).toBe(toneButtons.length);

    // Fricativized vowels (iᶨ, iᶽ, i͡ʝ, i͡ʑ, yᶽ, uᵛ) & heterorganic double articulations (k͡p, ɡ͡b) & W02 dental fronting
    expect(splitPhoneNotation('iᶽ˥')).toEqual(['iᶽ']);
    expect(splitPhoneNotation('yᶽ˥˩')).toEqual(['yᶽ']);
    expect(splitPhoneNotation('i͡ʑ˥')).toEqual(['i͡ʑ']);
    expect(parseFricativizedVowel('iᶨ')).toEqual({ vowelPart: 'i', fricativePart: 'ʝ', weight: 0.4 });
    expect(parseFricativizedVowel('iᶽ')).toEqual({ vowelPart: 'i', fricativePart: 'ʑ', weight: 0.4 });
    expect(parseFricativizedVowel('i͡ʑ')).toEqual({ vowelPart: 'i', fricativePart: 'ʑ', weight: 0.48 });

    const poseI = resolvePtbIpaPose('i', 'JD2');
    const poseIZ = resolvePtbIpaPose('iᶽ', 'JD2');
    const poseITieZ = resolvePtbIpaPose('i͡ʑ', 'JD2');
    expect(poseIZ.isFallback).toBe(false);
    expect(poseITieZ.isFallback).toBe(false);
    expect(poseIZ.params.TTX).not.toBeCloseTo(poseI.params.TTX, 2);

    const poseKP = resolvePtbIpaPose('k͡p', 'JD2');
    const poseP = resolvePtbIpaPose('p', 'JD2');
    const poseK = resolvePtbIpaPose('k', 'JD2');
    expect(poseKP.isFallback).toBe(false);
    // Organ-salience double articulation preserves BOTH bilabial closure (LD near p) and velar dorsum (TCY near k)
    expect(Math.abs(poseKP.params.LD - poseP.params.LD)).toBeLessThan(0.25);
    expect(Math.abs(poseKP.params.TCY - poseK.params.TCY)).toBeLessThan(0.35);

    // W02 dental diacritic avoids JD2 absolute TTX >= 4.92 leap
    const w02T = resolvePtbIpaPose('t', 'W02').params19;
    const w02Td = applyJd2DiacriticModifiers('t̪', w02T, 't', 'W02');
    expect(w02Td[10]).toBeCloseTo(w02T[10] + 0.35, 3);
  });
});
