/**
 * Parallel Tract2Vox-Lite V5-Hybrid-TD-FIR 24 kHz Neural Vocoder Web Worker
 * for the `/voxfigura/lisao/` Custom-Text Multi-Dialect Lab.
 *
 * Hydrates `Tract2Vox-Lite` and `tract2vox-m33-nsf-params` from the shared
 * Cache API (`voxfigura-lisao-models-v1`) so N parallel workers start locally
 * with zero duplicate network fetches, renders full M33 V5 DSP waveforms
 * (including `< 80 Hz` creak timbre anchor and `> 600 Hz` wideband extension),
 * and transfers peak-normalized (0.80) 16-bit mono WAV `ArrayBuffer`s.
 */

import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import { getOrtWasmPaths } from './ort-wasm-paths';
import {
  HIGH_F0_PROBE_HZ,
  HIGH_F0_XOVER_HI,
  HIGH_F0_XOVER_LO,
  LOW_F0_TIMBRE_HI,
  M33_WIDTH,
  normalizeM33Rows,
} from '@/data/browser-m33';
import {
  applyLowF0SpeakerEnvelopeAnchor,
  buildHighF0ModalProbeM33Norm,
  buildLowCreakProbeInputs,
  computeExcitationStft100Hz,
  DEFAULT_M33_V5_NSF_PARAMS,
  generateV5NoisePack,
  synthesizeGlottisNsfV4_24k,
  synthesizeTract2VoxV5Post,
  synthesizeTract2VoxV5WidePost,
  synthesizeWidebandGlottisExcV5_24k,
  V5_N_BINS,
  type M33V5NsfParams,
} from '@/data/browser-vocoder-v5-dsp';
import { VOCODER_CONTEXT_FRAMES, VOCODER_HOP_24K } from '@/data/browser-vocoder-chunks';
import { resampleVocoderSample } from '@/data/browser-vocoder-audio';
import {
  encodeMonoWavBuffer,
  loadLabAssetBytes,
  loadLabAssetJson,
  loadLabAssetManifest,
  resolveAppAssetsBase,
} from './lab-assets';
import { labT, setActiveLabLang, type LisaoLabLang } from './lab-i18n';

const SPEAKER_WIDTH = 512;
const VOCODER_SR_HZ = 24_000;
const HOP_24K = VOCODER_HOP_24K; // 480 samples = 20 ms @ 24 kHz
const EDGE_FRAMES = 4;
const MAX_CHUNK_FRAMES = 500;
const HARD_MAX_CHUNK_FRAMES = 600;
const MIN_CHUNK_FRAMES = 150;
const MIN_TAIL_FRAMES = 50;
const MAX_PHASE_SHIFT_24K = 96;
const SILENCE_PA = 1.5;
const SILENCE_SMOOTH_24K = 96; // 4 ms @ 24 kHz
const CLIP_EDGE_FADE_24K = 48; // 2 ms @ 24 kHz

export type LabVocoderRequest =
  | {
      readonly id: number;
      readonly op: 'init';
      readonly appBase?: string;
      readonly numThreads?: number;
      readonly lang?: LisaoLabLang;
    }
  | {
      readonly id: number;
      readonly op: 'render';
      readonly appBase?: string;
      readonly numThreads?: number;
      readonly nFrames50: number;
      readonly m33PhysFlat: Float32Array;
      readonly m33F0: Float32Array;
      readonly m33Voiced: Float32Array;
      readonly embedding: Float32Array;
      readonly sampleRate?: number;
      readonly lang?: LisaoLabLang;
    };

export type LabVocoderResponse =
  | {
      readonly id: number;
      readonly ok: true;
      readonly op: 'init';
      readonly numThreads: number;
    }
  | {
      readonly id: number;
      readonly ok: true;
      readonly op: 'render';
      readonly wavBuffer: ArrayBuffer;
      readonly durationSec: number;
    }
  | {
      readonly id: number;
      readonly ok: false;
      readonly error: string;
    };

interface VocoderResources {
  readonly appBase: string;
  readonly numThreads: number;
  readonly session: InferenceSession;
  readonly params: M33V5NsfParams;
}

interface ChunkWindow {
  readonly start: number;
  readonly end: number;
  readonly leftSilent: boolean;
}

// 2nd-order Butterworth 40 Hz DC-blocking high-pass filter @ 24 kHz.
const HPF_24K = (() => {
  const w0 = (2 * Math.PI * 40) / VOCODER_SR_HZ;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / Math.SQRT2;
  const a0 = 1 + alpha;
  return [
    (1 + cosW0) / (2 * a0),
    -(1 + cosW0) / a0,
    (1 + cosW0) / (2 * a0),
    (-2 * cosW0) / a0,
    (1 - alpha) / a0,
  ] as const;
})();

let resourcesPromise: Promise<VocoderResources> | undefined;
let resourcesKey: string | undefined;

async function initVocoderResources(rawAppBase?: string, requestedThreads?: number): Promise<VocoderResources> {
  const appBase = resolveAppAssetsBase(rawAppBase);
  const numThreads = Math.max(1, Math.floor(requestedThreads ?? 1));

  env.wasm.numThreads = numThreads;
  env.wasm.proxy = false;
  env.wasm.wasmPaths = getOrtWasmPaths();

  const manifestPromise = loadLabAssetManifest(appBase);
  const [modelBytes, params] = await Promise.all([
    loadLabAssetBytes('Tract2Vox-Lite', { appBase }),
    manifestPromise.then(async (manifest): Promise<M33V5NsfParams> => {
      if (!manifest['tract2vox-m33-nsf-params']) {
        return { ...DEFAULT_M33_V5_NSF_PARAMS };
      }
      const parsed = await loadLabAssetJson<Partial<M33V5NsfParams>>('tract2vox-m33-nsf-params', { appBase });
      return { ...DEFAULT_M33_V5_NSF_PARAMS, ...parsed };
    }),
  ]);

  const session = await InferenceSession.create(modelBytes, { executionProviders: ['wasm'] });
  return { appBase, numThreads, session, params };
}

function ensureVocoderResources(appBase?: string, numThreads?: number): Promise<VocoderResources> {
  const resolvedBase = resolveAppAssetsBase(appBase);
  const resolvedThreads = Math.max(1, Math.floor(numThreads ?? 1));
  const key = `${resolvedBase}#t=${resolvedThreads}`;
  if (resourcesPromise && resourcesKey === key) {
    return resourcesPromise;
  }
  resourcesKey = key;
  resourcesPromise = initVocoderResources(resolvedBase, resolvedThreads).catch((error) => {
    resourcesPromise = undefined;
    resourcesKey = undefined;
    throw error;
  });
  return resourcesPromise;
}

function normalizeSpeakerEmbedding(embedding: Float32Array): Float32Array<ArrayBuffer> {
  const spk = new Float32Array(new ArrayBuffer(SPEAKER_WIDTH * 4));
  let normSq = 0;
  for (let i = 0; i < SPEAKER_WIDTH; i++) {
    const v = embedding[i] ?? 0;
    spk[i] = v;
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq);
  if (norm > 1e-6) {
    for (let i = 0; i < SPEAKER_WIDTH; i++) spk[i] /= norm;
  }
  return spk;
}

function unpackM33Flat(flat: Float32Array, nFrames50: number): number[][] {
  if (!Number.isInteger(nFrames50) || nFrames50 <= 0) {
    throw new RangeError(`nFrames50 (${nFrames50}) 须为正整数`);
  }
  if (flat.length !== nFrames50 * M33_WIDTH) {
    throw new RangeError(`m33PhysFlat 长度 (${flat.length}) 与 nFrames50 * 33 (${nFrames50 * M33_WIDTH}) 不一致`);
  }
  const rows: number[][] = new Array(nFrames50);
  for (let i = 0; i < nFrames50; i++) {
    const base = i * M33_WIDTH;
    const row = new Array<number>(M33_WIDTH);
    for (let d = 0; d < M33_WIDTH; d++) {
      row[d] = flat[base + d];
    }
    rows[i] = row;
  }
  return rows;
}

function padM33Series(
  m33Rows: number[][],
  f0Hz: Float32Array,
  voiced: Float32Array,
  edgeFrames: number,
): {
  readonly m33Rows: number[][];
  readonly f0Hz: Float32Array<ArrayBuffer>;
  readonly voiced: Float32Array<ArrayBuffer>;
} {
  const makeSilentEdges = (row: number[]): number[][] =>
    Array.from({ length: edgeFrames }, () => {
      const copy = row.slice();
      copy[20] = 0; // PR = 0
      copy[30] = 0; // ASP_G = 0
      return copy;
    });
  const total = m33Rows.length + 2 * edgeFrames;
  const paddedRows = [
    ...makeSilentEdges(m33Rows[0]),
    ...m33Rows,
    ...makeSilentEdges(m33Rows[m33Rows.length - 1]),
  ];
  const paddedF0 = new Float32Array(new ArrayBuffer(total * 4));
  paddedF0.fill(f0Hz[0], 0, edgeFrames);
  paddedF0.set(f0Hz, edgeFrames);
  paddedF0.fill(f0Hz[f0Hz.length - 1], edgeFrames + m33Rows.length);

  const paddedVoiced = new Float32Array(new ArrayBuffer(total * 4));
  paddedVoiced.set(voiced, edgeFrames);

  return { m33Rows: paddedRows, f0Hz: paddedF0, voiced: paddedVoiced };
}

function planChunkWindows(m33Rows: readonly number[][]): ChunkWindow[] {
  const total = m33Rows.length;
  if (total <= HARD_MAX_CHUNK_FRAMES) {
    return [{ start: 0, end: total, leftSilent: true }];
  }

  const pauses: Array<[number, number]> = [];
  for (let i = 0; i < total;) {
    if (m33Rows[i][20] > SILENCE_PA) {
      i++;
      continue;
    }
    let end = i + 1;
    while (end < total && m33Rows[end][20] <= SILENCE_PA) end++;
    if (end - i >= 4) pauses.push([i, end]);
    i = end;
  }

  const windows: ChunkWindow[] = [];
  let start = 0;
  let leftSilent = true;
  while (start < total) {
    const remaining = total - start;
    if (remaining <= HARD_MAX_CHUNK_FRAMES) {
      windows.push({ start, end: total, leftSilent });
      break;
    }
    const leftBound = start + MIN_CHUNK_FRAMES;
    const rightBound = Math.min(total - MIN_TAIL_FRAMES, start + MAX_CHUNK_FRAMES);
    const preferred = start + Math.floor(MAX_CHUNK_FRAMES * 0.85);

    let bestEnd = -1;
    let bestScore = -Infinity;
    for (const [pStart, pEnd] of pauses) {
      const center = Math.floor((pStart + pEnd) / 2);
      if (center >= leftBound && center <= rightBound) {
        const score = (pEnd - pStart) * 4 - Math.abs(center - preferred) * 0.15;
        if (score > bestScore) {
          bestScore = score;
          bestEnd = center;
        }
      }
    }

    let endSilent = bestEnd >= 0;
    if (bestEnd < 0) {
      const searchStart = start + Math.floor(MAX_CHUNK_FRAMES * 0.6);
      let minEnergy = Infinity;
      bestEnd = Math.min(rightBound, preferred);
      for (let i = Math.max(1, searchStart); i <= rightBound; i++) {
        let velocity = 0;
        for (let d = 0; d < 17; d++) {
          velocity += Math.abs(m33Rows[i][d] - m33Rows[i - 1][d]) / 17;
        }
        const energy = velocity + 0.35 * Math.min(1.5, m33Rows[i][20] / 800) + Math.abs(i - preferred) * 0.001;
        if (energy < minEnergy) {
          minEnergy = energy;
          bestEnd = i;
        }
      }
      endSilent = m33Rows[bestEnd][20] <= SILENCE_PA;
    }

    windows.push({ start, end: bestEnd, leftSilent });
    start = bestEnd;
    leftSilent = endSilent;
  }
  return windows;
}

function bestPhaseShift(ref: Float32Array, candidate: Float32Array, from: number, maxShift: number): number {
  let refPower = 0;
  for (let i = 0; i < ref.length; i++) refPower += ref[i] * ref[i];
  if (refPower < 1e-10 || maxShift < 4) return 0;

  let bestScore = -2;
  let bestLag = 0;
  for (let lag = -maxShift; lag <= maxShift; lag++) {
    let dot = 0;
    let power = 0;
    for (let i = 0; i < ref.length; i++) {
      const sample = candidate[from + lag + i];
      dot += sample * ref[i];
      power += sample * sample;
    }
    if (power < 1e-10) continue;
    const score = dot / Math.sqrt(refPower * power);
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  return bestLag;
}

async function inferVocoderSlice(
  resources: VocoderResources,
  m33Rows: number[][],
  f0In: Float32Array,
  voicedIn: Float32Array,
  spk: Float32Array<ArrayBuffer>,
): Promise<Float32Array<ArrayBuffer>> {
  const count = m33Rows.length;
  if (count === 0) return new Float32Array(new ArrayBuffer(0));
  const { session, params } = resources;

  const m33Norm = normalizeM33Rows(m33Rows);
  const f0 = new Float32Array(new ArrayBuffer(count * 4));
  f0.set(f0In);
  const voiced = new Float32Array(new ArrayBuffer(count * 4));
  voiced.set(voicedIn);

  let hasHigh = false;
  let hasLowCreak = false;
  for (let i = 0; i < count; i++) {
    if (voiced[i] > 0.10 && f0[i] > HIGH_F0_XOVER_LO) hasHigh = true;
    if (voiced[i] > 0.15 && f0[i] > 1.0 && f0[i] < LOW_F0_TIMBRE_HI) hasLowCreak = true;
  }

  const noise = generateV5NoisePack(count, 20261122);
  const disposables: Tensor[] = [];
  const track = <T extends Record<string, Tensor>>(map: T): T => {
    for (const tensor of Object.values(map)) disposables.push(tensor);
    return map;
  };

  try {
    const runLowCreakProbe = async (): Promise<Float32Array> => {
      const { probeM33Norm, probeF0 } = buildLowCreakProbeInputs(m33Norm, f0, voiced);
      const excLow = synthesizeGlottisNsfV4_24k(probeM33Norm, probeF0, voiced, noise, params);
      const stftLow = computeExcitationStft100Hz(excLow);
      const lowFeeds = track({
        m33_norm: new Tensor('float32', probeM33Norm, [1, count, M33_WIDTH]),
        f0_hz: new Tensor('float32', probeF0, [1, count]),
        voiced: new Tensor('float32', voiced, [1, count]),
        spk_emb: new Tensor('float32', spk, [1, SPEAKER_WIDTH]),
        exc_log_mag: new Tensor('float32', stftLow.excLogMag, [1, V5_N_BINS, stftLow.frames]),
      });
      const lowOut = track(await session.run(lowFeeds, ['log_mag']));
      return new Float32Array(lowOut.log_mag.data as Float32Array);
    };

    if (!hasHigh) {
      const excWav = synthesizeGlottisNsfV4_24k(m33Norm, f0, voiced, noise, params);
      const excStft = computeExcitationStft100Hz(excWav);
      const feeds = track({
        m33_norm: new Tensor('float32', m33Norm, [1, count, M33_WIDTH]),
        f0_hz: new Tensor('float32', f0, [1, count]),
        voiced: new Tensor('float32', voiced, [1, count]),
        spk_emb: new Tensor('float32', spk, [1, SPEAKER_WIDTH]),
        exc_log_mag: new Tensor('float32', excStft.excLogMag, [1, V5_N_BINS, excStft.frames]),
      });
      const outputs = track(
        await session.run(feeds, ['log_mag', 'delta_cos', 'delta_sin', 'free_cos', 'free_sin', 'noise_log_mag']),
      );
      let lmData = outputs.log_mag.data as Float32Array;
      if (hasLowCreak) {
        const lowProbeLm = await runLowCreakProbe();
        lmData = applyLowF0SpeakerEnvelopeAnchor(lmData, lowProbeLm, f0, voiced, excStft.frames);
      }
      const rendered = synthesizeTract2VoxV5Post(
        m33Norm,
        voiced,
        excStft,
        {
          log_mag: lmData,
          delta_cos: outputs.delta_cos.data as Float32Array,
          delta_sin: outputs.delta_sin.data as Float32Array,
          free_cos: outputs.free_cos.data as Float32Array,
          free_sin: outputs.free_sin.data as Float32Array,
          noise_log_mag: outputs.noise_log_mag.data as Float32Array,
        },
        noise.nWb,
        params,
        f0,
      );
      if (rendered.length !== count * HOP_24K || !rendered.every(Number.isFinite)) {
        throw new Error(labT('errVocoderOutput'));
      }
      return rendered;
    }

    // Wideband high-F0 extension (> 600 Hz): 240 Hz modal probe deconvolution + wideband excitation.
    const { excBase, excHi } = synthesizeWidebandGlottisExcV5_24k(m33Norm, f0, voiced, noise, params);
    const excStft = computeExcitationStft100Hz(excBase);
    const f0NnSafe = new Float32Array(new ArrayBuffer(count * 4));
    for (let i = 0; i < count; i++) {
      const fi = f0[i];
      f0NnSafe[i] = fi > HIGH_F0_XOVER_HI
        ? HIGH_F0_XOVER_HI + 60.0 * Math.tanh((fi - HIGH_F0_XOVER_HI) / 160.0)
        : fi;
    }
    const baseFeeds = track({
      m33_norm: new Tensor('float32', m33Norm, [1, count, M33_WIDTH]),
      f0_hz: new Tensor('float32', f0NnSafe, [1, count]),
      voiced: new Tensor('float32', voiced, [1, count]),
      spk_emb: new Tensor('float32', spk, [1, SPEAKER_WIDTH]),
      exc_log_mag: new Tensor('float32', excStft.excLogMag, [1, V5_N_BINS, excStft.frames]),
    });
    const outputs = track(
      await session.run(baseFeeds, ['log_mag', 'delta_cos', 'delta_sin', 'free_cos', 'free_sin', 'noise_log_mag']),
    );

    const probeM33Norm = buildHighF0ModalProbeM33Norm(m33Norm, f0, voiced);
    const probeF0 = new Float32Array(new ArrayBuffer(count * 4));
    probeF0.fill(HIGH_F0_PROBE_HZ);
    const excProbe = synthesizeGlottisNsfV4_24k(probeM33Norm, probeF0, voiced, noise, params);
    const stftProbe = computeExcitationStft100Hz(excProbe);
    const probeFeeds = track({
      m33_norm: new Tensor('float32', probeM33Norm, [1, count, M33_WIDTH]),
      f0_hz: new Tensor('float32', probeF0, [1, count]),
      voiced: new Tensor('float32', voiced, [1, count]),
      spk_emb: new Tensor('float32', spk, [1, SPEAKER_WIDTH]),
      exc_log_mag: new Tensor('float32', stftProbe.excLogMag, [1, V5_N_BINS, stftProbe.frames]),
    });
    const probeOut = track(await session.run(probeFeeds, ['log_mag', 'noise_log_mag']));
    const lowCreakProbeLm = hasLowCreak ? await runLowCreakProbe() : undefined;

    const rendered = synthesizeTract2VoxV5WidePost(
      m33Norm,
      f0,
      voiced,
      excStft,
      {
        log_mag: outputs.log_mag.data as Float32Array,
        delta_cos: outputs.delta_cos.data as Float32Array,
        delta_sin: outputs.delta_sin.data as Float32Array,
        free_cos: outputs.free_cos.data as Float32Array,
        free_sin: outputs.free_sin.data as Float32Array,
        noise_log_mag: outputs.noise_log_mag.data as Float32Array,
      },
      excHi,
      probeOut.log_mag.data as Float32Array,
      stftProbe.excLogMag,
      probeOut.noise_log_mag.data as Float32Array,
      noise.nWb,
      params,
      lowCreakProbeLm,
    );
    if (rendered.length !== count * HOP_24K || !rendered.every(Number.isFinite)) {
      throw new Error(labT('errVocoderWideOutput'));
    }
    return rendered;
  } finally {
    for (const tensor of disposables) tensor.dispose();
  }
}

function createPressureGate24k(m33Rows: readonly number[][], sampleCount: number): (at: number) => number {
  const gate = new Float32Array(m33Rows.length);
  for (let i = 0; i < m33Rows.length; i++) {
    const pa = m33Rows[i][20];
    gate[i] = Math.min(1, Math.max(0, (pa - 2) / 18));
  }
  if (sampleCount < SILENCE_SMOOTH_24K) {
    return (at: number) => gate[Math.min(gate.length - 1, Math.floor(at / HOP_24K))];
  }
  const integral = new Float64Array(gate.length + 1);
  for (let i = 0; i < gate.length; i++) {
    integral[i + 1] = integral[i] + gate[i] * HOP_24K;
  }
  const sumThrough = (at: number): number => {
    const clamped = Math.min(sampleCount, Math.max(0, at));
    const frame = Math.min(gate.length, Math.floor(clamped / HOP_24K));
    const inside = clamped - frame * HOP_24K;
    return integral[frame] + (inside > 0 && frame < gate.length ? gate[frame] * inside : 0);
  };
  const half = SILENCE_SMOOTH_24K / 2;
  const invWidth = 1 / SILENCE_SMOOTH_24K;
  return (at: number) => (sumThrough(at + half) - sumThrough(at - half)) * invWidth;
}

function postProcess24k(
  rawPadded24k: Float32Array,
  coreRows: readonly number[][],
): Float32Array<ArrayBuffer> {
  const coreSamples = coreRows.length * HOP_24K;
  const startOffset = EDGE_FRAMES * HOP_24K;
  const out = new Float32Array(new ArrayBuffer(coreSamples * 4));
  const [b0, b1, b2, a1, a2] = HPF_24K;
  let z1 = 0;
  let z2 = 0;
  const gateAt = createPressureGate24k(coreRows, coreSamples);
  const edgeFade = Math.min(CLIP_EDGE_FADE_24K, Math.floor(coreSamples / 4));

  for (let i = 0; i < coreSamples; i++) {
    const x = rawPadded24k[startOffset + i] ?? 0;
    const hp = b0 * x + z1;
    z1 = b1 * x - a1 * hp + z2;
    z2 = b2 * x - a2 * hp;
    let gain = gateAt(i);
    if (edgeFade > 1) {
      if (i < edgeFade) gain *= i / (edgeFade - 1);
      else if (coreSamples - 1 - i < edgeFade) gain *= (coreSamples - 1 - i) / (edgeFade - 1);
    }
    out[i] = hp * gain;
  }
  return out;
}

function resampleFrom24k(wav24k: Float32Array<ArrayBuffer>, targetRate: number): Float32Array<ArrayBuffer> {
  if (targetRate === VOCODER_SR_HZ) return wav24k;
  if (targetRate === 48_000) {
    const out48k = new Float32Array(new ArrayBuffer(wav24k.length * 2 * 4));
    for (let i = 0; i < out48k.length; i++) {
      out48k[i] = resampleVocoderSample(wav24k, i);
    }
    return out48k;
  }
  const outLen = Math.max(1, Math.round((wav24k.length * targetRate) / VOCODER_SR_HZ));
  const out = new Float32Array(new ArrayBuffer(outLen * 4));
  const ratio = VOCODER_SR_HZ / targetRate;
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = wav24k[Math.min(wav24k.length - 1, idx)];
    const s1 = wav24k[Math.min(wav24k.length - 1, idx + 1)];
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

async function renderWav(
  resources: VocoderResources,
  nFrames50: number,
  m33PhysFlat: Float32Array,
  m33F0: Float32Array,
  m33Voiced: Float32Array,
  embedding: Float32Array,
  sampleRate: number,
): Promise<{ readonly wavBuffer: ArrayBuffer; readonly durationSec: number }> {
  if (m33F0.length !== nFrames50 || m33Voiced.length !== nFrames50) {
    throw new RangeError('m33F0 / m33Voiced 长度与 nFrames50 不一致');
  }
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError(`sampleRate (${sampleRate}) 须为正有限采样率`);
  }

  const coreRows = unpackM33Flat(m33PhysFlat, nFrames50);
  const padded = padM33Series(coreRows, m33F0, m33Voiced, EDGE_FRAMES);
  const spk = normalizeSpeakerEmbedding(embedding);
  const windows = planChunkWindows(padded.m33Rows);

  let rawPadded24k: Float32Array<ArrayBuffer>;
  if (windows.length === 1) {
    rawPadded24k = await inferVocoderSlice(resources, padded.m33Rows, padded.f0Hz, padded.voiced, spk);
  } else {
    rawPadded24k = new Float32Array(new ArrayBuffer(padded.m33Rows.length * HOP_24K * 4));
    let previousTail: Float32Array = new Float32Array(0);
    for (const { start, end, leftSilent } of windows) {
      const first = Math.max(0, start - VOCODER_CONTEXT_FRAMES);
      const last = Math.min(padded.m33Rows.length, end + VOCODER_CONTEXT_FRAMES);
      const rendered = await inferVocoderSlice(
        resources,
        padded.m33Rows.slice(first, last),
        padded.f0Hz.subarray(first, last),
        padded.voiced.subarray(first, last),
        spk,
      );
      const normalStart = (start - first) * HOP_24K;
      const coreLength = (end - start) * HOP_24K;
      const dst = start * HOP_24K;
      const overlap = Math.min(HOP_24K, previousTail.length, normalStart, coreLength);
      const maxShift = Math.min(MAX_PHASE_SHIFT_24K, normalStart, rendered.length - normalStart - coreLength);
      const shifted = normalStart + (
        !leftSilent && overlap >= 64
          ? bestPhaseShift(previousTail.subarray(0, overlap), rendered, normalStart, maxShift)
          : 0
      );
      rawPadded24k.set(rendered.subarray(shifted, shifted + coreLength), dst);
      if (!leftSilent && overlap >= 64) {
        for (let i = 0; i < overlap; i++) {
          const w = 0.5 * (1 - Math.cos((Math.PI * (i + 0.5)) / overlap));
          rawPadded24k[dst + i] = (1 - w) * previousTail[i] + w * rawPadded24k[dst + i];
        }
      } else if (leftSilent && dst >= 48 && Math.abs(rawPadded24k[dst - 1] - rawPadded24k[dst]) > 0.02) {
        for (let i = 0; i < 48; i++) {
          rawPadded24k[dst - 48 + i] *= 1 - i / 47;
          rawPadded24k[dst + i] *= i / 47;
        }
      }
      previousTail = rendered.subarray(normalStart + coreLength, normalStart + coreLength + HOP_24K);
    }
  }

  const wav24k = postProcess24k(rawPadded24k, coreRows);
  const outSamples = resampleFrom24k(wav24k, sampleRate);
  const wavBuffer = encodeMonoWavBuffer(outSamples, sampleRate, { targetPeak: 0.80, normalize: true });
  const durationSec = Math.round((nFrames50 / 50) * 1000) / 1000;
  return { wavBuffer, durationSec };
}

let queue = Promise.resolve();
const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<LabVocoderRequest>) => void) | null;
  postMessage(message: LabVocoderResponse, transfer?: Transferable[]): void;
};

workerScope.onmessage = ({ data }: MessageEvent<LabVocoderRequest>) => {
  queue = queue.then(async () => {
    try {
      if (data.lang) setActiveLabLang(data.lang);
      const resources = await ensureVocoderResources(data.appBase, data.numThreads);
      if (data.op === 'init') {
        workerScope.postMessage({
          id: data.id,
          ok: true,
          op: 'init',
          numThreads: resources.numThreads,
        });
        return;
      }

      const outRate = data.sampleRate ?? VOCODER_SR_HZ;
      const { wavBuffer, durationSec } = await renderWav(
        resources,
        data.nFrames50,
        data.m33PhysFlat,
        data.m33F0,
        data.m33Voiced,
        data.embedding,
        outRate,
      );
      workerScope.postMessage(
        {
          id: data.id,
          ok: true,
          op: 'render',
          wavBuffer,
          durationSec,
        },
        [wavBuffer],
      );
    } catch (error) {
      workerScope.postMessage({
        id: data.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
};
