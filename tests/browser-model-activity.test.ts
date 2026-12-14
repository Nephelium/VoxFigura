import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyBrowserModelActivityEvent,
  browserModelPreloadState,
  browserModelStatusSummary,
  formatSpeedLabel,
  resetBrowserModelActivityForTest,
} from '@/data/browser-model-activity';
import { raceDualMirrors, resetPreferredMirrorForTest } from '@/data/browser-models';

describe('browser model preload telemetry and mirror sync', () => {
  afterEach(() => {
    resetBrowserModelActivityForTest();
    resetPreferredMirrorForTest();
    vi.restoreAllMocks();
  });

  it('tracks preload plan, live progress, speed, and active mirror route', () => {
    expect(formatSpeedLabel(0)).toBe('测速中…');
    expect(formatSpeedLabel(512 * 1024)).toBe('512 KB/s');
    expect(formatSpeedLabel(2.5 * 1024 * 1024)).toBe('2.50 MB/s');

    applyBrowserModelActivityEvent({
      type: 'preload-plan',
      items: {
        'Text2Prosody-Lite': { bytes: 4_000_000, cached: true },
        'Tract2Vox-Lite': { bytes: 16_000_000, cached: false },
      },
      ready: false,
    });
    expect(browserModelPreloadState.value.planned).toBe(true);
    expect(browserModelPreloadState.value.allInitiallyCached).toBe(false);
    expect(browserModelPreloadState.value.pct).toBe(20);

    applyBrowserModelActivityEvent({
      type: 'mirror',
      mirrorId: 'domestic',
      label: '国内镜像（phonetictoolbox.com）',
    });
    expect(browserModelPreloadState.value.mirrorId).toBe('domestic');
    expect(browserModelPreloadState.value.mirrorLabel).toContain('国内镜像');

    applyBrowserModelActivityEvent({
      type: 'download',
      id: 'Tract2Vox-Lite',
      loadedBytes: 8_000_000,
      totalBytes: 16_000_000,
    });
    expect(browserModelPreloadState.value.pct).toBe(60);
    expect(browserModelStatusSummary.value.detail).toContain('国内镜像');

    applyBrowserModelActivityEvent({ type: 'done', id: 'Tract2Vox-Lite' });
    applyBrowserModelActivityEvent({
      type: 'preload-plan',
      items: {
        'Text2Prosody-Lite': { bytes: 4_000_000, cached: true },
        'Tract2Vox-Lite': { bytes: 16_000_000, cached: true },
      },
      ready: true,
    });
    expect(browserModelPreloadState.value.ready).toBe(true);
    expect(browserModelPreloadState.value.pct).toBe(100);
    expect(browserModelPreloadState.value.allInitiallyCached).toBe(true);
  });

  it('does not pin global mirror on small <256 KiB assets and switches mirror label immediately on 404 fallback', async () => {
    const origSelf = (globalThis as { self?: unknown }).self;
    const origWindow = (globalThis as { window?: unknown }).window;
    const origDocument = (globalThis as { document?: unknown }).document;
    (globalThis as { self?: unknown }).self = { location: { hostname: 'nephelium.github.io', origin: 'https://nephelium.github.io' } };
    (globalThis as { window?: unknown }).window = {};
    (globalThis as { document?: unknown }).document = {};

    try {
      const tinyPayload = new Uint8Array(4096);
      const largePayload = new Uint8Array(300_000);
      let mirrorDuringBackupFetch = '';

      const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('tiny.json')) {
          if (url.includes('phonetictoolbox.com')) {
            return new Response(tinyPayload, { status: 200, headers: { 'content-length': String(tinyPayload.byteLength) } });
          }
          await new Promise((r) => setTimeout(r, 30));
          return new Response(tinyPayload, { status: 200, headers: { 'content-length': String(tinyPayload.byteLength) } });
        }
        if (url.includes('shared-large.onnx')) {
          // Both exist: domestic finishes immediately so global mirror pins to domestic.
          if (url.includes('phonetictoolbox.com')) {
            return new Response(largePayload, { status: 200, headers: { 'content-length': String(largePayload.byteLength) } });
          }
          await new Promise((r) => setTimeout(r, 40));
          return new Response(largePayload, { status: 200, headers: { 'content-length': String(largePayload.byteLength) } });
        }
        if (url.includes('m33-new.onnx')) {
          if (url.includes('phonetictoolbox.com')) {
            return new Response(null, { status: 404 });
          }
          mirrorDuringBackupFetch = browserModelPreloadState.value.mirrorId;
          return new Response(largePayload, { status: 200, headers: { 'content-length': String(largePayload.byteLength) } });
        }
        return new Response(null, { status: 404 });
      });

      // 1. Small file succeeding on domestic must NOT pin global mirror.
      await raceDualMirrors('tiny-meta', { path: 'browser-models/tiny.json', bytes: tinyPayload.byteLength, sha256: '' });
      expect(browserModelPreloadState.value.mirrorId).toBe('auto');

      // 2. Large file succeeding on domestic pins domestic.
      await raceDualMirrors('shared-large', { path: 'browser-models/shared-large.onnx', bytes: largePayload.byteLength, sha256: '' });
      expect(browserModelPreloadState.value.mirrorId).toBe('domestic');

      // 3. Subsequent large M33 file 404s on domestic -> mirror badge switches to github BEFORE backup fetch runs.
      const bytes = await raceDualMirrors('m33-new', { path: 'browser-models/m33-new.onnx', bytes: largePayload.byteLength, sha256: '' });
      expect(bytes.byteLength).toBe(largePayload.byteLength);
      expect(mirrorDuringBackupFetch).toBe('github');
      expect(browserModelPreloadState.value.mirrorId).toBe('github');
      expect(fetchMock).toHaveBeenCalled();

      // 4. SHA-256 mismatch on pinned mirror must NOT stay pinned and falls back cleanly to verified backup.
      const goodPayload = new Uint8Array(300_000).fill(0x5a);
      const badPayload = new Uint8Array(300_000).fill(0x00);
      const digest = await crypto.subtle.digest('SHA-256', goodPayload);
      const goodSha256 = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
      fetchMock.mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('nephelium.github.io')) {
          return new Response(badPayload, { status: 200, headers: { 'content-length': String(badPayload.byteLength) } });
        }
        return new Response(goodPayload, { status: 200, headers: { 'content-length': String(goodPayload.byteLength) } });
      });
      const verifiedBytes = await raceDualMirrors('sha-check', {
        path: 'browser-models/sha-check.onnx',
        bytes: goodPayload.byteLength,
        sha256: goodSha256,
      });
      expect(verifiedBytes[0]).toBe(0x5a);
      expect(browserModelPreloadState.value.mirrorId).toBe('domestic');
    } finally {
      (globalThis as { self?: unknown }).self = origSelf;
      (globalThis as { window?: unknown }).window = origWindow;
      (globalThis as { document?: unknown }).document = origDocument;
    }
  });
});
