import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  msToSamples,
  validateProject,
  type Clip,
  type Syllable,
} from '@vocalcut/core';
import { createInitialProject } from '@/stores/workbench';
import { buildSegmentsForSyllable } from '@/components/research/research-utils';
import {
  cloneSyllableSnapshot,
  countBatchableClipSyllables,
  planClipPhonemeBatchTransform,
  planRestoreClipExperimentSyllables,
} from '@/components/research/clip-phoneme-batch';

function makeSyllable(
  id: string,
  text: string,
  phones: string[],
  startMs: number,
  durMs: number,
  extra?: Partial<Syllable>,
): Syllable {
  const startSmp = msToSamples(startMs);
  const endSmp = msToSamples(startMs + durMs);
  const segments = buildSegmentsForSyllable(id, phones, startSmp, endSmp, 'JD2');
  const nucIdx = Math.max(0, segments.findIndex((s) => s.role === 'nucleus'));
  return {
    id,
    text,
    ipa: segments.map((s) => s.ipa),
    nucleus_index: nucIdx,
    start_smp: startSmp,
    end_smp: endSmp,
    tone_levels: '55',
    anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
    segments,
    targets: [{
      id: `${id}_t0`,
      span_id: id,
      start_smp: startSmp,
      end_smp: endSmp,
      candidates: {
        default: { m_st_per_s: 0, b_end_st: 2.5, lambda_per_s: 34, source: 'default' },
      },
    }],
    overrides: {
      poses: [],
      f0_resid: [],
      pressure: [{ u: 0, pressure_pa: 800 }, { u: 1, pressure_pa: 760 }],
      glottis: [{ u0: 0, u1: 1, preset: 'modal', blend: 1 }],
    },
    ...extra,
  };
}

function makeFixtureClip(): Clip {
  const syls: Syllable[] = [
    makeSyllable('syl_0', '我', ['ŋ', 'a'], 0, 260, { tone_levels: '214' }),
    makeSyllable('syl_1', '自', ['dz', 'i'], 260, 240, { tone_levels: '51' }),
    makeSyllable('syl_2', '有', ['j', 'ə', 'u'], 500, 260, { tone_levels: '214' }),
    makeSyllable('syl_3', '关', ['k', 'w', 'a', 'n'], 760, 320, { tone_levels: '55' }),
    makeSyllable('syl_rest', 'sil', ['sil'], 1080, 120, { tone_levels: undefined }),
    makeSyllable('syl_4', '[paɪ̯˥]', ['p', 'aɪ̯'], 1200, 280, { tone_levels: '55' }),
  ];
  const syllables: Record<string, Syllable> = {};
  for (const s of syls) syllables[s.id] = s;
  return {
    id: 'clip_phrase_1',
    kind: 'phrase',
    voice_id: 'voice_lead',
    start_smp: 0,
    end_smp: msToSamples(1480),
    variants: ['synth'],
    active_variant: 'synth',
    syllable_order: syls.map((s) => s.id),
    syllables,
  };
}

describe('Research page Clip phoneme batch transform', () => {
  it('excludes native rest/sil syllables from batchable counts', () => {
    const clip = makeFixtureClip();
    expect(countBatchableClipSyllables(clip)).toBe(5);
  });

  it('deletes consonantal onsets while preserving medials, tones, F0 targets, and full syllable span (fill_note)', () => {
    const clip = makeFixtureClip();
    const plan = planClipPhonemeBatchTransform(clip, {
      kind: 'delete_onset',
      boundary: 'consonant_only',
      timingMode: 'fill_note',
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;

    // 我(ŋa->a), 自(dzi->i), 关(kwan->wan), [paɪ̯˥](paɪ̯->aɪ̯) changed; 有(jəu) skipped as zero consonantal onset
    expect(plan.changedCount).toBe(4);
    expect(plan.skippedCount).toBe(1);

    const s0 = plan.nextClip.syllables.syl_0;
    expect(s0.ipa).toEqual(['a']);
    expect(s0.text).toBe('我');
    expect(s0.start_smp).toBe(clip.syllables.syl_0.start_smp);
    expect(s0.end_smp).toBe(clip.syllables.syl_0.end_smp);
    expect(s0.segments[0].start_smp).toBe(s0.start_smp);
    expect(s0.segments[0].end_smp).toBe(s0.end_smp);
    expect(s0.tone_levels).toBe('214');
    expect(s0.targets).toEqual(clip.syllables.syl_0.targets);

    const s3 = plan.nextClip.syllables.syl_3;
    expect(s3.ipa).toEqual(['w', 'a', 'n']);
    expect(s3.nucleus_index).toBe(1);
    expect(s3.segments[0].start_smp).toBe(s3.start_smp);
    expect(s3.segments.at(-1)?.end_smp).toBe(s3.end_smp);

    // Bracketed IPA text stays synchronized
    const s4 = plan.nextClip.syllables.syl_4;
    expect(s4.ipa).toEqual(['aɪ̯']);
    expect(s4.text).toBe('[aɪ̯˥]');

    // Native rest syllable untouched
    expect(plan.nextClip.syllables.syl_rest.ipa).toEqual(['sil']);
  });

  it('keeps exact rime onset timing with a leading sil rest segment in keep_silence_gap mode', () => {
    const clip = makeFixtureClip();
    const origWStart = clip.syllables.syl_3.segments[1].start_smp;
    const origAStart = clip.syllables.syl_3.segments[2].start_smp;

    const plan = planClipPhonemeBatchTransform(clip, {
      kind: 'delete_onset',
      boundary: 'consonant_only',
      timingMode: 'keep_silence_gap',
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;

    const s3 = plan.nextClip.syllables.syl_3;
    expect(s3.segments.map((s) => s.ipa)).toEqual(['sil', 'w', 'a', 'n']);
    expect(s3.segments[0].role).toBe('rest');
    expect(s3.segments[0].start_smp).toBe(s3.start_smp);
    expect(s3.segments[0].end_smp).toBe(origWStart);
    expect(s3.segments[1].start_smp).toBe(origWStart);
    expect(s3.segments[2].start_smp).toBe(origAStart);
    expect(s3.nucleus_index).toBe(2);
  });

  it('replaces onsets including zero-onset syllables and strips redundant homorganic glides', () => {
    const clip = makeFixtureClip();
    clip.syllables.syl_ji = makeSyllable('syl_ji', '衣', ['j', 'i'], 1480, 220);
    clip.syllable_order.push('syl_ji');
    clip.end_smp = msToSamples(1700);

    const plan = planClipPhonemeBatchTransform(clip, {
      kind: 'replace_onset',
      replacementIpa: 'm',
      boundary: 'consonant_only',
      includeZeroOnset: true,
      preserveEqualLengthBoundaries: true,
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;

    expect(plan.nextClip.syllables.syl_0.ipa).toEqual(['m', 'a']);
    // Equal-length boundary preservation on syl_0 (ŋ + a -> m + a)
    expect(plan.nextClip.syllables.syl_0.segments[0].end_smp).toBe(clip.syllables.syl_0.segments[0].end_smp);
    // Zero-onset jəu -> mjəu, while homorganic ji -> mi (not mji)
    expect(plan.nextClip.syllables.syl_2.ipa).toEqual(['m', 'j', 'ə', 'u']);
    expect(plan.nextClip.syllables.syl_ji.ipa).toEqual(['m', 'i']);
  });

  it('strictly rejects stop onset replacement under preserveEqualLengthBoundaries when existing slot < 11 ms', () => {
    const clip = makeFixtureClip();
    const syl = clip.syllables.syl_0;
    // Manually narrow first segment [ŋ] to 8 ms (< 11 ms rigid stop floor)
    const eightMsSmp = msToSamples(8);
    syl.segments[0].end_smp = syl.start_smp + eightMsSmp;
    syl.segments[1].start_smp = syl.start_smp + eightMsSmp;

    const plan = planClipPhonemeBatchTransform(clip, {
      kind: 'replace_onset',
      replacementIpa: 'p',
      boundary: 'consonant_only',
      includeZeroOnset: false,
      preserveEqualLengthBoundaries: true,
    });
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.error).toContain('11');
  });

  it('supports delexicalization (replace_syllable), nucleus extraction, coda delete, and checked coda replace', () => {
    const clip = makeFixtureClip();

    const delex = planClipPhonemeBatchTransform(clip, {
      kind: 'replace_syllable',
      replacementIpa: 'a',
    });
    expect(delex.ok).toBe(true);
    if (!delex.ok) return;
    expect(delex.changedCount).toBe(5);
    expect(delex.nextClip.syllables.syl_3.ipa).toEqual(['a']);
    expect(delex.nextClip.syllables.syl_3.text).toBe('关');
    expect(delex.nextClip.syllables.syl_4.text).toBe('[a˥]');

    const nuc = planClipPhonemeBatchTransform(clip, {
      kind: 'keep_nucleus_only',
      splitMergedDiphthong: true,
    });
    expect(nuc.ok).toBe(true);
    if (!nuc.ok) return;
    expect(nuc.nextClip.syllables.syl_3.ipa).toEqual(['a']);
    expect(nuc.nextClip.syllables.syl_4.ipa).toEqual(['a']);

    const delCoda = planClipPhonemeBatchTransform(clip, {
      kind: 'delete_coda',
      splitMergedDiphthong: true,
    });
    expect(delCoda.ok).toBe(true);
    if (!delCoda.ok) return;
    expect(delCoda.nextClip.syllables.syl_3.ipa).toEqual(['k', 'w', 'a']);
    expect(delCoda.nextClip.syllables.syl_4.ipa).toEqual(['p', 'a']);
    // Open syllables 我(ŋa) & 自(dzi) skipped
    expect(delCoda.skippedCount).toBe(2);

    const repCoda = planClipPhonemeBatchTransform(clip, {
      kind: 'replace_coda',
      replacementIpa: 't̚',
      splitMergedDiphthong: true,
    });
    expect(repCoda.ok).toBe(true);
    if (!repCoda.ok) return;
    expect(repCoda.nextClip.syllables.syl_3.ipa).toEqual(['k', 'w', 'a', 't̚']);
    expect(repCoda.nextClip.syllables.syl_3.checked).toBe(true);
    expect(repCoda.nextClip.syllables.syl_3.coda_release).toBe('unreleased');
  });

  it('mutes syllables to 0 Pa sil, unmutes cleanly from snapshots, and restores losslessly', () => {
    const clip = makeFixtureClip();
    const targetIds = new Set(['syl_0', 'syl_3']);
    const snapshots = new Map<string, Syllable>();
    for (const id of targetIds) snapshots.set(id, cloneSyllableSnapshot(clip.syllables[id]));

    const muted = planClipPhonemeBatchTransform(clip, { kind: 'mute_syllable' }, { targetSyllableIds: targetIds });
    expect(muted.ok).toBe(true);
    if (!muted.ok) return;
    expect(muted.changedCount).toBe(2);
    expect(muted.nextClip.syllables.syl_0.ipa).toEqual(['sil']);
    expect(muted.nextClip.syllables.syl_0.overrides.pressure).toEqual([
      { u: 0, pressure_pa: 0 },
      { u: 1, pressure_pa: 0 },
    ]);
    // Untargeted syllable remains intact
    expect(muted.nextClip.syllables.syl_1.ipa).toEqual(['dz', 'i']);
    // Muted syllables with snapshots remain batchable
    expect(countBatchableClipSyllables(muted.nextClip, snapshots)).toBe(5);

    // Subsequent transform unmutes from snapshot cleanly
    const unmuted = planClipPhonemeBatchTransform(
      muted.nextClip,
      { kind: 'delete_onset', boundary: 'consonant_only', timingMode: 'fill_note' },
      { targetSyllableIds: new Set(['syl_0']), originalSnapshots: snapshots },
    );
    expect(unmuted.ok).toBe(true);
    if (!unmuted.ok) return;
    expect(unmuted.nextClip.syllables.syl_0.ipa).toEqual(['a']);
    expect(unmuted.nextClip.syllables.syl_0.overrides.pressure).toEqual(clip.syllables.syl_0.overrides.pressure);

    // Lossless restore brings both syl_0 and syl_3 back to exact original state
    const restored = planRestoreClipExperimentSyllables(unmuted.nextClip, snapshots, targetIds);
    expect(restored.changedCount).toBe(2);
    expect(restored.nextClip.syllables.syl_0).toEqual(clip.syllables.syl_0);
    expect(restored.nextClip.syllables.syl_3).toEqual(clip.syllables.syl_3);
  });

  it('produces schema-valid VoxFigura projects across batch transforms', () => {
    const project = createInitialProject();
    const clip = makeFixtureClip();
    const plan = planClipPhonemeBatchTransform(clip, {
      kind: 'delete_onset',
      boundary: 'consonant_only',
      timingMode: 'keep_silence_gap',
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;

    project.clips[plan.nextClip.id] = plan.nextClip;
    const validation = validateProject(project);
    expect(validation).toMatchObject({ ok: true });
  });

  it('wires ResearchPhonemeBatchPopover cleanly into ResearchMainView and obeys UI token rules', () => {
    const mainSrc = readFileSync(resolve('src/components/research/ResearchMainView.vue'), 'utf8');
    const popSrc = readFileSync(resolve('src/components/research/ResearchPhonemeBatchPopover.vue'), 'utf8');

    expect(mainSrc).toContain("import ResearchPhonemeBatchPopover from './ResearchPhonemeBatchPopover.vue';");
    expect(mainSrc).toContain('<ResearchPhonemeBatchPopover');
    expect(mainSrc).toContain('@selection-change="timelineSelectedSyllableIds = $event"');
    expect(mainSrc).toContain('ref="batchPhoneBtnRef"');

    // UI consistency guard (AGENTS.md §5)
    expect(popSrc).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    expect(popSrc).not.toMatch(/<select\b|z-index:\s*\d/);
    expect(popSrc).not.toMatch(/class="[^"]*-btn\b/);
  });
});
