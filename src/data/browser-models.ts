import swiftUrl from '../../engine/model_bundle/ptb/resources/neural/swift-f0-0.3.0.onnx?url';
import { reportBrowserModelActivity } from './browser-model-activity';

const swiftAsset = {
  path: swiftUrl, bytes: 135090,
  sha256: '6385e8c2ebc3872e82c9ff5946228de44cd3be77a750ea53698b7dbfe94b0a22',
};

export interface BrowserAsset {
  path: string;
  bytes: number;
  sha256: string;
}

const base = () => new URL(import.meta.env.BASE_URL, self.location.origin);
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

async function readResponseWithProgress(
  id: string,
  response: Response,
  expectedBytes: number,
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
  reportBrowserModelActivity({ type: 'download', id, loadedBytes: 0, totalBytes });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      chunks.push(value);
      loadedBytes += value.byteLength;
      const now = Date.now();
      if (now - lastReport >= 120) {
        lastReport = now;
        reportBrowserModelActivity({ type: 'download', id, loadedBytes, totalBytes });
      }
    }
  } finally {
    reader.releaseLock();
  }
  reportBrowserModelActivity({ type: 'download', id, loadedBytes, totalBytes });
  const merged = new Uint8Array(loadedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function fetchModelBytes(id: string): Promise<Uint8Array<ArrayBuffer>> {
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
    const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
    if (!response.ok) throw new Error(id + ' 下载失败 · HTTP ' + response.status);
    const bytes = await verifyRaw(await readResponseWithProgress(id, response, asset.bytes));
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
