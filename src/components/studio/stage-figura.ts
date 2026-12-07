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
import { LYRIC_FONT_STACK } from './stage-caption';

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
 * Poster crop matching the cover art (tract-renderer SVG units, y down). With the stage's default
 * tract transform (x 25 %, y 50 %, scale 1.35) the lips land near (470 px, 640 px) at 60 px/cm, the
 * face fills the left third and the back of the head runs off the left edge. The box extends far
 * behind the head so a user-moved head never shows a crop edge.
 */
export const FIGURA_2D_VIEWBOX = { x: -6.233, y: -8.857, w: 26.0, h: 17.98 } as const;
/** Anterior limit of the face (nose tip, cm) used to place the middle band. */
export const FIGURA_NOSE_X = 8.1;
const SERIF = '"VC Noto Serif SC","Noto Serif CJK SC","Source Han Serif SC","Songti SC",serif';
const SANS = '"VC Inter","VC Noto Sans SC","Segoe UI","Microsoft YaHei",sans-serif';
const MONO = '"JetBrains Mono","Consolas",monospace';
const LYRIC_SERIF = LYRIC_FONT_STACK + ',serif';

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
  const cx = w * .885, moonY = h * .295, moonR = h * .19;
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

const GENERIC_CLIP_RE = /^(?:未命名|untitled|主声部|声部\s*\d*|伴奏|人声|声道动画|歌词字幕|新片段|片段|audio|track|clip)/i;

function cleanFallbackTitle(raw: string): string {
  const stem = raw
    .trim()
    .replace(/\.(?:wav|mp3|flac|ogg|m4a|mid|midi|mp4|webm|vcproj)$/i, '')
    .replace(/\s*\(\d+\)$/, '')
    .split(/\s*[·•]\s*/)[0]
    .trim();
  if (!stem || GENERIC_CLIP_RE.test(stem)) return '';
  return stem;
}

/** Title shown by the Figura look: explicit look title, else project name, else active clip title. */
export function figuraTitleFor(project: VcProject, lookTitle: string, fallbackClipLabel = ''): string {
  const explicit = lookTitle.trim();
  if (explicit) return explicit;
  const name = (project.name ?? '').trim();
  if (name && !/^(未命名|untitled)/i.test(name)) return name;
  return cleanFallbackTitle(fallbackClipLabel);
}
