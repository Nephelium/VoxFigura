<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  DEFAULT_SCORE_NOTATION,
  SAMPLE_RATE_HZ,
  TONIC_MIDI,
  isValidF0Hz,
  type F0PinPoint,
  type F0PinSegment,
  type ScoreNotationId,
  type SongTonic,
} from '@vocalcut/core';
import { MAX_MIDI, MIN_MIDI, jianpuKeyLabel, midiHz, noteInRange, noteTranspositionLimits, type ArrangerTimeRange } from './arranger-edit';
import { INSTRUMENT_MIDI_RANGE } from './arranger-score';
import { validArrangerF0, type PitchTool } from './arranger-pitch';
import { gridSample, gridBeat, type NoteSpan, type BeatChange, type MeterChange } from './midi-score';
import {
  coalesceGridSections,
  computeHorizontalRenderWindow,
  sliceSortedBySampleRange,
  type HorizontalRenderWindow,
} from './piano-roll-window';
import { useI18n } from '@/i18n';

export type PianoKeyLabelMode = 'note' | 'jianpu' | 'hz';

export interface RollNote {
  eventId?: string;
  overlayColor?: string;
  overlayTrack?: string;
  velocity?: number;
  rowId: string;
  rowIndex: number;
  noteIndex: number;
  midi: number;
  startSmp: number;
  endSmp: number;
  char: string;
  dynamic: number;
  instrumental?: boolean;
  tremolo?: boolean;
  breath?: boolean;
  clClosure?: boolean;
  writtenBeats?: number;
}

export interface RollPhone {
  rowId: string;
  index: number;
  ipa: string;
  startSmp: number;
  endSmp: number;
  boundary?: { minSmp: number; maxSmp: number };
  missing?: boolean;
  silent?: boolean;
}

export interface SynthF0Point {
  t_smp: number;
  f0_hz: number;
}

const props = withDefaults(defineProps<{
  pencil?: boolean;
  verticalPencil?: boolean;
  rangeLyrics?: boolean;
  selectionNotes?: readonly RollNote[];
  vocalRange?: boolean;
  vocalTrack?: boolean;
  ghostNotes?: readonly RollNote[];
  eventTrack?: boolean;
  locked?: boolean;
  division?: number;
  beatMap?: BeatChange[];
  meters?: MeterChange[];
  originSmp?: number;
  lyricTimes?: { id: string; rowId?: string; text: string; start: number; end: number; phonationBadge?: string; missing?: boolean }[];
  pitchReference?: readonly { t_smp: number; f0_hz: number }[];
  referenceOrigin?: number;
  synthF0Points?: readonly SynthF0Point[];
  synthF0Kind?: 'actual' | 'preview';
  showSynthF0?: boolean;
  pitchTool?: PitchTool;
  pitchPins?: readonly F0PinSegment[];
  tonic?: SongTonic;
  notation?: ScoreNotationId;
  rowHeight?: number;
  keyLabelMode?: PianoKeyLabelMode;
  notes: RollNote[];
  rests: { startSmp: number; endSmp: number }[];
  activeRow: string | null;
  activeNote: number;
  pxPerBeat: number;
  beatsPerMeasure?: 2 | 3 | 4 | 6;
  leadPixels: number;
  bpm: number;
  endSmp: number;
  playheadSmp: number | null;
  zoom: number;
  pressedMidi: number | null;
  hasInstruments?: boolean;
  cursorSmp?: number;
  selectedRange?: ArrangerTimeRange;
  overlappingNoteIds?: ReadonlySet<string>;
  gridBeats?: readonly number[];
  phones?: readonly RollPhone[];
}>(), {
  division: 16,
  originSmp: 0,
  tonic: 'C3',
  notation: DEFAULT_SCORE_NOTATION,
  rowHeight: 24,
  beatsPerMeasure: 4,
  keyLabelMode: 'note',
  showSynthF0: true,
  synthF0Kind: 'preview',
  pitchTool: 'notes',
});

const emit = defineEmits<{
  select: [rowId: string, note: number];
  pitch: [rowId: string, note: number, midi: number];
  createNotes: [notes: NoteSpan[]];
  assignLyrics: [notes: RollNote[]];
  changeEvent: [id: string, midi: number, start: number, end: number];
  removeEvent: [id: string];
  transpose: [semitones: number];
  moveRange: [deltaSmp: number, semitones: number];
  voiceControls: [rowId: string, noteIndex: number, anchor: HTMLButtonElement];
  phonationControls: [rowId: string, anchor: HTMLElement];
  duration: [rowId: string, note: number, beats: number];
  strike: [midi: number, assign: boolean];
  previewPitch: [midi: number];
  drawPitch: [points: F0PinPoint[]];
  erasePitch: [startSmp: number, endSmp: number];
  cursor: [sample: number];
  missingIpa: [rowId: string];
  range: [startSmp: number, endSmp: number];
  clearRange: [];
  phoneBoundary: [rowId: string, index: number, sample: number];
  editNoteLyric: [eventId: string, text: string, move: 'stay' | 'next' | 'prev'];
  editPhoneIpa: [rowId: string, phoneIndex: number, ipa: string];
  inlineEditStart: [];
  'update:zoom': [zoom: number];
  'update:rowHeight': [rowHeight: number];
  'update:keyLabelMode': [mode: PianoKeyLabelMode];
}>();

const KEY_W = 104;
const cornerTools = ref<HTMLElement>();
const cornerHeight = ref(48);
const tierHeight = computed(() => (props.lyricTimes?.length ? rowH.value : 0) + (props.phones?.length ? rowH.value : 0));
const rulerH = computed(() => Math.max(cornerHeight.value, 26 + tierHeight.value));
const barHeight = computed(() => rulerH.value - tierHeight.value);
const black = new Set([1, 3, 6, 8, 10]);
const pitchNames = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const noteName = (midi: number) => pitchNames[midi % 12] + (Math.floor(midi / 12) - 1);

const DEFAULT_ROLL_MIN_MIDI = 12; // C0 (~16.35 Hz)
const DEFAULT_ROLL_MAX_MIDI = INSTRUMENT_MIDI_RANGE[1]; // C8 (~4186 Hz)

const minMidi = computed(() => {
  let low: number = props.vocalRange ? DEFAULT_ROLL_MIN_MIDI : INSTRUMENT_MIDI_RANGE[0];
  for (const n of props.notes) if (n.midi < low) low = Math.max(MIN_MIDI, n.midi - 2);
  for (const n of props.ghostNotes ?? []) if (n.midi < low) low = Math.max(MIN_MIDI, n.midi - 2);
  return Math.max(MIN_MIDI, low);
});

const maxMidi = computed(() => {
  let high: number = props.vocalRange ? DEFAULT_ROLL_MAX_MIDI : INSTRUMENT_MIDI_RANGE[1];
  for (const n of props.notes) if (n.midi > high) high = Math.min(MAX_MIDI, n.midi + 2);
  for (const n of props.ghostNotes ?? []) if (n.midi > high) high = Math.min(MAX_MIDI, n.midi + 2);
  return Math.min(MAX_MIDI, high);
});

const keys = computed(() => Array.from({ length: maxMidi.value - minMidi.value + 1 }, (_, i) => maxMidi.value - i));

const { t } = useI18n();
const keyModes = computed<ReadonlyArray<{ id: PianoKeyLabelMode; short: string; title: string }>>(() => [
  { id: 'note', short: t('studio.roll.keyMode.note.short'), title: t('studio.roll.keyMode.note.title') },
  { id: 'jianpu', short: t('studio.roll.keyMode.jianpu.short'), title: t('studio.roll.keyMode.jianpu.title') },
  { id: 'hz', short: t('studio.roll.keyMode.hz.short'), title: t('studio.roll.keyMode.hz.title') },
]);

const rowH = computed(() => Math.max(14, Math.min(42, Math.round(props.rowHeight || 24))));
const bodyHeight = computed(() => keys.value.length * rowH.value);
const scroller = ref<HTMLDivElement>();
const width = ref(700);
const renderWindowPx = ref<HorizontalRenderWindow>({ left: 0, right: 2600 });
let scrollSyncRaf = 0;
const drag = ref<{
  note: RollNote;
  x: number;
  y: number;
  midi: number;
  lastPreviewMidi: number;
  beats: number;
  startBeats: number;
  eventStart: number;
  eventEnd: number;
  scale: number;
  pointer: number;
  resize: 'none' | 'start' | 'end';
  group: boolean;
  semitones: number;
  deltaSmp: number;
  minGroupStartSmp: number;
} | null>(null);
let observer: ResizeObserver | undefined;

const samplesPerBeat = computed(() => (SAMPLE_RATE_HZ * 60) / props.bpm);
const x = (sample: number) => (sample / samplesPerBeat.value) * props.pxPerBeat;
const y = (midi: number) => (maxMidi.value - midi) * rowH.value;
const midiAtHz = (hz: number) => 69 + 12 * Math.log2(hz / 440);
const pitchY = (hz: number) => y(midiAtHz(hz)) + rowH.value / 2;

const pitchGesture = ref<{
  pointer: number;
  tool: 'draw' | 'erase';
  points: F0PinPoint[];
  fromSmp: number;
  toSmp: number;
} | null>(null);
watch(() => props.pitchTool, () => { pitchGesture.value = null; });

function pitchStrokePath(points: readonly F0PinPoint[]) {
  return points.map(({ t_smp, f0_hz }, index) => `${index ? 'L' : 'M'}${x(t_smp).toFixed(2)} ${pitchY(f0_hz).toFixed(2)}`).join(' ');
}

const draftPitchPath = computed(() => {
  const { minSmp, maxSmp } = visibleSmpRange.value;
  return (props.pitchPins ?? [])
    .filter((pin) => pin.end_smp >= minSmp && pin.start_smp <= maxSmp)
    .map((pin) => pitchStrokePath(pin.points))
    .join(' ');
});
const gesturePitchPath = computed(() => pitchStrokePath(pitchGesture.value?.points ?? []));
const eraseRange = computed(() => {
  const gesture = pitchGesture.value;
  if (gesture?.tool !== 'erase') return undefined;
  const halfWidthSmp = Math.ceil((samplesPerBeat.value * 4) / props.pxPerBeat);
  return {
    startSmp: Math.max(0, Math.min(gesture.fromSmp, gesture.toSmp) - halfWidthSmp),
    endSmp: Math.min(props.endSmp, Math.max(gesture.fromSmp, gesture.toSmp) + halfWidthSmp),
  };
});

const rangeDrag = ref<{ pointer: number; x: number; moved: boolean; startSmp: number; endSmp: number }>();
const rollRange = computed(() => {
  const range = rangeDrag.value?.moved ? rangeDrag.value : props.selectedRange;
  return range && {
    startSmp: Math.min(range.startSmp, range.endSmp),
    endSmp: Math.max(range.startSmp, range.endSmp),
  };
});
const rangeLimits = computed(() => noteTranspositionLimits(props.notes.filter((note) => noteInRange(note, props.selectedRange)), props.eventTrack));
const phoneDrag = ref<{ pointer: number; rowId: string; index: number; sample: number }>();

function displayedPhoneStartSmp(phone: RollPhone): number {
  const activeDrag = phoneDrag.value;
  return activeDrag && activeDrag.rowId === phone.rowId && activeDrag.index === phone.index
    ? activeDrag.sample
    : phone.startSmp;
}

function displayedPhoneEndSmp(phone: RollPhone): number {
  const activeDrag = phoneDrag.value;
  return activeDrag && activeDrag.rowId === phone.rowId && activeDrag.index === phone.index + 1
    ? activeDrag.sample
    : phone.endSmp;
}

const sampleOn = (event: PointerEvent | MouseEvent, element: HTMLElement) =>
  Math.max(0, Math.min(Math.max(props.endSmp, props.originSmp + samplesPerBeat.value * 16), Math.round(
    ((event.clientX - element.getBoundingClientRect().left) * element.offsetWidth)
      / Math.max(1, element.getBoundingClientRect().width) * samplesPerBeat.value / props.pxPerBeat,
  )));

function movePhoneBoundary(event: PointerEvent, phone: RollPhone, finish = false) {
  if (props.locked) return;
  const field = phone.boundary;
  const handle = event.currentTarget as HTMLElement;
  if (!field || !handle.parentElement) return;
  const sample = Math.max(field.minSmp, Math.min(field.maxSmp, sampleOn(event, handle.parentElement)));
  if (event.type === 'pointerdown') handle.setPointerCapture(event.pointerId);
  else if (phoneDrag.value?.pointer !== event.pointerId) return;
  if (finish) {
    phoneDrag.value = undefined;
    emit('phoneBoundary', phone.rowId, phone.index, sample);
  } else phoneDrag.value = { pointer: event.pointerId, rowId: phone.rowId, index: phone.index, sample };
}

function nudgePhoneBoundary(phone: RollPhone, direction: number) {
  if (props.locked || !phone.boundary) return;
  emit('phoneBoundary', phone.rowId, phone.index, Math.max(phone.boundary.minSmp,
    Math.min(phone.boundary.maxSmp, phone.startSmp + (direction * SAMPLE_RATE_HZ) / 200)));
}

function gridCoordinates(event: PointerEvent, grid: HTMLElement) {
  const rect = grid.getBoundingClientRect();
  const px = ((event.clientX - rect.left) * grid.offsetWidth) / Math.max(1, rect.width);
  const py = ((event.clientY - rect.top) * grid.offsetHeight) / Math.max(1, rect.height);
  return {
    t_smp: Math.round((px * samplesPerBeat.value) / props.pxPerBeat),
    f0_hz: midiHz(maxMidi.value + 0.5 - py / rowH.value),
  };
}

function beginRange(event: PointerEvent) {
  if (event.button !== 0 || rangeDrag.value || !props.endSmp) return;
  const lane = event.currentTarget as HTMLElement;
  scroller.value?.focus({ preventScroll: true });
  event.preventDefault();
  lane.setPointerCapture(event.pointerId);
  const sample = sampleOn(event, lane);
  rangeDrag.value = { pointer: event.pointerId, x: event.clientX, moved: false, startSmp: sample, endSmp: sample };
}

function coarsenGridStep(baseStep: number, pxPerBeatVisual: number): number {
  const safePx = Math.max(1, pxPerBeatVisual);
  let step = baseStep;
  // Detect triplet steps (`1/3`, `1/6`, `1/12`...) so coarsening snaps back to 1 beat
  // instead of producing misaligned `2/3` or `4/3` cross-beat grids.
  const inv = 1 / step;
  const isTriplet = Math.abs(inv / 3 - Math.round(inv / 3)) < 1e-4 && inv > 1.5;
  if (isTriplet) {
    while (step * safePx < 22 && step < 1 / 3 - 1e-4) step *= 2;
    if (step * safePx < 22) step = 1;
  }
  while (step * safePx < 22 && step < 4) step *= 2;
  return step;
}

const beatMap = computed(() => props.beatMap ?? [{ beat: 0, sample: props.originSmp, samplesPerBeat: samplesPerBeat.value }]);
const isFreeSnap = computed(() => !props.division || props.division <= 0);
const gridStep = computed(() => (isFreeSnap.value ? 0.25 : 4 / props.division));
// Adaptive LOD for fine subdivision grid lines so low zoom doesn't turn into solid gray blur,
// and keep snapping tied directly to the visible gridlines when not in Free mode.
const effectiveGridStep = computed(() => {
  const firstBeatPx = beatMap.value[0] ? x(beatMap.value[0].samplesPerBeat) : props.pxPerBeat;
  return coarsenGridStep(gridStep.value, firstBeatPx);
});
const pencilStep = computed(() => (isFreeSnap.value ? 0.0625 : effectiveGridStep.value));
const MIN_FREE_NOTE_SMP = Math.round(SAMPLE_RATE_HZ * 0.015);
const snapIndex = (sample: number) => Math.max(0, Math.floor(gridBeat(sample, beatMap.value) / pencilStep.value + 1e-6));
const roundSnapIndex = (sample: number) => Math.max(0, Math.round(gridBeat(sample, beatMap.value) / pencilStep.value));
const atIndex = (index: number) => gridSample(index * pencilStep.value, beatMap.value);

interface PencilGesture {
  pointer: number;
  midi: number;
  first: number;
  last: number;
  startSmp: number;
  endSmp: number;
  cells: Map<number, number>;
}
const pencilDrag = ref<PencilGesture>();
const pencilSpans = computed<NoteSpan[]>(() => {
  const gesture = pencilDrag.value;
  if (!gesture) return [];
  if (isFreeSnap.value && !props.verticalPencil) {
    const startSmp = Math.max(props.originSmp, Math.min(gesture.startSmp, gesture.endSmp));
    const rawEnd = Math.max(gesture.startSmp, gesture.endSmp);
    const defaultSpan = Math.max(MIN_FREE_NOTE_SMP, Math.round(samplesPerBeat.value * 0.25));
    const endSmp = rawEnd - startSmp < MIN_FREE_NOTE_SMP ? startSmp + defaultSpan : rawEnd;
    return [{ midi: gesture.midi, startSmp, endSmp }];
  }
  const lo = Math.min(gesture.first, gesture.last);
  const hi = Math.max(gesture.first, gesture.last) + 1;
  if (!props.verticalPencil) {
    return [{ midi: gesture.midi, startSmp: atIndex(lo), endSmp: atIndex(hi) }];
  }
  const notes: NoteSpan[] = [];
  for (let cell = lo; cell < hi; cell++) {
    const midi = gesture.cells.get(cell) ?? gesture.midi;
    const previous = notes.at(-1);
    if (previous?.midi === midi) previous.endSmp = atIndex(cell + 1);
    else notes.push({ midi, startSmp: atIndex(cell), endSmp: atIndex(cell + 1) });
  }
  return notes;
});
watch(() => [props.pencil, props.verticalPencil, props.locked, props.division, props.beatMap], () => {
  pencilDrag.value = undefined;
});

type SelectionCorner = { sample: number; midi: number };
const lyricBox = ref<{ pointer: number; start: SelectionCorner; end: SelectionCorner }>();
function selectionCorner(event: PointerEvent, grid: HTMLElement): SelectionCorner {
  const point = gridCoordinates(event, grid);
  return { sample: point.t_smp, midi: Math.round(midiAtHz(point.f0_hz)) };
}
const boxBounds = computed(() => {
  const b = lyricBox.value;
  if (b) {
    return {
      left: Math.min(b.start.sample, b.end.sample),
      right: Math.max(b.start.sample, b.end.sample) + 1,
      low: Math.min(b.start.midi, b.end.midi),
      high: Math.max(b.start.midi, b.end.midi),
    };
  }
  return undefined;
});
watch(() => [props.rangeLyrics, props.locked, props.selectionNotes, props.notes], () => { lyricBox.value = undefined; });

function beginPitchGesture(event: PointerEvent) {
  if (event.button !== 0 || pitchGesture.value) return;
  const grid = event.currentTarget as HTMLElement;
  if (props.rangeLyrics && !props.locked) {
    const start = selectionCorner(event, grid);
    grid.setPointerCapture(event.pointerId);
    event.preventDefault();
    lyricBox.value = { pointer: event.pointerId, start, end: start };
    return;
  }
  if (props.pencil && !props.locked && !event.shiftKey && !(event.target as HTMLElement).closest('.roll-note')) {
    const point = gridCoordinates(event, grid);
    const clampedSmp = Math.max(props.originSmp, point.t_smp);
    const first = snapIndex(clampedSmp);
    const midi = Math.max(minMidi.value, Math.min(maxMidi.value, Math.round(midiAtHz(point.f0_hz))));
    grid.setPointerCapture(event.pointerId);
    event.preventDefault();
    pencilDrag.value = {
      pointer: event.pointerId,
      midi,
      first,
      last: first,
      startSmp: clampedSmp,
      endSmp: clampedSmp,
      cells: new Map([[first, midi]]),
    };
    emit('previewPitch', midi);
    return;
  }
  if (props.locked || props.pitchTool === 'notes' || props.pitchTool === 'range') {
    if (event.shiftKey || !(event.target as HTMLElement).closest('.roll-note')) {
      beginRange(event);
    }
    return;
  }
  const { t_smp, f0_hz } = gridCoordinates(event, grid);
  if (t_smp < 0 || t_smp >= props.endSmp || (props.pitchTool === 'draw' && !validArrangerF0(f0_hz).ok)) return;
  event.preventDefault();
  grid.setPointerCapture(event.pointerId);
  pitchGesture.value = { pointer: event.pointerId, tool: props.pitchTool, fromSmp: t_smp, toSmp: t_smp, points: [] };
  movePitchGesture(event);
}

function movePitchGesture(event: PointerEvent, allowPreview = true) {
  if (lyricBox.value?.pointer === event.pointerId) {
    lyricBox.value.end = selectionCorner(event, event.currentTarget as HTMLElement);
    return;
  }
  if (pencilDrag.value?.pointer === event.pointerId) {
    const gesture = pencilDrag.value;
    const grid = event.currentTarget as HTMLElement;
    const events = event.getCoalescedEvents?.() ?? [];
    for (const point of events.length ? events : [event]) {
      const { t_smp, f0_hz } = gridCoordinates(point, grid);
      const clampedSmp = Math.max(props.originSmp, t_smp);
      const index = snapIndex(clampedSmp);
      const midi = Math.max(minMidi.value, Math.min(maxMidi.value, Math.round(midiAtHz(f0_hz))));
      gesture.endSmp = clampedSmp;
      if (props.verticalPencil) {
        const step = index >= gesture.last ? 1 : -1;
        for (let cell = gesture.last; cell !== index; cell += step) {
          if (step > 0) {
            gesture.cells.set(cell, gesture.midi);
          } else {
            gesture.cells.set(cell, midi);
          }
        }
        if (midi !== gesture.midi) {
          gesture.midi = midi;
          if (allowPreview) emit('previewPitch', midi);
        }
        gesture.cells.set(index, midi);
      } else if (index === gesture.first && gesture.last === gesture.first && Math.abs(clampedSmp - gesture.startSmp) < MIN_FREE_NOTE_SMP) {
        // Allow vertical pitch adjustment before dragging horizontally even when vertical pitch lock is off
        if (midi !== gesture.midi) {
          gesture.midi = midi;
          gesture.cells.set(index, midi);
          if (allowPreview) emit('previewPitch', midi);
        }
      }
      gesture.last = index;
    }
    return;
  }
  if (rangeDrag.value?.pointer === event.pointerId) {
    rangeDrag.value.moved ||= Math.abs(event.clientX - rangeDrag.value.x) >= 4;
    rangeDrag.value.endSmp = sampleOn(event, event.currentTarget as HTMLElement);
    return;
  }
  const gesture = pitchGesture.value;
  if (!gesture || gesture.pointer !== event.pointerId) return;
  const grid = event.currentTarget as HTMLElement;
  if (gesture.tool === 'erase') {
    const { t_smp } = gridCoordinates(event, grid);
    gesture.toSmp = Math.max(0, Math.min(props.endSmp, t_smp));
    return;
  }
  const coalesced = event.getCoalescedEvents?.() ?? [];
  for (const pointEvent of coalesced.length ? coalesced : [event]) {
    const point = gridCoordinates(pointEvent, grid);
    if (point.t_smp >= 0 && point.t_smp < props.endSmp && validArrangerF0(point.f0_hz).ok) gesture.points.push(point);
  }
}

function releasePitchGesture(event: PointerEvent) {
  if (lyricBox.value?.pointer === event.pointerId) {
    movePitchGesture(event);
    const b = boxBounds.value!;
    const hits = (props.selectionNotes ?? props.notes).filter((n) => n.startSmp < b.right && n.endSmp > b.left && n.midi >= b.low && n.midi <= b.high);
    lyricBox.value = undefined;
    emit('assignLyrics', hits);
    return;
  }
  if (pencilDrag.value?.pointer === event.pointerId) {
    movePitchGesture(event, false);
    const spans = pencilSpans.value;
    pencilDrag.value = undefined;
    if (spans.length && !props.locked) emit('createNotes', spans);
    return;
  }
  if (rangeDrag.value?.pointer === event.pointerId) {
    movePitchGesture(event);
    const { startSmp, endSmp, moved } = rangeDrag.value;
    rangeDrag.value = undefined;
    if (moved && startSmp !== endSmp) {
      emit('range', Math.min(startSmp, endSmp), Math.max(startSmp, endSmp));
    } else {
      if (props.selectedRange) emit('clearRange');
      emit('cursor', endSmp);
    }
    return;
  }
  const gesture = pitchGesture.value;
  if (!gesture || gesture.pointer !== event.pointerId) return;
  movePitchGesture(event);
  if (eraseRange.value) emit('erasePitch', eraseRange.value.startSmp, eraseRange.value.endSmp);
  if (gesture.points.length) emit('drawPitch', gesture.points);
  pitchGesture.value = null;
}

function cancelPitchGesture(event: PointerEvent) {
  if (lyricBox.value?.pointer === event.pointerId) lyricBox.value = undefined;
  if (pencilDrag.value?.pointer === event.pointerId) pencilDrag.value = undefined;
  if (pitchGesture.value?.pointer === event.pointerId) pitchGesture.value = null;
  if (rangeDrag.value?.pointer === event.pointerId) rangeDrag.value = undefined;
}

function onGridDoubleClick(event: MouseEvent) {
  if (props.locked || props.pitchTool !== 'notes' || props.rangeLyrics) return;
  if ((event.target as HTMLElement).closest('.roll-note')) return;
  const grid = event.currentTarget as HTMLElement;
  const rect = grid.getBoundingClientRect();
  const px = ((event.clientX - rect.left) * grid.offsetWidth) / Math.max(1, rect.width);
  const py = ((event.clientY - rect.top) * grid.offsetHeight) / Math.max(1, rect.height);
  const sample = Math.max(props.originSmp, Math.round((px * samplesPerBeat.value) / props.pxPerBeat));
  const midi = Math.max(minMidi.value, Math.min(maxMidi.value, Math.round(maxMidi.value + 0.5 - py / rowH.value)));
  let span: NoteSpan;
  if (isFreeSnap.value) {
    const startBeat = gridBeat(sample, beatMap.value);
    span = { midi, startSmp: sample, endSmp: gridSample(startBeat + 1, beatMap.value) };
  } else {
    const cell = snapIndex(sample);
    const startBeat = cell * pencilStep.value;
    const endBeat = Math.max(startBeat + pencilStep.value, Math.floor(startBeat + 1 + 1e-6));
    span = { midi, startSmp: gridSample(startBeat, beatMap.value), endSmp: gridSample(endBeat, beatMap.value) };
  }
  emit('previewPitch', midi);
  emit('createNotes', [span]);
}

function isTonicDegree(midi: number): boolean {
  return (((midi - TONIC_MIDI[props.tonic]) % 12) + 12) % 12 === 0;
}

function keyDisplayLabel(midi: number): string {
  if (props.keyLabelMode === 'jianpu') {
    return jianpuKeyLabel(midi, props.tonic, props.notation);
  }
  if (props.keyLabelMode === 'hz') {
    const hz = midiHz(midi).toFixed(1);
    return black.has(midi % 12) ? hz : `${hz} Hz`;
  }
  return noteName(midi);
}

function keyTooltip(midi: number): string {
  return t('studio.roll.keyTooltip', {
    note: noteName(midi),
    jianpu: jianpuKeyLabel(midi, props.tonic, props.notation),
    tonic: props.tonic,
    hz: midiHz(midi).toFixed(1),
  });
}

function noteTitle(note: RollNote): string {
  return t('studio.roll.noteTitle', {
    head: note.breath ? t('studio.roll.noteBreath') : (note.char || t('studio.roll.noteInst')),
    tremolo: note.tremolo ? t('studio.roll.noteTremoloSuffix') : '',
    note: noteName(note.midi),
    jianpu: jianpuKeyLabel(note.midi, props.tonic, props.notation),
    hz: midiHz(note.midi).toFixed(1),
    sec: (note.startSmp / SAMPLE_RATE_HZ).toFixed(3),
    selected: noteInRange(note, rollRange.value) ? t('studio.roll.noteSelectedSuffix') : '',
    dbl: !props.locked && note.eventId ? t('studio.roll.noteDblEditSuffix') : '',
  });
}

const referencePath = computed(() => {
  const raw = props.pitchReference;
  if (!raw?.length) return '';
  const origin = props.referenceOrigin ?? 0;
  const { minSmp, maxSmp } = visibleSmpRange.value;
  const sliced = sliceSortedBySampleRange(raw, minSmp + origin, maxSmp + origin, (pt) => pt.t_smp, 2);
  let previous = -Infinity;
  return sliced
    .filter(({ f0_hz }) => isValidF0Hz(f0_hz))
    .map(({ t_smp, f0_hz }) => {
      const cmd = t_smp - previous > 480 ? 'M' : 'L';
      previous = t_smp;
      const midi = midiAtHz(f0_hz);
      return `${cmd}${x(t_smp - origin).toFixed(2)} ${(y(midi) + rowH.value / 2).toFixed(2)}`;
    })
    .join(' ');
});

function buildSmoothSegmentPath(pts: ReadonlyArray<{ px: number; py: number }>): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M${pts[0].px.toFixed(2)} ${pts[0].py.toFixed(2)}`;
  if (pts.length === 2) {
    return `M${pts[0].px.toFixed(2)} ${pts[0].py.toFixed(2)} L${pts[1].px.toFixed(2)} ${pts[1].py.toFixed(2)}`;
  }
  const cmds = [`M${pts[0].px.toFixed(2)} ${pts[0].py.toFixed(2)}`];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1x = p1.px + (p2.px - p0.px) / 6;
    const c1y = p1.py + (p2.py - p0.py) / 6;
    const c2x = p2.px - (p3.px - p1.px) / 6;
    const c2y = p2.py - (p3.py - p1.py) / 6;
    cmds.push(`C${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.px.toFixed(2)} ${p2.py.toFixed(2)}`);
  }
  return cmds.join(' ');
}

const synthF0Path = computed(() => {
  if (!props.showSynthF0 || !props.synthF0Points?.length) return '';
  const { minSmp, maxSmp } = visibleSmpRange.value;
  const sliced = sliceSortedBySampleRange(props.synthF0Points, minSmp, maxSmp, (pt) => pt.t_smp, 3);
  if (!sliced.length) return '';
  const maxGapSmp = 1440;
  const segments: Array<Array<{ px: number; py: number }>> = [];
  let current: Array<{ px: number; py: number }> = [];
  let prevSmp = -Infinity;

  for (const { t_smp, f0_hz } of sliced) {
    if (!isValidF0Hz(f0_hz)) {
      if (current.length) {
        segments.push(current);
        current = [];
      }
      continue;
    }
    if (t_smp - prevSmp > maxGapSmp && current.length) {
      segments.push(current);
      current = [];
    }
    prevSmp = t_smp;
    const midi = midiAtHz(f0_hz);
    current.push({
      px: x(t_smp),
      py: y(midi) + rowH.value / 2,
    });
  }
  if (current.length) segments.push(current);
  return segments.map(buildSmoothSegmentPath).filter(Boolean).join(' ');
});

function currentDrag(note: RollNote) {
  const active = drag.value;
  if (!active) return null;
  if (note.eventId && active.note.eventId) return active.note.eventId === note.eventId ? active : null;
  return active.note.rowId === note.rowId && active.note.noteIndex === note.noteIndex ? active : null;
}

function displayedMidi(note: RollNote) {
  const active = drag.value;
  if (active?.group && noteInRange(note, props.selectedRange)) {
    const { min, max } = rangeLimits.value;
    return note.midi + Math.max(min, Math.min(max, active.semitones));
  }
  return currentDrag(note)?.midi ?? note.midi;
}

function displayedStartSmp(note: RollNote) {
  const active = drag.value;
  if (active?.group && noteInRange(note, props.selectedRange)) {
    return note.startSmp + active.deltaSmp;
  }
  return currentDrag(note)?.eventStart ?? note.startSmp;
}

function displayedEndSmp(note: RollNote) {
  const active = drag.value;
  if (active?.group && noteInRange(note, props.selectedRange)) {
    return note.endSmp + active.deltaSmp;
  }
  const hit = currentDrag(note);
  if (note.eventId && hit) return hit.eventEnd;
  if (hit?.resize === 'end') return note.startSmp + Math.round(hit.beats * samplesPerBeat.value);
  return note.endSmp;
}

function displayedWidthPx(note: RollNote) {
  const hit = currentDrag(note);
  if (hit?.resize === 'end' && !note.eventId) return Math.max(4, hit.beats * props.pxPerBeat);
  return Math.max(4, x(displayedEndSmp(note) - displayedStartSmp(note)));
}

function noteLabelText(note: RollNote) {
  return note.noteIndex > 0 ? '-' : (note.char || (rowH.value >= 20 ? noteName(displayedMidi(note)) : ''));
}

function isNoteTremoloCompact(note: RollNote) {
  return displayedWidthPx(note) < 42;
}

function isNarrowNoteLabel(note: RollNote) {
  const text = noteLabelText(note);
  if (!text) return false;
  const showTremoloTag = Boolean(note.tremolo && rowH.value >= 19 && !isNoteTremoloCompact(note));
  const charUnits = Array.from(text).reduce((sum, ch) => sum + (ch.charCodeAt(0) > 127 ? 1.0 : 0.62), 0);
  const neededPx = charUnits * 11 + (showTremoloTag ? 26 : 10);
  return displayedWidthPx(note) < Math.max(22, neededPx);
}

const liveOverlappingIds = computed<ReadonlySet<string>>(() => {
  const base = props.overlappingNoteIds;
  const active = drag.value;
  if (!active || (!active.group && !active.note.eventId)) return base ?? new Set<string>();
  const vocalLane = Boolean(props.vocalTrack ?? props.vocalRange);
  const moved = props.notes.map((n) => ({
    id: n.eventId ?? `${n.rowId}-${n.noteIndex}`,
    midi: displayedMidi(n),
    startSmp: displayedStartSmp(n),
    endSmp: displayedEndSmp(n),
    lyric: !n.instrumental && Boolean(n.rowId),
  }));
  const lanes = new Map<string, typeof moved>();
  for (const m of moved) {
    const k = vocalLane && m.lyric ? '__vocal__' : `m:${m.midi}`;
    let b = lanes.get(k);
    if (!b) {
      b = [];
      lanes.set(k, b);
    }
    b.push(m);
  }
  const activeHits = new Set<string>();
  for (const b of lanes.values()) {
    if (b.length < 2) continue;
    b.sort((a, c) => a.startSmp - c.startSmp || a.endSmp - c.endSmp);
    let maxEnd = b[0].endSmp;
    let maxItem = b[0];
    for (let i = 1; i < b.length; i++) {
      const cur = b[i];
      if (cur.startSmp < maxEnd) {
        activeHits.add(maxItem.id);
        activeHits.add(cur.id);
      }
      if (cur.endSmp > maxEnd) {
        maxEnd = cur.endSmp;
        maxItem = cur;
      }
    }
  }
  return activeHits;
});

function whiteKeyFaceStyle(midi: number): Record<string, string> {
  const pc = midi % 12;
  // Exact real-piano spacing inside each 12-semitone octave (descending top->bottom):
  // B-A-G-F share 7 semitones (1.75 each); E-D-C share 5 semitones (1.6667 each).
  // Each white key's unobstructed band (clear of adjacent black keys) is its own semitone row [0, 1]:
  // E/B have a black key only below (bias label slightly up to 0.44),
  // C/F have a black key only above (bias label slightly down to 0.56),
  // D/G/A sit symmetrically between black keys above and below (center at 0.50).
  const layout: Record<number, { top: number; height: number; labelCenter: number }> = {
    11: { top: 0, height: 1.75, labelCenter: 0.44 },       // B (black below)
    9: { top: -0.25, height: 1.75, labelCenter: 0.5 },     // A (black above & below)
    7: { top: -0.5, height: 1.75, labelCenter: 0.5 },      // G (black above & below)
    5: { top: -0.75, height: 1.75, labelCenter: 0.56 },    // F (black above)
    4: { top: 0, height: 5 / 3, labelCenter: 0.44 },       // E (black below)
    2: { top: -1 / 3, height: 5 / 3, labelCenter: 0.5 },   // D (black above & below)
    0: { top: -2 / 3, height: 5 / 3, labelCenter: 0.56 },  // C (black above)
  };
  const spec = layout[pc];
  if (!spec) return {};
  const top = midi === maxMidi.value ? 0 : spec.top;
  const rawBottom = spec.top + spec.height;
  const bottom = midi === minMidi.value ? 1 : rawBottom;
  const span = Math.max(0.5, bottom - top);
  const labelTopPct = Math.max(12, Math.min(88, ((spec.labelCenter - top) / span) * 100));
  return {
    top: `${(top * 100).toFixed(3)}%`,
    height: `${(span * 100).toFixed(3)}%`,
    '--white-key-label-top': `${labelTopPct.toFixed(2)}%`,
  };
}

const rollWidth = computed(() => {
  const pageWidth = Math.max(320, width.value - KEY_W);
  const end = x((props.ghostNotes ?? []).reduce((last, n) => Math.max(last, n.endSmp), props.endSmp));
  return end > pageWidth ? end + pageWidth : Math.max(pageWidth, end + props.pxPerBeat * 4);
});
const renderWindowWidth = computed(() => Math.max(1, renderWindowPx.value.right - renderWindowPx.value.left));
const visibleSmpRange = computed(() => {
  const pxPerSmp = Math.max(1e-9, props.pxPerBeat / samplesPerBeat.value);
  return {
    minSmp: Math.max(0, Math.floor(renderWindowPx.value.left / pxPerSmp)),
    maxSmp: Math.ceil(renderWindowPx.value.right / pxPerSmp),
  };
});

function syncScrollWindow(force = false) {
  const element = scroller.value;
  const sl = element?.scrollLeft ?? 0;
  const vw = Math.max(320, (element?.clientWidth ?? width.value) - KEY_W);
  const next = computeHorizontalRenderWindow(sl, vw, rollWidth.value, renderWindowPx.value, force);
  if (next !== renderWindowPx.value) {
    renderWindowPx.value = next;
  }
}

function scheduleScrollSync() {
  if (scrollSyncRaf) return;
  scrollSyncRaf = requestAnimationFrame(() => {
    scrollSyncRaf = 0;
    syncScrollWindow(false);
  });
}

watch([rollWidth, () => props.pxPerBeat, () => props.bpm], () => {
  syncScrollWindow(true);
});

const measureWidth = computed(() => props.pxPerBeat * props.beatsPerMeasure);
const measures = computed(() => Math.max(1, Math.ceil((rollWidth.value - props.leadPixels) / measureWidth.value)));
const expressiveBeats = computed(() => (props.gridBeats ?? []).map((sample, beat) => ({
  x: x(sample), measure: beat % props.beatsPerMeasure === 0,
})));
const eventMeasures = computed(() => {
  if (!props.eventTrack) return [];
  const endBeat = gridBeat((rollWidth.value * samplesPerBeat.value) / props.pxPerBeat, beatMap.value);
  const meters = props.meters?.length ? props.meters : [{ beat: 0, numerator: props.beatsPerMeasure, denominator: 4 }];
  const labels: number[] = [];
  for (const [i, meter] of meters.entries()) {
    const limit = Math.min(endBeat, meters[i + 1]?.beat ?? Infinity);
    const length = (meter.numerator * 4) / meter.denominator;
    if (length <= 0) continue;
    for (let b = meter.beat; b < limit && labels.length < 20000; b += length) {
      labels.push(x(gridSample(b, beatMap.value)));
    }
  }
  return labels;
});
const measureLabels = computed(() => (props.eventTrack
  ? eventMeasures.value
  : props.gridBeats
    ? expressiveBeats.value.filter((beat) => beat.measure).map((beat) => beat.x)
    : Array.from({ length: measures.value }, (_, index) => props.leadPixels + index * measureWidth.value)));

const mergedGridSections = computed(() => coalesceGridSections(beatMap.value));

const visibleMeasureLabels = computed(() => {
  const { left, right } = renderWindowPx.value;
  const out: Array<{ index: number; left: number }> = [];
  const all = measureLabels.value;
  for (let i = 0; i < all.length; i++) {
    const pos = all[i];
    if (pos + 48 < left) continue;
    if (pos > right) break;
    out.push({ index: i, left: pos });
  }
  return out;
});

const visibleEventMeasures = computed(() => {
  const { left, right } = renderWindowPx.value;
  return eventMeasures.value.filter((pos) => pos >= left && pos <= right);
});

const visibleExpressiveBeats = computed(() => {
  const { left, right } = renderWindowPx.value;
  return expressiveBeats.value.filter((beat) => beat.x >= left && beat.x <= right);
});

const visibleBeatSections = computed(() => {
  if (!props.eventTrack) return [];
  const { left: winLeft, right: winRight } = renderWindowPx.value;
  const out: Array<{ key: number; left: number; width: number; bgSize: number; bgPosX: number }> = [];
  const sections = mergedGridSections.value;
  const isEvenMeter = props.beatsPerMeasure % 2 === 0 && props.beatsPerMeasure !== 6;
  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i];
    const secLeft = x(sec.sample);
    const secRight = sec.endSample !== undefined ? x(sec.endSample) : rollWidth.value;
    if (secRight < winLeft || secLeft > winRight) continue;
    const clampedLeft = Math.max(secLeft, winLeft);
    const clampedRight = Math.min(secRight, winRight);
    const widthPx = Math.max(0, clampedRight - clampedLeft);
    if (widthPx <= 0) continue;
    const secBeatPx = x(sec.samplesPerBeat);
    const secGridStep = coarsenGridStep(gridStep.value, secBeatPx);
    const beatStep = secBeatPx < 22 && isEvenMeter ? 2 : 1;
    if (secGridStep > beatStep) continue;
    const stepPx = Math.max(2, x(sec.samplesPerBeat * beatStep));
    const offsetPx = x(gridSectionOffsetBeats(sec.beat, beatStep) * sec.samplesPerBeat);
    out.push({
      key: i,
      left: clampedLeft,
      width: widthPx,
      bgSize: stepPx,
      bgPosX: secLeft - offsetPx - clampedLeft,
    });
  }
  return out;
});

const visibleGridSections = computed(() => {
  if (!props.eventTrack) return [];
  const { left: winLeft, right: winRight } = renderWindowPx.value;
  const out: Array<{ key: number; left: number; width: number; bgSize: number; bgPosX: number }> = [];
  const sections = mergedGridSections.value;
  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i];
    const secLeft = x(sec.sample);
    const secRight = sec.endSample !== undefined ? x(sec.endSample) : rollWidth.value;
    if (secRight < winLeft || secLeft > winRight) continue;
    const clampedLeft = Math.max(secLeft, winLeft);
    const clampedRight = Math.min(secRight, winRight);
    const widthPx = Math.max(0, clampedRight - clampedLeft);
    if (widthPx <= 0) continue;
    const step = coarsenGridStep(gridStep.value, x(sec.samplesPerBeat));
    const stepPx = Math.max(2, x(sec.samplesPerBeat * step));
    const offsetPx = x(gridSectionOffsetBeats(sec.beat, step) * sec.samplesPerBeat);
    out.push({
      key: i,
      left: clampedLeft,
      width: widthPx,
      bgSize: stepPx,
      bgPosX: secLeft - offsetPx - clampedLeft,
    });
  }
  return out;
});

const visibleNotes = computed(() => {
  const { minSmp, maxSmp } = visibleSmpRange.value;
  const activeDrag = drag.value;
  const dragNote = activeDrag?.note;
  const editEventId = noteEdit.value?.eventId;
  return props.notes.filter((note) => (
    (note.endSmp >= minSmp && note.startSmp <= maxSmp)
    || (activeDrag?.group && noteInRange(note, props.selectedRange))
    || (dragNote !== undefined && ((note.eventId && dragNote.eventId === note.eventId) || (note.rowId === dragNote.rowId && note.noteIndex === dragNote.noteIndex)))
    || (editEventId !== undefined && note.eventId === editEventId)
  ));
});

const visibleGhostNotes = computed(() => {
  const ghosts = props.ghostNotes;
  if (!ghosts?.length) return [];
  const { minSmp, maxSmp } = visibleSmpRange.value;
  return ghosts.filter((n) => n.endSmp >= minSmp && n.startSmp <= maxSmp);
});

const visibleRests = computed(() => {
  const { minSmp, maxSmp } = visibleSmpRange.value;
  return props.rests.filter((r) => r.endSmp >= minSmp && r.startSmp <= maxSmp);
});

const visibleLyricTimes = computed(() => {
  const lyrics = props.lyricTimes;
  if (!lyrics?.length) return [];
  const { minSmp, maxSmp } = visibleSmpRange.value;
  return lyrics.filter((word) => word.end >= minSmp && word.start <= maxSmp);
});

const visiblePhones = computed(() => {
  const list = props.phones;
  if (!list?.length) return [];
  const { minSmp, maxSmp } = visibleSmpRange.value;
  const activeDrag = phoneDrag.value;
  const activeEdit = phoneEdit.value;
  return list.filter((phone) => (
    (phone.endSmp >= minSmp && phone.startSmp <= maxSmp)
    || (activeDrag !== undefined && activeDrag.rowId === phone.rowId && (activeDrag.index === phone.index || activeDrag.index === phone.index + 1))
    || (activeEdit !== null && activeEdit.rowId === phone.rowId && activeEdit.index === phone.index)
  ));
});

const visiblePhoneBoundaries = computed(() => (props.locked ? [] : visiblePhones.value.filter((item) => Boolean(item.boundary))));

const floatingNoteLabels = computed(() => {
  const editingId = noteEdit.value?.eventId;
  const candidates = visibleNotes.value
    .filter((note) => (!editingId || note.eventId !== editingId) && isNarrowNoteLabel(note))
    .map((note) => {
      const midi = displayedMidi(note);
      const text = noteLabelText(note);
      const estW = Array.from(text).reduce((sum, ch) => sum + (ch.charCodeAt(0) > 127 ? 10 : 6.5), 0) + 8;
      return {
        key: note.eventId ?? `${note.rowId}-${note.noteIndex}`,
        midi,
        text,
        left: x(displayedStartSmp(note)),
        estW,
        top: midi >= maxMidi.value ? y(midi) + rowH.value + 1 : y(midi) + 1,
        placeBelow: midi >= maxMidi.value,
      };
    })
    .sort((a, b) => a.midi - b.midi || a.left - b.left);
  const lastRightByRow = new Map<number, number>();
  const out: Array<{ key: string; text: string; left: number; top: number; placeBelow: boolean }> = [];
  for (const item of candidates) {
    const prevRight = lastRightByRow.get(item.midi) ?? -Infinity;
    if (item.left < prevRight + 2) continue;
    lastRightByRow.set(item.midi, item.left + item.estW);
    out.push({ key: item.key, text: item.text, left: item.left, top: item.top, placeBelow: item.placeBelow });
  }
  return out;
});

function gridSectionOffsetBeats(beat: number, step: number): number {
  const units = beat / step;
  const nearest = Math.round(units);
  if (Math.abs(units - nearest) < 1e-6) return 0;
  return (units - Math.floor(units)) * step;
}

watch(() => props.playheadSmp, (sample) => {
  const element = scroller.value;
  if (sample === null || !element) return;
  const pageWidth = element.clientWidth - KEY_W;
  if (pageWidth <= 0) return;
  const position = x(sample);
  if (position >= element.scrollLeft + pageWidth || position < element.scrollLeft) {
    element.scrollLeft = Math.max(0, position - pageWidth * 0.15);
    syncScrollWindow(false);
  }
});

function centerPitch(midi?: number) {
  const element = scroller.value;
  if (element) {
    const targetMidi = midi ?? props.notes[0]?.midi ?? TONIC_MIDI[props.tonic] + 7;
    element.scrollTop = Math.max(0, y(targetMidi) - (element.clientHeight - rulerH.value) / 2);
  }
}

onMounted(() => {
  const target = scroller.value;
  if (!target) return;
  const measure = () => {
    width.value = target.clientWidth;
    if (cornerTools.value) cornerHeight.value = cornerTools.value.offsetHeight + 2;
    syncScrollWindow(true);
  };
  measure();
  observer = new ResizeObserver(measure);
  observer.observe(target);
  if (cornerTools.value) observer.observe(cornerTools.value);
  centerPitch();
});
onBeforeUnmount(() => {
  if (scrollSyncRaf) cancelAnimationFrame(scrollSyncRaf);
  observer?.disconnect();
});

function zoomAt(event: WheelEvent) {
  const element = scroller.value;
  if (!element) return;

  if (event.altKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    const rect = element.getBoundingClientRect();
    const scale = rect.height / Math.max(1, element.offsetHeight);
    const inViewY = Math.max(0, (event.clientY - rect.top) / scale - rulerH.value);
    const beforeY = element.scrollTop + inViewY;
    const prevH = rowH.value;
    const delta = event.deltaY < 0 ? 2 : -2;
    const nextH = Math.max(14, Math.min(42, prevH + delta));
    if (nextH !== prevH) {
      emit('update:rowHeight', nextH);
      void nextTick(() => {
        element.scrollTop = Math.max(0, (beforeY * nextH) / prevH - inViewY);
      });
    }
    return;
  }

  if (event.shiftKey && !event.ctrlKey && !event.metaKey && !event.deltaX) {
    event.preventDefault();
    element.scrollLeft += event.deltaY;
    return;
  }

  if (!(event.ctrlKey || event.metaKey)) return;
  event.preventDefault();
  const rect = element.getBoundingClientRect();
  const scale = rect.width / Math.max(1, element.offsetWidth);
  const inView = Math.max(0, (event.clientX - rect.left) / scale - KEY_W);
  const before = element.scrollLeft + inView;
  const factor = Math.exp(-Math.max(-160, Math.min(160, event.deltaY)) * 0.004);
  const previous = props.zoom;
  const next = Math.max(0.3, Math.min(12, previous * factor));
  emit('update:zoom', next);
  void nextTick(() => {
    element.scrollLeft = (before * next) / previous - inView;
    syncScrollWindow(true);
  });
}

function selectNote(event: PointerEvent, note: RollNote) {
  if (event.button !== 0 || event.shiftKey) return;
  if (props.locked) {
    emit('select', note.rowId, note.noteIndex);
    return;
  }
  const button = event.currentTarget as HTMLButtonElement;
  const startBeats = note.writtenBeats ?? (note.endSmp - note.startSmp) / samplesPerBeat.value;
  const group = noteInRange(note, props.selectedRange);
  const targetEl = event.target as HTMLElement;
  const resize: 'none' | 'start' | 'end' = group
    ? 'none'
    : targetEl.classList.contains('note-end')
      ? 'end'
      : targetEl.classList.contains('note-start') && Boolean(note.eventId)
        ? 'start'
        : 'none';
  const minGroupStartSmp = group
    ? props.notes.filter((n) => noteInRange(n, props.selectedRange)).reduce((m, n) => Math.min(m, n.startSmp), note.startSmp)
    : note.startSmp;
  drag.value = {
    note,
    x: event.clientX,
    y: event.clientY,
    midi: note.midi,
    lastPreviewMidi: note.midi,
    beats: startBeats,
    startBeats,
    eventStart: note.startSmp,
    eventEnd: note.endSmp,
    scale: button.getBoundingClientRect().height / Math.max(1, button.offsetHeight),
    pointer: event.pointerId,
    resize,
    group,
    semitones: 0,
    deltaSmp: 0,
    minGroupStartSmp,
  };
  button.setPointerCapture(event.pointerId);
  emit('select', note.rowId, note.noteIndex);
}

function moveNote(event: PointerEvent, allowPreview = true) {
  const active = drag.value;
  if (!active || active.pointer !== event.pointerId) return;

  if (active.group) {
    const dx = (event.clientX - active.x) / active.scale;
    const dy = (active.y - event.clientY) / active.scale;
    const allowV = Math.abs(dy) >= rowH.value * 0.4 && Math.abs(dy) >= Math.abs(dx) * 0.45;
    const allowH = Math.abs(dx) >= 4 && Math.abs(dx) >= Math.abs(dy) * 0.45;
    const delta = allowV ? Math.round(dy / rowH.value) : 0;
    const { min, max } = rangeLimits.value;
    const clamped = Math.max(min, Math.min(max, delta));
    if (clamped !== active.semitones) {
      active.semitones = clamped;
      if (allowPreview) emit('previewPitch', active.note.midi + clamped);
    }
    if (allowH) {
      const rawDeltaSmp = (dx * samplesPerBeat.value) / props.pxPerBeat;
      const freeMove = isFreeSnap.value || event.altKey;
      const snappedStart = freeMove
        ? Math.round(active.note.startSmp + rawDeltaSmp)
        : atIndex(roundSnapIndex(active.note.startSmp + rawDeltaSmp));
      const minDelta = props.originSmp - active.minGroupStartSmp;
      active.deltaSmp = Math.max(minDelta, snappedStart - active.note.startSmp);
    } else {
      active.deltaSmp = 0;
    }
    return;
  }

  if (active.note.eventId) {
    const dx = (event.clientX - active.x) / active.scale;
    const delta = (dx * samplesPerBeat.value) / props.pxPerBeat;
    const n = active.note;
    const freeMove = isFreeSnap.value || event.altKey;
    const minLenStep = pencilStep.value;
    if (Math.abs(dx) >= 3 && active.resize === 'end') {
      if (freeMove) {
        active.eventEnd = Math.max(n.startSmp + MIN_FREE_NOTE_SMP, Math.round(n.endSmp + delta));
      } else {
        const minEnd = gridSample(gridBeat(n.startSmp, beatMap.value) + minLenStep, beatMap.value);
        active.eventEnd = Math.max(minEnd, atIndex(roundSnapIndex(n.endSmp + delta)));
      }
    } else if (Math.abs(dx) >= 3 && active.resize === 'start') {
      if (freeMove) {
        active.eventStart = Math.max(props.originSmp, Math.min(n.endSmp - MIN_FREE_NOTE_SMP, Math.round(n.startSmp + delta)));
      } else {
        const maxStart = gridSample(gridBeat(n.endSmp, beatMap.value) - minLenStep, beatMap.value);
        active.eventStart = Math.max(props.originSmp, Math.min(maxStart, atIndex(roundSnapIndex(n.startSmp + delta))));
      }
    } else if (Math.abs(dx) >= 3) {
      if (freeMove) {
        active.eventStart = Math.max(props.originSmp, Math.round(n.startSmp + delta));
      } else {
        active.eventStart = Math.max(props.originSmp, atIndex(roundSnapIndex(n.startSmp + delta)));
      }
      active.eventEnd = active.eventStart + (n.endSmp - n.startSmp);
    } else {
      active.eventStart = n.startSmp;
      active.eventEnd = n.endSmp;
    }
    if (active.resize === 'none') {
      const [low, high] = n.instrumental ? [0, 127] : [MIN_MIDI, MAX_MIDI];
      const nextMidi = Math.max(low, Math.min(high, n.midi + Math.round((active.y - event.clientY) / (rowH.value * active.scale))));
      if (nextMidi !== active.lastPreviewMidi) {
        active.lastPreviewMidi = nextMidi;
        if (allowPreview) emit('previewPitch', nextMidi);
      }
      active.midi = nextMidi;
    }
    return;
  }

  if (active.resize === 'end') {
    const step = isFreeSnap.value || event.altKey ? 1 / 32 : pencilStep.value;
    const rawBeats = (event.clientX - active.x) / (props.pxPerBeat * active.scale);
    const change = Math.round(rawBeats / step) * step;
    active.beats = change === 0 ? active.startBeats : Math.max(step, active.startBeats + change);
  } else {
    const delta = Math.round((active.y - event.clientY) / (rowH.value * active.scale));
    const [min, max] = active.note.instrumental ? INSTRUMENT_MIDI_RANGE : [MIN_MIDI, MAX_MIDI];
    const nextMidi = Math.max(min, Math.min(max, active.note.midi + delta));
    if (nextMidi !== active.lastPreviewMidi) {
      active.lastPreviewMidi = nextMidi;
      if (allowPreview) emit('previewPitch', nextMidi);
    }
    active.midi = nextMidi;
  }
}

function releaseNote(event: PointerEvent) {
  if (!drag.value || drag.value.pointer !== event.pointerId) return;
  moveNote(event, false);
  const { note, midi, beats, startBeats, group, semitones, deltaSmp, eventStart, eventEnd, x: startX, y: startY } = drag.value;
  const movedLessThanThreshold = Math.hypot(event.clientX - startX, event.clientY - startY) < 3;
  drag.value = null;

  if (group && (deltaSmp || semitones)) {
    if (deltaSmp) emit('moveRange', deltaSmp, semitones);
    else emit('transpose', semitones);
    return;
  }
  if (props.selectedRange && movedLessThanThreshold) {
    emit('clearRange');
  }
  if (note.eventId) {
    if (!props.locked && (midi !== note.midi || eventStart !== note.startSmp || eventEnd !== note.endSmp)) {
      emit('changeEvent', note.eventId, midi, eventStart, eventEnd);
    } else if (!props.locked) {
      emit('voiceControls', note.rowId, note.noteIndex, event.currentTarget as HTMLButtonElement);
    }
    return;
  }
  if (note.midi !== midi) emit('pitch', note.rowId, note.noteIndex, midi);
  else if (beats !== startBeats) emit('duration', note.rowId, note.noteIndex, beats);
  else if (note.instrumental) emit('strike', midi, false);
  else emit('voiceControls', note.rowId, note.noteIndex, event.currentTarget as HTMLButtonElement);
}

function deleteFocusedNote(event: KeyboardEvent, note: RollNote) {
  if (props.selectedRange || props.locked || !note.eventId || event.repeat) return;
  event.preventDefault();
  event.stopPropagation();
  emit('removeEvent', note.eventId);
}

function nudgeNotePitch(note: RollNote, semitones: number) {
  if (props.locked) return;
  if (noteInRange(note, props.selectedRange)) {
    emit('transpose', semitones);
    return;
  }
  const { min, max } = noteTranspositionLimits([note], props.eventTrack);
  if (semitones >= min && semitones <= max) {
    emit('previewPitch', note.midi + semitones);
    emit('pitch', note.rowId, note.noteIndex, note.midi + semitones);
  }
}

function revealTransposedNotes(notes: readonly RollNote[], semitones: number) {
  const element = scroller.value;
  if (!element) return;
  const visWidth = element.clientWidth - KEY_W;
  const visHeight = element.clientHeight - rulerH.value;
  const withinView = notes.filter((note) => x(note.startSmp) < element.scrollLeft + visWidth && x(note.endSmp) > element.scrollLeft);
  const visiblePitch = (midi: number) => y(midi) < element.scrollTop + visHeight && y(midi) + rowH.value > element.scrollTop;
  if (withinView.some((note) => visiblePitch(note.midi + semitones))) return;
  const anchor = withinView.find((note) => visiblePitch(note.midi)) ?? withinView[0] ?? notes[0];
  if (anchor) centerPitch(anchor.midi + semitones);
}

function showRow(rowId: string) {
  const element = scroller.value;
  const note = props.notes.find((item) => item.rowId === rowId);
  if (!element || !note) return;
  const start = x(note.startSmp);
  const end = x(note.endSmp);
  const visible = element.clientWidth - KEY_W;
  if (start < element.scrollLeft + 8 || end > element.scrollLeft + visible - 8) {
    element.scrollLeft = Math.max(0, start - 18);
    syncScrollWindow(true);
  }
  const top = y(note.midi);
  if (top < element.scrollTop || top + rowH.value > element.scrollTop + element.clientHeight - rulerH.value) {
    centerPitch(note.midi);
  }
}

interface ActiveNoteInlineEdit {
  eventId: string;
  rowId: string;
  midi: number;
  startSmp: number;
  endSmp: number;
  text: string;
  original: string;
}

interface ActivePhoneInlineEdit {
  rowId: string;
  index: number;
  startSmp: number;
  endSmp: number;
  ipa: string;
  original: string;
}

const noteEdit = ref<ActiveNoteInlineEdit | null>(null);
const phoneEdit = ref<ActivePhoneInlineEdit | null>(null);
const noteEditInput = ref<HTMLInputElement>();
const phoneEditInput = ref<HTMLInputElement>();
let inlineCommitting = false;

watch(() => props.locked, (locked) => {
  if (locked) {
    noteEdit.value = null;
    phoneEdit.value = null;
  }
});

function beginNoteEdit(note: RollNote) {
  if (props.locked || !note.eventId) return;
  drag.value = null;
  phoneEdit.value = null;
  const initial = note.noteIndex > 0 ? '-' : (note.char || '');
  noteEdit.value = {
    eventId: note.eventId,
    rowId: note.rowId,
    midi: note.midi,
    startSmp: note.startSmp,
    endSmp: note.endSmp,
    text: initial,
    original: initial,
  };
  emit('inlineEditStart');
  void nextTick(() => {
    const el = noteEditInput.value;
    if (el) {
      el.focus();
      el.select();
    }
  });
}

function cancelNoteEdit() {
  inlineCommitting = true;
  noteEdit.value = null;
  void nextTick(() => { inlineCommitting = false; });
}

function commitNoteEdit(move: 'stay' | 'next' | 'prev' = 'stay') {
  if (inlineCommitting || !noteEdit.value) return;
  inlineCommitting = true;
  const current = noteEdit.value;
  noteEdit.value = null;
  const nextText = current.text.trim();
  const ordered = [...props.notes]
    .filter((n) => Boolean(n.eventId))
    .sort((a, b) => a.startSmp - b.startSmp || a.midi - b.midi);
  const curIdx = ordered.findIndex((n) => n.eventId === current.eventId);

  if (nextText !== current.original.trim()) {
    emit('editNoteLyric', current.eventId, nextText, move);
  }
  void nextTick(() => {
    inlineCommitting = false;
    if (move !== 'stay' && curIdx >= 0) {
      const targetIdx = move === 'next' ? curIdx + 1 : curIdx - 1;
      const targetId = ordered[targetIdx]?.eventId;
      if (targetId) {
        const refreshed = props.notes.find((n) => n.eventId === targetId);
        if (refreshed) beginNoteEdit(refreshed);
      }
    }
  });
}

function onNoteEditKeydown(event: KeyboardEvent) {
  event.stopPropagation();
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    commitNoteEdit('stay');
  } else if (event.key === 'Tab') {
    event.preventDefault();
    commitNoteEdit(event.shiftKey ? 'prev' : 'next');
  } else if (event.key === 'Escape') {
    event.preventDefault();
    cancelNoteEdit();
  }
}

function beginPhoneEdit(phone: RollPhone) {
  if (props.locked) return;
  drag.value = null;
  noteEdit.value = null;
  phoneEdit.value = {
    rowId: phone.rowId,
    index: phone.index,
    startSmp: phone.startSmp,
    endSmp: phone.endSmp,
    ipa: phone.ipa,
    original: phone.ipa,
  };
  emit('inlineEditStart');
  void nextTick(() => {
    const el = phoneEditInput.value;
    if (el) {
      el.focus();
      el.select();
    }
  });
}

function cancelPhoneEdit() {
  inlineCommitting = true;
  phoneEdit.value = null;
  void nextTick(() => { inlineCommitting = false; });
}

function commitPhoneEdit(move: 'stay' | 'next' | 'prev' = 'stay') {
  if (inlineCommitting || !phoneEdit.value) return;
  inlineCommitting = true;
  const current = phoneEdit.value;
  phoneEdit.value = null;
  const nextIpa = current.ipa.trim();
  const list = props.phones ?? [];
  const curIdx = list.findIndex((p) => p.rowId === current.rowId && p.index === current.index);
  if (nextIpa !== current.original.trim()) {
    emit('editPhoneIpa', current.rowId, current.index, nextIpa);
  }
  void nextTick(() => {
    inlineCommitting = false;
    if (move !== 'stay' && curIdx >= 0) {
      const targetIdx = move === 'next' ? curIdx + 1 : curIdx - 1;
      const refreshed = (props.phones ?? [])[targetIdx];
      if (refreshed) beginPhoneEdit(refreshed);
    }
  });
}

function onPhoneEditKeydown(event: KeyboardEvent) {
  event.stopPropagation();
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    commitPhoneEdit('stay');
  } else if (event.key === 'Tab') {
    event.preventDefault();
    commitPhoneEdit(event.shiftKey ? 'prev' : 'next');
  } else if (event.key === 'Escape') {
    event.preventDefault();
    cancelPhoneEdit();
  }
}

defineExpose({ showRow, centerPitch, revealTransposedNotes });
</script>

<template>
  <div ref="scroller" class="piano-scroll" :class="{ compact: rowH < 19, 'hz-mode': keyLabelMode === 'hz' }" :aria-label="t('studio.roll.aria')" tabindex="0" @wheel="zoomAt" @scroll.passive="scheduleScrollSync">
    <div
      class="piano-layout"
      :class="{ 'expressive-grid': !!gridBeats || eventTrack, 'note-pencil': pencil }"
      :style="{
        '--key-width': KEY_W + 'px',
        '--key-height': rowH + 'px',
        '--ruler-height': rulerH + 'px',
        '--bar-height': barHeight + 'px',
        '--beat-width': pxPerBeat + 'px',
        '--measure-width': measureWidth + 'px',
        '--first-beat': leadPixels + 'px',
        width: KEY_W + rollWidth + 'px',
      }"
    >
      <div class="piano-corner">
        <div ref="cornerTools" class="corner-tools">
          <div class="corner-caption">{{ t('studio.roll.cornerCaption') }}</div>
          <div class="key-mode-pills seg control-seg xs" role="group" :aria-label="t('studio.roll.keyModeAria')">
            <button
              v-for="mode in keyModes"
              :key="mode.id"
              type="button"
              class="key-mode-pill"
              :class="{ active: keyLabelMode === mode.id }"
              :aria-pressed="keyLabelMode === mode.id"
              :title="mode.title"
              @click="emit('update:keyLabelMode', mode.id)"
            >
              {{ mode.short }}
            </button>
          </div>
        </div>
      </div>

      <div
        class="piano-ruler"
        :aria-label="t('studio.roll.rulerAria', { beats: beatsPerMeasure })"
        :title="t('studio.roll.rulerTitle')"
        @pointerdown="beginRange"
        @pointermove="movePitchGesture"
        @pointerup="releasePitchGesture"
        @pointercancel="cancelPitchGesture"
        @lostpointercapture="cancelPitchGesture"
      >
        <i v-for="(beat, index) in visibleExpressiveBeats" :key="beat.x + ':' + index" class="tempo-beat" :class="{ measure: beat.measure }" :style="{ left: beat.x + 'px' }" />
        <span v-for="m in visibleMeasureLabels" :key="m.index" :style="{ left: m.left + 'px' }">{{ m.index + 1 }}</span>
        <div v-if="lyricTimes?.length" class="sung-tier" :aria-label="t('studio.roll.sungTierAria')" @pointerdown.stop @click.stop>
          <div
            v-for="word in visibleLyricTimes"
            :key="word.id"
            class="phone-span sung-word-span"
            :class="{ 'is-clickable': Boolean(word.rowId), 'has-phonation': Boolean(word.phonationBadge), 'is-missing': Boolean(word.missing) }"
            :style="{ left: x(word.start) + 'px', width: Math.max(1, x(word.end - word.start)) + 'px' }"
            :title="word.missing
              ? t('studio.roll.sungMissingTitle', { text: word.text })
              : (word.rowId ? t('studio.roll.sungClickTitle', { text: word.text }) : t('studio.roll.sungPlainTitle', { text: word.text }))"
            @click.stop="word.rowId && (word.missing ? emit('missingIpa', word.rowId) : emit('phonationControls', word.rowId, $event.currentTarget as HTMLElement))"
          >
            <span class="sung-word-text">{{ word.text }}</span>
            <span v-if="word.phonationBadge" class="phonation-badge" translate="no">{{ word.phonationBadge }}</span>
          </div>
        </div>
        <div v-if="phones?.length" class="phone-tier" :aria-label="t('studio.roll.phoneTierAria')" @pointerdown.stop @click.stop>
          <div
            v-for="phone in visiblePhones"
            :key="phone.rowId + ':' + phone.index"
            class="phone-span ipa editable-phone"
            :class="{ 'is-missing': Boolean(phone.missing), 'is-silent': Boolean(phone.silent) }"
            :style="{
              left: x(displayedPhoneStartSmp(phone)) + 'px',
              width: Math.max(1, x(displayedPhoneEndSmp(phone) - displayedPhoneStartSmp(phone))) + 'px',
            }"
            :title="phone.missing
              ? t('studio.roll.phoneMissingTitle')
              : phone.silent
                ? t('studio.roll.phoneSilentTitle')
                : (locked ? phone.ipa : t('studio.roll.phoneEditTitle', { ipa: phone.ipa }))"
            translate="no"
            @click.stop="phone.missing ? emit('missingIpa', phone.rowId) : emit('phonationControls', phone.rowId, $event.currentTarget as HTMLElement)"
            @dblclick.stop.prevent="phone.missing ? emit('missingIpa', phone.rowId) : (!phone.silent && beginPhoneEdit(phone))"
          >{{ phone.silent ? 'sil' : phone.ipa }}</div>
          <input
            v-if="phoneEdit"
            ref="phoneEditInput"
            v-model="phoneEdit.ipa"
            type="text"
            class="inp ipa roll-inline-phone"
            :aria-label="t('studio.roll.phoneEditAria')"
            placeholder="IPA"
            translate="no"
            :style="{
              left: x(phoneEdit.startSmp) + 'px',
              width: Math.max(58, x(phoneEdit.endSmp - phoneEdit.startSmp)) + 'px',
            }"
            @pointerdown.stop
            @click.stop
            @dblclick.stop
            @keydown="onPhoneEditKeydown"
            @blur="commitPhoneEdit('stay')"
          />
          <button
            v-for="phone in visiblePhoneBoundaries"
            :key="'boundary:' + phone.rowId + ':' + phone.index"
            class="phone-boundary"
            type="button"
            :aria-label="t('studio.roll.phoneBoundaryAria', { ipa: phone.ipa })"
            :style="{ left: x(phoneDrag?.rowId === phone.rowId && phoneDrag.index === phone.index ? phoneDrag.sample : phone.startSmp) + 'px' }"
            @pointerdown.stop="movePhoneBoundary($event, phone)"
            @pointermove="movePhoneBoundary($event, phone)"
            @pointerup.stop="movePhoneBoundary($event, phone, true)"
            @lostpointercapture="phoneDrag = undefined"
            @keydown.left.prevent="nudgePhoneBoundary(phone, -1)"
            @keydown.right.prevent="nudgePhoneBoundary(phone, 1)"
          />
        </div>
      </div>

      <div class="piano-keys">
        <div v-for="midi in keys" :key="midi" class="key-slot" :class="{ 'is-black-slot': black.has(midi % 12) }">
          <span
            v-if="!black.has(midi % 12)"
            class="white-key-face"
            :class="{
              pressed: midi === pressedMidi,
              'is-tonic': keyLabelMode === 'jianpu' && isTonicDegree(midi),
            }"
            :style="whiteKeyFaceStyle(midi)"
            aria-hidden="true"
          />
          <button
            type="button"
            class="piano-key"
            :class="{
              black: black.has(midi % 12),
              pressed: midi === pressedMidi,
              'is-tonic': keyLabelMode === 'jianpu' && isTonicDegree(midi),
            }"
            :style="!black.has(midi % 12) ? whiteKeyFaceStyle(midi) : undefined"
            :title="keyTooltip(midi)"
            :data-midi="midi"
            :aria-label="keyTooltip(midi)"
            @click="emit('strike', midi, true)"
          >
            <span class="piano-key-label">{{ keyDisplayLabel(midi) }}</span>
          </button>
        </div>
      </div>

      <div
        class="piano-grid"
        :class="{
          'pitch-draw': pitchTool === 'draw',
          'pitch-erase': pitchTool === 'erase',
          'range-tool': pitchTool === 'range',
          'lyric-selection-tool': rangeLyrics,
        }"
        :style="{ height: bodyHeight + 'px' }"
        @pointerdown="beginPitchGesture"
        @pointermove="movePitchGesture"
        @pointerup="releasePitchGesture"
        @pointercancel="cancelPitchGesture"
        @lostpointercapture="cancelPitchGesture"
        @dblclick="onGridDoubleClick"
      >
        <template v-if="eventTrack">
          <i
            v-for="sec in visibleGridSections"
            :key="sec.key"
            class="note-grid-lines"
            :style="{
              left: sec.left + 'px',
              width: sec.width + 'px',
              backgroundSize: sec.bgSize + 'px 100%',
              backgroundPositionX: sec.bgPosX + 'px',
            }"
          />
          <i
            v-for="sec in visibleBeatSections"
            :key="'b:' + sec.key"
            class="beat-grid-lines"
            :style="{
              left: sec.left + 'px',
              width: sec.width + 'px',
              backgroundSize: sec.bgSize + 'px 100%',
              backgroundPositionX: sec.bgPosX + 'px',
            }"
          />
        </template>
        <i v-for="left in visibleEventMeasures" :key="'bar:' + left" class="tempo-beat measure" :style="{ left: left + 'px' }" />

        <div
          v-for="n in visibleGhostNotes"
          :key="'ghost:' + (n.overlayTrack ?? '') + ':' + n.rowId + ':' + n.noteIndex"
          class="ghost-note"
          aria-hidden="true"
          :style="{
            '--ghost-color': n.overlayColor,
            left: x(n.startSmp) + 'px',
            top: y(n.midi) + 2 + 'px',
            width: Math.max(2, x(n.endSmp - n.startSmp)) + 'px',
            height: (rowH - 4) + 'px',
          }"
        />
        <i
          v-if="boxBounds"
          class="lyric-box"
          :style="{
            left: x(boxBounds.left) + 'px',
            width: Math.max(2, x(boxBounds.right - boxBounds.left)) + 'px',
            top: y(boxBounds.high) + 'px',
            height: (boxBounds.high - boxBounds.low + 1) * rowH + 'px',
          }"
        />
        <div
          v-for="n in pencilSpans"
          :key="n.startSmp + ':' + n.midi"
          class="roll-note pencil-preview"
          :style="{
            left: x(n.startSmp) + 'px',
            width: Math.max(4, x(n.endSmp - n.startSmp)) + 'px',
            top: y(n.midi) + (rowH < 18 ? 1.5 : 2.5) + 'px',
          }"
        />
        <i v-for="(beat, index) in visibleExpressiveBeats" :key="'beat:' + beat.x + ':' + index" class="tempo-beat" :class="{ measure: beat.measure }" :style="{ left: beat.x + 'px' }" />
        <div
          v-for="midi in keys"
          :key="midi"
          class="key-guide"
          :class="{
            dark: black.has(midi % 12),
            octave: midi % 12 === 0,
            'tonic-guide': keyLabelMode === 'jianpu' && isTonicDegree(midi),
          }"
          :style="{ top: y(midi) + 'px' }"
        />
        <svg
          v-if="referencePath"
          class="pitch-reference"
          :style="{ left: renderWindowPx.left + 'px' }"
          :width="renderWindowWidth"
          :height="bodyHeight"
          :viewBox="`${renderWindowPx.left} 0 ${renderWindowWidth} ${bodyHeight}`"
          role="img"
          :aria-label="t('studio.roll.refF0Aria')"
        >
          <path :d="referencePath" fill="none" stroke="currentColor" stroke-width="1.8" stroke-dasharray="4 3" />
        </svg>
        <div
          v-for="rest in visibleRests"
          :key="rest.startSmp"
          class="piano-rest"
          :style="{ left: x(rest.startSmp) + 'px', width: Math.max(1, x(rest.endSmp - rest.startSmp)) + 'px' }"
          :title="t('studio.roll.restTitle')"
        />
        <button
          v-for="note in visibleNotes"
          :key="note.eventId ?? note.rowId + '-' + note.noteIndex"
          type="button"
          class="roll-note"
          :class="{
            selected: note.rowId === activeRow,
            current: note.rowId === activeRow && note.noteIndex === activeNote,
            'range-selected': noteInRange(note, rollRange),
            'is-overlap': liveOverlappingIds.has(note.eventId ?? (note.rowId + '-' + note.noteIndex)),
            'is-tremolo': note.tremolo,
            'is-breath': note.breath,
            'is-cl': note.clClosure,
          }"
          :data-row="note.rowIndex"
          :data-note="note.noteIndex"
          :data-midi="note.midi"
          :data-arranger-syllable-target="note.instrumental ? undefined : ''"
          :tabindex="pitchTool === 'notes' || (pitchTool === 'range' && noteInRange(note, selectedRange)) ? undefined : -1"
          :aria-description="noteInRange(note, rollRange) ? t('studio.roll.rangeSelectedDesc') : undefined"
          :title="noteTitle(note)"
          :style="{
            left: x(displayedStartSmp(note)) + 'px',
            top: y(displayedMidi(note)) + (rowH < 18 ? 1.5 : 2.5) + 'px',
            width: displayedWidthPx(note) + 'px',
            '--vel-pct': `${Math.max(12, Math.min(100, Math.round(((note.velocity ?? 86) / 127) * 100)))}%`,
          }"
          @pointerdown="selectNote($event, note)"
          @pointermove="moveNote"
          @pointerup="releaseNote"
          @pointercancel="drag = null"
          @lostpointercapture="drag = null"
          @dblclick.stop.prevent="beginNoteEdit(note)"
          @keydown.delete="deleteFocusedNote($event, note)"
          @keydown.backspace="deleteFocusedNote($event, note)"
          @keydown.enter.prevent="emit('select', note.rowId, note.noteIndex); emit('voiceControls', note.rowId, note.noteIndex, $event.currentTarget as HTMLButtonElement)"
          @keydown.up.prevent="nudgeNotePitch(note, 1)"
          @keydown.down.prevent="nudgeNotePitch(note, -1)"
        >
          <span v-if="note.eventId" class="note-start" aria-hidden="true" />
          <span v-if="!isNarrowNoteLabel(note)" class="note-label">{{ noteLabelText(note) }}</span>
          <span v-else class="sr-only">{{ noteLabelText(note) }}</span>
          <span v-if="note.tremolo && !isNoteTremoloCompact(note)" class="note-tremolo-tag" :aria-label="t('studio.roll.tremoloAria')">{{ t('studio.roll.tremoloShort') }}</span>
          <span class="note-vel-bar" aria-hidden="true" />
          <span class="note-end" aria-hidden="true" />
        </button>
        <input
          v-if="noteEdit"
          ref="noteEditInput"
          v-model="noteEdit.text"
          type="text"
          class="inp roll-inline-note"
          :aria-label="t('studio.roll.noteEditAria')"
          :placeholder="t('studio.roll.noteEditPlaceholder')"
          :style="{
            left: x(noteEdit.startSmp) + 'px',
            top: y(noteEdit.midi) + (rowH < 18 ? 1.5 : 2.5) + 'px',
            width: Math.max(72, x(noteEdit.endSmp - noteEdit.startSmp)) + 'px',
          }"
          @pointerdown.stop
          @click.stop
          @dblclick.stop
          @keydown="onNoteEditKeydown"
          @blur="commitNoteEdit('stay')"
        />
        <svg
          v-if="synthF0Path"
          class="synth-f0-overlay"
          :class="synthF0Kind === 'actual' ? 'is-actual' : 'is-preview'"
          :style="{ left: renderWindowPx.left + 'px' }"
          :width="renderWindowWidth"
          :height="bodyHeight"
          :viewBox="`${renderWindowPx.left} 0 ${renderWindowWidth} ${bodyHeight}`"
          role="img"
          :aria-label="synthF0Kind === 'actual' ? t('studio.roll.actualF0Aria') : t('studio.roll.previewF0Aria')"
        >
          <path class="f0-halo" :d="synthF0Path" fill="none" stroke-linecap="round" stroke-linejoin="round" />
          <path class="f0-stroke" :d="synthF0Path" fill="none" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <svg
          v-if="draftPitchPath || gesturePitchPath || eraseRange"
          class="pitch-edit-layer"
          :style="{ left: renderWindowPx.left + 'px' }"
          :width="renderWindowWidth"
          :height="bodyHeight"
          :viewBox="`${renderWindowPx.left} 0 ${renderWindowWidth} ${bodyHeight}`"
          aria-hidden="true"
        >
          <path v-if="draftPitchPath" class="pitch-edit-stroke" :d="draftPitchPath" />
          <path v-if="gesturePitchPath" class="pitch-edit-stroke gesture" :d="gesturePitchPath" />
          <rect v-if="eraseRange" class="pitch-erase-range" :x="x(eraseRange.startSmp)" :width="x(eraseRange.endSmp - eraseRange.startSmp)" :height="bodyHeight" />
        </svg>
        <div v-if="floatingNoteLabels.length" class="floating-note-labels" aria-hidden="true">
          <span
            v-for="item in floatingNoteLabels"
            :key="item.key"
            class="floating-note-label"
            :class="{ 'is-below': item.placeBelow }"
            :style="{ left: item.left + 'px', top: item.top + 'px' }"
          >{{ item.text }}</span>
        </div>
        <div v-if="rollRange" class="roll-selection" :style="{ left: x(rollRange.startSmp) + 'px', width: x(rollRange.endSmp - rollRange.startSmp) + 'px' }" />
        <div v-if="playheadSmp !== null || cursorSmp" class="piano-playhead" :style="{ left: x(playheadSmp ?? cursorSmp ?? 0) + 'px' }" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.piano-scroll {
  position: relative;
  isolation: isolate;
  min-height: 0;
  min-width: 0;
  height: 100%;
  overflow: auto;
  overscroll-behavior: contain;
  border-radius: var(--r-panel);
  background: var(--panel);
}
.piano-layout {
  display: grid;
  --note-block-height: calc(var(--key-height) - 5px);
  grid-template-columns: var(--key-width) 1fr;
  grid-template-rows: var(--ruler-height) auto;
}
.piano-corner,
.piano-ruler {
  position: sticky;
  top: 0;
  color: var(--muted);
  background: color-mix(in srgb, var(--sidebar) 94%, var(--panel));
}
.piano-corner {
  left: 0;
  z-index: calc(var(--z-sticky) + 2);
  display: grid;
  align-items: center;
  border: var(--border-w) solid var(--border);
}
.corner-tools {
  display: grid;
  justify-items: center;
  gap: 3px;
  padding: 4px;
}
.corner-caption {
  color: var(--muted);
  font-size: var(--fs-micro);
  line-height: 1.2;
  white-space: nowrap;
}
.key-mode-pills { width: 100%; }
.key-mode-pills .key-mode-pill { flex: 1 1 0; min-width: 0; padding-inline: 1px; }
.piano-ruler {
  z-index: var(--z-sticky);
  border-block: var(--border-w) solid var(--border);
  cursor: crosshair;
  touch-action: none;
  user-select: none;
}
.piano-ruler > span {
  position: absolute;
  z-index: calc(var(--z-base) + 1);
  top: 0;
  height: calc(var(--bar-height) - 2px);
  display: flex;
  align-items: center;
  margin-left: 7px;
  font-family: var(--font-mono);
  font-size: var(--control-font-size-sm);
  line-height: 1;
}
.expressive-grid .piano-ruler::before,
.expressive-grid .piano-ruler::after,
.expressive-grid .piano-grid::before,
.expressive-grid .piano-grid::after { display: none; }
.tempo-beat {
  position: absolute;
  inset-block: 0;
  border-left: 1px dashed color-mix(in srgb, var(--text) 18%, transparent);
  pointer-events: none;
  z-index: var(--z-base);
}
.tempo-beat.measure {
  border-left-style: solid;
  border-left-color: color-mix(in srgb, var(--text) 28%, var(--panel));
}
.note-pencil .piano-grid { cursor: crosshair; }
.ghost-note {
  position: absolute;
  pointer-events: none;
  z-index: var(--z-base);
  box-sizing: border-box;
  border: 1px dashed var(--ghost-color, var(--muted));
  background: color-mix(in srgb, var(--ghost-color, var(--muted)) 28%, transparent);
  border-radius: var(--r-ctrl);
}
.lyric-selection-tool .ghost-note { border-style: solid; }
.piano-layout.note-pencil .piano-grid,
.lyric-selection-tool { touch-action: none; }
.pencil-preview { pointer-events: none; opacity: 0.65; }
.note-grid-lines {
  position: absolute;
  inset-block: 0;
  pointer-events: none;
  z-index: var(--z-base);
  background-image: linear-gradient(to right, color-mix(in srgb, var(--border) 58%, transparent) 1px, transparent 1px);
}
.beat-grid-lines {
  position: absolute;
  inset-block: 0;
  pointer-events: none;
  z-index: var(--z-base);
  background-image: linear-gradient(to right, color-mix(in srgb, var(--text) 19%, transparent) 1px, transparent 1px);
}
.lyric-selection-tool { cursor: crosshair; }
.lyric-selection-tool .roll-note { pointer-events: none; }
.lyric-box {
  position: absolute;
  z-index: calc(var(--z-base) + 5);
  pointer-events: none;
  border: 1px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 20%, transparent);
}
.sung-tier {
  position: absolute;
  left: 0;
  right: 0;
  top: var(--bar-height);
  height: var(--key-height);
  overflow: hidden;
}
.phone-tier {
  position: absolute;
  inset: auto 0 0;
  height: var(--key-height);
  box-sizing: border-box;
  z-index: calc(var(--z-base) + 2);
  border-top: var(--border-w) solid var(--border);
  background: var(--panel);
  cursor: default;
}
.phone-span {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  height: var(--note-block-height);
  display: flex;
  align-items: center;
  gap: 3px;
  line-height: 1;
  padding: 0 3px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: color-mix(in srgb, var(--accent) 11%, var(--panel));
  color: var(--text);
  font-size: min(0.91rem, calc((var(--note-block-height) - 2px) * 0.74));
  white-space: nowrap;
  overflow: hidden;
}
.sung-word-span.is-clickable,
.editable-phone {
  cursor: pointer;
}
.sung-word-span.is-clickable:hover,
.editable-phone:hover {
  border-color: color-mix(in srgb, var(--violet) 68%, var(--border));
  background: color-mix(in srgb, var(--violet) 15%, var(--panel));
}
.sung-word-span.has-phonation {
  border-color: color-mix(in srgb, var(--violet) 64%, var(--border));
  background: color-mix(in srgb, var(--violet) 16%, var(--panel));
}
.sung-word-span.is-missing,
.phone-span.is-missing {
  border-color: var(--warning);
  border-style: dashed;
  background: color-mix(in srgb, var(--warning) 18%, var(--panel));
  color: var(--warning);
  font-weight: 600;
  cursor: pointer;
}
.sung-word-span.is-missing:hover,
.phone-span.is-missing:hover {
  border-color: var(--warning);
  background: color-mix(in srgb, var(--warning) 28%, var(--panel));
}
.phone-span.is-silent {
  border-style: dashed;
  border-color: var(--border);
  background: color-mix(in srgb, var(--ctrl-bg) 50%, transparent);
  color: var(--muted);
  font-style: italic;
}
.sung-word-text {
  overflow: hidden;
  text-overflow: ellipsis;
}
.phonation-badge {
  flex-shrink: 0;
  padding: 0 3px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--violet) 22%, transparent);
  color: var(--violet);
  font-size: 0.76em;
  font-weight: 600;
}
.phone-boundary {
  position: absolute;
  inset-block: 2px;
  z-index: calc(var(--z-base) + 1);
  width: 9px;
  transform: translateX(-50%);
  padding: 0;
  border: 0;
  background: transparent;
  cursor: ew-resize;
  touch-action: none;
}
.phone-boundary:is(:hover, :focus-visible, :active) {
  background: color-mix(in srgb, var(--accent) 55%, transparent);
}
.piano-keys {
  position: sticky;
  left: 0;
  z-index: calc(var(--z-sticky) + 1);
  box-shadow: 4px 0 10px color-mix(in srgb, var(--shadow-ink) 14%, transparent);
  background: color-mix(in srgb, var(--sidebar) 92%, var(--border));
}
.key-slot {
  position: relative;
  height: var(--key-height);
  background: transparent;
}
.white-key-face {
  position: absolute;
  left: 0;
  right: 0;
  z-index: var(--z-base);
  pointer-events: none;
  border-radius: 0 3px 3px 0;
  background: linear-gradient(180deg, var(--piano-white-base), var(--piano-white-shade));
  box-shadow:
    inset 0 1px 0 color-mix(in srgb, var(--piano-white-base) 92%, transparent),
    inset 0 -1px 0 color-mix(in srgb, var(--shadow-ink) 28%, transparent),
    inset -2px 0 0 color-mix(in srgb, var(--shadow-ink) 14%, transparent);
}
.white-key-face.is-tonic {
  background: color-mix(in srgb, var(--accent) 26%, var(--piano-white-base));
  box-shadow:
    inset 0 1px 0 color-mix(in srgb, var(--piano-white-base) 92%, transparent),
    inset -3px 0 0 var(--accent),
    inset 0 -1px 0 color-mix(in srgb, var(--shadow-ink) 26%, transparent);
}
.white-key-face.pressed,
.key-slot:has(.piano-key:not(.black):hover) .white-key-face,
.key-slot:has(.piano-key:not(.black):active) .white-key-face {
  background: var(--accent);
  box-shadow: var(--ctrl-inset);
}
.piano-key {
  position: absolute;
  left: 0;
  right: 0;
  z-index: calc(var(--z-base) + 1);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  width: 100%;
  height: 100%;
  border: 0;
  border-radius: 0 3px 3px 0;
  padding: 0 7px 0 3px;
  cursor: pointer;
  font-family: var(--font-mono);
  font-size: var(--fs-micro);
  font-variant-numeric: tabular-nums;
  color: var(--piano-white-fg);
  background: transparent;
  white-space: nowrap;
  overflow: hidden;
  transition: color var(--dur-fast) var(--ease-out-expo);
}
.piano-key:not(.black):hover,
.piano-key:not(.black).pressed,
.piano-key:not(.black):active {
  background: transparent;
  box-shadow: none;
  color: var(--on-accent);
}
.piano-key-label {
  pointer-events: none;
  line-height: 1;
}
.piano-key:not(.black) .piano-key-label {
  position: absolute;
  right: 7px;
  top: var(--white-key-label-top, 50%);
  transform: translateY(-50%);
}
.hz-mode .piano-key:not(.black) .piano-key-label {
  right: 5px;
}
.piano-key.is-tonic:not(.black) {
  color: var(--piano-white-fg);
  font-weight: 700;
}
.piano-key.black {
  top: 0;
  right: auto;
  width: 62%;
  height: calc(100% + 1px);
  position: relative;
  z-index: calc(var(--z-base) + 2);
  padding: 0 5px 0 2px;
  border-radius: 0 3px 3px 0;
  background: linear-gradient(175deg, var(--piano-black-top) 0%, var(--piano-black-bot) 100%);
  color: var(--piano-black-fg);
  box-shadow:
    inset 0 1px 0 color-mix(in srgb, var(--piano-black-fg) 18%, transparent),
    inset -1px 0 0 color-mix(in srgb, var(--piano-black-fg) 12%, transparent),
    2px 1px 4px color-mix(in srgb, var(--shadow-ink) 45%, transparent);
  font-size: var(--control-font-size-xs);
}
.piano-key.black.is-tonic {
  color: var(--accent);
  box-shadow:
    inset -2px 0 0 var(--accent),
    2px 1px 4px color-mix(in srgb, var(--shadow-ink) 45%, transparent);
  font-weight: 700;
}
.hz-mode .piano-key {
  font-size: 0.816667rem;
  padding-right: 5px;
}
.hz-mode .piano-key.black {
  font-size: 0.75rem;
  padding-right: 4px;
}
.compact .piano-key {
  font-size: 0.791667rem;
}
.compact.hz-mode .piano-key {
  font-size: 0.72rem;
}
.compact .piano-key.black {
  font-size: 0.733333rem;
}
.piano-key.black:hover,
.piano-key.black.pressed,
.piano-key.black:active {
  background: var(--accent);
  color: var(--on-accent);
  box-shadow: var(--ctrl-inset);
}
.piano-grid {
  position: relative;
  overflow: hidden;
  contain: layout style paint;
  background: var(--panel);
  user-select: none;
}
.piano-grid.pitch-draw,
.piano-grid.pitch-erase { touch-action: none; user-select: none; }
.piano-grid.pitch-draw { cursor: crosshair; }
.piano-grid.pitch-erase { cursor: col-resize; }
.pitch-draw .roll-note,
.pitch-erase .roll-note,
.range-tool .roll-note:not(.range-selected) { pointer-events: none; }
.range-tool { cursor: crosshair; touch-action: none; }
.roll-selection {
  position: absolute;
  inset-block: 0;
  border-inline: 1px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  pointer-events: none;
  z-index: var(--z-base);
}
.piano-ruler::before,
.piano-ruler::after,
.piano-grid::before,
.piano-grid::after {
  content: '';
  position: absolute;
  inset: 0 0 0 var(--first-beat);
  z-index: var(--z-base);
  pointer-events: none;
}
.piano-ruler::before,
.piano-grid::before {
  background-image: repeating-linear-gradient(
    to right,
    color-mix(in srgb, var(--text) 18%, transparent) 0 1px,
    transparent 1px var(--beat-width)
  );
  mask-image: repeating-linear-gradient(to bottom, var(--text) 0 4px, transparent 4px 8px);
}
.piano-ruler::after,
.piano-grid::after {
  background-image: repeating-linear-gradient(
    to right,
    color-mix(in srgb, var(--text) 28%, var(--panel)) 0 1px,
    transparent 1px var(--measure-width)
  );
}
.key-guide {
  position: absolute;
  width: 100%;
  height: var(--key-height);
  border-bottom: 1px solid color-mix(in srgb, var(--border) 72%, transparent);
}
.key-guide.dark {
  background: color-mix(in srgb, var(--shadow-ink) 6%, transparent);
}
html[data-theme="dark"] .key-guide.dark:not(.tonic-guide) {
  background: color-mix(in srgb, var(--shadow-ink) 42%, transparent);
}
.key-guide.octave {
  border-bottom-color: color-mix(in srgb, var(--text) 22%, transparent);
}
.key-guide.tonic-guide {
  background: color-mix(in srgb, var(--accent) 7%, transparent);
}
.pitch-reference {
  position: absolute;
  top: 0;
  z-index: calc(var(--z-base) + 1);
  pointer-events: none;
  color: color-mix(in srgb, var(--violet) 78%, transparent);
}
.piano-rest {
  position: absolute;
  inset-block: 0;
  z-index: var(--z-base);
  background: repeating-linear-gradient(140deg, transparent 0 6px, color-mix(in srgb, var(--text) 8%, transparent) 6px 7px);
}
.roll-note {
  position: absolute;
  z-index: calc(var(--z-base) + 1);
  box-sizing: border-box;
  min-width: 0;
  height: var(--note-block-height);
  padding: 0;
  display: inline-flex;
  align-items: center;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid color-mix(in srgb, var(--note-color, var(--accent)) 68%, var(--text));
  color: var(--text);
  background: color-mix(in srgb, var(--note-color, var(--accent)) 28%, var(--panel));
  box-shadow: inset 0 1px 0 color-mix(in srgb, var(--panel) 32%, transparent);
  font-size: var(--control-font-size);
  white-space: nowrap;
  overflow: hidden;
  cursor: grab;
  touch-action: none;
  user-select: none;
}
.roll-note:active { cursor: grabbing; }
.compact .piano-layout { --note-block-height: calc(var(--key-height) - 3px); }
.compact .roll-note {
  font-size: var(--control-font-size-xs);
}
.roll-note.selected {
  background: color-mix(in srgb, var(--note-color, var(--accent)) 48%, var(--panel));
}
.roll-note.current,
.roll-note:focus-visible {
  outline: 1.5px solid var(--note-color, var(--accent));
  outline-offset: 1px;
}
.roll-note.range-selected {
  border-color: var(--text);
  outline: 1px solid var(--text);
  background: color-mix(in srgb, var(--note-color, var(--accent)) 56%, var(--panel));
}
.roll-note.range-selected .note-start,
.roll-note.range-selected .note-end { display: none; }
.roll-note.is-overlap {
  border-color: var(--danger);
  border-style: solid;
  box-shadow:
    inset 0 0 0 1px var(--danger),
    0 0 0 1px color-mix(in srgb, var(--danger) 42%, transparent);
  background-image: repeating-linear-gradient(
    -45deg,
    transparent 0 5px,
    color-mix(in srgb, var(--danger) 24%, transparent) 5px 8px
  );
}
.floating-note-labels {
  position: absolute;
  inset: 0;
  z-index: calc(var(--z-base) + 3);
  pointer-events: none;
}
.floating-note-label {
  position: absolute;
  padding: 0 3px;
  border-radius: var(--r-seg);
  background: color-mix(in srgb, var(--panel) 92%, transparent);
  border: 1px solid color-mix(in srgb, var(--border) 78%, transparent);
  color: var(--text);
  font-size: var(--control-font-size-xs);
  line-height: 1.15;
  white-space: nowrap;
  pointer-events: none;
  transform: translateY(-100%);
}
.floating-note-label.is-below {
  transform: none;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  border: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.note-label {
  display: block;
  min-width: 0;
  padding: 0 5px;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
}
.compact .note-label {
  padding: 0 2px;
}
.note-vel-bar {
  position: absolute;
  left: 2px;
  bottom: 1px;
  height: 2px;
  width: calc(var(--vel-pct, 68%) - 4px);
  border-radius: 1px;
  background: color-mix(in srgb, var(--note-color, var(--accent)) 85%, var(--text));
  opacity: 0.65;
  pointer-events: none;
}
.note-start,
.note-end {
  position: absolute;
  width: min(6px, 28%);
  cursor: ew-resize;
}
.note-start { inset: 0 auto 0 0; }
.note-end { inset: 0 0 0 auto; }
.roll-note:hover .note-start,
.roll-note:hover .note-end,
.roll-note.current .note-end {
  background: color-mix(in srgb, var(--accent) 44%, transparent);
}
.synth-f0-overlay {
  position: absolute;
  top: 0;
  z-index: calc(var(--z-base) + 2);
  pointer-events: none;
}
.synth-f0-overlay .f0-halo {
  stroke: color-mix(in srgb, var(--panel) 78%, transparent);
  stroke-width: 4.2px;
}
.synth-f0-overlay.is-actual .f0-stroke {
  stroke: var(--teal);
  stroke-width: 2.2px;
}
.synth-f0-overlay.is-preview .f0-stroke {
  stroke: var(--warning);
  stroke-width: 1.9px;
  stroke-dasharray: 6 3;
}
.pitch-edit-layer {
  position: absolute;
  top: 0;
  z-index: calc(var(--z-base) + 2);
  pointer-events: none;
}
.pitch-edit-stroke {
  fill: none;
  stroke: var(--accent);
  stroke-width: 2px;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.pitch-edit-stroke.gesture { stroke-width: 3px; }
.pitch-erase-range { fill: color-mix(in srgb, var(--danger) 18%, transparent); }
.roll-note.is-breath {
  border-style: dashed;
  border-color: color-mix(in srgb, var(--teal) 72%, var(--border));
  background: color-mix(in srgb, var(--teal) 18%, var(--panel));
  color: var(--teal);
}
.roll-note.is-cl {
  border-style: dotted;
  border-color: color-mix(in srgb, var(--warning) 72%, var(--border));
  background: color-mix(in srgb, var(--warning) 18%, var(--panel));
}
.roll-note.is-tremolo {
  background-image: repeating-linear-gradient(
    -55deg,
    transparent 0 5px,
    color-mix(in srgb, var(--note-color, var(--accent)) 22%, transparent) 5px 8px
  );
}
.note-tremolo-tag {
  flex: none;
  margin-left: auto;
  margin-right: 4px;
  padding: 0 3px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--note-color, var(--accent)) 26%, var(--panel));
  border: 1px solid color-mix(in srgb, var(--note-color, var(--accent)) 56%, var(--border));
  color: var(--text);
  font-size: var(--fs-micro);
  font-weight: 600;
  line-height: 1.25;
  pointer-events: none;
}
.compact .note-tremolo-tag {
  display: none;
}
.phone-span.editable-phone {
  cursor: text;
}
.phone-span.editable-phone:hover {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 20%, var(--panel));
}
.roll-inline-note,
.roll-inline-phone {
  position: absolute;
  box-sizing: border-box;
  height: var(--note-block-height);
  min-height: 0;
  padding: 0 5px;
  border-radius: var(--r-ctrl);
  border: 1.5px solid var(--accent);
  background: var(--panel);
  color: var(--text);
  box-shadow: var(--ctrl-shadow);
  font-size: var(--control-font-size);
  line-height: 1;
}
.roll-inline-note {
  z-index: calc(var(--z-base) + 6);
}
.roll-inline-phone {
  top: 50%;
  transform: translateY(-50%);
  z-index: calc(var(--z-base) + 6);
}
.piano-playhead {
  pointer-events: none;
  position: absolute;
  inset-block: 0;
  z-index: calc(var(--z-base) + 3);
  width: 2px;
  background: var(--danger);
}
</style>
