import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RESEARCH_TIMELINE_TRACK_ORDER,
  computeTrackReorderTargetIndex,
  loadTimelineTrackPrefs,
  moveTrackByDelta,
  normalizeTrackOrder,
  reorderTracks,
  saveTimelineTrackPrefs,
} from '@/components/research/timeline-tracks';
import {
  applyPraatPreEmphasis,
  buildPraatGaussianWindow,
  computePraatSpectrogramSlice,
  estimatePraatGlobalPeakDb,
  fillPraatSpectrogramRgba,
  spectrogramColumnTimeSec,
  spectrogramFrequencyTicks,
} from '@/components/research/praat-spectrogram';

describe('timeline-tracks order, default collapse & persistence', () => {
  it('normalizes legacy or partial track orders by appending missing tracks (including spec at bottom)', () => {
    expect(normalizeTrackOrder(['f0', 'tg', 'f0', 'bogus'])).toEqual([
      'f0',
      'tg',
      'art',
      'phon',
      'ps',
      'spec',
    ]);
    expect(normalizeTrackOrder(null)).toEqual([...DEFAULT_RESEARCH_TIMELINE_TRACK_ORDER]);
  });

  it('reorders tracks accurately for upward, downward, end, and no-op drag slots', () => {
    const base = [...DEFAULT_RESEARCH_TIMELINE_TRACK_ORDER]; // ['tg','art','f0','phon','ps','spec']

    // Drag 'spec' (idx 5) above 'f0' (slot 2)
    const upIdx = computeTrackReorderTargetIndex(base, 'spec', 2);
    expect(reorderTracks(base, 'spec', upIdx)).toEqual(['tg', 'art', 'spec', 'f0', 'phon', 'ps']);

    // Drag 'tg' (idx 0) below 'f0' (slot 3)
    const downIdx = computeTrackReorderTargetIndex(base, 'tg', 3);
    expect(reorderTracks(base, 'tg', downIdx)).toEqual(['art', 'f0', 'tg', 'phon', 'ps', 'spec']);

    // Drag 'tg' (idx 0) below last track (slot 6)
    const endIdx = computeTrackReorderTargetIndex(base, 'tg', 6);
    expect(reorderTracks(base, 'tg', endIdx)).toEqual(['art', 'f0', 'phon', 'ps', 'spec', 'tg']);

    // Drag 'f0' (idx 2) to slot 2 or slot 3 -> unchanged
    expect(reorderTracks(base, 'f0', computeTrackReorderTargetIndex(base, 'f0', 2))).toEqual(base);
    expect(reorderTracks(base, 'f0', computeTrackReorderTargetIndex(base, 'f0', 3))).toEqual(base);
  });

  it('moves tracks via delta buttons and clamps cleanly at ends', () => {
    const base = [...DEFAULT_RESEARCH_TIMELINE_TRACK_ORDER];
    expect(moveTrackByDelta(base, 'tg', -1)).toEqual(base);
    expect(moveTrackByDelta(base, 'spec', 1)).toEqual(base);
    expect(moveTrackByDelta(base, 'spec', -1)).toEqual(['tg', 'art', 'f0', 'phon', 'spec', 'ps']);
  });

  it('persists and reloads custom track order, defaultCollapsed, and spectrogram settings', () => {
    const bag = new Map<string, string>();
    const storage = {
      getItem: (k: string) => bag.get(k) ?? null,
      setItem: (k: string, v: string) => {
        bag.set(k, v);
      },
    };
    saveTimelineTrackPrefs(
      {
        order: ['tg', 'spec', 'f0', 'art', 'phon', 'ps'],
        defaultCollapsed: ['art', 'ps'],
        spectrogram: { mode: 'narrowband', maxHz: 8000, dynamicRangeDb: 65 },
      },
      storage,
    );
    const loaded = loadTimelineTrackPrefs(storage);
    expect(loaded.order).toEqual(['tg', 'spec', 'f0', 'art', 'phon', 'ps']);
    expect(loaded.defaultCollapsed).toEqual(['art', 'ps']);
    expect(loaded.spectrogram).toEqual({ mode: 'narrowband', maxHz: 8000, dynamicRangeDb: 65 });
  });
});

describe('praat-spectrogram DSP and timeline alignment', () => {
  it('builds a symmetric odd-length Praat Gaussian window with zero endpoints and unit center', () => {
    const win = buildPraatGaussianWindow(240);
    expect(win.length).toBe(241);
    expect(win[0]).toBeCloseTo(0, 6);
    expect(win[win.length - 1]).toBeCloseTo(0, 6);
    expect(win[120]).toBeCloseTo(1, 6);
    expect(win[40]).toBeCloseTo(win[200], 6);
  });

  it('pre-emphasizes high frequencies over low frequencies like Praat (+6 dB/oct above 50 Hz)', () => {
    const sr = 16000;
    const n = sr;
    const low = new Float32Array(n);
    const high = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      low[i] = Math.sin((2 * Math.PI * 100 * i) / sr);
      high[i] = Math.sin((2 * Math.PI * 2000 * i) / sr);
    }
    const lowPre = applyPraatPreEmphasis(low, sr, 50);
    const highPre = applyPraatPreEmphasis(high, sr, 50);
    const rms = (arr: Float32Array) => {
      let s = 0;
      for (let i = 100; i < arr.length; i++) s += arr[i] * arr[i];
      return Math.sqrt(s / (arr.length - 100));
    };
    expect(rms(highPre)).toBeGreaterThan(rms(lowPre) * 8);
  });

  it('maps spectrogram columns to exact timeline coordinates with audio offset support', () => {
    const pxPerSec = 400;
    const viewLeftPx = 800; // starts at 2.0 s
    const viewWidthPx = 800; // spans [2.0 s, 4.0 s]
    const renderWidth = 800;
    // Column 0 center is at 800.5 px -> 2.00125 s timeline; with 0.5 s audio offset -> 1.50125 s audio
    const t0 = spectrogramColumnTimeSec({
      col: 0,
      renderWidth,
      viewLeftPx,
      viewWidthPx,
      pxPerSec,
      audioOffsetSec: 0.5,
    });
    expect(t0).toBeCloseTo(800.5 / 400 - 0.5, 6);
  });

  it('places a timed 2000 Hz tone burst at exact time and frequency coordinates and masks out-of-range padding', () => {
    const sr = 16000;
    const durationSec = 2.0;
    const pcm = new Float32Array(sr * durationSec);
    // Tone at 2000 Hz strictly during [0.6 s, 1.2 s)
    const startIdx = Math.round(0.6 * sr);
    const endIdx = Math.round(1.2 * sr);
    for (let i = startIdx; i < endIdx; i++) {
      pcm[i] = 0.5 * Math.sin((2 * Math.PI * 2000 * i) / sr);
    }
    const pre = applyPraatPreEmphasis(pcm, sr);
    const peakDb = estimatePraatGlobalPeakDb(pre, sr, 'wideband', 5000);

    // Viewport covers [0.0 s, 2.5 s] so [2.0 s, 2.5 s] is past audio end (must be masked!)
    const pxPerSec = 200;
    const viewWidthPx = 500;
    const renderWidth = 250; // 1 col = 0.01 s
    const renderHeight = 101; // y=0 -> 5000 Hz, y=60 -> 2000 Hz, y=100 -> 0 Hz
    const slice = computePraatSpectrogramSlice({
      pcm: pre,
      sampleRate: sr,
      audioDurationSec: durationSec,
      viewLeftPx: 0,
      viewWidthPx,
      pxPerSec,
      audioOffsetSec: 0,
      renderWidth,
      renderHeight,
      mode: 'wideband',
      maxHz: 5000,
      dynamicRangeDb: 70,
      globalPeakDb: peakDb,
    });

    const row2k = Math.round((1 - 2000 / 5000) * (renderHeight - 1));
    const row4k = Math.round((1 - 4000 / 5000) * (renderHeight - 1));
    // Inside burst (t = 0.9 s -> col 90)
    const insideCol = 90;
    // Before burst (t = 0.2 s -> col 20)
    const beforeCol = 20;
    // After audio end (t = 2.25 s -> col 225)
    const outsideCol = 225;

    expect(slice.columnMask[insideCol]).toBe(1);
    expect(slice.columnMask[beforeCol]).toBe(1);
    expect(slice.columnMask[outsideCol]).toBe(0);

    // Peak at 2000 Hz inside burst, silent before burst and at 4000 Hz
    expect(slice.levels[row2k * renderWidth + insideCol]).toBeGreaterThan(210);
    expect(slice.levels[row4k * renderWidth + insideCol]).toBeLessThan(35);
    expect(slice.levels[row2k * renderWidth + beforeCol]).toBe(0);

    // Verify Praat grayscale polarity: light theme paints dark ink, dark theme paints bright ink, masked columns transparent
    const lightRgba = new Uint8ClampedArray(renderWidth * renderHeight * 4);
    fillPraatSpectrogramRgba(lightRgba, slice.levels, slice.columnMask, renderWidth, renderHeight, false);
    const pInside = (row2k * renderWidth + insideCol) * 4;
    const pBefore = (row2k * renderWidth + beforeCol) * 4;
    const pOut = (row2k * renderWidth + outsideCol) * 4;
    expect(lightRgba[pInside]).toBeLessThan(60); // dark ink at tone peak
    expect(lightRgba[pBefore]).toBe(255); // crisp Praat white in silence
    expect(lightRgba[pOut + 3]).toBe(0); // transparent beyond audio end

    const darkRgba = new Uint8ClampedArray(renderWidth * renderHeight * 4);
    fillPraatSpectrogramRgba(darkRgba, slice.levels, slice.columnMask, renderWidth, renderHeight, true);
    expect(darkRgba[pInside]).toBeGreaterThan(190); // bright energy in dark mode
    expect(darkRgba[pBefore]).toBeLessThan(40); // deep dark ground in silence
    expect(darkRgba[pOut + 3]).toBe(0);

    expect(spectrogramFrequencyTicks(5000, 108)).toEqual([0, 1000, 2000, 3000, 4000, 5000]);
    expect(spectrogramFrequencyTicks(5000, 60)).toEqual([0, 2500, 5000]);
  });
});
