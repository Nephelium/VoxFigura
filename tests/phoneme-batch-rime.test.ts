import { describe, expect, it } from 'vitest';
import { msToSamples, type Clip, type Syllable } from '@vocalcut/core';
import type { LyricRow } from '@/components/studio/arranger-edit';
import { buildSegmentsForSyllable } from '@/components/research/research-utils';
import {
  computeRimeReplacement,
  planPhonemeBatchTransform,
  splitLeadingDiphthongOnglide,
  validateReplacementIpaInput,
} from '@/components/studio/arranger-phoneme-batch';
import { planClipPhonemeBatchTransform } from '@/components/research/clip-phoneme-batch';

function makeRow(id: string, char: string, ipa: string): LyricRow {
  return { id, char, ipa, choices: [ipa], score: '[1]/', restBefore: 0 };
}

function makeSyllable(id: string, text: string, phones: string[], startMs: number, durMs: number): Syllable {
  const startSmp = msToSamples(startMs);
  const endSmp = msToSamples(startMs + durMs);
  const segments = buildSegmentsForSyllable(id, phones, startSmp, endSmp, 'JD2');
  return {
    id,
    text,
    ipa: segments.map((s) => s.ipa),
    nucleus_index: Math.max(0, segments.findIndex((s) => s.role === 'nucleus')),
    start_smp: startSmp,
    end_smp: endSmp,
    tone_levels: '55',
    anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
    segments,
    targets: [{
      id: `${id}_t0`,
      span_id: id,
      start_smp: startSmp,
      end_smp: endSmp,
      candidates: { default: { m_st_per_s: 0, b_end_st: 2.5, lambda_per_s: 34, source: 'default' } },
    }],
    overrides: {
      poses: [],
      f0_resid: [],
      pressure: [{ u: 0, pressure_pa: 800 }, { u: 1, pressure_pa: 760 }],
      glottis: [{ u0: 0, u1: 1, preset: 'modal', blend: 1 }],
    },
  };
}

function makeClip(): Clip {
  const syls = [
    makeSyllable('syl_0', '关', ['k', 'w', 'a', 'n'], 0, 320),
    makeSyllable('syl_1', '有', ['j', 'ə', 'u'], 320, 260),
  ];
  return {
    id: 'clip_rime',
    kind: 'phrase',
    voice_id: 'voice_lead',
    start_smp: 0,
    end_smp: msToSamples(580),
    variants: ['synth'],
    active_variant: 'synth',
    syllable_order: syls.map((s) => s.id),
    syllables: Object.fromEntries(syls.map((s) => [s.id, s])),
  };
}

describe('Phoneme batch rime (韵母) replacement', () => {
  it('replaces the whole rime including medials by default and keeps tone envelopes', () => {
    const rows = [makeRow('r0', '关', 'kwan˥'), makeRow('r1', '羊', 'jaŋ˧˥'), makeRow('r2', '饿', 'ɤ˥˩')];
    const plan = planPhonemeBatchTransform(rows, { kind: 'replace_rime', replacementIpa: 'a', keepMedial: false });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.patches.get('r0')?.ipa).toBe('ka˥');
    expect(plan.patches.get('r1')?.ipa).toBe('a˧˥');
    expect(plan.patches.get('r2')?.ipa).toBe('a˥˩');
    expect(plan.changedCount).toBe(3);
  });

  it('keeps medials / glides when requested and replaces only nucleus + coda', () => {
    const rows = [makeRow('r0', '关', 'kwan˥'), makeRow('r1', '羊', 'jaŋ˧˥'), makeRow('r2', '班', 'pan˥')];
    const plan = planPhonemeBatchTransform(rows, { kind: 'replace_rime', replacementIpa: '[əŋ]', keepMedial: true });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.patches.get('r0')?.ipa).toBe('kwəŋ˥');
    expect(plan.patches.get('r1')?.ipa).toBe('jəŋ˧˥');
    expect(plan.patches.get('r2')?.ipa).toBe('pəŋ˥');
  });

  it('splits merged onglides only when keeping medials', () => {
    expect(splitLeadingDiphthongOnglide('u̯a')).toEqual({ onglide: 'u̯', rest: 'a' });
    expect(splitLeadingDiphthongOnglide('a')).toEqual({ onglide: '', rest: 'a' });
    expect(computeRimeReplacement(['k', 'u̯a'], 1, 1, ['o'], true)).toEqual({ phones: ['k', 'u̯', 'o'], keptCount: 1 });
    expect(computeRimeReplacement(['k', 'u̯a'], 1, 1, ['o'], false)).toEqual({ phones: ['k', 'o'], keptCount: 1 });
  });

  it('rejects empty or segment-free rime input without guessing', () => {
    expect(validateReplacementIpaInput('', 'rime').ok).toBe(false);
    expect(validateReplacementIpaInput('˥˩', 'rime').ok).toBe(false);
    const plan = planPhonemeBatchTransform([makeRow('r0', '关', 'kwan˥')], { kind: 'replace_rime', replacementIpa: ' ', keepMedial: false });
    expect(plan.ok).toBe(false);
  });

  it('keeps the onset duration on the Synthesis page and fills the syllable with the new rime', () => {
    const clip = makeClip();
    const before = clip.syllables.syl_0;
    const onsetEnd = before.segments[0].end_smp;
    const plan = planClipPhonemeBatchTransform(clip, { kind: 'replace_rime', replacementIpa: 'a', keepMedial: false });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const syl = plan.nextClip.syllables.syl_0;
    expect(syl.segments.map((s) => s.ipa)).toEqual(['k', 'a']);
    expect(syl.segments[0].start_smp).toBe(before.start_smp);
    expect(syl.segments[0].end_smp).toBe(onsetEnd);
    expect(syl.segments[syl.segments.length - 1].end_smp).toBe(before.end_smp);
    expect(syl.start_smp).toBe(before.start_smp);
    expect(syl.end_smp).toBe(before.end_smp);
    expect(syl.targets).toEqual(before.targets);
    // Input clip is never mutated.
    expect(clip.syllables.syl_0.segments.map((s) => s.ipa)).toEqual(['k', 'w', 'a', 'n']);
  });

  it('keeps zero-onset glides on the Synthesis page when medials are preserved', () => {
    const clip = makeClip();
    const plan = planClipPhonemeBatchTransform(clip, { kind: 'replace_rime', replacementIpa: 'a', keepMedial: true }, {
      targetSyllableIds: new Set(['syl_1']),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.nextClip.syllables.syl_1.segments.map((s) => s.ipa)).toEqual(['j', 'a']);
    expect(plan.nextClip.syllables.syl_0.segments.map((s) => s.ipa)).toEqual(['k', 'w', 'a', 'n']);
  });
});
