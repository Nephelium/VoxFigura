import { describe, expect, it } from 'vitest';
import {
  applyCreakIrregularityToM33,
  denormalizeM33Row,
  m27PaToM33Phys,
  m33PhysToM27PaRow,
  M33_NEUTRAL,
  M33_WIDTH,
  normalizeM33Rows,
  REST_M33_PHYS,
} from '@/data/browser-m33';
import {
  applyV5AerodynamicSilenceGate24k,
  computeExcitationStft100Hz,
  DEFAULT_M33_V5_NSF_PARAMS,
  fillUnvoicedF0Smooth,
  generateV5NoisePack,
  istft100HzCenter,
  synthesizeGlottisNsfV4_24k,
  synthesizeTract2VoxV5Post,
  tdMinphaseFirNoiseFilter,
  V5_HOP_CTRL,
  V5_N_BINS,
  warpLogMagVtln2d,
} from '@/data/browser-vocoder-v5-dsp';
import { resampleVocoderSample } from '@/data/browser-vocoder-audio';
import { planBrowserVocoderStream } from '@/data/browser-vocoder-chunks';
import { computeM33PitchCues, extractM33Acoustic165 } from '@/data/browser-analysis-frontends';

describe('M33 browser DSP & coordinate parity', () => {
  it('round-trips M33 normalization and M33->M27 Pa projection cleanly', () => {
    const rows = [Array.from(REST_M33_PHYS), Array.from(M33_NEUTRAL)];
    const norm = normalizeM33Rows(rows);
    expect(norm.length).toBe(2 * M33_WIDTH);
    for (let i = 0; i < norm.length; i++) {
      expect(norm[i]).toBeGreaterThanOrEqual(-1);
      expect(norm[i]).toBeLessThanOrEqual(1);
    }
    const restored = denormalizeM33Row(norm, M33_WIDTH);
    for (let j = 0; j < M33_WIDTH; j++) {
      expect(restored[j]).toBeCloseTo(M33_NEUTRAL[j], 4);
    }
    const m27 = m33PhysToM27PaRow(M33_NEUTRAL, 220);
    expect(m27.length).toBe(27);
    expect(m27[17]).toBe(220);
    expect(m27[18]).toBeCloseTo(800, 4); // PR stays in Pa
  });

  it('lifts M27 Pa rows to M33 without copying modal PS into DP or dividing PR by 10', () => {
    // Modal row (PR=800 Pa, PS=0.5, RA=0.9)
    const modal = Array.from({ length: 27 }, (_, j) => (j < 17 ? M33_NEUTRAL[j] : 0));
    modal[17] = 150;
    modal[18] = 800; // Pa
    modal[19] = 0.04;
    modal[20] = 0.04;
    modal[21] = 0.01;
    modal[22] = 1.2;
    modal[23] = 0.9;
    modal[24] = 0.5; // modal PS must NEVER become DP!
    modal[25] = 15;
    modal[26] = 0;

    // Creaky row (F0=55 Hz)
    const creaky = modal.slice();
    creaky[17] = 55;
    creaky[24] = 0.85;

    // Whisper row (active PR, unvoiced RA=0, CA=0.12)
    const whisper = modal.slice();
    whisper[21] = 0.12;
    whisper[23] = 0.0;

    const lifted = m27PaToM33Phys([modal, creaky, whisper]);
    expect(lifted.m33Phys[0][20]).toBeCloseTo(800, 3); // PR in Pa preserved
    expect(lifted.m33Phys[0][27]).toBe(0); // modal DP strictly 0
    expect(lifted.voiced[0]).toBe(1);
    expect(lifted.m33Phys[1][27]).toBeGreaterThan(0.35); // creaky DP active
    expect(lifted.m33Phys[2][30]).toBeGreaterThan(0.5); // whisper ASP_G active
    expect(lifted.m33Phys[2][31]).toBeCloseTo(-0.1, 4); // whisper ASP_TILT
    expect(lifted.voiced[2]).toBe(0);
  });

  it('bridges unvoiced F0 smoothly and generates finite deterministic V5 Glottis-NSF + STFT/iSTFT', () => {
    const f0 = Float32Array.of(100, 100, 100, 200, 200);
    const v = Float32Array.of(1, 0, 0, 1, 0);
    const bridged = fillUnvoicedF0Smooth(f0, v);
    expect(bridged[0]).toBeCloseTo(100, 4);
    expect(bridged[1]).toBeCloseTo(133.333, 2);
    expect(bridged[2]).toBeCloseTo(166.667, 2);
    expect(bridged[3]).toBeCloseTo(200, 4);
    expect(bridged[4]).toBeCloseTo(200, 4);

    const T = 8;
    const rows = Array.from({ length: T }, () => Array.from(M33_NEUTRAL));
    const norm = normalizeM33Rows(rows);
    const f0Track = new Float32Array(T).fill(180);
    const vTrack = new Float32Array(T).fill(1);
    const n1 = generateV5NoisePack(T, 20261122);
    const n2 = generateV5NoisePack(T, 20261122);
    expect(n1.nWb[100]).toBe(n2.nWb[100]);

    const exc = synthesizeGlottisNsfV4_24k(norm, f0Track, vTrack, n1, DEFAULT_M33_V5_NSF_PARAMS);
    expect(exc.length).toBe(T * V5_HOP_CTRL);
    expect(exc.every(Number.isFinite)).toBe(true);
    let rms = 0;
    for (let i = 0; i < exc.length; i++) rms += exc[i] * exc[i];
    expect(Math.sqrt(rms / exc.length)).toBeGreaterThan(0.05);

    // STFT -> iSTFT exact reconstruction check
    const stft = computeExcitationStft100Hz(exc);
    expect(stft.frames).toBe(2 * T + 1);
    const total = V5_N_BINS * stft.frames;
    const specRe = new Float64Array(total);
    const specIm = new Float64Array(total);
    for (let idx = 0; idx < total; idx++) {
      const mag = Math.exp(stft.excLogMag[idx]);
      specRe[idx] = mag * stft.excUCos[idx];
      specIm[idx] = mag * stft.excUSin[idx];
    }
    const recon = istft100HzCenter(specRe, specIm, stft.frames, exc.length);
    let maxErr = 0;
    for (let i = 0; i < exc.length; i++) maxErr = Math.max(maxErr, Math.abs(recon[i] - exc[i]));
    expect(maxErr).toBeLessThan(1e-3);
  });

  it('runs V5 FIR noise filter, VTLN warp, aerodynamic silence gate, and post synthesis cleanly', () => {
    const T = 6;
    const rows = Array.from({ length: T }, (_, t) => {
      const r = Array.from(M33_NEUTRAL);
      r[19] = 0.6; // trigger LH VTLN warp
      if (t === 0 || t === T - 1) r[20] = 0; // silent edges for aerodynamic gate
      return r;
    });
    const norm = normalizeM33Rows(rows);
    const f0 = new Float32Array(T).fill(160);
    const voiced = Float32Array.of(0, 1, 1, 1, 1, 0);
    const noise = generateV5NoisePack(T, 20261122);
    const exc = synthesizeGlottisNsfV4_24k(norm, f0, voiced, noise);
    const stft = computeExcitationStft100Hz(exc);
    const F = stft.frames;
    const total = V5_N_BINS * F;

    const alphaT = new Float64Array(F).fill(1.1);
    const warped = warpLogMagVtln2d(stft.excLogMag, F, alphaT, 22);
    expect(warped.length).toBe(total);
    expect(warped.every(Number.isFinite)).toBe(true);

    const nlm = new Float32Array(total).fill(-4.0);
    const wavNoi = tdMinphaseFirNoiseFilter(nlm, F, noise.nWb);
    expect(wavNoi.length).toBe(T * V5_HOP_CTRL);
    expect(wavNoi.every(Number.isFinite)).toBe(true);

    const out = synthesizeTract2VoxV5Post(
      norm,
      voiced,
      stft,
      {
        log_mag: stft.excLogMag,
        delta_cos: new Float32Array(total).fill(1),
        delta_sin: new Float32Array(total),
        free_cos: new Float32Array(total),
        free_sin: new Float32Array(total),
        noise_log_mag: nlm,
      },
      noise.nWb,
    );
    expect(out.length).toBe(T * V5_HOP_CTRL);
    expect(out.every((v) => Number.isFinite(v) && v >= -1 && v <= 1)).toBe(true);

    // Silence gate attenuates deep zero-pressure edge
    const gated = applyV5AerodynamicSilenceGate24k(new Float32Array(T * V5_HOP_CTRL).fill(0.5), norm, voiced);
    expect(gated[0]).toBeLessThan(0.05);
    expect(gated[Math.floor((T * V5_HOP_CTRL) / 2)]).toBeGreaterThan(0.49);
  });

  it('upsamples 24 kHz to 48 kHz cleanly with 2x Kaiser polyphase filter and preserves DC/tone', () => {
    const sr24 = 24000;
    const freq = 440;
    const raw24k = Float32Array.from({ length: 480 }, (_, n) => Math.sin((2 * Math.PI * freq * n) / sr24));
    let maxErr = 0;
    for (let i = 60; i < 860; i++) {
      const y = resampleVocoderSample(raw24k, i);
      const expected = Math.sin((2 * Math.PI * freq * i) / 48000);
      maxErr = Math.max(maxErr, Math.abs(y - expected));
    }
    expect(maxErr).toBeLessThan(2e-3);
  });

  it('plans chunks using M33 PR column 20 (not legacy col 18 TRY)', () => {
    const active = Array.from(M33_NEUTRAL); // col 18 = TRY (-2.4), col 20 = PR (800 Pa)
    const silent = Array.from(REST_M33_PHYS); // col 20 = PR (0 Pa)
    const rows = [
      ...Array.from({ length: 200 }, () => active.slice()),
      ...Array.from({ length: 12 }, () => silent.slice()),
      ...Array.from({ length: 200 }, () => active.slice()),
    ];
    const chunks = planBrowserVocoderStream(rows, [], 50);
    expect(chunks.length).toBe(2);
    expect(chunks[0].end).toBeGreaterThanOrEqual(200);
    expect(chunks[0].end).toBeLessThanOrEqual(212);
    expect(chunks[1].leftSilent).toBe(true);
  });

  it('computes M33 acoustic_165 and pitch_4 frontends cleanly and applies creak irregularity', () => {
    const nFrames = 20;
    const samples = Float32Array.from({ length: nFrames * 320 }, (_, i) => 0.25 * Math.sin((2 * Math.PI * 160 * i) / 16000));
    const { frames, acoustic165 } = extractM33Acoustic165(samples);
    expect(frames).toBe(nFrames);
    expect(acoustic165.length).toBe(nFrames * 165);
    expect(acoustic165.every(Number.isFinite)).toBe(true);

    const f0 = new Float32Array(nFrames).fill(160);
    const v = new Float32Array(nFrames).fill(1);
    const pitch4 = computeM33PitchCues(samples, f0, v);
    expect(pitch4.length).toBe(nFrames * 4);
    // Pure 160 Hz sine has autocorrelation ~1.0 at T and 2T
    expect(pitch4[10 * 4 + 2]).toBeGreaterThan(0.95);
    expect(pitch4[10 * 4 + 3]).toBeGreaterThan(0.95);

    const creakyRows = Array.from({ length: nFrames }, () => {
      const r = Array.from(M33_NEUTRAL);
      r[27] = 0.45; // DP
      r[20] = 750;
      return r;
    });
    const mod = applyCreakIrregularityToM33(creakyRows, new Float32Array(nFrames).fill(60), v, Array(nFrames).fill(true));
    expect(mod.m33Phys[5][32]).toBeGreaterThanOrEqual(8.0);
    expect(mod.f0Hz[5]).not.toBeCloseTo(60, 2);
  });
});
