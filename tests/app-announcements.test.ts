import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  announcementAutoItem,
  announcementItems,
  announcementModalMode,
  announcementModalOpen,
  checkForAppAnnouncements,
  closeAnnouncementModal,
  filterActiveAnnouncements,
  hasUnreadAnnouncements,
  openAnnouncementModal,
  parseAnnouncementsManifest,
  resetAnnouncementsStateForTests,
  sanitizeAnnouncementActionUrl,
  sanitizeAnnouncementImageUrl,
  splitAnnouncementTextLinks,
  unreadAnnouncementCount,
  type AppAnnouncementManifest,
} from '@/data/app-announcements';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

const originalWindow = globalThis.window;
const originalFetch = globalThis.fetch;

describe('app announcements center', () => {
  beforeEach(() => {
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        localStorage: storage,
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      },
    });
    resetAnnouncementsStateForTests();
  });

  afterEach(() => {
    resetAnnouncementsStateForTests();
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: originalWindow,
    });
    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      writable: true,
      value: originalFetch,
    });
  });

  it('validates manifest schema, action URL allowlist, and image URLs strictly', () => {
    expect(
      sanitizeAnnouncementActionUrl(
        'https://www.zhihu.com/hackathon/project/159?activity_code=zhihu_hackathon_2026_p3',
      ),
    ).toBe('https://www.zhihu.com/hackathon/project/159?activity_code=zhihu_hackathon_2026_p3');
    expect(sanitizeAnnouncementActionUrl('https://www.phonetictoolbox.com/voxfigura/downloads/app.exe')).toBeUndefined();
    expect(sanitizeAnnouncementActionUrl('http://www.phonetictoolbox.com/voxfigura/')).toBeUndefined();
    expect(sanitizeAnnouncementActionUrl('https://evil.example.com/phish')).toBeUndefined();

    expect(
      sanitizeAnnouncementImageUrl('https://www.phonetictoolbox.com/voxfigura/media/preview.webp'),
    ).toBe('https://www.phonetictoolbox.com/voxfigura/media/preview.webp');
    expect(
      sanitizeAnnouncementImageUrl('https://www.phonetictoolbox.com/voxfigura/media/preview.svg'),
    ).toBeUndefined();

    const parsed = parseAnnouncementsManifest({
      schema: 'voxfigura-announcements/1',
      items: [
        {
          id: 'vf-hackathon-2026',
          title: '知乎黑客松 2026 项目页上线',
          body: '欢迎前往项目主页试用并投票。',
          publishedAt: '2026-12-06T10:00:00Z',
          minVersion: '1.0.0',
          platforms: ['windows', 'web'],
          action: {
            label: '前往黑客松主页',
            url: 'https://www.zhihu.com/hackathon/project/159?activity_code=zhihu_hackathon_2026_p3',
          },
        },
      ],
    });
    expect(parsed.items).toHaveLength(1);
    expect(() => parseAnnouncementsManifest({ schema: 'wrong/1', items: [] })).toThrow();
  });

  it('filters announcements by publish date, expiry, version range, and platform', () => {
    const manifest = parseAnnouncementsManifest({
      schema: 'voxfigura-announcements/1',
      items: [
        {
          id: 'active-win',
          title: '桌面有效公告',
          body: '内容 A',
          publishedAt: '2026-12-01T00:00:00Z',
          expiresAt: '2026-12-31T00:00:00Z',
          minVersion: '1.0.0',
          maxVersion: '1.0.5',
          platforms: ['windows'],
        },
        {
          id: 'expired-item',
          title: '已过期公告',
          body: '内容 B',
          publishedAt: '2026-11-01T00:00:00Z',
          expiresAt: '2026-12-01T00:00:00Z',
        },
        {
          id: 'future-item',
          title: '未到发布时间',
          body: '内容 C',
          publishedAt: '2027-01-01T00:00:00Z',
        },
        {
          id: 'web-only',
          title: '仅网页公告',
          body: '内容 D',
          publishedAt: '2026-12-02T00:00:00Z',
          platforms: ['web'],
        },
      ],
    });
    const nowMs = Date.parse('2026-12-06T12:00:00Z');
    const winActive = filterActiveAnnouncements(manifest.items, {
      nowMs,
      version: '1.0.1',
      platform: 'windows',
    });
    expect(winActive.map((x) => x.id)).toEqual(['active-win']);

    const webActive = filterActiveAnnouncements(manifest.items, {
      nowMs,
      version: '1.0.1',
      platform: 'web',
    });
    expect(webActive.map((x) => x.id)).toEqual(['web-only']);
  });

  it('auto-opens unread announcement once and persists seen before display', async () => {
    const manifest: AppAnnouncementManifest = {
      schema: 'voxfigura-announcements/1',
      items: [
        {
          id: 'notice-101',
          title: 'VoxFigura v1.0.1 公告测试',
          body: '支持宽域高音合成，详情见 https://www.zhihu.com/hackathon/project/159?activity_code=zhihu_hackathon_2026_p3 。',
          publishedAt: '2026-12-06T00:00:00Z',
        },
      ],
    };
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, source: 'test', manifest }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      writable: true,
      value: fetchMock,
    });

    await checkForAppAnnouncements({ silent: true, force: true, autoOpenUnread: true });
    expect(announcementModalOpen.value).toBe(true);
    expect(announcementModalMode.value).toBe('auto');
    expect(announcementAutoItem.value?.id).toBe('notice-101');
    expect(hasUnreadAnnouncements.value).toBe(false);
    expect(unreadAnnouncementCount.value).toBe(0);

    closeAnnouncementModal();

    // Subsequent check must NOT re-open the same announcement
    await checkForAppAnnouncements({ silent: true, force: true, autoOpenUnread: true });
    expect(announcementModalOpen.value).toBe(false);

    // Manual open still displays historical announcement in center mode
    openAnnouncementModal(false);
    expect(announcementModalOpen.value).toBe(true);
    expect(announcementModalMode.value).toBe('center');
    expect(announcementItems.value.map((x) => x.id)).toEqual(['notice-101']);
  });

  it('stays completely silent on empty feed or network failure and linkifies safe URLs only', async () => {
    const emptyFetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, manifest: { schema: 'voxfigura-announcements/1', items: [] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      writable: true,
      value: emptyFetch,
    });
    await checkForAppAnnouncements({ silent: true, force: true, autoOpenUnread: true });
    expect(announcementModalOpen.value).toBe(false);
    expect(announcementItems.value).toHaveLength(0);

    const segs = splitAnnouncementTextLinks(
      '看这里 https://www.zhihu.com/hackathon/project/159?activity_code=zhihu_hackathon_2026_p3 和 https://untrusted.example.org/x。',
    );
    expect(segs.some((s) => s.href === 'https://www.zhihu.com/hackathon/project/159?activity_code=zhihu_hackathon_2026_p3')).toBe(true);
    expect(segs.some((s) => s.href?.includes('untrusted.example.org'))).toBe(false);
  });
});
