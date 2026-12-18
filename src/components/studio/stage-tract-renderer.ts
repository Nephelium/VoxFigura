import { SAMPLE_RATE_HZ, type TractRenderStyle, type VcProject, type VisualLayer, type VisualLayerKeyframe } from '@vocalcut/core';
import { defaultVtlTransport, type VtlBatchContoursResponse } from '@vocalcut/model-adapters';
import { interpolateTrackFrame } from '@/components/research/annotation-edit';
import { splitM27TractParts } from '@/components/research/m27-hd-renderers';
import { extractSegmentExtras, getFullPoseForIpa } from '@/components/research/research-utils';
import { cloneTractExtras, DEFAULT_TRACT_EXTRAS, preloadPtbIpaPresets } from '@/data/ptb-ipa-presets';
import { paintReferenceFrame, type PaintableTractFrame } from '@/data/reference-geometry';
import { getCachedVtlPose, prefetchVtlPoseBatch, resolveVtlPose, vtlPoseKey, type PoseRequest } from '@/data/vtl-pose-client';
import { currentLocale, t } from '@/i18n';
import { readAnatomyDisplay } from '@/styles/anatomy-appearance';
import { defaultTractParams, tractRecordToArray19 } from '@/stores/workbench';
import { readVisualLaneHidden, stageAudioSettings, stageLayer, type NleClip } from './nle-timeline';
import { visualSynthesisMotion } from './stage-audio';
import { renderStageTract3DSnapshot, type StageTract3DViewAngle } from './stage-tract-3d';
import { readStageCinemaConfig } from './stage-fx';
import { figuraRollNotes, paintFiguraTract, FIGURA_2D_VIEWBOX, FIGURA_SPEECH_2D_VIEWBOX, type FiguraTongueOverlay } from './stage-figura';
import { hasSpokenSyllables } from './stage-figura-speech';

export type StageTractDimension = '2d' | '3d';
export type StageTractHeadMode = 'head' | 'none';
export type { StageTract3DViewAngle };

export interface StageTractViewConfig {
  dimension: StageTractDimension;
  headMode: StageTractHeadMode;
  view3dAngle: StageTract3DViewAngle;
  yawDeg: number;
  pitchDeg: number;
}

export const DEFAULT_STAGE_TRACT_VIEW: Readonly<StageTractViewConfig> = {
  dimension: '2d',
  headMode: 'none',
  view3dAngle: 'sagittal-cut',
  yawDeg: 0,
  pitchDeg: 0,
};

export const TRACT_3D_ANGLE_OPTIONS: ReadonlyArray<{ value: StageTract3DViewAngle; label: string }> = [
  { value: 'sagittal-cut', get label() { return t('studio.tract.angle.sagittalCut'); } },
  { value: 'three-quarter', get label() { return t('studio.tract.angle.threeQuarter'); } },
  { value: 'side-profile', get label() { return t('studio.tract.angle.sideProfile'); } },
  { value: 'full-head', get label() { return t('studio.tract.angle.fullHead'); } },
];

/**
 * Full-head anatomical viewBox matching Synth (`语音合成`) head silhouette (`registered-head.json`:
 * x in [-14.45, +7.88], y_math in [-10.45 (bust collar), +17.09 (crown)] -> y_svg in [-17.85, +11.10]).
 */
export const STAGE_HEAD_2D_VIEWBOX = { x: -15.35, y: -17.85, w: 24.15, h: 28.95 } as const;
/** Compact floating oral/pharynx/glottis viewBox when head silhouette is hidden (`headMode === 'none'`). */
export const STAGE_ORAL_2D_VIEWBOX = { x: -4.4, y: -2.65, w: 12.8, h: 12.1 } as const;

export function readStageTractViewConfig(layer: VisualLayer | undefined): StageTractViewConfig {
  const raw = layer?.keys?.tract_view?.[0]?.frame;
  if (!raw) return { ...DEFAULT_STAGE_TRACT_VIEW };
  try {
    const parsed = JSON.parse(raw) as Partial<StageTractViewConfig>;
    const angle = TRACT_3D_ANGLE_OPTIONS.some(o => o.value === parsed.view3dAngle)
      ? parsed.view3dAngle!
      : DEFAULT_STAGE_TRACT_VIEW.view3dAngle;
    return {
      dimension: parsed.dimension === '3d' ? '3d' : '2d',
      headMode: parsed.headMode === 'head'
        ? 'head'
        : parsed.headMode === 'none'
          ? 'none'
          : DEFAULT_STAGE_TRACT_VIEW.headMode,
      view3dAngle: angle,
      yawDeg: typeof parsed.yawDeg === 'number' && Number.isFinite(parsed.yawDeg)
        ? Math.max(-65, Math.min(65, Math.round(parsed.yawDeg)))
        : 0,
      pitchDeg: typeof parsed.pitchDeg === 'number' && Number.isFinite(parsed.pitchDeg)
        ? Math.max(-25, Math.min(25, Math.round(parsed.pitchDeg)))
        : 0,
    };
  } catch {
    return { ...DEFAULT_STAGE_TRACT_VIEW };
  }
}

export function stageTractViewKeys(cfg: StageTractViewConfig): VisualLayerKeyframe[] {
  return [{ t_smp: 0, frame: JSON.stringify(cfg) }];
}

export const TRACT_STYLE_OPTIONS: { value: TractRenderStyle; label: string }[] = [
  { value: 'natural', get label() { return t('studio.tract.style.natural'); } }, { value: 'ink', get label() { return t('studio.tract.style.ink'); } },
  { value: 'oil', get label() { return t('studio.tract.style.oil'); } }, { value: 'watercolor', get label() { return t('studio.tract.style.watercolor'); } },
  { value: 'pastel', get label() { return t('studio.tract.style.pastel'); } }, { value: 'sketch', get label() { return t('studio.tract.style.sketch'); } },
];

const filters = {
  ink: { saturation: '.07', slope: 1.32, lift: -.11, grain: .40, frequency: '.42 .76', blend: 'multiply' },
  oil: { saturation: '1.32', slope: 1.21, lift: -.07, grain: .47, frequency: '.12 .42', blend: 'soft-light' },
  watercolor: { saturation: '.84', slope: .72, lift: .24, grain: .38, frequency: '.28 .49', blend: 'multiply' },
  pastel: { saturation: '.63', slope: .74, lift: .22, grain: .50, frequency: '.66', blend: 'soft-light' },
  sketch: { saturation: '0', slope: .92, lift: .13, grain: .65, frequency: '.26 .96', blend: 'multiply' },
} as const;
const SVG = 'http://www.w3.org/2000/svg';
const svgSerializer = typeof XMLSerializer !== 'undefined' ? new XMLSerializer() : null;
const cache = new Map<string, Promise<StageAnatomy>>();
const export2dCache = new Map<string, Promise<StageAnatomy>>();
const cache3d = new Map<string, Promise<StageAnatomy>>();
const monitorContourCache = new Map<string, PaintableTractFrame>();
const monitorContourInflight = new Map<string, Promise<PaintableTractFrame>>();
let export3dReuseCanvas: HTMLCanvasElement | null = null;
const MAX_2D_CACHE_ENTRIES = 320;
const MAX_EXPORT_2D_CACHE_ENTRIES = 64;
const MAX_3D_CACHE_ENTRIES = 24;
const MAX_MONITOR_CONTOUR_CACHE = 480;
const MAX_CONTOUR_BATCH_CHUNK = 48;
export const STAGE_MONITOR_FPS = 25;
const MONITOR_STEP_SMP = Math.round(SAMPLE_RATE_HZ / STAGE_MONITOR_FPS);
const MONITOR_PREFETCH_WINDOW = 25;
const MONITOR_LOOKAHEAD_TRIGGER = 8;
const uneditedAnchor = tractRecordToArray19(defaultTractParams());

export function clearExportStageAnatomyCache(): void {
  export2dCache.clear();
}

function isRetryableContourError(code: string | undefined): boolean {
  return code !== 'validation_error' && code !== 'out_of_range' && code !== 'unsupported';
}

function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
export interface StageAnatomy {
  image: HTMLImageElement | HTMLCanvasElement;
  bounds: { x: number; y: number; width: number; height: number };
}

function applyMaterial(svg: SVGSVGElement, style: TractRenderStyle) {
  if (style === 'natural' || !(style in filters)) return;
  const { saturation, slope, lift, grain, frequency, blend } = filters[style];
  const nodes = [...svg.childNodes].filter(node => !(node instanceof SVGDefsElement));
  const label = document.createElementNS(SVG, 'g');
  label.setAttribute('filter', 'url(#stage-tract-material)');
  label.append(...nodes);
  const defs = document.createElementNS(SVG, 'defs');
  const transfer = ['R','G','B'].map(c => '<feFunc' + c + ' type="linear" slope="' + slope + '" intercept="' + lift + '"/>').join('');
  defs.innerHTML = `<filter id="stage-tract-material" color-interpolation-filters="sRGB">
    <feColorMatrix type="saturate" values="${saturation}"/>
    <feComponentTransfer result="base">${transfer}</feComponentTransfer>
    <feTurbulence type="fractalNoise" baseFrequency="${frequency}" numOctaves="3" seed="17" result="pigment"/>
    <feColorMatrix in="pigment" type="saturate" values="0"/>
    <feComponentTransfer result="grain"><feFuncA type="linear" slope="${grain}"/></feComponentTransfer>
    <feBlend in="base" in2="grain" mode="${blend}" result="colored"/>
    <feComposite in="colored" in2="SourceAlpha" operator="in"/>
  </filter>`;
  svg.append(defs, label);
}

export interface StageAnatomy2DOptions {
  showHead?: boolean;
  bustBase?: boolean;
  monitor?: boolean;
  /** Figura stage look: Figure-2 pale head silhouette with accurate sagittal anatomy. */
  figura?: boolean;
  /** Figura speech mode: enlarged portrait crop filling the left column. */
  figuraSpeech?: boolean;
  /** Figura speech mode: show velopharyngeal open/closed status badge in the lower-left neck. */
  velumBadge?: boolean;
  /** Multi-voice Figura chorus: primary voice tongue accent / tint / edge colors. */
  tongueAccent?: string;
  tongueTint?: string;
  tongueEdge?: string;
  /** Multi-voice Figura chorus: secondary co-singing tongues rendered inside the same head. */
  overlayTongues?: readonly FiguraTongueOverlay[];
  /** Extra cache-key discriminator when chorus voice colors or overlay frames vary. */
  chorusCacheKey?: string;
}

export function stageAnatomy(
  frame: PaintableTractFrame | (() => Promise<PaintableTractFrame>),
  style: TractRenderStyle,
  id: string,
  opts: StageAnatomy2DOptions = {},
) {
  const showHead = opts.showHead !== false;
  const bustBase = opts.bustBase !== false;
  const figura = opts.figura === true;
  const figuraSpeech = figura && opts.figuraSpeech === true;
  const velumBadge = figura && opts.velumBadge === true;
  const rasterWidth = opts.monitor ? 540 : 1000;
  const appearance = readAnatomyDisplay().key;
  const key = JSON.stringify([
    id,
    figura ? (figuraSpeech ? (velumBadge ? `figura-speech-vb-${currentLocale.value}` : 'figura-speech') : 'figura') : style,
    appearance,
    showHead ? 'head' : 'none',
    bustBase ? 'bust' : 'raw',
    rasterWidth,
    opts.chorusCacheKey ?? '',
  ]);
  const targetCache = opts.monitor ? cache : export2dCache;
  const maxEntries = opts.monitor ? MAX_2D_CACHE_ENTRIES : MAX_EXPORT_2D_CACHE_ENTRIES;
  const reused = targetCache.get(key);
  if (reused) return reused;
  const pending = (async (): Promise<StageAnatomy> => {
    const resolved = typeof frame === 'function' ? await frame() : frame;
    if (readAnatomyDisplay().key !== appearance) {
      targetCache.delete(key);
      return stageAnatomy(resolved, style, id, opts);
    }
    const svg = document.createElementNS(SVG, 'svg');
    if (figura) {
      paintFiguraTract(svg, resolved, figuraSpeech ? FIGURA_SPEECH_2D_VIEWBOX : FIGURA_2D_VIEWBOX, {
        showVelumBadge: velumBadge,
        tongueAccent: opts.tongueAccent,
        tongueTint: opts.tongueTint,
        tongueEdge: opts.tongueEdge,
        overlayTongues: opts.overlayTongues,
      });
    } else {
      const viewBox = showHead ? STAGE_HEAD_2D_VIEWBOX : STAGE_ORAL_2D_VIEWBOX;
      paintReferenceFrame(svg, resolved, { controls: false, showHead, bustBase, viewBox });
      applyMaterial(svg, style);
    }
    const { x, y, width, height } = svg.viewBox.baseVal;
    svg.setAttribute('width', String(rasterWidth));
    svg.setAttribute('height', String(Math.round((rasterWidth * height) / width)));
    const serialized = svgSerializer ? svgSerializer.serializeToString(svg) : new XMLSerializer().serializeToString(svg);
    const svgFile = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgFile);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      return { image, bounds: { x, y, width, height } };
    } finally { URL.revokeObjectURL(url); }
  })().catch(error => { targetCache.delete(key); throw error; });
  targetCache.set(key, pending);
  if (targetCache.size > maxEntries) targetCache.delete(targetCache.keys().next().value!);
  return pending;
}

export function stagePhraseId(clip: NleClip, clips: readonly NleClip[], fallback?: string) {
  return clip.phraseId ?? clips.find(item => item.id === clip.linkedAudioId)?.phraseId ?? fallback;
}

function storeMonitorContour(poseKey: string, frame: PaintableTractFrame): void {
  if (monitorContourCache.has(poseKey)) monitorContourCache.delete(poseKey);
  monitorContourCache.set(poseKey, frame);
  if (monitorContourCache.size > MAX_MONITOR_CONTOUR_CACHE) {
    monitorContourCache.delete(monitorContourCache.keys().next().value!);
  }
}

interface ClipPoseSample {
  input: PoseRequest;
  local: number;
  poseKey: string;
  speaker: string;
}

function resolveClipPoseAt(
  project: VcProject,
  clip: NleClip,
  clips: readonly NleClip[],
  sample: number,
  draft?: { segmentId: string; params: number[] },
  phraseFallback?: string,
): { pose: ClipPoseSample; needsPresetPreload: boolean } {
  const local = sample - clip.startSmp + clip.sourceStartSmp;
  const linked = clips.find(item => item.id === clip.linkedAudioId);
  const phrase = project.clips[stagePhraseId(clip, clips, phraseFallback) ?? ''];
  const trackVoice = linked && stageAudioSettings(project).find(track => track.id === linked.track)?.voiceId;
  const speaker = project.voices[trackVoice ?? phrase?.voice_id ?? '']?.speaker ?? 'JD2';
  const frames = clip.poseFrames ?? linked?.poseFrames ?? [];
  const range = clip.sourceLength ?? linked?.sourceLength ?? (phrase ? phrase.end_smp - phrase.start_smp : clip.endSmp - clip.startSmp);
  const motion = visualSynthesisMotion(project, clips, clip, phraseFallback ?? '');
  const frame = motion
    ? interpolateTrackFrame(motion.frames, (local - motion.sourceOriginSmp) / motion.sourceLengthSmp)
    : interpolateTrackFrame(frames, (local - (phrase?.start_smp ?? 0)) / Math.max(1, range));
  const segment = phrase?.syllable_order.flatMap(id => phrase.syllables[id]?.segments ?? [])
    .find(item => item.start_smp <= local && local < item.end_smp);
  const preset = getFullPoseForIpa(segment?.ipa ?? 'ə', undefined, speaker);
  const anchor = segment?.params;
  const explicit = anchor?.length === 19 && anchor.some(value => value !== 0) &&
    anchor.some((value, index) => Math.abs(value - uneditedAnchor[index]) > 1e-4) ? anchor : undefined;
  const editing = segment && draft?.segmentId === segment.id;
  const useExplicit = Boolean(explicit && !motion);
  const params = (editing ? draft.params : undefined) ?? (useExplicit ? explicit : undefined) ?? frame?.params
    ?? explicit ?? preset.params19;
  const frameActive = Boolean(frame && !editing && !useExplicit);
  const resolvedExtras = cloneTractExtras(
    frameActive
      ? DEFAULT_TRACT_EXTRAS
      : segment ? extractSegmentExtras(segment, speaker) : preset.extras,
  );
  if (frameActive && frame) {
    if (typeof frame.larynx_height === 'number' && Number.isFinite(frame.larynx_height)) {
      resolvedExtras.larynx_height = frame.larynx_height;
    }
    if (typeof frame.manual_root === 'boolean') {
      resolvedExtras.manual_root = frame.manual_root;
    }
  }
  const input: PoseRequest = {
    speaker,
    section_count: 65,
    params,
    ...resolvedExtras,
  };
  return {
    pose: { input, local, poseKey: vtlPoseKey(input), speaker },
    needsPresetPreload: !frame,
  };
}

interface ContourFetchOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  maxAttempts?: number;
}

async function fetchSingleSpeakerContoursChunk(
  chunk: ClipPoseSample[],
  options: ContourFetchOptions = {},
): Promise<Map<string, PaintableTractFrame>> {
  const speaker = chunk[0].input.speaker;
  const maxAttempts = Math.max(1, Math.min(6, options.maxAttempts ?? 3));
  const timeoutMs = Math.max(3_000, options.timeoutMs ?? 15_000);
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    options.signal?.throwIfAborted();
    try {
      const res = await defaultVtlTransport.requestBatchContours<VtlBatchContoursResponse>(
        {
          speaker,
          poses: chunk.map(item => item.input.params),
          with_resonances: false,
          lip_width_frames: chunk.map(item => item.input.lip_width),
          larynx_height_frames: chunk.map(item => item.input.larynx_height),
          manual_root_frames: chunk.map(item => item.input.manual_root),
          tongue_shape_frames: chunk.map(item => item.input.tongue_shape),
          lip_shape_frames: chunk.map(item => item.input.lip_shape),
        },
        { signal: options.signal, timeoutMs },
      );
      if (res.ok) {
        const data = res.value;
        if (!data.items?.length || !data.parts || !data.part_sizes) {
          lastError = new Error(t('studio.tract.errNoContour'));
        } else {
          const out = new Map<string, PaintableTractFrame>();
          chunk.forEach((entry, idx) => {
            const item = data.items[idx];
            if (!item) return;
            const params = [...entry.input.params];
            item.lm.forEach((value, lmIdx) => { params[8 + lmIdx] = value; });
            const built: PaintableTractFrame = {
              t_s: entry.local / SAMPLE_RATE_HZ,
              params,
              contours: splitM27TractParts(item.pts, data.parts, data.part_sizes),
              nasal_area_cm2: item.nasal,
            };
            storeMonitorContour(entry.poseKey, built);
            out.set(entry.poseKey, built);
          });
          return out;
        }
      } else {
        lastError = new Error(res.error.hint || t('studio.tract.errNoContour'));
        if (!isRetryableContourError(res.error.code)) throw lastError;
      }
    } catch (error) {
      if (options.signal?.aborted) throw error;
      lastError = error instanceof Error ? error : new Error(String(error));
    }
    if (attempt < maxAttempts - 1) {
      await waitWithSignal(250 * 2 ** attempt, options.signal);
    }
  }
  throw lastError ?? new Error(t('studio.tract.errNoContour'));
}

async function fetchMonitorContoursBatch(
  batch: ClipPoseSample[],
  options: ContourFetchOptions = {},
): Promise<Map<string, PaintableTractFrame>> {
  const unique: ClipPoseSample[] = [];
  const seen = new Set<string>();
  for (const item of batch) {
    if (seen.has(item.poseKey)) continue;
    seen.add(item.poseKey);
    unique.push(item);
  }
  if (!unique.length) return new Map();

  const bySpeaker = new Map<string, ClipPoseSample[]>();
  for (const item of unique) {
    let list = bySpeaker.get(item.speaker);
    if (!list) {
      list = [];
      bySpeaker.set(item.speaker, list);
    }
    list.push(item);
  }

  const out = new Map<string, PaintableTractFrame>();
  for (const list of bySpeaker.values()) {
    for (let offset = 0; offset < list.length; offset += MAX_CONTOUR_BATCH_CHUNK) {
      options.signal?.throwIfAborted();
      const chunk = list.slice(offset, offset + MAX_CONTOUR_BATCH_CHUNK);
      const chunkMap = await fetchSingleSpeakerContoursChunk(chunk, options);
      for (const [k, v] of chunkMap) out.set(k, v);
    }
  }
  return out;
}

function prefetchMonitorWindow(
  project: VcProject,
  clip: NleClip,
  clips: readonly NleClip[],
  startSample: number,
  style: TractRenderStyle,
  showHead: boolean,
  draft?: { segmentId: string; params: number[] },
  phraseFallback?: string,
  warmRaster = false,
  figura = false,
  figuraSpeech = false,
  velumBadge = false,
): Promise<Map<string, PaintableTractFrame>> | null {
  const quantizedStart = Math.max(clip.startSmp, Math.floor(startSample / MONITOR_STEP_SMP) * MONITOR_STEP_SMP);
  const toFetch: ClipPoseSample[] = [];
  const seen = new Set<string>();
  let speakerFilter = '';
  for (let i = 0; i < MONITOR_PREFETCH_WINDOW; i++) {
    const s = quantizedStart + i * MONITOR_STEP_SMP;
    if (s >= clip.endSmp) break;
    const { pose } = resolveClipPoseAt(project, clip, clips, s, draft, phraseFallback);
    if (!speakerFilter) speakerFilter = pose.speaker;
    if (pose.speaker !== speakerFilter) break;
    if (monitorContourCache.has(pose.poseKey) || monitorContourInflight.has(pose.poseKey) || seen.has(pose.poseKey)) {
      continue;
    }
    seen.add(pose.poseKey);
    toFetch.push(pose);
  }
  if (!toFetch.length) return null;
  const batchPromise = fetchMonitorContoursBatch(toFetch);
  for (const entry of toFetch) {
    const single = batchPromise.then(map => {
      const frame = map.get(entry.poseKey);
      if (!frame) throw new Error(t('studio.tract.errNoContour'));
      return frame;
    }).finally(() => {
      if (monitorContourInflight.get(entry.poseKey) === single) {
        monitorContourInflight.delete(entry.poseKey);
      }
    });
    monitorContourInflight.set(entry.poseKey, single);
    if (warmRaster) {
      // Pre-rasterize upcoming frames asynchronously while the previous frames play.
      void single.then(frame => stageAnatomy(frame, style, 'contour/' + entry.poseKey, {
        showHead, bustBase: true, monitor: true, figura, figuraSpeech, velumBadge,
      })).catch(() => {});
    }
  }
  return batchPromise;
}

async function monitorContour(
  input: PoseRequest,
  sample: number,
  poseKey = vtlPoseKey(input),
  options: ContourFetchOptions = {},
): Promise<PaintableTractFrame> {
  const cached = monitorContourCache.get(poseKey);
  if (cached) return cached;
  const inflight = monitorContourInflight.get(poseKey);
  if (inflight) {
    try {
      return await inflight;
    } catch (error) {
      if (options.signal?.aborted) throw error;
    }
  }
  const map = await fetchMonitorContoursBatch([{ input, local: sample, poseKey, speaker: input.speaker }], options);
  const frame = map.get(poseKey);
  if (!frame) throw new Error(t('studio.tract.errNoContour'));
  return frame;
}

/**
 * Batch-prefetch vocal tract contours (2D) or full VTL poses (3D) for an upcoming offline video
 * export window so `drawScene` hits memory cache instead of issuing per-frame HTTP requests.
 */
export async function prefetchStageExportPoses(
  project: VcProject,
  clipId: string,
  clips: readonly NleClip[],
  samples: readonly number[],
  options: { signal?: AbortSignal } = {},
): Promise<void> {
  if (!samples.length) return;
  const tract = stageLayer(project, 'v1');
  if (!tract?.visible) return;
  const hiddenLanes = readVisualLaneHidden(tract);
  const v1All = clips.filter(c => c.track === 'v1' && !hiddenLanes.has(c.visualLane ?? 0));
  if (!v1All.length) return;

  const viewCfg = readStageTractViewConfig(tract);
  const speakersToPreload = new Set<string>();
  for (const t of samples) {
    for (const clip of v1All) {
      if (clip.startSmp > t || t >= clip.endSmp) continue;
      const resolved = resolveClipPoseAt(project, clip, clips, t, undefined, clipId);
      if (resolved.needsPresetPreload) speakersToPreload.add(resolved.pose.speaker);
    }
  }
  if (speakersToPreload.size) {
    await Promise.all([...speakersToPreload].map(sp => preloadPtbIpaPresets(sp)));
  }

  const missing2d: ClipPoseSample[] = [];
  const seen2d = new Set<string>();
  const missing3d: PoseRequest[] = [];
  const seen3d = new Set<string>();
  for (const t of samples) {
    for (const clip of v1All) {
      if (clip.startSmp > t || t >= clip.endSmp) continue;
      const { pose } = resolveClipPoseAt(project, clip, clips, t, undefined, clipId);
      const is3d = viewCfg.dimension === '3d' && !pose.speaker.endsWith('-2D');
      if (is3d) {
        if (seen3d.has(pose.poseKey) || getCachedVtlPose(pose.input)) continue;
        seen3d.add(pose.poseKey);
        missing3d.push(pose.input);
      } else {
        if (seen2d.has(pose.poseKey) || monitorContourCache.has(pose.poseKey)) continue;
        seen2d.add(pose.poseKey);
        missing2d.push(pose);
      }
    }
  }

  if (missing2d.length) {
    await fetchMonitorContoursBatch(missing2d, {
      signal: options.signal,
      timeoutMs: 25_000,
      maxAttempts: 4,
    });
  }
  if (missing3d.length) {
    await prefetchVtlPoseBatch(missing3d, {
      signal: options.signal,
      maxBatchSize: 24,
      timeoutMs: 25_000,
      retries: 4,
    });
  }
}

export async function stageClipAnatomy(project: VcProject, clip: NleClip, clips: readonly NleClip[], sample: number,
  style: TractRenderStyle, draft?: { segmentId: string; params: number[] }, phraseFallback?: string, monitor = false, signal?: AbortSignal) {
  const initial = resolveClipPoseAt(project, clip, clips, sample, draft, phraseFallback);
  if (initial.needsPresetPreload) {
    await preloadPtbIpaPresets(initial.pose.speaker);
  }
  const { input, local, poseKey, speaker } = initial.needsPresetPreload
    ? resolveClipPoseAt(project, clip, clips, sample, draft, phraseFallback).pose
    : initial.pose;

  const viewCfg = readStageTractViewConfig(stageLayer(project, 'v1'));
  const showHead = viewCfg.headMode !== 'none';
  const cinema = readStageCinemaConfig(project);
  const figura = cinema.look === 'figura';
  const phrase = project.clips[stagePhraseId(clip, clips, phraseFallback) ?? ''];
  const hasV0Video = Boolean(
    stageLayer(project, 'v0')?.visible
    && clips.some(c => c.track === 'v0' && c.startSmp <= sample && sample < c.endSmp && c.assetId),
  );
  const figuraSpeech = figura && !hasV0Video && cinema.speechStage
    && figuraRollNotes(phrase).length <= 1 && hasSpokenSyllables(phrase);
  const velumBadge = figuraSpeech && cinema.velumBadge;

  // 3D spatial vocal tract + Synth head model (requires non-planar 3D speaker & VTL pose meshes)
  if (viewCfg.dimension === '3d' && !speaker.endsWith('-2D')) {
    const appearance = readAnatomyDisplay().key;
    const render3d = async (reuseCanvas?: HTMLCanvasElement): Promise<StageAnatomy> => {
      const source = await resolveVtlPose(input, {
        signal,
        timeoutMs: monitor ? 12_000 : 25_000,
        retries: monitor ? 2 : 4,
      });
      const state = (source?.state as Record<string, any> | undefined) ?? source;
      if (state && Array.isArray(state.meshes) && state.meshes.length > 0) {
        const rendered = await renderStageTract3DSnapshot(
          state,
          {
            showHead,
            viewAngle: viewCfg.view3dAngle,
            yawDeg: viewCfg.yawDeg,
            pitchDeg: viewCfg.pitchDeg,
            style,
            monitor,
          },
          reuseCanvas,
        );
        if (rendered) return rendered;
      }
      // Graceful fallback to 2D Synth head silhouette when 3D meshes / WebGL are unavailable
      if (source?.contours) {
        return stageAnatomy(
          {
            t_s: local / SAMPLE_RATE_HZ,
            params: (source.limited ?? input.params) as number[],
            contours: source.contours as PaintableTractFrame['contours'],
            nasal_area_cm2: Number((source.nasal as { port_area?: number } | undefined)?.port_area ?? source.nasal_area ?? 0),
          },
          style,
          'vtl-3d-fallback/' + poseKey,
          { showHead, bustBase: true, monitor },
        );
      }
      return stageAnatomy(
        () => monitorContour(input, local, poseKey, { signal, timeoutMs: monitor ? 15_000 : 25_000, maxAttempts: monitor ? 3 : 4 }),
        style,
        'contour-3d-fallback/' + poseKey,
        { showHead, bustBase: true, monitor },
      );
    };

    // Offline frame-by-frame export reuses a single canvas directly instead of caching 100+ 4MB bitmaps
    if (!monitor) {
      if (!export3dReuseCanvas && typeof document !== 'undefined') {
        export3dReuseCanvas = document.createElement('canvas');
      }
      return render3d(export3dReuseCanvas ?? undefined);
    }

    const key3d = JSON.stringify([
      '3d',
      poseKey,
      style,
      appearance,
      viewCfg.headMode,
      viewCfg.view3dAngle,
      viewCfg.yawDeg,
      viewCfg.pitchDeg,
    ]);
    const cached3d = cache3d.get(key3d);
    if (cached3d) return cached3d;
    const pending3d = render3d().catch(error => {
      cache3d.delete(key3d);
      throw error;
    });
    cache3d.set(key3d, pending3d);
    if (cache3d.size > MAX_3D_CACHE_ENTRIES) cache3d.delete(cache3d.keys().next().value!);
    return pending3d;
  }

  if (monitor) {
    if (!monitorContourCache.has(poseKey) && !monitorContourInflight.has(poseKey)) {
      void prefetchMonitorWindow(project, clip, clips, sample, style, showHead, draft, phraseFallback, true, figura, figuraSpeech, velumBadge);
    } else {
      const lookaheadSample = sample + MONITOR_LOOKAHEAD_TRIGGER * MONITOR_STEP_SMP;
      if (lookaheadSample < clip.endSmp) {
        const ahead = resolveClipPoseAt(project, clip, clips, lookaheadSample, draft, phraseFallback).pose;
        if (!monitorContourCache.has(ahead.poseKey) && !monitorContourInflight.has(ahead.poseKey)) {
          void prefetchMonitorWindow(project, clip, clips, lookaheadSample, style, showHead, draft, phraseFallback, true, figura, figuraSpeech, velumBadge);
        }
      }
    }
    return stageAnatomy(() => monitorContour(input, local, poseKey), style, 'contour/' + poseKey, {
      showHead, bustBase: true, monitor: true, figura, figuraSpeech, velumBadge,
    });
  }
  return stageAnatomy(async () => {
    try {
      return await monitorContour(input, local, poseKey, {
        signal,
        timeoutMs: 25_000,
        maxAttempts: 4,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      const detail = error instanceof Error && error.message ? ` (${error.message})` : '';
      throw new Error(t('studio.tract.errNoContourForClip', { label: clip.label, detail }));
    }
  }, style, 'contour/' + poseKey, { showHead, bustBase: true, monitor: false, figura, figuraSpeech, velumBadge });
}

export interface StageChorusVoiceContourSpec {
  clip: NleClip;
  accent: string;
  tint: string;
  edge: string;
  opacity?: number;
}

/**
 * Multi-voice Figura Chorus anatomy renderer: resolves the primary active voice's full head
 * silhouette and overlays every co-singing voice's dorsal tongue ribbon in its own voice color
 * inside the same oral cavity (clipped cleanly outside the teeth).
 */
export async function stageChorusClipAnatomy(
  project: VcProject,
  primary: StageChorusVoiceContourSpec,
  overlays: readonly StageChorusVoiceContourSpec[],
  clips: readonly NleClip[],
  sample: number,
  style: TractRenderStyle,
  draft?: { segmentId: string; params: number[] },
  phraseFallback?: string,
  monitor = false,
  signal?: AbortSignal,
): Promise<StageAnatomy> {
  const allSpecs = [primary, ...overlays];
  const resolvedList = await Promise.all(allSpecs.map(async spec => {
    const initial = resolveClipPoseAt(project, spec.clip, clips, sample, draft, phraseFallback);
    if (initial.needsPresetPreload) {
      await preloadPtbIpaPresets(initial.pose.speaker);
    }
    const pose = initial.needsPresetPreload
      ? resolveClipPoseAt(project, spec.clip, clips, sample, draft, phraseFallback).pose
      : initial.pose;
    if (monitor) {
      if (!monitorContourCache.has(pose.poseKey) && !monitorContourInflight.has(pose.poseKey)) {
        void prefetchMonitorWindow(project, spec.clip, clips, sample, style, true, draft, phraseFallback, false, true, false, false);
      } else {
        const lookaheadSample = sample + MONITOR_LOOKAHEAD_TRIGGER * MONITOR_STEP_SMP;
        if (lookaheadSample < spec.clip.endSmp) {
          const ahead = resolveClipPoseAt(project, spec.clip, clips, lookaheadSample, draft, phraseFallback).pose;
          if (!monitorContourCache.has(ahead.poseKey) && !monitorContourInflight.has(ahead.poseKey)) {
            void prefetchMonitorWindow(project, spec.clip, clips, lookaheadSample, style, true, draft, phraseFallback, false, true, false, false);
          }
        }
      }
    }
    const frame = await monitorContour(pose.input, pose.local, pose.poseKey, {
      signal,
      timeoutMs: monitor ? 15_000 : 25_000,
      maxAttempts: monitor ? 3 : 4,
    });
    return { spec, pose, frame };
  }));

  const primaryItem = resolvedList[0];
  const overlayTongues: FiguraTongueOverlay[] = resolvedList.slice(1).map(item => ({
    frame: item.frame,
    color: item.spec.accent,
    opacity: item.spec.opacity ?? 0.88,
  }));
  const chorusCacheKey = [
    primaryItem.spec.accent,
    ...resolvedList.slice(1).map(item => `${item.spec.accent}:${item.pose.poseKey}`),
  ].join('|');

  return stageAnatomy(primaryItem.frame, style, 'chorus/' + primaryItem.pose.poseKey, {
    showHead: true,
    bustBase: true,
    monitor,
    figura: true,
    figuraSpeech: false,
    velumBadge: false,
    tongueAccent: primaryItem.spec.accent,
    tongueTint: primaryItem.spec.tint,
    tongueEdge: primaryItem.spec.edge,
    overlayTongues,
    chorusCacheKey,
  });
}
