/**
 * 「声形海报」(Figura) stage look: a flat night-indigo backdrop, a pale registered head
 * silhouette with Figure-2 midsagittal anatomy (accurate soft palate/uvula, connected oral &
 * nasal airway, incisors, lips, and vermilion tongue), a vertical title over a full moon on the
 * right, and an automatic middle band (live piano roll for sung phrases, five-level tone/F0 &
 * narrow IPA spotlight for spoken phrases).
 *
 * Canvas 2D / serialized SVG only, so the monitor preview and the MP4/WebM export match.
 * Colours are fixed export colours and do not follow the UI skin tokens.
 */
import type { Clip, VcProject } from '@vocalcut/core';
import { faceProfile, profileLandmarks } from '../../../packages/vocal-tract-view/face-model.mjs';
import { oralSectionBoundary } from '../../../packages/vocal-tract-view/geometry.mjs';
import registeredHead from '@/vendor/m27-tract-studio/registered-head.json';
import type { PaintableTractFrame } from '@/data/reference-geometry';
import { t } from '@/i18n';
import { LYRIC_FONT_STACK, stageSansFont, stageSerifFont, type StageCaptionBounds } from './stage-caption';

export const FIGURA_COLORS = {
  bg: '#172340',
  bgDeep: '#101a33',
  glow: '#20305a',
  stageBg: '#121d38',
  airway: '#131f3b',
  cream: '#f4ead8',
  skinEdge: '#9e8d7c',
  wall: '#4d3a37',
  ink: '#1c1210',
  accent: '#e5482b',
  footnoteRed: '#ff7054',
  tongueBase: '#f0dfd2',
  tongueTint: '#dd583f',
  tongueEdge: '#d94227',
  lipTint: '#cd6c64',
  velumTint: '#bd7272',
  toothFill: '#fdfaf3',
  toothEdge: '#7b6c5d',
  epiFill: '#dfc5b2',
  gold: '#f0b872',
  cyan: '#7dd3c7',
  grid: 'rgba(244,234,216,0.06)',
  blackRow: 'rgba(12,20,40,0.55)',
} as const;

const SVG = 'http://www.w3.org/2000/svg';
const HEAD_MARKS = profileLandmarks(registeredHead.outline);
const NASAL_LOOPS = registeredHead.nasal as Pt[][];
/**
 * Poster crop matching the cover art (tract-renderer SVG units, y down). With the stage's default
 * tract transform (x 25 %, y 50 %, scale 1.35) the lips land near (470 px, 640 px) at 60 px/cm, the
 * face fills the left third and the back of the head runs off the left edge. The box extends far
 * behind the head so a user-moved head never shows a crop edge.
 */
export const FIGURA_2D_VIEWBOX = { x: -6.233, y: -8.857, w: 26.0, h: 17.98 } as const;
/** Enlarged portrait crop for speech mode so the complete oral, nasal & pharyngeal airway fills the left column. */
export const FIGURA_SPEECH_2D_VIEWBOX = { x: -4.75, y: -7.65, w: 12.90, h: 19.35 } as const;
/** Anterior limit of the face (nose tip, cm) used to place the middle band. */
export const FIGURA_NOSE_X = 8.1;
const SERIF = '"VC Noto Serif SC","Noto Serif CJK SC","Source Han Serif SC","Songti SC",serif';
const SANS = '"VC Inter","VC Noto Sans SC","Segoe UI","Microsoft YaHei",sans-serif';
const MONO = '"JetBrains Mono","Consolas",monospace';
const LYRIC_SERIF = LYRIC_FONT_STACK + ',serif';

type Pt = [number, number];
let figuraSvgUid = 0;

function chaikin(pts: readonly Pt[], iterations: number, closed = false): Pt[] {
  let out: Pt[] = pts.map(p => [p[0], p[1]]);
  for (let k = 0; k < iterations && out.length > 2; k++) {
    const next: Pt[] = closed ? [] : [out[0]];
    const m = closed ? out.length : out.length - 1;
    for (let i = 0; i < m; i++) {
      const a = out[i], b = out[(i + 1) % out.length];
      next.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]);
    }
    if (!closed) next.push(out[out.length - 1]);
    out = next;
  }
  return out;
}

/** VTL contours are y-up (cm); the stage SVG uses the tract renderer's y-down frame. */
function svgPath(pts: readonly Pt[], close = false): string {
  if (pts.length < 2) return '';
  return 'M' + pts.map(([x, y]) => x.toFixed(3) + ',' + (-y).toFixed(3)).join(' L') + (close ? ' Z' : '');
}

function svgCurve(pts: readonly Pt[], close = false): string {
  if (pts.length < 3) return svgPath(pts, close);
  const at = (p: Pt) => p[0].toFixed(3) + ',' + (-p[1]).toFixed(3);
  const mid = (a: Pt, b: Pt) => ((a[0] + b[0]) * .5).toFixed(3) + ',' + (-(a[1] + b[1]) * .5).toFixed(3);
  const n = pts.length;
  if (close) {
    let d = 'M' + mid(pts[n - 1], pts[0]);
    for (let i = 0; i < n; i++) d += ' Q' + at(pts[i]) + ' ' + mid(pts[i], pts[(i + 1) % n]);
    return d + ' Z';
  }
  let d = 'M' + at(pts[0]) + ' L' + mid(pts[0], pts[1]);
  for (let i = 1; i < n - 1; i++) d += ' Q' + at(pts[i]) + ' ' + mid(pts[i], pts[i + 1]);
  return d + ' L' + at(pts[n - 1]);
}

function roundedPoly(pts: readonly Pt[], close = true): Pt[] {
  if (pts.length < 2) return pts.map(p => [p[0], p[1]]);
  const last = pts[pts.length - 1];
  const open = close && pts.length > 1 && Math.hypot(pts[0][0] - last[0], pts[0][1] - last[1]) < 1e-5
    ? pts.slice(0, -1)
    : pts;
  const out: Pt[] = [];
  const lim = open.length - (close ? 0 : 1);
  for (let i = 0; i < lim; i++) {
    const a = open[i], b = open[(i + 1) % open.length];
    out.push(
      [0.78 * a[0] + 0.22 * b[0], 0.78 * a[1] + 0.22 * b[1]],
      [0.22 * a[0] + 0.78 * b[0], 0.22 * a[1] + 0.78 * b[1]],
    );
  }
  return close ? out : [open[0], ...out, open[open.length - 1]];
}

function leafPoly(pts: readonly Pt[], base: number, tip: number): Pt[] {
  if (pts.length < 2) return [];
  const left: Pt[] = [], right: Pt[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const half = base + (tip - base) * i / (pts.length - 1);
    const nx = -(b[1] - a[1]) / len * half;
    const ny = (b[0] - a[0]) / len * half;
    left.push([p[0] + nx, p[1] + ny]);
    right.push([p[0] - nx, p[1] - ny]);
  }
  return [...left, ...right.reverse()];
}

function buildFiguraLips(c: Record<string, Pt[]>) {
  const uRaw = c.upper_lip ?? [], lRaw = c.lower_lip ?? [];
  if (uRaw.length < 5 || lRaw.length < 5) return { upper: uRaw, lower: lRaw, edge: 4 };
  const seam = 0.5 * (uRaw[4][1] + lRaw[4][1]);
  const up = chaikin(uRaw.slice(1).map(p => [p[0], Math.max(p[1], seam)] as Pt), 2);
  const lo = chaikin(lRaw.slice(1).map(p => [p[0], Math.min(p[1], seam)] as Pt), 2);
  const edge = Math.round(3 / Math.max(1, uRaw.length - 2) * (up.length - 1));
  return { upper: up, lower: lo, edge };
}

function buildFiguraVelum(c: Record<string, Pt[]>, nasalArea: number) {
  const uc = c.upper_cover ?? [], u = c.uvula ?? [];
  if (uc.length < 14 || u.length < 3) return null;
  const area = Math.max(0, Number.isFinite(nasalArea) ? nasalArea : 0);
  const free = uc[9], root = uc[13], tip = u[u.length - 1];
  const a7 = uc[7], b8 = uc[8];
  const wallAt = (y: number) => a7[0] + (y - a7[1]) * (b8[0] - a7[0]) / ((b8[1] - a7[1]) || 1);
  const wall = wallAt(free[1] + 0.65);
  const clearance = Math.max(0.001, u[0][0] - wall + 0.001);
  const gap = Math.min(2 * area / (Math.PI * 1.6), clearance);
  const contact: Pt = [wall + gap, free[1] + 0.65];

  const ant1: Pt = [free[0] * 0.76 + tip[0] * 0.24 + 0.02, free[1] * 0.66 + tip[1] * 0.34];
  const ant2: Pt = [free[0] * 0.40 + tip[0] * 0.60 + 0.01, free[1] * 0.28 + tip[1] * 0.72];
  const lower: Pt[] = [...uc.slice(9, 14).slice().reverse(), ant1, ant2, tip];
  const back: Pt[] = u.slice(0, -1).slice().reverse();
  const shoulder = back[back.length - 1];
  const joint: Pt = [contact[0], Math.max(contact[1], shoulder[1] + 0.30)];
  const roof: Pt[] = [];
  for (let i = 1; i <= 20; i++) {
    const first = i <= 6;
    const t = first ? i / 6 : (i - 6) / 14;
    const v = 1 - t;
    const pa: Pt = first ? shoulder : joint;
    const pb: Pt = first ? joint : [root[0], root[1] + 0.32];
    const rise = (joint[1] - shoulder[1]) / 3;
    const pc: Pt = first ? [shoulder[0], shoulder[1] + rise] : [joint[0], joint[1] + 0.40];
    const pd: Pt = first ? [joint[0], joint[1] - rise] : [root[0] - 0.65, root[1] + 0.48];
    roof.push([
      v * v * v * pa[0] + 3 * v * v * t * pc[0] + 3 * v * t * t * pd[0] + t * t * t * pb[0],
      v * v * v * pa[1] + 3 * v * v * t * pc[1] + 3 * v * t * t * pd[1] + t * t * t * pb[1],
    ]);
  }
  return {
    profile: [...lower, ...back, ...roof] as Pt[],
    exposedProfile: [...lower, ...back] as Pt[],
    root,
    tip,
    contact,
    joint,
    gap,
    wall,
    wallAt,
  };
}

function interpFloorY(floorSeg: readonly Pt[], x: number): number {
  if (!floorSeg.length) return -3.4;
  if (x <= floorSeg[0][0]) return floorSeg[0][1];
  for (let i = 1; i < floorSeg.length; i++) {
    const a = floorSeg[i - 1], b = floorSeg[i];
    if (x <= b[0] + 1e-6) {
      const span = b[0] - a[0];
      if (Math.abs(span) < 1e-6) return Math.max(a[1], b[1]);
      const t = Math.max(0, Math.min(1, (x - a[0]) / span));
      return a[1] + t * (b[1] - a[1]);
    }
  }
  return floorSeg[floorSeg.length - 1][1];
}

function buildFiguraTongue(c: Record<string, Pt[]>, params: readonly number[]) {
  const tg = c.tongue ?? [], lc = c.lower_cover ?? [], lt = c.lower_teeth ?? [];
  if (c.tongue_outline?.length && c.tongue_surface?.length) {
    return { dorsal: c.tongue_surface, contour: c.tongue_surface, outline: c.tongue_outline };
  }
  const D = Math.min(34, tg.length);
  if (D < 6 || lc.length < 11) {
    return { dorsal: tg, contour: tg, outline: tg };
  }
  const dorsal = tg.slice(0, D);
  const anchor = 10;
  const b = lc[anchor];
  const a = dorsal[D - 1], prev = dorsal[D - 2];
  const lm = params.slice(8, 16);
  const ttx = Number.isFinite(lm[2]) ? lm[2] : a[0];
  const tty = Number.isFinite(lm[3]) ? lm[3] : a[1];
  const tbx = Number.isFinite(lm[4]) ? lm[4] : dorsal[Math.min(D - 1, 21)][0];
  const tby = Number.isFinite(lm[5]) ? lm[5] : dorsal[Math.min(D - 1, 21)][1];
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  const curl = clamp01((tbx - ttx) / 0.75) * clamp01((tty - tby) / 0.5);

  let front = -Infinity;
  for (let i = 0; i < D; i++) if (dorsal[i][0] > front) front = dorsal[i][0];
  const len = Math.hypot(a[0] - prev[0], a[1] - prev[1]) || 1;
  const cx0 = a[0] + 0.14;
  const dx0 = Math.max(b[0] + 0.12, front + 0.20);
  const ctrlC: Pt = [
    cx0 + curl * (a[0] + 0.38 * (a[0] - prev[0]) / len - cx0),
    a[1] - 0.36 + curl * (0.36 + 0.38 * (a[1] - prev[1]) / len),
  ];
  const ctrlD: Pt = [
    dx0 + curl * (Math.max(dx0, front + 0.45) - dx0),
    b[1] + 0.08,
  ];

  const floorSeg = lc.slice(8);
  let crownX = Infinity, crownY = -Infinity;
  if (lt.length >= 4) {
    for (const tp of lt) {
      if (tp[0] < crownX) crownX = tp[0];
      if (tp[1] > crownY) crownY = tp[1];
    }
  }
  const hasTeeth = Number.isFinite(crownX) && Number.isFinite(crownY);
  const smoothstep = (e0: number, e1: number, x: number) => {
    const s = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-6, e1 - e0)));
    return s * s * (3 - 2 * s);
  };
  const softMax = (v1: number, v2: number, k = 0.18) => 0.5 * (v1 + v2 + Math.hypot(v1 - v2, k));

  const ventral: Pt[] = [a];
  const Q = 24;
  for (let r = 1; r <= Q; r++) {
    const t = r / Q, u = 1 - t;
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
    const orig = ventral.map(pt => [pt[0], pt[1]] as Pt);
    for (let r = 1; r < ventral.length - 1; r++) {
      const px = 0.25 * orig[r - 1][0] + 0.5 * orig[r][0] + 0.25 * orig[r + 1][0];
      const py = 0.25 * orig[r - 1][1] + 0.5 * orig[r][1] + 0.25 * orig[r + 1][1];
      const floorY = interpFloorY(floorSeg, px);
      ventral[r][0] = px;
      ventral[r][1] = Math.max(py, floorY);
    }
  }
  const contour = [...dorsal.slice(0, D - 1), ...ventral];
  const outline = [...contour, ...lc.slice(4, anchor).slice().reverse()];
  return { dorsal, contour, outline };
}

function el(tag: string, attrs: Record<string, string | number>, parent: Element): SVGElement {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  parent.appendChild(node);
  return node;
}

export interface FiguraTongueOverlay {
  frame: PaintableTractFrame;
  color: string;
  opacity?: number;
}

export interface PaintFiguraTractOptions {
  /** Show subtle velopharyngeal open/closed status badge in the lower-left neck (speech mode). */
  showVelumBadge?: boolean;
  /** Override primary tongue dorsal accent color (used in multi-voice chorus mode). */
  tongueAccent?: string;
  /** Override primary tongue internal wash tint color. */
  tongueTint?: string;
  /** Override primary tongue rim edge color. */
  tongueEdge?: string;
  /** Co-singing secondary voices rendered as crisp colored tongue ribbons inside the same oral cavity. */
  overlayTongues?: readonly FiguraTongueOverlay[];
}

/**
 * Paint one tract frame in the upgraded Figure-2 Figura look into `svg` (viewBox in tract-renderer SVG units).
 * Uses pure VTL contours, nasal port area, registered head & nasal reference, accurate soft-palate/uvula
 * teardrop, silky vermilion tongue, incisors with lip-seam bridge, lips, and epiglottis.
 */
export function paintFiguraTract(
  svg: SVGSVGElement,
  frame: PaintableTractFrame,
  viewBox: { x: number; y: number; w: number; h: number } = FIGURA_2D_VIEWBOX,
  options: PaintFiguraTractOptions = {},
): void {
  const c = frame.contours as Record<string, Pt[]>;
  const uid = `fig_${++figuraSvgUid}`;
  svg.replaceChildren();
  svg.setAttribute('viewBox', `${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`);
  const defs = el('defs', {}, svg);
  const root = el('g', { 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, svg);

  const ja = Number.isFinite(frame.params[3]) ? Math.min(0, Math.max(-7, frame.params[3])) : 0;
  const jx = Number.isFinite(frame.params[2]) ? Math.min(0, Math.max(-.5, frame.params[2])) : 0;
  const nasalArea = Math.max(0, Number.isFinite(frame.nasal_area_cm2) ? frame.nasal_area_cm2 : 0);
  const hasFull = (c.upper_lip?.length ?? 0) > 4
    && (c.lower_lip?.length ?? 0) > 4
    && (c.upper_cover?.length ?? 0) >= 14
    && (c.lower_cover?.length ?? 0) >= 11;

  if (!hasFull) {
    // Graceful minimal fallback for incomplete contours
    const nasalG = el('g', { fill: 'none', stroke: FIGURA_COLORS.ink, 'stroke-opacity': .24, 'stroke-width': .032 }, root);
    for (const p of NASAL_LOOPS) el('path', { d: svgPath(p, true) }, nasalG);
    if (c.tongue?.length) {
      el('path', { d: svgPath(chaikin(c.tongue, 3)), fill: 'none', stroke: options.tongueAccent ?? FIGURA_COLORS.accent, 'stroke-width': .3 }, root);
    }
    if (options.overlayTongues?.length) {
      for (const ov of options.overlayTongues) {
        const ovPts = (ov.frame.contours as Record<string, Pt[]>).tongue;
        if (ovPts?.length) {
          el('path', {
            d: svgPath(chaikin(ovPts, 3)),
            fill: 'none',
            stroke: ov.color,
            'stroke-width': .20,
            opacity: ov.opacity ?? 0.88,
          }, root);
        }
      }
    }
    return;
  }

  const face = faceProfile(registeredHead.outline, HEAD_MARKS, c, ja, jx);
  const headD = svgCurve(face.outline as Pt[], true);
  const belowD = svgCurve(face.below as Pt[], false);
  const aboveD = svgCurve(face.above as Pt[], false);
  const lips = buildFiguraLips(c);
  const velum = buildFiguraVelum(c, nasalArea);
  const tongue = buildFiguraTongue(c, frame.params);
  const uc = c.upper_cover ?? [], lc = c.lower_cover ?? [];

  const tongueOutlineD = svgPath(tongue.outline, true);
  const teethMaskD = ['upper_teeth', 'lower_teeth']
    .map(name => (c[name]?.length ? svgPath(c[name], true) : ''))
    .filter(Boolean)
    .join(' ');
  const velumFillD = velum ? svgCurve(velum.profile, true) : '';
  const velumEdgeD = velum ? svgCurve(velum.exposedProfile, false) : '';
  const nasalCutD = NASAL_LOOPS.map(p => svgPath(p, true)).join(' ');
  const oralPts = oralSectionBoundary({ contours: c }) as Pt[];
  const oralD = svgPath(oralPts, true);

  // 1. Warm cream head silhouette
  el('path', { d: headD, fill: FIGURA_COLORS.cream, stroke: 'none' }, root);

  // 2. Clips & tissue mask
  const idOutTeeth = `${uid}-tongueOutsideTeeth`;
  const idTissueMask = `${uid}-sectionOutsideTissue`;
  const idTongueClip = `${uid}-tongueTissueSide`;
  const idDentalClip = `${uid}-rigidDentalClip`;
  const idVelumGrad = `${uid}-velumTone`;

  const tongueClear = el('clipPath', { id: idOutTeeth, clipPathUnits: 'userSpaceOnUse' }, defs);
  el('path', { d: `M-1000,-1000H1000V1000H-1000Z ${teethMaskD}`, 'clip-rule': 'evenodd' }, tongueClear);

  const tissueMask = el('mask', { id: idTissueMask, maskUnits: 'userSpaceOnUse', x: -1000, y: -1000, width: 2000, height: 2000 }, defs);
  el('rect', { x: -1000, y: -1000, width: 2000, height: 2000, fill: 'white' }, tissueMask);
  if (tongueOutlineD) el('path', { d: tongueOutlineD, fill: 'black' }, tissueMask);
  if (teethMaskD) el('path', { d: teethMaskD, fill: 'black' }, tissueMask);
  if (velumFillD) el('path', { d: velumFillD, fill: 'black' }, tissueMask);

  // 3. Connected Oral + Nasopharyngeal + Nasal Airway
  const airwayGroup = el('g', { mask: `url(#${idTissueMask})` }, root);
  // Nasal cavity with turbinate islands punched out via evenodd
  el('path', { d: nasalCutD, fill: FIGURA_COLORS.airway, stroke: 'none', 'fill-rule': 'evenodd' }, airwayGroup);
  // Nasopharyngeal connector welding posterior pharynx -> nasal outlet (nasal[0][33..34])
  if (velum) {
    const postTop: Pt = [-2.44, 1.95];
    const antTop: Pt = [-1.51, 1.68];
    const upperFunnel: Pt[] = [
      [velum.wallAt(0.6), 0.6],
      [velum.wallAt(1.35), 1.35],
      postTop,
      [-1.96, 2.08],
      antTop,
      [Math.max(velum.joint[0], -1.45), Math.max(velum.joint[1], 0.85)],
      velum.joint,
      velum.contact,
    ];
    el('path', { d: svgPath(upperFunnel, true), fill: FIGURA_COLORS.airway, stroke: 'none' }, airwayGroup);
    if (velum.gap > 0.015) {
      const vpChannel: Pt[] = [
        uc[7],
        uc[8],
        [velum.wallAt(velum.contact[1] + 0.15), velum.contact[1] + 0.15],
        [velum.contact[0] + 0.06, velum.contact[1] + 0.15],
        velum.contact,
        uc[9],
      ];
      el('path', { d: svgPath(vpChannel, true), fill: FIGURA_COLORS.airway, stroke: 'none' }, airwayGroup);
    }
  }
  // Oral & pharyngeal cavity
  el('path', { d: oralD, fill: FIGURA_COLORS.airway, stroke: FIGURA_COLORS.airway, 'stroke-width': 0.05 }, airwayGroup);

  // Cover the tiny Bezier bow of headD across the open lip chord [lower_lip[0] -> upper_lip[0]]
  const uLipPts = lips.upper, lLipPts = lips.lower;
  if (uLipPts.length && lLipPts.length) {
    const u0 = uLipPts[0], l0 = lLipPts[0];
    const gapBridgeD = svgPath([
      [l0[0] - 0.04, l0[1]],
      [l0[0] + 0.14, l0[1]],
      [u0[0] + 0.14, u0[1]],
      [u0[0] - 0.04, u0[1]],
    ], true);
    el('path', { d: gapBridgeD, fill: FIGURA_COLORS.airway, stroke: 'none' }, airwayGroup);
  }

  // Subtle nasal cavity wall outline (clipped strictly above the nasopharyngeal outlet so no bar crosses the throat)
  const idNasalClip = `${uid}-nasalRefClip`;
  const nasalClip = el('clipPath', { id: idNasalClip, clipPathUnits: 'userSpaceOnUse' }, defs);
  el('rect', { x: -1000, y: -1000, width: 2000, height: 1000 - 1.98 }, nasalClip);
  el('path', {
    d: nasalCutD,
    fill: 'none',
    stroke: FIGURA_COLORS.wall,
    'stroke-opacity': 0.52,
    'stroke-width': 0.04,
    'clip-path': `url(#${idNasalClip})`,
    mask: `url(#${idTissueMask})`,
  }, root);

  // 4. Face skin contour
  for (const d of [belowD, aboveD]) {
    el('path', { d, fill: 'none', stroke: FIGURA_COLORS.skinEdge, 'stroke-width': 0.045, opacity: 0.72 }, root);
  }

  // 5. Fixed anatomical walls (posterior pharynx, hard palate, lower pharynx/mandible floor)
  for (const seg of [uc.slice(0, 9), uc.slice(13), lc.slice(0, 5), lc.slice(10)]) {
    if (seg.length < 2) continue;
    const d = svgCurve(seg, false);
    el('path', { d, fill: 'none', stroke: FIGURA_COLORS.wall, 'stroke-width': 0.19, opacity: 0.16 }, root);
    el('path', { d, fill: 'none', stroke: FIGURA_COLORS.wall, 'stroke-width': 0.06, opacity: 0.92 }, root);
  }

  const rooted = (parent: Element, d: string, reach: number, clipRef: string) => {
    const steps = 16;
    for (let step = 0; step < steps; step++) {
      el('path', {
        d,
        fill: 'none',
        stroke: FIGURA_COLORS.cream,
        'stroke-width': (2 * reach * Math.pow(1 - step / steps, 1.3) + 0.04).toFixed(3),
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        opacity: 0.135,
        'clip-path': clipRef,
      }, parent);
    }
  };

  // 6. Silky primary tongue (+ optional multi-voice chorus tongue ribbons clipped outside teeth)
  const primaryTint = options.tongueTint ?? FIGURA_COLORS.tongueTint;
  const primaryEdge = options.tongueEdge ?? FIGURA_COLORS.tongueEdge;
  const primaryAccent = options.tongueAccent ?? FIGURA_COLORS.accent;
  if (tongueOutlineD) {
    const tongueClip = el('clipPath', { id: idTongueClip, clipPathUnits: 'userSpaceOnUse' }, defs);
    el('path', { d: tongueOutlineD }, tongueClip);
    const tongueLayer = el('g', { 'clip-path': `url(#${idOutTeeth})` }, root);
    el('path', { d: tongueOutlineD, fill: FIGURA_COLORS.tongueBase }, tongueLayer);
    const dorsalD = svgCurve(tongue.dorsal, false);
    const contourD = svgCurve(tongue.contour, false);
    const tSteps = 22;
    for (let step = 0; step < tSteps; step++) {
      el('path', {
        d: dorsalD,
        fill: 'none',
        stroke: primaryTint,
        'stroke-width': (3.2 * Math.pow(1 - step / tSteps, 1.5) + 0.16).toFixed(3),
        opacity: 0.054,
        'clip-path': `url(#${idTongueClip})`,
      }, tongueLayer);
    }
    if (lc.length >= 11) {
      rooted(tongueLayer, svgPath([lc[4], ...lc.slice(8, 11)], false), 0.95, `url(#${idTongueClip})`);
    }
    if (options.overlayTongues?.length) {
      for (const ov of options.overlayTongues) {
        const ovContours = ov.frame.contours as Record<string, Pt[]>;
        const ovBuilt = buildFiguraTongue(ovContours, ov.frame.params);
        if (ovBuilt.dorsal.length < 3) continue;
        const ovD = svgCurve(ovBuilt.dorsal, false);
        const ovOp = ov.opacity ?? 0.88;
        el('path', { d: ovD, fill: 'none', stroke: ov.color, 'stroke-width': 0.34, opacity: +(ovOp * 0.22).toFixed(3) }, tongueLayer);
        el('path', { d: ovD, fill: 'none', stroke: ov.color, 'stroke-width': 0.155, opacity: +ovOp.toFixed(3) }, tongueLayer);
      }
    }
    el('path', { d: contourD, fill: 'none', stroke: primaryEdge, 'stroke-width': 0.11, opacity: 0.96 }, tongueLayer);
    el('path', { d: dorsalD, fill: 'none', stroke: primaryAccent, 'stroke-width': 0.20, opacity: 0.96 }, tongueLayer);
  }

  // 7. Rigid dental cut + crisp incisors
  if (teethMaskD) {
    const dentalClip = el('clipPath', { id: idDentalClip, clipPathUnits: 'userSpaceOnUse' }, defs);
    el('path', { d: teethMaskD }, dentalClip);
    const dentalLayer = el('g', { 'clip-path': `url(#${idDentalClip})` }, root);
    el('rect', { x: viewBox.x - 4, y: viewBox.y - 4, width: viewBox.w + 8, height: viewBox.h + 8, fill: FIGURA_COLORS.stageBg }, dentalLayer);
    el('path', { d: headD, fill: FIGURA_COLORS.cream }, dentalLayer);
    for (const tn of ['upper_teeth', 'lower_teeth'] as const) {
      if ((c[tn]?.length ?? 0) >= 3) {
        el('path', {
          d: svgCurve(roundedPoly(c[tn], true), true),
          fill: FIGURA_COLORS.toothFill,
          stroke: FIGURA_COLORS.toothEdge,
          'stroke-width': 0.052,
        }, root);
      }
    }
  }

  // 8. Upper & lower lips
  const lipSpecs: Array<[string, Pt[], number | undefined, number]> = [
    ['upperLip', lips.upper, face.upperEnd, c.upper_lip?.length ?? 0],
    ['lowerLip', lips.lower, face.lowerEnd, c.lower_lip?.length ?? 0],
  ];
  for (const [keyName, rawProf, endIdx, rawLen] of lipSpecs) {
    if (rawProf.length < 4) continue;
    let prof = rawProf;
    if (Number.isFinite(endIdx) && rawLen > 2) {
      const keep = Math.max(4, Math.min(rawProf.length, Math.round((((endIdx as number) + 1) / rawLen) * rawProf.length)));
      prof = rawProf.slice(0, keep);
    }
    const red = prof.slice(Math.max(0, lips.edge - 7), Math.min(prof.length, lips.edge + 11));
    const secD = svgPath(prof, true);
    const redD = svgCurve(red, false);
    const rootD = svgPath([prof[prof.length - 1], prof[0]], false);
    const clipId = `${uid}-${keyName}`;
    const clip = el('clipPath', { id: clipId, clipPathUnits: 'userSpaceOnUse' }, defs);
    el('path', { d: secD }, clip);
    const g = el('g', {}, root);
    for (let step = 0; step < 8; step++) {
      el('path', {
        d: redD,
        fill: 'none',
        stroke: FIGURA_COLORS.lipTint,
        'stroke-width': (1.25 * Math.pow(1 - step / 8, 1.4) + 0.18).toFixed(3),
        opacity: 0.11,
        'clip-path': `url(#${clipId})`,
      }, g);
    }
    rooted(g, rootD, 0.30, `url(#${clipId})`);
  }

  // 9. Accurate Soft Palate & Teardrop Uvula
  if (velum) {
    const velumGrad = el('linearGradient', {
      id: idVelumGrad,
      gradientUnits: 'userSpaceOnUse',
      x1: velum.root[0].toFixed(3),
      y1: 0,
      x2: (velum.root[0] - 1.65).toFixed(3),
      y2: 0,
    }, defs);
    el('stop', { offset: 0, 'stop-color': FIGURA_COLORS.velumTint, 'stop-opacity': 0 }, velumGrad);
    el('stop', { offset: 1, 'stop-color': FIGURA_COLORS.velumTint, 'stop-opacity': 0.78 }, velumGrad);
    el('path', { d: velumFillD, fill: `url(#${idVelumGrad})`, stroke: 'none' }, root);
    el('path', { d: velumEdgeD, fill: 'none', stroke: FIGURA_COLORS.wall, 'stroke-width': 0.068, opacity: 0.96 }, root);
  }

  // 10. Epiglottis leaf
  if ((c.epiglottis?.length ?? 0) >= 3) {
    el('path', {
      d: svgCurve(leafPoly(c.epiglottis, 0.13, 0.035), true),
      fill: FIGURA_COLORS.epiFill,
      stroke: FIGURA_COLORS.wall,
      'stroke-width': 0.052,
      opacity: 0.95,
    }, root);
  }

  // 11. Optional velopharyngeal port status badge nestled cleanly in the lower-left cream neck
  if (options.showVelumBadge) {
    const nasalOpen = nasalArea > 0.04;
    const badgeG = el('g', {}, root);
    const bx = viewBox.x + 0.23;
    const by = viewBox.y + viewBox.h - 2.65;
    const bw = 3.22, bh = 0.62;
    el('rect', {
      x: bx.toFixed(3),
      y: by.toFixed(3),
      width: bw,
      height: bh,
      rx: 0.31,
      fill: nasalOpen ? 'rgba(20, 118, 108, 0.14)' : 'rgba(28, 18, 16, 0.07)',
      stroke: nasalOpen ? 'rgba(20, 118, 108, 0.56)' : 'rgba(28, 18, 16, 0.20)',
      'stroke-width': 0.032,
    }, badgeG);
    el('circle', {
      cx: (bx + 0.36).toFixed(3),
      cy: (by + bh / 2).toFixed(3),
      r: 0.11,
      fill: nasalOpen ? '#17756a' : 'rgba(28, 18, 16, 0.42)',
    }, badgeG);
    el('text', {
      x: (bx + 0.62).toFixed(3),
      y: (by + bh * 0.65).toFixed(3),
      fill: nasalOpen ? '#125a52' : 'rgba(28, 18, 16, 0.72)',
      'font-family': stageSansFont(),
      'font-size': 0.285,
      'font-weight': 700,
    }, badgeG).textContent = nasalOpen ? t('studio.figura.velumOpen') : t('studio.figura.velumClosed');
  }
}

// ---------------------------------------------------------------------------
// Backdrop and vertical title
// ---------------------------------------------------------------------------

export function drawFiguraBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const base = ctx.createLinearGradient(0, 0, 0, h);
  base.addColorStop(0, FIGURA_COLORS.bg);
  base.addColorStop(1, FIGURA_COLORS.bgDeep);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  const glow = ctx.createRadialGradient(w * .8, h * .26, 0, w * .8, h * .26, w * .58);
  glow.addColorStop(0, FIGURA_COLORS.glow);
  glow.addColorStop(1, 'rgba(32,48,90,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
}

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;

export interface FiguraTitleOptions {
  /** Optional scholarly edition / scheme seal beneath the vertical title. */
  seal?: string;
  /** Optional subtle vertical category caption to the left of the moon column. */
  category?: string;
  /** Compact right-column framing used for speech poster mode (leaves a wider center stage). */
  speechLayout?: boolean;
  /** User font-size multiplier for the poster title (0.5..1.6, default 1). */
  titleScale?: number;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function normalizeTitleScale(scale: number | undefined): number {
  if (typeof scale !== 'number' || !Number.isFinite(scale)) return 1;
  return Math.max(0.5, Math.min(1.6, scale));
}

interface FiguraVerticalTitleLayout {
  size: number;
  step: number;
  startY: number;
  lastBottomY: number;
}

function resolveVerticalTitleLayout(
  safeH: number,
  n: number,
  moonY: number,
  speechLayout: boolean,
  hasSeal: boolean,
  titleScale: number,
): FiguraVerticalTitleLayout {
  const maxBottomY = hasSeal ? safeH * 0.86 : safeH * 0.94;
  const baseSize = speechLayout
    ? (n <= 3 ? safeH * 0.146 : n === 4 ? safeH * 0.137 : n === 5 ? safeH * 0.120 : n === 6 ? safeH * 0.109 : Math.max(safeH * 0.086, (safeH * 0.648) / n))
    : Math.min(safeH * 0.232, (safeH * 0.84) / n);
  const stepMul = n >= 7 ? 1.15 : 1.07;
  let startY = speechLayout
    ? (n <= 3 ? moonY : n === 4 ? safeH * 0.165 : n === 5 ? (hasSeal ? safeH * 0.140 : safeH * 0.150) : n === 6 ? safeH * 0.135 : safeH * 0.120)
    : moonY;
  let autoSize = baseSize;
  const autoBottom = startY + (n - 1) * (autoSize * stepMul) + autoSize * 0.52;
  if (autoBottom > maxBottomY) {
    const avail = Math.max(80, maxBottomY - startY);
    autoSize = Math.min(autoSize, avail / ((n - 1) * stepMul + 0.52));
  }
  let size = Math.max(18, autoSize * titleScale);
  let step = size * stepMul;
  if (titleScale > 1) {
    const hardBottom = hasSeal ? safeH * 0.90 : safeH * 0.97;
    const overflow = startY + (n - 1) * step + size * 0.52 - hardBottom;
    if (overflow > 0) {
      const minStartY = Math.max(safeH * 0.06, size * 0.52);
      startY = Math.max(minStartY, startY - overflow);
      const stillOver = startY + (n - 1) * step + size * 0.52 - hardBottom;
      if (stillOver > 0) {
        const avail = Math.max(80, hardBottom - startY);
        size = Math.max(18, Math.min(size, avail / ((n - 1) * stepMul + 0.52)));
        step = size * stepMul;
      }
    }
  }
  return {
    size,
    step,
    startY,
    lastBottomY: startY + (n - 1) * step + size * 0.54,
  };
}

function resolveLatinTitleLayout(
  safeH: number,
  charCount: number,
  moonY: number,
  moonR: number,
  speechLayout: boolean,
  hasSeal: boolean,
  titleScale: number,
): { startLatY: number; maxLatSpan: number; latSize: number } {
  const startLatY = moonY - moonR * 0.28;
  const baseMaxSpan = Math.max(160, (hasSeal ? safeH * 0.85 : safeH * 0.94) - startLatY);
  const autoSize = Math.max(
    24,
    Math.min(safeH * (speechLayout ? 0.108 : 0.155), baseMaxSpan / Math.max(1, charCount * 0.56)),
  );
  const maxLatSpan = titleScale > 1
    ? Math.max(baseMaxSpan, (hasSeal ? safeH * 0.90 : safeH * 0.97) - startLatY)
    : baseMaxSpan;
  const latSize = Math.max(16, autoSize * titleScale);
  return { startLatY, maxLatSpan, latSize };
}

/**
 * Pure normalized [0, 1] bounding box for the Figura right-margin moon + title block.
 * Matches `drawFiguraTitle` geometry so the monitor hotspot aligns at any resolution (960/1280/1920).
 */
export function computeFiguraTitleBounds(
  w: number,
  h: number,
  rawTitle: string,
  options: FiguraTitleOptions = {},
  measuredLatinSpanPx?: number,
): StageCaptionBounds {
  const safeW = Math.max(1, w);
  const safeH = Math.max(1, h);
  const title = rawTitle.trim().slice(0, 24);
  const seal = (options.seal ?? '').trim().slice(0, 16);
  const speechLayout = Boolean(options.speechLayout);
  const titleScale = normalizeTitleScale(options.titleScale);

  const cx = speechLayout ? safeW * 0.908 : safeW * 0.885;
  const moonY = speechLayout ? safeH * 0.215 : safeH * 0.295;
  const moonR = speechLayout ? safeH * 0.125 : safeH * 0.19;

  let leftPx = cx - moonR;
  let rightPx = cx + moonR;
  let topPx = moonY - moonR;
  let bottomPx = moonY + moonR;

  const chars = [...title];
  const n = chars.length;
  const vertical = n > 0 && CJK.test(title);
  if (n > 0) {
    const hasSeal = Boolean(seal);
    if (vertical) {
      const { size, startY, lastBottomY } = resolveVerticalTitleLayout(
        safeH,
        n,
        moonY,
        speechLayout,
        hasSeal,
        titleScale,
      );
      const halfW = size * 0.55;
      leftPx = Math.min(leftPx, cx - halfW);
      rightPx = Math.max(rightPx, cx + halfW);
      topPx = Math.min(topPx, startY - size * 0.52);
      bottomPx = Math.max(bottomPx, lastBottomY);
    } else {
      const layout = resolveLatinTitleLayout(safeH, chars.length, moonY, moonR, speechLayout, hasSeal, titleScale);
      let latSize = layout.latSize;
      let spanPx = typeof measuredLatinSpanPx === 'number' && Number.isFinite(measuredLatinSpanPx) && measuredLatinSpanPx > 0
        ? measuredLatinSpanPx
        : chars.length * latSize * 0.58;
      if (spanPx > layout.maxLatSpan) {
        latSize = Math.max(16, latSize * (layout.maxLatSpan / spanPx));
        spanPx = layout.maxLatSpan;
      }
      const halfW = latSize * 0.55;
      leftPx = Math.min(leftPx, cx - halfW);
      rightPx = Math.max(rightPx, cx + halfW);
      topPx = Math.min(topPx, layout.startLatY);
      bottomPx = Math.max(bottomPx, layout.startLatY + spanPx);
    }
  }

  const padX = Math.max(8, safeW * 0.006);
  const padY = Math.max(8, safeH * 0.01);
  return {
    left: clamp01((leftPx - padX) / safeW),
    top: clamp01((topPx - padY) / safeH),
    right: clamp01((rightPx + padX) / safeW),
    bottom: clamp01((bottomPx + padY) / safeH),
  };
}

/** Vertical title on the right edge; the first character sits on a full moon and turns to ink inside it. */
export function drawFiguraTitle(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  rawTitle: string,
  options: FiguraTitleOptions = {},
): StageCaptionBounds {
  const title = rawTitle.trim().slice(0, 24);
  const seal = (options.seal ?? '').trim().slice(0, 16);
  const category = (options.category ?? '').trim().slice(0, 16);
  const speechLayout = Boolean(options.speechLayout);
  const titleScale = normalizeTitleScale(options.titleScale);

  const cx = speechLayout ? w * 0.908 : w * 0.885;
  const moonY = speechLayout ? h * 0.215 : h * 0.295;
  const moonR = speechLayout ? h * 0.125 : h * 0.19;

  ctx.save();
  ctx.fillStyle = FIGURA_COLORS.cream;
  ctx.beginPath();
  ctx.arc(cx, moonY, moonR, 0, Math.PI * 2);
  ctx.fill();

  const chars = [...title];
  const n = chars.length;
  const vertical = n > 0 && CJK.test(title);
  let lastBottomY = moonY + moonR * 0.5;
  let measuredLatinSpanPx: number | undefined;

  if (n > 0) {
    const hasSeal = Boolean(seal);
    let size = 0;
    let step = 0;
    let startY = moonY;
    if (vertical) {
      const layout = resolveVerticalTitleLayout(h, n, moonY, speechLayout, hasSeal, titleScale);
      size = layout.size;
      step = layout.step;
      startY = layout.startY;
      lastBottomY = layout.lastBottomY;
    }

    const titleSerif = stageSerifFont(title);
    const latinLayout = vertical
      ? null
      : resolveLatinTitleLayout(h, chars.length, moonY, moonR, speechLayout, hasSeal, titleScale);
    const paint = (color: string) => {
      ctx.fillStyle = color;
      if (vertical) {
        ctx.font = `900 ${Math.round(size)}px ${titleSerif}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        chars.forEach((ch, i) => ctx.fillText(ch, cx, startY + i * step));
      } else if (latinLayout) {
        let latSize = latinLayout.latSize;
        ctx.save();
        ctx.translate(cx, latinLayout.startLatY);
        ctx.rotate(Math.PI / 2);
        ctx.font = `700 ${Math.round(latSize)}px ${titleSerif}`;
        const measuredW = ctx.measureText(title).width;
        measuredLatinSpanPx = measuredW;
        if (measuredW > latinLayout.maxLatSpan && measuredW > 0) {
          latSize = Math.max(16, latSize * (latinLayout.maxLatSpan / measuredW));
          ctx.font = `700 ${Math.round(latSize)}px ${titleSerif}`;
        }
        lastBottomY = latinLayout.startLatY + Math.min(measuredW || chars.length * latSize * 0.58, latinLayout.maxLatSpan);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(title, 0, 0, latinLayout.maxLatSpan);
        ctx.restore();
      }
    };
    paint(FIGURA_COLORS.cream);
    ctx.beginPath();
    ctx.arc(cx, moonY, moonR, 0, Math.PI * 2);
    ctx.clip();
    paint(FIGURA_COLORS.ink);
  }
  ctx.restore();

  // Optional scholarly seal beneath vertical title
  if (seal) {
    ctx.save();
    const sealY = Math.min(h * 0.925, Math.max(moonY + moonR + 34, lastBottomY + 34));
    const isAscii = /^[\x20-\x7E·]+$/.test(seal);
    const sealFont = isAscii ? MONO : stageSerifFont(seal);
    const sealSize = seal.length > 8 ? 17 : 20;
    const sealW = Math.min(196, Math.max(96, Math.round(seal.length * (isAscii ? 13 : 23) + 32)));
    const sealH = 38;
    ctx.fillStyle = 'rgba(229, 72, 43, 0.16)';
    ctx.strokeStyle = 'rgba(240, 184, 114, 0.72)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(Math.round(cx - sealW / 2), Math.round(sealY - sealH / 2), sealW, sealH, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = FIGURA_COLORS.cream;
    ctx.font = `700 ${sealSize}px ${sealFont}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(seal, cx, sealY + 1, sealW - 14);
    ctx.restore();
  }

  // Optional subtle vertical category caption to the left of the moon column
  if (category && speechLayout) {
    ctx.save();
    const subChars = [...category];
    const subX = cx - moonR - 22;
    const subStartY = h * 0.34;
    ctx.fillStyle = 'rgba(244, 234, 216, 0.56)';
    ctx.font = `500 18px ${stageSansFont(category)}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    subChars.forEach((ch, i) => ctx.fillText(ch, subX, subStartY + i * 24));
    ctx.restore();
  }

  return computeFiguraTitleBounds(w, h, rawTitle, options, measuredLatinSpanPx);
}

// ---------------------------------------------------------------------------
// Live piano roll of the current sung phrase
// ---------------------------------------------------------------------------

export interface FiguraRollNote { startSmp: number; endSmp: number; st: number; text: string }

/** Score-pitched notes of an arranged phrase (qTA score targets), with the syllable text of each note. */
export function figuraRollNotes(phrase: Clip | undefined): FiguraRollNote[] {
  if (!phrase) return [];
  const notes: FiguraRollNote[] = [];
  for (const id of phrase.syllable_order) {
    const syl = phrase.syllables[id];
    if (!syl) continue;
    let first = true;
    for (const target of syl.targets ?? []) {
      const score = target.candidates?.score;
      if (!score || !Number.isFinite(score.b_end_st) || target.voiced === false) continue;
      notes.push({ startSmp: target.start_smp, endSmp: target.end_smp, st: score.b_end_st, text: first ? syl.text : '' });
      first = false;
    }
  }
  return notes.sort((a, b) => a.startSmp - b.startSmp);
}

export interface FiguraRollBox { x: number; y: number; w: number; h: number }

export type FiguraKeyLabel = 'note' | 'jianpu' | 'hz' | 'none';

export interface FiguraRollPitch {
  /** Reference pitch of the qTA semitone values (voice `f0_ref_hz`). */
  refHz: number;
  /** MIDI number of the song tonic (简谱 low-octave 1), when known. */
  tonicMidi?: number;
  keyLabel: FiguraKeyLabel;
}

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const JIANPU_DEGREE: Record<number, string> = { 0: '1', 2: '2', 4: '3', 5: '4', 7: '5', 9: '6', 11: '7' };

function midiOf(st: number, refHz: number): number {
  return 69 + 12 * Math.log2((refHz * 2 ** (st / 12)) / 440);
}

/** Label text and octave dots (+ above / − below) of one keyboard row. */
export function figuraKeyLabel(st: number, pitch: FiguraRollPitch): { text: string; dots: number } {
  const midi = Math.round(midiOf(st, pitch.refHz));
  if (pitch.keyLabel === 'note') return { text: NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1), dots: 0 };
  if (pitch.keyLabel === 'hz') return { text: String(Math.round(440 * 2 ** ((midi - 69) / 12))), dots: 0 };
  if (pitch.keyLabel === 'jianpu' && pitch.tonicMidi !== undefined) {
    // VoxFigura JE notation: the middle octave starts one octave above the tonic name (1 = E3 -> [1] = E4).
    const rel = midi - (pitch.tonicMidi + 12);
    const pc = ((rel % 12) + 12) % 12;
    const degree = JIANPU_DEGREE[pc] ?? ('♯' + JIANPU_DEGREE[pc - 1]);
    return { text: degree, dots: Math.floor(rel / 12) };
  }
  return { text: '', dots: 0 };
}

/**
 * Continuous pitch window that follows the melody near the playhead: a duration- and
 * distance-weighted mean pitch, widened so every note on screen stays inside.
 */
function followRange(notes: readonly FiguraRollNote[], t0: number, span: number, sampleRate: number) {
  const sorted = notes.map(n => n.st).sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];
  // Size row count to typical local-window melody span so notes & key labels stay large and melody tracking is clear.
  const localSpans: number[] = [];
  for (let i = 0, j = 0; i < notes.length; i++) {
    while (j < notes.length && notes[j].startSmp < notes[i].startSmp + span) j++;
    if (j - i >= 2) {
      let lo = Infinity, hi = -Infinity;
      for (let k = i; k < j; k++) { lo = Math.min(lo, notes[k].st); hi = Math.max(hi, notes[k].st); }
      localSpans.push(hi - lo);
    }
  }
  localSpans.sort((a, b) => a - b);
  const typicalSpan = localSpans.length
    ? localSpans[Math.min(localSpans.length - 1, Math.floor(localSpans.length * .88))]
    : (q(.95) - q(.05));
  const rows = Math.min(18, Math.max(12, Math.ceil(typicalSpan) + 4));
  const tc = t0 + span / 2, sigma = 2.4 * sampleRate;
  let sw = 0, sp = 0;
  for (const n of notes) {
    const d = ((n.startSmp + n.endSmp) / 2 - tc) / sigma;
    if (Math.abs(d) > 3) continue;
    const wgt = Math.max(1, n.endSmp - n.startSmp) * Math.exp(-d * d);
    sw += wgt; sp += wgt * n.st;
  }
  let centre = sw > 0 ? sp / sw : (q(.05) + q(.95)) / 2;
  const onScreen = notes.filter(n => n.endSmp > t0 && n.startSmp < t0 + span);
  if (onScreen.length) {
    const vmin = Math.min(...onScreen.map(n => n.st)), vmax = Math.max(...onScreen.map(n => n.st));
    const half = rows / 2 - 1.25;
    if (vmax - vmin <= half * 2) centre = Math.min(Math.max(centre, vmax - half), vmin + half);
    else centre = (vmin + vmax) / 2;
  }
  return { rows, top: centre + rows / 2 };
}

/** Width (px) of the piano keyboard column on the left of the roll box. */
export function figuraKeyColumnWidth(boxW: number, pitch: Pick<FiguraRollPitch, 'keyLabel' | 'tonicMidi'>): number {
  const labelled = pitch.keyLabel !== 'none' && (pitch.keyLabel !== 'jianpu' || pitch.tonicMidi !== undefined);
  return Math.round(boxW * (labelled ? .115 : .075));
}

/**
 * Draw a scrolling piano roll window around `localSmp` (phrase-local samples).
 * Returns false when the phrase carries no score-pitched notes (speech phrases).
 */
export function drawFiguraPianoRoll(
  ctx: CanvasRenderingContext2D,
  notes: readonly FiguraRollNote[],
  localSmp: number,
  sampleRate: number,
  box: FiguraRollBox,
  windowSec = 6,
  pitch: FiguraRollPitch = { refHz: 220, keyLabel: 'none' },
): boolean {
  if (notes.length < 2) return false;
  const span = windowSec * sampleRate;
  const t0 = localSmp - span * .35;
  const { rows, top } = followRange(notes, t0, span, sampleRate);
  const labelled = pitch.keyLabel !== 'none' && (pitch.keyLabel !== 'jianpu' || pitch.tonicMidi !== undefined);
  const keyW = figuraKeyColumnWidth(box.w, pitch);
  const blackW = Math.round(keyW * (labelled ? .72 : .62));
  const gx0 = box.x + keyW + 6, gx1 = box.x + box.w;
  const rowH = box.h / rows;
  const gx = (smp: number) => gx0 + (smp - t0) / span * (gx1 - gx0);
  const gy = (st: number) => box.y + (top - st - .5) * rowH;     // top edge of the row of `st`
  const black = (st: number) => [1, 3, 6, 8, 10].includes(((Math.round(midiOf(st, pitch.refHz)) % 12) + 12) % 12);
  const kLo = Math.floor(top - rows - 1), kHi = Math.ceil(top + 1);

  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  // grid rows
  for (let k = kLo; k <= kHi; k++) {
    if (black(k)) { ctx.fillStyle = FIGURA_COLORS.blackRow; ctx.fillRect(gx0, gy(k), gx1 - gx0, rowH); }
  }
  ctx.strokeStyle = FIGURA_COLORS.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let k = kLo; k <= kHi; k++) { ctx.moveTo(gx0, gy(k)); ctx.lineTo(gx1, gy(k)); }
  const secStep = sampleRate * .5;
  for (let s = Math.ceil(t0 / secStep) * secStep; s < t0 + span; s += secStep) { ctx.moveTo(gx(s), box.y); ctx.lineTo(gx(s), box.y + box.h); }
  ctx.stroke();
  // keyboard
  for (let k = kLo; k <= kHi; k++) {
    if (black(k)) continue;
    ctx.fillStyle = 'rgba(244,234,216,0.92)';
    ctx.fillRect(box.x, gy(k) + .5, keyW, rowH - 1);
  }
  for (let k = kLo; k <= kHi; k++) {
    if (!black(k)) continue;
    ctx.fillStyle = FIGURA_COLORS.ink;
    ctx.fillRect(box.x, gy(k) + 1.5, blackW, rowH - 3);
  }
  if (labelled) {
    const baseSize = Math.round(Math.min(22, Math.max(13, rowH * .56)));
    const family = pitch.keyLabel === 'hz' ? MONO : SANS;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let k = kLo; k <= kHi; k++) {
      const { text, dots } = figuraKeyLabel(k, pitch);
      if (!text) continue;
      const blackKey = black(k);
      const size = dots ? Math.round(baseSize * (Math.abs(dots) > 1 ? .74 : .86)) : baseSize;
      ctx.font = `700 ${size}px ${family}`;
      ctx.fillStyle = blackKey ? 'rgba(244,234,216,0.94)' : FIGURA_COLORS.ink;
      const x = blackKey ? box.x + blackW - 5 : box.x + keyW - 6;
      const maxW = blackKey ? Math.max(16, blackW - 9) : Math.max(20, keyW - 10);
      const yShift = dots > 0 ? rowH * .08 : dots < 0 ? -rowH * .08 : 0;
      const y = gy(k) + rowH / 2 + yShift;
      ctx.fillText(text, x, y, maxW);
      if (dots) {
        const digit = text.replace(/^♯/, '');
        const dw = Math.min(maxW, ctx.measureText(digit).width);
        const dx = x - dw / 2;
        const r = Math.max(1.7, Math.min(2.6, rowH * .072));
        for (let i = 0; i < Math.abs(dots); i++) {
          const dy = dots > 0
            ? y - size * .48 - r - i * (r * 2.3)
            : y + size * .48 + r + i * (r * 2.3);
          ctx.beginPath();
          ctx.arc(dx, dy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = 'rgba(244,234,216,0.22)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(gx0, box.y, gx1 - gx0, box.h);
  // notes, pitch path, lyrics (clipped to the grid, lyrics may rise above the first row)
  ctx.beginPath();
  ctx.rect(gx0, box.y - rowH * 1.6, gx1 - gx0, box.h + rowH * 1.6);
  ctx.clip();
  const visible = notes.filter(n => n.endSmp > t0 && n.startSmp < t0 + span);
  const radius = Math.min(6, rowH * .3);
  ctx.save();
  ctx.beginPath();
  ctx.rect(gx0, box.y, gx1 - gx0, box.h);
  ctx.clip();
  for (const n of visible) {
    const x = gx(n.startSmp) + 1.5, wN = Math.max(6, gx(n.endSmp) - gx(n.startSmp) - 3);
    const y = gy(n.st) + 2, hN = rowH - 4;
    const active = n.startSmp <= localSmp && localSmp < n.endSmp;
    ctx.fillStyle = active ? FIGURA_COLORS.accent : FIGURA_COLORS.cream;
    ctx.globalAlpha = n.endSmp <= localSmp ? .55 : 1;
    ctx.beginPath();
    ctx.roundRect(x, y, wN, hN, radius);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const path: Pt[] = [];
  for (const n of visible) { const yc = gy(n.st) + rowH / 2; path.push([gx(n.startSmp) + 3, yc], [gx(n.endSmp) - 3, yc]); }
  if (path.length > 1) {
    const smooth = chaikin(path, 3);
    ctx.strokeStyle = FIGURA_COLORS.accent;
    ctx.lineWidth = 3.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    smooth.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  }
  ctx.restore();
  const lyricSize = Math.round(Math.min(36, Math.max(20, rowH * 1.1)));
  ctx.font = `700 ${lyricSize}px ${LYRIC_SERIF}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  for (const n of visible) {
    if (!n.text) continue;
    ctx.fillStyle = FIGURA_COLORS.cream;
    ctx.globalAlpha = n.endSmp <= localSmp ? .6 : 1;
    ctx.fillText(n.text, (gx(n.startSmp) + gx(n.endSmp)) / 2, gy(n.st) - 6);
  }
  ctx.globalAlpha = 1;
  // playhead
  const px = gx(localSmp);
  ctx.strokeStyle = 'rgba(229,72,43,0.75)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(px, box.y);
  ctx.lineTo(px, box.y + box.h);
  ctx.stroke();
  ctx.restore();
  return true;
}

/**
 * Whole-phrase overview strip under the subtitles: smoothed melody contour, the zoom window of
 * the piano roll above and the elapsed / total time.
 */
export function drawFiguraOverview(
  ctx: CanvasRenderingContext2D,
  notes: readonly FiguraRollNote[],
  localSmp: number,
  sampleRate: number,
  box: FiguraRollBox,
  windowSec = 6,
): void {
  if (notes.length < 2) return;
  const t0 = Math.min(...notes.map(n => n.startSmp)), t1 = Math.max(...notes.map(n => n.endSmp));
  const lo = Math.min(...notes.map(n => n.st)), hi = Math.max(...notes.map(n => n.st));
  const ox = (s: number) => box.x + (s - t0) / Math.max(1, t1 - t0) * box.w;
  const oy = (st: number) => box.y + box.h - (st - lo) / Math.max(1, hi - lo) * box.h;
  ctx.save();
  const runs: Pt[][] = [];
  let run: Pt[] = [], last = -Infinity;
  for (const n of notes) {
    if (run.length && n.startSmp - last > sampleRate * 1.2) { runs.push(run); run = []; }
    run.push([ox((n.startSmp + n.endSmp) / 2), oy(n.st)]);
    last = n.endSmp;
  }
  runs.push(run);
  ctx.strokeStyle = 'rgba(244,234,216,0.5)';
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  for (const r of runs) {
    if (r.length < 2) continue;
    const smooth = chaikin(r, 3);
    ctx.beginPath();
    smooth.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  }
  // played part in accent
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y - 4, Math.max(0, ox(localSmp) - box.x), box.h + 8);
  ctx.clip();
  ctx.strokeStyle = FIGURA_COLORS.accent;
  for (const r of runs) {
    if (r.length < 2) continue;
    const smooth = chaikin(r, 3);
    ctx.beginPath();
    smooth.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  }
  ctx.restore();
  const span = windowSec * sampleRate, w0 = localSmp - span * .35;
  ctx.fillStyle = 'rgba(229,72,43,0.16)';
  ctx.strokeStyle = 'rgba(229,72,43,0.9)';
  ctx.lineWidth = 1.5;
  const wx = Math.max(box.x, ox(w0)), wr = Math.min(box.x + box.w, ox(w0 + span));
  ctx.beginPath();
  ctx.roundRect(wx, box.y - 6, Math.max(2, wr - wx), box.h + 12, 4);
  ctx.fill();
  ctx.stroke();
  const fmt = (s: number) => { const v = Math.max(0, s / sampleRate); return `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, '0')}`; };
  ctx.font = `500 17px ${MONO}`;
  ctx.fillStyle = 'rgba(244,234,216,0.72)';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(fmt(localSmp - t0), box.x, box.y + box.h + 10);
  ctx.textAlign = 'right';
  ctx.fillText(fmt(t1 - t0), box.x + box.w, box.y + box.h + 10);
  ctx.restore();
}

const GENERIC_CLIP_RE = /^(?:未命名|untitled|無題|主声部|声部\s*\d*|伴奏|人声|声道动画|歌词字幕|新片段|片段|メインボーカル|パート\s*\d*|ボーカル|声道アニメ|歌詞字幕|lead\s+vocal|vocal\s*\d*|accompaniment|audio|track|clip)/i;

function cleanFallbackTitle(raw: string): string {
  const stem = raw
    .trim()
    .replace(/\.(?:wav|mp3|flac|ogg|m4a|mid|midi|mp4|webm|vcproj)$/i, '')
    .replace(/\s*\(\d+\)$/, '')
    .split(/\s*[·•]\s*/)[0]
    .trim();
  if (!stem || GENERIC_CLIP_RE.test(stem)) return '';
  if (/^[\[［]/u.test(stem)) return '';
  return stem;
}

/** Title shown by the Figura look: explicit look title, else project name, else active clip title. */
export function figuraTitleFor(project: VcProject, lookTitle: string, fallbackClipLabel = ''): string {
  const explicit = lookTitle.trim();
  if (explicit) return explicit;
  const name = (project.name ?? '').trim();
  if (name && !/^(未命名|untitled|無題)/i.test(name)) return name;
  return cleanFallbackTitle(fallbackClipLabel);
}
