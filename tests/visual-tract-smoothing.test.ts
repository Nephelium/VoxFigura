import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  appendBlendedWindowTractFrames,
  interpolateTrackFrame,
  type AnnotationTractFrame,
} from '@/components/research/annotation-edit';

type Pt = [number, number];
type ClipFn = (pts: Pt[], upper?: number[], lower?: number[]) => Pt[];
type FaceProfileFn = (
  contour: Pt[],
  marks: { chin: number; nose: number },
  contours: { upper_lip: Pt[]; lower_lip: Pt[]; lower_cover: Pt[] },
  jawAngle: number,
  jawAdvance: number,
) => { outline: Pt[]; below: Pt[]; above: Pt[]; upperEnd: number; lowerEnd: number };
type LandmarksFn = (contour: Pt[]) => { chin: number; nose: number };

describe('visual tract PCHIP interpolation, window blending, and collision continuity', () => {
  it('reproduces linear ramps and 2-point tracks without overshoot on step closures', () => {
    // 2-point track matches exact linear interpolation
    const twoPt: AnnotationTractFrame[] = [
      { u: 0, params: [0, 10], larynx_height: 0.1, manual_root: true },
      { u: 1, params: [2, 20], larynx_height: 0.5, manual_root: true },
    ];
    const mid = interpolateTrackFrame(twoPt, 0.5)!;
    expect(mid.params[0]).toBeCloseTo(1.0, 6);
    expect(mid.params[1]).toBeCloseTo(15.0, 6);
    expect(mid.larynx_height).toBeCloseTo(0.3, 6);
    expect(mid.manual_root).toBe(true);

    // Steep stop-closure step: PCHIP must NEVER overshoot past [min, max]
    const stepTrack: AnnotationTractFrame[] = [
      { u: 0.0, params: [0.0], manual_root: false },
      { u: 0.25, params: [0.0], manual_root: false },
      { u: 0.50, params: [1.0], manual_root: true },
      { u: 0.75, params: [1.0], manual_root: false },
      { u: 1.0, params: [0.0], manual_root: false },
    ];
    for (let k = 0; k <= 200; k++) {
      const u = k / 200;
      const fr = interpolateTrackFrame(stepTrack, u)!;
      expect(fr.params[0]).toBeGreaterThanOrEqual(-1e-9);
      expect(fr.params[0]).toBeLessThanOrEqual(1.0 + 1e-9);
    }
    // Conservative manual_root across mixed boundaries avoids feeding zero TRX/TRY as manual root
    const mixed = interpolateTrackFrame(stepTrack, 0.375)!;
    expect(mixed.manual_root).toBe(false);
  });

  it('maintains C1 velocity continuity across interior PCHIP knots', () => {
    const track: AnnotationTractFrame[] = [
      { u: 0.0, params: [0.0] },
      { u: 0.2, params: [0.15] },
      { u: 0.4, params: [0.65] },
      { u: 0.6, params: [0.95] },
      { u: 0.8, params: [0.80] },
      { u: 1.0, params: [0.20] },
    ];
    const eps = 1e-5;
    for (const knot of [0.2, 0.4, 0.6, 0.8]) {
      const yL = interpolateTrackFrame(track, knot - eps)!.params[0];
      const yC = interpolateTrackFrame(track, knot)!.params[0];
      const yR = interpolateTrackFrame(track, knot + eps)!.params[0];
      const slopeL = (yC - yL) / eps;
      const slopeR = (yR - yC) / eps;
      expect(Math.abs(slopeL - slopeR)).toBeLessThan(1e-2);
    }
  });

  it('crossfades overlapping multi-window tract frames smoothly without hard cuts or duplicates', () => {
    const fromSmp = 0;
    const totalDur = 96_000; // 2.0 s @ 48 kHz
    const frameSmp = 960; // 20 ms
    const makeWindowFrames = (winDur: number, val: number, lh: number): AnnotationTractFrame[] => {
      const n = Math.round(winDur / frameSmp);
      return Array.from({ length: n }, (_, i) => ({
        u: ((i + 0.5) * frameSmp) / winDur,
        params: [val, val * -0.5],
        larynx_height: lh,
        manual_root: false,
      }));
    };

    const merged: AnnotationTractFrame[] = [];
    // Window 0: [0, 52800), value = 0.0
    appendBlendedWindowTractFrames(merged, makeWindowFrames(52_800, 0.0, 0.0), 0, 52_800, 0, fromSmp, totalDur, { roundDecimals: 4 });
    // Window 1: [45120, 96000) -> 160 ms overlap (7680 samples = 8 frames), value = 1.0
    appendBlendedWindowTractFrames(merged, makeWindowFrames(50_880, 1.0, 0.4), 45_120, 96_000, 52_800, fromSmp, totalDur, { roundDecimals: 4 });

    expect(merged.length).toBe(100);
    // Strictly increasing timestamps
    for (let i = 1; i < merged.length; i++) {
      expect(merged[i].u).toBeGreaterThan(merged[i - 1].u);
    }
    // No abrupt single-frame jump across the overlap zone (would be 1.0 with hard cut!)
    let maxStep = 0;
    for (let i = 1; i < merged.length; i++) {
      maxStep = Math.max(maxStep, Math.abs(merged[i].params[0] - merged[i - 1].params[0]));
    }
    expect(maxStep).toBeLessThan(0.30);
    // Start and end values match windows cleanly
    expect(merged[0].params[0]).toBeCloseTo(0.0, 4);
    expect(merged.at(-1)!.params[0]).toBeCloseTo(1.0, 4);
    expect(merged.at(-1)!.larynx_height).toBeCloseTo(0.4, 4);
  });

  it('transitions clipTongueToLipAperture smoothly across gap=0.06 and gap=0.28 thresholds', async () => {
    const { clipTongueToLipAperture } = (await import('../packages/vocal-tract-view/geometry.mjs')) as unknown as {
      clipTongueToLipAperture: ClipFn;
    };
    const tonguePts: Pt[] = [
      [4.5, -0.4],
      [5.35, -0.3],
      [5.55, -0.25],
      [5.70, -0.20],
    ];
    let prevOut: Pt[] | null = null;
    let maxStep = 0;
    for (let g = 0.02; g <= 0.36; g += 0.005) {
      const uH = [5.5, -0.25 + g / 2];
      const lH = [5.5, -0.25 - g / 2];
      const out = clipTongueToLipAperture(tonguePts, uH, lH);
      if (prevOut) {
        for (let i = 0; i < out.length; i++) {
          const d = Math.hypot(out[i][0] - prevOut[i][0], out[i][1] - prevOut[i][1]);
          maxStep = Math.max(maxStep, d);
        }
      }
      prevOut = out;
    }
    // Previously jumped by 0.10 cm at gap=0.06 and 0.22 cm at gap=0.28!
    expect(maxStep).toBeLessThan(0.025);
  });

  it('transitions faceProfile continuously without vertex-snapping across lip/chin cutoffs', async () => {
    const { faceProfile, profileLandmarks } = (await import('../packages/vocal-tract-view/face-model.mjs')) as unknown as {
      faceProfile: FaceProfileFn;
      profileLandmarks: LandmarksFn;
    };
    const contour: Pt[] = [
      [2.2, -5.0], [2.8, -4.5], [3.5, -4.0], [4.2, -3.5], [4.8, -3.0],
      [5.2, -2.5], [5.4, -2.0], [5.4, -1.2], [5.4, -0.4], [5.4, 0.2],
      [5.3, 0.8], [5.0, 1.8], [3.0, 3.0], [-2.0, 2.0], [-4.0, -3.0],
    ];
    const marks = profileLandmarks(contour);
    let prevBelowTip: Pt | null = null;
    let maxThroatJump = 0;
    for (let step = 0; step <= 40; step++) {
      const shift = step * 0.04;
      const contours: { upper_lip: Pt[]; lower_lip: Pt[]; lower_cover: Pt[] } = {
        upper_lip: [[4.5, 0.0], [4.8, 0.1], [5.1, 0.2], [5.3, 0.35], [5.4, 0.55], [5.45, 0.75]],
        lower_lip: [[4.5, -1.4], [4.8, -1.5], [5.1, -1.6], [5.3, -1.8], [5.4, -2.1], [5.45, -2.4]],
        lower_cover: [[1.0 + shift, -4.5], [1.1 + shift, -4.0], [1.2 + shift, -3.5], [1.2 + shift, -3.0], [1.2 + shift, -2.5]],
      };
      const res = faceProfile(contour, marks, contours, -3.0, 0.0);
      const throat = res.below[1];
      if (prevBelowTip) {
        maxThroatJump = Math.max(maxThroatJump, Math.hypot(throat[0] - prevBelowTip[0], throat[1] - prevBelowTip[1]));
      }
      prevBelowTip = throat;
    }
    expect(maxThroatJump).toBeLessThan(0.10);
  });

  it('keeps packages/vocal-tract-view and public/vocal-tract byte-identical for modified modules', () => {
    const root = resolve(process.cwd());
    for (const file of ['geometry.mjs', 'rigid-contact.mjs', 'anatomy.mjs', 'face-model.mjs']) {
      const hPkg = createHash('sha256').update(readFileSync(resolve(root, 'packages/vocal-tract-view', file))).digest('hex');
      const hPub = createHash('sha256').update(readFileSync(resolve(root, 'public/vocal-tract', file))).digest('hex');
      expect(hPub, `mirror mismatch for ${file}`).toBe(hPkg);
    }
  });
});
