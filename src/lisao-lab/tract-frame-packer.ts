/**
 * VTL 2.4 Contour-to-Stage Frame Packer for the `/voxfigura/lisao/` Custom-Text Multi-Dialect Lab.
 *
 * Converts VTL 2.4 `batch-contours` output frames (`{ contours, nasal_port_area_cm2 }` + 19-dim
 * `tractParams` at 25 fps) into the exact 23-key `PackedStageFrame` objects consumed by
 * `website/lisao/lisao.js`'s `paintHeadSvg()` renderer (matching `website/lisao/data/geom/**`).
 *
 * Coordinate conventions:
 *  - `ulp`, `llp`, `lc5` are `[x, y][]` coordinate arrays in VTL y-up cm.
 *  - `air`, `or`, `lw2`, `to`, `ts`, `tf`, `tr`, `ltm`, `lt`, `ulr`, `llr`, `vf`, `ve`, `ep`
 *    are SVG path strings in y-down cm (`(x, -y)`), rounded to 2 decimals.
 *  - `nc` is the SVG y-down nasal clip cutoff (`-velum.contact[1]`), and `vr` is `velum.root[0]`.
 */

import { faceProfile, profileLandmarks } from '../../packages/vocal-tract-view/face-model.mjs';
import { oralSectionBoundary } from '../../packages/vocal-tract-view/geometry.mjs';
import registeredHead from '@/vendor/m27-tract-studio/registered-head.json';

export type Point2D = [number, number];

export interface VtlContourMap {
  upper_cover?: Point2D[];
  lower_cover?: Point2D[];
  upper_teeth?: Point2D[];
  lower_teeth?: Point2D[];
  upper_lip?: Point2D[];
  lower_lip?: Point2D[];
  tongue?: Point2D[];
  uvula?: Point2D[];
  epiglottis?: Point2D[];
  tongue_outline?: Point2D[];
  tongue_surface?: Point2D[];
  [part: string]: Point2D[] | undefined;
}

export interface VtlContourFrameInput {
  readonly contours: VtlContourMap;
  /** Velopharyngeal port area in cm^2 (preferred key). */
  readonly nasal_port_area_cm2?: number;
  /** Alias returned by `batch-contours` items (`nasal`). */
  readonly nasal?: number;
  /** Optional 8-dim limited tongue landmarks (`lm` from `batch-contours`, corresponding to params[8..15]). */
  readonly lm?: readonly number[];
  /** Optional tongue floor attachment rib index (defaults to 10). */
  readonly floorRib?: number;
}

export interface VtlBatchContoursItem {
  readonly pts: readonly number[];
  readonly nasal: number;
  readonly lm?: readonly number[];
  readonly srib?: number;
  readonly brib?: number;
  readonly frib?: number;
  readonly amin_cm2?: number;
  readonly f1_hz?: number;
  readonly f2_hz?: number;
  readonly f3_hz?: number;
}

export interface VtlBatchContoursResponse {
  readonly ok?: boolean;
  readonly parts: readonly string[];
  readonly part_sizes: readonly number[];
  readonly items: readonly VtlBatchContoursItem[];
}

/** Exact 23-key stage frame schema consumed by `website/lisao/lisao.js` `paintHeadSvg()`. */
export interface PackedStageFrame {
  readonly t: number;
  readonly nas: number;
  readonly ja: number;
  readonly jx: number;
  readonly ulp: Point2D[];
  readonly llp: Point2D[];
  readonly lc5: Point2D[];
  readonly air: string;
  readonly or: string;
  readonly nc: number;
  readonly lw2: string;
  readonly to: string;
  readonly ts: string;
  readonly tf: string;
  readonly tr: string;
  readonly ltm: string;
  readonly lt: string;
  readonly ulr: string;
  readonly llr: string;
  readonly vf: string;
  readonly ve: string;
  readonly vr: number;
  readonly ep: string;
}

export const PACKED_STAGE_FRAME_KEYS = [
  't', 'nas', 'ja', 'jx', 'ulp', 'llp', 'lc5', 'air', 'or', 'nc',
  'lw2', 'to', 'ts', 'tf', 'tr', 'ltm', 'lt', 'ulr', 'llr', 'vf', 've', 'vr', 'ep',
] as const;

const HEAD_OUTLINE = registeredHead.outline as Point2D[];
const HEAD_MARKS = profileLandmarks(HEAD_OUTLINE);
const NASAL_OUTER_LOOP = registeredHead.nasal[0] as Point2D[];
// Walk outer nasal cavity loop from posterior nasopharyngeal outlet (index 33, [-2.44, 1.95])
// up and around the roof/nostril/floor to anterior outlet (index 34, [-1.51, 1.68]), omitting duplicate closure vertex.
const NASAL_OUTER_ARC: readonly Point2D[] = [
  ...NASAL_OUTER_LOOP.slice(0, 34).reverse(),
  ...NASAL_OUTER_LOOP.slice(34, Math.max(34, NASAL_OUTER_LOOP.length - 1)).reverse(),
];

const LIP_PASS_GAP = 0.28;

function r2(n: number): number {
  const safe = Number.isFinite(n) ? n : 0;
  const rounded = Math.round(safe * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function r3(n: number): number {
  const safe = Number.isFinite(n) ? n : 0;
  const rounded = Math.round(safe * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothUnit(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

function chaikin(pts: readonly Point2D[], iterations: number, closed = false): Point2D[] {
  let out: Point2D[] = pts.map(([x, y]) => [x, y]);
  for (let k = 0; k < iterations && out.length > 2; k++) {
    const next: Point2D[] = closed ? [] : [out[0]];
    const m = closed ? out.length : out.length - 1;
    for (let i = 0; i < m; i++) {
      const a = out[i];
      const b = out[(i + 1) % out.length];
      next.push(
        [a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25],
        [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75],
      );
    }
    if (!closed) next.push(out[out.length - 1]);
    out = next;
  }
  return out;
}

function simplifyPolyline(pts: readonly Point2D[], eps: number): Point2D[] {
  if (pts.length <= 5 || eps <= 0) return pts.map(([x, y]) => [x, y]);
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [aIdx, bIdx] = stack.pop()!;
    if (bIdx - aIdx <= 1) continue;
    const a = pts[aIdx];
    const b = pts[bIdx];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    let bestIdx = -1;
    let bestDist = -1;
    for (let i = aIdx + 1; i < bIdx; i++) {
      const p = pts[i];
      const dist =
        len < 1e-9
          ? Math.hypot(p[0] - a[0], p[1] - a[1])
          : Math.abs(dx * (a[1] - p[1]) - (a[0] - p[0]) * dy) / len;
      if (dist > bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && bestDist > eps) {
      keep[bestIdx] = 1;
      stack.push([aIdx, bestIdx], [bestIdx, bIdx]);
    }
  }
  const out: Point2D[] = [];
  for (let i = 0; i < pts.length; i++) {
    if (keep[i]) out.push([pts[i][0], pts[i][1]]);
  }
  return out.length >= 4 ? out : pts.map(([x, y]) => [x, y]);
}

/** SVG polyline in y-down cm (`(x, -y)`), matching `website/lisao/lisao.js` `svgPoly()`. */
function svgPoly(pts: readonly Point2D[], close = false): string {
  if (pts.length < 2) return '';
  return 'M' + pts.map(([x, y]) => `${r2(x)},${r2(-y)}`).join('L') + (close ? 'Z' : '');
}

/** SVG quadratic midpoint curve in y-down cm (`(x, -y)`), matching `website/lisao/lisao.js` `svgCurve()`. */
function svgCurve(pts: readonly Point2D[], close = false): string {
  if (pts.length < 3) return svgPoly(pts, close);
  const at = (p: Point2D) => `${r2(p[0])},${r2(-p[1])}`;
  const mid = (a: Point2D, b: Point2D) => `${r2((a[0] + b[0]) * 0.5)},${r2(-(a[1] + b[1]) * 0.5)}`;
  const n = pts.length;
  if (close) {
    let d = 'M' + mid(pts[n - 1], pts[0]);
    for (let i = 0; i < n; i++) {
      d += 'Q' + at(pts[i]) + ' ' + mid(pts[i], pts[(i + 1) % n]);
    }
    return d + 'Z';
  }
  let d = 'M' + at(pts[0]) + 'L' + mid(pts[0], pts[1]);
  for (let i = 1; i < n - 1; i++) {
    d += 'Q' + at(pts[i]) + ' ' + mid(pts[i], pts[i + 1]);
  }
  return d + 'L' + at(pts[n - 1]);
}

function roundedPoly(pts: readonly Point2D[], close = true): Point2D[] {
  if (pts.length < 2) return pts.map(([x, y]) => [x, y]);
  const last = pts[pts.length - 1];
  const open =
    close && pts.length > 1 && Math.hypot(pts[0][0] - last[0], pts[0][1] - last[1]) < 1e-5
      ? pts.slice(0, -1)
      : pts;
  const out: Point2D[] = [];
  const lim = open.length - (close ? 0 : 1);
  for (let i = 0; i < lim; i++) {
    const a = open[i];
    const b = open[(i + 1) % open.length];
    out.push(
      [0.78 * a[0] + 0.22 * b[0], 0.78 * a[1] + 0.22 * b[1]],
      [0.22 * a[0] + 0.78 * b[0], 0.22 * a[1] + 0.78 * b[1]],
    );
  }
  return close ? out : [open[0], ...out, open[open.length - 1]];
}

function leafPoly(pts: readonly Point2D[], base: number, tip: number): Point2D[] {
  if (pts.length < 2) return [];
  const left: Point2D[] = [];
  const right: Point2D[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const half = base + ((tip - base) * i) / (pts.length - 1);
    const nx = (-(b[1] - a[1]) / len) * half;
    const ny = ((b[0] - a[0]) / len) * half;
    left.push([p[0] + nx, p[1] + ny]);
    right.push([p[0] - nx, p[1] - ny]);
  }
  return [...left, ...right.reverse()];
}

function buildFiguraLips(c: VtlContourMap): { upper: Point2D[]; lower: Point2D[]; edge: number } {
  const uRaw = c.upper_lip ?? [];
  const lRaw = c.lower_lip ?? [];
  if (uRaw.length < 5 || lRaw.length < 5) {
    return {
      upper: uRaw.map(([x, y]) => [x, y]),
      lower: lRaw.map(([x, y]) => [x, y]),
      edge: Math.min(4, Math.max(0, uRaw.length - 1)),
    };
  }
  const seam = 0.5 * (uRaw[4][1] + lRaw[4][1]);
  const up = chaikin(uRaw.slice(1).map((p): Point2D => [p[0], Math.max(p[1], seam)]), 2);
  const lo = chaikin(lRaw.slice(1).map((p): Point2D => [p[0], Math.min(p[1], seam)]), 2);
  const edge = Math.round((3 / Math.max(1, uRaw.length - 2)) * (up.length - 1));
  return { upper: up, lower: lo, edge };
}

interface FiguraVelum {
  profile: Point2D[];
  exposedProfile: Point2D[];
  root: Point2D;
  tip: Point2D;
  contact: Point2D;
  joint: Point2D;
  gap: number;
  wall: number;
  wallAt: (y: number) => number;
}

function buildFiguraVelum(c: VtlContourMap, nasalArea: number): FiguraVelum | null {
  const uc = c.upper_cover ?? [];
  const u = c.uvula ?? [];
  if (uc.length < 14 || u.length < 3) return null;
  const area = Math.max(0, Number.isFinite(nasalArea) ? nasalArea : 0);
  const free = uc[9];
  const root = uc[13];
  const tip = u[u.length - 1];
  const a7 = uc[7];
  const b8 = uc[8];
  const dy = b8[1] - a7[1];
  const wallAt = (y: number) => (Math.abs(dy) < 1e-6 ? a7[0] : a7[0] + ((y - a7[1]) * (b8[0] - a7[0])) / dy);
  const wall = wallAt(free[1] + 0.65);
  const clearance = Math.max(0.001, u[0][0] - wall + 0.001);
  const gap = Math.min((2 * area) / (Math.PI * 1.6), clearance);
  const contact: Point2D = [wall + gap, free[1] + 0.65];

  const ant1: Point2D = [free[0] * 0.76 + tip[0] * 0.24 + 0.02, free[1] * 0.66 + tip[1] * 0.34];
  const ant2: Point2D = [free[0] * 0.40 + tip[0] * 0.60 + 0.01, free[1] * 0.28 + tip[1] * 0.72];
  const lower: Point2D[] = [...uc.slice(9, 14).slice().reverse(), ant1, ant2, tip];
  const back: Point2D[] = u.slice(0, -1).slice().reverse();
  const shoulder = back[back.length - 1];
  const joint: Point2D = [contact[0], Math.max(contact[1], shoulder[1] + 0.30)];
  const roof: Point2D[] = [];
  for (let i = 1; i <= 20; i++) {
    const first = i <= 6;
    const t = first ? i / 6 : (i - 6) / 14;
    const v = 1 - t;
    const pa: Point2D = first ? shoulder : joint;
    const pb: Point2D = first ? joint : [root[0], root[1] + 0.32];
    const rise = (joint[1] - shoulder[1]) / 3;
    const pc: Point2D = first ? [shoulder[0], shoulder[1] + rise] : [joint[0], joint[1] + 0.40];
    const pd: Point2D = first ? [joint[0], joint[1] - rise] : [root[0] - 0.65, root[1] + 0.48];
    roof.push([
      v * v * v * pa[0] + 3 * v * v * t * pc[0] + 3 * v * t * t * pd[0] + t * t * t * pb[0],
      v * v * v * pa[1] + 3 * v * v * t * pc[1] + 3 * v * t * t * pd[1] + t * t * t * pb[1],
    ]);
  }
  return {
    profile: [...lower, ...back, ...roof],
    exposedProfile: [...lower, ...back],
    root,
    tip,
    contact,
    joint,
    gap,
    wall,
    wallAt,
  };
}

function interpFloorY(floorSeg: readonly Point2D[], x: number): number {
  if (!floorSeg.length) return -3.4;
  if (x <= floorSeg[0][0]) return floorSeg[0][1];
  for (let i = 1; i < floorSeg.length; i++) {
    const a = floorSeg[i - 1];
    const b = floorSeg[i];
    if (x <= b[0] + 1e-6) {
      const span = b[0] - a[0];
      if (Math.abs(span) < 1e-6) return Math.max(a[1], b[1]);
      const t = clamp((x - a[0]) / span, 0, 1);
      return a[1] + t * (b[1] - a[1]);
    }
  }
  return floorSeg[floorSeg.length - 1][1];
}

function clipTongueToLipAperture(pts: readonly Point2D[], uH: Point2D | undefined, lH: Point2D | undefined): Point2D[] {
  if (!uH || !lH) return pts.map(([x, y]) => [x, y]);
  const gap = uH[1] - lH[1];
  const seamX = Math.min(uH[0], lH[0]);
  const openBlend = smoothUnit((gap - 0.18) / (LIP_PASS_GAP + 0.06 - 0.18));
  const closeLimitX = seamX - 0.12 + 0.10 * smoothUnit((gap - 0.04) / 0.10);
  const gapClampW = smoothUnit((gap - 0.05) / 0.08);
  const lo = lH[1] + 0.02;
  const hi = uH[1] - 0.02;
  const hasOpening = hi > lo;
  return pts.map(([x, y]): Point2D => {
    if (x <= seamX - 0.35) return [x, y];
    const closedX = Math.min(x, closeLimitX);
    const nx = closedX + (x - closedX) * openBlend;
    if (!hasOpening || gapClampW <= 0) return [nx, y];
    const xWeight = smoothUnit((nx - (seamX - 0.28)) / 0.14) * (1 - openBlend * smoothUnit((nx - seamX) / 0.9));
    const yWeight = xWeight * gapClampW;
    if (yWeight <= 0) return [nx, y];
    const clampedY = clamp(y, lo, hi);
    return [nx, y + (clampedY - y) * yWeight];
  });
}

function buildFiguraTongue(
  c: VtlContourMap,
  params19: readonly number[],
  lmOverride: readonly number[] | undefined,
  floorRib: number,
  uH: Point2D | undefined,
  lH: Point2D | undefined,
): { dorsal: Point2D[]; contour: Point2D[]; outline: Point2D[] } {
  const tg = c.tongue ?? [];
  const lc = c.lower_cover ?? [];
  const lt = c.lower_teeth ?? [];
  if (c.tongue_outline?.length && c.tongue_surface?.length) {
    return {
      dorsal: clipTongueToLipAperture(c.tongue_surface, uH, lH),
      contour: clipTongueToLipAperture(c.tongue_surface, uH, lH),
      outline: clipTongueToLipAperture(c.tongue_outline, uH, lH),
    };
  }
  const D = Math.min(34, tg.length);
  const anchor = clamp(Math.round(floorRib), 5, Math.max(5, lc.length - 1));
  if (D < 6 || lc.length <= anchor) {
    const clipped = clipTongueToLipAperture(tg, uH, lH);
    return { dorsal: clipped, contour: clipped, outline: clipped };
  }
  const dorsal = tg.slice(0, D);
  const b = lc[anchor];
  const a = dorsal[D - 1];
  const prev = dorsal[D - 2];
  const lm = lmOverride && lmOverride.length >= 6 ? lmOverride : params19.slice(8, 16);
  const ttx = Number.isFinite(lm[2]) ? lm[2] : a[0];
  const tty = Number.isFinite(lm[3]) ? lm[3] : a[1];
  const tbx = Number.isFinite(lm[4]) ? lm[4] : dorsal[Math.min(D - 1, 21)][0];
  const tby = Number.isFinite(lm[5]) ? lm[5] : dorsal[Math.min(D - 1, 21)][1];
  const curl = clamp((tbx - ttx) / 0.75, 0, 1) * clamp((tty - tby) / 0.5, 0, 1);

  let front = -Infinity;
  for (let i = 0; i < D; i++) {
    if (dorsal[i][0] > front) front = dorsal[i][0];
  }
  const len = Math.hypot(a[0] - prev[0], a[1] - prev[1]) || 1;
  const cx0 = a[0] + 0.14;
  const dx0 = Math.max(b[0] + 0.12, front + 0.20);
  const ctrlC: Point2D = [
    cx0 + curl * (a[0] + (0.38 * (a[0] - prev[0])) / len - cx0),
    a[1] - 0.36 + curl * (0.36 + (0.38 * (a[1] - prev[1])) / len),
  ];
  const ctrlD: Point2D = [dx0 + curl * (Math.max(dx0, front + 0.45) - dx0), b[1] + 0.08];

  const floorSeg = lc.slice(Math.min(8, lc.length - 1));
  let crownX = Infinity;
  let crownY = -Infinity;
  if (lt.length >= 4) {
    for (const tp of lt) {
      if (tp[0] < crownX) crownX = tp[0];
      if (tp[1] > crownY) crownY = tp[1];
    }
  }
  const hasTeeth = Number.isFinite(crownX) && Number.isFinite(crownY);
  const smoothstep = (e0: number, e1: number, x: number) => {
    const s = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
    return s * s * (3 - 2 * s);
  };
  const softMax = (v1: number, v2: number, k = 0.18) => 0.5 * (v1 + v2 + Math.hypot(v1 - v2, k));

  const ventral: Point2D[] = [a];
  const Q = 24;
  for (let r = 1; r <= Q; r++) {
    const t = r / Q;
    const u = 1 - t;
    const px = u * u * u * a[0] + 3 * u * u * t * ctrlC[0] + 3 * u * t * t * ctrlD[0] + t * t * t * b[0];
    let py = u * u * u * a[1] + 3 * u * u * t * ctrlC[1] + 3 * u * t * t * ctrlD[1] + t * t * t * b[1];
    const floorY = interpFloorY(floorSeg, px);
    let minY = floorY;
    if (hasTeeth) {
      const sTooth = smoothstep(crownX - 0.42, crownX + 0.22, px);
      const lift = Math.max(0, crownY - floorY);
      minY = floorY + sTooth * lift;
    }
    const edgeWeight = Math.sin(Math.PI * t);
    const kSmooth = 0.20 * edgeWeight + 0.02;
    py = r === Q ? Math.max(b[1], floorY) : softMax(py, minY, kSmooth);
    ventral.push([px, py]);
  }
  if (ventral.length >= 4) {
    const orig = ventral.map((pt): Point2D => [pt[0], pt[1]]);
    for (let r = 1; r < ventral.length - 1; r++) {
      const px = 0.25 * orig[r - 1][0] + 0.5 * orig[r][0] + 0.25 * orig[r + 1][0];
      const py = 0.25 * orig[r - 1][1] + 0.5 * orig[r][1] + 0.25 * orig[r + 1][1];
      const floorY = interpFloorY(floorSeg, px);
      ventral[r][0] = px;
      ventral[r][1] = Math.max(py, floorY);
    }
  }
  const contour: Point2D[] = [...dorsal.slice(0, D - 1), ...ventral];
  const outline: Point2D[] = [...contour, ...lc.slice(4, anchor).slice().reverse()];
  return {
    dorsal: clipTongueToLipAperture(dorsal, uH, lH),
    contour: clipTongueToLipAperture(contour, uH, lH),
    outline: clipTongueToLipAperture(outline, uH, lH),
  };
}

/**
 * Build non-overlapping SVG path(s) for the connected nasal + nasopharyngeal + oral airway (`fr.air`).
 * When `velum.gap > 0.005`, welds the oral cavity and outer nasal loop into one continuous polygon;
 * when closed, produces two strictly disjoint polygons above/below `velum.contact[1]` so `fill-rule="evenodd"`
 * with `staticAna.nasalIslandsD` never punches false holes.
 */
function buildConnectedAirwayPath(
  uc: readonly Point2D[],
  lc: readonly Point2D[],
  upperLipInner: readonly Point2D[],
  lowerLipInner: readonly Point2D[],
  velum: FiguraVelum | null,
  oralPts: readonly Point2D[],
): string {
  if (!velum || uc.length < 14 || lc.length < 5) {
    const nasalD = svgPoly(NASAL_OUTER_LOOP, true);
    const oralD = svgPoly(oralPts, true);
    return [nasalD, oralD].filter(Boolean).join(' ');
  }

  const postWallJoin: Point2D = [velum.wallAt(1.35), 1.35];
  const antBridge: Point2D = [Math.max(velum.joint[0], -1.45), Math.max(velum.joint[1], 0.85)];
  const lowerLipRev = lowerLipInner.slice().reverse();
  const lcRev = lc.slice().reverse();

  if (velum.gap > 0.005) {
    const openPoly: Point2D[] = [
      ...uc.slice(0, 9),
      [velum.wallAt(velum.contact[1]), velum.contact[1]],
      postWallJoin,
      ...NASAL_OUTER_ARC,
      antBridge,
      velum.joint,
      velum.contact,
      ...uc.slice(9),
      ...upperLipInner,
      ...lowerLipRev,
      ...lcRev,
    ];
    return svgPoly(openPoly, true);
  }

  const yAbove = velum.contact[1] + 0.01;
  const yBelow = velum.contact[1] - 0.01;
  const upperNasalPoly: Point2D[] = [
    [velum.wallAt(yAbove), yAbove],
    postWallJoin,
    ...NASAL_OUTER_ARC,
    antBridge,
    [velum.joint[0], Math.max(velum.joint[1], yAbove)],
  ];
  const lowerOralPoly: Point2D[] = [
    ...uc.slice(0, 9),
    [velum.wallAt(yBelow), yBelow],
    [velum.contact[0], yBelow],
    ...uc.slice(9),
    ...upperLipInner,
    ...lowerLipRev,
    ...lcRev,
  ];
  return `${svgPoly(upperNasalPoly, true)} ${svgPoly(lowerOralPoly, true)}`;
}

/**
 * Unpack a VTL 2.4 `batch-contours` JSON response (`parts`, `part_sizes`, `items[].pts`)
 * into per-frame `VtlContourFrameInput` objects.
 */
export function unpackBatchContoursItems(response: VtlBatchContoursResponse): VtlContourFrameInput[] {
  const { parts, part_sizes: sizes, items } = response;
  if (!Array.isArray(parts) || !Array.isArray(sizes) || parts.length !== sizes.length) {
    throw new Error('batch-contours 响应缺少有效的 parts / part_sizes 定义');
  }
  return items.map((item) => {
    const contours: VtlContourMap = {};
    let offset = 0;
    for (let pIdx = 0; pIdx < parts.length; pIdx++) {
      const count = sizes[pIdx];
      const pts: Point2D[] = new Array(count);
      for (let i = 0; i < count; i++) {
        pts[i] = [item.pts[offset] ?? 0, item.pts[offset + 1] ?? 0];
        offset += 2;
      }
      contours[parts[pIdx]] = pts;
    }
    return {
      contours,
      nasal_port_area_cm2: item.nasal,
      nasal: item.nasal,
      lm: item.lm,
      floorRib: item.frib,
    };
  });
}

/**
 * Pack one VTL 2.4 contour frame + 19-dim `tractParams` at timestamp `timeSec` into the exact
 * 23-key `PackedStageFrame` consumed by `website/lisao/lisao.js` `paintHeadSvg()`.
 */
export function packVtlContourToStageFrame(
  input: VtlContourFrameInput,
  tractParams19: readonly number[],
  timeSec: number,
): PackedStageFrame {
  if (!Number.isFinite(timeSec) || timeSec < 0) {
    throw new RangeError(`timeSec (${timeSec}) 须为非负有限秒数`);
  }
  if (!Array.isArray(tractParams19) || tractParams19.length < 19) {
    throw new RangeError(`tractParams19 须包含 19 维 VTL 声道参数（当前长度 ${tractParams19?.length ?? 0}）`);
  }
  const c = input.contours;
  const uc = c.upper_cover ?? [];
  const lc = c.lower_cover ?? [];
  const lt = c.lower_teeth ?? [];
  const epi = c.epiglottis ?? [];

  const rawJa = tractParams19[3];
  const rawJx = tractParams19[2];
  const ja = r2(Number.isFinite(rawJa) ? clamp(rawJa, -7, 0) : -3);
  const jx = r2(Number.isFinite(rawJx) ? clamp(rawJx, -0.5, 0) : 0);

  const rawNasal = input.nasal_port_area_cm2 ?? input.nasal ?? 0;
  const nasalArea = Math.max(0, Number.isFinite(rawNasal) ? rawNasal : 0);

  const lips = buildFiguraLips(c);
  const velum = buildFiguraVelum(c, nasalArea);

  let upperTrimmed = lips.upper;
  let lowerTrimmed = lips.lower;
  if (lips.upper.length >= 5 && lips.lower.length >= 5 && lc.length >= 5) {
    const face = faceProfile(
      HEAD_OUTLINE,
      HEAD_MARKS,
      { upper_lip: lips.upper, lower_lip: lips.lower, lower_cover: lc },
      ja,
      jx,
    );
    upperTrimmed = lips.upper.slice(0, clamp(face.upperEnd + 1, 4, lips.upper.length));
    lowerTrimmed = lips.lower.slice(0, clamp(face.lowerEnd + 1, 4, lips.lower.length));
  }

  const uH = lips.upper[clamp(lips.edge, 0, Math.max(0, lips.upper.length - 1))];
  const lH = lips.lower[clamp(lips.edge, 0, Math.max(0, lips.lower.length - 1))];
  const anchor = clamp(Math.round(input.floorRib ?? 10), 5, Math.max(5, lc.length - 1));
  const tongue = buildFiguraTongue(c, tractParams19, input.lm, anchor, uH, lH);

  const upperLipInner = lips.upper.slice(0, Math.min(4, lips.upper.length));
  const lowerLipInner = lips.lower.slice(0, Math.min(5, lips.lower.length));
  const oralPts =
    uc.length >= 2 && lc.length >= 2 && c.upper_lip?.length && lowerLipInner.length
      ? (oralSectionBoundary({
          contours: {
            ...c,
            upper_cover: uc,
            lower_cover: lc,
            upper_lip: [c.upper_lip[0], ...upperLipInner],
            lower_lip: lowerLipInner,
          },
        }) as Point2D[])
      : [...uc, ...lc.slice().reverse()];

  const ulp = simplifyPolyline(upperTrimmed, 0.008).map(([x, y]): Point2D => [r2(x), r2(y)]);
  const llp = simplifyPolyline(lowerTrimmed, 0.008).map(([x, y]): Point2D => [r2(x), r2(y)]);
  const lc5 = lc.slice(0, 5).map(([x, y]): Point2D => [r2(x), r2(y)]);

  const upperRed = upperTrimmed.slice(
    Math.max(0, lips.edge - 7),
    Math.min(upperTrimmed.length, lips.edge + 11),
  );
  const lowerRed = lowerTrimmed.slice(
    Math.max(0, lips.edge - 7),
    Math.min(lowerTrimmed.length, lips.edge + 11),
  );

  const air = buildConnectedAirwayPath(uc, lc, upperLipInner, lowerLipInner, velum, oralPts);
  const or = svgPoly(oralPts, true);
  const nc = velum ? r2(-velum.contact[1]) : -0.85;
  const lw2 = lc.length > anchor ? svgCurve(lc.slice(anchor), false) : '';
  const to = svgPoly(tongue.outline, true);
  const ts = svgCurve(tongue.dorsal, false);
  const tf = svgCurve(tongue.contour, false);
  const tr = lc.length > anchor ? svgPoly([lc[4], ...lc.slice(8, anchor + 1)], false) : '';
  const ltm = lt.length >= 3 ? svgPoly(lt, true) : '';
  const ltCurve = lt.length >= 3 ? svgCurve(roundedPoly(lt, true), true) : '';
  const ulr = svgCurve(upperRed, false);
  const llr = svgCurve(lowerRed, false);
  const vf = velum ? svgCurve(velum.profile, true) : '';
  const ve = velum ? svgCurve(velum.exposedProfile, false) : '';
  const vr = velum ? r2(velum.root[0]) : 0;
  const ep = epi.length >= 3 ? svgCurve(leafPoly(epi, 0.13, 0.035), true) : '';

  return {
    t: r3(timeSec),
    nas: r3(nasalArea),
    ja,
    jx,
    ulp,
    llp,
    lc5,
    air,
    or,
    nc,
    lw2,
    to,
    ts,
    tf,
    tr,
    ltm,
    lt: ltCurve,
    ulr,
    llr,
    vf,
    ve,
    vr,
    ep,
  };
}

/**
 * Convenience batch packer converting an entire `batch-contours` response + aligned 19-dim
 * `tractParamsList` into an array of 25 fps `PackedStageFrame`s.
 */
export function packVtlBatchContoursToStageFrames(
  response: VtlBatchContoursResponse,
  tractParamsList: readonly (readonly number[])[],
  fps = 25,
  startTimeSec = 0,
): PackedStageFrame[] {
  if (!Number.isFinite(fps) || fps <= 0) {
    throw new RangeError(`fps (${fps}) 须为正有限帧率`);
  }
  const unpacked = unpackBatchContoursItems(response);
  if (unpacked.length !== tractParamsList.length) {
    throw new RangeError(
      `batch-contours 帧数 (${unpacked.length}) 与 tractParamsList 长度 (${tractParamsList.length}) 不一致`,
    );
  }
  return unpacked.map((frame, i) => packVtlContourToStageFrame(frame, tractParamsList[i], startTimeSec + i / fps));
}
