import { browserSession, Tensor } from './browser-onnx';
import { browserModelBytes, browserModelCatalog } from './browser-models';
import {
  HIGH_F0_PROBE_HZ,
  HIGH_F0_XOVER_HI,
  HIGH_F0_XOVER_LO,
  LOW_F0_TIMBRE_HI,
  m27PaToM33Phys,
  M33_WIDTH,
  normalizeM33Rows,
} from './browser-m33';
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
} from './browser-vocoder-v5-dsp';
import { VOCODER_CONTEXT_FRAMES, VOCODER_HOP_24K } from './browser-vocoder-chunks';
import type { BrowserArticulationSpan } from './browser-ipa2tract';
import type { SynthesisWorkerReply } from './browser-synthesis-worker';
import { buildBrowserTimbreAnchorM33, type SynthesisTimbreAnchor } from './timbre-anchor';

const SPEAKER_WIDTH = 512;
const HOP_24K = VOCODER_HOP_24K;
const EDGE_FRAMES = 4;
const MAX_CHUNK = 500;
const HARD_MAX_CHUNK = 600;
const MIN_CHUNK = 150;
const MIN_TAIL = 50;
const MAX_SHIFT = 96;
const SILENCE_PA = 1.5;

interface Chunk {
  start: number;
  end: number;
  leftSilent: boolean;
}

export interface VocoderRequest {
  rows: number[][];
  m33Rows?: number[][];
  f0Hz?: Float32Array | number[];
  voiced?: Float32Array | number[];
  embedding: Float32Array;
  spans: readonly BrowserArticulationSpan[];
  stepHz: number;
  timbreAnchor?: SynthesisTimbreAnchor;
}

export interface VocoderSliceRequest {
  operation: 'slice';
  rows?: number[][];
  m33Rows: number[][];
  f0Hz: Float32Array | number[];
  voiced: Float32Array | number[];
  embedding: Float32Array;
  profile?: 'parallel-chunk';
  timbreAnchor?: SynthesisTimbreAnchor;
}

export type VocoderRenderRequest = VocoderRequest | VocoderSliceRequest | { prepare: true };

let nsfParamsPromise: Promise<M33V5NsfParams> | undefined;

function bestPause(pauses: readonly [number, number][], left: number, right: number, preferred?: number): number {
  let best = -1;
  let score = -Infinity;
  for (const [start, end] of pauses) {
    const center = Math.floor((start + end) / 2);
    const candidate = (end - start) * 4 - (preferred === undefined ? 0 : Math.abs(center - preferred) * 0.15);
    if (center >= left && center <= right && candidate > score) {
      score = candidate;
      best = center;
    }
  }
  return best;
}

function roundEven(value: number): number {
  const whole = Math.floor(value);
  return value - whole === 0.5 && whole % 2 === 0 ? whole : Math.round(value);
}

function planChunks(controls: readonly number[][], spans: readonly BrowserArticulationSpan[], stepHz: number): Chunk[] {
  const prCol = controls[0]?.length === M33_WIDTH ? 20 : 18;
  const pauses: [number, number][] = [];
  const silenceSpans: [number, number][] = [];
  const closureCenters: number[] = [];
  const boundaries: number[] = [];
  const scale = 50 / stepHz;
  for (const span of spans) {
    const start = Math.min(controls.length, roundEven(span.start_frame * scale) + EDGE_FRAMES);
    const end = Math.min(controls.length, roundEven(span.end_frame * scale) + EDGE_FRAMES);
    if (end <= start) continue;
    if (span.phase === 'silence' || ['sil', 'sp', 'pau', ''].includes(span.ipa.trim().toLowerCase())) {
      silenceSpans.push([start, end]);
    } else if (span.phase === 'closure') {
      closureCenters.push(Math.floor((start + end) / 2));
    }
    boundaries.push(start, end);
  }
  boundaries.sort((a, b) => a - b);
  for (let i = 0; i < controls.length;) {
    if (controls[i][prCol] > SILENCE_PA) {
      i++;
      continue;
    }
    let end = i + 1;
    while (end < controls.length && controls[end][prCol] <= SILENCE_PA) end++;
    if (end - i >= 4) pauses.push([i, end]);
    i = end;
  }
  const chunks: Chunk[] = [];
  let start = 0;
  let leftSilent = true;
  while (start < controls.length) {
    const remaining = controls.length - start;
    const searchEnd = Math.min(controls.length - MIN_TAIL, start + MAX_CHUNK);
    const preference = remaining > MAX_CHUNK ? start + Math.floor(MAX_CHUNK * 0.85) : undefined;
    const minSilence = preference === undefined ? 4 : 2;
    let end = -1;
    if (remaining >= MIN_CHUNK + MIN_TAIL) {
      end = bestPause(silenceSpans.filter(([a, b]) => b - a >= minSilence), start + MIN_CHUNK, searchEnd, preference);
      if (end < 0) end = bestPause(pauses, start + MIN_CHUNK, searchEnd, preference);
    }
    let endSilent = end >= 0;
    if (end < 0 && remaining <= HARD_MAX_CHUNK) end = controls.length;
    if (end < 0) {
      const searchStart = start + Math.floor(MAX_CHUNK * 0.6);
      const mid = start + Math.floor(MAX_CHUNK * 0.85);
      const closures = closureCenters.filter((i) => i >= searchStart && i <= searchEnd);
      const phones = boundaries.filter((i) => i >= searchStart && i <= searchEnd);
      const markerCandidates = closures.length ? closures : phones;
      const choices = markerCandidates.length ? markerCandidates
        : Array.from({ length: searchEnd - searchStart + 1 }, (_, i) => searchStart + i);
      let best = Infinity;
      for (const i of choices) {
        const current = controls[i];
        const previous = controls[i - 1];
        let velocity = 0;
        for (let col = 0; col < 17; col++) velocity += Math.abs(current[col] - previous[col]) / 17;
        const energy = velocity + 0.35 * Math.min(1.5, current[prCol] / 800)
          + (markerCandidates.length ? Math.abs(i - mid) * 0.001 : 0);
        if (energy < best) {
          best = energy;
          end = i;
        }
      }
      endSilent = controls[end][prCol] <= SILENCE_PA;
    }
    chunks.push({ start, end, leftSilent });
    start = end;
    leftSilent = endSilent;
  }
  return chunks;
}

function bestPhaseShift(ref: Float32Array, candidate: Float32Array, from: number, maxShift: number): number {
  const referencePower = ref.reduce((sum, sample) => sum + sample * sample, 0);
  if (referencePower < 1e-10 || maxShift < 4) return 0;
  let best = -2;
  let shift = 0;
  for (let lag = -maxShift; lag <= maxShift; lag++) {
    let dot = 0;
    let power = 0;
    for (let i = 0; i < ref.length; i++) {
      const sample = candidate[from + lag + i];
      dot += sample * ref[i];
      power += sample * sample;
    }
    if (power < 1e-10) continue;
    const score = dot / Math.sqrt(referencePower * power);
    if (score > best) {
      best = score;
      shift = lag;
    }
  }
  return shift;
}

function loadNsfParams(): Promise<M33V5NsfParams> {
  nsfParamsPromise ??= (async () => {
    const catalog = await browserModelCatalog();
    if (!catalog['tract2vox-m33-nsf-params']) return { ...DEFAULT_M33_V5_NSF_PARAMS };
    const bytes = await browserModelBytes('tract2vox-m33-nsf-params');
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<M33V5NsfParams>;
    return { ...DEFAULT_M33_V5_NSF_PARAMS, ...parsed };
  })().catch((error) => {
    nsfParamsPromise = undefined;
    throw error;
  });
  return nsfParamsPromise;
}

function loadVocoderResources(profile?: 'parallel-chunk') {
  return Promise.all([browserSession('Tract2Vox-Lite', profile), loadNsfParams()] as const);
}

function normalizeSpk(embedding: Float32Array): Float32Array<ArrayBuffer> {
  const spk = new Float32Array(SPEAKER_WIDTH);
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

async function inferVocoderSlice(
  [session, params]: Awaited<ReturnType<typeof loadVocoderResources>>,
  m33Rows: number[][],
  f0In: Float32Array | number[],
  voicedIn: Float32Array | number[],
  embedding: Float32Array,
): Promise<Float32Array<ArrayBuffer>> {
  const count = m33Rows.length;
  if (count === 0) return new Float32Array(0);
  const m33Norm = normalizeM33Rows(m33Rows);
  const f0 = f0In instanceof Float32Array ? new Float32Array(f0In) : Float32Array.from(f0In);
  const voiced = voicedIn instanceof Float32Array ? new Float32Array(voicedIn) : Float32Array.from(voicedIn);
  const spk = normalizeSpk(embedding);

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
        throw new Error('Tract2Vox-Lite M33 返回的音频长度或数值无效。');
      }
      return rendered;
    }

    // High-F0 extension (> 600 Hz): wideband Glottis-NSF + 240 Hz modal probe deconvolved tract FIR
    const { excBase, excHi } = synthesizeWidebandGlottisExcV5_24k(m33Norm, f0, voiced, noise, params);
    const excStft = computeExcitationStft100Hz(excBase);
    const f0NnSafe = new Float32Array(count);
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

    const probeM33Norm = buildHighF0ModalProbeM33Norm(m33Norm, f0, voiced, params);
    const probeF0 = new Float32Array(count);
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
      throw new Error('Tract2Vox-Lite M33 返回的音频长度或数值无效。');
    }
    return rendered;
  } finally {
    for (const tensor of disposables) tensor.dispose();
  }
}

const ANCHOR_SILENCE_TRIM_PAD_FRAMES = 3; // 60 ms safety margin around active audio when trimming dead silence
const ANCHOR_MAX_TRAIL_SIL_FRAMES = 6; // 120 ms cap on anchor trailing silence so GroupNorm stats are not diluted

async function inferVocoderSliceWithAnchor(
  resources: Awaited<ReturnType<typeof loadVocoderResources>>,
  m33Rows: number[][],
  f0In: Float32Array | number[],
  voicedIn: Float32Array | number[],
  embedding: Float32Array,
  timbreAnchor?: SynthesisTimbreAnchor,
): Promise<Float32Array<ArrayBuffer>> {
  if (!timbreAnchor) {
    return inferVocoderSlice(resources, m33Rows, f0In, voicedIn, embedding);
  }
  const count = m33Rows.length;
  if (count === 0) return new Float32Array(0);
  const f0 = f0In instanceof Float32Array ? f0In : Float32Array.from(f0In);
  const voiced = voicedIn instanceof Float32Array ? voicedIn : Float32Array.from(voicedIn);

  let firstActive = -1;
  let lastActive = -1;
  for (let i = 0; i < count; i++) {
    const row = m33Rows[i];
    if ((row[20] ?? 0) > 1.5 || voiced[i] > 0.05 || (row[30] ?? 0) > 0.05) {
      if (firstActive < 0) firstActive = i;
      lastActive = i;
    }
  }
  if (firstActive < 0) return new Float32Array(count * HOP_24K);

  const tA = Math.max(0, firstActive - ANCHOR_SILENCE_TRIM_PAD_FRAMES);
  const tB = Math.min(count, lastActive + 1 + ANCHOR_SILENCE_TRIM_PAD_FRAMES);
  const anchor = buildBrowserTimbreAnchorM33(timbreAnchor);
  if (!anchor) return inferVocoderSlice(resources, m33Rows, f0, voiced, embedding);

  let ancLastActive = -1;
  for (let i = anchor.lengthFrames - 1; i >= 0; i--) {
    const row = anchor.m33Rows[i];
    if ((row[20] ?? 0) > 1.5 || anchor.voiced[i] > 0.05 || (row[30] ?? 0) > 0.05) {
      ancLastActive = i;
      break;
    }
  }
  const ancLen = ancLastActive >= 0
    ? Math.min(anchor.lengthFrames, ancLastActive + 1 + ANCHOR_MAX_TRAIL_SIL_FRAMES)
    : anchor.lengthFrames;
  const ancRows = ancLen < anchor.lengthFrames ? anchor.m33Rows.slice(0, ancLen) : anchor.m33Rows;
  const ancF0 = ancLen < anchor.lengthFrames ? anchor.f0Hz.subarray(0, ancLen) : anchor.f0Hz;
  const ancVoiced = ancLen < anchor.lengthFrames ? anchor.voiced.subarray(0, ancLen) : anchor.voiced;

  const actLen = tB - tA;
  const catM33 = ancRows.concat(m33Rows.slice(tA, tB));
  const catF0 = new Float32Array(ancLen + actLen);
  catF0.set(ancF0, 0);
  catF0.set(f0.subarray(tA, tB), ancLen);
  const catVoiced = new Float32Array(ancLen + actLen);
  catVoiced.set(ancVoiced, 0);
  catVoiced.set(voiced.subarray(tA, tB), ancLen);

  const renderedFull = await inferVocoderSlice(resources, catM33, catF0, catVoiced, embedding);
  const actAudio = renderedFull.subarray(ancLen * HOP_24K);
  if (tA === 0 && tB === count) {
    return new Float32Array(actAudio);
  }
  const out = new Float32Array(count * HOP_24K);
  out.set(actAudio, tA * HOP_24K);
  return out;
}

function resolveM33Series(data: VocoderRequest): { m33Rows: number[][]; f0Hz: Float32Array; voiced: Float32Array } {
  if (
    data.m33Rows && data.m33Rows.length > 0
    && data.f0Hz && data.f0Hz.length === data.m33Rows.length
    && data.voiced && data.voiced.length === data.m33Rows.length
  ) {
    return {
      m33Rows: data.m33Rows,
      f0Hz: data.f0Hz instanceof Float32Array ? data.f0Hz : Float32Array.from(data.f0Hz),
      voiced: data.voiced instanceof Float32Array ? data.voiced : Float32Array.from(data.voiced),
    };
  }
  const lifted = m27PaToM33Phys(data.rows);
  return { m33Rows: lifted.m33Phys, f0Hz: lifted.f0Hz, voiced: lifted.voiced };
}

async function renderVocoder(data: VocoderRequest): Promise<Float32Array<ArrayBuffer>> {
  const resources = await loadVocoderResources();
  const { m33Rows, f0Hz, voiced } = resolveM33Series(data);
  const chunks = planChunks(m33Rows, data.spans, data.stepHz);
  const waveform = new Float32Array(m33Rows.length * HOP_24K);
  let previousTail: Float32Array = new Float32Array(0);
  for (const { start, end, leftSilent } of chunks) {
    const first = Math.max(0, start - VOCODER_CONTEXT_FRAMES);
    const last = Math.min(m33Rows.length, end + VOCODER_CONTEXT_FRAMES);
    const rendered = await inferVocoderSliceWithAnchor(
      resources,
      m33Rows.slice(first, last),
      f0Hz.subarray(first, last),
      voiced.subarray(first, last),
      data.embedding,
      data.timbreAnchor,
    );
    const normalStart = (start - first) * HOP_24K;
    const coreLength = (end - start) * HOP_24K;
    const dst = start * HOP_24K;
    const overlap = Math.min(HOP_24K, previousTail.length, normalStart, coreLength);
    const maxShift = Math.min(MAX_SHIFT, normalStart, rendered.length - normalStart - coreLength);
    const reference = previousTail.subarray(0, overlap);
    const shifted = normalStart + (!leftSilent && overlap >= 64 ? bestPhaseShift(reference, rendered, normalStart, maxShift) : 0);
    waveform.set(rendered.subarray(shifted, shifted + coreLength), dst);
    if (!leftSilent && overlap >= 64) {
      for (let i = 0; i < overlap; i++) {
        const weight = 0.5 * (1 - Math.cos(Math.PI * (i + 0.5) / overlap));
        waveform[dst + i] = (1 - weight) * previousTail[i] + weight * waveform[dst + i];
      }
    } else if (leftSilent && dst >= 48 && Math.abs(waveform[dst - 1] - waveform[dst]) > 0.02) {
      for (let i = 0; i < 48; i++) {
        waveform[dst - 48 + i] *= 1 - i / 47;
        waveform[dst + i] *= i / 47;
      }
    }
    previousTail = rendered.subarray(normalStart + coreLength, normalStart + coreLength + HOP_24K);
    if (chunks.length > 1) await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  return waveform;
}

let queue = Promise.resolve();
const queued = new Set<number>();
const worker = self as unknown as Pick<Worker, 'onmessage' | 'postMessage'>;
worker.onmessage = ({ data }: MessageEvent<(VocoderRenderRequest & { id: number }) | { cancel: number }>) => {
  if ('cancel' in data) {
    queued.delete(data.cancel);
    return;
  }
  queued.add(data.id);
  queue = queue.then(async () => {
    if (!queued.delete(data.id)) return;
    try {
      if ('prepare' in data) {
        await loadVocoderResources();
        worker.postMessage({ id: data.id, result: undefined } satisfies SynthesisWorkerReply<void>);
        return;
      }
      const samples = 'operation' in data
        ? await inferVocoderSliceWithAnchor(
          await loadVocoderResources(data.profile), data.m33Rows, data.f0Hz, data.voiced, data.embedding, data.timbreAnchor,
        )
        : await renderVocoder(data);
      worker.postMessage({ id: data.id, result: samples } satisfies SynthesisWorkerReply<Float32Array>, [samples.buffer]);
    } catch (error) {
      worker.postMessage({
        id: data.id, error: error instanceof Error ? error.message : String(error),
      } satisfies SynthesisWorkerReply<Float32Array>);
    }
  });
};
