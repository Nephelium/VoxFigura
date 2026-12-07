import type { BeatChange } from './midi-score';

export interface HorizontalRenderWindow {
  left: number;
  right: number;
}

export interface MergedGridSection {
  beat: number;
  sample: number;
  endSample?: number;
  samplesPerBeat: number;
}

/**
 * Compute a hysteresis-buffered horizontal render window in grid pixel space.
 * Returns the existing window reference unchanged while `scrollLeft` remains comfortably
 * inside the overscan buffer, avoiding Vue DOM reconciliation on every scroll frame.
 */
export function computeHorizontalRenderWindow(
  scrollLeft: number,
  viewportWidth: number,
  totalWidth: number,
  current?: HorizontalRenderWindow,
  force = false,
): HorizontalRenderWindow {
  const vw = Math.max(320, viewportWidth);
  const maxW = Math.max(vw, Math.ceil(totalWidth));
  const clampedScroll = Math.max(0, Math.min(maxW, scrollLeft));
  const overscan = Math.max(520, Math.round(vw * 0.75));
  const margin = Math.max(180, Math.round(overscan * 0.35));

  if (!force && current) {
    const leftSafe = current.left <= 0 || clampedScroll - margin >= current.left;
    const rightSafe = current.right >= maxW || clampedScroll + vw + margin <= current.right;
    if (leftSafe && rightSafe && current.right <= maxW + overscan) {
      return current;
    }
  }

  const left = Math.max(0, Math.floor(clampedScroll - overscan));
  const right = Math.min(maxW, Math.ceil(clampedScroll + vw + overscan));
  if (current && current.left === left && current.right === right) {
    return current;
  }
  return { left, right };
}

/**
 * Merge adjacent constant-tempo BeatChange entries into contiguous grid runs.
 * Prevents multi-minute scores with per-beat beatMaps from mounting hundreds of full-height grid overlays.
 */
export function coalesceGridSections(beatMap: readonly BeatChange[]): MergedGridSection[] {
  if (!beatMap.length) return [];
  const merged: MergedGridSection[] = [];
  for (let i = 0; i < beatMap.length; i++) {
    const cur = beatMap[i];
    const nextSample = beatMap[i + 1]?.sample;
    const prev = merged.at(-1);
    if (prev && Math.abs(prev.samplesPerBeat - cur.samplesPerBeat) < 0.5) {
      prev.endSample = nextSample;
    } else {
      merged.push({
        beat: cur.beat,
        sample: cur.sample,
        endSample: nextSample,
        samplesPerBeat: cur.samplesPerBeat,
      });
    }
  }
  return merged;
}

/**
 * Binary-search slice of a time-sorted array overlapping `[minSmp, maxSmp]` with optional
 * boundary point padding so Catmull-Rom splines stay seamless across the viewport edge.
 */
export function sliceSortedBySampleRange<T>(
  items: readonly T[],
  minSmp: number,
  maxSmp: number,
  getSample: (item: T) => number,
  padPoints = 2,
): T[] {
  const n = items.length;
  if (!n || maxSmp < minSmp) return [];

  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (getSample(items[mid]) < minSmp) lo = mid + 1;
    else hi = mid;
  }
  const start = Math.max(0, lo - padPoints);

  lo = start;
  hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (getSample(items[mid]) <= maxSmp) lo = mid + 1;
    else hi = mid;
  }
  const end = Math.min(n, lo + padPoints);
  if (start >= end) return [];
  return items.slice(start, end);
}
