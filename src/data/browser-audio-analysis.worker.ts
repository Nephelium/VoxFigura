import { browserSession, Tensor } from './browser-onnx';
import {
  computeM33LogMelMean,
  estimateFitchGieddVtln,
  speakerLogMel50Hz,
  type AnatomyVtlnMode,
} from './browser-analysis-frontends';
import { denoiseChannel48k } from './browser-dpdfnet';
import { analyzeTract50Hz, type TractAnalysis } from './browser-vox2tract';
import type { TractGuide } from './browser-guided-m27';

export interface AnalysisTasks {
  speaker: { input: { pcm: Float32Array }; result: Float32Array };
  denoise: { input: { channels: Float32Array[]; normalize: boolean }; result: Float32Array[] };
  tract: {
    input: {
      pcm: Float32Array;
      interpolatedHz: Float32Array;
      rawHz?: Float32Array;
      voicedMask?: Uint8Array;
      applyMask: boolean;
      guide?: TractGuide;
      vtlnMode?: AnatomyVtlnMode;
      melRefPcm?: Float32Array;
    };
    result: TractAnalysis;
  };
}

type RequestKind = keyof AnalysisTasks;
export type AnalysisRequest = { [K in RequestKind]: { id: number; kind: K } & AnalysisTasks[K]['input'] }[RequestKind];
export type AnalysisResponse = { id: number } & ({ result: AnalysisTasks[RequestKind]['result'] } | { error: string });

async function extractSpeaker(samples: Float32Array): Promise<Float32Array> {
  const { frames, logMel } = speakerLogMel50Hz(samples);
  const session = await browserSession('Vox2Spk-Lite');
  const input = new Tensor('float32', logMel, [1, 80, frames]);
  const { spk_emb } = await session.run({ log_mel: input }, ['spk_emb']).finally(() => input.dispose());
  const embedding = (spk_emb.data as Float32Array).slice();
  spk_emb.dispose();
  const norm = Math.sqrt(embedding.reduce((sum, value) => sum + value * value, 0));
  if (embedding.length !== 512 || !Number.isFinite(norm)) throw new Error('Vox2Spk-Lite 声纹数据无效');
  if (norm > 1e-6) for (let i = 0; i < embedding.length; i++) embedding[i] /= norm;
  return embedding;
}

async function denoise48k(channels: Float32Array[], normalize: boolean, checkpoint: () => void): Promise<Float32Array[]> {
  const clean = [];
  for (const channel of channels) clean.push(await denoiseChannel48k(channel, checkpoint));
  if (!normalize) return clean;
  const peak = clean.reduce((current, channel) => channel.reduce((max, sample) => Math.max(max, Math.abs(sample)), current), 0);
  if (peak >= 1e-5) for (const channel of clean) {
    const gain = 0.8 / peak;
    for (let i = 0; i < channel.length; i++) channel[i] *= gain;
  }
  return clean;
}

const worker = self as unknown as Pick<Worker, 'onmessage' | 'postMessage'>;
const active = new Set<number>();
let queue = Promise.resolve();
worker.onmessage = ({ data }: MessageEvent<AnalysisRequest | { id: number; kind: 'cancel' }>) => {
  if (data.kind === 'cancel') {
    active.delete(data.id);
    return;
  }
  active.add(data.id);
  const checkpoint = () => {
    if (!active.has(data.id)) throw new Error('已取消浏览器端分析');
  };
  queue = queue.then(async () => {
    checkpoint();
    let result: AnalysisTasks[RequestKind]['result'];
    let transfers: Transferable[];
    switch (data.kind) {
      case 'speaker':
        result = await extractSpeaker(data.pcm);
        transfers = [result.buffer];
        break;
      case 'denoise':
        result = await denoise48k(data.channels, data.normalize, checkpoint);
        transfers = result.map((channel) => channel.buffer);
        break;
      case 'tract': {
        let vtlnOptions: { mode?: AnatomyVtlnMode; melMeanRef?: Float32Array } | undefined;
        if (data.vtlnMode || data.melRefPcm) {
          let melMeanRef: Float32Array | undefined;
          if (data.melRefPcm) {
            const f0Tmp = new Float32Array(data.interpolatedHz.length);
            const vTmp = new Float32Array(data.interpolatedHz.length);
            for (let i = 0; i < data.interpolatedHz.length; i++) {
              const isV = data.voicedMask ? data.voicedMask[i] > 0 : true;
              vTmp[i] = isV ? 1.0 : 0.0;
              f0Tmp[i] = isV && data.rawHz && data.rawHz[i] > 1.0 ? data.rawHz[i] : data.interpolatedHz[i];
            }
            const meta = estimateFitchGieddVtln(f0Tmp, vTmp, { mode: data.vtlnMode ?? 'off' });
            melMeanRef = computeM33LogMelMean(data.melRefPcm, {
              alphaPharynx: meta.alphaPharynx,
              alphaOral: meta.alphaOral,
              fBreakHz: meta.fBreakHz,
            });
          }
          vtlnOptions = { mode: data.vtlnMode, melMeanRef };
        }
        result = await analyzeTract50Hz(
          data.pcm, data.interpolatedHz, data.applyMask, checkpoint, data.guide, data.rawHz, data.voicedMask, vtlnOptions,
        );
        transfers = [
          result.values.buffer,
          result.m33Values.buffer,
          result.m33F0.buffer,
          result.m33Voiced.buffer,
          result.speechMask.buffer,
        ];
        break;
      }
    }
    checkpoint();
    worker.postMessage({ id: data.id, result } satisfies AnalysisResponse, transfers);
  }).catch((error: unknown) => {
    if (active.has(data.id)) worker.postMessage({ id: data.id, error: error instanceof Error ? error.message : String(error) } satisfies AnalysisResponse);
  }).finally(() => { active.delete(data.id); });
};
