import { SAMPLE_RATE_HZ, type VcProject } from '@vocalcut/core';
import type { NleClip } from './nle-timeline';
import { studioAudioContext } from './studio-media';
import { prepareScene, drawScene, MOVIE_WIDTH, MOVIE_HEIGHT, visualLimit } from './stage-scene';
import { clearExportStageAnatomyCache, prefetchStageExportPoses } from './stage-tract-renderer';
import { scheduleStageAudio, type StageAudioPart } from './stage-audio';
import type { StageExportRange } from './stage-mp4';
import { t } from '@/i18n';

export function movieFormat() {
  if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) return '';
  return ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type)) ?? '';
}

export async function recordStageMovie(project: VcProject, clipId: string, clips: NleClip[], sound: StageAudioPart[],
  signal: AbortSignal, progress: (fraction: number) => void, range?: StageExportRange) {
  const format = movieFormat(), issue = visualLimit(project,clips);
  if (issue || !format) throw new Error(issue || t('studio.movie.errNoWebm'));
  const fullEnd = Math.max(0,...clips.map(c => c.endSmp));
  if (!fullEnd) throw new Error(t('studio.movie.errEmptyTimeline'));
  const rangeStart = Math.max(0, Math.min(fullEnd, Math.round(range?.startSmp ?? 0)));
  const rangeEnd = Math.max(rangeStart, Math.min(fullEnd, Math.round(range?.endSmp ?? fullEnd)));
  const spanSmp = rangeEnd - rangeStart;
  if (spanSmp <= 0) throw new Error(t('studio.movie.errInvalidRange'));
  const context = studioAudioContext();
  await context.resume();
  const canvas = document.createElement('canvas'); canvas.width = MOVIE_WIDTH; canvas.height = MOVIE_HEIGHT;
  await prepareScene(project,clips);
  signal.throwIfAborted();
  const initialSamples: number[] = [];
  const warmCount = Math.min(30, Math.max(1, Math.ceil((spanSmp / SAMPLE_RATE_HZ) * 30)));
  for (let i = 0; i < warmCount; i++) {
    initialSamples.push(rangeStart + Math.round(i * SAMPLE_RATE_HZ / 30));
  }
  await prefetchStageExportPoses(project, clipId, clips, initialSamples, { signal });
  await drawScene(canvas,project,clipId,clips,rangeStart,undefined,() => !signal.aborted,{ signal });
  const manualFrames = typeof CanvasCaptureMediaStreamTrack !== 'undefined' && 'requestFrame' in CanvasCaptureMediaStreamTrack.prototype;
  const stream = canvas.captureStream(manualFrames ? 0 : 30);
  const videoTrack = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
  const mix = context.createMediaStreamDestination(), nodes: AudioBufferSourceNode[] = [];
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -1.5;
  limiter.knee.value = 3;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.06;
  limiter.connect(mix);
  const scopedSound = sound.flatMap(part => {
    const partEnd = part.startSmp + part.lengthSmp;
    if (partEnd <= rangeStart || part.startSmp >= rangeEnd) return [];
    const clippedStart = Math.max(rangeStart, part.startSmp);
    const clippedEnd = Math.min(rangeEnd, partEnd);
    const trimHead = clippedStart - part.startSmp;
    const clippedLen = clippedEnd - clippedStart;
    return clippedLen > 0 ? [{
      ...part,
      startSmp: clippedStart,
      offsetSmp: part.offsetSmp + trimHead,
      lengthSmp: clippedLen,
      sourceStartSmp: (part.sourceStartSmp ?? 0) + trimHead,
    }] : [];
  });
  if (scopedSound.length) stream.addTrack(mix.stream.getAudioTracks()[0]);
  const recorder = new MediaRecorder(stream,{ mimeType: format, videoBitsPerSecond: 8000000 });
  const silence = context.createConstantSource();
  silence.offset.value=0; silence.connect(mix);
  const chunks: Blob[] = [];
  let timer = 0;
  const durationSec = spanSmp / SAMPLE_RATE_HZ;
  let cleanupListeners: (() => void) | undefined;
  try {
    return await new Promise<Blob>((resolve,reject) => {
      let failed = false;
      function fail(error: Error) {
        if (failed) return;
        failed = true;
        if (recorder.state !== 'inactive') recorder.stop();
        reject(error);
      }
      const abort = () => fail(new Error(t('studio.movie.errCancelled')));
      const hidden = () => { if (document.hidden) fail(new Error(t('studio.movie.errTabHidden'))); };
      cleanupListeners = () => {
        signal.removeEventListener('abort', abort);
        document.removeEventListener('visibilitychange', hidden);
      };
      signal.addEventListener('abort',abort,{once:true});
      document.addEventListener('visibilitychange',hidden);
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = () => {
        cleanupListeners?.();
        if (!failed) {
          const blob = new Blob(chunks,{type: recorder.mimeType});
          if (blob.size) resolve(blob); else reject(new Error(t('studio.movie.errEmptyBlob')));
        }
      };
      recorder.onerror = () => fail(new Error(t('studio.movie.errEncoder')));
      recorder.start(500);
      silence.start();
      const origin = context.currentTime;
      nodes.push(...scheduleStageAudio(context, limiter, scopedSound, origin, rangeStart));
      let firstTick = true;
      let prefetchedUntilSec = warmCount / 30;
      async function tick() {
        if (failed || signal.aborted) return;
        try {
          const now = context.currentTime, elapsed = now-origin;
          if (elapsed >= durationSec) { progress(1); recorder.stop(); return; }
          if (elapsed + 0.5 >= prefetchedUntilSec && prefetchedUntilSec < durationSec) {
            const aheadStart = prefetchedUntilSec;
            const aheadEnd = Math.min(durationSec, aheadStart + 1.5);
            prefetchedUntilSec = aheadEnd;
            const aheadSamples: number[] = [];
            for (let s = aheadStart; s < aheadEnd; s += 1 / 30) {
              aheadSamples.push(rangeStart + Math.round(s * SAMPLE_RATE_HZ));
            }
            void prefetchStageExportPoses(project, clipId, clips, aheadSamples, { signal }).catch(() => {});
          }
          if (firstTick) {
            firstTick = false;
            if (manualFrames) videoTrack.requestFrame();
          } else {
            await drawScene(canvas,project,clipId,clips,rangeStart + Math.round(elapsed * SAMPLE_RATE_HZ),undefined,() => !signal.aborted && !failed,{ signal });
            if (failed) return;
            if (manualFrames) videoTrack.requestFrame();
          }
          progress(elapsed / durationSec);
          timer = window.setTimeout(() => void tick(), Math.max(1,1000/30-(context.currentTime-now)*1000));
        } catch(e) { fail(e instanceof Error ? e : new Error(t('studio.movie.errFrameRender'))); }
      }
      void tick();
    });
  } finally {
    cleanupListeners?.();
    clearTimeout(timer);
    if (recorder.state !== 'inactive') recorder.stop();
    for (const n of nodes) { try {n.stop();} catch { /* ended */ } n.disconnect(); }
    for (const track of new Set([...stream.getTracks(),...mix.stream.getTracks()])) track.stop();
    try { silence.stop(); } catch { /* not started */ }
    silence.disconnect(); limiter.disconnect(); mix.disconnect();
    clearExportStageAnatomyCache();
  }
}
