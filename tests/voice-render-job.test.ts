import { describe, expect, it, vi } from 'vitest';
import {
  abortIdleSharedRenderJobs,
  acquireSharedRenderJob,
  awaitSharedRenderJob,
  type SharedRenderJob,
} from '../src/components/studio/voice-render-job';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('shared voice render job lifecycle', () => {
  it('aborts the underlying controller when the sole consumer cancels, including on a reused job', async () => {
    const jobs = new Map<string, SharedRenderJob<string, number>>();
    const task = deferred<string | undefined>();
    let aborted = false;

    const c1 = new AbortController();
    const first = acquireSharedRenderJob({
      jobs,
      key: 'part-1',
      signature: 'sig-a',
      consumerSignal: c1.signal,
      abortIfIdle: true,
      start: ({ controller }) => {
        controller.signal.addEventListener('abort', () => {
          aborted = true;
          task.resolve(undefined);
        });
        return task.promise;
      },
    });
    expect(first.created).toBe(true);
    await Promise.resolve();
    c1.abort();
    expect(aborted).toBe(true);
    await first.job.task;
    expect(jobs.size).toBe(0);
  });

  it('keeps the job alive when one of two active consumers cancels, then aborts once the second cancels', async () => {
    const jobs = new Map<string, SharedRenderJob<string, number>>();
    const task = deferred<string | undefined>();
    let aborted = false;

    const c1 = new AbortController();
    const c2 = new AbortController();

    const p1 = awaitSharedRenderJob({
      jobs,
      key: 'part-1',
      signature: 'sig-a',
      consumerSignal: c1.signal,
      start: ({ controller }) => {
        controller.signal.addEventListener('abort', () => {
          aborted = true;
          task.resolve(undefined);
        });
        return task.promise;
      },
    });
    const p2 = awaitSharedRenderJob({
      jobs,
      key: 'part-1',
      signature: 'sig-a',
      consumerSignal: c2.signal,
      start: () => {
        throw new Error('should reuse active job');
      },
    });

    c1.abort();
    await expect(p1).rejects.toThrow();
    expect(aborted).toBe(false);

    c2.abort();
    await expect(p2).rejects.toThrow();
    expect(aborted).toBe(true);
  });

  it('does not reuse an already-aborted in-flight job before its finally cleanup runs', async () => {
    const jobs = new Map<string, SharedRenderJob<string, number>>();
    const firstGate = deferred<string | undefined>();
    const secondGate = deferred<string | undefined>();
    let starts = 0;

    const c1 = new AbortController();
    const first = acquireSharedRenderJob({
      jobs,
      key: 'part-1',
      signature: 'sig-a',
      consumerSignal: c1.signal,
      abortIfIdle: true,
      start: () => {
        starts++;
        return firstGate.promise;
      },
    });
    c1.abort();
    expect(first.job.controller.signal.aborted).toBe(true);

    // Re-enter synchronously BEFORE first.job.task.finally() deletes the entry from `jobs`.
    const c2 = new AbortController();
    const second = acquireSharedRenderJob({
      jobs,
      key: 'part-1',
      signature: 'sig-a',
      consumerSignal: c2.signal,
      abortIfIdle: true,
      start: ({ markReady }) => {
        starts++;
        return secondGate.promise.then((val) => {
          if (val !== undefined) markReady(val);
          return val;
        });
      },
    });
    expect(second.created).toBe(true);
    expect(second.job).not.toBe(first.job);
    await Promise.resolve();
    expect(starts).toBe(1);

    firstGate.resolve(undefined);
    await first.job.task;
    // The stale job's finally block must not evict the new active job.
    expect(jobs.get('part-1')).toBe(second.job);

    secondGate.resolve('ok');
    expect(await second.job.task).toBe('ok');
  });

  it('does not spawn an orphan job or pollute the map when given an already-aborted signal', async () => {
    const jobs = new Map<string, SharedRenderJob<string, number>>();
    const start = vi.fn(async () => 'never');
    const alreadyAborted = new AbortController();
    alreadyAborted.abort();

    const res = acquireSharedRenderJob({
      jobs,
      key: 'part-1',
      signature: 'sig-a',
      consumerSignal: alreadyAborted.signal,
      abortIfIdle: true,
      start,
    });
    expect(res.created).toBe(false);
    expect(res.job.controller.signal.aborted).toBe(true);
    expect(start).not.toHaveBeenCalled();
    expect(jobs.size).toBe(0);
    expect(await res.job.task).toBeUndefined();
  });

  it('does not kill jobs with active consumers during abortIdleSharedRenderJobs unless forceAll is true', async () => {
    const jobs = new Map<string, SharedRenderJob<string, number>>();
    const activeGate = deferred<string | undefined>();
    const idleGate = deferred<string | undefined>();

    const exportCtrl = new AbortController();
    const active = acquireSharedRenderJob({
      jobs,
      key: 'part-active',
      signature: 'sig-1',
      consumerSignal: exportCtrl.signal,
      abortIfIdle: true,
      start: () => activeGate.promise,
    });
    const idle = acquireSharedRenderJob({
      jobs,
      key: 'part-idle',
      signature: 'sig-2',
      abortIfIdle: true,
      start: () => idleGate.promise,
    });
    // Manually release idle consumer to simulate a detached background job.
    idle.releaseConsumer?.();

    abortIdleSharedRenderJobs(jobs, false);
    expect(active.job.controller.signal.aborted).toBe(false);
    expect(idle.job.controller.signal.aborted).toBe(true);

    abortIdleSharedRenderJobs(jobs, true);
    expect(active.job.controller.signal.aborted).toBe(true);

    activeGate.resolve(undefined);
    idleGate.resolve(undefined);
    await Promise.all([active.job.task, idle.job.task]);
  });

  it('replays cachedProgress immediately when acquiring a ready job', async () => {
    const jobs = new Map<string, SharedRenderJob<string, number>>();
    const first = acquireSharedRenderJob({
      jobs,
      key: 'part-1',
      signature: 'sig-ready',
      start: async ({ markReady }) => {
        markReady('done');
        return 'done';
      },
    });
    expect(await first.job.task).toBe('done');

    const progress = vi.fn();
    const second = acquireSharedRenderJob({
      jobs,
      key: 'part-1',
      signature: 'sig-ready',
      onProgress: progress,
      cachedProgress: 100,
      start: async () => 'should-not-run',
    });
    expect(second.reused).toBe(true);
    expect(second.job.ready).toBe('done');
    expect(progress).toHaveBeenCalledWith(100);
  });
});
