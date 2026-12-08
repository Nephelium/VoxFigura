import { describe, expect, it } from 'vitest';
import { VOQS_M33_SOURCE14_META, VOQS_PRESET_CURVES } from '@/data/voqs-preset-curves';
import {
  M33_NEUTRAL_SOURCE14_PA,
  M33_SOURCE14_GROUPS,
  M33_SOURCE14_SPECS,
  areSource14Equal,
  legacySource9PaToSource14Pa,
  validateSource14Pa,
} from '@/components/research/voice-mixer-m33';
import { resolvePresetSource14Pa } from '@/components/research/voice-mixer';

describe('M33 Voice Mixer 14-dim contract and VoQS curves', () => {
  it('defines all 14 source parameters with Chinese labels and full group coverage', () => {
    expect(M33_SOURCE14_SPECS).toHaveLength(14);
    expect(VOQS_M33_SOURCE14_META).toHaveLength(14);
    const covered = new Set<number>();
    for (const grp of M33_SOURCE14_GROUPS) {
      expect(grp.label.trim().length).toBeGreaterThan(0);
      for (const idx of grp.indices) {
        expect(covered.has(idx)).toBe(false);
        covered.add(idx);
      }
    }
    expect(covered.size).toBe(14);
    for (let i = 0; i < 14; i++) {
      expect(M33_SOURCE14_SPECS[i].index).toBe(i);
      expect(M33_SOURCE14_SPECS[i].label_zh.trim().length).toBeGreaterThan(0);
      expect(M33_SOURCE14_SPECS[i].key).toBe(VOQS_M33_SOURCE14_META[i].key);
    }
  });

  it('validates ranges strictly and compares 14-dim vectors accurately', () => {
    expect(validateSource14Pa(M33_NEUTRAL_SOURCE14_PA)).toBeNull();
    const bad = [...M33_NEUTRAL_SOURCE14_PA];
    bad[0] = 2000;
    expect(validateSource14Pa(bad)).toContain('声门下压');
    const badLh = [...M33_NEUTRAL_SOURCE14_PA];
    badLh[13] = 1.8;
    expect(validateSource14Pa(badLh)).toContain('独立喉位高度');

    const copy = [...M33_NEUTRAL_SOURCE14_PA];
    expect(areSource14Equal(M33_NEUTRAL_SOURCE14_PA, copy)).toBe(true);
    copy[7] = 0.4;
    expect(areSource14Equal(M33_NEUTRAL_SOURCE14_PA, copy)).toBe(false);
  });

  it('migrates legacy 9-dim presets cleanly and holds 14x48 extracted VoQS curves', () => {
    const mapped = legacySource9PaToSource14Pa([880, 0.075, 0.056, 0.072, 1.48, 0.38, -0.18, 46, 36]);
    expect(mapped).toHaveLength(14);
    expect(validateSource14Pa(mapped)).toBeNull();
    expect(resolvePresetSource14Pa({ source14_phys_pa: mapped })).toEqual(mapped);

    const curveEntries = Object.entries(VOQS_PRESET_CURVES);
    expect(curveEntries.length).toBe(14);
    for (const [, snap] of curveEntries) {
      expect(snap.source14).toHaveLength(14);
      for (const series of snap.source14) {
        expect(series).toHaveLength(48);
        expect(series.every((v) => typeof v === 'number' && Number.isFinite(v))).toBe(true);
      }
    }
  });
});
