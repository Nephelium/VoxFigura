/**
 * 「声形海报」(Figura) stage look: a flat night-indigo backdrop, a pale registered head
 * silhouette with a strongly drawn tongue, a vertical title over a full moon on the right,
 * and a live piano roll of the current sung phrase in the middle band.
 *
 * Canvas 2D / serialized SVG only, so the monitor preview and the MP4/WebM export match.
 * Colours are fixed export colours and do not follow the UI skin tokens.
 */
import type { Clip, VcProject } from '@vocalcut/core';
import { faceProfile, profileLandmarks } from '../../../packages/vocal-tract-view/face-model.mjs';
import registeredHead from '@/vendor/m27-tract-studio/registered-head.json';
import type { PaintableTractFrame } from '@/data/reference-geometry';

export const FIGURA_COLORS = {
  bg: '#172340',
  bgDeep: '#101a33',
  glow: '#20305a',
  cream: '#f4ead8',
  ink: '#1c1210',
  accent: '#e5482b',
  grid: 'rgba(244,234,216,0.06)',
  blackRow: 'rgba(12,20,40,0.55)',
} as const;

const SVG = 'http://www.w3.org/2000/svg';
const HEAD_MARKS = profileLandmarks(registeredHead.outline);
/**
 * Whole registered head (tract-renderer SVG units, y down) with a little less air above the crown
 * than the generic stage head box, so the silhouette never shows a crop edge at any transform.
 */
export const FIGURA_2D_VIEWBOX = { x: -15.2, y: -17.4, w: 24.0, h: 28.5 } as const;
const SERIF = '"VC Noto Serif SC","Noto Serif CJK SC","Source Han Serif SC","Songti SC",serif';
const MONO = '"JetBrains Mono","Consolas",monospace';

type Pt = [number, number];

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

/**
 * Closed centripetal Catmull-Rom spline through the points as cubic Bezier SVG path (y flipped).
 * Centripetal parametrisation keeps the unevenly sampled head outline free of kinks and cusps.
 */
function svgSpline(raw: readonly Pt[]): string {
  const pts: Pt[] = [];
  for (const p of raw) if (!pts.length || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > .12) pts.push(p);
  const n = pts.length;
  if (n < 4) return svgPath(pts, true);
  const f = (p: Pt) => p[0].toFixed(3) + ',' + (-p[1]).toFixed(3);
  const dist = (a: Pt, b: Pt) => Math.max(1e-4, Math.hypot(a[0] - b[0], a[1] - b[1]));
  let d = 'M' + f(pts[0]);
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    const d1 = dist(p0, p1), d2 = dist(p1, p2), d3 = dist(p2, p3);
    const s1 = Math.sqrt(d1), s2 = Math.sqrt(d2), s3 = Math.sqrt(d3);
    const b1: Pt = [0, 1].map(k => (d1 * p2[k] - d2 * p0[k] + (2 * d1 + 3 * s1 * s2 + d2) * p1[k]) / (3 * s1 * (s1 + s2))) as Pt;
    const b2: Pt = [0, 1].map(k => (d3 * p1[k] - d2 * p3[k] + (2 * d3 + 3 * s3 * s2 + d2) * p2[k]) / (3 * s3 * (s3 + s2))) as Pt;
    d += ' C' + f(b1) + ' ' + f(b2) + ' ' + f(p2);
  }
  return d + ' Z';
}

function el(tag: string, attrs: Record<string, string | number>, parent: Element): SVGElement {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  parent.appendChild(node);
  return node;
}

/**
 * Paint one tract frame in the Figura look into `svg` (viewBox in tract-renderer SVG units).
 * The head is the registered display head fitted to the native lips and jaw; tongue and walls are
 * the native VTL contours of this frame.
 */
export function paintFiguraTract(
  svg: SVGSVGElement,
  frame: PaintableTractFrame,
  viewBox: { x: number; y: number; w: number; h: number } = FIGURA_2D_VIEWBOX,
): void {
  const c = frame.contours as Record<string, Pt[]>;
  svg.replaceChildren();
  svg.setAttribute('viewBox', `${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`);
  const root = el('g', { 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, svg);

  const ja = Number.isFinite(frame.params[3]) ? Math.min(0, Math.max(-7, frame.params[3])) : 0;
  const jx = Number.isFinite(frame.params[2]) ? Math.min(0, Math.max(-.5, frame.params[2])) : 0;
  const hasLips = (c.upper_lip?.length ?? 0) > 4 && (c.lower_lip?.length ?? 0) > 4 && (c.lower_cover?.length ?? 0) > 4;
  if (hasLips) {
    const face = faceProfile(registeredHead.outline, HEAD_MARKS, c, ja, jx);
    el('path', { d: svgSpline(face.outline as Pt[]), fill: FIGURA_COLORS.cream, 'fill-opacity': .94 }, root);
  }
  const nasal = el('g', { fill: 'none', stroke: FIGURA_COLORS.ink, 'stroke-opacity': .24, 'stroke-width': .032 }, root);
  for (const p of registeredHead.nasal as Pt[][]) el('path', { d: svgPath(p, true) }, nasal);

  const walls = el('g', { fill: 'none', stroke: FIGURA_COLORS.ink }, root);
  const keep = (pts?: Pt[]) => (pts ?? []).filter(p => p[1] > -8.6);
  if (c.upper_cover?.length) el('path', { d: svgPath(chaikin(keep(c.upper_cover), 3)), 'stroke-width': .07 }, walls);
  if (c.uvula?.length) el('path', { d: svgPath(chaikin(c.uvula, 2)), 'stroke-width': .07 }, walls);
  if (c.lower_cover?.length) el('path', { d: svgPath(chaikin(keep(c.lower_cover), 3)), 'stroke-width': .045, 'stroke-opacity': .5 }, walls);
  if (c.epiglottis?.length) el('path', { d: svgPath(chaikin(c.epiglottis, 2)), 'stroke-width': .055, 'stroke-opacity': .7 }, walls);
  if (c.tongue?.length) {
    el('path', { d: svgPath(chaikin(c.tongue, 3)), fill: 'none', stroke: FIGURA_COLORS.accent, 'stroke-width': .3 }, root);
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

/** Vertical title on the right edge; the first character sits on a full moon and turns to ink inside it. */
export function drawFiguraTitle(ctx: CanvasRenderingContext2D, w: number, h: number, rawTitle: string): void {
  const title = rawTitle.trim().slice(0, 10);
  const cx = w * .88, moonY = h * .295, moonR = h * .198;
  ctx.save();
  ctx.fillStyle = FIGURA_COLORS.cream;
  ctx.beginPath();
  ctx.arc(cx, moonY, moonR, 0, Math.PI * 2);
  ctx.fill();
  if (!title) { ctx.restore(); return; }
  const chars = [...title];
  const vertical = CJK.test(title);
  const paint = (color: string) => {
    ctx.fillStyle = color;
    if (vertical) {
      const avail = h * .84, size = Math.min(h * .232, avail / chars.length);
      const top = moonY - size * .5;
      ctx.font = `900 ${Math.round(size)}px ${SERIF}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      chars.forEach((ch, i) => ctx.fillText(ch, cx, top + size * (i + .5) * 1.0 + size * .02 * i));
    } else {
      const size = Math.min(h * .16, (h * .84) / Math.max(1, chars.length * .58));
      ctx.save();
      ctx.translate(cx, moonY - moonR * .2);
      ctx.rotate(Math.PI / 2);
      ctx.font = `700 ${Math.round(size)}px ${SERIF}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(title, 0, 0);
      ctx.restore();
    }
  };
  paint(FIGURA_COLORS.cream);
  ctx.beginPath();
  ctx.arc(cx, moonY, moonR, 0, Math.PI * 2);
  ctx.clip();
  paint(FIGURA_COLORS.ink);
  ctx.restore();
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

/**
 * Draw a scrolling piano roll window centred on `localSmp` (phrase-local samples).
 * Returns false when the phrase carries no score-pitched notes (speech phrases).
 */
export function drawFiguraPianoRoll(
  ctx: CanvasRenderingContext2D,
  notes: readonly FiguraRollNote[],
  localSmp: number,
  sampleRate: number,
  box: FiguraRollBox,
  windowSec = 6,
): boolean {
  if (notes.length < 2) return false;
  const span = windowSec * sampleRate;
  const t0 = localSmp - span * .35;
  // Pitch rows follow the notes on screen (plus a margin), snapped to blocks of 4 so the grid rarely jumps.
  const near = notes.filter(n => n.endSmp > t0 - sampleRate * 1.5 && n.startSmp < t0 + span + sampleRate * 1.5);
  const pool = near.length ? near : notes;
  let lo = Math.floor((Math.min(...pool.map(n => n.st)) - 1) / 4) * 4;
  let hi = Math.ceil((Math.max(...pool.map(n => n.st)) + 2) / 4) * 4;
  if (hi - lo < 12) { const mid = Math.round((hi + lo) / 2); lo = mid - 6; hi = mid + 6; }
  const rows = hi - lo + 1;
  const keyW = Math.round(box.w * .075);
  const gx0 = box.x + keyW + 6, gx1 = box.x + box.w;
  const rowH = box.h / rows;
  const gx = (smp: number) => gx0 + (smp - t0) / span * (gx1 - gx0);
  const gy = (st: number) => box.y + (hi - st) * rowH;
  const black = (st: number) => [1, 3, 6, 8, 10].includes(((Math.round(st) % 12) + 12) % 12);

  ctx.save();
  // grid
  for (let i = 0; i < rows; i++) {
    const st = hi - i;
    if (black(st)) { ctx.fillStyle = FIGURA_COLORS.blackRow; ctx.fillRect(gx0, box.y + i * rowH, gx1 - gx0, rowH); }
  }
  ctx.strokeStyle = FIGURA_COLORS.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= rows; i++) { ctx.moveTo(gx0, box.y + i * rowH); ctx.lineTo(gx1, box.y + i * rowH); }
  const secStep = sampleRate * .5;
  for (let s = Math.ceil(t0 / secStep) * secStep; s < t0 + span; s += secStep) { ctx.moveTo(gx(s), box.y); ctx.lineTo(gx(s), box.y + box.h); }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(244,234,216,0.22)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(gx0, box.y, gx1 - gx0, box.h);

  // keyboard
  for (let i = 0; i < rows; i++) {
    const st = hi - i;
    if (black(st)) continue;
    ctx.fillStyle = 'rgba(244,234,216,0.92)';
    ctx.fillRect(box.x, box.y + i * rowH + .5, keyW, rowH - 1);
  }
  for (let i = 0; i < rows; i++) {
    const st = hi - i;
    if (!black(st)) continue;
    ctx.fillStyle = FIGURA_COLORS.ink;
    ctx.fillRect(box.x, box.y + i * rowH + 2, keyW * .58, rowH - 4);
  }

  // notes, pitch path, lyrics (clipped to the grid)
  ctx.beginPath();
  ctx.rect(gx0, box.y - rowH * 2, gx1 - gx0, box.h + rowH * 2);
  ctx.clip();
  const visible = notes.filter(n => n.endSmp > t0 && n.startSmp < t0 + span);
  const radius = Math.min(6, rowH * .3);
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
  const lyricSize = Math.round(Math.min(30, Math.max(20, rowH * 1.25)));
  ctx.font = `700 ${lyricSize}px ${SERIF}`;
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

  ctx.save();
  ctx.font = `400 15px ${MONO}`;
  ctx.fillStyle = 'rgba(244,234,216,0.5)';
  ctx.textAlign = 'left';
  ctx.fillText(`${(localSmp / sampleRate).toFixed(1)} s`, gx0 + 6, box.y + box.h + 22);
  ctx.restore();
  return true;
}

/** Title shown by the Figura look: explicit look title, else the project name. */
export function figuraTitleFor(project: VcProject, lookTitle: string): string {
  const explicit = lookTitle.trim();
  if (explicit) return explicit;
  const name = (project.name ?? '').trim();
  return /^(未命名|untitled)/i.test(name) ? '' : name;
}
