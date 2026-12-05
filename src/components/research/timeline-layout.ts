export const DEFAULT_TIMELINE_HEADER_WIDTH_PX = 216;
export const TIMELINE_RIGHT_PAD_PX = 32;
export const MIN_TIMELINE_LANE_WIDTH_PX = 100;

export interface TimelineHorizontalMetrics {
  minPxPerSec: number;
  pxPerSec: number;
  rawContentWidthPx: number;
  timelineWidthPx: number;
  needsHorizontalScroll: boolean;
}

export interface TimelineRulerTick {
  sec: number;
  x: number;
  major: boolean;
  label: string;
}

/**
 * Compute integer lane viewport width inside `.rt-body-scroll` so that
 * `headerWidth + laneWidth <= Math.floor(containerWidth)` holds under fractional DPI/zoom.
 * Returns `null` when the container has zero or invalid width (e.g. hidden tab).
 */
export function computeTimelineLaneWidthPx(
  containerWidthPx: number,
  headerWidthPx: number,
): number | null {
  if (!Number.isFinite(containerWidthPx) || containerWidthPx <= 0) {
    return null;
  }
  const safeHeaderPx =
    Number.isFinite(headerWidthPx) && headerWidthPx > 0
      ? Math.ceil(headerWidthPx)
      : DEFAULT_TIMELINE_HEADER_WIDTH_PX;
  return Math.max(MIN_TIMELINE_LANE_WIDTH_PX, Math.floor(containerWidthPx) - safeHeaderPx);
}

/**
 * Compute horizontal scale and canvas width from the available lane width,
 * clip duration, phoneme density, and zoom factor.
 */
export function computeTimelineHorizontalMetrics(opts: {
  laneWidthPx: number;
  totalDurationSec: number;
  phoneCount: number;
  hZoom: number;
  rightPadPx?: number;
}): TimelineHorizontalMetrics {
  const safeLanePx = Math.max(MIN_TIMELINE_LANE_WIDTH_PX, Math.floor(opts.laneWidthPx));
  const safeDurSec = Math.max(0.1, opts.totalDurationSec);
  const rightPadPx = opts.rightPadPx ?? TIMELINE_RIGHT_PAD_PX;
  const avgSegSec = Math.max(0.08, safeDurSec / Math.max(1, opts.phoneCount));
  const minPxPerSec = Math.max(240, 56 / avgSegSec);
  const pxPerSec = Math.max(minPxPerSec, (safeLanePx - rightPadPx) / safeDurSec) * opts.hZoom;
  const rawContentWidthPx = Math.round(safeDurSec * pxPerSec) + rightPadPx;
  const timelineWidthPx = Math.max(safeLanePx, rawContentWidthPx);
  const needsHorizontalScroll = rawContentWidthPx > safeLanePx;

  return {
    minPxPerSec,
    pxPerSec,
    rawContentWidthPx,
    timelineWidthPx,
    needsHorizontalScroll,
  };
}

/**
 * Compute visible time ruler ticks bounded strictly within `[0, totalDurationSec]`
 * and `[0, timelineWidthPx - 2]` so ticks never overflow past the lanes canvas.
 */
export function computeTimelineRulerTicks(opts: {
  pxPerSec: number;
  totalDurationSec: number;
  viewLeftPx: number;
  viewRightPx: number;
  timelineWidthPx: number;
}): TimelineRulerTick[] {
  if (opts.pxPerSec <= 0 || opts.totalDurationSec <= 0 || opts.timelineWidthPx <= 2) {
    return [];
  }
  const stepSec = opts.pxPerSec >= 420 ? 0.1 : opts.pxPerSec >= 240 ? 0.2 : 0.5;
  const maxTickX = Math.max(0, opts.timelineWidthPx - 2);
  const maxSec = Math.min(
    opts.totalDurationSec + 1e-6,
    opts.viewRightPx / opts.pxPerSec,
    maxTickX / opts.pxPerSec,
  );
  const startIdx = Math.max(0, Math.floor(opts.viewLeftPx / (opts.pxPerSec * stepSec)));
  const ticks: TimelineRulerTick[] = [];

  for (let i = startIdx; i * stepSec <= maxSec; i++) {
    const sec = Number((i * stepSec).toFixed(2));
    const x = sec * opts.pxPerSec;
    if (x > maxTickX) break;
    const major = Math.abs(sec - Math.round(sec)) < 0.001 || (stepSec <= 0.2 && i % 5 === 0);
    ticks.push({
      sec,
      x,
      major,
      label: `${sec.toFixed(1)}s`,
    });
  }
  return ticks;
}
