import { SAMPLE_RATE_HZ, msToSamples, type TextGridDocument } from '@vocalcut/core';
import type { M27TrajectoryAnim } from '@vocalcut/model-adapters';
import type { ReconstructionVersion } from '@/data/reconstruction-history';
import { applyPeakAudioGain, synthesisGainMode } from '@/data/voice-renderer';
import { audioBufferFile } from '@/data/workspace-transfer';
import {
  detectLeadingTrailingSilence,
  exciseAudioBufferRange,
  exciseM27TrajectoryRange,
  exciseTextGridRange,
} from './audio-cut';
import { t } from '@/i18n';

export interface ReconstructionCutMedia {
  source: Blob;
  original: Blob | null;
  grid: TextGridDocument | null;
  rows: number[][];
  m33Rows?: number[][];
  m33F0?: number[];
  m33Voiced?: number[];
  anim: M27TrajectoryAnim | null;
  outputs: { neural: Blob | null; physical: Blob | null };
}

export interface ReconstructionCutSnapshot extends ReconstructionCutMedia {
  gridName: string;
  version: ReconstructionVersion;
  device: string;
  playheadSec: number;
  viewStartSec: number;
  selectionSec: [number, number] | null;
  speaker: File | null;
  speakerChoice: string;
}

type SampleRange = readonly [startSmp: number, endSmp: number];

function cutRanges(
  audioBuffer: AudioBuffer,
  grid: TextGridDocument | null,
  selectionSec: readonly [number, number] | null,
): SampleRange[] {
  const totalSmp = Math.round(audioBuffer.duration * SAMPLE_RATE_HZ);
  if (selectionSec) {
    const toSample = (sec: number) => Math.max(0, Math.min(totalSmp, Math.round(sec * SAMPLE_RATE_HZ)));
    const from = toSample(selectionSec[0]);
    const to = toSample(selectionSec[1]);
    if (to - from < msToSamples(15)) throw new Error(t('research.recon.err.cutMinLen'));
    if (totalSmp - (to - from) < msToSamples(80)) throw new Error(t('research.recon.err.cutKeepMin'));
    return [[from, to]];
  }

  const bounds = detectLeadingTrailingSilence({ audioBuffer, grid });
  if (!bounds) return [];
  const keepEnd = Math.min(totalSmp, bounds.keepEndSmp);
  if (keepEnd - bounds.keepStartSmp < msToSamples(80)) return [];
  const ranges: SampleRange[] = [];
  if (totalSmp - keepEnd >= msToSamples(45)) ranges.push([keepEnd, totalSmp]);
  if (bounds.keepStartSmp > 0) ranges.push([0, bounds.keepStartSmp]);
  return ranges;
}

export async function prepareReconstructionCut(
  media: ReconstructionCutMedia,
  name: string,
  selectionSec: readonly [number, number] | null,
  decode: (blob: Blob) => Promise<AudioBuffer>,
) {
  const sourceBuffer = await decode(media.source);
  const ranges = cutRanges(sourceBuffer, media.grid, selectionSec);
  if (!ranges.length) return null;
  const seconds = ranges.map(([start, end]) => [start / SAMPLE_RATE_HZ, end / SAMPLE_RATE_HZ] as const);
  const cutBuffer = (buffer: AudioBuffer) => {
    const cut = seconds.reduce(
      (result, [start, end]) => exciseAudioBufferRange(result, start, end),
      buffer,
    );
    if (synthesisGainMode.value === 'peak') applyPeakAudioGain(cut);
    return cut;
  };
  const cutFile = (buffer: AudioBuffer, blob: Blob, fallbackName: string) => audioBufferFile(
    cutBuffer(buffer),
    (blob instanceof File ? blob.name : fallbackName).replace(/\.[^.]+$/, ''),
  );
  const source = cutFile(sourceBuffer, media.source, name);
  const raw = media.original;
  const [original, physical, neural] = await Promise.all([
    !raw || raw === media.source
      ? source
      : decode(raw).then((buffer) => cutFile(buffer, raw, name)),
    media.outputs.physical ? decode(media.outputs.physical).then(cutBuffer) : null,
    media.outputs.neural
      ? media.outputs.neural.arrayBuffer()
        .then((bytes) => new OfflineAudioContext(1, 1, 16000).decodeAudioData(bytes))
        .then(cutBuffer)
      : null,
  ]);
  const grid = media.grid && seconds.reduce(
    (result, [start, end]) => exciseTextGridRange(result, start, end),
    media.grid,
  );
  const trajectory = seconds.reduce(
    (result, [start, end]) => exciseM27TrajectoryRange(result.rows, result.anim, start, end),
    { rows: media.rows, anim: media.anim },
  );
  const exciseSeries = <T,>(arr: readonly T[] | undefined): T[] | undefined => {
    if (!arr || !arr.length) return undefined;
    return seconds.reduce<T[]>((acc, [start, end]) => {
      const c0 = Math.max(0, start);
      const c1 = Math.max(c0, end);
      if (c1 - c0 <= 1e-6) return [...acc];
      const kept = acc.filter((_, idx) => {
        const t = (idx + 0.5) / 50;
        return t < c0 || t >= c1;
      });
      return kept.length > 0 ? kept : [acc[0]];
    }, [...arr]);
  };
  const m33Rows = exciseSeries(media.m33Rows)?.map((r) => [...r]);
  const m33F0 = exciseSeries(media.m33F0);
  const m33Voiced = exciseSeries(media.m33Voiced);

  return {
    source,
    original,
    grid,
    ...trajectory,
    m33Rows,
    m33F0,
    m33Voiced,
    outputs: {
      physical: physical && audioBufferFile(physical, t('research.m27.verPhysical')),
      neural: neural && audioBufferFile(neural, t('research.m27.verNeural')),
    },
    playheadSec: selectionSec ? seconds[0][0] : 0,
  };
}
