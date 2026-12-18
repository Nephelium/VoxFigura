import type { BrowserArticulationSpan } from './browser-ipa2tract';

export const VOCODER_HOP_24K = 480;
export const VOCODER_CONTEXT_FRAMES = 10;

const MIN_CHUNK = 150;
const MIN_TAIL = 50;
const MAX_CHUNK = 500;
const HARD_MAX_CHUNK = 600;
const FIRST_CHUNK_LIMIT = 250;
const MIN_SILENCE = 4;
const SILENCE_PA = 1.5;

type Interval = [start: number, end: number];

export interface BrowserVocoderChunk {
  start: number;
  end: number;
  leftSilent: boolean;
}

function roundHalfEven(x: number): number {
  const low = Math.floor(x);
  return x - low === 0.5 && low % 2 === 0 ? low : Math.round(x);
}

function pauseCut(intervals: Interval[], from: number, to: number, minLength: number, prefer?: number): number {
  let cut = -1;
  let best = -Infinity;
  for (const [a, b] of intervals) {
    const mid = Math.floor((a + b) / 2);
    if (mid < from || mid > to || b - a < minLength) continue;
    const score = (b - a) * 4 - (prefer === undefined ? 0 : Math.abs(mid - prefer) * 0.15);
    if (score > best) {
      cut = mid;
      best = score;
    }
  }
  return cut;
}

function minEnergyCut(positions: Iterable<number>, from: number, to: number, score: (frame: number) => number): number {
  let cut = -1;
  let best = Infinity;
  for (const pos of positions) {
    if (pos < from || pos > to) continue;
    const value = score(pos);
    if (value < best) {
      best = value;
      cut = pos;
    }
  }
  return cut;
}

// Match plan_control_chunks for streaming. These indices exclude the vocoder's edge padding.
export function planBrowserVocoderStream(
  rows: readonly number[][], spans: readonly BrowserArticulationSpan[], stepHz: number,
): BrowserVocoderChunk[] {
  const count = rows.length;
  const prCol = rows[0]?.length === 33 ? 20 : 18;
  const silence: Interval[] = [];
  const closure: number[] = [];
  const boundaries = new Set<number>();
  const scale = 50 / stepHz;
  for (const { start_frame, end_frame, phase, ipa } of spans) {
    if (!Number.isInteger(start_frame) || !Number.isInteger(end_frame) || end_frame <= start_frame) continue;
    const start = Math.max(0, Math.min(count, roundHalfEven(start_frame * scale)));
    const end = Math.min(count, roundHalfEven(end_frame * scale));
    if (end <= start) continue;
    if (phase === 'silence' || ['sil', 'sp', 'pau', ''].includes((ipa || '').trim().toLowerCase())) silence.push([start, end]);
    else if (phase === 'closure') closure.push(Math.floor((start + end) / 2));
    boundaries.add(start);
    boundaries.add(end);
  }
  const sortedBoundaries = [...boundaries].sort((a, b) => a - b);
  const pressurePauses: Interval[] = [];
  for (let start = 0; start < count;) {
    if (rows[start][prCol] > SILENCE_PA) {
      start++;
      continue;
    }
    let end = start + 1;
    while (end < count && rows[end][prCol] <= SILENCE_PA) end++;
    if (end - start >= MIN_SILENCE) pressurePauses.push([start, end]);
    start = end;
  }
  const energy = (frame: number) => {
    let velocity = 0;
    for (let col = 0; col < 17; col++) {
      velocity += Math.abs(Math.fround(Math.fround(rows[frame][col]) - Math.fround(rows[frame - 1][col])));
    }
    const pressure = Math.fround(Math.min(1.5, rows[frame][prCol] / 800));
    return Math.fround(Math.fround(velocity / 17) + Math.fround(0.35 * pressure));
  };
  const chunks: BrowserVocoderChunk[] = [];
  let leftSilent = true;
  for (let start = 0; start < count;) {
    const max = start === 0 ? FIRST_CHUNK_LIMIT : MAX_CHUNK;
    const hardMax = start === 0 ? FIRST_CHUNK_LIMIT + MIN_TAIL : HARD_MAX_CHUNK;
    const min = Math.min(MIN_CHUNK, Math.floor(max / 2));
    const naturalTail = count - start <= max;
    const limit = Math.min(count - MIN_TAIL, start + max);
    const prefer = naturalTail ? undefined : start + Math.floor(max * 0.85);
    let end = pauseCut(silence, start + min, limit, naturalTail ? MIN_SILENCE : 2, prefer);
    if (end < 0) end = pauseCut(pressurePauses, start + min, limit, MIN_SILENCE, prefer);
    let rightSilent = true;
    if (end < 0 && count - start <= hardMax) end = count;
    if (end < 0) {
      const wideFrom = start + min;
      const from = start + Math.max(min, Math.floor(max * 0.6));
      const near = (frame: number) => energy(frame) + Math.abs(frame - (prefer ?? frame)) * 0.001;
      const nearWide = (frame: number) => energy(frame) + (from - frame) * 0.002;
      end = minEnergyCut(closure, from, limit, near);
      if (end < 0) end = minEnergyCut(closure, wideFrom, from - 1, nearWide);
      if (end < 0) end = minEnergyCut(sortedBoundaries, from, limit, near);
      if (end < 0) end = minEnergyCut(sortedBoundaries, wideFrom, from - 1, nearWide);
      if (end < 0) end = minEnergyCut(Array.from({ length: limit - from + 1 }, (_, i) => from + i), from, limit, energy);
      rightSilent = rows[end][prCol] <= SILENCE_PA;
    }
    chunks.push({ start, end, leftSilent });
    start = end;
    leftSilent = rightSilent;
  }
  return chunks;
}
