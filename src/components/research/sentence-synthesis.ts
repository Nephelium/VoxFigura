import { MAX_SEQUENCE_SECONDS, SAMPLE_RATE_HZ, type Clip } from '@vocalcut/core';
import { partitionClipSynthesisWindows } from '@/data/sentence-compiler';
import {
  synthesisGainMode,
  voiceRenderLabels,
  voiceRenderMode,
} from '@/data/voice-renderer';
import {
  createStreamPlaybackChain,
  type SynthesisInfo,
  type SynthesizeRangeOptions,
  type WorkbenchStore,
} from '@/stores/workbench';
import type { AnnotationTractFrame } from './annotation-edit';
import { t } from '@/i18n';

const FRAME_50HZ_SMP = 960; // 20 ms @ 48 kHz

/**
 * Synthesize `[startSmp, endSmp)` of `clip`.
 * - Multi-sentence clips are partitioned across inter-sentence pauses so vocal-tract states stay isolated.
 * - Any span longer than `MAX_SEQUENCE_SECONDS` (60 s, 12,000 frames @ 200 Hz) — whether a single long
 *   sentence, imported TextGrid/recording, or unpunctuated passage — is automatically subdivided into
 *   <= 60 s windows (silence cuts with 0 overlap, continuous speech cuts with 120 ms raised-cosine
 *   crossfade), streamed sequentially, and stitched sample-accurately with no hard total-duration cap.
 */
export async function synthesizeClipBySentences(
  store: WorkbenchStore,
  clip: Clip,
  options: SynthesizeRangeOptions,
  isCurrent: () => boolean,
): Promise<AudioBuffer | null> {
  const fromSmp = Math.max(clip.start_smp, options.startSmp ?? clip.start_smp);
  const toSmp = Math.min(clip.end_smp, options.endSmp ?? clip.end_smp);
  if (toSmp <= fromSmp) return null;

  const totalDurationSmp = toSmp - fromSmp;
  const maxSingleSmp = MAX_SEQUENCE_SECONDS * SAMPLE_RATE_HZ;

  // Short audio-reconstruction return (`referenceTrack` <= 60 s) stays a single unified window;
  // overlong `referenceTrack` (> 60 s) is subdivided without sentence breaks to stay within 60 s blocks.
  const windows = partitionClipSynthesisWindows(clip, fromSmp, toSmp, {
    splitSentences: !options.referenceTrack,
    maxWindowSmp: maxSingleSmp,
  });
  if (windows.length <= 1) {
    return store.synthesizeRange({ ...options, _skipAutoWindow: true });
  }

  const totalSeconds = totalDurationSmp / SAMPLE_RATE_HZ;
  if (totalSeconds > 300) {
    const mins = Math.floor(totalSeconds / 60);
    const secs = Math.round(totalSeconds % 60);
    store.pushToast(
      t('research.synth.longWindowNotice', { mins, secs, count: windows.length }),
      'info',
      5000,
    );
  }

  const effectiveMode = options.mode ?? voiceRenderMode.value;
  const effectiveGain = options.audioGain ?? synthesisGainMode.value;

  const streamChain = options.streamPlay
    ? createStreamPlaybackChain(totalDurationSmp)
    : undefined;

  let combined: AudioBuffer | null = null;
  const mergedTractFrames: AnnotationTractFrame[] = [];
  const expectedM27Rows = Math.floor(totalDurationSmp / FRAME_50HZ_SMP);
  const mergedM27Rows: Array<number[] | undefined> = [];
  const mergedRecordedArt: NonNullable<SynthesisInfo['recordedArticulation']> = [];
  const protectedSet = new Set<string>();
  const ignoredSet = new Set<string>();
  let totalModelMs = 0;
  let hasModelMs = false;
  let totalChunks = 0;
  let totalCacheHits = 0;
  let maxWorkers = 1;
  let firstDetails: SynthesisInfo | undefined;
  let previousEndSmp = fromSmp;

  const finalizeAbortedStream = (): void => {
    if (!streamChain) return;
    streamChain.finished = true;
    if (streamChain.started) store.stopStreamPlayback(streamChain);
  };

  for (let wi = 0; wi < windows.length; wi++) {
    if (!isCurrent()) {
      finalizeAbortedStream();
      return null;
    }
    const win = windows[wi];
    const winDurSmp = win.endSmp - win.startSmp;
    const overlapLeft = wi > 0 ? Math.max(0, previousEndSmp - win.startSmp) : 0;

    if (streamChain) {
      streamChain.windowOffsetSmp = win.startSmp - fromSmp;
      streamChain.windowOverlapSmp = overlapLeft;
      streamChain.finalWindow = wi === windows.length - 1;
    }

    // Synthesize each window with `'original'` gain and normalize once across the
    // stitched utterance below so loudness stays consistent across segments.
    const audio = await store.synthesizeRange({
      ...options,
      startSmp: win.startSmp,
      endSmp: win.endSmp,
      audioGain: 'original',
      cacheWaveform: false,
      _skipAutoWindow: true,
      streamPlay: streamChain ? options.streamPlay : undefined,
      onStreamTractFrames: options.onStreamTractFrames
        ? (winFrames) => {
            const globalWinFrames = winFrames
              .map((f) => {
                const sample = win.startSmp + f.u * winDurSmp;
                return { f, sample };
              })
              .filter(({ sample }) => sample >= win.coreStartSmp && sample < win.coreEndSmp)
              .map(({ f, sample }) => ({
                ...f,
                u: Math.max(0, Math.min(1, (sample - fromSmp) / totalDurationSmp)),
              }));
            options.onStreamTractFrames?.([...mergedTractFrames, ...globalWinFrames]);
          }
        : undefined,
      streamChain,
    });
    if (!audio || !isCurrent()) {
      finalizeAbortedStream();
      return null;
    }

    if (!combined) {
      try {
        combined = new AudioBuffer({
          numberOfChannels: audio.numberOfChannels,
          sampleRate: SAMPLE_RATE_HZ,
          length: totalDurationSmp,
        });
      } catch {
        finalizeAbortedStream();
        store.pushToast(
          t('research.synth.errBufferAlloc', { mins: (totalSeconds / 60).toFixed(1) }),
          'warning',
          6000,
        );
        return null;
      }
    }

    const offset = win.startSmp - fromSmp;
    const usableOverlap = Math.min(overlapLeft, audio.length, Math.max(0, totalDurationSmp - offset));
    for (let ch = 0; ch < combined.numberOfChannels; ch++) {
      const target = combined.getChannelData(ch);
      const src = audio.getChannelData(Math.min(ch, audio.numberOfChannels - 1));
      const copyLen = Math.min(src.length, winDurSmp, Math.max(0, totalDurationSmp - offset));
      if (copyLen <= 0) continue;
      for (let i = 0; i < usableOverlap && i < copyLen; i++) {
        const weight = 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / usableOverlap);
        target[offset + i] = target[offset + i] * (1 - weight) + src[i] * weight;
      }
      if (copyLen > usableOverlap) {
        target.set(src.subarray(usableOverlap, copyLen), offset + usableOverlap);
      }
    }

    const info = store.synthesisInfo(audio);
    if (info) {
      firstDetails ??= info;
      if (typeof info.modelMs === 'number') {
        totalModelMs += info.modelMs;
        hasModelMs = true;
      }
      if (info.chunkStats) {
        totalChunks += info.chunkStats.total_chunks;
        totalCacheHits += info.chunkStats.cache_hits;
        maxWorkers = Math.max(maxWorkers, info.chunkStats.parallel_workers);
      }
      info.protectedIpaPoses?.forEach((p) => protectedSet.add(p));
      info.ignoredGeometryFields?.forEach((f) => ignoredSet.add(f));
      if (info.recordedArticulation?.length) {
        mergedRecordedArt.push(
          ...info.recordedArticulation
            .map((span) => ({
              ...span,
              start_smp: span.start_smp + offset,
              end_smp: span.end_smp + offset,
            }))
            .filter((span) => span.end_smp > win.coreStartSmp - fromSmp && span.start_smp < win.coreEndSmp - fromSmp),
        );
      }
      info.tractFrames?.forEach((frame) => {
        const globalSmp = win.startSmp + frame.u * audio.length;
        if (globalSmp >= win.coreStartSmp && globalSmp < win.coreEndSmp) {
          const u = Math.max(0, Math.min(1, (globalSmp - fromSmp) / totalDurationSmp));
          mergedTractFrames.push({ ...frame, u });
        }
      });
      info.m27RowsPa?.forEach((row, rowIdx) => {
        const globalSmp = win.startSmp + (rowIdx + 0.5) * FRAME_50HZ_SMP;
        if (globalSmp >= win.coreStartSmp && globalSmp < win.coreEndSmp) {
          const slot = Math.floor((globalSmp - fromSmp) / FRAME_50HZ_SMP);
          if (slot >= 0 && slot < expectedM27Rows) mergedM27Rows[slot] = row;
        }
      });
    }
    previousEndSmp = win.endSmp;
  }

  if (!combined || !isCurrent()) {
    finalizeAbortedStream();
    return null;
  }

  // Bridge isolated 1-frame boundary rounding slots caused when a sentence split does not fall on a 960-sample boundary.
  let validM27: number[][] | undefined;
  const filledCount = mergedM27Rows.reduce((n, row) => n + (row ? 1 : 0), 0);
  if (expectedM27Rows > 0 && filledCount > 0 && filledCount >= expectedM27Rows - windows.length * 2) {
    const dense: number[][] = new Array(expectedM27Rows);
    let lastKnown: number[] | undefined;
    for (let i = 0; i < expectedM27Rows; i++) {
      if (mergedM27Rows[i]) {
        lastKnown = mergedM27Rows[i]!;
        dense[i] = lastKnown;
      } else if (lastKnown) {
        dense[i] = [...lastKnown];
      }
    }
    let nextKnown: number[] | undefined;
    for (let i = expectedM27Rows - 1; i >= 0; i--) {
      if (dense[i]) {
        nextKnown = dense[i];
      } else if (nextKnown) {
        dense[i] = [...nextKnown];
      }
    }
    if (dense.every(Boolean)) {
      validM27 = dense;
    }
  }

  const mergedInfo: SynthesisInfo = {
    mode: firstDetails?.mode ?? effectiveMode,
    sourceBadge: firstDetails?.sourceBadge ?? voiceRenderLabels[effectiveMode],
    device: firstDetails?.device,
    voiceProfile: firstDetails?.voiceProfile,
    modelMs: hasModelMs ? Math.round(totalModelMs * 10) / 10 : firstDetails?.modelMs,
    articulationModel: firstDetails?.articulationModel,
    articulationFrames50Hz: validM27?.length ?? (mergedTractFrames.length || undefined),
    articulationSource: firstDetails?.articulationSource,
    recordedArticulation: mergedRecordedArt.length ? mergedRecordedArt : undefined,
    protectedIpaPoses: protectedSet.size ? [...protectedSet] : undefined,
    ignoredGeometryFields: ignoredSet.size ? [...ignoredSet] : undefined,
    tractFrames: mergedTractFrames.length ? mergedTractFrames : undefined,
    m27RowsPa: validM27,
    chunkStats: totalChunks > 0
      ? {
          total_chunks: totalChunks,
          cache_hits: totalCacheHits,
          parallel_workers: maxWorkers,
          wall_ms: hasModelMs ? Math.round(totalModelMs * 10) / 10 : undefined,
        }
      : firstDetails?.chunkStats,
  };

  store.registerCombinedAudio(combined, mergedInfo, {
    mode: effectiveMode,
    audioGain: effectiveGain,
    streamChain,
    applyPeakGain: effectiveGain === 'peak',
  });

  return combined;
}
