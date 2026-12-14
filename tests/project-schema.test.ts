import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { importPtbVocalJson, parseVcProject, parseTextGrid, stringifyTextGrid } from '@vocalcut/core';
import { createInitialProject } from '../src/stores/workbench';

import { validateAgainstSchema, type JsonSchema } from '../packages/core-ts/src/project-validation';

describe('schema/project.schema.json contract synchronization', () => {
  const schema = JSON.parse(readFileSync('schema/project.schema.json', 'utf8')) as JsonSchema;

  it('validates createInitialProject() with zero errors', () => {
    const project = createInitialProject();
    const errors = validateAgainstSchema(schema, schema, project);
    expect(errors).toEqual([]);
  });

  it('validates imported .ptb-vocal.json projects and populated annotation controls', () => {
    const imported = importPtbVocalJson({
      name: 'Schema Test Phrase',
      speaker: 'JD2',
      frames: [
        { name: 'a', duration: 0.25, f0: 180, params: Array(19).fill(0), lip_width: 1.0, larynx_height: 0.0, source: { mode: 'modal', pressure_pa: 750 } },
        { silent: true, duration: 0.1 },
      ],
    });
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;

    const project = imported.value;
    const clip = project.clips[project.clip_order[0]];
    const syl = clip.syllables[clip.syllable_order[0]];
    expect(clip.syllables[clip.syllable_order[1]].segments[0].ipa).toBe('sil');
    syl.segments[0].stop_timing = { closure_ms: 45, release_ms: 2, aspiration_ms: 30, vot_ms: 32 };
    syl.overrides.poses.push({ seg_index: 0, delta: { TCX: 0.2 }, scope: ['tongue_body'] });
    syl.overrides.f0_resid.push({ id: 'r1', span_id: syl.id, points: [{ u: 0.5, st: 1.2 }], feather_ms: 30 });
    syl.overrides.glottis.push({ u0: 0, u1: 1, preset: 'breathy', blend: 0.6 });
    project.f0_pins = [{ id: 'p1', start_smp: 0, end_smp: 4800, points: [{ t_smp: 0, f0_hz: 165 }], transition_ms: 30, exit_fit_ms: 35 }];
    project.vibrato = { enabled: true, rate_hz: 5.5, depth_cents: 25, delay_ms: 200, fade_in_ms: 120, fade_out_ms: 90, min_hold_ms: 400 };
    project.perturbation = { flutter: 10, shimmer: 2, seed: 42 };

    const errors = validateAgainstSchema(schema, schema, project);
    expect(errors).toEqual([]);
  });

  it('rejects future versions and dangling clip order before replacing the active project', () => {
    const project = createInitialProject();
    expect(parseVcProject(JSON.stringify(project)).ok).toBe(true);
    for (const fields of [{ schema_version: 2 }, { clip_order: null }, { clip_order: ['missing'] }]) {
      expect(parseVcProject(JSON.stringify({ ...project, ...fields })).ok).toBe(false);
    }
  });

  it('round-trips multiline Praat labels and reads equals signs inside short-format strings', () => {
    const label = '标注 = "a"\n  b  ';
    const grid = { xmin: 0, xmax: 1, tiers: [
      { kind: 'IntervalTier' as const, name: 'phones', xmin: 0, xmax: 1, intervals: [{ xmin: 0, xmax: 1, text: label }] },
    ] };
    const short = ['File type = "ooTextFile short"', '"TextGrid"', '0', '1', '<exists>', '1',
      '"IntervalTier"', '"phones"', '0', '1', '1', '0', '1', '"' + label.replaceAll('"', '""') + '"'].join('\n');
    for (const text of [stringifyTextGrid(grid), short]) {
      expect(parseTextGrid(text)).toEqual({ ok: true, value: grid });
    }
  });

  it('rejects out-of-range fields, legacy sample_rate key, extra keys, and sub-floor stops', () => {
    const base = createInitialProject();
    expect(validateAgainstSchema(schema, schema, { ...base, extra_field: true }).length).toBeGreaterThan(0);

    const badSr = structuredClone(base) as unknown as Record<string, unknown>;
    (badSr.settings as Record<string, unknown>).sample_rate_hz = 44100;
    expect(validateAgainstSchema(schema, schema, badSr).length).toBeGreaterThan(0);

    const wideImported = importPtbVocalJson({
      frames: [{ name: 't', duration: 0.2, f0: 950 }],
    });
    expect(wideImported.ok).toBe(true);
    if (wideImported.ok) {
      expect(validateAgainstSchema(schema, schema, wideImported.value)).toEqual([]);
    }

    const imported = importPtbVocalJson({
      frames: [{ name: 't', duration: 0.2, f0: -10 }],
    });
    expect(imported.ok).toBe(false);
    if (!imported.ok) expect(imported.error.code).toBe('out_of_range');

    // Enforce JSON Schema `pattern` constraint (e.g. hex color in subtitle style)
    const patternSchema: JsonSchema = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' };
    expect(validateAgainstSchema(patternSchema, patternSchema, '#1a2b3c')).toEqual([]);
    expect(validateAgainstSchema(patternSchema, patternSchema, 'not-a-hex').length).toBeGreaterThan(0);

    // Accept numeric speech_rate multipliers [0.2, 3.0] as well as legacy presets; reject out-of-range or unknown strings
    const clipId = base.clip_order[0];
    for (const validRate of [0.2, 1, 1.5, 3.0, 'slow', 'medium', 'fast'] as const) {
      const copy = structuredClone(base);
      copy.clips[clipId].source = { ...(copy.clips[clipId].source ?? {}), speech_rate: validRate };
      expect(validateAgainstSchema(schema, schema, copy)).toEqual([]);
    }
    for (const badRate of [0.1, 3.1, 'turbo']) {
      const copy = structuredClone(base) as unknown as Record<string, any>;
      copy.clips[clipId].source = { ...(copy.clips[clipId].source ?? {}), speech_rate: badRate };
      expect(validateAgainstSchema(schema, schema, copy).length).toBeGreaterThan(0);
    }
  });
});
