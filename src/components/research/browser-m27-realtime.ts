import { analyzeBrowserTract50Hz, extractBrowserSpeakerEmbedding } from '@/data/browser-audio-analysis';
import { M27_REST_PA, M27_WIDTH } from '@/data/browser-m27';
import { F0_WIDE_MAX, F0_WIDE_MIN, M33_WIDTH, REST_M33_PHYS } from '@/data/browser-m33';
import { defaultBrowserFemaleSpeakerEmbedding, defaultBrowserSpeakerEmbedding } from '@/data/browser-synthesis';
import { DEFAULT_FEMALE_SPEAKER_F0_HZ, DEFAULT_FEMALE_SPEAKER_ID } from '@/data/synthesis-speaker';
import { renderBrowserVocoder } from '@/data/browser-vocoder';
import { browserM27Animation } from './browser-m27-geometry';
import type { RealtimeOptions, RealtimeStepPayload } from './m27-realtime';

export const BROWSER_LIVE_BUILTIN_FEMALE_KEY = 'builtin:default-female';
export const BROWSER_LIVE_BUILTIN_MALE_KEY = 'builtin:default-male';

const ANALYSIS_HOP = 320;
const ANALYSIS_RATE = 16_000;
const VOCODER_HOP = 480;
const VOCODER_RATE = 24_000;
const OVERLAP_24K = 720;
const SILENCE_RMS = 0.0075;
const FULL_SPEECH_RMS = 0.028;

interface SpeakerReference { embedding: Float32Array; medianF0Hz: number | null }
const speakerReferences = new Map<string, SpeakerReference>();

export function cacheBrowserLiveReference(key: string, reference: SpeakerReference): void {
  speakerReferences.delete(key);
  speakerReferences.set(key, reference);
  if (speakerReferences.size > 8) speakerReferences.delete(speakerReferences.keys().next().value!);
}

export async function prepareBrowserBuiltinLiveReference(
  profile: 'default-male' | 'default-female' | 'jingjing-lecture',
): Promise<{ speakerKey: string; medianF0Hz: number }> {
  const isFemale = profile === DEFAULT_FEMALE_SPEAKER_ID;
  const speakerKey = isFemale ? BROWSER_LIVE_BUILTIN_FEMALE_KEY : BROWSER_LIVE_BUILTIN_MALE_KEY;
  const medianF0Hz = isFemale ? DEFAULT_FEMALE_SPEAKER_F0_HZ : 165;
  const embedding = await (isFemale ? defaultBrowserFemaleSpeakerEmbedding() : defaultBrowserSpeakerEmbedding());
  cacheBrowserLiveReference(speakerKey, { embedding, medianF0Hz });
  return { speakerKey, medianF0Hz };
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function frameLevels(window: Float32Array): Float32Array {
  return Float32Array.from({ length: Math.floor(window.length / ANALYSIS_HOP) }, (_, index) => {
    let squares = 0;
    for (let i = index * ANALYSIS_HOP; i < (index + 1) * ANALYSIS_HOP; i++) squares += window[i] ** 2;
    return Math.sqrt(squares / ANALYSIS_HOP + 1e-12);
  });
}

function rmsGate(level: number): number {
  return clamp((level - SILENCE_RMS) / (FULL_SPEECH_RMS - SILENCE_RMS), 0, 1);
}

function pressureAt(m33Rows: number[][], sample24k: number): number {
  const progress = clamp(sample24k / VOCODER_HOP - 0.5, 0, m33Rows.length - 1);
  const lo = Math.floor(progress);
  const hi = Math.min(m33Rows.length - 1, lo + 1);
  const a = clamp((m33Rows[lo][20] - 2) / 18, 0, 1);
  const b = clamp((m33Rows[hi][20] - 2) / 18, 0, 1);
  return a + (b - a) * (progress - lo);
}

function limiter(sample: number): number {
  const amplitude = Math.abs(sample);
  return amplitude <= 0.82 ? sample : Math.sign(sample) * (0.82 + 0.13 * Math.tanh((amplitude - 0.82) / 0.13));
}

export class BrowserM27Realtime {
  private lastRow = Array.from(M27_REST_PA);
  private lastM33 = Array.from(REST_M33_PHYS);
  private previousAudio = false;
  private inputPitch?: number;
  private inputVoice?: Float32Array;
  private inputSpeech: Float32Array[] = [];
  private inputSpeechSamples = 0;

  private async speaker(opts: RealtimeOptions, core: Float32Array, speech: boolean, signal?: AbortSignal) {
    if (!opts.useTimbreModel || opts.speakerMode === 'lecture') {
      return {
        embedding: await defaultBrowserSpeakerEmbedding(),
        status: opts.useTimbreModel ? 'lecture-default' : 'builtin-default',
      };
    }
    if (opts.speakerMode === 'reference') {
      let known = speakerReferences.get(opts.speakerKey);
      if (!known && (opts.speakerKey === BROWSER_LIVE_BUILTIN_FEMALE_KEY || opts.speakerKey === BROWSER_LIVE_BUILTIN_MALE_KEY)) {
        const isFemale = opts.speakerKey === BROWSER_LIVE_BUILTIN_FEMALE_KEY;
        known = {
          embedding: await (isFemale ? defaultBrowserFemaleSpeakerEmbedding() : defaultBrowserSpeakerEmbedding()),
          medianF0Hz: isFemale ? DEFAULT_FEMALE_SPEAKER_F0_HZ : 165,
        };
        cacheBrowserLiveReference(opts.speakerKey, known);
      }
      if (!known) throw new Error('请重新准备网页实时参考音色');
      return { embedding: known.embedding, status: 'reference-cached' };
    }
    if (!this.inputVoice && speech) {
      this.inputSpeech.push(core.slice());
      this.inputSpeechSamples += core.length;
      if (this.inputSpeechSamples >= 0.8 * ANALYSIS_RATE) {
        const joined = new Float32Array(this.inputSpeechSamples);
        let offset = 0;
        for (const chunk of this.inputSpeech) { joined.set(chunk, offset); offset += chunk.length; }
        this.inputVoice = await extractBrowserSpeakerEmbedding(joined, signal);
        this.inputSpeech.length = 0;
        this.inputSpeechSamples = 0;
      }
    }
    return this.inputVoice ? { embedding: this.inputVoice, status: 'live-input-locked' }
      : { embedding: await defaultBrowserSpeakerEmbedding(), status: 'warming-input' };
  }

  private pitchRatio(rows: number[][], m33F0: Float32Array, voiced: (number | null)[], opts: RealtimeOptions) {
    const values = voiced.filter((hz, index): hz is number => hz !== null && rows[index][18] > 150 && rows[index][23] > 0.12).sort((a, b) => a - b);
    if (values.length >= 3) {
      const mid = Math.floor(values.length / 2);
      const estimate = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
      this.inputPitch = this.inputPitch === undefined ? estimate : 0.75 * this.inputPitch + 0.25 * estimate;
    }
    const target = opts.speakerPitchMatch !== false
      ? !opts.useTimbreModel || opts.speakerMode === 'lecture'
        ? 165
        : opts.speakerMode === 'reference' ? speakerReferences.get(opts.speakerKey)?.medianF0Hz ?? null : null
      : null;
    const ratio = target && this.inputPitch ? clamp(target / this.inputPitch, 0.40, 2.50) : 1;
    if (Math.abs(ratio - 1) > 0.001) {
      for (let i = 0; i < rows.length; i++) {
        rows[i][17] = clamp(rows[i][17] * ratio, F0_WIDE_MIN, F0_WIDE_MAX);
        m33F0[i] = clamp(m33F0[i] * ratio, F0_WIDE_MIN, F0_WIDE_MAX);
      }
    }
    return { ratio, target };
  }

  async step(
    window: Float32Array, emitFrames: number, lookahead: number, opts: RealtimeOptions, signal?: AbortSignal,
  ): Promise<RealtimeStepPayload> {
    if (opts.phonationPreset && opts.phonationPreset !== 'none') {
      throw new Error('网页实时合成暂未接入发声类型预设，请选择原声');
    }
    signal?.throwIfAborted();
    const started = performance.now();
    const frames = Math.floor(window.length / ANALYSIS_HOP);
    const end = Math.max(1, frames - lookahead);
    const first = Math.max(0, end - emitFrames);
    const levels = frameLevels(window);
    const peak = Math.max(...levels.subarray(Math.max(0, first - 2), Math.min(frames, end + 2)));
    const silent = peak < SILENCE_RMS;
    let rows: number[][];
    let m33Rows: number[][];
    let m33F0: Float32Array;
    let m33Voiced: Float32Array;
    let pitch = { ratio: 1, target: null as number | null };
    if (silent) {
      const len = end - first;
      rows = Array.from({ length: len }, () => {
        this.lastRow = this.lastRow.map((value, j) => 0.55 * value + 0.45 * M27_REST_PA[j]);
        this.lastRow[18] = this.lastRow[23] = 0;
        return this.lastRow;
      });
      m33Rows = Array.from({ length: len }, () => {
        this.lastM33 = this.lastM33.map((value, j) => 0.55 * value + 0.45 * REST_M33_PHYS[j]);
        this.lastM33[20] = this.lastM33[25] = this.lastM33[30] = 0;
        return this.lastM33;
      });
      m33F0 = new Float32Array(len).fill(130);
      m33Voiced = new Float32Array(len);
    } else {
      const analysis = await analyzeBrowserTract50Hz(window, false, signal);
      rows = Array.from({ length: frames }, (_, i) => {
        const source = analysis.values.subarray(i * M27_WIDTH, (i + 1) * M27_WIDTH);
        const gate = rmsGate(levels[i]);
        return Array.from(source, (value, j) => j === 17 ? value : gate * value + (1 - gate) * M27_REST_PA[j]);
      });
      m33Rows = Array.from({ length: frames }, (_, i) => {
        const source = analysis.m33Values.subarray(i * M33_WIDTH, (i + 1) * M33_WIDTH);
        const gate = rmsGate(levels[i]);
        return Array.from(source, (value, j) => gate * value + (1 - gate) * REST_M33_PHYS[j]);
      });
      m33F0 = new Float32Array(analysis.m33F0);
      m33Voiced = Float32Array.from(analysis.m33Voiced, (v, i) => v * rmsGate(levels[i]));
      pitch = this.pitchRatio(rows, m33F0, analysis.f0Hz, opts);
      for (const [i, weight] of [[first, 0.45], [first + 1, 0.20]]) {
        if (i >= end) break;
        rows[i] = rows[i].map((value, j) => j === 17 ? value : weight * this.lastRow[j] + (1 - weight) * value);
        m33Rows[i] = m33Rows[i].map((value, j) => weight * this.lastM33[j] + (1 - weight) * value);
      }
      this.lastRow = rows[end - 1];
      this.lastM33 = m33Rows[end - 1];
    }
    const emitted = silent ? rows : rows.slice(first, end);
    const geometry = opts.includeTractGeometry ? browserM27Animation(emitted, signal) : Promise.resolve(undefined);
    const audioPromise = opts.synthesizeAudio
      ? this.audio(rows, m33Rows, m33F0, m33Voiced, window, first, end, lookahead, silent, peak, opts, signal)
      : Promise.resolve({ audioFloat32: undefined, overlap: 0, status: 'off' });
    const [animation, audio] = await Promise.all([geometry, audioPromise]);
    signal?.throwIfAborted();
    this.previousAudio = opts.synthesizeAudio;
    const last = emitted[emitted.length - 1];
    return {
      ok: true, emit_frames: emitted.length, silent, m27_50hz_pa: emitted,
      tract_glottis_anim: animation, f0_hz: last[17], pr_pa: last[18], voiced: !silent && last[18] > 150 && last[23] > 0.12,
      timbre_status: audio.status, speaker_f0_ratio: pitch.ratio, speaker_target_f0_hz: pitch.target,
      audioFloat32: audio.audioFloat32, overlap_left_samples: audio.overlap, audio_sr: VOCODER_RATE,
      compute_ms: Math.round(performance.now() - started),
    };
  }

  private async audio(
    rows: number[][], m33Rows: number[][], m33F0: Float32Array, m33Voiced: Float32Array,
    window: Float32Array, first: number, end: number, lookahead: number, silent: boolean,
    peak: number, opts: RealtimeOptions, signal?: AbortSignal,
  ) {
    if (silent) {
      const overlap = this.previousAudio ? OVERLAP_24K : 0;
      return { audioFloat32: new Float32Array((end - first) * VOCODER_HOP + overlap), overlap, status: 'idle' };
    }
    const speaker = await this.speaker(opts, window.subarray(first * ANALYSIS_HOP, end * ANALYSIS_HOP), peak >= 0.7 * FULL_SPEECH_RMS, signal);
    const left = Math.min(32, 14 + lookahead, first);
    const right = Math.min(20, rows.length - end);
    const cStart = first - left;
    const cEnd = end + right;
    const contextRows = rows.slice(cStart, cEnd);
    const contextM33 = m33Rows.slice(cStart, cEnd);
    const raw = await renderBrowserVocoder(contextRows, speaker.embedding, [], 50, signal, {
      m33Rows: contextM33,
      f0Hz: m33F0.subarray(cStart, cEnd),
      voiced: m33Voiced.subarray(cStart, cEnd),
    });
    const overlap = Math.min(OVERLAP_24K, left * VOCODER_HOP);
    const start = left * VOCODER_HOP - overlap;
    const count = (end - first) * VOCODER_HOP + overlap;
    if (raw.length < start + count) throw new Error('浏览器实时声码器输出长度不足');
    const audioFloat32 = Float32Array.from({ length: count }, (_, i) => limiter(raw[start + i] * pressureAt(contextM33, start + i)));
    return { audioFloat32, overlap, status: speaker.status };
  }
}

export async function warmUpBrowserRealtime(options: RealtimeOptions, frames: number, emit: number, lookahead: number, signal: AbortSignal): Promise<void> {
  if (options.synthesizeAudio && options.useTimbreModel && options.speakerMode === 'reference' && !speakerReferences.has(options.speakerKey)) {
    if (options.speakerKey === BROWSER_LIVE_BUILTIN_FEMALE_KEY) {
      await prepareBrowserBuiltinLiveReference('default-female');
    } else if (options.speakerKey === BROWSER_LIVE_BUILTIN_MALE_KEY) {
      await prepareBrowserBuiltinLiveReference('default-male');
    } else {
      throw new Error('请重新准备网页实时参考音色');
    }
  }
  const tone = Float32Array.from({ length: frames * ANALYSIS_HOP }, (_, i) => 0.12 * Math.sin(2 * Math.PI * 160 * i / ANALYSIS_RATE));
  const state = new BrowserM27Realtime();
  await state.step(tone, emit, lookahead, { ...options, speakerMode: 'lecture', speakerPitchMatch: false }, signal);
  if (options.synthesizeAudio && options.useTimbreModel && options.speakerMode === 'input') {
    await extractBrowserSpeakerEmbedding(tone, signal);
  }
}
