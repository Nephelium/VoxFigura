import { afterEach, describe, expect, it } from 'vitest';
import {
  applyBrowserModelActivityEvent,
  browserModelPreloadState,
  browserModelStatusSummary,
  formatSpeedLabel,
  resetBrowserModelActivityForTest,
} from '@/data/browser-model-activity';

describe('browser model preload telemetry and mirror sync', () => {
  afterEach(() => {
    resetBrowserModelActivityForTest();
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
});
