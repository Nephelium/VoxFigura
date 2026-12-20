export type ResearchTimelineTrackId = 'tg' | 'art' | 'f0' | 'phon' | 'ps' | 'spec';

export type SpectrogramBandwidthMode = 'wideband' | 'narrowband';
export type SpectrogramMaxHz = 5000 | 8000 | 12000;

export interface SpectrogramDisplayPrefs {
  mode: SpectrogramBandwidthMode;
  maxHz: SpectrogramMaxHz;
  dynamicRangeDb: number;
}

export interface ResearchTimelineTrackPrefs {
  order: ResearchTimelineTrackId[];
  defaultCollapsed: ResearchTimelineTrackId[];
  spectrogram: SpectrogramDisplayPrefs;
}

export const DEFAULT_RESEARCH_TIMELINE_TRACK_ORDER: readonly ResearchTimelineTrackId[] = [
  'tg',
  'art',
  'f0',
  'phon',
  'ps',
  'spec',
];

export const COLLAPSED_TRACK_HEIGHT_PX = 24;

export const DEFAULT_SPECTROGRAM_PREFS: SpectrogramDisplayPrefs = {
  mode: 'wideband',
  maxHz: 5000,
  dynamicRangeDb: 70,
};

export const TIMELINE_TRACK_PREFS_STORAGE_KEY = 'vocalcut.research-timeline-tracks.v1';

const VALID_TRACK_SET = new Set<string>(DEFAULT_RESEARCH_TIMELINE_TRACK_ORDER);

export function isResearchTimelineTrackId(value: unknown): value is ResearchTimelineTrackId {
  return typeof value === 'string' && VALID_TRACK_SET.has(value);
}

export function normalizeTrackOrder(raw: unknown): ResearchTimelineTrackId[] {
  const result: ResearchTimelineTrackId[] = [];
  const seen = new Set<ResearchTimelineTrackId>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (isResearchTimelineTrackId(item) && !seen.has(item)) {
        seen.add(item);
        result.push(item);
      }
    }
  }
  for (const id of DEFAULT_RESEARCH_TIMELINE_TRACK_ORDER) {
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

export function normalizeDefaultCollapsed(raw: unknown): ResearchTimelineTrackId[] {
  if (!Array.isArray(raw)) return [];
  const result: ResearchTimelineTrackId[] = [];
  const seen = new Set<ResearchTimelineTrackId>();
  for (const item of raw) {
    if (isResearchTimelineTrackId(item) && !seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }
  return result;
}

export function normalizeSpectrogramPrefs(raw: unknown): SpectrogramDisplayPrefs {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const mode: SpectrogramBandwidthMode = src.mode === 'narrowband' ? 'narrowband' : 'wideband';
  const maxHz: SpectrogramMaxHz = src.maxHz === 8000 || src.maxHz === 12000 ? src.maxHz : 5000;
  const rawRange = typeof src.dynamicRangeDb === 'number' && Number.isFinite(src.dynamicRangeDb)
    ? Math.round(src.dynamicRangeDb)
    : DEFAULT_SPECTROGRAM_PREFS.dynamicRangeDb;
  const dynamicRangeDb = Math.max(40, Math.min(90, rawRange));
  return { mode, maxHz, dynamicRangeDb };
}

export function computeTrackReorderTargetIndex(
  order: readonly ResearchTimelineTrackId[],
  draggedId: ResearchTimelineTrackId,
  insertSlot: number,
): number {
  const list = normalizeTrackOrder(order);
  const fromIndex = list.indexOf(draggedId);
  if (fromIndex < 0) return 0;
  const clampedSlot = Math.max(0, Math.min(list.length, Math.round(insertSlot)));
  const finalIndex = clampedSlot > fromIndex ? clampedSlot - 1 : clampedSlot;
  return Math.max(0, Math.min(list.length - 1, finalIndex));
}

export function reorderTracks(
  order: readonly ResearchTimelineTrackId[],
  draggedId: ResearchTimelineTrackId,
  targetIndex: number,
): ResearchTimelineTrackId[] {
  const list = normalizeTrackOrder(order);
  const fromIndex = list.indexOf(draggedId);
  if (fromIndex < 0) return list;
  const clampedTarget = Math.max(0, Math.min(list.length - 1, Math.round(targetIndex)));
  if (fromIndex === clampedTarget) return list;
  const next = list.slice();
  next.splice(fromIndex, 1);
  next.splice(clampedTarget, 0, draggedId);
  return next;
}

export function moveTrackByDelta(
  order: readonly ResearchTimelineTrackId[],
  trackId: ResearchTimelineTrackId,
  delta: -1 | 1,
): ResearchTimelineTrackId[] {
  const list = normalizeTrackOrder(order);
  const idx = list.indexOf(trackId);
  if (idx < 0) return list;
  return reorderTracks(list, trackId, idx + delta);
}

export function createDefaultTimelineTrackPrefs(): ResearchTimelineTrackPrefs {
  return {
    order: [...DEFAULT_RESEARCH_TIMELINE_TRACK_ORDER],
    defaultCollapsed: [],
    spectrogram: { ...DEFAULT_SPECTROGRAM_PREFS },
  };
}

export function loadTimelineTrackPrefs(storage?: Pick<Storage, 'getItem'> | null): ResearchTimelineTrackPrefs {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!target) return createDefaultTimelineTrackPrefs();
  try {
    const raw = target.getItem(TIMELINE_TRACK_PREFS_STORAGE_KEY);
    if (!raw) return createDefaultTimelineTrackPrefs();
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      order: normalizeTrackOrder(parsed.order),
      defaultCollapsed: normalizeDefaultCollapsed(parsed.defaultCollapsed),
      spectrogram: normalizeSpectrogramPrefs(parsed.spectrogram),
    };
  } catch {
    return createDefaultTimelineTrackPrefs();
  }
}

export function saveTimelineTrackPrefs(
  prefs: ResearchTimelineTrackPrefs,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!target) return;
  try {
    const normalized: ResearchTimelineTrackPrefs = {
      order: normalizeTrackOrder(prefs.order),
      defaultCollapsed: normalizeDefaultCollapsed(prefs.defaultCollapsed),
      spectrogram: normalizeSpectrogramPrefs(prefs.spectrogram),
    };
    target.setItem(TIMELINE_TRACK_PREFS_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    /* Ignore storage quota or private-mode failures. */
  }
}
