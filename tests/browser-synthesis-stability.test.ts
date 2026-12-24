import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAMPLE_RATE_HZ, type Clip, type Syllable } from '@vocalcut/core';
import { synthesisWorkerCall } from '../src/data/browser-synthesis-worker';
import { voiceRenderLabels } from '../src/data/voice-renderer';
import { setLocale } from '../src/i18n';
import { useWorkbenchStore, type WorkbenchStore } from '../src/stores/workbench';
import {
  clearArrangementWindowCache,
  countUncachedArrangementWindows,
  synthesizeArrangement,
} from '../src/components/studio/arranger-audio';

class FakeWorker {
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onmessageerror: ((ev: MessageEvent) => void) | null = null;
  terminated = false;
  posted: unknown[] = [];

  postMessage(data: unknown) {
    this.posted.push(data);
  }

  terminate() {
    this.terminated = true;
  }

  emitReply(data: unknown) {
    this.onmessage?.({ data } as MessageEvent);
  }

  emitCrash() {
    this.onerror?.(new Event('error'));
  }
}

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

function makeClip(durationSec: number): Clip {
  const syls: Record<string, Syllable> = {};
  const order: string[] = [];
  for (let sec = 0; sec < durationSec; sec += 2) {
    const id = `s_${sec}`;
    const start_smp = sec * SAMPLE_RATE_HZ;
    const end_smp = Math.min(durationSec, sec + 1.5) * SAMPLE_RATE_HZ;
    syls[id] = {
      id,
      text: id,
      ipa: ['a'],
      nucleus_index: 0,
      start_smp,
      end_smp,
      anchor: { policy: 'nucleus_on_beat', lead_ms: 0, bias_ms: 0 },
      segments: [{ id: `${id}_0`, ipa: 'a', start_smp, end_smp, role: 'nucleus', elastic: true, voiced: true }],
      targets: [{
        id: `${id}_t`,
        span_id: id,
        start_smp,
        end_smp,
        voiced: true,
        candidates: { score: { m_st_per_s: 0, b_end_st: 0, lambda_per_s: 60, source: 'score' } },
      }],
      overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
    };
    order.push(id);
  }
  return {
    id: 'clip-multi-stability',
    kind: 'phrase',
    voice_id: 'v1',
    start_smp: 0,
    end_smp: durationSec * SAMPLE_RATE_HZ,
    syllable_order: order,
    syllables: syls,
  };
}

describe('browser synthesis worker keepAlive & cancellation', () => {
  it('posts { cancel } and keeps heavy Pyodide/ORT workers alive on abort or request error, recreating only on crash', async () => {
    const instances: FakeWorker[] = [];
    const call = synthesisWorkerCall<{ op: string }, string>(
      () => {
        const w = new FakeWorker();
        instances.push(w);
        return w as unknown as Worker;
      },
      'IPA2Tract-Lite',
      undefined,
      true,
      true,
    );

    const ac = new AbortController();
    const p1 = call({ op: 'run1' }, ac.signal);
    expect(instances).toHaveLength(1);
    const w1 = instances[0];
    expect(w1.posted).toEqual([{ id: 1, op: 'run1' }]);

    // Aborting must cancel queued work WITHOUT terminating the heavy runtime worker
    ac.abort();
    await expect(p1).rejects.toThrow();
    expect(w1.terminated).toBe(false);
    expect(w1.posted).toEqual([{ id: 1, op: 'run1' }, { cancel: 1 }]);

    // Domain-level error reply must also keep the worker alive for subsequent calls
    const p2 = call({ op: 'run2' });
    w1.emitReply({ id: 2, error: 'bad input' });
    await expect(p2).rejects.toThrow('bad input');
    expect(w1.terminated).toBe(false);

    // Next normal call reuses the exact same warm worker instance
    const p3 = call({ op: 'run3' });
    expect(instances).toHaveLength(1);
    w1.emitReply({ id: 3, result: 'ok' });
    await expect(p3).resolves.toBe('ok');

    // True worker crash terminates and transparently spins up a fresh worker on next call
    const p4 = call({ op: 'run4' });
    w1.emitCrash();
    await expect(p4).rejects.toThrow('浏览器推理进程结束');
    expect(w1.terminated).toBe(true);

    const p5 = call({ op: 'run5' });
    expect(instances).toHaveLength(2);
    instances[1].emitReply({ id: 5, result: 'recovered' });
    await expect(p5).resolves.toBe('recovered');
  });
});

describe('trilingual voiceRenderLabels & toast deduplication', () => {
  afterEach(async () => {
    await setLocale('zh-CN');
  });

  it('localizes voiceRenderLabels across zh-CN, en, and ja with no mixed-language leak', async () => {
    expect(Object.keys(voiceRenderLabels)).toEqual(['neural', 'physical']);

    await setLocale('zh-CN');
    expect(voiceRenderLabels.neural).toBe('Tract2Vox-Lite 神经合成');
    expect(voiceRenderLabels.physical).toBe('VTL 2.4 物理合成');

    await setLocale('en');
    expect(voiceRenderLabels.neural).toBe('Tract2Vox-Lite Neural Synthesis');
    expect(voiceRenderLabels.physical).toBe('VTL 2.4 Physical Synthesis');
    expect(voiceRenderLabels.neural).not.toMatch(/[\u4E00-\u9FFF]/);

    await setLocale('ja');
    expect(voiceRenderLabels.neural).toBe('Tract2Vox-Lite ニューラル合成');
    expect(voiceRenderLabels.physical).toBe('VTL 2.4 物理声道合成');
  });

  it('deduplicates rapid identical concurrent toasts (e.g. 4 tracks hitting an offline engine)', () => {
    const store = useWorkbenchStore();
    store.toasts.value = [];
    const msg = 'Tract2Vox-Lite Neural Synthesis could not connect to local engine (8765).';
    store.pushToast(msg, 'warning', 5000);
    store.pushToast(msg, 'warning', 5000);
    store.pushToast(msg, 'warning', 5000);
    store.pushToast(msg, 'warning', 5000);
    expect(store.toasts.value.filter((t) => t.message === msg)).toHaveLength(1);
    store.toasts.value = [];
  });
});

describe('arranger uncached window counting and bounded window concurrency', () => {
  const originalAudioBuffer = globalThis.AudioBuffer;

  beforeEach(() => {
    clearArrangementWindowCache();
    vi.stubGlobal('AudioBuffer', MockAudioBuffer);
  });

  afterEach(() => {
    clearArrangementWindowCache();
    vi.stubGlobal('AudioBuffer', originalAudioBuffer);
  });

  it('counts uncached windows accurately and honors scheduleWindow concurrency cap across tracks', async () => {
    const clip = makeClip(24);
    let inFlight = 0;
    let peakInFlight = 0;
    const mockStore = {
      project: { value: { voices: { v1: { speaker: 'JD2', f0_ref_hz: 220 } } } },
      synthesizeRange: async (opts: { startSmp?: number; endSmp?: number }) => {
        inFlight++;
        peakInFlight = Math.max(peakInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 10));
        inFlight--;
        const len = Math.max(1, (opts.endSmp ?? clip.end_smp) - (opts.startSmp ?? clip.start_smp));
        return new MockAudioBuffer({ numberOfChannels: 1, sampleRate: SAMPLE_RATE_HZ, length: len }) as unknown as AudioBuffer;
      },
      synthesisInfo: () => undefined,
      stopStreamPlayback: () => {},
      markStreamPlayed: () => {},
    } as unknown as WorkbenchStore;

    const before = countUncachedArrangementWindows(mockStore, clip, { mode: 'neural' }, { maxWindowSeconds: 12 });
    expect(before.totalWindows).toBeGreaterThanOrEqual(2);
    expect(before.uncachedWindows).toBe(before.totalWindows);

    // Run 4 tracks through a 2-slot window limiter
    let active = 0;
    const waiters: Array<() => void> = [];
    const scheduleWindow = async <T>(task: () => Promise<T>): Promise<T> => {
      if (active >= 2) await new Promise<void>((resolve) => waiters.push(resolve));
      active++;
      try {
        return await task();
      } finally {
        active--;
        waiters.shift()?.();
      }
    };

    const clips = [makeClip(24), makeClip(24), makeClip(24), makeClip(24)].map((c, idx) => ({ ...c, id: `clip_${idx}` }));
    const results = await Promise.all(
      clips.map((c, idx) =>
        synthesizeArrangement(
          mockStore,
          c,
          { mode: 'neural', speakerProfile: `p_${idx}` },
          () => true,
          { firstWindowSeconds: 4, maxWindowSeconds: 12, scheduleWindow },
        ),
      ),
    );
    expect(results.every((r) => Boolean(r?.audio))).toBe(true);
    expect(peakInFlight).toBeLessThanOrEqual(2);

    // Re-checking clip 0 with same window options now reports 0 uncached windows
    const after = countUncachedArrangementWindows(
      mockStore,
      clips[0],
      { mode: 'neural', speakerProfile: 'p_0' },
      { firstWindowSeconds: 4, maxWindowSeconds: 12 },
    );
    expect(after.uncachedWindows).toBe(0);
  });
});
