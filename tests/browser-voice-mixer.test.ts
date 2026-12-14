import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MixerAnalysis, MixerPreset, MixerRender } from '@/components/research/voice-mixer';

const capturedSynthPayloads: Array<{
  tract_frames: number[][];
  f0_hz: number[];
  pressure_pa: number[];
  glottis_frames: number[][];
  sample_count: number;
  audio_gain?: string;
  speaker_wav_base64?: string;
  speaker_embedding?: Float32Array;
}> = [];

let queuedAnalysisRows: Array<{ rows27: number[][]; f0Hz: Array<number | null>; pcm16k?: Float32Array }> = [];
let queuedSpeakerEmbeddings: Float32Array[] = [];
let mockCatalogHasVox2Spk = false;

function buildMockPcmForRows(rows27: number[][]): Float32Array {
  const hop = 320;
  const pcm = new Float32Array(rows27.length * hop);
  for (let f = 0; f < rows27.length; f++) {
    const pr = rows27[f]?.[18] ?? 0;
    if (pr <= 0) continue;
    for (let j = 0; j < hop; j++) {
      pcm[f * hop + j] = 0.2 * Math.sin((2 * Math.PI * 160 * (f * hop + j)) / 16000);
    }
  }
  return pcm;
}

vi.mock('@/data/browser-models', () => ({
  browserModelCatalog: vi.fn(async () => (mockCatalogHasVox2Spk ? { 'Vox2Spk-Lite': { path: 'x', bytes: 1, sha256: '0' } } : {})),
}));

vi.mock('@/data/browser-audio-analysis', () => ({
  decodeBrowserAnalysisAudio: vi.fn(async () => {
    const head = queuedAnalysisRows[0];
    if (head?.pcm16k) return head.pcm16k;
    return head ? buildMockPcmForRows(head.rows27) : new Float32Array(1600);
  }),
  extractBrowserSpeakerEmbedding: vi.fn(async () => {
    const next = queuedSpeakerEmbeddings.shift();
    if (!next) throw new Error('No queued mock speaker embedding');
    return next;
  }),
  analyzeBrowserTract50Hz: vi.fn(async () => {
    const next = queuedAnalysisRows.shift();
    if (!next) throw new Error('No queued mock analysis rows');
    const values = new Float32Array(next.rows27.length * 27);
    next.rows27.forEach((row, i) => values.set(row, i * 27));
    return { frames: next.rows27.length, values, f0Hz: next.f0Hz };
  }),
}));

vi.mock('@/data/browser-synthesis', () => ({
  synthesizeBrowserDense: vi.fn(async (payload: {
    tract_frames: number[][];
    f0_hz: number[];
    pressure_pa: number[];
    glottis_frames: number[][];
    sample_count: number;
    audio_gain?: string;
    speaker_wav_base64?: string;
    speaker_embedding?: Float32Array;
  }) => {
    capturedSynthPayloads.push(payload);
    const len = payload.sample_count ?? 480;
    const pcm = new Float32Array(len);
    // Tag output amplitude deterministically by speaker identity so crossfade tests can decode WAV samples
    const tag = payload.speaker_embedding
      ? payload.speaker_embedding[0] * 0.2 + payload.speaker_embedding[1] * 0.6
      : payload.speaker_wav_base64 === btoa('SPK_B')
        ? 0.6
        : 0.2;
    pcm.fill(tag);
    return {
      buffer: {
        sampleRate: 48000,
        length: pcm.length,
        getChannelData: () => pcm,
      } as unknown as AudioBuffer,
    };
  }),
}));

function makeFrame(opts: { ttx?: number; f0?: number; pr?: number; ra?: number }): number[] {
  const row = new Array<number>(27).fill(0);
  row[11] = opts.ttx ?? 1.2; // TTX (tongue_tip)
  row[17] = opts.f0 ?? 180;
  row[18] = opts.pr ?? 900;
  row[19] = 0.02;
  row[20] = 0.02;
  row[21] = 0.05;
  row[22] = 0.5;
  row[23] = opts.ra ?? 0.6;
  row[24] = 0;
  row[25] = 0;
  row[26] = 0;
  return row;
}

describe('browser voice mixer physics and preset sync', () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    capturedSynthPayloads.length = 0;
    queuedAnalysisRows = [];
    queuedSpeakerEmbeddings = [];
    mockCatalogHasVox2Spk = false;
    storage.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    });
    vi.stubGlobal(
      'OfflineAudioContext',
      class FakeOfflineAudioContext {
        sampleRate: number;
        length: number;
        constructor(_ch: number, length: number, sampleRate: number) {
          this.length = length;
          this.sampleRate = sampleRate;
        }
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps silent frames at 0 Pa, couples F0 smoothly across voicing gate, and syncs source9 on update_preset', async () => {
    const { browserMixerRequest } = await import('@/data/browser-voice-mixer');
    // 6 frames: frames 0..1 silent (pr=0), frames 2..5 voiced (pr=900, f0=180)
    const rows27 = [
      makeFrame({ pr: 0, f0: 0, ra: 0 }),
      makeFrame({ pr: 0, f0: 0, ra: 0 }),
      makeFrame({ pr: 900, f0: 180, ra: 0.7 }),
      makeFrame({ pr: 900, f0: 180, ra: 0.7 }),
      makeFrame({ pr: 900, f0: 180, ra: 0.7 }),
      makeFrame({ pr: 900, f0: 180, ra: 0.7 }),
    ];
    queuedAnalysisRows.push({
      rows27,
      f0Hz: [null, null, 180, 180, 180, 180],
    });

    const analyzed = await browserMixerRequest<MixerAnalysis & { ok: boolean }>({
      action: 'analyze',
      wav_base64: btoa('RIFF'),
    });
    expect(analyzed.ok).toBe(true);

    // Render with falsetto preset (+7 st F0 coupling) and constant weight 1.0
    const rendered = await browserMixerRequest<MixerRender & { ok: boolean }>({
      action: 'render_preset',
      clip_id: analyzed.clip_id,
      preset_id: 'falsetto',
      knots: [{ t: 0, v: 1 }, { t: 1, v: 1 }],
      f0_coupling: true,
      f0_shift_semitones: 7,
      voicing_gate: true,
      smooth_ms: 0,
    });
    expect(rendered.ok).toBe(true);
    // First payload is the morphed render, second is the baseline
    const morphed = capturedSynthPayloads[0];
    expect(morphed.pressure_pa[0]).toBe(0);
    expect(morphed.pressure_pa[1]).toBe(0);
    expect(morphed.pressure_pa[4]).toBeGreaterThan(0);
    // Frame 2 is near silence->voiced transition so voicedGate is intermediate (0 < g < 1);
    // F0 should shift smoothly proportionally rather than staying unshifted or jumping abruptly.
    expect(morphed.f0_hz[2]).toBeGreaterThan(180);
    expect(morphed.f0_hz[4]).toBeGreaterThan(morphed.f0_hz[2]);

    // save_preset + update_preset keeps source9_phys_pa synchronized with source14_phys_pa
    const saved = await browserMixerRequest<{ ok: boolean; preset: MixerPreset }>({
      action: 'save_preset',
      label: '测试自定义预设',
      source14_phys_pa: [800, 0.05, 0.04, 0.06, 0.9, 0.4, 20, 0, 0.1, 0, 0, 0, 12, 0],
    });
    expect(saved.preset.source9_phys_pa?.[0]).toBe(800);
    const updated = await browserMixerRequest<{ ok: boolean; preset: MixerPreset }>({
      action: 'update_preset',
      preset_id: saved.preset.id,
      source14_phys_pa: [1150, 0.08, 0.07, 0.09, 1.1, 0.5, 35, 0, -0.25, 0, 0, 0, 18, 0],
    });
    expect(updated.preset.source9_phys_pa?.[0]).toBe(1150);
    expect(updated.preset.source9_phys_pa?.[7]).toBe(35);
    expect(updated.preset.source9_phys_pa?.[8]).toBe(18);
  });

  it('uses speechGate for articulatory groups and voicedGate for glottis in render_dual without leaking pressure into silence', async () => {
    const { browserMixerRequest } = await import('@/data/browser-voice-mixer');
    // Clip A: frame 0 silent, frames 1..3 voiceless fricative (high PR=800, low RA=0.02, f0=null)
    const rowsA = [
      makeFrame({ ttx: 1.0, pr: 0, f0: 0, ra: 0 }),
      makeFrame({ ttx: 1.0, pr: 800, f0: 0, ra: 0.02 }),
      makeFrame({ ttx: 1.0, pr: 800, f0: 0, ra: 0.02 }),
      makeFrame({ ttx: 1.0, pr: 800, f0: 0, ra: 0.02 }),
    ];
    // Clip B: high tongue tip (TTX=2.6) and high RA=0.9
    const rowsB = [
      makeFrame({ ttx: 2.6, pr: 1100, f0: 220, ra: 0.9 }),
      makeFrame({ ttx: 2.6, pr: 1100, f0: 220, ra: 0.9 }),
      makeFrame({ ttx: 2.6, pr: 1100, f0: 220, ra: 0.9 }),
      makeFrame({ ttx: 2.6, pr: 1100, f0: 220, ra: 0.9 }),
    ];
    queuedAnalysisRows.push({ rows27: rowsA, f0Hz: [null, null, null, null] });
    queuedAnalysisRows.push({ rows27: rowsB, f0Hz: [220, 220, 220, 220] });

    const clipA = await browserMixerRequest<MixerAnalysis & { ok: boolean }>({ action: 'analyze', wav_base64: btoa('RIFF') });
    const clipB = await browserMixerRequest<MixerAnalysis & { ok: boolean }>({ action: 'analyze', wav_base64: btoa('RIFF') });

    const dual = await browserMixerRequest<MixerRender & { ok: boolean }>({
      action: 'render_dual',
      clip_id: clipA.clip_id,
      source_id: clipB.clip_id,
      curves: {
        tongue_jaw: [{ t: 0, v: 1 }, { t: 1, v: 1 }],
        glottis: [{ t: 0, v: 1 }, { t: 1, v: 1 }],
        f0_pr: [{ t: 0, v: 1 }, { t: 1, v: 1 }],
      },
      voicing_gate: true,
      smooth_ms: 0,
    });
    expect(dual.ok).toBe(true);
    const morphed = capturedSynthPayloads[0];
    // Silent frame 0 must keep 0 Pa
    expect(morphed.pressure_pa[0]).toBe(0);
    // Voiceless speech frame 2: tongue_tip (tract col 11) should morph strongly toward B (2.6) via speechGate,
    // while glottis RA (glottis col 4 = row col 23) stays near A (0.02) because voicedGate is near 0!
    expect(morphed.tract_frames[2][11]).toBeGreaterThan(2.2);
    expect(morphed.glottis_frames[2][4]).toBeLessThan(0.2);
  });

  it('morphs speaker timbre along time-varying curves (even when mean < 0.5), supports constant SLERP, and warps timing', async () => {
    const { browserMixerRequest } = await import('@/data/browser-voice-mixer');
    mockCatalogHasVox2Spk = true;
    const embA = new Float32Array(512);
    embA[0] = 1;
    const embB = new Float32Array(512);
    embB[1] = 1;
    queuedSpeakerEmbeddings.push(embA, embB);

    // Clip A: 10 frames (0.20 s), Clip B: 20 frames (0.40 s)
    const rowsA = Array.from({ length: 10 }, () => makeFrame({ f0: 130, pr: 900, ra: 0.8 }));
    const rowsB = Array.from({ length: 20 }, () => makeFrame({ f0: 240, pr: 950, ra: 0.85 }));
    queuedAnalysisRows.push({ rows27: rowsA, f0Hz: rowsA.map(() => 130) });
    queuedAnalysisRows.push({ rows27: rowsB, f0Hz: rowsB.map(() => 240) });

    const clipA = await browserMixerRequest<MixerAnalysis & { ok: boolean }>({ action: 'analyze', wav_base64: btoa('SPK_A') });
    const clipB = await browserMixerRequest<MixerAnalysis & { ok: boolean }>({ action: 'analyze', wav_base64: btoa('SPK_B') });

    // Half-clip switch with mean < 0.5 (0% for 0..55%, 100% for 60..100%)
    const resVary = await browserMixerRequest<MixerRender & { ok: boolean }>({
      action: 'render_dual',
      clip_id: clipA.clip_id,
      source_id: clipB.clip_id,
      curves: {
        speaker: [
          { t: 0, v: 0 },
          { t: 0.55, v: 0 },
          { t: 0.6, v: 1 },
          { t: 1, v: 1 },
        ],
      },
      smooth_ms: 0,
      audio_gain: 'original',
    });
    expect(resVary.ok).toBe(true);
    // Must render BOTH A (embA) and B (embB) with 'original' gain before crossfading, plus baseline
    expect(capturedSynthPayloads[0].speaker_embedding?.[0]).toBeCloseTo(1, 5);
    expect(capturedSynthPayloads[1].speaker_embedding?.[1]).toBeCloseTo(1, 5);
    const wavBytes = Uint8Array.from(atob(resVary.audio_base64), (c) => c.charCodeAt(0));
    const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
    const sampleAt = (idx: number) => view.getInt16(44 + idx * 2, true) / 32768;
    const totalSamples = (wavBytes.byteLength - 44) / 2;
    // Early sample (t ≈ 0.02 s) matches Speaker A (0.2), late sample (t ≈ 0.18 s) matches Speaker B (0.6)
    expect(sampleAt(Math.floor(totalSamples * 0.1))).toBeCloseTo(0.2, 2);
    expect(sampleAt(Math.floor(totalSamples * 0.9))).toBeCloseTo(0.6, 2);

    // Constant 50% speaker curve uses single-pass SLERP embedding
    capturedSynthPayloads.length = 0;
    const resConst = await browserMixerRequest<MixerRender & { ok: boolean }>({
      action: 'render_dual',
      clip_id: clipA.clip_id,
      source_id: clipB.clip_id,
      curves: {
        speaker: [{ t: 0, v: 0.5 }, { t: 1, v: 0.5 }],
      },
      smooth_ms: 0,
      audio_gain: 'original',
    });
    expect(resConst.ok).toBe(true);
    expect(capturedSynthPayloads).toHaveLength(1); // baseline is cached; single SLERP pass
    expect(capturedSynthPayloads[0].speaker_embedding?.[0]).toBeCloseTo(Math.SQRT1_2, 4);
    expect(capturedSynthPayloads[0].speaker_embedding?.[1]).toBeCloseTo(Math.SQRT1_2, 4);

    // Timing curve (100%) with anchors morphs duration from A (0.20 s / 10 frames) toward B (0.40 s / 20 frames)
    capturedSynthPayloads.length = 0;
    const resTiming = await browserMixerRequest<MixerRender & { ok: boolean }>({
      action: 'render_dual',
      clip_id: clipA.clip_id,
      source_id: clipB.clip_id,
      anchors: [{ t_a: 0.1, t_b: 0.2 }],
      curves: {
        timing: [{ t: 0, v: 1 }, { t: 1, v: 1 }],
        speaker: [{ t: 0, v: 1 }, { t: 1, v: 1 }],
      },
      smooth_ms: 0,
      audio_gain: 'original',
    });
    expect(resTiming.ok).toBe(true);
    expect(resTiming.out_dur_sec).toBeCloseTo(0.4, 2);
    expect(capturedSynthPayloads[0].tract_frames.length).toBe(20);
    expect(capturedSynthPayloads[0].speaker_embedding?.[1]).toBeCloseTo(1, 5);
  });

  it('preserves voiceless fricative frames under whisper preset while fully silencing voiced frames', async () => {
    const { browserMixerRequest } = await import('@/data/browser-voice-mixer');
    // Frames 0..3: voiceless fricative (high PR=1450, low RA=0.0, f0=null); frames 4..9: voiced vowel
    const rows27 = [
      makeFrame({ pr: 1450, f0: 0, ra: 0 }),
      makeFrame({ pr: 1450, f0: 0, ra: 0 }),
      makeFrame({ pr: 1450, f0: 0, ra: 0 }),
      makeFrame({ pr: 1450, f0: 0, ra: 0 }),
      makeFrame({ pr: 1000, f0: 160, ra: 0.85 }),
      makeFrame({ pr: 1000, f0: 160, ra: 0.85 }),
      makeFrame({ pr: 1000, f0: 160, ra: 0.85 }),
      makeFrame({ pr: 1000, f0: 160, ra: 0.85 }),
      makeFrame({ pr: 1000, f0: 160, ra: 0.85 }),
      makeFrame({ pr: 1000, f0: 160, ra: 0.85 }),
    ];
    queuedAnalysisRows.push({
      rows27,
      f0Hz: [null, null, null, null, 160, 160, 160, 160, 160, 160],
    });
    const clip = await browserMixerRequest<MixerAnalysis & { ok: boolean }>({
      action: 'analyze',
      wav_base64: btoa('RIFF'),
    });
    const res = await browserMixerRequest<MixerRender & { ok: boolean }>({
      action: 'render_preset',
      clip_id: clip.clip_id,
      preset_id: 'whisper',
      knots: [{ t: 0, v: 1 }, { t: 1, v: 1 }],
      voicing_gate: true,
      smooth_ms: 0,
    });
    expect(res.ok).toBe(true);
    const morphed = capturedSynthPayloads[0];
    // Voiceless fricative frame 1 keeps high oral frication PR rather than being overwritten by whisper PR
    expect(morphed.pressure_pa[1]).toBeGreaterThan(1350);
    // Voiced vowel frame 7 is fully silenced (RA=-0.85) with whisper PR
    expect(morphed.glottis_frames[7][4]).toBeLessThan(-0.7);
    expect(morphed.pressure_pa[7]).toBeLessThan(950);
  });

  it('suppresses voiced_gate and speech_gate on noisy silence and voiceless consonants even with high inverted PR', async () => {
    const { browserMixerRequest } = await import('@/data/browser-voice-mixer');
    const nFrames = 24;
    const hop = 320;
    const pcm = new Float32Array(nFrames * hop);
    // Low-level room noise (~0.004 RMS) on silence frames 0..7 and 18..23
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = 0.0056 * Math.sin((2 * Math.PI * 53 * i) / 16000);
    }
    // Speech energy on frames 8..17
    for (let i = 8 * hop; i < 18 * hop; i++) {
      pcm[i] += 0.2 * Math.sin((2 * Math.PI * 165 * i) / 16000);
    }
    const rows27 = Array.from({ length: nFrames }, (_, idx) => {
      if (idx < 8 || idx >= 18) return makeFrame({ pr: 850, f0: 60, ra: -0.05 }); // false inverted PR + low f0 on silence
      if (idx < 12) return makeFrame({ pr: 1200, f0: 65, ra: 0.02 }); // voiceless consonant with low RA
      return makeFrame({ pr: 1100, f0: 165, ra: 0.72 }); // voiced vowel
    });
    const f0Hz = rows27.map((_, idx) => (idx < 8 || idx >= 18 ? 60 : idx < 12 ? 65 : 165));
    queuedAnalysisRows.push({ rows27, f0Hz, pcm16k: pcm });

    const analyzed = await browserMixerRequest<MixerAnalysis & { ok: boolean }>({
      action: 'analyze',
      wav_base64: btoa('RIFF'),
    });
    expect(analyzed.ok).toBe(true);
    // Pure silence frames must stay near 0 in both voiced_gate and speech_gate
    for (const idx of [0, 1, 2, 3, 4, 5, 20, 21, 22, 23]) {
      expect(analyzed.voiced_gate[idx]).toBeLessThan(0.05);
      expect(analyzed.speech_gate[idx]).toBeLessThan(0.05);
    }
    // Voiceless consonant core: speech_gate open, voiced_gate suppressed by raSupport
    expect(analyzed.speech_gate[9]).toBeGreaterThan(0.85);
    expect(analyzed.voiced_gate[9]).toBeLessThan(0.08);
    // Voiced vowel core stays open
    expect(analyzed.voiced_gate[14]).toBeGreaterThan(0.85);
  });

  it('guards computeAudioEnergyGate50Hz against zero hopSamples and NaN nFrames', async () => {
    const { computeAudioEnergyGate50Hz } = await import('@/data/browser-voice-mixer');
    expect(computeAudioEnergyGate50Hz(new Float32Array(320), Number.NaN)).toEqual([]);
    const hopZero = computeAudioEnergyGate50Hz(new Float32Array(320), 2, 0);
    expect(hopZero).toHaveLength(2);
    expect(hopZero.every((v) => Number.isFinite(v))).toBe(true);
  });
});
