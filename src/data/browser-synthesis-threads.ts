/** Match the native synthesis model slots and chunk pool in engine/model_registry_runtime.py. */
export function browserSynthesisThreads() {
  if (!self.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') {
    return { heavy: 1, light: 1, parallelWorkers: 1, perParallelWorker: 1 };
  }
  const cores = Math.max(1, navigator.hardwareConcurrency || 1);
  const parallelWorkers = cores >= 12 ? 3 : cores >= 6 ? 2 : 1;
  const heavy = Math.min(cores, 8, Math.max(2, Math.floor(cores / 2)));
  const light = Math.min(cores, 4, Math.max(2, Math.floor(cores / 4)));
  const perParallelWorker = Math.min(heavy, 4, Math.max(2, Math.floor(cores / (parallelWorkers * 2))));
  return { heavy, light, parallelWorkers, perParallelWorker };
}
