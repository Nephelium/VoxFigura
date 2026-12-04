import { describe, expect, it } from 'vitest';
import {
  CommandBus,
  SAMPLE_RATE_HZ,
  applyJsonPatch,
  retime,
  schedule,
  type VcProject,
} from '@vocalcut/core';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateProject } from '../packages/core-ts/src/project-validation';

function makeStarterProject(): VcProject {
  return {
    schema: 'vocalcut/project',
    schema_version: 1,
    revision: 1,
    id: 'prj_phase1',
    name: 'Phase1 Test',
    settings: {
      sample_rate_hz: SAMPLE_RATE_HZ,
      fps: 60,
      size_px: [1920, 1080],
      tempo_map: [{ tick: 0, bpm: 120 }],
      ppq: 480,
      time_signature: [4, 4],
      default_lead_policy: 'nucleus_on_beat',
      compute_device: 'wasm-cpu',
    },
    voice_order: ['vo_a'],
    voices: {
      vo_a: {
        id: 'vo_a',
        speaker: 'W02',
        dimension: '3d',
        geometry: 'm10/r21',
        sections: 65,
        preset_pack: { id: 'pk_default_ipa', sha256: 'builtin' },
        f0_ref_hz: 200,
        range_st: [-6, 14],
        seed: 20261120,
      },
    },
    asset_order: [],
    assets: {},
    track_order: ['tr_tg', 'tr_art', 'tr_phon', 'tr_f0', 'tr_ps', 'tr_sub'],
    tracks: {
      tr_tg: { id: 'tr_tg', kind: 'textgrid', voice_id: 'vo_a', tiers: ['syllable', 'phone'] },
      tr_art: { id: 'tr_art', kind: 'articulation', voice_id: 'vo_a', clip_order: ['cl_v1'] },
      tr_phon: { id: 'tr_phon', kind: 'phonation', voice_id: 'vo_a' },
      tr_f0: { id: 'tr_f0', kind: 'f0', voice_id: 'vo_a' },
      tr_ps: { id: 'tr_ps', kind: 'pressure', voice_id: 'vo_a' },
      tr_sub: { id: 'tr_sub', kind: 'subtitle' },
    },
    clip_order: ['cl_v1'],
    clips: {
      cl_v1: {
        id: 'cl_v1',
        kind: 'phrase',
        voice_id: 'vo_a',
        start_smp: 0,
        end_smp: 48000,
        variants: ['synth'],
        active_variant: 'synth',
        source: { lyrics: '好朵', lang: 'cmn' },
        syllable_order: ['sy_0001', 'sy_0002'],
        syllables: {
          sy_0001: {
            id: 'sy_0001',
            text: '好',
            ipa: ['x', 'aʊ'],
            nucleus_index: 1,
            start_smp: 0,
            end_smp: 24000,
            tone_levels: '21',
            anchor: { tick: 0, policy: 'nucleus_on_beat', lead_ms: 80, bias_ms: 0 },
            segments: [
              { id: 'sg_1_0', ipa: 'x', role: 'onset', start_smp: 0, end_smp: 4800, voiced: false, elastic: true },
              { id: 'sg_1_1', ipa: 'aʊ', role: 'nucleus', start_smp: 4800, end_smp: 24000, voiced: true, elastic: true },
            ],
            targets: [
              {
                id: 'qta_1',
                span_id: 'sy_0001',
                start_smp: 0,
                end_smp: 24000,
                voiced: true,
                candidates: { score: { m_st_per_s: 0, b_end_st: 4, lambda_per_s: 70, source: 'score' } },
              },
            ],
            overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
          },
          sy_0002: {
            id: 'sy_0002',
            text: '朵',
            ipa: ['t', 'w', 'ɔ'],
            nucleus_index: 2,
            start_smp: 24000,
            end_smp: 48000,
            tone_levels: '214',
            anchor: { tick: 480, policy: 'nucleus_on_beat', lead_ms: 80, bias_ms: 0 },
            segments: [
              {
                id: 'sg_2_0',
                ipa: 't',
                role: 'onset',
                start_smp: 24000,
                end_smp: 27840,
                voiced: false,
                elastic: false,
                stop_timing: { closure_ms: 60, release_ms: 8, aspiration_ms: 12, vot_ms: 20, auto_generated: true },
              },
              { id: 'sg_2_1', ipa: 'ɔ', role: 'nucleus', start_smp: 27840, end_smp: 48000, voiced: true, elastic: true },
            ],
            targets: [
              {
                id: 'qta_2',
                span_id: 'sy_0002',
                start_smp: 24000,
                end_smp: 48000,
                voiced: true,
                candidates: { score: { m_st_per_s: 0, b_end_st: 7, lambda_per_s: 70, source: 'score' } },
              },
            ],
            overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
          },
        },
      },
    },
    layer_order: ['ly_sub'],
    layers: {
      ly_sub: { id: 'ly_sub', kind: 'subtitle', z_index: 10, visible: true },
    },
    phonation_anchor_order: ['ph_1', 'ph_2'],
    phonation_anchors: {
      ph_1: { id: 'ph_1', t_smp: 2400, regime: 'modal', blend: 1, syllable_id: 'sy_0001' },
      ph_2: { id: 'ph_2', t_smp: 38400, regime: 'modal', blend: 1, syllable_id: 'sy_0002' },
    },
    render: {
      container: 'mp4',
      video: 'h264',
      audio: 'aac',
      safe_margin_px: [96, 54],
      max_width_px: 1920,
      max_height_px: 1080,
    },
  };
}

describe('Phase 1 audit regression suite', () => {
  it('f0.set_vibrato with flat args does not leak syllable_id into schema validation', () => {
    const bus = new CommandBus(makeStarterProject());
    const res = bus.execute({
      op: 'f0.set_vibrato',
      args: {
        syllable_id: 'sy_0001',
        enabled: true,
        rate_hz: 5.5,
        depth_cents: 45,
      },
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const proj = bus.getProject();
    const vib = proj.clips.cl_v1.syllables.sy_0001.overrides.vibrato as Record<string, unknown> | undefined;
    expect(vib).toBeDefined();
    expect('syllable_id' in (vib ?? {})).toBe(false);
    expect(validateProject(proj).ok).toBe(true);
  });

  it('applyJsonPatch rejects prototype pollution keys and invalid array indices', () => {
    const sample = { items: ['a', 'b'], nested: { count: 1 } };
    expect(() => applyJsonPatch(sample, [{ op: 'replace', path: '/__proto__/polluted', value: true }])).toThrow();
    expect(() => applyJsonPatch(sample, [{ op: 'add', path: '/constructor/prototype/evil', value: 1 }])).toThrow();
    expect(() => applyJsonPatch(sample, [{ op: 'replace', path: '/nested/prototype', value: 2 }])).toThrow();
    expect(() => applyJsonPatch(sample, [{ op: 'replace', path: '/items/99', value: 'x' }])).toThrow();
    expect(() => applyJsonPatch(sample, [{ op: 'replace', path: '/items/NaN', value: 'x' }])).toThrow();

    const okPatched = applyJsonPatch(sample, [{ op: 'replace', path: '/items/1', value: 'z' }]);
    expect(okPatched.items).toEqual(['a', 'z']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('retimeSegment rejects overlap with preceding segment, preserves upstream anchors, and obeys minRigidSmp', () => {
    const proj = makeStarterProject();
    const clip = proj.clips.cl_v1;

    // Overlap into preceding segment must be rejected
    const overlapRes = retime(
      clip,
      { clip_id: clip.id, syllable_id: 'sy_0001', segment_id: 'sg_1_1', new_start_smp: 4000, new_end_smp: 24000 },
      proj.phonation_anchors,
      [],
    );
    expect(overlapRes.ok).toBe(false);

    // Extending second segment preserves upstream segment boundaries and anchor time
    const validRes = retime(
      clip,
      { clip_id: clip.id, syllable_id: 'sy_0001', segment_id: 'sg_1_1', new_end_smp: 26400 },
      proj.phonation_anchors,
      [],
    );
    expect(validRes.ok).toBe(true);
    if (validRes.ok) {
      expect(validRes.value.clip.syllables.sy_0001.segments[0].start_smp).toBe(0);
      expect(validRes.value.clip.syllables.sy_0001.segments[0].end_smp).toBe(4800);
      expect(validRes.value.phonation_anchors.ph_1.t_smp).toBe(2400);
    }

    // Compressing below 20 ms rigid vowel floor fails instead of violating floor
    const crushRes = retime(
      clip,
      { clip_id: clip.id, syllable_id: 'sy_0001', segment_id: 'sg_1_1', new_end_smp: 4800 + 240 },
      proj.phonation_anchors,
      [],
    );
    expect(crushRes.ok).toBe(false);
    if (!crushRes.ok) {
      expect(crushRes.error.code).toBe('rigid_floor');
    }
  });

  it('scheduler skips instrumental notes cleanly without shifting sung syllable pitches', () => {
    const res = schedule({
      bpm: 120,
      f_ref_hz: 200,
      score: {
        bpm: 120,
        vibrato: false,
        notes: [
          { midi: 60, beats: 1, carry: false, instrumental: true },
          { midi: 62, beats: 1, carry: false },
          { midi: 64, beats: 1, carry: false },
        ],
      },
      syllables: [
        {
          id: 'sy_a',
          text: '啊',
          segments: [{ id: 'sg_a', ipa: 'a', role: 'nucleus', voiced: true, preferred_ms: 400 }],
        },
        {
          id: 'sy_b',
          text: '依',
          segments: [{ id: 'sg_b', ipa: 'i', role: 'nucleus', voiced: true, preferred_ms: 400 }],
        },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // Sample midpoint/late frame of each syllable's F0 trajectory:
    // First sung syllable must use D4 (MIDI 62 ≈ 293.66 Hz), skipping instrumental C4 (MIDI 60 ≈ 261.63 Hz)
    const stepSmp = res.value.step_smp;
    const sylA = res.value.syllables[0];
    const sylB = res.value.syllables[1];
    const idxA = Math.min(res.value.f0_hz.length - 1, Math.floor((sylA.start_smp + sylA.end_smp) / 2 / stepSmp));
    const idxB = Math.min(res.value.f0_hz.length - 1, Math.floor((sylB.start_smp + sylB.end_smp) / 2 / stepSmp));
    expect(Math.abs(res.value.f0_hz[idxA] - 293.66)).toBeLessThan(8);
    expect(Math.abs(res.value.f0_hz[idxB] - 329.63)).toBeLessThan(8);
  });

  it('cantonese-dictionary resolves asset base URL cleanly via import.meta.env.BASE_URL', () => {
    const src = readFileSync(resolve(process.cwd(), 'packages/g2p-ts/src/cantonese-dictionary.ts'), 'utf8');
    expect(src).toContain('env?.BASE_URL');
    expect(src).toContain('${ASSET_BASE}vocal-tract/assets/yue-jyutping-v1/');
  });
});
