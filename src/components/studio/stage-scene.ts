import { SAMPLE_RATE_HZ, TONIC_MIDI, type VcProject, type VisualLayer, type VisualLayerKeyframe } from '@vocalcut/core';
import {
  baseTransformKeyForLane,
  readVisualLaneHidden,
  stageLayer,
  transformKeyForLane,
  type NleClip,
  type StageTargetId,
} from './nle-timeline';
import { mediaUrl, onSessionMediaUrlReleased, sessionMedia } from './studio-media';
import { duetScenes } from './legacy-duet';
import { drawDuetScene, prepareDuetScene } from './duet-scene';
import { drawStageCaption, stageLyricTokens, type StageCaptionBounds } from './stage-caption';
import { readStageTractViewConfig, stageChorusClipAnatomy, stageClipAnatomy, stagePhraseId, type StageChorusVoiceContourSpec } from './stage-tract-renderer';
import { visualSynthesisMotion } from './stage-audio';
import { parseKeyframeEasing, resolveEasing } from './stage-motion';
import { readStageBeatGrid } from './stage-beat-sync';
import {
  drawStageLookBackdrop,
  drawStagePostPolish,
  evaluateCameraPose,
  getStageLookSpec,
  readStageCinemaConfig,
  type StageCinemaConfig,
} from './stage-fx';
import {
  computeClipTransitionState,
  readLayerTransition,
  renderWithCanvasTransition,
} from './stage-transitions';
import { drawFiguraOverview, drawFiguraPianoRoll, drawFiguraTitle, figuraKeyColumnWidth, figuraRollNotes, figuraTitleFor, FIGURA_2D_VIEWBOX, FIGURA_NOSE_X, type FiguraRollNote } from './stage-figura';
import {
  collectFiguraChorusVoices,
  drawFiguraChorusHud,
  drawFiguraChorusLyrics,
  drawFiguraChorusOverview,
  drawFiguraChorusPianoRoll,
  resolveChorusLyricState,
} from './stage-figura-chorus';
import { drawFiguraSpeechStage, resolveFiguraStageMode } from './stage-figura-speech';
import { resolveStageSpeechDisplay } from './stage-speech-label';
import { t as tr } from '@/i18n';

const figuraNotesCache = new WeakMap<object, FiguraRollNote[]>();
function cachedFiguraNotes(phrase: VcProject['clips'][string] | undefined): FiguraRollNote[] {
  if (!phrase) return [];
  let notes = figuraNotesCache.get(phrase);
  if (!notes) { notes = figuraRollNotes(phrase); figuraNotesCache.set(phrase, notes); }
  return notes;
}

export const MOVIE_WIDTH = 1920, MOVIE_HEIGHT = 1080;
export type ActorId = 'v1' | 'v2' | 'v3';
export interface Transform { x: number; y: number; scale: number; opacity: number }
export interface StageCaptionFxConfig {
  karaokeFill: boolean;
  strokeEnabled: boolean;
  strokeColor: string;
  shadowEnabled: boolean;
  customColors: boolean;
}
export const DEFAULT_SUBTITLE_CAPTION_FX: Readonly<StageCaptionFxConfig> = {
  karaokeFill: false,
  strokeEnabled: true,
  strokeColor: '#090d16',
  shadowEnabled: true,
  customColors: true,
};
export interface SceneOptions {
  overlay?: boolean;
  monitor?: boolean;
  tractDraft?: { segmentId: string; params: number[] };
  laneOverrides?: Partial<Record<ActorId, Record<number, Transform>>>;
  videoFrame?: CanvasImageSource | null;
  cinemaOverride?: StageCinemaConfig;
  signal?: AbortSignal;
  onSubtitleBounds?: (bounds: StageCaptionBounds[]) => void;
  onTractBounds?: (bounds: StageCaptionBounds[]) => void;
  onTitleBounds?: (bounds: StageCaptionBounds | null) => void;
}
export const DEFAULT_TRANSFORMS: Record<ActorId, Transform> = {
  v1: { x: 25, y: 50, scale: 1.35, opacity: 1 },
  v2: { x: 82, y: 72, scale: .92, opacity: 1 },
  v3: { x: 56, y: 76.5, scale: .7, opacity: 1 },
};
export function sourceTime(c: NleClip, t: number) { return t - c.startSmp + c.sourceStartSmp; }
export function activeClip(clips: readonly NleClip[], track: StageTargetId, t: number) {
  let active: NleClip | undefined;
  for (const clip of clips) {
    if (clip.track === track && clip.startSmp <= t && t < clip.endSmp &&
      (clip.visualLane ?? 0) >= (active?.visualLane ?? 0)) active = clip;
  }
  return active;
}
export function hasLaneTransformOverride(layer: VisualLayer | undefined, lane = 0): boolean {
  if (!layer || lane <= 0) return false;
  return Boolean(layer.keys?.[transformKeyForLane(lane)]?.length || layer.keys?.[baseTransformKeyForLane(lane)]?.length);
}
export function baseLayerTransform(layer: VisualLayer | undefined, id: ActorId, lane = 0): Transform {
  const defaults = DEFAULT_TRANSFORMS[id];
  const laneBase = lane > 0 ? layer?.keys?.[baseTransformKeyForLane(lane)]?.[0] : undefined;
  const base = laneBase ?? layer?.keys?.base_transform?.[0];
  return { x: base?.x ?? defaults.x, y: base?.y ?? defaults.y, scale: base?.scale ?? defaults.scale,
    opacity: base?.opacity ?? defaults.opacity };
}

export function transformAt(layer: VisualLayer, id: ActorId, t: number, lane = 0): Transform {
  const useLane = lane > 0 && hasLaneTransformOverride(layer, lane);
  const fallback = baseLayerTransform(layer, id, useLane ? lane : 0);
  const rawKeys = useLane ? layer.keys?.[transformKeyForLane(lane)] : layer.keys?.transform;
  const keys = [...(rawKeys ?? [])].sort((a, b) => (a.t_smp ?? 0) - (b.t_smp ?? 0));
  const rightIndex = keys.findIndex(k => (k.t_smp ?? 0) > t);
  const a = keys[rightIndex < 0 ? keys.length - 1 : Math.max(0, rightIndex - 1)];
  const b = rightIndex < 0 ? a : keys[rightIndex];
  if (!a || !b) return { ...fallback };
  const rawMix = Math.max(0, Math.min(1, (t - (a.t_smp ?? 0)) / Math.max(1, (b.t_smp ?? 0) - (a.t_smp ?? 0))));
  const ease = a === b ? 'linear' : parseKeyframeEasing(b.frame);
  const mix = resolveEasing(ease)(rawMix);
  function value(key: keyof Transform) {
    const av = a[key] ?? fallback[key], bv = b[key] ?? fallback[key];
    return av + mix * (bv - av);
  }
  return { x: value('x'), y: value('y'), scale: value('scale'), opacity: value('opacity') };
}

export function readSubtitleCaptionFx(layer: VisualLayer | undefined): StageCaptionFxConfig {
  const raw = layer?.keys?.caption_fx?.[0]?.frame;
  if (!raw) return { ...DEFAULT_SUBTITLE_CAPTION_FX };
  try {
    const parsed = JSON.parse(raw) as Partial<StageCaptionFxConfig>;
    return {
      karaokeFill: typeof parsed.karaokeFill === 'boolean' ? parsed.karaokeFill : DEFAULT_SUBTITLE_CAPTION_FX.karaokeFill,
      strokeEnabled: typeof parsed.strokeEnabled === 'boolean' ? parsed.strokeEnabled : DEFAULT_SUBTITLE_CAPTION_FX.strokeEnabled,
      strokeColor: typeof parsed.strokeColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.strokeColor)
        ? parsed.strokeColor : DEFAULT_SUBTITLE_CAPTION_FX.strokeColor,
      shadowEnabled: parsed.shadowEnabled !== false,
      customColors: typeof parsed.customColors === 'boolean' ? parsed.customColors : DEFAULT_SUBTITLE_CAPTION_FX.customColors,
    };
  } catch {
    return { ...DEFAULT_SUBTITLE_CAPTION_FX };
  }
}

export function subtitleCaptionFxKeys(cfg: StageCaptionFxConfig): VisualLayerKeyframe[] {
  const isDefault = cfg.karaokeFill === DEFAULT_SUBTITLE_CAPTION_FX.karaokeFill
    && cfg.strokeEnabled === DEFAULT_SUBTITLE_CAPTION_FX.strokeEnabled
    && cfg.shadowEnabled === DEFAULT_SUBTITLE_CAPTION_FX.shadowEnabled
    && cfg.customColors === DEFAULT_SUBTITLE_CAPTION_FX.customColors
    && cfg.strokeColor.toLowerCase() === DEFAULT_SUBTITLE_CAPTION_FX.strokeColor.toLowerCase();
  return isDefault ? [] : [{ t_smp: 0, frame: JSON.stringify(cfg) }];
}

export function readSubtitleKaraokeFill(layer: VisualLayer | undefined): boolean {
  return readSubtitleCaptionFx(layer).karaokeFill;
}

const images = new Map<string, Promise<HTMLImageElement>>();
const videos = new Map<string, Promise<HTMLVideoElement>>();
let fontsReadyResolved = false;
function ensureStageFontsReady(): Promise<unknown> | void {
  if (fontsReadyResolved || typeof document === 'undefined' || !document.fonts?.ready) return;
  // Canvas text does not trigger lazy web-font loading; request the bundled lyric / title serif explicitly.
  return Promise.all([
    document.fonts.load('700 40px "VC Noto Serif SC"', '声形').catch(() => []),
    document.fonts.load('900 40px "VC Noto Serif SC"', '声形').catch(() => []),
    document.fonts.load('700 20px "VC Noto Sans SC"', '声形').catch(() => []),
    document.fonts.load('400 24px "VC Chao Tone"', '˥˧').catch(() => []),
  ]).then(() => document.fonts.ready).then(() => { fontsReadyResolved = true; });
}
onSessionMediaUrlReleased(url => {
  images.delete(url);
  const pendingVideo = videos.get(url);
  if (pendingVideo) {
    videos.delete(url);
    void pendingVideo.then(el => {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }).catch(() => {});
  }
});

export function releaseStageVideoCache(): void {
  for (const [, pendingVideo] of videos) {
    void pendingVideo.then(el => {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }).catch(() => {});
  }
  videos.clear();
}

function decodeImage(src: string) {
  const image = new Image();
  image.src = src;
  return image.decode().then(() => image);
}
function spriteImage(url: string) {
  let image = images.get(url);
  if (!image) {
    image = decodeImage(url).catch(err => {
      if (images.get(url) === image) images.delete(url);
      throw err;
    });
    images.set(url, image);
    if (images.size > 48) {
      const oldest = images.keys().next().value;
      if (oldest !== undefined) images.delete(oldest);
    }
  }
  return image;
}
function loadOffscreenVideo(url: string): Promise<HTMLVideoElement> {
  let pending = videos.get(url);
  if (!pending) {
    pending = new Promise<HTMLVideoElement>((resolve, reject) => {
      if (typeof document === 'undefined') {
        reject(new Error(tr('studio.scene.errNoOfflineFrame')));
        return;
      }
      const el = document.createElement('video');
      el.muted = true;
      el.playsInline = true;
      el.preload = 'auto';
      const timer = window.setTimeout(() => {
        el.removeAttribute('src');
        el.load();
        reject(new Error(tr('studio.scene.errVideoTimeout')));
      }, 15000);
      const finish = () => {
        window.clearTimeout(timer);
        el.onloadeddata = el.onerror = null;
        resolve(el);
      };
      el.onloadeddata = finish;
      el.onerror = () => {
        window.clearTimeout(timer);
        el.onloadeddata = el.onerror = null;
        reject(new Error(tr('studio.scene.errVideoDecode')));
      };
      el.src = url;
    }).catch(err => {
      if (videos.get(url) === pending) videos.delete(url);
      throw err;
    });
    videos.set(url, pending);
    if (videos.size > 6) {
      const oldest = videos.keys().next().value;
      if (oldest !== undefined) {
        const old = videos.get(oldest);
        videos.delete(oldest);
        void old?.then(el => { el.pause(); el.removeAttribute('src'); el.load(); }).catch(() => {});
      }
    }
  }
  return pending;
}

async function seekOffscreenVideo(el: HTMLVideoElement, targetSec: number): Promise<void> {
  const maxSec = Number.isFinite(el.duration) && el.duration > 0 ? Math.max(0, el.duration - 0.01) : targetSec;
  const clamped = Math.max(0, Math.min(maxSec, targetSec));
  if (Math.abs(el.currentTime - clamped) <= 0.002 && el.readyState >= 2) return;
  await new Promise<void>(resolve => {
    const timer = window.setTimeout(() => {
      el.removeEventListener('seeked', onDone);
      resolve();
    }, 3000);
    const onDone = () => {
      window.clearTimeout(timer);
      el.removeEventListener('seeked', onDone);
      resolve();
    };
    el.addEventListener('seeked', onDone, { once: true });
    el.currentTime = clamped;
  });
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  w: number,
  h: number,
  opacity: number,
  scale: number,
): void {
  if (srcW <= 0 || srcH <= 0 || opacity <= 0) return;
  const cover = Math.max(w / srcW, h / srcH);
  const drawW = srcW * cover;
  const drawH = srcH * cover;
  ctx.save();
  ctx.globalAlpha *= Math.max(0, Math.min(1, opacity));
  ctx.translate(w / 2, h / 2);
  ctx.scale(scale, scale);
  ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

function mergeBoundsByClip(list: readonly StageCaptionBounds[]): StageCaptionBounds[] {
  const byKey = new Map<string, StageCaptionBounds>();
  const unkeyed: StageCaptionBounds[] = [];
  for (const item of list) {
    if (!item.clipId) {
      unkeyed.push(item);
      continue;
    }
    const prev = byKey.get(item.clipId);
    if (!prev) {
      byKey.set(item.clipId, { ...item });
    } else {
      prev.left = Math.min(prev.left, item.left);
      prev.top = Math.min(prev.top, item.top);
      prev.right = Math.max(prev.right, item.right);
      prev.bottom = Math.max(prev.bottom, item.bottom);
    }
  }
  return [...byKey.values(), ...unkeyed];
}

export function visualLimit(project: VcProject, clips: readonly NleClip[]) {
  const duet = duetScenes.get(project.id);
  if (project.id.startsWith('duet_') && !duet) return tr('studio.scene.errRelinkDuet');
  const rendered = new Set((['v0', 'v1', 'v2', 'v3'] as const).map(track => stageLayer(project, track)?.id));
  const extra = Object.values(project.layers).find(layer => layer.visible && !rendered.has(layer.id));
  if (extra) return tr('studio.scene.errExtraLayer', { id: extra.id });
  const v0Hidden = readVisualLaneHidden(stageLayer(project, 'v0'));
  const v2Hidden = readVisualLaneHidden(stageLayer(project, 'v2'));
  for (const clip of clips) {
    if (clip.track === 'v0' && stageLayer(project, 'v0')?.visible && !v0Hidden.has(clip.visualLane ?? 0) && clip.assetId) {
      const asset = project.assets[clip.assetId];
      if (!asset || !mediaUrl(asset)) return tr('studio.scene.errRelinkVideo', { label: clip.label });
    }
    if (clip.track === 'v2' && stageLayer(project, 'v2')?.visible && !v2Hidden.has(clip.visualLane ?? 0) && !(duet && clip.duetLayer)) {
      const asset = project.assets[clip.assetId || ''];
      if (!asset || !mediaUrl(asset)) return tr('studio.scene.errRelinkImage', { label: clip.label });
      const builtinStill = /^\/(?:assets|prewarm)\/.*\.(?:png|jpe?g|webp)$/i.test(asset.path);
      if (!builtinStill && !/\.jpe?g$/i.test(asset.path) && !sessionMedia.get(asset.id)?.stillImage) {
        return tr('studio.scene.errStaticImageOnly', { label: clip.label });
      }
    }
  }
  return '';
}
export async function prepareScene(project: VcProject, clips: readonly NleClip[]) {
  const duet = duetScenes.get(project.id);
  if (duet) await prepareDuetScene(duet);
  const v0Hidden = readVisualLaneHidden(stageLayer(project, 'v0'));
  if (stageLayer(project, 'v0')?.visible) {
    for (const c of clips.filter(c => c.track === 'v0' && c.assetId && !v0Hidden.has(c.visualLane ?? 0))) {
      const url = mediaUrl(project.assets[c.assetId!]);
      if (url) await loadOffscreenVideo(url);
    }
  }
  const v2Hidden = readVisualLaneHidden(stageLayer(project, 'v2'));
  for (const c of clips.filter(c => c.track === 'v2' && stageLayer(project, 'v2')?.visible && !v2Hidden.has(c.visualLane ?? 0))) {
    const url = mediaUrl(project.assets[c.assetId || '']);
    if (url) await spriteImage(url);
  }
  await document.fonts.ready;
}
export interface MultiTractPlacement {
  cx: number;
  cy: number;
  width: number;
  height: number;
}

/**
 * Compute non-overlapping, in-bounds canvas placement for one vocal tract among `count > 1`
 * simultaneously visible V1 clips without custom per-lane transforms.
 */
export function resolveMultiTractPlacement(options: {
  w: number;
  h: number;
  ratio: number;
  index: number;
  count: number;
  figuraBand: 'speech' | 'chorus' | 'none';
  v1Untouched: boolean;
  baseTransform: { x: number; y: number; scale: number };
}): MultiTractPlacement {
  const { w, h, ratio, index, count, figuraBand, v1Untouched, baseTransform } = options;
  const safeRatio = Math.max(0.25, ratio);
  const safeCount = Math.max(1, count);

  if (v1Untouched && figuraBand !== 'none') {
    const slotH = h / safeCount;
    const maxW = figuraBand === 'speech' ? w * 0.34 : w * 0.28;
    const height = Math.min(slotH * (figuraBand === 'speech' ? 1 : 0.94), maxW / safeRatio);
    const width = height * safeRatio;
    const cx = figuraBand === 'speech' ? width / 2 : Math.max(width / 2 + 8, w * 0.14);
    const cy = (index + 0.5) * slotH;
    return { cx, cy, width, height };
  }

  const width = Math.min(0.62 * w, 0.74 * h * safeRatio) * Math.min(1, 1.6 / safeCount);
  const height = width / safeRatio;
  const renderedHalfW = (width * Math.max(0.1, baseTransform.scale)) / 2;
  const minCx = Math.min(w / 2, renderedHalfW);
  const maxCx = Math.max(w / 2, w - renderedHalfW);
  const rawCx = v1Untouched
    ? w * ((index + 0.5) / safeCount)
    : w * baseTransform.x / 100 + w * ((index + 0.5) / safeCount - 0.5);
  const cx = Math.max(minCx, Math.min(maxCx, rawCx));
  const cy = h * baseTransform.y / 100;
  return { cx, cy, width, height };
}

export async function drawScene(canvas: HTMLCanvasElement, project: VcProject, clipId: string, clips: readonly NleClip[], t: number,
  overrides?: Partial<Record<ActorId, Transform>>, isCurrent = () => true, options: SceneOptions = {}) {
  const duet = duetScenes.get(project.id);
  if (duet) {
    const placement = (['v1', 'v2', 'v3'] as const).map(track => {
      const layer = stageLayer(project, track);
      return overrides?.[track] ?? (layer ? transformAt(layer, track, t) : DEFAULT_TRANSFORMS[track]);
    });
    return drawDuetScene(canvas, project, duet, clips, t, { v1: placement[0], v2: placement[1], v3: placement[2] }, isCurrent, options);
  }
  const bg = stageLayer(project, 'v0'), tract = stageLayer(project, 'v1'), sprite = stageLayer(project, 'v2'), sub = stageLayer(project, 'v3');
  const hiddenMap = {
    v0: readVisualLaneHidden(bg),
    v1: readVisualLaneHidden(tract),
    v2: readVisualLaneHidden(sprite),
    v3: readVisualLaneHidden(sub),
  };
  const playing = (track: StageTargetId) => clips
    .filter(c => c.track === track && c.startSmp <= t && t < c.endSmp &&
      (track !== 'v0' && track !== 'v1' && track !== 'v2' && track !== 'v3' || !hiddenMap[track].has(c.visualLane ?? 0)))
    .sort((a, b) => (a.visualLane ?? 0) - (b.visualLane ?? 0));
  const v0Active = bg?.visible ? playing('v0').at(-1) : undefined;
  const v0VideoUrl = v0Active?.assetId ? mediaUrl(project.assets[v0Active.assetId]) : undefined;
  const v1Clips = tract?.visible ? playing('v1') : [];
  const v2LaneMap = new Map<number, NleClip>();
  if (!options.overlay && sprite?.visible) {
    for (const clip of playing('v2')) v2LaneMap.set(clip.visualLane ?? 0, clip);
  }
  const v2Entries = [...v2LaneMap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, clip]) => ({ clip, url: mediaUrl(project.assets[clip.assetId || '']) }))
    .filter((entry): entry is { clip: NleClip; url: string } => Boolean(entry.url));

  const resolveOfflineVideo = async (): Promise<HTMLVideoElement | null> => {
    if (!v0VideoUrl || !v0Active || options.videoFrame || options.monitor) return null;
    try {
      const el = await loadOffscreenVideo(v0VideoUrl);
      await seekOffscreenVideo(el, sourceTime(v0Active, t) / SAMPLE_RATE_HZ);
      return el;
    } catch {
      return null;
    }
  };

  const cinema = options.cinemaOverride ?? readStageCinemaConfig(project);
  const firstChorusPhrase = clips
    .filter(c => c.track === 'v1' || c.track === 'v3')
    .map(c => {
      const pid = stagePhraseId(c, clips, clipId);
      return pid ? project.clips[pid] : undefined;
    })
    .find(p => p?.source?.score_tonic);
  const chorusTonicKey = firstChorusPhrase?.source?.score_tonic;
  const chorusTonicMidi = chorusTonicKey && chorusTonicKey in TONIC_MIDI
    ? TONIC_MIDI[chorusTonicKey as keyof typeof TONIC_MIDI]
    : TONIC_MIDI.C3;
  const chorusVoices = !options.overlay && cinema.look === 'figura' && cinema.pianoRoll && !v0VideoUrl
    ? collectFiguraChorusVoices(project, clips, clipId, t, {
      v1Hidden: hiddenMap.v1,
      v3Hidden: hiddenMap.v3,
      v1Visible: Boolean(tract?.visible),
      v3Visible: Boolean(sub?.visible),
      keyLabel: cinema.rollKeyLabel,
      tonicMidi: chorusTonicMidi,
    })
    : [];
  const isFiguraChorus = chorusVoices.length >= 2;
  const v1ViewCfg = readStageTractViewConfig(tract);
  const hasCustomV1ChorusLane = Boolean(
    tract && chorusVoices.some(v => {
      const lane = v.activeV1Clip?.visualLane ?? 0;
      return lane > 0 && (hasLaneTransformOverride(tract, lane) || Boolean(options.laneOverrides?.v1?.[lane]));
    }),
  );
  const useLayeredChorusTract = Boolean(
    isFiguraChorus && tract?.visible && v1ViewCfg.dimension !== '3d' && !hasCustomV1ChorusLane && v1Clips.length > 0,
  );

  const loadV1Tissue = async () => {
    if (!v1Clips.length || !tract) return [];
    if (useLayeredChorusTract) {
      const voicesWithV1 = chorusVoices.filter(v => Boolean(v.activeV1Clip));
      if (voicesWithV1.length) {
        const activeSinging = voicesWithV1.filter(v => v.isSinging);
        const primaryVoice = activeSinging[0] ?? voicesWithV1[0];
        const secondaryVoices = activeSinging.slice(1);
        const toSpec = (v: typeof primaryVoice, opacity = 0.9): StageChorusVoiceContourSpec => ({
          clip: v.activeV1Clip!,
          accent: v.color.accent,
          tint: v.color.tint,
          edge: v.color.edge,
          opacity,
        });
        const art = await stageChorusClipAnatomy(
          project,
          toSpec(primaryVoice, 0.96),
          secondaryVoices.map(v => toSpec(v, 0.88)),
          clips,
          t,
          tract.tract_render_style ?? 'natural',
          options.tractDraft,
          clipId,
          options.monitor,
          options.signal,
        );
        return [{ clip: primaryVoice.activeV1Clip!, art }];
      }
    }
    return Promise.all(v1Clips.map(async clip => ({
      clip,
      art: await stageClipAnatomy(project, clip, clips, t,
        tract.tract_render_style ?? 'natural', options.tractDraft, clipId, options.monitor, options.signal),
    })));
  };

  const [tissue, spriteImages, offlineVideo] = await Promise.all([
    loadV1Tissue(),
    v2Entries.length ? Promise.all(v2Entries.map(async entry => ({
      clip: entry.clip,
      img: await spriteImage(entry.url),
    }))) : [],
    resolveOfflineVideo(),
    ensureStageFontsReady(),
  ]);
  if (!isCurrent()) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(tr('studio.scene.errCanvas2d'));
  const w = MOVIE_WIDTH, h = MOVIE_HEIGHT;
  ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, w, h);

  const lookSpec = getStageLookSpec(cinema.look);
  const beatGrid = readStageBeatGrid(project);
  const totalSec = Math.max(0.5, ...clips.map(c => c.endSmp)) / SAMPLE_RATE_HZ;
  const tSec = Math.max(0, t) / SAMPLE_RATE_HZ;
  const camera = evaluateCameraPose(cinema, tSec, totalSec, beatGrid);

  if (!options.overlay) {
    ctx.fillStyle = '#10171b';
    ctx.fillRect(0, 0, w, h);
  }

  // Apply global cinema camera transform to backdrop + V0 video + V1 + V2
  ctx.save();
  if (camera.scale !== 1 || camera.rotDeg !== 0 || camera.txPx !== 0 || camera.tyPx !== 0) {
    ctx.translate(w / 2 + camera.txPx, h / 2 + camera.tyPx);
    if (camera.rotDeg !== 0) ctx.rotate((camera.rotDeg * Math.PI) / 180);
    ctx.scale(camera.scale, camera.scale);
    ctx.translate(-w / 2, -h / 2);
  }

  const hasAnyV0Video = clips.some(c => c.track === 'v0' && Boolean(c.assetId));
  const bgTransform = bg?.keys?.transform?.[0];
  const bgOpacity = bgTransform?.opacity ?? 1;
  const bgScale = bgTransform?.scale ?? 1;
  const activeFiguraSource = v1Clips[0] ?? (sub?.visible ? playing('v3')[0] : undefined);
  const activeFiguraPhraseId = activeFiguraSource ? stagePhraseId(activeFiguraSource, clips, clipId) : undefined;
  const activeFiguraPhrase = activeFiguraPhraseId ? project.clips[activeFiguraPhraseId] : undefined;
  const activeFiguraNotes = activeFiguraSource ? cachedFiguraNotes(activeFiguraPhrase) : [];
  const figuraMode = options.overlay
    ? 'none'
    : resolveFiguraStageMode(cinema, activeFiguraPhrase, Boolean(v0VideoUrl), activeFiguraNotes.length);

  let titleBounds: StageCaptionBounds | null = null;
  if (!options.overlay && bg?.visible && (v0Active || !hasAnyV0Video || figuraMode !== 'none')) {
    drawStageLookBackdrop(ctx, w, h, cinema, v0VideoUrl ? 1 : bgOpacity, v0VideoUrl ? 1 : bgScale, tSec);
    if (cinema.look === 'figura' && !v0VideoUrl) {
      const fallbackClip = v1Clips[0]
        ?? playing('v3')[0]
        ?? clips.find(c => c.track === 'v1' || c.track === 'v3' || c.track === 'a1' || c.track === 'a2');
      const speechMeta = activeFiguraSource?.speechMeta ?? fallbackClip?.speechMeta;
      const fallbackPhraseId = fallbackClip ? stagePhraseId(fallbackClip, clips, clipId) : undefined;
      const fallbackPhrase = activeFiguraPhrase ?? (fallbackPhraseId ? project.clips[fallbackPhraseId] : undefined);
      const speechDisplay = resolveStageSpeechDisplay(fallbackPhrase, activeFiguraSource ?? fallbackClip);
      const resolvedTitle = figuraTitleFor(
        project,
        cinema.lookTitle,
        speechDisplay.shortTitle || fallbackClip?.label || '',
      );
      titleBounds = drawFiguraTitle(ctx, w, h, resolvedTitle, {
        seal: cinema.lookSeal || speechMeta?.seal || '',
        category: speechMeta?.category || '',
        speechLayout: figuraMode === 'speech',
        titleScale: cinema.lookTitleScale,
      });
    }
    if (v0VideoUrl) {
      const videoSource = options.videoFrame ?? offlineVideo;
      if (videoSource) {
        const srcW = videoSource instanceof HTMLVideoElement ? videoSource.videoWidth : Number((videoSource as HTMLCanvasElement).width || 0);
        const srcH = videoSource instanceof HTMLVideoElement ? videoSource.videoHeight : Number((videoSource as HTMLCanvasElement).height || 0);
        if (srcW > 0 && srcH > 0) {
          drawCoverImage(ctx, videoSource, srcW, srcH, w, h, bgOpacity, bgScale);
        }
      }
    }
  }
  options.onTitleBounds?.(titleBounds);

  function position(id: ActorId, layer: VisualLayer, lane = 0) {
    const laneOverride = options.laneOverrides?.[id]?.[lane];
    const hasCustomLane = lane > 0 && (Boolean(laneOverride) || hasLaneTransformOverride(layer, lane));
    const tr = laneOverride ?? (lane === 0 ? overrides?.[id] : undefined) ?? transformAt(layer, id, t, hasCustomLane ? lane : 0);
    ctx!.translate(w * tr.x / 100, h * tr.y / 100);
    ctx!.scale(tr.scale, tr.scale);
    ctx!.globalAlpha *= tr.opacity;
    return hasCustomLane;
  }

  const v1TransCfg = readLayerTransition(tract);
  const tractBounds: StageCaptionBounds[] = [];
  const v1Untouched = Boolean(
    tract
    && !overrides?.v1
    && !tract.keys?.transform?.length
    && !tract.keys?.base_transform?.length,
  );
  if (tract) tissue.forEach(({ clip, art: { image, bounds } }, index) => {
    const lane = clip.visualLane ?? 0;
    const trans = computeClipTransitionState(t, clip.startSmp, clip.endSmp, v1TransCfg);
    renderWithCanvasTransition(ctx, w, h, trans, () => {
      ctx.save();
      const customLane = hasLaneTransformOverride(tract, lane) || Boolean(options.laneOverrides?.v1?.[lane]);
      const multiple = tissue.length > 1 && !customLane;
      const ratio = bounds.width / bounds.height;
      const autoSpeechPortrait = figuraMode === 'speech' && !multiple && !customLane && v1Untouched;
      if (autoSpeechPortrait) {
        const height = h;
        const width = height * ratio;
        ctx.translate(width / 2, h / 2);
        ctx.drawImage(image, -width / 2, -height / 2, width, height);
        const m = ctx.getTransform();
        const corners = [
          new DOMPoint(-width / 2, -height / 2),
          new DOMPoint(width / 2, -height / 2),
          new DOMPoint(-width / 2, height / 2),
          new DOMPoint(width / 2, height / 2),
        ].map(pt => pt.matrixTransform(m));
        tractBounds.push({
          left: Math.min(...corners.map(pt => pt.x)) / ctx.canvas.width,
          right: Math.max(...corners.map(pt => pt.x)) / ctx.canvas.width,
          top: Math.min(...corners.map(pt => pt.y)) / ctx.canvas.height,
          bottom: Math.max(...corners.map(pt => pt.y)) / ctx.canvas.height,
          clipId: clip.id,
        });
      } else if (multiple) {
        const tr = overrides?.v1 ?? transformAt(tract, 'v1', t, 0);
        const figuraBand = figuraMode === 'speech' ? 'speech' : isFiguraChorus ? 'chorus' : 'none';
        const placed = resolveMultiTractPlacement({
          w,
          h,
          ratio,
          index,
          count: tissue.length,
          figuraBand,
          v1Untouched,
          baseTransform: tr,
        });
        ctx.translate(placed.cx, placed.cy);
        const appliedScale = v1Untouched && figuraBand !== 'none' ? 1 : tr.scale;
        ctx.scale(appliedScale, appliedScale);
        ctx.globalAlpha *= tr.opacity;
        ctx.drawImage(image, -placed.width / 2, -placed.height / 2, placed.width, placed.height);
        const m = ctx.getTransform();
        const corners = [
          new DOMPoint(-placed.width / 2, -placed.height / 2),
          new DOMPoint(placed.width / 2, -placed.height / 2),
          new DOMPoint(-placed.width / 2, placed.height / 2),
          new DOMPoint(placed.width / 2, placed.height / 2),
        ].map(pt => pt.matrixTransform(m));
        tractBounds.push({
          left: Math.min(...corners.map(pt => pt.x)) / ctx.canvas.width,
          right: Math.max(...corners.map(pt => pt.x)) / ctx.canvas.width,
          top: Math.min(...corners.map(pt => pt.y)) / ctx.canvas.height,
          bottom: Math.max(...corners.map(pt => pt.y)) / ctx.canvas.height,
          clipId: clip.id,
        });
      } else {
        position('v1', tract, lane);
        const width = Math.min(.62 * w, .74 * h * ratio);
        const height = width / ratio;
        ctx.drawImage(image, -width / 2, -height / 2, width, height);
        const m = ctx.getTransform();
        const corners = [
          new DOMPoint(-width / 2, -height / 2),
          new DOMPoint(width / 2, -height / 2),
          new DOMPoint(-width / 2, height / 2),
          new DOMPoint(width / 2, height / 2),
        ].map(pt => pt.matrixTransform(m));
        tractBounds.push({
          left: Math.min(...corners.map(pt => pt.x)) / ctx.canvas.width,
          right: Math.max(...corners.map(pt => pt.x)) / ctx.canvas.width,
          top: Math.min(...corners.map(pt => pt.y)) / ctx.canvas.height,
          bottom: Math.max(...corners.map(pt => pt.y)) / ctx.canvas.height,
          clipId: clip.id,
        });
      }
      ctx.restore();
    }, 101 + index * 31);
  });
  options.onTractBounds?.(mergeBoundsByClip(tractBounds));

  const v2TransCfg = readLayerTransition(sprite);
  if (spriteImages.length && sprite) {
    spriteImages.forEach(({ clip, img }, index) => {
      const lane = clip.visualLane ?? 0;
      const trans = computeClipTransitionState(t, clip.startSmp, clip.endSmp, v2TransCfg);
      renderWithCanvasTransition(ctx, w, h, trans, () => {
        ctx.save();
        const customLane = hasLaneTransformOverride(sprite, lane) || Boolean(options.laneOverrides?.v2?.[lane]);
        if (spriteImages.length > 1 && !customLane) ctx.translate(w * ((index + .5) / spriteImages.length - .5) * 0.45, 0);
        position('v2', sprite, lane);
        const width = w * .19, height = width * img.height / img.width;
        ctx.drawImage(img, -width / 2, -height / 2, width, height);
        ctx.restore();
      }, 211 + index * 37);
    });
  }
  ctx.restore(); // End global camera group (keeps V3 subtitles anchored cleanly inside safe margin)

  // Figura look: automatic middle band — multi-voice chorus stage, solo piano roll, or speech poster
  let handledChorusSubtitles = false;
  if (!options.overlay && isFiguraChorus) {
    const noseFrac = (FIGURA_NOSE_X - FIGURA_2D_VIEWBOX.x) / FIGURA_2D_VIEWBOX.w;
    const faceRight = tractBounds.length
      ? Math.max(...tractBounds.map(b => b.left + (b.right - b.left) * noseFrac)) * w
      : w * .28;
    const right = w * .885 - h * .19 - 24;
    const left = Math.min(right - 560, Math.max(w * .18, faceRight + 24));
    const rollW = right - left;
    const chorusPitch = { keyLabel: cinema.rollKeyLabel, tonicMidi: chorusTonicMidi };
    drawFiguraChorusPianoRoll(ctx, chorusVoices, t, SAMPLE_RATE_HZ, { x: left, y: h * .05, w: rollW, h: h * .53 }, 6, chorusPitch);

    const hasCustomV3ChorusLane = Boolean(
      sub && playing('v3').some(c => {
        const lane = c.visualLane ?? 0;
        return lane > 0 && (hasLaneTransformOverride(sub, lane) || Boolean(options.laneOverrides?.v3?.[lane]));
      }),
    );
    if (!hasCustomV3ChorusLane) {
      const lyricState = resolveChorusLyricState(chorusVoices);
      drawFiguraChorusLyrics(
        ctx,
        lyricState,
        chorusVoices,
        { x: left, y: h * .615, w: rollW, h: h * .255 },
        Boolean(sub?.visible),
      );
      handledChorusSubtitles = true;
    }

    const keyCol = figuraKeyColumnWidth(rollW, chorusPitch) + 6;
    drawFiguraChorusOverview(ctx, chorusVoices, t, SAMPLE_RATE_HZ, { x: left + keyCol, y: h * .902, w: rollW - keyCol, h: h * .052 }, 6);
    drawFiguraChorusHud(ctx, chorusVoices, w, h);
  } else if (!options.overlay && activeFiguraSource && activeFiguraPhrase) {
    if (figuraMode === 'singing' && activeFiguraNotes.length > 1) {
      // Start the band just in front of the face (nose tip), wherever the head has been moved.
      const noseFrac = (FIGURA_NOSE_X - FIGURA_2D_VIEWBOX.x) / FIGURA_2D_VIEWBOX.w;
      const faceRight = tractBounds.length
        ? Math.max(...tractBounds.map(b => b.left + (b.right - b.left) * noseFrac)) * w
        : w * .28;
      const right = w * .885 - h * .19 - 24;
      const left = Math.min(right - 560, Math.max(w * .18, faceRight + 24));
      const rollW = right - left;
      const tonic = activeFiguraPhrase.source?.score_tonic;
      const pitch = {
        refHz: project.voices[activeFiguraPhrase.voice_id ?? '']?.f0_ref_hz ?? 220,
        tonicMidi: tonic && tonic in TONIC_MIDI ? TONIC_MIDI[tonic as keyof typeof TONIC_MIDI] : TONIC_MIDI.C3,
        keyLabel: cinema.rollKeyLabel,
      };
      const local = sourceTime(activeFiguraSource, t);
      drawFiguraPianoRoll(ctx, activeFiguraNotes, local, SAMPLE_RATE_HZ, { x: left, y: h * .05, w: rollW, h: h * .53 }, 6, pitch);
      // Whole-phrase overview along the bottom edge, aligned to the piano roll grid below the subtitle band
      const keyCol = figuraKeyColumnWidth(rollW, pitch) + 6;
      drawFiguraOverview(ctx, activeFiguraNotes, local, SAMPLE_RATE_HZ, { x: left + keyCol, y: h * .91, w: rollW - keyCol, h: h * .042 }, 6);
    } else if (figuraMode === 'speech') {
      const faceRight = tractBounds.length
        ? Math.max(...tractBounds.map(b => b.right)) * w
        : w * .36;
      const hasCategory = Boolean(activeFiguraSource.speechMeta?.category);
      const right = Math.round(w * .908 - h * .125 - (hasCategory ? 48 : 26));
      const left = Math.round(Math.min(right - 640, Math.max(w * .36, faceRight + 14)));
      const motion = visualSynthesisMotion(project, clips, activeFiguraSource, clipId);
      const linkedAudio = clips.find(c => c.id === activeFiguraSource.linkedAudioId);
      const transferredRows = linkedAudio?.assetId ? sessionMedia.get(linkedAudio.assetId)?.transferred?.rowsPa : undefined;
      const m27RowsPa = motion?.m27RowsPa ?? activeFiguraSource.m27RowsPa ?? linkedAudio?.m27RowsPa ?? transferredRows;
      drawFiguraSpeechStage(ctx, {
        project,
        phrase: activeFiguraPhrase,
        clip: activeFiguraSource,
        localSmp: sourceTime(activeFiguraSource, t),
        box: { x: left, y: 40, w: Math.max(560, right - left), h: h - 76 },
        cinema,
        m27RowsPa,
        sourceLengthSmp: motion?.sourceLengthSmp ?? activeFiguraSource.sourceLength ?? linkedAudio?.sourceLength,
      });
    }
  }

  const v3TransCfg = readLayerTransition(sub);
  const captionFx = readSubtitleCaptionFx(sub);
  const subtitles: StageCaptionBounds[] = [];
  if (sub?.visible && !handledChorusSubtitles) {
    const rawStyle = sub.style;
    const size = rawStyle?.font_size_px ?? 34;
    // Automatically adapt default subtitle polarity on light stage backdrops (paper/porcelain/sand)
    // unless the user explicitly customized subtitle colors.
    const autoLight = !captionFx.customColors && lookSpec.light && !v0VideoUrl;
    // Figura look recolours untouched stock subtitle colours (legacy blue or initial cinema-white)
    // to its warm cream / maple-red poster palette and drops the heavy default cartoon stroke.
    const rawTextHex = (rawStyle?.text_color ?? '#eef2ff').toLowerCase();
    const rawHiHex = (rawStyle?.highlight_color ?? '#79aaff').toLowerCase();
    const untouchedStockColors = (rawTextHex === '#eef2ff' && rawHiHex === '#79aaff')
      || (rawTextHex === '#f8fafc' && rawHiHex === '#5eead4');
    const untouchedCaptionFx = !sub.keys?.caption_fx?.length;
    const figuraAuto = cinema.look === 'figura' && !v0VideoUrl
      && (!captionFx.customColors || (untouchedCaptionFx && untouchedStockColors));
    const resolvedTextColor = autoLight || figuraAuto ? lookSpec.ink : (rawStyle?.text_color ?? '#eef2ff');
    const resolvedHighlightColor = autoLight
      ? lookSpec.accent
      : figuraAuto
        ? (rawStyle?.reveal_mode === 'single_char' ? lookSpec.ink : lookSpec.accent)
        : (rawStyle?.highlight_color ?? '#79aaff');
    const style = rawStyle
      ? { ...rawStyle, text_color: resolvedTextColor, highlight_color: resolvedHighlightColor }
      : undefined;
    const strokeColor = figuraAuto && untouchedCaptionFx
      ? undefined
      : captionFx.strokeEnabled
        ? captionFx.strokeColor
        : (v0VideoUrl ? 'rgba(6,10,18,0.82)' : undefined);
    const strokeWidth = strokeColor ? Math.max(2, size * 0.11) : 0;
    const shadow = captionFx.shadowEnabled
      ? (autoLight ? 'rgba(255,255,255,0.45)' : figuraAuto && untouchedCaptionFx ? 'rgba(6,10,22,0.48)' : 'rgba(4,8,16,0.75)')
      : undefined;
    const captionLanes = new Map<number, NleClip>();
    for (const clip of playing('v3')) captionLanes.set(clip.visualLane ?? 0, clip);
    const v3 = [...captionLanes].sort(([a], [b]) => a - b);
    v3.forEach(([lane, clip], index) => {
      const tokens = stageLyricTokens(project.clips[stagePhraseId(clip, clips, clipId)!], sourceTime(clip, t), style?.reveal_mode, {
        startSmp: clip.sourceStartSmp, endSmp: clip.sourceStartSmp + clip.endSmp - clip.startSmp,
      }).map(token => ({
        ...token, visible: token.lit, color: token.active ? resolvedHighlightColor : resolvedTextColor,
      }));
      const trans = computeClipTransitionState(t, clip.startSmp, clip.endSmp, v3TransCfg);
      renderWithCanvasTransition(ctx, w, h, trans, () => {
        ctx.save();
        const customLane = position('v3', sub, lane);
        if (!customLane && index > 0) ctx.translate(0, -index * (size * 2.4 + 8));
        ctx.rotate((style?.tilt_deg ?? 0) * Math.PI / 180);
        const bounds = ctx.globalAlpha > 0
          ? drawStageCaption(ctx, tokens, style, size, 0, 0, {
            karaokeFill: captionFx.karaokeFill,
            strokeColor,
            strokeWidth,
            shadow,
          })
          : null;
        if (bounds) subtitles.push({ ...bounds, clipId: clip.id });
        ctx.restore();
      }, 313 + index * 41);
    });
  }
  options.onSubtitleBounds?.(mergeBoundsByClip(subtitles));

  // Film polish, rhythm FX overlays & montage outro (monitor preview == MP4/WebM export)
  if (!options.overlay) {
    drawStagePostPolish(ctx, w, h, cinema, tSec, totalSec, beatGrid);
  }
}
