import { computed, ref } from 'vue';
import { APP_VERSION } from '@/data/app-branding';
import { compareSemver, updateModalOpen } from '@/data/app-update';
import { webReleaseNotesModalOpen } from '@/data/release-notes';

export type AnnouncementPlatform = 'windows' | 'web';

export interface AppAnnouncementImage {
  src: string;
  alt: string;
}

export interface AppAnnouncementAction {
  label: string;
  url: string;
}

export interface AppAnnouncement {
  id: string;
  title: string;
  body: string;
  publishedAt: string;
  expiresAt?: string;
  minVersion?: string;
  maxVersion?: string;
  platforms?: AnnouncementPlatform[];
  action?: AppAnnouncementAction;
  images?: AppAnnouncementImage[];
}

export interface AppAnnouncementManifest {
  schema: 'voxfigura-announcements/1';
  items: AppAnnouncement[];
}

export interface AnnouncementTextSegment {
  text: string;
  href?: string;
}

export const ANNOUNCEMENTS_URL = 'https://www.phonetictoolbox.com/voxfigura/updates/announcements.json';

const MAX_MANIFEST_BYTES = 65_536;
const MAX_ITEMS = 20;
const SEEN_STORAGE_KEY = 'vc.announcements.seen.v1';
const CACHE_STORAGE_KEY = 'vc.announcements.feed.v1';
const FETCH_TIMEOUT_MS = 4_000;

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const VERSION_RE = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;
const CONTROL_CHAR_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const DANGEROUS_EXT_RE =
  /\.(?:exe|msi|msix|zip|7z|dmg|pkg|app|apk|ipa|mobileconfig|bat|cmd|ps1|sh)(?:\/|$)/i;
const IMAGE_EXT_RE = /\.(?:webp|png|jpe?g)$/i;

const ALLOWED_ACTION_HOSTS = new Set([
  'phonetictoolbox.com',
  'www.phonetictoolbox.com',
  'github.com',
  'nephelium.github.io',
  'zhihu.com',
  'www.zhihu.com',
  'b23.tv',
  'www.bilibili.com',
]);

const ALLOWED_IMAGE_HOSTS = new Set([
  'phonetictoolbox.com',
  'www.phonetictoolbox.com',
  'nephelium.github.io',
]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function isCleanText(v: unknown, maxLen: number): v is string {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= maxLen && !CONTROL_CHAR_RE.test(v);
}

function isIsoDateString(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(v)) {
    return false;
  }
  return Number.isFinite(Date.parse(v));
}

export function sanitizeAnnouncementActionUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048 || /[\s\\]/.test(value)) return undefined;
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    const path = decodeURIComponent(parsed.pathname);
    if (
      parsed.protocol !== 'https:'
      || !ALLOWED_ACTION_HOSTS.has(host)
      || parsed.port
      || parsed.username
      || parsed.password
      || /[\\\u0000-\u001f]/.test(path)
      || DANGEROUS_EXT_RE.test(path)
    ) {
      return undefined;
    }
    return parsed.href;
  } catch {
    return undefined;
  }
}

export function sanitizeAnnouncementImageUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048 || /[\s\\]/.test(value)) return undefined;
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    const path = decodeURIComponent(parsed.pathname);
    if (
      parsed.protocol !== 'https:'
      || !ALLOWED_IMAGE_HOSTS.has(host)
      || parsed.port
      || parsed.username
      || parsed.password
      || parsed.hash
      || /[\\\u0000-\u001f]/.test(path)
      || !IMAGE_EXT_RE.test(path)
    ) {
      return undefined;
    }
    return parsed.href;
  } catch {
    return undefined;
  }
}

export function parseAnnouncementsManifest(value: unknown): AppAnnouncementManifest {
  if (
    !isRecord(value)
    || value.schema !== 'voxfigura-announcements/1'
    || !Array.isArray(value.items)
    || value.items.length > MAX_ITEMS
  ) {
    throw new Error('Invalid announcements manifest');
  }
  const seenIds = new Set<string>();
  const items: AppAnnouncement[] = [];
  for (const raw of value.items) {
    if (
      !isRecord(raw)
      || typeof raw.id !== 'string'
      || !ID_RE.test(raw.id)
      || seenIds.has(raw.id)
      || !isCleanText(raw.title, 160)
      || !isCleanText(raw.body, 8000)
      || !isIsoDateString(raw.publishedAt)
    ) {
      throw new Error('Invalid announcement item');
    }
    const item: AppAnnouncement = {
      id: raw.id,
      title: raw.title.trim(),
      body: raw.body.trim(),
      publishedAt: raw.publishedAt,
    };
    seenIds.add(item.id);

    if (raw.expiresAt !== undefined) {
      if (!isIsoDateString(raw.expiresAt) || Date.parse(raw.expiresAt) <= Date.parse(item.publishedAt)) {
        throw new Error('Invalid announcement expiry');
      }
      item.expiresAt = raw.expiresAt;
    }

    for (const field of ['minVersion', 'maxVersion'] as const) {
      if (raw[field] !== undefined) {
        if (typeof raw[field] !== 'string' || !VERSION_RE.test(raw[field])) {
          throw new Error(`Invalid announcement ${field}`);
        }
        item[field] = raw[field];
      }
    }
    if (item.minVersion && item.maxVersion && compareSemver(item.minVersion, item.maxVersion) > 0) {
      throw new Error('Invalid announcement version range');
    }

    if (raw.platforms !== undefined) {
      if (
        !Array.isArray(raw.platforms)
        || raw.platforms.length === 0
        || raw.platforms.length > 2
        || raw.platforms.some((p) => p !== 'windows' && p !== 'web')
        || new Set(raw.platforms).size !== raw.platforms.length
      ) {
        throw new Error('Invalid announcement platforms');
      }
      item.platforms = [...raw.platforms] as AnnouncementPlatform[];
    }

    if (raw.action !== undefined) {
      if (!isRecord(raw.action) || !isCleanText(raw.action.label, 80)) {
        throw new Error('Invalid announcement action');
      }
      const href = sanitizeAnnouncementActionUrl(raw.action.url);
      if (!href) throw new Error('Invalid announcement action URL');
      item.action = { label: raw.action.label.trim(), url: href };
    }

    if (raw.images !== undefined) {
      if (!Array.isArray(raw.images) || raw.images.length === 0 || raw.images.length > 4) {
        throw new Error('Invalid announcement images');
      }
      item.images = raw.images.map((entry) => {
        if (!isRecord(entry) || !isCleanText(entry.alt, 160)) {
          throw new Error('Invalid announcement image metadata');
        }
        const src = sanitizeAnnouncementImageUrl(entry.src);
        if (!src) throw new Error('Invalid announcement image URL');
        return { src, alt: entry.alt.trim() };
      });
    }

    items.push(item);
  }
  return { schema: 'voxfigura-announcements/1', items };
}

export function currentAnnouncementPlatform(): AnnouncementPlatform {
  return typeof __APP_STATIC_WEB__ !== 'undefined' && __APP_STATIC_WEB__ ? 'web' : 'windows';
}

export function filterActiveAnnouncements(
  items: readonly AppAnnouncement[],
  options: { nowMs?: number; version?: string; platform?: AnnouncementPlatform } = {},
): AppAnnouncement[] {
  const nowMs = options.nowMs ?? Date.now();
  const version = options.version ?? APP_VERSION;
  const platform = options.platform ?? currentAnnouncementPlatform();
  return items
    .filter((item) => {
      if (Date.parse(item.publishedAt) > nowMs) return false;
      if (item.expiresAt && Date.parse(item.expiresAt) <= nowMs) return false;
      if (item.minVersion && compareSemver(version, item.minVersion) < 0) return false;
      if (item.maxVersion && compareSemver(version, item.maxVersion) > 0) return false;
      if (item.platforms && !item.platforms.includes(platform)) return false;
      return true;
    })
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}

export function splitAnnouncementTextLinks(text: string): AnnouncementTextSegment[] {
  const segments: AnnouncementTextSegment[] = [];
  const urlRe = /https:\/\/[^\s<>()[\]{}"'，。！？；：、]+/g;
  let lastIndex = 0;
  for (const match of text.matchAll(urlRe)) {
    const raw = match[0];
    const start = match.index ?? 0;
    if (start > lastIndex) {
      segments.push({ text: text.slice(lastIndex, start) });
    }
    const cleaned = raw.replace(/[.,;:!?~]+$/, '');
    const trailing = raw.slice(cleaned.length);
    const safeHref = sanitizeAnnouncementActionUrl(cleaned);
    if (safeHref) {
      segments.push({ text: cleaned, href: safeHref });
    } else {
      segments.push({ text: cleaned });
    }
    if (trailing) segments.push({ text: trailing });
    lastIndex = start + raw.length;
  }
  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex) });
  }
  return segments;
}

function readStorage(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(key, value);
    return window.localStorage.getItem(key) === value;
  } catch {
    return false;
  }
}

function loadSeenIds(): Set<string> {
  const seen = new Set<string>();
  const raw = readStorage(SEEN_STORAGE_KEY);
  if (!raw || raw.length > 200_000) return seen;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const id of parsed) {
        if (typeof id === 'string' && ID_RE.test(id)) seen.add(id);
      }
    }
  } catch {
    // Ignore corrupted local cache
  }
  return seen;
}

function loadCachedFeed(): AppAnnouncement[] {
  const raw = readStorage(CACHE_STORAGE_KEY);
  if (!raw || raw.length > MAX_MANIFEST_BYTES) return [];
  try {
    return parseAnnouncementsManifest(JSON.parse(raw)).items;
  } catch {
    return [];
  }
}

const rawFeedItems = ref<AppAnnouncement[]>(loadCachedFeed());
const seenIds = ref<Set<string>>(loadSeenIds());
let persistenceHealthy = true;

export const announcementModalOpen = ref(false);
export const announcementModalMode = ref<'center' | 'auto'>('center');
export const announcementAutoItem = ref<AppAnnouncement | null>(null);
export const announcementUnreadSnapshot = ref<string[]>([]);
export const announcementsLoading = ref(false);
export const announcementsLoaded = ref(false);
export const announcementsError = ref<string | null>(null);
export const announcementsLastCheckedAt = ref<number | null>(null);

export const announcementItems = computed<AppAnnouncement[]>(() =>
  filterActiveAnnouncements(rawFeedItems.value),
);

export const unreadAnnouncements = computed<AppAnnouncement[]>(() =>
  announcementItems.value.filter((item) => !seenIds.value.has(item.id)),
);

export const unreadAnnouncementCount = computed<number>(() => unreadAnnouncements.value.length);
export const hasUnreadAnnouncements = computed<boolean>(() => unreadAnnouncementCount.value > 0);

function persistSeenIds(next: Set<string>): boolean {
  const serialized = JSON.stringify([...next]);
  const ok = writeStorage(SEEN_STORAGE_KEY, serialized);
  if (!ok) {
    persistenceHealthy = false;
    return false;
  }
  seenIds.value = new Set(next);
  return true;
}

function markAnnouncementsSeen(ids: readonly string[]): boolean {
  if (!ids.length) return true;
  const merged = new Set(loadSeenIds());
  for (const existing of seenIds.value) merged.add(existing);
  for (const id of ids) {
    if (ID_RE.test(id)) merged.add(id);
  }
  return persistSeenIds(merged);
}

async function fetchJsonWithLimit(
  url: string,
  signal: AbortSignal,
  init: RequestInit,
): Promise<unknown> {
  const resp = await fetch(url, { ...init, signal });
  if (!resp.ok) return null;
  const contentLength = resp.headers.get('content-length');
  if (contentLength !== null && (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_MANIFEST_BYTES)) {
    return null;
  }
  const text = await resp.text();
  if (new TextEncoder().encode(text).length > MAX_MANIFEST_BYTES) {
    return null;
  }
  return JSON.parse(text);
}

async function fetchManifestRemote(signal: AbortSignal): Promise<AppAnnouncementManifest | null> {
  const isStatic = typeof __APP_STATIC_WEB__ !== 'undefined' && __APP_STATIC_WEB__;
  if (!isStatic) {
    try {
      const payload = await fetchJsonWithLimit('/api/app/announcements', signal, {
        method: 'GET',
        cache: 'no-store',
      });
      if (isRecord(payload) && payload.ok === true && payload.manifest) {
        return parseAnnouncementsManifest(payload.manifest);
      }
    } catch (err) {
      if (signal.aborted && err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
    }
  }

  try {
    const payload = await fetchJsonWithLimit(ANNOUNCEMENTS_URL, signal, {
      method: 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    });
    if (payload) {
      return parseAnnouncementsManifest(payload);
    }
  } catch (err) {
    if (signal.aborted && err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
  }
  return null;
}

let inflightRequest: Promise<AppAnnouncement[]> | null = null;
let inflightAbort: AbortController | null = null;

export function cancelAnnouncementCheck(): void {
  inflightAbort?.abort();
  inflightAbort = null;
  inflightRequest = null;
  announcementsLoading.value = false;
}

export async function checkForAppAnnouncements(options: {
  silent?: boolean;
  force?: boolean;
  autoOpenUnread?: boolean;
} = {}): Promise<AppAnnouncement[]> {
  const silent = options.silent ?? true;
  const force = options.force ?? false;
  const autoOpenUnread = options.autoOpenUnread ?? false;

  if (inflightRequest && !force) {
    return inflightRequest;
  }
  if (force && inflightAbort) {
    inflightAbort.abort();
  }

  const controller = new AbortController();
  inflightAbort = controller;
  announcementsLoading.value = true;
  if (!silent) announcementsError.value = null;

  const timer = globalThis.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  const task = (async (): Promise<AppAnnouncement[]> => {
    try {
      const manifest = await fetchManifestRemote(controller.signal);
      if (controller.signal.aborted) return announcementItems.value;
      if (manifest) {
        rawFeedItems.value = manifest.items;
        writeStorage(CACHE_STORAGE_KEY, JSON.stringify(manifest));
        announcementsLastCheckedAt.value = Date.now();
        announcementsError.value = null;
      } else if (!silent && announcementItems.value.length === 0) {
        announcementsError.value = '暂时无法获取公告列表，请稍后重试。';
      }
      announcementsLoaded.value = true;

      if (
        autoOpenUnread
        && persistenceHealthy
        && !announcementModalOpen.value
        && !updateModalOpen.value
        && !webReleaseNotesModalOpen.value
      ) {
        seenIds.value = loadSeenIds();
        const nextUnread = unreadAnnouncements.value[0];
        if (nextUnread && markAnnouncementsSeen([nextUnread.id])) {
          announcementAutoItem.value = nextUnread;
          announcementUnreadSnapshot.value = [nextUnread.id];
          announcementModalMode.value = 'auto';
          announcementModalOpen.value = true;
        }
      }
      return announcementItems.value;
    } catch {
      if (!controller.signal.aborted) {
        announcementsLoaded.value = true;
        if (!silent && announcementItems.value.length === 0) {
          announcementsError.value = '暂时无法获取公告列表，请稍后重试。';
        }
      }
      return announcementItems.value;
    } finally {
      globalThis.clearTimeout(timer);
      if (inflightAbort === controller) {
        inflightAbort = null;
        inflightRequest = null;
        announcementsLoading.value = false;
      }
    }
  })();

  inflightRequest = task;
  return task;
}

export function openAnnouncementModal(refresh = true): void {
  seenIds.value = loadSeenIds();
  const unreadNow = unreadAnnouncements.value.map((item) => item.id);
  announcementUnreadSnapshot.value = unreadNow;
  announcementAutoItem.value = null;
  announcementModalMode.value = 'center';
  announcementModalOpen.value = true;
  if (unreadNow.length) {
    markAnnouncementsSeen(unreadNow);
  }
  if (refresh) {
    void checkForAppAnnouncements({ silent: false, force: true, autoOpenUnread: false }).then(() => {
      if (announcementModalOpen.value && announcementModalMode.value === 'center') {
        const newlyLoadedUnread = unreadAnnouncements.value.map((item) => item.id);
        if (newlyLoadedUnread.length) {
          announcementUnreadSnapshot.value = Array.from(
            new Set([...announcementUnreadSnapshot.value, ...newlyLoadedUnread]),
          );
          markAnnouncementsSeen(newlyLoadedUnread);
        }
      }
    });
  }
}

export function showAllAnnouncementsInModal(): void {
  const allUnread = unreadAnnouncements.value.map((item) => item.id);
  if (allUnread.length) {
    announcementUnreadSnapshot.value = Array.from(
      new Set([...announcementUnreadSnapshot.value, ...allUnread]),
    );
    markAnnouncementsSeen(allUnread);
  }
  announcementAutoItem.value = null;
  announcementModalMode.value = 'center';
}

export function closeAnnouncementModal(): void {
  announcementModalOpen.value = false;
  announcementAutoItem.value = null;
  announcementModalMode.value = 'center';
}

export function resetAnnouncementsStateForTests(): void {
  cancelAnnouncementCheck();
  rawFeedItems.value = loadCachedFeed();
  seenIds.value = loadSeenIds();
  persistenceHealthy = true;
  announcementModalOpen.value = false;
  announcementModalMode.value = 'center';
  announcementAutoItem.value = null;
  announcementUnreadSnapshot.value = [];
  announcementsLoading.value = false;
  announcementsLoaded.value = false;
  announcementsError.value = null;
  announcementsLastCheckedAt.value = null;
}
