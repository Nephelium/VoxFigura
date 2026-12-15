/**
 * Verified model asset loader, Cache API store, speaker embedding loader,
 * and mono 16-bit PCM WAV encoder for the `/voxfigura/lisao/` Custom-Text Multi-Dialect Lab.
 *
 * Works identically in main browser threads, parallel Web Workers, and Node/Vitest.
 * Verified assets are stored in Cache API (`voxfigura-lisao-models-v1`) keyed by
 * URL + SHA-256 digest so parallel workers reuse local bytes without re-downloading.
 */

import { SAMPLE_RATE_HZ } from '@vocalcut/core';

export const DEFAULT_APP_ASSETS_BASE = '/voxfigura/app/';
export const LISAO_MODEL_CACHE_NAME = 'voxfigura-lisao-models-v1';

const SPEAKER_EMBEDDING_WIDTH = 512;
const DEFAULT_WAV_PEAK_TARGET = 0.80;
const MIN_NORMALIZE_PEAK = 1e-5;
const MANIFEST_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 180_000;
const PROGRESS_THROTTLE_MS = 80;

export interface LabBrowserAsset {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

export type LabAssetManifest = Record<string, LabBrowserAsset>;

export interface LabAssetDownloadProgress {
  readonly assetId: string;
  readonly loadedBytes: number;
  readonly totalBytes: number;
  readonly cached?: boolean;
}

export interface LoadLabAssetOptions {
  readonly appBase?: string;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: LabAssetDownloadProgress) => void;
}

export interface EncodeMonoWavOptions {
  readonly targetPeak?: number;
  readonly normalize?: boolean;
}

interface GlobalWithLisaoBase {
  __LISAO_APP_BASE__?: string;
  location?: { origin?: string; href?: string };
  caches?: CacheStorage;
}

const manifestCache = new Map<string, Promise<LabAssetManifest>>();
const memoryAssetCache = new Map<string, Uint8Array<ArrayBuffer>>();
const inFlightDownloads = new Map<
  string,
  {
    promise: Promise<Uint8Array<ArrayBuffer>>;
    listeners: Set<(progress: LabAssetDownloadProgress) => void>;
  }
>();

/** Normalize an assets base path/URL so it always ends with `/`. */
export function resolveAppAssetsBase(overrideBase?: string): string {
  const g = globalThis as unknown as GlobalWithLisaoBase;
  const raw = (overrideBase ?? g.__LISAO_APP_BASE__ ?? DEFAULT_APP_ASSETS_BASE).trim();
  if (!raw) return DEFAULT_APP_ASSETS_BASE;
  const normalized = raw.endsWith('/') ? raw : `${raw}/`;
  // Resolve relative bases (e.g. `../app/`) against the current page URL (`location.href`),
  // NEVER against `location.origin`, so sub-path deployments like `/voxfigura/lisao/` stay under `/voxfigura/app/`.
  if (!/^https?:\/\//iu.test(normalized) && !normalized.startsWith('/')) {
    const href = g.location?.href;
    if (href && /^https?:\/\//iu.test(href)) {
      const resolved = new URL(normalized, href).href;
      return resolved.endsWith('/') ? resolved : `${resolved}/`;
    }
  }
  return normalized;
}

/** Resolve a manifest-relative path against `appAssetsBase` in browser, Worker, or Node. */
export function resolveAppAssetUrl(relativePath: string, appBase?: string): string {
  const base = resolveAppAssetsBase(appBase);
  const rel = relativePath.replace(/^\/+/u, '');
  if (/^https?:\/\//iu.test(base)) {
    return new URL(rel, base).href;
  }
  const g = globalThis as unknown as GlobalWithLisaoBase;
  const href = g.location?.href;
  if (href && /^https?:\/\//iu.test(href)) {
    return new URL(rel, new URL(base, href)).href;
  }
  const origin = g.location?.origin;
  if (origin && origin !== 'null' && /^https?:\/\//iu.test(origin)) {
    return new URL(rel, new URL(base, origin)).href;
  }
  return `${base}${rel}`;
}

function cacheKeyUrl(assetUrl: string, sha256: string): string {
  if (!sha256) return assetUrl;
  const sep = assetUrl.includes('?') ? '&' : '?';
  return `${assetUrl}${sep}sha256=${encodeURIComponent(sha256)}`;
}

function memoryKey(assetUrl: string, sha256: string): string {
  return `${assetUrl}#${sha256}`;
}

function createCombinedSignal(timeoutMs: number, callerSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('ASSET_FETCH_TIMEOUT')), timeoutMs);
  const onCallerAbort = () => ctrl.abort(callerSignal?.reason ?? new Error('ABORTED'));
  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timer);
      ctrl.abort(callerSignal.reason ?? new Error('ABORTED'));
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }
  return {
    signal: ctrl.signal,
    cleanup: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    },
  };
}

function mergeChunks(chunks: readonly Uint8Array[], totalLength: number): Uint8Array<ArrayBuffer> {
  const merged = new Uint8Array(new ArrayBuffer(totalLength));
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function copyToArrayBufferBackedBytes(source: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(source.byteLength));
  copy.set(source);
  return copy;
}

/** Pure-TS SHA-256 fallback for environments without WebCrypto `crypto.subtle` (e.g., plain HTTP LAN). */
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256FallbackHex(data: Uint8Array): string {
  const len = data.byteLength;
  const bitLenHi = Math.floor(len / 0x20000000);
  const bitLenLo = (len << 3) >>> 0;
  const paddedLen = (((len + 9 + 63) >> 6) << 6);
  const buf = new Uint8Array(paddedLen);
  buf.set(data);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, '0')).join('');
}

/** Compute lowercase hex SHA-256 digest of a byte array. */
export async function computeSha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  if (typeof globalThis.crypto?.subtle?.digest === 'function') {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  return sha256FallbackHex(bytes);
}

async function verifyAssetBytes(
  assetId: string,
  asset: Pick<LabBrowserAsset, 'bytes' | 'sha256'>,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  if (asset.bytes > 0 && bytes.byteLength !== asset.bytes) {
    throw new Error(`${assetId} 文件大小校验失败（期望 ${asset.bytes} B，实际 ${bytes.byteLength} B）`);
  }
  if (asset.sha256) {
    const actual = await computeSha256Hex(bytes);
    if (actual !== asset.sha256.toLowerCase()) {
      throw new Error(`${assetId} SHA-256 校验失败`);
    }
  }
  return bytes;
}

async function openAssetCache(): Promise<Cache | undefined> {
  const g = globalThis as unknown as GlobalWithLisaoBase;
  if (!g.caches || typeof g.caches.open !== 'function') return undefined;
  try {
    return await g.caches.open(LISAO_MODEL_CACHE_NAME);
  } catch {
    return undefined;
  }
}

/** Fetch and cache `${appAssetsBase}browser-models/manifest.json`. */
export function loadLabAssetManifest(appBase?: string, signal?: AbortSignal): Promise<LabAssetManifest> {
  const base = resolveAppAssetsBase(appBase);
  const existing = manifestCache.get(base);
  if (existing) return existing;

  const url = resolveAppAssetUrl('browser-models/manifest.json', base);
  const pending = (async (): Promise<LabAssetManifest> => {
    const { signal: combined, cleanup } = createCombinedSignal(MANIFEST_TIMEOUT_MS, signal);
    try {
      const resp = await fetch(url, { signal: combined, cache: 'no-cache' });
      if (!resp.ok) {
        throw new Error(`模型清单加载失败（HTTP ${resp.status} · ${url}）`);
      }
      const parsed = (await resp.json()) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('模型清单格式无效');
      }
      return parsed as LabAssetManifest;
    } finally {
      cleanup();
    }
  })().catch((error) => {
    manifestCache.delete(base);
    throw error;
  });

  manifestCache.set(base, pending);
  return pending;
}

async function readResponseWithProgress(
  assetId: string,
  response: Response,
  expectedBytes: number,
  notify: (progress: LabAssetDownloadProgress) => void,
): Promise<Uint8Array<ArrayBuffer>> {
  const headerLen = Number(response.headers.get('content-length'));
  const totalBytes = Number.isFinite(headerLen) && headerLen > 0 ? headerLen : Math.max(0, expectedBytes);
  const reader = response.body?.getReader();
  if (!reader) {
    notify({ assetId, loadedBytes: 0, totalBytes, cached: false });
    const bytes = new Uint8Array(await response.arrayBuffer());
    notify({ assetId, loadedBytes: bytes.byteLength, totalBytes: Math.max(totalBytes, bytes.byteLength), cached: false });
    return bytes;
  }
  const chunks: Uint8Array[] = [];
  let loadedBytes = 0;
  let lastNotifyAt = 0;
  notify({ assetId, loadedBytes: 0, totalBytes, cached: false });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      chunks.push(value);
      loadedBytes += value.byteLength;
      const now = Date.now();
      if (now - lastNotifyAt >= PROGRESS_THROTTLE_MS) {
        lastNotifyAt = now;
        notify({ assetId, loadedBytes, totalBytes: Math.max(totalBytes, loadedBytes), cached: false });
      }
    }
  } finally {
    reader.releaseLock();
  }
  const merged = mergeChunks(chunks, loadedBytes);
  notify({ assetId, loadedBytes: merged.byteLength, totalBytes: Math.max(totalBytes, merged.byteLength), cached: false });
  return merged;
}

/**
 * Download (or read from Cache API / in-memory store) and SHA-256 verify a manifest asset.
 * Safe to invoke concurrently across main thread and multiple parallel Web Workers.
 */
export async function loadLabAssetBytes(
  assetId: string,
  options: LoadLabAssetOptions = {},
): Promise<Uint8Array<ArrayBuffer>> {
  options.signal?.throwIfAborted();
  const base = resolveAppAssetsBase(options.appBase);
  const manifest = await loadLabAssetManifest(base, options.signal);
  options.signal?.throwIfAborted();

  const asset = manifest[assetId];
  if (!asset) {
    throw new Error(`模型清单中未找到资源 ${assetId}`);
  }

  const assetUrl = resolveAppAssetUrl(asset.path, base);
  const memKey = memoryKey(assetUrl, asset.sha256);

  // 1. Fast in-memory hit (zero copy needed except returning safe view)
  const memHit = memoryAssetCache.get(memKey);
  if (memHit) {
    options.onProgress?.({
      assetId,
      loadedBytes: memHit.byteLength,
      totalBytes: memHit.byteLength,
      cached: true,
    });
    return copyToArrayBufferBackedBytes(memHit);
  }

  // 2. Cache API hit shared across main thread & parallel Web Workers
  const cache = await openAssetCache();
  const cKey = cacheKeyUrl(assetUrl, asset.sha256);
  if (cache) {
    try {
      const cachedResp = await cache.match(cKey);
      if (cachedResp) {
        const cachedBytes = new Uint8Array(await cachedResp.arrayBuffer());
        try {
          const verified = await verifyAssetBytes(assetId, asset, cachedBytes);
          memoryAssetCache.set(memKey, verified);
          options.onProgress?.({
            assetId,
            loadedBytes: verified.byteLength,
            totalBytes: verified.byteLength,
            cached: true,
          });
          return copyToArrayBufferBackedBytes(verified);
        } catch {
          await cache.delete(cKey).catch(() => false);
        }
      }
    } catch {
      // Ignore Cache API read errors and fall through to network fetch.
    }
  }

  // 3. Single-flight network download within the current JS context
  const existingFlight = inFlightDownloads.get(memKey);
  if (existingFlight) {
    if (options.onProgress) existingFlight.listeners.add(options.onProgress);
    try {
      const bytes = await existingFlight.promise;
      return copyToArrayBufferBackedBytes(bytes);
    } finally {
      if (options.onProgress) existingFlight.listeners.delete(options.onProgress);
    }
  }

  const listeners = new Set<(progress: LabAssetDownloadProgress) => void>();
  if (options.onProgress) listeners.add(options.onProgress);
  const notifyAll = (progress: LabAssetDownloadProgress) => {
    for (const listener of listeners) {
      try {
        listener(progress);
      } catch {
        // Ignore observer errors so downloads are never interrupted.
      }
    }
  };

  const downloadPromise = (async (): Promise<Uint8Array<ArrayBuffer>> => {
    const { signal: combined, cleanup } = createCombinedSignal(DOWNLOAD_TIMEOUT_MS, options.signal);
    try {
      const resp = await fetch(assetUrl, { signal: combined });
      if (!resp.ok) {
        throw new Error(`${assetId} 下载失败（HTTP ${resp.status}）`);
      }
      const rawBytes = await readResponseWithProgress(assetId, resp, asset.bytes, notifyAll);
      const verified = await verifyAssetBytes(assetId, asset, rawBytes);
      memoryAssetCache.set(memKey, verified);
      if (cache) {
        await cache
          .put(
            cKey,
            new Response(verified, {
              headers: {
                'Content-Type': 'application/octet-stream',
                'X-VoxFigura-Sha256': asset.sha256,
              },
            }),
          )
          .catch(() => undefined);
      }
      return verified;
    } finally {
      cleanup();
      inFlightDownloads.delete(memKey);
    }
  })();

  inFlightDownloads.set(memKey, { promise: downloadPromise, listeners });
  const bytes = await downloadPromise;
  return copyToArrayBufferBackedBytes(bytes);
}

/** Download, verify, and parse a UTF-8 JSON manifest asset. */
export async function loadLabAssetJson<T = unknown>(
  assetId: string,
  options: LoadLabAssetOptions = {},
): Promise<T> {
  const bytes = await loadLabAssetBytes(assetId, options);
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

/** Preload and verify a batch of manifest assets in parallel. */
export async function preloadLabAssets(
  assetIds: readonly string[],
  options: LoadLabAssetOptions = {},
): Promise<Record<string, Uint8Array<ArrayBuffer>>> {
  const entries = await Promise.all(
    assetIds.map(async (id) => [id, await loadLabAssetBytes(id, options)] as const),
  );
  return Object.fromEntries(entries);
}

function float32LE(bytes: Uint8Array): Float32Array {
  if (bytes.byteLength % 4 !== 0) {
    throw new Error('参考声纹浮点资源字节长度无效');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Float32Array.from({ length: bytes.byteLength / 4 }, (_, i) => view.getFloat32(i * 4, true));
}

function decodeBase64Bytes(encoded: string): Uint8Array<ArrayBuffer> {
  const bin = atob(encoded);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function normalizeSpeakerEmbedding(values: Float32Array): Float32Array {
  if (values.length !== SPEAKER_EMBEDDING_WIDTH) {
    throw new Error(`参考声纹维度无效（期望 ${SPEAKER_EMBEDDING_WIDTH}，实际 ${values.length}）`);
  }
  let sumSq = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) {
      throw new Error('参考声纹包含非有限数值');
    }
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm < 1e-6) {
    throw new Error('参考声纹 L2 范数过小，无法归一化');
  }
  const unit = new Float32Array(SPEAKER_EMBEDDING_WIDTH);
  for (let i = 0; i < SPEAKER_EMBEDDING_WIDTH; i++) {
    unit[i] = values[i] / norm;
  }
  return unit;
}

/**
 * Load and L2-normalize the 512-dim speaker embedding for `'male'` or `'female'`
 * (matches `src/data/browser-synthesis.ts`).
 */
export async function loadSpeakerEmbedding(
  voice: 'male' | 'female',
  appBase?: string,
  options: Omit<LoadLabAssetOptions, 'appBase'> = {},
): Promise<Float32Array> {
  const assetId = voice === 'female' ? 'synthesis-female-embedding' : 'synthesis-preview-embedding';
  const bytes = await loadLabAssetBytes(assetId, { ...options, appBase });
  if (bytes.byteLength === SPEAKER_EMBEDDING_WIDTH * 4) {
    return normalizeSpeakerEmbedding(float32LE(bytes));
  }
  const profile = JSON.parse(new TextDecoder().decode(bytes)) as {
    embedding?: number[];
    embedding_fp32_b64?: string;
    embedding_fp16_b64?: string;
  };
  if (profile.embedding_fp16_b64) {
    const raw = decodeBase64Bytes(profile.embedding_fp16_b64);
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const vals = Float32Array.from({ length: raw.byteLength / 2 }, (_, i) => {
      const half = view.getUint16(i * 2, true);
      const exponent = (half >> 10) & 31;
      const fraction = (half & 1023) / 1024;
      const sign = half & 0x8000 ? -1 : 1;
      if (exponent === 31) return Number.NaN;
      return sign * 2 ** (exponent ? exponent - 15 : -14) * (fraction + (exponent ? 1 : 0));
    });
    return normalizeSpeakerEmbedding(vals);
  }
  if (profile.embedding_fp32_b64) {
    return normalizeSpeakerEmbedding(float32LE(decodeBase64Bytes(profile.embedding_fp32_b64)));
  }
  return normalizeSpeakerEmbedding(Float32Array.from(profile.embedding ?? []));
}

/**
 * Encode mono float samples into a standard 44-byte RIFF/WAVE 16-bit PCM ArrayBuffer.
 * Peak-normalizes to `0.80` by default (matching VoxFigura `PEAK_AUDIO_TARGET`).
 */
export function encodeMonoWavBuffer(
  samples: Float32Array,
  sampleRate: number = SAMPLE_RATE_HZ,
  options: EncodeMonoWavOptions = {},
): ArrayBuffer {
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) {
    throw new RangeError(`WAV sampleRate (${sampleRate}) 须为 8000–192000 之间的整数 Hz`);
  }
  const targetPeak = options.targetPeak ?? DEFAULT_WAV_PEAK_TARGET;
  if (!Number.isFinite(targetPeak) || targetPeak <= 0 || targetPeak > 1) {
    throw new RangeError(`WAV targetPeak (${targetPeak}) 须在 (0, 1] 范围内`);
  }
  const shouldNormalize = options.normalize !== false;

  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    if (!Number.isFinite(v)) continue;
    const abs = Math.abs(v);
    if (abs > peak) peak = abs;
  }
  const gain = shouldNormalize && peak >= MIN_NORMALIZE_PEAK ? targetPeak / peak : 1;

  const dataByteLength = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM audio format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const raw = samples[i];
    const scaled = Number.isFinite(raw) ? raw * gain : 0;
    const clamped = scaled < -1 ? -1 : scaled > 1 ? 1 : scaled;
    const pcm = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(offset, Math.max(-32768, Math.min(32767, pcm)), true);
    offset += 2;
  }
  return buffer;
}

/** Clear in-memory manifest and asset caches (useful for unit tests). */
export function clearLabAssetMemoryCache(): void {
  manifestCache.clear();
  memoryAssetCache.clear();
  inFlightDownloads.clear();
}
