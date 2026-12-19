import { describe, expect, it } from 'vitest';
import { msToSamples, samplesToMs, type Clip, type SegmentAnchor, type Syllable } from '@vocalcut/core';
import {
  computeStopPhaseVisualLayout,
  computeStopSplitDragTiming,
  isAspiratedOralFricativeSegment,
  isUnreleasedStopSegmentInSyllable,
  resolveLiveSpeechTimingPlan,
} from '@/components/research/annotation-edit';
import { applySpeechTimingPolicy, captureSpeechTimingSkeleton } from '@/data/consonant-timing';
import { rescaleClipForSpeechRate } from '@/data/speech-timing';

function makeSeg(overrides: Partial<SegmentAnchor> & { ipa: string; durMs: number }): SegmentAnchor {
  const { durMs, ...rest } = overrides;
  return {
    id: 'seg_1',
    start_smp: 0,
    end_smp: msToSamples(durMs),
    role: 'onset',
    elastic: false,
    voiced: false,
    ...rest,
  };
}

describe('Timeline stop closure/release-aspiration split handle & phase layout (A2)', () => {
  it('aspirated plosive split keeps burst release steady and assigns remainder to aspiration with auto_generated=false', () => {
    const seg = makeSeg({
      ipa: 'pʰ',
      durMs: 120,
      stop_timing: { closure_ms: 40, release_ms: 8, aspiration_ms: 72, vot_ms: 80, auto_generated: true },
    });

    const res = computeStopSplitDragTiming(seg, 25);
    expect(res).not.toBeNull();
    expect(res!.clampedReason).toBeUndefined();
    expect(res!.stop_timing.closure_ms).toBe(25);
    expect(res!.stop_timing.release_ms).toBe(8);
    expect(res!.stop_timing.aspiration_ms).toBe(87);
    expect(res!.stop_timing.vot_ms).toBe(95);
    expect(res!.stop_timing.auto_generated).toBe(false);
  });

  it('aspirated affricate split divides post-closure budget proportionally between release and aspiration', () => {
    const seg = makeSeg({
      ipa: 'tɕʰ',
      durMs: 120,
      stop_timing: { closure_ms: 20, release_ms: 40, aspiration_ms: 60, vot_ms: 100, auto_generated: true },
    });

    const res = computeStopSplitDragTiming(seg, 40);
    expect(res).not.toBeNull();
    expect(res!.stop_timing.closure_ms).toBe(40);
    expect(res!.stop_timing.release_ms).toBeCloseTo(32, 1);
    expect(res!.stop_timing.aspiration_ms).toBeCloseTo(48, 1);
    expect(res!.stop_timing.vot_ms).toBeCloseTo(80, 1);
    expect(res!.stop_timing.auto_generated).toBe(false);
  });

  it('enforces rigid closure >= 10 ms, release >= 1 ms, and unaspirated release <= 50 ms cap', () => {
    const aspSeg = makeSeg({
      ipa: 'tʰ',
      durMs: 100,
      stop_timing: { closure_ms: 30, release_ms: 6, aspiration_ms: 64, vot_ms: 70, auto_generated: true },
    });
    const hitLeft = computeStopSplitDragTiming(aspSeg, 3);
    expect(hitLeft?.clampedReason).toBe('closure_floor');
    expect(hitLeft?.stop_timing.closure_ms).toBe(10);
    expect(hitLeft?.stop_timing.aspiration_ms).toBe(84);

    const hitRight = computeStopSplitDragTiming(aspSeg, 100);
    expect(hitRight?.clampedReason).toBe('release_floor');
    expect(hitRight?.stop_timing.closure_ms).toBe(99);
    expect(hitRight?.stop_timing.release_ms).toBe(1);
    expect(hitRight?.stop_timing.aspiration_ms).toBe(0);

    const plainStop = makeSeg({
      ipa: 'p',
      durMs: 90,
      stop_timing: { closure_ms: 75, release_ms: 15, aspiration_ms: 0, vot_ms: 15, auto_generated: true },
    });
    const hitCap = computeStopSplitDragTiming(plainStop, 20);
    expect(hitCap?.clampedReason).toBe('release_cap');
    expect(hitCap?.stop_timing.closure_ms).toBe(40);
    expect(hitCap?.stop_timing.release_ms).toBe(50);
    expect(hitCap?.stop_timing.aspiration_ms).toBe(0);

    const voicedStop = makeSeg({
      ipa: 'b',
      durMs: 80,
      voiced: true,
      stop_timing: { closure_ms: 65, release_ms: 15, aspiration_ms: 0, vot_ms: -45, auto_generated: true },
    });
    const shrunkClosure = computeStopSplitDragTiming(voicedStop, 35);
    expect(shrunkClosure?.stop_timing.closure_ms).toBe(35);
    expect(shrunkClosure?.stop_timing.vot_ms).toBe(-35);
  });

  it('computes 3-phase layout for aspirated stops, hides split/aspiration on glottal coda, and renders aspirated oral fricative bar', () => {
    const aspSeg = makeSeg({
      ipa: 'kʰ',
      durMs: 100,
      stop_timing: { closure_ms: 30, release_ms: 10, aspiration_ms: 60, vot_ms: 70, auto_generated: true },
    });
    const aspLayout = computeStopPhaseVisualLayout(aspSeg);
    expect(aspLayout.release?.leftPct).toBeCloseTo(30, 1);
    expect(aspLayout.release?.widthPct).toBeCloseTo(10, 1);
    expect(aspLayout.aspiration?.kind).toBe('stop');
    expect(aspLayout.aspiration?.leftPct).toBeCloseTo(40, 1);
    expect(aspLayout.aspiration?.widthPct).toBeCloseTo(60, 1);
    expect(aspLayout.splitLeftPct).toBeCloseTo(30, 1);

    const codaGlottal = makeSeg({
      id: 'seg_coda',
      ipa: 'ʔ',
      role: 'coda',
      durMs: 35,
      stop_timing: { closure_ms: 34, release_ms: 1, aspiration_ms: 0, vot_ms: 1, auto_generated: true },
    });
    const syl: Pick<Syllable, 'coda_release' | 'segments'> = {
      coda_release: 'glottal',
      segments: [makeSeg({ id: 'seg_nuc', ipa: 'a', role: 'nucleus', durMs: 120, voiced: true }), codaGlottal],
    };
    expect(isUnreleasedStopSegmentInSyllable(codaGlottal, syl)).toBe(true);
    const glottalLayout = computeStopPhaseVisualLayout(codaGlottal, syl);
    expect(glottalLayout.aspiration).toBeUndefined();
    expect(glottalLayout.splitLeftPct).toBeUndefined();

    const aspFric = makeSeg({ ipa: 'sʰ', durMs: 120 });
    expect(isAspiratedOralFricativeSegment(aspFric)).toBe(true);
    const fricLayout = computeStopPhaseVisualLayout(aspFric);
    expect(fricLayout.release).toBeUndefined();
    expect(fricLayout.splitLeftPct).toBeUndefined();
    expect(fricLayout.aspiration?.kind).toBe('fricative');
    expect(fricLayout.aspiration!.leftPct).toBeGreaterThan(40);
    expect(fricLayout.aspiration!.widthPct).toBeGreaterThan(25);

    const glottalFric = makeSeg({ ipa: 'h', durMs: 90 });
    expect(isAspiratedOralFricativeSegment(glottalFric)).toBe(false);
  });

  it('preserves baked Mandarin natural durations when adjusting speech rate on a reloaded saved project without sourceKinds', () => {
    // Saved Mandarin clip with distinct baked syllable durations (140 ms vs 260 ms) and a short neural pʰ (50 ms)
    const savedClip: Clip = {
      id: 'clip_saved',
      kind: 'phrase',
      voice_id: 'v1',
      start_smp: 0,
      end_smp: msToSamples(400),
      variants: ['synth'],
      active_variant: 'synth',
      source: { lyrics: '怕啊', speech_rate: 1.0, lang: 'cmn' },
      syllable_order: ['s1', 's2'],
      syllables: {
        s1: {
          id: 's1',
          text: '怕',
          ipa: ['pʰ', 'a'],
          nucleus_index: 1,
          start_smp: 0,
          end_smp: msToSamples(140),
          anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
          segments: [
            {
              id: 's1_0',
              ipa: 'pʰ',
              start_smp: 0,
              end_smp: msToSamples(50),
              role: 'onset',
              elastic: false,
              voiced: false,
              stop_timing: { closure_ms: 14, release_ms: 6, aspiration_ms: 30, vot_ms: 36, auto_generated: true },
            },
            {
              id: 's1_1',
              ipa: 'a',
              start_smp: msToSamples(50),
              end_smp: msToSamples(140),
              role: 'nucleus',
              elastic: true,
              voiced: true,
            },
          ],
          targets: [],
          overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
        },
        s2: {
          id: 's2',
          text: '啊',
          ipa: ['a'],
          nucleus_index: 0,
          start_smp: msToSamples(140),
          end_smp: msToSamples(400),
          anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
          segments: [
            {
              id: 's2_0',
              ipa: 'a',
              start_smp: msToSamples(140),
              end_smp: msToSamples(400),
              role: 'nucleus',
              elastic: true,
              voiced: true,
            },
          ],
          targets: [],
          overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
        },
      },
    };

    const autoCfg = { enabled: false, baseMs: 250, mode: 'auto' as const };
    const plan = resolveLiveSpeechTimingPlan({
      hasCompiledSessionMeta: false,
      isTextGridImported: false,
      nextEqual: autoCfg,
      prevEqual: autoCfg,
      hadValidSkeleton: false,
    });
    expect(plan.usePolicy).toBe(false);
    expect(plan.aspirationGuard).toBe(false);
    expect(plan.effectiveEqual.mode).toBe('off');

    // Scaling speech rate 1.0x -> 0.8x (factor 1.25) keeps natural ratio (140:260 -> 175:325) instead of flattening to equal duration
    const scaled = rescaleClipForSpeechRate(savedClip, { phonation_anchors: {}, f0_pins: [] }, 1.25);
    const s1Ms = Math.round(samplesToMs(scaled.clip.syllables.s1.end_smp - scaled.clip.syllables.s1.start_smp));
    const s2Ms = Math.round(samplesToMs(scaled.clip.syllables.s2.end_smp - scaled.clip.syllables.s2.start_smp));
    const phMs = Math.round(samplesToMs(scaled.clip.syllables.s1.segments[0].end_smp - scaled.clip.syllables.s1.segments[0].start_smp));
    expect(s1Ms).toBe(175);
    expect(s2Ms).toBe(325);
    expect(phMs).toBe(63);

    // Explicit toggle Auto -> On -> Auto restores original baked durations from skeleton
    const skeleton = captureSpeechTimingSkeleton(savedClip, 1.0);
    const onCfg = { enabled: true, baseMs: 250, mode: 'on' as const };
    const onPlan = resolveLiveSpeechTimingPlan({
      hasCompiledSessionMeta: false,
      isTextGridImported: false,
      nextEqual: onCfg,
      prevEqual: autoCfg,
      hadValidSkeleton: true,
    });
    expect(onPlan.usePolicy).toBe(true);
    expect(onPlan.aspirationGuard).toBe(false);
    const forced = applySpeechTimingPolicy(savedClip, { phonation_anchors: {}, f0_pins: [] }, {
      aspirationGuard: onPlan.aspirationGuard,
      equalDuration: onPlan.effectiveEqual,
      skeleton,
      rateScale: 1,
      durationFactor: 1,
    });
    expect(Math.round(samplesToMs(forced.clip.syllables.s1.end_smp - forced.clip.syllables.s1.start_smp))).toBe(250);

    const backPlan = resolveLiveSpeechTimingPlan({
      hasCompiledSessionMeta: false,
      isTextGridImported: false,
      nextEqual: autoCfg,
      prevEqual: onCfg,
      hadValidSkeleton: true,
    });
    expect(backPlan.usePolicy).toBe(true);
    expect(backPlan.effectiveEqual.mode).toBe('off');
    const restored = applySpeechTimingPolicy(forced.clip, { phonation_anchors: {}, f0_pins: [] }, {
      aspirationGuard: backPlan.aspirationGuard,
      equalDuration: backPlan.effectiveEqual,
      skeleton,
      rateScale: 1,
      durationFactor: 1,
    });
    expect(Math.round(samplesToMs(restored.clip.syllables.s1.end_smp - restored.clip.syllables.s1.start_smp))).toBe(140);
    expect(Math.round(samplesToMs(restored.clip.syllables.s2.end_smp - restored.clip.syllables.s2.start_smp))).toBe(260);
  });
});
