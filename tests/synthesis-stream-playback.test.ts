import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultVtlTransport } from '@vocalcut/model-adapters';
import { buildQuickIpaClip } from '@/components/research/quick-ipa';
import { createStreamPlaybackChain, useWorkbenchStore } from '@/stores/workbench';

const RATE = 48_000;
const WINDOW = 9_600;
const pcm = Buffer.from(new Int16Array(WINDOW).fill(1600).buffer).toString('base64');
let clock = 10;
const nodes: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; buffer?: { length: number } }[] = [];

class TestAudioContext {
  state = 'running';
  destination = {};
  get currentTime() { return clock; }
  createBuffer(_channels: number, length: number, sampleRate: number) {
    return { length, sampleRate, duration: length / sampleRate, copyToChannel: vi.fn() };
  }
  createBufferSource() {
    const node = { start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), playbackRate: { value: 1 } };
    nodes.push(node);
    return node;
  }
  createGain() {
    return { connect: vi.fn(), disconnect: vi.fn(), gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() } };
  }
}

function stream() {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: value => { controller = value; } });
  const emit = (event: object) => controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
  return {
    response: new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } }),
    meta: (length: number) => emit({ type: 'meta', sample_rate_hz: RATE, total_samples: length }),
    chunk: (start: number, overlap = 0) => emit({ type: 'chunk', start_sample: start, overlap_left_samples: overlap, pcm_i16_b64: pcm }),
    done: () => { emit({ type: 'done' }); controller.close(); },
  };
}

describe('workspace synthesis streaming', () => {
  const store = useWorkbenchStore();
  const phrase = buildQuickIpaClip({ symbol: 't', nameZh: 't', category: 'consonant' }, 'JD2', store.activeVoiceId.value);
  const options = {
    mode: 'neural' as const, audioGain: 'original' as const, annotation: true, cacheWaveform: false,
    phrase, streamPlay: { playheadStartSmp: phrase.start_smp },
  };

  beforeEach(() => {
    nodes.length = 0;
    clock = 10;
    store.engineStatus.value = 'python-vtl';
    vi.stubGlobal('window', { AudioContext: TestAudioContext, setTimeout, clearTimeout });
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
  });
  afterEach(() => {
    store.stopPlayback();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('keeps late sentence windows in sample order and marks complete playback once', async () => {
    const request = vi.spyOn(defaultVtlTransport, 'requestSynthesizeStream');
    const chain = createStreamPlaybackChain(3 * WINDOW);
    for (const [index, time] of [10, 10.4, 10.41].entries()) {
      clock = time;
      chain.windowOffsetSmp = index * WINDOW;
      chain.finalWindow = index === 2;
      const events = stream();
      events.meta(WINDOW);
      events.chunk(0);
      events.done();
      request.mockResolvedValueOnce(events.response);
      const startSmp = phrase.start_smp + index * WINDOW;
      expect(await store.synthesizeRange({ ...options, streamChain: chain, startSmp, endSmp: startSmp + WINDOW })).not.toBeNull();
    }
    expect(nodes).toHaveLength(3);
    [10.025, 10.405, 10.605].forEach((when, index) => expect(nodes[index].start.mock.calls[0][0]).toBeCloseTo(when));
    const combined = {} as AudioBuffer;
    store.markStreamPlayed(combined, chain);
    expect(store.consumeStreamPlayed(combined)).toBe(true);
    expect(store.consumeStreamPlayed(combined)).toBe(false);
  });

  it('stops playback on a malformed stream and keeps partial PCM out of the cache', async () => {
    const events = stream();
    events.meta(2 * WINDOW);
    events.chunk(0);
    events.chunk(WINDOW + 1);
    events.done();
    vi.spyOn(defaultVtlTransport, 'requestSynthesizeStream').mockResolvedValueOnce(events.response);
    const chain = createStreamPlaybackChain(2 * WINDOW, true);
    const buffer = await store.synthesizeRange({
      ...options, streamChain: chain, startSmp: phrase.start_smp, endSmp: phrase.start_smp + 2 * WINDOW,
    });
    expect(buffer).toBeNull();
    expect(nodes).toHaveLength(1);
    expect(nodes[0].stop).toHaveBeenCalledOnce();
    expect(store.isPlaying.value).toBe(false);
  });

  it('does not replay an overlap after the preceding chunk has already ended', async () => {
    const overlap = 480;
    const length = 2 * WINDOW - overlap;
    const events = stream();
    events.meta(length);
    events.chunk(0);
    vi.spyOn(defaultVtlTransport, 'requestSynthesizeStream').mockResolvedValueOnce(events.response);
    const rendering = store.synthesizeRange({
      ...options, streamChain: createStreamPlaybackChain(length, true),
      startSmp: phrase.start_smp, endSmp: phrase.start_smp + length,
    });
    await vi.waitFor(() => expect(nodes).toHaveLength(1));
    clock = 10.4;
    events.chunk(WINDOW - overlap, overlap);
    events.done();
    expect((await rendering)?.length).toBe(length);
    expect(nodes[1].buffer?.length).toBe(WINDOW - overlap);
    expect(nodes[1].start.mock.calls[0][0]).toBeCloseTo(10.405);
  });

  it('keeps later blocks silent after stop and allows replay of the completed buffer', async () => {
    const events = stream();
    events.meta(2 * WINDOW);
    events.chunk(0);
    vi.spyOn(defaultVtlTransport, 'requestSynthesizeStream').mockResolvedValueOnce(events.response);
    const chain = createStreamPlaybackChain(2 * WINDOW, true);
    const rendering = store.synthesizeRange({
      ...options, streamChain: chain, startSmp: phrase.start_smp, endSmp: phrase.start_smp + 2 * WINDOW,
    });
    await vi.waitFor(() => expect(nodes).toHaveLength(1));
    store.stopPlayback();
    events.chunk(WINDOW);
    events.done();
    const buffer = await rendering;
    expect(buffer?.length).toBe(2 * WINDOW);
    expect(nodes).toHaveLength(1);
    expect(store.consumeStreamPlayed(buffer!)).toBe(false);
    await store.playAudioBuffer(buffer, { voiceAutoGain: false });
    expect(nodes).toHaveLength(2);
  });

  it('discards pending audio when the caller cancels after the first chunk', async () => {
    const events = stream();
    events.meta(2 * WINDOW);
    events.chunk(0);
    vi.spyOn(defaultVtlTransport, 'requestSynthesizeStream').mockResolvedValueOnce(events.response);
    const cancel = new AbortController();
    const rendering = store.synthesizeRange({
      ...options, signal: cancel.signal, streamChain: createStreamPlaybackChain(2 * WINDOW, true),
      startSmp: phrase.start_smp, endSmp: phrase.start_smp + 2 * WINDOW,
    });
    await vi.waitFor(() => expect(nodes).toHaveLength(1));
    cancel.abort();
    events.chunk(WINDOW);
    events.done();
    expect(await rendering).toBeNull();
    expect(nodes).toHaveLength(1);
    expect(nodes[0].stop).toHaveBeenCalledOnce();
  });

  it('delivers NDJSON chunks via onStreamChunk without auto-playing on store audio output', async () => {
    const overlap = 480;
    const length = 2 * WINDOW - overlap;
    const events = stream();
    events.meta(length);
    events.chunk(0);
    vi.spyOn(defaultVtlTransport, 'requestSynthesizeStream').mockResolvedValueOnce(events.response);

    const received: Array<{ startSample: number; length: number; overlapLeftSamples: number }> = [];
    const rendering = store.synthesizeRange({
      mode: 'neural',
      audioGain: 'original',
      annotation: true,
      cacheWaveform: false,
      phrase,
      startSmp: phrase.start_smp,
      endSmp: phrase.start_smp + length,
      onStreamChunk: (chunk) => {
        received.push({
          startSample: chunk.startSample,
          length: chunk.samples.length,
          overlapLeftSamples: chunk.overlapLeftSamples,
        });
      },
    });
    await vi.waitFor(() => expect(received).toHaveLength(1));
    expect(received[0]).toEqual({ startSample: 0, length: WINDOW, overlapLeftSamples: 0 });
    expect(nodes).toHaveLength(0);
    events.chunk(WINDOW - overlap, overlap);
    events.done();
    const buffer = await rendering;
    expect(buffer?.length).toBe(length);
    expect(received).toHaveLength(2);
    expect(received[1]).toEqual({ startSample: WINDOW - overlap, length: WINDOW, overlapLeftSamples: overlap });
    expect(nodes).toHaveLength(0);
  });
});
