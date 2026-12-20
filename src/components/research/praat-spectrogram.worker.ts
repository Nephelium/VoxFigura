import {
  applyPraatPreEmphasis,
  computePraatSpectrogramSlice,
  estimatePraatGlobalPeakDb,
} from './praat-spectrogram';
import type { SpectrogramBandwidthMode, SpectrogramMaxHz } from './timeline-tracks';

type WorkerRequest =
  | {
      type: 'source';
      sourceId: number;
      pcm: Float32Array<ArrayBuffer>;
      sampleRate: number;
      durationSec: number;
    }
  | {
      type: 'slice';
      reqId: number;
      sourceId: number;
      viewLeftPx: number;
      viewWidthPx: number;
      pxPerSec: number;
      audioOffsetSec: number;
      renderWidth: number;
      renderHeight: number;
      mode: SpectrogramBandwidthMode;
      maxHz: SpectrogramMaxHz;
      dynamicRangeDb: number;
    };

type WorkerReply = {
  reqId: number;
  sourceId: number;
  viewLeftPx: number;
  viewWidthPx: number;
  pxPerSec: number;
  width: number;
  height: number;
  levels: Uint8ClampedArray<ArrayBuffer>;
  columnMask: Uint8Array<ArrayBuffer>;
};

let activeSourceId = -1;
let preEmphPcm = new Float32Array(0);
let sampleRate = 48000;
let durationSec = 0;
const peakDbCache = new Map<string, number>();

const channel = globalThis as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(data: WorkerReply, transfer: ArrayBuffer[]): void;
};

channel.onmessage = ({ data }) => {
  if (data.type === 'source') {
    activeSourceId = data.sourceId;
    sampleRate = data.sampleRate;
    durationSec = data.durationSec;
    preEmphPcm = applyPraatPreEmphasis(data.pcm, sampleRate);
    peakDbCache.clear();
    return;
  }

  if (data.sourceId !== activeSourceId) return;
  const cacheKey = `${data.mode}:${data.maxHz}`;
  let globalPeakDb = peakDbCache.get(cacheKey);
  if (globalPeakDb === undefined) {
    globalPeakDb = estimatePraatGlobalPeakDb(preEmphPcm, sampleRate, data.mode, data.maxHz);
    peakDbCache.set(cacheKey, globalPeakDb);
  }

  const slice = computePraatSpectrogramSlice({
    pcm: preEmphPcm,
    sampleRate,
    audioDurationSec: durationSec,
    viewLeftPx: data.viewLeftPx,
    viewWidthPx: data.viewWidthPx,
    pxPerSec: data.pxPerSec,
    audioOffsetSec: data.audioOffsetSec,
    renderWidth: data.renderWidth,
    renderHeight: data.renderHeight,
    mode: data.mode,
    maxHz: data.maxHz,
    dynamicRangeDb: data.dynamicRangeDb,
    globalPeakDb,
  });

  channel.postMessage(
    {
      reqId: data.reqId,
      sourceId: data.sourceId,
      viewLeftPx: data.viewLeftPx,
      viewWidthPx: data.viewWidthPx,
      pxPerSec: data.pxPerSec,
      width: slice.width,
      height: slice.height,
      levels: slice.levels,
      columnMask: slice.columnMask,
    },
    [slice.levels.buffer, slice.columnMask.buffer],
  );
};

export {};
