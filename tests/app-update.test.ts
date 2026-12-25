import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { computed, nextTick, ref, watch } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkForAppUpdate,
  compareSemver,
  detectedIpRegion,
  dismissCurrentUpdate,
  dismissedVersion,
  hasUpdate,
  latestRelease,
  resetUpdateStateForTests,
  resolveChannelDownloadHref,
  resolvedUpdateSource,
  setUpdateSourceMode,
  updateError,
  updateModalOpen,
  updateSourceMode,
} from '../src/data/app-update';
import { renderMarkdown } from '../src/components/ai/markdown-render';
import { ONBOARDING_AUDIO_SLOTS } from '../src/data/onboarding-samples';
import {
  WEB_RELEASE_NOTES_SEEN_STORAGE_KEY,
  closeWebReleaseNotesModal,
  getBundledReleaseNotes,
  hasSeenWebReleaseNotes,
  isWebReleaseNotesAutoPending,
  maybeAutoOpenWebReleaseNotes,
  resetWebReleaseNotesStateForTests,
  resolveUpdateModalNotesMarkdown,
  webReleaseNotesModalOpen,
} from '../src/data/release-notes';

function makeStorageMock() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => {
      map.clear();
    },
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    get length() {
      return map.size;
    },
  };
}

describe('semver comparison', () => {
  it('compares major, minor, patch, and pre-release tags accurately', () => {
    expect(compareSemver('0.1.0', '0.1.0')).toBe(0);
    expect(compareSemver('v0.1.10', '0.1.2')).toBe(1);
    expect(compareSemver('0.1.2', '0.2.0')).toBe(-1);
    expect(compareSemver('1.0.0', '0.9.9')).toBe(1);
    expect(compareSemver('0.2.0-beta.1', '0.2.0')).toBe(-1);
    expect(compareSemver('0.2.0', '0.2.0-beta.1')).toBe(1);
    expect(compareSemver('invalid', '0.1.0')).toBe(0);
  });
});

describe('app update check flow', () => {
  beforeEach(() => {
    resetUpdateStateForTests();
    vi.stubGlobal('window', {
      localStorage: makeStorageMock(),
    });
  });

  afterEach(() => {
    resetUpdateStateForTests();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('detects newer version, opens modal on silent check, and remembers dismissal', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        source: 'https://www.phonetictoolbox.com/voxfigura/updates/latest.json',
        manifest: {
          schema: 'voxfigura/update-manifest',
          channels: {
            public: {
              version: '1.3.0',
              released_at: '2026-12-26',
              title: 'VoxFigura 1.3.0',
              notes: ['新增功能测试'],
              download_url: 'https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-1.3.0.zip',
            },
          },
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const found = await checkForAppUpdate({ silent: true });
    expect(found).toBe(true);
    expect(hasUpdate.value).toBe(true);
    expect(latestRelease.value?.version).toBe('1.3.0');
    expect(updateModalOpen.value).toBe(true);
    expect(updateError.value).toBe('');

    dismissCurrentUpdate();
    expect(dismissedVersion.value).toBe('1.3.0');
    expect(updateModalOpen.value).toBe(false);

    // Silent check should not re-open dismissed version
    const foundAgain = await checkForAppUpdate({ silent: true });
    expect(foundAgain).toBe(true);
    expect(updateModalOpen.value).toBe(false);
  });

  it('reports no update when server version equals current version', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          ok: true,
          source: 'http://8.134.196.183/voxfigura/updates/latest.json',
          manifest: {
            schema: 'voxfigura/update-manifest',
            channels: {
              public: {
                version: '1.1.0',
              },
            },
          },
        }),
      }),
    );

    const found = await checkForAppUpdate({ silent: true });
    expect(found).toBe(false);
    expect(hasUpdate.value).toBe(false);
    expect(updateModalOpen.value).toBe(false);
  });

  it('supports manual source selection and static fallback to GitHub Releases API', async () => {
    setUpdateSourceMode('github', false);
    expect(updateSourceMode.value).toBe('github');

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/app/update-check')) {
        expect(url).toContain('source=github');
        return new Response('offline', { status: 502 });
      }
      if (url.includes('api.github.com/repos/Nephelium/VoxFigura/releases/latest')) {
        return {
          ok: true,
          json: async () => ({
            tag_name: 'v1.1.2',
            name: 'VoxFigura v1.1.2',
            published_at: '2026-12-12T10:00:00Z',
            body: '- 修复更新分流',
            html_url: 'https://github.com/Nephelium/VoxFigura/releases/tag/v1.1.2',
            assets: [
              {
                name: 'VoxFigura-1.1.2-public-win-x64.exe',
                browser_download_url: 'https://github.com/Nephelium/VoxFigura/releases/download/v1.1.2/VoxFigura-1.1.2-public-win-x64.exe',
              },
              {
                name: 'VoxFigura-1.1.2-friends-win-x64.exe',
                browser_download_url: 'https://github.com/Nephelium/VoxFigura/releases/download/v1.1.2/VoxFigura-1.1.2-friends-win-x64.exe',
              },
            ],
          }),
        } as unknown as Response;
      }
      return new Response('not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const found = await checkForAppUpdate({ silent: false });
    expect(found).toBe(true);
    expect(resolvedUpdateSource.value).toBe('github');
    expect(latestRelease.value?.version).toBe('1.1.2');
    expect(resolveChannelDownloadHref(latestRelease.value, 'github', 'github')).toBe(
      'https://github.com/Nephelium/VoxFigura/releases/download/v1.1.2/VoxFigura-1.1.2-public-win-x64.exe',
    );
  });

  it('tracks region and active channel source returned by proxy', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          ok: true,
          source: 'https://github.com/Nephelium/VoxFigura/releases',
          channel_source: 'github',
          region: 'global',
          manifest: {
            schema: 'voxfigura/update-manifest',
            channels: {
              public: {
                version: '1.1.5',
                download_url: 'https://github.com/Nephelium/VoxFigura/releases/download/v1.1.5/VoxFigura.exe',
                github_download_url: 'https://github.com/Nephelium/VoxFigura/releases/download/v1.1.5/VoxFigura.exe',
              },
            },
          },
        }),
      }),
    );

    const found = await checkForAppUpdate({ silent: false });
    expect(found).toBe(true);
    expect(detectedIpRegion.value).toBe('global');
    expect(resolvedUpdateSource.value).toBe('github');
    expect(
      resolveChannelDownloadHref(
        {
          version: '1.1.5',
          download_url: 'https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura.exe',
          github_download_url: 'https://github.com/Nephelium/VoxFigura/releases/download/v1.1.5/VoxFigura.exe',
        },
        'github',
        'server',
      ),
    ).toBe('https://github.com/Nephelium/VoxFigura/releases/download/v1.1.5/VoxFigura.exe');
    expect(
      resolveChannelDownloadHref(
        {
          version: '1.1.5',
          download_url: 'https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura.exe',
          github_download_url: 'https://github.com/Nephelium/VoxFigura/releases/download/v1.1.5/VoxFigura.exe',
        },
        'server',
        'server',
      ),
    ).toBe('https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura.exe');
  });

  it('auto-opens modal in silent auto mode when fallback picks newer release from server or GitHub with notes_markdown', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/app/update-check')) {
        return new Response('offline', { status: 502 });
      }
      if (url.includes('phonetictoolbox.com')) {
        return {
          ok: true,
          json: async () => ({
            schema: 'voxfigura/update-manifest',
            channels: {
              public: { version: '1.0.0' },
            },
          }),
        } as unknown as Response;
      }
      if (url.includes('api.github.com/repos/Nephelium/VoxFigura/releases/latest')) {
        return {
          ok: true,
          json: async () => ({
            tag_name: 'v1.3.0',
            name: 'VoxFigura v1.3.0',
            body: '## 新特性\n- 支持自动分流\n\n![预览图](https://github.com/Nephelium/VoxFigura/raw/main/preview.png)',
            html_url: 'https://github.com/Nephelium/VoxFigura/releases/tag/v1.3.0',
          }),
        } as unknown as Response;
      }
      return new Response('not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const found = await checkForAppUpdate({ silent: true });
    expect(found).toBe(true);
    expect(resolvedUpdateSource.value).toBe('github');
    expect(latestRelease.value?.version).toBe('1.3.0');
    expect(latestRelease.value?.notes_markdown).toContain('## 新特性');
    expect(updateModalOpen.value).toBe(true);
  });
});

describe('release notes markdown renderer', () => {
  it('renders headings, lists, links, HTTPS images, and blocks unsafe protocols/tags', () => {
    const md = [
      '## 更新亮点',
      '- 支持 **[查看仓库](https://github.com/Nephelium/VoxFigura)**',
      '![预览](https://github.com/Nephelium/VoxFigura/raw/main/shot.png)',
      '<img src="https://github.com/user-attachments/assets/abc" alt="gh" onerror="alert(1)" />',
      '![不安全](javascript:alert(1))',
      '![明文](http://example.com/a.png)',
      '<script>alert(1)</script>',
    ].join('\n');
    const html = renderMarkdown(md, { allowImages: true, allowLinks: true });
    expect(html).toContain('<h2 class="md-h md-h2">更新亮点</h2>');
    expect(html).toContain('href="https://github.com/Nephelium/VoxFigura"');
    expect(html).toContain('<img class="md-img" src="https://github.com/Nephelium/VoxFigura/raw/main/shot.png"');
    expect(html).toContain('<img class="md-img" src="https://github.com/user-attachments/assets/abc" alt="gh"');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('http://example.com');
    expect(html).not.toContain('onerror=');
    expect(html).not.toContain('<script>');
  });
});

describe('onboarding sample transcripts', () => {
  it('provides non-empty transcripts for all 3 onboarding MP3 slots', () => {
    expect(ONBOARDING_AUDIO_SLOTS.zh_spk_a.transcript.length).toBeGreaterThan(0);
    expect(ONBOARDING_AUDIO_SLOTS.zh_spk_b.transcript.length).toBeGreaterThan(0);
    expect(ONBOARDING_AUDIO_SLOTS.en_demo.transcript.length).toBeGreaterThan(0);
  });
});

describe('bundled v1.1.0 release notes & web one-time modal', () => {
  beforeEach(() => {
    resetWebReleaseNotesStateForTests();
    vi.stubGlobal('window', {
      localStorage: makeStorageMock(),
    });
  });

  afterEach(() => {
    resetWebReleaseNotesStateForTests();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('ships v1.1.0 release notes without thousand commas or CJK-ASCII spaces and renders cleanly', () => {
    const notes = getBundledReleaseNotes('1.1.0');
    expect(notes).not.toBeNull();
    const md = notes!.markdown;
    expect(md).not.toMatch(/\d,\d{3}/);
    expect(md).not.toMatch(/\bM(?:27|33)\b/);
    expect(md).not.toContain('哨音声');
    expect(md).toContain('600–3200 Hz`高音区');
    const plain = md.replace(/\*\*/g, '').replace(/`/g, '');
    expect(plain).not.toMatch(/[\u4e00-\u9fff][ \t]+[A-Za-z0-9]/);
    expect(plain).not.toMatch(/[A-Za-z0-9][ \t]+[\u4e00-\u9fff]/);
    const html = renderMarkdown(md, { allowImages: true, allowLinks: true });
    expect(html).toContain('<h2 class="md-h md-h2">首先，底层核心升级到了VoxFigura Core 2.2。</h2>');
    expect(html).toContain('href="https://github.com/osfans/MCPDict"');
    expect(html).toContain('href="https://www.phonetictoolbox.com/voxfigura/"');
    expect(html).toContain('<strong>');
  });

  it('resolves UpdateModal notes for app offline, older remote, current remote, and newer remote', () => {
    const bundled = getBundledReleaseNotes('1.1.0')!.markdown;

    // Offline / before fetch completes
    expect(
      resolveUpdateModalNotesMarkdown({ hasUpdate: false, latestRelease: null, currentVersion: '1.1.0' }),
    ).toBe(bundled);

    // Remote manifest still on older 1.0.2 must NOT leak old notes as current version
    expect(
      resolveUpdateModalNotesMarkdown({
        hasUpdate: false,
        latestRelease: { version: '1.0.2', notes_markdown: '旧版本说明' },
        currentVersion: '1.1.0',
      }),
    ).toBe(bundled);

    // Remote manifest on 1.1.0 without notes_markdown falls back to rich bundled notes
    expect(
      resolveUpdateModalNotesMarkdown({
        hasUpdate: false,
        latestRelease: { version: '1.1.0', notes: ['简短条目'] },
        currentVersion: '1.1.0',
      }),
    ).toBe(bundled);

    // Remote manifest on 1.1.0 with explicit notes_markdown takes precedence
    expect(
      resolveUpdateModalNotesMarkdown({
        hasUpdate: false,
        latestRelease: { version: '1.1.0', notes_markdown: '远端热修版说明' },
        currentVersion: '1.1.0',
      }),
    ).toBe('远端热修版说明');

    // Newer remote version 1.2.1 always displays the new version's notes
    expect(
      resolveUpdateModalNotesMarkdown({
        hasUpdate: true,
        latestRelease: { version: '1.2.1', notes_markdown: '新版本1.2.1说明' },
        currentVersion: '1.1.0',
      }),
    ).toBe('新版本1.2.1说明');
  });

  it('auto-opens web release notes modal exactly once on static web and never on desktop app', () => {
    // Desktop / local-engine app must NOT auto-open
    expect(maybeAutoOpenWebReleaseNotes({ isStaticWeb: false, version: '1.1.0' })).toBe(false);
    expect(webReleaseNotesModalOpen.value).toBe(false);
    expect(hasSeenWebReleaseNotes('1.1.0')).toBe(false);

    // Static web opens once and persists immediately
    expect(maybeAutoOpenWebReleaseNotes({ isStaticWeb: true, version: '1.1.0' })).toBe(true);
    expect(webReleaseNotesModalOpen.value).toBe(true);
    expect(window.localStorage.getItem(WEB_RELEASE_NOTES_SEEN_STORAGE_KEY)).toBe('1.1.0');
    expect(hasSeenWebReleaseNotes('1.1.0')).toBe(true);

    closeWebReleaseNotesModal();
    expect(webReleaseNotesModalOpen.value).toBe(false);

    // Subsequent visits / reloads on 1.1.0 must NOT re-open
    expect(maybeAutoOpenWebReleaseNotes({ isStaticWeb: true, version: '1.1.0' })).toBe(false);
    expect(webReleaseNotesModalOpen.value).toBe(false);
  });

  it('does not auto-open on web if localStorage cannot persist seen state', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => null,
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
      },
    });
    expect(isWebReleaseNotesAutoPending({ isStaticWeb: true, version: '1.1.0' })).toBe(true);
    expect(maybeAutoOpenWebReleaseNotes({ isStaticWeb: true, version: '1.1.0' })).toBe(false);
    expect(webReleaseNotesModalOpen.value).toBe(false);
    // Once attempted, pending must clear so onboarding tour is never permanently blocked.
    expect(isWebReleaseNotesAutoPending({ isStaticWeb: true, version: '1.1.0' })).toBe(false);
  });

  it('strictly serializes web release notes ahead of onboarding tour with zero overlap window', () => {
    // Verify v1.2.1 bundled release notes exist and render cleanly
    const v121 = getBundledReleaseNotes('1.2.1');
    expect(v121).not.toBeNull();
    expect(v121!.releasedAt).toBe('2026-12-26');
    expect(v121!.markdown).toContain('VoxFigura Core 2.3');
    expect(v121!.markdown).toContain('IPA2Tract-Lite v4.2');

    // Desktop never queues web release notes
    expect(isWebReleaseNotesAutoPending({ isStaticWeb: false, version: '1.2.1' })).toBe(false);

    // First static-web visit: pending=true blocks tour BEFORE release notes timer fires
    expect(isWebReleaseNotesAutoPending({ isStaticWeb: true, version: '1.2.1' })).toBe(true);
    expect(webReleaseNotesModalOpen.value).toBe(false);

    // Release notes opens: modal=true continues blocking tour seamlessly
    expect(maybeAutoOpenWebReleaseNotes({ isStaticWeb: true, version: '1.2.1' })).toBe(true);
    expect(webReleaseNotesModalOpen.value).toBe(true);
    expect(isWebReleaseNotesAutoPending({ isStaticWeb: true, version: '1.2.1' })).toBe(false);

    // User closes release notes: both modal and pending are false -> tour may now start
    closeWebReleaseNotesModal();
    expect(webReleaseNotesModalOpen.value).toBe(false);
    expect(isWebReleaseNotesAutoPending({ isStaticWeb: true, version: '1.2.1' })).toBe(false);

    // Verify App.vue gates onboarding on hasBlockingModalForTour (including pending release notes)
    // and pauses any active tour immediately if a blocking modal opens.
    const appSrc = readFileSync(resolve(__dirname, '../src/App.vue'), 'utf8');
    expect(appSrc).toContain('isWebReleaseNotesAutoPending()');
    expect(appSrc).toContain('hasBlockingModalForTour');
    expect(appSrc).toMatch(/if\s*\(!booted\s*\|\|\s*hasBlockingModalForTour\.value\)\s*\{[\s\S]*?onboarding\.pauseWithoutCompleting\(\)/);
  });

  it('reproduces the full Vue reactive startup timeline: offline notice -> release notes -> onboarding tour', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const startupBootCompleted = ref(false);
    const staticWebNoticeOpen = ref(false);
    const announcementModalOpen = ref(false);
    const tourActive = ref(false);
    const hasBlockingModalForTour = computed(
      () =>
        staticWebNoticeOpen.value
        || webReleaseNotesModalOpen.value
        || isWebReleaseNotesAutoPending({ isStaticWeb: true, version: '1.2.1' })
        || updateModalOpen.value
        || announcementModalOpen.value,
    );

    let autoReleaseNotesTimer: ReturnType<typeof setTimeout> | undefined;
    let autoTourTimer: ReturnType<typeof setTimeout> | undefined;

    const stopRel = watch(
      [startupBootCompleted, staticWebNoticeOpen, updateModalOpen, announcementModalOpen],
      ([booted, webNoticeOpen, updOpen, annOpen]) => {
        clearTimeout(autoReleaseNotesTimer);
        if (!booted || webNoticeOpen || updOpen || annOpen) return;
        autoReleaseNotesTimer = setTimeout(() => {
          if (staticWebNoticeOpen.value || updateModalOpen.value || announcementModalOpen.value) return;
          if (maybeAutoOpenWebReleaseNotes({ isStaticWeb: true, version: '1.2.1' })) {
            events.push('release-notes-opened');
          }
        }, 200);
      },
      { immediate: true },
    );

    const stopTour = watch(
      [startupBootCompleted, hasBlockingModalForTour],
      ([booted]) => {
        clearTimeout(autoTourTimer);
        if (!booted || hasBlockingModalForTour.value) {
          if (tourActive.value) {
            tourActive.value = false;
            events.push('tour-paused');
          }
          return;
        }
        autoTourTimer = setTimeout(() => {
          if (!startupBootCompleted.value || hasBlockingModalForTour.value) return;
          tourActive.value = true;
          events.push('tour-started');
        }, 280);
      },
      { immediate: true },
    );

    try {
      // 1. Startup completes & WebOfflineNoticeModal opens
      startupBootCompleted.value = true;
      staticWebNoticeOpen.value = true;
      await nextTick();
      vi.advanceTimersByTime(1000);
      expect(events).toEqual([]);
      expect(webReleaseNotesModalOpen.value).toBe(false);
      expect(tourActive.value).toBe(false);

      // 2. User closes WebOfflineNoticeModal -> ReleaseNotes opens first, tour MUST stay blocked
      staticWebNoticeOpen.value = false;
      await nextTick();
      vi.advanceTimersByTime(199);
      expect(webReleaseNotesModalOpen.value).toBe(false);
      expect(tourActive.value).toBe(false);

      vi.advanceTimersByTime(1); // 200ms -> release notes opens
      await nextTick();
      expect(webReleaseNotesModalOpen.value).toBe(true);
      expect(tourActive.value).toBe(false);
      expect(events).toEqual(['release-notes-opened']);

      // Even after waiting several seconds with release notes open, tour must NOT appear
      vi.advanceTimersByTime(5000);
      await nextTick();
      expect(tourActive.value).toBe(false);

      // 3. User closes ReleaseNotesModal -> tour starts 280ms later
      closeWebReleaseNotesModal();
      await nextTick();
      vi.advanceTimersByTime(279);
      expect(tourActive.value).toBe(false);

      vi.advanceTimersByTime(1); // 280ms
      await nextTick();
      expect(tourActive.value).toBe(true);
      expect(events).toEqual(['release-notes-opened', 'tour-started']);

      // 4. If user re-opens ReleaseNotesModal manually while tour is active -> tour pauses cleanly
      webReleaseNotesModalOpen.value = true;
      await nextTick();
      expect(tourActive.value).toBe(false);
      expect(events).toEqual(['release-notes-opened', 'tour-started', 'tour-paused']);

      // 5. Closing ReleaseNotesModal again -> tour resumes cleanly
      closeWebReleaseNotesModal();
      await nextTick();
      vi.advanceTimersByTime(280);
      await nextTick();
      expect(tourActive.value).toBe(true);
      expect(events).toEqual(['release-notes-opened', 'tour-started', 'tour-paused', 'tour-started']);
    } finally {
      clearTimeout(autoReleaseNotesTimer);
      clearTimeout(autoTourTimer);
      stopRel();
      stopTour();
      vi.useRealTimers();
    }
  });
});
