import { describe, expect, it } from 'vitest';
import {
  CANTONESE_DIALECT_PACK,
  CommandBus,
  MANDARIN_DIALECT_PACK,
  PHONATION_M27_ANCHORS,
  PHONATION_REGIMES,
  SAMPLE_RATE_HZ,
  alignContinuumLandmarks,
  applyDialectSandhi,
  applyJsonPatch,
  buildContinuum2D,
  calibrateMonosyllableTone,
  diffJsonPatch,
  evalF0,
  evalQtaSegmentAt,
  evaluatePhonationAnchorsAt,
  evaluatePhonationTrackDense,
  heldPhonationAt,
  exportPitchTier,
  exportSubtitles,
  getRulesByTopic,
  importPtbVocalJson,
  parseChannelAProposalBlocks,
  parseNumberedScore,
  parsePitchTier,
  parseTextGrid,
  parseVcProject,
  projectToTextGrid,
  retime,
  schedule,
  serializeVcProject,
  stringifyTextGrid,
  toneLevelsToQtaTargets,
  validateProject,
  type ContinuumLandmark,
  type PhonationAnchor,
  type VcProject,
} from '@vocalcut/core';
import {
  M27Adapter,
  VocalEngineTransport,
  mapComputeDeviceToTorch,
} from '@vocalcut/model-adapters';

function makeStarterProject(): VcProject {
  return {
    schema: 'vocalcut/project',
    schema_version: 1,
    revision: 1,
    id: 'prj_test',
    name: 'Test Project',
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
            nucleus_index: 1,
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
      ph_1: { id: 'ph_1', t_smp: 0, regime: 'modal', blend: 1, syllable_id: 'sy_0001' },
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

describe('VocalCut Core Kernel Tests', () => {
  it('1. 120 BPM 4800 / 28800 采样踩拍与 80 ms 字头前置 (0.520 s)', () => {
    const res = schedule({
      bpm: 120,
      leading_reserve_ms: 100, // 4800 samples @ 48 kHz
      f_ref_hz: 200,
      syllables: [
        {
          id: 'sy_1',
          text: '好',
          note_hz: 261.63,
          note_beats: 1,
          segments: [
            { id: 'sg_1_v', ipa: 'a', role: 'nucleus', voiced: true, preferred_ms: 400 },
          ],
        },
        {
          id: 'sy_2',
          text: '来',
          note_hz: 293.66,
          note_beats: 1,
          segments: [
            { id: 'sg_2_l', ipa: 'l', role: 'onset', voiced: true, preferred_ms: 80 },
            { id: 'sg_2_v', ipa: 'aɪ', role: 'nucleus', voiced: true, preferred_ms: 400 },
          ],
        },
      ],
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.leading_reserve_smp).toBe(4800);
    expect(res.value.syllables[0].nucleus_start_smp).toBe(4800);
    expect(res.value.syllables[1].nucleus_start_smp).toBe(28800);

    const segL = res.value.segments.find((s) => s.id === 'sg_2_l')!;
    expect(segL.start_smp).toBe(24960); // 0.520 s * 48000 = 24960
    expect(segL.end_smp).toBe(28800);
  });

  it('2. qTA 阶跃精度 (< 1 ms 残余误差)、连续性与普通话斜调无跑飞及单字调校准', () => {
    // Step response test: lambda=80, step from 0 st to +6 st over 0.15 s -> >99% settled
    const d = 0.15;
    const stepEnd = evalQtaSegmentAt(d, d, 0, 6, 80, { y: 0, yp: 0, ypp: 0 });
    expect(Math.abs(stepEnd.y - 6)).toBeLessThan(0.01);

    // Timing accuracy: at 90% completion (lambda * t = 5.322 -> t = 66.5 ms for lambda=80)
    const t90 = 5.322 / 80;
    const at90 = evalQtaSegmentAt(t90, 0.5, 0, 10, 80, { y: 0, yp: 0, ypp: 0 });
    expect(at90.y).toBeCloseTo(9.0, 1);

    // Mandarin oblique tone 35 & 51 with b_end intercept: stays strictly bounded, no runaway
    const targets35 = toneLevelsToQtaTargets('35', 0.25, [-6, 4]);
    expect(targets35).toHaveLength(1);
    expect(targets35[0].candidate.b_end_st).toBeCloseTo(4, 5);

    const targets214 = toneLevelsToQtaTargets('214', 0.3, [-6, 4]);
    expect(targets214).toHaveLength(2);

    // Calibrate monosyllable tone so surface offset hits desired target
    const calibrated = calibrateMonosyllableTone(targets35[0].candidate, 0.25, 4, -1);
    const realized = evalQtaSegmentAt(0.25, 0.25, calibrated.m_st_per_s, calibrated.b_end_st, calibrated.lambda_per_s, {
      y: -1,
      yp: 0,
      ypp: 0,
    });
    expect(Math.abs(realized.y - 4)).toBeLessThan(0.01);

    // Multi-layer evalF0: L1 priority (user > transfer > score > default), L3 PCHIP + Pin exit feedback, L4 vibrato
    const f0Res = evalF0({
      total_smp: 48000,
      step_smp: 240,
      f_ref_hz: 200,
      context: 'speech',
      spans: [
        {
          id: 'sp1',
          span_id: 'sy_1',
          start_smp: 0,
          end_smp: 24000,
          candidates: {
            default: { m_st_per_s: 0, b_end_st: 0, lambda_per_s: 50, source: 'default' },
            score: { m_st_per_s: 0, b_end_st: 2, lambda_per_s: 50, source: 'score' },
            user: { m_st_per_s: 0, b_end_st: 4, lambda_per_s: 55, source: 'user' },
          },
        },
        {
          id: 'sp2',
          span_id: 'sy_2',
          start_smp: 24000,
          end_smp: 48000,
          candidates: {
            default: { m_st_per_s: -20, b_end_st: -2, lambda_per_s: 45, source: 'default' },
          },
        },
      ],
      residuals: [
        {
          id: 'r1',
          span_id: 'sy_1',
          feather_ms: 30,
          points: [{ u: 0.2, st: 0 }, { u: 0.5, st: 1.5 }, { u: 0.8, st: 0 }],
        },
      ],
      pins: [
        {
          id: 'pin1',
          start_smp: 12000,
          end_smp: 24000,
          transition_ms: 30,
          exit_fit_ms: 35,
          points: [
            { t_smp: 12000, f0_hz: 250 },
            { t_smp: 18000, f0_hz: 270 },
            { t_smp: 24000, f0_hz: 260 },
          ],
        },
      ],
      vibrato: { enabled: true, rate_hz: 5.5, depth_cents: 25 },
    });
    expect(f0Res.ok).toBe(true);
    if (!f0Res.ok) return;
    expect(f0Res.value.resolved_spans[0].candidate.source).toBe('user');
    // Continuity across span boundary (24000 smp -> index 100 vs 99)
    const diffSt = Math.abs(f0Res.value.f0_st[100] - f0Res.value.f0_st[99]);
    expect(diffSt).toBeLessThan(0.5);
  });

  it('3. p–fff 与 《1p 2 3》ff 音强优先级及密集数组突破 201 点上限', () => {
    // Legacy unwrapped syntax `(1p23)ff 5 6fff` must be rejected for vocal rows
    expect(parseNumberedScore('(1p23)ff 5 6fff', 'C3', 120, false, 3).ok).toBe(false);

    const parsed = parseNumberedScore('《1p 2 3》ff 0 《5》 0 《6fff》', 'C3', 120, false, 3);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    // In 《1p 2 3》ff: note 0 ('1p') keeps -1 (p), notes 1 & 2 ('2','3') inherit +2 (ff)
    expect(parsed.score.notes[0].dynamic).toBe(-1);
    expect(parsed.score.notes[1].dynamic).toBe(2);
    expect(parsed.score.notes[2].dynamic).toBe(2);
    expect(parsed.score.notes[3].midi).toBeNull();
    expect(parsed.score.notes[6].dynamic).toBe(3); // 6fff -> +3

    // Schedule 6-second sequence -> > 1000 dense points (exceeding legacy 201-point ceiling)
    const sched = schedule({
      bpm: 120,
      f_ref_hz: 200,
      base_pressure_pa: 800,
      syllables: Array.from({ length: 12 }, (_, idx) => ({
        id: `sy_${idx}`,
        text: '啊',
        note_hz: 261.63,
        note_beats: 1,
        dynamic_level: idx === 0 ? -1 : idx === 1 ? 2 : 0, // p (-120 Pa) vs ff (+240 Pa)
        segments: [{ id: `sg_${idx}`, ipa: 'a', role: 'nucleus', voiced: true, preferred_ms: 400 }],
      })),
    });
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    expect(sched.value.f0_hz.length).toBeGreaterThan(1000);
    expect(sched.value.pressure_pa.length).toBe(sched.value.f0_hz.length);
    expect(sched.value.syllables[0].pressure_pa).toBe(680);  // 800 - 120
    expect(sched.value.syllables[1].pressure_pa).toBe(1040); // 800 + 240
  });

  it('4. 6 档离散发声态直连 10 维 m27 插值（绝不经过中间档位）', () => {
    expect(PHONATION_REGIMES).toEqual(['pressed', 'modal', 'breathy', 'whisper', 'creaky', 'falsetto']);

    const anchors: PhonationAnchor[] = [
      { id: 'a1', t_smp: 0, regime: 'pressed', blend: 1 },
      { id: 'a2', t_smp: 48000, regime: 'falsetto', blend: 1 },
    ];
    const midRes = evaluatePhonationAnchorsAt(anchors, 24000);
    expect(midRes.ok).toBe(true);
    if (!midRes.ok) return;

    const p = PHONATION_M27_ANCHORS.pressed;
    const f = PHONATION_M27_ANCHORS.falsetto;
    // Direct linear midpoint in 10-D m27 space, completely bypassing modal/breathy/whisper/creaky
    expect(midRes.value.f0_hz).toBeCloseTo((p.f0_hz + f.f0_hz) / 2, 6);
    expect(midRes.value.pr_pa).toBeCloseTo((p.pr_pa + f.pr_pa) / 2, 6);
    expect(midRes.value.xb_cm).toBeCloseTo((p.xb_cm + f.xb_cm) / 2, 6);
    expect(midRes.value.ca_cm2).toBeCloseTo((p.ca_cm2 + f.ca_cm2) / 2, 6);
    expect(midRes.value.lag_rad).toBeCloseTo((p.lag_rad + f.lag_rad) / 2, 6);
    expect(midRes.value.ra).toBeCloseTo((p.ra + f.ra) / 2, 6);
    expect(midRes.value.shim).toBeCloseTo((p.shim + f.shim) / 2, 6);
    // Notice modal.ra is 1.0, whisper.ra is 0.0, whereas direct midpoint pressed<->falsetto is (1.0+0.48)/2 = 0.74
    expect(midRes.value.ra).toBeCloseTo(0.74, 6);
  });

  it('标注发声态在每个半开区间内保持至下一锚点', () => {
    const anchors: PhonationAnchor[] = [
      { id: 'a1', t_smp: 24000, regime: 'pressed', blend: 1 },
      { id: 'a2', t_smp: 48000, regime: 'falsetto', blend: 1 },
    ];
    expect(heldPhonationAt(anchors, 23999)).toEqual(PHONATION_M27_ANCHORS.modal);
    expect(heldPhonationAt(anchors, 24000)).toEqual(PHONATION_M27_ANCHORS.pressed);
    expect(heldPhonationAt(anchors, 47999)).toEqual(PHONATION_M27_ANCHORS.pressed);
    expect(heldPhonationAt(anchors, 48000)).toEqual(PHONATION_M27_ANCHORS.falsetto);
    expect(heldPhonationAt(anchors, 72000)).toEqual(PHONATION_M27_ANCHORS.falsetto);
  });

  it('5. 命令总线、AI 提案预演与全撤销逐字节一致', () => {
    const initial = makeStarterProject();
    const initialJson = JSON.stringify(initial);
    const bus = new CommandBus(initial);

    // Single command with RFC 6902 patch & inverse
    const cmd1 = bus.execute({
      op: 'artic.set_pose_delta',
      base_revision: 1,
      args: { syllable: 'sy_0002', seg: 1, delta: { TCY: -0.25 }, scope: ['tongue_body'] },
    });
    expect(cmd1.ok).toBe(true);
    expect(bus.getRevision()).toBe(2);

    // Stale base_revision must be rejected as conflict
    const stale = bus.execute({
      op: 'voice.set_glottis',
      base_revision: 1,
      args: { syllable_id: 'sy_0002', preset: 'breathy', blend: 0.6 },
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.code).toBe('conflict');

    // AI proposal dry-run preview does not mutate live project
    const previewRes = bus.previewProposal([
      {
        op: 'voice.set_glottis',
        base_revision: 2,
        args: { syllable_id: 'sy_0002', u0: 0.6, u1: 1.0, preset: 'breathy', blend: 0.7 },
      },
      {
        op: 'voice.set_pressure',
        args: { syllable_id: 'sy_0002', points: [{ u: 0, pressure_pa: 800 }, { u: 1, pressure_pa: 520 }] },
      },
    ]);
    expect(previewRes.ok).toBe(true);
    expect(bus.getRevision()).toBe(2); // still untouched before commit

    if (!previewRes.ok) return;
    const committed = bus.commitProposal(previewRes.value);
    expect(committed.ok).toBe(true);
    expect(bus.getRevision()).toBe(3);

    // Undo proposal in 1 step, then undo cmd1 -> revision stays strictly monotonic while content matches initial byte-for-byte
    expect(bus.undo().ok).toBe(true);
    expect(bus.getRevision()).toBe(4);
    // Replaying the stale proposal generated at revision 2 must now fail with conflict (no ABA)
    const replayStale = bus.commitProposal(previewRes.value);
    expect(replayStale.ok).toBe(false);
    if (!replayStale.ok) expect(replayStale.error.code).toBe('conflict');
    expect(bus.undo().ok).toBe(true);
    expect(bus.getRevision()).toBe(5);
    expect(JSON.stringify({ ...bus.getProject(), revision: initial.revision })).toBe(initialJson);

    // Redo restores deterministically with monotonic revision
    expect(bus.redo().ok).toBe(true);
    expect(bus.getRevision()).toBe(6);
  });

  it('6. 宽音域正基频通过，非正基频 / 1800 Pa / 塞音下限明确拒绝不夹紧', () => {
    // Wide positive F0 (20 Hz and 1200 Hz) passes evalF0 without 60..600 clamping
    const wideHighF0 = evalF0({
      total_smp: 9600,
      f_ref_hz: 200,
      spans: [
        {
          id: 'sp_hi',
          span_id: 'sy_hi',
          start_smp: 0,
          end_smp: 9600,
          candidates: { user: { m_st_per_s: 0, b_end_st: 12 * Math.log2(1200 / 200), lambda_per_s: 80, source: 'user' } },
        },
      ],
    });
    expect(wideHighF0.ok).toBe(true);
    const wideLowF0 = evalF0({
      total_smp: 9600,
      f_ref_hz: 20,
      spans: [
        {
          id: 'sp_lo',
          span_id: 'sy_lo',
          start_smp: 0,
          end_smp: 9600,
          candidates: { user: { m_st_per_s: 0, b_end_st: 0, lambda_per_s: 80, source: 'user' } },
        },
      ],
    });
    expect(wideLowF0.ok).toBe(true);

    // Non-positive F0 in evalF0 -> rejected with out_of_range
    const badF0 = evalF0({
      total_smp: 9600,
      f_ref_hz: 0,
      spans: [
        {
          id: 'sp',
          span_id: 'sy_bad',
          start_smp: 0,
          end_smp: 9600,
          candidates: { user: { m_st_per_s: 0, b_end_st: 0, lambda_per_s: 80, source: 'user' } },
        },
      ],
    });
    expect(badF0.ok).toBe(false);
    if (!badF0.ok) {
      expect(badF0.error.code).toBe('out_of_range');
      expect(badF0.error.allowed).toEqual({ min: 0, exclusiveMin: true, unit: 'Hz' });
    }

    // Wide positive F0 passes CommandBus, while <= 0 Hz is rejected
    const bus = new CommandBus(makeStarterProject());
    const wideCmd = bus.execute({
      op: 'f0.set_targets',
      base_revision: 1,
      args: { targets: [{ syllable_id: 'sy_0001', note_hz: 1200 }] },
    });
    expect(wideCmd.ok).toBe(true);
    const badCmd = bus.execute({
      op: 'f0.set_targets',
      base_revision: 2,
      args: { targets: [{ syllable_id: 'sy_0001', note_hz: -10 }] },
    });
    expect(badCmd.ok).toBe(false);
    if (!badCmd.ok) expect(badCmd.error.code).toBe('out_of_range');

    // 1800 Pa pressure in CommandBus
    const badPr = bus.execute({
      op: 'voice.set_pressure',
      base_revision: 2,
      args: { syllable_id: 'sy_0001', points: [{ u: 0.5, pressure_pa: 1800 }] },
    });
    expect(badPr.ok).toBe(false);
    if (!badPr.ok) expect(badPr.error.code).toBe('out_of_range');

    // Retime stop_timing below 10 ms closure + 1 ms release rigid floor -> blocked
    const clip = makeStarterProject().clips.cl_v1;
    const badRetime = retime(clip, {
      clip_id: 'cl_v1',
      syllable_id: 'sy_0002',
      segment_id: 'sg_2_0',
      new_end_smp: 24000 + 240, // 5 ms < 11 ms rigid floor
    });
    expect(badRetime.ok).toBe(false);
    if (!badRetime.ok) expect(badRetime.error.code).toBe('rigid_floor');

    // Valid single-segment drag on stop writes auto_generated: false while keeping whole-syllable retime auto_generated intact
    const segDragOk = retime(clip, {
      clip_id: 'cl_v1',
      syllable_id: 'sy_0002',
      segment_id: 'sg_2_0',
      new_end_smp: clip.syllables.sy_0002.segments[0].start_smp + 120 * 48,
    });
    expect(segDragOk.ok).toBe(true);
    if (segDragOk.ok) {
      expect(segDragOk.value.clip.syllables.sy_0002.segments[0].stop_timing?.auto_generated).toBe(false);
    }
  });

  it('7. TextGrid (区间层+点层) / PitchTier / 字幕往返与 .vcproj/.ptb-vocal.json 兼容', () => {
    const proj = makeStarterProject();
    const tgDoc = projectToTextGrid(proj);
    const tgText = stringifyTextGrid(tgDoc);
    const parsedTg = parseTextGrid(tgText);

    expect(parsedTg.ok).toBe(true);
    if (!parsedTg.ok) return;
    expect(parsedTg.value.tiers).toHaveLength(3);
    expect(parsedTg.value.tiers[0].kind).toBe('IntervalTier');
    expect(parsedTg.value.tiers[1].kind).toBe('IntervalTier');
    expect(parsedTg.value.tiers[2].kind).toBe('TextTier');
    if (parsedTg.value.tiers[2].kind === 'TextTier') {
      expect(parsedTg.value.tiers[2].points).toHaveLength(2);
      expect(parsedTg.value.tiers[2].points[0].mark).toBe('modal');
    }

    // PitchTier round-trip
    const ptText = exportPitchTier([{ time_s: 0.1, f0_hz: 220 }, { time_s: 0.5, f0_hz: 280 }]);
    const ptParsed = parsePitchTier(ptText);
    expect(ptParsed.ok).toBe(true);
    if (ptParsed.ok) expect(ptParsed.value.points[1].f0_hz).toBe(280);

    // Subtitles & vcproj round-trip
    expect(exportSubtitles(proj, 'srt')).toContain('[xaʊ]');
    expect(exportSubtitles(proj, 'ass')).toContain('\\kf');
    expect(exportSubtitles(proj, 'lrc')).toContain('[00:00.00]');

    const vcParsed = parseVcProject(serializeVcProject(proj));
    expect(vcParsed.ok).toBe(true);

    // Legacy .ptb-vocal.json read-only import
    const legacy = importPtbVocalJson({
      speaker: 'JD2',
      frames: [
        { name: 'a', text: '啊', duration: 0.25, f0: 130, source: { mode: 'voiced', pressure_pa: 820 } },
      ],
    });
    expect(legacy.ok).toBe(true);
    if (legacy.ok) {
      expect(legacy.value.schema).toBe('vocalcut/project');
      expect(legacy.value.phonation_anchors.ph_sy_0001.regime).toBe('modal');
    }
  });

  it('8. 方言连读变调单次改写终止性 & 粤语入声不除阻标记', () => {
    const mandarinOut = applyDialectSandhi(MANDARIN_DIALECT_PACK, [
      { text: '一', tone_id: 'T1', domain_id: 'w1' },
      { text: '定', tone_id: 'T4', domain_id: 'w1' },
      { text: '好', tone_id: 'T3', domain_id: 'w2' },
      { text: '好', tone_id: 'T3', domain_id: 'w2', is_prepausal: true },
    ]);
    expect(mandarinOut.ok).toBe(true);
    if (!mandarinOut.ok) return;
    expect(mandarinOut.value[0].levels).toBe('35'); // "一" before T4 -> 35
    expect(mandarinOut.value[2].levels).toBe('35'); // T3 + T3 -> left becomes 35
    expect(mandarinOut.value[3].levels).toBe('214'); // prepausal T3 -> 214

    // Randomized stress test: each syllable rewritten at most once, strictly deterministic
    for (let trial = 0; trial < 20; trial++) {
      const seq = Array.from({ length: 8 }, (_, k) => ({
        text: k % 3 === 0 ? '不' : '字',
        tone_id: `T${(k + trial) % 4 + 1}`,
        domain_id: k < 4 ? 'd1' : 'd2',
      }));
      const r1 = applyDialectSandhi(MANDARIN_DIALECT_PACK, seq);
      const r2 = applyDialectSandhi(MANDARIN_DIALECT_PACK, seq);
      expect(r1).toEqual(r2);
    }

    // Cantonese checked tone unreleased coda
    const canto = applyDialectSandhi(CANTONESE_DIALECT_PACK, [{ text: '塞', tone_id: 'T7' }]);
    expect(canto.ok).toBe(true);
    if (canto.ok) {
      expect(canto.value[0].checked).toBe(true);
      expect(canto.value[0].coda_release).toBe('unreleased');
      expect(canto.value[0].dur_scale).toBe(0.7);
    }
  });

  it('9. 2D 连续统对齐、AI 提案解析、rules.get 与预留模型插槽回落契约', async () => {
    const lmA: ContinuumLandmark[] = [
      { slot_id: 'onset', role: 'frication_end_voicing_onset', ipa: 'ʈʂ', manner: 'affricate', articulator: 'coronal', t_ms: 80, params: Array(19).fill(0) },
      { slot_id: 'medial', role: 'medial', ipa: 'w', manner: 'approximant', articulator: 'labial', t_ms: 140, params: Array(19).fill(0.5) },
      { slot_id: 'nuc', role: 'nucleus', ipa: 'ɑ', manner: 'vowel', articulator: 'vowel', t_ms: 260, params: Array(19).fill(0.2) },
    ];
    const lmB: ContinuumLandmark[] = [
      { slot_id: 'onset', role: 'frication_end_voicing_onset', ipa: 'ʈʂ', manner: 'affricate', articulator: 'coronal', t_ms: 80, params: Array(19).fill(0) },
      { slot_id: 'nuc', role: 'nucleus', ipa: 'ɑ', manner: 'vowel', articulator: 'vowel', t_ms: 240, params: Array(19).fill(0.2) },
    ];
    const aligned = alignContinuumLandmarks(lmA, lmB);
    expect(aligned.find((x) => x.slot_id === 'medial')?.b.virtual).toBe(true);
    expect(aligned.find((x) => x.slot_id === 'onset')?.locked).toBe(true);

    const grid = buildContinuum2D({
      id: 'zhuang_zhang',
      label_a: '庄',
      label_b: '张',
      landmarks_a: lmA,
      landmarks_b: lmB,
      steps_a: 9,
      steps_b: 7,
      dim2: { kind: 'phonation', regime_a: 'modal', regime_b: 'breathy' },
    });
    expect(grid.ok).toBe(true);
    if (grid.ok) expect(grid.value.cells).toHaveLength(63);

    // Channel A JSON proposal parser
    const parsedProp = parseChannelAProposalBlocks(
      '建议如下：\n```json\n{"commands":[{"op":"voice.set_glottis","args":{"syllable_id":"sy_0002","preset":"breathy","blend":0.6}}]}\n```',
    );
    expect(parsedProp.ok).toBe(true);
    if (parsedProp.ok) expect(parsedProp.value.commands).toHaveLength(1);

    expect(getRulesByTopic('limits').ok).toBe(true);
    expect(getRulesByTopic('diagnosis').ok).toBe(true);

    // Model adapters: ComputeDevice mapping + VocalEngineTransport probe
    expect(mapComputeDeviceToTorch('webgpu-high')).toBe('cuda');
    expect(mapComputeDeviceToTorch('wasm-cpu')).toBe('cpu');

    const transport = new VocalEngineTransport({
      fetchImpl: async () => new Response(null, { status: 503 }),
    });
    const status = await transport.probeBackend();
    expect(status.backend).toBe('prewarm-fallback');
  });

  it('10. CommandBus 严格校验 lambda_per_s、trim 整数范围、clip.delete 轨索引清理与 subtitle.style color_jitter', () => {
    const project = makeStarterProject();
    const bus = new CommandBus(project);

    // f0.set_targets allows lambda_per_s up to 120 and rejects > 120
    const okLambda = bus.execute({
      op: 'f0.set_targets',
      args: {
        targets: [{ syllable_id: 'sy_0001', m_st_per_s: 2, b_end_st: 0, lambda_per_s: 120 }],
      },
    });
    expect(okLambda.ok).toBe(true);
    const badLambda = bus.execute({
      op: 'f0.set_targets',
      args: {
        targets: [{ syllable_id: 'sy_0001', m_st_per_s: 2, b_end_st: 0, lambda_per_s: 121 }],
      },
    });
    expect(badLambda.ok).toBe(false);

    // subtitle.style preserves color_jitter on a subtitle visual layer
    const addSub = bus.execute({
      op: 'visual.add_layer',
      args: { layer: { id: 'sub_1', kind: 'subtitle', visible: true, z: 10 } },
    });
    expect(addSub.ok).toBe(true);
    const styleRes = bus.execute({
      op: 'subtitle.style',
      args: { layer_id: 'sub_1', font_size_px: 42, color_jitter: 0.35 },
    });
    expect(styleRes.ok).toBe(true);
    expect(bus.getProject().layers.sub_1?.style?.color_jitter).toBe(0.35);

    // clip.edit trim & move reject non-integer bounds; phonation.set_anchors rejects float t_smp and accepts up to 600s;
    // f0.draw rejects negative transition_ms; visual.set_keys rejects prototype pollution keys
    const badTrim = bus.execute({
      op: 'clip.edit',
      args: { clip_id: 'cl_v1', action: 'trim', start_smp: 12.5, end_smp: 24000 },
    });
    expect(badTrim.ok).toBe(false);
    expect(bus.execute({ op: 'clip.edit', args: { clip_id: 'cl_v1', action: 'move', to_smp: 10.5 } }).ok).toBe(false);
    expect(
      bus.execute({
        op: 'phonation.set_anchors',
        args: { anchors: [{ id: 'a_float', t_smp: 12.5, regime: 'modal', blend: 1 }] },
      }).ok,
    ).toBe(false);
    expect(
      bus.execute({
        op: 'phonation.set_anchors',
        args: { anchors: [{ id: 'a_long', t_smp: SAMPLE_RATE_HZ * 120, regime: 'breathy', blend: 0.7 }] },
      }).ok,
    ).toBe(true);
    expect(
      bus.execute({
        op: 'f0.draw',
        args: {
          mode: 'pin',
          transition_ms: -5,
          points: [{ t_smp: 0, f0_hz: 200 }, { t_smp: 4800, f0_hz: 220 }],
        },
      }).ok,
    ).toBe(false);
    expect(
      bus.execute({
        op: 'visual.set_keys',
        args: { layer_id: 'sub_1', prop: '__proto__', keys: [] },
      }).ok,
    ).toBe(false);

    // clip.edit delete cleans both project.clip_order and tracks[*].clip_order
    const delRes = bus.execute({
      op: 'clip.edit',
      args: { clip_id: 'cl_v1', action: 'delete' },
    });
    expect(delRes.ok).toBe(true);
    expect(bus.getProject().clip_order).not.toContain('cl_v1');
    expect(bus.getProject().tracks.tr_art.clip_order).not.toContain('cl_v1');
  });

  it('11. retime() scales nucleus and coda nasal/sonorants proportionally while preserving onset until the 50% rhyme knee', () => {
    const project = makeStarterProject();
    const s = 48; // samples per ms at 48 kHz
    const clip = project.clips.cl_v1;
    const syl = clip.syllables.sy_0001;
    syl.text = 'tan';
    syl.ipa = ['t', 'a', 'n'];
    syl.nucleus_index = 1;
    syl.start_smp = 0;
    syl.end_smp = 360 * s;
    syl.segments = [
      { id: 'sg_t', ipa: 't', role: 'onset', start_smp: 0, end_smp: 80 * s, voiced: false, elastic: false },
      { id: 'sg_a', ipa: 'a', role: 'nucleus', start_smp: 80 * s, end_smp: 240 * s, voiced: true, elastic: true },
      { id: 'sg_n', ipa: 'n', role: 'coda', start_smp: 240 * s, end_smp: 360 * s, voiced: true, elastic: true },
    ];
    clip.syllables.sy_0002.start_smp = 360 * s;
    clip.syllables.sy_0002.end_smp = 720 * s;

    // Stretch whole syllable 360 ms -> 500 ms: onset stays 80 ms, a (160) & n (120) scale proportionally 4:3 to 240 + 180 ms
    const stretched = retime(clip, {
      clip_id: 'cl_v1',
      syllable_id: 'sy_0001',
      new_start_smp: 0,
      new_end_smp: 500 * s,
    });
    expect(stretched.ok).toBe(true);
    if (!stretched.ok) throw new Error(stretched.error.hint);
    const stSegs = stretched.value.clip.syllables.sy_0001.segments;
    expect(stSegs.map((seg) => seg.end_smp - seg.start_smp)).toEqual([80 * s, 240 * s, 180 * s]);
    expect(stretched.value.warnings).toEqual([]);

    // Moderate shrink 360 ms -> 260 ms (above 80 + 80 + 60 = 220 ms knee): onset stays 80 ms, a & n scale 4:3 (~102.86 ms & ~77.14 ms)
    const shrunk = retime(clip, {
      clip_id: 'cl_v1',
      syllable_id: 'sy_0001',
      new_start_smp: 0,
      new_end_smp: 260 * s,
    });
    expect(shrunk.ok).toBe(true);
    if (!shrunk.ok) throw new Error(shrunk.error.hint);
    const shSegs = shrunk.value.clip.syllables.sy_0001.segments;
    const shDurs = shSegs.map((seg) => seg.end_smp - seg.start_smp);
    expect(shDurs[0]).toBe(80 * s);
    expect(shDurs.reduce((acc, d) => acc + d, 0)).toBe(260 * s);
    expect(Math.abs(shDurs[1] / shDurs[2] - 4 / 3)).toBeLessThan(0.01);

    // Tight shrink 360 ms -> 180 ms (below 220 ms knee): smoothly compresses t, a, n together instead of crushing a
    const tight = retime(clip, {
      clip_id: 'cl_v1',
      syllable_id: 'sy_0001',
      new_start_smp: 0,
      new_end_smp: 180 * s,
    });
    expect(tight.ok).toBe(true);
    if (!tight.ok) throw new Error(tight.error.hint);
    const tiDurs = tight.value.clip.syllables.sy_0001.segments.map((seg) => seg.end_smp - seg.start_smp);
    expect(tiDurs.reduce((acc, d) => acc + d, 0)).toBe(180 * s);
    expect(tiDurs[0]).toBeLessThan(80 * s);
    expect(tiDurs[1]).toBeGreaterThan(50 * s);
    expect(tiDurs[2]).toBeGreaterThan(35 * s);
    expect(tight.value.warnings.length).toBeGreaterThan(0);

    // Below rigid floor (15 + 20 + 20 = 55 ms) must reject with rigid_floor
    const tooShort = retime(clip, {
      clip_id: 'cl_v1',
      syllable_id: 'sy_0001',
      new_start_smp: 0,
      new_end_smp: 40 * s,
    });
    expect(tooShort.ok).toBe(false);
    if (!tooShort.ok) expect(tooShort.error.code).toBe('rigid_floor');
  });

  it('12. Phase 4 regressions: qTA vibrato fade-out + tail boundary, retime gap/slope, and strict validation', async () => {
    // qta.ts: vibrato fade-out ramps smoothly over [releaseMs, spanDurMs) instead of cutting off at releaseMs
    const vibEval = evalF0({
      total_smp: 48000,
      step_smp: 240, // 5 ms
      f_ref_hz: 200,
      context: 'singing',
      spans: [
        {
          id: 'sp_vib',
          span_id: 'sy_vib',
          start_smp: 0,
          end_smp: 24000, // 500 ms
          voiced: true,
          candidates: { user: { m_st_per_s: 0, b_end_st: 5, lambda_per_s: 80, source: 'user' } },
        },
      ],
      vibrato: {
        enabled: true,
        rate_hz: 5,
        depth_cents: 100, // +-1 st
        delay_ms: 100,
        fade_in_ms: 50,
        fade_out_ms: 100, // releaseMs = 400 ms; fades over [400, 500) ms
        min_hold_ms: 200,
      },
    });
    expect(vibEval.ok).toBe(true);
    if (!vibEval.ok) return;
    // At t = 450 ms (index 90): phase = 2*pi*5*0.45 = 4.5*pi -> sin = +1, outFactor = 0.5 -> +0.5 st above qta_st
    const idx450 = 90;
    expect(vibEval.value.f0_st[idx450] - vibEval.value.qta_st[idx450]).toBeCloseTo(0.5, 2);
    // Tail boundary at tSmp === span.end_smp (24000 smp -> index 100) must hold state.y (5 st), not dip to fMidSt (4 st)
    const idxTail = 100;
    expect(vibEval.value.qta_st[idxTail]).toBeCloseTo(vibEval.value.qta_st[idxTail - 1], 1);
    expect(vibEval.value.qta_st[idxTail]).toBeCloseTo(5, 2);

    // retime.ts: inter-syllable silent gap before retimed syllable keeps preceding shift (0),
    // and single-segment retime scales each tSpan by its own duration ratio
    const s = 48;
    const proj = makeStarterProject();
    const clip = proj.clips.cl_v1;
    // Place a 100 ms silent gap before sy_0002 (sy_0001: [0, 400ms], sy_0002: [500ms, 900ms])
    clip.syllables.sy_0001.start_smp = 0;
    clip.syllables.sy_0001.end_smp = 400 * s;
    clip.syllables.sy_0001.segments = [
      { id: 'sg_1_0', ipa: 'x', role: 'onset', start_smp: 0, end_smp: 100 * s, voiced: false, elastic: true },
      { id: 'sg_1_1', ipa: 'aʊ', role: 'nucleus', start_smp: 100 * s, end_smp: 400 * s, voiced: true, elastic: true },
    ];
    clip.syllables.sy_0002.start_smp = 500 * s;
    clip.syllables.sy_0002.end_smp = 900 * s;
    clip.syllables.sy_0002.segments = [
      { id: 'sg_2_0', ipa: 't', role: 'onset', start_smp: 500 * s, end_smp: 600 * s, voiced: false, elastic: false },
      { id: 'sg_2_1', ipa: 'ɔ', role: 'nucleus', start_smp: 600 * s, end_smp: 900 * s, voiced: true, elastic: true },
    ];
    clip.syllables.sy_0002.targets = [
      {
        id: 'qta_2_a',
        span_id: 'sy_0002#0',
        start_smp: 500 * s,
        end_smp: 600 * s,
        voiced: false,
        candidates: { user: { m_st_per_s: 10, b_end_st: 2, lambda_per_s: 60, source: 'user' } },
      },
      {
        id: 'qta_2_b',
        span_id: 'sy_0002#1',
        start_smp: 600 * s,
        end_smp: 900 * s,
        voiced: true,
        candidates: { user: { m_st_per_s: 20, b_end_st: 7, lambda_per_s: 60, source: 'user' } },
      },
    ];
    clip.end_smp = 900 * s;

    const gapAnchor: Record<string, PhonationAnchor> = {
      ph_gap: { id: 'ph_gap', t_smp: 450 * s, regime: 'breathy', blend: 1 },
      ph_after: { id: 'ph_after', t_smp: 950 * s, regime: 'modal', blend: 1 },
    };
    // Retime ONLY sg_2_1 (600ms..900ms -> 600ms..1200ms, i.e. 2x duration on sg_2_1 while sg_2_0 stays 1x)
    const segRetime = retime(
      clip,
      { clip_id: 'cl_v1', syllable_id: 'sy_0002', segment_id: 'sg_2_1', new_end_smp: 1200 * s },
      gapAnchor,
    );
    expect(segRetime.ok).toBe(true);
    if (!segRetime.ok) return;
    // Anchor in gap before sy_0002 must stay at 450ms (shift=0), while anchor after sy_0002 shifts +300ms
    expect(segRetime.value.phonation_anchors.ph_gap.t_smp).toBe(450 * s);
    expect(segRetime.value.phonation_anchors.ph_after.t_smp).toBe(1250 * s);
    // Span #0 (over unchanged sg_2_0) keeps m_st_per_s = 10; Span #1 (over 2x sg_2_1) scales m_st_per_s = 10
    const retTargets = segRetime.value.clip.syllables.sy_0002.targets;
    expect(retTargets[0].candidates.user?.m_st_per_s).toBeCloseTo(10, 5);
    expect(retTargets[1].candidates.user?.m_st_per_s).toBeCloseTo(10, 5);

    // Reject negative new_start_smp & check validateProject export
    const negRetime = retime(clip, { clip_id: 'cl_v1', syllable_id: 'sy_0001', new_start_smp: -10, new_end_smp: 400 * s });
    expect(negRetime.ok).toBe(false);
    expect(validateProject(makeStarterProject()).ok).toBe(true);
    expect(parseNumberedScore('《1》', 'C3', 30, false, 1).ok).toBe(true);
    expect(parseNumberedScore('《1》', 'C3', 260, false, 1).ok).toBe(true);

    // CommandBus: type-strict numeric validation, parsePointer('/'), dirty union, sparse span_index, u0<=u1, pin span, __proto__ guard, tx i===0
    const bus = new CommandBus(makeStarterProject());
    expect(bus.execute({ op: 'voice.set_glottis', args: { syllable_id: 'sy_0001', preset: 'breathy', blend: '' as unknown as number } }).ok).toBe(false);
    expect(bus.execute({ op: 'voice.set_glottis', args: { syllable_id: 'sy_0001', preset: 'breathy', u0: 0.8, u1: 0.2 } }).ok).toBe(false);
    expect(bus.execute({ op: 'artic.set_stop_timing', args: { syllable_id: 'sy_0002', seg: 0, closure_ms: true as unknown as number } }).ok).toBe(false);
    expect(bus.execute({ op: 'f0.set_targets', args: { targets: [{ syllable_id: 'sy_0001', span_index: 3, note_hz: 220 }] } }).ok).toBe(false);
    expect(bus.execute({ op: 'f0.set_targets', args: { targets: [{ syllable_id: 'sy_0001', m_st_per_s: Infinity, note_hz: 220 }] } }).ok).toBe(false);
    const unionRes = bus.execute({
      op: 'f0.set_targets',
      args: {
        targets: [
          { syllable_id: 'sy_0001', note_hz: 220 },
          { syllable_id: 'sy_0002', note_hz: 260 },
        ],
      },
    });
    expect(unionRes.ok).toBe(true);
    if (unionRes.ok) expect(unionRes.dirty.audio).toHaveLength(2);
    expect(bus.execute({ op: 'f0.draw', args: { mode: 'pin', points: [{ t_smp: 100, f0_hz: 200 }, { t_smp: 100, f0_hz: 220 }] } }).ok).toBe(false);
    expect(bus.execute({ op: 'visual.add_layer', args: { layer: { id: '__proto__', kind: 'subtitle', z_index: 1, visible: true } } }).ok).toBe(false);
    const patchedEmptyKey = applyJsonPatch({ '': 1 }, [{ op: 'replace', path: '/', value: 2 }]);
    expect(patchedEmptyKey['']).toBe(2);
    const dupCmd = { op: 'f0.set_vibrato', base_revision: bus.getRevision(), args: { enabled: true } };
    expect(bus.executeTransaction([dupCmd, dupCmd]).ok).toBe(true);

    // phonation, scheduler, dialect, continuum, textgrid, model-adapters guards
    expect(evaluatePhonationAnchorsAt([{ id: 'a', t_smp: 0, regime: 'modal', blend: 1 }], 12.5).ok).toBe(false);
    expect(evaluatePhonationTrackDense([{ id: 'a', t_smp: 0, regime: 'modal', blend: 2 }], 480).ok).toBe(false);
    expect(schedule({ bpm: 0, f_ref_hz: 200, syllables: [{ id: 's', text: 'a', segments: [{ id: 'g', ipa: 'a', role: 'nucleus', voiced: true, preferred_ms: 200 }] }] }).ok).toBe(false);
    expect(schedule({ bpm: 120, leading_reserve_ms: -1, f_ref_hz: 200, syllables: [{ id: 's', text: 'a', segments: [{ id: 'g', ipa: 'a', role: 'nucleus', voiced: true, preferred_ms: 200 }] }] }).ok).toBe(false);
    const bias0Sched = schedule({
      bpm: 120,
      leading_reserve_ms: 100,
      f_ref_hz: 200,
      syllables: [{
        id: 's1',
        text: '吧',
        lead_policy: 'onset_on_beat',
        bias_ms: 20,
        note_beats: 1,
        segments: [{ id: 'g1', ipa: 'p', role: 'onset', voiced: false, preferred_ms: 60 }, { id: 'g2', ipa: 'a', role: 'nucleus', voiced: true, preferred_ms: 300 }],
      }],
    });
    expect(bias0Sched.ok).toBe(true);
    if (bias0Sched.ok) expect(bias0Sched.value.syllables[0].start_smp).toBe(4800 + 20 * 48);

    const badPack = { ...MANDARIN_DIALECT_PACK, categories: [{ id: 'T1', label: '阴平', levels: '55', dur_scale: Number.NaN }] };
    expect(applyDialectSandhi(badPack, [{ text: '啊', tone_id: 'T1' }]).ok).toBe(false);
    const wpPack = {
      ...MANDARIN_DIALECT_PACK,
      sandhi: [{ type: 'word_pattern' as const, head: 'T1', length: 2, out: ['55', '35'] }],
    };
    const wpRes = applyDialectSandhi(wpPack, [
      { text: '甲', tone_id: 'T2' },
      { text: '乙', tone_id: 'T1' },
      { text: '丙', tone_id: 'T1' },
    ]);
    expect(wpRes.ok).toBe(true);
    if (wpRes.ok) expect(wpRes.value[1].rewritten_by).toBeUndefined();

    expect(buildContinuum2D({
      id: 'bad_step',
      label_a: 'a',
      label_b: 'b',
      landmarks_a: [{ slot_id: 'n', role: 'nucleus', ipa: 'a', manner: 'vowel', articulator: 'vowel', params: Array(19).fill(0) }],
      landmarks_b: [{ slot_id: 'n', role: 'nucleus', ipa: 'i', manner: 'vowel', articulator: 'vowel', params: Array(19).fill(0) }],
      steps_a: 2.5,
      steps_b: 2,
      dim2: { kind: 'phonation', regime_a: 'modal', regime_b: 'breathy' },
    }).ok).toBe(false);

    const sciTg = parseTextGrid('File type = "ooTextFile short"\n"TextGrid"\n1e-3\n1.5e0\n<absent>\n0\n');
    expect(sciTg.ok).toBe(true);
    expect(parsePitchTier('File type = "ooTextFile"\nObject class = "PitchTier"\nxmin = 0\nxmax = 1\npoints: size = 2\nnumber = 0.1\nvalue = 200\n').ok).toBe(false);
    expect(importPtbVocalJson({ frames: [{ name: 'a', duration: -1 }] }).ok).toBe(false);
    expect(importPtbVocalJson({ frames: [{ name: 'a', duration: 0.2, source: { pressure_pa: 2000 } }] }).ok).toBe(false);
    expect(importPtbVocalJson({ frames: [{ name: 'a', duration: 0.2, params: [0, 1] }] }).ok).toBe(false);

    const m27 = new M27Adapter({ fetchImpl: async () => new Response('not-json', { status: 500 }) });
    const badJsonRes = await m27.align({ wav_base64: '', text: 'hi' });
    expect(badJsonRes.ok).toBe(false);

    const scalarDiff = diffJsonPatch(1, 2);
    expect(scalarDiff.patch).toEqual([{ op: 'replace', path: '', value: 2 }]);
    expect(applyJsonPatch(1, scalarDiff.patch)).toBe(2);
    expect(applyJsonPatch(2, scalarDiff.inverse)).toBe(1);

    const typeChangeDiff = diffJsonPatch({ a: 1 }, null);
    expect(typeChangeDiff.patch).toEqual([{ op: 'replace', path: '', value: null }]);
    expect(applyJsonPatch({ a: 1 }, typeChangeDiff.patch)).toBeNull();
    expect(applyJsonPatch(null, typeChangeDiff.inverse)).toEqual({ a: 1 });
  });
});
