import { SAMPLE_RATE_HZ, assertValidF0Hz, type Clip, type GlottisM27Params, type Result, type SegmentAnchor, type Syllable, type TractParamName } from '@vocalcut/core';
import { audioBufferFile, type WorkspaceAudio } from '@/data/workspace-transfer';
import { shallowReactive } from 'vue';
import { M27Adapter, type M27TrajectoryAnim } from '@vocalcut/model-adapters';
import { parseTextGrid, type ComputeDevice } from '@vocalcut/core';
import { clipFromTextGrid } from '@/data/textgrid-alignment';
import { outputPoses } from '@/components/studio/voice-transfer';
import { paintReferenceFrame, type PaintableTractFrame } from '@/data/reference-geometry';
import { studioAudioContext } from '@/components/studio/studio-media';
import { blobToBase64 } from './research-utils';
import { phoneTraits } from '@/data/ipa-segments';
import { applyPeakAudioGain } from '@/data/voice-renderer';
import { waveSampleRate } from './annotation-edit';
import { strToU8, zipSync } from 'fflate';
import type { TractViewBox } from '@/vendor/m27-tract-studio/tract-renderer.js';
import { t } from '@/i18n';

export const received = shallowReactive<Record<'A' | 'B', WorkspaceAudio | null>>({ A: null, B: null });
export const presetAudioCache = shallowReactive<Record<string, WorkspaceAudio | null>>({ suan: null, swan: null });
export const originalEndpointAudio = new WeakMap<File, WorkspaceAudio>();
export type ContinuumEndpointSource = 'preset' | 'phoneme' | 'm27' | 'audio';
export type ContinuumAxisKind = 'mix' | 'f0' | 'phonation' | 'duration' | 'pressure' | TractParamName;
export type ContinuumSpeakerRefMode = 'endpoint_a' | 'endpoint_b' | 'builtin';
export type ContinuumGhostMode = 'both' | 'A' | 'B' | 'off';

export const endpointSelections: Record<'A' | 'B', ContinuumEndpointSource> = { A: 'preset', B: 'preset' };

export interface ContinuumAxisRangeSetting {
  values: number[];
  min: number;
  max: number;
  unit: string;
  step?: number;
}

export interface ContinuumPersistedState {
  presetA: string;
  phonemeA: string;
  presetB: string;
  phonemeB: string;
  horizontal: ContinuumAxisKind;
  vertical: ContinuumAxisKind;
  dualAxis: boolean;
  sequenceSteps: number;
  matrixColumns: number;
  matrixRows: number;
  baseMix: number;
  synthesis: 'vtl' | 'neural';
  speakerRefMode: ContinuumSpeakerRefMode;
  regimeA: string;
  regimeB: string;
  axisSettings: Record<string, ContinuumAxisRangeSetting> | null;
  lockLips: boolean;
  lockTongueBody: boolean;
  lockTongueTip: boolean;
  lockVelum: boolean;
  lockJaw: boolean;
  equalizeDuration: boolean;
  selectedCellKey: string;
  sidebarWidth: number;
  showInspector: boolean;
  ghostMode: ContinuumGhostMode;
  renderedCacheKey: string;
  rendered: Map<string, Promise<RenderedCell>>;
  renderedWavMeta: Record<string, WavHeaderSummary & { filename: string }>;
  lastSequenceAudio: AudioBuffer | null;
  lastSequenceParts: Array<{ key: string; start_s: number; end_s: number }> | undefined;
}

export const continuumPersisted: ContinuumPersistedState = {
  presetA: 'suan',
  phonemeA: 'a',
  presetB: 'swan',
  phonemeB: 'ɒ',
  horizontal: 'mix',
  vertical: 'f0',
  dualAxis: false,
  sequenceSteps: 5,
  matrixColumns: 5,
  matrixRows: 4,
  baseMix: 50,
  synthesis: 'neural',
  speakerRefMode: 'endpoint_a',
  regimeA: 'V',
  regimeB: 'V̤',
  axisSettings: null,
  lockLips: false,
  lockTongueBody: false,
  lockTongueTip: false,
  lockVelum: false,
  lockJaw: false,
  equalizeDuration: true,
  selectedCellKey: '1-1',
  sidebarWidth: 276,
  showInspector: true,
  ghostMode: 'both',
  renderedCacheKey: '',
  rendered: new Map(),
  renderedWavMeta: {},
  lastSequenceAudio: null,
  lastSequenceParts: undefined,
};

type Trajectory = NonNullable<WorkspaceAudio['frames']>;
type TimingSpan = { start: number; end: number };
type PhoneTiming = TimingSpan & { segment: SegmentAnchor };
type SyllableTiming = TimingSpan & { syllable: Syllable; phones: PhoneTiming[] };
type EndpointTiming = { syllables: SyllableTiming[]; boundaries: number[]; pattern: number[] };
export type EndpointAlignment = {
  a: EndpointTiming | null;
  b: EndpointTiming | null;
  compatible: boolean;
  message: string;
};

export function validPose(params: unknown): params is number[] {
  return Array.isArray(params) && params.length === 19 && params.every(Number.isFinite);
}

function normalizedSpan(item: { start_smp: number; end_smp: number }, clip: Clip): TimingSpan {
  const duration = clip.end_smp - clip.start_smp;
  return { start: (item.start_smp - clip.start_smp) / duration, end: (item.end_smp - clip.start_smp) / duration };
}

function validSpans(items: TimingSpan[], lo: number, hi: number) {
  return items.every((item, i) => Number.isFinite(item.start) && Number.isFinite(item.end) &&
    item.start >= (i ? items[i - 1].end : lo) && item.end > item.start && item.end <= hi);
}

function getEndpointTiming(clip?: Clip): EndpointTiming | null {
  if (!clip || clip.end_smp <= clip.start_smp || !clip.syllable_order.length) return null;
  const syllables = clip.syllable_order.flatMap(id => {
    const syllable = clip.syllables[id];
    if (!syllable) return [];
    const phones = syllable.segments.map(segment => ({ ...normalizedSpan(segment, clip), segment }));
    return [{ ...normalizedSpan(syllable, clip), syllable, phones }];
  });
  if (syllables.length !== clip.syllable_order.length || !validSpans(syllables, 0, 1) ||
    syllables.some(s => !s.phones.length || !validSpans(s.phones, s.start, s.end))) return null;
  const anchors = [0, ...syllables.flatMap(s => [s.start, ...s.phones.flatMap(p => [p.start, p.end]), s.end]), 1];
  const boundaries = [...new Set(anchors)];
  return { syllables, boundaries, pattern: anchors.map(t => boundaries.indexOf(t)) };
}

export function alignEndpointTimings(
  a: WorkspaceAudio | null,
  b: WorkspaceAudio | null,
  equalizeDuration = true,
): EndpointAlignment {
  const first = getEndpointTiming(a?.clip);
  const second = getEndpointTiming(b?.clip);
  const same = first && second && first.syllables.length === second.syllables.length &&
    first.syllables.every(({ phones }, i) => phones.length === second.syllables[i].phones.length) &&
    first.pattern.length === second.pattern.length && first.pattern.every((v, i) => v === second.pattern[i]);
  const durationNote = equalizeDuration ? t('research.cont.media.durEqual') : t('research.cont.media.durInterp');
  const message = same
    ? t('research.cont.media.alignPaired', { note: durationNote })
    : first && second
      ? t('research.cont.media.alignIncompat', { note: durationNote })
      : first || second
        ? t('research.cont.media.alignOneSide', { note: durationNote })
        : t('research.cont.media.alignNone');
  return { a: first, b: second, compatible: !!same, message };
}

export function timeWarp(alignment: EndpointAlignment, alpha: number) {
  if (!alignment.compatible || !alignment.a || !alignment.b) return (u: number) => [u, u] as const;
  const a = alignment.a.boundaries;
  const b = alignment.b.boundaries;
  const output = a.map((t, i) => t + (b[i] - t) * alpha);
  return (u: number) => {
    let right = output.findIndex(t => t >= u);
    if (right === 0) return [0, 0] as const;
    if (right < 0) right = output.length - 1;
    const left = right - 1;
    const t = (u - output[left]) / (output[right] - output[left]);
    return [a[left] + (a[right] - a[left]) * t, b[left] + (b[right] - b[left]) * t] as const;
  };
}

export function sourceTrajectory(source: WorkspaceAudio | null, sourceSeconds?: number): Trajectory {
  const frames = source?.frames?.filter(frame => frame.u >= 0 && frame.u <= 1 && validPose(frame.params));
  const clip = source?.clip;
  if (frames?.length) {
    const ordered = [...frames].sort((a, b) => a.u - b.u);
    if (!clip || !sourceSeconds) return ordered;
    const start = clip.start_smp / (sourceSeconds * SAMPLE_RATE_HZ);
    const end = clip.end_smp / (sourceSeconds * SAMPLE_RATE_HZ);
    if (start < 0 || end <= start || end > 1.02) return ordered;
    return [
      { u: 0, params: interpolatePose(ordered, start) },
      ...ordered.filter(frame => frame.u > start && frame.u < end).map(frame => ({
        u: (frame.u - start) / (end - start), params: frame.params,
      })),
      { u: 1, params: interpolatePose(ordered, end) },
    ];
  }
  if (!clip || clip.end_smp <= clip.start_smp) return [];
  return clip.syllable_order.flatMap(id => (clip.syllables[id]?.segments ?? []).flatMap(segment => {
    const { start, end } = normalizedSpan(segment, clip);
    return validPose(segment.params) && start >= 0 && end <= 1 && end > start
      ? [{ u: (start + end) / 2, params: segment.params }] : [];
  })).sort((a, b) => a.u - b.u);
}

export function interpolatePose(points: Trajectory, u: number): number[] {
  const right = points.findIndex(point => point.u >= u);
  if (right < 0) return points[points.length - 1].params;
  if (right === 0) return points[0].params;
  const before = points[right - 1], after = points[right];
  const k = (u - before.u) / Math.max(1e-9, after.u - before.u);
  return before.params.map((value, i) => value + (after.params[i] - value) * k);
}

export function representativeContinuumPose(source: WorkspaceAudio): { params: number[]; f0Hz?: number } | undefined {
  const trajectory = sourceTrajectory(source);
  if (!trajectory.length) return;
  const clip = source.clip;
  const rows = source.m27RowsPa;
  const vowel = clip?.syllable_order.flatMap(id => clip.syllables[id]?.segments ?? [])
    .filter(segment => segment.voiced && phoneTraits(segment.ipa).vowel)
    .sort((a, b) => (b.end_smp - b.start_smp) - (a.end_smp - a.start_smp))[0];
  if (rows?.length) {
    let frame;
    if (vowel) {
      frame = Math.max(0, Math.min(rows.length - 1, Math.floor((vowel.start_smp + vowel.end_smp) * 25 / SAMPLE_RATE_HZ)));
    } else {
      const peakPressure = Math.max(...rows.map(row => row[18]));
      const active = rows.flatMap((row, index) => row[18] > Math.max(20, peakPressure * 0.45) && row[23] > 0.05 ? [index] : []);
      // Prefer a voiced oral nucleus frame (low velum opening VO = row[7]) over nasalized coda frames
      const oralVoiced = active.filter(index => rows[index][7] <= 0.06 && rows[index][23] > 0.25);
      const pool = oralVoiced.length ? oralVoiced : active;
      frame = pool.length ? pool[Math.floor(pool.length / 2)] : Math.floor(rows.length / 2);
    }
    return { params: interpolatePose(trajectory, (frame + 0.5) / rows.length), f0Hz: rows[frame][17] };
  }
  if (clip && vowel) {
    const time = ((vowel.start_smp + vowel.end_smp) / 2 - clip.start_smp) / (clip.end_smp - clip.start_smp);
    return { params: interpolatePose(trajectory, time) };
  }
  return { params: interpolatePose(trajectory, 0.5) };
}

const adapter = new M27Adapter();
const analyses = new WeakMap<File, Promise<WorkspaceAudio>>();
const m33AnalysisAttempted = new WeakSet<File>();

export function hasLegacyContinuumTrack(source: WorkspaceAudio | null): boolean {
  // Older reconstructions emitted negative TS1/TS2 during rest and at speech boundaries.
  return Boolean(source?.m27RowsPa?.some((row) => row[14] < -1e-6 || row[15] < -1e-6)
    || (source?.sourceKind === 'audio-reconstruct'
      && source.frames?.some(({ params }) => params[16] < -1e-6 || params[17] < -1e-6)));
}

export function needsContinuumAnalysis(source: WorkspaceAudio): boolean {
  const missingM33 = !__APP_STATIC_WEB__ && Boolean(
    source.file
      && source.sourceKind !== 'ipa-synth'
      && !m33AnalysisAttempted.has(source.file)
      && (!source.m33Rows?.length
        || (source.m27RowsPa?.length ? source.m33Rows.length !== source.m27RowsPa.length : false)),
  );
  return hasLegacyContinuumTrack(source) || !sourceTrajectory(source).length || missingM33;
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new DOMException(t('research.cont.media.errAborted'), 'AbortError'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException(t('research.cont.media.errAborted'), 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

export function resolveContinuumSource(
  source: WorkspaceAudio,
  device: ComputeDevice,
  signal?: AbortSignal,
): Promise<WorkspaceAudio> {
  if (!needsContinuumAnalysis(source)) return Promise.resolve(source);
  if (signal?.aborted) return Promise.reject(new DOMException(t('research.cont.media.errAborted'), 'AbortError'));
  let result = analyses.get(source.file);
  if (!result) {
    // Decouple the shared in-flight analysis from any single caller's AbortSignal so aborting one caller
    // cannot poison or cancel a concurrent caller awaiting the same endpoint file.
    const internalSignal = AbortSignal.timeout(180_000);
    result = (async () => {
      const input = source.analysisFile ?? source.file;
      const guideText = source.alignmentText?.trim() || undefined;
      if (__APP_STATIC_WEB__) {
        const { analyzeBrowserTract50Hz, decodeBrowserAnalysisAudio } = await import('@/data/browser-audio-analysis');
        const samples = await decodeBrowserAnalysisAudio(input);
        const analysis = await analyzeBrowserTract50Hz(
          samples,
          true,
          internalSignal,
          guideText ? { text: guideText, lang: 'auto' } : undefined,
        );
        const rows = Array.from({ length: analysis.frames }, (_, index) =>
          [...analysis.values.subarray(index * 27, (index + 1) * 27)],
        );
        m33AnalysisAttempted.add(source.file);
        const parsed = analysis.alignment?.textgrid ? parseTextGrid(analysis.alignment.textgrid) : null;
        const textGrid = source.textGrid ?? (parsed?.ok ? parsed.value : undefined);
        const clip = source.clip ?? clipFromTextGrid(textGrid ?? null, Math.round((await endpointDuration(source)) * SAMPLE_RATE_HZ), crypto.randomUUID());
        return {
          ...source,
          clip,
          textGrid,
          m27RowsPa: rows,
          frames: outputPoses(rows),
        };
      }
      const response = await adapter.reconstruct({
        wav_base64: await blobToBase64(input),
        filename: input.name,
        text: guideText,
        alignment_mode: guideText ? 'guided' : undefined,
        synth_mode: 'animation',
        compute_device: device,
        fps: 25,
        signal: internalSignal,
      });
      if (!response.ok) throw new Error(response.error.hint);
      const { alignment, m27_50hz_pa: rows, m33_50hz_phys, m33_f0_hz, m33_voiced } = response.value;
      if (hasLegacyContinuumTrack({ ...source, m27RowsPa: rows, frames: undefined })) {
        throw new Error(t('research.cont.media.errTsOob'));
      }
      m33AnalysisAttempted.add(source.file);
      const hasValidM33 =
        Array.isArray(m33_50hz_phys) &&
        m33_50hz_phys.length === rows.length &&
        m33_50hz_phys.every((r) => Array.isArray(r) && r.length === 33 && r.every(Number.isFinite));
      const m33Rows = hasValidM33 ? m33_50hz_phys : undefined;
      const m33F0 =
        hasValidM33 && Array.isArray(m33_f0_hz) && m33_f0_hz.length === rows.length ? m33_f0_hz : undefined;
      const m33Voiced =
        hasValidM33 && Array.isArray(m33_voiced) && m33_voiced.length === rows.length ? m33_voiced : undefined;
      const parsed = alignment?.textgrid ? parseTextGrid(alignment.textgrid) : null;
      const textGrid = source.textGrid ?? (parsed?.ok ? parsed.value : undefined);
      const clip = source.clip ?? clipFromTextGrid(textGrid ?? null, Math.round((await endpointDuration(source)) * SAMPLE_RATE_HZ), crypto.randomUUID());
      return {
        ...source,
        clip,
        textGrid,
        m27RowsPa: rows,
        m33Rows,
        m33F0,
        m33Voiced,
        frames: outputPoses(rows),
      };
    })().catch(error => { analyses.delete(source.file); throw error; });
    analyses.set(source.file, result);
  }
  return raceWithAbort(result, signal);
}

export function endpointEffectiveDuration(source: WorkspaceAudio | null, wholeSeconds: number): number {
  const clip = source?.clip;
  if (
    clip &&
    clip.start_smp >= 0 &&
    clip.end_smp > clip.start_smp &&
    clip.end_smp <= wholeSeconds * SAMPLE_RATE_HZ + 960
  ) {
    return (clip.end_smp - clip.start_smp) / SAMPLE_RATE_HZ;
  }
  return wholeSeconds;
}

export function sourceControls(source: WorkspaceAudio | null, wholeSeconds: number, u: number): number[] | undefined {
  const rows = source?.m27RowsPa;
  if (!rows?.length) return;
  const clip = source?.clip;
  const t = clip && clip.start_smp >= 0 && clip.end_smp <= wholeSeconds * SAMPLE_RATE_HZ + 960
    ? (clip.start_smp + u * (clip.end_smp - clip.start_smp)) / SAMPLE_RATE_HZ : u * wholeSeconds;
  const index = Math.max(0, Math.min(rows.length - 1, t * 50 - 0.5));
  const lo = Math.floor(index);
  const hi = Math.min(rows.length - 1, lo + 1);
  return rows[lo].map((value, column) => value + (rows[hi][column] - value) * (index - lo));
}

export interface ContinuumM33Frame {
  m33: number[];
  f0Hz: number;
  voiced: number;
}

export function sourceHasSubClipWindow(source: WorkspaceAudio | null, wholeSeconds: number): boolean {
  const clip = source?.clip;
  if (!clip || clip.start_smp < 0 || clip.end_smp <= clip.start_smp) return false;
  const wholeSmp = wholeSeconds * SAMPLE_RATE_HZ;
  if (clip.end_smp > wholeSmp + 960) return false;
  return clip.start_smp > 480 || Math.abs(wholeSmp - clip.end_smp) > 960;
}

export function sourceM33Controls(
  source: WorkspaceAudio | null,
  wholeSeconds: number,
  u: number,
): ContinuumM33Frame | undefined {
  const rows = source?.m33Rows;
  if (!rows?.length) return undefined;
  const clip = source?.clip;
  const clock = sourceHasSubClipWindow(source, wholeSeconds) && clip
    ? ((clip.start_smp + u * (clip.end_smp - clip.start_smp)) / SAMPLE_RATE_HZ) * 50 - 0.5
    : u * rows.length - 0.5;
  const clamped = Math.max(0, Math.min(rows.length - 1, clock));
  const lo = Math.floor(clamped);
  const hi = Math.min(rows.length - 1, lo + 1);
  const f = clamped - lo;
  const rLo = rows[lo];
  const rHi = rows[hi];
  if (rLo?.length !== 33 || rHi?.length !== 33) return undefined;
  const m33 =
    f <= 1e-6
      ? [...rLo]
      : f >= 1 - 1e-6
        ? [...rHi]
        : rLo.map((v, col) => v + (rHi[col] - v) * f);

  const f0Arr = source?.m33F0;
  const vArr = source?.m33Voiced;
  const vLo = vArr?.[lo] ?? (rLo[20] > 5 && rLo[25] > 0.12 ? 1 : 0);
  const vHi = vArr?.[hi] ?? (rHi[20] > 5 && rHi[25] > 0.12 ? 1 : 0);
  const voiced = Math.max(0, Math.min(1, vLo + (vHi - vLo) * f));

  let f0Hz = source?.m27RowsPa?.[lo]?.[17] ?? 130;
  if (f0Arr && f0Arr.length === rows.length) {
    const aF0 = f0Arr[lo];
    const bF0 = f0Arr[hi];
    if (f <= 1e-6 && Number.isFinite(aF0) && aF0 > 0) {
      f0Hz = aF0;
    } else if (f >= 1 - 1e-6 && Number.isFinite(bF0) && bF0 > 0) {
      f0Hz = bF0;
    } else if (vLo > 0.5 && vHi > 0.5 && aF0 > 10 && bF0 > 10) {
      f0Hz = Math.exp(Math.log(aF0) * (1 - f) + Math.log(bF0) * f);
    } else if (vLo > 0.5 && aF0 > 10 && (vHi <= 0.5 || f < 0.5)) {
      f0Hz = aF0;
    } else if (vHi > 0.5 && bF0 > 10) {
      f0Hz = bF0;
    } else if (Number.isFinite(aF0) && aF0 > 0 && Number.isFinite(bF0) && bF0 > 0) {
      f0Hz = aF0 + (bF0 - aF0) * f;
    }
  }
  return { m33, f0Hz, voiced };
}

export function referenceFramesFromM27(animation: M27TrajectoryAnim, trajectory: Trajectory): PaintableTractFrame[] {
  return animation.frames.map(frame => {
    let offset = 0;
    const contours = Object.fromEntries(animation.parts.map((part, i) => {
      const points = Array.from({ length: animation.part_sizes[i] }, () => [frame.pts[offset++], frame.pts[offset++]] as [number, number]);
      return [part, points];
    }));
    return { t_s: frame.t, contours, params: interpolatePose(trajectory, frame.t / animation.duration_sec), nasal_area_cm2: frame.nasal };
  });
}

const sourceDurationCache = new WeakMap<File, Promise<number>>();
export function endpointDuration(source: WorkspaceAudio | null): Promise<number> {
  if (!source) return Promise.resolve(0.65);
  let result = sourceDurationCache.get(source.file);
  if (!result) {
    result = source.file.arrayBuffer()
      .then(data => studioAudioContext().decodeAudioData(data))
      .then(decoded => decoded.duration)
      .catch(() => {
        sourceDurationCache.delete(source.file);
        throw new Error(t('research.cont.media.errNoDur'));
      });
    sourceDurationCache.set(source.file, result);
  }
  return result;
}

export const CONTINUUM_GAP_S = 0.22;

/**
 * Resolve frame F0 for continuum synthesis without silent clamping or silent fallback
 * replacement. Out-of-range source F0 values are rejected with standard `out_of_range`.
 */
export function resolveContinuumFramePitch(params: {
  leftF0Hz?: number;
  rightF0Hz?: number;
  leftEndpointF0Hz: number;
  rightEndpointF0Hz: number;
  alpha: number;
  axisOverrideHz: number | null;
  frameIndex?: number;
}): Result<number> {
  const frameTag = params.frameIndex !== undefined ? t('research.cont.media.frameIdx', { n: params.frameIndex + 1 }) : t('research.cont.media.controlTrack');
  if (params.axisOverrideHz !== null) {
    return assertValidF0Hz(
      'continuum.axis.f0_hz',
      params.axisOverrideHz,
      t('research.cont.media.errAxisF0', { val: params.axisOverrideHz }),
    );
  }
  const pitchAVal = params.leftF0Hz !== undefined ? params.leftF0Hz : params.leftEndpointF0Hz;
  const pitchAChk = assertValidF0Hz(
    'continuum.sourceA.f0_hz',
    pitchAVal,
    t('research.cont.media.errEpF0', { side: 'A', tag: frameTag, val: pitchAVal }),
  );
  if (!pitchAChk.ok) return pitchAChk;

  const pitchBVal = params.rightF0Hz !== undefined ? params.rightF0Hz : params.rightEndpointF0Hz;
  const pitchBChk = assertValidF0Hz(
    'continuum.sourceB.f0_hz',
    pitchBVal,
    t('research.cont.media.errEpF0', { side: 'B', tag: frameTag, val: pitchBVal }),
  );
  if (!pitchBChk.ok) return pitchBChk;

  const mixed = pitchAChk.value + (pitchBChk.value - pitchAChk.value) * params.alpha;
  return assertValidF0Hz('continuum.f0_hz', mixed);
}

export function joinContinuumAudio(context: AudioContext, buffers: AudioBuffer[]): AudioBuffer {
  if (buffers.length === 1) return buffers[0];
  const gap = Math.round(context.sampleRate * CONTINUUM_GAP_S);
  const length = buffers.reduce((sum, buffer) => sum + buffer.length, gap * (buffers.length - 1));
  const channels = Math.max(...buffers.map((buffer) => buffer.numberOfChannels));
  const sequence = context.createBuffer(channels, length, context.sampleRate);
  let offset = 0;
  for (const buffer of buffers) {
    for (let channel = 0; channel < channels; channel++) {
      sequence.getChannelData(channel).set(buffer.getChannelData(Math.min(channel, buffer.numberOfChannels - 1)), offset);
    }
    offset += buffer.length + gap;
  }
  return sequence;
}

export interface WavHeaderSummary {
  sampleRateHz: number;
  numSamples: number;
  durationS: number;
}

export function inspectWavHeader(bytes: ArrayBuffer): WavHeaderSummary | null {
  const view = new DataView(bytes);
  if (view.byteLength < 12 || view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57415645) return null;
  let sampleRateHz = 0;
  let blockAlign = 0;
  let dataBytes: number | null = null;
  for (let offset = 12; offset + 8 <= view.byteLength; ) {
    const id = view.getUint32(offset);
    const size = view.getUint32(offset + 4, true);
    if (id === 0x666d7420 && size >= 16 && offset + 24 <= view.byteLength) {
      sampleRateHz = view.getUint32(offset + 12, true);
      blockAlign = view.getUint16(offset + 20, true);
    } else if (id === 0x64617461) {
      dataBytes = Math.min(size, Math.max(0, view.byteLength - (offset + 8)));
    }
    offset += 8 + size + (size % 2);
  }
  if (!sampleRateHz || !blockAlign || dataBytes === null) return null;
  const numSamples = Math.floor(dataBytes / blockAlign);
  return {
    sampleRateHz,
    numSamples,
    durationS: numSamples / sampleRateHz,
  };
}

export async function peakContinuumWav(file: File): Promise<File> {
  const bytes = await file.arrayBuffer();
  const context = new OfflineAudioContext(1, 1, waveSampleRate(bytes) ?? SAMPLE_RATE_HZ);
  const buffer = await context.decodeAudioData(bytes);
  applyPeakAudioGain(buffer);
  return audioBufferFile(buffer, file.name);
}

export function buildOutputAnnotation(
  alignment: EndpointAlignment, alpha: number, durationSmp: number, frames: Trajectory,
): Clip | undefined {
  const timing = alignment.compatible ? (alpha < 0.5 ? alignment.a : alignment.b)
    : alpha === 0 ? alignment.a : alpha === 1 ? alignment.b : null;
  if (!timing) return undefined;
  const other = timing === alignment.a ? alignment.b : alignment.a;
  const mix = timing === alignment.a ? alpha : 1 - alpha;
  const samples = (a: number, b?: number) => Math.round((b === undefined ? a : a + (b - a) * mix) * durationSmp);
  const clip: Clip = { id: crypto.randomUUID(), kind: 'audio', start_smp: 0, end_smp: durationSmp,
    source: { lang: 'ipa' }, syllable_order: [], syllables: {} };
  for (const [i, current] of timing.syllables.entries()) {
    const peer = alignment.compatible ? other?.syllables[i] : undefined;
    const start = samples(current.start, peer?.start);
    const end = samples(current.end, peer?.end);
    const id = 'continuum-syllable-' + (i + 1);
    const segments: SegmentAnchor[] = current.phones.flatMap((phone, j) => {
      const second = peer?.phones[j];
      const begin = samples(phone.start, second?.start);
      const finish = samples(phone.end, second?.end);
      if (finish <= begin) return [];
      const { ipa, role, voiced, elastic } = phone.segment;
      return [{ id: id + '-phone-' + (j + 1), ipa, role, voiced, elastic, start_smp: begin, end_smp: finish,
        params: [...interpolatePose(frames, (begin + finish) / (2 * durationSmp))] }];
    });
    if (end <= start || !segments.length) continue;
    const nucleus = segments.findIndex(segment => segment.role === 'nucleus');
    const { text } = current.syllable;
    clip.syllable_order.push(id);
    clip.syllables[id] = {
      id, text, ipa: segments.map(p => p.ipa), nucleus_index: Math.max(0, nucleus),
      start_smp: start, end_smp: end, segments, targets: [],
      anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
      overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
    };
  }
  if (!clip.syllable_order.length) return undefined;
  clip.source = {
    lang: 'ipa',
    lyrics: clip.syllable_order.map(id => clip.syllables[id].text).join(''),
    transcription: clip.syllable_order.map(id => clip.syllables[id].ipa.join('')).join(' '),
  };
  return clip;
}

export interface RenderedCell {
  wav: File;
  frames: PaintableTractFrame[];
  trajectory: Trajectory;
  duration: number;
  clip?: Clip;
  m27RowsPa?: number[][];
  m33Rows?: number[][];
  m33F0?: number[];
  m33Voiced?: number[];
}
export async function cellMovie(
  cell: RenderedCell,
  options?: { background?: string; viewBox?: TractViewBox },
): Promise<Blob> {
  const width = 720, height = 480;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const mime = typeof MediaRecorder === 'undefined' ? undefined
    : ['video/webm;codecs=vp8,opus', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
  if (!ctx || !canvas.captureStream || !mime) throw new Error(t('research.cont.media.errNoWebm'));
  const resolvedPanelBg = options?.background
    || (typeof document !== 'undefined' ? getComputedStyle(document.documentElement).getPropertyValue('--panel').trim() : '')
    || 'Canvas';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const images: ImageBitmap[] = [];
  const audio = studioAudioContext();
  await audio.resume();
  const buffer = await audio.decodeAudioData(await cell.wav.arrayBuffer());
  const mix = audio.createMediaStreamDestination();
  const source = audio.createBufferSource();
  const stream = canvas.captureStream(25);
  let timer: number | undefined;
  let rafId = 0;
  let stopped = false;
  try {
    for (const frame of cell.frames) {
      paintReferenceFrame(svg, frame, { background: resolvedPanelBg, viewBox: options?.viewBox });
      svg.setAttribute('width', String(width));
      svg.setAttribute('height', String(height));
      const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        images.push(await createImageBitmap(image));
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    if (!images.length) throw new Error(t('research.cont.media.errNoFrames'));
    const labels = cell.clip?.syllable_order.map(id => cell.clip!.syllables[id]) ?? [];
    const draw = (t: number) => {
      const next = cell.frames.findIndex(frame => frame.t_s > t);
      const index = next < 0 ? images.length - 1 : Math.max(0, next - 1);
      const sample = Math.round(t * SAMPLE_RATE_HZ);
      const label = labels.find(item => item.start_smp <= sample && sample < item.end_smp);
      const phone = label?.segments.find(item => item.start_smp <= sample && sample < item.end_smp);
      ctx.fillStyle = resolvedPanelBg;
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(images[index], 0, 0, width, height);
      if (!label || (!label.text && !phone?.ipa)) return;
      ctx.fillStyle = 'rgba(29, 33, 37, .82)';
      ctx.fillRect(0, height - 50, width, 50);
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '600 24px "VC Chao Tone", "PTBIPAPlus", "Microsoft YaHei", sans-serif';
      ctx.fillText([label.text, phone?.ipa && `[${phone.ipa}]`].filter(Boolean).join('   '), width / 2, height - 25, width - 32);
    };
    draw(0);
    source.buffer = buffer;
    source.connect(mix);
    stream.addTrack(mix.stream.getAudioTracks()[0]);
    const recorder = new MediaRecorder(stream, { mimeType: mime });
    const chunks: Blob[] = [];
    const done = new Promise<Blob>((resolve, reject) => {
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => chunks.length ? resolve(new Blob(chunks, { type: recorder.mimeType })) : reject(new Error(t('research.cont.media.errNoVideoFrames')));
      recorder.onerror = () => reject(new Error(t('research.cont.media.errEncodeFail')));
    });
    source.onended = () => {
      stopped = true;
      if (recorder.state !== 'inactive') recorder.stop();
    };
    const start = audio.currentTime;
    recorder.start();
    source.start();
    const tick = () => {
      if (stopped) return;
      draw(Math.max(0, audio.currentTime - start));
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    timer = window.setInterval(() => {
      if (!stopped) draw(Math.max(0, audio.currentTime - start));
    }, 80);
    return await done;
  } finally {
    stopped = true;
    cancelAnimationFrame(rafId);
    window.clearInterval(timer);
    images.forEach(image => image.close());
    stream.getTracks().forEach(track => track.stop());
    source.disconnect();
    mix.disconnect();
  }
}

export interface StimulusCsvRow {
  step_a: number;
  step_b: number;
  filename: string;
  sample_rate_hz: number;
  num_samples?: number;
  f0_hz: number;
  duration_ms?: number;
  pressure_pa?: number;
  f1_hz?: number;
  f2_hz?: number;
  f3_hz?: number;
  amin_cm2?: number;
}

export function buildStimulusCsv(rows: readonly StimulusCsvRow[]): string {
  const headers = [
    'step_a', 'step_b', 'filename', 'sample_rate_hz', 'num_samples',
    'f0_hz', 'duration_ms', 'pressure_pa', 'f1_hz', 'f2_hz', 'f3_hz', 'amin_cm2',
  ] as const;
  const esc = (v: unknown) => {
    if (v === undefined || v === null) return '';
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(headers.map((k) => esc(row[k])).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export async function buildStimulusZip(params: {
  bundleJson: string;
  csvText: string;
  wavFiles: ReadonlyArray<{ filename: string; wav: File }>;
}): Promise<Blob> {
  const entries: Record<string, Uint8Array> = {
    'manifest.json': strToU8(params.bundleJson),
    'acoustic_table.csv': strToU8(params.csvText),
  };
  for (const item of params.wavFiles) {
    entries[`wav/${item.filename}`] = new Uint8Array(await item.wav.arrayBuffer());
  }
  const zipped = zipSync(entries, { level: 0 });
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  return new Blob([copy], { type: 'application/zip' });
}

export interface ContinuumM33TrackInterpolationParams {
  resolvedA: WorkspaceAudio | null;
  resolvedB: WorkspaceAudio | null;
  wholeA: number;
  wholeB: number;
  alpha: number;
  frameCount: number;
  warp: (u: number) => readonly [number, number];
  trajA: Trajectory;
  trajB: Trajectory;
  leftEndpointF0Hz: number;
  rightEndpointF0Hz: number;
  poses100Hz: readonly number[][];
  controls100Hz: ReadonlyArray<{ f0: number; pressure: number; glottis: number[] }>;
  durationOverrideS?: number | null;
  glottis: GlottisM27Params;
  phonationCoeff?: number | null;
  blendedM33Source14?: readonly number[];
  blendedHyDeltaCm?: number;
  pressureOverridePa?: number | null;
  f0AxisOverrideHz?: number | null;
  larynxHeightDelta?: number;
  applyLocksAndAxes19?: (left19: number[], blend19: number[]) => number[];
}

export interface ContinuumM33TrackInterpolationResult {
  rowsData: number[][];
  m33RowsData?: number[][];
  m33F0Data?: number[];
  m33VoicedData?: number[];
}

const DEFAULT_MODAL_M33_SOURCE14: readonly number[] = [
  1072, 0.06, 0.05, 0.035, 1.35, 0.55, 15, 0, 0.15, 0.15, 0.04, 0, 12, 0,
];

function m33RowToTract19ForBlend(m: readonly number[]): number[] {
  return [
    m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9],
    m[10], m[11], m[12], m[13], m[17], m[18], m[14], m[15], m[16],
  ];
}

/**
 * Shared 50 Hz M33 alignment and 27-D M27 control-row builder used identically by
 * `ContinuumView.vue` and the live guide continuum demo.
 */
export function interpolateContinuumM33Tracks(
  params: ContinuumM33TrackInterpolationParams,
): ContinuumM33TrackInterpolationResult {
  const {
    resolvedA,
    resolvedB,
    wholeA,
    wholeB,
    alpha,
    frameCount,
    warp,
    trajA,
    trajB,
    leftEndpointF0Hz,
    rightEndpointF0Hz,
    poses100Hz,
    controls100Hz,
    durationOverrideS = null,
    glottis: gl,
    phonationCoeff = null,
    blendedM33Source14 = DEFAULT_MODAL_M33_SOURCE14,
    blendedHyDeltaCm = 0,
    pressureOverridePa = null,
    f0AxisOverrideHz = null,
    larynxHeightDelta = 0,
    applyLocksAndAxes19,
  } = params;

  const downsample100To50 = () =>
    poses100Hz.flatMap((pose, i) =>
      i % 2 ? [] : [[...pose.slice(0, 14), ...pose.slice(16), controls100Hz[i].f0, controls100Hz[i].pressure, ...controls100Hz[i].glottis]],
    );

  const hasAnyM33 = Boolean(resolvedA?.m33Rows?.length || resolvedB?.m33Rows?.length);
  if (!hasAnyM33) {
    return { rowsData: downsample100To50() };
  }

  let n50 = Math.max(2, frameCount / 2);
  if (
    alpha <= 1e-6 &&
    durationOverrideS === null &&
    resolvedA?.m33Rows?.length &&
    !sourceHasSubClipWindow(resolvedA, wholeA) &&
    Math.abs(n50 - resolvedA.m33Rows.length) <= 1
  ) {
    n50 = resolvedA.m33Rows.length;
  } else if (
    alpha >= 1 - 1e-6 &&
    durationOverrideS === null &&
    resolvedB?.m33Rows?.length &&
    !sourceHasSubClipWindow(resolvedB, wholeB) &&
    Math.abs(n50 - resolvedB.m33Rows.length) <= 1
  ) {
    n50 = resolvedB.m33Rows.length;
  }

  const baseGlottis = [gl.xb_cm, gl.xt_cm, gl.ca_cm2, gl.lag_rad, gl.ra, gl.ps, gl.fl, gl.shim];
  const staticToM33 = (pose19: number[], f0Hz: number, prPa: number, gl8: number[]): ContinuumM33Frame => ({
    m33: [
      pose19[0], pose19[1], pose19[2], pose19[3], pose19[4], pose19[5], pose19[6], pose19[7],
      pose19[8], pose19[9], pose19[10], pose19[11], pose19[12], pose19[13],
      pose19[16], pose19[17], pose19[18], pose19[14], pose19[15], blendedM33Source14[13] ?? 0,
      prPa,
      blendedM33Source14[1] ?? gl8[0],
      blendedM33Source14[2] ?? gl8[1],
      blendedM33Source14[3] ?? gl8[2],
      blendedM33Source14[4] ?? gl8[3],
      blendedM33Source14[5] ?? gl8[4],
      blendedM33Source14[6] ?? gl8[6],
      blendedM33Source14[7] ?? 0,
      blendedM33Source14[8] ?? 0.15,
      blendedM33Source14[9] ?? 0.15,
      blendedM33Source14[10] ?? 0,
      blendedM33Source14[11] ?? 0,
      blendedM33Source14[12] ?? gl8[7],
    ],
    f0Hz,
    voiced: prPa > 5 && (blendedM33Source14[5] ?? gl8[4]) > 0.12 ? 1 : 0,
  });

  const nextRows27: number[][] = [];
  const nextM33: number[][] = [];
  const nextM33F0: number[] = [];
  const nextM33Voiced: number[] = [];
  let m33Valid = true;

  for (let k = 0; k < n50; k++) {
    const uCenter = (k + 0.5) / n50;
    const [atA, atB] = warp(uCenter);
    const leftM33 =
      sourceM33Controls(resolvedA, wholeA, atA) ??
      (!resolvedA ? staticToM33(interpolatePose(trajA, atA), leftEndpointF0Hz, gl.pr_pa, baseGlottis) : undefined);
    const rightM33 =
      sourceM33Controls(resolvedB, wholeB, atB) ??
      (!resolvedB ? staticToM33(interpolatePose(trajB, atB), rightEndpointF0Hz, gl.pr_pa, baseGlottis) : undefined);
    if (!leftM33 || !rightM33) {
      m33Valid = false;
      break;
    }

    const row33 =
      alpha <= 1e-6
        ? [...leftM33.m33]
        : alpha >= 1 - 1e-6
          ? [...rightM33.m33]
          : leftM33.m33.map((v, d) => v + (rightM33.m33[d] - v) * alpha);

    if (applyLocksAndAxes19) {
      const adj19 = applyLocksAndAxes19(m33RowToTract19ForBlend(leftM33.m33), m33RowToTract19ForBlend(row33));
      for (let d = 0; d < 14; d++) row33[d] = adj19[d];
      row33[14] = adj19[16];
      row33[15] = adj19[17];
      row33[16] = adj19[18];
      row33[17] = adj19[14];
      row33[18] = adj19[15];
    }

    const origPr = row33[20];
    if (phonationCoeff !== null) {
      if (origPr <= 5.0) {
        row33[20] = 0;
        row33[30] = 0;
      } else {
        row33[20] = pressureOverridePa ?? blendedM33Source14[0];
        for (let sIdx = 1; sIdx < 13; sIdx++) {
          row33[20 + sIdx] = blendedM33Source14[sIdx];
        }
      }
      const lhTarget = (blendedM33Source14[13] ?? 0) + larynxHeightDelta;
      row33[19] = Math.max(-1, Math.min(1, lhTarget));
      if (Math.abs(blendedHyDeltaCm) > 1e-5) {
        row33[1] = Math.max(-6.0, Math.min(-3.5, row33[1] + blendedHyDeltaCm));
      }
    } else if (pressureOverridePa !== null && origPr > 5.0) {
      row33[20] = pressureOverridePa;
    }

    let frameF0: number;
    if (f0AxisOverrideHz !== null) {
      const f0Res = resolveContinuumFramePitch({
        leftF0Hz: leftM33.f0Hz,
        rightF0Hz: rightM33.f0Hz,
        leftEndpointF0Hz,
        rightEndpointF0Hz,
        alpha,
        axisOverrideHz: f0AxisOverrideHz,
        frameIndex: k,
      });
      if (!f0Res.ok) throw new Error(f0Res.error.hint);
      frameF0 = f0Res.value;
    } else if (alpha <= 1e-6) {
      frameF0 = leftM33.f0Hz;
    } else if (alpha >= 1 - 1e-6) {
      frameF0 = rightM33.f0Hz;
    } else if (leftM33.voiced > 0.5 && rightM33.voiced > 0.5 && leftM33.f0Hz > 10 && rightM33.f0Hz > 10) {
      frameF0 = Math.exp(Math.log(leftM33.f0Hz) * (1 - alpha) + Math.log(rightM33.f0Hz) * alpha);
    } else if (leftM33.voiced > 0.5 && leftM33.f0Hz > 10 && (rightM33.voiced <= 0.5 || alpha < 0.5)) {
      frameF0 = leftM33.f0Hz;
    } else if (rightM33.voiced > 0.5 && rightM33.f0Hz > 10) {
      frameF0 = rightM33.f0Hz;
    } else {
      frameF0 = leftM33.f0Hz + (rightM33.f0Hz - leftM33.f0Hz) * alpha;
    }

    const f0Validated = resolveContinuumFramePitch({
      leftF0Hz: frameF0,
      rightF0Hz: frameF0,
      leftEndpointF0Hz,
      rightEndpointF0Hz,
      alpha: 0,
      axisOverrideHz: null,
      frameIndex: k,
    });
    if (!f0Validated.ok) throw new Error(f0Validated.error.hint);
    frameF0 = f0Validated.value;

    const frameVoiced =
      row33[20] <= 1.0
        ? 0
        : phonationCoeff !== null
          ? (row33[25] > 0.12 ? 1 : 0)
          : Math.max(0, Math.min(1, leftM33.voiced + (rightM33.voiced - leftM33.voiced) * alpha));

    nextM33.push(row33);
    nextM33F0.push(frameF0);
    nextM33Voiced.push(frameVoiced);
    const m27Ps =
      phonationCoeff !== null
        ? gl.ps
        : (sourceControls(resolvedA, wholeA, atA)?.[24] ?? gl.ps) +
          ((sourceControls(resolvedB, wholeB, atB)?.[24] ?? gl.ps) -
            (sourceControls(resolvedA, wholeA, atA)?.[24] ?? gl.ps)) *
            alpha;
    nextRows27.push([
      row33[0], row33[1], row33[2], row33[3], row33[4], row33[5], row33[6], row33[7],
      row33[8], row33[9], row33[10], row33[11], row33[12], row33[13], row33[14], row33[15], row33[16],
      frameF0,
      row33[20],
      row33[21], row33[22], row33[23], row33[24], row33[25], m27Ps, row33[26], row33[32],
    ]);
  }

  if (m33Valid && nextM33.length === n50) {
    return {
      rowsData: nextRows27,
      m33RowsData: nextM33,
      m33F0Data: nextM33F0,
      m33VoicedData: nextM33Voiced,
    };
  }
  return { rowsData: downsample100To50() };
}
