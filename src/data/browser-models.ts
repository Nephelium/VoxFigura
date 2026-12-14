import swiftUrl from '../../engine/model_bundle/ptb/resources/neural/swift-f0-0.3.0.onnx?url';
import { onBrowserMirrorSync, reportBrowserModelActivity } from './browser-model-activity';

const swiftAsset = {
  path: swiftUrl, bytes: 135090,
  sha256: '6385e8c2ebc3872e82c9ff5946228de44cd3be77a750ea53698b7dbfe94b0a22',
};

export interface BrowserAsset {
  path: string;
  bytes: number;
  sha256: string;
}

export const PUBLIC_MODEL_MIRRORS = [
  { id: 'domestic' as const, label: '国内镜像（phonetictoolbox.com）', baseUrl: 'https://www.phonetictoolbox.com/voxfigura/app/' },
  { id: 'github' as const, label: 'GitHub CDN（nephelium.github.io）', baseUrl: 'https://nephelium.github.io/VoxFigura/app/' },
];

type MirrorSpec = (typeof PUBLIC_MODEL_MIRRORS)[number];
type MirrorId = MirrorSpec['id'];

const PUBLIC_HOSTNAMES = new Set(['www.phonetictoolbox.com', 'phonetictoolbox.com', 'nephelium.github.io']);
// Small metadata/lexicon JSON files (< 256 KiB) can remain identical across model generations
// and succeed on an outdated mirror; only pin the global mirror choice on real >= 256 KiB payloads.
const MIRROR_PIN_MIN_BYTES = 262_144;

const base = () => new URL(import.meta.env.BASE_URL, self.location.origin);
const isPublicMirrorHost = () => typeof self !== 'undefined' && PUBLIC_HOSTNAMES.has(self.location?.hostname ?? '');

let preferredMirrorId: MirrorId | undefined;
onBrowserMirrorSync((mirrorId) => {
  preferredMirrorId = mirrorId;
});

export function resetPreferredMirrorForTest(): void {
  preferredMirrorId = undefined;
}

function setPreferredMirror(mirror: MirrorSpec): void {
  if (preferredMirrorId === mirror.id) return;
  preferredMirrorId = mirror.id;
  reportBrowserModelActivity({ type: 'mirror', mirrorId: mirror.id, label: mirror.label });
}

let catalogPromise: Promise<Record<string, BrowserAsset>> | undefined;

export function browserModelCatalog(): Promise<Record<string, BrowserAsset>> {
  catalogPromise ??= fetch(new URL('browser-models/manifest.json', base()), {
    signal: AbortSignal.timeout(30_000), cache: 'no-cache',
  }).then(async response => {
    if (!response.ok) throw new Error('网页模型清单读取失败 · HTTP ' + response.status);
    return { ...await response.json() as Record<string, BrowserAsset>, SwiftF0: swiftAsset };
  }).catch(error => {
    catalogPromise = undefined;
    throw error;
  });
  return catalogPromise;
}

function mergeChunks(chunks: Uint8Array[], loadedBytes: number): Uint8Array<ArrayBuffer> {
  const merged = new Uint8Array(loadedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function readResponseWithProgress(
  id: string,
  response: Response,
  expectedBytes: number,
  options?: {
    stallMinBytes?: number;
    stallAfterMs?: number;
    stallBps?: number;
    abortController?: AbortController;
  },
): Promise<Uint8Array<ArrayBuffer>> {
  const headerLen = Number(response.headers.get('content-length'));
  const totalBytes = Number.isFinite(headerLen) && headerLen > 0 ? headerLen : expectedBytes;
  const reader = response.body?.getReader();
  if (!reader) {
    reportBrowserModelActivity({ type: 'download', id, loadedBytes: 0, totalBytes });
    return new Uint8Array(await response.arrayBuffer());
  }
  const chunks: Uint8Array[] = [];
  let loadedBytes = 0;
  let lastReport = 0;
  const startedAt = Date.now();
  reportBrowserModelActivity({ type: 'download', id, loadedBytes: 0, totalBytes });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      chunks.push(value);
      loadedBytes += value.byteLength;
      const now = Date.now();
      if (
        options?.abortController &&
        options.stallMinBytes &&
        options.stallAfterMs &&
        options.stallBps &&
        totalBytes >= options.stallMinBytes &&
        now - startedAt >= options.stallAfterMs
      ) {
        const avgBps = loadedBytes / ((now - startedAt) / 1000);
        if (avgBps < options.stallBps && loadedBytes < totalBytes * 0.85) {
          options.abortController.abort(new Error('SLOW_MIRROR'));
          throw new Error('SLOW_MIRROR');
        }
      }
      if (now - lastReport >= 120) {
        lastReport = now;
        reportBrowserModelActivity({ type: 'download', id, loadedBytes, totalBytes });
      }
    }
  } finally {
    reader.releaseLock();
  }
  reportBrowserModelActivity({ type: 'download', id, loadedBytes, totalBytes });
  return mergeChunks(chunks, loadedBytes);
}

async function fetchFromMirror(
  id: string,
  assetPath: string,
  expectedBytes: number,
  mirror: MirrorSpec,
  detectSlow: boolean,
): Promise<Uint8Array<ArrayBuffer>> {
  const url = new URL(assetPath, mirror.baseUrl);
  const sameOrigin = url.origin === self.location.origin;
  const ctrl = new AbortController();
  const connectTimer = setTimeout(() => ctrl.abort(new Error('CONNECT_TIMEOUT')), 8000);
  const overallTimer = setTimeout(() => ctrl.abort(new Error('DOWNLOAD_TIMEOUT')), 180_000);
  try {
    const response = await fetch(url, {
      mode: sameOrigin ? 'same-origin' : 'cors',
      credentials: sameOrigin ? 'same-origin' : 'omit',
      signal: ctrl.signal,
    });
    clearTimeout(connectTimer);
    if (!response.ok) throw new Error(`${id} 下载失败 · HTTP ${response.status}`);
    return await readResponseWithProgress(id, response, expectedBytes, detectSlow ? {
      stallMinBytes: 1_048_576,
      stallAfterMs: 5_500,
      stallBps: 38_000,
      abortController: ctrl,
    } : undefined);
  } finally {
    clearTimeout(connectTimer);
    clearTimeout(overallTimer);
  }
}

async function verifyAssetBytes(
  id: string,
  asset: Pick<BrowserAsset, 'bytes' | 'sha256'>,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  if (asset.bytes > 0 && bytes.length !== asset.bytes) {
    throw new Error(`${id} 下载文件校验失败`);
  }
  if (asset.sha256) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    if (hex !== asset.sha256) {
      throw new Error(`${id} 下载文件校验失败`);
    }
  }
  return bytes;
}

export async function raceDualMirrors(id: string, asset: BrowserAsset): Promise<Uint8Array<ArrayBuffer>> {
  const hostOrder: MirrorSpec[] = self.location.hostname === 'nephelium.github.io'
    ? [PUBLIC_MODEL_MIRRORS[1], PUBLIC_MODEL_MIRRORS[0]]
    : [PUBLIC_MODEL_MIRRORS[0], PUBLIC_MODEL_MIRRORS[1]];
  const canPinMirror = asset.bytes >= MIRROR_PIN_MIN_BYTES;

  const primary = preferredMirrorId
    ? PUBLIC_MODEL_MIRRORS.find((m) => m.id === preferredMirrorId) ?? hostOrder[0]
    : undefined;
  if (primary) {
    const backup = PUBLIC_MODEL_MIRRORS.find((m) => m.id !== primary.id)!;
    try {
      const rawBytes = await fetchFromMirror(id, asset.path, asset.bytes, primary, true);
      const bytes = await verifyAssetBytes(id, asset, rawBytes);
      if (canPinMirror) setPreferredMirror(primary);
      return bytes;
    } catch {
      if (preferredMirrorId === primary.id) preferredMirrorId = undefined;
      // Immediately switch the reported mirror before starting the backup download so the UI
      // never mislabels a slow backup transfer under the mirror that just failed (e.g. HTTP 404 or checksum mismatch).
      reportBrowserModelActivity({ type: 'mirror', mirrorId: backup.id, label: backup.label });
      const rawBackup = await fetchFromMirror(id, asset.path, asset.bytes, backup, false);
      const verifiedBackup = await verifyAssetBytes(id, asset, rawBackup);
      if (canPinMirror) setPreferredMirror(backup);
      return verifiedBackup;
    }
  }

  // Initial unpinned download: race both mirrors concurrently until one clears ahead (>= 256 KiB lead or finishes).
  type LegState = {
    mirror: MirrorSpec;
    ctrl: AbortController;
    chunks: Uint8Array[];
    bytes: number;
    total: number;
    connected: boolean;
    done: boolean;
    failed: boolean;
    reader?: ReadableStreamDefaultReader<Uint8Array>;
  };

  const startedAt = Date.now();
  let lastReport = 0;
  let winner: LegState | undefined;
  const legs: LegState[] = hostOrder.map((mirror) => ({
    mirror,
    ctrl: new AbortController(),
    chunks: [],
    bytes: 0,
    total: asset.bytes,
    connected: false,
    done: false,
    failed: false,
  }));

  function reportBest() {
    const now = Date.now();
    if (now - lastReport < 120) return;
    lastReport = now;
    const bestBytes = Math.max(...legs.map((l) => l.bytes));
    const bestTotal = Math.max(asset.bytes, ...legs.map((l) => l.total));
    reportBrowserModelActivity({ type: 'download', id, loadedBytes: bestBytes, totalBytes: bestTotal });
  }

  function promote(chosen: LegState): LegState {
    if (winner) return winner;
    winner = chosen;
    if (canPinMirror) {
      reportBrowserModelActivity({ type: 'mirror', mirrorId: chosen.mirror.id, label: chosen.mirror.label });
    }
    for (const other of legs) {
      if (other !== chosen) other.ctrl.abort(new Error('SLOWER_MIRROR'));
    }
    return chosen;
  }

  async function runLeg(leg: LegState): Promise<LegState> {
    const other = legs.find((l) => l !== leg)!;
    const url = new URL(asset.path, leg.mirror.baseUrl);
    const sameOrigin = url.origin === self.location.origin;
    const connectTimer = setTimeout(() => leg.ctrl.abort(new Error('CONNECT_TIMEOUT')), 8000);
    const overallTimer = setTimeout(() => leg.ctrl.abort(new Error('DOWNLOAD_TIMEOUT')), 180_000);
    try {
      const response = await fetch(url, {
        mode: sameOrigin ? 'same-origin' : 'cors',
        credentials: sameOrigin ? 'same-origin' : 'omit',
        signal: leg.ctrl.signal,
      });
      clearTimeout(connectTimer);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      leg.connected = true;
      const hLen = Number(response.headers.get('content-length'));
      if (Number.isFinite(hLen) && hLen > 0) leg.total = hLen;
      if (!winner && other.failed) {
        promote(leg);
      }
      const reader = response.body?.getReader();
      if (!reader) {
        const buf = new Uint8Array(await response.arrayBuffer());
        leg.chunks.push(buf);
        leg.bytes = buf.byteLength;
        leg.done = true;
        return promote(leg);
      }
      leg.reader = reader;
      reportBest();
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          leg.done = true;
          return promote(leg);
        }
        if (!value?.byteLength) continue;
        leg.chunks.push(value);
        leg.bytes += value.byteLength;
        reportBest();
        const elapsed = Date.now() - startedAt;
        if (!winner && leg.bytes >= 262_144) {
          if (other.failed || (other.bytes < 65_536 && elapsed >= 1400) || leg.bytes >= other.bytes * 1.45) {
            promote(leg);
          }
        } else if (
          winner === leg &&
          asset.bytes >= 1_048_576 &&
          elapsed >= 6_000 &&
          leg.bytes < asset.bytes * 0.85 &&
          leg.bytes / (elapsed / 1000) < 38_000
        ) {
          leg.ctrl.abort(new Error('SLOW_MIRROR'));
          throw new Error('SLOW_MIRROR');
        }
      }
    } catch (err) {
      leg.failed = true;
      if (!winner && other.connected) {
        promote(other);
      }
      throw err;
    } finally {
      clearTimeout(connectTimer);
      clearTimeout(overallTimer);
      try { leg.reader?.releaseLock(); } catch { /* ignore */ }
    }
  }

  try {
    const winningLeg = await Promise.any(legs.map((leg) => runLeg(leg)));
    reportBrowserModelActivity({ type: 'download', id, loadedBytes: winningLeg.bytes, totalBytes: winningLeg.total });
    const bytes = await verifyAssetBytes(id, asset, mergeChunks(winningLeg.chunks, winningLeg.bytes));
    if (canPinMirror) setPreferredMirror(winningLeg.mirror);
    return bytes;
  } catch (err) {
    if (!winner) throw err;
    const backup = hostOrder.find((m) => m.id !== winner!.mirror.id) ?? hostOrder[1];
    reportBrowserModelActivity({ type: 'mirror', mirrorId: backup.id, label: backup.label });
    const rawBackup = await fetchFromMirror(id, asset.path, asset.bytes, backup, false);
    const verifiedBackup = await verifyAssetBytes(id, asset, rawBackup);
    if (canPinMirror) setPreferredMirror(backup);
    return verifiedBackup;
  }
}

const CUSTOM_MODEL_CACHE = 'voxfigura-custom-models-v1';
const HOTPLUG_CHANNEL_NAME = 'voxfigura:browser-model-hotplug';

function customModelUrl(id: string): URL {
  return new URL(`__voxfigura_custom_model__/${encodeURIComponent(id)}`, self.location.origin);
}

export function notifyBrowserModelHotplug(id: string): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel(HOTPLUG_CHANNEL_NAME);
    ch.postMessage({ type: 'reset-session', id });
    ch.close();
  } catch {
    // ignore closed/unsupported BroadcastChannel
  }
}

export async function readCustomBrowserModelInfo(id: string): Promise<{ filename: string; bytes: number } | null> {
  if (!self.caches || !self.location?.origin) return null;
  try {
    const cache = await self.caches.open(CUSTOM_MODEL_CACHE);
    const resp = await cache.match(customModelUrl(id));
    if (!resp) return null;
    const rawName = resp.headers.get('X-Model-Filename') ?? `${id}.onnx`;
    let filename = rawName;
    try { filename = decodeURIComponent(rawName); } catch { /* keep raw */ }
    const bytes = Number(resp.headers.get('X-Model-Bytes')) || (await resp.clone().arrayBuffer()).byteLength;
    return { filename, bytes };
  } catch {
    return null;
  }
}

export async function installCustomBrowserModel(id: string, file: File): Promise<{ filename: string; bytes: number }> {
  if (!self.caches || !self.location?.origin) {
    throw new Error('当前浏览器环境不支持 Cache API 换模');
  }
  const buf = await file.arrayBuffer();
  if (!buf.byteLength) throw new Error('所选 ONNX 文件为空');
  const cache = await self.caches.open(CUSTOM_MODEL_CACHE);
  await cache.put(
    customModelUrl(id),
    new Response(buf, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Model-Filename': encodeURIComponent(file.name),
        'X-Model-Bytes': String(buf.byteLength),
      },
    }),
  );
  notifyBrowserModelHotplug(id);
  return { filename: file.name, bytes: buf.byteLength };
}

export async function removeCustomBrowserModel(id: string): Promise<void> {
  if (!self.caches || !self.location?.origin) return;
  const cache = await self.caches.open(CUSTOM_MODEL_CACHE);
  await cache.delete(customModelUrl(id)).catch(() => false);
  notifyBrowserModelHotplug(id);
}

export async function clearCachedBrowserModel(id: string): Promise<void> {
  const entry = await browserModelCacheEntry(id);
  if (entry) {
    await entry.cache.delete(entry.url).catch(() => false);
  }
  notifyBrowserModelHotplug(id);
}

async function fetchModelBytes(id: string): Promise<Uint8Array<ArrayBuffer>> {
  if (self.caches && self.location?.origin) {
    try {
      const customCache = await self.caches.open(CUSTOM_MODEL_CACHE);
      const customResp = await customCache.match(customModelUrl(id));
      if (customResp) {
        return new Uint8Array(await customResp.arrayBuffer());
      }
    } catch {
      // fall through to built-in model lookup
    }
  }
  const asset = id === 'SwiftF0' ? swiftAsset : (await browserModelCatalog())[id];
  if (!asset) throw new Error(id + ' 尚未配置在此网页版本中');
  const url = new URL(asset.path, base());
  if (url.origin !== self.location.origin) throw new Error('网页模型应从本站加载');
  const cache = await self.caches?.open('voxfigura-models-v1').catch(() => undefined);
  const cached = await cache?.match(url).catch(() => undefined);
  async function verifyRaw(bytes: Uint8Array<ArrayBuffer>) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    if (bytes.length !== asset.bytes || hex !== asset.sha256) throw new Error(id + ' 下载文件校验失败');
    return bytes;
  }
  if (cached) {
    try { return await verifyRaw(new Uint8Array(await cached.arrayBuffer())); }
    catch { await cache?.delete(url).catch(() => false); }
  }
  try {
    let rawBytes: Uint8Array<ArrayBuffer>;
    if (id !== 'SwiftF0' && isPublicMirrorHost()) {
      rawBytes = await raceDualMirrors(id, asset);
    } else {
      const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
      if (!response.ok) throw new Error(id + ' 下载失败 · HTTP ' + response.status);
      rawBytes = await readResponseWithProgress(id, response, asset.bytes);
    }
    const bytes = await verifyRaw(rawBytes);
    await cache?.put(url, new Response(bytes)).catch(() => undefined);
    return bytes;
  } finally {
    reportBrowserModelActivity({ type: 'done', id });
  }
}

const downloads = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();

export function browserModelBytes(id: string): Promise<Uint8Array<ArrayBuffer>> {
  const existing = downloads.get(id);
  if (existing) return existing;
  const request = fetchModelBytes(id).finally(() => downloads.delete(id));
  downloads.set(id, request);
  return request;
}

export async function browserModelCacheEntry(id: string): Promise<{ cache: Cache; url: URL; present: boolean } | undefined> {
  const asset = id === 'SwiftF0' ? swiftAsset : (await browserModelCatalog())[id];
  if (!asset || !self.caches) return undefined;
  const cache = await self.caches.open('voxfigura-models-v1');
  const url = new URL(asset.path, base());
  return { cache, url, present: Boolean(await cache.match(url)) };
}
