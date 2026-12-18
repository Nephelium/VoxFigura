import { SAMPLE_RATE_HZ, type VcProject } from '@vocalcut/core';
import type { NleClip } from './nle-timeline';
import { drawScene, MOVIE_HEIGHT, MOVIE_WIDTH, prepareScene, visualLimit } from './stage-scene';
import { clearExportStageAnatomyCache, prefetchStageExportPoses } from './stage-tract-renderer';
import { scheduleStageAudio, type StageAudioPart } from './stage-audio';
import { encodeWavFromAudioBuffer } from '@/components/modals/download';
import { measureAudioBufferPeak } from '@/data/voice-renderer';
import { publicAssetUrl } from '@/utils/asset-url';
import { t } from '@/i18n';

export interface StageExportRange {
  startSmp: number;
  endSmp: number;
}

export async function mixTimelineBuffer(
  sound: readonly StageAudioPart[],
  length: number,
  fromSmp = 0,
): Promise<AudioBuffer | undefined> {
  if (!sound.length || length <= 0) return;
  const toSmp = fromSmp + length;
  const scoped: StageAudioPart[] = [];
  for (const part of sound) {
    const partEnd = part.startSmp + part.lengthSmp;
    if (partEnd <= fromSmp || part.startSmp >= toSmp) continue;
    const clippedStart = Math.max(fromSmp, part.startSmp);
    const clippedEnd = Math.min(toSmp, partEnd);
    const trimHead = clippedStart - part.startSmp;
    const clippedLen = clippedEnd - clippedStart;
    if (clippedLen <= 0) continue;
    scoped.push({
      ...part,
      startSmp: clippedStart,
      offsetSmp: part.offsetSmp + trimHead,
      lengthSmp: clippedLen,
      sourceStartSmp: (part.sourceStartSmp ?? 0) + trimHead,
    });
  }
  if (!scoped.length) return;
  const mix = new OfflineAudioContext(2, length, SAMPLE_RATE_HZ);
  scheduleStageAudio(mix, mix.destination, scoped, 0, fromSmp);
  const rendered = await mix.startRendering();
  const peak = measureAudioBufferPeak(rendered);
  if (peak > 0.98) {
    const scale = 0.95 / peak;
    for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
      const samples = rendered.getChannelData(ch);
      for (let i = 0; i < samples.length; i++) samples[i] *= scale;
    }
  }
  return rendered;
}

export async function mixTimeline(sound: readonly StageAudioPart[], length: number, fromSmp = 0): Promise<Blob | undefined> {
  const rendered = await mixTimelineBuffer(sound, length, fromSmp);
  return rendered ? encodeWavFromAudioBuffer(rendered) : undefined;
}
async function checked(url: string,signal:AbortSignal,body?:Blob) {
  const r = await fetch(url,{method:'POST',body,signal});
  if (!r.ok) throw new Error((await r.json().catch(()=>({}))).hint || t('studio.mp4.errEncodeService'));
  return r;
}

async function sha256(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

class ExportResponseError extends Error {
  constructor(message: string, readonly retryable: boolean) { super(message); }
}

async function retryUpload<T>(
  url: string, signal: AbortSignal, body: Blob | undefined, waitMs: number, read: (response: Response) => Promise<T>,
): Promise<T> {
  let failure: unknown;
  for (let attempt = 0; attempt < 6; attempt++) {
    signal.throwIfAborted();
    try {
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(waitMs)]);
      const response = await fetch(url, { method: 'POST', body, signal: deadline });
      if (!response.ok) {
        const issue = await response.json().catch(() => ({}));
        throw new ExportResponseError(issue.hint || t('studio.mp4.errEncodeService'), issue.retryable === true ||
          (response.status === 500 && !issue.hint) || [408, 425, 429, 502, 503, 504].includes(response.status));
      }
      return await read(response);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof ExportResponseError && !error.retryable) throw error;
      failure = error;
      if (attempt < 5) await new Promise(resolve => setTimeout(resolve, 200 * 2 ** attempt));
    }
  }
  throw new Error(t('studio.mp4.errConnectionLost'), { cause: failure });
}

function jpeg(canvas:HTMLCanvasElement):Promise<Blob> {
  return new Promise((resolve,reject)=>canvas.toBlob(b=>b ? resolve(b) : reject(new Error(t('studio.mp4.errFrameEncode'))),'image/jpeg',.93));
}
export async function renderStageBrowserMp4(
  project: VcProject,
  clipId: string,
  clips: NleClip[],
  sound: StageAudioPart[],
  fps: 30 | 60,
  signal: AbortSignal,
  progress: (n: number) => void,
  onEncoder: (label: string) => void,
  range?: StageExportRange,
): Promise<Blob> {
  const issue = visualLimit(project, clips);
  if (issue) throw new Error(issue);
  const fullEnd = Math.max(0, ...clips.map(c => c.endSmp));
  if (!fullEnd) throw new Error(t('studio.movie.errEmptyTimeline'));
  const rangeStart = Math.max(0, Math.min(fullEnd, Math.round(range?.startSmp ?? 0)));
  const rangeEnd = Math.max(rangeStart, Math.min(fullEnd, Math.round(range?.endSmp ?? fullEnd)));
  const spanSmp = rangeEnd - rangeStart;
  if (spanSmp <= 0) throw new Error(t('studio.movie.errInvalidRange'));

  await prepareScene(project, clips);
  const audioBuffer = await mixTimelineBuffer(sound, spanSmp, rangeStart);
  signal.throwIfAborted();

  const canvas = document.createElement('canvas');
  canvas.width = MOVIE_WIDTH;
  canvas.height = MOVIE_HEIGHT;
  // Initialize 2D context once upfront with CPU-readback hint for fast BT.709 I420 conversion.
  canvas.getContext('2d', { willReadFrequently: true });

  const frames = Math.max(1, Math.ceil(spanSmp * fps / SAMPLE_RATE_HZ));
  const durationSec = spanSmp / SAMPLE_RATE_HZ;
  const PREFETCH_FRAMES = 48;
  const { encodeBrowserMp4 } = await import('@/utils/browser-mp4-encoder');

  try {
    const encoded = await encodeBrowserMp4({
      canvas,
      width: MOVIE_WIDTH,
      height: MOVIE_HEIGHT,
      fps,
      durationSec,
      totalFrames: frames,
      audioBuffer: audioBuffer ?? null,
      allowMediaRecorderFallback: false,
      requireAudioWhenProvided: Boolean(audioBuffer),
      onEncoder,
      onProgress: ratio => { progress(ratio); },
      renderFrame: async frameIdx => {
        signal.throwIfAborted();
        if (frameIdx % PREFETCH_FRAMES === 0) {
          const prefetchCount = Math.min(PREFETCH_FRAMES, frames - frameIdx);
          const prefetchSamples: number[] = [];
          for (let idx = 0; idx < prefetchCount; idx++) {
            prefetchSamples.push(rangeStart + Math.round((frameIdx + idx) * SAMPLE_RATE_HZ / fps));
          }
          await prefetchStageExportPoses(project, clipId, clips, prefetchSamples, { signal });
        }
        await drawScene(
          canvas,
          project,
          clipId,
          clips,
          rangeStart + Math.round(frameIdx * SAMPLE_RATE_HZ / fps),
          undefined,
          () => !signal.aborted,
          { signal },
        );
      },
      signal,
    });
    progress(1);
    return encoded.blob;
  } finally {
    clearExportStageAnatomyCache();
  }
}

export async function renderStageMp4(project:VcProject, clipId:string, clips:NleClip[], sound:StageAudioPart[],
  fps:30|60, signal:AbortSignal, progress:(n:number)=>void, onEncoder:(label:string)=>void, range?: StageExportRange) {
  if (__APP_STATIC_WEB__) {
    return await renderStageBrowserMp4(project, clipId, clips, sound, fps, signal, progress, onEncoder, range);
  }
  const issue = visualLimit(project,clips);
  if (issue) throw new Error(issue);
  const fullEnd = Math.max(0,...clips.map(c=>c.endSmp));
  if (!fullEnd) throw new Error(t('studio.movie.errEmptyTimeline'));
  const rangeStart = Math.max(0, Math.min(fullEnd, Math.round(range?.startSmp ?? 0)));
  const rangeEnd = Math.max(rangeStart, Math.min(fullEnd, Math.round(range?.endSmp ?? fullEnd)));
  const spanSmp = rangeEnd - rangeStart;
  if (spanSmp <= 0) throw new Error(t('studio.movie.errInvalidRange'));
  await prepareScene(project,clips);
  const mix = await mixTimeline(sound, spanSmp, rangeStart);
  signal.throwIfAborted();
  const canvas=document.createElement('canvas');
  canvas.width=MOVIE_WIDTH; canvas.height=MOVIE_HEIGHT;
  const frames=Math.max(1, Math.ceil(spanSmp*fps/SAMPLE_RATE_HZ));
  const { id, encoderLabel } = await (await checked(publicAssetUrl('/api/studio/movie?fps=' + fps), signal)).json();
  if (typeof encoderLabel === 'string') onEncoder(encoderLabel);
  const base = publicAssetUrl('/api/studio/movie/' + encodeURIComponent(id));
  const BATCH_SIZE = 12;
  const PREFETCH_FRAMES = 48;
  let pendingUpload: Promise<number> | null = null;
  try {
    // Double-buffered pipeline: prefetch VTL contours in 48-frame batches and overlap
    // rendering batch N+1 while batch N uploads & encodes in FFmpeg.
    for (let first = 0; first < frames; first += BATCH_SIZE) {
      if (first % PREFETCH_FRAMES === 0) {
        const prefetchCount = Math.min(PREFETCH_FRAMES, frames - first);
        const prefetchSamples: number[] = [];
        for (let idx = 0; idx < prefetchCount; idx++) {
          prefetchSamples.push(rangeStart + Math.round((first + idx) * SAMPLE_RATE_HZ / fps));
        }
        await prefetchStageExportPoses(project, clipId, clips, prefetchSamples, { signal });
      }
      const batch: Blob[] = [];
      const count = Math.min(BATCH_SIZE, frames - first);
      for (let offset = 0; offset < count; offset++) {
        signal.throwIfAborted();
        const frameIdx = first + offset;
        await drawScene(
          canvas,
          project,
          clipId,
          clips,
          rangeStart + Math.round(frameIdx * SAMPLE_RATE_HZ / fps),
          undefined,
          () => !signal.aborted,
          { signal },
        );
        batch.push(await jpeg(canvas));
      }
      const payload = new Blob(batch);
      const digest = await sha256(payload);
      if (pendingUpload) {
        const acked = await pendingUpload;
        progress(.96 * acked / frames);
      }
      const expected = first + count;
      const nextUpload = retryUpload(
        base + '/frames?first=' + first + '&count=' + count + '&sha256=' + digest,
        signal,
        payload,
        60000,
        async response => {
          const ack = await response.json();
          if (ack.next !== expected) throw new ExportResponseError(t('studio.mp4.errWrongFrameIndex'), false);
          return ack.next as number;
        },
      );
      // Prevent transient unhandled-rejection noise if batch N fails while batch N+1 renders.
      nextUpload.catch(() => {});
      pendingUpload = nextUpload;
    }
    if (pendingUpload) {
      const acked = await pendingUpload;
      progress(.97 * acked / frames);
    }
    const digest = mix ? '&sha256=' + await sha256(mix) : '';
    const result=await retryUpload(base+'/finish?frames='+frames+'&sound='+(mix?'1':'0')+digest,signal,mix,480000,async response => {
      const blob = await response.blob();
      if (!blob.size || !blob.type.startsWith('video/mp4')) throw new ExportResponseError(t('studio.mp4.errNoMp4Returned'), false);
      return blob;
    });
    progress(1);
    return result;
  } finally {
    if (pendingUpload) pendingUpload.catch(() => {});
    clearExportStageAnatomyCache();
    void fetch(base,{method:'DELETE'}).catch(()=>{});
  }
}
