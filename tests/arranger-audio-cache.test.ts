import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAMPLE_RATE_HZ, msToSamples, type Clip, type Syllable } from '@vocalcut/core';
import type { WorkbenchStore } from '@/stores/workbench';
import {
  applyRaisedCosineTaper,
  arrangementAudioWindows,
  clearArrangementWindowCache,
  computeArrangementWindowKey,
  shapeStreamWindowBuffer,
  synthesizeArrangement,
  windowHasVoiceContent,
} from '../src/components/studio/arranger-audio';

class MockAudioBuffer {
  readonly numberOfChannels: number;
  readonly sampleRate: number;
  readonly length: number;
  readonly duration: number;
  private readonly channels: Float32Array[];

  constructor(init: { numberOfChannels: number; sampleRate: number; length: number }) {
    this.numberOfChannels = init.numberOfChannels;
    this.sampleRate = init.sampleRate;
    this.length = init.length;
    this.duration = init.length / init.sampleRate;
    this.channels = Array.from({ length: init.numberOfChannels }, () => new Float32Array(init.length));
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel];
  }

  copyToChannel(source: Float32Array, channel: number, startInChannel = 0): void {
    this.channels[channel].set(source, startInChannel);
  }
}

function makeSyllable(id: string, startSec: number, endSec: number, ipa = 'a', pitchSt = 0): Syllable {
  const startSmp = Math.round(startSec * SAMPLE_RATE_HZ);
  const endSmp = Math.round(endSec * SAMPLE_RATE_HZ);
  return {
    id,
    text: id,
    ipa: [ipa],
    nucleus_index: 0,
    start_smp: startSmp,
    end_smp: endSmp,
    anchor: { policy: 'nucleus_on_beat', lead_ms: 0, bias_ms: 0 },
    segments: [
      {
        id: `${id}_seg0`,
        ipa,
        start_smp: startSmp,
        end_smp: endSmp,
        role: 'nucleus',
        elastic: true,
        voiced: true,
      },
    ],
    targets: [
      {
        id: `${id}_t0`,
        span_id: id,
        start_smp: startSmp,
        end_smp: endSmp,
        voiced: true,
        candidates: {
          score: { m_st_per_s: 0, b_end_st: pitchSt, lambda_per_s: 60, source: 'score' },
        },
      },
    ],
    overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
  };
}

function makeLongClip(): Clip {
  // 120-second clip with phrases and an explicit 25-second silent interlude (50s..75s)
  const sylList: Syllable[] = [];
  let idx = 0;
  for (let sec = 0; sec < 120; sec += 2) {
    if (sec >= 50 && sec < 75) continue; // silent interlude
    sylList.push(makeSyllable(`s_${idx++}`, sec, sec + 1.4, idx % 2 === 0 ? 'a' : 'i', idx % 7));
  }
  const syllables: Record<string, Syllable> = {};
  for (const s of sylList) syllables[s.id] = s;
  return {
    id: 'clip_long_test',
    kind: 'phrase',
    voice_id: 'voice_1',
    start_smp: 0,
    end_smp: 120 * SAMPLE_RATE_HZ,
    syllable_order: sylList.map((s) => s.id),
    syllables,
  };
}

function createFakeStore(
  synthFn: (opts: { startSmp?: number; endSmp?: number }) => AudioBuffer,
): { store: WorkbenchStore; synthMock: ReturnType<typeof vi.fn> } {
  const synthMock = vi.fn(async (opts: { startSmp?: number; endSmp?: number }) => synthFn(opts));
  const store = {
    project: {
      value: {
        voices: {
          voice_1: { speaker: 'JD2', f0_ref_hz: 220 },
        },
      },
    },
    synthesizeRange: synthMock,
    synthesisInfo: vi.fn(() => undefined),
    markStreamPlayed: vi.fn(),
    stopStreamPlayback: vi.fn(),
  } as unknown as WorkbenchStore;
  return { store, synthMock };
}

describe('arranger long-song synthesis optimization & range windowing', () => {
  beforeEach(() => {
    clearArrangementWindowCache();
    vi.stubGlobal('AudioBuffer', MockAudioBuffer);
  });

  afterEach(() => {
    clearArrangementWindowCache();
    vi.unstubAllGlobals();
  });

  it('partitions a long clip with a short opening window and arbitrary range slicing', () => {
    const clip = makeLongClip();

    // Full clip with short opening window (8s) + 20s subsequent windows
    const fullWindows = arrangementAudioWindows(clip, clip.start_smp, clip.end_smp, {
      firstWindowSeconds: 8,
      maxWindowSeconds: 20,
    });
    expect(fullWindows.length).toBeGreaterThanOrEqual(6);
    expect(fullWindows[0].startSmp).toBe(0);
    expect(fullWindows[0].endSmp).toBeLessThanOrEqual(8 * SAMPLE_RATE_HZ);
    expect(fullWindows.at(-1)?.endSmp).toBe(clip.end_smp);

    // Adjacent windows cover the entire range continuously with 80ms overlap on internal seams
    const overlapSmp = msToSamples(80);
    for (let i = 1; i < fullWindows.length; i++) {
      expect(fullWindows[i].coreStartSmp).toBe(fullWindows[i - 1].coreEndSmp);
      expect(fullWindows[i - 1].endSmp - fullWindows[i].startSmp).toBe(2 * overlapSmp);
    }

    // Short selection slice [24s, 31s) produces a single compact window instead of rendering 0..120s
    const rangeStart = 24 * SAMPLE_RATE_HZ;
    const rangeEnd = 31 * SAMPLE_RATE_HZ;
    const rangeWindows = arrangementAudioWindows(clip, rangeStart, rangeEnd, {
      firstWindowSeconds: 8,
      maxWindowSeconds: 20,
    });
    expect(rangeWindows).toHaveLength(1);
    expect(rangeWindows[0]).toEqual({
      startSmp: rangeStart,
      endSmp: rangeEnd,
      coreStartSmp: rangeStart,
      coreEndSmp: rangeEnd,
    });
  });

  it('invalidates only the edited window key when one syllable changes', () => {
    const clip = makeLongClip();
    const windows = arrangementAudioWindows(clip, clip.start_smp, clip.end_smp, {
      firstWindowSeconds: 8,
      maxWindowSeconds: 20,
    });
    const meta = {
      mode: 'neural',
      audioGain: 'peak',
      speaker: 'JD2',
      speakerProfile: 'default-female',
      ipaPoseSource: 'model',
      f0RefHz: 220,
    };
    const keysBefore = windows.map((w) => computeArrangementWindowKey(clip, w, meta));

    // Edit one syllable deep in window 2 (~30s)
    const targetId = clip.syllable_order.find((id) => {
      const s = clip.syllables[id];
      return s.start_smp >= 30 * SAMPLE_RATE_HZ && s.end_smp <= 35 * SAMPLE_RATE_HZ;
    })!;
    expect(targetId).toBeTruthy();
    clip.syllables[targetId].targets[0].candidates.score!.b_end_st += 2;

    const keysAfter = windows.map((w) => computeArrangementWindowKey(clip, w, meta));
    const changedIndices = keysAfter
      .map((k, idx) => (k !== keysBefore[idx] ? idx : -1))
      .filter((idx) => idx >= 0);
    expect(changedIndices.length).toBe(1);
    expect(keysAfter[0]).toBe(keysBefore[0]);
    expect(keysAfter.at(-1)).toBe(keysBefore.at(-1));

    // Changing speaker profile invalidates every window key
    const keysOtherSpk = windows.map((w) => computeArrangementWindowKey(clip, w, { ...meta, speakerProfile: 'default-male' }));
    expect(keysOtherSpk.every((k, i) => k !== keysAfter[i])).toBe(true);
  });

  it('applies complementary raised-cosine tapers that sum to exact unity across overlaps', () => {
    const overlap = msToSamples(160);
    const a = new Float32Array(12000).fill(1);
    const b = new Float32Array(12000).fill(1);
    applyRaisedCosineTaper(a, 0, overlap);
    applyRaisedCosineTaper(b, overlap, 0);

    for (let i = 0; i < overlap; i++) {
      const sum = a[a.length - overlap + i] + b[i];
      expect(sum).toBeCloseTo(1, 5);
    }

    // AudioBuffer helper preserves non-overlap body and tapers boundaries
    const src = new MockAudioBuffer({ numberOfChannels: 1, sampleRate: SAMPLE_RATE_HZ, length: 24000 }) as unknown as AudioBuffer;
    src.getChannelData(0).fill(0.5);
    const shaped = shapeStreamWindowBuffer(src, overlap, overlap);
    expect(shaped.getChannelData(0)[0]).toBeLessThan(0.01);
    expect(shaped.getChannelData(0)[12000]).toBeCloseTo(0.5, 5);
    expect(shaped.getChannelData(0)[23999]).toBeLessThan(0.01);
  });

  it('detects silent interlude windows and skips engine calls while caching voiced windows', async () => {
    const clip = makeLongClip();
    // Silent interlude slice [52s, 72s) has zero voice content
    expect(windowHasVoiceContent(clip, { startSmp: 52 * SAMPLE_RATE_HZ, endSmp: 72 * SAMPLE_RATE_HZ })).toBe(false);
    expect(windowHasVoiceContent(clip, { startSmp: 0, endSmp: 8 * SAMPLE_RATE_HZ })).toBe(true);

    const { store, synthMock } = createFakeStore(({ startSmp = 0, endSmp = 0 }) => {
      const buf = new MockAudioBuffer({
        numberOfChannels: 1,
        sampleRate: SAMPLE_RATE_HZ,
        length: endSmp - startSmp,
      });
      buf.getChannelData(0).fill(0.25);
      return buf as unknown as AudioBuffer;
    });

    // 1. Synthesize a selection covering a silent interlude + voiced tail [52s, 84s)
    const delivered: Array<{ idx: number; fromCache: boolean; startSmp: number; endSmp: number }> = [];
    const res1 = await synthesizeArrangement(
      store,
      clip,
      {
        mode: 'neural',
        audioGain: 'peak',
        startSmp: 52 * SAMPLE_RATE_HZ,
        endSmp: 84 * SAMPLE_RATE_HZ,
        returnControlTrack: false,
      },
      () => true,
      {
        firstWindowSeconds: 8,
        maxWindowSeconds: 12,
        onWindowReady: (win) => {
          delivered.push({ idx: win.windowIndex, fromCache: win.fromCache, startSmp: win.startSmp, endSmp: win.endSmp });
        },
      },
    );
    expect(res1?.audio.length).toBe(32 * SAMPLE_RATE_HZ);
    expect(delivered.length).toBeGreaterThanOrEqual(3);
    // Window 0 (52s..60s) and Window 1 (60s..72s) are pure silence -> skipped engine calls!
    const silentWindows = delivered.filter((w) => w.endSmp <= 74 * SAMPLE_RATE_HZ);
    expect(silentWindows.length).toBeGreaterThanOrEqual(2);
    expect(silentWindows.every((w) => w.fromCache)).toBe(true);
    const callsAfterFirst = synthMock.mock.calls.length;
    expect(callsAfterFirst).toBeLessThan(delivered.length);
    expect(callsAfterFirst).toBeGreaterThanOrEqual(1);

    // 2. Replaying the exact same range hits 100% cache (0 new engine calls)
    const delivered2: boolean[] = [];
    const res2 = await synthesizeArrangement(
      store,
      clip,
      {
        mode: 'neural',
        audioGain: 'peak',
        startSmp: 52 * SAMPLE_RATE_HZ,
        endSmp: 84 * SAMPLE_RATE_HZ,
        returnControlTrack: false,
      },
      () => true,
      {
        firstWindowSeconds: 8,
        maxWindowSeconds: 12,
        onWindowReady: (win) => { delivered2.push(win.fromCache); },
      },
    );
    expect(res2?.audio.length).toBe(32 * SAMPLE_RATE_HZ);
    expect(synthMock.mock.calls.length).toBe(callsAfterFirst);
    expect(delivered2.every(Boolean)).toBe(true);

    // 3. Editing one voiced syllable inside [76s, 84s) re-renders ONLY the affected window
    const editedId = clip.syllable_order.find((id) => clip.syllables[id].start_smp >= 78 * SAMPLE_RATE_HZ)!;
    clip.syllables[editedId].segments[0].ipa = 'u';
    await synthesizeArrangement(
      store,
      clip,
      {
        mode: 'neural',
        audioGain: 'peak',
        startSmp: 52 * SAMPLE_RATE_HZ,
        endSmp: 84 * SAMPLE_RATE_HZ,
        returnControlTrack: false,
      },
      () => true,
      { firstWindowSeconds: 8, maxWindowSeconds: 12 },
    );
    expect(synthMock.mock.calls.length).toBe(callsAfterFirst + 1);
  });

  it('forwards live sub-window stream chunks via onChunkReady with exact window and intra-window overlaps', async () => {
    const clip = makeLongClip();
    const overlapLeft = 480;
    const synthMock = vi.fn(async (opts: {
      startSmp?: number;
      endSmp?: number;
      onStreamChunk?: (chunk: {
        samples: Float32Array<ArrayBuffer>;
        sampleRate: number;
        startSample: number;
        overlapLeftSamples: number;
      }) => void;
    }) => {
      const start = opts.startSmp ?? 0;
      const end = opts.endSmp ?? 0;
      const total = end - start;
      const mid = Math.floor(total / 2);
      // Emit two sub-chunks inside each synthesized window
      if (opts.onStreamChunk && total > 2 * overlapLeft) {
        opts.onStreamChunk({
          samples: new Float32Array(mid).fill(0.2),
          sampleRate: SAMPLE_RATE_HZ,
          startSample: 0,
          overlapLeftSamples: 0,
        });
        opts.onStreamChunk({
          samples: new Float32Array(total - (mid - overlapLeft)).fill(0.3),
          sampleRate: SAMPLE_RATE_HZ,
          startSample: mid - overlapLeft,
          overlapLeftSamples: overlapLeft,
        });
      }
      const full = new MockAudioBuffer({ numberOfChannels: 1, sampleRate: SAMPLE_RATE_HZ, length: total });
      full.getChannelData(0).fill(0.25);
      return full as unknown as AudioBuffer;
    });
    const store = {
      project: { value: { voices: { voice_1: { speaker: 'JD2', f0_ref_hz: 220 } } } },
      synthesizeRange: synthMock,
      synthesisInfo: vi.fn(() => undefined),
      markStreamPlayed: vi.fn(),
      stopStreamPlayback: vi.fn(),
    } as unknown as WorkbenchStore;

    const chunks: Array<{
      windowIndex: number;
      chunkIndex: number;
      startSmp: number;
      endSmp: number;
      overlapInSmp: number;
      fromCache: boolean;
    }> = [];
    const expectedWindows = arrangementAudioWindows(clip, 0, 14 * SAMPLE_RATE_HZ, {
      firstWindowSeconds: 4,
      maxWindowSeconds: 12,
    });
    expect(expectedWindows).toHaveLength(2);
    const res = await synthesizeArrangement(
      store,
      clip,
      {
        mode: 'neural',
        audioGain: 'peak',
        startSmp: 0,
        endSmp: 14 * SAMPLE_RATE_HZ,
        returnControlTrack: false,
      },
      () => true,
      {
        firstWindowSeconds: 4,
        maxWindowSeconds: 12,
        onChunkReady: (c) => {
          chunks.push({
            windowIndex: c.windowIndex,
            chunkIndex: c.chunkIndex,
            startSmp: c.startSmp,
            endSmp: c.endSmp,
            overlapInSmp: c.overlapInSmp,
            fromCache: c.fromCache,
          });
        },
      },
    );
    expect(res?.audio.length).toBe(14 * SAMPLE_RATE_HZ);
    // 2 windows × 2 sub-chunks = 4 live streamed chunks
    expect(chunks.length).toBe(4);
    // Window 0 chunk 0 has 0 overlap, chunk 1 has intra-window 480-sample overlap
    expect(chunks[0]).toMatchObject({ windowIndex: 0, chunkIndex: 0, startSmp: 0, overlapInSmp: 0, fromCache: false });
    expect(chunks[1]).toMatchObject({ windowIndex: 0, chunkIndex: 1, overlapInSmp: overlapLeft, fromCache: false });
    // Window 1 chunk 0 carries the 160ms (2*80ms) window-seam overlap, chunk 1 carries intra-window 480-sample overlap
    expect(chunks[2]).toMatchObject({ windowIndex: 1, chunkIndex: 0, overlapInSmp: 2 * msToSamples(80), fromCache: false });
    expect(chunks[3]).toMatchObject({ windowIndex: 1, chunkIndex: 1, overlapInSmp: overlapLeft, fromCache: false });

    // Second run on the same range hits cache: emits 1 chunk per window with 0 engine calls
    const cachedChunks: Array<{ windowIndex: number; fromCache: boolean; overlapInSmp: number }> = [];
    const callsBefore = synthMock.mock.calls.length;
    await synthesizeArrangement(
      store,
      clip,
      {
        mode: 'neural',
        audioGain: 'peak',
        startSmp: 0,
        endSmp: 14 * SAMPLE_RATE_HZ,
        returnControlTrack: false,
      },
      () => true,
      {
        firstWindowSeconds: 4,
        maxWindowSeconds: 12,
        onChunkReady: (c) => {
          cachedChunks.push({ windowIndex: c.windowIndex, fromCache: c.fromCache, overlapInSmp: c.overlapInSmp });
        },
      },
    );
    expect(synthMock.mock.calls.length).toBe(callsBefore);
    expect(cachedChunks).toEqual([
      { windowIndex: 0, fromCache: true, overlapInSmp: 0 },
      { windowIndex: 1, fromCache: true, overlapInSmp: 2 * msToSamples(80) },
    ]);
  });

  it('includes returnControlTrack and localModelsRevision in window cache keys', () => {
    const clip = makeLongClip();
    const win = { startSmp: 0, endSmp: 4 * SAMPLE_RATE_HZ };
    const kBase = computeArrangementWindowKey(clip, win, {
      mode: 'neural',
      audioGain: 'peak',
      speaker: 'JD2',
      returnControlTrack: false,
      localModelsRevision: 1,
    });
    const kWithCtrl = computeArrangementWindowKey(clip, win, {
      mode: 'neural',
      audioGain: 'peak',
      speaker: 'JD2',
      returnControlTrack: true,
      localModelsRevision: 1,
    });
    const kWithNewRev = computeArrangementWindowKey(clip, win, {
      mode: 'neural',
      audioGain: 'peak',
      speaker: 'JD2',
      returnControlTrack: false,
      localModelsRevision: 2,
    });
    expect(kWithCtrl).not.toBe(kBase);
    expect(kWithNewRev).not.toBe(kBase);
  });
});
