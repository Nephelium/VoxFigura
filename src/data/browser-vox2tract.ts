import { browserSession, Tensor } from './browser-onnx';
import { M27_REST_PA, M27_WIDTH } from './browser-m27';
import { denormalizeM33Row, m33PhysToM27PaRow, M33_WIDTH, REST_M33_PHYS } from './browser-m33';
import { decodeJointTractGuide, type GuidedTractResult, type JointTractLogits, type TractGuide } from './browser-guided-m27';
import {
  ANALYSIS_HOP_SAMPLES,
  computeM33PitchCues,
  estimateFitchGieddVtln,
  extractM33Acoustic165,
  type AnatomyVtlnMeta,
  type FitchGieddVtlnOptions,
} from './browser-analysis-frontends';

const HOP = ANALYSIS_HOP_SAMPLES;
const TRACT_CHUNK_FRAMES = 200;
const TRACT_CTX_FRAMES = 24;
const TRACT_FADE_FRAMES = 16;
const TRACT_MIN_TAIL_FRAMES = 64;
const ALIGN_CHUNK_FRAMES = 480;
const ALIGN_CTX_FRAMES = 32;
const ALIGN_FADE_FRAMES = 20;
const ALIGN_MIN_TAIL_FRAMES = 96;
const ALIGN_SIL_SEARCH_BACK = 60;
const ALIGN_SIL_SEARCH_FWD = 40;
const ACOUSTIC_WIDTH = 165;
const ACOUSTIC_ENERGY_COL = 160;

interface ChunkSpan {
  start: number;
  end: number;
}

function buildSymmetricChunkSpans(
  frames: number,
  chunkFrames: number,
  minTailFrames: number,
  acoustic165?: Float32Array,
  searchBack = 0,
  searchFwd = 0,
): ChunkSpan[] {
  if (frames <= 0) return [];
  if (frames <= chunkFrames + minTailFrames) return [{ start: 0, end: frames }];

  const spans: ChunkSpan[] = [];
  let pos = 0;
  while (pos < frames) {
    if (frames - pos <= chunkFrames + minTailFrames) {
      spans.push({ start: pos, end: frames });
      break;
    }
    let split = pos + chunkFrames;
    if (acoustic165 && (searchBack > 0 || searchFwd > 0)) {
      const lo = Math.max(pos + minTailFrames, split - searchBack);
      const hi = Math.min(frames - minTailFrames, split + searchFwd);
      if (lo <= hi) {
        let bestIdx = split;
        let bestEnergy = Number.POSITIVE_INFINITY;
        for (let t = lo; t <= hi; t++) {
          let sum = 0;
          let count = 0;
          const s0 = Math.max(0, t - 2);
          const s1 = Math.min(frames - 1, t + 2);
          for (let k = s0; k <= s1; k++) {
            sum += acoustic165[k * ACOUSTIC_WIDTH + ACOUSTIC_ENERGY_COL];
            count++;
          }
          const avg = sum / count;
          if (avg < bestEnergy) {
            bestEnergy = avg;
            bestIdx = t;
          }
        }
        split = bestIdx;
      }
    }
    spans.push({ start: pos, end: split });
    pos = split;
  }
  return spans;
}

function chunkBlendWeight(t: number, k0: number, k1: number, fade: number, isFirst: boolean, isLast: boolean): number {
  let w = 1;
  if (!isFirst && t < k0 + fade) {
    w *= 0.5 * (1 - Math.cos((Math.PI * (t - k0 + 0.5)) / fade));
  }
  if (!isLast && t >= k1 - fade) {
    w *= 0.5 * (1 + Math.cos((Math.PI * (t - (k1 - fade) + 0.5)) / fade));
  }
  return w;
}

const ALIGN_LANG_ID: Readonly<Record<string, number>> = {
  auto: 0, auto_ipa: 0, ipa: 0, zh: 1, en: 2, ja: 3, ko: 4,
  fa: 5, ar: 6, world: 7, singing_zh: 8, singing_en: 9,
};

export interface TractAnalysis extends GuidedTractResult {
  values: Float32Array;
  m33Values: Float32Array;
  m33F0: Float32Array;
  m33Voiced: Float32Array;
  speechMask: Float32Array;
  frames: number;
  anatomyVtln?: AnatomyVtlnMeta;
}

function clamp(value: number, lower: number, upper: number): number {
  return Math.max(lower, Math.min(upper, value));
}

function quietSpeechMask(samples: Float32Array, frames: number): Float32Array {
  const rms = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame++) {
    const hop = samples.subarray(frame * HOP, (frame + 1) * HOP);
    rms[frame] = Math.sqrt(hop.reduce((sum, sample) => sum + Math.fround(sample * sample), 0) / HOP);
  }
  const peak = rms.reduce((max, value) => Math.max(max, value), 0);
  const threshold = clamp(peak * 0.02, 1e-5, 10 ** (-50 / 20));
  const mask = new Float32Array(frames).fill(1);
  for (let i = 0; i < frames;) {
    if (rms[i] > threshold) { i++; continue; }
    const first = i;
    while (i < frames && rms[i] <= threshold) i++;
    if (i - first >= (first === 0 || i === frames ? 3 : 6)) mask.fill(0, first, i);
  }
  return mask;
}

async function runVox2AlignM33(
  acoustic165: Float32Array,
  pitch4: Float32Array,
  frames: number,
  lang: string,
  checkpoint: () => void,
): Promise<JointTractLogits> {
  const session = await browserSession('Vox2Align-Lite');
  const langIdVal = ALIGN_LANG_ID[(lang || 'auto').trim().toLowerCase()] ?? 0;
  const lid = BigInt64Array.from([BigInt(langIdVal)]);
  const outNames = ['phone_frame_logits', 'phone_ctc_logits', 'bnd_logits', 'speech_logit'] as const;

  let logits: JointTractLogits | undefined;
  let frameWidth = 0;
  let ctcWidth = 0;

  if (frames <= ALIGN_CHUNK_FRAMES) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    checkpoint();
    const feeds = {
      acoustic_165: new Tensor('float32', acoustic165.slice(0, frames * ACOUSTIC_WIDTH), [1, frames, ACOUSTIC_WIDTH]),
      pitch_4: new Tensor('float32', pitch4.slice(0, frames * 4), [1, frames, 4]),
      lang_id: new Tensor('int64', lid, [1]),
    };
    const res = await session.run(feeds, [...outNames])
      .finally(() => Object.values(feeds).forEach((t) => t.dispose()));
    try {
      logits = {
        frame: new Float32Array(res.phone_frame_logits.data as Float32Array),
        ctc: new Float32Array(res.phone_ctc_logits.data as Float32Array),
        boundary: new Float32Array(res.bnd_logits.data as Float32Array),
        speech: new Float32Array(res.speech_logit.data as Float32Array),
      };
    } finally {
      Object.values(res).forEach((t) => t.dispose());
    }
    return logits;
  }

  const spans = buildSymmetricChunkSpans(
    frames,
    ALIGN_CHUNK_FRAMES,
    ALIGN_MIN_TAIL_FRAMES,
    acoustic165,
    ALIGN_SIL_SEARCH_BACK,
    ALIGN_SIL_SEARCH_FWD,
  );
  const wSum = new Float32Array(frames);
  const halfFade = Math.floor(ALIGN_FADE_FRAMES / 2);

  for (let sIdx = 0; sIdx < spans.length; sIdx++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    checkpoint();
    const { start, end } = spans[sIdx];
    const isFirst = sIdx === 0;
    const isLast = sIdx === spans.length - 1;
    const k0 = isFirst ? 0 : Math.max(0, start - halfFade);
    const k1 = isLast ? frames : Math.min(frames, end + halfFade);
    const c0 = Math.max(0, k0 - ALIGN_CTX_FRAMES);
    const c1 = Math.min(frames, k1 + ALIGN_CTX_FRAMES);
    const cLen = c1 - c0;
    const feeds = {
      acoustic_165: new Tensor('float32', acoustic165.slice(c0 * ACOUSTIC_WIDTH, c1 * ACOUSTIC_WIDTH), [1, cLen, ACOUSTIC_WIDTH]),
      pitch_4: new Tensor('float32', pitch4.slice(c0 * 4, c1 * 4), [1, cLen, 4]),
      lang_id: new Tensor('int64', lid, [1]),
    };
    const res = await session.run(feeds, [...outNames])
      .finally(() => Object.values(feeds).forEach((t) => t.dispose()));
    try {
      const fData = res.phone_frame_logits.data as Float32Array;
      const cData = res.phone_ctc_logits.data as Float32Array;
      const bData = res.bnd_logits.data as Float32Array;
      const sData = res.speech_logit.data as Float32Array;
      if (!logits) {
        frameWidth = res.phone_frame_logits.size / cLen;
        ctcWidth = res.phone_ctc_logits.size / cLen;
        logits = {
          frame: new Float32Array(frames * frameWidth),
          ctc: new Float32Array(frames * ctcWidth),
          boundary: new Float32Array(frames * 2),
          speech: new Float32Array(frames),
        };
      }
      for (let t = k0; t < k1; t++) {
        const w = chunkBlendWeight(t, k0, k1, ALIGN_FADE_FRAMES, isFirst, isLast);
        const src = t - c0;
        wSum[t] += w;
        const dstF = t * frameWidth;
        const srcF = src * frameWidth;
        for (let d = 0; d < frameWidth; d++) logits.frame[dstF + d] += w * fData[srcF + d];
        const dstC = t * ctcWidth;
        const srcC = src * ctcWidth;
        for (let d = 0; d < ctcWidth; d++) logits.ctc[dstC + d] += w * cData[srcC + d];
        const dstB = t * 2;
        const srcB = src * 2;
        logits.boundary[dstB] += w * bData[srcB];
        logits.boundary[dstB + 1] += w * bData[srcB + 1];
        logits.speech[t] += w * sData[src];
      }
    } finally {
      Object.values(res).forEach((t) => t.dispose());
    }
  }

  for (let t = 0; t < frames; t++) {
    const inv = 1 / Math.max(wSum[t], 1e-6);
    if (Math.abs(inv - 1) <= 1e-6) continue;
    const offF = t * frameWidth;
    for (let d = 0; d < frameWidth; d++) logits!.frame[offF + d] *= inv;
    const offC = t * ctcWidth;
    for (let d = 0; d < ctcWidth; d++) logits!.ctc[offC + d] *= inv;
    logits!.boundary[t * 2] *= inv;
    logits!.boundary[t * 2 + 1] *= inv;
    logits!.speech[t] *= inv;
  }
  return logits!;
}

export async function analyzeTract50Hz(
  samples: Float32Array,
  interpolatedHz: Float32Array,
  applyMask: boolean,
  checkpoint: () => void,
  guide?: TractGuide,
  rawHz?: Float32Array,
  voicedMask?: Uint8Array,
  vtlnOptions?: FitchGieddVtlnOptions,
): Promise<TractAnalysis> {
  if (!samples.every(Number.isFinite)) throw new Error('Vox2Tract-Lite 需要有限单声道波形');
  const frames = Math.floor(samples.length / HOP);
  if (frames !== interpolatedHz.length || !interpolatedHz.every((hz) => Number.isFinite(hz) && hz > 0)) {
    throw new Error('Vox2Tract-Lite 的基频与录音帧数不一致');
  }

  const m33F0 = new Float32Array(frames);
  const m33Voiced = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const isV = voicedMask ? voicedMask[i] > 0 : true;
    m33Voiced[i] = isV ? 1.0 : 0.0;
    m33F0[i] = isV && rawHz && rawHz[i] > 1.0 ? rawHz[i] : interpolatedHz[i];
  }

  const anatomyVtln = estimateFitchGieddVtln(
    m33F0,
    m33Voiced,
    vtlnOptions ? { mode: 'off', ...vtlnOptions } : { mode: 'off' },
  );
  const useCustomAcoustic = anatomyVtln.active || Boolean(vtlnOptions?.melMeanRef);
  // Keep Vox2Align-Lite v2 features unwarped when two-slope VTLN warps Vox2Tract-Lite inputs.
  const alignAcoustic = guide || !useCustomAcoustic ? extractM33Acoustic165(samples).acoustic165 : undefined;
  const tractAcoustic = useCustomAcoustic
    ? extractM33Acoustic165(samples, {
      alphaPharynx: anatomyVtln.alphaPharynx,
      alphaOral: anatomyVtln.alphaOral,
      fBreakHz: anatomyVtln.fBreakHz,
      melMeanRef: vtlnOptions?.melMeanRef,
    }).acoustic165
    : alignAcoustic!;
  const pitch4 = computeM33PitchCues(samples, m33F0, m33Voiced);

  const session = await browserSession('Vox2Tract-Lite');
  const m33NormFull = new Float32Array(frames * M33_WIDTH);

  if (frames <= TRACT_CHUNK_FRAMES) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    checkpoint();
    const feeds = {
      acoustic_165: new Tensor('float32', tractAcoustic.slice(0, frames * ACOUSTIC_WIDTH), [1, frames, ACOUSTIC_WIDTH]),
      pitch_4: new Tensor('float32', pitch4.slice(0, frames * 4), [1, frames, 4]),
    };
    const res = await session.run(feeds, ['m33_norm'])
      .finally(() => Object.values(feeds).forEach((t) => t.dispose()));
    try {
      m33NormFull.set((res.m33_norm.data as Float32Array).subarray(0, frames * M33_WIDTH), 0);
    } finally {
      Object.values(res).forEach((t) => t.dispose());
    }
  } else {
    const spans = buildSymmetricChunkSpans(frames, TRACT_CHUNK_FRAMES, TRACT_MIN_TAIL_FRAMES);
    const wSum = new Float32Array(frames);
    const halfFade = Math.floor(TRACT_FADE_FRAMES / 2);
    for (let sIdx = 0; sIdx < spans.length; sIdx++) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      checkpoint();
      const { start, end } = spans[sIdx];
      const isFirst = sIdx === 0;
      const isLast = sIdx === spans.length - 1;
      const k0 = isFirst ? 0 : Math.max(0, start - halfFade);
      const k1 = isLast ? frames : Math.min(frames, end + halfFade);
      const c0 = Math.max(0, k0 - TRACT_CTX_FRAMES);
      const c1 = Math.min(frames, k1 + TRACT_CTX_FRAMES);
      const cLen = c1 - c0;
      const feeds = {
        acoustic_165: new Tensor('float32', tractAcoustic.slice(c0 * ACOUSTIC_WIDTH, c1 * ACOUSTIC_WIDTH), [1, cLen, ACOUSTIC_WIDTH]),
        pitch_4: new Tensor('float32', pitch4.slice(c0 * 4, c1 * 4), [1, cLen, 4]),
      };
      const res = await session.run(feeds, ['m33_norm'])
        .finally(() => Object.values(feeds).forEach((t) => t.dispose()));
      try {
        const m33Chunk = res.m33_norm.data as Float32Array;
        for (let t = k0; t < k1; t++) {
          const w = chunkBlendWeight(t, k0, k1, TRACT_FADE_FRAMES, isFirst, isLast);
          const src = (t - c0) * M33_WIDTH;
          const dst = t * M33_WIDTH;
          wSum[t] += w;
          for (let d = 0; d < M33_WIDTH; d++) m33NormFull[dst + d] += w * m33Chunk[src + d];
        }
      } finally {
        Object.values(res).forEach((t) => t.dispose());
      }
    }
    for (let t = 0; t < frames; t++) {
      const inv = 1 / Math.max(wSum[t], 1e-6);
      if (Math.abs(inv - 1) <= 1e-6) continue;
      const dst = t * M33_WIDTH;
      for (let d = 0; d < M33_WIDTH; d++) m33NormFull[dst + d] *= inv;
    }
  }

  const logits = guide && alignAcoustic
    ? await runVox2AlignM33(alignAcoustic, pitch4, frames, guide.lang, checkpoint)
    : undefined;

  const m33Values = new Float32Array(frames * M33_WIDTH);
  const values = new Float32Array(frames * M27_WIDTH);
  for (let i = 0; i < frames; i++) {
    const phys33 = denormalizeM33Row(m33NormFull, i * M33_WIDTH);
    m33Values.set(phys33, i * M33_WIDTH);
    values.set(m33PhysToM27PaRow(phys33, interpolatedHz[i]), i * M27_WIDTH);
  }

  const speech = logits
    ? logits.speech.map((value) => 1 / (1 + Math.exp(-clamp(value, -60, 60))))
    : applyMask ? quietSpeechMask(samples, frames) : new Float32Array(frames).fill(1);
  const soft = speech.map((value) => clamp((value - 0.22) / 0.28, 0, 1));
  const smooth = [1 / 12, 1 / 4, 1 / 3, 1 / 4, 1 / 12];
  const speechMask = new Float32Array(frames);

  for (let i = 0; i < frames; i++) {
    const mask = smooth.reduce((sum, weight, k) => sum + soft[clamp(i + k - 2, 0, frames - 1)] * weight, 0)
      * (speech[i] < 0.15 ? 0.25 : 1);
    speechMask[i] = mask;
    if (applyMask) {
      for (let channel = 0; channel < M33_WIDTH; channel++) {
        const at = i * M33_WIDTH + channel;
        m33Values[at] = mask * m33Values[at] + (1 - mask) * REST_M33_PHYS[channel];
      }
      if (mask < 0.1) m33Voiced[i] = 0;
      for (let channel = 0; channel < M27_WIDTH; channel++) {
        if (channel === 17) continue;
        const at = i * M27_WIDTH + channel;
        values[at] = mask * values[at] + (1 - mask) * M27_REST_PA[channel];
      }
    }
  }

  if (!values.every(Number.isFinite) || !m33Values.every(Number.isFinite)) {
    throw new Error('Vox2Tract-Lite 输出含非有限值');
  }
  const guided = guide && logits ? await decodeJointTractGuide(samples, guide, logits, checkpoint) : undefined;
  return { values, m33Values, m33F0, m33Voiced, speechMask, frames, anatomyVtln, ...guided };
}
