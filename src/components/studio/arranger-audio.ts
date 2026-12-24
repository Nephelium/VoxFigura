import { MAX_SEQUENCE_SECONDS, SAMPLE_RATE_HZ, msToSamples, type Clip } from '@vocalcut/core';
import {
  createStreamPlaybackChain,
  defaultTractParams,
  tractRecordToArray19,
  type SynthesizeRangeOptions,
  type WorkbenchStore,
} from '@/stores/workbench';
import { applyPeakAudioGain, synthesisGainMode, voiceRenderMode } from '@/data/voice-renderer';
import { buildClipTimbreAnchor, timbreAnchorCacheKey } from '@/data/timbre-anchor';
import { localModelsRevision } from '@/data/local-models';
import { appendBlendedWindowTractFrames, type AnnotationTractFrame } from '@/components/research/annotation-edit';
import type { ArrangerTimeRange } from './arranger-edit';
import type { Instrument, InstrumentCue } from './instrument-voices';
import { t } from '@/i18n';

const frameSmp = SAMPLE_RATE_HZ / 50;
const overlapSmp = msToSamples(80);
const maxSmp = MAX_SEQUENCE_SECONDS * SAMPLE_RATE_HZ;

export function cropVoicePreview(source: AudioBuffer, startSmp: number, endSmp: number): AudioBuffer | undefined {
  const scale = source.sampleRate / SAMPLE_RATE_HZ;
  const start = Math.max(0, Math.round(startSmp * scale));
  const end = Math.min(source.length, Math.round(endSmp * scale));
  if (end <= start) return;
  const preview = new AudioBuffer({ numberOfChannels: source.numberOfChannels, sampleRate: source.sampleRate, length: end - start });
  for (let channel = 0; channel < source.numberOfChannels; channel++) {
    preview.copyToChannel(source.getChannelData(channel).subarray(start, end), channel);
  }
  return preview;
}

export function fadeVoicePreview(audio: AudioBuffer) {
  const length = Math.min(Math.round(audio.sampleRate * .008), Math.floor(audio.length / 2));
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const samples = audio.getChannelData(channel);
    for (let index = 0; index < length; index++) {
      const gain = index / length;
      samples[index] *= gain;
      samples[samples.length - 1 - index] *= gain;
    }
  }
}

export interface InstrumentRegion extends ArrangerTimeRange { instrument: Instrument }

export function arrangementInstrumentRegions(
  notes: readonly (ArrangerTimeRange & { instrumental?: boolean })[],
  instrument: Instrument | undefined,
  overrides?: InstrumentRegion[],
): InstrumentRegion[] | undefined {
  if (!instrument) return overrides;
  const sorted = [...notes].sort((a, b) => a.startSmp - b.startSmp || a.endSmp - b.endSmp);
  const regions: InstrumentRegion[] = [];
  for (const note of sorted) {
    if (!note.instrumental) continue;
    const last = regions.at(-1);
    const vocalBetween = last
      ? sorted.some((n) => !n.instrumental && n.endSmp > last.endSmp && n.startSmp < note.startSmp)
      : true;
    if (last && !vocalBetween) {
      last.endSmp = Math.max(last.endSmp, note.endSmp);
    } else {
      regions.push({ startSmp: note.startSmp, endSmp: note.endSmp, instrument });
    }
  }
  return regions.concat(overrides ?? []);
}

export function arrangementInstrumentPieces(
  note: ArrangerTimeRange & { instrumental?: boolean },
  range: ArrangerTimeRange, instrument: Instrument, regions: readonly InstrumentRegion[], followVocalNotes: boolean,
): InstrumentRegion[] {
  const start = Math.max(range.startSmp, note.startSmp);
  const end = Math.min(range.endSmp, note.endSmp);
  if (end <= start) return [];
  const overlaps = regions.filter(region => region.startSmp < end && region.endSmp > start).reverse();
  const boundaries = [...new Set([start, end, ...overlaps.flatMap(region =>
    [region.startSmp, region.endSmp].filter(sample => sample > start && sample < end)
  )])].sort((a, b) => a - b);
  const pieces: InstrumentRegion[] = [];
  for (let index = 0; index < boundaries.length - 1; index++) {
    const startSmp = boundaries[index], endSmp = boundaries[index + 1];
    const timbre = overlaps.find(region => startSmp >= region.startSmp && startSmp < region.endSmp)?.instrument
      ?? (note.instrumental || followVocalNotes ? instrument : undefined);
    if (!timbre) continue;
    const last = pieces.at(-1);
    if (last?.instrument === timbre && last.endSmp === startSmp) last.endSmp = endSmp;
    else pieces.push({ startSmp, endSmp, instrument: timbre });
  }
  return pieces;
}

export function arrangementInstrumentCues(
  notes: readonly (ArrangerTimeRange & { hz: number; dynamic: number; noteIndex: number; velocity?:number; instrumental?: boolean; tremolo?: boolean })[],
  range: ArrangerTimeRange, instrument: Instrument, regions: readonly InstrumentRegion[] = [], followVocalNotes = true,
): InstrumentCue[] {
  let prevHz = -1;
  let prevEndSmp = -1;
  return notes.flatMap((note, idx) => {
    const noteStart = Math.max(range.startSmp, note.startSmp);
    const noteEnd = Math.min(range.endSmp, note.endSmp);
    if (noteEnd <= noteStart) return [];
    const pieces = arrangementInstrumentPieces(note, range, instrument, regions, followVocalNotes);
    const durSec = (noteEnd - noteStart) / SAMPLE_RATE_HZ;
    const clampedDyn = Math.max(-3, Math.min(3, note.dynamic));
    // Expressive melodic contour: higher register & longer structural notes breathe slightly fuller;
    // grace notes (< 0.14s) stay nimble and light.
    const registerLift = Math.max(-0.04, Math.min(0.06, Math.log2(Math.max(80, note.hz) / 261.63) * 0.025));
    const graceTrim = durSec < 0.13 ? -0.05 : durSec > 0.65 ? 0.03 : 0;
    const metricPulse = idx % 4 === 0 ? 0.025 : idx % 2 === 0 ? 0.008 : -0.012;
    const velocity = note.velocity === undefined ? Math.max(0.18, Math.min(0.96, 0.58 + clampedDyn * 0.115 + registerLift + graceTrim + metricPulse)) : note.velocity / 127;
    const volume = Math.max(0.32, Math.min(1.18, 0.84 + clampedDyn * 0.095 + registerLift * 0.6));

    const contiguous = prevEndSmp === noteStart;
    const repeatedPitch = contiguous && Math.abs(note.hz - prevHz) < 0.15;
    // Repeated same-pitch notes must re-articulate (tongue / bow change) rather than fusing into one flat tone
    const baseLegato = !repeatedPitch && (note.instrumental ? contiguous && durSec <= 0.42 : note.noteIndex > 0);
    prevHz = note.hz;
    prevEndSmp = noteEnd;

    return pieces.map((piece, pieceIdx) => ({
      hz: note.hz,
      at: (piece.startSmp - range.startSmp) / SAMPLE_RATE_HZ,
      duration: (piece.endSmp - piece.startSmp) / SAMPLE_RATE_HZ,
      volume,
      velocity,
      legato: pieceIdx > 0 ? true : baseLegato,
      ...(note.tremolo ? { tremolo: true } : {}),
      instrument: piece.instrument,
    }));
  });
}

export interface ArrangementAudioWindow {
  startSmp: number;
  endSmp: number;
  coreStartSmp: number;
  coreEndSmp: number;
}

export interface ArrangementWindowOptions {
  /** Optional shorter opening window (seconds) so progressive playback starts much faster on long songs. */
  firstWindowSeconds?: number;
  /** Optional maximum window duration (seconds, clamped to MAX_SEQUENCE_SECONDS). */
  maxWindowSeconds?: number;
}

export interface ArrangementStreamWindow {
  audio: AudioBuffer;
  startSmp: number;
  endSmp: number;
  coreStartSmp: number;
  coreEndSmp: number;
  windowIndex: number;
  totalWindows: number;
  fromCache: boolean;
}

export interface ArrangementStreamChunk {
  audio: AudioBuffer;
  startSmp: number;
  endSmp: number;
  /** Left-edge overlap (samples @ 48 kHz) against the previous emitted chunk for seamless crossfading. */
  overlapInSmp: number;
  windowIndex: number;
  totalWindows: number;
  chunkIndex: number;
  fromCache: boolean;
}

export interface ArrangementSynthProgress {
  completedWindows: number;
  totalWindows: number;
  windowIndex: number;
  fromCache: boolean;
}

export interface SynthesizeArrangementCallbacks {
  firstWindowSeconds?: number;
  maxWindowSeconds?: number;
  /** Optional concurrency limiter wrapping each uncached window's engine synthesis call. */
  scheduleWindow?: <T>(task: () => Promise<T>) => Promise<T>;
  /** Called immediately as each crossfade-shaped window becomes ready (cache hit or fresh synthesis). */
  onWindowReady?: (window: ArrangementStreamWindow) => void | Promise<void>;
  /** Called immediately as each sub-window audio chunk arrives (for real-time multi-track streaming). */
  onChunkReady?: (chunk: ArrangementStreamChunk) => void | Promise<void>;
  /** Called before the first window and after each window completes for progress bar reporting. */
  onProgress?: (progress: ArrangementSynthProgress) => void;
}

interface CachedWindowEntry {
  audio: AudioBuffer;
  frames?: AnnotationTractFrame[];
  m27RowsPa?: number[][];
  sampleCount: number;
}

const MAX_CACHED_WINDOW_ENTRIES = 96;
const MAX_CACHED_WINDOW_SAMPLES = 480 * SAMPLE_RATE_HZ; // ~92 MiB mono 48 kHz upper bound
const windowRenderCache = new Map<string, CachedWindowEntry>();
let cachedWindowSamplesTotal = 0;

function fnv1aHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function clearArrangementWindowCache() {
  windowRenderCache.clear();
  cachedWindowSamplesTotal = 0;
}

function getCachedWindow(key: string): CachedWindowEntry | undefined {
  const hit = windowRenderCache.get(key);
  if (!hit) return undefined;
  // Refresh LRU recency
  windowRenderCache.delete(key);
  windowRenderCache.set(key, hit);
  return hit;
}

function putCachedWindow(key: string, entry: CachedWindowEntry) {
  const existing = windowRenderCache.get(key);
  if (existing) {
    cachedWindowSamplesTotal -= existing.sampleCount;
    windowRenderCache.delete(key);
  }
  windowRenderCache.set(key, entry);
  cachedWindowSamplesTotal += entry.sampleCount;
  while (
    windowRenderCache.size > MAX_CACHED_WINDOW_ENTRIES
    || (windowRenderCache.size > 1 && cachedWindowSamplesTotal > MAX_CACHED_WINDOW_SAMPLES)
  ) {
    const oldestKey = windowRenderCache.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = windowRenderCache.get(oldestKey);
    windowRenderCache.delete(oldestKey);
    if (evicted) cachedWindowSamplesTotal -= evicted.sampleCount;
  }
}

/**
 * Deterministic cache key scoped strictly to the syllables and controls overlapping one window.
 * Editing a note in window K only invalidates window K while keeping all other windows hot in cache.
 */
export function computeArrangementWindowKey(
  clip: Clip,
  window: Pick<ArrangementAudioWindow, 'startSmp' | 'endSmp'>,
  meta: {
    mode: string;
    audioGain: string;
    speaker?: string;
    speakerProfile?: string;
    ipaPoseSource?: string;
    speakerWavBase64?: string | null;
    f0RefHz?: number;
    returnControlTrack?: boolean;
    localModelsRevision?: number;
    timbreAnchorKey?: string;
  },
): string {
  const pad = SAMPLE_RATE_HZ;
  const lo = window.startSmp - pad;
  const hi = window.endSmp + pad;
  const syls: unknown[] = [];
  for (const id of clip.syllable_order) {
    const syl = clip.syllables[id];
    if (!syl || syl.end_smp < lo || syl.start_smp > hi) continue;
    syls.push([
      syl.start_smp,
      syl.end_smp,
      syl.text,
      syl.tone_levels ?? '',
      syl.checked ?? false,
      syl.coda_release ?? '',
      syl.targets,
      syl.overrides,
      syl.segments.map((seg) => [
        seg.ipa,
        seg.start_smp,
        seg.end_smp,
        seg.role,
        seg.voiced,
        seg.params,
        seg.lip_width,
        seg.larynx_height_cm,
        seg.manual_root,
        seg.tongue_shape,
        seg.lip_shape,
        seg.stop_timing,
        seg.stress,
      ]),
    ]);
  }
  const controls = clip.annotation_controls;
  const pins = (controls?.f0_pins ?? []).filter((p) => p.end_smp >= lo && p.start_smp <= hi);
  const anchors = Object.values(controls?.phonation_anchors ?? {})
    .filter((a) => a.t_smp >= lo && a.t_smp <= hi)
    .sort((a, b) => a.t_smp - b.t_smp);
  const spkHash = meta.speakerWavBase64
    ? `${meta.speakerWavBase64.length}:${fnv1aHash(meta.speakerWavBase64.slice(0, 2048))}:${fnv1aHash(meta.speakerWavBase64.slice(-2048))}`
    : '';
  const payload = JSON.stringify({
    s: window.startSmp,
    e: window.endSmp,
    m: meta.mode,
    g: meta.audioGain,
    spk: meta.speaker ?? '',
    prof: meta.speakerProfile ?? '',
    pose: meta.ipaPoseSource ?? '',
    wav: spkHash,
    ref: meta.f0RefHz ?? 0,
    ctrl: Boolean(meta.returnControlTrack),
    mrev: meta.localModelsRevision ?? 0,
    ...(meta.timbreAnchorKey ? { anc: meta.timbreAnchorKey } : {}),
    vib: controls?.vibrato,
    pert: controls?.perturbation,
    syls,
    pins,
    anchors,
  });
  return `${window.startSmp}:${window.endSmp}:${payload.length}:${fnv1aHash(payload)}`;
}

/** True if any non-rest vocal segment overlaps `[window.startSmp - 150ms, window.endSmp + 150ms]`. */
export function windowHasVoiceContent(
  clip: Clip,
  window: Pick<ArrangementAudioWindow, 'startSmp' | 'endSmp'>,
): boolean {
  const pad = msToSamples(150);
  const lo = window.startSmp - pad;
  const hi = window.endSmp + pad;
  for (const id of clip.syllable_order) {
    const syl = clip.syllables[id];
    if (!syl || syl.end_smp < lo || syl.start_smp > hi) continue;
    if (syl.segments.some((seg) => seg.role !== 'rest' && seg.end_smp > lo && seg.start_smp < hi)) {
      return true;
    }
  }
  return false;
}

/**
 * In-place raised-cosine edge tapers across adjacent window overlaps.
 * Because `0.5 + 0.5*cos(u)` and `0.5 - 0.5*cos(u)` sum to 1.0 everywhere, two overlapping
 * buffers scheduled on Web Audio reconstruct the offline crossfade with zero seam or gain dip.
 */
export function applyRaisedCosineTaper(
  samples: Float32Array,
  fadeInSmp: number,
  fadeOutSmp: number,
): void {
  const len = samples.length;
  const inLen = Math.max(0, Math.min(len, fadeInSmp));
  const outLen = Math.max(0, Math.min(len, fadeOutSmp));
  for (let i = 0; i < inLen; i++) {
    samples[i] *= 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / inLen);
  }
  const outStart = len - outLen;
  for (let i = 0; i < outLen; i++) {
    samples[outStart + i] *= 0.5 + 0.5 * Math.cos((Math.PI * (i + 0.5)) / outLen);
  }
}

/**
 * Copy a window AudioBuffer with raised-cosine edge tapers across adjacent window overlaps.
 */
export function shapeStreamWindowBuffer(
  source: AudioBuffer,
  fadeInSmp: number,
  fadeOutSmp: number,
): AudioBuffer {
  const shaped = new AudioBuffer({
    numberOfChannels: source.numberOfChannels,
    sampleRate: source.sampleRate,
    length: source.length,
  });
  for (let ch = 0; ch < source.numberOfChannels; ch++) {
    const dst = shaped.getChannelData(ch);
    dst.set(source.getChannelData(ch));
    applyRaisedCosineTaper(dst, fadeInSmp, fadeOutSmp);
  }
  return shaped;
}

export function arrangementAudioWindows(
  clip: Clip,
  fromSmp = clip.start_smp,
  toSmp = clip.end_smp,
  options?: ArrangementWindowOptions,
): ArrangementAudioWindow[] {
  const safeFrom = Math.max(clip.start_smp, fromSmp);
  const safeTo = Math.min(clip.end_smp, toSmp);
  if (safeTo <= safeFrom) return [];

  const maxWinSmp = Math.min(
    maxSmp,
    Math.max(4 * SAMPLE_RATE_HZ, Math.round((options?.maxWindowSeconds ?? MAX_SEQUENCE_SECONDS) * SAMPLE_RATE_HZ)),
  );
  const firstWinSmp = options?.firstWindowSeconds
    ? Math.min(maxWinSmp, Math.max(Math.round(2.5 * SAMPLE_RATE_HZ), Math.round(options.firstWindowSeconds * SAMPLE_RATE_HZ)))
    : maxWinSmp;

  const windows: ArrangementAudioWindow[] = [];
  const syllables = clip.syllable_order.map(id => clip.syllables[id]);
  let coreStartSmp = safeFrom;
  while (coreStartSmp < safeTo) {
    const isFirst = windows.length === 0;
    const budgetSmp = isFirst ? firstWinSmp : maxWinSmp;
    const startSmp = coreStartSmp === safeFrom ? coreStartSmp : Math.max(clip.start_smp, coreStartSmp - overlapSmp);
    const lastWindow = safeTo - startSmp <= budgetSmp;
    const latest = startSmp + budgetSmp - overlapSmp;
    let boundary = latest;
    if (!lastWindow) {
      const lookback = Math.min(8 * SAMPLE_RATE_HZ, Math.max(2 * SAMPLE_RATE_HZ, Math.floor(budgetSmp * 0.4)));
      const earliest = Math.max(coreStartSmp + 2 * SAMPLE_RATE_HZ, latest - lookback);
      // Prefer silence near the request limit so independent engine requests don't split a phoneme.
      for (let i = syllables.length - 2; i >= 0; i--) {
        if (syllables[i].end_smp > latest) continue;
        if (syllables[i + 1].start_smp < earliest) break;
        const left = Math.max(earliest, syllables[i].end_smp + overlapSmp);
        const right = Math.min(latest, syllables[i + 1].start_smp - overlapSmp);
        if (right - left >= frameSmp) {
          boundary = right;
          break;
        }
      }
    }
    const coreEndSmp = lastWindow ? safeTo : Math.floor(boundary / frameSmp) * frameSmp;
    const endSmp = lastWindow ? safeTo : Math.min(safeTo, coreEndSmp + overlapSmp);
    windows.push({ startSmp, endSmp, coreStartSmp, coreEndSmp });
    coreStartSmp = coreEndSmp;
  }
  return windows;
}

function buildArrangementWindowMeta(
  store: WorkbenchStore,
  clip: Clip,
  windows: readonly ArrangementAudioWindow[],
  options: SynthesizeRangeOptions,
) {
  const voiceInfo = clip.voice_id ? store.project.value.voices[clip.voice_id] : undefined;
  const effectiveMode = options.mode ?? voiceRenderMode.value;
  const effectiveGain = options.audioGain ?? synthesisGainMode.value;
  const needsSongAnchor = effectiveMode === 'neural'
    && (clip.end_smp - clip.start_smp > 10 * SAMPLE_RATE_HZ || windows.length > 1);
  const timbreAnchor = needsSongAnchor
    ? (options.timbreAnchor ?? buildClipTimbreAnchor(clip, voiceInfo?.f0_ref_hz, options.referenceTrack))
    : options.timbreAnchor;
  const timbreAnchorKey = timbreAnchorCacheKey(timbreAnchor);
  const windowGain = 'original' as const;
  const keyMeta = {
    mode: effectiveMode,
    audioGain: windowGain,
    speaker: options.speaker ?? voiceInfo?.speaker,
    speakerProfile: options.speakerProfile,
    ipaPoseSource: options.ipaPoseSource,
    speakerWavBase64: options.speakerWavBase64,
    f0RefHz: voiceInfo?.f0_ref_hz,
    returnControlTrack: options.returnControlTrack,
    localModelsRevision: localModelsRevision.value,
    timbreAnchorKey,
  };
  return { effectiveMode, effectiveGain, timbreAnchor, windowGain, keyMeta };
}

/** Count how many non-silent windows in `[startSmp, endSmp)` are missing from the per-window render cache. */
export function countUncachedArrangementWindows(
  store: WorkbenchStore,
  clip: Clip,
  options: SynthesizeRangeOptions,
  windowOptions?: ArrangementWindowOptions,
): { totalWindows: number; uncachedWindows: number } {
  const fromSmp = Math.max(clip.start_smp, options.startSmp ?? clip.start_smp);
  const toSmp = Math.min(clip.end_smp, options.endSmp ?? clip.end_smp);
  const windows = arrangementAudioWindows(clip, fromSmp, toSmp, windowOptions);
  if (!windows.length) return { totalWindows: 0, uncachedWindows: 0 };
  if (options.referenceTrack) {
    return { totalWindows: windows.length, uncachedWindows: windows.length };
  }
  const { keyMeta } = buildArrangementWindowMeta(store, clip, windows, options);
  let uncachedWindows = 0;
  for (const w of windows) {
    if (!windowHasVoiceContent(clip, w)) continue;
    const key = computeArrangementWindowKey(clip, w, keyMeta);
    if (!windowRenderCache.has(key)) uncachedWindows++;
  }
  return { totalWindows: windows.length, uncachedWindows };
}

export async function synthesizeArrangement(
  store: WorkbenchStore,
  clip: Clip,
  options: SynthesizeRangeOptions,
  isCurrent: () => boolean,
  callbacks?: SynthesizeArrangementCallbacks,
): Promise<{ audio: AudioBuffer; frames?: AnnotationTractFrame[]; m27RowsPa?: number[][] } | undefined> {
  const fromSmp = Math.max(clip.start_smp, options.startSmp ?? clip.start_smp);
  const toSmp = Math.min(clip.end_smp, options.endSmp ?? clip.end_smp);
  const windows = arrangementAudioWindows(clip, fromSmp, toSmp, {
    firstWindowSeconds: callbacks?.firstWindowSeconds,
    maxWindowSeconds: callbacks?.maxWindowSeconds,
  });
  if (!windows.length) return;

  const canCacheWindows = !options.referenceTrack;
  // Always render and cache individual windows at `'original'` gain so adjacent windows and
  // live streamed chunks share one uniform amplitude scale (no per-window loudness jump or
  // soft-limiter distortion), then apply peak normalization once across the full stitched song.
  const { effectiveGain, timbreAnchor, windowGain, keyMeta } = buildArrangementWindowMeta(
    store,
    clip,
    windows,
    options,
  );
  const keys = canCacheWindows
    ? windows.map((w) => computeArrangementWindowKey(clip, w, keyMeta))
    : windows.map(() => '');
  const uncachedCount = canCacheWindows
    ? keys.filter((k) => !windowRenderCache.has(k)).length
    : windows.length;

  const duration = toSmp - fromSmp;
  const frames: AnnotationTractFrame[] = [];
  const rows: number[][] = [];
  let combined: AudioBuffer | undefined;
  let combinedAliasesCache = false;
  let previousEndSmp = fromSmp;
  // Use direct sub-chunk streaming on cold/mostly-uncached single-track runs, while reusing
  // per-window cache when almost all windows are already warm (e.g. after editing 1-2 notes).
  const hasCustomCallback = Boolean(callbacks?.onWindowReady || callbacks?.onChunkReady);
  const useDirectStream = Boolean(options.streamPlay && uncachedCount > 2 && !hasCustomCallback);
  const streamChain = useDirectStream
    ? createStreamPlaybackChain(duration, windows.length === 1)
    : undefined;

  callbacks?.onProgress?.({
    completedWindows: 0,
    totalWindows: windows.length,
    windowIndex: 0,
    fromCache: false,
  });

  const roundFrame = (frame: AnnotationTractFrame, uVal: number): AnnotationTractFrame => {
    const out: AnnotationTractFrame = {
      u: Math.round(uVal * 1e6) / 1e6,
      params: frame.params.map((v) => Math.round(v * 1e4) / 1e4),
    };
    if (typeof frame.larynx_height === 'number' && Number.isFinite(frame.larynx_height)) {
      out.larynx_height = Math.round(frame.larynx_height * 1e4) / 1e4;
    }
    if (typeof frame.manual_root === 'boolean') {
      out.manual_root = frame.manual_root;
    }
    return out;
  };
  let previousWasSilentSkip = false;

  for (let wi = 0; wi < windows.length; wi++) {
    const window = windows[wi];
    if (!isCurrent()) {
      if (streamChain?.started) store.stopStreamPlayback(streamChain);
      return;
    }

    const cacheKey = keys[wi];
    const cached = !useDirectStream && canCacheWindows ? getCachedWindow(cacheKey) : undefined;
    const isSilentSkip = !useDirectStream
      && !cached
      && !options.referenceTrack
      && !windowHasVoiceContent(clip, window);
    const windowOverlapSmp = wi > 0 ? Math.max(0, previousEndSmp - window.startSmp) : 0;
    let audio: AudioBuffer | null;
    let winFrames: AnnotationTractFrame[] | undefined;
    let winRows: number[][] | undefined;
    let streamedChunkCount = 0;

    if (cached) {
      audio = cached.audio;
      winFrames = cached.frames;
      winRows = cached.m27RowsPa;
    } else if (isSilentSkip) {
      const winLen = Math.max(1, window.endSmp - window.startSmp);
      audio = new AudioBuffer({
        numberOfChannels: 1,
        sampleRate: SAMPLE_RATE_HZ,
        length: winLen,
      });
      if (options.returnControlTrack) {
        const neutral = tractRecordToArray19(defaultTractParams()).map((v) => Math.round(v * 1e4) / 1e4);
        const prevParams = frames.length > 0 ? frames[frames.length - 1].params : undefined;
        const easeSmp = Math.min(msToSamples(180), Math.floor(winLen / 2));
        const coarseStepSmp = Math.max(frameSmp, Math.round(SAMPLE_RATE_HZ * 0.25));
        const silentFrames: AnnotationTractFrame[] = [];
        for (let off = 0; off < winLen;) {
          const inEase = Boolean(prevParams && easeSmp > 0 && off < easeSmp);
          let params: number[];
          if (inEase && prevParams) {
            const c = Math.max(0, Math.min(1, (off + 0.5 * frameSmp) / easeSmp));
            const w = c * c * c * (10 + c * (-15 + 6 * c));
            params = neutral.map((nv, d) => {
              const pv = prevParams[d] ?? nv;
              return Math.round((pv + (nv - pv) * w) * 1e4) / 1e4;
            });
          } else {
            params = [...neutral];
          }
          silentFrames.push({
            u: Math.round(((off + 0.5 * frameSmp) / winLen) * 1e6) / 1e6,
            params,
          });
          off += inEase ? frameSmp : coarseStepSmp;
        }
        winFrames = silentFrames;
      }
    } else {
      if (streamChain) {
        streamChain.windowOffsetSmp = window.startSmp - fromSmp;
        streamChain.windowOverlapSmp = windowOverlapSmp;
        streamChain.finalWindow = wi === windows.length - 1;
      }
      const onChunkReady = callbacks?.onChunkReady;
      const runWindowSynth = () => {
        if (!isCurrent()) return Promise.resolve(null);
        return store.synthesizeRange({
          ...options,
          audioGain: windowGain,
          timbreAnchor,
          startSmp: window.startSmp,
          endSmp: window.endSmp,
          streamPlay: streamChain ? options.streamPlay : undefined,
          streamChain,
          onStreamChunk: onChunkReady
            ? ({ samples, sampleRate, startSample, overlapLeftSamples }) => {
              if (!isCurrent() || !samples.length || sampleRate !== SAMPLE_RATE_HZ) return;
              const chunkBuf = new AudioBuffer({
                numberOfChannels: 1,
                sampleRate,
                length: samples.length,
              });
              chunkBuf.copyToChannel(samples, 0);
              const absStartSmp = window.startSmp + startSample;
              const chunkIndex = streamedChunkCount++;
              void onChunkReady({
                audio: chunkBuf,
                startSmp: absStartSmp,
                endSmp: absStartSmp + samples.length,
                overlapInSmp: chunkIndex === 0 ? windowOverlapSmp : overlapLeftSamples,
                windowIndex: wi,
                totalWindows: windows.length,
                chunkIndex,
                fromCache: false,
              });
            }
            : undefined,
        });
      };
      audio = callbacks?.scheduleWindow ? await callbacks.scheduleWindow(runWindowSynth) : await runWindowSynth();
      if (!audio || !isCurrent()) {
        if (streamChain?.started) store.stopStreamPlayback(streamChain);
        return;
      }
      const details = store.synthesisInfo(audio);
      winFrames = details?.tractFrames;
      winRows = details?.m27RowsPa;
      if (canCacheWindows && audio.sampleRate === SAMPLE_RATE_HZ && audio.length === window.endSmp - window.startSmp) {
        putCachedWindow(cacheKey, {
          audio,
          frames: winFrames,
          m27RowsPa: winRows,
          sampleCount: audio.length,
        });
      }
    }

    if (audio.sampleRate !== SAMPLE_RATE_HZ || audio.length !== window.endSmp - window.startSmp) {
      throw new Error(t('studio.audio.chunkLengthMismatch'));
    }

    if (callbacks?.onChunkReady && streamedChunkCount === 0) {
      await callbacks.onChunkReady({
        audio,
        startSmp: window.startSmp,
        endSmp: window.endSmp,
        overlapInSmp: windowOverlapSmp,
        windowIndex: wi,
        totalWindows: windows.length,
        chunkIndex: 0,
        fromCache: Boolean(cached || isSilentSkip),
      });
      if (!isCurrent()) return;
    }

    if (callbacks?.onWindowReady) {
      const fadeInSmp = windowOverlapSmp;
      const fadeOutSmp = wi < windows.length - 1 ? Math.max(0, window.endSmp - windows[wi + 1].startSmp) : 0;
      const shaped = fadeInSmp > 0 || fadeOutSmp > 0
        ? shapeStreamWindowBuffer(audio, fadeInSmp, fadeOutSmp)
        : audio;
      await callbacks.onWindowReady({
        audio: shaped,
        startSmp: window.startSmp,
        endSmp: window.endSmp,
        coreStartSmp: window.coreStartSmp,
        coreEndSmp: window.coreEndSmp,
        windowIndex: wi,
        totalWindows: windows.length,
        fromCache: Boolean(cached || isSilentSkip),
      });
      if (!isCurrent()) return;
    }

    if (windows.length === 1) {
      combined = audio;
      combinedAliasesCache = Boolean(cached || canCacheWindows);
      if (winFrames) {
        for (const frame of winFrames) frames.push(roundFrame(frame, frame.u));
      }
      if (winRows) rows.push(...winRows);
    } else {
      combined ??= new AudioBuffer({ numberOfChannels: audio.numberOfChannels, sampleRate: SAMPLE_RATE_HZ, length: duration });
      const offset = window.startSmp - fromSmp;
      const overlap = wi > 0 ? Math.max(0, previousEndSmp - window.startSmp) : 0;
      for (let channel = 0; channel < combined.numberOfChannels; channel++) {
        const target = combined.getChannelData(channel);
        const samples = audio.getChannelData(channel);
        for (let i = 0; i < overlap; i++) {
          const weight = .5 - .5 * Math.cos(Math.PI * (i + .5) / overlap);
          target[offset + i] = target[offset + i] * (1 - weight) + samples[i] * weight;
        }
        target.set(samples.subarray(overlap), offset + overlap);
      }
      appendBlendedWindowTractFrames(
        frames,
        winFrames,
        window.startSmp,
        window.endSmp,
        previousEndSmp,
        fromSmp,
        duration,
        {
          roundDecimals: 4,
          entryFeatherSmp: previousWasSilentSkip && !isSilentSkip ? msToSamples(100) : 0,
          entryFromParams: previousWasSilentSkip && !isSilentSkip ? frames[frames.length - 1]?.params : undefined,
        },
      );
      winRows?.forEach((row, index) => {
        const sample = window.startSmp + (index + .5) * frameSmp;
        if (sample >= window.coreStartSmp && sample < window.coreEndSmp) {
          rows[Math.floor((sample - fromSmp) / frameSmp)] = row;
        }
      });
    }
    previousWasSilentSkip = isSilentSkip;
    previousEndSmp = window.endSmp;
    callbacks?.onProgress?.({
      completedWindows: wi + 1,
      totalWindows: windows.length,
      windowIndex: wi,
      fromCache: Boolean(cached || isSilentSkip),
    });
  }
  if (!combined) return;
  if (effectiveGain === 'peak') {
    if (combinedAliasesCache) {
      const cloned = new AudioBuffer({
        numberOfChannels: combined.numberOfChannels,
        sampleRate: combined.sampleRate,
        length: combined.length,
      });
      for (let channel = 0; channel < combined.numberOfChannels; channel++) {
        cloned.copyToChannel(combined.getChannelData(channel), channel);
      }
      combined = cloned;
    }
    applyPeakAudioGain(combined);
  }
  if (streamChain) store.markStreamPlayed(combined, streamChain);
  return {
    audio: combined,
    frames: frames.length ? frames : undefined,
    m27RowsPa: rows.length >= Math.floor(duration / frameSmp) && rows.filter(Boolean).length === rows.length
      ? rows : undefined,
  };
}
