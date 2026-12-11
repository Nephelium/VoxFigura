import { describe, expect, it } from 'vitest';
import { M33_INDEX, M33_NEUTRAL } from '@/data/browser-m33';
import {
  applyM33PhonationMorph,
  BROWSER_M33_BUILTIN_PRESET_EXTRAS,
  resolveBrowserM33PhonationPreset,
} from '@/data/browser-m33-phonation-morph';

function makeModalRows(frames = 20): number[][] {
  return Array.from({ length: frames }, () => {
    const row = Array.from(M33_NEUTRAL);
    row[M33_INDEX.PR] = 1020.0;
    row[M33_INDEX.RA] = 0.93;
    row[M33_INDEX.DP] = 0.0;
    row[M33_INDEX.SHIM] = 0.8;
    return row;
  });
}

describe('browser M33 phonation morph parity', () => {
  it('resolves all built-in M33 presets with expected whisper and creak metadata', () => {
    const creak = resolveBrowserM33PhonationPreset('creak');
    const creaky = resolveBrowserM33PhonationPreset('creaky');
    const whisper = resolveBrowserM33PhonationPreset('whisper');
    const voiceless = resolveBrowserM33PhonationPreset('voiceless');

    expect(creak?.source14_phys_pa?.[7]).toBeCloseTo(0.52, 4);
    expect(creak?.f0_target_hz).toBe(34);
    expect(creak?.supports_creak_irregularity).toBe(true);

    expect(creaky?.source14_phys_pa?.[7]).toBeCloseTo(0.38, 4);
    expect(creaky?.f0_target_hz).toBe(66);
    expect(creaky?.supports_creak_irregularity).toBe(true);

    expect(whisper?.is_voiceless_target).toBe(false);
    expect(voiceless?.is_voiceless_target).toBe(true);
    expect(BROWSER_M33_BUILTIN_PRESET_EXTRAS.creaky_falsetto.f0_target_hz).toBe(340);
  });

  it('modulates DP, SHIM, F0 and scales continuously with creakIrregularity and timeOffsetSec', () => {
    const rows = makeModalRows(24);
    const f0 = Float32Array.from({ length: 24 }, () => 165.0);
    const voiced = Float32Array.from({ length: 24 }, () => 1.0);
    const creakPreset = resolveBrowserM33PhonationPreset('creak')!;

    const steady = applyM33PhonationMorph(rows, f0, voiced, {
      preset: creakPreset,
      knots: [{ t: 0, v: 0.9 }, { t: 1, v: 0.9 }],
      interpMode: 'linear',
      smoothMs: 0,
      enableF0Coupling: true,
      creakIrregularity: 0.0,
    });
    const defaultCreak = applyM33PhonationMorph(rows, f0, voiced, {
      preset: creakPreset,
      knots: [{ t: 0, v: 0.9 }, { t: 1, v: 0.9 }],
      interpMode: 'linear',
      smoothMs: 0,
      enableF0Coupling: true,
      creakIrregularity: 0.3,
    });
    const highIrreg = applyM33PhonationMorph(rows, f0, voiced, {
      preset: creakPreset,
      knots: [{ t: 0, v: 0.9 }, { t: 1, v: 0.9 }],
      interpMode: 'linear',
      smoothMs: 0,
      enableF0Coupling: true,
      creakIrregularity: 0.9,
    });

    const meanCol = (mat: number[][], col: number) => mat.reduce((acc, r) => acc + r[col], 0) / mat.length;
    const meanF0 = (arr: Float32Array) => arr.reduce((acc, v) => acc + v, 0) / arr.length;

    expect(meanCol(steady.m33Rows, M33_INDEX.DP)).toBeCloseTo(0.9 * 0.52 * 0.45, 2);
    expect(meanCol(defaultCreak.m33Rows, M33_INDEX.DP)).toBeCloseTo(0.9 * 0.52, 2);
    expect(meanCol(highIrreg.m33Rows, M33_INDEX.DP)).toBeGreaterThan(meanCol(defaultCreak.m33Rows, M33_INDEX.DP) + 0.1);
    expect(meanCol(highIrreg.m33Rows, M33_INDEX.SHIM)).toBeGreaterThan(meanCol(defaultCreak.m33Rows, M33_INDEX.SHIM) + 15);
    expect(meanF0(defaultCreak.f0Hz)).toBeLessThan(45);

    // Phase continuity check across sliding window boundaries using timeOffsetSec
    const full = applyM33PhonationMorph(makeModalRows(16), Float32Array.from({ length: 16 }, () => 165.0), Float32Array.from({ length: 16 }, () => 1.0), {
      preset: creakPreset,
      knots: [{ t: 0, v: 1.0 }, { t: 1, v: 1.0 }],
      interpMode: 'linear',
      smoothMs: 0,
      enableF0Coupling: true,
      creakIrregularity: 0.6,
      timeOffsetSec: 0,
    });
    const shifted = applyM33PhonationMorph(makeModalRows(8), Float32Array.from({ length: 8 }, () => 165.0), Float32Array.from({ length: 8 }, () => 1.0), {
      preset: creakPreset,
      knots: [{ t: 0, v: 1.0 }, { t: 1, v: 1.0 }],
      interpMode: 'linear',
      smoothMs: 0,
      enableF0Coupling: true,
      creakIrregularity: 0.6,
      timeOffsetSec: 8 / 50,
    });
    for (let i = 0; i < 8; i++) {
      expect(shifted.f0Hz[i]).toBeCloseTo(full.f0Hz[8 + i], 4);
      expect(shifted.m33Rows[i][M33_INDEX.PR]).toBeCloseTo(full.m33Rows[8 + i][M33_INDEX.PR], 3);
    }
  });

  it('handles whisper voicing shutoff, falsetto register lift, raised_larynx HY+LH, and creaky_falsetto', () => {
    const rows = makeModalRows(16);
    const f0 = Float32Array.from({ length: 16 }, () => 150.0);
    const voiced = Float32Array.from({ length: 16 }, () => 1.0);

    const whisper = applyM33PhonationMorph(rows, f0, voiced, {
      preset: resolveBrowserM33PhonationPreset('whisper')!,
      knots: [{ t: 0, v: 1.0 }, { t: 1, v: 1.0 }],
      interpMode: 'linear',
      smoothMs: 0,
    });
    expect(whisper.voiced[8]).toBe(0);
    expect(whisper.m33Rows[8][M33_INDEX.RA]).toBeLessThan(0);
    expect(whisper.m33Rows[8][M33_INDEX.ASP_G]).toBeCloseTo(0.86, 3);

    const falsetto = applyM33PhonationMorph(rows, f0, voiced, {
      preset: resolveBrowserM33PhonationPreset('falsetto')!,
      knots: [{ t: 0, v: 0.9 }, { t: 1, v: 0.9 }],
      interpMode: 'linear',
      smoothMs: 0,
      enableF0Coupling: true,
    });
    expect(falsetto.f0Hz[8]).toBeGreaterThan(350);
    expect(falsetto.m33Rows[8][M33_INDEX.REG]).toBeGreaterThan(0.5);

    const raised = applyM33PhonationMorph(rows, f0, voiced, {
      preset: resolveBrowserM33PhonationPreset('raised_larynx')!,
      knots: [{ t: 0, v: 1.0 }, { t: 1, v: 1.0 }],
      interpMode: 'linear',
      smoothMs: 0,
    });
    expect(raised.m33Rows[8][M33_INDEX.LH]).toBeCloseTo(0.85, 3);
    expect(raised.m33Rows[8][M33_INDEX.HY]).toBeCloseTo(M33_NEUTRAL[M33_INDEX.HY] + 0.25, 3);

    const creakyFalsetto = applyM33PhonationMorph(rows, f0, voiced, {
      preset: resolveBrowserM33PhonationPreset('creaky_falsetto')!,
      knots: [{ t: 0, v: 0.9 }, { t: 1, v: 0.9 }],
      interpMode: 'linear',
      smoothMs: 0,
      enableF0Coupling: true,
    });
    expect(creakyFalsetto.f0Hz[8]).toBeGreaterThan(280);
    expect(creakyFalsetto.m33Rows[8][M33_INDEX.DP]).toBeGreaterThan(0.65);
    expect(creakyFalsetto.m33Rows[8][M33_INDEX.REG]).toBeGreaterThan(0.5);
  });
});
