import { describe, expect, it } from 'vitest';
import { SAMPLE_RATE_HZ, msToSamples, type Clip } from '@vocalcut/core';
import { createInitialProject, defaultTractParams, tractRecordToArray19 } from '@/stores/workbench';
import { buildAnnotationSynthesis } from '@/components/research/annotation-audio';
import {
  needsContinuumAnalysis,
  sourceM33Controls,
} from '@/components/research/continuum-media';
import { exciseM27TrajectoryRange, exciseSeries50Hz } from '@/components/research/audio-cut';

describe('KeyframePopover pose override and unified native 33D reconstruction parity', () => {
  it('honors explicit PoseOverride on an edited phoneme in model mode while keeping unedited neighbors on model defaults', () => {
    const project = createInitialProject();
    const clipId = project.clip_order[0];
    const basePose = tractRecordToArray19(defaultTractParams());
    const editedPose = [...basePose];
    editedPose[10] = 5.8; // TTX shifted forward
    editedPose[11] = 1.6; // TTY raised

    const clip: Clip = {
      id: clipId,
      kind: 'phrase',
      voice_id: project.voice_order[0],
      start_smp: 0,
      end_smp: msToSamples(450),
      source: { lyrics: '色思', lang: 'cmn' },
      syllable_order: ['s1', 's2'],
      syllables: {
        s1: {
          id: 's1',
          text: '色',
          ipa: ['s', 'ɤ'],
          nucleus_index: 1,
          start_smp: 0,
          end_smp: msToSamples(200),
          anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
          segments: [
            { id: 'p0', ipa: 's', start_smp: 0, end_smp: msToSamples(90), role: 'onset', elastic: false, voiced: false, params: [...basePose] },
            { id: 'p1', ipa: 'ɤ', start_smp: msToSamples(90), end_smp: msToSamples(200), role: 'nucleus', elastic: true, voiced: true, params: [...basePose] },
          ],
          targets: [],
          overrides: { poses: [], pressure: [], f0_resid: [], glottis: [] },
        },
        s2: {
          id: 's2',
          text: '思',
          ipa: ['s', 'ɿ'],
          nucleus_index: 1,
          start_smp: msToSamples(200),
          end_smp: msToSamples(450),
          anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
          segments: [
            { id: 'p2', ipa: 's', start_smp: msToSamples(200), end_smp: msToSamples(340), role: 'onset', elastic: false, voiced: false, params: editedPose },
            { id: 'p3', ipa: 'ɿ', start_smp: msToSamples(340), end_smp: msToSamples(450), role: 'nucleus', elastic: true, voiced: true, params: [...basePose] },
          ],
          targets: [],
          overrides: {
            poses: [{ seg_index: 0, seg_id: 'p2', delta: { TTX: 5.8, TTY: 1.6 } }],
            pressure: [],
            f0_resid: [],
            glottis: [],
          },
        },
      },
    };
    project.clips[clipId] = clip;

    const fallback = {
      f0Hz: 180,
      tract: basePose,
      releaseTract: basePose,
      lipWidth: 1,
      larynxHeight: 0,
    };

    // Simulate ±200 ms connected-speech local audition around edited segment p2 (200..340 ms -> 0..450 ms)
    const startSmp = Math.max(clip.start_smp, msToSamples(200) - msToSamples(200));
    const endSmp = Math.min(clip.end_smp, msToSamples(340) + msToSamples(200));
    const res = buildAnnotationSynthesis(project, clip, [], startSmp, endSmp, fallback, undefined, 'model');
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const spans = 'articulation_spans' in res.value ? (res.value.articulation_spans ?? []) : [];
    const spanEdited = spans.find((sp) => sp.start_sample === msToSamples(200) && sp.end_sample === msToSamples(340));
    const spanPrev = spans.find((sp) => sp.start_sample === msToSamples(90) && sp.end_sample === msToSamples(200));
    const spanNext = spans.find((sp) => sp.start_sample === msToSamples(340) && sp.end_sample === msToSamples(450));

    expect(spanEdited?.locked).toBe(true);
    expect(spanEdited?.pose_target_19).toEqual(editedPose);
    expect(spanPrev?.locked).toBe(false);
    expect(spanPrev?.pose_target_19).toBeUndefined();
    expect(spanNext?.locked).toBe(false);
    expect(spanNext?.pose_target_19).toBeUndefined();
  });

  it('maps native reference 33D M33 frames 1:1 with zero interpolation blur on unedited reconstructed clips', () => {
    const project = createInitialProject();
    const clipId = project.clip_order[0];
    const basePose = tractRecordToArray19(defaultTractParams());
    const n50 = 15; // 300 ms
    const durSmp = Math.round((n50 / 50) * SAMPLE_RATE_HZ);

    const m33Rows = Array.from({ length: n50 }, (_, k) =>
      Array.from({ length: 33 }, (__, d) => (d === 20 ? 600 + k * 10 : d === 25 ? 0.85 : Number((k * 0.02 + d * 0.01).toFixed(4)))),
    );
    const m27Rows = m33Rows.map((r, k) => [
      ...r.slice(0, 17),
      150 + k * 2,
      r[20],
      r[21], r[22], r[23], r[24], r[25], r[27], r[26], r[32],
    ]);
    const m33F0 = Array.from({ length: n50 }, (_, k) => 150 + k * 2);
    const m33Voiced = Array.from({ length: n50 }, () => 1.0);

    const clip: Clip = {
      id: clipId,
      kind: 'audio',
      voice_id: project.voice_order[0],
      start_smp: 0,
      end_smp: durSmp,
      syllable_order: ['s1'],
      syllables: {
        s1: {
          id: 's1',
          text: 'ma',
          ipa: ['m', 'a'],
          nucleus_index: 1,
          start_smp: 0,
          end_smp: durSmp,
          anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
          segments: [
            { id: 'p0', ipa: 'm', start_smp: 0, end_smp: Math.floor(durSmp / 2), role: 'onset', elastic: false, voiced: true, params: basePose },
            { id: 'p1', ipa: 'a', start_smp: Math.floor(durSmp / 2), end_smp: durSmp, role: 'nucleus', elastic: true, voiced: true, params: basePose },
          ],
          targets: [],
          overrides: { poses: [], pressure: [], f0_resid: [], glottis: [] },
        },
      },
    };
    project.clips[clipId] = clip;

    const fallback = { f0Hz: 150, tract: basePose, releaseTract: basePose, lipWidth: 1, larynxHeight: 0 };
    const res = buildAnnotationSynthesis(
      project,
      clip,
      [],
      0,
      durSmp,
      fallback,
      {
        m27RowsPa: m27Rows,
        m33Rows,
        m33F0,
        m33Voiced,
        durationSmp: durSmp,
        sourceClip: clip,
        editedPhoneIds: [],
      },
      'model',
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const val = res.value as typeof res.value & {
      reference_m33_phys_50hz?: number[][];
      reference_m33_f0_hz?: number[];
      reference_m33_voiced?: number[];
    };
    expect(val.reference_m33_phys_50hz).toHaveLength(n50);
    expect(val.reference_m33_f0_hz).toEqual(m33F0);
    expect(val.reference_m33_voiced).toEqual(m33Voiced);
    for (let k = 0; k < n50; k++) {
      expect(val.reference_m33_phys_50hz![k]).toEqual(m33Rows[k]);
    }
  });

  it('samples Continuum sourceM33Controls bit-identically at 50 Hz frame centers and detects missing M33', () => {
    const n50 = 12;
    const m33Rows = Array.from({ length: n50 }, (_, k) =>
      Array.from({ length: 33 }, (__, d) => Number((k * 0.1 + d * 0.01).toFixed(4))),
    );
    const m33F0 = Array.from({ length: n50 }, (_, k) => 160 + k * 3);
    const m33Voiced = Array.from({ length: n50 }, (_, k) => (k < 2 ? 0 : 1));
    const fakeFile = new File([new Uint8Array(64)], 'a.wav', { type: 'audio/wav' });
    const dummyPose = tractRecordToArray19(defaultTractParams());

    // Without m33Rows, audio source still requires analysis to populate native 33D
    expect(
      needsContinuumAnalysis({
        file: fakeFile,
        frames: [{ u: 0, params: dummyPose }],
        m27RowsPa: [Array(27).fill(0)],
      }),
    ).toBe(true);

    // With matching m33Rows, sourceM33Controls hits exact integer frames with zero blur
    const source = {
      file: fakeFile,
      frames: [{ u: 0, params: dummyPose }],
      m27RowsPa: Array.from({ length: n50 }, () => Array(27).fill(0)),
      m33Rows,
      m33F0,
      m33Voiced,
    };
    expect(needsContinuumAnalysis(source)).toBe(false);

    for (let k = 0; k < n50; k++) {
      const sample = sourceM33Controls(source, n50 / 50, (k + 0.5) / n50);
      expect(sample).toBeDefined();
      expect(sample!.m33).toEqual(m33Rows[k]);
      expect(sample!.f0Hz).toBeCloseTo(m33F0[k], 5);
      expect(sample!.voiced).toBeCloseTo(m33Voiced[k], 5);
    }
  });

  it('exciseSeries50Hz stays frame-aligned with exciseM27TrajectoryRange', () => {
    const rows = Array.from({ length: 20 }, (_, i) => [i]);
    const f0 = Array.from({ length: 20 }, (_, i) => 100 + i);
    const cutM27 = exciseM27TrajectoryRange(rows, null, 0.1, 0.2).rows;
    const cutF0 = exciseSeries50Hz(f0, 0.1, 0.2);
    expect(cutF0).toHaveLength(cutM27.length);
    expect(cutF0).toEqual(cutM27.map(([i]) => 100 + i));
  });
});
