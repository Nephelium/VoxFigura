import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  hzToSt,
  msToSamples,
  samplesToMs,
  type Clip,
  type F0PinPoint,
  type Syllable,
  type VcProject,
} from '@vocalcut/core';
import {
  looksLikeBareIpaToken,
  parseCmu,
  reviewText,
  speechTokens,
  splitIpaSpanTokens,
} from '@vocalcut/g2p';
import {
  parseIpaSuprasegmentals,
  phoneTraits,
  splitPhoneNotation,
} from '@/data/ipa-segments';
import {
  classifySentenceLanguage,
  splitTextIntoSentences,
} from '@/data/sentence-compiler';
import {
  EQUAL_SYLLABLE_BASE_MS_RANGE,
  applySpeechTimingPolicy,
} from '@/data/consonant-timing';
import {
  compileRuleSentence,
  compileRuleSentenceSync,
  type CompiledSentenceData,
} from '@/components/research/rule-sentence-compiler';
import { evaluateControlPitch } from '@/components/research/control-pitch';
import {
  syncSyllableAfterSegmentEdits,
  syncSyllableTextFromSegments,
} from '@/components/research/annotation-edit';
import {
  buildSegmentsForSyllable,
  replaceSegmentIpa,
} from '@/components/research/research-utils';
import { combineIpaDiacritic } from '@/data/ipa-segments';
import * as prosodyModel from '@/data/prosody-model';
import { buildSourcePronunciation } from '@/components/explore/source-pronunciation';
import { useWorkbenchStore } from '@/stores/workbench';

const EMPTY_PERSONAL = {
  zh: new Map<string, string[]>(),
  en: new Map<string, string[]>(),
  ja: new Map<string, string[]>(),
  ko: new Map<string, string[]>(),
  yue: new Map<string, string[]>(),
  ltc: new Map<string, string[]>(),
  ipa: new Map<string, string[]>(),
};

function makeTestProject(compiled: CompiledSentenceData, fRef = 165): VcProject {
  const base = JSON.parse(JSON.stringify(useWorkbenchStore().project.value)) as VcProject;
  const clip: Clip = {
    id: 'test-clip',
    kind: 'phrase',
    voice_id: 'v1',
    start_smp: 0,
    end_smp: compiled.totalSmp,
    syllable_order: compiled.syllableOrder,
    syllables: compiled.syllables,
    variants: ['synth'],
    active_variant: 'synth',
  };
  return {
    ...base,
    id: 'test-proj',
    name: 'test',
    voice_order: ['v1'],
    voices: {
      v1: {
        id: 'v1',
        speaker: 'JD2',
        dimension: '3d',
        geometry: 'm10/r21',
        sections: 65,
        preset_pack: { id: 'default', sha256: 'test' },
        f0_ref_hz: fRef,
        range_st: [-12, 12],
        seed: 1,
      },
    },
    clip_order: ['test-clip'],
    clips: { 'test-clip': clip },
    f0_pins: compiled.f0Pins.map((pin) => ({
      id: pin.id,
      start_smp: pin.points[0].t_smp,
      end_smp: pin.points[pin.points.length - 1].t_smp,
      transition_ms: 0,
      exit_fit_ms: 0,
      points: pin.points,
    })),
    phonation_anchor_order: compiled.voqsAnchors.map((a) => a.id),
    phonation_anchors: Object.fromEntries(compiled.voqsAnchors.map((a) => [a.id, a])),
  };
}

function makeClipFromCompiled(compiled: CompiledSentenceData): Clip {
  return {
    id: 'test-clip',
    kind: 'phrase',
    voice_id: 'v1',
    start_smp: 0,
    end_smp: compiled.totalSmp,
    syllable_order: compiled.syllableOrder,
    syllables: compiled.syllables,
    variants: ['synth'],
    active_variant: 'synth',
  };
}

/** Sample median F0 (Hz) inside a syllable's interior [20%..80%] from evaluated dense F0 curve. */
function medianSyllableF0Hz(
  curve: { times_smp: readonly number[]; f0_hz: readonly number[] },
  syl: Pick<Syllable, 'start_smp' | 'end_smp'>,
): number {
  const dur = syl.end_smp - syl.start_smp;
  const lo = syl.start_smp + Math.round(dur * 0.2);
  const hi = syl.start_smp + Math.round(dur * 0.8);
  const vals: number[] = [];
  for (let i = 0; i < curve.times_smp.length; i++) {
    if (curve.times_smp[i] >= lo && curve.times_smp[i] <= hi && curve.f0_hz[i] > 0) {
      vals.push(curve.f0_hz[i]);
    }
  }
  vals.sort((a, b) => a - b);
  return vals[Math.floor(vals.length / 2)] ?? 0;
}

/** Sample F0 (Hz) near fractional position `u in [0, 1]` inside a syllable. */
function f0AtFraction(
  curve: { times_smp: readonly number[]; f0_hz: readonly number[] },
  syl: Pick<Syllable, 'start_smp' | 'end_smp'>,
  u: number,
): number {
  const target = syl.start_smp + Math.round((syl.end_smp - syl.start_smp) * u);
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < curve.times_smp.length; i++) {
    const d = Math.abs(curve.times_smp[i] - target);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return curve.f0_hz[bestIdx] ?? 0;
}

/**
 * Build a realistic mock `predictSpeechProsody` reproducing the exact empirical ONNX behavior
 * of `Text2Prosody-Lite` on `LANG_IPA`:
 *  - Ignores `ˈ`/`ˌ` stress completely (returns identical 170->165 Hz F0 and 50/100 ms phones)
 *  - Maps both `ː` and `ˑ` identically to `is_long = 1.0` (~171 ms vowel / ~234 ms fricative)
 *  - Maps `̆` to `is_long = 0.0` (identical to plain 100 ms vowel / 114 ms fricative)
 */
function mockRealisticIpaProsodyPrediction(
  text: string,
  _speaker: string,
  _rateScale = 1,
  _lang?: string,
  _baseF0?: number,
  options?: { ipaSyllables?: prosodyModel.IpaProsodySyllableInput[] },
): Promise<Awaited<ReturnType<typeof prosodyModel.predictSpeechProsody>>> {
  const sylInputs =
    options?.ipaSyllables?.length
      ? options.ipaSyllables
      : (text.match(/\[[^\]]+\]/gu) ?? ['[p a]']).map((chunk) => ({
          text: chunk,
          phones: chunk.slice(1, -1).trim().split(/\s+/u).filter(Boolean),
          pause_ms: 0,
        }));

  const syllables: Record<string, Syllable> = {};
  const syllableOrder: string[] = [];
  const pitch: F0PinPoint[] = [];
  let curMs = 0;

  sylInputs.forEach((item, idx) => {
    const id = `pred_${idx + 1}`;
    const phones = item.phones.length ? item.phones : ['a'];
    const segDursMs = phones.map((p) => {
      const hasLongFlag = p.includes('ː') || p.includes('ˑ'); // exact prosody_timeline.py:582 behavior
      const tr = phoneTraits(p);
      if (tr.vowel) return hasLongFlag ? 171 : 100;
      if (tr.fricative) return hasLongFlag ? 234 : 114;
      if (tr.stop) return hasLongFlag ? 117 : 50;
      return hasLongFlag ? 160 : 90;
    });
    const startMs = curMs;
    const segments = phones.map((p, j) => {
      const s0 = curMs;
      curMs += segDursMs[j];
      return {
        id: `${id}_p${j}`,
        ipa: p,
        role: (phoneTraits(p).vowel ? 'nucleus' : 'onset') as 'nucleus' | 'onset',
        voiced: phoneTraits(p).voiced,
        elastic: phoneTraits(p).vowel,
        start_smp: msToSamples(s0),
        end_smp: msToSamples(curMs),
      };
    });
    const endMs = curMs;
    syllableOrder.push(id);
    syllables[id] = {
      id,
      text: item.text,
      ipa: phones,
      nucleus_index: Math.max(0, segments.findIndex((s) => s.role === 'nucleus')),
      start_smp: msToSamples(startMs),
      end_smp: msToSamples(endMs),
      anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
      segments,
      targets: [],
      overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
    };
    const f0Start = 172 - idx * 2;
    const f0End = 166 - idx * 2;
    pitch.push({ t_smp: msToSamples(startMs + 10), f0_hz: f0Start });
    pitch.push({ t_smp: msToSamples(endMs - 10), f0_hz: f0End });
    if (item.pause_ms && item.pause_ms > 0) {
      curMs += item.pause_ms;
    }
  });

  const totalSmp = msToSamples(curMs);
  return Promise.resolve({
    syllableOrder,
    syllables,
    totalSmp,
    pitch: prosodyModel.holdProsodyPinEnds(pitch, totalSmp),
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('IPA suprasegmentals & diacritics end-to-end verification', () => {
  it('splits internal stress/step/intonation marks, contiguous combining tones, spaced tone bars, and preserves creaky tone suffixes', () => {
    expect(splitIpaSpanTokens('paˈta')).toEqual(['[pa]', '[ˈta]']);
    expect(splitIpaSpanTokens('ˌfoʊnəˈtɪʃən')).toEqual(['[ˌfoʊnə]', '[ˈtɪʃən]']);
    expect(splitIpaSpanTokens('fɔlˈsɛtoʊ')).toEqual(['[fɔl]', '[ˈsɛtoʊ]']);
    expect(splitIpaSpanTokens('paꜜta')).toEqual(['[pa]', '[ꜜta]']);
    expect(splitIpaSpanTokens('paꜛˈta')).toEqual(['[pa]', '[ꜛˈta]']);
    expect(splitIpaSpanTokens('pa↗ta')).toEqual(['[pa]', '[↗ta]']);
    expect(splitIpaSpanTokens('pa↗')).toEqual(['[pa↗]']);
    expect(splitIpaSpanTokens('pa ↗')).toEqual(['[pa↗]']);
    expect(splitIpaSpanTokens('pa ˥ ta')).toEqual(['[pa˥]', '[ta]']);
    expect(splitIpaSpanTokens('pa ⁵ ta')).toEqual(['[pa⁵]', '[ta]']);

    // Contiguous combining tones split cleanly without breaking single-syllable codas or diphthongs
    expect(splitIpaSpanTokens('pátà')).toEqual(['[pá]', '[tà]']);
    expect(splitIpaSpanTokens('pʰátʰà')).toEqual(['[pʰá]', '[tʰà]']);
    expect(splitIpaSpanTokens('pán')).toEqual(['[pán]']);
    expect(splitIpaSpanTokens('páɪ')).toEqual(['[páɪ]']);

    // Bare global rise/fall & bare dot+step sentence classification
    expect(classifySentenceLanguage('pa ↗pa')).toBe('rule');
    expect(classifySentenceLanguage('pʰa ↘tʰa')).toBe('rule');
    expect(classifySentenceLanguage('はし(H↘L)')).toBe('ja');
    expect(classifySentenceLanguage('あꜜめ')).toBe('ja');
    expect(splitTextIntoSentences('pʰa.ꜛtʰa').map((s) => s.text)).toEqual(['pʰa.ꜛtʰa']);
    expect(splitTextIntoSentences('pʰa.↗tʰa').map((s) => s.text)).toEqual(['pʰa.↗tʰa']);

    // Bare precomposed IPA vowels detected without stealing European orthography
    expect(looksLikeBareIpaToken('pă')).toBe(true);
    expect(looksLikeBareIpaToken('pȁ')).toBe(true);
    expect(looksLikeBareIpaToken('pā')).toBe(true);
    expect(looksLikeBareIpaToken('café')).toBe(false);
    expect(looksLikeBareIpaToken('niño')).toBe(false);
    expect(looksLikeBareIpaToken('über')).toBe(false);

    // Standalone prosody marks outside brackets attach cleanly instead of being dropped
    const spacedRise = reviewText('[pa] ↗', 'Standard Chinese (Beijing)', new Map(), new Map());
    expect(spacedRise).toHaveLength(1);
    expect(parseIpaSuprasegmentals(spacedRise[0].ipa).globalIntonation).toBe('rise');
    const spacedStep = reviewText('pʰa ꜜ tʰa', 'Standard Chinese (Beijing)', new Map(), new Map());
    expect(spacedStep).toHaveLength(2);
    expect(parseIpaSuprasegmentals(spacedStep[1].ipa).stepOffsetSt).toBeCloseTo(-2.0, 5);

    // Creaky / breathy diacritic attached after Chao tone letters survives tokenization and transfers to vowel nucleus
    expect(splitIpaSpanTokens('ma˨˩ ma˨˩̰')).toEqual(['[ma˨˩]', '[ma˨˩̰]']);
    expect(splitIpaSpanTokens('ma˨˩̰ta˥')).toEqual(['[ma˨˩̰]', '[ta˥]']);
    expect(splitPhoneNotation('ma˨˩̰')).toEqual(['m', 'a\u0330']);
    expect(parseIpaSuprasegmentals('ma˨˩̰').effectiveTone).toBe('21');
    expect(splitPhoneNotation('pʰa˥̤')).toEqual(['pʰ', 'a\u0324']);
    expect(parseIpaSuprasegmentals('pʰa˥̤').effectiveTone).toBe('5');
  });

  it('produces clear F0, duration, and pressure prominence for ˈ and ˌ under BOTH neural prosody and equalSyllableDuration=auto', async () => {
    vi.spyOn(prosodyModel, 'predictSpeechProsody').mockImplementation(mockRealisticIpaProsodyPrediction);

    const compileNeural = (text: string) =>
      compileRuleSentence(text, {
        activeZhStd: 'Standard Chinese (Beijing)',
        personalByLang: EMPTY_PERSONAL,
        speaker: 'JD2',
        rateScale: 1,
        fRef: 165,
        poseSetId: 'default',
        clipId: 'c1',
        useTextProsody: true,
        stillCurrent: () => true,
      });

    const plain = (await compileNeural('[pa pa]'))!;
    const primary = (await compileNeural('[ˈpa pa]'))!;
    const secondary = (await compileNeural('[ˌpa pa]'))!;
    const internal = (await compileNeural('[paˈpa]'))!;

    expect(internal.syllableOrder).toHaveLength(2);

    const evalF0 = (c: CompiledSentenceData) => {
      const res = evaluateControlPitch(makeTestProject(c), c.syllableOrder.map((id) => c.syllables[id]), c.totalSmp, 165, true, false, c.voqsAnchors);
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error('expected dense f0');
      return res.value;
    };

    const plainF0 = medianSyllableF0Hz(evalF0(plain), plain.syllables[plain.syllableOrder[0]]);
    const priF0 = medianSyllableF0Hz(evalF0(primary), primary.syllables[primary.syllableOrder[0]]);
    const secF0 = medianSyllableF0Hz(evalF0(secondary), secondary.syllables[secondary.syllableOrder[0]]);
    const priStDelta = hzToSt(priF0, plainF0);
    const secStDelta = hzToSt(secF0, plainF0);

    expect(priStDelta).toBeGreaterThanOrEqual(2.5);
    expect(secStDelta).toBeGreaterThanOrEqual(1.0);
    expect(secStDelta).toBeLessThanOrEqual(1.8);
    expect(priF0).toBeGreaterThan(secF0);

    // Internal [paˈpa] puts higher F0 & longer duration on syllable 2
    const intCurve = evalF0(internal);
    const intF0_0 = medianSyllableF0Hz(intCurve, internal.syllables[internal.syllableOrder[0]]);
    const intF0_1 = medianSyllableF0Hz(intCurve, internal.syllables[internal.syllableOrder[1]]);
    expect(hzToSt(intF0_1, intF0_0)).toBeGreaterThanOrEqual(2.0);

    // Duration boost in neural mode (after equalSyllableDuration='auto' policy)
    const applyAuto = (c: CompiledSentenceData) => {
      const r = applySpeechTimingPolicy(
        makeClipFromCompiled(c),
        { f0_pins: [], phonation_anchors: {} },
        {
          equalDuration: { enabled: true, mode: 'auto', baseMs: EQUAL_SYLLABLE_BASE_MS_RANGE.default },
          syllableSourceKinds: c.syllableSourceKinds,
          neuralSyllableIds: c.neuralSyllableIds,
        },
      );
      return r.clip;
    };
    const plainClip = applyAuto(plain);
    const priClip = applyAuto(primary);
    const secClip = applyAuto(secondary);
    const dur0 = (clip: Clip) => samplesToMs(clip.syllables[clip.syllable_order[0]].end_smp - clip.syllables[clip.syllable_order[0]].start_smp);

    expect(dur0(priClip) / dur0(plainClip)).toBeGreaterThanOrEqual(1.18);
    expect(dur0(secClip) / dur0(plainClip)).toBeGreaterThanOrEqual(1.06);
    expect(dur0(priClip)).toBeGreaterThan(dur0(secClip));

    // Also verify toned IPA with equalSyllableDuration='auto' preserves stress duration contrast
    const tonedStress = compileRuleSentenceSync('[ˈpa˥ pa˥]', {
      activeZhStd: 'Standard Chinese (Beijing)',
      personalByLang: EMPTY_PERSONAL,
      speaker: 'JD2',
      rateScale: 1,
      fRef: 165,
      poseSetId: 'default',
      clipId: 'c2',
    })!;
    const tonedTimed = applyAuto(tonedStress);
    const ts0 = samplesToMs(tonedTimed.syllables[tonedTimed.syllable_order[0]].end_smp - tonedTimed.syllables[tonedTimed.syllable_order[0]].start_smp);
    const ts1 = samplesToMs(tonedTimed.syllables[tonedTimed.syllable_order[1]].end_smp - tonedTimed.syllables[tonedTimed.syllable_order[1]].start_smp);
    // Note syl 1 gets phrase-final 1.15x, syl 0 gets primary stress 1.22x -> syl 0 > syl 1!
    expect(ts0).toBeGreaterThan(ts1);

    // Ordinary English word covered by neural prosody must NOT be double-boosted by IPA stress overlay
    const cmu = parseCmu('HELLO  HH AH0 L OW1');
    const enCompiled = (await compileRuleSentence('hello', {
      activeZhStd: 'Standard Chinese (Beijing)',
      personalByLang: EMPTY_PERSONAL,
      cmuLexicon: cmu,
      speaker: 'JD2',
      rateScale: 1,
      fRef: 165,
      poseSetId: 'default',
      clipId: 'c-en',
      useTextProsody: true,
      stillCurrent: () => true,
    }))!;
    const enCurve = evalF0(enCompiled);
    const enStressF0 = medianSyllableF0Hz(enCurve, enCompiled.syllables[enCompiled.syllableOrder[1]]);
    expect(enStressF0).toBeLessThan(180); // untouched neural baseline (~167 Hz), NOT lifted by +3 st to ~200 Hz
  });

  it('maintains strict duration monotonicity (ːː > ː > ˑ > plain > ̆) for both vowels and consonants in neural and rule modes', async () => {
    vi.spyOn(prosodyModel, 'predictSpeechProsody').mockImplementation(mockRealisticIpaProsodyPrediction);

    const measureNeuralPhoneMs = async (ipa: string, phoneIdx: number): Promise<number> => {
      const c = (await compileRuleSentence(ipa, {
        activeZhStd: 'Standard Chinese (Beijing)',
        personalByLang: EMPTY_PERSONAL,
        speaker: 'JD2',
        rateScale: 1,
        fRef: 165,
        poseSetId: 'default',
        clipId: 'len',
        useTextProsody: true,
        stillCurrent: () => true,
      }))!;
      const seg = c.syllables[c.syllableOrder[0]].segments[phoneIdx];
      return samplesToMs(seg.end_smp - seg.start_smp);
    };

    const vExtraLong = await measureNeuralPhoneMs('[paːː pa]', 1);
    const vLong = await measureNeuralPhoneMs('[paː pa]', 1);
    const vHalf = await measureNeuralPhoneMs('[paˑ pa]', 1);
    const vPlain = await measureNeuralPhoneMs('[pa pa]', 1);
    const vShort = await measureNeuralPhoneMs('[pa\u0306 pa]', 1);

    expect(vExtraLong).toBeGreaterThan(vLong * 1.25);
    expect(vLong).toBeGreaterThan(vHalf * 1.2);
    expect(vHalf).toBeGreaterThan(vPlain * 1.2);
    expect(vPlain).toBeGreaterThan(vShort * 1.4);

    const cLong = await measureNeuralPhoneMs('[sːa sa]', 0);
    const cHalf = await measureNeuralPhoneMs('[sˑa sa]', 0);
    const cPlain = await measureNeuralPhoneMs('[sa sa]', 0);
    const cShort = await measureNeuralPhoneMs('[s\u0306a sa]', 0);

    expect(cLong).toBeGreaterThan(cHalf * 1.2);
    expect(cHalf).toBeGreaterThan(cPlain * 1.3);
    expect(cPlain).toBeGreaterThan(cShort * 1.4);

    // Rule mode + equalSyllableDuration='auto' (e.g. toned IPA) must preserve length hierarchy too!
    const measureTonedAutoMs = (ipa: string): number => {
      const c = compileRuleSentenceSync(ipa, {
        activeZhStd: 'Standard Chinese (Beijing)',
        personalByLang: EMPTY_PERSONAL,
        speaker: 'JD2',
        rateScale: 1,
        fRef: 165,
        poseSetId: 'default',
        clipId: 'len-toned',
      })!;
      const r = applySpeechTimingPolicy(
        makeClipFromCompiled(c),
        { f0_pins: [], phonation_anchors: {} },
        {
          equalDuration: { enabled: true, mode: 'auto', baseMs: EQUAL_SYLLABLE_BASE_MS_RANGE.default },
          syllableSourceKinds: c.syllableSourceKinds,
          neuralSyllableIds: c.neuralSyllableIds,
        },
      );
      const syl0 = r.clip.syllables[r.clip.syllable_order[0]];
      return samplesToMs(syl0.end_smp - syl0.start_smp);
    };

    const tLong = measureTonedAutoMs('[paː˥ pa˥]');
    const tHalf = measureTonedAutoMs('[paˑ˥ pa˥]');
    const tPlain = measureTonedAutoMs('[pa˥ pa˥]');
    const tShort = measureTonedAutoMs('[pa\u0306˥ pa˥]');
    const tGemCons = measureTonedAutoMs('[sːa˥ sa˥]');
    const tPlainCons = measureTonedAutoMs('[sa˥ sa˥]');

    expect(tLong).toBeGreaterThan(tHalf);
    expect(tHalf).toBeGreaterThan(tPlain);
    expect(tPlain).toBeGreaterThan(tShort * 1.25);
    expect(tGemCons).toBeGreaterThan(tPlainCons * 1.15);
  });

  it('implements cumulative upstep/downstep (ꜛ/ꜜ) staircase with prosodic boundary reset across neural and toned IPA', async () => {
    vi.spyOn(prosodyModel, 'predictSpeechProsody').mockImplementation(mockRealisticIpaProsodyPrediction);

    // 1. Unmarked IPA under neural prosody: ONE continuous run without F0 baseline tear
    const downstep = (await compileRuleSentence('[pa ꜜpa pa | pa]', {
      activeZhStd: 'Standard Chinese (Beijing)',
      personalByLang: EMPTY_PERSONAL,
      speaker: 'JD2',
      rateScale: 1,
      fRef: 165,
      poseSetId: 'default',
      clipId: 'ds',
      useTextProsody: true,
      stillCurrent: () => true,
    }))!;
    expect(downstep.syllableOrder).toHaveLength(4);
    expect(downstep.appliedMixedProsodyRuns).toBe(1);

    const dsEval = evaluateControlPitch(
      makeTestProject(downstep),
      downstep.syllableOrder.map((id) => downstep.syllables[id]),
      downstep.totalSmp,
      165,
      true,
      false,
    );
    expect(dsEval.ok).toBe(true);
    if (!dsEval.ok) throw new Error('f0 failed');
    const dsF0 = downstep.syllableOrder.map((id) => medianSyllableF0Hz(dsEval.value, downstep.syllables[id]));
    // syl 1 drops ~2.0 st from syl 0; syl 2 STAYS downstepped; syl 3 resets after `|`!
    expect(hzToSt(dsF0[1], dsF0[0])).toBeLessThanOrEqual(-1.7);
    expect(hzToSt(dsF0[2], dsF0[0])).toBeLessThanOrEqual(-1.7);
    expect(Math.abs(hzToSt(dsF0[3], dsF0[0]))).toBeLessThan(1.2);

    // 2. Double upstep in toned IPA
    const upstep = compileRuleSentenceSync('[ma˧ ꜛma˧ ꜛma˧ ‖ ma˧]', {
      activeZhStd: 'Standard Chinese (Beijing)',
      personalByLang: EMPTY_PERSONAL,
      speaker: 'JD2',
      rateScale: 1,
      fRef: 165,
      poseSetId: 'default',
      clipId: 'us',
    })!;
    const usEval = evaluateControlPitch(
      makeTestProject(upstep),
      upstep.syllableOrder.map((id) => upstep.syllables[id]),
      upstep.totalSmp,
      165,
      false,
      false,
    );
    expect(usEval.ok).toBe(true);
    if (!usEval.ok) throw new Error('f0 failed');
    const usF0 = upstep.syllableOrder.map((id) => medianSyllableF0Hz(usEval.value, upstep.syllables[id]));
    expect(hzToSt(usF0[1], usF0[0])).toBeGreaterThanOrEqual(1.3);
    expect(hzToSt(usF0[2], usF0[1])).toBeGreaterThanOrEqual(1.3);
    expect(hzToSt(usF0[3], usF0[2])).toBeLessThanOrEqual(-2.5); // reset after `‖`
  });

  it('produces clear single-syllable and multi-syllable global rise (↗) and fall (↘) contours in neural and rule modes', async () => {
    vi.spyOn(prosodyModel, 'predictSpeechProsody').mockImplementation(mockRealisticIpaProsodyPrediction);

    const compileN = (text: string) =>
      compileRuleSentence(text, {
        activeZhStd: 'Standard Chinese (Beijing)',
        personalByLang: EMPTY_PERSONAL,
        speaker: 'JD2',
        rateScale: 1,
        fRef: 165,
        poseSetId: 'default',
        clipId: 'gi',
        useTextProsody: true,
        stillCurrent: () => true,
      });

    // Single syllable rise vs fall (both prefix `[↗pa]` and suffix `[pa↗]`)
    for (const riseText of ['[↗pa]', '[pa↗]']) {
      const c = (await compileN(riseText))!;
      const ev = evaluateControlPitch(makeTestProject(c), [c.syllables[c.syllableOrder[0]]], c.totalSmp, 165, true, false);
      expect(ev.ok).toBe(true);
      if (!ev.ok) throw new Error('f0 failed');
      const syl = c.syllables[c.syllableOrder[0]];
      const stGain = hzToSt(f0AtFraction(ev.value, syl, 0.9), f0AtFraction(ev.value, syl, 0.1));
      expect(stGain, riseText).toBeGreaterThanOrEqual(3.0);
    }

    for (const fallText of ['[↘pa]', '[pa↘]']) {
      const c = (await compileN(fallText))!;
      const ev = evaluateControlPitch(makeTestProject(c), [c.syllables[c.syllableOrder[0]]], c.totalSmp, 165, true, false);
      expect(ev.ok).toBe(true);
      if (!ev.ok) throw new Error('f0 failed');
      const syl = c.syllables[c.syllableOrder[0]];
      const stDrop = hzToSt(f0AtFraction(ev.value, syl, 0.9), f0AtFraction(ev.value, syl, 0.1));
      expect(stDrop, fallText).toBeLessThanOrEqual(-3.0);
    }

    // Multi-syllable global rise spanning 3 syllables and resetting after `|`
    const multiRise = (await compileN('[↗pa ta ka | pa]'))!;
    const mrEval = evaluateControlPitch(
      makeTestProject(multiRise),
      multiRise.syllableOrder.map((id) => multiRise.syllables[id]),
      multiRise.totalSmp,
      165,
      true,
      false,
    );
    expect(mrEval.ok).toBe(true);
    if (!mrEval.ok) throw new Error('f0 failed');
    const mrF0 = multiRise.syllableOrder.map((id) => medianSyllableF0Hz(mrEval.value, multiRise.syllables[id]));
    expect(mrF0[1]).toBeGreaterThan(mrF0[0]);
    expect(mrF0[2]).toBeGreaterThan(mrF0[1]);
    expect(hzToSt(mrF0[2], mrF0[0])).toBeGreaterThanOrEqual(2.5);
    expect(hzToSt(mrF0[3], mrF0[2])).toBeLessThanOrEqual(-2.0); // resets after `|`

    // Rule mode (Pronunciation Explore) global fall also works
    const exploreFall = buildSourcePronunciation('[↘pa ta ka]', 'JD2', 'v1', 165, 1);
    const efProj = makeTestProject({
      syllableOrder: exploreFall.syllable_order,
      syllables: exploreFall.syllables,
      totalSmp: exploreFall.end_smp,
      f0Pins: [],
      voqsAnchors: [],
      badge: '',
      appliedMixedProsodyRuns: 0,
      skippedVoqsSymbols: [],
      missingLexiconItems: [],
    });
    const efEval = evaluateControlPitch(
      efProj,
      exploreFall.syllable_order.map((id) => exploreFall.syllables[id]),
      exploreFall.end_smp,
      165,
      false,
      false,
    );
    expect(efEval.ok).toBe(true);
    if (!efEval.ok) throw new Error('f0 failed');
    const efF0 = exploreFall.syllable_order.map((id) => medianSyllableF0Hz(efEval.value, exploreFall.syllables[id]));
    expect(hzToSt(efF0[2], efF0[0])).toBeLessThanOrEqual(-2.5);
  });

  it('honors utterance-initial pauses, exact medial pause hierarchy, syllable break, and liaison ‿', () => {
    const compileSync = (text: string, rateScale = 1) =>
      compileRuleSentenceSync(text, {
        activeZhStd: 'Standard Chinese (Beijing)',
        personalByLang: EMPTY_PERSONAL,
        speaker: 'JD2',
        rateScale,
        fRef: 165,
        poseSetId: 'default',
        clipId: 'pause',
      })!;

    // Utterance-initial timed pause `(0.5s)` preserved
    const leadTimed = compileSync('(0.5s) [pa]', 0.5);
    expect(samplesToMs(leadTimed.syllables[leadTimed.syllableOrder[0]].start_smp)).toBeCloseTo(500, 0);

    const leadInside = compileSync('[(0.5s) pa]');
    expect(samplesToMs(leadInside.syllables[leadInside.syllableOrder[0]].start_smp)).toBeCloseTo(500, 0);

    // Medial pause hierarchy
    const gapOf = (text: string, rateScale = 1) => {
      const c = compileSync(text, rateScale);
      const s0 = c.syllables[c.syllableOrder[0]];
      const s1 = c.syllables[c.syllableOrder[1]];
      return samplesToMs(s1.start_smp - s0.end_smp);
    };
    expect(gapOf('[pa.ta]')).toBe(0);
    expect(gapOf('[pa‿ta]')).toBe(0);
    expect(gapOf('[pa (.) ta]')).toBeCloseTo(80, 0);
    expect(gapOf('[pa | ta]')).toBeCloseTo(180, 0);
    expect(gapOf('[pa (..) ta]')).toBeCloseTo(180, 0);
    expect(gapOf('[pa ‖ ta]')).toBeCloseTo(350, 0);
    expect(gapOf('[pa (...) ta]')).toBeCloseTo(350, 0);
    expect(gapOf('[pa (0.5s) ta]', 0.5)).toBeCloseTo(500, 0);
  });

  it('synchronizes aspiration duration, coda_release, syllabic/non-syllabic role, target voicing, and text on timeline diacritic overlay', () => {
    // 1. Overlaying ʰ on a short 45 ms [p] in [pa] borrows from [a] for audible aspiration
    const segsPa = buildSegmentsForSyllable('s1', ['p', 'a'], 0, msToSamples(195), 'JD2', 'default', {
      speechPhoneMs: [45, 150],
    });
    const sylPa: Syllable = {
      id: 's1',
      text: '[↗pa]',
      ipa: ['p', 'a'],
      nucleus_index: 1,
      start_smp: 0,
      end_smp: msToSamples(195),
      anchor: { policy: 'nucleus_on_beat', lead_ms: 70, bias_ms: 0 },
      segments: segsPa,
      targets: [{ id: 's1_t0', span_id: 's1', start_smp: 0, end_smp: msToSamples(195), voiced: true, candidates: {} }],
      overrides: { poses: [{ seg_index: 0, seg_id: segsPa[0].id, delta: {} }], f0_resid: [], pressure: [], glottis: [] },
    };
    const prevIpa = [...sylPa.ipa];
    sylPa.segments[0] = replaceSegmentIpa(sylPa.segments[0], combineIpaDiacritic('p', 'ʰ'), 'JD2');
    sylPa.ipa[0] = sylPa.segments[0].ipa;
    syncSyllableAfterSegmentEdits(sylPa, prevIpa, new Set([0]), new Set([sylPa.segments[0].id]));

    expect(sylPa.segments[0].ipa).toBe('pʰ');
    expect(samplesToMs(sylPa.segments[0].end_smp - sylPa.segments[0].start_smp)).toBeGreaterThanOrEqual(90);
    expect(sylPa.segments[0].stop_timing?.aspiration_ms).toBeGreaterThanOrEqual(25);
    expect(samplesToMs(sylPa.segments[1].end_smp - sylPa.segments[1].start_smp)).toBeGreaterThanOrEqual(55);
    expect(sylPa.overrides.poses).toHaveLength(0);
    expect(sylPa.text).toBe('[↗pʰa]'); // preserves leading `↗`!

    // 2. Overlaying ̚ on coda [t] updates coda_release='unreleased' & unreleased stop_timing
    const segsPat = buildSegmentsForSyllable('s2', ['p', 'a', 't'], 0, msToSamples(260), 'JD2', 'default');
    const sylPat: Syllable = {
      id: 's2',
      text: '[pat]',
      ipa: ['p', 'a', 't'],
      nucleus_index: 1,
      start_smp: 0,
      end_smp: msToSamples(260),
      anchor: { policy: 'nucleus_on_beat', lead_ms: 70, bias_ms: 0 },
      segments: segsPat,
      targets: [{ id: 's2_t0', span_id: 's2', start_smp: 0, end_smp: msToSamples(260), voiced: true, candidates: {} }],
      overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
    };
    const prevPat = [...sylPat.ipa];
    sylPat.segments[2] = replaceSegmentIpa(sylPat.segments[2], combineIpaDiacritic('t', '\u031a'), 'JD2');
    sylPat.ipa[2] = sylPat.segments[2].ipa;
    syncSyllableAfterSegmentEdits(sylPat, prevPat, new Set([2]), new Set([sylPat.segments[2].id]));
    expect(sylPat.coda_release).toBe('unreleased');
    expect(sylPat.segments[2].stop_timing?.aspiration_ms).toBe(0);
    expect(sylPat.segments[2].stop_timing?.release_ms).toBe(1);

    // 3. Overlaying ̥ on single-vowel [a] updates targets[].voiced = false
    const segsA = buildSegmentsForSyllable('s3', ['a'], 0, msToSamples(200), 'JD2', 'default');
    const sylA: Syllable = {
      id: 's3',
      text: '[a]',
      ipa: ['a'],
      nucleus_index: 0,
      start_smp: 0,
      end_smp: msToSamples(200),
      anchor: { policy: 'nucleus_on_beat', lead_ms: 0, bias_ms: 0 },
      segments: segsA,
      targets: [{ id: 's3_t0', span_id: 's3', start_smp: 0, end_smp: msToSamples(200), voiced: true, candidates: {} }],
      overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
    };
    sylA.segments[0] = replaceSegmentIpa(sylA.segments[0], combineIpaDiacritic('a', '\u0325'), 'JD2');
    sylA.ipa[0] = sylA.segments[0].ipa;
    syncSyllableAfterSegmentEdits(sylA, ['a'], new Set([0]), new Set([sylA.segments[0].id]));
    expect(sylA.targets[0].voiced).toBe(false);

    // 4. Overlaying ̩ on [n] promotes it to nucleus
    const segsTn = buildSegmentsForSyllable('s4', ['t', 'n'], 0, msToSamples(220), 'JD2', 'default');
    const sylTn: Syllable = {
      id: 's4',
      text: '[tn]',
      ipa: ['t', 'n'],
      nucleus_index: 0,
      start_smp: 0,
      end_smp: msToSamples(220),
      anchor: { policy: 'nucleus_on_beat', lead_ms: 0, bias_ms: 0 },
      segments: segsTn,
      targets: [{ id: 's4_t0', span_id: 's4', start_smp: 0, end_smp: msToSamples(220), voiced: true, candidates: {} }],
      overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
    };
    sylTn.segments[1] = replaceSegmentIpa(sylTn.segments[1], combineIpaDiacritic('n', '\u0329'), 'JD2');
    sylTn.ipa[1] = sylTn.segments[1].ipa;
    syncSyllableAfterSegmentEdits(sylTn, ['t', 'n'], new Set([1]), new Set([sylTn.segments[1].id]));
    expect(sylTn.segments[1].role).toBe('nucleus');
    expect(sylTn.nucleus_index).toBe(1);

    // 5. syncSyllableTextFromSegments preserves trailing ↗ / ↘
    const sylTrail = { ...sylPa, text: '[pa↗]', ipa: ['pʰ', 'a'] };
    syncSyllableTextFromSegments(sylTrail, ['p', 'a']);
    expect(sylTrail.text).toBe('[pʰa↗]');

    // 6. skipAspirationBorrow respects explicit manual stop duration while still syncing metadata
    const segsManual = buildSegmentsForSyllable('s5', ['p', 'a'], 0, msToSamples(195), 'JD2', 'default', {
      speechPhoneMs: [45, 150],
    });
    const sylManual: Syllable = {
      id: 's5',
      text: '[pa]',
      ipa: ['p', 'a'],
      nucleus_index: 1,
      start_smp: 0,
      end_smp: msToSamples(195),
      anchor: { policy: 'nucleus_on_beat', lead_ms: 70, bias_ms: 0 },
      segments: segsManual,
      targets: [{ id: 's5_t0', span_id: 's5', start_smp: 0, end_smp: msToSamples(195), voiced: true, candidates: {} }],
      overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
    };
    sylManual.segments[0] = replaceSegmentIpa(sylManual.segments[0], 'pʰ', 'JD2');
    sylManual.ipa[0] = 'pʰ';
    syncSyllableAfterSegmentEdits(sylManual, ['p', 'a'], new Set([0]), new Set([sylManual.segments[0].id]), {
      skipAspirationBorrow: true,
    });
    expect(samplesToMs(sylManual.segments[0].end_smp - sylManual.segments[0].start_smp)).toBeCloseTo(45, 0);
    expect(sylManual.text).toBe('[pʰa]');
  });

  it('handles stacked stress + step + global rise/fall switches and multi-sentence intonation splits cleanly', async () => {
    vi.spyOn(prosodyModel, 'predictSpeechProsody').mockImplementation(mockRealisticIpaProsodyPrediction);

    // Multi-sentence rise then fall splits cleanly into 2 rule sentences
    const chunks = splitTextIntoSentences('[↗pa ta ka]。[↘pa ta ka]');
    expect(chunks.map((c) => c.text)).toEqual(['[↗pa ta ka]。', '[↘pa ta ka]']);
    expect(chunks.map((c) => c.language)).toEqual(['rule', 'rule']);

    // Rise followed immediately by fall inside one utterance (`[↗pa ↘ta]`)
    const switchCompiled = (await compileRuleSentence('[↗pa ↘ta]', {
      activeZhStd: 'Standard Chinese (Beijing)',
      personalByLang: EMPTY_PERSONAL,
      speaker: 'JD2',
      rateScale: 1,
      fRef: 165,
      poseSetId: 'default',
      clipId: 'sw',
      useTextProsody: true,
      stillCurrent: () => true,
    }))!;
    const swEval = evaluateControlPitch(
      makeTestProject(switchCompiled),
      switchCompiled.syllableOrder.map((id) => switchCompiled.syllables[id]),
      switchCompiled.totalSmp,
      165,
      true,
      false,
    );
    expect(swEval.ok).toBe(true);
    if (!swEval.ok) throw new Error('f0 failed');
    const s0 = switchCompiled.syllables[switchCompiled.syllableOrder[0]];
    const s1 = switchCompiled.syllables[switchCompiled.syllableOrder[1]];
    expect(hzToSt(f0AtFraction(swEval.value, s0, 0.9), f0AtFraction(swEval.value, s0, 0.1))).toBeGreaterThanOrEqual(3.0);
    expect(hzToSt(f0AtFraction(swEval.value, s1, 0.9), f0AtFraction(swEval.value, s1, 0.1))).toBeLessThanOrEqual(-3.0);

    // Stacked primary stress + downstep (`[ˈpa ꜜˈpa]`): second stressed syllable sits ~2 st below first
    const stacked = (await compileRuleSentence('[ˈpa ꜜˈpa]', {
      activeZhStd: 'Standard Chinese (Beijing)',
      personalByLang: EMPTY_PERSONAL,
      speaker: 'JD2',
      rateScale: 1,
      fRef: 165,
      poseSetId: 'default',
      clipId: 'stk',
      useTextProsody: true,
      stillCurrent: () => true,
    }))!;
    const stkEval = evaluateControlPitch(
      makeTestProject(stacked),
      stacked.syllableOrder.map((id) => stacked.syllables[id]),
      stacked.totalSmp,
      165,
      true,
      false,
    );
    expect(stkEval.ok).toBe(true);
    if (!stkEval.ok) throw new Error('f0 failed');
    const f0_a = medianSyllableF0Hz(stkEval.value, stacked.syllables[stacked.syllableOrder[0]]);
    const f0_b = medianSyllableF0Hz(stkEval.value, stacked.syllables[stacked.syllableOrder[1]]);
    expect(hzToSt(f0_b, f0_a)).toBeLessThanOrEqual(-1.7);

    // Lexical tone + global rise (`[ma˧ ↗ma˧]`): second syllable rises clearly above the first
    const toneRise = compileRuleSentenceSync('[ma˧ ↗ma˧]', {
      activeZhStd: 'Standard Chinese (Beijing)',
      personalByLang: EMPTY_PERSONAL,
      speaker: 'JD2',
      rateScale: 1,
      fRef: 165,
      poseSetId: 'default',
      clipId: 'tr',
    })!;
    const trEval = evaluateControlPitch(
      makeTestProject(toneRise),
      toneRise.syllableOrder.map((id) => toneRise.syllables[id]),
      toneRise.totalSmp,
      165,
      false,
      false,
    );
    expect(trEval.ok).toBe(true);
    if (!trEval.ok) throw new Error('f0 failed');
    const trS1 = toneRise.syllables[toneRise.syllableOrder[1]];
    expect(hzToSt(f0AtFraction(trEval.value, trS1, 0.9), f0AtFraction(trEval.value, trS1, 0.2))).toBeGreaterThanOrEqual(2.5);
  });
});
