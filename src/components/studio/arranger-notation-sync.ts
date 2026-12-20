import {
  DEFAULT_SCORE_NOTATION,
  SAMPLE_RATE_HZ,
  TONIC_MIDI,
  formatSingleNoteInNotation,
  formatSyllableInner,
  isValidF0Hz,
  wrapSyllableGroup,
  type F0PinSegment,
  type ScoreNotationId,
  type SongTonic,
} from '@vocalcut/core';
import { formatRestToken, MAX_MIDI, MIN_MIDI, midiHz, type LyricRow } from './arranger-edit';
import { createArrangerClock, readArrangerScore, timelineOfScore, type ScoreMark } from './arranger-score';
import { gridBeat, gridSample, type BeatChange, type EventNote, type MeterChange } from './midi-score';
import type { InstrumentRegion } from './arranger-audio';
import type { ConsonantFloorConfig } from '@/data/consonant-timing';
import { cloneCheckedCodaPolicy, type CheckedCodaPolicy } from './arranger-checked-coda';
import { cloneConsonantLeadPolicy, type ConsonantLeadPolicy } from './arranger-consonant-lead';
import { t } from '@/i18n';

export interface NotationSyncOutput {
  rowScores: Map<string, string>;
  full: string;
  inlineFull: string;
}

const MIN_REST_BEATS = 0.03125;

function roundBeatsForDisplay(beats: number): number {
  const thirtySecond = Math.round(beats * 32) / 32;
  if (Math.abs(beats - thirtySecond) < 0.004 && thirtySecond > 0) return thirtySecond;
  const tuplet24 = Math.round(beats * 24) / 24;
  if (Math.abs(beats - tuplet24) < 0.004 && tuplet24 > 0) return Number(tuplet24.toFixed(4));
  return Math.max(MIN_REST_BEATS, Number(beats.toFixed(4)));
}

function velocityToDynamic(velocity: number): number {
  const level = Math.round((velocity - 86) / 14);
  return Math.max(-3, Math.min(3, level));
}

export function dynamicToVelocity(dynamic: number): number {
  return Math.max(1, Math.min(127, Math.round(86 + dynamic * 14)));
}

/**
 * Format a unified EventNote[] timeline into the selected notation (JE or open-source DSL).
 * - Vocal notes bound to a syllable row are grouped inside `《...》` (one group per lyric syllable).
 * - Unbound notes are emitted outside `《...》` as instrumental notes (chords grouped as `[...]` in jianpu-player).
 * - Gaps >= 1/16 beat are emitted explicitly as `0` rests so round-trip timing stays exact.
 */
export function formatEventsAsNotation(
  events: readonly EventNote[],
  rows: readonly LyricRow[],
  tonic: SongTonic,
  bpm: number,
  notation: ScoreNotationId = DEFAULT_SCORE_NOTATION,
  leadingSmp: number,
  beatMap?: readonly BeatChange[],
): NotationSyncOutput {
  const rowScores = new Map<string, string>();
  const map: readonly BeatChange[] = beatMap?.length
    ? beatMap
    : [{ beat: 0, sample: leadingSmp, samplesPerBeat: (60 * SAMPLE_RATE_HZ) / bpm }];
  const beatAt = (smp: number) => gridBeat(smp, map);

  const sorted = [...events].sort((a, b) => a.startSmp - b.startSmp || a.midi - b.midi);
  const rowById = new Map(rows.map((r) => [r.id, r]));

  // Build ordered timeline tokens: either a syllable group (all events sharing lyricId) or instrumental note/chord
  type TimelineUnit =
    | { kind: 'syllable'; row: LyricRow; startSmp: number; endSmp: number; notes: EventNote[] }
    | { kind: 'inst'; startSmp: number; endSmp: number; notes: EventNote[] };

  const syllableMap = new Map<string, EventNote[]>();
  const instEvents: EventNote[] = [];
  for (const ev of sorted) {
    if (ev.lyricId && rowById.has(ev.lyricId)) {
      const list = syllableMap.get(ev.lyricId) ?? [];
      list.push(ev);
      syllableMap.set(ev.lyricId, list);
    } else {
      instEvents.push(ev);
    }
  }

  const units: TimelineUnit[] = [];
  for (const row of rows) {
    const list = syllableMap.get(row.id);
    if (!list?.length) continue;
    list.sort((a, b) => a.startSmp - b.startSmp || a.midi - b.midi);
    units.push({
      kind: 'syllable',
      row,
      startSmp: list[0].startSmp,
      endSmp: Math.max(...list.map((n) => n.endSmp)),
      notes: list,
    });
  }

  // Group simultaneous instrumental events (same onset within 240 smp = 5 ms) for chord formatting
  let idx = 0;
  while (idx < instEvents.length) {
    const first = instEvents[idx];
    const chord = [first];
    idx++;
    while (idx < instEvents.length && Math.abs(instEvents[idx].startSmp - first.startSmp) <= 240) {
      chord.push(instEvents[idx]);
      idx++;
    }
    units.push({
      kind: 'inst',
      startSmp: first.startSmp,
      endSmp: Math.max(...chord.map((n) => n.endSmp)),
      notes: chord,
    });
  }

  units.sort((a, b) => a.startSmp - b.startSmp);

  const fullParts: string[] = [];
  const inlineParts: string[] = [];
  let cursorBeat = beatAt(leadingSmp);

  for (const unit of units) {
    const unitStartBeat = beatAt(unit.startSmp);
    const gap = unitStartBeat - cursorBeat;
    if (gap >= MIN_REST_BEATS) {
      const restTok = formatRestToken(roundBeatsForDisplay(gap), notation);
      fullParts.push(restTok);
      inlineParts.push(restTok);
      cursorBeat = unitStartBeat;
    }

    if (unit.kind === 'syllable') {
      const items: Array<{ midi: number | null; beats: number; dynamic?: number }> = [];
      let innerCursor = unitStartBeat;
      for (const n of unit.notes) {
        const sBeat = beatAt(n.startSmp);
        const eBeat = beatAt(n.endSmp);
        if (sBeat - innerCursor >= MIN_REST_BEATS) {
          items.push({ midi: null, beats: roundBeatsForDisplay(sBeat - innerCursor) });
        }
        items.push({
          midi: n.midi,
          beats: roundBeatsForDisplay(Math.max(MIN_REST_BEATS, eBeat - sBeat)),
          dynamic: velocityToDynamic(n.velocity),
        });
        innerCursor = Math.max(innerCursor, eBeat);
      }
      const inner = formatSyllableInner(items, tonic, notation);
      rowScores.set(unit.row.id, inner);
      const markPrefix = unit.row.marks?.length ? unit.row.marks.join(' ') + ' ' : '';
      fullParts.push(markPrefix + wrapSyllableGroup(inner));
      inlineParts.push(markPrefix + wrapSyllableGroup(inner, unit.row.char));
      cursorBeat = Math.max(cursorBeat, innerCursor);
    } else {
      const eBeat = beatAt(unit.endSmp);
      if (unit.notes.length > 1 && notation === 'jianpu-player') {
        const durBeats = roundBeatsForDisplay(Math.max(MIN_REST_BEATS, eBeat - unitStartBeat));
        const pitches = unit.notes.map((n) => formatSingleNoteInNotation(n.midi, tonic, 1, notation, 0)).join(' ');
        const durRef = formatSingleNoteInNotation(null, tonic, durBeats, notation, 0).replace(/^0/u, '');
        const chordTok = `[${pitches}]${durRef}`;
        fullParts.push(chordTok);
        inlineParts.push(chordTok);
      } else {
        for (const n of unit.notes) {
          const durBeats = roundBeatsForDisplay(Math.max(MIN_REST_BEATS, beatAt(n.endSmp) - beatAt(n.startSmp)));
          const tok = formatSingleNoteInNotation(n.midi, tonic, durBeats, notation, velocityToDynamic(n.velocity));
          fullParts.push(tok);
          inlineParts.push(tok);
        }
      }
      cursorBeat = Math.max(cursorBeat, eBeat);
    }
  }

  return {
    rowScores,
    full: fullParts.join(' '),
    inlineFull: inlineParts.join(' '),
  };
}

/**
 * Parse a text score (JE or any supported open-source DSL) into unified EventNote[].
 */
export function parseScoreToEvents(
  score: string,
  rows: readonly LyricRow[],
  tonic: SongTonic,
  bpm: number,
  notation: ScoreNotationId,
  leadingSmp: number,
  options?: { instrumental?: boolean; beatMap?: readonly BeatChange[] },
): {
  ok: true;
  events: EventNote[];
  beatMap?: BeatChange[];
  inlineLyrics?: string[];
  rowMarks: Map<string, ScoreMark[]>;
} | { ok: false; message: string } {
  const vocalRows = rows.filter((r) => !r.instrumental);
  const instrumental = Boolean(options?.instrumental);
  const expected = instrumental ? undefined : (vocalRows.length > 0 ? vocalRows.length : undefined);
  const viewed = timelineOfScore(score, tonic, bpm, true, leadingSmp, expected, notation, instrumental);
  if (!viewed.ok) {
    return { ok: false, message: viewed.issue.message };
  }

  // If the score carried inline lyrics and vocalRows are already present, validate alignment cleanly
  if (!instrumental && viewed.inlineLyrics?.length && vocalRows.length === viewed.inlineLyrics.length) {
    for (let i = 0; i < vocalRows.length; i++) {
      if (vocalRows[i].char.trim() && viewed.inlineLyrics[i].trim()
        && vocalRows[i].char.trim().toLowerCase() !== viewed.inlineLyrics[i].trim().toLowerCase()) {
        // Non-blocking: allow inline lyric mismatch warning or keep row order if user edited either side
      }
    }
  }

  const useExternalBeatMap = !viewed.gridBeats && Boolean(options?.beatMap?.length);
  const externalMap = useExternalBeatMap ? options!.beatMap! : undefined;

  const events: EventNote[] = [];
  const rowMarks = new Map<string, ScoreMark[]>();
  for (const note of viewed.notes) {
    const row = !note.instrumental && note.rowIdx >= 0 ? vocalRows[note.rowIdx] : undefined;
    const startSmp = externalMap ? gridSample(note.startBeat, externalMap) : note.startSmp;
    const rawEndSmp = externalMap ? gridSample(note.startBeat + note.beats, externalMap) : note.endSmp;
    events.push({
      id: crypto.randomUUID(),
      midi: note.midi,
      startSmp,
      endSmp: Math.max(startSmp + 1, rawEndSmp),
      velocity: dynamicToVelocity(note.dynamic),
      lyricId: row?.id,
    });
  }

  const beatMap: BeatChange[] | undefined = viewed.gridBeats && viewed.gridBeats.length > 1
    ? viewed.gridBeats.slice(0, -1).map((sample, beat) => ({
      beat,
      sample,
      samplesPerBeat: viewed.gridBeats![beat + 1] - sample,
    }))
    : externalMap?.map((b) => ({ ...b }));

  return {
    ok: true,
    events,
    beatMap,
    inlineLyrics: viewed.inlineLyrics,
    rowMarks,
  };
}

/**
 * Convert legacy row-based score arrays (e.g., from annotation pitch import or clip hydration)
 * directly into unified EventNote[] so every arranger track has a single source of truth.
 */
export function convertRowsToEvents(
  rows: readonly LyricRow[],
  tonic: SongTonic,
  bpm: number,
  notation: ScoreNotationId,
  leadingSmp: number,
): { events: EventNote[]; beatMap?: BeatChange[] } {
  const clock = createArrangerClock(bpm, leadingSmp);
  const events: EventNote[] = [];
  const samplesPerBeat = (SAMPLE_RATE_HZ * 60) / bpm;

  for (const row of rows) {
    if (row.restBefore > 0) clock.advance(row.restBefore);
    if (!row.score.trim()) {
      clock.advance(row.preferredSmp ? row.preferredSmp / samplesPerBeat : 1);
      continue;
    }
    const parsed = readArrangerScore(
      row.score,
      tonic,
      bpm,
      false,
      undefined,
      Boolean(row.instrumental),
      notation,
      true,
    );
    if (!parsed.ok) {
      clock.advance(row.preferredSmp ? row.preferredSmp / samplesPerBeat : 1);
      continue;
    }
    clock.apply(row.marks);
    const holdNote = Boolean(!row.instrumental && row.marks?.includes('@hold'));
    const rawNotes = parsed.score.notes;
    const hasParallelStartBeats = rawNotes.some((note, idx) =>
      idx > 0
      && note.startBeat !== undefined
      && rawNotes[idx - 1].startBeat !== undefined
      && note.startBeat < (rawNotes[idx - 1].startBeat! + rawNotes[idx - 1].beats - 1e-6));

    if (hasParallelStartBeats) {
      const rowStartBeat = clock.beat;
      const totalDurBeats = rawNotes.reduce(
        (max, note) => Math.max(max, (note.startBeat ?? 0) + note.beats),
        0,
      );
      for (const note of rawNotes) {
        if (note.midi === null) continue;
        const startBeat = rowStartBeat + (note.startBeat ?? 0);
        const startSmp = clock.sampleAtBeat(startBeat);
        const endSmp = Math.max(startSmp + 1, clock.sampleAtBeat(startBeat + note.beats));
        events.push({
          id: crypto.randomUUID(),
          midi: note.midi,
          startSmp,
          endSmp,
          velocity: dynamicToVelocity(note.dynamic ?? 0),
          lyricId: row.instrumental ? undefined : row.id,
        });
      }
      clock.advance(totalDurBeats > 0 ? totalDurBeats : 1, false);
      continue;
    }

    // Advance every note and internal rest on the single outer floating-point clock so adjacent
    // rows share exact boundary samples without double-rounding 1-sample overlaps.
    for (const [idx, note] of rawNotes.entries()) {
      clock.apply(note.marks);
      const startSmp = clock.sample;
      const applyHold = holdNote && note.midi !== null && !rawNotes[idx + 1]?.carry;
      clock.advance(note.beats, applyHold);
      const endSmp = Math.max(startSmp + 1, clock.sample);
      if (note.midi === null) continue;
      events.push({
        id: crypto.randomUUID(),
        midi: note.midi,
        startSmp,
        endSmp,
        velocity: dynamicToVelocity(note.dynamic ?? 0),
        lyricId: row.instrumental ? undefined : row.id,
      });
    }
  }

  const beatMap = rows.some((r) => r.marks?.length) && clock.beatsSmp.length > 1
    ? clock.beatsSmp.slice(0, -1).map((sample, beat) => ({
      beat,
      sample,
      samplesPerBeat: clock.beatsSmp[beat + 1] - sample,
    }))
    : undefined;

  return { events, beatMap };
}

/** Deep-clone mutable nested fields of a voice draft (sharing immutable heavy reconstructedRef buffers). */
export function deepCloneVoiceDraftFields<T extends {
  events?: EventNote[];
  rows: LyricRow[];
  beatMap?: BeatChange[];
  meters?: MeterChange[];
  pitchPins?: F0PinSegment[];
  instrumentRegions?: InstrumentRegion[];
  midiSource?: { channel: number; program: number };
  midiControls?: { sample: number; event: unknown }[];
  midiLyrics?: { sample: number; text: string }[];
  consonantFloor?: ConsonantFloorConfig;
  checkedCodaPolicy?: CheckedCodaPolicy;
  consonantLeadPolicy?: ConsonantLeadPolicy;
}>(part: T): T {
  return {
    ...part,
    consonantFloor: part.consonantFloor ? { ...part.consonantFloor } : undefined,
    checkedCodaPolicy: part.checkedCodaPolicy ? cloneCheckedCodaPolicy(part.checkedCodaPolicy) : undefined,
    consonantLeadPolicy: part.consonantLeadPolicy ? cloneConsonantLeadPolicy(part.consonantLeadPolicy) : undefined,
    events: part.events?.map((n) => ({ ...n })),
    rows: part.rows.map((row) => ({
      ...row,
      choices: [...row.choices],
      marks: row.marks ? [...row.marks] : undefined,
      phoneBoundaries: row.phoneBoundaries
        ? {
            ipa: row.phoneBoundaries.ipa,
            ratios: { ...row.phoneBoundaries.ratios },
            ...(row.phoneBoundaries.durationsMs ? { durationsMs: [...row.phoneBoundaries.durationsMs] } : {}),
            ...(row.phoneBoundaries.segmentRatios ? { segmentRatios: [...row.phoneBoundaries.segmentRatios] } : {}),
          }
        : undefined,
    })),
    beatMap: part.beatMap?.map((b) => ({ ...b })),
    meters: part.meters?.map((m) => ({ ...m })),
    pitchPins: part.pitchPins?.map((pin) => ({
      ...pin,
      points: pin.points.map((pt) => ({ ...pt })),
    })),
    instrumentRegions: part.instrumentRegions?.map((r) => ({ ...r })),
    midiSource: part.midiSource ? { ...part.midiSource } : undefined,
    midiControls: part.midiControls?.map((c) => ({ ...c, event: { ...(c.event as object) } })) as T['midiControls'],
    midiLyrics: part.midiLyrics?.map((l) => ({ ...l })),
  };
}

export function scalePitchPinsByFactor(
  pins: readonly F0PinSegment[] | undefined,
  leadingSmp: number,
  factor: number,
): F0PinSegment[] | undefined {
  if (!pins?.length) return pins ? [] : undefined;
  const scale = (smp: number) => Math.max(0, leadingSmp + Math.round((smp - leadingSmp) * factor));
  return pins.map((pin) => {
    const start_smp = scale(pin.start_smp);
    const end_smp = Math.max(start_smp + 1, scale(pin.end_smp));
    return {
      ...pin,
      start_smp,
      end_smp,
      points: pin.points.map((pt) => ({ t_smp: scale(pt.t_smp), f0_hz: pt.f0_hz })),
    };
  });
}

export function scaleInstrumentRegionsByFactor(
  regions: readonly InstrumentRegion[] | undefined,
  leadingSmp: number,
  factor: number,
): InstrumentRegion[] | undefined {
  if (!regions?.length) return regions ? [] : undefined;
  const scale = (smp: number) => Math.max(0, leadingSmp + Math.round((smp - leadingSmp) * factor));
  return regions.map((r) => {
    const startSmp = scale(r.startSmp);
    return { ...r, startSmp, endSmp: Math.max(startSmp + 1, scale(r.endSmp)) };
  });
}

export function transposePitchPinsBySemitones(
  pins: readonly F0PinSegment[] | undefined,
  semitones: number,
): { ok: true; pins: F0PinSegment[] | undefined } | { ok: false } {
  if (!pins?.length) return { ok: true, pins: pins ? [] : undefined };
  const ratio = 2 ** (semitones / 12);
  const next: F0PinSegment[] = [];
  for (const pin of pins) {
    const points = pin.points.map((pt) => ({ t_smp: pt.t_smp, f0_hz: pt.f0_hz * ratio }));
    if (points.some((pt) => !isValidF0Hz(pt.f0_hz))) {
      return { ok: false };
    }
    next.push({ ...pin, points });
  }
  return { ok: true, pins: next };
}

export interface TonicTransposablePart {
  id: string;
  name: string;
  locked?: boolean;
  midiSource?: { channel: number; program: number };
  events: readonly EventNote[];
  pitchPins?: readonly F0PinSegment[];
}

export interface TonicTransposedPartUpdate {
  events: EventNote[];
  pitchPins: F0PinSegment[] | undefined;
}

export type TonicTranspositionPlan =
  | {
    ok: true;
    delta: number;
    updates: Map<string, TonicTransposedPartUpdate>;
  }
  | {
    ok: false;
    reason: 'locked' | 'out_of_range' | 'invalid_f0';
    message: string;
  };

/**
 * Validate and plan whole-arrangement movable-do transposition when changing `1 = fromTonic` to `1 = toTonic`.
 * Skips GM percussion tracks (`channel === 10`), rejects locked tracks or MIDI 0..127 / F0 overflow without clamping,
 * and returns fresh immutable arrays so the caller can commit cleanly inside one undo checkpoint.
 */
export function planTonicTransposition(
  parts: readonly TonicTransposablePart[],
  fromTonic: SongTonic,
  toTonic: SongTonic,
): TonicTranspositionPlan {
  const delta = TONIC_MIDI[toTonic] - TONIC_MIDI[fromTonic];
  if (delta === 0) {
    return { ok: true, delta: 0, updates: new Map() };
  }

  const pitchedParts = parts.filter((p) => p.midiSource?.channel !== 10);
  const lockedPart = pitchedParts.find((p) => p.locked && (p.events.length > 0 || (p.pitchPins?.length ?? 0) > 0));
  if (lockedPart) {
    return {
      ok: false,
      reason: 'locked',
      message: t('studio.sync.lockedTonic', { name: lockedPart.name }),
    };
  }

  const signedDelta = `${delta > 0 ? '+' : ''}${delta}`;
  const updates = new Map<string, TonicTransposedPartUpdate>();
  for (const part of pitchedParts) {
    const transposedEvents: EventNote[] = [];
    for (const ev of part.events) {
      const nextMidi = ev.midi + delta;
      if (nextMidi < MIN_MIDI || nextMidi > MAX_MIDI || !isValidF0Hz(midiHz(nextMidi))) {
        return {
          ok: false,
          reason: 'out_of_range',
          message: t('studio.sync.midiRangeTonic', { name: part.name, tonic: toTonic, delta: signedDelta, min: MIN_MIDI, max: MAX_MIDI }),
        };
      }
      transposedEvents.push({ ...ev, midi: nextMidi });
    }
    const pinsRes = transposePitchPinsBySemitones(part.pitchPins, delta);
    if (!pinsRes.ok) {
      return {
        ok: false,
        reason: 'invalid_f0',
        message: t('studio.sync.f0InvalidTonic', { name: part.name, tonic: toTonic, delta: signedDelta }),
      };
    }
    updates.set(part.id, {
      events: transposedEvents,
      pitchPins: pinsRes.pins,
    });
  }

  return { ok: true, delta, updates };
}

/** Update a single syllable's notes inside a unified EventNote[] array while preserving adjacent timing cleanly. */
export function replaceSyllableEventsFromCell(
  existingEvents: readonly EventNote[],
  row: LyricRow,
  cellText: string,
  tonic: SongTonic,
  bpm: number,
  notation: ScoreNotationId,
  leadingSmp: number,
  cursorSmp: number,
  beatMap?: readonly BeatChange[],
): { ok: true; events: EventNote[]; inserted: EventNote[] } | { ok: false; message: string } {
  const trimmed = cellText.trim();
  if (!trimmed) {
    return {
      ok: true,
      events: existingEvents.filter((n) => n.lyricId !== row.id),
      inserted: [],
    };
  }
  const parsed = timelineOfScore(
    `《${trimmed.replace(/^《|》$/gu, '')}》`,
    tonic,
    bpm,
    false,
    0,
    1,
    notation,
    false,
  );
  if (!parsed.ok) return { ok: false, message: parsed.issue.message };
  const prev = existingEvents.filter((n) => n.lyricId === row.id).sort((a, b) => a.startSmp - b.startSmp);
  const anchorSmp = prev[0]?.startSmp ?? Math.max(leadingSmp, cursorSmp);
  const effectiveMap: readonly BeatChange[] = beatMap?.length
    ? beatMap
    : [{ beat: 0, sample: leadingSmp, samplesPerBeat: (60 * SAMPLE_RATE_HZ) / bpm }];
  const rawBaseBeat = gridBeat(anchorSmp, effectiveMap);
  const snappedBaseBeat = Math.round(rawBaseBeat * 64) / 64;
  const baseBeat = Math.abs(gridSample(snappedBaseBeat, effectiveMap) - anchorSmp) <= 1
    ? snappedBaseBeat
    : rawBaseBeat;
  const inserted: EventNote[] = [];
  for (let i = 0; i < parsed.notes.length; i++) {
    const n = parsed.notes[i];
    const startSmp = i === 0 && n.startBeat === 0
      ? anchorSmp
      : gridSample(baseBeat + n.startBeat, effectiveMap);
    const endSmp = Math.max(startSmp + 1, gridSample(baseBeat + n.startBeat + n.beats, effectiveMap));
    inserted.push({
      id: prev[i]?.id ?? crypto.randomUUID(),
      midi: n.midi,
      startSmp,
      endSmp,
      velocity: n.dynamic !== 0 ? dynamicToVelocity(n.dynamic) : (prev[i]?.velocity ?? 86),
      lyricId: row.id,
    });
  }
  return {
    ok: true,
    events: [...existingEvents.filter((n) => n.lyricId !== row.id), ...inserted],
    inserted,
  };
}
