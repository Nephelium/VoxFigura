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
  applyLowF0SpeakerEnvelopeAnchor,
  applyMidHighF0HarmonicValleyGuard24k,
  applyV5AerodynamicSilenceGate24k,
  applyV5NoiseSpikeGuard24k,
  buildHighF0ModalProbeM33Norm,
  buildLowCreakProbeInputs,
  computeExcitationStft100Hz,
  computeHighF0ConsonantGates100Hz,
  DEFAULT_M33_V5_NSF_PARAMS,
  fillUnvoicedF0Smooth,
  generateV5NoisePack,
  istft100HzCenter,
  synthesizeGlottisNsfV4_24k,
  synthesizeTract2VoxV5Post,
  synthesizeTract2VoxV5WidePost,
  synthesizeWidebandGlottisExcV5_24k,
  tdMinphaseFirNoiseFilter,
  V5_HOP_CTRL,
  V5_N_BINS,
  warpLogMagVtln2d,
} from '@/data/browser-vocoder-v5-dsp';
import { createBrowserVocoderStreamAudio, resampleVocoderSample } from '@/data/browser-vocoder-audio';
import {
  buildBrowserTimbreAnchorM33,
  CANONICAL_ANCHOR_VOWEL_M33_PHYS,
  validateTimbreAnchor,
} from '@/data/timbre-anchor';
import { planBrowserVocoderStream } from '@/data/browser-vocoder-chunks';
import {
  computeM33LogMelMean,
  computeM33PitchCues,
  estimateFitchGieddVtln,
  extractM33Acoustic165,
} from '@/data/browser-analysis-frontends';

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

  it('supports wideband high-F0 (>600 Hz up to 2000+ Hz) and <80 Hz low-creak speaker envelope anchor without perturbing 80..600 Hz', () => {
    const T = 16;
    const rows = Array.from({ length: T }, () => Array.from(M33_NEUTRAL));
    const norm = normalizeM33Rows(rows);
    const voiced = new Float32Array(T).fill(1);
    const f0High = new Float32Array(T);
    for (let i = 0; i < T; i++) f0High[i] = i < 4 ? 440 : 1975.5;
    const noise = generateV5NoisePack(T, 20261206);

    const { excBase, excHi } = synthesizeWidebandGlottisExcV5_24k(norm, f0High, voiced, noise, DEFAULT_M33_V5_NSF_PARAMS);
    expect(excBase.length).toBe(T * V5_HOP_CTRL);
    expect(excHi.length).toBe(T * V5_HOP_CTRL);
    expect(excHi.every((v) => Number.isFinite(v) && v >= -1.5 && v <= 1.5)).toBe(true);

    const stft = computeExcitationStft100Hz(excBase);
    const F = stft.frames;
    const total = V5_N_BINS * F;
    const lm = new Float32Array(total).fill(-2.0);
    const nlm = new Float32Array(total).fill(-8.0);
    const dc = new Float32Array(total).fill(1.0);
    const zeros = new Float32Array(total);
    const probeNorm = buildHighF0ModalProbeM33Norm(norm, f0High, voiced);
    expect(probeNorm.length).toBe(norm.length);

    const wideOut = synthesizeTract2VoxV5WidePost(
      norm,
      f0High,
      voiced,
      stft,
      { log_mag: lm, delta_cos: dc, delta_sin: zeros, free_cos: zeros, free_sin: zeros, noise_log_mag: nlm },
      excHi,
      lm,
      stft.excLogMag,
      nlm,
      noise.nWb,
      DEFAULT_M33_V5_NSF_PARAMS,
    );
    expect(wideOut.length).toBe(T * V5_HOP_CTRL);
    expect(wideOut.every((v) => Number.isFinite(v) && v >= -1 && v <= 1)).toBe(true);

    // Ultra-low creak speaker envelope anchor must be strictly 0-effect for frames >= 80 Hz
    const f0MixLow = new Float32Array(T);
    for (let i = 0; i < T; i++) f0MixLow[i] = i < 8 ? 45.0 : 220.0;
    const { probeM33Norm, probeF0 } = buildLowCreakProbeInputs(norm, f0MixLow, voiced);
    expect(probeM33Norm.length).toBe(norm.length);
    expect(probeF0[0]).toBe(160.0);
    expect(probeF0[12]).toBe(220.0);

    const probeLm = new Float32Array(total).fill(-1.2);
    const anchored = applyLowF0SpeakerEnvelopeAnchor(lm, probeLm, f0MixLow, voiced, F);
    expect(anchored.length).toBe(total);
    // Frames clearly in >= 80 Hz region stay identical to lm
    for (let k = 0; k < V5_N_BINS; k++) {
      expect(anchored[k * F + (F - 2)]).toBeCloseTo(lm[k * F + (F - 2)], 6);
    }
  });

  it('applies mid-high F0 (>360 Hz) harmonic valley guard cleanly while keeping <=360 Hz and breathy/creak untouched', () => {
    const T = 12;
    const rows = Array.from({ length: T }, () => Array.from(M33_NEUTRAL));
    const norm = normalizeM33Rows(rows);
    const voiced = new Float32Array(T).fill(1);
    const noise = generateV5NoisePack(T, 20261207);

    // 1) <= 360 Hz must return original array untouched (bit-identical fast path)
    const f0Low = new Float32Array(T).fill(350);
    const excLow = synthesizeGlottisNsfV4_24k(norm, f0Low, voiced, noise, DEFAULT_M33_V5_NSF_PARAMS);
    const stftLow = computeExcitationStft100Hz(excLow);
    const lmLow = new Float32Array(V5_N_BINS * stftLow.frames).fill(-2.0);
    const guardedLow = applyMidHighF0HarmonicValleyGuard24k(lmLow, stftLow.excLogMag, norm, f0Low, voiced, stftLow.frames);
    expect(guardedLow).toBe(lmLow);

    // 2) 493.88 Hz modal voiced: peaks stay untouched (~0 diff), deep inter-harmonic valleys attenuated
    const f0MidHi = new Float32Array(T).fill(493.88);
    const excHi = synthesizeGlottisNsfV4_24k(norm, f0MidHi, voiced, noise, DEFAULT_M33_V5_NSF_PARAMS);
    const stftHi = computeExcitationStft100Hz(excHi);
    const F = stftHi.frames;
    const lmHi = new Float32Array(V5_N_BINS * F).fill(-2.0);
    const guardedHi = applyMidHighF0HarmonicValleyGuard24k(lmHi, stftHi.excLogMag, norm, f0MidHi, voiced, F);
    expect(guardedHi).not.toBe(lmHi);
    const midF = Math.floor(F / 2);
    // H4 (~1975.5 Hz -> bin 84) is a harmonic peak -> zero attenuation
    expect(guardedHi[84 * F + midF]).toBeCloseTo(-2.0, 5);
    // Mid-valley between H4 and H5 (~2222 Hz -> bin 95) -> strong attenuation
    expect(guardedHi[95 * F + midF]).toBeLessThan(-3.8);

    // 3) Breathy (ASP_G = 0.55) or creak (DP = 0.45) at 493.88 Hz must stay untouched
    const breathyRows = Array.from({ length: T }, () => {
      const r = Array.from(M33_NEUTRAL);
      r[30] = 0.55;
      return r;
    });
    const normBreathy = normalizeM33Rows(breathyRows);
    expect(applyMidHighF0HarmonicValleyGuard24k(lmHi, stftHi.excLogMag, normBreathy, f0MidHi, voiced, F)).toBe(lmHi);

    const creakyRows = Array.from({ length: T }, () => {
      const r = Array.from(M33_NEUTRAL);
      r[27] = 0.45;
      return r;
    });
    const normCreaky = normalizeM33Rows(creakyRows);
    expect(applyMidHighF0HarmonicValleyGuard24k(lmHi, stftHi.excLogMag, normCreaky, f0MidHi, voiced, F)).toBe(lmHi);

    // 4) Passing f0Hz into synthesizeTract2VoxV5Post succeeds cleanly
    const total = V5_N_BINS * F;
    const out = synthesizeTract2VoxV5Post(
      norm,
      voiced,
      stftHi,
      {
        log_mag: stftHi.excLogMag,
        delta_cos: new Float32Array(total).fill(1),
        delta_sin: new Float32Array(total),
        free_cos: new Float32Array(total),
        free_sin: new Float32Array(total),
        noise_log_mag: new Float32Array(total).fill(-8.0),
      },
      noise.nWb,
      DEFAULT_M33_V5_NSF_PARAMS,
      f0MidHi,
    );
    expect(out.length).toBe(T * V5_HOP_CTRL);
    expect(out.every((v) => Number.isFinite(v) && v >= -1 && v <= 1)).toBe(true);
  });

  it('computes physiological two-slope Fitch-Giedd VTLN and optional melMeanRef identically to Python', () => {
    const maleF0 = new Float32Array(30).fill(135);
    const vAll = new Float32Array(30).fill(1);
    const maleMeta = estimateFitchGieddVtln(maleF0, vAll, { mode: 'auto' });
    expect(maleMeta.active).toBe(false);
    expect(maleMeta.alphaPharynx).toBe(1);
    expect(maleMeta.alphaOral).toBe(1);

    const femF0 = new Float32Array(30).fill(215);
    const femMeta = estimateFitchGieddVtln(femF0, vAll, { mode: 'auto' });
    expect(femMeta.active).toBe(true);
    expect(femMeta.alphaPharynx).toBeCloseTo(0.86, 4);
    expect(femMeta.alphaOral).toBeCloseTo(0.94, 4);
    expect(femMeta.alphaPharynx).toBeLessThan(femMeta.alphaOral);

    const sr = 16000;
    const wav = new Float32Array(sr);
    for (let i = 0; i < wav.length; i++) {
      const t = i / sr;
      wav[i] = 0.45 * Math.sin(2 * Math.PI * 210 * t) + 0.25 * Math.sin(2 * Math.PI * 630 * t);
    }
    const base = extractM33Acoustic165(wav);
    const explicitOne = extractM33Acoustic165(wav, { alphaPharynx: 1, alphaOral: 1, fBreakHz: 1800 });
    expect(base.frames).toBe(explicitOne.frames);
    for (let i = 0; i < base.acoustic165.length; i++) {
      expect(base.acoustic165[i]).toBe(explicitOne.acoustic165[i]);
    }

    const melRef = computeM33LogMelMean(wav, { alphaPharynx: 0.86, alphaOral: 0.94 });
    expect(melRef).toBeDefined();
    expect(melRef!.length).toBe(80);
    const shortWav = wav.subarray(0, sr / 2);
    const selfShort = extractM33Acoustic165(shortWav, { alphaPharynx: 0.86, alphaOral: 0.94 });
    const refShort = extractM33Acoustic165(shortWav, { alphaPharynx: 0.86, alphaOral: 0.94, melMeanRef: melRef });
    expect(selfShort.frames).toBe(refShort.frames);
    let maxTailDiff = 0;
    for (let f = 0; f < selfShort.frames; f++) {
      for (let d = 80; d < 165; d++) {
        maxTailDiff = Math.max(maxTailDiff, Math.abs(selfShort.acoustic165[f * 165 + d] - refShort.acoustic165[f * 165 + d]));
      }
    }
    expect(maxTailDiff).toBeLessThan(1e-6);
  });

  it('applies V5 noise spike guard (7-bin median, modal 1-frame jump, and soft-knee cap) while keeping healthy spectra bit-exact', () => {
    const T = 8;
    const F = 16;
    const rows = Array.from({ length: T }, () => Array.from(M33_NEUTRAL));
    const norm = normalizeM33Rows(rows);
    const voiced = new Float32Array(T).fill(1);
    const total = V5_N_BINS * F;

    // 1) Clean smooth spectrum well below -0.15 neper must return original reference bit-exact
    const clean = new Float32Array(total).fill(-2.0);
    const outClean = applyV5NoiseSpikeGuard24k(clean, norm, voiced, F);
    expect(outClean).toBe(clean);

    // 2) Isolated single-bin spike & single-frame voiced jump & multi-bin +2.46 neper (+21.4 dB) whistle get suppressed cleanly
    const spiked = new Float32Array(total).fill(-2.0);
    spiked[100 * F + 6] = 2.0; // isolated 1-bin spike
    for (let b = 200; b < 212; b++) {
      spiked[b * F + 10] = 2.46; // 12-bin narrowband whistle (like female cʰi @ 2.7 kHz)
    }
    const unv = new Float32Array(T).fill(0);
    const outGuarded = applyV5NoiseSpikeGuard24k(spiked, norm, unv, F);
    expect(outGuarded[100 * F + 6]).toBeLessThanOrEqual(-2.0 + 1.16);
    // Pass 3 soft-knee saturates +2.46 neper strictly below +0.20 neper (+1.74 dB)
    for (let b = 200; b < 212; b++) {
      expect(outGuarded[b * F + 10]).toBeLessThanOrEqual(0.2001);
      expect(outGuarded[b * F + 10]).toBeGreaterThan(-0.15);
    }
  });

  it('validates timbreAnchor strictly and builds zero-LH canonical M33 anchor rows', () => {
    expect(validateTimbreAnchor(undefined)).toBeUndefined();
    const valid = validateTimbreAnchor({
      version: 1,
      f0_quantiles_hz: [140, 175, 210, 250, 310, 390],
      pressure_quantiles_pa: [400, 550, 700, 850, 1000, 1150],
      frames_per_step: 25,
      silence_frames: 25,
    });
    expect(valid).toBeDefined();
    expect(() => validateTimbreAnchor({ version: 2, f0_quantiles_hz: [180, 220], pressure_quantiles_pa: [600, 800] })).toThrow();
    expect(() => validateTimbreAnchor({ version: 1, f0_quantiles_hz: [0, 220], pressure_quantiles_pa: [600, 800] })).toThrow();
    expect(() => validateTimbreAnchor({ version: 1, f0_quantiles_hz: [180, 220], pressure_quantiles_pa: [600, 1800] })).toThrow();
    expect(() => validateTimbreAnchor({ version: 1, f0_quantiles_hz: [180], pressure_quantiles_pa: [600] })).toThrow();
    expect(() => validateTimbreAnchor({ version: 1, f0_quantiles_hz: [180, 220], pressure_quantiles_pa: [600, 800, 900] })).toThrow();

    expect(CANONICAL_ANCHOR_VOWEL_M33_PHYS).toHaveLength(6);
    for (const row of CANONICAL_ANCHOR_VOWEL_M33_PHYS) {
      expect(row).toHaveLength(M33_WIDTH);
      expect(row[19]).toBe(0); // LH strictly neutral
    }

    const built = buildBrowserTimbreAnchorM33(valid!);
    expect(built).toBeDefined();
    expect(built!.lengthFrames).toBe(6 * 25 + 25);
    expect(built!.m33Rows).toHaveLength(175);
    expect(built!.f0Hz.length).toBe(175);
    expect(built!.voiced.length).toBe(175);
    for (let i = 0; i < 150; i++) {
      expect(built!.m33Rows[i][19]).toBe(0);
      expect(built!.voiced[i]).toBe(1);
    }
    expect(built!.f0Hz[0]).toBeCloseTo(140, 4);
    expect(built!.f0Hz[149]).toBeCloseTo(390, 4);
    expect(built!.m33Rows[0][20]).toBeCloseTo(400, 4);
    expect(built!.m33Rows[149][20]).toBeCloseTo(1150, 4);
    for (let i = 150; i < 175; i++) {
      expect(built!.voiced[i]).toBe(0);
      expect(built!.m33Rows[i][20]).toBe(0);
      expect(built!.m33Rows[i][30]).toBe(0);
      expect(built!.m33Rows[i][19]).toBe(0);
    }
  });

  it('applies continuous 26 Hz high-pass filtering across overlapping chunks in createBrowserVocoderStreamAudio', () => {
    const hop24k = V5_HOP_CTRL; // 480 samples @ 24 kHz per 50 Hz frame
    const hop48k = hop24k * 2; // 960 samples @ 48 kHz
    const edgeFrames = 2;
    const totalFrames = 40; // 0.8 s
    const totalSamples48k = totalFrames * hop48k;
    const stepSamples = 240; // 200 Hz control grid
    const pressure = new Array<number>(totalFrames * 4).fill(800);
    const fullOut = new Float32Array(totalSamples48k);
    const assemble = createBrowserVocoderStreamAudio(pressure, stepSamples, totalSamples48k, fullOut);

    const make24kSignal = (startFrame: number, frameCount: number): Float32Array<ArrayBuffer> => {
      const len = frameCount * hop24k;
      const arr = new Float32Array(len);
      const startSample24k = startFrame * hop24k;
      for (let i = 0; i < len; i++) {
        const t = (startSample24k + i) / 24000;
        arr[i] = 0.5 + 0.2 * Math.sin(2 * Math.PI * 440 * t);
      }
      return arr;
    };

    // Split 40 core frames into two chunks with left context for overlap crossfade:
    // Chunk 0: core [0, 20), contextLeftFrames = 2 (raw covers [-2, 22))
    // Chunk 1: core [20, 40), leftSilent = false, contextLeftFrames = 2 (raw covers [18, 42))
    const c0 = assemble({
      start: 0,
      end: 20,
      leftSilent: true,
      contextLeftFrames: edgeFrames,
      raw24k: make24kSignal(-edgeFrames, 20 + 2 * edgeFrames),
    });
    const c1 = assemble({
      start: 20,
      end: totalFrames,
      leftSilent: false,
      contextLeftFrames: edgeFrames,
      raw24k: make24kSignal(20 - edgeFrames, 20 + 2 * edgeFrames),
    });
    expect(c0.samples.length).toBeGreaterThan(0);
    expect(c1.samples.length).toBeGreaterThan(0);
    expect(c1.overlapLeftSamples).toBe(480);

    // Inspect steady-state tail (0.45s..0.75s): DC (+0.5) must be suppressed while 440 Hz tone stays intact
    const tailStart = Math.floor(0.45 * 48000);
    const tailEnd = Math.floor(0.75 * 48000);
    let mean = 0;
    let peak = 0;
    for (let i = tailStart; i < tailEnd; i++) {
      mean += fullOut[i];
      peak = Math.max(peak, Math.abs(fullOut[i]));
    }
    mean /= (tailEnd - tailStart);
    expect(Math.abs(mean)).toBeLessThan(0.02);
    expect(peak).toBeGreaterThan(0.17);
    expect(peak).toBeLessThan(0.24);

    // Seam around frame 18..22 (0.36s..0.44s) must remain smooth (no step jump from filter state reset)
    const seamStart = 18 * hop48k;
    const seamEnd = 22 * hop48k;
    let maxStep = 0;
    for (let i = seamStart + 1; i < seamEnd; i++) {
      maxStep = Math.max(maxStep, Math.abs(fullOut[i] - fullOut[i - 1]));
    }
    // 440 Hz @ 48 kHz with amp 0.2 has max sample-to-sample diff ~ 0.2 * 2*pi*440/48000 = 0.0115
    expect(maxStep).toBeLessThan(0.025);
  });

  it('protects high-F0 (>600 Hz) voiceless consonants, voicing onsets, and voiced oral turbulence while keeping steady vowels pure', () => {
    const F = 30;
    const total = V5_N_BINS * F;
    const df = 24000 / 1024;
    const bLo = Math.ceil(2500 / df);
    const bHi = Math.floor(9000 / df);

    // 1) Pure steady voiced vowel: consProt === 0, steadyW === 1
    const hFluxSteady = new Float32Array(F).fill(0.10);
    const nlmSteady = new Float32Array(total).fill(-5.5);
    const vSteady = new Float32Array(F).fill(1.0);
    const gSteady = computeHighF0ConsonantGates100Hz(hFluxSteady, nlmSteady, vSteady, F);
    for (let f = 0; f < F; f++) {
      expect(gSteady.consProt[f]).toBe(0);
      expect(gSteady.steadyW[f]).toBe(1);
    }

    // 2) Voicing onset (0..5 unvoiced, 6..29 voiced), stop flux spike at f=15, sibilant turbulence at f=22..24
    const vMix = new Float32Array(F).fill(1.0);
    for (let f = 0; f < 6; f++) vMix[f] = 0;
    const hFluxMix = new Float32Array(F).fill(0.10);
    hFluxMix[15] = 1.25;
    const nlmMix = new Float32Array(total).fill(-5.5);
    for (let b = bLo; b <= bHi; b++) {
      for (let f = 22; f <= 24; f++) nlmMix[b * F + f] = -2.4;
    }
    const gMix = computeHighF0ConsonantGates100Hz(hFluxMix, nlmMix, vMix, F);
    expect(gMix.consProt[6]).toBeGreaterThan(0.95);
    expect(gMix.consProt[7]).toBeGreaterThan(0.95);
    expect(gMix.steadyW[6]).toBeLessThan(0.05);
    expect(gMix.steadyW[7]).toBeLessThan(0.05);
    expect(gMix.consProt[12]).toBe(0);
    expect(gMix.steadyW[12]).toBe(1);
    expect(gMix.consProt[15]).toBeGreaterThan(0.95);
    expect(gMix.steadyW[15]).toBeLessThan(0.05);
    expect(gMix.consProt[23]).toBeGreaterThan(0.95);
    expect(gMix.steadyW[23]).toBeLessThan(0.05);
    expect(gMix.consProt[28]).toBe(0);
    expect(gMix.steadyW[28]).toBe(1);

    // 3) End-to-end synthesizeTract2VoxV5WidePost preserves voiceless consonant 240 Hz probe noise at 1175 Hz
    //    even when OOD nlmOut is severely collapsed (-9.0 neper), while remaining finite & click-free.
    const T = 18;
    const rows = Array.from({ length: T }, () => Array.from(M33_NEUTRAL));
    const norm = normalizeM33Rows(rows);
    const f0High = new Float32Array(T).fill(1174.66);
    const voiced = new Float32Array(T).fill(1);
    for (let t = 0; t < 6; t++) voiced[t] = 0; // voiceless consonant frames 0..5
    const noise = generateV5NoisePack(T, 20261220);

    const { excBase, excHi } = synthesizeWidebandGlottisExcV5_24k(norm, f0High, voiced, noise, DEFAULT_M33_V5_NSF_PARAMS);
    const stft = computeExcitationStft100Hz(excBase);
    const Fw = stft.frames;
    const totW = V5_N_BINS * Fw;
    const lm = new Float32Array(totW).fill(-2.0);
    const dc = new Float32Array(totW).fill(1.0);
    const zeros = new Float32Array(totW);
    const nlmOodCollapsed = new Float32Array(totW).fill(-9.0);
    const nlmProbeCrisp = new Float32Array(totW).fill(-5.5);
    for (let b = bLo; b <= bHi; b++) {
      for (let f = 0; f < 12; f++) nlmProbeCrisp[b * Fw + f] = -2.6;
    }

    const wavOut = synthesizeTract2VoxV5WidePost(
      norm,
      f0High,
      voiced,
      stft,
      { log_mag: lm, delta_cos: dc, delta_sin: zeros, free_cos: zeros, free_sin: zeros, noise_log_mag: nlmOodCollapsed },
      excHi,
      lm,
      stft.excLogMag,
      nlmProbeCrisp,
      noise.nWb,
      DEFAULT_M33_V5_NSF_PARAMS,
    );
    expect(wavOut.length).toBe(T * V5_HOP_CTRL);
    expect(wavOut.every((x) => Number.isFinite(x) && x >= -1 && x <= 1)).toBe(true);
    // Voiceless consonant span (frames 1..4) must carry strong probe frication RMS (> 0.02), not OOD -9.0 silence
    let consSq = 0;
    const s0 = 1 * V5_HOP_CTRL;
    const s1 = 4 * V5_HOP_CTRL;
    for (let i = s0; i < s1; i++) consSq += wavOut[i] * wavOut[i];
    expect(Math.sqrt(consSq / (s1 - s0))).toBeGreaterThan(0.02);
  });
});
