/**
 * Shared render job lifecycle helper for the Arranger voice synthesizer.
 *
 * Keeps concurrent consumers (audition playback, solo export, stage send) on a single
 * AbortController per part signature with reference-counted cancellation so:
 * - cancelling one consumer never kills another active consumer on the same job;
 * - cancelling the last active consumer aborts the underlying synthesis immediately;
 * - callers never attach to an already-aborted in-flight job waiting for its `.finally()` cleanup;
 * - an already-aborted consumer signal never spawns an orphan synthesis job.
 */
export interface SharedRenderJob<T, P = unknown> {
  signature: string;
  controller: AbortController;
  task: Promise<T | undefined>;
  ready?: T;
  progressListeners?: Set<(progress: P) => void>;
  lastProgress?: P;
  consumers?: Set<symbol>;
}

export interface AcquireSharedRenderJobOptions<T, P> {
  jobs: Map<string, SharedRenderJob<T, P>>;
  key: string;
  signature: string;
  start: (ctx: {
    controller: AbortController;
    onProgress: (progress: P) => void;
    markReady: (value: T) => void;
  }) => Promise<T | undefined>;
  onProgress?: (progress: P) => void;
  cachedProgress?: P;
  consumerSignal?: AbortSignal;
  abortIfIdle?: boolean;
  maxJobs?: number;
}

export interface AcquireSharedRenderJobResult<T, P> {
  job: SharedRenderJob<T, P>;
  created: boolean;
  reused: boolean;
  releaseConsumer?: () => void;
}

export function attachSharedJobConsumer<T, P>(
  job: SharedRenderJob<T, P>,
  signal?: AbortSignal,
  abortIfIdle = false,
): () => void {
  const token = Symbol('voice-consumer');
  job.consumers ??= new Set();
  job.consumers.add(token);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    job.consumers?.delete(token);
    if (signal) signal.removeEventListener('abort', onAbort);
  };
  const onAbort = () => {
    release();
    if (abortIfIdle && !job.ready && (!job.consumers || job.consumers.size === 0)) {
      job.controller.abort();
    }
  };
  if (signal) {
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  }
  void job.task.then(release, release);
  return release;
}

export function acquireSharedRenderJob<T, P>(
  opts: AcquireSharedRenderJobOptions<T, P>,
): AcquireSharedRenderJobResult<T, P> {
  const {
    jobs,
    key,
    signature,
    start,
    onProgress,
    cachedProgress,
    consumerSignal,
    abortIfIdle = false,
    maxJobs = 12,
  } = opts;
  const previous = jobs.get(key);
  if (previous?.signature === signature && (previous.ready || !previous.controller.signal.aborted)) {
    if (onProgress) {
      if (previous.ready) {
        if (cachedProgress !== undefined) onProgress(cachedProgress);
      } else {
        previous.progressListeners ??= new Set();
        previous.progressListeners.add(onProgress);
        if (previous.lastProgress !== undefined) onProgress(previous.lastProgress);
      }
    }
    const releaseConsumer = !previous.ready
      ? attachSharedJobConsumer(previous, consumerSignal, abortIfIdle)
      : undefined;
    return { job: previous, created: false, reused: true, releaseConsumer };
  }
  if (consumerSignal?.aborted) {
    const abortedController = new AbortController();
    abortedController.abort(consumerSignal.reason);
    const deadJob: SharedRenderJob<T, P> = {
      signature,
      controller: abortedController,
      task: Promise.resolve(undefined),
      consumers: new Set(),
    };
    return { job: deadJob, created: false, reused: false, releaseConsumer: undefined };
  }
  previous?.controller.abort();
  const controller = new AbortController();
  const progressListeners = new Set<(progress: P) => void>();
  if (onProgress) progressListeners.add(onProgress);

  let jobRef!: SharedRenderJob<T, P>;
  const emitProgress = (progress: P) => {
    jobRef.lastProgress = progress;
    jobRef.progressListeners?.forEach((listener) => listener(progress));
  };
  const markReady = (value: T) => {
    jobRef.ready = value;
  };
  const task = Promise.resolve()
    .then(() => {
      if (controller.signal.aborted) return undefined;
      return start({ controller, onProgress: emitProgress, markReady });
    })
    .finally(() => {
      jobRef.progressListeners?.clear();
      jobRef.consumers?.clear();
      if (!jobRef.ready && jobs.get(key) === jobRef) jobs.delete(key);
    });

  jobRef = {
    signature,
    controller,
    task,
    progressListeners,
    consumers: new Set(),
  };
  jobs.set(key, jobRef);
  if (jobs.size > maxJobs) {
    const oldest = [...jobs].find(([id, entry]) => id !== key && entry.ready);
    if (oldest) jobs.delete(oldest[0]);
  }
  const releaseConsumer = attachSharedJobConsumer(jobRef, consumerSignal, abortIfIdle);
  return { job: jobRef, created: true, reused: false, releaseConsumer };
}

export async function awaitSharedRenderJob<T, P>(
  opts: Omit<AcquireSharedRenderJobOptions<T, P>, 'abortIfIdle'>,
): Promise<T | undefined> {
  const signal = opts.consumerSignal;
  signal?.throwIfAborted();
  const { job, releaseConsumer } = acquireSharedRenderJob({ ...opts, abortIfIdle: true });
  if (job.ready !== undefined) {
    releaseConsumer?.();
    return job.ready;
  }
  if (!signal) {
    return await job.task;
  }
  return await new Promise<T | undefined>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      if (opts.onProgress) job.progressListeners?.delete(opts.onProgress);
      releaseConsumer?.();
    };
    const onAbort = () => {
      cleanup();
      if (!job.ready && (!job.consumers || job.consumers.size === 0)) {
        job.controller.abort();
      }
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    void job.task.then(
      (res) => {
        cleanup();
        resolve(res);
      },
      (err) => {
        cleanup();
        reject(err);
      },
    );
  });
}

export function abortIdleSharedRenderJobs<T, P>(
  jobs: Map<string, SharedRenderJob<T, P>>,
  forceAll = false,
): void {
  for (const [key, job] of jobs) {
    if (job.ready || (!forceAll && job.consumers && job.consumers.size > 0)) continue;
    job.controller.abort();
    jobs.delete(key);
  }
}
