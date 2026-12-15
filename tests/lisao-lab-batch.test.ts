import { describe, expect, it } from 'vitest';
import {
  CustomBatchSynthEngine,
  LAB_REQUIRED_PRELOAD_ASSETS,
  computeCpuWorkerPlan,
  type BatchProgress,
  type SynthesizedCustomItem,
  type WorkerLike,
} from '@/lisao-lab/batch-synth-engine';
import { encodeMonoWavBuffer } from '@/lisao-lab/lab-assets';
import { parseCustomSentence, type CustomVarietyMatch } from '@/lisao-lab/lexicon-hub';
import type { LabPlannerVtlRequest, LabPlannerVtlResponse } from '@/lisao-lab/lab-planner-vtl.worker';
import type { LabVocoderRequest, LabVocoderResponse } from '@/lisao-lab/lab-vocoder.worker';
import type { PackedStageFrame } from '@/lisao-lab/tract-frame-packer';
import { M33_WIDTH } from '@/data/browser-m33';

function makeVariety(index: number, opts?: { natural?: boolean }): CustomVarietyMatch {
  const natural = Boolean(opts?.natural);
  return {
    id: `var_${index}`,
    source: 'builtin',
    kind: natural ? 'historical' : 'dialect',
    title: natural ? `上古音 ${index}` : `测试方言 ${index}`,
    seal: '测试',
    subtitle: natural ? '上古拟音' : '现代方言',
    category: natural ? '历史音系' : '方言 · 官话',
    partition: '测试片',
    subPartition: '',
    province: '广东',
    regionTag: '测试片 · 广东',
    isIsland: false,
    isNaturalIntonation: natural,
    toneNote: '',
    footnoteText: '',
    wordCount: 3000,
    previewIpa: 'tɕʰi˧˥ ɕiou˥˥',
    syllables: [
      {
        char: '其',
        displayIpa: natural ? 'ɡɯ' : 'tɕʰi˧˥',
        rawIpa: natural ? 'ɡɯ' : 'tɕʰi˧˥',
        synthIpa: natural ? 'ɡɯ' : 'tɕʰi˧˥',
        toneLevels: natural ? '' : '35',
        retroflexFixed: false,
        candidates: [{ ipa: natural ? 'ɡɯ' : 'tɕʰi˧˥', raw: natural ? 'ɡɯ' : 'tɕʰi˧˥', toneLevels: natural ? '' : '35' }],
      },
      {
        char: '修',
        displayIpa: natural ? 'sliws' : 'ɕiou˥˥',
        rawIpa: natural ? 'sliws' : 'ɕiou˥˥',
        synthIpa: natural ? 'sliws' : 'ɕiou˥˥',
        toneLevels: natural ? '' : '55',
        retroflexFixed: false,
        candidates: [{ ipa: natural ? 'sliws' : 'ɕiou˥˥', raw: natural ? 'sliws' : 'ɕiou˥˥', toneLevels: natural ? '' : '55' }],
      },
    ],
    sortOrder: index,
  };
}

function makeDummyStageFrame(t: number): PackedStageFrame {
  return {
    t,
    nas: 0,
    ja: -3.2,
    jx: -0.1,
    ulp: [[3.5, 0.2]],
    llp: [[3.5, -0.5]],
    lc5: [[3.5, -0.5]],
    air: 'M0,0L1,1Z',
    or: 'M0,0L1,1Z',
    nc: -0.85,
    lw2: 'M0,0L1,1',
    to: 'M0,0L1,1Z',
    ts: 'M0,0L1,1',
    tf: 'M0,0L1,1',
    tr: 'M0,0L1,1',
    ltm: 'M0,0L1,1Z',
    lt: 'M0,0L1,1Z',
    ulr: 'M0,0L1,1',
    llr: 'M0,0L1,1',
    vf: 'M0,0L1,1Z',
    ve: 'M0,0L1,1',
    vr: 0.4,
    ep: 'M0,0L1,1Z',
  };
}

interface MockWorkerHarness {
  readonly worker: WorkerLike;
  terminated: boolean;
  readonly received: unknown[];
}

function createMockPlannerWorker(opts: {
  planDelayMs?: number;
  failOnCallIndex?: number;
  onPlanCall?: () => void;
} = {}): MockWorkerHarness {
  const received: unknown[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let planCallCount = 0;

  const harness: MockWorkerHarness = {
    terminated: false,
    received,
    worker: {
      onmessage: null,
      onerror: null,
      postMessage(message: unknown) {
        if (harness.terminated) return;
        received.push(message);
        const req = message as LabPlannerVtlRequest;
        const delay = req.op === 'init' ? 2 : (opts.planDelayMs ?? 4);
        const timer = setTimeout(() => {
          timers.delete(timer);
          if (harness.terminated || !harness.worker.onmessage) return;
          if (req.op === 'init') {
            const reply: LabPlannerVtlResponse = {
              id: req.id,
              ok: true,
              op: 'init',
              jspi: true,
              mode: 'neural',
            };
            harness.worker.onmessage({ data: reply } as MessageEvent<unknown>);
            return;
          }
          planCallCount++;
          opts.onPlanCall?.();
          if (opts.failOnCallIndex !== undefined && planCallCount === opts.failOnCallIndex) {
            const reply: LabPlannerVtlResponse = {
              id: req.id,
              ok: false,
              error: `mock planner failure #${planCallCount}`,
            };
            harness.worker.onmessage({ data: reply } as MessageEvent<unknown>);
            return;
          }
          const nFrames50 = 40;
          const m33PhysFlat = new Float32Array(new ArrayBuffer(nFrames50 * M33_WIDTH * 4));
          const m33F0 = new Float32Array(new ArrayBuffer(nFrames50 * 4));
          const m33Voiced = new Float32Array(new ArrayBuffer(nFrames50 * 4));
          for (let i = 0; i < nFrames50; i++) {
            m33F0[i] = 172.5;
            m33Voiced[i] = i >= 5 && i < 35 ? 1 : 0;
            m33PhysFlat[i * M33_WIDTH + 20] = i >= 5 && i < 35 ? 700 : 0;
          }
          const fps = req.fps ?? 25;
          const frames25fps = Array.from({ length: 20 }, (_, i) => makeDummyStageFrame(i / fps));
          const reply: LabPlannerVtlResponse = {
            id: req.id,
            ok: true,
            op: 'plan',
            mode: 'neural',
            nFrames50,
            m33PhysFlat,
            m33F0,
            m33Voiced,
            frames25fps,
          };
          harness.worker.onmessage({ data: reply } as MessageEvent<unknown>);
        }, delay);
        timers.add(timer);
      },
      terminate() {
        harness.terminated = true;
        for (const t of timers) clearTimeout(t);
        timers.clear();
      },
    },
  };
  return harness;
}

function createMockVocoderWorker(opts: {
  renderDelayMs?: number;
  shouldFail?: (renderIndex: number) => boolean;
  onRenderStart?: () => void;
  onRenderEnd?: () => void;
  sharedCounter?: { renders: number };
} = {}): MockWorkerHarness {
  const received: unknown[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const harness: MockWorkerHarness = {
    terminated: false,
    received,
    worker: {
      onmessage: null,
      onerror: null,
      postMessage(message: unknown, _transfer?: Transferable[]) {
        if (harness.terminated) return;
        received.push(message);
        const req = message as LabVocoderRequest;
        if (req.op === 'init') {
          const timer = setTimeout(() => {
            timers.delete(timer);
            if (harness.terminated || !harness.worker.onmessage) return;
            const reply: LabVocoderResponse = {
              id: req.id,
              ok: true,
              op: 'init',
              numThreads: req.numThreads ?? 1,
            };
            harness.worker.onmessage({ data: reply } as MessageEvent<unknown>);
          }, 2);
          timers.add(timer);
          return;
        }

        const renderIndex = opts.sharedCounter ? ++opts.sharedCounter.renders : 1;
        opts.onRenderStart?.();
        const delay = opts.renderDelayMs ?? 15;
        const timer = setTimeout(() => {
          timers.delete(timer);
          opts.onRenderEnd?.();
          if (harness.terminated || !harness.worker.onmessage) return;
          if (opts.shouldFail?.(renderIndex)) {
            const reply: LabVocoderResponse = {
              id: req.id,
              ok: false,
              error: `mock vocoder failure #${renderIndex}`,
            };
            harness.worker.onmessage({ data: reply } as MessageEvent<unknown>);
            return;
          }
          const samples = new Float32Array(480);
          for (let i = 0; i < samples.length; i++) {
            samples[i] = 0.25 * Math.sin((2 * Math.PI * 220 * i) / 24_000);
          }
          const wavBuffer = encodeMonoWavBuffer(samples, req.sampleRate ?? 24_000);
          const reply: LabVocoderResponse = {
            id: req.id,
            ok: true,
            op: 'render',
            wavBuffer,
            durationSec: Math.round((req.nFrames50 / 50) * 1000) / 1000,
          };
          harness.worker.onmessage({ data: reply } as MessageEvent<unknown>);
        }, delay);
        timers.add(timer);
      },
      terminate() {
        harness.terminated = true;
        for (const t of timers) clearTimeout(t);
        timers.clear();
      },
    },
  };
  return harness;
}

describe('computeCpuWorkerPlan', () => {
  it('allocates up to 4 multi-threaded workers when crossOriginIsolated is true', () => {
    const p4 = computeCpuWorkerPlan(80, 20, { hardwareConcurrency: 4, crossOriginIsolated: true });
    expect(p4).toEqual({
      logicalCores: 4,
      targetThreads: 3,
      vocoderWorkers: 3,
      threadsPerWorker: 1,
      crossOriginIsolated: true,
    });

    const p8 = computeCpuWorkerPlan(80, 20, { hardwareConcurrency: 8, crossOriginIsolated: true });
    expect(p8).toEqual({
      logicalCores: 8,
      targetThreads: 6,
      vocoderWorkers: 4,
      threadsPerWorker: 1,
      crossOriginIsolated: true,
    });

    const p16 = computeCpuWorkerPlan(80, 20, { hardwareConcurrency: 16, crossOriginIsolated: true });
    expect(p16).toEqual({
      logicalCores: 16,
      targetThreads: 13,
      vocoderWorkers: 4,
      threadsPerWorker: 3,
      crossOriginIsolated: true,
    });
  });

  it('allocates single-threaded workers capped by deviceMemory when not crossOriginIsolated', () => {
    const p4 = computeCpuWorkerPlan(80, 20, { hardwareConcurrency: 4, crossOriginIsolated: false, deviceMemory: 8 });
    expect(p4).toEqual({
      logicalCores: 4,
      targetThreads: 3,
      vocoderWorkers: 3,
      threadsPerWorker: 1,
      crossOriginIsolated: false,
    });

    const p8 = computeCpuWorkerPlan(80, 20, { hardwareConcurrency: 8, crossOriginIsolated: false, deviceMemory: 16 });
    expect(p8).toEqual({
      logicalCores: 8,
      targetThreads: 6,
      vocoderWorkers: 6,
      threadsPerWorker: 1,
      crossOriginIsolated: false,
    });

    const p16HighRam = computeCpuWorkerPlan(80, 20, { hardwareConcurrency: 16, crossOriginIsolated: false, deviceMemory: 16 });
    expect(p16HighRam).toEqual({
      logicalCores: 16,
      targetThreads: 13,
      vocoderWorkers: 10,
      threadsPerWorker: 1,
      crossOriginIsolated: false,
    });

    const p16LowRam = computeCpuWorkerPlan(80, 20, { hardwareConcurrency: 16, crossOriginIsolated: false, deviceMemory: 4 });
    expect(p16LowRam).toEqual({
      logicalCores: 16,
      targetThreads: 13,
      vocoderWorkers: 3,
      threadsPerWorker: 1,
      crossOriginIsolated: false,
    });
  });

  it('never allocates more workers than itemCount and clamps cpuPct to 20..95', () => {
    const smallIsolated = computeCpuWorkerPlan(80, 2, { hardwareConcurrency: 16, crossOriginIsolated: true });
    expect(smallIsolated.vocoderWorkers).toBe(2);
    expect(smallIsolated.threadsPerWorker).toBe(6);

    const singleItem = computeCpuWorkerPlan(80, 1, { hardwareConcurrency: 8, crossOriginIsolated: false, deviceMemory: 16 });
    expect(singleItem.vocoderWorkers).toBe(1);
    expect(singleItem.threadsPerWorker).toBe(1);

    const lowPct = computeCpuWorkerPlan(5, 20, { hardwareConcurrency: 10, crossOriginIsolated: false, deviceMemory: 16 });
    expect(lowPct.targetThreads).toBe(2); // 20% of 10
    expect(lowPct.vocoderWorkers).toBe(2);

    const highPct = computeCpuWorkerPlan(200, 20, { hardwareConcurrency: 10, crossOriginIsolated: false, deviceMemory: 16 });
    expect(highPct.targetThreads).toBe(10); // round(9.5) = 10
    expect(highPct.vocoderWorkers).toBe(10);
  });
});

describe('CustomBatchSynthEngine', () => {
  const sentence = parseCustomSentence('其修');

  it('preloads assets once, pipelines bounded lookahead W+2 across parallel vocoders, and streams lisao.js geom', async () => {
    const items = Array.from({ length: 8 }, (_, i) => makeVariety(i + 1, { natural: i === 0 }));
    const preloadCalls: Array<readonly string[]> = [];
    let embeddingCalls = 0;
    let activeRenders = 0;
    let peakActiveRenders = 0;
    let maxObservedQueue = 0;
    const phasesSeen: string[] = [];
    const streamed: SynthesizedCustomItem[] = [];
    const plannerHarnesses: MockWorkerHarness[] = [];
    const vocoderHarnesses: MockWorkerHarness[] = [];
    const sharedCounter = { renders: 0 };

    const engine = new CustomBatchSynthEngine({
      env: { hardwareConcurrency: 8, crossOriginIsolated: false, deviceMemory: 4 }, // W = 3, lookahead <= 5
      preloadAssets: async (assetIds, opts) => {
        preloadCalls.push(assetIds);
        for (const id of assetIds) {
          opts?.onProgress?.({ assetId: id, loadedBytes: 100, totalBytes: 100, cached: true });
        }
        return new Map();
      },
      loadEmbedding: async () => {
        embeddingCalls++;
        return new Float32Array(512).fill(1 / Math.sqrt(512));
      },
      createPlannerWorker: () => {
        const h = createMockPlannerWorker({ planDelayMs: 2 }); // fast planner
        plannerHarnesses.push(h);
        return h.worker;
      },
      createVocoderWorker: () => {
        const h = createMockVocoderWorker({
          renderDelayMs: 24, // slower vocoder to exercise bounded lookahead W + 2
          sharedCounter,
          onRenderStart: () => {
            activeRenders++;
            if (activeRenders > peakActiveRenders) peakActiveRenders = activeRenders;
          },
          onRenderEnd: () => {
            activeRenders--;
          },
        });
        vocoderHarnesses.push(h);
        return h.worker;
      },
      createAudioUrl: (buf) => `blob:mock-wav-${buf.byteLength}`,
    });

    const result = await engine.startBatch(items, sentence, {
      appBase: '/voxfigura/app/',
      voice: 'male',
      equalMs: 300,
      minConsonantPct: 25,
      cpuPct: 80,
      onProgress: (p: BatchProgress) => {
        if (phasesSeen[phasesSeen.length - 1] !== p.phase) phasesSeen.push(p.phase);
        if (p.queuedForVocoder > maxObservedQueue) maxObservedQueue = p.queuedForVocoder;
      },
      onItemReady: (res) => {
        streamed.push(res);
      },
    });

    expect(result.status).toBe('done');
    expect(result.workerPlan.vocoderWorkers).toBe(3);
    expect(preloadCalls).toHaveLength(1);
    expect(preloadCalls[0]).toEqual(LAB_REQUIRED_PRELOAD_ASSETS);
    expect(embeddingCalls).toBe(1);
    expect(phasesSeen).toEqual(['models', 'warmup', 'synthesizing', 'done']);
    expect(streamed).toHaveLength(items.length);
    expect(result.completed).toHaveLength(items.length);
    expect(result.failed).toHaveLength(0);

    // Parallelism and bounded lookahead checks
    expect(vocoderHarnesses).toHaveLength(3);
    expect(peakActiveRenders).toBeGreaterThanOrEqual(2);
    expect(peakActiveRenders).toBeLessThanOrEqual(3);
    expect(maxObservedQueue).toBeLessThanOrEqual(3 + 2);

    // Validate exact lisao.js geom schema
    const first = streamed[0];
    expect(first.geom.id).toBe(first.item.id);
    expect(first.geom.voice).toBe('male');
    expect(first.geom.refHz).toBe(165);
    expect(first.geom.fps).toBe(25);
    expect(first.geom.duration).toBeCloseTo(0.8, 3);
    expect(first.geom.syllables).toHaveLength(2);
    expect(first.geom.tokens).toHaveLength(2);
    expect(first.geom.f0_50).toHaveLength(40);
    expect(first.geom.v_50).toHaveLength(40);
    expect(first.geom.frames).toHaveLength(20);
    expect(first.audioUrl).toMatch(/^blob:mock-wav-\d+$/);
    expect(first.wavBuffer.byteLength).toBeGreaterThan(44);

    // Idle vocoder workers terminate as slots drain; dispose terminates planner too.
    expect(vocoderHarnesses.every((h) => h.terminated)).toBe(true);
    engine.dispose();
    expect(plannerHarnesses.every((h) => h.terminated)).toBe(true);
  });

  it('pauses dispatch cleanly and resumes remaining items to completion', async () => {
    const items = Array.from({ length: 6 }, (_, i) => makeVariety(i + 1));
    let pauseTriggered = false;
    let plansWhilePaused = 0;
    const progressLog: BatchProgress[] = [];

    const engine = new CustomBatchSynthEngine({
      env: { hardwareConcurrency: 4, crossOriginIsolated: false, deviceMemory: 8 }, // W = 3 -> actually let's use W = 2 via cpuPct=50
      preloadAssets: async () => new Map(),
      loadEmbedding: async () => new Float32Array(512).fill(1 / Math.sqrt(512)),
      createPlannerWorker: () =>
        createMockPlannerWorker({
          planDelayMs: 4,
          onPlanCall: () => {
            if (engine.isPaused) plansWhilePaused++;
          },
        }).worker,
      createVocoderWorker: () => createMockVocoderWorker({ renderDelayMs: 12 }).worker,
      createAudioUrl: () => 'blob:paused-test',
    });

    const batchPromise = engine.startBatch(items, sentence, {
      voice: 'female',
      equalMs: 300,
      minConsonantPct: 25,
      cpuPct: 50, // 50% of 4 = 2 workers
      onProgress: (p) => progressLog.push(p),
      onItemReady: () => {
        if (!pauseTriggered) {
          pauseTriggered = true;
          engine.pause();
          expect(engine.isPaused).toBe(true);
          expect(engine.currentPhase).toBe('paused');
          setTimeout(() => {
            expect(engine.isPaused).toBe(true);
            engine.resume();
            expect(engine.isPaused).toBe(false);
          }, 45);
        }
      },
    });

    const result = await batchPromise;
    expect(result.status).toBe('done');
    expect(result.completed).toHaveLength(6);
    expect(result.completed.every((r) => r.geom.refHz === 248)).toBe(true);
    expect(progressLog.some((p) => p.phase === 'paused')).toBe(true);
    expect(plansWhilePaused).toBeLessThanOrEqual(1); // at most the 1 in-flight call finishing when pause() was invoked
    engine.dispose();
  });

  it('cancels mid-batch, terminates workers immediately, and returns partial results', async () => {
    const items = Array.from({ length: 10 }, (_, i) => makeVariety(i + 1));
    const plannerHarnesses: MockWorkerHarness[] = [];
    const vocoderHarnesses: MockWorkerHarness[] = [];
    let cancelledOnce = false;

    const engine = new CustomBatchSynthEngine({
      env: { hardwareConcurrency: 4, crossOriginIsolated: false, deviceMemory: 8 },
      preloadAssets: async () => new Map(),
      loadEmbedding: async () => new Float32Array(512).fill(1 / Math.sqrt(512)),
      createPlannerWorker: () => {
        const h = createMockPlannerWorker({ planDelayMs: 6 });
        plannerHarnesses.push(h);
        return h.worker;
      },
      createVocoderWorker: () => {
        const h = createMockVocoderWorker({ renderDelayMs: 25 });
        vocoderHarnesses.push(h);
        return h.worker;
      },
      createAudioUrl: () => 'blob:cancel-test',
    });

    const result = await engine.startBatch(items, sentence, {
      voice: 'male',
      equalMs: 300,
      minConsonantPct: 25,
      cpuPct: 50,
      onItemReady: () => {
        if (!cancelledOnce) {
          cancelledOnce = true;
          engine.cancel();
        }
      },
    });

    expect(result.status).toBe('cancelled');
    expect(result.completed.length).toBeGreaterThanOrEqual(1);
    expect(result.completed.length).toBeLessThan(items.length);
    expect(plannerHarnesses.every((h) => h.terminated)).toBe(true);
    expect(vocoderHarnesses.every((h) => h.terminated)).toBe(true);
    engine.dispose();
  });

  it('isolates per-item planner and vocoder errors without aborting remaining dialects', async () => {
    const items = Array.from({ length: 5 }, (_, i) => makeVariety(i + 1));
    const errorsReported: Array<{ id: string; error: string }> = [];
    const sharedCounter = { renders: 0 };

    const engine = new CustomBatchSynthEngine({
      env: { hardwareConcurrency: 4, crossOriginIsolated: false, deviceMemory: 8 },
      preloadAssets: async () => new Map(),
      loadEmbedding: async () => new Float32Array(512).fill(1 / Math.sqrt(512)),
      createPlannerWorker: () => createMockPlannerWorker({ planDelayMs: 2, failOnCallIndex: 2 }).worker,
      createVocoderWorker: () =>
        createMockVocoderWorker({
          renderDelayMs: 8,
          sharedCounter,
          shouldFail: (renderIdx) => renderIdx === 2,
        }).worker,
      createAudioUrl: () => 'blob:err-test',
    });

    const result = await engine.startBatch(items, sentence, {
      voice: 'male',
      equalMs: 300,
      minConsonantPct: 25,
      cpuPct: 50,
      onItemError: (item, err) => {
        errorsReported.push({ id: item.id, error: err });
      },
    });

    expect(result.status).toBe('done');
    expect(result.completed).toHaveLength(3);
    expect(result.failed).toHaveLength(2);
    expect(errorsReported).toHaveLength(2);
    expect(errorsReported.some((e) => e.error.includes('mock planner failure'))).toBe(true);
    expect(errorsReported.some((e) => e.error.includes('mock vocoder failure'))).toBe(true);
    engine.dispose();
  });

  it('handles empty item lists cleanly and rejects new runs after dispose()', async () => {
    let preloadCalled = false;
    const engine = new CustomBatchSynthEngine({
      preloadAssets: async () => {
        preloadCalled = true;
        return new Map();
      },
    });

    const emptyRes = await engine.startBatch([], sentence, {
      voice: 'male',
      equalMs: 300,
      minConsonantPct: 25,
    });
    expect(emptyRes.status).toBe('done');
    expect(emptyRes.completed).toHaveLength(0);
    expect(preloadCalled).toBe(false);

    engine.dispose();
    await expect(
      engine.startBatch([makeVariety(1)], sentence, {
        voice: 'male',
        equalMs: 300,
        minConsonantPct: 25,
      }),
    ).rejects.toThrow();
  });
});
