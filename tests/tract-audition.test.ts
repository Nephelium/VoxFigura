import { describe, expect, it } from 'vitest';
import { PHONATION_M27_ANCHORS } from '@vocalcut/core';
import { DEFAULT_TRACT_EXTRAS } from '@/data/ptb-ipa-presets';
import {
  buildTractAuditionPayload,
  hasNonDefaultTractExtras,
} from '@/components/research/tract-audition';
import {
  createIpaPoseSet,
  deleteIpaPoseSet,
  selectedIpaPoseSetId,
} from '@/data/ipa-pose-sets';
import {
  customIpaPoses,
  customPoseKey,
  deleteCustomIpaPose,
  saveCustomIpaPose,
} from '@/components/research/research-utils';
import { defaultTractParams } from '@/stores/workbench';

const targetPose19 = Array.from({ length: 19 }, (_, idx) => Number((0.2 + idx * 0.05).toFixed(3)));
const carrierPose19 = Array.from({ length: 19 }, (_, idx) => Number((-0.4 + idx * 0.03).toFixed(3)));

describe('tract-audition payload builder', () => {
  it('builds a 1.0 s (48000 samples @ 200 Hz) constant-pose payload for /V/', () => {
    const payload = buildTractAuditionPayload({
      mode: 'V',
      synthMode: 'physical',
      speaker: 'JD2',
      targetPose19,
      carrierPose19,
      targetExtras: { ...DEFAULT_TRACT_EXTRAS, lip_width: 1.25 },
      glottis: PHONATION_M27_ANCHORS.modal,
      voiced: true,
      audioGain: 'peak',
    });

    expect(payload.step_hz).toBe(200);
    expect(payload.sample_count).toBe(48000);
    expect(payload.synth_mode).toBe('physical');
    const tractFrames = payload.tract_frames as number[][];
    expect(tractFrames).toHaveLength(200);
    expect(tractFrames[0]).toEqual(targetPose19);
    expect(tractFrames[199]).toEqual(targetPose19);
    const lipWidths = payload.lip_width_frames as number[];
    expect(lipWidths).toHaveLength(200);
    expect(lipWidths[100]).toBeCloseTo(1.25, 5);
  });

  it('transitions smoothly from target C pose to carrier [a] in /Ca/ and symmetrically in /aCa/', () => {
    const ca = buildTractAuditionPayload({
      mode: 'Ca',
      synthMode: 'physical',
      speaker: 'JD2',
      targetPose19,
      carrierPose19,
      glottis: PHONATION_M27_ANCHORS.modal,
      voiced: false,
      audioGain: 'peak',
    });
    const caFrames = ca.tract_frames as number[][];
    const caGlottis = ca.glottis_frames as number[][];
    expect(ca.sample_count).toBe(caFrames.length * 240);
    expect(caFrames[10][0]).toBeCloseTo(targetPose19[0], 5);
    expect(caFrames[caFrames.length - 10][0]).toBeCloseTo(carrierPose19[0], 5);
    // Voiceless onset C transitions into voiced carrier [a]
    expect(caGlottis[10][4]).toBe(0);
    expect(caGlottis[caGlottis.length - 10][4]).toBeGreaterThan(0.8);

    const aca = buildTractAuditionPayload({
      mode: 'aCa',
      synthMode: 'physical',
      speaker: 'JD2',
      targetPose19,
      carrierPose19,
      glottis: PHONATION_M27_ANCHORS.modal,
      voiced: false,
      audioGain: 'original',
    });
    const acaFrames = aca.tract_frames as number[][];
    const acaGlottis = aca.glottis_frames as number[][];
    expect(acaFrames[10][0]).toBeCloseTo(carrierPose19[0], 5);
    expect(acaFrames[75][0]).toBeCloseTo(targetPose19[0], 5);
    expect(acaFrames[acaFrames.length - 10][0]).toBeCloseTo(carrierPose19[0], 5);
    // Surrounding [a] vowels remain voiced while middle C hold is voiceless
    expect(acaGlottis[10][4]).toBeGreaterThan(0.8);
    expect(acaGlottis[75][4]).toBe(0);
    expect(acaGlottis[acaGlottis.length - 10][4]).toBeGreaterThan(0.8);
  });

  it('omits VTL-only geometry extras and forwards speaker reference + F0 in neural mode', () => {
    const payload = buildTractAuditionPayload({
      mode: 'V',
      synthMode: 'neural',
      speaker: 'JD2',
      targetPose19,
      carrierPose19,
      targetExtras: { ...DEFAULT_TRACT_EXTRAS, lip_width: 1.3, larynx_height: 0.4, manual_root: true },
      glottis: PHONATION_M27_ANCHORS.modal,
      voiced: true,
      audioGain: 'peak',
      speakerWavBase64: 'UklGRg==',
      neuralBaseF0Hz: 215,
    });

    expect(payload.synth_mode).toBe('neural');
    expect(payload.speaker_wav_base64).toBe('UklGRg==');
    expect((payload.f0_hz as number[])[0]).toBeCloseTo(215, 2);
    expect(payload.lip_width_frames).toBeUndefined();
    expect(payload.larynx_height_frames).toBeUndefined();
    expect(payload.tongue_shape_frames).toBeUndefined();
    expect(payload.lip_shape_frames).toBeUndefined();
    expect(payload.manual_root_frames).toBeUndefined();
  });

  it('detects non-default anatomical extras accurately', () => {
    expect(hasNonDefaultTractExtras(DEFAULT_TRACT_EXTRAS)).toBe(false);
    expect(hasNonDefaultTractExtras({ ...DEFAULT_TRACT_EXTRAS, lip_width: 1.15 })).toBe(true);
    expect(hasNonDefaultTractExtras({ ...DEFAULT_TRACT_EXTRAS, manual_root: true })).toBe(true);
    expect(hasNonDefaultTractExtras({ ...DEFAULT_TRACT_EXTRAS, tongue_shape: [0, 0.2, 0, 0] })).toBe(true);
  });

  it('saves custom IPA pose into an explicit pose set without overwriting the active set', () => {
    const originalSelected = selectedIpaPoseSetId.value;
    const setA = createIpaPoseSet('测试构型方案A');
    const setB = createIpaPoseSet('测试构型方案B');
    expect(setA).toBeTruthy();
    expect(setB).toBeTruthy();
    if (!setA || !setB) return;

    try {
      // Currently setB is active; write specifically into setA.
      expect(selectedIpaPoseSetId.value).toBe(setB);
      saveCustomIpaPose(
        {
          id: 'ipa-test-i',
          symbol: 'i',
          nameZh: '前高不圆唇元音',
          system: 'ipa',
          params: { ...defaultTractParams(), TCX: 1.23 },
          extras: { ...DEFAULT_TRACT_EXTRAS, lip_width: 1.18 },
          savedAt: 1,
        },
        setA,
      );

      expect(customIpaPoses.value[customPoseKey('ipa-test-i', setA)]?.params.TCX).toBe(1.23);
      expect(customIpaPoses.value[customPoseKey('ipa-test-i', setB)]).toBeUndefined();
    } finally {
      deleteCustomIpaPose('ipa-test-i', setA);
      deleteIpaPoseSet(setA);
      deleteIpaPoseSet(setB);
      selectedIpaPoseSetId.value = originalSelected;
    }
  });
});
