import { describe, expect, it } from 'vitest';
import { resolvePlaybackWindow } from '@/data/playback-transport';

describe('resolvePlaybackWindow (Spacebar pause-in-place & selection playback)', () => {
  it('resumes in place when playhead is inside the full timeline', () => {
    expect(resolvePlaybackWindow({
      playhead: 120000,
      totalStart: 0,
      totalEnd: 480000,
      nearEndTolerance: 3840,
    })).toEqual({
      start: 120000,
      end: 480000,
      boundStart: 0,
      boundEnd: 480000,
      inSelection: false,
      resumed: true,
    });
  });

  it('wraps back to totalStart when playhead is at or near totalEnd', () => {
    expect(resolvePlaybackWindow({
      playhead: 478000,
      totalStart: 0,
      totalEnd: 480000,
      nearEndTolerance: 3840,
    })).toEqual({
      start: 0,
      end: 480000,
      boundStart: 0,
      boundEnd: 480000,
      inSelection: false,
      resumed: false,
    });
  });

  it('stays inside active selection and resumes from playhead when paused mid-selection', () => {
    expect(resolvePlaybackWindow({
      playhead: 180000,
      totalStart: 0,
      totalEnd: 480000,
      selection: { start: 96000, end: 240000 },
      nearEndTolerance: 3840,
    })).toEqual({
      start: 180000,
      end: 240000,
      boundStart: 96000,
      boundEnd: 240000,
      inSelection: true,
      resumed: true,
    });
  });

  it('restarts at selection start when playhead is outside selection or at selection end', () => {
    // Before selection
    expect(resolvePlaybackWindow({
      playhead: 48000,
      totalStart: 0,
      totalEnd: 480000,
      selection: { start: 96000, end: 240000 },
      nearEndTolerance: 3840,
    })).toEqual({
      start: 96000,
      end: 240000,
      boundStart: 96000,
      boundEnd: 240000,
      inSelection: true,
      resumed: false,
    });

    // At selection end (e.g. after natural completion of selection playback)
    expect(resolvePlaybackWindow({
      playhead: 240000,
      totalStart: 0,
      totalEnd: 480000,
      selection: { start: 96000, end: 240000 },
      nearEndTolerance: 3840,
    })).toEqual({
      start: 96000,
      end: 240000,
      boundStart: 96000,
      boundEnd: 240000,
      inSelection: true,
      resumed: false,
    });
  });

  it('returns null for empty ranges and clamps out-of-bounds selection cleanly', () => {
    expect(resolvePlaybackWindow({
      playhead: 0,
      totalStart: 100,
      totalEnd: 100,
      nearEndTolerance: 10,
    })).toBeNull();

    expect(resolvePlaybackWindow({
      playhead: 150,
      totalStart: 100,
      totalEnd: 500,
      selection: { start: 50, end: 700 },
      nearEndTolerance: 20,
    })).toEqual({
      start: 150,
      end: 500,
      boundStart: 100,
      boundEnd: 500,
      inSelection: true,
      resumed: true,
    });
  });
});
