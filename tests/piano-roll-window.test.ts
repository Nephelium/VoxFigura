import { describe, expect, it } from 'vitest';
import {
  coalesceGridSections,
  computeHorizontalRenderWindow,
  sliceSortedBySampleRange,
} from '../src/components/studio/piano-roll-window';

describe('piano-roll horizontal virtualization helpers', () => {
  it('reuses render window reference within hysteresis buffer and re-centers on large scroll jumps', () => {
    const totalW = 72000;
    const vw = 1200;
    const w0 = computeHorizontalRenderWindow(0, vw, totalW);
    expect(w0.left).toBe(0);
    expect(w0.right).toBeGreaterThan(vw + 500);
    expect(w0.right).toBeLessThan(3500);

    // Small scroll inside buffer must return the exact same object reference (zero reactive invalidation)
    const wSmall = computeHorizontalRenderWindow(220, vw, totalW, w0);
    expect(wSmall).toBe(w0);

    // Scrolling past the hysteresis margin shifts the window around the new scrollLeft
    const wJump = computeHorizontalRenderWindow(24000, vw, totalW, w0);
    expect(wJump).not.toBe(w0);
    expect(wJump.left).toBeLessThan(24000);
    expect(wJump.right).toBeGreaterThan(24000 + vw);
    expect(wJump.right - wJump.left).toBeLessThan(3600);

    // Scrolling slightly around the new center stays pinned without churn
    const wSteady = computeHorizontalRenderWindow(24180, vw, totalW, wJump);
    expect(wSteady).toBe(wJump);

    // Force refresh updates on zoom/width change
    const wForced = computeHorizontalRenderWindow(24180, vw, totalW, wJump, true);
    expect(wForced.left).toBeLessThanOrEqual(24180);
  });

  it('coalesces 460 per-beat entries with constant tempo + ritardando tail into minimal grid runs', () => {
    const beatMap = Array.from({ length: 460 }, (_, beat) => ({
      beat,
      sample: beat * 32000,
      samplesPerBeat: beat < 448 ? 32000 : 32000 + (beat - 447) * 1400,
    }));
    const sections = coalesceGridSections(beatMap);
    expect(sections.length).toBe(13); // 1 merged constant run (beats 0..447) + 12 rit steps
    expect(sections[0]).toEqual({
      beat: 0,
      sample: 0,
      endSample: 448 * 32000,
      samplesPerBeat: 32000,
    });
    expect(sections.at(-1)?.beat).toBe(459);
    expect(sections.at(-1)?.endSample).toBeUndefined();
  });

  it('slices 15,000+ sorted F0 points in O(log N) with spline boundary padding', () => {
    const points = Array.from({ length: 15500 }, (_, i) => ({ t_smp: i * 960, f0_hz: 260 + (i % 40) }));
    const slice = sliceSortedBySampleRange(points, 5_000_000, 5_240_000, (p) => p.t_smp, 2);
    expect(slice.length).toBeGreaterThan(240);
    expect(slice.length).toBeLessThan(270);
    expect(slice[0].t_smp).toBeLessThan(5_000_000);
    expect(slice.at(-1)!.t_smp).toBeGreaterThan(5_240_000);
  });
});
