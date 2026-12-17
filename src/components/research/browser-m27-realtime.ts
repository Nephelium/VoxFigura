import { analyzeBrowserTract50Hz, extractBrowserSpeakerEmbedding } from '@/data/browser-audio-analysis';
import {
  F0_SYNTH_MAX,
  F0_WIDE_MIN,
  M33_MAX,
  M33_MIN,
  M33_WIDTH,
  m33PhysToM27PaRow,
  REST_M33_PHYS,
} from '@/data/browser-m33';
import {
  applyM33PhonationMorph,
  computeM33Gates,
  resolveBrowserM33PhonationPreset,
} from '@/data/browser-m33-phonation-morph';
import { defaultBrowserFemaleSpeakerEmbedding, defaultBrowserSpeakerEmbedding } from '@/data/browser-synthesis';
import { DEFAULT_FEMALE_SPEAKER_F0_HZ, DEFAULT_FEMALE_SPEAKER_ID } from '@/data/synthesis-speaker';
import { renderBrowserVocoder } from '@/data/browser-vocoder';
import { browserM27Animation } from './browser-m27-geometry';
import type { RealtimeOptions, RealtimeStepPayload } from './m27-realtime';
import { t } from '@/i18n';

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
  private lastM33 = Array.from(REST_M33_PHYS);
  private lastF0Hz = 130;
  private lastVoiced = 0;
  private emittedFrameCursor = 0;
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
      if (!known) throw new Error(t('research.recon.web.errReprepareTimbre'));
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

  private pitchRatio(m33Rows: number[][], m33F0: Float32Array, m33Voiced: Float32Array, opts: RealtimeOptions) {
    const { voicedGate } = computeM33Gates(m33Rows, m33Voiced, 50);
    const values: number[] = [];
    for (let i = 0; i < m33Rows.length; i++) {
      const hz = m33F0[i];
      if (voicedGate[i] >= 0.5 && Number.isFinite(hz) && hz > 40) values.push(hz);
    }
    values.sort((a, b) => a - b);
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
      for (let i = 0; i < m33F0.length; i++) {
        if (Number.isFinite(m33F0[i]) && m33F0[i] > 1.0) {
          m33F0[i] = clamp(m33F0[i] * ratio, F0_WIDE_MIN, F0_SYNTH_MAX);
        }
      }
    }
    return { ratio, target };
  }

  async step(
    window: Float32Array, emitFrames: number, lookahead: number, opts: RealtimeOptions, signal?: AbortSignal,
  ): Promise<RealtimeStepPayload> {
    const rawPreset = typeof opts.phonationPreset === 'string' ? opts.phonationPreset.trim() : '';
    const phonationId = rawPreset && rawPreset.toLowerCase() !== 'none' ? rawPreset : 'none';
    const presetObj = phonationId !== 'none' ? resolveBrowserM33PhonationPreset(phonationId) : null;
    if (phonationId !== 'none' && !presetObj) {
      throw new Error(t('research.recon.web.errUnknownPhonation', { id: phonationId }));
    }
    signal?.throwIfAborted();
    const started = performance.now();
    const frames = Math.floor(window.length / ANALYSIS_HOP);
    const end = Math.max(1, frames - lookahead);
    const first = Math.max(0, end - emitFrames);
    const levels = frameLevels(window);
    const peak = Math.max(...levels.subarray(Math.max(0, first - 2), Math.min(frames, end + 2)));
    const silent = peak < SILENCE_RMS;
    let m33Rows: number[][];
    let m33F0: Float32Array<ArrayBuffer>;
    let m33Voiced: Float32Array<ArrayBuffer>;
    let emittedM33: number[][];
    let emittedF0: Float32Array<ArrayBuffer>;
    let emittedVoiced: Float32Array<ArrayBuffer>;
    let pitch = { ratio: 1, target: null as number | null };

    if (silent) {
      const len = end - first;
      m33Rows = Array.from({ length: len }, () => {
        this.lastM33 = this.lastM33.map((value, j) => 0.55 * value + 0.45 * REST_M33_PHYS[j]);
        this.lastM33[20] = 0;
        this.lastM33[25] = 0;
        this.lastM33[27] = 0;
        this.lastM33[30] = 0;
        return this.lastM33.slice();
      });
      m33F0 = new Float32Array(len).fill(130);
      m33Voiced = new Float32Array(len);
      this.lastF0Hz = 130;
      this.lastVoiced = 0;
      this.emittedFrameCursor += len;
      emittedM33 = m33Rows;
      emittedF0 = m33F0;
      emittedVoiced = m33Voiced;
    } else {
      const analysis = await analyzeBrowserTract50Hz(window, false, signal);
      m33Rows = Array.from({ length: frames }, (_, i) => {
        const source = analysis.m33Values.subarray(i * M33_WIDTH, (i + 1) * M33_WIDTH);
        const gate = rmsGate(levels[i]);
        return Array.from(source, (value, j) => gate * value + (1 - gate) * REST_M33_PHYS[j]);
      });
      m33F0 = new Float32Array(analysis.m33F0);
      m33Voiced = Float32Array.from(analysis.m33Voiced, (v, i) => v * rmsGate(levels[i]));
      pitch = this.pitchRatio(m33Rows, m33F0, m33Voiced, opts);

      const strength = clamp(opts.phonationStrength ?? 0.85, 0, 1);
      if (presetObj && strength > 1e-4) {
        const useF0 = typeof opts.phonationF0Coupling === 'boolean'
          ? opts.phonationF0Coupling
          : Boolean(presetObj.default_f0_coupling);
        const timeOffsetSec = Math.max(0, this.emittedFrameCursor - first) / 50;
        const morphed = applyM33PhonationMorph(m33Rows, m33F0, m33Voiced, {
          preset: presetObj,
          knots: [{ t: 0, v: strength }, { t: 1, v: strength }],
          interpMode: 'linear',
          enableVoicingGate: true,
          smoothMs: 0,
          enableF0Coupling: useF0,
          creakIrregularity: opts.phonationCreakIrregularity ?? null,
          fps: 50,
          timeOffsetSec,
        });
        m33Rows = morphed.m33Rows;
        m33F0 = morphed.f0Hz;
        m33Voiced = morphed.voiced;
      }

      for (const [offset, wPrev, wF0] of [[0, 0.45, 0.35], [1, 0.20, 0.15]] as const) {
        const idx = first + offset;
        if (idx >= end) break;
        const prevPr = this.lastM33[20];
        const curPr = m33Rows[idx][20];
        m33Rows[idx] = m33Rows[idx].map((value, j) =>
          clamp(wPrev * this.lastM33[j] + (1 - wPrev) * value, M33_MIN[j], M33_MAX[j]),
        );
        m33Voiced[idx] = wPrev * this.lastVoiced + (1 - wPrev) * m33Voiced[idx];
        if (prevPr > 150 && curPr > 150 && this.lastF0Hz > 20 && m33F0[idx] > 20) {
          m33F0[idx] = Math.exp(wF0 * Math.log(this.lastF0Hz) + (1 - wF0) * Math.log(m33F0[idx]));
        }
      }
      emittedM33 = m33Rows.slice(first, end);
      emittedF0 = m33F0.slice(first, end);
      emittedVoiced = m33Voiced.slice(first, end);
      this.lastM33 = emittedM33[emittedM33.length - 1].slice();
      this.lastF0Hz = emittedF0[emittedF0.length - 1] > 1 ? emittedF0[emittedF0.length - 1] : 130;
      this.lastVoiced = emittedVoiced[emittedVoiced.length - 1];
      this.emittedFrameCursor += emittedM33.length;
    }

    const rows = m33Rows.map((r, i) => m33PhysToM27PaRow(r, m33F0[i]));
    const emitted = silent ? rows : rows.slice(first, end);
    const geometry = opts.includeTractGeometry ? browserM27Animation(emitted, signal) : Promise.resolve(undefined);
    const audioPromise = opts.synthesizeAudio
      ? this.audio(rows, m33Rows, m33F0, m33Voiced, window, first, end, lookahead, silent, peak, opts, signal)
      : Promise.resolve({ audioFloat32: undefined, overlap: 0, status: 'off' });
    const [animation, audio] = await Promise.all([geometry, audioPromise]);
    signal?.throwIfAborted();
    this.previousAudio = opts.synthesizeAudio;
    const last = emitted[emitted.length - 1];
    const lastM33 = emittedM33[emittedM33.length - 1];
    const lastVoiced = emittedVoiced[emittedVoiced.length - 1];
    return {
      ok: true,
      engine_mode: 'm33',
      emit_frames: emitted.length,
      silent,
      m33_50hz_phys: emittedM33,
      m33_f0_hz: Array.from(emittedF0, (hz) => Number(hz.toFixed(1))),
      m33_voiced: Array.from(emittedVoiced, (v) => Number(v.toFixed(3))),
      m27_50hz_pa: emitted,
      tract_glottis_anim: animation,
      f0_hz: last[17],
      pr_pa: last[18],
      voiced: !silent && lastM33[20] > 150 && lastM33[25] > 0.12 && lastVoiced > 0.1,
      timbre_status: audio.status,
      phonation_preset: phonationId,
      speaker_f0_ratio: pitch.ratio,
      speaker_target_f0_hz: pitch.target,
      audioFloat32: audio.audioFloat32,
      overlap_left_samples: audio.overlap,
      audio_sr: VOCODER_RATE,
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
    if (raw.length < start + count) throw new Error(t('research.recon.web.errVocoderShort'));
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
      throw new Error(t('research.recon.web.errReprepareTimbre'));
    }
  }
  const tone = Float32Array.from({ length: frames * ANALYSIS_HOP }, (_, i) => 0.12 * Math.sin(2 * Math.PI * 160 * i / ANALYSIS_RATE));
  const state = new BrowserM27Realtime();
  await state.step(tone, emit, lookahead, { ...options, speakerMode: 'lecture', speakerPitchMatch: false }, signal);
  if (options.synthesizeAudio && options.useTimbreModel && options.speakerMode === 'input') {
    await extractBrowserSpeakerEmbedding(tone, signal);
  }
}
