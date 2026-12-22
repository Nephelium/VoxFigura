/**
 * Parallel Batch Synthesis Orchestrator for the `/voxfigura/lisao/`
 * Custom-Text Multi-Dialect Lab.
 *
 * Orchestrates:
 *  1. Phase `'models'`: single-pass preload + SHA-256 verification into shared
 *     Cache API (`voxfigura-lisao-models-v1`) so parallel workers hydrate locally
 *     with zero duplicate network fetches.
 *  2. Phase `'warmup'`: concurrent boot of 1 combined `PlannerVtlWorker`
 *     (Pyodide + IPA2Tract-Lite + VTL 2.4) and `W` parallel `VocoderWorker`s
 *     sized to target ~80% CPU utilization (`computeCpuWorkerPlan`).
 *  3. Phase `'synthesizing'`: bounded lookahead (`W + 2`) streaming pipeline
 *     feeding `buildCustomSpeechPlan` -> `PlannerVtlWorker` -> `W` parallel
 *     `VocoderWorker`s -> `lisao.js`-compatible `geom` + WAV `Blob` URL,
 *     emitting `onItemReady` immediately per completed dialect.
 *
 * Supports `pause()`, `resume()`, `cancel()`, and `dispose()`.
 */

import {
  loadSpeakerEmbedding,
  preloadLabAssets,
  resolveAppAssetsBase,
  type LabAssetDownloadProgress,
  type LoadLabAssetOptions,
} from './lab-assets';
import {
  buildCustomSpeechPlan,
  type CustomSpeechPlan,
  type LabVoiceId,
  type PlannedSyllable,
  type PlannedToken,
} from './speech-plan';
import type { CustomVarietyMatch, ParsedCustomSentence } from './lexicon-hub';
import type { PackedStageFrame } from './tract-frame-packer';
import { getActiveLabLang, labT } from './lab-i18n';
import type {
  LabPlannerVtlRequest,
  LabPlannerVtlResponse,
  PlannerMode,
} from './lab-planner-vtl.worker';
import type {
  LabVocoderRequest,
  LabVocoderResponse,
} from './lab-vocoder.worker';

export const LAB_REQUIRED_PRELOAD_ASSETS = [
  'IPA2Tract-Lite',
  'Tract2Area-Proxy',
  'Tract2Vox-Lite',
  'canonical-m33-poses-narrow',
  'ref-dynamic-m33-bank',
  'tract2vox-m33-nsf-params',
  'ipa-reference-evidence',
] as const;

const DEFAULT_CPU_PCT = 80;
const MIN_CPU_PCT = 20;
const MAX_CPU_PCT = 95;
const DEFAULT_FPS = 25;
const DEFAULT_VOCODER_SR_HZ = 24_000;

export interface CpuWorkerPlanEnv {
  readonly hardwareConcurrency?: number;
  readonly crossOriginIsolated?: boolean;
  readonly deviceMemory?: number;
}

export interface CpuWorkerPlan {
  readonly logicalCores: number;
  readonly targetThreads: number;
  readonly vocoderWorkers: number;
  readonly threadsPerWorker: number;
  readonly crossOriginIsolated: boolean;
}

export type BatchPhase =
  | 'idle'
  | 'models'
  | 'warmup'
  | 'synthesizing'
  | 'paused'
  | 'done'
  | 'cancelled'
  | 'error';

export interface BatchAssetProgress {
  readonly assetId: string;
  readonly loadedBytes: number;
  readonly totalBytes: number;
  readonly overallFraction: number;
}

export interface BatchProgress {
  readonly phase: BatchPhase;
  readonly done: number;
  readonly total: number;
  readonly failed: number;
  readonly planned: number;
  readonly queuedForVocoder: number;
  readonly activeWorkers: number;
  readonly workerPlan: CpuWorkerPlan;
  readonly currentTitle: string;
  readonly itemsPerMin: number;
  readonly etaSec: number | null;
  readonly assetProgress?: BatchAssetProgress;
  readonly message?: string;
}

/** Exact `geom` payload structure consumed by `website/lisao/lisao.js`. */
export interface CustomSynthesizedGeom {
  readonly id: string;
  readonly voice: LabVoiceId;
  readonly refHz: number;
  readonly fps: number;
  readonly duration: number;
  readonly syllables: PlannedSyllable[];
  readonly tokens: PlannedToken[];
  readonly f0_50: number[];
  readonly v_50: number[];
  readonly frames: PackedStageFrame[];
}

export interface SynthesizedCustomItem {
  readonly index: number;
  readonly item: CustomVarietyMatch;
  readonly voice: LabVoiceId;
  readonly geom: CustomSynthesizedGeom;
  readonly audioUrl: string;
  readonly wavBuffer: ArrayBuffer;
  readonly durationSec: number;
  readonly planMode: PlannerMode;
  readonly elapsedMs: number;
}

export interface BatchSynthOptions {
  readonly appBase?: string;
  readonly voice: LabVoiceId;
  readonly equalMs: number;
  readonly interCharGapMs?: number;
  readonly minConsonantPct: number;
  readonly cpuPct?: number;
  readonly fps?: number;
  readonly onProgress?: (progress: BatchProgress) => void;
  readonly onItemReady?: (result: SynthesizedCustomItem) => void;
  readonly onItemError?: (item: CustomVarietyMatch, error: string) => void;
}

export interface BatchSynthResult {
  readonly status: 'done' | 'cancelled';
  readonly completed: SynthesizedCustomItem[];
  readonly failed: Array<{ readonly item: CustomVarietyMatch; readonly error: string }>;
  readonly elapsedMs: number;
  readonly workerPlan: CpuWorkerPlan;
}

export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

export interface CustomBatchSynthEngineDeps {
  readonly createPlannerWorker?: () => WorkerLike | Promise<WorkerLike>;
  readonly createVocoderWorker?: () => WorkerLike | Promise<WorkerLike>;
  readonly preloadAssets?: (
    assetIds: readonly string[],
    options?: LoadLabAssetOptions,
  ) => Promise<unknown>;
  readonly loadEmbedding?: (
    voice: LabVoiceId,
    appBase?: string,
    options?: Omit<LoadLabAssetOptions, 'appBase'>,
  ) => Promise<Float32Array>;
  readonly createAudioUrl?: (wavBuffer: ArrayBuffer) => string;
  readonly revokeAudioUrl?: (url: string) => void;
  readonly env?: CpuWorkerPlanEnv;
  readonly now?: () => number;
}

class BatchCancelledError extends Error {
  constructor(message = labT('errBatchCancelled')) {
    super(message);
    this.name = 'BatchCancelledError';
  }
}

interface NavigatorWithMemory {
  readonly hardwareConcurrency?: number;
  readonly deviceMemory?: number;
}

/**
 * Compute optimal parallel vocoder worker count and per-worker WASM thread
 * allocation for the requested CPU utilization target (default 80%).
 */
export function computeCpuWorkerPlan(
  cpuPct = DEFAULT_CPU_PCT,
  itemCount = 1,
  envOverride?: CpuWorkerPlanEnv,
): CpuWorkerPlan {
  const nav: NavigatorWithMemory | undefined =
    typeof navigator !== 'undefined' ? (navigator as unknown as NavigatorWithMemory) : undefined;
  const rawCores = envOverride?.hardwareConcurrency ?? nav?.hardwareConcurrency ?? 4;
  const logicalCores = Math.max(1, Math.floor(Number.isFinite(rawCores) && rawCores > 0 ? rawCores : 4));

  const safeCpuPct = Number.isFinite(cpuPct) ? cpuPct : DEFAULT_CPU_PCT;
  const clampedPct = Math.min(MAX_CPU_PCT, Math.max(MIN_CPU_PCT, safeCpuPct));
  const targetThreads = Math.max(1, Math.round((logicalCores * clampedPct) / 100));
  const safeItemCount = Math.max(1, Math.floor(Number.isFinite(itemCount) ? itemCount : 1));

  const crossOriginIsolated = Boolean(
    envOverride?.crossOriginIsolated
      ?? (typeof globalThis !== 'undefined'
        && (globalThis as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated),
  );

  if (crossOriginIsolated) {
    const vocoderWorkers = Math.max(1, Math.min(4, safeItemCount, targetThreads));
    const threadsPerWorker = Math.max(1, Math.floor(targetThreads / vocoderWorkers));
    return {
      logicalCores,
      targetThreads,
      vocoderWorkers,
      threadsPerWorker,
      crossOriginIsolated: true,
    };
  }

  const deviceMemory = envOverride?.deviceMemory ?? nav?.deviceMemory;
  const maxSafeByRam =
    typeof deviceMemory === 'number' && Number.isFinite(deviceMemory) && deviceMemory <= 4 ? 3 : 10;
  const vocoderWorkers = Math.min(safeItemCount, Math.max(1, Math.min(maxSafeByRam, targetThreads)));
  return {
    logicalCores,
    targetThreads,
    vocoderWorkers,
    threadsPerWorker: 1,
    crossOriginIsolated: false,
  };
}

class WorkerRpcClient<TReq extends { readonly id: number }, TRes extends { readonly id: number; readonly ok: boolean }> {
  private readonly worker: WorkerLike;
  private readonly pending = new Map<
    number,
    { resolve: (value: TRes) => void; reject: (error: Error) => void }
  >();
  private nextId = 1;
  private terminated = false;

  constructor(worker: WorkerLike) {
    this.worker = worker;
    this.worker.onmessage = (event: MessageEvent<unknown>) => {
      const msg = event.data as TRes | undefined;
      if (!msg || typeof msg.id !== 'number') return;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      if (msg.ok) {
        entry.resolve(msg);
      } else {
        const errMsg = 'error' in msg && typeof (msg as { error?: unknown }).error === 'string'
          ? (msg as { error: string }).error
          : labT('errWorkerFailed');
        entry.reject(new Error(errMsg));
      }
    };
    this.worker.onerror = (event: ErrorEvent) => {
      const message = event?.message || labT('errWorkerRuntime');
      this.failAll(new Error(message));
    };
  }

  get isTerminated(): boolean {
    return this.terminated;
  }

  call<TBody extends Omit<TReq, 'id'>>(body: TBody, transfer?: Transferable[]): Promise<TRes> {
    if (this.terminated) {
      return Promise.reject(new BatchCancelledError(labT('errWorkerTerminated')));
    }
    const id = this.nextId++;
    return new Promise<TRes>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        const payload = { ...body, id } as unknown as TReq;
        if (transfer && transfer.length > 0) {
          this.worker.postMessage(payload, transfer);
        } else {
          this.worker.postMessage(payload);
        }
      } catch (error) {
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  terminate(reason = labT('errWorkerTerminated')): void {
    if (this.terminated) return;
    this.terminated = true;
    try {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.terminate();
    } catch {
      // Ignore worker termination errors on already-closed workers.
    }
    this.failAll(new BatchCancelledError(reason));
  }

  private failAll(error: Error): void {
    for (const entry of this.pending.values()) {
      entry.reject(error);
    }
    this.pending.clear();
  }
}

interface PlannedItemEnvelope {
  readonly index: number;
  readonly item: CustomVarietyMatch;
  readonly plan: CustomSpeechPlan;
  readonly planMode: PlannerMode;
  readonly nFrames50: number;
  readonly m33PhysFlat: Float32Array;
  readonly m33F0: Float32Array;
  readonly m33Voiced: Float32Array;
  readonly frames25fps: PackedStageFrame[];
  readonly startedAtMs: number;
}

interface ActiveRunControl {
  paused: boolean;
  cancelled: boolean;
  abortController: AbortController;
  pauseStartedAtMs: number | null;
  pausedTotalMs: number;
  notify: () => void;
  waitForSignal: () => Promise<void>;
  onPauseChanged: () => void;
}

async function defaultCreatePlannerWorker(): Promise<WorkerLike> {
  const { default: PlannerWorker } = await import('./lab-planner-vtl.worker?worker');
  return new PlannerWorker() as unknown as WorkerLike;
}

async function defaultCreateVocoderWorker(): Promise<WorkerLike> {
  const { default: VocoderWorker } = await import('./lab-vocoder.worker?worker');
  return new VocoderWorker() as unknown as WorkerLike;
}

function defaultCreateAudioUrl(wavBuffer: ArrayBuffer): string {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof Blob !== 'undefined') {
    return URL.createObjectURL(new Blob([wavBuffer], { type: 'audio/wav' }));
  }
  const bytes = new Uint8Array(wavBuffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + step)));
  }
  const b64 = typeof btoa === 'function'
    ? btoa(binary)
    : Buffer.from(bytes).toString('base64');
  return `data:audio/wav;base64,${b64}`;
}

function defaultRevokeAudioUrl(url: string): void {
  if (url.startsWith('blob:') && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore invalid blob URLs.
    }
  }
}

export class CustomBatchSynthEngine {
  private readonly deps: Required<Omit<CustomBatchSynthEngineDeps, 'env'>> & {
    readonly env?: CpuWorkerPlanEnv;
  };
  private plannerClient: WorkerRpcClient<LabPlannerVtlRequest, LabPlannerVtlResponse> | null = null;
  private plannerAppBase: string | null = null;
  private vocoderClients: Array<WorkerRpcClient<LabVocoderRequest, LabVocoderResponse>> = [];
  private activeRun: ActiveRunControl | null = null;
  private phase: BatchPhase = 'idle';
  private disposed = false;

  constructor(deps: CustomBatchSynthEngineDeps = {}) {
    this.deps = {
      createPlannerWorker: deps.createPlannerWorker ?? defaultCreatePlannerWorker,
      createVocoderWorker: deps.createVocoderWorker ?? defaultCreateVocoderWorker,
      preloadAssets: deps.preloadAssets ?? preloadLabAssets,
      loadEmbedding: deps.loadEmbedding ?? loadSpeakerEmbedding,
      createAudioUrl: deps.createAudioUrl ?? defaultCreateAudioUrl,
      revokeAudioUrl: deps.revokeAudioUrl ?? defaultRevokeAudioUrl,
      env: deps.env,
      now: deps.now ?? (() => Date.now()),
    };
  }

  get currentPhase(): BatchPhase {
    return this.phase;
  }

  get isRunning(): boolean {
    return this.activeRun !== null && !this.activeRun.cancelled;
  }

  get isPaused(): boolean {
    return Boolean(this.activeRun?.paused);
  }

  pause(): void {
    const run = this.activeRun;
    if (!run || run.cancelled || run.paused) return;
    run.paused = true;
    run.pauseStartedAtMs = this.deps.now();
    this.phase = 'paused';
    run.onPauseChanged();
    run.notify();
  }

  resume(): void {
    const run = this.activeRun;
    if (!run || run.cancelled || !run.paused) return;
    run.paused = false;
    if (run.pauseStartedAtMs !== null) {
      run.pausedTotalMs += Math.max(0, this.deps.now() - run.pauseStartedAtMs);
      run.pauseStartedAtMs = null;
    }
    this.phase = 'synthesizing';
    run.onPauseChanged();
    run.notify();
  }

  cancel(): void {
    const run = this.activeRun;
    if (run && !run.cancelled) {
      run.cancelled = true;
      run.paused = false;
      run.abortController.abort(new BatchCancelledError());
      this.phase = 'cancelled';
      run.notify();
    }
    this.terminateAllWorkers(labT('errBatchCancelled'));
  }

  dispose(): void {
    this.disposed = true;
    this.cancel();
    this.phase = 'idle';
  }

  revokeAudioUrl(url: string): void {
    this.deps.revokeAudioUrl(url);
  }

  async startBatch(
    items: readonly CustomVarietyMatch[],
    sentence: ParsedCustomSentence,
    opts: BatchSynthOptions,
  ): Promise<BatchSynthResult> {
    if (this.disposed) {
      throw new Error(labT('errEngineDisposed'));
    }
    if (this.activeRun && !this.activeRun.cancelled) {
      throw new Error(labT('errBatchBusy'));
    }

    const appBase = resolveAppAssetsBase(opts.appBase);
    const fps = opts.fps ?? DEFAULT_FPS;
    const workerPlan = computeCpuWorkerPlan(opts.cpuPct ?? DEFAULT_CPU_PCT, items.length, this.deps.env);
    const batchStartedMs = this.deps.now();

    if (items.length === 0) {
      this.phase = 'done';
      opts.onProgress?.({
        phase: 'done',
        done: 0,
        total: 0,
        failed: 0,
        planned: 0,
        queuedForVocoder: 0,
        activeWorkers: 0,
        workerPlan,
        currentTitle: '',
        itemsPerMin: 0,
        etaSec: 0,
      });
      return {
        status: 'done',
        completed: [],
        failed: [],
        elapsedMs: 0,
        workerPlan,
      };
    }

    const waiters = new Set<() => void>();
    const notify = () => {
      const current = Array.from(waiters);
      waiters.clear();
      for (const wake of current) wake();
    };
    const waitForSignal = () =>
      new Promise<void>((resolve) => {
        waiters.add(resolve);
      });

    let doneCount = 0;
    let failedCount = 0;
    let plannedCount = 0;
    let activeWorkers = 0;
    let currentTitle = '';
    let synthStartedMs: number | null = null;
    let lastAssetProgress: BatchAssetProgress | undefined;
    const plannedQueue: PlannedItemEnvelope[] = [];
    const completed: SynthesizedCustomItem[] = [];
    const failed: Array<{ readonly item: CustomVarietyMatch; readonly error: string }> = [];

    const run: ActiveRunControl = {
      paused: false,
      cancelled: false,
      abortController: new AbortController(),
      pauseStartedAtMs: null,
      pausedTotalMs: 0,
      notify,
      waitForSignal,
      onPauseChanged: () => emitProgress(),
    };
    this.activeRun = run;

    const emitProgress = (overrideMessage?: string) => {
      const nowMs = this.deps.now();
      let itemsPerMin = 0;
      let etaSec: number | null = null;
      const processed = doneCount + failedCount;
      const remaining = Math.max(0, items.length - processed);
      if (synthStartedMs !== null && processed > 0) {
        const currentPauseMs = run.pauseStartedAtMs !== null ? Math.max(0, nowMs - run.pauseStartedAtMs) : 0;
        const activeMs = Math.max(1, nowMs - synthStartedMs - run.pausedTotalMs - currentPauseMs);
        itemsPerMin = Math.round(((processed / (activeMs / 60_000)) * 10)) / 10;
        etaSec = remaining === 0 ? 0 : Math.max(0, Math.round((remaining * (activeMs / processed)) / 1000));
      }
      opts.onProgress?.({
        phase: this.phase,
        done: doneCount,
        total: items.length,
        failed: failedCount,
        planned: plannedCount,
        queuedForVocoder: plannedQueue.length,
        activeWorkers,
        workerPlan,
        currentTitle,
        itemsPerMin,
        etaSec,
        assetProgress: this.phase === 'models' ? lastAssetProgress : undefined,
        message: overrideMessage,
      });
    };

    try {
      // ── Phase 1: Single-pass preload & SHA-256 verification into Cache API ──
      this.phase = 'models';
      const perAssetBytes = new Map<string, { loaded: number; total: number }>();
      for (const id of LAB_REQUIRED_PRELOAD_ASSETS) {
        perAssetBytes.set(id, { loaded: 0, total: 0 });
      }
      const handleAssetProgress = (p: LabAssetDownloadProgress) => {
        if (run.cancelled) return;
        perAssetBytes.set(p.assetId, {
          loaded: p.loadedBytes,
          total: Math.max(p.totalBytes, p.loadedBytes),
        });
        let loadedSum = 0;
        let totalSum = 0;
        let completedAssets = 0;
        for (const rec of perAssetBytes.values()) {
          loadedSum += rec.loaded;
          totalSum += rec.total;
          if (rec.total > 0 && rec.loaded >= rec.total) completedAssets++;
        }
        const overallFraction = totalSum > 0
          ? Math.min(1, loadedSum / totalSum)
          : Math.min(1, completedAssets / Math.max(1, perAssetBytes.size));
        lastAssetProgress = {
          assetId: p.assetId,
          loadedBytes: p.loadedBytes,
          totalBytes: p.totalBytes,
          overallFraction,
        };
        emitProgress();
      };

      emitProgress(labT('progEnginePreload'));
      const [, embedding] = await Promise.all([
        this.deps.preloadAssets(LAB_REQUIRED_PRELOAD_ASSETS, {
          appBase,
          signal: run.abortController.signal,
          onProgress: handleAssetProgress,
        }),
        this.deps.loadEmbedding(opts.voice, appBase, {
          signal: run.abortController.signal,
          onProgress: handleAssetProgress,
        }),
      ]);

      if (run.cancelled) {
        return this.finishCancelled(completed, failed, batchStartedMs, workerPlan, emitProgress);
      }

      // ── Phase 2: Concurrent warmup of 1 PlannerVtlWorker + W VocoderWorkers ──
      this.phase = 'warmup';
      emitProgress(labT('progEngineWarmup', { workers: workerPlan.vocoderWorkers }));

      const plannerClient = await this.ensurePlannerClient(appBase);
      if (run.cancelled) {
        return this.finishCancelled(completed, failed, batchStartedMs, workerPlan, emitProgress);
      }

      // Spawn fresh W vocoder workers for this batch.
      this.terminateVocoderWorkers('重建声码器工作池');
      const vocoderWorkersRaw = await Promise.all(
        Array.from({ length: workerPlan.vocoderWorkers }, () => this.deps.createVocoderWorker()),
      );
      if (run.cancelled) {
        for (const w of vocoderWorkersRaw) {
          try { w.terminate(); } catch { /* ignore */ }
        }
        return this.finishCancelled(completed, failed, batchStartedMs, workerPlan, emitProgress);
      }
      const vocoderClients = vocoderWorkersRaw.map(
        (w) => new WorkerRpcClient<LabVocoderRequest, LabVocoderResponse>(w),
      );
      this.vocoderClients = vocoderClients;

      const activeLang = getActiveLabLang();
      await Promise.all([
        plannerClient.call({ op: 'init', appBase, lang: activeLang }),
        ...vocoderClients.map((client) =>
          client.call({
            op: 'init',
            appBase,
            numThreads: workerPlan.threadsPerWorker,
            lang: activeLang,
          }),
        ),
      ]);

      if (run.cancelled) {
        return this.finishCancelled(completed, failed, batchStartedMs, workerPlan, emitProgress);
      }

      // ── Phase 3: Bounded lookahead (W + 2) streaming synthesis pipeline ──
      const maxLookahead = workerPlan.vocoderWorkers + 2;
      let nextPlanIndex = 0;
      let plannerFinished = false;

      synthStartedMs = this.deps.now();
      this.phase = run.paused ? 'paused' : 'synthesizing';
      emitProgress();

      const runPlannerLoop = async () => {
        while (!run.cancelled && nextPlanIndex < items.length) {
          while (!run.cancelled && (run.paused || plannedQueue.length >= maxLookahead)) {
            await waitForSignal();
          }
          if (run.cancelled) break;

          const idx = nextPlanIndex++;
          const item = items[idx];
          const itemStartedMs = this.deps.now();
          currentTitle = item.title || item.id;
          emitProgress();

          try {
            const plan = buildCustomSpeechPlan(item, sentence, {
              voice: opts.voice,
              equalMs: opts.equalMs,
              interCharGapMs: opts.interCharGapMs ?? 0,
              minConsonantPct: opts.minConsonantPct,
            });
            const reply = await plannerClient.call({
              op: 'plan',
              appBase,
              request: plan.request,
              fps,
            });
            if (run.cancelled) break;
            if (!reply.ok || reply.op !== 'plan') {
              throw new Error(labT('errPlannerReply'));
            }
            plannedCount++;
            plannedQueue.push({
              index: idx,
              item,
              plan,
              planMode: reply.mode,
              nFrames50: reply.nFrames50,
              m33PhysFlat: reply.m33PhysFlat,
              m33F0: reply.m33F0,
              m33Voiced: reply.m33Voiced,
              frames25fps: reply.frames25fps,
              startedAtMs: itemStartedMs,
            });
            emitProgress();
            notify();
          } catch (error) {
            if (run.cancelled || error instanceof BatchCancelledError) break;
            const message = error instanceof Error ? error.message : String(error);
            failedCount++;
            failed.push({ item, error: message });
            opts.onItemError?.(item, message);
            emitProgress();
            notify();
          }
        }
        plannerFinished = true;
        notify();
      };

      const runVocoderSlot = async (
        client: WorkerRpcClient<LabVocoderRequest, LabVocoderResponse>,
      ) => {
        try {
          while (!run.cancelled) {
            while (!run.cancelled && (run.paused || (plannedQueue.length === 0 && !plannerFinished))) {
              await waitForSignal();
            }
            if (run.cancelled) break;

            const task = plannedQueue.shift();
            if (!task) {
              // plannerFinished === true and queue is empty: drain complete for this worker.
              break;
            }
            // Freeing a lookahead slot immediately wakes the planner producer.
            notify();

            activeWorkers++;
            currentTitle = task.item.title || task.item.id;
            emitProgress();

            // Extract 50 Hz pitch/voicing arrays BEFORE transferring typed-array buffers.
            const f0_50 = task.m33F0.length > 0
              ? Array.from(task.m33F0, (v) => Math.round(v * 10) / 10)
              : task.plan.f0_50;
            const v_50 = task.m33Voiced.length > 0
              ? Array.from(task.m33Voiced, (v) => (v > 0.5 ? 1 : 0))
              : task.plan.v_50;

            try {
              const embCopy = new Float32Array(new ArrayBuffer(embedding.byteLength));
              embCopy.set(embedding);

              const transfer: Transferable[] = [
                task.m33PhysFlat.buffer,
                task.m33F0.buffer,
                task.m33Voiced.buffer,
                embCopy.buffer,
              ];

              const reply = await client.call(
                {
                  op: 'render',
                  appBase,
                  numThreads: workerPlan.threadsPerWorker,
                  nFrames50: task.nFrames50,
                  m33PhysFlat: task.m33PhysFlat,
                  m33F0: task.m33F0,
                  m33Voiced: task.m33Voiced,
                  embedding: embCopy,
                  sampleRate: DEFAULT_VOCODER_SR_HZ,
                },
                transfer,
              );

              if (run.cancelled) break;
              if (!reply.ok || reply.op !== 'render') {
                throw new Error(labT('errVocoderReply'));
              }

              const geom: CustomSynthesizedGeom = {
                id: task.item.id,
                voice: opts.voice,
                refHz: task.plan.refHz,
                fps,
                duration: reply.durationSec,
                syllables: task.plan.syllables,
                tokens: task.plan.tokens,
                f0_50,
                v_50,
                frames: task.frames25fps,
              };

              const audioUrl = this.deps.createAudioUrl(reply.wavBuffer);
              const synthesized: SynthesizedCustomItem = {
                index: task.index,
                item: task.item,
                voice: opts.voice,
                geom,
                audioUrl,
                wavBuffer: reply.wavBuffer,
                durationSec: reply.durationSec,
                planMode: task.planMode,
                elapsedMs: Math.max(0, this.deps.now() - task.startedAtMs),
              };
              completed.push(synthesized);
              doneCount++;
              opts.onItemReady?.(synthesized);
            } catch (error) {
              if (run.cancelled || error instanceof BatchCancelledError) break;
              const message = error instanceof Error ? error.message : String(error);
              failedCount++;
              failed.push({ item: task.item, error: message });
              opts.onItemError?.(task.item, message);
            } finally {
              activeWorkers = Math.max(0, activeWorkers - 1);
              if (!run.cancelled) emitProgress();
            }
          }
        } finally {
          // Release idle vocoder worker as soon as its slot drains so RAM drops early.
          client.terminate('声码器槽位任务完成，释放空闲内存');
          const pos = this.vocoderClients.indexOf(client);
          if (pos >= 0) this.vocoderClients.splice(pos, 1);
        }
      };

      await Promise.all([
        runPlannerLoop(),
        ...vocoderClients.map((client) => runVocoderSlot(client)),
      ]);

      if (run.cancelled) {
        return this.finishCancelled(completed, failed, batchStartedMs, workerPlan, emitProgress);
      }

      this.phase = 'done';
      emitProgress();
      return {
        status: 'done',
        completed,
        failed,
        elapsedMs: Math.max(0, this.deps.now() - batchStartedMs),
        workerPlan,
      };
    } catch (error) {
      if (run.cancelled || error instanceof BatchCancelledError || run.abortController.signal.aborted) {
        return this.finishCancelled(completed, failed, batchStartedMs, workerPlan, emitProgress);
      }
      this.phase = 'error';
      emitProgress(error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      if (this.activeRun === run) {
        this.activeRun = null;
      }
    }
  }

  private finishCancelled(
    completed: SynthesizedCustomItem[],
    failed: Array<{ readonly item: CustomVarietyMatch; readonly error: string }>,
    batchStartedMs: number,
    workerPlan: CpuWorkerPlan,
    emitProgress: (msg?: string) => void,
  ): BatchSynthResult {
    this.phase = 'cancelled';
    emitProgress(labT('errBatchCancelled'));
    return {
      status: 'cancelled',
      completed,
      failed,
      elapsedMs: Math.max(0, this.deps.now() - batchStartedMs),
      workerPlan,
    };
  }

  private async ensurePlannerClient(
    appBase: string,
  ): Promise<WorkerRpcClient<LabPlannerVtlRequest, LabPlannerVtlResponse>> {
    if (this.plannerClient && !this.plannerClient.isTerminated && this.plannerAppBase === appBase) {
      return this.plannerClient;
    }
    if (this.plannerClient) {
      this.plannerClient.terminate('切换资源基址，重建声道规划线程');
      this.plannerClient = null;
      this.plannerAppBase = null;
    }
    const worker = await this.deps.createPlannerWorker();
    const client = new WorkerRpcClient<LabPlannerVtlRequest, LabPlannerVtlResponse>(worker);
    this.plannerClient = client;
    this.plannerAppBase = appBase;
    return client;
  }

  private terminateVocoderWorkers(reason: string): void {
    const clients = this.vocoderClients.splice(0, this.vocoderClients.length);
    for (const client of clients) {
      client.terminate(reason);
    }
  }

  private terminateAllWorkers(reason: string): void {
    this.terminateVocoderWorkers(reason);
    if (this.plannerClient) {
      this.plannerClient.terminate(reason);
      this.plannerClient = null;
      this.plannerAppBase = null;
    }
  }
}
