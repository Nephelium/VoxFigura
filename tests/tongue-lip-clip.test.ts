import { describe, expect, it } from 'vitest';

type Pt = [number, number];
type ClipFn = (pts: Pt[], upper?: number[], lower?: number[]) => Pt[];

async function loadClip(): Promise<ClipFn> {
  const geom = (await import('../packages/vocal-tract-view/geometry.mjs')) as unknown as {
    clipTongueToLipAperture: ClipFn;
  };
  return geom.clipTongueToLipAperture;
}

// Lip aperture handles in cm: seam at x = 5.6, opening between y = -1.4 (lower) and y = 0.0 (upper).
const OPEN_UPPER = [5.6, 0.0];
const OPEN_LOWER = [5.6, -1.4];

describe('2D tongue vs. lip aperture clipping', () => {
  it('lets the tongue tip protrude through open lips instead of pinning x into a vertical wall', async () => {
    const clip = await loadClip();
    const tongue: Pt[] = [[3.0, -0.4], [4.5, -0.7], [5.6, -0.85], [6.2, -0.88], [6.8, -0.9], [7.0, -1.05]];
    const out = clip(tongue, OPEN_UPPER, OPEN_LOWER);
    expect(out.map((p) => p[0])).toEqual(tongue.map((p) => p[0]));
    expect(Math.max(...out.map((p) => p[0]))).toBe(7.0);
    const yTip = out.at(-1)![1];
    expect(yTip).toBe(-1.05);
  });

  it('keeps the crossing inside the aperture and releases the tongue again beyond the lips', async () => {
    const clip = await loadClip();
    const out = clip([[5.6, 0.8], [5.6, -2.5], [6.9, 0.8], [6.9, -2.5]], OPEN_UPPER, OPEN_LOWER);
    expect(out[0][1]).toBeCloseTo(-0.02, 5);
    expect(out[1][1]).toBeCloseTo(-1.38, 5);
    expect(out[2]).toEqual([6.9, 0.8]);
    expect(out[3]).toEqual([6.9, -2.5]);
  });

  it('still stops the tongue at closed or narrow lips', async () => {
    const clip = await loadClip();
    const closed = clip([[6.4, -0.8]], [5.6, -0.7], [5.6, -0.72]);
    expect(closed[0][0]).toBeCloseTo(5.6 - 0.12, 5);
    const narrow = clip([[6.4, -0.8]], [5.6, -0.6], [5.6, -0.75]);
    expect(narrow[0][0]).toBeCloseTo(5.6 - 0.02, 5);
  });

  it('passes points through unchanged when lip handles are unavailable', async () => {
    const clip = await loadClip();
    const pts: Pt[] = [[1, 2], [3, 4]];
    expect(clip(pts, undefined, undefined)).toBe(pts);
  });
});
