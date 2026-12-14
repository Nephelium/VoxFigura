import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, ref } from 'vue';
import { defaultM27Adapter } from '@vocalcut/model-adapters';
import { EXPLORE_CASES } from '@/components/explore/cases';
import { useExploreAudio, type SourceSoundState } from '@/components/explore/use-explore-audio';
import * as cardSession from '@/components/phonetic-card/session';
import { voiceRenderMode } from '@/data/voice-renderer';
import {
  DEFAULT_TRACT_EXTRAS,
  cloneTractExtras,
  useWorkbenchStore,
  type GlottisM27Params,
  type TractParamName,
} from '@/stores/workbench';

class FakeAudioContext {
  sampleRate = 48000;
  currentTime = 0;
  state: AudioContextState = 'running';
  destination = {};

  async resume(): Promise<void> {}
  async close(): Promise<void> {
    this.state = 'closed';
  }
  async decodeAudioData(): Promise<AudioBuffer> {
    return {
      sampleRate: 48000,
      length: 4800,
      duration: 0.1,
      numberOfChannels: 1,
      getChannelData: () => new Float32Array(4800),
      copyToChannel: () => {},
      copyFromChannel: () => {},
    } as unknown as AudioBuffer;
  }
  createBufferSource() {
    const node = {
      buffer: null as AudioBuffer | null,
      loop: false,
      onended: null as null | (() => void),
      connect() {
        return node;
      },
      disconnect() {},
      start() {
        queueMicrotask(() => node.onended?.());
      },
      stop() {},
    };
    return node;
  }
  createGain() {
    const param = {
      value: 1,
      setValueAtTime() {},
      cancelScheduledValues() {},
      setValueCurveAtTime() {},
      linearRampToValueAtTime() {},
      setTargetAtTime() {},
    };
    const gain = {
      gain: param,
      connect(target: unknown) {
        return target;
      },
      disconnect() {},
    };
    return gain;
  }
  createBiquadFilter() {
    return {
      type: 'highpass',
      frequency: { value: 0 },
      Q: { value: 1 },
      gain: { value: 0 },
      connect(target: unknown) {
        return target;
      },
      disconnect() {},
    };
  }
  createWaveShaper() {
    const shaper = {
      curve: null as Float32Array | null,
      oversample: 'none',
      connect(target: unknown) {
        return target;
      },
      disconnect() {},
    };
    return shaper;
  }
  createDynamicsCompressor() {
    return {
      threshold: { value: 0 },
      knee: { value: 0 },
      ratio: { value: 1 },
      attack: { value: 0 },
      release: { value: 0 },
      connect(target: unknown) {
        return target;
      },
      disconnect() {},
    };
  }
}

function makePoseRecord(idx = 0): Record<TractParamName, number> {
  const ep = EXPLORE_CASES[idx].poseA;
  return {
    HX: ep.HX ?? 0.5, HY: ep.HY ?? -5.0, JX: ep.JX ?? -0.1, JA: ep.JA ?? -4.2,
    LP: ep.LP ?? 0.1, LD: ep.LD ?? 0.9, VS: ep.VS ?? 0.5, VO: ep.VO ?? -0.06,
    TCX: ep.TCX ?? 0.4, TCY: ep.TCY ?? -1.8, TTX: ep.TTX ?? 3.6, TTY: ep.TTY ?? -1.1,
    TBX: ep.TBX ?? 1.8, TBY: ep.TBY ?? -0.7, TRX: ep.TRX ?? -2.0, TRY: ep.TRY ?? -3.0,
    TS1: ep.TS1 ?? 0.2, TS2: ep.TS2 ?? 0.1, TS3: ep.TS3 ?? 0.14,
  };
}

function createHoldSpy() {
  return vi.spyOn(defaultM27Adapter, 'holdPreview');
}

describe('ExploreCompareStage default prewarm audio vs static [ə] regression', () => {
  const fetchUrls: string[] = [];
  let prevVoiceRender: 'neural' | 'physical';
  let holdSpy: ReturnType<typeof createHoldSpy>;

  beforeEach(() => {
    fetchUrls.length = 0;
    prevVoiceRender = voiceRenderMode.value;
    voiceRenderMode.value = 'neural';
    cardSession.exploreMode.value = 'compare';

    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('AudioBuffer', class FakeAudioBuffer {
      sampleRate: number;
      length: number;
      numberOfChannels: number;
      duration: number;
      private ch: Float32Array[];
      constructor(opts: { length: number; sampleRate: number; numberOfChannels: number }) {
        this.length = opts.length;
        this.sampleRate = opts.sampleRate;
        this.numberOfChannels = opts.numberOfChannels;
        this.duration = opts.length / opts.sampleRate;
        this.ch = Array.from({ length: opts.numberOfChannels }, () => new Float32Array(opts.length));
      }
      getChannelData(i: number) {
        return this.ch[i];
      }
      copyToChannel(src: Float32Array, i: number) {
        this.ch[i].set(src);
      }
    });
    vi.stubGlobal('window', {
      location: { search: '', pathname: '/', origin: 'http://localhost:5173', href: 'http://localhost:5173/' },
      screen: { width: 2560, height: 1600, availWidth: 2560, availHeight: 1600 },
      devicePixelRatio: 1,
      innerWidth: 2560,
      innerHeight: 1600,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    });
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL) => {
      const u = String(url);
      fetchUrls.push(u);
      if (u.endsWith('.json')) {
        return new Response(
          JSON.stringify({
            speaker: 'JD2',
            title: 'mock',
            geometry_frames: [
              {
                t_s: 0,
                params: new Array(19).fill(0),
                contours: {},
                tube_areas: [],
                tube_lengths: [],
                oral_min_area_cm2: 0.5,
                nasal_area_cm2: 0,
                resonances_hz: [],
                frequency_hz: [],
                transfer_db: [],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(new Uint8Array([0, 1, 2, 3]), { status: 200 });
    }));

    holdSpy = vi.spyOn(defaultM27Adapter, 'holdPreview').mockResolvedValue({
      ok: true,
      value: {
        wav_base64: btoa('RIFFmock'),
        model_ms: 12,
        device: 'cpu',
      },
    } as never);
  });

  afterEach(() => {
    voiceRenderMode.value = prevVoiceRender;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function setupHarness() {
    const wb = useWorkbenchStore();
    wb.engineStatus.value = 'python-vtl';
    const poseEditedA = ref(false);
    const poseEditedB = ref(false);
    const morphPct = ref(0);
    const sourceSound = ref<SourceSoundState | null>(null);
    const contrastIpa = ref('');
    const overlayListenSide = ref<'A' | 'B'>('A');
    const poseA = ref(makePoseRecord(0));
    const poseB = ref(makePoseRecord(0));
    const extrasA = ref(cloneTractExtras(DEFAULT_TRACT_EXTRAS));
    const extrasB = ref(cloneTractExtras(DEFAULT_TRACT_EXTRAS));

    const audio = useExploreAudio({
      wb,
      activeCase: computed(() => EXPLORE_CASES[0]),
      showPhonationDemo: computed(() => false),
      referenceSamples: computed(() => ({ a: 'suan_mandarin', b: 'swan_english' })),
      sourceSound,
      contrastIpa,
      morphPct,
      poseEditedA,
      poseEditedB,
      sourceDurationScale: ref(1),
      overlayListenSide,
      poseA,
      poseB,
      extrasA,
      extrasB,
      applyMorph: (pct) => {
        morphPct.value = pct;
      },
      syncCompareStatesToStore: async () => {},
      extractGlottisFromExplorePose: (): GlottisM27Params => ({
        f0_hz: 160,
        pr_pa: 800,
        xb_cm: 0.04,
        xt_cm: 0.04,
        ca_cm2: 0.018,
        lag_rad: 1.2,
        ra: 0.6,
        ps: 0.05,
        fl: 0,
        shim: 0,
      }),
    });

    return { audio, poseEditedA, poseEditedB, morphPct, overlayListenSide };
  }

  it('plays bundled suan_mandarin / swan_english prewarm MP3 instead of static holdPreview after refresh', async () => {
    const { audio } = setupHarness();

    const okA = await audio.auditionSide('A');
    expect(okA).toBe(true);
    expect(fetchUrls.some((u) => u.endsWith('/prewarm/suan_mandarin.mp3'))).toBe(true);
    expect(holdSpy).not.toHaveBeenCalled();

    const okB = await audio.auditionSide('B');
    expect(okB).toBe(true);
    expect(fetchUrls.some((u) => u.endsWith('/prewarm/swan_english.mp3'))).toBe(true);
    expect(holdSpy).not.toHaveBeenCalled();
    audio.dispose();
  });

  it('plays built-in suan_mandarin via auditionCurrent (Space/P) at morphPct 0 without falling back to static [ə]', async () => {
    const { audio } = setupHarness();

    await audio.auditionCurrent('once');
    expect(fetchUrls.some((u) => u.endsWith('/prewarm/suan_mandarin.mp3'))).toBe(true);
    expect(audio.voiceReadout.value).toContain('内置示范');
    expect(holdSpy).not.toHaveBeenCalled();
    audio.dispose();
  });

  it('chains A then B via auditionSequentialAb using bundled prewarm audio', async () => {
    const { audio } = setupHarness();

    await audio.auditionSequentialAb();
    expect(fetchUrls.some((u) => u.endsWith('/prewarm/suan_mandarin.mp3'))).toBe(true);
    expect(fetchUrls.some((u) => u.endsWith('/prewarm/swan_english.mp3'))).toBe(true);
    expect(holdSpy).not.toHaveBeenCalled();
    audio.dispose();
  });

  it('switches to live holdPreview synthesis once user drags poseA', async () => {
    const { audio, poseEditedA } = setupHarness();
    poseEditedA.value = true;

    const ok = await audio.auditionSide('A');
    expect(ok).toBe(true);
    expect(holdSpy).toHaveBeenCalledTimes(1);
    expect(fetchUrls.some((u) => u.endsWith('/prewarm/suan_mandarin.mp3'))).toBe(false);
    audio.dispose();
  });
});
