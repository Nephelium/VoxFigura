import { describe, expect, it } from 'vitest';
import { SAMPLE_RATE_HZ, msToSamples, type Clip, type VcProject } from '@vocalcut/core';
import {
  planReverseProjectPhonemes,
  reverseChannelSamples,
} from '@/components/research/phoneme-reverse';

function makeTestProject(): VcProject {
  // Leading 200ms silence, then:
  // s1 "有" [j (140ms), oʊ (100ms)] at [200..440ms), tone 214, rising qTA target m=+20, b_end=4
  // 100ms pause [440..540ms)
  // s2 "回" [w (120ms), eɪ (240ms)] at [540..900ms), tone 35
  // Trailing 100ms silence [900..1000ms)
  const s1Start = msToSamples(200);
  const s1Mid = msToSamples(340);
  const s1End = msToSamples(440);
  const s2Start = msToSamples(540);
  const s2Mid = msToSamples(660);
  const s2End = msToSamples(900);
  const clipEnd = msToSamples(1000);

  const clip: Clip = {
    id: 'clip_1',
    kind: 'phrase',
    voice_id: 'v1',
    start_smp: 0,
    end_smp: clipEnd,
    variants: ['original', 'synth'],
    active_variant: 'synth',
    syllable_order: ['s1', 's2'],
    syllables: {
      s1: {
        id: 's1',
        text: '有',
        ipa: ['j', 'oʊ'],
        nucleus_index: 1,
        start_smp: s1Start,
        end_smp: s1End,
        tone_levels: '214',
        anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
        segments: [
          { id: 'seg_j', ipa: 'j', start_smp: s1Start, end_smp: s1Mid, role: 'onset', elastic: false, voiced: true },
          { id: 'seg_ou', ipa: 'oʊ', start_smp: s1Mid, end_smp: s1End, role: 'nucleus', elastic: true, voiced: true },
        ],
        targets: [
          {
            id: 't1',
            span_id: 's1',
            start_smp: s1Start,
            end_smp: s1End,
            candidates: {
              default: { m_st_per_s: 20, b_end_st: 4, lambda_per_s: 25, source: 'default' },
            },
          },
        ],
        overrides: {
          poses: [{ seg_index: 0, seg_id: 'seg_j', delta: { TTX: 0.2 } }],
          f0_resid: [{ id: 'r1', span_id: 's1', feather_ms: 30, points: [{ u: 0.2, st: 1 }, { u: 0.8, st: -1 }] }],
          pressure: [{ u: 0.25, pressure_pa: 900 }],
          glottis: [{ u0: 0.1, u1: 0.4, preset: 'breathy', blend: 0.6 }],
        },
      },
      s2: {
        id: 's2',
        text: '回',
        ipa: ['w', 'eɪ'],
        nucleus_index: 1,
        start_smp: s2Start,
        end_smp: s2End,
        tone_levels: '35',
        anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
        segments: [
          { id: 'seg_w', ipa: 'w', start_smp: s2Start, end_smp: s2Mid, role: 'onset', elastic: false, voiced: true },
          { id: 'seg_ei', ipa: 'eɪ', start_smp: s2Mid, end_smp: s2End, role: 'nucleus', elastic: true, voiced: true },
        ],
        targets: [],
        overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
      },
    },
  };

  return {
    schema_version: '1.0',
    id: 'proj_1',
    name: 'Reverse Test',
    sample_rate_hz: SAMPLE_RATE_HZ,
    revision: 1,
    voices: {
      v1: { id: 'v1', name: 'V1', speaker: 'JD2', f0_ref_hz: 165 },
    },
    clip_order: ['clip_1'],
    clips: { clip_1: clip },
    f0_pins: [
      {
        id: 'pin_1',
        start_smp: msToSamples(200),
        end_smp: msToSamples(800),
        points: [
          { t_smp: msToSamples(200), f0_hz: 140 },
          { t_smp: msToSamples(800), f0_hz: 220 },
        ],
        transition_ms: 30,
        exit_fit_ms: 35,
      },
    ],
    phonation_anchor_order: ['a1', 'a2'],
    phonation_anchors: {
      a1: { id: 'a1', t_smp: msToSamples(250), regime: 'modal', blend: 1 },
      a2: { id: 'a2', t_smp: msToSamples(700), regime: 'breathy', blend: 0.8 },
    },
    vibrato: { enabled: false, rate_hz: 5.5, depth_cents: 25, delay_ms: 200, fade_in_ms: 120, fade_out_ms: 90, min_hold_ms: 400 },
    perturbation: { flutter: 0, shimmer: 0, seed: 1 },
  } as unknown as VcProject;
}

describe('phoneme-reverse playful tools', () => {
  it('mirrors all phonemes, syllable timings, gaps, qTA slopes, overrides, F0 pins, and phonation anchors across whole clip', () => {
    const project = makeTestProject();
    const res = planReverseProjectPhonemes(project, 'clip_1');
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.reversedPhonemeCount).toBe(4);
    expect(res.reversedSyllableCount).toBe(2);
    expect(res.nextClip.syllable_order).toEqual(['s2', 's1']);

    // Flat phoneme sequence must be exact reverse: [eɪ (240ms), w (120ms), oʊ (100ms), j (140ms)]
    const flat = res.nextClip.syllable_order.flatMap((id) => res.nextClip.syllables[id].segments);
    expect(flat.map((s) => s.ipa)).toEqual(['eɪ', 'w', 'oʊ', 'j']);
    expect(flat.map((s) => s.end_smp - s.start_smp)).toEqual([
      msToSamples(240),
      msToSamples(120),
      msToSamples(100),
      msToSamples(140),
    ]);

    // Trailing 100ms silence became leading 100ms silence; leading 200ms became trailing 200ms
    const revS2 = res.nextClip.syllables.s2;
    const revS1 = res.nextClip.syllables.s1;
    expect(revS2.start_smp).toBe(msToSamples(100));
    expect(revS2.end_smp).toBe(msToSamples(460));
    expect(revS1.start_smp).toBe(msToSamples(560));
    expect(revS1.end_smp).toBe(msToSamples(800));
    expect(revS1.tone_levels).toBe('412');
    expect(revS2.tone_levels).toBe('53');

    // qTA slope flipped: original x(0) = 4 - 20*0.24 = -0.8, x(0.24) = 4 -> reversed m = -20, b_end = -0.8
    const cand = revS1.targets[0].candidates.default!;
    expect(cand.m_st_per_s).toBeCloseTo(-20, 3);
    expect(cand.b_end_st).toBeCloseTo(-0.8, 3);

    // Pose override followed seg_j from index 0 -> index 1
    expect(revS1.overrides.poses[0].seg_index).toBe(1);
    expect(revS1.overrides.poses[0].seg_id).toBe('seg_j');
    expect(revS1.overrides.pressure[0].u).toBeCloseTo(0.75, 5);
    expect(revS1.overrides.glottis[0].u0).toBeCloseTo(0.6, 5);
    expect(revS1.overrides.glottis[0].u1).toBeCloseTo(0.9, 5);

    // F0 pins & phonation anchors mirrored across [0, 1000ms]
    expect(res.nextProject.f0_pins?.[0].points).toEqual([
      { t_smp: msToSamples(200), f0_hz: 220 },
      { t_smp: msToSamples(800), f0_hz: 140 },
    ]);
    expect(res.nextProject.phonation_anchor_order).toEqual(['a2', 'a1']);
    expect(res.nextProject.phonation_anchors.a2.t_smp).toBe(msToSamples(300));
    expect(res.nextProject.phonation_anchors.a1.t_smp).toBe(msToSamples(750));

    // Applying a second time is an exact involution (restores original phoneme order & timestamps!)
    const twice = planReverseProjectPhonemes(res.nextProject, 'clip_1');
    expect(twice.ok).toBe(true);
    if (!twice.ok) return;
    expect(twice.nextClip.syllable_order).toEqual(['s1', 's2']);
    const flatTwice = twice.nextClip.syllable_order.flatMap((id) => twice.nextClip.syllables[id].segments);
    expect(flatTwice.map((s) => s.ipa)).toEqual(['j', 'oʊ', 'w', 'eɪ']);
    expect(twice.nextClip.syllables.s1.start_smp).toBe(msToSamples(200));
  });

  it('reverses a single selected multi-phoneme syllable in place without disturbing neighbors', () => {
    const project = makeTestProject();
    const res = planReverseProjectPhonemes(project, 'clip_1', new Set(['s1']));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.nextClip.syllable_order).toEqual(['s1', 's2']);
    expect(res.nextClip.syllables.s1.segments.map((s) => s.ipa)).toEqual(['oʊ', 'j']);
    expect(res.nextClip.syllables.s2.segments.map((s) => s.ipa)).toEqual(['w', 'eɪ']);
  });

  it('reverses audio channel samples cleanly without mutating the source array', () => {
    const src = new Float32Array([0.1, 0.2, 0.3, -0.4]);
    const rev = reverseChannelSamples(src);
    expect(Array.from(rev)).toEqual([
      expect.closeTo(-0.4, 6),
      expect.closeTo(0.3, 6),
      expect.closeTo(0.2, 6),
      expect.closeTo(0.1, 6),
    ]);
    expect(src[0]).toBeCloseTo(0.1, 6);
  });
});
