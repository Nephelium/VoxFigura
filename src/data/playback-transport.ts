export interface PlaybackWindowInput {
  /** Current playhead position in timeline units (samples or seconds). */
  playhead: number;
  /** Lower bound of the full playable timeline. */
  totalStart: number;
  /** Upper bound of the full playable timeline. */
  totalEnd: number;
  /** Optional active time selection `[start, end)`. */
  selection?: { start: number; end: number } | null;
  /** Tolerance before the bound end at which pressing Play wraps back to `boundStart`. */
  nearEndTolerance: number;
}

export interface PlaybackWindow {
  /** Effective start position (current playhead when resuming inside bounds, otherwise `boundStart`). */
  start: number;
  /** Effective stop position (`boundEnd`). */
  end: number;
  /** Clamped lower bound of the active playback span (selection start or full start). */
  boundStart: number;
  /** Clamped upper bound of the active playback span (selection end or full end). */
  boundEnd: number;
  /** True iff playback is bounded by an active selection. */
  inSelection: boolean;
  /** True iff playback resumes from the current playhead instead of wrapping to `boundStart`. */
  resumed: boolean;
}

/**
 * Resolve the start/end bounds for Spacebar / transport playback:
 * - When a selection exists, stay strictly within `[selection.start, selection.end)`.
 * - If `playhead` is already inside `[boundStart, boundEnd - nearEndTolerance)`, resume in place.
 * - Otherwise (outside bounds or at/near the end), start from `boundStart`.
 */
export function resolvePlaybackWindow(params: PlaybackWindowInput): PlaybackWindow | null {
  const totalStart = Number.isFinite(params.totalStart) ? params.totalStart : 0;
  const totalEnd = Number.isFinite(params.totalEnd) ? params.totalEnd : totalStart;
  if (totalEnd <= totalStart) return null;

  const hasSel = Boolean(
    params.selection
    && Number.isFinite(params.selection.start)
    && Number.isFinite(params.selection.end)
    && params.selection.end > params.selection.start,
  );
  const boundStart = hasSel
    ? Math.max(totalStart, Math.min(totalEnd, params.selection!.start))
    : totalStart;
  const boundEnd = hasSel
    ? Math.max(boundStart, Math.min(totalEnd, params.selection!.end))
    : totalEnd;
  if (boundEnd <= boundStart) return null;

  const tol = Math.max(0, Number.isFinite(params.nearEndTolerance) ? params.nearEndTolerance : 0);
  const resumed =
    Number.isFinite(params.playhead)
    && params.playhead >= boundStart
    && params.playhead < boundEnd - tol;

  return {
    start: resumed ? params.playhead : boundStart,
    end: boundEnd,
    boundStart,
    boundEnd,
    inSelection: hasSel,
    resumed,
  };
}
